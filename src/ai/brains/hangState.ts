/** Описание — docs/street-scenes.md («Кто что делает»). */
import type { State } from '../StateMachine';
import type { CitizenBrain } from './CitizenBrain';
import type { Member } from '../../systems/StreetScenes';
import { faceMovement, faceTowards, turnTowards } from '../facing';
import { SCENES } from '../../config/streetScenes';
import { CHARACTER } from '../../config/entities';

/** На ходу: ведущий идёт к своей цели, второй — сбоку и чуть позади него. */
function stroll(b: CitizenBrain, m: Member, dt: number): void {
  const { self, ctx, mover } = b;
  const pace = b.walkSpeed * (1 - 0.35 * self.drunk) * 0.9;
  if (!m.lead) {
    mover.speed = pace;
    const st = mover.status;
    // Второй отстал — подождать.
    const mate = m.scene.members.find((o) => o.lead === self);
    const far = mate ? Math.hypot(mate.c.x - self.x, mate.c.y - self.y) : 0;
    if (far > 70) mover.speed = pace * 0.45;
    if ((st === 'idle' && m.goal >= 0) || (st === 'failed' && ctx.scenes.reroute(m))) mover.goTo(self, ctx, m.goal);
    else if ((st === 'arrived' || st === 'failed') && m.then >= 0) {
      // Прошли мимо игрока — дальше своей дорогой.
      m.goal = m.then;
      m.then = -1;
      mover.goTo(self, ctx, m.goal);
    } else if (st === 'arrived' || st === 'failed') m.until = 0;
    faceMovement(self, ctx, dt);
    return;
  }
  const l = m.lead;
  const v = Math.hypot(l.vx, l.vy);
  const fx = v > 8 ? l.vx / v : Math.cos(l.facing);
  const fy = v > 8 ? l.vy / v : Math.sin(l.facing);
  const side = self.id % 2 ? 1 : -1;
  const S = SCENES.place.pair * 0.8;
  const x = l.x - fx * 7 - fy * S * side;
  const y = l.y - fy * 7 + fx * S * side;
  const d = Math.hypot(x - self.x, y - self.y);
  mover.speed = d > 34 ? Math.min(CHARACTER.runSpeed * 0.7, pace * 1.7) : d > 10 ? pace * 1.2 : pace;
  if (d > 5 || v > 8) mover.track(self, ctx, x, y, dt, 0.6, l);
  else mover.stop();
  if (self.moveSpeed > 8) faceMovement(self, ctx, dt);
  else faceTowards(self, l.x, l.y, dt);
}

/**
 * Житель в уличной сценке: идёт на своё место (systems/StreetScenes, Member), там стоит, сидит, прислонился, дремлет, глядит на
 * того, кто говорит. Сценка кончилась — дальше по своим делам.
 */
export const HANG: State<CitizenBrain> = {
  name: 'hang',
  enter(b) {
    b.errandRoute();
    b.mover.stop();
    const m = b.ctx.scenes?.memberOf(b.self);
    if (m) m.there = false;
  },
  update(b, dt) {
    const { self, ctx, mover } = b;
    const S = ctx.scenes;
    const m = S?.memberOf(self);
    if (!S || !m) {
      b.idleLeft = 0.2;
      return 'idle';
    }
    if (mover.yieldFrom) return;
    if (m.goal >= 0 || m.lead) return stroll(b, m, dt);
    const at = m.leak ?? m;
    const P = SCENES.settle;
    const dx = at.x - self.x;
    const dy = at.y - self.y;
    const d = Math.hypot(dx, dy);
    if (!m.there) {
      self.seated = '';
      self.barPose = '';
      mover.speed = b.walkSpeed * (1 - 0.3 * self.drunk) * (m.leak ? 0.9 : 1.05);
      if (d < P.direct) {
        // Последние шаги — прямо к месту.
        if (d <= P.near + 1) {
          mover.stop();
          m.there = true;
          m.fails = m.stuck = 0;
          if (m.pose === 'lean' && !m.leak) b.wall.set(m.side, ctx.law.now);
          S.arrived(m);
        } else {
          const v = Math.min(P.speed, 12 + d * 4);
          mover.drive((dx / d) * v, (dy / d) * v);
          if ((m.stuck += dt) > 2.5) {
            // Не протиснуться: стоит, где вышло.
            m.stuck = 0;
            if (m.leak) m.leak = { ...m.leak, x: self.x, y: self.y };
            else [m.x, m.y] = [self.x, self.y];
          }
        }
      } else {
        m.stuck = 0;
        const st = mover.status;
        if (st === 'failed') m.fails++;
        if (st === 'idle' || st === 'arrived' || st === 'failed') {
          if (!b.goToPoint(at)) m.fails++;
        }
        if (m.fails > 5) S.quit(m);
      }
      faceMovement(self, ctx, dt);
      return;
    }
    // На месте; оттеснили — подвинуться обратно.
    if (d > P.back) {
      m.there = false;
      return;
    }
    if (m.pose === 'lean' && !m.leak) b.wall.update(self, mover, ctx.law.now);
    else if (d > P.near) mover.drive(dx * 5, dy * 5);
    else mover.stop();
    const look = S.lookOf(m);
    if (m.pose === 'lean' && !m.leak && m.side) {
      // Спиной к стене: голову поворачивает, корпус — от стены.
      const out = Math.atan2(m.side.ny, m.side.nx);
      let a = Math.atan2(look.y - self.y, look.x - self.x) - out;
      a = Math.atan2(Math.sin(a), Math.cos(a));
      turnTowards(self, out + Math.max(-0.6, Math.min(0.6, a)), dt, 4);
    } else if (m.pose !== 'nap') faceTowards(self, look.x, look.y, dt * 0.6);
    S.posture(m);
  },
  exit(b) {
    const { self } = b;
    self.seated = '';
    self.barPose = '';
    self.nap = false;
    self.smoking = false;
    self.mug = '';
    self.lowUntil = -1e9;
    b.wall.set(null, 0);
    b.mover.speed = b.walkSpeed;
    b.ctx.scenes?.stepped(self);
  },
};
