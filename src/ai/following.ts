/** Идти следом без рывков: темп — как у ведущего, с поправкой на отставание (docs/ai.md, «Следом и в погоню»). */
import { AI } from '../config/ai';
import type { Character } from '../entities/Character';
import type { AiContext } from './AiContext';
import type { Mover } from './Mover';

/** Состояние идущего следом (своё у каждого мозга). */
export interface FollowState {
  repath: number;
  /** Сглаженная скорость ведущего, px/с. */
  lead?: number;
  /** Идёт (false — встал на место и ждёт, пока ведущий не уйдёт). */
  going?: boolean;
}

/** Сглаженная скорость ведущего: по ней держат темп — его остановки и толчки не передаются по цепочке рывком. */
export function leadPace(leader: Character, st: FollowState, dt: number): number {
  const v = Math.hypot(leader.vx, leader.vy);
  st.lead = st.lead === undefined ? v : st.lead + (v - st.lead) * Math.min(1, dt * AI.follow.smooth);
  return st.lead;
}

/**
 * Пора ли идти: lag — сколько осталось до своего места, lead — темп ведущего. Ведущий идёт — идёт и он; встал — дойти до
 * места и встать, а с места — только когда отстал заметно (без «шаг — стоп — шаг»).
 */
export function keepsGoing(st: FollowState, lag: number, lead: number): boolean {
  const F = AI.follow;
  if (st.going) st.going = lead > F.still ? lag > -F.stop * 2 : lag > F.stop;
  else st.going = lag > F.stop + F.slack || (lead > F.still && lag > 0);
  return st.going;
}

/** Темп идущего: ведущего + gain × отставание, не быстрее max; забежал вперёд — тише, но не встаёт. */
export function followPace(lead: number, lag: number, max: number): number {
  const F = AI.follow;
  return Math.min(max, Math.max(F.min, lead * F.floor, lead + lag * F.gain));
}

/**
 * Держаться за человеком: на ходу — в rest px, к стоящему подойти на halt px (телохранитель, задержанный). halt — не на глаз:
 * по нему другие системы считают, что человек подошёл (доклад офицеру — HQ.review.talk). true — идёт.
 */
export function followAt(self: Character, ctx: AiContext, mover: Mover, leader: Character, rest: number, halt: number, dt: number, st: FollowState, max: number): boolean {
  const lead = leadPace(leader, st, dt);
  const lag = Math.hypot(leader.x - self.x, leader.y - self.y) - (lead > AI.follow.still ? rest : halt - AI.follow.stop);
  if (!keepsGoing(st, lag, lead)) {
    if (mover.status !== 'idle') mover.stop();
    return false;
  }
  mover.speed = followPace(lead, lag, max);
  mover.track(self, ctx, leader.x, leader.y, dt, 0.6, leader);
  return true;
}

/**
 * Держать место x, y, которое едет вместе с ведущим (строй вокруг главы): целится туда, где оно будет через spot с, — на
 * месте скорость сама равна скорости ведущего. true — идёт.
 */
export function followSpot(self: Character, ctx: AiContext, mover: Mover, leader: Character, x: number, y: number, dt: number, st: FollowState, max: number): boolean {
  const T = AI.follow.spot;
  const lead = leadPace(leader, st, dt);
  if (!keepsGoing(st, Math.hypot(x - self.x, y - self.y), lead)) {
    if (mover.status !== 'idle') mover.stop();
    return false;
  }
  const k = lead > AI.follow.still ? T : 0;
  const a = ctx.nav.nearestWalkable(x + leader.vx * k, y + leader.vy * k, 3);
  if (a < 0) return false;
  const ax = ctx.nav.worldX(a);
  const ay = ctx.nav.worldY(a);
  mover.speed = Math.min(max, Math.max(AI.follow.min, Math.hypot(ax - self.x, ay - self.y) / T));
  mover.track(self, ctx, ax, ay, dt, 0.5, leader);
  return true;
}
