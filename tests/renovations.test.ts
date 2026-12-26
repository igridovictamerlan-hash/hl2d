import { describe, expect, it } from 'vitest';
import type { Renovation } from '../src/config/finishes';
import { RENOVATIONS } from '../src/config/renovations';
import { PUBLIC_RENO, PUBLIC_RENOVATE } from '../src/config/renovationsPublic';
import { computeBuildings } from '../src/world/buildings';
import { furnishMap } from '../src/world/furnish';
import { generateCity } from '../src/world/generator/CityGenerator';
import { drawItem } from '../src/world/interior/furniture';
import { House, type Ctx, type Item } from '../src/world/interior/model';
import { drawPlan } from '../src/world/interior/plan';
import { computeWindows } from '../src/world/windows';
import { T } from '../src/world/tiles';

const KINDS = ['house', 'shop', 'cafe', 'dorm', 'villa', 'civic', 'canteen'];
const nameOf = new Map<Renovation, string>(Object.entries(RENOVATIONS).map(([id, r]) => [r, id]));

function city(seed: number) {
  const map = generateCity(seed);
  const windows = computeWindows(map);
  const shop = furnishMap(map);
  const list = computeBuildings(map).list.filter((b) => KINDS.includes(b.kind));
  return { map, shop, list, houses: list.map((b) => new House(map, b, windows, shop)) };
}

/** Все строки-цвета в дереве ремонта. */
function* colours(o: unknown, path = ''): Generator<[string, string]> {
  if (typeof o === 'string') { if (!/name$|kind$/.test(path)) yield [path, o]; }
  else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) yield* colours(v, `${path}.${k}`);
}

