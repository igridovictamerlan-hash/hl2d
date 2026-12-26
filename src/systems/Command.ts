/** Описание системы — docs/command.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { CaseFile } from './Casework';
import { COMMAND } from '../config/command';
import { BEATS } from '../config/beats';
import { CP_UNIT } from '../config/factions';
import { CpBrain } from '../ai/brains/CpBrain';
import { Beats } from './Beats';
import { whereOf } from '../world/places';
import { displayName } from '../entities/cover';
import { fmt } from './Radio';

/** За что рейд (важность — COMMAND.raids.prio). */
export type RaidReason = keyof typeof COMMAND.raids.prio;

/** Рейд по плану: кого, за что, когда решили; дело (выезд по адресу) — если от следствия. */
interface RaidPlan {
  c: Character;
  reason: RaidReason;
  prio: number;
  at: number;
  file: CaseFile | null;
  said: boolean;
}

/** Усиление: кого с какого участка на какой перебросили и когда. */
interface Reinforcement {
  u: Character;
  from: number;
  to: number;
  at: number;
}

/** Вызов штаба: встать к месту заранее (ждём сборище) — не происшествие рации. */
const EXPECT_CALL = -6;

/**
 * Штаб ВС — «директор» города. Раньше патрули сидели на участках, нарезанных раз за игру; дела велись все сразу,
 * пока хватало людей; опасного подозреваемого брали рейдом в ту же секунду, как он оказывался дома (не было дома —
 * следователь шёл стучать в дверь к вооружённому). Теперь раз в review с штаб разбирает обстановку:
 * - **где неспокойно** — происшествия рации и открытые дела по участкам;
 * - **усиление** — патруль со спокойного участка перебрасывают на горячий, остынет — назад; участок без патруля берёт
 *   под присмотр ближайший патруль;
 * - **дела по важности** — в работе столько, сколько тянут следователи, самые тяжкие первыми; дело без движения —
 *   висяк;
 * - **рейды по плану** — опасного берут дома и лучше спящим, когда группа реагирования свободна; убийцу ВС — сразу;
 * - **ждём сборище** — узнали о митинге (systems/Protests) — патрули встают к месту заранее;
 * - **сводка** в эфир.
 */
