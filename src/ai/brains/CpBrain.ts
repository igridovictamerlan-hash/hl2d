/** Описание системы — docs/law.md. */
import { ARSENAL } from '../../config/arsenal';
import { PRISON } from '../../config/prison';
import type { Brain } from '../Brain';
import { BARKS } from '../../config/barks';
import { streetBark } from '../streetBark';
import type { AiContext } from '../AiContext';
import type { Character } from '../../entities/Character';
import type { Want } from '../../systems/Needs';
import { NEEDS } from '../../config/needs';
import { BARRACKS } from '../../config/barracks';
import type { StreetShop } from '../../systems/StreetShops';
import { isTalking } from '../../entities/poses';
import type { Cell } from '../../systems/LawSystem';
import { Mover } from '../Mover';
import { StateMachine, type State } from '../StateMachine';
import { randomAnchorAround, zoneIds } from '../destinations';
import { poiWorld } from '../../systems/Population';
import { faceMovement, faceTowards, turnTowards } from '../facing';
import { canSeeCircle, lineOfSight } from '../../world/visibility';
import { CHARACTER } from '../../config/entities';
import { CP_UNITS } from '../../config/cpUnits';
import type { Corpse } from '../../systems/CombatSystem';
import type { CrimeScene } from '../../systems/CrimeScenes';
import { CRIME } from '../../config/crime';
import { ROUTINE } from '../../config/routine';
import { LAW } from '../../config/law';
import { VISION } from '../../config/vision';
import { dist, type Vec2 } from '../../core/math';
import { Gunner } from '../Gunner';
import { Tactician, findCover, followColumn, retreatSpot, watchSector } from '../Tactics';
import { TACTICS } from '../../config/tactics';
import { WAR } from '../../config/war';
import { FireDiscipline } from '../FireDiscipline';
import { COMBAT } from '../../config/combat';
import { ALARM } from '../../config/underground';
import { hasLoyalty, loyaltyTier } from '../../systems/Loyalty';
import { FACTIONS, cpHas, cpUnit } from '../../config/factions';
import { SECURITY } from '../../config/security';
import { CWU_HQ } from '../../config/cwuHq';
import type { KppPoint } from '../../systems/Arsenal';
import type { RadioCall } from '../../systems/Radio';
import { RADIO } from '../../config/radio';
import { LINES } from '../../config/lines';
import { SUSPECTS } from '../../config/suspects';
import { phrase } from '../../systems/phrases';
import { whereOf } from '../../world/places';
import { HOSPITAL } from '../../config/hospital';
import { RESPONSE } from '../../config/response';

const near: Character[] = [];
/** Отдельный буфер для опознания по ориентировке: не портит список, по которому идут плановые проверки. */
const nearSuspect: Character[] = [];
/** Вызов из-за крика — не происшествие рации (Radio ищет вызовы по id происшествия, −1 ни с чем не совпадёт). */
const SCREAM_CALL = -1;
/** Обход живого поста — в пределах зоны поста (проверка зоны — в postLife). */
const NO_AVOID: ReadonlySet<number> = new Set();

export interface CpOptions {
  /** Пост часового (КПП), px мира. */
  post?: Vec2;
  facing?: number;
  /** Номер фронта (пограничного КПП), к которому приписан. */
  front?: number;
  /** Место медика SU.02 на КПП. */
  medicStation?: Vec2;
  /**
   * Служба: post — постовой RCT в городе; squad — в патрульной группе (lead — ведущий);
   * officer — офицер PCU.OFC (обход постов, построения); inspector — SU.INSP; bodyguard — SU.GUARD;
   * epu — глава силового блока; qm — кладовщик склада (стоит у стола выдачи, за нарушителями не ходит);
   * sentry — охрана склада: пост, обход вокруг поста, у дверей не стоит; convoy — экипаж конвоя склада
   * (ждёт в караулке, по приказу склада носит ящики на пункты боепитания); jailer — охрана тюрьмы
   * (как sentry, обход — внутри тюрьмы); warden — начальник тюрьмы SU.INSP (допрос у камеры, обход);
   * instructor — инструктор академии (место на занятии даёт AcademySystem.dutyFor); hospital — медик SU.02 в
   * ординаторской больницы (за тяжелоранеными его посылает HospitalSystem); swat — боец группы реагирования
   * (squad — номер группы, lead — ведущий): дежурит в Управе, на штурм его посылает Response.
   */
  duty?: CpDuty;
  squad?: number;
  lead?: boolean;
}

export type CpDuty = 'post' | 'squad' | 'officer' | 'inspector' | 'bodyguard' | 'epu' | 'qm' | 'sentry' | 'convoy' | 'jailer' | 'warden' | 'instructor' | 'hospital' | 'swat';

/** Командование и охрана: за нарушителями не бегают, по тревоге не прочёсывают — при своём деле. */
const STAFF: ReadonlySet<CpDuty> = new Set<CpDuty>(['inspector', 'epu', 'bodyguard', 'officer', 'warden', 'instructor', 'hospital', 'swat']);

/** Место в строю построения (Security) — пока задано, юнит стоит в строю. */
export interface FormationSlot {
  x: number;
  y: number;
  facing: number;
}

/** Состояния, из которых можно сразу перейти в бой. */
const CAN_FIGHT = new Set(['patrol', 'patrol-again', 'post', 'guard', 'hunt', 'approach', 'chase', 'medic', 'heal', 'check', 'bodyguard', 'follow', 'duty', 'formation', 'scene', 'resupply', 'convoy', 'break', 'leave']);

/** Обязанности, с которых стражник не отлучается в лавку (тюрьма, склад, охрана лиц, конвой, штаб). */
const NO_BREAK = new Set(['jailer', 'warden', 'bodyguard', 'convoy', 'qm', 'epu', 'inspector', 'officer', 'instructor', 'swat', 'hospital']);

/** Из этих состояний юнит возвращается на место преступления, если ещё не закончил там. */
const SCENE_RESUME = new Set(['patrol', 'patrol-again', 'post', 'follow', 'duty', 'hunt']);

/** Состояния, в которых юнит осматривается (нарушения, тела, раненые). */
const WATCHING = new Set(['patrol', 'post', 'guard', 'hunt', 'medic', 'follow', 'duty', 'bodyguard']);

/**
 * Сотрудник ВС. Патрулирует узкие места и ключевые точки, иногда стоит постом.
 * Часовой КПП (GRID) стоит на посту и держит коридор; медик HELIX лечит раненых.
 * Нарушение: приказ «стоять» → подход → проверка документов → штраф/арест → конвой в КПЗ.
 * Вооружённый враг (повстанец с оружием, напавший на Протекторат) — бой на поражение;
 * безоружного повстанца пытается задержать. Ранен — отходит к медику/в бункер.
 * При красном коде патрульные прочёсывают город по данным «Надзора».
 */
/** Когда поднимали тревогу из-за ствола в руках у человека (не чаще LAW.armed.alarmEvery). */
const armedAlarm = new WeakMap<Character, number>();
/** Последняя тревога «выстрелы» — у каждого мира своя (ключ — LawSystem). */
const shotAlarmAt = new WeakMap<object, number>();

export class CpBrain implements Brain {
  readonly mover: Mover;
  readonly gunner: Gunner;
  readonly fsm: StateMachine<CpBrain>;
  readonly guardPost: Vec2 | null;
  readonly guardFacing: number;
  /** Рейд на логово сопротивления: точка у лагеря вместо своего поста (InsurgencySystem.raid). */
  raidPost: Vec2 | null = null;
  /** Мобилизация красного кода (WarSystem.updateMobilize): место обороны Управы — поверх поста и службы. */
  rally: Vec2 | null = null;
  rallyFacing = 0;
  readonly front: number;
  readonly medicStation: Vec2 | null;
  target: Character | null = null;
  /** Кого лечит медик. */
  patient: Character | null = null;
  cell: Cell | null = null;
  /** Конвой в тюрьму: сперва приёмка у стойки (go), потом камера (done); сколько уже оформляют. */
  intakeStage: 'go' | 'done' = 'done';
  intakeT = 0;
  intakeWait = 0;
  postLeft = 0;
  /** По пути патруля — в лавку за куревом или едой (systems/Needs). */
  errand: Want | null = null;
  /** Перерыв с поста в лавку (systems/Needs): когда проверить снова и до какого времени идти. */
  breakCheck = 0;
  breakUntil = 0;
  /** Увольнительная (systems/Barracks): когда проверить, в какую лавку, до какого времени, дошёл ли до прилавка. */
  leaveCheck = 0;
  leaveShop: StreetShop | null = null;
  leaveUntil = 0;
  leaveAt = false;
  postFacing = 0;
  lostTime = 0;
  repath = 0;
  /** Прочёсывание: своя точка поиска, вокруг какого места, сколько ещё осматриваться. */
  huntSpot = -1;
  private huntAround: Vec2 | null = null;
  private huntPause = 0;
  healCooldown = 0;
  retreatTo: Vec2 | null = null;
  /** Наблюдатель OBS: какое тело сканирует и сколько осталось. */
  corpse: Corpse | null = null;
  scanLeft = 0;
  /** Место преступления: осмотреть тело (следователь) или охранять оцепление (офицер). */
  scene: CrimeScene | null = null;
  sceneRole: 'investigate' | 'guard' | 'examine' = 'guard';
  sceneSpot: Vec2 | null = null;
  /** Кого сопровождает (охрана доверенного лоялиста) и до какого времени. */
  ward: Character | null = null;
  wardUntil = 0;
  private scan = 0;
  /** Куда патруль не ходит: пустошь за стеной и лагерь сопротивления (PCU — ещё и КПП). */
  readonly patrolAvoid: ReadonlySet<number>;
  readonly duty: CpDuty | null;
  readonly squad: number;
  readonly lead: boolean;
  /** Служба: точка, куда смотреть, до какого времени стоять, что сказать по прибытии. */
  dutySpot: Vec2 | null = null;
  dutyFacing = 0;
  dutyUntil = 0;
  dutyLine: string | null = null;
  dutyArrived = false;
  /** На месте службы — сидит (группа реагирования в казарме). */
  dutySit = false;
  /** Место в строю (построение) — задаёт Security. */
  formation: FormationSlot | null = null;
  private leaderCache: Character | null = null;
  private leaderCheck = 0;
  /** Тактика боя (углы, укрытия, раненые), место начала боя, колонна за ведущим. */
  readonly tactics = new Tactician();
  fightHome: Vec2 | null = null;
  readonly column = { repath: 0 };
  private colIndex = 1;
  private colLast = true;
  private colCheck = 0;
  /** Пополнение на складе: когда проверить патроны снова, сколько ждёт у окна, когда бросить. */
  resupplyCheck = 0;
  resupplyWait = 0;
  resupplyUntil = 0;
  /** Куда за снабжением: пункт боепитания (КПП, Управа) или null — окно склада. */
  resupplyPoint: KppPoint | null = null;
  resupplyAt: Vec2 | null = null;
  /** Конвой: куда шли в прошлый раз (сменилась цель — новый путь). */
  convoyGoal: Vec2 | null = null;
  /** Охрана склада: точка обхода (null — на посту) и сколько ещё стоять. */
  sentrySpot: Vec2 | null = null;
  sentryLeft = 0;
  /**
   * Живой пост (postLife): что делает (стоит, обход, разговор с напарником), сколько ещё, куда смотрит,
   * напарник и шаг разговора, когда окликал прохожего, тревога от выстрелов.
   */
  postMode: 'stand' | 'beat' | 'chat' = 'stand';
  postT = 0;
  postSpot: Vec2 | null = null;
  postLook = 0;
  postFace = 0;
  postPartner: Character | null = null;
  postTalk = -1;
  postStep = 0;
  postNext = 0;
  greetAt = -1e9;
  alertUntil = 0;
  alertFace = 0;
  /** Вызов по рации (Radio): куда ехать по происшествию, до какого времени, бегом ли. */
  call: RadioCall | null = null;
  /**
   * Умный отход раненого (медслужба включена, HOSPITAL.retreat): cover — бежит в укрытие вне линии огня, hold — сидит
   * там и перевязывается, go — тихо: в больницу (или к прежней цели).
   */
  retreatPhase: 'cover' | 'hold' | 'go' = 'go';
  hideSpot: Vec2 | null = null;
  retreatCalm = 0;
  /** Отходит в больницу (у дверей ляжет на койку); мест нет — как прежде, ждёт поправки у входа. */
  retreatHospital = false;
  /** Откуда стреляли, когда ранили (и когда): путь в больницу — в обход этого места. */
  retreatThreat: { x: number; y: number; t: number } | null = null;
  /** Пост оцепления операции Response (id операции; −1 — нет): стоит на rally, не прочёсывает, сидит на посту. */
  opPost = -1;
  /** Штурм (состояние swat): сидит по приказу. */
  swatCrouch = false;
  /** Дежурство группы в Управе (живой пост): когда следующее действие, шаг в сторону (куда, до какого времени). */
  swatIdleAt = 0;
  swatStep: Vec2 | null = null;
  swatStepUntil = 0;
  /** Ответ соседу по посту (через RESPONSE.duty.reply с). */
  swatReply: string | null = null;
  swatReplyAt = 0;
  /** Штурм на улице (приказ engage): ведёт бой из укрытий (Tactician) — сбросить, когда враг пропал или приказ другой. */
  swatFight = false;
  /** Бой без укрытия: отход за угол (куда, до какого времени), следующий — не раньше withdrawCool. */
  private withdrawTo: Vec2 | null = null;
  private withdrawUntil = 0;
  private withdrawCool = 0;

  constructor(
    public self: Character,
    public ctx: AiContext,
    opts: CpOptions = {},
  ) {
    this.guardPost = opts.post ?? null;
    this.guardFacing = opts.facing ?? 0;
    this.front = opts.front ?? -1;
    this.medicStation = opts.medicStation ?? null;
    this.duty = opts.duty ?? null;
    this.squad = opts.squad ?? -1;
    this.lead = opts.lead ?? false;
    // Городская полиция PCU на бойню у КПП не ходит: КПП держат SU и OTA.
    const pcu = self.faction === 'cp' && cpUnit(self.rank).group === 'pcu' && this.front < 0;
    this.patrolAvoid = zoneIds(ctx, pcu ? ['outlands', 'wasteland', 'rebel_camp', 'checkpoint', 'arsenal', 'prison', 'academy', 'ges', 'hospital'] : ['outlands', 'wasteland', 'rebel_camp', 'arsenal', 'prison', 'academy', 'ges', 'hospital']);
    this.mover = new Mover(LAW.cpWalkSpeed);
    this.gunner = new Gunner(ctx.rng);
    this.fsm = new StateMachine<CpBrain>(
      this,
      [PATROL, PATROL_AGAIN, POST, GUARD, APPROACH, CHECK, CHASE, ESCORT, FIGHT, RETREAT, MEDIC, HEAL, HUNT, BODYGUARD, SCAN, FOLLOW, DUTY, FORMATION, SCENE, RESUPPLY, CONVOY, SWAT, BREAK, LEAVE],
      this.idleState,
    );
    this.scan = ctx.rng.range(0, LAW.scanInterval);
  }

