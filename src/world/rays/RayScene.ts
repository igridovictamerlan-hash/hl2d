/** Описание системы — docs/rendering.md («Трассировка лучей»). */
import type { View } from '../../core/Camera';
import { hash2 } from '../../core/rng';
import { lerp } from '../../core/math';
import { LIGHTING, type Rgb } from '../../config/lighting';
import { PAWN } from '../../config/pawns';
import { RAYS, type LightKind } from '../../config/rays';
import { SCENE_LOOK } from '../../config/sceneWork';
import { WEATHER } from '../../config/weather';
import { bedOf, type Character } from '../../entities/Character';
import type { CombatSystem } from '../../systems/CombatSystem';
import type { Barrel, Lamp } from '../../systems/StreetLife';
import type { GameMap, Poi } from '../GameMap';
import { dayFraction, gradeAlpha, type Lighting } from '../Lighting';
import type { RoofLayer } from '../RoofLayer';
import { sunAlpha, sunOffset, sunPhase, sunTint } from '../shadows';
import { T } from '../tiles';
import type { WeatherState } from '../weather';
import { bargeHull, type Barge } from '../../systems/Port';
import { LIGHT_ROW, RayTracer, SHADE, type RayFrame } from './RayTracer';
import { BOARD, FEET, pawnsNear, SURF, SurfaceMap } from './surface';

/** Город, который освещают лучи. */
export interface RayWorld {
  map: GameMap;
  roofs: RoofLayer;
  heights: Uint8Array;
  wet: (tx: number, ty: number) => number;
  lamps: readonly Lamp[];
  trees: readonly Poi[];
  barrels: readonly Barrel[];
  /** Люки канализации, px мира: из них идёт пар. */
  hatches: readonly { x: number; y: number }[];
}

/** Что на экране в этом кадре. */
export interface RayInput {
  view: View;
  alpha: number;
  time: number;
  sewer: boolean;
  player: Character;
  combat: CombatSystem;
  people: readonly Character[];
  weather: WeatherState;
  lighting: Lighting;
  /** Тени от солнца, частицы (настройки атмосферы). */
  shadows: boolean;
  /** Тени людей от солнца (настройка). */
  pawnShadows: boolean;
  /** Кто где стоит — EntityRenderer.feet (FEET чисел на пешку). */
  feet: Float32Array;
  feetCount: number;
  life: boolean;
  /** Сила зерна плёнки (0 — нет). */
  grain: number;
  /** Баржи порта. */
  barges: readonly Barge[];
}

const MAX_BOARDS = 420;

/**
 * Кадр для трассировщика: источники света (Lighting.eachLight — те же, что у прежней карты света), люди и столбы,
 * солнце, пламя и частицы. Следит, какие дома открыты и какие двери закрыты: карта поверхностей меняется рамками.
 */
export class RayScene {
  /** Включено в настройках. */
  enabled = true;
  readonly tracer: RayTracer | null;
  private world: RayWorld | null = null;
  private surface: SurfaceMap | null = null;
  /** Открытые дома и двери (закрыта ли) прошлого кадра. */
  private opened = new Set<number>();
  private doors: number[] = [];
  private doorWas = new Uint8Array(0);
  private readonly near: number[] = [];
  private readonly dist: number[] = [];
  private readonly order: number[] = [];
  private readonly raw = new Float32Array(MAX_BOARDS * BOARD);
  readonly frame: RayFrame = {
    lights: new Float32Array(RAYS.maxLights * LIGHT_ROW), lightCount: 0,
    boards: new Float32Array(MAX_BOARDS * BOARD), boardCount: 0,
    shades: new Float32Array(MAX_BOARDS * SHADE), shadeCount: 0, decks: [],
    flames: new Float32Array(RAYS.flame.max * 6), flameCount: 0,
    sparks: new Float32Array(RAYS.sparks.max * 8), sparkCount: 0,
    ambient: [255, 255, 255], sun: null, sky: [0, 0, 0], clouds: 0, grade: 0, saturate: 0, vignette: 0, haze: 0, mist: 0,
    dark: 0, wet: 0, rain: 0, glow: true, grain: 0, time: 0,
  };

