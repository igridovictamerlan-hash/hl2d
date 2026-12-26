import type { RoleSpec } from '../systems/Roster';
import type { Placed } from '../world/interior/seating';
import type { FactionId, DivisionId } from '../config/factions';
import type { ProfessionId } from '../config/professions';
import type { ItemId, WeaponId, GrenadeId, GearId, GearSlot } from '../config/items';
import type { ClothesLook } from '../config/clothes';
import type { KitLook } from '../config/uniforms';
import { ECONOMY } from '../config/economy';
import { Inventory } from './Inventory';
import { CHARACTER } from '../config/entities';
import type { Brain } from '../ai/Brain';
import type { Violation, WantedCharge } from '../config/law';
import type { CadetRecord } from '../config/academy';
import type { AccessSite } from '../config/access';
import { newMeleeState, type MeleeState } from './meleeState';
import { newTraining, type FightSkill } from './martial';
import type { Fall } from './fall';
import type { DashRun } from './dash';

/**
 * Этапы разбирательства с законом:
 * ordered — ВС приказал стоять; checking — идёт проверка документов; fleeing — убегает;
 * cuffed — в наручниках, идёт за конвоиром; entering — заводят в камеру; jailed — сидит;
 * releasing — выходит из Управы после отсидки.
 */
/** Вид реплики (облачко): вслух, в рацию, Надзор из рации. */
export type SpeechKind = 'say' | 'radio' | 'dispatch';

export type LawPhase = 'none' | 'ordered' | 'checking' | 'fleeing' | 'cuffed' | 'entering' | 'jailed' | 'releasing';

export interface LawState {
  /** Есть действующая CID-карта. */
  hasCid: boolean;
  /** В розыске. */
  wanted: boolean;
  /** Статья розыска (LawSystem.declare; нет — «неподчинение»). */
  wantedFor?: WantedCharge;
  /** Пришёл с повинной (срок × LAW.wanted.surrender.jailMul). */
  surrendered?: boolean;
  phase: LawPhase;
  /** Кто разбирается (сотрудник ВС или игрок-ВС). */
  handler: Character | null;
  /** Причина: что заметили. */
  reason: Violation | null;
  /** Где стоять по приказу (у игрока — где остановился за LAW.complyGrace) и когда приказали. */
  orderX: number;
  orderY: number;
  orderAt: number;
  /** Время приказа / последней проверки (игровое время). */
  since: number;
  lastCheck: number;
  /** Индекс камеры и время выхода. */
  cell: number;
  jailUntil: number;
  /** Мозг, который был до ареста (у игрока — null). */
  savedBrain: Brain | null;
  /** До этого времени — «только что украл»: увидевший ВС задерживает за кражу. */
  crimeUntil?: number;
  /** До этого времени — участник бунта: увидевший ВС задерживает (нарушение 'riot'). */
  riotUntil?: number;
  /** До этого времени — на виду с похищенным: увидевший ВС задерживает (нарушение 'kidnap', systems/Cuffs). */
  kidnapUntil?: number;
  /** В наручниках (cuffed) и оставлен на месте: стоит на коленях, ждёт. */
  parked?: boolean;
  /** Заковал не закон (бандит, повстанец): пленник — не в камеру, стража его освободит. */
  captive?: boolean;
}

/**
 * Паспорт (systems/Passports.ts): номер, имя, место работы и кому выдан. Предъявляют на проверке документов; чужой
 * (owner ≠ pid предъявившего) могут опознать по фото. У подпольщиков своего нет — только снятый с жертвы или с тела.
 */
export interface Passport {
  no: string;
  name: string;
  /** Отметка о работе: «Трудовой союз · Повар ТС», «без постоянной работы»… */
  job: string;
  /** Под кого сойдёт предъявивший (личина по паспорту): горожанин или рабочий ТС и его профессия. */
  faction: 'citizen' | 'cwu';
  profession: ProfessionId | null;
  /** pid владельца (-1 — пропавший без вести, паспорт подполья). */
  owner: number;
  /** Поддельный (с чёрного рынка): на имя предъявившего. */
  forged?: boolean;
}

/**
 * Личина в маскировке (Character.cover): под кого одет — фракция, ранг, профессия, имя на подписи.
 * Партизан — гражданин или рабочий ТС; спецагент — убитый (с его тела) или OTA (шкаф казармы).
 */
