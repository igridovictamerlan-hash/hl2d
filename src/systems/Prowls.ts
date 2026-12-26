/** Описание системы — docs/uprising.md. */
import type { AiContext } from '../ai/AiContext';
import type { Mover } from '../ai/Mover';
import type { Gunner } from '../ai/Gunner';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { Vec2 } from '../core/math';
import { PROWL } from '../config/uprising';
import { GANGS } from '../config/gangs';
import { CHARACTER } from '../config/entities';
import { LAW } from '../config/law';
import { cpUnit } from '../config/factions';
import { cornerSpots } from '../ai/cornerSpots';
import { coverAuthority } from '../entities/cover';
import { followColumn } from '../ai/Tactics';
import type { FollowState } from '../ai/following';
import { randomAnchorAround } from '../ai/destinations';
import { faceTowards } from '../ai/facing';

/** Где группа: сбор, крадётся, засела, бой, отход. */
export type ProwlPhase = 'gather' | 'stalk' | 'ambush' | 'fight' | 'away';

/** Чья группа и что делает по-своему. */
export interface ProwlBand {
  /** Сбор (общага, люк) и сколько его ждать, с. */
  home: Vec2;
  gather: number;
  /** К концу сбора не пришедших не ждут — выходят без них (сбор далеко, через люк). */
  strict: boolean;
  /** Ещё в деле: мозг тот же и дело то же. */
  on: (c: Character) => boolean;
  /** Собрались — стволы в руки. */
  arm: () => void;
  /** Открыли огонь (тревога, розыск). */
  fired: (by: Character) => void;
  lines: { prey: readonly string[]; away: readonly string[] };
}

/** Состояние группы на вылазке. */
export interface Prowl extends ProwlBand {
  team: Character[];
  phase: ProwlPhase;
  since: number;
  prey: Character | null;
  goal: Vec2 | null;
  spots: Map<Character, Vec2>;
  /** Сколько вышло; когда последний раз кто-то вёл бой; когда выбирать добычу; отдых до. */
  size: number;
  hotAt: number;
  pickAt: number;
  restUntil: number;
}

/** Где группе не место: туда не пройти или там ВС слишком много. */
const CLOSED: ReadonlySet<string> = new Set(['nexus', 'cells', 'checkpoint', 'outlands', 'wasteland', 'rebel_camp', 'arsenal', 'prison', 'academy', 'ges', 'entry']);

/**
 * Вооружённые группы в тылу ВС при красном коде (PROWL) — общий ход для банд (GangProwl) и партизан (RearWar): идут переулками,
 * выбирают ВС, рядом с которым мало своих (или который занят боем с сопротивлением), садятся за углами, бьют, обирают тела,
 * уходят дворами — и за следующим. Решает за группу ведущий (первый живой).
 */
