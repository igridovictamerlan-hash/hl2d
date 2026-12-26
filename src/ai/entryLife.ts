/** Караул въездного КПП за делом (docs/entry.md): исполняет приказ распорядителя — дойти, встать, заняться. Зовёт CpBrain, состояние guard. */
import type { CpBrain } from './brains/CpBrain';
import type { Character } from '../entities/Character';
import type { CrewOrder } from '../systems/EntryCrew';
import { ENTRY_CREW as C } from '../config/entryWork';
import { SECURITY } from '../config/security';
import { FACTIONS, cpUnit } from '../config/factions';
import { faceMovement, turnTowards } from './facing';

const near: Character[] = [];
interface Look { off: number; left: number; stuck: number; goal: number; retry: number }
const looks = new WeakMap<Character, Look>();

/** Встал с места: поза и руки свободны. */
export function entryRise(self: Character): void {
  if (self.seated) self.seated = '';
  if (self.smoking) self.smoking = false;
}

/** true — приказ есть и исполняется. */
export function entryLife(b: CpBrain, dt: number): boolean {
  const { self, ctx } = b;
  const o = ctx.entry.crew?.order(self);
  if (!o) return false;
  const now = ctx.law.now;
  let L = looks.get(self);
  if (!L) looks.set(self, (L = { off: 0, left: 0, stuck: 0, goal: -1, retry: 0 }));
  // Выстрел рядом — бросил дело, пригнулся, смотрит туда.
  const P = SECURITY.post;
  if (now >= b.alertUntil) {
    const shot = ctx.combat.heardShot(self, P.hear, 0.3);
    if (shot?.shooter && !FACTIONS[shot.shooter.faction].authority) {
      b.alertUntil = now + P.alertTime;
      b.alertFace = Math.atan2(shot.y - self.y, shot.x - self.x);
      if (ctx.rng.chance(0.4)) self.say(ctx.rng.pick(SECURITY.lines.postShots), now, 2);
    }
  }
  if (now < b.alertUntil) {
    entryRise(self);
    self.lowUntil = now + 0.3;
    b.mover.stop();
    turnTowards(self, b.alertFace, dt, 6);
    return true;
  }
  const dx = o.at.x - self.x;
  const dy = o.at.y - self.y;
  const d = Math.hypot(dx, dy);
  if (d > C.arrive) {
    entryRise(self);
    b.mover.speed = o.run ? C.run : C.walk;
    // Последний шаг — ровно на место (стул, окно, край стола), мимо сетки.
    if (d < 24 && L.stuck < 1.2) {
      L.stuck += dt;
      b.mover.stop();
      b.mover.drive((dx / d) * Math.min(b.mover.speed, d * 6), (dy / d) * Math.min(b.mover.speed, d * 6));
      faceMovement(self, ctx, dt);
      return true;
    }
    if (d >= 24) {
      L.stuck = 0;
      L.retry -= dt;
      const a = ctx.nav.nearestWalkable(o.at.x, o.at.y, 3);
      const st = b.mover.status;
      if (a >= 0 && (a !== L.goal || ((st === 'failed' || st === 'idle' || st === 'arrived') && L.retry <= 0))) {
        L.goal = a;
        L.retry = 1;
        b.mover.goTo(self, ctx, a);
      }
      if (self.moveSpeed >= 8) faceMovement(self, ctx, dt);
      return true;
    }
  }
  if (d <= C.arrive) L.stuck = 0;
  b.mover.stop();
  busy(b, o, L, now, dt);
  return true;
}

/** На месте: руки при деле, взгляд гуляет, прохожего провожает, офицеру — честь. */
function busy(b: CpBrain, o: CrewOrder, L: Look, now: number, dt: number): void {
  const { self, ctx } = b;
  self.seated = o.sit;
  self.smoking = o.smoke;
  if (o.act) {
    if (self.act !== o.act || self.actUntil < now) {
      self.act = o.act;
      self.actAt = now;
    }
    self.actLow = o.low;
    self.actUntil = now + 0.35;
  }
  if (o.low) self.lowUntil = now + 0.3;
  let face = o.face;
  if (o.sweep > 0) {
    L.left -= dt;
    if (L.left <= 0) {
      L.left = ctx.rng.range(C.turn[0], C.turn[1]);
      L.off = ctx.rng.range(-o.sweep, o.sweep);
    }
    face += L.off;
  }
  const mine = cpUnit(self.rank).command;
  let best: number = C.watch;
  for (const q of ctx.entities.near(self.x, self.y, C.watch, near)) {
    if (q === self || !q.alive) continue;
    const d = Math.hypot(q.x - self.x, q.y - self.y);
    const P = SECURITY.post;
    if (q.faction === 'cp') {
      if (!o.sit && now >= self.saluteUntil + P.saluteEvery && cpUnit(q.rank).command > mine && d < P.saluteDist) self.saluteUntil = now + P.saluteTime;
      continue;
    }
    if (o.sweep > 0 && !o.act && q.moveSpeed > 14 && d < best) {
      best = d;
      face = Math.atan2(q.y - self.y, q.x - self.x);
    }
  }
  turnTowards(self, face, dt, best < C.watch ? 3.2 : 2.2);
}