describe('ремонты домов', () => {
  const A = city(1096);

  it('краски всех ремонтов — настоящие цвета, у каждой комнаты есть отделка', () => {
    for (const [id, r] of Object.entries(RENOVATIONS) as [string, Renovation][]) {
      for (const [path, c] of colours(r)) expect(c, `${id}${path}`).toMatch(/^(#[0-9a-f]{6}|rgba?\([\d., ]+\))$/i);
      expect(r.wear, id).toBeGreaterThanOrEqual(0);
      expect(r.wear, id).toBeLessThanOrEqual(3);
      expect(r.finish.dry, id).toBeTruthy();
    }
    for (const H of A.houses) for (const r of H.rooms) expect(r.look.finish.floor.cols.length, `${H.b.id} ${r.kind}`).toBeGreaterThan(0);
  });

  it('один город — одни и те же ремонты; белых квартир мало, а похожих подряд нет', () => {
    const again = city(1096).houses;
    const flats = new Map<string, number>();
    let homes = 0;
    A.houses.forEach((H, k) => {
      expect(H.rooms.map((r) => nameOf.get(r.look.reno))).toEqual(again[k].rooms.map((r) => nameOf.get(r.look.reno)));
      if (H.b.kind !== 'house') return;
      const own = H.reno.flats.map((f) => nameOf.get(f.reno)!);
      for (const id of own) { homes++; flats.set(id, (flats.get(id) ?? 0) + 1); }
      // Соседи по дому — разные, если это не комнаты коммуналки.
      if (!H.reno.rooms && own.length > 1) expect(new Set(own).size, `дом ${H.b.id}: ${own.join(', ')}`).toBeGreaterThan(1);
    });
    console.log(`квартир ${homes}:`, [...flats].sort((a, b) => b[1] - a[1]).map(([id, n]) => `${id} ${n}`).join(', '));
    expect(flats.size).toBeGreaterThan(12);
    expect((flats.get('white') ?? 0) / homes).toBeLessThan(0.12);
    expect(Math.max(...flats.values()) / homes).toBeLessThan(0.25);
  });

  it('жилец меняет обои, а полы в его комнате — домовые (или линолеум поверх)', () => {
    let own = 0;
    for (const H of A.houses) {
      if (!H.reno.rooms) continue;
      for (const f of H.reno.flats) {
        const r = H.rooms.find((q) => q.x >= f.at.x && q.y >= f.at.y && q.x < f.at.x + f.at.w && q.y < f.at.y + f.at.h);
        if (!r || f.reno === H.reno.base) continue;
        own++;
        const floor = r.look.finish.floor;
        expect(floor.kind === 'lino' || Object.values(H.reno.base.finish).some((q) => q.floor === floor), `${H.b.id} ${r.kind}`).toBe(true);
      }
    }
    expect(own).toBeGreaterThan(20);
  });

  it('у лавок, кафе и казённых зданий — своя отделка', () => {
    const at = (type: string) => { const p = A.map.poisOf(type as never)[0]; return A.houses.find((H) => H.cell(p.x, p.y) !== 'out')?.reno.base; };
    expect(at('prison_cell')).toBe(PUBLIC_RENO.prison);
    expect(at('hospital_bed')).toBe(PUBLIC_RENO.hospital);
    expect(at('academy_desk')).toBe(PUBLIC_RENO.academy);
    expect(at('arsenal_rack')).toBe(PUBLIC_RENO.arsenal);
    expect(at('nexus_table')).toBe(PUBLIC_RENO.nexus);
    expect(at('canteen_table')).toBe(PUBLIC_RENO.canteen);
    expect(at('ges_turbine')).toBe(PUBLIC_RENO.turbine);
    const shops = new Set(A.houses.filter((H) => H.b.kind === 'shop').map((H) => nameOf.get(H.reno.base)));
    expect(shops.size).toBeGreaterThan(4);
    for (const id of shops) expect(Object.values(PUBLIC_RENOVATE.shop)).toContain(id);
  });

  it('казённая мебель: под каждым укрытием что-то нарисовано, ничего не стоит в стене — как ни поверни здание', () => {
    for (const { map, shop, houses } of [A, city(42), city(2024)]) {
      const furn = map.poisOf('furn');
      for (const H of houses) {
        if (H.b.kind !== 'civic' && H.b.kind !== 'canteen') continue;
        const all: Item[] = [...H.items, ...H.signs];
        for (const t of H.b.tiles) {
          if (map.tiles[t] !== T.BARRIER) continue;
          const [x, y] = [t % map.width, Math.floor(t / map.width)];
          const [cx, cy] = [x * 16 + 8, y * 16 + 8];
          const on = all.some((i) => cx > i.x - 5 && cx < i.x + i.w + 5 && cy > i.y - 5 && cy < i.y + i.h + 5) || furn.some((p) => x >= p.x && y >= p.y && x < p.x + (p.w ?? 1) && y < p.y + (p.h ?? 1)) ||
            shop.some((f) => cx > f.x - 4 && cx < f.x + f.w + 4 && cy > f.y - 4 && cy < f.y + f.h + 4);
          expect(on, `город ${map.seed}, дом ${H.b.id}, клетка ${x},${y}: ${map.pois.filter((p) => p.x === x && p.y === y).map((p) => p.type)}`).toBe(true);
        }
        for (const i of H.items) {
          const free = [0, 6, -6].some((dx) => [0, 6, -6].some((dy) => H.cell(Math.floor((i.x + i.w / 2 + dx) / 16), Math.floor((i.y + i.h / 2 + dy) / 16)) === 'floor'));
          expect(free, `город ${map.seed}, дом ${H.b.id}: ${i.kind}`).toBe(true);
        }
      }
    }
  }, 60000);

  it('место на полу для надписи и ящиков — в той же комнате, не на мебели и не на стене', () => {
    let found = 0;
    for (const H of A.houses) {
      if (H.b.kind !== 'civic') continue;
      for (const r of H.rooms) {
        const from = { x: (r.x + r.w / 2) * 16, y: (r.y + r.h) * 16 - 7 };
        const q = H.gap(from.x, from.y, 24, 9, 160);
        if (!q) continue;
        found++;
        expect(q.x - 12).toBeGreaterThanOrEqual(r.x * 16);
        expect(q.x + 12).toBeLessThanOrEqual((r.x + r.w) * 16);
        expect(q.y - 4.5).toBeGreaterThanOrEqual(r.y * 16);
        expect(q.y + 4.5).toBeLessThanOrEqual((r.y + r.h) * 16);
        for (const i of H.items) if (i.kind !== 'rug') expect(q.x + 12 <= i.x || q.x - 12 >= i.x + i.w || q.y + 4.5 <= i.y || q.y - 4.5 >= i.y + i.h, `${H.b.id} ${r.kind}: ${i.kind}`).toBe(true);
      }
    }
    expect(found).toBeGreaterThan(30);
    const H = A.houses[0];
    expect(H.gap(-100, -100, 10, 10, 40)).toBeNull();
  });

  it('у каждой казённой вещи — свой рисунок и свой знак на чертеже', () => {
    const count = (paint: (g: Ctx) => void): number => {
      let n = 0;
      const o: Record<string, unknown> = {};
      const grad = { addColorStop: () => {} };
      paint(new Proxy(o, { get: (_, k) => (k in o ? o[k as string] : (..._a: unknown[]) => { n++; return grad; }), set: (_, k, v) => { o[k as string] = v; return true; } }) as unknown as Ctx);
      return n;
    };
    const plain = count((g) => drawItem(g, { kind: 'нет такого', x: 0, y: 0, w: 14, h: 14, rot: 0, v: 7, poi: -1 }));
    const kinds = new Map<string, Item>();
    for (const H of A.houses) if (H.b.kind === 'civic' || H.b.kind === 'canteen') for (const i of H.items) kinds.set(i.kind, i);
    expect(kinds.size).toBeGreaterThan(20);
    // Высокая вещь спинкой к зрителю показывает только крышку, а как она стоит — решает город: смотрим со всех сторон.
    const best = (i: Item) => Math.max(...([0, 1, 2, 3] as const).map((rot) => count((g) => drawItem(g, { ...i, rot }))));
    for (const [kind, i] of kinds) if (kind !== 'rug') expect(best(i), kind).toBeGreaterThan(plain);
    const H = A.houses.find((q) => q.items.some((i) => i.kind === 'schoolrow'))!;
    const full = count((g) => drawPlan(g, H));
    const items = H.items.splice(0);
    expect(full).toBeGreaterThan(count((g) => drawPlan(g, H)) + items.length * 4);
    H.items.push(...items);
  });
});