export class Prowls {
  enabled = true;
  readonly stats = { attacks: 0, aways: 0 };
  private readonly rng: Rng;
  /** Переулок: 1 — стены по обе стороны (строится при создании мира, один раз). */
  private narrow: Uint8Array | null = null;
  private costFn: ((a: number) => number) | null = null;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x960a1);
  }

  /** Карта переулков — при создании мира, а не посреди боя. */
  init(): void {
    const { nav, map } = this.ctx;
    const n = (this.narrow = new Uint8Array(nav.w * nav.h));
    const R = PROWL.alley.narrow;
    const wall = (tx: number, ty: number, dx: number, dy: number): boolean => {
      for (let k = 1; k <= R; k++) if (map.isSolid(tx + dx * k, ty + dy * k)) return true;
      return false;
    };
    for (let ay = 0; ay < nav.h; ay++) {
      for (let ax = 0; ax < nav.w; ax++) {
        if (!nav.isWalkable(ax, ay)) continue;
        if ((wall(ax, ay, -1, 0) && wall(ax + 1, ay, 1, 0)) || (wall(ax, ay, 0, -1) && wall(ax, ay + 1, 0, 1))) n[ay * nav.w + ax] = 1;
      }
    }
  }

  /** Новая группа: сбор. */
  form(team: Character[], band: ProwlBand): Prowl {
    return { ...band, team, phase: 'gather', since: this.ctx.combat.now, prey: null, goal: null, spots: new Map(), size: team.length, hotAt: -1e9, pickAt: 0, restUntil: 0 };
  }

  /** Бойцы группы на ногах; первый — ведущий. */
  crew(p: Prowl): Character[] {
    return p.team.filter((c) => c.alive && c.fit && c.law.phase === 'none' && p.on(c));
  }

  /** Огня не открывать: сидят и крадутся тихо; ранили, враг вплотную — отвечают. Цель близко, а свои на местах — сигнал. */
  holds(p: Prowl, self: Character, gunner: Gunner): boolean {
    if (p.phase === 'gather') return true;
    if (p.phase === 'fight') return false;
    const now = this.ctx.combat.now;
    if (now - self.lastHurt < 2.5) {
      if (p.phase !== 'away') this.signal(p, self);
      return false;
    }
    const t = gunner.target;
    if (!t || now - gunner.lastSeenAt.t > 0.5) return true;
    const d = Math.hypot(t.x - self.x, t.y - self.y);
    if (p.phase === 'away') return d > PROWL.close;
    if (d < PROWL.close) {
      this.signal(p, self);
      return false;
    }
    if (p.phase !== 'ambush' || d > PROWL.engage) return true;
    const crew = this.crew(p);
    const ready = crew.filter((c) => this.placed(p, c)).length;
    if (ready < Math.min(PROWL.ready, crew.length)) return true;
    this.signal(p, self);
    return false;
  }

  private placed(p: Prowl, c: Character): boolean {
    const s = p.spots.get(c);
    return !!s && Math.hypot(s.x - c.x, s.y - c.y) < PROWL.ambush.place;
  }

  private set(p: Prowl, phase: ProwlPhase): void {
    p.phase = phase;
    p.since = this.ctx.combat.now;
  }

  /** Огонь: вся группа. */
  private signal(p: Prowl, by: Character): void {
    const { ctx } = this;
    this.set(p, 'fight');
    p.hotAt = ctx.combat.now;
    this.stats.attacks++;
    for (const c of p.team) {
      if (!c.alive || !p.on(c)) continue;
      ctx.combat.reveal(c, 'напали на патруль ВС');
      c.hostile = true;
      ctx.law.declare(c, 'attackCp');
    }
    p.fired(by);
  }

  /** Подходящая добыча для группы из n бойцов у точки (x, y). */
  private pickPrey(x: number, y: number, n: number): Character | null {
    const Q = PROWL.prey;
    const { ctx } = this;
    const now = ctx.combat.now;
    ctx.gangs.lootCost();
    let best: Character | null = null;
    let bestS = Infinity;
    for (const o of ctx.entities.list) {
      if (o.faction !== 'cp' || !o.alive || !o.fit || o.isPlayer || o.cadet) continue;
      const d = Math.hypot(o.x - x, o.y - y);
      if (d > Q.seek || d - Q.engaged - Q.patrol > bestS) continue;
      if (ctx.map.levelAt(o.x, o.y) !== 'city' || CLOSED.has(ctx.map.zoneAtWorld(o.x, o.y)?.kind ?? '')) continue;
      const busy = o.engagedUntil > now;
      const round = ctx.gangs.vsNear(o.x, o.y);
      if (round > n * Q.company * (busy ? Q.busy : 1)) continue;
      const s = d + round * Q.alone - (busy ? Q.engaged : 0) - (cpUnit(o.rank).group === 'pcu' ? Q.patrol : 0);
      if (s < bestS) {
        bestS = s;
        best = o;
      }
    }
    return best;
  }

  /** Точка в переулке в кольце range px от p, где ВС меньше всего. */
  alleySpot(p: Vec2, range: readonly [number, number], from: Vec2 | null = null): Vec2 | null {
    const { ctx } = this;
    const { nav } = ctx;
    let best: Vec2 | null = null;
    let bestS = Infinity;
    ctx.gangs.lootCost();
    for (let k = 0; k < PROWL.alley.tries; k++) {
      const a = this.rng.range(0, Math.PI * 2);
      const r = this.rng.range(range[0], range[1]);
      const i = nav.nearestWalkable(p.x + Math.cos(a) * r, p.y + Math.sin(a) * r, 3);
      if (i < 0) continue;
      const q = { x: nav.worldX(i), y: nav.worldY(i) };
      if (!ctx.war.outdoors(q) || ctx.map.levelAt(q.x, q.y) !== 'city' || CLOSED.has(ctx.map.zoneAtWorld(q.x, q.y)?.kind ?? '')) continue;
      const s = ctx.gangs.vsNear(q.x, q.y) * 3 + (this.narrow?.[i] ? 0 : 4) - (from ? Math.hypot(q.x - from.x, q.y - from.y) / 200 : 0) + this.rng.range(0, 1);
      if (s < bestS) {
        bestS = s;
        best = q;
      }
    }
    return best;
  }

  /** Цена пути: в обход ВС и переулками, а не по проспекту. */
  cost(): (a: number) => number {
    const loot = this.ctx.gangs.lootCost();
    this.costFn ??= (a) => loot(a) + (this.narrow![a] ? 0 : PROWL.alley.open);
    return this.costFn;
  }

  /** Путь подпольщика по городу — в обход ВС; в форме ВС — обычный (undefined). */
  shy(c: Character): ((a: number) => number) | undefined {
    return this.enabled && !coverAuthority(c) && this.ctx.map.levelAt(c.x, c.y) === 'city' ? this.cost() : undefined;
  }

  /** Сколько боеспособных ВС рядом с точкой (снимок GangSystem). */
  around(x: number, y: number): number {
    this.ctx.gangs.lootCost();
    return this.ctx.gangs.vsNear(x, y);
  }

  /** Где сейчас война: место, где ВС дерутся (идут туда — помочь повстанцам с тыла); тихо — Управа. */
  private front(home: Vec2): Vec2 {
    const { ctx } = this;
    const now = ctx.combat.now;
    let n = 0;
    let x = 0;
    let y = 0;
    for (const o of ctx.entities.list) {
      if (o.faction !== 'cp' || !o.fit || o.engagedUntil < now || CLOSED.has(ctx.map.zoneAtWorld(o.x, o.y)?.kind ?? '')) continue;
      n++;
      x += o.x;
      y += o.y;
    }
    if (n > 0) return { x: x / n, y: y / n };
    const gate = ctx.map.poisOf('nexus_gate')[0];
    return gate ? { x: gate.x * ctx.map.tileSize, y: gate.y * ctx.map.tileSize } : home;
  }

  /** Ход бойца вне перестрелки; false — вылазка кончена. */
  step(self: Character, p: Prowl, mover: Mover | null, column: FollowState, dt: number): boolean {
    const { ctx } = this;
    const now = ctx.combat.now;
    const crew = this.crew(p);
    if (crew.length < PROWL.min) return false;
    const lead = crew[0];
    if (lead === self && !this.command(self, p, crew, now)) return false;
    // Ещё идёт к сбору сам (через люк) — только решения ведущего.
    if (!mover) return true;
    const idle = mover.status === 'idle' || mover.status === 'failed' || mover.status === 'arrived';
    mover.extraCost = this.cost();
    if (p.phase === 'gather') {
      mover.extraCost = undefined;
      mover.speed = CHARACTER.runSpeed * 0.8;
      if (Math.hypot(p.home.x - self.x, p.home.y - self.y) < PROWL.gather.near * 0.5) mover.stop();
      else if (idle) this.near(self, mover, p.home, 2);
      return true;
    }
    if (p.phase === 'ambush') {
      const s = p.spots.get(self);
      if (!s) return true;
      if (this.placed(p, self)) {
        mover.stop();
        if (p.prey) faceTowards(self, p.prey.x, p.prey.y, dt);
      } else {
        mover.speed = CHARACTER.runSpeed * 0.75;
        if (idle || mover.goal < 0 || Math.hypot(ctx.nav.worldX(mover.goal) - s.x, ctx.nav.worldY(mover.goal) - s.y) > 40) this.to(self, mover, s);
      }
      return true;
    }
    if (p.phase === 'fight') {
      // Своей цели не видно — ближе к добыче, пока она на ногах.
      mover.speed = CHARACTER.runSpeed * 0.8;
      const q = p.prey;
      if (q && q.alive && q.fit && Math.hypot(q.x - self.x, q.y - self.y) > 90) {
        if (idle || (column.repath -= dt) <= 0) {
          column.repath = 1.5;
          this.to(self, mover, q);
        }
      } else mover.stop();
      return true;
    }
    if (self !== lead) {
      if (!followColumn(self, ctx, mover, lead, crew.indexOf(self), dt, column, p.phase === 'away' ? CHARACTER.runSpeed : LAW.runSpeed * GANGS.pairs.walkMax)) mover.stop();
      return true;
    }
    if (!p.goal) {
      mover.stop();
      return true;
    }
    // Ведущий не отрывается от своих.
    const far = Math.max(...crew.map((c) => Math.hypot(c.x - self.x, c.y - self.y)));
    mover.speed = (p.phase === 'away' ? CHARACTER.runSpeed * PROWL.run : LAW.runSpeed * GANGS.pairs.walkMax) * (far > 170 ? 0.45 : 1);
    if (Math.hypot(p.goal.x - self.x, p.goal.y - self.y) < 40) mover.stop();
    else if (idle || Math.hypot(ctx.nav.worldX(mover.goal) - p.goal.x, ctx.nav.worldY(mover.goal) - p.goal.y) > 60) this.to(self, mover, p.goal);
    return true;
  }

  private to(self: Character, mover: Mover, p: Vec2): void {
    const a = this.ctx.nav.nearestWalkable(p.x, p.y, 4);
    if (a >= 0) mover.goTo(self, this.ctx, a);
  }

  private near(self: Character, mover: Mover, p: Vec2, r: number): void {
    const a = randomAnchorAround(p, this.ctx, 0, r, new Set());
    if (a >= 0) mover.goTo(self, this.ctx, a);
  }

  /** Решения ведущего. false — всё, домой. */
  private command(lead: Character, p: Prowl, crew: Character[], now: number): boolean {
    const { ctx } = this;
    switch (p.phase) {
      case 'gather': {
        const hq = p.home;
        const far = (c: Character) => Math.hypot(c.x - hq.x, c.y - hq.y) > PROWL.gather.near;
        if (now - p.since < p.gather && crew.some(far)) return true;
        if (p.strict) {
          p.team = crew.filter((c) => !far(c));
          p.size = p.team.length;
          if (p.size < PROWL.min) return false;
        }
        p.arm();
        this.set(p, 'stalk');
        p.goal = null;
        p.pickAt = 0;
        return true;
      }
      case 'stalk': {
        if (now < p.restUntil) return true;
        const at = p.goal && Math.hypot(p.goal.x - lead.x, p.goal.y - lead.y) < 50;
        if (now < p.pickAt && !at) return true;
        p.pickAt = now + PROWL.prey.pick;
        p.prey = this.pickPrey(lead.x, lead.y, crew.length);
        const q = p.prey;
        if (!q) {
          if (!p.goal || at) p.goal = this.alleySpot(this.front(p.home), PROWL.alley.roam) ?? this.alleySpot(lead, PROWL.alley.roam);
          return true;
        }
        if (Math.hypot(q.x - lead.x, q.y - lead.y) > PROWL.ambush.start) p.goal = { x: q.x, y: q.y };
        else this.ambush(lead, p, crew, q);
        return true;
      }
      case 'ambush': {
        const q = p.prey;
        const spot = p.spots.get(lead);
        const gone = !q || !q.alive || !q.fit || (spot && Math.hypot(q.x - spot.x, q.y - spot.y) > PROWL.ambush.lost);
        if (!gone && now - p.since < PROWL.ambush.wait) return true;
        this.set(p, 'stalk');
        p.goal = null;
        p.pickAt = 0;
        return true;
      }
      case 'fight': {
        if (crew.some((c) => c.engagedUntil > now)) p.hotAt = now;
        const lost = crew.length <= p.size * PROWL.retreat;
        ctx.gangs.lootCost();
        const crowd = now - p.since > 4 && ctx.gangs.vsNear(lead.x, lead.y) > crew.length * PROWL.outnumber;
        if (!lost && !crowd && now - p.since < PROWL.fight && now - p.hotAt < PROWL.quiet) return true;
        if (!lost && !crowd && crew.some((c) => ctx.scavenge?.tripOf(c))) return true;
        this.set(p, 'away');
        this.stats.aways++;
        p.goal = this.alleySpot(lead, PROWL.away, p.prey) ?? { x: p.home.x, y: p.home.y };
        p.prey = null;
        p.size = crew.length;
        lead.say(this.rng.pick(p.lines.away), ctx.law.now, 2);
        return true;
      }
      case 'away': {
        if (p.goal && Math.hypot(p.goal.x - lead.x, p.goal.y - lead.y) > 50 && now - p.since < PROWL.awayTime) return true;
        this.set(p, 'stalk');
        p.goal = null;
        p.pickAt = 0;
        p.restUntil = now + this.rng.range(PROWL.rest[0], PROWL.rest[1]);
        return true;
      }
    }
  }

  /** По местам: углы и подворотни вокруг места, куда идёт добыча. */
  private ambush(lead: Character, p: Prowl, crew: Character[], q: Character): void {
    const A = PROWL.ambush;
    const at = { x: q.x + q.vx * A.lead, y: q.y + q.vy * A.lead };
    // Ищут со своей стороны: середина — на полпути к добыче, но не дальше кольца.
    const d = Math.hypot(at.x - lead.x, at.y - lead.y) || 1;
    const k = Math.min(1, (A.ring[0] + A.ring[1]) / 2 / d);
    const mid = { x: at.x + (lead.x - at.x) * k, y: at.y + (lead.y - at.y) * k };
    const spots = cornerSpots(this.ctx, mid, at, crew.length, {
      search: A.search, spacing: A.spacing, minWalls: 3,
      ok: (x, y) => {
        const r = Math.hypot(x - at.x, y - at.y);
        return r > A.ring[0] && r < A.ring[1];
      },
    });
    if (spots.length < Math.min(2, crew.length)) {
      p.goal = { x: q.x, y: q.y };
      return;
    }
    p.spots.clear();
    for (const c of crew) {
      let best = 0;
      for (let i = 1; i < spots.length; i++) if (Math.hypot(spots[i].x - c.x, spots[i].y - c.y) < Math.hypot(spots[best].x - c.x, spots[best].y - c.y)) best = i;
      const s = spots.length ? spots.splice(best, 1)[0] : { x: lead.x, y: lead.y };
      p.spots.set(c, s);
    }
    this.set(p, 'ambush');
    p.goal = null;
    lead.say(this.rng.pick(p.lines.prey), this.ctx.law.now, 2);
  }
}
