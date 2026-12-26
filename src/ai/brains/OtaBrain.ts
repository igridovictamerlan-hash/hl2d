/** Описание системы — docs/roster.md. */
import type { Brain } from '../Brain';
import type { AiContext } from '../AiContext';
import type { Character } from '../../entities/Character';
import type { Vec2 } from '../../core/math';
import { Mover } from '../Mover';
import { Gunner } from '../Gunner';
import { faceMovement, turnTowards } from '../facing';
import { poiWorld } from '../../systems/Population';
import { LAW } from '../../config/law';
import { CHARACTER } from '../../config/entities';
import { Tactician } from '../Tactics';
import { TACTICS } from '../../config/tactics';
import { ARSENAL } from '../../config/arsenal';
import { RESPONSE } from '../../config/response';

export type OtaMode = 'reserve' | 'post' | 'home' | 'sortie' | 'hunt' | 'storm' | 'squad';

/**
 * Боец OTA (OTA.ALPHA, командир OTA.KING) — резерна ГЭС. Воюет только на КПП, по городу не ходит.
 *  reserve — ждёт приказа в комнате OTA в Управе (у своего шкафа; нет комнаты — у ворот);
 *  post — контрудар: бежит на пост захваченной точки КПП и держит его (WarSystem.counterattack);
 *  home — отбой: возвращается в комнату OTA (там снова reserve);
 *  sortie — вылазка к передовому блиндажу повстанцев (WAR.dugout.sortie): идёт к его входу и стоит там, пока
 *    Dugouts закладывает заряд; бой по дороге — как обычно;
 *  hunt — зачистка в городе (Код 7, systems/CodeSeven): убиты ВС, убийца не пойман — к вероятному месту убийцы
 *    (место обновляет CodeSeven), бой оттуда; отбой — домой;
 *  storm — штурм дома с засевшими (systems/Response, у спецназа потери): к выходу, внутрь, комната за комнатой (точки
 *    route по порядку; прошли — снова по комнатам), бой из укрытий; операция кончилась — домой;
 *  squad — ударное звено красного кода (systems/Vanguard): колонной от угла к углу, бой половинами; отбой — домой.
 */
export class OtaBrain implements Brain {
  readonly mover = new Mover(CHARACTER.walkSpeed);
  readonly gunner: Gunner;
  mode: OtaMode = 'reserve';
  front = -1;
  post: Vec2 | null = null;
  /** Вылазка: место закладки заряда (у входа в блиндаж). */
  private spot: Vec2 | null = null;
  private facing = 0;
  private repath = 0;
  /** Больше не используется: OTA возвращаются в резерв, а не уходят. */
  departed = false;
  /** Тактика боя: укрытия у поста, помощь своим раненым. */
  readonly tactics = new Tactician();
  private fightHome: Vec2 | null = null;
  /** Штурм дома: точки по порядку (выход, внутри, комнаты) и текущая. */
  private route: Vec2[] = [];
  private step = 0;
  /** Резерв: за патронами к пункту боепитания Управы (когда проверить снова). */
  private supply = false;
  private supplyCheck = 0;

  constructor(_self: Character, ctx: AiContext) {
    this.gunner = new Gunner(ctx.rng);
  }

  get stateName(): string {
    const m = { reserve: 'резерв', post: 'контрудар', home: 'возврат', sortie: 'вылазка', hunt: 'зачистка', storm: 'штурм', squad: 'звено' }[this.mode];
    const tac = this.tactics.label;
    return this.gunner.target ? `${m} · бой${tac ? ` · ${tac}` : ''}` : m;
  }

  /** Свободен для приказа (в резерве). */
  get available(): boolean {
    return this.mode === 'reserve';
  }

  assignPost(front: number, post: Vec2, facing: number): void {
    this.mode = 'post';
    this.front = front;
    this.post = post;
    this.facing = facing;
    this.repath = 0;
  }

  /** Вылазка к блиндажу фронта front: дойти до места закладки spot, смотреть на блиндаж (facing). */
  assignSortie(front: number, spot: Vec2, facing: number): void {
    this.mode = 'sortie';
    this.front = front;
    this.post = null;
    this.spot = spot;
    this.facing = facing;
    this.repath = 0;
  }

  /** Зачистка в городе (Код 7): идти к spot (обновляется — путь заново, только если место сдвинулось). */
  assignHunt(spot: Vec2): void {
    const moved = !this.spot || Math.hypot(spot.x - this.spot.x, spot.y - this.spot.y) > 48;
    this.mode = 'hunt';
    this.front = -1;
    this.post = null;
    this.spot = spot;
    if (moved) this.repath = 0;
  }

  /** Штурм дома (Response): идти по точкам route — выход, внутрь, комната за комнатой. */
  assignStorm(route: readonly Vec2[]): void {
    this.mode = 'storm';
    this.front = -1;
    this.post = null;
    this.route = [...route];
    this.step = 0;
    this.spot = this.route[0] ?? null;
    this.repath = 0;
  }

  /** В ударное звено (Vanguard): дальше его ведёт звено. */
  assignSquad(): void {
    this.mode = 'squad';
    this.front = -1;
    this.post = null;
    this.spot = null;
    this.repath = 0;
  }

