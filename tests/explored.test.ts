import { describe, expect, test } from 'vitest';
import { emptyBox, markSeen } from '../src/world/explored';

/** Лучи из (cx, cy) на четыре стороны длиной len px — как концы лучей области видимости. */
function cross(cx: number, cy: number, len: number): number[] {
  return [cx + len, cy, cx, cy + len, cx - len, cy, cx, cy - len];
}

describe('память тумана войны: увиденное', () => {
  const W = 40;
  const H = 20;
  const TS = 16;

  test('лучи отмечают тайлы до доли радиуса и расширяют рамку изменений', () => {
    const ex = new Uint8Array(W * H);
    const box = emptyBox({ x0: 0, y0: 0, x1: 0, y1: 0 });
    // Центр тайла (10, 10); лучи по 200 px, отмечается до 80 px — 5 тайлов в каждую сторону.
    const cx = 10 * TS + 8;
    const cy = 10 * TS + 8;
    expect(markSeen(ex, W, H, TS, W, cross(cx, cy, 200), cx, cy, 80, 8, box)).toBe(true);
    expect(ex[10 * W + 10]).toBe(1);
    expect(ex[10 * W + 15]).toBe(1);
    expect(ex[10 * W + 16]).toBe(0);
    expect(ex[10 * W + 5]).toBe(1);
    expect(ex[5 * W + 10]).toBe(1);
    expect(ex[15 * W + 10]).toBe(1);
    // По диагонали лучей нет — не отмечено.
    expect(ex[12 * W + 12]).toBe(0);
    expect(box).toEqual({ x0: 5, y0: 5, x1: 15, y1: 15 });
  });

  test('короткий луч (стена рядом) — отмечено только до стены', () => {
    const ex = new Uint8Array(W * H);
    const box = emptyBox({ x0: 0, y0: 0, x1: 0, y1: 0 });
    const cx = 10 * TS + 8;
    const cy = 10 * TS + 8;
    // Вправо луч упёрся в стену через 2 тайла.
    markSeen(ex, W, H, TS, W, [cx + 2 * TS, cy], cx, cy, 400, 8, box);
    expect(ex[10 * W + 12]).toBe(1);
    expect(ex[10 * W + 13]).toBe(0);
  });

  test('канализация справа (x ≥ maxX) и край карты не отмечаются; второй раз — ничего нового', () => {
    const ex = new Uint8Array(W * H);
    const box = emptyBox({ x0: 0, y0: 0, x1: 0, y1: 0 });
    const cx = 18 * TS + 8;
    const cy = 1 * TS + 8;
    expect(markSeen(ex, W, H, TS, 20, cross(cx, cy, 200), cx, cy, 200, 8, box)).toBe(true);
    for (let y = 0; y < H; y++) for (let x = 20; x < W; x++) expect(ex[y * W + x]).toBe(0);
    expect(ex[1 * W + 19]).toBe(1);
    expect(box.x1).toBe(19);
    expect(box.y0).toBe(0);
    const again = emptyBox({ x0: 0, y0: 0, x1: 0, y1: 0 });
    expect(markSeen(ex, W, H, TS, 20, cross(cx, cy, 200), cx, cy, 200, 8, again)).toBe(false);
    expect(again.x1).toBeLessThan(again.x0);
  });
});
