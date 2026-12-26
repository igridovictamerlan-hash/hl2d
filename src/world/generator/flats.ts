/** Описание — docs/generator.md («Просторные дома»). */
import { FLATS } from '../../config/interiors';
import type { Rect } from '../../core/math';
import { hash2, Rng } from '../../core/rng';
import type { District } from '../GameMap';
import { CELL, planReachable, type Box, type Plan, type PlanRoom, type RoomKind } from './interiors';

/**
 * Планировка просторного дома W × D клеток (в осях дома: c — вдоль стены со входом, r — вглубь): одна квартира, подъезд с
 * двумя квартирами или коммуналка. Раскладки строятся случайно (по зерну дома), побеждает лучшая по площади и пропорциям
 * комнат; каждая проверена проходом пешки. Мебель ставит generator/furnishing.ts — уже на карте.
 */

const w = (b: Box): number => b.c1 - b.c0 + 1;
const d = (b: Box): number => b.r1 - b.r0 + 1;
const area = (b: Box): number => w(b) * d(b);
const box = (c0: number, r0: number, c1: number, r1: number): Box => ({ c0, r0, c1, r1 });

/** Стена со входом: сторона света, куда она смотрит. */
export type EntranceSide = 'N' | 'S' | 'E' | 'W';

/** Оси плана в тайлах карты: inner — пол дома вместе с перегородками, side — где вход. */
export interface HouseFrame {
  W: number;
  D: number;
  /** Клетка плана → тайл (r = -1 — сама стена со входом). */
  cell: (c: number, r: number) => { x: number; y: number };
  rectOf: (b: Box) => Rect;
}

export function houseFrame(inner: Rect, side: EntranceSide): HouseFrame {
  const flat = side === 'N' || side === 'S';
  const cell = (c: number, r: number) =>
    side === 'N' ? { x: inner.x + c, y: inner.y + r }
    : side === 'S' ? { x: inner.x + c, y: inner.y + inner.h - 1 - r }
    : side === 'W' ? { x: inner.x + r, y: inner.y + c }
    : { x: inner.x + inner.w - 1 - r, y: inner.y + c };
  const rectOf = (b: Box): Rect => {
    const p = cell(b.c0, b.r0);
    const q = cell(b.c1, b.r1);
    return { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(q.x - p.x) + 1, h: Math.abs(q.y - p.y) + 1 };
  };
  return { W: flat ? inner.w : inner.h, D: flat ? inner.h : inner.w, cell, rectOf };
}

/** Раскладка без назначений: прихожая и коридор (hubs — касаются друг друга, стены между ними нет) и места под комнаты. */
interface Sketch {
  hubs: (Box & { kind: 'hall' | 'corridor' })[];
  slots: Box[];
}

/** Квартира в своих осях: комнаты и клетки W × D. */
interface Flat {
  rooms: PlanRoom[];
  cells: Uint8Array;
}

/** Отрезок длиной L на n частей через стену в клетку, каждая не меньше min; доли случайные. null — не влезает. */
function cut(L: number, n: number, min: number, rng: Rng): [number, number][] | null {
  const free = L - (n - 1) - n * min;
  if (n < 1 || free < 0) return null;
  const share = Array.from({ length: n }, () => 0.35 + rng.next());
  const sum = share.reduce((a, b) => a + b, 0);
  const size = share.map((q) => min + Math.floor((q / sum) * free));
  for (let left = L - (n - 1) - size.reduce((a, b) => a + b, 0); left > 0; left--) size[rng.int(0, n - 1)]++;
  const out: [number, number][] = [];
  let s = 0;
  for (const k of size) {
    out.push([s, s + k - 1]);
    s += k + 1;
  }
  return out;
}

