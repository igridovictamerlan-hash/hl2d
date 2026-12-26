/** Описание системы — docs/underground.md. */
import { banditFight, endBanditFight, newBanditFight } from '../Tactics';
import { GANG_AID } from '../../config/gangAid';
import type { Brain } from '../Brain';
import type { AiContext } from '../AiContext';
import type { Character } from '../../entities/Character';
import type { Vec2 } from '../../core/math';
import type { RepairSpot } from '../../systems/EconomySystem';
import type { Cell } from '../../systems/LawSystem';
import type { DepotAct } from '../../systems/Arsenal';
import type { UndergroundGroup } from '../../systems/InsurgencySystem';
import type { Dwelling } from '../../systems/Housing';
import { canSeeCircle } from '../../world/visibility';
import { FACTIONS } from '../../config/factions';
import { Mover } from '../Mover';
import { complyWithCp } from '../comply';
import { Gunner } from '../Gunner';
import { HatchTravel } from '../HatchTravel';
import { PrisonAssault } from '../PrisonAssault';
import { HuntAmbush } from '../HuntAmbush';
import { faceMovement, faceTowards } from '../facing';
import { randomAnchorInZone } from '../destinations';
import { COMBAT, GRENADE, MINE } from '../../config/combat';
import { CHARACTER } from '../../config/entities';
import { INSURGENCY, PARTISANS } from '../../config/underground';
import { FENCE } from '../../config/gangs';
import { PROWL } from '../../config/uprising';
import type { Prowl } from '../../systems/Prowls';
import type { ItemId } from '../../config/items';

export type OpMode = 'base' | 'sabotage' | 'arm' | 'fence' | 'jailbreak' | 'mine' | 'depot' | 'ambush' | 'cover' | 'stash' | 'return' | 'outing' | 'prison' | 'hunt' | 'aid' | 'prowl';

/** Режимы, где бой и отход ведёт группа (засада, охота, штурм тюрьмы) или своя логика (выручка). */
const GROUPED = new Set<OpMode>(['ambush', 'hunt', 'prison', 'aid', 'prowl']);
const AID = GANG_AID.underground;

const coverNear: Character[] = [];

/** Связь сопротивления: дело на складе сделано. */
const DEPOT_DONE: Record<DepotAct, string> = {
  steal: 'со склада Протектората унесён ящик — ВС недосчитается.',
  taint: 'в ящик патронов на площадке склада подмешан брак — у ВС будут осечки.',
  bomb: 'заряд у зала склада Протектората заложен — рванёт через 20 секунд.',
  beacon: 'маяк площадки склада испорчен — борт не сядет.',
};

/**
 * Боец убежища сопротивления в канализации.
 *  base — бродит по убежищу, защищает его;
 *  sabotage — через люк к узлу Протектората, возится INSURGENCY.sabotageTime с, уходит;
 *  arm — через люк к бандиту, отдать ствол (он пойдёт на ВС — чужими руками), назад; огня не открывает;
 *  jailbreak — под личиной через люк в Управу к занятой камере или клетке, выбить дверь, у двери
 *    оставить растяжку (прикрыть побег) и уйти;
 *  mine — поставить растяжку (на свежем теле ВС, у ворот Управы, у выхода проходной, на пути патруля);
 *  depot — в робе грузчика на склад Протектората: унести ящик, подмешать брак, заложить заряд, испортить маяк;
 *  ambush — группой в засаду на пути конвоя ВС: ждут под личиной, колонна близко — наперерез и огонь,
 *    брошенные ящики — забрать, потом к люку;
 *  cover — второй в группе: прикрытие у камер (взлом) или дозор у узла (саботаж: видит ВС — «шухер»);
 *  stash — с добычей на свою явку в городе: спрятать в тайник (Housing), потом к люку;
 *  fence — через люк на явку забрать краденое, отнести барыге (выручка подполью, заказ банде), назад;
 *  prison — штурм тюрьмы Протектората всей группой (ai/PrisonAssault): сбор под личиной у ворот, по
 *    сигналу — огонь и двери камер;
 *  prowl — красный код: группой по переулкам на ВС с тыла (systems/RearWar, ход группы — systems/Prowls);
 *  return — к ближайшему люку и вниз, в убежище (раненый — сразу сюда).
 */
export class UndergroundBrain implements Brain {
  readonly mover = new Mover(CHARACTER.walkSpeed * 0.9);
  readonly gunner: Gunner;
  readonly travel = new HatchTravel();
  /** Бой из укрытий (Tactics.banditFight); был ли бой на прошлом шаге. */
  private readonly bandit = newBanditFight();
  private fought = false;
  /** Выручка своего (режим aid): кого, сколько тихо, до какого времени. */
  aidMate: Character | null = null;
  private aidQuiet = 0;
  private aidUntil = 0;
  mode: OpMode = 'base';
  /** Цель операции: узел Протектората или бандит, которому несут ствол. */
  node: RepairSpot | null = null;
  prey: Character | null = null;
  /** Взлом: камера; минирование: куда ставить; ставит растяжку — ждёт и уходит. */
  cell: Cell | null = null;
  spot: Vec2 | null = null;
  private planting = false;
  /** Дело на складе Протектората. */
  depotAct: DepotAct | null = null;
  private jailWait = 0;
  private work = 0;
  /** Засада: граната в колонну по сигналу уже брошена; ведущий уже пошёл на перехват. */
  private volley = false;
  private intercepting = false;
  private idle = 0;
  private repath = 0;
  private outingWait = 0;
  private fromOuting = false;
  outingWhat = '';
  private homeAt = -1e9;
  /** К барыге: забранное с явки (null — ещё не забрал). */
  private bag: { id: ItemId; qty: number }[] | null = null;
  /** Чья явка: откуда нести краденое барыге. */
  private fenceFrom: Dwelling | null = null;
  /** Штурм тюрьмы (режим prison). */
  private assault: PrisonAssault | null = null;
  /** Охота на патруль ВС (режим hunt). */
  private hunt: HuntAmbush | null = null;
  /** Группа красного кода (режим prowl). */
  prowl: Prowl | null = null;
  private readonly column = { repath: 0 };