  /**
   * Часовой точки КПП пока у КПП стреляют (не тише sitFor с, WarSystem.sinceShot) сидит на посту присев — даже когда врага не видно:
   * за мешком или в траншее его не разглядеть, а встречная очередь не застаёт стоящим (WAR.line.garrison).
   */
  get sits(): boolean {
    // Раненый в укрытии — сидит, перевязывается.
    if (this.retreatPhase === 'hold' && this.fsm.current === 'retreat') return true;
    // Штурм — сидит по приказу; оцепление — на посту за углом.
    if (this.fsm.current === 'swat') return this.swatCrouch;
    if (this.opPost >= 0 && this.fsm.current === 'guard' && this.rally && dist(this.self.x, this.self.y, this.rally.x, this.rally.y) < 20) return true;
    if (this.front < 0 || !this.guardPost || this.medicStation) return false;
    const cur = this.fsm.current;
    if (cur !== 'guard' && cur !== 'fight') return false;
    const f = this.ctx.war.fronts[this.front];
    return !!f && this.ctx.war.sinceShot(f) < WAR.line.garrison.sitFor;
  }

  /** Дисциплина огня часового КПП в позиционной перестрелке (WAR.line.garrison.duel). */
  readonly duel = new FireDiscipline(WAR.line.garrison.duel);

  /** Часовому в затишье не до дисциплины: ранен недавно, прижат огнём или цель вплотную (WAR.line.garrison.answer). */
  private threatened(self: Character, now: number): boolean {
    const A = WAR.line.garrison.answer;
    if (now - self.lastHurt < A.returnFor || self.suppress >= A.returnSuppress) return true;
    const t = this.gunner.target;
    return !!t && t.alive && Math.hypot(t.x - self.x, t.y - self.y) < A.closeRange;
  }

  /** Позиционная перестрелка у этого КПП: линия армии включена, нет капта, наступления и прорыва — часовой на посту. */
  private positional(): boolean {
    if (this.front < 0 || !this.guardPost || this.medicStation || this.rally) return false;
    const { war } = this.ctx;
    const f = war.fronts[this.front];
    return !!f && war.command.lineEnabled && f.owner === 'combine' && !f.capture && !war.command.offensive && !war.cityPush;
  }

  /**
   * Позиционная перестрелка (линия фронта армии включена): раненый часовой точки КПП, пока у КПП стреляют, не
   * бежит в бункер через открытый двор под огнём — сидит на посту за мешком и перевязывается; уходит, когда
   * здоровья осталось меньше WAR.line.garrison.stayAbove доли.
   */
  private holdsWounded(): boolean {
    if (this.front < 0 || !this.guardPost || this.medicStation || this.rally) return false;
    const { war } = this.ctx;
    const f = war.fronts[this.front];
    return !!f && war.command.lineEnabled && this.self.health > this.self.maxHealth * WAR.line.garrison.stayAbove && war.sinceShot(f) < WAR.line.garrison.sitFor;
  }

  /** Умное поведение в бою (медслужба и больница включены): отход в укрытие, прикрытие раненых, бой не посреди улицы. */
  get smart(): boolean {
    return !!this.ctx.hospital?.active;
  }

  /** Откуда угроза: цель на виду, где её видели недавно, кто ранил недавно. */
  threatPoint(): Vec2 | null {
    const now = this.ctx.combat.now;
    const t = this.gunner.target;
    if (t && t.alive) return { x: t.x, y: t.y };
    const seen = this.gunner.lastSeenAt;
    if (now - seen.t < HOSPITAL.retreat.calm) return { x: seen.x, y: seen.y };
    const a = this.self.lastAttacker;
    if (a && a.alive && now - this.self.lastHurt < HOSPITAL.retreat.calm) return { x: a.x, y: a.y };
    return null;
  }

  /**
   * «Ранен, прикройте!» — свои рядом в бою, сидящие за углом (Tactician hide), сразу выглядывают на очередь: давят
   * стрелка, пока раненый бежит в укрытие. Стоящих на открытом месте не останавливает.
   */
  callCover(): void {
    const { self, ctx } = this;
    self.say(ctx.rng.pick(HOSPITAL.lines.hurt), ctx.law.now, 2);
    let answered = false;
    for (const o of ctx.entities.near(self.x, self.y, HOSPITAL.retreat.cover, near)) {
      const b = o.brain;
      if (o === self || !o.fit || !(b instanceof CpBrain) || b.fsm.current !== 'fight' || !b.tactics.coverNow()) continue;
      if (!answered) {
        answered = true;
        o.say(ctx.rng.pick(HOSPITAL.lines.cover), ctx.law.now + 0.6, 2);
      }
    }
  }

  /**
   * Бой без укрытия (умный ВС, не на посту): не стоять посреди улицы — отойти туда, где враг не видит (за угол);
   * оттуда — снова в бой из укрытия. true — отходит.
   */
  withdraw(dt: number): boolean {
    const { self, ctx } = this;
    const W = HOSPITAL.retreat.withdraw;
    const now = ctx.combat.now;
    if (!this.withdrawTo) {
      const t = this.gunner.target;
      if (now < this.withdrawCool || !t || ctx.map.levelAt(self.x, self.y) !== 'city') return false;
      const k = ctx.map.zoneAtWorld(self.x, self.y)?.kind;
      if (k === 'checkpoint' || k === 'outlands' || k === 'wasteland') return false;
      const spot = retreatSpot(self, ctx, t, W.min, W.max);
      if (!spot) {
        this.withdrawCool = now + W.cool;
        return false;
      }
      this.withdrawTo = spot;
      this.withdrawUntil = now + W.time;
    }
    const to = this.withdrawTo;
    if (dist(self.x, self.y, to.x, to.y) < 16 || now > this.withdrawUntil) {
      this.withdrawTo = null;
      this.withdrawCool = now + W.cool;
      this.fightHome = { x: self.x, y: self.y };
      this.tactics.reset(self);
      return false;
    }
    this.mover.speed = CHARACTER.runSpeed * 0.9;
    this.goToPoint(to, dt, 1);
    return true;
  }

  /** Пост оцепления (Response): стоять на spot лицом face, путь — в обход места врага (avoid — цена шага). */
  assignOpPost(op: number, spot: Vec2, face: number, avoid?: (a: number) => number): void {
    this.opPost = op;
    this.rally = spot;
    this.rallyFacing = face;
    this.call = null;
    this.mover.extraCost = avoid;
    const cur = this.fsm.current;
    if (cur !== 'fight' && cur !== 'retreat' && cur !== 'escort' && cur !== 'swat') this.fsm.change('guard');
  }

  /** Снять с поста оцепления — к своей службе. */
  releaseOpPost(): void {
    if (this.opPost < 0) return;
    this.opPost = -1;
    this.rally = null;
    this.mover.extraCost = undefined;
    const cur = this.fsm.current;
    if (cur === 'guard') this.fsm.change(this.idleState);
  }

  /** К сдавшемуся — задержать (Response.takeIn, когда подойдёт). */
  goArrest(s: Character): void {
    this.rally = { x: s.x, y: s.y };
    this.rallyFacing = Math.atan2(s.y - this.self.y, s.x - this.self.x);
    this.mover.extraCost = undefined;
    if (this.fsm.current !== 'guard' && this.fsm.current !== 'fight') this.fsm.change('guard');
  }

  /** В строй группы реагирования (или следователем при ней): приказы — Response.orderFor. */
  joinSwat(): void {
    if (this.opPost >= 0) this.releaseOpPost();
    this.self.seated = '';
    this.call = null;
    this.swatCrouch = false;
    if (this.target && this.target.law.handler === this.self && this.target.law.phase !== 'cuffed') this.ctx.law.clear(this.target);
    this.target = null;
    this.fsm.change('swat');
  }

  /** Из строя группы — к своей службе. */
  leaveSwat(): void {
    this.swatCrouch = false;
    if (this.fsm.current === 'swat') this.fsm.change(this.idleState);
  }

  get stateName(): string {
    const t = this.target ? ` → #${this.target.cid}` : this.gunner.target ? ` → ${this.gunner.target.name}` : '';
    const div = this.self.faction === 'cp' ? `${cpUnit(this.self.rank).short} · ` : '';
    const tac = this.tactics.label;
    return `${div}${this.fsm.current}${tac ? ` · ${tac}` : ''}${t}`;
  }

  /**
   * Прочёсывать: красный код — все патрульные; жёлтый — патрульные в радиусе ALARM.respondRadius
   * от тревоги (или от известного нападавшего).
   */
  shouldHunt(): boolean {
    const war = this.ctx.war;
    if (this.guardPost || this.medicStation || this.opPost >= 0) return false;
    // Командование и охрана при тревоге остаются при своих. Ведомые идут за ведущим, а когда он
    // поднят на прочёсывание — расходятся и прочёсывают вместе с ним, каждый в своей точке.
    if (this.duty && STAFF.has(this.duty)) return false;
    // Вызов по рации — едем, даже если тревоги в городе нет.
    if (this.callPoint()) return true;
    // Прочёсывают при тревоге: коде жёлтом/красном или свежей точке тревоги (нападение, саботаж…).
    if (war.code === 'green' && !war.alarmActive) return false;
    const lead = this.duty === 'squad' && !this.lead ? this.leader() : null;
    const lb = lead?.brain;
    if (lead && lb instanceof CpBrain && lb.lead && lead !== this.self) {
      if (!lb.shouldHunt()) return false;
    }
    if (war.code === 'red') return true;
    const p = war.nearestKnown(this.self.x, this.self.y);
    if (!p) return false;
    const d = Math.hypot(p.x - this.self.x, p.y - this.self.y);
    if (d < ALARM.respondRadius) return true;
    // Город большой: ведущие ALARM.minSquads ближайших групп идут на тревогу и издалека.
    if (this.duty !== 'squad' || !this.lead) return false;
    let closer = 0;
    for (const o of this.ctx.entities.list) {
      const b = o.brain;
      if (o === this.self || !o.alive || !(b instanceof CpBrain) || b.duty !== 'squad' || !b.lead) continue;
      if (Math.hypot(p.x - o.x, p.y - o.y) < d && ++closer >= ALARM.minSquads) return false;
    }
    return true;
  }

  /** Действующий вызов по рации: свой или (ведомый) ведущего группы. */
  activeCall(): RadioCall | null {
    const now = this.ctx.law.now;
    if (this.call && now >= this.call.until) this.call = null;
    if (this.call) return this.call;
    const l = this.duty === 'squad' && !this.lead ? this.leader() : null;
    const lb = l?.brain;
    return lb instanceof CpBrain && lb.call && now < lb.call.until ? lb.call : null;
  }

  /**
   * Куда ехать по вызову: место происшествия, а если рядом с ним известен нападавший — к нему
   * (WarSystem.nearestKnown не дальше RADIO.incident.merge от места).
   */
  callPoint(): Vec2 | null {
    const c = this.activeCall();
    if (!c) return null;
    const k = this.ctx.war?.nearestKnown(c.x, c.y);
    return k && dist(k.x, k.y, c.x, c.y) < RADIO.incident.merge ? k : c;
  }

  /**
   * Свободен ли для вызова по рации (prio — важность нового): патрульный или ведущий группы в обходе или
   * прочёсывании, не на посту, не на службе, не в бою; уже едет на вызов не ниже важностью — занят.
   */
  canRespond(prio: number): boolean {
    if (this.guardPost || this.medicStation || this.rally || this.raidPost || this.formation || this.ward || this.scene || this.front >= 0) return false;
    if (this.duty && this.duty !== 'squad') return false;
    if (this.duty === 'squad' && !this.lead) return false;
    if (this.self.cadet || this.target) return false;
    const c = this.activeCall();
    if (c && c.prio >= prio) return false;
    const cur = this.fsm.current;
    return cur === 'patrol' || cur === 'patrol-again' || cur === 'hunt' || cur === 'post';
  }

  /**
   * Свободен для поста на выходе из квартала (Escalation.updatePosts): патрульный или ведомый группы в обходе, не пост
   * и не служба (КПП, склад, тюрьма, командование), не в бою, не на вызове по рации, не раненый и не при деле.
   */
  canExitPost(): boolean {
    if (this.guardPost || this.medicStation || this.rally || this.raidPost || this.formation || this.ward || this.scene || this.front >= 0) return false;
    if (this.duty && this.duty !== 'squad') return false;
    if (this.self.cadet || this.target || this.self.health < this.self.maxHealth * COMBAT.woundedFraction || this.activeCall()) return false;
    const cur = this.fsm.current;
    return cur === 'patrol' || cur === 'patrol-again' || cur === 'post' || cur === 'follow';
  }

  /**
   * Встать на пост у выхода из квартала (rally, как заслон у прорыва): стоит лицом наружу, а lookAround в состоянии
   * guard проверяет проходящих с множителем ступени квартала. Снимает Escalation (rally = null).
   */
  assignExitPost(spot: Vec2, face: number): void {
    this.rally = spot;
    this.rallyFacing = face;
    if (this.fsm.current !== 'fight' && this.fsm.current !== 'retreat') this.fsm.change('guard');
  }

  /**
   * Крик о помощи в городе (Suspects.cpHeard): свободный патрульный или ведущий группы бегом идёт проверить —
   * вызов на это место, дальше прочёсывание как по вызову Надзора (hunt). Занятый или на посту не уходит:
   * поворачивается на крик и отвечает репликой.
   */
  hearScream(x: number, y: number): void {
    const { self, ctx } = this;
    const S = SUSPECTS.scream;
    const now = ctx.law.now;
    const prio = RADIO.kinds.screams.prio;
    if (this.canRespond(prio)) this.call = { id: SCREAM_CALL, x, y, until: now + S.callTime, urgent: true, prio };
    this.alertFace = Math.atan2(y - self.y, x - self.x);
    this.alertUntil = now + S.look;
    self.say(phrase(ctx.rng, self, SUSPECTS.lines.heardScream), now, S.sayTime);
  }

  /** Прочёсывание вокруг места p: своя точка, не у точек других; дошёл — осмотрелся — следующая. */
  sweep(p: Vec2, dt: number): void {
    const H = LAW.hunt;
    const { ctx, self } = this;
    const moved = !this.huntAround || Math.hypot(p.x - this.huntAround.x, p.y - this.huntAround.y) > H.moved;
    const st = this.mover.status;
    const at = this.huntSpot >= 0 && Math.hypot(ctx.nav.worldX(this.huntSpot) - self.x, ctx.nav.worldY(this.huntSpot) - self.y) < 14;
    if (at || st === 'arrived') {
      this.mover.stop();
      this.huntPause -= dt;
      if (ctx.rng.chance(dt * 0.8)) this.postFacing = ctx.rng.range(0, Math.PI * 2);
      turnTowards(self, this.postFacing, dt, 3);
    }
    const done = (at || st === 'arrived') && this.huntPause <= 0;
    if (!moved && !done && this.huntSpot >= 0 && st !== 'failed' && st !== 'idle') return;
    if (!moved && !done && this.huntSpot >= 0 && (at || st === 'arrived')) return;
    this.huntAround = { x: p.x, y: p.y };
    // Точки других прочёсывающих рядом — не брать их.
    const taken: Vec2[] = [];
    for (const o of ctx.entities.near(p.x, p.y, H.radius[1] * ctx.map.tileSize + H.spacing, near)) {
      const b = o.brain;
      if (o !== self && b instanceof CpBrain && b.huntSpot >= 0) taken.push({ x: ctx.nav.worldX(b.huntSpot), y: ctx.nav.worldY(b.huntSpot) });
    }
    let best = -1;
    for (let k = 0; k < 10; k++) {
      const a = randomAnchorAround(p, ctx, H.radius[0], H.radius[1], this.patrolAvoid);
      if (a < 0) continue;
      const x = ctx.nav.worldX(a);
      const y = ctx.nav.worldY(a);
      // Здание, где засел вооружённый, не прочёсывают — его держит оцепление (Response).
      if (ctx.response?.forbids(x, y)) continue;
      best = a;
      if (!taken.some((q) => Math.hypot(q.x - x, q.y - y) < H.spacing)) break;
    }
    if (best < 0) return;
    this.huntSpot = best;
    this.huntPause = ctx.rng.range(H.pause[0], H.pause[1]);
    this.mover.goTo(self, ctx, best);
  }

