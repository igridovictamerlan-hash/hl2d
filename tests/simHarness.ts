import { generateCity, setHospitalBuilding, setTavernBuilding } from '../src/world/generator/CityGenerator';
import { setForcedCheckpointTypes } from '../src/world/generator/checkpoints';
import type { CheckpointType } from '../src/config/generator';
import { setCompactCity } from '../src/config/cityScale';
import { Rng } from '../src/core/rng';
import { GameMap } from '../src/world/GameMap';
import { World, type WorldFeatures } from '../src/core/World';

/**
 * Города для тестов по сиду: пограничные КПП — классические (checkpoints: ['classic'], карта совпадает с прежней
 * побитово). Остальные типы (generator/checkpoints.ts) меняют размеры КПП и раскладку всего города, а мир — хаос:
 * любой сдвиг карты перераспределяет случайность заселения, и тесты, выверенные на одной карте сида, спотыкаются о
 * драку банд или убитого по дороге медика, к КПП не имея отношения. Типы КПП проверяет tests/checkpoints.test.ts
 * (свои карты через makeSim(map)); checkpoints: null — случайные типы по сиду, как в игре, либо HL2D_CP=random
 * для всего набора.
 */
export interface SimOptions {
  checkpoints?: readonly CheckpointType[] | null;
  /**
   * Линия фронта армии сопротивления (WAR.line): по умолчанию в тестах выключена — старые тесты войны выверены
   * на армии, что сидит в лагере и шлёт разведку (HL2D_LINE=1 включает везде); свой тест — tests/positional.test.ts.
   */
  line?: boolean;
  /**
   * Городская больница в городе (GENERATOR.hospital.build): по умолчанию в тестах её нет — карта сида совпадает с прежней
   * побитово, как с классическими КПП (здание меняет лабиринт решётки и всю раскладку). HL2D_HOSPITAL=1 — с ней везде;
   * свои тесты — tests/hospital.test.ts, замер — worldstats.
   */
  hospital?: boolean;
  /**
   * Бар «Перекат» в городе (GENERATOR.tavern.build): по умолчанию в тестах его нет — два-три дома остаются жилыми, карта
   * сида прежняя. HL2D_BAR=1 — с ним везде; свой тест — tests/tavern.test.ts.
   */
  bar?: boolean;
  /**
   * Просторный город, как в игре (600 × 344, квартиры с настоящей мебелью): по умолчанию в тестах — прежний тесный
   * (config/cityScale.ts), карта сида прежняя побитово. Свои тесты — tests/homes.test.ts, замеры — makeGameSim.
   */
  roomy?: boolean;
  /**
   * Счета как в игре (systems/Ledger): у казны и фонда ТС есть дно, дотации, инкассация касс, оплата привоза. По
   * умолчанию в тестах выключено — старые тесты выверены на выплатах «из воздуха»; свой тест — tests/ledger.test.ts.
   */
  ledger?: boolean;
  /**
   * Нужды и бюджет жителей как в игре (systems/Needs): покупки по нужде, перекур с сигаретой, квартплата, стража в
   * ларьках. По умолчанию выключено — мозги ведут себя как раньше; свой тест — tests/budget.test.ts.
   */
  needs?: boolean;
  /**
   * Торговля как в игре (systems/Commerce): частные лавки платят ТС оптом, цены по спросу, патент и прибыль, заказы
   * курьерам по товару. По умолчанию выключено — лавки как раньше; свой тест — tests/commerce.test.ts.
   */
  commerce?: boolean;
  /**
   * Паёк по карточке как в игре (systems/Rations): до двух пайков в сутки, живая очередь у окна, повар заранее,
   * большая коробка в будку. По умолчанию выключено — раздача как раньше; свой тест — tests/rations.test.ts.
   */
  rations?: boolean;
  /**
   * Казарма как в игре (systems/Barracks): довольствие со склада ТС, вычет из жалованья ВС, увольнительные стражи.
   * По умолчанию выключено — довольствие из воздуха, жалованье целиком; свой тест — tests/barracks.test.ts.
   */
  barracks?: boolean;
  /**
   * Заработок и цены как в игре (systems/Earnings): подёнщина горожан, паёк без денег, прейскурант ТС по запасу. По
   * умолчанию выключено — паёк с токенами, подёнщины нет, цены ×1; свой тест — tests/earnings.test.ts.
   */
  earnings?: boolean;
  /**
   * Цех штаба ТС как в игре (systems/Workshop): смены горожан и рабочих ТС, план дня, госзаказ, наряды игроку. По умолчанию
   * выключено; свой тест — tests/workshop.test.ts.
   */
  workshop?: boolean;
  /**
   * Домохозяйства как в игре (systems/Households; нужен roomy): расселение по достатку, бездомные, добро в шкафах, кражи.
   * По умолчанию выключено; свой тест — tests/households.test.ts.
   */
  households?: boolean;
  /**
   * Этап 2 домов как в игре (нужен households): жильё и мебель за деньги (systems/HomeMarket), домашние дела (systems/HomeCare),
   * розыск краденого (systems/HotGoods). По умолчанию выключено; свои тесты — tests/homeMarket.test.ts, tests/hotGoods.test.ts.
   */
  homeMarket?: boolean;
  homeCare?: boolean;
  hotGoods?: boolean;
  /**
   * Погоня по-настоящему (systems/Pursuit): ВС гонится по памяти (последняя точка, осмотр, места «за углом»), подхват,
   * выносливость, беглец отрывается и прячется. По умолчанию выключено — старые тесты выверены на прежней погоне
   * (HL2D_PURSUIT=1 включает везде); свой тест — tests/pursuit.test.ts.
   */
  pursuit?: boolean;
  /**
   * Поиск по карте вероятностей и перекрытие (systems/Search): после потерянной погони и по свежему делу. По умолчанию
   * выключено (HL2D_SEARCH=1 включает везде); свой тест — tests/search.test.ts.
   */
  search?: boolean;
  /**
   * «Код 7» (systems/CodeSeven): убит ВС — жёлтый код сразу (с секторами улиц, features.sectors, — нет), операция на убийцу (и игрока, и повстанца), квартал в
   * кольцо, все рядом. По умолчанию выключено (HL2D_CODE7=1 включает везде); свой тест — tests/codeSeven.test.ts.
   */
  codeSeven?: boolean;
  /**
   * Банда за своего (systems/GangAid): свои рядом вступают в бой, отбивают задержанного, выручают конвой. По умолчанию
   * выключено (HL2D_GANGAID=1 включает везде); свой тест — tests/gangAid.test.ts.
   */
  gangAid?: boolean;
  /**
   * Патрули по участкам (systems/Beats): точки обхода, горячие точки, чужаки ночью, ориентировки на разводе. По
   * умолчанию выключено (HL2D_BEATS=1 включает везде); свой тест — tests/beats.test.ts.
   */
  beats?: boolean;
  /**
   * Следствие по уликам (systems/Casework): обвинение на допросе — по уликам, а не по тому, кто на самом деле виновен.
   * По умолчанию выключено (HL2D_CASEWORK=1 включает везде); свой тест — tests/casework.test.ts.
   */
  casework?: boolean;
  /**
   * Подозрительность (systems/Suspicion): поведение в шкалу, «Куда идёшь?», легенда, обыск. По умолчанию выключено
   * (HL2D_SUSPICION=1 включает везде); свой тест — tests/suspicion.test.ts.
   */
  suspicion?: boolean;
  /** Осведомители (systems/Informants). По умолчанию выключено (HL2D_INFORMANTS=1); свой тест — tests/informants.test.ts. */
  informants?: boolean;
  /** Преступный мир против патрулей (systems/Underworld). По умолчанию выключено (HL2D_UNDERWORLD=1); тест — tests/underworld.test.ts. */
  underworld?: boolean;
  /** Наружка и ячейки (systems/Surveillance). По умолчанию выключено (HL2D_SURVEILLANCE=1); тест — tests/surveillance.test.ts. */
  surveillance?: boolean;
  /** Штаб ВС — «директор» (systems/Command). По умолчанию выключено (HL2D_COMMAND=1); тест — tests/command.test.ts. */
  command?: boolean;
  /** Наряды рекрутов (systems/Deployment; нужны участки). По умолчанию выключено (HL2D_DEPLOYMENT=1); тест — tests/deployment.test.ts. */
  deployment?: boolean;
  /** План дня горожанина (systems/DayPlan; нужен распорядок). По умолчанию выключено (HL2D_DAYPLAN=1); тест — tests/dayPlan.test.ts. */
  dayPlan?: boolean;
  /** Недовольство и протесты (systems/Protests). По умолчанию выключено (HL2D_PROTESTS=1); тест — tests/protests.test.ts. */
  protests?: boolean;
  /**
   * Мир как в игре (все части World включены), а не набор прежнего поведения тестов: замеры (makeGameSim, worldstats).
   * Флаги выше и features по-прежнему выключают нужное.
   */
  game?: boolean;
  /** Прямо задать части мира (core/World.ts, WorldFeatures) — поверх всего остального. */
  features?: Partial<WorldFeatures>;
}

