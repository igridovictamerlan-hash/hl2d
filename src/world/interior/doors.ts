import { DOOR_LOOK } from '../../config/doorLook';
import { INTERIOR } from '../../config/interiorLook';
import { TS, type Ctx, type Rect } from './model';
import { P, shade } from './paint';

/** Двери макета: деревянные распашные, железные раздвижные с огоньком замка и решётки. Краски — у кисти (House.doorPalette). */
const FACE = INTERIOR.face;

/** Створка двери: от петли (hx, hy) до края (ex, ey), высотой z — лицом к нам, когда повёрнута поперёк взгляда. */
function leaf(g: Ctx, hx: number, hy: number, ex: number, ey: number, z: number): void {
  g.lineWidth = P.lw; g.strokeStyle = P.line;
  g.fillStyle = P.shadow; g.beginPath(); g.moveTo(hx, hy); g.lineTo(ex, ey); g.lineTo(ex + 2.4, ey + 2.2); g.lineTo(hx + 2.4, hy + 2.2); g.fill();
  if (z > 0.4) { g.fillStyle = shade(P.door, -0.08); g.beginPath(); g.moveTo(hx, hy); g.lineTo(ex, ey); g.lineTo(ex, ey - z); g.lineTo(hx, hy - z); g.closePath(); g.fill(); g.stroke(); }
  // Верхнее ребро — толщиной 1,7.
  const n = Math.hypot(ex - hx, ey - hy) || 1;
  const [px, py] = [(-(ey - hy) / n) * 0.85, ((ex - hx) / n) * 0.85];
  g.fillStyle = P.door; g.beginPath(); g.moveTo(hx + px, hy + py - z); g.lineTo(ex + px, ey + py - z); g.lineTo(ex - px, ey - py - z); g.lineTo(hx - px, hy - py - z); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = P.brass; g.beginPath(); g.arc(hx + (ex - hx) * 0.86, hy + (ey - hy) * 0.86 - z * 0.5, 0.75, 0, 7); g.fill();
}

/** Что занимает на картинке дверь d, px мира: закрытая — проём, открытая (ajar) — ещё и ход створок. */
export function doorBox(d: Rect, ajar: boolean): { x0: number; y0: number; x1: number; y1: number } {
  const m = 5 + (ajar ? (Math.max(d.w, d.h) * TS) / 2 : 0);
  return { x0: d.x * TS - m, y0: d.y * TS - m - FACE, x1: (d.x + d.w) * TS + m, y1: (d.y + d.h) * TS + m };
}

/** Распашная дверь дома: open 0..1, side 1 — на юг или восток, −1 — на север или запад; выбитая висит на петле. */
export function drawDoor(g: Ctx, d: Rect & { axis: 'x' | 'y' }, open: number, dir: number, broken: boolean): void {
  const ang = (broken ? 0.62 : open) * 1.42;
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  if (d.axis === 'x') {
    const x = d.x * TS + 8;
    const L = (d.h * TS) / 2;
    const [y0, y1] = [d.y * TS, d.y * TS + d.h * TS];
    const z = FACE * 0.9 * s;
    leaf(g, x, y0, x + dir * L * s, y0 + L * c, z);
    if (!broken) leaf(g, x, y1, x + dir * L * s, y1 - L * c, z);
  } else {
    const y = d.y * TS + TS - 1;
    const L = (d.w * TS) / 2;
    const [x0, x1] = [d.x * TS, d.x * TS + d.w * TS];
    leaf(g, x0, y, x0 + L * c, y + dir * L * s * 0.8, FACE + 2);
    if (!broken) leaf(g, x1, y, x1 - L * c, y + dir * L * s * 0.8, FACE + 2);
  }
}

type Span = Rect & { axis: 'x' | 'y' };

/**
 * Железная дверь: две половины уходят в стены; в стене поперёк взгляда видна лицом, вдоль — сверху. lamp — огонёк на косяках
 * (закрыта, заперта, открыта); выбитая — одна половина перекошена, другой нет.
 */
