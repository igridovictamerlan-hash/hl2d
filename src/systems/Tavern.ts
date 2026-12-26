/** Описание системы — docs/tavern.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import { Rng } from '../core/rng';
import { CitizenBrain } from '../ai/brains/CitizenBrain';
import { TAVERN, type DrinkDef, type DrinkId, type GuestClass } from '../config/tavern';
import { ROUTINE } from '../config/routine';
import { FACTIONS } from '../config/factions';
import type { BarFixtureKind } from '../world/generator/tavern';
import { fixturePlace } from '../world/barPlace';
import type { Wallet } from './Ledger';
import { phrase } from './phrases';
import { TavernScenes } from './TavernScenes';
import { TavernFight } from './TavernFight';
import { TavernPlayer, type BarUse } from './TavernPlayer';

export type StaffId = 'barman' | 'waiter' | 'bouncer' | 'musician';
/** Профессия → место в баре. */
export const STAFF_OF: Partial<Record<string, StaffId>> = { barman: 'barman', bar_waiter: 'waiter', bouncer: 'bouncer', musician: 'musician' };

export type SeatKind = 'stool' | 'table' | 'cards' | 'vip' | 'arm' | 'pool';
export interface BarSeat extends Vec2 {
  look: Vec2;
  kind: SeatKind;
  fix: number;
  taken: Character | null;
  /** Стул лежит на полу до этого времени (0 — стоит) и как лежит, рад. */
  fallen: number;
  ang: number;
}

export interface BarFixture {
  kind: BarFixtureKind;
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  /** Сторона в зал (единичный вектор). */
  face: Vec2;
}

/** Поза гостя на месте (entities/poses.ts). */
export type BarPose = '' | 'sit' | 'cards' | 'dance' | 'play' | 'arm' | 'wipe' | 'pool';
/** Что гостю делать сейчас: куда идти, куда там смотреть и поза. */
export interface BarTask extends Vec2 {
  look: Vec2 | null;
  pose: BarPose;
  run: boolean;
  /** Когда поручено (время закона). */
  at: number;
}

/** Посетитель или работник бара. */
export interface Guest {
  c: Character;
  cls: GuestClass;
  staff: StaffId | null;
  seat: BarSeat | null;
  phase: 'come' | 'order' | 'stay' | 'leave';
  task: BarTask;
  /** На месте (task); хоть раз зашёл в зал. */
  there: boolean;
  came: boolean;
  /** До какого времени сидит. */
  until: number;
  drinks: number;
  /** Напиток в руке: глотков осталось и крепость глотка. */
  sips: number;
  sipDrunk: number;
  nextSip: number;
  nextOrder: number;
  nextLine: number;
  /** Ждёт официанта. */
  thirsty: boolean;
  /** Спит за столом до этого времени. */
  nap: number;
  /** Занят в сценке (TavernScenes) или его выводят. */
  busy: boolean;
  /** Сколько с мозг занят не баром (испугался, проверяют…). */
  lost: number;
  fails: number;
}

/** Мелочь на полу (только картинка): лужа, осколки — до какого времени. */
export interface BarMark extends Vec2 {
  kind: 'spill' | 'shard';
  until: number;
  seed: number;
}

/** Летящая бутылка или кружка. */
export interface BarThrow {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  t0: number;
  t1: number;
  by: Character;
  at: Character | null;
  mug: boolean;
}

/** Звук бара (ui/GunfireAudio): имя, где, громкость. */
export interface BarSound extends Vec2 {
  seq: number;
  name: 'glass' | 'clink' | 'cheer' | 'crash' | 'bang' | 'pour' | 'coins' | 'ball';
  gain: number;
}

const near: Character[] = [];
/** Из каких занятий житель пойдёт в бар. */
const FREE = new Set(['idle', 'walk', 'crew', 'home', 'bench', 'barrel', 'smoke', 'notice', 'cards', 'listen', 'haunt']);
const SHIFTED = new Set<string>(ROUTINE.shifted);
/** Кому не до бара: работа круглые сутки, медики нужны раненым. */
const BUSY_JOBS = new Set(['cook', 'packer', 'loader', 'armorer', 'vendor', 'canteen_cook', 'cwu_head', 'cwu_medic']);
/** Что кому больше по душе: вес места по сословию. */
const SEAT_LIKE: Record<GuestClass, Partial<Record<SeatKind, number>>> = {
  rich: { vip: 6, cards: 2.5, table: 1, stool: 0.3 },
  bandit: { cards: 5, table: 2, stool: 1.2, vip: 0.4, pool: 2.4 },
  worker: { stool: 2.2, table: 2, cards: 2.2, pool: 2.6 },
  poor: { table: 0.6, stool: 0.4 },
  thief: { table: 1.6, stool: 1.2, cards: 4, pool: 1.6 },
};

const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Бар «Перекат»: зал, гости всех сословий, персонал (бармен, официант, вышибала, музыкант), выпивка и касса. Кого звать и
 * что ему делать, решает эта система: каждому гостю — BarTask (куда идти и что там делать), исполняет его состояние `bar`
 * мозга жителя (ai/brains/tavernState.ts). Сценки — TavernScenes, мордобой — TavernFight, игрок — TavernPlayer.
 * Карта без бара (тестовые города, старые JSON) — present = false, система ничего не делает.
 */
