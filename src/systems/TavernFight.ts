/** Описание системы — docs/tavern.md («Мордобой»). */
import type { Character } from '../entities/Character';
import { CitizenBrain } from '../ai/brains/CitizenBrain';
import { newFall } from '../entities/fall';
import { RAGDOLL } from '../config/ragdoll';
import { TAVERN, TAVERN_LOOK } from '../config/tavern';
import type { Guest, Tavern } from './Tavern';

const dist = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Вышибала выводит: кого, на каком шаге (идёт к нему, держит, ведёт к двери). */
interface Evict {
  who: Character;
  step: 'go' | 'grab' | 'walk';
  since: number;
  at: number;
}

/**
 * Мордобой в баре: драка двоих (systems/Brawls — кулаки, серии, блок, нокаут) расходится на зал. Друзья и свои из банды
 * впрягаются, пьяные лезут заодно, остальные орут и кидают бутылки, чистая публика смывается. Стулья летят на пол, кружки бьются.
 * Вышибала хватает зачинщика и выкидывает за дверь; затянулось — бармен лупит битой по стойке, и все расходятся по местам.
 */
export class TavernFight {
  active = false;
  since = 0;
  until = 0;
  /** Кто начал. */
  by: Character | null = null;
  readonly stats = { fights: 0, joined: 0, bottles: 0, hits: 0, stopped: 0, thrown: 0, biggest: 0, chairs: 0 };
  private heat = 0;
  private tick = 0;
  private bottleIn = 0;
  private lastEnd = -1e9;
  /** Когда бар начали считать (с начала игры). */
  private opened = 0;
  private evicting: Evict | null = null;
  private bouncerAt = 0;

  constructor(private readonly t: Tavern) {}

  private get now(): number {
    return this.t.now;
  }

  /** Кто дерётся в зале сейчас. */
  fighters(): Character[] {
    const out = new Set<Character>();
    for (const b of this.t.ctx.brawls.list) {
      if (!this.t.inside(b.a, 20) && !this.t.inside(b.b, 20)) continue;
      out.add(b.a);
      out.add(b.b);
    }
    return [...out];
  }

  /** Ссора: дойдёт ли до кулаков — шанс p × «кулаки чешутся». true — подрались. */
  maybe(a: Character, b: Character, p: number): boolean {
    if (!this.t.rng.chance(Math.min(0.95, p * this.itch))) return false;
    this.start(a, b);
    return this.active;
  }

  /** a бросается на b. */
  start(a: Character, b: Character): void {
    const { t } = this;
    if (!t.enabled || a === b) return;
    if (!t.ctx.brawls.start(a, b, true, true)) return;
    this.flare(a);
  }

  /** Ударили кулаком (и игрок): в зале завелись. */
  punched(target: Character, by: Character): void {
    if (this.active) {
      this.heat = this.now;
      return;
    }
    if (this.t.guests.has(target) || this.t.guests.has(by)) this.flare(by);
  }

  private flare(by: Character): void {
    const { t } = this;
    const F = TAVERN.fight;
    const now = this.now;
    this.heat = now;
    if (this.active) return;
    this.active = true;
    this.since = now;
    this.until = now + t.rng.range(F.time[0], F.time[1]);
    this.by = by;
    this.tick = 0.8;
    this.bottleIn = 2.5;
    this.bouncerAt = now + t.rng.range(F.bouncer.wait[0], F.bouncer.wait[1]);
    this.stats.fights++;
    t.scenes.cancelAll();
    t.player.interrupt();
    t.log(TAVERN.log.fight);
    t.sound('crash', by, 0.8);
    const bm = t.barman;
    if (bm) t.say(bm.c, TAVERN.lines.barmanFight);
  }

  update(dt: number): void {
    this.fly();
    this.bounce(dt);
    if (!this.active) return;
    const { t } = this;
    const F = TAVERN.fight;
    const now = this.now;
    const list = this.fighters();
    this.stats.biggest = Math.max(this.stats.biggest, list.length);
    if (list.length) this.heat = Math.max(this.heat, now - F.cool / 2);
    for (const c of list) this.debris(c, dt);
    if ((this.tick -= dt) <= 0) {
      this.tick = F.tick;
      this.spread(list);
    }
    if (list.length && (this.bottleIn -= dt) <= 0) {
      this.bottleIn = F.bottle.every;
      if (t.rng.chance(F.bottle.chance)) this.bottle(list);
    }
    if (now > this.until && list.length) return this.stop();
    if (!list.length && now - this.heat > 3) this.over();
  }

