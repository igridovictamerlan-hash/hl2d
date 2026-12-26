import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { equipKit, poiWorld } from '../src/systems/Population';
import { CHARACTER } from '../src/config/entities';
import { T } from '../src/world/tiles';
import { Gunner } from '../src/ai/Gunner';
import { Mover } from '../src/ai/Mover';
import { exposedTo } from '../src/ai/Tactics';
import type { Brain } from '../src/ai/Brain';
import type { AiContext } from '../src/ai/AiContext';
import type { Character } from '../src/entities/Character';

/** Только стрелок: видит — целится и стреляет, тревога — смотрит туда. */
class EyeBrain implements Brain {
  readonly mover = new Mover(CHARACTER.walkSpeed);
  readonly gunner: Gunner;
  readonly stateName = 'опыт';
  constructor(ctx: AiContext) {
    this.gunner = new Gunner(ctx.rng);
  }
  update(self: Character, ctx: AiContext, dt: number): void {
    this.gunner.update(self, ctx, dt);
    this.mover.stop();
    this.mover.update(self, ctx, dt);
    this.gunner.look(self, ctx, dt);
  }
}

/** Площадь; ИИ в бою вкл. или выкл.; война и подполье на паузе. */
function setup(aiCombat: boolean) {
  const sim = makeSim(12345, { features: { weight: true, tempo: true, impact: true, teamwork: true, aiCombat } });
  sim.war.command.paused = true;
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  const p = poiWorld(sim.ctx, 'plaza_center')!;
  const put = (faction: 'cp' | 'rebel', dx: number, dy: number, kit: string, eye = true): Character => {
    const a = sim.nav.nearestWalkable(p.x + dx, p.y + dy, 4);
    const c = createCharacter(sim.entities, sim.ctx.rng, faction, sim.nav.worldX(a), sim.nav.worldY(a));
    equipKit(c, kit, sim.ctx);
    c.brain = eye ? new EyeBrain(sim.ctx) : null;
    if (faction === 'rebel') c.hostile = true;
    sim.entities.rebuildHash();
    return c;
  };
  return { sim, p, put };
}

const gunner = (c: Character) => (c.brain as EyeBrain).gunner;
function runUntil(sim: ReturnType<typeof makeSim>, seconds: number, until: () => boolean): boolean {
  for (let i = 0; i < seconds * 60; i++) {
    sim.step();
    if (until()) return true;
  }
  return false;
}

describe('ИИ в бою', () => {
  test('пули свистят рядом, стрелок за спиной — поворачивается к нему и берёт на прицел; без ИИ в бою — нет', () => {
    for (const aiCombat of [true, false]) {
      const { sim, put } = setup(aiCombat);
      const c = put('cp', 0, 0, 'cp');
      const e = put('rebel', 200, 0, 'rebel', false);
      e.maxHealth = e.health = 1e5;
      c.facing = Math.PI;
      sim.step();
      expect(gunner(c).target).toBeNull();
      sim.combat.press(c, 0.2, e);
      const got = runUntil(sim, 2, () => gunner(c).target === e);
      expect(got).toBe(aiCombat);
    }
  });

  test('«Контакт!»: заметил первым — свой рядом, смотревший в другую сторону, тоже берёт врага', () => {
    for (const aiCombat of [true, false]) {
      const { sim, put } = setup(aiCombat);
      const a = put('cp', 0, 0, 'cp');
      const b = put('cp', 0, 40, 'cp');
      const e = put('rebel', 220, 20, 'rebel', false);
      e.maxHealth = e.health = 1e5;
      a.facing = 0;
      b.facing = Math.PI;
      // Первый видит, но не стреляет (выстрел своего и сам по себе разворачивает — смотрим только на «Контакт!»).
      gunner(a).holdFire = true;
      expect(runUntil(sim, 1, () => gunner(a).target === e)).toBe(true);
      const got = runUntil(sim, 2, () => gunner(b).target === e);
      expect(got).toBe(aiCombat);
    }
  });

  test('свой стоит за целью на линии огня — не стреляет (промах попал бы в него); без ИИ в бою — стреляет', () => {
    for (const aiCombat of [true, false]) {
      const { sim, put } = setup(aiCombat);
      const a = put('cp', 0, 0, 'cp');
      const e = put('rebel', 150, 0, 'rebel', false);
      const f = put('cp', 230, 0, 'cp', false);
      e.maxHealth = e.health = 1e5;
      f.maxHealth = f.health = 1e5;
      a.facing = 0;
      // Цель и свой на одной линии (nearestWalkable мог сдвинуть).
      e.y = e.prevY = a.y;
      f.y = f.prevY = a.y;
      f.x = f.prevX = e.x + 80;
      sim.entities.rebuildHash();
      const shots = sim.combat.shotsFired;
      runUntil(sim, 3, () => false);
      expect(gunner(a).target).toBe(e);
      if (aiCombat) expect(sim.combat.shotsFired).toBe(shots);
      else expect(sim.combat.shotsFired).toBeGreaterThan(shots);
    }
  });

  test('место укрытия видят другие враги — exposedTo: стена между — не видят, открыто — видят', () => {
    const { sim, p } = setup(true);
    const ts = sim.map.tileSize;
    const tx = Math.floor(p.x / ts);
    const ty = Math.floor(p.y / ts);
    const x = (tx + 0.5) * ts;
    const y = (ty + 0.5) * ts;
    const foe = { x: x + 5 * ts, y };
    expect(exposedTo(sim.ctx, x, y, [foe])).toBe(1);
    for (let dy = -2; dy <= 2; dy++) sim.map.tiles[(ty + dy) * sim.map.width + tx + 2] = T.WALL;
    expect(exposedTo(sim.ctx, x, y, [foe])).toBe(0);
    expect(exposedTo(sim.ctx, x, y, [foe, { x: x - 5 * ts, y }])).toBe(1);
  });
});
