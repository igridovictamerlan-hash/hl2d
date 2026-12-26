/** Кисти иконок интерфейса (ui/icons.ts, ui/gearIcons.ts): заливка с толстым тёмным контуром, пятно, линия, тон цвета. */
export type C2 = CanvasRenderingContext2D;
export type Icon = (c: C2) => void;
export type Pt = [number, number];
export const OUT = '#1b1710';
export const TAU = Math.PI * 2;

export function shp(ctx: C2, fill: string, build: () => void, lw = 3, out = OUT): void {
  ctx.beginPath();
  build();
  ctx.fillStyle = fill;
  ctx.fill();
  if (lw > 0) {
    ctx.lineWidth = lw;
    ctx.strokeStyle = out;
    ctx.stroke();
  }
}

export function fl(ctx: C2, fill: string, build: () => void): void {
  ctx.beginPath();
  build();
  ctx.fillStyle = fill;
  ctx.fill();
}

export function ln(ctx: C2, pts: Pt[], w: number, col: string): void {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.lineWidth = w;
  ctx.strokeStyle = col;
  ctx.stroke();
}

/** Многоугольник по точкам: заливка с контуром (lw 0 — без контура). */
export function poly(ctx: C2, fill: string, pts: readonly (readonly [number, number])[], lw = 3): void {
  shp(ctx, fill, () => {
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
  }, lw);
}

/** Внутри контура: build — путь обрезки, draw — рисунок. */
export function inside(ctx: C2, build: () => void, draw: () => void): void {
  ctx.save();
  ctx.beginPath();
  build();
  ctx.clip();
  draw();
  ctx.restore();
}

/** #rrggbb светлее (k > 0) или темнее. */
export function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.round(k >= 0 ? v + (255 - v) * k : v * (1 + k));
  return `rgb(${f((n >> 16) & 255)},${f((n >> 8) & 255)},${f(n & 255)})`;
}