  /** Живой пост: RCT на посту в городе, вахтёр, дневальный академии, RCT проходной КПП. */
  get lively(): boolean {
    return !!this.guardPost && !this.medicStation && (this.duty === 'post' || (this.front >= 0 && !this.duty && cpUnit(this.self.rank).unit === 'rct'));
  }

  /** Может ли быть охраной (свободный патрульный). */
  get canGuard(): boolean {
    const cur = this.fsm.current;
    return !this.guardPost && !this.medicStation && !this.target && (cur === 'patrol' || cur === 'post' || cur === 'patrol-again');
  }

  /** Сопровождать ward до времени until (охрана доверенного лоялиста). */
  assignGuard(ward: Character, until: number): void {
    this.ward = ward;
    this.self.guarding = ward;
    this.wardUntil = until;
    // Ведёт задержанного — сперва доведёт до камеры (потом idleState вернёт к охране), иначе тот стоял бы в наручниках.
    if (this.fsm.current !== 'escort') this.fsm.change('bodyguard');
  }

  /** Куда возвращаться после разбирательства. */
  get idleState(): string {
    if (this.rally) return 'guard';
    if (this.medicStation) return 'medic';
    if (this.formation) return 'formation';
    // Экипаж конвоя в деле — назад к конвою (после боя, отхода).
    if (this.duty === 'convoy' && this.ctx.arsenal?.convoyOf(this.self)) return 'convoy';
    if (this.guardPost) return 'guard';
    if (this.ward?.alive && this.ctx.law.now < this.wardUntil) return 'bodyguard';
    if (this.duty === 'squad' && !this.lead && this.leader() && !(this.ctx.war && this.shouldHunt())) return 'follow';
    if (this.duty && STAFF.has(this.duty)) return 'duty';
    return this.ctx.war && this.shouldHunt() ? 'hunt' : 'patrol';
  }

  /** Место в колонне за ведущим (1 — сразу за ним) по номерам ведомых; кэш на секунду. */
  columnIndex(l: Character): number {
    const now = this.ctx.law.now;
    if (now >= this.colCheck) {
      this.colCheck = now + 1;
      let k = 1;
      let n = 0;
      for (const o of this.ctx.entities.list) {
        if (!o.alive || o === l || o.squadLead !== l) continue;
        n++;
        if (o.id < this.self.id) k++;
      }
      this.colIndex = k;
      this.colLast = k >= n;
    }
    return this.colIndex;
  }

  /** Ведущий своей патрульной группы (живой), кэш на секунду. */
  leader(): Character | null {
    if (this.duty !== 'squad' || this.lead) return null;
    const now = this.ctx.law.now;
    // Кэш — пока ведущий жив и всё ещё ведёт эту группу (после повышения у юнита другой мозг и должность).
    const cb = this.leaderCache?.brain;
    if (now < this.leaderCheck && this.leaderCache?.alive && cb instanceof CpBrain && cb.duty === 'squad' && cb.lead && cb.squad === this.squad) return this.leaderCache;
    this.leaderCheck = now + 1;
    this.leaderCache = null;
    for (const o of this.ctx.entities.list) {
      const b = o.brain;
      if (o.alive && b instanceof CpBrain && b.duty === 'squad' && b.lead && b.squad === this.squad) {
        this.leaderCache = o;
        break;
      }
    }
    this.self.squadLead = this.leaderCache;
    return this.leaderCache;
  }

  /** Встать в строй (Security): юнит бросает дежурство и идёт на плац. */
  joinFormation(slot: FormationSlot): void {
    this.formation = slot;
    this.target = null;
    this.fsm.change('formation');
  }

  /** Разойтись после построения. */
  leaveFormation(): void {
    this.formation = null;
    if (this.fsm.current === 'formation') this.fsm.change(this.idleState);
  }

  /** Свободен для построения: юнит PCU на патруле или в группе (не пост, не в деле). */
  get canForm(): boolean {
    const cur = this.fsm.current;
    return !this.formation && !this.guardPost && !this.medicStation && !this.target && !this.ward &&
      (cur === 'patrol' || cur === 'patrol-again' || cur === 'post' || cur === 'follow');
  }

  /** Следующая точка службы (инспектор, офицер, охрана без подопечного, глава). */
  nextDuty(): void {
    const { ctx, self } = this;
    const D = SECURITY.duty;
    const now = ctx.law.now;
    const pick = (t: Parameters<typeof poiWorld>[1]) => {
      const n = ctx.map.poisOf(t).length;
      return n ? poiWorld(ctx, t, Math.floor(ctx.rng.next() * n)) : null;
    };
    this.dutyArrived = false;
    this.dutyLine = null;
    if (this.duty === 'instructor') {
      // Инструктор академии: место на текущем занятии (строй, тир, класс…) — от AcademySystem.
      const d = ctx.academy?.dutyFor(self);
      const spot = d?.spot ?? poiWorld(ctx, 'academy_head_desk');
      this.dutySpot = spot ? { x: spot.x, y: spot.y } : null;
      this.dutyFacing = d?.spot?.facing ?? 0;
      this.dutyUntil = now + (d?.hold ?? 10);
      this.repath = 0;
      return;
    }
    if (this.duty === 'swat') {
      // Группа реагирования: дежурство в Управе — у входа (лицом наружу) или в казарме (сидя). Группа бойца ещё не
      // знает (только заступил) — постоять на месте и спросить снова (иначе все шли к воротам Управы и толпились там).
      const r = ctx.response?.restSpotOf(self) ?? null;
      this.dutySpot = r ? { x: r.x, y: r.y } : { x: self.x, y: self.y };
      this.dutyFacing = r?.face ?? self.facing;
      this.dutySit = r?.sit ?? false;
      this.dutyUntil = now + (r ? RESPONSE.swat.restHold : RESPONSE.swat.restRetry);
      this.repath = 0;
      return;
    }
    if (this.duty === 'hospital') {
      // Медик больницы: место в ординаторской (у стола, у шкафа), иногда — в приёмном покое.
      const spot = ctx.hospital?.hubSpot(self) ?? null;
      this.dutySpot = spot;
      this.dutyFacing = ctx.rng.range(0, Math.PI * 2);
      this.dutyUntil = now + ctx.rng.range(HOSPITAL.hub.hold[0], HOSPITAL.hub.hold[1]);
      if (ctx.rng.chance(0.3)) this.dutyLine = ctx.rng.pick(HOSPITAL.lines.hub);
      this.repath = 0;
      return;
    }
    if (this.duty === 'inspector') {
      // Обход: повара на раздаче, канцелярия с лоялистами, завод ТС, площадь, плац.
      const places: [Vec2 | null, readonly string[]][] = [
        [ctx.economy.dispenserSpot, SECURITY.lines.inspectCook],
        [pick('clerk_desk'), SECURITY.lines.inspectClerk],
        [pick('clerk_desk'), SECURITY.lines.inspectClerk],
        [ctx.supply.shift, SECURITY.lines.inspectCook],
        // Штаб ТС: глава отчитывается инспектору (CwuHqSystem).
        [ctx.cwuHq?.desk ?? null, CWU_HQ.lines.inspect],
        [ctx.cwuHq?.desk ?? null, CWU_HQ.lines.inspect],
        [poiWorld(ctx, 'plaza_center'), SECURITY.lines.inspect],
        [poiWorld(ctx, 'nexus_yard'), SECURITY.lines.inspect],
        // Склад Протектората: сверка описи с запасами (ArsenalSystem).
        [ctx.arsenal?.ledgerSpot ?? null, ARSENAL.lines.inspect],
      ];
      const [p, lines] = ctx.rng.pick(places.filter(([q]) => q)) ?? [null, SECURITY.lines.inspect];
      // Встать рядом, а не на рабочее место повара или фасовщика (у описи склада и у стола главы ТС —
      // прямо у стола: точка «вокруг» может оказаться за стеной, в соседней комнате).
      const ledger = p !== null && (p === ctx.arsenal?.ledgerSpot || p === ctx.cwuHq?.desk);
      const a = p && !ledger ? randomAnchorAround(p, ctx, 2, 4, this.patrolAvoid) : -1;
      this.dutySpot = a >= 0 ? { x: ctx.nav.worldX(a), y: ctx.nav.worldY(a) } : p;
      this.dutyLine = ctx.rng.pick(lines);
      this.dutyUntil = now + ctx.rng.range(D.inspector[0], D.inspector[1]);
    } else if (this.duty === 'warden') {
      // Начальник тюрьмы: сидит подпольщик — допрос у двери его камеры (InsurgencySystem.interrogate);
      // иначе кабинет или обход корпуса и двора (у постов охраны).
      const W = PRISON.warden;
      const pr = ctx.prison;
      const q = pr?.questionCell() ?? null;
      const posts = pr?.posts ?? [];
      if (q) {
        this.dutySpot = { x: q.frontX, y: q.frontY };
        this.dutyFacing = Math.atan2(q.y - q.frontY, q.x - q.frontX);
        this.dutyUntil = now + ctx.rng.range(W.question[0], W.question[1]);
        return;
      }
      const round = posts.length > 0 && ctx.rng.chance(0.5);
      const p = round ? ctx.rng.pick(posts) : pr?.desk ?? null;
      this.dutySpot = p ? { x: p.x, y: p.y } : null;
      if (round) this.dutyLine = ctx.rng.pick(PRISON.lines.warden);
      const T = round ? W.round : W.office;
      this.dutyUntil = now + ctx.rng.range(T[0], T[1]);
    } else if (this.duty === 'officer') {
      // Обход: постовые и ведущие групп — «доложить обстановку».
      const units = ctx.entities.list.filter((o) => {
        const b = o.brain;
        return o !== self && o.alive && b instanceof CpBrain && (b.duty === 'post' || (b.duty === 'squad' && b.lead));
      });
      const u = units.length ? ctx.rng.pick(units) : null;
      this.dutySpot = u ? { x: u.x, y: u.y } : poiWorld(ctx, 'nexus_yard');
      this.dutyLine = ctx.rng.pick(SECURITY.lines.officer);
      this.dutyUntil = now + ctx.rng.range(D.officer[0], D.officer[1]);
    } else {
      // Глава и свободная охрана — у кабинета Коменданта; глава на выходе — у цели выхода.
      const tour = this.duty === 'epu' ? ctx.security?.tourSpot : null;
      const office = poiWorld(ctx, 'nexus_desk');
      this.dutySpot = tour ?? (office ? { x: office.x + ctx.rng.range(-24, 24), y: office.y + ctx.rng.range(18, 40) } : null);
      if (tour) this.dutyLine = ctx.rng.pick(SECURITY.lines.tour);
      this.dutyUntil = now + ctx.rng.range(D.office[0], D.office[1]);
    }
    this.dutyFacing = ctx.rng.range(0, Math.PI * 2);
  }

  update(self: Character, ctx: AiContext, dt: number): void {
    this.self = self;
    this.ctx = ctx;
    this.healCooldown -= dt;
    let cur = this.fsm.current;
    // Бой: гарнизон отстреливается из любого состояния (даже на конвое).
    // Позиционная перестрелка: часовой стреляет очередями и затаивается, а не бьёт без перерыва (дисциплина огня).
    // Затишье снимается, если по нему стреляли, прижали или враг вплотную (WAR.line.garrison.answer).
    if (this.positional()) this.gunner.holdFire = this.duel.update(self, ctx.combat.now) && !this.threatened(self, ctx.combat.now);
    else if (this.gunner.holdFire && this.front >= 0) this.gunner.holdFire = false;
    const engaged = this.gunner.update(self, ctx, dt);
    if (!engaged && (cur === 'patrol' || cur === 'post' || cur === 'guard') && ctx.rng.chance(BARKS.ambientPerSec * dt)) streetBark(self, ctx);
    if (engaged && this.gunner.target) ctx.war.sighted(this.gunner.target);
    const wounded = self.health < self.maxHealth * COMBAT.woundedFraction && !this.holdsWounded();
    if (wounded && cur !== 'retreat' && cur !== 'escort') {
      // Отходит — кого остановил или проверял, отпускает (не стоять им до его возвращения).
      const t = this.target;
      if (t && t.law.handler === self && t.law.phase !== 'cuffed' && t.law.phase !== 'entering' && t.law.phase !== 'jailed') ctx.law.clear(t);
      this.target = null;
      this.fsm.change('retreat');
    }
    else if (engaged && this.gunner.target && CAN_FIGHT.has(cur) && cur !== 'check') {
      // Отпускаем проверяемого — не до него.
      if (this.target && this.target.law.handler === self && this.target.law.phase !== 'cuffed') ctx.law.clear(this.target);
      this.target = null;
      this.fsm.change('fight');
    }
    cur = this.fsm.current;
    // Свой тяжелораненый рядом — оттащить и поднять; лежащий враг в городе — задержать.
    const free = cur !== 'escort' && cur !== 'check' && cur !== 'approach' && cur !== 'formation' && cur !== 'retreat' && cur !== 'scene' && cur !== 'chase' && cur !== 'swat';
    if (free) {
      let busy = this.tactics.rescue(self, ctx, this.gunner, this.mover, dt);
      if (!busy && !this.guardPost && !(engaged && this.gunner.target)) {
        const r = this.tactics.detain(self, ctx, this.mover, dt);
        if (r.cuffed) {
          this.target = r.cuffed;
          this.fsm.change('escort');
        } else busy = r.busy;
      }
      if (busy) {
        this.mover.update(self, ctx, dt);
        if (!this.gunner.look(self, ctx, dt)) faceMovement(self, ctx, dt);
        return;
      }
    }
    cur = this.fsm.current;
    // Не закончил на месте преступления (отвлёкся на бой, проверку) — назад к оцеплению.
    if (this.scene && !this.scene.closed && SCENE_RESUME.has(cur)) this.fsm.change('scene');
    cur = this.fsm.current;
    // Красный код: патрульные — на прочёсывание.
    if ((cur === 'patrol' || cur === 'post' || cur === 'patrol-again') && !this.guardPost && !this.medicStation && this.shouldHunt()) {
      this.fsm.change('hunt');
    }
    cur = this.fsm.current;
    // Патроны на исходе — к окну выдачи склада (патрульный, не на посту и не в строю).
    // Снабжение (склад Протектората): ВС города без табельного или с пустыми подсумками — к окну выдачи
    // склада (из группы и со службы тоже, если нет табельного); часовой КПП в затишье — к пункту
    // боепитания в проходной.
    if (ctx.arsenal?.present && ctx.law.now >= this.resupplyCheck && !this.formation && !this.scene) {
      const A = ctx.arsenal;
      if (this.front >= 0 && this.guardPost && !this.medicStation && !this.rally && cur === 'guard') {
        this.resupplyCheck = ctx.law.now + ARSENAL.kpp.checkEvery;
        const calm = !this.gunner.target && ctx.combat.now - self.lastFired > ARSENAL.kpp.calm;
        if (calm && A.needsPoint(self, this.front)) this.fsm.change('resupply');
      } else if (this.duty === 'jailer' && ctx.prison?.present && cur === 'guard' && !this.rally && !this.raidPost) {
        // Охрана тюрьмы — за патронами в свою оружейную.
        this.resupplyCheck = ctx.law.now + PRISON.armory.checkEvery;
        const calm = !this.gunner.target && ctx.combat.now - self.lastFired > PRISON.armory.calm;
        if (calm && ctx.prison.needsStock(self)) this.fsm.change('resupply');
      } else if (!this.guardPost && !this.medicStation && (cur === 'patrol' || cur === 'post' || cur === 'patrol-again' || cur === 'follow' || cur === 'duty')) {
        this.resupplyCheck = ctx.law.now + ARSENAL.issue.checkEvery;
        const free = cur === 'patrol' || cur === 'post' || cur === 'patrol-again';
        if ((A.needsKit(self) && (free || A.missingKit(self))) || A.shiftCalled(self)) this.fsm.change('resupply');
      }
    }
    cur = this.fsm.current;
    // Нужды (systems/Needs): стражник на городском посту отлучается в лавку рядом — за куревом, едой, перекусом на
    // свои. Не на пограничном КПП, не в тюрьме и охране, не в бою; своя случайность Needs (общая не сдвигается).
    if (ctx.needs?.enabled && ctx.law.now >= this.breakCheck && (cur === 'guard' || cur === 'post')) {
      this.breakCheck = ctx.law.now + NEEDS.cp.breakEvery;
      const calm = !this.gunner.target && !this.target && !this.formation && !this.scene && !this.rally && !this.raidPost && !this.medicStation;
      if (calm && this.front < 0 && !(this.duty && NO_BREAK.has(this.duty)) && ctx.combat.now - self.lastFired > ARSENAL.kpp.calm) {
        const w = ctx.needs.cpBreak(self);
        if (w) {
          this.errand = w;
          this.fsm.change('break');
        }
      }
    }
    cur = this.fsm.current;
    // Казарма (systems/Barracks): увольнительная — с поста в городе или на КПП днём, при зелёном коде, когда тихо, в
    // лавку или кафе; потом назад. Своя случайность Barracks (общая не сдвигается).
    if (ctx.barracks?.enabled && ctx.law.now >= this.leaveCheck && LEAVE_FROM.has(cur)) {
      this.leaveCheck = ctx.law.now + BARRACKS.leave.check;
      const calm = !this.gunner.target && !this.target && !this.formation && !this.scene && !this.rally && !this.raidPost && !this.medicStation;
      if (calm && ctx.combat.now - self.lastFired > ARSENAL.kpp.calm) {
        const s = ctx.barracks.grant(self, this.front);
        if (s) {
          this.leaveShop = s;
          this.fsm.change('leave');
        }
      }
    }
    cur = this.fsm.current;
    if (WATCHING.has(cur)) {
      this.scan -= dt;
      if (this.scan <= 0) {
        this.scan = LAW.scanInterval;
        this.lookAround();
      }
    }
    this.fsm.update(dt);
    this.mover.update(self, ctx, dt);
    const now = this.fsm.current;
    // Цель или тревога (ранили, стреляют рядом) перебивают дежурный взгляд.
    if (this.gunner.look(self, ctx, dt)) return;
    if (this.tactics.face(self, dt)) return;
    // Крик рядом (hearScream): стоящий на дежурстве юнит оборачивается на звук; живой пост — сам (postLife).
    if (WATCHING.has(now) && ctx.law.now < this.alertUntil && self.moveSpeed < 8 && !(now === 'guard' && this.lively)) {
      turnTowards(self, this.alertFace, dt, 3);
      return;
    }
    // В колонне на месте — каждый смотрит в свой сектор.
    if (now === 'follow' && self.moveSpeed < 8 && this.leaderCache) {
      watchSector(self, this.leaderCache, this.colIndex, this.colLast, dt);
      return;
    }
    if (now !== 'check' && now !== 'post' && now !== 'guard' && now !== 'medic' && now !== 'formation' && now !== 'swat' && !(now === 'duty' && this.dutyArrived) && !(now === 'scene' && self.moveSpeed < 8)) faceMovement(self, ctx, dt);
  }

