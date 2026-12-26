/** Описание системы — docs/combat.md. */
import type { Vec2 } from '../core/math';
import { CROSSFIRE } from '../config/crossfire';
import { MERCY } from '../config/mercy';
import { about } from '../core/journal';
import { ARSENAL } from '../config/arsenal';
import type { Passport } from '../entities/Character';
import type { Character } from '../entities/Character';
import type { EntityManager } from '../entities/EntityManager';
import type { Stack } from '../entities/Inventory';
import type { GameMap } from '../world/GameMap';
import type { EventBus } from '../core/EventBus';
import type { Rng } from '../core/rng';
import type { LawSystem } from './LawSystem';
import { castRayWith, lineOfSight } from '../world/visibility';
import { T } from '../world/tiles';
import { inTrench, parapetDist } from '../world/trench';
import { COMBAT, GRENADE, FIRE, HITS, ROCKET, MINE, type HitZone } from '../config/combat';
import { SUPPRESS, CROUCH, DOWNED, TRENCH } from '../config/tactics';
import { resolveBodyVsTiles } from '../world/collision';
import { CHARACTER } from '../config/entities';
import { WEAPONS, AMMO_ITEM, ITEMS, GEAR, weaponDps, type WeaponDef, type WeaponId, type WeaponClass, type GrenadeId, type GearId } from '../config/items';
import { gearLoot, stripBody, type BodyGear } from './Gear';
import { REBEL_KITS } from '../config/uniforms';
import { cpKitIds } from '../entities/agentKit';
import { lookSeed } from '../entities/lookSeed';
import type { PawnLook } from '../entities/PawnRenderer';
import { armorOf, roleArmor, rollZone } from './wounds';
import { FACTIONS, cpHas, cpUnit, type FactionId } from '../config/factions';
import type { ProfessionId } from '../config/professions';
import { muzzleWorld } from '../entities/weaponPose';
import { barrelPoint } from '../entities/pixel/gunStance';
import { BARKS } from '../config/barks';
import { bark, barkSide } from './Barks';
import { Melee } from './Melee';
import { Dashes } from './Dash';
import { isProne } from '../entities/dash';
import { DASH, type DashKind } from '../config/dash';
import type { Limb, MeleeStyle } from '../config/melee';
import { MELEE } from '../config/melee';
import { resetMelee } from '../entities/meleeState';
import { HOSPITAL } from '../config/hospital';
import { RESPONSE } from '../config/response';
import { BODY } from '../config/body';
import { TEMPO } from '../config/tempo';
import { IMPACT } from '../config/impact';
import { RAGDOLL } from '../config/ragdoll';
import { readyTime } from '../entities/body';
import { newFall, pushOf, type Fall, type FallZone } from '../entities/fall';
import { bodyEntry, bodyExit, bodyZone } from './hitbox';
import { RICOCHET } from '../config/ricochet';
import { BALLISTICS } from '../config/ballistics';
import { FIELDCRAFT } from '../config/fieldcraft';
import { CAREFUL } from '../config/careful';
import { CUFFS } from '../config/cuffs';

const DEG = Math.PI / 180;

/**
 * Пуля (болт, ракета) в полёте: летит от дула со скоростью оружия. Стена или блок на пути известны при
 * выстреле (end, stop). В кого попадёт: с полётом пули (часть мира ballistics — live) — решается на лету, в того, кто
 * оказался на пути; без него — при выстреле (первый на линии — target и зона), урон — по прилёту. Ракета (rocket)
 * проверяет попадание на лету и взрывается о стену или первого на пути.
 */
export interface Bullet {
  /** Голова пули и где была тиком раньше (хвост рисуется между ними). */
  x: number;
  y: number;
  px: number;
  py: number;
  /** Откуда летит (центр стрелка у края круга) и направление. */
  ox: number;
  oy: number;
  dx: number;
  dy: number;
  /** Пройдено и где остановится (от ox, oy), px. */
  dist: number;
  end: number;
  speed: number;
  w: WeaponDef;
  shooter: Character;
  target: Character | null;
  zone: HitZone;
  /** Урон с учётом падения на дистанции (до брони и зоны). */
  damage: number;
  /** Во что упрётся: стена, блок, мимо (предел дальности). */
  stop: 'wall' | 'barrier' | 'miss';
  combine: boolean;
  kind: WeaponClass;
  rocket: boolean;
  /** Ракета: когда в последний раз оставила дымный след. */
  trailT: number;
  done: boolean;
  /** Вес ствола для подавления (SUPPRESS) и кого эта пуля уже прижала (не дважды). */
  press: number;
  pressed: Character[] | null;
  /** Когда выпущена (упавший после выстрела — пуля уходит поверх). */
  t0: number;
  /** Рикошет: 0 — пуля от ствола, 1 — отскочила от брони Легиона (config/ricochet.ts; второй раз не отскакивает). */
  bounce: number;
  /** Попадание решается на лету (config/ballistics.ts); прошла кого-то навылет — второй раз не пройдёт. */
  live: boolean;
  through: boolean;
  /** Урон до падения на дистанции (0 — damage уже окончательный: рикошет, навылет). */
  base: number;
  /** Куда целились и полуугол конуса, рад, — зона попадания считается по прилёту. */
  aimX: number;
  aimY: number;
  spread: number;
  /** Лежащий, в которого целились (остальных лежащих пуля облетает), и тела, от которых отскочила или которые прошла. */
  lying: Character | null;
  passed: Character | null;
  /** Стрелял стоя: пуля идёт поверх присевшего рядом своего (поза в миг выстрела, а не пока пуля летит). */
  stand: boolean;
  /** Бетонные блоки, которые пуля миновала (путь до входа): держат присевшего за ними. */
  barriers: readonly number[] | null;
}

/**
 * Эффект для отрисовки и звука (частицы, вспышки, маркер попадания): бой пишет, рендер и звук
 * читают новые по seq (логика от них не зависит).
 */
export interface Fx {
  seq: number;
  /** Когда случилось (игровое время боя). */
  t: number;
  /**
   * Ближний бой (Melee): swing — взмах (попал или нет), stab — попал, block — закрылся, parry — парировал, ko — нокаут.
   * ricochet — пуля отскочила от брони Легиона: x, y — где ударила, ang — куда ушла, target — от кого, by — стрелок.
   * dry — игрок нажал на спуск, а патронов нет (только щелчок). photo — снимок на месте преступления (вспышка и щелчок).
   * dash — рывок, подкат или нырок (move — какой, ang — куда, by — кто), skid — едет по земле (пыль), power — ещё разгон.
   * evade — ушёл от удара (target — кто ушёл), throw — бросил, fall — упал на землю (power — сила), slam — впечатали в стену.
   */
  kind: 'muzzle' | 'hit' | 'wall' | 'blast' | 'stab' | 'smoke' | 'fire' | 'rocket' | 'bleed' | 'whiz' | 'swing' | 'block' | 'parry' | 'ko' | 'ricochet' | 'dry' | 'photo' | 'dash' | 'skid' | 'evade' | 'throw' | 'fall' | 'slam';
  x: number;
  y: number;
  ang: number;
  cls: WeaponClass | null;
  /** Кто стрелял / в кого попали (маркер попадания игроку, тряска). */
  by: Character | null;
  target: Character | null;
  zone: HitZone | 'blast' | null;
  /** Сила: урон попадания или радиус взрыва. */
  power: number;
  lethal: boolean;
  /** Ближний бой: чем били, чем закрылся, тяжёлый ли удар серии. */
  style?: MeleeStyle;
  guard?: MeleeStyle;
  heavy?: boolean;
  move?: DashKind;
  /** Чем били: нога, колено, локоть (нет — кулак или оружие). */
  limb?: Limb;
}

export interface Corpse {
  x: number;
  y: number;
  faction: FactionId;
  profession: ProfessionId | null;
  /** Кто убил (для сканирования OBS) и отсканировано ли уже. */
  killer: Character | null;
  scanned?: boolean;
  /** Упал: когда (уже лежал раненым — at в прошлом) и в какую сторону; doll — падение по суставам. Только отрисовка. */
  fell?: { at: number; ang: number; doll?: Fall };
  /** Сжигает санитар: до этого времени горит, потом исчезает; кто сжигает. */
  burning?: number;
  cremator?: Character | null;
  rank: number;
  name: string;
  until: number;
  loot: Stack[];
  /** Спецагент снял форму (переоделся в убитого) — второй раз нельзя. */
  stripped?: boolean;
  /** Паспорт убитого (его можно забрать с тела — systems/Passports.ts). */
  passport?: Passport | null;
  /** Медик на месте преступления накрыл тело белой простынёй (CrimeScenes.cover). */
  covered?: boolean;
  /** Номер человека (Character.pid) и когда погиб (время боя): родня узнаёт своего, тело «свежее». */
  pid: number;
  t: number;
  /** Нашли (житель закричал или ВС увидел) и кто нашёл (pid) — Senses. */
  found?: boolean;
  foundBy?: number;
  /** Сколько зевак стоит у тела (Senses / CitizenBrain gawk). */
  gawkers?: number;
  /** Чем убит (вид оружия убийцы) — экспертиза (Suspects.forensic). */
  weapon?: WeaponClass | null;
  /** Внешность в миг гибели — тело выглядит тем же человеком (только отрисовка; задаёт Game через lookOf). */
  look?: PawnLook | null;
  /** Что на теле надето и что с него уже сняли (Gear.stripBody). */
  dress?: BodyGear;
  /** Форма роли на теле пробита: видна, но в луте её нет. */
  ruined?: boolean;
}

/** Граната в полёте или на земле. */
export interface Grenade {
  kind: GrenadeId;
  x: number;
  y: number;
  /** Откуда и куда летит; flight — доля пройденного пути 0..1. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  flight: number;
  dur: number;
  /** Когда взорвётся (игровое время). */
  at: number;
  thrower: Character;
}

/** Взрыв (для тряски экрана и отрисовки): осталось t с из life, радиус r. */
export interface Blast {
  x: number;
  y: number;
  t: number;
  life: number;
  r: number;
  kind: 'frag' | 'fire' | 'rocket' | 'flash';
}

/**
 * Растяжка из гранаты: взводится к armedAt; задевает враг ставившего (сторона — authority владельца)
 * — взрыв. corpse — заминированное тело (растяжка лежит под ним).
 */
export interface Mine {
  x: number;
  y: number;
  kind: 'grenade' | 'fire_grenade';
  owner: Character;
  /** Ставил сотрудник Протектората (тогда задевают повстанцы и напавшие). */
  alliance: boolean;
  armedAt: number;
  corpse: Corpse | null;
}

/** Дымовая завеса: тайлы tiles непрозрачны (map.smoke) до until. */
export interface Smoke {
  x: number;
  y: number;
  r: number;
  born: number;
  until: number;
  tiles: number[];
}

/** След на земле: кровь, гильза, копоть от взрыва, выбоина от пули у стены. */
export interface Decal {
  x: number;
  y: number;
  /** splat — брызги крови на стене за раненым (попадания телом), ang — ход пули. */
  kind: 'blood' | 'casing' | 'scorch' | 'chip' | 'splat';
  /** Когда исчезнет; ang/size — для разнообразия. */
  until: number;
  ang: number;
  size: number;
  /** Капля под раненым (CombatSystem.drip) — чья; остальные следы — null. */
  from: Character | null;
  /** Гильза — от какого ствола (её вид и когда вылетает). */
  gun?: WeaponId;
}

/** Недавний выстрел (или взрыв) — его «слышат» NPC поблизости. */
export interface Shot {
  x: number;
  y: number;
  t: number;
  shooter: Character;
  /** Ствол или взрыв (граната, ракета) / хлопок дымовой. */
  weapon: WeaponId | 'blast' | 'smoke';
  /** Слышимость, px. */
  noise: number;
}

/** Угол a − b, приведённый к (−π, π]. */
export function angleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d <= -Math.PI) d += Math.PI * 2;
  return d;
}

const near: Character[] = [];
const nearAim: Character[] = [];
/** Кто видел гибель (kill) — свой список: kill зовут посреди перебора near (взрыв, граната), и он не должен его затирать. */
const nearKill: Character[] = [];
/** Где луч пули входит в бетонные блоки (для присевшего за блоком). */
const barrierAt: number[] = [];
/** Что сказала последняя проверка shielded: цель за бруствером траншеи; присела за блоком. */
let sheltered = false;
let screened = false;
/** Где луч последнего entryOf без хитбокса по рисунку выходит из круга тела. */
let circleExit = -1;
const FX_KEEP = 400;

/** Медик: поднимает быстрее и крепче (ветеран-медик, медик ТС, SU.02). */
export function isMedic(c: Character): boolean {
  return c.profession === 'rebel_medic' || c.profession === 'cwu_medic' || cpHas(c, 'medic');
}

/**
 * Бой. Пули летят с конечной скоростью (Bullet): куда попадёт, решается при выстреле внутри конуса
 * разброса (как в Foxhole: прицеливание сужает конус, движение и отдача расширяют; отдача ещё и
 * уводит ствол — kick), урон — по прилёту. Стены и закрытые двери останавливают пули, бетонный
 * блок — с вероятностью COMBAT.barrierStopChance × (1 − пробитие); свой блок у стрелка не мешает.
 * Попадание — в зону (голова, корпус, руки, ноги) с бронёй по зонам (wounds.ts): голова без шлема —
 * смерть от любого огнестрела; каждое ранение кровоточит до перевязки. Ближний бой: дубинка
 * (оглушает) и нож (в спину — мимо брони и сильнее). Гранаты: осколочная, дымовая, зажигательная;
 * РПГ — ракета со взрывом. Смерть, тело с лутом, перезарядка (магазин у каждого ствола свой).
 */
export class CombatSystem {
  readonly bullets: Bullet[] = [];
  /** Ближний бой: удары, серии, блок, нокаут (systems/Melee.ts). */
  readonly melee: Melee;
  /** Выносливость, рывки, подкаты и нырки (часть мира dash, systems/Dash.ts). */
  readonly dashes: Dashes;
  readonly corpses: Corpse[] = [];
  readonly shots: Shot[] = [];
  readonly grenades: Grenade[] = [];
  readonly blasts: Blast[] = [];
  readonly decals: Decal[] = [];
  readonly smokes: Smoke[] = [];
  readonly mines: Mine[] = [];
  private mineScan = 0;
  /** Сколько растяжек сработало и сколько обезврежено (для тестов и отладки). */
  readonly mineStats = { planted: 0, triggered: 0, defused: 0 };
  /** Эффекты для отрисовки и звука (последние FX_KEEP, по возрастанию seq). */
  readonly fx: Fx[] = [];
  fxSeq = 0;
  /** Пламя от зажигательных гранат. */
  readonly fires: { x: number; y: number; r: number; until: number; owner: Character }[] = [];
  private time = 0;
  private readonly dead: Character[] = [];
  /**
   * Вес тела и оружия (часть мира weight, config/body.ts): нагрузка персонажей, опущенный на бегу ствол, конус шире
   * при повороте ствола. Физику и поворот взгляда включает тот же флаг (World, PlayerController, Gunner).
   */
  weight = false;
  private bodyTick = 0;
  /** Темп перестрелки (часть мира tempo, config/tempo.ts): качание ствола, вздрагивание от попадания, урон пули, выдержка ИИ. */
  tempo = false;
  /** Попадания телом (часть мира impact, config/impact.ts): толчок пули, колено, ствол из хвата, оглушение. */
  impact = false;
  /** ИИ в бою (часть мира aiCombat, config/aicombat.ts): укрытие от всех врагов, перебежки, к стрелку на свист пуль. */
  aiCombat = false;
  /** Живой бой (часть мира playerlike, config/playerlike.ts): распики, стрейф, смена места, стиль и выучка. */
  playerlike = false;
  /**
   * Хитбокс по рисунку (часть мира hitbox, config/hitbox.ts): пуля попадает в части тела, как они нарисованы (не в круг
   * ходьбы), зона — та часть, через которую прошла; ИИ целится в середину корпуса.
   */
  hitbox = false;
  /**
   * Рикошет от брони Легиона (часть мира ricochet, config/ricochet.ts): обычная пуля с шансом отскакивает от легионера,
   * не ранив, и летит дальше ослабленной; энергия ИВЛ проходит.
   */
  ricochet = false;
  /**
   * Полёт пули (часть мира ballistics, config/ballistics.ts): попадание решается, когда пуля долетела, — по тому, кто у неё
   * на пути; тяжёлая проходит навылет.
   */
  ballistics = false;
  /** Пуля летит из нарисованного дула в точку прицела (часть мира barrel, BALLISTICS.barrel), а не из середины тела. */
  barrel = false;
  /**
   * Смекалка в бою (часть мира fieldcraft, config/fieldcraft.ts): шаг из-за спины своего, второй ствол вместо перезарядки
   * под огнём, удар прикладом, из огня и сбить пламя, дозарядка в затишье.
   */
  fieldcraft = false;
  /**
   * Осторожный бой (часть мира careful, config/careful.ts): соотношение сил, отход к своим, спасение только под прикрытием, второе
   * тяжёлое ранение подряд — смерть.
   */
  careful = false;
  /** Огонь вслепую сквозь дым (config/blindfire.ts); итоги — для тестов, said — когда последний раз кричали. */
  blindFire = false;
  /** Заслоны на линии огня (config/crossfire.ts): стрельба через плечо своего, поверх пригнувшихся посторонних. */
  crossfire = false;
  readonly crossStats = { ducked: 0, said: -1e9 };
  /** Медиков не трогают (config/mercy.ts): см. spared. */
  mercy = false;
  /** Посторонний испугался выстрелов над головой (World: Senses.frighten) — бежать от точки src. */
  scared: ((c: Character, src: Vec2, by: Character) => void) | null = null;
  readonly blindStats = { bursts: 0, shots: 0, said: -1e9 };
  /** Сколько раз поднятый упал снова — и уже не встал (CAREFUL.again). */
  secondFalls = 0;
  /** Сколько раз пригодилась смекалка (тесты, отладка): шаг из-за своего, второй ствол, прикладом, из огня. */
  readonly craftStats = { step: 0, backup: 0, butt: 0, fire: 0 };
  /** Сколько пуль прошло навылет (для тестов и отладки). */
  throughs = 0;
  /** Сколько пуль отскочило от брони (для тестов и отладки); подсказка игроку уже была. */
  ricochets = 0;
  private ricochetHinted = false;
  /** Сколько выстрелов сделано (для тестов и отладки). */
  shotsFired = 0;
  /** Осечки порченых патронов (склад). */
  jams = 0;
  hits = 0;
  kills = 0;
  headshots = 0;
  bledOut = 0;
  /** Тяжёлые ранения, поднятые и добитые (для тестов и отладки). */
  downs = 0;
  revives = 0;
  finished = 0;
  /** Куда ушли пули (для отладки баланса): стена, укрытие, мимо, попадание. */
  readonly stats = { wall: 0, barrier: 0, miss: 0, hit: 0 };

