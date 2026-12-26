import { beforeAll, describe, expect, test } from 'vitest';
import { generateCity } from '../src/world/generator/CityGenerator';
import { Camera, snapView } from '../src/core/Camera';
import { FACADES } from '../src/config/facades';
import { RoofLayer, kitOf, type Plan, type Run } from '../src/world/RoofLayer';
import { doorOuter, facadeLayout, overlaps, windowOuter, type Box, type FacadeLayout, type FacadeSpec } from '../src/world/facadeLayout';
import { glowSpots } from '../src/world/FacadeRenderer';
import { MapRenderer } from '../src/world/MapRenderer';
import { T } from '../src/world/tiles';
import type { FacadeKit } from '../src/world/facadeStyle';

/** Все фасады города: раскладка — чистая функция, холст не нужен. */
interface Front {
  where: string;
  p: Plan;
  r: Run;
  k: FacadeKit;
  s: FacadeSpec;
  l: FacadeLayout;
}

const SEEDS = [1096, 137, 822, 547801839];
const cities = new Map<number, { roofs: RoofLayer; map: ReturnType<typeof generateCity>; fronts: Front[] }>();
const city = (seed: number) => {
  let c = cities.get(seed);
  if (c) return c;
  const map = generateCity(seed);
  const roofs = new RoofLayer(map, new MapRenderer(map).heights);
  const fronts: Front[] = [];
  for (const p of roofs.plans) {
    for (const r of p.runs) {
      const k = kitOf(p.kit, r);
      const s = roofs.spec(p, r);
      fronts.push({ where: `сид ${seed}, дом ${p.b.id}, фасад x ${r.x0}..${r.x1}, y ${r.y}`, p, r, k, s, l: facadeLayout(k, s) });
    }
  }
  c = { roofs, map, fronts };
  cities.set(seed, c);
  return c;
};

/** Нарушения правила по всем городам — списком мест, чтобы по падению было видно, какой дом смотреть. */
const broken = (rule: (f: Front) => boolean): string[] => SEEDS.flatMap((seed) => city(seed).fronts.filter((f) => !rule(f)).map((f) => f.where)).slice(0, 8);

const wall = (f: Front): Box => ({ x: f.s.X0, y: f.l.top, w: f.s.X1 - f.s.X0, h: f.s.bottom - f.l.top });
const inside = (a: Box, b: Box): boolean => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
const doorsOf = (f: Front): Box[] => f.l.doors.map((d) => doorOuter(d, f.s.bottom));

// Генерация четырёх городов — заранее и со своим лимитом: на занятой машине она одна дольше обычных 30 с.
beforeAll(() => {
  for (const seed of SEEDS) city(seed);
}, 180_000);

