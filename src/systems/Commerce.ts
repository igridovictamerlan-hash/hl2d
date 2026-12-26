/** Описание системы — docs/commerce.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { Wallet } from './Ledger';
import type { Crate } from './Supply';
import { goodsOf, type StreetShop, type SupplyTarget } from './StreetShops';
import { COMMERCE } from '../config/commerce';
import { ARBAT } from '../config/arbat';
import { LEDGER } from '../config/ledger';
import { ITEMS, type ItemId } from '../config/items';

/** Хозяйство частной лавки: долг ТС и множители цен по товарам. */
interface Book {
  debt: number;
  mul: Map<ItemId, number>;
  /** Продано за текущий период и кончался ли товар за период. */
  sold: Map<ItemId, number>;
  out: Set<ItemId>;
  /** За всё время: выручка, опт и прибыль хозяину (ток.) — живёт ли лавка (для замера). */
  revenue: number;
  wholesale: number;
  profit: number;
}

/** Итог последней сдачи коробки в частную лавку (для сообщения игроку-курьеру). */
export interface DeliveryNote {
  paid: number;
  debt: number;
  returned: number;
}

/**
 * Торговля — этап 3 «настоящей экономики» (поверх счетов и нужд): лавки — хозяйства. Казённые точки (магазин ТС,
 * ларьки) — как раньше: цены Протектората, выручка в фонд ТС, товар со склада даром. Частные лавки и кафе (с продавцом,
 * не магазин ТС) — у продавца-хозяина: товар оплачивают фонду ТС оптом при доставке (не хватает — в долг до предела,
 * сверх — обратно на склад), цены на каждый товар ставят сами по спросу (`mul`), раз в сутки платят патент в казну, а
 * всё сверх оборотных уходит хозяину. Курьеры возят товар по заказам (`need`): кончается товар — лавка заказывает
 * именно его, срочное и близкое — первым.
 *
 * Своя случайность (общую не трогает). `enabled = false` — мир ровно прежний: StreetShops и мозги идут по старым
 * веткам (supplyNeed по заполненности лавки, цены ×1, оклад и доля продавцам, касса — в фонд ТС).
 */
