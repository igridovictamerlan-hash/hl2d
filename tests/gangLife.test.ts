import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { spawnPopulation } from '../src/systems/Population';
import { spawnRole } from '../src/systems/Roster';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { HoldoutBrain } from '../src/ai/brains/HoldoutBrain';
import { Gunner } from '../src/ai/Gunner';
import { GANGS } from '../src/config/gangs';
import { CP_UNIT, cpUnit } from '../src/config/factions';
import type { Character } from '../src/entities/Character';

type Sim = ReturnType<typeof makeSim>;

/** Банды живут на районе (GANGS.life); scale — уровень населения. */
function town(scale = 1, on = true): Sim {
  const sim = makeSim(12345, { features: { gangLife: on } });
  sim.war.command.paused = true;
  spawnPopulation(sim.ctx, 40, scale);
  return sim;
}

const bandits = (sim: Sim, k: number) => sim.ctx.gangs.members(sim.ctx.gangs.gangs[k]).filter((c) => c.profession === 'bandit');

const cop = (sim: Sim, at: { x: number; y: number }) => {
  const rank = CP_UNIT.pcu3;
  return spawnRole(sim.ctx, { kind: 'squad', faction: 'cp', profession: null, division: cpUnit(rank).group, rank, kit: cpUnit(rank).kit, squad: 50, lead: false }, at)!;
};

describe('банды на районе, а не толпой в общаге', () => {
  test('сколько бы ни было людей в городе, в банде не больше потолка; банд две', { timeout: 60_000 }, () => {
    const L = GANGS.life;
    for (const scale of [1, 4]) {
      const sim = town(scale);
      expect(sim.ctx.gangs.gangs).toHaveLength(2);
      for (const k of [0, 1]) {
        const n = bandits(sim, k).length;
        expect(n).toBeGreaterThanOrEqual(L.members[0]);
        expect(n).toBeLessThanOrEqual(scale === 1 ? L.members[1] : L.most);
      }
    }
    // Раньше — с населением: на «много» десятки в одной общаге.
    expect(bandits(town(4, false), 0).length).toBeGreaterThan(20);
  });

  test('комендантский час в квартале: бойцы банды по домам не сидят, горожане — да', { timeout: 60_000 }, () => {
    const sim = town();
    const E = sim.ctx.escalation;
    E.enabled = true;
    const real = E.curfewFor.bind(E);
    E.curfewFor = () => true;
    const b = bandits(sim, 0).find((c) => !c.law.wanted && c.brain instanceof CitizenBrain)!;
    const c = sim.entities.list.find((o) => o.faction === 'citizen' && o.gang < 0 && !o.law.wanted && o.brain instanceof CitizenBrain)!;
    expect((b.brain as CitizenBrain).districtCurfew()).toBe(false);
    expect((c.brain as CitizenBrain).districtCurfew()).toBe(true);
    E.curfewFor = real;
  });

  test('жёлтый код: свободный боец выбирает точку на улице своего района', { timeout: 60_000 }, () => {
    const sim = town();
    const G = sim.ctx.gangs;
    const g = G.gangs[0];
    sim.war.code = 'yellow';
    for (let k = 0; k < 30; k++) {
      const a = G.turfStreet(g);
      expect(G.anchorInTurf(g, a)).toBe(true);
    }
    const b = bandits(sim, 0)[0];
    const spot = G.turfStreet(g);
    b.x = b.prevX = sim.nav.worldX(spot);
    b.y = b.prevY = sim.nav.worldY(spot);
    const goal = (b.brain as CitizenBrain).pickGoal();
    expect(G.anchorInTurf(g, goal)).toBe(true);
  });

  test('вплотную стреляет, а за нож берётся, только когда стрелять нечем', { timeout: 60_000 }, () => {
    const hit = (empty: boolean): string | null => {
      const sim = town();
      const g = sim.ctx.gangs.gangs[0];
      const a = sim.ctx.gangs.turfStreet(g);
      const at = { x: sim.nav.worldX(a), y: sim.nav.worldY(a) };
      const b = bandits(sim, 0).find((c) => c.inventory.has('knife') && sim.combat.maxRange(c) > 0)!;
      b.brain = null;
      b.x = b.prevX = at.x;
      b.y = b.prevY = at.y;
      const u = cop(sim, { x: at.x + 26, y: at.y });
      u.brain = null;
      u.x = u.prevX = at.x + 26;
      u.y = u.prevY = at.y;
      // Лицом к бандиту — не в спину.
      u.facing = Math.PI;
      b.facing = 0;
      b.hostile = true;
      if (empty) for (const id of ['ammo_smg', 'ammo_pistol', 'ammo_buckshot'] as const) b.inventory.remove(id, b.inventory.count(id));
      if (empty) {
        b.mag = 0;
        for (const k of Object.keys(b.mags)) (b.mags as Record<string, number>)[k] = 0;
      }
      const gun = new Gunner(sim.ctx.rng);
      for (let i = 0; i < 180 && b.weapon === null; i++) {
        sim.entities.rebuildHash();
        gun.target = u;
        gun.update(b, sim.ctx, 1 / 60);
        sim.step();
      }
      return b.weapon;
    };
    expect(hit(false)).not.toBe('knife');
    expect(hit(false)).not.toBeNull();
    expect(hit(true)).toBe('knife');
  });

  test('в общаге засевших не больше двух и в разных комнатах, остальные разбегаются', { timeout: 120_000 }, () => {
    const sim = town();
    const R = sim.ctx.response!;
    R.enabled = true;
    sim.insurgency.paused = true;
    sim.ctx.gangs.paused = true;
    const g = sim.ctx.gangs.gangs[0];
    const plan = R.plan(R.buildingAt(g.hq.x, g.hq.y))!;
    const team = bandits(sim, 0);
    for (const b of team) {
      b.x = b.prevX = g.hq.x;
      b.y = b.prevY = g.hq.y;
      b.hostile = true;
      R.spotted(b);
    }
    const e = plan.exits[0];
    for (const k of [0, 1, 2]) cop(sim, { x: e.out.x + e.nx * (60 + k * 24), y: e.out.y + e.ny * (60 + k * 24) });
    let most = 0;
    let rooms = 0;
    for (let i = 0; i < 12 * 60; i++) {
      // Враги ВС всё время (без боя банда остывает — Gangs.coolOff).
      for (const b of team) if (b.alive && b.law.phase === 'none' && !(b.brain instanceof HoldoutBrain)) b.hostile = true;
      if (i < 60) for (const b of team) R.spotted(b);
      sim.step();
      const held = sim.entities.list.filter((c: Character) => c.alive && c.brain instanceof HoldoutBrain && c.brain.plan === plan && !c.brain.surrendered);
      most = Math.max(most, held.length);
      rooms = Math.max(rooms, new Set(held.map((c) => (c.brain as unknown as { room: number }).room)).size);
    }
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(GANGS.life.holdout);
    expect(rooms).toBe(most);
    expect(R.stats.scattered).toBeGreaterThan(0);
  });
});
