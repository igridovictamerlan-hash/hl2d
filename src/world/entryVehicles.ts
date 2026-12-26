/** Автобус и грузовик въездного КПП: кузов из коробок в ¾, повёрнут на любой угол. Описание — docs/entry.md («Рисунок»). */
import type { View } from '../core/Camera';
import type { Vec2 } from '../core/math';
import type { Vehicle, VehicleKind } from '../systems/EntryTraffic';
import { ENTRY_LOOK as L } from '../config/entry';
import { ENTRY_TRAFFIC as V } from '../config/entryWork';
import { FONT, fill, pen, seg, type Ctx } from './propSheet';

type Face = 'front' | 'back' | 'left' | 'right';
/** Коробка кузова: вдоль (u: нос — плюс) и поперёк (w: правый борт — плюс) от середины, высота z; роспись граней и крыши. */
interface Box {
  u0: number; u1: number; w0: number; w1: number; z0: number; z1: number;
  color: string; top: string;
  /** Крыша: (0, 0) — корма у левого борта, u — к носу. Грань: (0, 0) — левый верх, если смотреть на неё. */
  paintTop?: (g: Ctx, len: number, wid: number) => void;
  paint?: (g: Ctx, face: Face, len: number, h: number, lit: boolean) => void;
}

const shade = (c: string, k: number): string => {
  const n = parseInt(c.slice(1), 16);
  const f = (v: number): number => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
};

/** Стекло, решётка, фары, бампер — морда машины шириной w, высотой h. */
function nose(g: Ctx, w: number, h: number, lit: boolean, glass = true): void {
  if (glass) {
    fill(g, L.line, 3, 1.5, w - 6, 8.5);
    for (const x of [4, w / 2 + 0.6]) {
      fill(g, L.bus.glass, x, 2.3, w / 2 - 4.6, 6.8);
      fill(g, 'rgba(255,255,255,0.35)', x + 1, 2.9, 7, 5);
    }
  }
  for (const x of [3, w - 10]) fill(g, lit ? '#fff3c0' : '#f2dc8c', x, h - 9.5, 7, 4.4);
  fill(g, '#23292a', 14, h - 9.6, w - 28, 4.8);
  fill(g, '#2b2f30', 0, h - 3.4, w, 3.4);
}

const BAGS = [[34, 6, 17, 11, '#7a5230'], [36, 25, 15, 12, '#54412f'], [54, 9, 13, 10, '#6b2f2a'], [56, 26, 17, 9, '#8b7347'], [82, 7, 18, 12, '#5d4a34'], [84, 28, 14, 11, '#7a5230'], [104, 14, 20, 9, '#4a5a63']] as const;

