import { describe, expect, it } from 'vitest';
import { GROUND } from '../src/config/ground';
import { CP_KITS } from '../src/config/uniforms';
import { CP_UNIT } from '../src/config/factions';
import { ITEMS, type ItemId } from '../src/config/items';
import { corpseLook } from '../src/entities/corpseLook';
import { createCharacter } from '../src/entities/factory';
import { resolve } from '../src/entities/pixel/pixelSpec';
import { capacityOf, refreshClothes, wear } from '../src/systems/Gear';
import { parseSave } from '../src/systems/SaveGame';
import { useHint } from '../src/core/useHint';
import { makeSim } from './simHarness';

/** Игрок на площади и чистый от посторонних мир рядом. */
function yard(seed: number) {
  const sim = makeSim(seed);
  const s = sim.map.pois[0];
  const ts = sim.map.tileSize;
  const p = createCharacter(sim.entities, sim.ctx.rng, 'citizen', (s.x + 0.5) * ts, (s.y + 0.5) * ts, true, 0);
  p.inventory.clear();
  return { sim, p, ground: sim.ctx.ground };
}
const count = (list: readonly { id: ItemId; qty: number }[], id: ItemId): number => list.filter((s) => s.id === id).reduce((n, s) => n + s.qty, 0);

describe('вещи на земле', () => {
  it('выбросил — лежит рядом, поднял — вернулось; одинаковое складывается, разное — порознь и не в стене', () => {
    const { sim, p, ground } = yard(5201);
    for (const [id, n] of [['bandage', 5], ['bread', 2], ['ammo_pistol', 20], ['usp', 1]] as [ItemId, number][]) p.inventory.add(id, n);
    expect(ground.drop(p, 'bandage', 1).ok).toBe(true);
    expect(ground.drop(p, 'bandage', 2).ok).toBe(true);
    expect(ground.list).toHaveLength(1);
    expect(ground.list[0].qty).toBe(3);
    expect(p.inventory.count('bandage')).toBe(2);
    ground.drop(p, 'bread', 9);
    ground.drop(p, 'usp', 1);
    expect(ground.list.map((g) => g.id)).toEqual(['bandage', 'bread', 'usp']);
    for (const g of ground.list) {
      expect(sim.map.isSolid(Math.floor(g.x / sim.map.tileSize), Math.floor(g.y / sim.map.tileSize))).toBe(false);
      expect(Math.hypot(g.x - p.x, g.y - p.y)).toBeLessThan(GROUND.reach);
    }
    const [src] = ground.around(p);
    expect(src.key).toBe('ground');
    expect(ground.take(p, src, src.items.find((i) => i.id === 'bandage')!, 1).ok).toBe(true);
    expect(p.inventory.count('bandage')).toBe(3);
    expect(count(ground.list, 'bandage')).toBe(2);
    // Чего нет — не выбросить.
    expect(ground.drop(p, 'medkit', 1).ok).toBe(false);
  });

  it('ствол из рук: руки пусты, патроны магазина лежат с ним и возвращаются', () => {
    const { sim, p, ground } = yard(5202);
    p.inventory.add('usp', 1);
    p.inventory.add('ammo_pistol', 30);
    sim.combat.equip(p, 'usp');
    const mag = p.mag;
    expect(mag).toBeGreaterThan(0);
    const reserve = p.inventory.count('ammo_pistol');
    ground.drop(p, 'usp', 1);
    expect(p.weapon).toBeNull();
    expect(p.mags.usp).toBeUndefined();
    const g = ground.nearest(p)!;
    expect(g.id).toBe('usp');
    ground.pick(p, g);
    expect(ground.list).toHaveLength(0);
    sim.combat.equip(p, 'usp');
    expect(p.mag).toBe(mag);
    expect(p.inventory.count('ammo_pistol')).toBe(reserve);
  });

  it('рюкзак с вещами не выбросить, пока без него не влезает; снятое ложится рядом', () => {
    const { p, ground } = yard(5203);
    p.inventory.add('backpack', 1);
    expect(wear(p, 'backpack')).toBeNull();
    for (let i = 0; i < capacityOf(p); i++) p.inventory.add('knife', 1);
    const no = ground.dropWorn(p, 'back');
    expect(no.ok).toBe(false);
    expect(p.gear.back).toBe('backpack');
    for (let i = 0; i < 4; i++) ground.drop(p, 'knife', 1);
    expect(ground.dropWorn(p, 'back').ok).toBe(true);
    expect(p.gear.back).toBeUndefined();
    expect(count(ground.list, 'backpack')).toBe(1);
    expect(p.inventory.slots.length).toBeLessThanOrEqual(p.inventory.capacity);
  });

  it('при проверке и под арестом руки заняты; брошенное со временем пропадает', () => {
    const { sim, p, ground } = yard(5204);
    p.inventory.add('bread', 2);
    p.law.phase = 'checking';
    expect(ground.drop(p, 'bread', 1).ok).toBe(false);
    p.law.phase = 'none';
    expect(ground.drop(p, 'bread', 1).ok).toBe(true);
    ground.list[0].until = sim.ctx.law.now - 1;
    ground.update();
    expect(ground.list).toHaveLength(0);
  });

  it('E под ногами: подпись называет вещь; рюкзак полон — говорит об этом', () => {
    const { sim, p, ground } = yard(5205);
    for (const c of sim.entities.list) if (c !== p) c.x = c.y = 40;
    p.inventory.add('bandage', 2);
    ground.drop(p, 'bandage', 2);
    const hint = useHint(p, sim.ctx, () => null, -1);
    expect(hint?.text).toContain('Бинт ×2');
    while (p.inventory.room('knife') > 0) p.inventory.add('knife', 1);
    expect(ground.nearest(p)).toBeNull();
    expect(ground.nearest(p, true)?.id).toBe('bandage');
  });

  it('сохранение: выброшенное возвращается на место, мусор в файле не мешает', () => {
    const { p, ground } = yard(5206);
    p.inventory.add('bread', 2);
    ground.drop(p, 'bread', 2);
    const saved = JSON.parse(JSON.stringify(ground.save()));
    ground.restore([...saved, { id: 'нет такого', qty: 1, x: 1, y: 1, mag: 0 }, { id: 'bread', qty: -3, x: 1, y: 1, mag: 0 }]);
    expect(ground.save()).toEqual(saved);
    ground.restore(undefined);
    expect(ground.list).toHaveLength(0);
    expect(parseSave('{"format":"hl2d-save"}')).toBeNull();
  });
});

