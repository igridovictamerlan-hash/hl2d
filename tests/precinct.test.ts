import { describe, expect, test } from 'vitest';
import { makeGameSim, makeSim } from './simHarness';
import { spawnPopulation } from '../src/systems/Population';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { PRECINCT } from '../src/config/precinct';
import { fightSkill } from '../src/entities/martial';
import type { Character } from '../src/entities/Character';
import { player } from './homeKit';

type Sim = ReturnType<typeof makeGameSim>;

/** Участок без войны и вылазок: проверяется служба, а не бой. */
function precinct(seed: number, people = 30): Sim {
  const sim = makeGameSim(seed, { underground: false, gangs: false } as never);
  spawnPopulation(sim.ctx, people);
  sim.war.command.paused = true;
  const day = 10;
  sim.ctx.routine.hour = () => day;
  return sim;
}

function run(sim: Sim, sec: number, stop?: () => boolean): void {
  for (let i = 0; i < sec * 60; i++) {
    sim.step();
    if (i % 20 === 0 && stop?.()) return;
  }
}

const red = (sim: Sim): void => (sim.war as unknown as { declareRed(where: string): void }).declareRed('тест');

const brain = (c: Character): CpBrain => c.brain as CpBrain;

describe('Управа — участок ВС', () => {
  test('здание встаёт фасадом на юг и на север: посты, снаряды и приёмная — на проходимых местах, вахта на постах', { timeout: 60_000 }, () => {
    const faces = new Set<string>();
    for (const seed of [1096, 7]) {
      const sim = precinct(seed, 10);
      const P = sim.ctx.precinct;
      expect(P.present).toBe(true);
      faces.add(P.face);
      expect(P.posts).toHaveLength(PRECINCT.posts.length);
      expect([P.bags.length, P.lanes.length, P.mats.length, P.windows.length]).toEqual([3, 3, 2, 2]);
      expect(P.course).toHaveLength(PRECINCT.drill.course.length);
      expect(new Set(P.lanes.map((l) => l.target)).size).toBe(3);
      // Чертёж ↔ карта: туда и обратно; фасадом на улицу смотрят и часовые.
      const q = P.at(12, 30);
      expect(P.plan(q)[0]).toBeCloseTo(12);
      expect(P.plan(q)[1]).toBeCloseTo(30);
      const nest = P.posts.find((p) => p.id === 'nest')!;
      expect(Math.sin(nest.facing)).toBeCloseTo(P.face === 'S' ? 1 : -1);
      for (const id of ['nest', 'check', 'door', 'turnstile', 'clerk', 'patrol'] as const) {
        const here = sim.entities.list.filter((c) => c.role?.precinct === id);
        expect(here, id).toHaveLength(P.unitsOf(id).length);
        for (const c of here) expect(Math.min(...P.posts.filter((p) => p.id === id).map((p) => Math.hypot(p.x - c.x, p.y - c.y))), id).toBeLessThan(40);
      }
      // Приёмная и комната заявлений открыты всем, за турникетами — пропуск.
      const at = (x: number, y: number) => sim.ctx.access.siteAt(P.at(x, y).x, P.at(x, y).y);
      expect(at(52, 36)).toBeNull();
      expect(at(39.5, 37.5)).toBeNull();
      expect(at(56, 24)).toBe('nexus');
      expect(at(23, 30)).toBe('nexus');
    }
    expect([...faces].sort()).toEqual(['N', 'S']);
  });

  test('в тесном городе старых тестов участка нет — и ничего не меняется', () => {
    const sim = makeSim(12345);
    expect(sim.ctx.precinct.present).toBe(false);
    expect(sim.ctx.precinct.posts).toHaveLength(0);
    expect(sim.ctx.precinct.calm).toBe(false);
    expect(sim.ctx.precinct.open).toBe(false);
    expect(sim.map.poisOf('clerk_desk').length).toBeGreaterThan(0);
  });

  test('развод → тренировка: ковёр, груша, тир; выучка растёт, без ран; патроны возвращают', { timeout: 120_000 }, () => {
    const sim = precinct(1096);
    const P = sim.ctx.precinct;
    run(sim, 20, () => P.pool(8).length >= 6);
    const crew = P.pool(8);
    expect(crew.length).toBeGreaterThanOrEqual(4);
    const officer = sim.ctx.security.units('officer')[0];
    crew.forEach((c, k) => { const p = P.at(17 + k * 1.6, 21); c.x = p.x; c.y = p.y; });
    Object.assign(officer, P.at(23, 26));
    const level = new Map(crew.map((c) => [c, fightSkill(c).level]));
    // Патроны пистолета: в магазине и в запасе.
    const rounds = (c: Character): number => {
      const held = c.weapon;
      sim.combat.equip(c, 'usp');
      const n = c.mag + sim.combat.reserveAmmo(c);
      sim.combat.equip(c, held);
      return n;
    };
    const ammo = new Map(crew.map((c) => [c, rounds(c)]));
    expect(P.startDrill(crew, officer)).toBe(true);
    expect(P.session?.crew.filter((t) => t.at === 'spar').length).toBeGreaterThanOrEqual(2);
    let sparred = false;
    run(sim, 130, () => {
      sparred ||= crew.some((c) => c.melee.attack?.style === 'fists' && c.melee.struckAt > 0);
      return !P.session;
    });
    expect(P.session).toBeNull();
    expect(sparred).toBe(true);
    expect(P.stats.shots).toBeGreaterThan(4);
    expect(P.stats.hits).toBeGreaterThan(0);
    expect(P.bags.some((b) => b.hitAt > 0)).toBe(true);
    const grown = crew.filter((c) => fightSkill(c).level > level.get(c)!);
    expect(grown.length).toBeGreaterThanOrEqual(crew.length / 2);
    for (const c of crew) {
      expect(c.health).toBe(c.maxHealth);
      expect(rounds(c)).toBeGreaterThanOrEqual(ammo.get(c)!);
      expect(brain(c).drill).toBeNull();
      expect(c.atRange).toBe(false);
    }
    // Потолок тренировки: дальше — только в драке.
    const c = crew[0];
    const base = fightSkill(c).base!;
    for (let k = 0; k < 400; k++) sim.combat.melee.train(c, 5, PRECINCT.drill.learn.top);
    expect(fightSkill(c).level).toBeLessThanOrEqual(base + PRECINCT.drill.learn.top + 1e-6);
  });

  test('брифинг: смена сидит за партами, офицер у доски, ориентировки узнали все; тревога его срывает', { timeout: 120_000 }, () => {
    const sim = precinct(1096);
    const P = sim.ctx.precinct;
    run(sim, 2);
    expect(P.startBriefing()).toBe(true);
    const crew = P.session!.crew.map((t) => t.c);
    crew.forEach((c, k) => { const p = P.at(37 + (k % 4) * 2, 19); c.x = p.x; c.y = p.y; });
    run(sim, 40, () => crew.filter((c) => c.seated === 'sit').length >= 3);
    expect(crew.filter((c) => c.seated === 'sit').length).toBeGreaterThanOrEqual(3);
    red(sim);
    run(sim, 2);
    expect(P.session).toBeNull();
    for (const c of crew) expect(brain(c).drill).toBeNull();
  });

  test('приём задержанных: у стойки — по одному, второй раз не оформляют', { timeout: 120_000 }, () => {
    const sim = precinct(1096);
    const P = sim.ctx.precinct;
    const cell = sim.law.cells.find((c) => !c.prison)!;
    expect(cell).toBeTruthy();
    const c = sim.entities.list.find((o) => o.faction === 'citizen' && o.alive && !o.isPlayer && o.gang < 0)!;
    expect(P.needsBooking(c)).toBe(true);
    expect(P.deskFree(c)).toBe(true);
    P.holdDesk(c);
    const other = sim.entities.list.find((o) => o !== c && o.faction === 'citizen')!;
    expect(P.deskFree(other)).toBe(false);
    P.book(c, null);
    expect(P.needsBooking(c)).toBe(false);
    expect(P.deskFree(other)).toBe(true);
    expect(P.stats.booked).toBe(1);
  });

  test('посетители: скамья → окно дежурного; место освобождается; при комендантском часе не принимают', { timeout: 90_000 }, () => {
    const sim = precinct(1096);
    const P = sim.ctx.precinct;
    const people = sim.entities.list.filter((o) => o.faction === 'citizen' && o.profession === 'citizen' && o.gang < 0 && o.law.phase === 'none' && !o.law.wanted).slice(0, 4);
    expect(people).toHaveLength(4);
    const visits = people.map((c) => {
      Object.assign(c, P.at(52, 37));
      (P as unknown as { nextVisit: number }).nextVisit = 0;
      return P.wantsVisit(c)!;
    });
    expect(visits.every(Boolean)).toBe(true);
    // Двое у окон, остальные на разных скамьях.
    expect(visits.map((v) => v.window).slice(0, 2).sort()).toEqual([0, 1]);
    expect(new Set(visits.slice(2).map((v) => v.bench)).size).toBe(2);
    expect(P.visitSpot(visits[2]).sit).toBe(true);
    P.visitStep(people[0], visits[0], true);
    expect(visits[0].stage).toBe('talk');
    P.endVisit(people[0]);
    P.visitStep(people[2], visits[2], true);
    expect(visits[2].window).toBe(0);
    sim.war.curfew = true;
    expect(P.open).toBe(false);
  });

  test('красный код: часовые и вахта остаются у здания — в уличные звенья их не забирают', { timeout: 90_000 }, () => {
    const sim = precinct(1096);
    const guard = sim.entities.list.filter((c) => c.role?.precinct);
    red(sim);
    run(sim, 12);
    for (const c of guard) if (c.alive) expect(brain(c).rally, c.role!.precinct).toBeNull();
  });

  test('игрок бьёт по груше — учится; груша качается', { timeout: 60_000 }, () => {
    const sim = precinct(1096, 10);
    const P = sim.ctx.precinct;
    const b = P.bags[0];
    const { p } = player(sim as never);
    Object.assign(p, { x: b.spot.x, y: b.spot.y });
    p.weapon = null;
    p.facing = b.spot.facing;
    const was = fightSkill(p).level;
    for (let k = 0; k < 40; k++) {
      sim.combat.melee.start(p, b.at.x, b.at.y);
      run(sim, 0.7);
      p.stamina = 100;
    }
    expect(b.hitAt).toBeGreaterThan(0);
    expect(fightSkill(p).level).toBeGreaterThan(was);
  });
});
