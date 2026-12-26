import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { spawnPopulation } from '../src/systems/Population';
import { LIGHTING } from '../src/config/lighting';
import { DAY_PLAN } from '../src/config/dayPlan';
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

/** Часы города на hour (0..24). */
function setHour(sim: Sim, hour: number): void {
  const f = (((hour / 24 - LIGHTING.start) % 1) + 1) % 1;
  sim.ctx.time = f * LIGHTING.dayLength;
}

function city(): Sim {
  // Остальные системы ВС и банд — выключены: проверки и перестрелки не сбивают сценарий.
  const sim = makeSim(12346, { dayPlan: true, protests: false, command: false, beats: false, suspicion: false, informants: false, gangAid: false, underworld: false, surveillance: false, casework: false });
  sim.ctx.routine.enabled = true;
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  sim.war.command.paused = true;
  spawnPopulation(sim.ctx, 40);
  setHour(sim, 14);
  run(sim, 1);
  return sim;
}

const brain = (c: Character) => c.brain as CitizenBrain;
/** Сыт, свободен — решит сразу. */
function ready(c: Character): void {
  c.hunger = 100;
  const b = brain(c);
  b.fsm.change('idle');
  b.idleLeft = 0.01;
}

function place(sim: Sim, c: Character, x: number, y: number): void {
  const a = sim.nav.nearestWalkable(x, y, 8);
  c.x = sim.nav.worldX(a);
  c.y = sim.nav.worldY(a);
  sim.entities.rebuildHash();
}