/** Полоса прихожей с дверью: столбцы от s шириной hw; огрызок сбоку уже 4 клеток — тоже прихожая. null — слишком широка. */
function hallSpan(W: number, door: number, hw: number, rng: Rng, most: number): [number, number] | null {
  const lo = Math.max(0, door + 2 - hw);
  const hi = Math.min(door, W - hw);
  if (hi < lo) return null;
  let a = rng.int(lo, hi);
  let b = a + hw - 1;
  if (a > 0 && a < 4) a = 0;
  if (W - 1 - b > 0 && W - 1 - b < 4) b = W - 1;
  return b - a + 1 > most ? null : [a, b];
}

/** Боковые места передней полосы: слева и справа от прихожей [a, b], ряды 0..f − 1. */
function frontSlots(W: number, a: number, b: number, f: number, rng: Rng): Box[] {
  const out: Box[] = [];
  const side = (c0: number, c1: number) => {
    const L = c1 - c0 + 1;
    if (L < 3) return;
    const n = L >= 9 && rng.chance(0.75) ? 2 : 1;
    for (const [x, y] of cut(L, n, 3, rng) ?? [[0, L - 1]]) out.push(box(c0 + x, 0, c0 + y, f - 1));
  };
  side(0, a - 2);
  side(b + 2, W - 1);
  return out;
}

/** Веером: прихожая у двери, по бокам кухня и санузел, за стеной — комнаты. */
function fan(W: number, D: number, door: number, rng: Rng): Sketch | null {
  if (D < 9) return null;
  const f = rng.int(4, Math.min(8, D - 6));
  const span = hallSpan(W, door, rng.int(3, 6), rng, 8);
  if (!span) return null;
  const [a, b] = span;
  const back = cut(W, rng.int(1, Math.max(1, Math.floor((W + 1) / 6))), 5, rng);
  if (!back) return null;
  return {
    hubs: [{ ...box(a, 0, b, f - 1), kind: 'hall' }],
    slots: [...frontSlots(W, a, b, f, rng), ...back.map(([x, y]) => box(x, f + 1, y, D - 1))],
  };
}

/** С поперечным коридором шириной k: комнаты спереди и сзади; крайняя бывает глубже — на конец коридора. */
function cross(W: number, D: number, door: number, rng: Rng, k: number): Sketch | null {
  if (D < 11 + k) return null;
  const f = rng.int(4, Math.min(7, D - k - 7));
  const span = hallSpan(W, door, rng.int(3, 5), rng, 7);
  if (!span) return null;
  const [a, b] = span;
  const front = frontSlots(W, a, b, f, rng);
  const back = cut(W, rng.int(1, Math.max(1, Math.floor((W + 1) / 6))), 5, rng)?.map(([x, y]) => box(x, f + k + 2, y, D - 1));
  if (!back) return null;
  let c0 = 0;
  let c1 = W - 1;
  // Концы коридора отдаём крайним комнатам: они глубже, дверь — с торца коридора.
  const ends: [Box | undefined, Box | undefined, boolean][] = [
    [front.find((q) => q.c0 === 0), back.find((q) => q.c0 === 0), true],
    [front.find((q) => q.c1 === W - 1), back.find((q) => q.c1 === W - 1), false],
  ];
  for (const [fr, bk, left] of ends) {
    if (!rng.chance(0.65)) continue;
    const q = fr && rng.chance(0.5) ? fr : bk;
    if (!q || w(q) > W - 8) continue;
    if (left) c0 = q.c1 + 2;
    else c1 = q.c0 - 2;
    if (q === fr) q.r1 = f + k;
    else q.r0 = f + 1;
  }
  if (c0 > a || c1 < b || c1 - c0 < 3) return null;
  return { hubs: [{ ...box(a, 0, b, f), kind: 'hall' }, { ...box(c0, f + 1, c1, f + k), kind: 'corridor' }], slots: [...front, ...back] };
}