  constructor(self: Character, ctx: AiContext) {
    this.gunner = new Gunner(ctx.rng);
    void self;
  }

  get stateName(): string {
    const t = this.travel.climbing ? ' · люк' : '';
    return `${this.mode === 'outing' ? this.outingWhat : this.mode}${this.gunner.target ? ' · бой' : ''}${t}`;
  }

  /** Бой: из укрытий и на ходу (Tactics.banditFight), не стоя посреди улицы; без операций ВС — стоя, как раньше. */
  private fightMove(self: Character, ctx: AiContext, dt: number): void {
    if (ctx.response?.enabled && ctx.map.levelAt(self.x, self.y) === 'city' && banditFight(self, ctx, this.gunner, this.mover, this.bandit, dt)) return;
    this.mover.stop();
  }

  /**
   * Свой рядом в перестрелке с ВС (systems/GangAid) — на выручку: личина долой, ствол, бегом к нему; бой — из укрытий.
   * Затихло или свой выбыл — к люку.
   */
  startAid(self: Character, ctx: AiContext, mate: Character): void {
    this.mode = 'aid';
    this.aidMate = mate;
    this.aidQuiet = 0;
    this.aidUntil = ctx.combat.now + AID.time;
    this.planting = false;
    this.node = null;
    this.prey = null;
    this.cell = null;
    this.travel.stop(this.mover);
    this.repath = 0;
    void self;
  }

  /** Свободен ли для операции. */
  get available(): boolean {
    return this.mode === 'base';
  }

  startSabotage(self: Character, ctx: AiContext, node: RepairSpot): void {
    this.mode = 'sabotage';
    this.node = node;
    this.work = 0;
    this.mover.speed = CHARACTER.walkSpeed * 1.1;
    this.travel.start(self, ctx, this.mover, { x: node.x, y: node.y });
  }

  /**
   * Вылазка: дойти до точки (обход тоннелей, рынок или разведка в городе через люк),
   * постоять там, осматриваясь, и вернуться в убежище.
   */
  startOuting(self: Character, ctx: AiContext, to: Vec2, what: string): void {
    this.mode = 'outing';
    this.outingWhat = what;
    this.outingWait = ctx.rng.range(INSURGENCY.outingWait[0], INSURGENCY.outingWait[1]);
    this.mover.speed = CHARACTER.walkSpeed * 0.95;
    this.travel.start(self, ctx, this.mover, to);
  }

  /** Отнести ствол бандиту (партизан скрытен: не стреляет, пока не ранят). */
  startArm(self: Character, ctx: AiContext, bandit: Character): void {
    this.mode = 'arm';
    this.prey = bandit;
    this.mover.speed = CHARACTER.walkSpeed;
    this.travel.start(self, ctx, this.mover, { x: bandit.x, y: bandit.y });
  }

  /** Взломать камеру КПЗ или клетку (партизан под личиной идёт через люк прямо в Управу). */
  startJailbreak(self: Character, ctx: AiContext, cell: Cell): void {
    this.mode = 'jailbreak';
    this.cell = cell;
    this.jailWait = 0;
    this.work = 0;
    this.planting = false;
    this.mover.speed = CHARACTER.walkSpeed;
    this.travel.start(self, ctx, this.mover, { x: cell.frontX, y: cell.frontY });
  }

  /** Поставить растяжку в точке. */
  startMine(self: Character, ctx: AiContext, spot: Vec2): void {
    this.mode = 'mine';
    this.spot = spot;
    this.planting = false;
    this.mover.speed = CHARACTER.walkSpeed * PARTISANS.briskWalk;
    this.travel.start(self, ctx, this.mover, spot);
  }

  /** Дело на складе Протектората (через люк и город, в робе грузчика). */
  startDepot(self: Character, ctx: AiContext, act: DepotAct, spot: Vec2): void {
    this.mode = 'depot';
    this.depotAct = act;
    this.spot = spot;
    this.work = 0;
    this.mover.speed = CHARACTER.walkSpeed * PARTISANS.briskWalk;
    this.travel.start(self, ctx, this.mover, spot);
  }

  /** Засада на конвой: к своему месту (у ведущего — место засады, у остальных — рядом). */
  startAmbush(self: Character, ctx: AiContext, spot: Vec2): void {
    this.mode = 'ambush';
    this.volley = false;
    this.intercepting = false;
    this.spot = spot;
    this.work = 0;
    this.mover.speed = CHARACTER.walkSpeed * PARTISANS.briskWalk;
    this.travel.start(self, ctx, this.mover, spot);
  }

