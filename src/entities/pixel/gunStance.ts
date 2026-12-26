/**
 * Стойка с оружием пиксельной пешки (PIXEL.hold) — где рукоять и приклад, под каким углом ствол, сколько рук на нём.
 * К бою приклад в плече (пистолет — на вытянутых руках), без дела ствол опущен поперёк корпуса, на бегу — у груди и
 * ходит в такт шагу, перезарядка — перед собой: левая рука к поясу за магазином и обратно. Только картинка, без DOM:
 * откуда летит пуля, решает weaponPose; здесь ствол целится туда же, а вспышку ставит к нарисованному дулу shownMuzzle.
 */
import type { Character } from '../Character';
import type { PawnDir } from '../PawnRenderer';
import type { MeleeSwing } from '../meleePose';
import { WEAPONS, type WeaponId } from '../../config/items';
import { WEAPON_POSE, WEAPON_SPRITES } from '../../config/weaponSprites';
import { PAWN, bodySizeOf } from '../../config/pawns';
import { PIXEL } from '../../config/pixelPawns';
import { STANCE } from '../../config/stance';
import { gunLag, weaponPose, type GunHolder } from '../weaponPose';
import { VIEW_DIR, VIEW_TURN } from '../gait';
import { gunPoint } from './pixelWeapons';
import { foreShift, type GunState } from '../gunModel';

/**
 * Ствол в руках: точка (0, 0) модели — в координатах силуэта, угол, отражён ли (целится влево), len — длина модели на
 * экране (вдоль взгляда на нас и от нас — короче), one — держит одной рукой; state — затвор, магазин, вспышка.
 */
export interface GunHold { id: WeaponId; x: number; y: number; ang: number; flip: boolean; len?: number; one?: boolean; state?: GunState }
/** Шаг: доля цикла из двух шагов, доля скорости шага 0..1. */
export interface StanceStep { phase: number; amt: number }

type Side = 'E' | 'SE' | 'S' | 'NE' | 'N';
type Spot = readonly [number, number, number, number];
type Table = Readonly<Record<Side, Spot>>;
const H = PIXEL.hold;
const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

/** Точка мира (px от центра персонажа) в координатах силуэта — линейно. */
export function worldToFigure(wx: number, wy: number): [number, number] {
  return [PIXEL.cx + wx / PIXEL.unit, PIXEL.ground + (wy - PIXEL.footY) / PIXEL.unit];
}

/** Труба РПГ лежит на плече этой точкой модели. */
const TUBE: readonly [number, number] = [-5, 0];
/** Задний край модели (приклад) по оси ствола, единицы модели. */
const butts = new Map<WeaponId, number>();
function buttOf(id: WeaponId): number {
  let v = butts.get(id);
  if (v === undefined) {
    v = 0;
    for (const p of WEAPON_SPRITES[id].parts) {
      if ('r' in p) v = Math.min(v, p.r[0]);
      else if ('p' in p) for (const [x] of p.p) v = Math.min(v, x);
    }
    butts.set(id, v);
  }
  return v;
}
/** У плеча (есть приклад), в руке (пистолет, дубинка, нож) или труба на плече. */
type Kind = 'long' | 'short' | 'tube';
function kindOf(id: WeaponId): Kind {
  const k = WEAPONS[id].class;
  return k === 'launcher' ? 'tube' : k === 'pistol' || k === 'magnum' || k === 'melee' || k === 'blade' ? 'short' : 'long';
}

const sideKey = (dir: PawnDir, turn: number): Side => (dir === 'E' || dir === 'W' ? 'E' : turn ? (dir === 'S' ? 'SE' : 'NE') : dir);
/** Рисунок стороны — зеркальный (запад и вполоборота к западу). */
const isWest = (dir: PawnDir, turn: number): boolean => dir === 'W' || ((dir === 'S' || dir === 'N') && turn < 0);

/** Поза: точка модели pivot — в (x, y), угол (рад), длина. */
interface Pose { x: number; y: number; a: number; len: number }
const near = (a: number, to: number): number => a + TAU * Math.round((to - a) / TAU);
function spot(t: Table, dir: PawnDir, turn: number): Pose {
  const s = t[sideKey(dir, turn)];
  const west = isWest(dir, turn);
  return { x: west ? 2 * PIXEL.cx - s[0] : s[0], y: s[1], a: west ? Math.PI - s[2] * DEG : s[2] * DEG, len: s[3] };
}
/** Смешать позы: угол — короткой дорогой. */
function mix(p: Pose, q: Pose, k: number): void {
  if (k <= 0) return;
  const a = near(q.a, p.a);
  p.x += (q.x - p.x) * k;
  p.y += (q.y - p.y) * k;
  p.a += (a - p.a) * k;
  p.len += (q.len - p.len) * k;
}
const smooth = (v: number): number => {
  const k = v < 0 ? 0 : v > 1 ? 1 : v;
  return k * k * (3 - 2 * k);
};

