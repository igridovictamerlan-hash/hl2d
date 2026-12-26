import type { Input } from './Input';
import type { EntryJob } from '../systems/EntryPlayer';
import type { Camera } from './Camera';
import type { EventBus } from './EventBus';
import { fightText, rankAt, rankProgress } from '../entities/martial';
import { FIGHT_RANKS } from '../config/martial';
import type { Character } from '../entities/Character';
import { goodsOf, type StreetShop } from '../systems/StreetShops';
import { SUPPLY } from '../config/port';
import { COMMERCE } from '../config/commerce';
import type { AiContext } from '../ai/AiContext';
import type { CheckChoice } from '../ui/CheckPanel';
import type { AlertCode } from '../systems/WarSystem';
import { WAR } from '../config/war';
import { ESCALATION } from '../config/escalation';
import { RELATIONS } from '../config/relations';
import { CHARACTER } from '../config/entities';
import { LAW } from '../config/law';
import { FACTIONS, cpHas, cpUnit } from '../config/factions';
import { poiWorld, cpKit } from '../systems/Population';
import { FIELDCRAFT } from '../config/fieldcraft';
import { WEAPONS, KITS, ITEMS, type ItemId } from '../config/items';
import { UNDERGROUND, INSURGENCY, PARTISANS } from '../config/underground';
import { chargeDef, isUnderground, type Cell } from '../systems/LawSystem';
import { PASSPORT } from '../config/law';
import { CpBrain } from '../ai/brains/CpBrain';
import { PRISON } from '../config/prison';
import { ECONOMY } from '../config/economy';
import { COMBAT, HITS, MINE } from '../config/combat';
import { DOWNED } from '../config/tactics';
import type { RepairSpot } from '../systems/EconomySystem';
import type { TrashPile } from '../systems/LaborSystem';
import type { Litter } from '../systems/HomeCare';
import { HOME_CARE, HOT_GOODS } from '../config/homeMarket';
import { deskRefusal, dutyDesk, homeDeed, type HomeDeed } from './homeUse';
import { PRECINCT } from '../config/precinct';
import { GRENADE_KINDS, isMedic, type Corpse } from '../systems/CombatSystem';
import { LABOR } from '../config/labor';
import { CWU_HQ } from '../config/cwuHq';
import { WORKSHOP } from '../config/workshop';
import type { Bench } from '../systems/Workshop';
import { ACADEMY } from '../config/academy';
import { CRIME } from '../config/crime';
import { HANDS } from '../config/tavernJobs';
import type { JobPanelKind } from '../systems/TavernJobs';
import { CP_UNITS } from '../config/cpUnits';
import { ARSENAL } from '../config/arsenal';
import { GANG_ENTRY } from '../config/gangEntry';
import { GANG_STREET } from '../config/gangWar';
import { isQuartermaster, type DepotAct, type Slot } from '../systems/Arsenal';
import { coverAuthority } from '../entities/cover';
import type { WeaponWheel } from '../ui/WeaponWheel';
import { HUD } from '../config/hud';
import { USE_REACH as REACH, USE_TEXT } from '../config/hints';
import { GROUND } from '../config/ground';
import { FURN_USE } from '../config/homeFurniture';
import type { FurnAct } from '../systems/Furnishings';
import { queueFirst, useHint, type UseHint } from './useHint';
import { LOCKS } from '../config/locks';
import { HOUSEHOLDS } from '../config/households';
import { BODY } from '../config/body';
import { DASH } from '../config/dash';
import { CUFFS, CUSTODY } from '../config/cuffs';
import { swingStep, turnRate } from '../entities/body';
import type { DoorGroup } from '../systems/DoorSystem';
import { drunkTurn } from '../world/TavernRenderer';

const near: Character[] = [];

/**
 * Управление игроком: движение и взгляд, E — терминал найма, F — действие роли
 * (у ВС: проверить документы у того, кто перед вами), 1/2/3 — решение по проверке.
 * Если игрок задержан (у него временно есть мозг PrisonerBrain), ввод движения игнорируется.
 */
export class PlayerController {
  /** Идёт проверка документов, начатая игроком-ВС. */
  private check: { target: Character; until: number } | null = null;
  /** Чинит ли игрок (ТС) поломку. */
  private repairing: RepairSpot | null = null;
  /** Лезет по люку: сколько осталось и куда. */
  private climbing: { left: number; to: { x: number; y: number }; down: boolean } | null = null;
  /** Саботирует узел Протектората (повстанец). */
  private sabotaging: { spot: RepairSpot; progress: number } | null = null;
  /** Работа у места (фасовка на заводе) и действие с таймером (уборка, поиск в мусоре, взлом, кража). */
  private task: { kind: 'clean' | 'search' | 'hack' | 'pick' | 'rob' | 'scan' | 'paper' | 'dress' | 'papers' | 'identity' | 'break' | 'armory' | 'depot' | 'beacon' | 'bench' | 'check' | 'requisition' | 'lockpick' | 'kick' | 'furn' | 'shift' | 'tidy' | 'entry'; entry?: EntryJob; litter?: Litter; zone?: readonly [number, number]; x: number; y: number; left: number; total: number; pile?: TrashPile; victim?: Character; corpse?: Corpse; cell?: Cell; act?: DepotAct; slot?: Slot; door?: DoorGroup; furn?: NonNullable<FurnAct['task']> } | null = null;
  /** Последний стук в дверь (второй E по той же двери в LOCKS.knock.window с — выбить). */
  private knockDoor: DoorGroup | null = null;
  private knockAt = -1e9;
  /** Откат бунта у игрока-спецагента (G). */
  private riotCooldown = 0;
  private healCooldown = 0;

  constructor(
    private readonly input: Input,
    private readonly camera: Camera,
    private readonly bus: EventBus,
    private readonly hooks: {
      openRoleMenu(): void;
      menuOpen(): boolean;
      openShop(kind: 'cwu' | 'black' | 'street', street?: StreetShop): void;
      /** Панель бара «Перекат»: открытая (null — закрыта) и открыть. */
      tavernPanel(): { key(n: 1 | 2 | 3): void; key4?(): void } | null;
      openTavern(kind: 'bar' | 'arm' | 'cards'): void;
      openEntry(): void;
      /** Дела и наёмники из бара (docs/tavern.md). */
      openJob(kind: JobPanelKind): void;
      /** Стойка штаба ТС: наряды и места в штате (docs/workshop.md). */
      openHq(): void;
      /** Банда игрока: разговор с авторитетом (boss) или общак (docs/city-life.md «Игрок в банде»). */
      openGang(boss: boolean): void;
      /** Окно жилконторы в штабе ТС (docs/households.md). */
      openHome(): void;
      toggleInventory(): void;
      /** Обыск тела: инвентарь с вещами рядом (открыт — закрыть). */
      openLoot(): void;
      placeBarrier(): string | null;
      checkPanelTarget(): Character | null;
      closeCheckPanel(choice: CheckChoice): void;
      openCodePanel(): void;
      codePanelOpen(): boolean;
      chooseCode(code: AlertCode): void;
      closeCodePanel(): void;
      /** Колесо оружия (B1) и замедление мира, пока оно открыто. */
      wheel: WeaponWheel;
      setSlow(on: boolean): void;
      /** Метка на карте (адрес поручения). */
      setMarker(x: number, y: number): void;
    },
  ) {}

  /** Сколько зажата Q, с (-1 — не зажата): коротко — следующее оружие, дольше — колесо. */
  private qHeld = -1;
  /** Вес оружия: скорость поворота ствола (рад/с) и выстрел, нажатый, пока ствол не поднят после бега (ждёт столько с). */
  private turnVel = 0;
  private shotQueued = 0;
  /** Рассказали, как драться (раз за игру). */
  private fightTold = false;
  /** Рывок нажат чуть раньше, чем можно, — ждёт столько с. */
  private dashQueued = 0;

  /** Граната в руке (зажата T): сколько держит, с (−1 — нет); запал горит после FIELDCRAFT.cook.hold с. */
  nadeHeld = -1;
  private nadeRmb = false;

  /**
   * Граната: T коротко — бросок к курсору; зажать (FIELDCRAFT.cook) — видно, куда упадёт, дольше hold с — запал горит уже в
   * руке (после броска рванёт раньше), отпустить — бросок; в руке не взорвётся — бросит сам. ПКМ, пока запал не горит, — отмена.
   */
  private grenade(p: Character, ctx: AiContext, dt: number): void {
    const i = this.input;
    const { combat } = ctx;
    const C = FIELDCRAFT.cook;
    const at = () => this.camera.screenToWorld(i.mouseX, i.mouseY);
    if (i.wasPressed('grenade') && this.nadeHeld < 0) {
      if (!GRENADE_KINDS.some((g) => p.inventory.has(g))) this.say('Гранат нет.');
      else if (!i.mouseInside) return;
      else if (combat.fieldcraft && i.isDown('grenade') && combat.canThrow(p)) {
        this.nadeHeld = 0;
        this.nadeRmb = i.aimDown;
      } else {
        const m = at();
        combat.throwGrenade(p, m.x, m.y);
      }
      return;
    }
    if (this.nadeHeld < 0) return;
    const k = combat.grenadeOf(p);
    if (!k || !combat.canThrow(p, k)) {
      this.nadeHeld = -1;
      return;
    }
    this.nadeHeld += dt;
    const cooked = Math.max(0, this.nadeHeld - C.hold);
    const cancel = i.aimDown && !this.nadeRmb;
    this.nadeRmb = i.aimDown;
    if (cancel && cooked <= 0) {
      this.nadeHeld = -1;
      return;
    }
    if (i.isDown('grenade') && combat.fuseOf(k) - cooked > C.left) return;
    this.nadeHeld = -1;
    const m = at();
    combat.throwGrenade(p, m.x, m.y, k, cooked);
  }

  /** Закрыть колесо без выбора (умер, упал, открылось меню). */
  private dropWheel(): void {
    this.qHeld = -1;
    if (!this.hooks.wheel.open) return;
    this.hooks.wheel.close();
    this.hooks.setSlow(false);
  }

  reset(): void {
    this.nadeHeld = -1;
    this.check = null;
    this.repairing = null;
    this.climbing = null;
    this.sabotaging = null;
    this.task = null;
  }

  /** Зона точной работы на полоске (станок в цехе), доли 0..1; null — нет. */
  get zone(): readonly [number, number] | null {
    return this.task?.zone ?? null;
  }

  /** Прогресс текущего действия (люк, саботаж, ремонт) 0..1 — полоска над игроком; null — нет. */
  get progress(): number | null {
    if (this.climbing) return 1 - this.climbing.left / UNDERGROUND.climbTime;
    if (this.task) return 1 - this.task.left / this.task.total;
    if (this.sabotaging) return this.sabotaging.progress / INSURGENCY.sabotageTime;
    if (this.repairing) return this.repairing.progress / ECONOMY.repairs.time;
    // Перевязка и растяжка — полоска по времени боя.
    const p = this.playerRef;
    const combat = this.combatRef;
    if (p?.cuffing && this.lawRef) return Math.max(0, Math.min(1, (this.lawRef.now - p.cuffFrom) / Math.max(0.01, p.cuffUntil - p.cuffFrom)));
    if (p && combat) {
      if (p.reviveUntil > combat.now) {
        const total = p.reviveArrest ? DOWNED.cuffTime : DOWNED.reviveTime * (isMedic(p) ? DOWNED.medicMul : 1) * (combat.hasDressing(p) ? 1 : DOWNED.bare.time);
        return 1 - (p.reviveUntil - combat.now) / total;
      }
      if (p.plantUntil > combat.now) return 1 - (p.plantUntil - combat.now) / MINE.plantTime;
      if (p.bandageUntil > combat.now) return 1 - (p.bandageUntil - combat.now) / HITS.bandageTime;
    }
    return null;
  }

  private say(text: string, kind: 'system' | 'world' | 'law' = 'system'): void {
    this.bus.emit('log', { text, kind });
  }

  private combatRef: AiContext['combat'] | null = null;
  private playerRef: Character | null = null;
  private lawRef: AiContext['law'] | null = null;

