/** Описание системы — docs/workshop.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { Vec2 } from '../core/math';
import { WORKSHOP, type OrderKind } from '../config/workshop';
import { LIGHTING } from '../config/lighting';
import { PROFESSIONS, type ProfessionId } from '../config/professions';
import { benchPlans } from '../world/workshopPlan';
import { adjustLoyalty } from './Loyalty';

/** Рабочее место у верстака: где стоять, куда смотреть, кто занял. */
export interface Bench extends Vec2 {
  look: Vec2;
  worker: Character | null;
}

interface Shift {
  bench: Bench;
  /** Партий сделано из нормы. */
  done: number;
  /** Рабочий ТС у станка — на окладе, без сдельной оплаты. */
  staff: boolean;
  since: number;
}

/** Итог партии: сколько заплатили, что сделали, сдана ли норма, кончилась ли работа на сегодня. */
export interface Batch {
  paid: number;
  what: string;
  norm: boolean;
  over: boolean;
}

/** Наряд игрока со стойки штаба: вид работы, сколько сделано и нужно, премия. */
export interface Order {
  kind: OrderKind;
  done: number;
  need: number;
  bonus: number;
}

const near = (a: Vec2 | null | undefined, b: Vec2): number => (a ? Math.hypot(a.x - b.x, a.y - b.y) : Infinity);

/**
 * Цех штаба ТС: шесть мест у трёх верстаков. Из продуктов со склада делают то, чего не хватает лавкам (хлеб, консервы,
 * мыло), остальное — госзаказ Протектората, за который казна платит фонду ТС. Смена — норма партий: горожанину платят за
 * партию и премию за норму (отметка «работал» — токены к пайку), рабочий ТС без своего дела стоит у станка на окладе.
 * План дня выполнен — премия всем, кто сегодня работал.
 *
 * Здесь же — наряды игроку со стойки штаба (`take`, `note`): цех, пирсы, лавки, уборка, ремонт; по наряду рабочий ТС
 * делает и чужую работу (`allows`).
 *
 * Своя случайность (общая не сдвигается). `enabled = false` в безголовых тестах прежнего поведения.
 */
