/** Описание — docs/tavern.md («Здание»). */
import type { Rect } from '../../core/math';
import { hash2 } from '../../core/rng';
import { GENERATOR } from '../../config/generator';
import { TAVERN } from '../../config/tavern';
import { T } from '../tiles';
import type { Poi, ZoneKind } from '../GameMap';
import type { GenGrid } from './GenGrid';
import type { FacadeBuilding, FacadeOptions, Frontage } from './arbat';
import { CELL, planReachable, sideStep, type Box, type Side, type Spot } from './interiors';

/** Обстановка бара: стойка, полка с бутылками за ней (не мешает ходить), пианино и столы. */
export type BarFixtureKind = 'counter' | 'shelf' | 'piano' | 'cards' | 'vip' | 'arm' | 'table' | 'pool';

export interface BarFix extends Box {
  kind: BarFixtureKind;
  /** Сторона, обращённая в зал. */
  face: Side;
}

/** Место: якорь 2×2 (левый верхний тайл плана), что там и у какого стола (номер в fixtures, -1 — ничей). */
export interface BarPlace extends Spot {
  sub: string;
  fix: number;
}

/** План зала W × D клеток (как Plan в interiors.ts): вход в столбцах door, door + 1. */
export interface BarPlan {
  W: number;
  D: number;
  door: number;
  cells: Uint8Array;
  fixtures: BarFix[];
  seats: BarPlace[];
  /** barman, waiter, bouncer, musician. */
  spots: BarPlace[];
}

const rnd = (h: number, k: number) => hash2(h, k, 0xba12) / 4294967296;

/** Места вокруг стола: по сторонам N, E, S, W; у стола в клетку якорь — со сдвигом на полтайла в любую сторону. */
function around(b: Box, flip: boolean): Spot[][] {
  const cs = b.c1 > b.c0 ? [b.c0] : flip ? [b.c0, b.c0 - 1] : [b.c0 - 1, b.c0];
  const rs = b.r1 > b.r0 ? [b.r0] : flip ? [b.r0 - 1, b.r0] : [b.r0, b.r0 - 1];
  return [cs.map((c) => ({ c, r: b.r0 - 2 })), rs.map((r) => ({ c: b.c1 + 1, r })), cs.map((c) => ({ c, r: b.r1 + 1 })), rs.map((r) => ({ c: b.c0 - 2, r }))];
}

/**
 * Зал бара с дверью door: стойка слева вдоль задней стены (за ней — бармен и полка), у входа вышибала, дальше — карточный
 * стол подальше от двери, столик для важных гостей в дальнем углу, стол для армрестлинга у стойки, пианино у стены и
 * столики, сколько влезет. Любой план проходим: до каждого места от двери есть путь. null — не вышло.
 */
