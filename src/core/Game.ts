/** Описание системы — docs/architecture.md. */
import { GAME } from '../config/game';
import { IMPACT } from '../config/impact';
import { isPixelStyle, loadPawnStyle, setPawnStyle } from '../entities/pixel/pawnStyle';
import { EventBus } from './EventBus';
import { Camera, snapView, type View } from './Camera';
import { Input } from './Input';
import { TouchControls } from '../ui/TouchControls';
import { GameLoop } from './GameLoop';
import { World } from './World';
import { Rng, randomSeed } from './rng';
import { PlayerController } from './PlayerController';
import { RENDER } from '../config/render';
import { FACADES } from '../config/facades';
import { SUPPRESS } from '../config/tactics';
import { VISION } from '../config/vision';
import { CAMERA } from '../config/camera';
import { DASH } from '../config/dash';
import { CHARACTER } from '../config/entities';
import { FACTIONS, CP_DIVISIONS, rankOf, type FactionId, cpGroup, cpUnit, rebelUnitOf, CP_UNIT } from '../config/factions';
import { hasLoyalty, loyaltyTier } from '../systems/Loyalty';
import { displayName } from '../entities/cover';
import { loadPlateMode, plateClear, plateMode, setPlateMode } from '../entities/NamePlates';
import { PLATE_MODES, type PlateMode } from '../config/plates';
import type { IdCardInfo } from '../ui/GameMenu';
import type { GameMap, Level } from '../world/GameMap';
import { NavGrid } from '../world/NavGrid';
import type { Poi } from '../world/GameMap';
import { MapRenderer } from '../world/MapRenderer';
import { RoofLayer } from '../world/RoofLayer';
import { joinWindows } from '../world/facadeWindows';
import { InteriorLayer } from '../world/interior/InteriorLayer';
import { FogRenderer, type FogMemory } from '../world/FogRenderer';
import { markSeen, emptyBox, type DirtyBox } from '../world/explored';
import { VisibilityPolygon, canSeeCircle } from '../world/visibility';
import { generateCity } from '../world/generator/CityGenerator';
import { EntityManager } from '../entities/EntityManager';
import type { Character } from '../entities/Character';
import { createCharacter, nameFor, randomName } from '../entities/factory';
import type { PawnLook } from '../entities/PawnRenderer';
import { EntityRenderer } from '../entities/EntityRenderer';
import { WeaponWheel } from '../ui/WeaponWheel';
import { HUD } from '../config/hud';
import { MELEE } from '../config/melee';
import { resetMelee } from '../entities/meleeState';
import { FIRST_STEPS } from '../config/firstSteps';
import { ENTRY_ARRIVAL, ENTRY_SHIFT } from '../config/entryWork';
import { GANG_ENTRY } from '../config/gangEntry';
import { RUN_WARN } from '../config/hints';
import { FirstSteps, parseSteps, type StepsSave } from '../systems/FirstSteps';
import { HeatMeter } from '../systems/HeatMeter';
import type { NoticeBoard } from '../systems/StreetLife';
import { UseTag } from '../world/UseTag';
import { drawOpening } from '../world/OpeningTag';
import { runWarning } from './useHint';
import { MINIMAP } from '../config/minimap';
import { Particles } from '../world/Particles';
import { Gore } from '../world/Gore';
import { SquadArena } from '../systems/SquadArena';
import { ARENA, type ArenaSide } from '../config/arena';
import { AimRenderer } from '../entities/AimRenderer';
import type { AiContext } from '../ai/AiContext';
import { ZoneSystem } from '../systems/ZoneSystem';
import { DoorSystem, type DoorGroup } from '../systems/DoorSystem';
import { DoorSwing } from '../world/DoorSwing';
import { DoorRenderer } from '../world/DoorRenderer';
import { DOOR_LOOK } from '../config/doorLook';
import { ironDoor } from '../audio/acoustics';
import { Flashlights } from '../entities/flashlights';
import type { Torch } from '../systems/SceneWork';
import { LawSystem } from '../systems/LawSystem';
import { spawnPopulation, roleSpawn, poiWorld, equipKit, cpKit, workplaceOf } from '../systems/Population';
import { EconomySystem } from '../systems/EconomySystem';
import { CombatSystem } from '../systems/CombatSystem';
import { WarSystem, type AlertCode } from '../systems/WarSystem';
import { InsurgencySystem } from '../systems/InsurgencySystem';
import { LaborSystem } from '../systems/LaborSystem';
import { roleHp } from '../systems/Roster';
import { ArsenalSystem } from '../systems/Arsenal';
import { PrisonSystem } from '../systems/Prison';
import { Response } from '../systems/Response';
import { RESPONSE } from '../config/response';
import { Search } from '../systems/Search';
import { type Transmission } from '../systems/Radio';
import { Suspects } from '../systems/Suspects';
import { Escalation } from '../systems/Escalation';
import type { Sectors } from '../systems/Sectors';
import type { Headquarters } from '../systems/Headquarters';
import { type PersonInfo, type SocialSave } from '../systems/Relations';
import { serviceHint } from '../systems/Staffing';
import { type StreetShop } from '../systems/StreetShops';
import { Housing } from '../systems/Housing';
import { Fence } from '../systems/Fence';
import { GangSystem } from '../systems/Gangs';
import { PortRenderer } from '../world/PortRenderer';
import { PortSystem } from '../systems/Port';
import { ArsenalRenderer } from '../world/ArsenalRenderer';
import { HelicopterRenderer } from '../world/HelicopterRenderer';
import { PrisonRenderer } from '../world/PrisonRenderer';
import { DugoutRenderer } from '../world/DugoutRenderer';
import { AcademyRenderer } from '../world/AcademyRenderer';
import { PrecinctView } from '../world/PrecinctView';
import { EntryView } from '../world/EntryView';
import { StreetSceneView } from '../world/StreetSceneView';
import { Critters } from '../world/Critters';
import { HospitalRenderer } from '../world/HospitalRenderer';
import { furnishMap } from '../world/furnish';
import { Supports, homeSupports } from '../world/supports';
import { FurnitureLayer } from '../world/FurnitureRenderer';
import { ChatSystem } from '../systems/ChatSystem';
import { LOYALTY } from '../config/loyalty';
import { SAVE } from '../config/save';
import { POPULATION, LOD, type PopulationLevelId } from '../config/population';
import { AI } from '../config/ai';
import { capturePlayer, parseSave, applyToPlayer, decodeBits, type SaveData } from '../systems/SaveGame';
import { EffectsRenderer } from '../world/EffectsRenderer';
import { SceneView } from '../world/SceneView';
import { GroundView } from '../world/GroundView';
import { HOUSEHOLDS } from '../config/households';
import { HOMELESS_PLAYER } from '../config/homeMarket';
import { HomeView } from '../world/HomeView';
import { NookView } from '../world/NookView';
import type { NearbyItem, NearbySource } from '../systems/GroundItems';
import { CordonView } from '../world/CordonView';
import { lerp } from './math';
import { TavernRenderer, drunkSway } from '../world/TavernRenderer';
import type { JobMark } from '../systems/TavernJobs';
import { StreetProps } from '../world/StreetProps';
import { Weather, weatherLabel, type WeatherState } from '../world/weather';
import { WeatherRenderer } from '../world/WeatherRenderer';
import { WEATHER } from '../config/weather';
import { ECONOMY } from '../config/economy';
import type { DivisionId } from '../config/factions';
import { PROFESSIONS, DEFAULT_PROFESSION, type ProfessionId } from '../config/professions';
import { ITEMS, type ItemId, type WeaponId, type GrenadeId, type GearId, type GearSlot } from '../config/items';
import { wear, takeOff, issueKit, issueUniform } from '../systems/Gear';
import { REBEL_KITS } from '../config/uniforms';
import { T } from '../world/tiles';
import { UI } from '../ui/UI';
import { FaultScreen } from '../ui/FaultScreen';
import type { CheckChoice } from '../ui/CheckPanel';
import type { ReviewView } from '../systems/PlayerOfficer';
import { DebugOverlay } from '../ui/DebugOverlay';
import { Lighting, clockText, dayFraction } from '../world/Lighting';
import { Ambience } from '../world/Ambience';
import { ATMOSPHERE, COZY, LIGHTING } from '../config/lighting';
import { WORLD } from '../config/world';
import { RayScene, type RayInput } from '../world/rays/RayScene';
import { effective, parseAtmo, raysRevived, serializeAtmo, simplify, type AtmoEffective, type AtmoSettings } from '../world/atmosphere';
import { sunAlpha, sunOffset, sunPhase, sunTint } from '../world/shadows';
import { orgCrimes, orgOrder, orgStaff, orgSummary, orgWanted } from '../systems/CpOrg';
import { ORG } from '../config/org';
import { issuePassport } from '../systems/Passports';
import type { OrgSource } from '../ui/OrgPanel';

export interface GameOptions {
  /** Граждан ровно столько (?npcs=); null — по уровню населения из настроек (config/population.ts). */
  npcs: number | null;
  /** Крыши и фасады над домами (?roofs=0 — без них, план этажа виден весь). */
  roofs?: boolean;
}

/**
 * Корневой объект: владеет картой, сущностями, системами и циклом.
 * Порядок тика: ввод игрока → ИИ NPC (+ очередь A*) → двери → физика → закон →
 * видимость (туман войны) → камера → зоны → UI.
 */
export class Game {
  readonly bus = new EventBus();
  readonly camera = new Camera();
  readonly input: Input;
  /** Сенсорное управление (телефон): стики и кнопки поверх холста. */
  readonly touch: TouchControls;
  readonly entities = new EntityManager();
  readonly loop: GameLoop;
  readonly debug = new DebugOverlay();
  readonly ui: UI;
  map!: GameMap;
  nav!: NavGrid;
  player!: Character;
  doors!: DoorSystem;
  /** Насколько дверь распахнута на картинке, 0..1 (world/DoorSwing.ts). */
  private doorOpen: (g: DoorGroup) => number = (g) => (g.closed ? 0 : 1);
  /** Фонарики в руках (entities/flashlights.ts). */
  readonly flashlights = new Flashlights();
  law!: LawSystem;
  economy!: EconomySystem;
  /** Жильё (для карты: свой дом игрока). */
  get camp(): { x: number; y: number } | null {
    return this.ai.homeMarket?.place ?? null;
  }

  get robbed(): boolean {
    return this.ai.hotGoods?.robbed(this.player) ?? false;
  }

  get housing(): Housing {
    return this.ai.housing;
  }

  /** Банды и барыга (для карты). */
  get gangs(): GangSystem {
    return this.ai.gangs;
  }

  get prison(): PrisonSystem | null {
    return this.ai?.prison ?? null;
  }

  get fence(): Fence {
    return this.ai.fence;
  }

