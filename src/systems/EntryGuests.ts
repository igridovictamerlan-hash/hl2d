/** Описание — docs/entry.md («Приезжие»). */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import type { Rng } from '../core/rng';
import { GuestBrain } from '../ai/brains/GuestBrain';
import { FEMALE_FIRST } from '../config/names';
import { randomName } from '../entities/factory';
import { ENTRY_CREW, ENTRY_GUESTS as G, ENTRY_PAPERS, type EntryVerdict } from '../config/entryWork';
import { CHARACTER } from '../config/entities';
import { about } from '../core/journal';
import { LIGHTING } from '../config/lighting';
import { settleCitizen, spawnRole } from './Roster';
import { makePapers, orderOf, type EntryOrder, type EntryPapers } from './entryPapers';
import type { EntryCrew } from './EntryCrew';
import type { EntryTraffic } from './EntryTraffic';

/**
 * Где приезжий: в очереди, у окна, на досмотре, у стойки с адресами, выходит в город; отказали — назад и ждёт автобус, садится;
 * задержан — ведут в камеру, сидит, ведут в грузовик; командированный — по делам в городе и обратно.
 */
export type GuestStage = 'line' | 'window' | 'search' | 'desk' | 'out' | 'back' | 'wait' | 'board' | 'held' | 'cell' | 'load' | 'city' | 'return';

export interface Guest {
  c: Character;
  settler: boolean;
  papers: EntryPapers;
  stage: GuestStage;
  /** С какого времени на этом шаге; пришёл ли на место; когда шаг кончится. */
  since: number;
  here: number;
  until: number;
  /** Место в очереди, у стойки, на лавке. */
  place: number;
  /** Реплики у окна: сколько сказано. */
  step: number;
  /** Дела в городе. */
  errands: Vec2[];
  searched: boolean;
  cowerUntil: number;
  sayAt: number;
}

export interface GuestOrder { at: Vec2; face: number; reach: number; run: boolean; sit: boolean; act: '' | 'calm' | 'inspect' | 'think'; exact: boolean }

const SOUTH = Math.PI / 2;
const NORTH = -Math.PI / 2;

/** Приезжие въездного КПП: автобус высаживает, очередь идёт к окну, инспектор (или игрок) решает, дальше — город, автобус или камера. */
export class EntryGuests {
  readonly list: Guest[] = [];
  private readonly byChar = new Map<Character, Guest>();
  /** Очередь к окну: первый — следующий. */
  readonly line: Guest[] = [];
  /** Кто у окна. */
  at: Guest | null = null;
  /** Ещё не вышли из автобуса; когда выйдет следующий. */
  riders = 0;
  private nextOut = 0;
  /** Окно занял игрок: смена (решает он) или сам приехал (очередь ждёт). */
  playerDesk = false;
  reserved = false;
  /** Доля бумаг с огрехом: смена игрока сложнее. */
  flawed: number = ENTRY_PAPERS.flaw;
  day = 0;
  order: EntryOrder;
  wantedList: string[] = [];
  readonly stats = { arrived: 0, passed: 0, refused: 0, detained: 0, settled: 0, boarded: 0, loaded: 0, wrong: 0 };
  private readonly slots: Vec2[] = [];
  private grown = 0;
  /** Кого NPC-инспектор проверяет: сколько продлится и что решит. */
  private closedSaid = false;

