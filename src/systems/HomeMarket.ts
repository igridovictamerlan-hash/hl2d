/** Описание системы — docs/households.md («Жильё за деньги», «Мебель», «Без крыши»). */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import { hash01, type Rng } from '../core/rng';
import type { Dwelling } from './Housing';
import type { Furnish } from './Furnishings';
import type { FurnSpot } from '../world/generator/furnishing';
import type { ItemId } from '../config/items';
import { Inventory } from '../entities/Inventory';
import { VALUABLES, unitOf, type Household, type Nook } from './Households';
import { HomeDesk } from './HomeDesk';
import { whereOf } from '../world/places';
import { FURN, ROUGH } from '../config/homeFurniture';
import { HOMELESS_PLAYER, HOME_GOODS, HOME_MARKET as C, type HomeGood } from '../config/homeMarket';
import { HOUSEHOLDS, type Wealth } from '../config/households';
import { ITEMS } from '../config/items';

type Slots = { id: ItemId; qty: number }[];
/** Купленная вещь в дороге: при переезде, из сохранения. */
export interface Thing {
  good: HomeGood;
  worn: number;
  broken: boolean;
  store: Slots;
}

/** Заказ: что везут, кому и когда; paid — сколько вернуть, если встать негде; at — место из сохранения. */
interface Order extends Thing {
  unit: number;
  due: number;
  tries: number;
  paid: number;
  told: boolean;
  spot: FurnSpot | null;
}

/** На что семья или одиночка откладывает. */
type Goal = { kind: 'good'; good: HomeGood } | { kind: 'buy' } | { kind: 'rent'; home: number } | { kind: 'luxury'; item: ItemId };

interface Plan {
  goal: Goal;
  price: number;
  /** Кто пошёл с деньгами к окну; null — деньги ещё дома. */
  buyer: Character | null;
  /** Кто идёт за ними домой и до какого времени его ждут. */
  fetcher: Character | null;
  fetchBy: number;
  until: number;
}

/** Дом игрока в сохранении. */
export interface HomeSave {
  home: number;
  owned: boolean;
  better: boolean;
  goods: (Thing & { spot: FurnSpot | null })[];
  /** Сор и бельё (systems/HomeCare); узелок бездомного. */
  mess: number;
  linen: number;
  bag: Slots;
  debt: number;
}

const slotsOf = (o: { store: Inventory | null }): Slots => (o.store?.slots ?? []).map((s) => ({ id: s.id, qty: s.qty }));

/**
 * Окно жилконторы в приёмной штаба ТС: жильё снимают, покупают и меняют, мебель заказывают со склада ТС — и жители, и игрок
 * (панель — systems/HomeDesk). Деньги настоящие: жители берут отложенное из шкафа, несут к окну и платят (жильё — в казну,
 * мебель — в фонд ТС, часть уходит за стену за привоз). Мебель привозят в тот же день, она стоит на клетках дома и служит
 * свой срок. Здесь же — ночлег бездомного игрока. Своя случайность: общая последовательность мира не сдвигается.
 */
