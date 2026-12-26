import { describe, expect, it } from 'vitest';
import { generateCity, setTavernBuilding } from '../src/world/generator/CityGenerator';
import { planBar } from '../src/world/generator/tavern';
import { planReachable } from '../src/world/generator/interiors';
import { bar } from './barSim';
import { makeSim } from './simHarness';
import { TAVERN } from '../src/config/tavern';
import { points } from '../src/systems/TavernPlayer';
import { NavGrid } from '../src/world/NavGrid';

describe('Бар «Перекат»', () => {
  it('стоит в каждом городе: места доступны, город вокруг не сдвинулся ни на тайл', () => {
    for (const seed of [137, 822, 1096]) {
      setTavernBuilding(false);
      const was = generateCity(seed);
      setTavernBuilding(true);
      const m = generateCity(seed);
      const f = m.poisOf('facade').find((q) => q.sub === 'bar')!;
      expect(f, `сид ${seed}`).toBeTruthy();
      // Изменились только участки снесённых домов.
      const houses = was.poisOf('facade').filter((h) => !m.poisOf('facade').some((q) => q.x === h.x && q.y === h.y && q.w === h.w && q.h === h.h && q.use === h.use));
      // Дома просторного города велики: бару хватает и одного.
      expect(houses.length).toBeGreaterThanOrEqual(1);
      expect(houses.length).toBeLessThanOrEqual(3);
      let out = 0;
      for (let i = 0; i < m.tiles.length; i++) {
        if (m.tiles[i] === was.tiles[i]) continue;
        const x = i % m.width;
        const y = Math.floor(i / m.width);
        if (!houses.some((h) => x >= h.x && y >= h.y && x < h.x + h.w! && y < h.y + h.h!)) out++;
      }
      expect(out).toBe(0);
      const nav = new NavGrid(m);
      expect(m.poisOf('bar_seat').length).toBeGreaterThanOrEqual(8);
      for (const q of [...m.poisOf('bar_seat'), ...m.poisOf('bar_spot')]) expect(nav.isWalkable(q.x, q.y), `${q.type} ${q.sub}`).toBe(true);
      expect(m.poisOf('home').some((h) => h.x >= f.x && h.x < f.x + f.w! && h.y >= f.y && h.y < f.y + f.h!)).toBe(false);
    }
  });

  it('любой план зала проходим: от двери до каждого места', () => {
    let n = 0;
    for (let W = 15; W <= 25; W++) {
      for (let D = 6; D <= 9; D++) {
        const p = planBar(W, D, [2, W >> 1, W - 4], W * 100 + D);
        if (!p) continue;
        n++;
        expect(planReachable(p.cells, W, D, p.door, [...p.seats, ...p.spots])).toBe(true);
        expect(p.fixtures.some((f) => f.kind === 'counter')).toBe(true);
      }
    }
    expect(n).toBeGreaterThan(35);
  });

  it('гости сидят, пьют за деньги и хмелеют; сумма токенов сходится', () => {
    const { T, people, run, ctx } = bar();
    expect(T.guests.size).toBeGreaterThanOrEqual(12);
    run(50);
    expect(T.stats.drinks).toBeGreaterThan(people.length);
    expect(people.some((c) => c.drunk > 0.3)).toBe(true);
    expect(T.till.money).toBeGreaterThan(0);
    expect(ctx.ledger.drift).toBe(0);
  });

  it('житель сам доходит до стойки, заказывает и садится', () => {
    const { T, people, run } = bar(2);
    const c = people[0];
    T.drop(T.guestOf(c)!);
    const o = T.spots.outside!;
    c.x = c.prevX = o.x;
    c.y = c.prevY = o.y + 120;
    const money = c.money;
    const g = T.join(c, 'worker')!;
    expect(run(40, () => g.phase === 'stay' && g.there && g.drinks > 0)).toBe(true);
    expect(T.inside(c)).toBe(true);
    expect(c.money).toBeLessThan(money);
  });

  it('драка двоих расходится на зал и кончается; никто не погиб', () => {
    const { T, people, run } = bar(14);
    for (const c of people) c.drunk = 0.8;
    T.fight.start(people[0], people[1]);
    expect(T.fight.active).toBe(true);
    expect(run(90, () => !T.fight.active)).toBe(true);
    expect(T.fight.stats.biggest).toBeGreaterThan(2);
    expect(T.fight.stats.joined).toBeGreaterThan(0);
    expect(T.fight.stats.chairs).toBeGreaterThan(0);
    expect(people.every((c) => c.alive && !c.downed)).toBe(true);
  });

  it('вышибала выкидывает за дверь', () => {
    const { T, people, run } = bar(4);
    const c = people[0];
    T.fight.evict(T.guestOf(c)!);
    expect(run(35, () => T.fight.stats.thrown > 0)).toBe(true);
    run(2);
    expect(T.inside(c)).toBe(false);
    expect(T.guestOf(T.staffer('bouncer')!.c)).toBeTruthy();
  });

  it('каждую сценку можно сыграть до конца', () => {
    for (const k of ['toast', 'round', 'arm', 'dance', 'song', 'beg', 'bump', 'steal', 'boast'] as const) {
      const { T, people, run, ctx } = bar(10);
      people.forEach((c, i) => {
        c.drunk = 0.5;
        const g = T.guestOf(c)!;
        g.sips = Math.max(g.sips, 3);
        if (i === 0) {
          g.cls = k === 'steal' ? 'thief' : k === 'round' ? 'rich' : 'poor';
          ctx.ledger.set(c, k === 'round' ? 90 : 6, 'role');
        }
      });
      expect(T.scenes.start(k), k).toBeTruthy();
      expect(run(60, () => !T.scenes.live.some((s) => s.kind === k)), k).toBe(true);
      expect(ctx.ledger.drift).toBe(0);
    }
  });

  it('разные банды в баре стволов не достают', () => {
    const { T, people, ctx } = bar(2);
    const [a, b] = people;
    a.gang = 0;
    b.gang = 1;
    (ctx.gangs as unknown as { feuding(x: number, y: number): boolean }).feuding = () => true;
    expect(ctx.combat.isHostile(a, b)).toBe(false);
    a.x = T.hall.x - 600;
    b.x = T.hall.x - 620;
    expect(ctx.combat.isHostile(a, b)).toBe(true);
  });

  it('игрок: выпил — захмелел и заплатил, угостил зал, перепил — очнулся в переулке', () => {
    const { T, p, run, ctx } = bar(8);
    const s = T.seats.find((q) => q.kind === 'stool')!;
    if (s.taken) T.leave(T.guestOf(s.taken)!);
    p.x = p.prevX = s.x;
    p.y = p.prevY = s.y;
    expect(T.use(p)?.panel).toBe('bar');
    expect(T.player.buy(p, 'beer')).toBeNull();
    expect(p.money).toBe(97);
    expect(p.drunk).toBeGreaterThan(0.1);
    const n = T.player.treatPrice;
    expect(n).toBeGreaterThan(10);
    expect(T.player.treat(p)).toBeNull();
    p.drunk = 1;
    run(8);
    expect(T.player.stats.blackouts).toBe(1);
    expect(T.inside(p, 100)).toBe(false);
    expect(p.drunk).toBeLessThan(0.6);
    expect(ctx.ledger.drift).toBe(0);
  });

  it('армрестлинг: жмёт E — победил и забрал ставку; не жмёт — проиграл', () => {
    for (const push of [true, false]) {
      const { T, p, run } = bar(8);
      const s = T.seats.find((q) => q.kind === 'arm' && !q.taken)!;
      p.x = p.prevX = s.x;
      p.y = p.prevY = s.y;
      expect(T.use(p)?.panel).toBe('arm');
      const money = p.money;
      expect(T.player.startArm(p, 10)).toBeNull();
      expect(run(20, () => !!T.player.arm?.started)).toBe(true);
      let i = 0;
      run(30, () => {
        if (push && ++i % 6 === 0) T.use(p);
        return !T.player.arm;
      });
      expect(p.money).toBe(money + (push ? 10 : -10));
    }
  });

  it('очко: счёт карт, раздача и расчёт через счета', () => {
    expect(points([{ rank: 'Т', suit: 0 }, { rank: 'Т', suit: 1 }])).toBe(21);
    expect(points([{ rank: 'К', suit: 0 }, { rank: '7', suit: 1 }, { rank: '10', suit: 2 }])).toBe(21);
    const { T, p, people, ctx } = bar(8);
    const seats = T.seats.filter((q) => q.kind === 'cards');
    // Карточный стол — пустой.
    for (const q of seats) if (q.taken) T.leave(T.guestOf(q.taken)!);
    // За стол — двоих гостей.
    for (const [i, s] of seats.slice(0, 2).entries()) {
      const g = T.guestOf(people[i])!;
      T.release(g);
      if (s.taken) T.release(T.guestOf(s.taken)!);
      s.taken = g.c;
      g.seat = s;
      g.c.x = s.x;
      g.c.y = s.y;
      T.send(g, s, s.look, 'cards');
      g.there = true;
      g.busy = false;
      // Собирался уходить или прикорнул — всё равно садится играть.
      g.phase = 'stay';
      g.nap = 0;
    }
    const s = seats.find((q) => !q.taken)!;
    p.x = p.prevX = s.x;
    p.y = p.prevY = s.y;
    expect(T.player.openCards(p)).toBeNull();
    for (let k = 0; k < 12 && T.player.cards; k++) {
      const before = p.money;
      T.player.deal(p, 5);
      const g = T.player.cards;
      if (!g) break;
      if (g.phase === 'play') T.player.enough(p);
      expect(p.money - before).toBe(g.result * 5);
      if (!T.player.cards) break;
    }
    expect(ctx.ledger.drift).toBe(0);
  });

  it('задира: O — драка, E — откупился', () => {
    const { T, p, people } = bar(6);
    const d = T.freeFloor(T.middle)!;
    p.x = p.prevX = d.x;
    p.y = p.prevY = d.y;
    const by = people[0];
    by.x = d.x + 20;
    by.y = d.y;
    T.player.offer = { by, n: 5 };
    expect(T.use(p)?.text).toContain('5');
    expect(p.money).toBe(95);
    T.player.offer = { by, n: 5 };
    expect(T.player.refuse(p)).toBe(true);
    expect(T.fight.active).toBe(true);
  });

  it('город без бара: система молчит', () => {
    const sim = makeSim(1096);
    expect(sim.ctx.tavern.present).toBe(false);
    for (let i = 0; i < 60; i++) sim.step(1 / 60);
    expect(sim.ctx.tavern.guests.size).toBe(0);
    expect(TAVERN.drinks.length).toBeGreaterThan(3);
  });
});
