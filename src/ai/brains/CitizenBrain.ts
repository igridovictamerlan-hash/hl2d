/** Описание системы — docs/city-life.md. */
import { LINES } from '../../config/lines';
import { phrase } from '../../systems/phrases';
import { ARSENAL } from '../../config/arsenal';
import type { HaulTask, ArmorerTask } from '../../systems/Arsenal';
import type { Brain } from '../Brain';
import { HomeLife } from './homeLife';
import { BARKS } from '../../config/barks';
import { streetBark } from '../streetBark';
import type { AiContext } from '../AiContext';
import type { Character } from '../../entities/Character';
import type { ZoneKind } from '../../world/GameMap';
import { Mover } from '../Mover';
import { Evader } from '../Evader';
import { StateMachine, type State } from '../StateMachine';
import { randomAnchorAround, randomAnchorInZone, zoneIds } from '../destinations';
import { faceMovement, faceTowards, turnTowards } from '../facing';
import { WallStand } from '../leaning';
import type { LeanSpot } from '../../systems/StreetLife';
import { AI } from '../../config/ai';
import { CHARACTER } from '../../config/entities';
import { LAW } from '../../config/law';
import { FACTIONS } from '../../config/factions';
import { apparentFaction } from '../../entities/cover';
import { ECONOMY } from '../../config/economy';
import { ARBAT } from '../../config/arbat';
import { NEEDS } from '../../config/needs';
import type { Want } from '../../systems/Needs';
import type { Rations } from '../../systems/Rations';
import { RATIONS } from '../../config/rations';
import { goodsOf, type CanteenSeat, type StreetShop, type SupplyTarget } from '../../systems/StreetShops';
import { ROUTINE } from '../../config/routine';
import { BRAWL } from '../../config/brawl';
import { MARTIAL } from '../../config/martial';
import { MELEE } from '../../config/melee';
import { MeleeFighter } from '../MeleeFighter';
import { HOUSING } from '../../config/housing';
import { HOUSEHOLDS } from '../../config/households';
import { HOME_MARKET } from '../../config/homeMarket';
import { burglaryFor, burgleGo, burgleStep, type BurgleJob } from './burglary';
import { tripFor, tripGo, tripStep, type TripJob } from './homeErrand';
import { visitEnd, visitFor, visitGo, visitStep, type VisitJob } from './precinctVisit';
import { ITEMS, WEAPONS, type ItemId } from '../../config/items';
import type { RepairSpot } from '../../systems/EconomySystem';
import type { TrashPile } from '../../systems/LaborSystem';
import type { Bench as WorkBench } from '../../systems/Workshop';
import type { Corpse } from '../../systems/CombatSystem';
import { CrimeScenes } from '../../systems/CrimeScenes';
import { LABOR } from '../../config/labor';
import { HOSPITAL } from '../../config/hospital';
import { SUPPLY } from '../../config/port';
import type { Dock } from '../../systems/Supply';
import { CRIME } from '../../config/crime';
import type { Vec2 } from '../../core/math';
import { STREET } from '../../config/street';
import type { Barrel, Bench, CardTable, NoticeBoard } from '../../systems/StreetLife';
import { FAMILIES } from '../../config/families';
import { RELATIONS } from '../../config/relations';
import { lineOfSight } from '../../world/visibility';
import { CWU_HQ } from '../../config/cwuHq';
import { WORKSHOP } from '../../config/workshop';
import { PARTISANS } from '../../config/underground';
import { GANGS } from '../../config/gangs';
import { Gunner } from '../Gunner';
import { banditFight, endBanditFight, followColumn, newBanditFight, watchSector, type BanditFight } from '../Tactics';
import type { Gang } from '../../systems/Gangs';
import { SENSES } from '../../config/senses';
import type { Tip } from '../../systems/Suspects';
import { T } from '../../world/tiles';
import { ESCALATION } from '../../config/escalation';
import type { Memorial } from '../../systems/Memorials';
import { HOODS, CROWD } from '../../config/crowd';
import { workplaceOf } from '../../systems/Population';
import type { DayTask } from '../../systems/Earnings';
import { DAY_PLAN } from '../../config/dayPlan';
import { PROTESTS } from '../../config/protests';
import { BAR } from './tavernState';
import { HANG } from './hangState';
import type { Slot, HauntSpot } from '../../systems/DayPlan';
import type { Protest } from '../../systems/Protests';

/** Работа по профессии (ТС, поднадзорный, отброс общества). */
type Job =
  | { kind: 'dispense' }
  | { kind: 'repair'; spot: RepairSpot }
  | { kind: 'clerk'; until: number }
  /** Докер порта: штабель у пирса → тележка → склад штаба ТС. */
  | { kind: 'dock'; until: number; dock: Dock | null; t: number }
  | { kind: 'apply'; until: number }
  | { kind: 'rest'; spot: Vec2; until: number; lines: readonly string[] }
  | { kind: 'office'; until: number }
  | { kind: 'hire'; until: number }
  | { kind: 'deliver'; carry: boolean }
  /** Курьер: коробка из штаба ТС в лавку, ларёк или столовую. */
  | { kind: 'supply'; target: SupplyTarget; carry: boolean }
  /** Продавец за прилавком своей лавки, повар столовой у котла. */
  | { kind: 'vend'; shop: StreetShop; until: number; nextLine: number }
  | { kind: 'cookpot'; until: number; nextLine: number }
  | { kind: 'clean'; pile: TrashPile }
  /** Смена в цехе штаба ТС (systems/Workshop): t — сколько работает над партией. */
  | { kind: 'shift'; bench: WorkBench; t: number }
  | BurgleJob
  | TripJob
  | VisitJob
  | { kind: 'scavenge'; pile: TrashPile; left: number }
  | { kind: 'heal'; patient: Character; repath: number }
  | { kind: 'pickpocket'; victim: Character; left: number; until: number; repath: number }
  | { kind: 'rob'; victim: Character; left: number; until: number; repath: number; threatened: boolean }
  | { kind: 'loot'; corpse: Corpse; left: number; until: number }
  | { kind: 'shank'; victim: Character; until: number; repath: number }
  | { kind: 'paper'; desk: Vec2; until: number; nextPay: number }
  | { kind: 'haul'; task: HaulTask; carry: boolean; until: number; done?: boolean; fails?: number }
  | { kind: 'armory'; task: ArmorerTask; stage: 'pick' | 'bench' | 'drop'; until: number; t: number; done?: boolean; fails?: number };

/** Что делает руками на работе (отрисовка): инструмент, письмо, нагнулся. */
const WORK_TASK: Partial<Record<string, 'tool' | 'write' | 'crouch'>> = { repair: 'tool', armory: 'tool', cookpot: 'tool', clean: 'tool', shift: 'tool', scavenge: 'tool', paper: 'write', clerk: 'write', office: 'write', heal: 'crouch', loot: 'crouch' };

/** Чем отличаются гражданин, рабочий ТС и повстанец в поведении «на улице». */
export interface StreetProfile {
  /** Шанс пойти в «свою» зону вместо случайной точки. */
  favouriteChance: number;
  favourite: ZoneKind[];
  /** Повстанцы уходят подальше, завидев ВС. */
  avoidCp: boolean;
}

const PROFILES: Record<'citizen' | 'cwu' | 'rebel' | 'vort', StreetProfile> = {
  citizen: { favouriteChance: AI.citizen.plazaChance, favourite: ['plaza'], avoidCp: false },
  cwu: { favouriteChance: 0.6, favourite: ['plaza', 'industrial'], avoidCp: false },
  rebel: { favouriteChance: 0.2, favourite: ['industrial', 'residential'], avoidCp: true },
  vort: { favouriteChance: 0.4, favourite: ['residential', 'industrial'], avoidCp: false },
};

const near: Character[] = [];
const near2: Character[] = [];

/** Состояния, в которых мозг сам решает, куда смотреть (не «по ходу движения»). */
/** Досуг, который голод прерывает (работу, сон, очередь и дела — нет). */
const LEISURE: ReadonlySet<string> = new Set(['walk', 'idle', 'home', 'bench', 'barrel', 'smoke', 'notice', 'listen', 'cards', 'chat', 'mourn', 'haunt', 'lounge']);
/** Состояния, где житель на улице обязан идти или ждать недолго: стоит без движения дольше STREET.freeze.after — застрял. */
const FREE_STATES: ReadonlySet<string> = new Set(['idle', 'walk', 'shop', 'shelter']);
/** Из чего уходят, когда вокруг натянули ленту штурма (Response). */
const LEAVABLE: ReadonlySet<string> = new Set(['idle', 'walk', 'bench', 'barrel', 'smoke', 'notice', 'chat', 'haunt', 'listen', 'mourn', 'gawk', 'cards', 'lounge', 'hang']);
const LINES_TAPE = ['Тут штурм… пошли отсюда.', 'Ой, стреляют. Уходим.', 'Перекрыли всё. Обойду.'];
const SELF_FACING = new Set(['brawl', 'crew', 'stopped', 'chat', 'barrel', 'listen', 'bench', 'cards', 'smoke', 'notice', 'canteen', 'shopping', 'haunt', 'protest', 'bar', 'lounge', 'hang']);

/**
 * Житель города (гражданин, ТС, повстанец): стоит → идёт → стоит. Иногда нарушает:
 * бежит или лезет в запретную зону. По приказу ВС останавливается (или убегает — решает
 * LawSystem). Работа, очереди и рационы — этап 3.
 */
export class CitizenBrain implements Brain {
  readonly mover: Mover;
  readonly fsm: StateMachine<CitizenBrain>;
  readonly avoid: ReadonlySet<number>;
  readonly profile: StreetProfile;
  readonly walkSpeed: number;
  idleLeft = 0;
  job: Job | null = null;
  /** В какой раздаче уже решали, идти ли в очередь. */
  consideredCycle = 0;
  lastSlot = -1;
  /** Паёк по карточке (systems/Rations): к очереди без места — до какого времени, когда снова пробовать встать, ждёт ли у хвоста. */
  queueUntil = 0;
  queueRetry = 0;
  queueWait = false;
  panicFrom: Vec2 | null = null;
  private cpCheck = 0;
  /** Уличная жизнь: собеседник (ведущий заговорил первым), время беседы, реплики. */
  partner: Character | null = null;
  /** Место у стены (занятие lounge и перекур) и как у неё стоит. */
  leanSpot: LeanSpot | null = null;
  readonly wall = new WallStand();
  private leanDir = 0;
  private leanLook = 0;
  chatLead = false;
  chatUntil = 0;
  chatPair: readonly [string, string] | null = null;
  chatLine = 0;
  nextLine = 0;
  meetUntil = 0;
  lastChat = -1e9;
  /** Место у бочки, сколько стоять (у бочки, дома, на обращении). */
  barrel: { barrel: Barrel; slot: number } | null = null;
  /** Место на скамейке проспекта. */
  bench: { bench: Bench; seat: number } | null = null;
  /** Место за столом для карт, доска объявлений. */
  table: { table: CardTable; seat: number } | null = null;
  /** Место за столом общей столовой и лавка, куда идёт за покупкой. */
  seat: CanteenSeat | null = null;
  shopGo: StreetShop | null = null;
  /** За чем идёт в лавку (нужды, systems/Needs); null — просто посмотреть. */
  shopFor: ItemId | null = null;
  board: NoticeBoard | null = null;
  stayUntil = 0;
  /** На какое обращение Коменданта уже решали, идти ли. */
  heardBroadcast = 0;
  /** Остановился оглядеться: до какого времени, куда смотрит, куда шёл. */
  glanceUntil = 0;
  /** Драка, на которую глазеет (часть мира martial): где и до какого времени. */
  ring: { x: number; y: number; until: number } | null = null;
  /** Ствол в упор: замер до этого времени лицом к стрелку (sawArmed). */
  private freezeUntil = 0;
  private freezeBy: Character | null = null;
  /** Замер начался (подряд) и от кого больше не замирать до какого времени (SENSES.armed.aim.hold/cool). */
  private freezeSince = 0;
  private freezeCoolBy: Character | null = null;
  private freezeCoolUntil = 0;
  private armedBarkAt = -1e9;
  glanceDir = 0;
  glanceGoal = -1;
  /** Бунт (спецагент поднял): вокруг какой точки и до какого времени. */
  riotAt: Vec2 | null = null;
  riotUntil = 0;
  /**
   * План дня (systems/DayPlan): дело, по которому идёт (в гости); место на любимом месте; ждёт гостя дома до…; беседа
   * в гостях — во столько раз дольше уличной.
   */
  slot: Slot | null = null;
  hauntSpot: HauntSpot | null = null;
  hostUntil = 0;
  /** Поесть из домашнего запаса — не раньше этого времени. */
  private homeMeal = 0;
  chatMul = 1;
  /** Митинг (systems/Protests), куда идёт или где стоит. */
  protest: Protest | null = null;
  /** Продавец и повар столовой: перерыв после смены до… */
  offUntil = 0;
  /** Когда пора заглянуть домой; дома — спит ли. */
  nextHome = 0;
  sleeping = false;
  /** Дела у своей мебели, пока дома. */
  readonly homeLife = new HomeLife();
  /** Распорядок: идёт домой спать до утра; была ли смена на прошлом решении. */
  nightSleep = false;
  /** Раз в секунду: не пора ли бросить досуг и пойти поесть. */
  private hungerCheck = 0;
  wasOnShift = true;
  /** Драка: перестроить путь к противнику через… */
  brawlRepath = 0;
  /** Боец в драке (обход, серии, блок) — пока идёт драка. */
  fighter: MeleeFighter | null = null;
  private turfTimer = 0;
  private turfWarnAt = 0;
  /** Горюет: чередовать «домой» и обычные дела. */
  private mournTurn = 0;
  /** Беглец от ВС (systems/Pursuit): бегом, пока видят; оторвался — шагом в укрытие. */
  readonly evader = new Evader();
  /** Столовая: сперва за супом к раздаче. */
  soupFirst = false;
  /**
   * Страх (systems/Senses.ts): прячется на месте (уже в помещении) или идёт в укрытие; у какого тела стоит зевакой
   * или горюет; донос, который собирается отнести ВС (Suspects), и когда снова поискать, кому сказать.
   */
  hideHere = false;
  gawk: { corpse: Corpse; until: number; grieve: boolean; said: boolean } | null = null;
  tip: Tip | null = null;
  tipRetry = 0;
  reportTo: Character | null = null;
  reportRepath = 0;
  reportTalk = 0;
  private alertAt = -1e9;
  /** Боец банды: стрелок (стычки) и идёт ли бой. */
  gunner: Gunner | null = null;
  private inFight = false;
  private fightRepath = 0;
  /** Бой бандита из укрытий и на ходу (операции ВС включены); его же Tactician поднимает своих раненых. */
  private bandit: BanditFight | null = null;
  /** Боец банды занят своим тяжелораненым (gangRescue). */
  private rescuing = false;
  /**
   * Банда: по городу — не меньше GANGS.pairs.min. Ведущий — escort (кто идёт за ним колонной), ведомый —
   * crewLead (за кем идёт, состояние 'crew'). crewLegs — сколько ещё точек города обойти; waitGoal —
   * куда шёл, пока ждёт отставших (crewWait — сколько уже ждал за выход).
   */
  escort: Character[] = [];
  crewLead: Character | null = null;
  crewLegs = 0;
  private crewWait = 0;
  private waitGoal = -1;
  readonly column = { repath: 0 };
  /** Набор избегаемых кварталов, выставленный на прогулку (leisureRoute) — его и только его снимает errandRoute. */
  private leisureSet: ReadonlySet<number> | null = null;
  /** Комендантский час в квартале: «домой» уже сказано за этот приход. */
  private curfewSaid = false;
  /**
   * Укрытие (состояние shelter): когда зашёл, добрался ли; квартал, чей час загнал домой (точка внутри него), — пока
   * там час, идёт до крыши, даже перейдя границу; страх (shelterFear) — домой в любом случае, час не нужен.
   */
  shelterSince = 0;
  shelterSettled = false;
  shelterPt: Vec2 | null = null;
  shelterFear = false;
  /** Спрятался на улице, а не в помещении: недолго (STREET.curfew.outdoorHide), потом домой. */
  hideOut = false;
  /** Памятное место (systems/Memorials.ts): к какому идёт, где встать, близкий ли погибшего; когда был в прошлый раз. */
  memorial: Memorial | null = null;
  mournSpot: Vec2 | null = null;
  mournKin = false;
  lastMourn = -1e9;
  /** Предохранитель от застывших на улице: где стоял в начале окна, сколько с не отходил, в какой группе состояний. */
  private freezeX = 0;
  private freezeY = 0;
  private freezeT = 0;
  /** Сколько раз предохранитель будил застывшего на улице (все мозги, для тестов и аудита). */
  static unfreezes = 0;

  constructor(
    public self: Character,
    public ctx: AiContext,
  ) {
    const [smin, smax] = CHARACTER.npcWalkSpeed;
    this.walkSpeed = ctx.rng.range(smin, smax);
    this.mover = new Mover(this.walkSpeed);
    // Людное место — в обход по соседним улицам (карта толпы; выключена — путь прежний).
    this.mover.crowdAware = true;
    this.avoid = zoneIds(ctx, ['nexus', 'cells', 'restricted', 'ges', 'checkpoint', 'outlands', 'wasteland', 'rebel_camp', 'arsenal', 'prison', 'academy', 'hospital', 'entry']);
    this.mover.avoidZones = this.avoid;
    const f = self.faction === 'cwu' || self.faction === 'rebel' || self.faction === 'vort' ? self.faction : 'citizen';
    this.profile = PROFILES[f];
    this.fsm = new StateMachine<CitizenBrain>(this, [LOUNGE, BAR, HANG, CREW, IDLE, WALK, STOPPED, FLEE, QUEUE, SHOP, WORK, SHELTER, PANIC, CHAT, BARREL, HOME, LISTEN, BENCH, CARDS, SMOKE, NOTICE, RIOT, CANTEEN, SHOPPING, BRAWL_STATE, HIDE, GAWK, REPORT, MOURN, HAUNT, VISIT, PROTEST], 'idle');
    // Разносим начальные таймеры, чтобы толпа не двинулась синхронно.
    this.idleLeft = ctx.rng.range(0, AI.citizen.idleTime[1]);
    this.nextHome = ctx.law.now + ctx.rng.range(HOUSING.visit.first[0], HOUSING.visit.first[1]);
  }

  get stateName(): string {
    return this.mover.yieldFrom ? `${this.fsm.current} · уступает` : this.fsm.current;
  }

  update(self: Character, ctx: AiContext, dt: number): void {
    this.self = self;
    this.ctx = ctx;
    const phase = self.law.phase;
    // Банда: стычка с чужими (или с ВС, раз напал) — бой поверх любого занятия.
    if (self.gang >= 0 && phase === 'none' && this.gangFight(dt)) return;
    // Бежит на выстрелы к своему (GangAid.runTo): занятия — потом.
    if (this.rushUntil > 0) {
      const st = this.mover.status;
      if (phase !== 'none' || ctx.law.now > this.rushUntil || st === 'arrived' || st === 'failed' || st === 'idle') this.rushUntil = -1;
      else {
        this.mover.update(self, ctx, dt);
        faceMovement(self, ctx, dt);
        return;
      }
    }
    // Ведёт своих по городу: отстали — ждёт (решения не принимаются, пока стоит).
    if (this.fsm.current !== 'brawl' && this.fsm.current !== 'bar' && (this.escort.length || (self.gang >= 0 && phase === 'none')) && this.crewTick(dt)) {
      this.mover.update(self, ctx, dt);
      return;
    }
    const cur = this.fsm.current;
    self.task = cur === 'panic' || cur === 'flee' ? 'panic' : cur === 'work' && this.job ? WORK_TASK[this.job.kind] ?? '' : '';
    // Ствол в упор (Senses.sawArmed): замер лицом к стрелку, руки вверх — пока он целится; потом страх решит, бежать ли.
    if (this.freezeUntil > ctx.law.now && phase === 'none') {
      const a = this.freezeBy;
      if (a && a.alive && a.weapon && !a.downed) {
        self.task = 'hands';
        this.mover.stop();
        this.mover.update(self, ctx, dt);
        faceTowards(self, a.x, a.y, dt);
        return;
      }
      this.freezeUntil = 0;
    }
    if ((phase === 'ordered' || phase === 'checking') && cur === 'crew') {
      // Ведомого проверяет ВС — стоит, но из пары не уходит (ведущий ждёт).
      this.mover.stop();
      this.mover.update(self, ctx, dt);
      const h = self.law.handler;
      if (h) faceTowards(self, h.x, h.y, dt);
      return;
    }
    if (phase === 'ordered' || phase === 'checking') {
      if (cur !== 'stopped') this.fsm.change('stopped');
    } else if (phase === 'fleeing') {
      if (cur !== 'flee') this.fsm.change('flee');
    } else if (cur === 'stopped' || cur === 'flee') {
      this.idleLeft = 1;
      this.fsm.change('idle');
    } else if (ctx.senses?.enabled && this.react(cur)) {
      // Страх (Senses): паника, укрыться, пойти донести — решено, дальше по новому состоянию.
    } else if (cur !== 'panic' && cur !== 'hide') {
      const now = ctx.law.now;
      // Комендантский час — городской (красный код) или в квартале, где житель сейчас (или где его дом); уже идущий
      // в укрытие не бросает путь у границы квартала (гистерезис), пока час в квартале не кончился.
      const curfew = ctx.war.curfew || this.districtCurfew() || (cur === 'shelter' && this.shelterHold(now));
      const shot = !ctx.senses?.enabled && self.panicUntil < now ? ctx.combat.heardShot(self, 220, 0.4) : null;
      // Грузчик с ящиком в конвое на КПП от выстрелов не разбегается — там всегда стреляют.
      // Бандиты от стрельбы не разбегаются (у них свой бой — gangFight), иначе пара распадается.
      // Стрельбы в тире академии — учебные: от них не разбегаются.
      if (shot && !shot.shooter?.cadet && self.faction !== 'rebel' && self.gang < 0) {
        // Стрельба рядом — бежать прочь.
        self.panicUntil = now + ctx.rng.range(4, 6) * (ctx.relations?.panicMul(self) ?? 1);
        this.panicFrom = { x: shot.x, y: shot.y };
        this.fsm.change('panic');
      } else if (curfew && cur !== 'shelter' && !ctx.tavern?.holds(self)) {
        // Квартальный час: запомнить, где он (точка внутри квартала — по ней держим путь до крыши).
        this.shelterFear = false;
        this.shelterPt = ctx.war.curfew ? null : this.curfewPoint();
        this.fsm.change('shelter');
        // Только квартальный час (городского нет) — один раз за приход: «домой».
        if (!ctx.war.curfew && !this.curfewSaid) {
          this.curfewSaid = true;
          self.say(phrase(ctx.rng, self, ESCALATION.lines.curfewHome), now, 2.5);
        }
      } else if (!curfew && cur === 'shelter') {
        this.endShelter();
      } else if (self.profession === 'cook' && !ctx.economy.dispenser && ((ctx.economy.open && (cur === 'idle' || cur === 'walk')) || this.cookCalled(cur))) {
        if (ctx.economy.claimDispenser(self)) {
          this.job = { kind: 'dispense' };
          this.fsm.change('work');
        }
      } else if ((this.hungerCheck -= dt) <= 0) {
        // Голод отвлекает от досуга (не от работы и не от сна): бросить и решить заново — за едой.
        this.hungerCheck = 1;
        // Взять негде (раздача кончилась, магазин закрыт) — досуг не бросает: иначе ходил бы по кругу к закрытой двери.
        if (LEISURE.has(cur) && !this.nightSleep && this.starving() && this.foodReachable()) {
          this.idleLeft = 0.1;
          this.fsm.change('idle');
        }
      }
    }
    if (this.profile.avoidCp && (cur === 'walk' || cur === 'idle')) this.watchForCp(dt);
    if (self.gang >= 0 && (cur === 'walk' || cur === 'idle')) this.turfWatch(dt);
    this.checkBroadcast();
    if ((cur === 'walk' || cur === 'idle' || cur === 'queue') && ctx.rng.chance(BARKS.ambientPerSec * dt)) streetBark(self, ctx);
    this.fsm.update(dt);
    this.mover.update(self, ctx, dt);
    const st = this.fsm.current;
    // Прячется, глазеет, докладывает — на месте смотрит сам (на угрозу, на тело, на сотрудника), на ходу — по ходу.
    const still = (st === 'hide' || st === 'gawk' || st === 'report' || st === 'mourn') && self.moveSpeed <= 8;
    if (!SELF_FACING.has(st) && !still && this.glanceUntil <= ctx.law.now) faceMovement(self, ctx, dt);
    this.freezeWatch(st, dt);
  }

  /**
   * Комендантский час позади или идёт: укрытие больше не нужно. Дома (в помещении) — пересидеть случайное время
   * STREET.curfew.linger (город выходит на улицы постепенно), на улице — сразу дальше.
   */
  private endShelter(): void {
    const { self, ctx } = this;
    const C = STREET.curfew;
    this.curfewSaid = false;
    this.idleLeft = ctx.war.outdoors(self) ? 1 : ctx.rng.range(C.linger[0], C.linger[1]);
    this.fsm.change('idle');
  }

  /**
   * Пока не добрался до крыши (STREET.curfew.holdMax с), идёт в укрытие, даже если у границы квартала мгновенный час
   * «мигнул»: час в квартале (shelterPt) ещё идёт или страх велел идти домой (shelterFear).
   */
  private shelterHold(now: number): boolean {
    if (this.shelterSettled || now - this.shelterSince > STREET.curfew.holdMax) return false;
    if (this.shelterFear) return true;
    const p = this.shelterPt;
    return !!p && this.ctx.escalation.tierAt(p.x, p.y) === 3;
  }

  /** Точка внутри квартала с комендантским часом, который загнал домой: где стоит или где его дом. */
  private curfewPoint(): Vec2 | null {
    const { self, ctx } = this;
    if (ctx.escalation.tierAt(self.x, self.y) === 3) return { x: self.x, y: self.y };
    const h = ctx.housing?.of(self)?.at;
    return h ? { x: h.x, y: h.y } : null;
  }

  /**
   * Предохранитель: житель на улице, где стоять незачем (idle, walk, shop, shelter), не сдвинулся дальше
   * STREET.freeze.move px за STREET.freeze.after с — решает заново. Состояния, где стоят по делу (беседа, скамейка,
   * очередь, работа, дом, сон, драка…), таймер сбрасывают.
   */
  private freezeWatch(st: string, dt: number): void {
    const { self, ctx } = this;
    const F = STREET.freeze;
    const moved = Math.hypot(self.x - this.freezeX, self.y - this.freezeY) > F.move;
    if (moved || !FREE_STATES.has(st)) {
      this.freezeX = self.x;
      this.freezeY = self.y;
      this.freezeT = 0;
      return;
    }
    if ((this.freezeT += dt) < F.after) return;
    this.freezeT = 0;
    const now = ctx.law.now;
    if (
      !self.alive || self.downed || self.asleep || self.seated || self.smoking || self.law.phase !== 'none' ||
      this.glanceUntil > now || this.partner || this.inCrew || this.job || this.gawk || ctx.talk?.busy(self) || !ctx.war.outdoors(self)
    ) return;
    CitizenBrain.unfreezes++;
    this.mover.stop();
    this.mover.yieldFrom = null;
    this.idleLeft = ctx.rng.range(0.2, 1);
    this.fsm.change('idle');
  }

