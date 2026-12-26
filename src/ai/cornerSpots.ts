import type { AiContext } from './AiContext';
import type { Vec2 } from '../core/math';
import { lineOfSight } from '../world/visibility';
import { T } from '../world/tiles';

/** Где на улицах мест не берут: КПП, пустошь, лагерь, сама Управа, тюрьма. */
export const NO_STREET: ReadonlySet<string> = new Set(['checkpoint', 'outlands', 'wasteland', 'rebel_camp', 'nexus', 'cells', 'prison']);

export interface CornerOptions {
  /** Круг поиска, px; через сколько px места; стен рядом не меньше. */
  search: number;
  spacing: number;
  minWalls: number;
  /** Занятые места (не ближе spacing). */
  taken?: readonly Vec2[];
  /** Место на виду у look — хуже (тыл) или лучше. */
  hidden?: boolean;
  /** Подходит ли точка (например, не ближе к врагу). */
  ok?: (x: number, y: number) => boolean;
}

/**
 * До n мест за углами улицы вокруг точки at: у стен, с видом на середину пути до look (откуда ждут врага), не в дверях и не в домах,
 * через spacing px. Для звеньев на рубеже. Лучи — до двух на место у стены.
 */
export function cornerSpots(ctx: AiContext, at: Vec2, look: Vec2, n: number, o: CornerOptions): Vec2[] {
  const { map, nav, rng } = ctx;
  const ts = map.tileSize;
  const R = o.search;
  const mx = (at.x + look.x) / 2;
  const my = (at.y + look.y) / 2;
  const cand: { x: number; y: number; score: number }[] = [];
  const ax1 = Math.min(nav.w - 1, Math.ceil((at.x + R) / ts));
  const ay1 = Math.min(nav.h - 1, Math.ceil((at.y + R) / ts));
  for (let ay = Math.max(0, Math.floor((at.y - R) / ts) - 1); ay <= ay1; ay++) {
    for (let ax = Math.max(0, Math.floor((at.x - R) / ts) - 1); ax <= ax1; ax++) {
      if (!nav.isWalkable(ax, ay)) continue;
      const x = (ax + 1) * ts;
      const y = (ay + 1) * ts;
      const d = Math.hypot(x - at.x, y - at.y);
      if (d > R || map.levelAt(x, y) !== 'city') continue;
      const tx = Math.floor(x / ts);
      const ty = Math.floor(y / ts);
      const tile = map.tileAt(tx, ty);
      if (tile === T.DOOR || tile === T.INTERIOR) continue;
      const zk = map.zoneAtWorld(x, y)?.kind;
      if ((zk && NO_STREET.has(zk)) || (o.ok && !o.ok(x, y))) continue;
      let walls = 0;
      for (let oy = -2; oy <= 1; oy++) for (let ox = -2; ox <= 1; ox++) if (map.isSolid(tx + ox, ty + oy)) walls++;
      if (walls < o.minWalls) continue;
      const seen = lineOfSight(map, x, y, look.x, look.y);
      const mid = seen || lineOfSight(map, x, y, mx, my);
      cand.push({ x, y, score: walls * 10 + (mid ? 30 : 0) + (seen ? (o.hidden ? -40 : 20) : 0) - d * 0.4 + rng.range(0, 8) });
    }
  }
  cand.sort((u, v) => v.score - u.score);
  const out: Vec2[] = [];
  for (const c of cand) {
    if (out.length >= n) break;
    if (out.some((s) => Math.hypot(s.x - c.x, s.y - c.y) < o.spacing) || o.taken?.some((s) => Math.hypot(s.x - c.x, s.y - c.y) < o.spacing)) continue;
    out.push({ x: c.x, y: c.y });
  }
  return out;
}
