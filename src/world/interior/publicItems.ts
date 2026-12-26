import { INTERIOR } from '../../config/interiorLook';
import { hash2 } from '../../core/rng';
import type { GameMap, Poi } from '../GameMap';
import { T } from '../tiles';
import { BEHIND } from './place';
import type { Item, Rect, Side } from './model';
import { publicRooms, type PublicRoom } from './publicRooms';

/**
 * Мебель казённых зданий. В карте она — места службы (POI prison_cot, academy_desk…) на клетках-укрытиях, а не вещи POI furn:
 * здесь места превращаются в вещи макета (рисунки — furniture.ts и publicFurniture.ts). Что меняется по ходу игры — стволы на
 * стойках, ящики, изъятое — рисуют слои своих зданий поверх; на чертеже у них условные знаки (publicSigns).
 */
const TS = 16;

/**
 * Место службы → вещь: kind, клеток на одну вещь вдоль стены (step; 0 — весь кусок одной вещью), размер рисунка вдоль и от стены
 * (draw; 0 — по клеткам). Спиной вещь стоит к стене, а to и from — к ближайшему месту этого типа и от него: здания поворачивают,
 * и сторона света у парты или стойки в каждом городе своя. across — ограда поперёк прохода: стена сбоку ей не спина.
 */
interface Spec { kind: string; step?: number; draw: readonly [number, number]; to?: string; from?: string; across?: true }
const STOCK: Record<string, Spec> = {
  prison_cot: { kind: 'cot', step: 1, draw: [14, 28] }, prison_locker: { kind: 'locker', step: 1, draw: [15, 11] }, prison_table: { kind: 'table_s', draw: [0, 14] }, prison_counter: { kind: 'post', draw: [0, 14], from: 'prison_intake' },
  prison_bench: { kind: 'bench', draw: [0, 9] }, prison_itable: { kind: 'desk', draw: [0, 14] }, prison_desk: { kind: 'desk', draw: [0, 14] },
  arsenal_table: { kind: 'table_l', draw: [0, 15] }, arsenal_cot: { kind: 'cot', step: 1, draw: [14, 28] }, arsenal_window: { kind: 'post', draw: [0, 14], to: 'arsenal_desk' }, arsenal_desk: { kind: 'desk', draw: [0, 13], to: 'arsenal_window' },
  arsenal_ledger: { kind: 'desk', draw: [0, 14] }, arsenal_bench: { kind: 'workbench', draw: [0, 14] },
  academy_line: { kind: 'rangebar', draw: [0, 11] }, academy_desk: { kind: 'schoolrow', draw: [0, 13], to: 'academy_board' }, academy_locker: { kind: 'locker', step: 1, draw: [15, 11] }, academy_table: { kind: 'mess', draw: [0, 14] },
  academy_head_desk: { kind: 'desk', draw: [0, 14] }, academy_counter: { kind: 'post', draw: [0, 14], to: 'academy_post' }, academy_rail: { kind: 'railing', draw: [0, 5] }, academy_turnstile: { kind: 'turnstile', step: 1, draw: [13, 13] },
  hospital_cabinet: { kind: 'medcab', step: 1, draw: [15, 9] }, hospital_table: { kind: 'desk', draw: [0, 14] }, hospital_counter: { kind: 'post', draw: [0, 14] },
  nexus_line: { kind: 'rangebar', draw: [0, 11] }, nexus_school: { kind: 'schoolrow', draw: [0, 13], to: 'nexus_board' }, nexus_locker: { kind: 'locker', step: 1, draw: [15, 11] }, nexus_table: { kind: 'desk', draw: [0, 14] },
  nexus_bookcase: { kind: 'bookshelf', draw: [0, 9] }, nexus_safe: { kind: 'safe', step: 1, draw: [13, 12] }, nexus_sofa: { kind: 'sofa', draw: [0, 14] }, nexus_plant: { kind: 'plant', step: 1, draw: [12, 12] }, nexus_longtable: { kind: 'table_l', draw: [0, 15] },
  nexus_counter: { kind: 'post', draw: [0, 14], to: 'nexus_clerk' }, nexus_rail: { kind: 'railing', draw: [0, 5], across: true }, nexus_turnstile: { kind: 'turnstile', step: 1, draw: [13, 13] }, nexus_bench: { kind: 'bench', draw: [0, 9] },
  nexus_intake: { kind: 'post', draw: [0, 14] }, nexus_itable: { kind: 'desk', draw: [0, 14] }, nexus_window: { kind: 'post', draw: [0, 14] },
  entry_window: { kind: 'post', draw: [0, 14] }, entry_safe: { kind: 'safe', step: 1, draw: [13, 12] }, entry_bookcase: { kind: 'bookshelf', draw: [0, 9] }, entry_table: { kind: 'desk', draw: [0, 14] },
  entry_locker: { kind: 'locker', step: 1, draw: [15, 11] }, entry_longtable: { kind: 'table_l', draw: [0, 15] }, entry_plant: { kind: 'plant', step: 1, draw: [12, 12] }, entry_cot: { kind: 'cot', step: 1, draw: [14, 28] },
  entry_counter: { kind: 'post', draw: [0, 14] }, entry_bench: { kind: 'bench', draw: [0, 9] },
  canteen_table: { kind: 'mess', draw: [0, 14] }, ges_turbine: { kind: 'turbine', draw: [32, 32] },
};
/** Стулья: у каких мест, с какой стороны (−1 — от стены, к комнате; 0 — по торцам; both — по обе длинные стороны) и какие. */
const SEATS: Record<string, { kind: string; every: number; ends?: true; both?: true }> = {
  prison_table: { kind: 'stool', every: 16 }, prison_itable: { kind: 'chair', every: 0, ends: true }, prison_desk: { kind: 'chair', every: 99 }, arsenal_table: { kind: 'stool', every: 24 }, arsenal_ledger: { kind: 'chair', every: 99 },
  nexus_school: { kind: 'stool', every: 16 }, nexus_table: { kind: 'chair', every: 99 }, nexus_itable: { kind: 'chair', every: 0, both: true }, nexus_longtable: { kind: 'stool', every: 24 },
  entry_table: { kind: 'chair', every: 99 }, entry_longtable: { kind: 'stool', every: 24 },
  academy_desk: { kind: 'stool', every: 16 }, academy_head_desk: { kind: 'chair', every: 99 }, hospital_table: { kind: 'chair', every: 99 },
};
/** Меняющаяся мебель → условный знак чертежа. */
const SIGN: Record<string, string> = {
  nexus_rack: 'rack', nexus_ammo: 'crate', nexus_shelf: 'rack', entry_rack: 'rack', entry_shelf: 'rack', entry_crate: 'crate',
  prison_rack: 'rack', prison_ammo: 'crate', prison_shelf: 'rack', arsenal_rack: 'rack', arsenal_ammo: 'crate', arsenal_grenades: 'crate', arsenal_repair: 'crate', arsenal_issue: 'rack',
};

