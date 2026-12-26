/** Описание системы — docs/rendering.md («Дом изнутри»). */
import type { View } from '../../core/Camera';
import type { Character } from '../../entities/Character';
import type { DoorGroup } from '../../systems/DoorSystem';
import type { Furnish, Furnishings } from '../../systems/Furnishings';
import type { StandingProps } from '../CordonView';
import type { DoorSwing } from '../DoorSwing';
import type { Furniture } from '../furnish';
import type { GameMap } from '../GameMap';
import type { RoofLayer } from '../RoofLayer';
import type { VisibilityPolygon } from '../visibility';
import { windowOn, type WindowSpot } from '../windows';
import { openingsOf } from '../facadeWindows';
import { Peek } from './peek';
import type { BuildingKind } from '../buildings';
import { INTERIOR } from '../../config/interiorLook';
import { PIXEL } from '../../config/pixelPawns';
import { FogRenderer } from '../FogRenderer';
import { drawBack, drawCover, drawFront, drawItem, isFlat } from './furniture';
import { BakeCache } from '../bake';
import { doorBox, drawDoor, drawGate, drawGrate } from './doors';
import { drawSun, houseSteps } from './house';
import { Known } from './known';
import { House, TS, type Ctx, type Item, type Rect } from './model';
import { dip } from './paint';
import { planSteps } from './plan';
import { drawGoodsAt, drawShop } from './shopGoods';
import type { StreetShop } from '../../systems/StreetShops';
import { Seating, placesOf } from './seating';
import { T } from '../tiles';

type Sheet = { canvas: HTMLCanvasElement; s: number };
type Kind = 'model' | 'plan';
/** Начатый холст и что на нём осталось нарисовать. */
interface Job { sheet: Sheet; steps: Iterator<void> }
/**
 * Открытый дом: холсты макета, чертежа и солнца из окон (jobs — недорисованные), дымка tint; known — что игрок уже знает, dots и seen —
 * оно же точками, по две на клетку (непрозрачная — не видел); runs — клетки дома прямоугольниками (клетки карты).
 */
interface Entry { H: House; places: ReturnType<typeof placesOf>; solid: Item[]; model: Sheet | null; plan: Sheet | null; sun: Sheet | null; jobs: Partial<Record<Kind, Job>>; runs: Rect[]; tint: HTMLCanvasElement; seen: HTMLCanvasElement; known: Known; dots: ImageData; doors: DoorGroup[]; shop: StreetShop | null; used: number }
interface Prop { x: number; y: number; draw(ctx: Ctx, v: View): void }

const KINDS: ReadonlySet<BuildingKind> = new Set<BuildingKind>(['house', 'shop', 'cafe', 'dorm', 'villa', 'civic', 'canteen']);

/** Дома с казённой мебелью: там людей рассаживает Seating (в квартирах и кафе у мебели свои места). */
const PUBLIC: ReadonlySet<BuildingKind> = new Set<BuildingKind>(['civic', 'canteen']);

/** Клетки дома прямоугольниками: ряды одинаковой ширины — вместе. */
function runsOf(H: House): Rect[] {
  const out: Rect[] = [];
  const { x0, y0, x1, y1 } = H.b;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (H.cell(x, y) === 'out') continue;
    const a = x;
    while (x <= x1 && H.cell(x, y) !== 'out') x++;
    const up = out.find((r) => r.x === a && r.w === x - a && r.y + r.h === y);
    if (up) up.h++;
    else out.push({ x: a, y, w: x - a, h: 1 });
  }
  return out;
}

/** Холст w × h px мира в масштабе s, начало — в точке (x, y) мира. */
function sheet(x: number, y: number, w: number, h: number, s: number): Sheet & { g: Ctx } {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * s);
  canvas.height = Math.ceil(h * s);
  const g = canvas.getContext('2d')!;
  g.setTransform(s, 0, 0, s, -x * s, -y * s);
  return { canvas, s, g };
}

/** Память холста — сразу, не дожидаясь сборщика мусора: у больших домов это десятки мегабайт. */
function free(s: Sheet | null | undefined): void {
  if (s) s.canvas.width = s.canvas.height = 0;
}

