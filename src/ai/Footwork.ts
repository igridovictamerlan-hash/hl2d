/** Описание системы — docs/combat.md «Живой бой». Приёмы живого игрока: распик из-за угла, стрейф, выучка и стиль. */
import type { Character } from '../entities/Character';
import type { AiContext } from './AiContext';
import type { Gunner } from './Gunner';
import type { Mover } from './Mover';
import type { Rng } from '../core/rng';
import type { Vec2 } from '../core/math';
import { lineOfSight } from '../world/visibility';
import { circleHitsSolid } from '../world/collision';
import { PLAYERLIKE, type FightStyle } from '../config/playerlike';
import { Dasher } from './Dasher';
import { SUPPRESS } from '../config/tactics';
import { FIELDCRAFT } from '../config/fieldcraft';
import { cpUnit } from '../config/factions';

export type PeekKind = 'quick' | 'jiggle' | 'wide' | 'hold';

const near: Character[] = [];
const KINDS = ['quick', 'jiggle', 'wide', 'hold'] as const;

/** Стиль боя бойца (по номеру — на всю жизнь один). */
export function styleOf(c: Character): FightStyle {
  const s = PLAYERLIKE.styles;
  return s[Math.floor(((Math.imul(c.id, 2654435761) >>> 0) / 4294967296) * s.length)];
}

/** Выучка 0..1: Легион и спецназ — мастера, рекруты и горожане — нет. */
export function skillOf(c: Character): number {
  const K = PLAYERLIKE.skill;
  if (c.faction === 'ota') return K.ota;
  if (c.faction === 'cp') return K.cp[cpUnit(c.rank).unit] ?? K.other;
  return (c.profession ? K.profession[c.profession] : undefined) ?? (c.faction === 'rebel' ? K.rebel : K.other);
}

/** Множитель по выучке: 0,5 — 1; мастер быстрее, новичок медленнее (на width поперёк всей шкалы). */
export function bySkill(c: Character, width: number): number {
  return 1 + (0.5 - skillOf(c)) * width;
}

/** Ноги бойца (один на Tactician): распик из-за угла и стрейф. Ходит напрямую (Mover.drive), без поиска пути. */
export class Footwork {
  /** Рывки, подкаты и нырки бойца (часть мира dash). */
  readonly dasher = new Dasher();
  kind: PeekKind = 'quick';
  /** Куда высунуться (кромка угла, откуда врага уже видно) и где ждать перед этим (чуть не доходя). */
  readonly edge: Vec2 = { x: 0, y: 0 };
  readonly lip: Vec2 = { x: 0, y: 0 };
  /** Распик выбран (prepare) и ждёт своей секунды. */
  prepared = false;
  /** Когда вышел. */
  since = 0;
  private limit = 0;
  private side = 1;
  private flip = 0;
  private hurtSeen = -1e9;

  /**
   * Приготовить распик из укрытия hide к точке «выглянуть» peek (угроза — threat): вид — по стилю и обстановке, кромка — первая
   * точка на этом пути, откуда угрозу видно. again — только что дразнил: теперь всерьёз.
   */
  prepare(self: Character, ctx: AiContext, hide: Vec2, peek: Vec2, threat: Vec2, unseen: number, again: boolean, low = false): void {
    const P = PLAYERLIKE.peek;
    const W = styleOf(self).peek;
    const rng = ctx.rng;
    // Врага давно не видно — чаще держит угол или выходит широко; прижат — только коротко.
    // Врагов больше (осторожный бой, low) — тоже только коротко.
    const pinned = low || self.suppress >= SUPPRESS.pinned * 0.6;
    const late = unseen > 3 ? 2 : 1;
    const w = [W.quick, again ? 0 : W.jiggle * (pinned ? 1.5 : 1), pinned ? 0 : W.wide * late, pinned ? 0 : W.hold * late];
    let r = rng.next() * (w[0] + w[1] + w[2] + w[3]);
    let k = 0;
    while (k < 3 && r >= w[k]) r -= w[k++];
    this.kind = KINDS[k];
    const dx = peek.x - hide.x;
    const dy = peek.y - hide.y;
    const len = Math.hypot(dx, dy) || 1;
    let at = len;
    for (let s = 4; s < len; s += 4) {
      if (lineOfSight(ctx.map, hide.x + (dx * s) / len, hide.y + (dy * s) / len, threat.x, threat.y)) {
        at = s;
        break;
      }
    }
    at = Math.min(Math.max(len, at + 6), at + P.margin[this.kind]);
    this.edge.x = hide.x + (dx * at) / len;
    this.edge.y = hide.y + (dy * at) / len;
    const lip = Math.max(0, at - PLAYERLIKE.hide.back);
    this.lip.x = hide.x + (dx * lip) / len;
    this.lip.y = hide.y + (dy * lip) / len;
    this.prepared = true;
  }

  /** Пошёл: часы распика. */
  begin(ctx: AiContext): void {
    this.prepared = false;
    this.since = ctx.combat.now;
    const [a, b] = PLAYERLIKE.peek.time[this.kind];
    this.limit = ctx.rng.range(a, b);
  }

