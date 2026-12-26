import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { equipKit } from '../src/systems/Population';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { WORKSHOP } from '../src/config/workshop';
import { generateCity } from '../src/world/generator/CityGenerator';
import { benchPlans } from '../src/world/workshopPlan';
import { furnishMap } from '../src/world/furnish';
import { PlayerController } from '../src/core/PlayerController';
import type { Character } from '../src/entities/Character';

type Sim = ReturnType<typeof makeSim>;
const W = WORKSHOP;
const norm = W.pay.batch * W.norm + W.pay.bonus;

function city(workshop = true): Sim {
  const sim = makeSim(12345, { ledger: true, needs: true, commerce: true, earnings: true, workshop });
  sim.economy.paused = () => true;
  sim.step();
  return sim;
}

function person(sim: Sim, faction: 'citizen' | 'cwu', at: { x: number; y: number }, brain = true): Character {
  const a = sim.nav.nearestWalkable(at.x, at.y, 8);
  const c = createCharacter(sim.entities, sim.ctx.rng, faction, sim.nav.worldX(a), sim.nav.worldY(a));
  equipKit(c, faction, sim.ctx);
  if (brain) {
    c.brain = new CitizenBrain(c, sim.ctx);
    (c.brain as CitizenBrain).idleLeft = 0;
  } else (c as { isPlayer: boolean }).isPlayer = true;
  c.hunger = 100;
  c.loyalty = 10;
  c.inventory.add('bread', 2);
  return c;
}

function run(sim: Sim, secs: number, until: () => boolean): number {
  for (let t = 0; t < secs * 60; t++) {
    sim.step();
    if (until()) return t / 60;
  }
  return secs;
}

/** Ни мусора, ни ящиков, ни заказов — остаётся только цех. */
function onlyShop(sim: Sim): void {
  sim.ctx.labor.trash.length = 0;
  for (const k of sim.ctx.supply.docks) k.crates.length = 0;
  sim.ctx.shops.supplyNeed = () => null;
}

const flow = (sim: Sim, id: string) => sim.ledger.flows.get(id as never)?.sum ?? 0;