  /** Внешность человека для тела (задаёт Game: EntityRenderer.lookOf); null — тело рисуется по роли и вещам. */
  lookOf: ((c: Character) => PawnLook) | null = null;

  constructor(
    private readonly map: GameMap,
    private readonly entities: EntityManager,
    private readonly bus: EventBus,
    private readonly rng: Rng,
    private readonly law: LawSystem,
  ) {
    this.melee = new Melee(this, entities, map, rng, bus);
    this.dashes = new Dashes(this);
  }

  get now(): number {
    return this.time;
  }

  /** Стычка банд (задаёт GangSystem): враги ли бойцы a и b разных банд. */
  gangHostile: ((a: Character, b: Character) => boolean) | null = null;

  /** Вражда банды с обидчиком своего (задаёт Brawls): бойцы банды и обидчик — враги. */
  vendettaHostile: ((a: Character, b: Character) => boolean) | null = null;

  /**
   * Огонь на поражение без задержания (задаёт WarSystem.shootsAt: красный код при вакханалии): Протекторат считает b
   * врагом и стреляет, даже безоружного.
   */
  shootOnSight: ((b: Character) => boolean) | null = null;

  /** Убийство под личиной никто не видел — личина держится (задаёт RearWar: спецагент в форме ВС при красном коде). */
  unseen: ((killer: Character, victim: Character) => boolean) | null = null;

  /** Враги ли a и b: Протекторат против повстанцев и тех, кто на него напал. */
  isHostile(a: Character, b: Character): boolean {
    if (!a.alive || !b.alive || a === b) return false;
    if (this.vendettaHostile?.(a, b)) return true;
    const A = FACTIONS[a.faction].authority;
    const B = FACTIONS[b.faction].authority;
    // Бойцы разных банд в стычке (GangSystem) — враги друг другу.
    if (!A && !B && a.gang >= 0 && b.gang >= 0) return this.gangHostile?.(a, b) ?? false;
    if (A === B) return false;
    const other = A ? b : a;
    // Партизан в маскировке — «гражданин», пока не выдал себя.
    return (other.faction === 'rebel' && !other.disguised) || other.hostile || (this.shootOnSight?.(other) ?? false);
  }

  /**
   * Стрелять ли a по b: повстанцы стреляют по Протекторату всегда, Протекторат — по вооружённым
   * врагам и напавшим (безоружного повстанца ВС пытается задержать).
   */
  threat(a: Character, b: Character): boolean {
    if (this.mercy && !a.isPlayer && this.spared(b)) return false;
    // Лежащий, больной на койке и задержанный (в наручниках, в камере) — не угроза.
    if (b.downed || b.inBed || b.surrendering || !this.isHostile(a, b) || inCustody(b)) return false;
    if (!FACTIONS[a.faction].authority) return true;
    return b.weapon !== null || b.hostile || (this.shootOnSight?.(b) ?? false);
  }

  /**
   * Медик, которого не трогают (MERCY.medic): NPC в него не целятся и не добивают, их пули проходят мимо. Медик ТС — всегда, пока сам
   * ни на кого не напал; медик армии и ВС — если давно не стрелял (игрок — только пока поднимает раненого).
   */
  spared(o: Character): boolean {
    if (!this.mercy || !isMedic(o)) return false;
    if (o.downed) return true;
    if (o.profession === 'cwu_medic') return !o.hostile;
    if (this.time - o.lastFired < MERCY.medic.calm) return false;
    return !o.isPlayer || o.reviveUntil > this.time;
  }

  /** Предупредительный выстрел вверх в сторону at: вспышка и звук, пули нет. false — стрелять не из чего. */
  warnShot(c: Character, at: Vec2): boolean {
    const w = this.weaponOf(c);
    if (!w || w.mode === 'melee' || w.class === 'launcher' || !this.canFire(c)) return false;
    c.mag--;
    c.nextShot = this.time + 1 / w.fireRate;
    c.facing = Math.atan2(at.y - c.y, at.x - c.x);
    const m = muzzleWorld(c, w.id);
    this.emit('muzzle', m.x, m.y, c.facing, w.class, c, null, null, w.shake);
    this.shots.push({ x: c.x, y: c.y, t: this.time, shooter: c, weapon: w.id, noise: w.noise });
    return true;
  }

  /** Подпольщик раскрыт (убил кого-то, арест, допрос): снова виден как повстанец. */
  reveal(c: Character, why: string): void {
    if (!c.disguised) return;
    c.disguised = false;
    c.cover = null;
    if (c.isPlayer) this.bus.emit('log', { text: `Маскировка раскрыта: вы ${why}. Теперь ВС узнаёт вас в лицо.`, kind: 'law' });
  }

  weaponOf(c: Character): WeaponDef | null {
    return c.weapon ? WEAPONS[c.weapon] : null;
  }

  /** Запас патронов к стволу id (не в магазине). */
  reserveOf(c: Character, id: WeaponId): number {
    const w = WEAPONS[id];
    return w.ammo ? c.inventory.count(AMMO_ITEM[w.ammo]) : 0;
  }

  reserveAmmo(c: Character): number {
    const w = this.weaponOf(c);
    return w?.ammo ? c.inventory.count(AMMO_ITEM[w.ammo]) : 0;
  }

  reloading(c: Character): boolean {
    return c.reloadUntil > this.time;
  }

  /** Начать перезарядку, если есть чем и руки свободны. */
  reload(c: Character): boolean {
    const w = this.weaponOf(c);
    if (!w || !w.ammo || this.reloading(c) || this.busy(c) || c.mag >= w.magazine || this.reserveAmmo(c) <= 0) return false;
    c.reloadUntil = this.time + w.reload;
    // Револьвер: барабан откинут — стреляные гильзы высыпаются под ноги.
    if (this.barrel && w.class === 'magnum') for (let i = c.mag; i < w.magazine; i++) this.dropCasing(c, w, c.facing);
    return true;
  }

  /**
   * Взять оружие в руки (null — убрать). Патроны в магазине остаются у ствола: при смене
   * оружия они не теряются. Новый ствол заряжается из запаса при первом взятии; достать его —
   * WeaponDef.draw секунд (раньше не выстрелить).
   */
  equip(c: Character, id: Character['weapon']): void {
    if (c.weapon === id) return;
    if (c.weapon) c.mags[c.weapon] = c.mag;
    if (!c.equip(id)) return;
    c.reloadUntil = 0;
    c.aim = 0;
    c.recoil = 0;
    c.kick = 0;
    if (!id) {
      c.mag = 0;
      return;
    }
    const stored = c.mags[id];
    c.mag = stored ?? 0;
    if (stored === undefined) this.loadInstant(c);
    c.nextShot = Math.max(c.nextShot, this.time + WEAPONS[id].draw);
  }

  /** Мгновенно зарядить магазин из запаса (при выдаче оружия). */
  loadInstant(c: Character, max = Infinity): void {
    const w = this.weaponOf(c);
    if (!w?.ammo) return;
    const need = Math.min(max, w.magazine - c.mag);
    const have = this.reserveAmmo(c);
    const k = Math.min(need, have);
    if (k > 0) {
      c.inventory.remove(AMMO_ITEM[w.ammo], k);
      c.mag += k;
    }
  }

  /** Набить магазин ствола в кобуре из запаса, если там меньше доли part (затишье, FIELDCRAFT.topUp). */
  topUpStored(c: Character, id: WeaponId, part: number): void {
    const w = WEAPONS[id];
    const mag = c.mags[id];
    if (!w.ammo || mag === undefined || mag >= w.magazine * part) return;
    const k = Math.min(w.magazine - mag, c.inventory.count(AMMO_ITEM[w.ammo]));
    if (k <= 0) return;
    c.inventory.remove(AMMO_ITEM[w.ammo], k);
    c.mags[id] = mag + k;
  }

  /** Оружие в инвентаре (для смены по Q и выбора ИИ). */
  weaponsOf(c: Character): WeaponId[] {
    const out: WeaponId[] = [];
    for (const s of c.inventory.slots) if (s.id in WEAPONS && !out.includes(s.id as WeaponId)) out.push(s.id as WeaponId);
    return out;
  }

  /** Есть ли у ствола патроны (в магазине или в запасе). */
  hasAmmo(c: Character, id: WeaponId): boolean {
    const w = WEAPONS[id];
    if (!w.ammo) return true;
    const inMag = c.weapon === id ? c.mag : (c.mags[id] ?? 0);
    return inMag > 0 || c.inventory.count(AMMO_ITEM[w.ammo]) > 0;
  }

  /**
   * Лучший огнестрел против цели на дистанции d (для ИИ): с патронами, достаёт, наибольший урон
   * в секунду с учётом падения урона. РПГ сюда не входит — его ИИ берёт отдельно (Gunner).
   * null — нечем стрелять.
   */
  bestWeapon(c: Character, d: number): WeaponId | null {
    let best: WeaponId | null = null;
    let bestScore = 0;
    for (const id of this.weaponsOf(c)) {
      const w = WEAPONS[id];
      if (w.mode === 'melee' || w.blastMul || !this.hasAmmo(c, id)) continue;
      const reach = d <= Math.min(w.range, w.effectiveRange * COMBAT.ai.maxRangeMul) ? 1 : 0.05;
      // Грубая оценка попадания: полуширина прицельного конуса у цели против радиуса кружка.
      const hit = Math.min(1, CHARACTER.radius / (d * Math.tan(w.spreadAim * DEG) + 1));
      // Урон в секунду × «вес залпа» (дробь и магнум валят быстрее, чем видно по DPS); автомат
      // стреляет очередями с паузами — реально выпускает меньше.
      const alpha = 1 + (w.damage * w.pellets) / 80;
      const score = weaponDps(w) * (w.mode === 'auto' ? 0.6 : 1) * alpha * falloffMul(w, d) * hit * reach * (id === c.weapon ? 1.15 : 1);
      if (score > bestScore) {
        bestScore = score;
        best = id;
      }
    }
    return best;
  }

  /** Наибольшая дальность огнестрела с патронами (ИИ ищет цели в этом радиусе). */
  maxRange(c: Character): number {
    let r = 0;
    for (const id of this.weaponsOf(c)) {
      const w = WEAPONS[id];
      if (w.mode !== 'melee' && !w.blastMul && this.hasAmmo(c, id)) r = Math.max(r, w.range);
    }
    return r;
  }

  /** Дистанция, с которой ИИ реально ведёт огонь (дробовик — только вблизи). */
  reach(c: Character): number {
    let r = 0;
    for (const id of this.weaponsOf(c)) {
      const w = WEAPONS[id];
      if (w.mode !== 'melee' && !w.blastMul && this.hasAmmo(c, id)) r = Math.max(r, Math.min(w.range, w.effectiveRange * COMBAT.ai.maxRangeMul));
    }
    return r;
  }

  /** Перевязывается (стоит, не стреляет). */
  bandaging(c: Character): boolean {
    return c.bandageUntil > this.time;
  }

  /** Занят руками: перевязывается, ставит растяжку, поднимает раненого — или сам лежит (ранен, нокаут). */
  busy(c: Character): boolean {
    return c.bandageUntil > this.time || c.plantUntil > this.time || c.reviveUntil > this.time || c.downed || c.melee.ko > this.time || c.melee.fell > this.time;
  }

  /** Тащит раненого обеими руками — не до стрельбы (NPC; игрок может отстреливаться, держа его одной). */
  private loaded(c: Character): boolean {
    return (this.impact && c.dragging !== null && !c.isPlayer) || (c.isPlayer && c.cuffing !== null);
  }

  canFire(c: Character): boolean {
    if (!c.weapon || !c.alive || this.time < c.nextShot || this.busy(c) || this.loaded(c)) return false;
    if (WEAPONS[c.weapon].mode === 'melee') return this.melee.ready(c);
    // Сбили ударом вплотную — сперва удержать ствол.
    if (this.fieldcraft && c.melee.stagger > this.time) return false;
    // Ствол опущен на бегу — сначала поднять. В рывке и нырке не стреляют, из подката — можно.
    if (c.lowered > BODY.ready.block || (c.dash !== null && c.dash.kind !== 'slide')) return false;
    return !this.reloading(c) && c.mag > 0;
  }

  /** Вес снаряжения, кг: шлем и жилет по защите, все стволы при себе, ноша в руках (config/body.ts). */
  gearKg(c: Character): number {
    const a = armorOf(c);
    let kg = a.head * BODY.kg.helmet + a.torso * BODY.kg.vest;
    for (const s of c.inventory.slots) {
      const w = (WEAPONS as Partial<Record<string, WeaponDef>>)[s.id];
      if (w) kg += w.weight;
    }
    if (c.carrying) kg += BODY.kg.cargo;
    return kg;
  }

  /**
   * Вес тела за тик: нагрузка — раз в BODY.refreshTicks (каждому свой тик); ствол на бегу опускается, потом
   * поднимается за readyTime; поворот ствола, если его в этот тик никто не вёл (игрок, Gunner), гаснет.
   */
  private updateBody(c: Character, w: WeaponDef | null, dt: number): void {
    if ((c.id + this.bodyTick) % BODY.refreshTicks === 0) c.burden = this.gearKg(c) / BODY.fullLoad;
    if (w && w.mode !== 'melee') {
      // В подкате ствол уже поднимается: к концу — готов.
      if (c.moveSpeed > BODY.ready.sprint && c.dash?.kind !== 'slide') c.lowered = Math.min(1, c.lowered + dt / BODY.ready.lower);
      else if (c.lowered > 0) c.lowered = Math.max(0, c.lowered - dt / readyTime(c, w));
    } else c.lowered = 0;
    c.swing = 0;
  }