/** Глубокая симуляция в тестах: по умолчанию выключена, переменная HL2D_<имя>=1 включает её во всём наборе. */
const DEEP_ENV = {
  pursuit: 'PURSUIT', search: 'SEARCH', codeSeven: 'CODE7', gangAid: 'GANGAID', beats: 'BEATS', casework: 'CASEWORK',
  suspicion: 'SUSPICION', informants: 'INFORMANTS', underworld: 'UNDERWORLD', surveillance: 'SURVEILLANCE',
  command: 'COMMAND', deployment: 'DEPLOYMENT', dayPlan: 'DAYPLAN', protests: 'PROTESTS',
} as const;

/**
 * Части мира в тестах. Прежнего поведения (по умолчанию) — выключено то, на чём старые тесты не выверены: распорядок
 * (иначе ночью город спит), случайные драки, набор в академию и переброска из Центра (свои тесты), районы и толпа,
 * медслужба, операции ВС и конвой «за локоть», линия фронта, вся экономика сверх прежней, глубокая симуляция и поиск пути
 * по частям (HL2D_PATHBUDGET=1; путь приходит на тик-другой позже — сценарии выверены на прежнем), вес тела и оружия
 * (HL2D_WEIGHT=1: инерция, ствол поворачивается и поднимается после бега не мгновенно), темп перестрелки (HL2D_TEMPO=1:
 * качание ствола, вздрагивание, выдержка ИИ), попадания телом (HL2D_IMPACT=1: толчок пули, колено, перехват ствола,
 * оглушение), ИИ отряда (HL2D_TEAMWORK=1: мораль, бегство и сдача, обход с фланга, реплики-команды), ИИ в бою
 * (HL2D_AICOMBAT=1: укрытие от всех врагов, перебежки под прикрытием, поворот на свист пуль), живой бой
 * (HL2D_PLAYERLIKE=1: распики, стрейф, смена места, стиль и выучка), банды на районе, а не в общаге
 * (HL2D_GANGLIFE=1: бойцов меньше, не больше двух засевших в доме, нож — последнее дело), сектора улиц (HL2D_SECTORS=1:
 * накал участков на карте, убитый ВС — без жёлтого кода на весь город), работа на месте преступления (HL2D_SCENEWORK=1:
 * таблички, снимки, помощники и лента, осмотр улиц), хитбокс по рисунку
 * (HL2D_HITBOX=1: голова, корпус и ноги, как нарисованы, зона — где прошла пуля), тело по рисунку (HL2D_FOOTPRINT=1:
 * круг тела 15 px вместо 24, для стен — ниже центра), вакханалия красного кода (HL2D_CHAOS=1: перебежчики к повстанцам
 * и при комендантском часе — до внешней точки КПП, солдатами и новобранцами), полёт пули (HL2D_BALLISTICS=1: попадает в того, кто на пути, когда долетела; навылет), смекалка в бою
 * (HL2D_FIELDCRAFT=1: шаг из-за своего, передняя шеренга, второй ствол, приклад), рикошет от брони Легиона (HL2D_RICOCHET=1:
 * обычная пуля с шансом отскакивает от легионера, не ранив), десант с ГЭС (HL2D_AIRLIFT=1: красный код держится 4–5 мин —
 * вертолёты с Легионом и спецназом в речной порт, отбой — улетают), осторожный бой (HL2D_CAREFUL=1: соотношение сил,
 * отход к своим, спасение под прикрытием, патрульные в тылу), звенья (HL2D_FIRETEAMS=1: колонной от угла к углу, ударные
 * звенья красного кода), огонь вслепую сквозь дым (HL2D_BLINDFIRE=1),
 * живые улицы (HL2D_SCENES=1: компании и прохожие вокруг игрока, к окну раздачи — понемногу), оружие с тел (HL2D_SCAVENGE=1), красный код в тылу (HL2D_UPRISING=1: вылазки банд, подполье бьёт в спину) — каждую включает свой
 * флаг SimOptions, features или HL2D_*. game — всё как в игре.
 */
