import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { spawnPopulation } from '../src/systems/Population';
import { createCharacter } from '../src/entities/factory';
import { AI } from '../src/config/ai';
import { NEEDS } from '../src/config/needs';
import { LEDGER } from '../src/config/ledger';
import { ITEMS } from '../src/config/items';
import type { Character } from '../src/entities/Character';
import type { StreetShop } from '../src/systems/StreetShops';

type Sim = ReturnType<typeof makeSim>;

function run(sim: Sim, secs: number): void {
  for (let t = 0; t < secs * 60; t++) sim.step();
}

/** Лавка, где продают id, с продавцом на месте и товаром на полке. */
function openShop(sim: Sim, id: string): StreetShop {
  const s = sim.ctx.shops.shops.find((x) => x.stock.includes(id as never) && x.kind !== 'kiosk' && x.vendorSpot) ?? sim.ctx.shops.shops.find((x) => x.stock.includes(id as never))!;
  if (s.vendorSpot) {
    const v = createCharacter(sim.entities, sim.ctx.rng, 'cwu', s.vendorSpot.x, s.vendorSpot.y);
    v.profession = 'vendor';
    s.vendor = v;
  }
  for (const it of s.stock) s.shelf.set(it, s.perItem);
  return s;
}

/** Горожанин у прилавка с ровно money токенами (через счета), с пустыми карманами (без стартовых сигарет и мыла). */
function shopper(sim: Sim, s: StreetShop, money: number): Character {
  const c = createCharacter(sim.entities, sim.ctx.rng, 'citizen', s.front.x, s.front.y);
  sim.ledger.set(c, money, 'arrival');
  c.hunger = 90;
  sim.ctx.needs!.of(c);
  c.inventory.remove('cigarettes', c.inventory.count('cigarettes'));
  c.inventory.remove('soap', c.inventory.count('soap'));
  return c;
}

