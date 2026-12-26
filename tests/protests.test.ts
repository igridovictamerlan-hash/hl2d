import { afterEach, describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { spawnPopulation } from '../src/systems/Population';
import { PROTESTS } from '../src/config/protests';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import type { Character } from '../src/entities/Character';

type Sim = ReturnType<typeof makeSim>;

function run(sim: Sim, seconds: number, until?: () => boolean): boolean {
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    sim.step();
    if (until && i % 10 === 0 && until()) return true;
  }
  return false;
}

const saved = { join: PROTESTS.join, delay: PROTESTS.delay, selfEnd: PROTESTS.selfEnd };
afterEach(() => {
  PROTESTS.join = saved.join;
  PROTESTS.delay = saved.delay;
  PROTESTS.selfEnd = saved.selfEnd;
});

function city(): Sim {
  // Остальные системы ВС и банд — выключены: перестрелки не разгоняют митинг раньше времени.
  const sim = makeSim(12345, { protests: true, dayPlan: false, command: false, beats: false, suspicion: false, informants: false, gangAid: false, underworld: false, surveillance: false, casework: false, codeSeven: false, pursuit: false, search: false });
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  sim.war.command.paused = true;
  spawnPopulation(sim.ctx, 40);
  run(sim, 1);
  return sim;
}

/** Недовольные: мрачные (горе) и неблагонадёжные, рядом с площадью. */
function grim(sim: Sim, n: number): Character[] {
  const P = sim.ctx.protests!;
  const site = P.site()!;
  const out: Character[] = [];
  // Весельчаку и горя мало: берём тех, кого оно правда сделало недовольным.
  for (const c of sim.entities.list.filter((c) => c.alive && c.brain instanceof CitizenBrain && (c.faction === 'citizen' || c.faction === 'cwu') && c.gang < 0 && c.profession !== 'thief' && c.profession !== 'bandit' && c.law.phase === 'none')) {
    if (out.length >= n) break;
    c.loyalty = -20;
    sim.ctx.relations.think(c, 'kinDied');
    sim.ctx.relations.think(c, 'beaten');
    if (P.discontent(c)) out.push(c);
  }
  out.forEach((c, k) => {
    const a = sim.nav.nearestWalkable(site.x + 120 + (k % 4) * 30, site.y + 120 + Math.floor(k / 4) * 30, 8);
    c.x = sim.nav.worldX(a);
    c.y = sim.nav.worldY(a);
    const b = c.brain as CitizenBrain;
    b.fsm.change('idle');
    b.idleLeft = 5;
  });
  sim.entities.rebuildHash();
  return out;
}

/** ВС — подальше от площади и стоят (без них митинг никто не разгоняет). */
function noCp(sim: Sim): void {
  for (const c of sim.entities.list) {
    if (c.faction !== 'cp' && c.faction !== 'ota') continue;
    const a = sim.nav.nearestWalkable(200, 200, 30);
    c.x = sim.nav.worldX(a);
    c.y = sim.nav.worldY(a);
    (c.brain as unknown as { update(): void }).update = () => {};
  }
  sim.entities.rebuildHash();
}

