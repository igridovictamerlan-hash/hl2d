/** Описание системы — docs/combat.md «Рывки и выносливость». Когда рвётся боец ИИ: к укрытию, с линии огня, за угол, от гранаты. */
import type { Character } from '../entities/Character';
import type { AiContext } from './AiContext';
import type { Vec2 } from '../core/math';
import { circleHitsSolid } from '../world/collision';
import { dashLength } from '../entities/dash';
import { skillOf } from './Footwork';
import { DASH, type DashKind } from '../config/dash';
import { SUPPRESS } from '../config/tactics';

const A = DASH.ai;
const near: Character[] = [];
const STEP = 10;

/** Шанс рвануть по выучке: мастер — почти всегда, рекрут — изредка. */
export function dashChance(c: Character, lo: number, hi: number): number {
  return lo + (hi - lo) * Math.pow(skillOf(c), A.pow);
}

/** Откат между рывками бойца, с. */
function every(c: Character): number {
  return A.every[0] + (A.every[1] - A.every[0]) * skillOf(c);
}

/** Свободна ли прямая из места бойца на len px в сторону (dx, dy): ни стены, ни людей, ни запретной для него зоны. */
export function clearRun(self: Character, ctx: AiContext, dx: number, dy: number, len: number): boolean {
  const lvl = ctx.map.levelAt(self.x, self.y);
  for (let s = Math.min(STEP, len); ; s = Math.min(len, s + STEP)) {
    const x = self.x + dx * s;
    const y = self.y + dy * s;
    if (circleHitsSolid(ctx.map, x, y + self.wallDy, self.bodyRadius - 1) || ctx.map.levelAt(x, y) !== lvl) return false;
    if (s >= len) break;
  }
  const ex = self.x + dx * len;
  const ey = self.y + dy * len;
  if (self.faction === 'cp' && ctx.response?.forbids(ex, ey)) return false;
  for (const o of ctx.entities.near(self.x + (dx * len) / 2, self.y + (dy * len) / 2, len / 2 + 20, near)) {
    if (o === self || !o.alive || o.downed) continue;
    // Тело у прямой — налетит.
    const px = o.x - self.x;
    const py = o.y - self.y;
    const along = px * dx + py * dy;
    if (along > 4 && along < len + o.bodyRadius && Math.abs(px * dy - py * dx) < self.bodyRadius + o.bodyRadius) return false;
  }
  return true;
}

/** Рывки бойца (один на Tactician): помнит, на что уже решался, и когда отдохнёт. Без части мира dash — ничего не делает. */
export class Dasher {
  private nextAt = -1e9;
  /** Перебежка (укрытие) и ранение, по которым уже решил. */
  private spot: unknown = null;
  private hurtSeen = -1e9;
  private pressSeen = -1e9;

  /** Пора ли вообще: часть мира включена, откат вышел, силы с запасом, подкат — с разбега. */
  private ready(self: Character, ctx: AiContext, kind: DashKind): boolean {
    const D = ctx.combat.dashes;
    return D.on && ctx.combat.now >= this.nextAt && D.can(self, kind) && self.stamina >= D.cost(self, kind) + A.keep;
  }

  private go(self: Character, ctx: AiContext, kind: DashKind, ang: number, len: number): boolean {
    if (!ctx.combat.dashes.start(self, kind, ang, len)) return false;
    this.nextAt = ctx.combat.now + every(self) * ctx.rng.range(0.8, 1.2);
    return true;
  }

