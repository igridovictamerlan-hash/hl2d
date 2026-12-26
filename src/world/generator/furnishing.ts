/** Описание — docs/generator.md («Мебель»). */
import { FURN, FURNISH_RECIPES, FURNISHING, type FurnStep } from '../../config/homeFurniture';
import type { Rect } from '../../core/math';
import { hash2, Rng } from '../../core/rng';
import type { District, Poi } from '../GameMap';
import { SOLID, T } from '../tiles';

/** Сторона комнаты: 0 — северная стена, 1 — восточная, 2 — южная, 3 — западная. */
type Side = 0 | 1 | 2 | 3;
const FACE = ['S', 'W', 'N', 'E'] as const;
const SIDES: readonly Side[] = [0, 1, 2, 3];

/** Вещь в клетках комнаты; side — стена за спиной (у стула — откуда он смотрит на стол). */
interface Piece extends Rect {
  kind: string;
  side: Side;
}

/** Клетка: пол, занято твёрдым, проход у двери (твёрдое нельзя), мягкое (стул, вешалка — ходить можно, ставить нельзя). */
const FREE = 0;
const FULL = 1;
const LANE = 2;
const SOFT = 3;

/**
 * Комната во время расстановки. Правило одно на всё: после каждой вещи от двери пешкой (2 × 2 клетки) доходят до всех
 * других дверей, до каждой свободной клетки и до лица каждой вещи — иначе вещь не ставится.
 */
class RoomGrid {
  readonly w: number;
  readonly h: number;
  cell: Uint8Array;
  pieces: Piece[] = [];
  rugs: Rect[] = [];
  /** Якоря у дверей и проёмов: первый — откуда считаем проход. */
  private readonly doors: number[] = [];
  private readonly seen: Uint8Array;
  private readonly queue: Int32Array;
  readonly ok: boolean;

