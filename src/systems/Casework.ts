/** Описание системы — docs/casework.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { Case } from './Suspects';
import { CASEWORK } from '../config/casework';
import { WEAPONS, type WeaponId } from '../config/items';
import { FACTIONS, CP_UNIT } from '../config/factions';
import { CpBrain } from '../ai/brains/CpBrain';
import { whereOf } from '../world/places';
import { fmt } from './Radio';
import { wantedLevel } from './LawSystem';
import { RAID } from '../config/raid';

/** Улика на месте: гильза (почерк ствола), кровь (чья), отпечатки (чьи); найдена ли следователем. */
export interface Evidence {
  kind: 'casing' | 'blood' | 'prints';
  x: number;
  y: number;
  t: number;
  weapon?: WeaponId;
  serial?: number;
  pid?: number;
  /** Гильза — у чьего тела (pid убитого): по ней штаб связывает убийства одним стволом (systems/Headquarters). */
  of?: number;
  found: boolean;
}

/** Подозреваемый на доске дела: вес и почему. */
export interface Lead {
  c: Character;
  score: number;
  named: boolean;
  near: boolean;
  motive: boolean;
  sim: number;
  alibi: boolean;
}

/** Папка дела: улики, жертвы, доска, выезд по адресу. */
export interface CaseFile {
  cs: Case;
  evidence: Evidence[];
  victims: Character[];
  board: Lead[];
  /** Ложные оговоры: показание (по номеру) → кого назвал. */
  framed: Map<number, Character>;
  visit: Visit | null;
  visited: Set<number>;
  thinkAt: number;
  /**
   * Штаб (systems/Command): когда по делу было что-то новое (доска, улики, показания) и как это выглядело; «висяк» —
   * без нового COMMAND.cases.cold с; в работе ли (выезды — только по делам в работе).
   */
  progress: number;
  sig: string;
  cold: boolean;
  active: boolean;
}

interface Visit {
  pid: number;
  c: Character;
  home: { x: number; y: number };
  unit: Character | null;
  at: number;
  phase: 'wait' | 'go' | 'there';
  since: number;
}

/** Вызов следствия — не происшествие рации. */
const CASE_CALL = -4;

/** «Почерк» ствола: номер по владельцу и виду ствола (переходит к новому владельцу — уже другой почерк). */
export function serialOf(c: Character, w: WeaponId): number {
  let h = (c.pid * 2654435761 + w.length * 40503) >>> 0;
  for (let i = 0; i < w.length; i++) h = Math.imul(h ^ w.charCodeAt(i), 16777619) >>> 0;
  return h;
}

/**
 * Следствие по уликам. Раньше при проверке подозреваемого система смотрела, настоящий ли это виновник
 * (`Suspects.charge` — `caseOf(t)`): невиновного не обвиняли никогда, виновного без улик отпускали. Теперь:
 * - **улики на месте** (гильзы с почерком ствола, кровь раненого стрелявшего, отпечатки на ноже) — находит следователь;
 * - **журнал присутствия**: кто где был последние минуты — для алиби (если там его кто-то видел);
 * - **доска дела**: названные свидетелями (и оговорённые лжецами), бывшие рядом, недруги жертвы, похожие по приметам;
 *   алиби снижает вес;
 * - **выезд по адресу** к главному подозреваемому; не застали — ищут для допроса;
 * - **обвинение на допросе — только по уликам**: баллистика, кровь, отпечатки, показания, кровь на одежде, алиби,
 *   признание. Невиновного могут и посадить (оговор, похож и был рядом), виновного — отпустить (нет улик).
 */
