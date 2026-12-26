import { describe, expect, test } from 'vitest';
import { drawBoom } from '../src/world/EntryView';
import { drawVehicle } from '../src/world/entryVehicles';

/**
 * Рисунок предметов КПП. Предметы и люди рисуются вперемешку по глубине: предмет, который не вернул оси холста,
 * уводит с экрана следующего за ним человека — остаются тень и табличка.
 */
type M = [number, number, number, number, number, number];
const I: M = [1, 0, 0, 1, 0, 0];

/** Холст, который ничего не рисует, но помнит оси, прозрачность и стопку save/restore. */
function spy() {
  let m = I;
  let alpha = 1;
  const stack: [M, number][] = [];
  const mul = (b: M): void => {
    const [a0, b0, c0, d0, e0, f0] = m;
    m = [a0 * b[0] + c0 * b[1], b0 * b[0] + d0 * b[1], a0 * b[2] + c0 * b[3], b0 * b[2] + d0 * b[3], a0 * b[4] + c0 * b[5] + e0, b0 * b[4] + d0 * b[5] + f0];
  };
  const own: Record<string, unknown> = {
    save: () => stack.push([m, alpha]),
    restore: () => { if (stack.length) [m, alpha] = stack.pop()!; },
    setTransform: (...a: number[]) => { m = a as M; },
    resetTransform: () => { m = I; },
    translate: (x: number, y: number) => mul([1, 0, 0, 1, x, y]),
    scale: (x: number, y: number) => mul([x, 0, 0, y, 0, 0]),
    rotate: (a: number) => mul([Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]),
    transform: (...a: number[]) => mul(a as M),
    measureText: () => ({ width: 10 }),
  };
  const ctx = new Proxy(own, {
    get: (o, k) => (k === 'globalAlpha' ? alpha : k in o ? o[k as string] : () => ({ addColorStop: () => {} })),
    set: (o, k, v) => { if (k === 'globalAlpha') alpha = v as number; else o[k as string] = v; return true; },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, state: () => ({ m, alpha, depth: stack.length }) };
}

const clean = { m: I, alpha: 1, depth: 0 };
const view = { left: 120, top: 40, scale: 3, width: 1600, height: 900 } as never;

describe('предмет возвращает холст, как взял', () => {
  test('шлагбаум: опущен, на ходу, поднят; вдоль и поперёк дороги', () => {
    for (const down of [true, false]) for (const a of [0, 0.7, 1.4]) {
      const s = spy();
      drawBoom(s.ctx, view, 300, 200, 64, down, a);
      expect(s.state(), `down ${down}, угол ${a}`).toEqual(clean);
    }
  });

  test('автобус и грузовик под любым углом, днём и ночью', () => {
    for (const kind of ['bus', 'truck'] as const) for (const ang of [0, 0.6, Math.PI / 2, 3]) for (const on of [true, false]) {
      const s = spy();
      drawVehicle(s.ctx, view, { kind, x: 300, y: 200, ang, state: 'parked' } as never, { x: 250, y: 100 }, on, on);
      expect(s.state(), `${kind}, угол ${ang}`).toEqual(clean);
    }
  });
});
