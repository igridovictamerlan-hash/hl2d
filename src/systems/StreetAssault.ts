/** Описание системы — docs/war.md «Уличный штурм». */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import type { PathOptions } from '../ai/AStar';
import type { PathRequest } from '../ai/PathService';
import { WAR } from '../config/war';
import { lineOfSight } from '../world/visibility';
import { T } from '../world/tiles';
import { zoneIds } from '../ai/destinations';
import { cornerSpots } from '../ai/cornerSpots';
import { FIRETEAMS } from '../config/fireteams';
import { GRENADE } from '../config/combat';

/** Место бойца уличного штурма: где стоять, куда смотреть, идёт ли он сейчас перекатом. */
export interface AssaultSlot {
  spot: Vec2;
  face: Vec2;
  bounding: boolean;
}

/** Звено штурма: своя ось наступления и свой эшелон. */
export interface AssaultTeam {
  members: Character[];
  lane: number;
  echelon: 0 | 1;
  /** Рубеж оси, на который звено идёт или который держит (-1 — ещё не назначен). */
  line: number;
  /** Когда звено получило рубеж (время системы). */
  since: number;
}

/** Ось наступления: рубежи и чей эшелон идёт перекатом. */
export interface AssaultLane {
  lines: Vec2[];
  moving: 0 | 1;
  /** Когда идущий эшелон встал на места (-1 — ещё идёт). */
  setAt: number;
  holdFor: number;
  /** Ждёт, пока поднимут своего (WAR.assault.aidWait). */
  waited: boolean;
  done: boolean;
}

/** Место у рубежа: угол (score) или просто проходимое место рядом (spare), d — до рубежа. */
interface Spot {
  p: Vec2;
  d: number;
  score: number;
}

/** Места у рубежа: углы по убыванию ценности и запасные по близости к рубежу. */
interface LineSpots {
  corners: Spot[];
  spare: Spot[];
}

/** Поиск осей: по кусочку за тик (PathService), не разом — на прорыве город не замирает. */
interface Search {
  req: PathRequest;
  from: Vec2;
  goal: number;
  opts: PathOptions;
  paths: Vec2[][];
  near: Set<number>;
}

/** Где мест не берут: КПП, пустошь, лагерь, сама Управа, тюрьма. Ось через них не идёт (кроме Управы — к её воротам). */
const NO_GO: ReadonlySet<string> = new Set(['checkpoint', 'outlands', 'wasteland', 'rebel_camp', 'nexus', 'cells', 'prison']);

/**
 * Уличный штурм (WAR.assault): прорвавшиеся идут к Управе звеньями от угла к углу. Путь режется на рубежи, звенья оси —
 * два эшелона: штурмовые берут углы следующего рубежа, прикрытие держит прежний и подтягивается на оставленный. Все
 * дошли до последнего рубежа — штурм Управы как прежде (RebelBrain, режим storm без места).
 */
export class StreetAssault {
  readonly lanes: AssaultLane[] = [];
  readonly teams: AssaultTeam[] = [];
  private readonly teamOf = new Map<Character, AssaultTeam>();
  private readonly slots = new Map<Character, AssaultSlot>();
  private readonly spotCache = new Map<number, LineSpots>();
  private search: Search | null = null;
  private time = 0;
  private timer = 0;
  private startedAt = -1;
  /** Пути не нашлось — штурм как прежде, до следующей волны. */
  private failed = false;
  /** Дошли до последнего рубежа (или вышло время): дальше — штурм Управы. */
  done = false;
  private created = 0;
  readonly stats = { plans: 0, bounds: 0, quiet: 0, waits: 0, finals: 0, weak: 0, hot: 0, dug: 0, smokes: 0 };
  private openStreets: ReadonlySet<number> | null = null;
  /** id зон, куда ось не идёт (NO_GO без Управы). */
  private offLimits: ReadonlySet<number> | null = null;

  constructor(
    private readonly ctx: AiContext,
    /** Ворота Управы. */
    private readonly gate: () => Vec2 | null,
    /** Штурмующие в городе; null — штурм приостановлен (выручают своих из тюрьмы). */
    private readonly stormers: () => Character[] | null,
  ) {}