describe('план дня горожанина', () => {
  test('любимое место: в свой час идёт туда, садится; свои завсегдатаи — беседа', { timeout: 120_000 }, () => {
    const sim = city();
    const dp = sim.ctx.dayPlan!;
    const live = sim.entities.list.filter((c) => dp.lives(c));
    expect(live.length).toBeGreaterThan(10);
    // У кого любимое место — кафе или скамейка (там садятся).
    const two = live.filter((c) => {
      const h = dp.hauntOf(c);
      return h && h.kind !== 'barrel';
    });
    expect(two.length).toBeGreaterThanOrEqual(1);
    const a = two[0];
    const h = dp.hauntOf(a)!;
    expect(Math.hypot(h.x - sim.ctx.housing!.of(a)!.at.x, h.y - sim.ctx.housing!.of(a)!.at.y)).toBeLessThan(DAY_PLAN.haunt.reach);
    // Второй завсегдатай того же места.
    const b = live.find((c) => c !== a && !two.slice(1).includes(c) && c.faction === a.faction) ?? live.find((c) => c !== a)!;
    (dp as unknown as { habit: Map<number, unknown> }).habit.set(b.pid, { ...h });
    for (const c of [a, b]) {
      dp.add(c, 'haunt', sim.ctx.routine.hour() + 0.1);
      place(sim, c, h.x, h.y);
      ready(c);
    }
    run(sim, 80, () => brain(a).fsm.current === 'haunt' && brain(a).stayUntil > 0 && brain(b).fsm.current === 'haunt' && brain(b).stayUntil > 0);
    expect(brain(a).fsm.current).toBe('haunt');
    expect(a.seated).toBe(brain(a).hauntSpot!.sit ? 'sit' : '');
    expect(dp.stats.hauntSat).toBeGreaterThanOrEqual(2);
    expect(dp.mates(a, brain(a).hauntSpot!)).toContain(b);
    // Посидели — ушли, место свободно.
    brain(a).stayUntil = sim.ctx.law.now;
    brain(b).stayUntil = sim.ctx.law.now;
    run(sim, 12, () => brain(a).fsm.current !== 'haunt' && brain(b).fsm.current !== 'haunt');
    expect(brain(a).fsm.current).not.toBe('haunt');
    expect(a.seated).toBe('');
  });

  test('в гости к условленному часу: хозяин ждёт дома, гость пришёл — беседа', { timeout: 120_000 }, () => {
    const sim = city();
    const dp = sim.ctx.dayPlan!;
    const H = sim.ctx.housing!;
    const live = sim.entities.list.filter((c) => dp.lives(c) && c.faction === 'citizen');
    const host = live[0];
    const guest = live.find((c) => c.home !== host.home && Math.hypot(H.of(c)!.at.x - H.of(host)!.at.x, H.of(c)!.at.y - H.of(host)!.at.y) < 2500)!;
    expect(guest).toBeTruthy();
    // Час визита — вот-вот (как в тесте ниже): за полчаса до него гость успевает взять подработку и уйти в другую сторону.
    dp.add(guest, 'visit', sim.ctx.routine.hour() + 0.1, host);
    expect(dp.today(host).some((s) => s.kind === 'host' && s.other === guest)).toBe(true);
    // Хозяин — рядом с домом, гость — недалеко.
    const hd = H.of(host)!.at;
    place(sim, host, hd.x + 40, hd.y);
    place(sim, guest, hd.x + 260, hd.y + 120);
    ready(host);
    ready(guest);
    run(sim, 3);
    expect(brain(host).fsm.current).toBe('home');
    expect(brain(host).hostUntil).toBeGreaterThan(sim.ctx.law.now);
    run(sim, 60, () => dp.stats.met > 0);
    expect(dp.stats.met).toBe(1);
    expect(brain(guest).partner === host || brain(host).partner === guest || brain(guest).fsm.current === 'chat').toBe(true);
  });

  test('хозяина нет дома — «а договаривались»', { timeout: 120_000 }, () => {
    const sim = city();
    const dp = sim.ctx.dayPlan!;
    const H = sim.ctx.housing!;
    const live = sim.entities.list.filter((c) => dp.lives(c) && c.faction === 'citizen');
    const host = live[1];
    const guest = live.find((c) => c.home !== host.home && Math.hypot(H.of(c)!.at.x - H.of(host)!.at.x, H.of(c)!.at.y - H.of(host)!.at.y) < 2500)!;
    // Час визита — уже подошёл: иначе гость до него успевает взять подработку и уйти в другую сторону (на части миров).
    dp.add(guest, 'visit', sim.ctx.routine.hour() + 0.1, host);
    // Хозяин застрял далеко (мозг стоит).
    const hd = H.of(host)!.at;
    place(sim, host, hd.x + 1800, hd.y);
    (host.brain as unknown as { update(): void }).update = () => {};
    place(sim, guest, hd.x + 200, hd.y + 80);
    ready(guest);
    run(sim, 70, () => dp.stats.stoodUp > 0);
    expect(dp.stats.stoodUp).toBe(1);
    expect(dp.stats.met).toBe(0);
  });

  test('безработный утром идёт в штаб ТС: место есть — устраивается, нет — к доске объявлений', { timeout: 120_000 }, () => {
    const sim = city();
    const dp = sim.ctx.dayPlan!;
    setHour(sim, 9);
    const c = sim.entities.list.find((o) => dp.lives(o) && o.faction === 'citizen' && o.profession === 'citizen' && o.loyalty < 40)!;
    expect(c).toBeTruthy();
    dp.add(c, 'job', 9.1);
    ready(c);
    const go = dp.stats.jobGo;
    run(sim, 2);
    expect(dp.stats.jobGo).toBeGreaterThan(go);
    expect(dp.today(c).find((s) => s.kind === 'job')!.done).toBe(true);
    // Место есть — в очередь к стойке найма (работа «apply»), нет — к доске объявлений.
    const st = brain(c).fsm.current;
    expect(st === 'notice' || (st === 'work' && brain(c).job?.kind === 'apply')).toBe(true);
  });

  test('план на сутки: дела в своё время, не во сне и не на смене; раз в сутки', () => {
    const sim = city();
    const dp = sim.ctx.dayPlan!;
    const live = sim.entities.list.filter((c) => dp.lives(c));
    let slots = 0;
    for (const c of live) {
      const plan = dp.today(c);
      slots += plan.length;
      for (const s of plan) {
        const h = (s.at + DAY_PLAN.dayStart) % 24;
        // Час дела — не время сна жителя.
        const R = sim.ctx.routine;
        const saved = sim.ctx.time;
        setHour(sim, h + 0.05);
        if (s.kind !== 'host') expect(R.asleepTime(c)).toBe(false);
        sim.ctx.time = saved;
      }
    }
    expect(slots).toBeGreaterThan(live.length * 0.25);
    // Повторный запрос в те же сутки — тот же план.
    expect(dp.today(live[0])).toBe(dp.today(live[0]));
  });
});
