/**
 * Луч фонарика (config/flashlight.ts, docs/rendering.md «Фонарики»): веер лучей по карте — где свет упирается в стену, — и спрайт
 * конуса: ярче по оси, мягкий край, к концу гаснет. Один рисунок на карту света (Lighting) и на воздух (SceneView).
 */
import type { GameMap } from './GameMap';
import type { View } from '../core/Camera';
import type { Torch } from '../systems/SceneWork';
import { castRay } from './visibility';
import { FLASHLIGHT, type BeamKind } from '../config/flashlight';

const N = FLASHLIGHT.rays;

/** Докуда светит каждый из лучей веера (px мира): стена обрывает, но её край освещён; фасад к северу — выше. */
export function castFan(map: GameMap, x: number, y: number, ang: number, beam: BeamKind, len: number, out: Float32Array): Float32Array {
  const wide = beam.half + beam.soft;
  for (let i = 0; i < N; i++) {
    const a = ang - wide + (2 * wide * i) / (N - 1);
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const d = castRay(map, x, y, dx, dy, len);
    out[i] = d >= len ? len : Math.min(len, d + FLASHLIGHT.wall + FLASHLIGHT.facade * Math.max(0, -dy));
  }
  return out;
}

/** Контур освещённого места на холсте (k — точек холста на точку экрана). */
function fanPath(g: CanvasRenderingContext2D, v: View, k: number, t: Torch): void {
  const s = v.scale * k;
  const wide = t.beam!.half + t.beam!.soft;
  const x = (t.x - v.left) * s;
  const y = (t.y - v.top) * s;
  g.beginPath();
  g.moveTo(x, y);
  for (let i = 0; i < N; i++) {
    const a = t.ang - wide + (2 * wide * i) / (N - 1);
    g.lineTo(x + Math.cos(a) * t.fan![i] * s, y + Math.sin(a) * t.fan![i] * s);
  }
  g.closePath();
}

const W = 128;
const H = 96;
const cones = new Map<BeamKind, HTMLCanvasElement>();
const smooth = (t: number): number => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};
/** Яркость конуса: u — доля длины, a — угол от оси, рад. */
export function coneAt(beam: BeamKind, u: number, a: number): number {
  if (u <= 0 || u >= 1) return 0;
  const side = smooth((beam.half + beam.soft - Math.abs(a)) / (2 * beam.soft));
  const core = 0.72 + 0.28 * Math.exp(-((a / (beam.half * 0.5)) ** 2));
  return side * core * smooth(u / 0.1) * (1 - u) ** 0.75;
}
/** Спрайт конуса: вершина — в (0, H/2), ось — вправо; полувысота — sin(half + soft) длины. */
function cone(beam: BeamKind): HTMLCanvasElement {
  let c = cones.get(beam);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const im = g.createImageData(W, H);
  const span = Math.sin(beam.half + beam.soft);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const px = (x + 0.5) / W;
    const py = ((y + 0.5) / H - 0.5) * 2 * span;
    const o = (y * W + x) * 4;
    im.data[o] = beam.color[0];
    im.data[o + 1] = beam.color[1];
    im.data[o + 2] = beam.color[2];
    im.data[o + 3] = 255 * coneAt(beam, Math.hypot(px, py), Math.atan2(py, px));
  }
  g.putImageData(im, 0, 0);
  cones.set(beam, c);
  return c;
}

/** Нарисовать луч сложением (наложение ставит вызывающий): alpha — сила. false — за экраном. */
export function drawBeam(g: CanvasRenderingContext2D, v: View, k: number, t: Torch, alpha: number): boolean {
  const beam = t.beam;
  if (!beam || !t.fan || alpha <= 0.01) return false;
  const s = v.scale * k;
  const x = (t.x - v.left) * s;
  const y = (t.y - v.top) * s;
  const r = t.len! * s;
  if (x < -r || y < -r || x > v.width * k + r || y > v.height * k + r) return false;
  const h = Math.sin(beam.half + beam.soft) * r;
  g.save();
  fanPath(g, v, k, t);
  g.clip();
  g.translate(x, y);
  g.rotate(t.ang);
  g.globalAlpha = Math.min(1, alpha);
  g.drawImage(cone(beam), 0, -h, r, h * 2);
  g.restore();
  return true;
}

/** Попадает ли точка в луч: угол, дальность и стена. */
export function inBeam(t: Torch, x: number, y: number, reach: number): boolean {
  const dx = x - t.x;
  const dy = y - t.y;
  const d = Math.hypot(dx, dy);
  if (!t.beam || !t.fan || d > Math.min(reach, t.len!) || d < 4) return false;
  const off = Math.atan2(Math.sin(Math.atan2(dy, dx) - t.ang), Math.cos(Math.atan2(dy, dx) - t.ang));
  if (Math.abs(off) > t.beam.half) return false;
  const wide = t.beam.half + t.beam.soft;
  return d <= t.fan[Math.round(((off + wide) / (2 * wide)) * (N - 1))];
}
