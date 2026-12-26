/** Жильё и мебель за деньги, ночлег бездомного игрока (docs/households.md). */
import { beforeEach, describe, expect, test } from 'vitest';
import { USE_TEXT } from '../src/config/hints';
import { HOME_GOODS, HOME_MARKET, HOMELESS_PLAYER, type HomeGood } from '../src/config/homeMarket';
import { HOUSEHOLDS } from '../src/config/households';
import { NEEDS } from '../src/config/needs';
import { T } from '../src/world/tiles';
import { clock, family, player, save, skip, town, wait, type Sim } from './homeKit';

describe('жильё за деньги: игрок', () => {
  let sim: Sim;
  let w: ReturnType<typeof player>;
  beforeEach(() => {
    sim = town();
    w = player(sim);
    sim.ctx.housing.house(w.p);
    sim.ctx.households.update(1);
    clock(sim, 11);
    const at = sim.ctx.homeMarket.spot!;
    w.at(at.x, at.y);
  }, 120000);

  test('окно жилконторы — рядом со стойкой нарядов, закрыто ночью и для разыскиваемых', () => {
    const { homeMarket: M, cwuHq } = sim.ctx;
    expect(w.hint()).toBe(USE_TEXT.homeDesk);
    w.e();
    expect(w.opened).toEqual(['openHome']);
    w.at(cwuHq.applicantSpot!.x, cwuHq.applicantSpot!.y);
    expect(w.hint()).not.toBe(USE_TEXT.homeDesk);
    w.at(M.spot!.x, M.spot!.y);
    w.p.law.wanted = true;
    expect(w.hint()).toBe(USE_TEXT.homeDeskNo);
    expect(w.e()).toContain('розыске');
    w.p.law.wanted = false;
    clock(sim, 23);
    expect(M.desk.refusal(w.p)).toContain('закрыто');
  });

  test('снять, купить, продать: деньги идут в казну, вещи переезжают, квартплата хозяина меньше', () => {
    const { homeMarket: M, housing, households: H, ledger, furnishings: F } = sim.ctx;
    const dorm = w.p.home;
    const own = H.boxes(dorm)[0];
    F.fill(own);
    own.touched = true;
    own.store!.clear();
    own.store!.add('bread', 2);
    w.money(2000);
    const view = M.desk.view(w.p, 'free');
    expect(view.rows.length).toBeGreaterThan(2);
    const rent = view.rows[0].acts[0].act;
    const d = housing.dwellings[Number(rent.split(':')[1])];
    const [t0, m0] = [ledger.treasury.money, w.p.money];
    expect(M.desk.act(w.p, rent).err).toBeUndefined();
    expect(w.p.home).toBe(d.id);
    expect(m0 - w.p.money).toBe(NEEDS.rent.perDay[d.kind] * HOME_MARKET.deposit);
    expect(ledger.treasury.money - t0).toBe(m0 - w.p.money);
    expect(H.boxes(d.id).reduce((n, o) => n + (o.store?.count('bread') ?? 0), 0) + w.p.inventory.count('bread')).toBeGreaterThanOrEqual(2);
    expect(housing.dwellings[dorm].households).toBe(0);
    // Свободное жильё занято: второй раз не снять.
    expect(M.desk.act(w.p, rent).err).toBeTruthy();
    const full = H.rentOf(d.id);
    expect(M.desk.act(w.p, 'own').err).toBeUndefined();
    expect(H.of(d.id)!.owned).toBe(true);
    expect(H.rentOf(d.id)).toBeLessThan(full);
    const m1 = w.p.money;
    expect(M.desk.act(w.p, 'resell').note).toContain('выкупила');
    expect(w.p.money - m1).toBe(Math.round(M.priceOf(d) * HOME_MARKET.resale));
    expect(ledger.drift).toBeCloseTo(0, 5);
  });

  test('обмен: доплата жильцам, семьи меняются местами', () => {
    const { homeMarket: M, housing, households: H, ledger } = sim.ctx;
    w.money(5000);
    const free = housing.dwellings.find((d) => H.vacant(d) && d.kind === 'house')!;
    M.move([w.p], free, false);
    const q = M.swapsFor(w.p)[0];
    expect(q.pay).toBeGreaterThanOrEqual(HOME_MARKET.swap.fee);
    const them = H.members(q.home.id).slice();
    const got = them[0].money;
    expect(M.desk.act(w.p, `swap:${q.home.id}`).err).toBeUndefined();
    expect(w.p.home).toBe(q.home.id);
    expect(them.every((c) => c.home === free.id)).toBe(true);
    expect(them[0].money).toBeGreaterThanOrEqual(got + q.pay);
    expect(ledger.drift).toBeCloseTo(0, 5);
  });

  test('долги: своё выкупают обратно, съёмное меняют на койку', () => {
    const { homeMarket: M, housing, households: H, needs } = sim.ctx;
    w.money(3000);
    M.move([w.p], housing.dwellings.find((d) => H.vacant(d) && d.kind === 'street')!, true);
    w.money(0);
    needs.owe(w.p, H.rentOf(w.p.home) * HOUSEHOLDS.office.evictDays + 1);
    M.daily();
    expect(H.of(w.p.home)!.owned).toBe(false);
    expect(needs.debtOf(w.p)).toBe(0);
    w.money(0);
    needs.owe(w.p, H.rentOf(w.p.home) * HOUSEHOLDS.office.evictDays + 1);
    M.daily();
    expect(housing.of(w.p)!.kind).toBe('dorm');
  });
});

