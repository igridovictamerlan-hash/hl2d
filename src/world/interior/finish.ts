import { INTERIOR } from '../../config/interiorLook';
import type { FloorLook, WallLook } from '../../config/finishes';
import { hash2 } from '../../core/rng';
import { P, shade } from './paint';
import { joined, type Ctx, type Rect } from './model';

/**
 * Отделка комнат: полы и лицевая сторона северных стен по материалам ремонта (config/finishes.ts). Рисунок привязан к
 * координатам мира — клетки и комнаты сходятся без швов, а два прохода дают одно и то же.
 */
type Floor = (g: Ctx, b: Rect, f: FloorLook, seed: number) => void;

/** Доски рядами шириной step: стыки вразбежку, волокно, у широких — гвозди. */
const boards = (step: number, len: number, gap: number, nails: boolean): Floor => (g, { x, y, w, h }, f, seed) => {
  for (let k = Math.floor(y / step); k * step < y + h; k++) {
    const off = hash2(k, 3, seed) % len;
    for (let j = Math.floor((x - off) / len); j * len + off < x + w; j++) {
      const v = hash2(k, j, seed);
      const bx = j * len + off;
      g.fillStyle = f.cols[v % f.cols.length]; g.fillRect(bx, k * step, len, step);
      g.fillStyle = 'rgba(0,0,0,0.055)';
      g.fillRect(bx + (v >>> 6) % 9, k * step + step * 0.32, len * 0.55, 0.3); g.fillRect(bx + (v >>> 10) % 14, k * step + step * 0.68, len * 0.4, 0.3);
      g.fillStyle = f.line; g.fillRect(bx, k * step, gap, step);
      if (nails) { g.fillRect(bx + 1.2, k * step + 1.8, 0.6, 0.6); g.fillRect(bx + 1.2, k * step + step - 2.2, 0.6, 0.6); }
    }
    g.fillStyle = f.line; g.fillRect(x, k * step, w, gap);
  }
};

/** Швы сетки s × s. */
function grid(g: Ctx, { x, y, w, h }: Rect, s: number, lw: number, line: string): void {
  g.fillStyle = line;
  for (let i = Math.floor(x / s); i * s < x + w; i++) g.fillRect(i * s, y, lw, h);
  for (let j = Math.floor(y / s); j * s < y + h; j++) g.fillRect(x, j * s, w, lw);
}

/** Клетки сетки s × s, которых касается b. */
function each(b: Rect, s: number, f: (i: number, j: number) => void): void {
  for (let j = Math.floor(b.y / s); j * s < b.y + b.h; j++) for (let i = Math.floor(b.x / s); i * s < b.x + b.w; i++) f(i, j);
}

