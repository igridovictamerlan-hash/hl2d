/** Описание системы — docs/pursuit.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { Vec2 } from '../core/math';
import { PURSUIT } from '../config/pursuit';
import { LAW } from '../config/law';
import { CHARACTER } from '../config/entities';
import { Memory } from './Memory';
import { CpBrain } from '../ai/brains/CpBrain';
import { canSeeCircle, lineOfSight } from '../world/visibility';
import { takeOff } from './Gear';

const near: Character[] = [];

/**
 * Погоня по-настоящему. Кто из ВС видит или слышит беглеца — пишет в память (Memory) и в сведения сети;
 * свободные ВС, увидевшие беглеца, подхватывают погоню; рация ведёт перехватчиков по последнему докладу, а не по
 * настоящим координатам. Выносливость: бег утомляет и беглеца, и преследователя. Беглец, которого никто не видит,
 * переходит на шаг и уходит в укрытие; ушёл совсем — залегает дома и снимает головной убор.
 */
export class Pursuit {
  enabled = PURSUIT.enabled;
  readonly rng: Rng;
  readonly stats = { chases: 0, caught: 0, lost: 0, assists: 0, reacquired: 0, probes: 0, hid: 0, sighted: 0, lieLow: 0, hat: 0, winded: 0 };
  /** Выносливость: значение и когда записано (восстановление — лениво по времени). */
  private readonly stam = new Map<Character, { v: number; t: number }>();
  /** Беглец → когда его последний раз видел или слышал кто-то из ВС. */
  private readonly seenAt = new Map<Character, number>();
  /** Беглец → кто из ВС подхватил его погоню. */
  private readonly helpers = new Map<Character, Set<Character>>();
  /** Беглец → последний доклад «вижу его» в эфир. */
  private readonly aired = new Map<Character, number>();
  /** Ушёл от погони — залёг до. */
  private readonly lowUntil = new Map<Character, number>();
  private readonly tracked = new Set<Character>();
  /** Уже сказал «не могу больше» в этой погоне (выносливость качается у порога — не повторять). */
  private readonly windedSaid = new Set<Character>();
  private scanLeft = 0;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x9e75);
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  // ───────────────────────────── восприятие ─────────────────────────────

  /**
   * Преследователь в погоне: видит беглеца (прямая видимость не дальше PURSUIT.sight — бежит за ним, смотрит вперёд)
   * или слышит топот бегущего. Записывает в память и сведения сети.
   */
  perceive(observer: Character, t: Character): 'see' | 'hear' | null {
    const ctx = this.ctx;
    if (ctx.map.levelAt(observer.x, observer.y) !== ctx.map.levelAt(t.x, t.y)) return null;
    const d = Math.hypot(t.x - observer.x, t.y - observer.y);
    if (d <= PURSUIT.sight && canSeeCircle(ctx.map, observer.x, observer.y, t.x, t.y, t.radius)) {
      this.spotted(t, observer);
      return 'see';
    }
    if (t.moveSpeed > LAW.runSpeed && d <= PURSUIT.hear.run) {
      const open = lineOfSight(ctx.map, observer.x, observer.y, t.x, t.y);
      if (open || d <= PURSUIT.hear.run * PURSUIT.hear.wall) {
        ctx.memory!.see(observer, t, this.now, true);
        this.seenAt.set(t, this.now);
        return 'hear';
      }
    }
    return null;
  }

  /** Кто-то из ВС видит беглеца: память наблюдателя, сведения сети, отметка «видели». */
  private spotted(t: Character, by: Character): void {
    const s = this.ctx.memory!.see(by, t, this.now);
    this.ctx.memory!.report(t, s);
    this.seenAt.set(t, this.now);
  }

  /** Сколько секунд беглеца не видел и не слышал никто из ВС. */
  unseenFor(t: Character): number {
    return this.now - (this.seenAt.get(t) ?? this.now);
  }

  /** Откуда беглец ждёт погоню: преследователь, которого видит, иначе — где видел его последним. */
  threatOf(t: Character): Vec2 | null {
    const h = t.law.handler;
    if (!h) return null;
    const mem = this.ctx.memory!;
    let best: Vec2 | null = null;
    let bd = Infinity;
    for (const c of [h, ...(this.helpers.get(t) ?? [])]) {
      if (!c.alive) continue;
      const s = mem.lastSeen(t, c);
      const p = s ?? c;
      const d = Math.hypot(p.x - t.x, p.y - t.y);
      if (d < bd) {
        bd = d;
        best = { x: p.x, y: p.y };
      }
    }
    return best;
  }

  /** Куда идти перехватчику по сведениям сети: последний доклад и вперёд по ходу (давний — только точка). */
  interceptPoint(t: Character): Vec2 | null {
    const s = this.ctx.memory?.intelOf(t);
    if (!s) return null;
    if (this.now - s.t > PURSUIT.intelStale) return { x: s.x, y: s.y };
    const sp = Math.min(Math.hypot(s.vx, s.vy), CHARACTER.runSpeed);
    return Memory.project(s, this.now, sp, PURSUIT.ahead);
  }

  // ───────────────────────────── выносливость ─────────────────────────────

  stamina(c: Character): number {
    const s = this.stam.get(c);
    if (!s) return 1;
    return Math.min(1, s.v + (this.now - s.t) * PURSUIT.stamina.regen);
  }

  /** Тик бегущего (бег тратит, шаг восстанавливает). */
  exert(c: Character, dt: number, running: boolean): void {
    if (c.isPlayer) return;
    const S = PURSUIT.stamina;
    let v = this.stamina(c);
    if (running && c.moveSpeed > LAW.runSpeed * 0.9) {
      const before = v;
      v = Math.max(0, v - (S.drain * (c.faction === 'cp' ? S.cpMul : 1) + S.regen) * dt);
      if (before >= S.spent && v < S.spent && c.faction !== 'cp' && !this.windedSaid.has(c)) {
        this.windedSaid.add(c);
        this.stats.winded++;
        c.say(this.rng.pick(PURSUIT.lines.winded), this.now, 2);
      }
    }
    // Силы одни на всё (config/dash.ts): загнанный в погоне и рвануть не сможет; пока бежит от погони — считает она.
    c.paced = 0.3;
    if (v < c.stamina) c.stamina = v;
    if (v >= 1) this.stam.delete(c);
    else this.stam.set(c, { v, t: this.now });
  }

  /** Множитель скорости бега по усталости. */
  speedMul(c: Character): number {
    if (c.isPlayer) return 1;
    const S = PURSUIT.stamina;
    const v = this.stamina(c);
    return v < S.spent ? S.spentMul : v < S.tired ? S.tiredMul : 1;
  }

  // ───────────────────────────── итог погони ─────────────────────────────

  /** Юнит искал дольше PURSUIT.searchTime: потерял — розыск, эфир; беглец залегает и меняет приметы. */
  lost(handler: Character, t: Character): void {
    this.stats.lost++;
    this.ctx.law.lost(t);
    // Поиск по карте вероятностей (systems/Search) — от того, что видел упустивший (или сеть ВС).
    const mem = this.ctx.memory;
    this.ctx.search?.openFugitive(t, mem?.lastSeen(handler, t) ?? mem?.intelOf(t) ?? null);
    if (t.isPlayer || !t.alive) return;
    this.lowUntil.set(t, this.now + this.rng.range(PURSUIT.lieLow[0], PURSUIT.lieLow[1]));
    this.stats.lieLow++;
    if (t.gear.hat && this.rng.chance(PURSUIT.dropHat) && !takeOff(t, 'hat')) this.stats.hat++;
  }

  /**
   * Ведущий погоню потерял беглеца: если кто-то из подхвативших видел его только что — погоню ведёт тот (он же
   * объявит «потерял», если упустит). true — передано.
   */
  handOver(t: Character): boolean {
    const set = this.helpers.get(t);
    if (!set) return false;
    const mem = this.ctx.memory!;
    for (const o of set) {
      const b = o.brain;
      const s = mem.lastSeen(o, t);
      if (!o.alive || o.downed || !(b instanceof CpBrain) || b.target !== t || !s || this.now - s.t > 1) continue;
      set.delete(o);
      t.law.handler = o;
      b.fsm.change('chase');
      return true;
    }
    return false;
  }

  /** Залёг после погони (CitizenBrain — чаще домой). */
  lyingLow(c: Character): boolean {
    const u = this.lowUntil.get(c);
    if (u === undefined) return false;
    if (u > this.now && c.alive) return true;
    this.lowUntil.delete(c);
    return false;
  }

  /** Сколько ВС подхватили погоню за беглецом. */
  helpersOf(t: Character): number {
    return this.helpers.get(t)?.size ?? 0;
  }

  // ───────────────────────────── тик ─────────────────────────────

  update(dt: number): void {
    if (!this.enabled) return;
    const ctx = this.ctx;
    ctx.memory?.update(this.now);
    if ((this.scanLeft -= dt) > 0) return;
    this.scanLeft = PURSUIT.scan;
    const now = this.now;
    for (const c of ctx.entities.list) {
      if (!c.alive || c.law.phase !== 'fleeing' || !c.law.handler) continue;
      const h = c.law.handler;
      if (!this.tracked.has(c)) {
        this.tracked.add(c);
        this.stats.chases++;
        this.seenAt.set(c, now);
        if (!c.isPlayer) this.stam.set(c, { v: this.rng.range(PURSUIT.stamina.start[0], PURSUIT.stamina.start[1]), t: now });
        this.spotted(c, h);
      }
      // Беглец оглядывается: где преследователи, которых видит.
      const mem = ctx.memory!;
      const chasers = this.helpers.get(c);
      for (const o of [h, ...(chasers ?? [])]) {
        if (o.alive && Math.hypot(o.x - c.x, o.y - c.y) < PURSUIT.sight * 1.2 && lineOfSight(ctx.map, c.x, c.y, o.x, o.y)) mem.see(c, o, now);
      }
      // Преследователь-игрок: видит — сведения сети (у NPC это делает Pursuer).
      if (h.isPlayer) this.perceive(h, c);
      // Кто ещё из ВС видит беглеца: сведения сети; свободный — подхватывает погоню.
      const wasUnseen = this.unseenFor(c);
      for (const o of ctx.entities.near(c.x, c.y, PURSUIT.sight, near)) {
        const b = o.brain;
        if (o === h || !o.alive || o.downed || !(b instanceof CpBrain) || chasers?.has(o)) continue;
        if (!ctx.law.canSee(o, c)) continue;
        this.spotted(c, o);
        const limit = PURSUIT.assist.max + (b.call ? 1 : 0);
        if (this.helpersOf(c) >= limit || !b.canChase()) continue;
        let set = this.helpers.get(c);
        if (!set) {
          set = new Set();
          this.helpers.set(c, set);
        }
        set.add(o);
        b.assist(c);
        this.stats.assists++;
        o.say(this.rng.pick(PURSUIT.lines.assist), now, 1.5);
        this.air(c, o, 'assist');
      }
      // Снова увидели после отрыва — в эфир «вижу его».
      if (wasUnseen >= PURSUIT.sighted.gap && this.unseenFor(c) < PURSUIT.scan * 2) {
        const s = mem.intelOf(c);
        if (s?.by && s.by !== c && !s.by.isPlayer) this.air(c, s.by, 'sighted');
      }
      if (chasers) for (const o of chasers) if (!o.alive || !(o.brain instanceof CpBrain) || o.brain.target !== c) chasers.delete(o);
    }
    // Погоня кончилась: поймали (сведения забыть) или потеряли.
    for (const c of this.tracked) {
      if (c.alive && c.law.phase === 'fleeing') continue;
      this.tracked.delete(c);
      this.helpers.delete(c);
      this.seenAt.delete(c);
      this.aired.delete(c);
      this.windedSaid.delete(c);
      if (c.law.phase === 'cuffed' || c.law.phase === 'entering') {
        this.stats.caught++;
        ctx.memory?.forget(c);
      }
    }
  }

  /** Доклад в эфир: подхватил погоню или снова видит (не чаще PURSUIT.sighted.every на беглеца). */
  private air(t: Character, unit: Character, kind: 'assist' | 'sighted'): void {
    const now = this.now;
    if (now - (this.aired.get(t) ?? -1e9) < PURSUIT.sighted.every) return;
    this.aired.set(t, now);
    if (kind === 'sighted') this.stats.sighted++;
    this.ctx.radio?.pursuitLine(unit, t, kind);
  }
}
