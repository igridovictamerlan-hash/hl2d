import { describe, expect, test } from 'vitest';
import { GameMap } from '../src/world/GameMap';
import { T } from '../src/world/tiles';
import { HEIGHT_UNIT } from '../src/world/shadows';
import { BOARD, pawnsNear, SURF, SurfaceMap, type FacadeSpan } from '../src/world/rays/surface';
import { RAYS } from '../src/config/rays';
import { FLASHLIGHT } from '../src/config/flashlight';
import { SCENE_LOOK } from '../src/config/sceneWork';
import { WEATHER } from '../src/config/weather';
import { LIT_FS, MIRROR_FS } from '../src/world/rays/shaders';

const W = 12;
const H = 10;
const TS = 16;

/** Улица 12×10: дом 4×4 (тайлы 2..5 × 2..5) с фасадом к югу, дверь в стене, ящик и вода в стороне. */
function town(thin = false): { map: GameMap; surf: SurfaceMap; open: Set<number>; at: (x: number, y: number) => number[] } {
  const tiles = new Uint8Array(W * H).fill(T.STREET);
  for (let y = 2; y <= 5; y++) for (let x = 2; x <= 5; x++) tiles[y * W + x] = x === 2 || x === 5 || y === 2 || y === 5 ? T.WALL : T.INTERIOR;
  tiles[5 * W + 3] = T.DOOR;
  tiles[8 * W + 9] = T.WATER;
  const map = new GameMap(W, H, TS, tiles, new Uint8Array(W * H), [], [], 1, 'лучи');
  const heights = new Uint8Array(W * H);
  for (let y = 2; y <= 5; y++) for (let x = 2; x <= 5; x++) heights[y * W + x] = 2 * HEIGHT_UNIT;
  heights[7 * W + 7] = Math.round(HEIGHT_UNIT / 2);
  const open = new Set<number>();
  const spans: FacadeSpan[] = [{ x0: 2, x1: 5, y: 5, h: 40 }];
  const surf = new SurfaceMap({
    map,
    heights,
    building: (x, y) => (x >= 2 && x <= 5 && y >= 2 && y <= 5 ? 0 : -1),
    roofed: (id) => !open.has(id),
    thin: () => thin,
    facades: () => spans,
    wet: (x, y) => (tiles[y * W + x] === T.WATER ? 2 : tiles[y * W + x] === T.STREET ? 1 : 0),
  });
  return { map, surf, open, at: (x, y) => Array.from(surf.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)) };
}

describe('карта поверхностей для лучей', () => {
  test('дом под крышей — сплошная преграда, у южной стены — ряды фасада с расстоянием до земли', () => {
    const { at } = town();
    // Фасад 40 px — три ряда тайлов по 16 px: нижний у земли, верхний выше.
    expect(at(3, 5).slice(1)).toEqual([0, 40, SURF.ROOF]);
    expect(at(3, 4).slice(1)).toEqual([1, 40, SURF.ROOF]);
    expect(at(3, 3).slice(1)).toEqual([2, 40, SURF.ROOF]);
    // Ряд за фасадом — просто крыша.
    expect(at(3, 2).slice(1)).toEqual([0, 0, SURF.ROOF]);
    for (let y = 2; y <= 5; y++) for (let x = 2; x <= 5; x++) expect(at(x, y)[0]).toBeGreaterThanOrEqual(RAYS.storey * 1.5);
  });

  test('дом-макет раскрыт: стены тоньше клетки, пол и мебель — комната, а не улица', () => {
    const { map, surf, open, at } = town(true);
    (map.tiles as Uint8Array)[4 * W + 4] = T.BARRIER;
    open.add(0);
    surf.fill({ x0: 0, y0: 0, x1: W - 1, y1: H - 1 });
    expect(at(2, 3)[3]).toBe(SURF.THIN);
    expect(at(2, 3)[0]).toBeGreaterThanOrEqual(RAYS.wall);
    expect(at(3, 3)[3]).toBe(SURF.ROOM);
    expect(at(4, 4)[3]).toBe(SURF.ROOM);
    // Ящик на улице — по-прежнему низкая преграда под солнцем.
    expect(at(7, 7)[3]).toBe(SURF.LOW);
  });

  test('улица мокнет, вода — вода, ящик — низкая преграда: свет лампы проходит над ним', () => {
    const { at } = town();
    expect(at(8, 2)).toEqual([0, 0, 0, SURF.GROUND]);
    expect(at(9, 8)[3]).toBe(SURF.WATER);
    const [h, , , kind] = at(7, 7);
    expect(kind).toBe(SURF.LOW);
    expect(h).toBeGreaterThan(0);
    expect(h).toBeLessThan(RAYS.kinds.lamp.z);
  });

  test('дом открылся: стены и закрытая дверь держат свет, комната и открытая дверь — нет', () => {
    const { map, surf, open, at } = town();
    open.add(0);
    map.doorClosed[5 * W + 3] = 1;
    surf.fill({ x0: 2, y0: 2, x1: 5, y1: 5 });
    expect(at(2, 3)[3]).toBe(SURF.WALL);
    expect(at(3, 5)).toEqual([RAYS.wall, 0, 0, SURF.WALL]);
    // Фасада у дома в разрезе нет.
    expect(at(3, 4)[2]).toBe(0);
    map.doorClosed[5 * W + 3] = 0;
    surf.fill({ x0: 3, y0: 5, x1: 3, y1: 5 });
    expect(at(3, 5)[3]).not.toBe(SURF.WALL);
    // Крыша вернулась — карта та же, что была до входа.
    open.delete(0);
    surf.fill({ x0: 2, y0: 2, x1: 5, y1: 5 });
    expect(Array.from(surf.data)).toEqual(Array.from(town().surf.data));
  });

  test('рамка у края карты не выходит за карту', () => {
    const { surf } = town();
    expect(surf.fill({ x0: -3, y0: -1, x1: 40, y1: 40 })).toEqual({ x0: 0, y0: 0, x1: W - 1, y1: H - 1 });
  });
});