  /** К барыге: сперва на явку за краденым (если тайник не пуст), потом в хату барыги. */
  startFence(self: Character, ctx: AiContext, from: Dwelling | null = null): void {
    this.mode = 'fence';
    this.work = 0;
    this.bag = null;
    this.mover.speed = CHARACTER.walkSpeed * PARTISANS.briskWalk;
    // Краденое — на своей явке или на явке товарища (from).
    const home = from ?? ctx.housing?.of(self) ?? null;
    this.fenceFrom = home;
    const toStash = !!home?.stash?.slots.length;
    this.spot = toStash ? ctx.housing.spot(home!, false) : ctx.fence.counter;
    if (!toStash) this.bag = ctx.insurgency.bagForFence(self);
    if (this.spot) this.travel.start(self, ctx, this.mover, this.spot);
  }

  /** Штурм тюрьмы: к своему месту сбора у тюрьмы (дальше — PrisonAssault). */
  startPrison(self: Character, ctx: AiContext, spot: Vec2): void {
    this.mode = 'prison';
    this.assault = new PrisonAssault(spot);
    this.work = 0;
    this.mover.speed = CHARACTER.walkSpeed * PARTISANS.briskWalk;
    this.travel.start(self, ctx, this.mover, spot);
  }

  /** Охота на патруль ВС: к своему месту у патруля (дальше — HuntAmbush). */
  startHunt(self: Character, ctx: AiContext, spot: Vec2): void {
    this.mode = 'hunt';
    this.hunt = new HuntAmbush(spot);
    this.work = 0;
    this.mover.speed = CHARACTER.walkSpeed * PARTISANS.briskWalk;
    this.travel.start(self, ctx, this.mover, spot);
  }

  /** Красный код: в группу p — через люк к месту сбора (systems/RearWar). */
  startProwl(self: Character, ctx: AiContext, p: Prowl): void {
    this.mode = 'prowl';
    this.prowl = p;
    this.mover.speed = CHARACTER.runSpeed * 0.8;
    this.travel.start(self, ctx, this.mover, p.home);
  }

  /** Ход группы красного кода: сбор — под личиной, дальше — как банды (Prowls), раненый — в схрон. */
  private updateProwl(self: Character, ctx: AiContext, dt: number): void {
    const p = this.prowl!;
    const city = ctx.map.levelAt(self.x, self.y) === 'city';
    if (self.health < self.maxHealth * COMBAT.woundedFraction) {
      this.goHome(self, ctx);
      return;
    }
    if (p.phase === 'gather' && (!city || Math.hypot(p.home.x - self.x, p.home.y - self.y) > PROWL.gather.near)) {
      this.gunner.holdFire = ctx.combat.now - self.lastHurt >= INSURGENCY.returnFireFor;
      this.gunner.update(self, ctx, dt);
      if (city) this.mover.extraCost = ctx.prowls.cost();
      if (this.travel.update(self, ctx, this.mover, dt) === 'failed') this.goHome(self, ctx);
      else if (!ctx.prowls.step(self, p, null, this.column, dt)) this.goHome(self, ctx);
      if (!this.travel.climbing) this.mover.update(self, ctx, dt);
      faceMovement(self, ctx, dt);
      return;
    }
    const away = p.phase === 'away';
    this.gunner.holdFire = ctx.prowls.holds(p, self, this.gunner);
    const hot = this.gunner.update(self, ctx, dt) && !!this.gunner.target && !this.gunner.holdFire && !away;
    if (!hot && this.bandit.home) endBanditFight(self, this.bandit);
    if (!away && p.phase !== 'gather' && (this.bandit.tactics.rescue(self, ctx, this.gunner, this.mover, dt) || ctx.scavenge.step(self, this.gunner, this.mover, dt))) {
      // Поднять своего; забрать ствол получше.
    } else if (hot) this.fightMove(self, ctx, dt);
    else if (!ctx.prowls.step(self, p, this.mover, this.column, dt)) {
      this.goHome(self, ctx);
      return;
    }
    this.mover.update(self, ctx, dt);
    if (this.gunner.holdFire || !this.gunner.look(self, ctx, dt)) faceMovement(self, ctx, dt);
  }

  /** Прикрытие или дозор в группе: встать у места дела и смотреть по сторонам. */
  startCover(self: Character, ctx: AiContext, _g: UndergroundGroup, spot: Vec2): void {
    this.mode = 'cover';
    this.spot = spot;
    this.work = 0;
    this.mover.speed = CHARACTER.walkSpeed * PARTISANS.briskWalk;
    this.travel.start(self, ctx, this.mover, spot);
  }

  /** Растяжку ставит — стоит, пока не поставит, потом уходит. true — ещё занят. */
  private plantAndLeave(self: Character, ctx: AiContext): boolean {
    if (!this.planting) {
      this.planting = true;
      if (ctx.combat.startPlant(self)) {
        self.say(ctx.rng.pick(MINE.lines.plant), ctx.combat.now, 1.5);
        this.mover.stop();
        return true;
      }
    } else if (ctx.combat.busy(self)) {
      this.mover.stop();
      return true;
    }
    this.goHome(self, ctx);
    return false;
  }

  /**
   * Дело сделано — домой. С добычей (ящик со склада, с конвоя) и не ранен — сперва на свою явку в
   * городе: спрятать в тайник (Housing), потом к люку.
   */
  /** Бросить дело и уйти в схрон (например, отпустили из КПЗ). */
  retreat(self: Character, ctx: AiContext): void {
    if (this.mode === 'base') return;
    this.goBase(self, ctx);
  }