export class Commerce {
  enabled = true;
  readonly rng: Rng;
  readonly stats = {
    orders: 0, delivered: 0, wholesale: 0, units: 0, returned: 0, debtTaken: 0, debtPaid: 0, tax: 0, taxShort: 0,
    profit: 0, profits: 0, days: 0, soldOut: 0, rises: 0, cuts: 0, revenue: 0, sales: 0,
  };
  /** Последняя сдача коробки в частную лавку. */
  last: DeliveryNote = { paid: 0, debt: 0, returned: 0 };
  private readonly books = new Map<StreetShop, Book>();
  private readonly privateTills = new Set<Wallet>();
  private acc = 0;
  private lastHour = -1;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0xc0ffe3);
    for (const s of ctx.shops?.shops ?? []) {
      if (!this.isPrivate(s)) continue;
      this.books.set(s, { debt: 0, mul: new Map(s.stock.map((id) => [id, COMMERCE.price.anchor] as [ItemId, number])), sold: new Map(), out: new Set(), revenue: 0, wholesale: 0, profit: 0 });
      this.privateTills.add(s.till);
    }
    // Частные кассы не сдаются в фонд ТС, частный лавочник не получает оклада ТС.
    ctx.ledger.keepTill = (w) => this.enabled && this.privateTills.has(w);
    ctx.economy.wageless = (c) => this.enabled && this.privateVendor(c);
  }

  // ——— Собственность ———

  /** Частная лавка: из списка COMMERCE.privateShops (еда и курево), с продавцом; не магазин ТС и не ларёк. */
  isPrivate(s: StreetShop): boolean {
    return s.kind !== 'kiosk' && s.sub !== 'cwu' && COMMERCE.privateShops.includes(s.sub) && !!s.vendorSpot && s.stock.length > 0;
  }

  /** c — хозяин частной лавки (продавец за её прилавком). */
  privateVendor(c: Character): boolean {
    for (const s of this.books.keys()) if (s.vendor === c) return true;
    return false;
  }

  /** Подпись лавки для игрока: казённая или частная, и подсказка. */
  ownerOf(s: StreetShop): { title: string; hint: string } {
    const L = COMMERCE.lines;
    return this.books.has(s) ? { title: L.privateTitle, hint: L.privateHint } : { title: L.stateTitle, hint: L.stateHint };
  }

  /**
   * Сколько курьеров нужно городу: по одному на COMMERCE.couriers.perPoints точек снабжения (лавки, ларьки, столовая),
   * не меньше штатных и не больше max.
   */
  get couriers(): number {
    const shops = this.ctx.shops;
    const points = (shops?.shops.filter((s) => s.stock.length).length ?? 0) + (shops?.serveSpot ? 1 : 0);
    return Math.min(COMMERCE.couriers.max, Math.ceil(points / COMMERCE.couriers.perPoints));
  }

  /** Выставить множитель цены товара частной лавки (тесты, отладка): в пределах и не ниже «опт + наценка». */
  setPrice(s: StreetShop, id: ItemId, mul: number): void {
    const b = this.books.get(s);
    if (b) b.mul.set(id, Math.min(COMMERCE.price.max, Math.max(this.floor(), mul)));
  }

  /** Курьер взял заказ (StreetShops.claimSupply). */
  ordered(): void {
    this.stats.orders++;
  }

  debtOf(s: StreetShop): number {
    return this.books.get(s)?.debt ?? 0;
  }

  // ——— Цены ———

  /** Множитель цены товара в лавке (казённые точки — ×1). */
  mul(s: StreetShop, id: ItemId): number {
    if (!this.enabled) return 1;
    return this.books.get(s)?.mul.get(id) ?? 1;
  }

  /** Нижний предел множителя: не ниже min и не ниже «опт + наименьшая наценка». */
  private floor(): number {
    return Math.max(COMMERCE.price.min, COMMERCE.wholesale + COMMERCE.price.markup);
  }

  /** Продана штука за paid ток. (StreetShops.buy): спрос за период, кончился ли товар, выручка частника. */
  sold(s: StreetShop, id: ItemId, paid: number): void {
    if (!this.enabled) return;
    const left = s.shelf.get(id) ?? 0;
    if (left <= 0) this.stats.soldOut++;
    const b = this.books.get(s);
    if (!b) return;
    this.stats.revenue += paid;
    if (b) b.revenue += paid;
    this.stats.sales++;
    b.sold.set(id, (b.sold.get(id) ?? 0) + 1);
    if (left <= 0) b.out.add(id);
  }

  /** Раз в период: цены частников по спросу и полкам. */
  private reprice(): void {
    const P = COMMERCE.price;
    const lo = this.floor();
    for (const [s, b] of this.books) {
      for (const id of s.stock) {
        const m = b.mul.get(id) ?? 1;
        const n = b.sold.get(id) ?? 0;
        const shelf = s.shelf.get(id) ?? 0;
        let next: number;
        if (b.out.has(id) || shelf <= 0 || n >= Math.max(P.fastMin, s.perItem * P.fast)) {
          next = m + P.step;
          this.stats.rises++;
        } else if (shelf >= s.perItem && n === 0) {
          next = m - P.step;
          this.stats.cuts++;
        } else next = m + (P.anchor - m) * P.relax;
        b.mul.set(id, Math.min(P.max, Math.max(lo, Math.round(next * 100) / 100)));
      }
      b.sold.clear();
      b.out.clear();
    }
  }

  /**
   * Множители цен у частников (для замера): средний, разброс, сколько товаров у границ. goods — без одежды ателье
   * (её много и продаётся редко — среднее по всем товарам тонет в ней).
   */
  priceSummary(goods = false): { mean: number; lo: number; hi: number; atMin: number; atMax: number; n: number } {
    let sum = 0;
    let n = 0;
    let atMin = 0;
    let atMax = 0;
    let lo = Infinity;
    let hi = -Infinity;
    const floor = this.floor();
    for (const b of this.books.values()) {
      for (const [id, m] of b.mul) {
        if (goods && ITEMS[id].gear?.cloth) continue;
        sum += m;
        n++;
        lo = Math.min(lo, m);
        hi = Math.max(hi, m);
        if (m <= floor + 1e-9) atMin++;
        if (m >= COMMERCE.price.max - 1e-9) atMax++;
      }
    }
    return { mean: n ? sum / n : 1, lo: n ? lo : 1, hi: n ? hi : 1, atMin, atMax, n };
  }

  /** Долг всех лавок перед ТС. */
  get debt(): number {
    let d = 0;
    for (const b of this.books.values()) d += b.debt;
    return d;
  }

  // ——— Опт ———

  /** Оптовая цена штуки (ток., дробная). */
  unit(id: ItemId): number {
    // Прейскурант ТС (systems/Earnings): опт идёт за розничной ценой Протектората.
    return (ITEMS[id].price ?? LEDGER.import.perUnit) * this.ctx.economy.priceIndex(id) * COMMERCE.wholesale;
  }

  /** Сколько лавка может потратить на опт сейчас: касса плюс свободный кредит. */
  purse(s: StreetShop): number {
    const b = this.books.get(s);
    if (!b) return Infinity;
    return Math.max(0, s.till.money) + Math.max(0, COMMERCE.credit - b.debt);
  }

  /**
   * Сдача товара в лавку (StreetShops.deliver): частная платит фонду ТС оптом за n штук — что не по карману (касса
   * плюс свободный кредит), не принимает. Возвращает, сколько штук принято.
   */
  accept(s: StreetShop, id: ItemId, n: number): number {
    const b = this.books.get(s);
    if (!this.enabled || !b || n <= 0) return n;
    const u = this.unit(id);
    const can = this.purse(s);
    let k = n;
    while (k > 0 && Math.round(k * u) > can) k--;
    const cost = Math.round(k * u);
    const L = this.ctx.ledger;
    const paid = cost > 0 ? L.pay(s.till, L.cwu, cost, 'wholesale') : 0;
    const owe = cost - paid;
    b.debt += owe;
    this.stats.wholesale += paid;
    b.wholesale += cost;
    this.stats.debtTaken += owe;
    this.stats.units += k;
    this.stats.returned += n - k;
    this.last.paid += paid;
    this.last.debt += owe;
    this.last.returned += n - k;
    return k;
  }

  /** Начать учёт новой сдачи коробки (для сообщения игроку). */
  beginDelivery(): void {
    this.last = { paid: 0, debt: 0, returned: 0 };
  }

  /** Сколько стоит опт на докупку до полных полок (ток.). */
  private restockCost(s: StreetShop): number {
    let c = 0;
    for (const id of s.stock) c += Math.max(0, s.perItem - (s.shelf.get(id) ?? 0)) * this.unit(id);
    return c;
  }

  /** Погасить долг лавки из кассы — всё, что сверх keep. */
  private repay(s: StreetShop, b: Book, keep: number): void {
    if (b.debt <= 0) return;
    const L = this.ctx.ledger;
    const paid = L.pay(s.till, L.cwu, Math.min(b.debt, s.till.money - keep), 'shopDebt');
    b.debt -= paid;
    this.stats.debtPaid += paid;
  }

  // ——— Заказы и курьеры ———

  /** Товары, которые лавка заказывает: полка ниже reorder и на складе есть (частная — продавец на месте). */
  private lowItems(s: StreetShop): ItemId[] {
    const port = this.ctx.supply;
    const lim = s.perItem * COMMERCE.order.reorder;
    return s.stock.filter((id) => (s.shelf.get(id) ?? 0) < lim && port.count(id) > 0);
  }

  /** Лавка может заказать сейчас: частной — продавец на месте и хоть штука по карману. */
  private canOrder(s: StreetShop, low: readonly ItemId[]): boolean {
    if (!low.length) return false;
    const b = this.books.get(s);
    if (!b) return true;
    if (!this.ctx.shops.open(s)) return false;
    const can = this.purse(s);
    return low.some((id) => Math.round(this.unit(id)) <= can);
  }

  /** Срочность заказа: 1 − заполненность самой пустой полки, за еду и лекарство — плюс essential. */
  private urgency(s: StreetShop, low: readonly ItemId[]): number {
    let u = 0;
    for (const id of low) {
      const f = 1 - (s.shelf.get(id) ?? 0) / s.perItem;
      const d = ITEMS[id];
      u = Math.max(u, f + (d.food || d.heal ? COMMERCE.order.essential : 0));
    }
    return u;
  }

  /**
   * Куда нужнее всего коробка (StreetShops.supplyNeed, пока торговля включена): заказ лавки по товару или суп в
   * столовую. load — коробка уже в руках (прерванная доставка): только туда, где ждут что-то из неё.
   */
  need(load?: readonly Crate[]): SupplyTarget | null {
    const shops = this.ctx.shops;
    const port = this.ctx.supply;
    const from = port.store;
    const O = COMMERCE.order;
    const has = load ? new Set(load.map((c) => c.item)) : null;
    let best: SupplyTarget | null = null;
    let bestScore = -Infinity;
    const dist = (x: number, y: number) => (from ? Math.hypot(x - from.x, y - from.y) : 0);
    for (const s of shops.shops) {
      if (!s.stock.length || (s.supplier && shops.supplierBusy(s.supplier))) continue;
      let low = this.lowItems(s);
      if (has) low = s.stock.filter((id) => has.has(id) && (s.shelf.get(id) ?? 0) < s.perItem * O.reorder);
      if (!this.canOrder(s, low)) continue;
      const score = this.urgency(s, low) * O.urgencyPx - dist(s.front.x, s.front.y);
      if (score > bestScore) {
        bestScore = score;
        best = { shop: s };
      }
    }
    // Столовая: продукты в котёл, когда супа меньше доли low (как раньше).
    const soupF = shops.soupCap ? shops.soup / shops.soupCap : 1;
    const soupFree = !shops.soupSupplier || !shops.supplierBusy(shops.soupSupplier);
    const soupOk = has ? has.has('provisions') : port.count('provisions') > 0;
    if (shops.serveSpot && soupFree && soupOk && soupF < ARBAT.supply.low) {
      const score = (1 - soupF + O.essential) * O.urgencyPx - dist(shops.serveSpot.x, shops.serveSpot.y);
      if (score > bestScore) {
        bestScore = score;
        best = { canteen: true };
      }
    }
    // Коробка в руках, а заказа на неё нет — в любую лавку, где для неё есть место (ближайшую).
    if (!best && has) {
      let bd = Infinity;
      for (const s of shops.shops) {
        if (s.supplier && shops.supplierBusy(s.supplier)) continue;
        if (!s.stock.some((id) => has.has(id) && (s.shelf.get(id) ?? 0) < s.perItem)) continue;
        if (this.books.has(s) && !shops.open(s)) continue;
        const d = dist(s.front.x, s.front.y);
        if (d < bd) {
          bd = d;
          best = { shop: s };
        }
      }
    }
    return best;
  }

  /**
   * Что положить в коробку для лавки: сперва заказанное (самое пустое первым) до полной полки, потом (topUp) прочее
   * некончившееся — до perBox штук и (частной) не дороже кассы с кредитом.
   */
  boxFor(s: StreetShop): Crate[] {
    const port = this.ctx.supply;
    const low = this.lowItems(s).sort((a, b) => (s.shelf.get(a) ?? 0) / s.perItem - (s.shelf.get(b) ?? 0) / s.perItem);
    const rest = COMMERCE.box.topUp
      ? s.stock.filter((id) => !low.includes(id) && port.count(id) > 0).sort((a, b) => (s.shelf.get(a) ?? 0) - (s.shelf.get(b) ?? 0))
      : [];
    let budget = this.purse(s);
    let left: number = COMMERCE.box.perBox;
    const out: Crate[] = [];
    for (const id of [...low, ...rest]) {
      let n = Math.min(left, s.perItem - (s.shelf.get(id) ?? 0), port.count(id));
      const u = this.unit(id);
      if (this.books.has(s)) n = Math.min(n, Math.floor(budget / u));
      if (n <= 0) continue;
      out.push({ item: id, qty: n });
      left -= n;
      if (this.books.has(s)) budget -= n * u;
      if (left <= 0) break;
    }
    return out;
  }

  /** Коробка доставлена (StreetShops.deliver). */
  delivered(): void {
    this.stats.delivered++;
  }

  // ——— Суточный расчёт ———

  /** Раз в сутки: долг ТС, патент в казну, остаток сверх оборотных — хозяину. */
  closeDay(): void {
    const L = this.ctx.ledger;
    const D = COMMERCE.day;
    this.stats.days++;
    for (const [s, b] of this.books) {
      this.repay(s, b, 0);
      const tax = L.pay(s.till, L.treasury, D.tax, 'shopTax');
      this.stats.tax += tax;
      if (tax < D.tax) this.stats.taxShort++;
      const v = s.vendor;
      // Продавца нет (погиб, ещё не вернулся) — касса ждёт.
      if (!v || !v.alive || v.profession !== 'vendor') continue;
      const keep = Math.min(D.keepMax, LEDGER.till.float + this.restockCost(s));
      const extra = Math.floor(s.till.money - keep - b.debt);
      if (extra <= 0) continue;
      const got = L.pay(s.till, v, extra, 'profit');
      this.stats.profit += got;
      b.profit += got;
      this.stats.profits++;
    }
  }

  update(dt: number): void {
    if (!this.enabled) return;
    this.acc += dt;
    if (this.acc >= COMMERCE.period) {
      this.acc = 0;
      this.reprice();
      for (const [s, b] of this.books) this.repay(s, b, LEDGER.till.float);
    }
    const h = this.ctx.routine.hour();
    const H = COMMERCE.day.hour;
    if (this.lastHour >= 0) {
      const crossed = h >= this.lastHour ? this.lastHour < H && H <= h : this.lastHour < H || H <= h;
      if (crossed) this.closeDay();
    }
    this.lastHour = h;
  }

  /** Строка для замера. */
  summary(): string {
    const p = this.priceSummary();
    const g = this.priceSummary(true);
    const S = this.stats;
    let tills = 0;
    for (const s of this.books.keys()) tills += s.till.money;
    return `выручка частников ${S.revenue} ток. за ${S.sales} шт.; заказов ${S.orders}, доставок в лавки ${S.delivered}, опт оплачен ${Math.round(S.wholesale)} ток. за ${S.units} шт. (возвращено ${S.returned}), долг лавок ${Math.round(this.debt)} (взято ${Math.round(S.debtTaken)}, погашено ${Math.round(S.debtPaid)}), налог ${S.tax} (недоплат ${S.taxShort}), прибыль хозяевам ${S.profit} (${S.profits} раз за ${S.days} дн.), кассы частников ${Math.round(tills)}; множитель цены ср. ${p.mean.toFixed(2)} (у нижней границы ${p.atMin}, у верхней ${p.atMax} из ${p.n}; без одежды ${g.mean.toFixed(2)}, ${g.lo.toFixed(2)}…${g.hi.toFixed(2)} на ${g.n} товарах; подъёмов ${S.rises}, снижений ${S.cuts}); товар кончался ${S.soldOut} раз; полки частников ${this.fill().toFixed(2)}; ${this.owners()}`;
  }

  /** Хозяева частных лавок: сколько у них денег и долга за жильё (Needs) — живут ли с лавки. */
  private owners(): string {
    const money: number[] = [];
    let debt = 0;
    let debtors = 0;
    for (const s of this.books.keys()) {
      const v = s.vendor;
      if (!v || !v.alive) continue;
      money.push(Math.round(v.money));
      const d = this.ctx.needs?.debtOf(v) ?? 0;
      debt += d;
      if (d > 0) debtors++;
    }
    const per = [...this.books].map(([s, b]) => `${s.name} ${Math.round(b.revenue)}/${Math.round(b.wholesale)}/${b.profit}`).join(', ');
    return `хозяева: денег ${money.join('/')}, долг за жильё ${debt} у ${debtors}; по лавкам (выручка/опт/прибыль): ${per}`;
  }

  /** Средняя заполненность полок частников. */
  private fill(): number {
    let f = 0;
    let n = 0;
    for (const s of this.books.keys()) {
      f += goodsOf(s) / s.cap;
      n++;
    }
    return n ? f / n : 0;
  }
}
