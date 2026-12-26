/** Описание системы — docs/city-life.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import type { Seat } from './Furnishings';
import { STREET } from '../config/street';
import { PLAZA_CROWD } from '../config/streetScenes';
import { T, SOLID } from '../world/tiles';
import { poiWorld } from './Population';
import { wallBy, type WallSide } from '../ai/leaning';

/** Бочка с огнём: где стоит и кто занял места вокруг. */
export interface Barrel {
  x: number;
  y: number;
  slots: Vec2[];
  taken: (Character | null)[];
}

/** Фонарь у стены проспекта: где столб (px мира) и куда смотрит (нормаль от стены к улице). */
export interface Lamp {
  x: number;
  y: number;
  nx: number;
  ny: number;
}

/** Скамейка у стены проспекта: два места (центры якорей), нормаль от стены, кто сидит. */
export interface Bench {
  x: number;
  y: number;
  nx: number;
  ny: number;
  seats: Vec2[];
  taken: (Character | null)[];
}

/** Стол для карт в общей комнате общежития: места вокруг и кто сел. */
export interface CardTable {
  x: number;
  y: number;
  seats: Vec2[];
  taken: (Character | null)[];
  /** Настоящие стулья у стола (systems/Furnishings.ts), по местам; нет — играют, где встали. */
  chairs?: Seat[];
}

const near: LeanSpot[] = [];
/** Место постоять у стены или у фонаря: якорь подхода, стена и точка вплотную к ней по длинной стороне, кто занял. */
export interface LeanSpot {
  anchor: number;
  x: number;
  y: number;
  side: WallSide;
  taken: Character | null;
}

/** Доска объявлений у стены улицы: где висит, нормаль от стены, где стоит читающий. */
export interface NoticeBoard {
  x: number;
  y: number;
  nx: number;
  ny: number;
  stand: Vec2;
}

/**
 * Уличная жизнь города: бочки с огнём во дворах (у них греются компании), «дома» — якоря в
 * подъездах и квартирах жилых кварталов, обращения Коменданта на площади по таймеру.
 * Сами занятия — состояния CitizenBrain (chat, barrel, home, listen).
 */
export class StreetLifeSystem {
  readonly barrels: Barrel[] = [];
  /** Фонари и скамейки главного проспекта. */
  readonly lamps: Lamp[] = [];
  readonly benches: Bench[] = [];
  /** Столы для карт в общежитиях и доски объявлений на улицах. */
  readonly tables: CardTable[] = [];
  readonly boards: NoticeBoard[] = [];
  /** Постоять у стены (часть мира lounge): выкл. — курят, где остановились, и у стен не стоят. */
  leaning = false;
  readonly leans: LeanSpot[] = [];
  /** Якоря в помещениях жилых кварталов (подъезды, квартиры). */
  readonly homes: number[] = [];
  /** Слушателей на площади — не больше PLAZA_CROWD.listeners (часть мира streetScenes): остальные слышат громкоговоритель на своей улице. */
  spread = false;
  readonly listeners = new Set<Character>();
  /** Идёт ли обращение и его номер (слушатель решает идти один раз на обращение). */
  broadcast = 0;
  broadcastUntil = 0;
  /** Где слушают: центр площади. */
  readonly plaza: Vec2 | null;
  /** Где слушают обращение Коменданта: перед трибуной (или центр площади). */
  readonly stage: Vec2 | null;
  private time = 0;
  private nextBroadcast: number = STREET.broadcast.first;
  /** Час прошлого тика (обращения по часам распорядка); -1 — ещё не было. */
  private lastHour = -1;
  private nextLine = 0;
  private line = 0;
  /** Сколько бесед и сборов у бочек было (для тестов и отладки). */
  readonly stats = { chats: 0, barrels: 0, homes: 0, listeners: 0, benches: 0, benchTalks: 0, family: 0, cards: 0, smokes: 0, notices: 0, lounges: 0 };