  constructor(tiles: Uint8Array, W: number, readonly r: Rect, readonly rng: Rng) {
    this.w = r.w;
    this.h = r.h;
    this.cell = new Uint8Array(r.w * r.h);
    this.seen = new Uint8Array(r.w * r.h);
    this.queue = new Int32Array(r.w * r.h);
    const solid = (x: number, y: number) => SOLID[tiles[y * W + x]] === 1;
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) if (solid(r.x + x, r.y + y)) this.cell[y * r.w + x] = FULL;
    const L = FURNISHING.lane;
    for (const s of SIDES) {
      const n = s === 0 || s === 2 ? r.w : r.h;
      let run = 0;
      for (let k = 0; k <= n; k++) {
        const [ox, oy] = s === 0 ? [r.x + k, r.y - 1] : s === 2 ? [r.x + k, r.y + r.h] : s === 3 ? [r.x - 1, r.y + k] : [r.x + r.w, r.y + k];
        if (k < n && !solid(ox, oy)) {
          run++;
          for (let d = 0; d < L; d++) {
            const [cx, cy] = this.at(s, k, d);
            if (cx >= 0 && cy >= 0 && cx < r.w && cy < r.h && this.cell[cy * r.w + cx] === FREE) this.cell[cy * r.w + cx] = LANE;
          }
          continue;
        }
        if (run >= 2) {
          const [ax, ay] = this.at(s, k - run, 0);
          const [bx, by] = this.at(s, k - run + 1, 1);
          this.doors.push(Math.min(ay, by) * r.w + Math.min(ax, bx));
        }
        run = 0;
      }
    }
    this.ok = this.doors.length > 0 && this.passable();
  }

  /** Клетка у стены s: k — вдоль, d — от стены. */
  at(s: Side, k: number, d: number): [number, number] {
    return s === 0 ? [k, d] : s === 2 ? [k, this.h - 1 - d] : s === 3 ? [d, k] : [this.w - 1 - d, k];
  }

  /** Прямоугольник a × d клеток у стены s со смещением o вдоль неё; off — отступ от стены. */
  rect(s: Side, o: number, a: number, d: number, off = 0): Rect {
    if (s === 0) return { x: o, y: off, w: a, h: d };
    if (s === 2) return { x: o, y: this.h - off - d, w: a, h: d };
    if (s === 3) return { x: off, y: o, w: d, h: a };
    return { x: this.w - off - d, y: o, w: d, h: a };
  }

  span(s: Side): number {
    return s === 0 || s === 2 ? this.w : this.h;
  }

  isFree(q: Rect): boolean {
    if (q.x < 0 || q.y < 0 || q.x + q.w > this.w || q.y + q.h > this.h) return false;
    for (let y = q.y; y < q.y + q.h; y++) for (let x = q.x; x < q.x + q.w; x++) if (this.cell[y * this.w + x] !== FREE) return false;
    return true;
  }

  /** Проход: от первой двери якорем 2 × 2 — до других дверей, каждой проходимой клетки и лица каждой вещи. */
  passable(): boolean {
    const { w, h, cell, seen, queue } = this;
    seen.fill(0);
    const open = (a: number) => cell[a] !== FULL && cell[a + 1] !== FULL && cell[a + w] !== FULL && cell[a + w + 1] !== FULL;
    let head = 0;
    let tail = 0;
    const push = (a: number) => {
      if (!seen[a] && open(a)) {
        seen[a] = 1;
        queue[tail++] = a;
      }
    };
    push(this.doors[0]);
    while (head < tail) {
      const a = queue[head++];
      const x = a % w;
      const y = (a - x) / w;
      if (x > 0) push(a - 1);
      if (x < w - 2) push(a + 1);
      if (y > 0) push(a - w);
      if (y < h - 2) push(a + w);
    }
    for (const d of this.doors) if (!seen[d]) return false;
    const reach = (x: number, y: number) =>
      x >= 0 && y >= 0 && x < w && y < h && cell[y * w + x] !== FULL &&
      ((x > 0 && y > 0 && seen[(y - 1) * w + x - 1] === 1) || (y > 0 && x < w - 1 && seen[(y - 1) * w + x] === 1) || (x > 0 && y < h - 1 && seen[y * w + x - 1] === 1) || (x < w - 1 && y < h - 1 && seen[y * w + x] === 1));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (cell[y * w + x] !== FULL && !reach(x, y)) return false;
    for (const p of this.pieces) {
      if (FURN[p.kind]?.soft) continue;
      // Лицо вещи (у кровати и стола — любая сторона) — куда можно встать.
      let hit = false;
      const around = p.kind.startsWith('bed') || p.kind.startsWith('table') || p.kind === 'cardtable' || p.kind === 'coffee';
      for (const s of SIDES) {
        if (!around && s !== ((p.side + 2) & 3)) continue;
        const n = s === 0 || s === 2 ? p.w : p.h;
        for (let k = 0; k < n && !hit; k++) {
          if (s === 0) hit = reach(p.x + k, p.y - 1);
          else if (s === 2) hit = reach(p.x + k, p.y + p.h);
          else if (s === 3) hit = reach(p.x - 1, p.y + k);
          else hit = reach(p.x + p.w, p.y + k);
        }
        if (hit) break;
      }
      if (!hit) return false;
    }
    return true;
  }

  paint(q: Rect, v: number): void {
    for (let y = q.y; y < q.y + q.h; y++) for (let x = q.x; x < q.x + q.w; x++) this.cell[y * this.w + x] = v;
  }

  /** Стоит ли к месту q вплотную другая вещь (стены не в счёт). */
  private touches(q: Rect): boolean {
    const full = (x: number, y: number) => x >= 0 && y >= 0 && x < this.w && y < this.h && this.cell[y * this.w + x] === FULL;
    for (let x = q.x; x < q.x + q.w; x++) if (full(x, q.y - 1) || full(x, q.y + q.h)) return true;
    for (let y = q.y; y < q.y + q.h; y++) if (full(q.x - 1, y) || full(q.x + q.w, y)) return true;
    return false;
  }

  /** Поставить группу вещей разом; не вышло — всё как было. */
  put(list: readonly Piece[]): boolean {
    const was = this.cell.slice();
    const n = this.pieces.length;
    let solid = false;
    for (const p of list) {
      if (!this.isFree(p)) {
        this.cell = was;
        this.pieces.length = n;
        return false;
      }
      const soft = FURN[p.kind].soft === true;
      this.paint(p, soft ? SOFT : FULL);
      this.pieces.push(p);
      if (!soft) solid = true;
    }
    if (!solid || this.passable()) return true;
    this.cell = was;
    this.pieces.length = n;
    return false;
  }

  /** Места вдоль стен под полосу a × d клеток, лучшие первыми. */
  wallSpots(a: number, d: number, opt: { tall?: boolean; corner?: number; only?: readonly Side[] } = {}): { side: Side; o: number; q: Rect }[] {
    const out: { side: Side; o: number; q: Rect; v: number }[] = [];
    for (const side of opt.only ?? SIDES) {
      if (opt.tall && side === 2) continue;
      const n = this.span(side) - a;
      for (let o = 0; o <= n; o++) {
        const q = this.rect(side, o, a, d);
        if (!this.isFree(q)) continue;
        // Угол и соседство с другой мебелью — лучше: середина стены остаётся большим вещам.
        const edge = o === 0 || o === n || this.taken(side, o - 1) || this.taken(side, o + a);
        out.push({ side, o, q, v: FURNISHING.side[side] - (edge ? (opt.corner ?? 1) * FURNISHING.corner : 0) + this.rng.next() * FURNISHING.noise });
      }
    }
    return out.sort((p, q) => p.v - q.v);
  }

  private taken(side: Side, k: number): boolean {
    if (k < 0 || k >= this.span(side)) return true;
    const [x, y] = this.at(side, k, 0);
    return this.cell[y * this.w + x] === FULL;
  }

  step(s: FurnStep): void {
    if (s.p !== undefined && !this.rng.chance(s.p)) return;
    const [lo, hi] = s.n ?? [1, 1];
    const n = this.rng.int(lo, hi);
    for (let k = 0; k < n; k++) {
      switch (s.do) {
        case 'run': this.run(s.kinds!, s.must ?? []); break;
        case 'need': for (const q of s.kinds!) if (!this.has(q)) q.split('|').some((kind) => this.wall(kind)); break;
        case 'dining': this.dining(s.kinds!, s.chairs ?? [2, 4]); break;
        case 'bed': this.bed(s.kinds!, s.stands ?? 0); break;
        case 'sofa': this.sofa(); break;
        case 'desk': this.desk(); break;
        case 'wall': this.wall(this.rng.pick(s.kinds!)); break;
        case 'fill': {
          // Сперва то, чего в комнате ещё нет; второй торшер не ставим вовсе.
          const fresh = s.kinds!.filter((k) => !this.has(k));
          const kinds = fresh.length ? fresh : s.kinds!.filter((k) => !FURNISHING.once.includes(k));
          if (kinds.length) this.wall(this.rng.pick(kinds), 2);
          break;
        }
        case 'rug': this.rug(); break;
      }
    }
  }

  /** Стоит ли уже вещь («tub|shower» — любая из них). */
  has(kinds: string): boolean {
    return this.pieces.some((p) => kinds.split('|').includes(p.kind));
  }

  /** Вещь у стены — первое место, где она никому не мешает. */
  wall(kind: string, corner = 1): Piece | null {
    const def = FURN[kind];
    const [a, d] = def.size;
    for (const { side, q } of this.wallSpots(a, d, { tall: def.tall, corner }).slice(0, 10)) {
      const p: Piece = { kind, ...q, side };
      if (this.put([p])) return p;
    }
    return null;
  }

  /** Кухонный гарнитур подряд; не помещается — без шкафчиков, но must — обязательно. */
  private run(kinds: readonly string[], must: readonly string[]): void {
    const list = [...kinds];
    for (;;) {
      const L = list.reduce((n, k) => n + FURN[k].size[0], 0);
      for (const { side, o } of this.wallSpots(L, 1, { corner: 2 }).slice(0, 8)) {
        const order = this.rng.chance(0.5) ? list : [...list].reverse();
        let k = o;
        if (this.put(order.map((kind) => ({ kind, ...this.rect(side, (k += FURN[kind].size[0]) - FURN[kind].size[0], FURN[kind].size[0], 1), side })))) return;
      }
      // Лишнее — по одному: сперва шкафчики, потом холодильник.
      const drop = ['unit', 'fridge', 'stove', 'sinkunit'].find((q) => list.filter((k) => k === q).length > (must.includes(q) ? 1 : 0));
      if (!drop) return;
      list.splice(list.lastIndexOf(drop), 1);
    }
  }

  /** Стулья у стола t: по сторонам, где можно подойти; want — сколько. */
  private chairs(t: Piece, want: number): Piece[] {
    const spots: Piece[] = [];
    const add = (x: number, y: number, side: Side) => {
      const q = { x, y, w: 1, h: 1 };
      if (this.isFree(q)) spots.push({ kind: 'chair', ...q, side });
    };
    // side стула — сторона, спиной к которой он стоит: от стола наружу.
    for (const k of this.rng.shuffle(Array.from({ length: t.w }, (_, i) => i))) {
      add(t.x + k, t.y - 1, 0);
      add(t.x + k, t.y + t.h, 2);
    }
    for (const k of this.rng.shuffle(Array.from({ length: t.h }, (_, i) => i))) {
      add(t.x - 1, t.y + k, 3);
      add(t.x + t.w, t.y + k, 1);
    }
    // Сперва по одному с каждой стороны, потом вторые места.
    const out: Piece[] = [];
    for (const round of [0, 1]) {
      const used = [0, 0, 0, 0];
      for (const c of spots) {
        if (out.length >= want || out.includes(c)) continue;
        if (used[c.side]++ > 0 && round === 0) continue;
        if (round === 1 && out.filter((q) => q.side === c.side).length >= 2) continue;
        out.push(c);
      }
    }
    return out;
  }

  /** Стол со стульями: посередине или одной стороной к стене. */
  private dining(kinds: readonly string[], chairs: readonly [number, number]): void {
    const want = this.rng.int(chairs[0], chairs[1]);
    for (const kind of kinds) {
      const [a, d] = FURN[kind].size;
      const spots: { q: Rect; v: number }[] = [];
      for (const [tw, th] of a === d ? [[a, d]] : [[a, d], [d, a]]) {
        for (let y = 0; y + th <= this.h; y++) {
          for (let x = 0; x + tw <= this.w; x++) {
            const q = { x, y, w: tw, h: th };
            if (!this.isFree(q)) continue;
            // Между столом и стеной — ноль клеток или две: в щель в одну клетку не пройти.
            const gaps = [x, y, this.w - x - tw, this.h - y - th];
            if (gaps.some((g) => g === 1)) continue;
            const off = Math.hypot(x + tw / 2 - this.w / 2, y + th / 2 - this.h / 2);
            spots.push({ q, v: off * 0.35 + gaps.filter((g) => g === 0).length * 0.5 + (this.touches(q) ? FURNISHING.touch : 0) + this.rng.next() });
          }
        }
      }
      spots.sort((p, q) => p.v - q.v);
      for (const { q } of spots.slice(0, 14)) {
        const t: Piece = { kind, ...q, side: 0 };
        this.paint(q, FULL);
        const seats = this.chairs(t, want);
        this.paint(q, FREE);
        if (seats.length < Math.min(2, chairs[0])) continue;
        if (!this.put([t, ...seats])) continue;
        // Иначе как вплотную к журнальному столику не встал — столик лишний.
        this.pieces = this.pieces.filter((p) => {
          const near = p.kind === 'coffee' && p.x <= q.x + q.w && p.x + p.w >= q.x && p.y <= q.y + q.h && p.y + p.h >= q.y;
          if (near) this.paint(p, FREE);
          return !near;
        });
        return;
      }
    }
  }

  /** Кровать изголовьем к стене и тумбочки рядом. */
  private bed(kinds: readonly string[], stands: number): void {
    for (const kind of kinds) {
      const [a, d] = FURN[kind].size;
      for (const { side, o, q } of this.wallSpots(a, d, { corner: stands > 1 ? -0.5 : 1 }).slice(0, 12)) {
        const bed: Piece = { kind, ...q, side };
        const tables: Piece[] = [];
        for (const k of this.rng.shuffle([o - 1, o + a])) {
          if (tables.length >= stands || k < 0 || k >= this.span(side)) continue;
          const t = this.rect(side, k, 1, 1);
          if (this.isFree(t)) tables.push({ kind: 'nightstand', ...t, side });
        }
        if (this.put([bed, ...tables]) || (tables.length > 1 && this.put([bed, tables[0]])) || this.put([bed])) return;
      }
    }
  }

  /** Диван у стены, напротив — телевизор, между ними — столик и ковёр. */
  private sofa(): void {
    const [a, d] = FURN.sofa.size;
    for (const { side, o, q } of this.wallSpots(a, d, { corner: -0.6 }).slice(0, 12)) {
      const sofa: Piece = { kind: 'sofa', ...q, side };
      if (!this.put([sofa])) continue;
      const opp = ((side + 2) & 3) as Side;
      const depth = side === 0 || side === 2 ? this.h : this.w;
      const tv = this.rng.chance(0.6) ? 'tv' : 'radio';
      const len = FURN[tv].size[0];
      for (const k of [o + 1, o, o + 2 - len + 1]) {
        const t = this.rect(opp, k, len, 1);
        if (k >= 0 && this.isFree(t) && this.put([{ kind: tv, ...t, side: opp }])) break;
      }
      // Столик — через две клетки от дивана: между ними проходят.
      if (depth >= 6 && this.rng.chance(0.75)) {
        for (const k of this.rng.shuffle([o, o + 1])) {
          const t = this.rect(side, k, 2, 1, d + 2);
          if (this.isFree(t) && !this.touches(t) && this.put([{ kind: 'coffee', ...t, side }])) break;
        }
      }
      return;
    }
  }

  private desk(): void {
    const [a, d] = FURN.desk.size;
    for (const { side, o, q } of this.wallSpots(a, d, { corner: 1 }).slice(0, 10)) {
      const seat = this.rect(side, o + this.rng.int(0, 1), 1, 1, d);
      if (!this.isFree(seat)) continue;
      if (this.put([{ kind: 'desk', ...q, side }, { kind: 'chair', ...seat, side: ((side + 2) & 3) as Side }])) return;
    }
  }

  /** Ковёр — на самом большом свободном месте (или под столиком у дивана). */
  private rug(): void {
    const R = FURNISHING.rug;
    const table = this.pieces.find((p) => p.kind === 'coffee');
    let best: Rect | null = null;
    let bestV = 0;
    const open = (x: number, y: number) => this.cell[y * this.w + x] !== FULL || (!!table && x >= table.x && y >= table.y && x < table.x + table.w && y < table.y + table.h);
    for (const [mw, mh] of [R.max, [R.max[1], R.max[0]]] as const) {
      for (let y = 0; y < this.h; y++) {
        for (let x = 0; x < this.w; x++) {
          for (let h = 2; h <= mh && y + h <= this.h; h++) {
            for (let w = R.min; w <= mw && x + w <= this.w; w++) {
              let ok = true;
              for (let yy = y; yy < y + h && ok; yy++) for (let xx = x; xx < x + w; xx++) if (!open(xx, yy)) { ok = false; break; }
              if (!ok) break;
              const mid = Math.hypot(x + w / 2 - this.w / 2, y + h / 2 - this.h / 2);
              const v = w * h - mid * 1.2 + (table && x < table.x && y <= table.y && x + w > table.x + table.w ? 6 : 0);
              if (v > bestV) {
                bestV = v;
                best = { x, y, w, h };
              }
            }
          }
        }
      }
    }
    if (best) this.rugs.push(best);
  }
}