export class Casework {
  enabled = CASEWORK.enabled;
  readonly rng: Rng;
  readonly stats = { evidence: 0, scenes: 0, found: 0, screened: 0, questioned: 0, reassigned: 0, bare: 0, raids: 0, leads: 0, alibis: 0, framed: 0, visits: 0, met: 0, absent: 0, charged: 0, wrongful: 0, confessed: 0, released: 0, ballistic: 0 };
  readonly files = new Map<Case, CaseFile>();
  /** Улики на местах убийств, ещё не забранные следователем. */
  readonly pool: Evidence[] = [];
  /** Журнал присутствия: время записи и места всех (кольцо). */
  private readonly times: number[] = [];
  private readonly where = new Map<Character, Float32Array>();
  private head = 0;
  private logLeft = 0;
  private thinkLeft = 0;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0xca5e);
    ctx.combat.deathListeners.push((c, killer) => this.onKill(c, killer));
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  private get slots(): number {
    return Math.ceil(CASEWORK.presence.keep / CASEWORK.presence.every);
  }

  // ───────────────────────────── улики ─────────────────────────────

  /** Преступление по делу (Suspects.crime): жертвы — в папку дела (улики — на месте, onKill). */
  onCrime(cs: Case, actor: Character, victim: Character | null): void {
    if (!this.enabled) return;
    const f = this.file(cs);
    if (victim && !f.victims.includes(victim)) f.victims.push(victim);
    void actor;
  }

  /**
   * Убийство в городе (не Протекторатом): что осталось на месте — видел кто-то или нет. Гильза (почерк ствола), отпечатки
   * (нож, кулак — с шансом), кровь раненого стрелявшего. Лежит, пока не заберёт следователь (collect) или не истечёт
   * presence.keep с.
   */
  private onKill(victim: Character, actor: Character | null): void {
    if (!this.enabled || !actor || actor === victim || FACTIONS[actor.faction].authority || !this.ctx.war.inCity(victim.x, victim.y)) return;
    const E = CASEWORK.evidence;
    const now = this.now;
    const w = actor.weapon;
    const def = w ? WEAPONS[w] : null;
    const add = (e: Evidence): void => {
      this.pool.push(e);
      this.stats.evidence++;
    };
    if (w && def && def.class !== 'melee' && def.class !== 'blade') add({ kind: 'casing', x: actor.x, y: actor.y, t: now, weapon: w, serial: serialOf(actor, w), of: victim.pid, found: false });
    else if (this.rng.chance(E.prints)) add({ kind: 'prints', x: victim.x, y: victim.y, t: now, pid: actor.pid, found: false });
    if (this.ctx.combat.now - actor.lastHurt < E.blood) add({ kind: 'blood', x: actor.x, y: actor.y, t: now, pid: actor.pid, found: false });
    while (this.pool.length > 300 || (this.pool.length && now - this.pool[0].t > CASEWORK.presence.keep)) this.pool.shift();
  }

  private file(cs: Case): CaseFile {
    let f = this.files.get(cs);
    if (!f) {
      f = { cs, evidence: [], victims: [], board: [], framed: new Map(), visit: null, visited: new Set(), thinkAt: 0, progress: this.now, sig: '', cold: false, active: true };
      this.files.set(cs, f);
    }
    return f;
  }

  /** Осмотр места (Suspects.forensic): улики, лежащие у тела, — в дело (с шансом найти каждую). */
  collect(cs: Case, x: number, y: number): number {
    if (!this.enabled) return 0;
    const f = this.file(cs);
    this.stats.scenes++;
    const R = CASEWORK.evidence.reach;
    for (let i = this.pool.length - 1; i >= 0; i--) {
      const e = this.pool[i];
      if (Math.hypot(e.x - x, e.y - y) > R) continue;
      this.pool.splice(i, 1);
      f.evidence.push(e);
    }
    if (!f.evidence.length) this.stats.bare++;
    let n = 0;
    for (const e of f.evidence) {
      if (e.found || Math.hypot(e.x - x, e.y - y) > CASEWORK.evidence.reach || !this.rng.chance(CASEWORK.evidence.find)) continue;
      e.found = true;
      n++;
      this.stats.found++;
    }
    f.thinkAt = 0;
    if (n) this.ctx.hq?.evidence(f.evidence);
    return n;
  }

  // ───────────────────────────── журнал присутствия, алиби ─────────────────────────────

  private log(): void {
    const n = this.slots;
    const i = this.head;
    this.times[i] = this.now;
    for (const c of this.ctx.entities.list) {
      if (!c.alive) continue;
      let a = this.where.get(c);
      if (!a) {
        a = new Float32Array(n * 2).fill(NaN);
        this.where.set(c, a);
      }
      a[i * 2] = c.x;
      a[i * 2 + 1] = c.y;
    }
    this.head = (i + 1) % n;
  }

  /** Запись журнала, ближайшая ко времени t (−1 — нет). */
  private slotAt(t: number): number {
    let best = -1;
    let bd = CASEWORK.presence.every * 1.5;
    for (let i = 0; i < this.times.length; i++) {
      const d = Math.abs(this.times[i] - t);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  }

  /** Где был человек во время t (по журналу) или null. */
  posAt(c: Character, t: number): { x: number; y: number } | null {
    const i = this.slotAt(t);
    const a = this.where.get(c);
    if (i < 0 || !a || Number.isNaN(a[i * 2])) return null;
    return { x: a[i * 2], y: a[i * 2 + 1] };
  }

  /** Видел ли его кто-нибудь (другой человек рядом, не except) в момент t. */
  seenAt(c: Character, t: number, except: readonly Character[] = []): boolean {
    const i = this.slotAt(t);
    const p = this.posAt(c, t);
    if (i < 0 || !p) return false;
    const R = CASEWORK.board.seen;
    for (const [o, a] of this.where) {
      if (o === c || except.includes(o) || Number.isNaN(a[i * 2])) continue;
      if (Math.abs(a[i * 2] - p.x) < R && Math.abs(a[i * 2 + 1] - p.y) < R && Math.hypot(a[i * 2] - p.x, a[i * 2 + 1] - p.y) < R) return true;
    }
    return false;
  }

  /** Алиби на время дела: был далеко от места, и его там видели. */
  alibi(c: Character, cs: Case): boolean {
    // Друг подтверждает: «весь вечер был у меня» (systems/Underworld) — верят с шансом.
    if (this.ctx.underworld?.vouches(c, cs.first)) return true;
    const p = this.posAt(c, cs.first);
    if (!p) return false;
    return Math.hypot(p.x - cs.x, p.y - cs.y) > CASEWORK.board.far && this.seenAt(c, cs.first);
  }

  // ───────────────────────────── доска дела ─────────────────────────────

  private think(f: CaseFile): void {
    const { ctx } = this;
    const cs = f.cs;
    const B = CASEWORK.board;
    const S = ctx.suspects;
    const leads = new Map<Character, Lead>();
    const lead = (c: Character): Lead => {
      let l = leads.get(c);
      if (!l) {
        l = { c, score: 0, named: false, near: false, motive: false, sim: 0, alibi: false };
        leads.set(c, l);
      }
      return l;
    };
    const ok = (c: Character | null | undefined): c is Character => !!c && c.alive && !FACTIONS[c.faction].authority && !f.victims.includes(c) && c.law.phase !== 'jailed';
    // Личность установлена (отпечатки, назвали по имени) — он главный на доске.
    if (cs.named && ok(cs.actor)) lead(cs.actor).named = true;
    // Названные свидетелями: правдивое показание — виновник; ложное — с шансом оговор недруга свидетеля.
    cs.statements.forEach((st, k) => {
      if (st.named && !st.lie && ok(cs.actor)) lead(cs.actor).named = true;
      if (!st.lie) return;
      let framed = f.framed.get(k);
      if (framed === undefined && !f.framed.has(k)) {
        const w = ctx.entities.list.find((c) => c.pid === st.by) ?? null;
        const rivals = w && ctx.relations?.enabled ? ctx.relations.circle(w, 'rivals', false).filter((c) => ok(c)) : [];
        const pick = rivals.length && this.rng.chance(B.frame) ? this.rng.pick(rivals) : null;
        f.framed.set(k, pick as Character);
        if (pick) this.stats.framed++;
        framed = pick ?? undefined;
      }
      if (framed && ok(framed)) lead(framed).named = true;
    });
    // Были рядом во время преступления, и их там видели.
    const i = this.slotAt(cs.first);
    if (i >= 0) {
      for (const [c, a] of this.where) {
        if (!ok(c) || Number.isNaN(a[i * 2])) continue;
        if (Math.hypot(a[i * 2] - cs.x, a[i * 2 + 1] - cs.y) > B.near_px) continue;
        if (this.seenAt(c, cs.first, f.victims)) lead(c).near = true;
      }
    }
    // Недруги жертвы.
    if (ctx.relations?.enabled) for (const v of f.victims) for (const c of ctx.relations.circle(v, 'rivals', false)) if (ok(c)) lead(c).motive = true;
    // Похожие по приметам — среди тех, кто уже на доске (по всему городу сравнивать не с чем).
    for (const l of leads.values()) {
      if (cs.desc && S) l.sim = S.similarity(cs.desc, cs.conf, S.lookOf(l.c));
      l.alibi = this.alibi(l.c, cs);
      l.score = (l.named ? B.named : 0) + (l.near ? B.near : 0) + (l.motive ? B.motive : 0) + (l.sim >= B.simMin ? B.desc * l.sim : 0);
      if (l.alibi) {
        l.score *= B.alibi;
        this.stats.alibis++;
      }
    }
    f.board = [...leads.values()].filter((l) => l.score > 0).sort((a, b) => b.score - a.score);
    if (f.board.length) this.stats.leads++;
    // Что-то новое по делу (штаб считает висяки): найденные улики, показания, кто на доске.
    const sig = `${f.evidence.filter((e) => e.found).length}|${cs.statements.length}|${f.board.slice(0, 3).map((l) => l.c.pid).join(',')}`;
    if (sig !== f.sig) {
      f.sig = sig;
      f.progress = this.now;
      f.cold = false;
    }
  }

  // ───────────────────────────── выезд по адресу ─────────────────────────────

  private planVisit(f: CaseFile): void {
    const top = f.board[0];
    if (!top || top.score < CASEWORK.warrant || f.visit || f.visited.has(top.c.pid) || top.c.law.phase !== 'none') return;
    // Штаб (systems/Command): выезды — только по делам в работе, висяки ждут.
    const cmd = this.ctx.command?.enabled ? this.ctx.command : null;
    if (cmd && (f.cold || !f.active)) return;
    const home = this.ctx.housing?.of(top.c);
    if (!home) return;
    // Опасного штаб берёт рейдом по плану: дома и лучше спящим, когда группа свободна — не стуком в дверь.
    if (cmd && this.dangerous(top.c) && cmd.planRaid(top.c, this.ctx.codeSeven?.marked(top.c) ? 'cop' : 'case', f)) {
      f.visited.add(top.c.pid);
      this.stats.raids++;
      return;
    }
    // Опасен (ствол, банда, враг Протектората, тяжкий розыск) и сейчас дома — не стук в дверь, а рейд спецназа.
    if (this.dangerous(top.c) && Math.hypot(top.c.x - home.at.x, top.c.y - home.at.y) < 260 && this.ctx.response?.raid(top.c)) {
      f.visited.add(top.c.pid);
      this.stats.raids++;
      return;
    }
    f.visited.add(top.c.pid);
    f.visit = { pid: top.c.pid, c: top.c, home: { x: home.at.x, y: home.at.y }, unit: null, at: this.now + CASEWORK.visit.delay, phase: 'wait', since: this.now };
    this.stats.visits++;
  }

  /** Опасен для стука в дверь: ствол при себе, боец банды, враг Протектората или тяжкий розыск. */
  dangerous(c: Character): boolean {
    return this.ctx.combat.maxRange(c) > 0 || c.gang >= 0 || c.hostile || !!this.ctx.codeSeven?.marked(c) || (c.law.wanted && wantedLevel(c) >= RAID.danger.level);
  }

  /** Кого послать: свободный следователь, иначе патрульный — ближайший к дому. */
  private visitor(p: { x: number; y: number }): Character | null {
    let best: Character | null = null;
    let bs = Infinity;
    for (const c of this.ctx.entities.list) {
      const b = c.brain;
      if (!c.alive || c.isPlayer || c.faction !== 'cp' || !(b instanceof CpBrain) || !b.canRespond(CASEWORK.visit.prio)) continue;
      const d = Math.hypot(c.x - p.x, c.y - p.y);
      if (d > CASEWORK.visit.seek) continue;
      const s = d - (c.rank === CP_UNIT.su1 ? 1e5 : 0);
      if (s < bs) {
        bs = s;
        best = c;
      }
    }
    return best;
  }

  private runVisit(f: CaseFile): void {
    const v = f.visit;
    if (!v) return;
    const now = this.now;
    const V = CASEWORK.visit;
    const c = v.c;
    if (!c.alive || c.law.phase !== 'none' || f.cs.closed) {
      f.visit = null;
      return;
    }
    if (v.phase === 'wait') {
      if (now < v.at) return;
      const u = this.visitor(v.home);
      if (!u) return;
      v.unit = u;
      v.phase = 'go';
      v.since = now;
      (u.brain as CpBrain).call = { id: CASE_CALL, x: v.home.x, y: v.home.y, until: now + 120, urgent: false, prio: V.prio };
      return;
    }
    const u = v.unit;
    const b = u?.brain;
    // Посланный выбыл или отвлёкся по дороге (другой вызов, ведёт задержанного) — на адрес пошлют другого.
    if (!u || !u.alive || !(b instanceof CpBrain) || (v.phase === 'go' && (b.call?.id !== CASE_CALL || !!b.target))) {
      if (b instanceof CpBrain && b.call?.id === CASE_CALL) b.call = null;
      v.phase = 'wait';
      v.unit = null;
      v.at = now;
      this.stats.reassigned++;
      return;
    }
    // На месте: у дома (по вызову юнит прочёсывает вокруг адреса — к самой двери может и не подойти).
    const at = Math.hypot(u.x - v.home.x, u.y - v.home.y) < V.meet + 60;
    if (v.phase === 'go' && at) {
      v.phase = 'there';
      v.since = now;
      u.say(fmt(this.rng.pick(CASEWORK.lines.visit), { name: c.name }), now, 3);
    }
    // Застал рядом — «пройдёмте» (проверка, на ней — допрос); дома за дверью — постучали, открыл (через knock с).
    const seen = Math.hypot(c.x - u.x, c.y - u.y) < V.meet && this.ctx.law.canSee(u, c);
    const home = v.phase === 'there' && now - v.since > V.knock && Math.hypot(c.x - v.home.x, c.y - v.home.y) < V.meet;
    if ((seen || home) && !b.target) {
      this.stats.met++;
      b.call = null;
      b.engage(c, 'suspect');
      f.visit = null;
      return;
    }
    if (v.phase === 'there' && now - v.since > V.wait) {
      this.stats.absent++;
      u.say(this.rng.pick(CASEWORK.lines.absent), now, 2.5);
      this.ctx.law.declare(c, 'informed');
      b.call = null;
      f.visit = null;
    }
  }

  // ───────────────────────────── обвинение на допросе ─────────────────────────────

  /**
   * Допрос при проверке (LawSystem.judge): по каждому известному открытому делу — улики против него. Доказано —
   * 'murder' / 'assault' (тюрьма), дело закрыто (даже если это не он — ошибка следствия); нет — свободен.
   */
  charge(t: Character): 'murder' | 'assault' | null {
    if (!this.enabled) return this.ctx.suspects?.charge(t) ?? null;
    const now = this.now;
    const P = CASEWORK.proof;
    const S = this.ctx.suspects;
    const h = t.law.handler;
    let best: { f: CaseFile; proof: number; why: string[] } | null = null;
    // Допрашивают только того, кто проходит по делу: на доске, похож на ориентировку, есть улика против него или
    // остановлен как подозреваемый. Остальных на плановой проверке — молча мимо (как раньше).
    const relevant = (f: CaseFile): boolean => {
      if (t.law.reason === 'suspect' || f.board.some((l) => l.c === t)) return true;
      if (f.cs.desc && S && S.similarity(f.cs.desc, f.cs.conf, S.lookOf(t)) >= CASEWORK.board.simMin) return true;
      return f.evidence.some((e) => e.found && (e.pid === t.pid || (e.kind === 'casing' && !!e.weapon && t.inventory.has(e.weapon) && serialOf(t, e.weapon) === e.serial)));
    };
    const open = [...this.files.values()].filter((f) => !f.cs.closed && f.cs.known && !f.cs.cleared.has(t.pid));
    if (!open.some(relevant)) {
      for (const f of open) f.cs.cleared.add(t.pid);
      this.stats.screened++;
      return null;
    }
    this.stats.questioned++;
    for (const f of open) {
      const cs = f.cs;
      if (!relevant(f)) continue;
      const why: string[] = [];
      let proof = 0;
      for (const e of f.evidence) {
        if (!e.found) continue;
        if (e.kind === 'casing' && e.weapon && t.inventory.has(e.weapon) && serialOf(t, e.weapon) === e.serial) {
          proof += P.hard;
          why.push('баллистика');
          this.stats.ballistic++;
        } else if (e.kind === 'casing' && e.weapon && serialOf(t, e.weapon) === e.serial && this.ctx.underworld?.homeHas(t, e.weapon)) {
          // Ствол спрятал дома (systems/Underworld) — нашли при обыске.
          proof += P.hard;
          why.push('баллистика (ствол из тайника)');
          this.stats.ballistic++;
        }
        if (e.kind === 'blood' && e.pid === t.pid) {
          proof += P.hard;
          why.push('кровь');
        }
        if (e.kind === 'prints' && e.pid === t.pid && t.law.hasCid) {
          proof += P.hard;
          why.push('отпечатки');
        }
      }
      const l = f.board.find((x) => x.c === t);
      if (l?.named || (cs.named && cs.actorPid === t.pid)) {
        proof += P.named;
        why.push('показания');
      }
      if (t.bloodyUntil > now) {
        proof += P.bloody;
        why.push('кровь на одежде');
      }
      if (cs.desc && S) {
        const sim = S.similarity(cs.desc, cs.conf, S.lookOf(t));
        const armed = !!cs.desc.weapon && t.inventory.slots.some((st) => WEAPONS[st.id as WeaponId]?.class === cs.desc!.weapon);
        if (armed && sim >= 0.6) {
          proof += P.weapon;
          why.push('ствол и приметы');
        }
      }
      const alibi = this.alibi(t, cs);
      if (l?.near && !alibi) {
        proof += P.near;
        why.push('был рядом');
      }
      if (alibi) proof -= P.alibi;
      // Сам виновник — под уликами может сознаться (его собственное решение).
      if (t === cs.actor && proof >= P.confessAt && this.rng.chance(P.confess * (1 - (this.ctx.relations?.persona(t).brave ?? 0.5)))) {
        proof += P.confessW;
        why.push('признание');
        t.say(this.rng.pick(CASEWORK.lines.confess), now, 2.5);
        this.stats.confessed++;
      }
      if (!best || proof > best.proof) best = { f, proof, why };
    }
    if (h) {
      const v = best?.f.victims[0]?.name ?? 'потерпевшего';
      h.say(fmt(this.rng.pick(CASEWORK.lines.ask), { when: 'тогда', victim: v }), now, 2.5);
      if (best) {
        const p = this.posAt(t, best.f.cs.first);
        const alibi = this.alibi(t, best.f.cs);
        if (t !== best.f.cs.actor && p) t.say(fmt(this.rng.pick(alibi ? CASEWORK.lines.alibi : CASEWORK.lines.lie), { where: whereOf(this.ctx.map.zoneAtWorld(p.x, p.y)) }), now + 1.5, 2.5);
      }
    }
    if (best && best.proof >= CASEWORK.charge) {
      const cs = best.f.cs;
      cs.closed = true;
      cs.named = true;
      this.stats.charged++;
      if (t !== cs.actor) this.stats.wrongful++;
      h?.say(fmt(this.rng.pick(CASEWORK.lines.charged), { why: best.why.join(', ') }), now + 2.5, 3);
      if (t.isPlayer) this.ctx.bus.emit('log', { text: `Улики против вас: ${best.why.join(', ')}.`, kind: 'law' });
      return cs.kind;
    }
    // Не доказано — свободен; по этим делам его больше не дёргают.
    for (const f of this.files.values()) if (f.cs.known && !f.cs.closed) f.cs.cleared.add(t.pid);
    this.stats.released++;
    return null;
  }

  // ───────────────────────────── тик ─────────────────────────────

  update(dt: number): void {
    if (!this.enabled) return;
    if ((this.logLeft -= dt) <= 0) {
      this.logLeft = CASEWORK.presence.every;
      this.log();
    }
    if ((this.thinkLeft -= dt) > 0) return;
    this.thinkLeft = 1;
    const now = this.now;
    for (const [cs, f] of this.files) {
      if (cs.closed) {
        if (f.visit?.unit?.brain instanceof CpBrain && f.visit.unit.brain.call?.id === CASE_CALL) f.visit.unit.brain.call = null;
        this.files.delete(cs);
        continue;
      }
      if (!cs.known) continue;
      if (now >= f.thinkAt) {
        f.thinkAt = now + CASEWORK.think;
        this.think(f);
        this.planVisit(f);
      }
      this.runVisit(f);
    }
  }
}