describe('нужды и бюджет', () => {
  test('курильщик без курева идёт за сигаретами, покупает пачку и выкуривает по одной', () => {
    const sim = makeSim(12345, { ledger: true, needs: true });
    const N = sim.ctx.needs!;
    const s = openShop(sim, 'cigarettes');
    const c = shopper(sim, s, 60);
    const st = N.of(c);
    st.smoker = true;
    st.tobacco = 10;
    st.hygiene = 100;
    st.news = 100;
    st.reader = false;
    const w = N.want(c, true);
    expect(w?.item).toBe('cigarettes');
    expect(w?.essential).toBe(false);
    const got = N.shop(c, w!.shop, w!.item);
    expect(Array.isArray(got) && got.length).toBe(NEEDS.stock.cigarettes);
    // Сигареты остаются в кармане (раньше покупка «пропадала»), курят по одной.
    expect(c.inventory.count('cigarettes')).toBe(NEEDS.stock.cigarettes);
    expect(N.smoke(c)).toBe(true);
    expect(c.inventory.count('cigarettes')).toBe(NEEDS.stock.cigarettes - 1);
    expect(st.tobacco).toBeGreaterThan(10);
    expect(Math.abs(sim.ledger.drift)).toBeLessThan(1e-6);
  });

  test('бюджет: на курево — только сверх квартплаты и запаса на еду; еду — на последние', () => {
    const sim = makeSim(12345, { ledger: true, needs: true });
    const N = sim.ctx.needs!;
    const H = sim.ctx.housing;
    const d = H.dwellings.find((x) => x.kind === 'dorm' && !x.reserved && x.households === 0)!;
    const s = openShop(sim, 'cigarettes');
    // Денег — ровно квартплата + запас на еду + 3 (пачка дороже).
    const c = shopper(sim, s, 0);
    H.settle([c], d);
    const due = N.rentDue(c);
    expect(due).toBe(NEEDS.rent.perDay.dorm);
    sim.ledger.set(c, due + NEEDS.reserve.food + 3, 'arrival');
    const st = N.of(c);
    st.smoker = true;
    st.tobacco = 5;
    st.hygiene = 100;
    st.reader = false;
    expect(N.budget(c, false)).toBe(3);
    expect(N.shop(c, s, 'cigarettes')).toBe('');
    expect(c.inventory.count('cigarettes')).toBe(0);
    // Голоден и без еды — хлеб купит и на «квартирные».
    const bakery = openShop(sim, 'bread');
    c.hunger = 20;
    const w = N.want(c, true);
    expect(w?.essential).toBe(true);
    const got = N.shop(c, bakery, 'bread');
    expect(Array.isArray(got) && got.length).toBeGreaterThan(0);
  });

  test('квартплата: доля дома в казну, не хватило — долг, на следующем сборе гасится первым', () => {
    const sim = makeSim(12345, { ledger: true, needs: true });
    const N = sim.ctx.needs!;
    const L = sim.ledger;
    const H = sim.ctx.housing;
    const d = H.dwellings.find((x) => x.kind === 'street' && !x.reserved && x.households === 0)!;
    const at = sim.economy.window;
    const a = createCharacter(sim.entities, sim.ctx.rng, 'citizen', at.x, at.y);
    const b = createCharacter(sim.entities, sim.ctx.rng, 'citizen', at.x + 20, at.y);
    H.settle([a, b], d);
    const part = Math.ceil(NEEDS.rent.perDay.street / 2);
    L.set(a, 50, 'arrival');
    L.set(b, 2, 'arrival');
    const t0 = L.treasury.money;
    N.collectRent();
    expect(a.money).toBe(50 - part);
    expect(b.money).toBe(0);
    expect(N.debtOf(b)).toBe(part - 2);
    expect(L.treasury.money - t0).toBe(part + 2);
    // Заработал — на следующем сборе платит долг и новую долю.
    L.set(b, 40, 'arrival');
    N.collectRent();
    expect(N.debtOf(b)).toBe(0);
    expect(b.money).toBe(40 - part - (part - 2));
    expect(L.flows.get('rent')?.sum).toBeGreaterThan(0);
    expect(Math.abs(L.drift)).toBeLessThan(1e-6);
  });

  test('стражник с роднёй в городе шлёт часть жалованья самому бедному в семье', () => {
    const sim = makeSim(12345, { ledger: true, needs: true });
    spawnPopulation(sim.ctx, 40);
    const N = sim.ctx.needs!;
    const at = sim.economy.window;
    let cp: Character | null = null;
    for (let k = 0; k < 30 && !cp; k++) {
      const c = createCharacter(sim.entities, sim.ctx.rng, 'cp', at.x, at.y, false, 1);
      const fam = N.kinOf(c);
      if (fam >= 0 && sim.entities.list.some((o) => o.alive && o.family === fam && o.faction === 'citizen')) cp = c;
    }
    expect(cp).toBeTruthy();
    const fam = N.kinOf(cp!);
    const kin = sim.entities.list.filter((o) => o.alive && o.family === fam && o.faction === 'citizen');
    const poorest = kin.reduce((p, o) => (o.money < p.money ? o : p));
    const m0 = poorest.money;
    sim.ledger.set(cp!, 100, 'arrival');
    sim.economy.onPaid!(cp!, 20);
    expect(poorest.money - m0).toBe(Math.floor(20 * NEEDS.remit.part));
    expect(cp!.money).toBe(100 - Math.floor(20 * NEEDS.remit.part));
    expect(Math.abs(sim.ledger.drift)).toBeLessThan(1e-6);
  });

  test('живой город: покупают по нужде, курят своё, деньги сходятся', { timeout: 300_000 }, () => {
    const sim = makeSim(12345, { ledger: true, needs: true });
    spawnPopulation(sim.ctx, AI.citizens);
    run(sim, 240);
    const N = sim.ctx.needs!;
    console.log(`Нужды: ${JSON.stringify(N.stats)}; куплено: ${[...N.boughtBy].map(([id, n]) => `${id} ${n}`).join(', ')}; ${sim.ledger.summary()}`);
    expect(N.stats.trips).toBeGreaterThan(0);
    expect(N.stats.bought).toBeGreaterThan(0);
    expect(N.stats.smoked).toBeGreaterThan(0);
    expect(Math.abs(sim.ledger.drift)).toBeLessThan(1e-6);
    expect(LEDGER.flows.rent).toBeTruthy();
  });

  test('перекус на свои: при деньгах покупают еду, не дожидаясь голода; без денег — ждут пайка', () => {
    const sim = makeSim(12345, { ledger: true, needs: true });
    const N = sim.ctx.needs!;
    const s = openShop(sim, 'bread');
    const rich = shopper(sim, s, 200);
    const poor = shopper(sim, s, NEEDS.food.snackFrom - 1);
    for (const c of [rich, poor]) {
      const st = N.of(c);
      st.smoker = false;
      st.reader = false;
      st.hygiene = 100;
      for (const q of [...c.inventory.slots]) if (ITEMS[q.id].food) c.inventory.remove(q.id, q.qty);
      c.hunger = (NEEDS.food.below + NEEDS.food.snackBelow) / 2;
    }
    // Голода ещё нет (сытость выше food.below), но перекусить — по карману только богатому.
    const w = N.want(rich, true);
    expect(w?.essential).toBe(false);
    expect(NEEDS.food.snack).toContain(w?.item);
    expect(N.want(poor, true)).toBeNull();
    const got = N.shop(rich, w!.shop, w!.item);
    expect(Array.isArray(got) && got.length).toBe(1);
    expect(N.stats.snacks).toBe(1);
  });

  test('стражник на городском посту отлучается в лавку рядом, на пограничном КПП — нет', () => {
    const sim = makeSim(12345, { ledger: true, needs: true });
    const N = sim.ctx.needs!;
    const s = openShop(sim, 'cigarettes');
    const cp = createCharacter(sim.entities, sim.ctx.rng, 'cp', s.front.x + 60, s.front.y, false, 1);
    sim.ledger.set(cp, 80, 'arrival');
    const st = N.of(cp);
    cp.inventory.remove('cigarettes', cp.inventory.count('cigarettes'));
    st.smoker = true;
    st.tobacco = 5;
    st.hygiene = 100;
    st.reader = false;
    let w = null;
    for (let k = 0; k < 40 && !w; k++) {
      st.shopAt = 0;
      w = N.cpBreak(cp);
    }
    expect(w?.item).toBe('cigarettes');
    expect(N.stats.cpBreaks).toBeGreaterThan(0);
    // Тревога — не до перекуров.
    sim.war.code = 'yellow';
    st.shopAt = 0;
    for (let k = 0; k < 20; k++) expect(N.cpBreak(cp)).toBeNull();
  });

  test('стражник на маршруте заходит в ларёк за куревом', () => {
    const sim = makeSim(12345, { ledger: true, needs: true });
    const N = sim.ctx.needs!;
    const s = openShop(sim, 'cigarettes');
    const cp = createCharacter(sim.entities, sim.ctx.rng, 'cp', s.front.x + 40, s.front.y, false, 1);
    sim.ledger.set(cp, 80, 'arrival');
    const st = N.of(cp);
    cp.inventory.remove('cigarettes', cp.inventory.count('cigarettes'));
    st.smoker = true;
    st.tobacco = 5;
    st.hygiene = 100;
    st.reader = false;
    // Шанс захода — NEEDS.cp.chance за маршрут: несколько маршрутов подряд.
    let w = null;
    for (let k = 0; k < 40 && !w; k++) {
      st.shopAt = 0;
      w = N.cpErrand(cp);
    }
    expect(w?.item).toBe('cigarettes');
    const got = N.shop(cp, w!.shop, w!.item);
    expect(Array.isArray(got) && got.length).toBeGreaterThan(0);
    expect(cp.inventory.count('cigarettes')).toBeGreaterThan(0);
    expect(N.stats.cpTrips).toBeGreaterThan(0);
  });
});