const BODY: Readonly<Record<VehicleKind, readonly Box[]>> = {
  bus: [
    {
      u0: -76, u1: 76, w0: -25, w1: 25, z0: 4, z1: 33, color: L.bus.side, top: L.bus.top,
      paintTop: (g, len, wid) => {
        for (const k of [12, 66, 128]) {
          fill(g, L.line, k, 17, 12, 16);
          fill(g, '#7c8788', k + 1, 18, 10, 14);
          fill(g, '#c1cac9', k + 1, 18, 2, 14);
        }
        for (const [x, y, a, b, c] of BAGS) {
          fill(g, L.line, x - 0.8, y - 0.8, a + 1.6, b + 1.6);
          fill(g, c, x, y, a, b);
          fill(g, 'rgba(255,240,210,0.28)', x, y, a, 1.6);
        }
        pen(g, 'rgba(30,24,18,0.8)', 1);
        for (const k of [46, 92]) seg(g, k, 2, k + 4, wid - 2);
        fill(g, L.bus.dark, 0, 0, len, 2.4);
        fill(g, L.bus.dark, 0, wid - 2.4, len, 2.4);
      },
      paint: (g, face, len, h, lit) => {
        if (face === 'front') {
          g.save();
          g.translate(0, 8);
          nose(g, len, h - 8, lit);
          g.restore();
          fill(g, L.line, 6, 0.6, len - 12, 7.6);
          g.font = `bold 6.4px ${FONT}`;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillStyle = '#e8c96a';
          g.fillText(L.bus.text, len / 2, 4.6);
        } else if (face === 'back') {
          fill(g, L.line, 8, 2, len - 16, 9);
          fill(g, L.bus.glass, 9, 3, len - 18, 7);
          for (const x of [2, len - 7]) fill(g, '#b8402f', x, h - 9, 5, 4);
        } else {
          for (let x = 8; x < len - 12; x += 17) {
            fill(g, L.line, x, 2, 14, 9);
            fill(g, lit ? '#e8cf8a' : L.bus.glass, x + 1, 3, 12, 7);
          }
          fill(g, L.bus.dark, 0, h - 7, len, 2);
        }
      },
    },
  ],
  truck: [
    { u0: -70, u1: 70, w0: -21, w1: 21, z0: 3, z1: 10, color: '#2b2f30', top: '#3a4038' },
    {
      u0: -70, u1: 22, w0: -24, w1: 24, z0: 9, z1: 34, color: L.truck.tent[0], top: L.truck.tent[0],
      paintTop: (g, len, wid) => {
        for (let k = 2; k < len; k += 20) {
          fill(g, L.truck.tent[1], k, 0, 2.2, wid);
          fill(g, L.truck.tent[2], k + 2.2, 0, 1.4, wid);
        }
      },
      paint: (g, face, len, h) => {
        if (face === 'back') {
          fill(g, L.truck.tent[1], len / 2 - 1, 0, 2, h);
          for (const x of [2, len - 7]) fill(g, '#b8402f', x, h - 4, 5, 3);
          return;
        }
        if (face !== 'front') for (let k = 2; k < len; k += 20) fill(g, L.truck.tent[1], k, 0, 2, h - 6);
        fill(g, L.truck.dark, 0, h - 6, len, 6);
      },
    },
    {
      u0: 28, u1: 70, w0: -23, w1: 23, z0: 6, z1: 27, color: L.truck.side, top: '#5d6b53',
      paintTop: (g, len, wid) => {
        fill(g, L.truck.dark, 9, 13, 14, wid - 26);
        fill(g, 'rgba(255,255,255,0.14)', 1, 1, len - 2, 2);
      },
      paint: (g, face, len, h, lit) => {
        if (face === 'front') nose(g, len, h, lit);
        else if (face !== 'back') {
          const x = face === 'right' ? 18 : 6;
          fill(g, L.line, x, 2, 17, 9);
          fill(g, L.bus.glass, x + 1, 3, 15, 7);
          pen(g, 'rgba(20,24,18,0.7)', 1);
          seg(g, x - 3, 1, x - 3, h - 2);
        }
      },
    },
  ],
};
/** Колёса: вдоль, половина колеи. */
const WHEELS: Readonly<Record<VehicleKind, readonly number[]>> = { bus: [-50, 44], truck: [-54, -34, 48] };

/** Низ машины на экране — глубина среди людей. */
export function vehicleBase(q: Vehicle): number {
  const D = V[q.kind];
  return q.y + Math.abs(Math.sin(q.ang)) * D.l * 0.5 + Math.abs(Math.cos(q.ang)) * D.w * 0.5;
}

/** Свод тоннеля: внутри него машину видно, выше — скала. */
function clipTunnel(g: Ctx, t: Vec2, only: boolean): void {
  const w = 122;
  g.beginPath();
  if (!only) g.rect(t.x - 400, t.y + 41, 2400, 1600);
  g.moveTo(t.x + 11, t.y + 41.5);
  g.lineTo(t.x + 11, t.y + 20);
  g.quadraticCurveTo(t.x + w / 2, t.y - 4, t.x + w - 11, t.y + 20);
  g.lineTo(t.x + w - 11, t.y + 41.5);
  g.closePath();
  g.clip();
}