describe('недовольство и протесты', () => {
  test('недовольные собираются у трибуны, стоят кругом с лозунгами; без ВС — расходятся, выговорились', { timeout: 120_000 }, () => {
    const sim = city();
    noCp(sim);
    const P = sim.ctx.protests!;
    PROTESTS.join = 1;
    PROTESTS.delay = 20;
    // Короче, чтобы стрельба где-то в городе не разогнала их раньше.
    PROTESTS.selfEnd = 30;
    const g = grim(sim, 10);
    expect(g.every((c) => P.discontent(c))).toBe(true);
    const lead = g[0];
    sim.ctx.relations.persona(lead).brave = 0.9;
    P.call(lead, g, g, P.site()!);
    const p = P.active!;
    expect(p).toBeTruthy();
    expect(p.members.size).toBeGreaterThanOrEqual(PROTESTS.min);
    run(sim, PROTESTS.delay + 25, () => p.phase === 'rally');
    expect(p.phase).toBe('rally');
    const here = P.present(p);
    expect(here.length).toBeGreaterThanOrEqual(PROTESTS.min);
    for (const c of here) expect(Math.hypot(c.x - p.x, c.y - p.y)).toBeLessThan(PROTESTS.radius * 1.6);
    // Кричат лозунги.
    run(sim, 15);
    expect(here.some((c) => !!c.speech)).toBe(true);
    // ВС не пришли — через selfEnd с расходятся.
    run(sim, PROTESTS.selfEnd + 5, () => P.active === null);
    expect(P.active).toBe(null);
    expect(P.stats.selfEnd).toBe(1);
    expect(g.every((c) => (c.brain as CitizenBrain).protest === null)).toBe(true);
  });

  test('ВС на месте: «Разойтись!» трижды, часть уходит; оставшиеся — беспорядки, их задерживают', { timeout: 180_000 }, () => {
    const sim = city();
    const P = sim.ctx.protests!;
    PROTESTS.join = 1;
    PROTESTS.delay = 20;
    const g = grim(sim, 12);
    // Все смелые — мало кто уйдёт сразу.
    for (const c of g) sim.ctx.relations.persona(c).brave = 0.85;
    P.call(g[0], g, g, P.site()!);
    const p = P.active!;
    run(sim, PROTESTS.delay + 25, () => p.phase === 'rally');
    expect(p.phase).toBe('rally');
    // ВС у Управы рядом с площадью — увидят и придут (или уже там).
    run(sim, 120, () => p.warned >= PROTESTS.warn.count);
    expect(P.stats.reported).toBe(1);
    expect(p.warned).toBe(PROTESTS.warn.count);
    expect(P.stats.warnings).toBe(PROTESTS.warn.count);
    expect(P.stats.dispersed).toBeGreaterThanOrEqual(0);
    expect(P.stats.rioters).toBeGreaterThanOrEqual(1);
    // Оставшиеся — нарушители: ВС задерживает хоть кого-то.
    run(sim, PROTESTS.riotTime, () => g.some((c) => c.law.phase !== 'none'));
    expect(g.some((c) => c.law.phase !== 'none')).toBe(true);
  });

  test('недовольство копится по кварталу — заводила зовёт сам', { timeout: 120_000 }, () => {
    const sim = city();
    noCp(sim);
    const P = sim.ctx.protests!;
    PROTESTS.join = 1;
    // Квартал, где живут несколько горожан.
    const byZone = new Map<unknown, Character[]>();
    for (const c of sim.entities.list) {
      const h = sim.ctx.housing?.of(c);
      if (!h || !(c.brain instanceof CitizenBrain) || c.faction !== 'citizen' || c.gang >= 0 || c.profession === 'thief' || c.profession === 'bandit') continue;
      const z = sim.map.zoneAtWorld(h.at.x, h.at.y);
      byZone.set(z, [...(byZone.get(z) ?? []), c]);
    }
    const hood = [...byZone.values()].sort((a, b) => b.length - a.length)[0];
    expect(hood.length).toBeGreaterThanOrEqual(PROTESTS.hood);
    // Недовольные: квартал и ещё по городу — до порога.
    const others = [...byZone.values()].flat().filter((c) => !hood.includes(c));
    for (const c of [...hood, ...others.slice(0, Math.max(0, PROTESTS.quorum - hood.length + 1))]) {
      c.loyalty = -20;
      sim.ctx.relations.think(c, 'kinDied');
    }
    sim.ctx.relations.persona(hood[0]).brave = 0.95;
    (P as unknown as { nextAt: number }).nextAt = 0;
    run(sim, PROTESTS.scan + 2, () => P.active !== null);
    expect(P.stats.called).toBe(1);
    expect(P.active!.instigator.alive).toBe(true);
    expect(hood).toContain(P.active!.instigator);
  });
});
