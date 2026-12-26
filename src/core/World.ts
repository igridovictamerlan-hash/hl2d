/** Описание — docs/architecture.md («Сборка мира и тик логики»). */
import { SENSES } from '../config/senses';
import { RearLine } from '../systems/RearLine';
import type { GameMap } from '../world/GameMap';
import { NavGrid } from '../world/NavGrid';
import { EntityManager } from '../entities/EntityManager';
import type { Character } from '../entities/Character';
import { resetCids } from '../entities/factory';
import { stepPhysics } from '../entities/physics';
import { EventBus } from './EventBus';
import { Rng } from './rng';
import type { AiContext } from '../ai/AiContext';
import { PathService } from '../ai/PathService';
import { AnchorBfs } from '../ai/yieldSearch';
import { NpcRound } from '../ai/NpcController';
import { BLINDFIRE } from '../config/blindfire';
import { REAR } from '../config/uprising';
import { Scavenge } from '../systems/Scavenge';
import { Prowls } from '../systems/Prowls';
import { RearWar } from '../systems/RearWar';
import { rescuerFell, resetTactics } from '../ai/Tactics';
import { FACTIONS } from '../config/factions';
import { CpBrain, escorting, adoptPrisoner } from '../ai/brains/CpBrain';
import { ROUTINE } from '../config/routine';
import { CHARACTER } from '../config/entities';
import { ShapeWarmer } from './shapes';
import { resetPhrases } from '../systems/phrases';
import { DoorSystem } from '../systems/DoorSystem';
import { Locks } from '../systems/Locks';
import { LawSystem } from '../systems/LawSystem';
import { EconomySystem } from '../systems/EconomySystem';
import { Ledger } from '../systems/Ledger';
import { Needs } from '../systems/Needs';
import { Commerce } from '../systems/Commerce';
import { Rations } from '../systems/Rations';
import { Barracks } from '../systems/Barracks';
import { Workshop } from '../systems/Workshop';
import { Households } from '../systems/Households';
import { Earnings } from '../systems/Earnings';
import { CombatSystem } from '../systems/CombatSystem';
import { WarSystem } from '../systems/WarSystem';
import { UndergroundSystem } from '../systems/UndergroundSystem';
import { InsurgencySystem } from '../systems/InsurgencySystem';
import { LaborSystem } from '../systems/LaborSystem';
import { CrimeSystem } from '../systems/CrimeSystem';
import { ScannerSystem } from '../systems/ScannerSystem';
import { RosterSystem } from '../systems/Roster';
import { ElectionSystem } from '../systems/ElectionSystem';
import { StreetLifeSystem } from '../systems/StreetLife';
import { FamilySystem } from '../systems/Families';
import { SecuritySystem } from '../systems/Security';
import { CwuHqSystem } from '../systems/CwuHq';
import { ArsenalSystem } from '../systems/Arsenal';
import { PrisonSystem } from '../systems/Prison';
import { StreetShops } from '../systems/StreetShops';
import { PortSystem } from '../systems/Port';
import { SupplySystem } from '../systems/Supply';
import { Housing } from '../systems/Housing';
import { Wardrobe } from '../systems/Wardrobe';
import { GroundItems } from '../systems/GroundItems';
import { Fence } from '../systems/Fence';
import { GangSystem } from '../systems/Gangs';
import { Brawls } from '../systems/Brawls';
import { Cuffs } from '../systems/Cuffs';
import { Routine } from '../systems/Routine';
import { Errands } from '../systems/Errands';
import { Staffing } from '../systems/Staffing';
import { AcademySystem } from '../systems/Academy';
import { Precinct } from '../systems/Precinct';
import { EntryPost } from '../systems/EntryPost';
import { HospitalSystem } from '../systems/Hospital';
import { AirliftSystem } from '../systems/Airlift';
import { Response } from '../systems/Response';
import { Memory } from '../systems/Memory';
import { Pursuit } from '../systems/Pursuit';
import { Search } from '../systems/Search';
import { CodeSeven } from '../systems/CodeSeven';
import { GangAid } from '../systems/GangAid';
import { Beats } from '../systems/Beats';
import { Casework } from '../systems/Casework';
import { Suspicion } from '../systems/Suspicion';
import { Informants } from '../systems/Informants';
import { Underworld } from '../systems/Underworld';
import { Surveillance } from '../systems/Surveillance';
import { Command } from '../systems/Command';
import { DayPlan } from '../systems/DayPlan';
import { Protests } from '../systems/Protests';
import { Access } from '../systems/Access';
import { Talk } from '../systems/Talk';
import { Tavern } from '../systems/Tavern';
import { StreetScenes } from '../systems/StreetScenes';
import { HiredHands } from '../systems/HiredHands';
import { TavernJobs } from '../systems/TavernJobs';
import { Relations } from '../systems/Relations';
import { Radio } from '../systems/Radio';
import { Suspects } from '../systems/Suspects';
import { Escalation } from '../systems/Escalation';
import { Sectors } from '../systems/Sectors';
import { Headquarters } from '../systems/Headquarters';
import { SceneWork } from '../systems/SceneWork';
import { CordonCrew } from '../systems/CordonCrew';
import { Deployment } from '../systems/Deployment';
import { Memorials } from '../systems/Memorials';
import { Senses } from '../systems/Senses';
import { Morale } from '../systems/Morale';
import { Odds } from '../systems/Odds';
import { Fireteams } from '../systems/Fireteams';
import { Vanguard } from '../systems/Vanguard';
import { Neighborhoods } from '../systems/Neighborhoods';
import { CrowdMap } from '../systems/Crowd';
import { Furnishings } from '../systems/Furnishings';
import { HomeMarket } from '../systems/HomeMarket';
import { HomeCare } from '../systems/HomeCare';
import { HotGoods } from '../systems/HotGoods';

