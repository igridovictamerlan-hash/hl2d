import { Wardrobe } from '../src/systems/Wardrobe';
import { resetCids } from '../src/entities/factory';
import { resetPhrases } from '../src/systems/phrases';
import { generateCity, setHospitalBuilding } from '../src/world/generator/CityGenerator';
import { setForcedCheckpointTypes } from '../src/world/generator/checkpoints';
import type { CheckpointType } from '../src/config/generator';
import { NavGrid } from '../src/world/NavGrid';
import { EntityManager } from '../src/entities/EntityManager';
import { PathService } from '../src/ai/PathService';
import { AnchorBfs } from '../src/ai/yieldSearch';
import type { AiContext } from '../src/ai/AiContext';
import { Rng } from '../src/core/rng';
import { EventBus } from '../src/core/EventBus';
import { updateNpcs } from '../src/ai/NpcController';
import { stepPhysics } from '../src/entities/physics';
import { DoorSystem } from '../src/systems/DoorSystem';
import { LawSystem } from '../src/systems/LawSystem';
import { GameMap } from '../src/world/GameMap';
import { EconomySystem } from '../src/systems/EconomySystem';
import { Ledger } from '../src/systems/Ledger';
import { Needs } from '../src/systems/Needs';
import { Commerce } from '../src/systems/Commerce';
import { Rations } from '../src/systems/Rations';
import { Barracks } from '../src/systems/Barracks';
import { CombatSystem } from '../src/systems/CombatSystem';
import { WarSystem } from '../src/systems/WarSystem';
import { UndergroundSystem } from '../src/systems/UndergroundSystem';
import { InsurgencySystem } from '../src/systems/InsurgencySystem';
import { LaborSystem } from '../src/systems/LaborSystem';
import { CrimeSystem } from '../src/systems/CrimeSystem';
import { ScannerSystem } from '../src/systems/ScannerSystem';
import { RosterSystem } from '../src/systems/Roster';
import { ElectionSystem } from '../src/systems/ElectionSystem';
import { FamilySystem } from '../src/systems/Families';
import { SecuritySystem } from '../src/systems/Security';
import { CwuHqSystem } from '../src/systems/CwuHq';
import { ArsenalSystem } from '../src/systems/Arsenal';
import { PrisonSystem } from '../src/systems/Prison';
import { StreetShops } from '../src/systems/StreetShops';
import { PortSystem } from '../src/systems/Port';
import { SupplySystem } from '../src/systems/Supply';
import { Housing } from '../src/systems/Housing';
import { Fence } from '../src/systems/Fence';
import { Routine } from '../src/systems/Routine';
import { Errands } from '../src/systems/Errands';
import { Brawls } from '../src/systems/Brawls';
import { GangSystem } from '../src/systems/Gangs';
import { StreetLifeSystem } from '../src/systems/StreetLife';
import { AcademySystem } from '../src/systems/Academy';
import { HospitalSystem } from '../src/systems/Hospital';
import { Response } from '../src/systems/Response';
import { Staffing } from '../src/systems/Staffing';
import { Access } from '../src/systems/Access';
import { Locks } from '../src/systems/Locks';
import { Senses } from '../src/systems/Senses';
import { Suspects } from '../src/systems/Suspects';
import { Escalation } from '../src/systems/Escalation';
import { Memorials } from '../src/systems/Memorials';
import { Radio } from '../src/systems/Radio';
import { Talk } from '../src/systems/Talk';
import { Relations } from '../src/systems/Relations';
import { Neighborhoods } from '../src/systems/Neighborhoods';
import { CrowdMap } from '../src/systems/Crowd';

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
}

/**
 * Сгенерированные города по сиду и типам КПП — на файл тестов (каждый файл vitest — свой процесс): генерация ~1,3 с,
 * а почти все тесты берут сид 12345. Каждый makeSim получает свою копию карты (тайлы, зоны, POI, двери) — тесты
 * меняют карту (блоки, двери, дым) и не должны видеть чужие правки. HL2D_NOCACHE=1 — генерировать заново каждый раз.
 */
const cityCache = new Map<string, GameMap>();

