import { describe, expect, it } from 'vitest';
import { INTERIOR } from '../src/config/interiorLook';
import { bedOf, type Character } from '../src/entities/Character';
import { computeBuildings } from '../src/world/buildings';
import { furnishMap } from '../src/world/furnish';
import { House } from '../src/world/interior/model';
import { Seating, placesOf, poseFor } from '../src/world/interior/seating';
import { computeWindows } from '../src/world/windows';
import { spawnPopulation } from '../src/systems/Population';
import { makeGameSim } from './simHarness';

describe('люди за казённой мебелью', () => {
  const sim = makeGameSim(1096);
  spawnPopulation(sim.ctx, 40);
  const { map } = sim;
  const windows = computeWindows(map);
  const shop = furnishMap(map);
  const list = computeBuildings(map).list;
  const houseAt = (x: number, y: number) => new House(map, list.find((b) => b.tiles.includes(Math.floor(y / 16) * map.width + Math.floor(x / 16)))!, windows, shop);
  const people = sim.entities.list.filter((c) => !c.isPlayer && c.alive);
  const put = (c: Character, p: { x: number; y: number }) => { c.x = c.prevX = p.x; c.y = c.prevY = p.y; c.wantX = c.wantY = c.gaitVx = c.gaitVy = 0; c.visible = true; c.perch = null; c.asleep = false; c.seated = ''; };
  const run = (S: Seating, who: Character[], H: House, night = false) => { const P = placesOf(H); for (let k = 0; k < 12; k++) S.update(who, () => P, night, 100 + k * 0.05); };

  it('курсанты: на уроке — каждый на своём табурете, ночью — на своей койке', () => {
    const A = sim.ctx.academy!;
    const who = people.slice(0, 12);
    const acts = [['класс', A.seats], ['сон', (A as unknown as { beds: { x: number; y: number }[] }).beds]] as const;
    for (const [act, spots] of acts) {
      const H = houseAt(spots[0].x, spots[0].y);
      const S = new Seating();
      who.forEach((c, i) => { put(c, spots[i]); c.law.phase = 'none'; c.cadet = {} as never; c.brain = { stateName: `курсант · ${act}` } as never; });
      run(S, who, H);
      expect(who.length).toBe(12);
      const at = new Set<string>();
      for (const c of who) {
        const q = c.placed!;
        expect(q, act).toBeTruthy();
        expect(q.pose).toBe(act === 'сон' ? 'lie' : 'sit');
        expect(Math.hypot(q.dx, q.dy)).toBeLessThanOrEqual(INTERIOR.seat.bed);
        at.add(`${Math.round(c.x + q.dx)},${Math.round(c.y + q.dy)}`);
        expect(!!bedOf(c)).toBe(act === 'сон');
      }
      expect(at.size, act).toBe(who.length);
      // Пошли — места свободны, рисунок снова там, где человек.
      for (const c of who) { c.wantX = 100; c.gaitVx = 80; }
      for (let k = 0; k < 30; k++) S.update(who, () => placesOf(H), false, 200 + k * 0.05);
      for (const c of who) expect(c.placed, act).toBeNull();
    }
    for (const c of who) c.cadet = null;
  });

  it('арестанты: ночью каждый на своих нарах, днём сидят почти все; камера Управы — тоже с койкой', () => {
    const cells = sim.law.cells;
    const prison = cells.filter((c) => c.prison);
    expect(prison.length).toBeGreaterThan(0);
    const cell = prison[0];
    const who = people.slice(12, 12 + cell.slots.length);
    expect(who.length).toBe(4);
    const H = houseAt(cell.x, cell.y);
    who.forEach((c, i) => { put(c, cell.slots[i]); c.law.phase = 'jailed'; });
    run(new Seating(), who, H, true);
    expect(who.map((c) => c.placed?.pose)).toEqual(who.map(() => 'lie'));
    expect(new Set(who.map((c) => `${bedOf(c)!.x},${bedOf(c)!.y}`)).size).toBe(who.length);
    let sat = 0;
    let n = 0;
    for (const c of who) for (let t = 0; t < 4000; t += 45) { n++; if (poseFor(c, false, t)) sat++; }
    expect(sat / n).toBeGreaterThan(0.6);
    expect(sat / n).toBeLessThan(0.9);
    const one = cells.find((c) => !c.prison && !c.common)!;
    put(who[0], one);
    run(new Seating(), [who[0]], houseAt(one.x, one.y), true);
    expect(who[0].placed?.pose).toBe('lie');
    for (const c of who) c.law.phase = 'none';
  });

  it('столовая: едоки сидят на скамьях по обе стороны стола; просто прохожий стоит', () => {
    const seats = sim.ctx.shops.seats;
    const who = people.slice(16, 22);
    const H = houseAt(seats[0].x, seats[0].y);
    who.forEach((c, i) => { put(c, seats[i]); c.seated = 'eat'; });
    run(new Seating(), who, H);
    for (const [i, c] of who.entries()) {
      expect(c.placed?.pose).toBe('eat');
      expect(c.placed!.item.kind).toBe('bench');
      // Лицом к своему столу.
      const a = Math.atan2(seats[i].lookY - seats[i].y, seats[i].lookX - seats[i].x);
      expect(Math.cos(c.placed!.angle - a)).toBeGreaterThan(0.5);
    }
    const by = people[25];
    put(by, seats[0]);
    by.brain = null;
    run(new Seating(), [by], H);
    expect(by.placed).toBeNull();
  });
});