/**
 * Части мира, которые можно выключить. По умолчанию всё включено — как в игре. Безголовые тесты прежнего поведения
 * выключают своё (tests/simHarness.ts), замеры — по переменным окружения (worldstats).
 */
export interface WorldFeatures {
  /** Счета с дном у казны и фонда ТС, дотации, инкассация, оплата привоза (выкл. — учёт без дна, docs/ledger.md). */
  ledger: boolean;
  /** Нужды и бюджет жителей (docs/needs.md). */
  needs: boolean;
  /** Торговля: частные лавки, опт, цены по спросу (docs/commerce.md). */
  commerce: boolean;
  /** Паёк по карточке и живая очередь (docs/rations.md). */
  rations: boolean;
  /** Казарма: довольствие, вычет из жалованья, увольнительные (docs/barracks.md). */
  barracks: boolean;
  /** Заработок и цены: подёнщина, паёк по трудовой, прейскурант (docs/earnings.md). */
  earnings: boolean;
  /** Цех штаба ТС: смены горожан и рабочих, план дня, госзаказ, наряды игроку (docs/workshop.md). */
  workshop: boolean;
  /** Домохозяйства: дома семьям, койки одиночкам, бездомные, добро в шкафах, кражи (docs/households.md; только просторный город). */
  households: boolean;
  /** Жильё и мебель за деньги (docs/households.md; только вместе с households). */
  homeMarket: boolean;
  /** Уборка, стирка, ремонт и уют дома (docs/households.md; только вместе с households). */
  homeCare: boolean;
  /** Розыск краденого из квартир (docs/households.md; только вместе с households). */
  hotGoods: boolean;
  /** Распорядок дня: сон, смены, раздача только днём (по умолчанию — ROUTINE.enabled). */
  routine: boolean;
  /** Случайные уличные драки (удары и «братва» работают и без них). */
  brawls: boolean;
  /** Бар «Перекат»: гости, движуха, мордобой (docs/tavern.md; на карте без бара и так молчит). */
  tavern: boolean;
  /**
   * Живые улицы (docs/street-scenes.md): компании, толпа у бара и прохожие вокруг игрока; к окну раздачи и на обращение Коменданта
   * идут понемногу, а не толпой. Выкл. — улицы как раньше: кто что решил сам.
   */
  streetScenes: boolean;
  /** Набор лоялистов в академию ВС. */
  recruiting: boolean;
  /** Переброска рекрутов из Центра на вакансии ВС. */
  reinforce: boolean;
  /** Живые люди: характер, настроение, знакомства. */
  relations: boolean;
  /** Замки дверей домов, комнат и лавок. */
  locks: boolean;
  /** Районная жизнь и карта толпы. */
  hoods: boolean;
  /** Медслужба и больница. */
  hospital: boolean;
  /** Операции ВС против вооружённых. */
  response: boolean;
  /** Конвой «за локоть» (выкл. — задержанный идёт следом). */
  escortHold: boolean;
  /** Линия фронта армии сопротивления. */
  line: boolean;
  /** Глубокая симуляция (docs/pursuit.md … docs/dayplan.md). */
  pursuit: boolean;
  search: boolean;
  codeSeven: boolean;
  gangAid: boolean;
  beats: boolean;
  casework: boolean;
  suspicion: boolean;
  informants: boolean;
  underworld: boolean;
  surveillance: boolean;
  command: boolean;
  dayPlan: boolean;
  protests: boolean;
  /**
   * Поиск пути по частям: не больше AI.pathNodesPerTick узлов A* за тик на все поиски, длинный — на нескольких тиках
   * (docs/ai.md). Выкл. — каждый поиск целиком в свой тик, как раньше (мир тот же бит в бит).
   */
  pathBudget: boolean;
  /**
   * Вес тела и оружия (docs/combat.md, config/body.ts): инерция движения по нагрузке, ствол поворачивается и
   * поднимается после бега не мгновенно. Выкл. — прежний разгон и мгновенный взгляд за целью.
   */
  weight: boolean;
  /**
   * Темп перестрелки (docs/combat.md, config/tempo.ts): ствол качается, раненый вздрагивает, ИИ стреляет выдержаннее,
   * пуля слабее. Выкл. — ствол неподвижен, как раньше.
   */
  tempo: boolean;
  /**
   * Попадания телом (docs/combat.md «Попадания», config/impact.ts): пуля толкает, в ногу — пошатнулся и может упасть
   * на колено, в руку — ствол выбило из хвата, шлем выдержал или взрыв рядом — оглушён. Выкл. — как раньше.
   */
  impact: boolean;
  /**
   * ИИ отряда (docs/combat.md «ИИ отряда», config/teamwork.ts): мораль (надломлен — отходит, сломлен — бежит или
   * сдаётся), обход засевшего врага с фланга под прикрытием, реплики-команды. Выкл. — каждый воюет сам по себе до конца.
   */
  teamwork: boolean;
  /**
   * ИИ в бою (docs/combat.md «ИИ в бою», config/aicombat.ts): укрытие от всех врагов на виду, под огнём — ближнее и
   * перебежка под прикрытием, пули свистят — к стрелку, «Контакт!» — свои смотрят туда, огонь по своим с запасом на
   * разброс. Выкл. — укрытие от одной цели, перебежки как придётся.
   */
  aiCombat: boolean;
  /**
   * Живой бой (docs/combat.md «Живой бой», config/playerlike.ts): бойцы играют как живые игроки — распики из-за угла,
   * стрейф, смена места, свой стиль и выучка. Выкл. — сидит за углом, выходит на точку и стоит, без укрытия — столбом.
   */
  playerlike: boolean;
  /**
   * Рывки и выносливость (docs/combat.md, config/dash.ts): у всех силы — их тратят бег, рывок, подкат и нырок; выдохся —
   * трусцой. Бойцы рвутся к укрытию, с линии огня, за угол и от гранаты, элита — в разы чаще. Выкл. — бег без устали
   * (кроме погонь) и без приёмов.
   */
  dash: boolean;
  /**
   * Боевые искусства (docs/melee.md «Школы боя», config/martial.ts): у каждого школа и уровень — свои комбинации, удары ногами и
   * броски, уклон и контрприём, сбивание с ног, зеваки кругом. Выкл. — у всех одна серия кулаков.
   */
  martial: boolean;
  /**
   * Банды живут на районе (docs/city-life.md «Банды не толпятся», GANGS.life): бойцов меньше и с потолком, квартальный
   * комендантский час им не указ, в доме засевших не больше двух, нож — последнее дело. Выкл. — как раньше.
   */
  gangLife: boolean;
  /**
   * Война банд за районы (docs/city-life.md «Война за районы», config/gangWar.ts): лавки и кварталы платят банде-хозяину, их
   * отбивают налётом; у бойцов ранги; игрок ходит на дела с бандой; жертвы гоп-стопа и стража отвечают по-разному. Выкл. — районы
   * не меняются, налёт — только стычка, как раньше.
   */
  gangWar: boolean;
  /**
   * Сектора улиц (docs/sectors.md, config/sectors.ts): замеченные тела, убийства и громкие выстрелы греют свой участок
   * улицы, на карте он желтеет и краснеет; убитый ВС не поднимает код жёлтый на весь город — ответ на месте. Выкл. — без
   * участков, убитый ВС — код жёлтый, как раньше.
   */
  sectors: boolean;
  /**
   * Штаб розыска (docs/headquarters.md, config/headquarters.ts; нужны sectors): убийства одним стволом рядом — одно дело, район
   * закрывают постами и патрулями; двое убитых сотрудников — спецназ на место; красный участок закрывает офицер, приняв доклад;
   * потерянного из виду врага надо узнать. Выкл. — участки остывают сами, напавшего на ВС узнают сразу и всегда.
   */
  hq: boolean;
  /**
   * Работа на месте преступления (docs/crime-scene.md, config/sceneWork.ts): следователь с помощниками ставит таблички у
   * улик, снимает, пакует, опрашивает; патрульные ходят вдоль ленты; на прочёсывании юниты осматривают место, а не стоят;
   * следователей не ставят постовыми. Выкл. — следователь 3 с смотрит на тело и уходит, как раньше.
   */
  sceneWork: boolean;
  /**
   * Постоять у стены (docs/city-life.md, STREET.lounge): житель подходит к стене или фонарю и стоит, прислонившись; курят тоже у
   * стены; рекрут в наряде встаёт к ней спиной. Выкл. — курят, где остановились, у стен не стоят.
   */
  lounge: boolean;
  /**
   * Наряды рекрутов (docs/deployment.md, config/deployment.ts): рекруты без своей вахты и выпускники в резерве ходят
   * парами по точкам обхода всего города, а не стоят у площади и на плацу академии; в начале игры патрули — на участках.
   * Выключено — посты «в городе» стоят, где поставлены при заселении.
   */
  deployment: boolean;
  /**
   * Хитбокс по рисунку (docs/combat.md «Хитбоксы и прицел», config/hitbox.ts): пуля попадает в голову, корпус и ноги,
   * как они нарисованы (не в круг ходьбы 24 px), зона — та часть, через которую прошла; ИИ целится в середину корпуса.
   * Выкл. — круг радиуса CHARACTER.radius и зона наугад по весам.
   */
  hitbox: boolean;
  /**
   * Тело по рисунку (docs/combat.md «Хитбоксы и прицел», CHARACTER.footprint): круг тела 15 px вширь вместо 24 (как
   * нарисована пешка) — в переулке в 2 тайла расходятся двое; для стен круг ниже центра (подошвы). Выкл. — круг
   * CHARACTER.radius 12 со всех сторон.
   */
  footprint: boolean;
  /**
   * Рикошет от брони Легиона (docs/combat.md «Рикошет от брони Легиона», config/ricochet.ts): обычная пуля с шансом 30 %
   * отскакивает от легионера, не ранив, и летит дальше ослабленной — может задеть того, кто рядом; энергию ИВЛ броня не
   * держит. Выкл. — броня Легиона только снижает урон, как раньше.
   */
  ricochet: boolean;
  /**
   * Полёт пули (docs/combat.md «Полёт пули», config/ballistics.ts): пуля попадает в того, кто у неё на пути, когда она
   * долетела: от неё уходят за угол, рывком и нырком, по бегущему — упреждение; тяжёлая проходит навылет. Выкл. — попадание
   * решено в миг выстрела.
   */
  ballistics: boolean;
  /**
   * Пуля из ствола (docs/combat.md «Пуля из ствола», BALLISTICS.barrel): летит из нарисованного дула в точку прицела. Выкл. —
   * из середины тела, как раньше (трассер ниже ствола).
   */
  barrel: boolean;
  /**
   * Смекалка в бою (docs/combat.md «Смекалка», config/fieldcraft.ts): свой на линии огня — шаг в сторону; магазин пуст, а враг
   * рядом — второй ствол; вплотную — удар прикладом; загорелся — из огня и сбить пламя; тихо — дозарядить. Выкл. — стоит за
   * спиной своего, перезаряжается под огнём, горит, где стоял, и воюет с тем, что осталось в магазине.
   */
  fieldcraft: boolean;
  /**
   * Осторожный бой (docs/combat.md «Осторожный бой», config/careful.ts): боец знает соотношение сил — врагов больше, держит угол и
   * ждёт своих, намного больше — отходит к ним; наступает при перевесе; раненых под прострелом спасают только под прикрытием или
   * дымом; упал второй раз подряд — смерть; патрульные держат тыл, часовые КПП возвращаются на посты вместе. Выкл. — как прежде.
   */
  careful: boolean;
  /**
   * Звенья (docs/fireteams.md, config/fireteams.ts): спецназ, Легион, десант и штурмующие повстанцы идут колонной вдоль стен от угла к
   * углу, перекрёстки перебегают половинами; при красном коде в бой идут ударные звенья, патрульные — вторым рубежом. Выкл. — как прежде.
   */
  fireteams: boolean;
  /**
   * Огонь вслепую (docs/combat.md «Дым и огонь вслепую», config/blindfire.ts): в завесе видно в упор, врага за дымом поливают
   * наугад. Выкл. — любой тайл дыма закрывает взгляд, и сквозь него не стреляют.
   */
  blindFire: boolean;
  /**
   * Оружие с тел (docs/combat.md «Оружие с тел», config/scavenge.ts): в затишье NPC берёт с тела рядом ствол лучше своего и патроны.
   * Выкл. — тела обирают только бандиты в спокойном городе.
   */
  scavenge: boolean;
  /**
   * Заслоны на линии огня (docs/combat.md, config/crossfire.ts): прохожий рядом с врагом не запирает стрельбу и пригибается, свой
   * мешает, только если пуля идёт в него. Выкл. — широкий запас вокруг линии и на 150 px за цель.
   */
  crossfire: boolean;
  /**
   * Пощада (docs/war.md «Огонь на поражение», config/mercy.ts): при красном коде ВС сперва предупреждают — окрик, выстрел вверх, — и
   * только потом стреляют по нарушителю; медиков не трогает никто. Выкл. — беглецов и разыскиваемых бьют сразу, медик — цель, как все.
   */
  mercy: boolean;
  /**
   * Тыл ВС (docs/fireteams.md «Тыл и патрульные», config/rearline.ts): в любом бою впереди спецназ и Легион, патрульные, следователи и
   * прочие держат расстояние. Выкл. — только патрульные и только на улице.
   */
  rearLine: boolean;
  /**
   * Красный код в тылу (docs/uprising.md, config/uprising.ts): банды со стволами ходят группами по переулкам и отстреливают ВС,
   * подполье и спецагенты бьют в спину. Выкл. — банды только грабят, подполье живёт обычными делами.
   */
  uprising: boolean;
  /**
   * Десант с ГЭС (docs/war.md «Десант с ГЭС», AIRLIFT): красный код держится 4–5 мин, Управа не взята — в речной порт на
   * вертолётах садится временный отряд Легиона и спецназа, бежит к Управе и охотится на прорвавшихся; отбой — улетает.
   */
  airlift: boolean;
  /**
   * Вакханалия красного кода (docs/war.md «Вакханалия красного кода», WAR.defect.red): граждане бегут к повстанцам через
   * город до внешней точки прорванного КПП и становятся солдатами или новобранцами. Выкл. — при комендантском часе
   * никто не бежит, как раньше.
   */
  chaos: boolean;
}

