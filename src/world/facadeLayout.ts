import { FACADES } from '../config/facades';
import { hash2 } from '../core/rng';
import { pixelTextWidth } from './pixelFont';
import { facadeHeight, storeyBands, topHeight, type FacadeKit } from './facadeStyle';

/**
 * Раскладка фасада — где что стоит, в пикселях мира, без рисования (рисует world/FacadeRenderer.ts, проверяют
 * tests/facadeLayout.test.ts). Одни оси на весь дом: дверь — ось, простенки по обе стороны от неё делятся окнами
 * поровну, этажи выше — по тем же осям. Всё, что вешают на стену (фонарь, плакат, полотнище, бельё, плющ, водосток),
 * ставится в свободный простенок, а не куда попало: окна, двери и вывески ничем не закрыты и никуда не вылезают.
 */
const hv = (a: number, b: number, s: number): number => hash2(a | 0, b | 0, s | 0);
const r01 = (a: number, b: number, s: number): number => hv(a, b, s) / 4294967296;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Дверной проём в пикселях мира (двери игры — по 1–2 тайла). */
export interface Doorway {
  x0: number;
  x1: number;
}

/** Комната за стеной первого этажа: пол вдоль фасада x0..x1, px мира; deep — сколько клеток стены до него (обычно одна). */
export interface RoomSpan {
  x0: number;
  x1: number;
  deep: number;
  /**
   * Что видно в её окнах с улицы (ставит world/facadeWindows.ts): шторы (drawn — задёрнуты), когда горит свет, цвет стен, высокая
   * мебель у окна; region — номер комнаты (windows.regionsOf).
   */
  curtain?: string | null;
  drawn?: boolean;
  night?: { lit: boolean; off: number; wake: number };
  tone?: string;
  things?: { x: number; w: number; h: number; color: string }[];
  region?: number;
}

export interface FacadeSpec {
  /** Фасад по x (пиксели мира) и низ (низ ряда стены к улице). */
  X0: number;
  X1: number;
  bottom: number;
  storeys: number;
  doors: Doorway[];
  /** Витрина лавки: надпись на вывеске (null — жилой первый этаж). */
  sign: string | null;
  /** Щипец этого фасада (главный фасад дома с коньком поперёк улицы). */
  gable: boolean;
  /** Дом мельче этажа (будка, сарай): стена этой высоты с дверью, окна — только если влезают. */
  low?: number;
  /** Главный фасад дома: водосток, эркер и балкон — только на нём (у боковых кусков стены их нет). По умолчанию — да. */
  main?: boolean;
  /** Сколько крыши над фасадом, px (эркеру с щипцом нужно место). */
  room?: number;
  /** Полосы маркизы над витриной (null — без маркизы). */
  awning?: readonly [string, string] | null;
  /** Вид лавки (POI sub): что в витрине. */
  trade?: string | null;
  /** Вывеска казённого здания над входом (вместо окна второго этажа). */
  plate?: string | null;
  /** Комнаты за этой стеной: окно первого этажа — только там, где за ним комната. Нет — глухая застройка, окна где угодно. */
  rooms?: readonly RoomSpan[];
}

/** Проём окна (без наличника); outer — с наличником, ставнями, подоконником и ящиком. */
export interface WindowSlot extends Box {
  storey: number;
  /** Номер окна на этаже — для хэша (шторы, свет, ящик с цветами). */
  index: number;
  /** Ширина ставни, 0 — без ставен. */
  shutter: number;
  /** Место под ящик с цветами есть. */
  box: boolean;
  oriel: boolean;
}

export interface DoorSlot {
  d: Doorway;
  /** Портал, створки и верх. */
  px0: number;
  px1: number;
  top: number;
  lx0: number;
  lx1: number;
  leafTop: number;
  fan: number;
  glass: boolean;
  porch: FacadeKit['porch'];
  /** Фонарь: левый верхний угол; null — нет (у лавки светит вывеска). over — над дверью, а не сбоку. */
  lamp: { x: number; y: number; over: boolean } | null;
}

