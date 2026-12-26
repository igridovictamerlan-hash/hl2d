/** Описание — docs/headquarters.md «Офицер на участке». */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import type { Affair, Headquarters } from './Headquarters';
import type { SearchOp } from './Search';
import { HQ } from '../config/headquarters';
import { LAW } from '../config/law';
import { RADIO } from '../config/radio';
import { CP_UNIT, FACTIONS } from '../config/factions';
import { CpBrain } from '../ai/brains/CpBrain';
import { faceTowards, turnTowards } from '../ai/facing';
import { PlayerOfficer } from './PlayerOfficer';
import { fmt } from './Radio';

/**
 * call — участок красный, офицера ищут; go — едет; wait — рядом ещё стреляют, ждёт; hear — принимает доклады; think — решает; hold — решил
 * «он здесь»: командует розыском и время от времени решает снова.
 */
export type ReviewPhase = 'call' | 'go' | 'wait' | 'hear' | 'think' | 'hold';

/** Проверка красного участка (или нескольких соседних): кто едет, кого выслушал, что решил. */
export interface Review {
  id: number;
  sectors: Set<number>;
  /** Дело штаба, которое офицер ведёт (null — дела нет или оно уже закрыто), и о чём докладывают. */
  affair: Affair | null;
  about: Affair | null;
  /** Убийца убит или взят (дело закрыто раньше, чем офицер решил). */
  how: 'down' | 'taken' | null;
  officer: Character | null;
  guard: Character | null;
  phase: ReviewPhase;
  /** Когда участок покраснел и когда началась эта фаза. */
  since: number;
  t: number;
  at: Vec2;
  heard: Set<Character>;
  /** Кто сейчас докладывает; к нему подходит сам офицер (visit); что ещё не сказал и когда следующая реплика. */
  teller: Character | null;
  visit: boolean;
  tellAt: number;
  lines: string[] | null;
  lineAt: number;
  said: Set<string>;
  /** Решение «он здесь» — когда решать снова. */
  again: number;
  hiding: boolean;
  /** Куда смотрит, пока ждёт. */
  look: number;
  closed: boolean;
  /** Ведёт игрок (PlayerOfficer): когда его перестанут ждать, что ему доложили, решил ли он сам. */
  due: number;
  notes: string[];
  done: boolean;
}

const near: Character[] = [];
/** Чем занят тот, кого можно послать на участок. */
const FREE: ReadonlySet<string> = new Set(['duty', 'scene', 'patrol', 'patrol-again', 'post', 'hunt', 'follow']);

/** «40 секунд», «2 минуты» — сколько назад. */
export function agoWords(s: number): string {
  const W = HQ.ago;
  if (s < 90) return `${Math.max(5, Math.round(s / 5) * 5)} ${W.sec}`;
  const m = Math.round(s / 60);
  const k = m % 10;
  return `${m} ${m % 100 > 10 && m % 100 < 20 ? W.min[2] : k === 1 ? W.min[0] : k > 1 && k < 5 ? W.min[1] : W.min[2]}`;
}

/**
 * Красный участок не остывает сам по себе в тишине: на него едет офицер или инспектор, ждёт, пока стихнет, принимает доклады тех, кто там был,
 * и решает — закрыть (цвет гаснет сразу), «он ещё здесь» (район под замок, красный держится, пока ищут) или «ушёл» (посты снять, дело — в
 * розыск). Судит только по тому, что ВС знают: свежесть следа, когда закрыли кольцо, что нашли. Участки спокойнее закрывает доклад любого
 * наряда рядом.
 */
export class OfficerReviews {
  readonly list: Review[] = [];
  readonly stats = { opened: 0, sent: 0, arrived: 0, heard: 0, clear: 0, hiding: 0, gone: 0, remote: 0, cooled: 0, lost: 0, moved: 0, calm: 0, war: 0 };
  private nextId = 1;
  /** Спокойный участок: наряд доложил — когда снять цвет. */
  private readonly calming = new Map<number, number>();
  private red = false;
  private peaceAt = -Infinity;

  /** Игрок-офицер: ему участок поручают первому. */
  readonly mine: PlayerOfficer;

