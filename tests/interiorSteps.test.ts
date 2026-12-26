import { describe, expect, it } from 'vitest';
import { computeBuildings } from '../src/world/buildings';
import { furnishMap } from '../src/world/furnish';
import { generateCity } from '../src/world/generator/CityGenerator';
import { houseSteps } from '../src/world/interior/house';
import { Known } from '../src/world/interior/known';
import { House, joined, type Ctx, type Rect } from '../src/world/interior/model';
import { planSteps } from '../src/world/interior/plan';
import { computeWindows } from '../src/world/windows';

/** Холст-протокол: что, чем и где рисовали. */
function recorder(): { g: Ctx; log: string[] } {
  const log: string[] = [];
  const o: Record<string, unknown> = {};
  let n = 0;
  const g = new Proxy(o, {
    get: (_, k) => (k in o ? o[k as string] : (...a: unknown[]) => {
      log.push(`${String(k)}(${a.map((x) => (typeof x === 'object' ? '·' : x)).join()})`);
      const id = `краска${n++}`;
      return String(k).startsWith('create') ? { addColorStop: (...s: unknown[]) => { log.push(`${id} ${s.join()}`); } } : undefined;
    }),
    set: (_, k, v) => { o[k as string] = v; log.push(`${String(k)}=${typeof v === 'object' ? '·' : v}`); return true; },
  });
  return { g: g as unknown as Ctx, log };
}

describe('дом рисуется по кусочку', () => {
  const map = generateCity(1096);
  const windows = computeWindows(map);
  const shop = furnishMap(map);
  const list = computeBuildings(map).list;
  const pick = (kind: string, n: number) => list.filter((b) => b.kind === kind).slice(0, n).map((b) => new House(map, b, windows, shop));
  const houses = [...pick('house', 12), ...pick('civic', 12), ...pick('dorm', 2), ...pick('shop', 3), ...pick('villa', 1)];

  it('кусками вперемешку с другим домом — тот же рисунок, что за один раз', () => {
    for (const steps of [houseSteps, planSteps]) {
      const whole = houses.map((H) => { const r = recorder(); let n = 0; for (const _ of steps(r.g, H)) n++; expect(n, `дом ${H.b.id}`).toBeGreaterThan(2); return r.log; });
      const mixed = houses.map((H) => { const r = recorder(); return { log: r.log, it: steps(r.g, H) }; });
      // По куску на каждый дом по очереди: кисть (paint.ts) всякий раз остаётся от чужого ремонта.
      for (let left = mixed.length; left > 0;) { left = 0; for (const m of mixed) if (!m.it.next().done) left++; }
      mixed.forEach((m, k) => { expect(m.log.length).toBe(whole[k].length); const at = m.log.findIndex((s, q) => s !== whole[k][q]); expect(at, `дом ${houses[k].b.id}: ${m.log[at]} вместо ${whole[k][at]}`).toBe(-1); });
    }
  });

  it('клетки пола складываются в крупные куски без щелей и нахлёста', () => {
    for (const H of houses) {
      const rects: Rect[] = [...H.cells()].filter(([, , c]) => c !== 'wall').map(([x, y]) => H.floorRect(x, y, false));
      const big = joined(rects);
      const area = (l: readonly Rect[]) => l.reduce((s, r) => s + r.w * r.h, 0);
      expect(area(big)).toBeCloseTo(area(rects), 3);
      expect(big.length).toBeLessThan(Math.max(8, rects.length / 3));
      for (const r of rects) expect(big.some((q) => r.x >= q.x - 0.01 && r.y >= q.y - 0.01 && r.x + r.w <= q.x + q.w + 0.01 && r.y + r.h <= q.y + q.h + 0.01)).toBe(true);
    }
  });

  it('виденное: пока в комнату только заглянул — чертёж, увидел большую часть — вся комната до середины стен', () => {
    const H = houses.find((q) => q.b.kind === 'house' && q.rooms.length > 3)!;
    const K = new Known(H);
    const rgba = new Uint8ClampedArray(K.w * K.h * 4);
    const explored = new Uint8Array(map.width * map.height);
    const at = (x: number, y: number, i = 0, j = 0) => rgba[(((y - H.b.y0) * 2 + j) * K.w + (x - H.b.x0) * 2 + i) * 4 + 3];
    expect(K.update(explored, rgba)).toBe(true);
    const r = H.rooms.reduce((a, b) => (b.area > a.area ? b : a));
    expect(at(r.x, r.y)).toBe(255);
    explored[r.y * map.width + r.x] = 1;
    K.update(explored, rgba);
    expect(at(r.x, r.y)).toBe(255);
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) explored[y * map.width + x] = 1;
    expect(K.update(explored, rgba)).toBe(true);
    for (const [x, y] of [[r.x, r.y], [r.x + r.w - 1, r.y + r.h - 1]]) expect(at(x, y)).toBe(0);
    // Стена к соседям: ближняя половина знакома, дальняя — нет.
    const x = [...Array(r.w).keys()].map((k) => r.x + k).find((q) => H.cell(q, r.y - 1) === 'wall' && H.cell(q, r.y - 2) === 'floor');
    if (x !== undefined) { expect(at(x, r.y - 1, 0, 1)).toBe(0); expect(at(x, r.y - 1, 0, 0)).toBe(255); }
    expect(K.update(explored, rgba)).toBe(false);
  });
});
