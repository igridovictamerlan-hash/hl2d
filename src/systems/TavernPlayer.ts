/** Описание системы — docs/tavern.md («Игрок в баре»). */
import type { Character } from '../entities/Character';
import { SOLID } from '../world/tiles';
import { TAVERN, type DrinkId } from '../config/tavern';
import type { BarSeat, Guest, Tavern } from './Tavern';
import type { UseHint } from '../core/useHint';
import { USE_TEXT } from '../config/hints';

const dist = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Карта колоды «очко» (36 листов): достоинство и масть 0..3 (♠ ♣ ♥ ♦). */
export interface Card {
  rank: '6' | '7' | '8' | '9' | '10' | 'В' | 'Д' | 'К' | 'Т';
  suit: number;
}
const POINTS: Record<Card['rank'], number> = { 6: 6, 7: 7, 8: 8, 9: 9, 10: 10, В: 2, Д: 3, К: 4, Т: 11 };
const RANKS = Object.keys(POINTS) as Card['rank'][];

export function points(hand: readonly Card[]): number {
  // Два туза на руках — «золотое очко».
  if (hand.length === 2 && hand.every((c) => c.rank === 'Т')) return 21;
  return hand.reduce((n, c) => n + POINTS[c.rank], 0);
}

/** Партия в очко с банкующим за карточным столом. */
export interface CardGame {
  foe: Guest;
  bet: number;
  deck: Card[];
  mine: Card[];
  his: Card[];
  phase: 'bet' | 'play' | 'done';
  /** Итог последней раздачи: +ставка, −ставка, 0 — ничья. */
  result: number;
  streak: number;
  note: string;
}

/** Игрок против соперника на руках: p — чья берёт, −1..1 (1 — игрок). */
export interface ArmGame {
  foe: Guest;
  stake: number;
  p: number;
  rate: number;
  since: number;
  started: boolean;
  seat: BarSeat;
}

/** Что открыть или сказать по E в баре. */
export interface BarUse {
  panel?: 'bar' | 'arm' | 'cards';
  text?: string;
}

/**
 * Игрок в баре: E у стойки — меню (выпить, закусить, угостить всех, сплетни), у стула — сесть, у стола для армрестлинга —
 * на руках на деньги, у карточного — в очко. Пьяный игрок шатается, перепил — отключка и переулок. Задиры: откупиться (E),
 * послать (O) или бить. Игрок начал драку — разговор с вышибалой.
 */
export class TavernPlayer {
  offer: { by: Character; n: number } | null = null;
  arm: ArmGame | null = null;
  cards: CardGame | null = null;
  /** Отключка: сколько идёт, с; перенесли ли уже в переулок. */
  blackout: { t: number; moved: boolean } | null = null;
  bannedUntil = -1e9;
  readonly stats = { drinks: 0, treats: 0, blackouts: 0, armWon: 0, armLost: 0, hands: 0, thrown: 0 };
  private seat: BarSeat | null = null;
  private mugUntil = 0;
  private nextSip = 0;
  private treatAt = -1e9;
  private koSince = -1;

  constructor(private readonly t: Tavern) {}

  private get now(): number {
    return this.t.now;
  }

  get busy(): boolean {
    return !!(this.offer || this.arm || this.cards || this.blackout);
  }

  sitting(s: BarSeat): boolean {
    return this.seat === s;
  }

  get seated(): boolean {
    return !!this.seat;
  }

  // ───────────────────────────── E ─────────────────────────────

  /** E игрока: null — бару здесь нечего предложить (дальше — обычные действия). */
  use(p: Character): BarUse | null {
    const { t } = this;
    if (!t.present || !t.enabled) return null;
    const L = TAVERN.log;
    if (this.arm) {
      this.push();
      return {};
    }
    const o = this.offer;
    if (o && dist(o.by, p) < 110) return { text: this.payOff(p) };
    if (!t.inside(p, 10)) return null;
    const { counter, seat } = this.reach(p);
    let best = seat;
    if (counter) {
      if (!t.open) return { text: L.closed };
      if (this.now < this.bannedUntil) return { text: L.banned.replace('{n}', String(Math.ceil(this.bannedUntil - this.now))) };
      return t.barman ? { panel: 'bar' } : { text: L.noBarman };
    }
    if (this.seat) return null;
    best ??= this.cede(p);
    if (!best) return null;
    if (best.kind === 'arm') return { panel: 'arm' };
    if (best.kind === 'cards' && t.scenes.players().length) return { panel: 'cards' };
    this.sit(p, best, best.kind === 'pool' ? 'pool' : '');
    return { text: best.kind === 'pool' ? L.cue : L.sat };
  }