describe('раскладка фасадов', () => {
  test('фасадов много и у каждого города есть все виды: лавки, эркеры, балконы, низкие пристройки', () => {
    for (const seed of SEEDS) {
      const { fronts } = city(seed);
      expect(fronts.length).toBeGreaterThan(600);
      expect(fronts.filter((f) => f.l.shop).length).toBeGreaterThan(2);
      expect(fronts.filter((f) => f.l.oriels.length).length).toBeGreaterThan(2);
      expect(fronts.filter((f) => f.l.balcony).length).toBeGreaterThan(5);
      expect(fronts.filter((f) => f.l.poster || f.l.laundry).length).toBeGreaterThan(5);
    }
  });

  test('окна с наличниками, ставнями и ящиками не задевают друг друга, двери и витрины', () => {
    expect(broken((f) => {
      const ws = f.l.windows.map((w) => windowOuter(f.k, w));
      for (let i = 0; i < ws.length; i++) for (let j = i + 1; j < ws.length; j++) if (overlaps(ws[i], ws[j])) return false;
      const doors = doorsOf(f);
      return !ws.some((w) => doors.some((d) => overlaps(w, d)) || (f.l.shop?.panes ?? []).some((p) => overlaps(w, p)));
    })).toEqual([]);
  });

  test('проёмы — внутри стены дома: не вылезают ни за углы, ни на крышу, ни на мостовую', () => {
    expect(broken((f) => f.l.windows.every((w) => inside(w, wall(f))))).toEqual([]);
    expect(broken((f) => f.l.windows.every((w) => { const o = windowOuter(f.k, w); return o.x >= f.s.X0 && o.x + o.w <= f.s.X1; }))).toEqual([]);
    expect(broken((f) => f.l.doors.every((d) => d.lx0 >= f.s.X0 && d.lx1 <= f.s.X1 && d.top >= f.l.top))).toEqual([]);
    expect(broken((f) => !f.l.shop || (inside(f.l.shop.board, wall(f)) && f.l.shop.panes.every((p) => inside(p, wall(f)))))).toEqual([]);
    expect(broken((f) => f.l.oriels.every((o) => o.x >= f.s.X0 && o.x + o.w <= f.s.X1))).toEqual([]);
  });

  test('плакаты, полотнища, бельё, фонари, вывеска и водосток не закрывают стёкол и дверей', () => {
    const holes = (f: Front): Box[] => [...f.l.windows, ...doorsOf(f)];
    const hung = (f: Front): Box[] => [f.l.poster, f.l.laundry, ...f.l.banners].filter((b): b is Box => b !== null);
    expect(broken((f) => hung(f).every((b) => b.x >= f.s.X0 && b.x + b.w <= f.s.X1 && !holes(f).some((h) => overlaps(b, h))))).toEqual([]);
    expect(broken((f) => f.l.doors.every((d) => !d.lamp || d.lamp.over || !holes(f).some((h) => overlaps({ x: d.lamp!.x, y: d.lamp!.y, w: 3, h: 6 }, h))))).toEqual([]);
    expect(broken((f) => !f.l.shop || !f.l.windows.some((w) => overlaps(w, f.l.shop!.board)))).toEqual([]);
    expect(broken((f) => f.l.pipe === null || (f.r === f.p.main && f.l.pipe >= f.s.X0 && f.l.pipe + 3 <= f.s.X1 && !holes(f).some((h) => overlaps({ x: f.l.pipe!, y: f.l.top, w: 3, h: f.l.height }, h))))).toEqual([]);
  });

  test('вывеска казённого здания — над входом: не на окнах и дверях, на стене или на своей крыше', () => {
    let n = 0;
    expect(broken((f) => {
      const p = f.l.plate;
      if (!p) return true;
      n++;
      const mid = (Math.min(...f.l.doors.map((d) => d.px0)) + Math.max(...f.l.doors.map((d) => d.px1))) / 2;
      return ![...f.l.windows, ...doorsOf(f), ...f.l.banners].some((b) => overlaps(b, p)) && mid > p.x && mid < p.x + p.w && (f.r.storeys === 1 || inside(p, wall(f)));
    })).toEqual([]);
    expect(n).toBeGreaterThan(SEEDS.length * 3);
  });

  test('ритм: окна верхних этажей стоят друг над другом', () => {
    expect(broken((f) => {
      const floors = new Map<number, number[]>();
      for (const w of f.l.windows) if (w.storey > 0) floors.set(w.storey, [...(floors.get(w.storey) ?? []), w.x]);
      // Вывеска казённого здания занимает место окон второго этажа — остальные стоят по тем же осям.
      const plate = f.l.plate;
      const full = [...floors.values()].reduce((a, r) => (r.length > a.length ? r : a), [] as number[]);
      return [...floors.values()].every((r) => full.every((x) => r.includes(x) || (plate !== null && x + f.k.win + 4 > plate.x && x - 4 < plate.x + plate.w)) && r.every((x) => full.includes(x)));
    })).toEqual([]);
  });

  test('двери фасадов — настоящие входы с юга, и ни один такой вход не остался без двери', () => {
    for (const seed of SEEDS) {
      const { roofs, map, fronts } = city(seed);
      const ts = map.tileSize;
      const drawn = new Set<number>();
      for (const f of fronts) {
        for (const d of f.l.doors) {
          // Широкий вход — несколько дверей рядом: граница между ними бывает посреди тайла.
          for (let x = Math.floor(d.d.x0 / ts); x < d.d.x1 / ts; x++) {
            expect(map.tileAt(x, f.r.y), f.where).toBe(T.DOOR);
            drawn.add(f.r.y * map.width + x);
          }
          // Створки — над проёмом, а не рядом с ним.
          expect(d.lx0, f.where).toBeLessThan(d.d.x1);
          expect(d.lx1, f.where).toBeGreaterThan(d.d.x0);
        }
      }
      const lost = roofs.plans.filter((p) => p.rows.length).flatMap((p) => p.b.doors.filter((e) => e.side === 2 && !drawn.has(e.y * map.width + e.x)).map((e) => `${e.x},${e.y}`));
      expect(lost).toEqual([]);
    }
  });

  test('трубы и слуховые окна — над своим домом, трубы не закрыты главным фасадом', () => {
    for (const seed of SEEDS) {
      const { roofs, map } = city(seed);
      const ts = map.tileSize;
      for (const p of roofs.plans) {
        for (const s of p.smoke) expect(roofs.of[Math.floor(s.y / ts) * map.width + Math.floor(s.x / ts)] === p.b.id || s.y < (p.b.y0 + 1) * ts, `сид ${seed}, дом ${p.b.id}`).toBe(true);
        for (const x of [...p.chimneys, ...p.dormers]) {
          expect(x).toBeGreaterThanOrEqual(p.b.x0 * ts);
          expect(x).toBeLessThanOrEqual((p.b.x1 + 1) * ts);
        }
      }
    }
  });

  test('ворота КПП — не дом: крыши над створками нет', () => {
    for (const seed of SEEDS) {
      const { roofs, map } = city(seed);
      for (const b of roofs.list) {
        if (!b.tiles.every((i) => map.tiles[i] === T.DOOR)) continue;
        for (const i of b.tiles) expect(roofs.of[i]).toBe(-1);
      }
    }
  });
});

describe('ночь и камера', () => {
  test('широкая витрина светит рядом пятен, а не одним во весь дом', () => {
    const spots: [number, number][] = [];
    glowSpots({ x: 100, w: 260, h: 20 }, FACADES.night.wide, (x, size) => spots.push([x, size]));
    expect(spots.length).toBe(10);
    for (const [x, size] of spots) {
      expect(x).toBeGreaterThan(100);
      expect(x).toBeLessThan(360);
      expect(size).toBeLessThan(40);
    }
    const one: number[] = [];
    glowSpots({ x: 0, w: 10, h: 16 }, FACADES.night.wide, (x) => one.push(x));
    expect(one).toEqual([5]);
  });

  test('край кадра стоит на целом пикселе экрана при любом масштабе — фасады не мерцают на ходу', () => {
    for (const scale of [1, 1.838, 2.194, 2.298, 3.3]) {
      for (let i = 0; i < 40; i++) {
        const v = snapView({ left: 512.3 + i * 0.137, top: 77.7 + i * 0.291, scale, width: 1200, height: 800 });
        for (const a of [v.left * scale, v.top * scale]) expect(Math.abs(a - Math.round(a))).toBeLessThan(1e-4);
        // Сдвиг — не больше половины пикселя: камера не отстаёт от игрока.
        expect(Math.abs(v.left - (512.3 + i * 0.137)) * scale).toBeLessThan(0.51);
      }
    }
    expect(typeof Camera).toBe('function');
  });
});