function layout(W: number, D: number, door: number, h: number): BarPlan | null {
  const S = TAVERN.site;
  const L = Math.max(S.bar[0], Math.min(S.bar[1], Math.round(W * S.barShare)));
  const kc = D - 3;
  if (W - L < 6 || kc < 3) return null;
  const cells = new Uint8Array(W * D);
  /** Занято местом или проходом: стол и стул сюда не ставить. */
  const busy = new Uint8Array(W * D);
  const p: BarPlan = { W, D, door, cells, fixtures: [], seats: [], spots: [] };
  const inside = (s: Spot) => s.c >= 0 && s.r >= 0 && s.c + 1 < W && s.r + 1 < D;
  const each = (s: Spot, f: (i: number) => void) => {
    for (let r = s.r; r <= s.r + 1; r++) for (let c = s.c; c <= s.c + 1; c++) f(r * W + c);
  };
  const open = (s: Spot): boolean => {
    if (!inside(s)) return false;
    let ok = true;
    each(s, (i) => {
      if (cells[i] !== CELL.FLOOR || busy[i]) ok = false;
    });
    return ok;
  };
  const hold = (s: Spot) => each(s, (i) => (busy[i] = 1));
  const add = (f: BarFix): number => {
    p.fixtures.push(f);
    return p.fixtures.length - 1;
  };

  for (let c = 0; c < L; c++) cells[kc * W + c] = CELL.FIX;
  const bar = add({ kind: 'counter', c0: 0, r0: kc, c1: L - 1, r1: kc, face: 0 });
  add({ kind: 'shelf', c0: 0, r0: D - 1, c1: L - 1, r1: D - 1, face: 0 });
  for (let r = D - 2; r < D; r++) for (let c = 0; c <= L + 1; c++) busy[r * W + c] = 1;
  for (let r = 0; r < 3; r++) for (let c = door; c <= door + 1; c++) busy[r * W + c] = 1;
  p.spots.push({ c: Math.max(0, (L >> 1) - 1), r: D - 2, sub: 'barman', fix: bar });
  p.spots.push({ c: L, r: D - 2, sub: 'waiter', fix: bar });
  // Вышибала — у двери, со стороны зала.
  const guard = [{ c: door + 2, r: 0 }, { c: door - 2, r: 0 }].find(open);
  if (guard) {
    p.spots.push({ ...guard, sub: 'bouncer', fix: -1 });
    hold(guard);
  }
  for (let c = 0; c + 1 < L; c += 2) {
    const s = { c, r: kc - 2 };
    if (!open(s)) continue;
    p.seats.push({ ...s, sub: 'stool', fix: bar });
    hold(s);
  }

  /** Поставить стол w × t с местами: лучшее по score место, откуда всё по-прежнему доступно. */
  const place = (kind: BarFixtureKind, w: number, t: number, min: number, max: number, score: (b: Box) => number, pair = false): boolean => {
    const opts: { b: Box; seats: Spot[]; v: number }[] = [];
    for (let r0 = 0; r0 + t <= D; r0++) {
      for (let c0 = 0; c0 + w <= W; c0++) {
        const b = { c0, r0, c1: c0 + w - 1, r1: r0 + t - 1 };
        let ok = true;
        for (let r = b.r0; ok && r <= b.r1; r++) for (let c = b.c0; c <= b.c1; c++) if (cells[r * W + c] !== CELL.FLOOR || busy[r * W + c]) ok = false;
        for (let r = b.r0 - S.gap; ok && r <= b.r1 + S.gap; r++) {
          for (let c = b.c0 - S.gap; c <= b.c1 + S.gap; c++) if (r >= 0 && c >= 0 && r < D && c < W && cells[r * W + c] === CELL.FIX) ok = false;
        }
        if (!ok) continue;
        const sides = around(b, rnd(h, r0 * 31 + c0) < 0.5).map((list) => list.find(open) ?? null);
        let seats: Spot[];
        if (pair) {
          const two = sides[1] && sides[3] ? [sides[1], sides[3]] : sides[0] && sides[2] ? [sides[0], sides[2]] : null;
          if (!two) continue;
          seats = two;
        } else seats = [sides[1], sides[3], sides[2], sides[0]].filter((s): s is Spot => !!s).slice(0, max);
        if (seats.length < min) continue;
        opts.push({ b, seats, v: score(b) + seats.length * 2 + rnd(h, 977 + r0 * 57 + c0) * 2.5 });
      }
    }
    opts.sort((a, b) => b.v - a.v);
    for (const o of opts.slice(0, 14)) {
      const was = cells.slice();
      for (let r = o.b.r0; r <= o.b.r1; r++) for (let c = o.b.c0; c <= o.b.c1; c++) cells[r * W + c] = CELL.FIX;
      const must = [...p.seats, ...p.spots, ...o.seats];
      if (!planReachable(cells, W, D, door, must)) {
        cells.set(was);
        continue;
      }
      const k = add({ kind, ...o.b, face: 0 });
      for (const s of o.seats) {
        p.seats.push({ ...s, sub: kind, fix: k });
        hold(s);
      }
      return true;
    }
    return false;
  };
  const far = (b: Box) => Math.hypot((b.c0 + b.c1) / 2 - door - 0.5, (b.r0 + b.r1) / 2);
  const toBar = (b: Box) => Math.hypot((b.c0 + b.c1) / 2 - L, (b.r0 + b.r1) / 2 - kc);
  if (!place('cards', 2, 2, 3, 4, (b) => far(b) * 0.8 + toBar(b) * 0.3)) place('cards', 1, 1, 3, 4, far);
  // Просторный зал — с бильярдом: двое с киями у торцов стола.
  if (GENERATOR.homes === 'roomy' && W * D >= S.pool) {
    const mid = (b: Box) => far(b) * 0.3 + toBar(b) * 0.6;
    if (!place('pool', 4, 2, 2, 2, mid, true)) place('pool', 2, 4, 2, 2, mid, true);
  }
  place('arm', 1, 1, 2, 2, (b) => -toBar(b), true);
  // Пианино спиной к задней или боковой стене, музыкант перед ним.
  for (const c of [L + 2, L + 3, L + 4, W - 2, W - 3]) {
    if (c + 1 >= W) continue;
    const i = (D - 1) * W + c;
    const s = { c, r: D - 3 };
    if (cells[i] !== CELL.FLOOR || cells[i + 1] !== CELL.FLOOR || busy[i] || busy[i + 1] || !open(s)) continue;
    cells[i] = cells[i + 1] = CELL.FIX;
    if (!planReachable(cells, W, D, door, [...p.seats, ...p.spots, s])) {
      cells[i] = cells[i + 1] = CELL.FLOOR;
      continue;
    }
    const k = add({ kind: 'piano', c0: c, r0: D - 1, c1: c + 1, r1: D - 1, face: 0 });
    p.spots.push({ ...s, sub: 'musician', fix: k });
    hold(s);
    break;
  }
  place('vip', 1, 1, 2, 3, (b) => far(b) + (b.c1 >= W - 3 || b.c0 <= 2 ? 3 : 0) + (b.r0 === 0 || b.r1 === D - 1 ? 2 : 0));
  for (let k = 0; k < S.tables; k++) if (!place('table', 1, 1, 2, 4, (b) => (b.r0 === 0 || b.r1 === D - 1 ? 2 : 0) + (b.c0 === 0 || b.c1 === W - 1 ? 1 : 0))) break;
  // Пианино не влезло — музыкант с гармонью на любом свободном пятачке у стойки.
  if (!p.spots.some((s) => s.sub === 'musician')) {
    let spot: Spot | null = null;
    let near = Infinity;
    for (let r = 0; r + 1 < D; r++) {
      for (let c = 0; c + 1 < W; c++) {
        const d = toBar({ c0: c, c1: c + 1, r0: r, r1: r + 1 });
        if (d < near && open({ c, r })) {
          near = d;
          spot = { c, r };
        }
      }
    }
    if (spot) {
      p.spots.push({ ...(spot as Spot), sub: 'musician', fix: -1 });
      hold(spot);
    }
  }
  if (p.seats.length < 8 || !planReachable(cells, W, D, door, [...p.seats, ...p.spots])) return null;
  return p;
}