  constructor(private readonly ctx: AiContext) {
    this.plaza = poiWorld(ctx, 'plaza_center');
    // Слушатели обращения — перед трибуной (на площадях без трибуны — вокруг центра).
    const tr = ctx.map.poisOf('tribune')[0];
    const ts = ctx.map.tileSize;
    this.stage = tr ? { x: (tr.x + tr.w! / 2) * ts, y: (tr.face === 'S' ? tr.y + tr.h! + STREET.broadcast.stage : tr.y - STREET.broadcast.stage) * ts } : this.plaza;
    this.placeBarrels();
    this.placeAvenue();
    this.placeTables();
    this.placeLeans();
    const { map, nav } = ctx;
    for (const a of nav.walkable) {
      if (map.tileAt(nav.ax(a) + 1, nav.ay(a) + 1) !== T.INTERIOR) continue;
      if (map.zones[nav.zone[a]]?.kind === 'residential') this.homes.push(a);
    }
  }

  get now(): number {
    return this.time;
  }

  get broadcasting(): boolean {
    return this.time < this.broadcastUntil;
  }

  /**
   * Где постоять у стены: якоря на улице вплотную к стене дома (сверху или сбоку), не у дверей, не у постов КПП, не под доской и
   * не на скамейке; у фонаря с домом за спиной — по обе стороны столба. Без rng: на той же карте — те же места.
   */
  private placeLeans(): void {
    const L = STREET.lounge;
    const { map, nav } = this.ctx;
    const ts = map.tileSize;
    const gates = map.poisOf('gate_post').map((p) => ({ x: (p.x + 0.5) * ts, y: (p.y + 0.5) * ts }));
    const cells = new Map<number, LeanSpot[]>();
    const far = (list: readonly Vec2[], x: number, y: number, d: number): boolean => list.every((o) => Math.hypot(o.x - x, o.y - y) >= d);
    const free = (x: number, y: number): boolean => {
      const cx = Math.floor(x / 64);
      const cy = Math.floor(y / 64);
      for (let j = cy - 1; j <= cy + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) if (!far(cells.get(j * 4096 + i) ?? [], x, y, L.every)) return false;
      return true;
    };
    const add = (anchor: number, x: number, y: number, side: WallSide): void => {
      const s: LeanSpot = { anchor, x, y, side, taken: null };
      this.leans.push(s);
      const k = Math.floor(y / 64) * 4096 + Math.floor(x / 64);
      const list = cells.get(k);
      if (list) list.push(s);
      else cells.set(k, [s]);
    };
    const door = (ax: number, ay: number): boolean => {
      for (let y = ay - L.avoidDoor; y <= ay + 1 + L.avoidDoor; y++) for (let x = ax - L.avoidDoor; x <= ax + 1 + L.avoidDoor; x++) {
        const t = map.inBounds(x, y) ? map.tileAt(x, y) : T.FLOOR;
        if (t === T.DOOR || t === T.GATE || t === T.ARCH) return true;
      }
      return false;
    };
    const outside = (t: number): boolean => t === T.FLOOR || t === T.STREET || t === T.PLAZA || t === T.COURTYARD;
    const ok = (a: number): boolean => {
      const ax = nav.ax(a);
      const ay = nav.ay(a);
      const kind = map.zones[nav.zone[a]]?.kind;
      if (kind !== 'residential' && kind !== 'avenue' && kind !== 'plaza' && kind !== 'industrial') return false;
      return nav.cost[a] <= 1 && outside(map.tileAt(ax, ay)) && outside(map.tileAt(ax + 1, ay + 1)) && !door(ax, ay) && far(gates, nav.worldX(a), nav.worldY(a), L.avoidGate);
    };
    for (const l of this.lamps) {
      if (l.ny !== 1) continue;
      for (const d of [-L.lamp, L.lamp]) {
        const a = nav.nearestWalkable(l.x + d, l.y + ts, 1);
        const side = a >= 0 ? wallBy(map, nav.worldX(a), nav.worldY(a)) : null;
        if (side?.ny === 1 && ok(a) && far(this.benches, l.x + d, nav.worldY(a), L.clear)) add(a, l.x + d, nav.worldY(a), side);
      }
    }
    for (const a of nav.walkable) {
      const x = nav.worldX(a);
      const y = nav.worldY(a);
      const side = wallBy(map, x, y);
      if (!side || map.tileAt(side.nx ? (side.nx > 0 ? nav.ax(a) - 1 : nav.ax(a) + 2) : nav.ax(a), side.ny ? nav.ay(a) - 1 : nav.ay(a)) !== T.WALL) continue;
      if (!ok(a) || !free(x, y) || !far(this.benches, x, y, L.clear) || !far(this.boards, x, y, L.clear) || !far(this.barrels, x, y, L.clear)) continue;
      add(a, x, y, side);
    }
  }