/** Насколько комната обставлена: твёрдые вещи по площади, стулья — немного. */
const fullness = (g: RoomGrid): number => g.pieces.reduce((a, p) => a + (FURN[p.kind].soft ? 0.4 : p.w * p.h), 0) + g.rugs.length * 0.5;

/** Сколько обязательного по рецепту так и не встало. */
const missing = (g: RoomGrid, recipe: readonly FurnStep[]): number =>
  recipe.reduce((n, s) => n + (s.do === 'need' ? s.kinds!.filter((k) => !g.has(k)).length : s.do === 'run' ? (s.must ?? []).filter((k) => !g.has(k)).length : s.do === 'bed' && s.p === undefined && !g.has(s.kinds!.join('|')) ? 1 : 0), 0);

/** Обставить одну комнату r по рецепту kind: вещи и ковры в тайлах карты. Клетки под твёрдым — BARRIER. */
function furnishRoom(tiles: Uint8Array, W: number, r: Rect, recipe: readonly FurnStep[], seed: number, pois: Poi[]): number {
  let best: RoomGrid | null = null;
  let bestV = -1;
  let lack = 1;
  for (let t = 0; t < (lack ? FURNISHING.triesMust : FURNISHING.tries); t++) {
    const g = new RoomGrid(tiles, W, r, new Rng(hash2(seed, r.x * 4099 + r.y, t)));
    if (!g.ok) return 0;
    for (const s of recipe) g.step(s);
    const miss = missing(g, recipe);
    const v = 100 + fullness(g) - miss * 15;
    if (v > bestV) {
      bestV = v;
      best = g;
      lack = miss;
    }
  }
  if (!best) return 0;
  for (const q of best.rugs) pois.push({ type: 'furn', x: r.x + q.x, y: r.y + q.y, w: q.w, h: q.h, sub: 'rug' });
  for (const p of best.pieces) {
    pois.push({ type: 'furn', x: r.x + p.x, y: r.y + p.y, w: p.w, h: p.h, sub: p.kind, face: FACE[p.side] });
    if (p.kind === 'cardtable') pois.push({ type: 'dorm_table', x: r.x + p.x, y: r.y + p.y, w: p.w, h: p.h });
    if (FURN[p.kind].soft) continue;
    for (let y = p.y; y < p.y + p.h; y++) for (let x = p.x; x < p.x + p.w; x++) tiles[(r.y + y) * W + r.x + x] = T.BARRIER;
  }
  return best.pieces.length;
}