export class Tavern {
  enabled = true;
  readonly present: boolean;
  readonly rng: Rng;
  /** Зал, px мира. */
  readonly hall = { x: 0, y: 0, w: 0, h: 0 };
  readonly seats: BarSeat[] = [];
  readonly fixtures: BarFixture[] = [];
  readonly spots: Partial<Record<StaffId | 'door' | 'outside', Vec2>> = {};
  /** Свободный пол зала: где танцуют и стоят (центры якорей, не занятых стульями). */
  readonly floor: Vec2[] = [];
  readonly guests = new Map<Character, Guest>();
  readonly till: Wallet = { money: 0 };
  readonly marks: BarMark[] = [];
  readonly throws: BarThrow[] = [];
  readonly sounds: BarSound[] = [];
  readonly scenes: TavernScenes;
  readonly fight: TavernFight;
  readonly player: TavernPlayer;
  readonly stats = { came: 0, seeded: 0, drinks: 0, left: 0, lost: 0, naps: 0, closedOut: 0, byClass: { rich: 0, bandit: 0, worker: 0, poor: 0, thief: 0 } as Record<GuestClass, number> };
  private readonly seen = new Map<number, number>();
  private readonly tipsy = new Set<Character>();
  /** Места за стойкой, где ходит бармен. */
  private readonly aisle: Vec2[] = [];
  private seq = 0;
  private warm = false;
  private recruitIn = 1;
  private staffIn = 0;
  private tillIn: number = TAVERN.till.every;
  private seeded = false;
  private hushed = false;
  private hushAt = 0;
  /** Что и кому несёт официант. */
  private tray: { to: Guest; d: DrinkDef } | null = null;

  constructor(readonly ctx: AiContext) {
    const { map, nav } = ctx;
    const ts = map.tileSize;
    const hall = map.poisOf('bar')[0];
    this.present = !!hall;
    this.rng = new Rng((map.seed ^ 0xba12) >>> 0);
    this.scenes = new TavernScenes(this);
    this.fight = new TavernFight(this);
    this.player = new TavernPlayer(this);
    if (!hall) return;
    Object.assign(this.hall, { x: hall.x * ts, y: hall.y * ts, w: hall.w! * ts, h: hall.h! * ts });
    const FACE = { N: { x: 0, y: -1 }, S: { x: 0, y: 1 }, W: { x: -1, y: 0 }, E: { x: 1, y: 0 } };
    for (const p of map.poisOf('bar_fixture')) {
      this.fixtures[p.id!] = { kind: p.sub as BarFixtureKind, ...fixturePlace(p, hall, ts), face: FACE[p.face ?? 'S'] };
    }
    const center = (p: { x: number; y: number }): Vec2 => ({ x: (p.x + 1) * ts, y: (p.y + 1) * ts });
    for (const p of map.poisOf('bar_seat')) {
      const f = this.fixtures[p.id!];
      const s = center(p);
      // За стойкой смотрят прямо на неё, за столом — на его середину.
      const look = f.kind === 'counter' ? (f.w >= f.h ? { x: s.x, y: f.cy } : { x: f.cx, y: s.y }) : { x: f.cx, y: f.cy };
      this.seats.push({ ...s, look, kind: p.sub as SeatKind, fix: p.id!, taken: null, fallen: 0, ang: 0 });
    }
    for (const p of map.poisOf('bar_spot')) this.spots[p.sub as StaffId] = center(p);
    const bar = this.counter!;
    const posts = [this.spots.door, this.spots.waiter, this.spots.bouncer, this.spots.musician];
    for (let ay = hall.y; ay + 1 < hall.y + hall.h!; ay++) {
      for (let ax = hall.x; ax + 1 < hall.x + hall.w!; ax++) {
        if (!nav.isWalkable(ax, ay)) continue;
        const p = { x: (ax + 1) * ts, y: (ay + 1) * ts };
        // За стойкой — только персонал.
        if ((p.x - bar.cx) * bar.face.x + (p.y - bar.cy) * bar.face.y < 0) {
          if (bar.face.x ? p.y > bar.y && p.y < bar.y + bar.h : p.x > bar.x && p.x < bar.x + bar.w) {
            this.aisle.push(p);
            continue;
          }
        }
        if (this.seats.some((s) => dist(s, p) < 20) || posts.some((s) => s && dist(s, p) < 22)) continue;
        this.floor.push(p);
      }
    }
    this.till.money = TAVERN.till.float;
    ctx.ledger.register(this.till, TAVERN.name, 'shadow');
    // Кулак в баре — искра для всего зала (и кулак игрока).
    const prev = ctx.combat.onPunch;
    ctx.combat.onPunch = (t, a) => {
      prev(t, a);
      if (this.enabled && (this.inside(t) || this.inside(a))) this.fight.punched(t, a);
    };
  }

  get now(): number {
    return this.ctx.law.now;
  }

  get counter(): BarFixture | null {
    return this.fixtures.find((f) => f.kind === 'counter') ?? null;
  }

  /** В зале (pad — с порогом). */
  inside(p: Vec2, pad = 6): boolean {
    const h = this.hall;
    return this.present && p.x > h.x - pad && p.y > h.y - pad && p.x < h.x + h.w + pad && p.y < h.y + h.h + pad;
  }

  /** Бар — нейтральная земля: бойцы разных банд здесь и на пороге стволов не достают (Gangs). */
  truce(a: Vec2, b: Vec2): boolean {
    return this.enabled && this.present && (this.inside(a, 60) || this.inside(b, 60));
  }

