/** Описание системы — docs/fireteams.md. */
import type { AiContext } from '../ai/AiContext';
import type { Mover } from '../ai/Mover';
import type { PathRequest } from '../ai/PathService';
import type { PathOptions } from '../ai/AStar';
import type { Character } from '../entities/Character';
import type { GameMap } from '../world/GameMap';
import type { Rng } from '../core/rng';
import { clamp, type Vec2 } from '../core/math';
import { FIRETEAMS } from '../config/fireteams';
import { CHARACTER } from '../config/entities';
import { BARKS } from '../config/barks';
import { isMedic } from './CombatSystem';
import { castRay, lineOfSight } from '../world/visibility';
import { circleHitsSolid, segmentClear } from '../world/collision';
import { turnTowards } from '../ai/facing';
import { sideOf } from './Odds';

/**
 * Угол по пути звена (px от начала пути): где встать, не показавшись (at), край стены (edge), где открытое место кончается (end),
 * куда смотреть (look, рад), перебегать ли половинами (wide).
 */
export interface Corner {
  at: number;
  edge: number;
  end: number;
  look: number;
  wide: boolean;
}

/** Путь звена: частые точки вдоль стен, расстояние от начала до каждой, сторона ближней стены, углы по порядку. */
export interface Route {
  pts: Vec2[];
  arc: number[];
  wall: number[];
  len: number;
  corners: Corner[];
}

export type MarchPhase = 'seek' | 'gather' | 'file' | 'stack' | 'peek' | 'cross' | 'follow' | 'done' | 'failed';

/** Боец в колонне: где он на пути (s, отрезок i), куда ему встать (want), как быстро и куда смотреть на месте. */
interface File {
  s: number;
  i: number;
  want: number;
  look: number;
  run: number;
  off: boolean;
  lost: boolean;
  moving: boolean;
  next: number;
}

/** Звено на марше. */
export interface March {
  readonly key: object;
  /** По порядку: головной — первый, медик — последний. */
  members: Character[];
  goal: Vec2;
  short: number;
  opts: PathOptions;
  /** Отход: под огнём не замирает, идёт дальше. */
  through: boolean;
  phase: MarchPhase;
  route: Route | null;
  /** Следующий угол пути. */
  corner: number;
  /** Сколько в этой фазе, с; когда считали строй. */
  t: number;
  at: number;
  /** Известный враг рядом или по звену недавно стреляли: у углов останавливаются. */
  careful: boolean;
  /** Последний контакт (кто-то видит врага, ранен). */
  hotAt: number;
  left: number;
  peekFor: number;
  waited: number;
  half: number;
  req: PathRequest | null;
  /** Хвост прежнего пути (цель сменилась на ходу): колонна не собирается заново, а продолжает идти. */
  trail: Vec2[] | null;
  files: Map<Character, File>;
}

/**
 * Звенья на марше (FIRETEAMS.march): заказчик (уличный штурм, ударные звенья, уличная оборона) говорит, кому и куда, — звено идёт
 * гуськом по одному пути вдоль стен; известный враг рядом — у каждого угла встаёт, головной выглядывает, открытое место перебегают
 * половинами. Контакт — замирают, бой ведут мозги бойцов (Tactician); стихло — дальше. Дошли — фаза done, расходятся по местам.
 */