  /**
   * Втянуть в бунт: бегать вокруг center и кричать лозунги до until (для ВС — нарушение 'riot').
   * Занятых делом, задержанных и лоялистов не втягивает.
   */
  startRiot(self: Character, center: Vec2, until: number): boolean {
    const cur = this.fsm.current;
    if (this.job || self.law.phase !== 'none' || cur === 'panic' || cur === 'shelter' || cur === 'queue' || self.gang >= 0) return false;
    if (self.loyalty >= PARTISANS.riot.maxLoyalty) return false;
    this.riotAt = center;
    this.riotUntil = until;
    self.law.riotUntil = until;
    this.fsm.change('riot');
    return true;
  }

  /**
   * Боец банды: свой из банды тяжело ранен рядом — оттащить из-под огня и поднять (Tactician.rescue; в бою — если
   * лежит близко). Дело (job) бросает — свой важнее; спит — не слышит. true — занят этим.
   */
  private gangRescue(g: Gunner, dt: number): boolean {
    const { self, ctx } = this;
    if (self.asleep) return false;
    this.bandit ??= newBanditFight();
    if (this.bandit.tactics.rescue(self, ctx, g, this.mover, dt)) {
      if (!this.rescuing) {
        this.rescuing = true;
        // Со скамейки, из-за стола, с перекура, с дела — встаёт (выход из состояния снимает брони и дело); ведомый потом —
        // снова за своим.
        if (this.fsm.current !== 'crew' && this.fsm.current !== 'idle') this.fsm.change('idle');
      }
      this.mover.update(self, ctx, dt);
      if (!g.look(self, ctx, dt)) faceMovement(self, ctx, dt);
      return true;
    }
    if (this.rescuing) {
      this.rescuing = false;
      this.mover.stop();
      this.idleLeft = ctx.rng.range(1, 3);
    }
    return false;
  }

  /**
   * Боец банды: Gunner ищет врагов (бойцы чужой банды в стычке, ВС — если сам напал). Бой — стоять и
   * стрелять (далеко — подойти); кончился — ствол в карман, снова своими делами. true — сейчас в бою.
   */
  private gangFight(dt: number): boolean {
    const { self, ctx } = this;
    const g = (this.gunner ??= new Gunner(ctx.rng));
    const fighting = g.update(self, ctx, dt) && !!g.target;
    if (this.gangRescue(g, dt)) return true;
    if (!fighting) {
      if (this.bandit?.home) endBanditFight(self, this.bandit);
      if (this.inFight) {
        this.inFight = false;
        ctx.combat.equip(self, null);
        this.idleLeft = ctx.rng.range(1, 3);
        // Ведомый после боя — снова за своим.
        if (this.fsm.current !== 'crew') this.fsm.change('idle');
        // Стрелял по ВС (враг, в розыске) — не стоять у тел: бегом домой, на район (ВС на пути — снова бой).
        const g2 = ctx.gangs?.of(self);
        // Банды на районе (GANGS.life) — не в общагу, куда придут ВС, а в дальний угол района.
        const to = (g2 && ctx.gangs.life ? ctx.gangs.lieLow(g2, self.x, self.y) : null) ?? ctx.housing?.of(self)?.at ?? g2?.hq ?? null;
        if (to && (self.hostile || self.law.wanted) && Math.hypot(to.x - self.x, to.y - self.y) > 120) {
          this.runTo(to);
          self.say(ctx.rng.pick(GANGS.lines.leave), ctx.law.now, 2);
        }
      }
      return false;
    }
    if (!this.inFight) {
      this.inFight = true;
      this.mover.stop();
    }
    // Операции ВС включены — бандит воюет живо: из укрытий, на ходу, с натиском (RESPONSE.bandit).
    if (ctx.response?.enabled) {
      this.bandit ??= newBanditFight();
      if (banditFight(self, ctx, g, this.mover, this.bandit, dt)) {
        this.mover.update(self, ctx, dt);
        if (!g.look(self, ctx, dt) && !this.bandit.tactics.face(self, dt)) faceMovement(self, ctx, dt);
        return true;
      }
    }
    const t = g.target!;
    const w = ctx.combat.weaponOf(self);
    const d = Math.hypot(t.x - self.x, t.y - self.y);
    this.fightRepath -= dt;
    if (w && d > w.effectiveRange * 0.9 && this.fightRepath <= 0) {
      this.fightRepath = 1.2;
      const a = ctx.nav.nearestWalkable(t.x, t.y, 3);
      if (a >= 0) this.mover.goTo(self, ctx, a);
    } else if (!w || d <= w.effectiveRange * 0.9) this.mover.stop();
    this.mover.update(self, ctx, dt);
    if (!g.look(self, ctx, dt)) faceMovement(self, ctx, dt);
    return true;
  }

  /**
   * Бежать к точке (GangAid: свои стреляют за углом — на выстрелы): путь туда бегом; бой Gunner найдёт сам, как увидит ВС.
   */
  runTo(p: { x: number; y: number }): void {
    const { self, ctx } = this;
    const a = ctx.nav.nearestWalkable(p.x, p.y, 3);
    if (a < 0) return;
    this.mover.speed = CHARACTER.runSpeed * 0.85;
    this.mover.goTo(self, ctx, a);
    this.rushUntil = ctx.law.now + 20;
  }

  /** Бежит на выстрелы (runTo): до этого времени, пока не добежал или не увидел ВС (тогда — бой). */
  private rushUntil = -1;

  /**
   * Магазин ТС торгует: продавец на месте и товар есть (лавка проспекта; магазин-комната старых карт — всегда).
   * Закрыт — голодный к нему не идёт: раньше вечером, когда продавец уходил со смены, голодные со всего города
   * каждую секунду снова шли к закрытой двери и стояли у площади до утра.
   */
  private shopSells(): boolean {
    const c = this.ctx.economy.shopCounter;
    if (!c) return false;
    const s = this.ctx.shops?.shopAt(c, 40);
    return !s || !this.ctx.shops.refusal(s);
  }

  /** Есть куда пойти за едой сейчас: раздача (ещё не получал), столовая (суп или свой паёк), открытый магазин ТС. */
  foodReachable(): boolean {
    const { self, ctx } = this;
    const eco = ctx.economy;
    if ((eco.open || (ctx.rations?.enabled && ctx.rations.soon)) && !eco.hasBeenServed(self) && self.faction !== 'rebel' && (!ctx.rations?.enabled || ctx.rations.room(self))) return true;
    const hustler = self.profession === 'thief' || self.profession === 'bandit' || self.gang >= 0;
    if (self.faction === 'citizen' && !hustler && ctx.shops?.wantsMeal(self)) return true;
    return this.shopSells() && self.money >= (ITEMS.bread.price ?? 6);
  }

  /** Пора ли за пайком по карточке: решает раз за раздачу, когда к окну есть смысл идти (Rations.room, wants). */
  rationNow(R: Rations): boolean {
    const { self } = this;
    const eco = this.ctx.economy;
    if (!R.windowUp || R.cycleKey === this.consideredCycle || eco.hasBeenServed(self) || self.faction === 'rebel' || !R.room(self)) return false;
    this.consideredCycle = R.cycleKey;
    return R.wants(self) && this.pairedFor(eco.window);
  }

  /** Паёк по карточке (systems/Rations): повара зовут к окну заранее — с досуга и из дома (не из ночного сна). */
  private cookCalled(cur: string): boolean {
    const R = this.ctx.rations;
    if (!R?.enabled || !R.windowUp || this.nightSleep || !LEISURE.has(cur)) return false;
    R.stats.cookCalls++;
    return true;
  }

  /** Голоден и нечего съесть (поднадзорных кормит Протекторат; при красном коде — не до еды). */
  starving(): boolean {
    const { self, ctx } = this;
    return self.faction !== 'vort' && self.hunger < ECONOMY.meals.seekBelow && !ctx.economy.hasFood(self) && ctx.war.code !== 'red';
  }

  /** Житель, у которого есть уличная жизнь (не поднадзорный, не на работе). */
  get street(): boolean {
    const f = this.self.faction;
    return (f === 'citizen' || f === 'cwu' || f === 'rebel') && !this.job;
  }

  /** Обращение Коменданта: жители поблизости идут на площадь послушать (воры и бандиты — нет, как и остальной досуг). */
  private checkBroadcast(): void {
    const st = this.ctx.street;
    const cur = this.fsm.current;
    const hustler = this.self.profession === 'thief' || this.self.profession === 'bandit' || this.self.gang >= 0;
    if (!st?.broadcasting || this.heardBroadcast === st.broadcast || (cur !== 'idle' && cur !== 'walk') || !this.street || hustler) return;
    this.heardBroadcast = st.broadcast;
    const B = STREET.broadcast;
    const p = st.plaza!;
    if (this.self.faction === 'rebel' || Math.hypot(p.x - this.self.x, p.y - this.self.y) > B.radius || !this.ctx.rng.chance(B.joinChance) || !st.roomToListen()) return;
    this.fsm.change('listen');
  }

  /** Свободен ли житель для разговора. */
  private chattable(o: Character): boolean {
    const b = o.brain;
    if (o === this.self || !o.alive || o.isPlayer || !(b instanceof CitizenBrain) || !b.street || o.gang >= 0) return false;
    if (b.fsm.current !== 'idle' && b.fsm.current !== 'walk') return false;
    return o.law.phase === 'none' && this.ctx.law.now - b.lastChat > STREET.chat.cooldown && b.glanceUntil <= this.ctx.law.now;
  }

  /** Можно ли остановить вопросом (следователь на месте преступления, SceneWork). */
  get askable(): boolean {
    return ASKABLE.has(this.fsm.current);
  }

  /** Попросили подождать: идущий останавливается и смотрит в сторону dir, потом идёт дальше к той же цели. */
  holdOn(until: number, dir: number): void {
    if (this.fsm.current === 'walk') {
      if (this.glanceGoal < 0) this.glanceGoal = this.mover.goal;
      this.mover.stop();
      this.glanceUntil = until;
      this.glanceDir = dir;
    } else if (this.fsm.current === 'idle') this.idleLeft = Math.max(this.idleLeft, until - this.ctx.law.now);
  }

  /** Заговорить с ближайшим свободным жителем (он останавливается и ждёт). */
  private startChat(): boolean {
    const { self, ctx } = this;
    if (ctx.law.now - this.lastChat < STREET.chat.cooldown) return false;
    let best: Character | null = null;
    let bestD: number = STREET.chat.seek;
    const rel = ctx.relations;
    for (const o of ctx.entities.near(self.x, self.y, STREET.chat.seek, near)) {
      if (!this.chattable(o)) continue;
      // Знакомых тянет сильнее (друзья — «ближе» на вид), с недругом не заговорят.
      const t = rel?.enabled ? rel.tier(self, o) : 'stranger';
      if (t === 'rival' || t === 'enemy') continue;
      const d = Math.hypot(o.x - self.x, o.y - self.y) * (t === 'close' ? 0.4 : t === 'friend' ? 0.5 : t === 'acquaintance' ? 0.8 : 1);
      if (d < bestD && lineOfSight(ctx.map, self.x, self.y, o.x, o.y)) {
        best = o;
        bestD = d;
      }
    }
    if (!best) return false;
    // Не расположен говорить (с незнакомцем в дурном настроении, с недоброжелателем) — отшил.
    if (rel?.enabled && !rel.willTalk(best, self)) {
      rel.rebuff(best, self);
      this.lastChat = ctx.law.now;
      return false;
    }
    return this.beginChat(best);
  }

  /**
   * Заговорить с конкретным человеком (друг на встрече, голодный — к тому, у кого есть еда). far — идти через весь
   * город (как к родне). true — пошёл говорить: беседа начнётся, когда подойдёт.
   */
  chatWith(o: Character, far = false): boolean {
    const { self, ctx } = this;
    const cur = this.fsm.current;
    if ((cur !== 'idle' && cur !== 'walk') || !this.street || this.partner || ctx.law.now - this.lastChat < STREET.chat.cooldown / 2) return false;
    if (!this.chattable(o) || (!far && Math.hypot(o.x - self.x, o.y - self.y) > STREET.chat.seek * 1.2)) return false;
    if (!this.beginChat(o)) return false;
    this.fsm.change('chat');
    return true;
  }

  /** К другу в гости (как к родне): ближайший свободный друг не дальше RELATIONS.friends.seek. */
  private startFriendChat(): boolean {
    const { self, ctx } = this;
    if (ctx.law.now - this.lastChat < STREET.chat.cooldown || !ctx.relations?.enabled) return false;
    let best: Character | null = null;
    let bestD: number = RELATIONS.friends.seek;
    for (const o of ctx.relations.circle(self, 'friends', false)) {
      if (!this.chattable(o)) continue;
      const d = Math.hypot(o.x - self.x, o.y - self.y);
      if (d < bestD) {
        best = o;
        bestD = d;
      }
    }
    if (!best) return false;
    ctx.street.stats.chats++;
    return this.beginChat(best);
  }

  /** Семья: заговорить с родственником — даже далеко (идёт к нему через полгорода). */
  private startFamilyChat(): boolean {
    const { self, ctx } = this;
    if (ctx.law.now - this.lastChat < STREET.chat.cooldown) return false;
    let best: Character | null = null;
    let bestD: number = FAMILIES.visitSeek;
    for (const o of ctx.families.kin(self)) {
      if (!this.chattable(o)) continue;
      const d = Math.hypot(o.x - self.x, o.y - self.y);
      if (d < bestD && ctx.map.levelAt(o.x, o.y) === ctx.map.levelAt(self.x, self.y)) {
        best = o;
        bestD = d;
      }
    }
    if (!best) return false;
    ctx.street.stats.family++;
    return this.beginChat(best);
  }

  private beginChat(best: Character): boolean {
    const { self, ctx } = this;
    const pb = best.brain as CitizenBrain;
    // К другу домой: хозяин откроет дверь (пропуск в его дом и комнату на время гостей).
    ctx.locks?.invite(self, best);
    this.partner = best;
    this.chatLead = true;
    pb.partner = self;
    pb.chatLead = false;
    pb.fsm.change('chat');
    ctx.street.stats.chats++;
    return true;
  }

  /** Уличное занятие вместо прогулки (или null — просто прогуляться). */
  private streetActivity(): string | null {
    const { ctx } = this;
    // Воры и бандиты «работают» на улице: им не до бесед и бочек.
    const hustler = this.self.profession === 'thief' || this.self.profession === 'bandit' || this.self.gang >= 0;
    // Распорядок: доля занятий и их веса — по времени суток (утром дела, вечером досуг).
    const R = ctx.routine;
    const act = R.activity(this.self);
    if (!this.street || hustler || ctx.war.code === 'red' || !ctx.street || !ctx.rng.chance(act >= 0 ? act : STREET.activityChance)) return null;
    const W = STREET.weights;
    const st = ctx.street;
    const rel = ctx.relations;
    // Страшно в квартале (Escalation): на улицу — реже, по домам — охотнее (карты — в общежитии, не на улице).
    const fear = ctx.escalation.enabled ? ctx.escalation.dread(this.self.x, this.self.y) : 0;
    const LS = ESCALATION.leisure;
    const out = fear === 2 ? LS.danger.out : fear === 1 ? LS.uneasy.out : 1;
    const homeMul = fear === 2 ? LS.danger.home : fear === 1 ? LS.uneasy.home : 1;
    // Привычки (у каждого свои любимые занятия) и одиночество (тянет к людям).
    const hab = (h: Parameters<typeof rel.habit>[1]): number => (rel?.enabled ? rel.habit(this.self, h) : 1);
    const lonely = rel?.enabled && rel.lonely(this.self) ? RELATIONS.friends.lonelyMul : 1;
    const m = (k: Parameters<typeof R.weight>[1]): number => R.weight(this.self, k) * (k === 'family' ? 1 : hab(k)) * (k === 'chat' ? lonely : 1);
    // Скамейки — только при зелёном коде; родня — если есть семья; карты — в общежитиях.
    const bench = ctx.war.code === 'green' && st.benches.length ? W.bench * m('bench') * out : 0;
    const family = this.self.family >= 0 ? W.family * m('family') * out : 0;
    // Рабочим ТС засиживаться за картами некогда.
    const cards = st.tables.length && this.self.faction !== 'cwu' ? W.cards * m('cards') : 0;
    const notice = st.boards.length ? W.notice * m('notice') * out : 0;
    // По лавкам проспекта — при зелёном коде и если лавка неподалёку.
    const shopping = ctx.war.code === 'green' && ctx.shops?.shopNear(this.self) ? ARBAT.visit.weight * m('shopping') * out : 0;
    const chat = W.chat * m('chat') * out;
    const barrel = W.barrel * m('barrel') * out;
    const homeW = W.home * m('home') * homeMul;
    // Нужды: курят только курильщики; курево есть, а давно не курил — тянет сильнее.
    const nd = ctx.needs?.enabled ? ctx.needs : null;
    const smoke = nd && !nd.smoker(this.self) ? 0 : W.smoke * m('smoke') * out * (nd && nd.of(this.self).tobacco < NEEDS.tobacco.want && this.self.inventory.has('cigarettes') ? 2 : 1);
    // Друзья (не родня): в гости, чем общительнее и одиночнее — тем охотнее.
    const friend = rel?.enabled && rel.circle(this.self, 'friends', false).length ? RELATIONS.friends.weight * m('family') * (0.4 + rel.persona(this.self).social) * lonely * out : 0;
    // Памятные места: близкие погибшего идут охотно, чужие — изредка, если мемориал рядом.
    const mourn = this.mournWeight();
    const lounge = st.leaning ? W.lounge * out : 0;
    let r = ctx.rng.range(0, chat + barrel + homeW + bench + family + cards + smoke + notice + shopping + friend + mourn + lounge);
    if ((r -= shopping) < 0) return 'shopping';
    if ((r -= chat) < 0) return this.startChat() ? 'chat' : null;
    if ((r -= barrel) < 0) return 'barrel';
    if ((r -= bench) < 0) return 'bench';
    if ((r -= family) < 0) return this.startFamilyChat() ? 'chat' : 'home';
    if ((r -= friend) < 0) return this.startFriendChat() ? 'chat' : null;
    if ((r -= cards) < 0) return 'cards';
    if ((r -= smoke) < 0) return 'smoke';
    if ((r -= notice) < 0) return 'notice';
    if ((r -= mourn) < 0) return this.memorial ? 'mourn' : null;
    if ((r -= lounge) < 0) return 'lounge';
    return 'home';
  }

  /**
   * Вес занятия «mourn» (и выбор мемориала в this.memorial): близкому погибшего (Memorials.forVisitor) — weight × kinMul,
   * чужому — weight, если мемориал ближе seek px и не ночь. Не чаще раза в cooldown с; не в квартале с комендантским часом.
   */
  private mournWeight(): number {
    const { self, ctx } = this;
    const M = STREET.mourn;
    this.memorial = null;
    const mem = ctx.memorials;
    if (!mem?.enabled || !mem.list.length || ctx.war.curfew || ctx.law.now - this.lastMourn < M.cooldown) return 0;
    let m = mem.forVisitor(self);
    const kin = !!m;
    if (!m) {
      if (ctx.routine.night) return 0;
      m = mem.nearest(self.x, self.y, M.seek);
    }
    if (!m || ctx.law.now > m.until || (ctx.escalation.enabled && ctx.escalation.tierAt(m.x, m.y) === 3)) return 0;
    this.memorial = m;
    this.mournKin = kin;
    return M.weight * (kin ? M.kinMul : 1);
  }

  /** Беседа окончена: оба расходятся (иногда ведущий уводит собеседника гулять вместе). */
  endChat(stroll: boolean): void {
    const p = this.partner;
    const { ctx } = this;
    this.partner = null;
    this.lastChat = ctx.law.now;
    const pb = p?.brain instanceof CitizenBrain && p.brain.partner === this.self ? p.brain : null;
    if (pb) {
      pb.partner = null;
      pb.lastChat = ctx.law.now;
    }
    // Ссора: иногда разговор кончается дракой.
    if (pb && p && ctx.brawls && this.fsm.current === 'chat') {
      ctx.brawls.quarrel(this.self, p);
      if (ctx.brawls.fighting(this.self)) return;
    }
    if (stroll && pb && p) {
      const goal = this.pickGoal();
      const side = goal >= 0 ? randomAnchorAround({ x: ctx.nav.worldX(goal), y: ctx.nav.worldY(goal) }, ctx, 1, 3, this.leisureAvoid) : -1;
      if (goal >= 0 && side >= 0) {
        this.mover.speed = pb.mover.speed = Math.min(this.walkSpeed, pb.walkSpeed);
        pb.leisureRoute();
        this.mover.goTo(this.self, ctx, goal);
        pb.mover.goTo(p, ctx, side);
        this.fsm.change('walk');
        pb.fsm.change('walk');
        return;
      }
    }
    if (pb && pb.fsm.current === 'chat') {
      pb.idleLeft = ctx.rng.range(1, 3);
      pb.fsm.change('idle');
    }
    if (this.fsm.current === 'chat') {
      this.idleLeft = ctx.rng.range(1, 3);
      this.fsm.change('idle');
    }
  }

  /**
   * Район банды опасен для чужих: боец на своём районе гонит чужака рядом (реплика), а ночью с шансом
   * GANGS.turf.nightRob сразу грабит (без случайности днём — не сдвигает общий поток rng).
   */
  private turfWatch(dt: number): void {
    this.turfTimer -= dt;
    if (this.turfTimer > 0) return;
    this.turfTimer = 1;
    const { self, ctx } = this;
    const now = ctx.law.now;
    const g = ctx.gangs?.of(self);
    if (!g || now < this.turfWarnAt || this.job || !ctx.gangs.inTurf(g, self.x, self.y)) return;
    const T = GANGS.turf;
    for (const o of ctx.entities.near(self.x, self.y, T.warn, near2)) {
      if (o === self || !o.alive || o.gang >= 0 || o.downed || o.law.phase !== 'none') continue;
      const f = apparentFaction(o);
      if (f !== 'citizen' && f !== 'cwu') continue;
      if (!lineOfSight(ctx.map, self.x, self.y, o.x, o.y)) continue;
      this.turfWarnAt = now + T.warnEvery;
      const L = GANGS.lines.turf;
      self.say(phrase(ctx.rng, self, L), now, 2);
      if (ctx.routine.night && o.money >= CRIME.npc.minMoney && ctx.crime.robOk(self, o) && !this.cpInSight(260) && ctx.rng.chance(T.nightRob)) {
        this.job = { kind: 'rob', victim: o, left: CRIME.rob.time, until: now + CRIME.npc.giveUp, repath: 0, threatened: false };
        this.fsm.change('work');
      }
      return;
    }
  }

  /** Повстанец: заметил ВС рядом — уходит в сторону (не бегом, чтобы не привлечь внимание). */
  private watchForCp(dt: number): void {
    this.cpCheck -= dt;
    if (this.cpCheck > 0) return;
    this.cpCheck = 0.6;
    for (const o of this.ctx.entities.near(this.self.x, this.self.y, 150, near)) {
      if (!FACTIONS[o.faction].authority || !this.ctx.law.canSee(this.self, o)) continue;
      const goal = this.goalAwayFrom(o.x, o.y);
      if (goal >= 0) {
        this.mover.speed = this.walkSpeed;
        this.mover.goTo(this.self, this.ctx, goal);
        if (this.fsm.current !== 'walk') this.fsm.change('walk');
      }
      return;
    }
  }

  goalAwayFrom(x: number, y: number): number {
    let best = -1;
    let bestD = -1;
    // Боец банды один — уходит по своему району, если есть куда.
    const g = this.soloGang();
    for (let k = 0; k < 8; k++) {
      const a = randomAnchorAround(this.self, this.ctx, 12, 40, this.avoid);
      if (a < 0) continue;
      const d = Math.hypot(this.ctx.nav.worldX(a) - x, this.ctx.nav.worldY(a) - y) + (g && this.ctx.gangs.anchorInTurf(g, a) ? 1e5 : 0);
      if (d > bestD) {
        bestD = d;
        best = a;
      }
    }
    return best;
  }

  /** Драка на кулаках (Brawls): бросить занятие и драться. */
  startBrawl(): void {
    if (this.partner) this.endChat(false);
    this.fsm.change('brawl');
  }

  /** Драка кончилась: нокаут — постоять, оклематься; иначе — дальше по своим делам. */
  endBrawl(ko: boolean): void {
    if (this.fsm.current !== 'brawl') return;
    this.idleLeft = ko ? this.ctx.rng.range(4, 7) : this.ctx.rng.range(1, 3);
    this.fsm.change('idle');
  }

  /** Убежать от обидчика (не стал драться). */
  fleeFrom(a: Character): void {
    this.self.panicUntil = this.ctx.law.now + this.ctx.rng.range(3, 5);
    this.panicFrom = { x: a.x, y: a.y };
    this.ctx.senses?.frighten(this.self, SENSES.fear.panic, { x: a.x, y: a.y }, a, 0);
    this.fsm.change('panic');
  }

  /**
   * Страх (config/senses.ts): паника — бежать прочь и кричать (в помещении — переждать на месте), испуг — уйти в
   * укрытие, насторожился — оглянуться; успокоился — отнести донос ВС, если собирался. true — сменил состояние.
   */
  private react(cur: string): boolean {
    const { self, ctx } = this;
    const S = ctx.senses;
    if (self.isPlayer || self.faction === 'rebel' || self.gang >= 0) return false;
    if (ctx.tavern?.snug(self)) return false;
    const now = ctx.law.now;
    const tier = S.tier(self);
    const brk = this.fearBreak(cur);
    if (tier === 3) {
      if (cur === 'panic' || (cur === 'hide' && !this.hideHere) || brk === 0) return false;
      if (cur === 'hide') return false;
      // Уже в помещении (дома, в подъезде, в лавке) — не выбегать на улицу, а переждать.
      if (!ctx.war.outdoors(self)) {
        this.hideHere = true;
        this.fsm.change('hide');
        return true;
      }
      // Идёт домой по улице (укрытие, визит домой) — путь не бросает и не прячется посреди улицы: быстрым шагом дальше.
      if (cur === 'home' || cur === 'shelter') {
        this.hurryHome(now);
        return false;
      }
      self.panicUntil = now + S.rng.range(SENSES.panic.time[0], SENSES.panic.time[1]) * (ctx.relations?.panicMul(self) ?? 1);
      this.panicFrom = { x: self.fearX, y: self.fearY };
      this.fsm.change('panic');
      return true;
    }
    if (tier === 2) {
      if (cur === 'panic' || cur === 'hide' || brk !== 2) return false;
      this.hideHere = !ctx.war.outdoors(self);
      this.fsm.change('hide');
      return true;
    }
    if (tier === 1 && (cur === 'walk' || cur === 'idle') && this.glanceUntil <= now && now - this.alertAt > 6) {
      // Насторожился: остановился, оглянулся на звук.
      this.alertAt = now;
      if (cur === 'walk') {
        this.glanceGoal = this.mover.goal;
        this.mover.stop();
      } else this.idleLeft = Math.max(this.idleLeft, 2);
      this.glanceUntil = now + S.rng.range(1.5, 3.5);
      this.glanceDir = Math.atan2(self.fearY - self.y, self.fearX - self.x);
      if (S.rng.chance(0.2) && !(self.speech && self.speech.until > now)) self.say(phrase(S.rng, self, SENSES.lines.alert), now, 1.6);
    }
    // Успокоился — отнести донос (если есть кому сказать).
    const tip = this.tip;
    if (tip && tier <= 1 && now >= this.tipRetry && (cur === 'idle' || cur === 'walk' || LEISURE.has(cur))) {
      if (now > tip.until) {
        this.tip = null;
        return false;
      }
      this.tipRetry = now + 12;
      const to = ctx.suspects?.reportTarget(self, tip);
      if (to) {
        this.reportTo = to;
        this.fsm.change('report');
        return true;
      }
    }
    return false;
  }

