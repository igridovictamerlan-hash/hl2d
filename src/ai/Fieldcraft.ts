/** Описание системы — docs/combat.md «Смекалка». Поверх решения мозга: шаг из-за спины своего и уход из огня. */
import type { Character } from '../entities/Character';
import type { AiContext } from './AiContext';
import { Gunner } from './Gunner';
import { tacticianOf } from './Teamwork';
import { dashChance } from './Dasher';
import { circleHitsSolid } from '../world/collision';
import { FIELDCRAFT } from '../config/fieldcraft';
import { CHARACTER } from '../config/entities';
import { CROUCH } from '../config/tactics';
import { dashLength } from '../entities/dash';

const F = FIELDCRAFT.fire;
const DIRS = 16;
/** Куда бежит из огня (на ~0,3 с) и решал ли уже, нырять ли (раз на то, как загорелся). */
const plan = new WeakMap<Character, { x: number; y: number; until: number }>();
const rolled = new WeakMap<Character, number>();

/** Насколько точка глубоко в пламени, px (с запасом pad от кромки); 0 — снаружи. */
function depth(ctx: AiContext, x: number, y: number, pad: number): number {
  let deep = 0;
  for (const f of ctx.combat.fires) deep = Math.max(deep, f.r + pad - Math.hypot(x - f.x, y - f.y));
  return deep;
}

/**
 * Огонь: в пламени — бежит наружу коротким свободным путём (выученный — нырком, кувырок сбивает пламя); загорелся и уже
 * снаружи — кувыркается; идёт в пламя — останавливается у кромки или обходит её. true — решение мозга перебито.
 */
export function escapeFire(self: Character, ctx: AiContext): boolean {
  const combat = ctx.combat;
  const now = combat.now;
  const burning = self.burnUntil > now;
  if ((!burning && !combat.fires.length) || self.dash) return false;
  const p = self.law.phase;
  if (p === 'cuffed' || p === 'jailed' || self.draggedBy || self.seated || self.inBed) return false;
  const deep = combat.fires.length ? depth(ctx, self.x, self.y, F.edge) : 0;
  const dashes = combat.dashes;
  if (deep > 0) {
    let go = plan.get(self);
    if (!go || now >= go.until) {
      if (!go) combat.craftStats.fire++;
      go = { ...wayOut(self, ctx), until: now + 0.3 };
      plan.set(self, go);
    }
    if (roll(self, ctx, burning) && dashes.start(self, 'dive', Math.atan2(go.y, go.x), Math.max(44, deep + 16))) return true;
    self.wantX = go.x * CHARACTER.runSpeed;
    self.wantY = go.y * CHARACTER.runSpeed;
    self.aiming = false;
    self.standUntil = now + 0.2;
    return true;
  }
  plan.delete(self);
  // Снаружи, но ещё горит — по земле, если есть куда.
  if (burning && self.burnUntil - now > F.roll + 0.3 && roll(self, ctx, true)) {
    const len = dashLength('dive') * 0.6;
    const base = Math.hypot(self.wantX, self.wantY) > 20 ? Math.atan2(self.wantY, self.wantX) : self.facing + Math.PI / 2;
    for (const k of [0, 1, -1, 2, -2, 3]) {
      const a = base + (k * Math.PI) / 3;
      if (open(self, ctx, Math.cos(a), Math.sin(a), len) && dashes.start(self, 'dive', a, len)) return true;
    }
  }
  // Идёт в пламя — не идёт: вдоль кромки, а некуда — ждёт, пока догорит.
  if (!combat.fires.length || self.wantX * self.wantX + self.wantY * self.wantY < 1) return false;
  const nx = self.x + self.wantX * F.ahead;
  const ny = self.y + self.wantY * F.ahead;
  for (const f of combat.fires) {
    const R = f.r + F.edge;
    if (Math.hypot(nx - f.x, ny - f.y) >= R) continue;
    const d = Math.hypot(self.x - f.x, self.y - f.y) || 1;
    const rx = (self.x - f.x) / d;
    const ry = (self.y - f.y) / d;
    const into = self.wantX * rx + self.wantY * ry;
    if (into >= 0) continue;
    // Убрать из шага то, что ведёт внутрь: остаётся шаг вдоль кромки.
    self.wantX -= into * rx;
    self.wantY -= into * ry;
  }
  return false;
}