export interface Cover {
  faction: FactionId;
  rank: number;
  profession: ProfessionId | null;
  name: string | null;
  /** Маскировка из настоящих вещей (форма ВС надета по частям): снял нужные части — маскировка спала. */
  worn?: boolean;
}

export interface CharacterInit {
  id: number;
  faction: FactionId;
  name: string;
  cid: string;
  x: number;
  y: number;
  isPlayer?: boolean;
}

/**
 * Действие рук на месте преступления (systems/SceneWork.ts, рисует entities/poses.ts): оглядывает, водит руками над землёй,
 * ставит табличку, снимает, пакует улику, пишет, говорит по рации, останавливает ладонью, думает, обводит мелом, щупает
 * пульс, застёгивает мешок, светит фонариком; calm — руки свободны, ствол убран.
 */
export type SceneAct = '' | 'look' | 'inspect' | 'mark' | 'photo' | 'bag' | 'note' | 'radio' | 'halt' | 'think' | 'chalk' | 'pulse' | 'zip' | 'torch' | 'calm'
  // Оцепление (systems/CordonCrew.ts): ставит, убирает, берёт с тележки, вяжет и тянет ленту, несёт козлы, толкает тележку; пригнулся под лентой.
  | 'place' | 'take' | 'lift' | 'tie' | 'unroll' | 'carry' | 'push' | 'duck'
  // Следствие: порошок и кисть, гипс на след, рулетка, план места; показывает, куда обходить.
  | 'dust' | 'cast' | 'measure' | 'sketch' | 'point';

/**
 * Персонаж — цветной кружок. Одинаков для игрока и NPC: игроком управляет ввод,
 * NPC — мозг (brain). Оба лишь выставляют желаемую скорость wantX/wantY, двигает физика.
 */
export class Character {
  readonly id: number;
  /**
   * Номер человека (systems/Relations.ts): устойчивый — возрождённый житель получает прежний (RoleSpec.pid),
   * по нему помнят знакомства, мнение и характер. У нового персонажа — его id.
   */
  pid: number;
  faction: FactionId;
  /** Ранг во фракции (у ВС и повстанцев от него зависит цвет). */
  rank = 0;
  /** Отряд ВС (MPF, GRID, MEDIC, OBS, TECH). */
  division: DivisionId | null = null;
  /** Профессия (config/professions.ts): повар, курьер, вор, медик сопротивления… */
  profession: ProfessionId | null = null;
  /** Партизан в маскировке: выглядит и считается гражданином, пока не убьёт кого-то (или не раскроют проверкой, арестом, допросом). */
  disguised = false;
  /** Под кого одет в маскировке (null — просто гражданин). */
  cover: Cover | null = null;
  /** Паспорт в кармане (null — нет: подпольщик, власти, отобрали). */
  passport: Passport | null = null;
  /** Горит (пиротехник): до этого времени, урон в секунду и кто поджёг. */
  burnUntil = 0;
  burnBy: Character | null = null;
  /** Несёт коробку рационов (курьер) или ящик склада (грузчик). */
  carrying = false;
  /** Чемодан в руке: 0 — нет, иначе какой (цвет); приезжие въездного КПП. */
  luggage = 0;
  /** Миска супа из общей столовой (съест за столом). */
  soupBowl = false;
  /**
   * Груз в руках (коробка курьера) или на тележке докера: товар и количество. Пусто — ничего. cart — везёт
   * тележку (докер порта): рисуется тележка с ящиками, а не коробка в руках.
   */
  load: { item: ItemId; qty: number }[] = [];
  cart = false;
  /** Свой дом (Housing.dwellings), -1 — нет. */
  home = -1;
  /** Патроны из порченого ящика склада (диверсия партизан): осечки до чистого пополнения. */
  badAmmo = false;
  name: string;
  /** Номер CID-карты. */
  cid: string;
  readonly isPlayer: boolean;