  private goHome(self: Character, ctx: AiContext): void {
    const city = ctx.map.levelAt(self.x, self.y) === 'city';
    const d = ctx.housing?.of(self);
    if (this.mode !== 'stash' && d && city && ctx.insurgency.carryingLoot(self) && self.health >= self.maxHealth * COMBAT.woundedFraction) {
      this.mode = 'stash';
      this.work = 0;
      this.planting = false;
      this.node = null;
      this.prey = null;
      this.cell = null;
      this.spot = ctx.housing.spot(d, false);
      this.mover.speed = CHARACTER.walkSpeed * PARTISANS.briskWalk;
      this.travel.start(self, ctx, this.mover, this.spot);
      return;
    }
    this.goBase(self, ctx);
  }

  private goBase(self: Character, ctx: AiContext): void {
    // Не перезапускать путь каждый тик, если он не находится.
    if (this.mode === 'return' && ctx.combat.now - this.homeAt < 2) return;
    this.homeAt = ctx.combat.now;
    if (this.prowl) {
      this.prowl = null;
      endBanditFight(self, this.bandit);
    }
    this.fromOuting = this.mode === 'outing';
    this.mode = 'return';
    this.node = null;
    this.prey = null;
    this.cell = null;
    this.spot = null;
    this.planting = false;
    this.mover.speed = CHARACTER.runSpeed * 0.75;
    const base = ctx.insurgency.base;
    if (base) this.travel.start(self, ctx, this.mover, base);
  }