  get open(): boolean {
    if (!this.enabled || !this.present) return false;
    const H = TAVERN.hours;
    const h = this.hour();
    return h >= H.open || h < H.close;
  }

  hour(): number {
    return this.ctx.routine.hour();
  }

  staffer(id: StaffId): Guest | null {
    for (const g of this.guests.values()) if (g.staff === id) return g;
    return null;
  }

  /** Бармен за работой: на ногах, в зале, не дерётся. */
  get barman(): Guest | null {
    const g = this.staffer('barman');
    return g && g.c.fit && g.came && g.c.brain instanceof CitizenBrain && g.c.brain.fsm.current === 'bar' ? g : null;
  }

  guestOf(c: Character): Guest | null {
    return this.guests.get(c) ?? null;
  }

  /** Житель в баре или идёт туда (CitizenBrain.decide → состояние bar). */
  wants(c: Character): boolean {
    return this.enabled && this.guests.has(c);
  }

  /** Сидит в баре — комендантский час пережидает здесь же. */
  holds(c: Character): boolean {
    const g = this.guests.get(c);
    return !!g && g.came && this.inside(c);
  }

  /**
   * За стенами бара, под музыку и гомон, стрельба где-то в городе — не повод прятаться: пугает только то, что в зале или у
   * самого порога (snug px).
   */
  snug(c: Character): boolean {
    return this.holds(c) && Math.hypot(c.fearX - c.x, c.fearY - c.y) > TAVERN.snug;
  }

  // ───────────────────────────── реплики, звук, следы ─────────────────────────────

  say(c: Character, list: readonly string[], vars: Record<string, string | number> = {}, time = 2.6): void {
    if (c.isPlayer || !c.fit) return;
    let s = phrase(this.rng, c, list);
    for (const k of Object.keys(vars)) s = s.replace(`{${k}}`, String(vars[k]));
    c.say(s, this.now, time);
  }

  sound(name: BarSound['name'], at: Vec2, gain = 1): void {
    this.sounds.push({ seq: ++this.seq, name, x: at.x, y: at.y, gain });
    if (this.sounds.length > 40) this.sounds.splice(0, 20);
  }

  mark(kind: BarMark['kind'], x: number, y: number, time: number): void {
    this.marks.push({ kind, x, y, until: this.now + time, seed: this.rng.int(0, 1e6) });
    if (this.marks.length > 60) this.marks.shift();
  }

  /** Игрок в зале или рядом: вдали бар живёт спокойнее. */
  get watched(): boolean {
    const p = this.ctx.player;
    return !!p && p.alive && dist(p, this.middle) < TAVERN.scenes.near;
  }

  log(text: string): void {
    const p = this.ctx.player;
    if (p && this.inside(p, 220)) this.ctx.bus.emit('log', { text, kind: 'world' });
  }

  // ───────────────────────────── места и поручения ─────────────────────────────

  send(g: Guest, at: Vec2, look: Vec2 | null, pose: BarPose = '', run = false): void {
    g.task = { x: at.x, y: at.y, look, pose, run, at: this.now };
    g.there = false;
  }

  /** На своё место: стул, а нет его — постоять у музыки. Работник — на пост. */
  home(g: Guest): void {
    g.busy = false;
    if (g.staff) return this.post(g);
    if (!g.seat || g.seat.fallen) this.findSeat(g);
    const s = g.seat;
    if (s) this.send(g, s, s.look, s.kind === 'cards' || s.kind === 'pool' ? s.kind : 'sit');
    else this.send(g, this.freeFloor(g.c) ?? this.middle, this.spots.musician ?? this.middle);
  }

  private post(g: Guest): void {
    const id = g.staff!;
    const p = this.spots[id] ?? this.spots.door!;
    const bar = this.counter!;
    const piano = this.fixtures.find((f) => f.kind === 'piano');
    if (id === 'barman') this.send(g, p, { x: p.x + bar.face.x * 40, y: p.y + bar.face.y * 40 }, 'wipe');
    else if (id === 'musician') this.send(g, p, piano ? { x: piano.cx, y: piano.cy } : this.middle, 'play');
    else this.send(g, p, this.middle);
  }

  get middle(): Vec2 {
    return { x: this.hall.x + this.hall.w / 2, y: this.hall.y + this.hall.h / 2 };
  }

  /** Свободный пятачок пола, ближе к at (null — любой), никем не занятый. */
  freeFloor(at: Vec2 | null, min = 0, max = 1e9): Vec2 | null {
    let best: Vec2 | null = null;
    let bestD = Infinity;
    for (const p of this.floor) {
      const d = at ? dist(p, at) : this.rng.next() * 100;
      if (d >= bestD || (at && (d < min || d > max)) || this.crowded(p)) continue;
      bestD = d;
      best = p;
    }
    return best;
  }

  /** Пятачок занят: кто-то там стоит или туда послан. */
  crowded(p: Vec2, but: Character | null = null): boolean {
    for (const g of this.guests.values()) if (g.c !== but && (dist(g.task, p) < 17 || (g.there && dist(g.c, p) < 17))) return true;
    const pl = this.ctx.player;
    return !!pl && pl.alive && dist(pl, p) < 20;
  }