/** Вещь у стены (POI furn): face — куда смотрит. */
interface BarPiece extends Box {
  kind: string;
  face: Side;
}

/**
 * Обставить готовый зал вдоль стен, никому не мешая: камин с креслами, диван, вешалка у двери, бочки у стойки, торшер и цветы. Высокое не ставят к
 * южной стене. faceOf — сторона плана на карте. Клетки мебели в плане становятся занятыми.
 */
function dress(p: BarPlan, h: number, faceOf: (s: Side) => Poi['face']): BarPiece[] {
  const { W, D, cells, door } = p;
  const S = TAVERN.site;
  const out: BarPiece[] = [];
  const busy = new Uint8Array(W * D);
  const hold = (c0: number, r0: number, c1: number, r1: number) => {
    for (let r = Math.max(0, r0); r <= Math.min(D - 1, r1); r++) for (let c = Math.max(0, c0); c <= Math.min(W - 1, c1); c++) busy[r * W + c] = 1;
  };
  const must = [...p.seats, ...p.spots];
  for (const s of must) hold(s.c, s.r, s.c + 1, s.r + 1);
  hold(door - 1, 0, door + 2, 2);
  const bar = p.fixtures.find((f) => f.kind === 'counter')!;
  // За стойкой и у её прохода — только персонал.
  hold(bar.c0 - 2, bar.r0 - 1, bar.c1 + 2, D - 1);
  const mid = (b: Box): Spot => ({ c: (b.c0 + b.c1) / 2, r: (b.r0 + b.r1) / 2 });
  const dist = (a: Box, b: Box) => Math.hypot(mid(a).c - mid(b).c, mid(a).r - mid(b).r);
  /** Вещь длиной n вдоль стены: лучшее по score место (null — не годится), откуда всё по-прежнему доступно. */
  const put = (kind: string, n: number, score: (b: Box, s: Side) => number | null, soft = false): BarPiece | null => {
    const opts: { b: BarPiece; v: number }[] = [];
    for (const s of [0, 1, 2, 3] as const) {
      const flat = s === 0 || s === 2;
      const [dc, dr] = sideStep(s);
      for (let u = 0; u + n <= (flat ? W : D); u++) {
        const t = s === 0 ? D - 1 : s === 2 ? 0 : s === 1 ? 0 : W - 1;
        const b: BarPiece = flat ? { kind, face: s, c0: u, r0: t, c1: u + n - 1, r1: t } : { kind, face: s, c0: t, r0: u, c1: t, r1: u + n - 1 };
        let ok = true;
        for (let r = b.r0; r <= b.r1; r++) for (let c = b.c0; c <= b.c1; c++) {
          if (cells[r * W + c] !== CELL.FLOOR || busy[r * W + c] || cells[(r + dr) * W + c + dc] === CELL.FIX) ok = false;
        }
        const v = ok ? score(b, s) : null;
        if (v !== null) opts.push({ b, v: v + rnd(h, out.length * 911 + s * 97 + u) });
      }
    }
    opts.sort((a, b) => b.v - a.v);
    for (const { b } of opts.slice(0, 12)) {
      if (!soft) {
        const was = cells.slice();
        for (let r = b.r0; r <= b.r1; r++) for (let c = b.c0; c <= b.c1; c++) cells[r * W + c] = CELL.FIX;
        if (!planReachable(cells, W, D, door, must)) {
          cells.set(was);
          continue;
        }
      }
      hold(b.c0, b.r0, b.c1, b.r1);
      out.push(b);
      return b;
    }
    return null;
  };
  /** Высокое — не к южной стене; у северной оно видно лицом. */
  const tall = (s: Side): number | null => (faceOf(s) === 'N' ? null : faceOf(s) === 'S' ? 5 : 0);
  const near = (b: Box, to: Box | undefined | null, max: number): number | null => (to && dist(b, to) <= max ? -dist(b, to) : null);
  const gate: Box = { c0: door, r0: 0, c1: door + 1, r1: 0 };
  // Камин — подальше от стойки и двери, не между окнами на улицу.
  const fire = put('fireplace', 3, (b, s) => (s === 2 || tall(s) === null ? null : tall(s)! + Math.min(8, dist(b, bar)) * 0.5 + Math.min(6, dist(b, gate)) * 0.3));
  for (let k = 0; k < 2; k++) put('armchair', 1, (b, s) => (s === fire?.face ? near(b, fire, S.near.fire) : null));
  put('coats', 2, (b, s) => (tall(s) === null ? null : tall(s)! * 0.2 - dist(b, gate)), true);
  const pool = p.fixtures.find((f) => f.kind === 'pool');
  const vip = p.fixtures.find((f) => f.kind === 'vip');
  const sofa = put('sofa', 3, (b) => near(b, pool ?? vip, S.near.sofa));
  put('kegs', 2, (b, s) => (tall(s) === null ? null : -dist(b, bar)));
  put('lamp', 1, (b) => near(b, vip ?? sofa, S.near.fire + 1));
  for (let k = 0; k < 3; k++) put('plant', 1, (b) => ((b.c0 === 0 || b.c0 === W - 1) && (b.r0 === 0 || b.r0 === D - 1) ? 4 : 0) + Math.min(9, ...out.filter((q) => q.kind === 'plant').map((q) => dist(b, q))) * 0.4);
  return out;
}

