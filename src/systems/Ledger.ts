/** Описание системы — docs/ledger.md. */
import type { EntityManager } from '../entities/EntityManager';
import type { Character } from '../entities/Character';
import type { EventBus } from '../core/EventBus';
import { LEDGER, type FlowId } from '../config/ledger';

/** Кошелёк: у кого есть токены — человек, касса лавки, казна, общак банды. */
export interface Wallet {
  money: number;
}

/** Вид счёта учреждения: казённый, касса лавки, теневой (барыга, общак, подполье). */
export type AccountKind = 'state' | 'till' | 'shadow';

interface Account {
  wallet: Wallet;
  name: string;
  kind: AccountKind;
}

export interface FlowStat {
  /** Сколько переводов и на какую сумму. */
  n: number;
  sum: number;
}

/**
 * Счета и оборот денег: каждый токен откуда-то приходит и куда-то уходит. Все выплаты в игре идут через
 * `pay` (перевод со счёта на счёт), а связь с внешним миром — только через `mint` (пришло снаружи: дотация
 * Державы, новый житель) и `burn` (ушло наружу: оплата привоза, погибший). Поэтому сумма токенов в городе
 * всегда равна «пришло − ушло» (`drift` = 0) — это проверяет тест, и любая выплата мимо счётов его ломает.
 *
 * Учреждения: казна Протектората (`treasury`) и фонд ТС (`cwu`) — здесь; кассы лавок, барыга, общак банд и
 * касса подполья регистрируют свои кошельки (`register`). Раз в период жалованья (`settle`, зовёт
 * EconomySystem) кассы сдают выручку в фонд ТС, казна доплачивает фонду до нормы, а саму казну доводит до
 * нормы дотация — если река не перекрыта (`blocked`). Блокада → казна тает → жалованье задерживают.
 *
 * `enabled = false` (безголовые тесты прежнего поведения): учёт идёт, но у счетов учреждений нет дна —
 * платят, сколько просят, как раньше; дотаций, инкассации и оплаты привоза нет.
 */
export class Ledger {
  enabled = true;
  /** Река перекрыта (Supply.blockade) — дотация в казну не приходит. */
  blocked: () => boolean = () => false;
  /** Касса, которая не сдаёт выручку в фонд ТС (частная лавка — systems/Commerce). */
  keepTill: ((w: Wallet) => boolean) | null = null;
  /** Токены в шкафах квартир (systems/Households): в карманах их нет, но они в городе. */
  stored: (() => number) | null = null;
  readonly treasury: Wallet = { money: 0 };
  readonly cwu: Wallet = { money: 0 };
  readonly flows = new Map<FlowId, FlowStat>();
  /** Пришло в город снаружи и ушло наружу — за всё время. */
  minted = 0;
  burned = 0;
  /** Нормы запаса казны и фонда ТС (пересчёт раз в период). */
  treasuryNorm: number = LEDGER.treasury.base;
  cwuNorm: number = LEDGER.cwu.base;
  readonly stats = { settles: 0, dryTreasury: 0, dryCwu: 0 };
  private readonly accounts: Account[] = [];
  private readonly institutions = new Set<Wallet>();
  /** Сколько просили у казны и фонда за текущий период, и среднее за период. */
  private asked = { treasury: 0, cwu: 0 };
  private avg = { treasury: 0, cwu: 0 };
  private time = 0;
  private noticeAt = { treasury: -1e9, cwu: -1e9 };
  private treasuryDry = false;

  constructor(
    private readonly entities: EntityManager,
    private readonly bus: EventBus,
  ) {
    this.register(this.treasury, 'казна', 'state');
    this.register(this.cwu, 'фонд ТС', 'state');
    this.mint(this.treasury, LEDGER.treasury.base, 'budget');
    this.mint(this.cwu, LEDGER.cwu.base, 'budget');
    // Новый человек приносит свои токены в город, погибший (или ушедший) уносит.
    entities.onAdd = (c) => this.external(c.money, 'arrival');
    entities.onRemove = (c) => this.external(-c.money, c.alive ? 'left' : 'death');
  }

  /** Сбережения, что лежали по домам при старте. */
  found(amount: number): void {
    this.external(amount, 'start');
  }

  /** Счёт учреждения: что на нём уже лежит — «остаток при старте». */
  register<T extends Wallet>(wallet: T, name: string, kind: AccountKind): T {
    this.accounts.push({ wallet, name, kind });
    this.institutions.add(wallet);
    if (wallet.money) this.external(wallet.money, 'start');
    return wallet;
  }