export interface ShopSlot {
  /** Доска над витриной во всю ширину, вывеска по центру (unit — пикселей мира на пиксель шрифта), витрины, цоколь. */
  fascia: Box;
  board: Box;
  unit: number;
  text: string;
  panes: Box[];
  /** Низ маркизы (или верх стекла, если её нет). */
  glassTop: number;
}

/** Доска с названием казённого здания; unit — пикселей мира на пиксель шрифта. */
export interface PlateSlot extends Box {
  text: string;
  unit: number;
}

export interface OrielSlot extends Box {
  /** Щипец над эркером — высота, 0 — медная крышка. */
  gable: number;
}

export interface FacadeLayout {
  low: number;
  top: number;
  height: number;
  groundTop: number;
  upperTop: number;
  /** Низ каждого этажа: sb[0] — низ фасада, sb[1] — верх первого этажа… */
  sb: number[];
  bands: number[];
  /** Оси окон верхних этажей (по ним же — слуховые окна на крыше). */
  axes: number[];
  windows: WindowSlot[];
  doors: DoorSlot[];
  shop: ShopSlot | null;
  plate: PlateSlot | null;
  oriels: OrielSlot[];
  balcony: Box | null;
  /** Водосток: левый край трубы. */
  pipe: number | null;
  poster: Box | null;
  banners: Box[];
  laundry: Box | null;
  ivy: { left: boolean; width: number; reach: number } | null;
  /** Продухи в цоколе. */
  vents: Box[];
}

const L = FACADES.layout;

/** Сколько окно с отделкой занимает в сторону от проёма. */
const sideOf = (k: FacadeKit, shutter: number): number => Math.max(L.head[k.head].side, shutter ? shutter + 1 : 0);

const shutterOf = (w: number): number => Math.max(L.shutterMin, Math.round(w * L.shutter));

/** Окно вместе с отделкой: наличник или перемычка сверху, ставни, подоконник с тенью, ящик с цветами. */
export function windowOuter(k: FacadeKit, w: WindowSlot): Box {
  const side = sideOf(k, w.shutter);
  return { x: w.x - side, y: w.y - L.head[k.head].up, w: w.w + side * 2, h: w.h + L.head[k.head].up + (w.box ? 5 : 3) };
}

/** Портал двери с пилястрами или колоннами: полочка над пилястрами, фронтон над колоннами. */
export function doorOuter(s: DoorSlot, bottom: number): Box {
  const up = s.porch === 'portico' ? 6 : s.porch === 'pilasters' ? 3 : 0;
  const side = s.porch === 'portico' ? 2 : s.porch === 'pilasters' ? 1 : 0;
  return { x: s.px0 - side, y: s.top - up, w: s.px1 - s.px0 + side * 2, h: bottom - s.top + up };
}

export const overlaps = (a: Box, b: Box, gap = 0): boolean => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/** Оси на отрезке a..b: сколько влезает с шагом bay, поровну; окну с отделкой нужно half в каждую сторону. */
function spread(a: number, b: number, bay: number, half: number): number[] {
  const len = b - a;
  if (len < half * 2) return [];
  let n = Math.max(1, Math.round(len / bay));
  while (n > 1 && len / n < half * 2 + L.gap) n--;
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(Math.round(a + ((i + 0.5) * len) / n));
  return out;
}

/** Комнаты, в чьё окно ширины ww с осью cx видно пол целиком (перегородки на рисунке тоньше клетки — на L.rooms.inset). */
export const roomOf = (rooms: readonly RoomSpan[], cx: number, ww: number): RoomSpan | undefined =>
  rooms.find((r) => cx - ww / 2 >= r.x0 - L.rooms.inset && cx + ww / 2 <= r.x1 + L.rooms.inset);

/** Оси на отрезке стены a..b: против каждой комнаты — свои, поровну; наличник и ставни заходят на перегородку. */
function against(rooms: FacadeSpec['rooms'], a: number, b: number, bay: number, half: number, ww: number): number[] {
  if (!rooms) return spread(a, b, bay, half);
  const e = Math.min(L.rooms.inset + half - Math.ceil(ww / 2), L.rooms.over);
  return rooms.flatMap((r) => spread(Math.max(a, r.x0 - e), Math.min(b, r.x1 + e), bay, half));
}