  /**
   * Темп перестрелки за тик: запыхался (бег копит, остальное — отдых), вздрагивание спадает, размах качания догоняет
   * цель по оружию, прицелу, стойке, ходу, нагрузке, ране, подавлению; смещение — сумма синусов со своей фазой.
   */
  private updateSway(c: Character, w: WeaponDef | null, dt: number): void {
    const S = TEMPO.sway;
    if (c.moveSpeed > BODY.ready.sprint) c.winded = Math.min(1, c.winded + dt * TEMPO.winded.gain);
    else if (c.winded > 0) c.winded = Math.max(0, c.winded - dt * TEMPO.winded.loss);
    if (c.flinch > 0) c.flinch = Math.max(0, c.flinch - dt / TEMPO.flinch.time);
    if (!w || w.mode === 'melee') {
      c.sway = 0;
      c.swayAmp = 0;
      return;
    }
    const walk = Math.min(1, c.moveSpeed / CHARACTER.walkSpeed);
    let a = (S.base[w.class] ?? 2) * (1 - S.aimCut * c.aim) * (c.crouch ? S.crouch : 1) * (1 + S.move * walk) * (1 + S.winded * c.winded) * (1 + S.load * Math.min(1.5, c.burden));
    if (c.armUntil > this.time) a *= S.arm;
    // Оглушён (попадания телом) — ствол «плывёт».
    a += c.suppress * S.suppress + c.flinch * S.flinch + c.daze * IMPACT.daze.sway + c.shock * IMPACT.shock.sway;
    c.swayAmp += (a - c.swayAmp) * Math.min(1, dt * S.rate);
    const t = this.time * Math.PI * 2;
    const ph = c.id * 2.399;
    const n = S.weights[0] * Math.sin(t * S.freq[0] + ph) + S.weights[1] * Math.sin(t * S.freq[1] + ph * 1.7) + S.weights[2] * Math.sin(t * S.freq[2] + ph * 2.9);
    c.sway = c.swayAmp * DEG * n;
  }

  /**
   * Текущий полуугол конуса разброса, градусы: от бедра → прицельно по мере прицеливания,
   * плюс движение (бег — сильнее) и накопленная отдача; ранен в руку — шире. У NPC — чуть шире.
   */
  spreadOf(c: Character, w: WeaponDef | null = this.weaponOf(c)): number {
    if (!w) return 0;
    if (w.mode === 'melee') return w.spreadHip;
    const base = w.spreadHip + (w.spreadAim - w.spreadHip) * c.aim;
    const v = c.moveSpeed / CHARACTER.walkSpeed;
    const move = v < 0.15 ? 0 : w.moveSpread * (v <= 1 ? v : 1 + (v - 1) * COMBAT.runSpreadMul);
    let s = base + move + c.recoil + c.suppress * SUPPRESS.spread + c.shock * IMPACT.shock.spread;
    // Другой рукой держит задержанного.
    if (c.isPlayer && c.leading) s += CUFFS.lead.spread;
    // Вес оружия: ствол поворачивается — шире; ещё не поднят после бега — шире.
    if (c.swing !== 0 || c.lowered > 0) s += Math.abs(c.swing) * BODY.turn.spread + c.lowered * BODY.ready.spread;
    if (c.crouch) s *= CROUCH.spreadMul;
    if (c.armUntil > this.time) s *= HITS.armSpread;
    if (!c.isPlayer) s *= COMBAT.ai.spreadMul;
    return Math.min(s, COMBAT.maxSpread);
  }

  /** Дальний огонь у КПП — шире (WarSystem.tradeSpread, WAR.battle.trade); нет — как везде. */
  trade: ((c: Character, tx: number, ty: number) => number) | null = null;
  /** Во сколько раз слабее пуля NPC по NPC издали у КПП (WarSystem.tradeHurt); нет — как везде. */
  tradeHurt: ((a: Character, t: Character) => number) | null = null;
  /** Сколько лежит тяжелораненый NPC, пока не умрёт (у КПП — дольше, WAR.battle.bleed); null — DOWNED.time. */
  lieFor: ((c: Character) => number | null) | null = null;
  /** Лежащего t огонь стрелка a не добивает (NPC у КПП, WarSystem); нет — добивает любой урон. */
  lieSpared: ((t: Character, a: Character) => boolean) | null = null;
  /** Не дождался помощи — перевязался ли сам (у КПП, WAR.battle.selfAid). */
  selfAid: ((c: Character) => boolean) | null = null;

  /** Записать эффект (для отрисовки и звука). */
  emit(kind: Fx['kind'], x: number, y: number, ang: number, cls: WeaponClass | null, by: Character | null, target: Character | null = null, zone: Fx['zone'] = null, power = 0, lethal = false): Fx {
    const f: Fx = { seq: ++this.fxSeq, t: this.time, kind, x, y, ang, cls, by, target, zone, power, lethal };
    this.fx.push(f);
    if (this.fx.length > FX_KEEP) this.fx.splice(0, this.fx.length - FX_KEEP);
    return f;
  }

  /**
   * Выстрел (удар) в сторону точки. Возвращает, в кого попадёт пуля (для дроби — последняя
   * попавшая); урон — когда пуля долетит. Ракета РПГ цель не предсказывает (null). Холодное оружие —
   * удар серии (Melee): урон — после замаха, возвращает, кого удар достанет сейчас.
   */
  fire(c: Character, tx: number, ty: number): Character | null {
    const w = this.weaponOf(c);
    if (!w) return null;
    if (w.mode === 'melee') return this.melee.start(c, tx, ty);
    // Дробовик заряжается по патрону: выстрел прерывает перезарядку, если в магазине что-то есть.
    if (w.perRound && this.reloading(c) && c.mag > 0) c.reloadUntil = 0;
    if (!this.canFire(c)) {
      if (c.mag <= 0) this.reload(c);
      return null;
    }
    // Порченые патроны со склада: осечка — ствол клинит.
    if (c.badAmmo && this.rng.chance(ARSENAL.taint.jam)) {
      c.nextShot = this.time + ARSENAL.taint.jamTime;
      this.jams++;
      c.say('Осечка!', this.time, 1.2);
      return null;
    }
    c.mag--;
    c.nextShot = this.time + 1 / w.fireRate;
    c.lastFired = this.time;
    this.shotsFired++;
    const aim = Math.atan2(ty - c.y, tx - c.x);
    c.facing = aim;
    const spread = this.spreadOf(c, w) * (c.isPlayer || !this.trade ? 1 : this.trade(c, tx, ty)) * DEG;
    // Увод ствола: пуля летит туда, куда ствол увело прошлыми выстрелами (и куда он качнулся — темп перестрелки).
    const bore = this.boreOf(c, w, tx, ty);
    const dir = bore.ang + c.kick + c.sway;
    let hit: Character | null = null;
    for (let k = 0; k < w.pellets; k++) {
      // Треугольное распределение в [−1, 1]: гуще к центру, но всегда внутри конуса.
      const g = this.rng.next() + this.rng.next() - 1;
      hit = this.bullet(c, w, dir + g * spread, tx, ty, spread) ?? hit;
    }
    c.recoil = Math.min(w.maxRecoil, c.recoil + w.recoil);
    // Отдача уводит ствол вбок: чаще в ту же сторону, иногда разворачивается.
    if (w.kick > 0) {
      if (this.rng.chance(w.kickSide)) c.kickDir = -c.kickDir;
      const lim = w.kickMax * DEG;
      c.kick = Math.max(-lim, Math.min(lim, c.kick + c.kickDir * w.kick * DEG * this.rng.range(0.6, 1.2)));
    }
    const m = bore.on ? bore : muzzleWorld(c, w.id);
    this.emit('muzzle', m.x, m.y, aim, w.class, c, null, null, w.shake);
    // Гильза — вправо-назад от стрелка (у арбалета и РПГ гильз нет, у револьвера — в барабане до перезарядки).
    if (w.class !== 'crossbow' && w.class !== 'launcher' && w.class !== 'pulse' && !(this.barrel && w.class === 'magnum')) this.dropCasing(c, w, aim);
    this.shots.push({ x: c.x, y: c.y, t: this.time, shooter: c, weapon: w.id, noise: w.noise });
    return hit;
  }

  /**
   * Целится ли c в лежащего раненого o: точка прицела у него, и стоящего врага к ней ближе нет. Раньше пуля, выпущенная
   * в спасателя над раненым, добивала раненого — так гибло большинство тех, кого уже поднимали.
   */
  private aimedAtLying(c: Character, o: Character, aimX: number, aimY: number): boolean {
    if (FACTIONS[o.faction].authority === FACTIONS[c.faction].authority) return false;
    const d = Math.hypot(o.x - aimX, o.y - aimY);
    if (d > o.radius * 1.6) return false;
    for (const q of this.entities.near(aimX, aimY, Math.max(d, o.radius), nearAim)) {
      if (q === c || q === o || !q.alive || q.downed || FACTIONS[q.faction].authority === FACTIONS[c.faction].authority) continue;
      if (Math.hypot(q.x - aimX, q.y - aimY) <= Math.max(d, q.radius)) return false;
    }
    return true;
  }

  /** Смекалка: стоящий c стреляет поверх присевшего рядом своего o (двумя шеренгами, FIELDCRAFT.over). */
  overHead(c: Character, o: Character, stand = !c.crouch): boolean {
    if (this.mercy && !c.isPlayer && this.spared(o)) return true;
    if (this.crossfire && !c.isPlayer && !o.downed) {
      if (o.duckUntil > this.now) return !this.isHostile(c, o) && !this.isHostile(o, c);
      const d = Math.hypot(o.x - c.x, o.y - c.y);
      if (d < CROSSFIRE.shoulder && FACTIONS[c.faction].authority === FACTIONS[o.faction].authority && !this.isHostile(c, o) && !this.isHostile(o, c)) return true;
    }
    return this.fieldcraft && stand && o.crouch && !o.downed && Math.hypot(o.x - c.x, o.y - c.y) < FIELDCRAFT.over && !this.isHostile(c, o) && !this.isHostile(o, c);
  }

  /**
   * Посторонний o на линии огня стрелка by по t: пригибается (пули идут поверх) и бежит с линии вбок. false — не пригнётся
   * (лежит, под стражей, ведут или занят в драке).
   */
  duck(o: Character, by: Character, t: Vec2): boolean {
    if (!o.brain || !o.fit || o.melee.attack !== null) return false;
    const D = CROSSFIRE.duck;
    if (o.duckUntil > this.now) return true;
    o.duckUntil = o.lowUntil = this.now + D.low;
    this.crossStats.ducked++;
    const dx = t.x - by.x;
    const dy = t.y - by.y;
    const l = Math.hypot(dx, dy) || 1;
    // С той стороны линии, где стоит, — туда и бежать: пугает точка по другую сторону.
    const side = dx * (o.y - by.y) - dy * (o.x - by.x) > 0 ? 1 : -1;
    if (o.law.phase === 'none') this.scared?.(o, { x: o.x + (dy / l) * side * D.aside, y: o.y - (dx / l) * side * D.aside }, by);
    if (this.now - this.crossStats.said > D.every) {
      this.crossStats.said = this.now;
      const L = CROSSFIRE.lines;
      const list = FACTIONS[by.faction].authority ? L.combine : L.other;
      if (this.crossStats.ducked % 5 < D.chance * 5) by.say(list[this.crossStats.ducked % list.length], this.now, 1.3);
    }
    return true;
  }

  /** Стреляная гильза ложится на землю справа от стрелка. */
  private dropCasing(c: Character, w: WeaponDef, aim: number): void {
    const ca = aim + Math.PI / 2 + this.rng.range(-0.5, 0.5);
    const cd = this.rng.range(10, 20);
    this.addDecal(c.x + Math.cos(ca) * cd, c.y + Math.sin(ca) * cd, 'casing', COMBAT.decals.casingTime, this.rng.range(0, Math.PI), 1);
    this.decals[this.decals.length - 1].gun = w.id;
  }

  private readonly bore = { ang: 0, x: 0, y: 0, on: false };
  /**
   * Линия огня c по точке (tx, ty), общий объект: ang — направление без увода отдачей и качания, (x, y) — дуло в мире, on —
   * пуля идёт из него (barrel, BALLISTICS.barrel); иначе — от середины тела, как раньше. Её же показывает прицел.
   */
  boreOf(c: Character, w: WeaponDef, tx: number, ty: number): { readonly ang: number; readonly x: number; readonly y: number; readonly on: boolean } {
    const b = this.bore;
    const aim = Math.atan2(ty - c.y, tx - c.x);
    b.ang = aim;
    b.x = c.x;
    b.y = c.y;
    b.on = false;
    if (!this.barrel || w.mode === 'melee') return b;
    const B = BALLISTICS.barrel;
    const m = barrelPoint(c, w.id, aim);
    const x = c.x + m.x;
    const y = c.y + m.y;
    if (!lineOfSight(this.map, c.x, c.y, x, y)) return b;
    const d = Math.hypot(tx - c.x, ty - c.y);
    const k = Math.max(0, Math.min(1, (d - B.near) / (B.far - B.near)));
    let turn = Math.atan2(ty - y, tx - x) - aim;
    if (turn > Math.PI) turn -= Math.PI * 2;
    else if (turn < -Math.PI) turn += Math.PI * 2;
    const ang = aim + turn * k;
    // До точки прицела из дула — стена, а от середины тела дальше: угол дома между плечом и целью.
    const reach = Math.min(w.range, Math.max(0, d - Math.hypot(m.x, m.y)));
    const wall = (ox: number, oy: number, a: number, max: number) => castRayWith(this.map, ox, oy, Math.cos(a), Math.sin(a), max, (i, j) => this.map.blocksShot(i, j));
    const free = wall(x, y, ang, reach);
    if (free < reach - 1 && wall(c.x, c.y, aim, Math.min(w.range, d)) > free + Math.hypot(m.x, m.y) + B.slack) return b;
    b.ang = ang;
    b.x = x;
    b.y = y;
    b.on = true;
    return b;
  }

  /** Скорость пули оружия w, px/с (упреждение ИИ берёт её же). */
  bulletSpeed(w: WeaponDef): number {
    return this.ballistics && !w.blastMul ? w.speed * (BALLISTICS.speedOf[w.class] ?? BALLISTICS.speed) : w.speed;
  }

  /**
   * Пуля (дробина, болт, ракета) по направлению ang: решить, куда попадёт, и выпустить. С полётом пули (ballistics) решаются
   * только стены и блоки, а возвращается тот, кто на линии сейчас (попадёт, если не уйдёт).
   */
  private bullet(c: Character, w: WeaponDef, ang: number, aimX: number, aimY: number, spread = 0): Character | null {
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    // Линия огня проходит через дуло; отсчёт пути — у края тела, чтобы достать и того, кто ближе ствола.
    const bore = this.bore;
    const along = bore.on ? (c.x - bore.x) * dx + (c.y - bore.y) * dy : 0;
    const ox = bore.x + dx * (along + c.radius + 1);
    const oy = bore.y + dy * (along + c.radius + 1);
    const stopChance = Math.min(COMBAT.barrierMaxStop, Math.max(0, COMBAT.barrierStopChance * (1 - w.penetration)));
    const rocket = !!w.blastMul;
    const live = this.ballistics && !rocket;
    let lying: Character | null = null;
    let stop: Bullet['stop'] = 'miss';
    // Блок из нескольких тайлов — одно укрытие: шанс остановки бросается при входе в него.
    let inBarrier = false;
    barrierAt.length = 0;
    const wallT = castRayWith(this.map, ox, oy, dx, dy, w.range, (x, y, t) => {
      if (this.map.blocksShot(x, y)) {
        stop = 'wall';
        return true;
      }
      const barrier = this.map.tileAt(x, y) === T.BARRIER;
      const entering = barrier && !inBarrier;
      inBarrier = barrier;
      if (entering) barrierAt.push(t);
      // Ракета бьёт в блок всегда (взрыв у укрытия).
      if (entering && t > COMBAT.ownCoverDistance && (rocket || this.rng.chance(stopChance))) {
        stop = 'barrier';
        return true;
      }
      return false;
    });
    // Первый персонаж на линии огня (для ракеты — решается в полёте).
    let hit: Character | null = null;
    let hitT = wallT;
    if (!rocket) {
      const mx = ox + (dx * wallT) / 2;
      const my = oy + (dy * wallT) / 2;
      for (const o of this.entities.near(mx, my, wallT / 2 + (this.hitbox ? 22 : 16), near)) {
        if (o === c || !o.alive || (this.mercy && !c.isPlayer && this.spared(o))) continue;
        // Лежащий раненый: пули летят поверх, если целятся не в него (в своего лежащего — никогда).
        if (o.downed) {
          if (!this.aimedAtLying(c, o, aimX, aimY)) continue;
          lying = o;
        }
        if (!rocket && this.overHead(c, o) && !this.aimedAtLying(c, o, aimX, aimY)) continue;
        // Хитбокс по рисунку: вход пули в части тела.
        if (this.hitbox) {
          const th = bodyEntry(o, ox, oy, dx, dy, this.time);
          if (th >= 0 && th < hitT) {
            hitT = th;
            hit = o;
          }
          continue;
        }
        const px = o.x - ox;
        const py = o.y - oy;
        const t = px * dx + py * dy;
        if (t < 0 || t > hitT) continue;
        const d2 = px * px + py * py - t * t;
        const r2 = o.radius * o.radius;
        if (d2 > r2) continue;
        const th = t - Math.sqrt(r2 - d2);
        if (th < hitT) {
          hitT = th;
          hit = o;
        }
      }
    }
    // Присевший за блоком и цель в траншее: блок или бруствер может поймать пулю (с полётом пули — решается по прилёту).
    if (hit && !rocket && !live) {
      const at = this.shielded(c, w, hit, hitT, ox, oy, dx, dy, barrierAt);
      if (at >= 0) {
        hitT = at;
        hit = null;
        stop = 'barrier';
      }
    }
    // Пуля вылетает из дульного среза (если ствол не упёрся в стену и цель не ближе ствола).
    const m = bore.on ? bore : muzzleWorld(c, w.id);
    const md = (m.x - ox) * dx + (m.y - oy) * dy;
    const fromMuzzle = md > 0 && md < hitT && lineOfSight(this.map, c.x, c.y, m.x, m.y);
    const start = fromMuzzle ? md : 0;
    const zone = hit && !live ? this.zoneOf(c, hit, ox, oy, dx, dy, aimX, aimY, hitT, spread, sheltered, screened) : 'torso';
    const base = w.damage * (this.tempo && !rocket ? TEMPO.damageMul : 1);
    this.bullets.push({
      x: ox + dx * start, y: oy + dy * start, px: ox + dx * start, py: oy + dy * start, ox, oy, dx, dy,
      dist: start, end: live ? wallT : hitT, speed: this.bulletSpeed(w), w, shooter: c, target: live ? null : hit, zone,
      damage: base * falloffMul(w, hitT + c.radius), stop, combine: FACTIONS[c.faction].authority, kind: w.class,
      rocket, trailT: 0, done: false,
      t0: this.time,
      press: Math.max(SUPPRESS.weight[0], Math.min(SUPPRESS.weight[1], (w.damage * w.pellets ** 0.5 * (rocket ? 3 : 1)) / SUPPRESS.weightDamage)) / (w.pellets > 1 ? w.pellets : 1),
      pressed: null,
      bounce: 0,
      live, through: false, base, aimX, aimY, spread, lying, passed: null, stand: !c.crouch,
      barriers: live && barrierAt.length ? barrierAt.slice() : null,
    });
    if (live) return hit;
    if (hit) {
      this.hits++;
      this.stats.hit++;
    } else if (!rocket) this.stats[stop]++;
    return hit;
  }