  /** До чего дотянется: до стойки или до свободного стула (стул за столом ближе стойки — за стол: карточный бывает у самой стойки). */
  private reach(p: Character): { counter: boolean; seat: BarSeat | null } {
    const { t } = this;
    const P = TAVERN.player;
    const b = t.counter!;
    const bar = Math.hypot(Math.max(b.x - p.x, 0, p.x - b.x - b.w), Math.max(b.y - p.y, 0, p.y - b.y - b.h));
    let best: BarSeat | null = null;
    for (const s of t.seats) if (!s.taken && !s.fallen && dist(s, p) < P.seat && (!best || dist(s, p) < dist(best, p))) best = s;
    return { counter: bar < P.reach && !(best && best.kind !== 'stool' && dist(best, p) < bar), seat: best };
  }

  /** Что сделал бы `use` (подсказка E), ничего не меняя. */
  peek(p: Character): UseHint | null {
    const { t } = this;
    if (!t.present || !t.enabled) return null;
    const T = USE_TEXT.bar;
    const at = (text: string, q: { x: number; y: number }, no = false): UseHint => ({ text, x: q.x, y: q.y, no });
    if (this.arm) return at(T.arm, p);
    const o = this.offer;
    if (o && dist(o.by, p) < 110) return at(T.offer, o.by);
    if (!t.inside(p, 10)) return null;
    const { counter, seat } = this.reach(p);
    if (counter) {
      const b = t.counter!;
      const q = { x: Math.max(b.x, Math.min(b.x + b.w, p.x)), y: Math.max(b.y, Math.min(b.y + b.h, p.y)) };
      if (!t.open) return at(T.closed, q, true);
      if (this.now < this.bannedUntil) return at(T.banned, q, true);
      return t.barman ? at(T.counter, q) : at(T.noBarman, q, true);
    }
    if (this.seat) return null;
    if (seat) return at(seat.kind === 'arm' ? T.armTable : seat.kind === 'pool' ? T.pool : seat.kind === 'cards' && t.scenes.players().length ? T.cards : T.sit, seat);
    const table = this.fullTable(p);
    return table && at(T.cards, table.look);
  }

  /** Карточный стол рядом, где все места заняты, но кто-то уступит (cede). */
  private fullTable(p: Character): BarSeat | null {
    const { t } = this;
    const table = t.seats.filter((s) => s.kind === 'cards' && !s.fallen);
    const at = table[0]?.look;
    return !at || dist(at, p) > 52 || table.some((s) => !s.taken) || t.scenes.players().length < 2 ? null : table[0];
  }

  /** За карточным столом занято — кто-то из игроков пасует и уступает место (двое остаются играть). */
  private cede(p: Character): BarSeat | null {
    const { t } = this;
    const at = this.fullTable(p)?.look;
    if (!at) return null;
    const g = t.scenes.players().sort((a, b) => a.c.money - b.c.money)[0];
    const s = g?.seat;
    if (!g || !s) return null;
    t.say(g.c, TAVERN.lines.cede);
    t.release(g);
    const to = t.freeFloor(g.c, 24) ?? t.middle;
    t.send(g, to, at);
    return s;
  }

  private sit(p: Character, s: BarSeat, pose: Character['barPose'] = ''): void {
    this.seat = s;
    s.taken = p;
    p.x = p.prevX = s.x;
    p.y = p.prevY = s.y;
    p.vx = p.vy = 0;
    p.seated = pose === 'cards' ? 'cards' : pose === 'pool' ? '' : 'sit';
    p.barPose = pose === 'cards' ? '' : pose;
    p.facing = Math.atan2(s.look.y - s.y, s.look.x - s.x);
  }

  /** Встал (пошёл, ударили, вышел). */
  stand(p: Character): void {
    if (this.seat?.taken === p) this.seat.taken = null;
    this.seat = null;
    p.seated = '';
    p.barPose = '';
    if (this.arm) this.loseArm(p, true);
    this.leaveCards();
  }

  // ───────────────────────────── стойка ─────────────────────────────