function testFeatures(opts: SimOptions): Partial<WorldFeatures> {
  const env = (k: string) => process.env[`HL2D_${k}`] === '1';
  const f: Partial<WorldFeatures> = opts.game
    ? {}
    : {
        routine: false,
        brawls: false,
        recruiting: false,
        reinforce: false,
        hoods: false,
        hospital: false,
        response: false,
        escortHold: false,
        line: env('LINE'),
        ledger: false,
        needs: false,
        commerce: false,
        rations: false,
        barracks: false,
        earnings: false,
        workshop: false,
        households: false,
        homeMarket: false,
        homeCare: false,
        hotGoods: false,
        pathBudget: env('PATHBUDGET'),
        weight: env('WEIGHT'),
        tempo: env('TEMPO'),
        impact: env('IMPACT'),
        teamwork: env('TEAMWORK'),
        aiCombat: env('AICOMBAT'),
        playerlike: env('PLAYERLIKE'),
        dash: env('DASH'),
        martial: env('MARTIAL'),
        gangLife: env('GANGLIFE'),
        gangWar: env('GANGWAR'),
        sectors: env('SECTORS'),
        hq: env('HQ'),
        sceneWork: env('SCENEWORK'),
        lounge: env('LOUNGE'),
        hitbox: env('HITBOX'),
        footprint: env('FOOTPRINT'),
        chaos: env('CHAOS'),
        ricochet: env('RICOCHET'),
        ballistics: env('BALLISTICS'),
        barrel: env('BARREL'),
        fieldcraft: env('FIELDCRAFT'),
        airlift: env('AIRLIFT'),
        careful: env('CAREFUL'),
        fireteams: env('FIRETEAMS'),
        blindFire: env('BLINDFIRE'),
        scavenge: env('SCAVENGE'),
        crossfire: env('CROSSFIRE'),
        mercy: env('MERCY'),
        rearLine: env('REARLINE'),
        uprising: env('UPRISING'),
        streetScenes: env('SCENES'),
      };
  if (!opts.game) for (const [k, e] of Object.entries(DEEP_ENV)) f[k as keyof typeof DEEP_ENV] = env(e);
  for (const k of ['line', 'ledger', 'needs', 'commerce', 'rations', 'barracks', 'earnings', 'workshop', 'households', 'homeMarket', 'homeCare', 'hotGoods', ...Object.keys(DEEP_ENV)] as (keyof SimOptions & keyof WorldFeatures)[]) {
    const v = opts[k];
    if (v !== undefined) f[k] = v;
  }
  return { ...f, ...opts.features };
}