  /** Операции ВС (для карты: оцепления, засевшие, группы реагирования — видят ВС). */
  get response(): Response | null {
    return this.ai?.response?.enabled ? this.ai.response : null;
  }
  /** Поиск и перекрытие (силовикам на карте). */
  get search(): Search | null {
    return this.ai?.search?.enabled ? this.ai.search : null;
  }
  /** Сектора улиц (цвет участков на карте — всем). */
  get sectors(): Sectors | null {
    return this.ai?.sectors?.enabled ? this.ai.sectors : null;
  }
  /** Штаб розыска: закрытые районы, посты и офицеры (на карту). */
  get hq(): Headquarters | null {
    return this.ai?.hq?.enabled ? this.ai.hq : null;
  }
  combat!: CombatSystem;
  war!: WarSystem;
  insurgency!: InsurgencySystem;
  labor!: LaborSystem;
  private chat!: ChatSystem;
  private ai!: AiContext;
  /** Мир логики текущей карты: системы и тик (core/World.ts). */
  private world!: World;
  private mapRenderer!: MapRenderer;
  /** Крыши и фасады над домами (вид ¾), дом игрока — в разрезе. */
  roofs!: RoofLayer;
  /** Дома вокруг игрока уже построены в кэш крыш (после смены карты — заново). */
  private roofsWarm = false;
  /** Мебель (дома, казарма, канцелярия, комната OTA) — точки интереса карты. */
  /** Деревья садов (POI) и обстановка комнат (furnishMap). */
  private trees: Poi[] = [];
  private fountains: readonly Poi[] = [];
  /** Фонари-столбы, деревья и вода фонтана (вид ¾, пиксель-арт). */
  private readonly streetProps = new StreetProps();
  /**
   * Погода (world/weather.ts): дождь, мокрота, облачность, туман, молнии — по игровому времени; сид — свой на запуск
   * (небо не повторяется), × сид карты. force — подмена для отладки. Рисует WeatherRenderer.
   */
  readonly weather = new Weather();
  private readonly weatherSeed = randomSeed();
  private readonly weatherView = new WeatherRenderer();
  private furnishings: FurnitureLayer | null = null;
  /** Дома изнутри: белый макет, синька невиданного, мебель перед людьми. */
  private interiors!: InteriorLayer;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly entityRenderer = new EntityRenderer();
  /** Колесо оружия (зажать Q). */
  private readonly wheel = new WeaponWheel();
  private readonly fog = new FogRenderer();
  private readonly effects = new EffectsRenderer();
  private readonly sceneView = new SceneView();
  private readonly groundView = new GroundView();
  private readonly nookView = new NookView();
  private readonly homeView = new HomeView();
  private readonly cordonView = new CordonView();
  private readonly tavernView = new TavernRenderer();
  /** Свет и время суток, дымок из труб, пылинки, зерно (только картинка). */
  private readonly lighting = new Lighting();
  /** Трассировка лучей на видеокарте; на встроенной или без WebGL2 — свет считает lighting. */
  private readonly rays = new RayScene(WORLD.tileSize);
  private readonly ambience = new Ambience();
  /** Настройки атмосферы (меню «Атмосфера: свет и сутки») и что из них рисуется на деле. */
  private atmo: AtmoSettings = parseAtmo(null);
  private fx: AtmoEffective = effective(this.atmo);
  /**
   * Цвет тумана войны по времени суток (строки — когда стемнело на шаг): где бывал (fogStyle) и где не был ни разу
   * (fogUnknown — цвет, fogUnknownAlpha — сколько он добавляет поверх «бывал»).
   */
  private fogKey = -1;
  private fogStyle = '';
  private fogUnknown = '';
  private fogUnknownAlpha = 0;
  /**
   * Память тумана: карта города по тайлу на пиксель (непрозрачно — не виденное) из MapView.explored (тот же массив —
   * сохраняется с игрой); пикселы — ImageData, на холст — только рамка новых тайлов.
   */
  private fogMemo: { src: Uint8Array; canvas: HTMLCanvasElement; img: ImageData; memory: FogMemory } | null = null;
  private readonly fogDirty: DirtyBox = emptyBox({ x0: 0, y0: 0, x1: 0, y1: 0 });
  /** Где и когда (время боя) последний раз отмечали увиденное. */
  private readonly seenAt = { x: NaN, y: NaN, t: -1e9 };
  private readonly arsenalView = new ArsenalRenderer();
  /** Вертолёты десанта с ГЭС (systems/Airlift). */
  private readonly heliView = new HelicopterRenderer();
  private readonly portView = new PortRenderer();
  /** Баржи речного порта (картинка). */
  port!: PortSystem;
  private readonly prisonView = new PrisonRenderer();
  private readonly dugoutView = new DugoutRenderer();
  private readonly academyView = new AcademyRenderer();
  /** Плац и площадка Управы: разметка, снаряды, груши, баррикады (docs/precinct.md). */
  private readonly precinctView = new PrecinctView();
  private readonly entryView = new EntryView();
  private readonly streetView = new StreetSceneView(Date.now() & 0xffff);
  private readonly critters = new Critters((Date.now() >> 3) & 0xffff);
  private readonly hospitalView = new HospitalRenderer();
  private readonly aim = new AimRenderer();
  /** Частицы боя, тряска экрана, маркер попадания (только отрисовка). */
  private readonly particles = new Particles();
  private readonly gore = new Gore();
  /** Бетонные блоки, поставленные игроком-GRID (самый старый убирается). */
  private placedBarriers: number[] = [];
  private readonly sight = new VisibilityPolygon(VISION.rays);
  private readonly zones: ZoneSystem;
  private readonly playerCtl: PlayerController;
  private rng = new Rng(randomSeed());
  private vignette: CanvasGradient | null = null;
  /** Тёмные края под огнём и красные — при тяжёлом ранении (градиенты один раз на размер экрана). */
  private pressVignette: CanvasGradient | null = null;
  private downVignette: CanvasGradient | null = null;
  /** Выбранная роль игрока (сохраняется при смене карты). */
  private role: { faction: FactionId; rank: number; division: DivisionId | null; profession?: ProfessionId | null } | null = null;
  /** Гражданское имя игрока (для ролей без позывного). */
  private civilName = '';
  time = 0;
  /** Сохранение, которое применить после генерации карты (продолжение игры). */
  private pendingSave: SaveData | null = null;
  private saveTimer: number = SAVE.interval;
  paused = false;
  /** Уровень, на котором игрок (для камеры и тумана). */
  private level: Level = 'city';

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly uiRoot: HTMLElement,
    private readonly opts: GameOptions,
  ) {
    // Атмосфера (свет и сутки, свечение, облака, тени, дымок, плёнка) — как настроил игрок в прошлый раз.
    this.atmo = this.loadAtmo();
    this.applyAtmo(false);
    this.popLevel = Game.loadPopulation();
    loadPawnStyle();
    loadPlateMode();
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.input = new Input(canvas);
    this.zones = new ZoneSystem(this.bus);
    this.ui = new UI(uiRoot, this.bus, this);
    this.playerCtl = new PlayerController(this.input, this.camera, this.bus, {
      openRoleMenu: () => this.ui.roles.open(false),
      menuOpen: () => this.ui.roles.isOpen,
      openShop: (kind, street) => this.ui.shop.open(kind, street ?? null),
      tavernPanel: () => (this.ui.entry.isOpen ? this.ui.entry : this.ui.home.isOpen ? this.ui.home : this.ui.gang.isOpen ? this.ui.gang : this.ui.hq.isOpen ? this.ui.hq : this.ui.jobs.isOpen ? this.ui.jobs : this.ui.bar.isOpen ? this.ui.bar : null),
      openTavern: (kind) => {
        this.ui.jobs.close();
        this.ui.bar.open(kind, this.ai.tavern, this.player);
      },
      openEntry: () => {
        // За окном виден весь двор: помещения КПП — уже не «синька».
        if (this.atDesk) this.seeEntry();
        this.ui.entry.open(this.ai.entry, this.player);
      },
      openJob: (kind) => {
        if (kind === 'hands' && this.ui.jobs.isOpen) return this.ui.jobs.close();
        this.ui.bar.close();
        this.ui.jobs.open(kind, this.ai.jobs, this.ai.hands, this.player);
      },
      openHq: () => {
        this.ui.bar.close();
        this.ui.jobs.close();
        this.ui.home.close();
        this.ui.hq.open(this.ai.cwuHq, this.ai.workshop, this.player);
      },
      openGang: (boss) => {
        this.ui.bar.close();
        this.ui.jobs.close();
        this.ui.gang.open(boss, this.ai.gangs.player, this.player);
      },
      openHome: () => {
        this.ui.hq.close();
        this.ui.home.open(this.ai.homeMarket, this.player);
      },
      toggleInventory: () => this.ui.inventory.toggle(),
      openLoot: () => this.ui.inventory.toggle(),
      placeBarrier: () => this.placeBarrier(),
      checkPanelTarget: () => this.ui.check.target,
      closeCheckPanel: (c) => this.ui.check.choose(c),
      openCodePanel: () => this.ui.code.open(),
      codePanelOpen: () => this.ui.code.isOpen,
      chooseCode: (c) => this.ui.code.choose(c),
      closeCodePanel: () => this.ui.code.close(),
      wheel: this.wheel,
      setSlow: (on) => {
        this.wheelSlow = on;
        this.applyTimeScale();
      },
      setMarker: (x, y) => (this.ui.mapView.marker = { x, y, level: 'city' }),
    });
    this.touch = new TouchControls(uiRoot, {
      input: this.input,
      camera: this.camera,
      canvas,
      wheelOpen: () => this.wheel.open,
      escape: () => this.escape(),
      openChat: () => {
        if (this.ui.chat.isOpen || this.ui.roles.isOpen || this.ui.menu.isOpen) return;
        this.input.releaseAll();
        this.ui.chat.open('');
      },
      busy: () => this.ui.menu.isOpen || this.ui.roles.isOpen || this.ui.inventory.isOpen || this.ui.contacts.isOpen || this.ui.org.isOpen || this.ui.mapView.bigOpen || this.ui.shop.isOpen || this.ui.bar.isOpen || this.ui.entry.isOpen || this.ui.jobs.isOpen || this.ui.chat.isOpen,
      playing: () => !this.ui.menu.isOpen && !this.ui.roles.isOpen,
    });
    this.loop = new GameLoop(
      (dt, last) => {
        const t0 = performance.now();
        this.update(dt, last);
        this.adaptLod(this.aheadMs + performance.now() - t0);
        this.aheadMs = 0;
      },
      (a) => {
        this.render(a);
        // Интерфейс — в самом кадре, а не в паузе: правка страницы без заказанного кадра занимает браузеру пустой кадр (16,7 мс), и
        // следующий кадр игры ждёт его конца.
        if (this.rest === 'hud') this.finishRest(-1);
      },
      (until) => {
        if (this.paused || this.ui.menu.isOpen || this.restartPending) return false;
        const t0 = performance.now();
        const more = this.finishRest(until);
        this.aheadMs += performance.now() - t0;
        return more;
      },
    );
    this.loop.maxFps = Game.loadFps();
    this.loadZoom();
    this.loop.onError = (e) => this.fault(e);
    this.loop.onGiveUp = (e) => this.halt(e);
    window.addEventListener('resize', () => this.resize());
    // Мебель внесли или вынесли (systems/Furnishings): пол под ней, тени и макет дома — заново.
    this.bus.on('furnished', (q) => {
      if (!this.mapRenderer || !this.interiors) return;
      this.mapRenderer.furnished(q);
      for (let y = q.y; y < q.y + q.h; y++) for (let x = q.x; x < q.x + q.w; x++) this.rays.refresh(x, y);
      this.interiors.redo((q.x + q.w / 2) * this.map.tileSize, (q.y + q.h / 2) * this.map.tileSize);
    });
    // Шлагбаум, машина на въездном КПП: клетки сменились — карта и лучи заново.
    this.bus.on('map:tiles', ({ x0, y0, x1, y1 }) => {
      if (!this.mapRenderer) return;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        this.mapRenderer.refresh(x, y);
        this.rays.refresh(x, y);
      }
    });
    // Надзор вызвал игрока из силового блока на происшествие — метка на карте.
    this.bus.on('radio:call', ({ x, y }) => {
      this.ui.mapView.marker = { x, y, level: 'city' };
    });
    // Игрок избран Комендантом — новая роль (сохраняется).
    this.bus.on('elected', ({ who }) => {
      if (who !== this.player) return;
      this.role = { faction: 'admin', rank: 0, division: null, profession: null };
      this.save();
    });
    // Победа восстания (Управа взят, Комендант мёртв): через паузу — новый город, роль прежняя.
    // Перезапуск — в начале следующего тика, не посреди обновления систем.
    this.bus.on('restart', () => {
      this.restartPending = true;
    });
    // Игрок примкнул к повстанцам у прорванного КПП — новая роль (сохраняется).
    this.bus.on('defected', ({ who }) => {
      if (who !== this.player) return;
      this.role = { faction: 'rebel', rank: 0, division: null, profession: 'rebel_soldier' };
      this.bus.emit('announce', { text: 'Вы примкнули к сопротивлению' });
      this.save();
    });
    // Служба ВС: повышение (Staffing), зачисление в академию и присяга (Academy) — роль игрока следом.
    this.bus.on('promoted', ({ rank, post }) => {
      if (!this.role || this.role.faction !== 'cp') return;
      this.role = { ...this.role, rank, division: cpGroup(rank) };
      this.bus.emit('announce', { text: `Приказ: вы — ${cpUnit(rank).short}` });
      this.bus.emit('log', { text: `Повышение: ${cpUnit(rank).name} — ${post}.`, kind: 'system' });
      this.save();
    });
    this.bus.on('enlisted', ({ who }) => {
      if (who !== this.player) return;
      this.role = { faction: 'cp', rank: CP_UNIT.cdt, division: 'pcu', profession: null };
      this.bus.emit('announce', { text: 'Вы зачислены курсантом Академии ВС' });
      this.bus.emit('log', { text: 'Академия: ходите на занятия по распорядку (строка вверху подскажет, где и что). Набрали баллы — экзамен, сдали — присяга и служба рекрутом.', kind: 'system' });
      this.save();
    });
    this.bus.on('graduated', ({ who, rank, name }) => {
      if (who !== this.player) return;
      this.role = { faction: 'cp', rank, division: cpGroup(rank), profession: null };
      this.bus.emit('announce', { text: `Присяга принята: ${cpUnit(rank).short} ${name}` });
      this.save();
    });
    // Игрока приняли в штабе ТС — рабочий ТС (сохраняется).
    this.bus.on('hired', ({ who, profession }) => {
      if (who !== this.player) return;
      this.role = { faction: 'cwu', rank: 0, division: null, profession };
      this.bus.emit('announce', { text: 'Вы приняты в ТС' });
      this.save();
    });
    // Esc: закрыть открытую панель или открыть меню паузы (перехват до остальных обработчиков).
    window.addEventListener('keydown', (e) => this.onEscape(e), true);
    // Сохранить при закрытии/сворачивании вкладки.
    window.addEventListener('beforeunload', () => this.save());
    document.addEventListener('visibilitychange', () => document.hidden && this.save());
    this.resize();
  }

  get fps(): number {
    return this.loop.fps;
  }

  /** Ошибки, о которых уже сказано (текст ошибки): одна и та же каждый кадр не засыпает журнал. */
  private readonly faults = new Set<string>();
  /** Игра остановлена ошибкой: сохранение больше не пишется. */
  private halted = false;

  /**
   * Ошибка во время игры: подробности — в консоль (лаунчер пишет её в файл), игроку — строка в журнале, по разу на
   * каждую разную. Игра идёт дальше: пропадает один тик или кадр.
   */
  fault(e: unknown): void {
    this.tainted = true;
    const text = e instanceof Error ? e.message : String(e);
    if (this.faults.has(text)) return;
    this.faults.add(text);
    console.error(e instanceof Error ? e.stack ?? text : text);
    this.bus.emit('log', { text: `Ошибка в игре: ${text}. Игра продолжается.`, kind: 'system' });
  }

  /** Кадр мог упасть между save() и restore() холста: перед следующим холст сбрасывается, чтобы обрезка не осталась. */
  private tainted = false;

  /** Кадры падают один за другим: цикл уже остановлен, сломанный мир не сохраняем — экран с перезапуском. */
  private halt(e: unknown): void {
    this.halted = true;
    new FaultScreen(this.uiRoot, e instanceof Error ? e.stack ?? e.message : String(e));
  }

  get npcCount(): number {
    return this.entities.list.length - 1;
  }

  /** Уровень населения (настройка в меню) и с каким собран нынешний город. */
  private popLevel: PopulationLevelId = 'normal';
  private builtPop: PopulationLevelId | null = null;

  /**
   * Уровень, выбранный в меню в прошлый раз; не выбирали — по устройству (config/population.ts, «обычно»). Раньше вход
   * всегда был с «пределом» (~930 человек на 17 мест в КПЗ): стража задерживала и отпускала одних и тех же по кругу.
   */
  private static loadPopulation(): PopulationLevelId {
    const P = POPULATION;
    try {
      const v = localStorage.getItem(P.storageKey);
      if (v && P.levels.some((l) => l.id === v)) return v as PopulationLevelId;
    } catch {
      /* нет хранилища — по устройству */
    }
    let touch = false;
    try {
      touch = matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;
    } catch {
      /* старый браузер — как компьютер */
    }
    return touch ? P.defaultLevel.touch : P.defaultLevel.desktop;
  }

  /**
   * Сколько людей при уровне: множитель городских ролей (уровень × площадь города к базовой, config/population.ts)
   * и число граждан (?npcs= — ровно столько, состав прежний).
   */
  private populationPlan(level: PopulationLevelId = this.popLevel): { citizens: number; scale: number } {
    const P = POPULATION;
    if (this.opts.npcs !== null) return { citizens: Math.min(P.maxCitizens, this.opts.npcs), scale: 1 };
    const scale = P.levels.find((l) => l.id === level)?.scale ?? 1;
    return { citizens: Math.min(P.maxCitizens, Math.round(AI.citizens * scale)), scale };
  }

  /** Подпись уровня населения для меню: «МНОГО · 1000 чел.» (все люди города); применится при возврате в город — с пометкой. */
  get populationLabel(): string {
    const lvl = POPULATION.levels.find((l) => l.id === this.popLevel)!;
    if (this.opts.npcs !== null) return `?npcs=${this.opts.npcs}`;
    // Всех людей в городе (горожане + ВС, армия, ТС, подполье…), а не одних граждан: у собранного уровня — точно,
    // у другого — оценка по множителю (роли растут вместе с ним).
    const built = this.builtPop !== null ? POPULATION.levels.find((l) => l.id === this.builtPop)! : null;
    let n: string;
    if (built && built.id === lvl.id) n = `${this.npcCount} чел.`;
    else if (built && this.npcCount > 0) n = `≈${Math.round((this.npcCount * lvl.scale) / built.scale)} чел.`;
    else n = `${this.populationPlan().citizens} жит. + службы`;
    const pending = built && built.id !== lvl.id ? ' · после возврата' : '';
    return `${lvl.label.toUpperCase()} · ${n}${pending}`;
  }

  /** Следующий уровень населения по кругу (запоминается в браузере; город пересоберётся при возврате в игру). */
  cyclePopulation(): void {
    const L = POPULATION.levels;
    const k = L.findIndex((l) => l.id === this.popLevel);
    this.popLevel = L[(k + 1) % L.length].id;
    try {
      localStorage.setItem(POPULATION.storageKey, this.popLevel);
    } catch {
      /* без хранилища — до перезагрузки */
    }
  }

  /** Средний тик логики (мс) и сколько ещё до проверки подстройки упрощённой симуляции. */
  private tickMs = 0;
  /** Сколько мс этого тика посчитано в паузах между кадрами. */
  private aheadMs = 0;
  private adaptIn: number = LOD.adapt.period;

  /**
   * Подстройка упрощённой симуляции под машину (LOD.adapt): тик логики в среднем дольше slowMs — дальние думают реже,
   * быстрее fastMs — обратно к исходному такту.
   */
  private adaptLod(ms: number): void {
    const lod = this.ai?.lod;
    if (!lod) return;
    this.tickMs = this.tickMs * 0.97 + ms * 0.03;
    this.adaptIn -= 1 / 60;
    if (this.adaptIn > 0) return;
    const A = LOD.adapt;
    this.adaptIn = A.period;
    if (this.tickMs > A.slowMs) {
      lod.every = Math.min(A.maxEvery, lod.every + 1);
      lod.farEvery = Math.min(A.maxFarEvery, lod.farEvery + 2);
    } else if (this.tickMs < A.fastMs) {
      lod.every = Math.max(LOD.every, lod.every - 1);
      lod.farEvery = Math.max(LOD.farEvery, lod.farEvery - 2);
    }
  }

  /** Уровень сменили — тот же город заново с новым населением (роль, вещи и знакомства — из сохранения). */
  private applyPopulation(): void {
    if (this.arena || this.builtPop === this.popLevel || this.opts.npcs !== null) return;
    this.save();
    this.reopenCity();
  }

  /**
   * Тот же город заново: роль, вещи, деньги и знакомства — из последнего сохранения этого города (нет его — город с
   * нынешней ролью). Без сохранения роль выдалась бы с нуля, и автосохранение затёрло бы прогресс.
   */
  private reopenCity(): void {
    const saved = this.role ? Game.readSave() : null;
    if (saved && saved.seed === this.map.seed) this.resume(saved);
    else this.regenerate(this.map.seed);
  }

  /** Новая карта по seed (или случайному). */
  regenerate(seed = randomSeed()): void {
    this.setMap(generateCity(seed), 'generated');
  }

  loadMap(map: GameMap): void {
    this.setMap(map, 'file');
  }

  private setMap(map: GameMap, source: 'generated' | 'file'): void {
    this.draft = null;
    // Новый мир начинает с решений: от прошлого ничего не осталось.
    this.rest = 'minds';
    this.map = map;
    this.rng = new Rng(map.seed ^ 0x51f15e);
    // Мир логики — та же сборка, что в безголовых тестах (core/World.ts): системы, связи, порядок тика; люди прошлой
    // карты и общее состояние модулей сбрасываются там же.
    const world = (this.world = new World(map, { entities: this.entities, bus: this.bus, rng: this.rng }));
    this.ai = world.ctx;
    this.ai.time = this.time;
    this.nav = world.nav;
    this.doors = world.doors;
    this.law = world.law;
    this.economy = world.economy;
    this.combat = world.combat;
    this.war = world.war;
    this.insurgency = world.insurgency;
    this.labor = world.labor;
    this.port = world.port;
    this.placedBarriers = [];
    this.mapRenderer = new MapRenderer(map);
    this.mapRenderer.roofed = this.opts.roofs !== false;
    this.trees = map.pois.filter((p) => p.type === 'tree');
    this.fountains = map.poisOf('fountain');
    this.roofs = new RoofLayer(map, this.mapRenderer.heights);
    this.roofs.enabled = this.opts.roofs !== false;
    // Окна внутри — те же, что на фасадах.
    if (this.roofs.enabled) this.mapRenderer.setWindows(joinWindows(map, this.roofs, this.mapRenderer.windows));
    const ts = map.tileSize;
    const furniture = furnishMap(map);
    this.furnishings = new FurnitureLayer(furniture, map.width * ts, map.height * ts, this.roofs.enabled ? (x, y) => this.roofs.buildingAtPoint(x, y) : null);
    this.roofsWarm = false;
    this.roofs.doorLook = (tx, ty) => {
      const g = this.doors.groupAtTile(tx, ty);
      return !g ? 'closed' : g.broken ? 'broken' : g.closed ? 'closed' : 'open';
    };
    // Двери — с плавным ходом створок: на фасаде и на плане дома; звук — там же, где раньше (ui/GameAudio).
    const swing = new DoorSwing(this.doors, (x, y) => ironDoor(map, x, y));
    const byDoor: Character[] = [];
    swing.who = (g) => {
      let best: Character | null = null;
      let bd = Infinity;
      for (const c of this.entities.near(g.x, g.y, g.half + DOOR_LOOK.seek, byDoor)) {
        const d = Math.hypot(c.x - g.x, c.y - g.y);
        if (c.alive && d < bd) {
          bd = d;
          best = c;
        }
      }
      return best;
    };
    this.doorOpen = (g) => swing.at(g, this.law.now).open;
    this.roofs.doorOpen = (tx, ty) => {
      const g = this.doors.groupAtTile(tx, ty);
      return g ? this.doorOpen(g) : 0;
    };
    this.roofs.doorTaken = (x, y) => this.entities.near(x, y, 17, byDoor).some((c) => c.alive);
    const doorPlan = new DoorRenderer(swing, ts, (g) => this.roofs.buildingAtPoint(g.x, g.y));
    doorPlan.hidden = (g) => {
      const b = this.roofs.enabled ? this.roofs.buildingAtPoint(g.x, g.y) : -1;
      return b >= 0 && (this.roofs.alphaOf(b) >= 1 || this.interiors.has(b));
    };
    // Дома изнутри: белый макет и синька (world/interior). Без крыш — прежние слои.
    this.interiors = new InteriorLayer(map, this.roofs, this.roofs.enabled ? this.mapRenderer.windows : [], furniture, this.ai.furnishings, swing, () => this.ai.shops.shops);
    this.roofs.planned = (id) => this.interiors.has(id);
    this.interiors.night = () => this.ai.routine.night;
    this.arsenalView.gap = this.academyView.gap = this.precinctView.gap = (x, y, w, h, reach) => this.interiors.gap(x, y, w, h, reach);
    this.arsenalView.hidden = this.prisonView.hidden = (x, y) => this.roofs.roofAlpha(x, y) >= 1;
    this.interiors.sun = () => (this.lighting.enabled ? 1 - this.lighting.darkness(this.time) : 1) * (1 - this.weather.state.overcast);
    doorPlan.grate = (g) => map.grate[g.tiles[0]] === 1;
    this.mapRenderer.doorView = (g, view) => {
      if (this.roofs.enabled && this.level !== 'sewer') this.interiors.drawHouses(g, view, this.law.now);
      doorPlan.draw(g, view, this.law.now);
    };
    // Фонарики в руках: где стены и уличные фонари.
    this.flashlights.map = map;
    this.flashlights.lamps = this.ai.street.lamps;
    this.entityRenderer.flash = this.flashlights;
    this.entityRenderer.props = this.interiors;
    this.entityRenderer.bedCover = (g, view, c) => this.interiors.cover(g, view, c);
    this.entityRenderer.map = this.map;
    // К чему прислоняются стоящие: стены, прилавки, столы, фонари и деревья.
    this.entityRenderer.rests.supports = new Supports(map, [...furniture, ...homeSupports(map)], [
      ...this.ai.street.lamps.map((l) => ({ x: l.x, y: l.y, r: 1.5 })),
      ...this.trees.filter((p) => p.type === 'tree').map((p) => ({ x: (p.x + 0.5) * ts, y: (p.y + 0.75) * ts, r: 2.5 })),
    ]);
    this.entityRenderer.roofAlpha = this.roofs.enabled ? (x, y) => this.roofs.roofAlpha(x, y) : null;
    this.entityRenderer.relations = this.ai.relations;
    this.entityRenderer.families = this.ai.families;
    this.combat.lookOf = (c) => this.entityRenderer.lookOf(c);
    this.entityRenderer.gangs = this.ai.gangs;
    this.entityRenderer.senses = this.ai.senses;
    // С крышами окна к югу — на фасадах (их свет даёт слой крыш), остальные светят на улицу как прежде.
    const roofsOn = this.roofs.enabled;
    this.lighting.setWorld(map, this.ai.street.lamps, this.ai.street.barrels, this.economy.nodes, this.war.dugouts.list, this.mapRenderer.windows, roofsOn ? this.mapRenderer.windows.filter((o) => o.out !== 2) : undefined);
    this.lighting.facadeLights = roofsOn ? (v, f, fn) => this.roofs.forEachLight(v, f, fn) : null;
    this.lighting.facadeGlows = roofsOn ? (v, f, fn) => this.roofs.forEachGlow(v, f, fn) : null;
    this.ambience.setGreens(greensOf(map, this.trees));
    this.lighting.pawnGlows = this.entityRenderer.glows;
    this.lighting.covered = roofsOn ? (x, y) => (this.level === 'sewer' ? 0 : this.roofs.roofAlpha(x, y)) : null;
    this.lighting.memorials = this.ai.memorials.list;
    this.lighting.homeLamps = this.ai.furnishings.lit;
    this.lighting.weather = this.weather.state;
    this.weather.seed = (map.seed ^ this.weatherSeed) | 0;
    this.weatherView.setWorld(map, roofsOn ? (tx, ty) => this.roofs.buildingAt(tx, ty) >= 0 : () => false, this.mapRenderer.streetPuddles());
    this.rays.setWorld({
      map, roofs: this.roofs, heights: this.mapRenderer.heights, wet: (x, y) => this.weatherView.wetAt(x, y),
      lamps: this.ai.street.lamps, trees: this.trees.filter((p) => p.type === 'tree'), barrels: this.ai.street.barrels,
      hatches: map.hatches.map((h) => h.city),
    });
    this.ambience.setWorld(roofsOn ? this.roofs.chimneyPoints() : this.mapRenderer.chimneyPoints());
    this.fireSpots = [...this.ai.street.barrels.map((b) => ({ x: b.x, y: b.y })), ...(['rebel_camp', 'rebel_base'] as const).map((t) => poiWorld(this.ai, t)).filter((q): q is { x: number; y: number } => q !== null)];
    this.chat = new ChatSystem(this.ai);
    this.steps = new FirstSteps(this.ai, this.loadSteps());
    this.heat = new HeatMeter(this.ai);
    this.steps.onChange = (s) => this.saveSteps(s);
    this.chat.onSteps = () => this.steps?.reopen();
    this.runWarned = false;
    this.playerCtl.reset();
    this.ui.check.hide();
    const start = roleSpawn(this.ai, 'citizen');
    this.player = createCharacter(this.entities, this.rng, 'citizen', start.x, start.y, true);
    this.civilName = this.player.name;
    this.ai.player = this.player;
    this.ai.relations.register(this.player);
    const plan = this.populationPlan();
    spawnPopulation(this.ai, plan.citizens, plan.scale);
    this.builtPop = this.popLevel;
    // Упрощённая симуляция вдали от игрока (LOD) и поисков пути за тик — по числу NPC.
    this.ai.lod = { x: this.player.x, y: this.player.y, r2: LOD.radius ** 2, farR2: (LOD.radius * LOD.farMul) ** 2, every: LOD.every, farEvery: LOD.farEvery, tick: 0 };
    this.ai.paths.budget = Math.min(LOD.paths.max, LOD.paths.base + Math.floor(this.entities.list.length / LOD.paths.perNpcs));
    const save = this.pendingSave && this.pendingSave.seed === map.seed && source === 'generated' ? this.pendingSave : null;
    this.pendingSave = null;
    this.ui.mapView.reset(map, save ? decodeBits(save.explored, map.width * map.height) : null, save?.hatches);
    if (save) this.restore(save);
    else if (this.role) this.applyRole(this.role.faction, this.role.rank, this.role.division, false, this.role.profession ?? null);
    else this.ui.roles.open(true);
    this.zones.reset();
    this.camera.snapTo(this.player.x, this.player.y);
    this.bus.emit('map:loaded', { seed: map.seed, stats: map.stats, source });
    if (source === 'generated') {
      // В песочнице (например, опубликованная страница) адрес менять нельзя — это не ошибка.
      try {
        const url = new URL(location.href);
        url.searchParams.set('seed', String(map.seed));
        url.searchParams.delete('map');
        history.replaceState(null, '', url);
      } catch {
        /* нет доступа к адресу */
      }
    }
  }

  /** Выбор роли из меню. */
  chooseRole(faction: FactionId, rank: number, division: DivisionId | null = null, profession: ProfessionId | null = null, name: string | null = null): void {
    // Имя из меню роли — для всех, кроме ВС (у ВС позывной назначается).
    if (name && faction !== 'cp') this.civilName = name.trim();
    const prof = profession && PROFESSIONS[profession]?.faction === faction ? profession : DEFAULT_PROFESSION[faction] ?? null;
    const fresh = !this.role;
    this.role = { faction, rank, division: faction === 'cp' ? cpGroup(rank) : division, profession: prof };
    this.applyRole(faction, rank, this.role.division, true, prof);
    // Новый человек — с автобуса, через въездной КПП (если не снял галочку в меню роли).
    if (fresh && this.ui.roles.byBus(faction, prof) && this.ai.entry.present && this.ai.entry.player.arrive(this.player)) {
      this.camera.snapTo(this.player.x, this.player.y);
      this.bus.emit('log', { text: ENTRY_ARRIVAL.log.start, kind: 'world' });
    }
    this.save();
  }

  private applyRole(faction: FactionId, rank: number, division: DivisionId | null, announce: boolean, profession: ProfessionId | null = null): void {
    const p = this.player;
    const law = p.law;
    // Если сидел — освобождаем камеру.
    this.law.vacate(p);
    for (const o of this.entities.list) if (o.law.handler === p) this.law.clear(o);
    this.ui.check.hide();
    this.playerCtl.reset();
    this.economy.leaveQueue(p);
    this.economy.releaseDispenser(p);
    p.faction = faction;
    // У сопротивления юнит — по профессии (config/factions.ts, REBEL_RANKS).
    p.rank = faction === 'rebel' ? rebelUnitOf(profession)?.rank ?? 0 : rank;
    p.division = faction === 'cp' ? cpGroup(p.rank) : null;
    void division;
    p.profession = profession && PROFESSIONS[profession]?.faction === faction ? profession : DEFAULT_PROFESSION[faction] ?? null;
    p.disguised = false;
    p.cover = null;
    p.carrying = false;
    p.burnUntil = 0;
    // Раны прежнего — не его: раньше новичок истекал чужой кровью.
    p.bleed = p.limpUntil = p.armUntil = p.downedUntil = 0;
    resetMelee(p.melee);
    p.alive = true;
    p.health = p.maxHealth;
    p.hunger = ECONOMY.hunger.max;
    p.hostile = false;
    p.panicUntil = 0;
    // Новая роль — лояльность с чистого листа (при возрождении сохраняется).
    if (announce) p.loyalty = faction === 'cwu' ? LOYALTY.playerStart.cwu : LOYALTY.playerStart.citizen;
    const profKit = p.profession ? PROFESSIONS[p.profession].kit : undefined;
    const kit = faction === 'cp' ? cpKit(p.rank) : profKit ?? faction;
    equipKit(p, kit, this.ai);
    this.syncUniform();
    // Жителям оружие на виду ни к чему; повстанец начинает в убежище — с оружием в руках (Q/H — убрать).
    if (faction !== 'cp' && faction !== 'rebel') this.combat.equip(p, null);
    // Партизан выходит в маскировке, без оружия в руках.
    const underground = p.profession === 'partisan' || p.profession === 'spec_agent';
    if (underground) this.combat.equip(p, null);
    // Курсант академии — под своим именем (позывной дают на присяге), остальные ВС — с позывным.
    const cadet = faction === 'cp' && p.rank === CP_UNIT.cdt;
    p.name = faction === 'cp' && !cadet ? nameFor(this.rng, 'cp') : this.civilName || randomName(this.rng);
    p.cadet = cadet ? { drill: 0, fitness: 0, theory: 0, fire: 0, accuracy: 0, shots: 0, hits: 0, since: this.law.now, passed: false, exams: 0 } : null;
    // Служба ВС — с нуля; прежняя должность (если игрок её занимал) свободна.
    this.ai.staffing?.vacate(p);
    p.merit = 0;
    p.serviceSince = this.law.now;
    this.ai.ledger.set(p, CHARACTER.roleMoney[faction] ?? CHARACTER.startMoney, 'role');
    p.brain = null;
    // Прежний розыск — с прежней жизнью; повстанец армии разыскивается за участие в сопротивлении (как NPC, entities/factory).
    this.law.newPerson(p);
    const outlaw = faction === 'rebel' && !underground;
    Object.assign(law, {
      hasCid: true, wanted: outlaw, wantedFor: outlaw ? 'rebel' : undefined, phase: 'none', handler: null, reason: null,
      cell: -1, jailUntil: 0, savedBrain: null, lastCheck: this.law.now,
    });
    // Паспорт на новое имя и работу; у подпольщика своего нет — только чужой, снятый с жертвы или тела.
    issuePassport(p);
    // Подпольщик и спецагент выходят под личиной горожанина или ТС (без паспорта: проверка документов выдаст).
    if (underground) this.insurgency.giveCover(p);
    const barracks = cadet ? this.ai.academy?.barracks : null;
    const spot = barracks ?? roleSpawn(this.ai, faction, p.profession);
    // Глава восстания один: выбрал игрок — NPC-глава становится ветераном.
    if (faction === 'rebel' && p.profession === 'rebel_leader') this.war.command.demoteNpcLeader();
    const hp = roleHp(faction, p.rank, p.profession);
    p.maxHealth = hp ?? CHARACTER.maxHealth;
    p.health = p.maxHealth;
    p.x = p.prevX = spot.x;
    p.y = p.prevY = spot.y;
    p.vx = p.vy = p.wantX = p.wantY = 0;
    this.camera.snapTo(p.x, p.y);
    // Свой дом (жителю) или явка с тайником (подпольщику) — кружок на карте (M).
    const H = this.ai.housing;
    const M = this.ai.homeMarket?.enabled ? this.ai.homeMarket : null;
    const civil = faction === 'citizen' || faction === 'cwu';
    // Очнулся в прежней роли: свой дом (или подстилка во дворе) остаётся за ним, купленное — тоже.
    const kept = !!M && !announce && civil && p.gang < 0 && profession !== 'bandit' && (!!M.place || (p.home >= 0 && !!H?.of(p)));
    if (kept) M!.camp(p);
    if (H && !kept) {
      this.ai.households?.vacate(p);
      H.evict(p);
      // Бандит — в банду (новый — где людей меньше, прежний — в свою; комната её общаги); остальные жители — свой дом.
      this.ai.gangs?.leave(p);
      const own = this.ai.gangs?.player;
      const gang = p.profession === 'bandit' ? own?.enter(p, announce) ?? null : null;
      if (!gang) own?.reset();
      // Бандит — сразу на улице своего района, а не на площади: до авторитета рукой подать.
      const street = gang ? own?.spawn() : null;
      if (street) {
        p.x = p.prevX = street.x;
        p.y = p.prevY = street.y;
        this.camera.snapTo(p.x, p.y);
      }
      if (gang && announce) this.bus.emit('log', { text: GANG_ENTRY.log.joined.replace('{gang}', gang.def.name).replace('{quarter}', gang.quarter || 'у общаги').replace('{boss}', this.ai.gangs.boss(gang)?.name ?? 'вышел'), kind: 'system' });
      const d = gang ? H.of(p) : faction === 'citizen' || faction === 'cwu' || faction === 'vort' || underground ? H.house(p, workplaceOf(this.ai, p)) : null;
      if (d && announce && !underground) this.ai.relations.seedPlayer(p);
      if (d && announce) this.bus.emit('log', { text: underground ? 'Ваша явка в городе отмечена на карте (M): E в комнате — спрятать добычу или взять из тайника.' : this.ai.households?.enabled && d.kind === 'dorm' ? HOUSEHOLDS.lines.player : 'Ваш дом отмечен на карте (M) кружком.', kind: 'system' });
      // Без крыши (отброс, беглец): подстилка и узелок во дворе (systems/HomeMarket).
      if (M && !d && civil) this.campOut(p, announce);
    }
    // Горожанин — в одежде по достатку своего дома (переодеться — в ателье, Tab — надеть купленное).
    this.ai.wardrobe?.dress(p);
    if (announce) {
      const r = rankOf(faction, rank);
      const div = p.division ? ` · ${CP_DIVISIONS[p.division].name}` : '';
      const pr = p.profession && p.profession !== DEFAULT_PROFESSION[faction] ? ` · ${PROFESSIONS[p.profession].name}` : '';
      this.bus.emit('log', { text: `Вы теперь: ${FACTIONS[faction].role}${r ? ` (${r.name})` : ''}${div}${pr} — ${p.name}`, kind: 'system' });
      if (p.profession) for (const t of PROFESSIONS[p.profession].perks) this.bus.emit('log', { text: `• ${t}`, kind: 'system' });
      this.bus.emit('log', { text: 'Жители запоминают, что вы делаете: E перед человеком — поговорить, K — знакомые. Добро помнят — обиды тоже.', kind: 'system' });
    }
  }

  /** Бездомный игрок начинает у своей подстилки. */
  private campOut(p: Character, announce: boolean): void {
    const L = HOMELESS_PLAYER.lines;
    const q = this.ai.homeMarket.camp(p);
    if (q) {
      p.x = p.prevX = q.x;
      p.y = p.prevY = q.y;
      this.camera.snapTo(p.x, p.y);
    }
    if (!announce) return;
    this.bus.emit('log', { text: q ? L.start : L.noNook, kind: 'system' });
    if (q) this.bus.emit('log', { text: L.beg.replace('{n}', String(HOUSEHOLDS.office.deposit)), kind: 'system' });
  }

  private onEscape(e: KeyboardEvent): void {
    if (e.code !== 'Escape') return;
    this.escape(true);
  }

  /**
   * Esc (и кнопка ☰ на телефоне): закрыть открытую панель, иначе меню паузы. key — нажата клавиша: у меню
   * роли и большой карты свои обработчики Esc; с телефона их закрываем здесь.
   */
  escape(key = false): void {
    const ui = this.ui;
    if (!key) {
      if (ui.mapView.bigOpen) return ui.mapView.toggleBig(false);
      if (ui.roles.isOpen) return;
    }
    if (ui.chat.isOpen) return;
    if (ui.menu.isOpen) {
      ui.menu.back();
      return;
    }
    // Свои обработчики Esc у меню роли и большой карты.
    if (ui.roles.isOpen || ui.mapView.bigOpen || ui.check.target) return;
    if (ui.entry.isOpen) return ui.entry.close();
    if (ui.shop.isOpen) return ui.shop.close();
    if (ui.gang.isOpen) return ui.gang.close();
    if (ui.hq.isOpen) return ui.hq.close();
    if (ui.home.isOpen) return ui.home.close();
    if (ui.jobs.isOpen) return ui.jobs.close();
    if (ui.bar.isOpen) return ui.bar.close();
    if (ui.code.isOpen) return ui.code.close();
    if (ui.inventory.isOpen) return ui.inventory.toggle();
    if (ui.contacts.isOpen) return ui.contacts.toggle();
    if (ui.org.isOpen) return ui.org.toggle();
    this.input.releaseAll();
    ui.menu.open('pause');
  }

  /** Меню: идёт ли игра (есть роль), продолжить, сменить роль, звук. */
  canContinue(): boolean {
    return this.role !== null;
  }

  continueGame(): void {
    this.applyPopulation();
    if (!this.role) this.ui.roles.open(true);
    this.canvas.focus();
  }

  changeRole(): void {
    this.ui.roles.open(!this.role);
  }

  toggleSound(): boolean {
    return this.ui.audio.toggle();
  }

  /** Кадров мало (слабая машина) — сколько секунд подряд; качество атмосферы — на ступень ниже (ATMOSPHERE.autoLite). */
  private slowFor = 0;

  private autoLite(dt: number): void {
    if (this.raysBack) {
      this.raysBack = false;
      this.applyAtmo();
      this.bus.emit('log', { text: 'Трассировка лучей снова включена: она почти не отнимает кадров. Выключить — Esc → «Атмосфера: свет и сутки».', kind: 'system' });
    }
    if (!this.atmo.on) return;
    const A = ATMOSPHERE.autoLite;
    // Сон ускоряет время: кадров меньше не от картинки, и секунды тут игровые — качество не трогаем.
    this.slowFor = !this.loop.rushing && this.fps > 0 && this.fps < A.fps ? this.slowFor + dt : 0;
    if (this.slowFor < A.after) return;
    this.slowFor = 0;
    const next = simplify(this.rays.active ? this.atmo : { ...this.atmo, rays: false });
    if (!next) return;
    const dropped = this.atmo.rays && !next.rays && next.quality === this.atmo.quality;
    this.atmo = next;
    this.applyAtmo();
    if (dropped) {
      this.bus.emit('log', { text: 'Кадров мало: трассировка лучей выключена. Вернуть — Esc → «Атмосфера: свет и сутки».', kind: 'system' });
      return;
    }
    this.bus.emit('log', { text: `Атмосфера упрощена под эту машину: качество «${ATMO_QUALITY[next.quality]}». Вернуть — Esc → «Атмосфера: свет и сутки».`, kind: 'system' });
  }

  /** Лучи — воля игрока: выключил сам — помнится; сняты за нехватку кадров или на слабой видеокарте — при новом входе снова. */
  private raysWanted = true;
  /** Лучи выключены ещё до нынешней их версии и теперь включены снова — сказать игроку, когда начнёт играть. */
  private raysBack = false;

  /** Настройки атмосферы из браузера (прежний ключ «вкл/выкл» — тоже). */
  private loadAtmo(): AtmoSettings {
    let a: AtmoSettings;
    try {
      const raw = localStorage.getItem(ATMOSPHERE.storageKey);
      a = parseAtmo(raw, localStorage.getItem(ATMOSPHERE.legacyKey));
      this.raysBack = raysRevived(raw);
    } catch {
      a = parseAtmo(null);
    }
    this.raysWanted = a.rays || a.auto;
    const rays = this.raysWanted && this.rays.possible && !this.rays.weak;
    this.raysBack &&= rays;
    // Пресет при каждом входе: самая высокая графика, все эффекты, без авто-снижения (в меню можно поменять до выхода).
    return { ...a, on: true, quality: 'high', glow: true, clouds: true, shadows: true, life: true, film: true, weather: true, rays, auto: false };
  }

  /** Применить настройки атмосферы к свету, тени и частицам; save — запомнить в браузере. */
  private applyAtmo(save = true): void {
    const e = (this.fx = effective(this.atmo));
    const L = this.lighting;
    L.enabled = e.lighting;
    L.scale = e.lightScale;
    L.glow = e.glow;
    L.haze = e.haze;
    L.clouds = e.clouds;
    L.vignette = e.vignette;
    L.grade = e.grade;
    L.nightLift = e.nightLift;
    const A = this.ambience;
    A.enabled = e.lighting;
    A.smoke = e.smoke;
    A.motes = e.motes;
    A.fireflies = e.fireflies;
    A.grain = e.grain;
    this.rays.enabled = e.rays;
    this.weather.enabled = e.weather;
    this.weatherView.detail = e.weatherDetail;
    this.slowFor = 0;
    this.fogKey = -1;
    if (!save) return;
    try {
      localStorage.setItem(ATMOSPHERE.storageKey, serializeAtmo({ ...this.atmo, rays: this.raysWanted }));
    } catch {
      /* не запомним — не страшно */
    }
  }

  /** Атмосфера (меню): текущие настройки и новые (сразу видно в игре, помнится в браузере). */
  get atmosphere(): AtmoSettings {
    return this.atmo;
  }

  /** Предел кадров в секунду (0 — без предела). */
  get maxFps(): number {
    return this.loop.maxFps;
  }

  /** Следующий предел кадров по кругу (запоминается в браузере). */
  cycleFps(): void {
    const L = GAME.fps.levels;
    this.loop.maxFps = L[(L.indexOf(this.loop.maxFps) + 1) % L.length];
    try {
      localStorage.setItem(GAME.fps.storageKey, String(this.loop.maxFps));
    } catch {
      /* без хранилища — до перезагрузки */
    }
  }

  /** Масштаб камеры запоминается в браузере, как и предел кадров. */
  private saveZoom(): void {
    try {
      localStorage.setItem(CAMERA.storageKey, String(CAMERA.zoomLevels[this.camera.zoomLevel]));
    } catch {
      /* без хранилища — до перезагрузки */
    }
  }

  private loadZoom(): void {
    try {
      const raw = localStorage.getItem(CAMERA.storageKey);
      if (raw !== null) this.camera.setZoom(Number(raw));
    } catch {
      /* нет хранилища — как по умолчанию */
    }
  }

  private static loadFps(): number {
    try {
      const raw = localStorage.getItem(GAME.fps.storageKey);
      if (raw !== null && GAME.fps.levels.includes(Number(raw))) return Number(raw);
    } catch {
      /* нет хранилища — как по умолчанию */
    }
    return GAME.fps.start;
  }

  get raysPossible(): boolean {
    return this.rays.possible;
  }

  setAtmosphere(s: AtmoSettings): void {
    if (s.rays !== this.atmo.rays) this.raysWanted = s.rays;
    this.atmo = s;
    this.applyAtmo();
  }

  /**
   * Туман войны по времени суток (LIGHTING.fog): днём — нейтральный, ночью — синий; где бывал — блёклая дымка, где не
   * был — темнее (fogUnknown поверх). Строки — по шагам темноты. Канализация — прежняя тьма, без памяти.
   */
  private fogColor(sewer: boolean): string {
    if (sewer) return VISION.sewerFogColor;
    const key = this.lighting.enabled ? Math.round(this.lighting.darkness(this.time) * 20) / 20 : -2;
    if (key !== this.fogKey) {
      const parse = (s: string) => s.slice(s.indexOf('(') + 1, -1).split(',').map(Number);
      const F = LIGHTING.fog;
      const t = Math.min(1, Math.max(0, key) / F.night);
      const mix = (a: readonly number[], b: readonly number[]) => a.map((v, i) => v + (b[i] - v) * t);
      const seen = this.lighting.enabled ? mix(F.seen.day, F.seen.night) : parse(VISION.fogSeenColor);
      const unknown = this.lighting.enabled ? mix(F.unknown.day, F.unknown.night) : parse(VISION.fogColor);
      const rgb = (c: number[]) => `${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])}`;
      this.fogStyle = `rgba(${rgb(seen)},${seen[3].toFixed(3)})`;
      this.fogUnknown = `rgb(${rgb(unknown)})`;
      // «Не бывал» поверх «бывал»: итоговая непрозрачность — как у unknown.
      this.fogUnknownAlpha = Math.max(0, Math.min(1, (unknown[3] - seen[3]) / Math.max(0.01, 1 - seen[3])));
      this.fogKey = key;
    }
    return this.fogStyle;
  }

  /**
   * Память тумана на этот кадр: карта увиденного (MapView.explored) — холстом по тайлу на пиксель; новый массив
   * (новая карта, загрузка) — холст заново. Канализация — без памяти (null).
   */
  private fogMemory(sewer: boolean): FogMemory | null {
    if (sewer) return null;
    const src = this.ui.mapView.explored;
    const map = this.map;
    if (src.length !== map.width * map.height) return null;
    let M = this.fogMemo;
    if (!M || M.src !== src) {
      const w = Math.max(1, Math.round(map.levelBounds('city').w / map.tileSize));
      const canvas = M?.canvas ?? document.createElement('canvas');
      canvas.width = w;
      canvas.height = map.height;
      const cg = canvas.getContext('2d')!;
      const img = cg.createImageData(w, map.height);
      for (let y = 0; y < map.height; y++) {
        for (let x = 0; x < w; x++) img.data[(y * w + x) * 4 + 3] = src[y * map.width + x] ? 0 : 255;
      }
      cg.putImageData(img, 0, 0);
      M = this.fogMemo = { src, canvas, img, memory: { canvas, tileSize: map.tileSize, color: '', alpha: 0, version: (M?.memory.version ?? 0) + 1 } };
    }
    M.memory.color = this.fogUnknown;
    M.memory.alpha = this.fogUnknownAlpha;
    return M.memory;
  }

  /**
   * Отметить увиденное (память тумана): по лучам области видимости — не чаще VISION.memory.every с на месте и при
   * сдвиге больше move px; новые тайлы — прозрачными на холст памяти (только рамка изменений).
   */
  private markExplored(): void {
    const M = this.fogMemo;
    if (!M || this.level === 'sewer') return;
    const p = this.player;
    const S = this.seenAt;
    const C = VISION.memory;
    const now = this.combat.now;
    if (Math.hypot(p.x - S.x, p.y - S.y) <= C.move && now - S.t < C.every && now >= S.t) return;
    S.x = p.x;
    S.y = p.y;
    S.t = now;
    const map = this.map;
    const box = emptyBox(this.fogDirty);
    if (!markSeen(M.src, map.width, map.height, map.tileSize, M.canvas.width, this.sight.points, p.x, p.y, this.sightRadius * C.reach, C.step, box)) return;
    const w = M.canvas.width;
    for (let y = box.y0; y <= box.y1; y++) {
      for (let x = box.x0; x <= box.x1; x++) if (M.src[y * map.width + x]) M.img.data[(y * w + x) * 4 + 3] = 0;
    }
    M.canvas.getContext('2d')!.putImageData(M.img, 0, 0, box.x0, box.y0, box.x1 - box.x0 + 1, box.y1 - box.y0 + 1);
    M.memory.version++;
  }

  /** Тень человека от солнца сейчас (смещение px мира, цвет, прозрачность) или null — ночь, выключено, канализация. */
  private pawnSun(): { dx: number; dy: number; color: string; alpha: number } | null {
    if (!this.fx.pawnShadows || !this.lighting.enabled || this.level === 'sewer') return null;
    const f = dayFraction(this.time);
    const p = sunPhase(f);
    if (p === null) return null;
    const P = LIGHTING.pawnShadow;
    const o = sunOffset(p);
    const t = sunTint(p);
    const cloud = 1 - this.weather.state.overcast * WEATHER.overcast.shadows;
    return { dx: o.dx * P.len, dy: o.dy * P.len, color: `rgb(${t[0]},${t[1]},${t[2]})`, alpha: (sunAlpha(f) / LIGHTING.sun.alpha) * P.alpha * cloud };
  }

  /** Стиль пешек: пиксельные или прежние фасолины (меню «Пешки»); помнится в браузере. */
  togglePawnStyle(): void {
    setPawnStyle(isPixelStyle() ? 'bean' : 'pixel');
  }

  get pawnsPixel(): boolean {
    return isPixelStyle();
  }

  /** Таблички с именами над людьми (меню «Имена над людьми»); помнится в браузере. */
  get plateMode(): PlateMode {
    return plateMode();
  }

  cyclePlates(): void {
    setPlateMode(PLATE_MODES[(PLATE_MODES.indexOf(plateMode()) + 1) % PLATE_MODES.length]);
  }


  /** Где горит огонь (бочки, костёр лагеря, светильники убежища) — треск рядом в звуковом фоне. */
  fireSpots: { x: number; y: number }[] = [];

  get darkness(): number {
    return this.lighting.darkness(this.time);
  }

  /** Погода сейчас — для звука дождя и грома. */
  get weatherState(): WeatherState {
    return this.weather.state;
  }

  /** Строка HUD о городе: поручение с доски (адрес и срок), ночью — предупреждение гражданским. */
  get cityHint(): string {
    const ai = this.ai;
    if (!ai?.errands || !this.player) return '';
    const out: string[] = [];
    const a = ai.errands.active;
    if (a) {
      const left = Math.max(0, Math.ceil(a.until - this.law.now));
      out.push(`Поручение${a.secret ? ' (тайное — не попадитесь на проверке)' : ''}: ${a.name}, ${a.zone} · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`);
    }
    const band = ai.gangs?.player.hint(this.player);
    if (band) out.push(band);
    const job = ai.jobs?.hint(this.player);
    if (job) out.push(job);
    const hands = ai.hands?.hint();
    if (hands) out.push(hands);
    if (ai.routine.night && ai.errands.canTake(this.player)) out.push('Ночь: на улицах проверяют чаще, на районах банд грабят');
    const p = this.player;
    const cadet = ai.academy?.hint(p);
    if (cadet) out.push(cadet.text);
    else if (p.faction === 'cp' && ai.staffing) out.push(serviceHint(p, ai.staffing));
    const work = ai.workshop?.hint(p);
    if (work) out.push(work);
    const rent = ai.needs?.rentLine(p);
    if (rent) out.push(rent);
    const card = ai.rations?.cardLine(p);
    if (card) out.push(card);
    const tokens = ai.earnings?.tokenLine(p);
    if (tokens) out.push(tokens);
    if (p.faction === 'cwu' && ai.supply) out.push(`${ai.supply.summary()} · ${ai.ledger.summary()}`);
    return out.join('\n');
  }

  /** Красный участок, который поручили игроку-офицеру (панель решений). */
  get review(): ReviewView | null {
    return this.arena ? null : this.ai?.hq?.reviews.mine.view ?? null;
  }

  chooseReview(n: 1 | 2 | 3): void {
    this.ai?.hq?.reviews.mine.choose(n);
  }

  /** Склад Протектората (для строки HUD). */
  get street(): AiContext['scenes'] | null {
    return this.arena ? null : this.ai.scenes;
  }

  get tavern(): AiContext['tavern'] | null {
    return this.ai?.tavern ?? null;
  }

  /** Включённое в домах — для звука (ui/GunfireAudio.ts). */
  get homeMusic(): readonly { kind: string; cx: number; cy: number }[] {
    return this.ai?.furnishings?.lit ?? [];
  }

  get radioFeed(): readonly Transmission[] {
    return this.ai?.radio?.feed ?? [];
  }

  get arsenal(): ArsenalSystem | null {
    return this.ai?.arsenal ?? null;
  }

  /** Ближайший к игроку вертолёт десанта (гул винтов), null — нет. */
  get heliNear(): { x: number; y: number } | null {
    return this.player ? HelicopterRenderer.nearest(this.ai?.airlift ?? null, this.player.x, this.player.y) : null;
  }

  /** Дела о преступлениях (ориентировка по игроку в HUD) и реакция города по зонам (название зоны). */
  get suspects(): Suspects | null {
    return this.ai?.suspects ?? null;
  }

  get escalation(): Escalation | null {
    return this.ai?.escalation ?? null;
  }

  /** Часы и время суток для HUD: «19:40 · вечер», в непогоду — «19:40 · вечер, дождь». */
  get clock(): string {
    const w = this.lighting.enabled ? weatherLabel(this.weather.state) : null;
    return `${clockText(dayFraction(this.time))} · ${this.lighting.day(this.time).name}${w ? `, ${w}` : ''}`;
  }

  get soundMuted(): boolean {
    return this.ui.audio.muted;
  }

  /** Прочитать сохранение из браузера (null — нет или повреждено). */
  static readSave(): SaveData | null {
    try {
      return parseSave(localStorage.getItem(SAVE.key));
    } catch {
      return null;
    }
  }

  /**
   * Сохранение не открылось — его копия под своим ключом (SAVE.brokenKey): следующее автосохранение её не затрёт.
   * true — было что спасать.
   */
  static keepBrokenSave(): boolean {
    try {
      const text = localStorage.getItem(SAVE.key);
      if (!text) return false;
      localStorage.setItem(SAVE.brokenKey, text);
      return true;
    } catch {
      return false;
    }
  }

  /** Продолжить сохранённую игру: та же карта, та же роль и вещи. */
  resume(save: SaveData): void {
    this.pendingSave = save;
    this.regenerate(save.seed);
  }

  /** Сохранить сейчас (если роль выбрана и игрок жив; в «отряд на отряд» — нет). */
  save(): boolean {
    this.draft = null;
    const data = this.snapshot();
    return !!data && Game.writeSave(JSON.stringify(data));
  }

  /** Снимок для сохранения; null — сохранять нечего или нельзя. */
  private snapshot(social?: SocialSave): SaveData | null {
    if (!this.role || !this.player?.alive || this.arena || this.halted) return null;
    const data = capturePlayer(this.player, this.map.seed, this.role, this.civilName, { explored: this.ui.mapView.explored, hatches: this.ui.mapView.hatches }, Date.now(), social ?? this.ai.relations.serialize());
    const ground = this.ai.ground.save();
    if (ground.length) data.ground = ground;
    const furn = this.ai.furnishings.save();
    if (furn.length) data.furn = furn;
    const gang = this.ai.gangs?.player.save;
    if (gang) data.gang = gang;
    const home = this.ai.homeMarket?.save(this.player);
    if (home) data.home = home;
    return data;
  }

  private static writeSave(text: string): boolean {
    try {
      localStorage.setItem(SAVE.key, text);
      return true;
    } catch {
      return false;
    }
  }

  /** Автосохранение в работе: знакомства порциями, снимок, затем его текст; null — нет. */
  private draft: { social: Generator<void, SocialSave> } | { data: SaveData } | { text: string } | null = null;

  /**
   * Автосохранение — по шагам, в разные кадры: знакомства порциями (их тысячи, меняются медленно), снимок, текст, запись.
   * Целиком это 15–20 мс — рывок раз в SAVE.interval с. Снимок игрока берётся разом, поэтому сохранение цельное. Обычное
   * save() и новая карта черновик отменяют: старое поверх нового не ляжет.
   */
  private autosave(dt: number, last: boolean): void {
    this.saveTimer -= dt;
    if (!last) return;
    const d = this.draft;
    if (!d) {
      if (this.saveTimer > 0) return;
      this.saveTimer = SAVE.interval;
      if (this.role && this.player.alive && !this.arena && !this.halted) this.draft = { social: this.ai.relations.pack() };
    } else if ('social' in d) {
      const step = d.social.next();
      if (!step.done) return;
      const data = this.snapshot(step.value);
      this.draft = data && { data };
    } else if ('data' in d) this.draft = { text: JSON.stringify(d.data) };
    else {
      this.draft = null;
      Game.writeSave(d.text);
    }
  }

  /** Новая игра: стереть сохранение, новый город, выбор роли. */
  newGame(): void {
    try {
      localStorage.removeItem(SAVE.key);
    } catch {
      /* нет хранилища */
    }
    // Первые шаги — заново, если игрок их не прошёл и не скрыл.
    const steps = this.loadSteps();
    if (!steps.off) this.saveSteps({ done: [], off: false });
    this.role = null;
    this.civilName = '';
    this.regenerate();
  }

  private restore(save: SaveData): void {
    this.role = { ...save.role };
    this.civilName = save.civilName || this.civilName;
    // Банда и ступень — до роли: бандит войдёт в свою прежнюю.
    this.ai.gangs?.player.load(save.gang);
    this.applyRole(save.role.faction, save.role.rank, save.role.division, false, save.role.profession ?? null);
    const m0 = this.player.money;
    applyToPlayer(this.player, save);
    this.ai.ledger.resync(this.player, m0, 'role');
    // Знакомства и память отношений — тем же людям (карта та же, имена сверяются).
    this.ai.relations.restore(save.social);
    this.ai.ground.restore(save.ground);
    // Дом — до ящиков: прежние жильцы уносят своё, потом в шкафах — то, что оставил игрок.
    const m1 = this.player.money;
    const cash = this.ai.households.cashAtHomes();
    this.ai.homeMarket.restore(this.player, save.home);
    this.ai.furnishings.restore(save.furn);
    this.ai.ledger.found(this.ai.households.cashAtHomes() - cash + this.player.money - m1);
    const p = this.player;
    // Позиция — если там можно стоять (карта та же).
    if (save.pos) {
      const a = this.nav.nearestWalkable(save.pos.x, save.pos.y, 2);
      if (a >= 0) {
        p.x = p.prevX = this.nav.worldX(a);
        p.y = p.prevY = this.nav.worldY(a);
      }
    }
    this.ai.entry.player?.resume(p);
    const when = new Date(save.savedAt).toLocaleString('ru-RU');
    this.bus.emit('log', { text: `Игра продолжена (сохранение от ${when}). Новая игра — у терминала найма или в меню роли.`, kind: 'system' });
  }

  /** Меню роли: имя, под которым игрок живёт в городе (у ВС — гражданское имя до службы). */
  currentName(): string {
    return this.civilName || (this.player && this.player.faction !== 'cp' ? this.player.name : '');
  }

  suggestName(): string {
    return randomName(this.rng);
  }

  /** Удостоверение в меню: как игрока видит проверяющий (под личиной — личина); роли нет — бланк. */
  idCard(): IdCardInfo | null {
    const p = this.player;
    if (!this.role || !p) return null;
    const cover = p.disguised ? p.cover : null;
    const faction = cover?.faction ?? p.faction;
    const rank = cover ? cover.rank : p.rank;
    const prof = cover ? cover.profession : p.profession;
    let detail = '';
    if (faction === 'cp') detail = cpUnit(rank).name;
    else if (faction === 'rebel') detail = rebelUnitOf(prof)?.def.name ?? '';
    else if (prof && prof !== DEFAULT_PROFESSION[faction]) detail = PROFESSIONS[prof].name;
    const tier = hasLoyalty(p) ? loyaltyTier(p) : null;
    return {
      name: displayName(p),
      cid: p.cid,
      role: FACTIONS[faction].role,
      detail,
      loyalty: tier ? { name: tier.name, color: tier.color, points: Math.round(p.loyalty) } : null,
      money: Math.floor(p.money),
      look: this.pawnLook(p),
      weapon: p.weapon,
      wanted: p.law.wanted,
      forged: !!cover && p.faction === 'rebel',
      seed: this.map.seed,
      clock: this.clock,
    };
  }

  /** Внешность пешки (портрет HUD, пешка в инвентаре) — как на карте. */
  pawnLook(c: Character): PawnLook {
    return this.entityRenderer.lookOf(c);
  }

  /** Инвентарь игрока: съесть/применить. */
  useItem(id: ItemId): void {
    if (!this.player.alive) return;
    if (this.economy.use(this.player, id)) this.bus.emit('log', { text: `Вы использовали: ${ITEMS[id].name}.`, kind: 'system' });
  }

  /** Инвентарь: надеть шлем, бронежилет, рюкзак. */
  wearGear(id: GearId): void {
    if (!this.player.alive) return;
    // Шляпа под шлем не надевается, противогаз — под закрытый шлем: мешающее уходит в рюкзак (Gear.clashes).
    const off: GearId[] = [];
    const err = wear(this.player, id, off);
    const moved = off.length ? ` В рюкзак: ${off.map((x) => ITEMS[x].name).join(', ')} — вместе не носят.` : '';
    this.bus.emit('log', { text: err ?? `Вы надели: ${ITEMS[id].name}.${moved}`, kind: 'system' });
    if (!err) this.wornCover();
  }

  /** Партизан или спецагент надел или снял части формы ВС — маскировка из настоящих вещей (InsurgencySystem). */
  private wornCover(): void {
    const text = this.insurgency.wornCover(this.player);
    if (text) this.bus.emit('log', { text, kind: 'world' });
  }

  /** Инвентарь: снять надетое в рюкзак. */
  takeOffGear(slot: GearSlot): void {
    if (!this.player.alive) return;
    const id = this.player.gear[slot];
    const err = takeOff(this.player, slot);
    this.bus.emit('log', { text: err ?? `Вы сняли: ${id ? ITEMS[id].name : ''}.`, kind: 'system' });
    if (!err) this.wornCover();
  }

  /** Инвентарь: что рядом — тела и вещи на земле (systems/GroundItems). */
  nearby(): NearbySource[] {
    return this.player.alive ? this.ai.ground.around(this.player) : [];
  }

  /** Итог действия с вещами — в журнал; удалось — проверить маскировку из надетого. */
  private handled(r: { ok: boolean; text: string }): void {
    if (r.text) this.bus.emit('log', { text: r.text, kind: 'system' });
    if (r.ok) this.wornCover();
  }

  /** Инвентарь: выбросить из рюкзака или рук; снять надетое и выбросить. */
  dropItem(id: ItemId, qty: number): void {
    this.handled(this.ai.ground.drop(this.player, id, qty));
  }

  dropWorn(slot: GearSlot): void {
    this.handled(this.ai.ground.dropWorn(this.player, slot));
  }

  /** Инвентарь: взять рядом одну вещь (стопку или qty штук), всё сразу или надеть, не кладя в рюкзак. */
  takeNear(src: NearbySource, item: NearbyItem, qty: number): void {
    this.handled(this.ai.ground.take(this.player, src, item, qty));
  }

  takeAllNear(src: NearbySource): void {
    this.handled(this.ai.ground.takeAll(this.player, src));
  }

  wearNear(src: NearbySource, item: NearbyItem): void {
    this.handled(this.ai.ground.wear(this.player, src, item));
  }

  /** Инвентарь: выбрать гранату для T. */
  chooseGrenade(id: GrenadeId): void {
    if (this.player.inventory.has(id)) this.player.grenadeKind = id;
  }

  /** Взять оружие в руки (null — убрать). Житель с оружием в руках — нарушитель. */
  equipItem(id: WeaponId | null): void {
    if (!this.player.alive) return;
    this.combat.equip(this.player, id);
  }

  say(text: string): void {
    this.chat.submit(this.player, text);
  }

  focusGame(): void {
    this.canvas.focus();
  }

  /**
   * Меню организации ВС (панель J, systems/CpOrg.ts): сводка, преступления, ориентировки, штат; приказы о составе —
   * с ORG.manageFrom, не чаще ORG.cooldown с.
   */
  readonly org: OrgSource = {
    summary: () => orgSummary(this.ai),
    crimes: () => orgCrimes(this.ai),
    wanted: () => orgWanted(this.ai),
    staff: () => orgStaff(this.ai, this.player),
    manager: () => this.player.faction === 'cp' && cpUnit(this.player.rank).command >= ORG.manageFrom,
    order: (id, kind) => {
      const t = this.ai.entities.list.find((c) => c.id === id && c.alive);
      if (!t) return 'Юнит не найден.';
      if (this.ai.law.now < this.orderReady) return 'Приказы — по одному: подождите секунду.';
      this.orderReady = this.ai.law.now + ORG.cooldown;
      const msg = orgOrder(this.ai, this.player, t, kind);
      this.bus.emit('log', { text: msg, kind: 'law' });
      return msg;
    },
  };
  private orderReady = 0;

  /** Знакомые игрока (панель K): кто его знает и как относится. */
  contacts(): PersonInfo[] {
    return this.ai?.relations?.enabled ? this.ai.relations.contacts(this.player) : [];
  }

  shopPrice(id: ItemId): number | undefined {
    // Лавка проспекта: цена зависит от того, как продавец относится к покупателю.
    const street = this.ui.shop.kind === 'street' ? this.ui.shop.street : null;
    const v = street && street.sub !== 'cwu' && street.vendor?.alive ? street.vendor : null;
    const mul = v && this.ai.relations?.enabled ? this.ai.relations.priceMul(v, this.player) : 1;
    // Частная лавка ставит свою цену (systems/Commerce).
    return this.economy.shopPrice(this.player, id, mul * (street ? this.ai.shops.mulOf(street, id) : 1));
  }

  /** Чья лавка (панель лавки): казённая точка ТС или частная — с подсказкой; без торговли — ничего. */
  shopOwner(street: StreetShop): { title: string; hint: string } | null {
    return this.ai.commerce?.enabled ? this.ai.commerce.ownerOf(street) : null;
  }

  buyBlack(k: number): string | null {
    // Чёрный рынок — барыга в своей хате (стволы и гранаты — что принесли).
    return this.ai.fence?.present ? this.ai.fence.buy(this.player, k) : this.economy.buyBlack(this.player, k);
  }

  blackInStock(k: number): boolean {
    return this.ai.fence?.present ? this.ai.fence.inStock(k) : true;
  }

  hotGoods(): { n: number; id: ItemId; price: number; whose: string; mine: boolean }[] {
    const H = this.ai.hotGoods;
    return H?.enabled ? H.list.map((q) => ({ n: q.n, id: q.id, price: q.price, whose: H.whose(q), mine: q.unit === this.player.pid })) : [];
  }

  buyHot(n: number): string | null {
    return this.ai.hotGoods.buy(this.player, n);
  }

  sellItem(id: ItemId): string | null {
    return this.ai.fence?.present ? this.ai.fence.sell(this.player, id) : this.economy.sellBlack(this.player, id);
  }

  get blackMarketCounter(): { x: number; y: number } | null {
    return this.insurgency?.market ?? null;
  }

  buyItem(id: ItemId): string | null {
    // Лавка проспекта: продавец на месте, товар есть — единица запаса уходит.
    const street = this.ui.shop.kind === 'street' ? this.ui.shop.street : null;
    if (street) return this.ai.shops.buy(this.player, street, id);
    return this.economy.buy(this.player, id);
  }

  /** Возрождение игрока после гибели: прежняя роль, штраф к токенам. */
  private respawn(): void {
    const p = this.player;
    // Силовой блок не возрождается: погибший ВС (и курсант) — в городе появляется новый житель.
    if (this.role?.faction === 'cp') {
      this.civilName = randomName(this.rng);
      // Новый человек с новым именем: прежние знакомые его не узнают, он их — тоже.
      this.ai.relations.forget(p.pid);
      this.role = { faction: 'citizen', rank: 0, division: null, profession: DEFAULT_PROFESSION.citizen ?? null };
      this.applyRole('citizen', 0, null, true, this.role.profession ?? null);
      this.bus.emit('announce', { text: 'Ваш юнит погиб. ВС не возрождаются — вы новый житель города' });
      this.bus.emit('log', { text: 'Силовой блок не возрождается: должность займёт младший по званию. Вы — новый гражданин. Хотите снова служить — академия ВС (нужна лояльность).', kind: 'system' });
      this.save();
      return;
    }
    const money = Math.floor(p.money * (1 - ECONOMY.deathTokenLoss));
    const r = this.role ?? { faction: 'citizen' as FactionId, rank: 0, division: null, profession: null };
    // Профессию — тоже: иначе бандит, вор или курьер очнулся бы простым гражданином.
    this.applyRole(r.faction, r.rank, r.division, false, r.profession ?? null);
    this.ai.ledger.set(p, money, 'death');
    this.bus.emit('log', { text: `Вы очнулись. Потеряно ${Math.round(ECONOMY.deathTokenLoss * 100)}% токенов.`, kind: 'system' });
  }

  /**
   * GRID: поставить бетонный блок перед собой (не больше трёх — старый убирается).
   * Возвращает текст ошибки или null.
   */
  placeBarrier(): string | null {
    const p = this.player;
    const ts = this.map.tileSize;
    const tx = Math.floor((p.x + Math.cos(p.facing) * 28) / ts);
    const ty = Math.floor((p.y + Math.sin(p.facing) * 28) / ts);
    const t = this.map.tileAt(tx, ty);
    const allowed = t === T.FLOOR || t === T.STREET || t === T.BUNKER || t === T.PLAZA || t === T.WASTE;
    if (!allowed) return 'Сюда блок не поставить.';
    const cx = (tx + 0.5) * ts;
    const cy = (ty + 0.5) * ts;
    if (this.entities.near(cx, cy, 20).length > 0) return 'Место занято.';
    const i = ty * this.map.width + tx;
    this.map.tiles[i] = T.BARRIER;
    this.placedBarriers.push(i);
    if (this.placedBarriers.length > 3) {
      const old = this.placedBarriers.shift()!;
      this.map.tiles[old] = T.BUNKER;
      this.refreshTile(old);
    }
    this.refreshTile(i);
    return null;
  }

  private refreshTile(i: number): void {
    const w = this.map.width;
    const x = i % w;
    const y = (i - x) / w;
    this.nav.refresh(x - 1, y - 1, x + 1, y + 1);
    this.mapRenderer.refresh(x, y);
    this.rays.refresh(x, y);
  }

  /** Решение игрока-ВС по проверке документов (панель или клавиши 1/2/3). */
  /** Терминал кодов тревоги в кабинете Коменданта. */
  setAlertCode(code: AlertCode): void {
    const err = this.war.setCode(code, this.player);
    if (err) this.bus.emit('log', { text: err, kind: 'system' });
  }

  resolveCheck(target: Character, choice: CheckChoice): void {
    this.playerCtl.resolve(this.player, target, choice, this.ai);
  }

  /** Где и когда (время боя) последний раз считали область видимости для тумана. */
  private readonly sightAt = { x: NaN, y: NaN, r: 0, t: -1e9 };

  /**
   * Область видимости игрока для тумана (только отрисовка): пересчёт, когда игрок сдвинулся или сменился радиус, а стоит —
   * раз в VISION.fogRefresh с (двери, дым). Кого видит игрок (Character.visible) — в тике логики, updateVisibility.
   */
  private refreshSight(): void {
    const p = this.player;
    const r = this.sightRadius;
    const S = this.sightAt;
    const now = this.combat.now;
    if (p.x === S.x && p.y === S.y && r === S.r && now - S.t < VISION.fogRefresh && now >= S.t) return;
    this.sight.compute(this.map, p.x, p.y, r, VISION.wallBleed);
    S.x = p.x;
    S.y = p.y;
    S.r = r;
    S.t = now;
  }

  /** Кого видит игрок: прямая видимость до кружка в пределах дальности обзора. */
  /** Радиус обзора игрока: в канализации темно — видно меньше. */
  private get sightRadius(): number {
    return this.map.levelAt(this.player.x, this.player.y) === 'sewer' ? VISION.sewerRadius : VISION.radius;
  }

  /** Вид смены на въездном КПП (null — не за окном): двор виден весь, без тумана. */
  private get atDesk(): typeof ENTRY_SHIFT.eye | null {
    return !this.arena && this.ai?.entry?.present && this.ai.entry.desk.active ? ENTRY_SHIFT.eye : null;
  }
  private deskView = false;

  private seeEntry(): void {
    const P = this.map.poisOf('entry')[0];
    const { explored } = this.ui.mapView;
    if (P && explored) for (let y = P.y; y < P.y + P.h!; y++) explored.fill(1, y * this.map.width + P.x, y * this.map.width + P.x + P.w!);
  }

  private updateVisibility(): void {
    const yard = this.atDesk ? this.ai.entry : null;
    const p = this.player;
    const radius = this.sightRadius;
    const r2 = (radius + 20) ** 2;
    for (const c of this.entities.list) {
      if (c === p) {
        c.visible = true;
        continue;
      }
      if (yard?.holds(c)) {
        c.visible = true;
        continue;
      }
      const dx = c.x - p.x;
      const dy = c.y - p.y;
      c.visible = dx * dx + dy * dy < r2 && canSeeCircle(this.map, p.x, p.y, c.x, c.y, c.radius);
      // Чужой, присевший за бетонным блоком, не виден, пока не выстрелит.
      if (c.visible && c.crouch && FACTIONS[c.faction].authority !== FACTIONS[p.faction].authority && this.combat.concealed(c, p.x, p.y)) c.visible = false;
    }
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, RENDER.maxDpr, Math.sqrt(RENDER.maxCanvasPixels / (w * h))));
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.camera.resize(w, h, dpr);
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const g = this.ctx.createRadialGradient(cw / 2, ch / 2, Math.min(cw, ch) * 0.35, cw / 2, ch / 2, Math.hypot(cw, ch) / 2);
    // Тёплая виньетка: края темнеют в коричневое, а не в чёрное.
    g.addColorStop(0, `rgba(${COZY.vignette},0)`);
    g.addColorStop(1, `rgba(${COZY.vignette},${RENDER.vignette})`);
    this.vignette = g;
    const edge = (inner: number, color: string, a: number) => {
      const e = this.ctx.createRadialGradient(cw / 2, ch / 2, Math.min(cw, ch) * inner, cw / 2, ch / 2, Math.hypot(cw, ch) / 2);
      e.addColorStop(0, `rgba(${color},0)`);
      e.addColorStop(1, `rgba(${color},${a})`);
      return e;
    };
    const SV = RENDER.suppressVignette;
    const DS = RENDER.downedScreen;
    this.pressVignette = edge(SV.inner, SV.color, SV.alpha);
    this.downVignette = edge(DS.inner, DS.color, DS.alpha);
  }

  /** Раунд окончен — перезапустить карту в начале следующего тика. */
  private restartPending = false;

  /** Экспериментальный режим «отряд на отряд» (null — обычная игра в городе). */
  arena: SquadArena | null = null;

  get inArena(): boolean {
    return this.arena !== null;
  }

  /**
   * «Отряд на отряд»: город пустеет (жители, ВС, армия, подполье уходят; война и подполье стоят),
   * два отряда сходятся на пограничном КПП, игрок — в своём. Игра в этом режиме не сохраняется.
   */
  startArena(side: ArenaSide): void {
    this.save();
    // Отложенное до паузы — ещё с прежним городом.
    this.finishRest();
    for (const c of [...this.entities.list]) if (!c.isPlayer) this.entities.remove(c);
    this.combat.corpses.length = 0;
    this.gore.clear();
    this.war.command.paused = true;
    this.war.reinforcements = false;
    this.insurgency.paused = true;
    this.ai.radio.enabled = false;
    this.ai.talk.enabled = false;
    this.ai.relations.enabled = false;
    if (this.ai.senses) this.ai.senses.enabled = false;
    if (this.ai.suspects) this.ai.suspects.enabled = false;
    if (this.ai.escalation) this.ai.escalation.enabled = false;
    if (this.ai.sectors) this.ai.sectors.enabled = false;
    if (this.ai.memorials) this.ai.memorials.enabled = false;
    if (this.ai.hoods) this.ai.hoods.enabled = false;
    if (this.ai.crowd) this.ai.crowd.enabled = false;
    if (this.ai.hospital) this.ai.hospital.enabled = false;
    if (this.ai.response) this.ai.response.enabled = false;
    if (this.ai.pursuit) this.ai.pursuit.enabled = false;
    if (this.ai.search) this.ai.search.enabled = false;
    if (this.ai.codeSeven) this.ai.codeSeven.enabled = false;
    if (this.ai.gangAid) this.ai.gangAid.enabled = false;
    if (this.ai.beats) this.ai.beats.enabled = false;
    if (this.ai.deployment) this.ai.deployment.enabled = false;
    if (this.ai.casework) this.ai.casework.enabled = false;
    if (this.ai.suspicion) this.ai.suspicion.enabled = false;
    if (this.ai.informants) this.ai.informants.enabled = false;
    if (this.ai.underworld) this.ai.underworld.enabled = false;
    if (this.ai.surveillance) this.ai.surveillance.enabled = false;
    if (this.ai.command) this.ai.command.enabled = false;
    if (this.ai.dayPlan) this.ai.dayPlan.enabled = false;
    if (this.ai.protests) this.ai.protests.enabled = false;
    this.ai.ledger.enabled = false;
    if (this.ai.needs) this.ai.needs.enabled = false;
    if (this.ai.commerce) this.ai.commerce.enabled = false;
    if (this.ai.rations) this.ai.rations.enabled = false;
    if (this.ai.barracks) this.ai.barracks.enabled = false;
    if (this.ai.earnings) this.ai.earnings.enabled = false;
    if (this.ai.workshop) this.ai.workshop.enabled = false;
    this.ui.roles.close();
    // Учения — все рядом: без упрощённой симуляции.
    this.ai.lod = null;
    this.arena = new SquadArena(this.ai, side, this.player);
    this.arena.startRound();
    this.camera.snapTo(this.player.x, this.player.y);
    this.bus.emit('announce', { text: `Отряд на отряд · вы — ${ARENA.sideNames[side]}` });
    this.canvas.focus();
  }

  /** Выйти из «отряд на отряд»: тот же город заново, игрок — каким был до учений (startArena его сохранил). */
  leaveArena(): void {
    this.arena = null;
    this.reopenCity();
    this.canvas.focus();
  }

  /**
   * Игроку ВС — форма его юнита по частям (config/uniforms.ts): при назначении, повышении, присяге; бойцу армии
   * сопротивления — экипировка профессии (REBEL_KITS). В маскировке не трогаем: на нём чужая форма.
   */
  private syncUniform(): void {
    const p = this.player;
    if (p.disguised) return;
    const key = p.faction === 'cp' ? cpUnit(p.rank).unit : p.faction === 'rebel' && p.profession && REBEL_KITS[p.profession] ? `r:${p.profession}` : null;
    if (key === p.kitUnit) return;
    if (!key) p.kitUnit = null;
    else if (p.faction === 'cp') issueUniform(p, cpUnit(p.rank).unit);
    else issueKit(p, key, REBEL_KITS[p.profession!]!);
  }

  /**
   * Что осталось от тика (по порядку): интерфейс (сразу после отрисовки, в том же кадре) → жизнь города → решения NPC на следующий
   * тик. Картинке этого кадра оно не нужно, поэтому считается в паузе после него, кусками (GameLoop.ahead); не успело — в начале
   * следующего тика.
   */
  private rest: 'hud' | 'city' | 'minds' | null = 'minds';

  /** Досчитать отложенное — до срока until (мс performance.now()). true — осталось ещё. */
  private finishRest(until = Infinity): boolean {
    const dt = this.loop.step;
    // Упавший шаг не повторяется: очередь двигается до работы.
    if (this.rest === 'hud') {
      this.rest = this.arena ? 'minds' : 'city';
      const past = this.uiDt;
      this.uiDt = 0;
      this.ui.update(this.player, this.law.now, past);
      if (performance.now() >= until) return true;
    }
    if (this.rest === 'city') {
      if (!this.world.tickCity(dt, until)) return true;
      this.rest = 'minds';
      if (performance.now() >= until) return true;
    }
    if (this.rest === 'minds') {
      if (!this.world.think(dt, until)) return true;
      this.rest = null;
    }
    return false;
  }

  /**
   * Тик в кадре: ввод, решённое NPC — в дело, бой, камера; остальное — в паузу после кадра (rest). last — последний тик
   * перед отрисовкой: интерфейс и звук обновляются на нём.
   */
  private update(dt: number, last = true): void {
    if (this.restartPending) {
      this.restartPending = false;
      this.regenerate();
      this.bus.emit('announce', { text: 'Новый город · раунд заново' });
      this.save();
      return;
    }
    this.touch.update(this.player, dt);
    // Пауза (P): мир стоит, отрисовка идёт.
    if (this.input.wasPressed('pause') && !this.ui.chat.isOpen) {
      this.paused = !this.paused;
      this.ui.setPaused(this.paused);
    }
    // Пауза клавишей P или открытое меню — мир стоит.
    if (this.paused || this.ui.menu.isOpen) {
      this.input.endTick();
      return;
    }
    this.finishRest();
    this.syncUniform();
    this.autosave(dt, last);
    this.time += dt;
    this.ai.time = this.time;
    // Телефон: стики и кнопки → Input (шаг, прицел, огонь) — до управления игроком.
    this.touch.tick(this.player, this.combat.now);
    this.playerCtl.update(this.player, this.ai, dt);
    // Фокус упрощённой симуляции — игрок; радиус не меньше половины обзора камеры с запасом (прицел отдаляет).
    const lod = this.ai.lod;
    if (lod) {
      lod.x = this.player.x;
      lod.y = this.player.y;
      const r = Math.max(LOD.radius, Math.hypot(this.camera.viewWidth, this.camera.viewHeight) / 2 + LOD.margin);
      lod.r2 = r * r;
      lod.farR2 = (r * LOD.farMul) ** 2;
    }
    this.lookAround();
    // Мир логики (core/World.ts): NPC уже решили (finishRest) — двери, физика, закон, бой.
    this.world.act(dt, this.player);
    this.particles.update(this.combat, this.player, dt);
    if (!this.arena) this.updateHints(dt);
    this.gore.update(this.combat, this.entities.list, this.map, dt);
    if (this.arena) {
      // Город пуст: работают только бой, двери, закон и сам режим.
      this.arena.update(dt);
      this.updateVisibility();
      this.finishTick(dt, last);
      return;
    }
    // Красный код (штурм Управы) — возрождения нет ни у кого, игрока тоже.
    if (!this.player.alive && this.combat.now >= this.player.respawnAt && this.war.code !== 'red') this.respawn();
    this.updateVisibility();
    this.finishTick(dt, last);
  }

  /** Живые улицы (systems/StreetScenes): что сейчас на экране — людей ставят там, где игрок не видит; и какая погода. */
  private readonly eye = { x: 0, y: 0, hw: 0, hh: 0, all: false };
  private lookAround(): void {
    const S = this.ai.scenes;
    if (!S.enabled) return;
    const { camera, eye } = this;
    // Каждый вход в город — другие компании и разговоры: город после загрузки заселяется одинаково.
    if (!S.eye && !this.arena) for (let k = Date.now() % 97; k > 0; k--) S.rng.next();
    eye.x = camera.x;
    eye.y = camera.y;
    eye.hw = camera.viewWidth / 2;
    eye.hh = camera.viewHeight / 2;
    S.eye = this.arena ? null : eye;
    S.rain = this.weather.state.rain;
  }

  /** Игровое время с прошлого обновления интерфейса, с. */
  private uiDt = 0;

  /**
   * Камера, зоны, клавиши интерфейса — в конце тика (и в обычной игре, и в «отряд на отряд»). Карта, HUD и звук — раз
   * в кадр, после последнего его тика (rest): когда кадр тянется и тиков в нём несколько, лишняя работа не тянет его
   * ещё дальше.
   */
  private finishTick(dt: number, last: boolean): void {
    const m = this.input.mouseInside
      ? this.camera.screenToWorld(this.input.mouseX, this.input.mouseY)
      : { x: this.player.x, y: this.player.y };
    // Сменил уровень (люк) — камера сразу на месте, без «полёта» через всю карту.
    const level = this.map.levelAt(this.player.x, this.player.y);
    if (level !== this.level) {
      this.level = level;
      this.camera.snapTo(this.player.x, this.player.y);
    }
    this.camera.follow(this.player.x, this.player.y, m.x, m.y, dt, this.map.levelBounds(level), this.player.aiming, this.player.gaitVx, this.player.gaitVy, this.player.fit ? this.player.shock : 0);
    // Смена у окна въездного КПП: вид на двор, а не на себя.
    const desk = this.atDesk;
    if (desk) {
      const at = this.ai.entry.at(desk.left, desk.top);
      this.camera.fix(at.x, at.y, desk.span * this.map.tileSize);
    } else if (this.deskView) this.camera.snapTo(this.player.x, this.player.y);
    this.deskView = !!desk;
    this.zones.update(this.map, this.player, dt);
    this.ambience.update(this.camera.view(1), dt, this.lighting.darkness(this.time));
    if (this.ai.scenes.enabled && !this.arena) this.critters.update(dt, this.eye, { map: this.map, entities: this.entities, player: this.player, scenes: this.ai.scenes, shots: this.combat.shots, hour: this.ai.routine.hour(), now: this.law.now });
    this.autoLite(dt);
    if (this.input.wasPressed('debug')) this.debug.enabled = !this.debug.enabled;
    if (this.input.wasPressed('devPanel')) this.ui.dev.toggle();
    if (this.input.wasPressed('help')) this.ui.help.toggle();
    if (this.input.wasPressed('bigMap')) this.ui.mapView.toggleBig();
    if (this.input.wasPressed('contacts') && !this.ui.chat.isOpen && !this.ui.roles.isOpen) this.ui.contacts.toggle();
    if (this.input.wasPressed('org') && !this.ui.chat.isOpen && !this.ui.roles.isOpen) {
      // Меню организации — только у ВС (курсанту — ещё рано).
      if (this.player.faction === 'cp' && !this.player.cadet) this.ui.org.toggle();
      else this.bus.emit('log', { text: 'Меню организации (J) — для сотрудников Внутренней стражи.', kind: 'system' });
    }
    // Сменил сторону — меню организации закрыть.
    if (this.ui.org.isOpen && this.player.faction !== 'cp') this.ui.org.toggle(false);
    if (this.input.wasPressed('zoom')) {
      const k = this.camera.cycleZoom();
      const name = CAMERA.zoomNames[this.camera.zoomLevel] ?? '';
      this.saveZoom();
      this.bus.emit('log', { text: `Камера: ${name} (×${k}) · колесо мыши — ближе/дальше`, kind: 'world' });
    }
    // Колесо мыши над миром — масштаб; открыто колесо оружия — листает стволы (PlayerController).
    if (!this.wheel.open && this.camera.wheelZoom(this.input.wheelPx)) this.saveZoom();
    // Чат: Enter — открыть, «/» — открыть с командой.
    if (!this.ui.chat.isOpen && !this.ui.roles.isOpen && (this.input.wasPressed('chat') || this.input.wasPressed('command'))) {
      const slash = this.input.wasPressed('command');
      this.input.releaseAll();
      this.ui.chat.open(slash ? '/' : '');
    }
    if (this.input.wasPressed('flashlight') && !this.ui.chat.isOpen) {
      this.flashlights.player = !this.flashlights.player;
      this.bus.emit('log', { text: this.flashlights.player ? 'Фонарик включён (I).' : 'Фонарик погашен (I).', kind: 'system' });
    }
    if (this.input.wasPressed('mute')) {
      const muted = this.ui.audio.toggle();
      this.bus.emit('log', { text: muted ? 'Звук выключен (N).' : 'Звук включён (N).', kind: 'system' });
    }
    this.uiDt += dt;
    this.rest = last ? 'hud' : this.arena ? 'minds' : 'city';
    this.input.endTick();
  }

  /** Колесо оружия открыто (мир замедлен); когда был прошлый кадр (реальное время, мс) — для замирания от удара. */
  private wheelSlow = false;
  private lastFrame = 0;
  private peekAt = 0;

  /** Замедление времени: колесо оружия и замирание кадра от удара в ближнем бою (Particles.hitstop). */
  private applyTimeScale(): void {
    this.loop.timeScale = this.particles.hitstop > 0 ? Math.min(this.baseScale, MELEE.hitstop.scale) : this.baseScale;
  }

  /** Ход времени без замираний: колесо оружия — медленнее, сон игрока в кровати — быстрее (Furnishings.timeMul). */
  private get baseScale(): number {
    return this.wheelSlow ? HUD.wheel.slow : (this.ai?.furnishings?.timeMul ?? 1);
  }

  /** Тряска экрана: взрывы, свои выстрелы, попадания (сдвиг вида, не камеры; px экрана). */
  private shake(v: View): void {
    // Толчок с направлением (визуал веса): отдача назад по линии огня, удар пули — по её ходу; px мира.
    v.left += this.particles.kickX;
    v.top += this.particles.kickY;
    // Пьяный: вид плывёт (systems/Tavern).
    if (this.player.drunk > 0.12) {
      const w = drunkSway(this.player.drunk, this.combat.now);
      v.left += w.x;
      v.top += w.y;
    }
    // Ранен (IMPACT.shock.screen): вид мелко дрожит, пока шок не пройдёт.
    const hurt = this.camera.hurt;
    if (hurt > 0.02) {
      const S = IMPACT.shock.screen;
      const w = this.combat.now * Math.PI * 2 * S.tremorFreq;
      const k = (S.tremor * hurt * hurt * this.camera.dpr) / v.scale;
      v.left += (Math.sin(w) + 0.6 * Math.sin(w * 1.73 + 0.8)) * k;
      v.top += (Math.cos(w * 1.19) + 0.6 * Math.sin(w * 2.11 + 2.1)) * k;
    }
    const a = this.particles.shake;
    if (a <= 0.05) return;
    const t = this.combat.now * 60;
    v.left += (Math.sin(t * 1.7) * a) / v.scale;
    v.top += (Math.cos(t * 2.3) * a) / v.scale;
  }

  /**
   * Крыши: дом, где игрок (и на пороге), — в разрезе; плавное снятие и возврат крыш по реальному времени кадра; при
   * первом кадре на карте и после прыжка (люк, тюрьма, больница, смена роли) — дома вокруг игрока сразу в кэш
   * (дальше — по бюджету кадра), иначе вместо города — цветные заглушки.
   */
  private updateRoofs(): void {
    const R = this.roofs;
    const p = this.player;
    if (!this.roofsWarm || Math.hypot(p.x - this.roofX, p.y - this.roofY) > FACADES.layer.jump) {
      R.prebuild(p.x, p.y);
      this.roofsWarm = true;
    }
    this.roofX = p.x;
    this.roofY = p.y;
    R.setCut(p.alive || p.downed ? R.buildingAtPoint(p.x, p.y) : -1);
    const now = performance.now();
    R.update(Math.min(0.1, Math.max(0, (now - this.roofClock) / 1000)));
    this.roofClock = now;
  }

  private roofClock = 0;
  /** Где был игрок прошлый кадр: прыжок дальше FACADES.layer.jump — крыши на новом месте строятся сразу. */
  private roofX = 0;
  private roofY = 0;
  /** Под открытым меню мир стоит: город перерисовывается редко (последний кадр остаётся на холсте). */
  private menuFrameAt = 0;
  private menuFrameSize = '';

  /** Рисует ли зал бара макет дома (в тесном городе — сам TavernRenderer). */
  private barModel(): boolean {
    const m = this.ai.tavern.middle;
    return this.ai.tavern.present && this.interiors.has(this.roofs.buildingAtPoint(m.x, m.y));
  }

  /** Люди дома, в окно которого игрок заглядывает: под крышей их обычно не рисуют. */
  private drawInside(g: CanvasRenderingContext2D, u: View, inside: (c: Character) => boolean, alpha: number): void {
    const list = this.entities.list.filter((c) => !c.isPlayer && inside(c));
    // Бар: стулья, кружки, шары и огонь — не на макете, их рисует он сам.
    const bar = this.ai.tavern;
    if (bar.present && this.roofs.buildingAtPoint(bar.middle.x, bar.middle.y) === this.interiors.peek.house) this.tavernView.drawGround(g, u, bar, this.law.now, false, true, this.ai.furnishings.lit);
    const seen = list.map((c) => c.visible);
    for (const c of list) c.visible = true;
    this.entityRenderer.drawBodies(g, u, list, alpha, true, this.law.now);
    list.forEach((c, i) => { c.visible = seen[i]; });
  }

  /**
   * Нарисуют ли на холсте что-нибудь между двумя заходами лучей: горящие окна, фонарики, пули, частицы, дроны. Нет —
   * освещённый кадр не ходит с видеокарты на холст и обратно. Сомнение — в пользу «да»: лишний заход дороже, но верен.
   */
  private drawsBetween(v: View, lamps: number, dark: number, torches: readonly Torch[]): boolean {
    if (lamps > 0.02 || dark >= COZY.fireflies.dark || (dark > 0.1 && torches.some((t) => t.beam))) return true;
    const C = this.combat;
    const e = C.fx[C.fx.length - 1];
    if ((e && C.now - e.t < 1) || C.melee.swings.length || this.effects.shooting(C) || this.particles.active(v)) return true;
    const near = (q: { x: number; y: number }): boolean => {
      const x = (q.x - v.left) * v.scale;
      const y = (q.y - v.top) * v.scale;
      const m = 40 * v.scale;
      return x > -m && y > -m && x < v.width + m && y < v.height + m;
    };
    return this.ai.scanners.list.some(near);
  }

  private priming = false;

  /**
   * Один кадр города под экраном загрузки (меню уже открыто): куски карты, крыши, программы видеокарты и первые спрайты
   * готовятся здесь, а не рывком на секунду после «Продолжить».
   */
  prime(): void {
    this.priming = true;
    try {
      this.render(1);
    } catch {
      // Причину покажет обычный кадр.
    }
    this.priming = false;
  }

  private render(alpha: number): void {
    // На паузе мир стоит между тиками: доля до следующего бежит вхолостую и трясла бы идущих.
    this.loop.calm = this.paused || this.ui.menu.isOpen;
    if (this.loop.calm) alpha = 1;
    if (this.tainted) {
      this.tainted = false;
      this.ctx.reset?.();
      this.menuFrameSize = '';
    }
    // Главное меню закрывает город целиком (заставка, ui/title) — его не рисуем.
    if (this.ui.menu.isMain && !this.priming) return this.ui.menu.frame();
    if (this.ui.menu.isOpen && !this.priming) {
      const ms = performance.now();
      const size = `${this.ctx.canvas.width}x${this.ctx.canvas.height}`;
      if (size === this.menuFrameSize && ms - this.menuFrameAt < 500) return;
      this.menuFrameAt = ms;
      this.menuFrameSize = size;
    } else this.menuFrameSize = '';
    const ctx = this.ctx;
    // Замирание от удара идёт в реальном времени (логика в это время почти стоит).
    const ms = performance.now();
    if (this.particles.hitstop > 0) {
      this.particles.hitstop = Math.max(0, this.particles.hitstop - Math.min(0.1, (ms - this.lastFrame) / 1000));
      this.applyTimeScale();
    } else if (this.loop.timeScale !== this.baseScale) this.applyTimeScale();
    this.lastFrame = ms;
    const v = this.camera.view(alpha);
    this.shake(v);
    snapView(v);
    // Смена у окна: низ экрана закрыт столом — двор под ним не рисуем.
    if (this.atDesk && this.ui.entry.isOpen) v.height = Math.min(v.height, Math.ceil(v.height * this.ui.entry.yard) + 4);
    const dpr = this.camera.dpr;
    const sewer = this.level === 'sewer';
    // Погода на этот кадр (по игровому времени): её читают свет суток, тени, мостовая, воздух, звук.
    const wx = this.weather.update(this.time);
    // Дождь, рябь, листва и облака текут плавно и между тиками логики.
    const flow = alpha * this.loop.step;
    const showAll = this.debug.enabled;
    // Лучи (world/rays): свет, тени от солнца, лужи и пламя этого кадра считает видеокарта.
    const rays = this.rays.active;
    this.weatherView.rays = this.effects.rays = rays;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = RENDER.background;
    ctx.fillRect(0, 0, v.width, v.height);
    // Чья крыша снята — до карты: внутри открытого дома вместо её пола и стен — макет (world/interior).
    const roofs = this.roofs.enabled && !sewer;
    if (roofs) this.updateRoofs();
    // Тени от зданий по солнцу (в кусках карты); без освещения солнце стоит, в канализации — без теней.
    this.mapRenderer.flowing = rays;
    this.mapRenderer.draw(ctx, v, rays || this.level === 'sewer' || !this.fx.sunShadows ? null : this.lighting.enabled ? dayFraction(this.time) : LIGHTING.sun.still, wx.overcast * WEATHER.overcast.shadows);
    // Казённые здания: стены и неподвижную мебель рисует макет дома, их слои — только то, что меняется.
    this.prisonView.bare = this.academyView.bare = this.hospitalView.bare = this.arsenalView.bare = roofs && this.interiors.on;
    // Мокрая мостовая, лужи, рябь и брызги — по земле, до мебели и людей (свет суток их потом окрасит).
    if (!sewer) this.weatherView.drawGround(ctx, v, wx, this.time + flow);
    this.drawTerminal(v);
    this.gore.drawGround(ctx, v);
    this.sceneView.drawChalk(ctx, v, this.ai.sceneWork.chalks, this.law.now, this.map);
    this.effects.drawGround(ctx, v, this.combat, this.economy, this.law.now, this.map, this.insurgency.cache);
    if (!sewer) this.nookView.draw(ctx, v, this.ai.households);
    if (!sewer) this.homeView.draw(ctx, v, this.ai.homeCare, this.ai.homeMarket, this.map);
    this.groundView.draw(ctx, v, this.ai.ground);
    this.effects.drawLabor(ctx, v, this.labor, this.economy.rationStock, this.law.now);
    this.arsenalView.drawGround(ctx, v, this.ai.arsenal, this.map.tileSize, this.law.now);
    this.prisonView.drawGround(ctx, v, this.ai.prison, this.law.cells, this.map, this.law.evidence.size, this.law.now);
    this.academyView.drawGround(ctx, v, this.ai.academy, this.map, this.law.now);
    if (!sewer) this.precinctView.drawGround(ctx, v, this.ai.precinct, this.map);
    if (!sewer) this.entryView.drawGround(ctx, v, this.ai.entry, this.map);
    this.hospitalView.drawGround(ctx, v, this.ai.hospital, this.map);
    this.dugoutView.drawGround(ctx, v, this.war.dugouts, this.map);
    this.portView.drawGround(ctx, v, this.port, this.map.tileSize);
    this.portView.drawCargo(ctx, v, this.ai.supply);
    // Тени вертолётов десанта и пыль от винта — на земле, до людей.
    if (!sewer) this.heliView.drawGround(ctx, v, this.ai.airlift);
    // Мебель под крышей, которая на месте, не рисуется (её закроет крыша); в домах-макетах она уже на макете.
    this.furnishings?.draw(ctx, v, roofs ? (id) => this.roofs.alphaOf(id) >= 1 || this.interiors.has(id) : null);
    this.portView.drawShopGoods(ctx, v, this.ai.shops.shops, (sh) => roofs && this.interiors.hasShop(sh));
    const bar = this.ai.tavern;
    const barHidden = sewer || (roofs && bar.present && this.roofs.roofAlpha(bar.middle.x, bar.middle.y) >= 1);
    this.tavernView.drawGround(ctx, v, bar, this.law.now, barHidden, roofs && this.barModel(), this.ai.furnishings.lit);
    if (!rays) this.streetProps.drawTreeShadows(ctx, v, this.trees, this.map.tileSize);
    const lampsLit = this.lighting.enabled ? this.lighting.day(this.time).lamps : 1;
    this.effects.drawAvenue(ctx, v, this.ai.street.lamps, this.ai.street.benches, this.ai.street.boards, lampsLit);
    if (!sewer) this.streetProps.drawFountains(ctx, v, this.fountains, this.map.tileSize, this.law.now + flow);
    this.effects.drawBarrels(ctx, v, this.ai.street.barrels, this.law.now);
    this.effects.drawPoints(ctx, v, this.war, this.law.now);
    this.sceneView.drawClues(ctx, v, this.ai.sceneWork, this.war.scenes.list);
    this.sceneView.drawMeasures(ctx, v, this.ai.sceneWork, (c) => ({ x: lerp(c.prevX, c.x, alpha), y: lerp(c.prevY, c.y, alpha) }));
    // Оцепления (места преступлений, зоны штурма, посты районов): предметы, лента, тележки — что наряд поставил.
    const dusk = sewer || !this.lighting.enabled ? 0 : this.lighting.darkness(this.time);
    this.cordonView.collect(v, this.ai.cordons, alpha, this.law.now, dusk);
    if (!sewer) this.precinctView.collect(v, this.ai.precinct, this.law.now + flow, dusk, this.cordonView.list, this.cordonView.lights);
    if (!sewer) this.entryView.collect(v, this.ai.entry, this.law.now + flow, dusk, this.cordonView.list, this.cordonView.lights);
    if (!sewer) this.streetView.drawGround(ctx, v, this.ai.scenes, this.law.now);
    if (!sewer) this.streetView.collect(v, this.ai.scenes, this.cordonView.list);
    if (!sewer) this.critters.collect(v, this.cordonView.list);
    this.cordonView.drawGround(ctx, v);
    this.lighting.props = this.cordonView.lights;
    if (roofs) {
      this.interiors.peek.update(this.player.x, this.player.y, this.player.facing, this.player.alive && !this.player.downed ? this.roofs.buildingAtPoint(this.player.x, this.player.y) : 0, Math.min(0.05, Math.max(0, (ms - this.peekAt) / 1000)));
      this.peekAt = ms;
      this.roofs.folk = this.entities.list;
    }
    this.interiors.liveTop = (c, u, i) => this.tavernView.top(c, u, this.ai.tavern, i, this.law.now, true);
    this.interiors.collect(this.cordonView, this.entities.list);
    this.effects.drawMemorials(ctx, v, this.ai.memorials.list, this.law.now);
    this.effects.drawMines(ctx, v, this.combat, this.player, this.map);
    // Крыши и фасады (вид ¾): кто в домах — под ними, кто на улице и в доме игрока (разрез) — поверх.
    // Тени людей от солнца — на земле, до пешек (под крышей их закроет крыша).
    // С лучами их считает видеокарта.
    this.entityRenderer.raysCast = rays;
    const sun = rays ? null : this.pawnSun();
    if (sun) this.entityRenderer.drawSunShadows(ctx, v, this.entities.list, alpha, showAll, sun);
    // Столбы фонарей и деревья стоят над землёй — после крыш и фасадов (столб у стены заходит на фасад), до людей.
    const standing = () => {
      if (sewer) return;
      this.streetProps.drawLamps(ctx, v, this.ai.street.lamps, lampsLit);
      this.streetProps.drawTrees(ctx, v, this.trees, this.map.tileSize, this.law.now + flow);
    };
    this.flashlights.frame(this.law.now, this.lighting.enabled ? this.lighting.darkness(this.time) : 0, sewer);
    if (roofs) {
      this.entityRenderer.drawBodies(ctx, v, this.entities.list, alpha, showAll, this.law.now, 'under');
      this.roofs.draw(ctx, v);
      if (this.roofs.cut >= 0) this.roofs.outline(ctx, v, this.roofs.cut);
      standing();
      this.entityRenderer.drawBodies(ctx, v, this.entities.list, alpha, showAll, this.law.now, 'over');
    } else {
      standing();
      this.entityRenderer.drawBodies(ctx, v, this.entities.list, alpha, showAll, this.law.now);
    }
    this.arsenalView.drawCarried(ctx, v, this.ai.arsenal, alpha);
    // Вертолёт на площадке порта — выше людей у двери, до света суток и тумана.
    if (!sewer) this.heliView.drawLanded(ctx, v, this.ai.airlift, this.law.now);
    if (!sewer) this.critters.drawAir(ctx, v);
    this.effects.drawSmokers(ctx, v, this.entities.list, this.law.now);
    this.effects.drawNotepads(ctx, v, this.entities.list, this.combat.now, this.law.now);
    if (!sewer) this.homeView.drawFaults(ctx, v, this.ai.furnishings, this.law.now, roofs ? (x, y) => this.roofs.roofAlpha(x, y) : null);
    const ts = this.map.tileSize;
    const cells = roofs ? this.law.cells.filter((c) => !c.door || this.roofs.roofAlpha(((c.door.bounds.x0 + c.door.bounds.x1 + 1) / 2) * ts, ((c.door.bounds.y0 + c.door.bounds.y1 + 1) / 2) * ts) < 0.5) : this.law.cells;
    // В доме-макете решётки рисует он сам (world/interior/doors.ts).
    this.effects.drawPrisonBars(ctx, v, roofs ? cells.filter((c) => !c.door || !this.interiors.has(this.roofs.buildingAtPoint(c.door.x, c.door.y))) : cells, ts, this.law.now, this.doorOpen);
    this.aim.drawNpcCones(ctx, v, this.map, this.combat, this.entities.list, alpha, showAll);
    // Дымок из труб, затем свет суток и источников (умножение), свечение ламп и огня, пылинки.
    this.ambience.drawSmoke(ctx, v);
    // Капли крови в полёте — до света: ночью тёмные.
    this.gore.drawDrops(ctx, v);
    // Дым взрывов и пожаров — тоже до света: ночью тёмный, огонь его подсвечивает.
    this.particles.drawSmoke(ctx, v);
    // Туман и струи дождя — до света суток: на рассвете розовые, ночью синие, у фонарей тёплые.
    if (!sewer) {
      // Под снятой крышей не льёт.
      const dry = roofs && ((wx.rain > 0.02 && !rays) || wx.mist > 0.01) && this.interiors.shelter(ctx, v);
      this.weatherView.drawAir(ctx, v, wx, this.time + flow);
      if (dry) ctx.restore();
    }
    const under = roofs ? (x: number, y: number): number => this.roofs.roofAlpha(x, y) : null;
    const torches = this.flashlights.collect(v, this.ai.sceneWork.torches(under), under);
    this.lighting.torches = torches;
    const beam: RayInput | null = rays
      ? { view: v, alpha, time: this.time + flow, sewer, player: this.player, combat: this.combat, people: this.entities.list, weather: wx, lighting: this.lighting, shadows: this.fx.sunShadows, pawnShadows: this.fx.pawnShadows, feet: this.entityRenderer.feet, feetCount: this.entityRenderer.feetCount, life: this.fx.motes, grain: this.ambience.grainPower, barges: this.port.barges }
      : null;
    const dark = !this.lighting.enabled ? 0 : sewer ? 1 : this.lighting.darkness(this.time);
    let vignetted = true;
    const between = beam !== null && this.drawsBetween(v, sewer || !this.lighting.enabled ? 0 : this.lighting.day(this.time).lamps, dark, torches);
    if (beam) this.rays.lit(ctx, beam, between);
    else {
      vignetted = this.lighting.draw(ctx, v, this.time, this.player, this.combat, this.entities.list, sewer);
      this.lighting.drawGrade(ctx, v, this.time, sewer);
      this.lighting.drawBloom(ctx, v, this.time, sewer);
    }
    this.sceneView.drawLights(ctx, v, this.combat, torches, dark);
    if (!sewer && this.lighting.enabled) {
      const lamps = this.lighting.day(this.time).lamps;
      const f = dayFraction(this.time);
      // С крышами: окна плана — только у дома в разрезе, у остальных — горящие окна фасадов.
      const cut = this.roofs.cut;
      this.mapRenderer.drawLitWindows(ctx, v, lamps, f, roofs ? (tx, ty) => this.roofs.buildingAt(tx, ty) === cut : null);
      if (roofs) this.roofs.drawLit(ctx, v, f, lamps);
      // Отражения фонарей и окон на мокрой мостовой — сложением, поверх свечения.
      if (!beam) this.weatherView.drawReflections(ctx, v, wx, lamps, this.time, this.lighting.lightsNear(v), roofs ? (fn) => this.roofs.forEachLight(v, f, fn) : null, LIGHTING.window.color);
    }
    // Свечение посадочных маяков. Днём между заходами лучей больше ничего не рисуют — тогда оно ложится после второго: ради двух
    // красных пятен кадр у склада и тюрьмы дважды ходил с видеокарты на холст и обратно.
    const beacons = () => {
      if (sewer) return;
      this.arsenalView.drawGlow(ctx, v, this.ai.arsenal, this.law.now);
      this.prisonView.drawGlow(ctx, v, this.ai.prison, this.law.now);
    };
    const late = beam !== null && !between;
    if (!late) beacons();
    if (!sewer) {
      // В дождь пылинок у фонарей и светлячков нет.
      const dry = wx.rain < 0.1;
      if (dry && !beam) this.ambience.drawMotes(ctx, v, this.lighting.lightsNear(v), this.lighting.day(this.time).lamps, this.time);
      if (dry) this.ambience.drawFireflies(ctx, v, this.lighting.darkness(this.time), this.time);
    }
    this.particles.draw(ctx, v);
    this.effects.drawShots(ctx, v, this.combat);
    this.effects.drawFire(ctx, v, this.combat, this.entities.list, alpha, this.combat.now);
    this.effects.drawScanners(ctx, v, this.ai.scanners.list, alpha, this.law.now);
    this.aim.drawSwings(ctx, v, this.combat, alpha, showAll);
    if (beam) this.rays.finish(ctx, beam);
    if (late) beacons();
    this.refreshSight();
    const fogColor = this.fogColor(sewer);
    const memory = this.fogMemory(sewer);
    this.markExplored();
    if (!this.atDesk) this.fog.draw(ctx, v, this.sight, this.player.x, this.player.y, this.sightRadius, fogColor, roofs ? this.roofs.fogRects(v) : null, memory);
    if (roofs) {
      this.interiors.drawPlan(ctx, v, this.sight, this.player.x, this.player.y, this.sightRadius, this.ui.mapView.explored);
      this.interiors.drawPeek(ctx, v, this.law.now, dayFraction(this.time), this.lighting.enabled ? this.lighting.darkness(this.time) : 0, this.ui.mapView.explored, (g, u, inside) => this.drawInside(g, u, inside, alpha));
      this.interiors.ahead(this.player.x, this.player.y, this.player.vx, this.player.vy);
    }
    if (!sewer) this.weatherView.drawFlash(ctx, v, wx);
    this.particles.drawOver(ctx, v, this.combat);
    if (!sewer) this.arsenalView.drawShip(ctx, v, this.ai.arsenal, this.law.now);
    if (!sewer) this.heliView.drawAir(ctx, v, this.ai.airlift, this.law.now);
    this.aim.drawPlayerCone(ctx, v, this.map, this.combat, this.player, alpha, this.input.mouseInside ? this.input.mouseX * dpr : null, this.input.mouseY * dpr);
    this.tavernView.drawOver(ctx, v, bar, this.law.now, barHidden);
    this.effects.drawProgress(ctx, v, this.player, this.playerCtl.progress, this.playerCtl.zone);
    if (this.combat.dashes.on) this.effects.drawStamina(ctx, v, this.player, alpha, this.combat.now, this.combat.now - this.combat.dashes.deniedAt < DASH.deny);
    // Подробности о пешке — под курсором; на телефоне — там, где коснулись мира (TOUCH.inspect с).
    const hover = this.input.mouseInside && !this.wheel.open;
    const insp = !hover && this.input.inspect && this.input.inspect.until > performance.now() / 1000 ? this.input.inspect : null;
    const hx = hover ? this.input.mouseX * dpr : insp ? (insp.x - v.left) * v.scale : null;
    const hy = hover ? this.input.mouseY * dpr : insp ? (insp.y - v.top) * v.scale : null;
    this.entityRenderer.drawLabels(ctx, v, this.entities.list, alpha, dpr, this.law.now, showAll, this.player, hx, hy);
    if (roofs && !this.arena && !this.atDesk && this.lighting.enabled) this.streetView.drawVoices(ctx, v, this.ai.scenes, (out) => this.roofs.litWindows(v, dayFraction(this.time), out), this.law.now, dpr);
    this.tavernView.drawJobs(ctx, v, this.ai.jobs, this.ai.hands, this.player, this.map, alpha, this.law.now, barHidden);
    this.debug.draw(ctx, v, this.entities.list, this.nav, this.player, alpha, dpr);
    // Виньетка — в карте света; без прохода света (ясный день, атмосфера выключена) — своим слоем.
    if (this.vignette && this.fx.vignette && !vignetted) {
      ctx.fillStyle = this.vignette;
      ctx.fillRect(0, 0, v.width, v.height);
    }
    if (!beam) this.ambience.drawGrain(ctx, v);
    this.drawCondition(v, dpr);
    this.tavernView.drawBlackout(ctx, v, bar);
    this.effects.drawAlert(ctx, v, this.war.code, this.law.now, this.player);
    if (!sewer) this.effects.drawFrontMarkers(ctx, v, this.war, this.player, dpr, this.law.now);
    this.drawWaypoints(v, dpr);
    if (!this.arena) this.useTag.draw(ctx, v, dpr, this.player);
    const open = this.combat.melee.openings.now;
    if (open) drawOpening(ctx, v, dpr, open, this.combat.now, alpha, 'E');
    this.particles.drawHud(ctx, v, this.input.mouseInside ? this.input.mouseX * dpr : null, this.input.mouseInside ? this.input.mouseY * dpr : null, dpr);
    this.wheel.draw(ctx, v.width, v.height, dpr, this.player, this.combat);
    if (this.input.mouseInside) {
      if (this.playerCtl.nadeHeld >= 0) this.aim.drawGrenadeAim(this.ctx, v, this.combat, this.player, alpha, this.playerCtl.nadeHeld, this.input.mouseX * dpr, this.input.mouseY * dpr);
      this.aim.drawSpreadRing(this.ctx, v, this.combat, this.player, alpha, this.input.mouseX * dpr, this.input.mouseY * dpr, dpr);
      this.drawCrosshair(this.input.mouseX * dpr, this.input.mouseY * dpr, dpr);
    }
  }

  /** Первые шаги новичка: карточка слева сверху и метка (systems/FirstSteps). */
  steps: FirstSteps | null = null;
  /** Розыск в углу экрана: «?» и звёзды. */
  heat: HeatMeter | null = null;
  /** «E — …» у предмета и предупреждение о беге. */
  readonly useTag = new UseTag();
  private runWarned = false;

  /** Метка первых шагов; совпала с меткой поручения на карте — не дублируем. */
  get stepMark(): JobMark | null {
    const s = this.arena ? null : this.steps?.view;
    const m = this.ui.mapView.marker;
    if (!s?.at || (m && Math.hypot(m.x - s.at.x, m.y - s.at.y) < MINIMAP.waypoint.reach)) return null;
    return { x: s.at.x, y: s.at.y, label: s.mark };
  }

  get boards(): readonly NoticeBoard[] {
    return this.ai?.errands?.canTake(this.player) ? this.ai.street?.boards ?? [] : [];
  }

  private updateHints(dt: number): void {
    const p = this.player;
    this.steps?.update(p, dt);
    const ui = this.ui;
    const busy = ui.mapView.bigOpen || ui.entry.isOpen || ui.shop.isOpen || ui.bar.isOpen || ui.jobs.isOpen || ui.hq.isOpen || ui.gang.isOpen || ui.home.isOpen || ui.inventory.isOpen;
    this.useTag.update(dt, () => (busy ? null : this.playerCtl.hint(p, this.ai)), () => {
      if (!runWarning(p, this.ai)) return false;
      if (!this.runWarned) this.bus.emit('log', { text: RUN_WARN.first, kind: 'law', you: true });
      return (this.runWarned = true);
    });
  }

  /** Прогресс первых шагов помнит браузер (не сохранение: новая игра их не повторяет, если пройдены или скрыты). */
  private loadSteps(): StepsSave {
    try {
      return parseSteps(localStorage.getItem(FIRST_STEPS.storageKey));
    } catch {
      return parseSteps(null);
    }
  }

  private saveSteps(s: StepsSave): void {
    try {
      localStorage.setItem(FIRST_STEPS.storageKey, JSON.stringify(s));
    } catch {
      /* нет хранилища */
    }
  }

  /** Метка с большой карты, метка дела из бара и первых шагов. */
  private drawWaypoints(v: View, dpr: number): void {
    const m = this.ui.mapView.marker;
    if (m && m.level === this.level) this.drawWaypoint(v, dpr, m, MINIMAP.waypoint.color, m.name ?? 'метка');
    const j = this.jobMark;
    if (j && this.level === 'city') this.drawWaypoint(v, dpr, j, MINIMAP.waypoint.job, j.label);
    const r = this.arena ? null : this.ai?.hq?.reviews.mine.mark;
    if (r && this.level === 'city') this.drawWaypoint(v, dpr, r, MINIMAP.waypoint.review, r.label);
    const s = this.stepMark;
    if (s && this.level === 'city') this.drawWaypoint(v, dpr, s, FIRST_STEPS.color, s.label);
  }

  /** Куда идти по делу из бара (карты, стрелка у кромки). */
  get jobMark(): JobMark | null {
    return this.ai?.jobs?.markOf() ?? (this.arena ? null : this.ai?.gangs?.jobs.markOf()) ?? null;
  }

  /** Булавка на месте, за краем экрана — стрелка у кромки с расстоянием. */
  private drawWaypoint(v: View, dpr: number, m: { x: number; y: number }, color: string, name: string): void {
    const ctx = this.ctx;
    const P = MINIMAP.waypoint;
    const M = RENDER.frontMarker;
    const sx = (m.x - v.left) * v.scale;
    const sy = (m.y - v.top) * v.scale;
    const inset = M.inset * dpr;
    const meters = Math.round((Math.hypot(m.x - this.player.x, m.y - this.player.y) / this.map.tileSize) * M.metersPerTile);
    ctx.font = M.font.replace(/(\d+)px/, (_, n) => `${Number(n) * dpr}px`);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3 * dpr;
    ctx.strokeStyle = P.edge;
    ctx.fillStyle = color;
    let x = sx;
    let y = sy;
    let label = `${meters} м`;
    if (sx > inset && sy > inset && sx < v.width - inset && sy < v.height - inset) {
      // Булавка на месте.
      const r = 5 * dpr;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx - r * 0.8, sy - r * 1.6);
      ctx.arc(sx, sy - r * 1.9, r, Math.PI * 0.8, Math.PI * 0.2, false);
      ctx.closePath();
      ctx.lineWidth = 1.5 * dpr;
      ctx.stroke();
      ctx.fill();
      y = sy - r * 4.2;
      // Расстояние — над табличкой с именем, если кто-то стоит на метке.
      y -= plateClear(x - 16 * dpr, y - 7 * dpr, x + 16 * dpr, y + 7 * dpr, 2 * dpr);
    } else {
      // Стрелка у кромки по направлению на метку.
      const cx = v.width / 2;
      const cy = v.height / 2;
      const dx = sx - cx;
      const dy = sy - cy;
      const k = Math.min((cx - inset) / Math.max(1e-6, Math.abs(dx)), (cy - inset) / Math.max(1e-6, Math.abs(dy)));
      x = cx + dx * k;
      y = cy + dy * k;
      // Мини-карта и карточка первых шагов закрыли бы стрелку — ниже них.
      const B = this.ui.steps.box;
      const side = B.left > v.width / dpr / 2;
      const mini = MINIMAP.size + 16;
      if (x < (B.right + 20) * dpr && !side) y = Math.max(y, (B.bottom + 20) * dpr);
      if (x > v.width - (mini + 20) * dpr) y = Math.max(y, (Math.max(mini, side ? B.bottom : 0) + 20) * dpr);
      const ang = Math.atan2(dy, dx);
      const a = 10 * dpr;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(ang) * a, y + Math.sin(ang) * a);
      ctx.lineTo(x + Math.cos(ang + 2.5) * a, y + Math.sin(ang + 2.5) * a);
      ctx.lineTo(x + Math.cos(ang - 2.5) * a, y + Math.sin(ang - 2.5) * a);
      ctx.closePath();
      ctx.lineWidth = 1.5 * dpr;
      ctx.stroke();
      ctx.fill();
      label = `${name} · ${meters} м`;
      x -= Math.cos(ang) * 30 * dpr;
      y -= Math.sin(ang) * 18 * dpr;
    }
    ctx.lineWidth = 3 * dpr;
    ctx.strokeText(label, x, y);
    ctx.fillText(label, x, y);
  }

  /**
   * Состояние игрока на экране: под огнём — тёмные края, оглушён (попадания телом) — двоится и темнеет, ослеплён —
   * белый экран, тяжело ранен — красные края и надпись.
   */
  private drawCondition(v: View, dpr: number): void {
    const ctx = this.ctx;
    const p = this.player;
    if (p.suppress > 0.02 && this.pressVignette) {
      ctx.globalAlpha = Math.min(1, p.suppress * SUPPRESS.vignette);
      ctx.fillStyle = this.pressVignette;
      ctx.fillRect(0, 0, v.width, v.height);
      ctx.globalAlpha = 1;
    }
    // Ранили — края краснеют в такт сердцу, пока шок не пройдёт.
    if (p.shock > 0.02 && p.fit && this.downVignette) {
      const S = IMPACT.shock.screen;
      ctx.globalAlpha = Math.min(1, p.shock * S.red * (0.7 + 0.3 * Math.sin(this.combat.now * Math.PI * 2 * S.beat)));
      ctx.fillStyle = this.downVignette;
      ctx.fillRect(0, 0, v.width, v.height);
      ctx.globalAlpha = 1;
    }
    // Контузия (попадания телом): картинка двоится, края темнеют — тает вместе с оглушением.
    if (p.daze > 0.02 && p.alive) {
      const P = IMPACT.player;
      const k = Math.min(1, p.daze);
      const g = P.ghost * dpr * k;
      const t = this.combat.now;
      ctx.globalAlpha = P.ghostAlpha * k;
      ctx.drawImage(this.canvas, Math.sin(t * 5.3) * g, Math.cos(t * 4.1) * g * 0.6);
      if (this.pressVignette) {
        ctx.globalAlpha = P.dark * k;
        ctx.fillStyle = this.pressVignette;
        ctx.fillRect(0, 0, v.width, v.height);
      }
      ctx.globalAlpha = 1;
    }
    // Ослеплён светошумовой — белый экран, тает к концу слепоты.
    const blind = p.flashUntil - this.combat.now;
    if (blind > 0) {
      ctx.globalAlpha = Math.min(1, blind / RESPONSE.flash.blind) * 0.92;
      ctx.fillStyle = RENDER.flashScreen;
      ctx.fillRect(0, 0, v.width, v.height);
      ctx.globalAlpha = 1;
    }
    if (!p.alive || !p.downed || !this.downVignette) return;
    const D = RENDER.downedScreen;
    const left = Math.max(0, Math.ceil(p.downedUntil - this.combat.now));
    ctx.globalAlpha = 0.75 + 0.25 * Math.sin(this.combat.now * 3);
    ctx.fillStyle = this.downVignette;
    ctx.fillRect(0, 0, v.width, v.height);
    ctx.globalAlpha = 1;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = D.font.replace(/(\d+)px/, (_, n) => `${Number(n) * dpr}px`);
    ctx.fillStyle = D.text;
    ctx.fillText(`ТЯЖЁЛОЕ РАНЕНИЕ · ${left} с`, v.width / 2, v.height * 0.3);
    ctx.font = D.hintFont.replace(/(\d+)px/, (_, n) => `${Number(n) * dpr}px`);
    ctx.fillStyle = D.hint;
    ctx.fillText('Ждите, пока свои поднимут. WASD — ползти, E — не ждать помощи.', v.width / 2, v.height * 0.3 + 22 * dpr);
  }

  /** Терминал найма на площади. */
  private drawTerminal(v: ReturnType<Camera['view']>): void {
    const t = poiWorld(this.ai, 'recruit_terminal');
    if (!t) return;
    const ctx = this.ctx;
    const s = v.scale;
    const x = (t.x - v.left) * s;
    const y = (t.y - v.top) * s;
    ctx.fillStyle = '#1b2530';
    ctx.fillRect(x - 7 * s, y - 7 * s, 14 * s, 14 * s);
    ctx.fillStyle = RENDER.entity.terminal;
    ctx.fillRect(x - 5 * s, y - 5 * s, 10 * s, 6 * s);
    // Терминал кодов тревоги: экран цвета текущего кода (включён с терминала — мигает).
    const ct = poiWorld(this.ai, 'code_terminal');
    if (!ct) return;
    const C = RENDER.entity.codeTerminal;
    const cx = (ct.x - v.left) * s;
    const cy = (ct.y - v.top) * s;
    ctx.fillStyle = C.case;
    ctx.fillRect(cx - 6 * s, cy - 7 * s, 12 * s, 14 * s);
    ctx.strokeStyle = C.rim;
    ctx.lineWidth = Math.max(1, s);
    ctx.strokeRect(cx - 6 * s, cy - 7 * s, 12 * s, 14 * s);
    const blink = this.war.manualCode && Math.floor(this.law.now * 2) % 2 === 0;
    ctx.fillStyle = C.screen[this.war.code];
    ctx.globalAlpha = blink ? 0.45 : 1;
    ctx.fillRect(cx - 4 * s, cy - 5 * s, 8 * s, 6 * s);
    ctx.globalAlpha = 1;
    ctx.fillStyle = C.rim;
    for (let k = 0; k < 3; k++) ctx.fillRect(cx - 4 * s + k * 3 * s, cy + 3 * s, 2 * s, 2 * s);
  }

  private drawCrosshair(x: number, y: number, dpr: number): void {
    const ctx = this.ctx;
    ctx.strokeStyle = RENDER.crosshair;
    ctx.lineWidth = 1.5 * dpr;
    const a = 3 * dpr;
    const b = 9 * dpr;
    ctx.beginPath();
    ctx.moveTo(x - b, y); ctx.lineTo(x - a, y);
    ctx.moveTo(x + a, y); ctx.lineTo(x + b, y);
    ctx.moveTo(x, y - b); ctx.lineTo(x, y - a);
    ctx.moveTo(x, y + a); ctx.lineTo(x, y + b);
    ctx.stroke();
  }
}

/** Названия качества атмосферы (журнал, меню). */
export const ATMO_QUALITY: Record<AtmoSettings['quality'], string> = { high: 'высокое', medium: 'среднее', low: 'низкое' };

/** Где светлячки: деревья, сады и живые изгороди (точки px мира; сады — через несколько тайлов). */
function greensOf(map: GameMap, trees: readonly { x: number; y: number }[]): { x: number; y: number }[] {
  const ts = map.tileSize;
  const out = trees.map((t) => ({ x: (t.x + 0.5) * ts, y: (t.y + 0.5) * ts }));
  const step = 6;
  for (let y = 0; y < map.height; y += step) {
    for (let x = 0; x < map.width; x += step) {
      const t = map.tileAt(x, y);
      if (t === T.GARDEN || t === T.HEDGE) out.push({ x: (x + 0.5) * ts, y: (y + 0.5) * ts });
    }
  }
  return out;
}