  constructor(tileSize: number) {
    this.tracer = RayTracer.create(tileSize);
  }

  /** Лучи рисуют этот кадр (включены, видеокарта готова, город задан). */
  get active(): boolean {
    return this.enabled && !!this.surface && !!this.tracer && this.tracer.poll();
  }

  /** Умеет ли эта машина: есть WebGL2 и ничего не сломалось; weak — видеокарта встроенная. */
  get possible(): boolean {
    return !!this.tracer && !this.tracer.failed;
  }

  get weak(): boolean {
    return !this.tracer || this.tracer.weak;
  }

  setWorld(w: RayWorld): void {
    this.world = w;
    this.opened.clear();
    this.surface = null;
    if (!this.tracer) return;
    const { map, roofs } = w;
    this.surface = new SurfaceMap({
      map,
      heights: w.heights,
      building: (x, y) => (roofs.enabled ? roofs.buildingAt(x, y) : -1),
      roofed: (id) => !this.opened.has(id),
      thin: (id) => roofs.planned?.(id) ?? false,
      facades: (id) => roofs.facadeSpans(id),
      wet: w.wet,
    });
    this.doors = [];
    for (let i = 0; i < map.tiles.length; i++) if (map.tiles[i] === T.DOOR) this.doors.push(i);
    this.doorWas = Uint8Array.from(this.doors, (i) => map.doorClosed[i]);
    this.tracer.setMap(this.surface, map.width, map.height);
  }

  /** Тайл изменился (разрушение, постройка). */
  refresh(tx: number, ty: number): void {
    if (this.surface && this.tracer) this.tracer.updateMap(this.surface, this.surface.fill({ x0: tx - 1, y0: ty - 1, x1: tx + 1, y1: ty + 1 }));
  }

  /** Дома, с которых снята крыша, и двери: что сменилось с прошлого кадра — на карту поверхностей. */
  private sync(): void {
    const { map, roofs } = this.world!;
    const now = roofs.openIds();
    const redo = (id: number): void => {
      const b = roofs.list[id];
      this.tracer!.updateMap(this.surface!, this.surface!.fill({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 }));
    };
    for (const id of [...this.opened]) if (!now.includes(id)) {
      this.opened.delete(id);
      redo(id);
    }
    for (const id of now) if (!this.opened.has(id)) {
      this.opened.add(id);
      redo(id);
    }
    for (let k = 0; k < this.doors.length; k++) {
      const i = this.doors[k];
      if (this.doorWas[k] === map.doorClosed[i]) continue;
      this.doorWas[k] = map.doorClosed[i];
      const x = i % map.width;
      const y = (i - x) / map.width;
      this.tracer!.updateMap(this.surface!, this.surface!.fill({ x0: x, y0: y, x1: x, y1: y }));
    }
  }

  /** Нужен ли этому кадру второй заход. */
  private second = false;

  /**
   * Сцена на ctx нарисована без света — осветить. between — до второго захода на холсте ещё что-то нарисуют (окна, огонь,
   * пули): тогда он получает кадр дважды, иначе — один раз, после обоих заходов.
   */
  lit(ctx: CanvasRenderingContext2D, q: RayInput, between: boolean): void {
    this.sync();
    this.collect(q);
    const F = this.frame;
    // Ясным сухим днём без огня и воды в кадре второму заходу рисовать нечего.
    this.second = F.wet >= 0.03 || F.dark >= RAYS.bloom.from || F.flameCount > 0 || F.sparkCount > 0 || this.waterNear(q.view);
    this.tracer!.lit(ctx, q.view, F, this.second && !between, !this.second);
  }

  /** Поверх нарисованы окна, огонь и пули — отражения, свечение, пламя и частицы. */
  finish(ctx: CanvasRenderingContext2D, q: RayInput): void {
    if (this.second) this.tracer!.finish(ctx, q.view, this.frame);
  }

  private waterAt = [NaN, NaN];
  private waterSeen = false;

