import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { buildCordon, type CordonShape } from '../src/systems/cordon';
import { layParts } from '../src/systems/cordonKit';
import { CRIME } from '../src/config/crime';
import { CORDON } from '../src/config/cordon';
import { Rng } from '../src/core/rng';
import { T } from '../src/world/tiles';
import type { Vec2 } from '../src/core/math';

/** Геометрия оцепления (systems/cordon.ts) и что из неё ставят (systems/cordonKit.ts): прямые линии от стены до стены, козлы, стойки, проход. */

const sim = makeSim(12345);
const { map } = sim;
const ts = map.tileSize;
const shape = (): CordonShape => ({ cells: new Set(), outside: [], edge: [], lines: [] });
const tile = (p: Vec2): number => Math.floor(p.y / ts) * map.width + Math.floor(p.x / ts);
const solid = (x: number, y: number): boolean => map.isSolid(Math.floor(x / ts), Math.floor(y / ts));

/** Случайные точки на улицах города. */
function streets(n: number, seed = 5): Vec2[] {
  const rng = new Rng(seed);
  const out: Vec2[] = [];
  while (out.length < n) {
    const tx = Math.floor(rng.range(0, map.width));
    const ty = Math.floor(rng.range(0, map.height));
    if (map.isSolid(tx, ty) || map.levelAt(tx * ts, ty * ts) !== 'city' || !['avenue', 'residential', 'plaza', 'market'].includes(map.zoneAtTile(tx, ty)?.kind ?? '')) continue;
    out.push({ x: (tx + rng.range(0.1, 0.9)) * ts, y: (ty + rng.range(0.1, 0.9)) * ts });
  }
  return out;
}