  /** Место рядом с c: где встать, чтобы говорить, просить, тянуться к карману. */
  beside(c: Vec2, g: Guest): Vec2 | null {
    let best: Vec2 | null = null;
    let bestV = Infinity;
    const look = (p: Vec2) => {
      const d = dist(p, c);
      if (d < 17 || d > 62) return;
      const v = d + dist(p, g.c) * 0.1;
      if (v >= bestV || this.crowded(p, g.c)) return;
      bestV = v;
      best = { x: p.x, y: p.y };
    };
    for (const p of this.floor) look(p);
    for (const s of this.seats) if (!s.taken && !s.fallen) look(s);
    return best;
  }

  release(g: Guest): void {
    if (g.seat?.taken === g.c) g.seat.taken = null;
    g.seat = null;
  }

  /** Стул по сословию и компании: свои — за один стол, чужая банда за столом — мимо. */
  private findSeat(g: Guest): void {
    this.release(g);
    let best: BarSeat | null = null;
    let bestV = 0;
    for (const s of this.seats) {
      const w = SEAT_LIKE[g.cls][s.kind];
      if (!w || s.taken || s.fallen) continue;
      let v = w * (0.6 + this.rng.next() * 0.8);
      if (s.kind !== 'stool') {
        for (const o of this.seats) {
          if (o === s || o.fix !== s.fix || !o.taken) continue;
          if (g.c.gang >= 0 && o.taken.gang >= 0) v *= o.taken.gang === g.c.gang ? 2 : 0.5;
          // За картами одному скучно: к тому, кто уже ждёт, — охотнее.
          else v *= s.kind === 'cards' ? 1.9 : 1.35;
        }
      }
      if (v > bestV) {
        bestV = v;
        best = s;
      }
    }
    if (!best) return;
    best.taken = g.c;
    g.seat = best;
  }

  // ───────────────────────────── кто приходит ─────────────────────────────

  classOf(c: Character): GuestClass {
    if (c.gang >= 0 || c.profession === 'bandit' || c.profession === 'gang_boss' || c.profession === 'fugitive') return 'bandit';
    if (c.profession === 'thief') return 'thief';
    if (c.profession === 'outcast') return 'poor';
    const R = TAVERN.guests.rich;
    const home = this.ctx.housing?.of(c)?.at;
    if (c.loyalty >= R.loyal || c.money >= R.money || (home && c.faction === 'citizen' && this.ctx.map.districtAtWorld(home.x, home.y) === 'upper')) return 'rich';
    return c.money < TAVERN.guests.poorMoney && c.faction === 'citizen' ? 'poor' : 'worker';
  }

  /** Сколько гостей должно быть сейчас: по часу, по местам и по населению. */
  target(): number {
    if (!this.open) return 0;
    const h = this.hour();
    const k = TAVERN.crowd.find(([to]) => h < to)?.[1] ?? 1;
    let city = 0;
    for (const c of this.ctx.entities.list) if (c.alive && (c.faction === 'citizen' || c.faction === 'cwu')) city++;
    return Math.round(Math.min(TAVERN.most, this.seats.length * TAVERN.fill, city * TAVERN.share) * k);
  }

  /** Пойдёт ли житель в бар: свободен, не на смене, не спит, здоров, недавно тут не был. */
  eligible(c: Character, seated = false): boolean {
    // Кого ищут, по дороге схватят: такие сидят в баре только с начала игры.
    if (c.law.wanted && !seated) return false;
    const b = c.brain;
    if (c.isPlayer || !c.fit || !(b instanceof CitizenBrain) || c.temp || c.asleep || c.disguised) return false;
    if ((c.faction !== 'citizen' && c.faction !== 'cwu') || c.law.phase !== 'none' || c.carrying || c.cart || this.guests.has(c)) return false;
    if (c.profession && (BUSY_JOBS.has(c.profession) || STAFF_OF[c.profession])) return false;
    if (!FREE.has(b.fsm.current) || b.job || b.protest || b.partner || b.nightSleep || c.health < c.maxHealth * 0.5) return false;
    if (this.now - (this.seen.get(c.pid) ?? -1e9) < TAVERN.guests.again) return false;
    const { ctx } = this;
    if (ctx.relations?.mourning(c) || ctx.brawls.fighting(c) || ctx.underworld?.lyingLow(c)) return false;
    if (ctx.routine.enabled && c.profession && SHIFTED.has(c.profession)) {
      const h = this.hour() - ctx.routine.offset(c);
      if (h >= ROUTINE.shift9to5.from && h < ROUTINE.shift9to5.to) return false;
    }
    return !b.bedtime() && !b.districtCurfew() && (ctx.senses?.tier(c) ?? 0) < 2;
  }

