/** Описание системы — docs/tavern.md («Движуха»). */
import type { Character } from '../entities/Character';
import { TAVERN, type SceneKind } from '../config/tavern';
import type { BarSeat, Guest, Tavern } from './Tavern';

/** Сценка в зале: кто, с какого времени, на каком шаге и когда следующий. */
export interface Scene {
  kind: SceneKind;
  a: Guest;
  b: Guest | null;
  crowd: Guest[];
  step: number;
  since: number;
  next: number;
  /** Ставка или сумма. */
  n: number;
  /** Армрестлинг: чья берёт, −1 (b) … 1 (a), и сила каждого. */
  p: number;
  pa: number;
  pb: number;
}

/** Раздача за карточным столом. */
interface CardTable {
  next: number;
  /** Кому везёт подряд. */
  lucky: Character | null;
  streak: number;
}

const dist = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Движуха в баре: раз в несколько секунд кто-нибудь что-нибудь затевает — тост, угощает весь зал, зовёт бороться на
 * руках, пляшет, клянчит, задевает соседа, лезет в карман, банды меряются словами, задира пристаёт к игроку. Каждая сценка —
 * короткая цепочка шагов; многие могут кончиться дракой (TavernFight). Карты на деньги идут сами, пока за столом двое.
 */
export class TavernScenes {
  readonly live: Scene[] = [];
  readonly stats: Record<SceneKind | 'hands' | 'cheats', number> = { toast: 0, round: 0, arm: 0, dance: 0, song: 0, beg: 0, bump: 0, steal: 0, feud: 0, bully: 0, boast: 0, hands: 0, cheats: 0 };
  private readonly lastAt = new Map<SceneKind, number>();
  private readonly cards: CardTable = { next: 0, lucky: null, streak: 0 };
  private wait = 6;

  constructor(private readonly t: Tavern) {}

  private get now(): number {
    return this.t.now;
  }

  /** Гость не занят: сидит или стоит на месте, не спит, не дерётся. */
  free(g: Guest): boolean {
    return !g.staff && g.phase === 'stay' && g.there && !g.busy && !g.nap && !this.t.ctx.brawls.fighting(g.c);
  }

  /** Участник ещё в деле (не испугался, не упал, не ушёл). */
  private ok(g: Guest | null): boolean {
    return !!g && this.t.guests.get(g.c) === g && g.lost < 1 && g.c.fit && g.phase === 'stay' && !this.t.ctx.brawls.fighting(g.c);
  }

  private guests(): Guest[] {
    return [...this.t.guests.values()].filter((g) => this.free(g));
  }

  cancelAll(): void {
    for (const s of [...this.live]) this.end(s);
  }

  /** Участник пропал — сценка кончилась. */
  gone(g: Guest): void {
    for (const s of [...this.live]) if (s.a === g || s.b === g || s.crowd.includes(g)) this.end(s, g);
  }

  private end(s: Scene, but: Guest | null = null): void {
    const i = this.live.indexOf(s);
    if (i < 0) return;
    this.live.splice(i, 1);
    this.wait = Math.max(this.wait, 2);
    for (const g of [s.a, s.b, ...s.crowd]) {
      if (!g || g === but) continue;
      g.busy = false;
      if (this.t.guests.get(g.c) === g && g.phase === 'stay' && !this.t.ctx.brawls.fighting(g.c)) this.t.home(g);
    }
  }

  private begin(kind: SceneKind, a: Guest, b: Guest | null = null, crowd: Guest[] = [], n = 0): Scene {
    const s: Scene = { kind, a, b, crowd, step: 0, since: this.now, next: this.now, n, p: 0, pa: 1, pb: 1 };
    // Занят только тот, кто встаёт с места: к кому подходят, тот сидит дальше.
    a.busy = true;
    for (const g of crowd) g.busy = true;
    this.live.push(s);
    this.lastAt.set(kind, this.now);
    this.stats[kind]++;
    return s;
  }

  update(dt: number): void {
    const { t } = this;
    const now = this.now;
    for (const s of [...this.live]) {
      if (!this.ok(s.a) || (s.b && s.kind !== 'beg' && s.kind !== 'bump' && !this.ok(s.b)) || now - s.since > 90) {
        this.end(s);
        continue;
      }
      if (s.kind === 'arm' && s.step === 2) this.wrestle(s, dt);
      if (now >= s.next) this.play(s);
    }
    this.hand();
    if (!t.open || t.quiet || t.fight.active || t.ctx.war.code === 'red') return;
    if ((this.wait -= dt) > 0) return;
    const S = TAVERN.scenes;
    this.wait = t.rng.range(S.every[0], S.every[1]) * (t.watched ? 1 : S.farMul);
    if (this.live.length >= S.live) return;
    this.start();
  }

