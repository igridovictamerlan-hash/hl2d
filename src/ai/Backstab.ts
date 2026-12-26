/** Описание системы — docs/uprising.md. */
import type { AiContext } from './AiContext';
import type { Character } from '../entities/Character';
import { Gunner } from './Gunner';
import type { HatchTravel } from './HatchTravel';
import type { Mover } from './Mover';
import type { Vec2 } from '../core/math';
import { REAR } from '../config/uprising';
import { CHARACTER } from '../config/entities';
import { PARTISANS } from '../config/underground';
import { cpUnit, FACTIONS } from '../config/factions';
import { canSeeCircle, lineOfSight } from '../world/visibility';
import { angleDiff, isMedic } from '../systems/CombatSystem';
import { faceTowards } from './facing';

const near: Character[] = [];

/**
 * Спецагент в форме ВС при красном коде: к цели (командир, медик, спецназ, занятый боем) со спины, вблизи — огонь; лёг —
 * уйти в переулок и выбрать следующую. Пока его не видят со стволом на своих (seen), форма держится: убийство без свидетелей
 * личину не снимает (CombatSystem.unseen). Заметили — раскрыт: к люку, отстреливаясь.
 */
export class Backstab {
  target: Character | null = null;
  /** Бьёт до этого времени (0 — подходит). */
  strikeUntil = 0;
  kills = 0;
  private seen = 0;
  private look = 0;
  private pickAt = 0;
  private repath = 0;
  private waited = 0;
  private slipTo: Vec2 | null = null;
  private slipUntil = 0;
  private restUntil = 0;

  get striking(): boolean {
    return this.strikeUntil > 0;
  }

  /** Видел ли кто-нибудь из ВС, как он стреляет (для CombatSystem.unseen). */
  static witnesses(self: Character, ctx: AiContext, skip: Character | null): number {
    const A = REAR.agent;
    const now = ctx.combat.now;
    let n = 0;
    for (const o of ctx.entities.near(self.x, self.y, A.eyes, near)) {
      if (o === self || o === skip || !o.alive || !o.fit || !FACTIONS[o.faction].authority) continue;
      // Занят своим боем — по сторонам не смотрит (если это не вплотную).
      if (o.engagedUntil > now && Math.hypot(o.x - self.x, o.y - self.y) > 70) continue;
      if (Gunner.inView(o, self.x, self.y) && lineOfSight(ctx.map, o.x, o.y, self.x, self.y)) n++;
    }
    return n;
  }

  private pick(self: Character, ctx: AiContext): Character | null {
    const A = REAR.agent;
    const now = ctx.combat.now;
    let best: Character | null = null;
    let bestS = Infinity;
    // Ещё внизу — меряет от люка, у которого поднимется.
    const from = ctx.map.levelAt(self.x, self.y) === 'city' ? self : (ctx.map.hatches[0]?.city ?? self);
    for (const o of ctx.entities.list) {
      if ((o.faction !== 'cp' && o.faction !== 'admin') || !o.alive || !o.fit || o.cadet || ctx.map.levelAt(o.x, o.y) !== 'city' || (ctx.combat.mercy && isMedic(o))) continue;
      const d = Math.hypot(o.x - from.x, o.y - from.y);
      if (d > A.seek || !ctx.war.outdoors(o)) continue;
      const u = o.faction === 'cp' ? cpUnit(o.rank) : null;
      const s = d - (u ? u.command * A.command : 1500) - (isMedic(o) ? A.medic : 0) - (u?.group === 'su' ? A.elite : 0) - (o.engagedUntil > now ? A.busy : 0);
      if (s < bestS) {
        bestS = s;
        best = o;
      }
    }
    return best;
  }

