import { describe, expect, it } from 'vitest';
import { FURN } from '../src/config/homeFurniture';
import { INTERIOR } from '../src/config/interiorLook';
import { facadeLayout } from '../src/world/facadeLayout';
import { joinWindows, openingsOf } from '../src/world/facadeWindows';
import { PoolTable } from '../src/world/PoolTable';
import { kitOf, RoofLayer } from '../src/world/RoofLayer';
import { barItems } from '../src/world/interior/barItems';
import { clearGlass, Peek } from '../src/world/interior/peek';
import { NavGrid } from '../src/world/NavGrid';
import { T } from '../src/world/tiles';
import { computeWindows, SIDE_DX, SIDE_DY } from '../src/world/windows';
import { makeGameSim } from './simHarness';

const TS = 16;
// Города, где в зале нашлось место камину (в тесном зале его может и не быть).
const cities = [42, 7].map((seed) => {
  const { map } = makeGameSim(seed);
  const roofs = new RoofLayer(map);
  const windows = joinWindows(map, roofs, computeWindows(map));
  const wall = (x: number, y: number) => map.tileAt(x, y) === T.WALL || map.tileAt(x, y) === T.METAL;
  return { seed, map, roofs, windows, openings: openingsOf(windows, TS, wall) };
});

describe('Окна фасада и комнаты', () => {
  it('каждое окно первого этажа на фасаде — то же окно, что внутри', () => {
    for (const { seed, roofs, windows } of cities) {
      let n = 0;
      for (const p of roofs.plans) for (const r of p.runs) {
        if (!r.rooms?.length) continue;
        const l = facadeLayout(kitOf(p.kit, r), roofs.spec(p, r));
        const inner = openingsOf(windows.filter((o) => o.out === 2 && o.y === r.y && o.x >= r.x0 && o.x <= r.x1), TS, () => false);
        const shown = l.shop ? l.shop.panes : l.windows.filter((w) => w.storey === 0);
        expect(inner.length, `сид ${seed}, дом ${p.b.id}`).toBe(shown.length);
        for (const w of shown) {
          expect(inner.some((o) => Math.abs(o.u0 - w.x) < 0.01 && Math.abs(o.u1 - w.x - w.w) < 0.01), `сид ${seed}, дом ${p.b.id}, окно ${w.x}`).toBe(true);
          n++;
        }
      }
      expect(n).toBeGreaterThan(300);
    }
  });

  it('с улицы видно комнату за окном и только её дом; сквозь доски и шторы — ничего', () => {
    for (const { seed, map, roofs, openings } of cities) {
      const peek = new Peek(map, openings, (x, y) => roofs.buildingAt(x, y));
      const look = (o: (typeof openings)[number]) => {
        const u = (o.u0 + o.u1) / 2;
        const [nx, ny] = [SIDE_DX[o.out], SIDE_DY[o.out]];
        const x = nx ? (o.x + (nx > 0 ? 1 : 0)) * TS + nx * 14 : u;
        const y = ny ? (o.y + (ny > 0 ? 1 : 0)) * TS + ny * 14 : u;
        for (let k = 0; k < 20; k++) peek.update(x, y, 0, 0, 0.1);
        for (let k = 0; k < 20; k++) peek.update(x, y, Math.atan2(-ny, -nx), -1, 0.1);
      };
      let seen = 0;
      const clear = openings.filter((o) => clearGlass(o) && roofs.buildingAt(o.x + SIDE_DX[o.out], o.y + SIDE_DY[o.out]) < 0);
      for (const o of clear.filter((_, k) => k % 9 === 0)) {
        look(o);
        if (!peek.at) continue;
        seen++;
        expect(peek.k).toBe(1);
        const { x, y } = peek.at.inner;
        expect(peek.sees((x + 0.5) * TS, (y + 0.5) * TS), `сид ${seed}, окно ${o.x},${o.y}`).toBe(true);
        // Лучи не уходят сквозь стену дальше, чем заходит рисунок.
        const pad = INTERIOR.peek.over.face + 1;
        const b = roofs.list[peek.house];
        for (let i = 0; i < peek.poly.length; i += 2) {
          expect(peek.poly[i]).toBeGreaterThan(b.x0 * TS - pad);
          expect(peek.poly[i]).toBeLessThan((b.x1 + 1) * TS + pad);
          expect(peek.poly[i + 1]).toBeGreaterThan(b.y0 * TS - pad);
          expect(peek.poly[i + 1]).toBeLessThan((b.y1 + 1) * TS + pad);
        }
      }
      expect(seen).toBeGreaterThan(60);
      // Закрытое окно никогда не выбирается.
      const shut = openings.filter((o) => !clearGlass(o));
      expect(shut.length).toBeGreaterThan(0);
      for (const o of shut.slice(0, 40)) { look(o); expect(peek.at === o).toBe(false); }
      // Изнутри своего дома в окна не заглядывают.
      for (let k = 0; k < 10; k++) peek.update(clear[0].x * TS, clear[0].y * TS, 0, 3, 0.1);
      expect(peek.at).toBeNull();
    }
  });
});

