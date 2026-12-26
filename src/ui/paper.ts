import { HUD } from '../config/hud';
import { drawIcon } from './icons';

/** Бумажные ячейки, подписи и бирки окна инвентаря (ui/InventoryPanel.ts, ui/NearbyColumn.ts). */

/** Область на холсте: что под мышью и что делать по клику. */
export interface Hit {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Подсказка: название, описание, действие. */
  title: string;
  desc: string;
  act: string;
  click?: () => void;
  /** Правая кнопка: one — с Shift, одну штуку. */
  alt?: (one: boolean) => void;
  altText?: string;
  drag?: Drag;
}

/** Что можно тащить из ячейки: иконка, в снаряжение (надеть, взять в руки), в рюкзак (снять, взять), прочь (выбросить). */
export interface Drag {
  icon: string;
  body?: () => void;
  bag?: () => void;
  out?: () => void;
}

/** Бумага: заливка, зерно и пятна (детерминированно по seed). */
export function paper(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, base: string, seed: number): void {
  const C = HUD.inventory.colors;
  ctx.fillStyle = base;
  ctx.fillRect(x, y, w, h);
  let s = seed >>> 0;
  const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const n = (w * h) / 60;
  ctx.fillStyle = C.grainLight;
  for (let i = 0; i < n / 2; i++) ctx.fillRect(x + r() * w, y + r() * h, 1 + r() * 2, 1 + r() * 2);
  ctx.fillStyle = C.grainDark;
  for (let i = 0; i < n / 2; i++) ctx.fillRect(x + r() * w, y + r() * h, 1 + r() * 2, 1 + r() * 2);
  for (let i = 0; i < Math.max(1, (w * h) / 40000); i++) {
    const cx = x + r() * w;
    const cy = y + r() * h;
    const rr = 20 + r() * 50;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rr);
    g.addColorStop(0, C.stain);
    g.addColorStop(1, C.clear);
    ctx.fillStyle = g;
    ctx.fillRect(cx - rr, cy - rr, rr * 2, rr * 2);
  }
}

export function text(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, col: string, align: CanvasTextAlign = 'left', weight = 600, font = '"Segoe UI", Arial, sans-serif'): void {
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = col;
  ctx.fillText(s, x, y);
}

/** Строка, укороченная под ширину: «Комбинезон нача…». Шрифт — как у text с тем же размером и толщиной. */
export function clipped(ctx: CanvasRenderingContext2D, s: string, width: number, size: number, weight = 600): string {
  ctx.font = `${weight} ${size}px "Segoe UI", Arial, sans-serif`;
  if (ctx.measureText(s).width <= width) return s;
  let k = s.length - 1;
  while (k > 1 && ctx.measureText(`${s.slice(0, k)}…`).width > width) k--;
  return `${s.slice(0, k).trimEnd()}…`;
}

/** Бирка с числом (стопка, гранаты). */
export function badge(ctx: CanvasRenderingContext2D, s: string, right: number, y: number): void {
  const C = HUD.inventory.colors;
  ctx.font = '800 11px "Segoe UI", Arial, sans-serif';
  const w = Math.max(18, ctx.measureText(s).width + 8);
  ctx.fillStyle = C.badge;
  ctx.beginPath();
  ctx.roundRect(right - w, y - 8, w, 16, 3);
  ctx.fill();
  text(ctx, s, right - w / 2, y, 11, C.text, 'center', 800);
}

export function wrap(ctx: CanvasRenderingContext2D, s: string, width: number, font: string): string[] {
  ctx.font = font;
  const out: string[] = [];
  let line = '';
  for (const word of s.split(' ')) {
    const t = line ? `${line} ${word}` : word;
    if (ctx.measureText(t).width > width && line) {
      out.push(line);
      line = word;
    } else line = t;
  }
  if (line) out.push(line);
  return out;
}

/** Бумажная ячейка с рамкой; ghost — эскиз пустого слота; sel — жёлтая рамка. */
export function cell(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, label: string, ghost: string | null, sel = false, fill: string = HUD.inventory.colors.slot): void {
  const C = HUD.inventory.colors;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  paper(ctx, x, y, w, h, fill, x * 7 + y);
  const g = ctx.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, C.shade);
  g.addColorStop(0.2, C.clear);
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  if (ghost) {
    ctx.globalAlpha = C.ghost;
    drawIcon(ctx, ghost, x + w / 2, y + h / 2 + 4, (Math.min(w, h) / 64) * 0.78);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
  ctx.lineWidth = 4;
  ctx.strokeStyle = C.line;
  ctx.strokeRect(x, y, w, h);
  ctx.fillStyle = C.notch;
  for (let i = 0; i < 4; i++) ctx.fillRect(x + 5 + i * 4, y + 5, 2, 3);
  if (label) text(ctx, label, x + w - 5, y + 9, 8, C.label, 'right', 700, 'monospace');
  if (sel) {
    ctx.lineWidth = 3;
    ctx.strokeStyle = C.selected;
    ctx.strokeRect(x + 3, y + 3, w - 6, h - 6);
  }
}