/** С коридором вглубь шириной k: комнаты по бокам, в торце — ещё одна-две (или коридор до задней стены). */
function spine(W: number, D: number, door: number, rng: Rng, k: number): Sketch | null {
  if (D < 6) return null;
  const span = hallSpan(W, door, k, rng, k + 3);
  if (!span) return null;
  const [a, b] = span;
  const deep = D >= 11 && rng.chance(0.75) ? rng.int(5, Math.min(9, D - 6)) : 0;
  const L = deep ? D - deep - 1 : D;
  const slots: Box[] = [];
  for (const [c0, c1] of [[0, a - 2], [b + 2, W - 1]] as const) {
    if (c1 - c0 + 1 < 3) continue;
    const n = rng.int(1, Math.max(1, Math.floor((L + 1) / 4)));
    const parts = cut(L, n, 3, rng);
    if (!parts) return null;
    for (const [x, y] of parts) slots.push(box(c0, x, c1, y));
  }
  if (deep) {
    const back = cut(W, W >= 11 && rng.chance(0.7) ? 2 : 1, 5, rng);
    if (!back) return null;
    for (const [x, y] of back) slots.push(box(x, L + 1, y, D - 1));
  }
  const hall = Math.min(L, 5);
  const hubs: Sketch['hubs'] = [{ ...box(a, 0, b, hall - 1), kind: 'hall' }];
  if (L > hall) hubs.push({ ...box(a, hall, b, L - 1), kind: 'corridor' });
  return { hubs, slots };
}

/**
 * Крюком: прихожая с дверью и санузел спереди, у боковой стены — коридор вглубь (ширина k), вдоль него комнаты; коридор
 * кончается у последней — она во всю ширину. Для узких домов: дверь посередине, а коридор — сбоку.
 */
function hook(W: number, D: number, door: number, rng: Rng, k: number): Sketch | null {
  const f = rng.int(3, 5);
  if (D < f + 7 || W < k + 6) return null;
  const left = rng.chance(0.5);
  // Прихожая — от двери до стены с коридором; с другой стороны — санузел, если хватает места.
  let a = left ? 0 : Math.min(door, W - k);
  let b = left ? Math.max(door + 1, k - 1) : W - 1;
  if (b - a + 1 < 3) return null;
  const slots: Box[] = [];
  if (left && W - 1 - b >= 4) slots.push(box(b + 2, 0, W - 1, f - 1));
  else if (!left && a >= 4) slots.push(box(0, 0, a - 2, f - 1));
  else [a, b] = [0, W - 1];
  if (b - a + 1 > 8) return null;
  const end = rng.chance(0.7) ? rng.int(5, Math.min(9, D - f - 5)) : 0;
  const L = end ? D - end - 1 : D;
  const n = rng.int(1, Math.max(1, Math.floor((L - f) / 5)));
  const parts = cut(L - f - 1, n, 3, rng);
  if (!parts || (end && L - f - 1 < 3)) return null;
  const [c0, c1] = left ? [k + 1, W - 1] : [0, W - k - 2];
  for (const [x, y] of parts) slots.push(box(c0, f + 1 + x, c1, f + 1 + y));
  if (end) slots.push(box(0, L + 1, W - 1, D - 1));
  const lane = left ? box(0, f, k - 1, L - 1) : box(W - k, f, W - 1, L - 1);
  return { hubs: [{ ...box(a, 0, b, f - 1), kind: 'hall' }, { ...lane, kind: 'corridor' }], slots };
}

/** Насколько комната b плоха для назначения kind (меньше — лучше); тесная — Infinity. */
function cost(kind: string, b: Box, scale: number): number {
  const S = FLATS.rooms[kind];
  const s = Math.min(w(b), d(b));
  const l = Math.max(w(b), d(b));
  if (s < S.min || l < S.long) return Infinity;
  const q = Math.log(area(b) / (S.ideal * scale));
  const long = Math.max(0, l / s - FLATS.cost.long);
  return q * q + long * long * 1.5;
}

/** Общий отрезок стены двух комнат: вертикальной (столбец line, ряды from..to) или горизонтальной; уже 2 клеток — null. */
interface Shared { vertical: boolean; line: number; from: number; to: number }
function shared(a: Box, b: Box): Shared | null {
  for (const [p, q] of [[a, b], [b, a]] as const) {
    if (q.c0 === p.c1 + 2) {
      const from = Math.max(p.r0, q.r0);
      const to = Math.min(p.r1, q.r1);
      if (to - from >= 1) return { vertical: true, line: p.c1 + 1, from, to };
    }
    if (q.r0 === p.r1 + 2) {
      const from = Math.max(p.c0, q.c0);
      const to = Math.min(p.c1, q.c1);
      if (to - from >= 1) return { vertical: false, line: p.r1 + 1, from, to };
    }
  }
  return null;
}

