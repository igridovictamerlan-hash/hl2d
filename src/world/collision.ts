import type { GameMap } from './GameMap';
import type { Vec2 } from '../core/math';
import { SOLID } from './tiles';

/** Своя ссылка на таблицу: в горячих циклах — без обращения к импорту (в тестах он — через геттер). */
const SOLID_T = SOLID;

/** Непроходим ли тайл — то же, что GameMap.isSolid, без вызова (зовут десятки тысяч раз за тик). */
function solidAt(map: GameMap, tx: number, ty: number): boolean {
  if (tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) return true;
  const i = ty * map.width + tx;
  return SOLID_T[map.tiles[i]] === 1 || map.doorLocked[i] === 1 || map.doorBarred[i] === 1;
}

/**
 * Коллизии круг–тайлы. Ближайшая точка прямоугольника тайла к центру круга:
 * если ближе радиуса — выталкиваем по нормали. Скругление углов даёт скольжение вдоль стен
 * и «обтекание» углов без застревания.
 */

/** Пересекает ли круг хотя бы один непроходимый тайл. */
export function circleHitsSolid(map: GameMap, x: number, y: number, r: number): boolean {
  const ts = map.tileSize;
  const x0 = Math.floor((x - r) / ts);
  const x1 = Math.floor((x + r) / ts);
  const y0 = Math.floor((y - r) / ts);
  const y1 = Math.floor((y + r) / ts);
  const r2 = r * r;
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      if (!solidAt(map, tx, ty)) continue;
      const cx = Math.max(tx * ts, Math.min(x, (tx + 1) * ts));
      const cy = Math.max(ty * ts, Math.min(y, (ty + 1) * ts));
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy < r2) return true;
    }
  }
  return false;
}

const shifted = { x: 0, y: 0 };
/**
 * Выталкивает тело персонажа из стен: круг bodyRadius, ниже центра на wallDy (тело по рисунку — подошвы ниже центра).
 * Мутирует c; true — было касание.
 */
export function resolveBodyVsTiles(map: GameMap, c: Vec2 & { readonly bodyRadius: number; readonly wallDy: number }): boolean {
  if (!c.wallDy) return resolveCircleVsTiles(map, c, c.bodyRadius);
  shifted.x = c.x;
  shifted.y = c.y + c.wallDy;
  const hit = resolveCircleVsTiles(map, shifted, c.bodyRadius);
  c.x = shifted.x;
  c.y = shifted.y - c.wallDy;
  return hit;
}

/** Выталкивает круг из стен (мутирует pos). Возвращает true, если было касание. */
export function resolveCircleVsTiles(map: GameMap, pos: Vec2, r: number): boolean {
  const ts = map.tileSize;
  let hit = false;
  for (let iter = 0; iter < 4; iter++) {
    let moved = false;
    const x0 = Math.floor((pos.x - r) / ts);
    const x1 = Math.floor((pos.x + r) / ts);
    const y0 = Math.floor((pos.y - r) / ts);
    const y1 = Math.floor((pos.y + r) / ts);
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        if (!solidAt(map, tx, ty)) continue;
        const rx = tx * ts;
        const ry = ty * ts;
        const cx = Math.max(rx, Math.min(pos.x, rx + ts));
        const cy = Math.max(ry, Math.min(pos.y, ry + ts));
        const dx = pos.x - cx;
        const dy = pos.y - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 >= r * r) continue;
        if (d2 > 1e-9) {
          const d = Math.sqrt(d2);
          const push = r - d;
          pos.x += (dx / d) * push;
          pos.y += (dy / d) * push;
        } else {
          // Центр внутри тайла — выталкиваем по кратчайшей оси.
          const left = pos.x - rx;
          const right = rx + ts - pos.x;
          const top = pos.y - ry;
          const bottom = ry + ts - pos.y;
          const m = Math.min(left, right, top, bottom);
          if (m === left) pos.x = rx - r;
          else if (m === right) pos.x = rx + ts + r;
          else if (m === top) pos.y = ry - r;
          else pos.y = ry + ts + r;
        }
        moved = true;
        hit = true;
      }
    }
    if (!moved) break;
  }
  return hit;
}

/**
 * Пройдёт ли круг радиуса r по прямой от A до B, не задев стен (шаг проверки 4 px).
 * open — тайлы, в окрестности 3×3 которых стен не бывает (NavGrid.openTiles): круг радиусом меньше тайла с центром в
 * таком тайле стен не задевает, его не проверяем. Ответ тот же, в открытом месте — в разы быстрее (сглаживание пути).
 */
export function segmentClear(map: GameMap, ax: number, ay: number, bx: number, by: number, r: number, open?: Uint8Array): boolean {
  const len = Math.hypot(bx - ax, by - ay);
  const steps = Math.max(1, Math.ceil(len / 4));
  const ts = map.tileSize;
  const fast = open && r < ts ? open : null;
  const w = map.width;
  const h = map.height;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = ax + (bx - ax) * t;
    const y = ay + (by - ay) * t;
    if (fast) {
      const tx = Math.floor(x / ts);
      const ty = Math.floor(y / ts);
      if (tx >= 0 && ty >= 0 && tx < w && ty < h && fast[ty * w + tx] === 1) continue;
    }
    if (circleHitsSolid(map, x, y, r)) return false;
  }
  return true;
}
