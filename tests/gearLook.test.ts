import { describe, expect, it } from 'vitest';
import { CLOTH_ITEMS } from '../src/config/clothes';
import { ITEMS, type GearId } from '../src/config/items';
import { UNIFORM_PIECES } from '../src/config/uniforms';
import { createCharacter } from '../src/entities/factory';
import { EntityRenderer } from '../src/entities/EntityRenderer';
import { lookKey, resolve } from '../src/entities/pixel/pixelSpec';
import { CP_UNIT, type FactionId } from '../src/config/factions';
import type { ProfessionId } from '../src/config/professions';
import { issueKit, issueUniform, refreshClothes } from '../src/systems/Gear';
import { iconOf } from '../src/ui/icons';
import { makeSim } from './simHarness';

const cloth = (id: string) => CLOTH_ITEMS.find((it) => it.fashion.id === id)!;

describe('надетое видно на пешке', () => {
  const sim = makeSim(5301);
  const view = new EntityRenderer();
  const wearing = (faction: FactionId, profession: ProfessionId | null, ids: GearId[]) => {
    const c = createCharacter(sim.entities, sim.ctx.rng, faction, 100, 100, true, 0);
    c.profession = profession;
    c.gear = {};
    refreshClothes(c);
    const before = view.lookOf(c);
    for (const id of ids) c.gear[ITEMS[id].gear!.slot] = id;
    refreshClothes(c);
    const look = view.lookOf(c);
    // Ключ кэша спрайтов другой — иначе на экране осталась бы прежняя картинка.
    expect(lookKey(look), ids.join('+')).not.toBe(lookKey(before));
    return resolve(look);
  };

  it('одна кепка, ботинки или шарф — без своего низа и верха', () => {
    const cap = wearing('citizen', null, ['cap']);
    expect(cap.head).toBe('flatcap');
    expect(cap.topKind).toBe('jumpsuit');
    expect(wearing('citizen', null, [cloth('scarf').id]).neck).toBe('scarf');
    const boots = cloth('valenki');
    expect(wearing('citizen', null, [boots.id]).boots).toBe(boots.piece.boots);
  });

  it('работник ТС, партизан и Комендант в пальто — под ним их одежда, убор вместо своего', () => {
    for (const [f, prof] of [['cwu', 'janitor'], ['rebel', 'partisan'], ['admin', null]] as [FactionId, ProfessionId | null][]) {
      const bare = wearing(f, prof, ['coat']);
      expect(bare.outer, f).toBe('trench');
      expect(bare.sleeve, f).toBe(ITEMS.coat.gear!.cloth!.outerColor);
      expect(bare.hivis, f).toBeNull();
      expect(wearing(f, prof, ['cap']).head, f).toBe('flatcap');
      const armed = wearing(f, prof, ['helmet', 'plate_vest']);
      expect([armed.head, armed.armor], f).toEqual(['mich', 'plate']);
    }
  });

  it('солдат и стражник сняли всё — в исподнем, а не снова в форме; в одной броне — исподнее под ней', () => {
    for (const [f, prof, unit] of [['cp', null, 'pcu3'], ['rebel', 'rebel_soldier', 'r:rebel_soldier']] as [FactionId, ProfessionId | null, string][]) {
      const c = createCharacter(sim.entities, sim.ctx.rng, f, 100, 100, true, 1);
      c.profession = prof;
      issueKit(c, unit, ['un_cp_shirt', 'helmet_cp', 'un_flak_vest']);
      const dressed = view.lookOf(c);
      expect(resolve(dressed).topKind, f).toBe('uniform');
      delete c.gear.top;
      refreshClothes(c);
      const vest = resolve(view.lookOf(c));
      expect([vest.topKind, vest.armor, vest.head], f).toEqual(['undershirt', 'flak', 'flak']);
      c.gear = {};
      refreshClothes(c);
      const look = view.lookOf(c);
      const bare = resolve(look);
      expect([bare.topKind, bare.armor, bare.head], f).toEqual(['undershirt', null, null]);
      expect(lookKey(look), f).not.toBe(lookKey(dressed));
    }
  });

  it('следователь (su1) — в своих вещах: в костюме он одет, без костюма — в исподнем', () => {
    const c = createCharacter(sim.entities, sim.ctx.rng, 'cp', 100, 100, true, CP_UNIT.su1);
    issueUniform(c, 'su1');
    expect(resolve(view.lookOf(c)).topKind).not.toBe('undershirt');
    issueKit(c, 'su1', []);
    expect(resolve(view.lookOf(c)).topKind).toBe('undershirt');
  });

  it('шинель — с рукавами шинели, пучок под убором не торчит', () => {
    expect(wearing('citizen', null, [cloth('shirt').id, 'un_greatcoat']).sleeve).toBe('#1f2328');
    for (let seed = 0; seed < 60; seed++) {
      const p = resolve({ faction: 'citizen', rank: 0, color: '#777', seed: seed * 7919, clothes: { tier: 'middle', bare: true, top: 'tee', topColor: '#555', hat: 'flatcap', hatColor: '#333' }, kit: null });
      expect(p.hairStyle).not.toBe('bun');
    }
  });
});

describe('иконки снаряжения', () => {
  it('у каждой части формы и вещи из ателье — своя иконка, не общая на всех', () => {
    const ids = [...Object.keys(UNIFORM_PIECES), 'vest', 'coat', 'cap'] as GearId[];
    expect(new Set(ids.map(iconOf)).size).toBe(ids.length);
  });
});
