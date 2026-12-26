/** Описание системы — docs/tavern.md («Дела»). */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import { Rng } from '../core/rng';
import { CitizenBrain } from '../ai/brains/CitizenBrain';
import { JobBrain, type JobRole } from '../ai/brains/JobBrain';
import { randomAnchorAround } from '../ai/destinations';
import { BAR_JOBS, BUYER_SKIP, type JobKind } from '../config/tavernJobs';
import { CHARACTER } from '../config/entities';
import { ECONOMY } from '../config/economy';
import { FACTIONS } from '../config/factions';
import { ITEMS, type ItemId } from '../config/items';
import { apparentFaction } from '../entities/cover';
import { lineOfSight } from '../world/visibility';
import { inCustody } from './CombatSystem';
import { handGoods } from './Fence';
import { gunOut, type HandOffer } from './HiredHands';
import { goodsOf, type StreetShop } from './StreetShops';
import { female, gendered } from './phrases';
import type { Guest } from './Tavern';
import type { UseHint } from '../core/useHint';
import { USE_TEXT } from '../config/hints';

/** Предложение дела: кто, что, с кем или где и почём. */
export interface JobOffer {
  kind: JobKind;
  by: Character;
  /** Должник, обидчик. */
  target: Character | null;
  shop: StreetShop | null;
  /** Плата игроку; у долга pay — его доля, sum — весь долг. */
  pay: number;
  sum: number;
  /** До какого времени заказчик ждёт согласия. */
  until: number;
  text: string;
}

/** Грабитель из засады. */
interface Thug {
  c: Character;
  brain: JobBrain;
  /** Отбит: в нокауте, ранен или сбежал; gone — уже бежит прочь. */
  beaten: boolean;
  gone: boolean;
  /** Испугается ли ствола (решает раз). */
  scare: boolean | null;
  /** Сколько с шарит по карманам клиента. */
  grab: number;
}

export type JobPhase = 'walk' | 'demand' | 'fight' | 'go' | 'beg' | 'chase' | 'back' | 'rob' | 'flee' | 'split';

/** Взятое дело. */
export interface ActiveJob extends JobOffer {
  phase: JobPhase;
  /** Когда началась эта часть дела; до какого времени всё дело. */
  since: number;
  ends: number;
  /** Мозг клиента или цели на время дела (цель сидит в зале — null). */
  brain: JobBrain | null;
  /** Проводы: куда, весь путь px, доля пути до засады, посланы ли грабители, надбавка, сколько с охраны не видно. */
  home: Vec2 | null;
  length: number;
  ambushAt: number;
  thugs: Thug[];
  planned: boolean;
  bonus: number;
  alone: number;
  lineAt: number;
  /** Налёт: дружки, добыча (деньги, штук товара), до следующей порции, сколько с спокойно. */
  mates: Character[];
  loot: number;
  goods: number;
  grabIn: number;
  calm: number;
  /** Долг: собрано; −1 — обидчика убили. */
  got: number;
}

export type JobPanelKind = 'job' | 'hire' | 'hands' | 'buyer' | 'debtor' | 'split';
/** Что открыть или сказать по E. */
export interface JobUse {
  panel?: JobPanelKind;
  text?: string;
}

/** Метка дела на карте и стрелка у края экрана. */
export interface JobMark extends Vec2 {
  label: string;
}

const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
const around: Character[] = [];
const clock = (s: number): string => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** Подставить {name}, {n}… в строку. */
function fill(s: string, vars: Record<string, string | number>): string {
  for (const k of Object.keys(vars)) s = s.replace(`{${k}}`, String(vars[k]));
  return s;
}

/**
 * Дела из бара «Перекат»: гости ищут людей — богач просит проводить домой, бандит зовёт на лавку, кому-то должны, кого-то надо
 * проучить; в углу сидит скупщик краденого. Игрок берёт одно дело за раз. Участники дела — настоящие жители города на временном
 * мозге (JobBrain, дружки — HirelingBrain), деньги — их собственные. Ищут людей, только когда игрок рядом с баром: без него город не меняется.
 */
export class TavernJobs {
  readonly offers = new Map<Character, JobOffer>();
  active: ActiveJob | null = null;
  /** Скупщик в углу зала. */
  buyer: Character | null = null;
  /** С кем сейчас разговор (панель). */
  talkTo: Character | null = null;
  readonly stats = { offered: 0, taken: 0, done: 0, failed: 0, ambushes: 0, sold: 0, byKind: { guard: 0, debt: 0, beat: 0, heist: 0 } as Record<JobKind, number> };
  /** Своя случайность: город и зал без дел живут, как жили. */
  readonly rng: Rng;
  private scanIn = 1;
  private hailAt = 0;
  private readonly rested = new WeakMap<Character, number>();
  /** Кто последним бил цель дела. */
  private hitBy: { by: Character; at: number } | null = null;