export interface WorldOptions {
  /** Общие с игрой объекты (Game держит их между картами: на шину подписан интерфейс); иначе — свои. */
  entities?: EntityManager;
  bus?: EventBus;
  /** Случайность мира (Game — от сида карты, тесты — постоянная). */
  rng?: Rng;
  /** Выключенные части мира (чего нет — включено). */
  features?: Partial<WorldFeatures>;
}

/**
 * Мир логики без отрисовки и DOM: карта, навигация, люди и все системы, связанные между собой, и тик в одном порядке.
 * Его создают и игра (Game.setMap), и безголовые тесты (tests/simHarness.ts) — новую систему добавляйте только сюда:
 * создать в конструкторе, связать, вызвать в tickCore или tickCity. Порядок создания важен: конструкторы берут ветки
 * случайности мира (Rng.fork) и ссылки на уже созданные системы.
 */
export class World {
  readonly map: GameMap;
  readonly nav: NavGrid;
  readonly entities: EntityManager;
  readonly bus: EventBus;
  readonly rng: Rng;
  readonly ctx: AiContext;
  readonly doors: DoorSystem;
  readonly ledger: Ledger;
  readonly law: LawSystem;
  readonly economy: EconomySystem;
  readonly combat: CombatSystem;
  readonly war: WarSystem;
  readonly insurgency: InsurgencySystem;
  readonly labor: LaborSystem;
  readonly port: PortSystem;
  /** Заранее расширяет представление числовых полей (core/shapes.ts) — без рывков кадра в первые минуты игры. */
  private readonly shapes: ShapeWarmer;

