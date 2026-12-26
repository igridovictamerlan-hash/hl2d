/** Описание системы — docs/entry.md. */
import type { AiContext } from '../ai/AiContext';
import { CpBrain } from '../ai/brains/CpBrain';
import { ACCESS } from '../config/access';
import { ENTRY, type EntryPostDef } from '../config/entry';
import type { PlanSide } from '../config/precinct';
import type { Vec2 } from '../core/math';
import type { Rng } from '../core/rng';
import type { Character } from '../entities/Character';
import { ENTRY_CREW, ENTRY_GATES, ENTRY_TRAFFIC } from '../config/entryWork';
import { EntryCrew } from './EntryCrew';
import { EntryDesk } from './EntryDesk';
import { EntryGates, type EntryGate } from './EntryGates';
import { EntryGuests } from './EntryGuests';
import { EntryPlayer } from './EntryPlayer';
import { EntryTraffic } from './EntryTraffic';

const SIDE: Record<PlanSide, number> = { E: 0, S: Math.PI / 2, W: Math.PI, N: -Math.PI / 2 };

/** Пост на карте, px мира. */
export interface EntryStand extends EntryPostDef { x: number; y: number; facing: number }

/** Обход: кто ходит, где остановки, какая сейчас и когда дальше; reported — офицер на этой остановке уже спросил. */
interface Walk { id: EntryPostDef['id']; stops: Vec2[]; stay: readonly [number, number]; k: number; next: number; reported: boolean }

const near: Character[] = [];

/**
 * Въездной КПП на северном конце поперечной магистрали: места постов по чертежу (config/entry.ts), пешие патрули от остановки к
 * остановке и офицер смены, который обходит посты и спрашивает обстановку. Людей ставит Population (RoleSpec.entry), стоят они
 * обычными постовыми (CpBrain, duty 'post'), а чем заняты — раздаёт EntryCrew. Шлагбаумы — EntryGates, автобус и грузовик —
 * EntryTraffic, приезжие — EntryGuests, игрок — EntryPlayer и EntryDesk. Нет такого КПП на карте (тесный город старых тестов) —
 * present false, и частей нет: обращаться через present.
 */
