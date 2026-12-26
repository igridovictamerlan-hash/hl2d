/** Описание системы — docs/earnings.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { Dock } from './Supply';
import type { SupplyTarget } from './StreetShops';
import type { TrashPile } from './LaborSystem';
import type { Bench } from './Workshop';
import { EARNINGS } from '../config/earnings';
import { ECONOMY } from '../config/economy';
import { ITEMS, type ItemId } from '../config/items';
import { SUPPLY } from '../config/port';
import { ARBAT } from '../config/arbat';
import { LABOR } from '../config/labor';
import { COMMERCE } from '../config/commerce';
import { LIGHTING } from '../config/lighting';
import { WORKSHOP } from '../config/workshop';

/** Наряд подёнщика: тележка у штабеля, коробка со склада ТС в лавку, куча мусора, смена в цехе (systems/Workshop). */
export type DayTask = { kind: 'dock'; dock: Dock } | { kind: 'supply'; target: SupplyTarget } | { kind: 'clean'; pile: TrashPile } | { kind: 'shift'; bench: Bench };
type Kind = DayTask['kind'];

/**
 * Заработок и цены — этап 6 «настоящей экономики» (после счетов, нужд, торговли, пайка по карточке и казармы). Раньше
 * у простого горожанина не было своего заработка: деньги давали паёк (10 ток. за выдачу — больше квартплаты), родня и
 * бумаги лоялистов, а городу при этом не хватало рук у пирсов и в доставке. Теперь:
 *  - **паёк по трудовой** (`rationTokens`, крючок EconomySystem): токены к пайку — горожанину, который сегодня работал
 *    (подёнщина, бумаги лоялиста); не работавшему — паёк без токенов;
 *  - **подёнщина** (`offer`, работа в CitizenBrain): горожанин, которому не хватает на квартплату и нужное, берёт
 *    наряд ТС из хвостов — штабель у пирса, заказ лавки без курьера, мусор; платит фонд ТС, сдельно;
 *  - **прейскурант ТС по запасу** (`priceIndex`, крючок EconomySystem): товара в городе мало — дорожает, избыток —
 *    уценка, река перекрыта — дороже; цена любой лавки и опт частника идут за ним.
 *
 * Своя случайность (общая не сдвигается). `enabled = false` в безголовых тестах прежнего поведения: паёк с токенами
 * всем, подёнщины нет, цены — ×1.
 */