  /** Есть ли ещё место у трибуны. */
  roomToListen(): boolean {
    if (!this.spread) return true;
    for (const c of this.listeners) if (!c.alive) this.listeners.delete(c);
    return this.listeners.size < PLAZA_CROWD.listeners;
  }

  /** Свободное место у стены рядом с c (занимает его); нет — null. */
  claimLean(c: Character): LeanSpot | null {
    const S = STREET.lounge.seek;
    const { nav, rng } = this.ctx;
    const level = nav.levelAt(c.x, c.y);
    near.length = 0;
    for (const s of this.leans) {
      const d = Math.abs(s.x - c.x) + Math.abs(s.y - c.y);
      if (d < S[0] || d > S[1] || (s.taken && s.taken !== c && s.taken.alive) || nav.level[s.anchor] !== level || !nav.isWalkable(nav.ax(s.anchor), nav.ay(s.anchor))) continue;
      near.push(s);
    }
    if (!near.length) return null;
    const s = rng.pick(near);
    s.taken = c;
    return s;
  }

  /** Бочки — во дворах-колодцах и на широких местах жилых кварталов, не ближе minSpacing друг к другу. */
  private placeBarrels(): void {
    const B = STREET.barrel;
    const { map, nav, rng } = this.ctx;
    const open = (a: number) => {
      let n = 0;
      const ax = nav.ax(a);
      const ay = nav.ay(a);
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (nav.isWalkable(ax + dx, ay + dy)) n++;
      return n;
    };
    const cands = nav.walkable.filter((a) => {
      const kind = map.zones[nav.zone[a]]?.kind;
      if (kind !== 'residential' && kind !== 'industrial') return false;
      const t = map.tileAt(nav.ax(a) + 1, nav.ay(a) + 1);
      return (t === T.COURTYARD || t === T.FLOOR || t === T.STREET) && open(a) >= B.minOpen;
    });
    rng.shuffle(cands);
    // Сначала дворы: там бочке место.
    cands.sort((a, b) => Number(map.tileAt(nav.ax(b) + 1, nav.ay(b) + 1) === T.COURTYARD) - Number(map.tileAt(nav.ax(a) + 1, nav.ay(a) + 1) === T.COURTYARD));
    for (const a of cands) {
      if (this.barrels.length >= B.count) break;
      const x = nav.worldX(a);
      const y = nav.worldY(a);
      if (this.barrels.some((b) => Math.hypot(b.x - x, b.y - y) < B.minSpacing)) continue;
      const slots: Vec2[] = [];
      for (let k = 0; k < B.slots; k++) {
        const ang = (k / B.slots) * Math.PI * 2 + rng.range(-0.2, 0.2);
        const s = nav.nearestWalkable(x + Math.cos(ang) * B.ringRadius, y + Math.sin(ang) * B.ringRadius, 1);
        if (s < 0) continue;
        const p = { x: nav.worldX(s), y: nav.worldY(s) };
        if (Math.hypot(p.x - x, p.y - y) < B.ringRadius * 0.6 || slots.some((q) => q.x === p.x && q.y === p.y)) continue;
        slots.push(p);
      }
      if (slots.length < 3) continue;
      this.barrels.push({ x, y, slots, taken: slots.map(() => null) });
    }
  }

