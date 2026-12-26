/**
 * Падение человека (docs/combat.md «Падение тела»): с чем и как он упал — записывает бой, читает только отрисовка
 * (entities/ragdoll.ts разыгрывает его по суставам). Одно падение — один объект: тяжелораненый, что потом умер, лежит
 * так же, как упал; меловой контур — по той же позе. Без случайностей боя: всё разное — от seed.
 */
import type { Character } from './Character';
import type { WeaponId } from '../config/items';
import { bodySizeOf } from '../config/pawns';
import { RAGDOLL } from '../config/ragdoll';

export type FallZone = 'head' | 'torso' | 'arm' | 'leg' | 'blast';

/** Встряска лежащего тела: добили, рядом рвануло. */
export interface FallJolt {
  at: number;
  ang: number;
  push: number;
  zone: FallZone;
}

export interface Fall {
  /** Когда упал (время боя). */
  at: number;
  /** Куда толкнуло, рад, и как сильно, px/с (0 — просто осел). */
  ang: number;
  push: number;
  /** С какой скоростью двигался, px/с. */
  vx: number;
  vy: number;
  zone: FallZone;
  /** Потерял сознание от раны, без удара в этот миг. */
  faint: boolean;
  /** Каким боком к нам стоял; сидел на корточках или на колене. */
  dir: 'S' | 'N' | 'E' | 'W';
  low: boolean;
  /** Размер тела (легионер крупнее). */
  size: number;
  seed: number;
  /** Ствол, что был в руках: вылетает и ложится рядом. */
  weapon: WeaponId | null;
  jolts: FallJolt[];
}

/** Толчок удара уроном dmg, px/с. */
export function pushOf(dmg: number): number {
  const P = RAGDOLL.push;
  return Math.min(P.max, P.base + Math.max(0, dmg) * P.perDamage);
}

/** Падение c сейчас: ang — куда толкнуло, push — px/с (0 — осел сам). */
export function newFall(c: Character, now: number, ang: number, push: number, zone: FallZone | null, low = false): Fall {
  return {
    at: now,
    ang,
    push,
    vx: c.vx,
    vy: c.vy,
    zone: zone ?? 'torso',
    faint: push <= 0,
    dir: c.bodyDir,
    low,
    size: bodySizeOf(c.faction, c.profession),
    seed: (Math.imul(c.pid + 1, 2654435761) ^ Math.imul(Math.floor(now * 1000) + 7, 1597334677)) >>> 0,
    weapon: c.weapon,
    jolts: [],
  };
}