  /** Отправить на место преступления: следователь — осмотр тела, медик — осмотр с блокнотом и простыня, офицер — охрана оцепления. */
  assignScene(s: CrimeScene, role: 'investigate' | 'guard' | 'examine'): void {
    this.scene = s;
    this.sceneRole = role;
    this.sceneSpot = null;
    if (this.target && this.target.law.handler === this.self && this.target.law.phase !== 'cuffed') this.ctx.law.clear(this.target);
    this.target = null;
    this.fsm.change('scene');
  }

  /** Оцепление снято (или своё дело сделано). */
  releaseScene(s: CrimeScene): void {
    if (this.scene !== s) return;
    this.scene = null;
    this.sceneSpot = null;
    if (this.fsm.current === 'scene') this.fsm.change(this.idleState);
  }

  /**
   * Ствол в руках в городе: стрелял недавно — вооружённый враг (огонь, розыск, тревога); нет — тревога
   * патрулям квартала (LAW.armed), сам — приказ «стоять».
   */
  private armedSeen(o: Character): void {
    const { ctx } = this;
    const now = ctx.law.now;
    const A = LAW.armed;
    if (o.hostile || o.faction === 'rebel' || ctx.map.levelAt(o.x, o.y) !== 'city' || ctx.map.zoneAtWorld(o.x, o.y)?.kind === 'checkpoint') return;
    // Стрелял недавно — или ударил кого-то (нож, дубинка, любое оружие в руке): такой же вооружённый враг.
    const shot = now - o.lastFired < A.firedWithin;
    const violent = !!o.weapon && ctx.combat.now - o.lastViolent < A.firedWithin;
    if (shot || violent) {
      o.hostile = true;
      ctx.law.declare(o, 'assault');
      if (shot) this.self.say('Стрельба! Огонь на поражение!', now, 2);
      else this.self.say(phrase(ctx.rng, this.self, SUSPECTS.lines.cpSawHit), now, 2);
      ctx.war.raiseAlarm(o.x, o.y, shot ? 'стрельба в городе' : 'нападение с оружием в городе', false, { kind: shot ? 'gunfire' : 'stabbing', reporter: this.self, suspect: o });
      armedAlarm.set(o, now);
      return;
    }
    if (now - (armedAlarm.get(o) ?? -1e9) < A.alarmEvery) return;
    armedAlarm.set(o, now);
    ctx.war.raiseAlarm(o.x, o.y, 'вооружённый на улице', false, { kind: 'armed', reporter: this.self, suspect: o });
  }

  /** Патрульный в городе услышал чужой выстрел — тревога на место (не чаще LAW.armed.shotAlarmEvery). */
  private listenShots(): void {
    const { self, ctx } = this;
    const A = LAW.armed;
    const now = ctx.law.now;
    if (now - (shotAlarmAt.get(ctx.law) ?? -1e9) < A.shotAlarmEvery || ctx.war.code === 'red' || ctx.map.levelAt(self.x, self.y) !== 'city') return;
    const s = ctx.combat.heardShot(self, A.hear, 0.5);
    const sh = s?.shooter;
    if (!s || !sh || FACTIONS[sh.faction].authority || ctx.map.levelAt(s.x, s.y) !== 'city') return;
    const k = ctx.map.zoneAtWorld(s.x, s.y)?.kind;
    if (k === 'checkpoint' || k === 'outlands' || k === 'wasteland') return;
    shotAlarmAt.set(ctx.law, now);
    self.say('Выстрелы! Проверить!', now, 2);
    ctx.war.raiseAlarm(s.x, s.y, 'выстрелы в квартале', false, { kind: 'shots', reporter: self });
  }

  /** Осмотреться: раненые свои (HELIX), нарушения, иногда — проверка «для порядка». */
  private lookAround(): void {
    const { self, ctx } = this;
    if ((!this.guardPost && (!this.duty || this.duty === 'squad')) || this.duty === 'post') this.listenShots();
    const law = ctx.law;
    const zone = ctx.map.zoneAtWorld(self.x, self.y);
    const atCheckpoint = zone?.kind === 'checkpoint';
    // Техник TECH: сканер в воздухе, пока есть заряд.
    if (cpHas(self, 'drone') && !this.medicStation && !ctx.scanners.of(self) && ctx.map.levelAt(self.x, self.y) === 'city') {
      if (!ctx.scanners.deploy(self)) self.say('Сканер пошёл.', ctx.law.now, 2);
    }
    // Наблюдатель OBS: неотсканированное тело в городе поблизости — идёт сканировать.
    if (cpHas(self, 'investigate') && !this.guardPost) {
      const O = CP_UNITS.obs;
      const c = ctx.combat.corpses.find(
        (k) => !k.scanned && k.killer && !FACTIONS[k.killer.faction].authority && Math.hypot(k.x - self.x, k.y - self.y) < O.seek && ctx.map.levelAt(k.x, k.y) === 'city',
      );
      if (c) {
        this.corpse = c;
        this.fsm.change('scan');
        return;
      }
    }
    if (cpHas(self, 'medic')) {
      const p = this.findPatient(this.medicStation ? 450 : 260);
      if (p) {
        this.patient = p;
        this.fsm.change('heal');
        return;
      }
    }
    // Комендантский час в квартале: сперва окрик «по домам» (Escalation.warn), останавливают — только упрямых.
    const warns = ctx.escalation.curfewOn && this.checksPeople && ctx.war.code !== 'red';
    for (const o of ctx.entities.near(self.x, self.y, VISION.npcRange, near)) {
      // Больного на койке не проверяют (преступника там охраняет конвоир — HospitalSystem).
      if (o === self || o.inBed) continue;
      const v = law.observe(self, o);
      if (!v) {
        if (warns && this.watches(o, atCheckpoint) && !ctx.combat.threat(self, o)) ctx.escalation.warn(self, o);
        continue;
      }
      if (v === 'rebel') ctx.war.sighted(o);
      if (v === 'weapon') this.armedSeen(o);
      if (v === 'fight') ctx.radio?.brawl(self, o);
      // Вооружённого врага берёт на себя бой (Gunner), остальных — задерживаем.
      if (ctx.combat.threat(self, o)) continue;
      // Часовой не уходит с поста ради беготни по городу; постовой RCT — только рядом с постом.
      if (!this.watches(o, atCheckpoint)) continue;
      // Командование, охрана и кладовщик за нарушителями не бегают — это работа PCU.
      if ((this.duty && STAFF.has(this.duty) && this.duty !== 'officer') || this.duty === 'qm' || this.duty === 'convoy') continue;
      this.engage(o, v);
      return;
    }
    // Опознание по ориентировке: похожий на известного преступника — остановить и проверить, даже если сейчас
    // ничего не нарушает (нож спрятан, в руках пусто). Только у тех, кто проверяет (и при красном коде тоже).
    if (ctx.suspects.enabled && this.checksPeople) {
      for (const o of ctx.entities.near(self.x, self.y, VISION.npcRange, nearSuspect)) {
        if (o === self || !law.checkable(o) || !law.canSee(self, o) || !this.watches(o, atCheckpoint)) continue;
        if (ctx.combat.threat(self, o)) continue;
        if (this.recognizeSuspect(o)) return;
      }
    }
    if (ctx.war.code === 'red' || this.medicStation) return;
    // Плановые проверки документов — работа PCU (и следователей), не командования и не охраны. Юнит с постом проверяет только у
    // поста: идущий на пост через город (часовой КПП после повышения) по дороге документы не спрашивает.
    if (!this.checksPeople) return;
    if (this.guardPost && !atCheckpoint && dist(this.guardPost.x, this.guardPost.y, self.x, self.y) > SECURITY.postReach) return;
    // Едет на вызов по рации — не до плановых проверок.
    if (this.call && this.call.until > ctx.law.now) return;
    for (const o of near) {
      // Работника ТС на раздаче плановой проверкой не дёргают.
      if (o === self || !law.checkable(o) || o === ctx.economy.dispenser) continue;
      // Грузчиков и оружейника склада (с допуском, на службе) плановой проверкой не дёргают.
      if (o.profession === 'loader' || o.profession === 'armorer') continue;
      const inCheckpoint = ctx.map.zoneAtWorld(o.x, o.y)?.kind === 'checkpoint';
      // Блок-пост на стене Верхнего города: на его площади часовые проверяют каждого (одного — не чаще LAW.border.recheck).
      const border = !!self.role?.border && law.atBorder(o);
      if (border && !law.borderDue(o)) continue;
      // Код жёлтый — проверки чаще.
      // Неблагонадёжных проверяют чаще, лоялистов — реже.
      // Квартал на ступени тревоги (Escalation) — проверяют чаще.
      const chance = border ? LAW.border.check : (atCheckpoint && inCheckpoint
        ? LAW.checkpointCheckChance
        : LAW.randomCheckChance * (ctx.war.code === 'yellow' ? LAW.alarmCheckMul : 1) * (hasLoyalty(o) ? loyaltyTier(o).checkMul : 1) * (ctx.routine.night && ctx.war.outdoors(o) ? ROUTINE.night.checkMul : 1)) *
        ctx.escalation.checkMul(o.x, o.y);
      if (ctx.rng.chance(chance) && law.canSee(self, o)) {
        this.engage(o, 'routine');
        return;
      }
    }
  }

  /** Раненый сотрудник Протектората поблизости. */
  findPatient(range: number): Character | null {
    let best: Character | null = null;
    let bestD = range;
    for (const o of this.ctx.entities.near(this.self.x, this.self.y, range, near)) {
      if (o === this.self || !FACTIONS[o.faction].authority || (o.health >= o.maxHealth * 0.75 && o.bleed <= 0)) continue;
      const d = Math.hypot(o.x - this.self.x, o.y - this.self.y);
      if (d < bestD) {
        bestD = d;
        best = o;
      }
    }
    return best;
  }

  engage(o: Character, reason: Parameters<AiContext['law']['order']>[2]): void {
    this.ctx.law.order(this.self, o, reason);
    this.target = o;
    this.fsm.change(o.law.phase === 'fleeing' ? 'chase' : 'approach');
  }

  /** Осматривает ли юнит этого человека: часовой и постовой — только у своего поста (на КПП — всё рядом). */
  private watches(o: Character, atCheckpoint: boolean): boolean {
    return !this.guardPost || atCheckpoint || ((this.duty === 'post' || this.duty === 'sentry' || this.duty === 'jailer') && dist(this.guardPost.x, this.guardPost.y, o.x, o.y) < SECURITY.postReach);
  }

  /** Плановые проверки документов и опознание — работа патрульных и офицера, не командования, охраны, кладовщика и конвоя. */
  get checksPeople(): boolean {
    return !this.medicStation && !((this.duty && STAFF.has(this.duty) && this.duty !== 'officer') || this.duty === 'qm' || this.duty === 'convoy' || this.duty === 'jailer' || this.formation);
  }

  /**
   * Опознание по ориентировке (Suspects.recognize): похож на известного преступника — остановить и проверить
   * (engage 'suspect', реплика с местом преступления). Убийца с оружием в квартале высшей ступени (Escalation) —
   * вооружённый враг сразу, как стрелявший: розыск, тревога, огонь без проверки (Gunner). true — юнит занялся им.
   */
  private recognizeSuspect(o: Character): boolean {
    const { self, ctx } = this;
    const cs = ctx.suspects.recognize(self, o);
    if (!cs) return false;
    const now = ctx.law.now;
    const R = SUSPECTS.recognize;
    if (cs.kind === 'murder' && o.weapon && ctx.escalation.tierAt(o.x, o.y) >= R.armedTier) {
      o.hostile = true;
      ctx.law.declare(o, 'murder');
      ctx.war.operatives.add(o);
      self.say(phrase(ctx.rng, self, SUSPECTS.lines.cpSawKill), now, R.sayTime);
      ctx.war.raiseAlarm(o.x, o.y, 'вооружённый убийца в квартале', false, { kind: 'murder', reporter: self, suspect: o });
      armedAlarm.set(o, now);
      return true;
    }
    this.engage(o, 'suspect');
    const where = whereOf(ctx.map.zones[cs.zone] ?? null);
    self.say(phrase(ctx.rng, self, SUSPECTS.lines.suspect).replace('{where}', where), now, R.sayTime);
    return true;
  }