  constructor(
    private readonly ctx: AiContext,
    private readonly rng: Rng,
    private readonly place: (x: number, y: number) => Vec2,
    private readonly crew: EntryCrew,
    private readonly traffic: EntryTraffic,
  ) {
    this.order = orderOf(0, rng.fork(1));
    // Места в очереди — через gap по ломаной.
    const pts = G.line.map(([x, y]) => place(x, y));
    let left = 0;
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      for (; left <= d; left += G.gap) this.slots.push({ x: a.x + ((b.x - a.x) * left) / d, y: a.y + ((b.y - a.y) * left) / d });
      left -= d;
    }
    this.newDay(this.today());
  }

  of(c: Character): Guest | undefined {
    return this.byChar.get(c);
  }

  private today(): number {
    return Math.floor(LIGHTING.start + this.ctx.time / LIGHTING.dayLength);
  }

  private newDay(day: number): void {
    this.day = day;
    const r = this.rng.fork(day * 7919 + 13);
    this.order = orderOf(day, r);
    this.wantedList = Array.from({ length: G.wanted }, () => randomName(r));
  }

  /** Открыто ли окно: часы приёма, нет красного кода, караул на месте. */
  get open(): boolean {
    const h = this.ctx.routine.enabled ? this.ctx.routine.hour() : 12;
    return h >= G.hours[0] && h < G.hours[1] && this.ctx.war.code !== 'red' && this.ctx.access.manned('entry');
  }

  /** Есть ли место новому жителю: граждан меньше, чем в начале (плюс прирост). */
  get room(): boolean {
    const R = this.ctx.roster;
    const all = this.ctx.entities.list.filter((c) => c.alive && !c.isPlayer && c.faction === 'citizen' && c.role?.kind === 'citizen').length;
    return all + R.pending('citizen') < R.baseline + G.grow;
  }

  get visitors(): number {
    return this.list.filter((g) => g.stage === 'city' || g.stage === 'return').length;
  }

  private present(): number {
    return this.list.length - this.visitors;
  }

  /** Ждут автобуса назад. */
  get leaving(): number {
    return this.list.filter((g) => g.stage === 'wait' || g.stage === 'back' || g.stage === 'return').length;
  }

  /** Автобус встал: столько-то человек выходит (ночью — пустой, забирает тех, кто ждёт). */
  arrive(first = false): void {
    if (!this.open) return;
    const n = first ? G.first : this.rng.int(G.bus[0], G.bus[1]);
    this.riders = Math.max(0, Math.min(n, G.max - this.present()));
    this.nextOut = this.ctx.law.now + 1.2;
  }

  /** Новый приезжий в точке at; slot — сразу на месте в очереди. */
  spawn(at: Vec2): Guest | null {
    const { ctx, rng } = this;
    const settler = rng.chance(0.6) && this.room;
    const c = spawnRole(ctx, { kind: 'citizen', faction: 'citizen', profession: 'citizen', division: null, rank: 0, kit: 'citizen', loyalty: Math.round(rng.range(0, 25)) }, at);
    if (!c) return null;
    c.law.hasCid = true;
    c.law.wanted = false;
    // Не житель, пока не впустили: жильё и счёт граждан — потом.
    c.role = undefined as never;
    ctx.wardrobe?.dress(c);
    c.luggage = 1 + rng.int(0, 4);
    const fem = FEMALE_FIRST.has(c.name.split(' ')[0]);
    const pool = ctx.entities.list.filter((o) => o !== c && o.alive && !o.isPlayer && o.faction === 'citizen' && FEMALE_FIRST.has(o.name.split(' ')[0]) !== fem);
    const papers = makePapers(c, rng, { flawed: this.flawed, order: this.order, today: this.day, settler, other: pool.length ? rng.pick(pool) : null });
    // В розыске — тот, чьё имя в списке у окна.
    if (papers.flaw === 'wanted') this.wantedList[rng.int(0, G.wanted - 1)] = c.name;
    const g: Guest = { c, settler, papers, stage: 'line', since: ctx.law.now, here: -1, until: 0, place: 0, step: 0, errands: [], searched: false, cowerUntil: -1, sayAt: ctx.law.now + rng.range(4, 30) };
    c.brain = new GuestBrain(rng.range(G.walk[0], G.walk[1]));
    c.facing = 0;
    this.list.push(g);
    this.byChar.set(c, g);
    this.stats.arrived++;
    this.joinLine(g);
    return g;
  }

  /** Начало игры: первые уже стоят в змейке. */
  seedLine(): void {
    for (let i = 0; i < G.first; i++) {
      const g = this.spawn(this.slots[i]);
      if (g) g.c.facing = this.slotFace(i);
    }
    this.riders = 2;
    this.nextOut = 4;
  }

  private joinLine(g: Guest): void {
    this.line.push(g);
    this.go(g, 'line');
  }

  private go(g: Guest, stage: GuestStage, until = 0): void {
    g.stage = stage;
    g.since = this.ctx.law.now;
    g.here = -1;
    g.until = until;
    g.step = 0;
  }

  private slotFace(i: number): number {
    const a = this.slots[Math.max(0, i - 1)];
    const b = this.slots[Math.min(this.slots.length - 1, i)];
    return i ? Math.atan2(a.y - b.y, a.x - b.x) : 0;
  }

  /** Куда идти и что делать (спрашивает GuestBrain). */
  orderFor(g: Guest): GuestOrder {
    const P = this.place;
    const o = (at: Vec2, face: number, more: Partial<GuestOrder> = {}): GuestOrder => ({ at, face, reach: 8, run: false, sit: false, act: '', exact: true, ...more });
    switch (g.stage) {
      case 'line': {
        const i = Math.max(0, Math.min(this.slots.length - 1, this.line.indexOf(g)));
        return o(this.slots[i], this.slotFace(i));
      }
      case 'window':
        return o(P(...G.window), NORTH);
      case 'search':
        return o(P(...G.search), 0);
      case 'desk': {
        const seat = g.place < G.desk.length;
        const q = seat ? G.desk[g.place] : G.bench[(g.place - G.desk.length) % G.bench.length];
        return o(P(q[0], q[1] + (seat ? 0 : 0.6)), seat ? NORTH : SOUTH);
      }
      case 'out':
        return o(P(...G.out), SOUTH, { reach: 22, exact: false });
      case 'back':
      case 'wait': {
        const q = G.waitBus[g.place % G.waitBus.length];
        return o(P(q[0], q[1]), Math.PI, { act: g.stage === 'wait' ? 'think' : '' });
      }
      case 'board':
        return o(P(...G.door), Math.PI, { reach: 14, exact: false });
      case 'held':
      case 'cell': {
        // Пока конвоир не подошёл — стоит у окна.
        if (g.stage === 'held' && !g.step) return o({ x: g.c.x, y: g.c.y }, g.c.facing);
        const q = G.cell[g.place % G.cell.length];
        return o(P(...q), SOUTH);
      }
      case 'load':
        return o(P(49.5, 16.4), SOUTH, { reach: 16, exact: false });
      case 'city':
        return o(g.errands[Math.min(g.step, g.errands.length - 1)] ?? { x: g.c.x, y: g.c.y }, g.c.facing, { reach: 26, exact: false });
      case 'return':
        return o(P(31.5, 18), Math.PI, { reach: 22, exact: false });
    }
  }

  /** На месте ли: зовёт GuestBrain, когда дошёл. */
  arrivedAt(g: Guest): void {
    if (g.here < 0) g.here = this.ctx.law.now;
  }

  // ───────────────────────────── окно ─────────────────────────────

  /** Инспектор-NPC на месте и свободен. */
  private inspector(): Character | null {
    const c = this.crew.byPost('window')[0];
    const s = c && this.crew.postOf(c);
    return c && s && this.crew.free(c) && Math.hypot(c.x - s.x, c.y - s.y) < 40 ? c : null;
  }

  /** Проход свободен: никто не выходит из будки навстречу. */
  private hallClear(): boolean {
    const a = this.place(29, 17);
    const b = this.place(38, 20);
    return !this.list.some((g) => g !== this.line[0] && g.stage !== 'line' && g.c.x > a.x && g.c.x < b.x && g.c.y > a.y && g.c.y < b.y);
  }

  private callNext(now: number): void {
    if (this.at || this.reserved || !this.line.length || !this.open || !this.hallClear()) return;
    const g = this.line[0];
    if (Math.hypot(g.c.x - this.slots[0].x, g.c.y - this.slots[0].y) > 34) return;
    if (!this.playerDesk && !this.inspector()) return;
    this.line.shift();
    this.at = g;
    this.go(g, 'window');
    const d = this.crew.byPost('door').find((c) => this.crew.free(c) && c.x < this.place(34, 0).x);
    if (d && this.rng.chance(0.7)) {
      d.say(this.rng.pick(ENTRY_CREW.lines.next as readonly string[] as string[]), now, 1.8);
      this.crew.task(d, 'wave', { at: { x: d.x, y: d.y }, face: Math.PI / 4, act: 'point', until: now + 1.8 });
    }
  }

  /** NPC-инспектор: поздоровались, взял бумаги, пишет, решил. */
  private inspect(g: Guest, now: number): void {
    const by = this.inspector();
    if (!by || g.here < 0) return;
    const t = now - g.here;
    const say = (c: Character, lines: readonly string[], delay = 0): void => c.say(this.rng.pick(lines as string[]), now + delay, 2.4);
    if (g.step === 0) {
      g.step = 1;
      say(by, G.lines.ask);
      say(g.c, G.lines.give, G.papers);
      g.until = now + G.papers + this.rng.range(G.check[0], G.check[1]);
      const s = this.crew.postOf(by)!;
      this.crew.task(by, 'papers', { at: { x: s.x, y: s.y }, face: SOUTH, act: 'note', until: g.until + 1 });
    } else if (g.step === 1 && t > G.papers + 3.5) {
      g.step = 2;
      const f = g.papers.flaw;
      if (f && this.rng.chance(0.65)) {
        by.say(`${ENTRY_PAPERS.title[f][0].toUpperCase()}${ENTRY_PAPERS.title[f].slice(1)}.`, now, 2.2);
        say(g.c, ENTRY_PAPERS.excuse[f], 2);
      }
    } else if (g.step >= 1 && now >= g.until) {
      const f = g.papers.flaw;
      // Вес не сходится — сперва досмотр.
      if (f === 'weight' && !g.searched) return this.search(g, by);
      const right: EntryVerdict = f ? (g.searched && f === 'weight' ? 'detain' : ENTRY_PAPERS.right[f][0]) : 'pass';
      const v: EntryVerdict = this.rng.chance(G.slip) ? (f ? 'pass' : 'refuse') : right;
      if (v !== right) this.stats.wrong++;
      this.decide(g, v, by);
    }
  }

  /** В досмотровую: вещи на стол. */
  search(g: Guest, by: Character): void {
    const now = this.ctx.law.now;
    by.say(this.rng.pick(G.lines.search as readonly string[] as string[]), now, 2.4);
    this.go(g, 'search', 0);
    const s = this.crew.byPost('search')[0];
    if (s && this.crew.free(s)) this.crew.task(s, 'search', { at: this.place(35, 23), face: Math.PI, act: 'inspect', until: now + 22 });
  }

  /** Решение у окна: пропустить, отказать, задержать. */
  decide(g: Guest, v: EntryVerdict, by: Character): void {
    const now = this.ctx.law.now;
    const L = G.lines;
    const pair = v === 'pass' ? [L.pass, L.passed] : v === 'refuse' ? [L.refuse, L.refused] : [L.detain, L.held];
    by.say(this.rng.pick(pair[0] as readonly string[] as string[]), now, 2.4);
    g.c.say(this.rng.pick(pair[1] as readonly string[] as string[]), now + 1.4, 2.6);
    if (this.at === g) this.at = null;
    g.searched = false;
    if (v === 'pass') {
      this.stats.passed++;
      // Ошиблись — в город уходит и то, что везли.
      if (g.papers.flaw === 'name' || g.papers.flaw === 'number' || g.papers.flaw === 'photo' || g.papers.flaw === 'seal') if (g.c.passport) g.c.passport.forged = true;
      if (g.papers.flaw === 'wanted') g.c.law.wanted = true;
      g.place = this.freePlace('desk', G.desk.length + G.bench.length);
      this.go(g, 'desk');
    } else if (v === 'refuse') {
      this.stats.refused++;
      g.place = this.freePlace('wait', G.waitBus.length);
      this.go(g, 'back');
    } else {
      this.stats.detained++;
      g.place = this.freePlace('cell', G.cell.length);
      this.go(g, 'held');
    }
  }

  private freePlace(stage: 'desk' | 'wait' | 'cell', n: number): number {
    const same = (g: Guest): boolean => (stage === 'desk' ? g.stage === 'desk' : stage === 'wait' ? g.stage === 'wait' || g.stage === 'back' : g.stage === 'cell' || g.stage === 'held');
    for (let k = 0; k < n; k++) if (!this.list.some((g) => same(g) && g.place === k)) return k;
    return this.rng.int(0, n - 1);
  }

  /** Конвой до камеры: свободный из караула подходит, ведёт, запирает. */
  private escort(g: Guest, now: number): void {
    const men = this.crew.list.filter((c) => (c.role?.entry === 'cell' || c.role?.entry === 'search' || c.role?.entry === 'door') && this.crew.free(c));
    const mine = men.find((c) => this.crew.taskOf(c) === 'escort') ?? men.sort((a, b) => Math.hypot(a.x - g.c.x, a.y - g.c.y) - Math.hypot(b.x - g.c.x, b.y - g.c.y))[0];
    if (!mine) {
      // Некому — отпущен к автобусу.
      if (now - g.since > 25) this.go(g, 'back');
      return;
    }
    const d = Math.hypot(mine.x - g.c.x, mine.y - g.c.y);
    if (!g.step) {
      this.crew.task(mine, 'escort', { at: { x: g.c.x + 22, y: g.c.y }, face: Math.PI, run: true, until: now + 20 });
      if (d < 40 || now - g.since > 12) g.step = 1;
      return;
    }
    const door = this.place(39.5, 19);
    this.crew.task(mine, 'escort', { at: door, face: SOUTH, until: now + 6 });
    if (g.here >= 0) {
      this.go(g, 'cell');
      this.crew.release(mine, 'escort');
      this.ctx.law.merit?.(mine, 1);
    }
  }

  // ───────────────────────────── город и обратно ─────────────────────────────

  private cityErrands(short: boolean): Vec2[] {
    const { map, nav } = this.ctx;
    if (short) return [this.place(46, 52)];
    const pois = [...map.poisOf('plaza_center'), ...map.poisOf('kiosk'), ...map.poisOf('shop_counter'), ...map.poisOf('hospital_lobby'), ...map.poisOf('cwu_hire')];
    const out: Vec2[] = [];
    const n = this.rng.int(G.errands[0], G.errands[1]);
    for (let k = 0; k < 12 && out.length < n; k++) {
      const p = this.rng.pick(pois);
      const ts = map.tileSize;
      const a = nav.nearestWalkable((p.x + this.rng.range(-6, 6)) * ts, (p.y + this.rng.range(3, 8)) * ts, 6);
      if (a >= 0) out.push({ x: nav.worldX(a), y: nav.worldY(a) });
    }
    return out.length ? out : [this.place(46, 52)];
  }

  private intoCity(g: Guest, now: number): void {
    const { ctx } = this;
    if (g.settler && this.room) {
      this.drop(g);
      g.c.luggage = 0;
      settleCitizen(ctx, g.c);
      this.stats.settled++;
      this.grown++;
      ctx.roster.arrived++;
      ctx.law.log(G.log.settled.replace('{name}', g.c.name), 'world', about(g.c));
      if (this.rng.chance(0.6)) g.c.say(this.rng.pick(G.lines.city as readonly string[] as string[]), now, 2.6);
      return;
    }
    const short = this.visitors >= G.visitors;
    this.go(g, 'city', now + (short ? 50 : this.rng.range(G.stay[0], G.stay[1])));
    g.errands = this.cityErrands(short);
  }

  /** Больше не гость (впущен, уехал, погиб). */
  private drop(g: Guest): void {
    const i = this.list.indexOf(g);
    if (i >= 0) this.list.splice(i, 1);
    const k = this.line.indexOf(g);
    if (k >= 0) this.line.splice(k, 1);
    if (this.at === g) this.at = null;
    this.byChar.delete(g.c);
  }

  private leave(g: Guest): void {
    this.drop(g);
    this.ctx.entities.remove(g.c);
    g.c.alive = false;
  }

  /** Держать автобус: ещё выходят или садятся. */
  busBusy(): boolean {
    return this.riders > 0 || this.list.some((g) => g.stage === 'board');
  }

  /** Держать грузовик: грузят задержанных. */
  truckBusy(): boolean {
    return this.list.some((g) => g.stage === 'load');
  }

  /** Перед отправкой: ждущие — в автобус; задержанные — в грузовик. */
  private embark(now: number): void {
    const bus = this.traffic.of('bus');
    if (bus.state === 'parked' && !this.riders && bus.until - now < 26) {
      for (const g of this.list) if (g.stage === 'wait' && now - g.since > 3) this.go(g, 'board');
    }
    const truck = this.traffic.of('truck');
    if (truck.state === 'parked' && truck.until - now < 22) {
      const next = this.list.find((g) => g.stage === 'cell');
      if (next && !this.truckBusy()) this.go(next, 'load');
    }
  }

  update(): void {
    const { ctx, rng } = this;
    const now = ctx.law.now;
    const day = this.today();
    if (day !== this.day) this.newDay(day);
    const bus = this.traffic.of('bus');
    if (this.riders > 0 && bus.state === 'parked' && now >= this.nextOut) {
      this.nextOut = now + G.every * rng.range(0.8, 1.5);
      const g = this.spawn(this.place(G.door[0], G.door[1] + rng.range(-2, 2)));
      this.riders--;
      if (g && rng.chance(0.3)) g.c.say(rng.pick(G.lines.alight as readonly string[] as string[]), now + 0.6, 2.4);
    }
    if (!this.open && !this.closedSaid && ctx.war.code !== 'red' && this.line.length) {
      this.closedSaid = true;
      ctx.law.log(G.log.closed, 'world', { at: this.place(34, 18) });
      // Поздно: кого не успели принять — назад, последним автобусом.
      for (const g of [...this.line]) {
        this.line.splice(this.line.indexOf(g), 1);
        g.place = this.freePlace('wait', G.waitBus.length);
        this.go(g, 'back');
      }
    } else if (this.open) this.closedSaid = false;
    this.callNext(now);
    this.embark(now);
    for (const g of [...this.list]) this.stepGuest(g, now);
  }

  private stepGuest(g: Guest, now: number): void {
    const { c } = g;
    if (!c.alive || c.downed) {
      if (!c.alive || g.stage !== 'city') this.drop(g);
      return;
    }
    // Забрал патруль — дальше дело закона.
    if (c.law.phase === 'jailed' || !(c.brain instanceof GuestBrain)) {
      if (c.law.phase === 'jailed') this.drop(g);
      return;
    }
    switch (g.stage) {
      case 'line':
        if (now >= g.sayAt) {
          g.sayAt = now + this.rng.range(30, 80);
          if (this.ctx.war.code !== 'red') c.say(this.rng.pick(G.lines.queue as readonly string[] as string[]), now, 2.6);
        }
        break;
      case 'window':
        if (!this.playerDesk) this.inspect(g, now);
        break;
      case 'search':
        if (g.here < 0) break;
        if (!g.until) g.until = now + this.rng.range(G.searchTime[0], G.searchTime[1]);
        if (now < g.until) break;
        g.searched = true;
        this.go(g, 'window');
        g.step = 1;
        g.until = now + 4;
        break;
      case 'desk': {
        // Освободилась стойка — с лавки к ней.
        if (g.place >= G.desk.length) {
          const k = this.freePlace('desk', G.desk.length);
          if (!this.list.some((o) => o !== g && o.stage === 'desk' && o.place === k)) {
            g.place = k;
            g.here = -1;
          }
          break;
        }
        if (g.here < 0) break;
        if (!g.until) {
          g.until = now + this.rng.range(G.deskTime[0], G.deskTime[1]);
          const clerk = this.crew.byPost('clerk').find((o) => this.crew.free(o));
          if (clerk) {
            const s = this.crew.postOf(clerk)!;
            this.crew.task(clerk, 'desk', { at: { x: s.x, y: s.y }, face: SOUTH, act: 'note', until: g.until });
            clerk.say(this.rng.pick(G.lines.desk as readonly string[] as string[]), now + 2, 2.8);
          }
        } else if (now >= g.until) this.go(g, 'out');
        break;
      }
      case 'out':
        if (g.here >= 0) this.intoCity(g, now);
        break;
      case 'back':
        if (g.here >= 0) this.go(g, 'wait');
        break;
      case 'board':
        if (g.here >= 0) {
          this.stats.boarded++;
          this.leave(g);
        } else if (this.traffic.of('bus').state !== 'parked') this.go(g, 'wait');
        break;
      case 'held':
        this.escort(g, now);
        break;
      case 'load':
        if (g.here >= 0) {
          this.stats.loaded++;
          this.leave(g);
        } else if (this.traffic.of('truck').state !== 'parked') this.go(g, 'cell');
        break;
      case 'city':
        if (g.here >= 0 && now - g.here > 24 && g.step < g.errands.length - 1) {
          g.step++;
          g.here = -1;
        }
        if (now > g.until) {
          this.go(g, 'return');
          if (this.rng.chance(0.4)) c.say(this.rng.pick(G.lines.back as readonly string[] as string[]), now, 2.4);
        }
        break;
      case 'return':
        if (g.here >= 0) {
          g.place = this.freePlace('wait', G.waitBus.length);
          this.go(g, 'back');
        }
        break;
      default:
    }
  }

  /** Скорость шага приезжих — как у горожан. */
  static readonly speed = CHARACTER.npcWalkSpeed;
}
