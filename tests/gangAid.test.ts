import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { spawnPopulation } from '../src/systems/Population';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { UndergroundBrain } from '../src/ai/brains/UndergroundBrain';
import { GANG_AID } from '../src/config/gangAid';
import { SENSES } from '../src/config/senses';
import { lineOfSight } from '../src/world/visibility';
import type { Character } from '../src/entities/Character';

type Sim = ReturnType<typeof makeSim>;

function run(sim: Sim, seconds: number, until?: () => boolean): void {
  for (let t = 0; t < seconds * 60; t++) {
    sim.step();
    if (until?.()) return;
  }
}

function city(): Sim {
  const sim = makeSim(12347, { gangAid: true });
  spawnPopulation(sim.ctx, 24);
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  sim.war.command.paused = true;
  return sim;
}

function arm(c: Character): void {
  c.inventory.add('rebel_pistol', 1);
  c.mags.rebel_pistol = 12;
}

/** Двое из одной банды рядом на улице (в прямой видимости), со стволами; и ВС в шагах от первого. */
function scene(sim: Sim, cops = 1): { a: Character; b: Character; cp: Character[] } {
  const members = sim.entities.list.filter((c) => c.alive && c.gang >= 0 && c.brain instanceof CitizenBrain && c.profession !== 'gang_boss');
  const a = members[0];
  const b = members.find((c) => c !== a && c.gang === a.gang)!;
  expect(b).toBeTruthy();
  const nav = sim.nav;
  // Поставить второго рядом с первым по прямой.
  for (const [dx, dy] of [[90, 0], [-90, 0], [0, 90], [0, -90], [60, 60]]) {
    const k = nav.nearestWalkable(a.x + dx, a.y + dy, 2);
    if (k < 0) continue;
    const x = nav.worldX(k);
    const y = nav.worldY(k);
    if (!lineOfSight(sim.map, x, y, a.x, a.y)) continue;
    b.x = x;
    b.y = y;
    break;
  }
  arm(a);
  arm(b);
  const cp: Character[] = [];
  for (let i = 0; i < cops; i++) {
    const k = nav.nearestWalkable(a.x - 70 + i * 20, a.y + i * 10, 3);
    const c = createCharacter(sim.entities, sim.ctx.rng, 'cp', nav.worldX(k), nav.worldY(k));
    c.brain = new CpBrain(c, sim.ctx);
    cp.push(c);
  }
  return { a, b, cp };
}

