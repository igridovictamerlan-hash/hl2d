/** Описание системы — docs/deployment.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { Vec2 } from '../core/math';
import { CpBrain } from '../ai/brains/CpBrain';
import { wallBy } from '../ai/leaning';
import { DEPLOYMENT } from '../config/deployment';
import { CP_UNIT, FACTIONS } from '../config/factions';
import { Beats } from './Beats';

/** Наряд: кто в нём, к какой точке обхода идёт или на какой стоит. */
export interface Detail {
  readonly id: number;
  members: Character[];
  /** Точка (якорь и место); null — ещё не выбрана. */
  at: Vec2 | null;
  /** Когда вышли к ней; когда дошли (−1 — в пути); до какого времени стоять. */
  sentAt: number;
  since: number;
  until: number;
}

/** Где уже есть свои: место, радиус, вес точки у самого места. */
interface Held { x: number; y: number; r: number; near: number }

const around: Character[] = [];

/**
 * Наряды рекрутов. Раньше посты RCT «в людных местах» раздавались один раз при заселении: половина — в нескольких
 * шагах от середины площади, остальные — где придётся на проспекте, и стояли там всю игру; выпускники без должности
 * стояли на плацу академии. Теперь рекруты без своей вахты ходят парами:
 * - **наряд** — двое (остался один — к нему приставят следующего); выпускники из резерва — тоже в наряды;
 * - **точка** — из точек обхода патрулей (Beats): где давно не было ВС, где неспокойно, где людно; где свои уже есть
 *   (другой наряд, патруль, пост) — не нужно, поэтому наряды расходятся по городу, а не сбиваются у площади;
 * - **стоянка** — недолго (DEPLOYMENT.stay): осмотреться, проверить документы, переговорить — и к следующей.
 * Вахты Управы, академии, больницы, стены Верхнего города, ГЭС и проходные КПП стоят, как стояли.
 */
