/** Описание — docs/tavern.md («Наёмники»). */
import type { Character } from '../entities/Character';
import type { AiContext } from './AiContext';
import type { Mover } from './Mover';
import { MeleeFighter } from './MeleeFighter';
import { faceMovement } from './facing';
import { MELEE } from '../config/melee';

/**
 * Драка на кулаках для временных мозгов (наёмник, грабитель, должник — Brain.brawler): с кем и до каких пор, решает Brawls, а как
 * драться — MeleeFighter; далеко — бегом к противнику. Житель дерётся так же, но своим состоянием (CitizenBrain, BRAWL_STATE).
 */
export class Fists {
  private fighter: MeleeFighter | null = null;

  /** true — дерётся, движение задано. foe — кого бить, если драки в Brawls нет (со стражей на кулаках). */
  tick(self: Character, ctx: AiContext, mover: Mover, walk: number, dt: number, foe: Character | null = null): boolean {
    const o = ctx.brawls?.opponentOf(self) ?? foe;
    if (!o) {
      this.stop(self, ctx);
      return false;
    }
    if (ctx.combat.knockedOut(self)) {
      mover.stop();
      return true;
    }
    if (self.weapon) ctx.combat.equip(self, null);
    if (Math.hypot(o.x - self.x, o.y - self.y) > MELEE.ai.engage) {
      ctx.combat.melee.guard(self, false);
      mover.speed = walk * 1.5;
      mover.track(self, ctx, o.x, o.y, dt, 0.5, o);
      faceMovement(self, ctx, dt);
      return true;
    }
    (this.fighter ??= new MeleeFighter(self)).tick(o, ctx, mover, walk, dt);
    return true;
  }

  stop(self: Character, ctx: AiContext): void {
    if (!this.fighter) return;
    this.fighter = null;
    ctx.combat.melee.guard(self, false);
  }
}