  /** Слово у мемориала: близкий — по имени погибшего, прохожий — сочувственное. */
  mournSay(m: Memorial, now: number): void {
    const { self, ctx } = this;
    if (self.speech && self.speech.until > now) return;
    const M = STREET.mourn;
    self.say(phrase(ctx.rng, self, this.mournKin ? M.lines : M.strangerLines).replace(/\{name\}/g, m.name), now, 3);
  }

  /** Напуган на пути домой: быстрым шагом (не бегом — бег нарушение), иногда вырывается слово. */
  private hurryHome(now: number): void {
    const { self, ctx } = this;
    const S = ctx.senses;
    this.mover.speed = Math.max(this.mover.speed, Math.min(this.walkSpeed * SENSES.hide.speed, LAW.runSpeed - 8));
    if (now - this.alertAt > 6 && !(self.speech && self.speech.until > now)) {
      this.alertAt = now;
      if (S.rng.chance(0.4)) self.say(phrase(S.rng, self, SENSES.lines.hide), now, 1.8);
    }
  }

  /** Насколько занятие держит при страхе: 2 — бросит при испуге, 3 — только при панике, 0 — не бросит. */
  private fearBreak(cur: string): 0 | 2 | 3 {
    switch (cur) {
      case 'stopped':
      case 'flee':
      case 'brawl':
      case 'crew':
        return 0;
      case 'home':
      case 'shelter':
      case 'riot':
      case 'report':
      case 'protest':
        return 3;
      case 'gawk':
        return this.gawk?.grieve ? 3 : 2;
      case 'work': {
        const k = this.job?.kind;
        // С грузом, у раздачи, лечит — бросит только в панике; вор и бандит на деле — сами угроза.
        if (k === 'pickpocket' || k === 'rob' || k === 'loot' || k === 'shank') return 0;
        return k === 'dispense' || k === 'haul' || k === 'armory' || k === 'deliver' || k === 'supply' || k === 'heal' ? 3 : 2;
      }
      default:
        return 2;
    }
  }

  /**
   * Увидел человека со стволом (Senses, SENSES.armed): ствол на него вплотную — замер, руки вверх («Не стреляй!»);
   * иначе — вскрик «у него ствол!» (не чаще barkEvery с). Испуг и бегство решает страх (react).
   */
  /**
   * Держат на месте под стволом (рейд — «лицом в пол», заложник): руки вверх, лицом к by, sec с (продлевается);
   * by = null — отпустить.
   */
  holdStill(by: Character | null, sec: number): void {
    const now = this.ctx.law.now;
    if (!by || sec <= 0) {
      this.freezeUntil = 0;
      this.freezeBy = null;
      return;
    }
    if (this.freezeUntil <= now || this.freezeBy !== by) this.freezeSince = now;
    this.freezeUntil = Math.max(this.freezeUntil, now + sec);
    this.freezeBy = by;
  }

  sawArmed(actor: Character, aimed: boolean, d: number): void {
    const { self, ctx } = this;
    if (self.isPlayer || self.gang >= 0 || self.faction === 'rebel' || self.law.phase !== 'none') return;
    const S = ctx.senses;
    const A = SENSES.armed;
    const now = ctx.law.now;
    const cur = this.fsm.current;
    const quiet = !(self.speech && self.speech.until > now);
    const cooled = this.freezeCoolBy === actor && now < this.freezeCoolUntil;
    if (aimed && d < A.aim.freeze && !cooled && cur !== 'brawl' && cur !== 'crew' && cur !== 'report') {
      // Стоит под стволом дольше hold — хватит: дальше страх решает (отступить, спрятаться), этот стрелок не замораживает.
      if (this.freezeUntil > now && this.freezeBy === actor && now - this.freezeSince > A.aim.hold) {
        this.freezeUntil = 0;
        this.freezeCoolBy = actor;
        this.freezeCoolUntil = now + A.aim.cool;
        return;
      }
      if (this.freezeUntil <= now || this.freezeBy !== actor) this.freezeSince = now;
      if (this.freezeUntil <= now) {
        S.stats.freezes++;
        if (quiet) self.say(phrase(S.rng, self, SENSES.lines.aimed), now, 2);
        this.armedBarkAt = now;
      }
      this.freezeUntil = now + S.rng.range(A.aim.time[0], A.aim.time[1]);
      this.freezeBy = actor;
      return;
    }
    if (quiet && now - this.armedBarkAt > A.barkEvery && S.rng.chance(0.5)) {
      this.armedBarkAt = now;
      self.say(phrase(S.rng, self, aimed ? SENSES.lines.aimed : SENSES.lines.armed), now, 1.8);
    }
  }

  /** Увидел тело (Senses): близкий — горевать у тела, любопытный — постоять поглазеть, остальные — мимо. */
  sawBody(k: Corpse): void {
    const { self, ctx } = this;
    const cur = this.fsm.current;
    if (this.gawk || self.isPlayer || self.gang >= 0 || self.faction === 'rebel' || self.law.phase !== 'none') return;
    const S = ctx.senses;
    const rel = ctx.relations;
    const grieve = !!rel?.enabled && k.pid >= 0 && rel.lovesPid(self, k.pid);
    const tier = S.tier(self);
    if (tier >= 3 || (!grieve && tier >= 2)) return;
    if (!(cur === 'idle' || cur === 'walk' || LEISURE.has(cur) || (grieve && (cur === 'queue' || cur === 'work')))) return;
    const B = SENSES.body;
    if (!grieve) {
      if ((k.gawkers ?? 0) >= B.max || !this.street) return;
      const social = rel ? rel.persona(self).social : 0.5;
      if (!S.rng.chance(B.curious * (0.5 + social))) return;
      S.stats.gawks++;
    } else S.stats.grieves++;
    k.gawkers = (k.gawkers ?? 0) + 1;
    this.gawk = { corpse: k, until: ctx.law.now + (grieve ? B.grieve : S.rng.range(B.time[0], B.time[1])), grieve, said: false };
    this.fsm.change('gawk');
  }

  /** Свидетель решил донести (Suspects): как успокоится — к ближайшему ВС. */
  queueReport(tip: Tip): void {
    this.tip = tip;
    this.tipRetry = 0;
  }

  /**
   * Укрытие, по порядку: свой дом неподалёку (не в сторону угрозы); ближайшее помещение — комната, подъезд, двор
   * (BFS по якорям, затем список укрытий войны); и только если помещений нет — место за стенами, откуда угрозу не видно.
   */
  hideGoal(): number {
    const { self, ctx } = this;
    const H = SENSES.hide;
    const C = STREET.curfew;
    const fx = self.fearX;
    const fy = self.fearY;
    const myD = Math.hypot(self.x - fx, self.y - fy);
    const d = ctx.housing?.of(self);
    if (d) {
      const p = d.at;
      const toHome = Math.hypot(p.x - self.x, p.y - self.y);
      // Дом — не мимо угрозы: от угрозы не ближе, чем сейчас (или угроза совсем далеко).
      if (toHome <= H.homeWithin && (Math.hypot(p.x - fx, p.y - fy) >= myD * 0.8 || myD > 400)) {
        const spot = ctx.housing.spot(d, false);
        const a = ctx.nav.nearestWalkable(spot.x, spot.y, 1);
        if (a >= 0) return a;
      }
    }
    const nav = ctx.nav;
    const start = nav.nearestWalkable(self.x, self.y, 2);
    if (start < 0) return -1;
    const map = ctx.map;
    const ts = map.tileSize;
    const blocked = (i: number): boolean => Math.hypot(nav.worldX(i) - fx, nav.worldY(i) - fy) < 96 || this.avoid.has(nav.zone[i]);
    // Ближайшее помещение (не дверной проём: в нём не спрятаться), не мимо угрозы.
    const path = ctx.bfs.search(
      start,
      H.seek,
      blocked,
      (i) => {
        const x = nav.worldX(i);
        const y = nav.worldY(i);
        const t = map.tileAt(Math.floor(x / ts), Math.floor(y / ts));
        if (t !== T.INTERIOR && t !== T.COURTYARD) return false;
        return Math.hypot(x - fx, y - fy) >= myD * 0.9;
      },
    );
    if (path && path.length) return path[path.length - 1];
    // Поиск оборвался (далеко или нет прохода) — укрытие из списка войны: ближайшее по прямой, подальше от угрозы.
    let best = -1;
    let bestD: number = C.hideReach;
    for (const a of ctx.war.shelters) {
      const x = nav.worldX(a);
      const y = nav.worldY(a);
      const dd = Math.hypot(x - self.x, y - self.y);
      if (dd >= bestD || Math.hypot(x - fx, y - fy) < Math.max(96, myD * 0.9) || this.avoid.has(nav.zone[a])) continue;
      bestD = dd;
      best = a;
    }
    if (best >= 0) return best;
    // Помещений нет: за ближайшими стенами, откуда угрозу не видно (и подальше от неё).
    const cover = ctx.bfs.search(
      start,
      C.coverNodes,
      blocked,
      () => false,
      (i) => {
        const x = nav.worldX(i);
        const y = nav.worldY(i);
        return (lineOfSight(map, x, y, fx, fy) ? 0 : 1000) + Math.min(Math.hypot(x - fx, y - fy), 500) - Math.hypot(x - self.x, y - self.y) * 0.5;
      },
    );
    return cover && cover.length ? cover[cover.length - 1] : -1;
  }

  /** Зевака: остановиться и поглазеть на драку. */
  watchFight(x: number, y: number): void {
    const cur = this.fsm.current;
    if (this.ctx.combat.melee.arts && this.street && (cur === 'walk' || cur === 'idle')) this.ring = { x, y, until: this.ctx.law.now + 1.5 };
    if ((cur !== 'walk' && cur !== 'idle') || this.glanceUntil > this.ctx.law.now || !this.street) return;
    const now = this.ctx.law.now;
    if (cur === 'walk') {
      this.glanceGoal = this.mover.goal;
      this.mover.stop();
    } else this.idleLeft = Math.max(this.idleLeft, BRAWL.watchTime[0]);
    this.glanceUntil = now + this.ctx.rng.range(BRAWL.watchTime[0], BRAWL.watchTime[1]);
    this.glanceDir = Math.atan2(y - this.self.y, x - this.self.x);
    this.self.facing = this.glanceDir;
    if (this.ctx.rng.chance(0.25)) this.self.say(this.ctx.rng.pick(BRAWL.lines.watch), now, 2);
  }

  /** Глазеет на драку (стоит в кругу или сидит в баре) — может ахнуть. */
  get watching(): boolean {
    return (this.ring !== null && this.ring.until > this.ctx.law.now) || this.fsm.current === 'bar';
  }

  /** Круг зевак: подошёл поближе, но не под удар; лицом к драке. true — смотрит. */
  ringStep(dt: number): boolean {
    const g = this.ring;
    const { self } = this;
    if (!g) return false;
    if (g.until <= this.ctx.law.now) {
      this.ring = null;
      return false;
    }
    const C = MARTIAL.crowd;
    const dx = g.x - self.x;
    const dy = g.y - self.y;
    const d = Math.hypot(dx, dy) || 1;
    const r = C.ring[0] + (C.ring[1] - C.ring[0]) * ((self.pid * 0.6180339) % 1);
    this.glanceDir = Math.atan2(dy, dx);
    turnTowards(self, this.glanceDir, dt, 6);
    const off = d - r;
    if (Math.abs(off) > 9) {
      const v = this.walkSpeed * C.speed * Math.sign(off);
      this.mover.drive((dx / d) * v, (dy / d) * v);
    }
    return true;
  }

  /**
   * Распорядок: пора спать (горожане, ТС, поднадзорные без дома — нет; бандиты и воры — днём). Не в паре
   * банды по городу, не в розыске, не грузчик и не оружейник склада (склад работает круглые сутки).
   */
  bedtime(): boolean {
    const { ctx, self } = this;
    if (!ctx.routine.enabled || self.isPlayer || self.faction === 'rebel' || self.faction === 'vort') return false;
    if (this.inCrew || this.escort.length || self.law.wanted || ctx.war.code === 'red') return false;
    if (self.profession === 'loader' || self.profession === 'armorer' || self.profession === 'cook' || self.profession === 'packer') return false;
    return ctx.routine.asleepTime(self);
  }

  /**
   * Торговля (docs/commerce.md): курьер с коробкой или докер с гружёной тележкой — работа прервалась (проверка ВС,
   * тревога, конец смены) — сперва доносит груз, а не идёт домой, в лавку или гулять с ним до утра.
   */
  private resumeHaul(): Job | null {
    const { ctx, self } = this;
    // Подёнщик после проверки ВС — обратно к своему наряду (systems/Earnings), если тот ещё свободен.
    const back = ctx.earnings?.enabled && !self.isPlayer ? ctx.earnings.resume(self) : null;
    if (back) return this.dayJob(back);
    if (!ctx.commerce?.enabled || self.isPlayer || self.law.phase !== 'none') return null;
    // Подёнщик (systems/Earnings) тоже доносит груз своего наряда.
    const day = !!ctx.earnings?.working(self);
    if ((self.profession === 'packer' || day) && self.cart && self.load.length && ctx.supply.store) {
      return { kind: 'dock', until: ctx.law.now + SUPPLY.cart.giveUp, dock: null, t: 0 };
    }
    if ((self.profession !== 'courier' && !day) || !self.carrying || !self.load.length) return null;
    if (self.load.some((r) => r.item === 'ration')) return { kind: 'deliver', carry: true };
    const t = ctx.shops?.supplyNeed(self.load);
    if (!t) return null;
    ctx.shops.claimSupply(self, t);
    return { kind: 'supply', target: t, carry: true };
  }

  /** Наряд подёнщика (systems/Earnings) — работа мозга: тележка у штабеля, коробка в лавку, уборка. */
  private dayJob(t: DayTask): Job {
    if (t.kind === 'dock') return { kind: 'dock', until: this.ctx.law.now + SUPPLY.cart.giveUp, dock: t.dock, t: 0 };
    if (t.kind === 'supply') return { kind: 'supply', target: t.target, carry: false };
    if (t.kind === 'shift') return { kind: 'shift', bench: t.bench, t: 0 };
    return { kind: 'clean', pile: t.pile };
  }

  /** Что делать после паузы: работа, очередь, магазин или прогулка. */
  decide(): string {
    const { ctx, self } = this;
    const eco = ctx.economy;
    const haul = this.resumeHaul();
    if (haul) {
      this.job = haul;
      return 'work';
    }
    // Бар «Перекат» (systems/Tavern): гость или работник — туда (и досиживает за полночь).
    if (ctx.tavern?.wants(self) && self.law.phase === 'none') return 'bar';
    // Распорядок: пора спать — домой, в кровать (до утра).
    if (this.bedtime()) {
      this.nightSleep = true;
      // Ужин перед сном — тем, что есть с собой.
      if (self.hunger < ECONOMY.hunger.supperBelow) {
        const food = self.inventory.slots.find((s) => ITEMS[s.id].food);
        if (food) eco.use(self, food.id);
      }
      if (ctx.rng.chance(0.35)) self.say(ctx.rng.pick(ROUTINE.lines.bed), ctx.law.now, 2);
      return 'home';
    }
    // Митинг (systems/Protests): позвали — освободился от дела и идёт к месту.
    if (this.protest && this.protest.phase !== 'over' && self.law.phase === 'none') return 'protest';
    // Горе: пока горюет по близкому — больше сидит дома, а не бродит по улицам (каждое второе решение).
    if (ctx.relations?.mourning(self) && ctx.housing?.of(self) && this.mournTurn++ % 2 === 0) return 'home';
    // Ушёл от погони (Pursuit): залёг — больше сидит дома, на улицу реже.
    if (((ctx.pursuit?.enabled && ctx.pursuit.lyingLow(self)) || ctx.underworld?.lyingLow(self)) && ctx.housing?.of(self) && this.mournTurn++ % 2 === 0) return 'home';
    // Семейный ужин (systems/Households): час настал — домой, за стол; голодный с запасом дома — тоже домой.
    const hh = ctx.households?.enabled && self.law.phase === 'none' && !this.inCrew ? ctx.households : null;
    if (hh) {
      const hungry = this.starving();
      const fed = hungry && hh.fedAtHome(self);
      const table = !hungry || fed ? hh.supperCall(self) : 0;
      if (table > 0 || (fed && ctx.law.now >= this.homeMeal)) {
        this.homeMeal = ctx.law.now + 90;
        this.hostUntil = table > 0 ? table : ctx.law.now + 45;
        return 'home';
      }
    }
    // Голод важнее дел: без еды и голоднее seekBelow — в очередь за пайком, в столовую за супом или в лавку.
    if (this.starving()) {
      // Паёк по карточке (systems/Rations): и к окну, которое вот-вот откроется.
      const R = ctx.rations?.enabled ? ctx.rations : null;
      if ((eco.open || (R !== null && R.soon)) && !eco.hasBeenServed(self) && self.faction !== 'rebel' && (R === null || R.room(self)) && this.pairedFor(eco.window)) {
        this.consideredCycle = R ? R.cycleKey : eco.cycle;
        return 'queue';
      }
      const hustler = self.profession === 'thief' || self.profession === 'bandit' || self.gang >= 0;
      if (self.faction === 'citizen' && !hustler && ctx.shops?.wantsMeal(self)) return 'canteen';
      if (ctx.needs?.enabled) {
        // Нужды: за едой — в ближайшую открытую лавку, где она есть (булочная, кафе, ларёк, магазин ТС).
        const w = ctx.needs.want(self, true);
        if (w && this.pairedFor(w.shop.front)) return this.goShopping(w);
      } else if (this.shopSells() && self.money >= (ITEMS.bread.price ?? 6) && this.pairedFor(eco.shopCounter!)) return 'shop';
    }
    // План дня (systems/DayPlan): ждёт гостя — дома; подошёл час своего дела — любимое место, в гости, искать работу.
    const plan = this.planned();
    if (plan) return plan;
    // Дела дома (systems/HomeMarket, systems/HotGoods): с отложенным — в жилконтору, обокрали — к скупщику.
    if (hh && ctx.homeMarket?.fetch(self)) {
      this.hostUntil = ctx.law.now + HOME_MARKET.trip.home;
      return 'home';
    }
    const job = (hh && tripFor(this)) ?? visitFor(this) ?? this.pickJob() ?? this.benchJob();
    if (job) {
      this.job = job;
      return 'work';
    }
    // Жёлтый код или режим в квартале: боец банды не отсиживается в общаге — гуляет по своему району.
    if (this.roaming && ctx.rng.chance(GANGS.life.roam)) return 'walk';
    // Пора заглянуть домой (свой дом — у каждого жителя).
    const home = ctx.housing?.of(self);
    if (home && ctx.law.now >= this.nextHome && Math.hypot(home.at.x - self.x, home.at.y - self.y) < HOUSING.visit.seek) return 'home';
    if (self.faction === 'vort') return 'walk';
    // Нужды: кончилось курево, мыло, газета, проголодался, ранен — в лавку, где это есть (а не по жребию).
    if (ctx.needs?.enabled && !this.inCrew) {
      const w = ctx.needs.want(self);
      if (w && this.pairedFor(w.shop.front)) return this.goShopping(w);
    }
    const rations = ctx.rations?.enabled ? ctx.rations : null;
    if (rations) {
      // Паёк по карточке: к окну, которое открыто или вот-вот откроется, — по нужде (Rations.wants), раз за раздачу.
      if (this.rationNow(rations)) return 'queue';
    } else if (eco.open && eco.cycle !== this.consideredCycle && !eco.hasBeenServed(self) && self.faction !== 'rebel') {
      this.consideredCycle = eco.cycle;
      if (ctx.rng.chance(ECONOMY.rations.npcJoinChance) && this.pairedFor(eco.window)) return 'queue';
    }
    // Горожанин с едой проголодался — поесть за столом в общей столовой (не при красном коде; у ТС
    // своя столовая в штабе).
    const hustler = self.profession === 'thief' || self.profession === 'bandit' || self.gang >= 0;
    if (self.faction === 'citizen' && !hustler && ctx.war.code !== 'red' && ctx.shops?.wantsMeal(self) && ctx.rng.chance(ctx.shops.foodOf(self) ? ARBAT.meal.chance : ARBAT.meal.soupChance)) return 'canteen';
    if (!ctx.needs?.enabled && eco.shopCounter && self.money >= 6 && self.hunger < 75 && ctx.rng.chance(ECONOMY.shop.npcVisitChance) && this.shopSells() && this.pairedFor(eco.shopCounter)) return 'shop';
    return this.streetActivity() ?? 'walk';
  }

  /** Боец банды при жёлтом коде или режиме в своём квартале (GANGS.life): держится улиц своего района. */
  private get roaming(): boolean {
    const { ctx, self } = this;
    return self.gang >= 0 && self.profession === 'bandit' && !!ctx.gangs?.life && (ctx.war.code === 'yellow' || (ctx.war.code === 'green' && ctx.sectors?.enabled && ctx.escalation.tierAt(self.x, self.y) >= 2));
  }

  /** План дня: что делать по нему сейчас (состояние) или null — дел нет. */
  private planned(): string | null {
    const { ctx, self } = this;
    const dp = ctx.dayPlan;
    if (!dp?.enabled || self.law.phase !== 'none') return null;
    const now = ctx.law.now;
    // Шёл в гости, остановила проверка — после неё дальше, если ещё не поздно.
    const v = this.slot;
    if (v?.kind === 'visit' && v.other?.alive && !this.visitLate(v)) return 'visit';
    this.slot = null;
    const host = dp.hosting(self);
    if (host > now && ctx.housing?.of(self)) {
      if (this.hostUntil <= now && ctx.rng.chance(0.4)) self.say(phrase(ctx.rng, self, DAY_PLAN.lines.host), now, 2);
      this.hostUntil = host;
      return 'home';
    }
    const s = dp.due(self);
    return s ? this.startSlot(s) : null;
  }

  /** Начать дело по плану: любимое место, в гости, в штаб ТС за работой. */
  private startSlot(s: Slot): string | null {
    const { ctx, self } = this;
    const dp = ctx.dayPlan!;
    const L = DAY_PLAN.lines;
    const now = ctx.law.now;
    if (ctx.war.code === 'red' || ctx.war.curfew || this.districtCurfew()) return null;
    if (s.kind === 'haunt') {
      dp.stats.hauntGo++;
      if (ctx.rng.chance(0.3)) self.say(phrase(ctx.rng, self, L.haunt), now, 2);
      return 'haunt';
    }
    if (s.kind === 'visit') {
      const host = s.other;
      if (!host?.alive || !ctx.housing?.of(host)) return null;
      this.slot = s;
      dp.stats.visitGo++;
      ctx.locks?.invite(self, host);
      if (ctx.rng.chance(0.35)) {
        const h = (s.at + DAY_PLAN.dayStart) % 24;
        const hh = `${Math.floor(h)}:${String(Math.floor(((h % 1) * 60) / 10) * 10).padStart(2, '0')}`;
        self.say(phrase(ctx.rng, self, L.visit).replace('{name}', host.name).replace('{hour}', hh), now, 2.4);
      }
      return 'visit';
    }
    if (s.kind === 'job') {
      const hq = ctx.cwuHq;
      if (!hq?.present) return null;
      dp.stats.jobGo++;
      if (hq.vacancy() && hq.apply(self)) {
        dp.stats.applied++;
        if (ctx.rng.chance(0.4)) self.say(phrase(ctx.rng, self, L.job), now, 2);
        this.job = { kind: 'apply', until: now + CWU_HQ.hire.waitMax };
        return 'work';
      }
      // В штат не берут — смена в цехе (systems/Workshop); станки заняты — зайдёт позже.
      const shop = ctx.workshop;
      const day = ctx.earnings?.enabled ? ctx.earnings.shift(self) : null;
      if (day) {
        if (ctx.rng.chance(0.4)) self.say(phrase(ctx.rng, self, WORKSHOP.lines.come), now, 2);
        this.job = this.dayJob(day);
        return 'work';
      }
      if (shop?.enabled && shop.refusal(self) === 'full') {
        shop.stats.turned++;
        const again = ctx.routine.hour() + WORKSHOP.later.hours;
        if (again < WORKSHOP.later.until) {
          dp.add(self, 'job', again);
          self.say(phrase(ctx.rng, self, WORKSHOP.lines.full), now, 2.4);
          return null;
        }
      }
      // Мест нет — к доске объявлений, вдруг что есть.
      dp.stats.noJob++;
      ctx.relations?.think(self, 'jobless');
      self.say(phrase(ctx.rng, self, L.noJob), now, 2.4);
      return ctx.street?.boards.length ? 'notice' : null;
    }
    return null;
  }

  /** Визит уже не к месту: прошло больше часа после условленного (DayPlan: час — 1/24 суток). */
  private visitLate(s: Slot): boolean {
    const dp = this.ctx.dayPlan;
    return !dp || dp.hourNow() > s.end;
  }

  /**
   * Зона штурма (Response): был внутри, когда натянули ленту, — к точке p за лентой, дальше по своим делам. Занят
   * (работа, очередь, страх, проверка) — не трогать. true — пошёл.
   */
  leaveArea(p: Vec2): boolean {
    const cur = this.fsm.current;
    if (!LEAVABLE.has(cur) || this.inCrew || this.self.law.phase !== 'none') return false;
    this.ctx.scenes?.release(this.self);
    this.fsm.change('walk');
    this.errandRoute();
    if (!this.goToPoint(p)) return false;
    if (this.ctx.rng.chance(0.3)) this.self.say(phrase(this.ctx.rng, this.self, LINES_TAPE), this.ctx.law.now, 2);
    return true;
  }

  /** Перешёл натянутую ленту — его вернули: путь заново (в обход зоны штурма). */
  turnBack(): void {
    const cur = this.fsm.current;
    this.mover.stop();
    this.ctx.scenes?.release(this.self);
    if (LEAVABLE.has(cur) || cur === 'shopping' || cur === 'visit') {
      this.idleLeft = this.ctx.rng.range(0.4, 1.2);
      this.fsm.change('idle');
    }
  }

