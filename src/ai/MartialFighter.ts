/** Описание — docs/melee.md «Школы боя». */
import type { Character } from '../entities/Character';
import type { MeleeAttack } from '../entities/meleeState';
import type { AiContext } from './AiContext';
import type { Mover } from './Mover';
import { MARTIAL, SCHOOLS } from '../config/martial';
import { edge, fightK, fightRank, fightSkill, pickMove } from '../entities/martial';
import { faceTowards } from './facing';

type Mode = 'circle' | 'press' | 'back' | 'guard';
const A = MARTIAL.ai;
const near: Character[] = [];
const mix = (r: readonly [number, number], k: number): number => r[0] + (r[1] - r[0]) * k;

/**
 * Боец со школой (config/martial.ts): ходит кругом на своей дистанции, заходит целой комбинацией, отходит. Замах видит не сразу
 * (react — по уровню) и отвечает по-своему: боксёр уклоняется, самбист перехватывает руку, каратист отшагивает, уличный
 * закрывается или машет навстречу; ушёл или перехватил — бьёт контрприёмом. Лежачего не трогает: ждёт, пока встанет. На одного
 * лезут не больше двоих — остальные ходят кругом. Выдохся — отходит отдышаться. Чем выше ранг, тем чаще вместо серии — приём
 * (MARTIAL.move): бросок, вертушка, а то и пять ударов подряд.
 */
export class MartialFighter {
  private mode: Mode = 'circle';
  private until = 0;
  private strikes = 0;
  private dir: 1 | -1 = 1;
  private seen: MeleeAttack | null = null;
  /** Замах, на который сейчас ответит, и когда. */
  private threat: MeleeAttack | null = null;
  private from: Character | null = null;
  private reactAt = 0;
  private stuck = 0;
  private shoutAt = 0;
  private waited = false;
  /** Когда решится на приём; −1 — ещё не прикидывал. */
  private moveAt = -1;
  private met = 0;

  constructor(private readonly self: Character) {}

