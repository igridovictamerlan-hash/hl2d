/** Описание системы — docs/search.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { Vec2 } from '../core/math';
import type { Case, Look } from './Suspects';
import { SEARCH } from '../config/search';
import { CODE7 } from '../config/codeSeven';
import { FACTIONS } from '../config/factions';
import { RADIO } from '../config/radio';
import { CpBrain } from '../ai/brains/CpBrain';
import { CitizenBrain } from '../ai/brains/CitizenBrain';
import { Memory, type Sighting } from './Memory';
import { lineOfSight } from '../world/visibility';
import { whereOf } from '../world/places';
import { T } from '../world/tiles';
import { faceTowards, turnTowards } from '../ai/facing';
import { wantedLevel } from './LawSystem';
import { fmt } from './Radio';

const near: Character[] = [];

/** Пост перекрытия: место на улице у кольца, лицом наружу; кто стоит. */
export interface CordonPost {
  pos: Vec2;
  face: number;
  holder: Character | null;
}

/** Поисковик спрашивает прохожего. */
interface Ask {
  unit: Character;
  who: Character;
  at: number;
}

/**
 * Поиск: кого ищут, где видели последним, куда шёл; карта вероятностей клетками по окну вокруг точки (расстояние по
 * проходимым путям, помещение ли, когда осмотрена); поисковики, посты перекрытия, опросы.
 */
export interface SearchOp {
  id: number;
  /** fugitive — ушёл от погони (ищут его по ориентировке); case — дело об убийстве или нападении (по приметам). */
  kind: 'fugitive' | 'case';
  subject: Character;
  caseRef: Case | null;
  /** Приметы на момент наблюдения (как его описали). */
  look: Look | null;
  /** Откуда ищут: последнее место, когда там был, куда шёл. */
  x: number;
  y: number;
  t0: number;
  heading: number | null;
  opened: number;
  where: string;
  cordon: boolean;
  home: Vec2 | null;
  /** Сетка: левый верхний угол окна (px), размеры в клетках. */
  gx: number;
  gy: number;
  gw: number;
  gh: number;
  /** Путь от исходной точки до клетки (px, Infinity — не дойти), якорь клетки, помещение ли, когда осмотрена. */
  dist: Float32Array;
  anchor: Int32Array;
  indoor: Uint8Array;
  cleared: Float32Array;
  units: Set<Character>;
  goal: Map<Character, number>;
  lookUntil: Map<Character, number>;
  nextAsk: Map<Character, number>;
  asked: Set<Character>;
  asks: Ask[];
  posts: CordonPost[];
  lastTip: number;
  /** Перекрытие объявлено в эфир (первый пост занят). */
  cordonAired: boolean;
  /** Код 7 (убийца ВС): на перекрытие можно снять постовых города (CODE7.reserve). */
  urgent: boolean;
  closed: boolean;
}

/**
 * Поиск по карте вероятностей и перекрытие квартала. Открывается, когда ВС упустил беглеца (Pursuit) или по свежему
 * делу об убийстве и нападении (Suspects). Поисковики идут не по случайным точкам, а туда, где беглец вероятнее всего:
 * куда он мог дойти от последней точки за прошедшее время, по ходу бегства, в помещениях, у дома (если личность
 * известна) и где ещё никто не смотрел. Осмотренное «зарастает» вновь. Прохожих спрашивают; видевший беглеца
 * рассказывает (или врёт), и поиск сдвигается. Серьёзное дело — посты на улицах вокруг: проверяют всех выходящих.
 */
