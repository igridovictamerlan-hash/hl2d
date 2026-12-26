import type { Brain } from '../Brain';
import type { AiContext } from '../AiContext';
import type { Character } from '../../entities/Character';
import { Mover } from '../Mover';
import { faceMovement } from '../facing';
import { LAW } from '../../config/law';
import { CHARACTER } from '../../config/entities';
import { WAR } from '../../config/war';

/**
 * Гражданин, бегущий к прорванному КПП, чтобы примкнуть к повстанцам. Идёт быстрым шагом (чуть
 * медленнее бега — чтобы ВС не остановил за бег); приказали стоять — стоит, а если решил бежать
 * от ВС — бежит к КПП со всех ног. Дошёл до коридора КПП — WarSystem делает его повстанцем.
 *
 * Сам держит себя в списке бегущих WarSystem.defectors (по нему WarSystem принимает дошедших и возвращает к жизни, если КПП
 * отбили): после задержания и освобождения LawSystem возвращает прежний мозг, а из списка его уже вычеркнули.
 *
 * toOuter — вакханалия красного кода (WAR.defect.red): бежит до внешней точки КПП (D3/D5 — уже у своих), почти бегом
 * (комендантский час всё равно нарушен); на окрик ВС при красном коде не останавливается (WAR.redFire — тогда стреляют).
 */
export class DefectorBrain implements Brain {
  readonly mover = new Mover(LAW.runSpeed * 0.95);
  private repath = 0;

  constructor(
    readonly front: number,
    ctx: AiContext,
    readonly toOuter = false,
  ) {
    this.repath = ctx.rng.range(0, 0.5);
  }

  get stateName(): string {
    return this.toOuter ? 'бежит к повстанцам' : 'бежит к КПП';
  }

  update(self: Character, ctx: AiContext, dt: number): void {
    // Задержали по дороге (мозг — задержанного, из списка бегущих вычеркнули), потом отпустили (конвоира подстрелили,
    // отсидел) — LawSystem вернул этот мозг: снова в список, иначе дошёл бы до своих и стоял там, непринятый.
    ctx.war.defectors.add(self);
    const phase = self.law.phase;
    if (phase === 'ordered' || phase === 'checking') {
      this.mover.stop();
      this.mover.update(self, ctx, dt);
      return;
    }
    const f = ctx.war.fronts[this.front];
    if (!f) return;
    const fleeing = self.law.phase === 'fleeing';
    this.mover.speed = fleeing ? CHARACTER.runSpeed : this.toOuter && ctx.war.code === 'red' ? CHARACTER.runSpeed * WAR.defect.red.speed : LAW.runSpeed * 0.95;
    this.repath -= dt;
    const st = this.mover.status;
    if (this.repath <= 0 || st === 'idle' || st === 'failed' || st === 'arrived') {
      this.repath = 5;
      // Цель — внутренний двор КПП (ближний к городу); при красном коде — внешняя точка (дальний двор, у своих).
      const c = (this.toOuter ? f.points[0]?.center : null) ?? f.points[1]?.center ?? f.innerGate;
      const a = ctx.nav.nearestWalkable(c.x, c.y, 4);
      if (a >= 0) this.mover.goTo(self, ctx, a);
    }
    this.mover.update(self, ctx, dt);
    faceMovement(self, ctx, dt);
  }
}