  /** Цель всё ещё «наша»? */
  ownsTarget(): boolean {
    const t = this.target;
    return !!t && t.alive && t.law.handler === this.self;
  }

  drop(): string {
    this.target = null;
    this.cell = null;
    this.mover.speed = LAW.cpWalkSpeed;
    return this.idleState;
  }

  /** Идти к персонажу, перестраивая путь раз в interval. */
  follow(t: Character, dt: number, interval: number): void {
    this.repath -= dt;
    if (this.repath > 0 && (this.mover.status === 'moving' || this.mover.status === 'pending')) return;
    this.repath = interval;
    const a = this.ctx.nav.nearestWalkable(t.x, t.y, 4);
    if (a >= 0) this.mover.goTo(this.self, this.ctx, a);
  }

  /** Идти в точку (перестраивая путь при неудаче). */
  goToPoint(p: Vec2, dt: number, interval = 2): void {
    this.repath -= dt;
    if (this.repath > 0 && this.mover.status !== 'failed' && this.mover.status !== 'idle') return;
    this.repath = interval;
    const a = this.ctx.nav.nearestWalkable(p.x, p.y, 5);
    if (a >= 0) this.mover.goTo(this.self, this.ctx, a);
  }
}

const PATROL: State<CpBrain> = {
  name: 'patrol',
  enter(b) {
    b.mover.speed = LAW.cpWalkSpeed;
    const { ctx, self } = b;
    // Нужды: маршрут — через ларёк или лавку, если кончилось курево или хочется есть (своя случайность Needs).
    b.errand = ctx.needs?.cpErrand(self) ?? null;
    if (b.errand) {
      const a = ctx.nav.nearestWalkable(b.errand.shop.front.x, b.errand.shop.front.y, 3);
      if (a >= 0) {
        b.mover.goTo(self, ctx, a);
        return;
      }
      b.errand = null;
    }
    // Чаще всего — к узкому месту (там ставят посты), иначе — случайная точка.
    let goal = -1;
    for (let k = 0; k < 12 && goal < 0; k++) {
      const a = randomAnchorAround(self, ctx, LAW.patrolDistance[0], LAW.patrolDistance[1], b.patrolAvoid);
      if (a >= 0 && (ctx.nav.cost[a] > 1 || k > 8)) goal = a;
    }
    if (goal >= 0) b.mover.goTo(self, ctx, goal);
  },
  update(b) {
    const st = b.mover.status;
    const e = b.errand;
    if (e) {
      // У прилавка: купить и дальше по маршруту.
      if (st === 'arrived' || Math.hypot(e.shop.front.x - b.self.x, e.shop.front.y - b.self.y) < 20) {
        b.mover.stop();
        b.errand = null;
        const got = b.ctx.needs?.shop(b.self, e.shop, e.item);
        if (got && got.length && b.ctx.needs!.rng.chance(0.5)) b.self.say(b.ctx.needs!.rng.pick(NEEDS.lines.cpBuy), b.ctx.law.now, 2);
        return 'patrol-again';
      }
      if (st === 'failed' || st === 'idle') {
        b.errand = null;
        return 'patrol-again';
      }
      return;
    }
    if (st === 'arrived') return b.ctx.rng.chance(LAW.postChance) ? 'post' : 'patrol-again';
    if (st === 'failed' || st === 'idle') return 'patrol-again';
  },
  exit(b) {
    b.errand = null;
  },
};

/**
 * Перерыв с поста (systems/Needs): к прилавку лавки или окошку ларька рядом, купить нужное и назад к обязанностям
 * (idleState — на пост). Не дошёл за NEEDS.cp.giveUp с или пути нет (заперто, затор) — назад ни с чем.
 */
const BREAK: State<CpBrain> = {
  name: 'break',
  enter(b) {
    b.mover.speed = LAW.cpWalkSpeed;
    b.breakUntil = b.ctx.law.now + NEEDS.cp.giveUp;
    const e = b.errand;
    const a = e ? b.ctx.nav.nearestWalkable(e.shop.front.x, e.shop.front.y, 3) : -1;
    if (a >= 0) b.mover.goTo(b.self, b.ctx, a);
    else b.errand = null;
  },
  update(b) {
    const e = b.errand;
    if (!e || b.ctx.law.now > b.breakUntil) return b.idleState;
    const st = b.mover.status;
    if (st === 'arrived' || Math.hypot(e.shop.front.x - b.self.x, e.shop.front.y - b.self.y) < 20) {
      b.mover.stop();
      const got = b.ctx.needs?.shop(b.self, e.shop, e.item);
      if (got && got.length && b.ctx.needs!.rng.chance(0.5)) b.self.say(b.ctx.needs!.rng.pick(NEEDS.lines.cpBuy), b.ctx.law.now, 2);
      return b.idleState;
    }
    // Без повторных поисков пути каждый тик: не вышло — назад на пост.
    if (st === 'failed' || st === 'idle') return b.idleState;
  },
  exit(b) {
    b.errand = null;
  },
};

/** Из каких состояний отпускают в увольнительную (должность проверяет Barracks.grant). */
const LEAVE_FROM = new Set(['guard', 'post', 'duty', 'medic', 'patrol']);

/**
 * Увольнительная (systems/Barracks): к прилавку лавки или кафе, купить (Barracks.spend: перекусить, газета, курево),
 * постоять у прилавка BARRACKS.leave.linger с — и назад к обязанностям (idleState). Тревога, жёлтый код, вечер, не
 * дошёл за giveUp с, нет пути — назад сразу.
 */
const LEAVE: State<CpBrain> = {
  name: 'leave',
  enter(b) {
    b.mover.speed = LAW.cpWalkSpeed;
    b.leaveUntil = b.ctx.law.now + BARRACKS.leave.giveUp;
    b.leaveAt = false;
    const s = b.leaveShop;
    const a = s ? b.ctx.nav.nearestWalkable(s.front.x, s.front.y, 3) : -1;
    if (a >= 0) b.mover.goTo(b.self, b.ctx, a);
    else b.leaveShop = null;
  },
  update(b) {
    const s = b.leaveShop;
    const R = b.ctx.barracks;
    const now = b.ctx.law.now;
    if (!s || !R || !R.calm() || now > b.leaveUntil) return b.idleState;
    if (b.leaveAt) {
      faceTowards(b.self, s.front.x, s.front.y, 1 / 60);
      return;
    }
    const st = b.mover.status;
    if (st === 'arrived' || Math.hypot(s.front.x - b.self.x, s.front.y - b.self.y) < 20) {
      b.mover.stop();
      const got = R.spend(b.self, s);
      if (got.length && R.rng.chance(0.5)) b.self.say(R.rng.pick(BARRACKS.lines.shop), now, 2);
      b.leaveAt = true;
      const L = BARRACKS.leave.linger;
      b.leaveUntil = now + R.rng.range(L[0], L[1]);
      return;
    }
    if (st === 'failed' || st === 'idle') return b.idleState;
  },
  exit(b) {
    const R = b.ctx.barracks;
    // Ушёл раньше срока (тревога, вечер, не дошёл) — прервано; отстоял у прилавка — вернулся.
    R?.back(b.self, !(b.leaveAt && b.ctx.law.now > b.leaveUntil));
    if (b.leaveAt && R && R.rng.chance(0.3)) b.self.say(R.rng.pick(BARRACKS.lines.back), b.ctx.law.now, 2);
    b.leaveShop = null;
    b.leaveAt = false;
  },
};

/** Технический переход «патруль → снова патруль» (перезапуск enter). */
const PATROL_AGAIN: State<CpBrain> = {
  name: 'patrol-again',
  update: () => 'patrol',
};

const POST: State<CpBrain> = {
  name: 'post',
  enter(b) {
    b.mover.stop();
    b.postLeft = b.ctx.rng.range(LAW.postTime[0], LAW.postTime[1]);
    b.postFacing = b.ctx.rng.range(0, Math.PI * 2);
  },
  update(b, dt) {
    b.postLeft -= dt;
    // Осматривается по сторонам.
    if (b.ctx.rng.chance(dt * 0.4)) b.postFacing = b.ctx.rng.range(0, Math.PI * 2);
    turnTowards(b.self, b.postFacing, dt, 2);
    if (b.postLeft <= 0) return 'patrol';
  },
};

/**
 * Пополнение боекомплекта на складе Протектората: к окну выдачи, постоять issue.every с — кладовщик
 * выдаёт (или отказывает: пусто, закрыто, кладовщика нет). Не дошёл за issue.giveUp с — бросает.
 */
const RESUPPLY: State<CpBrain> = {
  name: 'resupply',
  enter(b) {
    b.mover.speed = LAW.cpWalkSpeed;
    b.resupplyWait = 0;
    b.resupplyUntil = b.ctx.law.now + ARSENAL.issue.giveUp;
    pickSupply(b);
    const w = resupplySpot(b);
    const a = w ? b.ctx.nav.nearestWalkable(w.x, w.y, 3) : -1;
    if (a >= 0) b.mover.goTo(b.self, b.ctx, a);
    // Часовой — бегом (пост пустует), остальные шагом.
    if (b.front >= 0) b.mover.speed = LAW.cpRunSpeed;
  },
  update(b, dt) {
    const A = b.ctx.arsenal;
    const w = resupplySpot(b);
    if (!w || b.ctx.law.now > b.resupplyUntil) return b.idleState;
    const reach = b.resupplyPoint ? ARSENAL.kpp.reach : ARSENAL.issue.reach;
    if (dist(b.self.x, b.self.y, w.x, w.y) < reach) {
      b.mover.stop();
      const look = b.resupplyPoint ? w : A.desk;
      if (look) turnTowards(b.self, Math.atan2(look.y - b.self.y, look.x - b.self.x), dt, 3);
      b.resupplyWait += dt;
      if (b.resupplyWait < ARSENAL.issue.every) return;
      if (b.resupplyPoint) {
        const why = A.drawAt(b.self, b.resupplyPoint);
        b.self.say(why ?? b.ctx.rng.pick(ARSENAL.lines.point), b.ctx.law.now, 2);
      } else {
        // Кладовщик отошёл (приёмка борта) — ждать у окна, а не уходить ни с чем.
        if (A.present && !A.closed && !A.quartermaster) {
          b.resupplyWait = 0;
          return;
        }
        const why = A.issue(b.self);
        if (why) b.self.say(b.ctx.rng.pick(ARSENAL.lines.refused), b.ctx.law.now, 2);
        else {
          // Табельное — в руки, на улице ВС всё равно возьмёт дубинку, если не бой.
          const gun = b.ctx.combat.bestWeapon(b.self, 200);
          if (gun) b.ctx.combat.equip(b.self, gun);
        }
      }
      return b.idleState;
    }
    if (b.mover.status === 'failed' || b.mover.status === 'idle') {
      const a = b.ctx.nav.nearestWalkable(w.x, w.y, 3);
      if (a >= 0) b.mover.goTo(b.self, b.ctx, a);
    }
  },
  exit(b) {
    b.mover.speed = LAW.cpWalkSpeed;
  },
};

/**
 * Куда за снабжением: часовому КПП — к пункту боепитания в проходной; ВС города — вызвали на смену или
 * нет табельного — к окну склада, мало патронов — к ближайшему из окна и пункта Управы.
 */
function pickSupply(b: CpBrain): void {
  const A = b.ctx.arsenal;
  b.resupplyPoint = null;
  b.resupplyAt = null;
  if (b.front >= 0) {
    b.resupplyPoint = A.pointOf(b.front);
    b.resupplyAt = b.resupplyPoint;
    return;
  }
  if (b.duty === 'jailer' && b.ctx.prison?.present) {
    b.resupplyPoint = b.ctx.prison.stock;
    b.resupplyAt = b.ctx.prison.armorySpot;
    return;
  }
  const s = A.shiftCalled(b.self) ? null : A.supplyFor(b.self);
  b.resupplyPoint = s?.point ?? null;
  b.resupplyAt = s?.spot ?? A.window;
}

function resupplySpot(b: CpBrain): Vec2 | null {
  return b.resupplyAt;
}


/** Пост далеко (подкрепление с ГЭС) — к нему бегом. */
/** Где стоять часовому: на рейде — у лагеря, иначе — на своём посту. */
function postOf(b: CpBrain): Vec2 {
  return b.rally ?? b.raidPost ?? b.guardPost!;
}

function guardSpeed(b: CpBrain): number {
  const p = postOf(b);
  return dist(b.self.x, b.self.y, p.x, p.y) > LAW.cpRunToPost ? LAW.cpRunSpeed : LAW.cpWalkSpeed;
}

const GUARD: State<CpBrain> = {
  name: 'guard',
  enter(b) {
    b.mover.speed = guardSpeed(b);
    b.sentrySpot = null;
    b.sentryLeft = b.ctx.rng.range(ARSENAL.sentry.stay[0], ARSENAL.sentry.stay[1]);
    const p = postOf(b);
    const a = b.ctx.nav.nearestWalkable(p.x, p.y, 3);
    if (a >= 0) b.mover.goTo(b.self, b.ctx, a);
  },
  update(b, dt) {
    if ((b.duty === 'sentry' || b.duty === 'jailer') && !b.raidPost && !b.rally) return sentry(b, dt);
    if (b.lively && !b.raidPost && !b.rally) return postLife(b, dt);
    const p = postOf(b);
    if (b.mover.status === 'arrived' || dist(b.self.x, b.self.y, p.x, p.y) < LAW.postArrive) {
      b.mover.stop();
      turnTowards(b.self, b.rally ? b.rallyFacing : b.guardFacing, dt, 3);
    } else {
      b.mover.speed = guardSpeed(b);
      if (b.mover.status === 'failed' || b.mover.status === 'idle') {
        const a = b.ctx.nav.nearestWalkable(p.x, p.y, 3);
        if (a >= 0) b.mover.goTo(b.self, b.ctx, a);
      }
    }
  },
};

/**
 * Охрана склада и тюрьмы: на посту постоять, потом обход — пара шагов вокруг поста (не у дверей и
 * проёма), осмотреться, иногда обронить реплику — и назад. Проходящих пропускает (Mover отводит в сторону).
 */
function sentry(b: CpBrain, dt: number): void {
  const jail = b.duty === 'jailer';
  const S = jail ? PRISON.sentry : ARSENAL.sentry;
  const post = b.guardPost!;
  const to = b.sentrySpot ?? post;
  const far = dist(b.self.x, b.self.y, post.x, post.y) > LAW.cpRunToPost;
  if (b.mover.status === 'arrived' || dist(b.self.x, b.self.y, to.x, to.y) < LAW.postArrive) {
    b.mover.stop();
    b.sentryLeft -= dt;
    if (b.sentrySpot) {
      if (b.ctx.rng.chance(dt * 0.6)) b.postFacing = b.ctx.rng.range(0, Math.PI * 2);
      turnTowards(b.self, b.postFacing, dt, 2.5);
    } else turnTowards(b.self, b.guardFacing, dt, 3);
    if (b.sentryLeft > 0) return;
    if (b.sentrySpot) {
      b.sentrySpot = null;
      b.sentryLeft = b.ctx.rng.range(S.stay[0], S.stay[1]);
    } else {
      b.sentrySpot = jail ? b.ctx.prison.sentrySpot(post) : b.ctx.arsenal.sentrySpot(post);
      b.sentryLeft = b.ctx.rng.range(S.beat[0], S.beat[1]);
      b.postFacing = b.ctx.rng.range(0, Math.PI * 2);
      if (b.sentrySpot && b.ctx.rng.chance(S.talk)) b.self.say(b.ctx.rng.pick(jail ? PRISON.lines.sentry : ARSENAL.lines.sentry), b.ctx.law.now, 2.5);
    }
    const next = b.sentrySpot ?? post;
    const a = b.ctx.nav.nearestWalkable(next.x, next.y, 2);
    if (a >= 0) b.mover.goTo(b.self, b.ctx, a);
    return;
  }
  b.mover.speed = far ? LAW.cpRunSpeed : LAW.cpWalkSpeed * S.speed;
  if (b.mover.status === 'failed' || b.mover.status === 'idle') {
    // Не дойти до точки обхода — назад на пост.
    if (b.mover.status === 'failed') b.sentrySpot = null;
    const q = b.sentrySpot ?? post;
    const a = b.ctx.nav.nearestWalkable(q.x, q.y, 3);
    if (a >= 0) b.mover.goTo(b.self, b.ctx, a);
  }
}