/** Оси окон фасада X0..X1 без дверей: поровну по ширине (центры, пиксели мира). */
export function bayCenters(k: FacadeKit, X0: number, X1: number): number[] {
  const out = spread(X0 + L.edge, X1 - L.edge, k.bay, Math.ceil(k.win / 2) + sideOf(k, 0));
  return out.length ? out : [Math.round((X0 + X1) / 2)];
}

function doorSlots(k: FacadeKit, s: FacadeSpec, groundTop: number): DoorSlot[] {
  const D = FACADES.door;
  const glass = s.sign !== null;
  return s.doors.map((d) => {
    // Дверь лавки — стеклянная, под вывеской: без портика и фрамуги, чтобы не закрыть надпись.
    // Несколько дверей рядом (широкий вход) — без портика: колонны соседних порталов сошлись бы.
    const beside = s.doors.some((o) => o !== d && (o.x0 === d.x1 || o.x1 === d.x0));
    const porch = glass ? 'plain' : beside && k.porch === 'portico' ? 'pilasters' : k.porch;
    const pw = Math.min(d.x1 - d.x0 - (beside && porch === 'pilasters' ? 2 : 0), porch === 'portico' ? D.portico : D.w);
    const px0 = Math.round((d.x0 + d.x1 - pw) / 2);
    const px1 = px0 + pw;
    const top = glass ? groundTop + D.shopTop : Math.max(groundTop + 2, s.bottom - D.h);
    const fan = k.fanlight && !glass ? D.fan : 0;
    const post = porch === 'portico' ? 5 : 3;
    return { d, px0, px1, top, lx0: px0 + post, lx1: px1 - post, leafTop: top + 2 + fan, fan, glass, porch, lamp: null };
  });
}

/** Окна первого этажа между дверями: фонарь у двери получает своё место, остальное — поровну под окна. */
function groundAxes(k: FacadeKit, s: FacadeSpec, doors: DoorSlot[], half: number, ww: number): number[] {
  const a0 = s.X0 + L.edge;
  const b0 = s.X1 - L.edge;
  const out: number[] = [];
  let from = a0;
  const list = [...doors].sort((p, q) => p.px0 - q.px0);
  list.forEach((d, i) => {
    const next = i + 1 < list.length ? list[i + 1].px0 - L.doorGap : b0;
    const lenL = d.px0 - L.doorGap - from;
    const lenR = next - d.px1 - L.doorGap;
    const at = (right: boolean, lamp: boolean) => {
      const room = lamp ? L.lamp : 0;
      return (right ? against(s.rooms, d.px1 + L.doorGap + room, next, k.bay, half, ww) : against(s.rooms, from, d.px0 - L.doorGap - room, k.bay, half, ww)).length;
    };
    // Фонарь — там, где он не выживает окно; некуда — над дверью.
    const sides: ('r' | 'l')[] = lenR >= lenL ? ['r', 'l'] : ['l', 'r'];
    const side = sides.find((q) => (q === 'r' ? lenR : lenL) >= L.lamp && at(q === 'r', true) === at(q === 'r', false));
    d.lamp = side === 'r' ? { x: d.px1 + 3, y: d.top + 5, over: false } : side === 'l' ? { x: d.px0 - 6, y: d.top + 5, over: false } : { x: (d.px0 + d.px1) >> 1, y: d.top + (d.porch === 'portico' ? 1 : -3), over: true };
    out.push(...against(s.rooms, from, d.px0 - L.doorGap - (side === 'l' ? L.lamp : 0), k.bay, half, ww));
    from = d.px1 + L.doorGap + (side === 'r' ? L.lamp : 0);
  });
  out.push(...against(s.rooms, from, b0, k.bay, half, ww));
  return out;
}

/** Ровен ли ряд осей: ни тесноты, ни пустых мест на полстены; у окон по комнатам шаг через перегородку больше — допуск свой. */
function even(axes: number[], X0: number, X1: number, bay: number, half: number, limit: { edge: number; max: number }): boolean {
  if (!axes.length) return false;
  if (axes[0] - X0 > bay * limit.edge || X1 - axes[axes.length - 1] > bay * limit.edge) return false;
  for (let i = 1; i < axes.length; i++) {
    const d = axes[i] - axes[i - 1];
    if (d > bay * limit.max || d < half * 2 + L.gap) return false;
  }
  return axes[0] - X0 >= half && X1 - axes[axes.length - 1] >= half;
}