describe('мебель', () => {
  test('заказ игрока: привезли, стоит на клетках, служит срок; в шкаф можно класть, на склад — сдать', () => {
    const sim = town(7);
    const { ctx, map, nav } = sim;
    const { homeMarket: M, furnishings: F, households: H, ledger } = ctx;
    const w = player(sim);
    ctx.housing.house(w.p);
    H.update(1);
    clock(sim, 11);
    w.money(3000);
    M.move([w.p], ctx.housing.dwellings.filter((d) => H.vacant(d) && d.kind === 'house').sort((a, b) => b.room.w * b.room.h - a.room.w * a.room.h)[0], false);
    const home = w.p.home;
    const pois = map.poisOf('furn').length;
    const [c0, m0] = [ledger.cwu.money, w.p.money];
    for (const g of ['trunk', 'bed', 'safe'] as HomeGood[]) expect(M.desk.act(w.p, `order:${g}`).err, g).toBeUndefined();
    const sum = HOME_GOODS.trunk.price + HOME_GOODS.bed.price + HOME_GOODS.safe.price;
    expect(m0 - w.p.money).toBe(sum);
    expect(ledger.cwu.money - c0).toBeLessThan(sum);
    expect(ledger.cwu.money).toBeGreaterThan(c0);
    expect(F.itemsOf(home).some((o) => o.good)).toBe(false);
    const places = ctx.housing.of(w.p)!.places;
    wait(sim, HOME_MARKET.goods.delivery[1] + 10);
    const mine = F.itemsOf(home).filter((o) => o.good);
    expect(mine.map((o) => o.good).sort()).toEqual(['bed', 'safe', 'trunk']);
    expect(map.poisOf('furn').length).toBe(pois + 3);
    expect(ctx.housing.of(w.p)!.places).toBeGreaterThan(places);
    for (const o of mine) {
      expect(map.tileAt(o.x, o.y)).toBe(T.BARRIER);
      expect(nav.isWalkable(o.x, o.y)).toBe(false);
      expect(F.standOf(o), o.kind).toBeTruthy();
    }
    // Все прежние вещи дома по-прежнему доступны.
    for (const o of F.itemsOf(home)) if (o.def.use === 'store' || o.def.use === 'cook') expect(F.standOf(o), o.kind).toBeTruthy();
    const trunk = mine.find((o) => o.good === 'trunk')!;
    w.to(trunk);
    w.e();
    expect(w.opened).toContain('openLoot');
    w.p.inventory.add('camera', 1);
    expect(F.put(w.p, 'camera', 1)!.ok).toBe(true);
    M.sell(w.p, trunk);
    expect(trunk.gone).toBe(true);
    expect(map.tileAt(trunk.x, trunk.y)).toBe(T.INTERIOR);
    expect(H.boxes(home).reduce((n, o) => n + (o.store?.count('camera') ?? 0), w.p.inventory.count('camera'))).toBe(1);
    // Отслужила — вынесли.
    const bed = mine.find((o) => o.good === 'bed')!;
    for (let k = 0; k < HOME_GOODS.bed.life + 1; k++) M.daily();
    expect(bed.gone).toBe(true);
    expect(ctx.housing.of(w.p)!.places).toBe(places);
    expect(ledger.drift).toBeCloseTo(0, 5);
  }, 120000);

  test('семья копит, один берёт отложенное, несёт к окну и платит; ящик бережёт заначку от воров', () => {
    const sim = town(42);
    const { ctx } = sim;
    const { homeMarket: M, households: H, furnishings: F, ledger } = ctx;
    clock(sim, 10);
    const m = family(sim, (q) => H.of(q[0].home)!.wealth === 'rich' && q.length >= 2);
    const home = m[0].home;
    save(sim, m[0], 400);
    const had = F.itemsOf(home).length;
    let bought = 0;
    for (let k = 0; k < 400 && bought < 6; k++) {
      wait(sim, 20);
      const c = m.find((o) => M.fetch(o) || M.collects(o, H.savings(o)));
      if (!c) continue;
      const box = H.errand(c)!;
      H.visit(c, box);
      expect(M.earmark(c)).toBeGreaterThan(0);
      // Отложенное не тратят в лавке и не кладут обратно.
      expect(ctx.needs.budget(c, false)).toBeLessThanOrEqual(c.money - M.earmark(c));
      const purse = c.money;
      H.visit(c, box);
      expect(c.money).toBe(purse);
      if (M.errand(c) && M.serve(c)) bought++;
    }
    wait(sim, HOME_MARKET.goods.delivery[1] + 40);
    expect(bought).toBeGreaterThanOrEqual(2);
    const goods = F.itemsOf(home).filter((o) => o.good);
    expect(goods.length + (ctx.homeMarket.stats.luxury ? 1 : 0)).toBeGreaterThan(0);
    expect(F.itemsOf(home).length).toBe(had + goods.length);
    const safe = goods.find((o) => o.good === 'safe');
    if (safe) {
      expect(H.boxOf(m[0])).toBe(safe);
      expect(H.searchList(home)).not.toContain(safe);
    }
    expect(ledger.drift).toBeCloseTo(0, 5);
  }, 120000);
});