  /** Место бойца в уличном штурме; null — идёт на Управу сам (штурма по рубежам нет, оси ищутся или он кончился). */
  slotOf(c: Character): AssaultSlot | null {
    if (this.done || this.failed) return null;
    return this.slots.get(c) ?? null;
  }

  /** Звено бойца (для тестов и отладки). */
  team(c: Character): AssaultTeam | null {
    return this.teamOf.get(c) ?? null;
  }

  private reset(): void {
    for (const t of this.teams) this.ctx.fireteams.halt(t);
    this.search?.req.cancel();
    this.search = null;
    this.lanes.length = 0;
    this.teams.length = 0;
    this.teamOf.clear();
    this.slots.clear();
    this.spotCache.clear();
    this.done = false;
    this.failed = false;
    this.startedAt = -1;
    this.created = 0;
  }

  update(dt: number): void {
    this.time += dt;
    this.timer -= dt;
    if (this.timer > 0) return;
    const A = WAR.assault;
    this.timer = A.every;
    const list = this.stormers();
    if (list && !list.length) {
      if (this.teams.length || this.done || this.failed || this.search) this.reset();
      return;
    }
    // Выручают своих из тюрьмы — рубежи заново, когда вернутся.
    if (!list) {
      this.search?.req.cancel();
      this.search = null;
      this.lanes.length = 0;
      this.slots.clear();
      this.spotCache.clear();
      for (const t of this.teams) {
        t.line = -1;
        this.ctx.fireteams.halt(t);
      }
      return;
    }
    const now = new Set(list);
    for (let i = this.teams.length - 1; i >= 0; i--) {
      const t = this.teams[i];
      t.members = t.members.filter((c) => {
        if (now.has(c)) return true;
        this.teamOf.delete(c);
        this.slots.delete(c);
        return false;
      });
      if (!t.members.length) {
        this.ctx.fireteams.halt(t);
        this.teams.splice(i, 1);
      }
    }
    if (this.done || this.failed) return;
    for (const c of list) if (!this.teamOf.has(c)) this.enlist(c);
    if (!this.lanes.length && !this.plan(list)) return;
    if (this.startedAt < 0) this.startedAt = this.time;
    // Новые звенья и вернувшиеся из тюрьмы — на рубеж своей оси за штурмовыми (не больше assignPerTick за раз).
    let assigned = 0;
    for (const t of this.teams) {
      if (t.line >= 0) continue;
      if (assigned++ >= A.assignPerTick) break;
      const lane = this.lanes[t.lane];
      let lead = 0;
      for (const o of this.teams) if (o.lane === t.lane && o.line > lead) lead = o.line;
      this.assign(t, Math.max(0, Math.min(lead - 1, lane.lines.length - 1)));
    }
    // Контакт на марше: дальше под огнём не бегут — по ближним углам.
    if (this.ctx.fireteams.enabled) for (const t of this.teams) if (this.ctx.fireteams.active(t) && this.contact([t])) this.dig(t);
    for (let li = 0; li < this.lanes.length; li++) this.step(li);
    // Все оси со звеньями дошли (ось без звеньев не ждут).
    const through = this.lanes.every((l, i) => l.done || !this.teams.some((t) => t.lane === i && t.line >= 0));
    if (through || this.time - this.startedAt > A.maxTime) this.finish();
  }

  /** В звено: в неполное рядом, иначе — новое (ось и эшелон — по порядку звеньев). */
  private enlist(c: Character): void {
    const A = WAR.assault;
    let team = this.teams.find((t) => t.members.length < A.teamSize && t.members[0] && Math.hypot(t.members[0].x - c.x, t.members[0].y - c.y) < A.step * 2);
    if (!team) {
      const k = this.created++;
      const lanes = Math.max(1, this.lanes.length || A.lanes);
      team = { members: [], lane: k % lanes, echelon: (Math.floor(k / lanes) % 2) as 0 | 1, line: -1, since: this.time };
      this.teams.push(team);
    }
    team.members.push(c);
    this.teamOf.set(c, team);
    // Звено уже на рубеже — новичку место там же.
    if (team.line >= 0 && this.lanes[team.lane]) this.assign(team, team.line);
  }