/** Место вещи: клетки карты и куда обращена. */
export interface FurnSpot extends Rect {
  face: (typeof FACE)[number];
}

/**
 * Где в обставленной комнате r встанет ещё одна вещь kind — у стены, никому не загородив проход и лицо; null — негде. here — что в
 * комнате уже стоит (клетки карты). Правила те же, что при расстановке города.
 */
export function fitPiece(tiles: Uint8Array, W: number, r: Rect, kind: string, here: readonly (FurnSpot & { kind: string })[], seed: number): FurnSpot | null {
  const g = new RoomGrid(tiles, W, r, new Rng(hash2(seed, r.x * 4099 + r.y, 77)));
  for (const o of here) {
    const p: Piece = { kind: o.kind, x: o.x - r.x, y: o.y - r.y, w: o.w, h: o.h, side: FACE.indexOf(o.face) as Side };
    if (p.x < 0 || p.y < 0 || p.x + p.w > r.w || p.y + p.h > r.h) continue;
    if (FURN[o.kind]?.soft) g.paint(p, SOFT);
    g.pieces.push(p);
  }
  if (!g.ok) return null;
  const p = g.wall(kind);
  return p ? { x: r.x + p.x, y: r.y + p.y, w: p.w, h: p.h, face: FACE[p.side] } : null;
}