  /** Затеять сценку по весам — какая возможна с теми, кто сейчас в зале. */
  start(only: SceneKind | null = null): Scene | null {
    const S = TAVERN.scenes;
    const { rng } = this.t;
    let list = (Object.keys(S.weight) as SceneKind[]).filter((k) => (only ? k === only : this.now - (this.lastAt.get(k) ?? -1e9) > S.again[k] && !this.live.some((s) => s.kind === k)));
    const free = rng.shuffle(this.guests());
    while (list.length) {
      const sum = list.reduce((n, k) => n + S.weight[k], 0);
      let r = rng.range(0, sum);
      const k = list.find((q) => (r -= S.weight[q]) <= 0) ?? list[list.length - 1];
      const s = this.cast(k, free);
      if (s) return s;
      list = list.filter((q) => q !== k);
    }
    return null;
  }

  /** Подобрать участников; null — некому. */
  private cast(k: SceneKind, free: Guest[]): Scene | null {
    const { t } = this;
    const { rng, ctx } = t;
    const one = (f: (g: Guest) => boolean) => free.find(f) ?? null;
    switch (k) {
      case 'toast': {
        const a = one((g) => g.sips > 0 && g.c.drunk > 0.1);
        return a && free.length >= 4 ? this.begin(k, a) : null;
      }
      case 'round': {
        const a = one((g) => g.c.money >= TAVERN.round.min && (g.cls === 'rich' || g.cls === 'bandit'));
        return a && free.length >= 4 && t.barman ? this.begin(k, a) : null;
      }
      case 'arm': {
        const seats = this.armSeats();
        if (!seats || t.player.arm) return null;
        const n = rng.int(TAVERN.arm.stake[0], TAVERN.arm.stake[1]);
        const tough = (g: Guest) => (g.cls === 'bandit' || g.cls === 'worker' || g.cls === 'thief') && g.c.money >= n && g.c.health > g.c.maxHealth * 0.4;
        const a = one((g) => tough(g) && g.c.drunk > 0.1);
        const b = a && free.find((g) => g !== a && tough(g));
        if (!a || !b) return null;
        const s = this.begin(k, a, b, [], n);
        b.busy = true;
        return s;
      }
      case 'dance': {
        if (!t.music) return null;
        const D = TAVERN.dance;
        const n = rng.int(D.pairs[0], D.pairs[1]);
        const crowd = free.filter((g) => g.cls !== 'rich' && g.c.drunk > 0.15).slice(0, n);
        return crowd.length >= 2 ? this.begin(k, crowd[0], null, crowd.slice(1)) : null;
      }
      case 'song': {
        if (!t.music) return null;
        const a = one((g) => g.c.drunk > 0.3);
        return a ? this.begin(k, a) : null;
      }
      case 'beg': {
        const a = one((g) => g.cls === 'poor' && g.c.money < 12);
        const b = a && free.find((g) => g !== a && g.cls !== 'poor' && g.c.money > 8);
        return a && b ? this.begin(k, a, b) : null;
      }
      case 'bump': {
        const a = one((g) => g.c.drunk > 0.25);
        const b = a && free.find((g) => g !== a && g.sips > 0 && !!g.seat);
        return a && b ? this.begin(k, a, b) : null;
      }
      case 'steal': {
        const a = one((g) => g.cls === 'thief' || g.cls === 'poor');
        const b = a && [...t.guests.values()].find((g) => g !== a && !g.staff && g.there && g.phase === 'stay' && !g.busy && g.cls !== 'poor' && (g.nap > 0 || g.c.drunk > 0.4 || g.cls === 'rich') && g.c.money >= TAVERN.steal.sum[0]);
        return a && b ? this.begin(k, a, b) : null;
      }
      case 'feud': {
        const a = one((g) => g.c.gang >= 0);
        const b = a && free.find((g) => g.c.gang >= 0 && g.c.gang !== a.c.gang);
        return a && b ? this.begin(k, a, b) : null;
      }
      case 'bully': {
        const p = ctx.player;
        if (!p || !p.fit || p.law.phase !== 'none' || !t.inside(p) || t.player.busy || p.faction === 'cp' || p.faction === 'ota' || p.faction === 'admin') return null;
        const a = one((g) => g.cls === 'bandit' || (g.cls === 'worker' && g.c.drunk > 0.4));
        return a ? this.begin(k, a, null, [], rng.int(TAVERN.bully.price[0], TAVERN.bully.price[1])) : null;
      }
      case 'boast': {
        const a = one((g) => g.c.drunk > 0.15 && g.cls !== 'poor');
        const b = a && free.find((g) => g !== a && dist(g.c, a.c) < 110);
        return a && b ? this.begin(k, a, b) : null;
      }
    }
  }