const FLOORS: Record<FloorLook['kind'], Floor> = {
  boards: boards(5.334, 30, 0.35, false),
  planks: boards(8, 34, 0.55, true),
  parquet(g, { x, y, w, h }, f, seed) {
    // «Ёлочка»: планка 3 × 1 модуля; ряд сдвинут на модуль.
    const u = 4;
    const L = 3;
    g.strokeStyle = f.line; g.lineWidth = 0.32;
    for (let j = Math.floor(y / u) - L; j <= Math.ceil((y + h) / u); j++) for (let i = Math.floor(x / u) - L * 2; i <= Math.ceil((x + w) / u) + L; i++) {
      const m = (((i - j) % (2 * L)) + 2 * L) % (2 * L);
      if (m !== 0 && m !== 2 * L - 1) continue;
      g.fillStyle = shade(f.cols[hash2(i, j, seed) % f.cols.length], m ? -0.05 : 0);
      const [bw, bh] = m === 0 ? [L * u, u] : [u, L * u];
      g.fillRect(i * u, j * u, bw, bh); g.strokeRect(i * u, j * u, bw, bh);
    }
  },
  checker(g, b, f) {
    each(b, 8, (i, j) => { g.fillStyle = f.cols[(i + j) & 1]; g.fillRect(i * 8, j * 8, 8, 8); });
    grid(g, b, 8, 0.35, f.line);
  },
  tile(g, b, f, seed) {
    const s = 5.334;
    each(b, s, (i, j) => { g.fillStyle = f.cols[hash2(i, j, seed) % f.cols.length]; g.fillRect(i * s, j * s, s, s); });
    grid(g, b, s, 0.4, f.line);
  },
  metlakh(g, b, f, seed) {
    // Восьмиугольники с ромбами на стыках.
    each(b, 8, (i, j) => { g.fillStyle = shade(f.cols[0], (hash2(i, j, seed) % 3) * -0.025); g.fillRect(i * 8, j * 8, 8, 8); });
    grid(g, b, 8, 0.35, f.line);
    g.fillStyle = f.cols[1]; g.strokeStyle = f.line; g.lineWidth = 0.3;
    g.beginPath();
    each({ ...b, w: b.w + 8, h: b.h + 8 }, 8, (i, j) => { const [x, y] = [i * 8, j * 8]; g.moveTo(x, y - 2.1); g.lineTo(x + 2.1, y); g.lineTo(x, y + 2.1); g.lineTo(x - 2.1, y); g.closePath(); });
    g.fill(); g.stroke();
  },
  lino(g, b, f) {
    // Полотно с тиснёной клеткой.
    g.fillStyle = f.cols[0]; g.fillRect(b.x, b.y, b.w, b.h);
    g.fillStyle = f.cols[1];
    each(b, 8, (i, j) => { const [x, y] = [i * 8, j * 8]; if ((i + j) & 1) g.fillRect(x + 1.4, y + 1.4, 5.2, 5.2); else { g.fillRect(x + 3, y + 1, 2, 6); g.fillRect(x + 1, y + 3, 6, 2); } });
    g.fillStyle = f.line;
    for (let i = Math.floor(b.x / 48); i * 48 < b.x + b.w; i++) g.fillRect(i * 48, b.y, 0.4, b.h);
  },
  concrete(g, b, f, seed) {
    each(b, 32, (i, j) => { g.fillStyle = f.cols[hash2(i, j, seed) % f.cols.length]; g.fillRect(i * 32, j * 32, 32, 32); });
    each(b, 8, (i, j) => { const v = hash2(i, j, seed + 5); g.fillStyle = v & 1 ? 'rgba(0,0,0,0.07)' : 'rgba(255,255,255,0.08)'; g.fillRect(i * 8 + (v >>> 3) % 7, j * 8 + (v >>> 7) % 7, 0.9 + (v >>> 11) % 2, 0.7); });
    grid(g, b, 32, 0.55, f.line);
  },
  slabs(g, b, f, seed) {
    // Плиты камня с прожилками.
    const s = 16;
    each(b, s, (i, j) => { g.fillStyle = f.cols[hash2(i, j, seed) % f.cols.length]; g.fillRect(i * s, j * s, s, s); });
    // Все прожилки — одним росчерком.
    g.beginPath();
    each(b, s, (i, j) => {
      const v = hash2(i, j, seed);
      const [x, y] = [i * s, j * s];
      const a = (v >>> 4) % 14;
      g.moveTo(x + a, y); g.bezierCurveTo(x + a + 4, y + 5, x + a - 5, y + 9, x + ((v >>> 9) % 16), y + s);
      if (v & 16) { g.moveTo(x, y + ((v >>> 13) % 15)); g.quadraticCurveTo(x + 7, y + 3, x + 13, y + ((v >>> 17) % 15)); }
    });
    g.strokeStyle = f.line; g.globalAlpha = 0.45; g.lineWidth = 0.35; g.stroke(); g.globalAlpha = 1;
    grid(g, b, s, 0.45, f.line);
  },
  terrazzo(g, b, f, seed) {
    // Мозаичный бетон: каменная крошка и латунные жилки.
    g.fillStyle = f.cols[0]; g.fillRect(b.x, b.y, b.w, b.h);
    for (let c = 1; c < f.cols.length; c++) {
      g.fillStyle = f.cols[c];
      each(b, 5, (i, j) => { const v = hash2(i, j, seed + c * 17); if (v % 3) g.fillRect(i * 5 + ((v >>> 4) % 40) / 10, j * 5 + ((v >>> 9) % 40) / 10, 0.7 + ((v >>> 14) & 1) * 0.5, 0.7 + ((v >>> 15) & 1) * 0.4); });
    }
    grid(g, b, 48, 0.5, f.line);
  },
};

