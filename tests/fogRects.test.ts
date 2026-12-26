import { describe, expect, test } from 'vitest';
import { generateCity } from '../src/world/generator/CityGenerator';
import { MapRenderer } from '../src/world/MapRenderer';
import { RoofLayer } from '../src/world/RoofLayer';
import type { View } from '../src/core/Camera';

/** Туман войны ложится прямоугольниками: весь экран, кроме крыш, — ровно по одному разу. */
describe('туман: прямоугольники без крыш', () => {
  const map = generateCity(1096);
  const roofs = new RoofLayer(map, new MapRenderer(map).heights);
  const ts = map.tileSize;

  /** Сколько раз накрыт каждый пиксель экрана. */
  const cover = (v: View): Uint8Array => {
    const out = new Uint8Array(v.width * v.height);
    const r = roofs.fogRects(v);
    for (let i = 0; i < r.length; i += 4) {
      const [x, y, w, h] = [r[i], r[i + 1], r[i + 2], r[i + 3]];
      expect(Number.isInteger(x) && Number.isInteger(y) && w > 0 && h > 0).toBe(true);
      expect(x >= 0 && y >= 0 && x + w <= v.width && y + h <= v.height).toBe(true);
      for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) out[yy * v.width + xx]++;
    }
    return out;
  };

  /** Крыши кадра — прямоугольниками рядов тайлов, как их видит экран. */
  const roofed = (v: View): Uint8Array => {
    const out = new Uint8Array(v.width * v.height);
    for (const p of roofs.plans) {
      if (p.b.id === roofs.cut) continue;
      for (let i = 0; i < p.rows.length; i += 3) {
        const at = (t: number, o: number, most: number) => Math.max(0, Math.min(most, Math.round((t * ts - o) * v.scale)));
        const x0 = at(p.rows[i + 1], v.left, v.width);
        const x1 = at(p.rows[i + 2] + 1, v.left, v.width);
        for (let y = at(p.rows[i], v.top, v.height); y < at(p.rows[i] + 1, v.top, v.height); y++) out.fill(1, y * v.width + x0, y * v.width + x1);
      }
    }
    return out;
  };

  const plaza = map.poisOf('plaza_center')[0];
  const views: [string, View][] = ([[0, 0, 1.5], [137.25, -61.5, 2.25], [-420, 333.3, 3], [900, 640, 1]] as const).map(([dx, dy, scale], i) => [
    `вид ${i + 1}`,
    { left: plaza.x * ts + dx, top: plaza.y * ts + dy, width: 640, height: 400, scale } as View,
  ]);
  // За краем карты туман ложится сплошь.
  views.push(['угол карты', { left: -200, top: -150, width: 640, height: 400, scale: 1.5 } as View]);

  test.each(views)('%s: накрыто всё, кроме крыш, без наложений', (_, v) => {
    const got = cover(v);
    const roof = roofed(v);
    let wrong = 0;
    let holes = 0;
    for (let i = 0; i < got.length; i++) {
      if (got[i] !== (roof[i] ? 0 : 1)) wrong++;
      holes += roof[i];
    }
    expect(wrong).toBe(0);
    if (v.left > 0) expect(holes).toBeGreaterThan(0);
  });

  test('дом в разрезе — под туманом, как улица', () => {
    const v = views[0][1];
    const before = cover(v).reduce((a, b) => a + b, 0);
    const p = roofs.plans.find((o) => o.rows.length && o.b.x0 * ts > v.left && o.b.y0 * ts > v.top && (o.b.x1 + 1) * ts < v.left + v.width / v.scale && (o.b.y1 + 1) * ts < v.top + v.height / v.scale)!;
    expect(p).toBeTruthy();
    roofs.setCut(p.b.id);
    roofs.update(10);
    const after = cover(v).reduce((a, b) => a + b, 0);
    roofs.setCut(-1);
    roofs.update(10);
    expect(after).toBeGreaterThan(before);
  });
});