/** Через какие комнаты можно ходить в другие: гостиная и кухня; спальня — только в санузел. */
const THROUGH: ReadonlySet<string> = new Set(['living', 'kitchen', 'main']);

/** Лучшая раздача назначений program по местам sketch и её цена. */
function assign(sk: Sketch, program: readonly string[], scale: number, off: number): { kinds: string[]; v: number } | null {
  const n = sk.slots.length;
  if (program.length !== n) return null;
  const C = FLATS.cost;
  const near = sk.slots.map((s) => sk.hubs.some((h) => shared(s, h)));
  const table = sk.slots.map((s, i) => program.map((k) => {
    let v = cost(k, s, scale);
    if (v === Infinity) return v;
    if (k === 'loft') v += C.loft;
    if (s.r0 <= off) v += k === 'bath' || k === 'storage' ? C.frontWet : C.frontLiving;
    if (!near[i]) v += k === 'bath' ? C.bathThrough : C.through;
    return v;
  }));
  const kinds: number[] = new Array(n).fill(-1);
  let best = Infinity;
  let out: number[] | null = null;
  const used = new Array<boolean>(n).fill(false);
  const go = (i: number, v: number): void => {
    if (v >= best) return;
    if (i === n) {
      best = v;
      out = kinds.slice();
      return;
    }
    const seen = new Set<string>();
    for (let k = 0; k < n; k++) {
      if (used[k] || table[i][k] === Infinity || seen.has(program[k])) continue;
      seen.add(program[k]);
      used[k] = true;
      kinds[i] = k;
      go(i + 1, v + table[i][k]);
      used[k] = false;
    }
  };
  go(0, 0);
  return out ? { kinds: (out as number[]).map((k) => program[k]), v: best } : null;
}

/** Двери (по 2 клетки, ближе к углу — длинная стена остаётся под мебель) и клетки плана; не всё связалось — null. */
function build(W: number, D: number, door: number, sk: Sketch, kinds: readonly string[], rng: Rng, ring: boolean): Flat | null {
  const cells = new Uint8Array(W * D).fill(CELL.WALL);
  const paint = (b: Box) => {
    for (let r = b.r0; r <= b.r1; r++) for (let c = b.c0; c <= b.c1; c++) cells[r * W + c] = CELL.FLOOR;
  };
  for (const b of [...sk.hubs, ...sk.slots]) paint(b);
  const isDoor = (c: number, r: number) =>
    r === -1 ? c === door || c === door + 1 : c >= 0 && r >= 0 && c < W && r < D && cells[r * W + c] === CELL.DOOR;
  const nearDoor = (c: number, r: number) => isDoor(c - 1, r) || isDoor(c + 1, r) || isDoor(c, r - 1) || isDoor(c, r + 1);
  const open = (s: Shared): boolean => {
    const spots: number[] = [];
    for (let p = s.from; p < s.to; p++) spots.push(p);
    const flip = rng.chance(0.5);
    // Сперва — через клетку от угла, дальше к середине.
    const rank = (p: number) => {
      const e = flip ? p - s.from : s.to - 1 - p;
      return Math.abs(e - 1);
    };
    spots.sort((p, q) => rank(p) - rank(q));
    for (const p of spots) {
      const two: [number, number][] = s.vertical ? [[s.line, p], [s.line, p + 1]] : [[p, s.line], [p + 1, s.line]];
      if (two.some(([c, r]) => nearDoor(c, r))) continue;
      for (const [c, r] of two) cells[r * W + c] = CELL.DOOR;
      return true;
    }
    return false;
  };
  const n = sk.slots.length;
  const done = new Array<boolean>(n).fill(false);
  for (let i = 0; i < n; i++) {
    for (const h of [...sk.hubs].reverse()) {
      const s = shared(sk.slots[i], h);
      if (s && open(s)) {
        done[i] = true;
        break;
      }
    }
  }
  // Кому не досталось стены с коридором — через гостиную или кухню, санузлу — через спальню.
  for (let pass = 0; pass < n; pass++) {
    for (let i = 0; i < n; i++) {
      if (done[i]) continue;
      for (let j = 0; j < n; j++) {
        if (!done[j] || !(THROUGH.has(kinds[j]) || (kinds[i] === 'bath' && kinds[j] === 'bedroom'))) continue;
        const s = shared(sk.slots[i], sk.slots[j]);
        if (s && open(s)) {
          done[i] = true;
          break;
        }
      }
    }
  }
  if (!done.every(Boolean)) return null;
  if (ring) {
    const a = kinds.indexOf('living');
    const b = kinds.indexOf('kitchen');
    const s = a >= 0 && b >= 0 ? shared(sk.slots[a], sk.slots[b]) : null;
    if (s && s.to - s.from >= 3) open(s);
  }
  if (!planReachable(cells, W, D, door)) return null;
  const rooms: PlanRoom[] = [
    ...sk.hubs.map((h) => ({ ...box(h.c0, h.r0, h.c1, h.r1), kind: h.kind as RoomKind, dwelling: false })),
    ...sk.slots.map((s, i) => ({ ...s, kind: (kinds[i] === 'main' ? 'room' : kinds[i] === 'loft' ? 'studio' : kinds[i]) as RoomKind, dwelling: false })),
  ];
  return { rooms, cells };
}

