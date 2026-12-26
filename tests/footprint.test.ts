import { describe, expect, test } from 'vitest';
import { GameMap } from '../src/world/GameMap';
import { T } from '../src/world/tiles';
import { resolveBodyVsTiles } from '../src/world/collision';
import { EntityManager } from '../src/entities/EntityManager';
import { createCharacter } from '../src/entities/factory';
import { stepPhysics } from '../src/entities/physics';
import { CHARACTER } from '../src/config/entities';
import { Rng } from '../src/core/rng';
import { makeSim } from './simHarness';
import { poiWorld } from '../src/systems/Population';

const TS = 16;
/** Переулок в 2 тайла (32 px): стены сверху и снизу, пол в строках 4–5, длина 24 тайла. */
function alley(): GameMap {
  const w = 24;
  const h = 10;
  const tiles = new Uint8Array(w * h).fill(T.WALL);
  for (let x = 0; x < w; x++) for (const y of [4, 5]) tiles[y * w + x] = T.FLOOR;
  return new GameMap(w, h, TS, tiles, new Uint8Array(w * h), [{ id: 0, kind: 'residential', name: 'Тест', char: 'a' }], [], 1, 'test');
}

describe('тело по рисунку (footprint)', () => {
  test('у стен: снизу отступ как прежде, сверху — голова на фасаде, с боков — плечо', () => {
    const map = alley();
    const F = CHARACTER.footprint;
    const body = (x: number, y: number) => ({ x, y, bodyRadius: F.radius, wallDy: F.wallDy });
    // Стена снизу (строка 6 начинается с y = 96): центр не ближе 12 px — подошвы не заезжают на крышу.
    const s = body(100, 95);
    resolveBodyVsTiles(map, s);
    expect(96 - s.y).toBeCloseTo(F.radius + F.wallDy, 5);
    expect(96 - s.y).toBeCloseTo(CHARACTER.radius, 5);
    // Стена сверху (до y = 64): центр в 3 px — голова заходит на фасад позади.
    const n = body(100, 64);
    resolveBodyVsTiles(map, n);
    expect(n.y - 64).toBeCloseTo(F.radius - F.wallDy, 5);
    // Без тела по рисунку — круг 12 со всех сторон.
    const old = { x: 100, y: 64, bodyRadius: CHARACTER.radius, wallDy: 0 };
    resolveBodyVsTiles(map, old);
    expect(old.y - 64).toBeCloseTo(CHARACTER.radius, 5);
  });

  /** Двое идут навстречу по переулку (только физика, без обхода): разошлись ли за 4 с. */
  function meet(footprint: boolean) {
    const map = alley();
    const entities = new EntityManager();
    entities.body = footprint ? CHARACTER.footprint : null;
    const rng = new Rng(7);
    const a = createCharacter(entities, rng, 'citizen', 3 * TS, 78);
    const b = createCharacter(entities, rng, 'citizen', 21 * TS, 82);
    for (const c of [a, b]) c.brain = null;
    for (let t = 0; t < 4 * 60; t++) {
      a.wantX = 60;
      b.wantX = -60;
      a.wantY = b.wantY = 0;
      stepPhysics(entities, map, 1 / 60);
    }
    return { a, b };
  }

  test('в переулке в 2 тайла двое расходятся; с кругом 24 px — упираются', () => {
    const on = meet(true);
    expect(on.a.bodyRadius).toBe(CHARACTER.footprint.radius);
    expect(on.a.radius).toBe(CHARACTER.radius);
    expect(on.a.x).toBeGreaterThan(on.b.x + 60);
    const off = meet(false);
    expect(off.a.bodyRadius).toBe(CHARACTER.radius);
    expect(off.a.x).toBeLessThan(off.b.x);
  });

  test('часть мира: в мире вкл. — тело уже, размер фигуры (обзор, ближний бой) прежний', () => {
    const spawn = (footprint: boolean) => {
      const sim = makeSim(12345, { features: { footprint } });
      const p = poiWorld(sim.ctx, 'plaza_center')!;
      return createCharacter(sim.entities, sim.ctx.rng, 'citizen', p.x, p.y);
    };
    const c = spawn(true);
    expect(c.bodyRadius).toBe(CHARACTER.footprint.radius);
    expect(c.wallDy).toBe(CHARACTER.footprint.wallDy);
    expect(c.radius).toBe(CHARACTER.radius);
    const d = spawn(false);
    expect(d.bodyRadius).toBe(CHARACTER.radius);
    expect(d.wallDy).toBe(0);
  });
});
