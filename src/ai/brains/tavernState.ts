/** Описание — docs/tavern.md («Кто что делает»). */
import type { State } from '../StateMachine';
import type { CitizenBrain } from './CitizenBrain';
import { faceMovement, faceTowards } from '../facing';
import { CHARACTER } from '../../config/entities';

/** Позы, в которых сидят на стуле. */
const SITTING = new Set(['sit', 'cards', 'arm']);

/**
 * Житель в баре «Перекат»: делает, что велит система (systems/Tavern, Guest.task), — идёт к месту, там садится, пьёт, пляшет,
 * играет. В зале проходит сквозь своих (теснота: стулья и столы, иначе встают пробками). Не на посту и не в гостях — дальше
 * по своим делам.
 */
export const BAR: State<CitizenBrain> = {
  name: 'bar',
  enter(b) {
    b.errandRoute();
    b.mover.stop();
    b.idleLeft = 0.3;
    const g = b.ctx.tavern?.guestOf(b.self);
    if (g) g.there = false;
  },
  update(b, dt) {
    const { self, ctx } = b;
    const T = ctx.tavern;
    const g = T?.guestOf(self);
    if (!T || !g) return 'idle';
    const t = g.task;
    const inside = T.inside(self, 30);
    if (inside) self.ghost = Math.max(self.ghost, 0.35);
    const d = Math.hypot(t.x - self.x, t.y - self.y);
    if (!g.there) {
      self.seated = '';
      self.barPose = '';
      // Далеко от зала — обычным шагом; пьяный плетётся.
      b.mover.speed = t.run ? CHARACTER.runSpeed * 0.8 : b.walkSpeed * (1 - 0.3 * self.drunk) * (inside ? 0.85 : 1);
      const st = b.mover.status;
      if (d < 8 || (st === 'arrived' && d < 30)) {
        b.mover.stop();
        g.there = true;
        g.fails = 0;
      } else if (st === 'idle' || st === 'arrived') {
        if (!b.goToPoint(t)) g.fails++;
      } else if (st === 'failed') {
        g.fails++;
        b.mover.stop();
      } else if (b.mover.goal >= 0 && Math.hypot(ctx.nav.worldX(b.mover.goal) - t.x, ctx.nav.worldY(b.mover.goal) - t.y) > 34) b.goToPoint(t);
      if (g.fails > 6) {
        g.fails = 0;
        // Не пройти: гость плюнул и ушёл, работник попробует ещё.
        if (!g.staff) {
          T.drop(g);
          return 'idle';
        }
      }
      faceMovement(self, ctx, dt);
      return;
    }
    // На месте: плавно подвинуться к самому стулу, смотреть, куда надо.
    if (d > 60) {
      g.there = false;
      return;
    }
    if (t.pose === 'dance') {
      // Пляшет: топчется вокруг своего места и крутится — ноги и бока видны сами (походка).
      const u = ctx.law.now * 1.8 + self.id;
      b.mover.drive((t.x + Math.sin(u) * 8 - self.x) * 6, (t.y + Math.sin(u * 2) * 4 - self.y) * 6);
      self.facing = (Math.floor(u * 1.1) % 4) * (Math.PI / 2);
    } else if (d > 1) {
      const k = Math.min(1, dt * 7);
      self.x += (t.x - self.x) * k;
      self.y += (t.y - self.y) * k;
    }
    if (t.look && t.pose !== 'dance') faceTowards(self, t.look.x, t.look.y, dt);
    self.seated = t.pose === 'cards' ? 'cards' : SITTING.has(t.pose) ? 'sit' : '';
    self.barPose = t.pose === 'sit' || t.pose === 'cards' ? '' : t.pose;
  },
  exit(b) {
    b.self.seated = '';
    b.self.barPose = '';
    b.self.nap = false;
    b.ctx.talk?.stop(b.self);
    b.mover.speed = b.walkSpeed;
  },
};