const bandOf = (district: District | null): District => district ?? 'old';

/** Квартира W × D с дверью в одном из столбцов cols: лучшая раскладка; тесная или не вышло — null. */
export function planFlat(W: number, D: number, cols: readonly number[], district: District | null, h: number, villa = false): (Flat & { door: number }) | null {
  const F = FLATS;
  if (W * D < F.studio.area || Math.min(W, D) < F.studio.side || !cols.length) return null;
  const rng = new Rng(hash2(h, W, D));
  const band = bandOf(district);
  const scale = F.scale[band];
  const programs = villa ? F.programs.villa : F.programs[band];
  interface Cand { door: number; sk: Sketch; kinds: string[]; v: number }
  const best: Cand[] = [];
  for (let t = 0; t < F.tries; t++) {
    const door = cols[rng.int(0, cols.length - 1)];
    const k = W * D > 230 && rng.chance(0.4) ? 3 : 2;
    const type = rng.next();
    const sk = type < 0.34 ? fan(W, D, door, rng) : type < 0.56 ? cross(W, D, door, rng, k) : type < 0.76 ? spine(W, D, door, rng, k) : hook(W, D, door, rng, k);
    if (!sk) continue;
    // Прихожая — тоже комната: не чулан и не зал; длинный коридор — потерянная площадь.
    let base = cost('hall', sk.hubs[0], scale) * 0.6;
    if (base === Infinity) base = area(sk.hubs[0]) >= 8 ? 1.2 : Infinity;
    if (sk.hubs[1]) base += (area(sk.hubs[1]) / (W * D)) * 1.6;
    if (base === Infinity) continue;
    for (const p of programs) {
      const a = assign(sk, p, scale, 0);
      if (!a) continue;
      const v = (a.v + base) / Math.sqrt(p.length);
      if (best.length >= F.check && v >= best[best.length - 1].v) continue;
      best.push({ door, sk, kinds: a.kinds, v });
      best.sort((x, y) => x.v - y.v);
      if (best.length > F.check) best.pop();
    }
  }
  for (const q of best) {
    const flat = build(W, D, q.door, q.sk, q.kinds, rng, rng.chance(F.ring));
    if (flat) return { ...flat, door: q.door };
  }
  return null;
}