export function drawGate(g: Ctx, d: Span, open: number, broken: boolean, locked: boolean): void {
  const [x, y, w, h] = [d.x * TS, d.y * TS, d.w * TS, d.h * TS];
  const D = DOOR_LOOK.iron;
  const Z = FACE + 2;
  g.lineWidth = P.lw; g.strokeStyle = P.line;
  const face = d.axis === 'y';
  const half = (face ? w : h) / 2;
  const base = y + TS - 1;
  for (const k of [0, 1]) {
    if (broken && k) continue;
    const n = half * (broken ? 0.7 : 1 - open);
    if (n < 0.4) continue;
    if (face) {
      const a = k ? x + w - n : x;
      const tilt = broken ? 1.8 : 0;
      g.fillStyle = P.shadow; g.fillRect(a, base, n, 2);
      g.fillStyle = P.metal; g.beginPath(); g.moveTo(a, base); g.lineTo(a + n, base + tilt); g.lineTo(a + n, base + tilt - Z); g.lineTo(a, base - Z); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = shade(P.metal, 0.22); g.fillRect(a, base - Z, n, 1.3);
      // Рёбра едут вместе со створкой; у стыка — полосатая кромка.
      const edge = k ? a : a + n;
      g.fillStyle = shade(P.metal, -0.28);
      for (let u = 5; u < n - 0.5; u += 4) g.fillRect((k ? edge + u : edge - u) - 0.3, base - Z + 2.4, 0.6, Z - 4.4);
      for (let q = 0; q < 4; q++) { g.fillStyle = D.stripe[(q + k) & 1]; g.fillRect(k ? edge : edge - 2, base + tilt - Z + 1.3 + (q * (Z - 1.6)) / 4, 2, (Z - 1.6) / 4); }
    } else {
      const a = k ? y + h - n : y;
      const cx = x + TS / 2;
      g.fillStyle = P.shadow; g.fillRect(cx + 2.4, a + 1, 2, n);
      g.fillStyle = P.metal; g.beginPath(); g.rect(cx - 2.4 + (broken ? 1.4 : 0), a, 4.8, n); g.fill(); g.stroke();
      g.fillStyle = shade(P.metal, 0.22); g.fillRect(cx - 2.2, a, 1.1, n);
      const edge = k ? a : a + n - 2;
      for (let q = 0; q < 3; q++) { g.fillStyle = D.stripe[(q + k) & 1]; g.fillRect(cx - 2.2 + q * 1.5, edge, 1.5, 2); }
    }
  }
  const c = broken ? P.dark : open > 0.5 ? D.lamp.open : locked ? D.lamp.locked : D.lamp.closed;
  const lamp = (u: number, t: number) => { g.fillStyle = P.dark; g.fillRect(u - 1.1, t - 1.1, 2.2, 2.2); g.fillStyle = c; g.fillRect(u - 0.7, t - 0.7, 1.4, 1.4); };
  if (face) { lamp(x - 2.2, base - Z + 3); lamp(x + w + 2.2, base - Z + 3); }
  else { lamp(x + TS / 2, y - 1.6); lamp(x + TS / 2, y + h + 1.6); }
}

/** Решётка: прутья в раме, целиком отъезжает за дальний косяк; выбитая — половина прутьев. */
export function drawGrate(g: Ctx, d: Span, open: number, broken: boolean): void {
  const [x, y, w, h] = [d.x * TS, d.y * TS, d.w * TS, d.h * TS];
  const Z = FACE + 2;
  const face = d.axis === 'y';
  const len = face ? w : h;
  const gone = len * (broken ? 0.45 : open);
  if (len - gone < 0.8) return;
  const base = y + TS - 1;
  g.lineWidth = P.lw; g.strokeStyle = P.line;
  if (face) {
    g.fillStyle = P.shadow; g.fillRect(x + gone, base, len - gone, 1.8);
    for (let u = gone + 1.6; u < len; u += 3.2) { g.fillStyle = P.metalD; g.fillRect(x + u - 0.7, base - Z, 1.5, Z); g.fillStyle = shade(P.metal, 0.2); g.fillRect(x + u - 0.7, base - Z, 0.5, Z); }
    g.fillStyle = P.metal; for (const t of [Z, Z * 0.52, 1.4]) { g.beginPath(); g.rect(x + gone, base - t, len - gone, 1.3); g.fill(); g.stroke(); }
  } else {
    const cx = x + TS / 2;
    g.fillStyle = P.shadow; g.fillRect(cx + 1.6, y + gone + 1, 2, len - gone);
    g.fillStyle = P.metal; g.beginPath(); g.rect(cx - 1.4, y + gone, 2.8, len - gone); g.fill(); g.stroke();
    g.fillStyle = P.metalD; for (let u = gone + 1.6; u < len; u += 3.2) g.fillRect(cx - 0.7, y + u - 0.7, 1.4, 1.4);
  }
}
