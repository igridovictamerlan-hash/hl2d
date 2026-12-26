/** Рывок, подкат, нырок — движение тела (docs/combat.md «Рывки и выносливость»). Правила и силы — systems/Dash.ts. */
import { DASH, type DashKind, type DashMove } from '../config/dash';
import type { Character } from './Character';

/** Приём, который тело делает сейчас: едет по прямой с заданной скоростью, потом встаёт. */
export interface DashRun {
  kind: DashKind;
  /** Куда (единичный вектор) и угол. */
  dx: number;
  dy: number;
  ang: number;
  v0: number;
  v1: number;
  /** Движение, потом встаёт, с; t — сколько уже прошло. */
  time: number;
  rest: number;
  t: number;
  /** С какой скоростью шёл до приёма (стрелок ещё ведёт его так: DASH.lag). */
  pvx: number;
  pvy: number;
  /** Пыль из-под тела: когда следующий клуб (systems/Dash). */
  puff: number;
}

/** Какой путь проходит приём на полную длину, px (без нагрузки и ран). */
export function dashLength(kind: DashKind): number {
  const M: DashMove = DASH.moves[kind];
  return M.time * (M.v0 * M.hold + ((M.v0 + M.v1) / 2) * (1 - M.hold));
}

/** Скорость в миг t приёма d, px/с. */
export function dashSpeed(d: DashRun, t: number): number {
  const p = t / d.time;
  const hold = DASH.moves[d.kind].hold;
  return p <= hold ? d.v0 : p >= 1 ? d.v1 : d.v0 + ((d.v1 - d.v0) * (p - hold)) / (1 - hold);
}

/** Движется (ещё не встаёт). */
export function gliding(c: Character): boolean {
  return c.dash !== null && c.dash.t < c.dash.time;
}

/** Низко у земли: подкат или нырок (и пока встаёт). */
export function isLow(c: Character): boolean {
  return c.dash !== null && c.dash.kind !== 'dash';
}

/** Плашмя: нырок с отрыва от земли до подъёма. */
export function isProne(c: Character): boolean {
  const d = c.dash;
  return d !== null && d.kind === 'dive' && d.t > DASH.look.dive.up && d.t < d.time + d.rest - DASH.look.dive.rise * 0.5;
}

/** Шаг физики (stepPhysics): скорость задаёт приём, а не ноги. false — приём кончился, дальше обычный шаг. */
export function glide(c: Character, dt: number): boolean {
  const d = c.dash!;
  d.t += dt;
  if (d.t >= d.time + d.rest) {
    c.dash = null;
    return false;
  }
  if (d.t < d.time) {
    const v = dashSpeed(d, d.t);
    c.vx = d.dx * v;
    c.vy = d.dy * v;
  } else {
    const k = Math.max(0, 1 - dt * 14);
    c.vx *= k;
    c.vy *= k;
  }
  return true;
}

/** Упёрся (стена, тело): дальше не едет, встаёт. */
export function bump(c: Character): void {
  const d = c.dash;
  if (d && d.t < d.time) d.t = d.time;
}