  /**
   * Поймал ли пулю из ствола w блок, за которым присела цель hit, или бруствер её траншеи: путь, где пуля встала, или −1 —
   * попала. Заодно — sheltered (цель за бруствером) и screened (присела за блоком): ноги у них закрыты (zoneOf).
   */
  private shielded(c: Character, w: WeaponDef, hit: Character, hitT: number, ox: number, oy: number, dx: number, dy: number, barriers: readonly number[] | null): number {
    sheltered = screened = false;
    // Присевший за блоком: блок у него на линии огня почти всегда держит пулю.
    if (hit.crouch && barriers) {
      const pierce = Math.min(1, w.penetration * CROUCH.coverPierce);
      for (const bt of barriers) {
        if (bt > COMBAT.ownCoverDistance && bt <= hitT && hitT - bt <= CROUCH.coverReach) {
          screened = true;
          if (this.rng.chance(CROUCH.coverStop * (1 - pierce))) return bt;
        }
      }
    }
    // Цель в траншее: пуля, входящая поперёк, ловит бруствер; огонь вдоль траншеи и сверху (вплотную) не держит.
    if (Math.hypot(hit.x - c.x, hit.y - c.y) > TRENCH.exposedWithin) {
      const pt = parapetDist(this.map, hit.x, hit.y, -dx, -dy);
      if (pt >= 0) {
        sheltered = true;
        const pierce = Math.min(1, w.penetration * TRENCH.pierceMul);
        // Пуля встаёт на бруствере: расстояние до центра цели вдоль луча минус путь до бруствера.
        if (this.rng.chance((hit.crouch ? TRENCH.crouchStop : TRENCH.standStop) * (1 - pierce))) return Math.max(0, Math.min(hitT, (hit.x - ox) * dx + (hit.y - oy) * dy - pt));
      }
    }
    return -1;
  }

  /**
   * Полёт пули (ballistics): кто оказался у неё на отрезке [t0, b.dist] пути — в того и попала (если не поймал блок или
   * бруствер); урон — с падением на пройденном, зона — где прошла через тело сейчас. Своего стрелка задевает только рикошет.
   */
  private flight(b: Bullet, t0: number): void {
    const t1 = b.dist;
    let hit: Character | null = null;
    let hitT = Infinity;
    for (const o of this.entities.near(b.ox + b.dx * ((t0 + t1) / 2), b.oy + b.dy * ((t0 + t1) / 2), (t1 - t0) / 2 + (this.hitbox ? 22 : 16), near)) {
      if (!o.alive || (o === b.shooter && b.bounce === 0) || o === b.passed || (this.mercy && !b.shooter.isPlayer && this.spared(o))) continue;
      // Лежащий: пуля идёт поверх, если целились не в него.
      if (o.downed && o !== b.lying) continue;
      if (b.bounce === 0 && !b.through && this.overHead(b.shooter, o, b.stand) && !this.aimedAtLying(b.shooter, o, b.aimX, b.aimY)) continue;
      const th = this.entryOf(o, b.ox, b.oy, b.dx, b.dy);
      // Мимо, ещё не долетела или тело осталось позади (шагнул на линию, когда пуля уже прошла).
      if (th < 0 || th > t1 || (this.hitbox ? bodyExit() : circleExit) < t0) continue;
      const at = Math.max(t0, th);
      if (at < hitT) {
        hitT = at;
        hit = o;
      }
    }
    if (!hit) return;
    const stopAt = b.bounce > 0 ? -1 : this.shielded(b.shooter, b.w, hit, hitT, b.ox, b.oy, b.dx, b.dy, b.barriers);
    if (stopAt >= 0) {
      b.end = b.dist = stopAt;
      b.stop = 'barrier';
      return;
    }
    b.end = b.dist = hitT;
    b.target = hit;
    b.zone = b.bounce > 0 ? rollZone(this.rng, 0) : this.zoneOf(b.shooter, hit, b.ox, b.oy, b.dx, b.dy, b.aimX, b.aimY, hitT, b.spread, sheltered, screened);
    if (b.base > 0) b.damage = b.base * falloffMul(b.w, hitT + b.shooter.radius);
  }

  /** Тяжёлая пуля прошла цель t навылет (шанс — BALLISTICS.through): летит дальше слабее, чуть отклонившись. */
  private passThrough(b: Bullet, t: Character, ex: number, ey: number): void {
    const P = BALLISTICS.through;
    const chance = P.chance[b.w.class] ?? 0;
    if (chance <= 0 || b.through || b.bounce > 0 || !this.rng.chance(chance * (1 - armorOf(t).torso * P.armor))) return;
    this.throughs++;
    const ang = Math.atan2(b.dy, b.dx) + (this.rng.next() + this.rng.next() - 1) * P.jitter * DEG;
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    const ray = this.castShot(ex, ey, dx, dy, Math.min(P.range, b.w.range - b.end), b.w);
    this.bullets.push({
      x: ex, y: ey, px: ex, py: ey, ox: ex, oy: ey, dx, dy,
      dist: 0, end: ray.t, speed: b.speed * P.slow, w: b.w, shooter: b.shooter, target: null, zone: 'torso',
      damage: b.damage * P.damage, stop: ray.stop, combine: b.combine, kind: b.kind,
      rocket: false, trailT: 0, done: false,
      t0: this.time,
      press: b.press * P.damage,
      pressed: b.pressed ? [...b.pressed, t] : [t],
      bounce: 0,
      live: true, through: true, base: 0, aimX: ex + dx * P.range, aimY: ey + dy * P.range, spread: b.spread, lying: null, passed: t, stand: false, barriers: null,
    });
  }

  /** Луч отскочившей или прошедшей навылет пули: стена или блок (шанс остановки — при входе в него). */
  private castShot(ox: number, oy: number, dx: number, dy: number, range: number, w: WeaponDef): { t: number; stop: Bullet['stop'] } {
    const stopChance = Math.min(COMBAT.barrierMaxStop, Math.max(0, COMBAT.barrierStopChance * (1 - w.penetration)));
    let stop: Bullet['stop'] = 'miss';
    let inBarrier = false;
    const t = castRayWith(this.map, ox, oy, dx, dy, range, (x, y) => {
      if (this.map.blocksShot(x, y)) {
        stop = 'wall';
        return true;
      }
      const barrier = this.map.tileAt(x, y) === T.BARRIER;
      const entering = barrier && !inBarrier;
      inBarrier = barrier;
      if (entering && this.rng.chance(stopChance)) {
        stop = 'barrier';
        return true;
      }
      return false;
    });
    return { t, stop };
  }

  /**
   * Куда пришлась пуля в цель hit: по весам наугад (прицел добавляет голове) или, с хитбоксом по рисунку, — часть тела на
   * пути пули у точки прицела (лежащий — наугад). Ноги за бруствером (sheltered) и за блоком у присевшего (screened)
   * закрыты: в них реже (legMul).
   */
  private zoneOf(c: Character, hit: Character, ox: number, oy: number, dx: number, dy: number, aimX: number, aimY: number, hitT: number, spread: number, sheltered: boolean, screened: boolean): HitZone {
    if (!this.hitbox || hit.downed) return rollZone(this.rng, c.aim, sheltered ? TRENCH.legMul : hit.crouch ? CROUCH.legMul : 1);
    const zone = bodyZone(hit, ox, oy, dx, dy, aimX, aimY, (hitT + c.radius) * Math.tan(spread), this.rng, this.time);
    const legMul = sheltered ? TRENCH.legMul : screened ? CROUCH.legMul : 1;
    return zone === 'leg' && !this.rng.chance(legMul) ? 'torso' : zone;
  }

  /** Пуля долетела: попадание в цель, в стену, в блок или на излёте. */
  private land(b: Bullet): void {
    const ex = b.ox + b.dx * b.end;
    const ey = b.oy + b.dy * b.end;
    const ang = Math.atan2(b.dy, b.dx);
    if (b.rocket) {
      this.explode(ex - b.dx * 6, ey - b.dy * 6, b.shooter, 'rocket', b.w.blastMul ?? 1);
      return;
    }
    const t = b.target;
    // С полётом пули исход известен только теперь.
    if (b.live) {
      if (t) {
        this.hits++;
        this.stats.hit++;
      } else this.stats[b.stop]++;
    }
    // Цель упала, пока пуля летела, — пуля уходит поверх.
    if (t && t.alive && !(t.downed && t.downedAt >= b.t0)) {
      // Броня Легиона: обычная пуля может отскочить, не ранив (энергия ИВЛ проходит).
      if (this.ricochet && b.bounce === 0 && this.deflects(t, b.w) && this.rng.chance(RICOCHET.chance)) {
        this.deflect(b, t, ex, ey);
        return;
      }
      // Брызги крови позади раненого.
      if (this.rng.chance(COMBAT.decals.bloodChance)) {
        const bd = this.rng.range(4, 14);
        this.addDecal(ex + b.dx * bd, ey + b.dy * bd, 'blood', COMBAT.decals.bloodTime, this.rng.range(0, Math.PI), this.rng.range(0.6, 1.2));
      }
      if (this.impact) this.splatWall(ex, ey, b.dx, b.dy, b.damage);
      if (b.live) this.passThrough(b, t, ex, ey);
      this.shotHit(t, b.w, b.damage, b.zone, b.shooter, ang, ex, ey, b.bounce > 0);
      // Болт пиротехника поджигает.
      if (b.w.class === 'crossbow' && b.shooter.profession === 'pyro' && t.alive) this.ignite(t, b.shooter, FIRE.boltBurn);
      return;
    }
    if (b.end >= b.w.range - 1) return;
    // Отскочившая пуля (и прошедшая навылет), ни во что не попав, на излёте теряет силу — без искр в воздухе.
    if ((b.bounce > 0 || b.through) && b.stop === 'miss') return;
    this.emit('wall', ex, ey, ang, b.kind, b.shooter, null, null, b.stop === 'barrier' ? 1 : 0);
    if (b.stop === 'wall' && this.rng.chance(COMBAT.decals.chipChance)) {
      this.addDecal(ex - b.dx * 2, ey - b.dy * 2, 'chip', COMBAT.decals.chipTime, ang, this.rng.range(0.7, 1.2));
    }
  }

  /** Отражает ли броня t пулю оружия w: силовая броня Легиона (не чужая форма) против всего, кроме энергии ИВЛ. */
  deflects(t: Character, w: WeaponDef): boolean {
    return !t.kitUnit && t.profession !== null && RICOCHET.armored.includes(t.profession) && !RICOCHET.through.includes(w.class);
  }

  /**
   * Пуля b отскочила от брони легионера t в точке (ex, ey): не ранит, а уходит в сторону, где прошла от середины тела
   * (скользом — чуть, в лоб — круто), ослабленной пулей — может задеть того, кто рядом, или удариться в стену. Легионер
   * знает, кто стрелял (урон 0: ответный огонь, стрелок — враг Протектората), с попаданиями телом — его толкнуло.
   */
  private deflect(b: Bullet, t: Character, ex: number, ey: number): void {
    const R = RICOCHET;
    this.ricochets++;
    const inAng = Math.atan2(b.dy, b.dx);
    const lat = b.dx * (ey - t.y) - b.dy * (ex - t.x);
    const side = lat > 0 ? 1 : lat < 0 ? -1 : this.rng.chance(0.5) ? 1 : -1;
    const glance = Math.min(1, Math.abs(lat) / Math.max(1, t.radius));
    const turn = R.turn[0] + (R.turn[1] - R.turn[0]) * (1 - glance) + this.rng.range(-R.jitter, R.jitter);
    const out = inAng + side * turn * DEG;
    const dx = Math.cos(out);
    const dy = Math.sin(out);
    const ox = ex + dx * 2;
    const oy = ey + dy * 2;
    const range = this.rng.range(R.range[0], R.range[1]);
    const { t: wallT, stop } = this.castShot(ox, oy, dx, dy, range, b.w);
    // Первый на пути отскочившей пули (кроме того, от кого отскочила; лежащих — поверх); с полётом пули — решается на лету.
    let hit: Character | null = null;
    let hitT = wallT;
    if (!b.live) for (const o of this.entities.near(ox + (dx * wallT) / 2, oy + (dy * wallT) / 2, wallT / 2 + (this.hitbox ? 22 : 16), near)) {
      if (o === t || !o.alive || o.downed) continue;
      const th = this.entryOf(o, ox, oy, dx, dy);
      if (th >= 0 && th < hitT) {
        hitT = th;
        hit = o;
      }
    }
    this.bullets.push({
      x: ox, y: oy, px: ox, py: oy, ox, oy, dx, dy,
      dist: 0, end: hitT, speed: b.speed * R.speed, w: b.w, shooter: b.shooter, target: hit, zone: hit ? rollZone(this.rng, 0) : 'torso',
      damage: b.damage * R.damage, stop, combine: b.combine, kind: b.kind,
      rocket: false, trailT: 0, done: false,
      t0: this.time,
      press: b.press * R.press,
      pressed: null,
      bounce: b.bounce + 1,
      live: b.live, through: b.through, base: 0, aimX: ox + dx * range, aimY: oy + dy * range, spread: 0, lying: null, passed: t, stand: false, barriers: null,
    });
    this.emit('ricochet', ex, ey, out, b.kind, b.shooter, t, b.zone, b.damage);
    // Удар в броню: легионер знает, откуда стреляли; толкнуло слабее, чем ранило бы.
    this.damage(t, 0, b.shooter, b.zone);
    if (this.impact && t.fit) this.shove(t, inAng, (IMPACT.push.perDamage * b.damage * R.push) / (1 + IMPACT.push.load * Math.min(1.5, t.burden)), IMPACT.push.max);
    if (b.shooter.isPlayer && !this.ricochetHinted) {
      this.ricochetHinted = true;
      this.bus.emit('log', { text: R.hint, kind: 'world' });
    }
  }

