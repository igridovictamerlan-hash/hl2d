/** Описание системы — docs/beats.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { Vec2 } from '../core/math';
import type { IncidentKind } from '../config/radio';
import { BEATS } from '../config/beats';
import { COMMAND } from '../config/command';
import { RADIO } from '../config/radio';
import { LAW } from '../config/law';
import { CpBrain } from '../ai/brains/CpBrain';
import { T } from '../world/tiles';
import { wantedLevel } from './LawSystem';
import { fmt } from './Radio';
import { displayName } from '../entities/cover';

/** Точка обхода: якорь, место, вид зоны, вес, участок, когда здесь был ВС. */
interface BeatPoint {
  a: number;
  x: number;
  y: number;
  kind: string;
  w: number;
  beat: number;
  visited: number;
}

/** Участок: центр и чей. */
interface Beat {
  x: number;
  y: number;
  unit: Character | null;
}

/**
 * Патрули по участкам. Раньше патруль шёл в случайную точку в 15–55 якорях (чаще к узкому месту) — не знал, где был,
 * где неспокойно и что за люди вокруг. Теперь:
 * - **участки**: точки обхода (перекрёстки, лавки, площади, дворы — открытые места жилых и торговых зон) делятся на
 *   участки по числу патрулей (k-средних), у каждого ведущего группы и одиночного патрульного — свой;
 * - **маршрут**: следующая точка — где давно не были (метка «был тут» — любой ВС рядом), где недавно было
 *   происшествие (рация), ночью — дворы и жилые кварталы, днём — лавки и площади; дальняя — дешевле;
 * - **свои и чужие**: ночью житель не с этого участка (или без жилья) проверяется чаще;
 * - **развод**: построение на плацу Управы (Security) — офицер зачитывает ориентировки, отстоявшие строй какое-то время
 *   узнают разыскиваемых в лицо дальше.
 */
