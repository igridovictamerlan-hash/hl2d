import type { RearLine } from '../systems/RearLine';
import type { Wardrobe } from '../systems/Wardrobe';
import type { GroundItems } from '../systems/GroundItems';
import type { Senses } from '../systems/Senses';
import type { Morale } from '../systems/Morale';
import type { Odds } from '../systems/Odds';
import type { Fireteams } from '../systems/Fireteams';
import type { Vanguard } from '../systems/Vanguard';
import type { Scavenge } from '../systems/Scavenge';
import type { Prowls } from '../systems/Prowls';
import type { RearWar } from '../systems/RearWar';
import type { Suspects } from '../systems/Suspects';
import type { Escalation } from '../systems/Escalation';
import type { Sectors } from '../systems/Sectors';
import type { Headquarters } from '../systems/Headquarters';
import type { SceneWork } from '../systems/SceneWork';
import type { CordonCrew } from '../systems/CordonCrew';
import type { Deployment } from '../systems/Deployment';
import type { Memorials } from '../systems/Memorials';
import type { SecuritySystem } from '../systems/Security';
import type { CwuHqSystem } from '../systems/CwuHq';
import type { ArsenalSystem } from '../systems/Arsenal';
import type { PrisonSystem } from '../systems/Prison';
import type { StreetShops } from '../systems/StreetShops';
import type { PortSystem } from '../systems/Port';
import type { SupplySystem } from '../systems/Supply';
import type { FamilySystem } from '../systems/Families';
import type { Housing } from '../systems/Housing';
import type { Furnishings } from '../systems/Furnishings';
import type { Fence } from '../systems/Fence';
import type { GangSystem } from '../systems/Gangs';
import type { GameMap } from '../world/GameMap';
import type { NavGrid } from '../world/NavGrid';
import type { PathService } from './PathService';
import type { EntityManager } from '../entities/EntityManager';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { AnchorBfs } from './yieldSearch';
import type { LawSystem } from '../systems/LawSystem';
import type { DoorSystem } from '../systems/DoorSystem';
import type { EconomySystem } from '../systems/EconomySystem';
import type { Ledger } from '../systems/Ledger';
import type { Needs } from '../systems/Needs';
import type { Commerce } from '../systems/Commerce';
import type { Rations } from '../systems/Rations';
import type { Barracks } from '../systems/Barracks';
import type { Workshop } from '../systems/Workshop';
import type { Households } from '../systems/Households';
import type { Earnings } from '../systems/Earnings';
import type { CombatSystem } from '../systems/CombatSystem';
import type { WarSystem } from '../systems/WarSystem';
import type { EventBus } from '../core/EventBus';
import type { UndergroundSystem } from '../systems/UndergroundSystem';
import type { InsurgencySystem } from '../systems/InsurgencySystem';
import type { LaborSystem } from '../systems/LaborSystem';
import type { CrimeSystem } from '../systems/CrimeSystem';
import type { ScannerSystem } from '../systems/ScannerSystem';
import type { RosterSystem } from '../systems/Roster';
import type { ElectionSystem } from '../systems/ElectionSystem';
import type { StreetLifeSystem } from '../systems/StreetLife';
import type { Routine } from '../systems/Routine';
import type { Errands } from '../systems/Errands';
import type { Brawls } from '../systems/Brawls';
import type { Cuffs } from '../systems/Cuffs';
import type { Tavern } from '../systems/Tavern';
import type { StreetScenes } from '../systems/StreetScenes';
import type { AcademySystem } from '../systems/Academy';
import type { Precinct } from '../systems/Precinct';
import type { EntryPost } from '../systems/EntryPost';
import type { Staffing } from '../systems/Staffing';
import type { Access } from '../systems/Access';
import type { Locks } from '../systems/Locks';
import type { Radio } from '../systems/Radio';
import type { Talk } from '../systems/Talk';
import type { Relations } from '../systems/Relations';
import type { Neighborhoods } from '../systems/Neighborhoods';
import type { CrowdMap } from '../systems/Crowd';
import type { HospitalSystem } from '../systems/Hospital';
import type { Response } from '../systems/Response';
import type { Memory } from '../systems/Memory';
import type { Pursuit } from '../systems/Pursuit';
import type { Search } from '../systems/Search';
import type { CodeSeven } from '../systems/CodeSeven';
import type { GangAid } from '../systems/GangAid';
import type { Beats } from '../systems/Beats';
import type { Casework } from '../systems/Casework';
import type { Suspicion } from '../systems/Suspicion';
import type { Informants } from '../systems/Informants';
import type { Underworld } from '../systems/Underworld';
import type { Surveillance } from '../systems/Surveillance';
import type { Command } from '../systems/Command';
import type { DayPlan } from '../systems/DayPlan';
import type { Protests } from '../systems/Protests';
import type { AirliftSystem } from '../systems/Airlift';
import type { HiredHands } from '../systems/HiredHands';
import type { TavernJobs } from '../systems/TavernJobs';
import type { HomeMarket } from '../systems/HomeMarket';
import type { HomeCare } from '../systems/HomeCare';
import type { HotGoods } from '../systems/HotGoods';