  /** В гости (план дня): беседа с хозяином, когда подошёл к нему. */
  visitChat(host: Character): boolean {
    return this.beginChat(host);
  }

  /** В лавку за нужным (systems/Needs): лавка и товар выбраны заранее. */
  private goShopping(w: Want): string {
    this.shopGo = w.shop;
    this.shopFor = w.item;
    return 'shopping';
  }

  /**
   * Работа по профессии: повар — раздача и прилавок; фасовщик — завод; курьер — коробки с завода
   * к будке; уборщик — поломки и мусор; медик ТС — раненые рядом; поднадзорный — мусор;
   * отброс общества — порыться в мусоре.
   */
  private pickJob(): Job | null {
    const { ctx, self } = this;
    const eco = ctx.economy;
    const labor = ctx.labor;
    // Лоялист — бумажная работа для Коменданта в канцелярии Управы (за столом, за плату).
    const PW = LABOR.paperwork;
    // Идёт раздача, а паёк не получен — сначала очередь.
    const rationsFirst = eco.open && !eco.hasBeenServed(self);
    const awake = !ctx.routine.enabled || ctx.routine.phaseOf(self) !== 'night';
    if (self.faction === 'citizen' && self.profession === 'citizen' && self.loyalty >= PW.minLoyalty && !rationsFirst && !ctx.war.curfew && awake && labor.desks.length && ctx.rng.chance(PW.chance)) {
      const desk = labor.claimDesk(self);
      if (desk) return { kind: 'paper', desk, until: ctx.law.now + ctx.rng.range(PW.time[0], PW.time[1]), nextPay: ctx.law.now + PW.payEvery };
    }
    // Штаб ТС: гражданин идёт устраиваться (если есть места), рабочий — на перерыв.
    const hq = ctx.cwuHq;
    if (hq?.present && !ctx.war.curfew && !rationsFirst && awake) {
      const H = CWU_HQ;
      // Лоялисты работают с бумагами в канцелярии — в штаб идут остальные.
      if (self.faction === 'citizen' && self.profession === 'citizen' && self.loyalty < PW.minLoyalty && !self.isPlayer && self.law.phase === 'none' && ctx.rng.chance(H.hire.chance) && hq.vacancy() && hq.apply(self)) {
        return { kind: 'apply', until: ctx.law.now + H.hire.waitMax };
      }
      // Склад на окраине — его рабочие отдыхают там же, в штаб не ходят.
      // Склад и лавки — свои перерывы: у продавца и повара столовой — дом и столовая после смены.
      const depot = self.profession === 'loader' || self.profession === 'armorer' || self.profession === 'vendor' || self.profession === 'canteen_cook';
      if (self.faction === 'cwu' && self.profession !== 'cwu_head' && !depot && !self.carrying && hq.restSpots.length && ctx.rng.chance(H.rest.chance)) {
        return { kind: 'rest', spot: ctx.rng.pick(hq.restSpots), until: ctx.law.now + ctx.rng.range(H.rest.time[0], H.rest.time[1]), lines: H.lines.rest };
      }
    }
    // Подёнщина (systems/Earnings): горожанину не хватает на квартплату и нужное — наряд ТС (пирс, лавка, мусор).
    const day = ctx.earnings?.enabled && !rationsFirst && awake ? ctx.earnings.offer(self) : null;
    if (day) return this.dayJob(day);
    // Распорядок: смена кончилась — работа ждёт до утра (склад и раздача — без смен).
    if (!ctx.routine.onShift(self)) {
      if (this.wasOnShift && ctx.rng.chance(0.5)) self.say(ctx.rng.pick(ROUTINE.lines.off), ctx.law.now, 2);
      this.wasOnShift = false;
      return null;
    }
    if (!this.wasOnShift && ctx.routine.enabled && ctx.rng.chance(0.4)) self.say(ctx.rng.pick(ROUTINE.lines.work), ctx.law.now, 2);
    this.wasOnShift = true;
    // Бездомный (systems/Households) кормится с мусорных куч, как отброс общества.
    if (self.profession === 'citizen' && ctx.households?.homeless(self)) {
      const pile = labor.trash.filter((p) => !p.searched).sort((a, b) => Math.hypot(a.x - self.x, a.y - self.y) - Math.hypot(b.x - self.x, b.y - self.y))[0];
      if (pile && ctx.rng.chance(0.35)) return { kind: 'scavenge', pile, left: LABOR.trash.searchTime };
    }
    switch (self.profession) {
      case 'gang_boss': {
        // Авторитет — в общаге у общака; иногда прогулка по району (null — уличная жизнь по району).
        const g = ctx.gangs?.of(self);
        if (!g || ctx.rng.chance(0.25)) return null;
        return { kind: 'rest', spot: g.hq, until: ctx.law.now + ctx.rng.range(40, 80), lines: GANGS.lines.boss };
      }
      case 'cwu_head': {
        // Глава ТС: к стойке, если ждут соискатели; иначе кабинет или обход штаба.
        if (!hq?.present) return null;
        if (hq.queue.length) return { kind: 'hire', until: ctx.law.now + 60 };
        const H = CWU_HQ.head;
        if (hq.roundSpots.length && ctx.rng.chance(H.roundChance)) {
          return { kind: 'rest', spot: ctx.rng.pick(hq.roundSpots), until: ctx.law.now + ctx.rng.range(H.round[0], H.round[1]), lines: CWU_HQ.lines.head };
        }
        return { kind: 'office', until: ctx.law.now + ctx.rng.range(H.desk[0], H.desk[1]) };
      }
      case 'cook': {
        // Паёк по карточке (systems/Rations): к окну — и заранее, пока оно вот-вот откроется.
        if ((eco.open || (ctx.rations?.enabled && ctx.rations.soon)) && (!eco.dispenser || eco.dispenser === self) && eco.claimDispenser(self)) return { kind: 'dispense' };
        // Магазин ТС на проспекте — со своим продавцом: повар только на раздаче.
        if (eco.shopCounter && !ctx.shops?.staffed.length && ctx.rng.chance(0.5)) {
          const busy = ctx.entities.near(eco.shopCounter.x, eco.shopCounter.y, 40).some((o) => o.profession === 'cook' && o !== self);
          if (!busy) return { kind: 'clerk', until: ctx.law.now + ctx.rng.range(40, 80) };
        }
        return null;
      }
      case 'packer': {
        // Докер: тележка гружёная — на склад штаба ТС; иначе штабель у пирса, где есть что везти; нет — ждать баржу.
        const P = ctx.supply;
        if (!P.store || !P.present) return null;
        const until = ctx.law.now + SUPPLY.cart.giveUp;
        if (self.cart && self.load.length) return { kind: 'dock', until, dock: null, t: 0 };
        const k = P.claim(self);
        if (k) return { kind: 'dock', until, dock: k, t: 0 };
        if (!P.waitSpot) return null;
        return { kind: 'rest', spot: { x: P.waitSpot.x + P.rng.range(-24, 24), y: P.waitSpot.y + P.rng.range(-24, 24) }, until: ctx.law.now + P.rng.range(6, 12), lines: SUPPLY.lines.wait };
      }
      case 'loader': {
        // Склад Протектората: маяк, ящики с крыльца — по местам, расходный стеллаж у окна, конвой на КПП.
        // Нечего — борт на подлёте: ждать на крыльце у двери; иначе — в бытовке за столом.
        const A = ctx.arsenal;
        if (!A?.present || ctx.war.code === 'red') return null;
        const task = A.loaderTask(self);
        if (task) return { kind: 'haul', task, carry: false, until: ctx.law.now + ARSENAL.work.giveUp };
        if (A.shipInbound && A.waitSpot) {
          if (ctx.rng.chance(0.5)) self.say(ctx.rng.pick(ARSENAL.lines.alarm), ctx.law.now, 2);
          return { kind: 'rest', spot: { x: A.waitSpot.x + ctx.rng.range(-24, 24), y: A.waitSpot.y + ctx.rng.range(-8, 8) }, until: ctx.law.now + 4, lines: ARSENAL.lines.loader };
        }
        return A.restSpots.length ? { kind: 'rest', spot: ctx.rng.pick(A.restSpots), until: ctx.law.now + ctx.rng.range(6, 12), lines: ARSENAL.lines.rest } : null;
      }
      case 'armorer': {
        // Оружейник: стволы из ящиков на ремонт — за верстак, потом на стойки зала; нет — проверка ящиков.
        const A = ctx.arsenal;
        if (!A?.present || ctx.war.code === 'red') return null;
        const task = A.armorerTask(self);
        if (task) return { kind: 'armory', task, stage: 'pick', until: ctx.law.now + ARSENAL.work.giveUp, t: 0 };
        return A.restSpots.length ? { kind: 'rest', spot: ctx.rng.pick(A.restSpots), until: ctx.law.now + ctx.rng.range(10, 20), lines: ARSENAL.lines.rest } : null;
      }
      case 'courier': {
        // Будка раздачи почти пуста — туда; иначе лавки, ларьки и столовая проспекта, где товара меньше
        // всего; им ничего не нужно — снова будка, пока есть место.
        // Коробки — со склада штаба ТС (товар с барж): рационы в будку, остальное — по полкам лавок.
        const P = ctx.supply;
        const boothUrgent = eco.rationStock < labor.boothMax * LABOR.booth.urgent;
        if (self.carrying) {
          if (self.load.some((r) => r.item === 'ration')) return { kind: 'deliver', carry: true };
          // С торговлей — туда, где ждут что-то из коробки в руках (прерванная доставка).
          const t = ctx.shops?.supplyNeed(self.load);
          if (t) {
            ctx.shops.claimSupply(self, t);
            return { kind: 'supply', target: t, carry: true };
          }
          return { kind: 'deliver', carry: true };
        }
        if (!P.store) return null;
        if (boothUrgent && P.count('ration') > 0) return { kind: 'deliver', carry: false };
        const t = ctx.war.code !== 'red' ? ctx.shops?.supplyNeed() : null;
        if (t) {
          ctx.shops.claimSupply(self, t);
          return { kind: 'supply', target: t, carry: false };
        }
        return labor.deliveryNeeded ? { kind: 'deliver', carry: false } : null;
      }
      case 'vendor': {
        // Смена за прилавком своей лавки, потом перерыв (дом, столовая, прогулка).
        if (ctx.war.curfew || ctx.law.now < this.offUntil) return null;
        const s = ctx.shops?.workplace(self);
        if (!s?.vendorSpot) return null;
        const S = ARBAT.staff;
        return { kind: 'vend', shop: s, until: ctx.law.now + ctx.rng.range(S.shift[0], S.shift[1]), nextLine: ctx.law.now + ctx.rng.range(S.lineEvery[0], S.lineEvery[1]) };
      }
      case 'canteen_cook': {
        if (ctx.war.curfew || ctx.law.now < this.offUntil || !ctx.shops?.claimKitchen(self)) return null;
        const S = ARBAT.staff;
        return { kind: 'cookpot', until: ctx.law.now + ctx.rng.range(S.shift[0], S.shift[1]), nextLine: ctx.law.now + ctx.rng.range(S.lineEvery[0], S.lineEvery[1]) };
      }
      case 'janitor': {
        // Поломки важнее мусора.
        const spots = eco.brokenSpots().filter((r) => !r.worker && r.kind === 'fuse');
        if (spots.length) {
          spots.sort((a, b) => Math.hypot(a.x - self.x, a.y - self.y) - Math.hypot(b.x - self.x, b.y - self.y));
          spots[0].worker = self;
          return { kind: 'repair', spot: spots[0] };
        }
        return this.cleanJob();
      }
      case 'vort_slave':
        return this.cleanJob();
      case 'cwu_medic': {
        const M = LABOR.medic;
        let best: Character | null = null;
        for (const o of ctx.entities.near(self.x, self.y, M.seek, near)) {
          if (o === self || !o.alive || o.isPlayer || o.hostile || o.faction === 'rebel' || o.faction === 'vort') continue;
          // Дерётся — перевязывать потом, когда разойдутся.
          if ((o.health >= o.maxHealth * M.below && o.bleed <= 0) || o.law.phase !== 'none' || ctx.brawls?.fighting(o)) continue;
          if (!FACTIONS[o.faction].authority && o.money < M.fee) continue;
          if (!best || o.health < best.health) best = o;
        }
        if (best && (self.inventory.has('bandage') || self.inventory.has('medkit'))) return { kind: 'heal', patient: best, repath: 0 };
        // Больница — хаб медиков: без работы медик ТС ждёт вызова в ординаторской (там же пополняет бинты).
        const hs = ctx.hospital;
        const spot = hs?.active ? hs.hubSpot(self) : null;
        return spot ? { kind: 'rest', spot, until: ctx.law.now + ctx.rng.range(HOSPITAL.hub.hold[0], HOSPITAL.hub.hold[1]), lines: HOSPITAL.lines.hub } : null;
      }
      case 'thief': {
        // Квартира, где никого, — добычливее кармана (systems/Households); награбленное — скупщику.
        const raid = burglaryFor(this);
        if (raid) return raid;
        // Ночью воры выходят чаще: прохожих меньше, ВС видно хуже.
        if (!ctx.rng.chance(CRIME.npc.chance * (ctx.routine.night ? ROUTINE.night.thiefMul : 1)) || this.cpInSight(250)) return null;
        // Тут патруль часто ходит (systems/Underworld) — не сейчас.
        if (ctx.underworld?.tooWatched(self)) return null;
        let victim: Character | null = null;
        let bestD = Infinity;
        for (const o of ctx.entities.near(self.x, self.y, CRIME.npc.seek, near)) {
          if (!ctx.crime.pickpocketOk(self, o) || o.money < CRIME.npc.minMoney || o.profession === 'thief') continue;
          // Жертва там, где присмотра ВС меньше.
          const d = Math.hypot(o.x - self.x, o.y - self.y) + (ctx.underworld?.victimCost(o) ?? 0) * CRIME.npc.seek;
          if (d < bestD) {
            bestD = d;
            victim = o;
          }
        }
        if (!victim) return null;
        ctx.crime.stalk(self, victim);
        return { kind: 'pickpocket', victim, left: CRIME.pickpocket.time, until: ctx.law.now + CRIME.npc.giveUp, repath: 0 };
      }
      case 'bandit': {
        // Тело ВС со стволом, не оцепленное и без ВС рядом, — обобрать (оружие Протектората дорогого стоит).
        // (Случайность — только если тело есть: иначе не сдвигать общий поток rng.)
        {
          let best: Corpse | null = null;
          let bestD: number = CRIME.loot.seek;
          for (const k of ctx.combat.corpses) {
            if (!FACTIONS[k.faction].authority || !CrimeScenes.armed(k) || ctx.war.scenes.sealed(k) || ctx.map.levelAt(k.x, k.y) !== 'city') continue;
            const d = Math.hypot(k.x - self.x, k.y - self.y);
            if (d < bestD) {
              bestD = d;
              best = k;
            }
          }
          if (best && !this.cpInSight(260) && ctx.rng.chance(CRIME.loot.chance) && this.pairedFor(best)) return { kind: 'loot', corpse: best, left: CRIME.loot.time, until: ctx.law.now + CRIME.npc.giveUp };
        }
        // Нож в спину одинокому патрульному.
        // (Случайность — только если жертва есть: иначе не сдвигать общий поток rng.)
        if (self.inventory.has('knife') && ctx.war.code === 'green') {
          const v = this.loneCp();
          if (v && ctx.rng.chance(CRIME.shank.chance) && this.pairedFor(v)) return { kind: 'shank', victim: v, until: ctx.law.now + CRIME.shank.giveUp, repath: 0 };
        }
        // Гоп-стоп: жертва в подворотне, ВС рядом не видно.
        // Ночью и на своём районе гоп-стоп чаще: чужак на районе — законная добыча.
        const g = ctx.gangs?.of(self);
        const turfMul = g && ctx.gangs.inTurf(g, self.x, self.y) ? GANGS.turf.robMul : 1;
        if (!ctx.rng.chance(Math.min(1, CRIME.rob.npcChance * turfMul * (ctx.routine.night ? ROUTINE.night.robMul : 1))) || this.cpInSight(260)) return null;
        if (ctx.underworld?.tooWatched(self)) return null;
        let victim: Character | null = null;
        let bestD = Infinity;
        for (const o of ctx.entities.near(self.x, self.y, CRIME.rob.seek, near)) {
          // Игрока грабят только на районе банды — там опасно.
          if (!ctx.crime.robOk(self, o) || o.money < CRIME.npc.minMoney || o.profession === 'bandit' || (o.isPlayer && !(g && ctx.gangs.inTurf(g, o.x, o.y)))) continue;
          const d = Math.hypot(o.x - self.x, o.y - self.y) + (ctx.underworld?.victimCost(o) ?? 0) * CRIME.rob.seek;
          if (d < bestD) {
            bestD = d;
            victim = o;
          }
        }
        return victim && this.pairedFor(victim) ? { kind: 'rob', victim, left: CRIME.rob.time, until: ctx.law.now + CRIME.npc.giveUp, repath: 0, threatened: false } : null;
      }
      case 'outcast': {
        const pile = labor.trash.filter((p) => !p.searched).sort((a, b) => Math.hypot(a.x - self.x, a.y - self.y) - Math.hypot(b.x - self.x, b.y - self.y))[0];
        return pile && ctx.rng.chance(0.6) ? { kind: 'scavenge', pile, left: LABOR.trash.searchTime } : null;
      }
    }
    return null;
  }

  /** Рабочий ТС на смене, а своего дела нет (заказов, поломок, мусора) — к станку в цех (systems/Workshop). */
  private benchJob(): Job | null {
    const W = this.ctx.workshop;
    if (!W?.enabled || this.self.faction !== 'cwu' || this.self.isPlayer || this.self.carrying || !this.ctx.routine.onShift(this.self)) return null;
    const bench = W.claimStaff(this.self);
    return bench ? { kind: 'shift', bench, t: 0 } : null;
  }

  /** Патрульный ВС в городе без напарников рядом (для удара ножом в спину). */
  private loneCp(): Character | null {
    const { ctx, self } = this;
    const S = CRIME.shank;
    let best: Character | null = null;
    let bestD: number = S.seek;
    for (const o of ctx.entities.near(self.x, self.y, S.seek, near)) {
      if (!o.alive || o.isPlayer || o.faction !== 'cp' || o.law.phase !== 'none' || ctx.map.levelAt(o.x, o.y) !== 'city' || ctx.combat.spared(o)) continue;
      const d = Math.hypot(o.x - self.x, o.y - self.y);
      if (d >= bestD) continue;
      let alone = true;
      for (const q of ctx.entities.near(o.x, o.y, S.lone, near2)) {
        if (q !== o && q.alive && FACTIONS[q.faction].authority) {
          alone = false;
          break;
        }
      }
      if (alone) {
        bestD = d;
        best = o;
      }
    }
    return best;
  }

  /** Видит ли сотрудника Протектората поблизости (вор не идёт на дело при свидетелях). */
  cpInSight(r: number): boolean {
    for (const o of this.ctx.entities.near(this.self.x, this.self.y, r, near)) {
      if (FACTIONS[o.faction].authority && o.alive && this.ctx.law.canSee(this.self, o)) return true;
    }
    return false;
  }

  /** Ближайшая свободная куча мусора (не дальше ~полгорода). */
  private cleanJob(): Job | null {
    const pile = this.ctx.labor.nearestTrash(this.self.x, this.self.y, true, 1400);
    if (!pile) return null;
    pile.worker = this.self;
    return { kind: 'clean', pile };
  }

  /** Занять место у стены и пойти к нему; нет места рядом — false. */
  goLean(): boolean {
    this.leaveWall();
    if (!this.ctx.street?.leaning) return false;
    this.leanSpot = this.ctx.street.claimLean(this.self);
    if (!this.leanSpot) return false;
    this.mover.goTo(this.self, this.ctx, this.leanSpot.anchor);
    return true;
  }

  /** Пришёл к стене: спиной к ней или боком (side), взгляд — в glanceDir. */
  settleLean(): void {
    const s = this.leanSpot;
    if (!s) return;
    const { rng, law } = this.ctx;
    this.mover.stop();
    this.wall.set(s.side, law.now);
    this.leanDir = Math.atan2(s.side.ny, s.side.nx);
    // Боком: у стены сбоку — лицом к нам, у стены сверху — вдоль улицы.
    if (rng.chance(STREET.lounge.side)) this.leanDir = s.side.nx ? Math.PI / 2 : rng.chance(0.5) ? 0 : Math.PI;
    this.glanceDir = this.leanDir;
  }

  /** Стоит у стены: держится вплотную, поглядывает по сторонам. */
  holdLean(dt: number): void {
    const L = STREET.lounge;
    const { ctx, self } = this;
    this.wall.update(self, this.mover, ctx.law.now);
    if (ctx.law.now >= this.leanLook) {
      this.leanLook = ctx.law.now + ctx.rng.range(L.look[0], L.look[1]);
      this.glanceDir = this.leanDir + ctx.rng.range(-L.sway, L.sway);
    }
    turnTowards(self, this.glanceDir, dt, 3);
  }

  leaveWall(): void {
    if (this.leanSpot?.taken === this.self) this.leanSpot.taken = null;
    this.leanSpot = null;
    this.wall.set(null, 0);
  }

  goToPoint(p: Vec2): boolean {
    const a = this.ctx.nav.nearestWalkable(p.x, p.y, 4);
    if (a < 0) return false;
    this.mover.goTo(this.self, this.ctx, a);
    return true;
  }

  /**
   * Комендантский час в квартале (Escalation.curfewFor): житель сидит дома. Как и городской — не для ВС; в розыске
   * (от ВС бегут сами) и в паре банды по городу — нет. Бойцам банд квартальный час не указ (GANGS.life): гуляют по
   * своему району и при жёлтом коде, а не сидят толпой в общаге; городской (красный код) — как всем.
   */
  districtCurfew(): boolean {
    const { ctx, self } = this;
    if (self.gang >= 0 && ctx.gangs?.life) return false;
    return ctx.escalation.enabled && !self.law.wanted && !this.inCrew && ctx.escalation.curfewFor(self);
  }

  /** Избегаемые кварталы для прогулки и досуга: страшные кварталы — в обход (Escalation.avoidFor). */
  get leisureAvoid(): ReadonlySet<number> {
    const E = this.ctx.escalation;
    // Бойцу банды свой район не страшен (GANGS.life).
    if (this.self.gang >= 0 && this.ctx.gangs?.life) return this.avoid;
    return E.enabled ? E.avoidFor(this.avoid) : this.avoid;
  }

  /** Путь на прогулку и досуг (улица, бочка, скамейка, беседа, лавка…): страшные кварталы — в обход. */
  leisureRoute(): void {
    this.leisureSet = this.leisureAvoid;
    this.mover.avoidZones = this.leisureSet;
  }

  /**
   * Путь по делам (дом, работа, еда, драка): страх района не в счёт. Снимает только досуговый набор, если он
   * стоит на пути (бандитский набор и вход в запретную зону — как были).
   */
  errandRoute(): void {
    if (this.mover.avoidZones === this.leisureSet) this.mover.avoidZones = this.avoid;
  }

  /** Точка прогулки — в неспокойном квартале (dread ≥ 1) или под комендантским часом: пересбрать (не больше 3 раз). */
  private calmGoal(first: number): number {
    const { ctx } = this;
    let goal = first;
    for (let k = 0; k < 3 && goal >= 0 && ctx.escalation.enabled && this.unsafeGoal(goal) && ctx.rng.chance(ESCALATION.leisure.repick); k++) {
      const a = this.cityGoal(this.leisureAvoid);
      if (a >= 0) goal = a;
    }
    return goal;
  }

  private unsafeGoal(a: number): boolean {
    const { nav, escalation } = this.ctx;
    const x = nav.worldX(a);
    const y = nav.worldY(a);
    return escalation.dread(x, y) >= 1 || escalation.tierAt(x, y) === 3;
  }

  pickGoal(): number {
    const { ctx } = this;
    const f = this.self.faction;
    this.mover.speed = this.walkSpeed;
    this.mover.avoidZones = this.avoid;
    // Боец банды: один — только по своему району, в город — с напарником.
    const gang = ctx.gangs?.of(this.self);
    if (gang) return this.gangGoal(gang);
    // Нарушения: в запретную зону или бегом.
    if (ctx.rng.chance(LAW.npc.trespassChance[f] ?? 0)) {
      const g = randomAnchorInZone(ctx, 'restricted');
      if (g >= 0) {
        this.mover.avoidZones = undefined;
        return g;
      }
    }
    if (ctx.rng.chance(LAW.npc.runChance[f] ?? 0)) this.mover.speed = CHARACTER.runSpeed * 0.9;
    // Прогулка по городу: страшные кварталы — в обход, неспокойные — реже (Escalation).
    this.leisureRoute();
    return this.calmGoal(this.cityGoal(this.leisureAvoid));
  }

  /** Прогулка по городу: любимое место или точка вокруг (люди живут своим районом — hoodGoal). */
  private cityGoal(avoid: ReadonlySet<number> = this.avoid): number {
    const { ctx, profile } = this;
    if (this.livesLocally()) return this.hoodGoal(avoid);
    // Распорядок: «по делам» — к осмысленной цели, а не в случайную точку.
    if (ctx.routine.enabled && ctx.rng.chance(ROUTINE.purpose)) {
      const g = this.errandGoal(avoid);
      if (g >= 0) return g;
    }
    if (ctx.rng.chance(profile.favouriteChance)) {
      const g = randomAnchorInZone(ctx, ctx.rng.pick(profile.favourite));
      if (g >= 0 && !avoid.has(ctx.nav.zone[g])) return g;
    }
    const C = AI.citizen;
    return randomAnchorAround(this.self, ctx, C.wanderDistance[0], C.wanderDistance[1], avoid);
  }
  /**
   * Живёт ли своим районом (HOODS): горожанин, ТС, поднадзорный — не боец банды (у него свой район и выходы в
   * город парами) и не повстанец.
   */
  private livesLocally(): boolean {
    const f = this.self.faction;
    return !!this.ctx.hoods?.enabled && this.self.gang < 0 && (f === 'citizen' || f === 'cwu' || f === 'vort');
  }

  /**
   * Прогулка своим районом: по делам (у дома), ТС — иногда к месту работы, изредка — в центр города, иначе у
   * районного центра, у дома или вокруг себя (ушёл далеко от дома — к нему). Клетка цели полна (карта толпы) —
   * пересобрать, не больше CROWD.repick раз.
   */
  private hoodGoal(avoid: ReadonlySet<number>): number {
    let goal = this.hoodPick(avoid);
    for (let k = 0; k < CROWD.repick && goal >= 0 && this.ctx.crowd.fullAnchor(goal); k++) goal = this.hoodPick(avoid);
    return goal;
  }

