/**
 * В наручниках (config/cuffs.ts — CUSTODY, docs/rendering.md «Ведут в наручниках»): руки задержанного за спиной, рука
 * конвоира у него выше локтя, руки того, кто застёгивает. Только картинка: кто кого ведёт — PrisonerBrain и systems/Cuffs.
 */
import type { Character } from './Character';
import { CUFFS, CUSTODY } from '../config/cuffs';
import { PIXEL } from '../config/pixelPawns';
import { bodyDrop, handShift, type PixelFrame } from './pixel/pixelPawn';
import type { PawnDir } from './PawnRenderer';

/** Кисть конвоира на рукаве задержанного: от центра конвоира, px мира. */
export interface Grip { x: number; y: number; color: string }

/** Кого c держит под локоть на самом деле: рядом, в наручниках, не оставлен на месте. */
export function heldBy(c: Character): Character | null {
  const p = c.leading;
  if (!p || !p.alive || p.law.handler !== c || p.law.parked || (p.law.phase !== 'cuffed' && p.law.phase !== 'entering')) return null;
  return Math.hypot(p.x - c.x, p.y - c.y) < CUSTODY.grip.near ? p : null;
}

/** Толчок в спину «шагай»: 0 — нет, 1 — самый сильный; у конвоира и задержанного — один. */
export function shoveOf(p: Character, now: number): number {
  const S = CUSTODY.push;
  const t = (((now + p.pid * 1.37) % S.every) + S.every) % S.every;
  return t < S.time ? Math.sin((t / S.time) * Math.PI) : 0;
}

/** Рука: кисть, локоть; спрятана за корпусом, в тени. Пиксели силуэта. */
type Arm = readonly [x: number, y: number, ex: number, ey: number, look?: 'hide' | 'far'];
/** Опущены — и заведены за спину; третья и четвёртая — вполоборота к востоку. */
const DOWN = { S: [[6, 23, 5.4, 18.6], [18, 23, 18.6, 18.6]], N: [[6, 23, 5.4, 18.6], [18, 23, 18.6, 18.6]], E: [[12, 23, 11.4, 18.6], [14, 22.6, 13, 18.4]] } as const;
const BACK = {
  S: [[6, 20.6, 4.8, 18.4, 'hide'], [18, 20.6, 19.2, 18.4, 'hide']],
  N: [[10.8, 22.6, 4.8, 19.4], [13.4, 22.6, 19.2, 19.4]],
  E: [[8.2, 22.6, 9.4, 18.6], [9, 22.6, 11, 19.2, 'far']],
  SE: [[6.4, 22.4, 5, 18.6], [16.8, 20.4, 17.8, 18.2, 'hide']],
  NE: [[8.6, 22.8, 5.2, 19.4], [11.2, 22.8, 17.4, 19.6]],
} as const satisfies Record<string, readonly [Arm, Arm]>;

/** Руки того, кому надевают наручники или кто в них: от опущенных — за спину (k — Character.bound), потом браслеты. */
export function boundHands(f: PixelFrame, k: number, dir: PawnDir, turn: number, color: string): void {
  const side = dir === 'E' || dir === 'W';
  // Запад и повороты к западу — зеркально: левая рука на экране становится правой.
  const flip = side ? dir === 'W' : turn < 0;
  const from: readonly Arm[] = side ? DOWN.E : DOWN[dir as 'S' | 'N'];
  const to: readonly Arm[] = side ? BACK.E : turn ? BACK[dir === 'N' ? 'NE' : 'SE'] : BACK[dir as 'S' | 'N'];
  const mx = (x: number): number => (flip ? 2 * PIXEL.cx + (side ? 1 : 0) - x : x);
  const mix = (a: number, b: number): number => a + (b - a) * k;
  const on = k >= 1;
  f.hands.length = f.sticks.length = f.boxes.length = 0;
  for (let i = 0; i < 2; i++) {
    const a = from[i];
    const b = to[i];
    const hide = b[4] === 'hide' ? k > 0.6 : b[4] === 'far';
    const arm = i === 0 !== (flip && !side) ? 'A' : 'B';
    f.hands.push({ x: mx(mix(a[0], b[0])), y: mix(a[1], b[1]), ex: mx(mix(a[2], b[2])), ey: mix(a[3], b[3]), color, arm, hide, dim: b[4] === 'far', cuff: on ? CUSTODY.cuff : undefined });
  }
  f.over = dir === 'N' && k > 0.4;
}

const AT = { x: 0, y: 0, short: 0 };
/** Дотянуться от плеча (sx, 14) до точки: не длиннее руки, шагами snap. */
function reachTo(sx: number, x: number, y: number): typeof AT {
  const G = CUSTODY.grip;
  const dx = x - sx;
  const dy = y - 15;
  const d = Math.hypot(dx, dy);
  const k = d > G.reach ? G.reach / d : 1;
  AT.x = Math.round((sx + dx * k) / G.snap) * G.snap;
  AT.y = Math.round((15 + dy * k) / G.snap) * G.snap;
  AT.short = d - G.reach;
  return AT;
}