test('житель сам идёт к окну с деньгами', () => {
  const sim = town(42);
  const { ctx } = sim;
  const { homeMarket: M, households: H } = ctx;
  sim.war.command.paused = true;
  sim.insurgency.paused = true;
  clock(sim, 9);
  // У кого заначка есть, а желанного нет — соберутся; даём семьям денег.
  for (const h of H.households()) if (H.members(h.home)[0].family >= 0) save(sim, H.members(h.home)[0], 150);
  let t = 0;
  for (; t < 420 && M.stats.trips < 2; t += 1 / 30) sim.step(1 / 30);
  expect(M.stats.trips, M.summary()).toBeGreaterThanOrEqual(2);
  expect(ctx.ledger.drift).toBeCloseTo(0, 3);
}, 240000);

test('утро: заявки сборщику и почта родным — в шкафах остаётся запас и то, на что копят', () => {
  const sim = town(42);
  const { ctx } = sim;
  const { homeMarket: M, households: H, ledger } = ctx;
  for (const h of H.households()) if (H.members(h.home)[0].family >= 0) save(sim, H.members(h.home)[0], 900);
  const before = M.hoard();
  expect(before.have).toBeGreaterThan(before.cap);
  // Река закрыта — почта не ходит, а заявки берут.
  const supply = (ctx as unknown as { supply?: { blockade: string | null } }).supply;
  if (supply) supply.blockade = 'шлюз ГЭС закрыт';
  M.daily();
  expect(M.stats.mail).toBeGreaterThan(10);
  if (supply) {
    expect(M.stats.kin).toBe(0);
    supply.blockade = null;
  }
  for (let k = 0; k < 4; k++) {
    wait(sim, HOME_MARKET.goods.delivery[1] + 20);
    M.daily();
  }
  expect(M.stats.sent).toBeGreaterThan(1000);
  const after = M.hoard();
  // Лишнее ушло: у каждого — не больше запаса и цели (остаток меньше наименьшего перевода).
  expect(after.have).toBeLessThan(after.cap + after.units * 12);
  expect(ledger.drift).toBeCloseTo(0, 3);
}, 120000);