export class Search {
  enabled = SEARCH.enabled;
  readonly rng: Rng;
  readonly ops: SearchOp[] = [];
  readonly stats = { opened: 0, cases: 0, cordons: 0, posts: 0, units: 0, cells: 0, asked: 0, told: 0, lied: 0, tips: 0, spotted: 0, caught: 0, timeout: 0, gone: 0, reserve: 0, dropped: 0 };
  private nextId = 1;
  private tickLeft = 0;
  /** Открываемый сейчас поиск — по Коду 7 (снимать постовых на перекрытие). */
  private urgentNext = false;
  /** BFS по якорям окна (переиспользуется). */
  private bfsDist = new Int32Array(0);
  private bfsQueue = new Int32Array(0);

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x5ea4c);
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  /** Идёт ли поиск этого человека. */
  of(c: Character): SearchOp | null {
    return this.ops.find((o) => !o.closed && o.subject === c) ?? null;
  }

  /** Новый персонаж: прежнего больше не ищут. */
  forget(c: Character): void {
    for (const op of [...this.ops]) if (op.subject === c) this.close(op, 'gone');
  }

  // ───────────────────────────── открыть ─────────────────────────────

  /** ВС упустил беглеца: поиск от последней точки (уже ищут — сдвинуть). null — не открыт (выключено, не в городе…). */
  openFugitive(t: Character, s: Sighting | null, urgent = false): SearchOp | null {
    if (!this.enabled || !s || !t.alive) return null;
    const cordon = urgent || t.hostile || (t.law.wanted && wantedLevel(t) >= 2);
    const old = this.of(t);
    if (old && urgent) old.urgent = true;
    const op = old ? this.open('fugitive', t, null, s.x, s.y, s.t, Memory.heading(s), cordon) : this.openNew(t, s, cordon, urgent);
    return op;
  }

  /** Новый поиск (urgent — Код 7: на перекрытие и постовых города). */
  private openNew(t: Character, s: Sighting, cordon: boolean, urgent: boolean): SearchOp | null {
    this.urgentNext = urgent;
    try {
      return this.open('fugitive', t, null, s.x, s.y, s.t, Memory.heading(s), cordon);
    } finally {
      this.urgentNext = false;
    }
  }

  /** Свежее дело об убийстве или нападении (Suspects): ищут по приметам от места, куда ушёл, с перекрытием. */
  openCase(cs: Case): SearchOp | null {
    if (!this.enabled || cs.closed || !cs.actor.alive) return null;
    const op = this.open('case', cs.actor, cs, cs.lastX, cs.lastY, cs.at, cs.dir, true);
    if (op) this.stats.cases++;
    return op;
  }

  private open(kind: SearchOp['kind'], subject: Character, cs: Case | null, x: number, y: number, t0: number, heading: number | null, cordon: boolean): SearchOp | null {
    const ctx = this.ctx;
    if (ctx.war.code === 'red' || ctx.map.levelAt(x, y) !== 'city') return null;
    const old = this.of(subject);
    if (old) {
      this.reseed(old, x, y, t0, heading);
      if (cordon && !old.cordon) old.cordon = true;
      return old;
    }
    const zone = ctx.map.zoneAtWorld(x, y);
    const k = zone?.kind;
    if (k === 'checkpoint' || k === 'outlands' || k === 'wasteland' || k === 'nexus' || k === 'prison') return null;
    // Мест на поиск мало: штаб ищет самых опасных — ради убийцы сотрудника мелкого беглеца бросают (systems/Headquarters).
    if (this.ops.length >= SEARCH.maxOpen) {
      const hq = ctx.hq;
      if (!hq.enabled) return null;
      const weak = this.ops.reduce((a, b) => (hq.weigh(b.subject) < hq.weigh(a.subject) ? b : a));
      if (hq.weigh(weak.subject) >= hq.weigh(subject)) return null;
      this.close(weak, 'gone');
      this.stats.dropped++;
    }
    const C = SEARCH.cell;
    const n = Math.ceil((SEARCH.radius * 2) / C);
    const op: SearchOp = {
      id: this.nextId++, kind, subject, caseRef: cs, look: cs?.desc ?? ctx.suspects?.lookOf(subject) ?? null,
      x, y, t0, heading, opened: this.now, where: whereOf(zone), cordon, home: null,
      gx: 0, gy: 0, gw: n, gh: n,
      dist: new Float32Array(n * n), anchor: new Int32Array(n * n), indoor: new Uint8Array(n * n), cleared: new Float32Array(n * n),
      units: new Set(), goal: new Map(), lookUntil: new Map(), nextAsk: new Map(), asked: new Set(), asks: [], posts: [], lastTip: -1e9, cordonAired: false, urgent: false, closed: false,
    };
    op.urgent = this.urgentNext;
    if (!this.build(op)) return null;
    // Адрес прописки — если личность известна (розыск по паспорту или установлена по делу).
    const named = kind === 'fugitive' ? subject.law.wanted && !subject.disguised : !!cs?.named;
    const home = named ? ctx.housing?.of(subject) : null;
    if (home) op.home = { x: home.at.x, y: home.at.y };
    this.ops.push(op);
    this.stats.opened++;
    this.recruit(op);
    if (op.cordon) this.cordon(op);
    const units = [...op.units];
    ctx.radio?.searchNews(this.rng.pick(SEARCH.radio.open), op, subject, this.ctx.suspects ? this.describe(op) : null, units, null);
    return op;
  }

  /** Приметы для эфира. */
  private describe(op: SearchOp): string | null {
    if (op.caseRef) return this.ctx.suspects.describe(op.caseRef);
    return this.ctx.radio?.describe(op.subject) ?? null;
  }

  /** Новые сведения (свидетель, снова потеряли): поиск — от новой точки, осмотренное — заново. */
  private reseed(op: SearchOp, x: number, y: number, t0: number, heading: number | null): void {
    op.t0 = t0;
    op.heading = heading;
    const moved = Math.hypot(x - op.x, y - op.y) > SEARCH.cell * 2;
    op.x = x;
    op.y = y;
    if (moved) this.build(op);
    else op.cleared.fill(0);
    op.goal.clear();
    op.lookUntil.clear();
  }

  /**
   * Карта: окно radius вокруг точки, BFS по якорям того же уровня — путь до каждой клетки (по 4 соседям, ×ts), якорь
   * клетки (ближайший по пути), помещение или двор.
   */
  private build(op: SearchOp): boolean {
    const { nav, map } = this.ctx;
    const C = SEARCH.cell;
    const R = SEARCH.radius;
    op.gx = op.x - R;
    op.gy = op.y - R;
    op.dist.fill(Infinity);
    op.anchor.fill(-1);
    op.indoor.fill(0);
    op.cleared.fill(0);
    const start = nav.nearestWalkable(op.x, op.y, 4);
    if (start < 0) return false;
    const ts = nav.ts;
    const ax0 = Math.max(0, Math.floor(op.gx / ts) - 1);
    const ay0 = Math.max(0, Math.floor(op.gy / ts) - 1);
    const ax1 = Math.min(nav.w - 1, Math.ceil((op.x + R) / ts));
    const ay1 = Math.min(nav.h - 1, Math.ceil((op.y + R) / ts));
    const ww = ax1 - ax0 + 1;
    const wh = ay1 - ay0 + 1;
    if (this.bfsDist.length < ww * wh) {
      this.bfsDist = new Int32Array(ww * wh);
      this.bfsQueue = new Int32Array(ww * wh);
    }
    const D = this.bfsDist;
    D.fill(-1, 0, ww * wh);
    const Q = this.bfsQueue;
    const lvl = nav.level[start];
    const sx = nav.ax(start) - ax0;
    const sy = nav.ay(start) - ay0;
    let head = 0;
    let tail = 0;
    D[sy * ww + sx] = 0;
    Q[tail++] = sy * ww + sx;
    while (head < tail) {
      const cur = Q[head++];
      const lx = cur % ww;
      const ly = (cur - lx) / ww;
      const ax = lx + ax0;
      const ay = ly + ay0;
      const a = ay * nav.w + ax;
      const d = D[cur];
      const wx = nav.worldX(a);
      const wy = nav.worldY(a);
      const cx = Math.floor((wx - op.gx) / C);
      const cy = Math.floor((wy - op.gy) / C);
      if (cx >= 0 && cy >= 0 && cx < op.gw && cy < op.gh) {
        const ci = cy * op.gw + cx;
        const pd = d * ts;
        if (pd < op.dist[ci]) {
          op.dist[ci] = pd;
          op.anchor[ci] = a;
          const t = map.tileAt(ax + 1, ay + 1);
          op.indoor[ci] = t === T.INTERIOR || t === T.COURTYARD ? 1 : 0;
        }
      }
      for (let k = 0; k < 4; k++) {
        const nx = lx + (k === 0 ? -1 : k === 1 ? 1 : 0);
        const ny = ly + (k === 2 ? -1 : k === 3 ? 1 : 0);
        if (nx < 0 || ny < 0 || nx >= ww || ny >= wh) continue;
        const ni = ny * ww + nx;
        if (D[ni] >= 0) continue;
        const b = (ny + ay0) * nav.w + nx + ax0;
        if (!nav.walk[b] || nav.level[b] !== lvl) continue;
        D[ni] = d + 1;
        Q[tail++] = ni;
      }
    }
    return true;
  }

  // ───────────────────────────── вероятность ─────────────────────────────

  private cx(op: SearchOp, i: number): number {
    return op.gx + ((i % op.gw) + 0.5) * SEARCH.cell;
  }

  private cy(op: SearchOp, i: number): number {
    return op.gy + (Math.floor(i / op.gw) + 0.5) * SEARCH.cell;
  }

  /** Насколько вероятно, что он в клетке сейчас (без нормировки). */
  weight(op: SearchOp, i: number, now = this.now): number {
    const d = op.dist[i];
    if (!(d < Infinity)) return 0;
    const S = SEARCH;
    const R = S.r0 + S.speed * Math.max(0, now - op.t0);
    let w = d <= R ? 1 : S.beyond;
    if (op.indoor[i]) w *= S.indoor;
    const x = this.cx(op, i);
    const y = this.cy(op, i);
    if (op.heading !== null && Math.hypot(x - op.x, y - op.y) > S.cell) {
      let a = Math.atan2(y - op.y, x - op.x) - op.heading;
      while (a > Math.PI) a -= Math.PI * 2;
      while (a < -Math.PI) a += Math.PI * 2;
      if (Math.abs(a) <= (S.heading.cone * Math.PI) / 180) w *= S.heading.bonus;
    }
    if (op.home && Math.hypot(x - op.home.x, y - op.home.y) < S.home.radius) w *= S.home.bonus;
    const c = op.cleared[i];
    if (c > 0) w *= Math.max(0.03, Math.min(1, (now - c) / S.regrow));
    return w;
  }

  /** Куда идти поисковику: самая вероятная клетка с поправкой на дальность, не у целей других. */
  private pick(op: SearchOp, u: Character): number {
    const taken: Vec2[] = [];
    for (const [o, g] of op.goal) if (o !== u && g >= 0) taken.push({ x: this.cx(op, g), y: this.cy(op, g) });
    let best = -1;
    let bs = 0;
    const now = this.now;
    for (let i = 0; i < op.dist.length; i++) {
      if (op.anchor[i] < 0) continue;
      const w = this.weight(op, i, now);
      if (w <= 0) continue;
      const x = this.cx(op, i);
      const y = this.cy(op, i);
      if (taken.some((p) => Math.hypot(p.x - x, p.y - y) < SEARCH.spacing)) continue;
      const s = w / (1 + Math.hypot(x - u.x, y - u.y) / SEARCH.travel);
      if (s > bs) {
        bs = s;
        best = i;
      }
    }
    return best;
  }

  // ───────────────────────────── поисковик (из CpBrain, состояние search) ─────────────────────────────

  /** Шаг поисковика: к вероятной клетке, осмотреться, спросить прохожего. */
  step(b: CpBrain, op: SearchOp, dt: number): void {
    const self = b.self;
    const ctx = this.ctx;
    const now = this.now;
    const ask = op.asks.find((a) => a.unit === self);
    if (ask) {
      b.mover.stop();
      faceTowards(self, ask.who.x, ask.who.y, dt);
      return;
    }
    let g = op.goal.get(self) ?? -1;
    if (g >= 0) {
      const a = op.anchor[g];
      const st = b.mover.status;
      const there = Math.hypot(ctx.nav.worldX(a) - self.x, ctx.nav.worldY(a) - self.y) < 24 || st === 'arrived';
      if (st === 'failed' || st === 'idle' && !there) {
        op.cleared[g] = now;
        op.goal.delete(self);
        g = -1;
      } else if (there) {
        const lu = op.lookUntil.get(self) ?? 0;
        if (lu === 0) {
          b.mover.stop();
          op.cleared[g] = now;
          op.lookUntil.set(self, now + this.rng.range(SEARCH.look[0], SEARCH.look[1]));
          if (this.rng.chance(0.25)) self.say(this.rng.pick(SEARCH.lines.look), now, 1.5);
        } else if (now < lu) {
          if (ctx.sceneWork?.enabled) ctx.sceneWork.glance(self, dt);
          else turnTowards(self, self.facing + Math.sin(now * 2.4) * 0.12, dt, 3);
        } else {
          op.goal.delete(self);
          op.lookUntil.delete(self);
          g = -1;
        }
      }
    }
    if (g < 0) {
      g = this.pick(op, self);
      if (g < 0) return;
      op.goal.set(self, g);
      op.lookUntil.set(self, 0);
      b.mover.goTo(self, ctx, op.anchor[g]);
      this.stats.cells++;
    }
    if (now >= (op.nextAsk.get(self) ?? 0)) {
      op.nextAsk.set(self, now + SEARCH.ask.every);
      const who = this.passerby(op, self);
      if (who) {
        op.asks.push({ unit: self, who, at: now });
        op.asked.add(who);
        this.stats.asked++;
        b.mover.stop();
        self.say(this.rng.pick(SEARCH.lines.ask), now, 2);
      }
    }
  }

  /** Кого спросить: житель рядом на виду, не спрошенный в этом поиске. */
  private passerby(op: SearchOp, u: Character): Character | null {
    const ctx = this.ctx;
    for (const o of ctx.entities.near(u.x, u.y, SEARCH.ask.reach, near)) {
      if (o === u || o === op.subject || !o.alive || o.downed || o.isPlayer || o.law.phase !== 'none' || op.asked.has(o)) continue;
      if (FACTIONS[o.faction].authority || !(o.brain instanceof CitizenBrain) || o.asleep) continue;
      if (!ctx.law.canSee(u, o)) continue;
      return o;
    }
    return null;
  }

  /** Ответ прохожего: видел и расскажет — поиск сдвигается; соврёт — сдвигается не туда; не видел или молчит. */
  private answer(op: SearchOp, a: Ask): void {
    const { unit, who } = a;
    const ctx = this.ctx;
    const now = this.now;
    if (!who.alive || !unit.alive) return;
    const s = ctx.memory?.lastSeen(who, op.subject) ?? null;
    const fresh = !!s && now - s.t <= SEARCH.ask.fresh;
    const closed = who.gang >= 0 || who.faction === 'rebel' || who.profession === 'thief' || who.profession === 'bandit' || who.profession === 'outcast' || who.disguised;
    const loved = !!ctx.relations?.enabled && ctx.relations.loved(who, op.subject);
    if (closed || (!fresh && who.loyalty < 0 && this.rng.chance(0.5))) {
      who.say(this.rng.pick(SEARCH.lines.silent), now, 2);
      return;
    }
    if (!fresh) {
      who.say(this.rng.pick(SEARCH.lines.none), now, 2);
      return;
    }
    const p = SEARCH.ask.tell + Math.max(-30, Math.min(100, who.loyalty)) * 0.003;
    if (loved || !this.rng.chance(Math.max(0.1, Math.min(0.97, p)))) {
      if (loved) {
        // Свой — уводит погоню в другую сторону.
        const h = Memory.heading(s!);
        const fake = h === null ? this.rng.range(0, Math.PI * 2) : h + Math.PI;
        this.stats.lied++;
        who.say(fmt(this.rng.pick(SEARCH.lines.lied), { dir: dirWord(fake) }), now, 2.5);
        this.reseed(op, who.x, who.y, now - 5, fake);
      } else who.say(this.rng.pick(SEARCH.lines.none), now, 2);
      return;
    }
    this.stats.told++;
    const h = Memory.heading(s!);
    const where = whereOf(ctx.map.zoneAtWorld(s!.x, s!.y));
    who.say(fmt(this.rng.pick(SEARCH.lines.told), { dir: h === null ? 'куда-то' : dirWord(h), where }), now, 3);
    this.reseed(op, s!.x, s!.y, s!.t, h ?? op.heading);
    if (now - op.lastTip > 10) {
      op.lastTip = now;
      this.stats.tips++;
      ctx.radio?.searchNews(this.rng.pick(SEARCH.radio.tip), s!, op.subject, null, [], unit, h === null ? undefined : dirWord(h));
    }
  }

  // ───────────────────────────── набор людей и перекрытие ─────────────────────────────

  /** Свободные патрульные рядом с поиском (те, кого можно снять на пост или поиск). */
  private pool(x: number, y: number, r: number): Character[] {
    const out: Character[] = [];
    for (const c of this.ctx.entities.list) {
      const b = c.brain;
      if (!c.alive || c.isPlayer || !(b instanceof CpBrain) || c.law.phase !== 'none' || !b.canExitPost()) continue;
      if (this.ctx.map.levelAt(c.x, c.y) !== 'city' || Math.hypot(c.x - x, c.y - y) > r) continue;
      out.push(c);
    }
    out.sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
    return out;
  }

  /** Постовые города, которых Код 7 может снять на перекрытие (сколько ещё можно — CODE7.reserve минус снятые). */
  private reserve(x: number, y: number, r: number): Character[] {
    let used = 0;
    for (const o of this.ops) for (const p of o.posts) if (p.holder?.brain instanceof CpBrain && p.holder.brain.guardPost) used++;
    const left = CODE7.reserve - used;
    if (left <= 0) return [];
    const out: Character[] = [];
    for (const c of this.ctx.entities.list) {
      const b = c.brain;
      if (!c.alive || c.isPlayer || !(b instanceof CpBrain) || c.law.phase !== 'none' || !b.canReserve()) continue;
      if (this.ctx.map.levelAt(c.x, c.y) !== 'city' || Math.hypot(c.x - x, c.y - y) > r) continue;
      out.push(c);
    }
    out.sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
    if (out.length) this.stats.reserve += Math.min(out.length, left);
    return out.slice(0, left);
  }

  private recruit(op: SearchOp): void {
    for (const u of [...op.units]) if (!u.alive || !(u.brain instanceof CpBrain) || u.brain.searchOp !== op) op.units.delete(u);
    if (op.units.size >= SEARCH.units) return;
    for (const c of this.pool(op.x, op.y, SEARCH.recruit)) {
      if (op.units.size >= SEARCH.units) break;
      (c.brain as CpBrain).assignSearch(op);
      op.units.add(c);
      this.stats.units++;
    }
  }

  /** Посты перекрытия: улицы, пересекающие кольцо cordon.radius пути от точки, широкие и по ходу бегства — первыми. */
  private cordon(op: SearchOp): void {
    const P = SEARCH.cordon;
    // Район уже закрыл штаб (systems/Headquarters): выходы держат его посты, своих не ставят, занятых — отпускают.
    if (this.ctx.hq.holds(op.x, op.y)) {
      for (const p of op.posts) {
        const b = p.holder?.brain;
        if (b instanceof CpBrain && b.rally === p.pos) b.releaseCordonPost();
        p.holder = null;
      }
      return;
    }
    if (!op.posts.length) {
      const cand: { i: number; s: number }[] = [];
      for (let i = 0; i < op.dist.length; i++) {
        const d = op.dist[i];
        if (op.anchor[i] < 0 || op.indoor[i] || d < P.radius || d > P.radius + P.band) continue;
        // Ширина улицы — сколько открытых соседних клеток.
        let open = 0;
        const x = i % op.gw;
        const y = Math.floor(i / op.gw);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= op.gw || ny >= op.gh) continue;
          const j = ny * op.gw + nx;
          if (op.anchor[j] >= 0 && !op.indoor[j]) open++;
        }
        let s = open;
        if (op.heading !== null) {
          let a = Math.atan2(this.cy(op, i) - op.y, this.cx(op, i) - op.x) - op.heading;
          while (a > Math.PI) a -= Math.PI * 2;
          while (a < -Math.PI) a += Math.PI * 2;
          s += Math.cos(a) * 3;
        }
        cand.push({ i, s });
      }
      cand.sort((a, b) => b.s - a.s || a.i - b.i);
      for (const c of cand) {
        if (op.posts.length >= P.posts) break;
        const a = op.anchor[c.i];
        const pos = { x: this.ctx.nav.worldX(a), y: this.ctx.nav.worldY(a) };
        if (op.posts.some((p) => Math.hypot(p.pos.x - pos.x, p.pos.y - pos.y) < P.spacing)) continue;
        op.posts.push({ pos, face: Math.atan2(pos.y - op.y, pos.x - op.x), holder: null });
      }
    }
    let pool: Character[] | null = null;
    for (const p of op.posts) {
      const h = p.holder;
      if (h && h.alive && h.brain instanceof CpBrain && h.brain.rally === p.pos) continue;
      p.holder = null;
      pool ??= this.pool(op.x, op.y, P.seek);
      // Код 7: свободных нет — снять постовых города (резерв, не больше CODE7.reserve на весь город).
      if (!pool.length && op.urgent) pool = this.reserve(op.x, op.y, P.seek);
      let best = -1;
      let bd = Infinity;
      for (let k = 0; k < pool.length; k++) {
        const d = Math.hypot(pool[k].x - p.pos.x, pool[k].y - p.pos.y);
        if (d < bd) {
          bd = d;
          best = k;
        }
      }
      if (best < 0) continue;
      const c = pool.splice(best, 1)[0];
      (c.brain as CpBrain).assignCordonPost(p.pos, p.face + Math.PI);
      p.holder = c;
      this.stats.posts++;
    }
    // Первый пост занят — перекрытие объявлено.
    const held = op.posts.flatMap((p) => (p.holder ? [p.holder] : []));
    if (!op.cordonAired && held.length) {
      op.cordonAired = true;
      this.stats.cordons++;
      this.ctx.radio?.searchNews(this.rng.pick(SEARCH.radio.cordon), op, op.subject, null, held, null);
    }
  }

  // ───────────────────────────── тик ─────────────────────────────

  update(dt: number): void {
    if (!this.enabled) return;
    if ((this.tickLeft -= dt) > 0) return;
    this.tickLeft = SEARCH.tick;
    const ctx = this.ctx;
    const now = this.now;
    // Прохожие запоминают беглецов, которых видят (опрос — по их памяти).
    for (const c of ctx.entities.list) if (c.alive && c.law.phase === 'fleeing') this.witness(c);
    for (const op of [...this.ops]) {
      const s = op.subject;
      const k = ctx.map.levelAt(s.x, s.y);
      if (ctx.war.code === 'red') this.close(op, 'gone');
      else if (!s.alive) this.close(op, 'gone');
      else if (s.law.phase === 'cuffed' || s.law.phase === 'entering' || s.law.phase === 'jailed') this.close(op, 'caught');
      else if (k !== 'city' || (op.kind === 'case' && op.caseRef?.closed) || (op.kind === 'fugitive' && !s.law.wanted && !s.hostile && s.law.phase === 'none')) this.close(op, 'gone');
      else if (now - op.opened > SEARCH.maxTime) this.close(op, 'timeout');
      if (op.closed) continue;
      this.witness(s);
      // Опросы: ответ через wait с.
      for (let i = op.asks.length - 1; i >= 0; i--) {
        const a = op.asks[i];
        if (now - a.at < SEARCH.ask.wait) continue;
        op.asks.splice(i, 1);
        this.answer(op, a);
      }
      this.clearSeen(op);
      if (op.kind === 'fugitive') this.spot(op);
      this.recruit(op);
      if (op.cordon) this.cordon(op);
    }
  }

  /** Жители рядом, видящие человека, запоминают его (Memory). */
  private witness(s: Character): void {
    const ctx = this.ctx;
    const mem = ctx.memory;
    if (!mem) return;
    for (const o of ctx.entities.near(s.x, s.y, SEARCH.witness, near)) {
      if (o === s || !o.alive || o.isPlayer || FACTIONS[o.faction].authority || !(o.brain instanceof CitizenBrain)) continue;
      if (ctx.law.canSee(o, s)) mem.see(o, s, this.now);
    }
  }

  /** Что видят поисковики и посты — осмотрено. */
  private clearSeen(op: SearchOp): void {
    const C = SEARCH.cell;
    const V = SEARCH.view;
    const r = Math.ceil(V / C);
    const map = this.ctx.map;
    const now = this.now;
    const eyes: Character[] = [...op.units];
    for (const p of op.posts) if (p.holder) eyes.push(p.holder);
    for (const u of eyes) {
      if (!u.alive) continue;
      const ux = Math.floor((u.x - op.gx) / C);
      const uy = Math.floor((u.y - op.gy) / C);
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const x = ux + dx;
          const y = uy + dy;
          if (x < 0 || y < 0 || x >= op.gw || y >= op.gh) continue;
          const i = y * op.gw + x;
          if (op.anchor[i] < 0) continue;
          const cx = this.cx(op, i);
          const cy = this.cy(op, i);
          if (Math.hypot(cx - u.x, cy - u.y) > V) continue;
          if (lineOfSight(map, u.x, u.y, cx, cy)) op.cleared[i] = now;
        }
      }
    }
  }

  /** Поисковик или пост видит беглеца и узнаёт по ориентировке — «Стоять!». */
  private spot(op: SearchOp): void {
    const ctx = this.ctx;
    const s = op.subject;
    if (s.law.phase !== 'none' || s.downed || s.disguised) return;
    const eyes: Character[] = [...op.units];
    for (const p of op.posts) if (p.holder) eyes.push(p.holder);
    const look = ctx.suspects?.lookOf(s);
    const changed = !!op.look && !!look && (op.look.torso !== look.torso || op.look.head !== look.head);
    for (const u of eyes) {
      const b = u.brain;
      if (!u.alive || !(b instanceof CpBrain) || b.target) continue;
      const d = Math.hypot(s.x - u.x, s.y - u.y);
      if (d > SEARCH.spot.range || !ctx.law.canSee(u, s)) continue;
      // Переоделся — издалека не узнают вовсе (HQ.lose.changed — как и все патрули).
      if (d > SEARCH.spot.face && ((s.isPlayer && ctx.law.faceMul(s) < 1) || !this.rng.chance(SEARCH.spot.chance * (changed ? SEARCH.spot.changed : 1)))) continue;
      this.stats.spotted++;
      u.say(this.rng.pick(SEARCH.lines.spotted), this.now, 1.5);
      b.engage(s, 'wanted');
      return;
    }
  }

  /** Конец поиска: эфир, поисковики и посты — к прежней службе. */
  close(op: SearchOp, result: 'caught' | 'timeout' | 'gone'): void {
    if (op.closed) return;
    op.closed = true;
    this.stats[result]++;
    const ctx = this.ctx;
    const crew = [...op.units, ...op.posts.flatMap((p) => (p.holder ? [p.holder] : []))];
    if (result !== 'gone') ctx.radio?.searchNews(this.rng.pick(result === 'caught' ? SEARCH.radio.caught : SEARCH.radio.timeout), op, op.subject, null, crew, null);
    for (const u of op.units) {
      const b = u.brain;
      if (b instanceof CpBrain && b.searchOp === op) b.releaseSearch();
    }
    for (const p of op.posts) {
      const b = p.holder?.brain;
      if (b instanceof CpBrain && b.rally === p.pos) b.releaseCordonPost();
      p.holder = null;
    }
    op.units.clear();
    const i = this.ops.indexOf(op);
    if (i >= 0) this.ops.splice(i, 1);
  }

  /** Поисковик ушёл (бой, задержание, ранен): освободить его цель. */
  leave(u: Character, op: SearchOp): void {
    op.units.delete(u);
    op.goal.delete(u);
    op.lookUntil.delete(u);
    op.asks = op.asks.filter((a) => a.unit !== u);
  }

  /** Докуда мог уйти от последней точки (px) — для карты. */
  reach(op: SearchOp): number {
    return Math.min(SEARCH.radius, SEARCH.r0 + SEARCH.speed * Math.max(0, this.now - op.t0));
  }

  /** Вероятная клетка поиска (для карты и тестов): центр и вес. */
  hottest(op: SearchOp): { x: number; y: number; w: number } | null {
    let best = -1;
    let bw = 0;
    for (let i = 0; i < op.dist.length; i++) {
      const w = this.weight(op, i);
      if (w > bw) {
        bw = w;
        best = i;
      }
    }
    return best < 0 ? null : { x: this.cx(op, best), y: this.cy(op, best), w: bw };
  }
}

/** Сторона света по углу (как в рации). */
function dirWord(a: number): string {
  const k = ((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8;
  return RADIO.dirs[k];
}