  constructor(map: GameMap, opts: WorldOptions = {}) {
    const on = (k: keyof WorldFeatures, byDefault = true): boolean => opts.features?.[k] ?? byDefault;
    // Общее состояние модулей — с чистого листа: иначе случайность и люди нового мира зависели бы от прежнего.
    resetCids();
    resetPhrases();
    resetTactics();
    this.map = map;
    this.entities = opts.entities ?? new EntityManager();
    this.entities.clear();
    this.entities.body = on('footprint') ? CHARACTER.footprint : null;
    this.bus = opts.bus ?? new EventBus();
    this.rng = opts.rng ?? new Rng(map.seed);
    const { entities, bus, rng } = this;
    const nav = (this.nav = new NavGrid(map));
    const doors = (this.doors = new DoorSystem(map, nav));
    // Счета — раньше всех систем, что платят: каждый токен — перевод со счёта на счёт (docs/ledger.md).
    const ledger = (this.ledger = new Ledger(entities, bus));
    ledger.enabled = on('ledger');
    const law = (this.law = new LawSystem(map, nav, doors, entities, bus, rng, ledger));
    const economy = (this.economy = new EconomySystem(map, entities, bus, rng, ledger));
    this.combat = new CombatSystem(map, entities, bus, rng, law);
    this.combat.weight = on('weight');
    this.combat.tempo = on('tempo');
    this.combat.impact = on('impact');
    this.combat.aiCombat = on('aiCombat');
    this.combat.playerlike = on('playerlike');
    this.combat.dashes.on = on('dash');
    this.combat.melee.arts = on('martial');
    this.combat.hitbox = on('hitbox');
    this.combat.ricochet = on('ricochet');
    this.combat.ballistics = on('ballistics');
    this.combat.barrel = on('barrel');
    this.combat.fieldcraft = on('fieldcraft');
    this.combat.careful = on('careful');
    this.combat.blindFire = on('blindFire');
    this.combat.crossfire = on('crossfire');
    this.combat.mercy = on('mercy');
    map.smokeNear = this.combat.blindFire ? BLINDFIRE.near : 0;
    // Системы, которым для создания нужен сам контекст, заполняются по очереди ниже, но поля — все сразу, в одном
    // литерале (null до создания): форма объекта, который читают все горячие циклы, задана с начала, а satisfies не
    // даёт забыть поле, добавленное в AiContext.
    const ctx = (this.ctx = {
      map,
      nav,
      paths: new PathService(map, nav),
      bfs: new AnchorBfs(nav),
      entities,
      rng,
      player: null,
      lod: null,
      time: 0,
      law,
      doors,
      bus,
      economy,
      ledger,
      needs: null,
      commerce: null,
      rations: null,
      barracks: null,
      earnings: null,
      workshop: null,
      households: null,
      homeMarket: null,
      homeCare: null,
      hotGoods: null,
      combat: this.combat,
      underground: new UndergroundSystem(map, nav, entities),
      war: null,
      insurgency: null,
      labor: null,
      crime: null,
      scanners: null,
      roster: null,
      elections: null,
      street: null,
      families: null,
      security: null,
      cwuHq: null,
      arsenal: null,
      prison: null,
      shops: null,
      port: null,
      supply: null,
      wardrobe: null,
      ground: null,
      housing: null,
      furnishings: null,
      fence: null,
      gangs: null,
      routine: null,
      errands: null,
      brawls: null,
      cuffs: null,
      tavern: null,
      scenes: null,
      hands: null,
      jobs: null,
      academy: null,
      precinct: null,
      entry: null,
      staffing: null,
      access: null,
      locks: null,
      hospital: null,
      airlift: null,
      response: null,
      memory: null,
      pursuit: null,
      search: null,
      codeSeven: null,
      gangAid: null,
      beats: null,
      casework: null,
      suspicion: null,
      informants: null,
      underworld: null,
      surveillance: null,
      command: null,
      dayPlan: null,
      protests: null,
      radio: null,
      talk: null,
      relations: null,
      senses: null,
      morale: null,
      odds: null,
      fireteams: null,
      vanguard: null,
      scavenge: null,
      rearLine: null,
      prowls: null,
      rearWar: null,
      suspects: null,
      escalation: null,
      sectors: null,
      hq: null,
      sceneWork: null,
      cordons: null,
      deployment: null,
      memorials: null,
      hoods: null,
      crowd: null,
    } satisfies Record<keyof AiContext, unknown> as unknown as AiContext);
    if (!on('pathBudget')) ctx.paths.nodeBudget = Infinity;
    ctx.hoods = new Neighborhoods(ctx);
    ctx.crowd = new CrowdMap(ctx);
    ctx.hoods.enabled = ctx.crowd.enabled = on('hoods');
    ctx.routine = new Routine(ctx, on('routine', ROUTINE.enabled));
    ctx.errands = new Errands(ctx);
    ctx.war = this.war = new WarSystem(ctx);
    this.war.command.lineEnabled = on('line');
    this.war.chaos = on('chaos');
    ctx.insurgency = this.insurgency = new InsurgencySystem(ctx);
    ctx.labor = this.labor = new LaborSystem(ctx);
    ctx.crime = new CrimeSystem(ctx);
    ctx.scanners = new ScannerSystem(ctx);
    ctx.roster = new RosterSystem(ctx);
    ctx.elections = new ElectionSystem(ctx);
    ctx.street = new StreetLifeSystem(ctx);
    ctx.street.leaning = on('lounge');
    ctx.families = new FamilySystem(ctx);
    ctx.security = new SecuritySystem(ctx);
    ctx.cwuHq = new CwuHqSystem(ctx);
    ctx.arsenal = new ArsenalSystem(ctx);
    ctx.prison = new PrisonSystem(ctx);
    ctx.shops = new StreetShops(ctx);
    ctx.port = this.port = new PortSystem(map, map.seed);
    ctx.supply = new SupplySystem(ctx);
    // Река перекрыта — дотация Державы в казну не приходит.
    ledger.blocked = () => !!ctx.supply.blockade;
    ctx.housing = new Housing(ctx);
    ctx.furnishings = new Furnishings(ctx);
    ctx.wardrobe = new Wardrobe(ctx);
    ctx.ground = new GroundItems(ctx);
    ctx.fence = new Fence(ctx);
    ctx.prowls = new Prowls(ctx);
    ctx.prowls.enabled = on('uprising');
    if (ctx.prowls.enabled) {
      ctx.prowls.init();
      law.rebelFind = REAR.find;
    }
    ctx.gangs = new GangSystem(ctx, on('gangLife'), on('uprising'), on('gangWar'));
    ctx.brawls = new Brawls(ctx);
    ctx.brawls.enabled = on('brawls');
    ctx.cuffs = new Cuffs(ctx);
    ctx.staffing = new Staffing(ctx);
    ctx.staffing.reinforce = on('reinforce');
    ctx.academy = new AcademySystem(ctx);
    ctx.academy.recruiting = on('recruiting');
    ctx.precinct = new Precinct(ctx);
    ctx.entry = new EntryPost(ctx);
    ctx.hospital = new HospitalSystem(ctx);
    ctx.hospital.enabled = on('hospital');
    ctx.airlift = new AirliftSystem(ctx);
    ctx.airlift.enabled = on('airlift');
    ctx.response = new Response(ctx);
    ctx.response.enabled = on('response');
    ctx.memory = new Memory();
    ctx.pursuit = new Pursuit(ctx);
    ctx.pursuit.enabled = on('pursuit');
    ctx.search = new Search(ctx);
    ctx.search.enabled = on('search');
    ctx.codeSeven = new CodeSeven(ctx);
    ctx.codeSeven.enabled = on('codeSeven');
    ctx.gangAid = new GangAid(ctx);
    ctx.gangAid.enabled = on('gangAid');
    ctx.beats = new Beats(ctx);
    ctx.beats.enabled = on('beats');
    ctx.casework = new Casework(ctx);
    ctx.casework.enabled = on('casework');
    ctx.suspicion = new Suspicion(ctx);
    ctx.suspicion.enabled = on('suspicion');
    ctx.informants = new Informants(ctx);
    ctx.informants.enabled = on('informants');
    ctx.suspicion.onChecked = (c, tip, found) => ctx.informants.checked(c, tip, found);
    ctx.underworld = new Underworld(ctx);
    ctx.underworld.enabled = on('underworld');
    ctx.surveillance = new Surveillance(ctx);
    ctx.surveillance.enabled = on('surveillance');
    ctx.command = new Command(ctx);
    ctx.command.enabled = on('command');
    ctx.dayPlan = new DayPlan(ctx);
    ctx.dayPlan.enabled = on('dayPlan');
    ctx.protests = new Protests(ctx);
    ctx.protests.enabled = on('protests');
    ctx.access = new Access(ctx);
    // Настоящая мебель есть только в просторном городе: в тесном домохозяйств нет.
    const lived = on('households') && ctx.furnishings.present;
    ctx.locks = new Locks(ctx, lived);
    ctx.locks.enabled = on('locks');
    doors.locks = ctx.locks;
    ctx.households = new Households(ctx);
    ctx.households.enabled = lived;
    if (lived) ledger.stored = () => ctx.households.cashAtHomes();
    // Жильё за деньги, дела дома и розыск краденого — поверх домохозяйств, у каждого своя случайность.
    ctx.homeMarket = new HomeMarket(ctx);
    ctx.homeMarket.enabled = lived && on('homeMarket');
    ctx.homeCare = new HomeCare(ctx);
    ctx.homeCare.enabled = lived && on('homeCare');
    ctx.hotGoods = new HotGoods(ctx);
    ctx.hotGoods.enabled = lived && on('hotGoods');
    ctx.talk = new Talk(ctx);
    ctx.relations = new Relations(ctx);
    ctx.relations.enabled = on('relations');
    ctx.radio = new Radio(ctx);
    ctx.suspects = new Suspects(ctx);
    ctx.escalation = new Escalation(ctx);
    // Сектора улиц (docs/sectors.md) — нарезка сразу, а не посреди игры.
    ctx.sectors = new Sectors(ctx);
    ctx.sectors.enabled = on('sectors');
    if (ctx.sectors.enabled) void ctx.sectors.grid;
    ctx.sceneWork = new SceneWork(ctx);
    ctx.sceneWork.enabled = on('sceneWork');
    ctx.cordons = new CordonCrew(ctx);
    ctx.cordons.enabled = on('sceneWork');
    ctx.deployment = new Deployment(ctx);
    ctx.deployment.enabled = on('deployment');
    ctx.memorials = new Memorials(ctx);
    ctx.senses = new Senses(ctx);
    // Мораль бойцов — после восприятия (цепочка combat.onDamage), до боя в тике не нужна: читает итоги боя.
    ctx.morale = new Morale(ctx);
    ctx.morale.enabled = on('teamwork');
    // Обстановка боя — после морали: без случайности, читает стрелков и бой.
    ctx.odds = new Odds(ctx);
    ctx.odds.onFall = rescuerFell;
    ctx.odds.enabled = this.combat.careful || on('fireteams');
    // Звенья — свои ветки случайности, после всех прежних систем.
    ctx.fireteams = new Fireteams(ctx);
    ctx.vanguard = new Vanguard(ctx);
    ctx.fireteams.enabled = ctx.vanguard.enabled = on('fireteams');
    ctx.rearWar = new RearWar(ctx);
    ctx.rearWar.enabled = on('uprising');
    ctx.scavenge = new Scavenge(ctx);
    ctx.scavenge.enabled = on('scavenge');
    ctx.rearLine = new RearLine(ctx);
    ctx.rearLine.enabled = on('rearLine') && this.combat.careful;
    this.combat.scared = (c, src, by) => {
      if (ctx.senses?.enabled && !c.hostile) ctx.senses.frighten(c, SENSES.fear.panic, src, by, 0);
    };
    // Нужды и бюджет жителей — после лавок, жилья, семей и отношений (docs/needs.md).
    ctx.needs = new Needs(ctx);
    ctx.needs.enabled = on('needs');
    // Торговля — после лавок, склада, счетов и нужд (docs/commerce.md).
    ctx.commerce = new Commerce(ctx);
    ctx.commerce.enabled = on('commerce');
    // Паёк по карточке — после раздачи, лавок и нужд (docs/rations.md).
    ctx.rations = new Rations(ctx);
    ctx.rations.enabled = on('rations');
    // Казарма — после раздачи, склада и лавок (docs/barracks.md).
    ctx.barracks = new Barracks(ctx);
    ctx.barracks.enabled = on('barracks');
    // Заработок и цены — после раздачи, склада, лавок и нужд (docs/earnings.md).
    ctx.earnings = new Earnings(ctx);
    ctx.earnings.enabled = on('earnings');
    // Цех штаба ТС — после склада, счетов и подёнщины (docs/workshop.md).
    ctx.workshop = new Workshop(ctx);
    ctx.workshop.enabled = on('workshop');
    economy.onRepaired = (c) => ctx.workshop.note(c, 'repair');

    // Бар — после драк, отношений, бесед и счетов (docs/tavern.md). Своя случайность: город без бара прежний.
    ctx.tavern = new Tavern(ctx);
    ctx.tavern.enabled = on('tavern');
    // Живые улицы — после бара (толпа у его дверей), бесед и раздачи; своя случайность.
    ctx.scenes = new StreetScenes(ctx);
    ctx.scenes.enabled = ctx.rations.spread = ctx.street.spread = on('streetScenes');
    // Наёмники и дела — поверх бара: его гости и его случайность.
    ctx.hands = new HiredHands(ctx);
    ctx.jobs = new TavernJobs(ctx);
    // Штаб розыска — последним: своя случайность, прежние системы идут с той же, что и без него.
    ctx.hq = new Headquarters(ctx);
    ctx.hq.enabled = on('hq') && ctx.sectors.enabled;

    // Связи между системами (крючки задаёт тот, кто знает обе стороны).
    economy.onEmpty = () => this.labor.noticeEmpty();
    // Раздача — только днём (распорядок), и не в комендантский час (WarSystem).
    const warPause = economy.paused;
    economy.paused = () => warPause() || !ctx.routine.rationsHours();
    law.escortHold = on('escortHold');
    law.curfewCheck = (c) => this.war.curfewViolation(c);
    law.panicking = (c) => c.panicUntil > law.now;
    law.medicFree = (c) => this.combat.mercy && c.profession === 'cwu_medic';
    law.trespass = (c) => ctx.access.trespassing(c);
    law.guest = (c) => ctx.entry.guest(c);
    law.merit = (c, pts) => ctx.staffing.merit(c, pts);
    law.charge = (c) => (ctx.casework.enabled ? ctx.casework.charge(c) : ctx.suspects.charge(c)) ?? null;
    law.zoneCurfew = (c) => ctx.escalation.curfewViolation(c);
    law.closeCase = (c) => ctx.suspects.close(c);
    const policeBodies = (c: Character): void => {
      for (const k of this.combat.corpses) if (k.killer === c && FACTIONS[k.faction].authority) k.killer = null;
    };
    law.onCleared = (c, settled, charge) => {
      if (settled) ctx.suspects.settle(c);
      if (c.hostile) return;
      this.war.forgive(c);
      // Прощён за нападение на Протекторат — и убитых сотрудников за ним не числят.
      if (settled && charge === 'attackCp') {
        ctx.hq.forget(c);
        ctx.codeSeven?.forget(c);
        policeBodies(c);
      }
    };
    law.onNewPerson = (c) => {
      for (const k of this.combat.corpses) if (k.killer === c) k.killer = null;
      ctx.suspects.forget(c);
      ctx.hq.forget(c);
      ctx.codeSeven?.forget(c);
      ctx.search?.forget(c);
      ctx.response?.forget(c);
      ctx.suspicion?.forget(c);
      ctx.radio?.forget(c);
      this.war.forgive(c);
      for (const o of this.entities.list) if (o.brain instanceof CpBrain && o.brain.gunner.target === c) o.brain.gunner.target = null;
    };
    economy.onPapers = (c) => law.pardon(c);
    law.frisk = (c) => (ctx.suspicion.enabled && ctx.suspicion.frisked(c)) || ctx.hq.frisks(c);
    law.faceMul = (c) => ctx.hq.faceMul(c);
    law.escorts = escorting;
    law.takeOver = (c) => adoptPrisoner(ctx, c);
    law.onContraband = (c) => ctx.errands.found(c);
    this.shapes = new ShapeWarmer([this.doors, this.ledger, this.law, this.economy, this.combat, this.war, this.war.streets, this.insurgency, this.labor, this.port]);
  }