  /**
   * Оси наступления от середины штурмующих к воротам Управы: первая — путь A*, следующие — соседними улицами. Поиск —
   * через очередь путей (по кусочку за тик). true — оси готовы; false — ещё ищутся или пути нет (штурм как прежде).
   */
  private plan(list: Character[]): boolean {
    const A = WAR.assault;
    const { ctx } = this;
    const gate = this.gate();
    if (!gate) return false;
    let s = this.search;
    if (!s) {
      let cx = 0;
      let cy = 0;
      let n = 0;
      for (const c of list) {
        if (!c.fit) continue;
        cx += c.x;
        cy += c.y;
        n++;
      }
      if (!n) return false;
      cx /= n;
      cy /= n;
      // Уже у ворот — рубежей нет.
      if (Math.hypot(gate.x - cx, gate.y - cy) <= A.final + A.step) {
        this.finish();
        return false;
      }
      const goal = ctx.nav.nearestWalkable(gate.x, gate.y, 4);
      if (goal < 0) {
        this.failed = true;
        return false;
      }
      this.openStreets ??= zoneIds(ctx, ['avenue', 'plaza']);
      this.offLimits ??= new Set(ctx.map.zones.filter((z) => z.kind !== 'nexus' && NO_GO.has(z.kind)).map((z) => z.id));
      // Ось — не через КПП и тюрьму и не через запертые дома (замки и вахта — как у бойцов).
      const shut = this.blocker(list[0]);
      const zone = ctx.nav.zone;
      const off = this.offLimits;
      const opts: PathOptions = { avoidZones: this.openStreets, avoidCost: A.openCost, blocked: (a) => off.has(zone[a]) || !!shut?.(a), weight: A.pathWeight };
      s = this.search = { req: ctx.paths.request(cx, cy, goal, opts), from: { x: cx, y: cy }, goal, opts, paths: [], near: new Set() };
      return false;
    }
    if (s.req.status === 'pending') return false;
    let more = false;
    if (s.req.status === 'done' && s.req.points.length >= 2) {
      const path = s.req.points;
      // Та же улица или крюк через полгорода — не ось.
      const fits = !s.paths.length || (length(path) <= length(s.paths[0]) * A.laneLong && this.apart(path, s.near) >= A.laneApart);
      if (fits) {
        s.paths.push(path);
        more = s.paths.length < A.lanes;
      }
    }
    if (more) {
      // Следующая ось — в обход прежних: якоря у них дороже.
      this.mark(s.paths[s.paths.length - 1], s.near);
      const near = s.near;
      s.req = ctx.paths.request(s.from.x, s.from.y, s.goal, { ...s.opts, extraCost: (a) => (near.has(a) ? A.laneCost : 0) });
      return false;
    }
    this.search = null;
    if (!s.paths.length) {
      this.failed = true;
      return false;
    }
    for (const p of s.paths) {
      // Рубежи у самого выхода из КПП (ещё в его зоне) — не рубежи.
      const lines = cut(p, gate).filter((q, i, all) => i === all.length - 1 || !this.offZone(q));
      this.lanes.push({ lines, moving: 0, setAt: -1, holdFor: 0, waited: false, done: false });
    }
    // Звенья — по осям: ось звена — его номер по кругу (осей могло выйти меньше); рубежи — в update.
    for (const t of this.teams) {
      t.lane %= this.lanes.length;
      t.line = -1;
    }
    this.spotCache.clear();
    this.stats.plans++;
    return true;
  }

  /** Точка в зоне, где мест не берут. */
  private offZone(p: Vec2): boolean {
    const zk = this.ctx.map.zoneAtWorld(p.x, p.y)?.kind;
    return !!zk && NO_GO.has(zk);
  }