  update(self: Character, ctx: AiContext, dt: number): void {
    if (this.mode === 'prison' && this.assault) PrisonAssault.resist(self, ctx, ctx.insurgency.groupOf(self), this.assault.spot);
    if (this.mode === 'hunt') HuntAmbush.resist(self, ctx, ctx.insurgency.groupOf(self));
    if (self.disguised && complyWithCp(self, this.mover, dt)) return;
    if (this.mode === 'prowl' && this.prowl) {
      this.updateProwl(self, ctx, dt);
      return;
    }
    // По городу — в обход ВС, переулками.
    if (ctx.prowls?.enabled) this.mover.extraCost = ctx.prowls.shy(self);
    // Скрытные дела (ствол бандиту, взлом, растяжка, саботаж, барыга) — огня не открывает, пока не ранят.
    const group = this.mode === 'base' ? null : ctx.insurgency.groupOf(self);
    if (this.mode === 'arm' || this.mode === 'jailbreak' || this.mode === 'mine' || this.mode === 'depot' || this.mode === 'cover' || this.mode === 'stash' || this.mode === 'sabotage' || this.mode === 'fence') this.gunner.holdFire = ctx.combat.now - self.lastHurt >= INSURGENCY.returnFireFor;
    // Засада: до сигнала — под личиной, огня не открывают (разве что ранили).
    else if (this.mode === 'ambush' || this.mode === 'prison' || this.mode === 'hunt') this.gunner.holdFire = !group?.attack && ctx.combat.now - self.lastHurt >= INSURGENCY.returnFireFor;
    else if (this.mode !== 'outing' && this.mode !== 'return') this.gunner.holdFire = false;
    const fighting = this.gunner.update(self, ctx, dt);
    // Бой кончился: раскрыт (убил — личина слетела) — не стоять у тела, уходить вниз (своё дело ведёт группа).
    if (fighting && this.gunner.target) this.fought = true;
    else if (this.fought) {
      this.fought = false;
      endBanditFight(self, this.bandit);
      if (!self.disguised && !GROUPED.has(this.mode) && this.mode !== 'base' && this.mode !== 'return') this.goHome(self, ctx);
    }
    // Под личиной ствол в кармане, пока не стреляет (огонь запрещён — тоже, даже если цель на виду).
    if (self.disguised && self.weapon && (!this.gunner.target || this.gunner.holdFire)) ctx.combat.equip(self, null);
    const now = ctx.combat.now;
    this.repath -= dt;
    // Раненый — отход (если уже не в убежище).
    const hurt = this.mode === 'prison' ? PrisonAssault.tooHurt(self, group) : self.health < self.maxHealth * COMBAT.woundedFraction;
    if (hurt && this.mode !== 'base' && this.mode !== 'return') this.goHome(self, ctx);
    // Без личины (налёт, охота, засада, выручка, бой): свой тяжело ранен рядом — оттащить из-под огня и поднять
    // (Tactician.rescue: в бою — если лежит близко). Раненый, уходящий вниз, и на лестнице люка — нет.
    if (!self.disguised && this.mode !== 'return' && !this.travel.climbing && (this.bandit.tactics.rescue(self, ctx, this.gunner, this.mover, dt) || ctx.scavenge.step(self, this.gunner, this.mover, dt))) {
      this.mover.update(self, ctx, dt);
      if (!this.gunner.look(self, ctx, dt)) faceMovement(self, ctx, dt);
      return;
    }

    switch (this.mode) {
      case 'base': {
        if (fighting && this.gunner.target) {
          this.fightMove(self, ctx, dt);
          break;
        }
        this.idle -= dt;
        if (this.idle <= 0 && this.mover.status !== 'moving' && this.mover.status !== 'pending') {
          this.idle = ctx.rng.range(INSURGENCY.baseWander[0], INSURGENCY.baseWander[1]);
          const a = randomAnchorInZone(ctx, 'rebel_base');
          if (a >= 0) this.mover.goTo(self, ctx, a);
        }
        if (this.mover.status === 'arrived') this.mover.stop();
        break;
      }
      case 'sabotage': {
        const node = this.node;
        // Дозорный крикнул «шухер» — бросить узел и уходить.
        if (!node || node.broken || group?.alarm) {
          this.goHome(self, ctx);
          break;
        }
        // Стреляют — отвечает, работа ждёт.
        if (fighting && this.gunner.target) {
          this.fightMove(self, ctx, dt);
          break;
        }
        const st = this.travel.update(self, ctx, this.mover, dt);
        if (st === 'failed') this.goHome(self, ctx);
        else if (st === 'arrived' || (ctx.map.levelAt(self.x, self.y) === 'city' && Math.hypot(node.x - self.x, node.y - self.y) < 22)) {
          this.travel.stop(this.mover);
          faceTowards(self, node.x, node.y, dt);
          this.work += dt;
          if (this.work >= INSURGENCY.sabotageTime) {
            ctx.economy.sabotage(node, self);
            this.goHome(self, ctx);
          }
        }
        break;
      }
      case 'arm': {
        const b = this.prey;
        const hurt = now - self.lastHurt < INSURGENCY.returnFireFor;
        this.gunner.holdFire = !hurt;
        if (!b || !b.alive || b.law.phase !== 'none' || !ctx.insurgency.armable(b)) {
          this.goHome(self, ctx);
          break;
        }
        const st = this.travel.update(self, ctx, this.mover, dt);
        const up = ctx.map.levelAt(self.x, self.y) === 'city';
        if (up && Math.hypot(b.x - self.x, b.y - self.y) < PARTISANS.arm.reach) {
          this.travel.stop(this.mover);
          ctx.insurgency.armBandit(self, b);
          this.goHome(self, ctx);
        } else if (up && this.repath <= 0 && !this.travel.climbing) {
          // Бандит ходит — цель обновляется.
          this.repath = 2;
          this.travel.start(self, ctx, this.mover, { x: b.x, y: b.y });
        } else if (st === 'failed') this.goHome(self, ctx);
        break;
      }
      case 'prison': {
        if (!this.assault || !this.assault.step(self, ctx, group, this.travel, this.mover, this.gunner, dt, fighting)) {
          this.assault = null;
          this.goHome(self, ctx);
        }
        break;
      }
      case 'hunt': {
        if (!this.hunt || !this.hunt.step(self, ctx, group, this.travel, this.mover, this.gunner, dt, fighting)) {
          this.hunt = null;
          this.goHome(self, ctx);
        }
        break;
      }
      case 'jailbreak': {
        // Под личиной огня не открывает, пока не ранят.
        this.gunner.holdFire = now - self.lastHurt >= INSURGENCY.returnFireFor;
        if (this.planting) {
          this.plantAndLeave(self, ctx);
          break;
        }
        // Пока шёл, из камеры выпустили — ломать другую занятую (общая КПЗ почти всегда не пуста).
        if (!this.cell || !this.cell.slots.some((sl) => sl.occupant)) {
          const other = ctx.insurgency.occupiedCell();
          if (!other) {
            // КПЗ пуста — подождать у камер, пока не приведут кого-нибудь (не дольше jailWait с).
            this.work = 0;
            if ((this.jailWait += dt) > PARTISANS.jailWait) this.goHome(self, ctx);
            else if (this.cell && ctx.map.levelAt(self.x, self.y) === 'city' && Math.hypot(this.cell.frontX - self.x, this.cell.frontY - self.y) < 60) this.mover.stop();
            else this.travel.update(self, ctx, this.mover, dt);
            break;
          }
          this.cell = other;
          this.work = 0;
          this.travel.start(self, ctx, this.mover, { x: other.frontX, y: other.frontY });
        }
        const cell = this.cell;
        const st = this.travel.update(self, ctx, this.mover, dt);
        const up = ctx.map.levelAt(self.x, self.y) === 'city';
        if (up && Math.hypot(cell.frontX - self.x, cell.frontY - self.y) < PARTISANS.jailReach) {
          this.travel.stop(this.mover);
          faceTowards(self, cell.x, cell.y, dt);
          this.work += dt;
          if (this.work >= PARTISANS.agent.breakTime) {
            ctx.insurgency.jailbreak(self, cell);
            // Растяжка у двери — прикрыть побег.
            this.plantAndLeave(self, ctx);
          }
        } else if (st === 'failed') this.goHome(self, ctx);
        // «Пришёл», но не у двери (оттолкнули, уступил дорогу) — снова к ней, иначе стоял бы у камер до конца.
        else if (st === 'arrived' || st === 'idle') this.travel.start(self, ctx, this.mover, { x: cell.frontX, y: cell.frontY });
        break;
      }
      case 'mine': {
        this.gunner.holdFire = now - self.lastHurt >= INSURGENCY.returnFireFor;
        if (this.planting) {
          this.plantAndLeave(self, ctx);
          break;
        }
        const to = this.spot;
        if (!to) {
          this.goHome(self, ctx);
          break;
        }
        const st = this.travel.update(self, ctx, this.mover, dt);
        if (ctx.map.levelAt(self.x, self.y) === 'city' && (st === 'arrived' || Math.hypot(to.x - self.x, to.y - self.y) < 22)) {
          this.travel.stop(this.mover);
          this.plantAndLeave(self, ctx);
        } else if (st === 'failed') this.goHome(self, ctx);
        break;
      }
      case 'depot': {
        const to = this.spot;
        const act = this.depotAct;
        if (!to || !act) {
          this.goHome(self, ctx);
          break;
        }
        const st = this.travel.update(self, ctx, this.mover, dt);
        if (ctx.map.levelAt(self.x, self.y) === 'city' && (st === 'arrived' || Math.hypot(to.x - self.x, to.y - self.y) < 24)) {
          this.travel.stop(this.mover);
          faceTowards(self, to.x, to.y, dt);
          this.work += dt;
          if (this.work >= ctx.arsenal.sabotageTime(act)) {
            if (ctx.arsenal.doSabotage(self, act)) ctx.insurgency.radio(DEPOT_DONE[act]);
            this.depotAct = null;
            this.goHome(self, ctx);
          }
        } else if (st === 'failed') this.goHome(self, ctx);
        break;
      }
      case 'fence': {
        const to = this.spot;
        if (!to || !ctx.fence?.counter) {
          this.goBase(self, ctx);
          break;
        }
        if (fighting && this.gunner.target) {
          this.fightMove(self, ctx, dt);
          break;
        }
        const st = this.travel.update(self, ctx, this.mover, dt);
        if (st === 'arrived' || (ctx.map.levelAt(self.x, self.y) === 'city' && Math.hypot(to.x - self.x, to.y - self.y) < 20)) {
          this.travel.stop(this.mover);
          if (!this.bag) {
            // На явке: забрал краденое — к барыге.
            this.bag = ctx.insurgency.bagForFence(self, this.fenceFrom);
            this.spot = ctx.fence.counter;
            this.travel.start(self, ctx, this.mover, this.spot);
            break;
          }
          this.work += dt;
          if (this.work >= FENCE.deal.time) {
            ctx.insurgency.dealWithFence(self, this.bag);
            this.bag = [];
            this.goBase(self, ctx);
          }
        } else if (st === 'failed') this.goBase(self, ctx);
        break;
      }
      case 'stash': {
        // На явку: под личиной, быстрым шагом; в комнате — добычу в тайник, потом к люку.
        const to = this.spot;
        if (!to) {
          this.goBase(self, ctx);
          break;
        }
        if (fighting && this.gunner.target) {
          this.fightMove(self, ctx, dt);
          break;
        }
        const st = this.travel.update(self, ctx, this.mover, dt);
        if (st === 'arrived' || Math.hypot(to.x - self.x, to.y - self.y) < 18) {
          this.travel.stop(this.mover);
          this.work += dt;
          if (this.work >= PARTISANS.stashTime) {
            ctx.insurgency.stashLoot(self);
            this.goBase(self, ctx);
          }
        } else if (st === 'failed') this.goBase(self, ctx);
        break;
      }
      case 'ambush':
        this.updateAmbush(self, ctx, dt, group, fighting);
        break;
      case 'aid': {
        // Выручка своего (systems/GangAid): к нему; бой — из укрытий и на ходу; свой выбыл или затихло — к люку.
        const m = this.aidMate;
        if (fighting && this.gunner.target) {
          this.fightMove(self, ctx, dt);
          this.aidQuiet = 0;
          break;
        }
        this.aidQuiet += dt;
        const busy = !!m && m.alive && !m.downed && m.law.phase === 'none' && ctx.map.levelAt(m.x, m.y) === 'city';
        if (!busy || this.aidQuiet > AID.quiet || now > this.aidUntil) {
          this.goHome(self, ctx);
          break;
        }
        this.mover.speed = CHARACTER.runSpeed * 0.85;
        if (Math.hypot(m!.x - self.x, m!.y - self.y) > AID.close && (this.repath <= 0 || this.mover.status === 'idle' || this.mover.status === 'failed' || this.mover.status === 'arrived')) {
          this.repath = 1.2;
          const a = ctx.nav.nearestWalkable(m!.x, m!.y, 3);
          if (a >= 0) this.mover.goTo(self, ctx, a);
        }
        break;
      }
      case 'cover':
        this.updateCover(self, ctx, dt, group, fighting);
        break;
      case 'outing': {
        // Вылазка скрытная: заметил ВС и по нему не стреляли — не выдаёт себя, уходит вниз.
        const hurt = now - self.lastHurt < INSURGENCY.returnFireFor;
        this.gunner.holdFire = !hurt;
        if (fighting && this.gunner.target && !hurt) {
          this.gunner.holdFire = false;
          this.goHome(self, ctx);
          break;
        }
        if (fighting && this.gunner.target) {
          if (!this.travel.climbing) this.fightMove(self, ctx, dt);
          break;
        }
        const st = this.travel.update(self, ctx, this.mover, dt);
        if (st === 'failed') this.goHome(self, ctx);
        else if (st === 'arrived') {
          this.outingWait -= dt;
          if (this.outingWait <= 0) this.goHome(self, ctx);
        }
        break;
      }
      case 'prowl':
        this.goHome(self, ctx);
        break;
      case 'return': {
        // Уходит: под личиной (и разведчик с вылазки) — огня не открывает, пока не ранят; раскрытый —
        // отстреливается на ходу.
        this.gunner.holdFire = (this.fromOuting || self.disguised) && now - self.lastHurt >= INSURGENCY.returnFireFor;
        // Под личиной не бежит (бег — нарушение для ВС): быстрым шагом.
        this.mover.speed = self.disguised ? CHARACTER.walkSpeed * PARTISANS.briskWalk : CHARACTER.runSpeed * 0.75;
        const st = this.travel.update(self, ctx, this.mover, dt);
        if (st === 'arrived' || (st === 'failed' && ctx.map.levelAt(self.x, self.y) === 'sewer')) {
          this.travel.stop(this.mover);
          this.mode = 'base';
          this.mover.speed = CHARACTER.walkSpeed * 0.9;
        } else if (st === 'failed' || st === 'idle') this.goHome(self, ctx);
        break;
      }
    }
    if (!this.travel.climbing) this.mover.update(self, ctx, dt);
    if (!this.gunner.look(self, ctx, dt)) faceMovement(self, ctx, dt);
  }

