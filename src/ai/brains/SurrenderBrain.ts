/** Описание системы — docs/combat.md «ИИ отряда». */
import type { Brain } from '../Brain';
import type { AiContext } from '../AiContext';
import type { Character } from '../../entities/Character';
import { Mover } from '../Mover';
import { turnTowards } from '../facing';
import { FACTIONS } from '../../config/factions';
import { CHARACTER } from '../../config/entities';
import { TEAMWORK } from '../../config/teamwork';

const near: Character[] = [];

/**
 * Сдался в бою (сломлен, силовик рядом — systems/Morale.ts): ствол убран, руки вверх, стоит лицом к силовику, ждёт
 * задержания (ВС — Tactician.detain). Силовиков ближе TEAMWORK.surrender.watch нет surrender.slip с — опускает руки и
 * возвращается к прежней жизни (Morale.slip). Прежний мозг хранится и возвращается.
 */
export class SurrenderBrain implements Brain {
  readonly mover = new Mover(CHARACTER.walkSpeed);
  private alone = 0;
  private scan = 0;

  constructor(readonly saved: Brain | null) {}

  get stateName(): string {
    return 'сдался';
  }

  update(self: Character, ctx: AiContext, dt: number): void {
    if (self.law.phase !== 'none') return;
    self.task = 'hands';
    self.crouch = false;
    this.mover.stop();
    this.mover.update(self, ctx, dt);
    this.scan -= dt;
    if (this.scan <= 0) {
      this.scan = 0.5;
      const w = this.watcher(self, ctx);
      if (w) {
        this.alone = 0;
        this.face = Math.atan2(w.y - self.y, w.x - self.x);
      } else this.alone += 0.5;
    }
    if (this.face !== null) turnTowards(self, this.face, dt, 3);
    if (this.alone >= TEAMWORK.surrender.slip && !ctx.morale.arena) ctx.morale.slip(self);
  }

  private face: number | null = null;

  /** Ближайший силовик на ногах рядом (на него и смотрит). */
  private watcher(self: Character, ctx: AiContext): Character | null {
    let best: Character | null = null;
    let bd: number = TEAMWORK.surrender.watch;
    for (const o of ctx.entities.near(self.x, self.y, bd, near)) {
      if (!o.fit || !FACTIONS[o.faction].authority) continue;
      const d = Math.hypot(o.x - self.x, o.y - self.y);
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    return best;
  }

  /** Руки опустил: прежний мозг, не сдаётся. */
  finish(self: Character): void {
    self.task = '';
    self.surrendering = false;
    if (self.brain === this) self.brain = this.saved;
    self.wantX = self.wantY = 0;
  }
}