  x: number;
  y: number;
  /** Позиция на прошлом тике — для интерполяции при отрисовке. */
  prevX: number;
  prevY: number;
  vx = 0;
  vy = 0;
  /** Желаемая скорость, px/с. */
  wantX = 0;
  wantY = 0;
  /** Фактическая скорость за последний тик (после столкновений), px/с. */
  moveSpeed = 0;
  accel: number;
  /** Размер фигуры: обзор (виден ли из-за угла), ближний бой, откуда вылетает пуля, прицел ИИ. */
  readonly radius = CHARACTER.radius;
  /**
   * Круг тела на ходу: толкотня, стены, обход и разбор затора (Mover, Dodge). Без тела по рисунку — radius; с ним —
   * CHARACTER.footprint (уже — как нарисована пешка).
   */
  bodyRadius: number = CHARACTER.radius;
  /** Круг тела для стен ниже центра на столько px (тело по рисунку: подошвы — на +14). */
  wallDy = 0;
  mass: number;
  /** Направление взгляда, радианы. */
  facing = 0;
  /**
   * Походка — только для отрисовки (entities/gait.ts): пройденный путь (фаза шага), сглаженная
   * скорость и сторона пешки (идёт — по ходу, боком — профилем; целится или стоит — куда смотрит).
   */
  stride = 0;
  gaitVx = 0;
  gaitVy = 0;
  bodyDir: 'S' | 'N' | 'E' | 'W' = 'S';
  /**
   * Пиксельная пешка — в восемь сторон (entities/gait.ts): номер стороны корпуса и ног (0 — восток, дальше по часовой:
   * 2 — юг, 4 — запад, 6 — север); пятится ли (ноги шагают назад). Ствол поднят 0..1 и сколько секунд ещё держит его
   * поднятым после выстрела или прицела (entities/pixel/gunStance.ts).
   */
  view = 2;
  legView = 2;
  backstep = false;
  gunUp = 0;
  gunHot = 0;
  /**
   * Визуал веса (config/heft.ts) — тоже только отрисовка: сглаженное ускорение походки, px/с² (ствол отстаёт при
   * разгоне), наклон корпуса в разгон и торможение, рад, и скорость его пружины.
   */
  gaitAx = 0;
  gaitAy = 0;
  heftLean = 0;
  heftLeanV = 0;

  health: number = CHARACTER.maxHealth;
  maxHealth: number = CHARACTER.maxHealth;
  /** Токены. */
  money: number = CHARACTER.startMoney;
  /** Лояльность к Протекторату (очки; уровни — config/loyalty.ts). */
  loyalty = 0;
  /** Семья (номер в FamilySystem) или -1. */
  family = -1;
  /** Банда (Gangs) или -1. */
  gang = -1;
  /** Ранг в банде (config/gangWar GANG_RANKS): 0 — шестёрка … 3 — авторитет; −1 — ранга нет. */
  gangRank = -1;
  /** Кого охраняет (охрана и подопечный друг друга не толкают — physics). */
  guarding: Character | null = null;
  /** Ведомый патрульной группы ВС — его ведущий (друг другу не помеха). */
  squadLead: Character | null = null;
  /** Курит (уличная жизнь) — огонёк и дымок у пешки. */
  smoking = false;
  /** Сидит на месте (только отрисовка, entities/poses.ts): скамейка, стол с картами, столовая — и что делает. */
  seated: '' | 'sit' | 'cards' | 'eat' = '';
  /**
   * Бар «Перекат» (systems/Tavern, только отрисовка и походка): насколько пьян 0..1, что в руке, когда последний раз
   * глотнул, поза (пляшет, играет, борется на руках, протирает стойку), спит за столом.
   */
  drunk = 0;
  mug: '' | 'beer' | 'shot' | 'glass' | 'bottle' = '';
  sipAt = -1e9;
  barPose: '' | 'sit' | 'cards' | 'dance' | 'play' | 'arm' | 'wipe' | 'pool' | 'guitar' = '';
  nap = false;
  /** Пишет в блокноте (медик на месте преступления) до этого времени закона — сидит, блокнот в руках. */
  notepadUntil = 0;
  /**
   * Чем занят на месте преступления и при осмотре улиц (systems/SceneWork.ts): с какого времени и до какого, присев ли.
   * Только отрисовка (entities/poses.ts) и рост (присел — NpcController); руки заняты — ствол убран.
   */
  act: SceneAct = '';
  actAt = -1e9;
  actUntil = -1e9;
  actLow = false;

