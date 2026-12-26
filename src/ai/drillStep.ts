/** Описание — docs/precinct.md. */
import type { AiContext } from './AiContext';
import type { Mover } from './Mover';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import { AMMO_ITEM, WEAPONS, type WeaponId } from '../config/items';
import type { Bag } from '../systems/Precinct';
import { faceMovement, faceTowards, turnTowards } from './facing';
import { CHARACTER } from '../config/entities';
import { LAW } from '../config/law';
import { MELEE } from '../config/melee';
import { PRECINCT } from '../config/precinct';

/** Место на занятии: точка и куда лицом. */
export interface Stand { x: number; y: number; facing: number }

/** Задание бойца на занятии в Управе (systems/Precinct.ts): строй и парта, спарринг, груша, тир, бег и полоса. */
export type DrillTask =
  | (Stand & { kind: 'stand'; sit: boolean })
  | (Stand & { kind: 'spar'; foe: Character | null })
  | (Stand & { kind: 'bag'; bag: Bag })
  | (Stand & { kind: 'shoot'; target: Vec2; left: number })
  | { kind: 'run'; path: readonly Vec2[]; start: number; course: boolean };

/** Ход задания. */
export class DrillRun {
  /** На месте — занимается. */
  ready = false;
  idx: number;
  nextAt = 0;
  series = 0;
  strike = 0;
  repath = 0;
  /** Стрелял в тире: из чего и сколько патронов было — вернут. */
  gun: { id: WeaponId; rounds: number } | null = null;
  /** Что держал до занятия — вернёт в руки (undefined — ещё не убирал). */
  held: WeaponId | null | undefined;

  constructor(readonly task: DrillTask) {
    this.idx = task.kind === 'run' ? task.start % Math.max(1, task.path.length) : 0;
  }
}

/** До скольких px от места — идти сеткой навигации, ближе — точным шагом. */
const NEAR = 26;
const SETTLE = 46;
const FISTS = MELEE.styles.fists;

function rounds(c: Character, ctx: AiContext): number {
  return c.mag + ctx.combat.reserveAmmo(c);
}

/** К своему месту; true — стоит на нём. */
function reach(self: Character, ctx: AiContext, mover: Mover, r: DrillRun, p: Vec2, dt: number): boolean {
  const dx = p.x - self.x;
  const dy = p.y - self.y;
  const d = Math.hypot(dx, dy);
  if (d < 2.5) {
    mover.stop();
    return true;
  }
  if (d < NEAR) {
    const v = Math.min(SETTLE, d * 5);
    mover.drive((dx / d) * v, (dy / d) * v);
    // Подвинуться не дали (сосед) — стоит, где стоит.
    return d < 9;
  }
  mover.speed = d > 260 ? CHARACTER.runSpeed * 0.8 : LAW.cpWalkSpeed * 1.2;
  r.repath -= dt;
  if (r.repath <= 0 || mover.status === 'failed' || mover.status === 'idle') {
    if (r.repath <= 0 || mover.status !== 'moving') {
      r.repath = 2;
      const a = ctx.nav.nearestWalkable(p.x, p.y, 3);
      if (a >= 0) mover.goTo(self, ctx, a);
    }
  }
  return false;
}

/**
 * Шаг занятия: дойти до места и заниматься. Удары учебные (Melee.show): рисуются и слышны, но без урона, отброса и тревоги;
 * выстрелы в тире настоящие, патроны после занятия возвращают (endDrillGun).
 */
