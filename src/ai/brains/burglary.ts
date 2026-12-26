/** Описание — docs/households.md («Кражи из квартир»). */
import type { CitizenBrain } from './CitizenBrain';
import type { DoorGroup } from '../../systems/DoorSystem';
import type { Furnish } from '../../systems/Furnishings';
import { HOUSEHOLDS } from '../../config/households';
import { LOCKS } from '../../config/locks';

const B = HOUSEHOLDS.burglar;

/** Вор-NPC лезет в квартиру: дверь → отмычка → шкафы → наружу → скупщик. */
export interface BurgleJob {
  kind: 'burgle';
  home: number;
  door: DoorGroup | null;
  step: 'door' | 'pick' | 'box' | 'search' | 'leave' | 'sell';
  left: number;
  boxes: Furnish[];
  got: number;
  until: number;
}

const doorstep = (g: DoorGroup) => ({ x: g.x - (g.inside?.x ?? 0) * B.out, y: g.y - (g.inside?.y ?? 0) * B.out });

/** Дело вора: сдать награбленное или обчистить дом, где никого; null — сейчас не до квартир. */
export function burglaryFor(b: CitizenBrain): BurgleJob | null {
  const { ctx, self } = b;
  const hh = ctx.households;
  if (!hh?.enabled || !ctx.locks?.enabled) return null;
  const now = ctx.law.now;
  if (hh.loaded(self) && ctx.fence?.open && ctx.fence.counter) return { kind: 'burgle', home: -1, door: null, step: 'sell', left: 0, boxes: [], got: 0, until: now + B.giveUp };
  if (!self.inventory.has('lockpick') || !ctx.rng.chance(B.chance)) return null;
  const home = hh.target(self);
  if (home < 0) return null;
  const doors = ctx.locks.keysOfHome(home).flatMap((id) => ctx.locks.list[id].doors);
  if (!doors.length) return null;
  // Первая дверь — с улицы: у квартиры в подъезде она общая.
  const first = ctx.locks.list[ctx.locks.keysOfHome(home)[0]].doors;
  const door = first.reduce((a, q) => (Math.hypot(q.x - self.x, q.y - self.y) < Math.hypot(a.x - self.x, a.y - self.y) ? q : a));
  return { kind: 'burgle', home, door, step: 'door', left: 0, boxes: [], got: 0, until: now + B.giveUp };
}

/** Куда идти на этом шаге. */
export function burgleGo(b: CitizenBrain, job: BurgleJob): void {
  const { ctx } = b;
  b.mover.avoidZones = undefined;
  if (job.step === 'sell') b.goToPoint(ctx.fence.counter!);
  else if (job.step === 'door' || job.step === 'leave') b.goToPoint(doorstep(job.door!));
  else if (job.step === 'box') {
    const at = job.boxes[0] && ctx.furnishings.standOf(job.boxes[0]);
    if (at) b.goToPoint(at);
  }
}

/** Шаг дела; false — кончено (или сорвалось). */
export function burgleStep(b: CitizenBrain, job: BurgleJob, dt: number): boolean {
  const { ctx, self } = b;
  const hh = ctx.households;
  const now = ctx.law.now;
  if (now > job.until) return false;
  const st = b.mover.status;
  const arrive = (p: { x: number; y: number }, r: number): boolean => {
    if (Math.hypot(p.x - self.x, p.y - self.y) < r) {
      b.mover.stop();
      return true;
    }
    if (st === 'idle' || st === 'arrived') burgleGo(b, job);
    return false;
  };
  const next = (step: BurgleJob['step'], left = 0): true => {
    job.step = step;
    job.left = left;
    self.barPose = step === 'pick' || step === 'search' ? 'wipe' : '';
    if (step === 'door' || step === 'box' || step === 'leave' || step === 'sell') burgleGo(b, job);
    return true;
  };
  const L = ctx.locks;
  switch (job.step) {
    case 'door': {
      const at = doorstep(job.door!);
      if (!arrive(at, 22)) return true;
      if (b.cpInSight(260)) return false;
      const keys = L.keysOfHome(job.home);
      return next('pick', LOCKS.pick.thief * keys.length * hh.grade(keys[keys.length - 1]).pick);
    }
    case 'pick': {
      self.facing = Math.atan2(job.door!.y - self.y, job.door!.x - self.x);
      if (b.cpInSight(200)) return false;
      if ((job.left -= dt) > 0) return true;
      const keys = L.keysOfHome(job.home);
      // Пока возился, кто-то из хозяев вернулся и заперся.
      if (keys.some((id) => hh.bolted(id))) return false;
      self.law.crimeUntil = now + LOCKS.seenFor;
      let seen = null;
      for (const id of keys) {
        seen = hh.broken(self, id) ?? seen;
        L.grant(self, id, B.giveUp);
      }
      L.stats.picked++;
      if (seen) ctx.crime.cry(seen, self, false);
      if (ctx.rng.chance(LOCKS.pick.breakChance)) self.inventory.remove('lockpick', 1);
      job.boxes = hh.searchList(job.home);
      hh.stats.burgled++;
      return next(job.boxes.length ? 'box' : 'leave');
    }
    case 'box': {
      const at = ctx.furnishings.standOf(job.boxes[0]);
      if (!at) {
        job.boxes.shift();
        return next(job.boxes.length ? 'box' : 'leave');
      }
      if (hh.spooked(self)) return next('leave');
      if (!arrive(at, 16)) return true;
      if (ctx.rng.chance(0.3)) self.say(ctx.rng.pick(HOUSEHOLDS.lines.burglar), now, 2);
      return next('search', B.search);
    }
    case 'search': {
      const o = job.boxes[0];
      self.facing = Math.atan2(o.cy - self.y, o.cx - self.x);
      if (hh.spooked(self)) return next('leave');
      if ((job.left -= dt) > 0) return true;
      job.got += hh.steal(self, o);
      job.boxes.shift();
      return next(job.boxes.length ? 'box' : 'leave');
    }
    case 'leave':
      if (!arrive(doorstep(job.door!), 26)) return true;
      if (!hh.loaded(self) || !ctx.fence?.open || !ctx.fence.counter) return false;
      job.until = now + B.giveUp;
      return next('sell');
    case 'sell':
      if (!arrive(ctx.fence.counter!, 34)) return true;
      hh.sellLoot(self);
      // Отмычки ломаются — новая у того же скупщика.
      if (!self.inventory.has('lockpick') && ctx.ledger.pay(self, ctx.fence, 7, 'fenceSale') > 0) self.inventory.add('lockpick', 1);
      return false;
  }
}