/** Решился ли кувыркнуться (раз на поджог; выученный — чаще). */
function roll(self: Character, ctx: AiContext, burning: boolean): boolean {
  const D = ctx.combat.dashes;
  if (!burning || !D.on || !D.can(self, 'dive') || !D.enough(self, 'dive', 0.5)) return false;
  const last = rolled.get(self) ?? -1e9;
  if (ctx.combat.now - last < 2) return false;
  rolled.set(self, ctx.combat.now);
  return ctx.rng.chance(dashChance(self, F.lo, F.hi));
}

/** Свободен ли путь на len px: ни стены, ни огня в конце. */
function open(self: Character, ctx: AiContext, dx: number, dy: number, len: number): boolean {
  for (let s = 12; s <= len; s += 12) if (circleHitsSolid(ctx.map, self.x + dx * s, self.y + self.wallDy + dy * s, self.bodyRadius - 1)) return false;
  return depth(ctx, self.x + dx * len, self.y + dy * len, 0) <= 0;
}

/** Кратчайший свободный путь из пламени (единичный вектор); всё закрыто — прочь от середины ближайшего огня. */
function wayOut(self: Character, ctx: AiContext): { x: number; y: number } {
  let best = Infinity;
  let bx = 0;
  let by = 0;
  for (let k = 0; k < DIRS; k++) {
    const a = (k / DIRS) * Math.PI * 2;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    for (let s = 10; s <= 160; s += 10) {
      const x = self.x + dx * s;
      const y = self.y + dy * s;
      if (s >= best || circleHitsSolid(ctx.map, x, y + self.wallDy, self.bodyRadius - 2)) break;
      if (depth(ctx, x, y, F.edge) > 0) continue;
      best = s;
      bx = dx;
      by = dy;
      break;
    }
  }
  if (best < Infinity) return { x: bx, y: by };
  let f = ctx.combat.fires[0];
  for (const o of ctx.combat.fires) if (Math.hypot(o.x - self.x, o.y - self.y) < Math.hypot(f.x - self.x, f.y - self.y)) f = o;
  const d = Math.hypot(self.x - f.x, self.y - f.y);
  return d > 1 ? { x: (self.x - f.x) / d, y: (self.y - f.y) / d } : { x: 1, y: 0 };
}

/**
 * Шаг из-за спины своего, который стоит на линии огня (Gunner.unmask решил, куда): только если мозг велел стоять и боец не
 * в распике и не прячется за углом (Tactician). true — шагает.
 */
export function sidestep(self: Character, ctx: AiContext): boolean {
  const now = ctx.combat.now;
  const g = (self.brain as { gunner?: unknown } | null)?.gunner;
  if (!(g instanceof Gunner) || now >= g.step.until || self.dash) return false;
  const mode = tacticianOf(self)?.mode ?? 'none';
  const moving = self.wantX * self.wantX + self.wantY * self.wantY >= CROUCH.npcStill * CROUCH.npcStill;
  const dx = g.step.x - self.x;
  const dy = g.step.y - self.y;
  const d = Math.hypot(dx, dy);
  if (moving || (mode !== 'none' && mode !== 'hold' && mode !== 'strafe') || d < 3 || !g.target || self.law.phase !== 'none' || ctx.combat.busy(self)) {
    g.step.until = -1e9;
    return false;
  }
  const v = Math.min(FIELDCRAFT.line.speed, 24 + d * 8);
  self.wantX = (dx / d) * v;
  self.wantY = (dy / d) * v;
  self.standUntil = now + 0.2;
  return true;
}
