import { describe, expect, it } from 'vitest';
import { CP_UNIT, colorsOf } from '../src/config/factions';
import { ITEMS, type GearId } from '../src/config/items';
import { PIXEL } from '../src/config/pixelPawns';
import { AGENT_PIECES, UNIFORM_PIECES, kitFrom, type UniformId } from '../src/config/uniforms';
import { createCharacter } from '../src/entities/factory';
import { EntityRenderer } from '../src/entities/EntityRenderer';
import { agentKitIds, agentOf } from '../src/entities/agentKit';
import { lookSeed, type PawnLook } from '../src/entities/PawnRenderer';
import { agentArtErrors } from '../src/entities/pixel/agentCoat';
import type { Grid } from '../src/entities/pixel/grid';
import { paintUpper, paintUpperTurned } from '../src/entities/pixel/pixelBody';
import { lookKey, resolve } from '../src/entities/pixel/pixelSpec';
import { clashes, cpCoverOf, issueUniform, settleGear, takeOff, wear } from '../src/systems/Gear';
import { applyToPlayer, capturePlayer, type SaveData } from '../src/systems/SaveGame';
import { armorOf } from '../src/systems/wounds';
import { makeSim } from './simHarness';

const A = PIXEL.gear.agent;
const DIRS = ['S', 'E', 'N'] as const;
const look = (id: number, ids: readonly UniformId[] = agentKitIds(lookSeed(id)), covert = false): PawnLook => ({
  faction: 'cp', rank: CP_UNIT.su1, color: colorsOf('cp', CP_UNIT.su1).color, seed: lookSeed(id), profession: null, kit: { ...kitFrom(ids), covert },
});
const count = (g: Grid, c: string): number => g.c.filter((p) => p === c).length;
const picture = (l: PawnLook): string => JSON.stringify(DIRS.map((d) => paintUpper(resolve(l), d).c));
/** Человек с такой деталью набора. */
const find = (ok: (a: ReturnType<typeof agentOf>) => boolean): number => Array.from({ length: 4000 }, (_, i) => i).find((i) => ok(agentOf(lookSeed(i))))!;

describe('следователь: тёмно-синий плащ', () => {
  it('карты ровные, знаки известны', () => {
    expect(agentArtErrors()).toEqual([]);
  });

  it('у каждого свой набор, у человека — всегда один и тот же', () => {
    const sets = new Set(Array.from({ length: 1000 }, (_, i) => JSON.stringify(agentOf(lookSeed(i)))));
    expect(sets.size).toBeGreaterThan(990);
    expect(agentOf(lookSeed(7))).toEqual(agentOf(lookSeed(7)));
  });

  it('каждая деталь кому-то достаётся', () => {
    const seen = new Set(Array.from({ length: 1000 }, (_, i) => Object.entries(agentOf(lookSeed(i))).map(([k, v]) => `${k}:${v}`)).flat());
    for (const [slot, w] of Object.entries(A.extras)) for (const name of Object.keys(w)) expect(seen, `${slot}:${name}`).toContain(`${slot}:${name}`);
  });

  it('плащи тёмные и синие', () => {
    for (const [name, c] of Object.entries(A.coats)) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
      expect(Math.max(r, g, b), name).toBeLessThan(100);
      expect(b, name).toBeGreaterThan(Math.max(r, g));
    }
  });

  it('жёлтые буквы — на спине прямо и вполоборота, у всех', () => {
    for (let i = 0; i < 40; i++) {
      const sp = resolve(look(i));
      expect(count(paintUpper(sp, 'N'), A.ink.Y), `прямо ${i}`).toBeGreaterThanOrEqual(20);
      for (const turn of [-1, 1]) expect(count(paintUpperTurned(sp, 'N', turn), A.ink.Y), `${turn} ${i}`).toBeGreaterThanOrEqual(15);
    }
  });

  it('на наружке — без букв и жетона, но тот же человек в том же плаще', () => {
    for (let i = 0; i < 40; i++) {
      const [a, b] = [resolve(look(i)), resolve(look(i, undefined, true))];
      expect(b.outerColor).toBe(a.outerColor);
      expect(b.agent!.hat).toBe(a.agent!.hat);
      for (const dir of DIRS) expect(count(paintUpper(b, dir), A.ink.Y), `${dir} ${i}`).toBe(0);
    }
  });
});