export class Fireteams {
  enabled = true;
  private readonly marches = new Map<object, March>();
  private readonly byUnit = new Map<Character, March>();
  private readonly rng: Rng;
  private timer = 0;
  /** Ближние известные враги звена (sight). */
  private readonly eyes: { x: number; y: number; d: number }[] = [];
  readonly stats = { marches: 0, arrived: 0, failed: 0, corners: 0, crossings: 0, contacts: 0 };

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0xf17d);
  }

  /** Звено заказчика key; null — не идёт. */
  get(key: object): March | null {
    return this.marches.get(key) ?? null;
  }

  /** В пути ли звено key (дошло или пути нет — нет). */
  active(key: object): boolean {
    const m = this.marches.get(key);
    return !!m && m.phase !== 'done' && m.phase !== 'failed';
  }

  /** Марш бойца; null — не в колонне. */
  of(c: Character): March | null {
    return this.byUnit.get(c) ?? null;
  }

  /**
   * Вести звено key к goal (заново — только если цель сдвинулась; новички — в хвост). short — где считать, что дошли, px до цели;
   * through — отход: в контакте не замирает.
   */
  march(key: object, members: readonly Character[], goal: Vec2, o: { short?: number; opts?: PathOptions; through?: boolean } = {}): March | null {
    if (!this.enabled) return null;
    const M = FIRETEAMS.march;
    const fit = members.filter((c) => c.fit);
    if (!fit.length) {
      this.halt(key);
      return null;
    }
    const old = this.marches.get(key);
    if (old && old.phase !== 'failed' && Math.hypot(old.goal.x - goal.x, old.goal.y - goal.y) < M.moved) {
      if (old.phase !== 'done') {
        for (const c of old.members) if (!fit.includes(c)) this.drop(old, c);
        for (const c of fit) if (!old.files.has(c)) this.join(old, c);
      }
      return old;
    }
    // Цель сменилась на ходу — порядок и хвост прежние: новый путь — от головного дальше.
    const trail = old && old.phase !== 'failed' ? this.trailOf(old, fit) : null;
    const order = trail ? new Map(old!.members.map((c, k) => [c, k] as const)) : null;
    this.halt(key);
    // Головной — кто ближе к цели; медик — в хвосте.
    if (order) fit.sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99));
    else fit.sort((a, b) => Number(isMedic(a)) - Number(isMedic(b)) || Math.hypot(a.x - goal.x, a.y - goal.y) - Math.hypot(b.x - goal.x, b.y - goal.y));
    const m: March = {
      key, members: [], goal: { x: goal.x, y: goal.y }, short: o.short ?? M.short, opts: o.opts ?? {}, through: !!o.through, phase: 'seek', route: null, corner: 0, t: 0, at: 0,
      careful: false, hotAt: -1e9, left: M.maxTime, peekFor: 0, waited: 0, half: 1, req: null, trail, files: new Map(),
    };
    for (const c of fit) this.join(m, c);
    this.marches.set(key, m);
    this.stats.marches++;
    this.seek(m);
    return m;
  }

  /** Снять звено с марша (бой по местам, новая задача). */
  halt(key: object): void {
    const m = this.marches.get(key);
    if (!m) return;
    m.req?.cancel();
    for (const c of m.members) if (this.byUnit.get(c) === m) this.byUnit.delete(c);
    this.marches.delete(key);
  }

  /** Боец выбыл из колонны (своё дело: ранен и отходит, взяли в другое звено). */
  leave(c: Character): void {
    const m = this.byUnit.get(c);
    if (m) this.drop(m, c);
  }

  update(dt: number): void {
    if (!this.enabled || !this.marches.size) return;
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = FIRETEAMS.march.step;
    for (const m of this.marches.values()) if (m.phase !== 'done' && m.phase !== 'failed') this.tick(m, FIRETEAMS.march.step);
  }

  /**
   * Шаг бойца в колонне (зовёт мозг вместо своего пути): идёт к своему месту в строю или стоит, глядя в свой сектор. false — в
   * колонне не идёт (не в звене, звено дошло, пути нет) — мозг ведёт сам.
   */
  walk(self: Character, mover: Mover, dt: number): boolean {
    const m = this.byUnit.get(self);
    if (!m || m.phase === 'done' || m.phase === 'failed') return false;
    const f = m.files.get(self)!;
    const r = m.route;
    const now = this.ctx.combat.now;
    if (!r) {
      mover.stop();
      return true;
    }
    if (f.off) {
      // Ещё не в колонне: к своему месту своим путём; у начала пути за головным — ждёт.
      const lead = m.members[0];
      const k = m.members.indexOf(self);
      if (m.phase === 'gather' && self !== lead && Math.hypot(lead.x - self.x, lead.y - self.y) < FIRETEAMS.march.gap * k + 12) {
        mover.stop();
        turnTowards(self, f.look, dt, 5);
        return true;
      }
      const st = mover.status;
      if (now >= f.next || st === 'idle' || st === 'failed' || st === 'arrived') {
        f.next = now + 1.2;
        const p = pointAt(r, Math.max(0, f.want));
        const a = this.ctx.nav.nearestWalkable(p.x, p.y, 3);
        if (a >= 0) mover.goTo(self, this.ctx, a);
      }
      mover.speed = CHARACTER.runSpeed * FIRETEAMS.march.fast;
      return true;
    }
    let left = f.want - f.s;
    // Между шагами расчёта идут за головным, а не за его прошлым местом: иначе строй то растягивается, то сбивается.
    if (m.phase === 'file' && self !== m.members[0]) left += (m.members[0].moveSpeed - self.moveSpeed) * Math.min(0.25, now - m.at);
    const S = FIRETEAMS.march.slack;
    f.moving = f.moving ? left > 1 : left > S + 4;
    if (!f.moving) {
      if (mover.status !== 'idle') mover.stop();
      if (self.moveSpeed < 12) turnTowards(self, f.look, dt, 5);
      return true;
    }
    if (now >= f.next || mover.status !== 'moving') {
      if (mover.status !== 'pending' || now >= f.next) {
        f.next = now + 0.3;
        const end = Math.min(r.len, f.want + (self === m.members[0] ? 0 : 10), f.s + 180);
        const p = pointAt(r, end);
        // Перебегают мимо того, кто держит улицу у края, — стороной, а не сталкивая его под огонь.
        const guard = m.phase === 'cross' && m.members.indexOf(self) < m.half ? m.files.get(m.members[m.half]) : undefined;
        mover.along(this.slice(r, f, self, end, guard ? guard.s + FIRETEAMS.corner.aside : 0), this.ctx.nav.nearestWalkable(p.x, p.y, 2));
      }
    }
    mover.speed = f.run * (self === m.members[0] ? 1 : clamp(0.85 + left / 60, 0.55, 1.3));
    return true;
  }

  // ————— Внутреннее —————

  /** Порядок в колонне — кто дальше по пути, тот впереди (по прямой до цели в переулках ошиблись бы); медик — в хвосте. */
  private order(m: March, r: Route): void {
    for (const c of m.members) {
      const f = m.files.get(c)!;
      f.lost = true;
      locate(r, f, c);
    }
    const place = (c: Character) => {
      const f = m.files.get(c)!;
      const p = pointAt(r, f.s);
      return Math.hypot(p.x - c.x, p.y - c.y) < FIRETEAMS.march.gather * 1.3 ? f.s : -Math.hypot(c.x - r.pts[0].x, c.y - r.pts[0].y);
    };
    const at = new Map(m.members.map((c) => [c, place(c)] as const));
    m.members.sort((a, b) => Number(isMedic(a)) - Number(isMedic(b)) || at.get(b)! - at.get(a)!);
  }

  /** Пройденный кусок пути под колонной (от замыкающего до головного); null — колонны ещё нет. */
  private trailOf(m: March, fit: readonly Character[]): Vec2[] | null {
    const r = m.route;
    const lead = m.members[0];
    const f = lead ? m.files.get(lead) : null;
    if (!r || !f || f.off || !fit.includes(lead) || m.phase === 'gather') return null;
    const from = f.s - FIRETEAMS.march.gap * m.members.length - 40;
    const out: Vec2[] = [];
    for (let i = 0; i < r.pts.length && r.arc[i] < f.s - 4; i++) if (r.arc[i] >= from) out.push(r.pts[i]);
    return out.length ? out : null;
  }

  private join(m: March, c: Character): void {
    const was = this.byUnit.get(c);
    if (was && was !== m) this.drop(was, c);
    m.members.push(c);
    m.files.set(c, { s: 0, i: 0, want: 0, look: c.facing, run: CHARACTER.runSpeed, off: true, lost: true, moving: false, next: 0 });
    this.byUnit.set(c, m);
  }

  private drop(m: March, c: Character): void {
    m.members = m.members.filter((o) => o !== c);
    m.files.delete(c);
    if (this.byUnit.get(c) === m) this.byUnit.delete(c);
  }

  private seek(m: March): void {
    const lead = m.members[0];
    const goal = this.ctx.nav.nearestWalkable(m.goal.x, m.goal.y, 5);
    if (!lead || goal < 0) {
      m.phase = 'failed';
      this.stats.failed++;
      return;
    }
    const access = this.ctx.access?.blockerFor(lead);
    const locks = this.ctx.locks?.blockerFor(lead);
    const own = m.opts.blocked;
    const blocked = access || locks || own ? (n: number) => !!access?.(n) || !!locks?.(n) || !!own?.(n) : undefined;
    m.req = this.ctx.paths.request(lead.x, lead.y, goal, { ...m.opts, extraCost: m.opts.extraCost ?? this.ctx.odds.pathCost(lead, true), blocked });
  }

  /** Кто-то из звена видит врага или только что ранен. */
  private contact(m: March, now: number): boolean {
    for (const c of m.members) {
      if (now - c.lastHurt < FIRETEAMS.march.hurt) return true;
      const g = (c.brain as { gunner?: { target: Character | null; lastSeenAt?: { t: number } } } | null)?.gunner;
      const t = g?.target;
      if (t && t.fit && now - (g.lastSeenAt?.t ?? -1e9) < 0.6) return true;
    }
    return false;
  }

  private phase(m: March, p: MarchPhase): void {
    m.phase = p;
    m.t = 0;
  }

  private tick(m: March, dt: number): void {
    const M = FIRETEAMS.march;
    const K = FIRETEAMS.corner;
    const now = this.ctx.combat.now;
    for (let i = m.members.length - 1; i >= 0; i--) if (!m.members[i].fit) this.drop(m, m.members[i]);
    const n = m.members.length;
    m.at = now;
    if (!n) {
      this.halt(m.key);
      return;
    }
    if (m.phase === 'seek') {
      const q = m.req;
      if (!q || q.status === 'pending') return;
      m.req = null;
      if (q.status !== 'done' || q.points.length < 2) {
        m.phase = 'failed';
        this.stats.failed++;
        return;
      }
      m.route = buildRoute(this.ctx.map, m.trail ? [...m.trail, ...q.points] : q.points);
      m.left = M.maxTime + m.route.len / M.pace;
      if (!m.trail) this.order(m, m.route);
      this.phase(m, m.trail ? 'file' : 'gather');
      m.trail = null;
    }
    const r = m.route!;
    const lead = m.members[0];
    for (const c of m.members) locate(r, m.files.get(c)!, c);
    const f0 = m.files.get(lead)!;
    const dir = (s: number) => headingAt(r, s);
    // Контакт: замерли, стреляют мозги; остальные — в свои сектора.
    if (this.contact(m, now)) {
      if (now - m.hotAt > M.alarm) {
        this.stats.contacts++;
        this.say(m, 'contact', FIRETEAMS.talk.contact);
      }
      m.hotAt = now;
    }
    const hold = !m.through && now - m.hotAt < M.quiet;
    if (hold) {
      m.members.forEach((c, k) => {
        const f = m.files.get(c)!;
        f.want = f.s;
        f.look = this.sector(m, f, k, n, dir(f.s));
      });
      return;
    }
    m.t += dt;
    m.left -= dt;
    if (m.left <= 0) {
      this.arrive(m);
      return;
    }
    const side = sideOf(lead);
    m.careful = m.through ? false : now - m.hotAt < M.alarm || (side !== null && this.ctx.odds.foesAt(side, lead.x, lead.y, M.near).n > 0);
    const run = CHARACTER.runSpeed;
    const pace = run * (m.careful ? M.careful : M.fast);
    if (m.phase === 'gather') {
      let close = 0;
      for (const c of m.members) if (Math.hypot(c.x - lead.x, c.y - lead.y) < M.gather) close++;
      m.members.forEach((c, k) => {
        const f = m.files.get(c)!;
        f.want = k ? -M.gap * k : f0.s;
        f.run = pace;
        f.look = dir(0);
      });
      if (close * 2 < n + 1 && m.t < M.gatherMax) return;
      if (r.len > 200) this.say(m, 'go', 0.5);
      this.phase(m, 'file');
    }
    while (r.corners[m.corner] && r.corners[m.corner].edge < f0.s - 6 && (m.phase === 'file' || m.phase === 'stack')) {
      m.corner++;
      if (m.phase === 'stack') this.phase(m, 'file');
    }
    if (m.phase === 'file' && m.careful && side !== null) {
      const v = this.sight(r, f0.s, lead, side, now);
      const c = r.corners[m.corner];
      if (v && (!c || v.at < c.at - 4)) r.corners.splice(m.corner, 0, v);
    }
    const c0 = r.corners[m.corner];
    if (m.phase === 'file') {
      const stop = m.careful && c0 ? c0.at : r.len;
      // Растянулись — головной сбавляет или ждёт.
      let worst = 0;
      for (let k = 1; k < n; k++) {
        const f = m.files.get(m.members[k])!;
        worst = Math.max(worst, f.off ? Math.hypot(m.members[k].x - lead.x, m.members[k].y - lead.y) - M.gap * k : f0.s - M.gap * k - f.s);
      }
      let slow = 1;
      if (worst > M.lagStop && m.waited < M.lagMax) {
        slow = 0;
        m.waited += dt;
      } else if (worst > M.lag) slow = clamp(1 - (worst - M.lag) / (M.lagStop - M.lag) * 0.6, 0.4, 1);
      else m.waited = Math.max(0, m.waited - dt * 0.25);
      m.members.forEach((c, k) => {
        const f = m.files.get(c)!;
        f.want = k ? f0.s - M.gap * k + 12 : slow ? stop : f.s;
        f.run = k ? pace : pace * (slow || 1);
        f.look = this.sector(m, f, k, n, dir(f.s));
      });
      if (f0.s >= r.len - m.short) {
        this.arrive(m);
        return;
      }
      if (m.careful && c0 && f0.s >= c0.at - M.slack - 2) {
        this.phase(m, 'stack');
        this.stats.corners++;
        m.peekFor = this.rng.range(K.peek[0], K.peek[1]);
        if (n > 1) this.say(m, 'stop', FIRETEAMS.talk.clear);
      }
      return;
    }
    if (!c0) {
      this.phase(m, 'file');
      return;
    }
    if (m.phase === 'stack') {
      let set = true;
      m.members.forEach((c, k) => {
        const f = m.files.get(c)!;
        f.want = c0.at - M.tight * k;
        f.run = pace;
        f.look = this.sector(m, f, k, n, dir(f.s));
        if (!f.off && f.s < f.want - 14) set = false;
      });
      if (set || m.t > K.stack) this.phase(m, 'peek');
      return;
    }
    if (m.phase === 'peek') {
      m.members.forEach((c, k) => {
        const f = m.files.get(c)!;
        f.want = k ? c0.at - M.tight * k + 6 : c0.edge + K.step * 0.4;
        f.run = run * M.careful;
        f.look = k ? this.sector(m, f, k, n, dir(f.s)) : c0.look;
      });
      if (m.t < m.peekFor + 0.3) return;
      if (n > 1) this.say(m, 'clear', FIRETEAMS.talk.clear);
      if (c0.wide && n > 1) {
        m.half = n >= K.half ? 2 : 1;
        // Кто выглянул, остаётся держать улицу; бегут следующие за ним — и дальше ведут они.
        m.members.splice(m.half, 0, m.members.shift()!);
        this.phase(m, 'cross');
        this.stats.crossings++;
        this.say(m, 'cross', FIRETEAMS.talk.cross, m.members[m.half]);
      } else {
        m.corner++;
        this.phase(m, 'file');
      }
      return;
    }
    const far = c0.end + K.beyond;
    if (m.phase === 'cross') {
      let over = true;
      // Бегут, когда прикрывающий уже встал к краю (или заждались).
      const guard = m.files.get(m.members[m.half]);
      const set = !guard || guard.off || guard.s >= c0.edge + K.step * 0.2 - M.slack - 4 || m.t > K.set;
      m.members.forEach((c, k) => {
        const f = m.files.get(c)!;
        if (k < m.half) {
          f.want = set ? Math.min(r.len, far + M.gap * (m.half - 1 - k)) : f.s;
          f.run = run * M.cross;
          f.look = k ? c0.look : dir(f.want);
          if (!f.off && f.s < Math.min(r.len, c0.end) - 4) over = false;
        } else {
          // Очередной встаёт к краю и держит улицу, пока двое бегут.
          f.want = k === m.half ? c0.edge + K.step * 0.2 : c0.at - M.tight * (k - m.half);
          f.run = run * M.careful;
          f.look = k === m.half ? c0.look : this.sector(m, f, k, n, dir(f.s));
        }
      });
      if (over || m.t > K.cross) this.phase(m, 'follow');
      return;
    }
    // follow: остальные — за ними; первые отходят вперёд, освобождая место, и держат улицу с той стороны.
    const next = r.corners[m.corner + 1];
    const front = Math.min(r.len, Math.max(far, Math.min(far + M.gap * (n - 1), next ? next.at : Infinity)));
    const gap = Math.max(16, (front - c0.end - 2) / Math.max(1, n - 1));
    let over = true;
    m.members.forEach((c, k) => {
      const f = m.files.get(c)!;
      f.want = front - gap * k;
      f.run = run * M.cross;
      f.look = k === 1 ? c0.look : this.sector(m, f, k, n, dir(f.s));
      // За краем места на всех может не быть (сразу следующий угол) — тогда довольно дойти до своего.
      if (!f.off && f.s < Math.min(r.len, c0.end, f.want - M.slack) - 4) over = false;
    });
    if (over || m.t > K.cross) {
      m.corner++;
      this.phase(m, 'file');
    }
  }

  /** Где путь впереди выходит на глаза известному врагу (FIRETEAMS.sight): угол перед этим местом; null — не выходит или уже на виду. */
  private sight(r: Route, from: number, lead: Character, side: 0 | 1, now: number): Corner | null {
    const V = FIRETEAMS.sight;
    const eyes = this.eyes;
    eyes.length = 0;
    for (const [o, k] of this.ctx.odds.contacts(side)) {
      if (!o.fit || now - k.t > V.memory) continue;
      const d = Math.hypot(k.x - lead.x, k.y - lead.y);
      if (d > V.reach || (eyes.length === V.eyes && d >= eyes[V.eyes - 1].d)) continue;
      if (eyes.length === V.eyes) eyes.pop();
      let i = eyes.length;
      while (i > 0 && eyes[i - 1].d > d) i--;
      eyes.splice(i, 0, { x: k.x, y: k.y, d });
    }
    if (!eyes.length) return null;
    const map = this.ctx.map;
    const seen = (s: number): Vec2 | null => {
      const p = pointAt(r, s);
      return eyes.find((e) => Math.hypot(e.x - p.x, e.y - p.y) < V.reach && lineOfSight(map, e.x, e.y, p.x, p.y)) ?? null;
    };
    if (seen(from)) return null;
    for (let a = from + V.step; a <= Math.min(r.len, from + V.ahead); a += V.step) {
      const e = seen(a);
      if (!e) continue;
      let b = a + V.step;
      while (b < r.len && b - a < FIRETEAMS.route.max && seen(b)) b += V.step * 1.6;
      const p = pointAt(r, a);
      return { at: Math.max(0, a - V.back), edge: a, end: Math.min(b, r.len), look: Math.atan2(e.y - p.y, e.x - p.x), wide: b - a >= FIRETEAMS.route.wide };
    }
    return null;
  }

  private arrive(m: March): void {
    m.phase = 'done';
    this.stats.arrived++;
    for (const c of m.members) if (this.byUnit.get(c) === m) this.byUnit.delete(c);
  }

  /** Сектор стоящего k-го: головной — вперёд, замыкающий — назад, остальные — от стены, через одного вперёд и вбок. */
  private sector(m: March, f: File, k: number, n: number, dir: number): number {
    if (k === 0) return dir;
    if (k === n - 1 && n > 2) return dir + Math.PI;
    const w = m.route!.wall[f.i] || (k % 2 ? 1 : -1);
    return dir - w * (k % 2 ? 1.3 : 0.6);
  }

  private say(m: March, kind: keyof (typeof FIRETEAMS)['lines']['combine'], chance: number, by: Character | undefined = m.members[0]): void {
    if (!by || !this.rng.chance(chance)) return;
    const now = this.ctx.combat.now;
    if (by.isPlayer || (by.speech && by.speech.until > now)) return;
    const L = by.faction === 'rebel' ? FIRETEAMS.lines.rebel : FIRETEAMS.lines.combine;
    by.say(this.rng.pick(L[kind]), now, BARKS.duration);
  }

  /** Точка пути, отодвинутая от стены (некуда — она сама). */
  private aside(r: Route, i: number): Vec2 {
    const p = r.pts[i];
    if (!r.wall[i]) return p;
    const h = headingAt(r, r.arc[i]);
    const d = FIRETEAMS.corner.aside * r.wall[i];
    const q = { x: p.x + Math.sin(h) * d, y: p.y - Math.cos(h) * d };
    return circleHitsSolid(this.ctx.map, q.x, q.y, CHARACTER.radius) ? p : q;
  }

  /** Кусок пути бойца от себя до отметки end; до отметки pass — на FIRETEAMS.corner.aside px дальше от стены (обойти стоящего у неё). */
  private slice(r: Route, f: File, self: Character, end: number, pass = 0): Vec2[] {
    const out: Vec2[] = [{ x: self.x, y: self.y }];
    let i = f.i + 1;
    while (i < r.pts.length && r.arc[i] <= f.s + 6) i++;
    for (; i < r.pts.length && r.arc[i] < end - 1; i++) out.push(r.arc[i] < pass ? this.aside(r, i) : r.pts[i]);
    out.push(pointAt(r, end));
    return out;
  }
}