/** Свободные простенки X0..X1 между занятыми местами (только те, что задевают полосу y0..y1), не уже min. */
function piers(X0: number, X1: number, y0: number, y1: number, busy: readonly Box[], min: number): { x0: number; x1: number }[] {
  const list = busy.filter((b) => b.y < y1 && b.y + b.h > y0).sort((a, b) => a.x - b.x);
  const out: { x0: number; x1: number }[] = [];
  let x = X0;
  for (const b of list) {
    if (b.x - x >= min) out.push({ x0: x, x1: b.x });
    x = Math.max(x, b.x + b.w);
  }
  if (X1 - x >= min) out.push({ x0: x, x1: X1 });
  return out;
}

function shopSlot(s: FacadeSpec, doors: DoorSlot[], groundTop: number): ShopSlot {
  const SF = FACADES.shopfront;
  const { X0, X1, bottom } = s;
  const text = s.sign!.toUpperCase();
  const tw = pixelTextWidth(text);
  const fascia: Box = { x: X0 + 1, y: groundTop + 1, w: X1 - X0 - 2, h: SF.fascia };
  // Вывеска крупными буквами — если влезает с полями, иначе мелкими по доске.
  const unit = tw * 2 + SF.boardPad * 2 + 8 <= X1 - X0 ? 2 : 1;
  const bw = Math.min(fascia.w - 2, tw * unit + SF.boardPad * 2);
  const bh = 5 * unit + 4;
  const board: Box = { x: Math.round((X0 + X1 - bw) / 2), y: fascia.y + fascia.h - bh, w: bw, h: bh };
  const gt = fascia.y + fascia.h + 1;
  const gb = bottom - SF.riser;
  const panes: Box[] = [];
  // Витрина — против комнаты: у перегородки за стеклом — простенок.
  const pane = (a: number, b: number): void => {
    for (const r of s.rooms?.length ? s.rooms : [{ x0: a, x1: b }]) {
      const x = Math.max(a, r.x0 - L.rooms.inset);
      const w = Math.min(b, r.x1 + L.rooms.inset) - x;
      if (w >= SF.paneMin) panes.push({ x, y: gt, w, h: gb - gt });
    }
  };
  let from = X0 + 3;
  for (const d of [...doors].sort((a, b) => a.px0 - b.px0)) {
    pane(from, d.px0 - 1);
    from = d.px1 + 1;
  }
  pane(from, X1 - 3);
  return { fascia, board, unit, text, panes, glassTop: gt + (s.awning ? SF.awning : 0) };
}

/**
 * Доска с названием над входом: крупно, если влезает, иначе мелко; посередине дверей, но не дальше углов дома. Над входом в один этаж
 * (ниша между крыльями общежития) — на крыше, и там она может быть шире самого входа.
 */
function plateSlot(s: FacadeSpec, name: string, doors: DoorSlot[], top: number, groundTop: number, band: number): PlateSlot | null {
  const P = FACADES.plates;
  const tw = pixelTextWidth(name);
  const room = band ? Math.min(P.max, s.X1 - s.X0 - 8) : P.max;
  const unit = tw * 2 + 12 <= room ? 2 : 1;
  const w = tw * unit + 6 * unit;
  if (w > room) return null;
  const h = 5 * unit + 6;
  const mid = (Math.min(...doors.map((d) => d.px0)) + Math.max(...doors.map((d) => d.px1))) / 2;
  if (!band) return (s.room ?? 0) >= h + 6 ? { x: Math.round(mid - w / 2), y: top - h - 3, w, h, text: name, unit } : null;
  const x = Math.round(Math.max(s.X0 + 4, Math.min(s.X1 - 4 - w, mid - w / 2)));
  return { x, y: groundTop - 4 - h - ((band - 8 - h) >> 1), w, h, text: name, unit };
}