describe('обыск тела по одной вещи', () => {
  it('берут только выбранное; надетое на теле помечено, снятое пропадает с рисунка', () => {
    const { sim, p, ground } = yard(5207);
    const v = createCharacter(sim.entities, sim.ctx.rng, 'citizen', p.x + 12, p.y, false, 0);
    v.inventory.clear();
    v.inventory.add('water', 1);
    v.inventory.add('bandage', 3);
    v.gear = { top: 'un_cp_shirt', head: 'helmet_cp', torso: 'un_flak_vest' };
    refreshClothes(v);
    sim.combat.kill(v, null);
    const k = sim.combat.corpses[sim.combat.corpses.length - 1];
    const src = ground.around(p).find((s) => s.corpse === k)!;
    expect(src.items.filter((i) => i.worn).map((i) => i.id).sort()).toEqual(['helmet_cp', 'un_cp_shirt', 'un_flak_vest']);
    expect(resolve(corpseLook(k)).head).toBe('flak');
    expect(ground.take(p, src, src.items.find((i) => i.id === 'bandage')!, 2).ok).toBe(true);
    expect(p.inventory.slots).toEqual([{ id: 'bandage', qty: 2 }]);
    expect(count(k.loot, 'bandage')).toBe(1);
    expect(k.dress!.taken).toBe(0);
    // Каску — сразу на себя: на теле её больше нет, броня осталась.
    expect(ground.wear(p, src, src.items.find((i) => i.id === 'helmet_cp')!).ok).toBe(true);
    expect(p.gear.head).toBe('helmet_cp');
    expect(p.inventory.has('helmet_cp')).toBe(false);
    const bare = resolve(corpseLook(k));
    expect(bare.head).not.toBe('flak');
    expect(bare.armor).toBe('flak');
    // Сняли рубаху — под бронёй исподнее.
    ground.take(p, src, src.items.find((i) => i.id === 'un_cp_shirt')!);
    expect(resolve(corpseLook(k)).topKind).toBe('undershirt');
    // Той же строкой второй раз ничего не взять.
    expect(ground.take(p, src, src.items.find((i) => i.id === 'un_cp_shirt')!).ok).toBe(false);
    expect(p.inventory.count('un_cp_shirt')).toBe(1);
  });

  it('надел с тела, а рюкзак полон — прежнее ложится на землю, ничего не пропадает', () => {
    const { sim, p, ground } = yard(5208);
    p.inventory.add('helmet', 1);
    wear(p, 'helmet');
    while (p.inventory.room('knife') > 0) p.inventory.add('knife', 1);
    const v = createCharacter(sim.entities, sim.ctx.rng, 'citizen', p.x + 12, p.y, false, 0);
    v.inventory.clear();
    v.gear = { head: 'un_marine_helmet' };
    refreshClothes(v);
    sim.combat.kill(v, null);
    const src = ground.around(p).find((s) => s.corpse)!;
    const r = ground.wear(p, src, src.items.find((i) => i.id === 'un_marine_helmet')!);
    expect(r.ok).toBe(true);
    expect(r.text).toContain(ITEMS.helmet.name);
    expect(p.gear.head).toBe('un_marine_helmet');
    expect(count(ground.list, 'helmet')).toBe(1);
  });

  it('форма ВС: уцелела — снимается по частям, пробита — на теле видна, но в списке её нет', () => {
    const { sim, p, ground } = yard(5209);
    let whole = 0;
    let ruined = 0;
    for (let i = 0; i < 16 && !(whole && ruined); i++) {
      const c = createCharacter(sim.entities, sim.ctx.rng, 'cp', p.x + 12, p.y, false, CP_UNIT.pcu3);
      sim.combat.kill(c, null);
      const k = sim.combat.corpses[sim.combat.corpses.length - 1];
      expect(resolve(corpseLook(k)).head).toBe('flak');
      const has = CP_KITS.pcu3.every((id) => count(k.loot, id) > 0);
      expect(k.dress!.full).toBe(has);
      expect(!!k.ruined).toBe(!has);
      if (has) {
        whole++;
        const s = k.loot.find((q) => q.id === 'helmet_cp')!;
        sim.combat.unload(k, s, 1);
        expect(resolve(corpseLook(k)).head).not.toBe('flak');
      } else ruined++;
      sim.combat.corpses.length = 0;
    }
    expect(whole).toBeGreaterThan(0);
    expect(ruined).toBeGreaterThan(0);
    expect(ground.around(p)).toHaveLength(0);
  });

  it('оцепленное тело обыскать нельзя', () => {
    const { sim, p, ground } = yard(5210);
    const v = createCharacter(sim.entities, sim.ctx.rng, 'citizen', p.x + 12, p.y, false, 0);
    v.inventory.add('water', 1);
    sim.combat.kill(v, null);
    const k = sim.combat.corpses[sim.combat.corpses.length - 1];
    k.covered = true;
    const src = ground.around(p).find((s) => s.corpse === k)!;
    expect(src.locked).toBe(true);
    expect(ground.take(p, src, src.items[0]).ok).toBe(false);
    expect(ground.takeAll(p, src).ok).toBe(false);
    expect(p.inventory.slots).toHaveLength(0);
  });
});