/** Пол одной отделки на клетках rects (они же — обрез рисунка). */
export function drawFloor(g: Ctx, rects: readonly Rect[], f: FloorLook, seed: number): void {
  for (const r of joined(rects)) {
    g.save(); g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip();
    FLOORS[f.kind](g, r, f, seed);
    g.restore();
  }
}

// ───────────────────────────── стены ─────────────────────────────

type Wall = (g: Ctx, r: Rect, w: WallLook, seed: number) => void;

/** Кафель в прямоугольнике r: плитка 4 × 3,3. */
function tiling(g: Ctx, r: Rect, line: string, top: number): void {
  g.fillStyle = line;
  for (let u = Math.floor(r.x / 4) * 4; u < r.x + r.w; u += 4) g.fillRect(u, r.y, 0.32, r.h);
  for (let k = top; k < r.y + r.h; k += 3.3) if (k >= r.y) g.fillRect(r.x, k, r.w, 0.32);
}

const WALLS: Record<WallLook['kind'], Wall> = {
  plain(g, r, w, seed) {
    // Неровности побелки.
    g.fillStyle = w.ink;
    for (let i = Math.floor(r.x / 8); i * 8 < r.x + r.w; i++) { const v = hash2(i, r.y, seed); g.globalAlpha = 0.4; g.fillRect(i * 8 + (v % 5), r.y + 1 + ((v >>> 4) % 5), 1.6 + ((v >>> 8) % 3), 0.5); }
    g.globalAlpha = 1;
  },
  stripes(g, r, w) {
    g.fillStyle = w.ink;
    for (let i = Math.floor(r.x / 4); i * 4 < r.x + r.w; i++) { g.fillRect(i * 4, r.y, 1.7, r.h); g.fillRect(i * 4 + 2.7, r.y, 0.35, r.h); }
  },
  floral(g, r, w) {
    // Букетики в шахматном порядке: цветок и два листа.
    for (let i = Math.floor(r.x / 4) - 1; i * 4 < r.x + r.w + 4; i++) for (let k = 0; k < 3; k++) {
      const [x, y] = [i * 4 + (k & 1 ? 2 : 0), r.y + 1.7 + k * 3.1];
      g.fillStyle = w.ink2 ?? w.ink; g.fillRect(x - 1.2, y + 0.5, 0.9, 0.5); g.fillRect(x + 0.4, y + 0.8, 0.9, 0.5);
      g.fillStyle = w.ink; g.fillRect(x - 0.75, y - 0.55, 1.5, 0.75); g.fillRect(x - 0.4, y - 0.9, 0.75, 1.5);
    }
  },
  damask(g, r, w) {
    // Штоф: медальоны вразбежку.
    g.fillStyle = w.ink;
    for (let i = Math.floor(r.x / 5) - 1; i * 5 < r.x + r.w + 5; i++) for (let k = 0; k < 2; k++) {
      const [x, y] = [i * 5 + (k ? 2.5 : 0), r.y + 2.4 + k * 4.2];
      g.beginPath(); g.moveTo(x, y - 2.2); g.quadraticCurveTo(x + 2.3, y - 0.6, x + 0.5, y + 2); g.lineTo(x - 0.5, y + 2); g.quadraticCurveTo(x - 2.3, y - 0.6, x, y - 2.2); g.fill();
      g.fillRect(x + 2.1, y + 1.2, 0.7, 0.7);
    }
  },
  tile(g, r, w) { tiling(g, r, w.ink, r.y); },
  brick(g, r, w, seed) {
    for (let k = 0; k * 2.5 < r.h; k++) for (let i = Math.floor(r.x / 6) - 1; i * 6 < r.x + r.w; i++) {
      const v = hash2(i, k + r.y, seed);
      g.fillStyle = shade(w.base, ((v % 5) - 2) * 0.05); g.fillRect(i * 6 + (k & 1 ? 3 : 0), r.y + k * 2.5, 6, 2.5);
      g.fillStyle = w.ink; g.fillRect(i * 6 + (k & 1 ? 3 : 0), r.y + k * 2.5, 0.45, 2.5);
    }
    g.fillStyle = w.ink; for (let k = 0; k * 2.5 < r.h; k++) g.fillRect(r.x, r.y + k * 2.5, r.w, 0.45);
  },
  boards(g, r, w, seed) {
    for (let i = Math.floor(r.x / 4); i * 4 < r.x + r.w; i++) {
      const v = hash2(i, r.y, seed);
      g.fillStyle = shade(w.base, ((v % 5) - 2) * 0.04); g.fillRect(i * 4, r.y, 4, r.h);
      g.fillStyle = w.ink; g.fillRect(i * 4, r.y, 0.45, r.h);
      g.globalAlpha = 0.5; g.fillRect(i * 4 + 1.4 + ((v >>> 4) % 2), r.y + ((v >>> 6) % 6), 0.3, 3.4); g.globalAlpha = 1;
    }
  },
  concrete(g, r, w, seed) {
    g.fillStyle = w.ink;
    for (let i = Math.floor(r.x / 32); i * 32 < r.x + r.w; i++) { g.fillRect(i * 32, r.y, 0.5, r.h); for (const u of [3, 29]) for (const t of [2, 7]) g.fillRect(i * 32 + u, r.y + t, 0.7, 0.7); }
    g.globalAlpha = 0.35;
    for (let i = Math.floor(r.x / 6); i * 6 < r.x + r.w; i++) { const v = hash2(i, r.y, seed); g.fillRect(i * 6 + (v % 5), r.y + ((v >>> 4) % 8), 1.2, 0.4); }
    g.globalAlpha = 1;
  },
  news(g, r, w, seed) {
    // Газетные листы внахлёст: столбцы, заголовок, снимок.
    for (let i = Math.floor(r.x / 9) - 1; i * 9 < r.x + r.w; i++) for (let k = 0; k < 2; k++) {
      const v = hash2(i, k + r.y, seed);
      const [x, y] = [i * 9 + (k ? 3.5 : 0) + ((v >>> 3) % 3) * 0.5, r.y + k * 5.2 - 0.4];
      g.fillStyle = shade(w.base, [0.12, 0, -0.07, 0.05][v & 3]); g.fillRect(x, y, 9.4, 5.6);
      g.fillStyle = w.ink; g.fillRect(x + 1, y + 0.8, 4 + ((v >>> 8) % 3), 0.7);
      g.globalAlpha = 0.55;
      for (let q = 0; q < 4; q++) { g.fillRect(x + 1, y + 2 + q * 0.8, 3, 0.35); if (v & 64 || q > 2) g.fillRect(x + 5, y + 2 + q * 0.8, 3, 0.35); }
      if (!(v & 64)) g.fillRect(x + 5, y + 1.9, 3, 2.1);
      g.globalAlpha = 1;
      g.fillStyle = 'rgba(60,44,24,0.28)'; g.fillRect(x, y, 0.3, 5.6);
    }
  },
  slabs(g, r, w, seed) {
    // Каменные плиты во всю высоту стены.
    for (let i = Math.floor(r.x / 16); i * 16 < r.x + r.w; i++) {
      const v = hash2(i, r.y, seed);
      g.fillStyle = shade(w.base, ((v % 3) - 1) * 0.035); g.fillRect(i * 16, r.y, 16, r.h);
      g.fillStyle = w.ink; g.fillRect(i * 16, r.y, 0.5, r.h);
      g.strokeStyle = w.ink; g.lineWidth = 0.35; g.globalAlpha = 0.6;
      const a = 2 + ((v >>> 5) % 10);
      g.beginPath(); g.moveTo(i * 16 + a, r.y); g.quadraticCurveTo(i * 16 + a + 5, r.y + 4, i * 16 + ((v >>> 9) % 15), r.y + r.h); g.stroke();
      g.globalAlpha = 1;
    }
  },
};