  /** Куда боец не пройдёт (замки, вахта) — как у его пути (Mover). */
  private blocker(c: Character | undefined): ((a: number) => boolean) | undefined {
    if (!c) return undefined;
    const access = this.ctx.access?.blockerFor(c);
    const locks = this.ctx.locks?.blockerFor(c);
    return access || locks ? (a: number) => !!access?.(a) || !!locks?.(a) : undefined;
  }

  /**
   * Якоря, куда дойти от рубежа, не выходя из круга R (обход в ширину по шагам навигации; замки и вахта — по бойцу
   * звена): место за стеной, до которого — крюк через квартал или запертый дом, не годится.
   */
  private reachable(p: Vec2, R: number, who: Character | undefined): number[] {
    const { nav } = this.ctx;
    const start = nav.nearestWalkable(p.x, p.y, 4);
    if (start < 0) return [];
    const shut = this.blocker(who);
    const off = nav.stepOff;
    const R2 = R * R;
    const seen = new Set<number>([start]);
    const out = [start];
    for (let h = 0; h < out.length; h++) {
      const v = out[h];
      const mask = nav.steps[v];
      for (let k = 0; k < 8; k++) {
        if (((mask >> k) & 1) === 0) continue;
        const u = v + off[k];
        if (seen.has(u)) continue;
        seen.add(u);
        if (shut?.(u)) continue;
        const dx = nav.worldX(u) - p.x;
        const dy = nav.worldY(u) - p.y;
        if (dx * dx + dy * dy > R2) continue;
        out.push(u);
      }
    }
    return out;
  }

  /** Якоря у пути (ближе laneGap): следующая ось их обходит. */
  private mark(path: readonly Vec2[], out: Set<number>): void {
    const { nav } = this.ctx;
    const ts = this.ctx.map.tileSize;
    const r = Math.ceil(WAR.assault.laneGap / ts);
    for (const p of samples(path, ts)) {
      const ax = Math.round(p.x / ts) - 1;
      const ay = Math.round(p.y / ts) - 1;
      for (let oy = -r; oy <= r; oy++) {
        for (let ox = -r; ox <= r; ox++) {
          if (ox * ox + oy * oy > r * r || !nav.isWalkable(ax + ox, ay + oy)) continue;
          out.add((ay + oy) * nav.w + ax + ox);
        }
      }
    }
  }

  /** Доля пути вдали от прежних осей. */
  private apart(path: readonly Vec2[], near: ReadonlySet<number>): number {
    const { nav } = this.ctx;
    const ts = this.ctx.map.tileSize;
    let all = 0;
    let away = 0;
    for (const p of samples(path, ts)) {
      all++;
      if (!near.has((Math.round(p.y / ts) - 1) * nav.w + Math.round(p.x / ts) - 1)) away++;
    }
    return all ? away / all : 0;
  }

