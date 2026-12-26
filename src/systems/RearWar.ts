/** Описание системы — docs/uprising.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { Vec2 } from '../core/math';
import type { Prowl } from './Prowls';
import { REAR, PROWL } from '../config/uprising';
import { UndergroundBrain, type OpMode } from '../ai/brains/UndergroundBrain';
import { AgentBrain } from '../ai/brains/AgentBrain';
import { cpUnit } from '../config/factions';
import { Backstab } from '../ai/Backstab';

/** Мирные дела подполья: при красном коде их бросают. */
const PEACE: ReadonlySet<OpMode> = new Set<OpMode>(['sabotage', 'arm', 'fence', 'mine', 'depot', 'cover', 'stash', 'outing', 'jailbreak']);

/**
 * Подполье в тылу ВС при красном коде (REAR): партизаны — группами на охоту (ход группы — Prowls), спецагенты — в форме ВС со спины
 * (ai/Backstab.ts, в AgentBrain). Обычные операции (InsurgencySystem) на это время стоят; отбой — все в схрон.
 */
export class RearWar {
  enabled = true;
  readonly stats = { parties: 0, partisans: 0, agents: 0 };
  readonly parties: { prowl: Prowl; until: number }[] = [];
  private readonly rng: Rng;
  private red = false;
  private next = 0;
  private alarmAt = -1e9;
  private spareAt = 0;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x4ea4);
    // Убил без свидетелей в форме ВС — личина держится.
    ctx.combat.unseen = (killer) => this.active && killer.brain instanceof AgentBrain && killer.brain.mission === 'backstab' && Backstab.witnesses(killer, ctx, null) === 0;
  }

  get active(): boolean {
    return this.enabled && this.red && !this.ctx.insurgency.paused;
  }

  update(dt: number): void {
    const { ctx } = this;
    const now = ctx.combat.now;
    const I = ctx.insurgency;
    const red = this.enabled && !!I.base && ctx.war.redChaos;
    if (red !== this.red) {
      this.red = red;
      this.next = now + this.rng.range(REAR.first[0], REAR.first[1]);
      if (red) this.recall(now);
      else for (const p of this.parties) p.until = -Infinity;
    }
    for (let i = this.parties.length - 1; i >= 0; i--) {
      const p = this.parties[i];
      if (now <= p.until && p.prowl.team.some((c) => p.prowl.on(c))) continue;
      this.parties.splice(i, 1);
      for (const c of p.prowl.team) if (p.prowl.on(c)) (c.brain as UndergroundBrain).retreat(c, ctx);
    }
    if (!this.active) return;
    for (const list of [I.garrison, I.agents]) {
      for (const c of list) if (!c.isPlayer && c.alive && c.health < c.maxHealth && ctx.map.levelAt(c.x, c.y) === 'sewer') c.health = Math.min(c.maxHealth, c.health + REAR.heal * dt);
    }
    if (now < this.next) return;
    this.next = now + this.rng.range(REAR.every[0], REAR.every[1]);
    this.sally(now);
  }

  /** Красный код: мирные дела бросить (под видом прохожих сейчас только гибнут). */
  private recall(now: number): void {
    const { ctx } = this;
    const up: Character[] = [];
    for (const c of ctx.insurgency.garrison) {
      if (c.isPlayer || !(c.brain instanceof UndergroundBrain) || !PEACE.has(c.brain.mode)) continue;
      if (ctx.map.levelAt(c.x, c.y) === 'city' && c.law.phase === 'none' && c.fit && ctx.combat.maxRange(c) > 0) up.push(c);
      else c.brain.retreat(c, ctx);
    }
    // Кто уже в городе — не через весь город домой, а сразу группой, если свои рядом.
    const lead = up[0];
    const team = lead ? up.filter((c) => Math.hypot(c.x - lead.x, c.y - lead.y) < REAR.join) : [];
    const at = team.length >= REAR.min ? ctx.prowls.alleySpot(lead, REAR.rally) : null;
    if (at) this.form(team, at, now);
    for (const c of up) if (!at || !team.includes(c)) (c.brain as UndergroundBrain).retreat(c, ctx);
    for (const c of ctx.insurgency.agents) {
      const b = c.brain;
      if (c.isPlayer || !(b instanceof AgentBrain) || b.mode === 'base' || b.mode === 'aid' || b.fightUntil > now) continue;
      // Уже наверху — сразу за дело (форма ВС — с собой в мешке); у камеры — довести.
      if (ctx.map.levelAt(c.x, c.y) === 'city' && c.law.phase === 'none' && c.disguised && b.mission !== 'jailbreak' && b.mission !== 'prison') b.startStab(c, ctx);
      else if (b.mode === 'dress' || b.mission === 'riot' || b.mission === 'requisition' || b.mission === 'assassinate') b.retreat(c, ctx);
    }
  }

  /** Собрать группу из свободных и нераненых в схроне. */
  private sally(now: number): void {
    const { ctx } = this;
    const free = ctx.insurgency.garrison.filter((c) => {
      const b = c.brain;
      if (!(b instanceof UndergroundBrain) || c.isPlayer || !c.alive || !c.fit || c.law.phase !== 'none') return false;
      return b.mode === 'base' && c.health > c.maxHealth * 0.7 && ctx.map.levelAt(c.x, c.y) === 'sewer';
    });
    const n = Math.min(free.length, this.rng.int(REAR.size[0], REAR.size[1]));
    if (n < REAR.min) return;
    const at = this.rally();
    if (at) this.form(free.slice(0, n), at, now);
  }

  /** Переулок у люка. */
  private rally(): Vec2 | null {
    const { ctx } = this;
    if (!ctx.map.hatches.length) return null;
    const h = this.rng.pick(ctx.map.hatches);
    return ctx.prowls.alleySpot(h.city, REAR.rally) ?? h.city;
  }

  /** Вывести группу team с места сбора at (или принудительно — тесты и отладка). */
  form(team: Character[], at: Vec2, now: number): Prowl {
    const { ctx } = this;
    const prowl: Prowl = ctx.prowls.form(team, {
      home: at,
      gather: REAR.gather,
      strict: true,
      on: (c) => c.brain instanceof UndergroundBrain && c.brain.prowl === prowl,
      arm: () => {
        for (const c of ctx.prowls.crew(prowl)) {
          c.disguised = false;
          c.cover = null;
          c.hostile = true;
          const w = ctx.combat.bestWeapon(c, 170);
          if (w) ctx.combat.equip(c, w);
        }
      },
      fired: (by) => {
        by.say(this.rng.pick(REAR.lines.attack), ctx.law.now, 2);
        if (ctx.combat.now - this.alarmAt < PROWL.alarm) return;
        this.alarmAt = ctx.combat.now;
        ctx.war.raiseAlarm(by.x, by.y, 'нападение на патруль ВС', false, { kind: 'attack', suspect: by });
      },
      lines: REAR.lines,
    });
    for (const c of team) (c.brain as UndergroundBrain).startProwl(c, ctx, prowl);
    this.parties.push({ prowl, until: now + REAR.life });
    this.stats.parties++;
    this.stats.partisans += team.length;
    team[0].say(this.rng.pick(REAR.lines.go), ctx.law.now, 2.5);
    ctx.insurgency.radio(`партизаны вышли в тыл ВС (бойцов: ${team.length}).`);
    return prowl;
  }

  /** Мирное время: комплект формы из запасов — раз в REAR.agent.spare с, пока агент в схроне. */
  spare(c: Character): boolean {
    const now = this.ctx.combat.now;
    if (!this.enabled || now < this.spareAt || this.ctx.map.levelAt(c.x, c.y) !== 'sewer' || !this.uniform(c)) return false;
    this.spareAt = now + REAR.agent.spare;
    return true;
  }

  /** Форма ВС из запасов схрона — агенту: юнит — как у кого-то из живых патрульных. */
  uniform(c: Character): boolean {
    const { ctx } = this;
    if (ctx.codeSeven?.burnedNow(c)) return false;
    const pool = ctx.entities.list.filter((o) => o.faction === 'cp' && o.alive && !o.cadet && cpUnit(o.rank).group === 'pcu');
    if (!pool.length) return false;
    const like = this.rng.pick(pool);
    c.disguised = true;
    c.law.wanted = false;
    c.hostile = false;
    c.cover = { faction: 'cp', rank: like.rank, profession: null, name: null };
    ctx.combat.equip(c, null);
    this.stats.agents++;
    return true;
  }
}
