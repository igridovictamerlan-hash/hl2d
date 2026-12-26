/** Описание системы — docs/city-life.md («Банда за своего»). */
import { GangOpBrain } from '../ai/brains/GangOpBrain';
import { UndergroundBrain } from '../ai/brains/UndergroundBrain';
import { AgentBrain } from '../ai/brains/AgentBrain';
import { isUnderground } from './LawSystem';
import type { GangOpKind } from './Gangs';
import type { OpMode } from '../ai/brains/UndergroundBrain';
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import { GANG_AID } from '../config/gangAid';
import { CitizenBrain } from '../ai/brains/CitizenBrain';
import { CpBrain } from '../ai/brains/CpBrain';
import { lineOfSight } from '../world/visibility';

const near: Character[] = [];

/** Свой в беде: в бою с ВС или его задерживают. */
type Trouble = 'fight' | 'arrest';

/** Мирные дела банды: оттуда свои вступаются за своего. */
const PEACEFUL = new Set<GangOpKind>(['racket', 'buy', 'sell', 'raid', 'punish']);
/** Подпольщик занят своим (схрон, отход, группа на штурме и охоте, уже выручает). */
const BUSY_U = new Set<OpMode>(['base', 'return', 'prison', 'hunt', 'ambush', 'aid', 'prowl']);

/**
 * Банда за своего. Раньше бойца банды, которого бьют или задерживают ВС, выручали, только если он засел в доме
 * (Response, Gangs.rescue): на улице соседи по банде стояли и смотрели — враг Протектората для них только тот, кто
 * сам «враг». Теперь раз в scan с:
 * - **бой** (своего ранил ВС, ВС целится в него, он сам стреляет по ВС): свои со стволами рядом, кто видит, — в бой
 *   (враги Протектората, розыск, Response видит их);
 * - **задержание** (стоять, проверка, наручники): стволов у своих не меньше, чем ВС рядом (или смелый), — отбивают
 *   огнём; иначе «Шухер!» — свой, которого ещё не заковали, может рвануть (погоня);
 * - **бой затянулся или своего ведут в наручниках** — банда шлёт выручку (Gangs.rescue): свободные бойцы со
 *   стволами бегут к месту и бьют по ВС (по конвоиру — GangOpBrain, выручка конвоя).
 * Безоружные свои кричат и уходят (страх — Senses).
 */