/**
 * Фокус упрощённой симуляции: вокруг (x, y) в радиусе √r2 — всё каждый тик, дальше — раз в every тиков, дальше √farR2 —
 * раз в farEvery; tick — счётчик тиков (такт по id).
 */
export interface LodFocus {
  x: number;
  y: number;
  r2: number;
  farR2: number;
  every: number;
  farEvery: number;
  tick: number;
}

/**
 * Всё, что видят мозги NPC и системы: карта, люди и все системы мира. Собирает его только `World` (core/World.ts) —
 * и для игры, и для безголовых тестов; системы есть всегда (выключенная — со своим `enabled = false`).
 */
export interface AiContext {
  map: GameMap;
  nav: NavGrid;
  paths: PathService;
  /** Общий BFS для поиска «карманов» при уступании дороги. */
  bfs: AnchorBfs;
  entities: EntityManager;
  rng: Rng;
  player: Character | null;
  /**
   * Упрощённая симуляция вдали от игрока (config/population.ts, LOD): точка (игрок), радиус² и раз в сколько
   * тиков думает дальний NPC; null — все NPC каждый тик (безголовые тесты, «отряд на отряд»).
   */
  lod?: LodFocus | null;
  /** Время игры, с. */
  time: number;
  law: LawSystem;
  doors: DoorSystem;
  bus: EventBus;
  economy: EconomySystem;
  /** Счета и оборот денег: казна, фонд ТС, кассы; все выплаты — переводы (systems/Ledger). */
  ledger: Ledger;
  /** Нужды и бюджет жителей: курево, гигиена, новости, покупки по нужде, квартплата (systems/Needs). */
  needs: Needs;
  /** Торговля: частные лавки, опт, цены по спросу, заказы курьерам по товару (systems/Commerce). */
  commerce: Commerce;
  /** Паёк по карточке: до двух пайков в сутки, живая очередь у окна, повар заранее (systems/Rations). */
  rations: Rations;
  /** Казарма: довольствие со склада ТС, вычет из жалованья ВС, увольнительные стражи (systems/Barracks). */
  barracks: Barracks;
  /** Заработок и цены: подёнщина горожан, паёк без денег, прейскурант ТС по запасу (systems/Earnings). */
  earnings: Earnings;
  /** Цех штаба ТС: смены, план дня, госзаказ, наряды игроку (systems/Workshop). */
  workshop: Workshop;
  /** Домохозяйства: кто где живёт, что дома, кражи из квартир, ужин, бездомные (systems/Households). */
  households: Households;
  /** Жильё и мебель за деньги: окно жилконторы, доставка, обмен, ночлег бездомного игрока (systems/HomeMarket). */
  homeMarket: HomeMarket;
  /** Домашние дела: сор, стирка, поломки, уют (systems/HomeCare). */
  homeCare: HomeCare;
  /** Краденое у скупщика и его розыск (systems/HotGoods). */
  hotGoods: HotGoods;
  combat: CombatSystem;
  /** Канализация и люки. */
  underground: UndergroundSystem;
  /** Создаются после контекста (им нужен контекст для спавна). */
  war: WarSystem;
  insurgency: InsurgencySystem;
  /** Работы профессий: завод, доставка, мусор, лечение. */
  labor: LaborSystem;
  /** Кражи (вор, отброс общества). */
  crime: CrimeSystem;
  /** Сканеры техников ВС. */
  scanners: ScannerSystem;
  /** Постоянный состав: возрождение погибших. */
  roster: RosterSystem;
  /** Выборы Коменданта после его гибели. */
  elections: ElectionSystem;
  /** Уличная жизнь: бочки с огнём, дома, обращения Коменданта. */
  street: StreetLifeSystem;
  /** Семьи горожан: фамилия, повязка, дом. */
  families: FamilySystem;
  /** Штаб силового блока: построения, охрана, выходы главы. */
  security: SecuritySystem;
  /** Штаб ТС: приёмная и наём, перерывы, инспекция главы. */
  cwuHq: CwuHqSystem;
  /** Склад Протектората: запасы, поставки кораблём, выдача ВС, работа ТС, диверсии. */
  arsenal: ArsenalSystem;
  /** Тюрьма Протектората: посты охраны, начальник, выручка своих армией. */
  prison: PrisonSystem;
  /** Улица старого города: лавки, кафе и ларьки проспекта, общая столовая. */
  shops: StreetShops;
  /** Баржи порта (картинка и приход груза) и живая экономика: причалы, склад штаба ТС поштучно (systems/Supply). */
  port: PortSystem | null;
  supply: SupplySystem;
  /** Жильё: свой дом у каждого жителя, явки подполья с тайниками. */
  /** Гардероб горожан: одежда по достатку дома (systems/Wardrobe). */
  wardrobe: Wardrobe;
  /** Вещи на земле и обыск тел по одной вещи — руками игрока (systems/GroundItems). */
  ground: GroundItems;
  housing: Housing;
  /** Мебель домов: сидеть, спать, готовить, хранить (docs/city-life.md «Мебель»). */
  furnishings: Furnishings;
  /** Барыга — чёрный рынок в хате у запретной зоны. */
  fence: Fence;
  /** Банды: общаги, районы, общак, стычки, дела. */
  gangs: GangSystem;
  /** Распорядок дня: фаза суток, сон и смены жителей. */
  routine: Routine;
  /** Поручения у досок объявлений (игра за гражданского). */
  errands: Errands;
  /** Уличные драки на кулаках и «братва» банд. */
  brawls: Brawls;
  /** Наручники в руках игрока: заковать, вести, оставить, расковать (systems/Cuffs). */
  cuffs: Cuffs;
  /** Бар «Перекат»: гости, персонал, сценки, мордобой (docs/tavern.md). */
  tavern: Tavern;
  /** Живые улицы: компании, толпа у бара, прохожие вокруг игрока (docs/street-scenes.md). */
  scenes: StreetScenes;
  /** Наёмники из бара: договоры, приказы, враги нанимателя (docs/tavern.md). */
  hands: HiredHands;
  /** Дела из бара: проводы, долги, мордобой на заказ, налёты, скупщик (docs/tavern.md). */
  jobs: TavernJobs;
  /** Академия ВС: курсанты, занятия, набор лоялистов, присяга. */
  academy: AcademySystem;
  /** Управа — участок ВС просторного города: посты, занятия, приём задержанных и посетителей (docs/precinct.md). */
  precinct: Precinct;
  /** Въездной КПП на северном конце магистрали: посты, патрули, обход офицера (docs/entry.md). */
  entry: EntryPost;
  /** Штатное расписание силового блока: должности, вакансии, повышения. */
  staffing: Staffing;
  /** Пропускной режим режимных объектов (вахтёры). */
  access: Access;
  /** Двери и ключи: дома и комнаты на защёлке, закрытые лавки (systems/Locks.ts). */
  locks: Locks;
  /** Городская больница и медслужба: эвакуация тяжелораненых, койки, выписка, охрана преступников (systems/Hospital.ts). */
  hospital: HospitalSystem;
  /** Десант с ГЭС: красный код затянулся — временный отряд Легиона и спецназа на вертолётах в порт (systems/Airlift.ts). */
  airlift: AirliftSystem;
  /** Операции ВС против вооружённых: оцепление, засевший, переговоры, штурм групп реагирования (systems/Response.ts). */
  response: Response;
  /** Память наблюдений: кто кого где видел; сведения сети ВС (systems/Memory.ts). */
  memory: Memory;
  /** Погоня по-настоящему: по памяти, подхват, выносливость, отрыв беглеца (systems/Pursuit.ts). */
  pursuit: Pursuit;
  /** Поиск по карте вероятностей, опрос прохожих, перекрытие квартала (systems/Search.ts). */
  search: Search;
  /** «Код 7»: убит ВС в городе — операция на убийцу, квартал в кольцо, все рядом (systems/CodeSeven.ts). */
  codeSeven: CodeSeven;
  /** Банда за своего: бой, задержание, выручка конвоя (systems/GangAid.ts). */
  gangAid: GangAid;
  /** Патрули по участкам: точки обхода, горячие точки, чужаки, развод (systems/Beats.ts). */
  beats: Beats;
  /** Следствие по уликам: улики, алиби, доска дела, выезд по адресу, обвинение на допросе (systems/Casework.ts). */
  casework: Casework;
  /** Подозрительность: признаки поведения в шкалу, «Куда идёшь?», легенда, обыск (systems/Suspicion.ts). */
  suspicion: Suspicion;
  /** Осведомители: сеть источников, наводки через связного, стукачей вычисляют (systems/Informants.ts). */
  informants: Informants;
  /** Преступный мир против патрулей: присмотр ВС, места для дела, заметание следов (systems/Underworld.ts). */
  underworld: Underworld;
  /** Наружное наблюдение за подпольщиком, ячейки (systems/Surveillance.ts). */
  surveillance: Surveillance;
  /** Штаб ВС — «директор»: усиление участков, дела по важности, рейды по плану, сводка (systems/Command.ts). */
  command: Command;
  /** План дня горожанина: любимое место, гости, поиск работы (systems/DayPlan.ts). */
  dayPlan: DayPlan;
  /** Недовольство и протесты: сборище у трибуны, разгон (systems/Protests.ts). */
  protests: Protests;
  /** Рация силового блока: происшествия, вызовы Надзора, доклады. */
  radio: Radio;
  /** Разговоры жителей: слухи о происшествиях, темы по обстановке, без повторов. */
  talk: Talk;
  /** Живые люди: характер, настроение, память отношений (знакомства, обиды, дружба). */
  relations: Relations;
  /** Восприятие: раздражители, страх, свидетели (systems/Senses.ts). */
  senses: Senses;
  /** Мораль бойцов: надлом, бегство, сдача (systems/Morale.ts; часть мира teamwork). */
  morale: Morale;
  /** Обстановка боя: силы своих и известных врагов рядом с бойцом (systems/Odds.ts; часть мира careful). */
  odds: Odds;
  /** Звенья на марше: колонной вдоль стен, от угла к углу (systems/Fireteams.ts; часть мира fireteams). */
  fireteams: Fireteams;
  /** Ударные звенья Протектората: спецназ, Легион и десант в открытом бою в городе (systems/Vanguard.ts). */
  vanguard: Vanguard;
  /** NPC подбирают лучшее оружие с тел (systems/Scavenge.ts; часть мира scavenge). */
  scavenge: Scavenge;
  /** Тыл ВС: патрульные, следователи и прочие держатся от врага подальше (systems/RearLine.ts). */
  rearLine: RearLine;
  /** Вооружённые группы в тылу ВС при красном коде: ход банд и партизан (systems/Prowls.ts; часть мира uprising). */
  prowls: Prowls;
  /** Подполье при красном коде: партизаны и спецагенты бьют в спину (systems/RearWar.ts; часть мира uprising). */
  rearWar: RearWar;
  /** Дела о преступлениях, приметы, доносы (systems/Suspects.ts). */
  suspects: Suspects;
  /** Страх кварталов и ступени реакции ВС (systems/Escalation.ts). */
  escalation: Escalation;
  /** Сектора улиц: накал участков, цвет на карте; убитый ВС — без жёлтого кода на весь город (systems/Sectors.ts). */
  sectors: Sectors;
  /** Штаб розыска: связывает убийства в дела, закрывает район, шлёт офицера на красный участок (systems/Headquarters.ts). */
  hq: Headquarters;
  /** Работа на месте преступления и осмотр улиц (systems/SceneWork.ts; docs/crime-scene.md). */
  sceneWork: SceneWork;
  /** Оцепление руками: козлы, конусы, лента, тележки (docs/cordon.md). */
  cordons: CordonCrew;
  /** Наряды рекрутов по городу (systems/Deployment). */
  deployment: Deployment;
  /** Памятные места: цветы и свечи на месте убийства мирного жителя (systems/Memorials.ts). */
  memorials: Memorials;
  /** Районные центры: жители гуляют у своего дома, в центр — изредка (systems/Neighborhoods.ts). */
  hoods: Neighborhoods;
  /** Карта толпы: полные места не выбирают, людное обходят (systems/Crowd.ts). */
  crowd: CrowdMap;
}
