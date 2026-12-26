/** Описание системы — docs/war.md «Вакханалия красного кода». */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import { CpBrain } from '../ai/brains/CpBrain';
import { WAR } from '../config/war';
import { FIRETEAMS } from '../config/fireteams';
import { REARLINE } from '../config/rearline';
import { lineOfSight } from '../world/visibility';
import { T } from '../world/tiles';

/** Уличное звено ВС при красном коде: держит углы впереди прорвавшихся на их пути к Управе, не удержало — отходит. */
export interface StreetTeam {
  members: Character[];
  /** По какой точке выбраны места: известное место прорвавшихся или выход из прорыва; null — места не выбраны. */
  aim: Vec2 | null;
  /** Когда выбирали места (WarSystem-время). */
  at: number;
  /** Годных бойцов при выборе мест: потеряли долю lossShare — отход. */
  strength: number;
  /** Места бойцов звена (rally). */
  spots: Vec2[];
  /** Второй рубеж: впереди ударные звенья (systems/Vanguard). */
  rear: boolean;
}

const NO_GO: ReadonlySet<string> = new Set(['checkpoint', 'outlands', 'wasteland', 'rebel_camp', 'nexus', 'cells', 'prison']);

/**
 * Оборона улиц при красном коде (вакханалия, WAR.streets): мобилизованные ВС сверх гарнизона Управы — звеньями на
 * углах на пути прорвавшихся. Места — CpBrain.rally (состояние guard): бой из укрытия у своего места берёт на себя
 * ai/Tactics, после боя — снова на место; новое место — отход на следующий рубеж или вперёд, наперерез.
 */
export class StreetDefense {
  readonly teams: StreetTeam[] = [];
  private readonly teamOf = new Map<Character, StreetTeam>();
  private time = 0;
  private timer = 0;
  readonly stats = { enlisted: 0, plans: 0, fallbacks: 0 };

  constructor(
    private readonly ctx: AiContext,
    /** Ворота Управы — куда рвутся прорвавшиеся. */
    private readonly gate: () => Vec2 | null,
    /** Известные места прорвавшихся («Надзор»). */
    private readonly threats: () => Vec2[],
    /** Выходы из прорванных КПП в город — откуда пойдут, пока никого не видели. */
    private readonly entries: () => Vec2[],
  ) {}

  /** В уличном звене ли сотрудник. */
  has(c: Character): boolean {
    return this.teamOf.has(c);
  }

  /** В звено: в неполное (с ближним первым бойцом), иначе — новое. */
  enlist(c: Character): void {
    if (this.teamOf.has(c)) return;
    const S = WAR.streets;
    let team: StreetTeam | null = null;
    let bestD = Infinity;
    for (const t of this.teams) {
      if (t.members.length >= S.teamSize) continue;
      const l = t.members[0];
      const d = l ? Math.hypot(l.x - c.x, l.y - c.y) : 0;
      if (d < bestD) {
        bestD = d;
        team = t;
      }
    }
    if (!team) {
      team = { members: [], aim: null, at: -1e9, strength: 0, spots: [], rear: false };
      this.teams.push(team);
    }
    team.members.push(c);
    team.aim = null;
    this.teamOf.set(c, team);
    this.stats.enlisted++;
  }

  /** Отбой: все — к своей службе. */
  release(): void {
    for (const t of this.teams) {
      this.ctx.fireteams.halt(t);
      for (const c of t.members) {
        const b = c.brain;
        if (!(b instanceof CpBrain) || !b.rally) continue;
        b.rally = null;
        if (c.alive && b.fsm.current === 'guard') b.fsm.change(b.idleState);
      }
    }
    this.teams.length = 0;
    this.teamOf.clear();
  }

