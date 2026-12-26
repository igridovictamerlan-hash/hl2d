/** Из чего складывается оцепление: линии (systems/cordon.ts) → предметы и ленты между ними. Описание — docs/cordon.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import type { CordonLine } from './cordon';
import { CORDON } from '../config/cordon';
import { hash2 } from '../core/rng';
import { T } from '../world/tiles';

/**
 * Предмет оцепления: tie — лента привязана к стене, фонарю или дереву (самого предмета нет), cone — конус, stand — стойка с лентой,
 * trestle — козлы, screen — ширма у тела, lamp — прожектор на треноге, case — кейс следователя.
 */
export type PieceKind = 'tie' | 'cone' | 'stand' | 'trestle' | 'screen' | 'lamp' | 'case';

/** Чего больше трёх в руках не унести: берут с тележки. */
export const HEAVY: ReadonlySet<PieceKind> = new Set(['trestle', 'screen', 'lamp']);

/**
 * want — место для него есть, самого ещё нет; up — стоит; down — опрокинули; gone — убрали. drop — стоит, но больше не нужен
 * (оцепление перестроили).
 */
export interface Piece {
  id: number;
  kind: PieceKind;
  x: number;
  y: number;
  /** Как стоит: 0 — лицом к нам, −1 / 1 — наискось (улица поперёк экрана: торцом козел не видно). */
  turn: -1 | 0 | 1;
  state: 'want' | 'up' | 'down' | 'gone';
  /** Когда сменилось состояние (часы закона) — раскладывается и падает на глазах. */
  at: number;
  /** Куда упал, рад. */
  fell: number;
  by: Character | null;
  drop: boolean;
  /** Проход, к которому относится (номер ряда линии); −1 — само место (ширма, свет, кейс). */
  row: number;
  /** Внутрь оцепления: откуда его ставят. */
  nx: number;
  ny: number;
}

/** Лента между двумя опорами. run — тянут (by держит конец), roll — сматывают, torn — порвали. */
export interface Span {
  a: Piece;
  b: Piece;
  state: 'want' | 'run' | 'up' | 'roll' | 'torn' | 'gone';
  at: number;
  by: Character | null;
  /** Какой конец закреплён, пока тянут или сматывают. */
  from: Piece | null;
  drop: boolean;
  row: number;
}

export interface CordonParts {
  pieces: Piece[];
  spans: Span[];
}

type Place = Pick<AiContext, 'map' | 'nav'> & { street?: Pick<AiContext['street'], 'lamps'> | null };

let ids = 0;

export function piece(kind: PieceKind, x: number, y: number, row: number, nx = 0, ny = 1, turn: Piece['turn'] = 0): Piece {
  return { id: ++ids, kind, x, y, turn, state: 'want', at: -1e9, fell: 0, by: null, drop: false, row, nx, ny };
}

const span = (a: Piece, b: Piece): Span => ({ a, b, state: 'want', at: -1e9, by: null, from: null, drop: false, row: a.row });

/** Стоит ли опора (привязь — всегда: стена на месте). */
export const standing = (p: Piece): boolean => p.kind === 'tie' || p.state === 'up';

/** Дрожь руки: ставят не по линейке, но одно и то же место — всегда одинаково. */
const shake = (x: number, y: number, k: number): number => (hash2(Math.round(x) + k * 131, Math.round(y)) % 1000) / 500 - 1;

/**
 * Разложить линии по предметам. Ряд (row) — один проход: у широкого — ровно один просвет для своих, в самой длинной его стороне.
 * inside — точка внутри оцепления (ставят изнутри). heavy — сколько козел можно (нет тележки — 0: вместо них стойки).
 */
