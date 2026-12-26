import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { equipKit } from '../src/systems/Population';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { ECONOMY } from '../src/config/economy';
import { EARNINGS } from '../src/config/earnings';
import { ITEMS } from '../src/config/items';
import type { Character } from '../src/entities/Character';

type Sim = ReturnType<typeof makeSim>;

function run(sim: Sim, secs: number, until?: () => boolean, each?: () => void): number {
  for (let t = 0; t < secs * 60; t++) {
    sim.step();
    if (each && t % 6 === 0) each();
    if (until?.()) return t / 60;
  }
  return secs;
}

/** Город как в игре по деньгам: счета, нужды, торговля, заработок; раздача стоит (окно не отвлекает от работы). */
function city(earnings = true): Sim {
  const sim = makeSim(12349, { ledger: true, needs: true, commerce: true, earnings });
  sim.economy.paused = () => true;
  return sim;
}

/** Житель с мозгом (CitizenBrain), сытый, с едой, на ближайшей проходимой клетке к (x, y). */
function resident(sim: Sim, x: number, y: number, money: number): Character {
  const a = sim.nav.nearestWalkable(x, y, 8);
  const c = createCharacter(sim.entities, sim.ctx.rng, 'citizen', sim.nav.worldX(a), sim.nav.worldY(a));
  equipKit(c, 'citizen', sim.ctx);
  c.brain = new CitizenBrain(c, sim.ctx);
  (c.brain as CitizenBrain).idleLeft = 0;
  c.hunger = 100;
  c.inventory.add('bread', 2);
  sim.ledger.set(c, money, 'start');
  return c;
}

/** Нет ни мусора, ни ящиков у пирсов (чтобы наряд был только того вида, который проверяем). */
function clearChores(sim: Sim): void {
  sim.ctx.labor.trash.length = 0;
  for (const k of sim.ctx.supply.docks) k.crates.length = 0;
}

/** У пирсов ящики хлеба (склад хлеба пуст — есть куда везти): n штук у первого причала. */
function pileBread(sim: Sim, n: number): void {
  const S = sim.ctx.supply;
  S.stock.set('bread', 0);
  for (let i = 0; i < n; i++) S.docks[i % S.docks.length].crates.push({ item: 'bread', qty: 10 });
}

const flow = (sim: Sim, id: string) => (sim.ledger.flows.get(id as never)?.sum ?? 0);

