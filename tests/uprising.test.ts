import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { spawnPopulation } from '../src/systems/Population';
import { AgentBrain } from '../src/ai/brains/AgentBrain';
import { UndergroundBrain } from '../src/ai/brains/UndergroundBrain';
import { GangOpBrain } from '../src/ai/brains/GangOpBrain';
import { PROWL } from '../src/config/uprising';
import { coverAuthority } from '../src/entities/cover';
import { lineOfSight } from '../src/world/visibility';

/** Красный код в тылу (WorldFeatures.uprising, docs/uprising.md): вылазки банд, партизаны и спецагенты бьют ВС в спину. */
function redCity(uprising = true, seed = 12345) {
  const sim = makeSim(seed, { features: { chaos: true, uprising, gangLife: true, scavenge: uprising, response: true } });
  spawnPopulation(sim.ctx, 30);
  sim.war.command.paused = true;
  for (let i = 0; i < 120; i++) sim.step();
  const admin = sim.entities.list.find((c) => c.faction === 'admin')!;
  const green = () => sim.war.setCode('green', admin);
  expect(sim.war.setCode('red', admin)).toBeNull();
  return { sim, green };
}

describe('красный код в тылу', () => {
  test('банды выходят группами со стволами, бьют ВС; отбой — по домам, лишних не возвращают', { timeout: 240_000 }, () => {
    const { sim, green } = redCity();
    const { gangs, prowls } = sim.ctx;
    let hits = 0;
    const prev = sim.combat.onDamage;
    sim.combat.onDamage = (t, a, k) => {
      if (a && a.gang >= 0 && t.faction === 'cp') hits++;
      prev(t, a, k);
    };
    let most = 0;
    let gunless = 0;
    for (let i = 0; i < 130 * 60 && !(hits > 0 && most >= 3 && i > 60 * 60); i++) {
      sim.step();
      if (i % 30) continue;
      for (const op of gangs.rescues) {
        if (op.kind !== 'prowl' || op.prowl!.phase === 'gather') continue;
        const crew = prowls.crew(op.prowl!);
        most = Math.max(most, crew.length);
        gunless += crew.filter((c) => sim.combat.maxRange(c) <= 0).length;
      }
    }
    console.log(`вылазок ${gangs.prowl.stats.groups}, нападений ${prowls.stats.attacks}, попаданий по ВС ${hits}, набрано ${gangs.prowl.stats.reinforced}`);
    expect(gangs.prowl.stats.groups).toBeGreaterThanOrEqual(2);
    expect(most).toBeGreaterThanOrEqual(3);
    expect(gunless).toBe(0);
    expect(hits).toBeGreaterThan(0);
    for (const g of gangs.gangs) expect(gangs.members(g).filter((c) => c.alive && c.profession === 'bandit').length).toBeLessThanOrEqual(PROWL.fighters);
    green();
    for (let i = 0; i < 180; i++) sim.step();
    if (sim.war.code !== 'red') {
      expect(gangs.prowl.active).toBe(false);
      expect(sim.entities.list.some((c) => c.alive && c.brain instanceof GangOpBrain && c.brain.op.kind === 'prowl')).toBe(false);
    }
  });

  test('без части мира банды на вылазки не ходят, подполье — тоже', { timeout: 120_000 }, () => {
    const { sim } = redCity(false);
    for (let i = 0; i < 40 * 60; i++) sim.step();
    expect(sim.ctx.gangs.prowl.stats.groups).toBe(0);
    expect(sim.ctx.rearWar.stats.parties + sim.ctx.rearWar.stats.agents).toBe(0);
  });

  test('партизаны собираются группой у люка и идут в тыл; спецагенты — в форме ВС', { timeout: 240_000 }, () => {
    const { sim } = redCity();
    const R = sim.ctx.rearWar;
    let uniform = 0;
    let hunting = 0;
    for (let i = 0; i < 120 * 60 && !(hunting >= 2 && uniform > 0); i++) {
      sim.step();
      if (i % 30) continue;
      uniform = Math.max(uniform, sim.insurgency.agents.filter((c) => c.alive && c.brain instanceof AgentBrain && c.brain.mission === 'backstab' && coverAuthority(c) && sim.map.levelAt(c.x, c.y) === 'city').length);
      for (const p of R.parties) if (p.prowl.phase !== 'gather') hunting = Math.max(hunting, p.prowl.team.filter((c) => c.brain instanceof UndergroundBrain && c.brain.mode === 'prowl' && !c.disguised && c.hostile).length);
    }
    console.log(`групп ${R.stats.parties}, партизан ${R.stats.partisans}, агентов ${R.stats.agents}`);
    expect(hunting).toBeGreaterThanOrEqual(2);
    expect(uniform).toBeGreaterThan(0);
  });

  test('спецагент в форме: убийство без свидетелей личину не снимает, на глазах у ВС — снимает', { timeout: 120_000 }, () => {
    for (const seen of [false, true]) {
      const { sim } = redCity();
      const { ctx } = sim;
      const a = sim.insurgency.agents.find((c) => c.alive && c.brain instanceof AgentBrain)!;
      const cops = sim.entities.list.filter((c) => c.faction === 'cp' && c.alive && !c.cadet);
      // Площадка без ВС рядом — далеко на улице.
      const spot = ctx.prowls.alleySpot(ctx.gangs.gangs[0].center, [0, 600])!;
      for (const c of [...sim.entities.list]) if (c !== a && !cops.slice(0, 2).includes(c) && c.faction === 'cp' && Math.hypot(c.x - spot.x, c.y - spot.y) < 700) sim.entities.remove(c);
      for (let i = 0; i < 5; i++) sim.step();
      a.x = spot.x;
      a.y = spot.y;
      expect((a.brain as AgentBrain).startStab(a, ctx)).toBe(true);
      expect(coverAuthority(a)).toBe(true);
      const [victim, witness] = cops;
      victim.x = spot.x + 30;
      victim.y = spot.y;
      if (seen) {
        // Рядом, откуда видно, лицом к агенту.
        for (let k = 0; k < 32; k++) {
          const i = ctx.nav.nearestWalkable(spot.x + Math.cos((k / 16) * Math.PI) * (40 + k), spot.y + Math.sin((k / 16) * Math.PI) * (40 + k), 2);
          if (i < 0 || !lineOfSight(sim.map, ctx.nav.worldX(i), ctx.nav.worldY(i), spot.x, spot.y)) continue;
          witness.x = ctx.nav.worldX(i);
          witness.y = ctx.nav.worldY(i);
          if (Math.hypot(witness.x - spot.x, witness.y - spot.y) > 20) break;
        }
        witness.facing = Math.atan2(spot.y - witness.y, spot.x - witness.x);
        witness.engagedUntil = 0;
      } else sim.entities.remove(witness);
      sim.entities.rebuildHash();
      (sim.combat as unknown as { kill(c: typeof victim, by: typeof a): void }).kill(victim, a);
      expect(a.disguised).toBe(!seen);
    }
  });
});