export class Earnings {
  enabled = true;
  readonly rng: Rng;
  readonly stats = {
    /** Нарядов взято: у пирса, в лавку, уборка, смена в цехе. */
    dock: 0, supply: 0, clean: 0, shift: 0,
    /** Оплачено работ подёнщикам, заработано ими всего, ток. */
    paid: 0, earned: 0,
    /** Хотел на подёнку, а работы нет; мест нет (max); наряд снят без оплаты (бросил, повис); вернулся после проверки ВС. */
    noWork: 0, full: 0, dropped: 0, resumed: 0,
    /** Строк о ценах в журнал. */
    notices: 0,
    /** Паёк горожанину: с токенами (работал), без (не работал). */
    tokens: 0, noTokens: 0,
  };
  /** Заработано подёнщиной по виду работы, ток. */
  readonly earnedBy: Record<Kind, number> = { dock: 0, supply: 0, clean: 0, shift: 0 };
  /** Почему наряд сняли без оплаты (замер): погиб, долго, состояние мозга, бросил по дороге (left). */
  readonly dropWhy = new Map<string, number>();
  /** Кто работал на подёнке (pid → заработано, ток.). */
  readonly workers = new Map<number, number>();
  /** Множитель цены по товару: средний, наименьший, наибольший за прогон; замеров выше ×1. */
  readonly priceLog = new Map<ItemId, { sum: number; n: number; min: number; max: number; above: number; below: number }>();
  /** Кто сейчас на подёнке: что делает и с какого времени. */
  private readonly active = new Map<Character, { task: DayTask; kind: Kind; since: number; paid: boolean; held: number }>();
  private readonly nextCheck = new Map<number, number>();
  private readonly idx = new Map<ItemId, number>();
  /** Спрос по товару: сглаженно отпущено со склада за период, штук; сколько было отпущено к прошлому пересчёту. */
  private readonly rate = new Map<ItemId, number>();
  private readonly lastIssued = new Map<ItemId, number>();
  /** На сколько суток спроса хватит запаса (последний пересчёт) — для замера и подсказки. */
  readonly cover = new Map<ItemId, number>();
  private periods = 0;
  private nextPrice = 0;
  /** Когда человек работал в последний раз (pid → время) — паёк по трудовой. */
  private readonly workedAt = new Map<number, number>();
  private lastNotice = -1e9;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0xea41e);
    const eco = ctx.economy;
    eco.rationTokens = (c) => this.rationTokens(c);
    eco.priceIndex = (id) => this.index(id);
    ctx.law.portPass = (c) => this.portPass(c);
  }

  // ——— Паёк по трудовой ———

  /** Токенов к пайку: горожанину — только если в эти сутки работал; остальным и без системы — как раньше. */
  rationTokens(c: Character): number {
    if (!this.enabled || c.faction !== 'citizen') return ECONOMY.rations.tokens;
    if (this.workedToday(c)) {
      this.stats.tokens++;
      return ECONOMY.rations.tokens;
    }
    this.stats.noTokens++;
    return EARNINGS.ration.idle;
  }

  /** c работал не раньше ration.window с назад (подёнщина, бумаги лоялиста) — отметка в карточке на сутки. */
  workedToday(c: Character): boolean {
    const t = this.workedAt.get(c.pid);
    return t !== undefined && this.ctx.law.now - t < EARNINGS.ration.window;
  }

  /** Отметить работу (подёнщина — сама, бумаги лоялиста — LaborSystem.payPaperwork). */
  worked(c: Character): void {
    if (this.enabled) this.workedAt.set(c.pid, this.ctx.law.now);
  }

  /** Строка подсказки игроку-горожанину: токены к пайку — за работу. */
  tokenLine(c: Character): string | null {
    if (!this.enabled || c.faction !== 'citizen') return null;
    return this.workedToday(c) ? 'Токены к пайку: вы работали — паёк с токенами (отметка на сутки)' : 'Токены к пайку — только работавшим за последние сутки: смена в цехе штаба ТС, пирсы, склад';
  }

  // ——— Подёнщина ———

  /** Горожанин, который может пойти на подёнку (NPC): профессия «гражданин», не в банде, на свободе, днём. */
  private eligible(c: Character): boolean {
    const { ctx } = this;
    if (!c.alive || c.isPlayer || c.faction !== 'citizen' || c.profession !== 'citizen' || c.gang >= 0 || c.law.phase !== 'none') return false;
    if (ctx.war.curfew || ctx.war.code === 'red' || !ctx.supply.store) return false;
    const W = EARNINGS.work;
    const h = ctx.routine.enabled ? ctx.routine.hour() : 12;
    return h >= W.hours[0] && h < W.hours[1];
  }

  /**
   * Шанс пойти на подёнку: денег меньше квартплаты с запасом — часто; сегодня не работал (токены к пайку) и не богат —
   * нередко; чуть больше квартплаты — изредка; богаче — нет.
   */
  pressure(c: Character): number {
    const W = EARNINGS.work;
    const rent = this.ctx.needs?.enabled ? this.ctx.needs.rentDue(c) : 0;
    if (c.money < rent + W.reserve) return W.chance.need;
    if (!this.workedToday(c) && c.money < rent + W.rich) return W.chance.ration;
    if (c.money < rent + W.comfort) return W.chance.spare;
    return 0;
  }

  /**
   * Наряд горожанину c (CitizenBrain.pickJob) или null: раз в check с, с шансом по деньгам, из хвостов, которые не
   * успевают рабочие ТС, — ближайшее с поправкой на оплату. Бронирует штабель, заказ или кучу.
   */
  offer(c: Character): DayTask | null {
    if (!this.enabled || this.active.has(c) || !this.eligible(c)) return null;
    const W = EARNINGS.work;
    const now = this.ctx.law.now;
    if ((this.nextCheck.get(c.id) ?? -1e9) > now) return null;
    this.nextCheck.set(c.id, now + W.check);
    const p = this.pressure(c);
    if (p <= 0 || !this.rng.chance(p)) return null;
    // Смены в цехе — сверх max: их число держат станки.
    let out = 0;
    for (const a of this.active.values()) if (a.kind !== 'shift') out++;
    const shop = !!this.ctx.workshop?.enabled;
    if (out >= W.max && !shop) {
      this.stats.full++;
      return null;
    }
    const t = this.pick(c, out < W.max);
    if (!t) {
      this.stats.noWork++;
      return null;
    }
    this.active.set(c, { task: t, kind: t.kind, since: now, paid: false, held: -1 });
    this.stats[t.kind]++;
    if (this.rng.chance(0.35)) c.say(this.rng.pick(W.lines.go), now, 2.5);
    return t;
  }

  /** За работой в штаб ТС по плану дня (CitizenBrain): смена в цехе, если есть свободный станок. */
  shift(c: Character): DayTask | null {
    if (!this.enabled || this.active.has(c) || !this.eligible(c)) return null;
    const bench = this.ctx.workshop?.claim(c) ?? null;
    if (!bench) return null;
    const t: DayTask = { kind: 'shift', bench };
    this.active.set(c, { task: t, kind: 'shift', since: this.ctx.law.now, paid: false, held: -1 });
    this.stats.shift++;
    return t;
  }

  /** Что есть из хвостов поблизости: ближайшее с поправкой на оплату, не дальше seek; бронь — за c. outside — берут ли на улицу. */
  private pick(c: Character, outside = true): DayTask | null {
    const { ctx } = this;
    const W = EARNINGS.work;
    const sup = ctx.supply;
    const d = (x: number, y: number) => Math.hypot(x - c.x, y - c.y);
    let best: { kind: Kind; score: number } | null = null;
    const consider = (kind: Kind, dist: number, pay: number) => {
      if (dist > W.seek) return;
      const score = dist - pay * W.pxPerToken;
      if (!best || score < best.score) best = { kind, score };
    };
    // Штабель у пирса — когда ящиков, которым есть место на складе, больше, чем успевают докеры.
    // Смена в цехе (systems/Workshop): норма партий разом, поэтому за ней идут и издалека.
    const shop = ctx.workshop;
    if (shop?.enabled && !shop.refusal(c)) {
      const far = d(shop.benches[0].x, shop.benches[0].y);
      if (far <= WORKSHOP.seek) best = { kind: 'shift', score: far - (WORKSHOP.pay.batch * WORKSHOP.norm + WORKSHOP.pay.bonus) * W.pxPerToken };
    }
    const dock = outside && sup.present && this.backlog() >= W.dock.backlog ? this.freeDock(c) : null;
    const crates = this.ctx.commerce?.enabled ? COMMERCE.cart.crates : SUPPLY.cart.crates;
    if (dock) consider('dock', d(dock.spot.x, dock.spot.y), SUPPLY.cart.pay * Math.min(crates, dock.crates.length));
    // Заказ лавки, который не взял курьер.
    const shops = ctx.shops;
    const order = outside && shops && sup.store && ctx.war.code !== 'red' ? shops.supplyNeed() : null;
    if (order && sup.store) consider('supply', d(sup.store.x, sup.store.y), ARBAT.supply.pay);
    // Куча мусора без уборщика рядом.
    const pile = outside ? ctx.labor.nearestTrash(c.x, c.y, true, W.clean.seek) : null;
    if (pile) consider('clean', d(pile.x, pile.y), LABOR.trash.pay);
    const b = best as { kind: Kind; score: number } | null;
    if (!b) return null;
    if (b.kind === 'shift') {
      const bench = shop.claim(c);
      return bench ? { kind: 'shift', bench } : null;
    }
    if (b.kind === 'dock') {
      const k = sup.claim(c);
      return k ? { kind: 'dock', dock: k } : null;
    }
    if (b.kind === 'supply' && order) {
      shops.claimSupply(c, order);
      return { kind: 'supply', target: order };
    }
    if (b.kind === 'clean' && pile) {
      pile.worker = c;
      return { kind: 'clean', pile };
    }
    return null;
  }

  /** Ящиков у пирсов, которым есть место на складе ТС (то, что могли бы везти докеры). */
  backlog(): number {
    const sup = this.ctx.supply;
    let n = 0;
    for (const k of sup.docks) for (const cr of k.crates) if (sup.count(cr.item) < sup.cap(cr.item)) n++;
    return n;
  }

  /** Свободный штабель с ящиками, которым есть место на складе (ближайший к c). */
  private freeDock(c: Character): Dock | null {
    const sup = this.ctx.supply;
    let best: Dock | null = null;
    let bd = Infinity;
    for (const k of sup.docks) {
      if (k.docker || !k.crates.some((cr) => sup.count(cr.item) < sup.cap(cr.item))) continue;
      const dd = Math.hypot(k.spot.x - c.x, k.spot.y - c.y);
      if (dd < bd) {
        bd = dd;
        best = k;
      }
    }
    return best;
  }

  /** c работает на подёнке (NPC с нарядом; игрок-гражданин — всегда, когда работает руками). */
  working(c: Character): boolean {
    return this.enabled && (this.active.has(c) || (c.isPlayer && this.canWork(c)));
  }

  /** Игрок может работать подёнщиком: гражданин (профессия «гражданин»), на свободе. */
  canWork(c: Character): boolean {
    return this.enabled && c.faction === 'citizen' && c.profession === 'citizen' && c.law.phase === 'none';
  }

  /** Поток оплаты работы c: подёнщику — «подённая работа», остальным — сдельная работа ТС. */
  flowOf(c: Character): 'daywork' | 'piece' {
    return this.working(c) ? 'daywork' : 'piece';
  }

  /** Подёнщику c заплатили paid ток. за работу kind (Supply.unloadCart, StreetShops.deliver, LaborSystem.cleanStep). */
  earned(c: Character, paid: number, kind: Kind): void {
    if (!this.working(c)) return;
    this.stats.paid++;
    this.stats.earned += paid;
    this.earnedBy[kind] += paid;
    this.workers.set(c.pid, (this.workers.get(c.pid) ?? 0) + paid);
    this.workedAt.set(c.pid, this.ctx.law.now);
    const a = this.active.get(c);
    if (a) {
      a.paid = true;
      a.since = this.ctx.law.now;
    }
    if (kind !== 'shift' && !c.isPlayer && this.rng.chance(0.3)) c.say(this.rng.pick(EARNINGS.work.lines.done), this.ctx.law.now, 2);
  }

  /**
   * Ушёл с работы (CitizenBrain, выход из состояния work): с грузом — донесёт; остановил ВС (проверка, приказ) — наряд
   * ждёт его (resume); иначе наряд закрыт.
   */
  left(c: Character): void {
    const a = this.active.get(c);
    if (!a || c.carrying || c.cart) return;
    if (c.law.phase !== 'none' && (!a.paid || a.kind === 'shift')) {
      a.held = this.ctx.law.now;
      return;
    }
    if (!a.paid) {
      this.stats.dropped++;
      const why = `ушёл:${a.kind}`;
      this.dropWhy.set(why, (this.dropWhy.get(why) ?? 0) + 1);
    }
    this.active.delete(c);
  }

  /**
   * Пропуск в порт (зона ГЭС, LawSystem.portPass): подёнщик с нарядом у пирса или с тележкой; игрок-гражданин — с
   * тележкой или у штабелей (ближе work.portNear px к месту погрузки).
   */
  portPass(c: Character): boolean {
    if (!this.enabled) return false;
    if (this.ctx.workshop?.allows(c, 'dock')) return c.cart || this.nearDock(c);
    const a = this.active.get(c);
    if (a) return a.kind === 'dock' || c.cart;
    if (!c.isPlayer || !this.canWork(c)) return false;
    return c.cart || this.nearDock(c);
  }

  private nearDock(c: Character): boolean {
    const near = EARNINGS.work.portNear;
    return this.ctx.supply.docks.some((k) => Math.hypot(k.spot.x - c.x, k.spot.y - c.y) < near);
  }

  /**
   * Вернуться к наряду после проверки ВС (CitizenBrain.resumeHaul): штабель, заказ или куча ещё свободны — снова
   * бронь за ним; нет — наряд закрыт.
   */
  resume(c: Character): DayTask | null {
    const a = this.active.get(c);
    if (!this.enabled || !a || a.held < 0 || c.law.phase !== 'none') return null;
    a.held = -1;
    a.since = this.ctx.law.now;
    const t = a.task;
    const sup = this.ctx.supply;
    let ok = false;
    if (t.kind === 'dock') {
      const k = t.dock.docker && t.dock.docker !== c ? sup.claim(c) : t.dock;
      if (k && k.crates.some((cr) => sup.count(cr.item) < sup.cap(cr.item))) {
        k.docker = c;
        a.task = { kind: 'dock', dock: k };
        ok = true;
      }
    } else if (t.kind === 'supply') {
      const shops = this.ctx.shops;
      const by = 'shop' in t.target ? t.target.shop.supplier : shops.soupSupplier;
      if (!by || by === c || !shops.supplierBusy(by)) {
        shops.claimSupply(c, t.target);
        ok = true;
      }
    } else if (t.kind === 'shift') {
      const bench = this.ctx.workshop.claim(c);
      if (bench) {
        a.task = { kind: 'shift', bench };
        ok = true;
      }
    } else if (this.ctx.labor.trash.includes(t.pile) && (!t.pile.worker || t.pile.worker === c)) {
      t.pile.worker = c;
      ok = true;
    }
    if (ok) {
      this.stats.resumed++;
      return a.task;
    }
    this.drop(c, a, 'занято');
    return null;
  }

  private drop(c: Character, a: { paid: boolean }, why: string): void {
    if (!a.paid) {
      this.stats.dropped++;
      this.dropWhy.set(why, (this.dropWhy.get(why) ?? 0) + 1);
    }
    this.active.delete(c);
    this.ctx.supply.release(c);
    this.ctx.shops?.releaseSupply(c);
    this.ctx.workshop?.release(c);
    for (const p of this.ctx.labor.trash) if (p.worker === c) p.worker = null;
  }

  /** Сейчас на подёнке. */
  get busy(): number {
    return this.active.size;
  }

  // ——— Цены ———

  /** Множитель цены товара (прейскурант ТС), ×1 — выключено или товар не из списка. */
  index(id: ItemId): number {
    return this.enabled ? this.idx.get(id) ?? 1 : 1;
  }

  /** Пересчёт прейскуранта: цель по запасу товара в городе, шаг не больше step; заметное — в журнал. */
  private reprice(): void {
    const P = EARNINGS.price;
    const sup = this.ctx.supply;
    let note: { id: ItemId; from: number; to: number; rel: number } | null = null;
    this.periods++;
    for (const id of P.items) {
      // Спрос: отпущено со склада за период, сглаженно; штук в сутки.
      const out = sup.issued.get(id) ?? 0;
      const got = out - (this.lastIssued.get(id) ?? 0);
      this.lastIssued.set(id, out);
      const prev = this.rate.get(id);
      const r = prev === undefined ? got : prev + (got - prev) * P.smooth;
      this.rate.set(id, r);
      if (this.periods <= P.warm) continue;
      const perDay = Math.max(P.minDaily, (r / P.period) * LIGHTING.dayLength);
      const days = sup.stocked(id) / perDay;
      this.cover.set(id, days);
      let target = 1;
      if (days < P.low) target = 1 + (P.max - 1) * (1 - days / P.low);
      else if (days > P.high) target = 1 - (1 - P.min) * Math.min(1, (days - P.high) / P.high);
      if (sup.blockade) target = Math.min(P.max, Math.max(1, target) * P.blockade);
      const cur = this.idx.get(id) ?? 1;
      const next = Math.round((cur + Math.max(-P.step, Math.min(P.step, target - cur))) * 100) / 100;
      this.idx.set(id, next);
      const g = this.priceLog.get(id) ?? { sum: 0, n: 0, min: Infinity, max: -Infinity, above: 0, below: 0 };
      g.sum += next;
      g.n++;
      g.min = Math.min(g.min, next);
      g.max = Math.max(g.max, next);
      if (next > 1.001) g.above++;
      if (next < 0.999) g.below++;
      this.priceLog.set(id, g);
      const base = ITEMS[id].price ?? 0;
      const from = Math.max(1, Math.round(base * cur));
      const to = Math.max(1, Math.round(base * next));
      const rel = Math.abs(to - from) / Math.max(1, from);
      if (to !== from && (!note || rel > note.rel)) note = { id, from, to, rel };
    }
    const now = this.ctx.law.now;
    const n = note as { id: ItemId; from: number; to: number; rel: number } | null;
    if (n && now - this.lastNotice >= P.notice) {
      this.lastNotice = now;
      this.stats.notices++;
      const why = n.to > n.from ? (sup.blockade ? 'река перекрыта' : 'на складе мало') : 'склад полон';
      this.ctx.bus.emit('log', { text: `Прейскурант ТС: ${ITEMS[n.id].name.toLowerCase()} — ${n.to} ток. (было ${n.from}): ${why}.`, kind: 'world' });
    }
  }

  // ——— Шаг ———

  update(_dt: number): void {
    if (!this.enabled) return;
    const now = this.ctx.law.now;
    // Наряды: погиб, повис дольше maxTime без груза, давно не на работе — снять брони.
    // Наряд, ждущий после проверки, — не дольше work.resume с (задержан, увели — закрыт).
    for (const [c, a] of this.active) {
      const st = (c.brain as { fsm?: { current: string } } | null)?.fsm?.current ?? '';
      const W = EARNINGS.work;
      let why: string | null = null;
      if (!c.alive) why = 'погиб';
      else if (a.held >= 0) why = now - a.held > W.resume ? `проверка:${c.law.phase}` : null;
      else if (now - a.since > W.maxTime) why = 'долго';
      else if (now - a.since > 5 && st !== 'work') why = st || '?';
      if (!why || (c.alive && (c.carrying || c.cart))) continue;
      this.drop(c, a, why);
    }
    if (now >= this.nextPrice && this.ctx.supply.store) {
      this.nextPrice = now + EARNINGS.price.period;
      this.reprice();
    }
  }

  // ——— Замер ———

  summary(): string {
    const s = this.stats;
    const ws = [...this.workers.values()].sort((a, b) => a - b);
    const med = ws.length ? ws[Math.floor(ws.length / 2)] : 0;
    const prices = EARNINGS.price.items
      .map((id) => {
        const g = this.priceLog.get(id);
        if (!g || !g.n) return null;
        const days = this.cover.get(id);
        return `${id} ${(g.sum / g.n).toFixed(2)} (${g.min.toFixed(2)}…${g.max.toFixed(2)}, выше ${g.above}, ниже ${g.below} из ${g.n}; сейчас ${this.index(id).toFixed(2)}, запас ${days === undefined ? '?' : days.toFixed(1)} сут.)`;
      })
      .filter(Boolean)
      .join('; ');
    return (
      `подёнщина: нарядов пирс ${s.dock} / лавки ${s.supply} / мусор ${s.clean} / цех ${s.shift}, оплачено ${s.paid} работ на ${s.earned} ток. ` +
      `(пирс ${this.earnedBy.dock}, лавки ${this.earnedBy.supply}, мусор ${this.earnedBy.clean}, цех ${this.earnedBy.shift}), вернулись после проверки ${s.resumed}, брошено ${s.dropped} ` +
      `(${[...this.dropWhy].map(([k, v]) => `${k} ${v}`).join(', ') || '—'}), ` +
      `работы нет ${s.noWork}, мест нет ${s.full}; работали ${this.workers.size} чел. (медиана ${med} ток.); ` +
      `паёк горожанам с токенами ${s.tokens}, без ${s.noTokens}; прейскурант: ${prices || '—'}; строк о ценах ${s.notices}`
    );
  }
}