/** Лицевая сторона северной стены на прямоугольнике r (во всю высоту стены): материал, низ, карниз, плинтус, тень под срезом. */
export function drawWall(g: Ctx, r: Rect, w: WallLook, seed: number): void {
  const { x, y } = r;
  g.save(); g.beginPath(); g.rect(x, y, r.w, r.h); g.clip();
  g.fillStyle = w.base; g.fillRect(x, y, r.w, r.h);
  WALLS[w.kind](g, r, w, seed);
  const L = w.low;
  if (L) {
    const t = y + r.h - L.h;
    g.fillStyle = L.color; g.fillRect(x, t, r.w, L.h);
    if (L.kind === 'tile') tiling(g, { x, y: t, w: r.w, h: L.h }, L.line, t);
    else if (L.kind === 'panel') {
      // Филёнки по 8 px: рамка и свет по верхней кромке.
      for (let u = Math.floor(x / 8) * 8; u < x + r.w; u += 8) {
        g.fillStyle = shade(L.color, -0.14); g.fillRect(u + 1.3, t + 1.2, 5.4, L.h - 3);
        g.fillStyle = shade(L.color, 0.1); g.fillRect(u + 1.7, t + 1.6, 4.6, L.h - 3.8);
      }
      g.fillStyle = shade(L.color, 0.16); g.fillRect(x, t, r.w, 0.5);
    }
    g.fillStyle = L.line; g.fillRect(x, t - 0.45, r.w, 0.55);
  }
  if (w.trim) { g.fillStyle = w.trim; g.fillRect(x, y, r.w, 1.2); g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(x, y + 1.2, r.w, 0.35); }
  g.fillStyle = w.skirt; g.fillRect(x, y + r.h - 1.3, r.w, 1.3);
  g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(x, y + r.h - 1.3, r.w, 0.35);
  const gr = g.createLinearGradient(0, y, 0, y + 3.4); gr.addColorStop(0, P.ao); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(x, y, r.w, 3.4);
  g.restore();
}