  /** Места за столом для армрестлинга — оба свободны. */
  private armSeats(): [BarSeat, BarSeat] | null {
    const s = this.t.seats.filter((q) => q.kind === 'arm');
    return s.length === 2 && s.every((q) => !q.taken && !q.fallen) ? [s[0], s[1]] : null;
  }

  /** Подойти к человеку; false — некуда встать. */
  private approach(g: Guest, c: Character): boolean {
    const at = this.t.beside(c, g);
    if (!at) return false;
    this.t.send(g, at, c);
    return true;
  }

  /** Шаг сценки: дошёл ли участник (иначе ждать, но не дольше giveUp). */
  private ready(s: Scene, ...who: Guest[]): boolean {
    if (who.every((g) => g.there)) return true;
    if (this.now - s.since > TAVERN.scenes.giveUp + s.step * 6) this.end(s);
    else s.next = this.now + 0.25;
    return false;
  }

  private play(s: Scene): void {
    const { t } = this;
    const { rng, ctx } = t;
    const L = TAVERN.lines;
    const { a, b } = s;
    const now = this.now;
    const step = (wait: number) => {
      s.step++;
      s.next = now + wait;
    };
    switch (s.kind) {
      case 'toast': {
        if (s.step === 0) {
          t.send(a, a.c, t.middle);
          t.say(a.c, L.toast, {}, 3);
          return step(1.8);
        }
        if (s.step === 1) {
          this.cheers(L.toastAns, 3);
          return step(3);
        }
        return this.end(s);
      }
      case 'round': {
        if (s.step === 0) {
          t.send(a, a.c, t.middle);
          t.say(a.c, L.round, {}, 3);
          return step(2.2);
        }
        if (s.step === 1) {
          const beer = t.drink('beer');
          for (const g of rng.shuffle(this.guests())) {
            if (g.sips > 2 || a.c.money < TAVERN.round.per + 5) continue;
            ctx.ledger.pay(a.c, t.till, TAVERN.round.per, 'bar');
            t.pour(g, beer);
            ctx.relations?.event('gift', a.c, g.c);
          }
          this.cheers(L.roundAns, 4);
          return step(3);
        }
        return this.end(s);
      }
      case 'boast': {
        if (s.step === 0) {
          t.say(a.c, L.boast, {}, 3.2);
          return step(2.6);
        }
        if (s.step === 1) {
          t.say(b!.c, L.boastAns);
          if (rng.chance(0.4)) t.sound('cheer', a.c, 0.5);
          return step(2);
        }
        return this.end(s);
      }
      case 'song': {
        if (s.step === 0) t.send(a, t.freeFloor(t.spots.musician!, 0, 130) ?? a.c, t.middle);
        if (s.step > 0 && s.step <= 4) {
          a.c.say(L.song[s.step - 1], now, 3);
          for (const g of rng.shuffle(this.guests()).slice(0, 2)) g.c.say('♪ ♪', now + 0.1, 1.6);
        }
        if (s.step > 4) {
          this.cheers(L.toastAns, 1);
          return this.end(s);
        }
        return step(TAVERN.song.time / 4);
      }
      case 'dance': {
        const all = [a, ...s.crowd];
        if (s.step === 0) {
          const at = t.freeFloor(t.middle) ?? t.middle;
          for (const g of all) {
            const p = t.freeFloor(at) ?? at;
            t.send(g, p, at, 'dance');
          }
          t.say(a.c, L.dance);
          return step(rng.range(TAVERN.dance.time[0], TAVERN.dance.time[1]) * 0.5);
        }
        if (s.step === 1) {
          t.say(rng.pick(all).c, L.dance);
          return step(rng.range(TAVERN.dance.time[0], TAVERN.dance.time[1]) * 0.5);
        }
        return this.end(s);
      }
      case 'beg':
        return this.beg(s, step);
      case 'bump':
        return this.bump(s, step);
      case 'steal':
        return this.steal(s, step);
      case 'feud':
        return this.feud(s, step);
      case 'bully':
        return this.bully(s, step);
      case 'arm':
        return this.arm(s, step);
    }
  }