describe('оцепление', () => {
  test('линии прямые, вдоль осей; концы — у стены или в углу, где сходятся две линии; за каждой — пол снаружи', () => {
    let lines = 0;
    let barriers = 0;
    let corners = 0;
    let walls = 0;
    let inner = 0;
    let other = 0;
    for (const p of streets(250)) {
      const s = shape();
      buildCordon(sim.ctx, [p], CRIME.scene.radius, CRIME.scene, s);
      expect(s.cells.has(tile(p))).toBe(true);
      const ends = s.lines.flatMap((l) => l.pts);
      for (const l of s.lines) {
        lines++;
        if (l.barrier) barriers++;
        expect(l.pts.length).toBe(2);
        const [a, b] = l.pts;
        const flat = a.y === b.y;
        expect(flat || a.x === b.x).toBe(true);
        expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeGreaterThanOrEqual(ts);
        // Середина линии — внутри зоны, по одну из сторон — уже снаружи.
        const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        expect(s.cells.has(tile(m))).toBe(true);
        const out = flat ? [{ x: m.x, y: m.y - ts }, { x: m.x, y: m.y + ts }] : [{ x: m.x - ts, y: m.y }, { x: m.x + ts, y: m.y }];
        expect(out.some((q) => !s.cells.has(tile(q)) && !solid(q.x, q.y))).toBe(true);
        for (const [e, dir] of [[a, -1], [b, 1]] as const) {
          const n = { x: e.x + (flat ? dir * 4 : 0), y: e.y + (flat ? 0 : dir * 4) };
          const door = map.tileAt(Math.floor(n.x / ts), Math.floor(n.y / ts)) === T.DOOR;
          // Угол ограждения: конец — в середине клетки, дальше пол снаружи.
          const corner = ends.filter((q) => q.x === e.x && q.y === e.y).length > 1;
          if (corner) corners++;
          else if (solid(n.x, n.y) || door) walls++;
          // Иначе дальше — клетка зоны (за ней уже стена) или угол со стороной в одну клетку: там линии нет.
          else if (s.cells.has(tile(n))) inner++;
          else other++;
        }
      }
    }
    expect(lines).toBeGreaterThan(200);
    expect(barriers).toBeGreaterThan(40);
    expect(corners).toBeGreaterThan(40);
    expect(walls).toBeGreaterThan(200);
    expect(other / (corners + walls + other)).toBeLessThan(0.12);
    if (process.env.OUT) console.error(`углов ${corners}, у стен ${walls}, внутри ${inner}, прочих ${other}`);
  });

  test('из линий — предметы: козел не больше, чем привезли, не в стене и не друг на друге; у широкой улицы — один проход с конусами', () => {
    const L = CORDON.layout;
    let gates = 0;
    let trestles = 0;
    let pieces = 0;
    let tight = 0;
    for (const p of streets(250, 11)) {
      const s = shape();
      buildCordon(sim.ctx, [p], CRIME.scene.radius, CRIME.scene, s);
      const { pieces: all, spans } = layParts(sim.ctx, s.lines, p, CORDON.cart.load.trestle);
      const heavy = all.filter((q) => q.kind === 'trestle');
      expect(heavy.length).toBeLessThanOrEqual(CORDON.cart.load.trestle);
      trestles += heavy.length;
      for (const q of all) {
        if (q.kind === 'tie') continue;
        pieces++;
        expect(solid(q.x, q.y)).toBe(false);
        for (const o of all) if (o !== q && o.kind !== 'tie' && Math.hypot(o.x - q.x, o.y - q.y) < 7.9) tight++;
      }
      // Лента — только между предметами этого оцепления и не длиннее полутора пролётов.
      for (const w of spans) {
        expect(all.includes(w.a) && all.includes(w.b)).toBe(true);
        expect(Math.hypot(w.a.x - w.b.x, w.a.y - w.b.y)).toBeLessThan(L.stand * 1.5 + L.cones * 4);
      }
      // Проход: у каждого широкого ряда — пара конусов по краям одного просвета.
      const rows = new Map<number, number>();
      for (const q of all) if (q.kind === 'cone') rows.set(q.row, (rows.get(q.row) ?? 0) + 1);
      for (const n of rows.values()) expect(n).toBe(2);
      gates += rows.size;
    }
    expect(gates).toBeGreaterThan(20);
    expect(trestles).toBeGreaterThan(60);
    expect(tight / pieces).toBeLessThan(0.02);
  });

  test('без тележки козел нет — вместо них стойки, лента та же', () => {
    let stands = 0;
    for (const p of streets(80, 11)) {
      const s = shape();
      buildCordon(sim.ctx, [p], CRIME.scene.radius, CRIME.scene, s);
      const light = layParts(sim.ctx, s.lines, p, 0);
      expect(light.pieces.some((q) => q.kind === 'trestle')).toBe(false);
      expect(light.spans.length).toBe(layParts(sim.ctx, s.lines, p, 99).spans.length);
      stands += light.pieces.filter((q) => q.kind === 'stand').length;
    }
    expect(stands).toBeGreaterThan(20);
  });

  test('две зоны задевают друг друга — ограждение общее: между ними линий нет, одну сняли — у другой линии как были', () => {
    sim.war.command.paused = true;
    const scenes = sim.war.scenes;
    const body = (p: Vec2) => ({ x: p.x, y: p.y, faction: 'citizen' as const, profession: null, killer: null, rank: 0, name: 'Тест', until: 1e9, loot: [], pid: -1, t: 0 });
    const key = (s: CordonShape): string => s.lines.map((l) => l.pts.map((e) => `${e.x},${e.y}`).join('-')).sort().join(' ');
    let found = 0;
    // Тела дальше CRIME.scene.merge по прямой, а прямоугольники (со сдвигом сторон) сходятся углом: случай редкий.
    for (const p of streets(6000, 23)) {
      if (found >= 3) break;
      const q = { x: p.x + 158, y: p.y + (found % 2 ? -158 : 158) };
      if (solid(q.x, q.y) || map.tileAt(Math.floor(q.x / ts), Math.floor(q.y / ts)) === T.DOOR) continue;
      const a = scenes.open(body(p), 'civil');
      if (!a) continue;
      const alone = key(a);
      const b = scenes.open(body(q), 'civil');
      if (b && b !== a && [...a.cells].some((t) => b.cells.has(t))) {
        found++;
        // Ни одна линия не проходит целиком внутри обеих зон.
        for (const s of [a, b]) {
          const o = s === a ? b : a;
          for (const l of s.lines) {
            const m = { x: (l.pts[0].x + l.pts[1].x) / 2, y: (l.pts[0].y + l.pts[1].y) / 2 };
            expect(o.cells.has(tile(m))).toBe(false);
          }
        }
        (scenes as unknown as { close(s: unknown): void }).close(b);
        expect(key(a)).toBe(alone);
      }
      scenes.closeAll();
      scenes.list.length = 0;
    }
    expect(found).toBeGreaterThan(0);
  });
});
