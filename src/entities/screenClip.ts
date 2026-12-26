/** Отсечение линий и дуг краем экрана: что за ним, видеокарте не отдаём (docs/rendering.md, «Производительность отрисовки»). */

/** Отрезок после clipToScreen (общий — прочитать сразу). */
export const seg = { x0: 0, y0: 0, x1: 0, y1: 0 };

/** Обрезать отрезок экраном w × h с запасом pad, px; false — весь за краем. */
export function clipToScreen(x0: number, y0: number, x1: number, y1: number, w: number, h: number, pad: number): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let a = 0;
  let b = 1;
  // Лианг — Барски: p — ход к границе, q — сколько до неё.
  for (let k = 0; k < 4; k++) {
    const p = k === 0 ? -dx : k === 1 ? dx : k === 2 ? -dy : dy;
    const q = k === 0 ? x0 + pad : k === 1 ? w + pad - x0 : k === 2 ? y0 + pad : h + pad - y0;
    if (p === 0) {
      if (q < 0) return false;
    } else if (p < 0) a = Math.max(a, q / p);
    else b = Math.min(b, q / p);
  }
  if (a > b) return false;
  seg.x0 = x0 + dx * a;
  seg.y0 = y0 + dy * a;
  seg.x1 = x0 + dx * b;
  seg.y1 = y0 + dy * b;
  return true;
}

/** Видна ли на экране w × h дуга (центр x, y; радиус r; углы a0..a1); ошибается только в сторону «видна». */
export function arcOnScreen(x: number, y: number, r: number, a0: number, a1: number, w: number, h: number, pad: number): boolean {
  const n = Math.max(1, Math.ceil(Math.abs(a1 - a0) / 0.4));
  const step = (a1 - a0) / n;
  // Насколько дуга выгнута за хорду куска.
  const m = pad + r * (1 - Math.cos(step / 2));
  let px = x + Math.cos(a0) * r;
  let py = y + Math.sin(a0) * r;
  for (let k = 1; k <= n; k++) {
    const qx = x + Math.cos(a0 + step * k) * r;
    const qy = y + Math.sin(a0 + step * k) * r;
    if (Math.max(px, qx) >= -m && Math.min(px, qx) <= w + m && Math.max(py, qy) >= -m && Math.min(py, qy) <= h + m) return true;
    px = qx;
    py = qy;
  }
  return false;
}

/**
 * Веер лучей длиной d[k] через угол step из одной вершины: до какого луча кусок от from ещё выпуклый (не меньше одного
 * треугольника, не дальше n).
 */
export function convexRun(d: readonly number[], from: number, n: number, step: number): number {
  // Меньше пол-оборота, иначе угол у вершины станет вогнутым.
  const last = Math.min(n, from + Math.max(1, Math.floor(3 / step)));
  let k = from + 1;
  // Точка k не глубже хорды между соседями: 2·cos(step)/d[k] ≤ 1/d[k−1] + 1/d[k+1].
  while (k < last && 2 * Math.cos(step) * d[k - 1] * d[k + 1] <= d[k] * (d[k - 1] + d[k + 1]) + 1e-6) k++;
  return k;
}