  /** Купить выпивку; строка — что не так, null — налили. */
  buy(p: Character, id: DrinkId): string | null {
    const { t } = this;
    const d = t.drink(id);
    if (!t.barman) return TAVERN.log.noBarman;
    if (p.money < d.price) return TAVERN.log.poor;
    t.ctx.ledger.pay(p, t.till, d.price, 'bar');
    p.drunk = Math.max(0, Math.min(1, p.drunk + d.drunk));
    p.hunger = Math.min(100, p.hunger + d.food);
    p.health = Math.min(p.maxHealth, p.health + d.heal);
    t.tip(p);
    this.stats.drinks++;
    t.sound('pour', p, 0.9);
    if (d.mug) {
      p.mug = d.mug;
      p.sipAt = this.now + 0.6;
      this.mugUntil = this.now + 14;
      this.nextSip = this.now + 4;
    }
    if (t.rng.chance(0.5)) t.say(t.barman.c, TAVERN.lines.barmanServe, { n: d.price }, 1.8);
    return null;
  }

  /** Сколько стоит угостить зал. */
  get treatPrice(): number {
    let n = 0;
    for (const g of this.t.guests.values()) if (!g.staff && g.came && g.phase === 'stay') n++;
    return n * TAVERN.round.per;
  }

  /** Всем за счёт игрока: зал его полюбит. */
  treat(p: Character): string | null {
    const { t } = this;
    const n = this.treatPrice;
    if (!n) return TAVERN.log.armNone;
    if (p.money < n) return TAVERN.log.poor;
    if (this.now - this.treatAt < TAVERN.player.treatCooldown) return 'Зал ещё не допил прошлую.';
    this.treatAt = this.now;
    this.stats.treats++;
    t.ctx.ledger.pay(p, t.till, n, 'bar');
    const beer = t.drink('beer');
    const all = t.rng.shuffle([...t.guests.values()].filter((g) => !g.staff && g.came && g.phase === 'stay'));
    all.forEach((g, k) => {
      if (!g.nap) t.pour(g, beer);
      g.c.sipAt = this.now + 0.4 + t.rng.range(0, 0.6);
      t.ctx.relations?.event('gift', p, g.c);
      if (k < 5) t.say(g.c, TAVERN.lines.treatYou, {}, 3);
    });
    p.sipAt = this.now + 0.4;
    t.sound('cheer', t.middle, 1);
    t.sound('clink', t.middle, 1);
    t.log(TAVERN.log.treat.replace('{n}', String(n)));
    return null;
  }

  /** Сплетни: бармен рассказывает, что слышал. */
  gossip(p: Character): string | null {
    const { t } = this;
    const bm = t.barman;
    if (!bm) return TAVERN.log.noBarman;
    const beer = t.drink('beer');
    if (p.money < beer.price) return TAVERN.log.poor;
    t.ctx.ledger.pay(p, bm.c, beer.price, 'bar');
    bm.c.say(t.ctx.talk.remark(bm.c, 'street'), this.now, 5);
    return null;
  }

  // ───────────────────────────── задиры ─────────────────────────────

  private payOff(p: Character): string {
    const { t } = this;
    const o = this.offer!;
    this.offer = null;
    const n = Math.min(p.money, o.n);
    t.ctx.ledger.pay(p, o.by, n, 'robbery');
    t.say(o.by, TAVERN.lines.bullyPaid);
    return TAVERN.log.bullyPaid.replace('{name}', o.by.name).replace('{n}', String(n));
  }

  /** O: послать задиру — драка. true — было кого. */
  refuse(p: Character): boolean {
    const o = this.offer;
    if (!o || dist(o.by, p) > 140) return false;
    this.offer = null;
    const { t } = this;
    p.say(t.rng.pick(['Отвали.', 'Руки убери.', 'Я тебе сейчас сам место найду.']), this.now, 2);
    t.say(o.by, TAVERN.lines.bullyHit);
    t.fight.start(o.by, p);
    return true;
  }

  /** Драка: сидеть, играть и торговаться больше некогда. */
  interrupt(): void {
    this.offer = null;
    const p = this.t.ctx.player;
    if (this.arm) this.arm = null;
    this.leaveCards();
    if (p && this.seat) this.stand(p);
  }

  // ───────────────────────────── на руках ─────────────────────────────