  /** Есть ли вода в кадре: по карте поверхностей, пересчёт — когда камера ушла на тайл. */
  private waterNear(v: View): boolean {
    const { map } = this.world!;
    const ts = map.tileSize;
    const x0 = Math.max(0, Math.floor(v.left / ts));
    const y0 = Math.max(0, Math.floor(v.top / ts));
    if (this.waterAt[0] === x0 && this.waterAt[1] === y0) return this.waterSeen;
    this.waterAt = [x0, y0];
    const x1 = Math.min(map.width - 1, x0 + Math.ceil(v.width / v.scale / ts) + 1);
    const y1 = Math.min(map.height - 1, y0 + Math.ceil(v.height / v.scale / ts) + 1);
    const d = this.surface!.data;
    this.waterSeen = false;
    for (let y = y0; y <= y1 && !this.waterSeen; y++) for (let x = x0; x <= x1; x++) if (d[(y * map.width + x) * 4 + 3] === SURF.WATER) {
      this.waterSeen = true;
      break;
    }
    return this.waterSeen;
  }

  private collect(q: RayInput): void {
    const F = this.frame;
    const Lt = q.lighting;
    const st = Lt.day(q.time);
    const lamps = q.sewer ? 1 : st.lamps;
    const amb = Lt.ambientOf(q.sewer ? LIGHTING.sewer : st.ambient);
    F.time = q.time;
    F.dark = q.sewer ? 0.7 : Lt.darkness(q.time);
    // Тени лучей глубже прежних — ночь в целом не темнее, чем без лучей.
    const up = 1 + RAYS.nightLift * F.dark;
    F.ambient = [amb[0] * up, amb[1] * up, amb[2] * up];
    const cloud = q.sewer ? 0 : q.weather.overcast;
    F.wet = q.sewer ? 0 : q.weather.wet;
    F.rain = q.sewer ? 0 : q.weather.rain;
    F.glow = Lt.glow;
    F.grain = q.grain;
    F.decks = q.sewer ? [] : q.barges.filter((b) => b.phase !== 'away').map((b) => bargeHull(b, this.world!.map.tileSize));
    F.vignette = Lt.vignette ? 1 : 0;
    F.grade = Lt.grade && !q.sewer ? gradeAlpha(F.dark) * (1 - cloud * WEATHER.overcast.grade) : 0;
    F.saturate = Lt.grade ? cloud * WEATHER.overcast.saturate : 0;
    const C = LIGHTING.clouds;
    F.clouds = Lt.clouds && !q.sewer ? (C.day + (C.night - C.day) * F.dark) * Lt.cloudCover() : 0;
    F.mist = q.sewer ? 0 : q.weather.mist;
    const H = RAYS.haze;
    F.haze = Lt.haze ? H.base + (q.sewer ? H.mist * 0.5 : q.weather.mist * H.mist + q.weather.rain * H.rain) : 0;
    this.sunOf(q, cloud);
    this.boards(q);
    this.shades(q);
    this.lights(q, lamps);
    this.fires(q);
    F.sparkCount = 0;
    if (q.life) this.sparks(q, lamps, amb);
  }

  private sunOf(q: RayInput, cloud: number): void {
    const F = this.frame;
    F.sun = null;
    // Ночью рельеф чуть заметен в лунном свете с северо-запада.
    F.sky = [-0.6, -0.8, q.sewer ? 0 : 0.5];
    if (q.sewer) return;
    const f = dayFraction(q.time);
    const p = sunPhase(f);
    if (p === null) return;
    const o = sunOffset(p);
    const len = Math.hypot(o.dx, o.dy) || 1;
    const a = (sunAlpha(f) / LIGHTING.sun.alpha) * (1 - cloud * WEATHER.overcast.shadows);
    F.sky = [-o.dx / len, -o.dy / len, 0.5 + 0.5 * a];
    if (q.shadows && a > 0.02) F.sun = { dx: o.dx, dy: o.dy, tint: sunTint(p), alpha: Math.min(0.8, LIGHTING.sun.alpha * RAYS.sun.gain * a) };
  }