  update(p: Character, ctx: AiContext, dt: number): void {
    const i = this.input;
    this.playerRef = p;
    this.combatRef = ctx.combat;
    this.lawRef = ctx.law;
    const law = p.law;
    this.healCooldown -= dt;
    this.riotCooldown -= dt;
    if (!p.alive || p.downed) this.dropWheel();
    if (!p.alive) {
      this.nadeHeld = -1;
      p.wantX = p.wantY = 0;
      return;
    }
    // Поручение просрочено — посылку забирают.
    const late = ctx.errands?.update(p);
    if (late) this.say(late, 'world');
    // Тяжело ранен: ползёт (скорость режет бой), ничего не может; E — не ждать помощи.
    if (p.downed) {
      this.reset();
      p.aiming = false;
      p.crouch = false;
      const { mx, my, len } = this.moveDir(i);
      p.wantX = mx * CHARACTER.walkSpeed;
      p.wantY = my * CHARACTER.walkSpeed;
      if (len > 0) p.facing = Math.atan2(my, mx);
      if (i.wasPressed('interact')) ctx.combat.kill(p, p.lastAttacker, 'не дождался помощи');
      if (i.wasPressed('inventory')) this.hooks.toggleInventory();
      return;
    }
    // Спит (systems/Furnishings.ts): пошёл, нажал E или выстрел — встал, остального не делает.
    if (p.asleep && p.perch && !p.brain) {
      p.wantX = p.wantY = 0;
      p.aiming = false;
      if (this.moveDir(i).len > 0 || i.wasPressed('interact') || i.mouseDown) {
        ctx.furnishings.leave(p);
        this.say(FURN_USE.text.woke);
      } else if (i.wasPressed('inventory')) this.hooks.toggleInventory();
      return;
    }
    // Люк: стоит на месте, по истечении — у парного люка на другом уровне.
    if (this.climbing) {
      p.wantX = p.wantY = 0;
      this.climbing.left -= dt;
      if (this.climbing.left > 0) return;
      const { to, down } = this.climbing;
      this.climbing = null;
      ctx.cuffs.through(p, to);
      const zone = ctx.map.zoneAtWorld(p.x, p.y)?.name ?? '';
      this.say(down ? 'Вы спустились в канализацию. E у лестницы — наверх.' : `Вы вылезли из люка — ${zone}.`, 'world');
      return;
    }
    const locked = !!p.brain || law.phase === 'checking' || this.hooks.menuOpen();
    // Надевает или снимает наручники — стоит; нажал ход — бросил (человек вырвался).
    if (p.cuffing && !p.brain && (i.wasPressed('up') || i.wasPressed('down') || i.wasPressed('left') || i.wasPressed('right') || i.wasPressed('dash'))) ctx.cuffs.cancel(p);
    if (p.cuffing && !locked) {
      // Сперва шаг вплотную: руки должны достать до запястий.
      const dx = p.cuffing.x - p.x;
      const dy = p.cuffing.y - p.y;
      const far = Math.hypot(dx, dy) - CUSTODY.fit.close;
      const go = far > 1 ? Math.min(CHARACTER.walkSpeed, far * 8) / (far + CUSTODY.fit.close) : 0;
      p.wantX = dx * go;
      p.wantY = dy * go;
      p.aiming = false;
      this.turnVel = 0;
      ctx.combat.melee.guard(p, false);
      p.facing = Math.atan2(dy, dx);
    } else if (locked) {
      if (!p.brain) p.wantX = p.wantY = 0;
      p.aiming = false;
      this.turnVel = 0;
      ctx.combat.melee.guard(p, false);
    } else {
      let { mx, my } = this.moveDir(i);
      const { len, k } = this.moveDir(i);
      // Сидел в баре — пошёл, значит встал; пьяного заносит (systems/Tavern).
      if (len > 0 && ctx.tavern?.player.seated) ctx.tavern.player.stand(p);
      const turn = len > 0 ? drunkTurn(p.drunk, ctx.combat.now) : 0;
      if (turn) [mx, my] = [mx * Math.cos(turn) - my * Math.sin(turn), mx * Math.sin(turn) + my * Math.cos(turn)];
      // Прицеливание (ПКМ): медленный шаг, бег невозможен; конус сужается.
      const aw = p.weapon ? WEAPONS[p.weapon] : null;
      p.aiming = i.aimDown && !!aw && aw.mode !== 'melee';
      // Без оружия или с холодным ПКМ — блок (удар ЛКМ его опускает).
      const guard = ctx.combat.melee.guard(p, i.aimDown && (!aw || aw.mode === 'melee') && !this.hooks.wheel.open);
      // Ведёт под локоть — шагом.
      const run = (i.isDown('run') || i.moveRun) && len > 0 && !p.aiming && !guard && !p.leading;
      // C — присесть (на бегу — подкат), Space — рывок (на бегу — нырок); побежал — встал.
      this.moves(p, ctx, mx, my, len, run, dt);
      if (run && !p.dash) p.crouch = false;
      // Выдохся — только трусцой, пока не отдышится.
      // Развернулся, а ведомый ещё сзади — ждёт, пока тот обойдёт: иначе прошёл бы сквозь него.
      const led = p.leading;
      const ahead = led && len > 0 ? ((led.x - p.x) * mx + (led.y - p.y) * my) / (len * Math.max(1, Math.hypot(led.x - p.x, led.y - p.y))) : 1;
      const pace = led ? CUFFS.lead.speed * (ahead < 0.3 ? CUFFS.lead.pivot : 1) : 1;
      const speed = (p.aiming ? CHARACTER.walkSpeed * aw!.aimMove : run ? (p.spent ? DASH.stamina.jog : CHARACTER.runSpeed) : CHARACTER.walkSpeed) * (run ? 1 : k) * pace;
      p.wantX = mx * speed;
      p.wantY = my * speed;
      // Пока открыто колесо оружия, мышь выбирает сектор, а не взгляд.
      // В нырке тело летит, куда нырнуло; в рывке и подкате смотрит и целится, куда курсор.
      if (p.dash?.kind === 'dive') this.turnVel = 0;
      else if (ctx.combat.weight) this.turnBody(p, i, mx, my, len, run && !p.dash, dt);
      else if (i.mouseInside && !this.hooks.wheel.open) {
        const m = this.camera.screenToWorld(i.mouseX, i.mouseY);
        p.facing = Math.atan2(m.y - p.y, m.x - p.x);
      } else if (len > 0 && !i.mouseInside) p.facing = Math.atan2(my, mx);
      // Сидит на стуле или диване — смотрит, куда тот повёрнут.
      if (p.perch && !p.perch.out && !p.aiming) p.facing = p.perch.angle;
    }
    if (i.wasPressed('inventory')) this.hooks.toggleInventory();
    if (this.hooks.menuOpen() || p.brain || p.cuffing) {
      this.nadeHeld = -1;
      this.dropWheel();
      return;
    }

    // Смена оружия: Q коротко — следующее (после последнего — убрать), зажать — колесо оружия
    // (мир замедлен, мышь — сектор, колесо мыши — ствол в секторе, отпустить — взять); H — убрать.
    const wheel = this.hooks.wheel;
    if (i.isDown('nextWeapon')) {
      this.qHeld = this.qHeld < 0 ? 0 : this.qHeld + dt;
      if (!wheel.open && this.qHeld >= HUD.wheel.hold) {
        wheel.show(p, ctx.combat);
        this.hooks.setSlow(true);
      }
    } else if (this.qHeld >= 0) {
      this.qHeld = -1;
      if (wheel.open) {
        this.hooks.setSlow(false);
        this.applyWheel(p, ctx, wheel.close());
      } else this.cycleWeapon(p, ctx);
    } else if (i.wasPressed('nextWeapon')) this.cycleWeapon(p, ctx); // нажали и отпустили между тиками (быстрое касание)
    if (wheel.open) {
      wheel.aim(i.mouseX - i.width / 2, i.mouseY - i.height / 2);
      if (i.wheel) wheel.scroll(i.wheel);
    }
    if (i.wasPressed('holster') && p.weapon) {
      ctx.combat.equip(p, null);
      this.say('Оружие убрано.');
    }
    // Приём: когда соперник открылся, над ним горит E. Драка кончилась — чему научился.
    const lesson = ctx.combat.melee.openings.update(p, dt);
    if (lesson) {
      const r = rankAt(lesson.to);
      const next = FIGHT_RANKS[r + 1];
      this.say(`Драка пошла впрок. Вы — ${FIGHT_RANKS[r].name}${next ? `, до ранга «${next.name}» пройдено ${Math.floor(rankProgress(p) * 100)} %` : ''}.`, 'world');
    }
    // Без оружия в руках — кулаки (ЛКМ): серия джеб — прямой — хук; нажатый чуть раньше удар выйдет сам.
    if (!p.weapon && i.mouseInside && !wheel.open && this.nadeHeld < 0 && i.mousePressed) {
      const m = this.camera.screenToWorld(i.mouseX, i.mouseY);
      ctx.combat.punch(p, m.x, m.y);
      // Первый удар за игру — чему учился и чем драться.
      if (ctx.combat.melee.arts && !this.fightTold && p.melee.attack) {
        this.fightTold = true;
        this.say(`Как вы дерётесь: ${fightText(p)}. ЛКМ — бить, ПКМ — закрыться. Соперник раскрылся — над ним загорится E: нажмите, и приём выйдет сам. Чем выше ваш ранг, тем чаще это бывает; растёт он от драк.`, 'world');
      }
    }
    // Оскорбить того, кто перед вами (O): может начаться драка, ВС потребует документы.
    if (i.wasPressed('hands')) {
      if (ctx.hands?.hands.length) this.hooks.openJob('hands');
      else this.say(HANDS.log.none);
    }
    if (i.wasPressed('insult') && ctx.tavern?.player.refuse(p)) {
      // Послал задиру в баре — драка.
    } else if (i.wasPressed('insult') && ctx.brawls) {
      const t = ctx.brawls.targetFor(p);
      if (!t) this.say('Рядом никого — оскорблять некого.');
      else {
        const msg = ctx.brawls.insult(p, t);
        if (msg) this.say(msg, 'world');
      }
    }
    // Стрельба: автомат — пока зажата кнопка, остальное — по клику; дубинка и нож — удар серии.
    // Вес оружия: пуля летит туда, куда смотрит ствол (он догоняет курсор); клик, пока ствол не поднят после бега, —
    // выстрел, как только поднимется (не дольше BODY.ready.queue с).
    const w = p.weapon ? WEAPONS[p.weapon] : null;
    this.shotQueued = Math.max(0, this.shotQueued - dt);
    // Прикладом — и пока меняет магазин, и когда ствол зажат вплотную.
    if (ctx.combat.fieldcraft && i.wasPressed('butt') && i.mouseInside && !wheel.open && this.nadeHeld < 0) {
      const m = this.camera.screenToWorld(i.mouseX, i.mouseY);
      ctx.combat.melee.butt(p, m.x, m.y);
    }
    if (w && i.mouseInside && !wheel.open && this.nadeHeld < 0 && (w.mode === 'auto' ? i.mouseDown : i.mousePressed || this.shotQueued > 0)) {
      const m = this.camera.screenToWorld(i.mouseX, i.mouseY);
      if (w.ammo && p.mag <= 0 && !ctx.combat.reloading(p)) {
        this.shotQueued = 0;
        if (!ctx.combat.reload(p) && i.mousePressed) {
          ctx.combat.emit('dry', p.x, p.y, p.facing, w.class, p);
          this.say('Нет патронов.');
        }
      } else if (ctx.combat.weight && w.mode !== 'melee') {
        if (p.lowered > BODY.ready.block) {
          if (i.mousePressed) this.shotQueued = BODY.ready.queue;
        } else {
          this.shotQueued = 0;
          const d = Math.hypot(m.x - p.x, m.y - p.y);
          ctx.combat.fire(p, p.x + Math.cos(p.facing) * d, p.y + Math.sin(p.facing) * d);
        }
      } else ctx.combat.fire(p, m.x, m.y);
    }
    if (i.wasPressed('grenadeKind')) {
      // Следующая граната из тех, что есть.
      const have = GRENADE_KINDS.filter((g) => p.inventory.has(g));
      if (!have.length) this.say('Гранат нет.');
      else {
        p.grenadeKind = have[(have.indexOf(p.grenadeKind) + 1) % have.length];
        this.say(`Граната: ${ITEMS[p.grenadeKind].name} (${p.inventory.count(p.grenadeKind)}).`);
      }
    }
    this.grenade(p, ctx, dt);
    if (i.wasPressed('mine')) {
      const k = ctx.combat.mineKindOf(p);
      if (!k) this.say('Нечем минировать: нужна осколочная или зажигательная граната.');
      else if (!ctx.combat.startPlant(p, k)) this.say('Сейчас не получится — руки заняты.');
      else this.say(`Ставите растяжку (${ITEMS[k].name.toLowerCase()})… не двигайтесь.`);
    }
    if (i.wasPressed('bandage')) {
      if (ctx.combat.bandaging(p)) this.say('Уже перевязываетесь.');
      else if (!ctx.combat.hasDressing(p)) this.say('Нет бинтов и аптечек.');
      else if (ctx.combat.busy(p)) this.say('Сейчас не получится — руки заняты.');
      else if (!ctx.combat.startBandage(p)) this.say('Перевязывать нечего.');
      else this.say(p.bleed > 0 ? 'Перевязываетесь…' : 'Обрабатываете раны…');
    }
    if (i.wasPressed('reload') && w?.ammo && !ctx.combat.reload(p) && ctx.combat.reserveAmmo(p) <= 0 && p.mag < w.magazine) this.say('Нет запасных патронов.');
    if (i.wasPressed('drag')) this.drag(p, ctx);
    if (i.wasPressed('interact') && !ctx.combat.melee.openings.press(p) && !this.rescue(p, ctx)) this.interact(p, ctx);
    if (i.wasPressed('roleAction')) this.roleAction(p, ctx);
    if (i.wasPressed('special')) this.special(p, ctx);
    if (this.sabotaging) {
      const sb = this.sabotaging;
      if (Math.hypot(sb.spot.x - p.x, sb.spot.y - p.y) > 36 || sb.spot.broken) {
        this.sabotaging = null;
        if (!sb.spot.broken) this.say('Саботаж прерван — отошли слишком далеко.');
      } else if ((sb.progress += dt) >= INSURGENCY.sabotageTime) {
        this.sabotaging = null;
        ctx.economy.sabotage(sb.spot, p);
        ctx.ledger.fromAbroad(ctx.insurgency.purse, p, INSURGENCY.sabotageReward, 'reward');
        this.say(`Узел Протектората выведен из строя. Сопротивление платит: +${INSURGENCY.sabotageReward} токенов. Уходите!`, 'world');
      }
    }
    if (this.task) this.updateTask(p, ctx, dt);
    // Смену сбросило что-то постороннее (меню роли, reset) — станок свободен.
    if (this.task?.kind !== 'shift' && ctx.workshop?.benchOf(p)) ctx.workshop.release(p);
    // Поза у станка — пока работает.
    const pose = this.task?.kind === 'shift' ? 'tool' : '';
    if (pose || p.task === 'tool') p.task = pose;
    const mark = ctx.workshop?.takeMarker();
    if (mark) this.hooks.setMarker(mark.x, mark.y);
    if (this.repairing) {
      const r = this.repairing;
      if (Math.hypot(r.x - p.x, r.y - p.y) > 36) {
        this.repairing = null;
        this.say('Ремонт прерван — отошли слишком далеко.');
      } else if (ctx.economy.repairStep(p, r, dt)) this.repairing = null;
    }
    // Терминал кодов тревоги: 1 — жёлтый, 2 — красный, 3 — отбой; отошёл — закрыт.
    if (this.hooks.codePanelOpen()) {
      const term = poiWorld(ctx, 'code_terminal');
      if (!term || Math.hypot(term.x - p.x, term.y - p.y) > WAR.terminal.reach + 16) this.hooks.closeCodePanel();
      else if (i.wasPressed('choice1')) this.hooks.chooseCode('yellow');
      else if (i.wasPressed('choice2')) this.hooks.chooseCode('red');
      else if (i.wasPressed('choice3')) this.hooks.chooseCode('green');
    } else if (this.hooks.tavernPanel()) {
      const bar = this.hooks.tavernPanel()!;
      for (const n of [1, 2, 3] as const) if (i.wasPressed(`choice${n}`)) bar.key(n);
      if (i.wasPressed('choice4')) bar.key4?.();
    } else if (this.hooks.checkPanelTarget()) {
      if (i.wasPressed('choice1')) this.hooks.closeCheckPanel('release');
      else if (i.wasPressed('choice2')) this.hooks.closeCheckPanel('fine');
      else if (i.wasPressed('choice3')) this.hooks.closeCheckPanel('arrest');
    } else if (ctx.hq?.reviews.mine.review) {
      // Красный участок поручен игроку: закрыть, искать, ушёл.
      for (const n of [1, 2, 3] as const) if (i.wasPressed(`choice${n}`)) ctx.hq.reviews.mine.choose(n);
    }
    this.updateCheck(p, ctx);
    // Игрок-ВС догнал беглеца — задержание.
    if (FACTIONS[p.faction].authority) {
      for (const o of ctx.entities.near(p.x, p.y, LAW.catchDistance, near)) {
        if (o !== p && o.law.handler === p && o.law.phase === 'fleeing') ctx.law.arrest(p, o, 'resisting');
      }
    }
  }