  /**
   * Ход оси — перекаты без обгона (в переулке встречные эшелоны застревали друг в друге): идущий эшелон встал, держащие
   * отстояли — прикрытие подтягивается на рубеж за штурмовыми (если отстало больше чем на один), иначе штурмовые берут
   * следующий рубеж (на тихой улице — через один). Штурмовые на последнем, прикрытие за ними — ось прошла.
   */
  private step(li: number): void {
    const A = WAR.assault;
    const lane = this.lanes[li];
    if (lane.done) return;
    // Звеньев на оси пока нет (подойдут) — ждёт.
    const teams = this.teams.filter((t) => t.lane === li && t.line >= 0);
    if (!teams.length) return;
    if (!teams.every((t) => t.echelon !== lane.moving || this.set(t))) return;
    const fight = this.contact(teams);
    if (lane.setAt < 0) {
      // В бою (кого-то из звеньев оси ранили, прижали, он целится) держат рубеж дольше; на тихой улице — дальше почти сразу.
      const h = fight ? A.hold : A.quietHold;
      lane.setAt = this.time;
      lane.holdFor = this.ctx.rng.range(h[0], h[1]);
    }
    const held = this.time - lane.setAt;
    if (held < lane.holdFor) return;
    // Осторожный бой: врагов у головы оси больше — ждут своих, а не лезут на следующий угол.
    if (fight && this.ctx.fireteams.enabled && held < lane.holdFor + FIRETEAMS.assault.wait && this.outgunned(teams)) {
      if (!lane.waited) this.stats.weak++;
      lane.waited = true;
      return;
    }
    // Свой лежит и есть кому поднять — ось не уходит, держит улицу, пока его вытаскивают (не дольше aidWait).
    if (held < lane.holdFor + A.aidWait && this.lying(teams)) {
      if (!lane.waited) this.stats.waits++;
      lane.waited = true;
      return;
    }
    const last = lane.lines.length - 1;
    const lineOf = (e: 0 | 1) => teams.reduce((m, t) => (t.echelon === e ? Math.max(m, t.line) : m), -1);
    const front: 0 | 1 = lineOf(1) > lineOf(0) ? 1 : 0;
    const rear = (1 - front) as 0 | 1;
    const f = lineOf(front);
    const r = lineOf(rear);
    // Улица пустая, и рядом никого не знают — оба эшелона идут колоннами сразу, не останавливаясь на каждом рубеже.
    const head = lane.lines[Math.max(0, f)];
    const flow = !fight && this.ctx.fireteams.enabled && this.ctx.odds.foesAt(1, head.x, head.y, FIRETEAMS.assault.flow.clear).n === 0;
    let next: 0 | 1;
    let target: number;
    if (r >= 0 && r < f - 1) {
      next = rear;
      target = f - 1;
    } else if (f < last) {
      next = front;
      target = Math.min(last, f + (fight ? 1 : flow ? FIRETEAMS.assault.flow.leap : A.quietLeap));
    } else {
      lane.done = true;
      return;
    }
    // Осторожный бой: на рубеже враги — сперва выбить их огнём и гранатами отсюда, а не бежать на них.
    if (fight && this.ctx.fireteams.enabled && next === front && held < lane.holdFor + FIRETEAMS.assault.wait && this.ctx.odds.foesAt(1, lane.lines[target].x, lane.lines[target].y, FIRETEAMS.assault.clear).n > 0) {
      if (!lane.waited) this.stats.hot++;
      lane.waited = true;
      return;
    }
    lane.waited = false;
    for (const t of teams) {
      if (t.echelon === next) this.assign(t, target, !fight);
      else if (flow && next === front && t.line < target - 1) this.assign(t, target - 1, true);
    }
    if (fight && this.ctx.fireteams.enabled) this.screen(teams.filter((t) => t.echelon === next), lane.lines[target]);
    lane.moving = next;
    lane.setAt = -1;
    this.stats.bounds++;
    if (!fight) this.stats.quiet++;
    for (const t of teams) {
      for (const c of t.members) {
        const s = this.slots.get(c);
        if (s) s.bounding = t.echelon === next;
      }
    }
    // Команды вслух — в бою (и изредка на тихой улице).
    const rng = this.ctx.rng;
    if (!fight && !rng.chance(A.quietTalk)) return;
    const now = this.ctx.law.now;
    teams.find((t) => t.echelon === next)?.members.find((c) => c.fit)?.say(rng.pick(A.lines.bound), now, 2);
    teams.find((t) => t.echelon !== next)?.members.find((c) => c.fit)?.say(rng.pick(A.lines.cover), now + 0.6, 2);
  }

  /** Ось в бою: кого-то из звеньев недавно ранили, он прижат огнём или целится во врага. */
  private contact(teams: readonly AssaultTeam[]): boolean {
    const A = WAR.assault;
    const now = this.ctx.combat.now;
    for (const t of teams) for (const c of t.members) if (c.alive && (now - c.lastHurt < A.contactFor || c.suppress >= A.contactSuppress || (c.fit && c.aiming))) return true;
    return false;
  }

  /** На оси лежит тяжелораненый, и годный свой — не дальше aidReach px (или его уже поднимают). */
  private lying(teams: readonly AssaultTeam[]): boolean {
    const { aidReach } = WAR.assault;
    for (const t of teams) {
      for (const c of t.members) {
        if (!c.alive || !c.downed) continue;
        if (c.draggedBy || this.ctx.combat.reviverOf(c)) return true;
        for (const o of teams) for (const m of o.members) if (m.fit && Math.hypot(m.x - c.x, m.y - c.y) < aidReach) return true;
      }
    }
    return false;
  }