// ───────────────────────────── износ ─────────────────────────────

/** Ломаная трещина от (x, y) на len px, книзу или вбок. */
function crack(g: Ctx, x: number, y: number, len: number, v: number, down: boolean): void {
  g.strokeStyle = INTERIOR.wear.crack; g.lineWidth = 0.35;
  g.beginPath(); g.moveTo(x, y);
  for (let k = 1; k <= 4; k++) { const j = (((v >>> (k * 3)) & 7) - 3.5) * 0.45; const t = (len * k) / 4; g.lineTo(down ? x + j : x + t, down ? y + t : y + j); }
  g.stroke();
}

/** Облезлая стена на клетке: отставшие обои или краска, отбитая плитка, трещина, потёк. */
export function wearWall(g: Ctx, r: Rect, w: WallLook, wear: number, v: number): void {
  const K = INTERIOR.wear;
  if ((v % 1000) / 1000 >= wear * K.wall * 2) return;
  const x = r.x + 2 + ((v >>> 10) % Math.max(1, Math.floor(r.w - 9)));
  g.save(); g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip();
  const soft = w.kind === 'stripes' || w.kind === 'floral' || w.kind === 'damask' || w.kind === 'news';
  const how = (v >>> 16) & 3;
  if (soft && how < 2) {
    // Отставший край обоев: штукатурка с дранкой и завиток бумаги.
    const pw = 4 + ((v >>> 18) % 4);
    const ph = 3 + ((v >>> 21) % 3);
    g.beginPath(); g.moveTo(x, r.y); g.lineTo(x + pw, r.y); g.lineTo(x + pw - 1.2, r.y + ph * 0.7); g.lineTo(x + pw * 0.45, r.y + ph); g.lineTo(x + 0.8, r.y + ph * 0.55); g.closePath();
    g.fillStyle = K.plaster; g.fill();
    g.save(); g.clip(); g.fillStyle = K.lath; for (let k = 1; k < ph; k += 1.5) g.fillRect(x, r.y + k, pw, 0.35); g.restore();
    g.beginPath(); g.moveTo(x + 0.8, r.y + ph * 0.55); g.lineTo(x + pw * 0.45, r.y + ph); g.lineTo(x + pw * 0.3, r.y + ph + 1.4); g.lineTo(x, r.y + ph * 0.9); g.closePath();
    g.fillStyle = shade(w.base, 0.35); g.fill(); g.strokeStyle = K.crack; g.lineWidth = 0.25; g.stroke();
  } else if (w.kind === 'tile' || w.low?.kind === 'tile') {
    // Нет плитки-другой.
    const t = w.kind === 'tile' ? r.y : r.y + r.h - w.low!.h;
    g.fillStyle = K.plaster;
    const u = Math.floor(x / 4) * 4 + 0.32;
    g.fillRect(u, t + 0.32, 3.68, 2.98); if (v & 4096) g.fillRect(u + 4, t + 0.32, 3.68, 2.98);
  } else if (how === 2 || w.kind === 'boards') {
    // Потёк от потолка.
    const gr = g.createLinearGradient(0, r.y, 0, r.y + r.h); gr.addColorStop(0, 'rgba(64,44,20,0.34)'); gr.addColorStop(1, 'rgba(64,44,20,0)');
    g.fillStyle = gr; g.fillRect(x, r.y, 3 + ((v >>> 20) & 3), r.h);
  } else if (w.kind !== 'brick') {
    // Скол краски и трещина.
    const t = r.y + r.h - (w.low ? w.low.h - 0.6 : 5);
    g.fillStyle = K.plaster; g.beginPath(); g.moveTo(x, t); g.lineTo(x + 2.6, t - 0.5); g.lineTo(x + 3.8, t + 1.2); g.lineTo(x + 2.2, t + 2.4); g.lineTo(x + 0.3, t + 1.8); g.closePath(); g.fill();
    crack(g, x + 1, r.y + 0.5, r.h * 0.5, v, true);
  } else crack(g, x + 1, r.y + 0.5, r.h * 0.8, v, true);
  g.restore();
}