/**
 * Обставить все дома карты (GENERATOR.homes = 'roomy'), один раз — на принятой карте: комнаты квартир и подсобки лавок
 * (POI room), комнаты и общие помещения общежитий. Возвращает число вещей.
 */
export function furnishHomes(tiles: Uint8Array, W: number, pois: Poi[], seed: number, district: (x: number, y: number) => District | null): number {
  const list = pois.slice();
  const dorms = list.filter((p) => p.type === 'dorm');
  const inside = (p: Poi, q: Poi) => p.x >= q.x && p.y >= q.y && p.x < q.x + (q.w ?? 1) && p.y < q.y + (q.h ?? 1);
  const homes = list.filter((p) => p.type === 'home');
  /** Сколько спален уже обставлено в этой квартире: вторая — детская. */
  const bedrooms = new Map<Poi, number>();
  const recipeOf = (kind: string, d: District | null) => FURNISH_RECIPES[`${kind}_${d ?? 'old'}`] ?? FURNISH_RECIPES[kind];
  let n = 0;
  for (const p of list) {
    const r = { x: p.x, y: p.y, w: p.w ?? 1, h: p.h ?? 1 };
    let recipe: readonly FurnStep[] | undefined;
    if (p.type === 'room') {
      let kind = p.sub ?? '';
      if (kind === 'sales' || kind === 'cafe' || kind === 'bar') continue;
      if ((kind === 'kitchen' || kind === 'bath') && dorms.some((q) => inside(p, q))) kind = `dorm_${kind}`;
      if (kind === 'bedroom') {
        const h = homes.find((q) => inside(p, q));
        const k = h ? bedrooms.get(h) ?? 0 : 0;
        if (h) bedrooms.set(h, k + 1);
        if (k > 0 && district(p.x, p.y) !== 'slum') kind = 'bedroom_kids';
      }
      recipe = kind === 'bedroom_kids' ? FURNISH_RECIPES.bedroom_kids : recipeOf(kind, district(p.x, p.y));
    } else if (p.type === 'home' && p.kind === 'dorm') recipe = FURNISH_RECIPES.dorm;
    else if (p.type === 'home' && !p.kind && !list.some((q) => q.type === 'room' && inside(q, p))) recipe = recipeOf('studio', district(p.x, p.y));
    else if (p.type === 'dorm_common') recipe = FURNISH_RECIPES.dorm_common;
    if (recipe) n += furnishRoom(tiles, W, r, recipe, seed, pois);
  }
  return n;
}
