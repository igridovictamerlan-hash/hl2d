import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { spawnPopulation } from '../src/systems/Population';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { WEAPONS } from '../src/config/items';
import { SECTORS } from '../src/config/sectors';
import { CP_UNIT, cpUnit } from '../src/config/factions';
import { spawnRole } from '../src/systems/Roster';
import { cutSectors } from '../src/systems/Sectors';
import type { Character } from '../src/entities/Character';

type Sim = ReturnType<typeof makeSim>;

function run(sim: Sim, seconds: number, until?: () => boolean): void {
  for (let t = 0; t < seconds * 60; t++) {
    sim.step();
    if (until?.()) return;
  }
}

/** Пустой город с секторами улиц. */
function town(on = true): Sim {
  const sim = makeSim(12345, { features: { sectors: on } });
  sim.war.command.paused = true;
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  return sim;
}

/** Центр участка, у которого есть соседи, в зоне вида kind. */
function middle(sim: Sim, kind: string, skip: readonly number[] = []): { s: number; x: number; y: number } {
  const g = sim.ctx.sectors.grid;
  for (let s = 0; s < g.count; s++) {
    const a = g.center[s];
    if (skip.includes(s) || g.near[s].length < 2 || sim.map.zones[sim.nav.zone[a]]?.kind !== kind) continue;
    return { s, x: sim.nav.worldX(a), y: sim.nav.worldY(a) };
  }
  throw new Error('нет участка');
}

const citizen = (sim: Sim, x: number, y: number): Character => createCharacter(sim.entities, sim.ctx.rng, 'citizen', x, y);
const cop = (sim: Sim, x: number, y: number): Character => {
  const rank = CP_UNIT.pcu3;
  return spawnRole(sim.ctx, { kind: 'patrol', faction: 'cp', profession: null, division: cpUnit(rank).group, rank, kit: cpUnit(rank).kit }, { x, y })!;
};
const shoot = (sim: Sim, by: Character, weapon: 'ak74' | 'crossbow', n: number): void => {
  const w = WEAPONS[weapon];
  for (let i = 0; i < n; i++) sim.combat.shots.push({ x: by.x, y: by.y, t: sim.combat.now, shooter: by, weapon: w.id, noise: w.noise });
};