/** Затёртый пол на клетке: потемневшая доска, трещина по плите, у запущенных (wear от 2) — въевшееся пятно. */
export function wearFloor(g: Ctx, r: Rect, f: FloorLook, wear: number, v: number): void {
  const K = INTERIOR.wear;
  if ((v % 1000) / 1000 >= wear * K.floor * 2) return;
  const x = r.x + 2 + ((v >>> 10) % 11);
  const y = r.y + 2 + ((v >>> 14) % 11);
  const wood = f.kind === 'boards' || f.kind === 'planks' || f.kind === 'parquet';
  if (wood && (v >>> 18) % 3 === 0) {
    // Потемневшая доска со щелью.
    const s = f.kind === 'planks' ? 8 : f.kind === 'boards' ? 5.334 : 4;
    const w = 8 + ((v >>> 20) & 7);
    const top = Math.floor(y / s) * s;
    g.fillStyle = 'rgba(16,8,2,0.26)'; g.fillRect(x, top, w, s);
    g.fillStyle = 'rgba(8,4,0,0.55)'; g.fillRect(x, top, w, 0.7);
  } else if (!wood && (v >>> 18) % 3 === 0) crack(g, x, y, 9, v, (v & 64) > 0);
  else if (wear > 1 && (v >>> 18) % 3 === 1) {
    const R = 6 + ((v >>> 20) & 7);
    const gr = g.createRadialGradient(x, y, 0, x, y, R);
    gr.addColorStop(0, K.stain); gr.addColorStop(0.7, K.stain); gr.addColorStop(1, 'rgba(48,32,16,0)');
    g.fillStyle = gr; g.fillRect(x - R, y - R, R * 2, R * 2);
  }
}