  private hoodPick(avoid: ReadonlySet<number>): number {
    const { ctx, self } = this;
    const hoods = ctx.hoods;
    if (ctx.routine.enabled && ctx.rng.chance(ROUTINE.purpose)) {
      const g = this.errandGoal(avoid);
      if (g >= 0) return g;
    }
    if (self.faction === 'cwu' && ctx.rng.chance(HOODS.work)) {
      const w = workplaceOf(ctx, self);
      if (w) {
        const g = randomAnchorAround(w, ctx, 0, 12, avoid);
        if (g >= 0) return g;
      }
    }
    if (ctx.rng.chance(HOODS.center)) {
      const g = hoods.centerGoal(avoid);
      if (g >= 0) return g;
    }
    const r = ctx.rng.range(0, 1);
    const g = r < HOODS.hub ? hoods.localGoal(self, avoid) : r < HOODS.hub + HOODS.near ? hoods.homeGoal(self, avoid) : -1;
    return g >= 0 ? g : hoods.wanderGoal(self, avoid);
  }

  /** Цель «по делам»: лавка или ларёк, доска объявлений, площадь, дом родни, свой дом. */
  private errandGoal(avoid: ReadonlySet<number> = this.avoid): number {
    const { ctx, self } = this;
    const pts: Vec2[] = [];
    // Своим районом — дела у дома (не дальше HOODS.errand тайлов от него), площадь — изредка.
    const local = this.livesLocally();
    const base = local ? ctx.hoods.homeOf(self) : self;
    const R = local ? HOODS.errand * ctx.map.tileSize : ROUTINE.reach;
    const add = (p: Vec2 | null | undefined): void => {
      if (p && Math.hypot(p.x - base.x, p.y - base.y) < R && Math.hypot(p.x - self.x, p.y - self.y) > 160) pts.push(p);
    };
    for (const sh of ctx.shops?.shops ?? []) add(sh.front);
    for (const b of ctx.street?.boards ?? []) add(b.stand);
    if (!local || ctx.rng.chance(HOODS.plaza)) add(ctx.street?.plaza);
    for (const k of ctx.families?.kin(self) ?? []) add(ctx.housing?.of(k)?.at);
    add(ctx.housing?.of(self)?.at);
    if (!pts.length) return -1;
    const p = ctx.rng.pick(pts);
    const a = ctx.nav.nearestWalkable(p.x, p.y, 3);
    return a >= 0 && !avoid.has(ctx.nav.zone[a]) ? a : -1;
  }

  // ——— Банда: по одному — только на районе, в город — вместе ———

  /** Идёт ли в паре (ведёт или ведомый). */
  get inCrew(): boolean {
    return this.escort.length > 0 || !!this.crewLead;
  }

  /** Банда бойца, если он сейчас один (не ведёт и не ведомый). */
  private soloGang(): Gang | null {
    return this.inCrew ? null : this.ctx.gangs?.of(this.self) ?? null;
  }

  private onTurf(g: Gang): boolean {
    return this.ctx.gangs.inTurf(g, this.self.x, this.self.y);
  }

  /**
   * Цель прогулки бойца банды: ведёт своих по городу — ещё точка города или назад на район; один вне
   * района — назад на район; на районе — чаще по району, иначе в город, если найдётся напарник.
   */
  private gangGoal(g: Gang): number {
    const { ctx } = this;
    const G = ctx.gangs;
    if (this.roaming && !this.escort.length) {
      this.mover.avoidZones = g.away;
      return this.onTurf(g) ? G.turfStreet(g) : G.turfReturn(g, this.self.x, this.self.y);
    }
    if (this.escort.length) {
      if (this.crewLegs > 0) {
        this.crewLegs--;
        const a = this.cityGoal();
        if (a >= 0) return a;
      }
      if (!this.onTurf(g) && ctx.rng.chance(0.5)) this.self.say(ctx.rng.pick(GANGS.lines.home), ctx.law.now, 2);
      return G.turfReturn(g, this.self.x, this.self.y);
    }
    // Один — путь по своему району (чужие кварталы и улицы в A* дороже).
    this.mover.avoidZones = g.away;
    if (!this.onTurf(g)) return G.turfReturn(g, this.self.x, this.self.y);
    if (!ctx.rng.chance(GANGS.turfChance)) {
      const a = this.cityGoal();
      if (a >= 0 && !G.anchorInTurf(g, a) && this.recruit()) {
        this.mover.avoidZones = this.avoid;
        const L = GANGS.pairs.legs;
        this.crewLegs = ctx.rng.int(L[0], L[1]) - 1;
        return a;
      }
    }
    return G.turfAnchor(g);
  }

  /**
   * Можно ли идти к точке p: не боец банды, точка на районе, уже ведёт своих — да; иначе нужен
   * напарник (recruit).
   */
  private pairedFor(p: Vec2): boolean {
    const g = this.ctx.gangs?.of(this.self);
    if (!g || this.ctx.gangs.inTurf(g, p.x, p.y) || this.escort.length) return true;
    return this.recruit();
  }

  /** Позвать с собой ближайшего свободного бойца своей банды на районе. */
  private recruit(): boolean {
    const { self, ctx } = this;
    const g = ctx.gangs?.of(self);
    if (!g || this.crewLead || !this.onTurf(g)) return false;
    let best: Character | null = null;
    let bestD: number = GANGS.pairs.seek;
    for (const o of ctx.entities.list) {
      if (o === self || o.gang !== self.gang || o.isPlayer || !o.alive || !o.fit || o.profession === 'gang_boss' || o.law.phase !== 'none') continue;
      const b = o.brain;
      if (!(b instanceof CitizenBrain) || b.inCrew || b.inFight || (b.fsm.current !== 'idle' && b.fsm.current !== 'walk')) continue;
      if (!ctx.gangs.inTurf(g, o.x, o.y)) continue;
      const d = Math.hypot(o.x - self.x, o.y - self.y);
      if (d < bestD) [best, bestD] = [o, d];
    }
    if (!best) return false;
    this.crewWait = 0;
    this.adopt(best);
    self.say(ctx.rng.pick(GANGS.lines.crew), ctx.law.now, 2.2);
    return true;
  }

  /** Взять бойца ведомым: идёт за мной колонной (физика друг друга не толкает). */
  adopt(o: Character): void {
    const b = o.brain;
    if (!(b instanceof CitizenBrain) || o === this.self) return;
    if (b.crewLead) b.leaveCrew();
    b.dropCrew();
    this.escort.push(o);
    b.crewLead = this.self;
    o.squadLead = this.self;
    b.fsm.change('crew');
  }

  /** Ведомый уходит из колонны. */
  leaveCrew(): void {
    const l = this.crewLead;
    if (!l) return;
    this.crewLead = null;
    if (this.self.squadLead === l) this.self.squadLead = null;
    const lb = l.brain;
    if (lb instanceof CitizenBrain) lb.escort = lb.escort.filter((o) => o !== this.self);
  }

  /** Ведущий отпускает своих (выход окончен). */
  dropCrew(): void {
    const list = this.escort;
    this.escort = [];
    this.waitGoal = -1;
    for (const o of list) {
      const b = o.brain;
      if (!(b instanceof CitizenBrain) || b.crewLead !== this.self) continue;
      b.crewLead = null;
      if (o.squadLead === this.self) o.squadLead = null;
      if (b.fsm.current === 'crew') {
        b.idleLeft = this.ctx.rng.range(1, 4);
        b.fsm.change('idle');
      }
    }
  }

  /** Ведёт своих назад на район (после дела банды). */
  headHome(): void {
    this.crewLegs = 0;
    this.crewWait = 0;
    this.mover.stop();
    this.fsm.change('walk');
  }

  /**
   * Каждый тик у бойца банды: ведомые ещё с ним? Вернулся на район и дальше не собирается — отпускает.
   * Остался один вне района — бросает дело и назад. Отстали ведомые — ждёт (true — стоит, ждёт).
   */
  private crewTick(dt: number): boolean {
    const { self, ctx } = this;
    const g = ctx.gangs?.of(self);
    if (this.escort.length) {
      const keep = this.escort.filter((o) => o.alive && o.fit && o.brain instanceof CitizenBrain && o.brain.crewLead === self && o.brain.fsm.current === 'crew');
      if (keep.length !== this.escort.length) {
        const gone = this.escort.filter((o) => !keep.includes(o));
        this.escort = keep;
        for (const o of gone) {
          if (o.brain instanceof CitizenBrain && o.brain.crewLead === self) o.brain.crewLead = null;
          if (o.squadLead === self) o.squadLead = null;
        }
      }
    }
    if (!g) return false;
    if (!this.escort.length) {
      this.waitGoal = -1;
      if (!this.crewLead && self.law.phase === 'none' && !this.onTurf(g)) this.aloneOutside(g);
      return false;
    }
    const cur = this.fsm.current;
    const goal = this.mover.goal >= 0 ? this.mover.goal : this.glanceGoal >= 0 ? this.glanceGoal : this.waitGoal;
    const out = cur === 'work' || cur === 'queue' || cur === 'shop' || (goal >= 0 && !ctx.gangs.anchorInTurf(g, goal));
    if (!out && this.onTurf(g)) {
      this.dropCrew();
      return false;
    }
    const P = GANGS.pairs;
    // Ведомого проверяет ВС — ждать его.
    const held = this.escort.find((o) => o.law.phase === 'ordered' || o.law.phase === 'checking');
    if (held && this.waitGoal < 0 && this.mover.goal >= 0) {
      this.waitGoal = this.mover.goal;
      this.mover.stop();
    }
    let nearest = Infinity;
    let who: Character | null = null;
    for (const o of this.escort) {
      const d = Math.hypot(o.x - self.x, o.y - self.y);
      if (d < nearest) [nearest, who] = [d, o];
    }
    if (this.waitGoal >= 0) {
      this.crewWait += dt;
      if (!held && (nearest <= P.resume || this.crewWait > P.waitMax)) {
        this.mover.goTo(self, ctx, this.waitGoal);
        this.waitGoal = -1;
        return false;
      }
      if (who) faceTowards(self, who.x, who.y, dt);
      return true;
    }
    if (nearest > P.wait && this.crewWait < P.waitMax && this.mover.goal >= 0 && this.mover.status === 'moving') {
      this.waitGoal = this.mover.goal;
      this.mover.stop();
      return true;
    }
    return false;
  }

  /** Один вне района (напарник выбыл, отпустили из КПЗ): дело бросить, назад на район. */
  private aloneOutside(g: Gang): void {
    const { ctx } = this;
    const cur = this.fsm.current;
    const job = this.job;
    if (cur === 'work' && job && (job.kind === 'rob' || job.kind === 'loot' || job.kind === 'shank' || job.kind === 'pickpocket')) {
      if (job.kind === 'shank' && job.victim.lastAttacker === this.self) return;
      job.until = 0;
    } else if (cur === 'queue' || cur === 'shop') {
      this.idleLeft = 0.3;
      this.fsm.change('idle');
    } else if (cur === 'idle') this.idleLeft = Math.min(this.idleLeft, 0.3); else if (cur === 'walk' && this.glanceUntil <= ctx.law.now) {
      const goal = this.mover.goal;
      if (goal < 0 || !ctx.gangs.anchorInTurf(g, goal)) {
        const a = ctx.gangs.turfReturn(g, this.self.x, this.self.y);
        this.mover.avoidZones = g.away;
        if (a >= 0) this.mover.goTo(this.self, ctx, a);
      }
    }
  }
}

/** Ведомый бойца банды: колонной за ведущим, стоит — смотрит в свой сектор. */
const CREW: State<CitizenBrain> = {
  name: 'crew',
  enter(b) {
    b.column.repath = 0;
    b.mover.avoidZones = b.avoid;
    b.mover.stop();
  },
  update(b, dt) {
    const l = b.crewLead;
    const lb = l?.brain instanceof CitizenBrain ? l.brain : null;
    if (!l || !lb || !l.alive || !l.fit || !lb.escort.includes(b.self)) {
      b.leaveCrew();
      b.idleLeft = b.ctx.rng.range(0.5, 1.5);
      return 'idle';
    }
    const k = lb.escort.indexOf(b.self) + 1;
    if (followColumn(b.self, b.ctx, b.mover, l, k, dt, b.column, LAW.runSpeed * GANGS.pairs.walkMax)) faceMovement(b.self, b.ctx, dt);
    else watchSector(b.self, l, k, k === lb.escort.length, dt);
  },
  exit(b) {
    b.leaveCrew();
    b.mover.speed = b.walkSpeed;
  },
};

/** Занятия, от которых следователь может отвлечь вопросом (стоит, идёт мимо, глазеет). */
const ASKABLE: ReadonlySet<string> = new Set(['idle', 'walk', 'gawk', 'smoke', 'notice', 'listen', 'lounge', 'hang']);

const IDLE: State<CitizenBrain> = {
  name: 'idle',
  enter(b) {
    b.mover.stop();
    // Темп шага — по настроению и нраву (мрачный плетётся, довольный бодрее).
    b.mover.speed = b.walkSpeed * (b.ctx.relations?.paceMul(b.self) ?? 1);
    if (b.idleLeft <= 0) b.idleLeft = b.ctx.rng.range(AI.citizen.idleTime[0], AI.citizen.idleTime[1]);
  },
  update(b, dt) {
    if (b.mover.yieldFrom) return;
    b.idleLeft -= dt;
    if (b.idleLeft <= 0) return b.decide();
    if (b.ring && b.glanceUntil > b.ctx.law.now) b.ringStep(dt);
  },
};

const WALK: State<CitizenBrain> = {
  name: 'walk',
  enter(b) {
    if (b.mover.status === 'moving' || b.mover.status === 'pending') return;
    const goal = b.pickGoal();
    if (goal < 0) return;
    b.mover.goTo(b.self, b.ctx, goal);
  },
  update(b, dt) {
    const now = b.ctx.law.now;
    // Остановился оглядеться — потом дальше к той же цели.
    if (b.glanceUntil > now) {
      if (b.ring && b.ringStep(dt)) return;
      turnTowards(b.self, b.glanceDir, dt, 3);
      return;
    }
    if (b.glanceGoal >= 0) {
      b.mover.goTo(b.self, b.ctx, b.glanceGoal);
      b.glanceGoal = -1;
      return;
    }
    const st = b.mover.status;
    if (b.mover.goal < 0 || st === 'arrived' || st === 'failed' || st === 'idle') {
      b.idleLeft = st === 'failed' ? 0.6 : 0;
      return 'idle';
    }
    const G = STREET.glance;
    if (b.street && st === 'moving' && b.self.moveSpeed > 8 && b.ctx.rng.chance(G.perSec * dt)) {
      b.glanceGoal = b.mover.goal;
      b.mover.stop();
      b.glanceUntil = now + b.ctx.rng.range(G.time[0], G.time[1]);
      b.glanceDir = b.self.facing + b.ctx.rng.range(-2.2, 2.2);
    }
  },
  exit(b) {
    b.glanceUntil = 0;
    b.glanceGoal = -1;
  },
};

/** ВС приказал стоять или проверяет документы. */
const STOPPED: State<CitizenBrain> = {
  name: 'stopped',
  enter(b) {
    b.mover.stop();
  },
  update(b, dt) {
    const h = b.self.law.handler;
    if (h) faceTowards(b.self, h.x, h.y, dt);
  },
};

/** Убегает от ВС. Когда LawSystem снимает погоню — назад в idle. */
const FLEE: State<CitizenBrain> = {
  name: 'flee',
  enter(b) {
    b.mover.speed = CHARACTER.runSpeed * 0.85;
    b.mover.avoidZones = b.avoid;
    // Погоня по-настоящему (systems/Pursuit): беглец бежит, пока видят, отрывается и прячется — ai/Evader.
    if (b.ctx.pursuit?.enabled) {
      b.evader.reset();
      b.evader.update(b, 0);
      return;
    }
    const h = b.self.law.handler;
    const goal = h ? b.goalAwayFrom(h.x, h.y) : -1;
    if (goal >= 0) b.mover.goTo(b.self, b.ctx, goal);
  },
  update(b, dt) {
    if (b.ctx.pursuit?.enabled) {
      b.evader.update(b, dt);
      return;
    }
    const st = b.mover.status;
    if (st === 'arrived' || st === 'failed' || st === 'idle') {
      const h = b.self.law.handler;
      const goal = h ? b.goalAwayFrom(h.x, h.y) : -1;
      if (goal >= 0) b.mover.goTo(b.self, b.ctx, goal);
    }
  },
  exit(b) {
    b.mover.speed = b.walkSpeed;
  },
};

/** Очередь за рационом: встать на своё место, продвигаться, получить паёк. */
/**
 * Паёк по карточке (systems/Rations): к окну — без места в очереди, пока не ближе RATIONS.queue.join; мест нет — ждать
 * у хвоста (своя точка) и пробовать встать раз в retry с. Окно закрылось, паёк выдан или не встал за giveUp с — уйти.
 */
function approachQueue(b: CitizenBrain, R: Rations): string | void {
  const eco = b.ctx.economy;
  const self = b.self;
  const Q = RATIONS.queue;
  const now = b.ctx.law.now;
  if (!R.windowUp || eco.hasBeenServed(self)) {
    b.idleLeft = eco.hasBeenServed(self) ? 2 : 0.5;
    return 'idle';
  }
  if (now > b.queueUntil) {
    R.stats.gaveUp++;
    b.idleLeft = 0.5;
    return 'idle';
  }
  if (Math.hypot(eco.window.x - self.x, eco.window.y - self.y) <= Q.join) {
    if (now < b.queueRetry) return;
    b.queueRetry = now + Q.retry;
    if (eco.joinQueue(self) >= 0) {
      if (!eco.open) R.stats.early++;
      b.lastSlot = -1;
      return;
    }
    // Мест нет — к своему месту у хвоста, ждать.
    if (!b.queueWait) {
      b.queueWait = true;
      R.stats.waited++;
      if (!b.goToPoint(R.waitSpot(self))) b.mover.stop();
    }
    return;
  }
  // Идёт к хвосту очереди (без места); не пройти — уйти.
  const st = b.mover.status;
  if (st === 'failed') {
    b.idleLeft = 0.5;
    return 'idle';
  }
  if (st !== 'moving' && st !== 'pending') b.goToPoint(R.tailSpot());
}

const QUEUE: State<CitizenBrain> = {
  name: 'queue',
  enter(b) {
    b.mover.speed = b.walkSpeed;
    b.mover.avoidZones = b.avoid;
    b.lastSlot = -1;
    // Паёк по карточке: место — только у окна (approachQueue), пока идёт — без места.
    if (b.ctx.rations?.enabled) {
      b.ctx.rations.seekers.add(b.self);
      b.queueUntil = b.ctx.law.now + RATIONS.queue.giveUp;
      b.queueRetry = 0;
      b.queueWait = false;
      return;
    }
    if (b.ctx.economy.joinQueue(b.self) < 0) b.idleLeft = 0.5;
  },
  update(b, dt) {
    const eco = b.ctx.economy;
    const R = b.ctx.rations?.enabled ? b.ctx.rations : null;
    const idx = eco.queue.indexOf(b.self);
    if (R && idx < 0) return approachQueue(b, R);
    if (idx < 0 || !(eco.open || (R !== null && R.soon))) {
      b.idleLeft = eco.hasBeenServed(b.self) ? 2 : 0.5;
      eco.leaveQueue(b.self);
      return 'idle';
    }
    const slot = eco.queueSlot(idx);
    const d = Math.hypot(slot.x - b.self.x, slot.y - b.self.y);
    if (idx !== b.lastSlot || (d > 14 && b.mover.status !== 'moving' && b.mover.status !== 'pending')) {
      b.lastSlot = idx;
      if (d > 8) b.goToPoint(slot);
    }
    if (d <= 10 && b.mover.status !== 'moving') {
      b.mover.stop();
      faceTowards(b.self, eco.window.x, eco.window.y, dt);
    }
  },
  exit(b) {
    b.ctx.economy.leaveQueue(b.self);
    b.ctx.rations?.seekers.delete(b.self);
  },
};

/** Сходить в магазин ТС и купить еды. */
const SHOP: State<CitizenBrain> = {
  name: 'shop',
  enter(b) {
    b.errandRoute();
    const c = b.ctx.economy.shopCounter;
    if (!c || !b.goToPoint(c)) b.idleLeft = 0.5;
  },
  update(b) {
    const st = b.mover.status;
    if (st === 'failed' || st === 'idle') return 'idle';
    if (st !== 'arrived') return;
    // Магазин ТС на проспекте — лавка с продавцом и товаром из штаба.
    const street = b.ctx.shops?.shopAt(b.self, 40);
    if (street) {
      const why = b.ctx.shops.refusal(street);
      if (why) b.self.say(why === 'closed' && b.ctx.shops.closedEarly(street) ? ESCALATION.lines.shopEarly : b.ctx.rng.pick(why === 'closed' ? ARBAT.lines.closed : ARBAT.lines.empty), b.ctx.law.now, 2);
      else b.ctx.shops.npcBuy(b.self, street, b.ctx.rng);
      b.idleLeft = b.ctx.rng.range(2, 5);
      return 'idle';
    }
    const affordable = ECONOMY.shop.stock.filter((id: ItemId) => ITEMS[id].kind === 'food' && (ITEMS[id].price ?? 1e9) <= b.self.money);
    if (affordable.length) {
      const id = b.ctx.rng.pick(affordable);
      if (!b.ctx.economy.buy(b.self, id)) b.self.say(`Мне ${ITEMS[id].name.toLowerCase()}, пожалуйста.`, b.ctx.law.now, 2);
    }
    b.idleLeft = b.ctx.rng.range(2, 5);
    return 'idle';
  },
};

