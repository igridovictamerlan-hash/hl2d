/** Описание — docs/pursuit.md («Беглец»). */
import type { Character } from '../entities/Character';
import type { AiContext } from './AiContext';
import type { Mover } from './Mover';
import { PURSUIT } from '../config/pursuit';
import { LAW } from '../config/law';
import { CHARACTER } from '../config/entities';

/** Что нужно беглецу от мозга жителя. */
export interface EvaderHost {
  readonly self: Character;
  readonly ctx: AiContext;
  readonly mover: Mover;
  goalAwayFrom(x: number, y: number): number;
  hideGoal(): number;
}

/**
 * Беглец (NPC, Pursuit включён): пока его видят — бежит прочь от преследователя (где видел его сам), устаёт; никто из ВС
 * не видит PURSUIT.hide.unseen с — быстрым шагом в укрытие (дом, помещение, за стены) и затаивается там. Заметили
 * снова — снова бегом.
 */
export class Evader {
  private running = false;
  private repath = 0;
  private hidden = false;

  reset(): void {
    this.running = false;
    this.repath = 0;
    this.hidden = false;
  }

  update(b: EvaderHost, dt: number): void {
    const { self, ctx, mover } = b;
    const P = ctx.pursuit!;
    const unseen = P.unseenFor(self);
    P.exert(self, dt, this.running);
    const threat = P.threatOf(self);
    this.repath -= dt;
    const st = mover.status;
    if (unseen < PURSUIT.hide.unseen) {
      // На виду — бегом прочь.
      const fresh = !this.running;
      this.running = true;
      this.hidden = false;
      mover.speed = CHARACTER.runSpeed * 0.85 * P.speedMul(self);
      if (fresh || st === 'arrived' || st === 'failed' || st === 'idle' || this.repath <= 0) {
        this.repath = 2.5;
        const goal = threat ? b.goalAwayFrom(threat.x, threat.y) : -1;
        if (goal >= 0) mover.goTo(self, ctx, goal);
      }
      return;
    }
    if (this.running) {
      // Оторвался: не бежать (бегущий заметен и слышен) — быстрым шагом в укрытие, подальше от того, где видел погоню.
      this.running = false;
      P.stats.hid++;
      if (P.rng.chance(0.5)) self.say(P.rng.pick(PURSUIT.lines.slipped), ctx.law.now, 2);
      if (threat) {
        self.fearX = threat.x;
        self.fearY = threat.y;
      }
      mover.speed = LAW.runSpeed * PURSUIT.hide.brisk;
      const g = b.hideGoal();
      if (g >= 0) mover.goTo(self, ctx, g);
      else mover.stop();
      return;
    }
    if (!this.hidden && (st === 'arrived' || st === 'failed' || st === 'idle')) {
      this.hidden = true;
      mover.stop();
    }
  }
}
