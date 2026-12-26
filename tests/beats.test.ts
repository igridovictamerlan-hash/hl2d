import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { spawnPopulation } from '../src/systems/Population';
import { Beats } from '../src/systems/Beats';
import { BEATS } from '../src/config/beats';
import { LAW } from '../src/config/law';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { CpBrain } from '../src/ai/brains/CpBrain';
import type { Character } from '../src/entities/Character';

type Sim = ReturnType<typeof makeSim>;

function run(sim: Sim, seconds: number): void {
  for (let t = 0; t < seconds * 60; t++) sim.step();
}

function city(): Sim {
  const sim = makeSim(12345, { beats: true });
  spawnPopulation(sim.ctx, 24);
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  sim.war.command.paused = true;
  run(sim, 1);
  return sim;
}

const walkers = (sim: Sim): Character[] => sim.entities.list.filter((c) => Beats.walker(c));

describe('патрули по участкам', () => {
  test('точки обхода и участки: по одному на каждый патруль', () => {
    const sim = city();
    const B = sim.ctx.beats!;
    expect(B.points.length).toBeGreaterThan(80);
    const w = walkers(sim);
    expect(w.length).toBeGreaterThanOrEqual(2);
    expect(B.beats.length).toBe(Math.max(w.length, BEATS.min));
    const own = new Set(w.map((c) => B.beatOfUnit(c)));
    expect(own.size).toBe(w.length);
    expect(own.has(-1)).toBe(false);
    // Участки не перекраиваются: выбыл патруль — его участок пуст, остальные — на своих.
    const gone = w[0];
    const keep = w.slice(1).map((c) => B.beatOfUnit(c));
    gone.alive = false;
    run(sim, BEATS.every + 1);
    expect(B.beatOfUnit(gone)).toBe(-1);
    expect(w.slice(1).map((c) => B.beatOfUnit(c))).toEqual(keep);
    // Каждая точка — в каком-то участке.
    expect(B.points.every((p) => p.beat >= 0 && p.beat < B.beats.length)).toBe(true);
  });

  test('патруль ходит по своему участку и обходит разные точки', { timeout: 120_000 }, () => {
    const sim = city();
    const B = sim.ctx.beats!;
    // Патруль, чей участок рядом (на старте все у Управы: дальним сперва идти до участка).
    const near = (c: Character) => Math.hypot(c.x - B.beats[B.beatOfUnit(c)].x, c.y - B.beats[B.beatOfUnit(c)].y);
    const u = walkers(sim).sort((p, q) => near(p) - near(q))[0];
    const bi = B.beatOfUnit(u);
    const a = B.next(u);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(B.points.find((p) => p.a === a)!.beat).toBe(bi);
    const before = new Map(B.points.filter((p) => p.beat === bi).map((p) => [p, p.visited]));
    run(sim, 120);
    const fresh = [...before].filter(([p, t]) => p.visited > t).length;
    expect(fresh).toBeGreaterThanOrEqual(3);
  });

  test('происшествие рядом с точкой — она «горячее»: патруль тянет туда', () => {
    const sim = city();
    const B = sim.ctx.beats!;
    const u = walkers(sim)[0];
    const p = B.points.find((q) => q.beat === B.beatOfUnit(u))!;
    const s0 = B.score(p, u);
    B.incident('murder', p.x + 40, p.y);
    B.incident('gunfire', p.x, p.y + 40);
    expect(B.score(p, u)).toBeGreaterThan(s0 * 1.5);
  });

  test('ночью чужак на участке (живёт на другом) проверяется чаще; свой — как обычно', () => {
    const sim = city();
    const B = sim.ctx.beats!;
    Object.defineProperty(sim.ctx.routine, 'night', { get: () => true });
    const u = walkers(sim)[0];
    const bi = B.beatOfUnit(u);
    const resident = sim.entities.list.find((c) => c.brain instanceof CitizenBrain && sim.ctx.housing?.of(c) && B.beatAt(sim.ctx.housing.of(c)!.at.x, sim.ctx.housing.of(c)!.at.y) !== bi)!;
    expect(resident).toBeTruthy();
    // Он — на чужом участке (у центра участка патруля).
    resident.x = B.beats[bi].x;
    resident.y = B.beats[bi].y;
    expect(B.checkMul(u, resident)).toBe(BEATS.stranger);
    const home = sim.ctx.housing!.of(resident)!;
    resident.x = home.at.x;
    resident.y = home.at.y;
    expect(B.checkMul(u, resident)).toBe(1);
  });

  test('развод: ориентировки — отстоявший строй узнаёт разыскиваемого дальше обычного', () => {
    const sim = city();
    const B = sim.ctx.beats!;
    const nav = sim.nav;
    const a = nav.walkable[2000];
    const cp = createCharacter(sim.entities, sim.ctx.rng, 'cp', nav.worldX(a), nav.worldY(a));
    cp.brain = new CpBrain(cp, sim.ctx);
    const w = createCharacter(sim.entities, sim.ctx.rng, 'citizen', cp.x + LAW.wanted.face[0] * 1.3, cp.y);
    sim.law.declare(w, 'flight');
    expect(B.recognizes(cp, w)).toBe(false);
    B.brief([cp], null);
    expect(B.briefed(cp)).toBe(true);
    const chance = BEATS.brief.chance;
    (BEATS.brief as { chance: number }).chance = 1;
    try {
      expect(B.recognizes(cp, w)).toBe(true);
    } finally {
      (BEATS.brief as { chance: number }).chance = chance;
    }
  });
});