  private recruit(): void {
    const G = TAVERN.guests;
    const want = this.target();
    const have: Record<GuestClass, number> = { rich: 0, bandit: 0, worker: 0, poor: 0, thief: 0 };
    let n = 0;
    for (const g of this.guests.values()) {
      if (g.staff || g.phase === 'leave') continue;
      have[g.cls]++;
      n++;
    }
    if (n >= want || this.ctx.war.curfew || this.fight.active) return;
    const pool = new Map<GuestClass, Character[]>();
    const m = this.middle;
    for (const c of this.ctx.entities.list) {
      if (dist(c, m) > G.reach || !this.eligible(c)) continue;
      const k = this.classOf(c);
      const l = pool.get(k);
      if (l) l.push(c);
      else pool.set(k, [c]);
    }
    // Каких не хватает больше всего — тех и зовём; чаще — кто ближе: из трёх случайных.
    const order = [...pool.keys()].sort((a, b) => have[a] / G.mix[a] - have[b] / G.mix[b]);
    if (!order.length) return;
    const l = pool.get(order[0])!;
    // Бойцы банд — вперёд одиночек, и чьих в зале меньше: разным бандам есть что сказать друг другу.
    const own = new Map<number, number>();
    for (const g of this.guests.values()) if (g.c.gang >= 0) own.set(g.c.gang, (own.get(g.c.gang) ?? 0) + 1);
    const cost = (c: Character) => dist(c, m) + (order[0] === 'bandit' ? (c.gang < 0 ? 2500 : (own.get(c.gang) ?? 0) * 900) : 0);
    let best = this.rng.pick(l);
    for (let i = 0; i < (order[0] === 'bandit' ? 6 : 2); i++) {
      const o = this.rng.pick(l);
      if (cost(o) < cost(best)) best = o;
    }
    this.join(best, order[0]);
  }

  private guest(c: Character, cls: GuestClass, staff: StaffId | null): Guest {
    const now = this.now;
    const g: Guest = {
      c, cls, staff, seat: null, phase: 'come', there: false, came: this.inside(c), busy: false, thirsty: false, lost: 0, fails: 0, nap: 0, drinks: 0, sips: 0, sipDrunk: 0,
      task: { x: c.x, y: c.y, look: null, pose: '', run: false, at: now }, until: Infinity, nextSip: now, nextOrder: now + 3, nextLine: now + this.rng.range(4, 14),
    };
    this.guests.set(c, g);
    return g;
  }

  /** Житель идёт в бар (seated — уже сидит там: начало игры). */
  join(c: Character, cls: GuestClass = this.classOf(c), seated = false): Guest | null {
    const b = c.brain;
    if (!(b instanceof CitizenBrain) || this.guests.has(c)) return null;
    b.leaveCrew();
    b.dropCrew();
    const G = TAVERN.guests;
    const g = this.guest(c, cls, null);
    g.until = this.now + this.rng.range(G.stay[0], G.stay[1]) + 60;
    this.stats.byClass[cls]++;
    if (seated) {
      this.findSeat(g);
      const at = g.seat ?? this.freeFloor(null) ?? this.middle;
      c.x = c.prevX = at.x;
      c.y = c.prevY = at.y;
      c.vx = c.vy = 0;
      g.came = true;
      g.phase = 'stay';
      g.until = this.now + this.rng.range(G.stayFirst[0], G.stayFirst[1]);
      this.pour(g, this.drink(this.rng.pick(TAVERN.order[cls])));
      c.drunk = this.rng.range(0.05, 0.6);
      this.home(g);
      this.stats.seeded++;
    } else {
      // Многие уже приняли по дороге.
      c.drunk = Math.max(c.drunk, this.rng.range(G.tipsy[0], G.tipsy[1]));
      this.toBar(g);
      if (this.rng.chance(0.35)) this.say(c, TAVERN.lines.come);
    }
    b.fsm.change('bar');
    return g;
  }

  /** К стойке за первой кружкой; все места у неё заняты — сразу за стол, подойдёт официант. */
  private toBar(g: Guest): void {
    const free = this.seats.filter((s) => s.kind === 'stool' && !s.taken && !s.fallen && !this.crowded(s));
    if (free.length) {
      const s = this.rng.pick(free);
      this.send(g, s, s.look);
      return;
    }
    this.home(g);
    g.thirsty = true;
  }

  /** Работников — на посты: и новых, и возрождённых. */
  private enlist(): void {
    for (const c of this.ctx.entities.list) {
      const id = c.profession ? STAFF_OF[c.profession] : undefined;
      if (!id || !c.fit || c.isPlayer || c.asleep || this.guests.has(c) || !(c.brain instanceof CitizenBrain) || c.law.phase !== 'none' || this.staffer(id)) continue;
      if (c.brain.fsm.current === 'brawl') continue;
      if (id === 'bouncer' && c.maxHealth < TAVERN.staff.bouncer.health) c.maxHealth = c.health = TAVERN.staff.bouncer.health;
      const g = this.guest(c, 'worker', id);
      g.phase = 'stay';
      this.post(g);
      c.brain.fsm.change('bar');
    }
  }

  /** Начало игры: бар уже полон — персонал на постах, гости по местам (не на глазах у игрока). */
  private seed(): void {
    this.seeded = true;
    const p = this.ctx.player;
    if (!this.open || (p && this.inside(p, 30))) return;
    for (const g of this.guests.values()) {
      const at = this.spots[g.staff!];
      if (!at) continue;
      g.c.x = g.c.prevX = at.x;
      g.c.y = g.c.prevY = at.y;
      g.came = true;
    }
    const want = Math.round(this.target() * 0.85);
    const left = { ...TAVERN.guests.mix } as Record<GuestClass, number>;
    for (const k of Object.keys(left) as GuestClass[]) left[k] = Math.max(1, Math.round(left[k] * want));
    let n = 0;
    for (const c of this.rng.shuffle(this.ctx.entities.list.filter((o) => this.eligible(o, true)))) {
      if (n >= want) break;
      const k = this.classOf(c);
      if (left[k] <= 0) continue;
      left[k]--;
      if (this.join(c, k, true)) n++;
    }
  }