  /** Луч из (ox, oy) по (dx, dy) входит в o: путь до входа или −1 (хитбокс по рисунку или круг ходьбы). */
  private entryOf(o: Character, ox: number, oy: number, dx: number, dy: number): number {
    if (this.hitbox) return bodyEntry(o, ox, oy, dx, dy, this.time);
    const px = o.x - ox;
    const py = o.y - oy;
    const t = px * dx + py * dy;
    if (t < 0) return -1;
    const d2 = px * px + py * py - t * t;
    const r2 = o.radius * o.radius;
    if (d2 > r2) return -1;
    const half = Math.sqrt(r2 - d2);
    circleExit = t + half;
    return Math.max(0, t - half);
  }

  /** Попадание из оружия id в зону (для тестов и отладки): как пуля вплотную. */
  applyHit(target: Character, id: WeaponId, zone: HitZone, attacker: Character): void {
    const ang = Math.atan2(target.y - attacker.y, target.x - attacker.x);
    this.shotHit(target, WEAPONS[id], WEAPONS[id].damage, zone, attacker, ang, target.x, target.y);
  }

  /**
   * Попадание пули в зону: урон × множитель зоны × (1 − броня × (1 − бронебойность)); голова без
   * шлема — смерть от любого огнестрела (кроме отскочившей пули — spent: тяжело, но не наповал). Ранение кровоточит,
   * нога — хромота, рука — шире конус.
   */
  private shotHit(target: Character, w: WeaponDef, base: number, zone: HitZone, attacker: Character, ang: number, x: number, y: number, spent = false): void {
    const armor = armorOf(target);
    const prot = zone === 'head' ? armor.head : zone === 'torso' ? armor.torso : 0;
    const soft = this.tradeHurt?.(attacker, target) ?? 1;
    const lethal = zone === 'head' && prot <= 0 && !spent && soft >= 1;
    const dmg = lethal ? target.health + 1 : soft * base * HITS.mul[zone] * (1 - prot * (1 - w.pierce));
    if (lethal) this.headshots++;
    this.emit('hit', x, y, ang, w.class, attacker, target, zone, dmg, lethal);
    this.wound(target, dmg, zone);
    this.damage(target, dmg, attacker, zone, lethal);
    if (this.tempo && target.fit) this.flinchAt(target);
    if (this.impact && target.fit) this.impactHit(target, dmg, zone, ang, zone === 'head' && prot > 0);
    this.shockBy(target, dmg);
  }

  /**
   * Попадание телом (часть мира impact, config/impact.ts): пуля толкает, раненый пошатнулся; в ногу — может упасть
   * на колено, в руку — ствол выбило из хвата, в шлем — оглушён.
   */
  private impactHit(t: Character, dmg: number, zone: HitZone, ang: number, helmet: boolean): void {
    const I = IMPACT;
    this.shove(t, ang, (I.push.perDamage * dmg) / (1 + I.push.load * Math.min(1.5, t.burden)), I.push.max);
    t.stagger = Math.min(1, t.stagger + dmg * I.stagger.perDamage * (zone === 'leg' ? I.stagger.leg : 1));
    if (zone === 'leg' && this.rng.chance(Math.min(I.knee.max, Math.max(0, (dmg - I.knee.from) / I.knee.span)))) t.kneelUntil = this.time + I.knee.time;
    if (zone === 'arm' && t.weapon && WEAPONS[t.weapon].mode !== 'melee') {
      t.kick += (this.rng.chance(0.5) ? 1 : -1) * this.rng.range(I.arm.kick[0], I.arm.kick[1]) * DEG;
      t.aim = 0;
      t.nextShot = Math.max(t.nextShot, this.time + this.rng.range(I.arm.regrip[0], I.arm.regrip[1]));
    }
    if (helmet) t.daze = Math.min(1, t.daze + I.daze.helmet * Math.min(1, dmg / I.daze.helmetDamage));
  }

  /** Шок от раны уроном dmg (часть мира impact, IMPACT.shock); mul — слабее (удар в ближнем бою). */
  shockBy(t: Character, dmg: number, mul = 1): void {
    const S = IMPACT.shock;
    if (!this.impact || !t.fit || dmg < S.min) return;
    const k = mul * (t.faction === 'ota' ? S.ota : 1);
    t.shock = Math.min(1, t.shock + (S.base * (1 - t.shock) + dmg * S.perDamage) * k);
    t.shockAt = this.time;
    // NPC на миг бросает стрелять — чем бы ни был занят: из-за угла, на подавление, вслепую.
    if (t.isPlayer || mul < 1 || this.time - t.stunnedAt < S.npc.again) return;
    t.stunnedAt = this.time;
    t.nextShot = Math.max(t.nextShot, this.time + this.rng.range(S.npc.stun[0], S.npc.stun[1]) * t.shock);
  }

  /** Толкнуть: + v px/с в сторону ang; скорость в эту сторону — не больше max (дробь и взрыв не складываются в полёт). */
  private shove(c: Character, ang: number, v: number, max: number): void {
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    c.vx += dx * v;
    c.vy += dy * v;
    const along = c.vx * dx + c.vy * dy;
    if (along > max) {
      c.vx -= dx * (along - max);
      c.vy -= dy * (along - max);
    }
  }

  /** Кровь на стене за раненым (часть мира impact): стена ближе IMPACT.splat.reach по ходу пули — брызги на ней. */
  private splatWall(x: number, y: number, dx: number, dy: number, dmg: number): void {
    const S = IMPACT.splat;
    const t = castRayWith(this.map, x, y, dx, dy, S.reach, (tx, ty) => this.map.blocksShot(tx, ty));
    if (t >= S.reach || !this.rng.chance(S.chance)) return;
    const d = Math.max(0, t - 1.5);
    this.addDecal(x + dx * d, y + dy * d, 'splat', COMBAT.decals.bloodTime, Math.atan2(dy, dx), Math.min(S.max, S.min + dmg * S.perDamage));
  }

  /** Попадания телом за тик: пошатнулся и оглушение проходят. */
  private updateImpact(c: Character, dt: number): void {
    if (c.stagger > 0) c.stagger = Math.max(0, c.stagger - dt / IMPACT.stagger.time);
    if (c.daze > 0) c.daze = Math.max(0, c.daze - dt / IMPACT.daze.time);
    // Шок проходит; у раненого NPC — не до конца: рана болит, пока не подлечат.
    const S = IMPACT.shock;
    if (this.time - c.shockAt < S.hold) return;
    const pain = c.isPlayer || c.shockAt < 0 || c.health >= c.maxHealth ? 0 : S.npc.pain * (1 - c.health / c.maxHealth);
    if (c.shock > pain) c.shock = Math.max(pain, c.shock - dt / S.time);
  }

  /** Вздрагивание от попадания (темп перестрелки): прицел сбит, ствол дёрнуло, качание шире на время. */
  private flinchAt(c: Character): void {
    const F = TEMPO.flinch;
    c.aim *= F.aimKeep;
    c.kick += (this.rng.chance(0.5) ? 1 : -1) * this.rng.range(F.kick[0], F.kick[1]) * DEG;
    c.flinch = 1;
  }

  /** Удар, от которого человек падает в этот миг, и центр взрыва — для картины падения (entities/fall). */
  private felled: { ang: number; push: number; zone: FallZone } | null = null;
  private blastAt: { x: number; y: number } | null = null;

  /** Удар по target сейчас: куда и как сильно толкнёт тело. Огонь и потеря крови не толкают — оседает сам. */
  private blowOf(target: Character, amount: number, attacker: Character | null, zone: HitZone | 'blast' | null): typeof this.felled {
    if (!zone || amount <= 0) return null;
    const from = zone === 'blast' ? this.blastAt ?? attacker : this.blastAt ?? (attacker === target ? null : attacker);
    const ang = from && (from.x !== target.x || from.y !== target.y) ? Math.atan2(target.y - from.y, target.x - from.x) : target.facing + Math.PI;
    return { ang, push: zone === 'blast' ? RAGDOLL.push.blast : pushOf(amount), zone };
  }

  /** Картина падения c: одна на тяжелораненого и тело, что от него останется. Уже лежит — его лишь встряхнёт. */
  private fallOf(c: Character): Fall {
    const b = this.felled;
    if (c.fall && (c.downedUntil > 0 || this.melee.lying(c))) {
      if (b) c.fall.jolts.push({ at: this.time, ...b });
      return c.fall;
    }
    const low = c.crouch || c.kneelUntil > this.time;
    return newFall(c, this.time, b ? b.ang : c.fallAng, b ? b.push : 0, b ? b.zone : c.lastZone, low);
  }

  /** Кровотечение и последствия ранения в зону (урон — отдельно, через damage). */
  wound(target: Character, dmg: number, zone: HitZone | 'blast'): void {
    if (!target.alive) return;
    const per = zone === 'blast' ? HITS.bleed.arm : HITS.bleed[zone];
    target.bleed = Math.min(HITS.bleedMax, target.bleed + dmg * per);
    if (zone === 'leg') target.limpUntil = this.time + HITS.limpTime;
    if (zone === 'arm') target.armUntil = this.time + HITS.armTime;
  }

  /** Ударили кулаком (задаёт Brawls: ответить, позвать братву). */
  onPunch: (target: Character, attacker: Character) => void = () => {};
  /** Подняли тяжелораненого (не арест): кто и кого — Relations запоминает добро. */
  onRevive: (helper: Character, target: Character) => void = () => {};

  /**
   * Удар кулаком — пустыми руками, оружие в руках не нужно (серия кулаков, Melee): кулаком не убить —
   * здоровье не ниже FISTS.floor, дошёл до него — нокаут. Урон — после замаха; возвращает, кого удар
   * достанет сейчас.
   */
  punch(c: Character, tx: number, ty: number): Character | null {
    return this.melee.start(c, tx, ty, 'fists');
  }

  /** Нокаутирован кулаками (лежит). */
  knockedOut(c: Character): boolean {
    return this.melee.knockedOut(c);
  }

  /**
   * Урон как есть (зоны и броня уже учтены вызывающим): пули — shotHit, взрыв — explode, огонь и
   * кровотечение — update. zone — для журнала и HUD.
   */
  damage(target: Character, amount: number, attacker: Character | null, zone: HitZone | 'blast' | null = null, instant = false): void {
    if (!target.alive) return;
    // Лежащего тяжелораненого добивает любой урон.
    if (target.downed) {
      if (amount <= 0 || (attacker && !instant && this.lieSpared?.(target, attacker))) return;
      if (attacker) target.lastAttacker = attacker;
      this.finished++;
      this.felled = this.blowOf(target, amount, attacker, zone);
      this.kill(target, attacker ?? target.lastAttacker, 'добит');
      this.felled = null;
      this.onDamage(target, attacker, true);
      return;
    }
    target.health -= amount;
    target.lastHurt = this.time;
    target.hurtPower = amount;
    if (attacker && attacker !== target) target.hurtAng = Math.atan2(target.y - attacker.y, target.x - attacker.x);
    target.lastAttacker = attacker;
    if (zone) target.lastZone = zone;
    this.press(target, SUPPRESS.hit, attacker);
    // Под личиной ранивший остаётся неузнанным — выдаёт только убийство (kill).
    if (attacker && !attacker.disguised && !FACTIONS[attacker.faction].authority && FACTIONS[target.faction].authority && !attacker.hostile) {
      attacker.hostile = true;
      this.law.declare(attacker, 'attackCp');
      if (attacker.isPlayer) this.bus.emit('log', { text: 'Вы напали на Протекторат — ВС будет стрелять без предупреждения.', kind: 'law' });
    }
    if (target.health <= 0) {
      this.felled = this.blowOf(target, amount, attacker, zone);
      // Тяжёлое ранение, если не в голову без шлема, не взрыв вплотную и не урон «с запасом».
      const again = this.careful && !target.isPlayer && this.time - target.raisedAt < CAREFUL.again && this.lieFor?.(target) == null;
      if (again) this.secondFalls++;
      if (!instant && !again && -target.health <= target.maxHealth * DOWNED.overkill) this.down(target, attacker);
      else this.kill(target, attacker);
      this.felled = null;
    }
    this.onDamage(target, attacker, !target.alive);
  }

  /** Прижать огнём: подавление + amount (не больше 1); by — чьи пули (Character.suppressBy). */
  press(c: Character, amount: number, by: Character | null = null): void {
    if (!c.alive || c.downed || amount <= 0) return;
    c.suppress = Math.min(1, c.suppress + amount);
    c.suppressAt = this.time;
    if (by) c.suppressBy = by;
  }

  /**
   * Тяжёлое ранение: падает и DOWNED.time с истекает кровью (потом смерть от ранившего), если никто
   * не поднимет. Не боец: не стреляет, не ходит (игрок ползёт), его не обстреливают.
   */
  down(c: Character, by: Character | null): void {
    if (!c.alive || c.downed) return;
    // Падает по ходу удара (отрисовка; тело потом лежит так же).
    c.fallAng = this.felled ? this.felled.ang : by && by !== c ? c.hurtAng : c.facing + Math.PI;
    c.fall = this.fallOf(c);
    const lie = (c.isPlayer ? null : this.lieFor?.(c)) ?? DOWNED.time;
    c.downedUntil = this.time + lie;
    c.downedAt = this.time;
    c.downedSpan = lie;
    c.evacStable = false;
    c.health = 1;
    c.bleed = 0;
    c.bandageUntil = c.plantUntil = c.reloadUntil = 0;
    this.cancelRevive(c);
    this.stopDrag(c);
    c.dash = null;
    c.aiming = false;
    c.aim = c.recoil = c.kick = 0;
    c.crouch = false;
    c.suppress = 0;
    c.wantX = c.wantY = 0;
    c.stagger = 0;
    c.kneelUntil = 0;
    if (by) c.lastAttacker = by;
    this.downs++;
    // Кого он вёл или проверял — отпущены; его самого не проверяют.
    for (const o of this.entities.list) if (o.law.handler === c && o !== c && o.law.phase !== 'jailed') this.law.clear(o);
    if (c.law.phase === 'ordered' || c.law.phase === 'checking' || c.law.phase === 'fleeing') this.law.clear(c);
    c.say(this.rng.pick(DOWNED.lines.down), this.time, 2.5);
    if (c.isPlayer) this.bus.emit('log', { text: `Вы тяжело ранены: ${DOWNED.time} с, пока свои не поднимут. E — не ждать помощи.`, kind: 'law' });
    else if (by?.isPlayer) this.bus.emit('log', { text: `Тяжело ранен: ${c.name}.`, kind: 'world' });
  }

  /** Кто сейчас поднимает лежащего (или null). */
  reviverOf(t: Character): Character | null {
    for (const o of this.entities.list) if (o.reviving === t && o.reviveUntil > 0) return o;
    return null;
  }

  /**
   * Может ли h поднять лежащего t (свой, рядом; бинт или аптечка — быстрее и крепче, без них — подручными,
   * DOWNED.bare) — или, если arrest, «стабилизировать» и задержать (сотрудник Протектората и враг Протектората).
   */
  canRevive(h: Character, t: Character, arrest = false): boolean {
    if (!t.alive || !t.downed || !h.fit || h === t || this.busy(h)) return false;
    if (Math.hypot(t.x - h.x, t.y - h.y) > DOWNED.reach + h.radius) return false;
    const other = this.reviverOf(t);
    if (other && other !== h) return false;
    if (arrest) return FACTIONS[h.faction].authority && !FACTIONS[t.faction].authority && (t.faction === 'rebel' || t.hostile);
    return !this.isHostile(h, t) && !(FACTIONS[h.faction].authority && !FACTIONS[t.faction].authority && (t.faction === 'rebel' || t.hostile));
  }

  /** Начать поднимать лежащего (DOWNED.reviveTime с, медик быстрее, без бинта — × bare.time) или стабилизировать для ареста. */
  startRevive(h: Character, t: Character, arrest = false): boolean {
    if (!this.canRevive(h, t, arrest)) return false;
    this.stopDrag(h);
    const bare = this.hasDressing(h) ? 1 : DOWNED.bare.time;
    h.reviveUntil = this.time + (arrest ? DOWNED.cuffTime : DOWNED.reviveTime * (isMedic(h) ? DOWNED.medicMul : 1) * bare);
    h.reviving = t;
    h.reviveArrest = arrest;
    // Руки одни: недозаряженный магазин — потом.
    h.reloadUntil = 0;
    h.aim = 0;
    const lines = arrest ? DOWNED.lines.cuff : FACTIONS[h.faction].authority ? DOWNED.lines.cpHelp : DOWNED.lines.help;
    h.say(this.rng.pick(lines), this.time, 2);
    return true;
  }

  /** Бросить поднимать (отошёл, сам ранен, лежащий умер). */
  cancelRevive(h: Character): void {
    h.reviveUntil = 0;
    h.reviving = null;
    h.reviveArrest = false;
  }