/**
 * Дом в разрезе: белый макет там, где игрок видит, синька там, где ещё не был, и макет под синей дымкой там, где был, но
 * сейчас не видит. Рисует жилые дома, общежития, особняки и лавки просторного города (в остальных — прежние слои):
 * drawHouses — под людьми, вместо пола и мебели; drawPlan — поверх, вместо тумана; collect и draw — мебель, которая закрывает
 * людей позади (EntityRenderer.props).
 * Дом рисуется в два холста один раз, дальше — готовой картинкой. Рисуется по кусочку: заранее, пока игрок идёт к двери (ahead), или
 * под крышей, которая ещё сходит; иначе — сразу, синька следующим кадром после макета.
 */
export class InteriorLayer implements StandingProps {
  readonly list: Prop[] = [];
  readonly stats = { built: 0, ms: 0 };
  private readonly ids = new Set<number>();
  private readonly houses = new Map<number, Entry>();
  private readonly sprites = new Map<string, Sheet>();
  private readonly itemOf = new Map<Furnish, Item>();
  private readonly fog = new FogRenderer();
  private over: HTMLCanvasElement | null = null;
  private frame = 0;
  private scale = 0;
  private scaleAt = 0;

  constructor(
    private readonly map: GameMap,
    private readonly roofs: RoofLayer,
    private readonly windows: readonly WindowSpot[],
    private readonly shop: readonly Furniture[],
    private readonly furnishings: Furnishings,
    private readonly swing: DoorSwing,
    private readonly shops: () => readonly StreetShop[],
  ) {
    const wall = (x: number, y: number) => { const t = map.tileAt(x, y); return t === T.WALL || t === T.METAL; };
    this.peek = new Peek(map, openingsOf(windows, TS, wall), (x, y) => roofs.buildingAt(x, y));
    if (!map.poisOf('furn').length) return;
    for (const b of roofs.list) {
      if (!KINDS.has(b.kind)) continue;
      this.ids.add(b.id);
      for (const d of b.doors) this.gates.push({ x: (d.x + 0.5) * TS, y: (d.y + 0.5) * TS, id: b.id });
    }
  }

  /** Что видно в окно, в которое игрок смотрит с улицы. */
  readonly peek: Peek;
  private peeked: HTMLCanvasElement | null = null;
  private mask: HTMLCanvasElement | null = null;

  /** Входы домов-макетов, px мира. */
  private readonly gates: { x: number; y: number; id: number }[] = [];
  /** Когда кончится время кадра на дома, где крыша ещё сходит; работали ли в этом кадре над открытым домом. */
  private until = 0;
  private busy = false;

  /** Игрок (x, y) со скоростью (vx, vy) идёт к двери — дом за ней рисуется заранее: на пороге рывка нет. Раз в кадр, после drawPlan. */
  ahead(x: number, y: number, vx: number, vy: number): void {
    const A = INTERIOR.ahead;
    if (!this.scale || this.busy) return;
    const sx = vx * A.time;
    const sy = vy * A.time;
    const len = sx * sx + sy * sy;
    let id = -1;
    let best = Infinity;
    for (let i = 0; i < this.gates.length; i++) {
      const d = this.gates[i];
      const dx = d.x - x;
      const dy = d.y - y;
      const k = len > 1 ? Math.max(0, Math.min(1, (dx * sx + dy * sy) / len)) : 0;
      if (Math.abs(dx - sx * k) > A.side || Math.abs(dy - sy * k) > A.side) continue;
      const far = dx * dx + dy * dy;
      if (far < best) { best = far; id = d.id; }
    }
    if (id < 0 && this.ids.has(this.peek.soon)) id = this.peek.soon;
    if (id < 0) return;
    // Сам дом — комнаты и вещи — уже работа на кадр.
    const had = this.houses.has(id);
    const e = this.entry(id);
    const until = performance.now() + A.ms;
    if (had && this.work(e, 'model', until)) this.work(e, 'plan', until);
  }

  /** Мебель внесли, вынесли (px мира): дом рисуется заново, а что игрок о нём знает — помнит. */
  redo(x: number, y: number): void {
    const id = this.roofs.buildingAtPoint(x, y);
    const old = this.houses.get(id);
    if (!old) return;
    this.houses.delete(id);
    for (const s of [old.model, old.plan, old.sun, old.jobs.model?.sheet, old.jobs.plan?.sheet]) free(s);
    const e = this.entry(id);
    Object.assign(e, { known: old.known, seen: old.seen, dots: old.dots, used: old.used });
  }