describe('кто заслоняет лампу', () => {
  /** Люди в точках xs (y = 0) и столб в нуле. */
  const boards = (xs: number[]): Float32Array => {
    const b = new Float32Array((xs.length + 1) * BOARD);
    b[4] = SURF.PROP;
    xs.forEach((x, i) => {
      b[(i + 1) * BOARD] = x;
      b[(i + 1) * BOARD + 4] = SURF.PAWN;
    });
    return b;
  };

  test('берутся ближние к лампе люди, по порядку; столбы и дальние — мимо', () => {
    const xs = [90, 10, 50, 30, 400, 20];
    const out: number[] = [];
    expect(pawnsNear(boards(xs), xs.length + 1, 0, 0, 100, 3, out, [])).toBe(3);
    expect(out.slice(0, 3).map((i) => xs[i - 1])).toEqual([10, 20, 30]);
    expect(pawnsNear(boards(xs), xs.length + 1, 0, 0, 100, 12, out, [])).toBe(5);
    expect(out.slice(0, 5).map((i) => xs[i - 1])).toEqual([10, 20, 30, 50, 90]);
    expect(pawnsNear(boards(xs), xs.length + 1, 5000, 0, 100, 12, out, [])).toBe(0);
  });
});

describe('видеокарты для лучей', () => {
  test('встроенные — слабые, дискретные — нет', () => {
    const weak = ['ANGLE (Intel, Intel(R) UHD Graphics Direct3D11)', 'ANGLE (Google, Vulkan SwiftShader)', 'Microsoft Basic Render Driver'];
    const strong = ['ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Laptop GPU Direct3D11)', 'ANGLE (AMD, AMD Radeon RX 6600)', 'ANGLE (Intel, Intel(R) Arc(TM) A750 Graphics)'];
    for (const s of weak) expect(RAYS.weak.test(s), s).toBe(true);
    for (const s of strong) expect(RAYS.weak.test(s), s).toBe(false);
  });
});

describe('лампы не выбеливают картинку', () => {
  /** Как в проходе света (LIT_FS): свет ламп после привыкания глаза, точка мостовой под туманом. */
  const adapt = (m: number): number => RAYS.full * (1 - Math.exp(-m / RAYS.full));
  const seen = (stone: number, lamps: number, mist: number): number => {
    const M = WEATHER.mistLayer;
    const fog = 0.86;
    let base = stone;
    for (const a of [mist * M.veil, mist * M.alpha * 0.6]) base += (fog - base) * a;
    const c = base * (0.25 + adapt(lamps) * (1 - RAYS.haze.dim * mist));
    return c + adapt(lamps) * (RAYS.haze.base + RAYS.haze.mist * mist) * Math.max(0, 1 - c);
  };

  test('одна лампа светит почти как есть, десять — не ярче предела', () => {
    expect(adapt(0.3)).toBeGreaterThan(0.25);
    expect(adapt(1)).toBeGreaterThan(0.6);
    expect(adapt(12)).toBeLessThanOrEqual(RAYS.full);
    for (let m = 0.1; m < 5; m += 0.1) expect(adapt(m + 0.1)).toBeGreaterThan(adapt(m));
  });

  test('в густом тумане под десятью лампами мостовая не белая, а под одной — светлее, чем без лампы', () => {
    expect(seen(0.35, 10, 1)).toBeLessThan(0.85);
    expect(seen(0.35, 10, 0)).toBeLessThan(0.85);
    expect(seen(0.35, 1, 1)).toBeGreaterThan(seen(0.35, 0, 1) + 0.2);
  });

  test('дымка и свечение прибавляются с убыванием к белому', () => {
    expect(LIT_FS(16)).toMatch(/adapt\(L\.rgb\) \* uMood\.w .*1\.0 - c\)/);
    expect(MIRROR_FS(16)).toMatch(/c \+= halo \* max\(vec3\(0\.0\), 1\.0 - c\)/);
  });

  test('фонарик в лучах — тот же конус, что у прежнего света: раствор и дальность', () => {
    for (const B of Object.values(FLASHLIGHT.beam)) {
      expect(Math.abs(RAYS.torch.half - B.half)).toBeLessThan(0.05);
      const reach = SCENE_LOOK.torch.radius * (B.len / 100) * RAYS.kinds.torch.reach;
      expect(reach / B.len).toBeGreaterThan(1);
      expect(reach / B.len).toBeLessThan(1.3);
    }
  });
});
