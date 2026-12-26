/** Описание системы — docs/headquarters.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import type { Rng } from '../core/rng';
import { HQ } from '../config/headquarters';
import { RADIO } from '../config/radio';
import { SEARCH } from '../config/search';
import { WEAPONS, type WeaponClass } from '../config/items';
import { CP_UNIT, FACTIONS, cpUnit } from '../config/factions';
import { CpBrain } from '../ai/brains/CpBrain';
import { CitizenBrain } from '../ai/brains/CitizenBrain';
import { createCharacter } from '../entities/factory';
import { whereOf } from '../world/places';
import { fmt } from './Radio';
import { cpKit, equipKit, poiWorld } from './Population';
import { roleHp } from './Roster';
import { Beats } from './Beats';
import { Deployment } from './Deployment';
import { districtOf, gatesOf, hopsBetween, type Gate } from './District';
import { OfficerReviews, type Review } from './OfficerReview';
import type { Corpse } from './CombatSystem';
import type { Case } from './Suspects';
import type { Evidence } from './Casework';
import type { CombTask, Team } from './Response';
import { LAW, type Violation } from '../config/law';
import { wantedLevel } from './LawSystem';

/**
 * open — убийство, работает место преступления; lock — район закрыт: посты, патрули, поиск (за сотрудников — спецназ); watch — посты
 * сняты, патрули ещё ходят; cold — ищут по ориентировке, ждут, не повторится ли; closed — убийца убит или взят.
 */
export type Stage = 'open' | 'lock' | 'watch' | 'cold' | 'closed';

/** Что стало с убийцей: '' — на воле, dead — умер, но ВС этого не знают, down — убит, и они знают, taken — под стражей. */
type Fate = '' | 'dead' | 'down' | 'taken';

/** Эпизод дела: один убитый — кто, где, когда, чем; почерк ствола — когда следователь поднял гильзу. */
export interface Episode {
  pid: number;
  name: string;
  cop: boolean;
  x: number;
  y: number;
  /** Участок улицы (systems/Sectors). */
  s: number;
  /** Когда погиб и когда об этом узнали ВС. */
  at: number;
  known: number;
  weapon: WeaponClass | null;
  serial: number | null;
  /** Кто на самом деле: ВС этого не знают — по нему судят только, убит ли он, взят ли и видят ли его. */
  actor: Character | null;
  /** Дело Suspects с показаниями (null — свидетелей нет). */
  cs: Case | null;
  fate: Fate;
}

/** Место человека на посту. */
export interface PostSpot {
  pos: Vec2;
  face: number;
  holder: Character | null;
}

/** Пост на выходе района (или у люка). */
export interface DistrictPost {
  gate: Gate;
  hatch: boolean;
  spots: PostSpot[];
  /** Конусы на проходе уже ставят или поставили. */
  coned?: boolean;
}

/** След: где и когда убийцу видели последний раз (или где он убил), куда шёл. */
export interface Trail {
  x: number;
  y: number;
  t: number;
  dir: number | null;
  how: 'crime' | 'seen' | 'tip';
}

/** Дело штаба: убийства, которые он считает делом одних рук. */
export interface Affair {
  id: number;
  no: number;
  list: Episode[];
  /** 0 — одно убийство, 1 — похоже, одна рука, 2 — доказано (ствол, личность). */
  link: 0 | 1 | 2;
  stage: Stage;
  /** Убито двое сотрудников и больше: спецназ, район шире, ищут дольше. */
  storm: boolean;
  /** Новый эпизод ещё не разобран штабом. */
  dirty: boolean;
  trail: Trail;
  /** Где ищут: последнее убийство, а видели далеко от него — там, где видели (обновляет shape). */
  at: Vec2;
  district: Set<number>;
  posts: DistrictPost[];
  /** Сколько постов уже стоит; когда кольцо закрылось (−1 — ещё нет). */
  manned: number;
  ringAt: number;
  lockedAt: number;
  watchUntil: number;
  patrols: Set<Character>;
  /** Сколько человек резерва уже подняли по этому делу. */
  drafted: number;
  /** Дома, которые проверил или проверяет спецназ. */
  houses: Set<number>;
  stormAt: number;
  searchAt: number;
  review: Review | null;
}

/** Патрульный резерва: откуда вышел, отпущен ли домой и когда. */
interface Reservist {
  home: Vec2;
  back: number;
}

const near: Character[] = [];
/** Тяжкие статьи: взят по ним — взят за это. */
const VIOLENT: ReadonlySet<string> = new Set(['murder', 'assault', 'attackCp', 'rebel']);

/**
 * Штаб розыска — общий мозг ВС. Раньше каждая система отвечала на своё: участок улицы краснел и остывал сам, поиск шёл 160 с, посты вставали
 * по большим кварталам, спецназ ехал, только пока убийцу кто-то видит, а напавшего на ВС узнавали с первого взгляда всегда и везде.
 * Теперь штаб собирает то, что ВС знают на самом деле, и ведёт дело целиком:
 * - **связывает убийства**: один ствол по гильзам или опознанный человек — твёрдо; тот же вид оружия рядом — «похоже, одна рука»;
 * - **закрывает район** дела: посты на въездах и выходах, патрули внутри, резерв из казармы, если людей мало;
 * - **за двух убитых сотрудников** шлёт спецназ: место гибели, потом дом за домом;
 * - **красный участок** закрывает офицер, приняв доклад (systems/OfficerReview): отбой — или «он ещё здесь»;
 * - **потеряли из виду** — больше не «враг с первого взгляда»: его надо узнать в лицо, а сменил одежду — вблизи.
 */
