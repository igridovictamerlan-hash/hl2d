/** Описание системы — docs/precinct.md. */
import type { AiContext } from '../ai/AiContext';
import { CpBrain } from '../ai/brains/CpBrain';
import { Deployment } from './Deployment';
import type { DrillTask, Stand } from '../ai/drillStep';
import type { Vec2 } from '../core/math';
import type { Rng } from '../core/rng';
import type { Character } from '../entities/Character';
import { fightSkill } from '../entities/martial';
import { PRECINCT, type PlanSide, type PrecinctPostDef } from '../config/precinct';
import { STAFFING } from '../config/staffing';
import type { CpUnitId } from '../config/factions';
import type { Poi } from '../world/GameMap';

export interface Area { x: number; y: number; w: number; h: number }

/** Груша: где висит, место перед ней; когда и откуда её ударили (качается). */
export interface Bag { at: Vec2; spot: Stand; hitAt: number; ang: number }
export interface Lane { spot: Stand; target: Vec2 }
/** Пост участка на карте. */
export interface PrecinctPost extends PrecinctPostDef { x: number; y: number; facing: number }

/** Посетитель: ждёт на скамье (wait), у окна дежурного (talk), в комнате заявлений (report). */
export interface Visit {
  stage: 'come' | 'wait' | 'talk' | 'report';
  bench: number;
  window: number;
  since: number;
  until: number;
  asked: boolean;
}

export type PrecinctSession = 'drill' | 'briefing';
type Exercise = 'spar' | 'bag' | 'course' | 'range' | 'run';

interface Trainee { c: Character; at: Exercise; k: number }

const SIDE: Record<PlanSide, number> = { E: 0, S: Math.PI / 2, W: Math.PI, N: -Math.PI / 2 };
const near: Character[] = [];

/**
 * Управа как участок ВС: места по чертежу (на карте здание может стоять и фасадом на север), развод смены, тренировка на
 * плацу и в тире, брифинг в зале, приём задержанных у стойки и посетители в приёмной. Кто что делает на занятии — task
 * (исполняет ai/drillStep.ts в состоянии drill мозга ВС). Нет такого здания (тесный город старых тестов) — present false.
 */
