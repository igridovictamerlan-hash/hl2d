import type { Building } from '../buildings';
import type { District, GameMap, Poi } from '../GameMap';
import type { Furniture } from '../furnish';
import type { WindowSpot } from '../windows';
import { openingsOf, type Opening } from '../facadeWindows';
import { placeOf, type Side } from './place';
import { lookOf, renoAt, renovate, type Look, type Renovated } from './renovation';
import type { Palette } from '../../config/interiorLook';
import { INTERIOR } from '../../config/interiorLook';
import { hash2 } from '../../core/rng';
import { publicItems, publicSigns } from './publicItems';
import { publicRooms } from './publicRooms';
import { barItems } from './barItems';
import { T } from '../tiles';

/**
 * Дом для вида изнутри: клетки, комнаты, двери, окна и мебель одного здания карты. Стена занимает клетку (столкновения и
 * обзор — по клеткам), но рисуется тоньше: пол заходит под неё (INTERIOR.inset) — перегородки похожи на перегородки.
 */
export const TS = 16;
export type Ctx = CanvasRenderingContext2D;
export interface Rect { x: number; y: number; w: number; h: number }
/** Сторона стены за спиной вещи: 0 — север, 1 — восток, 2 — юг, 3 — запад. */
export type { Side };
/** wall — стена, floor — пол, door — дверь, out — снаружи дома. */
export type Cell = 'wall' | 'floor' | 'door' | 'out';
export interface Room extends Rect { kind: string; district: District; n: number; area: number; look: Look }
/** Дверь: прямоугольник клеток, ось прохода и куда распахнута на чертеже (сторона большей комнаты); outer — вход с улицы. */
export interface DoorSpan extends Rect { axis: 'x' | 'y'; into: 1 | -1; outer: boolean }
/** Вещь: след на полу (px мира), сторона стены за спиной; poi — место в списке POI furn (-1 — из лавки). */
export interface Item extends Rect { kind: string; rot: Side; v: number; poi: number; /** Номер стола бара (Tavern.fixtures): на нём кружки, карты, шары. */ fix?: number }
/** Вещь на лицевой стороне северной стены: x — середина, y — низ стены. */
export interface Hung { kind: string; x: number; y: number; w: number; v: number; palette: Palette }

/** Куда обращена вещь → сторона стены за ней. */
const TALL = new Set(['wardrobe', 'bookshelf', 'rack', 'fridge', 'coats', 'mail', 'shower', 'piano', 'fx_shelf', 'fx_fridge', 'fx_booth', 'fx_mirror', 'fx_pegboard', 'tv', 'sideboard', 'radio', 'bar_shelf', 'fireplace', 'kegs']);
/** Мебель лавок (world/furnish.ts) → рисунок макета. */
const SHOP: Record<string, string> = {
  counter: 'fx_counter', glass_case: 'fx_case', bar: 'fx_bar', wall_shelf: 'fx_shelf', gondola: 'fx_gondola', cooler: 'fx_fridge', clothes_rail: 'fx_rail', news_stand: 'fx_stand',
  pegboard: 'fx_pegboard', fitting_booth: 'fx_booth', mirror: 'fx_mirror', cafe_table: 'fx_table', storage_rack: 'rack', kitchen_counter: 'unit', card_table: 'cardtable', bed_double: 'bed2', bathtub: 'tub', coat_rack: 'coats',
};
/** Что висит на северной стене по назначению комнаты и ширина вещи. */
const HANG: Record<string, readonly string[]> = {
  hall: ['mirror', 'clock', 'keys'], corridor: ['meters', 'phone', 'notice', 'lampwall'], lobby: ['notice', 'meters', 'lampwall'], kitchen: ['clock', 'spoons', 'shelf'], bath: ['mirror', 'towel'],
  bedroom: ['picture', 'lampwall', 'picture2'], living: ['picture', 'clock', 'picture2', 'lampwall'], room: ['poster', 'shelf', 'picture2'], studio: ['picture2', 'clock', 'poster'], study: ['picture', 'clock', 'shelf'],
  bar: ['picture', 'lampwall', 'darts', 'picture2', 'trophy', 'lampwall', 'poster', 'neon', 'mirror', 'clock', 'lampwall', 'picture', 'notice', 'picture2', 'lampwall'],
  cafe: ['menu', 'picture', 'lampwall', 'picture2', 'clock', 'lampwall'], cafe_kitchen: ['shelf', 'spoons', 'clock'], sales: ['poster', 'notice', 'clock'], backroom: ['notice', 'shelf'], storage: ['shelf'], common: ['poster', 'clock', 'notice'],
};
const HANG_W: Record<string, number> = { mirror: 7, clock: 6, keys: 7, meters: 12, phone: 5, notice: 7, lampwall: 4, spoons: 10, shelf: 13, towel: 6, picture: 10, picture2: 7, poster: 7, menu: 14, carpet: 22, neon: 38, darts: 9, trophy: 9 };
/** Комнаты, где на стене бывает ковёр (Renovation.carpet). */
const CARPET = new Set(['living', 'bedroom', 'studio', 'room']);