  tick(o: Character, ctx: AiContext, mover: Mover, walk: number, dt: number): void {
    const { self } = this;
    const melee = ctx.combat.melee;
    const rng = ctx.rng;
    const now = ctx.combat.now;
    const m = self.melee;
    m.stance = Math.max(m.stance, now + 0.5);
    // Проводит приём: дальше всё само.
    if (m.move) {
      melee.guard(self, false);
      this.mode = 'press';
      this.strikes = 0;
      this.until = now + 0.25;
      mover.stop();
      return;
    }
    // Лежит, летит, сбит — не до шагов.
    if (melee.lying(self) || m.stagger > now) {
      if (!melee.lying(self)) faceTowards(self, o.x, o.y, dt);
      melee.guard(self, false);
      m.press = null;
      if (this.mode === 'press') this.rest(now, rng.range(0.1, 0.4));
      mover.stop();
      return;
    }
    faceTowards(self, o.x, o.y, dt);
    const school = SCHOOLS[fightSkill(self).school];
    const P = school.ai;
    const k = fightK(self);
    const dx = o.x - self.x;
    const dy = o.y - self.y;
    const d = Math.hypot(dx, dy) || 1;
    const ux = dx / d;
    const uy = dy / d;
    const reach = melee.reachOf(self);

    if (melee.lying(o)) return this.respect(ctx, mover, walk, d, ux, uy);
    this.waited = false;
    this.watch(ctx, k);
    const upper = edge(self, o);
    if (this.moveAt < 0) this.moveAt = now + this.nextMove(ctx, upper) * rng.next();
    // Ушёл от удара или перехватил — момент для контрприёма, а мастеру — и для целого приёма.
    if (m.counter > now && this.mode !== 'press') {
      if (m.counter !== this.met) {
        this.met = m.counter;
        if (upper > 0 && rng.chance(MARTIAL.move.counter[fightRank(self)] * Math.min(1, upper) * 0.5)) this.moveAt = now;
      }
      this.go(o, now, 1);
    }

    let vx = 0;
    let vy = 0;
    switch (this.mode) {
      case 'guard':
        melee.guard(self, true);
        vx = -ux * walk * 0.3;
        vy = -uy * walk * 0.3;
        if (now >= this.until) {
          melee.guard(self, false);
          m.parryOk = false;
          if (rng.chance(0.6)) this.go(o, now, melee.combosOf(self, 'fists')[0].length);
          else this.rest(now, rng.range(A.wait[0], A.wait[1]) * P.wait);
        }
        break;
      case 'back':
        melee.guard(self, false);
        vx = (-ux - uy * this.dir * 0.5) * walk * 0.9;
        vy = (-uy + ux * this.dir * 0.5) * walk * 0.9;
        if (now >= this.until) this.rest(now, rng.range(A.wait[0], A.wait[1]) * P.wait * (1.25 - 0.5 * k));
        break;
      case 'circle': {
        melee.guard(self, false);
        const free = melee.mayPress(self, o);
        // «Челнок»: боксёр и каратист пружинят вперёд-назад.
        const bob = P.bob * Math.sin(now * 7 + self.id * 1.7) * 7;
        const keep = reach + P.band + (free ? 0 : A.ring) + bob;
        const radial = Math.max(-1, Math.min(1, (d - keep) / 10));
        vx = (-uy * this.dir * P.circle + ux * radial * 0.9) * walk;
        vy = (ux * this.dir * P.circle + uy * radial * 0.9) * walk;
        if (rng.chance(dt / A.turn)) this.dir = this.dir === 1 ? -1 : 1;
        // Выдохся — ждёт, пока силы вернутся; толпой не лезут — ждёт очереди.
        if (now >= this.until && free && !(ctx.combat.dashes.on && self.stamina < A.tired)) {
          const pressed = o.melee.press === self && o.melee.pressUntil > now;
          if (pressed && fightSkill(self).school !== 'street' && rng.chance(A.hold)) this.until = now + rng.range(0.25, 0.5);
          else this.go(o, now, 9);
        }
        break;
      }
      case 'press':
        melee.guard(self, false);
        m.press = o;
        m.pressUntil = now + 0.4;
        if (d > reach - 3) {
          vx = ux * walk * P.press;
          vy = uy * walk * P.press;
        }
        if (upper > 0 && now >= this.moveAt && this.strikes > 0 && d <= reach + 6 && melee.ready(self)) {
          const style = melee.styleOf(self);
          const t = style && pickMove(rng, self, o, style, m.lastMove);
          this.moveAt = now + this.nextMove(ctx, upper);
          if (t && melee.perform(self, o, t)) {
            this.shout(ctx, MARTIAL.shout.show, school.lines);
            break;
          }
        }
        if (this.strikes > 0 && d <= reach && melee.ready(self)) {
          melee.start(self, o.x, o.y);
          this.strikes--;
          const s = m.attack?.strike;
          if (s) this.shout(ctx, s.show ? MARTIAL.shout.show : MARTIAL.shout.chance, school.lines);
          // Тяжёлым комбинация кончается; новичок и сам сбивается.
          if (s?.heavy || rng.chance(mix(A.stop, k))) this.strikes = 0;
        }
        if ((this.strikes <= 0 && !melee.attacking(self)) || now >= this.until) {
          m.press = null;
          this.mode = 'back';
          this.until = now + rng.range(A.back[0], A.back[1]);
        }
        break;
    }
    if (Math.hypot(vx, vy) > 10 && self.moveSpeed < 8) {
      if ((this.stuck += dt) > 0.4) {
        this.dir = this.dir === 1 ? -1 : 1;
        this.stuck = 0;
      }
    } else this.stuck = 0;
    mover.drive(vx, vy);
  }

