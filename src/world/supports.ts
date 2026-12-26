/**
 * К чему прислониться рядом с точкой (config/rest.ts): стены домов, блоки и прилавки, столы, фонари и деревья. Только чтение
 * карты — без Rng и без DOM; двери, вода, пропасть и высокие стеллажи — не опора.
 */
import type { GameMap } from './GameMap';
import type { Furniture, FurnitureKind } from './furnish';
import { T } from './tiles';
import { REST } from '../config/rest';
import { PIXEL } from '../config/pixelPawns';
import { FURN } from '../config/homeFurniture';

/** Сторона опоры — номер стороны из восьми, как Character.view: 0 — восток, 2 — юг, 4 — запад, 6 — север. */
export type SupportSide = 0 | 2 | 4 | 6;
export interface Support {
  side: SupportSide;
  /** До опоры, px мира: с севера и юга — от подошв, сбоку — от оси тела. */
  gap: number;
  /** Низкая — на неё опираются руками, а не спиной. */
  low: boolean;
  /** Столб: к нему — только плечом; base — его низ от подошв, px мира (вниз — плюс). */
  post: boolean;
  base?: number;
}
/** Столб на улице: x — ось, y — низ, r — полутолщина. */
export interface Post { x: number; y: number; r: number }

const HIGH: ReadonlySet<number> = new Set([T.WALL, T.METAL, T.SEWER_WALL, T.ROCK, T.DUGOUT_WALL]);
const TABLES: ReadonlySet<FurnitureKind> = new Set(['counter', 'glass_case', 'bar', 'kitchen_counter', 'desk', 'table', 'register', 'cafe_table', 'workbench']);
/** Высокая мебель на непроходимых клетках: руками на неё не опереться. */
const TALL: ReadonlySet<FurnitureKind> = new Set(['wall_shelf', 'gondola', 'cooler', 'clothes_rail', 'news_stand', 'pegboard', 'fitting_booth', 'mirror', 'storage_rack', 'locker', 'wardrobe', 'bookshelf', 'fridge']);

/** Настоящая мебель домов (POI furn) для опор: стол, комод и плита — под руки, шкаф, кровать и диван — нет. */
export function homeSupports(map: GameMap): Furniture[] {
  const ts = map.tileSize;
  const out: Furniture[] = [];
  for (const p of map.poisOf('furn')) {
    const def = FURN[p.sub ?? ''];
    if (!def || def.soft) continue;
    const lean = !def.tall && (def.use === 'eat' || def.use === 'cook' || def.use === 'wash' || def.use === 'store');
    out.push({ kind: lean ? 'table' : 'wardrobe', x: p.x * ts, y: p.y * ts, w: (p.w ?? 1) * ts, h: (p.h ?? 1) * ts, rot: 0, variant: 0 });
  }
  return out;
}

export class Supports {
  private readonly tables = new Map<number, Furniture>();
  private readonly tall = new Set<number>();
  private readonly posts = new Map<number, Post[]>();

  constructor(private readonly map: GameMap, furniture: readonly Furniture[] = [], posts: readonly Post[] = []) {
    const ts = map.tileSize;
    for (const f of furniture) {
      const table = TABLES.has(f.kind);
      if (!table && !TALL.has(f.kind)) continue;
      for (let y = Math.floor(f.y / ts); y <= Math.floor((f.y + f.h - 1) / ts); y++) {
        for (let x = Math.floor(f.x / ts); x <= Math.floor((f.x + f.w - 1) / ts); x++) {
          if (table) this.tables.set(y * map.width + x, f);
          else this.tall.add(y * map.width + x);
        }
      }
    }
    for (const p of posts) {
      const k = Math.floor(p.y / ts) * map.width + Math.floor(p.x / ts);
      const list = this.posts.get(k);
      if (list) list.push(p);
      else this.posts.set(k, [p]);
    }
  }