  brain: Brain | null = null;
  alive = true;

  readonly inventory = new Inventory(ECONOMY.inventorySlots);
  /** Сытость 0..100. */
  hunger: number = ECONOMY.hunger.max;
  /** Спит (в кровати): сытость тает медленнее (ECONOMY.hunger.sleepMul). */
  asleep = false;
  /** Кровать, на которой спит (центр и размер, px): пешка рисуется лёжа на ней (только отрисовка); null — у койки без кровати. */
  sleepAt: { x: number; y: number; w: number; h: number; head?: 'N' | 'S' | 'E' | 'W' } | null = null;
  /** За казённой мебелью (world/interior/seating.ts): поза и сдвиг к стулу или койке — только отрисовка. */
  placed: Placed | null = null;
  /**
   * Сидит или лежит на мебели (systems/Furnishings.ts): прижат к месту (x, y), смотрит в angle; пошёл, ранен, увели — out:
   * отходит на клетку рядом (sx, sy) и снова ходит как обычно (entities/physics.ts).
   */
  perch: { x: number; y: number; sx: number; sy: number; angle: number; out: boolean } | null = null;
  /** Оружие в руках (предмет из инвентаря) или null. */
  weapon: WeaponId | null = null;
  /** Надетое снаряжение (шлем, бронежилет, рюкзак) и одежда — не в ячейках инвентаря (systems/Gear). */
  gear: Partial<Record<GearSlot, GearId>> = {};
  /** Комплект гражданской одежды из надетого (Gear.refreshClothes) или null — одежда фракции; ключ — для кэша спрайтов. */
  clothes: ClothesLook | null = null;
  clothesKey = '';
  /** Надеты только мелочи — убор, шея, обувь — без своего низа и верха: комплект `bare` поверх одежды роли; иначе null. */
  trinkets: ClothesLook | null = null;
  /** Комплект без своего низа (исподнее и что поверх) — для того, кому форма выдана вещами и рубаха снята; иначе null. */
  undress: ClothesLook | null = null;
  /** Форма из надетых частей (Gear.kitOf; config/uniforms.ts) или null. NPC ВС носят форму юнита без предметов. */
  kit: KitLook | null = null;
  /**
   * Чья форма выдана игроку по частям (Gear.issueKit): юнит ВС или `r:<профессия>` у армии сопротивления; сменился —
   * выдаётся новая. Пока выдана — броня только надетого.
   */
  kitUnit: string | null = null;
  /** Патронов в магазине оружия в руках. */
  mag = 0;
  /** Патроны, оставшиеся в магазинах убранных стволов. */
  mags: Partial<Record<WeaponId, number>> = {};
  /** Время, когда закончится перезарядка / можно стрелять снова (игровое время). */
  reloadUntil = 0;
  nextShot = 0;
  /** Не раньше этого времени — следующий бросок гранаты. */
  nextGrenade = 0;
  /** Целится (игрок — зажата ПКМ; NPC — ведёт цель). */
  aiming = false;
  /** Насколько прицелился: 0 — от бедра, 1 — полностью (конус сужен до spreadAim). */
  aim = 0;
  /**
   * Вес тела и оружия (entities/body.ts, config/body.ts; часть мира weight): нагрузка — доля BODY.fullLoad (броня,
   * стволы, ноша; пересчитывает CombatSystem), скорость поворота ствола сейчас, рад/с (конус шире; пишут игрок и
   * Gunner, спадает в CombatSystem.update), насколько опущен ствол после бега 0..1 (не стреляет, конус шире).
   */
  burden = 0;
  swing = 0;
  lowered = 0;
  /**
   * Темп перестрелки (config/tempo.ts; часть мира tempo): качание ствола — смещение сейчас (рад; пуля, конус и модель
   * оружия — по нему) и размах (градусы, плавно догоняет); запыхался после бега 0..1; вздрагивание от попадания 0..1.
   */
  sway = 0;
  swayAmp = 0;
  winded = 0;
  flinch = 0;
  /**
   * Выносливость и рывки (systems/Dash.ts, config/dash.ts; часть мира dash): силы 0..1 (тратят бег, рывок, подкат, нырок);
   * выдохся — до DASH.stamina.back только трусцой; когда тратил последний раз; сколько с силы ещё считает погоня (Pursuit);
   * приём сейчас и раньше какого времени нового не будет.
   */
  stamina = 1;
  spent = false;
  exertAt = -1e9;
  paced = 0;
  dash: DashRun | null = null;
  dashNext = -1e9;
  /**
   * Попадания телом (config/impact.ts; часть мира impact): пошатнулся 0..1 (шаг и прицел хуже), оглушён 0..1 (ствол
   * качается и поворачивается хуже; игроку — глухой звук, писк, тёмные края), на колене до этого времени (пуля в ногу).
   */
  stagger = 0;
  daze = 0;
  kneelUntil = 0;
  /** Шок от попадания 0..1 и когда ранили (IMPACT.shock): целиться трудно, NPC стреляет реже и короче, у игрока — экран. */
  shock = 0;
  shockAt = -1e9;
  /** NPC: когда в последний раз от раны на миг бросил стрелять. */
  stunnedAt = -1e9;
  /**
   * Мораль (config/teamwork.ts; часть мира teamwork; systems/Morale.ts): 0..1, раны, гибель своих, плотный огонь и
   * перевес врага её съедают, тишина и свои рядом возвращают. moraleState — 0 в строю, 1 надломлен (отходит в укрытие
   * подальше), 2 сломлен (бежит, может сдаться); пороги с запасом.
   */
  morale = 1;
  moraleState: 0 | 1 | 2 = 0;
  /** Накопленная отдача, градусы разброса. */
  recoil = 0;
  /** Увод ствола отдачей, радианы (со знаком: куда уводит), и сторона увода (±1). */
  kick = 0;
  kickDir = 1;
  /** Какую гранату бросает (T; Y — сменить). */
  grenadeKind: GrenadeId = 'grenade';
  /** Кровотечение, HP/с: не проходит само — перевязка (бинт, аптечка, медик). */
  bleed = 0;
  /** Ранен в ногу (хромает) / в руку (конус шире) — до этого времени. */
  limpUntil = 0;
  armUntil = 0;
  /** Перевязывается до этого времени (0 — нет): стоит, не стреляет. */
  bandageUntil = 0;
  /** Ставит растяжку до этого времени (0 — нет) и из какой гранаты. */
  plantUntil = 0;
  plantKind: GrenadeId = 'grenade';
  /** Подавление огнём 0..1 (config/tactics SUPPRESS) и когда последний раз прибавилось. */
  suppress = 0;
  suppressAt = -1e9;
  /** Чьи пули прижимали последними (ИИ в бою: повернуться к стрелку). */
  suppressBy: Character | null = null;
  /** Присел (C у игрока; NPC — сам, когда в бою стоит на месте). */
  crouch = false;
  /** Живой бой (NPC): до этого времени не садится (распик, стрейф); до этого — идёт пригнувшись (вдоль блока). */
  standUntil = -1e9;
  lowUntil = -1e9;
  /** Посторонний на линии огня пригнулся до этого времени: пули, пущенные не в него, идут поверх (config/crossfire.ts). */
  duckUntil = -1e9;
  /** С какого времени стоит на месте и не велено стоять в рост (живой бой: садится не сразу, PLAYERLIKE.pose). */
  stillFrom = -1e9;
  /** Стоит в траншее (тайл под центром — T.TRENCH): ставит CombatSystem.update раз в тик, рисует EntityRenderer. */
  trench = false;
  /** Когда последний раз стрелял (присевшего за блоком снова видно). */
  lastFired = -1e9;
  /** NPC ведёт бой до этого времени (Gunner): стоит — садится. */
  engagedUntil = -1e9;
  /** Тяжело ранен: лежит до этого времени (0 — нет), потом смерть (config/tactics DOWNED). */
  downedUntil = 0;
  /** Когда упал (пули, выпущенные раньше, уходят поверх падающего). */
  downedAt = -1e9;
  /** Сколько всего ему лежать (с; кольцо таймера над ним): DOWNED.time, в городе — дольше (Hospital). */
  downedSpan = 0;
  /** Когда его в последний раз подняли после тяжёлого ранения (осторожный бой: снова упал вскоре — смерть, CAREFUL.again). */
  raisedAt = -1e9;
  /** Медик стабилизировал (Hospital, EvacBrain): кровь не идёт, несут в больницу — над ним крест вместо «!». */
  evacStable = false;
  /** Лежит на койке в больнице (PatientBrain): не угроза и не проверяется, задержанного охраняет конвоир. */
  inBed = false;
  /** Сдаётся (HoldoutBrain, SurrenderBrain): ствол бросил, руки вверх — не цель (Gunner снимает его с прицела), ждёт задержания. */
  surrendering = false;
  /** Поднимает (или стабилизирует для ареста — reviveArrest) лежащего до этого времени (0 — нет). */
  reviveUntil = 0;
  reviving: Character | null = null;
  reviveArrest = false;
  /** Конвоир держит за руку этого задержанного (ставит PrisonerBrain, только отрисовка). */
  leading: Character | null = null;
  /** Застёгивает или снимает (cuffOff) наручники на этом человеке: с cuffFrom до cuffUntil (время закона). */
  cuffing: Character | null = null;
  cuffOff = false;
  cuffFrom = 0;
  cuffUntil = 0;
  /** Руки за спиной в наручниках: 0 — свободны, 1 — застёгнуты (между — заводят; только отрисовка). */
  bound = 0;
  /** Стоит на коленях (оставлен в наручниках; только отрисовка). */
  kneeling = false;
  /** Тащит лежащего / кто тащит его. */
  dragging: Character | null = null;
  draggedBy: Character | null = null;
  /** Последнее ранение: зона и время (для HUD игрока). */
  lastZone: 'head' | 'torso' | 'arm' | 'leg' | 'blast' | null = null;
  /** Оглушён (дубинкой) до этого времени. */
  stunUntil = 0;
  /** Ослеплён светошумовой до этого времени: не видит целей и не стреляет (Gunner), игроку — белый экран. */
  flashUntil = 0;
  /** Ближний бой: удар и серия, блок, сбит, нокаут (systems/Melee.ts). */
  readonly melee: MeleeState = newMeleeState();
  /** Школа боя и уровень (entities/martial.ts fightSkill — читать через неё); null — ещё не считали. */
  fight: FightSkill | null = null;
  /** Опыт драк (entities/martial.ts learn): переживает смену службы; у игрока — в сохранении. */
  training = newTraining();
  /** Болеет за дерущихся: руки вверх — до этого времени боя (только картинка). */
  cheerUntil = 0;
  /** Только для отрисовки (entities/poses.ts): когда и куда бил (кулак, дубинка, нож), когда бросал гранату, откуда пришёл удар. */
  strikeAt = -1e9;
  strikeAng = 0;
  strikeKind: '' | 'fist' | 'club' | 'blade' = '';
  throwAt = -1e9;
  throwAng = 0;
  hurtAng = 0;
  /** Сила последнего урона (дёрг — по ней) и куда упал тяжелораненый, рад. */
  hurtPower = 0;
  fallAng = 0;
  /** Как упал и лежит (тяжёлое ранение, нокаут) — для регдолла (entities/dolls.ts). */
  fall: Fall | null = null;
  /** Чем занят руками на работе (только отрисовка): инструмент, письмо, нагнулся над чем-то. */
  task: '' | 'tool' | 'write' | 'crouch' | 'panic' | 'hands' = '';
  /** Кивает собеседнику с этого времени; отдаёт честь офицеру до этого времени (только отрисовка). */
  nodAt = -1e9;
  saluteUntil = 0;
  /** Строевой шаг (курсанты на плацу) — только отрисовка. */
  marching = false;
  /** Множитель желаемой скорости (оглушение). Ставит CombatSystem, применяет физика. */
  speedMul = 1;
  /** Сколько секунд ещё проходит сквозь других NPC (разбор затора, Mover); игрока не проходит. */
  ghost = 0;
  /** Вдали от игрока и не занят — упрощённая симуляция (LOD: мозг реже, физика проще). Ставит updateNpcs. */
  lodFar = false;
  /** Когда последний раз ранили и кто. */
  lastHurt = -1e9;
  lastAttacker: Character | null = null;
  /** Напал на Протекторат (стрелял по ВС/OTA) — ВС стреляет без предупреждения. */
  hostile = false;
  /** Для игрока: когда возродится (после гибели). */
  respawnAt = 0;
  /** Роль в постоянном составе (NPC): по ней появляется снова после гибели (systems/Roster.ts). */
  role: RoleSpec | null = null;
  /** До какого времени в панике (бег от стрельбы — не нарушение). */
  panicUntil = 0;
  /**
   * Страх (systems/Senses.ts): сколько было на момент fearAt (время закона), спадает сам; откуда угроза (fearX/Y),
   * кто напугал и через сколько пересказов дошло (fearHop: 0 — видел сам, 1 — услышал крик…).
   */
  fear = 0;
  fearAt = -1e9;
  fearX = 0;
  fearY = 0;
  fearHop = 0;
  fearBy: Character | null = null;
  /** Одежда в крови (ударил ножом вплотную) — до этого времени (время закона); заметно свидетелям и ВС. */
  bloodyUntil = 0;
  /** Когда последний раз ранил или убил человека оружием (время боя): «только что был с ножом». */
  lastViolent = -1e9;
  /**
   * Служба ВС (systems/Staffing.ts): заслуги (баллы за задержания, штрафы, бой…) и с какого времени
   * служит (с игры) — по ним повышают на свободную должность.
   */
  merit = 0;
  serviceSince = 0;
  /** Курсант академии: баллы по предметам и точность в тире (systems/Academy.ts). */
  cadet: CadetRecord | null = null;
  /**
   * Временный боец (десант красного кода, systems/Airlift.ts): не в штате, без роли (не возрождается), без жалованья и
   * довольствия, на рукаве — повязка; отбой красного — улетает.
   */
  temp = false;
  /** Временный патрульный резерва (systems/Headquarters): поднят из казармы на посты района, отстоял — сдал смену. Тоже temp. */
  reserve = false;
  /** Пропуска на режимные объекты (systems/Access.ts); forged — поддельные. */
  passes: AccessSite[] = [];
  /** Ключи сверх своего дома (systems/Locks.ts): номера замков — подобранные, отданные, украденные. */
  keys: number[] = [];
  forged: AccessSite[] = [];
  /** Где был в прошлый тик (режимный объект или null) — Access пропускает внутрь только по пропуску. */
  accessAt: AccessSite | null | undefined = undefined;

