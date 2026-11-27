import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { spawnPopulation } from '../src/systems/Population';
import { createCharacter } from '../src/entities/factory';
import { AI } from '../src/config/ai';
import { ECONOMY } from '../src/config/economy';
import { LEDGER } from '../src/config/ledger';
import { cpUnit } from '../src/config/factions';

type Sim = ReturnType<typeof makeSim>;

function run(sim: Sim, secs: number): void {
  for (let t = 0; t < secs * 60; t++) sim.step();
}

describe('счета: оборот денег замкнут', () => {
  test('живой город: токенов в городе ровно «пришло − ушло», привоз оплачен, жалованье — из казны', { timeout: 300_000 }, () => {
    const sim = makeSim(12345, { ledger: true });
    spawnPopulation(sim.ctx, AI.citizens);
    const L = sim.ledger;
    expect(L.drift).toBe(0);
    // Баржа у причала (сама придёт через несколько минут) — фонд ТС платит за груз наружу.
    const port = sim.ctx.port!;
    expect(port.barges.length).toBeGreaterThan(0);
    port.onArrive?.(port.barges[0]);
    run(sim, 200);
    // Всё, что заработали, украли, потратили и унесли погибшие, сходится до токена.
    expect(Math.abs(L.drift)).toBeLessThan(1e-6);
    const flow = (id: Parameters<typeof L.flows.get>[0]) => L.flows.get(id)?.sum ?? 0;
    expect(flow('salary')).toBeGreaterThan(0);
    expect(flow('ration')).toBeGreaterThan(0);
    // Пришла баржа — фонд ТС заплатил за груз наружу.
    expect(sim.ctx.supply.stats.barges).toBeGreaterThan(0);
    expect(flow('import')).toBeGreaterThan(0);
    // Река открыта — дотация Державы с запасом: жалованье ни разу не урезали.
    expect(L.stats.dryTreasury).toBe(0);
    expect(L.treasury.money).toBeGreaterThanOrEqual(0);
    expect(L.cwu.money).toBeGreaterThanOrEqual(0);
    console.log(`${L.summary()}; ${L.flowLines(12).join('; ')}`);
  });

  test('тесты прежнего поведения (счета выключены): учёт сходится, казна платит без дна', { timeout: 120_000 }, () => {
    const sim = makeSim(12345);
    spawnPopulation(sim.ctx, 30);
    run(sim, 70);
    expect(Math.abs(sim.ledger.drift)).toBeLessThan(1e-6);
    // Выплаты прежние: казна уходит в минус, а не урезает жалованье.
    expect(sim.ledger.flows.get('salary')?.sum ?? 0).toBeGreaterThan(0);
  });
});

describe('счета: казна и кассы', () => {
  test('река перекрыта — дотаций нет, пустая казна урезает жалованье всем поровну', () => {
    const sim = makeSim(12345, { ledger: true });
    const L = sim.ledger;
    const at = sim.economy.window;
    const cps = [0, 3].map((rank) => createCharacter(sim.entities, sim.ctx.rng, 'cp', at.x, at.y, false, rank));
    const due = cps.map((c) => ECONOMY.salary.cp + ECONOMY.salary.cpPerRank * cpUnit(c.rank).command);
    const before = cps.map((c) => c.money);
    L.blocked = () => true;
    // В казне — четверть положенного.
    const quarter = Math.floor((due[0] + due[1]) / 4);
    L.set(L.treasury, quarter, 'budget');
    L.settle();
    // Блокада: дотация не пришла, казна та же.
    expect(L.treasury.money).toBe(quarter);
    const paid = L.payroll('treasury', cps.map((c, i) => [c, due[i]] as const), 'salary');
    paid.forEach((p, i) => {
      expect(p).toBeLessThan(due[i]);
      expect(p).toBeGreaterThanOrEqual(Math.floor(due[i] / 4) - 1);
      expect(cps[i].money - before[i]).toBe(p);
    });
    expect(L.treasury.money).toBeGreaterThanOrEqual(0);
    expect(sim.log).toContain(LEDGER.lines.treasuryEmpty);
    expect(Math.abs(L.drift)).toBeLessThan(1e-6);
    // Река открылась — дотация доводит казну до нормы.
    L.blocked = () => false;
    L.settle();
    expect(L.treasury.money).toBeGreaterThanOrEqual(LEDGER.treasury.base);
    expect(sim.log).toContain(LEDGER.lines.treasuryBack);
  });

  test('покупка в лавке — в её кассу, при расчёте выручка сверх разменных уходит в фонд ТС', () => {
    const sim = makeSim(12345, { ledger: true });
    const L = sim.ledger;
    const shops = sim.ctx.shops;
    const s = shops.shops.find((x) => x.sub === 'bakery' && x.vendorSpot) ?? shops.shops.find((x) => x.vendorSpot && x.stock.includes('bread'))!;
    expect(s).toBeTruthy();
    const v = createCharacter(sim.entities, sim.ctx.rng, 'cwu', s.vendorSpot!.x, s.vendorSpot!.y);
    v.profession = 'vendor';
    s.vendor = v;
    const buyer = createCharacter(sim.entities, sim.ctx.rng, 'citizen', s.front.x, s.front.y);
    L.set(buyer, 30, 'arrival');
    s.shelf.set('bread', 3);
    const till0 = s.till.money;
    const vendor0 = v.money;
    expect(shops.buy(buyer, s, 'bread')).toBeNull();
    const price = sim.economy.shopPrice(buyer, 'bread')!;
    expect(buyer.money).toBe(30 - price);
    // Продавцу — его доля с продажи из выручки, остальное — в кассе.
    expect(v.money - vendor0).toBe(ECONOMY.cwuPay.sale);
    expect(s.till.money - till0).toBe(price - ECONOMY.cwuPay.sale);
    const fund0 = L.cwu.money;
    const extra = s.till.money - LEDGER.till.float;
    L.settle();
    expect(s.till.money).toBe(LEDGER.till.float);
    expect(L.cwu.money).toBeGreaterThanOrEqual(fund0 + extra);
    expect(Math.abs(L.drift)).toBeLessThan(1e-6);
  });

  test('карманная кража и штраф: деньги переходят, а не появляются', () => {
    const sim = makeSim(12345, { ledger: true });
    const L = sim.ledger;
    const at = sim.economy.window;
    const thief = createCharacter(sim.entities, sim.ctx.rng, 'citizen', at.x, at.y);
    thief.profession = 'thief';
    const victim = createCharacter(sim.entities, sim.ctx.rng, 'citizen', at.x + 20, at.y);
    const total0 = thief.money + victim.money;
    const got = sim.ctx.crime.pickpocket(thief, victim);
    expect(got).toBeGreaterThan(0);
    expect(thief.money + victim.money).toBe(total0);
    const cp = createCharacter(sim.entities, sim.ctx.rng, 'cp', at.x, at.y + 20);
    const [t0, v0, c0] = [L.treasury.money, victim.money, cp.money];
    sim.law.apply(cp, victim, { kind: 'fine', reason: 'running', fine: 10 });
    const paid = v0 - victim.money;
    expect(paid).toBeGreaterThan(0);
    // Доля — проверявшему, остальное — в казну.
    expect(cp.money - c0).toBe(Math.floor(paid * LEDGER.fineCut));
    expect(L.treasury.money - t0).toBe(paid - (cp.money - c0));
    expect(Math.abs(L.drift)).toBeLessThan(1e-6);
  });
});