  /**
   * Засада на конвой ВС: ждать на месте под личиной (не дольше ambush.wait с); колонна на марше ближе
   * intercept — наперерез к ведущему; ближе engage и на виду — сигнал группе и огонь; после сигнала —
   * бой до fight с, брошенные конвоем ящики — забрать; конвоя нет и ящиков рядом нет — к люку.
   */
  private updateAmbush(self: Character, ctx: AiContext, dt: number, g: UndergroundGroup | null, fighting: boolean): void {
    const A = PARTISANS.ambush;
    const v = g?.convoy ?? null;
    const live = !!v && ctx.arsenal.convoys.includes(v);
    const city = ctx.map.levelAt(self.x, self.y) === 'city';
    if (!g) {
      this.goHome(self, ctx);
      return;
    }
    if (g.attack) {
      // Первым делом — граната в колонну (в самую гущу экипажа, если добросить).
      if (!this.volley && v && live) {
        this.volley = true;
        const crew = v.crew.filter((c) => c.alive && !c.downed);
        let best: Character | null = null;
        let bestN = 0;
        for (const c of crew) {
          const d = Math.hypot(c.x - self.x, c.y - self.y);
          if (d > GRENADE.maxThrow || d < GRENADE.ai.minDist || !canSeeCircle(ctx.map, self.x, self.y, c.x, c.y, c.radius)) continue;
          const n = crew.filter((o) => Math.hypot(o.x - c.x, o.y - c.y) < GRENADE.radius).length;
          if (n > bestN) {
            bestN = n;
            best = c;
          }
        }
        if (best && self.inventory.has('grenade')) ctx.combat.throwGrenade(self, best.x, best.y, 'grenade');
      }
      // Ящик, брошенный конвоем, рядом — забрать (под огнём — только если близко).
      const crate = city ? this.nearestLoose(self, ctx, A.grab) : null;
      if (crate && (!fighting || Math.hypot(crate.x - self.x, crate.y - self.y) < 60)) {
        if (Math.hypot(crate.x - self.x, crate.y - self.y) < 28) {
          this.mover.stop();
          if (ctx.insurgency.lootCrate(self)) this.work = 0;
        } else if (this.repath <= 0 || this.mover.status === 'idle' || this.mover.status === 'failed') {
          this.repath = 1;
          const a = ctx.nav.nearestWalkable(crate.x, crate.y, 2);
          if (a >= 0) this.mover.goTo(self, ctx, a);
        }
        return;
      }
      // Цель в дальности засады — стоять и стрелять; дальше — подтянуться (отставшие не стоят без дела).
      const t = this.gunner.target;
      if (fighting && t && Math.hypot(t.x - self.x, t.y - self.y) <= A.engage) {
        this.mover.stop();
        return;
      }
      if (fighting && t && (this.repath <= 0 || this.mover.status === 'idle')) {
        this.repath = 1;
        const a = ctx.nav.nearestWalkable(t.x, t.y, 3);
        if (a >= 0) this.mover.goTo(self, ctx, a);
        return;
      }
      if (ctx.insurgency.now - g.firedAt > A.fight || !live) this.goHome(self, ctx);
      else if (live && v && (this.repath <= 0 || this.mover.status === 'idle')) {
        // Огонь открыт, цель не видна — к конвою.
        this.repath = 2;
        const a = ctx.nav.nearestWalkable(v.lead.x, v.lead.y, 3);
        if (a >= 0) this.mover.goTo(self, ctx, a);
      }
      return;
    }
    if (!live || !v) {
      this.goHome(self, ctx);
      return;
    }
    const lead = v.lead;
    const d = Math.hypot(lead.x - self.x, lead.y - self.y);
    // Сигнал и перехват — дело ведущего группы; остальные держатся рядом с ним.
    if (g.lead !== self) {
      const gl = g.lead;
      const dl = Math.hypot(gl.x - self.x, gl.y - self.y);
      const glCity = ctx.map.levelAt(gl.x, gl.y) === 'city';
      if (city && glCity && dl < A.huddle * 0.5) {
        this.travel.stop(this.mover);
        faceTowards(self, lead.x, lead.y, dt);
      } else if (glCity) {
        if (this.repath <= 0 && !this.travel.climbing) {
          this.repath = 1.5;
          this.travel.start(self, ctx, this.mover, { x: gl.x, y: gl.y });
        }
        if (this.travel.update(self, ctx, this.mover, dt) === 'failed' && this.repath <= 0) this.goHome(self, ctx);
      } else {
        // Ведущий ещё под землёй — к своему месту у точки засады.
        const st = this.travel.update(self, ctx, this.mover, dt);
        if (st === 'failed') this.goHome(self, ctx);
      }
      return;
    }
    // Собрались: рядом с ведущим хотя бы двое (или все, если группа меньше).
    // На перехвате (ведущий бежит к колонне, остальные чуть отстают) — в двойном радиусе.
    const huddle = this.intercepting ? A.huddle * 2 : A.huddle;
    const near = g.members.filter((m) => ctx.map.levelAt(m.x, m.y) === 'city' && Math.hypot(m.x - self.x, m.y - self.y) < huddle).length;
    const assembled = near >= Math.min(2, g.members.length);
    if (city && assembled && v.phase === 'march' && d < A.engage && canSeeCircle(ctx.map, self.x, self.y, lead.x, lead.y, lead.radius)) {
      ctx.insurgency.groupAttack(g, self);
      for (const m of g.members) {
        const mb = m.brain;
        if (!(mb instanceof UndergroundBrain)) continue;
        mb.travel.stop(mb.mover);
        const w = ctx.combat.bestWeapon(m, Math.hypot(lead.x - m.x, lead.y - m.y));
        if (w) ctx.combat.equip(m, w);
        // Ждали колонну с прицелом наготове: первая очередь — с полным прицелом.
        m.aim = 1;
        // Первым — носильщика (ящик упадёт), иначе ведущего колонны.
        const carrier = v.crew.find((o) => o.fit && o.carrying && Math.hypot(o.x - m.x, o.y - m.y) < A.engage * 1.3);
        mb.gunner.target = carrier ?? lead;
      }
      return;
    }
    if (city && assembled && v.phase === 'march' && d < A.intercept && !this.travel.climbing) {
      this.intercepting = true;
      if (this.repath <= 0 || this.mover.status === 'idle' || this.mover.status === 'failed') {
        this.repath = 2;
        this.travel.start(self, ctx, this.mover, { x: lead.x, y: lead.y });
      }
      this.travel.update(self, ctx, this.mover, dt);
      return;
    }
    const to = this.spot;
    const st = this.travel.update(self, ctx, this.mover, dt);
    if (to && city && (st === 'arrived' || Math.hypot(to.x - self.x, to.y - self.y) < 24)) {
      this.travel.stop(this.mover);
      faceTowards(self, lead.x, lead.y, dt);
      this.work += dt;
      if (this.work > A.wait) this.goHome(self, ctx);
    } else if (st === 'failed') this.goHome(self, ctx);
  }