  /** Гость уходит: допил, выгнали, закрыто. */
  leave(g: Guest, run = false): void {
    if (g.staff) return;
    this.release(g);
    g.phase = 'leave';
    g.busy = false;
    this.sober(g);
    this.send(g, this.spots.outside!, null, '', run);
  }

  /** Руки пусты, глаза открыты (встал, дерётся, уходит). */
  private sober(g: Guest): void {
    g.nap = 0;
    g.sips = 0;
    g.c.nap = false;
    g.c.mug = '';
  }

  /** Вычеркнуть из бара: вышел, пропал, арестован, погиб. */
  drop(g: Guest): void {
    this.release(g);
    this.sober(g);
    g.c.barPose = '';
    this.guests.delete(g.c);
    this.seen.set(g.c.pid, this.now);
    this.scenes.gone(g);
  }

  /** E игрока в баре (TavernPlayer.use); null — здесь нечего. */
  use(p: Character): BarUse | null {
    return this.player.use(p);
  }

  // ───────────────────────────── выпивка ─────────────────────────────

  drink(id: DrinkId): DrinkDef {
    return TAVERN.drinks.find((d) => d.id === id)!;
  }

  /** Налили: кружка в руке (закуску съедает сразу). */
  pour(g: Guest, d: DrinkDef): void {
    const c = g.c;
    c.hunger = Math.min(100, c.hunger + d.food);
    g.drinks++;
    g.thirsty = false;
    this.stats.drinks++;
    if (!d.mug) {
      c.drunk = Math.max(0, c.drunk + d.drunk);
      g.nextOrder = this.now + this.rng.range(4, 10);
      return;
    }
    c.mug = d.mug;
    g.sips = this.rng.int(TAVERN.gulps[0], TAVERN.gulps[1]);
    g.sipDrunk = (d.drunk * TAVERN.weak) / g.sips;
    g.nextSip = this.now + this.rng.range(1.5, 5);
  }

  /** Что закажет и хватит ли денег (null — не на что). */
  wish(g: Guest): DrinkDef | null {
    const hungry = g.c.hunger < 45;
    const d = this.drink(hungry ? 'snack' : this.rng.pick(TAVERN.order[g.cls]));
    // Нужды (systems/Needs): пьют на то, что осталось от квартплаты и запаса на еду; закуска голодному — на все.
    const needs = this.ctx.needs;
    const purse = needs?.enabled && !g.c.isPlayer ? needs.budget(g.c, hungry) : g.c.money;
    if (purse >= d.price) return d;
    const beer = this.drink('beer');
    return purse >= beer.price ? beer : null;
  }

  /** Заказ: деньги в кассу, кружка в руку. */
  sell(g: Guest, d: DrinkDef): boolean {
    if (g.c.money < d.price) return false;
    this.ctx.ledger.pay(g.c, this.till, d.price, 'bar');
    this.pour(g, d);
    this.sound('pour', g.c, 0.5);
    return true;
  }

  // ───────────────────────────── тик ─────────────────────────────

  update(dt: number): void {
    if (!this.present || !this.enabled) return;
    const now = this.now;
    if ((this.staffIn -= dt) <= 0) {
      this.staffIn = 3;
      if (this.open) this.enlist();
      if (!this.seeded && this.guests.size) this.seed();
    }
    if ((this.recruitIn -= dt) <= 0) {
      this.recruitIn = TAVERN.guests.every;
      this.recruit();
    }
    if ((this.tillIn -= dt) <= 0) {
      this.tillIn = TAVERN.till.every;
      this.settle();
    }
    const open = this.open;
    // Камин топят, пока бар открыт: разожгли к открытию, залили к закрытию; погасил игрок — до завтра.
    if (open !== this.warm) {
      this.warm = open;
      const { furnishings } = this.ctx;
      for (const o of furnishings?.near(this.middle.x, this.middle.y, Math.max(this.hall.w, this.hall.h)) ?? []) if ((o.kind === 'fireplace' || o.kind === 'lamp') && this.inside({ x: o.cx, y: o.cy })) furnishings.toggle(o, open);
    }
    this.hush();
    for (const g of [...this.guests.values()]) this.tickGuest(g, dt, now, open);
    this.scenes.update(dt);
    this.fight.update(dt);
    this.player.update(dt);
    for (const c of this.tipsy) {
      c.drunk = Math.max(0, c.drunk - (c.isPlayer ? TAVERN.player.sober : TAVERN.sober) * dt);
      if (!c.alive || c.drunk <= 0) this.tipsy.delete(c);
    }
    for (let i = this.marks.length - 1; i >= 0; i--) if (now > this.marks[i].until) this.marks.splice(i, 1);
    for (const s of this.seats) {
      if (s.fallen && now > s.fallen) s.fallen = 0;
      const t = s.taken;
      if (t && (!t.alive || (t.isPlayer ? !this.player.sitting(s) : this.guests.get(t)?.seat !== s))) s.taken = null;
    }
  }

  /** Выпил — трезвеет сам (и вне бара). */
  tip(c: Character): void {
    this.tipsy.add(c);
  }