  /** Люди, фонари и деревья у экрана — с севера на юг. */
  private boards(q: RayInput): void {
    const v = q.view;
    const raw = this.raw;
    const order = this.order;
    const pad = 70;
    const x0 = v.left - pad;
    const y0 = v.top - pad;
    const x1 = v.left + v.width / v.scale + pad;
    const y1 = v.top + v.height / v.scale + pad * 1.4;
    let n = 0;
    const add = (x: number, foot: number, half: number, h: number, kind: number, id: number): void => {
      if (n >= MAX_BOARDS || x < x0 || x > x1 || foot < y0 || foot > y1) return;
      const k = n * BOARD;
      raw[k] = x; raw[k + 1] = foot; raw[k + 2] = half; raw[k + 3] = h; raw[k + 4] = kind; raw[k + 5] = id;
      order[n] = n++;
    };
    const P = RAYS.pawn;
    const foot = PAWN.shadow.y * PAWN.scale;
    const cov = q.lighting.covered;
    let id = 0;
    for (const c of q.people) {
      if (!c.alive || !c.visible) continue;
      const x = lerp(c.prevX, c.x, q.alpha);
      const y = lerp(c.prevY, c.y, q.alpha);
      if (x < x0 || x > x1 || y < y0 || y > y1 || (cov && !c.isPlayer && cov(x, y) > 0.5)) continue;
      // Спящий в кровати — под одеялом: ни тени, ни силуэта.
      if (bedOf(c)) continue;
      // Сидящий лицом к нам — за столом: ноги под столешницей, и силуэт кончается у её края.
      const at = c.placed;
      const seat = c.perch && c.seated ? c.perch.angle : at?.angle;
      const under = seat !== undefined && Math.sin(seat) > 0.7 ? P.under : 0;
      add(x + (at?.dx ?? 0), y + (at?.dy ?? 0) + foot - under, P.half, (c.downed || c.asleep ? P.low : c.seated || at ? P.sit : P.h) - under, SURF.PAWN, id++);
    }
    if (!q.sewer) {
      const W = this.world!;
      const ts = W.map.tileSize;
      const [lh, lt] = RAYS.props.lamp;
      for (const l of W.lamps) add(l.x, l.y + 2, lh, lt, SURF.PROP, -1);
      const [th, tt] = RAYS.props.tree;
      for (const p of W.trees) add((p.x + 0.5) * ts, (p.y + 0.75) * ts, th, tt, SURF.PROP, -2);
    }
    order.length = n;
    order.sort((a, b) => raw[a * BOARD + 1] - raw[b * BOARD + 1]);
    const out = this.frame.boards;
    for (let i = 0; i < n; i++) for (let k = 0; k < BOARD; k++) out[i * BOARD + k] = raw[order[i] * BOARD + k];
    this.frame.boardCount = n;
  }

  /** Тени на землю: людей — где их нарисовали, столбов и деревьев — у экрана (днём). */
  private shades(q: RayInput): void {
    const F = this.frame;
    const out = F.shades;
    let n = 0;
    const put = (x: number, foot: number, half: number, h: number, spot: number, kind: number): void => {
      if (n >= MAX_BOARDS) return;
      const k = n++ * SHADE;
      out[k] = x; out[k + 1] = foot; out[k + 2] = half; out[k + 3] = h; out[k + 4] = spot; out[k + 5] = kind;
    };
    const P = RAYS.pawn;
    const f = q.feet;
    for (let i = 0; i < q.feetCount; i++) {
      const k = i * FEET;
      put(f[k], f[k + 1], P.half, q.pawnShadows && F.sun ? f[k + 2] * P.h : 0, f[k + 3], 0);
    }
    if (!q.sewer) {
      const W = this.world!;
      const ts = W.map.tileSize;
      const v = q.view;
      const pad = 90;
      const seen = (x: number, y: number): boolean => x > v.left - pad && y > v.top - pad && x < v.left + v.width / v.scale + pad && y < v.top + v.height / v.scale + pad;
      const [lh, lt] = RAYS.props.lamp;
      if (F.sun) for (const l of W.lamps) if (seen(l.x, l.y)) put(l.x, l.y + 2, lh, lt, 0, 1);
      const [th] = RAYS.props.tree;
      const tt = RAYS.shade.treeTall;
      for (const p of W.trees) {
        const x = (p.x + 0.5) * ts;
        const y = (p.y + 0.75) * ts;
        if (seen(x, y)) put(x, y, th, tt, 1, 2);
      }
    }
    F.shadeCount = n;
  }