  /** Ход; false — всё, в схрон. */
  step(self: Character, ctx: AiContext, travel: HatchTravel, mover: Mover, gunner: Gunner, dt: number): boolean {
    const A = REAR.agent;
    const now = ctx.combat.now;
    if (!self.disguised) return false;
    this.repath -= dt;
    const city = ctx.map.levelAt(self.x, self.y) === 'city';
    if (this.strikeUntil > 0) return this.strike(self, ctx, travel, mover, gunner, dt, now);
    if (this.slipTo) {
      const there = Math.hypot(this.slipTo.x - self.x, this.slipTo.y - self.y) < 30;
      if (!there && now < this.slipUntil) {
        mover.speed = CHARACTER.walkSpeed * PARTISANS.briskWalk;
        if (mover.status === 'idle' || mover.status === 'failed') travel.start(self, ctx, mover, this.slipTo);
        travel.update(self, ctx, mover, dt);
        return true;
      }
      this.slipTo = null;
      this.restUntil = now + ctx.rng.range(A.rest2[0], A.rest2[1]);
      travel.stop(mover);
    }
    if (now < this.restUntil) return true;
    const old = this.target;
    if (!old || !old.alive || !old.fit || now >= this.pickAt) {
      this.pickAt = now + A.pick;
      this.target = this.pick(self, ctx);
      if (this.target !== old) this.waited = this.repath = 0;
    }
    const t = this.target;
    if (!t) {
      travel.stop(mover);
      return true;
    }
    const d = Math.hypot(t.x - self.x, t.y - self.y);
    const sees = city && d < A.shoot && canSeeCircle(ctx.map, self.x, self.y, t.x, t.y, t.radius);
    if (sees) {
      this.waited += dt;
      const back = Math.abs(angleDiff(Math.atan2(self.y - t.y, self.x - t.x), t.facing)) > A.back;
      this.look -= dt;
      if (this.look <= 0) {
        this.look = 0.3;
        if (((back || t.engagedUntil > now) && Backstab.witnesses(self, ctx, t) <= A.quiet) || this.waited > A.wait) {
          travel.stop(mover);
          const w = ctx.combat.bestWeapon(self, d);
          if (!w) return false;
          ctx.combat.equip(self, w);
          gunner.engage(t);
          this.seen = 0;
          this.strikeUntil = now + A.fight;
          return true;
        }
      }
    }
    // К цели со спины; вдали — бегом, как спешащий на вызов патрульный.
    mover.speed = !city || d > 420 ? CHARACTER.runSpeed * 0.8 : CHARACTER.walkSpeed * PARTISANS.briskWalk;
    if (sees && d < A.behind * 0.8) {
      travel.stop(mover);
      faceTowards(self, t.x, t.y, dt);
      return true;
    }
    // Внизу путь один — к люку: не перестраивать на каждую смену цели.
    const lost = travel.status === 'idle' || travel.status === 'arrived';
    if (!travel.climbing && (lost || (city && this.repath <= 0))) {
      this.repath = d > 600 ? 3 : 1.2;
      travel.start(self, ctx, mover, { x: t.x - Math.cos(t.facing) * A.behind, y: t.y - Math.sin(t.facing) * A.behind });
    }
    if (travel.update(self, ctx, mover, dt) === 'failed') {
      if (!city) return false;
      this.pickAt = 0;
      this.slip(self, ctx, travel, mover, now);
    }
    return true;
  }

  private strike(self: Character, ctx: AiContext, travel: HatchTravel, mover: Mover, gunner: Gunner, dt: number, now: number): boolean {
    const A = REAR.agent;
    const t = this.target;
    travel.stop(mover);
    if (now - self.lastFired < 0.5) {
      this.look -= dt;
      if (this.look <= 0) {
        this.look = 0.2;
        const n = Backstab.witnesses(self, ctx, t && t.fit && t.engagedUntil <= now ? null : t);
        this.seen = n > 0 ? this.seen + 0.2 * n : Math.max(0, this.seen - 0.1);
        if (this.seen > A.blown) {
          ctx.insurgency.revealAgent(self, 'открыли огонь по своим на глазах у ВС');
          self.say(ctx.rng.pick(PARTISANS.lines.kill), now, 1.6);
          return false;
        }
      }
    }
    if (t && t.alive && t.fit && now < this.strikeUntil) {
      if (!gunner.target) gunner.engage(t);
      return true;
    }
    if (t && !t.fit) this.kills++;
    this.strikeUntil = 0;
    this.target = null;
    this.pickAt = 0;
    this.slip(self, ctx, travel, mover, now);
    return true;
  }

  private slip(self: Character, ctx: AiContext, travel: HatchTravel, mover: Mover, now: number): void {
    const A = REAR.agent;
    this.slipTo = ctx.prowls.alleySpot(self, A.slip);
    this.slipUntil = now + A.slipTime;
    if (this.slipTo) travel.start(self, ctx, mover, this.slipTo);
  }
}