/**
 * Соприкасающиеся прямоугольники — вместе: сперва в ряд, потом ряды одной ширины. Комната из сотен клеток — один-три куска; вырезать
 * по прямоугольнику видеокарте ничего не стоит, а по контуру из клеток она пересчитывает каждую доску заново.
 */
export function joined(rects: readonly Rect[]): Rect[] {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
  const rows: Rect[] = [];
  for (const r of [...rects].sort((a, b) => a.y - b.y || a.h - b.h || a.x - b.x)) {
    const last = rows[rows.length - 1];
    if (last && near(last.y, r.y) && near(last.h, r.h) && near(last.x + last.w, r.x)) last.w += r.w;
    else rows.push({ ...r });
  }
  const out: Rect[] = [];
  for (const r of rows) {
    const up = out.find((q) => near(q.x, r.x) && near(q.w, r.w) && near(q.y + q.h, r.y));
    if (up) up.h += r.h;
    else out.push(r);
  }
  return out;
}

export class House {
  readonly rooms: Room[] = [];
  readonly doors: DoorSpan[] = [];
  /** Окна целиком: к югу — те же, что на фасаде. */
  readonly windows: Opening[];
  readonly items: Item[] = [];
  /** Мебель, которая меняется по ходу игры (стойки, ящики): её рисуют слои своих зданий, на чертеже — условным знаком. */
  readonly signs: Item[] = [];
  readonly hung: Hung[] = [];
  /** Ремонт: общий вид дома (вход, коридоры, срез стен) и квартир. */
  readonly reno: Renovated;
  readonly look: Look;
  private readonly own: Set<number>;

  constructor(readonly map: GameMap, readonly b: Building, windows: readonly WindowSpot[], shop: readonly Furniture[] = []) {
    this.own = new Set(b.tiles);
    this.windows = openingsOf(windows.filter((o) => this.own.has(o.y * map.width + o.x)), TS, (x, y) => this.cell(x, y) === 'wall');
    const inside = (p: { x: number; y: number }) => p.x >= b.x0 && p.y >= b.y0 && p.x <= b.x1 && p.y <= b.y1 && this.own.has(p.y * map.width + p.x);
    const homes = map.poisOf('home').filter(inside);
    this.reno = renovate(map, b, homes, map.poisOf('room').filter(inside).map((p) => ({ x: p.x, y: p.y, w: p.w ?? 1, h: p.h ?? 1 })));
    this.look = lookOf(this.reno.base, 'corridor');
    const kinds: [Poi['type'], string][] = [['room', ''], ['dorm_common', 'common']];
    for (const [type, kind] of kinds) for (const p of map.poisOf(type)) if (inside(p)) this.addRoom(kind || p.sub || 'room', p);
    for (const p of homes) if (!this.rooms.some((r) => r.x >= p.x && r.y >= p.y && r.x < p.x + (p.w ?? 1) && r.y < p.y + (p.h ?? 1))) this.addRoom(p.kind === 'dorm' ? 'room' : 'studio', p);
    const civic = b.kind === 'civic' || b.kind === 'canteen';
    const halls = civic ? publicRooms(map, b.tiles) : [];
    for (const p of halls) this.addRoom(p.kind, p);
    this.rooms.sort((a, c) => a.y - c.y || a.x - c.x);
    this.rooms.forEach((r, i) => { r.n = i + 1; });
    this.findDoors();
    map.poisOf('furn').forEach((p, i) => { if (inside(p)) this.items.push(this.itemOf(p, i)); });
    for (const f of shop) {
      if (!inside({ x: Math.floor((f.x + f.w / 2) / TS), y: Math.floor((f.y + f.h / 2) / TS) })) continue;
      this.items.push({ kind: SHOP[f.kind] ?? f.kind, x: f.x, y: f.y, w: f.w, h: f.h, rot: f.rot, v: f.variant, poi: -1 });
    }
    if (civic) { this.items.push(...publicItems(map, b.tiles, halls)); this.signs.push(...publicSigns(map, b.tiles)); }
    this.items.push(...barItems(map, inside));
    for (const r of this.rooms) this.hang(r);
  }