export function layParts(ctx: Place, lines: readonly CordonLine[], inside: Vec2, heavy: number): CordonParts {
  const L = CORDON.layout;
  const out: CordonParts = { pieces: [], spans: [] };
  const { map, nav } = ctx;
  const ts = map.tileSize;
  const solid = (x: number, y: number): boolean => {
    const tx = Math.floor(x / ts);
    const ty = Math.floor(y / ts);
    return map.isSolid(tx, ty) || map.tileAt(tx, ty) === T.DOOR;
  };
  const len = (l: CordonLine): number => Math.hypot(l.pts[1].x - l.pts[0].x, l.pts[1].y - l.pts[0].y);
  const ends = lines.flatMap((l) => [l.pts[0], l.pts[1]]);
  /** Стойка на углу — одна на две линии. */
  const corners = new Map<string, Piece>();
  // Козлы — сперва к проходам, потом по улицам от стены до стены: их везут, на всё не хватит.
  let left = heavy;
  const longest = new Map<number, CordonLine>();
  for (const l of lines) if (l.barrier && (!longest.has(l.row) || len(l) > len(longest.get(l.row)!))) longest.set(l.row, l);
  const order = [...lines].sort((p, q) => len(q) - len(p));
  for (const l of order) {
    const [a, b] = l.pts;
    const size = len(l);
    if (size < 1) continue;
    const ux = (b.x - a.x) / size;
    const uy = (b.y - a.y) / size;
    const flat = Math.abs(ux) > Math.abs(uy);
    const side = flat ? Math.sign(inside.y - a.y) || 1 : Math.sign(inside.x - a.x) || 1;
    const nx = flat ? 0 : side;
    const ny = flat ? side : 0;
    const at = (t: number): Vec2 => ({ x: a.x + ux * t, y: a.y + uy * t });
    const put = (kind: PieceKind, t: number, off = 0, turn: Piece['turn'] = 0): Piece => {
      const p = at(t);
      const j = L.jitter;
      const q = piece(kind, p.x - nx * off + shake(p.x, p.y, 1) * j * (flat ? 1 : 0.6), p.y - ny * off + shake(p.x, p.y, 2) * j * (flat ? 0.6 : 1), l.row, nx, ny, turn);
      out.pieces.push(q);
      return q;
    };
    /** Конец линии: стена — привязь, угол открытого места — общая стойка. */
    const end = (e: Vec2, dir: 1 | -1, t: number): Piece => {
      const lamp = ctx.street?.lamps.find((k) => Math.hypot(k.x - e.x, k.y - e.y) < L.tie);
      if (lamp) {
        const q = piece('tie', lamp.x, lamp.y, l.row, nx, ny);
        out.pieces.push(q);
        return q;
      }
      if (solid(e.x + ux * dir * 4, e.y + uy * dir * 4)) {
        const q = piece('tie', e.x - ux * dir, e.y - uy * dir, l.row, nx, ny);
        out.pieces.push(q);
        return q;
      }
      if (ends.filter((o) => o.x === e.x && o.y === e.y).length > 1) {
        const key = `${e.x},${e.y}`;
        const old = corners.get(key);
        if (old) return old;
        const q = piece('stand', e.x, e.y, l.row, nx, ny);
        corners.set(key, q);
        out.pieces.push(q);
        return q;
      }
      return put('stand', t);
    };
    const pa = end(a, -1, Math.min(L.wall, size / 4));
    const pb = end(b, 1, size - Math.min(L.wall, size / 4));
    /** Опоры и лента между ними по порядку вдоль линии. */
    const string = (row: Piece[]): void => {
      for (let k = 0; k + 1 < row.length; k++) out.spans.push(span(row[k], row[k + 1]));
    };
    const street = l.barrier && pa.kind === 'tie' && pb.kind === 'tie';
    const half = flat ? L.half : L.halfDiag;
    const turn = (k: number): Piece['turn'] => (flat ? 0 : k % 2 ? 1 : -1);
    if (!l.barrier || longest.get(l.row) !== l || size < L.gateFrom) {
      // Без прохода: переулок — лента, длинная сторона — со стойками (улица — с козлами, пока есть).
      const step = street ? L.trestle : L.stand;
      const n = size > step * 1.5 ? Math.round(size / step) - 1 : 0;
      const mid: Piece[] = [];
      for (let k = 0; k < n; k++) {
        const heavyOne = street && left > 0;
        if (heavyOne) left--;
        mid.push(put(heavyOne ? 'trestle' : 'stand', (size * (k + 1)) / (n + 1), 0, heavyOne ? turn(k) : 0));
      }
      string([pa, ...mid, pb]);
      continue;
    }
    // Просвет — посередине или там, где свободнее всего (не напротив стены и не у самого края).
    const g = L.gate / 2;
    let best = size / 2;
    let bs = -Infinity;
    for (const f of [0.5, 0.4, 0.6, 0.3, 0.7]) {
      const t = size * f;
      if (t - g < half * 2 + 10 || size - t - g < half * 2 + 10) continue;
      let clear = 0;
      for (const o of [14, 28, 42, 56]) for (const s of [-1, 1]) if (!solid(a.x + ux * t + nx * o * s, a.y + uy * t + ny * o * s)) clear++;
      if (clear > bs) {
        bs = clear;
        best = t;
      }
    }
    for (const [from, to, near, wall] of [[0, best - g, pa, 1], [best + g, size, pb, -1]] as const) {
      // От прохода к стене: козлы у самого прохода, дальше через шаг; у стены тесно — не ставим.
      const row: Piece[] = [];
      const room = to - from;
      for (let d = half + 2, k = 0; d < room - half - 6; d += street ? L.trestle : L.stand, k++) {
        const heavyOne = left > 0 && (street || k === 0);
        if (heavyOne) left--;
        row.push(put(heavyOne ? 'trestle' : 'stand', wall > 0 ? to - d : from + d, 0, heavyOne ? turn(k + (wall > 0 ? 0 : 1)) : 0));
      }
      string(wall > 0 ? [near, ...row.reverse()] : [...row, near]);
      put('cone', wall > 0 ? to : from, L.cones);
    }
  }
  // Предмет попал в стену, на другой предмет или туда, куда не подойти, — чуть сдвинуть или не ставить.
  for (const p of out.pieces) {
    if (p.kind === 'tie') continue;
    const bad = (x: number, y: number): boolean => solid(x, y) || nav.nearestWalkable(x, y, 2) < 0 || out.pieces.some((o) => o !== p && o.kind !== 'tie' && Math.hypot(o.x - x, o.y - y) < (p.kind === 'cone' || o.kind === 'cone' ? 8 : 12));
    if (!bad(p.x, p.y)) continue;
    for (const [dx, dy] of [[0, 0], [8, 0], [-8, 0], [0, 8], [0, -8], [14, 0], [-14, 0], [0, 14], [0, -14]] as const) {
      if (bad(p.x + dx, p.y + dy)) continue;
      p.x += dx;
      p.y += dy;
      break;
    }
  }
  return out;
}