export class Workshop {
  enabled = true;
  readonly benches: Bench[] = [];
  readonly rng: Rng;
  readonly plan = { day: -1, quota: 0, done: 0, goods: 0, premium: false, closed: false };
  readonly stats = { shifts: 0, staffShifts: 0, batches: 0, order: 0, goods: 0, norms: 0, paid: 0, premium: 0, plansMet: 0, plansMissed: 0, exact: 0, spoiled: 0, turned: 0, left: 0 };
  /** Кто сегодня работал: номер человека → партий. */
  private readonly hands = new Map<number, number>();
  /** Смен сегодня и недоделанная смена (партий) — по номеру человека. */
  private readonly normsBy = new Map<number, number>();
  private readonly unfinished = new Map<number, number>();
  private readonly shifts = new Map<Character, Shift>();
  /** Наряд игрока и метка на карте, которую пора поставить. */
  order: Order | null = null;
  private marker: Vec2 | null = null;
  /** Точных партий подряд у игрока. */
  streak = 0;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x7e4c);
    const { map, nav } = ctx;
    const seen = new Set<number>();
    for (const b of benchPlans(map)) {
      const look = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
      for (const s of b.stands) {
        const a = nav.nearestWalkable(s.x, s.y, 2);
        if (a < 0 || seen.has(a)) continue;
        seen.add(a);
        const x = nav.worldX(a);
        const y = nav.worldY(a);
        // Лицом к верстаку: прямо вперёд, а не к его середине.
        const across = b.w >= b.h;
        this.benches.push({ x, y, look: across ? { x, y: look.y } : { x: look.x, y }, worker: null });
      }
    }
  }

  get present(): boolean {
    return this.benches.length > 0 && !!this.ctx.supply?.store;
  }

  private hour(): number {
    return this.ctx.routine.enabled ? this.ctx.routine.hour() : 12;
  }

  /** Цех открыт: рабочие часы, без красного кода и комендантского часа. */
  get open(): boolean {
    if (!this.enabled || !this.present || this.ctx.war.curfew || this.ctx.war.code === 'red') return false;
    const h = this.hour();
    return h >= WORKSHOP.hours[0] && h < WORKSHOP.hours[1];
  }

  get free(): number {
    return this.benches.reduce((n, b) => n + (this.taken(b) ? 0 : 1), 0);
  }

  private taken(b: Bench): boolean {
    return !!b.worker && b.worker.alive;
  }

  /** Чего не хватает городу и из чего это сделать: товар с самой пустой полкой склада, или null. */
  private need(): (typeof WORKSHOP.goods)[number] | null {
    const S = this.ctx.supply;
    let best: (typeof WORKSHOP.goods)[number] | null = null;
    let bestF: number = WORKSHOP.low;
    // Товар городу оплачивает касса ТС: пуста — только госзаказ, иначе рабочий стоял бы даром.
    if (S.count('provisions') <= WORKSHOP.rawKeep || this.ctx.ledger.cwu.money < WORKSHOP.pay.batch) return null;
    for (const g of WORKSHOP.goods) {
      const f = S.count(g.item) / Math.max(1, S.cap(g.item));
      if (f < bestF) {
        bestF = f;
        best = g;
      }
    }
    return best;
  }

  /** Есть что делать: городу чего-то не хватает или госзаказ на сегодня не выполнен. */
  get hasWork(): boolean {
    return this.plan.done < this.plan.quota || !!this.need();
  }

  /** Платить нечем: пусты и касса ТС, и казна (госзаказ). */
  get broke(): boolean {
    const { ledger } = this.ctx;
    return ledger.cwu.money < WORKSHOP.pay.batch && ledger.treasury.money < WORKSHOP.order.price;
  }

  /** Почему к станку не встать: закрыто, работы нет, норма на сегодня выбрана, мест нет; null — можно. */
  refusal(c: Character): 'closed' | 'broke' | 'done' | 'enough' | 'full' | null {
    if (!this.open) return 'closed';
    if (this.broke) return 'broke';
    if (!this.hasWork) return 'done';
    if ((this.normsBy.get(c.pid) ?? 0) >= WORKSHOP.perDay) return 'enough';
    return this.free > 0 ? null : 'full';
  }

  /** Игрок у верстака: место ближе reach px. */
  benchAt(p: Vec2): Bench | null {
    if (!this.enabled || !this.present) return null;
    let best: Bench | null = null;
    let bd: number = WORKSHOP.bench.reach;
    for (const b of this.benches) {
      const d = Math.min(near(b, p), near(b.look, p));
      if (d < bd && !this.taken(b)) {
        bd = d;
        best = b;
      }
    }
    // Все места рядом заняты — любое: подсказка скажет «занято».
    return best ?? this.benches.find((b) => Math.min(near(b, p), near(b.look, p)) < WORKSHOP.bench.reach) ?? null;
  }

  /** Место за c: at (игрок встал сам) или ближайшее свободное. */
  claim(c: Character, staff = false, at: Bench | null = null): Bench | null {
    if (this.refusal(c) || (at && this.taken(at))) return null;
    this.release(c);
    let best: Bench | null = at;
    for (const b of this.benches) if (!at && !this.taken(b) && (!best || near(b, c) < near(best, c))) best = b;
    if (!best) return null;
    best.worker = c;
    const done = this.unfinished.get(c.pid) ?? 0;
    this.unfinished.delete(c.pid);
    this.shifts.set(c, { bench: best, done, staff, since: this.ctx.law.now });
    if (staff) this.stats.staffShifts++;
    else this.stats.shifts++;
    return best;
  }

  /** Рабочему ТС без дела — к станку, если горожанам остаётся место. */
  claimStaff(c: Character): Bench | null {
    const S = WORKSHOP.staff;
    if (!this.open || c.faction !== 'cwu' || !c.profession || !S.who.includes(c.profession) || this.free <= S.keep) return null;
    return this.claim(c, true);
  }

  benchOf(c: Character): Bench | null {
    return this.shifts.get(c)?.bench ?? null;
  }

  doneOf(c: Character): number {
    return this.shifts.get(c)?.done ?? 0;
  }

  /** Ушёл от станка: место свободно, недоделанная смена ждёт до конца дня. */
  release(c: Character): void {
    const s = this.shifts.get(c);
    if (!s) return;
    this.shifts.delete(c);
    if (s.bench.worker === c) s.bench.worker = null;
    if (s.done > 0 && s.done < WORKSHOP.norm) {
      this.unfinished.set(c.pid, s.done);
      this.stats.left++;
    }
  }

  /** Партия готова: товар на склад или ящик госзаказа, оплата, норма. exact — точная работа игрока. */
  batch(c: Character, exact = false): Batch | null {
    const s = this.shifts.get(c);
    if (!s) return null;
    const { ledger, supply, economy } = this.ctx;
    const W = WORKSHOP;
    let what = 'госзаказ';
    const g = this.need();
    if (g && supply.withdraw('provisions', g.raw) === g.raw) {
      supply.produce(g.item, g.qty);
      what = `${g.name} ×${g.qty}`;
      this.plan.goods++;
      this.stats.goods++;
    } else if (this.plan.done < this.plan.quota) {
      this.plan.done++;
      this.stats.order++;
      ledger.pay(ledger.treasury, ledger.cwu, W.order.price, 'stateOrder');
    } else return { paid: 0, what: '', norm: false, over: true };
    this.stats.batches++;
    s.done++;
    s.since = this.ctx.law.now;
    this.hands.set(c.pid, (this.hands.get(c.pid) ?? 0) + 1);
    let due: number = s.staff ? 0 : W.pay.batch;
    if (exact) {
      this.stats.exact++;
      due += W.player.exact;
      if (++this.streak % W.player.streak === 0) due += W.player.streakPay;
    }
    const norm = s.done >= W.norm;
    if (norm) {
      due += W.pay.bonus;
      s.done = 0;
      this.stats.norms++;
      this.normsBy.set(c.pid, (this.normsBy.get(c.pid) ?? 0) + 1);
    }
    const paid = ledger.fromCwu(c, due, 'shift');
    this.stats.paid += paid;
    if (c.faction === 'cwu') economy.markWorked(c);
    else {
      this.ctx.earnings?.earned(c, paid, 'shift');
      this.ctx.earnings?.worked(c);
    }
    if (norm) adjustLoyalty(c, c.isPlayer ? W.loyalty.player : W.loyalty.npc, 'норма в цехе', c.isPlayer ? this.ctx.bus : undefined);
    this.note(c, 'shift');
    if (this.plan.done >= this.plan.quota && !this.plan.premium) this.premium();
    return { paid, what, norm, over: norm || !this.hasWork };
  }

  /** Брак игрока: партия заново, серия точных сбита. */
  spoil(): void {
    this.stats.spoiled++;
    this.streak = 0;
  }

  /** План выполнен: премия всем, кто сегодня работал. */
  private premium(): void {
    const O = WORKSHOP.order;
    this.plan.premium = true;
    this.stats.plansMet++;
    let n = 0;
    for (const c of this.ctx.entities.list) {
      if (!c.alive || !this.hands.has(c.pid)) continue;
      n++;
      this.stats.premium += this.ctx.ledger.fromCwu(c, O.premium, 'shift');
      adjustLoyalty(c, O.loyalty, 'план дня выполнен', c.isPlayer ? this.ctx.bus : undefined);
    }
    this.ctx.law.log(`Штаб ТС: план дня выполнен — ${this.plan.done} партий. Премия ${O.premium} ток. каждому, кто работал (${n} чел.).`, 'world');
  }

  // ——— Наряды игроку ———

  /** По наряду рабочий ТС делает и чужую работу, горожанин — убирает улицы. */
  allows(c: Character, kind: OrderKind): boolean {
    return this.enabled && c.isPlayer && this.order?.kind === kind && c.law.phase === 'none' && (c.faction === 'cwu' || (kind !== 'repair' && !!this.ctx.earnings?.canWork(c)));
  }

  /** Какие наряды есть сейчас: сколько работы ждёт (0 — нет) и где. */
  board(p: Character): { kind: OrderKind; count: number; at: Vec2 | null }[] {
    const { supply, labor, shops, economy } = this.ctx;
    const close = <A extends Vec2>(list: readonly A[]): A | null => list.reduce<A | null>((b, q) => (!b || near(q, p) < near(b, p) ? q : b), null);
    const docks = supply.docks.filter((k) => !k.docker && k.crates.some((cr) => supply.count(cr.item) < supply.cap(cr.item)));
    const free = this.benches.filter((b) => !this.taken(b));
    const piles = labor.trash.filter((t) => !t.worker || t.worker === p);
    const broken = economy.brokenSpots().filter((r) => r.kind === 'fuse' && !r.worker);
    return [
      { kind: 'shift', count: this.refusal(p) ? 0 : free.length, at: close(free) },
      { kind: 'dock', count: docks.reduce((n, k) => n + k.crates.length, 0), at: close(docks.map((k) => k.spot)) },
      { kind: 'supply', count: shops?.supplyNeed() ? 1 : 0, at: supply.store },
      { kind: 'clean', count: piles.length, at: close(piles) },
      // Щитки чинит только рабочий ТС: у горожанина нет допуска.
      ...(p.faction === 'cwu' ? [{ kind: 'repair' as const, count: broken.length, at: close(broken) }] : []),
    ];
  }

  /** Взять наряд. Ошибка — строка. */
  take(p: Character, kind: OrderKind): string | null {
    const o = this.board(p).find((q) => q.kind === kind);
    if (!o || !o.count) return 'Такой работы сейчас нет.';
    const D = WORKSHOP.orders[kind];
    this.order = { kind, done: 0, need: D.need, bonus: D.bonus };
    this.marker = o.at;
    return null;
  }

  drop(): void {
    this.order = null;
  }

  /** Работа сделана (цех, пирс, лавка, уборка, ремонт): счёт наряда игрока, премия. */
  note(c: Character, kind: OrderKind): void {
    const o = this.order;
    if (!this.enabled || !c.isPlayer || !o || o.kind !== kind) return;
    o.done++;
    if (o.done < o.need) {
      if (kind !== 'shift') this.marker = this.board(c).find((q) => q.kind === kind)?.at ?? null;
      return;
    }
    this.order = null;
    const paid = o.bonus > 0 ? this.ctx.ledger.fromCwu(c, o.bonus, 'shift') : 0;
    this.ctx.law.log(`Наряд закрыт: ${WORKSHOP.orders[kind].name.toLowerCase()}.${paid ? ` Премия +${paid} токенов.` : ''} Новый — у стойки штаба ТС.`, 'world');
  }

  /** Метка на карту, если наряд взят или сменил место (забирает PlayerController). */
  takeMarker(): Vec2 | null {
    const m = this.marker;
    this.marker = null;
    return m;
  }

  /** Профессии, на которые сейчас есть места в штате: по убыванию нехватки. */
  vacancies(): { prof: ProfessionId; name: string; gap: number }[] {
    return this.ctx.cwuHq.vacancies().map((v) => ({ ...v, name: PROFESSIONS[v.prof].name }));
  }

  /** Строка подсказки игроку: смена или наряд. */
  hint(p: Character): string | null {
    if (!this.enabled || !this.present) return null;
    const s = this.shifts.get(p);
    if (s) return `Смена: партия ${s.done + 1} из ${WORKSHOP.norm}${this.streak > 1 ? ` · точных подряд ${this.streak}` : ''} · план дня ${this.plan.done} из ${this.plan.quota}`;
    const o = this.order;
    if (!o) return null;
    const D = WORKSHOP.orders[o.kind];
    return `Наряд ТС: ${D.name.toLowerCase()} — ${o.done} из ${o.need} (${D.unit})${o.bonus ? ` · премия ${o.bonus} ток.` : ''}`;
  }

  // ——— Сутки ———

  update(_dt: number): void {
    if (!this.enabled || !this.present) return;
    const now = this.ctx.law.now;
    // Занял место и не дошёл, погиб — отдать другому (игрок держит место сам: PlayerController).
    for (const [c, s] of this.shifts) {
      if (!c.alive || (c.isPlayer ? near(s.bench, c) > WORKSHOP.bench.reach * 2.5 : now - s.since > WORKSHOP.giveUp)) this.release(c);
    }
    const p = this.plan;
    const O = WORKSHOP.order;
    const h = this.hour();
    if (p.day < 0 || (p.closed && h >= WORKSHOP.hours[0] && h < O.close)) this.startDay();
    else if (!p.closed && this.ctx.routine.enabled && (h >= O.close || h < WORKSHOP.hours[0])) this.endDay();
  }

  private startDay(): void {
    const p = this.plan;
    const O = WORKSHOP.order;
    let heads = 0;
    for (const c of this.ctx.entities.list) if (c.alive && c.faction === 'citizen') heads++;
    p.day++;
    // Игра начинается вечером: на первый день план — по оставшимся часам (ночью — без плана).
    const h = this.hour();
    const [from] = WORKSHOP.hours;
    const left = p.day > 0 || !this.ctx.routine.enabled ? 1 : h >= from && h < O.close ? (O.close - h) / (O.close - from) : 0;
    // Не больше, чем станки успеют: в городе на сотню жителей план по головам был невыполним.
    const power = (this.benches.length * (O.close - from) * LIGHTING.dayLength) / 24 / WORKSHOP.batch;
    p.quota = Math.round(Math.min(power * O.load, Math.max(O.min, heads * O.perHead)) * left);
    p.done = p.goods = 0;
    p.premium = false;
    p.closed = left <= 0;
    this.hands.clear();
    this.normsBy.clear();
    this.unfinished.clear();
    if (p.day > 0) this.ctx.law.log(`Штаб ТС: план на день — ${p.quota} партий. Станки открыты до ${WORKSHOP.hours[1]}:00, платят сдельно.`, 'world');
  }

  private endDay(): void {
    const p = this.plan;
    p.closed = true;
    if (p.premium || !p.quota) return;
    this.stats.plansMissed++;
    this.ctx.law.log(`Штаб ТС: план дня не выполнен — ${p.done} из ${p.quota} партий. Премии не будет.`, 'world');
  }

  summary(): string {
    const s = this.stats;
    const p = this.plan;
    return (
      `мест ${this.benches.length} (занято ${this.benches.length - this.free}); смен горожан ${s.shifts}, рабочих ТС ${s.staffShifts}; партий ${s.batches} ` +
      `(госзаказ ${s.order}, городу ${s.goods}), норм сдано ${s.norms}, недоделано ${s.left}, мест не хватило ${s.turned}; заплачено ${s.paid} ток. и премий ${s.premium}; ` +
      `планов выполнено ${s.plansMet}, сорвано ${s.plansMissed}; сегодня ${p.done}/${p.quota}, городу ${p.goods}`
    );
  }
}