  private lights(q: RayInput, lamps: number): void {
    const F = this.frame;
    const v = q.view;
    const x0 = v.left;
    const y0 = v.top;
    const x1 = v.left + v.width / v.scale;
    const y1 = v.top + v.height / v.scale;
    const out = F.lights;
    let n = 0;
    q.lighting.eachLight(v, q.time, q.player, q.combat, q.people, lamps, (x, y, r, color: Rgb, power, kind: LightKind, fx, fy) => {
      if (n >= RAYS.maxLights || power <= 0.01) return;
      const K = RAYS.kinds[kind];
      const R = r * K.reach;
      // Фонарь — на кронштейне между столбом и пятном; фонарик — из руки.
      const lx = kind === 'lamp' ? (x + fx) / 2 : fx;
      const ly = kind === 'lamp' ? (y + fy) / 2 : fy;
      if (lx < x0 - R || lx > x1 + R || ly < y0 - R || ly > y1 + R * 1.6) return;
      const o = n * LIGHT_ROW;
      out[o] = lx; out[o + 1] = ly; out[o + 2] = K.z; out[o + 3] = R;
      const g = (power * K.gain) / 255;
      out[o + 4] = color[0] * g; out[o + 5] = color[1] * g; out[o + 6] = color[2] * g; out[o + 7] = K.size;
      if (kind === 'torch') {
        const d = Math.hypot(x - fx, y - fy) || 1;
        out[o + 8] = (x - fx) / d; out[o + 9] = (y - fy) / d;
        out[o + 10] = Math.cos(RAYS.torch.half + RAYS.torch.soft); out[o + 11] = Math.cos(RAYS.torch.half - RAYS.torch.soft);
      } else {
        out[o + 8] = out[o + 9] = 0; out[o + 10] = out[o + 11] = -2;
      }
      const m = K.pawns ? pawnsNear(F.boards, F.boardCount, lx, ly, R, RAYS.maxPawns, this.near, this.dist) : 0;
      out[o + 12] = m; out[o + 13] = out[o + 14] = out[o + 15] = 0;
      for (let i = 0; i < m; i++) {
        const b = this.near[i] * BOARD;
        const p = o + 16 + i * 4;
        out[p] = F.boards[b]; out[p + 1] = F.boards[b + 1]; out[p + 2] = RAYS.pawn.r; out[p + 3] = F.boards[b + 3] + F.boards[b + 5] * 64;
      }
      n++;
    });
    F.lightCount = n;
  }

  /** Пламя: бочки, горящая земля, горящие люди и тела. */
  private fires(q: RayInput): void {
    const F = this.frame;
    F.flameCount = 0;
    const v = q.view;
    const pad = 40;
    const x0 = v.left - pad;
    const y0 = v.top - pad;
    const x1 = v.left + v.width / v.scale + pad;
    const y1 = v.top + v.height / v.scale + pad;
    const add = (x: number, y: number, s: readonly [number, number], k: number, seed: number, a: number): void => {
      if (F.flameCount >= RAYS.flame.max || x < x0 || x > x1 || y < y0 || y > y1 || a <= 0.02) return;
      const o = F.flameCount++ * 6;
      F.flames[o] = x; F.flames[o + 1] = y; F.flames[o + 2] = s[0] * k; F.flames[o + 3] = s[1] * k; F.flames[o + 4] = seed % 89; F.flames[o + 5] = a;
    };
    const S = RAYS.flame;
    const now = q.combat.now;
    if (!q.sewer) this.world!.barrels.forEach((b, i) => add(b.x, b.y + 1.5, S.barrel, 1, i * 7.7 + 1, 1));
    for (const f of q.combat.fires) {
      const left = Math.min(1, (f.until - now) / 2);
      for (let k = 0; k < 9; k++) {
        const a = k * 2.4 + f.x * 0.01;
        const d = (0.2 + ((k * 37) % 10) / 14) * f.r * 0.9;
        add(f.x + Math.cos(a) * d, f.y + Math.sin(a) * d * 0.7 + 3, S.ground, 0.8 + (k % 3) * 0.22, k * 5.3 + f.x, left);
      }
    }
    for (const k of q.combat.corpses) if (k.burning) for (let j = 0; j < 4; j++) add(k.x + (j - 1.5) * 6, k.y + (j % 2) * 4 + 2, S.ground, 0.7 + (j % 2) * 0.2, j * 3.1 + k.x, 1);
    const foot = PAWN.shadow.y * PAWN.scale;
    for (const c of q.people) {
      if (!c.alive || c.burnUntil <= now || !c.visible) continue;
      const x = lerp(c.prevX, c.x, q.alpha);
      const y = lerp(c.prevY, c.y, q.alpha) + foot;
      for (let k = 0; k < 3; k++) add(x + (k - 1) * 4, y - (k % 2) * 8, S.body, 0.9 + (k % 2) * 0.25, k * 4.7 + c.id, 0.9);
    }
  }