  /**
   * Куда идти: клавиши (WASD) или стик сенсорного экрана (Input.moveX/moveY — направление × доля скорости).
   * mx, my — единичное направление, len > 0 — идёт, k — множитель скорости (стик чуть тронут — медленный шаг).
   */
  /**
   * Вес оружия (часть мира weight): взгляд со стволом поворачивается к курсору с конечной скоростью (тяжёлый ствол,
   * прицел, нагрузка — медленнее); на бегу — по ходу (ствол опущен); без мыши — по ходу. Колесо оружия — держит.
   */
  private turnBody(p: Character, i: Input, mx: number, my: number, len: number, run: boolean, dt: number): void {
    let target: number;
    if (run && len > 0) target = Math.atan2(my, mx);
    else if (i.mouseInside && !this.hooks.wheel.open) {
      const m = this.camera.screenToWorld(i.mouseX, i.mouseY);
      target = Math.atan2(m.y - p.y, m.x - p.x);
    } else if (len > 0 && !i.mouseInside) target = Math.atan2(my, mx);
    else {
      this.turnVel = 0;
      return;
    }
    const r = swingStep(p.facing, this.turnVel, target, turnRate(p, p.aiming), dt);
    p.facing = r.angle;
    this.turnVel = r.vel;
    p.swing = r.vel;
  }

  /**
   * Рывок, подкат и нырок по клавишам: нажал чуть раньше (ещё встаёт) — выйдет сам, как только можно. Сил нет — шкала
   * мигает (Dashes.deniedAt).
   */
  private moves(p: Character, ctx: AiContext, mx: number, my: number, len: number, run: boolean, dt: number): void {
    const i = this.input;
    const dashes = ctx.combat.dashes;
    const fast = run && !p.spent && Math.hypot(p.vx, p.vy) >= DASH.slideFrom;
    const ang = len > 0 ? Math.atan2(my, mx) : p.facing;
    if (i.wasPressed('crouch')) {
      if (dashes.on && fast) dashes.start(p, 'slide', ang);
      else if (!p.dash) p.crouch = !p.crouch;
    }
    if (i.wasPressed('dash') && dashes.on && !p.leading) this.dashQueued = DASH.queue;
    if (this.dashQueued <= 0) return;
    this.dashQueued -= dt;
    const kind = fast ? 'dive' : 'dash';
    if (!dashes.can(p, kind)) return;
    this.dashQueued = 0;
    dashes.start(p, kind, ang);
  }

  private moveDir(i: Input): { mx: number; my: number; len: number; k: number } {
    let mx = (i.isDown('right') ? 1 : 0) - (i.isDown('left') ? 1 : 0);
    let my = (i.isDown('down') ? 1 : 0) - (i.isDown('up') ? 1 : 0);
    let k = 1;
    if (mx === 0 && my === 0 && (i.moveX !== 0 || i.moveY !== 0)) {
      mx = i.moveX;
      my = i.moveY;
      k = Math.min(1, Math.hypot(mx, my));
    }
    const len = Math.hypot(mx, my);
    if (len > 0) {
      mx /= len;
      my /= len;
    }
    return { mx, my, len, k };
  }

  /** Ближайший лежащий тяжелораненый в досягаемости (кроме себя) или null. */
  private downedNear(p: Character, ctx: AiContext): Character | null {
    let best: Character | null = null;
    let bestD: number = DOWNED.reach + p.radius;
    for (const o of ctx.entities.near(p.x, p.y, bestD, near)) {
      const d = Math.hypot(o.x - p.x, o.y - p.y);
      if (o !== p && o.alive && o.downed && d < bestD) {
        bestD = d;
        best = o;
      }
    }
    return best;
  }

  /**
   * E у лежащего: своего — поднять (бинт или аптечка; без них — подручными, дольше), врага Протектората (игрок-ВС) —
   * стабилизировать и задержать. true — действие начато или объяснено (дальше E не идёт).
   */
  private rescue(p: Character, ctx: AiContext): boolean {
    const t = this.downedNear(p, ctx);
    if (!t) return false;
    const combat = ctx.combat;
    if (p.reviving === t) return true;
    if (combat.canRevive(p, t, true)) {
      combat.startRevive(p, t, true);
      this.say(`Стабилизируете ${t.name} для задержания…`);
      return true;
    }
    if (combat.isHostile(p, t)) return false;
    const bare = !combat.hasDressing(p);
    if (combat.startRevive(p, t)) this.say(bare ? `Поднимаете ${t.name} без бинта — ремнём вместо жгута, дольше… не отходите.` : `Поднимаете ${t.name}… не отходите.`);
    else this.say('Его уже поднимают.');
    return true;
  }

  /** Что сделают E и — с закованным или сдавшимся рядом — F и X: подпись у предмета или человека. */
  hint(p: Character, ctx: AiContext): UseHint | null {
    if (p.cuffing) return null;
    const own = this.eHint(p, ctx);
    if (!p.alive || p.downed || p.brain || p.reviving || p.dragging || this.task || this.climbing || this.repairing || this.sabotaging || this.hooks.menuOpen() || ctx.combat.melee.openings.fighting) return own;
    const c = ctx.cuffs?.hint(p) ?? null;
    if (!c || !own || own.talk) return c ?? own;
    // И у E есть дело здесь же (ограбить, обыскать): рядом — клавиша наручников.
    return c.no ? own : { ...own, also: [{ key: c.key ?? 'E', text: c.text }, ...(c.also ?? [])] };
  }

  /** Что сделает E прямо сейчас (подпись у предмета); null — ничего или игрок занят. */
  private eHint(p: Character, ctx: AiContext): UseHint | null {
    // В драке E — приём (systems/Openings.ts), подписи у предметов только мешают.
    if (ctx.combat.melee.openings.fighting) return null;
    if (this.task?.kind === 'shift' && p.alive && !this.hooks.menuOpen()) {
      const k = 1 - this.task.left / this.task.total;
      const [a, b] = this.task.zone!;
      return k >= a && k <= b ? { text: USE_TEXT.benchNow, x: this.task.x, y: this.task.y } : { text: k < a ? USE_TEXT.benchWait : USE_TEXT.benchLate, x: this.task.x, y: this.task.y, no: true };
    }
    if (!p.alive || p.downed || p.brain || p.reviving || this.task || this.climbing || this.repairing || this.sabotaging || this.hooks.menuOpen()) return null;
    const bribe = ctx.gangs?.street.peekBribe(p);
    if (bribe || p.law.phase === 'checking') return bribe ?? null;
    const t = this.downedNear(p, ctx);
    if (t) {
      const at = { x: t.x, y: t.y };
      if (ctx.combat.canRevive(p, t, true)) return { text: USE_TEXT.cuffHurt, ...at };
      if (!ctx.combat.isHostile(p, t)) return ctx.combat.canRevive(p, t) ? { text: USE_TEXT.revive, ...at } : { text: USE_TEXT.reviveBusy, ...at, no: true };
    }
    const knocked = this.knockDoor && ctx.law.now - this.knockAt < LOCKS.knock.window ? this.knockDoor.id : -1;
    return useHint(p, ctx, (range, ok) => this.facingTarget(p, ctx, range, ok), knocked);
  }

  /** X: тащить ближайшего лежащего / отпустить. */
  private drag(p: Character, ctx: AiContext): void {
    if (p.dragging) {
      ctx.combat.stopDrag(p);
      return this.say('Отпустили раненого.');
    }
    // Закованного — вести или оставить на месте.
    if (ctx.cuffs.toggle(p)) return;
    const t = this.downedNear(p, ctx);
    if (!t) return this.say('Рядом нет раненых, которых можно тащить, и закованных.');
    if (ctx.combat.startDrag(p, t)) this.say(`Тащите ${t.name}. X — отпустить.`);
    else this.say('Сейчас не получится.');
  }

  /** Выбор в колесе оружия: взять ствол, выбрать гранату для T или убрать оружие. */
  private applyWheel(p: Character, ctx: AiContext, c: ReturnType<WeaponWheel['close']>): void {
    if (!c) return;
    if (c.kind === 'grenade') {
      p.grenadeKind = c.id;
      return this.say(`Граната: ${ITEMS[c.id].name} (${p.inventory.count(c.id)}). T — бросить.`);
    }
    const id = c.kind === 'weapon' ? c.id : null;
    if (id === p.weapon) return;
    ctx.combat.equip(p, id);
    this.say(id ? `В руках: ${WEAPONS[id].name}.` : 'Оружие убрано.');
  }

  /** Q: следующее оружие из инвентаря; после последнего — убрать. */
  private cycleWeapon(p: Character, ctx: AiContext): void {
    const list = ctx.combat.weaponsOf(p);
    if (list.length === 0) return this.say('Оружия нет.');
    const k = p.weapon ? list.indexOf(p.weapon) : -1;
    const next = k + 1 < list.length ? list[k + 1] : null;
    ctx.combat.equip(p, next);
    this.say(next ? `В руках: ${WEAPONS[next].name}.` : 'Оружие убрано.');
  }