describe('бездомный игрок', () => {
  let sim: Sim;
  let w: ReturnType<typeof player>;
  beforeEach(() => {
    sim = town(42);
    w = player(sim, 'outcast');
    clock(sim, 11);
  }, 120000);

  test('крыши нет: подстилка и узелок во дворе, подаяние сидя; накопил — койка', () => {
    const { ctx } = sim;
    const { homeMarket: M, households: H, furnishings: F, housing } = ctx;
    expect(housing.house(w.p)).toBeNull();
    const q = M.camp(w.p)!;
    expect(q.user).toBe(w.p);
    expect(M.place).toBe(q);
    w.at(q.x, q.y, q.box.x, q.box.y);
    const bed = F.near(q.box.x, q.box.y, 4).find((o) => o.kind === 'nook')!;
    expect(F.standOf(bed.seats[0])).toBeTruthy();
    const bag = F.items.find((o) => o.kind === 'bundle')!;
    // Ни один узелок не в стене: к нему подходят и открывают (E).
    for (const n of H.nooks) expect(ctx.map.isSolid(Math.floor(n.bag.x / ctx.map.tileSize), Math.floor(n.bag.y / ctx.map.tileSize))).toBe(false);
    const stand = F.standOf(bag)!;
    w.at(stand.x, stand.y, bag.cx, bag.cy);
    w.e();
    expect(w.opened).toContain('openLoot');
    w.p.inventory.add('bread', 1);
    F.open = bag;
    expect(F.put(w.p, 'bread', 1)!.ok).toBe(true);
    F.open = null;
    w.p.health = 10;
    expect(F.take(w.p, bed.seats[0], 'sleep')).toBe(true);
    for (let k = 0; k < 600; k++) F.update(0.5);
    expect(w.p.health).toBeLessThanOrEqual(w.p.maxHealth * HOMELESS_PLAYER.cap + 0.01);
    expect(w.p.health).toBeGreaterThan(12);
    F.leave(w.p);
    // Подают, только если присел.
    const giver = ctx.entities.list.find((c) => c.faction === 'citizen' && !c.isPlayer && c.gang < 0 && c.home >= 0)!;
    w.at(giver.x + 20, giver.y);
    for (const [low, want] of [[false, false], [true, true]] as const) {
      w.p.crouch = low;
      const m0 = w.p.money;
      for (let k = 0; k < 400; k++) {
        ctx.ledger.set(giver, 60, 'start');
        skip(sim, 2);
        giver.x = w.p.x + 15;
        giver.y = w.p.y;
        sim.entities.rebuildHash();
        H.update(1);
      }
      expect(w.p.money > m0).toBe(want);
    }
    w.p.crouch = false;
    w.money(HOUSEHOLDS.office.deposit);
    w.at(M.spot!.x, M.spot!.y);
    expect(M.desk.view(w.p, 'mine').acts[0].act).toBe('bed');
    expect(M.desk.act(w.p, 'bed').err).toBeUndefined();
    expect(housing.of(w.p)!.kind).toBe('dorm');
    wait(sim, HOME_MARKET.tick + 1);
    expect(M.place).toBeNull();
    expect(w.p.inventory.count('bread')).toBe(1);
  });

  test('сохранение: ночлег с узелком; дом, купленная мебель и её содержимое', () => {
    const { ctx } = sim;
    const { homeMarket: M, households: H, furnishings: F, homeCare } = ctx;
    const q = M.camp(w.p)!;
    F.items.find((o) => o.kind === 'bundle')!.store!.add('water', 2);
    const camp = JSON.parse(JSON.stringify(M.save(w.p)));
    w.money(4000);
    M.move([w.p], ctx.housing.dwellings.filter((d) => H.vacant(d) && d.kind === 'house').sort((a, b) => b.room.w * b.room.h - a.room.w * a.room.h)[0], true);
    M.order(w.p, 'trunk');
    wait(sim, HOME_MARKET.goods.delivery[1] + 20);
    const trunk = F.itemsOf(w.p.home).find((o) => o.good === 'trunk')!;
    trunk.store!.add('canned', 3);
    homeCare.setState(w.p.home, 2, 0.7);
    const home = JSON.parse(JSON.stringify(M.save(w.p)));

    const again = town(42);
    const b = player(again, 'outcast');
    again.ctx.housing.house(b.p);
    again.ctx.homeMarket.restore(b.p, camp);
    expect(again.ctx.homeMarket.place).toBeTruthy();
    expect(again.ctx.furnishings.items.find((o) => o.kind === 'bundle')!.store!.count('water')).toBe(2);
    expect(q).toBeTruthy();
    // Дом занят другой семьёй — она переезжает.
    const d = again.ctx.housing.dwellings[home.home];
    const m = family(again, (o) => o.length <= 3).slice();
    if (again.ctx.households.vacant(d)) again.ctx.households.relocate(m, again.ctx.housing.of(m[0]), d, 'common');
    again.ctx.homeMarket.restore(b.p, home);
    expect(b.p.home).toBe(home.home);
    expect(m.every((c) => c.home !== home.home && c.home >= 0)).toBe(true);
    expect(again.ctx.households.of(home.home)!.owned).toBe(true);
    const t2 = again.ctx.furnishings.itemsOf(home.home).find((o) => o.good === 'trunk')!;
    expect(t2.store!.count('canned')).toBe(3);
    expect([t2.x, t2.y]).toEqual([trunk.x, trunk.y]);
    expect(again.ctx.homeCare.litterOf(home.home).length).toBe(2);
  });
});