  /** Сесть бороться на stake токенов; строка — почему нет. */
  startArm(p: Character, stake: number): string | null {
    const { t } = this;
    const seats = t.seats.filter((s) => s.kind === 'arm');
    if (seats.length < 2 || seats.some((s) => (s.taken && s.taken !== p) || s.fallen) || this.arm) return 'Стол занят.';
    if (p.money < stake) return TAVERN.log.poor;
    const foe = t.rng
      .shuffle([...t.guests.values()].filter((g) => t.scenes.free(g) && (g.cls === 'bandit' || g.cls === 'worker' || g.cls === 'thief') && g.c.money >= stake))
      .sort((a, b) => dist(a.c, p) - dist(b.c, p))[0];
    if (!foe) return TAVERN.log.armNone;
    const mine = dist(seats[0], p) <= dist(seats[1], p) ? seats[0] : seats[1];
    const other = mine === seats[0] ? seats[1] : seats[0];
    this.sit(p, mine, 'arm');
    foe.busy = true;
    t.send(foe, other, other.look, 'arm');
    t.say(foe.c, TAVERN.lines.armYes);
    const A = TAVERN.player.arm;
    const hard = stake >= A.stakes[A.stakes.length - 1] ? 1.15 : 1;
    this.arm = { foe, stake, p: 0, rate: t.rng.range(A.foe[0], A.foe[1]) * hard, since: this.now, started: false, seat: mine };
    return null;
  }

  private push(): void {
    const a = this.arm;
    if (!a?.started) return;
    a.p += TAVERN.player.arm.push;
  }

  private tickArm(p: Character, dt: number): void {
    const a = this.arm;
    if (!a) return;
    const { t } = this;
    const A = TAVERN.player.arm;
    const g = a.foe;
    if (t.guests.get(g.c) !== g || !g.c.fit || g.lost > 1 || (!a.started && this.now - a.since > TAVERN.scenes.giveUp)) {
      this.arm = null;
      g.busy = false;
      this.stand(p);
      return;
    }
    if (!a.started) {
      if (!g.there) return;
      a.started = true;
      a.since = this.now;
      t.ctx.bus.emit('log', { text: TAVERN.log.armStart.replace('{name}', g.c.name).replace('{n}', String(a.stake)), kind: 'world' });
      return;
    }
    // Соперник давит рывками.
    a.p -= a.rate * dt * (1 + 0.55 * Math.sin(this.now * 2.3 + g.c.id));
    if (t.rng.chance(0.3 * dt)) {
      const w = t.rng.shuffle([...t.guests.values()].filter((q) => t.scenes.free(q) && dist(q.c, p) < 150))[0];
      if (w) t.say(w.c, TAVERN.lines.armCheer, {}, 1.8);
    }
    const over = this.now - a.since > A.time;
    if (a.p >= 1 || (over && a.p > 0)) this.winArm(p);
    else if (a.p <= -1 || over) this.loseArm(p, false);
  }

  private winArm(p: Character): void {
    const { t } = this;
    const a = this.arm!;
    this.arm = null;
    this.stats.armWon++;
    t.ctx.ledger.pay(a.foe.c, p, a.stake, 'gamble');
    t.sound('bang', p, 0.6);
    t.sound('cheer', p, 0.9);
    t.ctx.bus.emit('log', { text: TAVERN.log.armWin.replace('{name}', a.foe.c.name).replace('{n}', String(a.stake)), kind: 'world' });
    const sore = t.rng.chance(TAVERN.arm.sore * (0.5 + a.foe.c.drunk));
    t.say(a.foe.c, sore ? TAVERN.lines.armSore : TAVERN.lines.armLose);
    t.home(a.foe);
    this.stand(p);
    if (sore) t.fight.start(a.foe.c, p);
  }

  private loseArm(p: Character, gaveUp: boolean): void {
    const { t } = this;
    const a = this.arm;
    if (!a) return;
    this.arm = null;
    t.home(a.foe);
    if (a.started) {
      this.stats.armLost++;
      t.ctx.ledger.pay(p, a.foe.c, Math.min(p.money, a.stake), 'gamble');
      t.sound('bang', p, 0.6);
      t.say(a.foe.c, TAVERN.lines.armWin);
      t.ctx.bus.emit('log', { text: TAVERN.log.armLose.replace('{name}', a.foe.c.name).replace('{n}', String(a.stake)), kind: 'world' });
    }
    if (!gaveUp) this.stand(p);
  }

  // ───────────────────────────── очко ─────────────────────────────