  private tickGuest(g: Guest, dt: number, now: number, open: boolean): void {
    const c = g.c;
    const b = c.brain;
    const ph = c.law.phase;
    if (!c.alive || !(b instanceof CitizenBrain) || (ph !== 'none' && ph !== 'ordered' && ph !== 'checking')) {
      this.stats.lost++;
      return this.drop(g);
    }
    if (!g.came && this.inside(c)) {
      g.came = true;
      if (!g.staff) this.stats.came++;
    }
    if (c.drunk > 0) this.tipsy.add(c);
    // Отлёживается: после драки здоровье возвращается.
    const H = TAVERN.heal;
    if (g.came && !c.downed && c.health < c.maxHealth * H.cap && this.ctx.combat.now - c.lastHurt > H.after) c.health = Math.min(c.maxHealth * H.cap, c.health + H.perSec * dt);
    if (this.ctx.brawls.fighting(c)) {
      g.lost = 0;
      g.there = false;
      this.sober(g);
      return;
    }
    if (b.fsm.current !== 'bar') {
      g.there = false;
      if ((g.lost += dt) > TAVERN.guests.lostMax) {
        this.stats.lost++;
        this.drop(g);
      }
      return;
    }
    g.lost = 0;
    if (g.staff) {
      c.hunger = Math.max(c.hunger, 55);
      if (!open && !this.fight.active) return this.drop(g);
      return this.tickStaff(g, now);
    }
    if (g.phase === 'leave') {
      if (!g.there && this.inside(c, 34)) return;
      this.stats.left++;
      return this.drop(g);
    }
    if (g.phase === 'come' && !g.came && now - g.task.at > TAVERN.guests.comeMax) {
      this.stats.lost++;
      return this.drop(g);
    }
    if (!open && !g.busy && !this.ctx.war.curfew) {
      this.stats.closedOut++;
      return g.came ? this.leave(g) : this.drop(g);
    }
    if (g.busy) return;
    if (g.phase === 'come' && g.there) this.arrive(g, now);
    else if (g.phase === 'order') this.ordering(g, now);
    else if (g.phase === 'stay') this.sitting(g, dt, now);
  }

  /** Дошёл: у стойки — заказ, у своего места — сел. */
  private arrive(g: Guest, now: number): void {
    if (!g.seat && this.barman && this.wish(g)) {
      g.phase = 'order';
      g.nextOrder = now + this.rng.range(TAVERN.orderTime[0], TAVERN.orderTime[1]);
      this.say(g.c, TAVERN.lines.order[g.cls]);
      return;
    }
    g.phase = 'stay';
    this.home(g);
  }

  private ordering(g: Guest, now: number): void {
    if (now < g.nextOrder) return;
    const d = this.wish(g);
    const bm = this.barman;
    if (d && bm && this.sell(g, d) && this.rng.chance(0.5)) this.say(bm.c, TAVERN.lines.barmanServe, { n: d.price }, 1.8);
    g.phase = 'stay';
    this.home(g);
  }

  private sitting(g: Guest, dt: number, now: number): void {
    const c = g.c;
    if (g.nap) {
      if (now <= g.nap && !this.fight.active) return;
      g.nap = 0;
      c.nap = false;
      c.drunk *= 0.5;
    }
    if (!g.there) return;
    if (now > g.until && !this.ctx.war.curfew && !this.fight.active && this.ctx.talk.mayLeave(c, g.until)) {
      if (this.rng.chance(0.6)) this.say(c, TAVERN.lines.leave);
      return this.leave(g);
    }
    // Глоток; кружка пуста — ждёт официанта.
    if (g.sips > 0 && now >= g.nextSip) {
      g.nextSip = now + this.rng.range(TAVERN.sip[0], TAVERN.sip[1]);
      c.sipAt = now;
      c.drunk = Math.min(1, c.drunk + g.sipDrunk);
      if (--g.sips <= 0) {
        c.mug = '';
        g.nextOrder = now + this.rng.range(2, 12);
      }
    } else if (g.sips <= 0 && !g.thirsty && now >= g.nextOrder) {
      g.nextOrder = now + 15;
      g.thirsty = !!this.wish(g);
    }
    const N = TAVERN.nap;
    if (c.drunk > N.from && g.seat && this.rng.chance((N.chance / 60) * dt)) {
      this.sober(g);
      g.nap = now + this.rng.range(N.time[0], N.time[1]);
      c.nap = true;
      this.stats.naps++;
      return;
    }
    if (now < g.nextLine) return;
    g.nextLine = now + this.rng.range(7, 18);
    if (this.hushed || (c.speech && c.speech.until > now) || this.ctx.talk.busy(c)) return;
    const mate = g.seat ? this.seats.find((s) => s !== g.seat && s.fix === g.seat!.fix && s.taken && !s.taken.isPlayer && dist(s, c) < 80)?.taken ?? null : null;
    const r = this.rng.next();
    if (c.drunk > 0.45 && r < 0.45) this.say(c, TAVERN.lines.drunk);
    else if (mate && r < 0.75 && this.guests.get(mate)?.there && !this.guests.get(mate)!.nap && this.ctx.talk.converse(c, mate, 'bench')) return;
    else this.say(c, TAVERN.lines.chat[g.cls]);
  }

  // ───────────────────────────── персонал ─────────────────────────────