  /** Все опоры вокруг персонажа с центром (x, y) — в out (очищается), не больше одной на сторону. */
  around(x: number, y: number, out: Support[]): Support[] {
    out.length = 0;
    const R = REST.reach;
    const feet = y + PIXEL.footY;
    this.vertical(x, feet, -1, R.north, out);
    this.vertical(x, feet, 1, R.south, out);
    this.horizontal(x, feet, 1, R.side, out);
    this.horizontal(x, feet, -1, R.side, out);
    this.post(x, feet, out);
    return out;
  }

  /** Клетка — опора: 'high', 'low' или нет. */
  private kind(tx: number, ty: number): 'high' | 'low' | null {
    const m = this.map;
    if (tx < 0 || ty < 0 || tx >= m.width || ty >= m.height) return null;
    const t = m.tileAt(tx, ty);
    if (HIGH.has(t)) return 'high';
    const k = ty * m.width + tx;
    if (this.tall.has(k)) return null;
    return t === T.BARRIER || this.tables.has(k) ? 'low' : null;
  }

  /** Север (d = −1) и юг (d = 1): сплошная опора под обоими плечами. */
  private vertical(x: number, feet: number, d: number, reach: number, out: Support[]): void {
    const ts = this.map.tileSize;
    const l = Math.floor((x - 4) / ts);
    const r = Math.floor((x + 4) / ts);
    const from = Math.floor((feet - 1) / ts);
    for (let ty = from; ; ty += d) {
      const edge = d < 0 ? feet - (ty + 1) * ts : ty * ts - feet;
      if (edge > reach) return;
      const a = this.kind(l, ty);
      if (!a || this.kind(r, ty) !== a) {
        if (a || this.kind(r, ty)) return;
        continue;
      }
      const f = a === 'low' ? this.tables.get(ty * this.map.width + l) : undefined;
      const gap = f ? (d < 0 ? feet - (f.y + f.h) : f.y - feet) : edge;
      if (gap <= reach && gap > -4) out.push({ side: d < 0 ? 6 : 2, gap, low: a === 'low', post: false });
      return;
    }
  }

  /** Восток (d = 1) и запад (d = −1): опора на высоте ног и пояса. */
  private horizontal(x: number, feet: number, d: number, reach: number, out: Support[]): void {
    const ts = this.map.tileSize;
    const t = Math.floor((feet - 12) / ts);
    const b = Math.floor((feet - 3) / ts);
    for (let tx = Math.floor(x / ts); ; tx += d) {
      const edge = d > 0 ? tx * ts - x : x - (tx + 1) * ts;
      if (edge > reach) return;
      const a = this.kind(tx, b);
      if (!a || this.kind(tx, t) !== a) {
        if (a) return;
        continue;
      }
      const f = a === 'low' ? this.tables.get(b * this.map.width + tx) : undefined;
      const gap = f ? (d > 0 ? f.x - x : x - f.x - f.w) : edge;
      if (gap <= reach && gap > 0) out.push({ side: d > 0 ? 0 : 4, gap, low: a === 'low', post: false });
      return;
    }
  }

  /** Столб сбоку: ближе стены с той же стороны — вместо неё. */
  private post(x: number, feet: number, out: Support[]): void {
    if (!this.posts.size) return;
    const ts = this.map.tileSize;
    const R = REST.reach.side;
    for (let ty = Math.floor((feet - REST.post.depth) / ts); ty <= Math.floor((feet + REST.post.depth) / ts); ty++) {
      for (let tx = Math.floor((x - R - 4) / ts); tx <= Math.floor((x + R + 4) / ts); tx++) {
        for (const p of this.posts.get(ty * this.map.width + tx) ?? []) {
          const gap = Math.abs(p.x - x) - p.r;
          if (Math.abs(p.y - feet) > REST.post.depth || gap <= 0 || gap > R) continue;
          const side: SupportSide = p.x > x ? 0 : 4;
          const i = out.findIndex((s) => s.side === side);
          if (i >= 0 && out[i].gap <= gap) continue;
          if (i >= 0) out.splice(i, 1);
          out.push({ side, gap, low: false, post: true, base: p.y - feet });
        }
      }
    }
  }
}