  /** Сесть за карточный стол; строка — почему нет. */
  openCards(p: Character): string | null {
    const { t } = this;
    if (this.cards) return null;
    const foes = t.scenes.players();
    if (!foes.length) return TAVERN.log.armNone;
    const s = t.seats.filter((q) => q.kind === 'cards' && !q.taken && !q.fallen).sort((a, b) => dist(a, p) - dist(b, p))[0];
    if (!s || dist(s, p) > 70) return 'За столом нет места.';
    // Банкует тот, у кого больше денег.
    const foe = foes.reduce((a, b) => (b.c.money > a.c.money ? b : a));
    foe.busy = true;
    this.sit(p, s, 'cards');
    this.cards = { foe, bet: 0, deck: [], mine: [], his: [], phase: 'bet', result: 0, streak: 0, note: `Банкует ${foe.c.name}. Ваша ставка?` };
    return null;
  }

  leaveCards(): void {
    const g = this.cards;
    if (!g) return;
    // Бросил посреди раздачи — ставка пропала.
    const p = this.t.ctx.player;
    if (g.phase === 'play' && p) this.t.ctx.ledger.pay(p, g.foe.c, Math.min(p.money, g.bet), 'gamble');
    this.cards = null;
    g.foe.busy = false;
  }

  deal(p: Character, bet: number): void {
    const g = this.cards;
    if (!g || g.phase === 'play') return;
    const { rng } = this.t;
    if (p.money < bet) {
      g.note = TAVERN.log.poor;
      return;
    }
    if (g.foe.c.money < bet) {
      g.note = `${g.foe.c.name}: «Столько не поставлю — пуст».`;
      return;
    }
    g.bet = bet;
    g.deck = [];
    for (const rank of RANKS) for (let suit = 0; suit < 4; suit++) g.deck.push({ rank, suit });
    rng.shuffle(g.deck);
    g.mine = [g.deck.pop()!, g.deck.pop()!];
    g.his = [g.deck.pop()!];
    g.phase = 'play';
    g.note = 'Ещё или хватит?';
    this.stats.hands++;
    if (points(g.mine) === 21) this.settle(p);
  }

  more(p: Character): void {
    const g = this.cards;
    if (!g || g.phase !== 'play') return;
    g.mine.push(g.deck.pop()!);
    if (points(g.mine) >= 21) this.settle(p);
  }

  enough(p: Character): void {
    const g = this.cards;
    if (g?.phase === 'play') this.settle(p);
  }

  private settle(p: Character): void {
    const { t } = this;
    const g = this.cards!;
    const me = points(g.mine);
    if (me <= 21) while (points(g.his) < 17) g.his.push(g.deck.pop()!);
    const he = points(g.his);
    g.phase = 'done';
    g.result = me > 21 ? -1 : he > 21 || me > he ? 1 : me < he ? -1 : 0;
    if (g.result > 0) {
      t.ctx.ledger.pay(g.foe.c, p, g.bet, 'gamble');
      g.streak++;
      g.note = `${me === 21 ? 'Очко!' : he > 21 ? 'У банка перебор.' : `${me} против ${he}.`} Ваши ${g.bet} ток.`;
      t.say(g.foe.c, TAVERN.lines.cardsLose);
    } else if (g.result < 0) {
      t.ctx.ledger.pay(p, g.foe.c, Math.min(p.money, g.bet), 'gamble');
      g.streak = 0;
      g.note = `${me > 21 ? `Перебор: ${me}.` : `${me} против ${he}.`} Минус ${g.bet} ток.`;
      t.say(g.foe.c, TAVERN.lines.cardsWin);
    } else g.note = `По ${me} — при своих.`;
    t.sound('coins', p, 0.6);
    const C = TAVERN.player.cards;
    if (g.streak >= C.accuse && t.rng.chance(C.accuseChance)) {
      const foe = g.foe;
      t.say(foe.c, TAVERN.lines.accuse, {}, 3);
      this.stand(p);
      t.fight.start(foe.c, p);
    }
  }

  // ───────────────────────────── тик ─────────────────────────────

