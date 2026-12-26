/** Описание системы — docs/rendering.md («Текстуры покрытий»). */
import { hash2 } from '../core/rng';
import { MATERIALS, type MaterialId } from '../config/materials';

const u01 = (x: number, y: number, seed: number): number => hash2(x, y, seed) / 4294967296;
const mod = (a: number, n: number): number => ((a % n) + n) % n;

/** Мягкий шум −1..1 без шва на поле n: решётка gx × gy узлов. */
function soft(x: number, y: number, n: number, gx: number, gy: number, seed: number): number {
  const fx = (x / n) * gx;
  const fy = (y / n) * gy;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const v = (i: number, j: number): number => u01(mod(x0 + i, gx), mod(y0 + j, gy), seed);
  const a = v(0, 0) + (v(1, 0) - v(0, 0)) * sx;
  const b = v(0, 1) + (v(1, 1) - v(0, 1)) * sx;
  return (a + (b - a) * sy) * 2 - 1;
}

/** Тёсаный камень рядами вразбежку: шов, светлая верхняя грань, тень снизу, у каждого камня свой тон и щербины. */
function stones(x: number, y: number, n: number, w: number, h: number, seed: number): number {
  const row = Math.floor(y / h);
  const shift = (row & 1) * (w >> 1);
  const col = mod(Math.floor((x + shift) / w), n / w);
  const ix = mod(x + shift, w);
  const iy = y - row * h;
  const tone = u01(col, row, seed) * 2 - 1;
  const chip = u01(x, y, seed ^ 0x51);
  if (ix === 0 || iy === 0) return -0.62 + 0.2 * chip;
  // Углы камня сбиты — шов там шире.
  if ((ix === 1 || ix === w - 1) && (iy === 1 || iy === h - 1) && u01(col * 5 + ix, row * 3 + iy, seed ^ 0x77) < 0.55) return -0.34;
  const edge = iy === 1 ? 0.3 : ix === 1 ? 0.14 : iy === h - 1 ? -0.16 : 0;
  return tone * 0.3 + edge + (chip - 0.5) * 0.22 + (chip > 0.965 ? -0.3 : 0);
}

/** Булыжник: круглые камни вразнобой, освещённые сверху слева. */
function cobble(x: number, y: number, n: number, seed: number): number {
  const c = MATERIALS.cell;
  const g = n / c;
  const gx = Math.floor(x / c);
  const gy = Math.floor(y / c);
  let d1 = 1e9;
  let d2 = 1e9;
  let bx = 0;
  let by = 0;
  let id = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const kx = mod(gx + i, g);
    const ky = mod(gy + j, g);
    const px = (gx + i + 0.5 + (u01(kx, ky, seed) - 0.5) * 0.62) * c;
    const py = (gy + j + 0.5 + (u01(kx, ky, seed ^ 0x3b) - 0.5) * 0.62) * c;
    const d = Math.hypot(x + 0.5 - px, y + 0.5 - py);
    if (d < d1) {
      d2 = d1;
      d1 = d;
      bx = x + 0.5 - px;
      by = y + 0.5 - py;
      id = ky * g + kx;
    } else if (d < d2) d2 = d;
  }
  const chip = u01(x, y, seed ^ 0x91) - 0.5;
  if (d2 - d1 < 1.15) return -0.66 + chip * 0.2;
  const lit = -(bx * 0.6 + by * 0.8) / (c * 0.5);
  return (u01(id, 7, seed) * 2 - 1) * 0.26 + lit * 0.3 + chip * 0.16;
}

