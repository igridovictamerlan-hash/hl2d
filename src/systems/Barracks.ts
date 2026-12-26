/** Описание системы — docs/barracks.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { StreetShop } from './StreetShops';
import { BARRACKS } from '../config/barracks';
import { NEEDS } from '../config/needs';
import { ITEMS, type ItemId } from '../config/items';

/**
 * Казарма — этап 5 «настоящей экономики» (после счетов, нужд, торговли и пайка по карточке). Раньше стражник получал
 * ~200 ток. в сутки, ел даром (довольствие появлялось в кармане из воздуха) и тратить деньги было негде: у стражи к
 * концу вторых суток — 19–23 тыс. ток. Теперь:
 *  - **довольствие со склада ТС** (`allowanceFrom`, крючок EconomySystem): паёк, консервы, хлеб — со склада штаба ТС
 *    (Supply); склад пуст (блокада реки) — довольствия нет, и стража идёт за едой в лавки, как все;
 *  - **вычет из жалованья ВС** (`withhold`): за казарму каждый период и за каждый паёк по довольствию — удержанное
 *    остаётся в казне;
 *  - **увольнительные** (`grant`, состояние `leave` в CpBrain): стражник с поста в городе или на КПП раз в сутки
 *    уходит днём в лавку или кафе, перекусывает, берёт газету и курево (`spend`) — деньги стражи идут частникам.
 *
 * Своя случайность (общая не сдвигается). `enabled = false` в безголовых тестах прежнего поведения: довольствие из
 * воздуха, жалованье целиком, увольнительных нет.
 */