/**
 * Живой пост (SECURITY.post): на посту не статуя — осматривается, провожает взглядом прохожих и окликает их,
 * делает пару шагов обхода, переговаривается с напарником по соседнему посту, докладывает по рации,
 * оборачивается на выстрелы. Нарушителей у поста по-прежнему задерживает (lookAround).
 */
function postLife(b: CpBrain, dt: number): void {
  const P = SECURITY.post;
  const L = SECURITY.lines;
  const { self, ctx } = b;
  const rng = ctx.rng;
  const now = ctx.law.now;
  const post = b.guardPost!;
  // Выстрелы рядом — поворот на звук и окрик.
  if (now >= b.alertUntil) {
    const shot = ctx.combat.heardShot(self, P.hear, 0.3);
    if (shot?.shooter && !FACTIONS[shot.shooter.faction].authority) {
      b.alertUntil = now + P.alertTime;
      b.alertFace = Math.atan2(shot.y - self.y, shot.x - self.x);
      self.say(rng.pick(L.postShots), now, 2);
      if (b.postMode === 'chat') endChat(b);
    }
  }
  const to = b.postSpot ?? post;
  const far = dist(self.x, self.y, post.x, post.y) > LAW.cpRunToPost;
  if (dist(self.x, self.y, to.x, to.y) > LAW.postArrive) {
    b.mover.speed = far ? LAW.cpRunSpeed : b.postSpot ? LAW.cpWalkSpeed * P.speed : LAW.cpWalkSpeed;
    if (b.mover.status === 'failed') b.postSpot = null;
    if (b.mover.status === 'failed' || b.mover.status === 'idle' || b.mover.status === 'arrived') {
      const q = b.postSpot ?? post;
      const a = ctx.nav.nearestWalkable(q.x, q.y, 3);
      if (a >= 0) b.mover.goTo(self, ctx, a);
    }
    faceMovement(self, ctx, dt);
    return;
  }
  b.mover.stop();
  if (now < b.alertUntil) {
    turnTowards(self, b.alertFace, dt, 5);
    return;
  }
  b.postT -= dt;
  // Разговор с напарником: реплики по очереди, лицом друг к другу.
  if (b.postMode === 'chat') {
    const o = b.postPartner;
    const ob = o?.brain;
    if (!o || !o.alive || !(ob instanceof CpBrain) || ob.postPartner !== self || ob.fsm.current !== 'guard' || (b.postT <= 0 && ctx.talk.mayLeave(self, now + b.postT))) {
      endChat(b);
      return;
    }
    turnTowards(self, Math.atan2(o.y - self.y, o.x - self.x), dt, 4);
    // Беседу ведёт Talk (вызовы по рации, потери, смена, обстановка); тема кончилась — ещё одна, не больше двух.
    if (b.postTalk >= 0 && now >= b.postNext && !ctx.talk.busy(self)) {
      if (b.postStep >= 2 || !ctx.talk.converse(self, o, 'post')) {
        endChat(b);
        return;
      }
      b.postStep++;
      b.postNext = now + 2.5;
    }
    return;
  }
  // Взгляд гуляет вокруг направления поста; прохожего рядом — провожает и иногда окликает.
  b.postLook -= dt;
  if (b.postLook <= 0) {
    b.postLook = rng.range(P.look[0], P.look[1]);
    b.postFace = b.guardFacing + rng.range(-P.sway, P.sway);
  }
  let face = b.postSpot ? b.postFace + rng.range(-0.02, 0.02) : b.postFace;
  let passer: Character | null = null;
  let pd: number = P.watch;
  const myCommand = cpUnit(self.rank).command;
  for (const o of ctx.entities.near(self.x, self.y, P.watch, near)) {
    // Офицер рядом — честь (не чаще раза в saluteEvery с).
    if (o !== self && o.alive && o.faction === 'cp' && now >= self.saluteUntil + P.saluteEvery && cpUnit(o.rank).command > myCommand && dist(self.x, self.y, o.x, o.y) < P.saluteDist) self.saluteUntil = now + P.saluteTime;
    if (o === self || !o.alive || o.moveSpeed < 20 || FACTIONS[o.faction].authority) continue;
    const d = dist(self.x, self.y, o.x, o.y);
    if (d < pd) {
      pd = d;
      passer = o;
    }
  }
  if (passer) {
    face = Math.atan2(passer.y - self.y, passer.x - self.x);
    if (now - b.greetAt > P.greetEvery && rng.chance(P.greetChance * dt * 2)) {
      b.greetAt = now;
      self.say(rng.pick(L.postGreet), now, 2.5);
      if (!passer.isPlayer && rng.chance(P.answerChance)) passer.say(rng.pick(L.postAnswer), now + 0.8, 2);
    }
  }
  turnTowards(self, face, dt, passer ? 3 : 1.6);
  if (b.postT > 0) return;
  // Следующее занятие на посту.
  if (b.postSpot) {
    b.postSpot = null;
    b.postMode = 'stand';
    b.postT = rng.range(P.stand[0], P.stand[1]);
    return;
  }
  const roll = rng.next();
  if (roll < P.beatChance) {
    const a = randomAnchorAround(post, ctx, 1, rng.int(P.beat[0], P.beat[1]), NO_AVOID);
    if (a >= 0 && ctx.map.zoneAtWorld(ctx.nav.worldX(a), ctx.nav.worldY(a))?.id === ctx.map.zoneAtWorld(post.x, post.y)?.id) {
      b.postSpot = { x: ctx.nav.worldX(a), y: ctx.nav.worldY(a) };
      b.postMode = 'beat';
      b.postT = rng.range(P.beatStay[0], P.beatStay[1]);
      b.postFace = rng.range(0, Math.PI * 2);
      return;
    }
  } else if (roll < P.beatChance + P.chatChance) {
    for (const o of ctx.entities.near(self.x, self.y, P.chatRange, near)) {
      const ob = o.brain;
      if (o === self || !o.alive || !(ob instanceof CpBrain) || !ob.lively || ob.postMode !== 'stand' || ob.fsm.current !== 'guard' || now < ob.alertUntil) continue;
      if (dist(self.x, self.y, o.x, o.y) > P.chatRange) continue;
      const t = rng.range(P.chat[0], P.chat[1]);
      b.postMode = ob.postMode = 'chat';
      b.postPartner = o;
      ob.postPartner = self;
      b.postT = ob.postT = t;
      b.postTalk = 0;
      ob.postTalk = -1;
      b.postStep = 0;
      b.postNext = now + 0.5;
      return;
    }
  } else if (roll < P.beatChance + P.chatChance + P.radioChance) {
    // Доклад по рации — с ответом Надзора; эфир занят — сам себе под нос.
    if (!ctx.radio?.checkIn(self)) self.say(rng.pick(L.postRadio), now, 3);
  } else if (rng.chance(0.15)) self.say(rng.pick(L.postBored), now, 2);
  b.postMode = 'stand';
  b.postT = rng.range(P.stand[0], P.stand[1]);
}

/** Разговор на посту окончен (у обоих). */
function endChat(b: CpBrain): void {
  b.ctx.talk.stop(b.self);
  const o = b.postPartner;
  const ob = o?.brain;
  if (ob instanceof CpBrain && ob.postPartner === b.self) {
    ob.postPartner = null;
    if (ob.postMode === 'chat') ob.postMode = 'stand';
    ob.postT = b.ctx.rng.range(SECURITY.post.stand[0], SECURITY.post.stand[1]);
  }
  b.postPartner = null;
  b.postMode = 'stand';
  b.postT = b.ctx.rng.range(SECURITY.post.stand[0], SECURITY.post.stand[1]);
}

/**
 * Конвой склада: шаг за шагом по приказам ArsenalSystem.convoyStep — к ячейке за ящиком, на крыльцо,
 * колонной за ведущим к пункту боепитания, сдать ящик. Бой — из этого состояния (ящик падает на землю).
 */
const CONVOY: State<CpBrain> = {
  name: 'convoy',
  enter(b) {
    b.mover.speed = LAW.cpWalkSpeed;
    b.convoyGoal = null;
    b.repath = 0;
  },
  update(b, dt) {
    const o = b.ctx.arsenal?.convoyStep(b.self);
    if (!o) return b.duty === 'convoy' && b.ctx.arsenal?.convoyOf(b.self) ? undefined : b.idleState;
    if (o.follow) {
      b.convoyGoal = null;
      if (!followColumn(b.self, b.ctx, b.mover, o.follow, o.k ?? 1, dt, b.column)) watchSector(b.self, o.follow, o.k ?? 1, false, dt);
      return;
    }
    if (!o.to) {
      b.mover.stop();
      b.convoyGoal = null;
      if (o.face) turnTowards(b.self, Math.atan2(o.face.y - b.self.y, o.face.x - b.self.x), dt, 3);
      return;
    }
    b.mover.speed = LAW.cpWalkSpeed * ARSENAL.convoy.speed;
    const g = b.convoyGoal;
    const st = b.mover.status;
    if (!g || Math.hypot(g.x - o.to.x, g.y - o.to.y) > 16 || st === 'failed' || st === 'idle' || st === 'arrived') {
      b.repath -= dt;
      if (g && Math.hypot(g.x - o.to.x, g.y - o.to.y) <= 16 && b.repath > 0) return;
      b.repath = 1;
      b.convoyGoal = { x: o.to.x, y: o.to.y };
      const a = b.ctx.nav.nearestWalkable(o.to.x, o.to.y, 3);
      if (a >= 0) b.mover.goTo(b.self, b.ctx, a);
    }
  },
  exit(b) {
    b.mover.speed = LAW.cpWalkSpeed;
    b.convoyGoal = null;
  },
};

const APPROACH: State<CpBrain> = {
  name: 'approach',
  enter(b) {
    b.mover.speed = LAW.cpWalkSpeed * 1.15;
    b.repath = 0;
    b.lostTime = 0;
  },
  update(b, dt) {
    if (!b.ownsTarget()) return b.drop();
    const t = b.target!;
    if (t.law.phase === 'fleeing') return 'chase';
    const d = dist(b.self.x, b.self.y, t.x, t.y);
    if (d < LAW.talkDistance) {
      b.ctx.law.beginCheck(b.self, t);
      return 'check';
    }
    // Далеко ушёл из виду — бросаем (он не бежал, просто разминулись).
    if (!canSeeCircle(b.ctx.map, b.self.x, b.self.y, t.x, t.y, t.radius)) {
      b.lostTime += dt;
      if (b.lostTime > LAW.chaseLoseTime) {
        b.ctx.law.clear(t);
        return b.drop();
      }
    } else b.lostTime = 0;
    b.follow(t, dt, 0.6);
  },
};

const CHECK: State<CpBrain> = {
  name: 'check',
  enter(b) {
    b.mover.stop();
  },
  update(b, dt) {
    if (!b.ownsTarget()) return b.drop();
    const t = b.target!;
    faceTowards(b.self, t.x, t.y, dt);
    if (t.law.phase === 'fleeing') return 'chase';
    if (dist(b.self.x, b.self.y, t.x, t.y) > LAW.talkDistance * 2) {
      // Игрок отошёл во время проверки — это неподчинение.
      b.ctx.law.startFlee(t);
      return 'chase';
    }
    if (b.fsm.time < LAW.checkTime * (cpHas(b.self, 'investigate') ? LAW.juryCheckMul : 1)) return;
    const verdict = b.ctx.law.judge(t);
    b.ctx.law.apply(b.self, t, verdict);
    return verdict.kind === 'arrest' ? 'escort' : b.drop();
  },
};

const CHASE: State<CpBrain> = {
  name: 'chase',
  enter(b) {
    b.mover.speed = LAW.cpRunSpeed;
    b.repath = 0;
    b.lostTime = 0;
  },
  update(b, dt) {
    if (!b.ownsTarget()) return b.drop();
    const t = b.target!;
    if (t.law.phase !== 'fleeing') return t.law.phase === 'cuffed' ? 'escort' : b.drop();
    if (dist(b.self.x, b.self.y, t.x, t.y) < LAW.catchDistance) {
      b.ctx.law.arrest(b.self, t, 'resisting');
      return 'escort';
    }
    if (canSeeCircle(b.ctx.map, b.self.x, b.self.y, t.x, t.y, t.radius)) b.lostTime = 0;
    else {
      b.lostTime += dt;
      if (b.lostTime > LAW.chaseLoseTime) {
        b.ctx.law.lost(t);
        return b.drop();
      }
    }
    b.follow(t, dt, 0.4);
  },
};

/** Конвой: ведёт задержанного к свободной камере, заводит, возвращается к службе. */
const ESCORT: State<CpBrain> = {
  name: 'escort',
  enter(b) {
    b.mover.speed = LAW.cpWalkSpeed;
    const t = b.target;
    if (!t) return;
    const law = b.ctx.law;
    const cell = law.freeCell(b.self.x, b.self.y, t);
    if (!cell) {
      law.releaseNoCell(b.self, t);
      b.target = null;
      return;
    }
    b.cell = cell;
    law.reserve(cell, t);
    // В тюрьму — сперва в приёмную: снимок, отпечатки, обыск.
    const P = b.ctx.prison;
    b.intakeStage = cell.prison && P?.needsIntake(t) ? 'go' : 'done';
    b.intakeT = 0;
    b.intakeWait = 0;
    const spot = b.intakeStage === 'go' ? P.intakeSpot : null;
    const a = spot ? b.ctx.nav.nearestWalkable(spot.x, spot.y, 2) : law.frontAnchor(cell);
    if (a >= 0) b.mover.goTo(b.self, b.ctx, a);
  },
  update(b, dt) {
    const t = b.target;
    const cell = b.cell;
    if (!t || !cell) return b.drop();
    const phase = t.law.phase;
    if (phase === 'jailed') return b.drop();
    if (phase !== 'cuffed' && phase !== 'entering') {
      b.ctx.law.unreserve(cell, t);
      return b.drop();
    }
    if (phase === 'entering') {
      faceTowards(b.self, cell.x, cell.y, dt);
      if (b.fsm.time > 25) return b.drop();
      return;
    }
    if (b.intakeStage === 'go' && intakeStep(b, t, cell, dt)) return;
    const st = b.mover.status;
    const atFront = dist(b.self.x, b.self.y, cell.frontX, cell.frontY) < 30;
    if ((st === 'arrived' || atFront) && dist(b.self.x, b.self.y, t.x, t.y) < 90) {
      b.ctx.law.putInCell(t, cell);
      return;
    }
    // Задержанный отстал (затор, толпа) — ждём его, не уходя через полгорода вперёд.
    if (!atFront && dist(b.self.x, b.self.y, t.x, t.y) > LAW.escortWait) {
      if (st === 'moving' || st === 'pending') b.mover.stop();
      faceTowards(b.self, t.x, t.y, dt);
      return;
    }
    if (st === 'arrived' || st === 'failed' || st === 'idle') {
      // Ждём, пока задержанный подтянется, и перестраиваем путь при неудаче.
      if (!atFront) {
        const a = b.ctx.law.frontAnchor(cell);
        if (a >= 0) b.mover.goTo(b.self, b.ctx, a);
      }
    }
  },
};