describe('следователь: одежда по частям', () => {
  const PIECES = (Object.keys(UNIFORM_PIECES) as UniformId[]).filter((id) => id.startsWith('un_agent_'));

  it('каждая вещь кому-то выдаётся; у человека — одна на слот и без помех друг другу', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 1500; i++) {
      const ids = agentKitIds(lookSeed(i));
      ids.forEach((id) => seen.add(id));
      const slots = ids.map((id) => UNIFORM_PIECES[id].slot);
      expect(new Set(slots).size, ids.join()).toBe(ids.length);
      const gear = Object.fromEntries(ids.map((id) => [ITEMS[id].gear!.slot, id])) as Record<string, GearId>;
      for (const id of ids) expect(clashes(gear, id), id).toEqual([]);
    }
    expect([...seen].sort()).toEqual([...PIECES].sort());
  });

  it('каждая надетая вещь видна, снятая — нет', () => {
    const plain = find((a) => a.under === 'shirt');
    for (const id of PIECES.filter((x) => x !== 'un_agent_suit' && x !== 'un_agent_vest')) {
      expect(picture(look(plain, ['un_agent_suit', id])), id).not.toBe(picture(look(plain, ['un_agent_suit'])));
    }
    // Бронежилет — у тех, кто носит поверх рубашки; у остальных под ней не виден.
    const over = find((a) => a.under === 'armor');
    expect(picture(look(over, ['un_agent_suit', 'un_agent_vest']))).not.toBe(picture(look(over, ['un_agent_suit'])));
    expect(picture(look(plain, ['un_agent_suit', 'un_agent_vest']))).toBe(picture(look(plain, ['un_agent_suit'])));
  });

  it('покрой плаща — у вещи, а не у человека: чужой плащ остаётся каким был', () => {
    for (const [cut, id] of Object.entries(AGENT_PIECES.cut)) for (const i of [1, 2, 3]) expect(resolve(look(i, ['un_agent_suit', id])).agent!.cut).toBe(cut);
  });

  it('надели другие: горожанин в плаще — без бороды и жетона, в вырезе своя одежда', () => {
    for (let i = 0; i < 60; i++) {
      const l: PawnLook = { faction: 'citizen', rank: 0, color: '#6a6f75', seed: lookSeed(i), kit: kitFrom(['un_agent_coat']), clothes: { tier: 'poor', top: 'sweater', topColor: '#7a4a3a' } };
      const sp = resolve(l);
      expect([sp.agent!.on, sp.agent!.face, sp.agent!.badge, sp.agent!.own]).toEqual(['coat', 'none', 'none', '#7a4a3a']);
      expect(count(paintUpper(sp, 'S'), '#7a4a3a')).toBeGreaterThan(5);
    }
  });

  it('игроку выдаётся в слоты: снял плащ — в костюме, снял костюм — в исподнем, бронежилет держит пули', () => {
    const sim = makeSim(5310);
    const view = new EntityRenderer();
    const p = createCharacter(sim.entities, sim.ctx.rng, 'cp', 100, 100, true, CP_UNIT.su1);
    issueUniform(p, 'su1');
    const ids = agentKitIds(lookSeed(p.pid));
    expect(Object.values(p.gear).sort()).toEqual([...ids].sort());
    expect(settleGear(p)).toEqual([]);
    expect(armorOf(p).torso).toBe(UNIFORM_PIECES.un_agent_vest.torso);
    const seen = new Set([lookKey(view.lookOf(p))]);
    expect(resolve(view.lookOf(p)).agent!.on).toBe('coat');
    const coat = p.gear.outer!;
    expect(takeOff(p, 'outer')).toBeNull();
    expect(resolve(view.lookOf(p)).agent!.on).toBe('suit');
    seen.add(lookKey(view.lookOf(p)));
    expect(takeOff(p, 'top')).toBeNull();
    expect(resolve(view.lookOf(p)).topKind).toBe('undershirt');
    seen.add(lookKey(view.lookOf(p)));
    expect(takeOff(p, 'torso')).toBeNull();
    expect(armorOf(p).torso).toBe(0);
    expect(wear(p, coat)).toBeNull();
    expect(resolve(view.lookOf(p)).agent!.on).toBe('coat');
    seen.add(lookKey(view.lookOf(p)));
    expect(seen.size).toBe(4);
  });

  it('NPC ведёт объект — те же вещи без букв; закончил — буквы вернулись', () => {
    const sim = makeSim(5312);
    const view = new EntityRenderer();
    const c = createCharacter(sim.entities, sim.ctx.rng, 'cp', 100, 100, false, CP_UNIT.su1);
    const open = view.lookOf(c);
    c.brain = { covert: true } as unknown as typeof c.brain;
    const tail = view.lookOf(c);
    expect(lookKey(tail)).not.toBe(lookKey(open));
    expect(count(paintUpper(resolve(open), 'N'), A.ink.Y)).toBeGreaterThanOrEqual(20);
    expect(count(paintUpper(resolve(tail), 'N'), A.ink.Y)).toBe(0);
    expect(resolve(tail).outerColor).toBe(resolve(open).outerColor);
  });

  it('плащ с буквами и костюм — сойдёшь за следователя; одного плаща мало', () => {
    expect(cpCoverOf({ top: 'un_agent_suit', outer: 'un_agent_coat_mac' })).toBe('su1');
    expect(cpCoverOf({ outer: 'un_agent_coat_mac' })).toBeNull();
    expect(cpCoverOf({ top: 'un_agent_suit' })).toBeNull();
    expect(cpCoverOf({ top: 'un_cp_shirt', torso: 'un_flak_vest', head: 'helmet_cp', face: 'un_gasmask' })).not.toBe('su1');
  });

  it('старое сохранение следователя: вещи выдаются при загрузке, новое — как было', () => {
    const sim = makeSim(5311);
    const p = createCharacter(sim.entities, sim.ctx.rng, 'cp', 100, 100, true, CP_UNIT.su1);
    issueUniform(p, 'su1');
    takeOff(p, 'outer');
    const save = capturePlayer(p, 1, { faction: 'cp', rank: CP_UNIT.su1, division: null }, 'Имя', { explored: new Uint8Array(4), hatches: [] });
    applyToPlayer(p, save);
    expect(p.gear.outer).toBeUndefined();
    const old: SaveData = { ...save, gear: {}, agentKit: undefined };
    applyToPlayer(p, old);
    expect(Object.values(p.gear).sort()).toEqual([...agentKitIds(lookSeed(p.pid))].sort());
  });
});
