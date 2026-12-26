import { beforeAll, describe, expect, test } from 'vitest';
import { generateCity } from '../src/world/generator/CityGenerator';
import { computeBuildings } from '../src/world/buildings';
import { RoofLayer, heightOf } from '../src/world/RoofLayer';
import { MapRenderer } from '../src/world/MapRenderer';
import { entranceParts, entranceRect } from '../src/world/entrances';
import { signBoard } from '../src/world/EntranceRenderer';
import { FACADES } from '../src/config/facades';
import { T } from '../src/world/tiles';

const SEEDS = [1096, 137, 822, 547801839];
const cities = new Map<number, { map: ReturnType<typeof generateCity>; roofs: RoofLayer }>();
const city = (seed: number) => {
  let c = cities.get(seed);
  if (!c) {
    const map = generateCity(seed);
    cities.set(seed, (c = { map, roofs: new RoofLayer(map, new MapRenderer(map).heights) }));
  }
  return c;
};
const OUT = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

// Генерация четырёх городов — заранее и со своим лимитом: на занятой машине она одна дольше обычных 30 с.
beforeAll(() => {
  for (const seed of SEEDS) city(seed);
}, 180_000);

describe('входы домов видны с улицы', () => {
  test('у каждой входной двери есть рисунок: на фасаде к югу или у края дома с других сторон', () => {
    for (const seed of SEEDS) {
      const { map, roofs } = city(seed);
      const lost: string[] = [];
      let side = 0;
      for (const p of roofs.plans) {
        if (!p.rows.length) continue;
        for (const d of p.b.doors) {
          const seen = d.side === 2
            ? p.runs.some((r) => r.y === d.y && r.doors.some((o) => d.x * map.tileSize < o.x1 && (d.x + 1) * map.tileSize > o.x0))
            : p.entries.some((e) => e.side === d.side && (e.side === 0 ? e.y === d.y && d.x >= e.x && d.x < e.x + e.n : e.x === d.x && d.y >= e.y && d.y < e.y + e.n));
          if (!seen) lost.push(`сид ${seed}, дом ${p.b.id}, дверь ${d.x},${d.y}`);
        }
        side += p.entries.length;
      }
      expect(lost).toEqual([]);
      // Таких домов — большинство: дверь на юг есть только у каждого третьего.
      expect(side).toBeGreaterThan(250);
    }
  });

  test('дом с комнатами, в который можно войти снаружи, без входа не остался', () => {
    for (const seed of SEEDS) {
      const { map, roofs } = city(seed);
      const w = map.width;
      const blind = roofs.plans.filter((p) => p.b.tiles.some((i) => map.tiles[i] === T.INTERIOR) && !p.b.doors.length).filter((p) => p.b.tiles.some((i) => {
        if (map.tiles[i] !== T.DOOR) return false;
        return OUT.some(([dx, dy]) => {
          const j = i + dy * w + dx;
          return roofs.of[j] < 0 && !map.isSolid((i % w) + dx, Math.floor(i / w) + dy);
        });
      }));
      expect(blind.map((p) => `сид ${seed}, дом ${p.b.id} (${p.b.kind}) ${p.b.x0},${p.b.y0}`)).toEqual([]);
    }
  });

  test('вход сбоку — настоящая дверь: перед ней свободная мостовая, ступени не заходят на соседний дом', () => {
    for (const seed of SEEDS) {
      const { map, roofs } = city(seed);
      const ts = map.tileSize;
      const C = FACADES.entry;
      for (const p of roofs.plans) {
        for (const e of p.entries) {
          const where = `сид ${seed}, дом ${p.b.id}, вход ${e.x},${e.y}`;
          const [ox, oy] = OUT[e.side];
          for (let i = 0; i < e.n; i++) {
            const tx = e.x + (e.side === 0 ? i : 0);
            const ty = e.y + (e.side === 0 ? 0 : i);
            expect(map.tileAt(tx, ty), where).toBe(T.DOOR);
            expect(map.isSolid(tx + ox, ty + oy), where).toBe(false);
          }
          expect(entranceParts(e), where).toBeGreaterThanOrEqual(1);
          const [x, y, w, h] = entranceRect(e, ts, -Math.min(e.before, C.wing), 0, e.len + Math.min(e.after, C.wing), C.step);
          for (const [qx, qy] of [[x, y], [x + w - 1, y], [x, y + h - 1], [x + w - 1, y + h - 1]]) expect(roofs.buildingAtPoint(qx, qy), where).toBe(-1);
          // Вывеска — над крышей или на маркизе, а не поверх южного фасада.
          if (e.sign?.inside && e.side !== 0) for (const r of p.runs) if (e.x >= r.x0 && e.x <= r.x1) expect(e.y * ts + e.sign.to, where).toBeLessThanOrEqual((r.y + 1) * ts - heightOf(p.kit, r) + 2);
        }
      }
    }
  });

  test('маркиза и вывеска не накрывают дверей; у каждой лавки со входом сбоку или сзади вывеска есть', () => {
    for (const seed of SEEDS) {
      const { map, roofs } = city(seed);
      const ts = map.tileSize;
      const mute: string[] = [];
      for (const p of roofs.plans) {
        const doors = p.entries.map((e) => ({ e, r: entranceRect(e, ts, 0, -FACADES.entry.over, e.len, FACADES.entry.step) }));
        const clear = ([x, y, w, h]: readonly number[], where: string): void => {
          for (const d of doors) expect(x < d.r[0] + d.r[2] && x + w > d.r[0] && y < d.r[1] + d.r[3] && y + h > d.r[1], where).toBe(false);
        };
        for (const e of p.entries) {
          const where = `сид ${seed}, дом ${p.b.id}, вход ${e.x},${e.y}`;
          for (const [a, b] of e.awning?.spans ?? []) clear(entranceRect(e, ts, a, 0, b, FACADES.entry.awning), where);
          const s = signBoard(e);
          if (s) clear(entranceRect(e, ts, s.u0, s.v0, s.u0 + s.w, s.v0 + s.h), where);
        }
        if (p.sign && p.entries.length && !p.entries.some((e) => signBoard(e))) mute.push(`сид ${seed}, ${p.sign} ${p.entries[0].x},${p.entries[0].y}`);
      }
      expect(mute).toEqual([]);
    }
  });

  test('труба не стоит на двери', () => {
    for (const seed of SEEDS) {
      const { map, roofs } = city(seed);
      const ts = map.tileSize;
      for (const p of roofs.plans) for (const s of p.smoke) for (const e of p.entries) {
        const [x, y, w, h] = entranceRect(e, ts, 0, -FACADES.entry.over, e.len, 0);
        expect(s.x + 4 > x && s.x - 4 < x + w && s.y + FACADES.chimney.h > y && s.y < y + h, `сид ${seed}, дом ${p.b.id}`).toBe(false);
      }
    }
  });
});

