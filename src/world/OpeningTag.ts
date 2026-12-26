/** Клавиша приёма над открывшимся соперником: круг, кольцо времени, название приёма. Описание — docs/melee.md «Ранги и приёмы». */
import type { View } from '../core/Camera';
import type { Opening } from '../systems/Openings';
import { MARTIAL_LOOK } from '../config/martial';
import { lerp } from '../core/math';
import { plateClear } from '../entities/NamePlates';

const L = MARTIAL_LOOK.key;
const font = (f: string, k: number): string => f.replace(/(\d+)px/, (_, n) => `${Math.round(Number(n) * k)}px`);

export function drawOpening(ctx: CanvasRenderingContext2D, v: View, dpr: number, q: Opening, now: number, alpha: number, key: string): void {
  const px = (n: number): number => n * dpr;
  const age = now - q.at;
  const left = Math.max(0, (q.until - now) / (q.until - q.at));
  const taken = q.taken >= 0 ? Math.min(1, (now - q.taken) / L.done) : 0;
  // Впрыгивает крупной, нажал — вспышка и разлетается.
  const k = (age < L.pop ? L.popFrom + (1 - L.popFrom) * (age / L.pop) : 1 + Math.sin(age * 14) * 0.035) * (1 + taken * 0.7);
  const x = (lerp(q.foe.prevX, q.foe.x, alpha) - v.left) * v.scale;
  let y = (lerp(q.foe.prevY, q.foe.y, alpha) - v.top) * v.scale - Math.max(px(L.lift), L.lift * v.scale * 0.8);
  const r = px(L.r);
  const name = q.tech.name;
  ctx.font = font(L.nameFont, dpr);
  const w = ctx.measureText(name).width + px(12);
  const h = px(18);
  // Название — под кругом; всё вместе — выше таблички с именем.
  const bottom = y + r + px(L.gap) + h;
  y -= plateClear(x - w / 2, y - r, x + w / 2, bottom, px(3));
  y = Math.max(r + px(8), y);
  ctx.globalAlpha = 1 - taken;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (q.taken < 0) {
    const ny = y + r + px(L.gap);
    ctx.fillStyle = L.nameBack;
    ctx.beginPath();
    ctx.roundRect(x - w / 2, ny, w, h, px(4));
    ctx.fill();
    ctx.fillStyle = L.text;
    ctx.fillText(name, x, ny + h / 2 + px(0.5));
  }
  ctx.beginPath();
  ctx.arc(x, y, r * k, 0, Math.PI * 2);
  ctx.fillStyle = L.back;
  ctx.fill();
  ctx.lineWidth = px(L.ring);
  ctx.strokeStyle = q.taken >= 0 ? L.hit : L.rim;
  ctx.stroke();
  if (q.taken < 0) {
    ctx.strokeStyle = left < L.late ? L.soon : L.time;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(x, y, r * k, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * left);
    ctx.stroke();
    ctx.lineCap = 'butt';
  }
  ctx.font = font(L.keyFont, dpr * k);
  ctx.fillStyle = q.taken >= 0 ? L.hit : L.text;
  ctx.fillText(key, x, y + px(1));
  ctx.globalAlpha = 1;
}