/** Работа ТС. */
const WORK: State<CitizenBrain> = {
  name: 'work',
  enter(b) {
    b.mover.speed = b.walkSpeed;
    b.errandRoute();
    const job = b.job;
    const eco = b.ctx.economy;
    if (!job) return;
    const labor = b.ctx.labor;
    if (job.kind === 'dispense') b.goToPoint(eco.dispenserSpot);
    else if (job.kind === 'repair') b.goToPoint(job.spot);
    else if (job.kind === 'dock') {
      const to = b.self.cart ? b.ctx.supply.store : job.dock?.spot;
      if (b.self.cart) b.mover.speed = b.walkSpeed * SUPPLY.cart.speedMul;
      b.mover.avoidZones = undefined;
      if (to) b.goToPoint(to);
    } else if (job.kind === 'rest') b.goToPoint(job.spot);
    else if (job.kind === 'office' || job.kind === 'hire' || job.kind === 'apply') {
      const hq = b.ctx.cwuHq;
      const to = job.kind === 'office' ? hq.desk : job.kind === 'hire' ? hq.counter : hq.queueSpot(b.self);
      if (to) b.goToPoint(to);
    } else if (job.kind === 'deliver') {
      const to = job.carry ? labor.boothDrop : b.ctx.supply.store;
      if (to) b.goToPoint(to);
    } else if (job.kind === 'supply') {
      if (job.carry) b.mover.speed = b.walkSpeed * LABOR.booth.carrySpeedMul;
      const to = job.carry ? b.ctx.shops.dropOf(job.target) : b.ctx.supply.store;
      if (to) b.goToPoint(to);
    } else if (job.kind === 'vend') {
      if (job.shop.vendorSpot) b.goToPoint(job.shop.vendorSpot);
    } else if (job.kind === 'cookpot') {
      const s = b.ctx.shops.cookSpot;
      if (s) b.goToPoint(s);
    } else if (job.kind === 'shift') b.goToPoint(job.bench);
    else if (job.kind === 'burgle') burgleGo(b, job);
    else if (job.kind === 'trip') tripGo(b, job);
    else if (job.kind === 'visit') visitGo(b, job);
    else if (job.kind === 'clean' || job.kind === 'scavenge') b.goToPoint(job.pile);
    else if (job.kind === 'heal') b.goToPoint(job.patient);
    else if (job.kind === 'loot') b.goToPoint(job.corpse);
    else if (job.kind === 'pickpocket') {
      b.mover.speed = CHARACTER.walkSpeed * CRIME.npc.stalk;
      b.goToPoint(job.victim);
    } else if (job.kind === 'shank') {
      b.mover.speed = CHARACTER.walkSpeed * CRIME.shank.stalk;
      b.goToPoint(job.victim);
    }
    else if (job.kind === 'paper') {
      // В Управу жителю обычно не нужно (избегает), в канцелярию — можно.
      b.mover.avoidZones = undefined;
      b.goToPoint(job.desk);
    } else if (job.kind === 'haul' || job.kind === 'armory') {
      // На склад Протектората жителю нельзя — рабочему склада можно.
      b.mover.avoidZones = undefined;
      const to = job.kind === 'haul' ? haulTarget(b, job) : armoryTarget(b, job);
      if (to) b.goToPoint(to);
    } else if (eco.shopCounter) b.goToPoint(eco.shopCounter);
  },
  update(b, dt) {
    const job = b.job;
    const eco = b.ctx.economy;
    const labor = b.ctx.labor;
    const done = () => {
      if (job?.kind === 'dispense') eco.releaseDispenser(b.self);
      if (job?.kind === 'repair' && job.spot.worker === b.self) job.spot.worker = null;
      if (job?.kind === 'clean' && job.pile.worker === b.self) job.pile.worker = null;
      if (job?.kind === 'dock') b.ctx.supply.release(b.self);
      if (job?.kind === 'apply') b.ctx.cwuHq.leave(b.self);
      if (job?.kind === 'paper') labor.releaseDesk(b.self);
      if (job?.kind === 'visit') visitEnd(b);
      if (job?.kind === 'shift') b.ctx.workshop.release(b.self);
      if (job?.kind === 'haul' && !job.done) b.ctx.arsenal.abandon(b.self, job.task);
      if (job?.kind === 'armory' && !job.done) b.ctx.arsenal.abandonArmorer(b.self, job.task);
      if (job?.kind === 'supply') b.ctx.shops.releaseSupply(b.self);
      if (job?.kind === 'pickpocket') b.ctx.crime.unstalk(b.self, job.victim);
      // Смена за прилавком или у котла окончена — перерыв.
      if (job?.kind === 'vend' || job?.kind === 'cookpot') {
        const S = ARBAT.staff;
        b.offUntil = b.ctx.law.now + b.ctx.rng.range(S.shift[0], S.shift[1]) * 0.3;
      }
      b.mover.avoidZones = b.avoid;
      b.mover.speed = b.walkSpeed;
      b.job = null;
      b.idleLeft = b.ctx.rng.range(1, 4);
      return 'idle';
    };
    if (!job) return done();
    const st = b.mover.status;
    // Склад: путь сорвался (затор, дверь) — пересчитать, а не бросать ящик посреди дороги.
    if (st === 'failed' && (job.kind === 'haul' || job.kind === 'armory')) {
      if ((job.fails = (job.fails ?? 0) + 1) > ARSENAL.work.retries) return done();
      const to = job.kind === 'haul' ? haulTarget(b, job) : armoryTarget(b, job);
      if (to) b.goToPoint(to);
      return;
    }
    if (st === 'failed') {
      // К жертве не пройти — от неё вор отступается (к ней не сразу).
      if (job.kind === 'pickpocket') b.ctx.crime.unstalk(b.self, job.victim, true);
      return done();
    }
    switch (job.kind) {
      case 'burgle': return burgleStep(b, job, dt) ? undefined : done();
      case 'trip': return tripStep(b, job, dt) ? undefined : done();
      case 'visit': return visitStep(b, job) ? undefined : done();
      case 'dispense': {
        // Паёк по карточке: повар приходит заранее и ждёт у окна, пока оно откроется.
        const up = eco.open || (b.ctx.rations?.enabled && b.ctx.rations.soon);
        if (!up || (eco.dispenser && eco.dispenser !== b.self)) return done();
        const d = Math.hypot(eco.dispenserSpot.x - b.self.x, eco.dispenserSpot.y - b.self.y);
        if (d < 24) {
          b.mover.stop();
          const q = eco.queueSlot(0);
          faceTowards(b.self, q.x, q.y, dt);
          eco.markWorked(b.self);
        } else if (st === 'idle' || st === 'arrived') b.goToPoint(eco.dispenserSpot);
        return;
      }
      case 'repair': {
        if (!job.spot.broken) return done();
        if (Math.hypot(job.spot.x - b.self.x, job.spot.y - b.self.y) < 30) {
          b.mover.stop();
          faceTowards(b.self, job.spot.x, job.spot.y, dt);
          if (eco.repairStep(b.self, job.spot, dt)) return done();
        } else if (st === 'idle' || st === 'arrived') b.goToPoint(job.spot);
        return;
      }
      case 'clerk': {
        // Открылась раздача, а у окна никого — повар бросает прилавок и идёт выдавать.
        const toWindow = b.self.profession === 'cook' && (eco.open || (b.ctx.rations?.enabled && b.ctx.rations.soon)) && !eco.dispenser;
        if (b.ctx.law.now > job.until || !eco.shopCounter || toWindow) return done();
        if (st === 'arrived') b.mover.stop();
        if (b.fsm.time % 10 < dt) eco.markWorked(b.self);
        return;
      }
      case 'paper': {
        const now = b.ctx.law.now;
        if (now > job.until || b.ctx.war.curfew) return done();
        const d = job.desk;
        if (Math.hypot(d.x - b.self.x, d.y - b.self.y) < 14) {
          b.mover.stop();
          faceTowards(b.self, d.x, d.y - 16, dt);
          if (now >= job.nextPay) {
            job.nextPay = now + LABOR.paperwork.payEvery;
            labor.payPaperwork(b.self);
            if (b.ctx.rng.chance(0.4)) b.self.say(b.ctx.rng.pick(['Форма 7-Б… подпись…', 'Рапорт о лояльности квартала.', 'Отчёт для Коменданта готов.', 'Штамп. Следующий.']), now, 2.5);
          }
        } else if (st === 'idle' || st === 'arrived') b.goToPoint(d);
        return;
      }
      case 'rest': {
        const now = b.ctx.law.now;
        if (now > job.until || b.ctx.war.curfew) return done();
        if (Math.hypot(job.spot.x - b.self.x, job.spot.y - b.self.y) < 20) {
          b.mover.stop();
          // Глава ТС на обходе и медик ТС на дежурстве в больнице — на работе.
          if (b.self.profession === 'cwu_head' || b.self.profession === 'cwu_medic') b.ctx.economy.markWorked(b.self);
          if (b.fsm.time % 9 < dt && b.ctx.rng.chance(0.35)) b.self.say(b.ctx.rng.pick(job.lines), now, 3);
        } else if (st === 'idle' || st === 'arrived') b.goToPoint(job.spot);
        return;
      }
      case 'office':
      case 'hire': {
        // Глава ТС: за столом в кабинете или у стойки найма напротив соискателя.
        const hq = b.ctx.cwuHq;
        const now = b.ctx.law.now;
        if (job.kind === 'office' && hq.queue.length) {
          b.job = { kind: 'hire', until: now + 60 };
          if (hq.counter) b.goToPoint(hq.counter);
          return;
        }
        if (now > job.until || (job.kind === 'hire' && !hq.queue.length)) return done();
        const to = job.kind === 'office' ? hq.desk : hq.counter;
        if (!to) return done();
        if (Math.hypot(to.x - b.self.x, to.y - b.self.y) < 14) {
          b.mover.stop();
          b.ctx.economy.markWorked(b.self);
          const look = job.kind === 'hire' ? hq.applicantSpot : { x: to.x, y: to.y - 16 };
          if (look) faceTowards(b.self, look.x, look.y, dt);
          if (job.kind === 'office' && b.fsm.time % 12 < dt && b.ctx.rng.chance(0.25)) b.self.say(b.ctx.rng.pick(CWU_HQ.lines.head), now, 3);
        } else if (st === 'idle' || st === 'arrived') b.goToPoint(to);
        return;
      }
      case 'apply': {
        // Соискатель: в очереди у стойки найма; приняли — он уже рабочий ТС.
        const hq = b.ctx.cwuHq;
        if (b.self.faction !== 'citizen') {
          b.job = null;
          return done();
        }
        const spot = hq.queueSpot(b.self);
        if (!spot || b.ctx.law.now > job.until || b.ctx.war.curfew) return done();
        if (Math.hypot(spot.x - b.self.x, spot.y - b.self.y) < 12) {
          b.mover.stop();
          if (hq.counter) faceTowards(b.self, hq.counter.x, hq.counter.y, dt);
        } else if (st === 'idle' || st === 'arrived' || b.fsm.time % 2 < dt) b.goToPoint(spot);
        return;
      }
      case 'dock': {
        // Докер: у штабеля — погрузить тележку (loadTime с), потом на склад штаба ТС и сдать.
        const P = b.ctx.supply;
        if (!P.store || b.ctx.law.now > job.until) return done();
        if (!b.self.cart) {
          const k = job.dock;
          if (!k || !k.crates.length) return done();
          if (Math.hypot(k.spot.x - b.self.x, k.spot.y - b.self.y) < 26) {
            b.mover.stop();
            faceTowards(b.self, k.pile.x, k.pile.y, dt);
            b.ctx.economy.markWorked(b.self);
            job.t += dt;
            if (job.t < SUPPLY.cart.loadTime) return;
            if (!P.loadCart(b.self, k)) return done();
            if (P.rng.chance(0.3)) b.self.say(P.rng.pick(SUPPLY.lines.docker), b.ctx.law.now, 2);
            b.mover.speed = b.walkSpeed * SUPPLY.cart.speedMul;
            b.goToPoint(P.store);
          } else if (st === 'idle' || st === 'arrived') b.goToPoint(k.spot);
          return;
        }
        if (Math.hypot(P.store.x - b.self.x, P.store.y - b.self.y) < 30) {
          b.mover.stop();
          P.unloadCart(b.self);
          return done();
        } else if (st === 'idle' || st === 'arrived') b.goToPoint(P.store);
        return;
      }
      case 'deliver': {
        const to = job.carry ? labor.boothDrop : b.ctx.supply.store;
        if (!to) return done();
        if (Math.hypot(to.x - b.self.x, to.y - b.self.y) < 26) {
          b.mover.stop();
          if (!job.carry) {
            if (!b.ctx.supply.take(b.self, labor.boothBox())) return done();
            job.carry = true;
            b.mover.speed = b.walkSpeed * LABOR.booth.carrySpeedMul;
            b.goToPoint(labor.boothDrop);
          } else {
            labor.deliverBox(b.self);
            if (b.self.carrying) {
              // Склад будки полон — ждём у будки.
              if (b.fsm.time > 40) return done();
              return;
            }
            return done();
          }
        } else if (st === 'idle' || st === 'arrived') b.goToPoint(to);
        return;
      }
      case 'supply': {
        // Коробка из штаба ТС: склад цеха → лавка (ларёк, столовая), где товара меньше всего.
        const shops = b.ctx.shops;
        const to = job.carry ? shops.dropOf(job.target) : b.ctx.supply.store;
        if (!to) return done();
        if (Math.hypot(to.x - b.self.x, to.y - b.self.y) < 26) {
          b.mover.stop();
          if (!job.carry) {
            if (!b.ctx.supply.take(b.self, shops.boxFor(job.target))) return done();
            job.carry = true;
            b.mover.speed = b.walkSpeed * LABOR.booth.carrySpeedMul;
            const drop = shops.dropOf(job.target);
            if (drop) b.goToPoint(drop);
          } else {
            shops.deliver(b.self, job.target);
            if (b.ctx.rng.chance(0.4)) b.self.say(b.ctx.rng.pick(ARBAT.lines.deliver), b.ctx.law.now, 2);
            return done();
          }
        } else if (st === 'idle' || st === 'arrived') b.goToPoint(to);
        return;
      }
      case 'vend':
      case 'cookpot': {
        // Продавец за прилавком (лицом к покупателю), повар — у котла лицом к раздаче.
        const shops = b.ctx.shops;
        const now = b.ctx.law.now;
        const spot = job.kind === 'vend' ? job.shop.vendorSpot : shops.cookSpot;
        const look = job.kind === 'vend' ? job.shop.front : shops.serveSpot;
        if (!spot || now > job.until || b.ctx.war.curfew) return done();
        if (job.kind === 'vend' && job.shop.vendor !== b.self) return done();
        if (Math.hypot(spot.x - b.self.x, spot.y - b.self.y) < ARBAT.staff.reach * 0.6) {
          b.mover.stop();
          if (look) faceTowards(b.self, look.x, look.y, dt);
          if (b.fsm.time % 10 < dt) b.ctx.economy.markWorked(b.self);
          if (now >= job.nextLine) {
            const S = ARBAT.staff;
            job.nextLine = now + b.ctx.rng.range(S.lineEvery[0], S.lineEvery[1]);
            const L = ARBAT.lines;
            const lines = job.kind === 'cookpot' ? L.cook : job.shop.stock.length && goodsOf(job.shop) <= 0 ? L.vendorEmpty : L.vendor;
            const busy = look && b.ctx.entities.near(look.x, look.y, 60).some((o) => o !== b.self && o.alive);
            if (busy || b.ctx.rng.chance(0.3)) b.self.say(b.ctx.rng.pick(lines), now, 2.4);
          }
        } else if (st === 'idle' || st === 'arrived') b.goToPoint(spot);
        return;
      }
      case 'haul': {
        const A = b.ctx.arsenal;
        const now = b.ctx.law.now;
        const t = job.task;
        if (now > job.until || b.ctx.war.code === 'red' || !A.taskValid(t)) return done();
        const to = haulTarget(b, job);
        if (!to) return done();
        if (Math.hypot(to.x - b.self.x, to.y - b.self.y) < ARSENAL.work.reach) {
          b.mover.stop();
          const look = t.type === 'beacon' ? to : haulLook(t, job.carry);
          faceTowards(b.self, look.x, look.y, dt);
          if (t.type === 'beacon') {
            if (A.repairBeacon(b.self, dt)) return done();
            return;
          }
          if (!job.carry) {
            if (!A.pickUp(b.self, t)) return done();
            job.carry = true;
            b.mover.speed = b.walkSpeed * ARSENAL.work.carrySpeedMul;
            if (b.ctx.rng.chance(0.25)) b.self.say(b.ctx.rng.pick(ARSENAL.lines.loader), now, 2);
            const next = haulTarget(b, job);
            if (next) b.goToPoint(next);
            return;
          }
          A.putDown(b.self, t);
          job.done = true;
          // Сдал — сразу следующий груз, если есть (без паузы на безделье).
          const more = A.loaderTask(b.self);
          if (!more) return done();
          b.job = { kind: 'haul', task: more, carry: false, until: now + ARSENAL.work.giveUp };
          b.mover.speed = b.walkSpeed;
          const next = haulTarget(b, b.job);
          if (next) b.goToPoint(next);
          return;
        }
        if (st === 'idle' || st === 'arrived') b.goToPoint(to);
        return;
      }
      case 'armory': {
        const A = b.ctx.arsenal;
        const now = b.ctx.law.now;
        const t = job.task;
        if (now > job.until || b.ctx.war.code === 'red') return done();
        const to = armoryTarget(b, job);
        if (!to) return done();
        if (Math.hypot(to.x - b.self.x, to.y - b.self.y) < ARSENAL.work.reach) {
          b.mover.stop();
          if (t.type === 'check') {
            faceTowards(b.self, t.slot.x, t.slot.y, dt);
            if (job.t === 0 && b.ctx.rng.chance(0.5)) b.self.say(b.ctx.rng.pick(ARSENAL.lines.check), now, 2);
            if (A.checkCrate(b.self, t, dt, job)) {
              job.done = true;
              return done();
            }
            return;
          }
          if (job.stage === 'pick') {
            faceTowards(b.self, t.from.x, t.from.y, dt);
            if (!A.takeGun(b.self, t)) return done();
            job.stage = 'bench';
            b.mover.speed = b.walkSpeed * 0.9;
            const next = armoryTarget(b, job);
            if (next) b.goToPoint(next);
            return;
          }
          if (job.stage === 'bench') {
            if (A.bench) faceTowards(b.self, A.bench.x, A.bench.y, dt);
            if ((job.t += dt) > 6 && b.ctx.rng.chance(dt * 0.08)) b.self.say(b.ctx.rng.pick(ARSENAL.lines.armorer), now, 2.5);
            if (!A.repairGun(b.self, dt)) return;
            job.stage = 'drop';
            const next = armoryTarget(b, job);
            if (next) b.goToPoint(next);
            return;
          }
          faceTowards(b.self, t.to.x, t.to.y, dt);
          A.rackGun(b.self, t);
          job.done = true;
          return done();
        }
        if (st === 'idle' || st === 'arrived') b.goToPoint(to);
        return;
      }
      case 'clean': {
        if (!labor.trash.includes(job.pile)) return done();
        if (Math.hypot(job.pile.x - b.self.x, job.pile.y - b.self.y) < 22) {
          b.mover.stop();
          faceTowards(b.self, job.pile.x, job.pile.y, dt);
          if (labor.cleanStep(b.self, job.pile, dt)) return done();
        } else if (st === 'idle' || st === 'arrived') b.goToPoint(job.pile);
        return;
      }
      case 'shift': {
        // Смена в цехе: у верстака — партия за партией, пока норма не сдана, работа есть и цех открыт.
        const W = b.ctx.workshop;
        if (W.benchOf(b.self) !== job.bench || !W.open) return done();
        const at = job.bench;
        if (Math.hypot(at.x - b.self.x, at.y - b.self.y) < 14) {
          b.mover.stop();
          faceTowards(b.self, at.look.x, at.look.y, dt);
          if (b.self.faction === 'cwu') eco.markWorked(b.self);
          if ((job.t += dt) < WORKSHOP.batch) return;
          job.t = 0;
          const r = W.batch(b.self);
          if (!r) return done();
          if (r.norm || W.rng.chance(0.12)) b.self.say(W.rng.pick(r.norm ? WORKSHOP.lines.norm : WORKSHOP.lines.work), b.ctx.law.now, 2.4);
          if (r.over) return done();
        } else if (st === 'idle' || st === 'arrived') b.goToPoint(at);
        return;
      }
      case 'scavenge': {
        if (!labor.trash.includes(job.pile) || job.pile.searched) return done();
        if (Math.hypot(job.pile.x - b.self.x, job.pile.y - b.self.y) < 22) {
          b.mover.stop();
          faceTowards(b.self, job.pile.x, job.pile.y, dt);
          if ((job.left -= dt) <= 0) {
            const got = labor.search(b.self, job.pile);
            if (got) b.self.say(b.ctx.rng.pick(['О, повезло…', 'Сгодится.', 'Это пригодится.']), b.ctx.law.now, 2);
            return done();
          }
        } else if (st === 'idle' || st === 'arrived') b.goToPoint(job.pile);
        return;
      }
      case 'rob': {
        const v = job.victim;
        const crime = b.ctx.crime;
        const combat = b.ctx.combat;
        const holster = () => {
          if (b.self.weapon) combat.equip(b.self, null);
        };
        if (!crime.robOk(b.self, v) || b.ctx.law.now > job.until || b.cpInSight(220)) {
          holster();
          return done();
        }
        if (Math.hypot(v.x - b.self.x, v.y - b.self.y) < CRIME.rob.reach) {
          b.mover.stop();
          faceTowards(b.self, v.x, v.y, dt);
          if (!job.threatened) {
            job.threatened = true;
            if (b.self.inventory.has('rebel_pistol')) combat.equip(b.self, 'rebel_pistol');
            b.self.say(b.ctx.rng.pick(['Гони токены, быстро!', 'Стоять. Кошелёк сюда.', 'Тихо! Деньги давай.']), b.ctx.law.now, 2);
          }
          if ((job.left -= dt) <= 0) {
            crime.rob(b.self, v);
            holster();
            const away = b.goalAwayFrom(v.x, v.y);
            b.job = null;
            b.mover.speed = b.walkSpeed * 1.3;
            if (away >= 0) b.mover.goTo(b.self, b.ctx, away);
            return 'walk';
          }
          return;
        }
        job.repath -= dt;
        if (job.repath <= 0 || st === 'idle' || st === 'arrived') {
          job.repath = 0.6;
          b.goToPoint(v);
        }
        return;
      }
      case 'pickpocket': {
        const v = job.victim;
        const crime = b.ctx.crime;
        if (!crime.victimOk(b.self, v)) return done();
        // Не вышло за отведённое время или рядом ВС — отступился: к этой жертве не сразу.
        if (b.ctx.law.now > job.until || b.cpInSight(200)) {
          crime.unstalk(b.self, v, true);
          return done();
        }
        // За спиной — тянется к карману, не отставая от идущей жертвы.
        if (crime.behind(b.self, v)) {
          if ((job.left -= dt) <= 0) {
            crime.pickpocket(b.self, v);
            crime.unstalk(b.self, v);
            // Уходит быстрым шагом подальше.
            const away = b.goalAwayFrom(v.x, v.y);
            b.job = null;
            b.mover.speed = b.walkSpeed * 1.3;
            if (away >= 0) b.mover.goTo(b.self, b.ctx, away);
            return 'walk';
          }
        }
        // Заходит за спину (и держится там): точка позади жертвы.
        job.repath -= dt;
        if (job.repath <= 0 || st === 'idle' || st === 'arrived') {
          job.repath = 0.6;
          b.goToPoint({ x: v.x - Math.cos(v.facing) * 18, y: v.y - Math.sin(v.facing) * 18 });
        }
        return;
      }
      case 'shank': {
        // Нож в спину: зайти сзади и бить, пока жертва жива (начал — не отступает).
        const v = job.victim;
        const combat = b.ctx.combat;
        if (!v.alive || b.ctx.law.now > job.until || b.self.law.phase !== 'none') {
          if (b.self.weapon === 'knife') combat.equip(b.self, null);
          return done();
        }
        const d = Math.hypot(v.x - b.self.x, v.y - b.self.y);
        const struck = v.lastAttacker === b.self;
        if (d < v.radius + b.self.radius + WEAPONS.knife.range - 2 && (struck || b.ctx.crime.behind(b.self, v))) {
          if (b.self.weapon !== 'knife') combat.equip(b.self, 'knife');
          b.mover.stop();
          faceTowards(b.self, v.x, v.y, dt);
          if (!struck) b.self.say(b.ctx.rng.pick(CRIME.shank.lines), b.ctx.law.now, 1.5);
          combat.fire(b.self, v.x, v.y);
          return;
        }
        // Заходит за спину (после первого удара — прямо на жертву).
        job.repath -= dt;
        if (job.repath <= 0 || st === 'idle' || st === 'arrived') {
          job.repath = 0.4;
          if (struck) {
            b.mover.speed = CHARACTER.runSpeed;
            b.goToPoint(v);
          } else b.goToPoint({ x: v.x - Math.cos(v.facing) * 16, y: v.y - Math.sin(v.facing) * 16 });
        }
        return;
      }
      case 'loot': {
        // Обобрать тело ВС: оцепили, тело убрали, ВС рядом или долго — бросить.
        const k = job.corpse;
        if (!b.ctx.combat.corpses.includes(k) || b.ctx.war.scenes.sealed(k) || b.ctx.law.now > job.until || b.cpInSight(200)) return done();
        if (Math.hypot(k.x - b.self.x, k.y - b.self.y) > 22) {
          if (st === 'idle' || st === 'arrived') b.goToPoint(k);
          return;
        }
        b.mover.stop();
        faceTowards(b.self, k.x, k.y, dt);
        if ((job.left -= dt) <= 0) {
          if (b.ctx.combat.loot(b.self, k) > 0) {
            b.ctx.crime.stats.corpseLoots++;
            b.self.say(b.ctx.rng.pick(CRIME.loot.lines), b.ctx.law.now, 2);
          }
          return done();
        }
        return;
      }
      case 'heal': {
        const p = job.patient;
        if (!p.alive || (p.health >= p.maxHealth * LABOR.medic.below && p.bleed <= 0) || p.law.phase !== 'none' || b.ctx.brawls?.fighting(p)) return done();
        if (Math.hypot(p.x - b.self.x, p.y - b.self.y) < LABOR.medic.range) {
          b.mover.stop();
          faceTowards(b.self, p.x, p.y, dt);
          const err = labor.treat(b.self, p);
          if (!err) {
            b.self.say('Держитесь, сейчас перевяжу.', b.ctx.law.now, 2);
            p.say('Спасибо, доктор.', b.ctx.law.now + 0.5, 2);
          }
          return done();
        }
        job.repath -= dt;
        if (job.repath <= 0 || st === 'idle' || st === 'arrived') {
          job.repath = 1.5;
          b.goToPoint(p);
        }
        return;
      }
    }
  },
  exit(b) {
    // Ушёл с работы (тревога, приказ ВС, паника) — снять брони; коробку курьер держит при себе.
    const job = b.job;
    if (job?.kind === 'dispense') b.ctx.economy.releaseDispenser(b.self);
    if (job?.kind === 'repair' && job.spot.worker === b.self) job.spot.worker = null;
    if (job?.kind === 'clean' && job.pile.worker === b.self) job.pile.worker = null;
    if (job?.kind === 'dock') b.ctx.supply.release(b.self);
    if (job?.kind === 'apply') b.ctx.cwuHq.leave(b.self);
    if (job?.kind === 'paper') b.ctx.labor.releaseDesk(b.self);
    if (job?.kind === 'visit') visitEnd(b);
    // Склад: груз на землю (подберут и донесут), брони ячеек и места в конвое снимаются.
    if (job?.kind === 'haul' && !job.done) b.ctx.arsenal.abandon(b.self, job.task);
    if (job?.kind === 'armory' && !job.done) b.ctx.arsenal.abandonArmorer(b.self, job.task);
    if (job?.kind === 'supply') b.ctx.shops.releaseSupply(b.self);
    if (job?.kind === 'shift') b.ctx.workshop.release(b.self);
    if (job?.kind === 'burgle') b.self.barPose = '';
    // Подёнщина (systems/Earnings): без груза — наряд закрыт, с грузом — донесёт после.
    b.ctx.earnings?.left(b.self);
    b.job = null;
    b.mover.speed = b.walkSpeed;
    b.mover.avoidZones = b.avoid;
  },
};

/** Комендантский час: домой (или в ближайший подъезд/двор) и сидеть там до отбоя. */
const shelterGoal = (b: CitizenBrain): number => {
  const d = b.ctx.housing?.of(b.self);
  if (d && b.mover.status !== 'failed') {
    const p = b.ctx.rng.pick(d.spots);
    const a = b.ctx.nav.nearestWalkable(p.x, p.y, 1);
    if (a >= 0) return a;
  }
  return b.ctx.war.nearestShelter(b.self.x, b.self.y, b.self);
};
const SHELTER: State<CitizenBrain> = {
  name: 'shelter',
  enter(b) {
    // Быстрым шагом, но не бегом: порог бега LAW.runSpeed — нарушение.
    b.mover.speed = LAW.runSpeed * STREET.curfew.brisk;
    b.mover.avoidZones = b.avoid;
    b.shelterSince = b.ctx.law.now;
    b.shelterSettled = false;
    const a = shelterGoal(b);
    if (a >= 0) b.mover.goTo(b.self, b.ctx, a);
  },
  update(b) {
    const st = b.mover.status;
    // Комендантский час дома — занят своим хозяйством (homeLife.ts).
    if (b.shelterSettled && !b.shelterFear && HomeLife.ready(b.ctx, b.self)) {
      b.homeLife.update(b);
      return;
    }
    if (st === 'arrived') {
      b.mover.stop();
      b.shelterSettled = true;
    } else if (st === 'failed' || (st === 'idle' && b.ctx.war.outdoors(b.self))) {
      b.shelterSettled = false;
      const a = st === 'failed' ? b.ctx.war.nearestShelter(b.self.x, b.self.y, b.self) : shelterGoal(b);
      if (a >= 0) b.mover.goTo(b.self, b.ctx, a);
    } else if (st === 'idle') b.shelterSettled = true;
  },
  exit(b) {
    b.mover.speed = b.walkSpeed;
    b.shelterFear = false;
    b.shelterPt = null;
    b.homeLife.stop(b);
    b.ctx.war.releaseShelter(b.self);
  },
};

/** Бунт: бегать вокруг точки, кричать лозунги (PARTISANS.riot). */
const RIOT: State<CitizenBrain> = {
  name: 'riot',
  enter(b) {
    b.errandRoute();
    b.mover.speed = CHARACTER.walkSpeed * PARTISANS.riot.speed;
    b.mover.stop();
  },
  update(b, dt) {
    const { ctx, self } = b;
    const now = ctx.law.now;
    if (now >= b.riotUntil || !b.riotAt) {
      b.idleLeft = ctx.rng.range(1, 3);
      return 'idle';
    }
    const st = b.mover.status;
    if (st !== 'moving' && st !== 'pending') {
      const a = randomAnchorAround(b.riotAt, ctx, 0, PARTISANS.riot.spread, b.avoid);
      if (a >= 0) b.mover.goTo(self, ctx, a);
    }
    if (ctx.rng.chance(PARTISANS.riot.shoutPerSec * dt) && !(self.speech && self.speech.until > now)) self.say(ctx.rng.pick(PARTISANS.lines.riot), now, 2);
  },
  exit(b) {
    b.mover.speed = b.walkSpeed;
    b.riotAt = null;
    b.self.law.riotUntil = 0;
  },
};

/** Стрельба рядом: бежать прочь несколько секунд. */
/**
 * Драка на кулаках (Brawls ведёт, кто с кем и до каких пор): далеко — к противнику по пути, рядом —
 * бой (MeleeFighter: обход по кругу, серии, блок и отход).
 */
const BRAWL_STATE: State<CitizenBrain> = {
  name: 'brawl',
  enter(b) {
    b.errandRoute();
    b.mover.stop();
    b.mover.speed = b.walkSpeed * 1.2;
    b.brawlRepath = 0;
    b.fighter = null;
    if (b.self.weapon) b.ctx.combat.equip(b.self, null);
  },
  update(b, dt) {
    const { self, ctx } = b;
    const o = ctx.brawls?.opponentOf(self);
    if (!o) {
      b.idleLeft = ctx.rng.range(1, 3);
      return 'idle';
    }
    if (ctx.combat.knockedOut(self)) {
      b.mover.stop();
      return;
    }
    if (Math.hypot(o.x - self.x, o.y - self.y) > MELEE.ai.engage) {
      ctx.combat.melee.guard(self, false);
      b.brawlRepath -= dt;
      if (b.brawlRepath <= 0 || b.mover.status === 'idle' || b.mover.status === 'arrived') {
        b.brawlRepath = 0.5;
        const a = ctx.nav.nearestWalkable(o.x, o.y, 2);
        if (a >= 0) b.mover.goTo(self, ctx, a);
      }
      return;
    }
    (b.fighter ??= new MeleeFighter(self)).tick(o, ctx, b.mover, b.walkSpeed, dt);
    const a = self.melee.attack;
    if (a && a.start === ctx.combat.now && ctx.rng.chance(0.08)) self.say(ctx.rng.pick(BRAWL.lines.hit), ctx.law.now, 1.5);
  },
  exit(b) {
    b.mover.speed = b.walkSpeed;
    b.ctx.combat.melee.guard(b.self, false);
    b.fighter = null;
  },
};

