/** Домашние дела: уборка, стирка, ремонт, уют (docs/households.md). */
import { beforeEach, describe, expect, test } from 'vitest';
import { HOME_CARE } from '../src/config/homeMarket';
import { LIGHTING } from '../src/config/lighting';
import type { Character } from '../src/entities/Character';
import { clock, family, player, town, wait, type Sim } from './homeKit';

describe('домашние дела', () => {
  let sim: Sim;
  let m: readonly Character[];
  beforeEach(() => {
    sim = town(7);
    m = family(sim, (q) => sim.ctx.households.of(q[0].home)!.wealth === 'common');
  }, 120000);

  test('сор, бельё и поломки копятся, пока дома живут; жильцы убирают, стирают, чинят за свои', () => {
    const { homeCare: H, furnishings: F, ledger } = sim.ctx;
    const home = m[0].home;
    const c = m[0];
    wait(sim, LIGHTING.dayLength * 2);
    expect(H.litterOf(home).length).toBeGreaterThan(0);
    expect(H.litterOf(home).length).toBeLessThanOrEqual(HOME_CARE.mess.max);
    expect(H.dirty(home)).toBe(true);
    const stove = F.itemsOf(home).find((o) => o.def.use === 'cook')!;
    stove.broken = true;
    ledger.set(c, 60, 'start');
    const bad = H.comfort(home);
    const [m0, all] = [c.money + sim.ctx.households.savings(c), new Set<string>()];
    for (let k = 0; k < 400; k++) {
      const q = H.chore(c);
      if (!q) continue;
      all.add(q.act);
      H.done(c, q);
    }
    expect([...all].sort()).toEqual(['laundry', 'mend', 'tidy']);
    expect(H.litterOf(home).length).toBe(0);
    expect(H.dirty(home)).toBe(false);
    expect(F.itemsOf(home).some((o) => o.broken)).toBe(false);
    expect(c.money + sim.ctx.households.savings(c)).toBeLessThan(m0);
    expect(H.comfort(home)).toBeGreaterThan(bad);
    // Пустой дом не мусорит и не ломается.
    const empty = sim.ctx.housing.dwellings.find((d) => sim.ctx.households.vacant(d) && F.itemsOf(d.id).length)!;
    expect(H.litterOf(empty.id).length).toBe(0);
    expect(F.itemsOf(empty.id).some((o) => o.broken)).toBe(false);
    expect(ledger.drift).toBeCloseTo(0, 5);
  });

  test('уют — утренняя мысль; на сломанной плите не готовят', () => {
    const { homeCare: H, furnishings: F, relations } = sim.ctx;
    const c = m[0];
    H.forget(c.home);
    for (const o of F.itemsOf(c.home)) o.broken = !!HOME_CARE.breaks.cost[o.kind];
    H.setState(c.home, HOME_CARE.mess.max, 2);
    const mood = relations.mood(c);
    H.woke(c);
    expect(relations.mood(c)).toBeLessThan(mood);
  });

  test('игрок у себя: метёт, стирает, чинит (E), отдыхает быстрее в уютном доме', () => {
    const { ctx } = sim;
    const { homeCare: H, furnishings: F, homeMarket: M, households } = ctx;
    const w = player(sim);
    ctx.housing.house(w.p);
    households.update(1);
    clock(sim, 11);
    w.money(500);
    M.move([w.p], ctx.housing.dwellings.find((d) => households.vacant(d) && d.kind === 'house' && F.itemsOf(d.id).some((o) => o.def.use === 'wash'))!, false);
    const home = w.p.home;
    H.setState(home, 1, 1.5);
    const heap = H.litterOf(home)[0];
    w.at(heap.x, heap.y);
    expect(w.hint()).toBe(HOME_CARE.text.tidyHint);
    expect(w.e()).toContain('Прибрались');
    expect(H.litterOf(home).length).toBe(0);
    const sink = F.itemsOf(home).find((o) => o.def.use === 'wash')!;
    w.to(sink);
    expect(w.hint()).toBe(HOME_CARE.text.laundryHint);
    w.p.bloodyUntil = 1e9;
    expect(w.e()).toContain('Без мыла');
    expect(w.p.bloodyUntil).toBe(0);
    H.setState(home, 0, 1.5);
    w.p.inventory.add('soap', 1);
    expect(w.e()).toContain('Выстирано');
    expect(H.dirty(home)).toBe(false);
    sink.broken = true;
    const m0 = w.p.money;
    expect(w.hint()).toContain('починить');
    expect(w.e()).toContain('Починили');
    expect(m0 - w.p.money).toBe(HOME_CARE.breaks.cost[sink.kind]);
    expect(sink.broken).toBe(false);
    const bed = F.itemsOf(home).find((o) => o.def.use === 'sleep')!;
    F.take(w.p, bed.seats[0], 'sleep');
    expect(H.comfort(home) > 0 ? H.restMul(w.p) > 1 : H.restMul(w.p) === 1).toBe(true);
    F.leave(w.p);
  });
});