  /**
   * Фонари и скамейки вдоль стен главного проспекта. Место — якорь 2×2 на плитке проспекта, за
   * которым (с одной стороны) сплошная стена; скамейка — два таких якоря подряд вдоль стены.
   * Раскладка детерминирована (без rng): одинакова при каждом запуске на той же карте.
   */
  private placeAvenue(): void {
    const A = STREET.avenue;
    const { map, nav } = this.ctx;
    const ts = map.tileSize;
    // Проспект и улицы-артерии (все зоны вида avenue).
    const streetZones = new Set(map.zones.filter((z) => z.kind === 'avenue').map((z) => z.id));
    if (!streetZones.size) return;
    const gates = map.poisOf('gate_post').map((p) => ({ x: (p.x + 0.5) * ts, y: (p.y + 0.5) * ts }));
    const street = (x: number, y: number) => map.tileAt(x, y) === T.STREET && streetZones.has(map.zoneGrid[y * map.width + x]);
    const solid = (x: number, y: number) => x < 0 || y < 0 || x >= map.width || y >= map.height || SOLID[map.tileAt(x, y)] === 1;
    const nearDoor = (ax: number, ay: number) => {
      for (let y = ay - A.avoidDoor; y <= ay + 1 + A.avoidDoor; y++) for (let x = ax - A.avoidDoor; x <= ax + 1 + A.avoidDoor; x++) if (map.tileAt(x, y) === T.DOOR) return true;
      return false;
    };
    // Стороны: нормаль от стены к улице.
    const sides = [
      { nx: 0, ny: 1, wall: (ax: number, ay: number) => solid(ax, ay - 1) && solid(ax + 1, ay - 1) },
      { nx: 0, ny: -1, wall: (ax: number, ay: number) => solid(ax, ay + 2) && solid(ax + 1, ay + 2) },
      { nx: 1, ny: 0, wall: (ax: number, ay: number) => solid(ax - 1, ay) && solid(ax - 1, ay + 1) },
      { nx: -1, ny: 0, wall: (ax: number, ay: number) => solid(ax + 2, ay) && solid(ax + 2, ay + 1) },
    ];
    const post = map.poisOf('entry_check')[0];
    interface Spot { ax: number; ay: number; x: number; y: number; nx: number; ny: number }
    const spots: Spot[] = [];
    const key = new Map<number, Spot>();
    for (const a of nav.walkable) {
      const ax = nav.ax(a);
      const ay = nav.ay(a);
      if (!street(ax, ay) || !street(ax + 1, ay) || !street(ax, ay + 1) || !street(ax + 1, ay + 1)) continue;
      const side = sides.find((sd) => sd.wall(ax, ay));
      if (!side || nearDoor(ax, ay)) continue;
      const x = nav.worldX(a);
      const y = nav.worldY(a);
      if (gates.some((g) => Math.hypot(g.x - x, g.y - y) < A.avoidGate)) continue;
      // Блок-пост въездного КПП: ни скамеек, ни досок за мешками.
      if (post && ax >= post.x - 2 && ay >= post.y && ax < post.x + post.w! + 2 && ay < post.y + post.h! + 2) continue;
      const sp = { ax, ay, x, y, nx: side.nx, ny: side.ny };
      spots.push(sp);
      key.set((ay * map.width + ax) * 4 + sides.indexOf(side), sp);
    }
    // Вдоль проспекта: сперва по одной оси, потом по другой.
    spots.sort((p, q) => p.ay - q.ay || p.ax - q.ax);
    const far = (list: readonly Vec2[], x: number, y: number, d: number) => list.every((o) => Math.hypot(o.x - x, o.y - y) >= d);
    // Фонарь — только у стены дома (не у ларька и не у клумбы: столб встал бы перед окошком).
    const house = (x: number, y: number) => {
      const t = map.tileAt(x, y);
      return t === T.WALL || t === T.METAL;
    };
    const backed = (sp: Spot) =>
      sp.ny > 0 ? house(sp.ax, sp.ay - 1) && house(sp.ax + 1, sp.ay - 1)
      : sp.ny < 0 ? house(sp.ax, sp.ay + 2) && house(sp.ax + 1, sp.ay + 2)
      : sp.nx > 0 ? house(sp.ax - 1, sp.ay) && house(sp.ax - 1, sp.ay + 1)
      : house(sp.ax + 2, sp.ay) && house(sp.ax + 2, sp.ay + 1);
    for (const sp of spots) {
      if (this.lamps.length >= A.lampMax) break;
      if (!backed(sp)) continue;
      // Столб — у самой стены, на середине якоря.
      const x = sp.x - sp.nx * (ts - 4);
      const y = sp.y - sp.ny * (ts - 4);
      if (far(this.lamps, x, y, A.lampEvery)) this.lamps.push({ x, y, nx: sp.nx, ny: sp.ny });
    }
    for (const sp of spots) {
      if (this.benches.length >= A.benchMax) break;
      // Второе место — через якорь вдоль стены (32 px): двое сидят рядом, не толкаясь.
      const tx = sp.ny !== 0 ? 2 : 0;
      const ty = sp.nx !== 0 ? 2 : 0;
      const side = sides.findIndex((sd) => sd.nx === sp.nx && sd.ny === sp.ny);
      const other = key.get(((sp.ay + ty) * map.width + sp.ax + tx) * 4 + side);
      if (!other) continue;
      // Перед скамейкой ещё 2 тайла улицы (ширина ≥ 4): сидящие не перекрывают проход.
      const front = (d: number) => {
        const fx = sp.nx > 0 ? sp.ax + 1 + d : sp.nx < 0 ? sp.ax - d : sp.ax;
        const fy = sp.ny > 0 ? sp.ay + 1 + d : sp.ny < 0 ? sp.ay - d : sp.ay;
        return street(fx, fy) && street(fx + Math.abs(sp.ny), fy + Math.abs(sp.nx));
      };
      if (!front(1) || !front(2)) continue;
      const x = (sp.x + other.x) / 2 - sp.nx * (ts - 6);
      const y = (sp.y + other.y) / 2 - sp.ny * (ts - 6);
      if (!far(this.benches, x, y, A.benchEvery) || !far(this.lamps, x, y, A.gap)) continue;
      this.benches.push({ x, y, nx: sp.nx, ny: sp.ny, seats: [{ x: sp.x, y: sp.y }, { x: other.x, y: other.y }], taken: [null, null] });
    }
    // Доски объявлений — на стенах улиц, между фонарями и скамейками.
    const N = STREET.notice;
    for (const sp of spots) {
      if (this.boards.length >= N.max) break;
      const x = sp.x - sp.nx * (ts - 3);
      const y = sp.y - sp.ny * (ts - 3);
      if (!far(this.boards.map((b) => ({ x: b.x, y: b.y })), x, y, N.every) || !far(this.lamps, x, y, A.gap) || !far(this.benches, x, y, A.gap)) continue;
      this.boards.push({ x, y, nx: sp.nx, ny: sp.ny, stand: { x: sp.x, y: sp.y } });
    }
  }

