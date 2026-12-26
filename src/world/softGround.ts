import type { GameMap } from './GameMap';
import { T } from './tiles';
import { cloudNoise } from './noise';
import { materialAt } from './materials';
import { MATERIALS } from '../config/materials';
import { RENDER } from '../config/render';

/** Природный грунт: вид тайла (0 — не он). */
const WASTE = 1;
const SHORE = 2;
const GARDEN = 3;
const WATER = 4;
const KIND = new Uint8Array(256);
KIND[T.WASTE] = WASTE;
KIND[T.SHORE] = SHORE;
KIND[T.GARDEN] = GARDEN;
KIND[T.WATER] = WATER;

/** Земля, песок, трава или вода — рисует softGround (границы между ними рваные, без кромок по клеткам). */
export const isSoft = (t: number): boolean => KIND[t] !== 0;

/** Сторона узора шума (клеток по 2 px мира), ступеней оттенка, поля в клетках (пена и мокрый песок смотрят на соседей). */
const N = 256;
const TONES = 32;
const PAD = 2;

type Tone = { h: number; s: number; l: number; noise: number };

function rgbOf(h: number, s: number, l: number): [number, number, number] {
  const S = s / 100;
  const L = Math.max(0, Math.min(1, l / 100));
  const a = S * Math.min(L, 1 - L);
  const f = (n: number): number => {
    const k = (n + h / 30) % 12;
    return 255 * (L - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [f(0), f(8), f(4)];
}

/** Оттенки покрытия от тёмного к светлому: TONES троек rgb. */
function ramp(c: Tone, spread: number): Float32Array {
  const out = new Float32Array(TONES * 3);
  for (let i = 0; i < TONES; i++) out.set(rgbOf(c.h, c.s, c.l + ((i / (TONES - 1)) * 2 - 1) * c.noise * spread), i * 3);
  return out;
}

/**
 * Природный грунт карты — земля, песок, трава, вода (docs/rendering.md «Природный грунт»). Плитка города красится по
 * клеткам, а здесь клеток видно быть не должно: оттенок плавает пятнами шума, углы границ срезаны и рваные, дно к берегу
 * поднимается отмелью, у воды — пена и мокрый песок. Рисунок — мелкая картинка (клетка RENDER.softGround.cell px мира):
 * paint — поверх основной заливки куска, до текстур; shoreline — после них: вода, что зашла на песок, и песок на месте
 * воды. Зависит только от места на карте — у соседних кусков сходится.
 */
export class SoftGround {
  private noise: Float32Array | null = null;
  private ramps: Float32Array[] = [];
  private kinds = new Uint8Array(0);
  private depth = new Float32Array(0);
  private canvas: HTMLCanvasElement | null = null;
  private top: HTMLCanvasElement | null = null;
  /** Есть ли что рисовать в shoreline последнего куска. */
  private spill = false;
  /** Текстура земли (materials.ts, 'dirt') — для песка на месте воды. */
  private dirt: Float32Array | null = null;

  constructor(private readonly map: GameMap) {}

  /** Тайлы tx0..tx1 × ty0..ty1 — в рамку x0..x1 × y0..y1 холста; s — пикселей на px мира. */
  paint(ctx: CanvasRenderingContext2D, tx0: number, ty0: number, tx1: number, ty1: number, x0: number, y0: number, x1: number, y1: number, s: number): void {
    this.spill = false;
    if (typeof document === 'undefined') return;
    const { tiles, width: w, height: h, tileSize: ts } = this.map;
    let any = 0;
    let sea = false;
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      const k = KIND[tiles[ty * w + tx]];
      any |= k;
      if (k === WATER) sea = true;
    }
    if (!any) return;
    const S = RENDER.softGround;
    const noise = (this.noise ??= cloudNoise(N, 5, (this.map.seed ^ 0x50f7) >>> 0));
    if (!this.ramps.length) {
      const P = RENDER.tiles;
      this.ramps = [new Float32Array(0), ...[P.waste, P.shore, P.garden, P.water, P.waterShallow].map((c) => ramp(c, S.spread))];
    }
    // Мельче пикселя экрана клетки не нужны.
    const cell = S.cell * Math.max(1, Math.ceil(0.7 / s));
    const n = ts / cell;
    const step = cell / 2;
    const W = (tx1 - tx0 + 1) * n;
    const H = (ty1 - ty0 + 1) * n;
    const KW = W + PAD * 2;
    const KH = H + PAD * 2;
    const at = (u: number, v: number): number => noise[(v & (N - 1)) * N + (u & (N - 1))];

    // Что где лежит. У границы двух природных покрытий клетка берёт вид, которого вокруг больше (по четырём ближним
    // тайлам, место чуть сдвинуто шумом): углы срезаны, край рваный.
    if (this.kinds.length < KW * KH) this.kinds = new Uint8Array(KW * KH);
    const kinds = this.kinds;
    const kind = (tx: number, ty: number): number => (tx < 0 || ty < 0 || tx >= w || ty >= h ? 0 : KIND[tiles[ty * w + tx]]);
    const u0 = tx0 * n - PAD;
    const v0 = ty0 * n - PAD;
    for (let j = 0; j < KH; j++) {
      const gy = v0 + j;
      const ty = Math.floor(gy / n);
      let was = NaN;
      let own = 0;
      let mixed = false;
      for (let i = 0; i < KW; i++) {
        const gx = u0 + i;
        const tx = Math.floor(gx / n);
        if (tx !== was) {
          was = tx;
          own = kind(tx, ty);
          mixed = false;
          if (own) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            const k = kind(tx + dx, ty + dy);
            if (k && k !== own) mixed = true;
          }
        }
        let k = own;
        if (mixed) {
          const u = gx * step * 5;
          const v = gy * step * 5;
          const fx = (gx + 0.5 + ((at(u + 91, v + 17) - 0.5) * 2 * S.ragged) / cell) / n - 0.5;
          const fy = (gy + 0.5 + ((at(u + 23, v + 151) - 0.5) * 2 * S.ragged) / cell) / n - 0.5;
          const cx = Math.floor(fx);
          const cy = Math.floor(fy);
          const ax = fx - cx;
          const ay = fy - cy;
          const k00 = kind(cx, cy) || own;
          const k10 = kind(cx + 1, cy) || own;
          const k01 = kind(cx, cy + 1) || own;
          const k11 = kind(cx + 1, cy + 1) || own;
          let most = 0;
          for (let q = WASTE; q <= WATER; q++) {
            const sum = (k00 === q ? (1 - ax) * (1 - ay) : 0) + (k10 === q ? ax * (1 - ay) : 0) + (k01 === q ? (1 - ax) * ay : 0) + (k11 === q ? ax * ay : 0);
            if (sum > most) {
              most = sum;
              k = q;
            }
          }
        }
        kinds[j * KW + i] = k;
      }
    }

    // Глубина в углах тайлов    // Глубина в углах тайлов: тайлов до берега, пирса или набережной (плотина и скалы — не в счёт, там глубоко).
    const cols = tx1 - tx0 + 2;
    if (sea) {
      const rows = ty1 - ty0 + 2;
      if (this.depth.length < cols * rows) this.depth = new Float32Array(cols * rows);
      const R = Math.ceil(S.depth);
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        let best = R;
        for (let dy = -R; dy < R; dy++) for (let dx = -R; dx < R; dx++) {
          const t = this.map.tileAt(tx0 + c + dx, ty0 + r + dy);
          if (t === T.WATER || t === T.DAM || t === T.ROCK) continue;
          best = Math.min(best, Math.hypot(dx < 0 ? -dx - 1 : dx, dy < 0 ? -dy - 1 : dy));
        }
        this.depth[r * cols + c] = best;
      }
    }

    const img = new ImageData(W, H);
    const px = img.data;
    let over: Uint8ClampedArray | null = null;
    let overImg: ImageData | null = null;
    const [fr, fg, fb, fa] = S.foam;
    for (let j = 0; j < H; j++) {
      const v = (v0 + PAD + j) * step;
      for (let i = 0; i < W; i++) {
        const q = (j + PAD) * KW + i + PAD;
        const k = kinds[q];
        if (!k) continue;
        const u = (u0 + PAD + i) * step;
        // Крупные пятна, мелкие и крупинка на клетку.
        const big = at(u, v) - 0.5;
        const fine = at(((u * 5) >> 1) + 33, ((v * 5) >> 1) + 77) - 0.5;
        const grain = (((Math.imul(u, 0x27d4eb2d) ^ Math.imul(v, 0x165667b1)) >>> 13) & 255) / 255 - 0.5;
        const tone = big * 2.2 + fine * 1.1 + grain * S.grain;
        const m = Math.max(0, Math.min(TONES - 1, Math.round((tone * 0.5 + 0.5) * (TONES - 1)))) * 3;
        let r: number;
        let g: number;
        let b: number;
        const a = this.ramps[k];
        if (k === WATER) {
          const fx = i / n;
          const fy = j / n;
          const cx = Math.floor(fx);
          const cy = Math.floor(fy);
          const tx = fx - cx;
          const ty = fy - cy;
          const D = this.depth;
          const d0 = D[cy * cols + cx] * (1 - tx) + D[cy * cols + cx + 1] * tx;
          const d1 = D[(cy + 1) * cols + cx] * (1 - tx) + D[(cy + 1) * cols + cx + 1] * tx;
          const e = Math.max(0, Math.min(1, (d0 * (1 - ty) + d1 * ty + big * 1.6) / S.depth));
          const deep = e * e * (3 - 2 * e);
          const z = this.ramps[k + 1];
          r = z[m] + (a[m] - z[m]) * deep;
          g = z[m + 1] + (a[m + 1] - z[m + 1]) * deep;
          b = z[m + 2] + (a[m + 2] - z[m + 2]) * deep;
          if (dryNear(kinds, q, KW, 1)) {
            r += (fr - r) * fa;
            g += (fg - g) * fa;
            b += (fb - b) * fa;
          }
        } else {
          // Песок и земля у самой воды — мокрые.
          const wet = sea && (kinds[q - 1] === WATER || kinds[q + 1] === WATER || kinds[q - KW] === WATER || kinds[q + KW] === WATER || kinds[q - 2] === WATER || kinds[q + 2] === WATER || kinds[q - KW * 2] === WATER || kinds[q + KW * 2] === WATER) ? S.damp : 1;
          r = a[m] * wet;
          g = a[m + 1] * wet;
          b = a[m + 2] * wet;
        }
        const o = (j * W + i) * 4;
        px[o] = r;
        px[o + 1] = g;
        px[o + 2] = b;
        px[o + 3] = 255;
        // Текстуры лягут по тайлам: вода на песке — поверх них, песок на воде — со своей.
        if ((k === WATER) === (KIND[tiles[(ty0 + Math.floor(j / n)) * w + tx0 + Math.floor(i / n)]] === WATER)) continue;
        if (!over) over = (overImg = new ImageData(W, H)).data;
        if (k !== WATER) {
          const t = this.texture((u0 + PAD + i) * cell, (v0 + PAD + j) * cell);
          const [tr, tg, tb] = t > 0 ? MATERIALS.light : MATERIALS.dark;
          const ta = Math.min(1, Math.abs(t));
          r += (tr - r) * ta;
          g += (tg - g) * ta;
          b += (tb - b) * ta;
        }
        over[o] = r;
        over[o + 1] = g;
        over[o + 2] = b;
        over[o + 3] = 255;
      }
    }
    put((this.canvas ??= document.createElement('canvas')), img, ctx, x0, y0, x1, y1);
    if (!overImg) return;
    this.spill = true;
    const top = (this.top ??= document.createElement('canvas'));
    top.width = W;
    top.height = H;
    top.getContext('2d')!.putImageData(overImg, 0, 0);
  }

  /** После текстур: вода, зашедшая на песок, и песок на месте воды (последний кусок paint, та же рамка холста). */
  shoreline(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
    if (this.spill && this.top) stretch(this.top, ctx, x0, y0, x1, y1);
  }

  /** Текстура земли в точке мира: доля светлого (+) или тёмного (−), как в materialSheet. */
  private texture(x: number, y: number): number {
    const { size: n, strength } = MATERIALS.defs.dirt;
    let d = this.dirt;
    if (!d) {
      d = this.dirt = new Float32Array(n * n);
      let mean = 0;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) mean += d[j * n + i] = materialAt('dirt', i, j);
      mean /= n * n;
      for (let i = 0; i < d.length; i++) {
        const k = d[i] - mean;
        d[i] = k * strength * (k > 0 ? 0.42 : 1);
      }
    }
    return d[(((y % n) + n) % n) * n + (((x % n) + n) % n)];
  }
}

function put(cv: HTMLCanvasElement, img: ImageData, ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
  cv.width = img.width;
  cv.height = img.height;
  cv.getContext('2d')!.putImageData(img, 0, 0);
  stretch(cv, ctx, x0, y0, x1, y1);
}

function stretch(cv: HTMLCanvasElement, ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
  const smooth = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(cv, 0, 0, cv.width, cv.height, x0, y0, x1 - x0, y1 - y0);
  ctx.imageSmoothingEnabled = smooth;
}

/** Рядом с водой (клетка q, на d клеток в сторону) — земля, песок или трава. */
function dryNear(kinds: Uint8Array, q: number, w: number, d: number): boolean {
  const dry = (k: number): boolean => k !== 0 && k !== WATER;
  return dry(kinds[q - d]) || dry(kinds[q + d]) || dry(kinds[q - w * d]) || dry(kinds[q + w * d]);
}
