import { describe, expect, it } from 'vitest';
import { lookCatalog } from '../src/dev/pixelLooks';
import { resolve } from '../src/entities/pixel/pixelSpec';
import { paintLegs, paintUpper } from '../src/entities/pixel/pixelBody';
import { lum } from '../src/entities/pixel/grid';
import { PIXEL } from '../src/config/pixelPawns';

/** Тактическое снаряжение и броня Легиона (entities/pixel/pixelGear.ts): форма шлемов, детали, энергия, свет. */
describe('снаряжение пиксельных пешек', () => {
  const catalog = lookCatalog();
  const by = (t: string) => resolve(catalog.find((e) => e.title === t)!.look);
  const stand = { legs: 'stand' as const, frame: 0 };

  it('шлемы — куполом, не коробкой: углы над головой пусты, у MICH — чашки гарнитуры на ушах', () => {
    const mich = paintUpper(by('Ветеран'), 'S');
    expect(mich.get(8, 2)).toBeNull();
    expect(mich.get(9, 2)).not.toBeNull();
    // Чашки гарнитуры — тёмные, шире головы с обеих сторон.
    expect(lum(mich.get(6, 8)!)).toBeLessThan(0.3);
    expect(lum(mich.get(17, 8)!)).toBeLessThan(0.3);
    // У каски ВС щиток у части бойцов поднят над куполом (cpDetails) — смотрим с опущенным.
    const cop = catalog.find((e) => e.title === 'Патрульный')!.look;
    const closed = Array.from({ length: 60 }, (_, i) => resolve({ ...cop, seed: cop.seed + i })).find((q) => q.detail?.visor !== 'up' && !q.detail?.aerial)!;
    const flak = paintUpper(closed, 'S');
    expect(flak.get(7, 1)).toBeNull();
    expect(flak.get(10, 1)).not.toBeNull();
    // Поля каски шире купола.
    expect(flak.get(6, 6)).not.toBeNull();
    const recon = paintUpper(by('Спецназ'), 'S');
    expect(recon.get(7, 2)).toBeNull();
    expect(recon.get(9, 11)).toBeNull();
    expect(recon.get(10, 8)).toBe(by('Спецназ').eye);
    expect(recon.get(13, 8)).toBe(by('Спецназ').eye);
  });

  it('Легион: большой светлый визор в тёмной рамке, у альфы — полоса глаз, ядро на груди цвета энергии; у претора визор чистый', () => {
    const a = by('LGN.ALPHA');
    expect(a.energy).toBe(a.eye);
    expect(a.glow).toBe(a.eye);
    const ua = paintUpper(a, 'S');
    expect(ua.get(10, 7)).toBe(a.eye);
    expect(ua.get(13, 7)).toBe(a.eye);
    expect(ua.get(12, 15)).toBe(a.energy);
    // Тёмная рамка визора, светлые боковые пластины за ней; гребня над шлемом нет.
    expect(lum(ua.get(8, 6)!)).toBeLessThan(0.3);
    expect(lum(ua.get(6, 6)!)).toBeGreaterThan(lum(ua.get(8, 6)!));
    expect(ua.get(11, -2)).toBeNull();
    const k = by('LGN.PRAETOR');
    expect(k.crest).toBe(true);
    const uk = paintUpper(k, 'S');
    expect(uk.get(11, -2)).toBeNull();
    expect(uk.get(11, 7)).not.toBe(k.eye);
    expect(lum(uk.get(11, 7)!)).toBeGreaterThan(0.7);
    // Глава восстания в трофейной силовой броне — без энергии: пластины без огней.
    expect(by('Глава восстания').energy).toBeNull();
  });

  it('силовая броня — поножи и наручи цвета брони; армия в плитнике и разгрузке — наколенники; патрульный — без', () => {
    const a = by('LGN.ALPHA');
    expect(a.greaves).toBe(a.armorColor);
    expect(a.bracers).toBe(a.armorColor);
    expect(paintLegs(a, 'S', stand).get(9, 25)).toBe(a.armorColor);
    expect(a.legsKey).toContain(a.armorColor);
    const v = by('Ветеран');
    expect(v.knees).toBe(PIXEL.gear.knee);
    expect(paintLegs(v, 'S', stand).get(10, 25)).toBe(PIXEL.gear.knee);
    expect(by('Солдат').knees).toBe(PIXEL.gear.knee);
    expect(by('Патрульный').knees).toBeNull();
    // Наколенник сзади не виден.
    expect(paintLegs(v, 'N', stand).get(10, 25)).not.toBe(PIXEL.gear.knee);
  });

  it('плитник: подсумки с клапанами светлее, между подсумками — тёмная щель; рация с антенной над плечом', () => {
    const v = by('Ветеран');
    expect(v.armor).toBe('plate');
    const u = paintUpper(v, 'S');
    expect(lum(u.get(9, 17)!)).toBeGreaterThan(lum(u.get(9, 18)!));
    expect(lum(u.get(10, 18)!)).toBeLessThan(lum(u.get(9, 18)!));
    expect(v.acc.has('radio')).toBe(true);
    expect(u.get(15, 11)).toBe(PIXEL.gear.antenna);
  });

  it('светится только высокотехнологичное: визоры и энергия — да, противогаз патрульного — нет', () => {
    expect(by('Патрульный').glow).toBeNull();
    expect(by('Спецназ').glow).toBe(by('Спецназ').eye);
    const epu = by('Командир');
    expect(epu.energy).toBe(epu.eye);
    expect(epu.glow).toBe(epu.eye);
    expect(by('Санитар').glow).not.toBeNull();
  });
});