  /**
   * Последние метры до укрытия to под огнём: с разбега — подкат, прижат или ранен — нырок, с шага — рывок. key — какое укрытие:
   * на каждое решает один раз.
   */
  toCover(self: Character, ctx: AiContext, to: Vec2, key: unknown): boolean {
    const C = A.cover;
    const D = ctx.combat.dashes;
    if (!D.on || this.spot === key) return false;
    const dx = to.x - self.x;
    const dy = to.y - self.y;
    const left = Math.hypot(dx, dy);
    if (left < C.near || left > C.far) return false;
    const fast = self.moveSpeed >= DASH.slideFrom;
    const hot = self.suppress >= C.press || ctx.combat.now - self.lastHurt < C.hurt;
    if (!this.ready(self, ctx, fast ? 'slide' : 'dash')) return false;
    // Разгоняется — подождёт: с разбега выйдет подкат.
    if (!fast && left > C.runup && Math.hypot(self.wantX, self.wantY) >= DASH.slideFrom) return false;
    // Дотягивается ли подкатом (рывком) отсюда: нет — бежит дальше, решит ближе.
    const kind: DashKind = fast ? 'slide' : 'dash';
    if (left > dashLength(kind) * (1 - DASH.heavy * Math.min(1.5, self.burden))) return false;
    if (!clearRun(self, ctx, dx / left, dy / left, left)) return false;
    this.spot = key;
    if (!ctx.rng.chance(dashChance(self, C.lo, C.hi))) return false;
    const dive = hot && ctx.rng.chance(C.dive) && this.ready(self, ctx, 'dive');
    return this.go(self, ctx, dive ? 'dive' : kind, Math.atan2(dy, dx), left);
  }

  /** Назад за угол с распика: ранен или прижат — рывком. */
  back(self: Character, ctx: AiContext, to: Vec2): boolean {
    const B = A.back;
    const left = Math.hypot(to.x - self.x, to.y - self.y);
    if (left < B.near || this.hurtSeen === self.lastHurt || !this.ready(self, ctx, 'dash')) return false;
    this.hurtSeen = self.lastHurt;
    if (!clearRun(self, ctx, (to.x - self.x) / left, (to.y - self.y) / left, left) || !ctx.rng.chance(dashChance(self, B.lo, B.hi))) return false;
    return this.go(self, ctx, 'dash', Math.atan2(to.y - self.y, to.x - self.x), left);
  }

  /** На открытом под огнём врага at: попали или прижимают — рывок вбок с линии огня (home/leash — не дальше своего поста). */
  aside(self: Character, ctx: AiContext, at: Vec2, home: Vec2 | null, leash: number): boolean {
    const S = A.side;
    const now = ctx.combat.now;
    const hurt = now - self.lastHurt < S.hurt && self.lastHurt !== this.hurtSeen;
    // Пули рядом — решает не чаще раза в секунду.
    const pressed = self.suppress >= SUPPRESS.pinned * 0.6 && now - self.suppressAt < S.hurt && now - this.pressSeen > 1;
    if ((!hurt && !pressed) || !this.ready(self, ctx, 'dash')) return false;
    if (hurt) this.hurtSeen = self.lastHurt;
    this.pressSeen = now;
    if (!ctx.rng.chance(dashChance(self, S.lo, S.hi))) return false;
    const d = Math.hypot(at.x - self.x, at.y - self.y) || 1;
    const ux = (at.x - self.x) / d;
    const uy = (at.y - self.y) / d;
    const len = ctx.rng.range(S.len[0], S.len[1]);
    const first = ctx.rng.chance(0.5) ? 1 : -1;
    for (const s of [first, -first]) {
      const dx = -uy * s;
      const dy = ux * s;
      if (home && leash > 0 && Math.hypot(self.x + dx * len - home.x, self.y + dy * len - home.y) > leash) continue;
      if (clearRun(self, ctx, dx, dy, len)) return this.go(self, ctx, 'dash', Math.atan2(dy, dx), len);
    }
    return false;
  }
}

/** Нырок от гранаты в сторону (dx, dy): решает раз на гранату (Dodge помнит). Откат рывков тут не в счёт — жить хочется. */
export function diveAway(self: Character, ctx: AiContext, dx: number, dy: number): boolean {
  const D = ctx.combat.dashes;
  if (!D.can(self, 'dive') || !D.enough(self, 'dive')) return false;
  let len = dashLength('dive');
  while (len > 30 && !clearRun(self, ctx, dx, dy, len)) len -= 20;
  return len > 30 && ctx.rng.chance(dashChance(self, A.grenade.lo, A.grenade.hi)) && D.start(self, 'dive', Math.atan2(dy, dx), len);
}
