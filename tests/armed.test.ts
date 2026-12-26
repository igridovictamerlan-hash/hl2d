import { afterEach, describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { spawnPopulation } from '../src/systems/Population';
import { spawnRole } from '../src/systems/Roster';
import { CP_UNIT, cpUnit } from '../src/config/factions';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { LAW } from '../src/config/law';
import { canSeeCircle } from '../src/world/visibility';
import type { Character } from '../src/entities/Character';

type Sim = ReturnType<typeof makeSim>;

function run(sim: Sim, seconds: number, until?: () => boolean): boolean {
  for (let t = 0; t < seconds * 60; t++) {
    sim.step();
    if (until && t % 10 === 0 && until()) return true;
  }
  return false;
}

/** Житель со стволом в руках стоит на улице, в 90 px от часового ВС на посту (тот задерживать не ходит). */
function scene(): { sim: Sim; c: Character; u: Character } {
  const sim = makeSim(12345);
  spawnPopulation(sim.ctx, 20);
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  sim.war.command.paused = true;
  run(sim, 1);
  const c = sim.entities.list.find((o) => o.faction === 'citizen' && o.gang < 0 && o.brain instanceof CitizenBrain)!;
  const auth = sim.entities.list.filter((o) => o.faction === 'cp' || o.faction === 'ota');
  for (let i = 0; i < sim.nav.walkable.length; i += 37) {
    const k = sim.nav.walkable[i];
    const x = sim.nav.worldX(k);
    const y = sim.nav.worldY(k);
    if (sim.map.levelAt(x, y) !== 'city' || !sim.war.outdoors({ x, y } as Character)) continue;
    if (auth.some((o) => Math.hypot(o.x - x, o.y - y) < 700)) continue;
    const k2 = sim.nav.nearestWalkable(x + 90, y, 1);
    if (k2 < 0 || !canSeeCircle(sim.map, x, y, sim.nav.worldX(k2), sim.nav.worldY(k2), 12)) continue;
    c.x = x;
    c.y = y;
    const rank = CP_UNIT.pcu3;
    const u = spawnRole(sim.ctx, { kind: 'squad', faction: 'cp', profession: null, division: cpUnit(rank).group, rank, kit: cpUnit(rank).kit, squad: 70, lead: true }, { x: sim.nav.worldX(k2), y: sim.nav.worldY(k2) })!;
    // Стоит на месте (мозг ничего не делает), ствол в руках.
    (c.brain as unknown as { update(): void }).update = () => {
      c.wantX = c.wantY = 0;
    };
    c.inventory.add('rebel_pistol', 1);
    c.mags.rebel_pistol = 12;
    sim.combat.equip(c, 'rebel_pistol');
    c.law.lastCheck = sim.law.now + 1e6;
    // ВС стоит на месте лицом к нему (как часовой).
    const ux = u.x;
    const uy = u.y;
    const step = sim.step;
    sim.step = () => {
      step();
      u.x = u.prevX = ux;
      u.y = u.prevY = uy;
      u.facing = Math.atan2(c.y - u.y, c.x - u.x);
    };
    return { sim, c, u };
  }
  throw new Error('нет места');
}

const saved = { comply: LAW.armed.comply };
afterEach(() => {
  (LAW.armed as { comply: number }).comply = saved.comply;
});

describe('«Оружие на землю!»', () => {
  test('патрульный — сразу задерживает за оружие', { timeout: 60_000 }, () => {
    (LAW.armed as { comply: number }).comply = 0;
    const { sim, c } = scene();
    const done = run(sim, 6, () => c.law.phase !== 'none' || c.hostile);
    expect(done).toBe(true);
  });

  test('кому задерживать не положено (кладовщик, охрана) — «Оружие на землю!»; не убрал за warn с — враг, огонь', { timeout: 60_000 }, () => {
    (LAW.armed as { comply: number }).comply = 0;
    const { sim, c, u } = scene();
    (u.brain as unknown as { duty: string }).duty = 'qm';
    const done = run(sim, LAW.armed.warn + 6, () => c.hostile);
    expect(c.law.phase).toBe('none');
    expect(done).toBe(true);
    expect(c.law.wanted).toBe(true);
  });

  test('трусоватый — прячет ствол по первому требованию', { timeout: 60_000 }, () => {
    (LAW.armed as { comply: number }).comply = 10;
    const { sim, c } = scene();
    const done = run(sim, 6, () => !c.weapon);
    expect(done).toBe(true);
    expect(c.hostile).toBe(false);
  });
});