/** Нарисовать машину q: tunnel — левый верх портала, lit — горят фары и окна, honk — сигналит. */
export function drawVehicle(g: Ctx, v: View, q: Vehicle, tunnel: Vec2, lit: boolean, honk: boolean): void {
  const s = v.scale;
  const R = V[q.kind].l;
  if ((q.x + R - v.left) * s < 0 || (q.y + R - v.top) * s < 0 || (q.x - R - v.left) * s > v.width || (q.y - R - v.top) * s > v.height) return;
  const c = Math.cos(q.ang);
  const n = Math.sin(q.ang);
  const px = (u: number, w: number): number => q.x + u * c - w * n;
  const py = (u: number, w: number): number => q.y + u * n + w * c;
  g.save();
  g.setTransform(s, 0, 0, s, -v.left * s, -v.top * s);
  // У самого портала — только то, что вышло из скалы.
  const deep = q.y - R * 0.5 < tunnel.y + 60 && q.x < tunnel.x + 130;
  if (deep) clipTunnel(g, tunnel, false);
  const D = V[q.kind];
  // Тень: пятно под кузовом, вправо-вниз.
  g.save();
  g.translate(q.x + 4, q.y + 5);
  g.rotate(q.ang);
  fill(g, L.shade, -D.l / 2, -D.w / 2, D.l, D.w);
  g.restore();
  // Колёса торчат из-под бортов.
  for (const u of WHEELS[q.kind]) for (const w of [-1, 1]) {
    g.save();
    g.translate(px(u, w * (D.w / 2 - 1)), py(u, w * (D.w / 2 - 1)) - 1);
    g.rotate(q.ang);
    fill(g, '#14110e', -10, -3.5, 20, 7);
    g.restore();
  }
  const boxes = BODY[q.kind].map((b) => ({ b, y: py((b.u0 + b.u1) / 2, 0) + b.z0 * 0.01 })).sort((a, b) => a.y - b.y || a.b.z0 - b.b.z0);
  // Рама — всегда снизу.
  if (q.kind === 'truck') boxes.sort((a, b) => Number(b.b.z0 < 6 && b.b.u0 === -70) - Number(a.b.z0 < 6 && a.b.u0 === -70));
  for (const { b } of boxes) {
    const len = b.u1 - b.u0;
    const wid = b.w1 - b.w0;
    const h = b.z1 - b.z0;
    // Грани, обращённые к зрителю (внешняя нормаль — вниз по экрану): от левого края к правому.
    const faces: [Face, number, number, number, number, number, number][] = [
      ['front', c, n, b.u1, b.w1, b.u1, b.w0], ['back', -c, -n, b.u0, b.w0, b.u0, b.w1],
      ['right', -n, c, b.u0, b.w1, b.u1, b.w1], ['left', n, -c, b.u1, b.w0, b.u0, b.w0],
    ];
    for (const [face, , ny, u0, w0, u1, w1] of faces) {
      if (ny <= 0.02) continue;
      const x0 = px(u0, w0);
      const y0 = py(u0, w0);
      const x1 = px(u1, w1);
      const y1 = py(u1, w1);
      const d = Math.hypot(x1 - x0, y1 - y0);
      g.save();
      g.transform((x1 - x0) / d, (y1 - y0) / d, 0, 1, x0, y0 - b.z1);
      fill(g, L.line, -1, -1, d + 2, h + 2);
      fill(g, shade(b.color, 0.62 + 0.3 * ny), 0, 0, d, h);
      b.paint?.(g, face, d, h, lit);
      g.restore();
    }
    g.save();
    g.transform(c, n, -n, c, px(b.u0, b.w0), py(b.u0, b.w0) - b.z1);
    fill(g, L.line, -1, -1, len + 2, wid + 2);
    fill(g, b.top, 0, 0, len, wid);
    b.paintTop?.(g, len, wid);
    g.restore();
  }
  if (deep) {
    // В тоннеле темно: чем глубже, тем чернее.
    clipTunnel(g, tunnel, true);
    const f = g.createLinearGradient(0, tunnel.y, 0, tunnel.y + 42);
    f.addColorStop(0, 'rgba(8,7,6,0.95)');
    f.addColorStop(1, 'rgba(8,7,6,0.15)');
    g.fillStyle = f;
    g.fillRect(tunnel.x, tunnel.y - 4, 122, 46);
  }
  g.restore();
  if (!honk) return;
  g.save();
  g.setTransform(s, 0, 0, s, (q.x - v.left) * s, (q.y - v.top) * s);
  g.font = `bold 11px ${FONT}`;
  g.textAlign = 'center';
  g.lineWidth = 3;
  g.strokeStyle = L.line;
  g.fillStyle = '#ffd36b';
  g.strokeText(V.lines.honk[0], 0, -D.l * 0.5 * Math.abs(n) - 34);
  g.fillText(V.lines.honk[0], 0, -D.l * 0.5 * Math.abs(n) - 34);
  g.restore();
}