  /**
   * Тик до боя включительно — то, что идёт и в «отряд на отряд»: решения NPC (think), затем двери, физика, закон, бой,
   * восприятие (act).
   */
  tickCore(dt: number, player: Character | null = null): void {
    this.think(dt);
    this.act(dt, player);
  }

  /** Решения NPC на следующий тик начаты и ещё не закончены. */
  private thinking = false;
  private readonly round = new NpcRound();

  /**
   * Решения NPC и очередь путей: людей не двигают, поэтому игра считает их заранее, частями, в паузах между кадрами —
   * до срока until (мс performance.now()). true — решено всё, можно act.
   */
  think(dt: number, until = Infinity): boolean {
    if (!this.thinking) {
      this.thinking = true;
      this.shapes.tick(this.ctx);
      this.round.begin(this.ctx, dt);
    }
    if (!this.round.run(this.ctx, until)) return false;
    this.thinking = false;
    return true;
  }

  /**
   * Решённое — в дело: замки и двери, физика, пропуск, закон (player — игрок: неподчинение, его камера), экономика и
   * счета, бой, восприятие. Целиком в кадре: после него все на новых местах.
   */
  act(dt: number, player: Character | null = null): void {
    const { ctx } = this;
    ctx.locks.update(dt);
    this.doors.update(this.entities, dt);
    stepPhysics(this.entities, this.map, dt, this.combat.weight);
    ctx.furnishings.update(dt);
    ctx.access.update();
    this.law.update(dt, player);
    this.economy.update(dt);
    this.ledger.update(dt);
    ctx.needs.update(dt);
    ctx.households.update(dt);
    ctx.homeMarket.update(dt);
    ctx.homeCare.update(dt);
    ctx.hotGoods.update(dt);
    ctx.commerce.update(dt);
    ctx.rations.update(dt);
    ctx.earnings.update(dt);
    ctx.workshop.update(dt);
    this.combat.update(dt);
    ctx.senses.update(dt);
    ctx.morale.update(dt);
    ctx.odds.update(dt);
    ctx.ground.update();
  }