  /**
   * Домой, в резерв. Зачистку Кода 7 и штурм дома снимает только тот, кто их дал (force): смена кода, рейд и прочее их не
   * обрывают.
   */
  goHome(force = false): void {
    if ((this.mode === 'hunt' || this.mode === 'storm' || this.mode === 'squad') && !force) return;
    this.mode = 'home';
    this.front = -1;
    this.post = null;
    this.spot = null;
    this.route = [];
    this.repath = 0;
  }

  /** Резерв с пустыми подсумками — к пункту боепитания Управы и назад. true — занят этим. */
  private supplyStep(self: Character, ctx: AiContext, dt: number): boolean {
    const A = ctx.arsenal;
    if (!A?.present) return false;
    if (!this.supply) {
      this.supplyCheck -= dt;
      if (this.supplyCheck > 0) return false;
      this.supplyCheck = ARSENAL.kpp.checkEvery;
      if (!A.needsNexus(self)) return false;
      this.supply = true;
      this.repath = 0;
    }
    const p = A.nexusPoint;
    if (!p) {
      this.supply = false;
      return false;
    }
    if (Math.hypot(p.x - self.x, p.y - self.y) < ARSENAL.kpp.reach) {
      this.mover.stop();
      const why = A.drawAt(self, p);
      self.say(why ?? ctx.rng.pick(ARSENAL.lines.point), ctx.law.now, 2);
      this.supply = false;
      return true;
    }
    if (this.repath <= 0 || this.mover.status === 'idle' || this.mover.status === 'failed') {
      this.repath = 3;
      this.mover.speed = CHARACTER.walkSpeed;
      const a = ctx.nav.nearestWalkable(p.x, p.y, 3);
      if (a >= 0) this.mover.goTo(self, ctx, a);
    }
    return true;
  }

  update(self: Character, ctx: AiContext, dt: number): void {
    const fighting = this.gunner.update(self, ctx, dt);
    this.repath -= dt;
    const st = this.mover.status;
    // Штурм: дошёл до точки (или туда не пройти) — следующая; прошли все — снова по комнатам за входом.
    if (this.mode === 'storm' && this.route.length) {
      const p = this.route[this.step];
      if (Math.hypot(p.x - self.x, p.y - self.y) < RESPONSE.legion.reach || (st === 'failed' && this.repath <= 0)) {
        this.step = this.step + 1 < this.route.length ? this.step + 1 : Math.min(2, this.route.length - 1);
        this.repath = 0;
      }
      this.spot = this.route[this.step];
    }
    if (this.tactics.rescue(self, ctx, this.gunner, this.mover, dt)) {
      // Свой тяжелораненый — оттащить и поднять (в перестрелке — если лежит рядом, Tactician.pickPatient).
    } else if (this.mode === 'squad' && ctx.vanguard.act(self, this.gunner, this.mover, this.tactics, dt)) {
      // Ударное звено: бой, колонна, место на рубеже.
    } else if (fighting && this.gunner.target) {
      ctx.war.sighted(this.gunner.target);
      // Из укрытия у поста (или там, где начался бой).
      const anchor = this.mode === 'sortie' || this.mode === 'hunt' || this.mode === 'storm' ? this.spot : this.post;
      this.fightHome ??= anchor ?? { x: self.x, y: self.y };
      // Зачистка в городе (hunt) — не пост: укрытие ищется на обычном поводке, а не в шаге от точки приказа.
      if (!this.tactics.fight(self, ctx, this.gunner, this.mover, dt, this.fightHome, anchor && this.mode !== 'hunt' ? TACTICS.postLeash : TACTICS.leash)) this.mover.stop();
    } else if ((this.mode === 'post' && this.post) || ((this.mode === 'sortie' || this.mode === 'hunt' || this.mode === 'storm') && this.spot)) {
      const p = (this.mode === 'sortie' || this.mode === 'hunt' || this.mode === 'storm' ? this.spot : this.post)!;
      const far = Math.hypot(p.x - self.x, p.y - self.y);
      this.mover.speed = far > LAW.cpRunToPost ? LAW.cpRunSpeed : CHARACTER.walkSpeed;
      if (far < 14) {
        this.mover.stop();
        turnTowards(self, this.facing, dt, 3);
      } else if (this.repath <= 0 || st === 'idle' || st === 'failed') {
        this.repath = 3;
        const a = ctx.nav.nearestWalkable(p.x, p.y, 3);
        if (a >= 0) this.mover.goTo(self, ctx, a);
      }
    } else if (this.mode === 'reserve' && this.supplyStep(self, ctx, dt)) {
      // Резерв: за патронами к пункту Управы.
    } else {
      // Резерв и возврат: в комнате OTA, у своего шкафа (нет комнаты — у ворот Управы).
      const spots = ctx.map.poisOf('ota_spot');
      const g = spots.length ? poiWorld(ctx, 'ota_spot', self.id % spots.length) : poiWorld(ctx, 'nexus_gate');
      const near = spots.length ? 20 : 70;
      if (g) {
        const d = Math.hypot(g.x - self.x, g.y - self.y);
        if (this.mode === 'home' && d < near + 30) this.mode = 'reserve';
        if (d > near && (this.repath <= 0 || st === 'idle' || st === 'failed')) {
          this.repath = 3;
          this.mover.speed = CHARACTER.walkSpeed;
          const a = ctx.nav.nearestWalkable(g.x, g.y, 6);
          if (a >= 0) this.mover.goTo(self, ctx, a);
        } else if (d <= near && st === 'arrived') this.mover.stop();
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