/** Где боец на пути: ближайшая точка рядом с прежней (отстал или вне колонны — по всему пути). */
function locate(r: Route, f: File, c: Vec2): void {
  const last = r.pts.length - 2;
  const from = f.lost ? 0 : Math.max(0, f.i - 3);
  const to = f.lost ? last : Math.min(last, f.i + 8);
  let best = Infinity;
  for (let i = from; i <= to; i++) {
    const a = r.pts[i];
    const b = r.pts[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const L2 = dx * dx + dy * dy || 1;
    const t = clamp(((c.x - a.x) * dx + (c.y - a.y) * dy) / L2, 0, 1);
    const ex = a.x + dx * t - c.x;
    const ey = a.y + dy * t - c.y;
    const d = ex * ex + ey * ey;
    if (d < best) {
      best = d;
      f.i = i;
      f.s = r.arc[i] + Math.sqrt(L2) * t;
    }
  }
  f.off = best > FIRETEAMS.march.off * FIRETEAMS.march.off;
  f.lost = f.off;
}

/** Точка пути на отметке s. */
export function pointAt(r: Route, s: number): Vec2 {
  const n = r.pts.length;
  if (s <= 0) return { x: r.pts[0].x, y: r.pts[0].y };
  if (s >= r.len) return { x: r.pts[n - 1].x, y: r.pts[n - 1].y };
  let a = 0;
  let b = n - 1;
  while (b - a > 1) {
    const m = (a + b) >> 1;
    if (r.arc[m] <= s) a = m;
    else b = m;
  }
  const t = (s - r.arc[a]) / (r.arc[b] - r.arc[a] || 1);
  return { x: r.pts[a].x + (r.pts[b].x - r.pts[a].x) * t, y: r.pts[a].y + (r.pts[b].y - r.pts[a].y) * t };
}

/** Направление пути на отметке s, рад. */
function headingAt(r: Route, s: number): number {
  const a = pointAt(r, Math.max(0, s - 6));
  const b = pointAt(r, Math.min(r.len, s + 26));
  return Math.atan2(b.y - a.y, b.x - a.x);
}

/**
 * Разбор пути (FIRETEAMS.route): частые точки, прижатые к ближней стене, и углы — места, где сбоку открывается улица, двор или
 * поворот самого пути. Лучи — по два на точку, один раз на путь.
 */
export function buildRoute(map: GameMap, path: readonly Vec2[]): Route {
  const R = FIRETEAMS.route;
  const raw: Vec2[] = [];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(1, Math.round(L / R.sample));
    for (let k = 0; k < n; k++) raw.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  const end = path[path.length - 1];
  raw.push({ x: end.x, y: end.y });
  const n = raw.length;
  const nx = new Array<number>(n);
  const ny = new Array<number>(n);
  const free: [number[], number[]] = [new Array<number>(n), new Array<number>(n)];
  for (let i = 0; i < n; i++) {
    const a = raw[Math.max(0, i - 1)];
    const b = raw[Math.min(n - 1, i + 1)];
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    nx[i] = -(b.y - a.y) / L;
    ny[i] = (b.x - a.x) / L;
    free[0][i] = castRay(map, raw[i].x, raw[i].y, nx[i], ny[i], R.look);
    free[1][i] = castRay(map, raw[i].x, raw[i].y, -nx[i], -ny[i], R.look);
  }
  const pts: Vec2[] = [];
  const arc: number[] = [];
  const wall: number[] = [];
  const at = new Array<number>(n);
  const push = (p: Vec2, w: number) => {
    const q = pts[pts.length - 1];
    arc.push(q ? arc[arc.length - 1] + Math.hypot(p.x - q.x, p.y - q.y) : 0);
    pts.push(p);
    wall.push(w);
  };
  const r = CHARACTER.radius;
  let off = 0;
  for (let i = 0; i < n; i++) {
    const a = free[0][i];
    const b = free[1][i];
    const near = Math.min(a, b);
    const w = near < R.probe * 1.6 ? (a < b ? 1 : -1) : 0;
    const want = near < R.probe && near > R.keep ? w * Math.min(R.shift, near - R.keep) : 0;
    off += clamp(want - off, -R.slope, R.slope);
    let p: Vec2 = raw[i];
    const prev = pts[pts.length - 1];
    if (i > 0 && i < n - 1 && Math.abs(off) > 1) {
      const q = { x: raw[i].x + nx[i] * off, y: raw[i].y + ny[i] * off };
      if (!circleHitsSolid(map, q.x, q.y, r + 1) && segmentClear(map, prev.x, prev.y, q.x, q.y, r)) p = q;
      else off = 0;
    }
    if (p === raw[i] && prev && i > 0 && prev !== raw[i - 1] && !segmentClear(map, prev.x, prev.y, p.x, p.y, r)) push(raw[i - 1], w);
    push(p, w);
    at[i] = arc[arc.length - 1];
  }
  const corners: Corner[] = [];
  for (const side of [0, 1] as const) {
    const D = free[side];
    for (let i = 2; i < n - 1; i++) {
      const before = Math.min(D[i - 1], D[i - 2]);
      if (before > R.closed || D[i] - before < R.depth) continue;
      let j = i + 1;
      while (j < n - 1 && D[j] - before > R.depth * 0.6 && at[j] - at[i] < R.max) j++;
      const edge = at[i] - R.sample * 0.5;
      const w = at[j] - edge;
      const sg = side === 0 ? 1 : -1;
      if (w >= R.sample * 1.4) corners.push({ at: Math.max(0, edge - R.back), edge, end: at[j], look: Math.atan2(ny[i] * sg, nx[i] * sg), wide: w >= R.wide });
      i = j;
    }
  }
  corners.sort((u, v) => u.at - v.at);
  const out: Corner[] = [];
  for (const c of corners) {
    const p = out[out.length - 1];
    if (p && c.at - p.at < R.minGap) {
      p.end = Math.min(p.edge + R.max, Math.max(p.end, c.end));
      p.wide = p.wide || c.wide;
    } else out.push(c);
  }
  return { pts, arc, wall, len: arc[arc.length - 1] ?? 0, corners: out };
}
