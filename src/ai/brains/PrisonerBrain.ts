import type { Brain } from '../Brain';
import type { AiContext } from '../AiContext';
import type { Character } from '../../entities/Character';
import { Mover } from '../Mover';
import { faceMovement, faceTowards } from '../facing';
import { followAt, type FollowState } from '../following';
import { lineOfSight } from '../../world/visibility';
import { LAW } from '../../config/law';
import { CUFFS, CUSTODY } from '../../config/cuffs';
import { dist } from '../../core/math';
import { CHARACTER } from '../../config/entities';

/**
 * Задержанный (NPC или игрок): идёт за конвоиром в наручниках, заходит в камеру, сидит,
 * после срока выходит за ворота Управы (из тюрьмы — за её ворота). Этапы задаёт LawSystem (law.phase).
 */
export class PrisonerBrain implements Brain {
  readonly mover = new Mover(CHARACTER.walkSpeed);
  /** Вышел за ворота после отсидки — LawSystem вернёт прежний мозг. */
  done = false;
  private goal = -1;
  private readonly behind: FollowState = { repath: 0 };
  /** Сглаженный ход конвоира (leadBy); null — ещё не вёл. */
  private course: { x: number; y: number } | null = null;
  private stands = false;

  constructor(private readonly self: Character) {}

  get stateName(): string {
    return `задержан · ${this.self.law.phase}`;
  }

  private go(self: Character, ctx: AiContext, anchor: number): void {
    if (anchor < 0) return;
    if (anchor === this.goal && this.mover.status !== 'failed' && this.mover.status !== 'idle') return;
    this.goal = anchor;
    this.mover.goTo(self, ctx, anchor);
  }

  /**
   * Идёт впереди конвоира (LAW.escortHold): точка — на ahead px по ходу конвоира (куда ведёт его путь) и side px вбок;
   * догоняет её сам, без пути (рядом, стен между ними нет). Отстал или угол — false: следом по пути, как прежде.
   */
  private leadBy(self: Character, h: Character, ctx: AiContext, dt: number): boolean {
    const E = LAW.escortHold;
    const gap = dist(self.x, self.y, h.x, h.y);
    if (gap > E.maxGap || !lineOfSight(ctx.map, self.x, self.y, h.x, h.y)) return false;
    const hb = h.brain;
    const head = hb?.mover.heading(h) ?? null;
    const pace = Math.hypot(h.vx, h.vy);
    // Стоит конвоир — стоит и задержанный (лицом по ходу).
    const moving = pace > 8;
    // Игрок смотрит, куда мышь, а ведёт — куда идёт: взгляд по сторонам задержанного не мотает.
    let fx = head ? head.x : moving ? h.vx / pace : 0;
    let fy = head ? head.y : moving ? h.vy / pace : 0;
    if (!head && !moving && h.isPlayer && this.course) {
      fx = this.course.x;
      fy = this.course.y;
    } else if (!head && !moving) {
      fx = (self.x - h.x) / Math.max(1, gap);
      fy = (self.y - h.y) / Math.max(1, gap);
    }
    // Ход конвоира на повороте меняется скачком — задержанный обходит дугой, а не мечется (и не проходит сквозь него).
    const c = (this.course ??= { x: fx, y: fy });
    const was = Math.atan2(c.y, c.x);
    const da = Math.atan2(fy, fx) - was;
    let turn = Math.atan2(Math.sin(da), Math.cos(da));
    // Развернулся назад — в ту сторону, с которой задержанный и так стоит (side).
    if (turn < -2.8) turn += Math.PI * 2;
    const a = was + Math.sign(turn) * Math.min(Math.abs(turn) * Math.min(1, dt * E.turn), E.spin * dt);
    fx = c.x = Math.cos(a);
    fy = c.y = Math.sin(a);
    const tx = h.x + fx * E.ahead - fy * E.side.x;
    const ty = h.y + fy * E.ahead + fx * E.side.y;
    const d = dist(self.x, self.y, tx, ty);
    this.mover.stop();
    this.goal = -1;
    // Скорость конвоира + поправка к своей точке: на месте идёт с ним вровень, а не «догнал — встал — догоняет».
    this.stands = !moving && d < (this.stands ? E.stop * 2 : E.stop);
    if (this.stands) self.wantX = self.wantY = 0;
    else {
      // На крутом повороте — живее: иначе конвоир прошёл бы сквозь него.
      const pull = E.catchUp * (1 + Math.min(3, Math.abs(turn) * 1.5));
      const vx = h.vx + (tx - self.x) * pull;
      const vy = h.vy + (ty - self.y) * pull;
      const m = Math.min(1, E.speed / (Math.hypot(vx, vy) || 1));
      self.wantX = vx * m;
      self.wantY = vy * m;
    }
    faceTowards(self, self.x + fx * 40, self.y + fy * 40, dt);
    h.leading = self;
    return true;
  }