  update(dt: number): void {
    this.time += dt;
    this.timer -= dt;
    if (this.timer > 0 || !this.teams.length) return;
    const S = WAR.streets;
    this.timer = S.every;
    // Выбывшие (убит, задержан, сменил службу) — из звена; пустые звенья — долой.
    for (let i = this.teams.length - 1; i >= 0; i--) {
      const t = this.teams[i];
      t.members = t.members.filter((c) => {
        const ok = c.alive && c.brain instanceof CpBrain && c.law.phase === 'none';
        if (!ok) this.teamOf.delete(c);
        return ok;
      });
      if (!t.members.length) {
        this.ctx.fireteams.halt(t);
        this.teams.splice(i, 1);
      }
    }
    const gate = this.gate();
    if (!gate) return;
    const known = this.threats();
    const targets = known.length ? known : this.entries();
    if (!targets.length) return;
    const load = new Map<Vec2, number>();
    for (const t of this.teams) {
      const fit = t.members.filter((c) => c.fit);
      if (!fit.length) continue;
      let cx = 0;
      let cy = 0;
      for (const c of fit) {
        cx += c.x;
        cy += c.y;
      }
      cx /= fit.length;
      cy /= fit.length;
      // Цель звена — ближняя, но занятая другими звеньями дороже: не все на одну.
      let aim: Vec2 | null = null;
      let best = Infinity;
      for (const p of targets) {
        const d = Math.hypot(p.x - cx, p.y - cy) + (load.get(p) ?? 0) * S.loadCost;
        if (d < best) {
          best = d;
          aim = p;
        }
      }
      if (!aim) continue;
      load.set(aim, (load.get(aim) ?? 0) + 1);
      const sx = t.spots.length ? t.spots.reduce((a, s) => a + s.x, 0) / t.spots.length : cx;
      const sy = t.spots.length ? t.spots.reduce((a, s) => a + s.y, 0) / t.spots.length : cy;
      // Прошли мимо: к воротам ближе, чем места звена; или звено поредело — отход на следующий рубеж.
      const passed = t.spots.length > 0 && Math.hypot(aim.x - gate.x, aim.y - gate.y) < Math.hypot(sx - gate.x, sy - gate.y) - S.passMargin;
      const lost = t.strength > 0 && fit.length <= t.strength * S.lossShare;
      const moved = !t.aim || Math.hypot(aim.x - t.aim.x, aim.y - t.aim.y) > S.moved;
      // Ударные звенья вышли на улицы или их не стало — рубеж другой (второй или прежний).
      const shift = t.rear !== (this.ctx.rearLine.enabled || this.ctx.vanguard.leads);
      if (!passed && !lost && !moved && !shift) continue;
      if (!passed && !lost && this.time - t.at < S.replan) continue;
      this.plan(t, fit, aim, gate, passed || lost);
    }
  }

