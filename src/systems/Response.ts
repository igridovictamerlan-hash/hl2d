/** Описание системы — docs/response.md. */
import { REARLINE } from '../config/rearline';
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { Vec2 } from '../core/math';
import type { DoorGroup } from './DoorSystem';
import type { Violation } from '../config/law';
import { RESPONSE } from '../config/response';
import { PRECINCT } from '../config/precinct';
import { GANGS } from '../config/gangs';
import { CODE7 } from '../config/codeSeven';
import { RAID } from '../config/raid';
import { CHARACTER } from '../config/entities';
import { CP_UNIT, cpUnit } from '../config/factions';
import { CpBrain } from '../ai/brains/CpBrain';
import { CitizenBrain } from '../ai/brains/CitizenBrain';
import { GangOpBrain } from '../ai/brains/GangOpBrain';
import { HiredGunBrain } from '../ai/brains/HiredGunBrain';
import { ArmingBrain } from '../ai/brains/ArmingBrain';
import { HoldoutBrain } from '../ai/brains/HoldoutBrain';
import { SurrenderBrain } from '../ai/brains/SurrenderBrain';
import { OtaBrain } from '../ai/brains/OtaBrain';
import { computeBuildings, openAt, type Buildings } from '../world/buildings';
import { lineOfSight } from '../world/visibility';
import { FIRETEAMS } from '../config/fireteams';
import { T } from '../world/tiles';
import { whereOf } from '../world/places';
import { buildCordon, type CordonLine, type CordonShape } from './cordon';

const near: Character[] = [];
const DEG = Math.PI / 180;

/** Выход здания: дверь, точка снаружи (out) и внутри (inside), куда смотрит наружу (nx, ny), комната за ней. */
export interface Exit {
  door: DoorGroup;
  out: Vec2;
  inside: Vec2;
  nx: number;
  ny: number;
  room: number;
}

/** Комната здания: центр, места «веером» (spots), двери в соседние комнаты: id комнаты → точка входа в эту комнату. */
export interface Room {
  id: number;
  cx: number;
  cy: number;
  tiles: number;
  spots: Vec2[];
  links: Map<number, { door: DoorGroup; into: Vec2 }>;
}

/** План здания для операции: выходы, комнаты, порядок зачистки от входа. */
export interface BuildingPlan {
  id: number;
  exits: Exit[];
  rooms: Room[];
  /** Комната по тайлу (индекс тайла карты → id комнаты). */
  roomAt: Map<number, number>;
}

interface Suspect {
  c: Character;
  x: number;
  y: number;
  seen: number;
}

/** Пост оцепления: где стоять, куда смотреть, кто стоит, какой выход держит. */
interface Post {
  spot: Vec2;
  face: number;
  unit: Character | null;
  exit: Exit | null;
}

export type OpStage = 'contain' | 'assault' | 'done';

/**
 * Лента зоны штурма поперёк одного прохода (у ряда козел — все его стороны); место у неё изнутри (кто натягивает и
 * стоит), куда смотреть; натянута ли.
 */
export interface TapeLine {
  /** Номер прохода у наряда (CordonCrew). */
  row: number;
  parts: CordonLine[];
  at: Vec2;
  face: number;
  up: boolean;
}

/** Кто натягивает ленты: очередь своих лент и текущая. */
interface TapeCrew {
  u: Character;
  queue: TapeLine[];
  cur: TapeLine | null;
}

/** Зона штурма вокруг дома с засевшими: клетки внутри, куда уходить, ленты, кто их натягивает. */
export interface OpCordon {
  building: number;
  x: number;
  y: number;
  /** Охват (для отрисовки). */
  r: number;
  closed: boolean;
  cells: Set<number>;
  outside: Vec2[];
  lines: TapeLine[];
  crew: TapeCrew[];
  warnAt: number;
}

/** Вызов «забрать сдавшегося» (свой id: не рация, не Код 7). */
const ARREST_CALL = -4;

export interface Operation {
  id: number;
  x: number;
  y: number;
  where: string;
  suspects: Map<Character, Suspect>;
  building: BuildingPlan | null;
  posts: Post[];
  commander: Character | null;
  stage: OpStage;
  opened: number;
  /** Когда засел в здании (−1 — нет). */
  besieged: number;
  shoutAt: number;
  casualties: number;
  team: Team | null;
  /** Сколько раз группа отходила (второй раз — не шлём ту же). */
  tries: number;
  said: Set<string>;
  closed: boolean;
  /** Рейд по наводке (Casework): цель, этап (разведка — группа ждёт), когда выезжать. */
  raid?: { target: Character; phase: 'recon' | 'go'; until: number };
  /** Засевший забаррикадировал дверь (вскрывать дольше); бросали ли уже жребий. */
  barricaded?: boolean;
  barricadeTried?: boolean;
  /** Заложник засевшего: кто и у кого; бросали ли уже жребий. */
  hostage?: { c: Character; by: Character } | null;
  hostageTried?: boolean;
  /** Оцепления нет — кто едет забрать сдавшегося (handleSurrendered). */
  arrester?: Character | null;
  /** Потери спецназа за прошлые заходы; Легион на штурме (позвали один раз). */
  swatLost?: number;
  legion?: Character[];
  legionCalled?: boolean;
  /** Зона штурма: ленты вокруг дома (нет засевших в доме или рейд на разведке — null). */
  cordon?: OpCordon | null;
}

type TeamPhase = 'rest' | 'muster' | 'move' | 'stage' | 'stack' | 'breach' | 'clear' | 'sweep' | 'withdraw' | 'done' | 'return' | 'comb' | 'look';

/** Задание штаба группе (systems/Headquarters): дойти до точки и осмотреться (building −1) или проверить дом. */
export interface CombTask {
  x: number;
  y: number;
  building: number;
}

/** Прочёсывание района: чьё (дело штаба) и следующее задание (null — домой). */
interface Comb {
  key: object;
  next: (t: Team) => CombTask | null;
  /** Когда снова смотреть, кто вокруг. */
  look: number;
}

/** Группа реагирования: бойцы (ведущий — первый), следователь, операция, этап штурма. */
export interface Team {
  id: number;
  members: Character[];
  investigator: Character | null;
  /** Где ждёт следователь, пока группа воюет (systems/RearLine), и для какой точки сбора выбрано. */
  back?: { x: number; y: number; sx: number; sy: number } | null;
  op: Operation | null;
  phase: TeamPhase;
  t: number;
  stage: Vec2 | null;
  entry: Exit | null;
  order: number[];
  idx: number;
  /** Комната: путь ко входу (enter) или веером внутри (spread); с какого момента тихо. */
  sub: 'enter' | 'spread';
  quietSince: number;
  cleared: Set<number>;
  flashed: boolean;
  losses: number;
  restUntil: number;
  /** Кого задерживает следователь (после штурма). */
  arresting: Character | null;
  /** Кто вышел на штурм (потери считаются по ним). */
  roster: Character[];
  /** План здания штурма (null — перестрелка на улице); засевший ушёл из него — группа за ним на улицу. */
  plan: BuildingPlan | null;
  /** Цепь на улице: направление от группы на врага (бойцы — поперёк него). */
  axis: number;
  /** Последний контакт на подходе к зданию (бой из укрытий, пока не стихнет на contactHold с). */
  contactAt: number;
  /** Прочёсывание района по заданиям штаба (без операции на врага) и текущее задание. */
  comb: Comb | null;
  task: CombTask | null;
}

/** Приказ бойцу группы (CpBrain, состояние swat): идти к точке, колонной за ведущим, стоять. */
export type SwatOrder =
  | { mode: 'go'; x: number; y: number; speed: number; face: number | null; crouch: boolean }
  | { mode: 'column'; leader: Character; k: number; speed: number }
  | { mode: 'hold'; face: number; crouch: boolean }
  /** Перестрелка на улице: к точке (цепью); видит врага — бой из укрытий (Tactician), как у ВС; led — держит огнём, не наступает. */
  | { mode: 'engage'; x: number; y: number; speed: number; face: number; led?: boolean }
  /** Колонной звена (systems/Fireteams): путь и остановки у углов — у звена. */
  | { mode: 'file' }
  /** Ударное звено красного кода (systems/Vanguard): ведёт оно. */
  | { mode: 'squad' };

const SQUAD: SwatOrder = { mode: 'squad' };
const FILE: SwatOrder = { mode: 'file' };

/** Свободные состояния юнита ВС: можно поставить в оцепление. */
const FREE = new Set(['patrol', 'patrol-again', 'post', 'hunt', 'follow', 'guard', 'fight']);

/**
 * Операции ВС против вооружённых в городе. Видит вооружённого врага (кого ВС видел недавно) — операция: оцепление (посты у
 * выходов здания из-за углов или кольцо на улице), старший, переговоры; прижатого — в здание (HoldoutBrain); засел или
 * бьют по ВС — штурм группы реагирования из Управы со следователем (сбор, колонна, дверь, светошумовая, зачистка по
 * комнатам). Патрульные внутрь не входят и здание не прочёсывают (forbids).
 */