export class Deployment {
  enabled: boolean = DEPLOYMENT.enabled;
  readonly rng: Rng;
  readonly details: Detail[] = [];
  readonly stats = { formed: 0, routes: 0, arrived: 0, lost: 0 };
  private nextId = 0;
  private musterLeft = 0;
  private left = 0;
  private placed = false;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0xde910);
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  /** Рекрут без своей вахты: пост «в городе» или выпускник в резерве. */
  static roams(c: Character): boolean {
    const b = c.brain;
    const r = c.role;
    if (!c.alive || c.isPlayer || c.faction !== 'cp' || c.cadet || !r || !(b instanceof CpBrain)) return false;
    if (b.duty !== 'post' || b.front >= 0 || c.rank !== CP_UNIT.rct) return false;
    return r.kind === 'reserve' || (r.kind === 'post' && !r.access && !r.border && !r.hospital);
  }

  detailOf(c: Character): Detail | null {
    return this.details.find((d) => d.members.includes(c)) ?? null;
  }

  // ───────────────────────────── состав ─────────────────────────────

  /** Состав: выбывших — вон, одиночек — друг к другу, новых — к одиночкам, остальных — в новые наряды. */
  private muster(): void {
    const D = this.details;
    const pool = this.ctx.entities.list.filter((c) => Deployment.roams(c));
    const ok = new Set(pool);
    for (let k = D.length - 1; k >= 0; k--) {
      D[k].members = D[k].members.filter((c) => ok.has(c));
      if (!D[k].members.length) D.splice(k, 1);
    }
    const taken = new Set(D.flatMap((d) => d.members));
    const free = pool.filter((c) => !taken.has(c));
    const gap = (a: Character, b: Character): number => Math.hypot(a.x - b.x, a.y - b.y);
    for (let d = D.find((q) => q.members.length < DEPLOYMENT.size); d; d = D.find((q) => q.members.length < DEPLOYMENT.size)) {
      const lead = d.members[0];
      let best: Character | null = null;
      for (const c of free) if (!best || gap(c, lead) < gap(best, lead)) best = c;
      if (best) {
        free.splice(free.indexOf(best), 1);
        this.join(d, best);
        continue;
      }
      // Свободных нет — два одиночных наряда в один.
      let mate: Detail | null = null;
      for (const q of D) if (q !== d && q.members.length < DEPLOYMENT.size && (!mate || gap(q.members[0], lead) < gap(mate.members[0], lead))) mate = q;
      if (!mate) break;
      D.splice(D.indexOf(mate), 1);
      for (const c of mate.members) this.join(d, c);
    }
    while (free.length) {
      const lead = free.shift()!;
      const d: Detail = { id: this.nextId++, members: [lead], at: null, sentAt: 0, since: -1, until: 0 };
      free.sort((a, b) => gap(a, lead) - gap(b, lead));
      d.members.push(...free.splice(0, DEPLOYMENT.size - 1));
      D.push(d);
      this.stats.formed++;
    }
  }

  private join(d: Detail, c: Character): void {
    d.members.push(c);
    if (d.at) this.send(d, d.at, c);
  }

  // ───────────────────────────── куда ─────────────────────────────

  /** Где уже есть свои (кроме самого наряда). */
  private held(self: Detail): Held[] {
    const A = DEPLOYMENT.apart;
    const out: Held[] = [];
    for (const d of this.details) if (d !== self && d.at) out.push({ x: d.at.x, y: d.at.y, ...A.detail });
    for (const c of this.ctx.entities.list) {
      const b = c.brain;
      if (!c.alive || c.isPlayer || c.faction !== 'cp' || c.cadet || !(b instanceof CpBrain) || Deployment.roams(c)) continue;
      if (Beats.walker(c)) out.push({ x: c.x, y: c.y, ...A.patrol });
      else if (b.guardPost) out.push({ x: b.guardPost.x, y: b.guardPost.y, ...A.post });
      else if (b.duty === 'swat') out.push({ x: c.x, y: c.y, ...A.post });
    }
    return out;
  }

  /**
   * Следующая точка наряда: вес точки обхода (Beats) × свободно ли от своих × людно ли. far — по всему городу, расстояние
   * не считать.
   */
  private choose(d: Detail, far = false): Vec2 | null {
    const { beats, nav, entities } = this.ctx;
    const lead = d.members[0];
    const P = DEPLOYMENT.people;
    const held = this.held(d);
    const list: { p: Vec2; s: number }[] = [];
    for (const p of beats.points) {
      // В узком проходе не стоят: перегородят.
      if (nav.cost[p.a] > 1) continue;
      if (!far) {
        const q = Math.hypot(p.x - lead.x, p.y - lead.y);
        if (q < DEPLOYMENT.hop || q > DEPLOYMENT.reach) continue;
        if (d.at && Math.hypot(p.x - d.at.x, p.y - d.at.y) < DEPLOYMENT.hop) continue;
      }
      let s = beats.score(p, far ? null : lead);
      for (const h of held) {
        if (Math.abs(p.x - h.x) >= h.r || Math.abs(p.y - h.y) >= h.r) continue;
        const q = Math.hypot(p.x - h.x, p.y - h.y);
        if (q < h.r) s *= h.near + (1 - h.near) * (q / h.r);
      }
      list.push({ p, s });
    }
    if (!list.length) return far ? null : this.choose(d, true);
    list.sort((a, b) => b.s - a.s);
    const top = list.slice(0, P.top);
    for (const t of top) {
      let n = 0;
      for (const o of entities.near(t.p.x, t.p.y, P.radius, around)) if (o.alive && !o.asleep && !FACTIONS[o.faction].authority) n++;
      t.s *= Math.min(P.max, 1 + n * P.each);
    }
    top.sort((a, b) => b.s - a.s);
    const best = top.slice(0, DEPLOYMENT.pick);
    let r = this.rng.range(0, best.reduce((n, t) => n + t.s, 0));
    for (const t of best) if ((r -= t.s) <= 0) return t.p;
    return best[0].p;
  }

  /** Открыто вокруг якоря: доля проходимых якорей. */
  private open(a: number): number {
    const { nav } = this.ctx;
    const R = DEPLOYMENT.spot.radius;
    let n = 0;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) if (nav.isWalkable(nav.ax(a) + dx, nav.ay(a) + dy)) n++;
    return n / (2 * R + 1) ** 2;
  }

  /** Место у точки: у стены или на углу, в стороне от мест занятых напарниками, в той же зоне. */
  private spot(at: Vec2, taken: readonly Vec2[]): Vec2 {
    const { nav } = this.ctx;
    const S = DEPLOYMENT.spot;
    const home = nav.nearestWalkable(at.x, at.y, 3);
    if (home < 0) return at;
    let best = home;
    let bs = Infinity;
    for (let k = 0; k < S.tries; k++) {
      const ax = nav.ax(home) + this.rng.int(-S.around, S.around);
      const ay = nav.ay(home) + this.rng.int(-S.around, S.around);
      if (!nav.isWalkable(ax, ay)) continue;
      const a = ay * nav.w + ax;
      if (nav.zone[a] !== nav.zone[home] || nav.cost[a] > 1) continue;
      const x = nav.worldX(a);
      const y = nav.worldY(a);
      if (!this.ctx.war.outdoors({ x, y })) continue;
      let s = Math.abs(this.open(a) - S.open);
      for (const q of taken) {
        const d = Math.hypot(q.x - x, q.y - y);
        if (d < S.mate[0] || d > S.mate[1]) s += 1;
      }
      if (s < bs) {
        bs = s;
        best = a;
      }
    }
    return { x: nav.worldX(best), y: nav.worldY(best) };
  }

  /** Отправить к точке (весь наряд или одного c). Лицом — в разные стороны. */
  private send(d: Detail, at: Vec2, only: Character | null = null): void {
    const taken: Vec2[] = [];
    let face = this.rng.range(0, Math.PI * 2);
    for (const c of d.members) {
      const b = c.brain;
      if (!(b instanceof CpBrain)) continue;
      if (only && c !== only) {
        if (b.guardPost) taken.push(b.guardPost);
        face = b.guardFacing + Math.PI;
        continue;
      }
      const s = this.spot(at, taken);
      taken.push(s);
      // У стены — спиной к ней, а не лицом в кладку (часть мира lounge).
      const wall = this.ctx.street?.leaning ? wallBy(this.ctx.map, s.x, s.y) : null;
      b.walkPost(s, wall ? Math.atan2(wall.ny, wall.nx) : face);
      face += Math.PI;
    }
  }

  private next(d: Detail, now: number): void {
    const at = this.choose(d);
    if (!at) return;
    d.at = { x: at.x, y: at.y };
    d.sentAt = now;
    d.since = -1;
    this.send(d, d.at);
    this.stats.routes++;
  }

  // ───────────────────────────── тик ─────────────────────────────

  update(dt: number): void {
    if (!this.enabled || !this.ctx.beats?.enabled || !this.ctx.beats.points.length) return;
    const now = this.now;
    if ((this.musterLeft -= dt) <= 0) {
      this.musterLeft = DEPLOYMENT.muster;
      this.muster();
      if (!this.placed) {
        this.placed = true;
        if (now <= DEPLOYMENT.startWithin) this.place();
      }
    }
    if ((this.left -= dt) > 0) return;
    this.left = 1;
    for (const d of this.details) this.step(d, now);
  }

  /** При деле: наряд ведёт тот, кто свободен (не задерживает, не в бою, не по тревоге в другом месте; не выбыл). */
  private static ready(c: Character): boolean {
    const b = c.brain;
    return Deployment.roams(c) && b instanceof CpBrain && !c.downed && b.fsm.current === 'guard' && !b.rally && !b.raidPost;
  }

  private step(d: Detail, now: number): void {
    // Красный код: посты собирает Управа (WarSystem) — по городу не ходят.
    if (this.ctx.war.code === 'red') return;
    const free = d.members.filter((c) => Deployment.ready(c));
    if (!free.length) return;
    if (!d.at) return this.next(d, now);
    if (d.since < 0) {
      const here = free.some((c) => {
        const p = (c.brain as CpBrain).guardPost!;
        return Math.hypot(c.x - p.x, c.y - p.y) < DEPLOYMENT.arrive;
      });
      if (here) {
        d.since = now;
        d.until = now + this.rng.range(DEPLOYMENT.stay[0], DEPLOYMENT.stay[1]);
        this.stats.arrived++;
      } else if (now - d.sentAt > DEPLOYMENT.giveUp) {
        this.stats.lost++;
        this.next(d, now);
      }
      return;
    }
    if (now < d.until) return;
    // Напарник проверяет документы или разговор не окончен — немного подождать.
    const busy = free.length < d.members.length || free.some((c) => (c.brain as CpBrain).postMode === 'chat');
    if (busy && now < d.until + DEPLOYMENT.late) return;
    this.next(d, now);
  }

  /** Начало игры: наряды — сразу по точкам всего города, патрульные группы — на свои участки. */
  private place(): void {
    const { beats, nav, entities } = this.ctx;
    const put = (c: Character, p: Vec2): void => {
      c.x = c.prevX = p.x;
      c.y = c.prevY = p.y;
      (c.brain as CpBrain).mover.stop();
    };
    for (const bt of beats.beats) {
      const u = bt.unit;
      const b = u?.brain;
      if (!u || !(b instanceof CpBrain) || u.law.phase !== 'none') continue;
      const p = beats.points.reduce((m, q) => (Math.hypot(q.x - bt.x, q.y - bt.y) < Math.hypot(m.x - bt.x, m.y - bt.y) ? q : m));
      const team = b.duty === 'squad' ? entities.list.filter((c) => c !== u && c.alive && !c.isPlayer && c.brain instanceof CpBrain && c.brain.duty === 'squad' && c.brain.squad === b.squad) : [];
      const taken: Vec2[] = [];
      for (const c of [u, ...team]) {
        const s = this.spot(p, taken);
        taken.push(s);
        put(c, s);
        if (c === u) (c.brain as CpBrain).fsm.change((c.brain as CpBrain).idleState);
      }
    }
    for (const d of this.details) {
      const at = this.choose(d, true);
      if (!at) continue;
      d.at = { x: at.x, y: at.y };
      d.sentAt = this.now;
      this.send(d, d.at);
      for (const c of d.members) {
        const g = (c.brain as CpBrain).guardPost!;
        const a = nav.nearestWalkable(g.x, g.y, 2);
        put(c, a >= 0 ? { x: nav.worldX(a), y: nav.worldY(a) } : g);
      }
    }
  }
}
