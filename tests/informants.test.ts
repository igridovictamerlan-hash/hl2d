import { afterEach, describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { spawnPopulation } from '../src/systems/Population';
import { spawnRole } from '../src/systems/Roster';
import { CP_UNIT, cpUnit } from '../src/config/factions';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { GangOpBrain } from '../src/ai/brains/GangOpBrain';
import { INFORMANTS } from '../src/config/informants';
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

function city(): Sim {
  const sim = makeSim(12345, { suspicion: true, informants: true });
  spawnPopulation(sim.ctx, 24);
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  sim.war.command.paused = true;
  return sim;
}

/** Стоит на месте лицом к look (мозг ничего не делает). */
function still(c: Character, look: Character | null = null): void {
  const b = c.brain as CitizenBrain;
  (b as unknown as { update(): void }).update = () => {
    c.wantX = c.wantY = 0;
    if (look) c.facing = Math.atan2(look.y - c.y, look.x - c.x);
  };
}

/** Точка на улице в городе подальше от ВС (> 700 px), и вторая в 110 px от неё в прямой видимости. */
function quiet(sim: Sim): { a: { x: number; y: number }; b: { x: number; y: number } } {
  const { nav, map } = sim;
  const cps = sim.entities.list.filter((c) => c.faction === 'cp' || c.faction === 'ota');
  for (let i = 0; i < nav.walkable.length; i += 41) {
    const k = nav.walkable[i];
    const x = nav.worldX(k);
    const y = nav.worldY(k);
    if (map.levelAt(x, y) !== 'city' || !sim.war.outdoors({ x, y } as Character)) continue;
    if (cps.some((c) => Math.hypot(c.x - x, c.y - y) < 700)) continue;
    const k2 = nav.nearestWalkable(x + 110, y, 1);
    if (k2 < 0) continue;
    const x2 = nav.worldX(k2);
    const y2 = nav.worldY(k2);
    if (!canSeeCircle(map, x, y, x2, y2, 12)) continue;
    return { a: { x, y }, b: { x: x2, y: y2 } };
  }
  throw new Error('нет тихого места');
}

const saved = { ...INFORMANTS.expose, deal: { ...INFORMANTS.deal } };
afterEach(() => {
  Object.assign(INFORMANTS.expose, { tip: saved.tip, knows: saved.knows, over: saved.over });
  Object.assign(INFORMANTS.deal, saved.deal);
});

describe('осведомители', () => {
  test('источник видит ствол в руках — наводка через связного, человек на примете', { timeout: 120_000 }, () => {
    const sim = city();
    const I = sim.ctx.informants!;
    const cs = sim.entities.list.filter((o) => o.faction === 'citizen' && o.brain instanceof CitizenBrain && o.gang < 0);
    const [src, armed] = cs;
    const { a, b } = quiet(sim);
    src.x = a.x;
    src.y = a.y;
    armed.x = b.x;
    armed.y = b.y;
    still(src, armed);
    still(armed);
    armed.inventory.add('rebel_pistol', 1);
    armed.mags.rebel_pistol = 12;
    sim.combat.equip(armed, 'rebel_pistol');
    I.enlist(src, 'loyal');
    run(sim, 30, () => I.stats.delivered > 0);
    expect(I.stats.armed).toBe(1);
    expect(I.stats.delivered).toBe(1);
    expect(sim.ctx.suspicion!.flagged(armed)).toBe(true);
  });

  test('сделка в КПЗ: «подпишешь — выйдешь» — подписал и вышел, в сети', { timeout: 120_000 }, () => {
    INFORMANTS.deal.chance = 10;
    const sim = city();
    const I = sim.ctx.informants!;
    const law = sim.law;
    const c = sim.entities.list.find((o) => o.faction === 'citizen' && o.brain instanceof CitizenBrain && o.gang < 0)!;
    const cell = law.cells.find((x) => !x.prison)!;
    law.putInCell(c, cell);
    const slot = law.slotOf(cell, c)!;
    c.x = slot.x;
    c.y = slot.y;
    still(c);
    run(sim, 2);
    expect(c.law.phase).toBe('jailed');
    run(sim, 30, () => I.stats.deals > 0);
    expect(I.stats.deals).toBe(1);
    expect(I.sourceOf(c)?.kind).toBe('deal');
    run(sim, 2);
    expect(c.law.phase).not.toBe('jailed');
  });

  test('банда вычисляет стукача: своего взяли по наводке — идут бить', { timeout: 180_000 }, () => {
    INFORMANTS.expose.tip = 2;
    const sim = city();
    const I = sim.ctx.informants!;
    const bandit = sim.entities.list.find((o) => o.gang >= 0 && o.profession === 'bandit' && o.brain instanceof CitizenBrain)!;
    expect(bandit).toBeTruthy();
    const g = sim.ctx.gangs.gangs[bandit.gang];
    const snitch = sim.entities.list.find((o) => o.faction === 'citizen' && o.gang < 0 && o.brain instanceof CitizenBrain)!;
    // Стукач живёт у общаги банды и знает бойца.
    const k = sim.nav.walkable.find((q) => {
      const x = sim.nav.worldX(q);
      const y = sim.nav.worldY(q);
      const d = Math.hypot(x - g.hq.x, y - g.hq.y);
      return d > 250 && d < 700 && sim.map.levelAt(x, y) === 'city' && sim.war.outdoors({ x, y } as Character);
    })!;
    snitch.x = sim.nav.worldX(k);
    snitch.y = sim.nav.worldY(k);
    still(snitch);
    sim.ctx.relations!.link(snitch, bandit, 20, 60);
    const s = I.enlist(snitch, 'loyal');
    (I as unknown as { queue(s: unknown, o: Character, kind: string, fake: boolean): void }).queue(s, bandit, 'gang', false);
    (I as unknown as { tips: { due: number }[] }).tips[0].due = 0;
    run(sim, 1);
    expect(I.stats.delivered).toBe(1);
    // Бойца взяли (по наводке).
    const rank = CP_UNIT.pcu3;
    const cp = spawnRole(sim.ctx, { kind: 'squad', faction: 'cp', profession: null, division: cpUnit(rank).group, rank, kit: cpUnit(rank).kit, squad: 50, lead: false }, { x: bandit.x + 20, y: bandit.y })!;
    sim.law.arrest(cp, bandit, 'weapon');
    run(sim, 2);
    expect(I.stats.confirmed).toBe(1);
    expect(I.stats.sentenced).toBe(1);
    let team = 0;
    const done = run(sim, 160, () => {
      const tm = sim.entities.list.filter((o) => o.brain instanceof GangOpBrain && o.brain.op.kind === 'punish');
      team = Math.max(team, tm.length);
      return I.stats.beaten > 0;
    });
    expect(team).toBeGreaterThanOrEqual(2);
    expect(done).toBe(true);
    expect(I.sourceOf(snitch)).toBeNull();
  });

  test('стукач заперся в просторной квартире — банда ждёт у его двери, вышел — сошлись', { timeout: 180_000 }, () => {
    const sim = makeSim(12345, { suspicion: true, informants: true, roomy: true });
    spawnPopulation(sim.ctx, 24);
    sim.war.reinforcements = false;
    sim.insurgency.paused = true;
    sim.war.command.paused = true;
    const { nav } = sim;
    const { locks, housing, gangs } = sim.ctx;
    const g = gangs.gangs.find((o) => sim.entities.list.filter((c) => c.gang === gangs.gangs.indexOf(o) && c.profession === 'bandit').length >= 2)!;
    const snitch = sim.entities.list.find((o) => o.faction === 'citizen' && o.gang < 0 && o.brain instanceof CitizenBrain)!;
    // Живёт в ближнем к общаге доме, дверь на замке; сидит посреди квартиры.
    const far = (d: { at: { x: number; y: number } }) => Math.hypot(d.at.x - g.hq.x, d.at.y - g.hq.y);
    const home = housing.dwellings.filter((_, i) => locks.keysOfHome(i).length > 0).sort((a, b) => far(a) - far(b))[0];
    snitch.home = housing.dwellings.indexOf(home);
    Object.assign(snitch, { x: home.at.x, y: home.at.y, prevX: home.at.x, prevY: home.at.y });
    still(snitch);
    const team = gangs.punish(g, snitch, false);
    expect(team.length).toBeGreaterThanOrEqual(2);
    const door = locks.doorstep(team[0], snitch.x, snitch.y);
    expect(door, 'квартира заперта для чужих').toBeGreaterThanOrEqual(0);
    const to = { x: nav.worldX(door), y: nav.worldY(door) };
    const atDoor = () => team.some((c) => Math.hypot(c.x - to.x, c.y - to.y) < 48);
    expect(run(sim, 100, atDoor), 'дошли до двери').toBe(true);
    run(sim, 8);
    expect(atDoor(), 'ждут у двери').toBe(true);
    expect(sim.ctx.informants!.stats.beaten).toBe(0);
    Object.assign(snitch, { x: to.x, y: to.y, prevX: to.x, prevY: to.y });
    expect(run(sim, 20, () => sim.ctx.informants!.stats.beaten > 0), 'вышел — сошлись').toBe(true);
  });
});