  /** Места звена: впереди точки aim на пути к воротам gate, за углами, с видом на путь врага. */
  private plan(t: StreetTeam, fit: Character[], aim: Vec2, gate: Vec2, fallback: boolean): void {
    const S = WAR.streets;
    const { map, nav, rng } = this.ctx;
    const ts = map.tileSize;
    const dx = gate.x - aim.x;
    const dy = gate.y - aim.y;
    const L = Math.hypot(dx, dy) || 1;
    // Впереди — ударные звенья (systems/Vanguard): патрульные — вторым рубежом, подальше и вне вида врага.
    const rear = (t.rear = this.ctx.rearLine.enabled || this.ctx.vanguard.leads);
    const B = FIRETEAMS.rear;
    const span = rear ? B.ahead : S.ahead;
    const far = this.ctx.rearLine.enabled ? REARLINE.street.ahead : span;
    const ahead = Math.min(rng.range(far[0], far[1]) * (fallback ? S.fallbackMul : 1), L * (rear ? B.maxShare : S.maxShare));
    const px = aim.x + (dx / L) * ahead;
    const py = aim.y + (dy / L) * ahead;
    // Середина пути врага до точки перехвата: её видно — увидят идущих.
    const mx = (aim.x + px) / 2;
    const my = (aim.y + py) / 2;
    // Места других звеньев заняты.
    const taken: Vec2[] = [];
    for (const o of this.teams) if (o !== t) taken.push(...o.spots);
    const R = rear ? B.search : S.search;
    const ax0 = Math.max(0, Math.floor((px - R) / ts) - 1);
    const ax1 = Math.min(nav.w - 1, Math.ceil((px + R) / ts));
    const ay0 = Math.max(0, Math.floor((py - R) / ts) - 1);
    const ay1 = Math.min(nav.h - 1, Math.ceil((py + R) / ts));
    const cand: { p: Vec2; score: number }[] = [];
    for (let ay = ay0; ay <= ay1; ay++) {
      for (let ax = ax0; ax <= ax1; ax++) {
        if (!nav.isWalkable(ax, ay)) continue;
        const x = (ax + 1) * ts;
        const y = (ay + 1) * ts;
        const d = Math.hypot(x - px, y - py);
        if (d > R || map.levelAt(x, y) !== 'city') continue;
        const zk = map.zoneAtWorld(x, y)?.kind;
        if (zk && NO_GO.has(zk)) continue;
        // Не позади врага: место ближе к воротам, чем он.
        if (Math.hypot(x - gate.x, y - gate.y) > L) continue;
        const tx = Math.floor(x / ts);
        const ty = Math.floor(y / ts);
        let walls = 0;
        for (let oy = -2; oy <= 1; oy++) for (let ox = -2; ox <= 1; ox++) if (map.isSolid(tx + ox, ty + oy)) walls++;
        if (walls < S.minWalls) continue;
        const seeAim = lineOfSight(map, x, y, aim.x, aim.y);
        if (!seeAim && !lineOfSight(map, x, y, mx, my)) continue;
        // Бой — на улице: в помещении (за дверью) место хуже.
        const indoor = map.tileAt(tx, ty) === T.INTERIOR;
        cand.push({ p: { x, y }, score: walls * 12 + (seeAim ? (rear ? -30 : 40) : 0) - d * 0.5 - (indoor ? 60 : 0) + rng.range(0, 10) });
      }
    }
    cand.sort((u, v) => v.score - u.score);
    const spots: Vec2[] = [];
    // Углов на всех не хватило — теснее (звенья: двое в одно место не встают).
    for (const gap of this.ctx.fireteams.enabled ? [S.spacing, S.spacing * 0.65] : [S.spacing]) {
      for (const c of cand) {
        if (spots.length >= fit.length) break;
        if (spots.some((s) => Math.hypot(s.x - c.p.x, s.y - c.p.y) < gap)) continue;
        if (taken.some((s) => Math.hypot(s.x - c.p.x, s.y - c.p.y) < gap)) continue;
        spots.push(c.p);
      }
    }
    // Углов не нашлось — хоть к точке перехвата (Tactics найдёт укрытие на месте).
    if (!spots.length) {
      const a = nav.nearestWalkable(px, py, 6);
      if (a < 0) return;
      spots.push({ x: nav.worldX(a), y: nav.worldY(a) });
    }
    // Бойцам — ближние к ним места (жадно).
    const free = [...spots];
    for (const c of fit) {
      let k = 0;
      for (let i = 1; i < free.length; i++) if (Math.hypot(free[i].x - c.x, free[i].y - c.y) < Math.hypot(free[k].x - c.x, free[k].y - c.y)) k = i;
      const s = free.length > 1 ? free.splice(k, 1)[0] : free[0];
      const b = c.brain as CpBrain;
      b.rally = s;
      b.rallyFacing = Math.atan2(aim.y - s.y, aim.x - s.x);
      const cur = b.fsm.current;
      if (cur !== 'fight' && cur !== 'retreat' && cur !== 'heal' && cur !== 'escort') b.fsm.change('guard');
    }
    // Далеко — колонной до рубежа, там каждый на своё место.
    const teams = this.ctx.fireteams;
    if (teams.enabled) {
      const c0 = fit.reduce((a, c) => Math.min(a, Math.hypot(c.x - px, c.y - py)), Infinity);
      if (c0 > 220) teams.march(t, fit, spots[0], { short: 70 });
      else teams.halt(t);
    }
    const lead = fit[0];
    const L2 = fallback ? S.lines.fallback : S.lines.take;
    if (lead && (fallback || !t.spots.length)) lead.say(rng.pick(L2), this.ctx.law.now, 2.2);
    t.spots = spots;
    t.aim = { x: aim.x, y: aim.y };
    t.at = this.time;
    t.strength = fit.length;
    this.stats.plans++;
    if (fallback) this.stats.fallbacks++;
  }
}