  /** Частицы без памяти: место — по времени и номеру. Искры над огнём, пылинки в свете фонарей, листва по ветру. */
  private sparks(q: RayInput, lamps: number, amb: readonly number[]): void {
    const F = this.frame;
    const S = RAYS.sparks;
    const out = F.sparks;
    const t = q.time;
    const v = q.view;
    const x0 = v.left - 8;
    const y0 = v.top - 8;
    const x1 = v.left + v.width / v.scale + 8;
    const y1 = v.top + v.height / v.scale + 8;
    const u = (a: number, b: number, c: number): number => hash2(a, b, c) / 4294967296;
    const add = (x: number, y: number, size: number, halo: number, r: number, g: number, b: number, a: number): void => {
      if (F.sparkCount >= S.max || Math.abs(a) <= 0.01 || x < x0 || x > x1 || y < y0 || y > y1) return;
      const o = F.sparkCount++ * 8;
      out[o] = x; out[o + 1] = y; out[o + 2] = size; out[o + 3] = halo;
      out[o + 4] = r / 255; out[o + 5] = g / 255; out[o + 6] = b / 255; out[o + 7] = a;
    };
    const wet = 1 - Math.min(1, F.rain * 1.4);
    const wind = LIGHTING.clouds.speed[0];
    // Искры: столбом вверх, ветер сносит, к концу — тёмно-красные. На пламя — своя доля (крупнее язык — больше искр).
    const E = S.ember;
    for (let i = 0; i < F.flameCount; i++) {
      const k = i * 6;
      const fx = F.flames[k];
      const seed = Math.round(F.flames[k + 4] * 16) + i;
      const n = Math.round((E.per * F.flames[k + 3]) / RAYS.flame.barrel[1] * (F.flameCount > 30 ? 0.35 : 1));
      if (fx < x0 - 40 || fx > x1 + 40) continue;
      for (let j = 0; j < n; j++) {
        const life = E.life * (0.6 + 0.8 * u(seed, j, 0x11));
        const at = t / life + u(seed, j, 0x12);
        const p = at - Math.floor(at);
        const h = hash2(seed * 31 + j, Math.floor(at) & 0xffff, 0x13);
        const a0 = (h & 255) / 255 - 0.5;
        const y = F.flames[k + 1] - F.flames[k + 3] * 0.35 - E.rise * (0.6 + ((h >>> 8) & 255) / 255) * Math.pow(p, 0.8);
        const x = fx + a0 * F.flames[k + 2] * 0.7 + Math.sin(p * 9 + (h >>> 16)) * E.spread * 0.35 * p + wind * p * p * 1.6 + a0 * E.spread * p;
        const a = (1 - p) * (0.6 + 0.4 * Math.sin(t * 21 + j)) * F.flames[k + 5];
        add(x, y, E.size * (1 - p * 0.45), E.size * 4.5, E.color[0], E.color[1] + 70 * (1 - p) - 60 * p, E.color[2] + 60 * (1 - p) - 40 * p, a);
      }
    }
    // Пылинки под фонарями: медленно кружат в конусе света.
    const M = S.mote;
    if (lamps > 0.05 && wet > 0.05 && !q.sewer) {
      for (let i = 0; i < this.world!.lamps.length; i++) {
        const l = this.world!.lamps[i];
        if (l.x < x0 - 60 || l.x > x1 + 60 || l.y < y0 - 60 || l.y > y1 + 60) continue;
        for (let j = 0; j < M.per; j++) {
          const s = u(i, j, 0x21) * 40;
          const p = (t / M.life + u(i, j, 0x22)) % 1;
          const w = 4 + 26 * p;
          const x = l.x + l.nx * 8 + Math.sin(t * 0.5 + s) * w;
          const y = l.y + l.ny * 8 - 28 + 40 * p + Math.cos(t * 0.37 + s * 1.7) * 5;
          add(x, y, M.size, 1.8, M.color[0], M.color[1], M.color[2], lamps * wet * Math.sin(p * Math.PI) * (0.35 + 0.35 * Math.sin(t * 2.1 + s)));
        }
      }
    }
    // Пар из люков: холодной ночью и в дождь — гуще, днём едва виден.
    const St = S.steam;
    const thick = St.alpha * (0.35 + 0.65 * Math.max(F.dark, F.rain));
    if (!q.sewer) for (let i = 0; i < this.world!.hatches.length; i++) {
      const p = this.world!.hatches[i];
      if (p.x < x0 - 40 || p.x > x1 + 40 || p.y < y0 - 60 || p.y > y1 + 60) continue;
      for (let j = 0; j < St.per; j++) {
        const at = t / St.life + j / St.per + u(i, j, 0x41) * 0.1;
        const k = at - Math.floor(at);
        const h = hash2(i * 29 + j, Math.floor(at) & 0xffff, 0x42);
        const x = p.x + ((h & 15) - 7.5) * 0.6 + wind * St.life * 0.5 * k * k + Math.sin(k * 5 + (h >>> 5)) * 3 * k;
        const c = 0.55 + 0.45 * (1 - F.dark);
        // Сила со знаком минус — мягкий клуб (наложением), а не искра.
        add(x, p.y - St.rise * k, 0, St.size[0] + (St.size[1] - St.size[0]) * k, St.color[0] * c, St.color[1] * c, St.color[2] * c, -thick * Math.min(1, k * 6) * (1 - k));
      }
    }
    // Листва: срывается с кроны, планирует по ветру, ложится и тает.
    const Lf = S.leaf;
    const ts = this.world!.map.tileSize;
    if (!q.sewer) for (let i = 0; i < this.world!.trees.length; i++) {
      const p = this.world!.trees[i];
      const tx = (p.x + 0.5) * ts;
      const ty = (p.y + 0.75) * ts;
      if (tx < x0 - 110 || tx > x1 + 60 || ty < y0 - 60 || ty > y1 + 60) continue;
      for (let j = 0; j < Lf.per; j++) {
        const at = t / Lf.life + u(i, j, 0x31);
        const k = at - Math.floor(at);
        const h = hash2(i * 17 + j, Math.floor(at) & 0xffff, 0x32);
        if ((h & 3) === 0) continue;
        const fall = Math.min(1, k / 0.55);
        const x = tx + ((h >>> 4) & 31) - 15 + wind * Lf.life * 0.7 * fall + Math.sin(fall * 11 + (h >>> 9)) * 5 * (1 - fall * 0.5);
        const y = ty - 46 + ((h >>> 12) & 15) + fall * (44 + ((h >>> 17) & 15));
        const c = Lf.colors[(h >>> 22) % Lf.colors.length];
        const flat = 0.6 + 0.4 * Math.abs(Math.sin(fall * 17 + j));
        add(Math.round(x), Math.round(y), (Lf.size / 2) * flat, 0, (c[0] * amb[0]) / 255, (c[1] * amb[1]) / 255, (c[2] * amb[2]) / 255, k < 0.55 ? 1 : 1 - (k - 0.55) / 0.45);
      }
    }
  }
}

/** Дальность фонарика — от руки до конца пятна (SCENE_LOOK.torch): проверка настроек. */
export const TORCH_REACH = SCENE_LOOK.torch.radius * RAYS.kinds.torch.reach;
