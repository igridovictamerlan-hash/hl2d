import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { equipKit, spawnPopulation } from '../src/systems/Population';
import { createCharacter } from '../src/entities/factory';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { AI } from '../src/config/ai';
import { COMMERCE } from '../src/config/commerce';
import { LEDGER } from '../src/config/ledger';
import { ECONOMY } from '../src/config/economy';
import { LABOR } from '../src/config/labor';
import { ARBAT } from '../src/config/arbat';
import { ITEMS, type ItemId } from '../src/config/items';
import type { Character } from '../src/entities/Character';
import type { StreetShop } from '../src/systems/StreetShops';

type Sim = ReturnType<typeof makeSim>;

const sim3 = () => makeSim(12345, { ledger: true, needs: true, commerce: true });

function run(sim: Sim, secs: number, until?: () => boolean): number {
  for (let t = 0; t < secs * 60; t++) {
    sim.step();
    if (until?.()) return t / 60;
  }
  return secs;
}

/** Все лавки — полные полки, у лавок с прилавком — продавец на месте, суп в столовой есть. */
function stockAll(sim: Sim): void {
  const shops = sim.ctx.shops;
  for (const s of shops.shops) {
    shops.restock(s);
    if (s.vendorSpot && !s.vendor) {
      const v = createCharacter(sim.entities, sim.ctx.rng, 'cwu', s.vendorSpot.x, s.vendorSpot.y);
      v.profession = 'vendor';
      s.vendor = v;
    }
  }
  shops.soup = shops.soupCap;
}

const shop = (sim: Sim, sub: string): StreetShop => sim.ctx.shops.shops.find((s) => s.sub === sub && s.kind !== 'kiosk')!;

/** Курьер с коробкой в руках (без похода на склад). */
function carrier(sim: Sim, load: { item: ItemId; qty: number }[], at: StreetShop): Character {
  const c = createCharacter(sim.entities, sim.ctx.rng, 'cwu', at.front.x, at.front.y);
  c.profession = 'courier';
  c.carrying = true;
  c.load = load.map((l) => ({ ...l }));
  return c;
}

const drift = (sim: Sim) => Math.abs(sim.ledger.drift);

