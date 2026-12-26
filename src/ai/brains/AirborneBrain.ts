/** Описание системы — docs/war.md «Десант с ГЭС». */
import type { Brain } from '../Brain';
import type { AiContext } from '../AiContext';
import type { Character } from '../../entities/Character';
import type { Vec2 } from '../../core/math';
import { Mover } from '../Mover';
import { Gunner } from '../Gunner';
import { faceMovement, turnTowards } from '../facing';
import { LAW } from '../../config/law';
import { CHARACTER } from '../../config/entities';
import { Tactician } from '../Tactics';
import { TACTICS } from '../../config/tactics';
import { AIRLIFT } from '../../config/airlift';

/**
 * deploy — из порта бегом к Управе (место сбора вокруг ворот); hunt — к месту прорвавшегося по наводке «Надзора»
 * (цель обновляет systems/Airlift); hold — никого не знают, держат Управу; extract — отбой красного: бегом к своему
 * борту в порту (сядет — Airlift уберёт из мира).
 */
export type AirborneMode = 'deploy' | 'hunt' | 'hold' | 'extract';

/**
 * Временный боец десанта (легионер или спецназовец SU.03, systems/Airlift): цель и режим задаёт система десанта, мозг
 * идёт к цели (дальше AIRLIFT.troop.far — бегом), бой — как у Легиона: огонь по видимым врагам, укрытие на обычном
 * поводке от места боя, раненых своих поднимает.
 */
export class AirborneBrain implements Brain {
  readonly mover = new Mover(CHARACTER.walkSpeed);
  readonly gunner: Gunner;
  readonly tactics = new Tactician();
  mode: AirborneMode = 'deploy';
  /** Куда идти сейчас (место сбора у Управы, место прорвавшегося, борт). */
  goal: Vec2;
  /** Номер борта (Airlift.birds), которым прилетел и улетит. */
  readonly bird: number;
  readonly unit: 'legion' | 'swat';
  private facing = 0;
  private repath = 0;
  private fightHome: Vec2 | null = null;

  constructor(_self: Character, ctx: AiContext, unit: 'legion' | 'swat', bird: number, goal: Vec2) {
    this.gunner = new Gunner(ctx.rng);
    this.unit = unit;
    this.bird = bird;
    this.goal = goal;
  }

  get stateName(): string {
    const m = { deploy: 'десант · к Управе', hunt: 'десант · зачистка', hold: 'десант · держит Управу', extract: 'десант · на посадку' }[this.mode];
    const tac = this.tactics.label;
    return this.gunner.target ? `${m} · бой${tac ? ` · ${tac}` : ''}` : m;
  }

  /** Новая цель (путь заново, только если место сдвинулось заметно). */
  setGoal(mode: AirborneMode, goal: Vec2, facing = this.facing): void {
    const moved = Math.hypot(goal.x - this.goal.x, goal.y - this.goal.y) > 48;
    if (mode !== this.mode || moved) this.repath = 0;
    this.mode = mode;
    this.goal = goal;
    this.facing = facing;
  }

  update(self: Character, ctx: AiContext, dt: number): void {
    const fighting = this.gunner.update(self, ctx, dt);
    this.repath -= dt;
    const st = this.mover.status;
    if (this.tactics.rescue(self, ctx, this.gunner, this.mover, dt)) {
      // Свой тяжелораненый рядом — оттащить и поднять.
    } else if (this.mode !== 'extract' && ctx.vanguard.act(self, this.gunner, this.mover, this.tactics, dt)) {
      // Ударное звено (systems/Vanguard): бой, колонна, место на рубеже.
    } else if (fighting && this.gunner.target && this.mode !== 'extract') {
      ctx.war.sighted(this.gunner.target);
      // Бой там, где начался (не пост: укрытие — на обычном поводке).
      this.fightHome ??= { x: self.x, y: self.y };
      if (!this.tactics.fight(self, ctx, this.gunner, this.mover, dt, this.fightHome, TACTICS.leash)) this.mover.stop();
    } else {
      const p = this.goal;
      const far = Math.hypot(p.x - self.x, p.y - self.y);
      // На посадку и к Управе — бегом; на месте цели — шагом.
      this.mover.speed = far > AIRLIFT.troop.far || this.mode === 'extract' || this.mode === 'deploy' ? LAW.cpRunSpeed : CHARACTER.walkSpeed;
      if (far < 14) {
        this.mover.stop();
        turnTowards(self, this.facing, dt, 3);
      } else if (this.repath <= 0 || st === 'idle' || st === 'failed') {
        this.repath = 3;
        const a = ctx.nav.nearestWalkable(p.x, p.y, 4);
        if (a >= 0) this.mover.goTo(self, ctx, a);
      }
    }
    if (!fighting) {
      this.fightHome = null;
      if (this.tactics.mode !== 'none') this.tactics.reset(self);
    }
    this.mover.update(self, ctx, dt);
    if (!this.gunner.look(self, ctx, dt) && !this.tactics.face(self, dt) && !ctx.vanguard.steady(self)) faceMovement(self, ctx, dt);
  }
}