  /**
   * Жизнь города по порядку: война, подполье, работа, службы, жизнь улиц, ВС и их операции, рация, люди, страх
   * кварталов. Новая система — строкой сюда.
   */
  private readonly city: readonly ((dt: number) => void)[] = [
    (dt) => this.war.update(dt),
    (dt) => this.ctx.vanguard.update(dt),
    (dt) => this.ctx.rearLine.enabled && this.ctx.rearLine.update(dt),
    (dt) => this.ctx.fireteams.update(dt),
    (dt) => this.insurgency.update(dt),
    (dt) => this.ctx.rearWar.update(dt),
    (dt) => this.labor.update(dt),
    (dt) => this.ctx.scanners.update(dt),
    (dt) => this.ctx.roster.update(dt),
    (dt) => this.ctx.elections.update(dt),
    (dt) => this.ctx.street.update(dt),
    (dt) => this.ctx.security.update(dt),
    (dt) => this.ctx.cwuHq.update(dt),
    () => this.ctx.shops.update(),
    (dt) => this.ctx.supply.update(dt),
    (dt) => this.port.update(dt),
    (dt) => this.ctx.gangs.update(dt),
    (dt) => this.ctx.brawls.update(dt),
    (dt) => this.ctx.cuffs.update(dt),
    (dt) => this.ctx.tavern.update(dt),
    (dt) => this.ctx.scenes.update(dt),
    (dt) => this.ctx.jobs.update(dt),
    (dt) => this.ctx.hands.update(dt),
    (dt) => this.ctx.arsenal.update(dt),
    () => this.ctx.prison.update(),
    () => this.ctx.staffing.update(),
    (dt) => this.ctx.academy.update(dt),
    (dt) => this.ctx.precinct.update(dt),
    (dt) => this.ctx.entry.update(dt, this.ctx.player),
    (dt) => this.ctx.hospital.update(dt),
    (dt) => this.ctx.airlift.update(dt),
    (dt) => this.ctx.response.update(dt),
    (dt) => this.ctx.pursuit.update(dt),
    (dt) => this.ctx.search.update(dt),
    (dt) => this.ctx.codeSeven.update(dt),
    (dt) => this.ctx.gangAid.update(dt),
    (dt) => this.ctx.beats.update(dt),
    (dt) => this.ctx.deployment.update(dt),
    (dt) => this.ctx.casework.update(dt),
    (dt) => this.ctx.suspicion.update(dt),
    (dt) => this.ctx.informants.update(dt),
    (dt) => this.ctx.underworld.update(dt),
    (dt) => this.ctx.surveillance.update(dt),
    (dt) => this.ctx.command.update(dt),
    (dt) => this.ctx.dayPlan.update(dt),
    (dt) => this.ctx.protests.update(dt),
    (dt) => this.ctx.radio.update(dt),
    () => this.ctx.talk.update(),
    (dt) => this.ctx.relations.update(dt),
    () => this.ctx.suspects.update(),
    (dt) => this.ctx.escalation.update(dt),
    (dt) => this.ctx.sectors.update(dt),
    (dt) => this.ctx.hq.update(dt),
    () => this.ctx.sceneWork.update(),
    (dt) => this.ctx.cordons.update(dt),
    () => this.ctx.memorials.update(),
    (dt) => this.ctx.crowd.update(dt),
  ];
  /** Какая система города — следующая (тик города ведут частями). */
  private cityAt = 0;

  /** Тик жизни города; until — как у think: до какого срока вести. true — тик города закончен. */
  tickCity(dt: number, until = Infinity): boolean {
    const { city } = this;
    while (this.cityAt < city.length) {
      city[this.cityAt++](dt);
      if (until !== Infinity && this.cityAt < city.length && performance.now() >= until) return false;
    }
    this.cityAt = 0;
    return true;
  }

  /** Полный тик безголового мира: часы, затем tickCore и tickCity (Game зовёт их сам — между ними ввод и режимы). */
  step(dt: number, player: Character | null = null): void {
    this.ctx.time += dt;
    this.tickCore(dt, player);
    this.tickCity(dt);
  }
}
