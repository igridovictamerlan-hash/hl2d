/** Описание — docs/entry.md («Что может игрок»). */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { Vec2 } from '../core/math';
import { ENTRY_ARRIVAL as A, ENTRY_GATES as G, ENTRY_GUESTS, ENTRY_PAPERS, ENTRY_SHIFT as S } from '../config/entryWork';
import type { EntryPost } from './EntryPost';
import type { StepView } from './FirstSteps';

/** Дело на время (полоска у игрока). */
export type EntryJob = 'force' | 'truck' | 'bag';
export interface EntryUse { text?: string; panel?: 'desk' | 'talk'; job?: { kind: EntryJob; time: number; text: string } }
export interface EntryHint { text: string; x: number; y: number; no?: boolean }

interface Arrival { stage: 'line' | 'hall' | 'talk' | 'desk' | 'out'; since: number; q: number; reply: string; loyalty: number }

/** Всё, что игрок делает на въездном КПП клавишей E, и его приезд на автобусе. Смена у окна — EntryDesk. */
export class EntryPlayer {
  arrival: Arrival | null = null;
  /** Игрок взял прожектор: номер вышки. */
  light = -1;
  readonly stats = { trucks: 0, bags: 0, forced: 0 };

  constructor(private readonly ctx: AiContext, private readonly E: EntryPost, private readonly rng: Rng) {}

  private d(p: Character, q: Vec2): number {
    return Math.hypot(p.x - q.x, p.y - q.y);
  }

  private get window(): Vec2 {
    return this.E.at(...ENTRY_GUESTS.window);
  }

  private get counter(): Vec2 {
    return this.E.at(60.5, 21);
  }

  /** Что под рукой: одна проверка и для подписи, и для дела. */
  private near(p: Character): { id: 'papers' | 'address' | 'light' | 'desk' | 'chief' | 'truck' | 'bag' | 'gate'; hint: EntryHint } | null {
    const { E } = this;
    if (!E.present || !E.enabled || !p.alive || p.downed || !E.holds(p)) return null;
    const T = S.text;
    const hint = (text: string, q: Vec2, no = false): EntryHint => ({ text, x: q.x, y: q.y, ...(no ? { no } : {}) });
    const a = this.arrival;
    if (a) {
      if (a.stage !== 'desk' && a.stage !== 'out' && this.d(p, this.window) < 38) return { id: 'papers', hint: hint(E.guests.at ? T.taken : T.papers, this.E.at(34, 16.4), !!E.guests.at) };
      if (a.stage === 'desk' && this.d(p, this.counter) < 48) return { id: 'address', hint: hint(T.address, this.E.at(60.5, 20)) };
    }
    const own = E.gates.mayUse(p);
    if (own) {
      if (this.light >= 0) return { id: 'light', hint: hint(T.lightOff, p) };
      const k = E.towers.findIndex((t) => this.d(p, t) < 30);
      if (k >= 0) return { id: 'light', hint: hint(T.light, p) };
      if (E.desk.active) return { id: 'desk', hint: hint(T.stand, E.desk.seat) };
      if (E.desk.mayWork(p) && this.d(p, E.desk.seat) < S.reach) {
        const why = E.desk.refusal();
        return { id: 'desk', hint: hint(why ?? T.sit, E.desk.seat, !!why) };
      }
      const chief = E.crew.byPost('chief')[0];
      if (chief && E.crew.free(chief) && this.d(p, chief) < 38) return { id: 'chief', hint: hint(T.chief, chief) };
      const g = E.guests.list.find((q) => q.stage === 'search' && q.here >= 0 && this.d(p, q.c) < 46);
      if (g) return { id: 'bag', hint: hint(T.bag, g.c) };
      const t = E.traffic.of('truck');
      if (t.state === 'parked' && Math.abs(p.x - t.x) < 56 && Math.abs(p.y - t.y) < 92) return { id: 'truck', hint: hint(E.truckSeen ? T.truckDone : T.truck, { x: t.x, y: t.y + 40 }, E.truckSeen) };
    }
    const gate = E.gates.hint(p);
    return gate ? { id: 'gate', hint: hint(gate.text, gate.at, gate.no) } : null;
  }