  /** Столы для карт: места вокруг каждого стола общей комнаты общежития. */
  private placeTables(): void {
    const C = STREET.cards;
    const { map, nav } = this.ctx;
    const ts = map.tileSize;
    for (const p of map.poisOf('dorm_table')) {
      const x = (p.x + (p.w ?? 1) / 2) * ts;
      const y = (p.y + (p.h ?? 1) / 2) * ts;
      const seats: Vec2[] = [];
      for (let k = 0; k < C.seats; k++) {
        const ang = (k / C.seats) * Math.PI * 2;
        const a = nav.nearestWalkable(x + Math.cos(ang) * C.radius, y + Math.sin(ang) * C.radius, 1);
        if (a < 0) continue;
        const s = { x: nav.worldX(a), y: nav.worldY(a) };
        if (!seats.some((o) => o.x === s.x && o.y === s.y)) seats.push(s);
      }
      if (seats.length >= 2) this.tables.push({ x, y, seats, taken: seats.map(() => null) });
    }
  }

  /** Сесть за карты: ближайший стол со свободным местом (где уже играют — привлекательнее). */
  takeTableSeat(c: Character): { table: CardTable; seat: number } | null {
    const C = STREET.cards;
    let best: CardTable | null = null;
    let bestScore = Infinity;
    for (const t of this.tables) {
      const d = Math.hypot(t.x - c.x, t.y - c.y);
      const busy = t.taken.filter((o) => o && o.alive).length;
      if (d > C.seek || busy >= t.seats.length) continue;
      const score = d - busy * 300;
      if (score < bestScore) {
        bestScore = score;
        best = t;
      }
    }
    if (!best) return null;
    const seat = best.taken.findIndex((o) => !o || !o.alive);
    best.taken[seat] = c;
    this.stats.cards++;
    return { table: best, seat };
  }