describe('Зал бара просторного города', () => {
  it('обставлен: камин, бильярд, диван; до всех мест дойти можно, мебель бара — последняя в списке карты', () => {
    for (const { seed, map } of cities) {
      const hall = map.poisOf('bar')[0];
      const inside = (p: { x: number; y: number }) => p.x >= hall.x && p.y >= hall.y && p.x < hall.x + hall.w! && p.y < hall.y + hall.h!;
      const furn = map.poisOf('furn');
      const mine = furn.filter(inside);
      const kinds = mine.map((p) => p.sub);
      for (const k of ['fireplace', 'coats', 'plant']) expect(kinds, `сид ${seed}`).toContain(k);
      expect(mine.length).toBeGreaterThanOrEqual(6);
      expect(furn.slice(-mine.length).every(inside), 'номера вещей в сохранениях не сдвинулись').toBe(true);
      expect(map.poisOf('bar_fixture').some((p) => p.sub === 'pool')).toBe(true);
      expect(map.poisOf('bar_seat').filter((p) => p.sub === 'pool').length).toBe(2);
      const nav = new NavGrid(map);
      for (const q of [...map.poisOf('bar_seat'), ...map.poisOf('bar_spot')]) expect(nav.isWalkable(q.x, q.y), `${q.type} ${q.sub}`).toBe(true);
      // Твёрдая мебель стоит на своих клетках и ни на чьей чужой.
      const taken = new Set<number>();
      for (const p of [...mine.filter((q) => !FURN[q.sub!].soft), ...map.poisOf('bar_fixture').filter((q) => q.sub !== 'shelf')]) {
        for (let y = p.y; y < p.y + p.h!; y++) for (let x = p.x; x < p.x + p.w!; x++) {
          expect(map.tileAt(x, y)).toBe(T.BARRIER);
          expect(taken.has(y * map.width + x)).toBe(false);
          taken.add(y * map.width + x);
        }
      }
      // Всё, что рисует макет, — в пределах зала (со стенами).
      for (const i of barItems(map, inside)) {
        expect(i.x).toBeGreaterThanOrEqual((hall.x - 1) * TS);
        expect(i.y).toBeGreaterThanOrEqual((hall.y - 1) * TS);
        expect(i.x + i.w).toBeLessThanOrEqual((hall.x + hall.w! + 1) * TS);
        expect(i.y + i.h).toBeLessThanOrEqual((hall.y + hall.h! + 1) * TS);
      }
    }
  });

  it('бильярд: шары не вылетают со стола, падают в лузы, партия начинается заново; без игроков стол стоит', () => {
    const p = new PoolTable(62, 30);
    const still = JSON.stringify(p.balls);
    for (let t = 0; t < 20; t += 0.05) p.update(t, [false, false]);
    expect(JSON.stringify(p.balls)).toBe(still);
    let least = p.balls.length;
    let racks = 0;
    for (let t = 20; t < 1200; t += 0.05) {
      const was = p.balls.filter((b) => !b.in).length;
      p.update(t, [true, true]);
      const now = p.balls.filter((b) => !b.in).length;
      if (now > was + 1) racks++;
      least = Math.min(least, now);
      for (const b of p.balls) {
        expect(Number.isFinite(b.x + b.y)).toBe(true);
        expect(b.x > 0 && b.x < 62 && b.y > 0 && b.y < 30).toBe(true);
      }
    }
    expect(least).toBeLessThan(4);
    expect(racks).toBeGreaterThan(0);
  });
});
