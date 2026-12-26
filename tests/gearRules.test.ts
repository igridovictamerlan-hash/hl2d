import { describe, expect, it } from 'vitest';
import { CLOTH_ITEMS, type ClothesLook } from '../src/config/clothes';
import { CP_KITS, REBEL_KITS, kitFrom, type UniformId } from '../src/config/uniforms';
import { ITEMS, type GearId, type GearSlot } from '../src/config/items';
import { CP_UNIT } from '../src/config/factions';
import { createCharacter } from '../src/entities/factory';
import { clashes, clothesOf, dressIn, issueUniform, settleGear, wear, zonesOf } from '../src/systems/Gear';
import { resolve } from '../src/entities/pixel/pixelSpec';
import { paintUpper } from '../src/entities/pixel/pixelBody';
import type { PawnLook } from '../src/entities/PawnRenderer';
import { makeSim } from './simHarness';

const cloth = (fashion: string): GearId => CLOTH_ITEMS.find((it) => it.fashion.id === fashion)!.id;
const slotOf = (id: GearId): GearSlot => ITEMS[id].gear!.slot;

describe('снаряжение: зоны головы и что с чем не носят', () => {
  it('зоны: убор и шлем — макушка; закрытый шлем и противогаз — глаза и рот; платок на лице — рот; одежда тела — без зон', () => {
    for (const it of Object.values(ITEMS)) {
      const g = it.gear;
      if (!g) continue;
      if (g.slot === 'hat' || g.slot === 'head') expect(zonesOf(it.id as GearId), it.id).toContain('crown');
      if (g.slot === 'top' || g.slot === 'outer' || g.slot === 'torso' || g.slot === 'back' || g.slot === 'feet') expect(zonesOf(it.id as GearId), it.id).toEqual([]);
    }
    expect(zonesOf('un_recon_helmet')).toEqual(expect.arrayContaining(['crown', 'eyes', 'mouth']));
    expect(zonesOf('un_marine_helmet')).toEqual(expect.arrayContaining(['crown', 'eyes', 'mouth']));
    expect(zonesOf('helmet')).toEqual(['crown']);
    expect(zonesOf('un_gasmask')).toEqual(expect.arrayContaining(['eyes', 'mouth']));
    expect(zonesOf('rb_balaclava')).toEqual(['mouth']);
    expect(zonesOf('rb_goggles')).toEqual(['eyes']);
    expect(zonesOf(cloth('facemask'))).toEqual(['mouth']);
    expect(zonesOf(cloth('scarf'))).toEqual([]);
  });

  it('форма каждого юнита ВС и экипировка армии — без пересечений (как выдаётся, так и носится)', () => {
    const sim = makeSim(5101);
    const kits: (readonly UniformId[])[] = [...Object.values(CP_KITS), ...Object.values(REBEL_KITS).filter((k): k is readonly UniformId[] => !!k)];
    for (const ids of kits) {
      const c = createCharacter(sim.entities, sim.ctx.rng, 'citizen', 100, 100, false, 0);
      for (const id of ids) c.gear[slotOf(id)] = id;
      for (const id of ids) expect(clashes(c.gear, id), `${ids.join(',')}: ${id}`).toEqual([]);
      expect(settleGear(c), ids.join(',')).toEqual([]);
    }
    // Балаклава у ветеранов — под шлем MICH; S10 у «Грозы» — под шлем с ПНВ.
    const c = createCharacter(sim.entities, sim.ctx.rng, 'citizen', 100, 100, false, 0);
    c.gear = { head: 'rb_helmet_nvg', face: 'rb_s10' };
    expect(clashes(c.gear, 'rb_balaclava')).toEqual([]);
  });

  it('надел шлем — шляпа в рюкзак; надел шляпу — шлем в рюкзак; в журнал — что снято', () => {
    const sim = makeSim(5102);
    const p = createCharacter(sim.entities, sim.ctx.rng, 'citizen', 100, 100, true, 0);
    const fedora = cloth('fedora');
    p.inventory.add(fedora, 1);
    p.inventory.add('helmet_cp', 1);
    expect(wear(p, fedora)).toBeNull();
    const off: GearId[] = [];
    expect(wear(p, 'helmet_cp', off)).toBeNull();
    expect(p.gear.head).toBe('helmet_cp');
    expect(p.gear.hat).toBeUndefined();
    expect(p.inventory.has(fedora)).toBe(true);
    expect(off).toEqual([fedora]);
    // Обратно: шляпа снимает каску.
    expect(wear(p, fedora)).toBeNull();
    expect(p.gear.hat).toBe(fedora);
    expect(p.gear.head).toBeUndefined();
    expect(p.inventory.has('helmet_cp')).toBe(true);
    // Капюшон — тоже на макушке.
    const hood = cloth('hood');
    p.inventory.add(hood, 1);
    p.inventory.add('helmet', 1);
    expect(wear(p, 'helmet')).toBeNull();
    expect(wear(p, hood)).toBeNull();
    expect(p.gear.head).toBeUndefined();
    expect(p.kit?.head).toBeUndefined();
    expect(p.gear.hat).toBe(hood);
    expect(clothesOf(p.gear, true)?.hat).toBe('hood');
  });

  it('закрытый шлем снимает противогаз; шлем MICH — нет; платок на лице и противогаз — вместе не носят, с очками — можно', () => {
    const sim = makeSim(5103);
    const p = createCharacter(sim.entities, sim.ctx.rng, 'citizen', 100, 100, true, 0);
    const mask = cloth('facemask');
    for (const id of ['un_gasmask', 'un_recon_helmet', 'helmet', 'rb_goggles', mask] as GearId[]) p.inventory.add(id, 1);
    expect(wear(p, 'un_gasmask')).toBeNull();
    expect(wear(p, 'helmet')).toBeNull();
    expect(p.gear.face).toBe('un_gasmask');
    expect(wear(p, 'un_recon_helmet')).toBeNull();
    expect(p.gear.face).toBeUndefined();
    expect(p.inventory.has('un_gasmask')).toBe(true);
    expect(p.inventory.has('helmet')).toBe(true);
    // Противогаз обратно — закрытый шлем в рюкзак.
    expect(wear(p, 'un_gasmask')).toBeNull();
    expect(p.gear.head).toBeUndefined();
    // Платок на лицо — противогаз в рюкзак.
    expect(wear(p, mask)).toBeNull();
    expect(p.gear.face).toBeUndefined();
    expect(p.gear.neck).toBe(mask);
    // Очки — на глаза, платок остаётся.
    expect(wear(p, 'rb_goggles')).toBeNull();
    expect(p.gear.neck).toBe(mask);
    expect(p.gear.face).toBe('rb_goggles');
  });

  it('некуда убрать снятое — ничего не меняется', () => {
    const sim = makeSim(5104);
    const p = createCharacter(sim.entities, sim.ctx.rng, 'citizen', 100, 100, true, 0);
    const fedora = cloth('fedora');
    p.inventory.add(fedora, 1);
    p.inventory.add('un_gasmask', 1);
    expect(wear(p, fedora)).toBeNull();
    expect(wear(p, 'un_gasmask')).toBeNull();
    p.inventory.add('un_recon_helmet', 1);
    // Рюкзак забит: шлем освободит одну ячейку, а снять надо две вещи — шляпу и противогаз.
    while (p.inventory.slots.length < p.inventory.capacity) p.inventory.add('cigarettes', 10);
    const before = { ...p.gear };
    const bag = p.inventory.slots.map((s) => `${s.id}:${s.qty}`).join(',');
    expect(wear(p, 'un_recon_helmet')).toContain('Некуда убрать');
    expect(p.gear).toEqual(before);
    expect(p.inventory.slots.map((s) => `${s.id}:${s.qty}`).sort().join(',')).toBe(bag.split(',').sort().join(','));
  });

  it('форма при повышении: шляпа под каску не идёт — в рюкзак; NPC выбрасывает мешающее', () => {
    const sim = makeSim(5105);
    const p = createCharacter(sim.entities, sim.ctx.rng, 'cp', 100, 100, true, CP_UNIT.rct);
    const fedora = cloth('fedora');
    p.inventory.add(fedora, 1);
    expect(wear(p, fedora)).toBeNull();
    issueUniform(p, 'pcu3');
    expect(p.gear.head).toBe('helmet_cp');
    expect(p.gear.hat).toBeUndefined();
    expect(p.inventory.has(fedora)).toBe(true);
    const npc = createCharacter(sim.entities, sim.ctx.rng, 'citizen', 200, 100, false, 0);
    dressIn(npc, cloth('facemask'));
    dressIn(npc, 'un_gasmask');
    expect(npc.gear.neck).toBeUndefined();
    expect(npc.gear.face).toBe('un_gasmask');
  });

  it('старое сохранение с шляпой под каской — лишнее снимается (settleGear)', () => {
    const sim = makeSim(5106);
    const p = createCharacter(sim.entities, sim.ctx.rng, 'citizen', 100, 100, true, 0);
    p.gear = { hat: cloth('fedora'), head: 'helmet_cp', face: 'un_gasmask', neck: cloth('facemask'), torso: 'vest' };
    // По порядку слотов: шляпа раньше каски — каска снята; противогаз раньше платка — платок снят.
    expect(settleGear(p)).toEqual(['helmet_cp', cloth('facemask')]);
    expect(p.gear).toEqual({ hat: cloth('fedora'), face: 'un_gasmask', torso: 'vest' });
  });
});