  /** Время игры (для сообщений не чаще LEDGER.notice). */
  update(dt: number): void {
    this.time += dt;
  }

  // ——— Переводы ———

  /**
   * Перевод: сколько реально ушло — не больше, чем есть у плательщика (у счёта учреждения при выключенной
   * системе дна нет).
   */
  pay(from: Wallet, to: Wallet, amount: number, why: FlowId): number {
    if (!(amount > 0) || from === to) return 0;
    if (from === this.treasury) this.asked.treasury += amount;
    else if (from === this.cwu) this.asked.cwu += amount;
    const paid = this.afford(from, amount);
    if (paid <= 0) return 0;
    from.money -= paid;
    to.money += paid;
    this.note(why, paid);
    return paid;
  }

  /** Сколько из amount плательщик может отдать сейчас. */
  afford(from: Wallet, amount: number): number {
    if (!this.enabled && this.institutions.has(from)) return amount;
    return Math.min(amount, Math.max(0, from.money));
  }

  /** Пришло в город снаружи. */
  mint(to: Wallet, amount: number, why: FlowId): void {
    if (!(amount > 0)) return;
    to.money += amount;
    this.external(amount, why);
  }

  /** Ушло из города наружу: сколько реально ушло (не больше, чем есть). */
  burn(from: Wallet, amount: number, why: FlowId): number {
    const paid = this.afford(from, amount);
    if (!(paid > 0)) return 0;
    from.money -= paid;
    this.external(-paid, why);
    return paid;
  }

  /** Выставить остаток (смена роли игрока, загрузка сохранения): разница — пришло или ушло наружу. */
  set(w: Wallet, amount: number, why: FlowId): void {
    const d = amount - w.money;
    w.money = amount;
    this.external(d, why);
  }

  /** Деньги w поменяли мимо счётов (было before): записать разницу как пришедшую или ушедшую наружу. */
  resync(w: Wallet, before: number, why: FlowId): void {
    this.external(w.money - before, why);
  }

  private external(amount: number, why: FlowId): void {
    if (!amount) return;
    if (amount > 0) this.minted += amount;
    else this.burned -= amount;
    this.note(why, Math.abs(amount));
  }

  private note(why: FlowId, amount: number): void {
    const f = this.flows.get(why);
    if (f) {
      f.n++;
      f.sum += amount;
    } else this.flows.set(why, { n: 1, sum: amount });
  }

  // ——— Казённые выплаты (с сообщением, когда счёт пуст) ———

  /** Выплата из казны: сколько дошло. */
  fromTreasury(to: Wallet, amount: number, why: FlowId): number {
    const paid = this.pay(this.treasury, to, amount, why);
    if (paid < amount) this.dry('treasury');
    return paid;
  }

  /** Выплата из фонда ТС: сколько дошло. */
  fromCwu(to: Wallet, amount: number, why: FlowId): number {
    const paid = this.pay(this.cwu, to, amount, why);
    if (paid < amount) this.dry('cwu');
    return paid;
  }

  /**
   * Жалованье за период: казна (или фонд ТС) платит каждому положенное; денег не хватает — всем поровну меньше
   * (доля от положенного, вниз до целого). Возвращает выплаченное каждому, в том же порядке.
   */
  payroll(who: 'treasury' | 'cwu', due: readonly (readonly [Wallet, number])[], why: FlowId): number[] {
    const from = who === 'treasury' ? this.treasury : this.cwu;
    let total = 0;
    for (const [, pay] of due) total += pay;
    const k = total > 0 ? Math.min(1, this.afford(from, total) / total) : 1;
    if (k < 1) this.dry(who);
    const out: number[] = [];
    for (const [to, pay] of due) {
      // Просили полную сумму — по ней считается норма запаса.
      this.asked[who] += pay;
      const part = k < 1 ? Math.floor(pay * k) : pay;
      if (part > 0) {
        from.money -= part;
        to.money += part;
        this.note(why, part);
      }
      out.push(part);
    }
    return out;
  }

  /** Выплата подполья: из его кассы, чего не хватает — поддержка из-за стены (пришло снаружи). */
  fromAbroad(purse: Wallet, to: Wallet, amount: number, why: FlowId): number {
    const got = this.pay(purse, to, amount, why);
    if (got < amount) this.mint(to, amount - got, 'underground');
    return amount;
  }

  /** Хвост строки для игрока, когда заплатили меньше положенного. */
  shortNote(paid: number, due: number, who: 'treasury' | 'cwu'): string {
    return paid >= due ? '' : who === 'treasury' ? ' (казна пуста — выплачено не всё)' : ' (фонд ТС пуст — выплачено не всё)';
  }

