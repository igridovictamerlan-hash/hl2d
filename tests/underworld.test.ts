import { afterEach, describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { spawnPopulation } from '../src/systems/Population';
import { spawnRole } from '../src/systems/Roster';
import { CP_UNIT, cpUnit } from '../src/config/factions';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { UNDERWORLD } from '../src/config/underworld';
import type { Character } from '../src/entities/Character';

type Sim = ReturnType<typeof makeSim>;

function run(sim: Sim, seconds: number, until?: () => boolean): boolean {
  for (let t = 0; t < seconds * 60; t++) {
    sim.step();
    if (until && t % 10 === 0 && until()) return true;
  }
  return false;
}

function city(): Sim {
  const sim = makeSim(12346, { underworld: true, casework: true });
  spawnPopulation(sim.ctx, 24);
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  sim.war.command.paused = true;
  return sim;
}

function still(c: Character): void {
  (c.brain as unknown as { update(): void }).update = () => {
    c.wantX = c.wantY = 0;
  };
}

const cop = (sim: Sim, x: number, y: number): Character => {
  const k = sim.nav.nearestWalkable(x, y, 3);
  const rank = CP_UNIT.pcu3;
  return spawnRole(sim.ctx, { kind: 'squad', faction: 'cp', profession: null, division: cpUnit(rank).group, rank, kit: cpUnit(rank).kit, squad: 50, lead: true }, { x: sim.nav.worldX(k), y: sim.nav.worldY(k) })!;
};

/** Точка на улице в городе, где ближе 900 px нет ни ВС, ни OTA. */
function quiet(sim: Sim): { x: number; y: number } {
  const auth = sim.entities.list.filter((c) => c.faction === 'cp' || c.faction === 'ota');
  for (let i = 0; i < sim.nav.walkable.length; i += 31) {
    const k = sim.nav.walkable[i];
    const x = sim.nav.worldX(k);
    const y = sim.nav.worldY(k);
    if (sim.map.levelAt(x, y) !== 'city' || !sim.war.outdoors({ x, y } as Character)) continue;
    if (auth.some((c) => Math.hypot(c.x - x, c.y - y) < 900)) continue;
    return { x, y };
  }
  throw new Error('нет тихого места');
}

const saved = { thief: { ...UNDERWORLD.thief }, after: { ...UNDERWORLD.after } };
afterEach(() => {
  Object.assign(UNDERWORLD.thief, saved.thief);
  Object.assign(UNDERWORLD.after, saved.after);
});

describe('преступный мир против патрулей', () => {
  test('присмотр: рядом патруль — место «под присмотром», вор откладывает дело; на отшибе — нет', () => {
    UNDERWORLD.thief.skip = 1;
    const sim = city();
    const U = sim.ctx.underworld!;
    const q = quiet(sim);
    expect(U.watched(q.x, q.y)).toBeLessThan(UNDERWORLD.thief.skipAt);
    const thief = sim.entities.list.find((c) => c.faction === 'citizen' && c.brain instanceof CitizenBrain)!;
    thief.x = q.x;
    thief.y = q.y;
    expect(U.tooWatched(thief)).toBe(false);
    const a = cop(sim, q.x, q.y);
    const b = cop(sim, q.x, q.y);
    sim.entities.rebuildHash();
    expect([a, b].every((c) => c && c.fit && Math.hypot(c.x - q.x, c.y - q.y) < UNDERWORLD.watch.live)).toBe(true);
    expect(U.watched(q.x, q.y)).toBeGreaterThanOrEqual(UNDERWORLD.thief.skipAt);
    expect(U.tooWatched(thief)).toBe(true);
    // Из двух мест — где присмотра меньше.
    const far = quiet(sim);
    expect(U.leastWatched([{ x: q.x, y: q.y }, far])).toEqual(far);
  });

  test('после убийства: залёг, дома ствол — в тайник, переоделся; друг подтверждает алиби', { timeout: 120_000 }, () => {
    Object.assign(UNDERWORLD.after, { stash: 1, change: 1, alibi: 1, believe: 1, friendLoyalty: 200 });
    const sim = city();
    const U = sim.ctx.underworld!;
    const killer = sim.entities.list.find((c) => c.faction === 'citizen' && c.gang < 0 && c.home >= 0 && c.brain instanceof CitizenBrain && !!c.gear.top)!;
    const friend = sim.entities.list.find((c) => c !== killer && c.faction === 'citizen' && c.brain instanceof CitizenBrain)!;
    const victim = sim.entities.list.find((c) => c !== killer && c !== friend && c.faction === 'citizen' && c.brain instanceof CitizenBrain)!;
    sim.ctx.relations!.link(killer, friend, 60, 80);
    killer.inventory.add('rebel_pistol', 1);
    killer.mags.rebel_pistol = 12;
    sim.combat.equip(killer, 'rebel_pistol');
    const top = killer.gear.top;
    const t0 = sim.law.now;
    sim.combat.kill(victim, killer, 'тест');
    expect(U.lyingLow(killer)).toBe(true);
    expect(U.stats.alibis).toBe(1);
    expect(U.vouches(killer, t0)).toBe(true);
    // Дома.
    const d = sim.ctx.housing.of(killer)!;
    killer.x = d.at.x;
    killer.y = d.at.y;
    still(killer);
    run(sim, 3);
    expect(killer.inventory.has('rebel_pistol')).toBe(false);
    expect(d.stash?.has('rebel_pistol')).toBe(true);
    expect(U.stats.stashed).toBeGreaterThanOrEqual(1);
    expect(U.stats.changed).toBe(1);
    expect(killer.gear.top === top && !!top).toBe(false);
    // Следствие: алиби от друга.
    const cs = { first: t0, x: victim.x, y: victim.y } as unknown as Parameters<NonNullable<Sim['casework']>['alibi']>[1];
    expect(sim.ctx.casework!.alibi(killer, cs)).toBe(true);
  });
});