  /** Зал поднимает кружки и кричит. */
  private cheers(lines: readonly string[], n: number): void {
    const { t } = this;
    const all = t.rng.shuffle(this.guests());
    for (const g of all) if (g.sips > 0) g.c.sipAt = this.now + t.rng.range(0, 0.4);
    for (const g of all.slice(0, n)) t.say(g.c, lines);
    t.sound('cheer', t.middle, 0.9);
    t.sound('clink', t.middle, 0.8);
  }

  private beg(s: Scene, step: (w: number) => void): void {
    const { t } = this;
    const { rng, ctx } = t;
    const L = TAVERN.lines;
    const B = TAVERN.beg;
    const { a } = s;
    const b = s.b!;
    if (!this.ok(b)) return this.end(s);
    if (s.step === 0) return this.approach(a, b.c) ? step(0.5) : this.end(s);
    if (s.step === 1) {
      if (!this.ready(s, a)) return;
      t.say(a.c, L.beg);
      return step(2.2);
    }
    if (s.step === 2) {
      const kind = ctx.relations?.persona(b.c).kind ?? 0.5;
      const give = (b.cls === 'rich' ? B.richGive : B.give) * (0.5 + kind);
      if (rng.chance(give) && b.c.money > B.sum[1]) {
        const n = rng.int(B.sum[0], B.sum[1]);
        ctx.ledger.pay(b.c, a.c, n, 'alms');
        ctx.relations?.event('gift', b.c, a.c);
        t.say(b.c, L.begGive);
        t.sound('coins', a.c, 0.6);
        s.n = 1;
      } else if (rng.chance(B.shove)) {
        t.say(b.c, L.begShove);
        this.shove(b.c, a.c, 190);
        // Нищего толкнули: иногда он не промах.
        if (a.c.drunk > 0.3 && t.fight.maybe(a.c, b.c, 0.25)) return;
        s.n = 2;
      } else t.say(b.c, L.begNo);
      return step(1.6);
    }
    if (s.step === 3 && s.n === 1) t.say(a.c, L.begThanks);
    const shoved = s.n === 2;
    this.end(s);
    // Грубо прогнали — вышибала заодно выпроводит.
    if (shoved && rng.chance(0.5)) t.fight.evict(a);
  }

  /** Толчок в грудь: отшатнулся. */
  shove(by: Character, c: Character, v: number): void {
    const ang = Math.atan2(c.y - by.y, c.x - by.x);
    c.vx += Math.cos(ang) * v;
    c.vy += Math.sin(ang) * v;
    c.melee.impulse = this.t.ctx.combat.now + 0.35;
    c.melee.stagger = Math.max(c.melee.stagger, this.t.ctx.combat.now + 0.4);
    by.strikeAt = this.t.ctx.combat.now;
    by.strikeAng = ang;
    by.strikeKind = 'fist';
  }

  private bump(s: Scene, step: (w: number) => void): void {
    const { t } = this;
    const { rng, ctx } = t;
    const L = TAVERN.lines;
    const { a } = s;
    const b = s.b!;
    if (!this.ok(b)) return this.end(s);
    if (s.step === 0) return this.approach(a, b.c) ? step(0.5) : this.end(s);
    if (s.step === 1) {
      if (!this.ready(s, a)) return;
      b.sips = 0;
      b.c.mug = '';
      t.mark('spill', (a.c.x + b.c.x) / 2, (a.c.y + b.c.y) / 2 + 6, 70);
      t.sound('clink', b.c, 0.9);
      t.say(b.c, L.bump);
      return step(1.8);
    }
    const beer = t.drink('beer');
    if (rng.chance(TAVERN.bump.pay) && a.c.money >= beer.price) {
      t.say(a.c, L.bumpPay);
      ctx.ledger.pay(a.c, t.till, beer.price, 'bar');
      t.pour(b, beer);
      return this.end(s);
    }
    t.say(a.c, L.bumpNo);
    const temper = ctx.relations?.persona(b.c).temper ?? 0.5;
    this.end(s);
    if (!t.fight.maybe(b.c, a.c, TAVERN.bump.fight * (0.6 + temper))) ctx.relations?.event('argue', b.c, a.c);
  }