/** Эркеры: один по середине, у широкого дома — два; место — вокруг осей, окна в нём — по тем же осям. */
function orielSlots(k: FacadeKit, s: FacadeSpec, axes: number[], half: number, upperTop: number, groundTop: number, seed: number): OrielSlot[] {
  const O = L.oriel;
  if (!k.oriel || s.main === false || s.storeys < 3 || axes.length < 3 || s.gable) return [];
  const n = axes.length;
  const spans: [number, number][] = n >= O.twoFrom ? [[1, 2], [n - 3, n - 2]] : n % 2 ? [[(n - (n >= 7 ? 3 : 1)) >> 1, ((n + (n >= 7 ? 3 : 1)) >> 1) - 1]] : [[n / 2 - 1, n / 2]];
  const out: OrielSlot[] = [];
  for (const [a, b] of spans) {
    const hw = Math.ceil(k.win / 2) + (a === b ? O.single : O.pad);
    const x = axes[a] - hw;
    const x1 = axes[b] + hw;
    // Соседним окнам с отделкой и тени эркера должно хватить места.
    if (a > 0 && axes[a - 1] + half + 1 > x) continue;
    if (b < n - 1 && axes[b + 1] - half - 4 < x1) continue;
    if (x < s.X0 + 3 || x1 > s.X1 - 6) continue;
    const g = x1 - x >= O.gableFrom && (s.room ?? 0) >= O.gableRoom && r01(seed, 3, 71) < O.gableShare ? Math.min(O.gableMax, s.room ?? 0, (x1 - x) >> 1) : 0;
    out.push({ x, y: upperTop, w: x1 - x, h: groundTop - 3 - upperTop, gable: g });
  }
  return out;
}

