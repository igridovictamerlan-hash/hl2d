/** Описание — docs/tavern.md («Наёмники»). */
import type { Brain } from '../Brain';
import type { AiContext } from '../AiContext';
import type { Character } from '../../entities/Character';
import type { Hand } from '../../systems/HiredHands';
import { CitizenBrain } from './CitizenBrain';
import { Mover } from '../Mover';
import { Gunner } from '../Gunner';
import { Fists } from '../Fists';
import { HatchTravel } from '../HatchTravel';
import { faceMovement, faceTowards } from '../facing';
import { banditFight, endBanditFight, followColumn, newBanditFight, watchSector } from '../Tactics';
import { lineOfSight } from '../../world/visibility';
import { CHARACTER } from '../../config/entities';
import { DOWNED } from '../../config/tactics';
import { HANDS } from '../../config/tavernJobs';

/**
 * Наёмник из бара — мозг на время договора (systems/HiredHands), потом прежний (finish): идёт колонной за нанимателем, лезет за
 * ним в люк, на месте смотрит в свой сектор; ствол до боя в кармане. Нанимателя бьют (или он бьёт) — в драку: против кулаков —
 * кулаками (Brawls), против ствола и стражи — своим стволом, из укрытий, как бандиты. Нанимателя ранили — поднимает.
 */
export class HirelingBrain implements Brain {
  readonly mover = new Mover(CHARACTER.walkSpeed);
  readonly gunner: Gunner;
  readonly brawler = true;
  readonly contract = true;
  private readonly bandit = newBanditFight();
  private readonly fists = new Fists();
  private readonly travel = new HatchTravel();
  private readonly column = { repath: 0 };
  private repath = 0;
  private foughtAt = -1e9;
  private aidSaid = false;
  /** К врагу не пройти — до этого времени бой не искать; к кому обернуться. */
  private blocked = -1e9;
  private turn: Character | null = null;
  /** Договор кончился, пока мозг был отложен (арест, больница): вернётся — сразу отдаст место прежнему. */
  over = false;

  constructor(_self: Character, ctx: AiContext, readonly hand: Hand, readonly saved: Brain | null) {
    this.gunner = new Gunner(ctx.rng);
  }

  get stateName(): string {
    return `наёмник · ${this.gunner.target ? 'бой' : this.hand.order === 'wait' ? 'ждёт' : 'следом'}`;
  }

  /** Договор кончен: ствол в карман, прежний мозг (розыск остаётся). */
  finish(self: Character, ctx: AiContext): void {
    this.over = true;
    if (self.brain !== this) return;
    if (self.reviving) ctx.combat.cancelRevive(self);
    this.fists.stop(self, ctx);
    endBanditFight(self, this.bandit);
    ctx.combat.equip(self, null);
    self.hostile = false;
    self.squadLead = null;
    self.brain = this.saved;
    self.wantX = self.wantY = 0;
    if (this.saved instanceof CitizenBrain) {
      this.saved.idleLeft = 1;
      this.saved.fsm.change('idle');
    }
  }

  update(self: Character, ctx: AiContext, dt: number): void {
    if (this.over) return this.finish(self, ctx);
    // Проверка документов, погоня, конвой — как у обычного жителя.
    if (self.law.phase !== 'none') {
      this.mover.stop();
      this.saved?.update(self, ctx, dt);
      return;
    }
    if (ctx.combat.knockedOut(self)) {
      this.mover.stop();
      this.mover.update(self, ctx, dt);
      return;
    }
    const { hand } = this;
    const lead = hand.lead;
    self.squadLead = lead;
    // В тесном зале — сквозь гостей, как и они сами.
    if (ctx.tavern?.inside(self, 30)) self.ghost = Math.max(self.ghost, 0.35);
    if (this.fight(self, ctx, dt)) {
      this.foughtAt = ctx.combat.now;
      this.mover.update(self, ctx, dt);
      if (this.turn) faceTowards(self, this.turn.x, this.turn.y, dt);
      else if (!this.gunner.look(self, ctx, dt) && !this.bandit.tactics.face(self, dt) && !self.melee.attack && ctx.brawls.opponentOf(self) === null) faceMovement(self, ctx, dt);
      return;
    }
    if (this.bandit.home) endBanditFight(self, this.bandit);
    if (self.weapon && ctx.combat.now - this.foughtAt > HANDS.calm) ctx.combat.equip(self, null);
    let still = false;
    if (lead.downed && this.aid(self, ctx, lead)) {
      // Наниматель лежит — бегом к нему и поднять.
    } else if (hand.order === 'wait') still = this.hold(self, ctx);
    else still = !this.follow(self, ctx, lead, dt);
    this.mover.update(self, ctx, dt);
    if (self.reviving) faceTowards(self, lead.x, lead.y, dt);
    else if (still && self.moveSpeed < 10) watchSector(self, lead, hand.slot, hand.slot === ctx.hands.hands.length, dt);
    else faceMovement(self, ctx, dt);
  }