describe('банда за своего', () => {
  test('своего ранил ВС — второй боец банды рядом со стволом вступает в бой', { timeout: 60_000 }, () => {
    const sim = city();
    run(sim, 1);
    const { a, b, cp } = scene(sim);
    a.lastAttacker = cp[0];
    a.lastHurt = sim.ctx.combat.now;
    run(sim, 1, () => b.hostile);
    expect(b.hostile).toBe(true);
    expect(b.law.wanted).toBe(true);
    expect(sim.ctx.gangAid!.stats.joined).toBeGreaterThanOrEqual(1);
  });

  test('своего задерживают один на один — второй со стволом отбивает', { timeout: 60_000 }, () => {
    const sim = city();
    run(sim, 1);
    const { a, b, cp } = scene(sim);
    sim.law.order(cp[0], a, 'routine');
    if (a.law.phase === 'fleeing') return; // сам рванул — не наш случай
    run(sim, 1, () => b.hostile);
    expect(b.hostile).toBe(true);
    expect(sim.ctx.gangAid!.stats.freed).toBeGreaterThanOrEqual(1);
  });

  test('ВС больше, чем стволов, — «Шухер!», свой рвёт когти', { timeout: 60_000 }, () => {
    const sim = city();
    run(sim, 1);
    const { a, b, cp } = scene(sim, 3);
    const [brave, scatter] = [GANG_AID.brave, GANG_AID.scatter];
    (GANG_AID as { brave: number }).brave = 0;
    (GANG_AID as { scatter: number }).scatter = 1;
    try {
      sim.law.order(cp[0], a, 'routine');
      if (a.law.phase === 'fleeing') return;
      run(sim, 1, () => sim.ctx.gangAid!.stats.scattered > 0);
    } finally {
      (GANG_AID as { brave: number }).brave = brave;
      (GANG_AID as { scatter: number }).scatter = scatter;
    }
    expect(b.hostile).toBe(false);
    expect(sim.ctx.gangAid!.stats.scattered).toBeGreaterThanOrEqual(1);
    expect(a.law.phase).toBe('fleeing');
  });

  test('своего обложили за углом — второй бежит на выстрелы (не видя его)', { timeout: 60_000 }, () => {
    const sim = city();
    run(sim, 1);
    const { a, b, cp } = scene(sim);
    // Второй — за 400 px (дальше «вижу своего», ближе «слышу стрельбу»).
    const k = sim.nav.nearestWalkable(a.x + 400, a.y, 4);
    b.x = sim.nav.worldX(k);
    b.y = sim.nav.worldY(k);
    a.lastAttacker = cp[0];
    a.lastHurt = sim.ctx.combat.now;
    const d0 = Math.hypot(b.x - a.x, b.y - a.y);
    expect(d0).toBeGreaterThan(GANG_AID.near);
    run(sim, 1, () => b.hostile);
    expect(b.hostile).toBe(true);
    run(sim, 3);
    expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThan(d0);
  });

  test('подполье за своего: товарищ в городе бросает дело и идёт на выручку', { timeout: 60_000 }, () => {
    const sim = city();
    sim.insurgency.populate();
    run(sim, 1);
    const [p1, p2] = sim.insurgency.garrison;
    const { a, cp } = scene(sim);
    const k = sim.nav.nearestWalkable(a.x, a.y + 60, 4);
    p1.x = a.x;
    p1.y = a.y;
    p2.x = sim.nav.worldX(k);
    p2.y = sim.nav.worldY(k);
    (p2.brain as UndergroundBrain).mode = 'outing';
    p1.lastAttacker = cp[0];
    p1.lastHurt = sim.ctx.combat.now;
    const [ch] = [GANG_AID.underground.chance];
    GANG_AID.underground.chance = 10;
    try {
      run(sim, 1, () => (p2.brain as UndergroundBrain).mode === 'aid');
    } finally {
      GANG_AID.underground.chance = ch;
    }
    expect((p2.brain as UndergroundBrain).mode).toBe('aid');
    expect(p2.hostile).toBe(true);
    expect(p2.disguised).toBe(false);
    expect(sim.ctx.gangAid!.stats.comrades).toBeGreaterThanOrEqual(1);
  });

  test('выключено — как раньше: второй стоит', { timeout: 60_000 }, () => {
    const sim = city();
    sim.ctx.gangAid!.enabled = false;
    run(sim, 1);
    const { a, b, cp } = scene(sim);
    a.lastAttacker = cp[0];
    a.lastHurt = sim.ctx.combat.now;
    run(sim, 1);
    expect(b.hostile).toBe(false);
  });
});

describe('прохожий под стволом', () => {
  test('замирает не дольше aim.hold подряд, потом этот стрелок его не замораживает', () => {
    const sim = makeSim(12347);
    const nav = sim.nav;
    const a = createCharacter(sim.entities, sim.ctx.rng, 'citizen', nav.worldX(nav.walkable[500]), nav.worldY(nav.walkable[500]));
    a.weapon = 'rebel_pistol';
    const o = createCharacter(sim.entities, sim.ctx.rng, 'citizen', a.x + 60, a.y);
    const brain = new CitizenBrain(o, sim.ctx);
    o.brain = brain;
    const frozen = () => (brain as unknown as { freezeUntil: number }).freezeUntil > sim.ctx.law.now;
    brain.sawArmed(a, true, 60);
    expect(frozen()).toBe(true);
    // Целится и целится: стимулы раз в секунду дольше hold.
    for (let t = 0; t < SENSES.armed.aim.hold + 3; t++) {
      run(sim, 1);
      brain.sawArmed(a, true, 60);
    }
    expect(frozen()).toBe(false);
    brain.sawArmed(a, true, 60);
    expect(frozen()).toBe(false);
  });
});