/** Раскладка фасада s дома с набором деталей k. */
export function facadeLayout(k: FacadeKit, s: FacadeSpec): FacadeLayout {
  const F = FACADES;
  const WH = F.winH;
  const { X0, X1, bottom } = s;
  const seed = k.seed + X0 * 13;
  const main = s.main !== false;
  if (s.low) return lowLayout(k, s, s.low, seed);
  const bands = storeyBands(k, s.storeys);
  const height = facadeHeight(k, s.storeys);
  const top = bottom - height;
  const upperTop = top + topHeight(k);
  const groundTop = bottom - bands[0];
  const sb: number[] = [bottom];
  for (let st = 1, y = groundTop; st < bands.length; y -= bands[st], st++) sb.push(y);
  const ww = k.win;
  const up = L.head[k.head].up;
  const doors = doorSlots(k, s, groundTop);
  const shop = s.sign !== null ? shopSlot(s, doors, groundTop) : null;

  // Оси. Ставни — только если влезают все окна с ними; иначе дом без ставен.
  let shutter = k.shutters ? shutterOf(ww) : 0;
  let half = 0;
  let ground: number[] = [];
  let axes: number[] = [];
  for (;;) {
    half = Math.ceil(ww / 2) + sideOf(k, shutter);
    ground = shop ? [] : groundAxes(k, s, doors, half, ww);
    const own = [...ground, ...doors.map((d) => (d.px0 + d.px1) >> 1)].sort((a, b) => a - b);
    if (!shop && even(own, X0, X1, k.bay, half, s.rooms ? L.rooms.even : L.even)) axes = own;
    else {
      // Дверь не на месте (у края, узкий дом) — верхние этажи сами по себе, поровну; первый — по ним же, где свободно.
      axes = spread(X0 + L.edge, X1 - L.edge, k.bay, half);
      const taken = doors.map((d) => ({ a: d.px0 - L.doorGap - (d.lamp && !d.lamp.over && d.lamp.x < d.px0 ? L.lamp : 0), b: d.px1 + L.doorGap + (d.lamp && !d.lamp.over && d.lamp.x > d.px1 ? L.lamp : 0) }));
      const free = axes.filter((x) => !taken.some((t) => x - half < t.b && x + half > t.a));
      const { rooms } = s;
      if (rooms) {
        // Верхние оси годятся и первому этажу, если за каждой — комната и ни одна комната не осталась без своего окна.
        const fit = free.filter((x) => roomOf(rooms, x, ww));
        const lit = (list: number[]) => new Set(list.map((x) => roomOf(rooms, x, ww))).size;
        if (!shop && fit.length >= ground.length && lit(fit) >= lit(ground)) ground = fit;
      } else if (!shop && free.length >= ground.length) ground = free;
    }
    if (!shutter || (axes.length && (shop || ground.length || doors.length))) break;
    shutter = 0;
  }

  // Верх окна не заходит на пояс и этаж выше: у высокого сандрика проём ниже и короче, низ — на одной линии.
  const slot = (cx: number, y0: number, h: number, inset: number): Box => {
    const y = y0 + Math.max(inset, up + 2);
    return { x: cx - (ww >> 1), y, w: ww, h: y0 + inset + h - y };
  };
  const windows: WindowSlot[] = [];
  const slit = k.head === 'slit' ? F.block.slit : null;
  ground.forEach((cx, i) => windows.push({ ...(slit ? slot(cx, groundTop, slit.h, slit.ground) : slot(cx, groundTop, WH.ground, WH.top + 1)), storey: 0, index: i, shutter, box: false, oriel: false }));
  const oriels = orielSlots(k, s, axes, half, upperTop, groundTop, seed);
  for (let st = 1; st < s.storeys; st++) {
    const piano = bands[st] === F.size.piano;
    const attic = st === s.storeys - 1 && k.family === 'amsterdam' && s.storeys >= 4;
    const wh = attic ? WH.attic : piano ? WH.piano : WH.upper;
    axes.forEach((cx, i) => {
      const o = oriels.some((q) => cx > q.x && cx < q.x + q.w);
      const w: WindowSlot = { ...(slit ? slot(cx, sb[st] - bands[st], slit.h, slit.top) : slot(cx, sb[st] - bands[st], wh, WH.top - (piano ? 1 : 0))), storey: st, index: i, shutter: o ? 0 : shutter, box: !o, oriel: o };
      if (w.box && shop && overlaps(windowOuter(k, w), shop.board)) w.box = false;
      windows.push(w);
    });
  }

  // Вывеска казённого здания — над входом, вместо окон второго этажа, которые она закрыла бы.
  const plate = s.plate && doors.length && !shop ? plateSlot(s, s.plate, doors, top, groundTop, bands[1] ?? 0) : null;
  if (plate) for (let i = windows.length - 1; i >= 0; i--) if (overlaps(windowOuter(k, windows[i]), plate, 1)) windows.splice(i, 1);

  let balcony: Box | null = null;
  if (main && s.storeys > 1 && k.balcony && (k.family === 'london' || k.family === 'grand') && axes.length) {
    const x0 = Math.max(X0 + 3, axes[0] - (ww >> 1) - 4);
    const x1 = Math.min(X1 - 3, axes[axes.length - 1] + (ww >> 1) + 5);
    balcony = { x: x0, y: groundTop - 9, w: x1 - x0, h: 9 };
  }
  // Водосток — по правому углу, мешает дверь — по левому, обе стороны заняты — без него (вода уходит к соседу).
  const clear = (x: number): boolean => !windows.some((w) => w.x < x + 3 && w.x + w.w > x) && !doors.some((d) => d.px0 - 1 < x + 3 && d.px1 + 1 > x);
  const pipe = main && k.family !== 'civic' && k.family !== 'grand' && k.family !== 'block' ? ([X1 - 3, X0 + 1].find(clear) ?? null) : null;

  // Занятое на стене: окна с отделкой, порталы, фонари, водосток.
  const busy: Box[] = windows.map((w) => windowOuter(k, w));
  for (const d of doors) {
    busy.push(doorOuter(d, bottom));
    if (d.lamp) busy.push({ x: d.lamp.x - 1, y: d.lamp.y, w: 5, h: 7 });
  }
  if (pipe !== null) busy.push({ x: pipe - 1, y: top, w: 4, h: height });
  if (plate) busy.push(plate);

  let poster: Box | null = null;
  if (k.posters && !shop) {
    const P = L.poster;
    const y = groundTop + 6;
    const free = piers(X0 + 2, X1 - 2, y, y + P.h, busy, P.w + 2);
    if (free.length) {
      const p = free[hv(seed, 1, 5) % free.length];
      const room = p.x1 - p.x0 - P.w - 2;
      poster = { x: p.x0 + 1 + (room > 12 ? hv(seed, 6, 5) % (room + 1) : room >> 1), y, w: P.w, h: P.h };
      busy.push(poster);
    }
  }
  const banners: Box[] = [];
  if (k.banners && s.storeys >= 2 && axes.length >= 4) {
    const w = L.banner;
    const y = upperTop + 3;
    const h = groundTop - upperTop - 6;
    const free = piers(axes[0], axes[axes.length - 1], y, y + h, busy, w + 2);
    for (const p of free.length > 1 ? [free[0], free[free.length - 1]] : free) banners.push({ x: (p.x0 + p.x1 - w) >> 1, y, w, h });
    busy.push(...banners);
  }
  let laundry: Box | null = null;
  if (k.laundry && s.storeys >= 2 && axes.length >= 2) {
    const y = sb[1] - bands[1] + 2;
    const p = piers(axes[0], axes[axes.length - 1], y, y + 8, busy, L.laundry)[0];
    if (p) laundry = { x: p.x0, y, w: p.x1 - p.x0, h: 8 };
  }
  const ivy = k.ivy && !shop ? ivySlot(s, doors, height, seed) : null;
  const vents = ground.map((x) => ({ x: x - 3, y: bottom - 3, w: 6, h: 2 }));
  return { low: 0, top, height, groundTop, upperTop, sb, bands, axes, windows, doors, shop, plate, oriels, balcony, pipe, poster, banners, laundry, ivy, vents };
}

