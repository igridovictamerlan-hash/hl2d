/** Описание системы — docs/tavern.md («Наёмники»). */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import { HirelingBrain } from '../ai/brains/HirelingBrain';
import { CitizenBrain } from '../ai/brains/CitizenBrain';
import { HANDS, type HandKind } from '../config/tavernJobs';
import { WEAPONS } from '../config/items';
import { FACTIONS } from '../config/factions';
import { inCustody } from './CombatSystem';
import type { Guest } from './Tavern';
import { gendered } from './phrases';

/** Нанятый боец: договор с нанимателем. */
export interface Hand {
  c: Character;
  lead: Character;
  kind: HandKind;
  price: number;
  /** До какого времени служит (время закона). */
  until: number;
  brain: HirelingBrain;
  order: 'follow' | 'wait';
  /** Где ждать. */
  post: Vec2 | null;
  /** Место в колонне, с 1. */
  slot: number;
  /** Дружок по делу (налёт): служит бесплатно, пока дело не кончено. */
  job: boolean;
  /** Свой человек бригадира или авторитета (systems/GangJobs): без платы и срока, отпускает игрок. */
  own?: boolean;
  warned: boolean;
  /** Сколько с отстал; сколько с мозг не наш (больница, конвой); сколько раз его ударил сам наниматель. */
  lost: number;
  away: number;
  hits: number;
}

/** Гость бара, готовый наняться. */
export interface HandOffer {
  c: Character;
  kind: HandKind;
  price: number;
  /** Что при нём: «кулаки» или название ствола. */
  arm: string;
}

interface Foe {
  until: number;
  /** Бил оружием — на него со стволом, даже если сейчас руки пусты. */
  shot: boolean;
}

export type HandOrder = 'follow' | 'wait' | 'dismiss' | 'extend';

const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Огнестрел в руках. */
export function gunOut(c: Character): boolean {
  return !!c.weapon && WEAPONS[c.weapon].mode !== 'melee';
}

/**
 * Наёмники из бара «Перекат»: гость-боец продаёт себя на время (HANDS.time) — кулачник или со своим стволом. Договор, приказы и кто
 * теперь враг (кто бьёт нанимателя и кого бьёт он) — здесь; ходьба и бой — HirelingBrain. Враги со стволом и стража — враги и для
 * CombatSystem (крючок vendettaHostile), остальные — на кулаках (Brawls). Свою банду не бьёт, трус со стражей не связывается.
 */
export class HiredHands {
  readonly hands: Hand[] = [];
  readonly offers = new Map<Character, HandOffer>();
  readonly foes = new Map<Character, Foe>();
  /** Кого ещё защищают (клиент дела «Проводить домой»). */
  ward: Character | null = null;
  readonly stats = { hired: 0, fights: 0, quit: 0, done: 0, died: 0 };
  private readonly team = new Set<Character>();
  private hailAt = 0;