/** Отразить план по ширине: стойка справа. */
function mirror(p: BarPlan): BarPlan {
  const { W, D } = p;
  const cells = new Uint8Array(W * D);
  for (let r = 0; r < D; r++) for (let c = 0; c < W; c++) cells[r * W + (W - 1 - c)] = p.cells[r * W + c];
  const spot = (s: BarPlace): BarPlace => ({ ...s, c: W - 2 - s.c });
  return { W, D, door: W - 2 - p.door, cells, fixtures: p.fixtures.map((f) => ({ ...f, c0: W - 1 - f.c1, c1: W - 1 - f.c0 })), seats: p.seats.map(spot), spots: p.spots.map(spot) };
}

/** Лучший зал W × D: стойка слева или справа, дверь в одном из столбцов doors — где больше мест. */
export function planBar(W: number, D: number, doors: readonly number[], h: number): BarPlan | null {
  let best: BarPlan | null = null;
  let bestV = -Infinity;
  for (const flip of rnd(h, 1) < 0.5 ? [false, true] : [true, false]) {
    for (const d of doors) {
      const q = layout(W, D, flip ? W - 2 - d : d, h);
      if (!q) continue;
      const kinds = new Set(q.fixtures.map((f) => f.kind));
      const v = q.seats.length + (kinds.has('cards') ? 4 : 0) + (kinds.has('arm') ? 4 : 0) + (kinds.has('piano') ? 4 : 0) + (kinds.has('vip') ? 3 : 0) + (q.spots.some((s) => s.sub === 'bouncer') ? 2 : 0);
      if (v <= bestV) continue;
      bestV = v;
      best = flip ? mirror(q) : q;
    }
  }
  return best;
}

