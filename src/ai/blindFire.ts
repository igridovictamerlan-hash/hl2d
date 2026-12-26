/** Описание системы — docs/combat.md «Дым и огонь вслепую». */
import type { AiContext } from './AiContext';
import type { Character } from '../entities/Character';
import type { WeaponDef } from '../config/items';
import type { Vec2 } from '../core/math';
import { BLINDFIRE } from '../config/blindfire';
import { COMBAT } from '../config/combat';
import { throughSmoke } from '../world/visibility';
import { sideOf } from '../systems/Odds';

/** Откуда последний раз видел врага сам. */
interface Seen extends Vec2 {
  t: number;
}

/**
 * Куда стрелять сквозь завесу: точка в out, true — есть куда. Враг должен быть закрыт именно дымом (throughSmoke): за стеной и
 * на виду — не сюда. Порядок — от точного к «просто в дым»: своя цель, кто ранил или прижал, кого видели свои, откуда
 * стреляют, само облако, если бой только что был.
 */
export function blindSpot(self: Character, ctx: AiContext, w: WeaponDef, seen: Seen | null, out: Vec2): boolean {
  const B = BLINDFIRE;
  const { combat, map } = ctx;
  const now = combat.now;
  const reach = Math.min(w.range, w.effectiveRange * COMBAT.ai.maxRangeMul);
  let best = Infinity;
  const near = (x: number, y: number): number => {
    const d = Math.hypot(x - self.x, y - self.y);
    return d >= B.min && d <= reach && d < best ? d : -1;
  };
  const take = (x: number, y: number, age: number): boolean => {
    const d = near(x, y);
    if (d < 0 || !throughSmoke(map, self.x, self.y, x, y)) return false;
    best = d;
    const r = Math.min(B.spread[2], B.spread[0] + B.spread[1] * age);
    out.x = x + ctx.rng.range(-r, r);
    out.y = y + ctx.rng.range(-r, r);
    return true;
  };
  if (seen && now - seen.t < B.memory && take(seen.x, seen.y, now - seen.t)) return true;
  const a = self.lastAttacker;
  if (a && a.alive && !a.downed && now - self.lastHurt < B.hurt && take(a.x, a.y, 2)) return true;
  const s = self.suppressBy;
  if (s && s.alive && !s.downed && now - self.suppressAt < B.hurt && combat.isHostile(self, s) && take(s.x, s.y, 2)) return true;
  const side = sideOf(self);
  let found = false;
  if (side !== null && ctx.odds.enabled) for (const k of ctx.odds.contacts(side).values()) if (take(k.x, k.y, now - k.t)) found = true;
  if (found) return true;
  const shots = combat.shots;
  for (let i = shots.length - 1; i >= 0 && now - shots[i].t < 1; i--) {
    const q = shots[i];
    if (q.shooter !== self && q.shooter.alive && combat.isHostile(self, q.shooter) && take(q.x, q.y, 3)) return true;
  }
  if (now - self.lastHurt > B.heat && self.engagedUntil < now - B.heat) return false;
  for (const c of combat.smokes) {
    const d = near(c.x, c.y);
    if (d < 0 || !throughSmoke(map, self.x, self.y, c.x, c.y)) continue;
    best = d;
    const r = c.r * 0.75;
    out.x = c.x + ctx.rng.range(-r, r);
    out.y = c.y + ctx.rng.range(-r, r);
    found = true;
  }
  return found;
}