/** Рисунок покрытия id в точке (x, y): −1 — темно, 1 — светло. Без случайности: только хеш. */
export function materialAt(id: MaterialId, x: number, y: number): number {
  const n = MATERIALS.defs[id].size;
  const p = u01(x, y, 0x1a7) - 0.5;
  switch (id) {
    case 'setts':
    case 'avenue': {
      const [w, h] = MATERIALS.stone[id];
      return stones(x, y, n, w, h, id === 'setts' ? 0x5e7 : 0xa7e) + soft(x, y, n, 5, 5, 0x33) * 0.14;
    }
    case 'cobble': return cobble(x, y, n, 0xc0b) + soft(x, y, n, 4, 4, 0x34) * 0.16;
    case 'asphalt': {
      // Щебень в битуме, проплешины, выкрошенные ямки.
      const s = u01(x, y, 0xa5);
      return p * 0.3 + soft(x, y, n, 7, 7, 0x35) * 0.24 + soft(x, y, n, 22, 22, 0x36) * 0.14 + (s > 0.972 ? 0.5 : s < 0.022 ? -0.55 : 0);
    }
    case 'granite': {
      const s = u01(x, y, 0xb5);
      const vein = Math.abs(soft(x, y, n, 6, 6, 0x37) + soft(x, y, n, 17, 17, 0x38) * 0.4);
      return p * 0.26 + soft(x, y, n, 9, 9, 0x39) * 0.2 + (vein < 0.018 ? -0.4 : 0) + (s > 0.975 ? 0.32 : s < 0.02 ? -0.34 : 0);
    }
    case 'dirt': {
      const s = u01(x, y, 0xc5);
      const over = u01(x, mod(y - 1, n), 0xc5);
      return p * 0.26 + soft(x, y, n, 6, 6, 0x3a) * 0.32 + soft(x, y, n, 19, 19, 0x3b) * 0.2 + (s > 0.975 ? 0.6 : over > 0.975 ? -0.45 : 0);
    }
    case 'grass': {
      // Травинки: пучок в столбик, светлый кончик, тёмный корень.
      let v = soft(x, y, n, 8, 8, 0x3c) * 0.28 + p * 0.2;
      for (let k = 0; k < 4; k++) {
        const r = u01(x, mod(y + k, n), 0xd5);
        if (r > 0.9) v += k === 3 ? 0.42 : k === 0 ? -0.34 : 0.14;
      }
      return v;
    }
    case 'concrete': {
      const s = u01(x, y, 0xe5);
      return p * 0.16 + soft(x, y, n, 5, 8, 0x3d) * 0.24 + soft(x, y, n, 26, 5, 0x3e) * 0.12 + (s < 0.014 ? -0.55 : 0);
    }
    case 'wood': return p * 0.1 + soft(x, y, n, 6, 64, 0x3f) * 0.34 + soft(x, y, n, 14, 32, 0x40) * 0.16;
    case 'grain': return p * 0.75 + soft(x, y, n, 16, 16, 0x41) * 0.4;
  }
}

const sheets = new Map<MaterialId, HTMLCanvasElement>();

/** Лист текстуры (пиксель мира — пиксель листа): светлое и тёмное с прозрачностью; в среднем цвет тайла не меняет. */
export function materialSheet(id: MaterialId): HTMLCanvasElement {
  let c = sheets.get(id);
  if (c) return c;
  const { size: n, strength } = MATERIALS.defs[id];
  c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  const img = g.createImageData(n, n);
  const v = new Float32Array(n * n);
  let mean = 0;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) mean += v[y * n + x] = materialAt(id, x, y);
  mean /= n * n;
  for (let i = 0; i < v.length; i++) {
    const k = v[i] - mean;
    const rgb = k > 0 ? MATERIALS.light : MATERIALS.dark;
    img.data[i * 4] = rgb[0];
    img.data[i * 4 + 1] = rgb[1];
    img.data[i * 4 + 2] = rgb[2];
    // Белое на тёмной земле заметнее чёрного — светлое слабее.
    img.data[i * 4 + 3] = Math.round(255 * Math.min(1, Math.abs(k) * strength * (k > 0 ? 0.42 : 1)));
  }
  g.putImageData(img, 0, 0);
  sheets.set(id, c);
  return c;
}

const patterns = new Map<MaterialId, CanvasPattern>();

/** Узор покрытия для холста ctx: точка мира (ox, oy) — в (0, 0), s — px холста на px мира. */
export function materialPattern(ctx: CanvasRenderingContext2D, id: MaterialId, ox: number, oy: number, s: number): CanvasPattern | null {
  let p = patterns.get(id);
  if (!p) {
    const made = ctx.createPattern(materialSheet(id), 'repeat');
    if (!made) return null;
    patterns.set(id, (p = made));
  }
  p.setTransform(new DOMMatrix([s, 0, 0, s, -ox * s, -oy * s]));
  return p;
}