  /** Поднят (или стабилизирован и задержан): встаёт с долей здоровья, хромает. */
  private finishRevive(h: Character): void {
    const t = h.reviving;
    const arrest = h.reviveArrest;
    this.cancelRevive(h);
    if (!t || !t.alive || !t.downed || !h.fit || Math.hypot(t.x - h.x, t.y - h.y) > DOWNED.reach + h.radius + 14) return;
    if (arrest) {
      this.raise(t, t.maxHealth * DOWNED.reviveHp * 0.6);
      // Ствол отобран (в руки уже не взять), задержанный больше не «напавший».
      this.equip(t, null);
      t.hostile = false;
      this.law.arrest(h, t, t.faction === 'rebel' ? 'rebel' : 'resisting');
      return;
    }
    const medic = isMedic(h);
    // Нет бинта и аптечки — подручными (ремень вместо жгута): встаёт слабее.
    const id = h.inventory.has('medkit') && (medic || !h.inventory.has('bandage')) ? 'medkit' : h.inventory.has('bandage') ? 'bandage' : null;
    if (id && !h.inventory.remove(id, 1)) return;
    this.raise(t, t.maxHealth * (id === 'medkit' ? DOWNED.kitHp : id ? DOWNED.reviveHp : DOWNED.bare.hp) * (medic ? DOWNED.medicHp : 1));
    this.revives++;
    this.onRevive(h, t);
    if (t.isPlayer) this.bus.emit('log', { text: `${h.name} поднял вас на ноги.`, kind: 'system' });
    else if (h.isPlayer) this.bus.emit('log', { text: `Вы подняли ${t.name}.`, kind: 'system' });
  }

  /** Встать после тяжёлого ранения с hp здоровья (кровь остановлена, хромает). */
  raise(t: Character, hp: number): void {
    t.downedUntil = 0;
    t.evacStable = false;
    t.health = Math.max(1, Math.min(t.maxHealth, hp));
    t.bleed = 0;
    t.limpUntil = this.time + HITS.limpTime;
    t.raisedAt = this.time;
    t.lastHurt = this.time;
    this.stopDrag(t);
  }

  /** Тащить лежащего (свой или пленный — кто угодно рядом, кого ещё не тащат). */
  startDrag(h: Character, t: Character): boolean {
    if (!t.alive || !t.downed || !h.fit || this.busy(h) || t.draggedBy || h.dragging) return false;
    if (Math.hypot(t.x - h.x, t.y - h.y) > DOWNED.reach + h.radius) return false;
    h.dragging = t;
    t.draggedBy = h;
    return true;
  }

  /** Отпустить (кого тащит c или кто тащит c). */
  stopDrag(c: Character): void {
    if (c.dragging) {
      c.dragging.draggedBy = null;
      c.dragging = null;
    }
    if (c.draggedBy) {
      c.draggedBy.dragging = null;
      c.draggedBy = null;
    }
  }

  /** Лежащий на верёвке: в DOWNED.dragDist px позади тащащего (сквозь стены не тянется). */
  private updateDrag(): void {
    for (const c of this.entities.list) {
      const t = c.dragging;
      if (!t) continue;
      const d = Math.hypot(t.x - c.x, t.y - c.y);
      if (!t.alive || !t.downed || !c.fit || d > DOWNED.dragBreak) {
        this.stopDrag(c);
        continue;
      }
      if (d > DOWNED.dragDist) {
        const k = (d - DOWNED.dragDist) / d;
        t.x -= (t.x - c.x) * k;
        t.y -= (t.y - c.y) * k;
        resolveBodyVsTiles(this.map, t);
      }
    }
  }

  /**
   * Прячется ли присевший t за бетонным блоком от взгляда из (ox, oy): блок на линии не дальше
   * CROUCH.coverReach от него, смотрящий дальше hideMinDist, t давно не стрелял.
   */
  concealed(t: Character, ox: number, oy: number): boolean {
    if (!t.crouch || this.time - t.lastFired < CROUCH.revealAfterShot) return false;
    const d = Math.hypot(ox - t.x, oy - t.y);
    if (d < CROUCH.hideMinDist) return false;
    // В траншее с бруствером в сторону смотрящего — тоже скрыт (вдоль траншеи — виден).
    if (parapetDist(this.map, t.x, t.y, (ox - t.x) / d, (oy - t.y) / d) >= 0) return true;
    let block = false;
    castRayWith(this.map, t.x, t.y, (ox - t.x) / d, (oy - t.y) / d, CROUCH.coverReach, (x, y) => {
      if (this.map.tileAt(x, y) === T.BARRIER) block = true;
      return block || this.map.blocksShot(x, y);
    });
    return block;
  }

  /** Кто слушает гибель персонажей: постоянный состав (возрождение), выборы коменданта. */
  readonly deathListeners: ((c: Character, killer: Character | null) => void)[] = [];

  /** Задаёт WarSystem: ранение/гибель (тревога при нападении на ВС в городе). */
  onDamage: (target: Character, attacker: Character | null, killed: boolean) => void = () => {};

  kill(c: Character, killer: Character | null, how: string | null = null): void {
    // Тяжелораненый уже лежит — тело не падает второй раз.
    const lying = c.downedUntil > 0;
    if (!lying) c.fallAng = this.felled ? this.felled.ang : c.lastAttacker ? Math.atan2(c.y - c.lastAttacker.y, c.x - c.lastAttacker.x) : c.facing + Math.PI;
    const doll = this.fallOf(c);
    c.fall = null;
    c.alive = false;
    c.health = 0;
    // Раны, огонь, оглушение и отдача в новую жизнь не переходят (игрок возрождается тем же персонажем).
    c.bleed = 0;
    c.bandageUntil = 0;
    c.plantUntil = 0;
    c.limpUntil = c.armUntil = 0;
    c.burnUntil = 0;
    c.stunUntil = 0;
    c.flashUntil = 0;
    c.stagger = c.daze = c.kneelUntil = 0;
    c.dash = null;
    c.stamina = 1;
    c.spent = false;
    resetMelee(c.melee);
    c.speedMul = 1;
    c.recoil = c.kick = c.aim = 0;
    c.wantX = c.wantY = c.vx = c.vy = 0;
    c.suppress = 0;
    c.crouch = false;
    c.downedUntil = 0;
    c.evacStable = false;
    c.badAmmo = false;
    this.cancelRevive(c);
    this.stopDrag(c);
    this.kills++;
    const loot = c.inventory.takeAll();
    // Надетое — на теле; у бойца в форме (ВС, армия) с шансом — шлем и бронежилет его стороны.
    // Тело остаётся в том, в чём человек погиб, пока вещи с него не сняли.
    const look = this.lookOf?.(c) ?? null;
    const worn = { ...c.gear };
    // Форма выдана вещами (игрок) или её нет вовсе — снять можно всё, что видно.
    let full = !!c.kitUnit || (c.faction !== 'cp' && c.faction !== 'rebel');
    const onBody = (ids: readonly GearId[]) => {
      full = true;
      for (const id of ids) {
        loot.push({ id, qty: 1 });
        worn[ITEMS[id].gear!.slot] ??= id;
      }
    };
    loot.push(...gearLoot(c));
    // Наручники на поясе стражи: с тела — тому, кто нашёл (systems/Cuffs).
    if (c.faction === 'cp') loot.push({ id: 'cuffs', qty: 1 });
    const drop = GEAR.drops[c.faction];
    if (drop && this.rng.chance(GEAR.dropChance)) {
      // ВС — форма юнита по частям (у игрока она и так надета — уже в луте).
      // Армия сопротивления — экипировка профессии по частям (REBEL_KITS).
      const rebel = c.faction === 'rebel' && c.profession ? REBEL_KITS[c.profession] : undefined;
      if (c.faction === 'cp') {
        if (!c.kitUnit) onBody(cpKitIds(cpUnit(c.rank).unit, lookSeed(c.pid)));
      } else if (rebel) {
        if (!c.kitUnit) onBody(rebel);
      } else {
        const a = roleArmor(c);
        if (a.head > 0) loot.push({ id: drop.head, qty: 1 });
        if (a.torso > 0) loot.push({ id: drop.torso, qty: 1 });
      }
    }
    c.weapon = null;
    c.mag = 0;
    c.mags = {};
    const passport = c.passport;
    c.passport = null;
    this.corpses.push({ passport, x: c.x, y: c.y, faction: c.faction, profession: c.profession, killer, rank: c.rank, name: c.name, until: this.time + COMBAT.corpseTime, loot, pid: c.pid, t: this.time, look, dress: { worn, full, bare: false, taken: 0 }, ruined: !full && (c.faction === 'cp' || (!!c.profession && !!REBEL_KITS[c.profession])), weapon: killer?.weapon ? WEAPONS[killer.weapon].class : null, fell: { at: lying ? -1e9 : this.time, ang: c.fallAng, doll } });
    // Разорвать связи: кого он вёл/проверял, кто вёл его.
    for (const o of this.entities.list) if (o.law.handler === c && o !== c) this.law.clear(o);
    if (c.law.phase !== 'none') this.law.release(c);
    // Убийство выдаёт подпольщика под личиной: маскировка спадает, он в розыске; за убитого из Протектората — ещё и враг.
    if (killer && killer !== c && killer.disguised && !this.unseen?.(killer, c)) {
      this.reveal(killer, `убили ${c.name}`);
      if (!FACTIONS[killer.faction].authority) {
        const cop = FACTIONS[c.faction].authority;
        this.law.declare(killer, cop ? 'attackCp' : 'murder');
        if (cop) killer.hostile = true;
      }
    }
    // Реплики: убийца радуется, свои рядом замечают потерю.
    if (killer && killer !== c) bark(killer, 'kill', this.time, this.rng);
    const side = barkSide(c);
    for (const o of this.entities.near(c.x, c.y, BARKS.manDownRadius, nearKill)) {
      if (o !== c && o !== killer && o.alive && barkSide(o) === side && lineOfSight(this.map, o.x, o.y, c.x, c.y)) {
        if (bark(o, 'manDown', this.time, this.rng)) break;
      }
    }
    const who = c.isPlayer ? 'Вы погибли' : `Убит: ${c.name} (${FACTIONS[c.faction].role})`;
    const by = killer ? (killer.isPlayer ? ' — вами' : ` — ${killer.name}`) : '';
    const why = how ?? (c.lastZone === 'head' ? HITS.headshotLine : null);
    this.bus.emit('log', { text: who + by + (why ? ` (${why})` : ''), kind: FACTIONS[c.faction].authority ? 'radio' : 'world', ...about(c, killer) });
    if (c.isPlayer) c.respawnAt = this.time + COMBAT.respawnDelay;
    else this.dead.push(c);
    for (const l of this.deathListeners) l(c, killer);
  }

  /** Лечение медиком / аптечкой: останавливает кровотечение. true — если было кого лечить. */
  heal(target: Character, amount: number): boolean {
    if (!target.alive) return false;
    // Медик ставит тяжелораненого на ноги.
    if (target.downed) {
      this.raise(target, target.maxHealth * DOWNED.reviveHp * DOWNED.medicHp);
      this.revives++;
      return true;
    }
    if (target.health >= target.maxHealth && target.bleed <= 0) return false;
    target.health = Math.min(target.maxHealth, target.health + amount);
    target.bleed = 0;
    // Вылечили — прежнее тяжёлое ранение не в счёт (CAREFUL.again).
    if (target.health >= target.maxHealth * 0.75) target.raisedAt = -1e9;
    return true;
  }

  /** Есть чем перевязаться (бинт или аптечка). */
  hasDressing(c: Character): boolean {
    return c.inventory.has('bandage') || c.inventory.has('medkit');
  }

  /**
   * Начать перевязку (B у игрока; NPC — сам): HITS.bandageTime с стоит, потом бинт (или аптечка)
   * останавливает кровотечение и немного лечит; аптечка ещё и снимает хромоту и рану руки.
   */
  startBandage(c: Character): boolean {
    if (!c.alive || this.busy(c) || !this.hasDressing(c)) return false;
    if (c.bleed <= 0 && c.health >= c.maxHealth) return false;
    c.bandageUntil = this.time + HITS.bandageTime;
    c.reloadUntil = 0;
    c.aim = 0;
    return true;
  }

  private finishBandage(c: Character): void {
    c.bandageUntil = 0;
    // Сильно ранен — аптечка, иначе бинт (аптечки берегут).
    const wantKit = c.health < c.maxHealth * 0.5 || !c.inventory.has('bandage');
    const id = wantKit && c.inventory.has('medkit') ? 'medkit' : c.inventory.has('bandage') ? 'bandage' : 'medkit';
    if (!c.inventory.remove(id, 1)) return;
    c.bleed = 0;
    c.health = Math.min(c.maxHealth, c.health + (ITEMS[id].heal ?? 0));
    if (id === 'medkit') c.limpUntil = c.armUntil = 0;
    if (c.isPlayer) this.bus.emit('log', { text: id === 'medkit' ? 'Рана обработана аптечкой.' : 'Перевязались: кровь остановлена.', kind: 'system' });
  }

  /** Ближайшее тело в радиусе. */
  corpseNear(x: number, y: number, r: number): Corpse | null {
    let best: Corpse | null = null;
    let bestD = r;
    for (const c of this.corpses) {
      const d = Math.hypot(c.x - x, c.y - y);
      if (d < bestD && c.loot.length > 0) {
        bestD = d;
        best = c;
      }
    }
    return best;
  }

  /** Забрать с тела всё, что влезет. Возвращает, сколько стопок взято. */
  loot(c: Character, corpse: Corpse): number {
    let taken = 0;
    for (let i = corpse.loot.length - 1; i >= 0; i--) {
      const s = corpse.loot[i];
      const k = c.inventory.add(s.id, s.qty);
      if (k > 0) taken++;
      this.unload(corpse, s, k);
    }
    return taken;
  }

  /** Убрать с тела k штук из стопки s; снятая одежда пропадает и с рисунка. false — столько там нет. */
  unload(corpse: Corpse, s: Stack, k: number): boolean {
    const i = corpse.loot.indexOf(s);
    if (i < 0 || s.qty < k) return false;
    s.qty -= k;
    if (s.qty > 0) return true;
    corpse.loot.splice(i, 1);
    if (corpse.dress && !corpse.loot.some((o) => o.id === s.id)) stripBody(corpse.dress, s.id);
    return true;
  }

  /** След на земле (ограниченный список: старые уходят первыми). */
  addDecal(x: number, y: number, kind: Decal['kind'], life: number, ang: number, size: number, from: Character | null = null): void {
    const D = COMBAT.decals;
    this.decals.push({ x, y, kind, until: this.time + life, ang, size, from });
    if (this.decals.length > D.max) this.decals.splice(0, this.decals.length - D.max);
  }

  /** Капля крови под раненым c, в пределах ±dx и от −up до 8 px по высоте. Перевязан и лежит на носилках — не капает. */
  private drip(c: Character, dx: number, up: number, min: number, max: number): void {
    const x = c.x + this.rng.range(-dx, dx);
    const y = c.y + this.rng.range(-up, 8);
    const ang = this.rng.range(0, Math.PI);
    const size = this.rng.range(min, max);
    if (!c.evacStable) this.addDecal(x, y, 'blood', COMBAT.decals.bloodTime, ang, size, c);
  }

  /** Какую гранату бросит: выбранную, нет её — первую, что есть. */
  grenadeOf(c: Character): GrenadeId | null {
    return c.inventory.has(c.grenadeKind) ? c.grenadeKind : (GRENADE_KINDS.find((g) => c.inventory.has(g)) ?? null);
  }

  /** Сколько горит запал гранаты, с. */
  fuseOf(k: GrenadeId): number {
    const G = GRENADE;
    return k === 'smoke_grenade' ? G.smoke.fuse : k === 'fire_grenade' ? G.fire.fuse : k === 'flashbang' ? RESPONSE.flash.fuse : G.fuse;
  }

  /** Куда упадёт граната, брошенная c к точке: угол и путь (не дальше maxThrow; стена ближе — перед ней). */
  grenadeLanding(c: Character, tx: number, ty: number): { ang: number; land: number } {
    const ang = Math.atan2(ty - c.y, tx - c.x);
    const d = Math.max(GRENADE.minThrow, Math.min(GRENADE.maxThrow, Math.hypot(tx - c.x, ty - c.y)));
    const wall = castRayWith(this.map, c.x, c.y, Math.cos(ang), Math.sin(ang), d, (x, y) => this.map.blocksShot(x, y));
    return { ang, land: Math.max(0, Math.min(d, wall - 8)) };
  }