  /** Ящик вне склада рядом (брошенный конвоем). */
  private nearestLoose(self: Character, ctx: AiContext, r: number): Vec2 | null {
    let best: Vec2 | null = null;
    let bestD = r;
    for (const cr of ctx.arsenal.looseOutside) {
      const d = Math.hypot(cr.x - self.x, cr.y - self.y);
      if (d < bestD) {
        bestD = d;
        best = cr;
      }
    }
    return best;
  }

  /**
   * Прикрытие (взлом) или дозор (саботаж): встать у своего места и смотреть по сторонам. Дозорный видит
   * ВС ближе group.watch — «шухер», группа уходит. Ведущий закончил (ушёл, погиб) — и сам к люку.
   */
  private updateCover(self: Character, ctx: AiContext, dt: number, g: UndergroundGroup | null, fighting: boolean): void {
    const lead = g?.lead ?? null;
    const leadBusy = !!lead && lead !== self && lead.alive && lead.brain instanceof UndergroundBrain && lead.brain.mode !== 'return' && lead.brain.mode !== 'base';
    if (!g || g.alarm || !leadBusy) {
      this.goHome(self, ctx);
      return;
    }
    if (fighting && this.gunner.target) {
      this.fightMove(self, ctx, dt);
      return;
    }
    const to = this.spot;
    const st = this.travel.update(self, ctx, this.mover, dt);
    const city = ctx.map.levelAt(self.x, self.y) === 'city';
    if (to && city && (st === 'arrived' || Math.hypot(to.x - self.x, to.y - self.y) < 24)) {
      this.travel.stop(this.mover);
      this.work += dt;
      // Осматривается: от места дела — наружу.
      const out = Math.atan2(self.y - g.spot.y, self.x - g.spot.x) + Math.sin(this.work * 0.7) * 1.2;
      faceTowards(self, self.x + Math.cos(out) * 50, self.y + Math.sin(out) * 50, dt);
      if (this.work > 2 && ctx.rng.chance(dt * 0.05)) self.say(ctx.rng.pick(PARTISANS.lines.cover), ctx.law.now, 2);
      if (g.roles.get(self) === 'lookout') {
        for (const o of ctx.entities.near(self.x, self.y, PARTISANS.group.watch, coverNear)) {
          if (!o.fit || !FACTIONS[o.faction].authority || o.disguised) continue;
          if (canSeeCircle(ctx.map, self.x, self.y, o.x, o.y, o.radius)) {
            ctx.insurgency.groupAlarm(g, self);
            this.goHome(self, ctx);
            return;
          }
        }
      }
    } else if (st === 'failed') this.goHome(self, ctx);
  }

  /** Куда идёт (для отладки). */
  get goal(): Vec2 | null {
    return this.travel.goal;
  }
}