  /** Звено встало: годные у своих мест (одного отставшего в звене из трёх и больше не ждут), или идут дольше boundMax. */
  private set(t: AssaultTeam): boolean {
    const A = WAR.assault;
    // Колонна у каждого угла смотрит — ей на рубеж дольше.
    if (this.time - t.since > (this.ctx.fireteams.active(t) ? FIRETEAMS.assault.boundMax : A.boundMax)) return true;
    let fit = 0;
    let away = 0;
    for (const c of t.members) {
      if (!c.fit) continue;
      fit++;
      const s = this.slots.get(c);
      if (s && Math.hypot(s.spot.x - c.x, s.spot.y - c.y) > A.reach) away++;
    }
    return away <= (fit >= 3 ? A.straggle : 0);
  }

  /** Все дошли (или вышло время) — штурм Управы. */
  private finish(): void {
    if (this.done) return;
    this.done = true;
    for (const t of this.teams) this.ctx.fireteams.halt(t);
    this.stats.finals++;
    const c = this.teams.flatMap((t) => t.members).find((m) => m.fit);
    c?.say(this.ctx.rng.pick(WAR.assault.lines.final), this.ctx.law.now, 2.2);
  }

  /**
   * Места у рубежа k оси li (кэш: обход и лучи — дорого, а рубеж занимают по очереди оба эшелона). Круг — наибольший
   * (search × wideMax); звено берёт из него в своём радиусе.
   */
  private spotsAt(li: number, k: number, who: Character | undefined): LineSpots {
    const key = li * 4096 + k;
    const hit = this.spotCache.get(key);
    if (hit) return hit;
    const A = WAR.assault;
    const { map, nav, rng } = this.ctx;
    const out: LineSpots = { corners: [], spare: [] };
    this.spotCache.set(key, out);
    const lane = this.lanes[li];
    const gate = this.gate();
    if (!lane || !gate) return out;
    const ts = map.tileSize;
    const p = lane.lines[k];
    const next = lane.lines[k + 1] ?? gate;
    const mx = (p.x + next.x) / 2;
    const my = (p.y + next.y) / 2;
    const limit = Math.hypot(p.x - gate.x, p.y - gate.y) - A.ahead;
    for (const a of this.reachable(p, A.search * A.wideMax, who)) {
      const x = nav.worldX(a);
      const y = nav.worldY(a);
      if (map.levelAt(x, y) !== 'city') continue;
      const zk = map.zoneAtWorld(x, y)?.kind;
      if (zk && NO_GO.has(zk)) continue;
      // Не за рубежом: к воротам не ближе рубежа больше чем на ahead.
      if (Math.hypot(x - gate.x, y - gate.y) < limit) continue;
      const tx = Math.floor(x / ts);
      const ty = Math.floor(y / ts);
      // В дверях не стоят (и проход другим загородят).
      if (map.tileAt(tx, ty) === T.DOOR) continue;
      const d = Math.hypot(x - p.x, y - p.y);
      out.spare.push({ p: { x, y }, d, score: -d + rng.range(0, 30) });
      let walls = 0;
      for (let oy = -2; oy <= 1; oy++) for (let ox = -2; ox <= 1; ox++) if (map.isSolid(tx + ox, ty + oy)) walls++;
      if (walls < A.minWalls) continue;
      const seeNext = lineOfSight(map, x, y, next.x, next.y);
      const seeMid = seeNext || lineOfSight(map, x, y, mx, my);
      const indoor = map.tileAt(tx, ty) === T.INTERIOR;
      out.corners.push({ p: { x, y }, d, score: walls * 12 + (seeNext ? 40 : 0) + (seeMid ? 20 : 0) - d * 0.5 - (indoor ? 60 : 0) + rng.range(0, 10) });
    }
    out.corners.sort((u, v) => v.score - u.score);
    out.spare.sort((u, v) => v.score - u.score);
    return out;
  }

