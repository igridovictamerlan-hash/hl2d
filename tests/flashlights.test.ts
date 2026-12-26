import { describe, expect, test } from 'vitest';
import { GameMap } from '../src/world/GameMap';
import { T } from '../src/world/tiles';
import { Character } from '../src/entities/Character';
import { Flashlights, carriesFlashlight } from '../src/entities/flashlights';
import { castFan, coneAt, inBeam } from '../src/world/torchBeam';
import { FLASHLIGHT } from '../src/config/flashlight';
import type { FactionId } from '../src/config/factions';
import type { View } from '../src/core/Camera';

const TS = 16;
const N = 40;
/** Двор 40×40 под открытым небом: стена по краю, paint — свои клетки. */
function yard(paint: Record<string, number> = {}): GameMap {
  const tiles = new Uint8Array(N * N).fill(T.STREET);
  for (let i = 0; i < N; i++) for (const k of [i, (N - 1) * N + i, i * N, i * N + N - 1]) tiles[k] = T.WALL;
  for (const [k, t] of Object.entries(paint)) {
    const [x, y] = k.split(',').map(Number);
    tiles[y * N + x] = t;
  }
  return new GameMap(N, N, TS, tiles, new Uint8Array(N * N), [], [], 1, 'двор');
}
const man = (id: number, faction: FactionId = 'cp', x = 20 * TS, y = 20 * TS, extra: object = {}): Character => {
  const c = new Character({ id, faction, name: '', cid: '', x, y, ...extra });
  c.visible = true;
  c.facing = 0;
  c.view = 0;
  return c;
};
const view = { left: 0, top: 0, width: N * TS, height: N * TS, scale: 1 } as unknown as View;
/** Кадры по 60 в секунду от from до to при темноте dark; сколько лучей в последнем. */
function run(f: Flashlights, list: Character[], from: number, to: number, dark: number, sewer = false) {
  let out = f.collect(view, [], null);
  for (let t = from; t <= to + 1e-9; t += 1 / 60) {
    f.frame(t, dark, sewer);
    for (const c of list) f.update(c);
    out = f.collect(view, [], null);
  }
  return out;
}
const lights = (map = yard()): Flashlights => {
  const f = new Flashlights();
  f.map = map;
  return f;
};
const NIGHT = 0.55;

describe('кто светит', () => {
  test('ночью почти все ВС — с фонариком, днём — никто', () => {
    const cps = Array.from({ length: 60 }, (_, i) => man(i + 1, 'cp', 100 + (i % 10) * 40, 100 + Math.floor(i / 10) * 60));
    const count = (dark: number): number => {
      const f = lights();
      f.frame(10, dark, false);
      for (const c of cps) f.update(c);
      return cps.filter((c) => f.at(c) > 0).length;
    };
    expect(count(0.1)).toBe(0);
    expect(count(NIGHT)).toBeGreaterThan(45);
    // На закате загораются вразнобой: часть уже светит, часть ещё нет.
    const dusk = count((FLASHLIGHT.dark.from[0] + FLASHLIGHT.dark.from[1]) / 2);
    expect(dusk).toBeGreaterThan(5);
    expect(dusk).toBeLessThan(45);
  });

  test('жители — меньшая часть и только на ходу; воры, подполье и Легион — нет', () => {
    const share = (faction: FactionId, extra: object = {}): number => Array.from({ length: 400 }, (_, i) => man(i + 1, faction, 100, 100, extra)).filter(carriesFlashlight).length / 400;
    expect(share('cp')).toBe(1);
    expect(share('citizen')).toBeGreaterThan(0.18);
    expect(share('citizen')).toBeLessThan(0.38);
    expect(share('rebel')).toBe(0);
    expect(share('ota')).toBe(0);
    const thief = man(1, 'citizen');
    for (let id = 1; id < 60; id++) {
      const c = man(id, 'citizen');
      c.profession = 'thief';
      expect(carriesFlashlight(c)).toBe(false);
    }
    expect(thief.alive).toBe(true);
    const walker = Array.from({ length: 200 }, (_, i) => man(i + 1, 'citizen')).filter(carriesFlashlight);
    const f = lights();
    for (const c of walker) c.moveSpeed = 60;
    run(f, walker, 0, 0.5, NIGHT);
    const lit = walker.filter((c) => f.at(c) > 0);
    expect(lit.length).toBeGreaterThan(walker.length / 2);
    // Остановились — погасили.
    for (const c of walker) c.moveSpeed = 0;
    run(f, walker, 0.5, 0.5 + FLASHLIGHT.stop + 1.5, NIGHT);
    expect(walker.filter((c) => f.at(c) > 0).length).toBe(0);
  });

  test('под уличным фонарём житель гасит; в доме ВС не светят, на обыске — светят', () => {
    const f = lights();
    const c = Array.from({ length: 80 }, (_, i) => man(i + 1, 'citizen')).find((q) => {
      q.moveSpeed = 60;
      const g = lights();
      g.frame(5, NIGHT, false);
      g.update(q);
      return g.at(q) > 0;
    })!;
    f.lamps = [{ x: c.x + 20, y: c.y }];
    f.frame(5, NIGHT, false);
    f.update(c);
    expect(f.at(c)).toBe(0);
    const indoor = lights(yard({ '20,20': T.INTERIOR }));
    const cps = Array.from({ length: 30 }, (_, i) => man(i + 1));
    const on = (state: string): number => {
      for (const q of cps) q.brain = { stateName: state, covert: false } as never;
      const g = lights(indoor.map!);
      g.frame(5, NIGHT, false);
      for (const q of cps) g.update(q);
      return cps.filter((q) => g.at(q) > 0).length;
    };
    expect(on('guard')).toBe(0);
    expect(on('Спецназ · hunt')).toBeGreaterThan(20);
  });

  test('игрок — сам, по клавише; наружка себя не выдаёт', () => {
    const f = lights();
    const me = man(1, 'citizen', 200, 200, { isPlayer: true });
    expect(run(f, [me], 0, 0.3, 0).length).toBe(0);
    f.player = true;
    expect(run(f, [me], 0.3, 0.6, 0).length).toBe(1);
    const spy = man(2);
    spy.brain = { stateName: 'tail', covert: true } as never;
    expect(carriesFlashlight(spy)).toBe(false);
  });

  test('решение не мигает: за минуту ВС зажигает и гасит считаные разы', () => {
    const f = lights();
    for (const id of [3, 8, 21, 34]) {
      const c = man(id);
      let flips = 0;
      let was: boolean | null = null;
      for (let t = 0; t < 60; t += 1 / 30) {
        f.frame(t, NIGHT, false);
        f.update(c);
        const on = f.at(c) > 0.5;
        if (was !== null && on !== was) flips++;
        was = on;
      }
      expect(flips, String(id)).toBeLessThan(5);
    }
  });
});