export class Command {
  enabled = COMMAND.enabled;
  readonly rng: Rng;
  readonly stats = { reviews: 0, reinforced: 0, released: 0, covered: 0, active: 0, waiting: 0, cold: 0, planned: 0, raids: 0, asleep: 0, dropped: 0, expected: 0, summaries: 0 };
  readonly plans: RaidPlan[] = [];
  readonly reinforcements: Reinforcement[] = [];
  /** Насколько неспокойно по участкам на последнем разборе. */
  pressure: number[] = [];
  private readonly moved = new Map<Character, number>();
  /** Кто за каким пустым участком присматривает (чтобы сказать по рации один раз). */
  private readonly covering = new Map<number, Character>();
  private readonly coverSaid = new Map<number, number>();
  private reviewLeft = 5;
  private raidLeft = 0;
  private summaryAt: number;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0xc0de);
    this.summaryAt = COMMAND.summary;
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  // ───────────────────────────── где неспокойно ─────────────────────────────

  /** 1 + происшествия рации на участке (затухают) + свежие известные открытые дела. */
  private measure(): number[] {
    const b = this.ctx.beats!;
    const now = this.now;
    const P = COMMAND.pressure;
    const life = BEATS.hot.life;
    const p = b.beats.map(() => 1);
    for (const h of b.hotspots) {
      const age = now - h.t;
      if (age > life) continue;
      const i = b.beatAt(h.x, h.y);
      if (i >= 0) p[i] += h.w * (1 - age / life);
    }
    for (const cs of this.ctx.suspects?.cases ?? []) {
      if (!cs.known || cs.closed) continue;
      const age = now - cs.at;
      if (age > 2 * life) continue;
      const i = b.beatAt(cs.x, cs.y);
      if (i >= 0) p[i] += (cs.kind === 'murder' ? P.caseKill : P.case) * (1 - age / (2 * life));
    }
    return p;
  }

  private where(bi: number): string {
    const bt = this.ctx.beats!.beats[bi];
    return bt ? whereOf(this.ctx.map.zoneAtWorld(bt.x, bt.y)) : 'в городе';
  }

  /** Свободен для переброски: в обходе, без вызова и цели. */
  private free(u: Character): boolean {
    const b = u.brain;
    return b instanceof CpBrain && b.canRespond(1) && !b.call && !b.target;
  }

  // ───────────────────────────── усиление и присмотр ─────────────────────────────

  private reinforce(p: number[]): void {
    const b = this.ctx.beats!;
    const R = COMMAND.reinforce;
    const now = this.now;
    // Остыло — назад, на свой участок.
    for (let k = this.reinforcements.length - 1; k >= 0; k--) {
      const r = this.reinforcements[k];
      if (!r.u.alive || !Beats.walker(r.u) || b.beatOfUnit(r.u) !== r.to) {
        this.reinforcements.splice(k, 1);
        continue;
      }
      if (now - r.at < R.stay || p[r.to] >= Math.max(R.min, R.release * p[r.from])) continue;
      b.transfer(r.u, r.from);
      this.moved.set(r.u, now);
      this.reinforcements.splice(k, 1);
      this.stats.released++;
      this.ctx.radio?.opNadzor(fmt(this.rng.pick(COMMAND.lines.release), { unit: r.u.name, where: this.where(r.to) }), [r.u], r.u, 2);
    }
    if (this.reinforcements.length >= Math.max(1, Math.floor(p.length * R.share))) return;
    // Самый неспокойный участок, куда ещё не усиливали.
    let hot = -1;
    for (let i = 0; i < p.length; i++) {
      if (this.reinforcements.some((r) => r.to === i)) continue;
      if (hot < 0 || p[i] > p[hot]) hot = i;
    }
    if (hot < 0 || p[hot] < R.min) return;
    const ht = b.beats[hot];
    // Откуда: самый спокойный участок со свободным патрулём (не переброшенным недавно и не на усилении).
    let best: { u: Character; j: number; s: number } | null = null;
    for (let j = 0; j < p.length; j++) {
      if (j === hot) continue;
      for (const u of b.unitsOn(j)) {
        if (!Beats.walker(u) || !this.free(u) || now - (this.moved.get(u) ?? -1e9) < R.stay || this.reinforcements.some((r) => r.u === u)) continue;
        const s = p[j] + Math.hypot(u.x - ht.x, u.y - ht.y) / 3000;
        if (!best || s < best.s) best = { u, j, s };
      }
    }
    if (!best || p[hot] < R.ratio * p[best.j]) return;
    b.transfer(best.u, hot);
    this.moved.set(best.u, now);
    this.reinforcements.push({ u: best.u, from: best.j, to: hot, at: now });
    this.stats.reinforced++;
    this.ctx.radio?.opNadzor(fmt(this.rng.pick(COMMAND.lines.reinforce), { unit: best.u.name, where: this.where(hot) }), [best.u], best.u, 2);
  }

  /** Участок без патруля — под присмотр ближайшего патруля. */
  private cover(): void {
    const b = this.ctx.beats!;
    const walkers = this.ctx.entities.list.filter((c) => Beats.walker(c));
    const units = b.beats.map((_, i) => b.unitsOn(i).filter((u) => Beats.walker(u)));
    const lists = new Map<Character, number[]>();
    for (let e = 0; e < b.beats.length; e++) {
      if (units[e].length) {
        this.covering.delete(e);
        continue;
      }
      let n = -1;
      let nd = Infinity;
      for (let i = 0; i < b.beats.length; i++) {
        if (!units[i].length) continue;
        const d = Math.hypot(b.beats[i].x - b.beats[e].x, b.beats[i].y - b.beats[e].y);
        if (d < nd) {
          nd = d;
          n = i;
        }
      }
      if (n < 0) continue;
      for (const u of units[n]) lists.set(u, [...(lists.get(u) ?? []), e]);
      const who = units[n][0];
      // В эфир — только когда участок впервые остался без патруля (смена присматривающего — молча).
      if (!this.covering.has(e) && this.now - (this.coverSaid.get(e) ?? -1e9) >= COMMAND.cover.say) {
        this.coverSaid.set(e, this.now);
        this.stats.covered++;
        this.ctx.radio?.opNadzor(fmt(this.rng.pick(COMMAND.lines.cover), { unit: who.name, where: this.where(e) }), [who], who, 1);
      }
      this.covering.set(e, who);
    }
    for (const u of walkers) b.setCover(u, lists.get(u) ?? []);
  }

  // ───────────────────────────── дела по важности ─────────────────────────────

  /** Важность дела: тяжесть (убийство, жертвы, раны) и насколько ясен главный на доске. */
  casePrio(f: CaseFile): number {
    const C = COMMAND.cases;
    const cs = f.cs;
    const sev = cs.kind === 'murder' ? C.kill + cs.kills : C.assault + cs.wounds * C.wound;
    return sev * (1 + Math.min(1, (f.board[0]?.score ?? 0) / 4));
  }

  private cases(): void {
    const cw = this.ctx.casework;
    if (!cw?.enabled) return;
    const C = COMMAND.cases;
    const now = this.now;
    const inv = this.ctx.entities.list.filter((c) => c.alive && c.faction === 'cp' && c.rank === CP_UNIT.su1).length;
    const slots = Math.max(C.min, Math.round(inv * C.perInvestigator));
    const files = [...cw.files.values()].filter((f) => f.cs.known && !f.cs.closed);
    for (const f of files) f.cold = !f.visit && now - f.progress > C.cold;
    const live = files.filter((f) => !f.cold).sort((a, b) => this.casePrio(b) - this.casePrio(a));
    let k = 0;
    for (const f of live) f.active = !!f.visit || k++ < slots;
    for (const f of files) if (f.cold) f.active = false;
    this.stats.active = live.filter((f) => f.active).length;
    this.stats.waiting = live.length - this.stats.active;
    this.stats.cold = files.length - live.length;
  }

  // ───────────────────────────── рейды по плану ─────────────────────────────

  /** Дома: ближе COMMAND.raids.home к своему дому и под крышей. */
  atHome(c: Character): boolean {
    const h = this.ctx.housing?.of(c);
    return !!h && Math.hypot(c.x - h.at.x, c.y - h.at.y) < COMMAND.raids.home && !this.ctx.war.outdoors(c);
  }

  /**
   * Опасного — в план рейда (Casework, Informants). true — взят в план (или уже в нём): стучать в дверь не надо. Без
   * жилья и без операций ВС — false (как раньше).
   */
  planRaid(c: Character, reason: RaidReason, file: CaseFile | null): boolean {
    if (!this.enabled || !this.ctx.response?.enabled || !c.alive || c.law.phase !== 'none' || !this.ctx.housing?.of(c)) return false;
    const prio = COMMAND.raids.prio[reason];
    const ex = this.plans.find((p) => p.c === c);
    if (ex) {
      ex.prio = Math.max(ex.prio, prio);
      ex.file ??= file;
      return true;
    }
    this.plans.push({ c, reason, prio, at: this.now, file, said: false });
    this.stats.planned++;
    this.raidLeft = 0;
    return true;
  }

  /** Есть ли план рейда на него (для тестов и подсказок). */
  planned(c: Character): boolean {
    return this.plans.some((p) => p.c === c);
  }

  private raids(): void {
    const resp = this.ctx.response;
    if (!resp?.enabled) {
      this.plans.length = 0;
      return;
    }
    const R = COMMAND.raids;
    const now = this.now;
    let running = resp.ops.filter((o) => !o.closed && o.raid).length;
    let team = resp.teams.some((t) => (t.phase === 'rest' && this.ctx.combat.now >= t.restUntil) || t.phase === 'return');
    this.plans.sort((a, b) => b.prio - a.prio || a.at - b.at);
    for (let k = 0; k < this.plans.length; k++) {
      const p = this.plans[k];
      const c = p.c;
      const drop = (): void => {
        this.plans.splice(k, 1);
        k--;
      };
      if (!c.alive || c.law.phase !== 'none' || resp.opOf(c) || !this.ctx.housing?.of(c)) {
        drop();
        continue;
      }
      if (now - p.at > R.ttl) {
        this.stats.dropped++;
        // По делу — объявить для допроса (как не застали дома).
        if (p.file) {
          this.ctx.law.declare(c, 'informed');
          this.ctx.radio?.announce(fmt(this.rng.pick(COMMAND.lines.dropped), { name: displayName(c) }), 2);
        }
        drop();
        continue;
      }
      const home = this.atHome(c);
      const ready = home && (p.prio >= R.prio.cop || c.asleep || now - p.at >= R.wait);
      if (ready && (team || c.asleep) && running < R.max && resp.raid(c)) {
        this.stats.raids++;
        if (c.asleep) this.stats.asleep++;
        running++;
        team = false;
        drop();
        continue;
      }
      if (!p.said) {
        p.said = true;
        const h = this.ctx.housing!.of(c)!;
        this.ctx.radio?.announce(fmt(this.rng.pick(COMMAND.lines.planned), { name: displayName(c), where: whereOf(this.ctx.map.zoneAtWorld(h.at.x, h.at.y)) }), 2);
      }
    }
  }

  // ───────────────────────────── ждём сборище ─────────────────────────────

  /**
   * Узнали о сборище (systems/Protests: слух дошёл до ВС): n ближайших свободных патрулей — к месту к сроку at. Число
   * посланных.
   */
  expect(x: number, y: number, at: number, n: number): number {
    if (!this.enabled) return 0;
    const now = this.now;
    const free = this.ctx.entities.list
      .filter((c) => c.alive && !c.isPlayer && c.faction === 'cp' && c.brain instanceof CpBrain && c.brain.canRespond(2) && !c.brain.target && this.ctx.war.inCity(c.x, c.y))
      .sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))
      .slice(0, n);
    for (const u of free) (u.brain as CpBrain).call = { id: EXPECT_CALL, x, y, until: Math.max(now, at) + 120, urgent: false, prio: 2 };
    this.stats.expected += free.length;
    return free.length;
  }

  // ───────────────────────────── сводка ─────────────────────────────

  private summary(): void {
    const b = this.ctx.beats!;
    const now = this.now;
    const n = b.hotspots.filter((h) => now - h.t < BEATS.hot.life).length;
    const cold = this.stats.cold ? `, висяков — ${this.stats.cold}` : '';
    const raids = this.plans.length ? `, рейдов по плану — ${this.plans.length}` : '';
    let hot = -1;
    for (let i = 0; i < this.pressure.length; i++) if (hot < 0 || this.pressure[i] > this.pressure[hot]) hot = i;
    const loud = hot >= 0 && this.pressure[hot] >= COMMAND.reinforce.min;
    if (!n && !this.stats.active && !this.plans.length) return;
    this.stats.summaries++;
    const tpl = this.rng.pick(loud ? COMMAND.lines.summary : COMMAND.lines.quiet);
    this.ctx.radio?.announce(fmt(tpl, { n, where: loud ? this.where(hot) : '', cases: this.stats.active, cold, raids }), 1);
  }

  // ───────────────────────────── тик ─────────────────────────────

  update(dt: number): void {
    if (!this.enabled) return;
    if ((this.raidLeft -= dt) <= 0) {
      this.raidLeft = COMMAND.raidTick;
      this.raids();
    }
    if ((this.reviewLeft -= dt) > 0) return;
    this.reviewLeft = COMMAND.review;
    this.stats.reviews++;
    this.cases();
    const b = this.ctx.beats;
    if (b?.enabled && b.beats.length) {
      this.pressure = this.measure();
      this.reinforce(this.pressure);
      this.cover();
    }
    if (this.now >= this.summaryAt) {
      this.summaryAt = this.now + COMMAND.summary;
      if (b?.enabled && b.beats.length) this.summary();
    }
  }
}