  /** Лежит тяжело раненый (жив, но не боец). */
  get downed(): boolean {
    return this.downedUntil > 0;
  }

  /** Боеспособен: жив и на ногах. */
  get fit(): boolean {
    return this.alive && this.downedUntil === 0;
  }

  /** Экипировать оружие, если оно есть в инвентаре; null — убрать. */
  equip(id: WeaponId | null): boolean {
    if (id && !this.inventory.has(id as ItemId)) return false;
    this.weapon = id;
    return true;
  }
  /** Стреляет в тире на занятии: такие выстрелы никого не пугают (Senses, Sectors, CombatSystem.heardShot). */
  atRange = false;
  /** Виден ли игроку в этот тик (туман войны). */
  visible = true;

  law: LawState = {
    hasCid: true, wanted: false, phase: 'none', handler: null, reason: null,
    orderX: 0, orderY: 0, orderAt: 0, since: 0, lastCheck: -1e9, cell: -1, jailUntil: 0, savedBrain: null,
  };

  /** Реплика над головой: say — вслух, radio — в рацию, dispatch — голос Надзора из рации. */
  speech: { text: string; until: number; kind: SpeechKind } | null = null;

  say(text: string, now: number, duration = 3, kind: SpeechKind = 'say'): void {
    this.speech = { text, until: now + duration, kind };
  }

  constructor(init: CharacterInit) {
    this.id = init.id;
    this.pid = init.id;
    this.faction = init.faction;
    this.name = init.name;
    this.cid = init.cid;
    this.isPlayer = init.isPlayer ?? false;
    this.x = this.prevX = init.x;
    this.y = this.prevY = init.y;
    this.accel = this.isPlayer ? CHARACTER.accel : CHARACTER.npcAccel;
    this.mass = this.isPlayer ? CHARACTER.mass.player : CHARACTER.mass.npc;
  }
}

/** Кровать, на которой человек сейчас лежит (центр и размер, px); null — не лежит. */
export const bedOf = (c: Character): Character['sleepAt'] => c.placed?.bed ?? (c.asleep ? c.sleepAt : null);
