/**
 * Память тумана войны (только отрисовка, без DOM): какие тайлы города игрок уже видел. Массив — тот же, что
 * `MapView.explored` (схема канализации отмечает там свои тайлы, город — эти лучи), поэтому память сохраняется вместе
 * с игрой (`SaveData.explored`). Увиденное туман покрывает блёклой дымкой, не виденное ни разу — тёмным
 * (docs/rendering.md, «Туман войны с памятью»).
 */

/** Рамка изменённых тайлов (включительно); x1 < x0 — ничего не менялось. */
export interface DirtyBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function emptyBox(box: DirtyBox): DirtyBox {
  box.x0 = box.y0 = Number.MAX_SAFE_INTEGER;
  box.x1 = box.y1 = -1;
  return box;
}

/**
 * Отметить увиденное: по каждому лучу области видимости (points — концы лучей в px мира, из (cx, cy)) — тайлы с
 * шагом step px до доли reach радиуса (дальше обзор и так тает в туман). Только тайлы с x < maxX (город, без
 * канализации справа). Новые тайлы расширяют box; true — что-то отмечено впервые.
 */
export function markSeen(
  explored: Uint8Array,
  width: number,
  height: number,
  tileSize: number,
  maxX: number,
  points: ArrayLike<number>,
  cx: number,
  cy: number,
  reach: number,
  step: number,
  box: DirtyBox,
): boolean {
  let changed = false;
  const inv = 1 / tileSize;
  for (let k = 0; k + 1 < points.length; k += 2) {
    const dx = points[k] - cx;
    const dy = points[k + 1] - cy;
    const len = Math.hypot(dx, dy);
    const d = Math.min(len, reach);
    if (d <= 0) continue;
    const n = Math.max(1, Math.ceil(d / step));
    const sx = (dx / len) * (d / n);
    const sy = (dy / len) * (d / n);
    let px = cx;
    let py = cy;
    for (let s = 0; s <= n; s++) {
      const tx = Math.floor(px * inv);
      const ty = Math.floor(py * inv);
      px += sx;
      py += sy;
      if (tx < 0 || ty < 0 || tx >= maxX || tx >= width || ty >= height) continue;
      const i = ty * width + tx;
      if (explored[i]) continue;
      explored[i] = 1;
      changed = true;
      if (tx < box.x0) box.x0 = tx;
      if (tx > box.x1) box.x1 = tx;
      if (ty < box.y0) box.y0 = ty;
      if (ty > box.y1) box.y1 = ty;
    }
  }
  return changed;
}