/**
 * Сгенерированные города по сиду и типам КПП — на файл тестов (каждый файл vitest — свой процесс): генерация ~1,3 с,
 * а почти все тесты берут сид 12345. Каждый makeSim получает свою копию карты (тайлы, зоны, POI, двери) — тесты
 * меняют карту (блоки, двери, дым) и не должны видеть чужие правки. HL2D_NOCACHE=1 — генерировать заново каждый раз.
 */
const cityCache = new Map<string, GameMap>();

function cachedCity(seed: number, types: readonly CheckpointType[] | null, hospital: boolean, bar: boolean, roomy: boolean): GameMap {
  const key = `${seed}:${types ? types.join(',') : 'random'}:${hospital ? 'h' : ''}:${bar ? 'b' : ''}:${roomy ? 'r' : ''}`;
  let src = process.env.HL2D_NOCACHE === '1' ? undefined : cityCache.get(key);
  if (!src) {
    setForcedCheckpointTypes(types);
    setHospitalBuilding(hospital);
    setTavernBuilding(bar);
    setCompactCity(!roomy);
    try {
      src = generateCity(seed);
    } finally {
      setCompactCity(false);
      setForcedCheckpointTypes(null);
      setHospitalBuilding(true);
      setTavernBuilding(true);
    }
    if (process.env.HL2D_NOCACHE === '1') return src;
    // В кэше — нетронутая копия: возвращённую карту тест будет менять.
    src = cloneMap(src);
    cityCache.set(key, src);
  }
  return cloneMap(src);
}

