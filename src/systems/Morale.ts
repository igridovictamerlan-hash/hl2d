/** Описание системы — docs/combat.md «ИИ отряда». */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import { TEAMWORK } from '../config/teamwork';
import { SUPPRESS } from '../config/tactics';
import { FACTIONS, cpUnit, rebelUnitOf } from '../config/factions';
import { RESPONSE } from '../config/response';
import { lineOfSight } from '../world/visibility';
import { SurrenderBrain } from '../ai/brains/SurrenderBrain';
import { HoldoutBrain } from '../ai/brains/HoldoutBrain';
import { ally, askCover, call, sameTeam, tacticianOf } from '../ai/Teamwork';

const near: Character[] = [];

/** Что боец видел при последнем осмотре: врагов на виду, своих рядом (с собой). */
interface Look {
  foes: number;
  allies: number;
  /** Ближайший враг-силовик на виду (кому сдаваться) и расстояние до него. */
  authority: Character | null;
  authorityD: number;
  next: number;
}

/**
 * Мораль бойцов (config/teamwork.ts TEAMWORK.morale; часть мира teamwork). События боя (CombatSystem.onDamage): ранен —
 * мораль ниже, свой упал на глазах — ниже (командир — сильнее), враг упал — выше. Каждый тик: прижат огнём — ниже,
 * врагов на виду больше, чем своих рядом, — ниже; тихо (не ранен, не прижат, врага не видно) — растёт, со своими
 * рядом быстрее. Переходы (Character.moraleState): надломлен — «Отхожу!», свои прикрывают (укрытие подальше —
 * Tactician), сломлен — бежит (Tactician.rout), а напавший житель или бандит может сдаться силовику рядом (SurrenderBrain;
 * повстанцы не сдаются); собрался — «Назад в бой».
 * Своя случайность (rng.fork) — общая случайность мира не сдвигается.
 */
