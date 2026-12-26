/** Описание — docs/tavern.md («Дела»). */
import type { Brain } from '../Brain';
import type { AiContext } from '../AiContext';
import type { Character } from '../../entities/Character';
import type { Vec2 } from '../../core/math';
import { CitizenBrain } from './CitizenBrain';
import { Mover } from '../Mover';
import { Fists } from '../Fists';
import { faceMovement, faceTowards } from '../facing';
import { randomAnchorAround } from '../destinations';
import { CHARACTER } from '../../config/entities';
import { BAR_JOBS } from '../../config/tavernJobs';

/** Роль в деле: кого провожают, грабитель из засады, должник или обидчик. */
export type JobRole = 'client' | 'thug' | 'mark';

/**
 * Участник дела из бара — мозг на время дела (решает всё systems/TavernJobs, здесь — ноги и кулаки), потом прежний (finish).
 * Приказ один из трёх: go — к точке, chase — за человеком, иначе бродит вокруг home (должник). cower — сжался и стоит.
 */
export class JobBrain implements Brain {
  readonly mover = new Mover(CHARACTER.walkSpeed);
  readonly brawler: boolean;
  readonly contract = true;
  go: Vec2 | null = null;
  chase: Character | null = null;
  home: Vec2 | null = null;
  look: Vec2 | null = null;
  cower = false;
  /** Дело кончилось, пока мозг был отложен (арест, больница): вернётся — сразу отдаст место прежнему. */
  over = false;
  speed: number = CHARACTER.walkSpeed;
  /** Дошёл до go; сколько раз подряд не нашёл пути. */
  there = false;
  fails = 0;
  private readonly fists = new Fists();
  private repath = 0;
  private rest = 0;
  private sent: Vec2 | null = null;

  constructor(self: Character, ctx: AiContext, readonly role: JobRole, readonly saved: Brain | null) {
    this.brawler = role !== 'client';
    this.mover.crowdAware = role !== 'thug';
    if (saved instanceof CitizenBrain) this.mover.avoidZones = saved.avoid;
    ctx.combat.equip(self, null);
  }

  get stateName(): string {
    return `дело · ${this.role}`;
  }

  /** Дело кончено: прежний мозг, прежние заботы. */
  finish(self: Character): void {
    this.over = true;
    if (self.brain !== this) return;
    self.brain = this.saved;
    self.task = '';
    self.wantX = self.wantY = 0;
    if (this.saved instanceof CitizenBrain) {
      this.saved.idleLeft = 1;
      this.saved.fsm.change('idle');
    }
  }

  /** Идти к p шагом speed. */
  send(p: Vec2, speed = this.speed): void {
    this.go = p;
    this.chase = null;
    this.speed = speed;
    this.there = false;
    this.fails = 0;
  }

  stop(): void {
    this.go = null;
    this.chase = null;
    this.mover.stop();
  }

  update(self: Character, ctx: AiContext, dt: number): void {
    if (this.over) return this.finish(self);
    // Проверка, погоня, конвой — как у обычного жителя.
    if (self.law.phase !== 'none') {
      this.mover.stop();
      this.saved?.update(self, ctx, dt);
      return;
    }
    self.task = this.cower ? 'hands' : '';
    // Из тесного зала — сквозь гостей, как ходят и они сами.
    if (ctx.tavern?.inside(self, 30)) self.ghost = Math.max(self.ghost, 0.35);
    if (ctx.combat.knockedOut(self)) this.mover.stop();
    else if (this.brawler && this.fists.tick(self, ctx, this.mover, CHARACTER.walkSpeed, dt)) {
      this.sent = null;
      this.mover.update(self, ctx, dt);
      return;
    } else if (this.cower) this.mover.stop();
    else if (this.chase) this.after(self, ctx, this.chase, dt);
    else if (this.go) this.walk(self, ctx, this.go);
    else if (this.home) this.roam(self, ctx, this.home, dt);
    this.mover.update(self, ctx, dt);
    if (self.moveSpeed > 8) faceMovement(self, ctx, dt);
    else if (this.look) faceTowards(self, this.look.x, this.look.y, dt);
  }

  private after(self: Character, ctx: AiContext, o: Character, dt: number): void {
    this.mover.speed = this.speed;
    this.sent = null;
    if (Math.hypot(o.x - self.x, o.y - self.y) < self.radius + o.radius + 6) return this.mover.stop();
    if ((this.repath -= dt) > 0 && this.mover.status !== 'idle' && this.mover.status !== 'arrived' && this.mover.status !== 'failed') return;
    this.repath = 0.5;
    const a = ctx.nav.nearestWalkable(o.x, o.y, 2);
    if (a >= 0) this.mover.goTo(self, ctx, a);
  }

  private walk(self: Character, ctx: AiContext, p: Vec2): void {
    this.mover.speed = this.speed;
    const d = Math.hypot(p.x - self.x, p.y - self.y);
    const st = this.mover.status;
    if (d < 20 || (st === 'arrived' && this.sent === p && d < 60)) {
      this.there = true;
      this.mover.stop();
      return;
    }
    this.there = false;
    if (this.sent === p && st !== 'idle' && st !== 'arrived' && st !== 'failed') return;
    if (this.sent === p && st === 'failed') this.fails++;
    this.sent = p;
    const a = ctx.nav.nearestWalkable(p.x, p.y, 4);
    if (a >= 0) this.mover.goTo(self, ctx, a);
    else this.fails++;
  }

  /** Гуляет вокруг своего места, останавливается, озирается. */
  private roam(self: Character, ctx: AiContext, at: Vec2, dt: number): void {
    const st = this.mover.status;
    this.sent = null;
    this.mover.speed = CHARACTER.walkSpeed * 0.8;
    if (st === 'moving' || st === 'pending') return;
    if ((this.rest -= dt) > 0) return;
    this.rest = ctx.rng.range(3, 8);
    const R = BAR_JOBS.debt.roam;
    const a = randomAnchorAround(at, ctx, R[0], R[1], this.mover.avoidZones ?? new Set());
    if (a >= 0 && ctx.war.outdoors({ x: ctx.nav.worldX(a), y: ctx.nav.worldY(a) })) this.mover.goTo(self, ctx, a);
    else this.rest = 0.5;
  }
}