describe('торговля: лавки — хозяйства', () => {
  test('кончился один товар в полной лавке — заказ именно на него, курьер привозит', { timeout: 240_000 }, () => {
    const sim = sim3();
    sim.war.command.paused = true;
    sim.insurgency.paused = true;
    (sim.ctx.cwuHq.restSpots as unknown[]).length = 0;
    stockAll(sim);
    const C = sim.ctx.commerce!;
    const cwu = shop(sim, 'cwu');
    // Старое правило (вся лавка заполнена меньше половины) хлеб в магазин ТС не повезло бы: 7 товаров из 8 — полные.
    cwu.shelf.set('bread', 0);
    expect(sim.ctx.supply.count('bread')).toBeGreaterThan(0);
    const t = C.need();
    expect(t && 'shop' in t && t.shop).toBe(cwu);
    const box = sim.ctx.shops.boxFor(t!);
    expect(box[0]).toEqual({ item: 'bread', qty: cwu.perItem });
    // Живой курьер у склада штаба ТС: берёт заказ и несёт хлеб (будка раздачи полна — её очередь не мешает).
    sim.economy.rationStock = LABOR.booth.maxStock;
    const store = sim.ctx.supply.store!;
    const a = sim.nav.nearestWalkable(store.x, store.y, 6);
    const courier = createCharacter(sim.entities, sim.ctx.rng, 'cwu', sim.nav.worldX(a), sim.nav.worldY(a));
    equipKit(courier, 'cwu', sim.ctx);
    courier.profession = 'courier';
    courier.brain = new CitizenBrain(courier, sim.ctx);
    (courier.brain as CitizenBrain).idleLeft = 0;
    const took = run(sim, 240, () => (cwu.shelf.get('bread') ?? 0) >= cwu.perItem);
    expect(took).toBeLessThan(240);
    expect(cwu.shelf.get('bread')).toBe(cwu.perItem);
    expect(C.stats.delivered).toBeGreaterThanOrEqual(1);
    expect(drift(sim)).toBeLessThan(1e-6);
  });

  test('частная лавка платит опт фонду ТС при доставке; не хватает — в долг до предела, сверх — обратно на склад', () => {
    const sim = sim3();
    stockAll(sim);
    const C = sim.ctx.commerce!;
    const L = sim.ledger;
    const bakery = shop(sim, 'bakery');
    expect(C.isPrivate(bakery)).toBe(true);
    expect(C.isPrivate(shop(sim, 'cwu'))).toBe(false);
    // Аптека и одежда — казённое распределение (спрос на них мал — хозяину не прожить).
    for (const sub of ['pharmacy', 'hardware', 'tailor']) {
      const s = sim.ctx.shops.shops.find((x) => x.sub === sub);
      if (s) expect(C.isPrivate(s)).toBe(false);
    }
    const unit = (ITEMS.bread.price ?? 0) * COMMERCE.wholesale;
    // Касса 10 ток., полка хлеба пуста: 10 штук стоят 36 — 10 из кассы, 26 в долг.
    L.set(bakery.till, 10, 'start');
    bakery.shelf.set('bread', 0);
    const fund0 = L.cwu.money;
    const c1 = carrier(sim, [{ item: 'bread', qty: Math.min(10, bakery.perItem) }], bakery);
    const n1 = Math.min(10, bakery.perItem);
    expect(sim.ctx.shops.deliver(c1, { shop: bakery })).toBe(true);
    const cost1 = Math.round(n1 * unit);
    expect(bakery.shelf.get('bread')).toBe(n1);
    expect(bakery.till.money).toBe(0);
    // Фонд ТС: +10 опта, − оплата курьеру.
    expect(L.cwu.money).toBe(fund0 + 10 - ARBAT.supply.pay);
    expect(C.debtOf(bakery)).toBe(cost1 - 10);
    expect(C.stats.wholesale).toBe(10);
    // Долг почти у предела: по карману одна буханка — остальное обратно на склад ТС.
    bakery.shelf.set('bread', 0);
    (C as unknown as { books: Map<StreetShop, { debt: number }> }).books.get(bakery)!.debt = COMMERCE.credit - Math.ceil(unit);
    const store0 = sim.ctx.supply.count('bread');
    const c2 = carrier(sim, [{ item: 'bread', qty: 5 }], bakery);
    sim.ctx.shops.deliver(c2, { shop: bakery });
    expect(bakery.shelf.get('bread')).toBe(1);
    expect(sim.ctx.supply.count('bread')).toBe(store0 + 4);
    expect(C.debtOf(bakery)).toBeLessThanOrEqual(COMMERCE.credit);
    expect(C.last.returned).toBe(4);
    // Казённая точка (магазин ТС) за товар не платит.
    const cwu = shop(sim, 'cwu');
    cwu.shelf.set('bread', 0);
    const till0 = cwu.till.money;
    sim.ctx.shops.deliver(carrier(sim, [{ item: 'bread', qty: 3 }], cwu), { shop: cwu });
    expect(cwu.shelf.get('bread')).toBe(3);
    expect(cwu.till.money).toBe(till0);
    // Долг гасится первым: касса 100, долг ~59 — после расчёта долга нет, налог уплачен.
    L.set(bakery.till, 100, 'start');
    const debt = C.debtOf(bakery);
    const treasury0 = L.treasury.money;
    const tax0 = C.stats.tax;
    C.closeDay();
    expect(C.debtOf(bakery)).toBe(0);
    expect(C.stats.debtPaid).toBeGreaterThanOrEqual(debt);
    expect(L.treasury.money - treasury0).toBe(C.stats.tax - tax0);
    expect(drift(sim)).toBeLessThan(1e-6);
  });

  test('цена частника растёт при распроданной полке, падает при залежавшемся товаре, в пределах; казённые — ×1', () => {
    const sim = sim3();
    stockAll(sim);
    const C = sim.ctx.commerce!;
    const P = COMMERCE.price;
    const lo = Math.max(P.min, COMMERCE.wholesale + P.markup);
    const bakery = shop(sim, 'bakery');
    const cwu = shop(sim, 'cwu');
    const kiosk = sim.ctx.shops.shops.find((s) => s.kind === 'kiosk' && s.stock.includes('water'))!;
    // Хлеб распродан — дорожает каждый период до верхней границы и не выше.
    let prev = C.mul(bakery, 'bread');
    for (let k = 0; k < 20; k++) {
      bakery.shelf.set('bread', 0);
      cwu.shelf.set('bread', 0);
      kiosk.shelf.set('water', 0);
      C.update(COMMERCE.period);
      const m = C.mul(bakery, 'bread');
      expect(m).toBeGreaterThanOrEqual(prev);
      expect(m).toBeLessThanOrEqual(P.max);
      prev = m;
    }
    expect(C.mul(bakery, 'bread')).toBe(P.max);
    expect(C.mul(cwu, 'bread')).toBe(1);
    expect(C.mul(kiosk, 'water')).toBe(1);
    // Цену видит и платит покупатель.
    const c = createCharacter(sim.entities, sim.ctx.rng, 'citizen', bakery.front.x, bakery.front.y);
    c.loyalty = 0;
    expect(sim.ctx.shops.priceAt(c, bakery, 'bread')).toBe(Math.round((ITEMS.bread.price ?? 0) * P.max));
    expect(sim.ctx.shops.priceAt(c, cwu, 'bread')).toBe(ITEMS.bread.price);
    // Полка полна, никто не берёт — дешевеет до нижней границы (не ниже опт + наценка).
    for (let k = 0; k < 30; k++) {
      sim.ctx.shops.restock(bakery);
      C.update(COMMERCE.period);
      expect(C.mul(bakery, 'bread')).toBeGreaterThanOrEqual(lo);
    }
    expect(C.mul(bakery, 'bread')).toBe(lo);
    expect(lo).toBeGreaterThanOrEqual(COMMERCE.wholesale + P.markup);
    // Продажи «как обычно» (не распродано, не залежалось) — тянется к обычной цене частника (выше казённой).
    for (let k = 0; k < 30; k++) {
      bakery.shelf.set('bread', Math.floor(bakery.perItem / 2));
      C.update(COMMERCE.period);
    }
    expect(Math.abs(C.mul(bakery, 'bread') - P.anchor)).toBeLessThan(0.05);
    expect(P.anchor).toBeGreaterThan(1);
  });

  test('суточный расчёт: патент в казну, прибыль хозяину; частному лавочнику — ни оклада ТС, ни кассы в фонд', () => {
    const sim = sim3();
    stockAll(sim);
    const C = sim.ctx.commerce!;
    const L = sim.ledger;
    const bakery = shop(sim, 'bakery');
    const cwu = shop(sim, 'cwu');
    const owner = bakery.vendor!;
    // Лавка в полной комплектации: оборотные — только разменные.
    L.set(bakery.till, 80, 'start');
    const t0 = L.treasury.money;
    const m0 = owner.money;
    C.closeDay();
    const tax = COMMERCE.day.tax;
    expect(L.treasury.money).toBeGreaterThanOrEqual(t0 + tax);
    expect(owner.money - m0).toBe(80 - tax - LEDGER.till.float);
    expect(bakery.till.money).toBe(LEDGER.till.float);
    expect(C.stats.profit).toBeGreaterThanOrEqual(80 - tax - LEDGER.till.float);
    // Продавца нет — касса ждёт.
    L.set(bakery.till, 50, 'start');
    const gone = bakery.vendor;
    bakery.vendor = null;
    C.closeDay();
    expect(bakery.till.money).toBe(50 - tax);
    bakery.vendor = gone;
    // Жалованье: продавцу магазина ТС — оклад, частному лавочнику — нет; частная касса не сдаётся в фонд ТС.
    const state = cwu.vendor!;
    sim.economy.markWorked(state);
    sim.economy.markWorked(owner);
    L.set(bakery.till, 40, 'start');
    L.set(cwu.till, 40, 'start');
    const s0 = state.money;
    const o0 = owner.money;
    sim.economy.update(ECONOMY.salary.interval + 0.01);
    expect(state.money - s0).toBe(ECONOMY.salary.cwu);
    expect(owner.money).toBe(o0);
    expect(cwu.till.money).toBe(LEDGER.till.float);
    expect(bakery.till.money).toBe(40);
    expect(drift(sim)).toBeLessThan(1e-6);
  });

  test('покупатель при прочих равных идёт туда, где дешевле; там пусто — к дорогому частнику', () => {
    const sim = sim3();
    stockAll(sim);
    const C = sim.ctx.commerce!;
    const shops = sim.ctx.shops;
    const N = sim.ctx.needs!;
    // Пара «казённая точка — частная лавка» с общим товаром (курево или мыло), поближе друг к другу.
    let pair: { st: StreetShop; pr: StreetShop; id: ItemId; d: number } | null = null;
    for (const id of ['cigarettes', 'soap'] as ItemId[]) {
      for (const st of shops.shops.filter((s) => !C.isPrivate(s) && s.stock.includes(id))) {
        for (const pr of shops.shops.filter((s) => C.isPrivate(s) && s.stock.includes(id))) {
          const d = Math.hypot(st.front.x - pr.front.x, st.front.y - pr.front.y);
          if (sim.map.levelAt(st.front.x, st.front.y) === sim.map.levelAt(pr.front.x, pr.front.y) && (!pair || d < pair.d)) pair = { st, pr, id, d };
        }
      }
    }
    expect(pair).not.toBeNull();
    const { st, pr, id, d } = pair!;
    expect(d).toBeLessThan(2400);
    // Остальные лавки с этим товаром — пусты: выбор только из двух.
    for (const s of shops.shops) if (s !== st && s !== pr && s.stock.includes(id)) s.shelf.set(id, 0);
    C.setPrice(pr, id, COMMERCE.price.max);
    // Покупатель чуть ближе к частнику (на 200 px), чем к казённой точке.
    const t = (d / 2 - 100) / d;
    const x = pr.front.x + (st.front.x - pr.front.x) * t;
    const y = pr.front.y + (st.front.y - pr.front.y) * t;
    const c = createCharacter(sim.entities, sim.ctx.rng, 'citizen', x, y);
    c.loyalty = 0;
    sim.ledger.set(c, 200, 'arrival');
    c.hunger = 100;
    const ns = N.of(c);
    ns.tobacco = 100;
    ns.hygiene = 100;
    ns.news = 100;
    ns.reader = false;
    c.inventory.remove('cigarettes', c.inventory.count('cigarettes'));
    c.inventory.remove('soap', c.inventory.count('soap'));
    if (id === 'cigarettes') {
      ns.smoker = true;
      ns.tobacco = 5;
    } else ns.hygiene = 5;
    const extra = (shops.priceAt(c, pr, id) ?? 0) - (shops.priceAt(c, st, id) ?? 0);
    expect(extra * COMMERCE.buyer.pxPerToken).toBeGreaterThan(200);
    const w1 = N.want(c, true);
    expect(w1?.shop).toBe(st);
    // В дешёвой пусто — идёт к частнику, дороже.
    st.shelf.set(id, 0);
    ns.shopAt = 0;
    const w2 = N.want(c, true);
    expect(w2?.shop).toBe(pr);
    // Денег — ровно на казённую цену: к дорогому частнику «не на что».
    sim.ledger.set(c, (shops.priceAt(c, st, id) ?? 0) + N.rentDue(c) + 12, 'arrival');
    ns.shopAt = 0;
    expect(N.want(c, true)).toBeNull();
  });

  test('живой город: заказы и доставки идут, расхождение счетов 0', { timeout: 600_000 }, () => {
    const sim = sim3();
    spawnPopulation(sim.ctx, AI.citizens);
    const C = sim.ctx.commerce!;
    run(sim, 300);
    console.log(`торговля за 5 мин: ${C.summary()}`);
    expect(C.stats.orders).toBeGreaterThan(0);
    expect(C.stats.delivered).toBeGreaterThan(0);
    expect(drift(sim)).toBeLessThan(1e-6);
  });
});