  private addRoom(kind: string, p: { x: number; y: number; w?: number; h?: number }): void {
    const w = p.w ?? 1;
    const h = p.h ?? 1;
    this.rooms.push({ kind, x: p.x, y: p.y, w, h, district: this.map.districtAt(p.x, p.y) ?? 'old', n: 0, area: w * h, look: lookOf(renoAt(this.reno, p), kind, this.reno.rooms ? this.reno.base : undefined) });
  }

  /** Мебель карты → вещь на рисунке: посередине своих клеток вдоль стены, спиной вплотную к ней. */
  private itemOf(p: Poi, i: number): Item {
    return { ...placeOf(p, (x, y) => this.cell(x, y) === 'wall'), kind: p.sub ?? '', v: hash2(p.x, p.y, 23), poi: i };
  }

  cell(tx: number, ty: number): Cell {
    if (!this.own.has(ty * this.map.width + tx)) return 'out';
    const t = this.map.tileAt(tx, ty);
    return t === T.DOOR ? 'door' : t === T.WALL || t === T.METAL ? 'wall' : 'floor';
  }

  /**
   * Ближайшее к (x, y) место в той же комнате, где прямоугольник w × h px не ложится ни на мебель, ни на стену, — не дальше reach px.
   * Нужно тем, кто рисует на полу макета своё: надпись, стопку ящиков. null — такого места нет.
   */
  gap(x: number, y: number, w: number, h: number, reach: number): { x: number; y: number } | null {
    const r = this.rooms.find((q) => x >= q.x * TS && y >= q.y * TS && x < (q.x + q.w) * TS && y < (q.y + q.h) * TS);
    if (!r) return null;
    const step = 4;
    const n = Math.floor(reach / step);
    const spots: [number, number, number][] = [];
    for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) if (i * i + j * j <= n * n) spots.push([i * step, j * step, i * i + j * j]);
    for (const [dx, dy] of spots.sort((a, b) => a[2] - b[2])) {
      const [x0, y0, x1, y1] = [x + dx - w / 2, y + dy - h / 2, x + dx + w / 2, y + dy + h / 2];
      if (x0 < r.x * TS || y0 < r.y * TS + INTERIOR.face || x1 > (r.x + r.w) * TS || y1 > (r.y + r.h) * TS) continue;
      if (this.items.some((i) => i.kind !== 'rug' && x0 < i.x + i.w + 1 && x1 > i.x - 1 && y0 < i.y + i.h + 1 && y1 > i.y - 1)) continue;
      return { x: x + dx, y: y + dy };
    }
    return null;
  }

  *cells(): Generator<[number, number, Cell]> {
    const { x0, y0, x1, y1 } = this.b;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const c = this.cell(x, y);
      if (c !== 'out') yield [x, y, c];
    }
  }

  roomAt(tx: number, ty: number): Room | null {
    return this.rooms.find((r) => tx >= r.x && ty >= r.y && tx < r.x + r.w && ty < r.y + r.h) ?? null;
  }

  /** Вид клетки: комнаты или общий. */
  lookAt(tx: number, ty: number): Look {
    return this.roomAt(tx, ty)?.look ?? this.look;
  }

  /** Краски вещи — по комнате, в которой она стоит. */
  paletteOf(i: Rect): Palette {
    return this.lookAt(Math.floor((i.x + i.w / 2) / TS), Math.floor((i.y + i.h / 2) / TS)).palette;
  }

  /** Краски двери: внутри квартиры — её, между квартирой и лестницей и на улицу — общие. */
  doorPalette(d: { x: number; y: number; axis: 'x' | 'y' }): Palette {
    const [dx, dy] = d.axis === 'x' ? [1, 0] : [0, 1];
    const a = this.lookAt(d.x + dx, d.y + dy).palette;
    return a === this.lookAt(d.x - dx, d.y - dy).palette ? a : this.look.palette;
  }

  /** Пол клетки с заходом под соседние стены; plan — чертёж (со всех сторон поровну). */
  floorRect(x: number, y: number, plan: boolean): Rect {
    const I = INTERIOR.inset;
    const wall = (dx: number, dy: number) => this.cell(x + dx, y + dy) === 'wall';
    if (this.cell(x, y) === 'door') return { x: x * TS, y: y * TS, w: TS, h: TS };
    const s = plan ? I.plan : I.side;
    const l = wall(-1, 0) ? s : 0;
    const r = wall(1, 0) ? s : 0;
    const t = plan && wall(0, -1) ? I.plan : 0;
    const d = wall(0, 1) ? (plan ? I.plan : I.south) : 0;
    return { x: x * TS - l, y: y * TS - t, w: TS + l + r, h: TS + t + d };
  }

  private findDoors(): void {
    const seen = new Set<string>();
    const open = (x: number, y: number) => { const c = this.cell(x, y); return c === 'floor' || c === 'out'; };
    for (const [x, y, c] of this.cells()) {
      if (c !== 'door' || seen.has(`${x},${y}`)) continue;
      const axis = open(x - 1, y) && open(x + 1, y) ? 'x' : 'y';
      let n = 1;
      const [dx, dy] = axis === 'x' ? [0, 1] : [1, 0];
      while (this.cell(x + dx * n, y + dy * n) === 'door') n++;
      for (let k = 0; k < n; k++) seen.add(`${x + dx * k},${y + dy * k}`);
      const [px, py] = axis === 'x' ? [1, 0] : [0, 1];
      const a = this.roomAt(x + px, y + py);
      const o = this.roomAt(x - px, y - py);
      this.doors.push({ x, y, w: dx ? n : 1, h: dy ? n : 1, axis, into: (a?.area ?? 0) >= (o?.area ?? 0) ? 1 : -1, outer: this.cell(x + px, y + py) === 'out' || this.cell(x - px, y - py) === 'out' });
    }
  }

  /** Развесить по северной стене комнаты: шкафы — над гарнитуром, остальное — где нет дверей, окон и высокой мебели. */
  private hang(r: Room): void {
    const E = { x: r.x * TS - INTERIOR.inset.side, w: r.w * TS + INTERIOR.inset.side * 2 };
    const seed = hash2(r.x, r.y, 41);
    const busy: [number, number][] = [];
    for (let x = r.x; x < r.x + r.w; x++) if (this.cell(x, r.y - 1) !== 'wall' || this.windows.some((o) => o.out === 0 && o.inner.y === r.y && o.u0 < (x + 1) * TS && o.u1 > x * TS)) busy.push([x * TS - 1, (x + 1) * TS + 1]);
    const add = (kind: string, x: number, w: number, v: number) => this.hung.push({ kind, x, y: r.y * TS, w, v, palette: r.look.palette });
    const near = this.items.filter((i) => i.rot === 0 && i.y < r.y * TS + 3 && i.y >= r.y * TS - 1 && i.x + i.w > r.x * TS && i.x < (r.x + r.w) * TS);
    for (const i of near) if (TALL.has(i.kind)) busy.push([i.x - 1, i.x + i.w + 1]);
    for (const i of near) {
      if ((i.kind !== 'unit' && i.kind !== 'sinkunit' && i.kind !== 'stove') || busy.some(([a, b]) => i.x < b && i.x + i.w > a)) continue;
      add(i.kind === 'stove' ? 'hood' : 'cabinet', i.x + i.w / 2, i.w, i.v);
      busy.push([i.x, i.x + i.w]);
    }
    // Ковёр — над кроватью, стоящей вдоль этой стены; нет такой — на свободном месте.
    const rug = r.look.reno.carpet && CARPET.has(r.kind);
    const bed = rug ? this.items.find((i) => (i.kind === 'bed' || i.kind === 'bed2') && (i.rot & 1) && i.y < r.y * TS + 4 && i.y >= r.y * TS - 1 && i.x + i.w > r.x * TS && i.x < (r.x + r.w) * TS && !busy.some(([a, b]) => i.x + 2 < b && i.x + i.w - 2 > a)) : undefined;
    if (bed) { add('carpet', bed.x + bed.w / 2, Math.min(28, bed.w - 4), seed); busy.push([bed.x, bed.x + bed.w]); }
    // В баре под потолком — гирлянда, кроме места над горкой и камином.
    if (r.kind === 'bar') {
      let from = E.x + 2;
      for (const [a, b] of [...busy].sort((p, q) => p[0] - q[0]).concat([[E.x + E.w - 2, E.x + E.w]])) { if (a - from > 12) add('bulbs', (from + a) / 2, a - from, seed); from = Math.max(from, b); }
    }
    const list = rug && !bed ? ['carpet', ...(HANG[r.kind] ?? [])] : HANG[r.kind] ?? [];
    let k = 0;
    let x = E.x + 4 + (hash2(seed, 7) % 5);
    while (k < list.length && x < E.x + E.w - 4) {
      const w = HANG_W[list[k]];
      const clash = busy.find(([a, b]) => x < b && x + w > a);
      if (clash) { x = clash[1] + 1; continue; }
      if (x + w > E.x + E.w - 3) break;
      add(list[k], x + w / 2, w, hash2(seed, 100 + k));
      x += w + 9 + (hash2(seed, 200 + k) % 26);
      k++;
    }
  }
}