  /** Может ли бросить гранату (kind — какую; без kind — любую). */
  canThrow(c: Character, kind: GrenadeId | null = null): boolean {
    if (!c.alive || this.time < c.nextGrenade || c.stunUntil > this.time || this.busy(c)) return false;
    return kind ? c.inventory.has(kind) : GRENADE_KINDS.some((k) => c.inventory.has(k));
  }

  /**
   * Бросить гранату к точке (не дальше GRENADE.maxThrow). Стена останавливает полёт — граната
   * падает перед ней; бетонный блок перелетает. kind — какую (по умолчанию выбранную c.grenadeKind,
   * если её нет — первую, что есть); cooked — сколько запал уже горел в руке, с (FIELDCRAFT.cook). Возвращает гранату или null.
   */
  throwGrenade(c: Character, tx: number, ty: number, kind: GrenadeId | null = null, cooked = 0): Grenade | null {
    const k = kind ?? this.grenadeOf(c);
    if (!k || !this.canThrow(c, k)) return null;
    const G = GRENADE;
    const { ang, land } = this.grenadeLanding(c, tx, ty);
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    c.inventory.remove(k, 1);
    c.nextGrenade = this.time + G.cooldown;
    c.facing = ang;
    c.throwAt = this.time;
    c.throwAng = ang;
    const fuse = cooked > 0 ? Math.max(FIELDCRAFT.cook.min, this.fuseOf(k) - cooked) : this.fuseOf(k);
    const g: Grenade = {
      kind: k, x: c.x, y: c.y, x0: c.x, y0: c.y, x1: c.x + dx * land, y1: c.y + dy * land,
      flight: 0, dur: Math.max(0.15, land / G.speed), at: this.time + fuse, thrower: c,
    };
    this.grenades.push(g);
    this.grenadesThrown++;
    return g;
  }

  /** Какой гранатой минировать: выбранной (если не дымовая), иначе осколочной или зажигательной. */
  mineKindOf(c: Character): 'grenade' | 'fire_grenade' | null {
    if (c.grenadeKind !== 'smoke_grenade' && c.grenadeKind !== 'flashbang' && c.inventory.has(c.grenadeKind)) return c.grenadeKind;
    return c.inventory.has('grenade') ? 'grenade' : c.inventory.has('fire_grenade') ? 'fire_grenade' : null;
  }

  /** Начать ставить растяжку под ноги (MINE.plantTime с). false — нечем или занят. */
  startPlant(c: Character, kind: 'grenade' | 'fire_grenade' | null = this.mineKindOf(c)): boolean {
    if (!kind || !c.alive || this.busy(c) || !c.inventory.has(kind)) return false;
    c.plantUntil = this.time + MINE.plantTime;
    c.reloadUntil = 0;
    c.plantKind = kind;
    c.aim = 0;
    return true;
  }

  /** Растяжка поставлена (граната из инвентаря): рядом тело — минируется тело. */
  plantMine(c: Character, kind: 'grenade' | 'fire_grenade', x = c.x, y = c.y): Mine | null {
    if (!c.inventory.remove(kind, 1)) return null;
    let corpse: Corpse | null = null;
    let bestD: number = MINE.corpseReach;
    for (const k of this.corpses) {
      const d = Math.hypot(k.x - x, k.y - y);
      if (d < bestD && !this.mines.some((m) => m.corpse === k)) {
        bestD = d;
        corpse = k;
      }
    }
    const m: Mine = { x: corpse ? corpse.x : x, y: corpse ? corpse.y : y, kind, owner: c, alliance: FACTIONS[c.faction].authority, armedAt: this.time + MINE.arm, corpse };
    this.mines.push(m);
    if (this.mines.length > MINE.max) this.mines.shift();
    this.mineStats.planted++;
    if (c.isPlayer) this.bus.emit('log', { text: corpse ? `Тело заминировано (${ITEMS[kind].name.toLowerCase()}).` : `Растяжка поставлена (${ITEMS[kind].name.toLowerCase()}). Своих не заденет.`, kind: 'system' });
    return m;
  }

  /** Задевает ли растяжку этот персонаж: враг стороны ставившего (мирные — нет). */
  private minesFor(m: Mine, o: Character): boolean {
    if (!o.alive || o === m.owner) return false;
    if (m.alliance) return (o.faction === 'rebel' && !o.disguised) || o.hostile;
    return FACTIONS[o.faction].authority;
  }

  /** Растяжки: сработать от врага рядом; сотрудники Протектората замечают и обезвреживают чужие. */
  private updateMines(dt: number): void {
    this.mineScan -= dt;
    const scan = this.mineScan <= 0;
    if (scan) this.mineScan = MINE.scanEvery;
    for (let i = this.mines.length - 1; i >= 0; i--) {
      const m = this.mines[i];
      // Заминированное тело сожгли или увезли — растяжка вместе с ним.
      if (m.corpse && !this.corpses.includes(m.corpse)) {
        this.mines.splice(i, 1);
        continue;
      }
      if (this.time < m.armedAt) continue;
      let fired = false;
      for (const o of this.entities.near(m.x, m.y, MINE.trigger + 12, near)) {
        if (Math.hypot(o.x - m.x, o.y - m.y) < MINE.trigger + o.radius * 0.5 && this.minesFor(m, o)) {
          fired = true;
          break;
        }
      }
      if (fired) {
        this.mines.splice(i, 1);
        this.mineStats.triggered++;
        // Щелчок — и взрыв через delay: граната «уже на земле».
        this.grenades.push({ kind: m.kind, x: m.x, y: m.y, x0: m.x, y0: m.y, x1: m.x, y1: m.y, flight: 1, dur: 0.1, at: this.time + MINE.delay, thrower: m.owner });
        continue;
      }
      if (!scan || m.alliance) continue;
      // Заметить чужую растяжку: сотрудник Протектората видит её вблизи (в угле обзора, прямая видимость).
      for (const o of this.entities.near(m.x, m.y, MINE.spot, near)) {
        if (!o.alive || o.isPlayer || !FACTIONS[o.faction].authority) continue;
        const a = Math.atan2(m.y - o.y, m.x - o.x);
        if (Math.abs(angleDiff(a, o.facing)) > Math.PI / 3 || !lineOfSight(this.map, o.x, o.y, m.x, m.y)) continue;
        if (!this.rng.chance(MINE.spotChance * MINE.scanEvery)) continue;
        this.mines.splice(i, 1);
        this.mineStats.defused++;
        o.say(this.rng.pick(MINE.lines.spot), this.time, 2);
        this.bus.emit('log', { text: `Надзор: ${o.name} обезвредил растяжку — ${this.map.zoneAtWorld(m.x, m.y)?.name ?? 'город'}.`, kind: 'radio' });
        break;
      }
    }
  }

  /** Поджечь: горит time с, урон FIRE.dps в секунду (засчитывается поджёгшему). */
  ignite(c: Character, by: Character | null, time: number = FIRE.burnTime): void {
    c.burnUntil = Math.max(c.burnUntil, this.time + time);
    c.burnBy = by;
  }

  /** Сколько бросков и взрывов было (для тестов и отладки). */
  grenadesThrown = 0;

  /** Множитель урона взрыва по линии: стена — 0, бетонный блок — ослабляет. */
  private blastCover(x0: number, y0: number, x1: number, y1: number): number {
    const d = Math.hypot(x1 - x0, y1 - y0);
    if (d < 1) return 1;
    let mul = 1;
    let inBarrier = false;
    castRayWith(this.map, x0, y0, (x1 - x0) / d, (y1 - y0) / d, d, (x, y) => {
      if (this.map.blocksShot(x, y)) {
        mul = 0;
        return true;
      }
      const b = this.map.tileAt(x, y) === T.BARRIER;
      if (b && !inBarrier) mul *= GRENADE.barrierMul;
      inBarrier = b;
      return false;
    });
    return mul;
  }

  /** Граната сработала. */
  private detonate(g: Grenade): void {
    const G = GRENADE;
    const by = g.thrower.alive || g.thrower.isPlayer ? g.thrower : null;
    if (g.kind === 'smoke_grenade') {
      this.addSmoke(g.x, g.y);
      this.shots.push({ x: g.x, y: g.y, t: this.time, shooter: g.thrower, weapon: 'smoke', noise: 500 });
      return;
    }
    if (g.kind === 'flashbang') {
      this.flashbang(g.x, g.y, g.thrower);
      return;
    }
    if (g.kind === 'fire_grenade') {
      this.fires.push({ x: g.x, y: g.y, r: G.fire.radius, until: this.time + G.fire.time, owner: g.thrower });
      this.blasts.push({ x: g.x, y: g.y, t: 0.5, life: 0.5, r: G.fire.radius, kind: 'fire' });
      this.addDecal(g.x, g.y, 'scorch', COMBAT.decals.scorchTime, this.rng.range(0, Math.PI), 0.9);
      this.shots.push({ x: g.x, y: g.y, t: this.time, shooter: g.thrower, weapon: 'blast', noise: G.noise * 0.6 });
      this.emit('fire', g.x, g.y, 0, null, by, null, 'blast', G.fire.radius);
      for (const o of this.entities.near(g.x, g.y, G.fire.radius, near)) {
        if (!o.alive || this.blastCover(g.x, g.y, o.x, o.y) <= 0) continue;
        this.ignite(o, by);
        this.damage(o, G.fire.damage * (1 - Math.hypot(o.x - g.x, o.y - g.y) / (G.fire.radius * 1.4)), by, 'blast');
      }
      return;
    }
    // Осколочная (у пиротехника — ещё и пламя, как раньше).
    this.explode(g.x, g.y, g.thrower, 'frag', 1);
    if (g.thrower.profession === 'pyro') this.fires.push({ x: g.x, y: g.y, r: G.radius * FIRE.zoneRadiusMul, until: this.time + FIRE.zoneTime, owner: g.thrower });
  }

  /**
   * Светошумовая: вспышка и хлопок, без урона. В радиусе RESPONSE.flash.radius и в прямой видимости (стена закрывает
   * целиком) — оглушён (stunUntil: медленнее, прицел сброшен), ослеплён (flashUntil: Gunner не видит и не стреляет)
   * и прижат; ближе к центру — дольше.
   */
  flashbang(x: number, y: number, thrower: Character): void {
    const F = RESPONSE.flash;
    this.blasts.push({ x, y, t: COMBAT.blastTime, life: COMBAT.blastTime, r: F.radius, kind: 'flash' });
    this.shots.push({ x, y, t: this.time, shooter: thrower, weapon: 'blast', noise: GRENADE.noise * 0.7 });
    this.emit('blast', x, y, 0, null, thrower.alive ? thrower : null, null, 'blast', F.radius * 0.5);
    for (const o of this.entities.near(x, y, F.radius, near)) {
      if (!o.alive || this.blastCover(x, y, o.x, o.y) <= 0) continue;
      const k = 1 - 0.5 * Math.min(1, Math.hypot(o.x - x, o.y - y) / F.radius);
      o.stunUntil = Math.max(o.stunUntil, this.time + F.stun * k);
      o.flashUntil = Math.max(o.flashUntil, this.time + F.blind * k);
      o.aim = 0;
      o.aiming = false;
      this.press(o, 1);
    }
  }

  /**
   * Взрыв (граната, ракета): урон по кругу GRENADE.radius × mul от центра к краю (стена закрывает,
   * блок ослабляет, жилет держит HITS.blastVest своей доли), осколки ранят и дальше — по рукам и
   * ногам с шансом; всем — кровотечение.
   */
  explode(x: number, y: number, thrower: Character, kind: 'frag' | 'rocket', mul: number): void {
    const G = GRENADE;
    const R = G.radius * mul;
    const by = thrower.alive || thrower.isPlayer ? thrower : null;
    this.blasts.push({ x, y, t: COMBAT.blastTime, life: COMBAT.blastTime, r: R, kind });
    this.addDecal(x, y, 'scorch', COMBAT.decals.scorchTime, this.rng.range(0, Math.PI), mul);
    this.shots.push({ x, y, t: this.time, shooter: thrower, weapon: 'blast', noise: G.noise });
    this.emit('blast', x, y, this.rng.range(0, Math.PI * 2), kind === 'rocket' ? 'launcher' : null, by, null, 'blast', R);
    const reach = R * G.fragReach;
    this.blastAt = { x, y };
    for (const o of this.entities.near(x, y, reach + 16, near)) {
      if (!o.alive) continue;
      const d = Math.max(0, Math.hypot(o.x - x, o.y - y) - o.radius * 0.5);
      if (d > reach) continue;
      let cover = this.blastCover(x, y, o.x, o.y);
      if (cover <= 0) continue;
      // В траншее, а взрыв снаружи (и не рядом) — бруствер гасит волну и осколки.
      if (inTrench(this.map, o.x, o.y) && !inTrench(this.map, x, y) && Math.hypot(o.x - x, o.y - y) > TRENCH.blastInside) cover *= TRENCH.blastMul;
      // Нырнул и лежит плашмя — волна и осколки проходят выше.
      if (isProne(o)) cover *= DASH.blast;
      const vest = armorOf(o).torso * HITS.blastVest;
      if (d <= R) {
        const k = 1 - (d / R) * (1 - G.edge);
        o.aim = 0;
        const dmg = G.damage * mul * k * cover * (1 - vest);
        this.wound(o, dmg, 'blast');
        // Вплотную к взрыву — насмерть, без тяжёлого ранения.
        this.damage(o, dmg, by, 'blast', d <= R * DOWNED.blastInstant && cover >= 0.99);
        this.shockBy(o, dmg);
      } else if (this.rng.chance(G.fragChance * cover)) {
        // Осколок на излёте — в руку или ногу.
        const zone: HitZone = this.rng.chance(0.5) ? 'arm' : 'leg';
        const dmg = G.fragDamage * mul * (1 - (d - R) / (reach - R));
        this.emit('hit', o.x, o.y, Math.atan2(o.y - y, o.x - x), null, by, o, zone, dmg, false);
        this.wound(o, dmg, zone);
        this.damage(o, dmg, by, zone);
        this.shockBy(o, dmg);
      }
    }
    this.blastAt = null;
    this.joltBodies(x, y, R);
    // Взрыв прижимает всех вокруг.
    const S = R * SUPPRESS.blastReach;
    for (const o of this.entities.near(x, y, S, near)) {
      const d = Math.hypot(o.x - x, o.y - y);
      if (d < S) this.press(o, SUPPRESS.blast * (1 - d / S));
    }
    // Попадания телом: ударная волна толкает от центра и оглушает (и за укрытием).
    if (this.impact) {
      const D = R * IMPACT.daze.blastReach;
      for (const o of this.entities.near(x, y, D, near)) {
        if (!o.fit) continue;
        const d = Math.hypot(o.x - x, o.y - y);
        if (d >= D) continue;
        o.daze = Math.min(1, o.daze + IMPACT.daze.blast * (1 - d / D));
        if (d < R) this.shove(o, Math.atan2(o.y - y, o.x - x), IMPACT.blastPush * (1 - d / R) * this.blastCover(x, y, o.x, o.y), IMPACT.blastPush);
      }
    }
  }

  /** Взрыв подбрасывает лежащих рядом: убитых и тяжелораненых (только картина падения). */
  private joltBodies(x: number, y: number, R: number): void {
    const jolt = (bx: number, by: number, f: Fall | null | undefined): void => {
      const d = Math.hypot(bx - x, by - y);
      if (!f || f.at === this.time || d >= R || this.blastCover(x, y, bx, by) <= 0) return;
      f.jolts.push({ at: this.time, ang: d > 1 ? Math.atan2(by - y, bx - x) : f.ang, push: RAGDOLL.push.blast * (1 - d / R), zone: 'blast' });
    };
    for (const b of this.corpses) if (!b.covered) jolt(b.x, b.y, b.fell?.doll);
    for (const o of this.entities.near(x, y, R, near)) if (o.downed) jolt(o.x, o.y, o.fall);
  }

  /**
   * Подрыв заряда без поражающего действия (блиндаж, постройка): вспышка, ударная волна, копоть и грохот на всю
   * округу, но урона нет — внутри никого нет, а закладчик стоит у входа. mul — размер эффекта от осколочной гранаты.
   */
  demolition(x: number, y: number, by: Character, mul: number): void {
    const G = GRENADE;
    const R = G.radius * mul;
    this.blasts.push({ x, y, t: COMBAT.blastTime, life: COMBAT.blastTime, r: R, kind: 'frag' });
    this.addDecal(x, y, 'scorch', COMBAT.decals.scorchTime, this.rng.range(0, Math.PI), mul * 1.5);
    this.shots.push({ x, y, t: this.time, shooter: by, weapon: 'blast', noise: G.noise });
    this.emit('blast', x, y, this.rng.range(0, Math.PI * 2), null, by, null, 'blast', R);
  }

