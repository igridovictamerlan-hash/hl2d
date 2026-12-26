import { describe, expect, it } from 'vitest';
import { CIVIL } from '../src/config/civilWear';
import { CLOTHES, CLOTH_ITEMS, type ClothTier } from '../src/config/clothes';
import type { Character } from '../src/entities/Character';
import type { PawnLook } from '../src/entities/PawnRenderer';
import { civilOf } from '../src/entities/pixel/civilLook';
import { civilArtErrors } from '../src/entities/pixel/civilWear';
import type { Grid } from '../src/entities/pixel/grid';
import { ARM_A, ARM_B, paintArmE, paintArmsSN, paintLegs, paintUpper } from '../src/entities/pixel/pixelBody';
import { resolve } from '../src/entities/pixel/pixelSpec';
import { lookCatalog } from '../src/dev/pixelLooks';
import { clothesOf } from '../src/systems/Gear';

const TIERS: ClothTier[] = ['poor', 'middle', 'rich'];
const pic = (g: Grid): string => g.c.map((c) => c ?? '.').join('');
const colors = (g: Grid): number => new Set(g.c.filter(Boolean)).size;
/** Горожанин в этих вещах каталога. */
const dressed = (gear: Record<string, string>, seed: number, fem = false): PawnLook =>
  ({ faction: 'citizen', rank: 0, color: '#4f6d8f', seed, fem, profession: null, clothes: clothesOf(gear as unknown as Character['gear']), clothesKey: Object.values(gear).join('|') });
/** Случайные жители: вещи по достатку. */
const people = (n: number): PawnLook[] => Array.from({ length: n }, (_, i) => {
  const gear: Record<string, string> = {};
  for (const slot of ['top', 'outer', 'hat', 'neck', 'feet']) {
    const list = CLOTH_ITEMS.filter((it) => it.fashion.slot === slot && it.fashion.tier === TIERS[i % 3]);
    if (list.length && (slot === 'top' || (i * 7 + slot.length) % 3)) gear[slot] = list[(i * 31 + slot.length * 5) % list.length].id;
  }
  return dressed(gear, Math.imul(i + 1, 2654435761) >>> 0, i % 2 === 1);
});

describe('Одежда горожан (civilWear)', () => {
  it('карты вещей ровные, знаки известны', () => {
    expect(civilArtErrors()).toEqual([]);
  });

  it('у каждой вещи каталога — свой подробный рисунок со всех сторон', () => {
    const seen = new Map<string, string>();
    for (const f of CLOTHES.fashions) {
      const it = CLOTH_ITEMS.find((q) => q.fashion === f)!;
      const sp = resolve(dressed(f.slot === 'top' ? { top: it.id } : { top: 'cl_shirt_moloko', [f.slot]: it.id }, 1004, f.who === 'f'));
      expect(sp.fine, f.id).toBe(true);
      if (f.slot === 'hat') expect(sp.fineHat, f.id).toBe(true);
      if (f.slot !== 'top' && f.slot !== 'outer') continue;
      for (const d of ['S', 'N', 'E'] as const) {
        const g = paintUpper(sp, d);
        expect(colors(g), `${f.id} ${d}`).toBeGreaterThan(10);
        const k = `${f.slot}${d}${pic(g)}`;
        expect(seen.get(k), `${f.id} как ${seen.get(k)}`).toBeUndefined();
        seen.set(k, f.id);
      }
    }
  });

  it('личные детали — всегда одни и те же у человека и разные у разных людей', () => {
    for (const t of TIERS) {
      const all = Array.from({ length: 200 }, (_, i) => civilOf(i * 7919 + 3, t, i % 2 === 0));
      expect(civilOf(3, t, true)).toEqual(all[0]);
      expect(new Set(all.map((c) => JSON.stringify(c))).size).toBeGreaterThan(190);
      for (const [slot, w] of Object.entries(CIVIL.extras[t])) {
        for (const [name, k] of Object.entries(w)) if (k >= 1 && !(slot === 'beard' && name !== 'none') && name !== 'purse') expect(all.some((c) => (c as unknown as Record<string, unknown>)[slot] === name), `${t} ${slot} ${name}`).toBe(true);
      }
    }
  });

  it('у женщин нет бороды и лысины, у мужчин — пучка', () => {
    for (let i = 0; i < 300; i++) {
      const f = resolve(dressed({ top: 'cl_shirt_moloko' }, i * 7919 + 1, true));
      expect(f.civ!.beard).toBe('none');
      expect(f.hairStyle).not.toBe('bald');
      expect(f.stubble).toBe(false);
      expect(resolve(dressed({ top: 'cl_shirt_moloko' }, i * 7919 + 1, false)).hairStyle).not.toBe('bun');
    }
  });

  it('одинаковый ключ слоя — одинаковые ноги и руки', () => {
    const legs = new Map<string, string>();
    const arms = new Map<string, string>();
    const list = [...people(400), ...lookCatalog().map((q) => q.look)];
    for (const look of list) {
      const sp = resolve(look);
      const l = pic(paintLegs(sp, 'S', { legs: 'stand', frame: 0 })) + pic(paintLegs(sp, 'E', { legs: 'walk', frame: 1 }));
      const a = pic(paintArmsSN(sp, 'S', { legs: 'stand', frame: 0 }, ARM_A | ARM_B)) + pic(paintArmE(sp, { legs: 'walk', frame: 1 }, false));
      expect(legs.get(sp.legsKey) ?? l).toBe(l);
      expect(arms.get(sp.armsKey) ?? a).toBe(a);
      legs.set(sp.legsKey, l);
      arms.set(sp.armsKey, a);
    }
    // Общих слоёв ног немного: кэш частей (PIXEL.cache.parts) не перебирает заново.
    expect(new Set(people(400).map((q) => resolve(q).legsKey)).size).toBeLessThan(100);
  });

  it('стража, армия и Легион рисуются по-своему', () => {
    for (const q of lookCatalog()) {
      if (/Горожане|Стороны/.test(q.group)) continue;
      const sp = resolve(q.look);
      expect([sp.fine, sp.fineHat, sp.civ], q.title).toEqual([false, false, null]);
    }
  });
});