  peek(p: Character): EntryHint | null {
    return this.near(p)?.hint ?? null;
  }

  use(p: Character): EntryUse | null {
    const w = this.near(p);
    if (!w) return null;
    const { E, ctx } = this;
    if (w.hint.no) return { text: w.hint.text[0].toUpperCase() + w.hint.text.slice(1) + '.' };
    switch (w.id) {
      case 'papers':
        this.arrival!.stage = 'talk';
        E.guests.reserved = true;
        return { panel: 'talk' };
      case 'address': {
        this.arrival!.stage = 'out';
        const clerk = E.crew.byPost('clerk')[0];
        clerk?.say(this.rng.pick(ENTRY_GUESTS.lines.desk as readonly string[] as string[]), ctx.law.now, 3);
        return { text: A.log.address };
      }
      case 'light':
        if (this.light >= 0) {
          this.light = -1;
          return {};
        }
        this.light = E.towers.findIndex((t) => this.d(p, t) < 30);
        return { text: S.log.light };
      case 'desk': {
        if (E.desk.active) {
          E.desk.stop();
          return {};
        }
        const err = E.desk.start(p);
        return err ? { text: err } : { panel: 'desk', text: S.log.start };
      }
      case 'chief': {
        const chief = E.crew.byPost('chief')[0];
        const s = E.guests.stats;
        const text = S.log.chief.replace('{in}', String(s.arrived)).replace('{ok}', String(s.passed)).replace('{no}', String(s.refused)).replace('{held}', String(s.detained)).replace('{line}', String(E.guests.line.length));
        chief.say(this.rng.pick(S.chief as readonly string[] as string[]), ctx.law.now, 3);
        return { text };
      }
      case 'bag':
        return { job: { kind: 'bag', time: S.bag.time, text: S.text.bag } };
      case 'truck':
        E.crew.release(E.crew.byPost('truck')[0], 'truck');
        return { job: { kind: 'truck', time: S.truck.time, text: S.text.truck } };
      case 'gate':
        if (E.gates.mayUse(p)) return { text: E.gates.toggle(p) };
        E.warnGate(p);
        return { job: { kind: 'force', time: G.force, text: G.text.force } };
    }
  }

  /** Дело доделано. */
  finish(p: Character, job: EntryJob): string {
    const { E, ctx } = this;
    const pay = (sum: number): number => ctx.ledger.pay(ctx.ledger.treasury, p, sum, 'entryPay');
    const crook = (t: string, what: string, sum: number): string => t.replace('{what}', what).replace('{sum}', String(sum));
    if (job === 'force') {
      const text = E.gates.force(p);
      if (!text) return '';
      this.stats.forced++;
      return E.seen(p) ? (p.law.riotUntil = ctx.law.now + 20, text) : G.log.quiet;
    }
    if (job === 'truck') {
      if (E.truckSeen || E.traffic.of('truck').state !== 'parked') return '';
      E.truckSeen = true;
      this.stats.trucks++;
      const bad = this.rng.chance(S.truck.chance);
      ctx.staffing?.merit(p, bad ? 0.8 : 0.3);
      return bad ? crook(S.log.truckBad, this.rng.pick(ENTRY_PAPERS.stash as readonly string[] as string[]), pay(S.truck.find)) : crook(S.log.truckOk, '', pay(S.truck.pay));
    }
    const g = E.guests.list.find((q) => q.stage === 'search' && this.d(p, q.c) < 70);
    if (!g) return '';
    this.stats.bags++;
    g.until = ctx.law.now + 0.5;
    // Тайник уже есть (вес не сходится) или инспектор не заметил.
    if (!g.papers.stash && this.rng.chance(S.bag.chance)) {
      g.papers.stash = this.rng.pick(ENTRY_PAPERS.stash as readonly string[] as string[]);
      g.papers.flaw = 'weight';
    }
    if (!g.papers.stash) return S.log.bagOk;
    ctx.staffing?.merit(p, 0.8);
    return crook(S.log.bagBad, g.papers.stash, pay(S.find));
  }

