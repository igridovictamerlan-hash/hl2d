import type { GameMap } from './GameMap';
import { OPAQUE } from './tiles';

/** Своя ссылка на таблицу: в горячем цикле — без обращения к импорту (в тестах он — через геттер). */
const OPAQUE_T = OPAQUE;

/**
 * Луч по сетке тайлов (DDA, Amanatides–Woo): расстояние до первого непрозрачного тайла
 * (стена, закрытая дверь) или maxDist. Стартовый тайл не проверяется. Проверка тайла — та же, что GameMap.isOpaque,
 * но прямо в цикле: лучей обзора игрока сотни на тик, вызов функции на каждый тайл был заметной долей тика.
 */
export function castRay(map: GameMap, ox: number, oy: number, dx: number, dy: number, maxDist: number): number {
  const ts = map.tileSize;
  const W = map.width;
  const H = map.height;
  const tiles = map.tiles;
  const closed = map.doorClosed;
  const grate = map.grate;
  const smoke = map.smoke;
  const thin = map.smokeNear;
  let tx = Math.floor(ox / ts);
  let ty = Math.floor(oy / ts);
  const stepX = dx > 0 ? 1 : -1;
  const stepY = dy > 0 ? 1 : -1;
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  let tMaxX = adx > 1e-9 ? (dx > 0 ? (tx + 1) * ts - ox : ox - tx * ts) / adx : Infinity;
  let tMaxY = ady > 1e-9 ? (dy > 0 ? (ty + 1) * ts - oy : oy - ty * ts) / ady : Infinity;
  const tDeltaX = adx > 1e-9 ? ts / adx : Infinity;
  const tDeltaY = ady > 1e-9 ? ts / ady : Infinity;
  // Дым: сколько его уже прошёл луч и где вошёл в дымный тайл (-1 — не в дыму).
  let fog = 0;
  let from = thin > 0 && smoke[ty * W + tx] > 0 ? 0 : -1;
  for (;;) {
    let t: number;
    if (tMaxX < tMaxY) {
      t = tMaxX;
      tMaxX += tDeltaX;
      tx += stepX;
    } else {
      t = tMaxY;
      tMaxY += tDeltaY;
      ty += stepY;
    }
    if (from >= 0) {
      const end = from + thin - fog;
      if (end < t && end < maxDist) return end;
      fog += t - from;
      from = -1;
    }
    if (t >= maxDist) return maxDist;
    if (tx < 0 || ty < 0 || tx >= W || ty >= H) return t;
    const i = ty * W + tx;
    if (OPAQUE_T[tiles[i]] === 1 || (closed[i] === 1 && grate[i] === 0)) return t;
    if (smoke[i] > 0) {
      if (thin <= 0) return t;
      from = t;
    }
  }
}

/** То же, но что останавливает луч, решает blocks(tx, ty, t) — например, пули и укрытия. */
export function castRayWith(
  map: GameMap,
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  maxDist: number,
  blocks: (tx: number, ty: number, t: number) => boolean,
): number {
  const ts = map.tileSize;
  let tx = Math.floor(ox / ts);
  let ty = Math.floor(oy / ts);
  const stepX = dx > 0 ? 1 : -1;
  const stepY = dy > 0 ? 1 : -1;
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  let tMaxX = adx > 1e-9 ? (dx > 0 ? (tx + 1) * ts - ox : ox - tx * ts) / adx : Infinity;
  let tMaxY = ady > 1e-9 ? (dy > 0 ? (ty + 1) * ts - oy : oy - ty * ts) / ady : Infinity;
  const tDeltaX = adx > 1e-9 ? ts / adx : Infinity;
  const tDeltaY = ady > 1e-9 ? ts / ady : Infinity;
  for (;;) {
    let t: number;
    if (tMaxX < tMaxY) {
      t = tMaxX;
      tMaxX += tDeltaX;
      tx += stepX;
    } else {
      t = tMaxY;
      tMaxY += tDeltaY;
      ty += stepY;
    }
    if (t >= maxDist) return maxDist;
    if (blocks(tx, ty, t)) return t;
  }
}

/** Видит ли точка A точку B (стены и закрытые двери перекрывают). */
export function lineOfSight(map: GameMap, ax: number, ay: number, bx: number, by: number): boolean {
  const d = Math.hypot(bx - ax, by - ay);
  if (d < 1e-6) return true;
  return castRay(map, ax, ay, (bx - ax) / d, (by - ay) / d, d) >= d - 1e-6;
}

/** Виден ли кружок радиуса r целиком или краем (центр и два боковых края). */
export function canSeeCircle(map: GameMap, ax: number, ay: number, bx: number, by: number, r: number): boolean {
  if (lineOfSight(map, ax, ay, bx, by)) return true;
  const d = Math.hypot(bx - ax, by - ay) || 1;
  const px = (-(by - ay) / d) * r * 0.8;
  const py = ((bx - ax) / d) * r * 0.8;
  return lineOfSight(map, ax, ay, bx + px, by + py) || lineOfSight(map, ax, ay, bx - px, by - py);
}

/** Закрыта ли точка B от A именно дымом: стен и закрытых дверей между ними нет, а завеса есть (огонь вслепую). */
export function throughSmoke(map: GameMap, ax: number, ay: number, bx: number, by: number): boolean {
  if (lineOfSight(map, ax, ay, bx, by)) return false;
  const d = Math.hypot(bx - ax, by - ay);
  return castRayWith(map, ax, ay, (bx - ax) / d, (by - ay) / d, d, (tx, ty) => map.blocksView(tx, ty)) >= d - 1e-6;
}

/** Область видимости: многоугольник из концов лучей (x0, y0, x1, y1, …). */
export class VisibilityPolygon {
  readonly points: Float32Array;
  readonly dirs: Float32Array;
  /** Растёт, когда область изменилась (стоя на месте её пересчитывают — двери, дым — и чаще всего зря). */
  version = 0;

  constructor(readonly rays: number) {
    this.points = new Float32Array(rays * 2);
    this.dirs = new Float32Array(rays * 2);
    for (let k = 0; k < rays; k++) {
      const a = (k / rays) * Math.PI * 2;
      this.dirs[k * 2] = Math.cos(a);
      this.dirs[k * 2 + 1] = Math.sin(a);
    }
  }

  compute(map: GameMap, x: number, y: number, radius: number, bleed: number): void {
    let changed = false;
    for (let k = 0; k < this.rays; k++) {
      const dx = this.dirs[k * 2];
      const dy = this.dirs[k * 2 + 1];
      const t = castRay(map, x, y, dx, dy, radius);
      const d = t < radius ? t + bleed : radius;
      const px = Math.fround(x + dx * d);
      const py = Math.fround(y + dy * d);
      if (this.points[k * 2] === px && this.points[k * 2 + 1] === py) continue;
      this.points[k * 2] = px;
      this.points[k * 2 + 1] = py;
      changed = true;
    }
    if (changed) this.version++;
  }
}
