import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { spawnPopulation, poiWorld } from '../src/systems/Population';
import { applyPost } from '../src/systems/Staffing';
import { Deployment } from '../src/systems/Deployment';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { DEPLOYMENT } from '../src/config/deployment';
import { LAW } from '../src/config/law';
import { CP_UNIT } from '../src/config/factions';
import type { Character } from '../src/entities/Character';

type Sim = ReturnType<typeof makeSim>;

function run(sim: Sim, seconds: number, each?: () => void): void {
  for (let t = 0; t < seconds * 60; t++) {
    sim.step();
    if (each && t % 30 === 0) each();
  }
}

/** Город со множителем 2: 8 рекрутов без своей вахты. Войны и подполья нет. */
function city(deployment = true): Sim {
  const sim = makeSim(12345, { beats: true, deployment });
  spawnPopulation(sim.ctx, 40, 2);
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  sim.war.command.paused = true;
  run(sim, 1);
  return sim;
}

const roamers = (sim: Sim): Character[] => sim.entities.list.filter((c) => Deployment.roams(c));
const post = (c: Character) => (c.brain as CpBrain).guardPost!;

describe('наряды рекрутов', () => {
  test('начало игры: рекруты парами по всему городу, а не толпой у площади; вахты — на своих местах', () => {
    const sim = city();
    const D = sim.ctx.deployment;
    const all = roamers(sim);
    expect(all.length).toBeGreaterThanOrEqual(6);
    expect(D.details.length).toBe(Math.ceil(all.length / DEPLOYMENT.size));
    for (const d of D.details) {
      const [a, b] = d.members;
      expect(Math.hypot(a.x - d.at!.x, a.y - d.at!.y)).toBeLessThan(160);
      if (b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(160);
      for (const q of D.details) if (q !== d) expect(Math.hypot(q.at!.x - d.at!.x, q.at!.y - d.at!.y)).toBeGreaterThan(400);
    }
    const plaza = poiWorld(sim.ctx, 'plaza_center')!;
    expect(all.filter((c) => Math.hypot(c.x - plaza.x, c.y - plaza.y) < 420).length).toBeLessThanOrEqual(DEPLOYMENT.size);
    // Вахтёры Управы и академии, стена, ГЭС — не в нарядах.
    const fixed = sim.entities.list.filter((c) => c.alive && c.role?.kind === 'post' && (c.role.access || c.role.border));
    expect(fixed.length).toBeGreaterThan(0);
    for (const c of fixed) {
      expect(D.detailOf(c)).toBeNull();
      expect(post(c)).toEqual(c.role!.post);
    }
  });

  test('наряд не застаивается: точка за точкой, шагом, место каждый раз другое', { timeout: 120_000 }, () => {
    const sim = city();
    const D = sim.ctx.deployment;
    const seen = new Map(D.details.map((d) => [d.id, new Set<string>()]));
    const still = new Map<Character, { x: number; y: number; t: number }>();
    let longest = 0;
    let fast = 0;
    run(sim, 240, () => {
      const now = sim.law.now;
      for (const d of D.details) {
        if (d.at) seen.get(d.id)?.add(`${Math.round(d.at.x)},${Math.round(d.at.y)}`);
        for (const c of d.members) {
          const b = c.brain;
          if (!(b instanceof CpBrain) || b.fsm.current !== 'guard' || b.rally || c.downed) {
            still.delete(c);
            continue;
          }
          const s = still.get(c);
          if (!s || Math.hypot(s.x - c.x, s.y - c.y) > 80) still.set(c, { x: c.x, y: c.y, t: now });
          else longest = Math.max(longest, now - s.t);
          if (c.moveSpeed > LAW.cpWalkSpeed * 1.3) fast++;
        }
      }
    });
    for (const s of seen.values()) expect(s.size).toBeGreaterThanOrEqual(3);
    // Стоянка с запасом на дорогу и напарника; раньше рекрут стоял на одном месте всю игру.
    expect(longest).toBeLessThan(DEPLOYMENT.stay[1] + DEPLOYMENT.late + DEPLOYMENT.giveUp);
    expect(fast).toBeLessThan(20);
    expect(D.stats.lost).toBeLessThan(D.stats.arrived / 4);
  });

  test('выпускник в резерве — в наряд, а не на плац; погиб напарник — одиночек сводят вместе', { timeout: 120_000 }, () => {
    const sim = city();
    const D = sim.ctx.deployment;
    // Патрульный стал рекрутом резерва (как после присяги без свободной должности).
    const c = sim.entities.list.find((o) => o.alive && o.role?.kind === 'squad' && !o.role.lead)!;
    const at = sim.academy.dutySpots[0] ?? { x: c.x, y: c.y, facing: 0 };
    applyPost(sim.ctx, c, { kind: 'reserve', faction: 'cp', profession: null, division: 'pcu', rank: CP_UNIT.rct, kit: 'cp', post: { x: at.x, y: at.y }, facing: 0 });
    run(sim, DEPLOYMENT.muster + 2);
    expect(D.detailOf(c)).toBeTruthy();
    expect(Math.hypot(post(c).x - at.x, post(c).y - at.y)).toBeGreaterThan(200);
    // У двух нарядов — по потере.
    const pairs = D.details.filter((d) => d.members.length === DEPLOYMENT.size).slice(0, 2);
    expect(pairs.length).toBe(2);
    for (const d of pairs) sim.combat.damage(d.members[0], 9999, null);
    run(sim, DEPLOYMENT.muster + 2);
    expect(D.details.filter((d) => d.members.length < DEPLOYMENT.size).length).toBeLessThanOrEqual(1);
    for (const d of D.details) expect(d.members.every((m) => m.alive && Deployment.roams(m))).toBe(true);
  });

  test('выключено — посты стоят, где поставлены', () => {
    const sim = city(false);
    run(sim, 20);
    expect(sim.ctx.deployment.details.length).toBe(0);
    for (const c of roamers(sim)) expect(post(c)).toEqual(c.role!.post);
  });
});