  /** Зал решает: влезть, орать или смыться. */
  private spread(list: Character[]): void {
    const { t } = this;
    const { rng, ctx } = t;
    const F = TAVERN.fight;
    if (!list.length) return;
    let n = list.length;
    for (const g of rng.shuffle([...t.guests.values()])) {
      const c = g.c;
      if (!g.came || g.phase === 'leave' || !c.fit || ctx.brawls.fighting(c) || !t.inside(c) || !(c.brain instanceof CitizenBrain) || c.brain.fsm.current !== 'bar') continue;
      if (g.staff) continue;
      const foe = this.foeFor(c, list);
      const near = list.reduce((a, b) => (dist(b, c) < dist(a, c) ? b : a));
      if (dist(near, c) < F.reach && foe && n < F.most && c.health > c.maxHealth * 0.35) {
        const p = F.join[g.cls] * (1 + c.drunk * F.drunk) * (foe.ally ? F.ally : 1);
        if (rng.chance(p) && ctx.brawls.start(c, foe.c, true, true)) {
          this.stats.joined++;
          n++;
          if (rng.chance(0.6)) t.say(c, TAVERN.lines.fightJoin, {}, 2);
          continue;
        }
      }
      if (rng.chance(F.leave[g.cls])) {
        if (rng.chance(0.6)) t.say(c, TAVERN.lines.fightLeave, {}, 2);
        t.leave(g, true);
      } else if (rng.chance(F.shout * 0.4) && !(c.speech && c.speech.until > this.now)) {
        // Вскочил со стула — смотреть и орать.
        g.task.look = near;
        g.task.pose = '';
        t.say(c, TAVERN.lines.fightCheer, {}, 2);
        t.sound('cheer', c, 0.4);
      }
    }
  }

  /** На кого лезть: обидчик своего (банда, друг) — иначе ближайший дерущийся. */
  private foeFor(c: Character, list: Character[]): { c: Character; ally: boolean } | null {
    const { brawls, relations } = this.t.ctx;
    let best: { c: Character; ally: boolean } | null = null;
    let bestD = Infinity;
    for (const o of list) {
      if (o === c || (c.gang >= 0 && o.gang === c.gang) || !brawls.canBrawl(o)) continue;
      const v = brawls.opponentOf(o);
      const ally = !!v && ((c.gang >= 0 && v.gang === c.gang) || (relations?.enabled ? relations.circle(c, 'friends').includes(v) : false));
      const d = dist(o, c) - (ally ? 400 : 0);
      if (d < bestD) {
        bestD = d;
        best = { c: o, ally };
      }
    }
    return best;
  }

  /** Рядом с дракой стулья падают, кружки бьются. */
  private debris(c: Character, dt: number): void {
    const { t } = this;
    const F = TAVERN.fight;
    if (c.moveSpeed < 25 && !c.melee.attack) return;
    for (const s of t.seats) {
      if (s.fallen || s.kind === 'stool' || s.kind === 'pool' || dist(s, c) > F.debris || !t.rng.chance(0.9 * dt)) continue;
      s.fallen = Infinity;
      s.ang = t.rng.range(0, Math.PI * 2);
      this.stats.chairs++;
      t.sound('crash', s, 0.6);
      if (t.rng.chance(0.5)) this.smash(s.look.x + t.rng.range(-8, 8), s.look.y + t.rng.range(-4, 10));
    }
  }

  private smash(x: number, y: number): void {
    const { t } = this;
    t.mark('shard', x, y, TAVERN_LOOK.shardTime);
    if (t.rng.chance(0.6)) t.mark('spill', x + 3, y + 3, TAVERN_LOOK.spillTime);
    t.sound('glass', { x, y }, 0.8);
  }

  // ───────────────────────────── бутылки ─────────────────────────────

