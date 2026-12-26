/** Описание системы — docs/rendering.md «Рывки, подкаты, нырки». Позы приёмов (entities/dash.ts) для пиксельной пешки. Только картина. */
import type { Character } from './Character';
import type { PawnDir, PawnLook } from './PawnRenderer';
import { handColor } from './PawnRenderer';
import { drawPixelFrame, type PixelFrame } from './pixel/pixelPawn';
import { PIXEL } from '../config/pixelPawns';
import { isPixelStyle } from './pixel/pawnStyle';
import { DASH } from '../config/dash';
import { STANCE } from '../config/stance';

const L = DASH.look;
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const ease = (v: number): number => v * v * (3 - 2 * v);

/** Сторона пешки в подкате — по ходу (а ствол — куда целится); null — не подкат. */
export function slideDir(c: Character): PawnDir | null {
  const d = c.dash;
  if (d?.kind !== 'slide') return null;
  return Math.abs(d.dx) >= Math.abs(d.dy) ? (d.dx > 0 ? 'E' : 'W') : d.dy > 0 ? 'S' : 'N';
}

/** Крен приёма: рывок — корпусом по ходу, подкат — назад, от ступней. */
export function dashLean(c: Character): number {
  const d = c.dash;
  if (!d) return 0;
  if (d.kind === 'dive') return isPixelStyle() ? 0 : Math.sign(d.dx) * L.dive.bean * divePose(c).flat;
  const p = clamp01(d.t / d.time);
  if (d.kind === 'dash') return d.dx * L.dash.lean * Math.sin(Math.PI * Math.min(1, p * 0.8 + 0.2)) * (isPixelStyle() ? STANCE.dash.tilt : 1);
  // К концу поднимается на колено — корпус выпрямляется.
  const up = ease(clamp01((d.time + d.rest - d.t) / STANCE.slide.exit));
  return (Math.abs(d.dx) >= Math.abs(d.dy) ? -Math.sign(d.dx) * L.slide.lean * ease(clamp01(d.t / L.slide.settle)) : d.dx * -0.12) * up;
}

/** Насколько вытянут в нырке: 0 — стоит, 1 — лежит (взлетает, летит, лежит, встаёт); h — высота над землёй, px. */
export function divePose(c: Character): { flat: number; h: number } {
  const d = c.dash!;
  const D = L.dive;
  const S = STANCE.dive;
  const end = d.time + d.rest;
  // Пиксельная: сперва толчок ногами (combatPose.ts), потом уже наклонён — вытягивается.
  const go = isPixelStyle() ? S.start + (1 - S.start) * ease(clamp01((d.t - S.push) / (D.up - S.push))) : ease(clamp01(d.t / D.up));
  const flat = go * (1 - clamp01((d.t - (end - D.rise)) / D.rise) * 0.8);
  const air = d.time * DASH.moves.dive.hold;
  // Приземлился — ещё раз чуть подбросило.
  const b = (d.t - air) / S.bounce;
  return { flat, h: d.t < air ? D.lift * Math.sin((Math.PI * d.t) / air) : b < 1 ? S.hop * Math.sin(Math.PI * b) : 0 };
}

/** Вытянут ли сейчас в нырке; вторую половину подъёма — уже на корточках, обычная поза. */
export function stretched(c: Character): boolean {
  const d = c.dash;
  return d?.kind === 'dive' && d.t >= STANCE.dive.push && d.t < d.time + d.rest - L.dive.rise / 2;
}

/**
 * Нырок: тело вытягивается вдоль хода. Вбок — профиль лицом к земле, повёрнут вокруг ступней; вверх и вниз по экрану —
 * перспектива: от нас тело чуть короче, к нам — складывается и ложится головой к нам. Руки и ствол — вперёд. (gx, gy) —
 * центр персонажа на экране, f — кадр пешки (переписывается).
 */
export function drawDive(ctx: CanvasRenderingContext2D, c: Character, look: PawnLook, f: PixelFrame, gx: number, gy: number, s: number): void {
  const d = c.dash!;
  const { flat, h } = divePose(c);
  const side = Math.abs(d.dx) >= Math.abs(d.dy);
  const west = d.dx < 0;
  // Летит — ноги врозь, лежит — вместе, встаёт — подбирает колени под себя.
  const rising = d.t > d.time + d.rest - L.dive.rise;
  f.legs = 'dive';
  f.frame = rising ? 2 : d.t < d.time * DASH.moves.dive.hold ? 0 : 1;
  f.legDir = null;
  f.hunch = 0;
  f.turn = 0;
  f.rest = '';
  f.sink = f.sway = f.look = 0;
  f.over = false;
  f.bodyX = f.bodyY = 0;
  f.cut = null;
  f.reload = false;
  f.hands.length = f.sticks.length = f.boxes.length = 0;
  f.gun = null;
  const foot = PIXEL.footY;
  // Половина роста лежащего, px мира.
  const half = ((PIXEL.ground - 2) * PIXEL.unit) / 2;
  if (side) {
    f.dir = west ? 'W' : 'E';
    // Диагональ — не больше полурадиана от горизонтали.
    const tilt = Math.max(-0.5, Math.min(0.5, Math.atan2(d.dy, Math.abs(d.dx))));
    reach(c, look, f, west ? 2 * PIXEL.cx - 17 : 17, 4, west);
    f.lean = (west ? -1 : 1) * (Math.PI / 2 + tilt) * flat;
    const ux = Math.cos(tilt) * (west ? -1 : 1);
    const uy = Math.sin(tilt);
    // Ступни — позади центра, тело — на толщину корпуса над землёй.
    const fx = gx - ux * half * flat * s;
    const fy = gy + (foot * (1 - flat) + (5 - uy * half) * flat - h) * s;
    drawPixelFrame(ctx, look, f, fx, fy - foot * s, s);
    return;
  }
  const toUs = d.dy > 0;
  // К нам: стоящий складывается до половины роста и раскрывается уже головой вниз, спиной вверх.
  const k = !toUs ? 1 - 0.12 * flat : flat < 0.5 ? 1 - flat : -0.5 - (flat - 0.5) * 0.76;
  f.dir = toUs && k > 0 ? 'S' : 'N';
  f.lean = 0;
  reach(c, look, f, 16, 1, false);
  const skew = Math.max(-0.5, Math.min(0.5, Math.atan2(d.dx, Math.abs(d.dy)))) * flat;
  const fy = gy + (foot * (1 - flat) + ((toUs ? -1 : 1) * half * 0.88 + 2) * flat - h) * s;
  const fx = gx - Math.sin(skew) * half * flat * s;
  const a = toUs ? -skew : skew;
  ctx.setTransform(Math.cos(a), Math.sin(a), -Math.sin(a) * k, Math.cos(a) * k, fx, fy);
  drawPixelFrame(ctx, look, f, 0, -foot * s, s);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/** Руки вперёд (в спрайте — вверх, за голову): ствол дулом по ходу или пустые ладони. */
function reach(c: Character, look: PawnLook, f: PixelFrame, x: number, y: number, flip: boolean): void {
  if (c.weapon) f.gun = { id: c.weapon, x, y, ang: -Math.PI / 2, flip };
  else {
    const color = handColor(look);
    const back = f.dir === 'N';
    f.hands.push({ x, y, color }, { x: back ? 2 * PIXEL.cx - x : x + (x < PIXEL.cx ? 1 : -1), y: back ? y : y + 4, color });
  }
}
