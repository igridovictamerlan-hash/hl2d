/** Описание системы — docs/needs.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { StreetShop } from './StreetShops';
import { hash01 } from '../core/rng';
import { NEEDS } from '../config/needs';
import { HOUSEHOLDS } from '../config/households';
import { ITEMS, type ItemId } from '../config/items';
import { adjustLoyalty } from './Loyalty';
import { COMMERCE } from '../config/commerce';

/** Нужды человека (0..100, больше — лучше) и привычки (из номера человека — без общей случайности). */
export interface NeedState {
  tobacco: number;
  hygiene: number;
  news: number;
  smoker: boolean;
  reader: boolean;
  /** Не ходить за покупками раньше (с). */
  shopAt: number;
  /** Курит на посту до (с) — огонёк ставит эта система (ВС). */
  smokeUntil: number;
}

/** Чего не хватает: что купить, где и обязательно ли (еда, лекарство — из всех денег). */
export interface Want {
  item: ItemId;
  shop: StreetShop;
  essential: boolean;
}

type Kind = 'food' | 'medicine' | 'tobacco' | 'hygiene' | 'news' | 'snack' | 'pantry';

/** Где можно закурить на ходу (состояния мозга жителя и стражи). */
const smokeStates = new Set(NEEDS.tobacco.states);

/** Кто живёт по нуждам: горожане, рабочие ТС, стража (не игрок — у него свои решения). */
function consumer(c: Character): boolean {
  return c.alive && !c.isPlayer && (c.faction === 'citizen' || c.faction === 'cwu' || c.faction === 'cp');
}

/** Кто платит за жильё: горожане и рабочие ТС со своим домом (не бойцы банд — общага их). */
function tenant(c: Character): boolean {
  return c.alive && c.home >= 0 && c.gang < 0 && (c.faction === 'citizen' || c.faction === 'cwu');
}

/** Состояние машины мозга (общая часть мозгов жителя и стражи). */
function stateOf(c: Character): string {
  return (c.brain as { fsm?: { current: string } } | null)?.fsm?.current ?? '';
}

/**
 * Нужды и бюджет жителей — этап 2 «настоящей экономики» (поверх счетов, systems/Ledger). У человека кроме голода —
 * курево (курильщики), гигиена, новости (кто читает газету); вещи расходуются: сигарету выкуривают (перекур, пост),
 * мыло тратят дома, газету читают дома. Чего не хватает — то и идут покупать (`want` → состояние «shopping» с целью):
 * в ближайшую открытую лавку, где это лежит на полке; на необязательное — только сверх квартплаты и запаса на еду
 * (`budget`). Раз в сутки — квартплата в казну, долг — дурное настроение и лояльность. Стража заходит в ларьки на
 * маршруте, курит на посту, часть жалованья шлёт родне.
 *
 * Своя случайность (общая не сдвигается). `enabled = false` в безголовых тестах прежнего поведения: мозги ведут себя
 * как раньше, сбора квартплаты и переводов нет.
 */