const PANIC: State<CitizenBrain> = {
  name: 'panic',
  enter(b) {
    const { ctx, self } = b;
    b.mover.speed = CHARACTER.runSpeed * SENSES.panic.speed;
    b.mover.avoidZones = b.avoid;
    const p = b.panicFrom;
    const goal = p ? b.goalAwayFrom(p.x, p.y) : -1;
    if (goal >= 0) b.mover.goTo(self, ctx, goal);
    const S = ctx.senses;
    if (S?.enabled) {
      S.stats.panics++;
      // Крик — заражение паникой: соседи пугаются, даже не видя причины.
      if (!S.rng.chance(SENSES.contagion.screamChance) || !S.scream(self)) self.say(phrase(S.rng, self, SENSES.lines.panic), ctx.law.now, 1.5);
    } else self.say(phrase(ctx.rng, self, LINES.panic), ctx.law.now, 1.5);
  },
  update(b) {
    const { ctx, self } = b;
    const now = ctx.law.now;
    const S = ctx.senses;
    const tier = S?.enabled ? S.tier(self) : 0;
    // Страх держится — бег продлевается (бег в панике — не нарушение, пока panicUntil впереди).
    if (tier === 3) self.panicUntil = Math.max(self.panicUntil, now + SENSES.panic.extend);
    const st = b.mover.status;
    if (self.panicUntil < now || st === 'arrived' || st === 'failed' || st === 'idle') {
      // Отбежал, а страшно — в укрытие (быстрым шагом); иначе — дух перевести.
      if (tier >= 2) {
        self.panicUntil = Math.max(self.panicUntil, now + 1.5);
        b.hideHere = false;
        return 'hide';
      }
      b.idleLeft = 1;
      return 'idle';
    }
  },
  exit(b) {
    b.mover.speed = b.walkSpeed;
  },
};

/**
 * Укрыться (страх, config/senses.ts SENSES.hide): в помещении — переждать на месте; на улице — быстрым шагом домой
 * (если близко и не мимо угрозы) или в ближайшее помещение (подъезд, двор, комната), там сидеть, пока не отпустит.
 * Не нашёл помещения и стоит на улице — недолго (STREET.curfew.outdoorHide), потом домой, а не посреди улицы.
 */
const HIDE: State<CitizenBrain> = {
  name: 'hide',
  enter(b) {
    const { ctx, self } = b;
    const H = SENSES.hide;
    b.stayUntil = 0;
    b.hideOut = false;
    self.asleep = false;
    b.mover.avoidZones = b.avoid;
    b.mover.speed = Math.min(b.walkSpeed * H.speed, LAW.runSpeed - 8);
    ctx.senses?.stats && ctx.senses.stats.hides++;
    if (b.hideHere) {
      b.mover.stop();
      hideStay(b);
      return;
    }
    const goal = b.hideGoal();
    if (goal >= 0) b.mover.goTo(self, ctx, goal);
    else {
      b.mover.stop();
      hideStay(b);
    }
  },
  update(b, dt) {
    const { ctx, self } = b;
    const now = ctx.law.now;
    const S = ctx.senses;
    if (!b.stayUntil) {
      const st = b.mover.status;
      if (st === 'arrived' || st === 'failed' || st === 'idle') {
        b.mover.stop();
        hideStay(b);
      }
      return;
    }
    // Сидит тихо, смотрит, откуда может прийти беда.
    faceTowards(self, self.fearX, self.fearY, dt);
    if (S.rng.chance(SENSES.hide.lineChance * dt) && !(self.speech && self.speech.until > now)) self.say(phrase(S.rng, self, SENSES.lines.hide), now, 1.8);
    if (b.hideOut) {
      // На улице: постоял — и домой (страх не отпустил — тем более), а не стоять у всех на виду.
      if (now >= b.stayUntil) {
        b.shelterFear = true;
        b.shelterPt = null;
        return 'shelter';
      }
      return;
    }
    if (now >= b.stayUntil && S.tier(self) === 0) {
      b.idleLeft = S.rng.range(1, 3);
      return 'idle';
    }
  },
  exit(b) {
    b.mover.speed = b.walkSpeed;
    b.mover.avoidZones = b.avoid;
    b.hideHere = false;
    b.hideOut = false;
  },
};

/** Начать сидеть в укрытии: в помещении — обычное время, на улице (или в дверном проёме) — недолго. */
function hideStay(b: CitizenBrain): void {
  const { ctx, self } = b;
  const H = SENSES.hide;
  const ts = ctx.map.tileSize;
  const outside = ctx.war.outdoors(self) || ctx.map.tileAt(Math.floor(self.x / ts), Math.floor(self.y / ts)) === T.DOOR;
  b.hideOut = outside;
  b.stayUntil = ctx.law.now + (outside ? STREET.curfew.outdoorHide : ctx.senses.rng.range(H.stay[0], H.stay[1]));
}

/** Зевака у тела (или близкий — горевать): встать неподалёку лицом к телу, переговариваться, потом уйти. */
const GAWK: State<CitizenBrain> = {
  name: 'gawk',
  enter(b) {
    const { ctx, self } = b;
    const g = b.gawk;
    b.stayUntil = 0;
    if (!g) return;
    b.mover.avoidZones = b.avoid;
    b.mover.speed = g.grieve ? Math.min(b.walkSpeed * 1.3, LAW.runSpeed - 8) : b.walkSpeed;
    const ts = ctx.nav.ts;
    const [lo, hi] = g.grieve ? [1, 2] : SENSES.body.radius;
    const a = randomAnchorAround({ x: g.corpse.x, y: g.corpse.y }, { nav: ctx.nav, rng: ctx.senses.rng }, Math.max(1, Math.round(lo / ts)), Math.max(2, Math.round(hi / ts)), b.avoid);
    if (a >= 0) b.mover.goTo(self, ctx, a);
  },
  update(b, dt) {
    const { ctx, self } = b;
    const g = b.gawk;
    const now = ctx.law.now;
    if (!g || now > g.until || !ctx.combat.corpses.includes(g.corpse)) {
      b.idleLeft = ctx.senses.rng.range(1, 3);
      return 'idle';
    }
    const st = b.mover.status;
    if (st === 'moving' || st === 'pending') return;
    b.mover.stop();
    faceTowards(self, g.corpse.x, g.corpse.y, dt);
    const S = ctx.senses;
    if (!g.said && !(self.speech && self.speech.until > now)) {
      g.said = true;
      if (g.grieve || S.rng.chance(0.4)) self.say(phrase(S.rng, self, g.grieve ? SENSES.lines.grieve : SENSES.lines.gawk), now, 2.6);
    } else if (S.rng.chance((g.grieve ? 0.12 : 0.04) * dt) && !(self.speech && self.speech.until > now)) {
      self.say(phrase(S.rng, self, g.grieve ? SENSES.lines.grieve : SENSES.lines.gawk), now, 2.4);
    }
  },
  exit(b) {
    const g = b.gawk;
    if (g) g.corpse.gawkers = Math.max(0, (g.corpse.gawkers ?? 1) - 1);
    b.gawk = null;
    b.mover.speed = b.walkSpeed;
  },
};

/**
 * Донести ВС (Suspects): быстрым шагом к ближайшему сотруднику (видно его ближе SENSES.witness.shout — окликнуть),
 * рядом — рассказать (приметы, куда побежал), он передаёт по рации. Не нашёл, кому сказать, — донос ждёт.
 */
const REPORT: State<CitizenBrain> = {
  name: 'report',
  enter(b) {
    b.mover.avoidZones = b.avoid;
    b.mover.speed = Math.min(b.walkSpeed * SENSES.witness.speed, LAW.runSpeed - 8);
    b.stayUntil = b.ctx.law.now + SENSES.witness.giveUp;
    b.reportRepath = 0;
    b.reportTalk = 0;
  },
  update(b, dt) {
    const { ctx, self } = b;
    const now = ctx.law.now;
    const tip = b.tip;
    const W = SENSES.witness;
    const sus = ctx.suspects;
    if (!tip || !sus || now > tip.until || now > b.stayUntil) {
      b.idleLeft = 1;
      return 'idle';
    }
    let to = b.reportTo;
    if (!to || !to.alive || to.downed) {
      to = b.reportTo = sus.reportTarget(self, tip);
      if (!to) {
        b.idleLeft = 1;
        return 'idle';
      }
    }
    const d = Math.hypot(to.x - self.x, to.y - self.y);
    // Окликнуть издалека, если видно (свежее и страшное — кричат, не дожидаясь).
    if (b.reportTalk === 0 && d <= W.shout && tip.shout && lineOfSight(ctx.map, self.x, self.y, to.x, to.y)) {
      self.say(phrase(ctx.senses.rng, self, SENSES.lines.shoutCp), now, 2);
      tip.shout = false;
      sus.deliver(self, to, tip, true);
      b.tip = null;
      b.idleLeft = ctx.senses.rng.range(1, 2);
      return 'idle';
    }
    if (d > W.reach) {
      b.reportRepath -= dt;
      if (b.reportRepath <= 0 || b.mover.status === 'idle' || b.mover.status === 'arrived' || b.mover.status === 'failed') {
        b.reportRepath = 1.4;
        const a = ctx.nav.nearestWalkable(to.x, to.y, 3);
        if (a >= 0) b.mover.goTo(self, ctx, a);
      }
      return;
    }
    // Рядом: рассказать, сотрудник слушает.
    b.mover.stop();
    faceTowards(self, to.x, to.y, dt);
    if (b.reportTalk === 0) {
      b.reportTalk = now + W.talk;
      self.say(sus.reportLine(self, tip), now, W.talk + 0.6);
    } else if (now >= b.reportTalk) {
      sus.deliver(self, to, tip, false);
      b.tip = null;
      b.idleLeft = ctx.senses.rng.range(1, 2);
      return 'idle';
    }
  },
  exit(b) {
    b.mover.speed = b.walkSpeed;
    b.reportTo = null;
  },
};

/** Разговор вдвоём: ведущий подходит, оба стоят лицом друг к другу и обмениваются репликами. */
const CHAT: State<CitizenBrain> = {
  name: 'chat',
  enter(b) {
    const C = STREET.chat;
    b.chatUntil = 0;
    b.chatPair = null;
    b.chatLine = 0;
    const kin = !!b.partner && ((b.partner.family >= 0 && b.partner.family === b.self.family) || !!b.ctx.relations?.loved(b.self, b.partner));
    b.meetUntil = b.ctx.law.now + (kin ? FAMILIES.meetTimeout : C.meetTimeout);
    if (!b.chatLead) b.mover.stop();
    else if (b.partner) {
      b.leisureRoute();
      b.goToPoint(b.partner);
    }
  },
  update(b, dt) {
    const C = STREET.chat;
    const { ctx, self } = b;
    const now = ctx.law.now;
    const p = b.partner;
    const pb = p?.brain instanceof CitizenBrain ? p.brain : null;
    if (!p || !p.alive || !pb || pb.partner !== self || pb.fsm.current !== 'chat') {
      b.partner = null;
      b.idleLeft = ctx.rng.range(0.5, 2);
      return 'idle';
    }
    const d = Math.hypot(p.x - self.x, p.y - self.y);
    if (!b.chatUntil) {
      faceTowards(self, p.x, p.y, dt);
      if (now > b.meetUntil) return b.endChat(false);
      if (!b.chatLead) return;
      if (d <= C.gap + 8) {
        b.mover.stop();
        b.chatUntil = pb.chatUntil = now + ctx.rng.range(C.time[0], C.time[1]) * b.chatMul;
        b.nextLine = now + 0.4;
        ctx.relations?.chatBegan(self, p);
      } else if (b.mover.status !== 'moving' && b.mover.status !== 'pending') b.goToPoint(p);
      return;
    }
    b.mover.stop();
    faceTowards(self, p.x, p.y, dt);
    if (!b.chatLead) return;
    // Ведущий ведёт беседу: тема за темой (Talk) — слухи, обстановка, родня, дела банды; без повторов.
    if (ctx.talk.busy(self)) b.nextLine = now + C.lineEvery[0];
    else if (now >= b.nextLine) {
      const kin = p.family >= 0 && p.family === self.family;
      const g = ctx.gangs?.of(self);
      ctx.talk.converse(self, p, kin ? 'family' : g && g === ctx.gangs.of(p) ? 'gang' : 'street');
      b.nextLine = now + ctx.rng.range(C.lineEvery[0], C.lineEvery[1]);
    }
    if (now >= b.chatUntil && ctx.talk.mayLeave(self, b.chatUntil)) b.endChat(ctx.rng.chance(C.strollChance));
  },
  exit(b) {
    // Прервали (проверка ВС, стрельба) — собеседник тоже расходится.
    b.ctx.talk.stop(b.self);
    b.chatMul = 1;
    const p = b.partner;
    if (!p) return;
    const now = b.ctx.law.now;
    b.partner = null;
    b.lastChat = now;
    const pb = p.brain instanceof CitizenBrain && p.brain.partner === b.self ? p.brain : null;
    if (!pb) return;
    pb.partner = null;
    pb.lastChat = now;
    if (pb.fsm.current === 'chat') {
      pb.idleLeft = b.ctx.rng.range(1, 3);
      pb.fsm.change('idle');
    }
  },
};

/** Погреться у бочки с огнём: занять место в кругу, постоять, перекинуться словом. */
const BARREL: State<CitizenBrain> = {
  name: 'barrel',
  enter(b) {
    b.leisureRoute();
    b.stayUntil = 0;
    b.meetUntil = b.ctx.law.now + 60;
    b.barrel = b.ctx.street.takeBarrelSlot(b.self);
    if (!b.barrel || !b.goToPoint(b.barrel.barrel.slots[b.barrel.slot])) b.idleLeft = 0.5;
  },
  update(b, dt) {
    const B = STREET.barrel;
    const { ctx, self } = b;
    const now = ctx.law.now;
    const r = b.barrel;
    if (!r) return 'idle';
    const slot = r.barrel.slots[r.slot];
    const st = b.mover.status;
    if (!b.stayUntil) {
      if (st === 'failed' || now > b.meetUntil) return 'idle';
      if (st === 'arrived' || Math.hypot(slot.x - self.x, slot.y - self.y) < 10) {
        b.mover.stop();
        b.stayUntil = now + ctx.rng.range(B.time[0], B.time[1]);
      } else if (st === 'idle') b.goToPoint(slot);
      return;
    }
    faceTowards(self, r.barrel.x, r.barrel.y, dt);
    // У бочки — разговор с соседом по кругу (слухи, обстановка) или реплика в огонь.
    if (!ctx.talk.busy(self) && ctx.rng.chance(dt / ((B.lineEvery[0] + B.lineEvery[1]) / 2)) && !(self.speech && self.speech.until > now)) {
      const mate = r.barrel.taken.find((o) => o && o !== self && o.alive && o.brain instanceof CitizenBrain && o.brain.fsm.current === 'barrel' && o.brain.stayUntil > 0 && !ctx.talk.busy(o));
      if (!(mate && ctx.rng.chance(0.55) && ctx.talk.converse(self, mate, 'barrel'))) self.say(ctx.talk.remark(self, 'barrel', STREET.barrelLines), now, 2.8);
    }
    if (now >= b.stayUntil && ctx.talk.mayLeave(self, b.stayUntil)) {
      b.idleLeft = ctx.rng.range(1, 3);
      return 'idle';
    }
  },
  exit(b) {
    b.ctx.talk.stop(b.self);
    b.ctx.street.releaseBarrelSlot(b.self);
    b.barrel = null;
  },
};

/** Посидеть на скамейке проспекта (зелёный код); сосед по скамейке — беседа, ведёт младший по id. */
const BENCH: State<CitizenBrain> = {
  name: 'bench',
  enter(b) {
    b.leisureRoute();
    b.stayUntil = 0;
    b.chatPair = null;
    b.chatLine = 0;
    b.meetUntil = b.ctx.law.now + 70;
    b.bench = b.ctx.street.takeBenchSeat(b.self);
    if (!b.bench || !b.goToPoint(b.bench.bench.seats[b.bench.seat])) b.idleLeft = 0.5;
  },
  update(b, dt) {
    const B = STREET.bench;
    const { ctx, self } = b;
    const now = ctx.law.now;
    const r = b.bench;
    if (!r) return 'idle';
    const bench = r.bench;
    const seat = bench.seats[r.seat];
    // Код сменился — встаём и уходим.
    if (ctx.war.code !== 'green') return 'idle';
    const st = b.mover.status;
    if (!b.stayUntil) {
      if (st === 'failed' || now > b.meetUntil) return 'idle';
      if (st === 'arrived' || Math.hypot(seat.x - self.x, seat.y - self.y) < 10) {
        b.mover.stop();
        b.stayUntil = now + ctx.rng.range(B.time[0], B.time[1]);
        self.seated = 'sit';
        b.nextLine = now + ctx.rng.range(1, 2.5);
      } else if (st === 'idle') b.goToPoint(seat);
      return;
    }
    b.mover.stop();
    const n = bench.taken[1 - r.seat];
    const nb = n && n.alive && n.brain instanceof CitizenBrain && n.brain.fsm.current === 'bench' && n.brain.stayUntil > 0 ? n.brain : null;
    if (nb && n) {
      // Сидят вдвоём — повернулись друг к другу вполоборота (к улице и к соседу).
      faceTowards(self, (n.x + seat.x) / 2 + bench.nx * 40, (n.y + seat.y) / 2 + bench.ny * 40, dt);
      if (self.id < n.id) {
        if (ctx.talk.busy(self)) b.nextLine = now + B.lineEvery[0];
        else if (now >= b.nextLine) {
          if (ctx.talk.converse(self, n, n.family >= 0 && n.family === self.family ? 'family' : 'bench')) ctx.street.stats.benchTalks++;
          b.nextLine = now + ctx.rng.range(B.lineEvery[0], B.lineEvery[1]);
        }
      }
      // Досидеть вместе: собеседник не уходит раньше ведущего.
      if (self.id < n.id) nb.stayUntil = Math.max(nb.stayUntil, b.stayUntil);
    } else {
      faceTowards(self, seat.x + bench.nx * 60, seat.y + bench.ny * 60, dt);
      if (now >= b.nextLine) {
        b.nextLine = now + ctx.rng.range(B.soloLineEvery[0], B.soloLineEvery[1]);
        if (!(self.speech && self.speech.until > now)) self.say(ctx.talk.remark(self, 'bench', STREET.benchLines), now, 2.6);
      }
    }
    if (now >= b.stayUntil && ctx.talk.mayLeave(self, b.stayUntil)) {
      b.idleLeft = ctx.rng.range(1, 3);
      return 'idle';
    }
  },
  exit(b) {
    b.ctx.talk.stop(b.self);
    b.ctx.street.releaseBenchSeat(b.self);
    b.bench = null;
    b.self.seated = '';
    b.stayUntil = 0;
  },
};

/**
 * Домой — в свою комнату (Housing: дом на проспекте, в общежитии, особняк, дом квартала): побыть,
 * иногда поспать на кровати, потом снова на улицу. Бездомный — в ближайший подъезд.
 */
const HOME: State<CitizenBrain> = {
  name: 'home',
  enter(b) {
    const { ctx, self } = b;
    b.errandRoute();
    b.stayUntil = 0;
    b.sleeping = false;
    b.nextHome = ctx.law.now + ctx.rng.range(HOUSING.visit.every[0], HOUSING.visit.every[1]);
    const d = ctx.housing?.of(self);
    if (d) {
      b.sleeping = !!d.bed && (b.nightSleep || (b.hostUntil <= ctx.law.now && ctx.rng.chance(HOUSING.sleepChance)));
      ctx.street.stats.homes++;
      ctx.housing.stats.visits++;
      if (!b.goToPoint((b.sleeping ? HomeLife.bed(ctx, self) : null) ?? ctx.housing.spot(d, b.sleeping))) b.idleLeft = 0.5;
      return;
    }
    // Бездомный (systems/Households): к своей подстилке во дворе.
    const nook = ctx.households?.nookOf(self);
    if (nook) {
      b.sleeping = b.nightSleep || ctx.rng.chance(HOUSEHOLDS.homeless.nap);
      if (!b.goToPoint(nook)) b.idleLeft = 0.5;
      return;
    }
    const a = ctx.street.homeNear(self);
    if (a >= 0) b.mover.goTo(self, ctx, a);
    else b.idleLeft = 0.5;
  },
  update(b) {
    const { ctx, self } = b;
    const st = b.mover.status;
    const now = ctx.law.now;
    if (!b.stayUntil) {
      if (st === 'failed' || st === 'idle') return 'idle';
      if (st === 'arrived') {
        // Пришёл в свой дом — переоделся: кровь с одежды уже не видна (Senses, Suspects).
        if (ctx.housing?.of(self)) self.bloodyUntil = 0;
        // Нужды: дома — помыться с мылом, почитать газету.
        ctx.needs?.atHome(self);
        // Пришёл спать — деньги и еду по местам (днём за этим подойдёт к шкафу сам, homeLife.ts).
        if (b.sleeping) ctx.households?.tuck(self);
        const nook = ctx.households?.nookOf(self) ?? null;
        const H = HOUSING;
        const [lo, hi] = b.sleeping ? H.sleep : H.stay;
        // Ночью — до утра (свой час подъёма), а не на пару минут.
        const wake = b.nightSleep ? ctx.routine.untilWake(self) : 0;
        b.stayUntil = now + (wake > 0 ? wake + ctx.rng.range(0, 15) : ctx.rng.range(lo, hi));
        // Ждёт гостя (план дня) — дома до условленного часа.
        if (b.hostUntil > now) b.stayUntil = Math.max(b.stayUntil, b.hostUntil);
        if (!b.sleeping || !HomeLife.ready(ctx, self) || !b.homeLife.sleep(b)) {
          self.asleep = b.sleeping;
          self.sleepAt = !b.sleeping ? null : nook ? nook.box : !ctx.furnishings?.present ? ctx.housing.of(self)?.bedBox ?? null : null;
        }
        if (b.sleeping) ctx.housing.stats.sleeps++;
        if (ctx.rng.chance(0.3)) self.say(phrase(ctx.rng, self, b.sleeping ? H.lines.sleep : nook ? HOUSEHOLDS.lines.nook : H.lines.home), now, 2);
      }
      return;
    }
    if (b.sleeping && ctx.rng.chance(0.04 / 60)) self.say(phrase(ctx.rng, self, HOUSING.lines.sleep), now, 1.5);
    // Утро настало раньше расчёта (часы сдвинулись — загрузка, тест) — встаёт.
    if (b.nightSleep && !ctx.routine.asleepTime(self)) b.stayUntil = Math.min(b.stayUntil, now);
    // Не спит — занят своим хозяйством (homeLife.ts).
    if (!b.sleeping && now < b.stayUntil && HomeLife.ready(ctx, self)) {
      b.homeLife.update(b);
      // Взял отложенное (systems/HomeMarket) — сразу к окну жилконторы.
      if (ctx.homeMarket?.errand(self)) b.stayUntil = Math.min(b.stayUntil, now);
    }
    // Сварил — доест, потом уйдёт (systems/Households).
    if (now >= b.stayUntil && now < b.stayUntil + 45 && ctx.households?.enabled && (b.homeLife.atMeal || self.soupBowl) && HomeLife.ready(ctx, self)) {
      b.homeLife.update(b);
      return;
    }
    if (now >= b.stayUntil) {
      if (b.nightSleep) {
        // Утро: встал — и сразу решает, куда (очередь, смена, дела).
        ctx.relations?.think(self, 'rested');
        ctx.homeCare?.woke(self);
        if (ctx.rng.chance(0.35)) self.say(ctx.rng.pick(ROUTINE.lines.wake), now, 2);
        b.idleLeft = ctx.rng.range(0.5, 3);
        return 'idle';
      }
      if (ctx.rng.chance(0.2)) self.say(ctx.rng.pick(HOUSING.lines.leave), now, 2);
      b.idleLeft = 0.5;
      return 'walk';
    }
  },
  exit(b) {
    b.sleeping = false;
    b.nightSleep = false;
    b.hostUntil = 0;
    b.homeLife.stop(b);
    b.self.asleep = false;
    b.self.sleepAt = null;
    b.mover.speed = b.walkSpeed;
  },
};

/** Карты в общей комнате общежития: сесть за стол, играть; сидящий с меньшим id ведёт игру репликами. */
const CARDS: State<CitizenBrain> = {
  name: 'cards',
  enter(b) {
    b.leisureRoute();
    b.stayUntil = 0;
    b.meetUntil = b.ctx.law.now + 80;
    b.table = b.ctx.street.takeTableSeat(b.self);
    if (!b.table || !b.goToPoint(b.table.table.seats[b.table.seat])) b.idleLeft = 0.5;
  },
  update(b, dt) {
    const C = STREET.cards;
    const { ctx, self } = b;
    const now = ctx.law.now;
    const r = b.table;
    if (!r) return 'idle';
    const t = r.table;
    const seat = t.seats[r.seat];
    const st = b.mover.status;
    if (!b.stayUntil) {
      if (st === 'failed' || now > b.meetUntil) return 'idle';
      if (st === 'arrived' || Math.hypot(seat.x - self.x, seat.y - self.y) < 10) {
        b.mover.stop();
        const chair = t.chairs?.[r.seat];
        if (chair && !ctx.furnishings.take(self, chair, 'cards')) return 'idle';
        b.stayUntil = now + ctx.rng.range(C.time[0], C.time[1]);
        self.seated = 'cards';
        b.nextLine = now + ctx.rng.range(1, 3);
      } else if (st === 'idle') b.goToPoint(seat);
      return;
    }
    b.mover.stop();
    if (!self.perch) faceTowards(self, t.x, t.y, dt);
    // Играют, если за столом ещё кто-то сидит.
    const others = t.taken.filter((o) => o && o !== self && o.alive && o.brain instanceof CitizenBrain && o.brain.fsm.current === 'cards' && o.brain.stayUntil > 0) as Character[];
    if (others.length && now >= b.nextLine) {
      b.nextLine = now + ctx.rng.range(C.lineEvery[0], C.lineEvery[1]);
      if (!(self.speech && self.speech.until > now)) self.say(ctx.talk.remark(self, 'cards', STREET.cardLines), now, 2.4);
    }
    if (now >= b.stayUntil) {
      b.idleLeft = ctx.rng.range(1, 3);
      return 'idle';
    }
  },
  exit(b) {
    b.ctx.street.releaseTableSeat(b.self);
    if (b.self.perch) b.ctx.furnishings.leave(b.self);
    b.table = null;
    b.self.seated = '';
    b.stayUntil = 0;
  },
};

