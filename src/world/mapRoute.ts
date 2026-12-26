import { CITY_MAP } from '../config/cityMap';
import { SOLID, T } from './tiles';
import type { GameMap, Rect } from './GameMap';

const DX = [1, -1, 0, 0, 1, 1, -1, -1] as const;
const DY = [0, 0, 1, -1, 1, -1, 1, -1] as const;
const FAR = 0xffffffff;

/**
 * Дорога до метки по улицам — для карт. Волна расходится от метки один раз (поле «сколько идти»), дальше путь от любого места —
 * спуск по полю: игрок идёт, а пересчитывать нечего. Узел — якорь 2×2, как у навигации. Дома и закрытые места дороже: сквозь
 * них дорога идёт, только если иначе никак. Двери на замке не проверяются — карта показывает улицы, а не ключи.
 */
export class RouteField {
  private readonly dist: Uint32Array;
  /** Дорога есть. */
  readonly ok: boolean;

  constructor(map: GameMap, private readonly r: Rect, tx: number, ty: number) {
    const R = CITY_MAP.route;
    const { w, h } = r;
    const cost = new Uint8Array(w * h);
    const home = map.zoneAtTile(Math.floor(tx), Math.floor(ty))?.kind;
    const closed = map.zones.map((z) => z.kind !== home && R.closedZones.includes(z.kind));
    for (let y = 0; y < h - 1; y++) {
      for (let x = 0; x < w - 1; x++) {
        const i = (r.y + y) * map.width + r.x + x;
        const a = map.tiles[i];
        const b = map.tiles[i + 1];
        const c = map.tiles[i + map.width];
        const d = map.tiles[i + map.width + 1];
        if (SOLID[a] || SOLID[b] || SOLID[c] || SOLID[d]) continue;
        const inside = a === T.INTERIOR || a === T.DOOR || d === T.INTERIOR || d === T.DOOR;
        cost[y * w + x] = closed[map.zoneGrid[i]] ? R.closed : inside ? R.inside : 1;
      }
    }
    this.dist = new Uint32Array(w * h).fill(FAR);
    const start = this.nearest(tx, ty, (i) => cost[i] > 0);
    this.ok = start >= 0;
    if (start < 0) return;
    // Очередь по корзинам: цена шага не больше diag × closed.
    const span = R.diag * Math.max(R.closed, R.inside) + 1;
    const buckets: number[][] = Array.from({ length: span }, () => []);
    const dist = this.dist;
    dist[start] = 0;
    buckets[0].push(start);
    let left = 1;
    for (let at = 0; left > 0; at++) {
      const q = buckets[at % span];
      for (let k = 0; k < q.length; k++) {
        const i = q[k];
        left--;
        if (dist[i] !== at) continue;
        const x = i % w;
        const y = (i - x) / w;
        for (let n = 0; n < 8; n++) {
          const nx = x + DX[n];
          const ny = y + DY[n];
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          if (!cost[j] || (n > 3 && (!cost[y * w + nx] || !cost[ny * w + x]))) continue;
          const v = at + (n > 3 ? R.diag : R.step) * Math.max(cost[i], cost[j]);
          if (v >= dist[j]) continue;
          dist[j] = v;
          buckets[v % span].push(j);
          left++;
        }
      }
      q.length = 0;
    }
  }

  /** Ближайший к точке (тайлы) узел, который подходит; −1 — рядом нет. */
  private nearest(tx: number, ty: number, fits: (i: number) => boolean): number {
    const { r } = this;
    const cx = tx - r.x - 1;
    const cy = ty - r.y - 1;
    const S = CITY_MAP.route.snap;
    let best = -1;
    let bd = Infinity;
    for (let y = Math.max(0, Math.floor(cy - S)); y <= Math.min(r.h - 1, cy + S); y++) {
      for (let x = Math.max(0, Math.floor(cx - S)); x <= Math.min(r.w - 1, cx + S); x++) {
        const d = (x - cx) ** 2 + (y - cy) ** 2;
        if (d < bd && fits(y * r.w + x)) [best, bd] = [y * r.w + x, d];
      }
    }
    return best;
  }

  /** Путь от точки (тайлы) до метки: x, y подряд (тайлы, центры якорей) и длина в тайлах; null — не дойти. */
  from(tx: number, ty: number): { points: Float32Array; length: number } | null {
    if (!this.ok) return null;
    const { r, dist } = this;
    let i = this.nearest(tx, ty, (j) => dist[j] !== FAR);
    if (i < 0) return null;
    const pts: number[] = [];
    let length = 0;
    for (let guard = r.w * r.h; guard > 0; guard--) {
      const x = i % r.w;
      const y = (i - x) / r.w;
      pts.push(r.x + x + 1, r.y + y + 1);
      if (dist[i] === 0) break;
      let next = -1;
      let step = 0;
      for (let n = 0; n < 8; n++) {
        const nx = x + DX[n];
        const ny = y + DY[n];
        if (nx < 0 || ny < 0 || nx >= r.w || ny >= r.h) continue;
        const j = ny * r.w + nx;
        // Мимо угла по диагонали нельзя — как и при расчёте поля.
        if (n > 3 && (dist[y * r.w + nx] === FAR || dist[ny * r.w + x] === FAR)) continue;
        if (dist[j] < (next < 0 ? dist[i] : dist[next])) {
          next = j;
          step = n > 3 ? Math.SQRT2 : 1;
        }
      }
      if (next < 0) return null;
      length += step;
      i = next;
    }
    return { points: Float32Array.from(pts), length };
  }
}