  /** E: взаимодействие с ближайшим — терминал, магазин, тело, раздача, ремонт, оружейная. */
  private interact(p: Character, ctx: AiContext): void {
    // Новая ветка здесь — строка в core/useHint.ts (подпись «E — …» у предмета).
    const eco = ctx.economy;
    // У станка E — удар по зоне точности, а не новое дело.
    if (this.task?.kind === 'shift') return this.strike(p, ctx);
    // Бандита остановил патруль — договориться (systems/GangStreet).
    const bribe = ctx.gangs?.street.bribe(p);
    if (bribe) return this.say(bribe);
    // Жертва убегает или лежит; у прилавка — потребовать дань (systems/GangJobs).
    const prey = ctx.gangs?.street.use(p);
    if (prey !== null && prey !== undefined) {
      if (prey) this.say(prey, 'world');
      return;
    }
    const toll = ctx.gangs?.jobs.use(p);
    if (toll) return this.say(toll, 'world');
    // Сидит на мебели — встать.
    if (ctx.furnishings?.on(p) && this.furniture(p, ctx)) return;
    // Дела из бара: заказчик, наёмник, скупщик, должник, касса, делёж.
    const job = ctx.jobs?.use(p);
    if (job) {
      if (job.panel) this.hooks.openJob(job.panel);
      if (job.text) this.say(job.text, 'world');
      return;
    }
    // Бар «Перекат»: стойка, стулья, карты, армрестлинг, задира.
    const bar = ctx.tavern?.use(p);
    if (bar) {
      if (bar.panel) this.hooks.openTavern(bar.panel);
      if (bar.text) this.say(bar.text, 'world');
      return;
    }
    const d = (q: { x: number; y: number } | null) => (q ? Math.hypot(q.x - p.x, q.y - p.y) : Infinity);
    // Въездной КПП: окно, шлагбаумы, грузовик, прожектор, свой приезд (systems/EntryPlayer).
    const kpp = ctx.entry?.present ? ctx.entry.player.use(p) : null;
    if (kpp) {
      if (kpp.panel) this.hooks.openEntry();
      if (kpp.job) this.task = { kind: 'entry', entry: kpp.job.kind, x: p.x, y: p.y, left: kpp.job.time, total: kpp.job.time };
      if (kpp.text) this.say(kpp.text, 'world');
      return;
    }
    const terminal = poiWorld(ctx, 'recruit_terminal');
    if (d(terminal) < REACH) return this.hooks.openRoleMenu();
    // Цех штаба ТС: к станку — смена (systems/Workshop).
    const bench = p.faction === 'citizen' || p.faction === 'cwu' ? ctx.workshop?.benchAt(p) : null;
    if (bench) {
      const W = ctx.workshop;
      const why = W.refusal(p) ?? (W.claim(p, false, bench) ? null : 'full');
      if (why) return this.say(why === 'closed' ? `Цех закрыт: работает с ${WORKSHOP.hours[0]} до ${WORKSHOP.hours[1]} ч, не при тревоге.` : why === 'broke' ? 'Штабу ТС нечем платить: касса и казна пусты. Зайдите позже.' : why === 'done' ? 'План на сегодня сделан — работы нет.' : why === 'enough' ? `Больше ${WORKSHOP.perDay} смен в сутки не положено — приходите завтра.` : 'Станок занят — встаньте к соседнему.');
      this.startBatch(p, ctx, bench);
      return this.say(`Смена: ${WORKSHOP.norm} партий. E в жёлтой зоне — точно, мимо — брак.`, 'world');
    }
    // Канцелярия Управы: лоялист садится за свободный стол — бумажная работа для Коменданта.
    const paperDesk = ctx.labor.desks.find((k) => Math.hypot(k.x - p.x, k.y - p.y) < LABOR.paperwork.reach);
    if (paperDesk) {
      if (p.faction !== 'citizen' || p.loyalty < LABOR.paperwork.minLoyalty) return this.say(`Бумажная работа — только для лоялистов (лояльность от ${LABOR.paperwork.minLoyalty}).`);
      if (!ctx.labor.claimDesk(p)) return this.say('Все столы заняты.');
      const T = LABOR.paperwork.workTime;
      this.task = { kind: 'paper', x: paperDesk.x, y: paperDesk.y, left: T, total: T };
      return this.say('Разбираете бумаги для Администрации…');
    }
    // Терминал кодов тревоги в кабинете Коменданта.
    if (d(poiWorld(ctx, 'code_terminal')) < WAR.terminal.reach) {
      if (!ctx.war.canSetCode(p)) return this.say('Терминал Администрации: доступ только Коменданту и офицерам ВС и старше.');
      return this.hooks.openCodePanel();
    }
    // Поручение: у дома получателя — сдать посылку; у доски объявлений — взять новое.
    if (ctx.errands) {
      const done = ctx.errands.deliver(p);
      if (done) return this.say(done, 'world');
      const board = ctx.errands.canTake(p) ? ctx.errands.boardAt(p) : null;
      if (board) {
        const msg = ctx.errands.take(p, board);
        const a = ctx.errands.active;
        if (a && msg.indexOf(a.name) >= 0) this.hooks.setMarker(a.to.at.x, a.to.at.y);
        return this.say(msg, 'world');
      }
    }
    // Курьер ТС (и подёнщик-гражданин, systems/Earnings) с коробкой — сдать товар в лавку, ларёк или столовую проспекта.
    if ((p.faction === 'cwu' || ctx.earnings?.canWork(p)) && p.carrying && ctx.shops) {
      const t = ctx.shops.dropAt(p, REACH + 8);
      if (t) {
        const m0 = p.money;
        ctx.shops.deliver(p, t);
        // Частная лавка платит фонду ТС оптом (systems/Commerce) — курьеру платит фонд ТС, как прежде.
        const com = ctx.commerce?.enabled && 'shop' in t && ctx.commerce.isPrivate(t.shop) ? ctx.commerce.last : null;
        const C = COMMERCE.lines;
        const opt = com ? `${com.paid + com.debt > 0 ? C.wholesale.replace('{n}', String(com.paid + com.debt)) + (com.debt > 0 ? C.debt.replace('{n}', String(com.debt)) : '') : ''}${com.returned > 0 ? C.returned.replace('{n}', String(com.returned)) : ''}` : '';
        return this.say(`Коробка из штаба ТС сдана${'shop' in t ? ` в «${t.shop.name}»: на полках ${goodsOf(t.shop)}/${t.shop.cap}` : ` в столовую: супа ${ctx.shops.soup}/${ctx.shops.soupCap}`}. +${p.money - m0} токенов.${opt}`);
      }
    }
    // Дом и краденое (core/homeUse): окно жилконторы, обыск скупщика, вернуть пропажу, заявить о краже, прибраться у себя.
    const deed = homeDeed(p, ctx, (r, ok) => this.facingTarget(p, ctx, r, ok));
    if (deed) return this.homeDeed(p, ctx, deed);
    const G = ctx.gangs?.player;
    if (d(ctx.insurgency.market) < REACH + 8) {
      const parcel = G?.canHandOver(p) ? G.handOver(p) : null;
      if (parcel) return this.say(parcel, 'world');
      if (ctx.fence?.present && !ctx.fence.open) return this.say('Хата барыги: хозяина нет — зайдите позже.');
      return this.hooks.openShop('black');
    }
    // Банда игрока (systems/GangPlayer): авторитет — пока не приняли; общак — взнос, вклад и ствол.
    if (G?.gang) {
      if (this.facingTarget(p, ctx, GANG_ENTRY.reach, (o) => G.talksTo(o))) return this.hooks.openGang(true);
      if (d(G.gang.hq) < REACH + 10) return this.hooks.openGang(false);
    }
    // Лавки (и магазин ТС), кафе и ларьки проспекта; раздача и стол общей столовой — суп и обед.
    const street = ctx.shops?.shopAt(p, REACH + 8);
    if (street) {
      if (!street.stock.length) return this.say(`${street.name}: сегодня только поглазеть — товара нет.`);
      const why = ctx.shops.refusal(street);
      if (why === 'closed') return this.say(ctx.shops.closedEarly(street) ? `${street.name}: ${ESCALATION.lines.shopEarly}` : `${street.name}: закрыто — продавца нет за прилавком.`);
      if (why === 'empty') return this.say(`${street.name}: полки пусты — ждут коробку из штаба ТС.`);
      return this.hooks.openShop('street', street);
    }
    if (d(eco.shopCounter) < REACH + 8) return this.hooks.openShop('cwu');
    const serve = ctx.shops?.serveSpot;
    if (serve && d(serve) < REACH && !p.soupBowl) {
      if (!ctx.shops.takeSoup(p)) return this.say(ctx.shops.kitchenOpen ? 'Общая столовая: суп кончился — ждут коробку из штаба ТС.' : 'Общая столовая: повара у котла нет.');
      return this.say('Повар налил миску супа. Садитесь за стол (E у свободного места).');
    }
    const seat = ctx.shops?.seats.find((s) => !s.taken && Math.hypot(s.x - p.x, s.y - p.y) < REACH * 0.6);
    if (seat) {
      if (!p.soupBowl && !ctx.shops.foodOf(p)) return this.say('Общая столовая: нечего есть — возьмите суп у раздачи или приходите с пайком.');
      ctx.shops.eat(p);
      return this.say(`Пообедали за столом общей столовой. Сытость: ${Math.round(p.hunger)}.`);
    }
    // Своя явка (подпольщик): E в комнате — спрятать добычу в тайник, нечего прятать — взять оттуда.
    const home = ctx.housing?.of(p);
    if (home?.stash && ctx.housing.inside(home, p)) {
      const n = ctx.insurgency.stashLoot(p);
      if (n) return this.say(`Добыча спрятана в тайник явки: ${n} шт.`);
      const got: string[] = [];
      for (const s of [...home.stash.slots]) {
        const k = p.inventory.add(s.id, s.qty);
        if (k > 0) {
          home.stash.remove(s.id, k);
          got.push(`${ITEMS[s.id].name}${k > 1 ? ` ×${k}` : ''}`);
        }
      }
      return this.say(got.length ? `Из тайника явки: ${got.join(', ')}.` : 'Тайник явки пуст — несите сюда краденое со склада и с конвоев.');
    }
    // Люк: спуститься / подняться.
    const hatch = ctx.underground.hatchNear(p.x, p.y);
    if (hatch && !ctx.underground.canUse(p)) return this.say('Люк заварен. Ходы под городом знают только партизаны.');
    if (hatch) {
      const down = ctx.map.levelAt(p.x, p.y) === 'city';
      this.climbing = { left: UNDERGROUND.climbTime, to: hatch.to, down };
      return this.say(down ? 'Спускаетесь в люк…' : 'Поднимаетесь по лестнице…');
    }
    // Передовой блиндаж у КПП: ящик с патронами и гранатами (повстанцу — из общего запаса блиндажа).
    const dugoutMsg = ctx.war.dugouts.playerUse(p);
    if (dugoutMsg) return this.say(dugoutMsg, 'world');
    // Тайник сопротивления: патроны к своим стволам.
    if (d(ctx.insurgency.cache) < REACH + 8) {
      if (p.faction !== 'rebel') return this.say('Ящики сопротивления. Вам тут ничего не положено.');
      const n = eco.refillAmmo(p, INSURGENCY.cacheMags);
      return this.say(n > 0 ? `Тайник: +${n} патронов.` : 'Тайник: патронов вам хватает.', 'world');
    }
    // Прорванный КПП: гражданин (или ТС) в коридоре может примкнуть к повстанцам.
    const front = ctx.war.frontAt(p.x, p.y);
    if (front && front.owner === 'rebels' && (p.faction === 'citizen' || p.faction === 'cwu') && ctx.war.pointAt(front, p.x, p.y) >= 0) {
      ctx.war.defect(p, front);
      return this.say('Вы примкнули к сопротивлению! Оружие выдали — держите КПП.', 'world');
    }
    const corpse = ctx.combat.corpseNear(p.x, p.y, REACH);
    // Любой повстанец в тюрьме Протектората: выбить дверь камеры, где сидят свои.
    if (p.faction === 'rebel' && p.law.phase === 'none') {
      const jail = ctx.law.cells.find((c) => c.prison && ctx.law.occupants(c).length > 0 && d({ x: c.frontX, y: c.frontY }) < REACH + 8);
      if (jail) {
        const T = PRISON.assault.breakTime;
        this.task = { kind: 'break', x: p.x, y: p.y, left: T, total: T, cell: jail };
        return this.say('Выбиваете дверь камеры тюрьмы…', 'world');
      }
      // Оружейная тюрьмы: заперта — выбить дверь; у стоек — взять ствол, магазины, гранату; изъятое — своё.
      const P = ctx.prison;
      if (P?.present) {
        const A = PRISON.armory;
        if (P.armoryLocked && P.armoryFront && d(P.armoryFront) < A.reach && !P.inArmory(p.x, p.y)) {
          this.task = { kind: 'armory', x: p.x, y: p.y, left: A.breakTime, total: A.breakTime };
          return this.say('Выбиваете дверь оружейной тюрьмы…', 'world');
        }
        if (P.armorySpot && P.inArmory(p.x, p.y) && d(P.armorySpot) < A.useReach + 24) {
          const got = P.takeArms(p);
          return this.say(got ? `Оружейная тюрьмы: ${got}.` : 'Оружейная пуста — стойки голые.', 'world');
        }
        if (P.evidenceSpot && d(P.evidenceSpot) < A.useReach + 24) {
          return this.say(P.takeEvidence(p) ? 'Комната изъятого: вы забрали своё.' : 'Комната изъятого: вашего здесь нет.', 'world');
        }
      }
    }
    // Подпольщик: своего паспорта нет — забрать чужой: с тела горожанина или ТС вместе с его одеждой (личина) или у
    // живой жертвы, которая не сопротивляется (руки вверх под стволом, без сознания, тяжело ранена).
    if (isUnderground(p)) {
      const T = PASSPORT.take.time;
      if (corpse && corpse.passport && !corpse.stripped && corpse.faction !== 'cp' && !ctx.war.scenes.sealed(corpse, p)) {
        this.task = { kind: 'identity', x: corpse.x, y: corpse.y, left: T * 2, total: T * 2, corpse };
        return this.say(`Снимаете с тела одежду и паспорт: ${corpse.name}…`, 'world');
      }
      const now = ctx.combat.now;
      const victim = this.facingTarget(p, ctx, PASSPORT.take.reach, (o) => o !== p && !!o.passport && o.alive && (o.task === 'hands' || o.melee.ko > now || o.downed));
      if (victim) {
        this.task = { kind: 'papers', x: victim.x, y: victim.y, left: T, total: T, victim };
        return this.say(`Забираете паспорт: ${victim.name}…`, 'world');
      }
    }
    // Спецагент: форма с убитого ВС (в OTA не переодеться), взлом камеры КПЗ.
    if (p.faction === 'rebel' && p.profession === 'spec_agent') {
      const A = PARTISANS.agent;
      if (corpse && corpse.faction === 'cp' && !corpse.stripped) {
        this.task = { kind: 'dress', x: corpse.x, y: corpse.y, left: A.dress, total: A.dress, corpse };
        return this.say(`Снимаете форму с тела: ${corpse.name}…`, 'world');
      }
      const cell = ctx.law.cells.find((c) => !c.prison && ctx.law.occupants(c).length > 0 && (d({ x: c.frontX, y: c.frontY }) < REACH + 8 || d(c) < REACH + 8));
      if (cell) {
        this.task = { kind: 'break', x: p.x, y: p.y, left: A.breakTime, total: A.breakTime, cell };
        return this.say('Выбиваете дверь камеры…', 'world');
      }
    }
    // Партизан: передать ствол бандиту — пусть ВС получит своё чужими руками.
    if (p.faction === 'rebel' && p.profession === 'partisan') {
      const b = this.facingTarget(p, ctx, PARTISANS.arm.reach + 8, (o) => ctx.insurgency.armable(o));
      if (b) {
        ctx.insurgency.armBandit(p, b);
        return this.say(`Вы передали ствол бандиту ${b.name}. Он пойдёт на ВС.`, 'world');
      }
    }
    // Наблюдатель OBS сначала сканирует тело (найти убийцу), потом можно обыскать.
    if (corpse && cpHas(p, 'investigate') && !corpse.scanned) {
      const T = CP_UNITS.obs.scanTime;
      this.task = { kind: 'scan', x: corpse.x, y: corpse.y, left: T, total: T, corpse };
      return this.say('Сканирование тела…', 'world');
    }
    if (corpse && ctx.war.scenes.sealed(corpse, p)) return this.say('Место преступления оцеплено — тело не обыскать.');
    if (corpse) return this.hooks.openLoot();
    // Вещь под ногами — взять (влезет — иначе E достаётся двери и прочему).
    const dropped = ctx.ground.nearest(p);
    if (dropped) return this.say(ctx.ground.pick(p, dropped));
    // Бандит: гоп-стоп лицом к лицу в подворотне, со стволом в руках (без ствола E — разговор).
    if (p.profession === 'bandit' && p.weapon) {
      const victim = this.facingTarget(p, ctx, CRIME.rob.reach, (o) => ctx.crime.robTarget(p, o));
      if (victim) {
        if (!ctx.crime.robOk(p, victim)) return this.say('Не здесь — только в подворотне, подальше от проспектов.');
        this.task = { kind: 'rob', x: victim.x, y: victim.y, left: CRIME.rob.time, total: CRIME.rob.time, victim };
        p.say(ctx.rng.pick(GANG_STREET.lines.demand), ctx.law.now, 2);
        ctx.gangs?.street.hold(p, victim);
        return this.say('Гоп-стоп… держите ствол, пока не отдаст.', 'world');
      }
    }
    // Вор (и отброс): карманная кража — встать за спиной; вор с отмычкой — взлом раздатчика.
    if (p.profession === 'thief' || p.profession === 'outcast') {
      const victim = this.facingTarget(p, ctx, CRIME.pickpocket.reach, (o) => ctx.crime.victimOk(p, o));
      if (victim) {
        if (!ctx.crime.behind(p, victim)) return this.say('Зайдите со спины — иначе заметит.');
        this.task = { kind: 'pick', x: victim.x, y: victim.y, left: CRIME.pickpocket.time, total: CRIME.pickpocket.time, victim };
        return this.say('Тянетесь к карману…', 'world');
      }
      if (p.profession === 'thief' && !eco.open && d(eco.window) < REACH + 8) {
        if (!p.inventory.has('lockpick')) return this.say('Нужна отмычка (чёрный рынок).');
        this.task = { kind: 'hack', x: eco.window.x, y: eco.window.y, left: CRIME.hack.time, total: CRIME.hack.time };
        return this.say(`Взламываете раздатчик… ${CRIME.hack.time} с. Если увидит ВС — арест.`, 'world');
      }
    }
    // Склад Протектората на окраине: выдача ВС, работа грузчиков и оружейника, диверсии подполья.
    if (ctx.arsenal?.present && ctx.map.zoneAtWorld(p.x, p.y)?.kind === 'arsenal' && this.arsenal(p, ctx)) return;
    // Пункт боепитания в проходной КПП и в Управе.
    if (this.kppPoint(p, ctx)) return;
    // Ящик, брошенный конвоем ВС (засада): повстанцу или бандиту — забрать себе.
    if ((p.faction === 'rebel' || p.profession === 'bandit') && ctx.arsenal?.present && ctx.arsenal.looseOutside.some((c) => d(c) < REACH + 6)) {
      const g = ctx.gangs?.of(p);
      if (g && ctx.gangs.lootToStash(g, p, REACH + 6)) return this.say(ctx.gangs.player.gang === g ? ctx.gangs.player.crate(p) : `Ящик с конвоя — в общак «${g.def.name}».`, 'world');
      if (ctx.insurgency.lootCrate(p, REACH + 6)) return this.say('Ящик с конвоя — ваш: патроны или гранаты в подсумок.', 'world');
    }
    // Академия ВС: гражданин у стойки вахты — подать заявление (нужна лояльность).
    const acad = ctx.academy;
    if (acad?.present && acad.counter && p.faction === 'citizen' && (d(acad.counter) < ACADEMY.recruit.reach + 12 || (acad.applyAt && d(acad.applyAt) < ACADEMY.recruit.reach))) {
      if (p.loyalty < ACADEMY.recruit.minLoyalty && !(acad.urgent() && p.loyalty >= ACADEMY.recruit.urgentLoyalty)) return this.say(`Дежурный: «Лояльность ${p.loyalty} — мало. Приходите, когда будет от ${ACADEMY.recruit.minLoyalty}».`, 'world');
      if (p.law.wanted || !p.law.hasCid) return this.say('Дежурный: «С такими документами — не к нам».', 'world');
      if (acad.cadets.length >= ACADEMY.recruit.capacity) return this.say('Дежурный: «Курс набран. Приходите позже».', 'world');
      acad.enroll(p);
      return;
    }
    // Штаб ТС: гражданин у стойки найма — устроиться (глава оформляет туда, где не хватает рук).
    const hq = ctx.cwuHq;
    if (hq?.present && ctx.workshop?.enabled && (p.faction === 'citizen' || p.faction === 'cwu') && (d(hq.counter) < REACH + 12 || d(hq.applicantSpot) < REACH + 12)) return this.hooks.openHq();
    if (hq?.present && p.faction === 'citizen' && (d(hq.counter) < REACH + 12 || d(hq.applicantSpot) < REACH + 12)) {
      const head = hq.head;
      if (!head) return this.say('Главы ТС нет на месте — приходите позже.');
      const prof = hq.vacancy();
      if (!prof) return this.say(`Глава ТС: «${ctx.rng.pick(CWU_HQ.lines.noVacancy)}»`, 'world');
      hq.hire(p, prof, head);
      return;
    }
    // Работы ТС: докер — контейнер на набережной → тележка → склад штаба ТС; курьер — коробки со склада.
    const labor = ctx.labor;
    const port = ctx.supply;
    // Подёнщина (systems/Earnings): гражданин — тележка с пирса на склад ТС, коробка со склада в лавку; сдельно.
    const dayHand = !!ctx.earnings?.canWork(p);
    // Наряд со стойки штаба (systems/Workshop): рабочий ТС делает и чужую работу.
    const by = (kind: 'dock' | 'supply' | 'clean') => !!ctx.workshop?.allows(p, kind);
    if (p.profession === 'packer' || dayHand || by('dock') || p.cart) {
      const k = !p.cart ? port.dockAt(p, SUPPLY.cart.reach) : null;
      if (k) {
        if (k.docker && k.docker !== p) return this.say('Этот штабель уже грузят — возьмите у соседнего пирса.');
        if (!port.loadCart(p, k)) return this.say('Складу ТС этот товар больше не нужен — склад полон.');
        return this.say(`Тележка гружёная: ${cargoText(p.load)}. Везите на склад штаба ТС.`, 'world');
      }
      if (p.cart && d(port.store) < REACH + 10) {
        port.unloadCart(p);
        return;
      }
    }
    if (p.profession === 'courier' || dayHand || by('supply')) {
      if (!p.carrying && !p.cart && d(port.store) < REACH) {
        const urgent = !dayHand && eco.rationStock < ctx.labor.boothMax * LABOR.booth.urgent;
        const t = !urgent ? ctx.shops?.supplyNeed() : null;
        if (t && port.take(p, ctx.shops.boxFor(t))) {
          ctx.shops.claimSupply(p, t);
          return this.say(`Коробка: ${cargoText(p.load)}. Несите ${'shop' in t ? `в «${t.shop.name}»` : 'в общую столовую'}.`, 'world');
        }
        if (dayHand) return this.say('Склад ТС: заказов из лавок сейчас нет — загляните позже или идите к пирсам.', 'world');
        if (port.take(p, labor.boothBox())) return this.say(`Коробка: ${cargoText(p.load)}. Несите к будке раздачи на площади.`, 'world');
        return this.say('На складе штаба ТС пусто — ждите баржу и докеров.', 'world');
      }
      if (p.carrying && (d(labor.boothDrop) < REACH + 10 || d(eco.window) < REACH + 10)) {
        if (!labor.boothCargo(p)) {
          const t = ctx.shops?.supplyOf(p);
          return this.say(`Будка берёт только рационы. В коробке ${cargoText(p.load)} — несите ${!t ? 'в лавку или столовую' : 'shop' in t ? `в «${t.shop.name}»` : 'в общую столовую'}.`);
        }
        if (!labor.deliverBox(p)) this.say('Склад будки полон — подождите раздачи.');
        return;
      }
    }
    // Мусор: уборщик и поднадзорный убирают, остальные роются.
    const pile = labor.nearestTrash(p.x, p.y, false, REACH);
    if (pile) {
      if (p.profession === 'janitor' || p.faction === 'vort' || by('clean')) {
        this.task = { kind: 'clean', x: pile.x, y: pile.y, left: LABOR.trash.cleanTime, total: LABOR.trash.cleanTime, pile };
        return this.say('Убираете мусор…', 'world');
      }
      if (pile.searched) return this.say('Здесь уже рылись.');
      this.task = { kind: 'search', x: pile.x, y: pile.y, left: LABOR.trash.searchTime, total: LABOR.trash.searchTime, pile };
      return this.say('Роетесь в мусоре…', 'world');
    }
    // Повстанец: саботаж узла Протектората.
    const node = eco.nodes.find((r) => !r.broken && d(r) < REACH);
    if (node && p.faction === 'rebel') {
      this.sabotaging = { spot: node, progress: 0 };
      return this.say(`Саботаж узла… не отходите ${INSURGENCY.sabotageTime} с. ВС рядом быть не должно.`, 'world');
    }
    // ТС: встать на выдачу / выдать следующему (это работа повара).
    if (p.faction === 'cwu' && p.profession !== 'cook' && eco.open && d(eco.dispenserSpot) < REACH) {
      return this.say('Рационы выдают повара ТС. Ваша работа — в описании профессии (меню роли).');
    }
    if (p.faction === 'cwu' && eco.open && d(eco.dispenserSpot) < REACH) {
      if (eco.dispenser !== p) {
        if (!eco.claimDispenser(p)) return this.say('На выдаче уже стоит работник.');
        return this.say('Вы на выдаче рационов. E — выдать следующему в очереди.', 'world');
      }
      const served = eco.serveNext(p);
      return this.say(served ? `Выдано: ${served.name}. +2 токена · на складе ${eco.rationStock}` : eco.rationStock <= 0 ? 'Склад будки пуст — ждите курьера со склада ТС.' : 'Очередь пуста или первый ещё не подошёл.', 'world');
    }
    if (p.faction === 'cwu' && p.profession === 'janitor') {
      const spot = eco.repairs.find((r) => r.broken && d(r) < REACH);
      if (spot) {
        if (!p.inventory.has('toolkit')) return this.say('Нужен набор инструментов (есть в магазине ТС).');
        this.repairing = spot;
        return this.say('Ремонт… не отходите 5 секунд.', 'world');
      }
    }
    // Мебель, на которую смотрит (systems/Furnishings.ts): сесть, лечь, готовить, открыть шкаф.
    if (ctx.furnishings?.first(p, (r, ok) => this.facingTarget(p, ctx, r, ok)) && this.furniture(p, ctx)) return;
    // Дверь на замке: своя — запереть или оставить открытой; чужая — постучать, вскрыть отмычкой, выбить.
    if (this.door(p, ctx)) return;
    // У самого окна раздачи — сперва в очередь (повар стоит прямо перед вами); кто уже в ней или с пайком — говорит.
    // Дальше от окна разговор раньше очереди: на площади всегда кто-то стоит.
    if (!queueFirst(p, ctx) && this.talkToFront(p, ctx)) return;
    // Очередь за рационом (паёк по карточке — и заранее, пока окно вот-вот откроется; systems/Rations).
    const cards = ctx.rations?.enabled ? ctx.rations : null;
    if ((eco.open || (cards !== null && cards.soon)) && d(eco.window) < 200 && p.faction !== 'cp') {
      if (eco.hasBeenServed(p)) return this.say(cards && cards.left(p) <= 0 ? cards.cardDoneLine() : 'Вы уже получили рацион в эту раздачу.');
      const n = eco.joinQueue(p);
      return this.say(n >= 0 ? `Вы в очереди за рационом: ${n + 1}-й. Подойдите к отметке у окна.` : 'Очередь заполнена — подождите.', 'world');
    }
    // ВС: у стойки дежурного Управы — только медицина; патроны и гранаты — на складе Протектората.
    // Участок: груша у стены тира, рубеж стрельбища (systems/Precinct.ts).
    const U = ctx.precinct?.present ? ctx.precinct : null;
    const bag = U && !p.weapon ? U.bagNear(p) : null;
    if (bag) {
      ctx.combat.melee.start(p, bag.at.x, bag.at.y);
      return;
    }
    if (U && p.weapon && U.laneNear(p)) return this.say(PRECINCT.lines.laneUse);
    const desk = dutyDesk(p, ctx);
    // Явка с повинной: разыскиваемый у стойки дежурного (LAW.wanted.surrender).
    if (p.faction !== 'cp' && p.law.wanted && p.law.phase === 'none' && d(desk) < REACH * 1.5) return this.surrender(p, ctx);
    if (p.faction === 'cp' && d(desk) < REACH * 1.5) {
      for (const [id, qty] of KITS[cpKit(p.rank)] ?? []) {
        if (ITEMS[id].kind === 'medical' && p.inventory.count(id) < qty) p.inventory.add(id, qty - p.inventory.count(id));
      }
      return this.say(ctx.arsenal?.present ? 'Аптечка пополнена. Патроны и гранаты — на складе Протектората, у окна выдачи.' : 'Аптечка пополнена.', 'world');
    }
    // Окно дежурной части: справка, числится ли что за вами.
    if (ctx.precinct?.windowNear(p)) return this.say(PRECINCT.lines.clear);
    const heavy = ctx.ground.nearest(p, true);
    if (heavy) return this.say(GROUND.text.full.replace('{n}', ITEMS[heavy.id].name));
    if (this.furniture(p, ctx)) return;
    this.say(USE_TEXT.nothing);
  }