export class Precinct {
  readonly present: boolean;
  /** Куда смотрит фасад. */
  readonly face: 'N' | 'S' = 'S';
  readonly rect: Area | null = null;
  readonly posts: PrecinctPost[] = [];
  readonly bags: Bag[] = [];
  readonly lanes: Lane[] = [];
  readonly mats: Vec2[] = [];
  readonly course: Vec2[] = [];
  readonly track: Vec2[] = [];
  readonly seats: Stand[] = [];
  readonly backRow: Stand[] = [];
  readonly windows: Stand[] = [];
  readonly benches: Stand[] = [];
  readonly desks: Stand[] = [];
  readonly booking: Stand | null = null;
  readonly armory: Area | null = null;
  readonly visits = new Map<Character, Visit>();
  readonly stats = { drills: 0, briefings: 0, attended: 0, booked: 0, visits: 0, reports: 0, shots: 0, hits: 0 };
  private readonly rng: Rng;
  private readonly stops: Vec2[] = [];
  private stop = 0;
  private nextStop = 0;
  session: { kind: PrecinctSession; officer: Character | null; since: number; until: number; swapped: boolean; crew: Trainee[]; started: boolean } | null = null;
  private nextBriefing = Infinity;
  private nextLine = 0;
  private readonly booked = new WeakSet<Character>();
  private clerkOf: { c: Character; until: number } | null = null;
  private nextVisit = 0;
  private readonly visited = new WeakMap<Character, number>();
  /** Игрок в тире и у груши: счёт выстрелов, последний засчитанный удар. */
  private score = { shots: 0, hits: 0 };
  private readonly seen = new WeakSet<object>();
  private lastPunch: object | null = null;
  private capped = false;
  enabled = true;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x9ec1c7);
    const { map } = ctx;
    const P = map.poisOf('nexus')[0];
    this.present = !!P;
    if (!P) return;
    const ts = map.tileSize;
    this.face = P.face === 'N' ? 'N' : 'S';
    this.rect = { x: P.x * ts, y: P.y * ts, w: P.w! * ts, h: P.h! * ts };
    for (const d of PRECINCT.posts) {
      const s = this.stand(d.at, d.face);
      if (s) this.posts.push({ ...d, x: s.x, y: s.y, facing: s.facing });
    }
    const centre = (p: Poi): Vec2 => ({ x: (p.x + 0.5) * ts, y: (p.y + 0.5) * ts });
    const walk = (list: readonly (readonly [number, number])[], out: Vec2[]) => {
      for (const p of list) {
        const s = this.stand(p, 'S');
        if (s) out.push({ x: s.x, y: s.y });
      }
    };
    for (const p of map.poisOf('nexus_bag')) {
      const at = centre(p);
      const s = this.stand([this.plan(at)[0] + 1.7, this.plan(at)[1] + 0.5], 'W');
      if (s) this.bags.push({ at, spot: { ...s, facing: Math.atan2(at.y - s.y, at.x - s.x) }, hitAt: -1e9, ang: 0 });
    }
    const targets = map.poisOf('nexus_target').map(centre);
    for (const p of map.poisOf('nexus_lane')) {
      const c = this.plan(centre(p));
      const s = this.stand([c[0] + 0.5, c[1] + 0.5], 'N');
      const t = s && targets.reduce<Vec2 | null>((a, q) => (!a || Math.abs(q.x - s.x) < Math.abs(a.x - s.x) ? q : a), null);
      if (s && t) this.lanes.push({ spot: { ...s, facing: Math.atan2(t.y - s.y, t.x - s.x) }, target: t });
    }
    for (const m of PRECINCT.drill.mats) this.mats.push(this.at(m[0], m[1]));
    walk(PRECINCT.drill.course, this.course);
    walk(PRECINCT.drill.track, this.track);
    walk(PRECINCT.patrol.stops, this.stops);
    const B = PRECINCT.briefing;
    for (const p of B.seats) this.seats.push(this.exact(p, 'N'));
    for (const p of B.back) this.backRow.push(this.exact(p, 'N'));
    const V = PRECINCT.visits;
    for (const p of V.windows) this.windows.push(this.exact(p, 'N'));
    for (const [x, y] of V.benches) this.benches.push(this.exact([x, y], x > 60 ? 'W' : 'N'));
    for (const p of PRECINCT.desks) this.desks.push(this.exact(p, 'N'));
    this.booking = this.stand(PRECINCT.booking.spot, 'N');
    const a = map.poisOf('nexus_armory')[0];
    if (a) this.armory = { x: a.x * ts, y: a.y * ts, w: a.w! * ts, h: a.h! * ts };
    this.nextBriefing = B.first + this.rng.range(0, 60);
  }

  // ───────────────────────────── чертёж ↔ карта ─────────────────────────────

  /** Точка чертежа (клетки, фасад внизу) → px мира. */
  at(x: number, y: number): Vec2 {
    const r = this.rect!;
    const ts = this.ctx.map.tileSize;
    return this.face === 'S' ? { x: r.x + x * ts, y: r.y + y * ts } : { x: r.x + r.w - x * ts, y: r.y + r.h - y * ts };
  }

  /** px мира → клетки чертежа. */
  plan(p: Vec2): [number, number] {
    const r = this.rect!;
    const ts = this.ctx.map.tileSize;
    return this.face === 'S' ? [(p.x - r.x) / ts, (p.y - r.y) / ts] : [(r.x + r.w - p.x) / ts, (r.y + r.h - p.y) / ts];
  }

  turn(side: PlanSide): number {
    const a = SIDE[side];
    return this.face === 'S' ? a : Math.atan2(-Math.sin(a), -Math.cos(a));
  }

  private exact(p: readonly [number, number], side: PlanSide): Stand {
    return { ...this.at(p[0], p[1]), facing: this.turn(side) };
  }

  /** Место на ближайшем проходимом якоре. */
  private stand(p: readonly [number, number], side: PlanSide): Stand | null {
    const { nav } = this.ctx;
    const q = this.at(p[0], p[1]);
    const a = nav.nearestWalkable(q.x, q.y, 3);
    return a >= 0 ? { x: nav.worldX(a), y: nav.worldY(a), facing: this.turn(side) } : null;
  }

  // ───────────────────────────── служба ─────────────────────────────

  private get now(): number {
    return this.ctx.law.now;
  }

  /** Занятия и приём — днём; распорядок выключен (тесты) — всегда. */
  private within(hours: readonly [number, number]): boolean {
    const r = this.ctx.routine;
    if (!r?.enabled) return true;
    const h = r.hour();
    return h >= hours[0] && h < hours[1];
  }

  /** Зелёный код и день — можно собирать смену. */
  get calm(): boolean {
    return this.present && this.enabled && this.ctx.war.code === 'green' && this.within(PRECINCT.hours);
  }

  /**
   * Свободная смена: бойцы группы реагирования из казармы (не те, что у ворот), патрульные и наряды рекрутов не дальше reach
   * px, ближние — первыми.
   */
  pool(max: number, reach: number = PRECINCT.formation.reach): Character[] {
    const { ctx } = this;
    const F = PRECINCT.formation;
    const yard = this.at(F.at[0], F.at[1]);
    const far = (c: Character): number => Math.hypot(c.x - yard.x, c.y - yard.y);
    const home: Character[] = [];
    const street: Character[] = [];
    for (const c of ctx.entities.list) {
      const b = c.brain;
      if (!c.alive || c.isPlayer || !c.fit || c.faction !== 'cp' || c.cadet || c.asleep || !(b instanceof CpBrain) || b.drill || b.formation) continue;
      if (b.duty === 'swat') {
        if (b.dutySit && b.fsm.current === 'duty' && !b.gunner.target) home.push(c);
      } else if ((c.division === 'pcu' || c.division === 'su') && b.duty !== 'officer' && far(c) < reach && (b.canForm || (Deployment.roams(c) && b.fsm.current === 'guard' && !b.rally && !b.target))) street.push(c);
    }
    street.sort((a, b) => far(a) - far(b));
    return [...home, ...street.slice(0, F.patrols)].slice(0, max);
  }

  /** Места строя на n человек: шеренги лицом к офицеру, каждая по центру. */
  ranks(n: number): { ranks: Stand[]; officer: Stand } {
    const F = PRECINCT.formation;
    const ranks: Stand[] = [];
    for (let k = 0; k < n; k++) {
      const row = Math.floor(k / F.cols);
      const inRow = Math.min(F.cols, n - row * F.cols);
      ranks.push(this.exact([F.at[0] + ((k % F.cols) - (inRow - 1) / 2) * F.gap, F.at[1] + row * F.gap], 'N'));
    }
    return { ranks, officer: this.exact(F.officer, 'S') };
  }

  /** Строй распущен (Security) — тренировка: кому куда. false — занятия не будет. */
  startDrill(members: readonly Character[], officer: Character): boolean {
    if (!this.calm || this.session) return false;
    const crew = members.filter((c) => c.alive && c.fit && !c.isPlayer && c.brain instanceof CpBrain);
    if (crew.length < 2) return false;
    const D = PRECINCT.drill;
    this.session = { kind: 'drill', officer, since: this.now, until: this.now + D.time + D.gather, swapped: false, crew: this.share(crew), started: false };
    this.stats.drills++;
    this.stats.attended += crew.length;
    officer.say(this.rng.pick(PRECINCT.lines.drill), this.now, 3);
    this.send();
    return true;
  }

  /** Разложить по снарядам: пара на ковёр, груша, тир, ещё пара, полоса, остальные — бег. */
  private share(crew: readonly Character[]): Trainee[] {
    const plan: [Exercise, number][] = [];
    const add = (at: Exercise, k: number, room: number) => { if (room > 0) plan.push([at, k]); };
    add('spar', 0, this.mats.length); add('spar', 1, this.mats.length);
    for (let k = 0; k < Math.max(this.bags.length, this.lanes.length); k++) {
      add('bag', k, this.bags.length - k);
      add('range', k, this.lanes.length - k);
    }
    add('spar', 2, this.mats.length - 1); add('spar', 3, this.mats.length - 1);
    for (let k = 0; k < 3; k++) add('course', k, this.course.length);
    for (let k = plan.length; k < crew.length; k++) plan.push(['run', k]);
    const out = crew.map((c, k): Trainee => ({ c, at: plan[k][0], k: plan[k][1] }));
    // На ковре остался один — ему груша или бег.
    for (const t of out) if (t.at === 'spar' && !out.some((o) => o !== t && o.at === 'spar' && (o.k ^ 1) === t.k)) t.at = 'run';
    return out;
  }

  /** Задание бойца занятия. */
  private taskOf(t: Trainee): DrillTask {
    const D = PRECINCT.drill;
    switch (t.at) {
      case 'spar': {
        const m = this.mats[t.k >> 1];
        const s = this.session!.crew.find((o) => o.at === 'spar' && o.k === (t.k ^ 1));
        const side = t.k & 1 ? 1 : -1;
        const x = m.x + side * D.apart * this.ctx.map.tileSize;
        return { kind: 'spar', x, y: m.y, facing: side > 0 ? Math.PI : 0, foe: s?.c ?? null };
      }
      case 'bag': return { kind: 'bag', ...this.bags[t.k].spot, bag: this.bags[t.k] };
      case 'range': return { kind: 'shoot', ...this.lanes[t.k].spot, target: this.lanes[t.k].target, left: D.range.shots };
      case 'course': return { kind: 'run', path: this.course, start: t.k * 5, course: true };
      default: return { kind: 'run', path: this.track, start: t.k, course: false };
    }
  }

  private send(): void {
    const S = this.session;
    if (!S) return;
    for (const t of S.crew) (t.c.brain as CpBrain).startDrill(this.taskOf(t));
    if (S.officer?.brain instanceof CpBrain) S.officer.brain.startDrill({ kind: 'stand', ...this.exact(PRECINCT.drill.lead, 'S'), sit: false });
  }

  /** Брифинг: свободную смену — в зал, офицер — у доски. */
  startBriefing(): boolean {
    const B = PRECINCT.briefing;
    if (!this.calm || this.session || !this.seats.length || this.ctx.security.formation) return false;
    const officer = this.ctx.security.units('officer').find((o) => (o.brain as CpBrain).fsm.current === 'duty') ?? null;
    if (!officer) return false;
    const crew = this.pool(B.max, B.reach);
    if (crew.length < B.min) return false;
    const places = [...this.seats, ...this.backRow];
    this.session = { kind: 'briefing', officer, since: this.now, until: this.now + B.gather + B.time, swapped: false, started: false, crew: crew.map((c, k) => ({ c, at: 'run', k })) };
    this.stats.briefings++;
    this.stats.attended += crew.length;
    crew.forEach((c, k) => (c.brain as CpBrain).startDrill({ kind: 'stand', ...places[k % places.length], sit: k < this.seats.length }));
    (officer.brain as CpBrain).startDrill({ kind: 'stand', ...this.exact(B.lectern, 'S'), sit: false });
    officer.say(this.rng.pick(PRECINCT.lines.briefingCall), this.now, 3);
    this.ctx.law.log(`${officer.name}: свободной смене — брифинг в Управе.`, 'radio');
    return true;
  }

  private endSession(done: boolean): void {
    const S = this.session;
    if (!S) return;
    this.session = null;
    const L = PRECINCT.lines;
    if (done && S.officer?.alive) S.officer.say(this.rng.pick(S.kind === 'drill' ? L.drillEnd : L.briefingEnd), this.now, 3);
    const stayed = S.crew.filter((t) => t.c.alive && t.c.brain instanceof CpBrain && t.c.brain.drill).map((t) => t.c);
    if (done) {
      for (const c of stayed) this.ctx.staffing?.merit(c, S.kind === 'drill' ? PRECINCT.drill.merit : STAFFING.merit.formation);
      if (S.kind === 'briefing') this.ctx.beats?.brief(stayed, S.officer);
    }
    for (const c of [...S.crew.map((t) => t.c), S.officer]) if (c?.brain instanceof CpBrain) c.brain.endDrill();
  }

  private updateSession(now: number, dt: number): void {
    const S = this.session;
    if (!S) return;
    // Тревога, офицер ушёл в бой, занимающихся почти не осталось — занятие сорвано.
    S.crew = S.crew.filter((t) => t.c.alive && t.c.brain instanceof CpBrain && t.c.brain.drill !== null);
    const lead = S.officer?.alive && S.officer.brain instanceof CpBrain && S.officer.brain.drill !== null;
    if (this.ctx.war.code !== 'green' || !lead || S.crew.length < 2) return this.endSession(false);
    const wait = S.kind === 'drill' ? PRECINCT.drill.gather : PRECINCT.briefing.gather;
    if (!S.started) {
      const ready = S.crew.filter((t) => (t.c.brain as CpBrain).drillReady).length;
      if (ready < S.crew.length && now - S.since < wait) return;
      S.started = true;
      S.until = now + (S.kind === 'drill' ? PRECINCT.drill.time : PRECINCT.briefing.time);
      this.nextLine = now;
    }
    const L = PRECINCT.lines;
    if (now >= this.nextLine) {
      this.nextLine = now + PRECINCT.briefing.lineEvery + this.rng.range(0, 3);
      S.officer!.say(this.rng.pick(S.kind === 'drill' ? L.drillLead : L.briefing), now, 3.5);
    }
    if (S.kind === 'drill') {
      const T = PRECINCT.drill.learn;
      for (const t of S.crew) if ((t.c.brain as CpBrain).drillReady && t.at !== 'range') this.ctx.combat.melee.train(t.c, (T[t.at] * dt) / 60, T.top);
      if (!S.swapped && now > S.until - PRECINCT.drill.time / 2) {
        // Половина времени — группы меняются снарядами.
        S.swapped = true;
        const order = S.crew.map((t) => t.c);
        order.push(...order.splice(0, Math.min(4, order.length - 1)));
        S.crew = this.share(order);
        S.officer!.say(this.rng.pick(L.swap), now, 2.5);
        this.send();
      }
    }
    if (now >= S.until) this.endSession(true);
  }

  /** Груша получила удар (NPC на занятии, игрок). */
  punched(bag: Bag, by: Character): void {
    bag.hitAt = this.now;
    bag.ang = Math.atan2(bag.at.y - by.y, bag.at.x - by.x);
  }

  // ───────────────────────────── приём задержанных ─────────────────────────────

  /** Перед камерой КПЗ — к стойке: снимок, отпечатки, обыск. */
  needsBooking(c: Character): boolean {
    return this.present && this.enabled && !!this.booking && !this.booked.has(c) && this.ctx.war.code !== 'red';
  }

  /** Стойка свободна (или занята этим же задержанным). */
  deskFree(c: Character): boolean {
    const k = this.clerkOf;
    return !k || k.c === c || !k.c.alive || this.now > k.until;
  }

  holdDesk(c: Character): void {
    this.clerkOf = { c, until: this.now + 1.5 };
  }

  /** Оформлен: изъятое — на полки; отсидит — в следующий раз снова к стойке. */
  book(c: Character, by: Character | null): void {
    if (this.booked.has(c)) return;
    this.booked.add(c);
    this.clerkOf = null;
    this.stats.booked++;
    this.ctx.law.confiscate(c);
    by?.say(this.rng.pick(PRECINCT.lines.booked), this.now, 2);
    if (c.isPlayer) this.ctx.bus.emit('log', { text: PRECINCT.lines.bookedPlayer, kind: 'law' });
  }

  unbook(c: Character): void {
    this.booked.delete(c);
  }

  // ───────────────────────────── посетители ─────────────────────────────

  get open(): boolean {
    return this.present && this.enabled && this.windows.length > 0 && !this.ctx.war.curfew && this.ctx.war.code !== 'red' && this.within(PRECINCT.visits.hours);
  }

  /** Горожанину пора в Управу (по случаю): место есть, живёт не за тридевять земель, давно не был. */
  wantsVisit(c: Character): Visit | null {
    const V = PRECINCT.visits;
    const now = this.now;
    if (!this.open || now < this.nextVisit || this.visits.size >= V.max || c.isPlayer || c.law.phase !== 'none' || c.law.wanted || c.carrying) return null;
    if (now - (this.visited.get(c) ?? -1e9) < V.again) return null;
    const w = this.windows[0];
    if (Math.hypot(c.x - w.x, c.y - w.y) > V.reach) return null;
    this.nextVisit = now + V.each;
    this.visited.set(c, now);
    const v: Visit = { stage: 'come', bench: -1, window: -1, since: now, until: now + V.giveUp, asked: false };
    this.visits.set(c, v);
    this.stats.visits++;
    this.seat(v);
    return v;
  }

  /** Окно свободно — к нему, иначе — на скамью. */
  private seat(v: Visit): void {
    const used = [...this.visits.values()].filter((o) => o !== v);
    if (v.window < 0) v.window = this.windows.findIndex((_, k) => !used.some((o) => o.window === k));
    if (v.window < 0 && v.bench < 0) v.bench = this.benches.findIndex((_, k) => !used.some((o) => o.bench === k));
    if (v.window >= 0) v.bench = -1;
  }

  /** Куда посетителю сейчас (место и поза). */
  visitSpot(v: Visit): { at: Stand; sit: boolean } {
    if (v.stage === 'report') return { at: this.exact(PRECINCT.visits.guest, 'N'), sit: false };
    if (v.window >= 0) return { at: this.windows[v.window], sit: false };
    if (v.bench >= 0) return { at: this.benches[v.bench], sit: true };
    return { at: { ...this.windows[0], ...this.at(51, 36) }, sit: false };
  }

  /** Посетитель на месте: разговор с дежурным, потом — домой или в комнату заявлений. false — визит окончен. */
  visitStep(c: Character, v: Visit, atSpot: boolean): boolean {
    const V = PRECINCT.visits;
    const L = PRECINCT.lines;
    const now = this.now;
    if (!this.open || c.law.phase !== 'none') return false;
    if (v.stage === 'come' || v.stage === 'wait') {
      if (now > v.until) return false;
      if (v.window < 0) this.seat(v);
      if (!atSpot) return true;
      if (v.window < 0) {
        if (v.stage === 'come') {
          v.stage = 'wait';
          v.until = now + V.patience;
        }
        if (this.rng.chance(0.002)) c.say(this.rng.pick(L.wait), now, 2.5);
        return true;
      }
      v.stage = 'talk';
      v.since = now;
      v.until = now + this.rng.range(V.talk[0], V.talk[1]);
      this.clerk(v.window)?.say(this.rng.pick(L.clerk), now, 2);
      return true;
    }
    if (!atSpot) return now < v.until + V.giveUp;
    if (!v.asked && now > v.since + 2.2) {
      v.asked = true;
      if (v.stage === 'talk') c.say(this.rng.pick(L.visit), now, 2.6);
    }
    if (now < v.until) return true;
    if (v.stage === 'talk') {
      this.clerk(v.window)?.say(this.rng.pick(L.answer), now, 2.2);
      const busy = [...this.visits.values()].some((o) => o !== v && o.stage === 'report');
      if (!busy && this.rng.chance(V.report)) {
        v.stage = 'report';
        v.window = -1;
        v.since = now;
        v.until = now + this.rng.range(V.sit[0], V.sit[1]);
        this.stats.reports++;
        return true;
      }
    }
    if (this.rng.chance(0.5)) c.say(this.rng.pick(L.leave), now, 2.4);
    return false;
  }

  endVisit(c: Character): void {
    this.visits.delete(c);
  }

  /** Дежурный у окна k. */
  clerk(k: number): Character | null {
    const w = this.windows[k];
    if (!w) return null;
    for (const o of this.ctx.entities.near(w.x, w.y, 70, near)) if (o.alive && !o.downed && o.role?.precinct === 'clerk' && Math.hypot(o.x - w.x, o.y - w.y) < 70) return o;
    return null;
  }

  /** Комната заявлений ждёт инспектора: там посетитель. */
  get reporting(): boolean {
    for (const v of this.visits.values()) if (v.stage === 'report') return true;
    return false;
  }

  /** Рабочее место инспектора: заявление принимают — в комнату заявлений, иначе — стол следствия. */
  deskFor(c: Character): Stand | null {
    if (!this.present) return null;
    const list = this.reporting ? [this.exact(PRECINCT.visits.clerk, 'S')] : this.desks;
    return list.find((d) => !this.ctx.entities.near(d.x, d.y, 24, near).some((o) => o !== c && o.alive && Math.hypot(o.x - d.x, o.y - d.y) < 20)) ?? null;
  }

  // ───────────────────────────── игрок ─────────────────────────────

  /** Ближнее окно дежурного (для явки с повинной, заявлений и аптечки) или null. */
  windowNear(p: Vec2, reach: number = PRECINCT.use.window): Vec2 | null {
    if (!this.present) return null;
    let best: Vec2 | null = null;
    let bd = reach;
    for (const q of this.ctx.map.poisOf('nexus_counter')) {
      const ts = this.ctx.map.tileSize;
      const at = { x: (q.x + 0.5) * ts, y: (q.y + 0.5) * ts };
      const d = Math.hypot(at.x - p.x, at.y - p.y);
      if (d < bd) {
        bd = d;
        best = at;
      }
    }
    return best;
  }

  bagNear(p: Vec2): Bag | null {
    return this.bags.find((b) => Math.hypot(b.at.x - p.x, b.at.y - p.y) < PRECINCT.use.bag) ?? null;
  }

  laneNear(p: Vec2): Lane | null {
    return this.lanes.find((l) => Math.hypot(l.spot.x - p.x, l.spot.y - p.y) < PRECINCT.use.lane) ?? null;
  }

  /** Игрок бьёт грушу — учится; стреляет с рубежа — счёт попаданий. */
  private updatePlayer(p: Character | null): void {
    if (!p?.alive) return;
    const a = p.melee.attack;
    if (a && a.done && !a.broken && a !== this.lastPunch) {
      this.lastPunch = a;
      const b = a.style === 'fists' ? this.bagNear(p) : null;
      if (b && Math.cos(p.facing) * (b.at.x - p.x) + Math.sin(p.facing) * (b.at.y - p.y) > 0) {
        this.punched(b, p);
        const T = PRECINCT.drill.learn;
        const was = fightSkill(p).level;
        this.ctx.combat.melee.train(p, a.strike.heavy ? T.hit * 1.8 : T.hit, T.topPlayer);
        const fx = this.ctx.combat.emit('block', b.at.x, b.at.y, b.ang, null, p);
        fx.style = 'fists';
        fx.heavy = !!a.strike.heavy;
        if (fightSkill(p).level === was && !this.capped) {
          this.capped = true;
          this.ctx.bus.emit('log', { text: PRECINCT.lines.bagCap, kind: 'world' });
        }
      }
    }
    if (!this.laneNear(p)) return;
    for (const b of this.ctx.combat.bullets) {
      if (b.shooter !== p || this.seen.has(b)) continue;
      this.seen.add(b);
      this.score.shots++;
      if (this.hits(b)) this.score.hits++;
      if (this.score.shots >= 10) {
        this.ctx.bus.emit('log', { text: PRECINCT.lines.rangeScore.replace('{hits}', String(this.score.hits)).replace('{shots}', String(this.score.shots)), kind: 'world' });
        if (p.faction === 'cp') this.ctx.staffing?.merit(p, this.score.hits >= 8 ? 1 : 0);
        this.score = { shots: 0, hits: 0 };
      }
    }
  }

  /** Прошла ли пуля у мишени тира. */
  hits(b: { ox: number; oy: number; dx: number; dy: number; end: number }): boolean {
    for (const l of this.lanes) {
      const px = l.target.x - b.ox;
      const py = l.target.y - b.oy;
      const along = px * b.dx + py * b.dy;
      if (along > 0 && b.end >= along - 20 && Math.abs(px * b.dy - py * b.dx) <= PRECINCT.drill.range.hit) return true;
    }
    return false;
  }

  // ───────────────────────────── ход ─────────────────────────────

  /** Состав постов: у места — юнит этого поста (Population, Staffing). */
  unitsOf(id: PrecinctPostDef['id']): CpUnitId[] {
    return this.posts.filter((p) => p.id === id).map((p) => p.unit);
  }

  /** Пеший патруль: вдоль баррикад от остановки к остановке. */
  private updatePatrol(now: number): void {
    if (now < this.nextStop || this.stops.length < 2) return;
    const P = PRECINCT.patrol;
    this.nextStop = now + this.rng.range(P.stay[0], P.stay[1]) + 9;
    this.stop = (this.stop + 1) % (this.stops.length * 2 - 2);
    const k = this.stop < this.stops.length ? this.stop : this.stops.length * 2 - 2 - this.stop;
    const s = this.stops[k];
    const out = this.turn('S');
    let i = 0;
    for (const c of this.ctx.entities.list) {
      if (c.role?.precinct !== 'patrol' || !c.alive || c.isPlayer || !(c.brain instanceof CpBrain) || c.brain.duty !== 'post' || c.brain.rally) continue;
      const a = this.ctx.nav.nearestWalkable(s.x + i * P.gap * this.ctx.map.tileSize, s.y, 2);
      if (a >= 0) c.brain.walkPost({ x: this.ctx.nav.worldX(a), y: this.ctx.nav.worldY(a) }, out + (i ? 0.5 : -0.5));
      i++;
    }
  }

  update(dt: number): void {
    if (!this.present || !this.enabled) return;
    const now = this.now;
    this.updatePatrol(now);
    this.updateSession(now, dt);
    if (!this.session && now >= this.nextBriefing) {
      this.nextBriefing = this.startBriefing() ? now + PRECINCT.briefing.every : now + 20;
    }
    for (const [c, v] of this.visits) if (!c.alive || now > v.until + PRECINCT.visits.giveUp * 2) this.visits.delete(c);
    this.updatePlayer(this.ctx.player ?? null);
  }
}