  /** Заметил замах — через react с отвечает: уклон, перехват, блок, шаг назад или удар навстречу. */
  private watch(ctx: AiContext, k: number): void {
    const { self } = this;
    const melee = ctx.combat.melee;
    const rng = ctx.rng;
    const now = ctx.combat.now;
    const W = A.wary;
    const wary = now - self.melee.struckAt < W.time;
    // Замахнулся на него кто угодно — не только тот, с кем сейчас дерётся.
    if (!this.threat || this.threat.done) {
      for (const x of ctx.entities.near(self.x, self.y, A.watch, near)) {
        const a = x.melee.attack;
        if (!a || a.done || a === this.seen || a.aim !== self) continue;
        this.seen = a;
        this.threat = a;
        this.from = x;
        this.reactAt = a.start + mix(A.react, k) * rng.range(0.75, 1.3) * (wary ? W.react : 1);
        break;
      }
    }
    const t = this.threat;
    const o = this.from;
    if (!t || !o) return;
    if (t.done) {
      this.threat = null;
      return;
    }
    if (now < this.reactAt) return;
    this.threat = null;
    // В своём замахе уже не передумать.
    const side = Math.cos(Math.atan2(o.y - self.y, o.x - self.x) - self.facing) < 0.3 ? A.behind : 1;
    if (melee.attacking(self) || !rng.chance(Math.min(0.96, mix(A.defend, k) + (wary ? W.defend : 0)) * side)) return;
    const d = Math.hypot(o.x - self.x, o.y - self.y);
    const P = SCHOOLS[fightSkill(self).school].ai;
    const s = t.strike;
    // Захват — только разорвать дистанцию или ударить первым; удар по ногам уклоном не взять; тяжёлый блоком не удержать.
    const grab = s.limb === 'grab';
    const slip = grab || s.aim === 'low' || self.melee.evadeNext > now ? 0 : P.slip * (s.heavy ? 1.6 : 1);
    const parry = grab || s.heavy ? 0 : P.parry * k;
    const block = grab ? 0 : P.block * (s.heavy ? 0.3 : 1);
    const step = P.step * (s.heavy || grab ? 1.6 : 1);
    const hit = melee.ready(self) && d <= melee.reachOf(self) ? P.hit * (grab ? 2 : 1) : 0;
    let r = rng.next() * (slip + parry + block + step + hit);
    const from = Math.atan2(self.y - o.y, self.x - o.x);
    if ((r -= slip) < 0) {
      if (melee.evade(self, from)) return;
    }
    const caught = (r -= parry) < 0;
    if (caught || (r -= block) < 0) {
      this.mode = 'guard';
      this.until = now + rng.range(A.guard[0], A.guard[1]);
      self.melee.press = null;
      self.melee.parryOk = caught && rng.chance(0.45 + 0.5 * k);
      melee.guard(self, true);
    } else if ((r -= step) < 0) {
      this.mode = 'back';
      this.until = now + A.back[0];
      self.melee.press = null;
    } else if (hit > 0) melee.start(self, o.x, o.y);
  }

  /** Соперник на земле — отойти и дать встать. */
  private respect(ctx: AiContext, mover: Mover, walk: number, d: number, ux: number, uy: number): void {
    const { self } = this;
    const now = ctx.combat.now;
    ctx.combat.melee.guard(self, false);
    self.melee.press = null;
    if (!this.waited) {
      this.waited = true;
      if (ctx.rng.chance(A.taunt)) this.shout(ctx, 1, MARTIAL.taunts);
    }
    this.rest(now, 0.25);
    const go = d < A.respect ? -0.8 : 0;
    mover.drive((ux * go - uy * this.dir * 0.25) * walk, (uy * go + ux * this.dir * 0.25) * walk);
  }

  /** Через сколько с решится на следующий приём. */
  private nextMove(ctx: AiContext, upper: number): number {
    return upper > 0 ? (MARTIAL.move.every[fightRank(this.self)] / upper) * ctx.rng.range(0.6, 1.4) : 3;
  }

  private go(o: Character, now: number, strikes: number): void {
    this.mode = 'press';
    this.strikes = strikes;
    this.until = now + A.press;
    this.self.melee.press = o;
    this.self.melee.pressUntil = now + 0.4;
  }

  private rest(now: number, time: number): void {
    this.mode = 'circle';
    // Повалялся на земле — новичок не спешит обратно.
    this.until = now + time * (1 + A.shy * Math.min(3, this.self.melee.downs) * (1 - fightK(this.self)));
  }

  private shout(ctx: AiContext, chance: number, lines: readonly string[]): void {
    const now = ctx.law.now;
    if (now < this.shoutAt || !ctx.rng.chance(chance)) return;
    this.shoutAt = now + MARTIAL.shout.every;
    this.self.say(ctx.rng.pick(lines), now, 1.4);
  }
}