  private steal(s: Scene, step: (w: number) => void): void {
    const { t } = this;
    const { rng, ctx } = t;
    const L = TAVERN.lines;
    const S = TAVERN.steal;
    const { a } = s;
    const b = s.b!;
    if (s.step === 0) return this.approach(a, b.c) ? step(0.5) : this.end(s);
    if (s.step === 1) return this.ready(s, a) ? step(S.time) : undefined;
    const caught = rng.chance(S.caught * (b.nap ? 0.5 : 1));
    if (!caught) {
      const n = Math.min(b.c.money, rng.int(S.sum[0], S.sum[1]));
      ctx.ledger.pay(b.c, a.c, n, 'theft');
      this.end(s);
      a.until = Math.min(a.until, this.now + 12);
      return;
    }
    b.nap = 0;
    b.c.nap = false;
    t.say(b.c, L.thief);
    ctx.relations?.event('rob', a.c, b.c);
    this.end(s);
    if (b.cls === 'rich' || !t.fight.maybe(b.c, a.c, 0.6)) {
      t.say(a.c, L.thiefNo);
      t.fight.evict(a);
    }
  }

  private feud(s: Scene, step: (w: number) => void): void {
    const { t } = this;
    const L = TAVERN.lines;
    const { a } = s;
    const b = s.b!;
    if (s.step === 0) return this.approach(a, b.c) ? step(0.5) : this.end(s);
    if (s.step === 1) {
      if (!this.ready(s, a)) return;
      t.say(a.c, L.feud, { gang: `«${t.ctx.gangs.of(b.c)?.def.name ?? 'эти'}»` }, 3);
      return step(2.4);
    }
    if (s.step === 2) {
      t.say(b.c, L.feudAns, {}, 3);
      return step(2);
    }
    this.end(s);
    if (!t.fight.maybe(a.c, b.c, TAVERN.feud.fight)) t.say(t.rng.pick([a, b]).c, L.feudCalm);
  }

  /** Задира у игрока: ответ — E (откупился), O (послал), кулак или молчание. */
  private bully(s: Scene, step: (w: number) => void): void {
    const { t } = this;
    const { a } = s;
    const p = t.ctx.player;
    const B = TAVERN.bully;
    if (!p || !p.fit || !t.inside(p, 20)) return this.end(s);
    if (s.step === 0) return this.approach(a, p) ? step(0.5) : this.end(s);
    if (s.step === 1) {
      if (dist(a.c, p) > B.reach + 20 && a.there) this.approach(a, p);
      if (!this.ready(s, a)) return;
      t.say(a.c, TAVERN.lines.bully, {}, 4);
      a.task.look = p;
      t.player.offer = { by: a.c, n: s.n };
      t.ctx.bus.emit('log', { text: TAVERN.log.bully.replace('{name}', a.c.name).replace('{n}', String(s.n)), kind: 'law' });
      return step(B.wait);
    }
    const had = t.player.offer?.by === a.c;
    t.player.offer = null;
    this.end(s);
    if (!had) return;
    if (t.rng.chance(B.temper)) {
      t.say(a.c, TAVERN.lines.bullyHit);
      t.fight.start(a.c, p);
    } else t.say(a.c, TAVERN.lines.bullyCalm);
  }

  // ───────────────────────────── на руках ─────────────────────────────