  /** Бой; true — движение задано. */
  private fight(self: Character, ctx: AiContext, dt: number): boolean {
    const H = ctx.hands;
    const walk = CHARACTER.walkSpeed * 1.05;
    this.turn = null;
    // Уже дерётся на кулаках — если на него не навели ствол.
    const foe = H.target(this.hand);
    const gun = ctx.combat.maxRange(self) > 0;
    if (foe && H.lethal(foe) && gun) {
      this.fists.stop(self, ctx);
      const on = this.gunner.update(self, ctx, dt) && !!this.gunner.target;
      if (on) {
        if (!(ctx.response?.enabled && banditFight(self, ctx, this.gunner, this.mover, this.bandit, dt))) this.mover.stop();
        return true;
      }
      // На виду, но не перед глазами — обернуться; не видно — к нему, а не пройти — держаться нанимателя.
      if (lineOfSight(ctx.map, self.x, self.y, foe.x, foe.y)) {
        this.mover.stop();
        this.turn = foe;
        return true;
      }
      if (ctx.combat.now < this.blocked) return false;
      this.mover.speed = CHARACTER.runSpeed * 0.75;
      if (this.mover.status === 'failed') {
        this.blocked = ctx.combat.now + 3;
        return false;
      }
      if ((this.repath -= dt) <= 0 || this.mover.status === 'idle') {
        this.repath = 0.8;
        const a = ctx.nav.nearestWalkable(foe.x, foe.y, 3);
        if (a >= 0) this.mover.goTo(self, ctx, a);
      }
      return true;
    }
    this.gunner.target = null;
    if (ctx.brawls.opponentOf(self)) return this.fists.tick(self, ctx, this.mover, walk, dt);
    if (!foe) {
      this.fists.stop(self, ctx);
      return false;
    }
    // Со стражей и со стрелком в драку не «вызывают» — просто бьют.
    if (!H.lethal(foe) && ctx.brawls.canBrawl(foe)) ctx.brawls.start(self, foe, true, true);
    return this.fists.tick(self, ctx, this.mover, walk, dt, foe);
  }

  /** Поднять нанимателя; true — занят этим. */
  private aid(self: Character, ctx: AiContext, lead: Character): boolean {
    if (self.reviving === lead) {
      this.mover.stop();
      return true;
    }
    const other = ctx.combat.reviverOf(lead);
    if (other && other !== self) return false;
    if (!this.aidSaid) {
      this.aidSaid = true;
      ctx.tavern.say(self, HANDS.lines.help);
    }
    if (Math.hypot(lead.x - self.x, lead.y - self.y) <= DOWNED.reach + self.radius - 4) {
      this.mover.stop();
      this.aidSaid = false;
      return ctx.combat.startRevive(self, lead);
    }
    this.run(self, ctx, lead, CHARACTER.runSpeed);
    return true;
  }

  private run(self: Character, ctx: AiContext, to: { x: number; y: number }, speed: number): void {
    this.mover.speed = speed;
    const st = this.mover.status;
    const goal = this.mover.goal;
    const far = goal < 0 || Math.hypot(ctx.nav.worldX(goal) - to.x, ctx.nav.worldY(goal) - to.y) > 40;
    if (!far && st !== 'idle' && st !== 'arrived' && st !== 'failed') return;
    const a = ctx.nav.nearestWalkable(to.x, to.y, 2);
    if (a >= 0) this.mover.goTo(self, ctx, a);
  }

  /** Ждёт у своего места; true — стоит. */
  private hold(self: Character, ctx: AiContext): boolean {
    const p = this.hand.post;
    if (!p || Math.hypot(p.x - self.x, p.y - self.y) < 26) {
      this.mover.stop();
      return true;
    }
    this.run(self, ctx, p, CHARACTER.walkSpeed);
    return false;
  }

  /** Следом; true — ещё идёт. Наниматель в канализации — к люку и вниз. */
  private follow(self: Character, ctx: AiContext, lead: Character, dt: number): boolean {
    if (ctx.map.levelAt(self.x, self.y) !== ctx.map.levelAt(lead.x, lead.y)) {
      const T = this.travel;
      this.mover.speed = CHARACTER.runSpeed * 0.8;
      if (T.status === 'idle' || T.status === 'arrived' || T.status === 'failed') T.start(self, ctx, this.mover, { x: lead.x, y: lead.y });
      T.update(self, ctx, this.mover, dt);
      return true;
    }
    if (this.travel.status !== 'idle') this.travel.stop(this.mover);
    const d = Math.hypot(lead.x - self.x, lead.y - self.y);
    // Отстал сильно — бегом прямо к нему, а не по следу.
    if (d > 330) {
      this.run(self, ctx, lead, CHARACTER.runSpeed * 1.02);
      return true;
    }
    return followColumn(self, ctx, this.mover, lead, this.hand.slot, dt, this.column, CHARACTER.runSpeed * 0.98);
  }
}
