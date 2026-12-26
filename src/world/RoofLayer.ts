import type { GameMap } from './GameMap';
import type { View } from '../core/Camera';
import { computeBuildings, type Building } from './buildings';
import { facadeHeight, facadeKit, type FacadeKit } from './facadeStyle';
import {
  chimneyBase, drawDoorGlow, drawDoorState, drawInWindow, drawLit, edgeWindow, emptyRecord, gable, gableHeight, glowSpots, isLit, paintFacade, paintRoof,
  type FacadeDoor, type FacadeRecord,
} from './FacadeRenderer';
import { facadeLayout, type Doorway, type FacadeSpec, type RoomSpan } from './facadeLayout';
import { entranceRect, entrancesOf, type Entrance } from './entrances';
import { drawSideDoor, drawSideGlow, entrancePoint, paintEntrance, signBoard } from './EntranceRenderer';
import { flatRoof, GEAR, paintGear, parapet, type Gear } from './BlockRoof';
import { RENDER } from '../config/render';
import { HEIGHT_UNIT } from './shadows';
import { T } from './tiles';
import { hash2 } from '../core/rng';
import { FACADES } from '../config/facades';
import type { Opening } from './facadeWindows';
import { DOOR_LOOK } from '../config/doorLook';
import { ARBAT } from '../config/arbat';
import { TAVERN } from '../config/tavern';
import { BoxGrid } from './BoxGrid';

/**
 * Крыши и фасады над домами в игре (вид ¾ «в контуре»): с улицы видно скатную крышу и европейский фасад к югу, а не
 * комнаты и людей. Дом, где игрок (cut), — в разрезе: крыша плавно снимается, видна планировка. Каждый дом рисуется
 * один раз в свой холст (кэш с вытеснением давно не видных); ночью поверх — горящие окна, витрины и фонари
 * (FacadeRecord), двери фасада — по состоянию (открыта, выбита). Туман войны крыши не закрывает (fogRects), свет окон
 * ложится на мостовую (forEachLight → Lighting). Персонажи под крышей не рисуются (roofAlpha).
 */
export interface Run {
  x0: number;
  x1: number;
  /** Ряд тайлов низа фасада. */
  y: number;
  storeys: number;
  /** Высота низкого фасада (дом мельче этажа), 0 — обычный. */
  low: number;
  /** Глубина дома над куском, px (по самой мелкой колонке). */
  depth: number;
  doors: Doorway[];
  /** Комнаты за этой стеной; нет — у дома внутри ничего нет (глухая застройка). */
  rooms?: RoomSpan[];
}

export interface Plan {
  b: Building;
  runs: Run[];
  main: Run | null;
  kit: FacadeKit;
  sign: string | null;
  /** Свес над главным фасадом (y, пиксели мира). */
  eave: number;
  gabled: boolean;
  gableMax: number;
  chimneys: number[];
  dormers: number[];
  /** Ряды тайлов здания: тройки (y, x0, x1). */
  rows: number[];
  /** Где идёт дым из труб (пиксели мира). */
  smoke: { x: number; y: number }[];
  /** Входы с севера, востока и запада (их стены в ¾ не видно). */
  entries: Entrance[];
  /** Оборудование плоской кровли. */
  gear: Gear[];
  /** Название казённого здания — на вывесках у входов. */
  plate: string | null;
}

interface Cached {
  canvas: HTMLCanvasElement;
  /** Левый верхний угол холста в пикселях мира и размер. */
  x: number;
  y: number;
  w: number;
  h: number;
  rec: FacadeRecord;
  used: number;
}

/** Парапету одноэтажного дома и пристройки нет места на крыше — у них карниз. */
const flat = (k: FacadeKit): FacadeKit => (k.top === 'parapet' ? { ...k, top: 'cornice' } : k);

/** Набор деталей куска фасада r. */
export const kitOf = (k: FacadeKit, r: Run): FacadeKit => (r.storeys === 1 ? flat(k) : k);

/** Высота куска фасада r, px мира. */
export const heightOf = (k: FacadeKit, r: Run): number => r.low || facadeHeight(kitOf(k, r), r.storeys);

/** Как выглядит дверь фасада. */
export type DoorLook = 'closed' | 'open' | 'broken';

/** В доме не спят: горит хоть одно окно. */
const homeLit = (rec: FacadeRecord, night: number): boolean => rec.windows.some((w) => isLit(w, night));

/** Ячейка сетки домов, px; поле кадра — самое широкое из полей слоёв (заготовка холстов, свет на мостовую, ореолы). */
const GRID = 512;
const FRAME_MARGIN = Math.max(FACADES.layer.margin, FACADES.layer.pad, FACADES.night.spillR, FACADES.night.lampR);

const signs = new Map<string, string>([...ARBAT.shops, ...ARBAT.cafes, { id: 'bar', sign: TAVERN.sign }].map((d) => [d.id, d.sign]));

export class RoofLayer {
  readonly list: Building[];
  /** id здания на тайл (-1 — открытое место). */
  readonly of: Int32Array;
  readonly plans: Plan[];
  /** Порядок отрисовки: с севера на юг (южный дом перекрывает поля северного). */
  private readonly order: Plan[];
  private readonly cache = new Map<number, Cached>();
  private pixels = 0;
  private frame = 0;
  /** Дом, где игрок (крыша снята), -1 — нет. */
  private cutId = -1;
  /** Доля крыши в переходе (снимается или возвращается): id → 0..1. */
  private readonly fading = new Map<number, number>();
  /** Тайлы входных дверей фасада: кто в дверях — виден поверх крыши. */
  private readonly entry = new Set<number>();
  /** Здания в стальных стенах Протектората (config FACADES.block). */
  private readonly blocks = new Set<number>();
  /** Казённые здания с входом с улицы: вывеска — там, а не на дверях внутреннего двора. */
  private readonly fronted = new Set<string>();
  /** Состояние двери фасада по тайлу двери (DoorSystem) — открытые и выбитые рисуются поверх кэша. */
  doorLook: ((tx: number, ty: number) => DoorLook) | null = null;
  /** Стоит ли кто в проёме двери (px мира): отсвет прихожей — слабее, чтобы не слепил поверх человека. */
  doorTaken: ((x: number, y: number) => boolean) | null = null;
  /** Насколько дверь распахнута на картинке, 0..1 (world/DoorSwing.ts); null — сразу целиком. */
  doorOpen: ((tx: number, ty: number) => number) | null = null;
  enabled = true;
  /** Окна к северу, востоку и западу по домам — метками у края крыши (ставит world/facadeWindows.ts). */
  readonly edgeWindows = new Map<number, Opening[]>();
  /** Комнаты по клеткам карты (windows.regionsOf) и люди: кто в комнате, того видно в её окнах с улицы. */
  region: Int32Array | null = null;
  folk: readonly { x: number; y: number; pid: number; alive: boolean; downed: boolean; asleep: boolean }[] = [];
  readonly stats = { built: 0, buildMs: 0, evicted: 0, placeholders: 0 };
  /**
   * Сетка домов (номера в order): какие дома в кадре, без перебора всех ~2000 по пять раз за кадр (крыши, свет,
   * ореолы, туман). Список кадра — в порядке order, считается раз на вид.
   */
  private readonly grid: BoxGrid;
  private readonly near: number[] = [];
  private framePlans: Plan[] = [];
  private readonly frameKey = [NaN, NaN, NaN, NaN, NaN];