  private homeDeed(p: Character, ctx: AiContext, q: HomeDeed): void {
    if (q.kind === 'desk') return q.ok ? this.hooks.openHome() : this.say(deskRefusal(p, ctx));
    if (q.kind === 'back') return this.say(ctx.hotGoods.handBack(p, q.who!), 'world');
    if (q.kind === 'report') return this.say(ctx.hotGoods.complain(p), 'law');
    if (q.kind === 'seize') {
      const got = ctx.hotGoods.seize(p);
      p.say(ctx.rng.pick(HOT_GOODS.lines.search), ctx.law.now, 2.4);
      return this.say(got.length ? HOT_GOODS.lines.seized.replace('{what}', ctx.hotGoods.names(got)) : HOT_GOODS.lines.seizeNone, 'law');
    }
    const T = HOME_CARE.mess.player;
    this.task = { kind: 'tidy', x: q.at.x, y: q.at.y, left: T, total: T, litter: q.litter };
    q.litter!.user = p;
    p.barPose = 'wipe';
    this.say(HOME_CARE.text.tidying, 'world');
  }

  /** E у мебели: сесть, встать, лечь, открыть ящик или начать дело (готовить, мыться). false — её рядом нет. */
  private furniture(p: Character, ctx: AiContext): boolean {
    const r = ctx.furnishings?.use(p);
    if (!r) return false;
    if (r.text) this.say(r.text, 'world');
    if (r.open) this.hooks.openLoot();
    if (r.task) {
      const { item, act, time } = r.task;
      this.task = { kind: 'furn', x: item.cx, y: item.cy, left: time, total: time, furn: r.task };
      if (act === 'cook' || act === 'wash' || act === 'mend' || act === 'laundry') p.barPose = 'wipe';
      else if (act === 'play') p.barPose = 'play';
      else if (act === 'rummage') p.barPose = 'wipe';
    }
    return true;
  }