  // ───────────────────────────── приезд ─────────────────────────────

  /** Новый человек сходит с автобуса. */
  arrive(p: Character): boolean {
    const { E } = this;
    if (!E.present) return false;
    const q = E.at(10, 16.5);
    const a = this.ctx.nav.nearestWalkable(q.x, q.y, 4);
    if (a < 0) return false;
    p.x = p.prevX = this.ctx.nav.worldX(a);
    p.y = p.prevY = this.ctx.nav.worldY(a);
    p.facing = 0;
    p.luggage = 1;
    this.begin();
    return true;
  }

  private begin(): void {
    this.arrival = { stage: 'line', since: this.ctx.law.now, q: 0, reply: '', loyalty: 0 };
    this.E.guests.reserved = true;
  }

  /** Загрузили сохранение посреди приезда: человек уже на КПП — приезд продолжается, а не «чужой на объекте». */
  resume(p: Character): void {
    if (this.E.present && !this.arrival && (p.faction === 'citizen' || p.faction === 'cwu') && this.E.holds(p)) this.begin();
  }

  /** Вопрос инспектора и ответы (экран приезда). */
  get question(): { q: string; a: readonly string[] } | null {
    const a = this.arrival;
    const Q = a?.stage === 'talk' ? A.questions[a.q] : undefined;
    return Q ? { q: Q.q, a: Q.a.map((x) => x[0]) } : null;
  }

  answer(p: Character, k: number): void {
    const a = this.arrival;
    const Q = a?.stage === 'talk' ? A.questions[a.q] : undefined;
    const x = Q?.a[k];
    if (!a || !x) return;
    const now = this.ctx.law.now;
    p.say(x[0], now, 2.4);
    this.E.crew.byPost('window')[0]?.say(x[2], now + 1.2, 2.6);
    a.reply = x[2];
    a.loyalty += x[1];
    if (++a.q < A.questions.length) return;
    p.loyalty += a.loyalty;
    a.stage = 'desk';
    this.E.guests.reserved = false;
    this.ctx.bus.emit('log', { text: A.log.stamp, kind: 'world' });
  }

  /** Карточка шага для новичка (ui/StepsPanel). */
  stepView(): StepView | null {
    const a = this.arrival;
    if (!a) return null;
    const [text, how] = A.steps[a.stage];
    const at = a.stage === 'line' || a.stage === 'hall' || a.stage === 'talk' ? this.window : a.stage === 'desk' ? this.counter : this.E.at(46, 40);
    const n = { line: 1, hall: 2, talk: 2, desk: 3, out: 4 }[a.stage];
    return { n, total: 4, text, how, at, mark: '' };
  }

  update(p: Character): void {
    const { E } = this;
    if (this.light >= 0 && (this.d(p, E.towers[this.light]) > 34 || !p.alive || p.downed)) this.light = -1;
    const a = this.arrival;
    if (!a) return;
    if (a.stage === 'line' && p.x > E.at(30.6, 0).x) a.stage = 'hall';
    // Окно держат за ним, пока он к нему идёт; застрял во дворе — очередь ждать не станет.
    E.guests.reserved = a.stage === 'hall' || a.stage === 'talk' || (a.stage === 'line' && this.ctx.law.now - a.since < A.hold);
    // Вышел за блок-пост (или ушёл иначе) — приезд окончен.
    const r = E.rect!;
    const out = p.y > r.y + r.h || p.x < r.x || p.x > r.x + r.w;
    if (!out && p.alive && p.faction !== 'cp' && p.faction !== 'rebel') return;
    if (a.stage === 'out' && out) this.ctx.bus.emit('log', { text: A.log.done, kind: 'world' });
    this.arrival = null;
    E.guests.reserved = false;
    p.luggage = 0;
  }
}