/** Полная копия карты: исходные данные и состояние дверей, решёток и дыма. */
export function cloneMap(m: GameMap): GameMap {
  const c = new GameMap(
    m.width, m.height, m.tileSize, m.tiles.slice(), m.zoneGrid.slice(),
    structuredClone(m.zones), structuredClone(m.pois), m.seed, m.name, m.stats ? structuredClone(m.stats) : null,
  );
  c.doorClosed.set(m.doorClosed);
  c.doorLocked.set(m.doorLocked);
  c.grate.set(m.grate);
  c.smoke.set(m.smoke);
  return c;
}

/**
 * Безголовая симуляция мира (core/World.ts — та же сборка, что в игре; без DOM и отрисовки): карта по сиду (или своя),
 * части мира — по SimOptions (testFeatures). step(dt) — полный тик World.step.
 */
export function makeSim(seedOrMap: number | GameMap, opts: SimOptions = {}) {
  let map: GameMap;
  if (typeof seedOrMap === 'number') {
    const types = opts.checkpoints !== undefined ? opts.checkpoints : process.env.HL2D_CP === 'random' ? null : (['classic'] as const);
    map = cachedCity(seedOrMap, types, opts.hospital ?? process.env.HL2D_HOSPITAL === '1', opts.bar ?? process.env.HL2D_BAR === '1', opts.roomy ?? false);
  } else map = seedOrMap;
  // Общее состояние модулей (номера CID, фразы, укрытия) World сбрасывает сам: тесты файла не зависят друг от друга.
  const world = new World(map, { rng: new Rng(777), features: testFeatures(opts) });
  const { ctx, nav, entities, bus, law, doors, economy, ledger, combat, war, insurgency, labor } = world;
  const log: string[] = [];
  bus.on('log', ({ text }) => log.push(text));
  const step = (dt = 1 / 60) => world.step(dt);
  return { world, map, nav, entities, ctx, step, bus, law, doors, log, economy, ledger, combat, war, insurgency, labor, crime: ctx.crime, scanners: ctx.scanners, roster: ctx.roster, elections: ctx.elections, street: ctx.street, security: ctx.security, cwuHq: ctx.cwuHq, arsenal: ctx.arsenal, prison: ctx.prison, academy: ctx.academy, staffing: ctx.staffing, access: ctx.access, hospital: ctx.hospital, response: ctx.response, pursuit: ctx.pursuit, search: ctx.search, codeSeven: ctx.codeSeven, gangAid: ctx.gangAid, beats: ctx.beats, casework: ctx.casework, suspicion: ctx.suspicion, informants: ctx.informants, underworld: ctx.underworld, surveillance: ctx.surveillance, command: ctx.command, dayPlan: ctx.dayPlan, protests: ctx.protests };
}

/**
 * Город как в игре (core/World.ts со всеми частями): типы КПП по сиду, линия армии, больница, вся экономика, распорядок,
 * драки, набор в академию и переброска из Центра, районы и толпа, медслужба, операции ВС, конвой «за локоть», глубокая
 * симуляция. Без населения — его заселяет вызывающий (spawnPopulation). Для замеров (`npm run bench`, worldstats).
 */
export function makeGameSim(seed: number, features: Partial<WorldFeatures> = {}) {
  return makeSim(seed, { game: true, checkpoints: null, hospital: true, bar: true, roomy: process.env.HL2D_COMPACT !== '1', features });
}
