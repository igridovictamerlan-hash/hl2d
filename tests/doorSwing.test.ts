import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { DoorSwing } from '../src/world/DoorSwing';
import { leafWidth, type FacadeDoor } from '../src/world/FacadeRenderer';
import { DOOR_LOOK } from '../src/config/doorLook';
import type { DoorGroup } from '../src/systems/DoorSystem';

const sim = makeSim(12345);
const flat = sim.doors.groups.find((g) => g.bounds.x1 > g.bounds.x0 && g.bounds.y1 === g.bounds.y0)!;
const tall = sim.doors.groups.find((g) => g.bounds.y1 > g.bounds.y0 && g.bounds.x1 === g.bounds.x0)!;
/** Дверь g на 60 кадрах в секунду от from до to. */
function run(s: DoorSwing, g: DoorGroup, from: number, to: number): number[] {
  const out: number[] = [];
  for (let t = from; t <= to + 1e-9; t += 1 / 60) out.push(s.at(g, t).open);
  return out;
}

describe('двери открываются плавно', () => {
  test('ход без скачков, до конца и обратно — за отведённое время', () => {
    const s = new DoorSwing(sim.doors, () => false);
    flat.closed = true;
    expect(run(s, flat, 0, 0.2).every((v) => v === 0)).toBe(true);
    flat.closed = false;
    const open = run(s, flat, 0.2 + 1 / 60, 0.2 + DOOR_LOOK.open.wood + 0.1);
    for (let i = 1; i < open.length; i++) {
      expect(open[i]).toBeGreaterThanOrEqual(open[i - 1]);
      expect(open[i] - open[i - 1]).toBeLessThan(0.16);
    }
    expect(open.at(-1)).toBe(1);
    flat.closed = true;
    const close = run(s, flat, 0.6, 0.6 + DOOR_LOOK.close.wood + 0.1);
    expect(close[2]).toBeGreaterThan(0.8);
    expect(close.at(-1)).toBe(0);
  });

  test('распахивается от вошедшего', () => {
    for (const [g, axis] of [[flat, 'y'], [tall, 'x']] as const) for (const from of [-1, 1]) {
      const s = new DoorSwing(sim.doors, () => false);
      s.who = () => ({ x: g.x + (axis === 'x' ? from * 20 : 0), y: g.y + (axis === 'y' ? from * 20 : 0) });
      g.closed = true;
      s.at(g, 0);
      g.closed = false;
      s.at(g, 0.05);
      expect(s.at(g, 0.1).side, `${axis} ${from}`).toBe(-from);
      g.closed = true;
    }
  });

  test('не видели — застаём в конечном положении', () => {
    const s = new DoorSwing(sim.doors, () => false);
    flat.closed = false;
    expect(s.at(flat, 100).open).toBe(1);
    flat.closed = true;
    expect(s.at(flat, 200).open).toBe(0);
  });

  test('ход створки не трогает саму дверь: проход и обзор решает DoorSystem', () => {
    const s = new DoorSwing(sim.doors, () => true);
    flat.closed = false;
    const before = sim.doors.groups.map((g) => [g.closed, g.locked, g.barred].join());
    for (const g of sim.doors.groups) s.at(g, 1);
    expect(sim.doors.groups.map((g) => [g.closed, g.locked, g.barred].join())).toEqual(before);
    flat.closed = true;
  });

  test('створка фасада: закрыта — половина проёма, распахнута — тонкая кромка', () => {
    const d = { x0: 0, x1: 32, lx0: 5, lx1: 27, top: 0, bottom: 34, glass: false, color: '#444' } as FacadeDoor;
    expect(leafWidth(d, 0)).toBe(11);
    expect(leafWidth(d, 1)).toBe(DOOR_LOOK.facade.thin);
    expect(leafWidth(d, 0.5)).toBeLessThan(11);
  });
});
