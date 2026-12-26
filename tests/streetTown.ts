import { makeGameSim } from './simHarness';
import { spawnPopulation } from '../src/systems/Population';
import { Character } from '../src/entities/Character';
import type { Eye } from '../src/systems/StreetScenes';

const DT = 1 / 20;
type Sim = ReturnType<typeof makeGameSim>;

/** Для тестов живых улиц: город с людьми, игрок (гражданский, стоит) и его экран. */
export function town(hour: number, at?: (s: Sim) => { x: number; y: number }) {
  const sim = makeGameSim(12345);
  const { ctx, entities, world } = sim;
  ctx.time += ((hour - ctx.routine.hour() + 24) % 24) * 45;
  spawnPopulation(ctx, 150, 1);
  const p0 = at?.(sim) ?? sim.ctx.scenes.spots.find((s) => s.kind === 'wall' && s.depth >= 9)!;
  const p = new Character({ id: 999999, faction: 'citizen', name: 'Иван Игрок', cid: '1', x: p0.x, y: p0.y, isPlayer: true });
  entities.add(p);
  ctx.player = p;
  const eye: Eye = { x: p.x, y: p.y, hw: 267, hh: 138, all: false };
  const run = (sec: number, each?: () => void): void => {
    for (let t = 0; t < sec; t += DT) {
      p.health = p.maxHealth;
      p.law.phase = 'none';
      [eye.x, eye.y] = [p.x, p.y];
      world.step(DT, p);
      each?.();
    }
  };
  return { ...sim, S: ctx.scenes, p, eye, run };
}
