import { describe, expect, it } from 'vitest';
import { gunStance, reloadHand } from '../src/entities/pixel/gunStance';
import { gunPoint } from '../src/entities/pixel/pixelWeapons';
import { elbowOf, frameGrid, newFrame, type PixelFrame } from '../src/entities/pixel/pixelPawn';
import { footAt, turnedFrom, turnedTo } from '../src/entities/pixel/pixelBody';
import { WEAPON_SPRITES } from '../src/config/weaponSprites';
import { WEAPONS, type WeaponId } from '../src/config/items';
import { PIXEL } from '../src/config/pixelPawns';
import { lookCatalog } from '../src/dev/pixelLooks';
import type { GunHolder } from '../src/entities/weaponPose';
import type { PawnDir } from '../src/entities/PawnRenderer';

const hold = (weapon: WeaponId, gunUp: number, lowered = 0): GunHolder => ({ x: 0, y: 0, weapon, facing: 0, recoil: 0, kick: 0, lowered, sway: 0, gaitAx: 0, gaitAy: 0, gunUp });
const VIEWS: [PawnDir, number, number][] = [['E', 0, 0], ['S', 1, Math.PI / 4], ['S', 0, Math.PI / 2], ['S', -1, (3 * Math.PI) / 4], ['W', 0, Math.PI], ['N', -1, (-3 * Math.PI) / 4], ['N', 0, -Math.PI / 2], ['N', 1, -Math.PI / 4]];
const RIFLES = ['mp7', 'm4a4', 'ak74', 'ar2', 'spas12', 'sniper'] as WeaponId[];
/** Задний край модели (приклад) в координатах силуэта. */
function butt(id: WeaponId, g: NonNullable<ReturnType<typeof gunStance>>): [number, number] {
  let x = 0;
  for (const p of WEAPON_SPRITES[id].parts) if ('r' in p) x = Math.min(x, p.r[0]);
  else if ('p' in p) for (const [q] of p.p) x = Math.min(x, q);
  return gunPoint([x, 0], g.x, g.y, g.ang, g.flip, g.len);
}

describe('стойка с оружием', () => {
  it('к бою: ствол — точно на цель, приклад — в плече, а не за спиной и не у живота', () => {
    for (const id of RIFLES) for (const [dir, turn, ang] of VIEWS) {
      const g = gunStance(hold(id, 1), ang, dir, turn)!;
      expect(Math.cos(g.ang - ang), `${id} ${dir}${turn}`).toBeCloseTo(1, 6);
      const [bx, by] = butt(id, g);
      expect(Math.hypot(bx - PIXEL.hold.shoulder.x, by - PIXEL.hold.shoulder.y), `${id} ${dir}${turn}`).toBeLessThan(6);
    }
  });

  it('без дела ствол опущен дулом к земле, на бегу — у груди; запад — зеркало востока', () => {
    for (const id of RIFLES) {
      for (const [dir, turn, ang] of VIEWS) expect(Math.sin(gunStance(hold(id, 0), ang, dir, turn)!.ang), `${id} ${dir}${turn}`).toBeGreaterThan(0.4);
      expect(Math.sin(gunStance(hold(id, 0, 1), 0, 'E', 0)!.ang), id).toBeLessThan(-0.3);
      const e = gunStance(hold(id, 0), 0, 'E', 0)!;
      const w = gunStance(hold(id, 0), Math.PI, 'W', 0)!;
      expect(w.x).toBeCloseTo(2 * PIXEL.cx - e.x, 5);
      expect(w.y).toBeCloseTo(e.y, 5);
      expect(w.flip).toBe(!e.flip);
    }
  });

  it('пистолет и дубинку без дела держит одной рукой, к бою пистолет — двумя', () => {
    expect(gunStance(hold('usp', 0), 0, 'E', 0)!.one).toBe(true);
    expect(gunStance(hold('usp', 1), 0, 'E', 0)!.one).toBe(false);
    expect(gunStance(hold('stunstick', 0), 0, 'S', 0)!.one).toBe(true);
    expect(gunStance(hold('ak74', 0), 0, 'E', 0)!.one).toBe(false);
  });

  it('любой ствол, любая сторона, подъём и ход перезарядки — руки достают, без рывков', () => {
    for (const id of Object.keys(WEAPONS) as WeaponId[]) for (const [dir, turn, ang] of VIEWS) {
      let px = NaN;
      let py = NaN;
      for (let u = 0; u <= 1.0001; u += 0.01) {
        const g = gunStance(hold(id, 0), ang, dir, turn, null, null, u)!;
        const h = reloadHand(g, dir, turn, u);
        expect(Math.hypot(h.x - PIXEL.cx, h.y - 18), `${id} ${dir}${turn} ${u}`).toBeLessThan(20);
        if (!Number.isNaN(px)) expect(Math.hypot(h.x - px, h.y - py), `${id} ${dir}${turn} ${u}`).toBeLessThan(5);
        px = h.x;
        py = h.y;
      }
    }
  });
});

describe('тело вполоборота и шаг', () => {
  const look = lookCatalog()[0].look;
  const frame = (extra: Partial<PixelFrame>): PixelFrame => ({ ...newFrame(), ...extra });

  it('диагональ — свой рисунок: не анфас, не профиль и не зеркало другой диагонали', () => {
    const s = frameGrid(look, frame({ dir: 'S' })).c.join();
    const se = frameGrid(look, frame({ dir: 'S', turn: 1 })).c.join();
    const sw = frameGrid(look, frame({ dir: 'S', turn: -1 })).c.join();
    const e = frameGrid(look, frame({ dir: 'E' })).c.join();
    expect(new Set([s, se, sw, e]).size).toBe(4);
  });

  it('поворот не рвёт рисунок: столбцы идут по порядку, глаза остаются на лице', () => {
    for (const side of [-1.7, 1.7, -1, 1, 2, -2]) for (const y of [8, 18]) {
      for (let x = 3; x < 21; x++) expect(turnedFrom(x + 1, y, side)).toBeGreaterThanOrEqual(turnedFrom(x, y, side));
    }
    for (const side of [-1.7, 1.7]) {
      const [a, b] = [turnedTo(10, 8, side), turnedTo(13, 8, side)];
      expect(b).toBeGreaterThan(a);
      expect(a).toBeGreaterThanOrEqual(8);
      expect(b).toBeLessThanOrEqual(15);
    }
  });

  it('ступня в цикле: на земле стоит, в переносе поднята, вынос без скачков', () => {
    for (const run of [false, true]) {
      const st = (run ? PIXEL.stride.run : PIXEL.stride.walk).stance;
      for (let t = 0; t < 1; t += 0.01) {
        const a = footAt(t, run);
        const b = footAt(t + 0.01, run);
        expect(Math.abs(a.f - b.f)).toBeLessThan(0.09);
        expect(Math.abs(a.lift - b.lift)).toBeLessThan(0.6);
        if (t < st) expect(a.lift).toBe(0);
        else if (t > st + 0.02) expect(a.lift).toBeGreaterThan(0);
      }
    }
  });

  it('локоть: у согнутой руки ниже прямой плечо — кисть, у вытянутой — на ней', () => {
    const [, y] = elbowOf([11, 14], 17, 15, -1);
    expect(y).toBeGreaterThan(16);
    const [, y2] = elbowOf([11, 14], 23, 14, -1);
    expect(y2).toBeCloseTo(14, 6);
  });
});