describe('сектора улиц', () => {
  test('улицы нарезаны целиком: у каждого якоря улицы свой участок, соседи взаимны, мелочи нет, карта та же — нарезка та же', () => {
    const sim = town();
    const g = sim.ctx.sectors.grid;
    expect(g.count).toBeGreaterThan(120);
    expect(g.count).toBeLessThan(400);
    let streets = 0;
    let lost = 0;
    for (let i = 0; i < g.of.length; i++) {
      if (!g.street[i]) continue;
      streets++;
      if (g.of[i] < 0) lost++;
    }
    expect(streets).toBeGreaterThan(5000);
    expect(lost / streets).toBeLessThan(0.01);
    g.near.forEach((list, s) => list.forEach((o) => expect(g.near[o]).toContain(s)));
    for (let s = 0; s < g.count; s++) {
      expect(g.of[g.center[s]]).toBe(s);
      if (g.near[s].length) expect(g.size[s]).toBeGreaterThanOrEqual(SECTORS.cut.min / 2);
    }
    const again = cutSectors(sim.nav, sim.map, (c) => sim.war.outdoors(c));
    expect(Array.from(again.of)).toEqual(Array.from(g.of));
  });

  test('тело, которого никто не видел, участок не греет; заметили — жёлтый, два — оранжевый, три — красный', () => {
    const sim = town();
    const S = sim.ctx.sectors;
    const m = middle(sim, 'avenue');
    const killer = createCharacter(sim.entities, sim.ctx.rng, 'rebel', m.x, m.y, true);
    const kill = () => sim.combat.kill(citizen(sim, m.x, m.y), killer);
    kill();
    run(sim, 1);
    expect(S.levelOf(m.s)).toBe(0);
    const seer = cop(sim, m.x + 48, m.y);
    const levels: number[] = [];
    for (let i = 0; i < 3; i++) {
      for (const k of sim.combat.corpses) sim.war.bodyReported(k, seer);
      run(sim, 1);
      levels.push(S.levelOf(m.s));
      kill();
    }
    expect(levels).toEqual([1, 2, 3]);
    expect(S.label(m.x, m.y)).toBe(SECTORS.labels[3]);
    // Соседний участок, где никого не убивали, спокоен.
    expect(S.levelOf(S.grid.near[m.s][0])).toBe(0);
  });

  test('один погибший — один раз: донос и найденное потом тело не складываются', () => {
    const sim = town();
    const S = sim.ctx.sectors;
    const m = middle(sim, 'residential');
    const killer = createCharacter(sim.entities, sim.ctx.rng, 'rebel', m.x, m.y, true);
    const v = citizen(sim, m.x, m.y);
    sim.combat.kill(v, killer);
    const k = sim.combat.corpses[sim.combat.corpses.length - 1];
    S.crime({ kills: 1, x: m.x, y: m.y, dead: [{ pid: v.pid, x: m.x, y: m.y }] } as never);
    const h = S.heatOf(m.s);
    expect(h).toBeCloseTo(SECTORS.heat.kill, 1);
    S.body(k);
    expect(S.heatOf(m.s)).toBeCloseTo(h, 1);
    expect(S.stats.kills).toBe(1);
  });

  test('громкие выстрелы греют участок и чуть-чуть соседей, арбалет — нет, а ВС — так же, как все', () => {
    const sim = town();
    const S = sim.ctx.sectors;
    const m = middle(sim, 'avenue');
    const man = createCharacter(sim.entities, sim.ctx.rng, 'rebel', m.x, m.y, true);
    shoot(sim, man, 'crossbow', 20);
    sim.step();
    expect(S.heatOf(m.s)).toBe(0);
    shoot(sim, man, 'ak74', 10);
    sim.step();
    const one = S.heatOf(m.s);
    // Стреляет NPC-патрульный в другом месте — тот же накал, что от игрока.
    const o = middle(sim, 'avenue', [m.s, ...S.grid.near[m.s], ...S.grid.near[m.s].flatMap((q) => [...S.grid.near[q]])]);
    shoot(sim, cop(sim, o.x, o.y), 'ak74', 10);
    sim.step();
    expect(S.heatOf(o.s)).toBeCloseTo(one, 0);
    expect(one).toBeGreaterThan(5);
    const side = S.heatOf(S.grid.near[m.s][0]);
    expect(side).toBeGreaterThan(0);
    expect(side).toBeLessThan(one / 2);
    // Сколько ни пали разом — одной стрельбой до красного сразу не дойдёт (предел в минуту).
    for (let i = 0; i < 10; i++) {
      shoot(sim, man, 'ak74', 30);
      sim.step();
    }
    expect(S.heatOf(m.s)).toBeLessThan(SECTORS.levels[2]);
  });

  test('стихло — быстро остывает: красный — оранжевый — жёлтый — спокойный за три минуты; стреляют — держится', { timeout: 120_000 }, () => {
    const sim = town();
    const S = sim.ctx.sectors;
    const m = middle(sim, 'avenue');
    for (let i = 0; i < 3; i++) S.crime({ kills: 1, x: m.x, y: m.y, dead: [{ pid: 9000 + i, x: m.x, y: m.y }] } as never);
    const seen: number[] = [];
    // Часы закона — вручную: остывание зависит только от них.
    const man = createCharacter(sim.entities, sim.ctx.rng, 'rebel', m.x, m.y, true);
    const tick = () => {
      (sim.law as unknown as { time: number }).time += 5;
      S.update(1);
      return S.levelOf(m.s);
    };
    // Раз в 5 с кто-то стреляет: две минуты участок не остывает.
    for (let t = 0; t < 120; t += 5) {
      shoot(sim, man, 'ak74', 1);
      expect(tick()).toBeGreaterThanOrEqual(3);
    }
    let quiet = 0;
    for (; quiet < 600; quiet += 5) {
      const lv = tick();
      if (seen[seen.length - 1] !== lv) seen.push(lv);
      if (lv === 0) break;
    }
    expect(seen.slice(-4)).toEqual([3, 2, 1, 0]);
    expect(quiet).toBeGreaterThan(60);
    expect(quiet).toBeLessThanOrEqual(180);
    expect(S.anyLit).toBe(false);
  });

  test('NPC убивает NPC: ВС — бандита, бандит — ВС; участок греется сразу, тело потом не в счёт, и при красном коде тоже', () => {
    for (const code of ['green', 'red'] as const) {
      const sim = town();
      const S = sim.ctx.sectors;
      const m = middle(sim, 'avenue');
      sim.war.code = code;
      const man = citizen(sim, m.x, m.y);
      const unit = cop(sim, m.x + 32, m.y);
      sim.combat.kill(man, unit);
      expect(S.heatOf(m.s)).toBeCloseTo(SECTORS.heat.kill, 1);
      expect(S.hunting).toBe(false);
      S.body(sim.combat.corpses[sim.combat.corpses.length - 1]);
      expect(S.heatOf(m.s)).toBeCloseTo(SECTORS.heat.kill, 1);
      sim.combat.kill(unit, citizen(sim, m.x, m.y));
      expect(S.heatOf(m.s)).toBeCloseTo(SECTORS.heat.kill + SECTORS.heat.officer, 1);
      expect(S.hunting).toBe(code === 'green');
    }
  });

  test('сотрудник умер от ран, а стрелка уже нет — участок всё равно горит сразу; тело потом не в счёт', () => {
    const sim = town();
    const S = sim.ctx.sectors;
    const m = middle(sim, 'avenue');
    sim.combat.kill(cop(sim, m.x, m.y), null);
    expect(S.heatOf(m.s)).toBeCloseTo(SECTORS.heat.officer, 1);
    S.body(sim.combat.corpses[sim.combat.corpses.length - 1]);
    expect(S.heatOf(m.s)).toBeCloseTo(SECTORS.heat.officer, 1);
  });
});

