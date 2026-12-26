import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { poiWorld } from '../src/systems/Population';
import { spawnRole } from '../src/systems/Roster';
import { randomAnchorAround } from '../src/ai/destinations';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { CP_UNIT, cpUnit } from '../src/config/factions';
import { SCENE_WORK } from '../src/config/sceneWork';
import type { Character, SceneAct } from '../src/entities/Character';

/**
 * Работа на месте преступления (systems/SceneWork.ts): следователь и помощники осматривают тело и улики, постовой ходит
 * вдоль ленты и отводит прохожих, на прочёсывании юнит осматривает место, следователя не ставят постовым.
 */

type Sim = ReturnType<typeof makeSim>;
type P = { x: number; y: number };

function setup(seed = 12345): { sim: Sim; at: P } {
  const sim = makeSim(seed, { features: { sceneWork: true } });
  sim.war.command.paused = true;
  sim.war.reinforcements = false;
  sim.ctx.insurgency.paused = true;
  return { sim, at: near(sim, poiWorld(sim.ctx, 'plaza_center')!, 0, 4) };
}
function near(sim: Sim, p: P, r0: number, r1: number): P {
  const a = randomAnchorAround(p, sim.ctx, r0, r1, new Set());
  expect(a).toBeGreaterThanOrEqual(0);
  return { x: sim.nav.worldX(a), y: sim.nav.worldY(a) };
}
const cp = (sim: Sim, rank: number, p: P): Character => spawnRole(sim.ctx, { kind: 'patrol', faction: 'cp', profession: null, division: cpUnit(rank).group, rank, kit: cpUnit(rank).kit }, p)!;
const brain = (c: Character): CpBrain => c.brain as CpBrain;

/** Убить гражданина у точки: тело и гильзы с кровью рядом; его видит патрульный. */
function murder(sim: Sim, at: P) {
  const v = spawnRole(sim.ctx, { kind: 'citizen', faction: 'citizen', profession: null, division: null, rank: 0, kit: 'citizen' }, at)!;
  sim.combat.damage(v, 9999, null);
  sim.combat.addDecal(at.x + 34, at.y + 6, 'casing', 200, 0, 1);
  sim.combat.addDecal(at.x - 30, at.y - 10, 'blood', 200, 0, 1);
  return sim.combat.corpses[sim.combat.corpses.length - 1];
}

