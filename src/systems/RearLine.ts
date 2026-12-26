/** Описание системы — docs/fireteams.md «Тыл и патрульные». */
import type { AiContext } from '../ai/AiContext';
import type { Mover } from '../ai/Mover';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import { REARLINE } from '../config/rearline';
import { CHARACTER } from '../config/entities';
import { cpUnit } from '../config/factions';
import { retreatSpot } from '../ai/Tactics';
import { turnTowards } from '../ai/facing';
import { lineOfSight } from '../world/visibility';

/** Тыловой ли сотрудник: любой ВС, кроме спецназа и охраны (REARLINE.front). */
export function isRear(c: Character): boolean {
  return c.faction === 'cp' && !c.isPlayer && !REARLINE.front.includes(cpUnit(c.rank).id);
}

/** Отход тылового: от кого, куда, до какого времени там стоит. */
interface Back {
  x: number;
  y: number;
  to: Vec2 | null;
  until: number;
}

/**
 * Тыл ВС: впереди — спецназ, Легион и десант, все остальные держатся от известного врага дальше REARLINE.keep, что бы ни делали:
 * прочёсывали, стояли в оцеплении, осматривали место. Бой (врага видит) ведёт Tactician — он спрашивает здесь crowded.
 */
export class RearLine {
  enabled = true;
  /** Ударные на ногах: спецназ, Легион, десант. */
  private readonly strike: Character[] = [];
  private readonly backs = new Map<Character, Back>();
  private timer = 0;
  readonly stats = { backs: 0, held: 0 };

  constructor(private readonly ctx: AiContext) {}

  update(dt: number): void {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = REARLINE.every;
    this.strike.length = 0;
    for (const c of this.ctx.entities.list) {
      if (c.fit && (c.faction === 'ota' || (c.faction === 'cp' && cpUnit(c.rank).id === 'su3'))) this.strike.push(c);
    }
    for (const c of this.backs.keys()) if (!c.fit) this.backs.delete(c);
  }

  /** Есть ли ударные рядом с точкой: враг — их дело. */
  strikeNear(x: number, y: number): boolean {
    const R = REARLINE.strike;
    for (const c of this.strike) if (c.fit && Math.abs(c.x - x) < R && Math.abs(c.y - y) < R && Math.hypot(c.x - x, c.y - y) < R) return true;
    return false;
  }

  /** Известный враг ближе r px (ближайший), если он не одиночка без ударных рядом; null — держаться не от кого. */
  threat(c: Character, r: number): Vec2 | null {
    const now = this.ctx.combat.now;
    let best: Vec2 | null = null;
    let bestD = r;
    let n = 0;
    for (const [o, k] of this.ctx.odds.contacts(0)) {
      if (now - k.t > REARLINE.memory || !o.fit) continue;
      const d = Math.hypot(k.x - c.x, k.y - c.y);
      if (d > r * 1.6) continue;
      n++;
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    }
    return best && (n > 1 || this.strikeNear(best.x, best.y)) ? best : null;
  }

  /** Бой: враг (в at) слишком близко к тыловому — отойти. held — уже отходил: с запасом, чтобы не дёргаться. */
  crowded(c: Character, at: Vec2, enemies: number, posted: boolean, held: boolean): boolean {
    const d = Math.hypot(at.x - c.x, at.y - c.y);
    const keep = posted ? REARLINE.post : REARLINE.keep;
    return d > REARLINE.point && d < keep + (held ? REARLINE.slack : 0) && this.leaves(at, enemies);
  }

  /** Не его ли это враг: их несколько или рядом ударные. */
  leaves(at: Vec2, enemies: number): boolean {
    return enemies > 1 || this.strikeNear(at.x, at.y);
  }

  /**
   * Прочёсывание к p: там работают ударные — ближе не подходит, держит подход отсюда. Работают — значит, есть с кем (danger).
   * Раньше хватало спецназа поблизости, пусть он просто дежурит: на крик и на перестрелку, которая уже кончилась, патруль
   * приезжал, вставал в keep + stop px и стоял до отбоя — до двух с половиной минут.
   */
  waits(c: Character, p: Vec2): boolean {
    return this.enabled && isRear(c) && Math.hypot(p.x - c.x, p.y - c.y) < REARLINE.keep + REARLINE.stop && this.strikeNear(p.x, p.y) && this.danger(p);
  }

