import type { Character } from './Character';
import { WEAPONS, type WeaponId } from '../config/items';
import { HEFT } from '../config/heft';
import { WEAPON_SPRITES, WEAPON_POSE } from '../config/weaponSprites';
import { PAWN } from '../config/pawns';
import type { MeleeSwing } from './meleePose';

/**
 * Поза оружия: рукоять (мир, px), угол ствола и отражение (целится влево — модель отражена по
 * вертикали, чтобы магазин и рукоять оставались снизу).
 */
export interface Pose {
  x: number;
  y: number;
  ang: number;
  flip: boolean;
}

/** Всё, что поза оружия берёт у персонажа; «манекен» окон (ui/pawnFigure) заполняет ровно это. */
export type GunHolder = Pick<Character, 'x' | 'y' | 'weapon' | 'facing' | 'recoil' | 'kick' | 'lowered' | 'sway' | 'gaitAx' | 'gaitAy'> & {
  /** Ствол поднят к бою 0..1 (Character.gunUp) — только для стойки пиксельной пешки. */
  gunUp?: number;
};

/**
 * ang — куда держит ствол (по умолчанию — куда смотрит; на ходу без прицела — по ходу); swing — дубинка
 * или нож в ударе и блоке (entities/meleePose): поворот и вынос.
 */
export function weaponPose(c: GunHolder, reloading: boolean, ang: number = c.facing, swing: MeleeSwing | null = null): Pose {
  const flip = Math.cos(ang) < 0;
  const kick = Math.min(WEAPON_POSE.kickMax, c.recoil * WEAPON_POSE.kickPerDeg);
  // Длинный ствол (винтовка, РПГ) — у плеча: рукоять ближе к телу.
  const long = c.weapon ? isLong(c.weapon) : false;
  // Опущен на бегу (вес тела) — рукоять ближе к телу, дуло к земле.
  const low = c.lowered;
  const d = (WEAPON_POSE.hold - kick - (long ? WEAPON_POSE.shoulder : 0) - low * HEFT.gun.lowIn) * PAWN.scale + (swing?.dExt ?? 0);
  // Перезарядка — ствол опущен (к низу экрана с той стороны, куда смотрит); отдача уводит ствол.
  const down = low * HEFT.gun.lowTilt;
  const tilt = reloading ? (flip ? -WEAPON_POSE.reloadTilt : WEAPON_POSE.reloadTilt) : c.kick + c.sway + (flip ? -down : down);
  // Удар дугой: рука с оружием идёт по дуге вокруг плеча, клинок смотрит по ходу руки.
  const arm = ang + (swing?.dAng ?? 0) * 0.6;
  return { x: c.x + Math.cos(arm) * d, y: c.y + WEAPON_POSE.y * PAWN.scale + Math.sin(arm) * d, ang: ang + tilt + (swing?.dAng ?? 0), flip };
}

const lag = { x: 0, y: 0 };
/**
 * Инерция ствола (визуал веса, HEFT.gun; только отрисовка — дульный срез и пуля от неё не зависят): разгоняется — ствол
 * отстаёт, тормозит — уходит вперёд, тяжёлый — дальше. Сдвиг рукояти, px мира (общий объект — скопировать, если нужен
 * дольше вызова).
 */
export function gunLag(c: GunHolder): { x: number; y: number } {
  const G = HEFT.gun;
  const kg = c.weapon ? WEAPONS[c.weapon].weight : 0;
  const k = -(G.lag * (1 + kg * G.perKg)) / HEFT.body.accelNorm;
  let x = c.gaitAx * k;
  let y = c.gaitAy * k;
  const len = Math.hypot(x, y);
  if (len > G.lagMax) {
    x *= G.lagMax / len;
    y *= G.lagMax / len;
  }
  lag.x = x;
  lag.y = y;
  return lag;
}

const longCache = new Map<WeaponId, boolean>();
/** Длинная модель (от приклада до дула длиннее WEAPON_POSE.long). */
function isLong(id: WeaponId): boolean {
  let v = longCache.get(id);
  if (v === undefined) {
    let x0 = 0;
    for (const p of WEAPON_SPRITES[id].parts) if ('r' in p) x0 = Math.min(x0, p.r[0]);
    else if ('p' in p) for (const [x] of p.p) x0 = Math.min(x0, x);
    v = WEAPON_SPRITES[id].muzzle[0] - x0 > WEAPON_POSE.long;
    longCache.set(id, v);
  }
  return v;
}

/** Дульный срез в мире (для трассера и вспышки). */
export function muzzleWorld(c: Character, id: WeaponId, reloading = false): { x: number; y: number } {
  const p = weaponPose(c, reloading);
  const [mx, my0] = WEAPON_SPRITES[id].muzzle;
  const k = WEAPON_POSE.scale * PAWN.scale;
  const my = (p.flip ? -my0 : my0) * k;
  const cs = Math.cos(p.ang);
  const sn = Math.sin(p.ang);
  return { x: p.x + cs * mx * k - sn * my, y: p.y + sn * mx * k + cs * my };
}
