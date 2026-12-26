/** Описание — docs/underworld.md, «Наружка». */
import type { Brain } from '../Brain';
import type { AiContext } from '../AiContext';
import type { Character } from '../../entities/Character';
import type { Vec2 } from '../../core/math';
import { Mover } from '../Mover';
import { faceMovement, faceTowards } from '../facing';
import { leadPace, type FollowState } from '../following';
import { LAW } from '../../config/law';
import { SURVEILLANCE } from '../../config/surveillance';
import { canSeeCircle } from '../../world/visibility';

/**
 * Наружное наблюдение (временный мозг поверх CpBrain; systems/Surveillance): юнит ВС идёт за объектом в min…max px,
 * не подходит ближе, отстал — догоняет быстрым шагом; объект ушёл под землю — ждёт у люка (`wait`). Ранили — бросает
 * (прежний мозг: бой). Связи, «засветился», «упустил» и «берём» решает Surveillance.
 */
export class TailBrain implements Brain {
  readonly mover = new Mover(LAW.cpWalkSpeed);
  readonly covert = true;
  private repath = 0;
  private readonly trail: FollowState = { repath: 0 };
  private hurtAt = -1;
  /** Ждать здесь (люк, куда ушёл объект); null — вести объект. Задаёт Surveillance. */
  wait: Vec2 | null = null;
  done = false;

  constructor(readonly target: Character, readonly saved: Brain | null) {}

  get stateName(): string {
    return this.wait ? 'наружка · ждёт у люка' : 'наружка';
  }

  /** Снять наблюдение: прежний мозг. */
  finish(self: Character): void {
    this.done = true;
    if (self.brain === this) self.brain = this.saved;
    self.wantX = self.wantY = 0;
  }

  /** Место за спиной объекта (или сбоку) в min…max px, проходимое и в прямой видимости; нет — null (стоять). */
  private behind(t: Character, ctx: AiContext): { x: number; y: number } | null {
    const T = SURVEILLANCE.tail;
    const mid = (T.min + T.max) / 2;
    for (const da of [Math.PI, Math.PI * 0.75, -Math.PI * 0.75, Math.PI / 2, -Math.PI / 2]) {
      const x = t.x + Math.cos(t.facing + da) * mid;
      const y = t.y + Math.sin(t.facing + da) * mid;
      const a = ctx.nav.nearestWalkable(x, y, 2);
      if (a < 0) continue;
      const p = { x: ctx.nav.worldX(a), y: ctx.nav.worldY(a) };
      const dd = Math.hypot(p.x - t.x, p.y - t.y);
      if (dd < T.min * 0.8 || dd > T.max || !canSeeCircle(ctx.map, p.x, p.y, t.x, t.y, t.radius)) continue;
      return p;
    }
    return null;
  }

  update(self: Character, ctx: AiContext, dt: number): void {
    if (this.hurtAt < 0) this.hurtAt = self.lastHurt;
    // Ранили или выбыл — не до наблюдения.
    if (self.lastHurt > this.hurtAt || !self.fit || self.law.phase !== 'none') {
      this.finish(self);
      return;
    }
    const T = SURVEILLANCE.tail;
    const t = this.target;
    const goal = this.wait ?? t;
    const d = Math.hypot(goal.x - self.x, goal.y - self.y);
    this.repath -= dt;
    const pace = leadPace(t, this.trail, dt);
    const go = (to: { x: number; y: number }, speed: number, every: number) => {
      this.mover.speed = speed;
      if (this.repath > 0 && (this.mover.status === 'moving' || this.mover.status === 'pending')) return;
      this.repath = every;
      const a = ctx.nav.nearestWalkable(to.x, to.y, 4);
      if (a >= 0) this.mover.goTo(self, ctx, a);
    };
    if (this.wait) {
      if (d > 50) go(goal, LAW.cpWalkSpeed, 2);
      else this.mover.stop();
    } else if (d > T.max * 2) go(t, LAW.cpWalkSpeed * T.catchUp, 0.8);
    else if (d > T.max) go(t, LAW.cpWalkSpeed, 0.8);
    else if (pace < 15) {
      // Объект стоит — зайти ему за спину (не маячить перед глазами), там ждать. За спиной стена — сбоку.
      const back = this.behind(t, ctx);
      if (back && Math.hypot(back.x - self.x, back.y - self.y) > 40) go(back, LAW.cpWalkSpeed * 0.9, 1.5);
      else this.mover.stop();
    } else if (d < T.min) this.mover.stop();
    // Идёт — в его шаг (быстрым шагом подпольщика иначе не угнаться), но не бегом: держится посередине между min и max.
    else {
      const lag = d - (T.min + T.max) / 2;
      this.mover.speed = Math.min(LAW.cpWalkSpeed * T.catchUp, Math.max(pace * 0.6, pace + lag * T.gain));
      this.mover.track(self, ctx, t.x, t.y, dt, 1.2, t);
    }
    this.mover.update(self, ctx, dt);
    // Стоит — смотрит на объект (как будто ждёт кого-то); идёт — по ходу.
    if (this.mover.status === 'moving') faceMovement(self, ctx, dt);
    else faceTowards(self, goal.x, goal.y, dt);
  }
}