/**
 * Приёмка в тюрьме: к стойке приёмной, задержанный рядом — PRISON.intake.time с оформления (снимок,
 * отпечатки, обыск — изъятое в комнату улик), потом к камере. Задержанный отстал — ждать; у приёмной
 * (ближе near px) не вышло за giveUp с — сразу в камеру. true — шаг занят приёмкой.
 */
function intakeStep(b: CpBrain, t: Character, cell: Cell, dt: number): boolean {
  const P = b.ctx.prison;
  const I = PRISON.intake;
  const spot = P.intakeSpot;
  const toCell = () => {
    b.intakeStage = 'done';
    const a = b.ctx.law.frontAnchor(cell);
    if (a >= 0) b.mover.goTo(b.self, b.ctx, a);
    return false;
  };
  if (!spot || !P.needsIntake(t)) return toCell();
  const d = dist(b.self.x, b.self.y, spot.x, spot.y);
  // У приёмной застряли (толпа, дверь) — не дольше giveUp с, потом сразу в камеру.
  if (d < I.near && (b.intakeWait += dt) > I.giveUp) return toCell();
  const at = d < I.reach;
  const close = dist(b.self.x, b.self.y, t.x, t.y) < I.follow;
  if (at && close) {
    b.mover.stop();
    const c = P.counter[0];
    if (c) faceTowards(b.self, c.x, c.y, dt);
    b.intakeT += dt;
    if (b.intakeT >= I.time) {
      P.intake(t, b.self);
      return toCell();
    }
    return true;
  }
  // Задержанный отстал — ждём.
  if (!close && dist(b.self.x, b.self.y, t.x, t.y) > LAW.escortWait) {
    const st = b.mover.status;
    if (st === 'moving' || st === 'pending') b.mover.stop();
    faceTowards(b.self, t.x, t.y, dt);
    return true;
  }
  const st = b.mover.status;
  if (!at && (st === 'arrived' || st === 'failed' || st === 'idle')) {
    const a = b.ctx.nav.nearestWalkable(spot.x, spot.y, 2);
    if (a >= 0) b.mover.goTo(b.self, b.ctx, a);
  }
  return true;
}

/**
 * Бой: из укрытия (ai/Tactics — за углом выглядывает на очередь, за блоком сидит), не отходя
 * далеко от поста или места, где начался бой; укрытия нет — стоит (часовой — на посту) и стреляет.
 */
const FIGHT: State<CpBrain> = {
  name: 'fight',
  enter(b) {
    b.mover.stop();
    b.fightHome = { x: b.self.x, y: b.self.y };
  },
  update(b, dt) {
    if (!b.gunner.target) {
      // Часовой КПП потерял стрелка из виду (залёг в траншею, ушёл за блок) — ещё немного давит огнём по месту,
      // где его видел: пули прижимают, высунуться труднее (WAR.line.garrison). С поста не уходит.
      if (b.front >= 0 && b.guardPost && !b.duel.cooling(b.ctx.combat.now) && b.ctx.combat.now - b.gunner.lastSeenAt.t < WAR.line.garrison.suppressFor) {
        b.mover.stop();
        b.tactics.suppressive(b.self, b.ctx, b.gunner, dt);
        return;
      }
      return b.idleState;
    }
    const gp = b.guardPost ? postOf(b) : null;
    if (b.tactics.fight(b.self, b.ctx, b.gunner, b.mover, dt, gp ?? b.fightHome, gp ? TACTICS.postLeash : TACTICS.leash)) return;
    // Укрытия рядом нет — умный ВС не стоит посреди улицы, а отходит за угол.
    if (!gp && b.smart && b.withdraw(dt)) return;
    // Отошёл от поста — вернуться на пост (там укрытие).
    if (gp && dist(b.self.x, b.self.y, gp.x, gp.y) > 24) {
      if (b.mover.status !== 'moving' && b.mover.status !== 'pending') {
        const a = b.ctx.nav.nearestWalkable(gp.x, gp.y, 3);
        if (a >= 0) b.mover.goTo(b.self, b.ctx, a);
      }
    } else b.mover.stop();
  },
  exit(b) {
    b.tactics.reset(b.self);
    b.gunner.memory = 3;
  },
};

/** Ранен: отходит в бункер КПП / к медику / к Управе и ждёт лечения. */
const RETREAT: State<CpBrain> = {
  name: 'retreat',
  enter(b) {
    b.mover.speed = LAW.cpRunSpeed * 0.9;
    b.repath = 0;
    const f = b.front >= 0 ? b.ctx.war.fronts[b.front] : null;
    let dest: Vec2 | null = null;
    if (f && f.bunker.length) {
      const a = f.bunker[Math.floor(b.ctx.rng.next() * f.bunker.length)];
      dest = { x: b.ctx.nav.worldX(a), y: b.ctx.nav.worldY(a) };
    } else dest = poiWorld(b.ctx, 'nexus_desk');
    b.retreatTo = dest;
    // Умный отход: в городе — не через весь город к Управе, а в больницу; под огнём — сперва в укрытие.
    b.retreatHospital = false;
    // Гарнизон КПП отходит по-прежнему (в бункер; позиционная война выверена на этом) — умный отход только в городе.
    if (b.smart && b.front < 0) {
      const H = b.ctx.hospital!;
      if (b.front < 0 && H.door && dist(b.self.x, b.self.y, H.door.x, H.door.y) < HOSPITAL.retreat.hospitalMax) {
        b.retreatTo = { x: H.door.x, y: H.door.y };
        b.retreatHospital = true;
      }
      startCover(b);
    }
  },
  update(b, dt) {
    if (b.smart && b.front < 0 && smartRetreat(b, dt)) return;
    if (b.retreatTo && dist(b.self.x, b.self.y, b.retreatTo.x, b.retreatTo.y) > 20) b.goToPoint(b.retreatTo, dt);
    else {
      b.mover.stop();
      // В укрытии — перевязаться своим (аптечка, бинт), если давно не попадали.
      if (b.ctx.combat.now - b.self.lastHurt > COMBAT.selfHealCalm) {
        const kit = b.self.inventory.has('medkit') ? 'medkit' : b.self.inventory.has('bandage') ? 'bandage' : null;
        if (kit && b.ctx.economy.use(b.self, kit)) b.self.say('Перевязываюсь.', b.ctx.law.now, 1.5);
      }
    }
    // Регенерация поднимает до COMBAT.regenCap — возвращаемся чуть ниже, не дожидаясь медика. Идёт в больницу —
    // доходит (ляжет на койку), если только не поправился до HOSPITAL.care.walkInBelow.
    if (b.self.health >= b.self.maxHealth * (b.retreatHospital ? HOSPITAL.care.walkInBelow : COMBAT.regenCap - 0.05)) {
      b.mover.speed = LAW.cpWalkSpeed;
      return b.idleState;
    }
  },
  exit(b) {
    b.mover.extraCost = undefined;
    b.retreatPhase = 'go';
    b.retreatHospital = false;
  },
};

/** Раненый под огнём: найти укрытие вне линии огня (угол или блок), позвать прикрытие; угрозы нет — сразу к цели. */
function startCover(b: CpBrain): void {
  const threat = b.threatPoint();
  b.retreatPhase = 'go';
  b.hideSpot = null;
  if (!threat) return;
  const R = HOSPITAL.retreat;
  b.retreatThreat = { x: threat.x, y: threat.y, t: b.ctx.combat.now };
  const spot = findCover(b.self, b.ctx, threat, b.self, R.leash, b.ctx.combat.reach(b.self) || 200);
  const at = spot && spot.kind === 'corner' ? { x: b.ctx.nav.worldX(spot.hide), y: b.ctx.nav.worldY(spot.hide) } : retreatSpot(b.self, b.ctx, threat, 40, R.leash);
  if (!at) return;
  b.hideSpot = at;
  b.retreatPhase = 'cover';
  b.retreatCalm = 0;
  b.callCover();
}

/**
 * Умный отход (HOSPITAL.retreat): cover — бегом в укрытие; hold — сидит (sits), перевязывается сам, ждёт тишины
 * calm с; go — в больницу: у дверей ложится на койку (HospitalSystem.walkIn). Снова попали в пути — опять в укрытие.
 * true — шаг занят (иначе — прежний отход к retreatTo).
 */
function smartRetreat(b: CpBrain, dt: number): boolean {
  const { self, ctx } = b;
  const now = ctx.combat.now;
  const R = HOSPITAL.retreat;
  if (b.retreatPhase === 'cover') {
    const to = b.hideSpot;
    if (!to) {
      b.retreatPhase = 'go';
      return false;
    }
    // До самой точки укрытия (за углом в шаге от неё ещё видно) — или пока не скрылся из виду.
    const th = b.retreatThreat;
    const hidden = th !== null && dist(self.x, self.y, to.x, to.y) < 24 && !lineOfSight(ctx.map, th.x, th.y, self.x, self.y);
    if (dist(self.x, self.y, to.x, to.y) > 4 && !hidden) {
      b.mover.speed = LAW.cpRunSpeed * 0.9;
      b.goToPoint(to, dt, 1);
      if (b.mover.status !== 'failed') return true;
    }
    b.retreatPhase = 'hold';
    b.retreatCalm = 0;
  }
  if (b.retreatPhase === 'hold') {
    b.mover.stop();
    // Тихо calm с (не попадали, врага не видно) — дальше в больницу.
    b.retreatCalm = now - self.lastHurt > R.calm && !b.gunner.target ? b.retreatCalm + dt : 0;
    if (b.retreatCalm < R.calm) return true;
    b.retreatPhase = 'go';
    b.mover.speed = LAW.cpWalkSpeed * 1.2;
    // В больницу — в обход места, откуда стреляли (недавно): там может ждать стрелок.
    const th = b.retreatThreat;
    if (th && now - th.t < R.avoidFor) {
      const nav = ctx.nav;
      const r2 = R.avoidRadius * R.avoidRadius;
      b.mover.extraCost = (a: number) => ((nav.worldX(a) - th.x) ** 2 + (nav.worldY(a) - th.y) ** 2 < r2 ? R.avoidCost : 0);
    }
    b.repath = 0;
  }
  // В пути снова ранили — опять в укрытие.
  if (now - self.lastHurt < 0.5 && b.threatPoint()) {
    startCover(b);
    if ((b.retreatPhase as string) === 'cover') return true;
  }
  const H = ctx.hospital;
  const door = H?.door;
  if (door && b.retreatHospital && dist(self.x, self.y, door.x, door.y) < HOSPITAL.care.door) {
    // У больницы: ложится на койку (если есть место); нет — ждёт у входа, как прежде у Управы.
    if (H!.walkIn(self)) return true;
    b.retreatHospital = false;
  }
  return false;
}

/** Медик HELIX на КПП: ждёт в бункере, выходит к раненым. */
const MEDIC: State<CpBrain> = {
  name: 'medic',
  enter(b) {
    b.mover.speed = LAW.cpWalkSpeed;
  },
  update(b, dt) {
    const st = b.medicStation!;
    if (dist(b.self.x, b.self.y, st.x, st.y) > 20) b.goToPoint(st, dt);
    else b.mover.stop();
  },
};

/** Лечение раненого сотрудника: подойти и лечить, пока не поправится. */
const HEAL: State<CpBrain> = {
  name: 'heal',
  enter(b) {
    b.mover.speed = LAW.cpRunSpeed * 0.85;
    b.repath = 0;
  },
  update(b, dt) {
    const p = b.patient;
    if (!p || !p.alive || (p.health >= p.maxHealth * 0.95 && p.bleed <= 0)) {
      b.patient = null;
      b.mover.speed = LAW.cpWalkSpeed;
      return b.idleState;
    }
    if (dist(b.self.x, b.self.y, p.x, p.y) > COMBAT.healRange) {
      b.follow(p, dt, 0.6);
      return;
    }
    b.mover.stop();
    faceTowards(b.self, p.x, p.y, dt);
    if (b.healCooldown <= 0 && b.ctx.combat.heal(p, COMBAT.healAmount)) {
      b.healCooldown = COMBAT.healCooldown;
      b.ctx.relations?.event('help', b.self, p);
      b.self.say(phrase(b.ctx.rng, b.self, LINES.cpMedic), b.ctx.law.now, 1.5);
    }
  },
};

/** Красный код: идти к последней известной позиции прорвавшихся. */
const HUNT: State<CpBrain> = {
  name: 'hunt',
  enter(b) {
    b.mover.speed = LAW.cpWalkSpeed * 1.3;
    b.repath = 0;
  },
  update(b, dt) {
    if (!b.shouldHunt()) {
      b.mover.speed = LAW.cpWalkSpeed;
      return b.idleState;
    }
    // По вызову рации — к месту происшествия (срочный — бегом), иначе — к ближайшему известному.
    const call = b.activeCall();
    b.mover.speed = call?.urgent ? LAW.cpRunSpeed : LAW.cpWalkSpeed * 1.3;
    const p = b.callPoint() ?? b.ctx.war.nearestKnown(b.self.x, b.self.y);
    if (!p) {
      b.huntSpot = -1;
      if (b.mover.status !== 'moving' && b.mover.status !== 'pending') {
        const a = randomAnchorAround(b.self, b.ctx, 10, 40, b.patrolAvoid);
        if (a >= 0) b.mover.goTo(b.self, b.ctx, a);
      }
      return;
    }
    b.sweep(p, dt);
  },
  exit(b) {
    b.huntSpot = -1;
  },
};

/** Охрана: держится в нескольких шагах за подопечным, отвечает огнём; по истечении — назад в патруль. */
const BODYGUARD: State<CpBrain> = {
  name: 'bodyguard',
  enter(b) {
    b.mover.speed = LAW.cpWalkSpeed * 1.25;
    b.repath = 0;
    if (b.ward) b.self.say(phrase(b.ctx.rng, b.self, LINES.bodyguard), b.ctx.law.now, 3);
  },
  update(b, dt) {
    const w = b.ward;
    if (!w || !w.alive || b.ctx.law.now >= b.wardUntil) {
      b.ward = null;
      b.self.guarding = null;
      return b.idleState;
    }
    const d = Math.hypot(w.x - b.self.x, w.y - b.self.y);
    b.repath -= dt;
    if (d > 70 && (b.repath <= 0 || b.mover.status === 'idle' || b.mover.status === 'arrived')) {
      b.repath = 0.8;
      const a = b.ctx.nav.nearestWalkable(w.x, w.y, 3);
      if (a >= 0) b.mover.goTo(b.self, b.ctx, a);
    } else if (d < 44) b.mover.stop();
    b.mover.speed = d > 160 ? CHARACTER.runSpeed * 0.9 : LAW.cpWalkSpeed * 1.25;
  },
  exit(b) {
    b.mover.speed = LAW.cpWalkSpeed;
  },
};