  /** Дымовая завеса: тайлы в радиусе (куда дым дотекает, не сквозь стены) непрозрачны. */
  private addSmoke(x: number, y: number): void {
    const S = GRENADE.smoke;
    const ts = this.map.tileSize;
    const r = S.radius;
    const tiles: number[] = [];
    const cx = Math.floor(x / ts);
    const cy = Math.floor(y / ts);
    const rt = Math.ceil(r / ts);
    for (let ty = cy - rt; ty <= cy + rt; ty++) {
      for (let tx = cx - rt; tx <= cx + rt; tx++) {
        if (!this.map.inBounds(tx, ty) || this.map.blocksShot(tx, ty)) continue;
        const wx = (tx + 0.5) * ts;
        const wy = (ty + 0.5) * ts;
        if (Math.hypot(wx - x, wy - y) > r) continue;
        if (!lineOfSightShot(this.map, x, y, wx, wy)) continue;
        const i = ty * this.map.width + tx;
        tiles.push(i);
      }
    }
    for (const i of tiles) this.map.smoke[i]++;
    this.smokes.push({ x, y, r, born: this.time, until: this.time + S.time, tiles });
    this.emit('smoke', x, y, 0, null, null, null, null, r);
  }

  update(dt: number): void {
    this.time += dt;
    if (this.weight) this.bodyTick++;
    for (let i = this.blasts.length - 1; i >= 0; i--) if ((this.blasts[i].t -= dt) <= 0) this.blasts.splice(i, 1);
    if (this.decals.length && this.decals[0].until < this.time) {
      let k = 0;
      while (k < this.decals.length && this.decals[k].until < this.time) k++;
      this.decals.splice(0, k);
    }
    // Дым рассеивается.
    for (let i = this.smokes.length - 1; i >= 0; i--) {
      const s = this.smokes[i];
      if (this.time < s.until) continue;
      for (const t of s.tiles) if (this.map.smoke[t] > 0) this.map.smoke[t]--;
      this.smokes.splice(i, 1);
    }
    // Пламя: кто в нём — горит; горящие получают урон.
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i];
      if (this.time >= f.until) {
        this.fires.splice(i, 1);
        continue;
      }
      // Сквозь стену пламя не достаёт.
      for (const o of this.entities.near(f.x, f.y, f.r, near)) if (o.alive && this.blastCover(f.x, f.y, o.x, o.y) > 0) this.ignite(o, f.owner);
    }
    for (const c of this.entities.list) {
      if (!c.alive || c.burnUntil <= this.time) continue;
      this.damage(c, FIRE.dps * dt, c.burnBy && c.burnBy.alive ? c.burnBy : null);
    }
    // Гранаты: полёт по прямой к точке падения, взрыв по запалу.
    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const g = this.grenades[i];
      if (g.flight < 1) {
        g.flight = Math.min(1, g.flight + dt / g.dur);
        g.x = g.x0 + (g.x1 - g.x0) * g.flight;
        g.y = g.y0 + (g.y1 - g.y0) * g.flight;
      }
      if (this.time >= g.at) {
        this.grenades.splice(i, 1);
        this.detonate(g);
      }
    }
    this.updateBullets(dt);
    this.updateMines(dt);
    this.updateDrag();
    this.melee.update(dt);
    for (let i = this.corpses.length - 1; i >= 0; i--) if (this.corpses[i].until < this.time) this.corpses.splice(i, 1);
    while (this.shots.length > 0 && this.time - this.shots[0].t > 2) this.shots.shift();
    // Убитые NPC уходят из мира после тика (не посреди обхода списка мозгами).
    for (const c of this.dead) this.entities.remove(c);
    this.dead.length = 0;
    for (const c of this.entities.list) {
      if (!c.alive) continue;
      if (this.impact) this.updateImpact(c, dt);
      // Тяжелораненый: не дождался помощи — смерть от ранившего.
      if (c.downed) {
        if (this.time >= c.downedUntil) {
          if (this.selfAid?.(c)) {
            this.raise(c, c.maxHealth * DOWNED.reviveHp);
            continue;
          }
          const killer = c.lastAttacker && (c.lastAttacker.alive || c.lastAttacker.isPlayer) ? c.lastAttacker : null;
          this.bledOut++;
          this.kill(c, killer, 'истёк кровью');
          this.onDamage(c, killer, true);
          continue;
        }
        c.speedMul = c.draggedBy ? 0 : c.isPlayer ? DOWNED.crawl : 0;
        c.aim = 0;
        if (this.rng.chance(COMBAT.decals.bleedDrip * 1.5 * dt)) {
          this.drip(c, 8, 6, 0.4, 0.8);
        }
        continue;
      }
      // Подавление спадает, если давно не прибавлялось.
      if (c.suppress > 0 && this.time - c.suppressAt > SUPPRESS.hold) c.suppress = Math.max(0, c.suppress - SUPPRESS.decay * dt);
      // Поднимает раненого: отошёл или тот умер — бросил; время вышло — поднял.
      if (c.reviveUntil > 0) {
        const t = c.reviving;
        if (!t || !t.alive || !t.downed || Math.hypot(t.x - c.x, t.y - c.y) > DOWNED.reach + c.radius + 14) this.cancelRevive(c);
        else if (this.time >= c.reviveUntil) this.finishRevive(c);
      }
      const w = this.weaponOf(c);
      if (this.weight) this.updateBody(c, w, dt);
      if (this.tempo) this.updateSway(c, w, dt);
      // Перезарядка: магазином или по патрону (дробовик — пока не полон или не кончится запас).
      if (c.reloadUntil > 0 && this.time >= c.reloadUntil) {
        c.reloadUntil = 0;
        if (w?.perRound) {
          this.loadInstant(c, 1);
          if (c.mag < w.magazine && this.reserveAmmo(c) > 0) c.reloadUntil = this.time + w.reload;
        } else this.loadInstant(c);
      }
      // Перевязка: закончилась — кровь остановлена; NPC перевязывается сам, когда в него давно не попадали.
      if (c.bandageUntil > 0 && this.time >= c.bandageUntil) this.finishBandage(c);
      if (c.plantUntil > 0 && this.time >= c.plantUntil) {
        c.plantUntil = 0;
        this.plantMine(c, c.plantKind === 'fire_grenade' ? 'fire_grenade' : 'grenade');
      }
      if (!c.isPlayer && c.bleed > 0 && c.bandageUntil === 0 && this.time - c.lastHurt > COMBAT.selfHealCalm && this.hasDressing(c) && c.law.phase === 'none') {
        if (this.startBandage(c)) c.say('Перевязываюсь!', this.time, 1.5);
      }
      // Оглушение, перевязка, хромота — медленнее.
      const stunned = c.stunUntil > this.time;
      const dressing = this.busy(c);
      const m = c.melee;
      c.trench = inTrench(this.map, c.x, c.y);
      // Нокаут — лежит; блок — шаг короче; стойка — лицом к противнику (походка).
      if (m.block && !this.melee.guard(c, true)) m.block = false;
      m.engaged = m.stance > this.time;
      if (this.loaded(c)) c.aiming = false;
      // Попадания телом: на колене — стоит, пошатнулся или оглушён — шаг короче (без части мира impact — × 1).
      c.speedMul = m.ko > this.time || m.fell > this.time || c.kneelUntil > this.time ? 0 : (1 - c.stagger * IMPACT.stagger.slow) * (1 - c.daze * IMPACT.daze.slow) * (stunned ? COMBAT.stunSpeedMul : 1) * (dressing ? COMBAT.bandageSpeedMul : 1) * (c.limpUntil > this.time ? HITS.limp : 1) * (c.crouch ? CROUCH.speedMul : 1) * (c.dragging ? (c.dragging.evacStable ? HOSPITAL.evac.carry : DOWNED.dragSpeed) : 1) * (m.block ? MELEE.block.speedMul : 1);
      if (this.dashes.on) c.speedMul *= this.dashes.update(c, dt);
      // Прицеливание копится стоя (при ходьбе — медленнее), теряется на бегу, без ПКМ и при перезарядке.
      if (w && w.mode !== 'melee') {
        const running = c.moveSpeed > CHARACTER.walkSpeed * 1.2;
        if (c.aiming && !running && !stunned && !dressing && !this.reloading(c)) {
          const steady = (c.crouch ? CROUCH.aimMul : 1) * (1 - c.suppress * SUPPRESS.aimSlow) * (1 - c.stagger * IMPACT.stagger.aim) * (1 - c.daze * IMPACT.daze.aim) * (1 - c.shock * IMPACT.shock.aim);
          c.aim = Math.min(1, c.aim + (dt / w.aimTime) * (c.moveSpeed > 20 ? COMBAT.aimWhileMoving : 1) * steady);
        } else c.aim = Math.max(0, c.aim - dt * (running ? COMBAT.aimLossRun : COMBAT.aimLoss));
        c.recoil = Math.max(0, c.recoil - w.recovery * dt);
        // Ствол возвращается на линию прицела.
        const back = w.recovery * DEG * dt * COMBAT.kickReturn;
        c.kick = Math.abs(c.kick) <= back ? 0 : c.kick - Math.sign(c.kick) * back;
      } else {
        c.aim = 0;
        c.recoil = 0;
        c.kick = 0;
      }
      // Кровотечение — пока не перевяжут; истёк кровью — смерть от того, кто ранил.
      if (c.bleed > 0) {
        c.health -= c.bleed * dt;
        if (this.rng.chance(Math.min(1, c.bleed * COMBAT.decals.bleedDrip * dt))) {
          this.drip(c, 6, 4, 0.25, 0.5);
        }
        if (c.health <= 0) {
          // Истёк кровью до потери сознания — тяжёлое ранение (дальше таймер DOWNED.time).
          const killer = c.lastAttacker && (c.lastAttacker.alive || c.lastAttacker.isPlayer) ? c.lastAttacker : null;
          this.down(c, killer);
          continue;
        }
      } else if (this.time - c.lastHurt > COMBAT.regenDelay && c.health < c.maxHealth * COMBAT.regenCap) {
        // Регенерация — только без кровотечения и если давно не ранили.
        c.health = Math.min(c.maxHealth * COMBAT.regenCap, c.health + COMBAT.regenPerSec * dt);
      }
    }
  }

  /**
   * Пули летят; долетевшие попадают. Долетевшая остаётся в списке ещё на тик (done) — хвост
   * дорисуется до точки попадания. Ракета проверяет попадание на лету.
   */
  private updateBullets(dt: number): void {
    let k = 0;
    for (const b of this.bullets) if (!b.done) this.bullets[k++] = b;
    this.bullets.length = k;
    for (const b of this.bullets) {
      b.px = b.x;
      b.py = b.y;
      const from = b.dist;
      b.dist = Math.min(b.end, b.dist + b.speed * dt);
      if (b.rocket) {
        // Дымный след ракеты.
        b.trailT -= dt;
        if (b.trailT <= 0) {
          b.trailT = ROCKET.trailEvery;
          this.emit('rocket', b.x, b.y, Math.atan2(b.dy, b.dx), 'launcher', b.shooter);
        }
        const o = this.rocketHit(b, from, b.dist);
        if (o !== null) b.end = b.dist = o;
      } else if (b.live) this.flight(b, from);
      b.x = b.ox + b.dx * b.dist;
      b.y = b.oy + b.dy * b.dist;
      if (b.dist > from) this.nearMiss(b, from, b.dist);
      if (b.dist >= b.end) {
        b.done = true;
        this.land(b);
      }
    }
  }

  /**
   * Пуля на отрезке [t0, t1] пути прошла рядом: враги стрелка ближе SUPPRESS.radius прижаты (раз на
   * пулю), игрок ближе whizRadius слышит щелчок пролёта.
   */
  private nearMiss(b: Bullet, t0: number, t1: number): void {
    const R = SUPPRESS.radius;
    const mx = b.ox + b.dx * ((t0 + t1) / 2);
    const my = b.oy + b.dy * ((t0 + t1) / 2);
    const side = FACTIONS[b.shooter.faction].authority;
    for (const o of this.entities.near(mx, my, (t1 - t0) / 2 + R + 4, near)) {
      if (o === b.shooter || o === b.target || !o.alive || o.downed || b.pressed?.includes(o)) continue;
      const px = o.x - b.ox;
      const py = o.y - b.oy;
      const tc = Math.max(t0, Math.min(t1, px * b.dx + py * b.dy));
      // Пуля ещё не дошла до него (или уже прошла на прошлом отрезке) — не сейчас.
      if (tc <= t0 && t0 > 0) continue;
      // Полёт пули: он ещё впереди — свистнет, когда пролетит мимо (или попадёт в него).
      if (b.live && tc >= t1 && t1 < b.end) continue;
      const d = Math.hypot(o.x - (b.ox + b.dx * tc), o.y - (b.oy + b.dy * tc));
      if (d > R) continue;
      (b.pressed ??= []).push(o);
      if (o.isPlayer && d < SUPPRESS.whizRadius) this.emit('whiz', b.ox + b.dx * tc, b.oy + b.dy * tc, Math.atan2(b.dy, b.dx), b.kind, b.shooter, o, null, 1 - d / R);
      // Свои пули не прижимают.
      if (FACTIONS[o.faction].authority !== side) this.press(o, SUPPRESS.perShot * b.press * (1 - (d / R) * 0.5), b.shooter);
    }
  }

  /** Ракета на отрезке [t0, t1] пути задела кого-то (не ближе ROCKET.arm от стрелка) — где. */
  private rocketHit(b: Bullet, t0: number, t1: number): number | null {
    if (t1 < ROCKET.arm) return null;
    const mx = b.ox + b.dx * ((t0 + t1) / 2);
    const my = b.oy + b.dy * ((t0 + t1) / 2);
    let best: number | null = null;
    for (const o of this.entities.near(mx, my, (t1 - t0) / 2 + (this.hitbox ? 22 : 16), near)) {
      if (!o.alive || o === b.shooter) continue;
      if (this.hitbox) {
        const th = bodyEntry(o, b.ox, b.oy, b.dx, b.dy, this.time);
        if (th >= 0 && th <= t1 && bodyExit() >= t0 && (best === null || Math.max(t0, th) < best)) best = Math.max(t0, th);
        continue;
      }
      const px = o.x - b.ox;
      const py = o.y - b.oy;
      const t = px * b.dx + py * b.dy;
      if (t < t0 - o.radius || t > t1 + o.radius) continue;
      const d2 = px * px + py * py - t * t;
      if (d2 > o.radius * o.radius) continue;
      const th = Math.max(t0, t - Math.sqrt(o.radius * o.radius - d2));
      if (best === null || th < best) best = th;
    }
    return best;
  }

  /** Был ли выстрел ближе r за последние sec секунд (не свой). */
  heardShot(c: Character, r: number, sec = 1): Shot | null {
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i];
      if (this.time - s.t > sec) break;
      if (s.shooter !== c && !s.shooter?.atRange && Math.hypot(s.x - c.x, s.y - c.y) < Math.min(r, s.noise)) return s;
    }
    return null;
  }
}

/** Задержан: в наручниках, его заводят в камеру или он сидит. */
export function inCustody(c: Character): boolean {
  const p = c.law.phase;
  return p === 'cuffed' || p === 'entering' || p === 'jailed';
}

/** Гранаты по порядку выбора (Y у игрока). */
export const GRENADE_KINDS: readonly GrenadeId[] = ['grenade', 'smoke_grenade', 'fire_grenade', 'flashbang'];

/** Прямая видимость для дыма: сквозь стены и закрытые двери не течёт (дым сам себе не помеха). */
function lineOfSightShot(map: GameMap, x0: number, y0: number, x1: number, y1: number): boolean {
  const d = Math.hypot(x1 - x0, y1 - y0);
  if (d < 1) return true;
  return castRayWith(map, x0, y0, (x1 - x0) / d, (y1 - y0) / d, d, (x, y) => map.blocksShot(x, y)) >= d - 0.5;
}

/** Множитель урона на дистанции d: полный до effectiveRange, дальше линейно до falloff на range. */
export function falloffMul(w: WeaponDef, d: number): number {
  if (d <= w.effectiveRange || w.range <= w.effectiveRange) return 1;
  const k = Math.min(1, (d - w.effectiveRange) / (w.range - w.effectiveRange));
  return 1 + (w.falloff - 1) * k;
}