  /**
   * E у двери с замком (systems/Locks.ts). Своя (ключ от дома или комнаты) — запереть или оставить открытой. Чужая и
   * запертая: с отмычкой — вскрыть (это взлом: увидят — арест), без неё — постучать: кто дома и не спит, откроет другу
   * и родне; второй E — выбить дверь (шумно). true — обработано.
   */
  private door(p: Character, ctx: AiContext): boolean {
    const L = ctx.locks;
    if (!L?.enabled) return false;
    const g = L.doorNear(p.x, p.y);
    if (!g) return false;
    const lock = L.list[g.lock];
    const own = p.home >= 0 && lock.homes.includes(p.home);
    if (own) {
      L.setOpen(lock.id, !lock.open);
      this.say(lock.open ? LOCKS.lines.unlockedOwn : LOCKS.lines.lockedOwn);
      return true;
    }
    if (!L.engaged(lock.id) || L.canPass(p, g)) return false;
    const now = ctx.law.now;
    // Замок — по достатку хозяев, а ночью, когда они дома, дверь на засове (systems/Households).
    const grade = ctx.households?.grade(lock.id) ?? { pick: 1, kick: 1 };
    const bolted = !!ctx.households?.bolted(lock.id);
    if (p.inventory.has('lockpick') && !bolted) {
      const T = Math.round((p.profession === 'thief' ? LOCKS.pick.thief : LOCKS.pick.time) * grade.pick);
      this.task = { kind: 'lockpick', x: p.x, y: p.y, left: T, total: T, door: g };
      this.say(LOCKS.lines.picking(T), 'world');
      return true;
    }
    if (this.knockDoor === g && now - this.knockAt < LOCKS.knock.window) {
      this.knockDoor = null;
      const T = LOCKS.kick.time * grade.kick;
      this.task = { kind: 'kick', x: p.x, y: p.y, left: T, total: T, door: g };
      this.say(LOCKS.lines.kicking, 'world');
      return true;
    }
    this.knockDoor = g;
    this.knockAt = now;
    L.stats.knocks++;
    if (bolted && p.inventory.has('lockpick')) {
      this.say(HOUSEHOLDS.lines.bolted);
      return true;
    }
    if (lock.kind === 'shop') {
      this.say(`${LOCKS.lines.shopClosed(lock.shop?.name ?? 'Лавка')} ${LOCKS.lines.knockAgain}`);
      return true;
    }
    const home = L.occupants(lock.id).filter((o) => !o.downed && o.law.phase === 'none');
    if (!home.length) {
      this.say(LOCKS.lines.knockNobody);
      return true;
    }
    const awake = home.filter((o) => !o.asleep);
    if (!awake.length) {
      this.say(LOCKS.lines.knockAsleep);
      return true;
    }
    const host = awake.find((o) => ctx.relations?.loved(o, p));
    if (host) {
      for (const id of L.keysOfHome(host.home)) L.grant(p, id, LOCKS.knock.pass);
      const line = ctx.rng.pick(LOCKS.lines.knockOpen);
      host.say(line, now, 2.5);
      this.say(`${host.name}: ${line}`, 'world');
      return true;
    }
    const line = ctx.rng.pick(LOCKS.lines.knockRefuse);
    awake[0].say(line, now, 2.5);
    L.stats.refused++;
    this.say(`${line} ${LOCKS.lines.knockAgain}`, 'world');
    return true;
  }

  /** Взлом двери: «засветился» (ВС задержит, если увидит), кто дома и не спит — зовёт ВС. */
  private burglary(p: Character, ctx: AiContext, g: DoorGroup, loud: boolean): void {
    const L = ctx.locks!;
    const now = ctx.law.now;
    p.law.crimeUntil = now + LOCKS.seenFor;
    const lock = L.list[g.lock];
    const awake = L.occupants(lock.id).filter((o) => !o.asleep && !o.downed && o.law.phase === 'none');
    const passer = ctx.households?.broken(p, lock.id) ?? null;
    let witness: Character | null = awake[0] ?? passer;
    if (!witness && loud) {
      // Выбить дверь слышно на квартал: ближайший прохожий кричит.
      let best: number = LOCKS.kick.noise;
      for (const o of ctx.entities.near(g.x, g.y, LOCKS.kick.noise, [])) {
        if (o === p || !o.alive || o.isPlayer || o.downed || o.asleep || o.faction === 'rebel') continue;
        const d = Math.hypot(o.x - g.x, o.y - g.y);
        if (d < best) [best, witness] = [d, o];
      }
    }
    if (witness) ctx.crime.cry(witness, p);
  }

  /**
   * Явка с повинной у стойки дежурного Управы (LAW.wanted.surrender): мелкое (1-я степень) — штраф и розыск снят;
   * тяжкое — ближайший свободный патрульный задерживает, срок × jailMul (LawSystem.jailTerm).
   */
  private surrender(p: Character, ctx: AiContext): void {
    const S = LAW.wanted.surrender;
    const def = chargeDef(p);
    if (def.level === 1) {
      const paid = ctx.ledger.pay(p, ctx.ledger.treasury, Math.min(Math.floor(p.money), S.fine), 'fine');
      ctx.law.pardon(p);
      return this.say(`Дежурный: «${def.name}… Явка с повинной — учтём. Штраф ${paid} токенов, и свободны». Розыск снят.`, 'law');
    }
    let cp: Character | null = null;
    let best: number = S.reach;
    for (const o of ctx.entities.list) {
      const b = o.brain;
      if (!o.alive || !o.fit || o.isPlayer || !(b instanceof CpBrain) || !b.checksPeople || b.target) continue;
      const dd = Math.hypot(o.x - p.x, o.y - p.y);
      if (dd < best) [best, cp] = [dd, o];
    }
    if (!cp) return this.say('Дежурный: «Ждите, свободных патрульных нет». Подойдите позже.', 'world');
    ctx.law.surrender(p);
    (cp.brain as CpBrain).engage(p, 'wanted');
    this.say(`Дежурный: «${def.name}. Явка с повинной — срок вдвое меньше». Стойте на месте: за вами идёт ${cp.name}.`, 'law');
  }

