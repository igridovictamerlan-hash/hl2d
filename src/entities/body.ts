/** Вес тела и оружия — описание в docs/combat.md («Вес тела и оружия»), числа — config/body.ts. */
import { BODY } from '../config/body';
import { CHARACTER } from '../config/entities';
import { WEAPONS, type WeaponDef } from '../config/items';
import { IMPACT } from '../config/impact';
import type { Character } from './Character';

const M = BODY.move;
const TURN = BODY.turn;
const READY = BODY.ready;

/** Огнестрел в руках (не холодное и не пусто). */
export function gunOf(c: Character): WeaponDef | null {
  const w = c.weapon ? WEAPONS[c.weapon] : null;
  return w && w.mode !== 'melee' ? w : null;
}

/**
 * Разгон к желаемой скорости с инерцией (физика, часть мира weight): вдоль хода — разгон или торможение, поперёк —
 * поворот; нагрузка тяжелит всё и режет бег; с огнестрелом наготове боком и спиной вперёд — медленнее.
 */
export function accelerate(c: Character, dt: number): void {
  const load = c.burden > 1.5 ? 1.5 : c.burden;
  let wx = c.wantX * c.speedMul;
  let wy = c.wantY * c.speedMul;
  // Стоит и никуда не хочет: полный расчёт дал бы ту же нулевую скорость (+0) — без корней и тригонометрии (в городе
  // так большинство: работают, сидят, спят).
  if (wx === 0 && wy === 0 && c.vx === 0 && c.vy === 0) {
    c.vx = 0;
    c.vy = 0;
    return;
  }
  const ws = Math.hypot(wx, wy);
  if (ws > 0) {
    let k = 1;
    // Бег с ношей медленнее: шаг прежний, сверх шага — меньше.
    const walk = CHARACTER.walkSpeed;
    if (ws > walk && load > 0) k = (walk + (ws - walk) * (1 - M.loadRun * load)) / ws;
    // Ствол наготове (игрок — всегда, NPC — когда целится): быстро только туда, куда смотрит ствол.
    if ((c.isPlayer || c.aiming) && !c.downed && gunOf(c)) {
      const cos = (wx * Math.cos(c.facing) + wy * Math.sin(c.facing)) / ws;
      k *= cos >= 0 ? M.strafe + (1 - M.strafe) * cos : M.strafe + (M.back - M.strafe) * -cos;
    }
    wx *= k;
    wy *= k;
  }
  let dvx = wx - c.vx;
  let dvy = wy - c.vy;
  const sp = Math.hypot(c.vx, c.vy);
  const accel = M.accel * (1 - M.loadAccel * load);
  if (sp < 1) {
    // С места — во все стороны одинаково.
    const dv = Math.hypot(dvx, dvy);
    const max = accel * dt;
    if (dv > max) {
      dvx *= max / dv;
      dvy *= max / dv;
    }
  } else {
    const ux = c.vx / sp;
    const uy = c.vy / sp;
    // Вдоль хода: прибавить (до шага — быстро, к бегу — медленно) или сбросить.
    let par = dvx * ux + dvy * uy;
    const lim = (par > 0 ? (sp < CHARACTER.walkSpeed ? accel : M.sprintAccel * (1 - M.loadAccel * load)) : M.decel * (1 - M.loadDecel * load)) * dt;
    if (par > lim) par = lim;
    else if (par < -lim) par = -lim;
    // Поперёк хода: поворот, на бегу — хуже.
    let px = dvx - (dvx * ux + dvy * uy) * ux;
    let py = dvy - (dvx * ux + dvy * uy) * uy;
    const run = sp / CHARACTER.runSpeed;
    const grip = M.grip * (1 - M.gripRunLoss * (run > 1 ? 1 : run)) * (1 - M.loadGrip * load) * dt;
    const pd = Math.hypot(px, py);
    if (pd > grip) {
      px *= grip / pd;
      py *= grip / pd;
    }
    dvx = par * ux + px;
    dvy = par * uy + py;
  }
  c.vx += dvx;
  c.vy += dvy;
}

/** Предельная скорость поворота ствола (и взгляда с оружием в руках), рад/с; оглушён — × (1 − IMPACT.daze.turn × оглушение). */
export function turnRate(c: Character, aiming: boolean): number {
  const w = c.weapon ? WEAPONS[c.weapon] : null;
  const load = c.burden > 1.5 ? 1.5 : c.burden;
  // Оглушён (попадания телом) — ствол ведёт хуже.
  return (TURN.free / (1 + (w ? w.weight : 0) * TURN.perKg)) * (aiming ? TURN.aimMul : 1) * (1 - TURN.load * load) * (1 - IMPACT.daze.turn * c.daze);
}

/** Угол в (−π, π]. */
function wrap(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

/** Результат шага поворота (переиспользуется: без мусора в горячем коде). */
export const swung = { angle: 0, vel: 0 };

/**
 * Шаг поворота ствола к углу target: скорость vel (рад/с) разгоняется до rate за 1/accelMul с и гасится так, чтобы
 * встать на цель без перелёта (не быстрее √(2·ускорение·остаток)); мелкие поправки — пружиной. Пишет в `swung`.
 */
export function swingStep(angle: number, vel: number, target: number, rate: number, dt: number): typeof swung {
  const diff = wrap(target - angle);
  const acc = rate * TURN.accelMul;
  const mag = Math.min(rate, Math.sqrt(2 * acc * Math.abs(diff)), Math.abs(diff) * TURN.stiffness);
  const want = diff >= 0 ? mag : -mag;
  const dv = acc * dt;
  const v = want > vel + dv ? vel + dv : want < vel - dv ? vel - dv : want;
  // Не перескочить цель за тик.
  let step = v * dt;
  if (step * diff > 0 && Math.abs(step) > Math.abs(diff)) step = diff;
  swung.angle = wrap(angle + step);
  swung.vel = v;
  return swung;
}

/** Сколько секунд поднимать ствол после бега. */
export function readyTime(c: Character, w: WeaponDef): number {
  const load = c.burden > 1.5 ? 1.5 : c.burden;
  return (READY.base + w.weight * READY.perKg) * (1 + READY.load * load);
}
