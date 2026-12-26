/** Описание — docs/entry.md («Приезжие»). */
import type { Brain } from '../Brain';
import type { AiContext } from '../AiContext';
import type { Character } from '../../entities/Character';
import { Mover } from '../Mover';
import { complyWithCp } from '../comply';
import { faceMovement, turnTowards } from '../facing';
import { ENTRY_GUESTS as G } from '../../config/entryWork';

/**
 * Приезжий на въездном КПП: идёт, куда велит очередь (systems/EntryGuests), стоит на своём месте, оглядывается; стреляют — приседает
 * и ждёт. С патрулём в городе не спорит.
 */
export class GuestBrain implements Brain {
  readonly mover: Mover;
  private goal = -1;
  private retry = 0;
  private look = 0;
  private lookLeft = 0;
  private stuck = 0;
  stateName = 'приезжий';

  constructor(speed: number) {
    this.mover = new Mover(speed);
  }

  update(self: Character, ctx: AiContext, dt: number): void {
    const M = ctx.entry.guests;
    const g = M?.of(self);
    if (!g || complyWithCp(self, this.mover, dt)) return;
    this.stateName = `приезжий · ${g.stage}`;
    const now = ctx.law.now;
    // Рядом стреляют — к земле.
    if (now >= g.cowerUntil && ctx.combat.heardShot(self, 260, 0.4)) {
      g.cowerUntil = now + ctx.rng.range(3, 6);
      if (ctx.rng.chance(0.3)) self.say(ctx.rng.pick(G.lines.cower as readonly string[] as string[]), now, 1.8);
    }
    if (now < g.cowerUntil) {
      self.lowUntil = now + 0.3;
      this.mover.stop();
      this.mover.update(self, ctx, dt);
      return;
    }
    const o = M.orderFor(g);
    const dx = o.at.x - self.x;
    const dy = o.at.y - self.y;
    const d = Math.hypot(dx, dy);
    if (d <= o.reach) {
      this.stuck = 0;
      this.goal = -1;
      this.mover.stop();
      M.arrivedAt(g);
      self.act = o.act || self.act;
      if (o.act) {
        if (self.actUntil < now) self.actAt = now;
        self.actUntil = now + 0.35;
        self.actLow = false;
      }
      this.lookLeft -= dt;
      if (this.lookLeft <= 0) {
        this.lookLeft = ctx.rng.range(1.5, 5);
        this.look = ctx.rng.chance(0.4) ? ctx.rng.range(-1.1, 1.1) : 0;
      }
      this.mover.update(self, ctx, dt);
      turnTowards(self, o.face + this.look, dt, 3);
      return;
    }
    // Последний шаг — ровно на место, мимо сетки.
    if (o.exact && d < 26 && this.stuck < 1.5) {
      this.stuck += dt;
      this.mover.stop();
      this.mover.drive((dx / d) * Math.min(40, d * 6), (dy / d) * Math.min(40, d * 6));
      this.mover.update(self, ctx, dt);
      faceMovement(self, ctx, dt);
      return;
    }
    if (o.exact && d < 26 && this.stuck < 6) {
      // Мешают — на месте и постоит.
      this.stuck += dt;
      if (d < 20) M.arrivedAt(g);
      this.mover.stop();
      this.mover.update(self, ctx, dt);
      return;
    }
    this.stuck = 0;
    const a = ctx.nav.nearestWalkable(o.at.x, o.at.y, 3);
    this.retry -= dt;
    const st = this.mover.status;
    if (a >= 0 && (a !== this.goal || ((st === 'failed' || st === 'idle' || st === 'arrived') && this.retry <= 0))) {
      this.goal = a;
      this.retry = 1.2;
      this.mover.goTo(self, ctx, a);
    }
    this.mover.update(self, ctx, dt);
    faceMovement(self, ctx, dt);
  }
}