export class HomeMarket {
  enabled = true;
  /** Куда подходят к окну. */
  readonly spot: Vec2 | null;
  readonly stats = { goods: 0, spent: 0, homes: 0, rented: 0, swaps: 0, luxury: 0, mail: 0, kin: 0, sent: 0, delivered: 0, refunds: 0, worn: 0, reclaimed: 0, trips: 0 };
  /** Что видит и может игрок у окна. */
  readonly desk: HomeDesk;
  private readonly rng: Rng;
  private readonly plans = new Map<number, Plan>();
  private readonly thinkAt = new Map<number, number>();
  private orders: Order[] = [];
  /** Подстилка и узелок бездомного игрока. */
  private rough: { nook: Nook; bed: Furnish; bag: Furnish } | null = null;
  private acc = 0;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x40e5a);
    this.desk = new HomeDesk(ctx, this);
    const a = ctx.cwuHq?.applicantSpot;
    this.spot = null;
    for (const dx of a ? [C.office.side, -C.office.side] : []) {
      const n = ctx.nav.nearestWalkable(a!.x + dx, a!.y, 2);
      const p = n >= 0 ? { x: ctx.nav.worldX(n), y: ctx.nav.worldY(n) } : null;
      if (p && Math.abs(p.x - a!.x) > C.office.side / 2 && ctx.map.zoneAtWorld(p.x, p.y)?.kind === 'cwu_hq') {
        this.spot = p;
        break;
      }
    }
    this.spot ??= a ?? null;
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  /** Окно работает: днём, без тревоги и комендантского часа. */
  get open(): boolean {
    const { routine, war } = this.ctx;
    const h = routine.enabled ? routine.hour() : 12;
    return this.enabled && !!this.spot && h >= C.office.hours[0] && h < C.office.hours[1] && war.code !== 'red' && !war.curfew;
  }

  // ——— Цены ———

  /** Цена жилища в собственность; 0 — не продаётся. */
  priceOf(d: Dwelling): number {
    const base = C.price[d.kind];
    return base ? base + C.bed * (Number.isFinite(d.places) ? d.places : 2) : 0;
  }

  depositOf(d: Dwelling): number {
    return d.kind === 'dorm' ? HOUSEHOLDS.office.deposit : this.ctx.needs.fullRent(d.id) * C.deposit;
  }

  /** Где это: «на Заводской улице». */
  where(d: Dwelling): string {
    return whereOf(this.ctx.map.zoneAtWorld(d.at.x, d.at.y));
  }

  /** Стоит ли дома такая вещь (или похожая). */
  has(home: number, good: HomeGood): boolean {
    const G = HOME_GOODS[good];
    return this.ctx.furnishings.itemsOf(home).some((o) => o.kind === G.kind || G.same.includes(o.kind)) || this.orders.some((q) => q.good === good && this.ownerOf(q.unit)?.home === home);
  }

  /** Живой хозяин по номеру хозяйства (Households.unitOf). */
  private ownerOf(unit: number): Character | null {
    let best: Character | null = null;
    for (const c of this.ctx.entities.list) {
      if (!c.alive || unitOf(c) !== unit) continue;
      if (c.home >= 0) return c;
      best = c;
    }
    return best;
  }

  // ——— Сделки ———

  /** Оплатить мебель со склада ТС: часть цены фонд отдаёт за привоз. */
  private payGoods(c: Character, price: number): boolean {
    const L = this.ctx.ledger;
    if (L.afford(c, price) < price) return false;
    L.pay(c, L.cwu, price, 'goods');
    L.burn(L.cwu, Math.round(price * C.goods.import), 'import');
    this.stats.spent += price;
    return true;
  }

  private payHome(c: Character, price: number): boolean {
    const L = this.ctx.ledger;
    if (L.afford(c, price) < price) return false;
    L.pay(c, L.treasury, price, 'housing');
    this.stats.spent += price;
    return true;
  }

  /** Заказать мебель домой; false — не на что. */
  order(c: Character, good: HomeGood): boolean {
    const price = HOME_GOODS[good].price;
    if (!this.payGoods(c, price)) return false;
    const [lo, hi] = C.goods.delivery;
    this.orders.push({ good, worn: 0, broken: false, store: [], unit: unitOf(c), due: this.now + this.rng.range(lo, hi), tries: 0, paid: price, told: false, spot: null });
    this.stats.goods++;
    return true;
  }

  /** Сдать мебель обратно на склад: сколько дадут. */
  sellPrice(o: { good: HomeGood | null; worn: number; broken: boolean }): number {
    return o.good ? Math.round(HOME_GOODS[o.good].price * C.goods.sell * (1 - o.worn) * (o.broken ? 0.5 : 1)) : 0;
  }

  /** Сдать вещь o на склад; что в ней лежало — с собой. */
  sell(c: Character, o: Furnish): number {
    const got = this.ctx.ledger.fromCwu(c, this.sellPrice(o), 'goodsBack');
    this.empty(o, c);
    this.ctx.furnishings.remove(o);
    return got;
  }

  /** Купить жильё, в котором живут. */
  buyOwn(c: Character): boolean {
    const h = this.ctx.households.of(c.home);
    const d = this.ctx.housing.of(c);
    const price = d ? this.priceOf(d) : 0;
    if (!h || h.owned || !price || !this.payHome(c, price)) return false;
    h.owned = true;
    if (h.wealth === 'poor') h.wealth = 'common';
    this.stats.homes++;
    return true;
  }

  /** Казна выкупает жильё обратно: хозяева остаются съёмщиками. */
  resell(c: Character): number {
    const h = this.ctx.households.of(c.home);
    const d = this.ctx.housing.of(c);
    if (!h?.owned || !d) return 0;
    const L = this.ctx.ledger;
    const sum = Math.round(this.priceOf(d) * C.resale);
    const got = L.pay(L.treasury, c, sum, 'resale');
    if (got > 0) h.owned = false;
    return got;
  }

  /** Переехать в свободное d: снять под залог или (own) купить. */
  move(g: Character[], d: Dwelling, own: boolean): boolean {
    const { households: H, housing } = this.ctx;
    const c = g[0];
    if (!H.vacant(d) || !this.payHome(c, own ? this.priceOf(d) : this.depositOf(d))) return false;
    const old = H.of(c.home);
    // Прежнее своё жильё казна выкупает.
    this.resell(c);
    const wealth: Wealth = d.kind === 'villa' ? 'rich' : own || !old ? 'common' : old.wealth;
    H.relocate(g, housing.of(c), d, wealth).owned = own;
    if (own) this.stats.homes++;
    else this.stats.rented++;
    return true;
  }

  /** За долги: жильё в собственности казна забирает обратно, разница — на долг и в заначку. */
  reclaim(h: Household, c: Character): boolean {
    if (!this.enabled || !h.owned || this.resell(c) <= 0) return false;
    this.stats.reclaimed++;
    this.log(C.lines.resold.replace('{who}', this.ctx.households.titleOf(c)));
    return true;
  }

  // ——— Мебель в пути ———

  /** Переезд: купленное едет следом. */
  carry(c: Character, things: Thing[]): void {
    for (const t of things) this.orders.push({ ...t, unit: unitOf(c), due: this.now, tries: 0, paid: this.sellPrice(t), told: true, spot: null });
  }

  /** Мебель на улицу не вынести: склад ТС выкупает, содержимое — с собой. */
  returnGoods(c: Character, things: Thing[]): void {
    for (const t of things) {
      this.ctx.ledger.fromCwu(c, this.sellPrice(t), 'goodsBack');
      this.give(c, t.store);
    }
  }

  private give(c: Character, store: Slots): void {
    for (const s of store) {
      if (s.id === 'cash') c.money += s.qty;
      else c.inventory.add(s.id, s.qty);
    }
  }

  /** Освободить ящик o перед тем, как вынести: по другим шкафам дома, что не влезло — c с собой. */
  private empty(o: Furnish, c: Character | null): void {
    if (!o.store) return;
    const boxes = this.ctx.households.boxes(o.home).filter((q) => q !== o && q.store);
    for (const s of slotsOf(o)) {
      let left = s.qty;
      for (const q of boxes) if (left > 0) left -= q.store!.add(s.id, left);
      if (left > 0 && c) this.give(c, [{ id: s.id, qty: left }]);
      o.store.remove(s.id, s.qty);
    }
  }

  /** Привезли: ставим у стены, где никому не мешает; негде — позже снова, совсем негде — деньги назад. */
  private deliver(now: number): void {
    if (!this.orders.length) return;
    const { furnishings: F, households: H } = this.ctx;
    const later: Order[] = [];
    const list = this.orders;
    this.orders = [];
    for (const q of list) {
      if (now < q.due) {
        later.push(q);
        continue;
      }
      const c = this.ownerOf(q.unit);
      if (!c) continue;
      const G = HOME_GOODS[q.good];
      if (c.home < 0) {
        this.returnGoods(c, [q]);
        continue;
      }
      const spot = q.spot ?? F.spotFor(c.home, G.kind, G.rooms);
      const o = spot && F.place(c.home, G.kind, spot);
      if (!o) {
        q.spot = null;
        // Мешает человек — подождут минуту; места нет вовсе — зайдут позже.
        q.due = now + C.goods.again * (spot ? 1 : 5);
        if (c.isPlayer && !spot && !q.told) this.log(C.lines.waiting.replace('{good}', G.name.toLowerCase()), true);
        q.told ||= !spot;
        if (++q.tries <= C.goods.tries) later.push(q);
        else {
          const got = this.ctx.ledger.fromCwu(c, q.paid, 'goodsBack');
          this.give(c, q.store);
          this.stats.refunds++;
          if (c.isPlayer) this.log(C.lines.refund.replace('{good}', G.name.toLowerCase()).replace('{n}', String(got)), true);
        }
        continue;
      }
      o.good = q.good;
      o.owner = q.unit;
      o.worn = q.worn;
      o.broken = q.broken;
      for (const s of q.store) if (o.store) o.store.add(s.id, s.qty);
      if (c.isPlayer && o.store) o.touched = true;
      if (q.good === 'safe' && !c.isPlayer) H.secure(o, c);
      this.stats.delivered++;
      if (q.told && !q.tries) continue;
      if (c.isPlayer) this.log(C.lines.delivered.replace('{good}', G.name.toLowerCase()), true);
      for (const m of H.members(c.home)) this.ctx.relations?.think(m, 'newThing');
    }
    this.orders.push(...later);
  }

  /** Что ещё везут хозяйству c. */
  coming(c: Character): HomeGood[] {
    return this.orders.filter((q) => q.unit === unitOf(c)).map((q) => q.good);
  }

  // ——— Жители: на что копят и как покупают ———

  /** Сколько из кармана c отложено на покупку: на другое не тратит. */
  earmark(c: Character): number {
    const p = this.enabled && !c.isPlayer ? this.plans.get(unitOf(c)) : undefined;
    return p?.buyer === c ? p.price : 0;
  }

  /** Пора ли c взять из шкафа деньги на покупку (have — сколько там лежит). */
  collects(c: Character, have: number): boolean {
    const p = this.enabled && this.open ? this.plans.get(unitOf(c)) : undefined;
    return !!p && (!p.buyer || !p.buyer.alive) && c.law.phase === 'none' && c.money + have >= p.price + HOUSEHOLDS.purseLow;
  }

  /**
   * Днём c свободен, а в шкафу лежит отложенное: сходить за ним домой. Хватает и того, что в кармане, — сразу к окну. Дом
   * далеко — в другой раз. true — идёт домой.
   */
  fetch(c: Character): boolean {
    const p = this.enabled && !c.isPlayer && this.open ? this.plans.get(unitOf(c)) : undefined;
    if (!p || (p.buyer && p.buyer.alive) || c.home < 0) return false;
    if (c.money >= p.price + HOUSEHOLDS.purseKeep) {
      this.collect(c);
      return false;
    }
    if (p.fetcher && p.fetcher !== c && p.fetcher.alive && this.now < p.fetchBy) return false;
    const d = this.ctx.housing.of(c)!;
    if (Math.hypot(d.at.x - c.x, d.at.y - c.y) > C.trip.seek || !this.collects(c, this.ctx.households.savings(c))) return false;
    if (p.fetcher !== c) p.fetchBy = this.now + C.trip.giveUp;
    p.fetcher = c;
    return this.now < p.fetchBy;
  }

  /** c взял деньги: ему и идти. Сколько должно быть в кармане. */
  collect(c: Character): number {
    const p = this.plans.get(unitOf(c))!;
    p.buyer = c;
    p.until = this.now + C.npc.giveUp;
    return p.price + HOUSEHOLDS.purseLow;
  }

  /** Идти ли c к окну сейчас: деньги с собой, окно открыто. */
  errand(c: Character): boolean {
    const p = this.enabled && !c.isPlayer ? this.plans.get(unitOf(c)) : undefined;
    if (!p || p.buyer !== c || !this.open) return false;
    if (c.money >= p.price) return true;
    this.plans.delete(unitOf(c));
    return false;
  }

  /** c у окна: купить задуманное. */
  serve(c: Character): boolean {
    const unit = unitOf(c);
    const p = this.plans.get(unit);
    if (!p || p.buyer !== c) return false;
    this.plans.delete(unit);
    this.thinkAt.set(unit, this.now + this.pause());
    this.stats.trips++;
    if (!this.settle(c, p)) return false;
    const head = this.ctx.cwuHq.head;
    if (head && Math.hypot(head.x - c.x, head.y - c.y) < 160 && this.rng.chance(0.5)) head.say(this.rng.pick(C.lines.clerk), this.now + 1.4, 2.4);
    return true;
  }

  /** Сделка: c платит за задуманное из кармана. */
  private settle(c: Character, p: { goal: Goal; price: number }): boolean {
    const { households: H, relations } = this.ctx;
    const g = this.group(c);
    const L = C.lines;
    const who = H.titleOf(c);
    const goal = p.goal;
    const say = (s: string) => c.say(s, this.now, 2.8);
    if (goal.kind === 'good') {
      if (!this.order(c, goal.good)) return false;
      say(this.rng.pick(L.order).replace('{good}', FURN[HOME_GOODS[goal.good].kind].name[1]).replace(/^./, (s) => s.toUpperCase()));
    } else if (goal.kind === 'luxury') {
      if (!c.inventory.room(goal.item) || !this.payGoods(c, p.price)) return false;
      c.inventory.add(goal.item, 1);
      this.stats.luxury++;
      say(this.rng.pick(L.order).replace('{good}', ITEMS[goal.item].name.toLowerCase()).replace(/^./, (s) => s.toUpperCase()));
    } else if (goal.kind === 'buy') {
      if (!this.buyOwn(c)) return false;
      say(this.rng.pick(L.home));
      for (const m of g) relations?.think(m, 'newHome');
      this.log(L.bought.replace('{who}', who).replace('{where}', this.where(this.ctx.housing.of(c)!)));
    } else {
      const d = this.ctx.housing.dwellings[goal.home];
      if (!this.move(g, d, false)) return false;
      say(this.rng.pick(L.home));
      for (const m of g) relations?.think(m, 'newHome');
      this.log(L.rented.replace('{who}', who).replace('{where}', this.where(d)));
    }
    return true;
  }

  private pause(): number {
    return this.rng.range(C.npc.planEvery[0], C.npc.planEvery[1]);
  }

  /** Семья целиком или одиночка. */
  private group(c: Character): Character[] {
    return c.family >= 0 ? this.ctx.households.members(c.home).filter((o) => o.family === c.family) : [c];
  }

  /** Раз в planEvery семья решает, на что потратить отложенное. */
  private plan(now: number): void {
    for (const { h, c } of this.units()) {
      const unit = unitOf(c);
      const at = this.thinkAt.get(unit);
      if (at === undefined) {
        // Первое решение — вразброс, а не всем городом сразу.
        this.thinkAt.set(unit, now + this.rng.next() * C.npc.planEvery[1]);
        continue;
      }
      const old = this.plans.get(unit);
      if (old && now > old.until) this.plans.delete(unit);
      if (now < at || (old && now <= old.until)) continue;
      this.thinkAt.set(unit, now + this.pause());
      const p = this.choose(h, c);
      if (p) this.plans.set(unit, { ...p, buyer: null, fetcher: null, fetchBy: 0, until: now + C.npc.giveUp });
    }
  }

  /** Для замера: сколько лежит дома, сколько из этого — запас и цель (выше этого деньги уходят почтой). */
  hoard(): { have: number; cap: number; units: number; over: number } {
    const H = this.ctx.households;
    const out = { have: 0, cap: 0, units: 0, over: 0 };
    for (const { h, c } of this.units()) {
      const g = this.group(c);
      const have = H.savings(c) + this.richest(g).money;
      const cap = this.reserve(h, g) + C.npc.kin.keep[h.wealth] + this.saving(h, c, g);
      out.have += have;
      out.cap += cap;
      out.units++;
      if (have > cap) out.over++;
    }
    return out;
  }

  /** Что не тратят: на чёрный день, на две квартплаты и на хлеб. */
  private reserve(h: Household, g: readonly Character[]): number {
    const { households: H } = this.ctx;
    return C.npc.cushion[h.wealth] + 2 * Math.ceil((H.rentOf(h.home) * g.length) / Math.max(1, H.members(h.home).length)) + HOUSEHOLDS.purseLow;
  }

  /** Чего из желанного дома нет — и есть куда поставить. */
  private wanted(h: Household, family: boolean): HomeGood | undefined {
    const N = C.npc;
    return (family ? N.wants[h.wealth] : N.solo).find((id) => !this.has(h.home, id) && this.fits(h.home, id));
  }

  private fits(home: number, id: HomeGood): boolean {
    return !!this.ctx.furnishings.spotFor(home, HOME_GOODS[id].kind, HOME_GOODS[id].rooms);
  }

  /** За сколько жильцы g могут выкупить свой дом; 0 — уже свой или не продаётся. */
  private ownPrice(h: Household, g: readonly Character[]): number {
    return h.owned || this.ctx.households.members(h.home).length !== g.length ? 0 : this.priceOf(this.ctx.housing.dwellings[h.home]);
  }

  /** Семья из тех, кто копит на своё жильё, а не шлёт родным. */
  private saver(c: Character): boolean {
    return c.family >= 0 && hash01(unitOf(c), 37) < C.npc.kin.savers;
  }

  /** Кто решает за деньги: по одному от каждой семьи и каждый одиночка (не игрок, не банда). */
  private units(): { h: Household; c: Character }[] {
    const out: { h: Household; c: Character }[] = [];
    for (const h of this.ctx.households.households()) {
      const seen = new Set<number>();
      for (const c of this.ctx.households.members(h.home)) {
        if (seen.has(unitOf(c)) || c.isPlayer || c.gang >= 0 || (c.faction !== 'citizen' && c.faction !== 'cwu')) continue;
        seen.add(unitOf(c));
        out.push({ h, c });
      }
    }
    return out;
  }

  private richest(g: readonly Character[]): Character {
    return g.reduce((a, b) => (b.money > a.money ? b : a));
  }

  /** Утром сборщик квартплаты берёт и заявки: кто сам к окну не дошёл, платит дома. */
  private morning(): void {
    const { households: H, housing } = this.ctx;
    for (const { c } of this.units()) {
      const unit = unitOf(c);
      // Кто-то уже идёт с деньгами — пусть дойдёт.
      if (this.plans.get(unit)?.buyer?.alive) continue;
      for (let k = 0; k < C.npc.morning; k++) {
        const h = H.of(c.home);
        const p = this.plans.get(unit) ?? (h && this.choose(h, c));
        this.plans.delete(unit);
        if (!p || !housing.of(c)) break;
        const who = this.richest(this.group(c));
        if (H.savings(c) + who.money < p.price + HOUSEHOLDS.purseLow) break;
        H.draw(who, p.price);
        if (!this.settle(who, p)) break;
        this.stats.mail++;
      }
    }
  }

  /** Утром, вместе с квартплатой: лишнее сверх запаса и того, на что копят, уходит родным вниз по реке. */
  private parcels(): void {
    const { households: H, ledger, relations, supply } = this.ctx;
    const K = C.npc.kin;
    if (supply?.blockade) return;
    let sum = 0;
    for (const { h, c } of this.units()) {
      const g = this.group(c);
      const who = this.richest(g);
      const n = Math.floor((H.savings(c) + who.money - this.reserve(h, g) - K.keep[h.wealth] - this.saving(h, c, g)) * K.share);
      if (n < K.least) continue;
      H.draw(who, n);
      const sent = ledger.burn(who, n, 'kin');
      if (sent <= 0) continue;
      sum += sent;
      this.stats.kin++;
      for (const m of g) relations?.think(m, 'kinSent');
    }
    this.stats.sent += sum;
    if (sum > 0) this.log(C.lines.kin.replace('{n}', String(sum)));
  }

  /** Сколько семья копит сверх запаса: на задуманное, на нужную вещь, на своё жильё. */
  private saving(h: Household, c: Character, g: readonly Character[]): number {
    const want = this.wanted(h, c.family >= 0);
    return Math.max(this.saver(c) ? this.ownPrice(h, g) : 0, this.plans.get(unitOf(c))?.price ?? 0, want ? HOME_GOODS[want].price : 0);
  }

  /** Что нужнее: кровать всем, жильё попросторнее, своё жильё, чего нет из желанного, ценности про запас. */
  private choose(h: Household, c: Character): { goal: Goal; price: number } | null {
    const { ctx } = this;
    const { households: H, housing } = ctx;
    const N = C.npc;
    const d = housing.dwellings[h.home];
    const g = this.group(c);
    const free = H.savings(c) + Math.max(...g.map((o) => o.money)) - this.reserve(h, g);
    if (free < 10) return null;
    const good = (id: HomeGood) => ({ goal: { kind: 'good', good: id } as Goal, price: HOME_GOODS[id].price });
    const family = c.family >= 0;
    if (family && g.length > d.places) {
      if (!this.coming(c).includes('bed') && this.fits(h.home, 'bed')) return free >= HOME_GOODS.bed.price ? good('bed') : null;
      const to = this.best(g.length, h.wealth, d.places);
      if (to && free >= this.depositOf(to)) return { goal: { kind: 'rent', home: to.id }, price: this.depositOf(to) };
    }
    const price = this.ownPrice(h, g);
    if (price && free >= price) return { goal: { kind: 'buy' }, price };
    const want = this.wanted(h, family);
    if (want && free >= HOME_GOODS[want].price) return good(want);
    // Одиночка из общежития — в свою квартиру.
    if (!family && d.kind === 'dorm' && free >= N.flatFrom && this.rng.chance(N.flat)) {
      const to = this.best(1, 'common', 0);
      if (to) return { goal: { kind: 'rent', home: to.id }, price: this.depositOf(to) };
    }
    // Копят дальше: на нужную вещь или на своё жильё.
    if (want || (price && this.saver(c))) return null;
    // Нужное есть. Ценности: их не съест цена на хлеб (и воры о них знают).
    let kept = 0;
    for (const o of H.boxes(h.home)) for (const id of VALUABLES) kept += o.store?.count(id) ?? 0;
    if (kept >= N.keepsakes[h.wealth] * (family ? 1 : 0.5)) return null;
    let u = this.rng.next() * N.luxury.reduce((s, q) => s + q[1], 0);
    const item = (N.luxury.find((q) => (u -= q[1]) < 0) ?? N.luxury[0])[0];
    const cost = ITEMS[item].price ?? 0;
    return cost && free >= cost ? { goal: { kind: 'luxury', item }, price: cost } : null;
  }

  /** Лучшее свободное жильё просторнее over мест (не общежитие и не особняк). */
  private best(n: number, wealth: Wealth, over: number): Dwelling | null {
    const H = this.ctx.households;
    let best: Dwelling | null = null;
    let score = Infinity;
    for (const d of this.ctx.housing.dwellings) {
      if (d.kind === 'dorm' || d.kind === 'villa' || d.places <= over || !H.vacant(d) || [...this.plans.values()].some((p) => p.goal.kind === 'rent' && p.goal.home === d.id)) continue;
      const s = H.fit(d, n, wealth);
      if (s < score) [best, score] = [d, s];
    }
    return best;
  }

  // ——— Обмен ———

  /**
   * Сколько доплатить жильцам дома b, чтобы они переехали в дом a (n — сколько их): разница цен, а если им там хуже
   * (HOUSEHOLDS.place) — ещё и за неудобство.
   */
  swapCost(a: Dwelling, b: Dwelling, n: number, wealth: Wealth): number {
    const H = this.ctx.households;
    const worse = H.fit(a, n, wealth) - H.fit(b, n, wealth);
    const value = (d: Dwelling) => (H.of(d.id)?.owned ? this.priceOf(d) : 0);
    return Math.max(C.swap.fee, Math.ceil(Math.max(value(b) - value(a), worse / C.swap.perToken)));
  }

  /** С кем меняться игроку: дом и доплата, дешевле — раньше. */
  swapsFor(p: Character): { home: Dwelling; who: string; pay: number }[] {
    const { households: H, housing } = this.ctx;
    const mine = housing.of(p);
    if (!mine || mine.reserved) return [];
    const out: { home: Dwelling; who: string; pay: number }[] = [];
    for (const h of H.households()) {
      const d = housing.dwellings[h.home];
      const m = H.members(h.home);
      if (d === mine || d.reserved || d.kind === 'dorm' || !m.length || m.some((c) => c.isPlayer || c.gang >= 0 || unitOf(c) !== unitOf(m[0]) || (c.faction !== 'citizen' && c.faction !== 'cwu'))) continue;
      out.push({ home: d, who: H.titleOf(m[0]), pay: this.swapCost(mine, d, m.length, h.wealth) });
    }
    return out.sort((a, b) => a.pay - b.pay).slice(0, C.swap.offers);
  }

  /** Обменяться: a платит b доплату pay. */
  swap(a: Character[], b: Character[], pay: number): boolean {
    const L = this.ctx.ledger;
    if (L.afford(a[0], pay) < pay) return false;
    L.pay(a[0], b[0], pay, 'swap');
    const H = this.ctx.households;
    H.swap(a, b);
    this.stats.swaps++;
    this.log(C.lines.swapped.replace('{a}', a[0].isPlayer ? 'вы' : H.titleOf(a[0])).replace('{b}', H.titleOf(b[0])).replace('{n}', String(pay)), a[0].isPlayer);
    return true;
  }

  /** Обмен между семьями: тесно одним — просторно другим. */
  private exchange(): void {
    const { households: H, housing } = this.ctx;
    const fams = [...H.households()].map((h) => ({ h, d: housing.dwellings[h.home], m: H.members(h.home).slice() })).filter((q) => q.m[0].family >= 0 && !q.d.reserved && q.d.kind !== 'dorm' && q.m.every((c) => !c.isPlayer && c.family === q.m[0].family));
    let left: number = C.swap.perDay;
    for (const a of fams) {
      if (left <= 0) return;
      if (a.m.length - a.d.places < C.swap.short) continue;
      const rich = H.savings(a.m[0]) + a.m[0].money - C.npc.cushion[a.h.wealth];
      const to = fams
        .filter((b) => b !== a && b.m.length < b.d.places && b.d.places > a.d.places && b.m.length <= a.d.places && b.h.wealth !== 'rich')
        .map((b) => ({ b, pay: this.swapCost(a.d, b.d, b.m.length, b.h.wealth) }))
        .filter((q) => q.pay <= rich)
        .sort((x, y) => x.pay - y.pay)[0];
      if (!to) continue;
      H.draw(a.m[0], to.pay);
      if (!this.swap(a.m, to.b.m, to.pay)) continue;
      fams.splice(fams.indexOf(to.b), 1);
      left--;
    }
  }

  // ——— Раз в сутки (после квартплаты, Households.office) ———

  daily(): void {
    if (!this.enabled) return;
    this.wear();
    this.exchange();
    this.morning();
    this.parcels();
    this.playerDebt();
  }

  /** Вещи служат свой срок: отслужила — на свалку, нужна новая. */
  private wear(): void {
    const { households: H, furnishings: F } = this.ctx;
    for (const o of [...F.items]) {
      if (!o.good || o.gone || !H.members(o.home).length) continue;
      o.worn += 1 / HOME_GOODS[o.good].life;
      if (o.worn < 1 || o.user || o.seats.some((s) => s.user)) continue;
      const c = H.members(o.home).find((m) => unitOf(m) === o.owner) ?? H.members(o.home)[0];
      this.empty(o, c);
      F.remove(o);
      this.stats.worn++;
      if (c.isPlayer) this.log(C.lines.worn.replace('{good}', HOME_GOODS[o.good].name), true);
    }
  }

  /** Игрок задолжал: своё жильё выкупают обратно, съёмное — меняют на койку, коек нет — на улицу. */
  private playerDebt(): void {
    const { ctx } = this;
    const p = ctx.player;
    const H = ctx.households;
    if (!p?.alive || p.home < 0 || p.gang >= 0 || (p.faction !== 'citizen' && p.faction !== 'cwu')) return;
    const h = H.of(p.home);
    const d = ctx.housing.of(p)!;
    if (!h || ctx.needs.debtOf(p) < H.rentOf(p.home) * HOUSEHOLDS.office.evictDays) return;
    if (h.owned && this.reclaim(h, p)) return ctx.needs.repay(p);
    const to = d.kind === 'dorm' ? null : H.bed(null, true);
    if (to) {
      H.relocate([p], d, to, 'poor');
      return this.log(C.lines.playerDebt, true);
    }
    if (p.faction !== 'citizen') return;
    H.expel(p, d);
    this.log(this.camp(p) ? C.lines.playerStreet : HOMELESS_PLAYER.lines.noNook, true);
  }

  // ——— Бездомный игрок ———

  /** Ночлег бездомного игрока: подстилка во дворе (спать) и узелок (вещи). null — не бездомный или мест нет. */
  camp(p: Character): Nook | null {
    const { households: H, furnishings: F } = this.ctx;
    const q = this.enabled && p.isPlayer ? H.nookOf(p) : null;
    if (q && this.rough?.nook === q) return q;
    this.strike(p);
    if (!q) return null;
    const b = q.box;
    const bed = F.rough({ x: b.x - b.w / 2, y: b.y - b.h / 2, w: b.w, h: b.h }, ROUGH.nook, 'nook', b, null);
    const bag = F.rough({ x: q.bag.x - 4, y: q.bag.y - 4, w: 8, h: 8 }, ROUGH.bundle, 'bundle', null, new Inventory(HOMELESS_PLAYER.bundle));
    this.rough = { nook: q, bed, bag };
    return q;
  }

  /** Где ночует бездомный игрок (для карты); null — под крышей. */
  get place(): Vec2 | null {
    return this.rough?.nook ?? null;
  }

  /** Крыша нашлась: узелок — с собой. */
  private strike(p: Character): void {
    const r = this.rough;
    if (!r) return;
    this.give(p, slotsOf(r.bag));
    r.bag.store!.clear();
    this.ctx.furnishings.remove(r.bed);
    this.ctx.furnishings.remove(r.bag);
    if (r.nook.user === p) r.nook.user = null;
    this.rough = null;
  }

  // ——— Сохранение ———

  save(p: Character): HomeSave | undefined {
    if (!this.enabled || (p.home < 0 && !this.rough)) return undefined;
    const { households: H, furnishings: F, homeCare } = this.ctx;
    const h = H.of(p.home);
    const unit = unitOf(p);
    const thing = (o: Furnish) => ({ good: o.good!, worn: o.worn, broken: o.broken, store: slotsOf(o), spot: { x: o.x, y: o.y, w: o.w, h: o.h, face: o.face } });
    return {
      home: p.home,
      owned: h?.owned ?? false,
      better: h?.better ?? false,
      goods: p.home < 0 ? [] : [...F.itemsOf(p.home).filter((o) => o.good && o.owner === unit).map(thing), ...this.orders.filter((q) => q.unit === unit).map((q) => ({ good: q.good, worn: q.worn, broken: q.broken, store: q.store, spot: null }))],
      ...homeCare.stateOf(p.home),
      bag: this.rough ? slotsOf(this.rough.bag) : [],
      debt: this.ctx.needs.debtOf(p),
    };
  }

  /** Вернуть игроку его дом: кто успел там поселиться — переезжает. */
  restore(p: Character, s: HomeSave | undefined): void {
    if (!this.enabled || !s) return;
    const { households: H, housing } = this.ctx;
    const d = housing.dwellings[s.home];
    // Жил во дворе — туда и вернётся, даже если роль дала бы койку.
    if (s.home < 0 && p.home >= 0) {
      H.vacate(p);
      housing.evict(p);
    }
    if (d && !d.reserved) {
      if (p.home !== d.id) H.makeRoom(p, d);
      const h = H.claim(d, 'common', true);
      h.owned = !!s.owned && d.kind !== 'dorm';
      h.better = !!s.better;
      for (const t of s.goods ?? []) {
        if (!(t.good in HOME_GOODS)) continue;
        const store = (t.store ?? []).filter((q) => q.id in ITEMS);
        this.orders.push({ good: t.good, worn: t.worn ?? 0, broken: !!t.broken, store, unit: unitOf(p), due: this.now, tries: 0, paid: 0, told: true, spot: t.spot ?? null });
      }
      this.ctx.homeCare.setState(d.id, s.mess ?? 0, s.linen ?? 0);
      this.deliver(this.now);
    } else if (s.home < 0 && this.camp(p)) for (const q of s.bag ?? []) if (q.id in ITEMS) this.rough!.bag.store!.add(q.id, q.qty);
    if (s.debt > 0) this.ctx.needs.owe(p, s.debt);
  }

  // ——— Шаг ———

  update(dt: number): void {
    if (!this.enabled || (this.acc += dt) < C.tick) return;
    this.acc = 0;
    const now = this.now;
    this.deliver(now);
    this.plan(now);
    // Койку дали или роль сменилась — подстилку убрать.
    const p = this.ctx.player;
    if (p && this.rough && !this.ctx.households.homeless(p) && p.alive) this.strike(p);
  }

  private log(text: string, you = false): void {
    this.ctx.bus.emit('log', { text: text.replace(/^[а-яё]/, (s) => s.toUpperCase()), kind: 'world', ...(you ? { you: true } : {}) });
  }

  summary(): string {
    const goals = new Map<string, number>();
    for (const p of this.plans.values()) goals.set(p.goal.kind, (goals.get(p.goal.kind) ?? 0) + 1);
    let owned = 0;
    for (const h of this.ctx.households.households()) if (h.owned) owned++;
    const goods = this.ctx.furnishings.items.filter((o) => o.good && !o.gone).length;
    return `своё жильё ${owned}, купленных вещей ${goods}, планы ${[...goals].map(([k, n]) => `${k} ${n}`).join(' ')}; ${JSON.stringify(this.stats)}`;
  }
}