export class Beats {
  enabled = BEATS.enabled;
  readonly rng: Rng;
  readonly stats = { points: 0, beats: 0, assigned: 0, routes: 0, hot: 0, strangers: 0, briefings: 0, briefed: 0, spotted: 0, transfers: 0 };
  points: BeatPoint[] = [];
  beats: Beat[] = [];
  private readonly beatOf = new Map<Character, number>();
  /** Свой участок патруля (штаб перебрасывает на время — systems/Command) и чужие участки под присмотром. */
  private readonly homeOf = new Map<Character, number>();
  private readonly covers = new Map<Character, readonly number[]>();
  readonly hotspots: { x: number; y: number; t: number; w: number }[] = [];
  private readonly briefedAt = new Map<Character, number>();
  private checkLeft = 0;
  private visitLeft = 0;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0xbea75);
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  /** Сам ходит в обход: ведущий патрульной группы или одиночный патрульный (не пост, не служба, не КПП). */
  static walker(c: Character): boolean {
    const b = c.brain;
    if (!c.alive || c.isPlayer || c.faction !== 'cp' || !(b instanceof CpBrain) || c.cadet) return false;
    if (b.guardPost || b.medicStation || b.front >= 0) return false;
    if (b.duty === 'squad') return b.lead;
    return !b.duty;
  }

  // ───────────────────────────── точки и участки ─────────────────────────────

  /** Точки обхода по сетке (один раз). */
  private buildPoints(): void {
    const { nav, map } = this.ctx;
    const S = BEATS.step;
    const kinds = new Set(BEATS.kinds);
    const pts: BeatPoint[] = [];
    for (let ay = 1; ay < nav.h - 1; ay += S) {
      for (let ax = 1; ax < nav.w - 1; ax += S) {
        // Ближайший проходимый якорь в клетке сетки на открытом месте.
        let best = -1;
        for (let dy = 0; dy < S && best < 0; dy += 2) {
          for (let dx = 0; dx < S && best < 0; dx += 2) {
            const x = ax + dx;
            const y = ay + dy;
            if (!nav.isWalkable(x, y)) continue;
            const t = map.tileAt(x + 1, y + 1);
            if (t === T.INTERIOR || t === T.DOOR) continue;
            best = y * nav.w + x;
          }
        }
        if (best < 0) continue;
        const wx = nav.worldX(best);
        const wy = nav.worldY(best);
        if (map.levelAt(wx, wy) !== 'city') continue;
        const zone = map.zones[nav.zone[best]];
        if (!zone || !kinds.has(zone.kind)) continue;
        // Перекрёсток: открытых якорей вокруг.
        const R = BEATS.cross.radius;
        let open = 0;
        for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) if (nav.isWalkable(nav.ax(best) + dx, nav.ay(best) + dy)) open++;
        const cross = 1 + (BEATS.cross.max - 1) * Math.min(1, open / ((2 * R + 1) ** 2));
        const w = cross * (zone.kind === 'shop' ? BEATS.shop : zone.kind === 'plaza' ? BEATS.plaza : 1);
        pts.push({ a: best, x: wx, y: wy, kind: zone.kind, w, beat: -1, visited: -this.rng.range(0, BEATS.stale) });
      }
    }
    this.points = pts;
    this.stats.points = pts.length;
  }

  /** Участки — один раз: k-средних по точкам, k — патрулей на старте (не меньше BEATS.min). */
  private build(k0: number): void {
    const pts = this.points;
    const k = Math.min(Math.max(k0, BEATS.min), pts.length);
    this.beats = [];
    this.beatOf.clear();
    if (!k) return;
    // Начальные центры: первый — случайный, дальше — самый дальний от уже выбранных.
    const cs: { x: number; y: number }[] = [pts[this.rng.int(0, pts.length - 1)]];
    while (cs.length < k) {
      let best = pts[0];
      let bd = -1;
      for (const p of pts) {
        const d = Math.min(...cs.map((c) => Math.hypot(c.x - p.x, c.y - p.y)));
        if (d > bd) {
          bd = d;
          best = p;
        }
      }
      cs.push({ x: best.x, y: best.y });
    }
    for (let it = 0; it < 8; it++) {
      const sx = new Array(k).fill(0);
      const sy = new Array(k).fill(0);
      const n = new Array(k).fill(0);
      for (const p of pts) {
        let bi = 0;
        let bd = Infinity;
        for (let i = 0; i < k; i++) {
          const d = (cs[i].x - p.x) ** 2 + (cs[i].y - p.y) ** 2;
          if (d < bd) {
            bd = d;
            bi = i;
          }
        }
        p.beat = bi;
        sx[bi] += p.x;
        sy[bi] += p.y;
        n[bi]++;
      }
      for (let i = 0; i < k; i++) if (n[i]) cs[i] = { x: sx[i] / n[i], y: sy[i] / n[i] };
    }
    this.beats = cs.map((c) => ({ x: c.x, y: c.y, unit: null }));
    this.stats.beats = k;
  }

  /**
   * Патрули на участки: свой участок держит; выбывших снимаем; новые — на участок без патруля, ближайший к ним (все
   * заняты — на тот, где меньше патрулей). Участок без патруля стоит пустым, пока кто-то не появится.
   */
  private assign(walkers: Character[]): void {
    const live = new Set(walkers);
    for (const [u, i] of [...this.beatOf]) {
      if (live.has(u)) continue;
      this.beatOf.delete(u);
      this.homeOf.delete(u);
      this.covers.delete(u);
      if (this.beats[i]?.unit === u) this.beats[i].unit = null;
    }
    const count = this.beats.map(() => 0);
    for (const i of this.beatOf.values()) count[i]++;
    const fresh = walkers.filter((u) => !this.beatOf.has(u));
    for (const u of fresh) {
      let bi = -1;
      let bs = Infinity;
      for (let i = 0; i < this.beats.length; i++) {
        const s = count[i] * 1e6 + Math.hypot(u.x - this.beats[i].x, u.y - this.beats[i].y);
        if (s < bs) {
          bs = s;
          bi = i;
        }
      }
      if (bi < 0) continue;
      this.beatOf.set(u, bi);
      this.homeOf.set(u, bi);
      count[bi]++;
      if (!this.beats[bi].unit) this.beats[bi].unit = u;
      this.stats.assigned++;
    }
  }

  /** Участок юнита (−1 — нет). */
  beatOfUnit(c: Character): number {
    return this.beatOf.get(c) ?? -1;
  }

  /** Свой участок патруля (куда вернётся после усиления; −1 — нет). */
  homeBeat(c: Character): number {
    return this.homeOf.get(c) ?? this.beatOf.get(c) ?? -1;
  }

  /** Штаб (systems/Command): перебросить патруль на участок bi (усиление) или вернуть на свой. */
  transfer(c: Character, bi: number): void {
    if (bi < 0 || bi >= this.beats.length || !this.beatOf.has(c)) return;
    const old = this.beatOf.get(c)!;
    if (this.beats[old]?.unit === c) this.beats[old].unit = null;
    this.beatOf.set(c, bi);
    if (!this.beats[bi].unit) this.beats[bi].unit = c;
    this.stats.transfers++;
  }

  /** Штаб: за какими чужими участками патруль присматривает (их точки — в его маршруте, вес × COMMAND.cover.weight). */
  setCover(c: Character, list: readonly number[]): void {
    if (list.length) this.covers.set(c, list);
    else this.covers.delete(c);
  }

  coverOf(c: Character): readonly number[] {
    return this.covers.get(c) ?? [];
  }

  /** Сколько патрулей сейчас на участке. */
  unitsOn(bi: number): Character[] {
    const out: Character[] = [];
    for (const [u, i] of this.beatOf) if (i === bi && u.alive) out.push(u);
    return out;
  }

  /** Участок, к которому относится место (ближайший центр). */
  beatAt(x: number, y: number): number {
    let bi = -1;
    let bd = Infinity;
    for (let i = 0; i < this.beats.length; i++) {
      const d = (this.beats[i].x - x) ** 2 + (this.beats[i].y - y) ** 2;
      if (d < bd) {
        bd = d;
        bi = i;
      }
    }
    return bi;
  }

  // ───────────────────────────── маршрут ─────────────────────────────

  /** Горячая точка (Radio.report): происшествие — вес точек рядом растёт. */
  incident(kind: IncidentKind, x: number, y: number): void {
    if (!this.enabled) return;
    const w = RADIO.kinds[kind]?.prio ?? 1;
    if (w <= 0) return;
    this.hotspots.push({ x, y, t: this.now, w });
    this.stats.hot++;
    while (this.hotspots.length > 200 || (this.hotspots.length && this.now - this.hotspots[0].t > BEATS.hot.life)) this.hotspots.shift();
  }

  /** Беспокойное место важностью w (заявление о краже): патруль заходит туда чаще. */
  hot(x: number, y: number, w: number): void {
    if (!this.enabled) return;
    this.hotspots.push({ x, y, t: this.now, w });
    this.stats.hot++;
  }

  /** Насколько точка «горячая» сейчас: 1 + затухающие важности происшествий рядом. */
  heat(p: { x: number; y: number }): number {
    const H = BEATS.hot;
    let s = 0;
    for (const h of this.hotspots) {
      if (Math.abs(h.x - p.x) > H.radius || Math.abs(h.y - p.y) > H.radius || Math.hypot(h.x - p.x, h.y - p.y) > H.radius) continue;
      s += h.w * Math.max(0, 1 - (this.now - h.t) / H.life);
    }
    return 1 + Math.min(H.max, s * H.mul);
  }

  /** Вес точки сейчас для этого юнита (null — без поправки на путь). */
  score(p: BeatPoint, u: Vec2 | null): number {
    const stale = Math.min(1, Math.max(0.02, (this.now - p.visited) / BEATS.stale));
    const night = this.ctx.routine?.night ?? false;
    const tod = night ? (p.kind === 'residential' || p.kind === 'industrial' ? BEATS.night : 1) : p.kind === 'shop' || p.kind === 'plaza' || p.kind === 'avenue' ? BEATS.day : 1;
    return (stale * p.w * this.heat(p) * tod) / (1 + (u ? Math.hypot(p.x - u.x, p.y - u.y) / BEATS.travel : 0));
  }

  /** Следующая точка обхода для патруля (якорь) или −1 — нет участка (обход по-старому). */
  next(u: Character): number {
    if (!this.enabled) return -1;
    const bi = this.beatOf.get(u);
    if (bi === undefined) return -1;
    // Присмотр за участком без патруля (штаб, systems/Command): его точки — тоже в маршруте, но реже своих.
    const cover = this.covers.get(u) ?? [];
    const mine = this.points.filter((p) => (p.beat === bi || cover.includes(p.beat)) && Math.hypot(p.x - u.x, p.y - u.y) > BEATS.visit);
    if (!mine.length) return -1;
    const top = mine.map((p) => ({ p, s: this.score(p, u) * (p.beat === bi ? 1 : COMMAND.cover.weight) })).sort((a, b) => b.s - a.s).slice(0, BEATS.top);
    const sum = top.reduce((n, t) => n + t.s, 0);
    let r = this.rng.range(0, sum);
    let pick = top[0].p;
    for (const t of top) {
      r -= t.s;
      if (r <= 0) {
        pick = t.p;
        break;
      }
    }
    this.stats.routes++;
    return pick.a;
  }

  // ───────────────────────────── свои и чужие, развод ─────────────────────────────

  /** Плановая проверка: ночью чужак на участке (живёт на другом участке или без жилья) — чаще. */
  checkMul(cp: Character, o: Character): number {
    if (!this.enabled || !(this.ctx.routine?.night ?? false)) return 1;
    const bi = this.beatOf.get(cp);
    if (bi === undefined || this.beatAt(o.x, o.y) !== bi) return 1;
    const home = this.ctx.housing?.of(o);
    if (!home) return BEATS.homeless;
    if (this.beatAt(home.at.x, home.at.y) === bi) return 1;
    return BEATS.stranger;
  }

  /** Отметить чужака (для замера) — CpBrain зовёт, когда множитель сработал. */
  noteStranger(): void {
    this.stats.strangers++;
  }

  /**
   * Развод (Security: построение окончено): офицер зачитывает ориентировки — до brief.list разыскиваемых на воле; кто
   * отстоял строй, brief.ttl с узнаёт их в лицо дальше.
   */
  brief(members: readonly Character[], officer: Character | null): void {
    if (!this.enabled) return;
    const now = this.now;
    const wanted = this.ctx.entities.list
      .filter((c) => c.alive && c.law.wanted && c.law.phase === 'none' && !c.disguised)
      .sort((a, b) => wantedLevel(b) - wantedLevel(a))
      .slice(0, BEATS.brief.list);
    this.stats.briefings++;
    for (const m of members) {
      if (!m.alive) continue;
      this.briefedAt.set(m, now);
      this.stats.briefed++;
    }
    if (officer?.alive) {
      const names = wanted.map((c) => displayName(c)).join(', ');
      officer.say(names ? fmt(this.rng.pick(BEATS.lines.brief), { names }) : this.rng.pick(BEATS.lines.none), now, 4);
    }
  }

  /** Слушал ориентировки недавно и узнаёт разыскиваемого (дальше обычного) — остановить. */
  recognizes(cp: Character, o: Character): boolean {
    if (!this.enabled || !o.law.wanted || o.law.phase !== 'none' || o.disguised || !o.alive) return false;
    const t = this.briefedAt.get(cp);
    if (t === undefined || this.now - t > BEATS.brief.ttl) return false;
    const base = LAW.wanted.face[wantedLevel(o) - 1] * this.ctx.law.faceMul(o);
    const d = Math.hypot(o.x - cp.x, o.y - cp.y);
    if (d <= base || d > base * BEATS.brief.face) return false;
    if (!this.rng.chance(BEATS.brief.chance)) return false;
    this.stats.spotted++;
    cp.say(this.rng.pick(BEATS.lines.spotted), this.now, 2);
    return true;
  }

  /** Слушал ли ориентировки (для тестов и подсказок). */
  briefed(cp: Character): boolean {
    const t = this.briefedAt.get(cp);
    return t !== undefined && this.now - t <= BEATS.brief.ttl;
  }

  // ───────────────────────────── тик ─────────────────────────────

  update(dt: number): void {
    if (!this.enabled) return;
    if (!this.points.length) this.buildPoints();
    if ((this.checkLeft -= dt) <= 0) {
      this.checkLeft = BEATS.every;
      const walkers = this.ctx.entities.list.filter((c) => Beats.walker(c));
      if (!this.beats.length && walkers.length) this.build(walkers.length);
      this.assign(walkers);
    }
    if ((this.visitLeft -= dt) > 0) return;
    this.visitLeft = 1;
    const now = this.now;
    const R2 = BEATS.visit * BEATS.visit;
    for (const c of this.ctx.entities.list) {
      if (!c.alive || c.faction !== 'cp' || c.isPlayer) continue;
      for (const p of this.points) {
        if (Math.abs(p.x - c.x) > BEATS.visit || Math.abs(p.y - c.y) > BEATS.visit) continue;
        if ((p.x - c.x) ** 2 + (p.y - c.y) ** 2 <= R2) p.visited = now;
      }
    }
  }
}