interface Site {
  list: FacadeBuilding[];
  fr: Frontage;
  ua: number;
  ub: number;
  fIn: number;
  back: number;
}

/**
 * Бар в рядах домов (после их постройки, чтобы раскладка города не сдвинулась ни на тайл): два-три соседних жилых дома
 * одной стороны улицы становятся одним залом. Тайлы, зона и точки интереса меняются в o.later — до того дома обычные.
 */
export function buildTavern(g: GenGrid, houses: readonly FacadeBuilding[], o: FacadeOptions): boolean {
  if (!o.later || o.seed === undefined) return false;
  const S = TAVERN.site;
  const pc = o.plazaCenter;
  const sites: { s: Site; v: number }[] = [];
  const byStreet = new Map<Frontage, FacadeBuilding[]>();
  for (const b of houses) {
    if (b.use !== 'house') continue;
    const l = byStreet.get(b.fr);
    if (l) l.push(b);
    else byStreet.set(b.fr, [b]);
  }
  for (const [fr, row] of byStreet) {
    row.sort((a, b) => a.ua - b.ua);
    for (let i = 0; i < row.length; i++) {
      // Просторному дому соседи не нужны (depth зала — уже его глубина): бар занимает и один дом.
      for (let k = GENERATOR.homes === 'roomy' ? 0 : 1; k <= 2 && i + k < row.length && (k === 0 || row[i + k].ua === row[i + k - 1].ub + 1); k++) {
        const list = row.slice(i, i + k + 1);
        const fIn = fr.out < 0 ? Math.min(...list.map((b) => b.fIn)) : Math.max(...list.map((b) => b.fIn));
        const back = fr.out < 0 ? Math.max(...list.map((b) => b.back)) : Math.min(...list.map((b) => b.back));
        const s: Site = { list, fr, ua: list[0].ua, ub: list[k].ub, fIn, back };
        const W = s.ub - s.ua - 1;
        const D = (back - fIn) * fr.out - 1;
        if (W < S.width[0] || W > S.width[1] || D < S.depth[0] || D > S.depth[1]) continue;
        const r = list[0].rect;
        const q = list[k].rect;
        if (o.upperX !== undefined && Math.max(r.x + r.w, q.x + q.w) > o.upperX - 4 && Math.min(r.x, q.x) < o.upperX) continue;
        const mx = (r.x + q.x + q.w) / 2;
        const my = (r.y + q.y + q.h) / 2;
        const dist = o.district?.(Math.floor(mx), Math.floor(my)) ?? 'old';
        sites.push({ s, v: (pc ? Math.hypot(mx - pc.x, my - pc.y) : 0) + (S.district[dist] ?? 0) - Math.min(S.areaMax, W * D) * S.area });
      }
    }
  }
  // Из лучших по месту — где больше мест за столами, есть пианино и стойка у дальней (верхней по экрану) стены.
  sites.sort((a, b) => a.v - b.v);
  let best: { s: Site; plan: BarPlan; v: number } | null = null;
  for (const { s, v } of sites.slice(0, S.pick)) {
    const { fr } = s;
    const W = s.ub - s.ua - 1;
    const D = (s.back - s.fIn) * fr.out - 1;
    // Дверь — где фасад у самого зала (без ниши); весь фасад со ступенькой — посередине, сквозь толстую стену.
    const doors: number[] = [];
    for (let u = s.ua + 1; u <= s.ub - 2; u++) if (fr.front(u) === s.fIn && fr.front(u + 1) === s.fIn) doors.push(u - s.ua - 1);
    if (!doors.length) doors.push((W >> 1) - 1);
    const step = Math.max(1, Math.ceil(doors.length / S.doors));
    const plan = planBar(W, D, doors.filter((_, k) => k % step === 0), hash2(o.seed, s.ua, s.fIn));
    if (!plan) continue;
    const q = v - plan.seats.length * S.seat - (plan.fixtures.some((f) => f.kind === 'piano') ? S.piano : 0) - (S.face[s.list[0].face] ?? 0);
    if (!best || q < best.v) best = { s, plan, v: q };
  }
  if (!best) return false;
  const { s, plan } = best;
  o.later.push(() => stamp(g, s, plan, o));
  return true;
}