/** Клетки set — наибольшими прямоугольниками: вправо, потом вниз. */
function* blocks(set: Set<number>, w: number): Generator<Rect> {
  for (const i of [...set].sort((a, b) => a - b)) {
    if (!set.has(i)) continue;
    let n = 1;
    while (set.has(i + n) && (i + n) % w) n++;
    let m = 1;
    const row = (k: number) => { for (let u = 0; u < n; u++) if (!set.has(i + k * w + u)) return false; return true; };
    while (row(m)) m++;
    for (let k = 0; k < m; k++) for (let u = 0; u < n; u++) set.delete(i + k * w + u);
    yield { x: i % w, y: Math.floor(i / w), w: n, h: m };
  }
}

const WAY = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

export function publicItems(map: GameMap, tiles: readonly number[], rooms: readonly PublicRoom[] = publicRooms(map, tiles)): Item[] {
  const w = map.width;
  const own = new Set(tiles);
  const wall = (x: number, y: number) => { const t = map.tileAt(x, y); return t === T.WALL || t === T.METAL; };
  /** Стена за куском r. Вытянутый кусок стоит спиной только к той, вдоль которой он вытянут. */
  const behind = (r: Rect): Side | null => {
    for (const s of (r.h > r.w ? [1, 3] : r.w > r.h ? [0, 2] : [0, 2, 1, 3]) as Side[]) {
      const [dx, dy] = WAY[s];
      let all = true;
      if (dy) for (let x = r.x; x < r.x + r.w; x++) all &&= wall(x, dy < 0 ? r.y - 1 : r.y + r.h);
      else for (let y = r.y; y < r.y + r.h; y++) all &&= wall(dx < 0 ? r.x - 1 : r.x + r.w, y);
      if (all) return s;
    }
    return null;
  };
  /** Сторона куска r, за которой ближайшее место type (или away — противоположная ей). Вытянутый — только вдоль длинной стороны. */
  const aim = (r: Rect, type: string, away: boolean): Side | null => {
    const [cx, cy] = [r.x + (r.w - 1) / 2, r.y + (r.h - 1) / 2];
    const p = map.poisOf(type as never).filter((q) => own.has(q.y * w + q.x) || map.tileAt(q.x, q.y) === T.METAL).sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy))[0];
    if (!p) return null;
    const down = r.h > r.w || (r.h === r.w && Math.abs(p.x - cx) > Math.abs(p.y - cy));
    const s = down ? (p.x < cx ? 3 : 1) : p.y < cy ? 0 : 2;
    return (away ? (s + 2) % 4 : s) as Side;
  };
  const out: Item[] = [];
  /** Вещь a × d px на клетках r спиной к rot: у стены — вплотную к нарисованной (как place.ts), иначе посередине. */
  const put = (kind: string, r: Rect, rot: Side, a: number, d: number, flush: boolean): Item => {
    const along = rot === 0 || rot === 2;
    const [iw, ih] = along ? [a, d] : [d, a];
    const [X, Y, W, H] = [r.x * TS, r.y * TS, r.w * TS, r.h * TS];
    const { side, south } = INTERIOR.inset;
    let x = X + (W - iw) / 2;
    let y = Y + (H - ih) / 2;
    if (flush) {
      if (rot === 0) y = Y + 0.5;
      else if (rot === 2) y = Y + H + south - ih - 0.5;
      else if (rot === 3) x = X - side + 0.5;
      else x = X + W + side - iw - 0.5;
    }
    const i: Item = { kind, x, y, w: iw, h: ih, rot, v: hash2(Math.round(x), Math.round(y), 29), poi: -1 };
    out.push(i);
    return i;
  };
  /** Стулья к вещи i: в ряд перед ней или по торцам. */
  const seat = (i: Item, S: (typeof SEATS)[string]) => {
    const z = S.kind === 'stool' ? 8 : 10;
    const along = i.rot === 0 || i.rot === 2;
    const len = along ? i.w : i.h;
    const at = (cx: number, cy: number, rot: Side) => out.push({ kind: S.kind, x: cx - z / 2, y: cy - z / 2, w: z, h: z, rot, v: i.v, poi: -1 });
    if (S.ends) {
      if (along) { at(i.x - 7, i.y + i.h / 2, 3); at(i.x + i.w + 7, i.y + i.h / 2, 1); }
      else { at(i.x + i.w / 2, i.y - 7, 0); at(i.x + i.w / 2, i.y + i.h + 6, 2); }
      return;
    }
    if (S.both) {
      if (along) { at(i.x + i.w / 2, i.y - 7, 0); at(i.x + i.w / 2, i.y + i.h + 6, 2); }
      else { at(i.x - 7, i.y + i.h / 2, 3); at(i.x + i.w + 7, i.y + i.h / 2, 1); }
      return;
    }
    const n = Math.max(1, Math.round(len / S.every));
    for (let k = 0; k < n; k++) {
      const u = (len * (k + 0.5)) / n;
      if (i.rot === 0) at(i.x + u, i.y + i.h + 6, 2);
      else if (i.rot === 2) at(i.x + u, i.y - 7, 0);
      else at(i.rot === 1 ? i.x - 7 : i.x + i.w + 7, i.y + u, i.rot === 1 ? 3 : 1);
    }
  };
  /** Скамьи по длинным сторонам стола столовой — на соседних клетках, если там пол. */
  const benches = (i: Item, r: Rect) => {
    const down = r.h > r.w;
    const free = (x: number, y: number) => own.has(y * w + x) && map.tileAt(x, y) === T.INTERIOR;
    for (const k of [-1, 1]) {
      if (!free(down ? r.x + (k < 0 ? -1 : r.w) : r.x, down ? r.y : r.y + (k < 0 ? -1 : r.h))) continue;
      const [a, d] = [(down ? i.h : i.w) - 8, 7];
      const [cx, cy] = [i.x + i.w / 2 + (down ? k * 14.5 : 0), i.y + i.h / 2 + (down ? 0 : k * 14.5)];
      const [bw, bh] = down ? [d, a] : [a, d];
      out.push({ kind: 'bench', x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh, rot: down ? (k < 0 ? 3 : 1) : k < 0 ? 0 : 2, v: i.v, poi: -1 });
    }
  };
  /**
   * Камера: нары вдоль боковых стен от дальней к двери (в тюрьме — четверо, в КПЗ Управы — одни), раковина и унитаз у дальней;
   * общая камера — лавки вдоль стен.
   */
  const cell = (r: Rect) => {
    const door = (x: number, y: number) => map.tileAt(x, y) === T.DOOR;
    const xs = [...Array(r.w).keys()].map((k) => r.x + k);
    const ys = [...Array(r.h).keys()].map((k) => r.y + k);
    const at = xs.some((x) => door(x, r.y - 1)) ? 0 : ys.some((y) => door(r.x + r.w, y)) ? 1 : xs.some((x) => door(x, r.y + r.h)) ? 2 : 3;
    const far = ((at + 2) % 4) as Side;
    const down = far === 0 || far === 2;
    const [deep, wide] = down ? [r.h, r.w] : [r.w, r.h];
    /** Кусок камеры: от дальней стены u клеток, длиной n, у боковой стены v. */
    const part = (u: number, n: number, v: number): Rect =>
      down ? { x: r.x + v, y: far === 0 ? r.y + u : r.y + r.h - u - n, w: 1, h: n } : { x: far === 3 ? r.x + u : r.x + r.w - u - n, y: r.y + v, w: n, h: 1 };
    const sides = (down ? [3, 1] : [0, 2]) as Side[];
    if (r.w * r.h > 48) {
      for (let u = 1; u + 3 < deep; u += 3) sides.forEach((s, k) => put('bench', part(u, 3, k ? wide - 1 : 0), s, 45, 8, true));
    } else {
      const pairs = deep >= 6 ? [0, 2] : [0];
      for (const u of pairs) {
        sides.forEach((s, k) => {
          if (k && pairs.length < 2) return;
          const i = put('cot', part(u, 2, k ? wide - 1 : 0), far, 14, 30, false);
          const { side, south } = INTERIOR.inset;
          if (s === 3) i.x -= side; else if (s === 1) i.x += side; else if (s === 2) i.y += south;
        });
      }
    }
    put('sink', part(0, 1, wide >> 1), far, 11, 8, true);
    put('toilet', part(0, 1, (wide >> 1) + (deep >= 6 && r.w * r.h <= 48 ? -1 : 1)), far, 10, 14, true);
  };
  const mine = (p: Poi) => own.has(p.y * w + p.x);
  const used = new Set<number>();
  for (const [type, S] of Object.entries(STOCK)) {
    const set = new Set<number>();
    for (const p of map.poisOf(type as never)) if (mine(p)) for (let y = p.y; y < p.y + (p.h ?? 1); y++) for (let x = p.x; x < p.x + (p.w ?? 1); x++) set.add(y * w + x);
    for (const i of set) used.add(i);
    for (const r of blocks(set, w)) {
      const back = S.across ? null : behind(r);
      const rot = (S.to || S.from ? aim(r, S.to ?? S.from!, !S.to) : null) ?? back ?? (r.h > r.w ? 3 : 0);
      const along = rot === 0 || rot === 2;
      const step = S.step ?? 0;
      const parts: Rect[] = [];
      if (step) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) parts.push({ x, y, w: 1, h: 1 });
      else parts.push(r);
      for (const q of parts) {
        const [dx, dy] = WAY[rot];
        const a = S.draw[0] || (along ? q.w : q.h) * TS - 2;
        const i = put(S.kind, q, rot, a, S.draw[1], back === rot && wall(dx < 0 ? q.x - 1 : dx > 0 ? q.x + q.w : q.x, dy < 0 ? q.y - 1 : dy > 0 ? q.y + q.h : q.y));
        if (SEATS[type]) seat(i, SEATS[type]);
        if (S.kind === 'mess') benches(i, q);
      }
    }
  }
  // Койки больницы — лицом в палату (POI с размером); кубрик академии — по две койки на место.
  for (const p of map.poisOf('hospital_bed')) if (mine(p)) put('cot', { x: p.x, y: p.y, w: p.w ?? 1, h: p.h ?? 2 }, BEHIND[p.face ?? 'S'], 14, 30, true);
  // Каталки приёмного покоя — изголовьем к стене, на две клетки от неё.
  for (const p of map.poisOf('hospital_intake')) {
    if (!mine(p)) continue;
    const s = ([0, 2, 3, 1] as Side[]).find((k) => wall(p.x + WAY[k][0], p.y + WAY[k][1]) && !wall(p.x - WAY[k][0], p.y - WAY[k][1])) ?? 0;
    put('stretcher', { x: p.x - (s === 1 ? 1 : 0), y: p.y - (s === 2 ? 1 : 0), w: s & 1 ? 2 : 1, h: s & 1 ? 1 : 2 }, s, 13, 27, wall(p.x + WAY[s][0], p.y + WAY[s][1]));
  }
  // Кубрик академии: место 2 × 2 клетки — две койки рядом; ряды коек — поперёк своей длинной стороны.
  const bunks = new Set<number>();
  for (const t of ['academy_bunk', 'academy_bunk_tile'] as const) for (const p of map.poisOf(t)) if (mine(p)) bunks.add(p.y * w + p.x);
  for (const r of blocks(bunks, w)) {
    const down = r.w >= r.h;
    for (let u = 0; u < (down ? r.w : r.h); u++) for (let v = 0; v + 1 < (down ? r.h : r.w); v += 2) put('cot', down ? { x: r.x + u, y: r.y + v, w: 1, h: 2 } : { x: r.x + v, y: r.y + u, w: 2, h: 1 }, down ? 0 : 3, 14, 30, false);
  }
  // Кафедра — перед преподавателем, между ним и первым рядом парт.
  for (const [lectern, desk] of [['academy_lectern', 'academy_desk'], ['nexus_lectern', 'nexus_school']] as const) for (const p of map.poisOf(lectern)) {
    if (!mine(p)) continue;
    const desks = map.poisOf(desk).filter(mine);
    const mx = desks.reduce((s, q) => s + q.x, 0) / (desks.length || 1) - p.x;
    const my = desks.reduce((s, q) => s + q.y, 0) / (desks.length || 1) - p.y;
    const rot = (Math.abs(mx) >= Math.abs(my) ? (mx > 0 ? 3 : 1) : my > 0 ? 0 : 2) as Side;
    const [bx, by] = WAY[rot];
    put('lectern', { x: p.x - bx, y: p.y - by, w: 1, h: 1 }, rot, 15, 9, false);
  }
  for (const r of rooms) if (r.kind === 'cell') cell(r);
  // Стеллажи и ящики Управы никто не разбирает — просто вещи макета; под столом Коменданта — ковёр.
  for (const [type, kind, d] of [['nexus_rack', 'rack', 9], ['nexus_ammo', 'crate', 13], ['nexus_shelf', 'rack', 9], ['entry_rack', 'rack', 9], ['entry_shelf', 'rack', 9], ['entry_crate', 'crate', 13]] as const) {
    const set = new Set(map.poisOf(type).filter(mine).map((p) => p.y * w + p.x));
    for (const r of blocks(set, w)) for (let u = 0; u < Math.max(r.w, r.h); u += kind === 'crate' ? 1 : 2) {
      const down = r.h > r.w;
      const n = kind === 'crate' ? 1 : Math.min(2, Math.max(r.w, r.h) - u);
      const q = down ? { x: r.x, y: r.y + u, w: 1, h: n } : { x: r.x + u, y: r.y, w: n, h: 1 };
      put(kind, q, behind(q) ?? (down ? 3 : 0), n * TS - 2, d, true);
    }
  }
  for (const p of map.poisOf('nexus_office')) if (mine(p)) out.push({ kind: 'rug', x: (p.x + p.w! / 2) * TS - 45, y: (p.y + p.h! / 2) * TS - 32, w: 90, h: 64, rot: 0, v: 0, poi: -1 });
  // Кабинет начальника тюрьмы: ковёр и шкаф с делами.
  for (const p of map.poisOf('prison_office')) {
    if (!mine(p)) continue;
    const [rw, rh] = [(p.w ?? 1) * TS * 0.5, (p.h ?? 1) * TS * 0.5];
    out.push({ kind: 'rug', x: p.x * TS + rw / 2, y: p.y * TS + rh / 2, w: rw, h: rh, rot: 0, v: 0, poi: -1 });
    if (!wall(p.x, p.y)) put('locker', { x: p.x, y: p.y, w: 1, h: 1 }, 0, 14, 11, true);
  }
  // Остальные укрытия столовой — раздача: повар с одной стороны, очередь с другой.
  const cook = map.poisOf('canteen_cook').find(mine);
  if (cook) {
    const left = new Set(tiles.filter((i) => map.tiles[i] === T.BARRIER && !used.has(i)));
    for (const r of blocks(left, w)) put('messbar', r, r.h > r.w ? (cook.x < r.x ? 3 : 1) : cook.y < r.y ? 0 : 2, Math.max(r.w, r.h) * TS, Math.min(r.w, r.h) * TS, false);
  }
  return out;
}

/** Условные знаки мебели, которую рисуют слои тюрьмы, склада и академии: только для чертежа. */
export function publicSigns(map: GameMap, tiles: readonly number[]): Item[] {
  const w = map.width;
  const own = new Set(tiles);
  const out: Item[] = [];
  for (const [type, kind] of Object.entries(SIGN)) {
    const set = new Set(map.poisOf(type as never).map((p) => p.y * w + p.x).filter((i) => own.has(i)));
    for (const r of blocks(set, w)) out.push({ kind, x: r.x * TS, y: r.y * TS, w: r.w * TS, h: r.h * TS, rot: r.h > r.w ? 3 : 0, v: 0, poi: -1 });
  }
  return out;
}