export function drillStep(self: Character, ctx: AiContext, mover: Mover, r: DrillRun, dt: number): void {
  const t = r.task;
  const now = ctx.law.now;
  const D = PRECINCT.drill;
  const rng = ctx.rng;
  if (t.kind === 'run') {
    const p = t.path[r.idx % t.path.length];
    if (!p) return;
    r.ready = true;
    mover.speed = CHARACTER.runSpeed * D.run * (t.course ? 0.9 : 1);
    if (Math.hypot(p.x - self.x, p.y - self.y) < 20) {
      r.idx = (r.idx + 1) % t.path.length;
      r.repath = 0;
    }
    r.repath -= dt;
    if (r.repath <= 0 || mover.status === 'failed' || mover.status === 'idle') {
      r.repath = 2.5;
      const q = t.path[r.idx % t.path.length];
      const a = ctx.nav.nearestWalkable(q.x, q.y, 3);
      if (a >= 0) mover.goTo(self, ctx, a);
    }
    return;
  }
  const at = reach(self, ctx, mover, r, t, dt);
  if (!at) {
    r.ready = false;
    if (self.seated) self.seated = '';
    return;
  }
  r.ready = true;
  switch (t.kind) {
    case 'stand':
      if (t.sit) self.seated = 'sit';
      return;
    case 'spar': {
      const o = t.foe;
      if (!o?.alive || Math.hypot(o.x - self.x, o.y - self.y) > 46) return;
      const melee = ctx.combat.melee;
      bareHands(self, ctx, r);
      melee.spar(self);
      if (now < r.nextAt) return;
      const P = D.spar.pause;
      r.nextAt = now + rng.range(P[0], P[1]) + 0.35;
      r.strike = (r.strike + 1) % FISTS.length;
      melee.show(self, o.x, o.y, FISTS[r.strike], o, rng.chance(D.spar.block));
      if (rng.chance(0.06)) o.say(rng.pick(PRECINCT.lines.spar), now, 1.4);
      return;
    }
    case 'bag': {
      const melee = ctx.combat.melee;
      bareHands(self, ctx, r);
      melee.spar(self);
      if (now < r.nextAt) return;
      const B = D.bag;
      if (r.series <= 0) r.series = rng.int(B.series[0], B.series[1]);
      r.series--;
      const pause = r.series > 0 ? B.pause : B.rest;
      r.nextAt = now + rng.range(pause[0], pause[1]) + 0.25;
      r.strike = (r.strike + 1) % FISTS.length;
      melee.show(self, t.bag.at.x, t.bag.at.y, FISTS[r.strike], null, false);
      ctx.precinct.punched(t.bag, self);
      return;
    }
    case 'shoot': {
      if (t.left <= 0 && !r.gun) return;
      if (!r.gun) {
        const id = self.inventory.has('usp') ? 'usp' : ctx.combat.bestWeapon(self, 150);
        if (!id) {
          t.left = 0;
          return;
        }
        r.held ??= self.weapon;
        ctx.combat.equip(self, id);
        self.atRange = true;
        r.gun = { id, rounds: rounds(self, ctx) };
        r.nextAt = now + 1.2;
        return;
      }
      if (self.weapon !== r.gun.id) ctx.combat.equip(self, r.gun.id);
      self.aiming = true;
      if (t.left <= 0) {
        endDrillGun(self, ctx, r);
        return;
      }
      if (now < r.nextAt || self.aim < 0.75) return;
      if (self.mag <= 0) {
        ctx.combat.reload(self);
        r.nextAt = now + 2.4;
        return;
      }
      const R = D.range;
      const a = Math.atan2(t.target.y - self.y, t.target.x - self.x) + Math.PI / 2;
      const off = rng.range(-R.error, R.error);
      ctx.combat.fire(self, t.target.x + Math.cos(a) * off, t.target.y + Math.sin(a) * off);
      t.left--;
      ctx.precinct.stats.shots++;
      if (Math.abs(off) < R.hit * 0.8) ctx.precinct.stats.hits++;
      if (rng.chance(0.12)) self.say(rng.pick(PRECINCT.lines.range), now, 1.6);
      r.nextAt = now + rng.range(R.pause[0], R.pause[1]);
      return;
    }
  }
}

/** Куда лицом — после хода Mover. */
export function drillFace(self: Character, ctx: AiContext, r: DrillRun, dt: number): void {
  const t = r.task;
  if (t.kind === 'run' || !r.ready) return faceMovement(self, ctx, dt);
  if (t.kind === 'spar' && t.foe?.alive && Math.hypot(t.foe.x - self.x, t.foe.y - self.y) < 60) return faceTowards(self, t.foe.x, t.foe.y, dt);
  if (t.kind === 'shoot') return faceTowards(self, t.target.x, t.target.y, dt);
  turnTowards(self, t.facing, dt, 5);
}

/** На ковёр и к груше — с пустыми руками. */
function bareHands(self: Character, ctx: AiContext, r: DrillRun): void {
  if (!self.weapon) return;
  r.held ??= self.weapon;
  ctx.combat.equip(self, null);
}

/** Снаряд кончился: израсходованное в тире вернуть (патроны — казённые), в руки — что было до занятия. */
export function endDrillGun(self: Character, ctx: AiContext, r: DrillRun): void {
  self.aiming = self.atRange = false;
  const g = r.gun;
  if (!g) {
    if (r.held && !self.weapon && self.alive) ctx.combat.equip(self, r.held);
    r.held = undefined;
    return;
  }
  r.gun = null;
  if (self.weapon !== g.id) return;
  const spent = g.rounds - rounds(self, ctx);
  const ammo = WEAPONS[g.id].ammo;
  if (spent > 0 && ammo) self.inventory.add(AMMO_ITEM[ammo], spent);
  if (self.alive) ctx.combat.equip(self, r.held ?? null);
  r.held = undefined;
}