/** К бою: приклад (труба, рукоять пистолета) по направлению ствола; отдача откатывает назад. */
function aimPose(c: GunHolder, kind: Kind, ang: number): Pose {
  const cs = Math.cos(ang);
  const sn = Math.sin(ang);
  const len = 1 - H.squash * sn * sn;
  const a = ang + c.kick + c.sway;
  const back = Math.min(WEAPON_POSE.kickMax, c.recoil * WEAPON_POSE.kickPerDeg) * (PAWN.scale / PIXEL.unit) * 0.7;
  if (kind === 'short') {
    const P = H.pistol;
    return { x: PIXEL.cx + (P.x - back) * cs - sn * (sn < 0 ? P.back : P.side), y: P.cy + (P.y - back * 0.7) * sn, a, len };
  }
  const S = H.shoulder;
  if (kind === 'tube') return { x: S.x - S.rx * H.tube.side * sn - back * cs, y: H.tube.y + S.ry * cs, a, len };
  return { x: S.x - S.rx * sn - (S.tuck + back) * cs, y: S.y + S.ry * cs - (S.tuck + back) * 0.6 * sn, a, len };
}

/**
 * Ствол в руках: ang — куда смотрит ствол к бою, dir и turn — сторона корпуса (восемь сторон), swing — удар или блок
 * дубинкой и ножом (по их дуге — meleePose), reload — ход перезарядки 0..1 (−1 — нет). gunUp и lowered персонажа —
 * насколько ствол поднят и насколько опущен на бегу.
 */
export function gunStance(c: GunHolder, ang: number, dir: PawnDir, turn: number, swing: MeleeSwing | null = null, step: StanceStep | null = null, reload = -1): GunHold | null {
  const id = c.weapon;
  if (!id) return null;
  const kind = kindOf(id);
  const model = WEAPON_SPRITES[id];
  const melee = WEAPONS[id].mode === 'melee';
  const T = kind === 'short' ? H.short : H.long;
  const pivot: readonly [number, number] = kind === 'short' ? model.grip : kind === 'tube' ? TUBE : [buttOf(id), 0];
  const low = smooth(c.lowered);
  const up = swing ? 1 : smooth(c.gunUp ?? 0) * (melee ? 1 : 1 - low);
  // Труба: опущенной её держат за тот же конец, что и к плечу, — точка подвеса ближе к концу.
  const p = spot(T.carry, dir, turn);
  mix(p, spot(T.sprint, dir, turn), low);
  if (step && step.amt > 0) {
    const w = Math.sin(step.phase * TAU);
    const s = isWest(dir, turn) ? -1 : 1;
    const calm = 1 - up;
    p.y += H.bob.y * Math.cos(step.phase * TAU * 2) * step.amt * calm;
    p.a += (H.bob.ang * step.amt * (1 - low) + H.pump.ang * low) * DEG * w * calm;
    p.x += s * w * calm * (H.pump.x * low + (kind === 'short' ? H.swing * step.amt * (1 - low) : 0));
  }
  if (up > 0) {
    if (melee) {
      // Дубинка и нож к бою, в ударе и блоке — по позе оружия игры (дуга удара и блок — её же).
      const w = weaponPose(c, false, ang, swing);
      const [x, y] = worldToFigure(w.x - c.x, w.y - c.y);
      const [gx, gy] = gunPoint(pivot, x, y - PIXEL.gunLift, w.ang, w.flip);
      mix(p, { x: gx, y: gy, a: w.ang, len: 1 }, up);
    } else mix(p, aimPose(c, kind, ang), up);
  }
  if (reload >= 0 && kind !== 'tube') mix(p, spot(T.reload, dir, turn), smooth(Math.min(reload, 1 - reload) / H.mag.ease));
  if (!swing) {
    const lag = gunLag(c);
    p.x += lag.x / PIXEL.unit;
    p.y += lag.y / PIXEL.unit;
  }
  const flip = Math.cos(p.a) < 0;
  const [ox, oy] = gunPoint(pivot, 0, 0, p.a, flip, p.len);
  return { id, x: p.x - ox, y: p.y - oy, ang: p.a, flip, len: p.len, one: kind === 'short' && up < 0.5 && reload < 0 };
}

/** Вторая рука на стволе, единицы модели: на помпе — ходит с ней. */
const FP: [number, number] = [0, 0];
export function forePoint(g: GunHold): readonly [number, number] | null {
  const f = WEAPON_SPRITES[g.id].fore;
  if (!f || !g.state) return f;
  FP[0] = f[0] + foreShift(g.id, g.state);
  FP[1] = f[1];
  return FP;
}