  /** Есть ли у места живой враг: видели не раньше calm с назад, известно, где он (WarSystem.lastKnown), или там идёт операция. */
  private danger(p: Vec2): boolean {
    const near = (q: Vec2): boolean => Math.hypot(q.x - p.x, q.y - p.y) < REARLINE.keep;
    const now = this.ctx.combat.now;
    for (const [o, k] of this.ctx.odds.contacts(0)) if (o.fit && now - k.t < REARLINE.calm && near(k)) return true;
    for (const [o, k] of this.ctx.war?.lastKnown ?? []) if (o.fit && near(k)) return true;
    return !!this.ctx.response?.ops.some((op) => !op.closed && near(op));
  }

  /** Дело у точки p (тело, место преступления), а там ещё стреляют: ждёт поодаль, лицом туда. true — ждёт. */
  halts(c: Character, p: Vec2, mover: Mover, dt: number): boolean {
    if (Math.hypot(p.x - c.x, p.y - c.y) > REARLINE.keep + REARLINE.stop) return false;
    const now = this.ctx.combat.now;
    let n = 0;
    for (const [o, k] of this.ctx.odds.contacts(0)) if (o.fit && now - k.t < REARLINE.calm && Math.hypot(k.x - p.x, k.y - p.y) < REARLINE.keep) n++;
    if (!n || !this.leaves(p, n)) return false;
    mover.stop();
    turnTowards(c, Math.atan2(p.y - c.y, p.x - c.x), dt, 3);
    this.stats.held += dt;
    return true;
  }

  /** Врага не видит, но он известен рядом: отойти из его вида и постоять. posted — на посту оцепления. true — занят. */
  backOff(c: Character, mover: Mover, dt: number, posted: boolean): boolean {
    if (!this.enabled) return false;
    const now = this.ctx.combat.now;
    let b = this.backs.get(c);
    // Бой далеко — ни отхода, ни проверок (обычный тик города).
    if (!b && !this.ctx.odds.contacts(0).size) return false;
    const near = this.threat(c, posted ? REARLINE.post : REARLINE.keep);
    if (near && (!b || (!b.to && now >= b.until) || Math.hypot(near.x - b.x, near.y - b.y) > REARLINE.slack)) {
      const [r0, r1] = REARLINE.away;
      const seen = lineOfSight(this.ctx.map, near.x, near.y, c.x, c.y);
      const to = retreatSpot(c, this.ctx, near, r0, r1, null, this.ctx.odds.of(c)?.back ?? null);
      // Отойти некуда и его тут не видно — просто стоит за стеной.
      if (!to && seen) {
        this.backs.delete(c);
        return false;
      }
      b = { x: near.x, y: near.y, to, until: now + REARLINE.hold };
      this.backs.set(c, b);
      this.stats.backs++;
      const a = to ? this.ctx.nav.nearestWalkable(to.x, to.y, 2) : -1;
      if (a >= 0) mover.goTo(c, this.ctx, a);
      else b.to = null;
    }
    if (!b) return false;
    if (near) b.until = now + REARLINE.hold;
    else if (now >= b.until) {
      this.backs.delete(c);
      mover.stop();
      return false;
    }
    if (b.to && Math.hypot(b.to.x - c.x, b.to.y - c.y) > 14 && mover.status !== 'failed' && mover.status !== 'arrived') {
      mover.speed = CHARACTER.runSpeed * 0.85;
      if (mover.status === 'idle') b.to = null;
      return true;
    }
    b.to = null;
    mover.stop();
    turnTowards(c, Math.atan2(b.y - c.y, b.x - c.x), dt, 4);
    return true;
  }

  /** Где ждать следователю при штурме места (x, y): в стороне stage, дальше REARLINE.back[0] и вне вида. */
  behind(x: number, y: number, stage: Vec2): Vec2 {
    const { nav, map } = this.ctx;
    const base = Math.atan2(stage.y - y, stage.x - x);
    const [r0, r1] = REARLINE.back;
    let first: Vec2 | null = null;
    for (let k = 0; k < 18; k++) {
      const turn = (k % 2 ? 1 : -1) * Math.ceil((k % 9) / 2) * 0.28;
      const r = k < 9 ? r0 : r1;
      const a = nav.nearestWalkable(x + Math.cos(base + turn) * r, y + Math.sin(base + turn) * r, 2);
      if (a < 0) continue;
      const p = { x: nav.worldX(a), y: nav.worldY(a) };
      if (map.levelAt(p.x, p.y) !== 'city') continue;
      if (!lineOfSight(map, x, y, p.x, p.y)) return p;
      first ??= p;
    }
    return first ?? stage;
  }
}