  /**
   * Стоит в наручниках: их застёгивают (первые CUFFS.time.on с — спиной к тому, кто застёгивает; руки уходят за спину), снимают
   * (Cuffs.start) или его оставили на месте (parked — на коленях). false — идёт с конвоиром.
   */
  private held(self: Character, h: Character, ctx: AiContext, dt: number): boolean {
    const now = ctx.law.now;
    const C = CUFFS.time;
    const p = ctx.player;
    const off = !!p && p.cuffing === self && p.cuffOff;
    const k = ctx.law.escortHold ? (now - self.law.since) / C.on : 1;
    const by = off ? p : k < 1 ? h : null;
    const B = CUSTODY.bind;
    self.bound = k >= 1 ? 1 : Math.max(0, Math.min(1, (k - B.from) / (B.to - B.from)));
    if (!h.isPlayer) h.cuffing = k < 1 && dist(self.x, self.y, h.x, h.y) < CUSTODY.grip.near ? self : h.cuffing === self ? null : h.cuffing;
    self.kneeling = !by && self.law.parked === true;
    if (!by && !self.law.parked) return false;
    if (h.leading === self) h.leading = null;
    this.course = null;
    this.goal = -1;
    this.mover.stop();
    this.mover.update(self, ctx, dt);
    self.wantX = self.wantY = 0;
    if (by) faceTowards(self, self.x * 2 - by.x, self.y * 2 - by.y, dt);
    return true;
  }

  update(self: Character, ctx: AiContext, dt: number): void {
    const law = self.law;
    switch (law.phase) {
      case 'cuffed': {
        const h = law.handler;
        if (!h) break;
        if (this.held(self, h, ctx, dt)) return;
        // Конвой «за локоть»: впереди конвоира по его ходу, руки за спиной; конвоир держит за руку (одного: остальные — следом).
        const other = h.leading;
        const taken = other !== null && other !== self && other.alive && other.law.phase === 'cuffed' && other.law.handler === h && !other.law.parked;
        if (ctx.law.escortHold && !taken && this.leadBy(self, h, ctx, dt)) return;
        if (h.leading === self) h.leading = null;
        this.course = null;
        this.goal = -1;
        followAt(self, ctx, this.mover, h, 28, 40, dt, this.behind, 160);
        break;
      }
      case 'entering': {
        self.bound = 1;
        self.kneeling = false;
        if (law.handler?.leading === self) law.handler.leading = null;
        const cell = ctx.law.cells[law.cell];
        if (cell) this.go(self, ctx, ctx.law.cellAnchor(cell, self));
        break;
      }
      case 'jailed':
        self.bound = 0;
        this.mover.stop();
        break;
      case 'releasing': {
        // Из тюрьмы — за её ворота, из КПЗ — за ворота Управы.
        const spot = ctx.law.releaseSpot.get(self);
        const gate = ctx.map.poisOf('nexus_gate')[0];
        if (!spot && !gate) {
          this.done = true;
          break;
        }
        const ts = ctx.map.tileSize;
        const a = spot ? ctx.nav.nearestWalkable(spot.x, spot.y, 6) : ctx.nav.nearestWalkable((gate.x + 0.5) * ts, (gate.y + 0.5) * ts, 6);
        this.go(self, ctx, a);
        if (this.mover.status === 'arrived' || this.mover.status === 'failed') this.done = true;
        break;
      }
    }
    this.mover.update(self, ctx, dt);
    faceMovement(self, ctx, dt);
  }
}