  constructor(private readonly map: GameMap, heights?: Uint8Array) {
    const B = computeBuildings(map, heights);
    this.list = B.list;
    this.of = B.of;
    this.shell(heights);
    // Ворота КПП — одни створки без комнат: не дом, крыши над ними нет (сами ворота рисует план).
    for (const b of this.list) if (b.tiles.every((i) => map.tiles[i] === T.DOOR)) for (const i of b.tiles) this.of[i] = -1;
    this.plans = this.list.map((b) => this.plan(b));
    // В дверях фасада (к улице на юг) человек виден перед стеной; в двери сбоку, сзади, во двор — под краем крыши.
    for (const b of this.list) for (const d of b.doors) if (d.side === 2) this.entry.add(d.y * map.width + d.x);
    this.order = this.plans.filter((p) => p.rows.length > 0).sort((a, b) => a.b.y1 - b.b.y1 || a.b.x0 - b.b.x0);
    const ts = map.tileSize;
    this.grid = new BoxGrid(GRID, map.width * ts, map.height * ts, this.order.length, (i) => {
      const b = this.order[i].b;
      return [b.x0 * ts, b.y0 * ts, (b.x1 + 1) * ts, (b.y1 + 1) * ts];
    });
  }

  /**
   * Стальные стены Протектората — часть здания, а не ограда вокруг него: computeBuildings их не берёт (на него опирается логика), и
   * крыша лежала бы только над комнатами. Двери на бетонный двор — тоже входы. Меняется только картинка.
   */
  private shell(heights?: Uint8Array): void {
    const { map, of } = this;
    const w = map.width;
    const S = FACADES.block;
    for (const b of this.list) {
      const rooms = b.tiles.filter((i) => map.tiles[i] !== T.WALL);
      if (rooms.every((i) => map.tiles[i] !== T.INTERIOR)) continue;
      let steel = 0;
      let top = 0;
      for (const i of rooms) {
        const x = i % w;
        const y = (i - x) / w;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (x + dx < 0 || y + dy < 0 || x + dx >= w || y + dy >= map.height) continue;
            const j = i + dy * w + dx;
            if (map.tiles[j] !== T.METAL || of[j] >= 0) continue;
            of[j] = b.id;
            b.tiles.push(j);
            b.x0 = Math.min(b.x0, x + dx);
            b.x1 = Math.max(b.x1, x + dx);
            b.y0 = Math.min(b.y0, y + dy);
            b.y1 = Math.max(b.y1, y + dy);
            steel++;
            if (heights && heights[j] > top) top = heights[j];
          }
        }
        if (map.tiles[i] !== T.DOOR || b.doors.some((d) => d.x === x && d.y === y)) continue;
        for (const [side, dx, dy] of [[2, 0, 1], [0, 0, -1], [1, 1, 0], [3, -1, 0]] as const) {
          if (map.tileAt(x + dx, y + dy) !== T.BUNKER || of[i + dy * w + dx] >= 0) continue;
          b.doors.push({ x, y, side });
          break;
        }
      }
      // Крылья участка (generator/precinct.ts) — одной постройки с главным корпусом: сталь и плоская кровля.
      if (steel >= S.shell || (b.kind === 'civic' && (this.plateOf(b) === FACADES.plates.zone.ges || (map.poisOf('nexus').length > 0 && this.plateOf(b) === FACADES.plates.zone.nexus)))) {
        this.blocks.add(b.id);
        b.storeys = Math.max(b.storeys, Math.round(top / HEIGHT_UNIT));
      }
      const plate = b.kind === 'civic' ? this.plateOf(b) : null;
      if (plate && b.doors.some((d) => !this.yard(d.x, d.y, d.side))) this.fronted.add(plate);
    }
  }

  /** Дверь выходит на бетонный двор, а не на улицу. У участка двор — плац, а бетон — площадка перед главным входом. */
  private yard(x: number, y: number, side: number): boolean {
    const { map } = this;
    const tx = Math.floor(x + (side === 1 ? 1 : side === 3 ? -1 : 0));
    const ty = Math.floor(y + (side === 2 ? 1 : side === 0 ? -1 : 0));
    const within = (type: 'nexus_plac' | 'nexus_forecourt'): boolean => map.poisOf(type).some((p) => tx >= p.x && ty >= p.y && tx < p.x + p.w! && ty < p.y + p.h!);
    if (within('nexus_plac')) return true;
    return map.tileAt(tx, ty) === T.BUNKER && !within('nexus_forecourt');
  }

  /** Что написано на вывеске казённого здания: по зоне, где большая часть его тайлов. */
  private plateOf(b: Building): string | null {
    const P = FACADES.plates;
    if (b.kind === 'dorm') return P.dorm;
    if (b.kind === 'canteen') return P.canteen;
    if (b.kind !== 'civic' || !b.doors.length) return null;
    const w = this.map.width;
    const n = new Map<string, number>();
    for (const i of b.tiles) {
      const z = this.map.zoneAtTile(i % w, Math.floor(i / w));
      if (z) n.set(z.kind, (n.get(z.kind) ?? 0) + 1);
    }
    const kind = [...n].sort((p, q) => q[1] - p[1])[0]?.[0] ?? '';
    if (this.map.poisOf('port_warehouse').some((p) => b.x0 < p.x + (p.w ?? 1) && b.x1 >= p.x && b.y0 < p.y + (p.h ?? 1) && b.y1 >= p.y)) return P.port;
    return P.zone[kind] ?? null;
  }

  /** Дома в кадре с самым широким полем (FRAME_MARGIN) — в порядке отрисовки; точную проверку делает каждый слой. */
  private inFrame(v: View): readonly Plan[] {
    const k = this.frameKey;
    if (k[0] === v.left && k[1] === v.top && k[2] === v.width && k[3] === v.height && k[4] === v.scale) return this.framePlans;
    k[0] = v.left; k[1] = v.top; k[2] = v.width; k[3] = v.height; k[4] = v.scale;
    const m = FRAME_MARGIN;
    const near = this.grid.query(v.left - m, v.top - m, v.left + v.width / v.scale + m, v.top + v.height / v.scale + m, this.near);
    const out = this.framePlans;
    out.length = 0;
    for (const i of near) if (this.inView(this.order[i].b, v, m)) out.push(this.order[i]);
    return out;
  }

  get cut(): number {
    return this.cutId;
  }

  /** Здание в тайле (или -1). */
  buildingAt(tx: number, ty: number): number {
    const m = this.map;
    return tx < 0 || ty < 0 || tx >= m.width || ty >= m.height ? -1 : this.of[ty * m.width + tx];
  }

  /** Здание в точке мира (или -1). */
  buildingAtPoint(x: number, y: number): number {
    const ts = this.map.tileSize;
    return this.buildingAt(Math.floor(x / ts), Math.floor(y / ts));
  }

  /** Доля крыши дома id сейчас: 1 — крыша на месте, 0 — снята (разрез). */
  alphaOf(id: number): number {
    const f = this.fading.get(id);
    if (f !== undefined) return f;
    return id === this.cutId ? 0 : 1;
  }

  /**
   * Насколько точку мира закрывает крыша (0 — открытое место, двери и разрез; 1 — под крышей). Персонажа под крышей
   * не видно, в переходе — сквозь неё.
   */
  roofAlpha(x: number, y: number): number {
    if (!this.enabled) return 0;
    const ts = this.map.tileSize;
    const tx = Math.floor(x / ts);
    const ty = Math.floor(y / ts);
    const id = this.buildingAt(tx, ty);
    if (id < 0 || this.entry.has(ty * this.map.width + tx)) return 0;
    return this.alphaOf(id);
  }

  /** Игрок в доме id (-1 — на улице): этот дом — в разрез, прежний — снова под крышей. */
  setCut(id: number): void {
    if (id === this.cutId) return;
    const prev = this.cutId;
    if (prev >= 0) this.fading.set(prev, this.alphaOf(prev));
    if (id >= 0) this.fading.set(id, this.alphaOf(id));
    this.cutId = id;
  }

  /** Дома, сквозь крышу которых уже видно план (снята больше чем наполовину). */
  openIds(): number[] {
    const out: number[] = [];
    if (this.cutId >= 0 && this.alphaOf(this.cutId) < 0.5) out.push(this.cutId);
    for (const [id, a] of this.fading) if (id !== this.cutId && a < 0.5) out.push(id);
    return out;
  }

  /** Дома, у которых крыша снята хотя бы немного: в разрезе и те, где она ещё сходит или возвращается. */
  revealed(): number[] {
    const out = [...this.fading].filter(([, a]) => a < 1).map(([id]) => id);
    if (this.cutId >= 0 && !this.fading.has(this.cutId)) out.push(this.cutId);
    return out;
  }

  /** Дома, где вместо тумана — синька (world/interior): туман на них не ложится. */
  planned: ((id: number) => boolean) | null = null;

  /** Куски фасада дома: колонки, нижний ряд тайлов, высота, px мира (лучи — world/rays). */
  facadeSpans(id: number): { x0: number; x1: number; y: number; h: number }[] {
    const p = this.plans[id];
    return p ? p.runs.map((r) => ({ x0: r.x0, x1: r.x1, y: r.y, h: heightOf(p.kit, r) })) : [];
  }

  /** Плавное снятие и возврат крыш. */
  update(dt: number): void {
    const step = dt / Math.max(0.01, FACADES.layer.fade);
    for (const [id, a] of this.fading) {
      const target = id === this.cutId ? 0 : 1;
      const next = target > a ? Math.min(target, a + step) : Math.max(target, a - step);
      if (next === target) this.fading.delete(id);
      else this.fading.set(id, next);
    }
  }

  /** Дым из труб: точки на всех крышах (Ambience). */
  chimneyPoints(): { x: number; y: number }[] {
    const out: { x: number; y: number }[] = [];
    for (const p of this.plans) out.push(...p.smoke);
    return out;
  }

  // ——— План дома ———

  private plan(b: Building): Plan {
    const map = this.map;
    const w = map.width;
    const h = map.height;
    const ts = map.tileSize;
    const S = FACADES.size;
    const has = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && this.of[y * w + x] === b.id;
    // Низ фасада: тайл дома, под которым не другой дом и не стена. Скала, вода, изгородь или тумба перед домом его не закрывают.
    const bottomAt = new Map<number, number>();
    for (const i of b.tiles) {
      const x = i % w;
      const y = (i - x) / w;
      if (has(x, y + 1)) continue;
      if (y + 1 >= h || this.of[i + w] >= 0 || map.tiles[i + w] === T.WALL || map.tiles[i + w] === T.METAL) continue;
      const prev = bottomAt.get(x);
      if (prev === undefined || y > prev) bottomAt.set(x, y);
    }
    const runs: Run[] = [];
    for (let x = b.x0; x <= b.x1; x++) {
      const y = bottomAt.get(x);
      if (y === undefined) continue;
      const last = runs[runs.length - 1];
      if (last && last.x1 === x - 1 && last.y === y) last.x1 = x;
      else runs.push({ x0: x, x1: x, y, storeys: 1, low: 0, depth: 0, doors: [] });
    }
    // Кусок стены в один тайл (выступ дома) — без фасада: окно туда не влезает, видна крыша до края.
    for (let k = runs.length - 1; k >= 0; k--) if (runs[k].x1 === runs[k].x0 && !b.doors.some((d) => d.side === 2 && d.x === runs[k].x0 && d.y === runs[k].y)) runs.splice(k, 1);
    const M = FACADES.massing;
    const depthAt = (x: number, y: number): number => {
      let yy = y;
      while (has(x, yy - 1)) yy--;
      return (y + 1 - yy) * ts;
    };
    // Набор — по ширине самого широкого ряда (до деления на куски): облик дома от деления не зависит.
    const widest = runs.reduce((a, r) => Math.max(a, r.x1 - r.x0 + 1), 0);
    let kit = facadeKit(b, widest || b.x1 - b.x0 + 1, this.blocks.has(b.id));
    // Сколько этажей влезает в глубину depth (над фасадом остаётся крыша); 0 — мельче этажа.
    const fits = (k: FacadeKit, depth: number, most: number): number => {
      let st = most;
      while (st > 1 && facadeHeight(k, st) > depth - S.minRoof) st--;
      return st > 1 || facadeHeight(flat(k), 1) <= depth - (S.minRoof >> 1) ? st : 0;
    };
    // Глубина у ряда разная (дом буквой Г, уступ сзади) — делим на куски со своей этажностью: главный дом и пристройки.
    const cut: Run[] = [];
    for (const r of runs) {
      const doorAt = (x: number) => b.doors.some((d) => d.side === 2 && d.y === r.y && d.x === x);
      const parts: Run[] = [];
      for (let x = r.x0; x <= r.x1; x++) {
        const depth = depthAt(x, r.y);
        const st = fits(kit, depth, kit.storeys);
        const last = parts[parts.length - 1];
        if (last && last.storeys === st) {
          last.x1 = x;
          last.depth = Math.min(last.depth, depth);
        } else parts.push({ x0: x, x1: x, y: r.y, storeys: st, low: 0, depth, doors: [] });
      }
      // Узкий кусок или разрез через дверь — присоединить к соседу (этажность — по мелкому).
      const join = (i: number, j: number) => {
        const a = parts[Math.min(i, j)];
        const c = parts[Math.max(i, j)];
        a.x1 = c.x1;
        a.depth = Math.min(a.depth, c.depth);
        a.storeys = Math.min(a.storeys, c.storeys);
        parts.splice(Math.max(i, j), 1);
      };
      for (let i = 0; parts.length > 1 && i < parts.length; ) {
        const p = parts[i];
        const next = parts[i + 1];
        if (next && ((doorAt(p.x1) && doorAt(next.x0)) || next.storeys === p.storeys)) {
          join(i, i + 1);
          i = 0;
        } else if (p.x1 - p.x0 + 1 < M.piece) {
          // К тому соседу, который ближе по высоте.
          const prev = parts[i - 1];
          const toPrev = prev && (!next || Math.abs(prev.storeys - p.storeys) <= Math.abs(next.storeys - p.storeys));
          join(i, toPrev ? i - 1 : i + 1);
          i = 0;
        } else i++;
      }
      cut.push(...parts);
    }
    runs.length = 0;
    runs.push(...cut);
    for (const r of runs) {
      // Двери к югу в ряду: соседние тайлы двери — один проём.
      const xs = b.doors.filter((d) => d.side === 2 && d.y === r.y && d.x >= r.x0 && d.x <= r.x1).map((d) => d.x).sort((a, c) => a - c);
      for (const x of xs) {
        const last = r.doors[r.doors.length - 1];
        if (last && last.x1 === x * ts) last.x1 = (x + 1) * ts;
        else r.doors.push({ x0: x * ts, x1: (x + 1) * ts });
      }
      // Широкий вход (3–4 тайла) — несколько дверей рядом, а не одна посреди глухой стены.
      r.doors = r.doors.flatMap((d) => {
        const n = d.x1 - d.x0 > FACADES.wideDoor ? Math.round((d.x1 - d.x0) / 32) : 1;
        return Array.from({ length: n }, (_, i) => ({ x0: d.x0 + ((d.x1 - d.x0) * i) / n, x1: d.x0 + ((d.x1 - d.x0) * (i + 1)) / n }));
      });
      if (b.kind !== 'mass' && b.tiles.some((i) => map.tiles[i] === T.INTERIOR)) r.rooms = this.roomsBehind(r, has);
      // Выступ между крыльями своего дома и узкий кусок стены — ниже, иначе «башенка».
      const width = r.x1 - r.x0 + 1;
      const nook = width <= M.nook && has(r.x0 - 1, r.y) && has(r.x1 + 1, r.y) && !runs.some((q) => q !== r && q.y === r.y && (q.x1 === r.x0 - 1 || q.x0 === r.x1 + 1));
      const most = nook ? 1 : width <= M.narrow.w && runs.length > 1 ? Math.min(M.narrow.storeys, kit.storeys) : width <= 2 ? Math.min(M.narrow.storeys, kit.storeys) : kit.storeys;
      r.storeys = fits(kit, r.depth, most);
      if (!r.storeys) {
        r.storeys = 1;
        r.low = Math.max(12, r.depth - (S.minRoof >> 1));
      }
    }
    // Главный фасад — самый широкий из тех, что с этажами.
    const rank = (r: Run) => (r.x1 - r.x0 + 1) * (r.low ? 0.1 : 1);
    const main = runs.reduce<Run | null>((a, r) => (!a || rank(r) > rank(a) ? r : a), null);
    if (main && main.storeys === 1) kit = flat(kit);
    const X0 = b.x0 * ts;
    const X1 = (b.x1 + 1) * ts;
    const Y0 = b.y0 * ts;
    const mainTop = main ? (main.y + 1) * ts - main.depth : Y0;
    const eave = main ? (main.y + 1) * ts - heightOf(kit, main) : (b.y1 + 1) * ts;
    let gabled = kit.roof === 'ns' && (kit.top === 'step' || kit.top === 'neck' || kit.top === 'bell' || kit.top === 'spout');
    const gableMax = eave - mainTop - 3;
    if (gabled && (!main || main.low || main.x1 - main.x0 + 1 < 3 || gableHeight((main.x1 - main.x0 + 1) * ts, gableMax) < 18)) {
      // Щипцу нет места на крыше — свес и конёк вдоль улицы.
      kit = { ...kit, top: 'eave', roof: 'ew', dormers: kit.family !== 'slum' };
      gabled = false;
    }
    const sign = b.facade && (b.kind === 'shop' || b.kind === 'cafe') ? signs.get(b.facade.sub ?? '') ?? null : b.kind === 'canteen' && b.facade ? ARBAT.canteen.sign : null;
    const plan: Plan = { b, runs, main, kit, sign, eave, gabled, gableMax, chimneys: [], dormers: [], rows: [], smoke: [], entries: [], gear: [], plate: sign ? null : this.plateOf(b) };
    // Трубы — на брандмауэрах по краям (у широкого дома и посередине): только там, где труба целиком над своей крышей.
    const C = FACADES.chimney;
    const base = chimneyBase(kit, Y0, eave);
    const inside = (x0: number, y0: number, x1: number, y1: number): boolean => {
      for (let y = Math.floor(y0 / ts); y <= Math.floor((y1 - 1) / ts); y++) for (let x = Math.floor(x0 / ts); x <= Math.floor((x1 - 1) / ts); x++) if (!has(x, y)) return false;
      return true;
    };
    // Фасад куска закрывает крышу от своего свеса вниз — трубе и слуховому окну там не место.
    const covered = (x0: number, x1: number, y: number) => runs.some((r) => x0 < (r.x1 + 1) * ts && x1 > r.x0 * ts && y > (r.y + 1) * ts - heightOf(kit, r) - 2 && y <= (r.y + 1) * ts);
    // Входы сбоку и сзади: труба над дверью закрыла бы её.
    const face = b.facade && b.facade.use !== 'house' && sign ? b.facade.face ?? 'S' : 'S';
    const A = FACADES.awning.colors;
    plan.entries = entrancesOf(map, this.of, b, {
      sign: sign ?? plan.plate, awning: face !== 'S' && b.facade ? A[hash2(b.facade.x, b.facade.y, 91) % A.length] : null, awningSide: RENDER.facade.awningSide,
      faced: (x, y) => covered(x - 1, x + 1, y),
    });
    if (plan.plate && this.fronted.has(plan.plate)) for (const e of plan.entries) if (this.yard(e.x, e.y, e.side)) e.sign = null;
    const atDoor = (x0: number, x1: number, y0: number, y1: number): boolean => plan.entries.some((e) => {
      const along = e.side === 0;
      const ex = e.x * ts;
      const ey = e.y * ts;
      return x0 < ex + (along ? e.len : ts) + 4 && x1 > ex - 4 && y0 < ey + (along ? ts : e.len) + 4 && y1 > ey - 4;
    });
    const half = (C.w >> 1) + 2;
    const stand = (x: number, step: number): void => {
      for (let i = 0; i < 4; i++, x += step) {
        if (!inside(x - half, base - C.h - 6, x + half, base + 3) || covered(x - half, x + half, base + 2) || atDoor(x - half, x + half, base - C.h - 6, base + 3)) continue;
        if (plan.chimneys.every((q) => Math.abs(q - x) > C.w * 3)) plan.chimneys.push(x);
        return;
      }
    };
    const busy = (x0: number, x1: number, y0: number, y1: number): boolean => covered(x0, x1, y1) || atDoor(x0, x1, y0, y1) || plan.chimneys.some((q) => q > x0 && q < x1 && y0 < base + 4 && y1 > base - C.h - 8);
    if (kit.roof === 'flat') plan.gear = this.gearOf(b, kit, inside, busy);
    else if (gabled) stand(Math.round((X0 + X1) / 2), ts);
    else if (X1 - X0 >= 40) {
      stand(X0 + 7, 8);
      stand(X1 - 8, -8);
      if (X1 - X0 > 200) stand(Math.round((X0 + X1) / 2) + 8, 8);
    }
    if (kit.family === 'civic' && b.tiles.length >= FACADES.block.attic.from) plan.gear = this.gearOf(b, kit, inside, busy);
    plan.smoke = plan.chimneys.map((x) => ({ x, y: base - C.h - 5 }));
    // Слуховые окна — по осям фасада, не под трубой и не там, где щипец эркера.
    if (kit.dormers && main && !gabled && !main.low) {
      const l = facadeLayout(kit, this.spec(plan, main));
      const D = FACADES.dormer;
      const xs = l.axes;
      // Доски вывесок у входов сбоку и сзади лежат на той же крыше — слуховое окно из-под них не выглядывает.
      const boards = plan.entries.flatMap((e) => {
        const s = signBoard(e);
        return s?.v0 ? [entranceRect(e, ts, s.u0, s.v0, s.u0 + s.w, s.v0 + s.h)] : [];
      });
      xs.forEach((x, i) => {
        if (!(kit.roof === 'mansard' || xs.length <= 2 || i % 2 === 1)) return;
        if (l.oriels.some((o) => x + D.w > o.x - 2 && x - D.w < o.x + o.w + 2)) return;
        if (plan.chimneys.some((q) => Math.abs(q - x) < C.w + D.w / 2 && base + 2 > eave - D.h - 8)) return;
        if (boards.some(([bx, by, bw, bh]) => x - D.w / 2 - 3 < bx + bw && x + D.w / 2 + 3 > bx && eave - D.h - 8 < by + bh && eave > by)) return;
        if (inside(x - D.w / 2 - 1, eave - D.h - 6, x + D.w / 2 + 2, eave)) plan.dormers.push(x);
      });
    }
    const rows = plan.rows;
    for (let y = b.y0; y <= b.y1; y++) {
      let x = b.x0;
      while (x <= b.x1) {
        if (!has(x, y)) {
          x++;
          continue;
        }
        const s = x;
        while (x + 1 <= b.x1 && has(x + 1, y)) x++;
        rows.push(y, s, x);
        x++;
      }
    }
    return plan;
  }

  /** Комнаты за нижним рядом куска r: пол сразу за стеной (в толстой — через клетку-другую), куски одной комнаты — вместе. */
  private roomsBehind(r: Run, has: (x: number, y: number) => boolean): RoomSpan[] {
    const { map } = this;
    const ts = map.tileSize;
    const out: RoomSpan[] = [];
    for (let x = r.x0; x <= r.x1; x++) {
      if (map.tileAt(x, r.y) === T.DOOR) continue;
      let n = 1;
      while (n < FACADES.layout.rooms.deep && has(x, r.y - n) && (map.tileAt(x, r.y - n) === T.WALL || map.tileAt(x, r.y - n) === T.METAL)) n++;
      const t = map.tileAt(x, r.y - n);
      if (!has(x, r.y - n) || (t !== T.INTERIOR && t !== T.BARRIER)) continue;
      const last = out[out.length - 1];
      if (last && last.x1 === x * ts && last.deep === n) last.x1 += ts;
      else out.push({ x0: x * ts, x1: (x + 1) * ts, deep: n });
    }
    return out;
  }

  /** Оборудование плоской кровли, мансардные окна большой скатной: по сетке, только там, где место целиком на своей крыше и не под фасадом. */
  private gearOf(b: Building, kit: FacadeKit, inside: (x0: number, y0: number, x1: number, y1: number) => boolean, busy: (x0: number, x1: number, y0: number, y1: number) => boolean): Gear[] {
    const flat = kit.roof === 'flat';
    const G = flat ? FACADES.block.gear : FACADES.block.attic;
    const ts = this.map.tileSize;
    const out: Gear[] = [];
    for (let ty = b.y0 + 2; ty < b.y1; ty += G.stepY) {
      for (let tx = b.x0 + 2; tx < b.x1; tx += G.stepX) {
        const h = hash2(tx, ty, kit.seed);
        if ((h % 1000) / 1000 >= G.share) continue;
        // Окна ската — ровными рядами, оборудование плоской кровли — вразброс.
        const x = tx * ts + (flat ? (h >>> 10) % ts : 8);
        const y = ty * ts + (flat ? (h >>> 16) % (ts >> 1) : 8);
        if (!inside(x - 26, y - 24, x + 28, y + 14) || busy(x - 26, x + 28, y - 24, y + 14)) continue;
        out.push({ kind: flat ? GEAR[(h >>> 20) % GEAR.length] : 'attic', x, y });
      }
    }
    return out;
  }

  /** Описание куска фасада r для раскладки и рисования (world/facadeLayout.ts). */
  spec(p: Plan, r: Run): FacadeSpec {
    const ts = this.map.tileSize;
    const main = r === p.main;
    const { b } = p;
    const shop = p.sign !== null && r.doors.length > 0 && !r.low;
    const A = FACADES.awning.colors;
    const bottom = (r.y + 1) * ts;
    return {
      X0: r.x0 * ts, X1: (r.x1 + 1) * ts, bottom, storeys: r.storeys, doors: r.doors, sign: shop ? p.sign : null, gable: main && p.gabled, low: r.low || undefined, main,
      room: p.kit.roof === 'mansard' ? 0 : r.depth - heightOf(p.kit, r),
      awning: shop ? A[hash2(b.facade!.x, b.facade!.y, 91) % A.length] : null,
      trade: shop ? (b.kind === 'canteen' ? 'canteen' : b.facade!.sub ?? null) : null,
      rooms: r.rooms,
      plate: r.doors.length && !r.low && p.plate && !(this.fronted.has(p.plate) && this.yard(r.doors[0].x0 / ts, r.y, 2)) ? p.plate : null,
    };
  }

  // ——— Рисование дома ———

  /** Дом целиком в ctx (пиксели мира): крыша по контуру, края, фасады рядов, щипец, козырьки входов сбоку и сзади. */
  paint(ctx: CanvasRenderingContext2D, id: number, rec: FacadeRecord | null): void {
    const p = this.plans[id];
    const { b, kit: k } = p;
    const ts = this.map.tileSize;
    const X0 = b.x0 * ts;
    const X1 = (b.x1 + 1) * ts;
    const Y0 = b.y0 * ts;
    const Y1 = (b.y1 + 1) * ts;
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < p.rows.length; i += 3) ctx.rect(p.rows[i + 1] * ts, p.rows[i] * ts, (p.rows[i + 2] - p.rows[i + 1] + 1) * ts, ts);
    ctx.clip();
    if (k.roof === 'flat') flatRoof(ctx, k, X0, Y0, X1, Y1);
    else paintRoof(ctx, k, X0, Y0, X1, Y1, p.eave, { dormers: p.dormers, chimneys: p.chimneys }, rec);
    ctx.restore();
    this.edges(ctx, b, k.roof === 'flat');
    for (const g of p.gear) paintGear(ctx, g, k.seed, rec);
    for (const r of p.runs) {
      const s = this.spec(p, r);
      paintFacade(ctx, kitOf(k, r), s, rec);
      if (s.gable) gable(ctx, k, s.X0, s.X1, s.bottom - facadeHeight(k, r.storeys), rec, p.gableMax);
    }
    for (const o of this.edgeWindows.get(id) ?? []) if (!p.runs.some((r) => o.y * ts > (r.y + 1) * ts - heightOf(k, r) - 2 && o.x >= r.x0 && o.x <= r.x1)) edgeWindow(ctx, k, o, ts, rec);
    for (const e of p.entries) paintEntrance(ctx, k, e, ts, rec);
  }

  /** Края скатной крыши: шов с соседней крышей, карниз над открытым местом (не там, где фасад). */
  private edges(ctx: CanvasRenderingContext2D, b: Building, flat = false): void {
    const { map } = this;
    const w = map.width;
    const ts = map.tileSize;
    for (const i of b.tiles) {
      const x = i % w;
      const y = (i - x) / w;
      for (let k = 0; k < 4; k++) {
        if (k === 2 && !flat) continue;
        const nx = x + (k === 1 ? 1 : k === 3 ? -1 : 0);
        const ny = y + (k === 0 ? -1 : k === 2 ? 1 : 0);
        if (this.buildingAt(nx, ny) === b.id) continue;
        if (flat) {
          parapet(ctx, x * ts, y * ts, ts, k);
          continue;
        }
        const other = this.buildingAt(nx, ny) >= 0;
        ctx.fillStyle = other ? FACADES.seam : FACADES.eaveLine;
        const X = x * ts;
        const Y = y * ts;
        const d = other ? 1 : 2;
        if (k === 0) ctx.fillRect(X, Y, ts, d);
        else if (k === 1) ctx.fillRect(X + ts - d, Y, d, ts);
        else ctx.fillRect(X, Y, d, ts);
      }
    }
  }

  /**
   * Контур дома в разрезе: пунктир по внешнему краю (экранные координаты через v). Штрихи — прямоугольниками: одним пунктирным
   * путём из сотен отрезков контур общежития стоил видеокарте ~2 мс каждый кадр.
   */
  outline(ctx: CanvasRenderingContext2D, v: View, id: number): void {
    const p = this.plans[id];
    if (!p) return;
    const ts = this.map.tileSize;
    const s = v.scale;
    const C = FACADES.cut;
    const X = (x: number) => Math.round((x * ts - v.left) * s) + 0.5;
    const Y = (y: number) => Math.round((y * ts - v.top) * s) + 0.5;
    const lw = C.width * Math.max(1, s / 2);
    const on = C.dash[0] * s;
    const step = on + C.dash[1] * s;
    const across = (x0: number, x1: number, y: number) => {
      for (let x = x0; x < x1; x += step) ctx.fillRect(x, y - lw / 2, Math.min(on, x1 - x), lw);
    };
    const down = (y0: number, y1: number, x: number) => {
      for (let y = y0; y < y1; y += step) ctx.fillRect(x - lw / 2, y, lw, Math.min(on, y1 - y));
    };
    ctx.save();
    ctx.fillStyle = C.outline;
    ctx.globalAlpha = 1 - this.alphaOf(id);
    const w = this.map.width;
    for (const i of p.b.tiles) {
      const x = i % w;
      const y = (i - x) / w;
      const [x0, x1, y0, y1] = [X(x), X(x + 1), Y(y), Y(y + 1)];
      if (x1 < -lw || y1 < -lw || x0 > v.width + lw || y0 > v.height + lw) continue;
      if (this.buildingAt(x, y - 1) !== id) across(x0, x1, y0);
      if (this.buildingAt(x, y + 1) !== id) across(x0, x1, y1 - 1);
      if (this.buildingAt(x - 1, y) !== id) down(y0, y1, x0);
      if (this.buildingAt(x + 1, y) !== id) down(y0, y1, x1 - 1);
    }
    ctx.restore();
  }

  // ——— Кэш ———

  private build(id: number): Cached {
    const t0 = performance.now();
    const p = this.plans[id];
    const b = p.b;
    const ts = this.map.tileSize;
    const pad = FACADES.layer.pad;
    const x = b.x0 * ts - pad;
    const y = b.y0 * ts - pad;
    const w = (b.x1 - b.x0 + 1) * ts + pad * 2;
    const h = (b.y1 - b.y0 + 1) * ts + pad * 2;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.translate(-x, -y);
    const rec = emptyRecord();
    this.paint(ctx, id, rec);
    const c: Cached = { canvas, x, y, w, h, rec, used: this.frame };
    this.cache.set(id, c);
    this.pixels += w * h;
    this.stats.built++;
    this.stats.buildMs += performance.now() - t0;
    return c;
  }

  /** Вытеснить давно не видные дома, пока кэш больше maxPixels. */
  private evict(): void {
    if (this.pixels <= FACADES.layer.maxPixels) return;
    const old = [...this.cache.entries()].filter(([, c]) => c.used < this.frame - 2).sort((a, b) => a[1].used - b[1].used);
    for (const [id, c] of old) {
      if (this.pixels <= FACADES.layer.maxPixels * 0.8) break;
      this.cache.delete(id);
      this.pixels -= c.w * c.h;
      this.stats.evicted++;
    }
  }

  /** Построить заранее дома вокруг точки (старт игры, телепорт). */
  prebuild(x: number, y: number, radius: number = FACADES.layer.prebuild): void {
    const ts = this.map.tileSize;
    for (const p of this.order) {
      const b = p.b;
      const cx = Math.max(b.x0 * ts, Math.min(x, (b.x1 + 1) * ts));
      const cy = Math.max(b.y0 * ts, Math.min(y, (b.y1 + 1) * ts));
      if (Math.hypot(cx - x, cy - y) <= radius && !this.cache.has(b.id)) this.build(b.id);
    }
  }

  /** Сбросить кэш (сменилась карта или вид). */
  clear(): void {
    this.cache.clear();
    this.pixels = 0;
  }

  // ——— Кадр ———

  /** Прямоугольник холста дома на экране (округлённо: соседи стыкуются без щелей). */
  private screenRect(c: { x: number; y: number; w: number; h: number }, v: View): [number, number, number, number] {
    const s = v.scale;
    const X0 = Math.round((c.x - v.left) * s);
    const Y0 = Math.round((c.y - v.top) * s);
    return [X0, Y0, Math.round((c.x + c.w - v.left) * s) - X0, Math.round((c.y + c.h - v.top) * s) - Y0];
  }

  private inView(b: Building, v: View, m: number): boolean {
    const ts = this.map.tileSize;
    const R = v.left + v.width / v.scale;
    const B = v.top + v.height / v.scale;
    return (b.x1 + 1) * ts >= v.left - m && b.x0 * ts <= R + m && (b.y1 + 1) * ts >= v.top - m && b.y0 * ts <= B + m;
  }

  /**
   * Крыши и фасады в кадре (кроме дома в разрезе), двери фасадов по состоянию. Холсты строятся не дольше budget мс за
   * кадр — сначала те, что на экране, потом запас вокруг; дом без холста — заглушка цветом крыши (комнат сквозь неё не
   * видно).
   */
  draw(ctx: CanvasRenderingContext2D, v: View): void {
    if (!this.enabled) return;
    this.frame++;
    const t0 = performance.now();
    const L = FACADES.layer;
    ctx.imageSmoothingEnabled = false;
    const frame = this.inFrame(v);
    let spare = false;
    for (const p of frame) {
      const b = p.b;
      if (!this.inView(b, v, L.pad)) {
        spare = spare || !this.cache.has(b.id);
        continue;
      }
      let c = this.cache.get(b.id);
      if (!c && performance.now() - t0 < L.budget) c = this.build(b.id);
      const a = this.alphaOf(b.id);
      if (a <= 0.01) continue;
      ctx.globalAlpha = a;
      if (!c) {
        this.placeholder(ctx, v, p);
        continue;
      }
      c.used = this.frame;
      const [X, Y, W, H] = this.screenRect(c, v);
      ctx.drawImage(c.canvas, X, Y, W, H);
      if (this.doorLook && (c.rec.doors.length || c.rec.sides.length)) this.doors(ctx, c, X, Y, W, H);
    }
    ctx.globalAlpha = 1;
    this.inWindows(ctx, v, null);
    // Запас вокруг экрана — на остаток времени: дома готовы раньше, чем покажутся.
    if (spare) {
      for (const p of frame) {
        if (performance.now() - t0 >= L.budget) break;
        if (!this.cache.has(p.b.id) && this.inView(p.b, v, L.margin)) this.build(p.b.id);
      }
    }
    this.evict();
  }

  /** Люди в окнах первого этажа: днём — в тёмном стекле, ночью (night) — тенью в горящем. */
  private inWindows(ctx: CanvasRenderingContext2D, v: View, night: number | null): void {
    const { map, region } = this;
    if (!region) return;
    const ts = map.tileSize;
    const V = FACADES.view;
    const [x1, y1] = [v.left + v.width / v.scale, v.top + v.height / v.scale];
    let set = false;
    for (const c of this.folk) {
      if (!c.alive || c.downed || c.asleep || c.x < v.left || c.x > x1 || c.y < v.top || c.y > y1) continue;
      const i = Math.floor(c.y / ts) * map.width + Math.floor(c.x / ts);
      const id = this.of[i];
      const house = id >= 0 && this.alphaOf(id) > 0.99 ? this.cache.get(id) : undefined;
      if (!house) continue;
      for (const w of house.rec.windows) {
        const r = w.room;
        if (!r || r.region !== region[i] || r.drawn || (night !== null && !isLit(w, night))) continue;
        const depth = w.street - r.deep * ts - c.y;
        if (depth < 0 || depth > V.far * 2) continue;
        if (!set) ctx.save();
        set = true;
        const [X, Y, W, H] = this.screenRect(house, v);
        ctx.setTransform(W / house.w, 0, 0, H / house.h, X - (house.x * W) / house.w, Y - (house.y * H) / house.h);
        drawInWindow(ctx, w, c.x, depth, V.cloth[c.pid % V.cloth.length], night !== null);
      }
    }
    if (set) ctx.restore();
  }

  /** Двери фасада: открытые и выбитые — поверх кэша, в масштабе холста дома. */
  private doors(ctx: CanvasRenderingContext2D, c: Cached, X: number, Y: number, W: number, H: number): void {
    const ts = this.map.tileSize;
    let set = false;
    const world = (): void => {
      if (set) return;
      ctx.save();
      const sx = W / c.w;
      const sy = H / c.h;
      ctx.setTransform(sx, 0, 0, sy, X - c.x * sx, Y - c.y * sy);
      set = true;
    };
    for (const d of c.rec.doors) {
      const look = this.doorLook!(Math.floor((d.x0 + 1) / ts), Math.floor((d.bottom - 1) / ts));
      const open = this.openOf(d as FacadeDoor);
      if (look !== 'broken' && open <= 0.01) continue;
      world();
      drawDoorState(ctx, d as FacadeDoor, look === 'broken' ? look : 'open', open);
    }
    for (const d of c.rec.sides) {
      const look = this.doorLook!(d.e.x, d.e.y);
      const open = this.openAt(d.e.x, d.e.y);
      if (look !== 'broken' && open <= 0.01) continue;
      world();
      drawSideDoor(ctx, d, ts, look === 'broken' ? look : 'open', open);
    }
    if (set) ctx.restore();
  }

  /** Насколько распахнута дверь фасада (закрывающаяся — ещё нет). */
  private openOf(d: FacadeDoor): number {
    const ts = this.map.tileSize;
    return this.openAt(Math.floor((d.x0 + 1) / ts), Math.floor((d.bottom - 1) / ts));
  }

  private openAt(tx: number, ty: number): number {
    if (this.doorOpen) return this.doorOpen(tx, ty);
    return this.doorLook && this.doorLook(tx, ty) !== 'closed' ? 1 : 0;
  }

  /** Дом ещё без холста: крыша по рядам тайлов и светлая стена главного фасада под ней — без деталей. */
  private placeholder(ctx: CanvasRenderingContext2D, v: View, p: Plan): void {
    const ts = this.map.tileSize;
    const s = v.scale;
    const c = p.kit.roofColor;
    ctx.fillStyle = `hsl(${c.h} ${c.s}% ${c.l - 4}%)`;
    for (let i = 0; i < p.rows.length; i += 3) {
      const X0 = Math.round((p.rows[i + 1] * ts - v.left) * s);
      const Y0 = Math.round((p.rows[i] * ts - v.top) * s);
      ctx.fillRect(X0, Y0, Math.round(((p.rows[i + 2] + 1) * ts - v.left) * s) - X0, Math.round(((p.rows[i] + 1) * ts - v.top) * s) - Y0);
    }
    const wc = p.kit.wallColor;
    ctx.fillStyle = `hsl(${wc.h} ${wc.s}% ${wc.l - 4}%)`;
    for (const r of p.runs) {
      const X0 = Math.round((r.x0 * ts - v.left) * s);
      const Y1 = Math.round(((r.y + 1) * ts - v.top) * s);
      const Y0 = Math.round(((r.y + 1) * ts - heightOf(p.kit, r) - v.top) * s);
      ctx.fillRect(X0, Y0, Math.round(((r.x1 + 1) * ts - v.left) * s) - X0, Y1 - Y0);
    }
    this.stats.placeholders++;
  }

  /** Ночью после затемнения: горящие окна, витрины, слуховые окна, фонари у дверей (своим часом отбоя). */
  /** halos — ореолы здесь же (лист ассетов); в игре они в буфере свечения (forEachGlow → Lighting). */
  drawLit(ctx: CanvasRenderingContext2D, v: View, night: number, lamps: number, halos = false): void {
    if (!this.enabled || lamps <= 0.02) return;
    for (const p of this.inFrame(v)) {
      const b = p.b;
      const c = this.cache.get(b.id);
      if (!c || !this.inView(b, v, FACADES.layer.pad)) continue;
      const a = this.alphaOf(b.id);
      if (a <= 0.01) continue;
      const [X, Y, W, H] = this.screenRect(c, v);
      ctx.save();
      const sx = W / c.w;
      const sy = H / c.h;
      ctx.setTransform(sx, 0, 0, sy, X - c.x * sx, Y - c.y * sy);
      drawLit(ctx, c.rec, night, lamps * a, halos);
      if (this.doorLook) for (const d of c.rec.doors) {
        const open = this.openOf(d);
        if (open > 0.05 && homeLit(c.rec, night)) drawDoorGlow(ctx, d, open, Math.min(1, lamps * a) * (this.doorTaken?.((d.lx0 + d.lx1) / 2, d.bottom - 6) ? DOOR_LOOK.spill.taken : 1));
      }
      if (this.doorLook) for (const d of c.rec.sides) {
        const open = this.openAt(d.e.x, d.e.y);
        if (open <= 0.05 || !homeLit(c.rec, night)) continue;
        const q = entrancePoint(d.e, this.map.tileSize, d.e.len / 2, 0);
        drawSideGlow(ctx, d, this.map.tileSize, open, Math.min(1, lamps * a) * (this.doorTaken?.(q.x, q.y) ? DOOR_LOOK.spill.taken : 1));
      }
      ctx.restore();
    }
    this.inWindows(ctx, v, night);
  }

  /**
   * Ореолы горящих окон и фонарей у дверей — в буфер свечения (Lighting.facadeGlows): fn(x, y, радиус, сила) в
   * пикселях мира. С дома в разрезе — слабее (крыша снята, видно стекло изнутри).
   */
  forEachGlow(v: View, night: number, fn: (x: number, y: number, r: number, power: number) => void): void {
    if (!this.enabled) return;
    const N = FACADES.night;
    for (const p of this.inFrame(v)) {
      const c = this.cache.get(p.b.id);
      if (!c || !this.inView(p.b, v, N.lampR)) continue;
      const a = this.alphaOf(p.b.id);
      if (a <= 0.01) continue;
      for (const w of c.rec.windows) {
        if (!isLit(w, night)) continue;
        glowSpots(w, N.wide, (x, size) => fn(x, w.y + w.h / 2, size * N.haloR * 0.75, N.haloPower * a));
      }
      for (const l of c.rec.lamps) fn(l.x, l.y, N.lampR * (l.dim ? 1 : 1.3), N.lampGlow * a * (l.dim ? FACADES.entry.lamp.glow : 1));
    }
  }

  /** Горящие жилые окна в кадре не выше третьего этажа (голоса из окон — StreetSceneView): середина верха, px мира. */
  litWindows(v: View, night: number, out: { x: number; y: number }[]): void {
    out.length = 0;
    if (!this.enabled) return;
    for (const p of this.inFrame(v)) {
      const c = this.cache.get(p.b.id);
      if (!c || p.b.id === this.cut) continue;
      for (const w of c.rec.windows) if (w.storey < 3 && !w.trade && isLit(w, night)) out.push({ x: w.x + w.w / 2, y: w.y });
    }
  }

  /**
   * Свет горящих окон и фонарей на мостовую перед фасадом (для карты света): fn(x, y, сила) в пикселях мира.
   * Окна выше первого этажа светят слабее.
   */
  forEachLight(v: View, night: number, fn: (x: number, y: number, power: number) => void): void {
    if (!this.enabled) return;
    const N = FACADES.night;
    for (const p of this.inFrame(v)) {
      const c = this.cache.get(p.b.id);
      if (!c || !this.inView(p.b, v, N.spillR)) continue;
      for (const w of c.rec.windows) {
        if (w.storey > 3 || !isLit(w, night)) continue;
        glowSpots(w, N.spillR, (x) => fn(x, w.street + N.spill, w.storey === 0 ? 1 : N.upper));
      }
      for (const l of c.rec.lamps) if (l.ground) fn(l.ground.x, l.ground.y, N.lampPower * FACADES.entry.lamp.light);
      else if (l.ground === undefined) fn(l.x, l.street + N.spill, N.lampPower);
      if (this.doorLook) for (const d of c.rec.sides) {
        const open = this.openAt(d.e.x, d.e.y);
        if (open <= 0.05 || !homeLit(c.rec, night)) continue;
        const q = entrancePoint(d.e, this.map.tileSize, d.e.len / 2, DOOR_LOOK.spill.ahead);
        fn(q.x, q.y, DOOR_LOOK.spill.power * open);
      }
      // Дверь открыта — свет из прихожей на мостовую.
      if (this.doorLook) for (const d of c.rec.doors) {
        const open = this.openOf(d);
        if (open > 0.05 && homeLit(c.rec, night)) fn((d.lx0 + d.lx1) / 2, d.bottom + DOOR_LOOK.spill.ahead, DOOR_LOOK.spill.power * open);
      }
    }
  }

  /** Тайлы кадра под крышами (fogRects), начатые полосы [x0, x1, y0] прошлого ряда и готовые прямоугольники. */
  private roofed = new Uint8Array(0);
  private strips: number[] = [];
  private readonly fogAt: number[] = [];

  /**
   * Где ложится туман войны — экран без крыш в кадре: прямоугольники (x, y, w, h подряд) в целых пикселях экрана, не
   * пересекаются. Крыши видно и за домами (камера сверху), закрыты улицы, которых игрок не видит. Одинаковые полосы
   * соседних рядов тайлов — одним прямоугольником: на экран их десятки, а не сотни.
   */
  fogRects(v: View): readonly number[] {
    const out = this.fogAt;
    out.length = 0;
    const ts = this.map.tileSize;
    const s = v.scale;
    const tx0 = Math.floor(v.left / ts);
    const ty0 = Math.floor(v.top / ts);
    const w = Math.floor((v.left + v.width / s) / ts) - tx0 + 1;
    const h = Math.floor((v.top + v.height / s) / ts) - ty0 + 1;
    if (this.roofed.length < w * h) this.roofed = new Uint8Array(w * h);
    const mark = this.roofed;
    mark.fill(0, 0, w * h);
    if (this.enabled) {
      for (const p of this.inFrame(v)) {
        if ((this.alphaOf(p.b.id) < 0.5 && !this.planned?.(p.b.id)) || !this.inView(p.b, v, 0)) continue;
        for (let i = 0; i < p.rows.length; i += 3) {
          const y = p.rows[i] - ty0;
          if (y < 0 || y >= h) continue;
          const a = Math.max(0, p.rows[i + 1] - tx0);
          const b = Math.min(w - 1, p.rows[i + 2] - tx0);
          if (b >= a) mark.fill(1, y * w + a, y * w + b + 1);
        }
      }
    }
    // Края тайлов — тем же округлением, что у холстов крыш.
    const X = (t: number): number => Math.max(0, Math.min(v.width, Math.round(((tx0 + t) * ts - v.left) * s)));
    const Y = (t: number): number => Math.max(0, Math.min(v.height, Math.round(((ty0 + t) * ts - v.top) * s)));
    const close = (x0: number, x1: number, y0: number, y1: number): void => {
      const x = X(x0);
      const y = Y(y0);
      const cw = X(x1) - x;
      const ch = Y(y1) - y;
      if (cw > 0 && ch > 0) out.push(x, y, cw, ch);
    };
    let was = this.strips;
    was.length = 0;
    for (let y = 0; y <= h; y++) {
      const now: number[] = [];
      let k = 0;
      for (let x = 0; y < h && x < w; x++) {
        if (mark[y * w + x]) continue;
        const a = x;
        while (x < w && !mark[y * w + x]) x++;
        // Полосы ряда идут слева направо: те из прошлого ряда, что левее и не продолжились, — готовы.
        while (k < was.length && was[k] < a) {
          close(was[k], was[k + 1], was[k + 2], y);
          k += 3;
        }
        if (k < was.length && was[k] === a && was[k + 1] === x) {
          now.push(a, x, was[k + 2]);
          k += 3;
        } else now.push(a, x, y);
      }
      for (; k < was.length; k += 3) close(was[k], was[k + 1], was[k + 2], y);
      was = now;
    }
    this.strips = was;
    return out;
  }
}