  private arm(s: Scene, step: (w: number) => void): void {
    const { t } = this;
    const { rng, ctx } = t;
    const L = TAVERN.lines;
    const { a } = s;
    const b = s.b!;
    if (s.step === 0) {
      const seats = this.armSeats();
      if (!seats) return this.end(s);
      t.say(a.c, L.armCall, { n: s.n }, 3);
      t.send(a, seats[0], seats[0].look, 'arm');
      t.send(b, seats[1], seats[1].look, 'arm');
      const look = seats[0].look;
      for (const g of this.guests().filter((q) => q !== a && q !== b && dist(q.c, look) < 190).slice(0, TAVERN.arm.watchers)) {
        const at = t.freeFloor(look, 30, 80);
        if (!at) break;
        s.crowd.push(g);
        g.busy = true;
        t.send(g, at, look);
      }
      return step(1.5);
    }
    if (s.step === 1) {
      if (!this.ready(s, a, b)) return;
      t.say(b.c, L.armYes);
      const power = (g: Guest) => (g.c.maxHealth / 100) * rng.range(0.75, 1.25) * (g.cls === 'bandit' ? 1.1 : 1) * (1 - g.c.drunk * 0.2);
      s.pa = power(a);
      s.pb = power(b);
      s.p = 0;
      return step(rng.range(TAVERN.arm.time[0], TAVERN.arm.time[1]));
    }
    // Время вышло — чья берёт, тот и победил.
    const [win, lose] = s.p >= 0 ? [a, b] : [b, a];
    ctx.ledger.pay(lose.c, win.c, s.n, 'gamble');
    t.say(win.c, L.armWin);
    t.sound('bang', win.c, 0.5);
    t.sound('cheer', win.c, 0.8);
    this.end(s);
    const sore = t.fight.maybe(lose.c, win.c, TAVERN.arm.sore * (0.5 + lose.c.drunk));
    t.say(lose.c, sore ? L.armSore : L.armLose);
  }

  private wrestle(s: Scene, dt: number): void {
    const { rng } = this.t;
    s.p += ((s.pa - s.pb) * 0.1 + (rng.next() - 0.5) * 1.5 - s.p * 0.05) * dt;
    if (s.crowd.length && rng.chance(0.35 * dt)) this.t.say(rng.pick(s.crowd).c, TAVERN.lines.armCheer, {}, 1.8);
    if (Math.abs(s.p) < 1) return;
    s.p = Math.sign(s.p);
    s.next = this.now;
  }

  // ───────────────────────────── карты ─────────────────────────────

  /** Кто играет сейчас за карточным столом (без игрока). */
  players(): Guest[] {
    const { t } = this;
    return t.seats.filter((s) => s.kind === 'cards' && s.taken && !s.taken.isPlayer).map((s) => t.guests.get(s.taken!)!).filter((g) => g && this.free(g));
  }

  /** Один за карточным столом — зовёт кого-нибудь из зала. */
  private invite(): void {
    const { t } = this;
    const seats = t.seats.filter((s) => s.kind === 'cards');
    const host = this.players()[0];
    const free = seats.find((s) => !s.taken && !s.fallen);
    if (!host || !free) return;
    const g = t.rng.shuffle(this.guests()).find((q) => q !== host && q.cls !== 'poor' && q.seat?.kind !== 'cards' && q.c.money >= 8);
    if (!g) return;
    t.say(host.c, TAVERN.lines.deal);
    t.release(g);
    free.taken = g.c;
    g.seat = free;
    t.send(g, free, free.look, 'cards');
  }

  private hand(): void {
    const { t } = this;
    const { rng, ctx } = t;
    const C = TAVERN.cards;
    const now = this.now;
    if (now < this.cards.next) return;
    this.cards.next = now + rng.range(C.hand[0], C.hand[1]);
    if (t.fight.active || t.quiet || t.player.cards) return;
    const ante = rng.int(C.ante[0], C.ante[1]);
    const list = this.players().filter((g) => g.c.money >= ante);
    if (list.length < C.min) return this.invite();
    this.stats.hands++;
    // Вор за столом выигрывает чаще — и попадается.
    const weight = (g: Guest) => (g.cls === 'thief' ? 1.8 : 1);
    let r = rng.range(0, list.reduce((n, g) => n + weight(g), 0));
    const win = list.find((g) => (r -= weight(g)) <= 0) ?? list[0];
    for (const g of list) if (g !== win) ctx.ledger.pay(g.c, win.c, ante, 'gamble');
    t.sound('coins', win.c, 0.45);
    if (win.c === this.cards.lucky) this.cards.streak++;
    else {
      this.cards.lucky = win.c;
      this.cards.streak = 1;
    }
    const other = rng.pick(list.filter((g) => g !== win));
    if (rng.chance(C.cheat * (win.cls === 'thief' ? C.thief : 1) * this.cards.streak)) {
      this.stats.cheats++;
      this.cards.streak = 0;
      t.say(other.c, TAVERN.lines.cheat);
      if (!t.fight.maybe(other.c, win.c, C.fight)) t.say(win.c, TAVERN.lines.cheatNo);
      return;
    }
    if (rng.chance(0.45)) t.say(win.c, TAVERN.lines.cardsWin);
    else if (rng.chance(0.4)) t.say(other.c, TAVERN.lines.cardsLose);
  }
}