describe('цех штаба ТС', () => {
  test('верстаки: в цехе, по два места, мебель там же; до каждого места от стойки найма есть дорога', { timeout: 120_000 }, () => {
    for (const seed of [12345, 777, 4242, 7]) {
      const map = generateCity(seed);
      const room = map.poisOf('cwu_production')[0];
      const plans = benchPlans(map);
      expect(plans, `сид ${seed}`).toHaveLength(W.bench.count);
      for (const b of plans) {
        expect(b.x >= room.x * 16 && b.y >= room.y * 16 && b.x + b.w <= (room.x + room.w!) * 16 && b.y + b.h <= (room.y + room.h!) * 16, `верстак вне цеха, сид ${seed}`).toBe(true);
      }
      expect(furnishMap(map).filter((f) => f.kind === 'workbench')).toHaveLength(W.bench.count);
      const sim = makeSim(map, { workshop: true });
      expect(sim.ctx.workshop.benches.length, `мест, сид ${seed}`).toBeGreaterThanOrEqual(5);
      const from = sim.cwuHq.applicantSpot!;
      const A = (p: { x: number; y: number }) => sim.nav.nearestWalkable(p.x, p.y, 2);
      const seen = new Set([A(from)]);
      for (const i of seen) for (const j of [i + 1, i - 1, i + sim.nav.w, i - sim.nav.w]) if (sim.nav.walk[j] && seen.size < 60_000) seen.add(j);
      for (const b of sim.ctx.workshop.benches) expect(seen.has(A(b)), `к станку не пройти, сид ${seed}`).toBe(true);
    }
  });

  test('партия: госзаказ оплачивает казна, товар городу — из продуктов; норма — премия; план — премия всем', () => {
    const sim = city();
    const shop = sim.ctx.workshop;
    const c = person(sim, 'citizen', shop.benches[0], false);
    (c as { isPlayer: boolean }).isPlayer = false;
    sim.ledger.set(sim.ledger.cwu, 500, 'start');
    for (const g of W.goods) sim.ctx.supply.stock.set(g.item, 999);
    expect(shop.claim(c)).toBeTruthy();
    const m0 = c.money;
    const cwu0 = sim.ledger.cwu.money;
    expect(shop.batch(c)!.what).toBe('госзаказ');
    expect(flow(sim, 'stateOrder')).toBe(W.order.price);
    expect(sim.ledger.cwu.money).toBe(cwu0 + W.order.price - W.pay.batch);
    // Хлеба на складе нет — следующая партия хлеб.
    sim.ctx.supply.stock.set('bread', 0);
    sim.ctx.supply.stock.set('provisions', 20);
    expect(shop.batch(c)!.what).toContain('хлеб');
    expect(sim.ctx.supply.count('bread')).toBe(4);
    expect(sim.ctx.supply.count('provisions')).toBe(19);
    sim.ctx.supply.stock.set('bread', 999);
    for (let k = 2; k < W.norm - 1; k++) expect(shop.batch(c)!.norm).toBe(false);
    const last = shop.batch(c)!;
    expect(last.norm && last.over).toBe(true);
    expect(c.money - m0).toBe(norm);
    expect(sim.ctx.earnings.workedToday(c)).toBe(true);
    // План дня выполнен — премия.
    shop.release(c);
    shop.plan.quota = shop.plan.done + 1;
    expect(shop.claim(c)).toBeTruthy();
    const m1 = c.money;
    shop.batch(c);
    expect(c.money - m1).toBe(W.pay.batch + W.order.premium);
    expect(shop.stats.plansMet).toBe(1);
    expect(Math.abs(sim.ledger.drift)).toBeLessThan(1e-6);
  });

  test('горожанин без денег идёт на смену, сдаёт норму и уходит; место свободно', { timeout: 120_000 }, () => {
    const sim = city();
    onlyShop(sim);
    const shop = sim.ctx.workshop;
    const c = person(sim, 'citizen', sim.cwuHq.applicantSpot!);
    sim.ledger.set(c, 0, 'start');
    // Идёт за наряд сразу, а не по жребию.
    sim.ctx.earnings.pressure = () => 1;
    sim.ctx.earnings.rng.chance = () => true;
    run(sim, 60, () => shop.benchOf(c) !== null);
    expect(shop.benchOf(c)).toBeTruthy();
    run(sim, 240, () => shop.stats.norms > 0);
    expect(shop.stats.norms).toBe(1);
    expect(c.money).toBeGreaterThanOrEqual(norm);
    run(sim, 3, () => shop.benchOf(c) === null);
    expect(shop.free).toBe(shop.benches.length);
  });

  test('рабочий ТС без дела встаёт к станку, пока горожанам хватает мест; красный код — цех закрыт', { timeout: 60_000 }, () => {
    const sim = city();
    onlyShop(sim);
    const shop = sim.ctx.workshop;
    const c = person(sim, 'cwu', sim.cwuHq.applicantSpot!);
    c.profession = 'janitor';
    sim.economy.repairs.forEach((r) => (r.broken = false));
    // Перерыв в комнате отдыха — по жребию: ждём, пока дойдёт до станка.
    run(sim, 90, () => shop.benchOf(c) !== null);
    expect(shop.benchOf(c)).toBeTruthy();
    const m0 = c.money;
    shop.batch(c);
    expect(c.money).toBe(m0);
    sim.war.code = 'red';
    expect(shop.open).toBe(false);
    run(sim, 3, () => shop.benchOf(c) === null);
    expect(shop.benchOf(c)).toBeNull();
    sim.war.code = 'green';
    // Свободных мест не больше keep — остальные горожанам.
    for (const b of shop.benches.slice(0, shop.benches.length - W.staff.keep)) b.worker = person(sim, 'citizen', b, false);
    expect(shop.claimStaff(c)).toBeNull();
  });

  test('игрок у станка: E в зоне — точно и дороже, мимо — брак, отошёл или сбросил — станок свободен', () => {
    const sim = city();
    const shop = sim.ctx.workshop;
    const p = person(sim, 'citizen', shop.benches[0], false);
    sim.ctx.player = p;
    sim.ledger.set(sim.ledger.cwu, 500, 'start');
    const none = () => {};
    const hooks = new Proxy({}, { get: (_, k) => (k === 'menuOpen' || k === 'codePanelOpen' ? () => false : k === 'tavernPanel' ? () => null : k === 'wheel' ? { open: false } : none) });
    const ctl = new PlayerController({ wasPressed: () => false, isDown: () => false } as never, { screenToWorld: (x: number, y: number) => ({ x, y }) } as never, sim.ctx.bus, hooks as never);
    const raw = ctl as unknown as { task: { left: number; total: number } | null; interact(c: Character, x: Sim['ctx']): void; updateTask(c: Character, x: Sim['ctx'], dt: number): void };
    const at = (k: number) => (raw.task!.left = raw.task!.total * (1 - k));
    raw.interact(p, sim.ctx);
    expect(shop.benchOf(p)).toBeTruthy();
    const [a, b] = ctl.zone!;
    // Рано — брак: партия заново, денег нет.
    const m0 = p.money;
    at(a / 2);
    raw.interact(p, sim.ctx);
    expect([shop.stats.spoiled, shop.doneOf(p), p.money - m0]).toEqual([1, 0, 0]);
    // В зоне — сразу и дороже.
    const [c, d] = ctl.zone!;
    at((c + d) / 2);
    raw.interact(p, sim.ctx);
    expect([shop.stats.exact, shop.doneOf(p), p.money - m0]).toEqual([1, 1, W.pay.batch + W.player.exact]);
    // Не нажимал — дошла сама, по обычной цене.
    raw.updateTask(p, sim.ctx, W.player.batch + 0.1);
    expect([shop.doneOf(p), p.money - m0]).toEqual([2, W.pay.batch * 2 + W.player.exact]);
    expect(b).toBeLessThan(1);
    p.x += 60;
    raw.updateTask(p, sim.ctx, 0.1);
    expect([raw.task, shop.benchOf(p)]).toEqual([null, null]);
    p.x -= 60;
    raw.interact(p, sim.ctx);
    expect(shop.doneOf(p)).toBe(2);
    ctl.reset();
    ctl.update(p, sim.ctx, 1 / 60);
    expect(shop.benchOf(p)).toBeNull();
  });

  test('план дня выполним: не больше доли того, что станки успеют', () => {
    const sim = city();
    const shop = sim.ctx.workshop;
    const at = sim.cwuHq.applicantSpot!;
    for (let k = 0; k < 120; k++) (person(sim, 'citizen', at, false) as { isPlayer: boolean }).isPlayer = false;
    (shop as unknown as { startDay(): void }).startDay();
    const power = (shop.benches.length * (W.order.close - W.hours[0]) * 45) / W.batch;
    expect(shop.plan.quota).toBeGreaterThanOrEqual(W.order.min);
    expect(shop.plan.quota).toBeLessThanOrEqual(Math.ceil(power * W.order.load));
  });

  test('касса ТС пуста — только госзаказ; пуста и казна — смен нет, даром не работают', () => {
    const sim = city();
    const shop = sim.ctx.workshop;
    const c = person(sim, 'citizen', shop.benches[0], false);
    (c as { isPlayer: boolean }).isPlayer = false;
    sim.ctx.supply.stock.set('bread', 0);
    sim.ctx.supply.stock.set('provisions', 20);
    sim.ledger.set(sim.ledger.cwu, 0, 'start');
    sim.ledger.set(sim.ledger.treasury, 100, 'start');
    shop.claim(c);
    const r = shop.batch(c)!;
    expect([r.what, r.paid]).toEqual(['госзаказ', W.pay.batch]);
    shop.release(c);
    sim.ledger.set(sim.ledger.cwu, 0, 'start');
    sim.ledger.set(sim.ledger.treasury, 0, 'start');
    expect(shop.refusal(c)).toBe('broke');
    expect(shop.claim(c)).toBeNull();
  });

  test('не больше perDay смен в сутки; недоделанная смена ждёт; без системы цеха нет', () => {
    const sim = city();
    const shop = sim.ctx.workshop;
    const c = person(sim, 'citizen', shop.benches[0], false);
    (c as { isPlayer: boolean }).isPlayer = false;
    shop.claim(c);
    shop.batch(c);
    shop.batch(c);
    shop.release(c);
    shop.claim(c);
    expect(shop.doneOf(c)).toBe(2);
    for (let k = 0; k < W.norm * W.perDay - 2; k++) shop.batch(c);
    shop.release(c);
    expect(shop.refusal(c)).toBe('enough');
    const off = city(false);
    expect(off.ctx.workshop.open).toBe(false);
    expect(off.ctx.workshop.benchAt(off.ctx.workshop.benches[0])).toBeNull();
  });

  test('наряд игроку: рабочему ТС открывает чужую работу, счёт, премия, метка', () => {
    const sim = city();
    const shop = sim.ctx.workshop;
    const p = person(sim, 'cwu', sim.ctx.supply.store!, false);
    p.profession = 'cook';
    sim.ledger.set(sim.ledger.cwu, 500, 'start');
    sim.ctx.supply.stock.set('bread', 0);
    sim.ctx.supply.docks[0].crates.push({ item: 'bread', qty: 8 });
    expect(shop.allows(p, 'dock')).toBe(false);
    expect(shop.take(p, 'dock')).toBeNull();
    expect(shop.allows(p, 'dock')).toBe(true);
    expect(shop.takeMarker()).toBeTruthy();
    expect(shop.takeMarker()).toBeNull();
    const m0 = p.money;
    for (let k = 0; k < W.orders.dock.need; k++) {
      p.cart = true;
      p.load = [{ item: 'bread', qty: 8 }];
      sim.ctx.supply.unloadCart(p);
    }
    expect(shop.order).toBeNull();
    expect(p.money - m0).toBe(W.orders.dock.need * 3 + W.orders.dock.bonus);
    // Горожанину щитки не дают.
    p.faction = 'citizen';
    p.profession = 'citizen';
    expect(shop.board(p).some((o) => o.kind === 'repair')).toBe(false);
  });
});