/**
 * Рука конвоира c на руке задержанного p (выше локтя): свободная от оружия — ствол остаётся в другой. Вернёт, где пальцы (поверх
 * рукава — drawFingers), или null: не дотянулся.
 */
export function leadHand(f: PixelFrame, c: Character, p: Character, color: string, now: number, out: Grip): Grip | null {
  const G = CUSTODY.grip;
  const U = PIXEL.unit;
  const wx = p.x - c.x;
  const wy = p.y - c.y;
  const d = Math.hypot(wx, wy) || 1;
  const push = shoveOf(p, now) * CUSTODY.push.step;
  const side = f.dir === 'E' || f.dir === 'W';
  // За ближнюю к себе руку: не дойдя arm px до его середины.
  const x = PIXEL.cx + 0.5 + (wx + (wx / d) * push - Math.sign(wx || 1) * Math.min(G.arm, Math.abs(wx) + 1)) / U;
  const down = Math.max(0, Math.min(1, wy / d));
  const y = G.row + (G.shoulder - G.row) * down + (wy + (wy / d) * push) / U;
  const right = x >= PIXEL.cx;
  if (f.gun) f.gun.one = true;
  const arm: 'A' | 'B' = f.gun ? (side ? 'B' : f.gun.x < PIXEL.cx ? 'B' : 'A') : side ? 'A' : right ? 'B' : 'A';
  const sx = side ? PIXEL.cx : arm === 'A' ? 7 : 17;
  const at = reachTo(sx, x, y);
  f.hands.length = 0;
  f.hands.push({ x: at.x - handShift(f), y: at.y - bodyDrop(f), color, arm });
  if (at.short > 5) return null;
  out.x = (at.x - PIXEL.cx) * U;
  out.y = (at.y - PIXEL.ground) * U + PIXEL.footY;
  out.color = color;
  return out;
}

/** Обе руки у запястий p: застёгивает или снимает; p на коленях или без сознания — ниже. */
export function fitHands(f: PixelFrame, c: Character, p: Character, color: string, now: number, low: number): void {
  const F = CUSTODY.fit;
  const U = PIXEL.unit;
  const wx = p.x - c.x;
  const wy = p.y - c.y;
  const x = PIXEL.cx + 0.5 + (wx - Math.sign(wx) * Math.min(F.arm, Math.abs(wx))) / U;
  const y = F.row + low + wy / U;
  const side = f.dir === 'E' || f.dir === 'W';
  const w = Math.sin(now * 11) * F.fidget;
  f.hands.length = f.sticks.length = f.boxes.length = 0;
  f.gun = null;
  for (const i of [0, 1] as const) {
    const s = i ? 1 : -1;
    const at = reachTo(side ? PIXEL.cx : i ? 17 : 7, x + s * (side ? 0.8 : F.gap), y + (side ? s * -1.2 : 0) + s * w);
    f.hands.push({ x: at.x - handShift(f), y: at.y - bodyDrop(f), color, arm: i ? 'B' : 'A' });
  }
}

/** Насколько ниже запястья того, с кем возятся, пиксели силуэта: стоит, на коленях, лежит. */
export function lowOf(p: Character, now: number): number {
  return p.melee.ko > now || p.downed ? CUSTODY.fit.lying : p.kneeling ? CUSTODY.fit.kneel : 0;
}

/** Пальцы конвоира поверх рукава задержанного, который ближе к нам и закрыл кисть: (x, y) — на экране, s — масштаб. */
export function drawFingers(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, color: string): void {
  const F = CUSTODY.fingers;
  const k = s * PIXEL.unit;
  const w = Math.max(2, Math.round(F.w * k));
  const h = Math.max(2, Math.round(F.h * k));
  const x0 = Math.round(x - w / 2);
  const y0 = Math.round(y - h / 2);
  const e = Math.max(1, Math.round(k * 0.6));
  ctx.fillStyle = F.edge;
  ctx.fillRect(x0 - e, y0 - e, w + e * 2, h + e * 2);
  ctx.fillStyle = color;
  ctx.fillRect(x0, y0, w, h);
  // Между пальцами — тень.
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  for (let i = 1; i < F.count; i++) ctx.fillRect(x0, y0 + Math.round((h * i) / F.count), w, Math.max(1, Math.round(k * 0.35)));
}

/** Застёгивает или снимает ли c сейчас наручники (подошёл вплотную). */
export function fitting(c: Character): Character | null {
  const p = c.cuffing;
  return p && p.alive && Math.hypot(p.x - c.x, p.y - c.y) < CUFFS.reach ? p : null;
}