  constructor(private readonly ctx: AiContext, private readonly hq: Headquarters) {
    this.mine = new PlayerOfficer(ctx, hq, this);
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  /** Проверка этого участка (null — нет). */
  of(s: number): Review | null {
    return this.list.find((r) => r.sectors.has(s)) ?? null;
  }

  /** Охраняет ли офицера на участке. */
  guards(u: Character): boolean {
    return this.list.some((r) => r.guard === u);
  }

  // ───────────────────────────── открыть, объединить, закрыть ─────────────────────────────

  private create(s: number, a: Affair | null): Review {
    const now = this.now;
    const p = this.ctx.sectors.placeOf(s);
    const r: Review = {
      id: this.nextId++, sectors: new Set([s]), affair: a, about: a, how: null, officer: null, guard: null, phase: 'call', since: now, t: now, at: { x: p.x, y: p.y },
      heard: new Set(), teller: null, visit: false, tellAt: 0, lines: null, lineAt: 0, said: new Set(), again: 0, hiding: false, look: 0, closed: false,
      due: 0, notes: [], done: false,
    };
    this.list.push(r);
    if (a) a.review = r;
    this.stats.opened++;
    return r;
  }

  /** Район дела закрыли: на месте нужен старший — даже если участок ещё не красный. */
  open(a: Affair): void {
    if (a.review && !a.review.closed) return;
    const s = this.ctx.sectors.sectorAt(a.at.x, a.at.y);
    if (s < 0) return;
    const old = this.of(s);
    if (old && !old.affair) {
      old.affair = old.about = a;
      a.review = old;
      return;
    }
    this.create(s, a).at = { x: a.at.x, y: a.at.y };
  }

  /** Виновного видели за кольцом: прежние участки закрыть, проверка — на новом месте (офицера пошлют туда). */
  move(a: Affair): void {
    const r = a.review;
    if (r && !r.closed) {
      if (r.sectors.has(this.ctx.sectors.sectorAt(a.at.x, a.at.y))) return;
      if (r.officer && (r.phase === 'hear' || r.phase === 'think' || r.phase === 'hold')) this.tell(r, r.officer, HQ.lines.moved, '');
      this.stats.moved++;
      this.close(r, true);
    }
    this.open(a);
  }

  /** Дела объединили: участки одной проверки — в другую, лишний офицер свободен. */
  merge(a: Review, b: Review): void {
    for (const s of b.sectors) a.sectors.add(s);
    // Игрок уже едет — ведёт он, а не тот, кого послали в соседнюю проверку.
    if (a.officer && b.officer?.isPlayer) this.hand(a);
    if (!a.officer && b.officer) {
      const c = b.officer;
      b.officer = null;
      a.officer = c;
      a.guard = b.guard;
      b.guard = null;
      a.phase = 'go';
      a.t = this.now;
      if (c.isPlayer) {
        a.due = b.due;
        a.notes = b.notes;
      } else (c.brain as CpBrain).review = a;
    }
    this.close(b, false);
  }

  /** Проверка кончена: quench — цвет с участков, с притихших соседей и других мест того же дела снять; люди — к своим делам. */
  private close(r: Review, quench: boolean): void {
    if (r.closed) return;
    const { sectors } = this.ctx;
    r.closed = true;
    const own = r.about;
    const rest = new Set<number>(own ? own.list.map((e) => e.s) : []);
    for (const s of r.sectors) {
      sectors.pin(s, 0);
      if (!quench) continue;
      sectors.quench(s);
      for (const n of sectors.grid.near[s]) rest.add(n);
    }
    if (quench) {
      for (const n of rest) {
        const lv = sectors.levelOf(n);
        if (lv <= 0 || lv >= HQ.review.from || sectors.quietFor(n) <= HQ.review.quiet) continue;
        // Чужое дело решает свой офицер.
        const a = this.hq.affairAt(n);
        if (!a || a === own) sectors.quench(n);
      }
    }
    this.dismiss(r);
    if (r.officer?.isPlayer && !r.done) this.mine.dropped();
    this.disband(r);
    if (r.affair?.review === r) r.affair.review = null;
    const i = this.list.indexOf(r);
    if (i >= 0) this.list.splice(i, 1);
  }

  /** Офицер и его охрана — к своим делам. */
  private disband(r: Review): void {
    const o = r.officer?.brain;
    if (o instanceof CpBrain && o.review === r) o.releaseReview();
    const g = r.guard?.brain;
    if (g instanceof CpBrain && g.ward === r.officer) g.wardUntil = 0;
    r.officer = r.guard = null;
  }

  /** Старшего с участка снять: штаб пошлёт другого. */
  hand(r: Review): void {
    this.dismiss(r);
    this.disband(r);
    r.phase = 'call';
    r.t = r.since = this.now;
  }

  /** Докладывавший свободен. */
  dismiss(r: Review): void {
    const b = r.teller?.brain;
    if (b instanceof CpBrain && b.reportTo === r.officer) b.reportUntil = 0;
    r.teller = null;
    r.lines = null;
  }

  // ───────────────────────────── что решил офицер ─────────────────────────────

  /** Поиск, который идёт у этого места (нападение без убитых: дела штаба нет, а беглец — есть). */
  private hunted(r: Review): SearchOp | null {
    for (const op of this.ctx.search.ops) if (!op.closed && Math.hypot(op.x - r.at.x, op.y - r.at.y) < HQ.trail.near) return op;
    return null;
  }

  /** Здесь ли он ещё: след свежий — здесь; старше — чем дальше, тем меньше; кольцо закрыли вовремя — уверенности больше. */
  private guess(a: Affair, now: number): { here: boolean; why: string } {
    const T = HQ.trail;
    const W = HQ.lines.why;
    const age = now - a.trail.t;
    const ring = a.ringAt >= 0 && a.ringAt - a.trail.t < T.ring;
    const say = ring ? W.ring : a.trail.how === 'seen' ? fmt(W.seen, { ago: agoWords(age) }).toLowerCase() : W.fresh;
    const min = a.storm ? HQ.lock.minStorm : HQ.lock.min;
    if (a.stage === 'lock' && now - a.lockedAt < min && age < min * 2) return { here: true, why: say };
    let p = age <= T.fresh ? 1 : Math.exp(-(age - T.fresh) / (T.fade * (a.storm ? T.storm : 1)));
    if (ring) p *= T.ringMul;
    if (this.hq.rng.chance(Math.min(1, p))) return { here: true, why: say };
    return { here: false, why: age > 240 ? W.old : ring ? W.cold : W.late };
  }

  /** Решение: by — офицер на месте, null — штаб по докладам (никто не доехал). */
  private decide(r: Review, by: Character | null): void {
    const now = this.now;
    const W = HQ.lines.why;
    const a = r.affair;
    const how = r.how ?? (a ? this.hq.settled(a) : null);
    if (how) {
      this.clear(r, by, W[how]);
      return;
    }
    if (!a) {
      const op = this.hunted(r);
      if (op && now - op.t0 < HQ.trail.fresh * 2) {
        this.stay(r, by, W.fresh);
        return;
      }
      const why = this.ctx.sectors.reasonOf([...r.sectors][0]);
      this.clear(r, by, why === 'fight' ? W.fight : r.hiding || why === 'kill' || why === 'officer' ? W.cold : W.none);
      return;
    }
    // Его видели уже за кольцом — держать это место незачем.
    if (this.hq.slipped(a)) {
      this.hq.shift(a);
      return;
    }
    const g = this.guess(a, now);
    if (!g.here) {
      this.gone(r, by, g.why);
      return;
    }
    if (a.stage !== 'lock') {
      this.hq.lock(a, 'officer');
      // Закрыли не здесь, а там, где видели.
      if (!a.district.has([...r.sectors][0])) {
        this.move(a);
        return;
      }
    }
    this.stay(r, by, g.why);
  }

  private vars(r: Review, by: Character | null, why: string): Record<string, string | number> {
    return { unit: by?.name ?? '', where: this.hq.where(r.at.x, r.at.y), why, no: r.about?.no ?? '—' };
  }

  private tell(r: Review, by: Character | null, tpl: readonly string[], why: string): void {
    const V = this.vars(r, by, why);
    if (by) this.ctx.radio.opLine(by, fmt(this.hq.rng.pick(tpl), V), 3);
    else this.hq.say(`remote${r.id}`, fmt(this.hq.rng.pick(HQ.lines.remote), V), 2);
  }

  private clear(r: Review, by: Character | null, why: string): void {
    this.stats[by ? 'clear' : 'remote']++;
    this.tell(r, by, HQ.lines.clear, why);
    this.close(r, true);
  }

  /** «Он ещё здесь»: красный держится, пока не найдут или пока след не остынет. */
  private stay(r: Review, by: Character | null, why: string): void {
    if (!r.hiding) {
      this.stats.hiding++;
      if (by) this.tell(r, by, HQ.lines.hiding, why);
    }
    r.hiding = true;
    r.phase = by ? 'hold' : 'call';
    r.t = this.now;
    r.again = this.now + this.hq.rng.range(HQ.review.again[0], HQ.review.again[1]);
    for (const s of r.sectors) this.ctx.sectors.pin(s, HQ.review.from);
  }

  private gone(r: Review, by: Character | null, why: string): void {
    const a = r.affair;
    this.stats[by ? 'gone' : 'remote']++;
    this.tell(r, by, HQ.lines.gone, why);
    this.close(r, true);
    if (a) this.hq.lift(a, a.stage === 'lock' ? 'watch' : 'cold');
  }

  /** Район закрыт предельное время: дальше держать нечего. */
  timeout(a: Affair): void {
    const r = a.review;
    if (r && !r.closed) this.gone(r, r.phase === 'hold' && !r.officer?.isPlayer ? r.officer : null, HQ.lines.why.cold);
    else this.hq.lift(a, 'watch');
  }

  /** Убийца убит или взят: офицер, который уже решал, закрывает участок сразу; кто едет — доедет и закроет. */
  over(a: Affair, how: 'down' | 'taken'): void {
    const r = a.review;
    if (!r || r.closed) return;
    r.how = how;
    if (r.officer?.isPlayer) this.mine.over(r, how);
    if (r.phase === 'hold') {
      r.phase = 'think';
      r.t = this.now;
    }
  }

  // ───────────────────────────── решения игрока ─────────────────────────────

  /** «Закрыть»: дело ясное или его нет — участок чист; убийца на воле — дело в архив, посты снять. */
  shut(r: Review, by: Character, how: 'down' | 'taken' | null): void {
    const W = HQ.lines.why;
    const a = r.affair;
    this.clear(r, by, how ? W[how] : a ? W.cold : this.ctx.sectors.reasonOf([...r.sectors][0]) === 'fight' ? W.fight : W.none);
    if (a && !how) this.hq.lift(a, 'cold');
  }

  /** «Искать»: он ещё здесь — район под замок (видели уже в стороне — туда). */
  keep(r: Review, by: Character): void {
    const a = r.affair;
    if (a && this.hq.slipped(a)) return this.hq.shift(a);
    if (a && a.stage !== 'lock') {
      this.hq.lock(a, 'officer');
      if (!a.district.has([...r.sectors][0])) return this.move(a);
    }
    this.stay(r, by, HQ.lines.why.fresh);
  }

  /** «Ушёл»: посты снять, дело — в розыск. */
  leave(r: Review, by: Character): void {
    this.gone(r, by, HQ.lines.why.cold);
  }

  // ───────────────────────────── кто едет ─────────────────────────────

  /** Можно ли послать: своё дело — служба, обход, охрана ленты; не бой, не конвой, не строй. */
  private free(c: Character, b: CpBrain): boolean {
    if (b.review || b.formation || b.target || b.gunner.target || b.medicStation || b.rally || b.raidPost || b.front >= 0 || !FREE.has(b.fsm.current)) return false;
    // Следователь ещё работает с телом — не отрывать.
    return b.fsm.current !== 'scene' || b.sceneRole === 'guard' || c.rank === CP_UNIT.ofc || c.rank === CP_UNIT.insp;
  }

  /** Офицер или инспектор (кто уже на месте — первый), нет их — следователь, потом старший патруля. */
  private pick(r: Review): Character | null {
    const R = HQ.review;
    const you = this.mine.candidate(r.at);
    if (you) return you;
    let best: Character | null = null;
    let bs = Infinity;
    for (const c of this.ctx.entities.list) {
      const b = c.brain;
      if (!c.fit || c.isPlayer || c.temp || c.faction !== 'cp' || !(b instanceof CpBrain) || c.law.phase !== 'none') continue;
      const tier = c.rank === CP_UNIT.ofc || c.rank === CP_UNIT.insp ? 0 : c.rank === CP_UNIT.su1 ? 1 : b.duty === 'squad' && b.lead ? 2 : -1;
      if (tier < 0 || !this.free(c, b)) continue;
      const d = Math.hypot(c.x - r.at.x, c.y - r.at.y);
      if (d > R.seek) continue;
      const v = d + tier * R.tier;
      if (v < bs) {
        bs = v;
        best = c;
      }
    }
    return best;
  }

  /** Где на участках проверки видели убийцу (null — здесь не видели). */
  private sighting(r: Review): Affair['trail'] | null {
    const t = r.affair?.trail;
    return t && t.how !== 'crime' && r.sectors.has(this.ctx.sectors.sectorAt(t.x, t.y)) ? t : null;
  }

  private send(r: Review, c: Character): void {
    const now = this.now;
    r.officer = c;
    r.phase = 'go';
    r.t = now;
    if (c.isPlayer) this.mine.call(r, c);
    else (c.brain as CpBrain).assignReview(r);
    this.stats.sent++;
    const L = HQ.lines;
    const here = r.affair?.list.filter((e) => r.sectors.has(e.s)) ?? [];
    const tpl = here.some((e) => e.cop) ? L.sendCop : !here.length && this.sighting(r) ? L.sendSeen : L.send;
    this.ctx.radio.opNadzor(fmt(this.hq.rng.pick(tpl), { unit: c.name, where: this.hq.where(r.at.x, r.at.y) }), [c], r.at, 2);
    // Одного на горячий участок не пускают: ближний свободный патрульный — в охрану.
    let best: Character | null = null;
    let bd: number = HQ.review.guard;
    for (const u of this.ctx.entities.near(c.x, c.y, bd, near)) {
      const b = u.brain;
      if (u === c || !u.fit || u.isPlayer || u.faction !== 'cp' || !(b instanceof CpBrain) || b.review || b.ward || !b.canGuard || this.hq.patrolling(u)) continue;
      const d = Math.hypot(u.x - c.x, u.y - c.y);
      if (d < bd) {
        bd = d;
        best = u;
      }
    }
    if (!best) return;
    r.guard = best;
    (best.brain as CpBrain).assignGuard(c, now + HQ.lock.maxStorm);
  }

  // ───────────────────────────── на месте ─────────────────────────────

  /** Рядом ещё стреляют (дольше hold с не ждут). */
  loud(r: Review): boolean {
    return this.quiet(r) < HQ.review.quiet && this.now - r.since < HQ.review.hold;
  }

  /** Сколько на участках проверки тихо. */
  private quiet(r: Review): number {
    let q = Infinity;
    for (const s of r.sectors) q = Math.min(q, this.ctx.sectors.quietFor(s));
    return q;
  }

  /** Что известно о случившемся — не больше n реплик доклада (раз сказанное второй раз не говорят, остальное доложит следующий). */
  facts(r: Review, n: number): string[] {
    const { ctx, now } = this;
    const L = HQ.lines.report;
    const rng = this.hq.rng;
    const out: string[] = [];
    const add = (key: string, tpl: readonly string[], vars: Record<string, string | number> = {}): void => {
      if (out.length >= n || r.said.has(key)) return;
      r.said.add(key);
      out.push(fmt(rng.pick(tpl), vars));
    };
    const a = r.about;
    const how = r.how ?? (a ? this.hq.settled(a) : null);
    if (a) {
      const cops = a.list.filter((e) => e.cop);
      const rest = a.list.filter((e) => !e.cop);
      const last = a.list[a.list.length - 1];
      if (cops.length) add(`cops${cops.length}`, L.cops, { names: cops.map((e) => e.name).join(', ') });
      if (rest.length) {
        const w = rest[rest.length - 1].weapon;
        add(`dead${rest.length}`, rest.length > 1 ? L.dead : L.one, { n: rest.length, what: (w && RADIO.suspect.weapons[w]) || HQ.lines.unknown, names: rest[rest.length - 1].name });
      }
      if (how) add('how', L[how]);
      else {
        if (a.link > 0) add('series', L.series);
        const cs = a.list.map((e) => e.cs).filter((q) => q?.known).pop();
        if (cs) add(`desc${cs.victims.length}`, L.desc, { desc: ctx.suspects.describe(cs), dir: ctx.suspects.dirWord(cs.dir) });
        else if (a.trail.how === 'seen' && now - a.trail.t < 180) add(`seen${Math.round(a.trail.t)}`, L.seen, { ago: agoWords(now - a.trail.t), dir: ctx.suspects.dirWord(a.trail.dir) });
        if (a.stage === 'lock') add(a.ringAt >= 0 ? 'ring' : 'open', a.ringAt >= 0 ? L.posts : L.open);
        if (a.houses.size) add(`houses${a.houses.size}`, L.houses, { n: a.houses.size });
        if (!cops.length && !cs && a.trail.how === 'crime' && last) add('none', L.none);
      }
    } else if (how) add('how', L[how]);
    else add('shots', ctx.sectors.reasonOf([...r.sectors][0]) === 'fight' ? L.fight : L.none);
    return out;
  }

  /** Кто доложит: следователь у тела, потом тот, кто ближе; стоит на посту или у ленты — офицер подойдёт сам. */
  teller(r: Review, o: Character): { c: Character; visit: boolean } | null {
    const R = HQ.review;
    let best: { c: Character; visit: boolean } | null = null;
    let bs = Infinity;
    for (const c of this.ctx.entities.near(o.x, o.y, R.call, near)) {
      const b = c.brain;
      if (c === o || c === r.guard || !c.fit || c.isPlayer || !FACTIONS[c.faction].authority || c.faction !== 'cp' || !(b instanceof CpBrain) || r.heard.has(c) || b.review || b.reportTo) continue;
      const cur = b.fsm.current;
      const comes = b.canReport();
      if (!comes && cur !== 'scene' && !(cur === 'guard' && b.rally && !b.target)) continue;
      const d = Math.hypot(c.x - o.x, c.y - o.y);
      // Сам офицер идёт только к тому, кто стоит (не бежит на свой пост), и от места далеко не уходит.
      if (!comes && (d > R.visit || c.moveSpeed > 20 || Math.hypot(c.x - r.at.x, c.y - r.at.y) > R.visit * 1.5)) continue;
      const v = d - (cur === 'scene' && b.sceneRole === 'investigate' ? R.call : 0) + (comes ? 0 : 60);
      if (v < bs) {
        bs = v;
        best = { c, visit: !comes };
      }
    }
    // Рядом никого, а охрана — была с ним: спросит её.
    return best ?? (r.guard?.fit && !r.heard.has(r.guard) && r.heard.size === 0 && Math.hypot(r.guard.x - o.x, r.guard.y - o.y) < R.call ? { c: r.guard, visit: true } : null);
  }

  to(r: Review, phase: ReviewPhase): void {
    r.phase = phase;
    r.t = this.now;
  }

  /** Ход офицера (состояние review CpBrain). */
  step(b: CpBrain, r: Review, dt: number): void {
    const R = HQ.review;
    const L = HQ.lines;
    const { ctx, now } = this;
    const o = b.self;
    const rng = this.hq.rng;
    const d = Math.hypot(o.x - r.at.x, o.y - r.at.y);
    switch (r.phase) {
      case 'call':
        this.to(r, 'go');
        break;
      case 'go':
      case 'wait': {
        const loud = this.loud(r);
        // Ещё стреляют: ближе stay px не подходит, ждёт в стороне.
        if (loud && d < R.stay) {
          if (r.phase !== 'wait') {
            this.to(r, 'wait');
            r.look = Math.atan2(r.at.y - o.y, r.at.x - o.x);
          }
          b.mover.stop();
          turnTowards(o, r.look, dt, 3);
          ctx.sceneWork.act(o, 'radio');
          break;
        }
        if (r.phase === 'wait') this.to(r, 'go');
        if (d < R.arrive || (b.mover.status === 'arrived' && d < R.arrive * 3)) {
          b.mover.stop();
          this.stats.arrived++;
          this.to(r, 'hear');
          break;
        }
        b.mover.speed = d > R.run ? LAW.cpRunSpeed : R.speed;
        b.goToPoint(r.at, dt, 1.5);
        break;
      }
      case 'hear':
        this.listen(b, r, dt);
        break;
      case 'think':
        b.mover.stop();
        ctx.sceneWork.act(o, now - r.t < R.think / 2 ? 'think' : 'radio');
        if (now - r.t >= R.think) this.decide(r, o);
        break;
      case 'hold':
        // Командует розыском с места: рация, блокнот, взгляд по сторонам; пора — слушает ещё раз и решает снова.
        if (d > R.visit / 2) {
          b.mover.speed = R.speed;
          b.goToPoint(r.at, dt, 1.5);
          break;
        }
        b.mover.stop();
        turnTowards(o, r.look, dt, 2);
        if (rng.chance(dt * 0.25)) r.look = rng.range(0, Math.PI * 2);
        ctx.sceneWork.act(o, Math.floor((now - r.t) / 6) % 3 === 1 ? 'radio' : Math.floor((now - r.t) / 6) % 3 === 2 ? 'note' : 'look');
        if (now >= r.again) {
          r.heard.clear();
          o.say(rng.pick(L.think), now, 1.5);
          this.to(r, 'hear');
        }
        break;
    }
  }

  /** Доклады: зовёт или подходит сам, слушает по реплике, записывает; все сказали — думает. */
  private listen(b: CpBrain, r: Review, dt: number): void {
    const R = HQ.review;
    const L = HQ.lines;
    const { ctx, now } = this;
    const o = b.self;
    const rng = this.hq.rng;
    const c = r.teller;
    if (!c) {
      const q = r.heard.size < R.hear ? this.teller(r, o) : null;
      if (!q) {
        // Никого рядом — осмотрелся сам.
        if (r.heard.size === 0 && now - r.t < R.look) {
          if (!r.said.has('alone')) {
            r.said.add('alone');
            o.say(rng.pick(L.alone), now, 2.2);
            r.look = rng.range(0, Math.PI * 2);
          }
          b.mover.stop();
          turnTowards(o, r.look, dt, 2);
          ctx.sceneWork.act(o, 'look');
          return;
        }
        this.to(r, 'think');
        return;
      }
      o.say(rng.pick(r.heard.size ? L.ask : L.arrive), now, 2.2);
      r.teller = q.c;
      r.visit = q.visit;
      r.tellAt = now;
      r.lines = null;
      if (!q.visit) (q.c.brain as CpBrain).assignReport(o, now + R.come + R.line * 4);
      return;
    }
    const cb = c.brain;
    const d = Math.hypot(c.x - o.x, c.y - o.y);
    const lost = !c.fit || !(cb instanceof CpBrain) || cb.gunner.target || cb.target || (!r.visit && cb.reportTo !== o) || (r.visit && d > R.visit * 1.5);
    if (lost || (!r.lines && now - r.tellAt > R.come)) {
      r.heard.add(c);
      this.dismiss(r);
      return;
    }
    if (!r.lines && d > R.talk + 8) {
      if (r.visit) {
        b.mover.speed = R.speed;
        b.goToPoint(c, dt, 0.8);
      } else {
        b.mover.stop();
        faceTowards(o, c.x, c.y, dt);
      }
      return;
    }
    b.mover.stop();
    faceTowards(o, c.x, c.y, dt);
    ctx.sceneWork.act(o, 'note');
    if (!r.lines) {
      r.lines = this.facts(r, R.facts);
      if (!r.lines.length) r.lines = [rng.pick(L.nothing)];
      r.lineAt = now + 0.6;
      this.stats.heard++;
    }
    if (now < r.lineAt) return;
    const line = r.lines.shift();
    if (line) {
      c.say(line, now, R.line);
      o.nodAt = now + R.line * 0.6;
      r.lineAt = now + R.line;
      return;
    }
    o.say(rng.pick(L.ack), now, 1.2);
    r.heard.add(c);
    this.dismiss(r);
  }

  // ───────────────────────────── раз в разбор ─────────────────────────────

  update(now: number, red: boolean): void {
    if (red !== this.red) {
      this.red = red;
      // Красный код — не до докладов; отбой — тихие участки гаснут разом.
      if (red) for (const r of [...this.list]) this.close(r, false);
      else this.peaceAt = now;
      this.calming.clear();
    }
    if (!red) {
      for (const r of [...this.list]) this.tick(r, now);
      this.mine.judge();
      if (now - this.peaceAt > HQ.calm.warLeft) this.scan();
    }
    this.calm(now, red);
  }

  /** Новые красные участки (и любые цветные, где убит сотрудник): соседний — в ту же проверку. */
  private scan(): void {
    const R = HQ.review;
    const { sectors } = this.ctx;
    const g = sectors.grid;
    for (let s = 0; s < g.count; s++) {
      const lv = sectors.levelOf(s);
      if (lv === 0 || (lv < R.from && sectors.reasonOf(s) !== 'officer') || this.of(s)) continue;
      const a = this.hq.affairAt(s);
      const r = (a?.review && !a.review.closed ? a.review : null) ?? this.list.find((q) => q.sectors.size < R.cluster && g.near[s].some((n) => q.sectors.has(n)));
      if (r) {
        r.sectors.add(s);
        if (r.hiding) sectors.pin(s, R.from);
      } else if (this.list.length < R.max) this.create(s, a);
    }
  }

  private tick(r: Review, now: number): void {
    const R = HQ.review;
    const { sectors } = this.ctx;
    // Дело появилось позже цвета (тело нашли, показания дошли).
    if (!r.affair && !r.how) {
      for (const s of r.sectors) {
        const a = this.hq.affairAt(s);
        if (!a || (a.review && !a.review.closed)) continue;
        r.affair = r.about = a;
        a.review = r;
        break;
      }
    }
    // Куда ехать: к последнему событию или туда, где его потом видели, — пока не приехал.
    if (r.phase === 'call' || r.phase === 'go' || r.phase === 'wait') {
      const t = this.sighting(r);
      let q = Infinity;
      if (t) {
        q = now - t.t;
        r.at.x = t.x;
        r.at.y = t.y;
      }
      for (const s of r.sectors) {
        const k = sectors.quietFor(s);
        if (k < q) {
          q = k;
          const p = sectors.placeOf(s);
          r.at.x = p.x;
          r.at.y = p.y;
        }
      }
    }
    // Остыл сам, а дела нет — ехать незачем (кто уже на месте — доведёт).
    const cold = [...r.sectors].every((s) => sectors.levelOf(s) === 0);
    if (cold && !r.affair && (r.phase === 'call' || r.phase === 'go' || r.phase === 'wait')) {
      this.stats.cooled++;
      this.close(r, false);
      return;
    }
    const o = r.officer;
    const ob = o?.brain;
    if (o && (!o.fit || (o.isPlayer ? !this.mine.fits(o) : !(ob instanceof CpBrain) || ob.review !== r))) {
      this.stats.lost++;
      this.dismiss(r);
      if (ob instanceof CpBrain && ob.review === r) ob.review = null;
      r.officer = null;
      r.phase = 'call';
      r.t = r.since = now;
    }
    if (!r.officer && now >= r.t) {
      const c = this.pick(r);
      if (c) this.send(r, c);
      else r.t = now + 3;
    }
    // Никто не доехал: тихо — штаб решает по докладам, «здесь» — решит снова позже.
    const far = r.phase === 'call' || r.phase === 'go' || r.phase === 'wait';
    if (far && now - r.since > (r.officer ? R.wait * 2 : R.wait) && this.quiet(r) > R.quiet && now >= r.again) {
      const ofc = r.officer;
      const phase = r.phase;
      this.decide(r, null);
      if (!r.closed && ofc) r.phase = phase;
    }
  }

  /** Спокойные участки: тихо и рядом есть наряд — докладывает «чисто», цвет снимают; в красный код так закрывают и красные. */
  private calm(now: number, red: boolean): void {
    const C = HQ.calm;
    const { ctx } = this;
    const { sectors } = ctx;
    if (!sectors.anyLit) return;
    const peace = !red && now - this.peaceAt < C.peace;
    const need = red ? C.war : peace ? C.warLeft : C.quiet;
    const g = sectors.grid;
    for (let s = 0; s < g.count; s++) {
      const lv = sectors.levelOf(s);
      if (lv === 0 || sectors.quietFor(s) < need) {
        this.calming.delete(s);
        continue;
      }
      if (peace) {
        this.stats.war++;
        sectors.quench(s);
        continue;
      }
      if (this.of(s) || (!red && (lv >= HQ.review.from || sectors.reasonOf(s) === 'officer' || this.hq.affairAt(s)))) continue;
      const due = this.calming.get(s);
      if (due !== undefined) {
        if (now < due) continue;
        this.calming.delete(s);
        this.stats[red ? 'war' : 'calm']++;
        sectors.quench(s);
        continue;
      }
      const u = this.unit(s);
      if (!u) continue;
      this.calming.set(s, now + C.settle);
      if (red) continue;
      u.say(this.hq.rng.pick(HQ.lines.calm), now, 2.2);
      ctx.sceneWork.act(u, 'radio', false, 1.8);
    }
  }

  /** Наряд на участке или рядом с местом события, который может доложить. */
  private unit(s: number): Character | null {
    const { ctx } = this;
    const p = ctx.sectors.placeOf(s);
    const g = ctx.sectors.grid;
    for (const c of ctx.entities.near(p.x, p.y, HQ.calm.near, near)) {
      const b = c.brain;
      if (!c.fit || c.isPlayer || c.faction !== 'cp' || !(b instanceof CpBrain) || b.gunner.target || b.target || b.fsm.current === 'fight' || b.fsm.current === 'retreat') continue;
      const k = ctx.sectors.sectorAt(c.x, c.y);
      if (k === s || (k >= 0 && g.near[s].includes(k)) || Math.hypot(c.x - p.x, c.y - p.y) < HQ.calm.near / 2) return c;
    }
    return null;
  }
}
