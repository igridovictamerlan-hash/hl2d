/** Общее для листа бойцов ВС (cpCrewSheet): пешка настоящим рисовальщиком, карточки, разделы. */
import { CP_UNIT, colorsOf, type CpUnitId } from '../config/factions';
import type { WeaponId } from '../config/items';
import { PIXEL } from '../config/pixelPawns';
import { Character } from '../entities/Character';
import type { PawnDir, PawnLook } from '../entities/PawnRenderer';
import type { Legs } from '../entities/pixel/pixelBody';
import { bodyOffset, drawPixelFrame, newFrame } from '../entities/pixel/pixelPawn';
import { gunStance } from '../entities/pixel/gunStance';
import { cobble, shadow, type Ctx } from './pixelArt';

export const DPR = Math.min(3, Math.ceil(window.devicePixelRatio || 1));
export const Q = new URLSearchParams(location.search);
export const lookOf = (unit: CpUnitId, seed = 0): PawnLook => {
  const rank = CP_UNIT[unit];
  return { faction: 'cp', rank, color: colorsOf('cp', rank).color, seed: 1234 + rank * 77 + seed, profession: null };
};
const dummy = new Character({ id: 1, faction: 'cp', name: '', cid: '', x: 0, y: 0 });
const ANG: Record<PawnDir, number> = { S: 1.1, E: 0, N: -1.2, W: Math.PI };
export interface Pose { gun?: WeaponId; legs?: Legs; frame?: number; turn?: number }
export function pawn(ctx: Ctx, look: PawnLook, dir: PawnDir, x: number, ground: number, s: number, p: Pose = {}): void {
  const f = newFrame();
  f.dir = dir;
  f.turn = p.turn ?? 0;
  if (p.legs) {
    f.legs = p.legs;
    f.frame = p.frame ?? 0;
    const [bx, by] = bodyOffset(p.legs, f.frame / 8);
    f.bodyX = bx;
    f.bodyY = by;
  }
  if (p.gun) {
    dummy.weapon = p.gun;
    f.gun = gunStance(dummy, ANG[dir], dir, 0);
  }
  shadow(ctx, x, ground, 8 * s * PIXEL.unit, 2.4 * s * PIXEL.unit);
  drawPixelFrame(ctx, look, f, Math.round(x), Math.round(ground - PIXEL.footY * s), s);
}
export function card(host: HTMLElement, w: number, h: number, label: string): Ctx {
  const d = document.createElement('div');
  d.className = 'card';
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * DPR);
  cv.height = Math.round(h * DPR);
  cv.style.width = `${w}px`;
  cv.style.height = `${h}px`;
  const t = document.createElement('div');
  t.innerHTML = label;
  t.style.maxWidth = `${w}px`;
  d.append(cv, t);
  host.append(d);
  return cv.getContext('2d')!;
}
export function section(title: string, note: string): HTMLElement {
  const s = document.createElement('section');
  s.innerHTML = `<h2>${title}</h2><p class="note">${note}</p><div class="grid"></div>`;
  document.getElementById('sheet')!.append(s);
  return s.querySelector('.grid')!;
}
export interface Who { look: PawnLook; dir: PawnDir; pose?: Pose; name?: string }
/** Ряд пешек на брусчатке с подписями; cols — в строке, step — шаг в пикселях силуэта, tall — высота строки в них же. */
export function rows(host: HTMLElement, label: string, list: Who[], s: number, cols: number, step = 25, tall = 42): void {
  const cw = step * s * PIXEL.unit;
  const names = list.some((q) => q.name);
  const ch = Math.round(tall * s * PIXEL.unit + (names ? 18 : 0));
  const ctx = card(host, Math.round(cw * cols + 10), ch * Math.ceil(list.length / cols), label);
  cobble(ctx, ctx.canvas.width, ctx.canvas.height, Math.round(16 * s * DPR));
  ctx.textAlign = 'center';
  list.forEach((q, i) => {
    const x = (5 + cw * ((i % cols) + 0.5)) * DPR;
    const y = (ch * (Math.floor(i / cols) + 1) - (names ? 30 : 12)) * DPR;
    pawn(ctx, q.look, q.dir, x, y, s * DPR, q.pose);
    if (!q.name) return;
    ctx.font = `${14 * DPR}px "PT Sans Narrow", sans-serif`;
    ctx.fillStyle = '#efe8d8';
    ctx.fillText(q.name, x, y + 22 * DPR);
  });
}
/** Подписи на холсте — тем же шрифтом, что и на странице. */
export const fonts = (): Promise<unknown> => Promise.race([document.fonts.load('16px "PT Sans Narrow"', 'Жя'), new Promise((r) => setTimeout(r, 4000))]).catch(() => undefined);
