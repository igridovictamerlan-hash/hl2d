import { beforeAll, describe, expect, test } from 'vitest';
import { CITY_MAP } from '../src/config/cityMap';
import { computeBuildings, type Buildings } from '../src/world/buildings';
import { paintCityPlan, paintInside } from '../src/world/cityPlan';
import type { GameMap, Rect } from '../src/world/GameMap';
import { generateCity } from '../src/world/generator/CityGenerator';
import { cityPlaces, quarterLabels, streetLabels } from '../src/world/mapPlaces';
import { RouteField } from '../src/world/mapRoute';
import { SOLID, T, TILE_DEFS } from '../src/world/tiles';

describe('карта города: план, места, дорога', () => {
  let map: GameMap;
  let B: Buildings;
  let city: Rect;

  beforeAll(() => {
    map = generateCity(12345);
    B = computeBuildings(map);
    city = { x: 0, y: 0, w: map.underground?.x ?? map.width, h: map.height };
  });

  test('план: у каждого пикселя есть цвет, у каждого наземного тайла — краска', () => {
    const p = paintCityPlan(map, B, city, 2);
    expect([p.w, p.h]).toEqual([city.w * 2, city.h * 2]);
    let clear = 0;
    for (let i = 3; i < p.data.length; i += 4) if (p.data[i] !== 255) clear++;
    expect(clear).toBe(0);
    // Вода и горы красятся отдельно, канализации в городе нет.
    const own = [T.WATER, T.ROCK, T.SEWER, T.SEWER_WATER, T.SEWER_WALL] as number[];
    for (const d of TILE_DEFS) if (!own.includes(d.id)) expect(CITY_MAP.ground[d.id], d.key).toBeDefined();
  });

  test('дом без крыши: пол, стены и дверь — разного цвета', () => {
    const b = B.list.find((x) => x.kind === 'dorm')!;
    const p = paintInside(map, b);
    const colors = new Set<string>();
    for (let i = 0; i < p.data.length; i += 4) if (p.data[i + 3]) colors.add([p.data[i], p.data[i + 1], p.data[i + 2]].join());
    for (const c of [CITY_MAP.inside.wall, CITY_MAP.inside.floor, CITY_MAP.inside.door]) expect(colors).toContain(c.join());
  });

  test('места: главные есть, id не повторяются, лавки названы, лагерь сопротивления не выдан', () => {
    const places = cityPlaces(map);
    const kinds = new Set(places.map((p) => p.kind));
    for (const k of ['nexus', 'ration', 'hospital', 'cwu', 'canteen', 'bar', 'prison', 'academy', 'arsenal', 'ges', 'port', 'shop', 'cafe', 'dorm']) expect(kinds).toContain(k);
    expect(new Set(places.map((p) => p.id)).size).toBe(places.length);
    expect(places.filter((p) => p.kind === 'shop').map((p) => p.name)).toContain('Аптека');
    expect(kinds).not.toContain('rebels');
  });

  test('подписи: лагерь сопротивления не назван, улицы лежат на своих улицах', () => {
    expect(quarterLabels(map, city.w).map((l) => l.name).join()).not.toMatch(/сопротивления|пустош/i);
    const streets = streetLabels(map, city.w);
    expect(streets.length).toBeGreaterThan(8);
    const on = streets.filter((s) => map.zoneAtTile(Math.floor(s.x), Math.floor(s.y))?.id === s.zone);
    expect(on.length).toBeGreaterThan(streets.length * 0.8);
  });

  test('дорога: от площади до больницы — непрерывно, без стен, по улицам', () => {
    const ts = map.tileSize;
    const places = cityPlaces(map);
    const from = places.find((p) => p.kind === 'ration')!;
    const to = places.find((p) => p.kind === 'hospital')!;
    const path = new RouteField(map, city, to.gx / ts, to.gy / ts).from(from.gx / ts, from.gy / ts)!;
    expect(path).not.toBeNull();
    const P = path.points;
    let inside = 0;
    for (let i = 0; i < P.length; i += 2) {
      for (const [dx, dy] of [[0, 0], [-1, 0], [0, -1], [-1, -1]]) expect(SOLID[map.tileAt(P[i] + dx, P[i + 1] + dy)]).toBe(0);
      if (i) expect(Math.max(Math.abs(P[i] - P[i - 2]), Math.abs(P[i + 1] - P[i - 1]))).toBe(1);
      if (map.tileAt(P[i], P[i + 1]) === T.INTERIOR) inside++;
    }
    expect(path.length).toBeGreaterThanOrEqual(Math.hypot(to.gx - from.gx, to.gy - from.gy) / ts - 6);
    // В помещении — только у самой цели и у самого начала, не сквозь дома.
    expect(inside).toBeLessThan(40);
  });

  test('дорога: из дома в общежитии до каждого места в списке', () => {
    const ts = map.tileSize;
    const home = map.poisOf('home').find((p) => p.kind === 'dorm')!;
    for (const p of cityPlaces(map)) {
      if (CITY_MAP.unlisted.includes(p.kind)) continue;
      expect(new RouteField(map, city, p.gx / ts, p.gy / ts).from(home.x + 1, home.y + 1), p.name).not.toBeNull();
    }
  });

  test('в глухой скале метка без дороги — ничего не падает', () => {
    const f = new RouteField(map, { x: 0, y: 0, w: 60, h: 60 }, 10, 5);
    expect(f.from(50, 50) === null || f.ok).toBe(true);
  });
});