  constructor(private readonly ctx: AiContext) {
    const { combat } = ctx;
    const hostile = combat.vendettaHostile;
    combat.vendettaHostile = (a, b) => (hostile?.(a, b) ?? false) || (this.foes.size > 0 && this.hostile(a, b));
    const punch = combat.onPunch;
    combat.onPunch = (t, a) => {
      punch(t, a);
      if (this.hands.length) this.struck(t, a, false);
    };
    const damage = combat.onDamage;
    combat.onDamage = (t, a, killed) => {
      damage(t, a, killed);
      if (this.hands.length && a?.weapon) this.struck(t, a, true);
    };
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  // ───────────────────────────── наём ─────────────────────────────

  /** Предложение гостя: что умеет и почём; null — не боец. */
  offerOf(g: Guest): HandOffer | null {
    const c = g.c;
    if (g.staff || (g.cls !== 'bandit' && g.cls !== 'worker' && g.cls !== 'thief') || c.health < c.maxHealth * HANDS.fresh) return null;
    const gun = this.ctx.combat.weaponsOf(c).find((id) => WEAPONS[id].mode !== 'melee' && this.ctx.combat.hasAmmo(c, id));
    const P = HANDS.price;
    const base = gun ? (P[WEAPONS[gun].class] ?? P.other) : P.fists;
    // Своя цена у каждого, но не меняется от взгляда к взгляду.
    const k = 1 + P.spread * Math.sin(c.pid * 12.9898);
    return { c, kind: gun ? 'gun' : 'fists', price: Math.round(base * k), arm: gun ? WEAPONS[gun].name : 'кулаки' };
  }

  /** Пойдёт ли против стражи. */
  braveOf(c: Character): boolean {
    return c.gang >= 0 || (this.ctx.relations?.enabled ? this.ctx.relations.persona(c).brave > HANDS.brave : false);
  }

  /** Нанять: строка — почему нет, null — по рукам. */
  hire(p: Character, o: HandOffer): string | null {
    const { ctx } = this;
    const L = HANDS.log;
    if (this.hands.filter((h) => !h.job && !h.own).length >= HANDS.most) return L.full.replace('{n}', String(HANDS.most));
    if (p.money < o.price) return L.poor;
    if (!this.enlist(p, o.c, o.kind, o.price, HANDS.time, false)) return 'Этот человек уже занят.';
    ctx.ledger.pay(p, o.c, o.price, 'hire');
    this.stats.hired++;
    ctx.tavern.say(o.c, HANDS.lines.hire);
    this.log(L.hired.replace('{name}', o.c.name).replace('{n}', String(o.price)), o.c);
    return null;
  }

  /** Взять под начало p (job — дружок по делу, без платы). */
  enlist(p: Character, c: Character, kind: HandKind, price: number, time: number, job: boolean): Hand | null {
    const { ctx } = this;
    if (!c.fit || c.isPlayer || this.team.has(c) || c.brain?.contract) return null;
    const g = ctx.tavern.guestOf(c);
    if (g) ctx.tavern.drop(g);
    this.offers.delete(c);
    if (c.brain instanceof CitizenBrain) {
      ctx.economy.leaveQueue(c);
      c.brain.leaveCrew();
      c.brain.dropCrew();
    }
    const hand: Hand = {
      c, lead: p, kind, price, until: this.now + time, brain: null as unknown as HirelingBrain, order: 'follow', post: null, slot: this.hands.length + 1, job, warned: false,
      lost: 0, away: 0, hits: 0,
    };
    hand.brain = new HirelingBrain(c, ctx, hand, c.brain);
    c.brain = hand.brain;
    c.seated = '';
    c.barPose = '';
    this.hands.push(hand);
    this.team.add(c);
    return hand;
  }

  /** Приказ игрока; строка — что вышло. */
  order(p: Character, what: HandOrder, hand: Hand | null = null): string | null {
    const { tavern, ledger } = this.ctx;
    const list = hand ? [hand] : [...this.hands];
    if (!list.length) return HANDS.log.none;
    for (const h of list) {
      if (what === 'dismiss') {
        if (!h.job) this.release(h, HANDS.lines.bye);
        continue;
      }
      if (what === 'extend') {
        if (h.job || h.own) continue;
        const n = this.extendPrice(h);
        if (p.money < n) return HANDS.log.poor;
        ledger.pay(p, h.c, n, 'hire');
        h.until += HANDS.time;
        h.warned = false;
        tavern.say(h.c, HANDS.lines.extend);
        continue;
      }
      h.order = what;
      h.post = what === 'wait' ? { x: h.c.x, y: h.c.y } : null;
    }
    const first = list[0];
    if (what === 'follow' || what === 'wait') tavern.say(first.c, HANDS.lines[what], {}, 1.8);
    return null;
  }

  extendPrice(h: Hand): number {
    return Math.max(1, Math.round(h.price * HANDS.extend));
  }

  /** Договор кончен: сказать и уйти своей дорогой. */
  release(h: Hand, line: readonly string[] | null = null): void {
    const i = this.hands.indexOf(h);
    if (i < 0) return;
    this.hands.splice(i, 1);
    this.team.delete(h.c);
    this.hands.forEach((o, k) => (o.slot = k + 1));
    h.brain.finish(h.c, this.ctx);
    if (line?.length) this.ctx.tavern.say(h.c, line);
    if (!this.hands.length) this.foes.clear();
  }

  /** Бросил посреди договора. */
  private quit(h: Hand, line: readonly string[], why: string): void {
    this.stats.quit++;
    this.log(HANDS.log.quit.replace('{name}', h.c.name).replace('{why}', why), h.c);
    this.release(h, line);
  }

  private log(text: string, who: Character): void {
    this.ctx.bus.emit('log', { text: gendered(text, who, null), kind: 'world' });
  }

  // ───────────────────────────── враги ─────────────────────────────

  of(c: Character): Hand | null {
    return this.team.has(c) ? this.hands.find((h) => h.c === c) ?? null : null;
  }

  /** Наш: наниматель, наёмник или тот, кого бережём. */
  ours(c: Character): boolean {
    return c === this.ward || this.team.has(c) || (this.hands.length > 0 && c === this.hands[0].lead);
  }

  /** Враг всерьёз: со стволом, стража или уже бил оружием. */
  lethal(c: Character): boolean {
    return gunOut(c) || FACTIONS[c.faction].authority || (this.foes.get(c)?.shot ?? false);
  }

  private hostile(a: Character, b: Character): boolean {
    const o = this.team.has(a) ? b : this.team.has(b) ? a : null;
    return !!o && this.foes.has(o) && this.lethal(o);
  }

  /** Удар или выстрел a по t: кто-то из наших — второй становится врагом. */
  private struck(t: Character, a: Character, armed: boolean): void {
    if (a === t) return;
    const mine = this.ours(a);
    const our = this.ours(t);
    if (mine && our) {
      // Наниматель задел своего: раз — бывает, снова и снова — сам теперь враг.
      const h = this.of(t);
      if (!h || a !== h.lead) return;
      this.ctx.brawls.part((b) => (b.a === t && b.b === a) || (b.a === a && b.b === t));
      if (++h.hits < 3 && !armed) return;
      this.quit(h, HANDS.lines.own, 'вы распускали руки');
      return;
    }
    if (our) this.foe(a, armed, false);
    else if (mine) this.foe(t, false, true);
  }

  /** c — враг договора. ours — начали мы. */
  foe(c: Character, shot: boolean, ours: boolean): void {
    if (!c.alive || c.downed || inCustody(c)) return;
    const f = this.foes.get(c);
    if (f) {
      f.until = this.now + HANDS.foe;
      f.shot ||= shot;
      return;
    }
    const cop = FACTIONS[c.faction].authority;
    for (const h of [...this.hands]) {
      if (cop && !this.braveOf(h.c)) this.quit(h, HANDS.lines.cops, 'со стражей не связывается');
      else if (ours && c.gang >= 0 && c.gang === h.c.gang) this.quit(h, HANDS.lines.own, 'это его банда');
    }
    if (!this.hands.length) return;
    this.foes.set(c, { until: this.now + HANDS.foe, shot });
    this.stats.fights++;
    const near = this.hands.reduce((a, b) => (dist(b.c, c) < dist(a.c, c) ? b : a));
    this.ctx.tavern.say(near.c, this.lethal(c) ? HANDS.lines.gun : HANDS.lines.fight, {}, 1.8);
  }

  /** Кого бить этому наёмнику: ближайший враг договора неподалёку от нанимателя. */
  target(h: Hand): Character | null {
    if (!this.foes.size) return null;
    let best: Character | null = null;
    let bestD = Infinity;
    const level = this.ctx.map.levelAt(h.c.x, h.c.y);
    for (const c of this.foes.keys()) {
      if (c.gang >= 0 && c.gang === h.c.gang) continue;
      const d = dist(c, h.c);
      if (d >= bestD || Math.min(dist(c, h.lead), d * 2) > HANDS.chase || this.ctx.map.levelAt(c.x, c.y) !== level) continue;
      bestD = d;
      best = c;
    }
    return best;
  }

  private tickFoes(): void {
    const { combat, brawls } = this.ctx;
    const now = this.now;
    const lead = this.hands[0]?.lead;
    // Наниматель сцепился с кем-то — это и их драка.
    const o = lead ? brawls.opponentOf(lead) : null;
    if (o && !this.ours(o)) this.foe(o, false, false);
    for (const [c, f] of this.foes) {
      const b = brawls.opponentOf(c);
      if (b && this.ours(b)) f.until = Math.max(f.until, now + 2);
      if (gunOut(c) && this.hands.some((h) => h.brain.gunner.target === c)) f.until = Math.max(f.until, now + 4);
      if (!c.alive || c.downed || combat.knockedOut(c) || inCustody(c) || now > f.until) this.foes.delete(c);
    }
  }

  // ───────────────────────────── тик ─────────────────────────────

  update(dt: number): void {
    this.scan();
    if (!this.hands.length) return;
    this.tickFoes();
    const now = this.now;
    const L = HANDS.log;
    const p = this.ctx.player;
    for (const h of [...this.hands]) {
      const { c, lead } = h;
      if (!c.alive) {
        this.stats.died++;
        this.log(L.died.replace('{name}', c.name), c);
        this.release(h);
        continue;
      }
      if (lead !== p || !lead.alive) {
        this.release(h, HANDS.lines.dead);
        continue;
      }
      if (inCustody(c)) {
        this.quit(h, [], '{угодил|угодила} под стражу');
        continue;
      }
      if (inCustody(lead)) {
        this.release(h, HANDS.lines.bye);
        continue;
      }
      // Мозг подменили (больница, подполье): вернётся нескоро — договор кончен.
      h.away = c.brain === h.brain || c.downed ? 0 : h.away + dt;
      if (h.away > 8) {
        this.release(h);
        continue;
      }
      c.hunger = Math.max(c.hunger, HANDS.fed);
      // Отбился от стражи — остыл (в розыске остаётся).
      if (c.hostile && !this.foes.size && this.ctx.combat.now - Math.max(c.lastHurt, c.engagedUntil) > HANDS.cool) c.hostile = false;
      const away = h.order === 'follow' && !c.downed && this.ctx.map.levelAt(c.x, c.y) === this.ctx.map.levelAt(lead.x, lead.y) && dist(c, lead) > HANDS.lost;
      h.lost = away ? h.lost + dt : 0;
      if (h.lost > HANDS.lostTime) {
        this.quit(h, [], '{потерял|потеряла} вас из виду');
        continue;
      }
      if (h.job || h.own) continue;
      const left = h.until - now;
      if (left < HANDS.warn && !h.warned) {
        h.warned = true;
        this.ctx.tavern.say(c, HANDS.lines.warn, {}, 4);
      }
      if (left <= 0 && !this.foes.size) {
        this.stats.done++;
        this.log(L.left.replace('{name}', c.name), c);
        this.release(h, HANDS.lines.bye);
      }
    }
  }

  /** Кто в зале готов наняться: до HANDS.offers человек, не занятых делом. */
  private scan(): void {
    const { tavern, jobs, player } = this.ctx;
    if (!tavern.present || !tavern.enabled) return;
    const ok = (g: Guest | null) => !!g && g.phase === 'stay' && g.came && !g.busy && g.c.fit && !jobs.offers.has(g.c) && jobs.buyer !== g.c && !jobs.involved(g.c);
    for (const c of [...this.offers.keys()]) if (!c.fit || c.health < c.maxHealth * HANDS.hurt || tavern.guestOf(c)?.phase !== 'stay' || jobs.offers.has(c) || jobs.buyer === c || jobs.involved(c)) this.offers.delete(c);
    // Ищут нанимателя, только когда игрок недалеко: без него бар живёт, как жил.
    if (!jobs.near) return;
    if (this.offers.size < HANDS.offers) {
      for (const g of tavern.guests.values()) {
        if (this.offers.size >= HANDS.offers) break;
        if (this.offers.has(g.c) || !ok(g) || !g.there) continue;
        const o = this.offerOf(g);
        // Не больше двух одинаковых: и кулаки, и стволы — на выбор.
        if (o && [...this.offers.values()].filter((x) => x.kind === o.kind).length < 2) this.offers.set(g.c, o);
      }
    }
    if (!player || this.now < this.hailAt || !tavern.inside(player) || tavern.quiet || tavern.fight.active) return;
    this.hailAt = this.now + tavern.rng.range(14, 30);
    const o = [...this.offers.keys()].find((c) => dist(c, player) < 170 && !(c.speech && c.speech.until > this.now));
    if (o && !this.hands.length) tavern.say(o, HANDS.lines.hail);
  }

  /** Строка HUD. */
  hint(): string {
    if (!this.hands.length) return '';
    const s = this.hands.map((h) => {
      const left = Math.max(0, Math.ceil(h.until - this.now));
      const t = h.job || h.own ? 'с вами' : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
      return `${h.c.name} (${h.c.downed ? 'тяжёлое ранение' : h.order === 'wait' ? `ждёт, ${t}` : t})`;
    });
    return `${this.hands.every((h) => h.job || h.own) ? 'С вами' : 'Наёмники'}: ${s.join(', ')} · U — приказы`;
  }
}