  /**
   * E перед живым человеком: поговорить (знакомство, новости), ещё раз — угостить голодного, если просит
   * (Relations.interact). true — обработано.
   */
  private talkToFront(p: Character, ctx: AiContext): boolean {
    if (!ctx.relations?.enabled) return false;
    const o = this.facingTarget(p, ctx, RELATIONS.player.reach, (x) => x.alive && !x.downed && !x.isPlayer && !(p.disguised && x.faction === 'cp'));
    if (!o) return false;
    const msg = ctx.relations.interact(p, o);
    if (msg) this.say(msg, 'world');
    return true;
  }

  /**
   * E на складе Протектората. ВС — окно выдачи (кладовщик — справка у стола); грузчик — взять ящик (крыльцо,
   * стеллаж) и поставить (в ячейку, на расходный стеллаж), маяк; оружейник — ствол из ящика на ремонт,
   * верстак, стойка, проверка ящика патронов; повстанец — маяк, заряд, брак, кража; спецагент в форме —
   * «по наряду». true — обработано.
   */
  private arsenal(p: Character, ctx: AiContext): boolean {
    const A = ctx.arsenal;
    const d = (q: { x: number; y: number } | null) => (q ? Math.hypot(q.x - p.x, q.y - p.y) : Infinity);
    const R = ARSENAL.issue.reach + 8;
    // Спецагент в форме Протектората у окна — гранаты «по наряду».
    if (p.faction === 'rebel' && p.profession === 'spec_agent' && coverAuthority(p) && d(A.window) < R) {
      this.task = { kind: 'requisition', x: p.x, y: p.y, left: ARSENAL.issue.every, total: ARSENAL.issue.every };
      this.say('Кладовщику: «Наряд на гранаты, подпись Надзора»…', 'world');
      return true;
    }
    if (p.faction === 'cp') {
      if (isQuartermaster(p) && d(A.desk) < ARSENAL.issue.deskReach + 12) {
        const st = A.stock;
        this.say(`Стол кладовщика: выдача идёт, пока вы на месте. Запасы — патроны ${st.ammo} ящ., гранаты ${st.grenades} ящ., стволы ${st.weapons} (+${st.parts} в консервации).`, 'world');
        return true;
      }
      if (d(A.window) < R) {
        const why = A.issue(p);
        this.say(why ? `Окно выдачи: ${why}` : 'Окно выдачи: получено, распишитесь в описи.', 'world');
        return true;
      }
    }
    if (p.profession === 'loader' && p.faction === 'cwu') {
      if (A.cargo(p)) {
        this.say(A.playerPut(p, REACH), 'world');
        return true;
      }
      if (A.beaconBroken && d(A.beacon) < R) {
        const T = ARSENAL.beacon.repair - A.beaconProgress;
        this.task = { kind: 'beacon', x: p.x, y: p.y, left: T, total: ARSENAL.beacon.repair };
        this.say('Чините маяк крыльца…', 'world');
        return true;
      }
      const took = A.playerTake(p, REACH);
      if (took) {
        this.say(took, 'world');
        return true;
      }
    }
    if (p.profession === 'armorer' && p.faction === 'cwu') {
      const gun = A.cargo(p);
      if (gun?.kind === 'gun' && gun.broken) {
        if (d(A.benchSpot) < R) {
          const T = ARSENAL.armorer.repair;
          this.task = { kind: 'bench', x: p.x, y: p.y, left: T, total: T };
          this.say('За верстаком: снять смазку, проверить затвор, собрать…', 'world');
        } else this.say('Ствол в консервации — к верстаку.');
        return true;
      }
      if (gun?.kind === 'gun') {
        this.say(A.playerRackGun(p, REACH) ? `Ствол на стойке. +${ARSENAL.armorer.pay} токенов за работу.` : 'Нужна свободная стойка в зале.', 'world');
        return true;
      }
      if (A.playerTakeGun(p, REACH)) {
        this.say('Взяли ствол из ящика — к верстаку.', 'world');
        return true;
      }
      const slot = A.slotNear(p.x, p.y, REACH, (q) => q.area === 'hall' && !!q.crate && !q.crate.checked);
      if (slot) {
        const T = ARSENAL.armorer.check;
        this.task = { kind: 'check', x: p.x, y: p.y, left: T, total: T, slot };
        this.say('Проверяете ящик патронов…', 'world');
        return true;
      }
    }
    if (p.faction === 'rebel') {
      let act: DepotAct | null = null;
      const crate = A.slotNear(p.x, p.y, REACH, (q) => !!q.crate && q.area !== 'rack' && q.crate.kind !== 'gun') ?? null;
      const loose = A.crates.find((c) => Math.hypot(c.x - p.x, c.y - p.y) < REACH);
      if (!A.beaconBroken && d(A.beacon) < R) act = 'beacon';
      else if (d(A.bombSpot) < R && p.inventory.has('grenade') && !A.bomb) act = 'bomb';
      else if ((crate?.crate?.kind === 'ammo' && !crate.crate.tainted) || (loose?.kind === 'ammo' && !loose.tainted)) act = 'taint';
      else if (crate || loose) act = 'steal';
      if (act) {
        const T = A.sabotageTime(act);
        this.task = { kind: 'depot', x: p.x, y: p.y, left: T, total: T, act };
        this.say({ steal: 'Уносите ящик…', taint: 'Подмешиваете брак в патроны…', bomb: `Закладываете заряд у двери зала (взрыв через ${ARSENAL.bomb.fuse} с)…`, beacon: 'Портите маяк крыльца…' }[act], 'world');
        return true;
      }
    }
    return false;
  }

  /** E у пункта боепитания КПП: часовой пополняется, грузчик сдаёт ящик. true — обработано. */
  private kppPoint(p: Character, ctx: AiContext): boolean {
    const A = ctx.arsenal;
    const point = A?.present ? A.points.find((q) => Math.hypot(q.x - p.x, q.y - p.y) < ARSENAL.kpp.reach + 12) : null;
    if (!point) return false;
    if (p.profession === 'loader' && A.cargo(p)) {
      this.say(A.playerPut(p, REACH), 'world');
      return true;
    }
    if (p.faction === 'cp' || p.faction === 'ota') {
      const why = A.drawAtPoint(p, point.front);
      this.say(why ? `Пункт боепитания: ${why}` : `Пункт боепитания: магазины и гранаты получены (осталось ${point.kits} компл.).`, 'world');
      return true;
    }
    this.say(`Пункт боепитания КПП: ${point.kits} компл. патронов, ${point.grenades} гранат.`);
    return true;
  }

  /** Действие с таймером: отошли — прервано; время вышло — результат. */
  private updateTask(p: Character, ctx: AiContext, dt: number): void {
    const t = this.task!;
    // Дело у мебели прерывает шаг (а не расстояние: стол и кровать велики).
    if (t.furn) {
      const gone = Math.hypot(p.wantX, p.wantY) > 1 || (t.furn.act === 'eat' && !p.perch);
      if (!gone && (t.left -= dt) > 0) return;
      this.task = null;
      if (p.barPose === 'wipe' || p.barPose === 'play') p.barPose = '';
      if (t.furn.act === 'play') ctx.furnishings.toggle(t.furn.item, false);
      this.say(gone ? 'Прервано.' : ctx.furnishings.finish(p, t.furn.item, t.furn.act), 'world');
      if (!gone && t.furn.act === 'rummage') this.hooks.openLoot();
      return;
    }
    if (t.kind === 'shift') return this.workShift(p, ctx, dt);
    const at = t.victim ?? t;
    if (Math.hypot(at.x - p.x, at.y - p.y) > (t.kind === 'pick' || t.kind === 'rob' || t.kind === 'papers' ? 50 : 34)) {
      this.task = null;
      if (t.kind === 'clean' && t.pile?.worker === p) t.pile.worker = null;
      if (t.kind === 'paper') ctx.labor.releaseDesk(p);
      if (t.litter) [t.litter.user, p.barPose] = [null, ''];
      return this.say('Прервано — отошли слишком далеко.');
    }
    if (t.kind === 'clean') {
      if (ctx.labor.cleanStep(p, t.pile!, dt)) this.task = null;
      else t.left = LABOR.trash.cleanTime - t.pile!.progress;
      return;
    }
    if ((t.left -= dt) > 0) return;
    this.task = null;
    if (t.kind === 'search') {
      const got = ctx.labor.search(p, t.pile!);
      return this.say(got ? `Нашли в мусоре: ${ITEMS[got].name}.` : 'Ничего полезного.', 'world');
    }
    this.finishTask(p, ctx, t);
  }

  // ——— Смена в цехе штаба ТС (systems/Workshop, docs/workshop.md) ———

  /** Новая партия: полоска с нуля, зона точности — в новом месте. */
  private startBatch(p: Character, ctx: AiContext, at: Bench | { x: number; y: number }): void {
    const G = WORKSHOP.player;
    const from = ctx.workshop.rng.range(G.from, G.to);
    this.task = { kind: 'shift', x: at === this.task ? this.task.x : p.x, y: at === this.task ? this.task.y : p.y, left: G.batch, total: G.batch, zone: [from, from + G.width] };
  }

  private workShift(p: Character, ctx: AiContext, dt: number): void {
    const t = this.task!;
    const W = ctx.workshop;
    const away = Math.hypot(t.x - p.x, t.y - p.y) > 24;
    if (away || !W.open || !W.benchOf(p) || p.law.phase !== 'none') {
      const done = W.doneOf(p);
      this.endShift(p, ctx);
      return this.say(away ? `Вы отошли от станка. Сделано ${done} из ${WORKSHOP.norm} — до вечера можно доделать.` : 'Смена прервана: цех закрыт.');
    }
    if ((t.left -= dt) <= 0) this.finishBatch(p, ctx, false);
  }

  /** E у станка: в зоне — партия готова сразу и дороже, мимо — брак, партия заново. */
  private strike(p: Character, ctx: AiContext): void {
    const t = this.task!;
    const k = 1 - t.left / t.total;
    const [a, b] = t.zone!;
    if (k >= a && k <= b) return this.finishBatch(p, ctx, true);
    ctx.workshop.spoil();
    this.startBatch(p, ctx, t);
    this.say(k < a ? 'Рано — брак. Партия заново.' : 'Поздно — брак. Партия заново.');
  }

  private finishBatch(p: Character, ctx: AiContext, exact: boolean): void {
    const W = ctx.workshop;
    const r = W.batch(p, exact);
    if (!r || !r.what) {
      this.endShift(p, ctx);
      return this.say('План на сегодня сделан — работы нет.', 'world');
    }
    this.say(`${exact ? 'Точно! ' : ''}${r.norm ? 'Норма сдана' : 'Партия готова'}: ${r.what}. +${r.paid} ток.`, 'world');
    if (r.over || !W.open) return this.endShift(p, ctx);
    this.startBatch(p, ctx, this.task!);
  }

  private endShift(p: Character, ctx: AiContext): void {
    this.task = null;
    p.task = '';
    ctx.workshop.streak = 0;
    ctx.workshop.release(p);
  }