  private bottle(list: Character[]): void {
    const { t } = this;
    const { rng } = t;
    const B = TAVERN.fight.bottle;
    const now = this.now;
    const hands = [...t.guests.values()].filter((g) => !g.staff && g.came && g.c.fit && !g.nap && t.inside(g.c) && g.cls !== 'rich' && g.c.melee.ko <= t.ctx.combat.now);
    for (const g of rng.shuffle(hands)) {
      const marks = list.filter((o) => o !== g.c && dist(o, g.c) > B.min && dist(o, g.c) < B.max && !(g.c.gang >= 0 && o.gang === g.c.gang));
      if (!marks.length) continue;
      const at = rng.pick(marks);
      const miss = rng.chance(0.45);
      const x1 = at.x + (miss ? rng.range(-26, 26) : 0);
      const y1 = at.y + (miss ? rng.range(-20, 20) : 0) - 4;
      const d = Math.hypot(x1 - g.c.x, y1 - g.c.y);
      t.throws.push({ x0: g.c.x, y0: g.c.y - 6, x1, y1, t0: now, t1: now + d / B.speed, by: g.c, at: miss ? null : at, mug: g.sips > 0 });
      g.c.throwAt = t.ctx.combat.now;
      g.c.throwAng = Math.atan2(y1 - g.c.y, x1 - g.c.x);
      g.c.facing = g.c.throwAng;
      g.sips = 0;
      g.c.mug = '';
      this.stats.bottles++;
      return;
    }
  }

  /** Долетела: осколки, а попала — больно и в голове звенит. */
  private fly(): void {
    const { t } = this;
    const B = TAVERN.fight.bottle;
    for (let i = t.throws.length - 1; i >= 0; i--) {
      const b = t.throws[i];
      if (this.now < b.t1) continue;
      t.throws.splice(i, 1);
      this.smash(b.x1, b.y1 + 6);
      const c = b.at;
      if (!c || !c.fit || Math.hypot(c.x - b.x1, c.y - b.y1) > 20) continue;
      this.stats.hits++;
      const { combat } = t.ctx;
      const ang = Math.atan2(b.y1 - b.y0, b.x1 - b.x0);
      c.hurtAng = ang;
      c.hurtPower = B.damage;
      c.lastHurt = combat.now;
      c.lastZone = 'head';
      // Бутылкой не убить — как и кулаком.
      c.health = Math.max(Math.min(c.health, 16), c.health - B.damage);
      c.melee.stagger = Math.max(c.melee.stagger, combat.now + B.stun);
      c.melee.struckAt = combat.now;
      c.melee.struckAng = ang;
      c.melee.struckPow = 0.6;
      // Обиделся на бросавшего.
      if (t.ctx.brawls.canBrawl(c) && t.ctx.brawls.canBrawl(b.by) && t.rng.chance(0.35)) t.ctx.brawls.start(b.by, c, true, true);
    }
  }

  // ───────────────────────────── конец ─────────────────────────────

  /** Бармен лупит битой по стойке: все замерли и расходятся. */
  stop(): void {
    const { t } = this;
    const bm = t.barman;
    if (bm) {
      t.say(bm.c, TAVERN.lines.barmanStop, {}, 3.5);
      bm.c.strikeAt = t.ctx.combat.now;
      bm.c.strikeAng = bm.c.facing;
      bm.c.strikeKind = 'club';
    }
    t.sound('bang', bm?.c ?? t.middle, 1.2);
    t.log(TAVERN.log.stop);
    t.ctx.brawls.part((b) => t.inside(b.a, 20) || t.inside(b.b, 20));
    this.stats.stopped++;
    this.over();
  }

  private over(): void {
    const { t } = this;
    const F = TAVERN.fight;
    this.active = false;
    this.lastEnd = this.now;
    // Бармен с официантом поднимают стулья; гости — по местам.
    for (const s of t.seats) if (s.fallen === Infinity) s.fallen = this.now + t.rng.range(F.tidy[0], F.tidy[1]);
    for (const g of t.guests.values()) if (g.phase === 'stay' && !g.staff && g.c.fit) t.home(g);
    // Зачинщик ещё тут — на выход.
    const g = this.by ? t.guests.get(this.by) : null;
    if (g && !g.staff && g.phase === 'stay' && !this.evicting) this.evict(g);
    this.by = null;
  }

  /** Кулаки чешутся: сколько не дрались, настолько охотнее (множитель шанса драки); только что дрались — 0. */
  get itch(): number {
    const S = TAVERN.scenes;
    const quiet = this.now - Math.max(this.lastEnd, this.opened);
    return quiet < TAVERN.fight.again ? 0 : Math.min(S.itchMax, 1 + quiet / S.itch);
  }

  // ───────────────────────────── вышибала ─────────────────────────────

