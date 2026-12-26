/** Чемодан приезжего — в руке, а не у ног (src/entities/pixel/bag.ts, docs/entry.md «Приезжие»). */
import { describe, expect, test } from 'vitest';
import { lookCatalog } from '../src/dev/pixelLooks';
import { carryBag } from '../src/entities/pixel/bag';
import { frameGrid, newFrame, type PixelFrame } from '../src/entities/pixel/pixelPawn';
import { PIXEL } from '../src/config/pixelPawns';
import type { PawnDir } from '../src/entities/PawnRenderer';

const SKIN = '#e0b090';
const VIEWS: readonly [PawnDir, number][] = [['E', 0], ['S', 1], ['S', 0], ['S', -1], ['W', 0], ['N', -1], ['N', 0], ['N', 1]];
const at = (dir: PawnDir, turn: number, more: Partial<PixelFrame> = {}): PixelFrame => ({ ...newFrame(), dir, turn, ...more });
const hand = (x: number) => ({ x, y: 15, color: SKIN });

describe('чемодан', () => {
  test('стоит и идёт, со всех сторон: рука держит ручку, чемодан не на земле и нарисован', () => {
    const look = lookCatalog().find((e) => e.look.faction === 'citizen')!.look;
    for (const [dir, turn] of VIEWS) for (const legs of ['stand', 'walk', 'run'] as const) for (const phase of [0, 0.25, 0.75]) {
      const f = at(dir, turn, { legs });
      const name = `${dir}${turn} ${legs} ${phase}`;
      expect(carryBag(f, 1, SKIN, legs !== 'stand', phase, false), name).toBe('hand');
      const b = f.bag!;
      const h = f.hands[0];
      // Кисть — над серединой чемодана, вплотную к верху.
      expect(Math.abs(b.x + b.w / 2 - h.x), name).toBeLessThanOrEqual(3);
      expect(b.y - h.y, name).toBe(1);
      expect(b.y + b.h, name).toBeLessThan(PIXEL.ground);
      const g = frameGrid(look, f);
      let own = 0;
      for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) if (g.px(x, y)?.toLowerCase() === b.color.toLowerCase()) own++;
      expect(own, name).toBeGreaterThan(8);
    }
  });

  test('одна рука занята — чемодан в другой; обе за делом — у ног; жест или шаг — в руке', () => {
    for (const [dir, turn] of VIEWS) {
      const one = at(dir, turn, { hands: [hand(10)] });
      expect(carryBag(one, 2, SKIN, false, 0, false)).toBe('hand');
      expect(new Set(one.hands.map((h) => h.arm)).size).toBe(2);
      expect(carryBag(at(dir, turn, { hands: [hand(10), hand(15)] }), 2, SKIN, false, 0, false, true)).toBe('ground');
      expect(carryBag(at(dir, turn, { hands: [hand(10), hand(15)] }), 2, SKIN, false, 0, false)).toBe('hand');
      expect(carryBag(at(dir, turn, { legs: 'walk', hands: [hand(10), hand(15)] }), 2, SKIN, true, 0, false, true)).toBe('hand');
    }
  });

  test('сидит — у ног; в наручниках — забрал караул', () => {
    expect(carryBag(at('S', 0, { legs: 'sit' }), 1, SKIN, false, 0, false)).toBe('ground');
    expect(carryBag(at('S', 0, { legs: 'walk' }), 1, SKIN, true, 0, true)).toBe('none');
  });
});