  constructor(private readonly ctx: AiContext) {
    const { combat, map } = ctx;
    this.rng = new Rng((map.seed ^ 0x10b5) >>> 0);
    const note = (t: Character, a: Character | null) => {
      if (a && this.active?.target === t) this.hitBy = { by: a, at: this.now };
    };
    const punch = combat.onPunch;
    combat.onPunch = (t, a) => {
      punch(t, a);
      note(t, a);
    };
    const damage = combat.onDamage;
    combat.onDamage = (t, a, killed) => {
      damage(t, a, killed);
      note(t, a);
    };
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  /** Время договоров и дел (панель). */
  get clock(): number {
    return this.ctx.law.now;
  }

  private get t(): AiContext['tavern'] {
    return this.ctx.tavern;
  }

  private log(text: string, vars: Record<string, string | number> = {}, who: Character | null = null): void {
    this.ctx.bus.emit('log', { text: gendered(fill(text, vars), who, null), kind: 'world' });
  }

  /** Занят ли человек делом (заказчик, цель, грабитель, дружок). */
  involved(c: Character): boolean {
    const a = this.active;
    return !!a && (a.by === c || a.target === c || a.mates.includes(c) || a.thugs.some((q) => q.c === c && !q.gone));
  }

  // ───────────────────────────── предложения ─────────────────────────────

  /** Гость сидит и может разговаривать. */
  private waiting(g: Guest | null): g is Guest {
    return !!g && !g.staff && g.phase === 'stay' && g.came && !g.busy && !g.nap && g.c.fit && !this.ctx.brawls.fighting(g.c);
  }

  /** Игрок недалеко от бара: только тогда гости ищут людей. */
  get near(): boolean {
    const p = this.ctx.player;
    return !!p?.alive && dist(p, this.t.middle) < BAR_JOBS.around;
  }

  /** Может ли сейчас говорить о деле или найме. */
  ready(c: Character): boolean {
    return this.waiting(this.t.guestOf(c));
  }

  private scan(): void {
    const { t } = this;
    const { rng } = this;
    const now = this.now;
    // Отвлёкся (карты, тост, драка) — предложение в силе, просто сейчас не до разговоров (ready).
    for (const [c, o] of this.offers) if (!c.fit || !t.guestOf(c) || t.guestOf(c)!.phase !== 'stay' || now > o.until || !this.valid(o)) this.offers.delete(c);
    this.pickBuyer();
    if (!t.open || !this.near || this.offers.size >= BAR_JOBS.offers) return;
    const kinds = new Set([...this.offers.values()].map((o) => o.kind));
    for (const g of rng.shuffle([...t.guests.values()])) {
      const c = g.c;
      if (!this.waiting(g) || !g.there || this.offers.has(c) || c === this.buyer || this.involved(c) || this.ctx.hands.offers.has(c) || now < (this.rested.get(c) ?? -1)) continue;
      const list = (Object.entries(BAR_JOBS.kinds[g.cls]) as [JobKind, number][]).filter(([k]) => !kinds.has(k));
      if (!list.length) continue;
      let r = rng.range(0, list.reduce((n, [, w]) => n + w, 0));
      const kind = (list.find(([, w]) => (r -= w) <= 0) ?? list[0])[0];
      const o = this.make(kind, g);
      if (!o) {
        // Предложить нечего — этого гостя спросим позже.
        this.rested.set(c, now + BAR_JOBS.scan * 8);
        continue;
      }
      this.offers.set(c, o);
      g.until = Math.max(g.until, o.until + 20);
      this.stats.offered++;
      return;
    }
  }

  /** Предложение ещё в силе: должник и обидчик на месте, в лавке есть что брать, заказчику есть чем платить. */
  private valid(o: JobOffer): boolean {
    if (o.shop) return o.shop.till.money >= BAR_JOBS.heist.till * 0.5 && goodsOf(o.shop) > 0;
    if (o.kind !== 'debt' && o.by.money < o.pay) return false;
    return !o.target || this.free(o.target) || !!this.t.guestOf(o.target)?.there;
  }

  /** Житель, которого можно занять делом: в городе, ничем важным не занят. */
  private free(c: Character): boolean {
    return !this.involved(c) && this.t.eligible(c) && this.ctx.map.levelAt(c.x, c.y) === 'city';
  }

  /** Придумать дело вида kind для гостя g; null — не складывается. */
  make(kind: JobKind, g: Guest): JobOffer | null {
    const { ctx, t } = this;
    const { rng } = this;
    const c = g.c;
    const ask = BAR_JOBS.ask;
    const out = t.spots.outside!;
    const base = { kind, by: c, target: null, shop: null, sum: 0, until: this.now + rng.range(BAR_JOBS.wait[0], BAR_JOBS.wait[1]) };
    if (kind === 'guard') {
      const G = BAR_JOBS.guard;
      const home = ctx.housing?.of(c)?.at;
      if (!home) return null;
      const d = dist(home, out);
      const cap = Math.floor(c.money * G.share);
      if (d < G.dist || cap < G.min) return null;
      const pay = Math.max(G.min, Math.min(cap, Math.round(G.base + (G.per * d * 1.3) / 100)));
      return { ...base, pay, text: fill(ask.guard, { where: ctx.map.zoneAtWorld(home.x, home.y)?.name ?? 'город' }) };
    }
    if (kind === 'debt') {
      const D = BAR_JOBS.debt;
      const who = this.pickTarget(D.dist, (o) => o !== c && o.money * D.share >= D.min);
      if (!who) return null;
      const sum = Math.min(D.max, Math.max(D.min, Math.floor(who.money * D.share)));
      return { ...base, target: who, sum, pay: Math.max(1, Math.floor(sum * D.cut)), text: gendered(fill(ask.debt, { name: who.name, n: sum }), c, who) };
    }
    if (kind === 'beat') {
      const B = BAR_JOBS.beat;
      const pay = Math.min(Math.floor(c.money), rng.int(B.pay[0], B.pay[1]));
      if (pay < B.pay[0]) return null;
      const foe = (o: Guest) => o !== g && this.waiting(o) && o.there && !this.offers.has(o.c) && !(o.c.gang >= 0 && o.c.gang === c.gang) && o.c !== this.buyer && !female(o.c);
      const here = rng.chance(B.here) ? rng.shuffle([...t.guests.values()]).find(foe)?.c ?? null : null;
      const who = here ?? this.pickTarget(B.dist, (o) => o !== c && !female(o) && !(o.gang >= 0 && o.gang === c.gang));
      if (!who) return null;
      return { ...base, target: who, pay, text: fill(ask.beat, { name: who.name, why: rng.pick(ask.why), here: here ? ask.here : '' }) };
    }
    const H = BAR_JOBS.heist;
    const shops = (ctx.shops?.shops ?? []).filter((s) => {
      const d = dist(s.front, out);
      return s.vendorSpot && s.till.money >= H.till && goodsOf(s) > 0 && d > H.dist[0] && d < H.dist[1];
    });
    if (!shops.length) return null;
    const shop = rng.pick(shops);
    const cash = Math.round(shop.till.money);
    return { ...base, shop, pay: Math.max(1, Math.round(cash * H.purse * (1 - H.share))), text: fill(ask.heist, { name: shop.name, n: cash }) };
  }

  private pickTarget(range: readonly [number, number], ok: (c: Character) => boolean): Character | null {
    const out = this.t.spots.outside!;
    const list = this.ctx.entities.list.filter((o) => {
      if (o.isPlayer || o.faction !== 'citizen' || o.loyalty >= BAR_JOBS.loyal || !ok(o)) return false;
      const d = dist(o, out);
      return d > range[0] && d < range[1] && this.free(o);
    });
    return list.length ? this.rng.pick(list) : null;
  }

  /** Скупщик: вор, бандит или нищий без дела — сидит, пока бар открыт. Нет в городе барыги — и сбывать некому. */
  private pickBuyer(): void {
    const { t } = this;
    if (this.buyer && this.waiting(t.guestOf(this.buyer))) return;
    this.buyer = null;
    if (!this.ctx.fence?.present || !t.open || !this.near) return;
    const fits = (o: Guest) => this.waiting(o) && o.there && (o.cls === 'thief' || o.cls === 'bandit' || o.cls === 'poor') && !this.offers.has(o.c) && !this.ctx.hands.offers.has(o.c) && !this.involved(o.c);
    const g = [...t.guests.values()].find(fits);
    if (!g) return;
    this.buyer = g.c;
    g.until += BAR_JOBS.buyer.stay;
  }

  // ───────────────────────────── E ─────────────────────────────

  /** Расстояние до человека перед игроком (вплотную — с любой стороны); Infinity — не до него. */
  private facing(p: Character, c: Character, reach: number = BAR_JOBS.talk): number {
    const d = dist(c, p);
    if (d > reach || !c.fit) return Infinity;
    return d > 24 && Math.cos(Math.atan2(c.y - p.y, c.x - p.x) - p.facing) < 0.55 ? Infinity : d;
  }

  /** E игрока; null — к делам не относится. */
  use(p: Character): JobUse | null {
    const { t } = this;
    if (!t.present || !t.enabled || t.player.arm || (t.player.offer && dist(t.player.offer.by, p) < 110)) return null;
    const a = this.active;
    const u = a ? this.useActive(p, a) : null;
    if (u) return u;
    const b = this.offerNear(p);
    if (!b) return null;
    if (FACTIONS[apparentFaction(p)].authority) {
      t.say(b.c, BAR_JOBS.lines.cop);
      return {};
    }
    this.talkTo = b.c;
    if (b.panel === 'buyer') t.say(b.c, BAR_JOBS.lines.buyer);
    else if (b.panel === 'job') t.say(b.c, BAR_JOBS.lines.hail[this.offers.get(b.c)!.kind]);
    return { panel: b.panel };
  }

  /** Гость с делом, наёмник или скупщик перед игроком. */
  private offerNear(p: Character): { c: Character; panel: JobPanelKind; d: number } | null {
    const { t, ctx } = this;
    if (!t.inside(p, 14)) return null;
    const list: { c: Character; panel: JobPanelKind; d: number }[] = [];
    for (const c of this.offers.keys()) list.push({ c, panel: 'job', d: this.facing(p, c) });
    for (const c of ctx.hands.offers.keys()) list.push({ c, panel: 'hire', d: this.facing(p, c) });
    if (this.buyer) list.push({ c: this.buyer, panel: 'buyer', d: this.facing(p, this.buyer, BAR_JOBS.buyer.reach) });
    return list.filter((q) => q.d < Infinity && this.ready(q.c)).sort((x, y) => x.d - y.d)[0] ?? null;
  }

  /** Что сделал бы `use` (подсказка E), ничего не меняя. */
  peek(p: Character): UseHint | null {
    const { t } = this;
    if (!t.present || !t.enabled || t.player.arm || (t.player.offer && dist(t.player.offer.by, p) < 110)) return null;
    const T = USE_TEXT.job;
    const at = (text: string, c: Vec2): UseHint => ({ text, x: c.x, y: c.y });
    const a = this.active;
    if (a) {
      const { target } = a;
      if (a.kind === 'debt' && target && (a.phase === 'go' || a.phase === 'chase') && !this.ctx.brawls.fighting(target) && this.facing(p, target) < Infinity) return at(T.debt, target);
      if (a.phase === 'beg' && target && this.facing(p, target, 80) < Infinity) return at(T.beg, target);
      if (a.phase === 'back' && this.facing(p, a.by, 60) < Infinity) return at(a.kind === 'debt' ? T.backDebt : T.back, a.by);
      if (a.phase === 'split' && a.mates.some((c) => c.fit && dist(c, p) < 170)) return at(T.split, p);
      if (a.kind === 'heist' && a.phase === 'go' && this.atCounter(p, a.shop!)) return at(T.heist, a.shop!.look);
    }
    const b = this.offerNear(p);
    return b && at(b.panel === 'buyer' ? T.buyer : b.panel === 'hire' ? T.hire : T.offer, b.c);
  }

  jobOffer(): JobOffer | null {
    return this.talkTo ? this.offers.get(this.talkTo) ?? null : null;
  }

  handOffer(): HandOffer | null {
    return this.talkTo ? this.ctx.hands.offers.get(this.talkTo) ?? null : null;
  }

  private useActive(p: Character, a: ActiveJob): JobUse | null {
    const { target } = a;
    if (a.kind === 'debt' && target && (a.phase === 'go' || a.phase === 'chase') && !this.ctx.brawls.fighting(target) && this.facing(p, target) < Infinity) return this.demand(p, a);
    if (a.phase === 'beg' && target && this.facing(p, target, 80) < Infinity) return { panel: 'debtor' };
    if (a.phase === 'back' && this.facing(p, a.by, 60) < Infinity) return this.payday(p, a);
    if (a.phase === 'split' && a.mates.some((c) => c.fit && dist(c, p) < 170)) return { panel: 'split' };
    if (a.kind === 'heist' && a.phase === 'go' && this.atCounter(p, a.shop!)) return this.startRob(p, a);
    return null;
  }

  /** Что даст E прямо сейчас (строка HUD). */
  prompt(p: Character): string {
    const a = this.active;
    if (!a) return '';
    if (a.kind === 'heist' && a.phase === 'go' && this.atCounter(p, a.shop!)) return 'E — «Касса! Живо!»';
    if (a.kind === 'debt' && a.phase === 'go' && dist(a.target!, p) < BAR_JOBS.talk + 20) return 'E — потребовать долг';
    if (a.phase === 'back' && dist(a.by, p) < 80) return a.kind === 'debt' ? 'E — отдать долг заказчику' : 'E — получить плату';
    return a.phase === 'split' ? 'E — поделить добычу' : '';
  }

  // ───────────────────────────── согласие и отказ ─────────────────────────────

  refuse(): void {
    const o = this.jobOffer();
    if (!o) return;
    this.offers.delete(o.by);
    this.rested.set(o.by, this.now + BAR_JOBS.again);
    this.t.say(o.by, BAR_JOBS.lines.refuse);
  }

  /** Взяться за дело; строка — почему нет. */
  take(p: Character, o: JobOffer): string | null {
    const { ctx, t } = this;
    if (p.law.phase !== 'none') return BAR_JOBS.log.law;
    if (this.active) return fill(BAR_JOBS.log.busy, { name: BAR_JOBS.names[this.active.kind].toLowerCase() });
    const ok = this.offers.has(o.by) && this.valid(o);
    this.offers.delete(o.by);
    if (!ok) return BAR_JOBS.log.gone2;
    const now = this.now;
    const a: ActiveJob = {
      ...o, phase: o.kind === 'guard' ? 'walk' : 'go', since: now, ends: now + BAR_JOBS.time[o.kind], brain: null, home: null, length: 0, ambushAt: 0, thugs: [], planned: false,
      bonus: 0, alone: 0, lineAt: now + 6, mates: [], loot: 0, goods: 0, grabIn: 0, calm: 0, got: 0,
    };
    this.active = a;
    this.hitBy = null;
    t.say(o.by, BAR_JOBS.lines.take[o.kind], {}, 3);
    if (o.kind === 'guard') {
      const G = BAR_JOBS.guard;
      a.home = ctx.housing.of(o.by)!.at;
      a.ambushAt = this.rng.range(G.ambush.at[0], G.ambush.at[1]);
      a.brain = this.employ(o.by, 'client');
      a.brain.send(a.home, CHARACTER.walkSpeed * G.pace);
      ctx.hands.ward = o.by;
    } else if (o.kind === 'heist') {
      for (const c of [o.by, ...this.matesFor(o.by)]) if (ctx.hands.enlist(p, c, ctx.combat.maxRange(c) > 0 ? 'gun' : 'fists', 0, BAR_JOBS.time.heist * 2, true)) a.mates.push(c);
    } else {
      const g = t.guestOf(o.by);
      if (g) g.until = Math.max(g.until, a.ends + 30);
      // Обидчик из этого же зала так и сидит; на улице — гуляет у своего места, чтобы его можно было найти.
      const who = o.target!;
      if (!t.guestOf(who)) {
        a.brain = this.employ(who, 'mark');
        a.brain.home = this.street(who);
      }
    }
    this.stats.taken++;
    this.stats.byKind[o.kind]++;
    this.log(BAR_JOBS.log.take, { text: this.describe(a) });
    return null;
  }

  private employ(c: Character, role: JobRole): JobBrain {
    const g = this.t.guestOf(c);
    if (g) this.t.drop(g);
    const b = c.brain;
    if (b instanceof CitizenBrain) {
      this.ctx.economy.leaveQueue(c);
      b.leaveCrew();
      b.dropCrew();
    }
    const j = new JobBrain(c, this.ctx, role, b);
    c.brain = j;
    c.seated = '';
    c.barPose = '';
    return j;
  }

  /** Дружки по налёту: сперва из своей банды, потом кто ближе сидит. */
  private matesFor(by: Character): Character[] {
    const own = (c: Character) => Number(by.gang >= 0 && c.gang === by.gang);
    return [...this.t.guests.values()]
      .filter((g) => g.c !== by && this.waiting(g) && (g.cls === 'bandit' || g.cls === 'thief') && g.c !== this.buyer && !this.offers.has(g.c))
      .map((g) => g.c)
      .sort((a, b) => own(b) - own(a) || dist(a, by) - dist(b, by))
      .slice(0, BAR_JOBS.heist.mates);
  }

  /** Место на улице рядом с c (в доме за закрытой дверью должника не достать). */
  private street(c: Character): Vec2 {
    const { ctx } = this;
    const avoid = c.brain?.mover.avoidZones ?? new Set<number>();
    for (let r = 4; r <= 28; r += 4) {
      for (let i = 0; i < 6; i++) {
        const a = randomAnchorAround(c, ctx, 1, r, avoid);
        if (a < 0) continue;
        const p = { x: ctx.nav.worldX(a), y: ctx.nav.worldY(a) };
        if (ctx.war.outdoors(p)) return p;
      }
    }
    return { x: c.x, y: c.y };
  }

  // ───────────────────────────── ход дела ─────────────────────────────

  update(dt: number): void {
    const { t } = this;
    if (!t.present || !t.enabled) return;
    if ((this.scanIn -= dt) <= 0) {
      this.scanIn = BAR_JOBS.scan;
      this.scan();
    }
    const p = this.ctx.player;
    if (p?.alive && this.now > this.hailAt && t.inside(p) && !t.quiet && !t.fight.active) this.hail(p);
    const a = this.active;
    if (!a) return;
    if (!p?.alive) return this.fail(a, 'вы погибли');
    if (inCustody(p)) return this.fail(a, 'вас взяла стража');
    if (this.now > a.ends && a.phase !== 'fight' && a.phase !== 'demand' && a.phase !== 'rob' && a.phase !== 'split') {
      // Срок вышел, а чужие деньги на руках — это уже воровство.
      if (a.kind === 'debt' && a.got > 0) this.grudge(a.by, p);
      return this.fail(a, BAR_JOBS.log.late);
    }
    if (a.kind === 'guard') this.guard(p, a, dt);
    else if (a.kind === 'heist') this.heist(p, a, dt);
    else this.mark(p, a);
  }

  private hail(p: Character): void {
    const { t } = this;
    this.hailAt = this.now + this.rng.range(BAR_JOBS.hailEvery[0], BAR_JOBS.hailEvery[1]);
    if (this.active || FACTIONS[apparentFaction(p)].authority) return;
    const list = [...this.offers.values()].filter((q) => dist(q.by, p) < BAR_JOBS.hail && this.ready(q.by) && !(q.by.speech && q.by.speech.until > this.now));
    const o = list.sort((a, b) => dist(a.by, p) - dist(b.by, p))[0];
    if (o) t.say(o.by, BAR_JOBS.lines.hail[o.kind], {}, 3.2);
  }

  private setPhase(a: ActiveJob, ph: JobPhase): void {
    a.phase = ph;
    a.since = this.now;
  }

  /** Отпустить всех, кто занят делом. */
  private close(a: ActiveJob): void {
    const { hands } = this.ctx;
    this.active = null;
    hands.ward = null;
    a.brain?.finish(a.kind === 'guard' ? a.by : a.target!);
    for (const q of a.thugs) q.brain.finish(q.c);
    for (const c of a.mates) {
      const h = hands.of(c);
      if (h) hands.release(h);
    }
    this.rested.set(a.by, this.now + BAR_JOBS.again);
  }

  private fail(a: ActiveJob, why: string, who: Character | null = null): void {
    this.stats.failed++;
    this.close(a);
    this.log(BAR_JOBS.log.failed, { why }, who);
  }

  private done(a: ActiveJob): void {
    this.stats.done++;
    this.close(a);
  }

  /** Обманутый запомнит, а за бандита — вся его банда. */
  private grudge(c: Character, p: Character): void {
    this.ctx.relations?.event('rob', p, c, { silent: true });
    if (c.gang >= 0) this.ctx.brawls.feud(c.gang, p, BAR_JOBS.feud);
  }

  // ───────────────────────────── проводить домой ─────────────────────────────

  private guard(p: Character, a: ActiveJob, dt: number): void {
    const { t, ctx } = this;
    const G = BAR_JOBS.guard;
    const L = BAR_JOBS.lines;
    const c = a.by;
    const b = a.brain!;
    const now = this.now;
    if (!c.alive) return this.fail(a, `${c.name} {убит|убита}`, c);
    if (inCustody(c)) return this.fail(a, `${c.name} под стражей`);
    if (b.fails > 5) return this.fail(a, 'к дому не пройти');
    // Отбитые очухались — бегут прочь.
    for (const q of a.thugs) if (q.beaten && !q.gone && q.c.fit && !ctx.combat.knockedOut(q.c)) this.bolt(q, p, null);
    if (c.downed) return;
    if (a.phase === 'demand') {
      if (now - a.since > G.ambush.demand) this.setPhase(a, 'fight');
      return;
    }
    if (a.phase === 'fight') return this.brawl(p, a, dt);
    const d = dist(p, c);
    // Вошёл к себе — расчёт на пороге.
    if (b.there || dist(c, a.home!) < 70 || (dist(c, a.home!) < G.porch && !ctx.war.outdoors(c))) return this.arrive(p, a);
    // Охранник отстал — стоит и ждёт; ушёл вперёд — ждёт, только если далеко.
    const ahead = (p.x - c.x) * Math.cos(c.facing) + (p.y - c.y) * Math.sin(c.facing) > 0;
    if (d > (b.go ? G.wait * (ahead ? 2 : 1) : ahead ? G.wait : G.resume)) {
      if (b.go) b.stop();
      if (now > a.lineAt) {
        a.lineAt = now + 9;
        t.say(c, L.slow, {}, 3);
      }
    } else {
      if (!b.go) b.send(a.home!);
      if (now > a.lineAt) {
        a.lineAt = now + this.rng.range(9, 16);
        t.say(c, L.walk, {}, 3);
      }
    }
    a.alone = d > G.lost ? a.alone + dt : 0;
    if (a.alone > G.patience) {
      t.say(c, L.alone);
      return this.fail(a, `${c.name} {ушёл один|ушла одна}`, c);
    }
    if (a.bonus || b.mover.status !== 'moving' || !b.mover.path.length) return;
    const left = this.remaining(c, b);
    if (!a.length) a.length = Math.max(left, 1);
    if (!a.planned) this.lurk(p, a);
    if (1 - left / a.length < a.ambushAt) return;
    for (const q of a.thugs) {
      q.brain.chase = c;
      q.brain.speed = CHARACTER.walkSpeed * G.ambush.jog * 1.1;
    }
    const close = a.thugs.find((q) => q.c.fit && dist(q.c, c) < G.ambush.spring && lineOfSight(ctx.map, q.c.x, q.c.y, c.x, c.y));
    if (close) this.spring(a, close);
  }

  /** Сколько пути клиенту осталось, px. */
  private remaining(c: Character, b: JobBrain): number {
    const m = b.mover;
    let n = 0;
    let at: Vec2 = c;
    for (let i = m.wp; i < m.path.length; i++) {
      n += dist(m.path[i], at);
      at = m.path[i];
    }
    return n;
  }

  /** Засада: грабители из города и из этого же зала (видели кошелёк) идут к месту на пути клиента. */
  private lurk(p: Character, a: ActiveJob): void {
    const { t, ctx } = this;
    const A = BAR_JOBS.guard.ambush;
    a.planned = true;
    const path = a.brain!.mover.path;
    // Место засады — по длине пути, а не по числу его точек.
    let way = a.length * a.ambushAt;
    let spot: Vec2 = path[path.length - 1];
    for (let i = 1; i < path.length; i++) {
      way -= dist(path[i], path[i - 1]);
      if (way <= 0) {
        spot = path[i];
        break;
      }
    }
    const want = Math.min(A.most, A.count + ctx.hands.hands.length);
    const jog = CHARACTER.walkSpeed * A.jog;
    // Успеет ли раньше клиента (по прямой × 1,3 — улицы кривые).
    const time = (a.length * a.ambushAt) / (CHARACTER.walkSpeed * BAR_JOBS.guard.pace) + A.late;
    const mine = new Set([p.gang, ...ctx.hands.hands.map((h) => h.c.gang)].filter((g) => g >= 0));
    const list = ctx.entities.list
      .filter((o) => {
        if (o === a.by || o.isPlayer || o === this.buyer || mine.has(o.gang) || (dist(o, spot) * 1.3) / jog > time) return false;
        const g = t.guestOf(o);
        if (g) return this.waiting(g) && (g.cls === 'bandit' || g.cls === 'thief') && !this.offers.has(o);
        return (o.profession === 'bandit' || o.profession === 'thief') && this.free(o);
      })
      .sort((x, y) => dist(x, spot) - dist(y, spot))
      .slice(0, want);
    if (!list.length) return;
    this.stats.ambushes++;
    for (const c of list) {
      const brain = this.employ(c, 'thug');
      const at = ctx.nav.nearestWalkable(spot.x + this.rng.range(-40, 40), spot.y + this.rng.range(-40, 40), 3);
      brain.send(at >= 0 ? { x: ctx.nav.worldX(at), y: ctx.nav.worldY(at) } : spot, jog);
      brain.look = a.by;
      a.thugs.push({ c, brain, beaten: false, gone: false, scare: null, grab: 0 });
    }
  }

  private spring(a: ActiveJob, q: Thug): void {
    const { t } = this;
    this.setPhase(a, 'demand');
    // Кто к засаде не поспел — тому уже нечего ловить.
    for (const o of a.thugs) {
      if (dist(o.c, a.by) < BAR_JOBS.guard.lost) continue;
      o.beaten = o.gone = true;
      o.brain.finish(o.c);
    }
    const b = a.brain!;
    b.stop();
    b.cower = true;
    b.look = q.c;
    t.say(q.c, BAR_JOBS.lines.demand, {}, 3);
    t.say(a.by, BAR_JOBS.lines.scared, {}, 2.5);
    this.log(BAR_JOBS.log.ambush, { name: a.by.name });
  }

  private brawl(p: Character, a: ActiveJob, dt: number): void {
    const { t, ctx } = this;
    const G = BAR_JOBS.guard;
    const { combat, brawls } = ctx;
    const c = a.by;
    const guards = [p, ...ctx.hands.hands.map((h) => h.c)].filter((o) => o.fit && !combat.knockedOut(o) && dist(o, c) < G.ambush.help);
    for (const q of a.thugs) {
      if (q.beaten) continue;
      const o = q.c;
      if (!o.fit || combat.knockedOut(o) || inCustody(o) || o.health < o.maxHealth * 0.35 || o.brain !== q.brain) {
        q.beaten = true;
        q.brain.stop();
        continue;
      }
      // Ствол в руках охранника — не все готовы на него лезть.
      const gun = guards.find((g) => gunOut(g) && dist(g, o) < 260 && lineOfSight(ctx.map, g.x, g.y, o.x, o.y));
      if (gun) {
        q.scare ??= this.rng.chance(G.ambush.scare);
        if (q.scare) {
          this.bolt(q, gun, BAR_JOBS.lines.thugRun);
          continue;
        }
      }
      if (brawls.fighting(o)) {
        q.grab = 0;
        continue;
      }
      // Один — к кошельку, остальные — на охрану (не больше двоих на одного).
      const busy = (g: Character) => a.thugs.filter((w) => !w.beaten && brawls.opponentOf(w.c) === g).length;
      const foe = guards.filter((g) => busy(g) < 2).sort((x, y) => dist(x, o) - dist(y, o))[0];
      const purse = a.thugs.some((w) => w !== q && !w.beaten) && a.thugs.find((w) => !w.beaten && !brawls.fighting(w.c)) === q;
      if (foe && !purse && brawls.start(o, foe, true, true)) continue;
      q.brain.chase = c;
      q.brain.speed = CHARACTER.walkSpeed * 1.2;
      q.grab = dist(o, c) < 36 ? q.grab + dt : 0;
      if (q.grab > G.ambush.grab) return this.robbed(a, q);
    }
    if (a.thugs.some((q) => !q.beaten)) return;
    // Отбились.
    const b = a.brain!;
    a.bonus = this.rng.int(G.ambush.bonus[0], G.ambush.bonus[1]);
    b.cower = false;
    b.look = null;
    b.send(a.home!, CHARACTER.walkSpeed * G.pace * 1.15);
    t.say(c, BAR_JOBS.lines.saved, {}, 3);
    ctx.relations?.event('defend', p, c);
    this.log(BAR_JOBS.log.beaten, { name: c.name });
    a.lineAt = this.now + 8;
    this.setPhase(a, 'walk');
  }

  private robbed(a: ActiveJob, q: Thug): void {
    const { t, ctx } = this;
    const A = BAR_JOBS.guard.ambush;
    const c = a.by;
    ctx.ledger.pay(c, q.c, Math.min(A.robMax, Math.floor(c.money * A.rob)), 'robbery');
    ctx.relations?.event('rob', q.c, c);
    t.say(q.c, BAR_JOBS.lines.thugWin);
    t.say(c, BAR_JOBS.lines.robbed, {}, 3.5);
    this.log(BAR_JOBS.log.robbed, { name: c.name });
    for (const w of a.thugs) if (!w.beaten) this.bolt(w, c, null);
    this.fail(a, 'клиента ограбили');
  }

  /** Грабитель бежит прочь и возвращается к своей жизни. */
  private bolt(q: Thug, from: Character, line: readonly string[] | null): void {
    q.beaten = q.gone = true;
    this.ctx.brawls.part((b) => b.a === q.c || b.b === q.c);
    this.ctx.hands.foes.delete(q.c);
    if (line) this.t.say(q.c, line, {}, 2);
    q.brain.finish(q.c);
    if (q.c.brain instanceof CitizenBrain && q.c.law.phase === 'none') q.c.brain.fleeFrom(from);
  }

  private arrive(p: Character, a: ActiveJob): void {
    const { t, ctx } = this;
    const c = a.by;
    if (dist(p, c) > BAR_JOBS.guard.lost) {
      t.say(c, BAR_JOBS.lines.alone);
      return this.fail(a, `${c.name} {дошёл|дошла} без вас`, c);
    }
    const n = ctx.ledger.pay(c, p, a.pay + a.bonus, 'job');
    t.say(c, BAR_JOBS.lines.home, {}, 4);
    ctx.relations?.event('help', p, c);
    this.log(BAR_JOBS.log.guardDone, { name: c.name, n });
    this.done(a);
  }

  // ───────────────────────────── должник и обидчик ─────────────────────────────

  /** Цель уложили игрок или его люди (били последними). */
  private ours(): boolean {
    const h = this.hitBy;
    return !!h && this.now - h.at < 12 && (h.by.isPlayer || !!this.ctx.hands.of(h.by));
  }

  private mark(p: Character, a: ActiveJob): void {
    const { t, ctx } = this;
    const L = BAR_JOBS.lines;
    const c = a.target!;
    const now = this.now;
    if (a.phase === 'back') {
      if (a.by.alive && !inCustody(a.by)) return;
      // Заказчика больше нет: долг отдавать некому, за мордобой платить некому.
      if (a.kind === 'beat') return this.fail(a, `${a.by.name} уже не заплатит`);
      this.log(BAR_JOBS.log.gone, { name: a.by.name }, a.by);
      return this.done(a);
    }
    if (!c.alive) {
      if (a.kind !== 'beat' || !this.ours()) return this.fail(a, `${c.name} {мёртв|мертва}`, c);
      a.pay = Math.max(1, Math.round(a.pay * BAR_JOBS.beat.kill));
      a.got = -1;
      return this.beaten(a, c);
    }
    if (inCustody(c)) return this.fail(a, `${c.name} под стражей`);
    if ((ctx.combat.knockedOut(c) || c.downed) && this.ours()) return a.kind === 'beat' ? this.beaten(a, c) : this.collect(p, a, L.broken);
    const b = a.brain;
    if (a.kind === 'beat') {
      if (dist(p, c) < 60 && now > a.lineAt && !ctx.brawls.fighting(c)) {
        a.lineAt = now + 20;
        t.say(c, L.beatAsk, {}, 2.5);
        if (b) b.look = p;
      }
      return;
    }
    if (a.phase === 'beg' && (now - a.since > 25 || dist(p, c) > 260)) return this.loose(a);
    if (a.phase === 'fight' && !ctx.brawls.fighting(c)) return this.loose(a);
    if (a.phase !== 'chase' || !b) return;
    // Догнали (хоть наёмник) — сдаётся; оторвался — снова гуляет, ищите.
    const got = now - a.since > 1 && [p, ...ctx.hands.hands.map((h) => h.c)].some((o) => o.fit && dist(o, c) < o.radius + c.radius + 10);
    if (got) return this.collect(p, a, L.broken);
    if (dist(p, c) > BAR_JOBS.debt.escape) return this.loose(a);
    if (b.there || b.fails > 2 || !b.go) this.runFrom(a, p);
  }

  /** Должник снова гуляет (оторвался, отдышался). */
  private loose(a: ActiveJob): void {
    const b = a.brain;
    if (b) {
      b.stop();
      b.cower = false;
      b.look = null;
      b.home = this.street(a.target!);
    }
    this.setPhase(a, 'go');
  }

  private runFrom(a: ActiveJob, p: Character): void {
    const { ctx } = this;
    const c = a.target!;
    const b = a.brain!;
    let best: Vec2 | null = null;
    for (let i = 0; i < 8; i++) {
      const n = randomAnchorAround(c, ctx, 14, 34, b.mover.avoidZones ?? new Set());
      if (n < 0) continue;
      const q = { x: ctx.nav.worldX(n), y: ctx.nav.worldY(n) };
      if (ctx.war.outdoors(q) && (!best || dist(q, p) > dist(best, p))) best = q;
    }
    if (best) b.send(best, CHARACTER.runSpeed * BAR_JOBS.debt.run);
  }

  /** E: «Гони долг». Платит, молит, бежит или лезет в драку; за спиной игрока люди или ствол в руке — платит охотнее. */
  private demand(p: Character, a: ActiveJob): JobUse {
    const { t, ctx } = this;
    const D = BAR_JOBS.debt;
    const L = BAR_JOBS.lines;
    const c = a.target!;
    p.say(this.rng.pick(L.demandDebt), this.now, 2);
    if (a.phase === 'chase') {
      this.collect(p, a, L.broken);
      return {};
    }
    const fear = gunOut(p) || ctx.hands.hands.some((h) => h.c.fit && dist(h.c, c) < 170) ? D.fear : 1;
    const w = { pay: D.outcome.pay * fear, beg: D.outcome.beg, run: D.outcome.run, fight: D.outcome.fight / fear };
    let r = this.rng.range(0, w.pay + w.beg + w.run + w.fight);
    const what = (['pay', 'beg', 'run', 'fight'] as const).find((k) => (r -= w[k]) <= 0) ?? 'pay';
    const b = a.brain!;
    b.stop();
    b.look = p;
    if (what === 'pay') this.collect(p, a, L.pay);
    else if (what === 'fight') this.swing(a, p);
    else if (what === 'beg') {
      t.say(c, L.beg, {}, 5);
      b.cower = true;
      this.setPhase(a, 'beg');
      return { panel: 'debtor' };
    } else {
      t.say(c, L.run, {}, 2.5);
      this.setPhase(a, 'chase');
      this.runFrom(a, p);
      return { text: BAR_JOBS.log.runs };
    }
    return {};
  }

  private swing(a: ActiveJob, p: Character): void {
    const c = a.target!;
    if (a.brain) a.brain.cower = false;
    this.t.say(c, BAR_JOBS.lines.fight, {}, 2.5);
    this.setPhase(a, 'fight');
    this.ctx.brawls.start(c, p, true, true);
  }

  /** Панель «должник»: додавить… */
  press(p: Character): void {
    const a = this.active;
    if (a?.phase !== 'beg') return;
    if (this.rng.chance(BAR_JOBS.debt.press)) this.collect(p, a, BAR_JOBS.lines.broken);
    else this.swing(a, p);
  }

  /** …или простить. */
  spare(p: Character): void {
    const a = this.active;
    if (a?.phase !== 'beg') return;
    const { t, ctx } = this;
    const c = a.target!;
    t.say(c, BAR_JOBS.lines.mercy, {}, 3.5);
    ctx.relations?.event('help', p, c);
    ctx.relations?.event('snub', p, a.by, { silent: true });
    this.close(a);
    this.log(BAR_JOBS.log.spared, { name: c.name, by: a.by.name });
  }

  private collect(p: Character, a: ActiveJob, line: readonly string[]): void {
    const { t, ctx } = this;
    const c = a.target!;
    const n = ctx.ledger.pay(c, p, Math.min(a.sum, Math.floor(c.money)), 'debt');
    t.say(c, line, {}, 3);
    this.letGo(a, c);
    if (n <= 0) return this.fail(a, `${c.name} без гроша, брать нечего`);
    a.got = n;
    a.pay = Math.max(1, Math.floor(n * BAR_JOBS.debt.cut));
    this.log(BAR_JOBS.log.paid, { name: c.name, n, cut: a.pay }, c);
  }

  private beaten(a: ActiveJob, c: Character): void {
    this.letGo(a, c);
    this.log(BAR_JOBS.log.beatWon, { name: c.name }, c);
  }

  /** С целью кончено: отпустить её и назад к заказчику. */
  private letGo(a: ActiveJob, c: Character): void {
    this.ctx.brawls.part((b) => b.a === c || b.b === c);
    this.ctx.hands.foes.delete(c);
    a.brain?.finish(c);
    a.brain = null;
    a.ends = Math.max(a.ends, this.now + BAR_JOBS.back);
    const g = this.t.guestOf(a.by);
    if (g) g.until = Math.max(g.until, a.ends);
    this.setPhase(a, 'back');
  }

  /** Вернулся к заказчику: расчёт. */
  private payday(p: Character, a: ActiveJob): JobUse {
    const { t, ctx } = this;
    const L = BAR_JOBS.lines;
    const c = a.by;
    if (a.kind === 'debt') {
      const n = ctx.ledger.pay(p, c, Math.min(Math.floor(p.money), a.got - a.pay), 'debt');
      t.say(c, L.debtDone, {}, 3);
      this.log(BAR_JOBS.log.debtDone, { name: c.name, n: a.got - n });
    } else {
      const n = ctx.ledger.pay(c, p, a.pay, 'job');
      t.say(c, a.got < 0 ? L.beatKill : L.beatDone, {}, 3);
      this.log(BAR_JOBS.log.beatDone, { name: c.name, n });
    }
    ctx.relations?.event('help', p, c);
    t.sound('coins', c, 0.8);
    this.done(a);
    return {};
  }

  // ───────────────────────────── налёт ─────────────────────────────

  private fromCounter(p: Character, s: StreetShop): number {
    return Math.min(dist(p, s.front), s.vendorSpot ? dist(p, s.vendorSpot) : Infinity);
  }

  private atCounter(p: Character, s: StreetShop): boolean {
    return this.fromCounter(p, s) < BAR_JOBS.heist.reach * 0.7 && lineOfSight(this.ctx.map, p.x, p.y, s.front.x, s.front.y);
  }

  private crew(a: ActiveJob): Character[] {
    return a.mates.filter((c) => c.alive && this.ctx.hands.of(c));
  }

  private startRob(p: Character, a: ActiveJob): JobUse {
    const { t, ctx } = this;
    const s = a.shop!;
    this.setPhase(a, 'rob');
    a.grabIn = BAR_JOBS.heist.grab;
    p.say(this.rng.pick(BAR_JOBS.lines.robbing), this.now, 2.5);
    const v = s.vendor;
    if (v?.alive && dist(v, s.front) < 160) {
      t.say(v, BAR_JOBS.lines.vendor, {}, 3);
      ctx.relations?.event('rob', p, v);
    }
    this.hot(p, a);
    this.log(BAR_JOBS.log.robStart);
    return {};
  }

  /** Засветились: стража, увидев, берёт за грабёж; продавец может закричать. */
  private hot(p: Character, a: ActiveJob): void {
    for (const c of [p, ...this.crew(a)]) c.law.crimeUntil = this.now + BAR_JOBS.heist.hot;
    const v = a.shop!.vendor;
    if (v?.fit && dist(v, a.shop!.front) < 160 && this.rng.chance(BAR_JOBS.heist.cry)) this.ctx.crime.cry(v, p, false);
  }

  private heist(p: Character, a: ActiveJob, dt: number): void {
    const { t, ctx } = this;
    const H = BAR_JOBS.heist;
    const L = BAR_JOBS.lines;
    const s = a.shop!;
    const now = this.now;
    const crew = this.crew(a);
    if (a.phase === 'go') {
      if (!crew.length) return this.fail(a, 'дружков больше нет');
      // Закрыто — дружок выносит дверь.
      const c = ctx.locks?.enabled && dist(p, s.front) < 190 ? crew.find((o) => o.fit && dist(o, p) < 190) : null;
      if (c && ctx.locks.breakShop(s)) {
        t.say(c, L.heistDoor, {}, 2);
        t.sound('crash', s.front, 1);
        this.hot(p, a);
      }
      return;
    }
    if (a.phase === 'rob') {
      const away = this.fromCounter(p, s) > H.reach * 1.5 || !p.fit;
      const over = now - a.since > H.time;
      if (!away && !over) {
        if ((a.grabIn -= dt) > 0) return;
        a.grabIn = H.grab;
        const steps = Math.max(1, Math.floor(H.time / H.grab));
        a.loot += ctx.ledger.pay(s.till, p, Math.min(Math.floor(s.till.money), Math.ceil((a.pay / (1 - H.share)) / steps)), 'looting');
        if (a.goods < H.goods) this.shelf(p, a, s);
        t.sound('coins', p, 0.8);
        return;
      }
      if (away) this.log(BAR_JOBS.log.robBroken);
      this.hot(p, a);
      if (a.loot <= 0 && a.goods <= 0) return this.fail(a, 'ничего не взяли');
      this.log(BAR_JOBS.log.robEnd, { n: a.loot, goods: a.goods ? `${a.goods} шт. товара` : 'ни одного товара' });
      if (crew[0]) t.say(crew[0], L.heistRun, {}, 3);
      a.ends = Math.max(a.ends, now + BAR_JOBS.back);
      this.setPhase(a, 'flee');
      return;
    }
    // Дружков перебили или взяли.
    if (!crew.length) {
      this.log(BAR_JOBS.log.allYours);
      return this.done(a);
    }
    if (a.phase === 'split') {
      if (now - a.since > H.split) this.keep(p);
      return;
    }
    let cops = false;
    for (const o of ctx.entities.near(p.x, p.y, H.cops, around)) if (FACTIONS[o.faction].authority && o.fit && lineOfSight(ctx.map, o.x, o.y, p.x, p.y)) cops = true;
    a.calm = !cops && dist(p, s.front) > H.away && !ctx.brawls.fighting(p) ? a.calm + dt : 0;
    const by = crew.find((c) => c.fit && dist(c, p) < 170);
    if (a.calm < H.calm || !by) return;
    t.say(by, L.split, {}, 4);
    this.setPhase(a, 'split');
  }

  /** Штука товара с полки — в карман. */
  private shelf(p: Character, a: ActiveJob, s: StreetShop): void {
    const list = [...s.shelf].filter(([, n]) => n > 0);
    if (!list.length) return;
    const [id, n] = this.rng.pick(list);
    if (!p.inventory.add(id, 1)) return;
    s.shelf.set(id, n - 1);
    a.goods++;
  }

  /** Доля дружков. */
  shareOf(a: ActiveJob): number {
    return Math.round(a.loot * BAR_JOBS.heist.share);
  }

  share(p: Character): void {
    const a = this.active;
    if (a?.phase !== 'split') return;
    const { t, ctx } = this;
    const crew = this.crew(a);
    const total = Math.min(Math.floor(p.money), this.shareOf(a));
    let left = total;
    crew.forEach((c, i) => {
      left -= ctx.ledger.pay(p, c, Math.ceil(left / (crew.length - i)), 'job');
      ctx.relations?.event('help', p, c);
    });
    if (crew[0]) t.say(crew[0], BAR_JOBS.lines.splitOk, {}, 3);
    this.log(BAR_JOBS.log.split, { n: total, left: Math.max(0, a.loot - total) });
    this.done(a);
  }

  /** Зажал долю: дружки — враги. */
  keep(p: Character): void {
    const a = this.active;
    if (a?.phase !== 'split') return;
    const { t, ctx } = this;
    const crew = this.crew(a);
    this.done(a);
    this.log(BAR_JOBS.log.betray);
    crew.forEach((c, i) => {
      if (!i) t.say(c, BAR_JOBS.lines.splitNo, {}, 3);
      this.grudge(c, p);
      if (c.fit && dist(c, p) < 400) ctx.brawls.start(c, p, true, true);
    });
  }

  // ───────────────────────────── скупщик ─────────────────────────────

  /** Сколько денег у скупщика (касса барыги). */
  get buyerMoney(): number {
    return Math.floor(this.ctx.fence.money);
  }

  /** Почём возьмёт штуку; 0 — не берёт. */
  priceOf(id: ItemId): number {
    if (BUYER_SKIP.includes(id)) return 0;
    const B = BAR_JOBS.buyer;
    const hot = ECONOMY.blackMarket.sell[id];
    if (hot !== undefined) return Math.max(1, Math.round(hot * B.mul));
    return Math.floor((ITEMS[id].price ?? 0) * B.plain);
  }

  /** Продать скупщику одну штуку; строка — почему нет. Деньги — из кассы барыги, стволы — к нему же в товар. */
  sell(p: Character, id: ItemId): string | null {
    const { ctx, t } = this;
    const f = ctx.fence;
    const n = this.priceOf(id);
    if (!this.buyer || !n) return 'Такое здесь не берут.';
    if (!p.inventory.has(id)) return 'Нечего продавать.';
    if (ctx.ledger.afford(f, n) < n) return 'У скупщика кончились деньги. Загляните позже.';
    p.inventory.remove(id, 1);
    if (p.weapon === id && !p.inventory.has(id)) p.equip(null);
    ctx.ledger.pay(f, p, n, 'fenceBuy');
    if (handGoods(id)) f.wares.add(id, 1);
    f.stats.boughtIn++;
    this.stats.sold++;
    t.sound('coins', p, 0.7);
    if (this.rng.chance(0.25)) t.say(this.buyer, BAR_JOBS.lines.buyerPaid, {}, 1.8);
    return null;
  }

  // ───────────────────────────── для карты и HUD ─────────────────────────────

  /** «Кому нужны люди?» у стойки: бармен показывает, кто чего хочет. */
  askBarman(): string {
    const b = this.t.barman;
    if (b) this.t.say(b.c, BAR_JOBS.lines.barman, {}, 3.5);
    const out: string[] = [];
    for (const o of this.offers.values()) out.push(`${o.by.name} — ${BAR_JOBS.names[o.kind].toLowerCase()}`);
    for (const o of this.ctx.hands.offers.values()) out.push(`${o.c.name} — наймётся, ${o.kind === 'gun' ? 'стрелок' : 'кулачник'}, ${o.price} т.`);
    if (this.buyer) out.push(`${this.buyer.name} — скупает краденое`);
    return out.length ? `${out.join('; ')} — ищите значки над головами, E — поговорить.` : BAR_JOBS.log.nobody;
  }

  describe(a: ActiveJob): string {
    if (a.kind === 'guard') return `проводить домой: ${a.by.name}`;
    if (a.kind === 'debt') return `выбить долг: ${a.target!.name}, ${a.sum} ток.`;
    if (a.kind === 'beat') return `проучить: ${a.target!.name}`;
    return `налёт: «${a.shop!.name}»`;
  }

  /** Куда сейчас идти (карта, стрелка у края экрана). */
  markOf(): JobMark | null {
    const a = this.active;
    if (!a) return null;
    if (a.phase === 'back') return { x: a.by.x, y: a.by.y, label: 'расчёт' };
    if (a.kind === 'guard') return { x: a.by.x, y: a.by.y, label: a.by.name };
    if (a.kind === 'heist') return a.phase === 'go' || a.phase === 'rob' ? { x: a.shop!.front.x, y: a.shop!.front.y, label: a.shop!.name } : null;
    return { x: a.target!.x, y: a.target!.y, label: a.target!.name };
  }

  /** Строка HUD о деле. */
  hint(p: Character): string {
    const a = this.active;
    if (!a) return '';
    const S: Record<JobPhase, string> = {
      walk: 'держитесь рядом', demand: 'засада!', fight: a.kind === 'guard' ? 'отбейте грабителей' : 'лезет в драку — уложите', beg: 'умоляет', chase: 'догоните',
      go: a.kind === 'heist' ? 'к прилавку' : a.kind === 'beat' ? 'найдите и уложите кулаками' : 'найдите и потребуйте долг', back: `вернитесь к заказчику: ${a.by.name}`,
      rob: `касса, ещё ${Math.max(0, Math.ceil(BAR_JOBS.heist.time - (this.now - a.since)))} с`, flee: 'уходите подальше от лавки', split: 'делёж',
    };
    const e = this.prompt(p);
    return `Дело — ${this.describe(a)} · ${S[a.phase]} · ${clock(Math.max(0, Math.ceil(a.ends - this.now)))}${e ? `\n${e}` : ''}`;
  }
}
