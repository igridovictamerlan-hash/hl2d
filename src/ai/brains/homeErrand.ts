/** Описание — docs/households.md («Жильё за деньги», «Розыск краденого»). */
import type { CitizenBrain } from './CitizenBrain';
import type { Vec2 } from '../../core/math';
import { HOME_MARKET } from '../../config/homeMarket';

const C = HOME_MARKET.trip;

/** Поход по делам дома: к окну жилконторы с деньгами или к скупщику — искать своё. */
export interface TripJob {
  kind: 'trip';
  to: 'office' | 'fence';
  /** Сколько ещё стоять у окна; -1 — ещё идёт. */
  left: number;
  until: number;
}

const goalOf = (b: CitizenBrain, job: TripJob): Vec2 | null => (job.to === 'office' ? b.ctx.homeMarket.spot : b.ctx.fence.counter);

/** Пора ли по делам дома; null — дел нет. */
export function tripFor(b: CitizenBrain): TripJob | null {
  const { ctx, self } = b;
  if (self.law.phase !== 'none') return null;
  const to = ctx.homeMarket?.errand(self) ? 'office' : ctx.hotGoods?.errand(self) ? 'fence' : null;
  return to ? { kind: 'trip', to, left: -1, until: ctx.law.now + C.giveUp } : null;
}

export function tripGo(b: CitizenBrain, job: TripJob): void {
  const at = goalOf(b, job);
  // К окну штаба и в хату скупщика — дорога прямая, хоть район и чужой.
  b.mover.avoidZones = undefined;
  if (at) b.goToPoint(at);
}

/** Шаг похода; false — кончен (или сорвался). */
export function tripStep(b: CitizenBrain, job: TripJob, dt: number): boolean {
  const { ctx, self } = b;
  const at = goalOf(b, job);
  if (!at || ctx.law.now > job.until || (job.to === 'office' && !ctx.homeMarket.open)) return false;
  if (job.left < 0) {
    const st = b.mover.status;
    if (Math.hypot(at.x - self.x, at.y - self.y) < C.near) {
      b.mover.stop();
      job.left = ctx.rng.range(C.stay[0], C.stay[1]);
    } else if (st === 'idle' || st === 'arrived') tripGo(b, job);
    return true;
  }
  const face = job.to === 'office' ? ctx.cwuHq.counter : ctx.fence.spot;
  if (face) self.facing = Math.atan2(face.y - self.y, face.x - self.x);
  if ((job.left -= dt) > 0) return true;
  if (job.to === 'office') ctx.homeMarket.serve(self);
  else ctx.hotGoods.look(self);
  return false;
}