describe('слои на пешке: одежда под бронёй', () => {
  const plate = kitFrom(['plate_vest']);
  /** Цвет пикселя корпуса спереди (координаты силуэта). */
  const at = (look: PawnLook, x: number, y: number) => paintUpper(resolve(look), 'S').get(x, y);

  it('заплаты, дыры и галстук — под бронежилетом, а не поверх', () => {
    const rag: ClothesLook = { tier: 'poor', top: 'shirt', topColor: '#706a5e', patches: ['#c8302a'], holes: 3, neck: 'tie', neckColor: '#2040e0' };
    const bare: PawnLook = { faction: 'citizen', rank: 0, color: '#777', seed: 11, clothes: rag, kit: null };
    const armored: PawnLook = { ...bare, kit: plate };
    // Без брони заплата и галстук на груди видны.
    expect(at(bare, 9, 17)).toBe('#c8302a');
    // Галстук — с переливом (civilWear): цвет в точке — тон его ткани, без галстука там другое.
    const clean: ClothesLook = { tier: 'poor', top: 'shirt', topColor: '#706a5e' };
    const tie = at(bare, 11, 16)!;
    expect(tie).not.toBe(at({ ...bare, clothes: clean }, 11, 16));
    expect(parseInt(tie.slice(5), 16)).toBeGreaterThan(parseInt(tie.slice(1, 3), 16) * 2);
    expect(at(bare, 10, 21)).toBe('#1e1a17');
    // В плитнике — на их месте плитник.
    expect(resolve(armored).armor).toBe('plate');
    for (const [x, y] of [[9, 17], [11, 16], [10, 21], [12, 16]] as const) {
      const c = at(armored, x, y);
      expect(c, `${x},${y}`).toBeTruthy();
      expect(['#2040e0', tie, '#c8302a', '#1e1a17'], `${x},${y}`).not.toContain(c);
      expect(c, `${x},${y}`).toBe(at({ ...armored, clothes: clean }, x, y));
    }
  });

  it('гражданская куртка поверх рубахи формы — под курткой рубаха формы', () => {
    const sim = makeSim(5107);
    const c = createCharacter(sim.entities, sim.ctx.rng, 'citizen', 100, 100, false, 0);
    c.gear = { top: 'un_cp_shirt', outer: cloth('zip') };
    const C = clothesOf(c.gear)!;
    expect(C.noTop).toBe(true);
    const p = resolve({ faction: 'citizen', rank: 0, color: '#777', seed: 3, clothes: C, kit: kitFrom(['un_cp_shirt']) });
    expect(p.top).toBe('#262c36');
    expect(p.outer).toBe('zip');
  });

  it('платок на лице с очками — оба видны; с противогазом цвет маски свой', () => {
    const mask = CLOTH_ITEMS.find((it) => it.fashion.id === 'facemask' && it.color[0] === 'kras')!.piece;
    const base: PawnLook = { faction: 'citizen', rank: 0, color: '#777', seed: 5, clothes: { tier: 'poor', top: 'tee', topColor: '#555', ...mask } };
    const goggles = resolve({ ...base, kit: kitFrom(['rb_goggles']) });
    expect(goggles.face).toBe('goggles');
    expect(goggles.mouth).toBe('#7a2222');
    const gas = resolve({ ...base, kit: kitFrom(['un_gasmask']) });
    expect(gas.face).toBe('gas');
    expect(gas.faceColor).not.toBe('#7a2222');
  });
});