  /** Что живёт на столе бара номер fix (кружки, карты, шары) — поверх стола, который рисуют заново над тем, кто за ним (Game). */
  liveTop: ((ctx: Ctx, v: View, fix: number) => void) | null = null;
  private readonly seating = new Seating();
  private now = 0;
  /** Отбой: арестанты лежат (Game). */
  night: () => boolean = () => false;
  /** Насколько солнце светит в окна: 0 — ночь, 1 — ясный день (Game). */
  sun: () => number = () => 1;

  /**
   * Под крышей не льёт: вырезать открытые дома из того, что рисуют следом (струи дождя, туман). true — вырезаны, вернуть холст
   * (restore) должен вызвавший.
   */
  shelter(ctx: Ctx, v: View): boolean {
    const open = this.roofs.revealed().filter((id) => this.ids.has(id));
    if (!open.length) return false;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, v.width, v.height);
    for (const id of open) for (const r of this.entry(id).runs) ctx.rect((r.x * TS - v.left) * v.scale, (r.y * TS - v.top) * v.scale, r.w * TS * v.scale, r.h * TS * v.scale);
    ctx.clip('evenodd');
    return true;
  }

  /** Есть ли дома-макеты вообще (в тесном городе их нет — рисуют прежние слои). */
  get on(): boolean {
    return this.ids.size > 0;
  }

  /** Рисует ли дом id этот слой (тогда прежние слои мебели и дверей его пропускают). */
  has(id: number): boolean {
    return this.ids.has(id);
  }

  /** Свободное от мебели место в доме-макете рядом с (x, y) — House.gap; null — нет такого или дом рисуют прежние слои. */
  gap(x: number, y: number, w: number, h: number, reach: number): { x: number; y: number } | null {
    const id = this.roofs.buildingAtPoint(x, y);
    return this.ids.has(id) ? this.entry(id).H.gap(x, y, w, h, reach) : null;
  }

  /** Товар этой лавки рисует макет (PortRenderer.drawShopGoods её пропускает). */
  hasShop(sh: StreetShop): boolean {
    return sh.kind !== 'kiosk' && this.ids.has(this.roofs.buildingAtPoint(sh.front.x, sh.front.y));
  }

  /** Макеты открытых домов — сразу после карты, до крови, вещей на полу и людей. */
  drawHouses(ctx: Ctx, v: View, now: number): void {
    this.frame++;
    this.now = now;
    this.until = performance.now() + INTERIOR.ahead.rush;
    this.busy = false;
    this.rescale(v, now);
    for (const id of this.roofs.revealed()) {
      if (!this.ids.has(id)) continue;
      const e = this.entry(id);
      const { b } = e.H;
      if ((b.x1 + 2) * TS < v.left || (b.y1 + 2) * TS < v.top || (b.x0 - 1) * TS > v.left + v.width / v.scale || (b.y0 - 1) * TS > v.top + v.height / v.scale) continue;
      this.paint(ctx, v, e, this.sheetOf(e, 'model')!, now);
    }
  }

  /** Дом id на холсте ctx: макет sheet, солнце на полу, двери, товар, свет ламп на полу. */
  private paint(ctx: Ctx, v: View, e: Entry, model: Sheet, now: number): void {
      const { b } = e.H;
      const id = b.id;
      this.put(ctx, v, model, b.x0 * TS, b.y0 * TS);
      const sun = this.sun();
      if (sun > 0.02 && e.H.windows.length) {
        ctx.globalAlpha = Math.min(1, sun);
        if (!e.sun) { const s = this.blank(e, 1); drawSun(s.g, e.H); e.sun = s; }
        this.put(ctx, v, e.sun, b.x0 * TS, b.y0 * TS);
        ctx.globalAlpha = 1;
      }
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      for (const d of e.doors) this.door(ctx, v, e.H, d, now);
      ctx.setTransform(v.scale, 0, 0, v.scale, -v.left * v.scale, -v.top * v.scale);
      if (e.shop) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        dip(e.H.look.palette);
        drawShop(ctx, v, e.shop);
        ctx.setTransform(v.scale, 0, 0, v.scale, -v.left * v.scale, -v.top * v.scale);
      }
      // Включённый торшер и экран: пятно на полу видно и днём (ночью светит Lighting).
      for (const o of this.furnishings.lit) {
        const K = INTERIOR.glows[o.kind];
        if (!K || this.roofs.buildingAt(o.x, o.y) !== id) continue;
        const r = K.radius * 0.45;
        const gr = ctx.createRadialGradient(o.cx, o.cy, 0, o.cx, o.cy, r);
        gr.addColorStop(0, `rgba(${K.color.join()},${INTERIOR.glow})`);
        gr.addColorStop(1, `rgba(${K.color.join()},0)`);
        ctx.fillStyle = gr;
        ctx.fillRect(o.cx - r, o.cy - r, r * 2, r * 2);
      }
      ctx.restore();
  }

  /** Двери, что стоят на месте (открыты или закрыты), — готовыми картинками. */
  private readonly doorBake = new BakeCache<DoorGroup>();

  /**
   * Дверь d дома H, холст ctx — в пикселях экрана. За краем экрана не рисуется. Дверь — 6–12 фигур с обводкой, в общежитии их два десятка: все
   * заново каждый кадр занимали видеокарту больше, чем остальная картинка, и в бою очередь к ней росла до рывков в 60–170 мс. Поэтому фигурами
   * рисуется только та, что сейчас открывается.
   */
  private door(ctx: Ctx, v: View, H: House, d: DoorGroup, now: number): void {
    const { x0, y0, x1, y1 } = d.bounds;
    const { open, side } = this.swing.at(d, now);
    const span = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, axis: y1 > y0 ? 'x' : 'y' } as const;
    const box = doorBox(span, open > 0 || d.broken);
    if (box.x1 < v.left || box.y1 < v.top || box.x0 > v.left + v.width / v.scale || box.y0 > v.top + v.height / v.scale) return;
    const shut = d.locked || d.barred;
    const paint = (g: Ctx, u: View) => {
      g.setTransform(u.scale, 0, 0, u.scale, -u.left * u.scale, -u.top * u.scale);
      dip(H.doorPalette(span));
      if (this.map.grate[d.tiles[0]]) drawGrate(g, span, open, d.broken);
      else if (this.swing.iron[d.id]) drawGate(g, span, open, d.broken, shut);
      else drawDoor(g, span, open, side, d.broken);
      g.setTransform(1, 0, 0, 1, 0, 0);
    };
    if (open > 0 && open < 1) paint(ctx, v);
    else this.doorBake.draw(ctx, v, d, box, open * 8 + (side > 0 ? 4 : 0) + (d.broken ? 2 : 0) + (shut ? 1 : 0), paint);
  }

  /**
   * Вид в окно: кусок комнаты, который видно с улицы, — поверх фасада, после света суток. night — доля суток, dark — насколько темно;
   * people рисует людей дома на холсте g; explored — что увидел, то уже не синька.
   */
  drawPeek(ctx: Ctx, v: View, now: number, night: number, dark: number, explored: Uint8Array, people: (g: Ctx, u: View, inside: (c: Character) => boolean) => void): void {
    const { peek } = this;
    peek.shown = false;
    const o = peek.at;
    if (!o || peek.poly.length < 6 || !this.scale || !this.ids.has(peek.house)) return;
    const K = INTERIOR.peek;
    const e = this.entry(peek.house);
    // Макет ещё рисуется (по кусочку, чтобы не дёргать игру) — картинка подождёт.
    if (!this.work(e, 'model', performance.now() + K.ms) && !e.model) { peek.k = Math.min(peek.k, 0.01); return; }
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < peek.poly.length; i += 2) { x0 = Math.min(x0, peek.poly[i]); x1 = Math.max(x1, peek.poly[i]); y0 = Math.min(y0, peek.poly[i + 1]); y1 = Math.max(y1, peek.poly[i + 1]); }
    const left = Math.max(0, Math.floor((x0 - v.left) * v.scale));
    const top = Math.max(0, Math.floor((y0 - v.top) * v.scale));
    const w = Math.min(v.width, Math.ceil((x1 - v.left) * v.scale)) - left;
    const h = Math.min(v.height, Math.ceil((y1 - v.top) * v.scale)) - top;
    if (w <= 1 || h <= 1) return;
    const c = (this.peeked ??= document.createElement('canvas'));
    if (c.width < w || c.height < h) { c.width = Math.max(c.width, w); c.height = Math.max(c.height, h); }
    const g = c.getContext('2d')!;
    const u: View = { left: v.left + left / v.scale, top: v.top + top / v.scale, scale: v.scale, width: w, height: h };
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, w, h);
    this.paint(g, u, e, e.model!, now);
    const { map } = this;
    people(g, u, (q) => this.roofs.buildingAtPoint(q.x, q.y) === peek.house);
    // Свет комнаты: днём темнее улицы, вечером — от её лампы или темнота.
    const lit = o.night.lit && windowOn(o.night, night);
    const [day, eve] = [K.dim.day, lit ? K.dim.lamp : K.dim.dark];
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = `rgb(${day.map((q, i) => Math.round(q + (eve[i] - q) * dark)).join()})`;
    g.fillRect(0, 0, w, h);
    // Вырезать веер: маска вполовину мельче — края мягкие.
    const m = (this.mask ??= document.createElement('canvas'));
    const s = K.mask;
    const [mw, mh] = [Math.ceil((w / v.scale) * s) + 2, Math.ceil((h / v.scale) * s) + 2];
    if (m.width < mw || m.height < mh) { m.width = Math.max(m.width, mw); m.height = Math.max(m.height, mh); }
    const q = m.getContext('2d')!;
    q.setTransform(1, 0, 0, 1, 0, 0);
    q.clearRect(0, 0, mw, mh);
    q.setTransform(s, 0, 0, s, -u.left * s, -u.top * s);
    const fade = q.createRadialGradient(peek.eye.x, peek.eye.y, K.depth * 0.55, peek.eye.x, peek.eye.y, K.depth);
    fade.addColorStop(0, '#000');
    fade.addColorStop(1, 'rgba(0,0,0,0)');
    q.fillStyle = fade;
    q.beginPath();
    for (let i = 0; i < peek.poly.length; i += 2) q.lineTo(peek.poly[i], peek.poly[i + 1]);
    q.fill();
    g.globalCompositeOperation = 'destination-in';
    g.imageSmoothingEnabled = true;
    g.drawImage(m, 0, 0, w / v.scale * s, h / v.scale * s, 0, 0, w, h);
    g.globalCompositeOperation = 'source-over';
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = peek.k;
    peek.shown = true;
    ctx.drawImage(c, 0, 0, w, h, left, top, w, h);
    ctx.globalAlpha = 1;
    // Что увидел в окно, то запомнил.
    if (peek.k > 0.7) for (let y = Math.floor(y0 / TS); y <= Math.floor(y1 / TS); y++) for (let x = Math.floor(x0 / TS); x <= Math.floor(x1 / TS); x++) {
      if (!explored[y * map.width + x] && peek.sees((x + 0.5) * TS, (y + 0.5) * TS) && Math.hypot((x + 0.5) * TS - peek.eye.x, (y + 0.5) * TS - peek.eye.y) < K.depth * 0.8) explored[y * map.width + x] = 1;
    }
  }

  /** Синька и дымка поверх невидимого — вместо тумана (RoofLayer.fogRects эти дома пропускает); explored — виденное, по клеткам карты. */
  drawPlan(ctx: Ctx, v: View, sight: VisibilityPolygon, x: number, y: number, radius: number, explored: Uint8Array): void {
    for (const id of this.roofs.revealed()) {
      if (!this.ids.has(id)) continue;
      const e = this.entry(id);
      const { b } = e.H;
      // Часть дома на экране, целые пиксели.
      const left = Math.max(0, Math.round((b.x0 * TS - v.left) * v.scale));
      const top = Math.max(0, Math.round((b.y0 * TS - v.top) * v.scale));
      const w = Math.min(v.width, Math.round(((b.x1 + 1) * TS - v.left) * v.scale)) - left;
      const h = Math.min(v.height, Math.round(((b.y1 + 1) * TS - v.top) * v.scale)) - top;
      if (w <= 0 || h <= 0) continue;
      const c = (this.over ??= document.createElement('canvas'));
      if (c.width < w || c.height < h) {
        c.width = Math.max(c.width, w);
        c.height = Math.max(c.height, h);
      }
      const g = c.getContext('2d')!;
      const u: View = { left: v.left + left / v.scale, top: v.top + top / v.scale, scale: v.scale, width: w, height: h };
      g.globalCompositeOperation = 'source-over';
      g.clearRect(0, 0, w, h);
      const plan = this.sheetOf(e, 'plan');
      if (plan) {
        this.put(g, u, plan, b.x0 * TS, b.y0 * TS);
      }
      const whole = [(b.x0 * TS - u.left) * v.scale, (b.y0 * TS - u.top) * v.scale, (b.x1 - b.x0 + 1) * TS * v.scale, (b.y1 - b.y0 + 1) * TS * v.scale] as const;
      g.imageSmoothingEnabled = false;
      // Синька — только там, где ещё не был.
      if (e.known.update(explored, e.dots.data)) e.seen.getContext('2d')!.putImageData(e.dots, 0, 0);
      g.globalCompositeOperation = 'destination-in';
      g.drawImage(e.seen, ...whole);
      // Под ней — дымка на весь дом; потом из обеих вырезается то, что видно сейчас.
      g.globalCompositeOperation = 'destination-over';
      g.drawImage(e.tint, ...whole);
      g.imageSmoothingEnabled = true;
      g.globalCompositeOperation = 'destination-in';
      this.fog.draw(g, u, sight, x, y, radius, 'rgba(0,0,0,1)', null, null);
      ctx.globalAlpha = 1 - this.roofs.alphaOf(id);
      ctx.drawImage(c, 0, 0, w, h, left, top, w, h);
      ctx.globalAlpha = 1;
    }
  }

  /**
   * Кто стоит вперемешку с людьми по глубине: козлы оцеплений (barriers) и мебель, за которой кто-то есть, — стол поверх ног
   * сидящего за ним, спинка стула поверх сидящего к нам спиной.
   */
  collect(barriers: StandingProps, people: readonly Character[]): void {
    const { list } = this;
    list.length = 0;
    for (let k = 0; k < barriers.list.length; k++) list.push({ ...barriers.list[k], draw: (ctx, v) => barriers.draw(ctx, v, k) });
    if (this.ids.size) {
      this.seating.update(people, (c) => this.houses.get(this.roofs.buildingAtPoint(c.x, c.y))?.places ?? null, this.night(), this.now);
      const done = new Set<string>();
      const add = (i: Item | undefined, key: string, part: 'all' | 'back' | 'front', y: number, shop: StreetShop | null = null) => {
        if (!i || done.has((key += part))) return;
        done.add(key);
        list.push({
          x: i.x + i.w / 2, y,
          draw: (ctx, v) => {
            this.piece(ctx, v, i, key, part);
            if (i.fix !== undefined) this.liveTop?.(ctx, v, i.fix);
            if (!shop) return;
            dip(this.houses.get(this.roofs.buildingAtPoint(shop.front.x, shop.front.y))?.H.look.palette ?? INTERIOR.model);
            drawGoodsAt(ctx, v, shop, i);
          },
        });
      };
      for (const c of people) {
        if (!c.alive || !c.visible) continue;
        const id = this.roofs.buildingAtPoint(c.x, c.y);
        if (id < 0 || !this.ids.has(id) || (this.roofs.alphaOf(id) >= 1 && !(id === this.peek.house && this.peek.k > 0))) continue;
        const foot = c.y + PIXEL.footY;
        const mine = c.perch && !c.perch.out ? this.furnishings.seatOf(c)?.item : null;
        if (mine && !c.asleep) {
          if (mine.face === 'N' && mine.def.use === 'sit') add(this.itemOf.get(mine), `${mine.id}`, 'back', foot + 0.5);
          else if (mine.kind === 'tub') add(this.itemOf.get(mine), `${mine.id}`, 'front', foot + 0.5);
        }
        const e = this.houses.get(id);
        const at = c.placed;
        const [px, py] = at ? [c.x + at.dx, foot + at.dy] : [c.x, foot];
        if (at?.item.kind === 'chair' && at.item.rot === 2 && at.pose !== 'lie') add(at.item, `b${at.item.x}_${at.item.y}`, 'back', py + 0.5);
        // Стойка, стол, парта — поверх того, кто за ними.
        if (e?.solid.length && at?.pose !== 'lie') for (const i of e.solid) if (i.y + i.h > py + 1 && i.y - 10 < py && Math.abs(px - i.x - i.w / 2) < i.w / 2 + 8) add(i, `p${i.x}_${i.y}`, 'all', i.y + i.h);
        if (e?.shop) {
          for (let k = 0; k < e.H.items.length; k++) {
            const i = e.H.items[k];
            const base = i.y + i.h;
            if (i.kind.startsWith('fx_') && base > foot + 1 && i.y - 10 < foot && Math.abs(c.x - i.x - i.w / 2) < i.w / 2 + 8) add(i, `s${id}_${k}`, 'all', base, e.shop);
          }
        }
        for (const o of this.furnishings.near(c.x, c.y, INTERIOR.behind)) {
          if (o === mine || o.def.soft || o.kind === 'rug') continue;
          const base = (o.y + o.h) * TS;
          if (base > foot + 1 && Math.abs(c.x - o.cx) < (o.w * TS) / 2 + 8 && o.y * TS - 10 < foot) add(this.itemOf.get(o), `${o.id}`, 'all', base);
        }
      }
    }
    list.sort((a, b) => a.y - b.y);
  }

  draw(ctx: Ctx, v: View, k: number): void {
    this.list[k].draw(ctx, v);
  }

  /** Одеяло поверх спящего c (EntityRenderer.bedCover); false — его кровать рисует не макет. */
  cover(ctx: Ctx, v: View, c: Character): boolean {
    // Казённая койка: под курсантом, арестантом (placed) или больным (sleepAt).
    const b = c.placed?.bed ?? c.sleepAt;
    const cot = c.placed?.bed ? c.placed.item : b && this.houses.get(this.roofs.buildingAtPoint(b.x, b.y))?.places.find((p) => p.bed && Math.hypot(p.bed.x - b.x, p.bed.y - b.y) < 6)?.item;
    if (cot) {
      this.piece(ctx, v, cot, `p${cot.x}_${cot.y}cover`, 'cover');
      return true;
    }
    const bed = this.furnishings.seatOf(c)?.item;
    const i = bed && bed.kind !== 'tub' ? this.itemOf.get(bed) : undefined;
    if (!i || !this.ids.has(this.roofs.buildingAtPoint(c.x, c.y))) return false;
    this.piece(ctx, v, i, `${bed!.id}cover`, 'cover');
    return true;
  }

  // ───────────────────────────── холсты ─────────────────────────────

  private entry(id: number): Entry {
    let e = this.houses.get(id);
    if (!e) {
      const b = this.roofs.list[id];
      const H = new House(this.map, b, this.windows, this.shop);
      const tint = document.createElement('canvas');
      tint.width = b.x1 - b.x0 + 1;
      tint.height = b.y1 - b.y0 + 1;
      const g = tint.getContext('2d')!;
      g.fillStyle = INTERIOR.seen;
      for (const [x, y] of H.cells()) g.fillRect(x - b.x0, y - b.y0, 1, 1);
      const known = new Known(H);
      const seen = document.createElement('canvas');
      seen.width = known.w;
      seen.height = known.h;
      const doors = this.swing.doors.groups.filter((d) => H.cell(d.bounds.x0, d.bounds.y0) === 'door');
      this.houses.set(id, (e = { H, places: PUBLIC.has(b.kind) ? placesOf(H) : [], solid: H.items.filter((i) => i.poi < 0 && !isFlat(i.kind) && !i.kind.startsWith('fx_') && this.map.tileAt(Math.floor((i.x + i.w / 2) / TS), Math.floor((i.y + i.h / 2) / TS)) === T.BARRIER), model: null, plan: null, sun: null, jobs: {}, runs: runsOf(H), tint, seen, known, dots: new ImageData(known.w, known.h), doors, shop: this.shops().find((s) => s.kind !== 'kiosk' && this.roofs.buildingAtPoint(s.front.x, s.front.y) === id) ?? null, used: 0 }));
      const furn = this.map.poisOf('furn');
      const items = new Map(H.items.filter((i) => i.poi >= 0).map((i) => [`${furn[i.poi].x},${furn[i.poi].y},${furn[i.poi].sub}`, i]));
      for (const o of this.furnishings.near((b.x0 + b.x1 + 1) * 8, (b.y0 + b.y1 + 1) * 8, Math.max(b.x1 - b.x0, b.y1 - b.y0) * TS)) {
        const i = items.get(`${o.x},${o.y},${o.kind}`);
        if (i) this.itemOf.set(o, i);
      }
      // Старые — забыть.
      if (this.houses.size > INTERIOR.canvas.keep) {
        const [key, old] = [...this.houses].filter(([k]) => k !== id).sort((p, q) => p[1].used - q[1].used)[0];
        this.houses.delete(key);
        for (const s of [old.model, old.plan, old.sun, old.jobs.model?.sheet, old.jobs.plan?.sheet]) free(s);
      }
    }
    e.used = this.frame;
    return e;
  }

  /** Масштаб холстов: целый, по нынешнему приближению; сменилось — перерисовать, когда камера успокоится. */
  private rescale(v: View, now: number): void {
    const C = INTERIOR.canvas;
    const want = Math.max(C.min, Math.min(C.max, Math.ceil(v.scale - 0.05)));
    if (want === this.scale) this.scaleAt = now;
    else if (!this.scale || now - this.scaleAt > C.settle || now < this.scaleAt) {
      this.scale = want;
      this.scaleAt = now;
      this.sprites.clear();
    }
  }

  /**
   * Холст дома на этот кадр. Крыша ещё почти закрыта или есть холст прежнего масштаба — рисуем по кусочку и показываем, что есть;
   * иначе макет — сразу весь, а синька — следующим кадром (null): вместе они дольше кадра.
   */
  private sheetOf(e: Entry, kind: Kind): Sheet | null {
    const old = e[kind];
    if (old?.s === this.scale) return old;
    const slow = old !== null || this.roofs.alphaOf(e.H.b.id) > INTERIOR.ahead.roof;
    if (!slow && kind === 'plan' && this.busy) return null;
    if (this.work(e, kind, slow ? this.until : Infinity)) return e[kind];
    return old ?? e.jobs[kind]!.sheet;
  }

  /** Рисовать холст дома, пока не вышло время until (performance.now), — хотя бы один кусок. true — готов. */
  private work(e: Entry, kind: Kind, until: number): boolean {
    if (e[kind]?.s === this.scale) return true;
    let j = e.jobs[kind];
    if (j?.sheet.s !== this.scale) {
      free(j?.sheet);
      const s = this.blank(e, this.scale);
      j = e.jobs[kind] = { sheet: s, steps: (kind === 'model' ? houseSteps : planSteps)(s.g, e.H) };
    }
    const t = performance.now();
    let done = false;
    do done = !!j.steps.next().done;
    while (!done && performance.now() < until);
    this.busy = true;
    this.stats.ms = performance.now() - t;
    if (!done) return false;
    free(e[kind]);
    e[kind] = j.sheet;
    delete e.jobs[kind];
    this.stats.built++;
    return true;
  }

  private blank({ H: { b } }: Entry, s: number): ReturnType<typeof sheet> {
    return sheet(b.x0 * TS, b.y0 * TS, (b.x1 - b.x0 + 1) * TS, (b.y1 - b.y0 + 1) * TS, s);
  }

  /** Холст с началом в точке (x, y) мира — на экран v. */
  private put(ctx: Ctx, v: View, m: Sheet, x: number, y: number): void {
    const smooth = ctx.imageSmoothingEnabled;
    const k = v.scale / m.s;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(m.canvas, (x - v.left) * v.scale, (y - v.top) * v.scale, m.canvas.width * k, m.canvas.height * k);
    ctx.imageSmoothingEnabled = smooth;
  }

  /** Вещь отдельно (на прозрачном): целиком, спинкой или передним бортом — поверх того, кто за ней. */
  private piece(ctx: Ctx, v: View, i: Item, key: string, part: 'all' | 'back' | 'front' | 'cover'): void {
    if (!this.scale) return;
    const [x, y, w, h] = [i.x - 3, i.y - 16, i.w + 6, i.h + 20];
    let s = this.sprites.get(key);
    if (!s) {
      const id = this.roofs.buildingAtPoint(i.x + i.w / 2, i.y + i.h / 2);
      dip(this.houses.get(id)?.H.paletteOf(i) ?? INTERIOR.model);
      const q = sheet(x, y, w, h, this.scale);
      (part === 'all' ? drawItem : part === 'back' ? drawBack : part === 'cover' ? drawCover : drawFront)(q.g, i);
      s = q;
      this.sprites.set(key, s);
    }
    this.put(ctx, v, s, x, y);
  }
}