/** Коммуналка: общий коридор, комнаты — каждая своё жильё, общая кухня и санузел. */
function planCommunal(W: number, D: number, cols: readonly number[], h: number): Plan | null {
  const F = FLATS;
  const K = F.communal;
  if (W * D < K.minArea) return null;
  const rng = new Rng(hash2(h, D, W * 7 + 1));
  interface Cand { door: number; sk: Sketch; kinds: string[]; v: number }
  const best: Cand[] = [];
  for (let t = 0; t < F.tries; t++) {
    const door = cols[rng.int(0, cols.length - 1)];
    const sk = rng.chance(0.5) ? cross(W, D, door, rng, K.corridor) : spine(W, D, door, rng, K.corridor);
    if (!sk) continue;
    const n = sk.slots.length;
    if (n < K.rooms[0] + 2 || n > K.rooms[1] + 2) continue;
    // Все двери — в коридор: чужие комнаты непроходные.
    if (sk.slots.some((s) => !sk.hubs.some((q) => shared(s, q)))) continue;
    const scale = F.scale.slum;
    const as = (k: string) => sk.slots.map((s) => cost(k, s, scale));
    const [room, bath, kitchen] = [as('room'), as('bath'), as('kitchen')];
    const kinds = new Array<string>(n).fill('room');
    let v = Infinity;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j || bath[i] === Infinity || kitchen[j] === Infinity) continue;
        let q = bath[i] + kitchen[j];
        for (let m = 0; m < n && q < v; m++) if (m !== i && m !== j) q += room[m];
        if (q >= v) continue;
        v = q;
        kinds.fill('room');
        kinds[i] = 'bath';
        kinds[j] = 'kitchen';
      }
    }
    if (v === Infinity) continue;
    v = v / n + (sk.hubs.reduce((a, q) => a + area(q), 0) / (W * D)) * 0.8;
    if (best.length >= F.check && v >= best[best.length - 1].v) continue;
    best.push({ door, sk, kinds, v });
    best.sort((x, y) => x.v - y.v);
    if (best.length > F.check) best.pop();
  }
  for (const q of best) {
    const flat = build(W, D, q.door, q.sk, q.kinds, rng, false);
    if (!flat) continue;
    for (const r of flat.rooms) {
      if (r.kind === 'room') r.dwelling = true;
      if (r.kind === 'hall') r.kind = 'corridor';
    }
    return { W, D, door: q.door, cells: flat.cells, rooms: flat.rooms, fixtures: [], front: null, vendor: null, homes: flat.rooms.filter((r) => r.dwelling).map((r) => box(r.c0, r.r0, r.c1, r.r1)) };
  }
  return null;
}