describe('убит ВС: без жёлтого кода на весь город', () => {
  function city(sectors: boolean): Sim {
    const sim = makeSim(12345, { pursuit: true, search: true, codeSeven: true, features: { sectors } });
    sim.ctx.response.enabled = true;
    spawnPopulation(sim.ctx, 24);
    sim.war.reinforcements = false;
    sim.insurgency.paused = true;
    sim.war.command.paused = true;
    return sim;
  }
  const victim = (sim: Sim): Character =>
    sim.entities.list.find((c) => c.alive && c.brain instanceof CpBrain && c.brain.canExitPost() && sim.map.zoneAtWorld(c.x, c.y)?.kind === 'residential')!;

  test('код остаётся зелёным, участок — сразу оранжевый, ответ на месте прежний', { timeout: 180_000 }, () => {
    const sim = city(true);
    run(sim, 3);
    const v = victim(sim);
    const a = sim.nav.nearestWalkable(v.x + 40, v.y, 3);
    const k = createCharacter(sim.entities, sim.ctx.rng, 'rebel', sim.nav.worldX(a), sim.nav.worldY(a), true);
    k.inventory.add('rebel_pistol', 1);
    k.weapon = 'rebel_pistol';
    k.mag = 12;
    sim.combat.kill(v, k);
    run(sim, 1);
    const S = sim.ctx.sectors;
    expect(S.levelAt(v.x, v.y)).toBeGreaterThanOrEqual(2);
    expect(S.hunting).toBe(true);
    expect(sim.ctx.search.of(k)).toBeTruthy();
    expect(sim.ctx.response.opOf(k)).toBeTruthy();
    expect(sim.ctx.codeSeven.marked(k)).toBe(true);
    let code = 'green';
    run(sim, 20, () => {
      if (sim.war.code !== 'green') code = sim.war.code;
      return code !== 'green';
    });
    // Тело нашли, в квартале комендантский час — а код города всё равно зелёный.
    expect(code).toBe('green');
    expect(sim.ctx.codeSeven.stats.yellow).toBe(0);
    expect(sim.ctx.escalation.tierAt(v.x, v.y)).toBe(3);
  });

  test('сектора выключены — прежнее правило: код жёлтый', { timeout: 60_000 }, () => {
    const sim = city(false);
    run(sim, 3);
    const v = victim(sim);
    sim.combat.kill(v, createCharacter(sim.entities, sim.ctx.rng, 'rebel', v.x, v.y, true));
    expect(sim.war.code).toBe('yellow');
    expect(sim.ctx.sectors.levelAt(v.x, v.y)).toBe(0);
  });
});