describe('казённые здания', () => {
  test('стальные стены Протектората — под крышей здания; логика по-прежнему видит их отдельно', () => {
    for (const seed of SEEDS) {
      const { map, roofs } = city(seed);
      const w = map.width;
      const base = computeBuildings(map);
      expect(base.list.length).toBe(roofs.list.length);
      const steel = roofs.plans.filter((p) => p.kit.family === 'block');
      expect(steel.length).toBeGreaterThanOrEqual(4);
      for (const p of steel) expect(p.kit.roof).toBe('flat');
      for (const b of base.list) {
        // Свои тайлы у здания остались, прибавилась только сталь.
        const now = roofs.list[b.id];
        expect(now.tiles.length).toBeGreaterThanOrEqual(b.tiles.length);
        for (const i of now.tiles.slice(b.tiles.length)) expect(map.tiles[i]).toBe(T.METAL);
        for (const i of b.tiles) if (map.tiles[i] === T.INTERIOR) for (const [dx, dy] of OUT) {
          const j = i + dy * w + dx;
          if (map.tiles[j] === T.METAL) expect(roofs.of[j]).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  test('Управа, тюрьма, академия, склад, больница, ТС, ГЭС, порт и общежития подписаны у входа', () => {
    for (const seed of SEEDS) {
      const { roofs } = city(seed);
      const names = new Set<string>();
      for (const p of roofs.plans) {
        for (const e of p.entries) if (e.sign) names.add(e.sign.text);
        for (const r of p.runs) {
          const s = roofs.spec(p, r);
          if (s.plate) names.add(s.plate);
        }
      }
      for (const n of ['УПРАВА', 'ТЮРЬМА', 'АКАДЕМИЯ', 'СКЛАД', 'БОЛЬНИЦА', 'ТРУДОВОЙ СОЮЗ', 'ГЭС', 'РЕЧНОЙ ПОРТ', 'ОБЩЕЖИТИЕ']) expect(names, `сид ${seed}`).toContain(n);
    }
  });

  test('изгородь, скала, вода и тумба перед домом не вырезают кусок фасада', () => {
    for (const seed of SEEDS) {
      const { map, roofs } = city(seed);
      const bare: string[] = [];
      for (const p of roofs.plans) {
        for (let x = p.b.x0; x <= p.b.x1; x++) {
          let y = p.b.y1;
          while (y >= p.b.y0 && roofs.buildingAt(x, y) !== p.b.id) y--;
          const below = map.tileAt(x, y + 1);
          if (y < p.b.y0 || roofs.buildingAt(x, y + 1) >= 0 || below === T.WALL || below === T.METAL) continue;
          // Выступ стены в один тайл — без фасада: окно туда не влезает.
          const alone = ![-1, 1].some((d) => roofs.buildingAt(x + d, y) === p.b.id && !p.b.tiles.some((i) => i % map.width === x + d && i > (y + 1) * map.width) && roofs.buildingAt(x + d, y + 1) < 0 && map.tileAt(x + d, y + 1) !== T.WALL && map.tileAt(x + d, y + 1) !== T.METAL);
          if (!alone && !p.runs.some((r) => x >= r.x0 && x <= r.x1)) bare.push(`сид ${seed}, дом ${p.b.id}, x ${x}`);
        }
      }
      expect(bare.slice(0, 8)).toEqual([]);
    }
  });
});