function cachedCity(seed: number, types: readonly CheckpointType[] | null, hospital: boolean): GameMap {
  const key = `${seed}:${types ? types.join(',') : 'random'}:${hospital ? 'h' : ''}`;
  let src = process.env.HL2D_NOCACHE === '1' ? undefined : cityCache.get(key);
  if (!src) {
    setForcedCheckpointTypes(types);
    setHospitalBuilding(hospital);
    try {
      src = generateCity(seed);
    } finally {
      setForcedCheckpointTypes(null);
      setHospitalBuilding(true);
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

/** Безголовая симуляция мира: карта + NPC + двери + закон + физика, без DOM и отрисовки. */
export function makeSim(seedOrMap: number | GameMap, opts: SimOptions = {}) {
  // Номера CID — общий набор модуля: без сброса случайность теста зависит от предыдущих тестов.
  resetCids();
  resetPhrases();
  let map: GameMap;
  if (typeof seedOrMap === 'number') {
    const types = opts.checkpoints !== undefined ? opts.checkpoints : process.env.HL2D_CP === 'random' ? null : (['classic'] as const);
    map = cachedCity(seedOrMap, types, opts.hospital ?? process.env.HL2D_HOSPITAL === '1');
  } else map = seedOrMap;
  const nav = new NavGrid(map);
  const entities = new EntityManager();
  const bus = new EventBus();
  const rng = new Rng(777);
  const doors = new DoorSystem(map, nav);
  // Счета: учёт идёт всегда (сумма токенов сходится), но в тестах прежнего поведения у казны и фонда ТС нет дна,
  // нет дотаций, инкассации и оплаты привоза (opts.ledger — включить, как в игре).
  const ledger = new Ledger(entities, bus);
  ledger.enabled = !!opts.ledger;
  const law = new LawSystem(map, nav, doors, entities, bus, rng, ledger);
  const log: string[] = [];
  bus.on('log', ({ text }) => log.push(text));
  const economy = new EconomySystem(map, entities, bus, rng, ledger);
  const combat = new CombatSystem(map, entities, bus, rng, law);
  const ctx: AiContext = {
    map,
    nav,
    paths: new PathService(map, nav),
    bfs: new AnchorBfs(nav),
    entities,
    rng,
    player: null,
    time: 0,
    law,
    doors,
    bus,
    economy,
    ledger,
    combat,
    underground: new UndergroundSystem(map, nav, entities),
    war: null as unknown as WarSystem,
    insurgency: null as unknown as InsurgencySystem,
    labor: null as unknown as LaborSystem,
    crime: null as unknown as CrimeSystem,
    scanners: null as unknown as ScannerSystem,
    roster: null as unknown as RosterSystem,
    elections: null as unknown as ElectionSystem,
    street: null as unknown as StreetLifeSystem,
    families: null as unknown as FamilySystem,
    security: null as unknown as SecuritySystem,
    cwuHq: null as unknown as CwuHqSystem,
    arsenal: null as unknown as ArsenalSystem,
    prison: null as unknown as PrisonSystem,
    shops: null as unknown as StreetShops,
    port: null,
    supply: null as unknown as SupplySystem,
    housing: null as unknown as Housing,
      fence: null as unknown as Fence,
      gangs: null as unknown as GangSystem,
      routine: null as unknown as Routine,
      errands: null as unknown as Errands,
      brawls: null as unknown as Brawls,
      academy: null as unknown as AcademySystem,
      staffing: null as unknown as Staffing,
      access: null as unknown as Access,
      radio: null as unknown as Radio,
      talk: null as unknown as Talk,
      relations: null as unknown as Relations,
      senses: null as unknown as Senses,
      suspects: null as unknown as Suspects,
      escalation: null as unknown as Escalation,
      memorials: null as unknown as Memorials,
      hoods: null as unknown as Neighborhoods,
      crowd: null as unknown as CrowdMap,
  };
  // Распорядок дня в тестах выключен (иначе ночью город спит) — у него свой тест.
  ctx.routine = new Routine(ctx, false);
  ctx.errands = new Errands(ctx);
  const war = new WarSystem(ctx);
  ctx.war = war;
  war.command.lineEnabled = opts.line ?? process.env.HL2D_LINE === '1';
  const insurgency = new InsurgencySystem(ctx);
  ctx.insurgency = insurgency;
  const labor = new LaborSystem(ctx);
  ctx.labor = labor;
  const crime = new CrimeSystem(ctx);
  ctx.crime = crime;
  const scanners = new ScannerSystem(ctx);
  ctx.scanners = scanners;
  const roster = new RosterSystem(ctx);
  ctx.roster = roster;
  const elections = new ElectionSystem(ctx);
  ctx.elections = elections;
  const street = new StreetLifeSystem(ctx);
  ctx.street = street;
  ctx.families = new FamilySystem(ctx);
  const security = new SecuritySystem(ctx);
  ctx.security = security;
  const cwuHq = new CwuHqSystem(ctx);
  ctx.cwuHq = cwuHq;
  const arsenal = new ArsenalSystem(ctx);
  ctx.arsenal = arsenal;
  const prison = new PrisonSystem(ctx);
  ctx.prison = prison;
  ctx.shops = new StreetShops(ctx);
  ctx.port = new PortSystem(map, map.seed);
  ctx.supply = new SupplySystem(ctx);
  ledger.blocked = () => !!ctx.supply.blockade;
  ctx.housing = new Housing(ctx);
  ctx.wardrobe = new Wardrobe(ctx);
  ctx.fence = new Fence(ctx);
  ctx.gangs = new GangSystem(ctx);
  ctx.brawls = new Brawls(ctx);
  ctx.staffing = new Staffing(ctx);
  ctx.academy = new AcademySystem(ctx);
  // Набор в академию в тестах выключен (свой тест) — иначе лоялисты уходят учиться.
  ctx.academy.recruiting = false;
  // Медслужба и больница (эвакуация лежащих, умный отход раненых ВС) в тестах выключены — старые тесты выверены на
  // прежнем бое; свой тест — tests/hospital.test.ts.
  ctx.hospital = new HospitalSystem(ctx);
  ctx.hospital.enabled = false;
  // Операции ВС (оцепление, засевшие, группы реагирования, бандиты из укрытий) — тоже выключены; свой тест —
  // tests/response.test.ts.
  ctx.response = new Response(ctx);
  ctx.response.enabled = false;
  ctx.access = new Access(ctx);
  ctx.locks = new Locks(ctx);
  doors.locks = ctx.locks;
  ctx.talk = new Talk(ctx);
  ctx.relations = new Relations(ctx);
  ctx.radio = new Radio(ctx);
  ctx.suspects = new Suspects(ctx);
  ctx.escalation = new Escalation(ctx);
  ctx.memorials = new Memorials(ctx);
  // Районная жизнь и карта толпы — как распорядок дня: в тестах выключены (свои тесты включают).
  ctx.hoods = new Neighborhoods(ctx);
  ctx.hoods.enabled = false;
  ctx.crowd = new CrowdMap(ctx);
  ctx.crowd.enabled = false;
  ctx.senses = new Senses(ctx);
  ctx.needs = new Needs(ctx);
  ctx.needs.enabled = !!opts.needs;
  ctx.commerce = new Commerce(ctx);
  ctx.commerce.enabled = !!opts.commerce;
  ctx.rations = new Rations(ctx);
  ctx.rations.enabled = !!opts.rations;
  ctx.barracks = new Barracks(ctx);
  ctx.barracks.enabled = !!opts.barracks;
  // Случайные драки в тестах выключены (свой тест) — удары и братва работают.
  ctx.brawls.enabled = false;
  economy.onEmpty = () => labor.noticeEmpty();
  // Раздача — только днём, как в игре (Game): при выключенном распорядке (почти все тесты) rationsHours() — всегда да.
  const warPause = economy.paused;
  economy.paused = () => warPause() || !ctx.routine.rationsHours();
  // Конвой «за локоть» в тестах выключен: задержанный идёт следом, как прежде (свой тест — tests/response.test.ts).
  law.escortHold = false;
  law.curfewCheck = (c) => war.curfewViolation(c);
  law.panicking = (c) => c.panicUntil > law.now;
  law.trespass = (c) => ctx.access.trespassing(c);
  law.merit = (c, pts) => ctx.staffing.merit(c, pts);
  law.charge = (c) => ctx.suspects?.charge(c) ?? null;
  law.zoneCurfew = (c) => ctx.escalation?.curfewViolation(c) ?? false;
  law.closeCase = (c) => ctx.suspects?.close(c);
  const step = (dt = 1 / 60) => {
    ctx.time += dt;
    updateNpcs(ctx, dt);
    ctx.locks?.update(dt);
    doors.update(entities, dt);
    stepPhysics(entities, map, dt);
    ctx.access.update();
    law.update(dt, null);
    economy.update(dt);
    ledger.update(dt);
    ctx.needs!.update(dt);
    ctx.commerce!.update(dt);
    ctx.rations!.update(dt);
    combat.update(dt);
    ctx.senses!.update(dt);
    war.update(dt);
    insurgency.update(dt);
    labor.update(dt);
    scanners.update(dt);
    roster.update(dt);
    elections.update(dt);
    street.update(dt);
    security.update(dt);
    cwuHq.update(dt);
    ctx.shops.update();
    ctx.supply.update(dt);
    ctx.port?.update(dt);
    ctx.gangs.update(dt);
    ctx.brawls.update(dt);
    arsenal.update(dt);
    prison.update();
    ctx.staffing.update();
    ctx.academy.update(dt);
    ctx.hospital!.update(dt);
    ctx.response!.update(dt);
    ctx.radio.update(dt);
    ctx.talk.update();
    ctx.relations.update(dt);
    ctx.suspects!.update();
    ctx.escalation!.update(dt);
    ctx.memorials.update();
    ctx.crowd.update(dt);
  };
  return { map, nav, entities, ctx, step, bus, law, doors, log, economy, ledger, combat, war, insurgency, labor, crime, scanners, roster, elections, street, security, cwuHq, arsenal, prison, academy: ctx.academy, staffing: ctx.staffing, access: ctx.access, hospital: ctx.hospital, response: ctx.response };
}