export class GangAid {
  enabled = GANG_AID.enabled;
  readonly rng: Rng;
  readonly stats = { troubles: 0, joined: 0, freed: 0, scattered: 0, fled: 0, rescues: 0, comrades: 0 };
  /** Свой в беде → с какого времени и когда соседи решали последний раз. */
  private readonly since = new Map<Character, { t: number; asked: number; called: boolean }>();
  private scanLeft = 0;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x6a46);
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  /** Что с ним: бой с ВС, задержание или ничего. */
  private trouble(a: Character): Trouble | null {
    const ph = a.law.phase;
    const h = a.law.handler;
    if ((ph === 'ordered' || ph === 'checking' || ph === 'cuffed') && h && h.faction === 'cp') return 'arrest';
    if (ph !== 'none') return null;
    const now = this.ctx.combat.now;
    const hurt = !!a.lastAttacker && a.lastAttacker.faction === 'cp' && now - a.lastHurt < GANG_AID.hurt;
    const t = (a.brain as { gunner?: { target: Character | null } } | null)?.gunner?.target;
    const shooting = !!t && t.faction === 'cp' && t.alive;
    if (hurt || shooting) return 'fight';
    for (const o of this.ctx.entities.near(a.x, a.y, GANG_AID.near, near)) {
      const b = o.brain;
      if (o.faction === 'cp' && o.alive && b instanceof CpBrain && b.gunner.target === a) return 'fight';
    }
    return null;
  }

  update(dt: number): void {
    if (!this.enabled || !this.ctx.gangs) return;
    if ((this.scanLeft -= dt) > 0) return;
    this.scanLeft = GANG_AID.scan;
    const now = this.now;
    for (const a of this.ctx.entities.list) {
      if (!a.alive || a.isPlayer || this.ctx.map.levelAt(a.x, a.y) !== 'city') continue;
      // Подполье за своего — отдельно (свои — по всему городу, не банда).
      if (a.gang < 0) {
        if (isUnderground(a)) this.comrades(a);
        continue;
      }
      const tr = this.trouble(a);
      if (!tr) {
        this.since.delete(a);
        continue;
      }
      let s = this.since.get(a);
      if (!s) {
        s = { t: now, asked: -1e9, called: false };
        this.since.set(a, s);
        this.stats.troubles++;
      }
      if (now - s.asked >= GANG_AID.again) {
        s.asked = now;
        this.mates(a, tr);
      }
      // Бой затянулся или ведут в наручниках — выручка (один раз на случай).
      if (!s.called && (tr === 'fight' ? now - s.t >= GANG_AID.call : a.law.phase === 'cuffed')) {
        s.called = true;
        const team = this.ctx.gangs.rescue(a, { x: a.x, y: a.y });
        if (team.length) this.stats.rescues++;
      }
    }
    for (const a of [...this.since.keys()]) if (!a.alive) this.since.delete(a);
  }

  /**
   * Подполье за своего: свой (подпольщик, спецагент) в перестрелке с ВС — свои в городе ближе underground.near (не в
   * схроне, не на штурме и охоте) с шансом chance × (0,6 + смелость) идут на выручку: личина долой, ствол, бегом
   * (UndergroundBrain/AgentBrain.startAid). Решение по одному случаю — не чаще again с.
   */
  private comrades(a: Character): void {
    const ctx = this.ctx;
    const U = GANG_AID.underground;
    if (a.law.phase !== 'none' || this.trouble(a) !== 'fight') {
      this.since.delete(a);
      return;
    }
    const now = this.now;
    let s = this.since.get(a);
    if (!s) {
      s = { t: now, asked: -1e9, called: false };
      this.since.set(a, s);
      this.stats.troubles++;
    }
    if (now - s.asked < GANG_AID.again) return;
    s.asked = now;
    let joined = 0;
    for (const o of ctx.entities.near(a.x, a.y, U.near, near)) {
      if (o === a || !o.alive || o.downed || o.isPlayer || !isUnderground(o) || o.law.phase !== 'none' || ctx.map.levelAt(o.x, o.y) !== 'city') continue;
      const b = o.brain;
      const free = (b instanceof UndergroundBrain && !BUSY_U.has(b.mode)) || (b instanceof AgentBrain && b.mode !== 'base' && b.mode !== 'aid' && !(b.mode === 'mission' && (b.mission === 'backstab' || b.mission === 'prison' || b.mission === 'hunt')));
      if (!free || ctx.combat.maxRange(o) <= 0) continue;
      // Свой уже ведёт бой рядом с ним — не дёргать.
      const t = (b as unknown as { gunner?: { target: Character | null } }).gunner?.target;
      if (t && t.alive) continue;
      const brave = ctx.relations?.persona(o).brave ?? 0.5;
      if (!this.rng.chance(U.chance * (0.6 + brave))) continue;
      o.disguised = false;
      o.cover = null;
      o.hostile = true;
      ctx.law.declare(o, 'attackCp');
      ctx.response?.spotted(o);
      (b as UndergroundBrain | AgentBrain).startAid(o, ctx, a);
      if (!joined) o.say(this.rng.pick(GANG_AID.lines.rebel), now, 2);
      joined++;
      this.stats.comrades++;
    }
  }

  /** Свои рядом: в бой, отбить, «шухер» или уйти. */
  private mates(a: Character, tr: Trouble): void {
    const ctx = this.ctx;
    const now = this.now;
    const R = GANG_AID.near;
    const cops: Character[] = [];
    const armed: Character[] = [];
    const bare: Character[] = [];
    // В бою стрельбу слышно дальше: свои ближе hear px бегут на выстрелы, даже не видя его.
    const reach = tr === 'fight' ? Math.max(R, GANG_AID.hear) : R;
    for (const o of ctx.entities.near(a.x, a.y, reach, near)) {
      if (o === a || !o.alive || o.downed) continue;
      if (o.faction === 'cp') {
        if (Math.hypot(o.x - a.x, o.y - a.y) < GANG_AID.odds) cops.push(o);
        continue;
      }
      if (o.gang !== a.gang || o.isPlayer || o.hostile || o.law.phase !== 'none') continue;
      // Свои на мирном деле банды (дань, покупка, налёт) — тоже вступаются; на штурме и выручке — своя команда.
      const ob = o.brain;
      if (!(ob instanceof CitizenBrain) && !(ob instanceof GangOpBrain && PEACEFUL.has(ob.op.kind))) continue;
      // Задержание — только кто видит (и рядом); перестрелку слышно и из-за угла.
      if (tr !== 'fight' && (Math.hypot(o.x - a.x, o.y - a.y) > R || !lineOfSight(ctx.map, o.x, o.y, a.x, a.y))) continue;
      (ctx.combat.maxRange(o) > 0 ? armed : bare).push(o);
    }
    let fight = tr === 'fight';
    if (!fight && armed.length) {
      // Задержание: отбить, если стволов не меньше, чем ВС рядом, или кто-то смелый.
      const brave = armed.some((o) => (ctx.relations?.persona(o).brave ?? 0.5) >= 0.6) && this.rng.chance(GANG_AID.brave);
      fight = armed.length >= Math.max(1, cops.length) || brave;
      if (fight) this.stats.freed++;
    }
    if (fight) {
      for (const o of armed) {
        o.hostile = true;
        ctx.law.declare(o, 'attackCp');
        ctx.response?.spotted(o);
        this.stats.joined++;
        // Не видит своего (бежит на выстрелы) — к нему: бой найдёт сам, как увидит ВС.
        if (o.brain instanceof CitizenBrain && !lineOfSight(ctx.map, o.x, o.y, a.x, a.y)) o.brain.runTo({ x: a.x, y: a.y });
      }
      if (armed.length) armed[0].say(this.rng.pick(tr === 'fight' ? GANG_AID.lines.join : GANG_AID.lines.free), now, 2);
      return;
    }
    // Не отбить: предупредить — свой, которого ещё не заковали, может рвануть.
    const who = armed[0] ?? bare[0];
    if (!who) return;
    this.stats.scattered++;
    who.say(this.rng.pick(GANG_AID.lines.scatter), now, 2);
    if ((a.law.phase === 'ordered' || a.law.phase === 'checking') && this.rng.chance(GANG_AID.scatter)) {
      ctx.law.startFlee(a);
      this.stats.fled++;
    }
  }
}