/** Плющ — по краю фасада, где нет двери; вокруг окон он растёт (рисование обходит проёмы). */
function ivySlot(s: FacadeSpec, doors: DoorSlot[], height: number, seed: number): FacadeLayout['ivy'] {
  const G = FACADES.green;
  const w0 = G.width[0] + (hv(seed, 4, 62) % (G.width[1] - G.width[0] + 1));
  const reach = Math.round(height * (G.reach[0] + ((hv(seed, 5, 62) % 100) / 100) * (G.reach[1] - G.reach[0])));
  const first = (hv(seed, 3, 62) & 1) === 0;
  const room = (left: boolean) => {
    const gap = L.doorGap + L.lamp;
    return left ? Math.min(s.X1, ...doors.map((d) => d.px0 - gap)) - s.X0 : s.X1 - Math.max(s.X0, ...doors.map((d) => d.px1 + gap));
  };
  for (const left of [first, !first]) {
    const width = Math.min(w0, room(left));
    if (width >= L.ivyMin) return { left, width, reach };
  }
  return null;
}

/** Низкая стена (дом мельче этажа): дверь и, если высота позволяет, небольшие окна. */
function lowLayout(k: FacadeKit, s: FacadeSpec, h: number, seed: number): FacadeLayout {
  const { bottom } = s;
  const D = FACADES.door;
  const W = L.lowWindow;
  const top = bottom - h;
  const doors: DoorSlot[] = s.doors.map((d) => {
    const pw = Math.min(d.x1 - d.x0, D.w);
    const px0 = Math.round((d.x0 + d.x1 - pw) / 2);
    const t = Math.max(top + 2, bottom - D.h);
    return { d, px0, px1: px0 + pw, top: t, lx0: px0 + 3, lx1: px0 + pw - 3, leafTop: t + 1, fan: 0, glass: false, porch: 'plain', lamp: null };
  });
  const windows: WindowSlot[] = [];
  let axes: number[] = [];
  if (h >= W.from) {
    const half = Math.ceil(W.w / 2) + sideOf(k, 0);
    axes = groundAxes(k, s, doors, half, W.w);
    axes.forEach((cx, i) => windows.push({ x: cx - (W.w >> 1), y: top + W.top, w: W.w, h: Math.min(W.h, h - W.top - 8), storey: 0, index: i, shutter: 0, box: false, oriel: false }));
  }
  const ivy = k.ivy && h >= W.from ? ivySlot(s, doors, h, seed) : null;
  return {
    low: h, top, height: h, groundTop: top, upperTop: top, sb: [bottom], bands: [h], axes, windows, doors, shop: null, plate: null, oriels: [], balcony: null,
    pipe: null, poster: null, banners: [], laundry: null, ivy, vents: [],
  };
}