/** Ширмы у тела и прожектор: рядом с телом, где есть место и видно тело. */
export function layScene(ctx: Place, body: Vec2, dark: boolean, screens: boolean): Piece[] {
  const S = CORDON.scene;
  const { map, nav } = ctx;
  const ts = map.tileSize;
  const free = (x: number, y: number, w: number): boolean => {
    for (const d of [-w, 0, w]) if (map.isSolid(Math.floor((x + d) / ts), Math.floor(y / ts)) || map.tileAt(Math.floor((x + d) / ts), Math.floor(y / ts)) === T.DOOR) return false;
    return nav.nearestWalkable(x, y, 1) >= 0;
  };
  const out: Piece[] = [];
  if (screens) {
    for (const q of S.screens) {
      if (out.length >= S.maxScreens) break;
      if (free(body.x + q.x, body.y + q.y, 12)) out.push(piece('screen', body.x + q.x, body.y + q.y, -1, -q.side, q.side ? 0 : 1, q.side as Piece['turn']));
    }
  }
  if (dark) {
    for (let k = 0; k < 10; k++) {
      // Снизу и сбоку: свет падает на тело, а сам прожектор его не заслоняет.
      const a = Math.PI * (0.08 + 0.12 * k);
      const r = k % 2 ? S.lamp[1] : S.lamp[0];
      const x = body.x + Math.cos(a) * r;
      const y = body.y + Math.sin(a) * r;
      if (!free(x, y, 6) || out.some((o) => Math.hypot(o.x - x, o.y - y) < 16)) continue;
      out.push(piece('lamp', x, y, -1, 0, -1));
      break;
    }
  }
  return out;
}

/**
 * Перестроить: границу сдвинули (рядом ещё одно тело, соседнюю зону сняли). Что уже стоит и годится — остаётся на месте, лишнее —
 * к уборке (drop), недостающее — поставить.
 */
export function relayParts(old: CordonParts, next: CordonParts): CordonParts {
  const used = new Set<Piece>();
  const swap = new Map<Piece, Piece>();
  for (const p of next.pieces) {
    let best: Piece | null = null;
    let bd = p.kind === 'tie' ? 6 : 16;
    for (const o of old.pieces) {
      if (o.kind !== p.kind || used.has(o) || o.state === 'gone') continue;
      const d = Math.hypot(o.x - p.x, o.y - p.y);
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    if (!best) continue;
    used.add(best);
    best.row = p.row;
    best.nx = p.nx;
    best.ny = p.ny;
    best.drop = false;
    // Ещё не стоит — на новое место.
    if (best.state === 'want') {
      best.x = p.x;
      best.y = p.y;
      best.turn = p.turn;
    }
    swap.set(p, best);
  }
  const pieces = next.pieces.map((p) => swap.get(p) ?? p);
  const spans: Span[] = next.spans.map((s) => {
    const a = swap.get(s.a) ?? s.a;
    const b = swap.get(s.b) ?? s.b;
    const same = old.spans.find((o) => (o.a === a && o.b === b) || (o.a === b && o.b === a));
    if (same) {
      same.row = s.row;
      same.drop = false;
      return same;
    }
    return { ...s, a, b };
  });
  for (const s of old.spans) {
    if (spans.includes(s) || s.state === 'want' || s.state === 'gone') continue;
    s.drop = true;
    spans.push(s);
  }
  for (const p of old.pieces) {
    if (pieces.includes(p) || p.state === 'want' || p.state === 'gone') continue;
    p.drop = true;
    pieces.push(p);
  }
  // Лента, чьей опоры не осталось, держится за прежнюю, пока её не снимут.
  for (const s of spans) for (const p of [s.a, s.b]) if (!pieces.includes(p)) pieces.push(p);
  return { pieces, spans };
}