/** Доходный дом: подъезд у двери (вглубь — кладовая), по бокам — по квартире со входом из подъезда. */
function planStairs(W: number, D: number, cols: readonly number[], district: District | null, h: number): Plan | null {
  const S = FLATS.stairs;
  const rng = new Rng(hash2(h, 0x57a1, W + D));
  const side = (door: number) => {
    const out: number[] = [];
    for (let a = Math.max(0, door + 2 - S.lobby); a <= Math.min(door, W - S.lobby); a++) if (a - 1 >= S.flat && W - a - S.lobby - 1 >= S.flat) out.push(a);
    return out;
  };
  // Подъезд — ближе к середине дома: квартиры почти равны.
  const opts = cols.flatMap((door) => side(door).map((a) => ({ door, a, v: Math.abs(a - 1 - (W - a - S.lobby - 1)) + rng.next() * 3 }))).sort((p, q) => p.v - q.v);
  for (const o of opts.slice(0, 3)) {
    const cells = new Uint8Array(W * D).fill(CELL.WALL);
    const b = o.a + S.lobby - 1;
    const deep = D >= S.storageFrom ? D - S.storage - 1 : D;
    const rooms: PlanRoom[] = [{ ...box(o.a, 0, b, deep - 1), kind: 'lobby', dwelling: false }];
    const paint = (q: Box) => {
      for (let r = q.r0; r <= q.r1; r++) for (let c = q.c0; c <= q.c1; c++) cells[r * W + c] = CELL.FLOOR;
    };
    paint(rooms[0]);
    if (deep < D) {
      const st = box(o.a, deep + 1, b, D - 1);
      rooms.push({ ...st, kind: 'storage', dwelling: false });
      paint(st);
      cells[deep * W + o.a + 1] = CELL.DOOR;
      cells[deep * W + o.a + 2] = CELL.DOOR;
    }
    const homes: Box[] = [];
    let ok = true;
    for (const left of [true, false]) {
      const fd = left ? o.a - 1 : W - b - 2;
      // Вход в квартиру — с третьего ряда подъезда, не у самой входной двери и не у кладовой.
      const doors: number[] = [];
      for (let r = 2; r + 1 < deep - 1; r++) doors.push(r);
      const flat = planFlat(D, fd, doors, district, hash2(h, left ? 1 : 2, 0xf1a7));
      if (!flat) {
        ok = false;
        break;
      }
      const at = (c: number, r: number): [number, number] => (left ? [o.a - 2 - r, c] : [b + 2 + r, c]);
      for (let r = 0; r < fd; r++) for (let c = 0; c < D; c++) {
        const [x, y] = at(c, r);
        cells[y * W + x] = flat.cells[r * D + c];
      }
      for (const c of [flat.door, flat.door + 1]) cells[c * W + (left ? o.a - 1 : b + 1)] = CELL.DOOR;
      const turn = (q: Box): Box => {
        const [x0, y0] = at(q.c0, q.r0);
        const [x1, y1] = at(q.c1, q.r1);
        return box(Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1));
      };
      for (const r of flat.rooms) rooms.push({ ...turn(r), kind: r.kind, dwelling: false });
      homes.push(turn(box(0, 0, D - 1, fd - 1)));
    }
    if (!ok || !planReachable(cells, W, D, o.door)) continue;
    return { W, D, door: o.door, cells, rooms, fixtures: [], front: null, vendor: null, homes };
  }
  return null;
}

/** Особняк: одна большая квартира Верхнего города с дверью в одном из столбцов cols. */
export function planVilla(W: number, D: number, cols: readonly number[], h: number): Plan {
  return planHouse(W, D, cols, 'upper', h, true);
}

/**
 * Дом W × D с дверью в одном из столбцов cols (столбец и следующий): по полосе достатка — коммуналка, подъезд с двумя
 * квартирами или одна квартира. Тесный — комната с кухонным углом. Дверь выбранного плана — Plan.door.
 */
export function planHouse(W: number, D: number, cols: readonly number[], district: District | null, h: number, whole = false): Plan {
  const F = FLATS;
  const rng = new Rng(hash2(h, 0x40c5e, W * 31 + D));
  const band = bandOf(district);
  const single = (): Plan | null => {
    const f = (whole ? planFlat(W, D, cols, district, h, true) : null) ?? planFlat(W, D, cols, district, h);
    return f && { W, D, door: f.door, cells: f.cells, rooms: f.rooms, fixtures: [], front: null, vendor: null, homes: [box(0, 0, W - 1, D - 1)] };
  };
  const stairs = () => (W >= F.stairs.flat * 2 + F.stairs.lobby + 2 ? planStairs(W, D, cols, district, h) : null);
  const communal = () => planCommunal(W, D, cols, h);
  const order: (() => Plan | null)[] =
    whole ? [single]
    : band === 'slum' && rng.chance(F.communal.share) ? [communal, stairs, single]
    : rng.chance(F.stairs.share[band]) ? [stairs, single, communal]
    : [single, stairs, communal];
  for (const f of order) {
    const p = f();
    if (p) return p;
  }
  const door = cols[Math.floor(cols.length / 2)] ?? 0;
  return {
    W, D, door, cells: new Uint8Array(W * D), rooms: [{ ...box(0, 0, W - 1, D - 1), kind: 'studio', dwelling: true }], fixtures: [], front: null, vendor: null,
    homes: [box(0, 0, W - 1, D - 1)],
  };
}