export class Response {
  enabled = true;
  readonly ops: Operation[] = [];
  readonly teams: Team[] = [];
  readonly stats = { ops: 0, holdouts: 0, surrendered: 0, escaped: 0, assaults: 0, entries: 0, flashes: 0, roomsCleared: 0, arrested: 0, killed: 0, posts: 0, retreats: 0, closedQuiet: 0, together: 0, rescues: 0, orphans: 0, combs: 0, houses: 0, combed: 0, diverted: 0, raids: 0, resisted: 0, complied: 0, floored: 0, barricades: 0, hostages: 0, hostagesFreed: 0, hostagesKilled: 0, bolted: 0, legion: 0, legionUnits: 0, spawnHeld: 0, scattered: 0, cordons: 0, tapes: 0, turned: 0, cleared: 0 };
  private readonly rng: Rng;
  /** Когда кончилась последняя операция на здание (id → время): внутри пока не возрождаются (respawnHold). */
  private readonly cleared = new Map<number, number>();
  /** Сбежал из дома при перевесе ВС: в этот дом снова не засядет до… */
  private readonly bolted = new Map<Character, { b: number; until: number }>();
  /** Мирные у зоны штурма: в какой зоне, где были (снаружи) и сказано ли уйти. */
  private readonly tapeSeen = new WeakMap<Character, { op: number; x: number; y: number; inside: boolean; told: number }>();
  private tapeLogAt = -1e9;
  /** Своя случайность живого поста в Управе (CpBrain, служба swat): не сдвигает общую случайность мира. */
  readonly dutyRng: Rng;
  /** Своя случайность рейдов, баррикады и заложников: прежние операции идут с той же случайностью, что и раньше. */
  private readonly raidRng: Rng;
  /** Своя случайность лент штурма, Легиона и прорыва: прежние операции идут с той же случайностью, что и раньше. */
  private readonly siegeRng: Rng;
  private readonly buildings: Buildings;
  private readonly plans = new Map<number, BuildingPlan | null>();
  /** Кого ВС видел и где (для операций). */
  private readonly seen = new Map<Character, { x: number; y: number; t: number }>();
  /** Места дежурства групп в Управе: у входов (лицом наружу) и в казарме (сидя). */
  readonly doorSpots: { x: number; y: number; face: number }[] = [];
  /** Строй у главного входа Управы (ближайшая к воротам дверь): по бокам проёма в два ряда, лицом наружу. */
  readonly mainSpots: { x: number; y: number; face: number }[] = [];
  /** Смена постов: сдвиг номеров мест в группе (раз в duty.rotate с — из казармы на вход, с входа — отдыхать). */
  private shift = 0;
  private shiftT = 0;
  readonly bunkSpots: Vec2[] = [];
  private nextId = 1;
  private scanT = 0;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x5a7);
    this.dutyRng = ctx.rng.fork(0x5a8);
    this.raidRng = ctx.rng.fork(0x5a9);
    this.siegeRng = ctx.rng.fork(0x5aa);
    this.buildings = computeBuildings(ctx.map);
    for (let t = 0; t < RESPONSE.swat.teams; t++) {
      this.teams.push({ id: t, members: [], investigator: null, op: null, phase: 'rest', t: 0, stage: null, entry: null, order: [], idx: 0, sub: 'enter', quietSince: 0, cleared: new Set(), flashed: false, losses: 0, restUntil: 0, arresting: null, roster: [], plan: null, axis: 0, contactAt: -1e9, comb: null, task: null });
    }
    this.findBase();
  }

  get active(): boolean {
    return this.enabled;
  }

  // ───────────────────────────── база в Управе ─────────────────────────────

  /** Входы Управы (двери на улицу) и нары казармы — места дежурства групп. */
  private findBase(): void {
    const { map, nav, doors } = this.ctx;
    const ts = map.tileSize;
    const nexus = new Set(map.zones.filter((z) => z.kind === 'nexus').map((z) => z.id));
    const gp = map.poisOf('nexus_gate')[0];
    const gate = gp ? { x: (gp.x + 0.5) * ts, y: (gp.y + 0.5) * ts } : null;
    let mainD = Infinity;
    let main: { g: DoorGroup; nx: number; ny: number } | null = null;
    for (const g of doors.groups) {
      const t0 = g.tiles[0];
      if (!nexus.has(map.zoneGrid[t0])) continue;
      // Наружу: соседний тайл двери — открытая земля.
      let ox = 0;
      let oy = 0;
      for (const t of g.tiles) {
        const x = t % map.width;
        const y = (t - x) / map.width;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          if (openAt(map, x + dx, y + dy)) {
            ox += dx;
            oy += dy;
          }
        }
      }
      const len = Math.hypot(ox, oy);
      if (len < 0.5) continue;
      let nx = ox / len;
      let ny = oy / len;
      // У ворот Управы открыто с обеих сторон (внутри — двор): «наружу» — туда, где кончается зона Управы.
      const zoneOut = (sx: number) => {
        const z = map.zoneAtWorld(g.x + nx * sx * ts * 3, g.y + ny * sx * ts * 3);
        return !z || !nexus.has(z.id);
      };
      if (!zoneOut(1) && zoneOut(-1)) {
        nx = -nx;
        ny = -ny;
      }
      const dg = gate ? Math.hypot(g.x - gate.x, g.y - gate.y) : Infinity;
      if (dg < mainD) {
        mainD = dg;
        main = { g, nx, ny };
      }
      for (const side of [-1, 1]) {
        const px = g.x + nx * ts * 2.2 - ny * side * ts * 1.6;
        const py = g.y + ny * ts * 2.2 + nx * side * ts * 1.6;
        const a = nav.nearestWalkable(px, py, 2);
        if (a >= 0) this.doorSpots.push({ x: nav.worldX(a), y: nav.worldY(a), face: Math.atan2(ny, nx) });
      }
    }
    // Строй у главного входа — у ворот Управы (nexus_gate; нет ворот — ближайшая к ним дверь): по бокам проёма — ряды
    // вдоль фасада (ближе к проёму — первыми), через одного — шаг наружу. «Наружу» — где кончается зона Управы.
    const entry = gate ?? (main ? { x: main.g.x, y: main.g.y } : null);
    if (entry) {
      const D = RESPONSE.duty.main;
      let nx = main?.nx ?? 0;
      let ny = main?.ny ?? 1;
      if (gate) {
        for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]] as const) {
          const z = map.zoneAtWorld(gate.x + dx * ts * 3, gate.y + dy * ts * 3);
          if ((!z || !nexus.has(z.id)) && nav.nearestWalkable(gate.x + dx * ts * 3, gate.y + dy * ts * 3, 0) >= 0) {
            nx = dx;
            ny = dy;
            break;
          }
        }
      }
      // Ширина проёма ворот: строй — по бокам, проход свободен.
      let cx = entry.x;
      let cy = entry.y;
      let half = 0;
      if (gp) {
        const tx = -ny;
        const ty = nx;
        let lo = 0;
        let hi = 0;
        while (lo < 12 && map.tileAt(gp.x - tx * (lo + 1), gp.y - ty * (lo + 1)) === T.GATE) lo++;
        while (hi < 12 && map.tileAt(gp.x + tx * (hi + 1), gp.y + ty * (hi + 1)) === T.GATE) hi++;
        half = (lo + hi + 1) / 2;
        cx += ((hi - lo) / 2) * tx * ts;
        cy += ((hi - lo) / 2) * ty * ts;
      }
      const used = new Set<number>();
      for (let j = 0; j < D.perSide; j++) {
        for (const side of [-1, 1]) {
          const along = side * (half + D.gap + j * D.step) * ts;
          const out = (D.out + (j % 2) * D.row) * ts;
          const a = nav.nearestWalkable(cx + nx * out - ny * along, cy + ny * out + nx * along, 1);
          if (a < 0 || used.has(a)) continue;
          used.add(a);
          this.mainSpots.push({ x: nav.worldX(a), y: nav.worldY(a), face: Math.atan2(ny, nx) });
        }
      }
    }
    for (const p of map.poisOf('bunk')) {
      const a = nav.nearestWalkable((p.x + 0.5) * ts, (p.y + 0.5) * ts, 2);
      if (a >= 0) this.bunkSpots.push({ x: nav.worldX(a), y: nav.worldY(a) });
    }
  }

  /**
   * Место дежурства бойца группы team (номер k в группе): первые atMain — в строю у главного входа, следующие atDoors
   * — у других входов, остальные — в казарме. Номер сдвигается сменой постов (shift).
   */
  restSpot(team: number, k0: number): { x: number; y: number; face: number; sit: boolean } | null {
    const S = RESPONSE.swat;
    const k = (k0 + this.shift) % S.size;
    // Участок с гнёздами часовых: у ворот — меньше, остальные в казарме и на занятиях (systems/Precinct.ts).
    const atMain = this.ctx.precinct?.present ? PRECINCT.swatAtGate : S.atMain;
    if (k < atMain && this.mainSpots.length) {
      const p = this.mainSpots[(k * S.teams + team) % this.mainSpots.length];
      return { x: p.x, y: p.y, face: p.face, sit: false };
    }
    if (k < atMain + S.atDoors && this.doorSpots.length) {
      const p = this.doorSpots[(team * S.atDoors + k - atMain) % this.doorSpots.length];
      return { x: p.x, y: p.y, face: p.face, sit: false };
    }
    if (this.bunkSpots.length) {
      const p = this.bunkSpots[(team * S.size + k) % this.bunkSpots.length];
      return { x: p.x, y: p.y, face: this.rng.range(0, Math.PI * 2), sit: true };
    }
    const g = this.doorSpots[0];
    return g ? { x: g.x, y: g.y, face: g.face, sit: false } : null;
  }

  /**
   * Место дежурства бойца (по его группе и номеру в ней). null — группа его ещё не знает: мозг только создан (в
   * конструкторе c.brain — ещё прежний), список группы обновится в следующем update.
   */
  restSpotOf(c: Character): { x: number; y: number; face: number; sit: boolean } | null {
    const b = c.brain;
    if (!(b instanceof CpBrain) || b.squad < 0) return null;
    const k = this.teams[b.squad]?.members.indexOf(c) ?? -1;
    return k < 0 ? null : this.restSpot(b.squad, k);
  }

  // ───────────────────────────── план здания ─────────────────────────────

  /** Здание точки мира (индекс в Buildings) или −1: только под крышей и не казённое. */
  buildingAt(x: number, y: number): number {
    const map = this.ctx.map;
    const tx = Math.floor(x / map.tileSize);
    const ty = Math.floor(y / map.tileSize);
    const b = this.buildings.of[ty * map.width + tx];
    if (b < 0) return -1;
    const t = map.tileAt(tx, ty);
    return t === T.INTERIOR || t === T.DOOR || t === T.BARRIER ? b : -1;
  }

  /** Годится ли здание засевшему: жилое, лавка, общага (не Управа, склад, тюрьма, академия, больница, КПП). */
  holdable(b: number): boolean {
    const B = this.buildings.list[b];
    if (!B || B.kind === 'civic') return false;
    const k = this.ctx.map.zoneAtTile(B.x0 + ((B.x1 - B.x0) >> 1), B.y0 + ((B.y1 - B.y0) >> 1))?.kind;
    return k !== 'nexus' && k !== 'cells' && k !== 'arsenal' && k !== 'prison' && k !== 'academy' && k !== 'hospital' && k !== 'checkpoint' && k !== 'ges' && k !== 'cwu_hq' && k !== 'entry';
  }

  /** План здания (кэш): комнаты — связные куски пола под крышей (двери их разделяют), выходы — двери на улицу. */
  plan(b: number): BuildingPlan | null {
    if (this.plans.has(b)) return this.plans.get(b)!;
    const p = this.makePlan(b);
    this.plans.set(b, p);
    return p;
  }

  private makePlan(bi: number): BuildingPlan | null {
    const { map, nav, doors } = this.ctx;
    const B = this.buildings.list[bi];
    if (!B) return null;
    const w = map.width;
    const ts = map.tileSize;
    const inB = (x: number, y: number) => x >= B.x0 && y >= B.y0 && x <= B.x1 && y <= B.y1 && this.buildings.of[y * w + x] === bi;
    const roomTile = (x: number, y: number) => {
      const t = map.tileAt(x, y);
      return inB(x, y) && (t === T.INTERIOR || t === T.BARRIER);
    };
    const roomAt = new Map<number, number>();
    const rooms: Room[] = [];
    for (let y = B.y0; y <= B.y1; y++) {
      for (let x = B.x0; x <= B.x1; x++) {
        const i = y * w + x;
        if (roomAt.has(i) || !roomTile(x, y)) continue;
        const id = rooms.length;
        const stack = [i];
        roomAt.set(i, id);
        let sx = 0;
        let sy = 0;
        let n = 0;
        while (stack.length) {
          const j = stack.pop()!;
          const jx = j % w;
          const jy = (j - jx) / w;
          sx += jx;
          sy += jy;
          n++;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            const k = (jy + dy) * w + jx + dx;
            if (roomAt.has(k) || !roomTile(jx + dx, jy + dy)) continue;
            roomAt.set(k, id);
            stack.push(k);
          }
        }
        rooms.push({ id, cx: (sx / n + 0.5) * ts, cy: (sy / n + 0.5) * ts, tiles: n, spots: [], links: new Map() });
      }
    }
    if (!rooms.length) return null;
    // Места в комнате: проходимые якоря целиком в ней — по углу вокруг центра, вразброс.
    const anchors: Vec2[][] = rooms.map(() => []);
    for (const [i, r] of roomAt) {
      const x = i % w;
      const y = (i - x) / w;
      if (!nav.isWalkable(x, y) || roomAt.get(i + 1 + w) !== r) continue;
      anchors[r].push({ x: (x + 1) * ts, y: (y + 1) * ts });
    }
    rooms.forEach((r, k) => {
      const list = anchors[k];
      if (!list.length) return;
      const byAng = list.map((p) => ({ p, a: Math.atan2(p.y - r.cy, p.x - r.cx), d: Math.hypot(p.x - r.cx, p.y - r.cy) }));
      for (let s = 0; s < 5; s++) {
        const lo = -Math.PI + (s * 2 * Math.PI) / 5;
        const hi = lo + (2 * Math.PI) / 5;
        let best: { p: Vec2; d: number } | null = null;
        for (const q of byAng) if (q.a >= lo && q.a < hi && (!best || q.d > best.d)) best = q;
        if (best) r.spots.push(best.p);
      }
      if (!r.spots.length) r.spots.push(list[0]);
    });
    // Двери: на улицу — выход; между комнатами — связь.
    const exits: Exit[] = [];
    const seenDoor = new Set<number>();
    for (let y = B.y0 - 1; y <= B.y1 + 1; y++) {
      for (let x = B.x0 - 1; x <= B.x1 + 1; x++) {
        if (map.tileAt(x, y) !== T.DOOR) continue;
        const g = doors.groupAtTile(x, y);
        if (!g || seenDoor.has(g.id)) continue;
        seenDoor.add(g.id);
        const roomsNear = new Set<number>();
        let ox = 0;
        let oy = 0;
        for (const t of g.tiles) {
          const tx = t % w;
          const ty = (t - tx) / w;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            const r = roomAt.get((ty + dy) * w + tx + dx);
            if (r !== undefined) roomsNear.add(r);
            else if (openAt(map, tx + dx, ty + dy)) {
              ox += dx;
              oy += dy;
            }
          }
        }
        const rs = [...roomsNear];
        const len = Math.hypot(ox, oy);
        if (len > 0.5 && rs.length >= 1) {
          const nx = ox / len;
          const ny = oy / len;
          const ao = nav.nearestWalkable(g.x + nx * ts * 1.8, g.y + ny * ts * 1.8, 2);
          const ai = nav.nearestWalkable(g.x - nx * ts * 1.6, g.y - ny * ts * 1.6, 2);
          if (ao >= 0 && ai >= 0) exits.push({ door: g, out: { x: nav.worldX(ao), y: nav.worldY(ao) }, inside: { x: nav.worldX(ai), y: nav.worldY(ai) }, nx, ny, room: rs[0] });
        } else if (rs.length >= 2) {
          for (const a of rs) {
            for (const b2 of rs) {
              if (a === b2) continue;
              // Точка входа в комнату b2 — на шаг от двери в её сторону.
              const R = rooms[b2];
              const d = Math.hypot(R.cx - g.x, R.cy - g.y) || 1;
              const ai = nav.nearestWalkable(g.x + ((R.cx - g.x) / d) * ts * 1.7, g.y + ((R.cy - g.y) / d) * ts * 1.7, 2);
              if (ai >= 0 && !rooms[a].links.has(b2)) rooms[a].links.set(b2, { door: g, into: { x: nav.worldX(ai), y: nav.worldY(ai) } });
            }
          }
        }
      }
    }
    if (!exits.length) return null;
    return { id: bi, exits, rooms, roomAt };
  }

  /** Порядок зачистки: от комнаты входа в ширину по дверям. */
  private roomOrder(plan: BuildingPlan, from: number): number[] {
    const order = [from];
    const seen = new Set(order);
    for (let k = 0; k < order.length; k++) {
      for (const r of plan.rooms[order[k]].links.keys()) {
        if (seen.has(r)) continue;
        seen.add(r);
        order.push(r);
      }
    }
    // Комнаты, куда из этих не пройти, — тоже (через другие выходы): в конец.
    for (const r of plan.rooms) if (!seen.has(r.id) && r.spots.length) order.push(r.id);
    return order.filter((r) => plan.rooms[r].spots.length > 0);
  }

  /** Комната, где точка (или −1). */
  roomOf(plan: BuildingPlan, x: number, y: number): number {
    const map = this.ctx.map;
    return plan.roomAt.get(Math.floor(y / map.tileSize) * map.width + Math.floor(x / map.tileSize)) ?? -1;
  }

  /** Не ходить сюда патрулю (прочёсывание): здание, где засел вооружённый. */
  forbids(x: number, y: number): boolean {
    if (!this.enabled) return false;
    for (const op of this.ops) {
      if (op.closed || !op.building) continue;
      if (this.buildingAt(x, y) === op.building.id) return true;
    }
    return false;
  }

  // ───────────────────────────── враги и операции ─────────────────────────────

  /** Вооружённый враг Протектората в городе, с кем воюет операция. */
  private threat(c: Character): boolean {
    // Убийца ВС (Код 7, systems/CodeSeven) — враг операции, даже игрок и повстанец.
    const marked = !!this.ctx.codeSeven?.marked(c);
    if (!c.alive || (c.isPlayer && !marked) || !c.hostile || c.law.phase !== 'none' || FACTIONS_AUTH(c)) return false;
    // Вооружённый повстанец на улицах (не при красном коде) — тоже дело операции: оцепление держат патрульные, в бой идёт спецназ. Под
    // личиной — нет, пока не раскрыт. Без звеньев (WorldFeatures.fireteams) — как раньше, не звали.
    if (c.faction === 'rebel' && !(c.brain instanceof HoldoutBrain) && !marked && (!this.ctx.fireteams?.enabled || c.disguised)) return false;
    if (this.ctx.combat.maxRange(c) <= 0) return false;
    return this.inCity(c.x, c.y);
  }

  private inCity(x: number, y: number): boolean {
    const map = this.ctx.map;
    if (map.levelAt(x, y) !== 'city') return false;
    const k = map.zoneAtWorld(x, y)?.kind;
    return k !== 'checkpoint' && k !== 'outlands' && k !== 'wasteland' && k !== 'rebel_camp' && k !== 'ges';
  }

  /** Может ли засесть (мозг бандита, наёмника, беглого, вооружённого жителя; не армия и подполье). */
  private canHold(c: Character): boolean {
    const b = c.brain;
    if (b instanceof GangOpBrain) return b.op.kind !== 'storm';
    return b instanceof CitizenBrain || b instanceof HiredGunBrain || b instanceof ArmingBrain;
  }

  update(dt: number): void {
    if (!this.enabled) return;
    const now = this.ctx.combat.now;
    // Красный код — не до операций: оцепления снять, группы — на оборону Управы (WarSystem).
    // Новых не открывать, пока красный: раньше операции на тех же засевших открывались и закрывались каждые полсекунды.
    if (this.ctx.war.code === 'red') {
      for (const op of this.ops) if (!op.closed) this.close(op, 'red');
      this.ops.length = 0;
      for (const t of this.teams) if (t.comb) this.stopComb(t);
      this.updateTeams(dt);
      return;
    }
    this.updateTeams(dt);
    this.guardCordons();
    // Смена постов в Управе: места сдвигаются — отдохнувший из казармы встаёт в строй, с поста — отдыхать.
    this.shiftT += dt;
    if (this.shiftT >= RESPONSE.duty.rotate) {
      this.shiftT = 0;
      this.shift = (this.shift + 1) % RESPONSE.swat.size;
      for (const t of this.teams) {
        if (t.phase !== 'rest') continue;
        for (const c of t.members) if (c.brain instanceof CpBrain && c.brain.fsm.current === 'duty') c.brain.nextDuty();
      }
    }
    this.scanT -= dt;
    if (this.scanT > 0) return;
    this.scanT = RESPONSE.op.every;
    const step = RESPONSE.op.every;
    this.lookout(now);
    for (const op of this.ops) if (!op.closed) this.tick(op, now, step);
    // Засевший без операции (её закрыли, его в неё не взяли) — к прежней жизни.
    for (const c of this.ctx.entities.list) {
      const hb = c.brain;
      if (hb instanceof HoldoutBrain && c.alive && !hb.surrendered && !this.opOf(c)) {
        hb.finish(c);
        this.stats.orphans++;
      }
    }
    for (let i = this.ops.length - 1; i >= 0; i--) if (this.ops[i].closed) this.ops.splice(i, 1);
  }

  /** Операции его больше не ведут (новый персонаж). */
  forget(c: Character): void {
    this.seen.delete(c);
    for (const op of this.ops) op.suspects.delete(c);
  }

  /** Кого видят ВС: цели стрелков ВС (и засевшие — их видели входящими в здание). */
  private lookout(now: number): void {
    const R = RESPONSE.op;
    for (const u of this.ctx.entities.list) {
      const b = u.brain;
      if (u.faction !== 'cp' || !u.alive || !(b instanceof CpBrain)) continue;
      const t = b.gunner.target;
      if (t && this.threat(t)) this.seen.set(t, { x: t.x, y: t.y, t: now });
    }
    for (const [c, s] of this.seen) {
      if (!c.alive || now - s.t > R.known * 3) {
        this.seen.delete(c);
        continue;
      }
      if (now - s.t > R.known || !this.threat(c) || this.opOf(c)) continue;
      // Рядом с открытой — та же операция; иначе новая (не больше maxOpen).
      let op = this.ops.find((o) => !o.closed && Math.hypot(o.x - s.x, o.y - s.y) < R.merge) ?? null;
      if (!op) {
        if (this.ops.filter((o) => !o.closed).length >= R.maxOpen) continue;
        op = this.open(s.x, s.y, now);
      }
      op.suspects.set(c, { c, x: s.x, y: s.y, seen: s.t });
    }
  }

  /**
   * Код 7 (systems/CodeSeven): убийца ВС — в операцию сразу, с того места, где его видел погибший; группа реагирования
   * выезжает без ожидания. true — он враг операции (вооружён, в городе).
   */
  officerDown(c: Character): boolean {
    if (!this.enabled || !this.threat(c)) return false;
    this.seen.set(c, { x: c.x, y: c.y, t: this.ctx.combat.now });
    return true;
  }

  /**
   * Рейд по наводке (Casework: опасный главный подозреваемый у себя в доме). Операция на здание: оцепление тихо встаёт у
   * выходов (разведка RAID.recon с), потом группа реагирования — штурм. Цель — в операции, даже не враг: внутри её берут
   * (сопротивляется — засела). true — рейд начат.
   */
  raid(c: Character): boolean {
    if (!this.enabled || !RAID.enabled || !c.alive || c.law.phase !== 'none' || this.opOf(c) || this.ctx.war.code === 'red') return false;
    const bi = this.buildingAt(c.x, c.y);
    if (bi < 0 || !this.holdable(bi)) return false;
    const plan = this.plan(bi);
    if (!plan || !plan.rooms.length || this.roomOf(plan, c.x, c.y) < 0) return false;
    if (this.ops.filter((o) => !o.closed).length >= RESPONSE.op.maxOpen) return false;
    const now = this.ctx.combat.now;
    const op = this.open(c.x, c.y, now);
    op.building = plan;
    op.besieged = now;
    op.posts = this.doorPosts(plan);
    op.suspects.set(c, { c, x: c.x, y: c.y, seen: now });
    op.raid = { target: c, phase: 'recon', until: now + RAID.recon };
    this.stats.raids++;
    this.ctx.radio?.announce(this.raidRng.pick(RAID.lines.recon).replace('{where}', op.where), 3);
    return true;
  }

  /** В здании плана: в комнате или в дверном проёме внутри (по зданию, а не только по комнатам). */
  private inBuilding(plan: BuildingPlan, c: Character): boolean {
    return this.roomOf(plan, c.x, c.y) >= 0 || this.buildingAt(c.x, c.y) === plan.id;
  }

  /** Жильцы дома (не подозреваемые операции): мирные внутри комнат здания. */
  private residents(op: Operation, plan: BuildingPlan): Character[] {
    const out: Character[] = [];
    for (const c of this.ctx.entities.list) {
      if (!c.alive || c.downed || c.isPlayer || op.suspects.has(c) || FACTIONS_AUTH(c) || !(c.brain instanceof CitizenBrain)) continue;
      if (this.inBuilding(plan, c)) out.push(c);
    }
    return out;
  }

  /** Засевший в доме: баррикада и заложник (по разу на операцию). */
  private holdoutMoves(op: Operation, plan: BuildingPlan, now: number): void {
    const hold = [...op.suspects.keys()].find((c) => c.brain instanceof HoldoutBrain && !c.brain.surrendered && c.alive && !c.downed) ?? null;
    if (!hold) return;
    if (!op.barricadeTried) {
      op.barricadeTried = true;
      if (this.raidRng.chance(RAID.barricade.chance)) {
        // Завалил вход изнутри: вскрывать дольше (замками дверей ведают Locks — их не трогаем).
        op.barricaded = true;
        this.stats.barricades++;
      }
    }
    if (!op.hostageTried) {
      op.hostageTried = true;
      const res = this.residents(op, plan);
      if (res.length && this.raidRng.chance(RAID.hostage.chance)) {
        const c = res.reduce((a, b) => (Math.hypot(b.x - hold.x, b.y - hold.y) < Math.hypot(a.x - hold.x, a.y - hold.y) ? b : a));
        op.hostage = { c, by: hold };
        this.stats.hostages++;
        hold.say(this.raidRng.pick(RAID.lines.hostage), this.ctx.law.now, 3);
        const u = op.posts.find((p) => p.unit)?.unit ?? null;
        if (u) this.ctx.radio?.opLine(u, this.raidRng.pick(RAID.lines.hostageRadio).replace('{where}', op.where));
      }
    }
    // Заложник: держат на месте, пока засевший в деле.
    const h = op.hostage;
    if (h) {
      const by = h.by;
      const gone = !by.alive || by.downed || by.law.phase !== 'none' || (by.brain instanceof HoldoutBrain && by.brain.surrendered);
      if (gone || !h.c.alive) {
        if (h.c.alive) {
          if (h.c.brain instanceof CitizenBrain) h.c.brain.holdStill(null, 0);
          h.c.say(this.raidRng.pick(RAID.lines.freed), this.ctx.law.now, 2.5);
          this.stats.hostagesFreed++;
        }
        op.hostage = null;
      } else if (h.c.brain instanceof CitizenBrain) h.c.brain.holdStill(by, 2);
    }
    void now;
  }

  /** Сигнал о вооружённом (донос, вызов, игрок-ВС увидел): как будто его видел ВС — в операцию. */
  spotted(c: Character): void {
    if (this.enabled && this.threat(c)) this.seen.set(c, { x: c.x, y: c.y, t: this.ctx.combat.now });
  }

  opOf(c: Character): Operation | null {
    for (const op of this.ops) if (!op.closed && op.suspects.has(c)) return op;
    return null;
  }

  private open(x: number, y: number, now: number): Operation {
    const zone = this.ctx.map.zoneAtWorld(x, y);
    const op: Operation = {
      id: this.nextId++, x, y, where: whereOf(zone), suspects: new Map(), building: null, posts: [], commander: null, stage: 'contain',
      opened: now, besieged: -1, shoutAt: now + RESPONSE.talk.every, casualties: 0, team: null, tries: 0, said: new Set(), closed: false,
    };
    this.ops.push(op);
    this.stats.ops++;
    return op;
  }

  /** Шаг операции: подозреваемые, засевший, оцепление, переговоры, вызов группы, итог. */
  private tick(op: Operation, now: number, step: number): void {
    const R = RESPONSE;
    // Подозреваемые: где они, кто выбыл.
    let alive = 0;
    let holdouts = 0;
    for (const [c, s] of op.suspects) {
      const sn = this.seen.get(c);
      if (sn && sn.t > s.seen) {
        s.x = sn.x;
        s.y = sn.y;
        s.seen = sn.t;
      }
      if (c.brain instanceof HoldoutBrain) {
        s.x = c.x;
        s.y = c.y;
        s.seen = now;
      }
      if (!c.alive) {
        op.suspects.delete(c);
        this.stats.killed++;
        continue;
      }
      const ph = c.law.phase;
      if (ph === 'cuffed' || ph === 'entering' || ph === 'jailed') {
        op.suspects.delete(c);
        this.stats.arrested++;
        continue;
      }
      const hb = c.brain instanceof HoldoutBrain ? c.brain : null;
      const raidIn = op.raid?.target === c && !!op.building && this.inBuilding(op.building, c);
      if (raidIn) {
        s.x = c.x;
        s.y = c.y;
        s.seen = now;
      }
      if (!c.hostile && !hb && !c.downed && !raidIn) {
        // Остыл и ушёл (не засел, не сдался): операция по нему кончена.
        op.suspects.delete(c);
        continue;
      }
      alive++;
      if (hb && !hb.surrendered) holdouts++;
      // Прижали — в здание.
      if (!hb && c.fit && c.hostile && this.canHold(c)) this.tryHoldout(c);
    }
    // Потери ВС у места.
    for (const u of this.ctx.entities.near(op.x, op.y, R.contain.recruit * 0.4, near)) {
      if (u.faction === 'cp' && u.downed && u.downedAt > now - step - 1e-6) op.casualties++;
    }
    if (!op.suspects.size) {
      this.close(op, op.said.has('escaped') ? 'escaped' : 'clear');
      return;
    }
    // Центр операции и здание.
    let sx = 0;
    let sy = 0;
    let lastSeen = -1e9;
    let inside: number = -1;
    for (const s of op.suspects.values()) {
      sx += s.x;
      sy += s.y;
      lastSeen = Math.max(lastSeen, s.seen);
      const b = s.c.brain instanceof HoldoutBrain ? s.c.brain.plan.id : op.raid?.target === s.c && op.building && this.inBuilding(op.building, s.c) ? op.building.id : -1;
      if (b >= 0) inside = b;
    }
    op.x = sx / op.suspects.size;
    op.y = sy / op.suspects.size;
    const plan = inside >= 0 ? this.plan(inside) : null;
    if (plan && op.building?.id !== plan.id) {
      op.building = plan;
      op.besieged = now;
      op.posts = this.doorPosts(plan);
      this.say(op, 'barricade', R.lines.barricade, null);
    } else if (!plan && (op.building || !op.posts.length)) {
      op.building = null;
      op.besieged = -1;
      op.posts = this.ringPosts(op.x, op.y);
    }
    // Убийца ВС среди подозреваемых (Код 7): группа — сразу, ушёл — ищут дольше.
    const c7 = this.ctx.codeSeven;
    const killer = !!c7 && [...op.suspects.keys()].some((c) => c7.marked(c));
    // Ушёл: никто не видит, не в здании — после quiet с операция закрыта.
    if (!plan && now - lastSeen > R.op.quiet * (killer ? CODE7.quietMul : 1)) {
      op.said.add('escaped');
      this.say(op, 'escapedLine', R.lines.escaped, null, true);
      this.stats.closedQuiet++;
      this.close(op, 'escaped');
      return;
    }
    if (now - op.opened > R.op.maxTime && !op.team) {
      this.close(op, 'timeout');
      return;
    }
    this.staffPosts(op, now);
    this.cordonOp(op, plan);
    // Рейд на разведке — тихо, без переговоров.
    if (plan && !(op.raid && op.raid.phase === 'recon' && !holdouts)) this.negotiate(op, now);
    this.handleSurrendered(op);
    if (plan) this.holdoutMoves(op, plan, now);
    // Рейд: разведка кончилась — группа на выезд.
    if (op.raid && op.raid.phase === 'recon' && now >= op.raid.until) op.raid.phase = 'go';
    if (op.raid?.phase === 'go' && !op.team && op.tries < RESPONSE.swat.teams && op.stage === 'contain') this.callTeam(op, now);
    // Вызов группы реагирования.
    if (!op.raid && !op.team && op.tries < RESPONSE.swat.teams && (op.stage === 'contain')) {
      const S = R.swat;
      const long = op.besieged >= 0 && now - op.besieged > S.after * (op.hostage ? RAID.hostage.delayMul : 1);
      const hot = op.casualties > 0 || alive >= S.many || killer;
      if ((plan && holdouts > 0 && (long || hot)) || (!plan && hot)) this.callTeam(op, now);
    }
    if (plan && holdouts > 0) this.callLegion(op, plan);
  }

  /**
   * Легион на штурм (RESPONSE.legion): спецназ понёс потери (за все заходы) или у дома много раненых и убитых ВС — из
   * резерва Управы легионеры: выход вышибают, комната за комнатой от входа. Один раз на операцию.
   */
  private callLegion(op: Operation, plan: BuildingPlan): void {
    const L = RESPONSE.legion;
    if (op.legionCalled) return;
    const lost = (op.swatLost ?? 0) + (op.team && op.team.op === op ? op.team.losses : 0);
    if (lost < L.losses && op.casualties < L.casualties) return;
    const res = this.ctx.entities.list.filter((o) => o.alive && o.fit && o.faction === 'ota' && o.brain instanceof OtaBrain && o.brain.available && this.ctx.map.levelAt(o.x, o.y) === 'city');
    if (!res.length) return;
    // Вход — ближайший к Легиону выход.
    const c0 = res.reduce((a, o) => ({ x: a.x + o.x / res.length, y: a.y + o.y / res.length }), { x: 0, y: 0 });
    const e = plan.exits.reduce((a, q) => (Math.hypot(q.out.x - c0.x, q.out.y - c0.y) < Math.hypot(a.out.x - c0.x, a.out.y - c0.y) ? q : a));
    const route: Vec2[] = [e.out, e.inside];
    for (const r of this.roomOrder(plan, e.room)) {
      const room = plan.rooms[r];
      const a = this.ctx.nav.nearestWalkable(room.cx, room.cy, 2);
      route.push(a >= 0 ? { x: this.ctx.nav.worldX(a), y: this.ctx.nav.worldY(a) } : room.spots[0]);
    }
    // Дверь — настежь (запертую — выбить), как у группы реагирования.
    const Lk = this.ctx.locks;
    if (Lk && e.door.lock >= 0) Lk.breakDoor(e.door);
    if (e.door.locked) this.ctx.doors.setLocked(e.door, false);
    this.ctx.doors.open(e.door);
    const picked = res.sort((a, b) => Math.hypot(a.x - e.out.x, a.y - e.out.y) - Math.hypot(b.x - e.out.x, b.y - e.out.y)).slice(0, L.size);
    for (const o of picked) (o.brain as OtaBrain).assignStorm(route);
    op.legion = picked;
    op.legionCalled = true;
    this.stats.legion++;
    this.stats.legionUnits += picked.length;
    this.ctx.radio?.announce(this.siegeRng.pick(RESPONSE.lines.legion).replace('{where}', op.where), 3);
  }

  /** Прижатого вооружённого — в ближайшее здание (бойца банды — в его общагу, если рядом); уже в доме — там и засел. */
  private tryHoldout(c: Character): void {
    const H = RESPONSE.holdout;
    // Только что прорвался из дома — туда не вернётся (и в другой дом рядом с ним — тоже).
    const bo = this.bolted.get(c);
    if (bo && this.ctx.combat.now < bo.until) return;
    if (bo) this.bolted.delete(c);
    const here = this.buildingAt(c.x, c.y);
    const inPlan = here >= 0 && this.holdable(here) ? this.plan(here) : null;
    // Банды на районе (GANGS.life): в доме уже засело довольно — этот не садится к ним, а бежит от ВС.
    const life = c.gang >= 0 && !!this.ctx.gangs?.life;
    if (life && inPlan && this.holding(inPlan) >= GANGS.life.holdout) {
      this.scatter(c, inPlan);
      return;
    }
    if (inPlan && inPlan.rooms.length) {
      const e = inPlan.exits.reduce((a, q) => (Math.hypot(q.inside.x - c.x, q.inside.y - c.y) < Math.hypot(a.inside.x - c.x, a.inside.y - c.y) ? q : a));
      c.brain = new HoldoutBrain(this, inPlan, e, c.brain, this.ctx.rng, life ? this.holding(inPlan) : 0);
      this.stats.holdouts++;
      this.forceIn(c, inPlan, e);
      this.gangHoldout(c, inPlan, e);
      return;
    }
    let cops = 0;
    for (const u of this.ctx.entities.near(c.x, c.y, H.copsNear, near)) if (u.faction === 'cp' && u.fit) cops++;
    const hurt = c.health < c.maxHealth * H.hurtBelow;
    if (cops < H.cops && !(hurt && cops > 0)) return;
    // Своя общага банды — если недалеко.
    let best: { plan: BuildingPlan; exit: Exit; d: number } | null = null;
    const home = c.gang >= 0 ? this.ctx.gangs?.gangs[c.gang]?.hq ?? null : null;
    if (home && Math.hypot(home.x - c.x, home.y - c.y) < (life ? GANGS.life.home : H.home)) {
      const b = this.buildingAt(home.x, home.y);
      const p = b >= 0 ? this.plan(b) : null;
      if (p) {
        if (life && this.holding(p) >= GANGS.life.holdout) {
          this.scatter(c, p);
          return;
        }
        const e = p.exits.reduce((a, q) => (Math.hypot(q.out.x - c.x, q.out.y - c.y) < Math.hypot(a.out.x - c.x, a.out.y - c.y) ? q : a));
        best = { plan: p, exit: e, d: 0 };
      }
    }
    if (!best) {
      for (const g of this.ctx.doors.groups) {
        const d = Math.hypot(g.x - c.x, g.y - c.y);
        if (d > H.door || (best && d >= best.d)) continue;
        const b = this.buildings.of[Math.floor(g.y / this.ctx.map.tileSize) * this.ctx.map.width + Math.floor(g.x / this.ctx.map.tileSize)];
        const bi = b >= 0 ? b : this.buildingAt(g.x + 8, g.y + 8);
        if (bi < 0 || !this.holdable(bi)) continue;
        const p = this.plan(bi);
        const e = p?.exits.find((q) => q.door === g);
        if (p && e && p.rooms.length) best = { plan: p, exit: e, d };
      }
    }
    if (!best) return;
    if (life && this.holding(best.plan) >= GANGS.life.holdout) {
      this.scatter(c, best.plan);
      return;
    }
    c.brain = new HoldoutBrain(this, best.plan, best.exit, c.brain, this.ctx.rng, life ? this.holding(best.plan) : 0);
    this.stats.holdouts++;
    this.forceIn(c, best.plan, best.exit);
    this.gangHoldout(c, best.plan, best.exit);
  }

  /** Сколько засевших (не сдавшихся) в этом доме. */
  private holding(plan: BuildingPlan): number {
    let n = 0;
    for (const o of this.ctx.entities.list) if (o.alive && o.brain instanceof HoldoutBrain && o.brain.plan === plan && !o.brain.surrendered) n++;
    return n;
  }

  /** В доме уже засело довольно (GANGS.life.holdout) — прочь от ВС; в дома рядом не прячется RESPONSE.bolt.hold с. */
  private scatter(c: Character, plan: BuildingPlan): void {
    this.bolted.set(c, { b: plan.id, until: this.ctx.combat.now + RESPONSE.bolt.hold });
    this.stats.scattered++;
    this.runOff(c);
  }

  /**
   * Загнанный в угол засевает в чужом доме: запертую дверь выбивает (Locks.breakDoor), за внутренние замки — проходит.
   * Раньше путь в запертый дом не строился — засевший топтался у двери посреди улицы и «засаживал» прямо там.
   */
  private forceIn(c: Character, plan: BuildingPlan, exit: Exit): void {
    const L = this.ctx.locks;
    if (!L?.enabled) return;
    if (exit.door.lock >= 0) L.breakDoor(exit.door);
    for (const r of plan.rooms) {
      const id = L.lockAt(r.cx, r.cy);
      if (id >= 0) L.grant(c, id, RESPONSE.op.maxTime);
    }
  }

  /**
   * Засел боец банды: свои со стволом рядом — в тот же дом, в другие комнаты (RESPONSE.gang.together); банда идёт
   * выручать (Gangs.rescue) — Надзор предупреждает оцепление.
   */
  private gangHoldout(c: Character, plan: BuildingPlan, exit: Exit): void {
    if (c.gang < 0) return;
    const T = RESPONSE.gang.together;
    const op0 = this.opOf(c);
    const life = !!this.ctx.gangs?.life;
    let n = 0;
    for (const o of this.ctx.entities.near(c.x, c.y, T.near, near)) {
      if (n >= T.max || (life && this.holding(plan) >= GANGS.life.holdout)) break;
      if (o === c || o.gang !== c.gang || !o.alive || !o.fit || o.isPlayer || !o.hostile || o.law.phase !== 'none') continue;
      if (o.brain instanceof HoldoutBrain || !this.canHold(o) || this.ctx.combat.maxRange(o) <= 0) continue;
      o.brain = new HoldoutBrain(this, plan, exit, o.brain, this.ctx.rng, ++n);
      this.forceIn(o, plan, exit);
      this.stats.holdouts++;
      this.stats.together++;
      this.spotted(o);
      // Сразу в ту же операцию (иначе мог остаться засевшим без операции — «сиротой»).
      if (op0 && !op0.suspects.has(o)) op0.suspects.set(o, { c: o, x: o.x, y: o.y, seen: this.ctx.combat.now });
    }
    const team = this.ctx.gangs?.rescue(c, { x: c.x, y: c.y }) ?? [];
    if (!team.length) return;
    this.stats.rescues++;
    const op = this.opOf(c);
    const u = op?.posts.find((p) => p.unit)?.unit ?? null;
    if (u && op) this.ctx.radio?.opNadzor(this.rng.pick(RESPONSE.gang.lines.radio).replace('{where}', op.where), [u], u);
  }

  /** Посты у выходов здания: угол снаружи, откуда дверь видна, а из проёма — нет. */
  private doorPosts(plan: BuildingPlan): Post[] {
    const C = RESPONSE.contain;
    // Тыл: оцепление держит двери издали.
    const W = this.ctx.rearLine.enabled ? REARLINE.door : C;
    const { nav, map } = this.ctx;
    const posts: Post[] = [];
    for (const e of plan.exits) {
      let best: { spot: Vec2; score: number } | null = null;
      for (let k = 0; k < 40; k++) {
        const ang = Math.atan2(e.ny, e.nx) + (k % 2 ? 1 : -1) * (C.minAngle + ((C.maxAngle - C.minAngle) * ((k >> 1) % 5)) / 4) * DEG;
        const r = W.near + ((W.far - W.near) * Math.floor(k / 10)) / 3;
        const a = nav.nearestWalkable(e.door.x + Math.cos(ang) * r, e.door.y + Math.sin(ang) * r, 1);
        if (a < 0) continue;
        const x = nav.worldX(a);
        const y = nav.worldY(a);
        // Видно, кто выходит: точка перед дверью (сама закрытая дверь непрозрачна).
        if (this.buildingAt(x, y) >= 0 || map.levelAt(x, y) !== 'city' || !lineOfSight(map, x, y, e.out.x, e.out.y)) continue;
        if (posts.some((p) => Math.hypot(p.spot.x - x, p.spot.y - y) < C.spacing)) continue;
        // Лучше — у стены (угол), дальше от оси двери, ближе к ней.
        const off = Math.abs(Math.atan2(y - e.door.y, x - e.door.x) - Math.atan2(e.ny, e.nx));
        // Не под окнами: из комнаты, которую видно с поста, засевший видит пост.
        let rooms = 0;
        for (const r of plan.rooms) if (lineOfSight(map, x, y, r.cx, r.cy)) rooms++;
        const score = this.walls(x, y) * 2 + Math.min(off, Math.PI * 2 - off) * 3 - Math.hypot(x - e.door.x, y - e.door.y) / 60 - rooms * C.window;
        if (!best || score > best.score) best = { spot: { x, y }, score };
      }
      if (best) posts.push({ spot: best.spot, face: Math.atan2(e.out.y - best.spot.y, e.out.x - best.spot.x), unit: null, exit: e });
    }
    // Главный выход (первый) — ещё один пост, с другой стороны.
    const main = plan.exits[0];
    if (posts.length < RESPONSE.contain.posts && main) {
      const p0 = posts.find((p) => p.exit === main);
      if (p0) {
        const mx = 2 * main.door.x - p0.spot.x + main.nx * 40;
        const my = 2 * main.door.y - p0.spot.y + main.ny * 40;
        const a = nav.nearestWalkable(mx, my, 2);
        if (a >= 0 && this.buildingAt(nav.worldX(a), nav.worldY(a)) < 0) posts.push({ spot: { x: nav.worldX(a), y: nav.worldY(a) }, face: Math.atan2(main.door.y - nav.worldY(a), main.door.x - nav.worldX(a)), unit: null, exit: main });
      }
    }
    return posts.slice(0, Math.max(RESPONSE.contain.posts, plan.exits.length));
  }

  /** Кольцо на улице: у стен в ring px вокруг места, по секторам, с видом на место. */
  private ringPosts(x: number, y: number): Post[] {
    const C = RESPONSE.contain;
    // Осторожный бой: оцепление — подальше (FIRETEAMS.ring): держат выходы и тыл, а не стоят под огнём.
    const W = this.ctx.combat.careful ? FIRETEAMS.ring : C.ring;
    const { nav, map } = this.ctx;
    const posts: Post[] = [];
    for (let s = 0; s < W.sectors; s++) {
      let best: { spot: Vec2; score: number } | null = null;
      for (let k = 0; k < 12; k++) {
        const ang = ((s + (k % 4) / 4) / W.sectors) * Math.PI * 2;
        const r = W.min + ((W.max - W.min) * Math.floor(k / 4)) / 2;
        const a = nav.nearestWalkable(x + Math.cos(ang) * r, y + Math.sin(ang) * r, 1);
        if (a < 0) continue;
        const px = nav.worldX(a);
        const py = nav.worldY(a);
        if (map.levelAt(px, py) !== 'city' || !lineOfSight(map, px, py, x, y)) continue;
        if (posts.some((p) => Math.hypot(p.spot.x - px, p.spot.y - py) < C.spacing)) continue;
        const score = this.walls(px, py);
        if (score < C.wallNear && best) continue;
        if (!best || score > best.score) best = { spot: { x: px, y: py }, score };
      }
      if (best) posts.push({ spot: best.spot, face: Math.atan2(y - best.spot.y, x - best.spot.x), unit: null, exit: null });
    }
    return posts;
  }

  /** Сколько стен рядом (укрытие на посту). */
  private walls(x: number, y: number): number {
    const map = this.ctx.map;
    const tx = Math.floor(x / map.tileSize);
    const ty = Math.floor(y / map.tileSize);
    let n = 0;
    for (let dy = -2; dy <= 1; dy++) for (let dx = -2; dx <= 1; dx++) if (map.isSolid(tx + dx, ty + dy)) n++;
    return n;
  }

  /** Посты: выбывших — заменить, свободные — ближайшими свободными патрульными; старший — самый старший по званию. */
  private staffPosts(op: Operation, now: number): void {
    const C = RESPONSE.contain;
    for (const p of op.posts) {
      const u = p.unit;
      const b = u?.brain;
      if (u && (!u.alive || u.downed || !(b instanceof CpBrain) || b.opPost !== op.id || b.fsm.current === 'retreat')) {
        if (b instanceof CpBrain && b.opPost === op.id) b.releaseOpPost();
        p.unit = null;
      }
    }
    const free = op.posts.filter((p) => !p.unit);
    if (free.length) {
      const cands: { c: Character; d: number }[] = [];
      for (const c of this.ctx.entities.list) {
        if (!this.recruitable(c)) continue;
        const d = Math.hypot(c.x - op.x, c.y - op.y);
        if (d < C.recruit) cands.push({ c, d });
      }
      cands.sort((a, b) => a.d - b.d);
      const sent: Character[] = [];
      for (const p of free) {
        let best = -1;
        let bestD = Infinity;
        cands.forEach((q, i) => {
          if (sent.includes(q.c)) return;
          const d = Math.hypot(q.c.x - p.spot.x, q.c.y - p.spot.y);
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        });
        if (best < 0) break;
        const u = cands[best].c;
        sent.push(u);
        p.unit = u;
        (u.brain as CpBrain).assignOpPost(op.id, p.spot, p.face, this.avoidOf(op));
        this.stats.posts++;
        if (this.rng.chance(0.5)) u.say(this.rng.pick(RESPONSE.lines.post), this.ctx.law.now + 1.5, 2);
      }
      if (sent.length) this.say(op, 'contain', RESPONSE.lines.contain, null, false, sent);
    }
    // Старший: высший по командованию из стоящих в оцеплении.
    let cmd: Character | null = null;
    for (const p of op.posts) {
      const u = p.unit;
      if (u && (!cmd || cpUnit(u.rank).command > cpUnit(cmd.rank).command)) cmd = u;
    }
    op.commander = cmd;
    void now;
  }

  /** Свободен ли юнит для оцепления. */
  private recruitable(c: Character): boolean {
    const b = c.brain;
    if (c.faction !== 'cp' || !c.alive || c.isPlayer || !c.fit || c.cadet || !(b instanceof CpBrain)) return false;
    if (b.opPost >= 0 || b.guardPost || b.medicStation || b.rally || b.raidPost || b.formation || b.ward || b.scene || b.crew || b.target || b.front >= 0) return false;
    if (b.duty && b.duty !== 'squad') return false;
    if (c.health < c.maxHealth * 0.5 || this.ctx.map.levelAt(c.x, c.y) !== 'city') return false;
    return FREE.has(b.fsm.current);
  }

  /** Путь на пост — в обход мест подозреваемых. */
  private avoidOf(op: Operation): ((a: number) => number) | undefined {
    const C = RESPONSE.contain;
    const nav = this.ctx.nav;
    const pts = [...op.suspects.values()].map((s) => ({ x: s.x, y: s.y }));
    if (!pts.length) return undefined;
    const r2 = C.avoidRadius * C.avoidRadius;
    return (a: number) => {
      const x = nav.worldX(a);
      const y = nav.worldY(a);
      for (const p of pts) if ((x - p.x) ** 2 + (y - p.y) ** 2 < r2) return C.avoidCost;
      return 0;
    };
  }

  /** Переговоры: старший кричит «выходи», засевший отвечает или сдаётся. */
  private negotiate(op: Operation, now: number): void {
    const K = RESPONSE.talk;
    const cmd = op.commander;
    if (!cmd || now < op.shoutAt) return;
    op.shoutAt = now + K.every;
    cmd.say(this.rng.pick(RESPONSE.lines.shout), this.ctx.law.now, 3);
    const onPost = op.posts.filter((p) => p.unit).length;
    for (const s of op.suspects.values()) {
      const hb = s.c.brain;
      if (!(hb instanceof HoldoutBrain) || hb.surrendered || !s.c.fit) continue;
      const kind = s.c.gang >= 0 ? 'gang' : hb.saved instanceof HiredGunBrain ? 'hired' : s.c.faction === 'citizen' || s.c.faction === 'cwu' ? 'citizen' : 'other';
      const hurt = 1 - s.c.health / s.c.maxHealth;
      const brave = this.ctx.relations?.enabled ? this.ctx.relations.persona(s.c).brave : 0;
      const mins = (now - op.besieged) / 60;
      const p = Math.min(K.max, K.base[kind] * (1 + K.hurt * hurt) * (1 + K.cops * Math.max(0, onPost - 1)) * (1 + K.time * mins) * (1 - K.brave * Math.max(0, brave)));
      if (this.rng.chance(p)) {
        hb.surrender(s.c, this.ctx);
        this.stats.surrendered++;
      } else if (this.rng.chance(0.4)) s.c.say(this.rng.pick(RESPONSE.lines.reply), this.ctx.law.now + 0.8, 2.5);
    }
  }

  /** Сдавшегося — задержать: следователь группы, иначе ближайший из оцепления. */
  private handleSurrendered(op: Operation): void {
    for (const s of op.suspects.values()) {
      const hb = s.c.brain;
      if (!(hb instanceof HoldoutBrain) || !hb.surrendered || !hb.out) continue;
      const team = op.team;
      if (team && team.phase !== 'rest' && team.phase !== 'return') continue;
      // Ближайший из оцепления.
      let best: Post | null = null;
      for (const p of op.posts) if (p.unit && (!best || Math.hypot(p.unit.x - s.c.x, p.unit.y - s.c.y) < Math.hypot(best.unit!.x - s.c.x, best.unit!.y - s.c.y))) best = p;
      const u = best?.unit;
      // Пост мог выбыть: ранен — мозг больницы (PatientBrain, EvacBrain…), не CpBrain. Оцепления нет вовсе — ближайший
      // свободный ВС едет забрать сдавшегося (раньше тот стоял с поднятыми руками, пока не кончится операция).
      if (!u || !(u.brain instanceof CpBrain)) {
        const a = op.arrester;
        const f = a && a.alive && a.fit && a.brain instanceof CpBrain ? a : this.freeArrester(s.c);
        op.arrester = f;
        if (!f) continue;
        if (Math.hypot(f.x - s.c.x, f.y - s.c.y) <= RESPONSE.talk.arrestReach + f.radius) {
          op.arrester = null;
          (f.brain as CpBrain).call = null;
          this.takeIn(f, s.c);
        } else (f.brain as CpBrain).call = { id: ARREST_CALL, x: s.c.x, y: s.c.y, until: this.ctx.law.now + 30, urgent: true, prio: RESPONSE.surrender.prio };
        continue;
      }
      const ub = u.brain;
      if (Math.hypot(u.x - s.c.x, u.y - s.c.y) <= RESPONSE.talk.arrestReach + u.radius) {
        ub.releaseOpPost();
        best!.unit = null;
        this.takeIn(u, s.c);
      } else ub.goArrest(s.c);
    }
  }

  /** Свободный ВС ближе RESPONSE.surrender.seek — забрать сдавшегося, когда оцепления нет. */
  private freeArrester(s: Character): Character | null {
    let best: Character | null = null;
    let bd: number = RESPONSE.surrender.seek;
    for (const c of this.ctx.entities.list) {
      const b = c.brain;
      if (!c.alive || !c.fit || c.isPlayer || !(b instanceof CpBrain) || !b.canRespond(RESPONSE.surrender.prio)) continue;
      const d = Math.hypot(c.x - s.x, c.y - s.y);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  }

  /** Задержать (лежащего — сперва поднять): прежний мозг, наручники, конвой в тюрьму или КПЗ. */
  takeIn(u: Character, s: Character): void {
    const combat = this.ctx.combat;
    const hb = s.brain instanceof HoldoutBrain ? s.brain : null;
    if (hb) hb.finish(s);
    // Сдался в бою (Morale, ИИ отряда) — прежний мозг: его и сохранит арест.
    if (s.brain instanceof SurrenderBrain) s.brain.finish(s);
    if (s.downed) combat.raise(s, s.maxHealth * 0.25);
    combat.equip(s, null);
    const cw = this.ctx.casework?.enabled ? this.ctx.casework.charge(s) : null;
    const reason: Violation = s.faction === 'rebel' ? 'rebel' : cw ?? (s.law.wanted || s.hostile ? 'assault' : 'resisting');
    s.hostile = false;
    this.ctx.law.arrest(u, s, reason);
    u.say(this.rng.pick(RESPONSE.lines.take), this.ctx.law.now, 2.5);
    const ub = u.brain;
    if (ub instanceof CpBrain && s.law.phase === 'cuffed') {
      ub.target = s;
      ub.fsm.change('escort');
    }
  }

  /** Закрыть операцию: оцепление снять, группе — домой. */
  private close(op: Operation, why: string): void {
    if (op.closed) return;
    op.closed = true;
    if (op.building) this.cleared.set(op.building.id, this.ctx.combat.now);
    this.dropCordon(op);
    // Легион — назад, в Управу.
    const legion = (op.legion ?? []).filter((o) => o.alive && o.brain instanceof OtaBrain && o.brain.mode === 'storm');
    for (const o of legion) (o.brain as OtaBrain).goHome(true);
    if (legion.length) this.ctx.radio?.announce(this.siegeRng.pick(RESPONSE.lines.legionDone).replace('{where}', op.where), 2);
    op.legion = [];
    // Заложник — свободен (засевший погиб, задержан, операция кончена).
    const h = op.hostage;
    if (h && h.c.alive) {
      if (h.c.brain instanceof CitizenBrain) h.c.brain.holdStill(null, 0);
      h.c.say(this.raidRng.pick(RAID.lines.freed), this.ctx.law.now, 2.5);
      this.stats.hostagesFreed++;
    }
    op.hostage = null;
    for (const p of op.posts) {
      const b = p.unit?.brain;
      if (b instanceof CpBrain && b.opPost === op.id) b.releaseOpPost();
      p.unit = null;
    }
    for (const u of this.ctx.entities.list) {
      const b = u.brain;
      if (b instanceof CpBrain && b.opPost === op.id) b.releaseOpPost();
    }
    if (op.team && op.team.op === op) {
      const t = op.team;
      if (t.phase !== 'return' && t.phase !== 'rest') this.goHome(t);
      t.op = null;
    }
    for (const s of op.suspects.values()) {
      const hb = s.c.brain;
      if (hb instanceof HoldoutBrain && !hb.surrendered) hb.finish(s.c);
    }
    if (why !== 'red' && why !== 'escaped') this.say(op, 'close', RESPONSE.lines.close, null, true);
  }

  /** Реплика по операции в эфир: от юнита (u) или Надзора (null), один раз на ключ (или каждый раз — always). */
  private say(op: Operation, key: string, lines: readonly string[], u: Character | null, always = false, to: Character[] = []): void {
    if (!always && op.said.has(key)) return;
    op.said.add(key);
    const units = to.map((c) => c.name).join(', ') || 'ближайшие';
    const n = op.team ? String(op.team.id + 1) : '';
    const text = this.rng.pick(lines).replace('{where}', op.where).replace('{units}', units).replace('{n}', n);
    const radio = this.ctx.radio;
    const from = u ?? op.commander;
    if (radio?.enabled) {
      if (u) radio.opLine(u, text);
      else radio.opNadzor(text, to.length ? to : from ? [from] : [], { x: op.x, y: op.y });
    } else if (from) from.say(text, this.ctx.law.now, 3);
  }

  // ───────────────────────────── группы реагирования ─────────────────────────────

  /** Состав групп (бойцы со службой swat по номеру группы; ведущий — первым) и их ход. */
  private updateTeams(dt: number): void {
    for (const t of this.teams) {
      const ms: Character[] = [];
      for (const c of this.ctx.entities.list) {
        const b = c.brain;
        if (c.alive && b instanceof CpBrain && b.duty === 'swat' && b.squad === t.id) ms.push(c);
      }
      ms.sort((a, b) => Number((b.brain as CpBrain).lead) - Number((a.brain as CpBrain).lead) || a.id - b.id);
      t.members = ms;
      if (t.phase !== 'rest') this.runTeam(t, dt);
    }
  }

  /** Боец группы в строю (жив, на ногах, в состоянии swat). */
  private inTeam(c: Character): boolean {
    const b = c.brain;
    return c.alive && c.fit && b instanceof CpBrain && b.fsm.current === 'swat';
  }

  /** Свободная группа, ближайшая к точке; combs — можно снять и с прочёсывания, если враг нашёлся в том же районе. */
  private freeTeam(p: Vec2, now: number, combs: boolean): Team | null {
    let best: Team | null = null;
    let bestD = Infinity;
    for (const t of this.teams) {
      // Свободна — дежурит в Управе (отдохнула) или уже идёт назад после штурма: тогда сразу на новый вызов, не
      // возвращаясь в Управу (двух групп на город мало — раньше вторая операция ждала, пока первая дойдёт и отдохнёт).
      if (!(t.phase === 'rest' && now >= t.restUntil) && t.phase !== 'return' && !(combs && t.comb && this.ctx.hq.holds(p.x, p.y))) continue;
      const fit = t.members.filter((c) => c.fit && (c.brain as CpBrain).fsm.current !== 'retreat');
      if (fit.length < RESPONSE.swat.quorum - 1) continue;
      const d = Math.hypot(fit[0].x - p.x, fit[0].y - p.y);
      if (d < bestD) {
        bestD = d;
        best = t;
      }
    }
    return best;
  }

  /** Группа — в строй: всё прежнее забыто, сбор у ведущего. */
  private ready(t: Team): void {
    t.comb = null;
    t.task = null;
    t.phase = 'muster';
    t.t = 0;
    t.losses = 0;
    t.cleared = new Set();
    t.flashed = false;
    t.idx = 0;
    t.sub = 'enter';
    t.arresting = null;
    t.entry = null;
    t.stage = null;
    t.order = [];
    t.roster = [];
    t.plan = null;
    t.axis = 0;
    t.contactAt = -1e9;
    for (const c of t.members) {
      const b = c.brain as CpBrain;
      if (!c.fit || b.fsm.current === 'retreat') continue;
      b.joinSwat();
      t.roster.push(c);
    }
    t.back = null;
  }

  private callTeam(op: Operation, now: number): void {
    const t = this.freeTeam(op, now, true);
    if (!t) return;
    t.op = op;
    op.team = t;
    op.stage = 'assault';
    this.ready(t);
    // Следователь — ближайший свободный SU.01.
    t.investigator = null;
    let inv: Character | null = null;
    let invD: number = RESPONSE.swat.investigatorSeek;
    for (const c of this.ctx.entities.list) {
      const b = c.brain;
      if (c.rank !== CP_UNIT.su1 || !c.fit || !(b instanceof CpBrain) || !this.recruitable(c)) continue;
      const d = Math.hypot(c.x - op.x, c.y - op.y);
      if (d < invD) {
        invD = d;
        inv = c;
      }
    }
    if (inv) {
      t.investigator = inv;
      (inv.brain as CpBrain).joinSwat();
    }
    this.stats.assaults++;
    this.say(op, 'swatCall', RESPONSE.lines.swatCall, null, true, t.members.slice(0, 1));
    const lead = t.members[0];
    if (lead) this.ctx.radio?.opLine(lead, this.rng.pick(RESPONSE.lines.swatAck).replace('{n}', String(t.id + 1)));
  }

  // ───────────────────────────── прочёсывание района (штаб) ─────────────────────────────

  /**
   * Штаб (systems/Headquarters): убиты сотрудники — свободная группа идёт в район и работает по заданиям next (точка, дом), даже если
   * убийцу никто не видит. Нашёлся враг — группу забирает операция (callTeam). null — свободных нет.
   */
  comb(key: object, at: Vec2, next: (t: Team) => CombTask | null): Team | null {
    if (!this.enabled || this.ctx.war.code === 'red') return null;
    const t = this.freeTeam(at, this.ctx.combat.now, false) ?? this.divert();
    if (!t) return null;
    t.op = null;
    this.ready(t);
    const ib = t.investigator?.brain;
    if (ib instanceof CpBrain && ib.fsm.current === 'swat') ib.leaveSwat();
    t.investigator = null;
    t.comb = { key, next, look: 0 };
    this.stats.combs++;
    return t;
  }

  /** Группа едет на другой вызов и до места ещё далеко, а там никто из наших не ранен: снять её оттуда (дом держит оцепление). */
  private divert(): Team | null {
    for (const t of this.teams) {
      const op = t.op;
      const lead = t.members.find((c) => this.inTeam(c));
      if (!op || !lead || t.comb || (t.phase !== 'muster' && t.phase !== 'move') || op.hostage || op.raid || op.casualties > 0 || this.ctx.hq.holds(op.x, op.y)) continue;
      if (Math.hypot(lead.x - op.x, lead.y - op.y) < RESPONSE.comb.divert) continue;
      op.team = null;
      op.stage = 'contain';
      this.stats.diverted++;
      return t;
    }
    return null;
  }

  /** Штаб перенёс район (key — его дело): группа на марше бросает прежнее место и берёт новое задание; дом, в который вошла, дочистит. */
  recomb(key: object): void {
    for (const t of this.teams) {
      if (t.comb?.key !== key || (t.phase !== 'comb' && t.phase !== 'look')) continue;
      this.ctx.fireteams.halt(t);
      t.task = null;
      t.plan = null;
      t.entry = null;
      t.phase = 'comb';
      t.t = 0;
    }
  }

  /** Отбой прочёсывания: группа — в Управу. */
  stopComb(t: Team): void {
    if (!t.comb) return;
    t.comb = null;
    t.task = null;
    t.plan = null;
    t.entry = null;
    this.goHome(t);
  }

  /** Дома, которые проверяет спецназ, не дальше r px от точки: номер здания и середина (без Управы, складов и осаждённых). */
  homesNear(x: number, y: number, r: number): { id: number; x: number; y: number }[] {
    const ts = this.ctx.map.tileSize;
    const out: { id: number; x: number; y: number }[] = [];
    this.buildings.list.forEach((B, id) => {
      if (!B) return;
      const cx = ((B.x0 + B.x1 + 1) / 2) * ts;
      const cy = ((B.y0 + B.y1 + 1) / 2) * ts;
      if (Math.hypot(cx - x, cy - y) > r || !this.holdable(id) || this.ops.some((o) => !o.closed && o.building?.id === id)) return;
      out.push({ id, x: cx, y: cy });
    });
    return out;
  }

  /** Ход прочёсывания: колонной к месту задания, осмотрелись — следующее; дом — комната за комнатой (clearStep). */
  private runComb(t: Team, active: Character[], lead: Character | null, now: number): void {
    const S = RESPONSE.swat;
    const C = RESPONSE.comb;
    const teams = this.ctx.fireteams;
    if (!lead) {
      t.comb = null;
      t.task = null;
      this.endTeam(t, now);
      return;
    }
    if (t.losses >= S.retreatAfter) {
      this.stats.retreats++;
      this.ctx.radio?.opLine(lead, this.siegeRng.pick(RESPONSE.lines.retreat).replace('{n}', String(t.id + 1)));
      this.stopComb(t);
      return;
    }
    if (active.some((c) => this.contact(c))) t.contactAt = now;
    const hot = now - t.contactAt < S.contactHold;
    // Кто вокруг: разыскиваемого берёт один боец, остальные идут дальше.
    if (!hot && now >= t.comb!.look) {
      t.comb!.look = now + C.check;
      for (const c of active) if ((c.brain as CpBrain).sweepPeople(C.reach)) this.stats.combed++;
    }
    switch (t.phase) {
      case 'muster': {
        teams.halt(t);
        const close = active.filter((c) => Math.hypot(c.x - lead.x, c.y - lead.y) < 90).length;
        if (close < Math.min(S.quorum, active.length) && t.t <= S.muster) break;
        t.phase = 'comb';
        t.t = 0;
        break;
      }
      case 'comb': {
        if (!t.task) {
          const q = t.comb!.next(t);
          if (!q) {
            this.stopComb(t);
            break;
          }
          t.task = q;
          t.t = 0;
          t.plan = q.building >= 0 ? this.plan(q.building) : null;
          t.entry = t.plan ? t.plan.exits.reduce((a, e) => (Math.hypot(e.out.x - lead.x, e.out.y - lead.y) < Math.hypot(a.out.x - lead.x, a.out.y - lead.y) ? e : a)) : null;
          t.stage = t.entry ? { x: t.entry.out.x, y: t.entry.out.y } : { x: q.x, y: q.y };
        }
        // Врага видно — бой на месте, из укрытий (orderFor: engage); стихло — дальше.
        if (hot) {
          teams.halt(t);
          break;
        }
        const st = t.stage!;
        const m = teams.enabled ? teams.march(t, active, st, { short: C.short }) : null;
        if (Math.hypot(lead.x - st.x, lead.y - st.y) > C.arrive && t.t <= S.moveMax && !(m && t.t > 1 && (m.phase === 'done' || m.phase === 'failed'))) break;
        teams.halt(t);
        t.t = 0;
        if (!t.plan || !t.entry || Math.hypot(lead.x - st.x, lead.y - st.y) > C.arrive * 3) {
          t.phase = 'look';
          break;
        }
        this.enterHouse(t, t.plan, t.entry, lead, now);
        break;
      }
      case 'look':
        if (hot || t.t < C.look) break;
        if (this.siegeRng.chance(0.4)) lead.say(this.siegeRng.pick(C.lines.street), this.ctx.law.now, 1.5);
        t.task = null;
        t.phase = 'comb';
        t.t = 0;
        break;
      case 'clear':
        this.clearStep(t, active, lead, now);
        break;
      default:
        t.phase = 'comb';
        t.task = null;
        t.t = 0;
    }
  }

  /** Проверка дома по заданию штаба: дверь открыть, жильцам — на пол, комнаты по порядку. */
  private enterHouse(t: Team, plan: BuildingPlan, e: Exit, lead: Character, now: number): void {
    const C = RESPONSE.comb;
    if (e.door.locked) this.ctx.doors.setLocked(e.door, false);
    this.ctx.doors.open(e.door);
    t.order = this.roomOrder(plan, e.room).slice(0, C.rooms);
    t.cleared = new Set();
    t.idx = 0;
    t.sub = 'enter';
    t.quietSince = now;
    t.phase = 'clear';
    this.stats.houses++;
    lead.say(this.siegeRng.pick(C.lines.house), this.ctx.law.now, 2.2);
    for (const c of this.ctx.entities.list) {
      if (c.alive && !c.isPlayer && !c.hostile && c.law.phase === 'none' && c.brain instanceof CitizenBrain && this.roomOf(plan, c.x, c.y) >= 0) c.brain.holdStill(lead, C.still);
    }
  }

  /** Боец видит живого врага (цель его стрелка — на ногах). */
  private contact(c: Character): boolean {
    const g = (c.brain as CpBrain).gunner.target;
    return !!g && g.alive && !g.downed;
  }

  /** Перестрелка на улице: цепью к месту врага, на контакт — бой из укрытий (orderFor: engage). */
  private startSweep(t: Team, lead: Character): void {
    const op = t.op!;
    t.phase = 'sweep';
    t.t = 0;
    t.plan = null;
    t.entry = null;
    t.axis = Math.atan2(op.y - lead.y, op.x - lead.x);
    if (!t.stage) t.stage = { x: lead.x, y: lead.y };
  }

  /** Точка сбора у перестрелки на улице: street.min…max px от места врага, со стороны группы, вне его вида, у стены. */
  private streetStaging(op: Operation, lead: Character): Vec2 {
    const S = RESPONSE.swat.street;
    const { nav, map } = this.ctx;
    const base = Math.atan2(lead.y - op.y, lead.x - op.x);
    const sus = [...op.suspects.values()];
    let best: { p: Vec2; score: number } | null = null;
    for (let k = 0; k < S.samples; k++) {
      // Веером от направления на группу: 0, +15°, −15°, +30°… до ±90°.
      const turn = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / S.samples);
      for (let j = 0; j < 3; j++) {
        const r = S.min + ((S.max - S.min) * j) / 2;
        const a = nav.nearestWalkable(op.x + Math.cos(base + turn) * r, op.y + Math.sin(base + turn) * r, 2);
        if (a < 0) continue;
        const x = nav.worldX(a);
        const y = nav.worldY(a);
        if (this.buildingAt(x, y) >= 0 || map.levelAt(x, y) !== 'city') continue;
        const seen = sus.some((s) => lineOfSight(map, s.x, s.y, x, y));
        const score = (seen ? 0 : 10) + this.walls(x, y) - Math.abs(turn) * 2 - Math.hypot(x - lead.x, y - lead.y) / 400;
        if (!best || score > best.score) best = { p: { x, y }, score };
      }
    }
    return best?.p ?? { x: op.x + Math.cos(base) * S.min, y: op.y + Math.sin(base) * S.min };
  }

  /** Точка сбора: снаружи у входа, вне вида из проёма. */
  private stagingFor(e: Exit): Vec2 {
    const S = RESPONSE.swat.stage;
    const { nav, map } = this.ctx;
    let best: { p: Vec2; score: number } | null = null;
    for (let k = 0; k < 24; k++) {
      const ang = Math.atan2(e.ny, e.nx) + (k % 2 ? 1 : -1) * (40 + 6 * (k >> 1)) * DEG;
      const r = S.min + ((S.max - S.min) * (k % 3)) / 2;
      const a = nav.nearestWalkable(e.door.x + Math.cos(ang) * r, e.door.y + Math.sin(ang) * r, 2);
      if (a < 0) continue;
      const x = nav.worldX(a);
      const y = nav.worldY(a);
      if (this.buildingAt(x, y) >= 0 || map.levelAt(x, y) !== 'city') continue;
      const seenFromDoor = lineOfSight(map, e.inside.x, e.inside.y, x, y);
      const score = (seenFromDoor ? 0 : 5) + this.walls(x, y) - Math.abs(Math.hypot(x - e.door.x, y - e.door.y) - S.min) / 80;
      if (!best || score > best.score) best = { p: { x, y }, score };
    }
    return best?.p ?? e.out;
  }

  /** Ход штурма группы. */
  private runTeam(t: Team, dt: number): void {
    const S = RESPONSE.swat;
    const now = this.ctx.combat.now;
    t.t += dt;
    const op = t.op;
    const active = t.members.filter((c) => this.inTeam(c));
    const lead = active[0] ?? null;
    // Потери: из вышедших на штурм — убит, лежит, отходит раненым.
    const out = t.roster.filter((c) => !c.alive || c.downed || (c.brain instanceof CpBrain && c.brain.fsm.current === 'retreat')).length;
    t.losses = Math.max(t.losses, out);
    if (t.phase === 'return') {
      if (!lead || active.every((c) => this.atRest(c))) this.endTeam(t, now);
      else if (t.t > 90) this.endTeam(t, now);
      return;
    }
    if (t.comb && !op) {
      this.runComb(t, active, lead, now);
      return;
    }
    if (!op || op.closed) {
      if (t.phase !== 'done') {
        this.goHome(t);
        return;
      }
    }
    if (!lead) {
      if (op) {
        op.team = null;
        op.stage = 'contain';
        op.tries++;
      }
      this.endTeam(t, now);
      return;
    }
    if ((t.losses >= S.retreatAfter || t.t > S.maxTime) && t.phase !== 'withdraw' && t.phase !== 'done') {
      t.phase = 'withdraw';
      t.t = 0;
      this.stats.retreats++;
      this.ctx.radio?.opLine(lead, this.rng.pick(RESPONSE.lines.retreat).replace('{n}', String(t.id + 1)));
    }
    if ((t.phase === 'stage' || t.phase === 'stack' || t.phase === 'breach' || t.phase === 'clear') && op!.building !== t.plan) {
      // Засевший ушёл из здания: на улице — цепью за ним; засел в другом — заново по плану того.
      if (op!.building) {
        t.phase = 'muster';
        t.t = S.muster;
      } else this.startSweep(t, lead);
    }
    if ((t.phase === 'move' || t.phase === 'stage') && active.some((c) => this.contact(c))) t.contactAt = now;
    const teams = this.ctx.fireteams;
    if (teams.enabled) {
      if (t.phase === 'move' && t.stage) teams.march(t, active, t.stage, { short: 26 });
      else if (t.phase === 'sweep' && op) teams.march(t, active, op, { short: 90 });
      else teams.halt(t);
    }
    switch (t.phase) {
      case 'muster': {
        const close = active.filter((c) => Math.hypot(c.x - lead.x, c.y - lead.y) < 90).length;
        if (close >= Math.min(S.quorum, active.length) || t.t > S.muster) {
          t.phase = 'move';
          t.t = 0;
          // Другой дом (засевший перебежал) — всё заново: комнаты прежнего не в счёт, дверь снова выбивать.
          if (op!.building !== t.plan) {
            t.cleared = new Set();
            t.flashed = false;
          }
          t.plan = op!.building;
          if (t.plan) {
            const plan = t.plan;
            // Вход — ближайший к группе выход, где нет огня из проёма (просто ближайший).
            t.entry = plan.exits.reduce((a, q) => (Math.hypot(q.out.x - lead.x, q.out.y - lead.y) < Math.hypot(a.out.x - lead.x, a.out.y - lead.y) ? q : a));
            t.stage = this.stagingFor(t.entry);
            t.order = this.roomOrder(plan, t.entry.room);
          } else {
            // Перестрелка на улице: точка сбора поодаль, вне вида врага (не колонной на стволы).
            t.entry = null;
            t.stage = this.streetStaging(op!, lead);
          }
        }
        break;
      }
      case 'move': {
        // Засевший вышел на улицу или засел в другом здании — заново: точка сбора, вход.
        if ((op!.building ?? null) !== t.plan) {
          t.phase = 'muster';
          t.t = S.muster;
          break;
        }
        // На улице враг уже на виду — сразу бой из укрытий, а не бежать колонной дальше.
        if (!t.plan && active.some((c) => this.contact(c))) {
          this.startSweep(t, lead);
          break;
        }
        const st = t.stage!;
        if (now - t.contactAt < S.contactHold) break;
        if (Math.hypot(lead.x - st.x, lead.y - st.y) < 26 || t.t > S.moveMax || (teams.enabled && t.t > 1 && teams.get(t)?.phase === 'done')) {
          if (t.plan) {
            t.phase = 'stage';
            t.t = 0;
            this.ctx.radio?.opLine(lead, this.rng.pick(RESPONSE.lines.swatStage).replace('{n}', String(t.id + 1)));
          } else this.startSweep(t, lead);
        }
        break;
      }
      case 'stage': {
        const close = active.filter((c) => Math.hypot(c.x - lead.x, c.y - lead.y) < 80).length;
        if (now - t.contactAt < S.contactHold) break;
        if (close >= active.length || t.t > S.stage.wait) {
          t.phase = 'stack';
          t.t = 0;
        }
        break;
      }
      case 'stack': {
        const e = t.entry!;
        const atDoor = Math.hypot(lead.x - e.out.x, lead.y - e.out.y) < 18;
        const stacked = active.filter((c) => Math.hypot(c.x - lead.x, c.y - lead.y) < 70).length;
        if ((atDoor && stacked >= Math.min(3, active.length)) || t.t > 20) {
          t.phase = 'breach';
          t.t = 0;
          lead.say(this.rng.pick(RESPONSE.lines.breach), this.ctx.law.now, 1.5);
          lead.strikeAt = now;
          lead.strikeKind = 'fist';
          lead.strikeAng = Math.atan2(e.door.y - lead.y, e.door.x - lead.x);
        }
        break;
      }
      case 'breach': {
        const e = t.entry!;
        const extra = op?.barricaded ? RAID.barricade.time : 0;
        if (extra && t.t >= S.breach && t.t - dt < S.breach) lead.say(this.raidRng.pick(RAID.lines.barricade), this.ctx.law.now, 1.5);
        if (t.t >= S.breach + extra && !t.flashed) {
          // Запертую — выбить; открыть.
          const L = this.ctx.locks;
          if (L && e.door.lock >= 0) L.breakDoor(e.door);
          if (e.door.locked) this.ctx.doors.setLocked(e.door, false);
          this.ctx.doors.open(e.door);
          // Светошумовая — внутрь (кто ближе к двери, у кого есть).
          const thrower = active.find((c) => c !== lead && c.inventory.has('flashbang')) ?? (lead.inventory.has('flashbang') ? lead : null);
          if (thrower) {
            const R0 = t.plan!.rooms[e.room];
            const tx = R0 ? (R0.cx + e.inside.x) / 2 : e.inside.x - e.nx * 30;
            const ty = R0 ? (R0.cy + e.inside.y) / 2 : e.inside.y - e.ny * 30;
            if (this.ctx.combat.throwGrenade(thrower, tx, ty, 'flashbang')) {
              thrower.say(this.rng.pick(RESPONSE.lines.flash), this.ctx.law.now, 1.4);
              this.stats.flashes++;
            }
          }
          t.flashed = true;
        }
        if (t.flashed && t.t >= S.breach + extra + S.flashWait) {
          this.stats.entries++;
          t.phase = 'clear';
          t.t = 0;
          t.idx = 0;
          t.sub = 'enter';
          t.quietSince = now;
          if (op && t.plan) this.storm(op, t.plan, lead);
        }
        break;
      }
      case 'clear':
        this.clearStep(t, active, lead, now);
        break;
      case 'sweep': {
        // Засевшего нет — цепью к последнему месту врага; нашли здание — штурм по плану.
        if (op!.building) {
          t.phase = 'muster';
          t.t = S.muster;
          break;
        }
        if (t.t > S.sweep || this.resolved(op!)) this.finishAssault(t, now);
        break;
      }
      case 'withdraw': {
        const st = t.stage ?? lead;
        if (Math.hypot(lead.x - st.x, lead.y - st.y) < 30 || t.t > 30) {
          if (op) {
            op.swatLost = (op.swatLost ?? 0) + t.losses;
            op.team = null;
            op.stage = 'contain';
            op.tries++;
            op.besieged = now;
          }
          this.goHome(t);
        }
        break;
      }
      case 'done':
        this.doneStep(t, now);
        break;
    }
  }

  /**
   * Вошли в дом: жильцам — «Лицом в пол!» (замирают с руками); цель рейда — сопротивляется (засела) или сдаётся;
   * заложник у засевшего — может погибнуть.
   */
  private storm(op: Operation, plan: BuildingPlan, lead: Character): void {
    const now = this.ctx.law.now;
    const res = this.residents(op, plan);
    if (res.length) {
      lead.say(this.raidRng.pick(RAID.lines.floor), now, 2);
      for (const c of res) {
        if (op.hostage?.c === c) continue;
        if (c.brain instanceof CitizenBrain) c.brain.holdStill(lead, RAID.floor);
        this.stats.floored++;
      }
    }
    const t = op.raid?.target;
    if (t && t.alive && !t.downed && t.law.phase === 'none' && !(t.brain instanceof HoldoutBrain)) {
      const brave = this.ctx.relations?.persona(t).brave ?? 0.5;
      if (this.ctx.combat.maxRange(t) > 0 && this.raidRng.chance(RAID.resist * (0.5 + brave))) {
        this.stats.resisted++;
        t.hostile = true;
        this.ctx.law.declare(t, 'attackCp');
        t.say(this.raidRng.pick(RAID.lines.resist), now, 2);
        this.tryHoldout(t);
      } else {
        this.stats.complied++;
        t.say(this.raidRng.pick(RAID.lines.comply), now, 2);
        if (t.brain instanceof CitizenBrain) t.brain.holdStill(lead, RAID.floor * 2);
      }
    }
    const h = op.hostage;
    if (h && h.c.alive && h.by.alive && !h.by.downed && this.raidRng.chance(RAID.hostage.kill)) {
      this.stats.hostagesKilled++;
      this.ctx.combat.kill(h.c, h.by, 'заложник');
      op.hostage = null;
    }
  }

  /** Все подозреваемые операции выбыли (убит, лежит, сдался, задержан). */
  private resolved(op: Operation): boolean {
    for (const s of op.suspects.values()) {
      const c = s.c;
      if (!c.alive || c.downed || c.law.phase !== 'none') continue;
      const hb = c.brain;
      if (hb instanceof HoldoutBrain && hb.surrendered) continue;
      if (!c.hostile) continue;
      return false;
    }
    return true;
  }

  /** Зачистка: к входу в комнату, веером по углам; тихо — «Чисто!», дальше. */
  private clearStep(t: Team, active: Character[], lead: Character, now: number): void {
    const S = RESPONSE.swat;
    const op = t.op;
    const plan = t.plan!;
    if (op && this.resolved(op) && t.sub === 'spread' && now - t.quietSince > S.quiet) {
      this.finishAssault(t, now);
      return;
    }
    if (t.idx >= t.order.length) {
      this.finishAssault(t, now);
      return;
    }
    const r = plan.rooms[t.order[t.idx]];
    // Видит ли кто-то из группы живого врага (засевший, вооружённый враг).
    let contact = false;
    for (const c of active) {
      const tg = (c.brain as CpBrain).gunner.target;
      if (tg && tg.alive && !tg.downed) contact = true;
    }
    if (contact) t.quietSince = now;
    if (t.sub === 'enter') {
      const into = this.entryInto(t, plan, r);
      if (Math.hypot(lead.x - into.x, lead.y - into.y) < 20 || t.t > S.room * 0.6) {
        t.sub = 'spread';
        t.t = 0;
        t.quietSince = now;
      }
      return;
    }
    // Веером: тихо quiet с, все внутри — комната чистая.
    const inside = active.filter((c) => this.roomOf(plan, c.x, c.y) === r.id).length;
    if ((now - t.quietSince > S.quiet && (inside >= Math.min(2, active.length) || t.t > S.room * 0.5)) || t.t > S.room) {
      t.cleared.add(r.id);
      this.stats.roomsCleared++;
      lead.say(this.rng.pick(RESPONSE.lines.clearRoom), this.ctx.law.now, 1.4);
      t.idx++;
      t.sub = 'enter';
      t.t = 0;
      t.quietSince = now;
    }
  }

  /** Точка входа в комнату: для первой — вход здания, дальше — дверь из уже зачищенной. */
  private entryInto(t: Team, plan: BuildingPlan, r: Room): Vec2 {
    if (t.idx === 0 || !t.cleared.size) return t.entry!.inside;
    for (const c of t.cleared) {
      const l = plan.rooms[c].links.get(r.id);
      if (l) return l.into;
    }
    const e = plan.exits.find((q) => q.room === r.id);
    return e ? e.inside : { x: r.cx, y: r.cy };
  }

  private finishAssault(t: Team, now: number): void {
    // Прочёсывание: дом чист — следующее задание штаба.
    if (t.comb && !t.op) {
      const l = t.members.find((c) => this.inTeam(c));
      l?.say(this.siegeRng.pick(RESPONSE.comb.lines.empty), this.ctx.law.now, 1.5);
      t.task = null;
      t.plan = null;
      t.phase = 'comb';
      t.t = 0;
      return;
    }
    t.phase = 'done';
    t.t = 0;
    const lead = t.members.find((c) => this.inTeam(c));
    if (lead) this.ctx.radio?.opLine(lead, this.rng.pick(RESPONSE.lines.done).replace('{n}', String(t.id + 1)));
    void now;
  }

  /** После штурма: следователь (нет — ведущий) задерживает лежащих и сдавшихся; потом группа — домой. */
  private doneStep(t: Team, now: number): void {
    const op = t.op;
    const inv = t.investigator && this.inTeam(t.investigator) ? t.investigator : null;
    const taker = inv ?? t.members.find((c) => this.inTeam(c)) ?? null;
    if (!op || !taker) {
      this.goHome(t);
      return;
    }
    const left = [...op.suspects.values()].map((s) => s.c).filter((c) => c.alive && c.law.phase === 'none' && (c.downed || !c.hostile || (c.brain instanceof HoldoutBrain && c.brain.surrendered)));
    if (!left.length || t.t > 60) {
      this.goHome(t);
      return;
    }
    const s = t.arresting && left.includes(t.arresting) ? t.arresting : left.reduce((a, b) => (Math.hypot(b.x - taker.x, b.y - taker.y) < Math.hypot(a.x - taker.x, a.y - taker.y) ? b : a));
    t.arresting = s;
    if (Math.hypot(s.x - taker.x, s.y - taker.y) <= RESPONSE.talk.arrestReach + taker.radius) {
      (taker.brain as CpBrain).leaveSwat();
      if (taker === t.investigator) t.investigator = null;
      this.takeIn(taker, s);
      t.arresting = null;
    }
    void now;
  }

  /** Группа — в Управу (колонной), следователь — к своей службе. */
  private goHome(t: Team): void {
    this.ctx.fireteams.halt(t);
    t.phase = 'return';
    t.t = 0;
    if (t.investigator) {
      const b = t.investigator.brain;
      if (b instanceof CpBrain && b.fsm.current === 'swat') b.leaveSwat();
      t.investigator = null;
    }
    t.stage = this.restSpot(t.id, 0);
  }

  private atRest(c: Character): boolean {
    const r = this.restSpotOf(c);
    return !r || Math.hypot(c.x - r.x, c.y - r.y) < 30;
  }

  private endTeam(t: Team, now: number): void {
    this.ctx.fireteams.halt(t);
    t.phase = 'rest';
    t.restUntil = now + RESPONSE.swat.cooldown;
    t.op = null;
    for (const c of t.members) {
      const b = c.brain;
      if (b instanceof CpBrain && b.fsm.current === 'swat' && !this.ctx.vanguard.squadOf(c)) b.leaveSwat();
    }
    if (t.investigator) {
      const b = t.investigator.brain;
      if (b instanceof CpBrain && b.fsm.current === 'swat') b.leaveSwat();
      t.investigator = null;
    }
  }

  /** Группа бойца (или следователя при ней). */
  teamOf(c: Character): Team | null {
    for (const t of this.teams) if (t.phase !== 'rest' && (t.members.includes(c) || t.investigator === c)) return t;
    return null;
  }

  /** Приказ бойцу группы (или следователю при ней) на этот тик. null — группа не в деле (вернуть к службе). */
  orderFor(c: Character): SwatOrder | null {
    if (this.ctx.vanguard.squadOf(c)) return SQUAD;
    const t = this.teamOf(c);
    if (!t) return null;
    const S = RESPONSE.swat;
    const run = CHARACTER.runSpeed * S.run;
    const walkIn = CHARACTER.runSpeed * S.inside;
    const active = t.members.filter((m) => this.inTeam(m));
    const lead = active[0] ?? null;
    const inv = c === t.investigator;
    const k = inv ? active.length : Math.max(0, active.indexOf(c));
    const op = t.op;
    const faceTo = (p: Vec2) => Math.atan2(p.y - c.y, p.x - c.x);
    if (!lead) return null;
    // Следователь — тыл: пока группа воюет, ждёт в стороне и вне вида, а не в её колонне.
    if (inv && op && this.ctx.rearLine.enabled && t.phase !== 'done' && t.phase !== 'return') {
      if (!t.stage) return { mode: 'hold', face: faceTo(op), crouch: false };
      if (!t.back || Math.hypot(t.back.sx - t.stage.x, t.back.sy - t.stage.y) > 40) t.back = { ...this.ctx.rearLine.behind(op.x, op.y, t.stage), sx: t.stage.x, sy: t.stage.y };
      return { mode: 'go', x: t.back.x, y: t.back.y, speed: run, face: faceTo(op), crouch: false };
    }
    // Подход к зданию под огнём (кто-то в группе видит врага): каждый — в укрытие рядом и отвечает; стихло на
    // contactHold с — дальше колонной.
    if ((t.phase === 'move' || t.phase === 'stage' || t.phase === 'comb' || t.phase === 'look') && !inv && this.ctx.combat.now - t.contactAt < S.contactHold) {
      return { mode: 'engage', x: c.x, y: c.y, speed: walkIn, face: op ? faceTo(op) : c.facing, led: true };
    }
    // Звенья: к месту — колонной вдоль стен, от угла к углу; на улице — так же до последнего места врага, контакт — половинами.
    if (this.ctx.fireteams.enabled && !inv && (t.phase === 'move' || t.phase === 'sweep' || t.phase === 'comb')) {
      if (t.phase === 'sweep' && this.contact(c)) {
        const S2 = FIRETEAMS.squad;
        const now = this.ctx.combat.now;
        const push = this.ctx.odds.ratioAt(0, lead.x, lead.y) > S2.press && (k & 1) === (Math.floor(now / S2.swap[0]) & 1);
        return { mode: 'engage', x: c.x, y: c.y, speed: walkIn, face: op ? faceTo(op) : c.facing, led: !push };
      }
      if (this.ctx.fireteams.of(c)) return FILE;
    }
    switch (t.phase) {
      case 'muster':
        if (c === lead) return { mode: 'hold', face: op ? faceTo(op) : lead.facing, crouch: false };
        return { mode: 'column', leader: lead, k, speed: run };
      case 'look':
        // Осматриваются: каждый — в свою сторону, через одного с колена.
        return { mode: 'hold', face: lead.facing + (k * Math.PI * 2) / Math.max(1, active.length), crouch: k % 2 === 1 };
      case 'move':
      case 'comb':
      case 'withdraw':
      case 'return': {
        const st = t.stage ?? lead;
        if (c === lead) return { mode: 'go', x: st.x, y: st.y, speed: t.phase === 'return' ? CHARACTER.walkSpeed : run, face: null, crouch: false };
        if (t.phase === 'return' && !inv) {
          // Своё место — по номеру в группе (как у службы в Управе), а не в строю: выбывшие не сдвигают места.
          const r = this.restSpotOf(c);
          if (r && Math.hypot(lead.x - st.x, lead.y - st.y) < 120) return { mode: 'go', x: r.x, y: r.y, speed: CHARACTER.walkSpeed, face: r.face, crouch: false };
        }
        return { mode: 'column', leader: lead, k, speed: run };
      }
      case 'stage': {
        const e = t.entry!;
        if (c === lead) return { mode: 'hold', face: faceTo(e.door), crouch: true };
        return { mode: 'column', leader: lead, k, speed: run };
      }
      case 'stack':
      case 'breach': {
        const e = t.entry!;
        if (inv) return { mode: 'go', x: t.stage!.x, y: t.stage!.y, speed: run, face: faceTo(e.door), crouch: true };
        if (c === lead) return t.phase === 'stack' ? { mode: 'go', x: e.out.x, y: e.out.y, speed: walkIn, face: faceTo(e.door), crouch: false } : { mode: 'hold', face: faceTo(e.door), crouch: false };
        return { mode: 'column', leader: lead, k, speed: walkIn };
      }
      case 'clear': {
        const plan = t.plan!;
        if (inv) return { mode: 'go', x: t.entry!.out.x, y: t.entry!.out.y, speed: run, face: faceTo(t.entry!.door), crouch: true };
        const r = plan.rooms[t.order[Math.min(t.idx, t.order.length - 1)]];
        // Зачищать нечего (в здании нет комнат с местами): держит вход, clearStep на следующем тике закончит операцию.
        if (!r) return { mode: 'hold', face: faceTo(t.entry!.door), crouch: false };
        if (t.sub === 'enter') {
          const into = this.entryInto(t, plan, r);
          if (c === lead) return { mode: 'go', x: into.x, y: into.y, speed: walkIn, face: Math.atan2(r.cy - into.y, r.cx - into.x), crouch: false };
          return { mode: 'column', leader: lead, k, speed: walkIn };
        }
        const spot = r.spots[k % r.spots.length];
        return { mode: 'go', x: spot.x, y: spot.y, speed: walkIn, face: Math.atan2(r.cy - spot.y, r.cx - spot.x) + (k % 2 ? 0.5 : -0.5), crouch: false };
      }
      case 'sweep': {
        // Следователь — на точке сбора; бойцы — цепью поперёк направления на врага, через spacing px.
        if (inv) return { mode: 'go', x: t.stage?.x ?? c.x, y: t.stage?.y ?? c.y, speed: run, face: op ? faceTo(op) : c.facing, crouch: true };
        const off = (k - (active.length - 1) / 2) * S.street.spacing;
        const ox = op ? op.x : lead.x;
        const oy = op ? op.y : lead.y;
        return { mode: 'engage', x: ox - Math.sin(t.axis) * off, y: oy + Math.cos(t.axis) * off, speed: walkIn, face: t.axis };
      }
      case 'done': {
        if (c === t.arresting) return null;
        const s = t.arresting;
        const taker = t.investigator && this.inTeam(t.investigator) ? t.investigator : lead;
        if (s && c === taker) return { mode: 'go', x: s.x, y: s.y, speed: walkIn, face: faceTo(s), crouch: false };
        return { mode: 'hold', face: op ? faceTo(op) : c.facing, crouch: false };
      }
      default:
        return null;
    }
  }

  // ───────────────────────────── для засевшего ─────────────────────────────

  /** Выход здания без поста (засевший может уйти через него): никто из ВС его не видит ближе escapeClear. */
  openExit(plan: BuildingPlan, self: Character): Exit | null {
    const H = RESPONSE.holdout;
    const map = this.ctx.map;
    for (const e of plan.exits) {
      let watched = false;
      for (const u of this.ctx.entities.near(e.out.x, e.out.y, H.escapeClear, near)) {
        if (u.faction === 'cp' && u.fit && lineOfSight(map, u.x, u.y, e.out.x, e.out.y)) {
          watched = true;
          break;
        }
      }
      if (!watched && Math.hypot(e.inside.x - self.x, e.inside.y - self.y) < 600) return e;
    }
    return null;
  }

  /**
   * Перевес ВС (RESPONSE.bolt): силовиков на ногах ближе r — не меньше ratio × засевших в этом доме (и min). Тогда
   * выход, где ВС меньше всего, и куда бежать (прочь от ВС). null — перевеса нет.
   */
  boltPlan(plan: BuildingPlan, self: Character): { exit: Exit; to: Vec2 } | null {
    const B = RESPONSE.bolt;
    let own = 0;
    for (const c of this.ctx.entities.list) if (c.alive && c.fit && c.brain instanceof HoldoutBrain && !c.brain.surrendered && c.brain.plan.id === plan.id) own++;
    let cops = 0;
    let cx = 0;
    let cy = 0;
    for (const u of this.ctx.entities.near(self.x, self.y, B.r, near)) {
      if ((u.faction !== 'cp' && u.faction !== 'ota') || !u.alive || !u.fit) continue;
      cops++;
      cx += u.x;
      cy += u.y;
    }
    if (cops < B.min || cops < B.ratio * Math.max(1, own)) return null;
    cx /= cops;
    cy /= cops;
    let best: Exit | null = null;
    let bs = Infinity;
    for (const e of plan.exits) {
      let n = 0;
      for (const u of this.ctx.entities.near(e.out.x, e.out.y, 220, near)) if ((u.faction === 'cp' || u.faction === 'ota') && u.alive && u.fit) n++;
      // Где меньше ВС; при равенстве — дальше от них.
      const s = n * 1000 - Math.hypot(e.out.x - cx, e.out.y - cy);
      if (s < bs) {
        bs = s;
        best = e;
      }
    }
    if (!best) return null;
    // Прочь от ВС: от их центра через выход, с наклоном наружу от двери.
    let dx = best.out.x - cx + best.nx * 120;
    let dy = best.out.y - cy + best.ny * 120;
    const d = Math.hypot(dx, dy) || 1;
    dx /= d;
    dy /= d;
    // Точка — на улице (не в чужом доме, куда может не быть пути): дальше, ближе, с поворотом.
    let to: Vec2 = { x: best.out.x + best.nx * 200, y: best.out.y + best.ny * 200 };
    search: for (const k of [1, 0.7, 0.45]) {
      for (const turn of [0, 0.5, -0.5, 1, -1]) {
        const ux = dx * Math.cos(turn) - dy * Math.sin(turn);
        const uy = dx * Math.sin(turn) + dy * Math.cos(turn);
        const a = this.ctx.nav.nearestWalkable(best.out.x + ux * B.run * k, best.out.y + uy * B.run * k, 4);
        if (a < 0) continue;
        const x = this.ctx.nav.worldX(a);
        const y = this.ctx.nav.worldY(a);
        if (this.buildingAt(x, y) >= 0 || !this.ctx.war.outdoors({ x, y } as Character)) continue;
        to = { x, y };
        break search;
      }
    }
    return { exit: best, to };
  }

  /** Прорвался из дома: бегом дальше, прочь от ВС (RESPONSE.bolt.away px) — дальше погоня, как обычно. */
  runOff(c: Character): void {
    const b = c.brain;
    if (!(b instanceof CitizenBrain)) return;
    let cx = 0;
    let cy = 0;
    let n = 0;
    for (const u of this.ctx.entities.near(c.x, c.y, RESPONSE.bolt.r * 1.5, near)) {
      if ((u.faction !== 'cp' && u.faction !== 'ota') || !u.alive) continue;
      cx += u.x;
      cy += u.y;
      n++;
    }
    let dx = n ? c.x - cx / n : Math.cos(c.facing);
    let dy = n ? c.y - cy / n : Math.sin(c.facing);
    const d = Math.hypot(dx, dy) || 1;
    dx /= d;
    dy /= d;
    const a = this.ctx.nav.nearestWalkable(c.x + dx * RESPONSE.bolt.away, c.y + dy * RESPONSE.bolt.away, 8);
    if (a >= 0) b.runTo({ x: this.ctx.nav.worldX(a), y: this.ctx.nav.worldY(a) });
  }

  /** Засевший прорывается из дома при перевесе ВС (HoldoutBrain): в эфир, сбежавший этот дом обходит. */
  bolt(c: Character, plan: BuildingPlan): void {
    this.stats.bolted++;
    this.bolted.set(c, { b: plan.id, until: this.ctx.combat.now + RESPONSE.bolt.hold });
    const op = this.opOf(c);
    const u = op?.posts.find((p) => p.unit?.alive)?.unit ?? null;
    if (u && op) this.ctx.radio?.opLine(u, this.siegeRng.pick(RESPONSE.lines.boltRadio).replace('{where}', op.where));
  }

  // ───────────────────────────── зона штурма: ленты ─────────────────────────────

  /** Ленты вокруг дома с засевшими: построить (или перестроить — засели в другом), натянуть, стеречь. */
  private cordonOp(op: Operation, plan: BuildingPlan | null): void {
    const want = !!plan && RESPONSE.tape.crew > 0 && !(op.raid && op.raid.phase === 'recon');
    // Тот же дом уже под лентой другой операции (засевшие одного дома в разных операциях) — одна зона на дом.
    const shared = !!plan && this.ops.some((o) => o !== op && !o.closed && o.cordon && o.cordon.building === plan.id);
    if (!want || !plan || shared) {
      if (op.cordon) this.dropCordon(op);
      return;
    }
    if (!op.cordon || op.cordon.building !== plan.id) {
      this.dropCordon(op);
      op.cordon = this.makeCordon(plan);
      this.stats.cordons++;
      const u = op.posts.find((p) => p.unit?.alive)?.unit ?? null;
      this.ctx.radio?.opNadzor(this.siegeRng.pick(RESPONSE.lines.tapeRadio).replace('{where}', op.where), u ? [u] : [], { x: op.x, y: op.y }, 2);
    }
    this.tapeCrew(op, op.cordon);
  }

  /** Зона: клетки улицы ближе tape.radius к выходам дома; ленты поперёк проходов; место у каждой изнутри. */
  private makeCordon(plan: BuildingPlan): OpCordon {
    const T = RESPONSE.tape;
    const { nav, map } = this.ctx;
    const ts = map.tileSize;
    const cx = plan.rooms.reduce((n, r) => n + r.cx, 0) / Math.max(1, plan.rooms.length);
    const cy = plan.rooms.reduce((n, r) => n + r.cy, 0) / Math.max(1, plan.rooms.length);
    const shape: CordonShape = { cells: new Set(), outside: [], edge: [], lines: [] };
    buildCordon(this.ctx, plan.exits.map((e) => e.out), T.radius, T, shape);
    let r = 0;
    const rows = new Map<number, CordonLine[]>();
    for (const l of shape.lines) {
      for (const p of l.pts) r = Math.max(r, Math.hypot(p.x - cx, p.y - cy));
      const row = rows.get(l.row);
      if (row) row.push(l);
      else rows.set(l.row, [l]);
    }
    const size = (l: CordonLine): number => Math.hypot(l.pts[1].x - l.pts[0].x, l.pts[1].y - l.pts[0].y);
    const lines: TapeLine[] = [...rows].map(([row, parts]) => {
      // Стоять — у самой длинной стороны.
      const [a, b] = parts.reduce((m, l) => (size(l) > size(m) ? l : m)).pts;
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      // Место у ленты — изнутри зоны, к дому.
      const d = Math.hypot(cx - mx, cy - my) || 1;
      const k = nav.nearestWalkable(mx + ((cx - mx) / d) * T.inset, my + ((cy - my) / d) * T.inset, 2);
      const at = k >= 0 && shape.cells.has(Math.floor(nav.worldY(k) / ts) * map.width + Math.floor(nav.worldX(k) / ts)) ? { x: nav.worldX(k), y: nav.worldY(k) } : { x: mx, y: my };
      return { row, parts, at, face: Math.atan2(my - cy, mx - cx), up: false };
    });
    const co: OpCordon = { building: plan.id, x: cx, y: cy, r: r + 24, closed: false, cells: shape.cells, outside: shape.outside, lines, crew: [], warnAt: -1e9 };
    // Предметы и ленты — по одному, руками (CordonCrew); под огнём — без тележки: стойки и лента.
    if (this.ctx.cordons.enabled) this.ctx.cordons.order('storm', co, shape.lines, { x: cx, y: cy }, shape.cells);
    return co;
  }

  /** Снять ленты: кто их держал — к своей службе. */
  private dropCordon(op: Operation): void {
    const co = op.cordon;
    if (!co) return;
    co.closed = true;
    this.ctx.cordons.strike(co, co.crew.map((m) => m.u), this.ctx.war.code === 'red');
    for (const m of co.crew) {
      const b = m.u.brain;
      if (b instanceof CpBrain && b.opPost === op.id) b.releaseOpPost();
    }
    op.cordon = null;
  }

  /** Ленты по очереди: у каждого из команды свои, ближайшая следующей; выбывшего — его ленты другим. */
  private tapeCrew(op: Operation, co: OpCordon): void {
    const T = RESPONSE.tape;
    for (let k = co.crew.length - 1; k >= 0; k--) {
      const m = co.crew[k];
      const b = m.u.brain;
      if (!m.u.alive || m.u.downed || !(b instanceof CpBrain) || b.opPost !== op.id) co.crew.splice(k, 1);
    }
    const pending = co.lines.filter((l) => !l.up && !co.crew.some((m) => m.cur === l || m.queue.includes(l)));
    if (pending.length) {
      // Сперва — тем из команды, кто уже освободился (стоит у своей последней ленты).
      const idle = co.crew.filter((m) => !m.cur && !m.queue.length);
      const fresh: TapeCrew[] = [];
      if (co.crew.length < T.crew) {
        // Следователь натягивает ленту, только если группе реагирования он уже не нужен (её следователь при ней).
        const spareInv = !!op.team?.investigator;
        const cands: { c: Character; s: number }[] = [];
        for (const c of this.ctx.entities.list) {
          if (!this.recruitable(c) || (c.rank === CP_UNIT.su1 && !spareInv)) continue;
          const d = Math.hypot(c.x - co.x, c.y - co.y);
          if (d < T.recruit) cands.push({ c, s: d - (c.rank === CP_UNIT.su1 ? 600 : 0) });
        }
        cands.sort((a, b) => a.s - b.s);
        for (const q of cands.slice(0, T.crew - co.crew.length)) fresh.push({ u: q.c, queue: [], cur: null });
      }
      const workers = [...idle, ...fresh];
      if (workers.length) {
        // Ленты по углу вокруг дома — кусками подряд; кусок — тому, кто ближе к его первой ленте.
        pending.sort((a, b) => Math.atan2(a.at.y - co.y, a.at.x - co.x) - Math.atan2(b.at.y - co.y, b.at.x - co.x));
        const n = workers.length;
        const left = [...workers];
        for (let i = 0; i < n; i++) {
          const chunk = pending.slice(Math.floor((i * pending.length) / n), Math.floor(((i + 1) * pending.length) / n));
          if (!chunk.length) continue;
          const w = left.reduce((a, q) => (Math.hypot(q.u.x - chunk[0].at.x, q.u.y - chunk[0].at.y) < Math.hypot(a.u.x - chunk[0].at.x, a.u.y - chunk[0].at.y) ? q : a));
          left.splice(left.indexOf(w), 1);
          w.queue.push(...chunk);
        }
        for (const w of fresh) if (w.queue.length) co.crew.push(w);
      }
    }
    const kit = this.ctx.cordons.enabled ? this.ctx.cordons.of(co) : null;
    for (const m of co.crew) {
      const near = m.cur && Math.hypot(m.u.x - m.cur.at.x, m.u.y - m.cur.at.y) < T.reach;
      // Дошёл до прохода — перекрывает его руками; отвлёкся на бой — вернётся и доделает.
      if (kit && m.cur && !m.cur.up && near) {
        const l = m.cur;
        const b = m.u.brain as CpBrain;
        if (!b.crew && b.fsm.current === 'guard') this.ctx.cordons.enlist(m.u, kit, new Set([l.row]), () => { l.up = true; });
      }
      if (m.cur && (kit ? m.cur.up : near)) {
        m.cur.up = true;
        this.stats.tapes++;
        if (this.siegeRng.chance(0.4)) m.u.say(this.siegeRng.pick(RESPONSE.lines.tape), this.ctx.law.now, 2);
        m.cur = null;
      }
      if (!m.cur && m.queue.length) {
        // Ближайшая из своих — следующей.
        let bi = 0;
        for (let i = 1; i < m.queue.length; i++) if (Math.hypot(m.queue[i].at.x - m.u.x, m.queue[i].at.y - m.u.y) < Math.hypot(m.queue[bi].at.x - m.u.x, m.queue[bi].at.y - m.u.y)) bi = i;
        m.cur = m.queue.splice(bi, 1)[0];
        const l = m.cur;
        (m.u.brain as CpBrain).assignOpPost(op.id, l.at, l.face, this.avoidOf(op));
      }
    }
  }

  /** Мирный для ленты: горожанин, ТС, поднадзорный (и игрок им) без ствола в руках, не враг, на свободе. */
  private civilian(c: Character): boolean {
    if (!c.alive || c.downed || c.hostile || c.law.phase !== 'none') return false;
    if (c.faction !== 'citizen' && c.faction !== 'cwu' && c.faction !== 'vort') return false;
    if (c.weapon && this.ctx.combat.maxRange(c) > 0) return false;
    return c.isPlayer || c.brain instanceof CitizenBrain;
  }

  private tileOf(x: number, y: number): number {
    const ts = this.ctx.map.tileSize;
    return Math.floor(y / ts) * this.ctx.map.width + Math.floor(x / ts);
  }

  /**
   * Для поиска пути мирного: клетки зон штурма с натянутой лентой (кроме той, где он уже стоит, — выйти может). undefined
   * — закрывать нечего.
   */
  cordonBlockerFor(c: Character): ((anchor: number) => boolean) | undefined {
    if (!this.enabled) return undefined;
    let zones: Set<number>[] | null = null;
    for (const op of this.ops) {
      const co = op.cordon;
      if (op.closed || !co || !co.lines.some((l) => l.up)) continue;
      if (!this.civilian(c) || co.cells.has(this.tileOf(c.x, c.y))) continue;
      (zones ??= []).push(co.cells);
    }
    if (!zones) return undefined;
    const nav = this.ctx.nav;
    const z = zones;
    return (n) => {
      const t = this.tileOf(nav.worldX(n), nav.worldY(n));
      for (const cells of z) if (cells.has(t)) return true;
      return false;
    };
  }

  /**
   * Каждый кадр: мирный перешёл натянутую ленту — назад (путь заново, в обход), стерегущий кричит «Назад!»; кто был внутри,
   * когда натянули, — уходит за ленту.
   */
  private guardCordons(): void {
    const T = RESPONSE.tape;
    const now = this.ctx.law.now;
    for (const op of this.ops) {
      const co = op.cordon;
      if (op.closed || !co || !co.lines.some((l) => l.up)) continue;
      for (const c of this.ctx.entities.near(co.x, co.y, co.r + 40, near)) {
        if (!this.civilian(c)) continue;
        const inside = co.cells.has(this.tileOf(c.x, c.y));
        const rec = this.tapeSeen.get(c);
        if (inside && rec && rec.op === op.id && !rec.inside) {
          // Перешёл ленту: какую — ближайшую к нему; натянута — назад.
          let best: TapeLine | null = null;
          let bd = Infinity;
          for (const l of co.lines) {
            for (const part of l.parts) {
              const d = segDist(c.x, c.y, part.pts);
              if (d >= bd) continue;
              bd = d;
              best = l;
            }
          }
          if (best?.up) {
            c.x = rec.x;
            c.y = rec.y;
            this.stats.turned++;
            if (c.brain instanceof CitizenBrain) c.brain.turnBack();
            if (c.isPlayer && now - this.tapeLogAt > T.warnEvery) {
              this.tapeLogAt = now;
              this.ctx.bus.emit('log', { text: RESPONSE.lines.tapeBlocked, kind: 'system' });
            }
            if (now - co.warnAt > T.warnEvery) {
              const g = co.crew.map((m) => m.u).find((u) => u.alive && Math.hypot(u.x - c.x, u.y - c.y) < 260) ?? null;
              if (g) {
                co.warnAt = now;
                g.say(this.siegeRng.pick(RESPONSE.lines.tapeWarn), now, 2);
              }
            }
            continue;
          }
        }
        let told = rec && rec.op === op.id ? rec.told : -1e9;
        // Внутри зоны — за ленту, к ближайшему месту снаружи (занят — напомнить позже: проверка, очередь кончится).
        if (inside && now - told > T.retell && !c.isPlayer && c.brain instanceof CitizenBrain && co.outside.length) {
          let p = co.outside[0];
          for (const q of co.outside) if (Math.hypot(q.x - c.x, q.y - c.y) < Math.hypot(p.x - c.x, p.y - c.y)) p = q;
          // На пару шагов дальше от дома: место «снаружи» — у самой ленты, а дойдя, встают чуть раньше.
          const d = Math.hypot(p.x - co.x, p.y - co.y) || 1;
          const a = this.ctx.nav.nearestWalkable(p.x + ((p.x - co.x) / d) * 40, p.y + ((p.y - co.y) / d) * 40, 2);
          if (a >= 0 && !co.cells.has(this.tileOf(this.ctx.nav.worldX(a), this.ctx.nav.worldY(a)))) p = { x: this.ctx.nav.worldX(a), y: this.ctx.nav.worldY(a) };
          if (c.brain.leaveArea(p)) this.stats.cleared++;
          told = now;
        }
        this.tapeSeen.set(c, { op: op.id, x: c.x, y: c.y, inside, told });
      }
    }
  }

  /** Зоны штурма для отрисовки (только натянутые ленты). */
  cordonViews(): { closed: boolean; x: number; y: number; r: number; lines: readonly CordonLine[] }[] {
    const out: { closed: boolean; x: number; y: number; r: number; lines: readonly CordonLine[] }[] = [];
    for (const op of this.ops) {
      const co = op.cordon;
      if (op.closed || !co) continue;
      const lines = co.lines.filter((l) => l.up).flatMap((l) => l.parts);
      if (lines.length) out.push({ closed: false, x: co.x, y: co.y, r: co.r, lines });
    }
    return out;
  }

  /** Зона штурма, где точка (тесты, подсказки). */
  cordonAt(x: number, y: number): OpCordon | null {
    const t = this.tileOf(x, y);
    for (const op of this.ops) if (!op.closed && op.cordon?.cells.has(t)) return op.cordon;
    return null;
  }

  /**
   * Возрождаться тут нельзя: здание под операцией ВС или операция на него кончилась меньше RESPONSE.respawnHold с назад
   * (иначе убитые бандиты снова появлялись в осаждённой общаге — штурм без конца).
   */
  holdsSpawn(x: number, y: number): boolean {
    if (!this.enabled) return false;
    const b = this.buildingAt(x, y);
    if (b < 0) return false;
    if (this.ops.some((o) => !o.closed && o.building?.id === b)) {
      this.stats.spawnHeld++;
      return true;
    }
    const t = this.cleared.get(b);
    if (t !== undefined && this.ctx.combat.now - t < RESPONSE.respawnHold) {
      this.stats.spawnHeld++;
      return true;
    }
    return false;
  }

  /** Засевший ушёл из здания (побег): операция снова на улице. */
  escaped(c: Character): void {
    const op = this.opOf(c);
    this.stats.escaped++;
    this.seen.set(c, { x: c.x, y: c.y, t: this.ctx.combat.now });
    if (op) {
      op.building = null;
      op.besieged = -1;
      const u = op.posts.find((p) => p.unit)?.unit ?? null;
      if (u) this.ctx.radio?.opLine(u, this.rng.pick(RESPONSE.lines.escape));
    }
  }
}

/** Расстояние от точки до ломаной. */
function segDist(x: number, y: number, pts: readonly Vec2[]): number {
  let best = Infinity;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1];
    const b = pts[k];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const L = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / L));
    best = Math.min(best, Math.hypot(a.x + dx * t - x, a.y + dy * t - y));
  }
  return pts.length === 1 ? Math.hypot(pts[0].x - x, pts[0].y - y) : best;
}

/** Протекторат (ВС, Легион, комендант) — не враг операции. */
function FACTIONS_AUTH(c: Character): boolean {
  return c.faction === 'cp' || c.faction === 'ota' || c.faction === 'admin';
}