  /** Завершение особых действий (кража, взлом, сканирование) — задают профессии. */
  private finishTask(p: Character, ctx: AiContext, t: NonNullable<PlayerController['task']>): void {
    if (t.kind === 'entry') {
      const text = ctx.entry.player.finish(p, t.entry!);
      if (text) this.say(text, 'world');
      return;
    }
    if (t.kind === 'rob' && t.victim) {
      // Отдаст, умоляет, бежит или дерётся (systems/GangStreet).
      const r = ctx.gangs?.street.settle(p, t.victim);
      if (r) {
        if (r.panel) this.hooks.openGang(false);
        if (r.text) this.say(r.text, 'world');
        return;
      }
      if (ctx.crime.rob(p, t.victim) <= 0) this.say('У него ни гроша.');
      return;
    }
    if (t.kind === 'tidy') {
      p.barPose = '';
      ctx.homeCare.sweep(p.home, t.litter!);
      return this.say(HOME_CARE.text.tidied, 'world');
    }
    if (t.kind === 'pick' && t.victim) {
      if (!ctx.crime.behind(p, t.victim)) return this.say('Жертва обернулась — кража сорвалась.');
      if (ctx.crime.pickpocket(p, t.victim) <= 0) this.say('Карманы пусты.');
      return;
    }
    if (t.kind === 'scan' && t.corpse) {
      return this.say(ctx.crime.investigate(t.corpse, p), 'law');
    }
    if (t.kind === 'paper') {
      ctx.labor.payPaperwork(p);
      ctx.labor.releaseDesk(p);
      return this.say(`Отчёт сдан: +${LABOR.paperwork.pay} токенов.`, 'world');
    }
    if (t.kind === 'papers' && t.victim) {
      const text = t.victim.passport ? ctx.insurgency.takePassport(p, t.victim, t.victim) : null;
      return this.say(text ?? 'Паспорта у него уже нет.', 'world');
    }
    if (t.kind === 'identity' && t.corpse) {
      return this.say(ctx.insurgency.takeIdentity(p, t.corpse) ?? 'С тела уже всё сняли.', 'world');
    }
    if (t.kind === 'dress' && t.corpse) {
      if (t.corpse.stripped) return this.say('С тела уже сняли форму.');
      ctx.insurgency.dressAs(p, t.corpse);
      return this.say(`Вы в форме: ${t.corpse.name}. Для ВС — свой, розыск снят; выдаст только убийство.`, 'world');
    }
    if (t.kind === 'break' && t.cell) {
      const n = ctx.insurgency.jailbreak(p, t.cell);
      return this.say(n > 0 ? `Камера вскрыта: сбежали ${n}. Уходите!` : 'В камере уже никого.', 'world');
    }
    if (t.kind === 'armory') {
      if (!ctx.prison.armoryLocked) return this.say('Дверь оружейной уже открыта.');
      ctx.prison.breakArmory(p);
      return this.say('Дверь оружейной выбита — стволы на стойках (E).', 'world');
    }
    if (t.kind === 'depot' && t.act) {
      const ok = ctx.arsenal.doSabotage(p, t.act);
      return this.say(ok ? { steal: 'Ящик ваш — уходите, пока не хватились.', taint: 'Брак в ящике — у ВС будут осечки.', bomb: 'Заряд заложен — уходите!', beacon: 'Маяк не работает — борт не сядет.' }[t.act] : 'Не вышло — уже нечего.', 'world');
    }
    if (t.kind === 'beacon') {
      ctx.arsenal.repairBeacon(p, ARSENAL.beacon.repair);
      return this.say('Маяк крыльца работает.', 'world');
    }
    if (t.kind === 'bench') {
      ctx.arsenal.playerFinishRepair(p);
      return this.say('Ствол расконсервирован и собран — повесьте на свободную стойку в зале.', 'world');
    }
    if (t.kind === 'check' && t.slot) {
      const bad = ctx.arsenal.playerCheck(p, t.slot);
      return this.say(bad ? 'Брак! Ящик списан — кто-то копался в патронах.' : `Партия в порядке. +${ARSENAL.armorer.checkPay} токенов.`, 'world');
    }
    if (t.kind === 'requisition') {
      const n = ctx.arsenal.requisition(p);
      return this.say(n > 0 ? `Кладовщик выдал гранат: ${n}. Записал — не кража.` : 'Кладовщик: «Гранат нет» (или выдача закрыта).', 'world');
    }
    if ((t.kind === 'lockpick' || t.kind === 'kick') && t.door && ctx.locks) {
      const L = ctx.locks;
      const g = t.door;
      if (g.lock < 0 || !L.engaged(g.lock)) return this.say('Дверь уже открыта.');
      if (t.kind === 'lockpick') {
        L.stats.picked++;
        this.burglary(p, ctx, g, false);
        if (ctx.rng.chance(LOCKS.pick.breakChance)) {
          p.inventory.remove('lockpick', 1);
          return this.say(LOCKS.lines.pickBroke);
        }
        L.grant(p, g.lock, LOCKS.pick.pass);
        return this.say(LOCKS.lines.picked, 'world');
      }
      L.breakDoor(g);
      this.burglary(p, ctx, g, true);
      return this.say(LOCKS.lines.kicked, 'world');
    }
    if (t.kind === 'hack') {
      const n = ctx.crime.hackDispenser(p);
      return this.say(n > 0 ? `Раздатчик вскрыт: +${n} рационов. Уходите!` : 'Склад будки пуст — взлом впустую.', 'world');
    }
  }

  /** Тот, кто перед игроком (ближе и в секторе взгляда), с фильтром. */
  private facingTarget(p: Character, ctx: AiContext, range: number, ok: (o: Character) => boolean): Character | null {
    let best: Character | null = null;
    let bestScore = Infinity;
    for (const o of ctx.entities.near(p.x, p.y, range + 12, near)) {
      if (o === p || !o.alive || !ok(o)) continue;
      const d = Math.hypot(o.x - p.x, o.y - p.y);
      let a = Math.atan2(o.y - p.y, o.x - p.x) - p.facing;
      while (a > Math.PI) a -= Math.PI * 2;
      while (a < -Math.PI) a += Math.PI * 2;
      const score = d + Math.abs(a) * 30;
      if (d <= range + 12 && Math.abs(a) < 1.3 && score < bestScore) {
        bestScore = score;
        best = o;
      }
    }
    return best;
  }

  /** G: умение профессии или отряда ВС. */
  private special(p: Character, ctx: AiContext): void {
    // Медик ТС: лечит за плату (гражданин платит, ВС — бесплатно).
    if (p.profession === 'cwu_medic') {
      if (this.healCooldown > 0) return;
      const t = this.facingTarget(p, ctx, LABOR.medic.range, (o) => (o.health < o.maxHealth || o.bleed > 0) && o.faction !== 'rebel');
      if (!t) return this.say('Перед вами некого лечить.');
      const err = ctx.labor.treat(p, t);
      if (err) return this.say(err);
      this.healCooldown = LABOR.medic.cooldown;
      return this.say(FACTIONS[t.faction].authority ? `Вы подлечили сотрудника: ${t.name}.` : `Вы подлечили: ${t.name}. +${LABOR.medic.fee} токенов`, 'world');
    }
    // Медик сопротивления: лечит своих бесплатно.
    if (p.profession === 'rebel_medic') {
      if (this.healCooldown > 0) return;
      const t = this.facingTarget(p, ctx, COMBAT.healRange, (o) => o.faction === 'rebel' && (o.health < o.maxHealth || o.bleed > 0));
      const target = t ?? (p.health < p.maxHealth ? p : null);
      if (!target) return this.say('Некого лечить рядом.');
      if (!p.inventory.remove('bandage', 1) && !p.inventory.remove('medkit', 1)) return this.say('Нет бинтов и аптечек — пополните у тайника или на рынке.');
      ctx.combat.heal(target, COMBAT.healAmount);
      ctx.relations?.event('help', p, target);
      this.healCooldown = COMBAT.healCooldown;
      return this.say(target === p ? 'Вы перевязались.' : `Вы подлечили: ${target.name}.`, 'world');
    }
    // Глава восстания: клич — бойцы рядом идут за вами на штурм.
    if (p.profession === 'rebel_leader' && p.faction === 'rebel') {
      const err = ctx.war.command.shout(p);
      return this.say(err ?? 'Клич! Бойцы рядом идут за вами.', err ? 'system' : 'world');
    }
    // Спецагент: бунт — горожане вокруг выходят на улицу (откат).
    if (p.profession === 'spec_agent' && p.faction === 'rebel') {
      if (this.riotCooldown > 0) return this.say(`Бунт готовится… ещё ${Math.ceil(this.riotCooldown)} с.`);
      if (ctx.map.levelAt(p.x, p.y) !== 'city') return this.say('Бунт — в городе, среди горожан.');
      const n = ctx.insurgency.startRiot(p, p.x, p.y);
      if (n <= 0) return this.say('Рядом некого поднять — нужны горожане (не лоялисты).');
      this.riotCooldown = PARTISANS.riot.cooldown;
      return this.say(`Бунт! Поднялись ${n} горожан. ВС будет занято ими.`, 'world');
    }
    // Партизан: маскировка под гражданина или ТС (без оружия в руках).
    if (p.profession === 'partisan') {
      if (p.disguised) {
        p.disguised = false;
        p.cover = null;
        return this.say('Маскировка снята.', 'world');
      }
      if (p.weapon) return this.say('Уберите оружие (H), чтобы надеть маскировку.');
      if (ctx.combat.now - Math.max(p.lastHurt, p.lastFired) < PARTISANS.coverAfterFight) return this.say('Вас только что видели в бою — маскировка не поможет.');
      ctx.insurgency.giveCover(p);
      const who = p.passport ? `${p.passport.name} (${p.passport.job})` : p.cover?.faction === 'cwu' ? 'рабочий ТС' : 'обычный гражданин';
      return this.say(`Вы в маскировке: для ВС вы ${who}, розыск снят. Выдаст убийство${p.passport ? ' и фото в чужом паспорте' : ''}. ${p.passport ? '' : PASSPORT.lines.none}`, 'world');
    }
    if (p.faction !== 'cp') return this.say('Умение (G) есть у ВС и у некоторых профессий (медики, партизан).');
    // SU.02 в городе (не у раненых) — сканер; иначе — лечение.
    if (cpHas(p, 'drone') && ctx.map.zoneAtWorld(p.x, p.y)?.kind !== 'checkpoint' && !ctx.scanners.of(p)) {
      const err = ctx.scanners.deploy(p);
      if (!err) return this.say(`Сканер запущен: облетает кварталы вокруг вас ${CP_UNITS.scanner.life} с и засекает повстанцев, вооружённых и разыскиваемых.`, 'world');
    }
    if (cpHas(p, 'medic')) {
      if (this.healCooldown > 0) return;
      let best: Character | null = null;
      for (const o of ctx.entities.near(p.x, p.y, COMBAT.healRange + 12, near)) {
        if (o !== p && o.alive && (o.health < o.maxHealth || o.bleed > 0) && (!best || o.health < best.health)) best = o;
      }
      const target = best ?? (p.health < p.maxHealth ? p : null);
      if (!target || !ctx.combat.heal(target, COMBAT.healAmount)) return this.say('Некого лечить рядом.');
      ctx.relations?.event('help', p, target);
      this.healCooldown = COMBAT.healCooldown;
      return this.say(target === p ? 'Вы перевязались.' : `Вы подлечили: ${target.name}.`, 'world');
    }
    if (cpHas(p, 'barrier')) {
      const err = this.hooks.placeBarrier();
      return this.say(err ?? 'Бетонный блок установлен (не больше трёх).', err ? 'system' : 'world');
    }
    this.say(cpUnit(p.rank).desc);
  }

  /** F: наручники — заковать того, кто не сопротивляется, или расковать; у ВС иначе — проверка документов у ближайшего перед игроком. */
  private roleAction(p: Character, ctx: AiContext): void {
    if (this.check || this.hooks.checkPanelTarget()) return;
    if (ctx.cuffs.press(p)) return;
    if (p.faction !== 'cp') return this.say(p.inventory.has('cuffs') ? CUFFS.log.none : CUFFS.log.noCuffs);
    let best: Character | null = null;
    let bestScore = Infinity;
    for (const o of ctx.entities.near(p.x, p.y, REACH + 12, near)) {
      if (o === p || FACTIONS[o.faction].authority || o.law.phase !== 'none') continue;
      const d = Math.hypot(o.x - p.x, o.y - p.y);
      let a = Math.atan2(o.y - p.y, o.x - p.x) - p.facing;
      while (a > Math.PI) a -= Math.PI * 2;
      while (a < -Math.PI) a += Math.PI * 2;
      const score = d + Math.abs(a) * 30;
      if (Math.abs(a) < 1.2 && score < bestScore) {
        bestScore = score;
        best = o;
      }
    }
    if (!best) {
      this.bus.emit('log', { text: 'Перед вами некого проверять — подойдите ближе и посмотрите на человека.', kind: 'system' });
      return;
    }
    ctx.law.order(p, best, 'routine');
    if (best.law.phase === 'fleeing') {
      this.bus.emit('log', { text: `${best.name} убегает! Догоните, чтобы задержать.`, kind: 'law' });
      return;
    }
    ctx.law.beginCheck(p, best);
    this.check = { target: best, until: ctx.law.now + LAW.checkTime * (cpHas(p, 'investigate') ? LAW.juryCheckMul : 1) };
  }

  private updateCheck(p: Character, ctx: AiContext): void {
    const c = this.check;
    if (!c) return;
    if (c.target.law.handler !== p || c.target.law.phase !== 'checking') {
      this.check = null;
      return;
    }
    if (ctx.law.now < c.until) return;
    this.check = null;
    this.bus.emit('law:checkResult', { target: c.target, verdict: ctx.law.judge(c.target) });
  }

  /** Решение игрока-ВС по проверке. */
  resolve(p: Character, target: Character, choice: CheckChoice, ctx: AiContext): void {
    if (target.law.handler !== p) return;
    const verdict = ctx.law.judge(target);
    if (choice === 'arrest') ctx.law.apply(p, target, { kind: 'arrest', reason: verdict.reason, fine: 0 });
    else if (choice === 'fine') ctx.law.apply(p, target, { kind: 'fine', reason: verdict.reason, fine: verdict.fine || LAW.fines.running });
    else ctx.law.apply(p, target, { kind: 'ok', reason: verdict.reason, fine: 0 });
  }
}

/** «хлеб ×8, вода ×10» — что в коробке или на тележке. */
function cargoText(load: readonly { item: ItemId; qty: number }[]): string {
  return load.map((r) => `${ITEMS[r.item].name.toLowerCase()} ×${r.qty}`).join(', ');
}