  private dry(who: 'treasury' | 'cwu'): void {
    if (!this.enabled) return;
    if (who === 'treasury') {
      this.stats.dryTreasury++;
      this.treasuryDry = true;
    } else this.stats.dryCwu++;
    if (this.time - this.noticeAt[who] < LEDGER.notice) return;
    this.noticeAt[who] = this.time;
    this.bus.emit('log', { text: who === 'treasury' ? LEDGER.lines.treasuryEmpty : LEDGER.lines.cwuEmpty, kind: 'world' });
  }

  // ——— Раз в период и при привозе ———

  /**
   * Раз в период жалованья, перед выплатами: кассы сдают выручку в фонд ТС, нормы пересчитываются по расходу
   * (среднему за период, но не меньше предстоящего жалованья due — иначе в первые периоды, пока среднего ещё нет,
   * жалованье урезали бы и при открытой реке), дотация доводит казну до нормы (река открыта), казна доплачивает
   * фонду ТС до его нормы.
   */
  settle(due: { treasury: number; cwu: number } = { treasury: 0, cwu: 0 }): void {
    if (!this.enabled) return;
    this.stats.settles++;
    for (const a of this.accounts) {
      if (a.kind !== 'till' || this.keepTill?.(a.wallet)) continue;
      const extra = a.wallet.money - LEDGER.till.float;
      if (extra > 0) this.pay(a.wallet, this.cwu, extra, 'collection');
    }
    const k = LEDGER.smooth;
    this.avg.treasury = this.avg.treasury ? this.avg.treasury * (1 - k) + this.asked.treasury * k : this.asked.treasury;
    this.avg.cwu = this.avg.cwu ? this.avg.cwu * (1 - k) + this.asked.cwu * k : this.asked.cwu;
    this.asked.treasury = this.asked.cwu = 0;
    // Казна платит и жалованье, и содержание ТС — его предстоящая часть тоже в её норме.
    const cwuNeed = Math.max(this.avg.cwu, due.cwu);
    this.treasuryNorm = Math.max(LEDGER.treasury.base, Math.round((Math.max(this.avg.treasury, due.treasury) + due.cwu) * LEDGER.treasury.reserve));
    this.cwuNorm = Math.max(LEDGER.cwu.base, Math.round(cwuNeed * LEDGER.cwu.reserve));
    if (!this.blocked()) {
      const need = this.treasuryNorm - this.treasury.money;
      if (need > 0) this.mint(this.treasury, need, 'budget');
      if (this.treasuryDry) {
        this.treasuryDry = false;
        this.bus.emit('log', { text: LEDGER.lines.treasuryBack, kind: 'world' });
      }
    }
    const lack = this.cwuNorm - this.cwu.money;
    if (lack > 0) this.pay(this.treasury, this.cwu, lack, 'subsidy');
  }

  /** Пришёл груз (Supply): фонд ТС платит за него наружу. */
  cargo(cost: number): void {
    if (!this.enabled) return;
    if (this.burn(this.cwu, cost, 'import') < cost) this.dry('cwu');
  }

  // ——— Сводка и проверка ———

  /** Сколько токенов на счетах вида kind. */
  held(kind: AccountKind): number {
    let s = 0;
    for (const a of this.accounts) if (a.kind === kind) s += a.wallet.money;
    return s;
  }

  /** Всего токенов в городе: у людей и на счетах учреждений. */
  total(): number {
    let s = 0;
    for (const c of this.entities.list) s += c.money;
    for (const a of this.accounts) s += a.wallet.money;
    return s + (this.stored?.() ?? 0);
  }

  /** Расхождение: «есть в городе» минус «пришло − ушло». Не ноль — где-то платят мимо счётов. */
  get drift(): number {
    return this.total() - (this.minted - this.burned);
  }

  /** Токены у людей (без счетов учреждений). */
  inPockets(pred: (c: Character) => boolean = () => true): number {
    let s = 0;
    for (const c of this.entities.list) if (pred(c)) s += c.money;
    return s;
  }

  /** Потоки по убыванию суммы: «название сумма (число)». */
  flowLines(limit = 40): string[] {
    return [...this.flows]
      .sort((a, b) => b[1].sum - a[1].sum)
      .slice(0, limit)
      .map(([id, f]) => `${LEDGER.flows[id]} ${Math.round(f.sum)} (${f.n})`);
  }

  /** Коротко для сводок: казна и фонд ТС. */
  summary(): string {
    return `Казна ${Math.round(this.treasury.money)} ток. · фонд ТС ${Math.round(this.cwu.money)}`;
  }
}