describe('работа на месте преступления', () => {
  test('следователь осматривает тело и улики, ставит таблички, записывает и докладывает; помощник снимает и пакует', { timeout: 120_000 }, () => {
    const { sim, at } = setup();
    const body = murder(sim, at);
    const inv = cp(sim, CP_UNIT.su1, near(sim, at, 3, 6));
    const help = cp(sim, CP_UNIT.su1, near(sim, at, 5, 9));
    const s = sim.war.scenes.open(body, 'civil')!;
    const work = sim.ctx.sceneWork;
    expect(work.cluesOf(s).length).toBeGreaterThanOrEqual(SCENE_WORK.clues.min);
    expect(work.cluesOf(s).some((q) => q.kind === 'casing')).toBe(true);
    expect(work.cluesOf(s).some((q) => q.kind === 'blood')).toBe(true);
    const acts = new Map<Character, Set<SceneAct>>([[inv, new Set()], [help, new Set()]]);
    let still = 0;
    let longest = 0;
    let scannedAt = -1;
    let t = 0;
    for (; t < 120 * 60 && s.investigatedAt < 0; t++) {
      sim.step();
      if (body.scanned && scannedAt < 0) scannedAt = t / 60;
      for (const [c, set] of acts) if (c.act && c.actUntil > sim.law.now) set.add(c.act);
      // Ведущий на месте не стоит без дела дольше пары секунд.
      still = inv.moveSpeed < 8 && !inv.act ? still + 1 : 0;
      longest = Math.max(longest, still);
    }
    expect(s.investigatedAt).toBeGreaterThan(0);
    expect(scannedAt).toBeLessThan(40);
    expect(longest / 60).toBeLessThan(3);
    const a = acts.get(inv)!.size >= acts.get(help)!.size ? [inv, help] : [help, inv];
    for (const k of ['inspect', 'chalk', 'mark', 'note', 'radio'] as const) expect(acts.get(a[0])!.has(k) || acts.get(a[1])!.has(k), k).toBe(true);
    // Помощник нашёлся и работал: снимал.
    expect(work.stats.assists).toBeGreaterThan(0);
    expect(acts.get(inv)!.has('photo') || acts.get(help)!.has('photo')).toBe(true);
    expect(work.stats.marked).toBeGreaterThanOrEqual(SCENE_WORK.clues.min);
    expect(work.stats.bagged).toBeGreaterThan(0);
    expect(work.chalks.length).toBe(1);
    // Номера табличек — по порядку, без повторов.
    const ns = work.cluesOf(s).map((q) => q.n).filter((n) => n > 0).sort((p, q) => p - q);
    expect(ns).toEqual(ns.map((_, i) => i + 1));
    // Оцепление сняли — оба вернулись к службе, руки свободны.
    sim.war.scenes.closeAll();
    for (let i = 0; i < 60; i++) sim.step();
    for (const c of [inv, help]) {
      expect(brain(c).scene).toBeNull();
      expect(c.actUntil > sim.law.now && c.act === 'bag').toBe(false);
    }
  });

  test('постовой ходит вдоль ленты, смотрит по сторонам и отводит прохожего', { timeout: 120_000 }, () => {
    const { sim, at } = setup(777);
    const body = murder(sim, at);
    cp(sim, CP_UNIT.su1, near(sim, at, 3, 6));
    const guard = cp(sim, CP_UNIT.pcu3, near(sim, at, 3, 6));
    const s = sim.war.scenes.open(body, 'civil')!;
    // Сперва ставит оцепление, потом охраняет.
    for (let i = 0; i < 100 * 60 && (brain(guard).scene !== s || brain(guard).crew); i++) sim.step();
    expect(sim.ctx.cordons.of(s)!.phase).toBe('up');
    expect(brain(guard).scene).toBe(s);
    expect(brain(guard).sceneRole).toBe('guard');
    const spots = new Set<string>();
    const faces: number[] = [];
    for (let i = 0; i < 40 * 60 && !s.closed; i++) {
      sim.step();
      if (guard.moveSpeed < 4 && i % 30 === 0) {
        spots.add(`${Math.round(guard.x / 24)}:${Math.round(guard.y / 24)}`);
        faces.push(guard.facing);
      }
    }
    expect(spots.size).toBeGreaterThan(1);
    expect(new Set(faces.map((f) => f.toFixed(1))).size).toBeGreaterThan(4);
  });

  test('открылось второе место, свободных следователей нет — едет помощник с первого', { timeout: 120_000 }, () => {
    const { sim, at } = setup();
    const s = sim.war.scenes.open(murder(sim, at), 'civil');
    expect(s).toBeTruthy();
    const two = [cp(sim, CP_UNIT.su1, near(sim, at, 2, 4)), cp(sim, CP_UNIT.su1, near(sim, at, 3, 6))];
    for (let i = 0; i < 20 * 60 && !s!.team.length; i++) sim.step();
    const helper = s!.team[0];
    expect(two).toContain(helper);
    const far = near(sim, at, 34, 44);
    const s2 = sim.war.scenes.open(murder(sim, far), 'civil')!;
    expect(s2).not.toBe(s);
    expect(s2.investigator).toBe(helper);
    expect(s!.team).not.toContain(helper);
    for (let i = 0; i < 60 * 60 && !s2.corpse.scanned; i++) sim.step();
    expect(s2.corpse.scanned).toBe(true);
  });

  test('следователь повёл задержанного — на место едет другой', { timeout: 120_000 }, () => {
    const { sim, at } = setup();
    const s = (() => {
      const body = murder(sim, at);
      const inv = cp(sim, CP_UNIT.su1, near(sim, at, 3, 6));
      const scene = sim.war.scenes.open(body, 'civil')!;
      expect(scene.investigator).toBe(inv);
      return scene;
    })();
    const first = s.investigator!;
    const cit = spawnRole(sim.ctx, { kind: 'citizen', faction: 'citizen', profession: null, division: null, rank: 0, kit: 'citizen' }, { x: first.x + 20, y: first.y })!;
    sim.law.arrest(first, cit, 'resisting');
    brain(first).target = cit;
    brain(first).fsm.change('escort');
    const second = cp(sim, CP_UNIT.su1, near(sim, at, 6, 12));
    for (let i = 0; i < 2 * 60; i++) sim.step();
    expect(brain(first).fsm.current).toBe('escort');
    expect(brain(first).scene).toBeNull();
    expect(s.investigator).toBe(second);
  });

  test('прохожего останавливают и спрашивают, потом он идёт дальше', { timeout: 120_000 }, () => {
    const { sim, at } = setup();
    const body = murder(sim, at);
    const inv = cp(sim, CP_UNIT.su1, near(sim, at, 2, 4));
    const cit = spawnRole(sim.ctx, { kind: 'citizen', faction: 'citizen', profession: null, division: null, rank: 0, kit: 'citizen' }, near(sim, at, 5, 7))!;
    const s = sim.war.scenes.open(body, 'civil')!;
    const work = sim.ctx.sceneWork;
    let answered = false;
    // Прохожий всё время рядом: уходит — возвращаем.
    for (let i = 0; i < 110 * 60 && !answered && !s.closed; i++) {
      sim.step();
      if (!work.stats.asked && Math.hypot(cit.x - at.x, cit.y - at.y) > 150) {
        const p = near(sim, at, 5, 7);
        cit.x = cit.prevX = p.x;
        cit.y = cit.prevY = p.y;
        (cit.brain as CitizenBrain).fsm.change('idle');
      }
      answered = !!cit.speech && (SCENE_WORK.lines.answer as readonly string[]).includes(cit.speech.text);
    }
    expect(work.stats.asked).toBeGreaterThan(0);
    expect(answered).toBe(true);
    expect(Math.hypot(cit.x - inv.x, cit.y - inv.y)).toBeLessThan(70);
  });

  test('следователя не ставят постовым на выход из квартала, патрульного — ставят', () => {
    const { sim, at } = setup();
    const lead = cp(sim, CP_UNIT.pcu3, at);
    const inv = cp(sim, CP_UNIT.su1, near(sim, at, 1, 3));
    const pat = cp(sim, CP_UNIT.pcu3, near(sim, at, 1, 3));
    for (const c of [inv, pat]) {
      // Роль в отряде мозг получает при создании и сам не меняет — тест ставит её в обход.
      Object.assign(brain(c), { lead: false, duty: 'squad' });
    }
    void lead;
    const can = (c: Character): boolean => {
      brain(c).fsm.change('patrol');
      return brain(c).canExitPost();
    };
    expect(can(pat)).toBe(true);
    expect(can(inv)).toBe(false);
    sim.ctx.sceneWork.enabled = false;
    expect(can(inv)).toBe(true);
  });

  test('пост на выходе из квартала живёт: юнит меняет место и взгляд, а не стоит столбом', { timeout: 120_000 }, () => {
    const { sim, at } = setup();
    const c = cp(sim, CP_UNIT.pcu3, at);
    brain(c).assignExitPost(at, 0);
    const spots = new Set<string>();
    const faces = new Set<string>();
    for (let i = 0; i < 90 * 60; i++) {
      sim.step();
      if (i % 30 === 0 && c.moveSpeed < 4) {
        spots.add(`${Math.round(c.x / 16)}:${Math.round(c.y / 16)}`);
        faces.add(c.facing.toFixed(1));
      }
    }
    expect(brain(c).rally).toBe(at);
    expect(spots.size).toBeGreaterThan(1);
    expect(faces.size).toBeGreaterThan(4);
    // Далеко от поста не уходит.
    expect(Math.hypot(c.x - at.x, c.y - at.y)).toBeLessThan(160);
  });

  test.each([['днём', 12, false], ['ночью', 1, true]])('осмотр точки %s: один взгляд — одно дело, следующая точка — другое; фонарик — только в темноте', (_, hour, torch) => {
    const { sim, at } = setup();
    for (let k = 0; k < 2000 && Math.abs(sim.ctx.routine.hour() - hour) > 0.5; k++) sim.ctx.time += 1;
    expect(Math.abs(sim.ctx.routine.hour() - hour)).toBeLessThan(0.6);
    const c = cp(sim, CP_UNIT.pcu3, at);
    const seen = new Set<string>();
    for (let k = 0; k < 30; k++) {
      for (let i = 0; i < 20; i++) {
        sim.step();
        sim.ctx.sceneWork.glance(c, 1 / 60);
      }
      seen.add(c.actUntil > sim.law.now ? c.act : 'взгляд');
      for (let i = 0; i < 50; i++) sim.step();
    }
    expect(seen.has('inspect')).toBe(true);
    expect(seen.has('torch')).toBe(torch);
    expect(seen.has('взгляд')).toBe(true);
  });
});
