import type { Character } from './Character';
import { PAWN } from '../config/pawns';
import { HEFT } from '../config/heft';
import { haulOf } from './haul';
import { PIXEL } from '../config/pixelPawns';
import { pawnDir, type PawnDir } from './PawnRenderer';

/** Центр сектора стороны пешки, рад (экранные оси: y вниз). */
const DIR_ANGLE: Record<PawnDir, number> = { E: 0, S: Math.PI / 2, W: Math.PI, N: -Math.PI / 2 };

function angleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

/** Сторона по углу с запасом: пока угол в секторе текущей стороны плюс hysteresis — не меняем. */
export function dirWithHysteresis(angle: number, cur: PawnDir, hysteresis: number): PawnDir {
  return angleDiff(angle, DIR_ANGLE[cur]) <= Math.PI / 4 + hysteresis ? cur : pawnDir(angle);
}

/** Сторона корпуса (4) и поворот вполоборота (−1 — к западу, 1 — к востоку) по номеру из восьми (Character.view). */
export const VIEW_DIR: readonly PawnDir[] = ['E', 'S', 'S', 'S', 'W', 'N', 'N', 'N'];
export const VIEW_TURN: readonly number[] = [0, 1, 0, -1, 0, -1, 0, 1];
const EIGHTH = Math.PI / 4;
/** Номер стороны из восьми по углу, с запасом: пока угол в секторе текущей плюс запас — не меняем. */
export function viewOf(angle: number, cur: number, hysteresis: number): number {
  if (angleDiff(angle, cur * EIGHTH) <= EIGHTH / 2 + hysteresis) return cur;
  return ((Math.round(angle / EIGHTH) % 8) + 8) % 8;
}

/**
 * Походка после шага физики (mx, my — фактическое смещение за тик): копит пройденный путь (фаза
 * шага), сглаживает скорость (толчки в толпе не дёргают анимацию) и выбирает сторону пешки. Идёт и
 * не целится — сторона по ходу: боком — профиль, а не спина; целится, стреляет или стоит — куда
 * смотрит. Только отрисовка: на логику не влияет.
 */
export function updateGait(c: Character, mx: number, my: number, dt: number): void {
  const W = PAWN.walk;
  const k = Math.min(1, W.smooth * dt);
  const dvx = (mx / dt - c.gaitVx) * k;
  const dvy = (my / dt - c.gaitVy) * k;
  c.gaitVx += dvx;
  c.gaitVy += dvy;
  heft(c, dvx / dt, dvy / dt, dt);
  const sp = Math.hypot(c.gaitVx, c.gaitVy);
  const walking = sp > W.moving && Math.hypot(c.wantX, c.wantY) > 1;
  if (walking) c.stride += Math.hypot(mx, my);
  // В драке (стойка) — лицом к противнику, даже обходя его по кругу.
  // Тащит раненого волоком — лицом к нему, пятится.
  const load = haulOf(c) === 'drag' ? c.dragging : null;
  const face = load ? Math.atan2(load.y - c.y, load.x - c.x) : c.facing;
  const aiming = load !== null || c.aiming || c.recoil > W.aimRecoil || c.melee.engaged;
  const move = walking ? Math.atan2(c.gaitVy, c.gaitVx) : 0;
  c.bodyDir = walking && !aiming ? dirWithHysteresis(move, c.bodyDir, W.hysteresis) : pawnDir(face);
  // Восемь сторон: корпус — по ходу или к цели; ноги — всегда по ходу, а если идёт против взгляда — пятятся.
  c.view = viewOf(walking && !aiming ? move : face, c.view, W.viewHysteresis);
  if (walking && aiming) {
    c.backstep = Math.cos(move - c.view * EIGHTH) < (c.backstep ? W.backstep.leave : W.backstep.enter);
    c.legView = viewOf(c.backstep ? move + Math.PI : move, c.legView, W.viewHysteresis);
  } else {
    c.backstep = false;
    c.legView = c.view;
  }
  raiseGun(c, dt);
}

/**
 * Ствол поднят (gunUp): целится, стреляет, дерётся — к плечу, быстро; после — ещё держит поднятым PIXEL.hold.keep с и
 * опускает. Игрок без прицела держит наготове (ready): видно, куда смотрит ствол.
 */
function raiseGun(c: Character, dt: number): void {
  const H = PIXEL.hold;
  const fires = c.recoil > PAWN.walk.aimRecoil;
  if (c.aiming || fires || c.melee.engaged || c.melee.block || c.melee.attack) c.gunHot = H.keep;
  else if (c.gunHot > 0) c.gunHot -= dt;
  const target = c.gunHot > 0 ? 1 : c.isPlayer ? H.ready : 0;
  if (fires) c.gunUp = 1;
  else if (c.gunUp < target) c.gunUp = Math.min(target, c.gunUp + dt / H.raise);
  else if (c.gunUp > target) c.gunUp = Math.max(target, c.gunUp - dt / H.lower);
}

/** Идёт ли пешка (для анимации шага). */
export function isWalking(c: Character): boolean {
  return Math.hypot(c.gaitVx, c.gaitVy) > PAWN.walk.moving && Math.hypot(c.wantX, c.wantY) > 1;
}

/**
 * Визуал веса (config/heft.ts body): ускорение походки сглаживается, корпус наклоняется в разгон и откидывается при
 * торможении — пружиной с недогашенными колебаниями: остановился — чуть «перевесился» вперёд и успокоился. С выкладкой
 * наклон сильнее, пружина медленнее. ax, ay — ускорение сглаженной скорости походки за тик, px/с².
 */
function heft(c: Character, ax: number, ay: number, dt: number): void {
  const B = HEFT.body;
  const ka = Math.min(1, B.accelSmooth * dt);
  c.gaitAx += (ax - c.gaitAx) * ka;
  c.gaitAy += (ay - c.gaitAy) * ka;
  const load = Math.min(1.5, c.burden);
  let share = Math.max(-B.accelMax, Math.min(B.accelMax, c.gaitAx / B.accelNorm));
  if (Math.abs(share) < B.dead) share = 0;
  const target = Math.max(-B.leanMax, Math.min(B.leanMax, share * B.lean * (1 + B.load * load)));
  const w = Math.PI * 2 * B.freq * (1 - B.loadFreq * Math.min(1, load));
  // Полунеявный Эйлер: устойчив при w·dt < 2 (на 60 Гц с запасом).
  c.heftLeanV += (w * w * (target - c.heftLean) - 2 * B.damping * w * c.heftLeanV) * dt;
  c.heftLean += c.heftLeanV * dt;
  // Успокоился — ровно ноль (без бесконечного хвоста микрочисел).
  if (target === 0 && Math.abs(c.heftLean) < 1e-4 && Math.abs(c.heftLeanV) < 1e-3) c.heftLean = c.heftLeanV = 0;
}