  /** Вывести гостя: вышибала идёт за ним, берёт за шиворот и выкидывает за дверь. */
  evict(g: Guest): void {
    const b = this.t.staffer('bouncer');
    if (!b || !b.c.fit || this.evicting || g.staff) return;
    this.evicting = { who: g.c, step: 'go', since: this.now, at: this.now };
    b.busy = true;
  }

  private bounce(dt: number): void {
    const { t } = this;
    const b = t.staffer('bouncer');
    const now = this.now;
    if (this.active && !this.evicting && b && b.c.fit && now > this.bouncerAt && !t.ctx.brawls.fighting(b.c)) {
      // Зачинщика, а уже не дерётся — самого буйного из гостей.
      const list = this.fighters().filter((c) => t.guests.has(c) && !t.guests.get(c)!.staff);
      const who = this.by && list.includes(this.by) ? this.by : list.length ? t.rng.pick(list) : null;
      if (who) this.evict(t.guests.get(who)!);
      else if (this.by?.isPlayer && t.inside(this.by) && this.by.fit) {
        // Начал игрок — вышибала разбирается с ним сам.
        t.say(b.c, TAVERN.lines.bouncerGrab);
        t.ctx.brawls.start(b.c, this.by, true, true);
      }
      this.bouncerAt = now + 5;
    }
    const e = this.evicting;
    if (!e) return;
    const g = t.guests.get(e.who);
    const c = e.who;
    const B = TAVERN.fight.bouncer;
    if (!b || !b.c.fit || t.ctx.brawls.fighting(b.c) || !g || !c.alive || !t.inside(c, 40) || now - e.since > 30 || !(c.brain instanceof CitizenBrain)) {
      this.evicting = null;
      if (b) t.home(b);
      return;
    }
    if (e.step === 'go') {
      if (dist(b.c, c) > 30) {
        if (b.there || now - b.task.at > 0.5) t.send(b, { x: c.x, y: c.y }, c, '', true);
        return;
      }
      e.step = 'grab';
      e.at = now;
      t.say(b.c, TAVERN.lines.bouncerGrab);
      t.ctx.brawls.part((x) => x.a === c || x.b === c);
      t.release(g);
      g.phase = 'stay';
      g.busy = true;
      g.nap = 0;
      c.nap = false;
      if (c.brain.fsm.current !== 'bar') c.brain.fsm.change('bar');
      t.send(g, c, b.c);
      t.send(b, b.c, c);
      return;
    }
    const door = t.spots.door!;
    if (e.step === 'grab') {
      if (now - e.at < B.grab) return;
      e.step = 'walk';
      e.at = now;
      t.say(c, TAVERN.lines.thrown);
      t.send(g, door, t.spots.outside!);
      t.send(b, door, c);
      return;
    }
    // Ведёт за шиворот к двери; у двери — пинок наружу.
    if (dist(c, door) > 20 && now - e.at < 14) {
      const d = dist(b.c, c);
      if (d > 20) {
        b.c.x += ((c.x - b.c.x) / d) * Math.min(d - 18, 90 * dt);
        b.c.y += ((c.y - b.c.y) / d) * Math.min(d - 18, 90 * dt);
      }
      return;
    }
    this.evicting = null;
    this.hurl(c);
    t.leave(g);
    t.home(b);
  }

  /** Вылетел за дверь кубарем: толчок наружу и отлёжка на мостовой. */
  hurl(c: Character): void {
    const { t } = this;
    const { combat } = t.ctx;
    const B = TAVERN.fight.bouncer;
    const door = t.spots.door!;
    const out = t.spots.outside!;
    const ang = Math.atan2(out.y - door.y, out.x - door.x);
    c.x = door.x + Math.cos(ang) * 20;
    c.y = door.y + Math.sin(ang) * 20;
    c.vx = Math.cos(ang) * B.throw;
    c.vy = Math.sin(ang) * B.throw;
    c.melee.impulse = combat.now + 0.5;
    c.fallAng = ang;
    c.fall = newFall(c, combat.now, ang, RAGDOLL.push.ko * 1.6, 'torso', false);
    c.melee.ko = combat.now + B.ko;
    c.stunUntil = Math.max(c.stunUntil, c.melee.ko);
    c.seated = '';
    this.stats.thrown++;
    t.sound('crash', door, 0.8);
  }
}