  /** Силы у головы оси меньше известных врагов рядом (FIRETEAMS.assault.weak). */
  private outgunned(teams: readonly AssaultTeam[]): boolean {
    let head: AssaultTeam | null = null;
    for (const t of teams) if (!head || t.line > head.line) head = t;
    const c = head?.members.find((m) => m.fit);
    return !!c && this.ctx.odds.ratioAt(1, c.x, c.y) < FIRETEAMS.assault.weak;
  }

  /** Контакт на марше: звено расходится по ближним углам лицом к врагу и держит их, пока ось не решит, что дальше. */
  private dig(t: AssaultTeam): void {
    const A = WAR.assault;
    const fit = t.members.filter((c) => c.fit);
    const lane = this.lanes[t.lane];
    this.ctx.fireteams.halt(t);
    if (!fit.length || !lane) return;
    const at = { x: fit.reduce((s, c) => s + c.x, 0) / fit.length, y: fit.reduce((s, c) => s + c.y, 0) / fit.length };
    const foe = this.ctx.odds.foesAt(1, at.x, at.y, 900).at ?? lane.lines[Math.min(t.line + 1, lane.lines.length - 1)];
    const taken: Vec2[] = [];
    for (const [c, s] of this.slots) if (this.teamOf.get(c) !== t) taken.push(s.spot);
    const free = cornerSpots(this.ctx, at, foe, fit.length, { search: A.search, spacing: A.spacing * 0.8, minWalls: A.minWalls, taken });
    const face = { x: foe.x, y: foe.y };
    for (const c of fit) {
      let j = 0;
      for (let i = 1; i < free.length; i++) if (Math.hypot(free[i].x - c.x, free[i].y - c.y) < Math.hypot(free[j].x - c.x, free[j].y - c.y)) j = i;
      this.slots.set(c, { spot: free.length ? free.splice(j, 1)[0] : { x: c.x, y: c.y }, face, bounding: false });
    }
    // Рубеж звена — ближний из пройденных: оттуда его и поведут дальше.
    let k = 0;
    for (let i = 1; i <= t.line; i++) if (Math.hypot(lane.lines[i].x - at.x, lane.lines[i].y - at.y) < Math.hypot(lane.lines[k].x - at.x, lane.lines[k].y - at.y)) k = i;
    t.line = k;
    t.since = this.time;
    this.stats.dug++;
  }

  /** Перекат под огнём — за дымом: завеса между рубежом и ближним известным врагом. */
  private screen(teams: readonly AssaultTeam[], line: Vec2): void {
    const F = FIRETEAMS.assault;
    const { combat, odds, rng } = this.ctx;
    const foe = odds.foesAt(1, line.x, line.y, 600).at;
    if (!foe || Math.hypot(foe.x - line.x, foe.y - line.y) < F.smokeMin || !rng.chance(F.smoke)) return;
    for (const t of teams) {
      for (const c of t.members) {
        if (!c.fit || !combat.canThrow(c, 'smoke_grenade')) continue;
        const x = line.x + (foe.x - line.x) * 0.4;
        const y = line.y + (foe.y - line.y) * 0.4;
        if (Math.hypot(x - c.x, y - c.y) > GRENADE.maxThrow || !combat.throwGrenade(c, x, y, 'smoke_grenade')) continue;
        this.stats.smokes++;
        return;
      }
    }
  }