export class Morale {
  enabled = true;
  /** Режим «отряд на отряд»: сдаются и на КПП, сдавшийся ждёт конца раунда (SquadArena). */
  arena = false;
  readonly rng: Rng;
  private readonly looks = new WeakMap<Character, Look>();
  /** Лежит, и его падение уже засчитано свидетелям: добивание лежащего — не вторая потеря (встал — снят). */
  private readonly counted = new WeakSet<Character>();
  readonly stats = { shaken: 0, broken: 0, rallied: 0, surrendered: 0, slipped: 0, taken: 0, fled: 0, flanks: 0, covers: 0, dashes: 0 };

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x6d0a1e);
    const combat = ctx.combat;
    const prev = combat.onDamage;
    combat.onDamage = (t, a, killed) => {
      prev(t, a, killed);
      if (this.enabled) this.onDamage(t, killed);
    };
  }

  /** Стойкость: множитель потерь морали (0 — не дрогнет). */
  gritOf(c: Character): number {
    const G = TEAMWORK.morale.grit;
    if (c.faction === 'ota') return G.ota;
    if (c.faction === 'cp') {
      const u = cpUnit(c.rank);
      if (u.group === 'su' || u.group === 'cmd') return G.elite;
      return u.unit === 'rct' || u.unit === 'cdt' ? G.green : G.cp;
    }
    if (c.faction === 'rebel') {
      const u = rebelUnitOf(c.profession)?.def;
      if (u?.elite) return G.elite;
      return u?.unit === 'recruit' ? G.green : G.rebel;
    }
    return G.other;
  }

  /** Командир: глава восстания, сержант ВС и старше (его гибель бьёт по своим сильнее). */
  private leader(c: Character): boolean {
    if (c.faction === 'cp') return cpUnit(c.rank).command >= 3;
    return c.profession === 'rebel_leader';
  }

  private lose(c: Character, amount: number): void {
    if (c.isPlayer || amount <= 0) return;
    const post = tacticianOf(c)?.onPost ? TEAMWORK.morale.post : 1;
    c.morale = Math.max(0, c.morale - amount * this.gritOf(c) * post);
  }

  private onDamage(t: Character, killed: boolean): void {
    const M = TEAMWORK.morale;
    const now = this.ctx.combat.now;
    if (t.alive && !t.downed && t.maxHealth > 0) this.lose(t, (M.hurt * t.hurtPower) / t.maxHealth);
    // Упал (тяжело ранен или убит) — свидетели, один раз за падение.
    const fell = (t.downed && t.downedAt === now) || killed;
    if (!fell || this.counted.has(t)) return;
    if (t.downed) this.counted.add(t);
    const mul = this.leader(t) ? M.leader : 1;
    for (const o of this.ctx.entities.near(t.x, t.y, M.witness, near)) {
      if (o === t || o.isPlayer || !o.fit || o.surrendering) continue;
      if (Math.hypot(o.x - t.x, o.y - t.y) > M.witness || !lineOfSight(this.ctx.map, o.x, o.y, t.x, t.y)) continue;
      if (sameTeam(o, t, this.ctx)) this.lose(o, M.allyDown * mul);
      else if (this.ctx.combat.isHostile(o, t) || this.ctx.combat.isHostile(t, o)) o.morale = Math.min(1, o.morale + M.enemyDown);
    }
  }

  update(dt: number): void {
    if (!this.enabled) return;
    const M = TEAMWORK.morale;
    const combat = this.ctx.combat;
    const now = combat.now;
    for (const c of this.ctx.entities.list) {
      if (!c.alive || c.downed) continue;
      this.counted.delete(c);
      if (c.isPlayer || c.surrendering) continue;
      const grit = this.gritOf(c);
      if (grit <= 0) {
        c.morale = 1;
        c.moraleState = 0;
        continue;
      }
      const hot = c.engagedUntil > now || now - c.lastHurt < M.calm || c.suppress > 0.05;
      if (!hot && c.morale >= 1 && c.moraleState === 0) continue;
      if (c.suppress >= SUPPRESS.pinned) this.lose(c, M.pinned * dt);
      let look = this.looks.get(c);
      if (hot && (!look || now >= look.next)) look = this.look(c, now);
      const foes = hot && look ? look.foes : 0;
      const allies = look ? look.allies : 1;
      if (foes > allies) this.lose(c, M.outnumbered * Math.min(M.outnumberedMax, foes - allies) * dt);
      if (now - c.lastHurt > M.calm && c.suppress < 0.15 && foes === 0) {
        c.morale = Math.min(1, c.morale + (M.recover + M.recoverAlly * Math.min(3, Math.max(0, allies - 1))) * dt);
      }
      this.state(c, look ?? null);
    }
  }

  /** Осмотреться: враги на виду ближе sight, свои ближе near (с собой), ближайший силовик-враг на виду. */
  private look(c: Character, now: number): Look {
    const M = TEAMWORK.morale;
    const combat = this.ctx.combat;
    const l: Look = this.looks.get(c) ?? { foes: 0, allies: 1, authority: null, authorityD: Infinity, next: 0 };
    l.foes = 0;
    l.allies = 1;
    l.authority = null;
    l.authorityD = Infinity;
    l.next = now + M.scanEvery * (0.8 + 0.4 * this.rng.next());
    for (const o of this.ctx.entities.near(c.x, c.y, M.sight, near)) {
      if (o === c || !o.fit || o.surrendering) continue;
      const d = Math.hypot(o.x - c.x, o.y - c.y);
      if (d > M.sight) continue;
      if (combat.threat(o, c) || combat.threat(c, o)) {
        if (!lineOfSight(this.ctx.map, c.x, c.y, o.x, o.y)) continue;
        l.foes++;
        if (FACTIONS[o.faction].authority && d < l.authorityD) {
          l.authority = o;
          l.authorityD = d;
        }
      } else if (d <= M.near && ally(c, o, this.ctx)) l.allies++;
    }
    this.looks.set(c, l);
    return l;
  }

  /** Переходы состояния с запасом: реплики, просьба прикрыть, сдача. */
  private state(c: Character, look: Look | null): void {
    const M = TEAMWORK.morale;
    const prev = c.moraleState;
    let st: 0 | 1 | 2 = prev;
    if (prev === 2) {
      if (c.morale >= M.rally) st = c.morale >= M.steady ? 0 : 1;
    } else if (c.morale < M.broken) st = 2;
    else if (prev === 1) {
      if (c.morale >= M.steady) st = 0;
    } else if (c.morale < M.shaken) st = 1;
    if (st === prev) return;
    c.moraleState = st;
    const now = this.ctx.combat.now;
    const threat = c.lastAttacker && c.lastAttacker.alive ? c.lastAttacker : look?.authority ?? null;
    if (st === 2) {
      this.stats.broken++;
      if (this.trySurrender(c, look)) return;
      this.stats.fled++;
      call(c, 'flee', now, this.rng);
      if (threat) askCover(c, this.ctx, threat, TEAMWORK.flank.cover);
      return;
    }
    if (prev === 2) {
      this.stats.rallied++;
      call(c, 'rally', now, this.rng);
      return;
    }
    if (st === 1) {
      this.stats.shaken++;
      if (call(c, 'fallback', now, this.rng) && threat) askCover(c, this.ctx, threat, TEAMWORK.flank.cover);
    }
  }

  /**
   * Сломлен: сдаться силовику рядом, если можно (напавший житель или бандит со стволом, в городе или на арене, бросок).
   * Сопротивление и Протекторат в плен не сдаются — бегут в укрытие и собираются.
   */
  private trySurrender(c: Character, look: Look | null): boolean {
    const S = TEAMWORK.surrender;
    if (FACTIONS[c.faction].authority || c.faction === 'rebel' || !c.hostile || !c.weapon) return false;
    if (c.law.phase !== 'none' || !c.brain || !('gunner' in c.brain) || c.brain instanceof HoldoutBrain || c.brain instanceof SurrenderBrain) return false;
    if (!look?.authority || look.authorityD > S.reach) return false;
    if (!this.arena) {
      if (this.ctx.map.levelAt(c.x, c.y) !== 'city') return false;
      const zone = this.ctx.map.zoneAtWorld(c.x, c.y)?.kind;
      if (zone === 'checkpoint' || zone === 'outlands' || zone === 'wasteland') return false;
    }
    const lone = c.health < c.maxHealth * S.hurt || look.allies <= 1;
    if (!this.rng.chance(Math.min(1, S.chance * (lone ? S.lone : 1)))) return false;
    this.surrender(c);
    return true;
  }

  /** Сдаться: ствол убран, руки вверх, не цель; мозг — SurrenderBrain (прежний хранится). */
  surrender(c: Character): void {
    const combat = this.ctx.combat;
    c.brain = new SurrenderBrain(c.brain);
    combat.equip(c, null);
    c.surrendering = true;
    c.aiming = false;
    c.crouch = false;
    c.wantX = c.wantY = 0;
    c.law.surrendered = true;
    c.speech = null;
    call(c, 'surrender', combat.now, this.rng, this.rng.pick(RESPONSE.lines.surrender));
    this.stats.surrendered++;
  }

  /** Сдавшегося никто не взял — опускает руки, уходит (мораль — на пороге надлома). */
  slip(c: Character): void {
    const b = c.brain;
    if (!(b instanceof SurrenderBrain)) return;
    b.finish(c);
    c.law.surrendered = false;
    c.morale = TEAMWORK.morale.shaken;
    c.moraleState = 1;
    this.stats.slipped++;
  }
}
