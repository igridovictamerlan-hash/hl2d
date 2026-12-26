import { beforeAll, describe, expect, it } from 'vitest';
import { town } from './streetTown';
import { Critters, type CritterWorld } from '../src/world/Critters';
import { CRITTERS } from '../src/config/critters';
import { openAir } from '../src/systems/streetSpots';

describe('живность улиц', () => {
  let w: ReturnType<typeof town>;
  let env: CritterWorld;
  beforeAll(() => {
    w = town(13);
    env = { map: w.map, entities: w.entities, player: w.p, scenes: w.S, shots: [], hour: 13, now: 100 };
  }, 60_000);
  const live = (C: Critters, sec: number): void => {
    for (let t = 0; t < sec; t += 1 / 30) {
      env = { ...env, now: env.now + 1 / 30 };
      C.update(1 / 30, w.eye, env);
    }
  };

  it('днём — голуби, коты и псы рядом с кадром, на улице, а не в домах; крыс нет', () => {
    const C = new Critters();
    live(C, 20);
    const kinds = new Set(C.list.map((c) => c.kind));
    expect(kinds.has('pigeon')).toBe(true);
    expect(kinds.has('rat')).toBe(false);
    expect(C.list.length).toBeLessThan(40);
    for (const c of C.list) {
      if (c.z === 0) expect(openAir(w.map, c.x, c.y), `${c.kind} ${c.act}`).toBe(true);
      expect(Math.abs(c.x - w.eye.x)).toBeLessThan(w.eye.hw + CRITTERS.drop + 20);
    }
  });

  it('ночью голубей нет, выходят крысы', () => {
    const C = new Critters();
    env = { ...env, hour: 23.5 };
    live(C, 20);
    expect(C.list.some((c) => c.kind === 'pigeon')).toBe(false);
    expect(C.list.some((c) => c.kind === 'rat')).toBe(true);
    env = { ...env, hour: 13 };
  });

  it('выстрел рядом — стая срывается и улетает, со звуком крыльев', () => {
    const C = new Critters();
    live(C, 6);
    const at = C.list.find((c) => c.kind === 'pigeon' && c.act !== 'land')!;
    expect(at).toBeTruthy();
    const flock = C.list.filter((c) => c.kind === 'pigeon' && c.flock === at.flock);
    env = { ...env, shots: [{ x: at.x + 30, y: at.y, t: env.now, noise: 900 }] };
    const n = w.S.sounds.length;
    live(C, 1.2);
    expect(flock.every((c) => c.act === 'fly' || !C.list.includes(c))).toBe(true);
    expect(w.S.sounds.slice(n).some((s) => s.name === 'flap')).toBe(true);
    live(C, 6);
    for (const c of flock) expect(C.list).not.toContain(c);
  });

  it('под землёй живности нет', () => {
    const C = new Critters();
    live(C, 2);
    const map = Object.create(w.map, { levelAt: { value: () => 'sewer' } }) as typeof w.map;
    C.update(1 / 30, w.eye, { ...env, map });
    expect(C.list.length).toBe(0);
  });
});
