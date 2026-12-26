import { describe, expect, it } from 'vitest';
import { AIRLIFT } from '../src/config/airlift';
import { colorsOf, CP_UNIT, type CpUnitId } from '../src/config/factions';
import { PIXEL } from '../src/config/pixelPawns';
import type { PawnLook } from '../src/entities/PawnRenderer';
import { cpDetailErrors, cpPads } from '../src/entities/pixel/cpDetails';
import { cpArtErrors, cpSet, cpThin } from '../src/entities/pixel/cpGear';
import { ARM_A, ARM_B, paintArmE, paintArmsSN, paintCaps, paintLegs, paintUpper, type BodyDir } from '../src/entities/pixel/pixelBody';
import { resolve } from '../src/entities/pixel/pixelSpec';

/** Снаряжение и личные детали Внутренней стражи (entities/pixel/cpGear.ts, cpDetails.ts). */
describe('бойцы ВС: броня по должности и личные детали', () => {
  const lookOf = (unit: CpUnitId, seed: number, more: Partial<PawnLook> = {}): PawnLook => ({ faction: 'cp', rank: CP_UNIT[unit], color: colorsOf('cp', CP_UNIT[unit]).color, seed, profession: null, ...more });
  const seeds = Array.from({ length: 80 }, (_, i) => (i * 2654435761) >>> 0);
  const DIRS: BodyDir[] = ['S', 'E', 'N'];
  const stand = { legs: 'stand' as const, frame: 0 };

  it('карты пикселей ровные, у каждой детали из весов есть рисунок', () => {
    expect(cpArtErrors()).toEqual([]);
    expect(cpDetailErrors()).toEqual([]);
  });

  it('старший патрульный и сержант — в «Заслоне», спецназ — в «Дозоре», патрульный — в мягком жилете без щитков', () => {
    for (const seed of seeds.slice(0, 10)) {
      expect(cpSet(resolve(lookOf('pcu2', seed)))).toBe('zaslon');
      expect(cpSet(resolve(lookOf('pcu1', seed)))).toBe('zaslon');
      expect(cpSet(resolve(lookOf('su3', seed)))).toBe('dozor');
      const p = resolve(lookOf('pcu3', seed));
      expect(cpSet(p)).toBe('light');
      expect(p.knees).toBeNull();
      expect(p.bracers).toBeNull();
    }
  });

  it('близнецов нет: из 80 бойцов набор деталей повторяется не чаще чем у двух, у одного человека он всегда тот же', () => {
    for (const unit of ['pcu2', 'pcu1', 'su3'] as CpUnitId[]) {
      const sets = seeds.map((s) => JSON.stringify(resolve(lookOf(unit, s)).detail));
      expect(new Set(sets).size, unit).toBeGreaterThanOrEqual(78);
      expect(seeds.map((s) => JSON.stringify(resolve(lookOf(unit, s)).detail)), unit).toEqual(sets);
    }
  });

  it('у сержанта — всегда длинная антенна и рация за спиной, у старшего патрульного такой антенны нет', () => {
    for (const seed of seeds) {
      expect(resolve(lookOf('pcu1', seed)).detail).toMatchObject({ aerial: 'whip', back: 'radio' });
      expect(resolve(lookOf('pcu2', seed)).detail?.aerial).not.toBe('whip');
    }
  });

  it('антенны не выходят за сетку пешки', () => {
    const { w, h, ox, oy } = PIXEL.grid;
    for (const unit of ['pcu2', 'pcu1', 'su3', 'su2'] as CpUnitId[]) for (const seed of seeds) for (const dir of DIRS) for (const [x, y] of cpThin(resolve(lookOf(unit, seed)), dir)) {
      expect(x + ox >= 0 && x + ox < w && y + oy >= 0 && y + oy < h, `${unit} ${dir} ${x},${y}`).toBe(true);
    }
  });

  it('временная повязка десанта видна на любом бойце: и на наплечнике, и на рукаве; своя повязка под ней не рисуется', () => {
    for (const unit of ['pcu3', 'pcu2', 'pcu1', 'su3'] as CpUnitId[]) for (const seed of seeds.slice(0, 24)) {
      const sp = resolve(lookOf(unit, seed, { armband: AIRLIFT.band }));
      expect(sp.detail?.band).toBeUndefined();
      for (const dir of DIRS) {
        let found = false;
        const see = (c: string | null) => { if (c === AIRLIFT.band) found = true; };
        // Лента по каске — того же цвета: считаем только ниже шеи.
        paintUpper(sp, dir).map((c, _x, y) => { if (y - PIXEL.grid.oy > 13) see(c); return null; });
        // Сбоку наплечник — отдельным слоем, поверх руки.
        if (dir === 'E') paintCaps(sp, 'E')?.map((c) => { see(c); return null; });
        if (cpPads(sp) !== 'both' || cpSet(sp) === 'light') (dir === 'E' ? paintArmE(sp, stand, false) : paintArmsSN(sp, dir, stand, ARM_A | ARM_B)).map((c) => { see(c); return null; });
        expect(found, `${unit} ${seed} ${dir}`).toBe(true);
      }
    }
  });

  it('ноги и руки — общие слои: у восьмидесяти бойцов одной должности их не больше трёх десятков', () => {
    for (const unit of ['pcu2', 'su3'] as CpUnitId[]) {
      const all = seeds.map((s) => resolve(lookOf(unit, s)));
      expect(new Set(all.map((p) => p.legsKey)).size, unit).toBeLessThanOrEqual(30);
      expect(new Set(all.map((p) => p.armsKey)).size, unit).toBeLessThanOrEqual(30);
      expect(paintLegs(all[0], 'S', stand).get(9, 25)).not.toBeNull();
    }
  });
});