  private tickStaff(g: Guest, now: number): void {
    if (g.busy) return;
    const S = TAVERN.staff;
    const c = g.c;
    if (!g.there && now - g.task.at > 60) this.post(g);
    if (now >= g.nextLine && g.there) {
      g.nextLine = now + this.rng.range(S.lineEvery[0], S.lineEvery[1]);
      if (!this.hushed && !this.fight.active && this.rng.chance(0.6)) this.say(c, TAVERN.lines[g.staff!], {}, 2.2);
    }
    if (g.staff === 'barman') this.pourer(g, now);
    else if (g.staff === 'waiter' && !this.fight.active && g.there && now >= g.nextOrder) this.carrier(g, now);
  }

  /** Бармен: к тому, кто ждёт у стойки, вдоль неё; никто не ждёт — протирает то тут, то там. */
  private pourer(g: Guest, now: number): void {
    if (now < g.nextOrder || !this.aisle.length) return;
    const W = TAVERN.staff.barman.wipe;
    let who: Vec2 | null = null;
    for (const o of this.guests.values()) if (o.phase === 'order') who = o.c;
    g.nextOrder = now + (who ? 1.5 : this.rng.range(W[0], W[1]));
    const to = who ?? this.rng.pick(this.aisle);
    const best = this.aisle.reduce((a, b) => (dist(b, to) < dist(a, to) ? b : a));
    if (dist(best, g.c) < 14) return;
    const f = this.counter!.face;
    this.send(g, best, { x: best.x + f.x * 40, y: best.y + f.y * 40 }, 'wipe');
  }

  /** Официант: взял у стойки — отнёс тому, кто ждёт, — назад. */
  private carrier(g: Guest, now: number): void {
    const S = TAVERN.staff.waiter;
    const c = g.c;
    const t = this.tray;
    if (t) {
      this.tray = null;
      c.mug = '';
      if (this.guests.get(t.to.c) === t.to && t.to.phase === 'stay' && !t.to.busy && dist(t.to.c, c) < 70 && this.sell(t.to, t.d)) this.say(c, TAVERN.lines.barmanServe, { n: t.d.price }, 1.5);
      g.nextOrder = now + this.rng.range(S.pause[0], S.pause[1]);
      return;
    }
    if (dist(c, this.spots.waiter!) > 24) {
      this.post(g);
      return;
    }
    g.nextOrder = now + this.rng.range(S.every[0], S.every[1]) * 0.5;
    if (!this.barman) return;
    const wait = [...this.guests.values()].filter((o) => o.thirsty && o.there && !o.busy && !o.nap && o.phase === 'stay');
    if (!wait.length) return;
    const to = this.rng.pick(wait);
    to.thirsty = false;
    const d = this.wish(to);
    const at = this.beside(to.c, g);
    if (!d || !at) return;
    this.tray = { to, d };
    c.mug = d.mug || 'glass';
    g.nextOrder = now;
    this.send(g, at, to.c);
  }

  /** Стража в зале — все притихли; ушла — выдохнули. */
  private hush(): void {
    if (!this.guests.size) return;
    let cops = false;
    const m = this.middle;
    for (const o of this.ctx.entities.near(m.x, m.y, Math.max(this.hall.w, this.hall.h) / 2 + 30, near)) if (o.alive && FACTIONS[o.faction].authority && !o.disguised && this.inside(o)) cops = true;
    // Мелькнул на пороге — не повод; ушёл — выдыхают не сразу.
    if (cops === this.hushed) this.hushAt = this.now;
    if (this.now - this.hushAt < (cops ? TAVERN.hush.in : TAVERN.hush.out)) return;
    this.hushed = cops;
    const some = [...this.guests.values()].filter((g) => g.there && !g.staff && !g.nap);
    for (const g of this.rng.shuffle(some).slice(0, 2)) this.say(g.c, cops ? TAVERN.lines.hush : TAVERN.lines.hushEnd);
    if (cops) this.scenes.cancelAll();
  }

  get quiet(): boolean {
    return this.hushed;
  }

  /** Где играет музыка: музыкант на месте, драки и стражи нет; null — тихо. */
  get music(): Vec2 | null {
    if (!this.present || this.hushed || this.fight.active) return null;
    const g = this.staffer('musician');
    return g && g.there && !g.busy && g.c.fit ? g.c : null;
  }

  /** Гомон зала, 0..1. */
  get hubbub(): number {
    let n = 0;
    for (const g of this.guests.values()) if (g.came) n++;
    return Math.min(1, n / 18) * (this.hushed ? 0.15 : this.fight.active ? 1 : 0.75);
  }

  /** Излишек кассы: поставщику, на жалованье, «за крышу», в казну — деньги остаются в городе. */
  private settle(): void {
    const T = TAVERN.till;
    const { ledger, gangs, map } = this.ctx;
    const extra = Math.floor(this.till.money - T.float);
    if (extra < 5) return;
    ledger.pay(this.till, ledger.cwu, Math.floor(extra * T.supply), 'wholesale');
    ledger.pay(this.till, ledger.treasury, Math.floor(extra * T.tax), 'shopTax');
    const staff = [...this.guests.values()].filter((g) => g.staff);
    for (const g of staff) ledger.pay(this.till, g.c, Math.floor((extra * T.wages) / staff.length), 'wage');
    const list = gangs?.gangs ?? [];
    if (!list.length) return;
    const out = this.spots.outside!;
    const z = map.zoneAtWorld(out.x, out.y);
    const roof = (z && gangs.turfOf(z.id)) || list[map.seed % list.length];
    ledger.pay(this.till, gangs.purse(roof), Math.floor(extra * T.racket), 'racket');
  }
}