export class Needs {
  enabled = true;
  readonly rng: Rng;
  readonly stats = {
    smoked: 0, onTheGo: 0, cravings: 0, washed: 0, read: 0, trips: 0, cpTrips: 0, cpBreaks: 0, snacks: 0, bought: 0, spent: 0, broke: 0, treats: 0,
    rentDays: 0, rentPaid: 0, rentShort: 0, remitted: 0, remits: 0,
  };
  /** Купил по нужде: товар → штук (для замера). */
  readonly boughtBy = new Map<ItemId, number>();
  private readonly state = new WeakMap<Character, NeedState>();
  /** Долг за жильё по номеру человека (переживает возрождение). */
  private readonly debt = new Map<number, number>();
  private acc = 0;
  private lastHour = -1;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x4eed5);
    ctx.economy.onPaid = (c, paid) => this.remit(c, paid);
  }

  // ——— Нужды человека ———

  of(c: Character): NeedState {
    let s = this.state.get(c);
    if (!s) {
      const N = NEEDS;
      const pid = c.pid;
      const smoker = hash01(pid, 11) < (c.faction === 'cp' ? N.tobacco.cpShare : N.tobacco.share);
      const reader = hash01(pid, 12) < (c.loyalty >= 30 ? N.news.loyalShare : N.news.share);
      // Начальные нужды — вразброс (кто-то только что покурил, кто-то давно).
      s = {
        tobacco: 40 + hash01(pid, 13) * 60,
        hygiene: 50 + hash01(pid, 14) * 50,
        news: 30 + hash01(pid, 15) * 70,
        smoker,
        reader,
        shopAt: 0,
        smokeUntil: 0,
      };
      this.state.set(c, s);
      // С собой при старте: курильщику — немного сигарет, кому-то — кусок мыла (не у всех пусто с первой минуты).
      if (smoker) c.inventory.add('cigarettes', 1 + Math.floor(hash01(pid, 16) * N.start.cigarettes));
      if (hash01(pid, 17) < N.start.soap) c.inventory.add('soap', 1);
    }
    return s;
  }

  update(dt: number): void {
    if (!this.enabled) return;
    this.acc += dt;
    if (this.acc >= NEEDS.tick) {
      const step = this.acc;
      this.acc = 0;
      this.tickNeeds(step);
    }
    // Квартплата — раз в сутки, в NEEDS.rent.hour.
    const h = this.ctx.routine.hour();
    const H = NEEDS.rent.hour;
    if (this.lastHour >= 0) {
      const crossed = h >= this.lastHour ? this.lastHour < H && H <= h : this.lastHour < H || H <= h;
      if (crossed) this.collectRent();
    }
    this.lastHour = h;
  }

  private tickNeeds(dt: number): void {
    const N = NEEDS;
    const now = this.ctx.law.now;
    for (const c of this.ctx.entities.list) {
      if (!consumer(c)) continue;
      const s = this.of(c);
      const k = (c.asleep ? N.sleepMul : 1) * dt;
      if (s.smoker) s.tobacco = Math.max(0, s.tobacco - N.tobacco.decay * k);
      s.hygiene = Math.max(0, s.hygiene - N.hygiene.decay * k);
      if (s.reader) s.news = Math.max(0, s.news - N.news.decay * k);
      // Тянет — закуривает, где стоит или идёт (на ходу, у бочки, на посту), если есть что; огонёк — пока курит.
      // Перекур (состояние smoke у жителя) огонёк ставит сам — его не гасим.
      if (s.smoker) {
        const st = stateOf(c);
        const can = !c.asleep && smokeStates.has(st);
        if (s.smokeUntil > 0 && (now >= s.smokeUntil || !can)) {
          s.smokeUntil = 0;
          if (st !== 'smoke') c.smoking = false;
        } else if (can && s.smokeUntil <= 0 && s.tobacco < N.tobacco.want && c.inventory.has('cigarettes') && this.smoke(c)) {
          s.smokeUntil = now + N.tobacco.smokeTime;
          c.smoking = true;
          this.stats.onTheGo++;
        }
      }
      // Без курева — тянет; дурное настроение.
      if (s.smoker && s.tobacco < N.tobacco.craving && !c.inventory.has('cigarettes')) this.ctx.relations?.think(c, 'craving');
    }
  }

  /** Выкурить сигарету (если есть): true — закурил. Курильщику без курева — «тянет». */
  smoke(c: Character): boolean {
    const s = this.of(c);
    if (!c.inventory.remove('cigarettes', 1)) {
      if (s.smoker) this.stats.cravings++;
      return false;
    }
    s.tobacco = Math.min(100, s.tobacco + NEEDS.tobacco.refill);
    this.stats.smoked++;
    return true;
  }

  /** Курит ли вообще (перекур — только курильщикам, когда включено). */
  smoker(c: Character): boolean {
    return this.of(c).smoker;
  }

  /** Дома: помыться с мылом, почитать газету — если пора и есть чем. */
  atHome(c: Character): void {
    if (!this.enabled || !consumer(c)) return;
    const s = this.of(c);
    if (s.hygiene < 60 && c.inventory.remove('soap', 1)) {
      s.hygiene = NEEDS.hygiene.refill;
      this.stats.washed++;
    }
    if (s.reader && s.news < 60 && c.inventory.remove('newspaper', 1)) {
      s.news = NEEDS.news.refill;
      this.stats.read++;
    }
  }

  // ——— Бюджет ———

  /** Квартплата на ближайший сбор (доля дома) плюс долг. */
  rentDue(c: Character): number {
    if (!tenant(c)) return 0;
    const d = this.ctx.housing?.dwellings[c.home];
    if (!d) return 0;
    return this.share(d.id, this.rentOf(d.id)) + (this.debt.get(c.pid) ?? 0);
  }

  /** Суточная плата за жилище: у хозяина своего жилья — только вода и свет (systems/Households). */
  private rentOf(home: number): number {
    return this.ctx.households?.enabled ? this.ctx.households.rentOf(home) : this.fullRent(home);
  }

  /** Полная суточная плата съёмщика. */
  fullRent(home: number): number {
    const d = this.ctx.housing?.dwellings[home];
    return d ? NEEDS.rent.perDay[d.kind] : 0;
  }

  /** Доля квартплаты дома: поровну на всех жильцов-плательщиков. */
  private share(home: number, perDay: number): number {
    let n = 0;
    for (const o of this.ctx.entities.list) if (o.home === home && tenant(o)) n++;
    return Math.ceil(perDay / Math.max(1, n));
  }

  /** На что тратят весь кошелёк: еда и лекарство; еда домой — если квартплата отложена (systems/Households). */
  private vital(c: Character, kind: Kind): boolean {
    return kind === 'food' || kind === 'medicine' || (kind === 'pantry' && !!this.ctx.households?.covered(c, this.rentDue(c)));
  }

  /** Сколько можно потратить: на еду и лекарства — всё, на остальное — сверх квартплаты и запаса на еду. */
  budget(c: Character, essential: boolean): number {
    return essential ? c.money : Math.max(0, c.money - this.rentDue(c) - NEEDS.reserve.food - (this.ctx.homeMarket?.earmark(c) ?? 0));
  }

  debtOf(c: Character): number {
    return this.debt.get(c.pid) ?? 0;
  }

  // ——— Что купить и где ———

  /** Чего не хватает по порядку важности (что купить; null — ничего). */
  private wants(c: Character): { kind: Kind; items: ItemId[] }[] {
    const N = NEEDS;
    const s = this.of(c);
    const inv = c.inventory;
    const out: { kind: Kind; items: ItemId[] }[] = [];
    const food = inv.slots.reduce((n, q) => n + (ITEMS[q.id].food ? q.qty : 0), 0);
    if (c.hunger < N.food.below && food === 0) {
      const rich = this.budget(c, false) >= N.food.richFrom;
      out.push({ kind: 'food', items: rich ? ['canned', 'bread', 'water'] : [...N.food.prefer] });
    }
    if (c.health < c.maxHealth * N.medicine.below && !inv.slots.some((q) => ITEMS[q.id].heal)) out.push({ kind: 'medicine', items: [...N.medicine.items] });
    if (s.smoker && s.tobacco < N.tobacco.want && !inv.has('cigarettes')) out.push({ kind: 'tobacco', items: ['cigarettes'] });
    if (s.hygiene < N.hygiene.want && !inv.has('soap')) out.push({ kind: 'hygiene', items: ['soap'] });
    if (s.reader && s.news < N.news.want && !inv.has('newspaper')) out.push({ kind: 'news', items: ['newspaper'] });
    // Перекус на свои: деньги есть — поесть по-человечески, не дожидаясь голода и пайка.
    if (food === 0 && c.hunger >= N.food.below && c.hunger < N.food.snackBelow && this.budget(c, false) >= N.food.snackFrom) out.push({ kind: 'snack', items: [...N.food.snack] });
    // Дома пустеет кухня — купить еды в запас (systems/Households).
    if (food <= HOUSEHOLDS.pantry.carry && this.ctx.households?.pantryLow(c)) out.push({ kind: 'pantry', items: [...HOUSEHOLDS.pantry.items] });
    return out;
  }

  /**
   * Открытая лавка не дальше seek, где на полке есть что-то из items по карману: ближайшая, но товар хуже по списку
   * «отодвигает» лавку на rankPx за ступень (за хлебом — мимо ларька с водой). С торговлей (systems/Commerce) цена —
   * настоящая цена лавки, и каждый токен сверх казённой «отодвигает» лавку на COMMERCE.buyer.pxPerToken.
   */
  private shopFor(c: Character, items: readonly ItemId[], money: number, seek: number): { shop: StreetShop; item: ItemId } | null {
    const shops = this.ctx.shops;
    if (!shops) return null;
    const eco = this.ctx.economy;
    const priced = !!this.ctx.commerce?.enabled;
    const level = this.ctx.map.levelAt(c.x, c.y);
    let best: { shop: StreetShop; item: ItemId } | null = null;
    let bestScore = Infinity;
    for (const s of shops.shops) {
      const d = Math.hypot(s.front.x - c.x, s.front.y - c.y);
      if (d >= seek || shops.refusal(s) || this.ctx.map.levelAt(s.front.x, s.front.y) !== level) continue;
      const rank = items.findIndex((id) => s.stock.includes(id) && (s.shelf.get(id) ?? 0) > 0 && (shops.priceAt(c, s, id) ?? Infinity) <= money);
      if (rank < 0) continue;
      let score = d + rank * NEEDS.shop.rankPx;
      if (priced) score += Math.max(0, (shops.priceAt(c, s, items[rank]) ?? 0) - (eco.shopPrice(c, items[rank]) ?? 0)) * COMMERCE.buyer.pxPerToken;
      if (score >= bestScore) continue;
      best = { shop: s, item: items[rank] };
      bestScore = score;
    }
    return best;
  }

  /**
   * За чем идти в лавку (самое важное, что можно купить поблизости), или null. force — не смотреть на откат и шанс
   * (голодный). Тратит свою случайность.
   */
  want(c: Character, force = false, seek: number = NEEDS.shop.seek): Want | null {
    if (!this.enabled || !consumer(c)) return null;
    const s = this.of(c);
    const now = this.ctx.law.now;
    if (!force && now < s.shopAt) return null;
    const list = this.wants(c);
    if (!list.length) return null;
    if (!force && !this.rng.chance(NEEDS.shop.chance)) {
      s.shopAt = now + NEEDS.shop.cooldown / 2;
      return null;
    }
    for (const w of list) {
      const essential = this.vital(c, w.kind);
      const found = this.shopFor(c, w.items, this.budget(c, essential), seek);
      if (found) {
        s.shopAt = now + NEEDS.shop.cooldown;
        this.stats.trips++;
        return { item: found.item, shop: found.shop, essential };
      }
    }
    // Нужно, а не на что (или негде) — не дёргаться каждую секунду.
    s.shopAt = now + NEEDS.shop.cooldown;
    return null;
  }

  /**
   * Перерыв стражника на городском посту: чего-то не хватает (курево, еда, перекус на свои) и лавка не дальше
   * cp.breakSeek — отлучиться купить (шанс cp.breakChance за проверку, откат cp.cooldown). Своя случайность.
   */
  cpBreak(c: Character): Want | null {
    if (!this.enabled || c.faction !== 'cp' || c.isPlayer || this.ctx.war.code !== 'green') return null;
    const s = this.of(c);
    if (this.ctx.law.now < s.shopAt || !this.rng.chance(NEEDS.cp.breakChance)) return null;
    const w = this.want(c, true, NEEDS.cp.breakSeek);
    if (w) {
      s.shopAt = this.ctx.law.now + NEEDS.cp.cooldown;
      this.stats.cpBreaks++;
    }
    return w;
  }

  /** Стража на маршруте: заглянуть в ларёк за куревом или едой (шанс и откат — NEEDS.cp). */
  cpErrand(c: Character): Want | null {
    if (!this.enabled || c.faction !== 'cp' || c.isPlayer || this.ctx.war.code !== 'green') return null;
    const s = this.of(c);
    if (this.ctx.law.now < s.shopAt || !this.rng.chance(NEEDS.cp.chance)) return null;
    const w = this.want(c, true, NEEDS.cp.seek);
    if (w) {
      s.shopAt = this.ctx.law.now + NEEDS.cp.cooldown;
      this.stats.cpTrips++;
    }
    return w;
  }

  /**
   * У прилавка: купить нужное, что здесь продаётся (сперва target), по бюджету — сколько нужно про запас. Ничего не
   * нужно, а деньги есть — изредка «для себя» (цветы, газета). Возвращает купленное ('' — хотел, но не на что).
   */
  shop(c: Character, s: StreetShop, target: ItemId | null): ItemId[] | '' {
    const shops = this.ctx.shops;
    const N = NEEDS;
    const got: ItemId[] = [];
    let wanted = false;
    // Сперва то, за чем шёл (target), потом остальное нужное, что продаётся здесь же.
    const order = this.wants(c).sort((a, b) => Number(!!target && b.items.includes(target)) - Number(!!target && a.items.includes(target)));
    for (const w of order) {
      const essential = this.vital(c, w.kind);
      const id = w.items.find((x) => s.stock.includes(x) && (s.shelf.get(x) ?? 0) > 0);
      if (!id) continue;
      wanted = true;
      const limit = w.kind === 'pantry' ? HOUSEHOLDS.pantry.buy : w.kind === 'food' ? N.stock.food : w.kind === 'snack' ? 1 : id === 'cigarettes' ? N.stock.cigarettes : id === 'soap' ? N.stock.soap : id === 'newspaper' ? N.stock.newspaper : 1;
      for (let k = c.inventory.count(id); k < limit; k++) {
        const price = shops.priceAt(c, s, id) ?? Infinity;
        if (price > this.budget(c, essential)) break;
        const m0 = c.money;
        if (shops.buy(c, s, id) !== null) break;
        this.note(id, m0 - c.money);
        if (w.kind === 'snack') this.stats.snacks++;
        got.push(id);
      }
    }
    if (!got.length && !wanted && this.budget(c, false) >= N.treat.from && this.rng.chance(N.treat.chance)) {
      const id = N.treat.items.find((x) => s.stock.includes(x) && (s.shelf.get(x) ?? 0) > 0);
      if (id) {
        const m0 = c.money;
        if (shops.buy(c, s, id) === null) {
          this.note(id, m0 - c.money);
          this.stats.treats++;
          got.push(id);
          // Цветы — в подарок или домой: в кармане не копятся.
          if (id === 'flowers') c.inventory.remove(id, 1);
        }
      }
    }
    if (wanted && !got.length) {
      this.stats.broke++;
      return '';
    }
    return got;
  }

  private note(id: ItemId, spent: number): void {
    this.stats.bought++;
    this.stats.spent += spent;
    this.boughtBy.set(id, (this.boughtBy.get(id) ?? 0) + 1);
  }

  // ——— Квартплата ———

  /** Сбор квартплаты: жильцы платят в казну свою долю дома и долг; не хватает — долг растёт. */
  collectRent(): void {
    const { ctx } = this;
    const L = ctx.ledger;
    const R = NEEDS.rent;
    this.stats.rentDays++;
    const homes = new Map<number, Character[]>();
    for (const c of ctx.entities.list) {
      if (!tenant(c)) continue;
      const list = homes.get(c.home);
      if (list) list.push(c);
      else homes.set(c.home, [c]);
    }
    for (const [id, list] of homes) {
      const d = ctx.housing?.dwellings[id];
      if (!d) continue;
      const part = Math.ceil(this.rentOf(id) / list.length);
      for (const c of list) {
        const due = part + (this.debt.get(c.pid) ?? 0);
        // Не хватает в кармане — из домашней заначки.
        ctx.households?.draw(c, due);
        const paid = L.pay(c, L.treasury, due, 'rent');
        this.stats.rentPaid += paid;
        const left = due - paid;
        if (left > 0) {
          this.debt.set(c.pid, left);
          this.stats.rentShort++;
          ctx.relations?.think(c, 'rentDebt');
          adjustLoyalty(c, -R.loyalty, 'долг за жильё', c.isPlayer ? ctx.bus : undefined);
          if (c.isPlayer) ctx.bus.emit('log', { text: NEEDS.lines.rentDebt.replace('{n}', String(left)), kind: 'law' });
        } else {
          this.debt.delete(c.pid);
          if (c.isPlayer) ctx.bus.emit('log', { text: NEEDS.lines.rentPaid.replace('{n}', String(paid)), kind: 'world' });
        }
      }
    }
    // Жилконтора: должники закладывают вещи и съезжают, бездомный с деньгами получает койку.
    ctx.households?.office();
  }

  /** Погасить долг за жильё тем, что есть в кармане. */
  repay(c: Character): void {
    const due = this.debt.get(c.pid) ?? 0;
    if (due <= 0) return;
    const left = due - this.ctx.ledger.pay(c, this.ctx.ledger.treasury, due, 'rent');
    if (left > 0) this.debt.set(c.pid, left);
    else this.debt.delete(c.pid);
  }

  /** Долг из сохранения. */
  owe(c: Character, n: number): void {
    this.debt.set(c.pid, n);
  }

  /** Съехал — долг за прежнее жильё списан. */
  forgive(c: Character): void {
    this.debt.delete(c.pid);
  }

  /** Строка HUD игрока-жильца: сколько платить на ближайшем сборе и долг. */
  rentLine(c: Character): string | null {
    if (!this.enabled || !tenant(c)) return null;
    const d = this.ctx.housing?.dwellings[c.home];
    if (!d) return null;
    const debt = this.debt.get(c.pid) ?? 0;
    const part = this.share(d.id, this.rentOf(d.id));
    return `Квартплата ${part} ток. в ${NEEDS.rent.hour}:00${debt ? ` · долг ${debt}` : ''}`;
  }

  // ——— Стража: деньги родне ———

  /** Семья в городе, которую содержит стражник (по номеру человека), или −1. */
  kinOf(c: Character): number {
    const fams = this.ctx.families?.families;
    if (!fams?.length || hash01(c.pid, 21) >= NEEDS.remit.share) return -1;
    return fams[Math.floor(hash01(c.pid, 22) * fams.length)].id;
  }

  /** День жалованья: стражник шлёт родне часть получки — самому бедному взрослому в семье. */
  private remit(c: Character, paid: number): void {
    if (!this.enabled || c.faction !== 'cp' || c.isPlayer || paid <= 0) return;
    const fam = this.kinOf(c);
    if (fam < 0) return;
    let to: Character | null = null;
    for (const o of this.ctx.entities.list) {
      if (o.alive && o.family === fam && o !== c && (o.faction === 'citizen' || o.faction === 'cwu') && (!to || o.money < to.money)) to = o;
    }
    if (!to) return;
    const sent = this.ctx.ledger.pay(c, to, Math.floor(paid * NEEDS.remit.part), 'remittance');
    if (sent <= 0) return;
    this.stats.remits++;
    this.stats.remitted += sent;
    if (to.isPlayer) this.ctx.bus.emit('log', { text: NEEDS.lines.remit.replace('{who}', c.name).replace('{n}', String(sent)), kind: 'world' });
  }
}