function stamp(g: GenGrid, s: Site, plan: BarPlan, o: FacadeOptions): void {
  const { fr, list } = s;
  const at = (u: number, v: number) => (fr.horizontal ? { x: u, y: v } : { x: v, y: u });
  const cell = (c: number, r: number) => at(s.ua + 1 + c, s.fIn + fr.out * (1 + r));
  const rectOf = (b: Box): Rect => {
    const p = cell(b.c0, b.r0);
    const q = cell(b.c1, b.r1);
    return { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(q.x - p.x) + 1, h: Math.abs(q.y - p.y) + 1 };
  };
  const faceOf = (sd: Side): Poi['face'] => {
    const [dc, dr] = sideStep(sd);
    const p = cell(0, 0);
    const q = cell(dc, dr);
    return q.x > p.x ? 'E' : q.x < p.x ? 'W' : q.y > p.y ? 'S' : 'N';
  };
  const pieces = GENERATOR.homes === 'roomy' ? dress(plan, hash2(o.seed!, s.ua, s.fIn), faceOf) : [];
  const zone = o.addZone('shop' as ZoneKind, TAVERN.name);
  // Сносим всё между крайними стенами: старые двери, перегородки и стену между домами.
  for (const b of list) {
    for (let u = b.ua; u <= b.ub; u++) {
      for (let v = fr.front(u)!; v !== b.back + fr.out; v += fr.out) {
        const p = at(u, v);
        g.set(p.x, p.y, T.WALL, true);
        // Что глубже зала — глухая застройка позади бара, под своей крышей.
        if ((v - s.back) * fr.out <= 0) g.zones[p.y * g.w + p.x] = zone;
      }
    }
  }
  for (let r = 0; r < plan.D; r++) {
    for (let c = 0; c < plan.W; c++) {
      const p = cell(c, r);
      g.set(p.x, p.y, plan.cells[r * plan.W + c] === CELL.FIX ? T.BARRIER : T.INTERIOR, true);
    }
  }
  for (const c of [plan.door, plan.door + 1]) {
    const u = s.ua + 1 + c;
    const f = fr.front(u)!;
    const st = at(u, f - fr.out);
    for (let v = f; v !== s.fIn; v += fr.out) {
      const q = at(u, v);
      g.set(q.x, q.y, T.STREET, true);
      g.zones[q.y * g.w + q.x] = g.zones[st.y * g.w + st.x];
    }
    const p = at(u, s.fIn);
    g.set(p.x, p.y, T.DOOR, true);
  }
  // Жильё этих домов и их фасады — долой: на их месте один бар.
  const { pois } = o;
  const ids = new Set(list.map((b) => b.id));
  const inHouse = (p: Poi) => list.some((b) => p.x >= b.interior.x && p.y >= b.interior.y && p.x < b.interior.x + b.interior.w && p.y < b.interior.y + b.interior.h);
  for (let i = pois.length - 1; i >= 0; i--) {
    const p = pois[i];
    if ((p.type === 'facade' && ids.has(p.id!)) || ((p.type === 'home' || p.type === 'room') && inHouse(p))) pois.splice(i, 1);
  }
  const id = list[0].id;
  const face = list[0].face;
  // Дом бара — от улицы до задней стены зала: за домом помельче уже чужая застройка.
  let front = s.fIn;
  for (let u = s.ua; u <= s.ub; u++) front = fr.out < 0 ? Math.max(front, fr.front(u)!) : Math.min(front, fr.front(u)!);
  const p0 = at(s.ua, front);
  const p1 = at(s.ub, s.back);
  const x0 = Math.min(p0.x, p1.x);
  const y0 = Math.min(p0.y, p1.y);
  const x1 = Math.max(p0.x, p1.x) + 1;
  const y1 = Math.max(p0.y, p1.y) + 1;
  pois.push({ type: 'facade', x: x0, y: y0, w: x1 - x0, h: y1 - y0, id, face, use: 'cafe', sub: 'bar' });
  const hall = rectOf({ c0: 0, r0: 0, c1: plan.W - 1, r1: plan.D - 1 });
  pois.push({ type: 'room', ...hall, sub: 'bar', id });
  pois.push({ type: 'bar', ...hall, id, face });
  plan.fixtures.forEach((f, k) => pois.push({ type: 'bar_fixture', ...rectOf(f), sub: f.kind, face: faceOf(f.face), id: k }));
  const anchor = (q: Spot) => {
    const r = rectOf({ c0: q.c, r0: q.r, c1: q.c + 1, r1: q.r + 1 });
    return { x: r.x, y: r.y };
  };
  for (const q of plan.seats) pois.push({ type: 'bar_seat', ...anchor(q), sub: q.sub, id: q.fix });
  for (const q of plan.spots) pois.push({ type: 'bar_spot', ...anchor(q), sub: q.sub, id: q.fix });
  pois.push({ type: 'bar_spot', ...anchor({ c: plan.door, r: 0 }), sub: 'door', id: -1 });
  // Порог — перед дверью на улице (у фасада со ступенькой — за нишей).
  const step = (s.fIn - fr.front(s.ua + 1 + plan.door)!) * fr.out;
  pois.push({ type: 'bar_spot', ...anchor({ c: plan.door, r: -4 - step }), sub: 'outside', id: -1 });
  // Лампы: над стойкой, над каждым столом и у входа; вывеска светит на улицу.
  for (const f of plan.fixtures) if (f.kind !== 'shelf' && f.kind !== 'piano') pois.push({ type: 'bar_lamp', ...rectOf(f), sub: f.kind, id });
  const sign = cell(plan.door, -3 - step);
  pois.push({ type: 'bar_sign', x: sign.x, y: sign.y, id });
  for (const f of pieces) pois.push({ type: 'furn', ...rectOf(f), sub: f.kind, face: faceOf(f.face) });
}