export class EntryPost {
  readonly present: boolean;
  readonly rect: { x: number; y: number; w: number; h: number } | null = null;
  readonly posts: EntryStand[] = [];
  private readonly walks: Walk[] = [];
  private readonly rng: Rng;
  enabled = true;
  readonly stats = { moves: 0, reports: 0 };
  /** Части КПП (есть, когда present). */
  readonly gates!: EntryGates;
  readonly traffic!: EntryTraffic;
  readonly crew!: EntryCrew;
  readonly guests!: EntryGuests;
  readonly desk!: EntryDesk;
  readonly player!: EntryPlayer;
  /** Площадки вышек, px. */
  readonly towers: Vec2[] = [];
  /** Грузовик на стоянке уже досмотрели. */
  truckSeen = false;
  private seeded = false;
  private gateCheck = 0;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0xe27a7);
    const P = ctx.map.poisOf('entry')[0];
    this.present = !!P;
    if (!P) return;
    const ts = ctx.map.tileSize;
    this.rect = { x: P.x * ts, y: P.y * ts, w: P.w! * ts, h: P.h! * ts };
    for (const d of ENTRY.posts) {
      const s = this.stand(d.at);
      if (s) this.posts.push({ ...d, x: s.x, y: s.y, facing: SIDE[d.face] });
    }
    ENTRY.walks.forEach((w, i) => {
      const stops = w.stops.map((p) => this.stand(p)).filter((s): s is Vec2 => !!s);
      if (stops.length > 1) this.walks.push({ id: w.id, stops, stay: w.stay, k: 0, next: 6 + i * 5, reported: true });
    });
    for (const s of this.posts) if (s.id === 'tower') this.towers.push({ x: s.x, y: s.y });
    const at = (x: number, y: number): Vec2 => this.at(x, y);
    const paint = (x0: number, y0: number, x1: number, y1: number, tile: number): void => this.paint(x0, y0, x1, y1, tile);
    const G = (this.gates = new EntryGates(ctx, at));
    const V = (this.traffic = new EntryTraffic(ctx, G, this.rng.fork(2), at));
    const C = (this.crew = new EntryCrew(ctx, this.rng.fork(3), at));
    const Q = (this.guests = new EntryGuests(ctx, this.rng.fork(4), at, C, V));
    this.desk = new EntryDesk(ctx, Q, C, this.rng.fork(5), at);
    this.player = new EntryPlayer(ctx, this, this.rng.fork(6));
    G.paint = V.paint = paint;
    G.covered = (x0, y0, x1, y1) => V.covers(x0, y0, x1, y1);
    G.onShut = (g) => this.guard(g, 0, 'left');
    C.truckWaits = () => V.of('truck').state === 'parked' && !this.truckSeen;
    C.onTruck = (by) => {
      this.truckSeen = true;
      by.say(this.rng.pick((this.rng.chance(0.85) ? ENTRY_CREW.lines.truckOk : ENTRY_CREW.lines.truckBad) as readonly string[] as string[]), ctx.law.now, 2.6);
    };
    V.hold = (v) => (v.kind === 'bus' ? Q.busBusy() : Q.truckBusy() || (!this.truckSeen && ctx.law.now < v.until + 40));
    V.runs = (v) => (v.kind === 'bus' ? ctx.war.code !== 'red' && ((Q.open && Q.list.length - Q.visitors < 12) || Q.leaving > 0) : ctx.war.code !== 'red');
    V.onCome = (v) => this.tell(v.kind === 'bus' ? 'patrolOut' : 'boom', v.kind === 'bus' ? ENTRY_TRAFFIC.lines.arrive : ENTRY_TRAFFIC.lines.truck);
    V.onLeave = (v) => v.kind === 'bus' && this.tell('patrolOut', ENTRY_TRAFFIC.lines.leave);
    V.onStop = (v) => {
      if (v.kind === 'truck') this.truckSeen = false;
      else {
        Q.arrive();
        C.meetBus();
      }
    };
  }

  /** Сменить клетки карты на ходу: проход и рисунок пересчитываются. */
  private paint(x0: number, y0: number, x1: number, y1: number, tile: number): void {
    const { map, nav, bus } = this.ctx;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) map.tiles[y * map.width + x] = tile;
    nav.refresh(x0 - 1, y0 - 1, x1 + 1, y1 + 1);
    bus.emit('map:tiles', { x0, y0, x1, y1 });
  }

  private tell(id: EntryPostDef['id'], lines: readonly string[]): void {
    const c = this.crew.byPost(id).find((o) => this.crew.free(o));
    c?.say(this.rng.pick(lines as string[]), this.ctx.law.now, 2.4);
  }

  /** Часовой у шлагбаума берётся за привод; что говорит — lines. */
  private guard(g: EntryGate, delay: number, lines: keyof typeof ENTRY_GATES.lines): void {
    const now = this.ctx.law.now;
    const c = this.crew.byPost(g.id === 'border' ? 'boom' : 'gate').find((o) => this.crew.free(o));
    if (!c) return;
    this.crew.task(c, 'gate', { at: { x: c.x, y: c.y }, face: Math.atan2(g.mid.y - c.y, g.mid.x - c.x), act: 'push', until: now + 1.8 });
    if (this.rng.chance(0.6)) c.say(this.rng.pick(ENTRY_GATES.lines[lines] as readonly string[] as string[]), now + delay, 2);
  }

  /** Чужой взялся за стрелу — ближний окликает. */
  warnGate(p: Character): void {
    const g = this.gates.nearest(p);
    if (g && this.seen(p)) this.guard(g, 0, 'stop');
  }

  /** Видит ли игрока кто-то из караула. */
  seen(p: Character): boolean {
    return this.crew.list.some((c) => c.fit && Math.hypot(c.x - p.x, c.y - p.y) < 260 && this.ctx.law.canSee(c, p));
  }

  /** Приезжий ли: у себя на КПП с разрешения (LawSystem, Access его не трогают). */
  guest(c: Character): boolean {
    if (!this.present) return false;
    if (c.isPlayer) return !!this.player.arrival;
    const g = this.guests.of(c);
    return !!g && g.stage !== 'city';
  }

  /** Куда светит прожектор вышки k (null — темно: часового нет). */
  beam(k: number): Vec2 | null {
    const t = this.towers[k];
    if (!t) return null;
    const p = this.player.light === k ? this.holder : this.crew.list.find((c) => c.fit && Math.hypot(c.x - t.x, c.y - t.y) < 30);
    if (!p) return null;
    const now = this.ctx.law.now;
    const d = this.player.light === k ? 200 : 150 + 40 * Math.sin(now * 0.37 + k * 2);
    return { x: t.x + Math.cos(p.facing) * d, y: t.y + 30 + Math.sin(p.facing) * d };
  }

  /** Кто держит прожектор (игрок). */
  private holder: Character | null = null;

  get now(): number {
    return this.ctx.law.now;
  }

  /** Свои идут к выезду — часовой поднимает стрелу, отдаёт честь старшему. */
  private openForOwn(now: number): void {
    if (now < this.gateCheck) return;
    this.gateCheck = now + 0.4;
    const g = this.gates.of('exit');
    if (!g || g.want) return;
    for (const c of this.ctx.entities.near(g.mid.x, g.mid.y, ENTRY_GATES.near, near)) {
      if (c.faction !== 'cp' || c.isPlayer || !c.alive || c.moveSpeed < 14 || c.role?.entry === 'gate') continue;
      if (Math.abs(c.x - g.mid.x) > 60 || Math.sign(c.vy) !== Math.sign(g.mid.y - c.y)) continue;
      this.gates.ask('exit');
      this.guard(g, 0, 'open');
      return;
    }
  }

  /** Точка чертежа (клетки) → px мира. */
  at(x: number, y: number): Vec2 {
    const ts = this.ctx.map.tileSize;
    return { x: this.rect!.x + x * ts, y: this.rect!.y + y * ts };
  }

  private stand(p: readonly [number, number]): Vec2 | null {
    const { nav } = this.ctx;
    const q = this.at(p[0], p[1]);
    const a = nav.nearestWalkable(q.x, q.y, 6);
    return a >= 0 ? { x: nav.worldX(a), y: nav.worldY(a) } : null;
  }

  /** На КПП или у его блок-поста: пока здесь кто-то из гарнизона, без пропуска не войти (Access). */
  holds(c: Character): boolean {
    const r = this.rect;
    const m = ACCESS.onDuty / 2;
    return !!r && c.x > r.x - m && c.y > r.y - m && c.x < r.x + r.w + m && c.y < r.y + r.h + m;
  }

  /** Свободен ли постовой: стоит на своём месте, а не гонится, не ведёт и не дерётся. */
  private ready(c: Character): c is Character & { brain: CpBrain } {
    const b = c.brain;
    return c.fit && !c.isPlayer && b instanceof CpBrain && b.duty === 'post' && !b.rally && !b.target && b.fsm.current === 'guard';
  }

  update(dt: number, player: Character | null = null): void {
    if (!this.present || !this.enabled) return;
    const now = this.ctx.law.now;
    if (!this.seeded) {
      this.seeded = true;
      this.crew.update(this.posts);
      if (this.guests.open) this.guests.seedLine();
    }
    this.gates.update(dt);
    this.traffic.update(dt);
    this.crew.update(this.posts);
    this.guests.update();
    this.openForOwn(now);
    if (player) {
      this.holder = player;
      this.player.update(player);
      this.desk.update(player);
    }
    for (const w of this.walks) {
      if (now >= w.next) this.advance(w, now);
      else if (!w.reported) this.report(w, now);
    }
  }

  /** Группа — к следующей остановке. */
  private advance(w: Walk, now: number): void {
    const { nav, entities, map } = this.ctx;
    const from = w.stops[w.k];
    w.k = (w.k + 1) % w.stops.length;
    const to = w.stops[w.k];
    // Дойти и постоять: шагом — около 45 px/с.
    w.next = now + this.rng.range(w.stay[0], w.stay[1]) + Math.hypot(to.x - from.x, to.y - from.y) / 45;
    w.reported = w.id !== 'rounds';
    const face = Math.atan2(to.y - from.y, to.x - from.x);
    const step = ENTRY.gap * map.tileSize;
    let i = 0;
    for (const c of entities.list) {
      if (c.role?.entry !== w.id || !this.ready(c)) continue;
      const a = nav.nearestWalkable(to.x + (i === 1 ? step : 0), to.y + (i === 2 ? step : 0), 2);
      if (a >= 0) c.brain.walkPost({ x: nav.worldX(a), y: nav.worldY(a) }, face + (i ? 0.6 : -0.4) * i);
      i++;
    }
    this.stats.moves++;
  }

  /** Офицер дошёл до остановки — спросил ближайший пост, тот ответил. */
  private report(w: Walk, now: number): void {
    if (this.ctx.war.code === 'red') return;
    const at = w.stops[w.k];
    const list = this.ctx.entities.list;
    const boss = list.find((c) => c.role?.entry === w.id && c.alive);
    if (!boss || !this.ready(boss) || Math.hypot(boss.x - at.x, boss.y - at.y) > 24) return;
    w.reported = true;
    let best: Character | null = null;
    let bd: number = ENTRY.report.reach;
    for (const c of list) {
      if (c === boss || !c.role?.entry || !this.ready(c)) continue;
      const d = Math.hypot(c.x - boss.x, c.y - boss.y);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    if (!best) return;
    boss.say(this.rng.pick(ENTRY.lines.ask), now, 2);
    best.say(this.rng.pick(ENTRY.lines.tell), now + ENTRY.report.reply, 2.4);
    this.stats.reports++;
  }
}