/** Наблюдатель OBS: подойти к телу, сканировать CP_UNITS.obs.scanTime с, объявить убийцу в розыск. */
const SCAN: State<CpBrain> = {
  name: 'scan',
  enter(b) {
    b.scanLeft = CP_UNITS.obs.scanTime;
    b.repath = 0;
    b.mover.speed = LAW.cpWalkSpeed * 1.2;
  },
  update(b, dt) {
    const c = b.corpse;
    if (!c || c.scanned || !b.ctx.combat.corpses.includes(c)) {
      b.corpse = null;
      return b.idleState;
    }
    if (dist(b.self.x, b.self.y, c.x, c.y) > CP_UNITS.obs.reach - 8) {
      b.goToPoint(c, dt, 2);
      return;
    }
    b.mover.stop();
    faceTowards(b.self, c.x, c.y, dt);
    if (b.scanLeft === CP_UNITS.obs.scanTime) b.self.say('Сканирую тело.', b.ctx.law.now, 2);
    if ((b.scanLeft -= dt) <= 0) {
      b.ctx.crime.investigate(c, b.self);
      b.corpse = null;
      return b.idleState;
    }
  },
  exit(b) {
    b.mover.speed = LAW.cpWalkSpeed;
  },
};

/**
 * Место преступления (CrimeScenes): следователь идёт к телу, осматривает CP_UNITS.obs.scanTime с
 * (убийца — в розыск) и уходит; офицер встаёт у ленты со стороны, откуда пришёл, лицом наружу, и
 * стоит, пока оцепление не снимут.
 */
const SCENE: State<CpBrain> = {
  name: 'scene',
  enter(b) {
    b.repath = 0;
    b.scanLeft = CP_UNITS.obs.scanTime;
    b.mover.speed = LAW.cpWalkSpeed * CRIME.scene.speed;
  },
  update(b, dt) {
    const s = b.scene;
    if (!s || s.closed) {
      b.scene = null;
      return b.idleState;
    }
    const { self, ctx } = b;
    if (b.sceneRole === 'investigate') {
      // Тела зоны по очереди: осмотр каждого (убийца — в розыск); все осмотрены — дело сделано.
      const c = ctx.war.scenes.nextBody(s, 'scan');
      if (!c) {
        ctx.war.scenes.investigated(s);
        b.scene = null;
        return b.idleState;
      }
      if (dist(self.x, self.y, c.x, c.y) > CP_UNITS.obs.reach - 8) {
        b.goToPoint(c, dt, 2);
        return;
      }
      b.mover.stop();
      faceTowards(self, c.x, c.y, dt);
      if (b.scanLeft === CP_UNITS.obs.scanTime) self.say(ctx.rng.pick(CRIME.scene.lines.investigate), ctx.law.now, 2.5);
      if ((b.scanLeft -= dt) <= 0) {
        ctx.crime.investigate(c, self);
        b.scanLeft = CP_UNITS.obs.scanTime;
      }
      return;
    }
    if (b.sceneRole === 'examine') {
      // Медик: тела зоны по очереди — на корточки, планшет, записывает; потом в мешок.
      const S = CRIME.scene;
      const c = ctx.war.scenes.nextBody(s, 'cover');
      if (!c) {
        self.notepadUntil = 0;
        b.scene = null;
        return b.idleState;
      }
      if (dist(self.x, self.y, c.x, c.y) > S.examReach) {
        b.goToPoint(c, dt, 2);
        return;
      }
      b.mover.stop();
      faceTowards(self, c.x, c.y, dt);
      if (!b.dutyArrived) {
        b.dutyArrived = true;
        b.scanLeft = S.examTime;
      }
      self.notepadUntil = ctx.combat.now + 0.3;
      if (ctx.rng.chance(dt * 0.25)) self.say(ctx.rng.pick(S.lines.examine), ctx.law.now, 2.5);
      if ((b.scanLeft -= dt) <= 0) {
        self.notepadUntil = 0;
        ctx.war.scenes.examined(s, c);
        self.say(ctx.rng.pick(S.lines.cover), ctx.law.now, 2.5);
        b.dutyArrived = false;
      }
      return;
    }
    // Офицер: место у края оцепления со своей стороны.
    if (!b.sceneSpot) {
      let best: Vec2 | null = null;
      let bd = Infinity;
      for (const p of s.edge) {
        const d = dist(self.x, self.y, p.x, p.y);
        if (d < bd) {
          bd = d;
          best = p;
        }
      }
      const q = best ?? { x: s.x, y: s.y };
      const a = ctx.nav.nearestWalkable(q.x, q.y, 3);
      b.sceneSpot = a >= 0 ? { x: ctx.nav.worldX(a), y: ctx.nav.worldY(a) } : { x: s.x, y: s.y };
    }
    const p = b.sceneSpot;
    if (dist(self.x, self.y, p.x, p.y) > 18) {
      b.goToPoint(p, dt, 2);
      return;
    }
    b.mover.stop();
    if (!b.dutyArrived) {
      b.dutyArrived = true;
      self.say(ctx.rng.pick(CRIME.scene.lines.guard), ctx.law.now, 3);
    }
    turnTowards(self, Math.atan2(self.y - s.y, self.x - s.x), dt, 2);
  },
  exit(b) {
    b.mover.speed = LAW.cpWalkSpeed;
    b.dutyArrived = false;
    b.self.notepadUntil = 0;
  },
};

/** Ведомый патрульной группы: держится за ведущим, вместе с ним осматривается и вмешивается. */
const FOLLOW: State<CpBrain> = {
  name: 'follow',
  enter(b) {
    b.repath = 0;
    b.mover.speed = LAW.cpWalkSpeed;
  },
  update(b, dt) {
    const l = b.leader();
    if (!l) return 'patrol';
    if (b.ctx.war && b.shouldHunt()) return 'hunt';
    // Колонной: след в след за ведущим, каждый на своём месте.
    followColumn(b.self, b.ctx, b.mover, l, b.columnIndex(l), dt, b.column);
  },
};

/**
 * Пост группы реагирования в Управе (RESPONSE.duty). true — ход сделан здесь. Дошёл до места — раз в idle с действие:
 * оглядеться в пределах look° от «наружу» (у входа) или куда угодно (казарма); шаг в сторону и обратно; пройти вдоль
 * строя; сказать соседу реплику — сосед отвечает; в казарме — встать размяться и сесть снова.
 */
function swatDuty(b: CpBrain, p: Vec2, dt: number): boolean {
  const D = RESPONSE.duty;
  const { self, ctx } = b;
  const rng = ctx.response?.dutyRng ?? ctx.rng;
  const now = ctx.law.now;
  if (b.swatReply && now >= b.swatReplyAt) {
    self.say(b.swatReply, now, 2);
    b.swatReply = null;
  }
  const step = b.swatStep;
  if (step) {
    // Шаг в сторону (переминается, прошёлся): дойти, постоять до swatStepUntil, вернуться.
    if (now >= b.swatStepUntil || b.mover.status === 'failed') {
      b.swatStep = null;
      b.repath = 0;
      return false;
    }
    if (dist(self.x, self.y, step.x, step.y) > 6) {
      if (self.seated) self.seated = '';
      b.mover.speed = LAW.cpWalkSpeed * 0.7;
      b.goToPoint(step, dt, 1);
      faceMovement(self, ctx, dt);
    } else {
      b.mover.stop();
      turnTowards(self, b.dutyFacing, dt, 2);
    }
    return true;
  }
  if (dist(self.x, self.y, p.x, p.y) >= 26) return false;
  if (now < b.swatIdleAt) return false;
  b.swatIdleAt = now + rng.range(D.idle[0], D.idle[1]);
  const r = ctx.response?.restSpotOf(self) ?? null;
  const base = r?.face ?? b.dutyFacing;
  const atDoor = !b.dutySit;
  const roll = rng.next();
  if (atDoor) {
    if (roll < 0.45) {
      // Оглядеться: сектор у входа.
      b.dutyFacing = base + rng.range(-D.look, D.look) * (Math.PI / 180);
    } else if (roll < 0.7) {
      // Переминается: шаг в сторону.
      const a = rng.range(0, Math.PI * 2);
      const d = rng.range(D.step[0], D.step[1]);
      b.swatStep = { x: p.x + Math.cos(a) * d, y: p.y + Math.sin(a) * d };
      b.swatStepUntil = now + rng.range(D.stepFor[0], D.stepFor[1]) + 2;
    } else if (roll < 0.82) {
      // Прошёлся вдоль строя (поперёк «наружу») и обратно.
      const side = rng.chance(0.5) ? 1 : -1;
      b.swatStep = { x: p.x - Math.sin(base) * D.pace * side, y: p.y + Math.cos(base) * D.pace * side };
      b.swatStepUntil = now + D.pace / (LAW.cpWalkSpeed * 0.7) + rng.range(D.stepFor[0], D.stepFor[1]);
    } else swatChat(b);
  } else {
    if (roll < 0.5) b.dutyFacing = rng.range(0, Math.PI * 2);
    else if (roll < 0.5 + D.stand) {
      // Встал размяться — и снова сел.
      const a = rng.range(0, Math.PI * 2);
      b.swatStep = { x: p.x + Math.cos(a) * D.step[0], y: p.y + Math.sin(a) * D.step[0] };
      b.swatStepUntil = now + rng.range(D.stepFor[0], D.stepFor[1]) + 2;
    } else swatChat(b);
  }
  return false;
}

/** Реплика соседу по посту (ближайший из групп в пределах 90 px); он поворачивается и отвечает. */
function swatChat(b: CpBrain): void {
  const D = RESPONSE.duty;
  const { self, ctx } = b;
  const rng = ctx.response?.dutyRng ?? ctx.rng;
  const now = ctx.law.now;
  let mate: Character | null = null;
  let best = 90;
  for (const o of ctx.entities.near(self.x, self.y, 90, swatNear)) {
    const ob = o.brain;
    if (o === self || !(ob instanceof CpBrain) || ob.duty !== 'swat' || ob.fsm.current !== 'duty') continue;
    const d = dist(self.x, self.y, o.x, o.y);
    if (d < best) {
      best = d;
      mate = o;
    }
  }
  if (!mate || isTalking(self, now) || isTalking(mate, now)) return;
  self.say(rng.pick(D.lines), now, 2.6);
  b.dutyFacing = Math.atan2(mate.y - self.y, mate.x - self.x);
  const mb = mate.brain as CpBrain;
  mb.dutyFacing = Math.atan2(self.y - mate.y, self.x - mate.x);
  mb.swatReply = rng.pick(D.replies);
  mb.swatReplyAt = now + D.reply;
  mb.swatIdleAt = now + D.reply + 2;
}
const swatNear: Character[] = [];

/** Служба: дойти до точки (обход инспектора, офицера; кабинет), постоять, сказать реплику, дальше. */
const DUTY: State<CpBrain> = {
  name: 'duty',
  enter(b) {
    b.mover.speed = LAW.cpWalkSpeed;
    b.repath = 0;
    if (!b.dutySpot || b.ctx.law.now >= b.dutyUntil) b.nextDuty();
  },
  update(b, dt) {
    const now = b.ctx.law.now;
    const p = b.dutySpot;
    if (!p) {
      b.nextDuty();
      return;
    }
    // Группа реагирования на посту — живой пост: оглядывается, переминается, ходит вдоль строя, переговаривается.
    if (b.duty === 'swat' && swatDuty(b, p, dt)) return;
    if (dist(b.self.x, b.self.y, p.x, p.y) < 26) {
      b.mover.stop();
      if (!b.dutyArrived) {
        b.dutyArrived = true;
        if (b.dutyLine) b.self.say(b.dutyLine, now, 3);
      }
      if (b.dutySit) b.self.seated = 'sit';
      turnTowards(b.self, b.dutyFacing, dt, 2);
      // Дежурный у входа группы реагирования смотрит на улицу, не по сторонам.
      if (b.duty !== 'instructor' && b.duty !== 'swat' && b.ctx.rng.chance(dt * 0.3)) b.dutyFacing = b.ctx.rng.range(0, Math.PI * 2);
    } else {
      if (b.self.seated) b.self.seated = '';
      b.goToPoint(p, dt, 2);
    }
    if (now >= b.dutyUntil) b.nextDuty();
  },
  exit(b) {
    if (b.dutySit) b.self.seated = '';
  },
};

/**
 * Штурм группы реагирования (Response.orderFor): к точке, колонной за ведущим или на месте — бегом или шагом, по
 * приказу присев; стреляет Gunner (бой из этого состояния, в fight не переходит). Приказа нет — к своей службе.
 */
const SWAT: State<CpBrain> = {
  name: 'swat',
  enter(b) {
    b.repath = 0;
    b.column.repath = 0;
    b.self.seated = '';
  },
  update(b, dt) {
    const o = b.ctx.response?.orderFor(b.self) ?? null;
    if (b.swatFight && (o?.mode !== 'engage' || !b.gunner.target)) {
      b.swatFight = false;
      b.tactics.reset(b.self);
    }
    if (!o) {
      b.swatCrouch = false;
      return b.idleState;
    }
    const self = b.self;
    if (o.mode === 'engage') {
      // Перестрелка на улице: видит врага — бой из укрытий, как у ВС (угол, выглянуть на очередь, блок); укрытия
      // нет — за угол. Не видит — цепью к своей точке.
      b.swatCrouch = false;
      if (b.gunner.target) {
        if (!b.swatFight) {
          b.swatFight = true;
          b.fightHome = { x: self.x, y: self.y };
        }
        if (b.tactics.fight(self, b.ctx, b.gunner, b.mover, dt, b.fightHome ?? self, TACTICS.leash)) return;
        if (b.smart && b.withdraw(dt)) return;
        b.mover.stop();
        return;
      }
      b.mover.speed = o.speed;
      if (dist(self.x, self.y, o.x, o.y) > 16) {
        b.goToPoint({ x: o.x, y: o.y }, dt, 0.8);
        faceMovement(self, b.ctx, dt);
      } else {
        b.mover.stop();
        turnTowards(self, o.face, dt, 4);
      }
    } else if (o.mode === 'go') {
      b.swatCrouch = false;
      b.mover.speed = o.speed;
      if (dist(self.x, self.y, o.x, o.y) > 12) {
        b.goToPoint({ x: o.x, y: o.y }, dt, 0.8);
        if (!b.gunner.target) faceMovement(self, b.ctx, dt);
      } else {
        b.mover.stop();
        b.swatCrouch = o.crouch;
        if (o.face !== null && !b.gunner.target) turnTowards(self, o.face, dt, 5);
      }
    } else if (o.mode === 'column') {
      b.swatCrouch = false;
      const moving = followColumn(self, b.ctx, b.mover, o.leader, o.k, dt, b.column, o.speed);
      if (!b.gunner.target) {
        if (moving) faceMovement(self, b.ctx, dt);
        else watchSector(self, o.leader, o.k, o.k >= 4, dt);
      }
    } else {
      b.mover.stop();
      b.swatCrouch = o.crouch;
      if (!b.gunner.target) turnTowards(self, o.face, dt, 4);
    }
  },
  exit(b) {
    b.swatCrouch = false;
    if (b.swatFight) {
      b.swatFight = false;
      b.tactics.reset(b.self);
    }
  },
};

/** Построение на плацу: дойти до своего места в строю и стоять, пока Security не распустит. */
const FORMATION: State<CpBrain> = {
  name: 'formation',
  enter(b) {
    b.mover.speed = CHARACTER.runSpeed * 0.8;
    b.repath = 0;
  },
  update(b, dt) {
    const f = b.formation;
    if (!f) return b.idleState;
    if (dist(b.self.x, b.self.y, f.x, f.y) < 12) {
      b.mover.stop();
      turnTowards(b.self, f.facing, dt, 4);
    } else b.goToPoint(f, dt, 1.5);
  },
  exit(b) {
    b.mover.speed = LAW.cpWalkSpeed;
  },
};