/** Магазин вынут из ствола при ходе перезарядки u (рука унесла старый и ещё не вставила новый). */
export const magOut = (u: number): boolean => u >= H.mag.drop && u < H.mag.seat;

/** Кисть с магазином в перезарядке: от цевья к поясу, с магазином к горловине, дослала — обратно на цевьё. */
export interface ReloadHand { x: number; y: number; mag: boolean }
const RH: ReloadHand = { x: 0, y: 0, mag: false };
export function reloadHand(g: GunHold, dir: PawnDir, turn: number, u: number): ReloadHand {
  const M = H.mag;
  const model = WEAPON_SPRITES[g.id];
  const [wx, wy] = gunPoint(model.well ?? model.grip, g.x, g.y, g.ang, g.flip, g.len);
  const [fx, fy] = gunPoint(model.fore ?? model.grip, g.x, g.y, g.ang, g.flip, g.len);
  const b = M.belt[sideKey(dir, turn)];
  const bx = isWest(dir, turn) ? 2 * PIXEL.cx - b[0] : b[0];
  const by = b[1];
  const go = (x0: number, y0: number, x1: number, y1: number, k: number): void => {
    const e = smooth(k);
    RH.x = x0 + (x1 - x0) * e;
    RH.y = y0 + (y1 - y0) * e;
  };
  RH.mag = u >= M.pouch && u < M.seat;
  if (u < M.drop) go(fx, fy, wx, wy, u / M.drop);
  else if (u < M.pouch) go(wx, wy, bx, by, (u - M.drop) / (M.pouch - M.drop));
  else if (u < M.seat) go(bx, by, wx, wy, (u - M.pouch) / (M.seat - M.pouch));
  else if (u < M.back) go(wx, wy, wx, wy, 1);
  else go(wx, wy, fx, fy, (u - M.back) / (1 - M.back));
  return RH;
}

const shown = { x: 0, y: 0 };
/** Точка силуэта — px мира от центра персонажа (общий объект): крупное тело — от подошв, присел — корпус ниже. */
function toWorld(c: Character, x: number, y: number): { x: number; y: number } {
  const k = PIXEL.unit * bodySizeOf(c.faction, c.profession);
  shown.x = (x - PIXEL.cx) * k;
  shown.y = PIXEL.footY + (y + (c.crouch ? STANCE.poses.crouch[0].drop : 0) - PIXEL.ground) * k;
  return shown;
}

/**
 * Дуло ствола, поднятого к бою по направлению ang, px мира от центра персонажа (общий объект) — там же, где его рисует
 * пиксельная пешка: приклад в плече, отдача откатывает и уводит. Чистая функция направления и отдачи — без шага, инерции и
 * подъёма ствола: отсюда вылетает пуля (CombatSystem, часть мира barrel).
 */
export function barrelPoint(c: Character, id: WeaponId, ang: number): { x: number; y: number } {
  const kind = kindOf(id);
  const model = WEAPON_SPRITES[id];
  const p = aimPose(c, kind, ang);
  const flip = Math.cos(p.a) < 0;
  const pivot: readonly [number, number] = kind === 'short' ? model.grip : kind === 'tube' ? TUBE : [buttOf(id), 0];
  const [ox, oy] = gunPoint(pivot, 0, 0, p.a, flip, p.len);
  const [x, y] = gunPoint(model.muzzle, p.x - ox, p.y - oy, p.a, flip, p.len);
  return toWorld(c, x, y);
}

/**
 * Точка поднятого ствола на рисунке, px мира от центра персонажа (общий объект): дуло — вспышка, окно выброса — гильза;
 * с инерцией ствола на ходу.
 */
function shownPoint(c: Character, p: readonly [number, number]): { x: number; y: number } | null {
  const up = c.gunUp;
  const low = c.lowered;
  c.gunUp = 1;
  c.lowered = 0;
  const g = gunStance(c, c.facing, VIEW_DIR[c.view], VIEW_TURN[c.view]);
  c.gunUp = up;
  c.lowered = low;
  if (!g) return null;
  const [x, y] = gunPoint(p, g.x, g.y, g.ang, g.flip, g.len);
  return toWorld(c, x, y);
}
export function shownMuzzle(c: Character): { x: number; y: number } | null {
  return c.weapon && WEAPONS[c.weapon].mode !== 'melee' ? shownPoint(c, WEAPON_SPRITES[c.weapon].muzzle) : null;
}
/** Окно выброса гильз (null — у ствола его нет). */
export function shownPort(c: Character): { x: number; y: number } | null {
  const p = c.weapon ? WEAPON_SPRITES[c.weapon].port : null;
  return p && shownPoint(c, p);
}
