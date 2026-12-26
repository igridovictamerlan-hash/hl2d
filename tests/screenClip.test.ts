import { describe, expect, it } from 'vitest';
import { arcOnScreen, clipToScreen, convexRun, seg } from '../src/entities/screenClip';

describe('отсечение краем экрана', () => {
  it('линия внутри — как была, длинная — до края, мимо — не рисуется', () => {
    expect(clipToScreen(10, 10, 50, 40, 100, 80, 0)).toBe(true);
    expect(seg).toEqual({ x0: 10, y0: 10, x1: 50, y1: 40 });
    expect(clipToScreen(50, 40, 5050, 40, 100, 80, 2)).toBe(true);
    expect(seg.x1).toBeCloseTo(102);
    expect(seg.y1).toBeCloseTo(40);
    expect(clipToScreen(-50, -10, 300, -10, 100, 80, 2)).toBe(false);
    expect(clipToScreen(-60, 40, 40, -60, 100, 80, 0)).toBe(false);
  });

  it('веер лучей режется на выпуклые куски', () => {
    const step = 0.02;
    // Ровная дуга и прямая стена — один кусок; за углом стены луч уходит вдаль — новый.
    expect(convexRun([100, 100, 100, 100, 100], 0, 4, step)).toBe(4);
    expect(convexRun([0, 1, 2, 3, 4].map((k) => 50 / Math.cos(k * step)), 0, 4, step)).toBe(4);
    const d = [50, 50, 50, 200, 200, 200];
    const cuts: number[] = [];
    for (let k = 0; k < 5; ) cuts.push((k = convexRun(d, k, 5, step)));
    expect(cuts).toEqual([2, 5]);
    expect(convexRun([0, 0, 0], 0, 2, step)).toBeGreaterThan(0);
  });

  it('дуга: видна хоть точкой — рисуется, далеко за краем — нет', () => {
    const seen = (r: number, a0: number, a1: number) => arcOnScreen(50, 40, r, a0, a1, 100, 80, 0);
    expect(seen(30, -0.1, 0.1)).toBe(true);
    expect(seen(900, -0.1, 0.1)).toBe(false);
    // Любая дуга, у которой есть точка на экране, признана видимой.
    for (let r = 10; r < 120; r += 7)
      for (let a = -3; a < 3; a += 0.31) {
        let on = false;
        for (let t = 0; t <= 200; t++) {
          const q = a + (0.9 * t) / 200;
          const [x, y] = [50 + Math.cos(q) * r, 40 + Math.sin(q) * r];
          on ||= x >= 0 && x <= 100 && y >= 0 && y <= 80;
        }
        if (on) expect(seen(r, a, a + 0.9)).toBe(true);
      }
  });
});