export class Headquarters {
  enabled = true;
  /** Меняется, когда район закрыли, обвели заново или открыли (карта перерисовывает слой). */
  version = 0;
  readonly rng: Rng;
  readonly affairs: Affair[] = [];
  readonly reviews: OfficerReviews;
  readonly stats = { affairs: 0, soft: 0, hard: 0, split: 0, locks: 0, storms: 0, swat: 0, posts: 0, rings: 0, patrols: 0, reserve: 0, borrowed: 0, lent: 0, shifts: 0, returned: 0, lost: 0, known: 0, bags: 0, closed: 0, raids: 0 };
  private nextId = 1;
  private left = 0;
  private red = false;
  /** Красные коды (время закона): убитые в них — война, а не дела. */
  private readonly wars: { from: number; to: number }[] = [];
  /** Виновный → его дело (на этот разбор). */
  private readonly byActor = new Map<Character, Affair>();
  /** Врага видели последний раз; как он тогда выглядел (верх и головной убор). */
  private readonly seen = new Map<Character, number>();
  private readonly looks = new Map<Character, string>();
  private readonly holders = new Map<Character, PostSpot>();
  private readonly crew = new Map<Character, Reservist>();
  /** Когда патрули района были на участке. */
  private readonly walked = new Map<number, number>();
  /** Группа спецназа → сколько заданий и домов ей дали. */
  private readonly combs = new Map<Team, { n: number; houses: number }>();
  private readonly aired = new Map<string, number>();
  /** Игроку уже сказали, что район закрыт (дело → когда). */
  private readonly told = new Map<Affair, number>();

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x57ab);
    this.reviews = new OfficerReviews(ctx, this);
    ctx.combat.deathListeners.push((c, killer) => this.onDeath(c, killer));
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  /** Ведёт ли штаб дела сейчас (красный код — война, не до следствия). */
  private get active(): boolean {
    return this.enabled && this.ctx.war.code !== 'red';
  }

  /** Где это — словами. */
  where(x: number, y: number): string {
    return whereOf(this.ctx.map.zoneAtWorld(x, y));
  }

  // ───────────────────────────── что узнали ВС ─────────────────────────────

  /** Погиб: сотрудника видел его визор — эпизод сразу; погиб сам убийца — кто его положил и знают ли об этом ВС. */
  private onDeath(c: Character, killer: Character | null): void {
    if (!this.enabled) return;
    const police = !!killer && FACTIONS[killer.faction].authority;
    for (const a of this.affairs) for (const e of a.list) if (e.actor === c && !e.fate) e.fate = police ? 'down' : 'dead';
    this.seen.delete(c);
    this.looks.delete(c);
    if (!FACTIONS[c.faction].authority || !killer || killer === c || police) return;
    const w = killer.weapon ? WEAPONS[killer.weapon].class : null;
    this.victim({ pid: c.pid, name: c.name, cop: true, x: c.x, y: c.y, at: this.now, weapon: w, actor: killer, cs: null });
  }

  /** Тело заметили ВС (WarSystem.noteBody, bodyReported): убитый — эпизод; это сам убийца — он больше не в розыске. */
  body(k: Corpse): void {
    if (!this.enabled) return;
    for (const a of this.affairs) for (const e of a.list) if (e.fate === 'dead' && e.actor?.pid === k.pid) e.fate = 'down';
    const killer = k.killer;
    // Убит самим Протекторатом или умер сам — не дело; враг в форме сопротивления — тоже.
    if (!killer || FACTIONS[killer.faction].authority || k.faction === 'rebel') return;
    const cs = this.ctx.suspects.knownCaseOf(killer);
    this.victim({
      pid: k.pid, name: k.name, cop: FACTIONS[k.faction].authority, x: k.x, y: k.y, at: this.now - Math.max(0, this.ctx.combat.now - k.t),
      weapon: k.weapon ?? null, actor: killer, cs: cs?.dead?.some((d) => d.pid === k.pid) ? cs : null,
    });
  }

  /** ВС узнали о преступлении (показания, видели сами): каждый убитый по делу — эпизод, сведения о виновном — след. */
  crime(cs: Case): void {
    if (!this.active) return;
    for (const d of cs.dead ?? []) {
      const k = this.ctx.combat.corpses.find((q) => q.pid === d.pid);
      this.victim({
        pid: d.pid, name: k?.name ?? cs.victims[cs.victims.length - 1] ?? 'неизвестный', cop: false, x: d.x, y: d.y,
        at: k ? this.now - Math.max(0, this.ctx.combat.now - k.t) : cs.at, weapon: k?.weapon ?? cs.weapon, actor: cs.actor, cs,
      });
    }
    const a = this.affairs.find((q) => q.stage !== 'closed' && q.list.some((e) => e.cs === cs));
    if (a) this.trace(a, cs.lastX, cs.lastY, cs.at, cs.dir, cs.seenByCp ? 'seen' : 'tip');
  }

  /** Следователь собрал улики (Casework.collect): почерк ствола — эпизодам, чьи гильзы он нашёл; сверить с другими делами. */
  evidence(list: readonly Evidence[]): void {
    if (!this.active) return;
    for (const v of list) {
      if (!v.found || v.kind !== 'casing' || v.of === undefined || v.serial === undefined) continue;
      for (const a of [...this.affairs]) {
        const e = a.list.find((q) => q.pid === v.of && q.serial === null && Math.abs(q.at - v.t) < 60);
        if (!e) continue;
        e.serial = v.serial;
        this.ballistics(a, e);
        break;
      }
    }
  }

  /** Убитый: новый эпизод (или новые сведения о прежнем) — и поиск связи с другими делами. */
  private victim(v: Omit<Episode, 's' | 'known' | 'serial' | 'fate'>): void {
    const { ctx, now } = this;
    if (!this.active || !ctx.war.inCity(v.x, v.y) || this.wars.some((w) => v.at >= w.from && v.at <= w.to)) return;
    const s = ctx.sectors.sectorAt(v.x, v.y);
    if (s < 0) return;
    for (const a of this.affairs) {
      const e = a.list.find((q) => q.pid === v.pid && Math.abs(q.at - v.at) < 60);
      if (!e) continue;
      const more = (!e.weapon && !!v.weapon) || (!e.cs && !!v.cs);
      e.weapon ??= v.weapon;
      e.cs ??= v.cs;
      if (more) this.join(a, e);
      return;
    }
    const e: Episode = { ...v, s, known: now, serial: null, fate: '' };
    // Убийцу убили раньше, чем нашли тело (своя банда, ВС в той же перестрелке).
    if (e.actor && !e.actor.alive) e.fate = 'dead';
    const a: Affair = {
      id: this.nextId, no: this.nextId, list: [e], link: 0, stage: 'open', storm: false, dirty: true, trail: { x: e.x, y: e.y, t: e.at, dir: null, how: 'crime' },
      ...this.blank(),
    };
    this.nextId++;
    this.affairs.push(a);
    this.stats.affairs++;
    this.join(a, e);
    while (this.affairs.length > HQ.link.max) {
      const k = this.affairs.findIndex((q) => q.stage !== 'lock');
      if (k < 0) break;
      this.drop(this.affairs[k]);
    }
  }

  /** Дело, по которому ещё ничего не предприняли. */
  private blank(): Pick<Affair, 'at' | 'district' | 'posts' | 'manned' | 'ringAt' | 'lockedAt' | 'watchUntil' | 'patrols' | 'drafted' | 'houses' | 'stormAt' | 'searchAt' | 'review'> {
    return { at: { x: 0, y: 0 }, district: new Set(), posts: [], manned: 0, ringAt: -1, lockedAt: -1, watchUntil: 0, patrols: new Set(), drafted: 0, houses: new Set(), stormAt: -1, searchAt: 0, review: null };
  }

  // ───────────────────────────── связь убийств ─────────────────────────────

  /** Связаны ли два эпизода: 2 — доказано, 1 — похоже, −1 — точно нет (разные стволы), 0 — не видно. */
  private bond(e: Episode, p: Episode): number {
    const L = HQ.link;
    if (e.serial !== null && p.serial !== null) {
      if (e.serial === p.serial) return 2;
      if (e.weapon === p.weapon) return -1;
    }
    // Оба убийства — по одному делу с показаниями: приметы те же, а опознали — тот же человек.
    if (e.cs && e.cs === p.cs) return e.cs.named || e.cs.seenByCp ? 2 : 1;
    const dt = Math.abs(e.at - p.at);
    if (dt > L.within || hopsBetween(this.ctx.sectors.grid, e.s, p.s, L.hops) < 0) return 0;
    if (e.weapon && e.weapon === p.weapon) return 1;
    // Двое наших рядом почти сразу — один бой.
    return e.cop && p.cop && dt < 90 ? 1 : 0;
  }

  /** Новый эпизод e дела a (или новые сведения о нём): нашлась связь с другим делом — дела объединяют под старшим номером. */
  private join(a: Affair, e: Episode): void {
    let best: Affair | null = null;
    let bond = 0;
    for (const b of this.affairs) {
      if (b === a || b.stage === 'closed') continue;
      let k = 0;
      for (const p of b.list) {
        const q = this.bond(e, p);
        if (q < 0) {
          k = -1;
          break;
        }
        k = Math.max(k, q);
      }
      if (k > bond) {
        bond = k;
        best = b;
      }
    }
    if (!best) return;
    this.unite(best, a, bond as 1 | 2);
  }

  /** Дела a и b — одно: остаётся старшее, младшее вливается. */
  private unite(a0: Affair, b0: Affair, bond: 1 | 2): void {
    const [a, b] = a0.id < b0.id ? [a0, b0] : [b0, a0];
    const last = b.list[b.list.length - 1];
    const fresh = a.list.length < 2;
    a.list.push(...b.list);
    a.list.sort((x, y) => x.at - y.at);
    a.link = Math.max(a.link, b.link, bond) as 1 | 2;
    a.dirty = true;
    if (b.trail.t > a.trail.t) a.trail = b.trail;
    if (b.stage === 'lock') this.lift(b, 'cold', false);
    if (b.review && !b.review.closed) {
      if (a.review && !a.review.closed) this.reviews.merge(a.review, b.review);
      else {
        a.review = b.review;
        a.review.affair = a.review.about = a;
      }
    }
    this.affairs.splice(this.affairs.indexOf(b), 1);
    this.told.delete(b);
    const e = [...a.list].sort((x, y) => y.known - x.known)[0] ?? last;
    const vars = { where: this.where(e.x, e.y), what: this.what(e.weapon), no: a.no, n: a.list.length };
    if (bond === 2) {
      this.stats.hard++;
      this.say(`hard${a.no}:${a.list.length}`, fmt(this.rng.pick(HQ.lines.hard), vars), 3);
    } else {
      this.stats.soft++;
      this.say(`soft${a.no}:${a.list.length}`, fmt(this.rng.pick(fresh ? HQ.lines.soft : HQ.lines.softMore), vars), 3);
    }
  }

  /** Гильза эпизода e дошла до экспертизы: тот же ствол — связь доказана; другой — эпизод уходит в отдельное дело. */
  private ballistics(a: Affair, e: Episode): void {
    // Чужое дело с тем же почерком — где бы и когда ни стреляли.
    const twin = this.affairs.find((b) => b !== a && b.stage !== 'closed' && b.list.some((p) => p.serial === e.serial));
    if (twin) {
      this.unite(twin, a, 2);
      return;
    }
    const rest = a.list.filter((p) => p !== e);
    if (!rest.length || a.link === 0) return;
    if (rest.some((p) => p.serial === e.serial)) {
      if (a.link === 2) return;
      a.link = 2;
      this.stats.hard++;
      this.say(`hard${a.no}`, fmt(this.rng.pick(HQ.lines.hard), { where: this.where(e.x, e.y), no: a.no, n: a.list.length }), 3);
      return;
    }
    // Связали только по виду оружия, а ствол другой, и ни с кем больше ничего общего нет.
    if (a.link === 2 || rest.some((p) => this.bond(e, p) > 0) || !rest.some((p) => this.bond(e, p) < 0)) return;
    a.list = rest;
    if (rest.length === 1) a.link = 0;
    const b: Affair = {
      ...a, id: this.nextId, no: this.nextId, list: [e], link: 0, stage: 'open', storm: false, dirty: false, trail: { x: e.x, y: e.y, t: e.at, dir: null, how: 'crime' },
      ...this.blank(),
    };
    this.nextId++;
    this.affairs.push(b);
    this.stats.split++;
    this.say(`split${b.no}`, fmt(this.rng.pick(HQ.lines.split), { where: this.where(e.x, e.y), no: b.no }), 2);
  }

  private what(w: WeaponClass | null): string {
    return (w && RADIO.suspect.weapons[w]) || HQ.lines.unknown;
  }

  /** Свежие сведения о виновном: где и когда. */
  private trace(a: Affair, x: number, y: number, t: number, dir: number | null, how: Trail['how']): void {
    if (t < a.trail.t) return;
    a.trail = { x, y, t, dir: dir ?? (how === 'seen' ? null : a.trail.dir), how };
  }

  // ───────────────────────────── виновные: видят, потеряли, узнали ─────────────────────────────

  /** Все ли убийцы дела обезврежены — и ВС это знают: down — убиты, taken — взяты; null — кто-то на воле. */
  settled(a: Affair): 'down' | 'taken' | null {
    let how: 'down' | 'taken' = 'down';
    for (const e of a.list) {
      if (e.fate === 'taken') how = 'taken';
      else if (e.fate !== 'down') return null;
    }
    return how;
  }

  /** Кто из виновных на воле (последний по времени). */
  culprit(a: Affair): Episode | null {
    for (let i = a.list.length - 1; i >= 0; i--) if (a.list[i].actor && !a.list[i].fate) return a.list[i];
    return null;
  }

  /** Известен ли ВС убийца эпизода: видел визор погибшего сотрудника, есть показания или его опознали. */
  private identified(e: Episode): boolean {
    return e.cop || !!e.cs?.known;
  }

  /** Кто из Протектората сейчас видит человека; aimed — или уже ведёт по нему огонь (целится и туда, где его уже не видно). */
  private eyes(c: Character, aimed = true): Character | null {
    for (const u of this.ctx.entities.near(c.x, c.y, HQ.lose.sight, near)) {
      if (u === c || !u.alive || u.downed || u.isPlayer || !FACTIONS[u.faction].authority) continue;
      if ((aimed && u.brain instanceof CpBrain && u.brain.gunner.target === c) || this.ctx.law.canSee(u, c)) return u;
    }
    return null;
  }

  /** Видит ли его сейчас кто-то из Протектората (индикатор игрока, HeatMeter). */
  watched(c: Character): boolean {
    return this.eyes(c, false) !== null;
  }

  private outfit(c: Character): string {
    return this.ctx.suspects.outfitOf(c);
  }

  /** Убитых сотрудников за ним больше не числят (розыск снят, новый персонаж): дела остаются, виновник в них неизвестен. */
  forget(c: Character): void {
    for (const a of this.affairs) for (const e of a.list) if (e.actor === c) e.actor = null;
    this.byActor.delete(c);
    this.seen.delete(c);
    this.looks.delete(c);
  }

  /** Опознан по делу (Suspects.identify): в ориентировке — то, что было на нём в миг преступления. Видели сами — вернее. */
  wore(c: Character, outfit: string): void {
    if (this.enabled && outfit && !this.looks.has(c)) this.looks.set(c, outfit);
  }

  /** Раз в разбор: кого из врагов видят — след свежий; не видят HQ.lose.after с — потеряли. Взятых — отметить. */
  private observe(now: number): void {
    const { ctx } = this;
    this.byActor.clear();
    for (const a of this.affairs) {
      if (a.stage === 'closed') continue;
      for (const e of a.list) {
        const c = e.actor;
        if (!c || e.fate === 'dead' || e.fate === 'down') continue;
        const ph = c.law.phase;
        const held = ph === 'cuffed' || ph === 'entering' || ph === 'jailed';
        if (held && !e.fate && (c.hostile || VIOLENT.has(c.law.reason ?? '') || VIOLENT.has(c.law.wantedFor ?? ''))) e.fate = 'taken';
        // Сбежал из-под стражи — снова на воле.
        else if (!held && e.fate === 'taken' && ph === 'none') e.fate = '';
        this.byActor.set(c, a);
        // Свидетель сдвинул поиск (Search) — это тоже след.
        const op = ctx.search.of(c);
        if (op && op.t0 > a.trail.t && ctx.war.inCity(op.x, op.y)) this.trace(a, op.x, op.y, op.t0, op.heading, 'tip');
      }
    }
    for (const c of ctx.entities.list) {
      if (!c.alive || !c.hostile || FACTIONS[c.faction].authority || (c.faction === 'rebel' && !c.disguised)) continue;
      const a = this.byActor.get(c) ?? null;
      // Во что одет, знают, только если видят: целящийся в угол, за которым он скрылся, новой одежды не разглядит.
      const plain = this.eyes(c, false);
      if (plain || (!c.isPlayer && this.eyes(c))) {
        this.seen.set(c, now);
        if (plain || !this.looks.has(c)) this.looks.set(c, this.outfit(c));
        if (a) this.trace(a, c.x, c.y, now, Math.hypot(c.vx, c.vy) > 10 ? Math.atan2(c.vy, c.vx) : null, 'seen');
        continue;
      }
      const t = this.seen.get(c);
      if (t === undefined) {
        // Стал врагом только что: видел его хотя бы тот, на кого он напал.
        this.seen.set(c, now);
        this.looks.set(c, this.outfit(c));
        continue;
      }
      const calm = ctx.combat.now;
      const wait = this.faceMul(c) < 1 ? HQ.lose.dressed : HQ.lose.after;
      if (now - t < wait || calm - c.lastFired < wait || c.law.phase !== 'none' || c.downed || !(c.isPlayer || c.brain instanceof CitizenBrain)) continue;
      this.lost(c);
    }
    for (const c of this.seen.keys()) if (!c.alive || !c.hostile) this.seen.delete(c);
    for (const c of this.looks.keys()) if (!c.alive || (!c.hostile && !c.law.wanted)) this.looks.delete(c);
  }

  /** Потеряли из виду: огонь с первого взгляда снят, дальше — розыск по ориентировке: его ещё надо узнать. */
  private lost(c: Character): void {
    const { ctx } = this;
    c.hostile = false;
    if (!c.law.wanted) ctx.law.declare(c, 'attackCp');
    ctx.war.operatives.delete(c);
    ctx.war.lastKnown.delete(c);
    this.seen.delete(c);
    this.stats.lost++;
    if (c.isPlayer) ctx.bus.emit('log', { text: this.faceMul(c) < 1 ? HQ.lines.you.dressed : HQ.lines.you.lost, kind: 'law', you: true });
  }

  /** Во сколько раз ближе узнают в лицо (LawSystem.observe): одет не так, как в ориентировке, — вблизи. */
  faceMul(c: Character): number {
    if (!this.enabled) return 1;
    const l = this.looks.get(c);
    return l !== undefined && l !== this.outfit(c) ? HQ.lose.changed : 1;
  }

  /**
   * Сотрудник u заметил нарушителя o (CpBrain.lookAround, нарушение v): это убийца сотрудника в розыске, и ствол у него в руках — враг сразу,
   * операция и поиск. Без ствола — «стоять», как всех; переоделся — издалека это просто вооружённый, в лицо узнают вблизи (faceMul).
   * true — враг, дальше дело боя.
   */
  known(u: Character, o: Character, v: Violation): boolean {
    if (o.hostile || !o.weapon || WEAPONS[o.weapon].mode === 'melee' || !o.law.wanted || o.law.phase !== 'none' || (v !== 'wanted' && v !== 'weapon')) return false;
    const a = this.byActor.get(o);
    if (!a || !a.list.some((e) => e.cop && e.actor === o)) return false;
    const mul = this.faceMul(o);
    if (mul < 1 && Math.hypot(u.x - o.x, u.y - o.y) > LAW.wanted.face[wantedLevel(o) - 1] * mul) return false;
    const { ctx, now } = this;
    o.hostile = true;
    this.seen.set(o, now);
    this.looks.set(o, this.outfit(o));
    this.stats.known++;
    u.say(this.rng.pick(HQ.lines.known), now, 2);
    ctx.radio.opLine(u, fmt(this.rng.pick(HQ.lines.knownRadio), { unit: u.name, where: this.where(o.x, o.y) }), 4);
    ctx.war.operatives.add(o);
    ctx.war.lastKnown.set(o, { x: o.x, y: o.y });
    ctx.response.officerDown(o);
    this.trace(a, o.x, o.y, now, null, 'seen');
    if (a.stage !== 'lock') this.lock(a, a.storm ? 'storm' : 'officer');
    return true;
  }

  /** Важность поиска человека (Search: мест мало — ищут самых опасных). */
  weigh(c: Character): number {
    const W = HQ.search;
    let w: number = W.base;
    for (const a of this.affairs) if (a.stage !== 'closed') for (const e of a.list) if (e.actor === c && !e.fate) w += e.cop ? W.officer : W.kill;
    if (c.hostile || this.ctx.combat.maxRange(c) > 0) w += W.armed;
    return w;
  }

  // ───────────────────────────── район ─────────────────────────────

  /** Есть ли закрытые районы или районы под усиленными патрулями (карта не рисует пустой слой). */
  get zoned(): boolean {
    return this.enabled && this.affairs.some((a) => a.stage === 'lock' || a.stage === 'watch');
  }

  /** Середина района (подпись на карте). */
  middle(a: Affair): Vec2 {
    const { nav, sectors } = this.ctx;
    const g = sectors.grid;
    let x = 0;
    let y = 0;
    for (const s of a.district) {
      x += nav.worldX(g.center[s]);
      y += nav.worldY(g.center[s]);
    }
    const n = Math.max(1, a.district.size);
    return { x: x / n, y: y / n };
  }

  /**
   * Дело, которое сейчас ведут на участке: убийство на нём, иначе — закрытый район вокруг. Посты сняли или район перенесли (shift) — участок
   * уже ничей: новое событие там — новая проверка.
   */
  affairAt(s: number): Affair | null {
    let zone: Affair | null = null;
    for (const a of this.affairs) {
      const inside = a.stage === 'lock' && a.district.has(s);
      if ((inside || a.stage === 'open') && a.list.some((e) => e.s === s)) return a;
      if (inside) zone ??= a;
    }
    return zone;
  }

  /** Точка внутри района, который штаб закрыл постами (Search и Escalation своих постов там не ставят). */
  holds(x: number, y: number): boolean {
    if (!this.enabled || !this.affairs.some((a) => a.stage === 'lock')) return false;
    const s = this.ctx.sectors.sectorAt(x, y);
    return s >= 0 && this.affairs.some((a) => a.stage === 'lock' && a.posts.length > 0 && a.district.has(s));
  }

  /** Стоит ли сотрудник на посту района. */
  holder(u: Character): boolean {
    return this.holders.has(u);
  }

  /**
   * Бьют наших (Radio.dispatch), а свободных рядом нет: снять с постов района до n ближних патрульных — они бегут на помощь, место займёт
   * другой. Резерв и наряды рекрутов остаются в кольце.
   */
  lend(x: number, y: number, n: number): Character[] {
    if (!this.enabled || n <= 0) return [];
    const list: { c: Character; s: PostSpot; d: number }[] = [];
    for (const [c, s] of this.holders) {
      const b = c.brain;
      if (this.crew.has(c) || !c.fit || !(b instanceof CpBrain) || b.guardPost || b.target || b.gunner.target || b.fsm.current !== 'guard') continue;
      const d = Math.hypot(c.x - x, c.y - y);
      if (d < HQ.posts.lend) list.push({ c, s, d });
    }
    list.sort((p, q) => p.d - q.d);
    const out = list.slice(0, n);
    for (const q of out) this.relieve(q.s);
    this.stats.lent += out.length;
    return out.map((q) => q.c);
  }

  /** Занят только делом штаба (пост района, охрана офицера) — его можно забрать на должность (Staffing) и в заслон у прорванного КПП (WarSystem). */
  spare(u: Character): boolean {
    const b = u.brain;
    if (!this.enabled || !(b instanceof CpBrain)) return false;
    return b.rally ? this.holders.has(u) : this.reviews.guards(u);
  }

  /** Досмотр сумки при проверке документов (LawSystem.frisk): на посту района смотрят почти всех. */
  frisks(c: Character): boolean {
    const h = c.law.handler;
    if (!this.enabled || !h || !this.holders.has(h) || !this.rng.chance(HQ.posts.bag)) return false;
    this.stats.bags++;
    h.say(this.rng.pick(HQ.lines.bag), this.now, 2);
    return true;
  }

  /** Убитых сотрудников по делу за последнее время. */
  cops(a: Affair): number {
    const now = this.now;
    return a.list.filter((e) => e.cop && now - e.at < HQ.storm.window).length;
  }

  /** Закрыть район дела: серия, решение офицера («он здесь») или двое убитых сотрудников. */
  lock(a: Affair, why: 'series' | 'officer' | 'storm'): void {
    const now = this.now;
    const first = a.stage !== 'lock';
    a.stage = 'lock';
    a.dirty = false;
    a.lockedAt = now;
    if (first) this.stats.locks++;
    const f = this.focus(a);
    const vars = { where: this.where(f.x, f.y), no: a.no, n: this.cops(a) };
    if (why === 'storm') {
      a.storm = true;
      a.stormAt = now;
      this.stats.storms++;
      this.say(`storm${a.no}`, fmt(this.rng.pick(f.far ? HQ.lines.spotted : HQ.lines.storm), vars), 4);
    } else if (first) this.say(`lock${a.no}`, fmt(this.rng.pick(HQ.lines.lock), vars), 3);
    this.shape(a);
    // Обвели шире — кольцо закрыто, только когда встанут и на новые выходы.
    if (a.posts.some((p) => !p.spots.some((s) => s.holder))) a.ringAt = -1;
    this.reviews.open(a);
    this.tellPlayer(a, now);
  }

  /** Где искать: у последнего убийства; свежий след далеко от него (far) — там, где видели. */
  private focus(a: Affair): Vec2 & { far: boolean } {
    const e = a.list[a.list.length - 1];
    const t = a.trail;
    const { sectors } = this.ctx;
    const s = sectors.sectorAt(t.x, t.y);
    const far = t.how !== 'crime' && s >= 0 && this.now - t.t < HQ.trail.fresh * 2 && hopsBetween(sectors.grid, e.s, s, HQ.link.hops) < 0;
    return far ? { x: t.x, y: t.y, far } : { x: e.x, y: e.y, far };
  }

  /** Виновного видели только что и уже за кольцом. */
  slipped(a: Affair): boolean {
    const t = a.trail;
    if (a.stage !== 'lock' || t.how === 'crime' || this.now - t.t > HQ.trail.fresh) return false;
    const s = this.ctx.sectors.sectorAt(t.x, t.y);
    return s >= 0 && !a.district.has(s);
  }

  /** Перенести район туда, где видели: посты — на новые выходы, офицер и спецназ — следом. */
  shift(a: Affair): void {
    const t = a.trail;
    this.stats.shifts++;
    a.lockedAt = this.now;
    this.shape(a);
    a.at = { x: t.x, y: t.y };
    a.ringAt = -1;
    // Группы на марше — туда же: первое задание — место, где видели.
    a.houses.clear();
    for (const q of this.teams(a)) this.combs.set(q, { n: 0, houses: 0 });
    this.ctx.response.recomb(a);
    this.reviews.move(a);
    const p = this.ctx.player;
    // В долгой погоне район переносят часто: игроку — не чаще, чем в эфир.
    const said = this.say(`shift${a.no}`, fmt(this.rng.pick(HQ.lines.shift), { where: this.where(t.x, t.y), no: a.no }), 3);
    if (said && p?.alive && this.culprit(a)?.actor === p && !FACTIONS[p.faction].authority) this.ctx.bus.emit('log', { text: HQ.lines.you.shift, kind: 'law', you: true });
  }

  /** Очертить район: участки последних убийств и свежего следа, улицы между ними и вокруг; на выходах — посты. */
  private shape(a: Affair): void {
    const { ctx, now } = this;
    const D = HQ.district;
    const P = HQ.posts;
    const g = ctx.sectors.grid;
    const f = this.focus(a);
    a.at = { x: f.x, y: f.y };
    const ts = ctx.sectors.sectorAt(a.trail.x, a.trail.y);
    const seeds = f.far ? [ts] : [...a.list].reverse().slice(0, 6).map((e) => e.s);
    // След — сразу за последним убийством: в большой серии его участок не должен выпасть за предел district.max.
    if (!f.far && ts >= 0 && now - a.trail.t < HQ.trail.fresh * 2 && hopsBetween(g, seeds[0], ts, HQ.link.hops) > 0) seeds.splice(1, 0, ts);
    a.district = districtOf(g, seeds, a.storm ? D.ringStorm : D.ring, HQ.link.hops, a.storm ? D.maxStorm : D.max);
    const gates = gatesOf(ctx.nav, g, a.district, P.min, P.spacing);
    // Широкие и в ту сторону, куда он уходил, — первыми.
    const score = (q: Gate): number => {
      if (a.trail.dir === null) return q.width;
      return q.width + 5 * Math.cos(Math.atan2(q.y - a.trail.y, q.x - a.trail.x) - a.trail.dir);
    };
    gates.sort((u, v) => score(v) - score(u));
    const want: DistrictPost[] = [];
    const keep = (q: Gate): DistrictPost | undefined => a.posts.find((p) => !p.hatch && Math.hypot(p.gate.x - q.x, p.gate.y - q.y) < 70);
    for (const q of gates.slice(0, a.storm ? P.maxStorm : P.max)) want.push(keep(q) ?? { gate: q, hatch: false, spots: this.spots(q) });
    // Люки внутри района: ушёл под землю — это тоже выход.
    if (a.storm) {
      for (const h of ctx.map.hatches) {
        if (want.length >= P.maxStorm + 2 || !a.district.has(ctx.sectors.sectorAt(h.city.x, h.city.y))) continue;
        const old = a.posts.find((p) => p.hatch && p.gate.x === h.city.x && p.gate.y === h.city.y);
        const n = ctx.nav.nearestWalkable(h.city.x + 34, h.city.y, 3);
        if (!old && n < 0) continue;
        const gate: Gate = { x: h.city.x, y: h.city.y, face: 0, width: 1, from: -1, to: -1 };
        want.push(old ?? { gate, hatch: true, spots: [{ pos: { x: ctx.nav.worldX(n), y: ctx.nav.worldY(n) }, face: Math.PI, holder: null }] });
      }
    }
    for (const p of a.posts) if (!want.includes(p)) this.unpost(p);
    a.posts = want;
    this.version++;
  }

  /** Места на посту: широкому проходу — двое по сторонам, лицом внутрь и наружу, узкому — один сбоку, чтобы не стоять поперёк. */
  private spots(g: Gate): PostSpot[] {
    const { nav } = this.ctx;
    const P = HQ.posts;
    const out: PostSpot[] = [];
    const wide = g.width >= P.narrow;
    for (const side of wide ? [-1, 1] : [1]) {
      const r = wide ? P.apart : 14;
      // Шаг назад от границы: пост стоит внутри района.
      const n = nav.nearestWalkable(g.x - Math.cos(g.face) * 10 - Math.sin(g.face) * side * r, g.y - Math.sin(g.face) * 10 + Math.cos(g.face) * side * r, 3);
      if (n < 0) continue;
      const pos = { x: nav.worldX(n), y: nav.worldY(n) };
      if (out.some((s) => Math.hypot(s.pos.x - pos.x, s.pos.y - pos.y) < 14)) continue;
      out.push({ pos, face: side > 0 ? g.face + Math.PI : g.face, holder: null });
    }
    return out;
  }

  /** Занято ли место: человек жив, на ногах, всё ещё приписан к нему и не увёл кого-то далеко. */
  private manning(s: PostSpot): boolean {
    const c = s.holder;
    if (!c || !c.alive || c.downed || !(c.brain instanceof CpBrain) || c.brain.rally !== s.pos) return false;
    return c.brain.fsm.current !== 'escort' || Math.hypot(c.x - s.pos.x, c.y - s.pos.y) < HQ.posts.away;
  }

  /** Снять пост: конусы собирает тот, кто стоял (лучше патрульный — резервиста ждут в казарме). */
  private unpost(p: DistrictPost): void {
    const men = p.spots.map((s) => s.holder).sort((u, v) => Number(!!u && this.crew.has(u)) - Number(!!v && this.crew.has(v)));
    this.ctx.cordons.strike(p, men.slice(0, 1), this.ctx.war.code === 'red');
    for (const s of p.spots) this.relieve(s);
  }

  /** Постовой пришёл — сужает проход конусами: от края прохода к посту, крайние — вперёд. */
  private cones(p: DistrictPost): void {
    const { ctx } = this;
    if (p.hatch || p.coned || !ctx.cordons.enabled) return;
    const c = p.spots.find((s) => this.manning(s) && Math.hypot(s.holder!.x - s.pos.x, s.holder!.y - s.pos.y) < 40)?.holder;
    const b = c?.brain;
    if (!c || !(b instanceof CpBrain) || b.crew || b.fsm.current !== 'guard') return;
    p.coned = true;
    const g = p.gate;
    const fx = Math.cos(g.face);
    const fy = Math.sin(g.face);
    const out: Vec2[] = [];
    for (const side of [-1, 1]) {
      for (const [r, fwd] of HQ.posts.cones) {
        const x = g.x + fx * fwd - fy * side * r;
        const y = g.y + fy * fwd + fx * side * r;
        if (ctx.nav.nearestWalkable(x, y, 1) >= 0 && !this.solid(x, y)) out.push({ x, y });
      }
    }
    if (!out.length) return;
    const kit = ctx.cordons.cones(p, { x: g.x, y: g.y }, out);
    // Уронили — поправит он же.
    kit.keep = () => p.spots.find((s) => this.manning(s) && (s.holder!.brain as CpBrain).fsm.current === 'guard')?.holder ?? null;
    ctx.cordons.enlist(c, kit);
  }

  private solid(x: number, y: number): boolean {
    const { map } = this.ctx;
    const t = map.tileSize;
    return [-6, 6].some((d) => map.isSolid(Math.floor((x + d) / t), Math.floor(y / t)) || map.isSolid(Math.floor(x / t), Math.floor((y + d) / t)));
  }

  /** Снять человека с места: патрульный — к своей службе, резервист — в казарму. */
  private relieve(s: PostSpot): void {
    const c = s.holder;
    s.holder = null;
    if (!c) return;
    this.holders.delete(c);
    const b = c.brain;
    if (!c.alive || !(b instanceof CpBrain)) return;
    if (b.rally === s.pos) b.releaseCordonPost();
    const r = this.crew.get(c);
    if (r && !r.back) this.sendHome(c, r);
  }

  /** Держит ли этот выход кто-то ещё (пост квартала, оцепление, поиск). */
  private covered(p: Vec2): boolean {
    for (const c of this.ctx.entities.near(p.x, p.y, HQ.posts.covered, near)) {
      const b = c.brain;
      if (c.alive && !c.downed && b instanceof CpBrain && !this.holders.has(c) && (b.rally || (b.guardPost && !b.roving)) && b.fsm.current === 'guard') return true;
    }
    return false;
  }

  /** Кого можно поставить: свободные патрульные (не больше доли share на весь город) и наряды рекрутов на точках. */
  private pool(): Character[] {
    const { ctx } = this;
    const out: Character[] = [];
    let walkers = 0;
    let used = 0;
    for (const c of ctx.entities.list) {
      const b = c.brain;
      if (!c.alive || c.isPlayer || c.faction !== 'cp' || c.downed || !(b instanceof CpBrain) || c.temp || c.law.phase !== 'none') continue;
      if (Deployment.roams(c)) {
        if (b.fsm.current === 'guard' && !b.rally && !b.raidPost && !b.target && b.canReport() && ctx.war.inCity(c.x, c.y)) out.push(c);
        continue;
      }
      if (b.front >= 0 || b.guardPost || c.cadet || (b.duty && b.duty !== 'squad')) continue;
      walkers++;
      if (this.holders.has(c) || this.patrolOf(c)) used++;
      else if (b.canExitPost() && ctx.war.inCity(c.x, c.y)) out.push(c);
    }
    const free = Math.floor(walkers * HQ.posts.share) - used;
    let k = 0;
    return out.filter((c) => Deployment.roams(c) || k++ < free);
  }

  /** Набрать людей на посты: сперва по одному на каждый выход, потом вторых; не хватает — резерв Управы. */
  private staff(a: Affair, now: number): void {
    const P = HQ.posts;
    let budget: number = P.fill;
    let pool: Character[] | null = null;
    const missing: PostSpot[] = [];
    for (let k = 0; k < 2; k++) {
      for (const p of a.posts) {
        const s = p.spots[k];
        if (!s || this.manning(s)) continue;
        if (s.holder) this.relieve(s);
        if (this.covered(s.pos)) continue;
        if (budget <= 0) {
          missing.push(s);
          continue;
        }
        pool ??= this.pool();
        let best = -1;
        // Казарма ближе свободного патрульного — пусть идёт резерв.
        let bd: number = this.crew.size < HQ.reserve.max ? Math.min(P.seek, this.barracksTo(s.pos)) : P.seek;
        for (let i = 0; i < pool.length; i++) {
          const d = Math.hypot(pool[i].x - s.pos.x, pool[i].y - s.pos.y);
          if (d < bd) {
            bd = d;
            best = i;
          }
        }
        if (best < 0) {
          missing.push(s);
          continue;
        }
        budget--;
        this.place(pool.splice(best, 1)[0], s);
      }
    }
    if (missing.length && budget > 0 && now - a.lockedAt >= HQ.reserve.after) {
      const left = this.callReserve(a, missing);
      if (a.storm && left.length) this.borrow(a, left, budget);
    }
    // Кольцо: на каждом выходе кто-то уже стоит.
    let manned = 0;
    for (const p of a.posts) {
      this.cones(p);
      if (p.spots.some((s) => (this.manning(s) && Math.hypot(s.holder!.x - s.pos.x, s.holder!.y - s.pos.y) < 60) || (!s.holder && this.covered(s.pos)))) manned++;
    }
    a.manned = manned;
    if (a.ringAt < 0 && a.posts.length && manned >= Math.ceil(a.posts.length * 0.8)) {
      a.ringAt = now;
      this.stats.rings++;
      this.say(`ring${a.no}`, fmt(this.rng.pick(HQ.lines.posted), { where: this.where(a.at.x, a.at.y), n: manned }), 2);
    }
  }

  private place(c: Character, s: PostSpot): void {
    s.holder = c;
    this.holders.set(c, s);
    (c.brain as CpBrain).assignCordonPost(s.pos, s.face);
    this.stats.posts++;
  }

  // ───────────────────────────── резерв Управы ─────────────────────────────

  /** Убиты сотрудники, а людей нет: снять ближних постовых с дел помельче. */
  private borrow(a: Affair, spots: readonly PostSpot[], n: number): void {
    let from: Affair | null = null;
    for (const s of spots.slice(0, n)) {
      let best: PostSpot | null = null;
      let of: Affair | null = null;
      let bd: number = HQ.posts.seek;
      for (const q of this.affairs) {
        if (q === a || q.storm || q.stage !== 'lock') continue;
        for (const o of q.posts.flatMap((p) => p.spots)) {
          const c = o.holder;
          if (!c || !this.manning(o) || (c.brain as CpBrain).target || (c.brain as CpBrain).fsm.current !== 'guard') continue;
          const d = Math.hypot(c.x - s.pos.x, c.y - s.pos.y);
          if (d < bd) {
            bd = d;
            best = o;
            of = q;
          }
        }
      }
      if (!best) break;
      const c = best.holder!;
      best.holder = null;
      this.holders.delete(c);
      this.place(c, s);
      this.stats.borrowed++;
      from ??= of;
    }
    if (!from) return;
    this.say(`borrow${a.no}`, fmt(this.rng.pick(HQ.lines.borrow), { from: from.no, where: this.where(a.at.x, a.at.y) }), 2);
  }

  /** Поднять из казармы патрульных на пустые места (не больше HQ.reserve.max на город). Возвращает места, на которые людей не хватило. */
  private callReserve(a: Affair, spots: readonly PostSpot[]): PostSpot[] {
    let left = Math.min(HQ.reserve.max - this.crew.size, HQ.reserve.total - a.drafted);
    let n = 0;
    let k = 0;
    for (; k < spots.length; k++) {
      const s = spots[k];
      if (left <= 0) break;
      // Отпущенный, но ещё не дошедший до казармы — разворачивается.
      const back = [...this.crew].find(([c, r]) => r.back > 0 && c.alive && !c.downed && c.brain instanceof CpBrain && !c.brain.target);
      if (back) {
        back[1].back = 0;
        this.place(back[0], s);
        continue;
      }
      const c = this.enlist();
      if (!c) break;
      this.place(c, s);
      left--;
      n++;
    }
    const rest = spots.slice(k);
    if (!n) return rest;
    a.drafted += n;
    this.stats.reserve += n;
    this.say(`reserve${a.no}`, fmt(this.rng.pick(HQ.lines.reserve), { n, where: this.where(a.at.x, a.at.y) }), 2);
    return rest;
  }

  /** Сколько от казармы Управы до места, px (резерв выходит оттуда). */
  private barracksTo(p: Vec2): number {
    const b = poiWorld(this.ctx, 'nexus_gate');
    return b ? Math.hypot(b.x - p.x, b.y - p.y) + HQ.reserve.edge : Infinity;
  }

  /** Патрульный резерва: выходит из казармы Управы (нет её — от ворот), без должности и роли. */
  private enlist(): Character | null {
    const { ctx } = this;
    const beds = ctx.map.poisOf('bunk').length;
    const p = beds ? poiWorld(ctx, 'bunk', this.rng.int(0, beds - 1)) : poiWorld(ctx, 'nexus_gate');
    if (!p) return null;
    const a = ctx.nav.nearestWalkable(p.x + this.rng.range(-20, 20), p.y + this.rng.range(-20, 20), 5);
    if (a < 0) return null;
    const x = ctx.nav.worldX(a);
    const y = ctx.nav.worldY(a);
    const rank = CP_UNIT.pcu3;
    const c = createCharacter(ctx.entities, this.rng, 'cp', x, y, false, rank);
    c.temp = c.reserve = true;
    c.profession = null;
    c.division = cpUnit(rank).group;
    c.law.hasCid = true;
    c.law.wanted = false;
    c.hunger = 100;
    equipKit(c, cpKit(rank), ctx);
    const hp = roleHp('cp', rank, null);
    if (hp) c.maxHealth = c.health = hp;
    ctx.relations.register(c, false);
    c.brain = new CpBrain(c, ctx, { duty: 'post', post: { x, y }, facing: this.rng.range(0, Math.PI * 2) });
    this.crew.set(c, { home: { x, y }, back: 0 });
    return c;
  }

  private sendHome(c: Character, r: Reservist): void {
    r.back = this.now;
    const b = c.brain;
    if (b instanceof CpBrain && b.fsm.current === 'guard') b.mover.stop();
  }

  /** Резерв: погибший — из списка; отстоял и дошёл до казармы (или идёт слишком долго не на глазах у игрока) — сдал смену. */
  private recall(now: number): void {
    const R = HQ.reserve;
    const { ctx } = this;
    for (const [c, r] of this.crew) {
      if (!c.alive) {
        this.crew.delete(c);
        continue;
      }
      const b = c.brain;
      // Пост сняли не через штаб (красный код, бой у Управы) — тоже домой.
      if (!r.back && !this.holders.has(c) && b instanceof CpBrain && !b.rally) this.sendHome(c, r);
      if (!r.back || ctx.war.code === 'red' || c.downed || !(b instanceof CpBrain) || b.target || b.gunner.target || b.rally) continue;
      const home = Math.hypot(c.x - r.home.x, c.y - r.home.y) < R.home;
      const p = ctx.player;
      const far = !p || Math.hypot(p.x - c.x, p.y - c.y) > R.far;
      if (!home && !(now - r.back > R.giveUp && far)) continue;
      this.crew.delete(c);
      this.stats.returned++;
      ctx.entities.remove(c);
      c.alive = false;
    }
  }

  // ───────────────────────────── патрули района ─────────────────────────────

  private patrolOf(u: Character): Affair | null {
    for (const a of this.affairs) if (a.patrols.has(u)) return a;
    return null;
  }

  /** Ходит ли по закрытому району (такого в охрану офицера не берут). */
  patrolling(u: Character): boolean {
    return !!this.patrolOf(u);
  }

  /** Патрули внутри района: n ближайших свободных групп (или одиночек); одного на остальной город всегда оставляют. */
  private patrols(a: Affair): void {
    const P = HQ.patrol;
    for (const u of a.patrols) if (!Beats.walker(u) || u.downed) a.patrols.delete(u);
    const want = a.storm ? P.nStorm : P.n;
    if (a.patrols.size >= want) return;
    const { at } = a;
    const all = this.ctx.entities.list.filter((c) => Beats.walker(c));
    // Убиты сотрудники — патрули берут и с дел помельче.
    const lesser = (q: Affair): boolean => a.storm && !q.storm;
    let free = all.length - 1 - this.affairs.reduce((n, q) => n + (lesser(q) ? 0 : q.patrols.size), 0);
    const cand = all
      .filter((c) => {
        const q = this.patrolOf(c);
        return !q || lesser(q);
      })
      .filter((c) => !this.holders.has(c) && c.brain instanceof CpBrain && c.brain.canRespond(2) && Math.hypot(c.x - at.x, c.y - at.y) < P.seek)
      .sort((u, v) => Math.hypot(u.x - at.x, u.y - at.y) - Math.hypot(v.x - at.x, v.y - at.y));
    for (const u of cand) {
      if (a.patrols.size >= want || free <= 0) break;
      this.patrolOf(u)?.patrols.delete(u);
      a.patrols.add(u);
      free--;
      this.stats.patrols++;
      const b = u.brain as CpBrain;
      if (b.fsm.current === 'patrol' || b.fsm.current === 'post') b.fsm.change('patrol');
    }
  }

  /** Куда идти патрулю района (CpBrain, состояние patrol): участок, где давно не были, ближе и у мест убийств — раньше. −1 — не в районе. */
  patrolGoal(u: Character): number {
    const a = this.patrolOf(u);
    if (!a || (a.stage !== 'lock' && a.stage !== 'watch')) return -1;
    const { nav, sectors } = this.ctx;
    const g = sectors.grid;
    const now = this.now;
    let best = -1;
    let bs = -1;
    for (const s of a.district) {
      const c = g.center[s];
      const age = now - (this.walked.get(s) ?? now - 240);
      const v = ((age + 5) * (a.list.some((e) => e.s === s) ? 1.4 : 1)) / (1 + Math.hypot(nav.worldX(c) - u.x, nav.worldY(c) - u.y) / HQ.patrol.spread);
      if (v > bs) {
        bs = v;
        best = s;
      }
    }
    if (best < 0) return -1;
    this.walked.set(best, now);
    return this.spotIn(best);
  }

  /** Случайный якорь улицы участка s (рядом с его серединой). */
  private spotIn(s: number): number {
    const { nav, sectors } = this.ctx;
    const g = sectors.grid;
    const c = g.center[s];
    for (let k = 0; k < 10; k++) {
      const x = nav.ax(c) + this.rng.int(-12, 12);
      const y = nav.ay(c) + this.rng.int(-12, 12);
      if (!nav.isWalkable(x, y)) continue;
      const i = y * nav.w + x;
      if (g.of[i] === s && g.street[i]) return i;
    }
    return c;
  }

  // ───────────────────────────── спецназ и поиск ─────────────────────────────

  /** Группы, что прочёсывают район этого дела. */
  teams(a: Affair): Team[] {
    return this.ctx.response.teams.filter((t) => t.comb?.key === a);
  }

  /** Двое убитых сотрудников и больше — спецназ в район: группы работают по заданиям, пока он закрыт (не дольше HQ.swat.max с). */
  private swat(a: Affair, now: number): void {
    const S = HQ.swat;
    const R = this.ctx.response;
    if (!R.enabled) return;
    const on = a.storm && a.stage === 'lock' && now - a.stormAt < S.max;
    const mine = this.teams(a);
    if (!on) {
      for (const t of mine) R.stopComb(t);
      return;
    }
    // Группа, которую забрала операция на этого же врага, тоже здесь.
    const ops = R.ops.filter((o) => !o.closed && o.team && a.district.has(this.ctx.sectors.sectorAt(o.x, o.y))).length;
    const want = (this.cops(a) > HQ.storm.officers ? S.all : S.teams) - ops;
    const { at } = a;
    for (let k = mine.length; k < want; k++) {
      const t = R.comb(a, at, (q) => this.task(a, q));
      if (!t) {
        if (!mine.length && !ops && now - a.stormAt < HQ.radio.again) this.say(`noswat${a.no}`, fmt(this.rng.pick(HQ.lines.stormNo), { where: this.where(at.x, at.y) }), 2);
        break;
      }
      this.combs.set(t, { n: 0, houses: 0 });
      this.stats.swat++;
      const lead = t.members[0];
      if (lead) this.ctx.radio.opLine(lead, fmt(this.rng.pick(HQ.lines.swatGo), { n: t.id + 1 }));
    }
  }

  /** Следующее задание группе: место гибели, потом дома у следа вперемежку с улицами, где давно не были. null — отбой. */
  private task(a: Affair, t: Team): CombTask | null {
    const S = HQ.swat;
    if (a.stage !== 'lock' || !a.storm || !this.affairs.includes(a)) return null;
    const { ctx, now } = this;
    const st = this.combs.get(t) ?? { n: 0, houses: 0 };
    this.combs.set(t, st);
    const lead = t.members[0];
    if (st.n++ === 0 || !lead) {
      const e = [...a.list].reverse().find((q) => q.cop) ?? a.list[a.list.length - 1];
      const at = a.district.has(e.s) ? e : a.at;
      return { x: at.x, y: at.y, building: -1 };
    }
    if (st.houses < S.houses && !this.rng.chance(S.street)) {
      const h = this.house(a, lead);
      if (h) {
        st.houses++;
        a.houses.add(h.id);
        return { x: h.x, y: h.y, building: h.id };
      }
    }
    const g = ctx.sectors.grid;
    let best = -1;
    let bs = -1;
    for (const s of a.district) {
      const c = g.center[s];
      const v = (now - (this.walked.get(s) ?? now - 240) + 5) / (1 + Math.hypot(ctx.nav.worldX(c) - lead.x, ctx.nav.worldY(c) - lead.y) / 500);
      if (v > bs) {
        bs = v;
        best = s;
      }
    }
    if (best < 0) return null;
    this.walked.set(best, now);
    const n = this.spotIn(best);
    return { x: ctx.nav.worldX(n), y: ctx.nav.worldY(n), building: -1 };
  }

  /** Какой дом проверять: самый вероятный по карте поиска, иначе ближний к следу и к группе из непроверенных. */
  private house(a: Affair, lead: Character): { id: number; x: number; y: number } | null {
    const { ctx } = this;
    const R = ctx.response;
    const e = this.culprit(a);
    const op = e?.actor ? ctx.search.of(e.actor) : null;
    const hot = op ? ctx.search.hottest(op) : null;
    if (hot) {
      const id = R.buildingAt(hot.x, hot.y);
      if (id >= 0 && !a.houses.has(id) && R.holdable(id) && R.plan(id)) return { id, x: hot.x, y: hot.y };
    }
    let best: { id: number; x: number; y: number } | null = null;
    let bs = Infinity;
    for (const h of R.homesNear(a.trail.x, a.trail.y, HQ.swat.near)) {
      if (a.houses.has(h.id) || !a.district.has(ctx.sectors.sectorAt(h.x, h.y)) || !R.plan(h.id)) continue;
      const v = Math.hypot(h.x - a.trail.x, h.y - a.trail.y) + 0.6 * Math.hypot(h.x - lead.x, h.y - lead.y);
      if (v < bs) {
        bs = v;
        best = h;
      }
    }
    return best;
  }

  /** Район закрыт — поиск известного убийцы не кончается по времени: продлить или открыть снова от следа. */
  private hunt(a: Affair, now: number): void {
    const S = this.ctx.search;
    const e = this.culprit(a);
    const c = e?.actor;
    if (!S.enabled || !c || !this.identified(e!)) return;
    const op = S.of(c);
    if (op) {
      op.opened = Math.max(op.opened, now - SEARCH.maxTime / 2);
      return;
    }
    if (now < a.searchAt || now - a.trail.t > SEARCH.maxTime) return;
    a.searchAt = now + 20;
    const t = a.trail;
    if (c.hostile || c.law.wanted) S.openFugitive(c, { x: t.x, y: t.y, vx: t.dir === null ? 0 : Math.cos(t.dir) * 60, vy: t.dir === null ? 0 : Math.sin(t.dir) * 60, t: t.t, by: null, heard: false }, true);
    else if (e!.cs) S.openCase(e!.cs);
  }

  // ───────────────────────────── ход дела ─────────────────────────────

  /** Снять посты и спецназ; next — патрули ещё походят (watch), только ориентировка (cold) или дело закрыто. */
  lift(a: Affair, next: 'watch' | 'cold' | 'closed', tell = true): void {
    const was = a.stage === 'lock';
    a.stage = next;
    this.version++;
    for (const p of a.posts) this.unpost(p);
    a.posts = [];
    a.manned = 0;
    a.watchUntil = next === 'watch' ? this.now + HQ.lock.watch : 0;
    if (next !== 'watch') a.patrols.clear();
    for (const t of this.teams(a)) this.ctx.response.stopComb(t);
    if (!was) return;
    // Поиск держали, пока район закрыт, — свернуть и его; ориентировка остаётся.
    const e = this.culprit(a);
    const op = e?.actor ? this.ctx.search.of(e.actor) : null;
    if (op && next !== 'closed') this.ctx.search.close(op, 'timeout');
    if (next === 'watch' && e) this.raidHome(a, e);
    if (tell) this.overPlayer(a);
  }

  /** Ушёл, но известен: взять дома, когда появится (Command.planRaid) — убийцу сотрудника сразу, бандита и прочих — по плану. */
  private raidHome(a: Affair, e: Episode): void {
    const c = e.actor!;
    const named = e.cop || !!e.cs?.named;
    if (!named || !this.ctx.command.enabled) return;
    const kills = a.list.filter((q) => q.actor === c).length;
    if (!e.cop && c.gang >= 0 && kills < HQ.gang.kills) return;
    if (this.ctx.command.planRaid(c, e.cop ? 'cop' : c.gang >= 0 ? 'gang' : 'case', null)) this.stats.raids++;
  }

  private drop(a: Affair): void {
    if (a.stage === 'lock' || a.stage === 'watch') this.lift(a, 'closed', false);
    a.stage = 'closed';
    if (a.review) a.review.affair = null;
    this.told.delete(a);
    const i = this.affairs.indexOf(a);
    if (i >= 0) this.affairs.splice(i, 1);
  }

  private tick(a: Affair, now: number): void {
    const how = this.settled(a);
    if (how) {
      // Убийца убит или взят: офицер подтвердит и закроет участок, нет офицера — штаб сам (OfficerReview).
      this.stats.closed++;
      this.reviews.over(a, how);
      this.lift(a, 'closed');
      this.drop(a);
      return;
    }
    const last = a.list[a.list.length - 1];
    // Двое убитых сотрудников (или ещё один по такому делу) — спецназ в район.
    if (this.cops(a) >= HQ.storm.officers && (!a.storm || (a.dirty && last.cop))) {
      this.lock(a, 'storm');
    } else if (a.dirty) {
      a.dirty = false;
      // Серия: ещё одно убийство той же рукой — район закрывают (или обводят заново).
      if (a.link > 0 && a.list.length >= 2) this.lock(a, 'series');
    }
    if (a.stage === 'lock') {
      if (now - a.lockedAt >= HQ.lock.shift && this.slipped(a)) this.shift(a);
      this.staff(a, now);
      this.patrols(a);
      this.swat(a, now);
      this.hunt(a, now);
      this.tellPlayer(a, now);
      if (now - a.lockedAt > (a.storm ? HQ.lock.maxStorm : HQ.lock.max)) this.reviews.timeout(a);
    } else if (a.stage === 'watch') {
      this.patrols(a);
      if (now > a.watchUntil) this.lift(a, 'cold', false);
    } else if (now - last.at > HQ.link.keep) this.drop(a);
  }

  // ───────────────────────────── игроку и в эфир ─────────────────────────────

  /** Игрок в закрытом районе (или это ищут его): строка сверху и в журнал — один раз на дело, спецназ — ещё раз. */
  private tellPlayer(a: Affair, now: number): void {
    const p = this.ctx.player;
    if (!p?.alive || !this.ctx.war.inCity(p.x, p.y)) return;
    const mine = a.list.some((e) => e.actor === p && !e.fate);
    const inside = a.district.has(this.ctx.sectors.sectorAt(p.x, p.y));
    if (!mine && !inside) return;
    const t = this.told.get(a);
    if (t !== undefined && (!a.storm || t >= a.stormAt)) return;
    this.told.set(a, now);
    const L = HQ.lines;
    this.ctx.bus.emit('announce', { text: fmt(a.storm ? L.banner.storm : L.banner.lock, { no: a.no }) });
    if (!FACTIONS[p.faction].authority) this.ctx.bus.emit('log', { text: !inside ? L.you.serial : a.storm ? L.you.storm : L.you.inside, kind: 'law', you: true });
  }

  private overPlayer(a: Affair): void {
    const p = this.ctx.player;
    if (!this.told.delete(a) || !p?.alive) return;
    this.ctx.bus.emit('announce', { text: HQ.lines.banner.over });
    if (!FACTIONS[p.faction].authority) this.ctx.bus.emit('log', { text: HQ.lines.you.over, kind: 'law', you: true });
  }

  /** Штаб в эфир: одно и то же (key) — не чаще HQ.radio.again с. Сказал — true. */
  say(key: string, text: string, prio: number): boolean {
    const now = this.now;
    if (now - (this.aired.get(key) ?? -Infinity) < HQ.radio.again) return false;
    this.aired.set(key, now);
    if (this.aired.size > 200) for (const [k, t] of this.aired) if (now - t > HQ.radio.again) this.aired.delete(k);
    this.ctx.radio.order(text, prio);
    return true;
  }

  // ───────────────────────────── тик ─────────────────────────────

  /** Красный код: дела откладывают (посты и спецназ нужны войне); отбой — убитые за это время в дела не идут. */
  private flip(red: boolean, now: number): void {
    this.red = red;
    if (red) {
      this.wars.push({ from: now, to: Infinity });
      if (this.wars.length > 6) this.wars.shift();
      for (const a of this.affairs) if (a.stage === 'lock' || a.stage === 'watch') this.lift(a, 'cold', false);
      this.told.clear();
    } else if (this.wars.length) this.wars[this.wars.length - 1].to = now;
  }

  update(dt: number): void {
    if (!this.enabled) return;
    this.reviews.mine.step(dt);
    if ((this.left -= dt) > 0) return;
    this.left = HQ.every;
    const now = this.now;
    const red = this.ctx.war.code === 'red';
    if (red !== this.red) this.flip(red, now);
    this.recall(now);
    this.reviews.update(now, red);
    if (red) return;
    this.observe(now);
    // Сначала — дела об убитых сотрудниках: им люди и спецназ достаются первыми.
    for (const a of [...this.affairs].sort((p, q) => Number(q.storm) - Number(p.storm))) if (this.affairs.includes(a)) this.tick(a, now);
  }
}