/** Общая столовая: сесть за стол, поесть (паёк из инвентаря), перекинуться словом с соседями. */
const CANTEEN: State<CitizenBrain> = {
  name: 'canteen',
  enter(b) {
    b.errandRoute();
    const shops = b.ctx.shops;
    b.stayUntil = 0;
    b.meetUntil = b.ctx.law.now + 120;
    // Без пайка — сперва к раздаче за супом.
    b.soupFirst = !shops.foodOf(b.self) && !b.self.soupBowl && shops.soupReady && !!shops.serveSpot;
    b.seat = shops.takeSeat(b.self, b.ctx.rng);
    if (!b.seat || !b.goToPoint(b.soupFirst ? shops.serveSpot! : b.seat)) b.idleLeft = 0.5;
  },
  update(b, dt) {
    const M = ARBAT.meal;
    const { ctx, self } = b;
    const now = ctx.law.now;
    const seat = b.seat;
    if (!seat) return 'idle';
    const st = b.mover.status;
    if (b.soupFirst) {
      const sv = ctx.shops.serveSpot!;
      if (st === 'failed' || now > b.meetUntil) return 'idle';
      if (st === 'arrived' || Math.hypot(sv.x - self.x, sv.y - self.y) < 14) {
        b.mover.stop();
        // Суп кончился или повар ушёл — есть нечего.
        if (!ctx.shops.takeSoup(self)) {
          self.say(ctx.rng.pick(ARBAT.lines.empty), now, 2);
          return 'idle';
        }
        if (ctx.rng.chance(0.4)) self.say(ctx.rng.pick(ARBAT.lines.soup), now, 2);
        b.soupFirst = false;
        b.goToPoint(seat);
      } else if (st === 'idle') b.goToPoint(sv);
      return;
    }
    if (!b.stayUntil) {
      if (st === 'failed' || now > b.meetUntil) return 'idle';
      if (st === 'arrived' || Math.hypot(seat.x - self.x, seat.y - self.y) < 10) {
        b.mover.stop();
        b.stayUntil = now + ctx.rng.range(M.eat[0], M.eat[1]);
        self.seated = 'eat';
        b.nextLine = now + ctx.rng.range(1, 4);
      } else if (st === 'idle') b.goToPoint(seat);
      return;
    }
    b.mover.stop();
    faceTowards(self, seat.lookX, seat.lookY, dt);
    // За столом с соседями — разговор.
    const others = ctx.shops.seats.some((o) => o !== seat && o.table === seat.table && o.taken && o.taken.alive && o.taken.brain instanceof CitizenBrain && o.taken.brain.fsm.current === 'canteen' && o.taken.brain.stayUntil > 0);
    if (others && now >= b.nextLine && !ctx.talk.busy(self)) {
      b.nextLine = now + ctx.rng.range(M.lineEvery[0], M.lineEvery[1]);
      // Сосед по столу — беседа; иначе — про еду.
      const mate = ctx.shops.seats.find((o) => o !== seat && o.table === seat.table && o.taken && o.taken.alive && o.taken.brain instanceof CitizenBrain && o.taken.brain.fsm.current === 'canteen' && !ctx.talk.busy(o.taken))?.taken;
      if (!(mate && ctx.rng.chance(0.5) && ctx.talk.converse(self, mate, 'canteen')) && !(self.speech && self.speech.until > now)) self.say(ctx.talk.remark(self, 'canteen', ARBAT.lines.canteen), now, 2.4);
    }
    if (now >= b.stayUntil && ctx.talk.mayLeave(self, b.stayUntil)) {
      ctx.shops.eat(self);
      b.idleLeft = ctx.rng.range(1, 3);
      return 'idle';
    }
  },
  exit(b) {
    b.ctx.talk.stop(b.self);
    b.ctx.shops.releaseSeat(b.self);
    b.seat = null;
    b.self.seated = '';
    b.stayUntil = 0;
    b.soupFirst = false;
    // Не доел (ВС, стрельба) — миска остаётся на столе.
    b.self.soupBowl = false;
  },
};

/** По лавкам проспекта: дойти до прилавка или окошка ларька, постоять, купить что по карману. */
const SHOPPING: State<CitizenBrain> = {
  name: 'shopping',
  enter(b) {
    b.stayUntil = 0;
    b.meetUntil = b.ctx.law.now + 90;
    // За нужным (systems/Needs) — лавка уже выбрана; иначе — посмотреть в ближайшей.
    if (b.shopFor && b.shopGo) b.errandRoute();
    else {
      b.leisureRoute();
      b.shopFor = null;
      b.shopGo = b.ctx.shops.pickShop(b.self, b.ctx.rng);
    }
    if (!b.shopGo || !b.goToPoint(b.shopGo.front)) b.idleLeft = 0.5;
    else b.ctx.shops.stats.visits++;
  },
  update(b, dt) {
    const V = ARBAT.visit;
    const { ctx, self } = b;
    const now = ctx.law.now;
    const s = b.shopGo;
    if (!s) return 'idle';
    const st = b.mover.status;
    if (!b.stayUntil) {
      if (st === 'failed' || now > b.meetUntil) return 'idle';
      if (st === 'arrived' || Math.hypot(s.front.x - self.x, s.front.y - self.y) < 12) {
        b.mover.stop();
        b.stayUntil = now + ctx.rng.range(V.stay[0], V.stay[1]);
      } else if (st === 'idle') b.goToPoint(s.front);
      return;
    }
    b.mover.stop();
    faceTowards(self, s.look.x, s.look.y, dt);
    if (now >= b.stayUntil) {
      const L = ARBAT.lines;
      // Закрыто (продавца нет) или полки пусты (коробку из штаба ТС не донесли).
      const why = ctx.shops.refusal(s);
      if (why) {
        if (why === 'closed') ctx.shops.stats.closed++;
        else ctx.shops.stats.empty++;
        self.say(why === 'closed' && ctx.shops.closedEarly(s) ? ESCALATION.lines.shopEarly : ctx.rng.pick(why === 'closed' ? L.closed : L.empty), now, 2);
        b.idleLeft = ctx.rng.range(1, 3);
        return 'idle';
      }
      if (ctx.needs?.enabled) {
        // Нужды: купить нужное по бюджету; ничего не нужно — в ателье можно приодеться (как раньше).
        const got = ctx.needs.shop(self, s, b.shopFor);
        const clothes = got !== '' && !got.length && !b.shopFor && s.stock.some((id) => ITEMS[id].gear?.cloth) ? ctx.shops.npcBuy(self, s, ctx.rng) : null;
        const line = got === '' ? NEEDS.lines.noMoney : got.length ? NEEDS.lines.buy : clothes ? L.buy : L.browse;
        if (ctx.rng.chance(0.5)) self.say(ctx.rng.pick(line), now, 2);
      } else {
        const bought = s.stock.length && self.money >= V.minMoney ? ctx.shops.npcBuy(self, s, ctx.rng) : null;
        const line = bought ? L.buy : s.stock.length && self.money < V.minMoney ? L.broke : L.browse;
        if (ctx.rng.chance(0.5)) self.say(ctx.rng.pick(line), now, 2);
      }
      b.idleLeft = ctx.rng.range(1, 3);
      return 'idle';
    }
  },
  exit(b) {
    b.shopGo = null;
    b.shopFor = null;
    b.stayUntil = 0;
  },
};

/** Перекур: отойти в сторонку, постоять с сигаретой (огонёк и дымок), пробормотать что-нибудь. */
const SMOKE: State<CitizenBrain> = {
  name: 'smoke',
  enter(b) {
    const S = STREET.smoke;
    b.leisureRoute();
    b.stayUntil = 0;
    if (b.goLean()) return;
    const a = randomAnchorAround(b.self, b.ctx, S.spot[0], S.spot[1], b.leisureAvoid);
    if (a >= 0) b.mover.goTo(b.self, b.ctx, a);
    else b.idleLeft = 0.5;
  },
  update(b, dt) {
    const S = STREET.smoke;
    const { ctx, self } = b;
    const now = ctx.law.now;
    const st = b.mover.status;
    if (!b.stayUntil) {
      if (st === 'failed' || st === 'idle') return 'idle';
      if (st === 'arrived') {
        // Нужды: перекур — это сигарета из кармана; нет её — только тянет.
        if (ctx.needs?.enabled && !ctx.needs.smoke(self)) {
          self.say(ctx.rng.pick(NEEDS.lines.craving), now, 2);
          ctx.relations?.think(self, 'craving');
          b.idleLeft = ctx.rng.range(0.5, 2);
          return 'idle';
        }
        b.stayUntil = now + ctx.rng.range(S.time[0], S.time[1]);
        b.nextLine = now + ctx.rng.range(2, 5);
        b.glanceDir = ctx.rng.range(0, Math.PI * 2);
        b.settleLean();
        self.smoking = true;
        ctx.street.stats.smokes++;
      }
      return;
    }
    if (b.leanSpot) b.holdLean(dt);
    else turnTowards(self, b.glanceDir, dt);
    if (now >= b.nextLine) {
      b.nextLine = now + ctx.rng.range(S.lineEvery[0], S.lineEvery[1]);
      if (!(self.speech && self.speech.until > now)) self.say(ctx.talk.remark(self, 'smoke', STREET.smokeLines), now, 2.4);
    }
    if (now >= b.stayUntil) {
      b.idleLeft = ctx.rng.range(0.5, 2);
      return 'walk';
    }
  },
  exit(b) {
    b.self.smoking = false;
    b.stayUntil = 0;
    b.leaveWall();
  },
};

/** Постоять у стены или у фонаря: подойти вплотную, прислониться, поглядывать по сторонам (STREET.lounge). */
const LOUNGE: State<CitizenBrain> = {
  name: 'lounge',
  enter(b) {
    b.leisureRoute();
    b.stayUntil = 0;
    if (!b.goLean()) b.idleLeft = 0.5;
  },
  update(b, dt) {
    const L = STREET.lounge;
    const { ctx, self } = b;
    const now = ctx.law.now;
    const st = b.mover.status;
    if (!b.stayUntil) {
      if (!b.leanSpot || st === 'failed' || st === 'idle') return 'idle';
      if (st === 'arrived') {
        b.stayUntil = now + ctx.rng.range(L.time[0], L.time[1]);
        b.nextLine = now + ctx.rng.range(L.lineEvery[0], L.lineEvery[1]);
        b.settleLean();
        ctx.street.stats.lounges++;
      }
      return;
    }
    b.holdLean(dt);
    if (now >= b.nextLine) {
      b.nextLine = now + ctx.rng.range(L.lineEvery[0], L.lineEvery[1]);
      if (ctx.rng.chance(L.line) && !(self.speech && self.speech.until > now)) self.say(ctx.rng.pick(STREET.loungeLines), now, 2.6);
    }
    if (now >= b.stayUntil) {
      b.idleLeft = ctx.rng.range(0.5, 2);
      return 'walk';
    }
  },
  exit(b) {
    b.stayUntil = 0;
    b.leaveWall();
  },
};

/** Доска объявлений: подойти, прочитать, хмыкнуть. */
const NOTICE: State<CitizenBrain> = {
  name: 'notice',
  enter(b) {
    b.leisureRoute();
    b.stayUntil = 0;
    b.board = b.ctx.street.boardNear(b.self);
    if (!b.board || !b.goToPoint(b.board.stand)) b.idleLeft = 0.5;
  },
  update(b, dt) {
    const N = STREET.notice;
    const { ctx, self } = b;
    const now = ctx.law.now;
    const board = b.board;
    if (!board) return 'idle';
    const st = b.mover.status;
    if (!b.stayUntil) {
      if (st === 'failed' || st === 'idle') return 'idle';
      if (st === 'arrived' || Math.hypot(board.stand.x - self.x, board.stand.y - self.y) < 12) {
        b.mover.stop();
        b.stayUntil = now + ctx.rng.range(N.time[0], N.time[1]);
        b.nextLine = now + ctx.rng.range(1.5, 3);
        ctx.street.stats.notices++;
      }
      return;
    }
    faceTowards(self, board.x, board.y, dt);
    if (b.nextLine > 0 && now >= b.nextLine) {
      b.nextLine = 0;
      if (!(self.speech && self.speech.until > now)) self.say(ctx.talk.remark(self, 'notice', STREET.noticeLines), now, 2.6);
    }
    if (now >= b.stayUntil) {
      b.idleLeft = ctx.rng.range(0.5, 2);
      return 'walk';
    }
  },
  exit(b) {
    b.board = null;
    b.stayUntil = 0;
  },
};

/**
 * Памятное место (systems/Memorials.ts): подойти к мемориалу, встать лицом к нему на STREET.mourn.stay с, сказать слово.
 * Пришёл — Memorials.visit (цветы, свечи, слухи). Стоят по делу — предохранитель застывших их не будит.
 */
const MOURN: State<CitizenBrain> = {
  name: 'mourn',
  enter(b) {
    const { ctx, self } = b;
    b.errandRoute();
    b.stayUntil = 0;
    b.meetUntil = ctx.law.now + STREET.mourn.giveUp;
    const m = b.memorial;
    b.mournSpot = m ? ctx.memorials.spot(m, self) : null;
    if (!m || !b.mournSpot || !b.goToPoint(b.mournSpot)) {
      b.memorial = null;
      b.idleLeft = 0.5;
    }
  },
  update(b, dt) {
    const M = STREET.mourn;
    const { ctx, self } = b;
    const now = ctx.law.now;
    const m = b.memorial;
    const spot = b.mournSpot;
    if (!m || !spot || !ctx.memorials?.list.includes(m) || now > m.until) {
      b.idleLeft = ctx.rng.range(0.5, 2);
      return 'idle';
    }
    const st = b.mover.status;
    if (!b.stayUntil) {
      if (st === 'failed' || now > b.meetUntil) {
        b.idleLeft = ctx.rng.range(0.5, 2);
        return 'idle';
      }
      if (st === 'arrived' || Math.hypot(spot.x - self.x, spot.y - self.y) < 12) {
        b.mover.stop();
        b.stayUntil = now + ctx.rng.range(M.stay[0], M.stay[1]);
        b.nextLine = now + (b.stayUntil - now) * 0.55;
        b.lastMourn = now;
        // Слово при приходе говорит сама Memorials.visit — своё не добавляем.
        ctx.memorials.visit(self, m);
      } else if (st === 'idle') b.goToPoint(spot);
      return;
    }
    faceTowards(self, m.x, m.y, dt);
    // Посреди стояния — ещё слово (Memorials.visit уже сказал своё при приходе).
    if (b.nextLine > 0 && now >= b.nextLine) {
      b.nextLine = 0;
      if (ctx.rng.chance(M.lineChance)) b.mournSay(m, now);
    }
    if (now >= b.stayUntil) {
      b.idleLeft = ctx.rng.range(1, 3);
      return 'idle';
    }
  },
  exit(b) {
    b.memorial = null;
    b.mournSpot = null;
    b.stayUntil = 0;
  },
};

/** Слушать обращение Коменданта на площади. */
/**
 * Любимое место (systems/DayPlan): своё кафе, скамейка или бочка в свой час — сесть (у бочки — встать), посидеть; свои
 * завсегдатаи рядом — беседа (ведёт младший по id), один — реплика. Всё занято — «занято», дальше по делам.
 */
const HAUNT: State<CitizenBrain> = {
  name: 'haunt',
  enter(b) {
    const { ctx, self } = b;
    b.leisureRoute();
    b.stayUntil = 0;
    b.meetUntil = ctx.law.now + 120;
    b.hauntSpot = ctx.dayPlan?.claim(self) ?? null;
    if (!b.hauntSpot) {
      // Занято — вслух; скамейки закрыты (код не зелёный) — молча, дальше по делам.
      const shut = ctx.dayPlan?.hauntOf(self)?.kind === 'bench' && ctx.war.code !== 'green';
      if (ctx.dayPlan) ctx.dayPlan.stats.noSpot++;
      if (!shut && ctx.rng.chance(0.5)) self.say(phrase(ctx.rng, self, DAY_PLAN.lines.full), ctx.law.now, 2);
      b.idleLeft = 0.5;
      return;
    }
    if (!b.goToPoint(b.hauntSpot)) b.idleLeft = 0.5;
  },
  update(b, dt) {
    const H = DAY_PLAN.haunt;
    const { ctx, self } = b;
    const now = ctx.law.now;
    const s = b.hauntSpot;
    const dp = ctx.dayPlan;
    if (!s || !dp) return 'idle';
    if (s.kind === 'bench' && ctx.war.code !== 'green') return 'idle';
    const st = b.mover.status;
    if (!b.stayUntil) {
      if (st === 'failed' || now > b.meetUntil) {
        if (st === 'failed') dp.stats.hauntFailed++;
        else dp.stats.hauntTimeout++;
        b.ctx.dayPlan?.release(self);
        b.hauntSpot = null;
        return 'idle';
      }
      if (st === 'arrived' || Math.hypot(s.x - self.x, s.y - self.y) < 10) {
        b.mover.stop();
        b.stayUntil = now + ctx.rng.range(H.stay[0], H.stay[1]);
        if (s.sit) self.seated = 'sit';
        b.nextLine = now + ctx.rng.range(2, 4);
        dp.stats.hauntSat++;
        // В кафе за столик не садятся бесплатно: чашка — в кассу хозяину, если по карману.
        if (s.kind === 'cafe') dp.cup(self, s.idx);
        const mate = dp.mates(self, s)[0];
        if (mate) {
          dp.stats.regulars++;
          if (ctx.rng.chance(0.5)) self.say(phrase(ctx.rng, self, DAY_PLAN.lines.regular, mate), now, 2.4);
        }
      } else if (st === 'idle') b.goToPoint(s);
      return;
    }
    b.mover.stop();
    const mate = dp.mates(self, s)[0] ?? null;
    // За столиком — вполоборота к соседу; у бочки — в огонь.
    if (mate && s.kind !== 'barrel') faceTowards(self, (mate.x + s.lookX) / 2, (mate.y + s.lookY) / 2, dt);
    else faceTowards(self, s.lookX, s.lookY, dt);
    const ctxKind = s.kind === 'barrel' ? 'barrel' : 'bench';
    if (now >= b.nextLine) {
      b.nextLine = now + ctx.rng.range(H.lineEvery[0], H.lineEvery[1]);
      if (mate && self.id < mate.id) {
        if (!ctx.talk.busy(self)) ctx.talk.converse(self, mate, ctxKind);
      } else if (!mate && ctx.rng.chance(0.35) && !(self.speech && self.speech.until > now)) {
        self.say(ctx.talk.remark(self, ctxKind, s.kind === 'barrel' ? STREET.barrelLines : STREET.benchLines), now, 2.6);
      }
    }
    // Досидеть вместе: собеседник не уходит раньше ведущего.
    if (mate && self.id < mate.id && mate.brain instanceof CitizenBrain) mate.brain.stayUntil = Math.max(mate.brain.stayUntil, b.stayUntil);
    if (now >= b.stayUntil && ctx.talk.mayLeave(self, b.stayUntil)) {
      ctx.relations?.think(self, 'haunt');
      b.idleLeft = ctx.rng.range(1, 3);
      return 'idle';
    }
  },
  exit(b) {
    b.ctx.talk.stop(b.self);
    // Прервали по дороге (проверка ВС, страх, голод) — для замера.
    if (b.hauntSpot && !b.stayUntil && b.ctx.dayPlan) b.ctx.dayPlan.stats.hauntBroken++;
    b.ctx.dayPlan?.release(b.self);
    b.hauntSpot = null;
    b.self.seated = '';
    b.stayUntil = 0;
  },
};

/**
 * В гости (systems/DayPlan): к дому родни или друга к условленному часу. Хозяин рядом и свободен — беседа (дольше
 * уличной); у двери никого DAY_PLAN.visit.wait с — «а договаривались», дальше по делам.
 */
const VISIT: State<CitizenBrain> = {
  name: 'visit',
  enter(b) {
    const { ctx } = b;
    b.errandRoute();
    b.stayUntil = 0;
    b.meetUntil = ctx.law.now + 160;
    const host = b.slot?.other;
    const d = host ? ctx.housing?.of(host) : null;
    if (!host || !d || !b.goToPoint(d.at)) {
      b.slot = null;
      b.idleLeft = 0.5;
    }
  },
  update(b) {
    const V = DAY_PLAN.visit;
    const { ctx, self } = b;
    const now = ctx.law.now;
    const host = b.slot?.other ?? null;
    const d = host ? ctx.housing?.of(host) : null;
    if (!host || !d || !host.alive) return 'idle';
    const hb = host.brain;
    const hs = hb instanceof CitizenBrain ? hb.fsm.current : '';
    const free = hb instanceof CitizenBrain && host.law.phase === 'none' && !hb.partner && (hs === 'home' || hs === 'idle' || hs === 'walk');
    if (free && Math.hypot(host.x - self.x, host.y - self.y) < 90 && lineOfSight(ctx.map, self.x, self.y, host.x, host.y)) {
      ctx.dayPlan?.met(self, host);
      b.slot = null;
      b.chatMul = V.chatMul;
      if (b.visitChat(host)) return 'chat';
      b.chatMul = 1;
      return 'idle';
    }
    const st = b.mover.status;
    if (!b.stayUntil) {
      if (st === 'arrived' || Math.hypot(d.at.x - self.x, d.at.y - self.y) < 40) {
        b.mover.stop();
        b.stayUntil = now + V.wait;
        self.say(phrase(ctx.rng, self, DAY_PLAN.lines.knock, host).replace('{name}', host.name), now, 2.2);
      } else if (st === 'failed' || now > b.meetUntil) return 'idle';
      else if (st === 'idle') b.goToPoint(d.at);
      return;
    }
    if (now > b.stayUntil) {
      if (ctx.dayPlan) ctx.dayPlan.stats.stoodUp++;
      ctx.relations?.think(self, 'stoodUp');
      self.say(phrase(ctx.rng, self, DAY_PLAN.lines.stoodUp), now, 2.4);
      b.idleLeft = ctx.rng.range(1, 2);
      return 'idle';
    }
  },
  exit(b) {
    // Проверка документов по дороге — визит не отменён (decide вернёт в гости).
    const held = b.self.law.phase === 'ordered' || b.self.law.phase === 'checking';
    if (!held) b.slot = null;
    b.stayUntil = 0;
  },
};

/**
 * Митинг (systems/Protests): к своему месту в кругу у трибуны; на месте — лицом к центру, лозунги (заводила — свои
 * речи). Митинг кончился или его отпустили — дальше по делам.
 */
const PROTEST: State<CitizenBrain> = {
  name: 'protest',
  enter(b) {
    const { ctx, self } = b;
    b.errandRoute();
    b.stayUntil = 0;
    b.nextLine = ctx.law.now + ctx.rng.range(1, 4);
    const p = b.protest;
    const spot = p ? ctx.protests?.spotOf(p, self) : null;
    if (!p || !spot) {
      b.protest = null;
      b.idleLeft = 0.5;
      return;
    }
    if (ctx.rng.chance(0.3) && p.instigator !== self) self.say(phrase(ctx.rng, self, PROTESTS.lines.join), ctx.law.now, 2);
    b.goToPoint(spot);
  },
  update(b, dt) {
    const { ctx, self } = b;
    const now = ctx.law.now;
    const p = b.protest;
    const spot = p ? ctx.protests?.spotOf(p, self) : null;
    if (!p || p.phase === 'over' || !spot) {
      b.idleLeft = ctx.rng.range(0.5, 1.5);
      return 'idle';
    }
    const st = b.mover.status;
    if (Math.hypot(spot.x - self.x, spot.y - self.y) > 14) {
      if (st === 'failed') {
        ctx.protests?.leave(self, null);
        return 'idle';
      }
      if (st === 'idle' || st === 'arrived') b.goToPoint(spot);
      return;
    }
    b.mover.stop();
    faceTowards(self, p.x, p.y, dt);
    if (p.phase === 'rally' && now >= b.nextLine) {
      const C = PROTESTS.chant;
      b.nextLine = now + ctx.rng.range(C[0], C[1]);
      if (!(self.speech && self.speech.until > now)) self.say(phrase(ctx.rng, self, self === p.instigator ? PROTESTS.lines.lead : PROTESTS.lines.chant), now, 2.4);
    }
  },
  exit(b) {
    // Проверка документов по дороге или на месте — после неё вернётся, если митинг ещё идёт.
    const held = b.self.law.phase === 'ordered' || b.self.law.phase === 'checking';
    if (held) return;
    if (b.protest) b.ctx.protests?.leave(b.self, null);
    b.protest = null;
  },
};

const LISTEN: State<CitizenBrain> = {
  name: 'listen',
  enter(b) {
    const { ctx } = b;
    const p = ctx.street.stage;
    const S = STREET.broadcast.spread;
    ctx.street.listeners.add(b.self);
    b.leisureRoute();
    const a = p ? randomAnchorAround(p, ctx, S[0], S[1], b.leisureAvoid) : -1;
    if (a >= 0) {
      b.mover.speed = b.walkSpeed;
      b.mover.goTo(b.self, ctx, a);
      ctx.street.stats.listeners++;
    } else b.idleLeft = 0.5;
  },
  update(b, dt) {
    const { ctx, self } = b;
    const st = ctx.street;
    if (!st.broadcasting || b.mover.status === 'failed' || b.mover.goal < 0) {
      b.idleLeft = ctx.rng.range(1, 4);
      return 'idle';
    }
    if (b.mover.status === 'arrived' || self.moveSpeed < 4) {
      const p = st.plaza!;
      faceTowards(self, p.x, p.y, dt);
      if (ctx.rng.chance(dt * 0.015) && !(self.speech && self.speech.until > ctx.law.now)) self.say(ctx.talk.remark(self, 'listen'), ctx.law.now, 2);
    }
  },
  exit(b) {
    b.ctx.street.listeners.delete(b.self);
  },
};

/** Куда идти грузчику: за грузом (крыльцо, ячейка) или с грузом (ячейка, пункт КПП); к маяку. */
function haulTarget(b: CitizenBrain, job: Extract<Job, { kind: 'haul' }>): Vec2 | null {
  const A = b.ctx.arsenal;
  return job.carry ? A.dropTarget(job.task) : A.pickTarget(job.task);
}

/** Куда смотреть у места: на ячейку (стеллаж, стойку), на маяк или пункт КПП. */
function haulLook(t: HaulTask, carry: boolean): Vec2 {
  if (t.type === 'beacon') return { x: 0, y: 0 };
  if (t.type === 'store') return carry ? t.to : t.crate;
  return carry ? t.to : t.from;
}

/** Куда идти оружейнику: к ящику на ремонт, к верстаку, к стойке; к проверяемому ящику. */
function armoryTarget(b: CitizenBrain, job: Extract<Job, { kind: 'armory' }>): Vec2 | null {
  const A = b.ctx.arsenal;
  const t = job.task;
  if (t.type === 'check') return { x: t.slot.ax, y: t.slot.ay };
  if (job.stage === 'pick') return { x: t.from.ax, y: t.from.ay };
  if (job.stage === 'bench') return A.benchSpot;
  return { x: t.to.ax, y: t.to.ay };
}
