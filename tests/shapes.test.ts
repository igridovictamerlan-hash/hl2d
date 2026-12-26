import { describe, expect, test } from 'vitest';
import { widenFields, ShapeWarmer } from '../src/core/shapes';
import { makeSim } from './simHarness';
import { spawnPopulation } from '../src/systems/Population';

/** Состояние мира для сравнения: все люди (место, скорость, здоровье, жизнь) и ГПСЧ. */
function snapshot(sim: ReturnType<typeof makeSim>): string {
  const rows = sim.entities.list.map((c) => `${c.id}:${c.x}:${c.y}:${c.vx}:${c.vy}:${c.health}:${c.alive}`);
  return rows.join('|') + '#' + (sim.ctx.rng as unknown as { state: number }).state;
}

describe('прогрев форм объектов (core/shapes.ts)', () => {
  test('widenFields: значения те же; номера, сеттеры и поля только для чтения не тронуты', () => {
    let sets = 0;
    class Thing {
      id = 7;
      pid = 7;
      timer = 0;
      count = 3;
      neg = -1;
      frac = 1.5;
      name = 'a';
      flag = true;
      nothing: number | null = null;
    }
    const t = new Thing();
    Object.defineProperty(t, 'fixed', { value: 4, writable: false, enumerable: true });
    Object.defineProperty(t, 'acc', { get: () => 5, set: () => sets++, enumerable: true });
    const before = JSON.stringify(t);
    widenFields(t);
    expect(JSON.stringify(t)).toBe(before);
    expect(sets).toBe(0);
    expect((t as unknown as { fixed: number }).fixed).toBe(4);
    widenFields(null);
    widenFields(5);
  });

  test('мир с прогревом форм идёт так же, как без него (бит в бит)', () => {
    const run = () => {
      const sim = makeSim(4242);
      spawnPopulation(sim.ctx, 30);
      for (let i = 0; i < 400; i++) sim.step(1 / 60);
      return snapshot(sim);
    };
    const warmed = run();
    const tick = ShapeWarmer.prototype.tick;
    ShapeWarmer.prototype.tick = () => {};
    try {
      expect(run()).toBe(warmed);
    } finally {
      ShapeWarmer.prototype.tick = tick;
    }
  });
});
