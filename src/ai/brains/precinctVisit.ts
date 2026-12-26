/** Описание — docs/precinct.md («Посетители»). */
import type { CitizenBrain } from './CitizenBrain';
import type { Visit } from '../../systems/Precinct';

/** Дело в Управе: к дежурному в приёмную (ждать на скамье, у окна, в комнате заявлений). */
export interface VisitJob {
  kind: 'visit';
  v: Visit;
}

const NEAR = 24;

/** Пора ли в Управу; null — незачем (или там не принимают). */
export function visitFor(b: CitizenBrain): VisitJob | null {
  const { ctx, self } = b;
  if (!ctx.precinct?.present || self.faction !== 'citizen' || self.profession !== 'citizen' || self.gang >= 0) return null;
  const v = ctx.precinct.wantsVisit(self);
  return v ? { kind: 'visit', v } : null;
}

export function visitGo(b: CitizenBrain, job: VisitJob): void {
  b.mover.avoidZones = undefined;
  b.goToPoint(b.ctx.precinct.visitSpot(job.v).at);
}

/** Шаг визита; false — кончен. */
export function visitStep(b: CitizenBrain, job: VisitJob): boolean {
  const { ctx, self } = b;
  const { at, sit } = ctx.precinct.visitSpot(job.v);
  const dx = at.x - self.x;
  const dy = at.y - self.y;
  const d = Math.hypot(dx, dy);
  const here = d < NEAR;
  if (here) {
    b.mover.stop();
    // Последний шаг — точно на своё место (скамья у стены — мимо сетки навигации).
    if (d > 3) b.mover.drive((dx / d) * Math.min(40, d * 5), (dy / d) * Math.min(40, d * 5));
    else {
      self.facing = at.facing;
      self.seated = sit ? 'sit' : '';
    }
  } else {
    if (self.seated) self.seated = '';
    const st = b.mover.status;
    if (st === 'idle' || st === 'arrived') visitGo(b, job);
  }
  return ctx.precinct.visitStep(self, job.v, here);
}

export function visitEnd(b: CitizenBrain): void {
  b.self.seated = '';
  b.ctx.precinct.endVisit(b.self);
}