  /** Распик: идёт к кромке, стреляет Gunner. cover — свой просит прикрыть: не уходить, пока просит. true — пора назад за угол. */
  peek(self: Character, ctx: AiContext, gunner: Gunner, mover: Mover, dt: number, cover: boolean): boolean {
    const P = PLAYERLIKE.peek;
    const now = ctx.combat.now;
    const t = now - this.since;
    const w = ctx.combat.weaponOf(self);
    self.standUntil = now + 0.2;
    if (w?.ammo && self.mag <= 0) return true;
    if (self.suppress >= SUPPRESS.pinned + 0.15) return true;
    // Ранили на распике — выученный сразу уходит (решает раз на ранение).
    if (self.lastHurt > this.since && self.lastHurt > this.hurtSeen) {
      this.hurtSeen = self.lastHurt;
      if (ctx.rng.chance(P.hurt + skillOf(self) * P.hurtSkill)) return true;
    }
    const d = Math.hypot(this.edge.x - self.x, this.edge.y - self.y);
    const seen = now - gunner.lastSeenAt.t < 0.1;
    if (this.kind === 'jiggle') {
      if (d < 4 || t > P.stuck * 0.6) return true;
    } else {
      // Быстрый и от угла: очередь дана — назад.
      if (!cover && this.kind !== 'wide' && self.lastFired > this.since && gunner.resting) return true;
      if (!cover && t > this.limit + (seen && self.lastFired < this.since ? 0.5 : 0)) return true;
      // Упёрся (свой на дороге, угол).
      if (t > P.stuck && d > 10 && !seen) return true;
    }
    if (this.kind === 'wide' && d < 6 && seen) this.strafe(self, ctx, gunner, mover, dt, gunner.lastSeenAt, null, 0);
    else if (d > 3) this.toward(self, mover, this.edge, P.speed);
    else {
      mover.stop();
      // Держит угол стоя на месте — можно присесть.
      if (this.kind === 'hold' && t > 0.5) self.standUntil = 0;
    }
    return false;
  }

  /** Шаг напрямую к точке со скоростью speed (у самой точки — мягче). */
  toward(self: Character, mover: Mover, p: Vec2, speed: number): void {
    const dx = p.x - self.x;
    const dy = p.y - self.y;
    const d = Math.hypot(dx, dy) || 1;
    const v = Math.min(speed, 24 + d * 8);
    mover.drive((dx / d) * v, (dy / d) * v);
  }

  /**
   * Стрейф: вбок от врага at, меняя сторону; издалека на очередь притормаживает, держит удобную дистанцию. home/leash — не
   * дальше своего поста (leash 0 — без поводка).
   */
  strafe(self: Character, ctx: AiContext, gunner: Gunner, mover: Mover, dt: number, at: Vec2, home: Vec2 | null, leash: number): void {
    const S = PLAYERLIKE.strafe;
    // Попали или прижимают — рывок вбок с линии огня.
    if (self.dash || this.dasher.aside(self, ctx, at, home, leash)) return;
    const rng: Rng = ctx.rng;
    const now = ctx.combat.now;
    const style = styleOf(self);
    const dx = at.x - self.x;
    const dy = at.y - self.y;
    const d = Math.hypot(dx, dy) || 1;
    const ux = dx / d;
    const uy = dy / d;
    this.flip -= dt;
    if (self.lastHurt > this.hurtSeen) {
      this.hurtSeen = self.lastHurt;
      if (rng.chance(S.hurt)) this.flip = 0;
    }
    if (this.flip <= 0) {
      this.flip = rng.range(S.flip[0], S.flip[1]);
      this.side = -this.side;
    }
    // Смекалка: свой закрыл линию огня — в ту сторону, где она чиста.
    if (ctx.combat.fieldcraft && gunner.clearSide !== 0 && gunner.blocked > FIELDCRAFT.line.wait * 0.5 && this.side !== gunner.clearSide) {
      this.side = gunner.clearSide;
      this.flip = Math.max(this.flip, 0.45);
    }
    const w = ctx.combat.weaponOf(self);
    const ideal = Math.max(S.dist[0], Math.min(S.dist[1], (w?.effectiveRange ?? 200) * S.ideal)) / style.rush;
    const rad = d > ideal * 1.3 ? S.close * style.rush : d < ideal * 0.6 ? -S.back : 0;
    const speed = S.speed * (gunner.resting || d < S.stand ? 1 : S.burst);
    self.standUntil = now + 0.25;
    for (const [s, r] of [[this.side, rad], [-this.side, rad], [this.side, 0], [0, rad]]) {
      if (s === 0 && r === 0) continue;
      const vx = -uy * s + ux * r;
      const vy = ux * s + uy * r;
      const l = Math.hypot(vx, vy);
      if (!this.free(self, ctx, vx / l, vy / l, home, leash)) continue;
      if (s === -this.side) this.side = s;
      mover.drive((vx / l) * speed, (vy / l) * speed);
      return;
    }
    mover.stop();
  }

  /** Свободен ли шаг в сторону (dx, dy): не стена, тот же уровень, не дальше поводка, не в своего. */
  private free(self: Character, ctx: AiContext, dx: number, dy: number, home: Vec2 | null, leash: number): boolean {
    const p = PLAYERLIKE.strafe.probe;
    const x = self.x + dx * p;
    const y = self.y + dy * p;
    if (circleHitsSolid(ctx.map, x, y + self.wallDy, self.bodyRadius)) return false;
    if (ctx.map.levelAt(x, y) !== ctx.map.levelAt(self.x, self.y)) return false;
    if (self.faction === 'cp' && ctx.response?.forbids(x, y)) return false;
    if (home && leash > 0) {
      const to = Math.hypot(x - home.x, y - home.y);
      if (to > leash && to > Math.hypot(self.x - home.x, self.y - home.y)) return false;
    }
    for (const o of ctx.entities.near(x, y, 20, near)) if (o !== self && o.alive && !o.downed && Math.hypot(o.x - x, o.y - y) < self.bodyRadius + o.bodyRadius) return false;
    return true;
  }
}