export class Barracks {
  enabled = true;
  readonly rng: Rng;
  readonly stats = {
    /** Довольствие: выдано со склада ТС, по линии Протектората (ВС, Легион, Комендант), не выдано (склад пуст). */
    issued: 0, state: 0, short: 0,
    /** Удержано из жалованья: всего, за казарму, за паёк. */
    withheld: 0, barracks: 0, board: 0,
    /** Увольнительные: дано, вернулись по тревоге или не дошли, не нашли лавку; потрачено в лавках, ток. */
    leaves: 0, cut: 0, noShop: 0, spent: 0,
  };
  /** Что купили в увольнительных: товар → штук. */
  readonly bought = new Map<ItemId, number>();
  /** Кто сейчас в увольнительной и с какого КПП (−1 — город). */
  private readonly away = new Map<Character, number>();
  /** Когда стражнику следующая увольнительная (по id). */
  private readonly next = new Map<number, number>();
  /** Долг стражника за паёк по довольствию до ближайшего жалованья (по id) и сколько удержали в последний раз. */
  private readonly owed = new Map<number, number>();
  private readonly last = new Map<number, number>();

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0xba44ac);
    const eco = ctx.economy;
    eco.allowanceFrom = (c, food) => this.allowanceFrom(c, food);
    eco.withhold = (c, pay) => this.withhold(c, pay);
    eco.payNote = (c) => this.payNote(c);
  }

  // ——— Довольствие и вычет ———

  /**
   * Довольствие food персонажу c: ВС, Легиону, Коменданту — по линии Протектората (в счёт жалованья), остальным — со
   * склада ТС; false — склад пуст. Выключено или склада нет — «из воздуха».
   */
  allowanceFrom(c: Character, food: ItemId): boolean {
    const sup = this.ctx.supply;
    if (!this.enabled) return true;
    if (BARRACKS.stateLine.includes(c.faction)) {
      this.stats.state++;
      if (this.guard(c)) this.owed.set(c.id, (this.owed.get(c.id) ?? 0) + BARRACKS.deduct.board);
      return true;
    }
    if (!sup?.store) return true;
    if (sup.withdraw(food, 1) < 1) {
      this.stats.short++;
      return false;
    }
    this.stats.issued++;
    if (this.guard(c)) this.owed.set(c.id, (this.owed.get(c.id) ?? 0) + BARRACKS.deduct.board);
    return true;
  }

  /**
   * Сколько удержать из жалованья pay: казарма плюс долг за паёк (ВС, не курсант) — не больше жалованья; что не
   * удержали за паёк, переходит на следующее жалованье.
   */
  withhold(c: Character, pay: number): number {
    if (!this.enabled || !this.guard(c)) return 0;
    const board = this.owed.get(c.id) ?? 0;
    const w = Math.min(pay, BARRACKS.deduct.barracks + board);
    const fromBarracks = Math.min(w, BARRACKS.deduct.barracks);
    const left = board - (w - fromBarracks);
    if (left > 0) this.owed.set(c.id, left);
    else this.owed.delete(c.id);
    this.stats.withheld += w;
    this.stats.barracks += fromBarracks;
    this.stats.board += w - fromBarracks;
    this.last.set(c.id, w);
    return w;
  }

  /** Приписка к сообщению игроку о жалованье: сколько удержали. */
  payNote(c: Character): string {
    if (!this.enabled) return '';
    const w = this.last.get(c.id) ?? 0;
    return w > 0 ? ` (удержано ${w} за казарму и довольствие)` : '';
  }

  private guard(c: Character): boolean {
    // Десант (временный, systems/Airlift) — на довольствии ГЭС, не казармы.
    return c.faction === 'cp' && !c.cadet && !c.temp;
  }

  // ——— Увольнительные ———

  /** Можно ли сейчас вообще отпускать: зелёный код, нет наступления армии и комендантского часа, день. */
  calm(): boolean {
    const war = this.ctx.war;
    const h = this.ctx.routine.hour();
    const H = BARRACKS.leave.hours;
    return war.code === 'green' && !war.curfew && !war.command?.offensive && !war.cityPush && h >= H[0] && h < H[1];
  }

  /** Должность, с которой отпускают (BARRACKS.leave.kinds; вахты Управы, академии и больницы — нет). */
  private eligible(c: Character): boolean {
    const r = c.role;
    return !!r && c.faction === 'cp' && !c.isPlayer && !c.cadet && BARRACKS.leave.kinds.includes(r.kind) && !r.access && !r.hospital;
  }

  /**
   * Увольнительная стражнику c (CpBrain, раз в leave.check с на посту): пора, есть место (max, perFront), есть лавка —
   * лавка, куда идти; иначе null.
   */
  grant(c: Character, front: number): StreetShop | null {
    if (!this.enabled || !this.eligible(c) || !this.calm()) return null;
    const L = BARRACKS.leave;
    const now = this.ctx.law.now;
    let at = this.next.get(c.id);
    if (at === undefined) {
      at = now + this.rng.range(L.first[0], L.first[1]);
      this.next.set(c.id, at);
    }
    if (now < at) return null;
    this.tidy();
    if (this.away.size >= L.max) return null;
    if (front >= 0 && [...this.away.values()].filter((f) => f === front).length >= L.perFront) return null;
    const s = this.pickShop(c);
    if (!s) {
      this.next.set(c.id, now + L.retry);
      this.stats.noShop++;
      return null;
    }
    this.next.set(c.id, now + this.rng.range(L.every[0], L.every[1]));
    this.away.set(c, front);
    this.stats.leaves++;
    if (this.rng.chance(0.5)) c.say(this.rng.pick(BARRACKS.lines.leave), now, 2);
    return s;
  }

  /** Стражник вернулся (или увольнительную прервали — cut). */
  back(c: Character, cut: boolean): void {
    if (!this.away.delete(c)) return;
    if (cut) this.stats.cut++;
  }

  /** Сейчас в увольнительной. */
  get onLeave(): number {
    this.tidy();
    return this.away.size;
  }

  private tidy(): void {
    for (const c of this.away.keys()) if (!c.alive || c.law.phase !== 'none') this.away.delete(c);
  }

  /** Что стражнику интересно в лавке s: еда, газета, курево (курильщику). */
  private wanted(c: Character, id: ItemId): boolean {
    if (BARRACKS.leave.food.includes(id) || id === 'newspaper') return true;
    return id === 'cigarettes' && !!this.ctx.needs?.enabled && this.ctx.needs.smoker(c);
  }

  /** Лавка для увольнительной: открытая (продавец на месте), не ларёк, есть что купить, одна из pick ближайших. */
  private pickShop(c: Character): StreetShop | null {
    const shops = this.ctx.shops;
    if (!shops) return null;
    const L = BARRACKS.leave;
    const cand: { s: StreetShop; d: number }[] = [];
    for (const s of shops.shops) {
      if (s.kind === 'kiosk' || !shops.open(s)) continue;
      if (!s.stock.some((id) => this.wanted(c, id) && (s.shelf.get(id) ?? 0) > 0)) continue;
      const d = Math.hypot(s.front.x - c.x, s.front.y - c.y);
      if (d <= L.seek) cand.push({ s, d });
    }
    if (!cand.length) return null;
    cand.sort((a, b) => a.d - b.d);
    return this.rng.pick(cand.slice(0, L.pick)).s;
  }

  /**
   * У прилавка (CpBrain, состояние leave): еду — купить и съесть, если голоден (воду — и просто попить), газету —
   * купить и прочесть, курильщику — сигарет до запаса. Возвращает купленное.
   */
  spend(c: Character, s: StreetShop): ItemId[] {
    const shops = this.ctx.shops;
    const L = BARRACKS.leave;
    const got: ItemId[] = [];
    const buy = (id: ItemId): boolean => {
      if (!s.stock.includes(id) || (s.shelf.get(id) ?? 0) <= 0) return false;
      const m0 = c.money;
      if (shops.buy(c, s, id) !== null) return false;
      this.stats.spent += m0 - c.money;
      this.bought.set(id, (this.bought.get(id) ?? 0) + 1);
      got.push(id);
      return true;
    };
    const eco = this.ctx.economy;
    for (const id of L.food) {
      const hungry = c.hunger < L.eatBelow;
      if (!hungry && !(id === 'water' && this.rng.chance(L.drink))) continue;
      if (buy(id) && ITEMS[id].food) eco.use(c, id);
    }
    if (buy('newspaper')) {
      c.inventory.remove('newspaper', 1);
      if (this.ctx.needs?.enabled) this.ctx.needs.of(c).news = 100;
    }
    if (this.wanted(c, 'cigarettes')) {
      for (let k = c.inventory.count('cigarettes'); k < NEEDS.stock.cigarettes; k++) if (!buy('cigarettes')) break;
    }
    return got;
  }

  // ——— Замер ———

  /** Строка для замера (worldstats). */
  summary(): string {
    const S = this.stats;
    const items = [...this.bought].sort((a, b) => b[1] - a[1]).map(([id, n]) => `${id} ${n}`).join(', ');
    return (
      `довольствие: со склада ТС ${S.issued}, склад пуст ${S.short}, по линии Протектората ${S.state}; удержано из жалованья ${S.withheld} ток. ` +
      `(казарма ${S.barracks}, паёк ${S.board}); увольнительных ${S.leaves} (прервано ${S.cut}, лавки не нашлось ${S.noShop}), ` +
      `потрачено в лавках ${S.spent} ток.${items ? ` (${items})` : ''}`
    );
  }

  /** Стражников в увольнительной сейчас — для HUD и тестов. */
  awayList(): Character[] {
    this.tidy();
    return [...this.away.keys()];
  }
}