  releaseTableSeat(c: Character): void {
    for (const t of this.tables) t.taken.forEach((o, k) => o === c && (t.taken[k] = null));
  }

  /** Ближайшая доска объявлений в пределах seek или null. */
  boardNear(c: Character): NoticeBoard | null {
    let best: NoticeBoard | null = null;
    let bestD: number = STREET.notice.seek;
    for (const b of this.boards) {
      const d = Math.hypot(b.stand.x - c.x, b.stand.y - c.y);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    return best;
  }

  /** Сесть на скамейку: ближайшая со свободным местом (где уже сидят — привлекательнее). */
  takeBenchSeat(c: Character): { bench: Bench; seat: number } | null {
    const B = STREET.bench;
    let best: Bench | null = null;
    let bestScore = Infinity;
    for (const b of this.benches) {
      const d = Math.hypot(b.x - c.x, b.y - c.y);
      if (d > B.seek) continue;
      const free = b.taken.filter((t) => !t || !t.alive).length;
      if (!free) continue;
      const score = d - (free === 1 ? B.company : 0);
      if (score < bestScore) {
        bestScore = score;
        best = b;
      }
    }
    if (!best) return null;
    const seat = best.taken.findIndex((t) => !t || !t.alive);
    best.taken[seat] = c;
    this.stats.benches++;
    return { bench: best, seat };
  }

  releaseBenchSeat(c: Character): void {
    for (const b of this.benches) b.taken.forEach((t, k) => t === c && (b.taken[k] = null));
  }

  /** Занять место у ближайшей бочки со свободным местом (в пределах seek). */
  takeBarrelSlot(c: Character): { barrel: Barrel; slot: number } | null {
    let best: Barrel | null = null;
    let bestD: number = STREET.barrel.seek;
    for (const b of this.barrels) {
      const d = Math.hypot(b.x - c.x, b.y - c.y);
      if (d < bestD && b.taken.some((t) => !t || !t.alive)) {
        best = b;
        bestD = d;
      }
    }
    if (!best) return null;
    const slot = best.taken.findIndex((t) => !t || !t.alive);
    best.taken[slot] = c;
    this.stats.barrels++;
    return { barrel: best, slot };
  }

  releaseBarrelSlot(c: Character): void {
    for (const b of this.barrels) b.taken.forEach((t, k) => t === c && (b.taken[k] = null));
  }

  /** Дом поблизости (якорь в помещении жилого квартала) или -1. */
  homeNear(c: Character): number {
    const { nav, rng } = this.ctx;
    const r = STREET.home.seek * nav.map.tileSize;
    for (let k = 0; k < 12 && this.homes.length; k++) {
      const a = this.homes[Math.floor(rng.next() * this.homes.length)];
      if (Math.hypot(nav.worldX(a) - c.x, nav.worldY(a) - c.y) < r) {
        this.stats.homes++;
        return a;
      }
    }
    return -1;
  }

  update(dt: number): void {
    this.time += dt;
    const B = STREET.broadcast;
    const ctx = this.ctx;
    // Во время красного кода обращений нет (комендантский час, свои объявления).
    if (!this.plaza || ctx.war.curfew) return;
    const R = ctx.routine;
    let due = false;
    if (R?.enabled) {
      // По часам: час перешёл через один из B.hours (через полночь — тоже).
      const h = R.hour();
      const prev = this.lastHour;
      this.lastHour = h;
      due = prev >= 0 && B.hours.some((x) => (h >= prev ? prev < x && x <= h : prev < x || x <= h));
    } else due = this.time >= this.nextBroadcast;
    if (due) {
      this.nextBroadcast = this.time + B.every;
      this.broadcast++;
      this.broadcastUntil = this.time + B.duration;
      this.nextLine = this.time;
      ctx.bus.emit('announce', { text: 'Обращение Коменданта · площадь' });
    }
    if (this.broadcasting && this.time >= this.nextLine) {
      this.nextLine = this.time + B.lineEvery;
      const lines = STREET.broadcastLines;
      ctx.bus.emit('log', { text: lines[this.line++ % lines.length], kind: 'world' });
    }
  }
}