  /** Звену — рубеж k своей оси: места за углами у рубежа, с видом на следующий. quiet — тихо: идут колонной (FIRETEAMS.assault). */
  private assign(t: AssaultTeam, k: number, quiet = true): void {
    const A = WAR.assault;
    const { nav } = this.ctx;
    const lane = this.lanes[t.lane];
    const gate = this.gate();
    if (!lane || !gate) return;
    const p = lane.lines[k];
    const next = lane.lines[k + 1] ?? gate;
    // Места других звеньев заняты; тесно у рубежа (одна ось на всех) — круг шире.
    const taken: Vec2[] = [];
    let busy = 0;
    for (const [c, s] of this.slots) {
      if (this.teamOf.get(c) === t) continue;
      taken.push(s.spot);
      if (Math.hypot(s.spot.x - p.x, s.spot.y - p.y) < A.search) busy++;
    }
    const need = t.members.length;
    const R = A.search * Math.min(A.wideMax, Math.max(1, Math.sqrt((busy + need) / A.wideAt)));
    const all = this.spotsAt(t.lane, k, t.members[0]);
    const spots: Vec2[] = [];
    const pick = (list: readonly Spot[], gap: number) => {
      for (const c of list) {
        if (spots.length >= need) break;
        if (c.d > R) continue;
        if (spots.some((s) => Math.hypot(s.x - c.p.x, s.y - c.p.y) < gap)) continue;
        if (taken.some((s) => Math.hypot(s.x - c.p.x, s.y - c.p.y) < gap)) continue;
        spots.push(c.p);
      }
    };
    pick(all.corners, A.spacing);
    // Углов не хватило — врассыпную у рубежа (Tactics найдёт укрытие на месте), потом хоть как.
    pick(all.spare, A.spacing * 0.75);
    pick(all.spare, 0);
    if (!spots.length) {
      const a = nav.nearestWalkable(p.x, p.y, 6);
      if (a >= 0) spots.push({ x: nav.worldX(a), y: nav.worldY(a) });
    }
    if (!spots.length) return;
    // Бойцам — ближние места (жадно).
    const free = [...spots];
    const face = { x: next.x, y: next.y };
    const lead = lane.moving === t.echelon;
    for (const c of t.members) {
      let j = 0;
      for (let i = 1; i < free.length; i++) if (Math.hypot(free[i].x - c.x, free[i].y - c.y) < Math.hypot(free[j].x - c.x, free[j].y - c.y)) j = i;
      const s = free.length > 1 ? free.splice(j, 1)[0] : free[0];
      this.slots.set(c, { spot: s, face, bounding: lead });
    }
    t.line = k;
    t.since = this.time;
    const teams = this.ctx.fireteams;
    if (!teams.enabled) return;
    const F = FIRETEAMS.assault;
    const fit = t.members.filter((c) => c.fit);
    if (quiet && fit.length > 1 && fit.every((c) => Math.hypot(c.x - p.x, c.y - p.y) > F.far)) {
      const zone = nav.zone;
      const off = this.offLimits;
      teams.march(t, fit, p, { short: F.short, opts: { avoidZones: this.openStreets ?? undefined, avoidCost: A.openCost, blocked: off ? (a) => off.has(zone[a]) : undefined } });
    } else teams.halt(t);
  }
}

/** Длина ломаной. */
function length(path: readonly Vec2[]): number {
  let L = 0;
  for (let i = 1; i < path.length; i++) L += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
  return L;
}

/** Точки ломаной через каждые step px. */
function samples(path: readonly Vec2[], step: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(1, Math.ceil(L / step));
    for (let k = 0; k < n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  const end = path[path.length - 1];
  if (end) out.push({ x: end.x, y: end.y });
  return out;
}

/** Рубежи пути: через WAR.assault.step px; последний — где до ворот не дальше final. */
function cut(path: readonly Vec2[], gate: Vec2): Vec2[] {
  const A = WAR.assault;
  const out: Vec2[] = [];
  let acc = 0;
  let next = A.step;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    while (seg > 0 && acc + seg >= next) {
      const t = (next - acc) / seg;
      const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      out.push(p);
      if (Math.hypot(p.x - gate.x, p.y - gate.y) <= A.final) return out;
      next += A.step;
    }
    acc += seg;
  }
  // Путь кончился раньше очередного шага — последний рубеж там, где он вошёл в круг final у ворот (не в самих воротах).
  const end = samples(path, 8).find((p) => Math.hypot(p.x - gate.x, p.y - gate.y) <= A.final) ?? path[path.length - 1];
  const prev = out[out.length - 1];
  if (prev && Math.hypot(end.x - prev.x, end.y - prev.y) < A.step * 0.3) out[out.length - 1] = { x: end.x, y: end.y };
  else out.push({ x: end.x, y: end.y });
  return out;
}