describe('заработок и цены', () => {
  test('паёк по трудовой: токены к пайку — горожанину, работавшему за сутки; не работавшему — без; без системы — всем', { timeout: 60_000 }, () => {
    for (const on of [true, false]) {
      const sim = makeSim(12349, { ledger: true, earnings: on });
      const eco = sim.economy;
      const E = sim.ctx.earnings!;
      run(sim, 400, () => eco.open);
      expect(eco.open).toBe(true);
      const slot = eco.queueSlot(0);
      const idle = createCharacter(sim.entities, sim.ctx.rng, 'citizen', slot.x, slot.y);
      const busy = createCharacter(sim.entities, sim.ctx.rng, 'citizen', slot.x, slot.y);
      const cwu = createCharacter(sim.entities, sim.ctx.rng, 'cwu', slot.x, slot.y);
      const cook = createCharacter(sim.entities, sim.ctx.rng, 'cwu', eco.dispenserSpot.x, eco.dispenserSpot.y);
      for (const c of [idle, busy, cwu]) {
        c.loyalty = 0;
        sim.ledger.set(c, 0, 'start');
      }
      // Бумаги лоялиста — тоже работа.
      sim.ctx.labor.payPaperwork(busy);
      const paperwork = busy.money;
      for (const c of [idle, busy, cwu]) {
        c.x = slot.x;
        c.y = slot.y;
        expect(eco.joinQueue(c)).toBe(0);
        expect(eco.serveNext(cook)).toBe(c);
        expect(c.inventory.count('ration')).toBe(1);
      }
      const T = ECONOMY.rations.tokens;
      expect(idle.money).toBe(on ? EARNINGS.ration.idle : T);
      expect(busy.money - paperwork).toBe(T);
      expect(cwu.money).toBe(T);
      expect(E.workedToday(busy)).toBe(on);
      // Отметка «работал» — на сутки (ration.window с), потом снята.
      if (on) {
        const t = run(sim, EARNINGS.ration.window + 5, () => !E.workedToday(busy));
        expect(E.workedToday(busy)).toBe(false);
        expect(t).toBeGreaterThan(EARNINGS.ration.window - 5);
      }
    }
  });

  test('бедный горожанин идёт на подёнку к пирсу: тележка на склад ТС, платит фонд ТС; богатый — не идёт', { timeout: 180_000 }, () => {
    const sim = city();
    const E = sim.ctx.earnings!;
    const S = sim.ctx.supply;
    clearChores(sim);
    pileBread(sim, EARNINGS.work.dock.backlog + 4);
    const k = S.docks[0];
    const poor = resident(sim, k.spot.x + 120, k.spot.y, 0);
    const rich = resident(sim, k.spot.x + 140, k.spot.y, 500);
    expect(E.pressure(poor)).toBe(EARNINGS.work.chance.need);
    expect(E.pressure(rich)).toBe(0);
    // Не бедный, но сегодня не работал — идёт ради токенов к пайку (его убираем, чтобы не занял штабель).
    const mid = resident(sim, k.spot.x + 160, k.spot.y, EARNINGS.work.rich - 20);
    expect(E.pressure(mid)).toBe(EARNINGS.work.chance.ration);
    sim.entities.remove(mid);
    const cwu0 = sim.ledger.cwu.money;
    let passAtPort = false;
    run(sim, 400, () => E.stats.paid >= 1, () => {
      if (E.working(poor) && sim.ctx.law.portPass(poor)) passAtPort = true;
    });
    expect(E.stats.dock).toBeGreaterThanOrEqual(1);
    expect(E.stats.paid).toBeGreaterThanOrEqual(1);
    expect(poor.money).toBeGreaterThan(0);
    expect(E.workers.get(poor.pid)).toBe(poor.money);
    expect(E.workers.has(rich.pid)).toBe(false);
    // В порт подёнщика пустили по наряду, не задержали.
    expect(passAtPort).toBe(true);
    expect(poor.law.phase).toBe('none');
    expect(S.count('bread')).toBeGreaterThan(0);
    // Платит фонд ТС, потоком «подённая работа».
    expect(flow(sim, 'daywork')).toBe(poor.money);
    expect(sim.ledger.cwu.money).toBeLessThan(cwu0 + 1e-6);
    // Наряд закрыт — горожанин больше не на подёнке и порт ему снова закрыт.
    run(sim, 30, () => !E.working(poor));
    expect(E.working(poor)).toBe(false);
    expect(sim.ctx.law.portPass(poor)).toBe(false);
  });

  test('подёнщик несёт коробку в лавку по заказу, который не взял курьер; заказ за ним, пока несёт', { timeout: 180_000 }, () => {
    const sim = city();
    const E = sim.ctx.earnings!;
    const S = sim.ctx.supply;
    const shops = sim.ctx.shops;
    clearChores(sim);
    // Все полки полные, кроме хлеба в булочной; хлеб на складе есть.
    for (const s of shops.shops) shops.restock(s);
    const bakery = shops.shops.find((s) => s.stock.includes('bread') && sim.ctx.commerce!.isPrivate(s));
    expect(bakery).toBeTruthy();
    const b = bakery!;
    b.shelf.set('bread', 0);
    S.stock.set('bread', 60);
    // Продавец на месте (частная лавка заказывает, только когда хозяин за прилавком).
    if (b.vendorSpot && !b.vendor) {
      const v = createCharacter(sim.entities, sim.ctx.rng, 'cwu', b.vendorSpot.x, b.vendorSpot.y);
      v.profession = 'vendor';
      b.vendor = v;
    }
    sim.ledger.set(b.till, 200, 'start');
    const c = resident(sim, S.store!.x + 60, S.store!.y + 40, 0);
    let claimed = false;
    run(sim, 500, () => E.earnedBy.supply > 0, () => {
      if (c.carrying && b.supplier === c) {
        claimed = true;
        // Пока несёт — заказ за ним: другой курьер его не возьмёт.
        expect(shops.supplierBusy(c)).toBe(true);
      }
    });
    expect(E.stats.supply).toBeGreaterThanOrEqual(1);
    expect(E.earnedBy.supply).toBeGreaterThan(0);
    expect(claimed).toBe(true);
    expect(b.shelf.get('bread') ?? 0).toBeGreaterThan(0);
    expect(c.money).toBeGreaterThan(0);
  });

  test('прейскурант ТС: товара мало — дорожает шагом до потолка, опт частника следом; полон — уценка; блокада — дороже', { timeout: 120_000 }, () => {
    const sim = city();
    const E = sim.ctx.earnings!;
    const S = sim.ctx.supply;
    const P = EARNINGS.price;
    const eco = sim.economy;
    const shopper = createCharacter(sim.entities, sim.ctx.rng, 'citizen', 100, 100);
    shopper.loyalty = 0;
    clearChores(sim);
    // Запас хлеба держим сами (баржи привозят хлеб на пирсы), спрос — тоже: perDay штук в сутки отпускают со склада.
    const perDay = 72;
    const day = 1080;
    let bread = 0;
    const hold = () => {
      S.stock.set('bread', bread);
      for (const k of S.docks) k.crates = k.crates.filter((cr) => cr.item !== 'bread');
      S.issued.set('bread', (S.issued.get('bread') ?? 0) + perDay / day / 10);
    };
    hold();
    const base = ITEMS.bread.price!;
    const unit0 = sim.ctx.commerce!.unit('bread');
    // Первые warm пересчётов (раз в period с) — спрос ещё не известен, цена ×1; дальше — не больше step за раз.
    run(sim, P.period * (P.warm - 1) + 1, undefined, hold);
    expect(E.index('bread')).toBe(1);
    run(sim, P.period, undefined, hold);
    expect(E.index('bread')).toBeCloseTo(1 + P.step, 5);
    // Пусто — до потолка; розница и опт частника — следом.
    run(sim, P.period * 10, undefined, hold);
    expect(E.index('bread')).toBeCloseTo(P.max, 5);
    expect(eco.shopPrice(shopper, 'bread')).toBe(Math.round(base * P.max));
    expect(sim.ctx.commerce!.unit('bread')).toBeCloseTo(unit0 * P.max, 5);
    expect(E.cover.get('bread')).toBe(0);
    // Запаса на 2 × high суток — уценка до min.
    bread = perDay * P.high * 2;
    run(sim, P.period * 14, undefined, hold);
    expect(E.index('bread')).toBeCloseTo(P.min, 5);
    // Запас «как обычно» (между low и high суток) — ×1; река перекрыта — дороже (ждут дефицита).
    bread = perDay * ((P.low + P.high) / 2);
    run(sim, P.period * 6, undefined, hold);
    expect(E.index('bread')).toBeCloseTo(1, 5);
    S.halt(1e6);
    run(sim, P.period * 3, undefined, hold);
    expect(S.blockade).not.toBeNull();
    expect(E.index('bread')).toBeCloseTo(P.blockade, 5);
    // Товар не из прейскуранта — ×1.
    expect(E.index('vest')).toBe(1);
  });

  test('без системы — как раньше: токены к пайку, подёнщины нет, цены ×1', { timeout: 120_000 }, () => {
    const sim = city(false);
    const E = sim.ctx.earnings!;
    const S = sim.ctx.supply;
    clearChores(sim);
    pileBread(sim, EARNINGS.work.dock.backlog + 4);
    const poor = resident(sim, S.docks[0].spot.x + 120, S.docks[0].spot.y, 0);
    S.stock.set('water', 0);
    run(sim, 200);
    expect(sim.economy.rationTokens(poor)).toBe(ECONOMY.rations.tokens);
    expect(E.tokenLine(poor)).toBeNull();
    expect(E.index('water')).toBe(1);
    expect(E.stats.dock + E.stats.supply + E.stats.clean).toBe(0);
    expect(poor.money).toBe(0);
    expect(sim.ctx.law.portPass(poor)).toBe(false);
  });
});