describe('луч', () => {
  const B = FLASHLIGHT.beam.cp;
  test('стена обрывает свет, но её край освещён; открытое место — на всю длину', () => {
    const wall: Record<string, number> = {};
    for (let y = 0; y < N; y++) wall[`23,${y}`] = T.WALL;
    const fan = castFan(yard(wall), 20 * TS, 20 * TS, 0, B, B.len, new Float32Array(FLASHLIGHT.rays));
    const mid = fan[(FLASHLIGHT.rays - 1) / 2];
    expect(mid).toBeCloseTo(3 * TS + FLASHLIGHT.wall, 4);
    const open = castFan(yard(), 20 * TS, 20 * TS, 0, B, B.len, new Float32Array(FLASHLIGHT.rays));
    expect(Math.min(...open)).toBe(B.len);
  });

  test('ярче по оси, гаснет к краю и концу, за раствором — темно', () => {
    expect(coneAt(B, 0.4, 0)).toBeGreaterThan(coneAt(B, 0.4, B.half * 0.8));
    expect(coneAt(B, 0.2, 0)).toBeGreaterThan(coneAt(B, 0.8, 0));
    expect(coneAt(B, 0.4, B.half + B.soft + 0.01)).toBe(0);
    expect(coneAt(B, 1, 0)).toBe(0);
  });

  test('не больше max лучей на кадр, свой — всегда', () => {
    const f = lights();
    f.player = true;
    const me = man(999, 'citizen', 30, 600, { isPlayer: true });
    const cps = Array.from({ length: 60 }, (_, i) => man(i + 1, 'cp', 300 + (i % 10) * 4, 300));
    const out = run(f, [...cps, me], 0, 0.5, NIGHT);
    expect(out.length).toBe(FLASHLIGHT.max);
    expect(out.some((t) => t.beam === FLASHLIGHT.beam.player)).toBe(true);
  });

  test('ВС светит в лицо стоящему напротив — тот заслоняется; спиной или за стеной — нет', () => {
    const lit = (facing: number, map = yard()): boolean => {
      const f = lights(map);
      const cop = Array.from({ length: 40 }, (_, i) => man(i + 1)).find((c) => run(lights(), [c], 0, 0.3, NIGHT).length > 0)!;
      const c = man(500, 'citizen', cop.x + 45, cop.y);
      c.facing = facing;
      const out = run(f, [cop, c], 0, 0.5, NIGHT);
      expect(inBeam(out[0], c.x, c.y, 76) || map !== yard()).toBe(true);
      return f.dazzled(c);
    };
    expect(lit(Math.PI)).toBe(true);
    expect(lit(0)).toBe(false);
    expect(lit(Math.PI, yard({ '21,20': T.WALL, '21,19': T.WALL, '21,21': T.WALL }))).toBe(false);
  });
});