  update(dt: number): void {
    const { t } = this;
    const p = t.ctx.player;
    if (!p) return;
    const now = this.now;
    if (p.drunk > 0) t.tip(p);
    if (!p.alive || p.downed || p.law.phase === 'cuffed') {
      if (this.seat) this.stand(p);
      this.offer = null;
      this.blackout = null;
      // Погиб — новый человек трезв.
      if (!p.alive) {
        p.drunk = 0;
        p.mug = '';
      }
      return;
    }
    if (this.seat && (dist(this.seat, p) > 14 || this.seat.fallen)) this.stand(p);
    if (p.mug && this.mugUntil) {
      if (now > this.mugUntil || t.ctx.brawls.fighting(p) || p.weapon) {
        p.mug = '';
        this.mugUntil = 0;
      } else if (now > this.nextSip) {
        this.nextSip = now + 4;
        p.sipAt = now;
      }
    }
    this.tickArm(p, dt);
    const g = this.cards;
    if (g && (t.guests.get(g.foe.c) !== g.foe || !g.foe.c.fit || g.foe.lost > 1 || !this.seat)) {
      this.leaveCards();
      this.stand(p);
    }
    this.tickBan(p);
    this.tickBlackout(p, dt);
  }

  /** Начал драку и лёг — вышибала выносит за дверь и какое-то время не пускает к стойке. */
  private tickBan(p: Character): void {
    const { t } = this;
    const ko = p.melee.ko > t.ctx.combat.now && t.inside(p);
    if (!ko) {
      this.koSince = -1;
      return;
    }
    if (this.koSince < 0) this.koSince = this.now;
    if (this.now - this.koSince < 2.2 || !t.staffer('bouncer')?.c.fit) return;
    this.koSince = -1;
    this.stats.thrown++;
    this.bannedUntil = this.now + 45;
    t.ctx.brawls.part((b) => b.a === p || b.b === p);
    t.fight.hurl(p);
    t.ctx.bus.emit('log', { text: TAVERN.log.thrown, kind: 'law' });
  }

  private tickBlackout(p: Character, dt: number): void {
    const { t } = this;
    const B = TAVERN.player.blackout;
    if (!this.blackout) {
      if (p.drunk < 1 || t.ctx.brawls.fighting(p)) return;
      this.blackout = { t: 0, moved: false };
      this.stats.blackouts++;
      if (this.seat) this.stand(p);
      t.ctx.bus.emit('log', { text: TAVERN.log.blackout, kind: 'world' });
    }
    const b = this.blackout;
    b.t += dt;
    if (!b.moved && b.t > B.fade) {
      b.moved = true;
      p.drunk = B.after;
      p.mug = '';
      const at = this.alley();
      if (at) {
        p.x = p.prevX = at.x;
        p.y = p.prevY = at.y;
        p.vx = p.vy = 0;
      }
      const n = Math.min(B.lossMax, Math.floor(p.money * B.loss));
      const rogue = [...t.guests.values()].find((g) => g.cls === 'thief' || g.cls === 'poor');
      if (n > 0) t.ctx.ledger.pay(p, rogue?.c ?? t.till, n, 'theft');
      t.ctx.bus.emit('log', { text: TAVERN.log.wake.replace('{loss}', n > 0 ? `, карманы полегчали на ${n} ток.` : ''), kind: 'world' });
    }
    if (b.t > B.fade * 2.4) this.blackout = null;
  }

  /** Насколько темно в глазах, 0..1. */
  get dark(): number {
    const b = this.blackout;
    if (!b) return 0;
    const F = TAVERN.player.blackout.fade;
    return b.t < F ? Math.min(1, (b.t / F) * 1.15) : Math.max(0, 1 - (b.t - F * 1.2) / (F * 1.2));
  }

  /** Где очнуться: случайный переулок жилого квартала недалеко от бара. */
  private alley(): { x: number; y: number } | null {
    const { map, nav } = this.t.ctx;
    const { rng } = this.t;
    const D = TAVERN.player.blackout.dist;
    const o = this.t.spots.outside!;
    for (let k = 0; k < 200; k++) {
      const a = rng.range(0, Math.PI * 2);
      const r = rng.range(D[0], D[1]);
      const i = nav.nearestWalkable(o.x + Math.cos(a) * r, o.y + Math.sin(a) * r, 2);
      if (i < 0) continue;
      const x = nav.worldX(i);
      const y = nav.worldY(i);
      const tile = map.tileAt(Math.floor(x / map.tileSize), Math.floor(y / map.tileSize));
      if (SOLID[tile] || map.zoneAtWorld(x, y)?.kind !== 'residential' || !this.t.ctx.war.outdoors({ x, y }) || map.levelAt(x, y) !== 'city') continue;
      return { x, y };
    }
    return null;
  }
}
