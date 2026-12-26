/** Описание системы — docs/city-life.md («Мебель»). */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import { hash01 } from '../core/rng';
import { Inventory } from '../entities/Inventory';
import { ECONOMY } from '../config/economy';
import { ARBAT } from '../config/arbat';
import { FURN, FURN_USE, type FurnDef } from '../config/homeFurniture';
import { HOMELESS_PLAYER, type HomeGood } from '../config/homeMarket';
import type { Poi } from '../world/GameMap';
import { fitPiece, type FurnSpot } from '../world/generator/furnishing';
import { ITEMS, type ItemId } from '../config/items';
import { RELATIONS } from '../config/relations';
import { lineOfSight } from '../world/visibility';
import { T } from '../world/tiles';
import { placeOf } from '../world/interior/place';

type Face = 'N' | 'S' | 'E' | 'W';
const ANGLE: Record<Face, number> = { E: 0, S: Math.PI / 2, W: Math.PI, N: -Math.PI / 2 };

/** Место на мебели: сидеть (стул, диван) или лежать (кровать, ванна). */
export interface Seat {
  item: Furnish;
  x: number;
  y: number;
  /** Куда смотрит сидящий. */
  angle: number;
  /** Кровать под лежащим (центр и размер, px; head — где подушка); null — здесь сидят. */
  lie: Character['sleepAt'];
  user: Character | null;
  /** Откуда садятся и куда встают (undefined — ещё не искали, null — не подойти). */
  stand?: Vec2 | null;
}

/** Вещь обстановки (POI furn). */
export interface Furnish {
  id: number;
  kind: string;
  def: FurnDef;
  /** Клетки. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Центр, px. */
  cx: number;
  cy: number;
  face: Face;
  /** Чьё: жилище (Housing) или -1 — общее (кухня коммуналки, подъезд, подсобка лавки). */
  home: number;
  building: number;
  seats: Seat[];
  /** Вещи внутри; null — ещё не открывали. */
  store: Inventory | null;
  /** Открывал игрок: чужой ящик второй раз обшаривать не надо; такие и сохраняются. */
  touched?: boolean;
  /** Приёмник, телевизор, торшер — включён. */
  on: boolean;
  /** Кто занят у вещи (плита, раковина, унитаз). */
  user: Character | null;
  stand?: Vec2 | null;
  /** Не работает, пока не починят (systems/HomeCare). */
  broken: boolean;
  /** Купленное хозяевами (systems/HomeMarket): что это, чьё (Households.unitOf) и сколько отслужило (0..1). */
  good: HomeGood | null;
  owner: number;
  worn: number;
  /** Вынесли или выбросили: в списке остаётся дыра — номера вещей карты постоянны. */
  gone: boolean;
  /** Точка карты; null — вещь без клеток (подстилка и узелок бездомного игрока). */
  poi: Poi | null;
}

/** Что вышло из E игрока у мебели: строка в журнал и дело с выдержкой (PlayerController). */
export interface FurnAct {
  text?: string;
  task?: { item: Furnish; act: 'rummage' | 'cook' | 'wash' | 'bathe' | 'toilet' | 'read' | 'eat' | 'play' | 'mend' | 'laundry'; time: number };
  /** Открыть инвентарь: ящик рядом — в колонке «Рядом». */
  open?: boolean;
}

/** Открытые ящики в сохранении: номер вещи и что внутри. */
export type FurnSave = [item: number, slots: [ItemId, number][]][];

/** Ячейка сетки поиска, клетки. */
const CELL = 8;
const U = FURN_USE;
const L = FURN_USE.text;
const cap = (s: string): string => s[0].toUpperCase() + s.slice(1);

/**
 * Мебель домов, которой пользуются: стулья и диваны — сидеть, кровати — спать, плита — готовить, раковина и ванна — мыться,
 * шкафы и ящики — хранить, приёмник и торшер — включать. Стоит она на клетках карты (generator/furnishing.ts): её обходят,
 * за ней прячутся. Сидящий и спящий прижат к месту на мебели (Character.perch, entities/physics.ts) и сам встаёт рядом, как
 * только пошёл. Одни и те же места — у игрока (E) и у жителей (ai/brains/homeLife.ts). Без мебели на карте (тесный город)
 * молчит. Случайность мира не трогает: начинка ящиков — по хэшу карты.
 */
export class Furnishings {
  readonly items: Furnish[] = [];
  readonly stats = { sat: 0, slept: 0, cooked: 0, meals: 0, washed: 0, opened: 0, stolen: 0, npc: 0 };
  /** Открытый игроком ящик — раздел «Рядом» (systems/GroundItems.ts). */
  open: Furnish | null = null;
  private readonly cells = new Map<number, Furnish[]>();
  private readonly byHome = new Map<number, Furnish[]>();
  /** Общая мебель здания: кухня и санузел коммуналки, подъезд, общие комнаты общежития. */
  private readonly common = new Map<number, Furnish[]>();
  private readonly buildingOf: Int32Array;
  private readonly occupied: Seat[] = [];
  /** Включённое: приёмники говорят, торшеры светят (world/Lighting.ts). */
  readonly lit: Furnish[] = [];
  private readonly nextLine = new Map<Furnish, number>();

  constructor(private readonly ctx: AiContext) {
    const { map, housing } = ctx;
    const w = map.width;
    const pois = map.poisOf('furn');
    this.buildingOf = new Int32Array(pois.length ? w * map.height : 0).fill(-1);
    if (!pois.length) return;
    this.findBuildings();
    const homeAt = new Int32Array(w * map.height).fill(-1);
    housing.dwellings.forEach((d, k) => {
      for (let y = d.room.y; y < d.room.y + d.room.h; y++) for (let x = d.room.x; x < d.room.x + d.room.w; x++) homeAt[y * w + x] = k;
    });
    for (const p of pois) {
      const def = FURN[p.sub ?? ''];
      const i = p.y * w + p.x;
      if (def) this.add(p, p.sub!, def, homeAt[i], this.buildingOf[i], p);
    }
    this.seatTables();
  }

  private add(p: { x: number; y: number; w?: number; h?: number; face?: Face }, kind: string, def: FurnDef, home: number, building: number, poi: Poi | null): Furnish {
    const ts = this.ctx.map.tileSize;
    const o: Furnish = {
      id: this.items.length, kind, def, x: p.x, y: p.y, w: p.w ?? 1, h: p.h ?? 1, cx: (p.x + (p.w ?? 1) / 2) * ts, cy: (p.y + (p.h ?? 1) / 2) * ts,
      face: p.face ?? 'S', home, building, seats: [], store: null, on: false, user: null, broken: false, good: null, owner: -1, worn: 0, gone: false, poi,
    };
    this.items.push(o);
    if (poi) this.addSeats(o);
    this.cellsOf(o, (k) => push(this.cells, k, o));
    if (o.home >= 0) push(this.byHome, o.home, o);
    else if (poi) push(this.common, o.building, o);
    return o;
  }

  private cellsOf(o: Furnish, fn: (key: number) => void): void {
    for (let y = Math.floor(o.y / CELL); y <= Math.floor((o.y + o.h - 0.01) / CELL); y++) {
      for (let x = Math.floor(o.x / CELL); x <= Math.floor((o.x + o.w - 0.01) / CELL); x++) fn(y * 4096 + x);
    }
  }

  // ——— Внести и вынести (systems/HomeMarket) ———

  /** Комнаты жилища с назначением; нет комнат на карте (общежитие, студия) — оно целиком. */
  private roomsOf(home: number): { x: number; y: number; w: number; h: number; kind: string }[] {
    const d = this.ctx.housing.dwellings[home].room;
    const list = this.ctx.map.poisOf('room').filter((p) => p.x >= d.x && p.y >= d.y && p.x < d.x + d.w && p.y < d.y + d.h);
    return list.length ? list.map((p) => ({ x: p.x, y: p.y, w: p.w ?? 1, h: p.h ?? 1, kind: p.sub ?? '' })) : [{ ...d, kind: 'room' }];
  }

  /** Где в жилище встанет вещь kind, никому не мешая: сперва комнаты rooms по порядку, потом любая; null — негде. */
  spotFor(home: number, kind: string, rooms: readonly string[]): FurnSpot | null {
    const { map } = this.ctx;
    const rank = (k: string) => (rooms.includes(k) ? rooms.indexOf(k) : 50);
    for (const r of this.roomsOf(home).sort((a, b) => rank(a.kind) - rank(b.kind))) {
      const here = this.itemsOf(home).filter((o) => o.x >= r.x && o.y >= r.y && o.x < r.x + r.w && o.y < r.y + r.h);
      const s = fitPiece(map.tiles, map.width, r, kind, here, map.seed + this.items.length);
      if (s) return s;
    }
    return null;
  }

  /** Поставить вещь в жилище: клетки под твёрдой заняты, её обходят и рисуют. null — на месте кто-то стоит. */
  place(home: number, kind: string, s: FurnSpot): Furnish | null {
    const { map, nav, entities, housing } = this.ctx;
    const ts = map.tileSize;
    const def = FURN[kind];
    const cx = (s.x + s.w / 2) * ts;
    const cy = (s.y + s.h / 2) * ts;
    if (!def.soft && entities.near(cx, cy, 70, []).some((c) => c.alive && Math.abs(c.x - cx) < (s.w * ts) / 2 + 14 && Math.abs(c.y - cy) < (s.h * ts) / 2 + 14)) return null;
    const poi: Poi = { type: 'furn', x: s.x, y: s.y, w: s.w, h: s.h, sub: kind, face: s.face };
    map.addPoi(poi);
    if (!def.soft) for (let y = s.y; y < s.y + s.h; y++) for (let x = s.x; x < s.x + s.w; x++) map.tiles[y * map.width + x] = T.BARRIER;
    nav.refresh(s.x, s.y, s.x + s.w - 1, s.y + s.h - 1);
    const o = this.add(poi, kind, def, home, this.buildingOf[s.y * map.width + s.x], poi);
    // Новая вещь пуста: начинка по хэшу карты — только у прежней мебели.
    if (def.slots) o.store = new Inventory(def.slots);
    if (def.use === 'sleep') housing.dwellings[home].places += o.seats.length;
    this.rearranged(o);
    return o;
  }

  /** Вынести вещь: место свободно, что в ней лежало — забирает вызвавший (store). */
  remove(o: Furnish): void {
    if (o.gone) return;
    const { map, nav, housing } = this.ctx;
    for (const s of o.seats) if (s.user) this.leave(s.user);
    this.toggle(o, false);
    if (this.open === o) this.open = null;
    o.gone = true;
    o.user = null;
    this.cellsOf(o, (k) => drop(this.cells, k, o));
    drop(this.byHome, o.home, o);
    if (!o.poi) return;
    map.removePoi(o.poi);
    if (!o.def.soft) for (let y = o.y; y < o.y + o.h; y++) for (let x = o.x; x < o.x + o.w; x++) map.tiles[y * map.width + x] = T.INTERIOR;
    nav.refresh(o.x, o.y, o.x + o.w - 1, o.y + o.h - 1);
    if (o.def.use === 'sleep' && o.home >= 0) housing.dwellings[o.home].places -= o.seats.length;
    this.rearranged(o);
  }

  /** Обстановка изменилась: места, где стоят и садятся, — заново, картинку дома — перерисовать (Game). */
  private rearranged(o: Furnish): void {
    if (o.home >= 0) {
      this.ctx.housing.resettle(o.home);
      for (const q of this.ofHome(o.home)) {
        q.stand = undefined;
        for (const s of q.seats) s.stand = undefined;
      }
    }
    this.ctx.bus.emit('furnished', { x: o.x, y: o.y, w: o.w, h: o.h });
  }

  /** Вещь без клеток карты: подстилка (lie — где лежат) или узелок бездомного игрока. */
  rough(at: { x: number; y: number; w: number; h: number }, def: FurnDef, kind: string, lie: Character['sleepAt'], store: Inventory | null): Furnish {
    const ts = this.ctx.map.tileSize;
    const o = this.add({ x: at.x / ts, y: at.y / ts, w: at.w / ts, h: at.h / ts }, kind, def, -1, -1, null);
    o.store = store;
    if (lie) o.seats.push({ item: o, x: lie.x, y: lie.y, angle: 0, lie, user: null });
    return o;
  }

  /** Столы для карт общих комнат (StreetLife): садятся на их настоящие стулья. */
  private seatTables(): void {
    for (const t of this.ctx.street?.tables ?? []) {
      const o = this.near(t.x, t.y, 2).find((q) => q.def.use === 'eat');
      if (!o) continue;
      t.chairs = this.chairsAt(o).filter((s) => this.standOf(s));
      t.seats = t.chairs.map((s) => s.stand!);
      t.taken = t.chairs.map(() => null);
    }
  }

  /** Места за столом o. */
  chairsAt(o: Furnish): Seat[] {
    return this.near(o.cx, o.cy, 34).filter((q) => q.def.use === 'sit').flatMap((q) => q.seats).filter((s) => this.tableOf(s) === o);
  }

  get present(): boolean {
    return this.items.length > 0;
  }

  /** Здания: связный пол с дверями и мебелью. */
  private findBuildings(): void {
    const { tiles, width: w, height: h } = this.ctx.map;
    const inside = (t: number) => t === T.INTERIOR || t === T.DOOR || t === T.BARRIER;
    const stack: number[] = [];
    let n = 0;
    for (let s = 0; s < w * h; s++) {
      if (tiles[s] !== T.INTERIOR || this.buildingOf[s] >= 0) continue;
      this.buildingOf[s] = n;
      stack.push(s);
      while (stack.length) {
        const i = stack.pop()!;
        const x = i % w;
        for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
          if (j < 0 || j >= w * h || this.buildingOf[j] >= 0 || !inside(tiles[j])) continue;
          this.buildingOf[j] = n;
          stack.push(j);
        }
      }
      n++;
    }
  }

  /** Места на вещи: у дивана и лавки — по клетке на каждого, у кровати — по ширине спящего. */
  private addSeats(o: Furnish): void {
    const ts = this.ctx.map.tileSize;
    const angle = ANGLE[o.face];
    const along = o.face === 'N' || o.face === 'S';
    // Сидят и лежат там, где вещь нарисована (у стены она сдвинута вплотную к ней).
    const at = placeOf({ ...o, sub: o.kind }, (x, y) => this.ctx.map.tileAt(x, y) === T.WALL, ts);
    if (o.def.use === 'sit' || o.kind === 'toilet') {
      const n = along ? o.w : o.h;
      const deep = o.face === 'S' ? U.sitUp : 0;
      for (let k = 0; k < n; k++) o.seats.push({ item: o, x: at.x + (along ? (k + 0.5) / n : 0.5) * at.w, y: at.y + (along ? 0.5 : (k + 0.5) / n) * at.h - deep, angle, lie: null, user: null });
    } else if (o.def.use === 'sleep' || o.kind === 'tub') {
      const n = o.kind === 'bed2' ? 2 : 1;
      const head = o.kind === 'tub' ? undefined : ({ N: 'S', S: 'N', E: 'W', W: 'E' } as const)[o.face];
      for (let k = 0; k < n; k++) {
        const w = at.w / (along ? n : 1);
        const h = at.h / (along ? 1 : n);
        const x = at.x + (along ? w * k : 0) + w / 2;
        const y = at.y + (along ? 0 : h * k) + h / 2;
        o.seats.push({ item: o, x, y, angle, lie: { x, y, w, h, head }, user: null });
      }
    }
  }

  // ——— Где что ———

  /** Мебель жилища d: своя и общая того же здания (кухня и ванная коммуналки, общая комната общежития). */
  /** Мебель самого жилища (без общей по зданию). */
  itemsOf(d: number): readonly Furnish[] {
    return this.byHome.get(d) ?? [];
  }

  /** Номер здания в точке мира, -1 — улица. */
  buildingAt(p: Vec2): number {
    const ts = this.ctx.map.tileSize;
    return this.buildingOf[Math.floor(p.y / ts) * this.ctx.map.width + Math.floor(p.x / ts)] ?? -1;
  }

  *ofHome(d: number): Iterable<Furnish> {
    const own = this.byHome.get(d) ?? [];
    yield* own;
    const r = this.ctx.housing.dwellings[d]?.room;
    if (r) yield* this.common.get(this.buildingOf[r.y * this.ctx.map.width + r.x]) ?? this.common.get(own[0]?.building ?? -2) ?? [];
  }

  /** В одном ли здании две точки. */
  sameBuilding(a: Vec2, b: Vec2): boolean {
    const { map } = this.ctx;
    const at = (p: Vec2) => this.buildingOf[Math.floor(p.y / map.tileSize) * map.width + Math.floor(p.x / map.tileSize)] ?? -1;
    return at(a) >= 0 && at(a) === at(b);
  }

  /** Место жильца c для сна: у каждого в семье своё; занято — свободное, нет — null. */
  bedFor(c: Character): Seat | null {
    const beds = (this.byHome.get(c.home) ?? []).filter((o) => o.def.use === 'sleep').flatMap((o) => o.seats);
    if (!beds.length) return null;
    const kin = this.ctx.entities.list.filter((o) => o.home === c.home && o.alive).sort((a, b) => a.pid - b.pid);
    const mine = beds[Math.max(0, kin.indexOf(c)) % beds.length];
    if ((!mine.user || mine.user === c) && this.standOf(mine)) return mine;
    return beds.find((s) => !s.user && this.standOf(s)) ?? null;
  }

  /** Клетка перед вещью или рядом с местом, где может встать пешка: ближняя, без стены между ними. */
  standOf(q: Seat | Furnish): Vec2 | null {
    if (q.stand !== undefined) return q.stand;
    const { map, nav } = this.ctx;
    const ts = map.tileSize;
    const seat = 'item' in q;
    const o = seat ? q.item : q;
    const px = seat ? q.x : o.cx;
    const py = seat ? q.y : o.cy;
    // Перед лицом вещи — лучше, чем сбоку.
    const a = ANGLE[o.face];
    const fx = px + Math.cos(a) * ts * 1.5;
    const fy = py + Math.sin(a) * ts * 1.5;
    let best: Vec2 | null = null;
    let bestD = Infinity;
    for (let ay = Math.floor(o.y) - 3; ay <= o.y + o.h + 1; ay++) {
      for (let ax = Math.floor(o.x) - 3; ax <= o.x + o.w + 1; ax++) {
        if (!nav.isWalkable(ax, ay)) continue;
        const x = (ax + 1) * ts;
        const y = (ay + 1) * ts;
        const d = Math.hypot(x - fx, y - fy) + Math.hypot(x - px, y - py) * 0.6;
        if (d >= bestD || this.edge(o, x, y) > ts * 1.3 || !lineOfSight(map, x, y, px, py)) continue;
        bestD = d;
        best = { x, y };
      }
    }
    q.stand = best;
    return best;
  }

  /** От точки до края вещи, px. */
  private edge(o: Furnish, x: number, y: number): number {
    const ts = this.ctx.map.tileSize;
    return Math.hypot(Math.max(o.x * ts - x, 0, x - (o.x + o.w) * ts), Math.max(o.y * ts - y, 0, y - (o.y + o.h) * ts));
  }

  /** Вещи не дальше r px от точки. */
  near(x: number, y: number, r: number): Furnish[] {
    const s = this.ctx.map.tileSize * CELL;
    const out: Furnish[] = [];
    for (let cy = Math.floor((y - r) / s); cy <= Math.floor((y + r) / s); cy++) {
      for (let cx = Math.floor((x - r) / s); cx <= Math.floor((x + r) / s); cx++) {
        for (const o of this.cells.get(cy * 4096 + cx) ?? []) if (!out.includes(o) && this.edge(o, x, y) <= r) out.push(o);
      }
    }
    return out;
  }

  /** Стол, за которым стоит стул seat (стул смотрит на него), или null. */
  tableOf(seat: Seat): Furnish | null {
    // Клетка перед сиденьем — от середины своей клетки, а не от сдвинутого к стене рисунка.
    const x = (Math.floor(seat.x / this.ctx.map.tileSize) + 0.5) * this.ctx.map.tileSize + Math.cos(seat.angle) * 14;
    const y = (seat.item.face === 'N' || seat.item.face === 'S' ? seat.item.cy : seat.y) + Math.sin(seat.angle) * 14;
    return this.near(x, y, 2).find((o) => o.def.use === 'eat' || o.kind === 'desk') ?? null;
  }

  // ——— Сесть, лечь, встать ———

  /** Сесть или лечь на место: пешка прижата к нему, пока не пойдёт. false — занято или не подойти. */
  take(c: Character, s: Seat, how: 'sit' | 'eat' | 'cards' | 'sleep' | 'lie' = 'sit'): boolean {
    if (s.user && s.user !== c && s.user.alive && s.user.perch) return false;
    const stand = this.standOf(s);
    if (!stand) return false;
    if (c.perch) this.leave(c);
    s.user = c;
    if (!this.occupied.includes(s)) this.occupied.push(s);
    c.perch = { x: s.x, y: s.y, sx: stand.x, sy: stand.y, angle: s.angle, out: false };
    c.vx = c.vy = c.wantX = c.wantY = 0;
    c.facing = s.angle;
    c.crouch = false;
    if (how === 'sleep') {
      c.asleep = true;
      c.sleepAt = s.lie;
      this.stats.slept++;
    } else if (how !== 'lie') {
      c.seated = how;
      this.stats.sat++;
    }
    if (!c.isPlayer) this.stats.npc++;
    return true;
  }

  /** Встать: место свободно, пешка отходит на клетку рядом (entities/physics.ts). */
  leave(c: Character): void {
    for (let k = this.occupied.length - 1; k >= 0; k--) {
      if (this.occupied[k].user !== c) continue;
      this.occupied[k].user = null;
      this.occupied.splice(k, 1);
    }
    if (c.perch) c.perch.out = true;
    c.seated = '';
    c.asleep = false;
    c.sleepAt = null;
  }

  /** Сидит или лежит на мебели сейчас (не встаёт и не унесли). */
  on(c: Character): boolean {
    const q = c.perch;
    return !!q && !q.out && Math.hypot(q.x - c.x, q.y - c.y) < U.perch.lost;
  }

  /** Место, на котором c сидит или лежит. */
  seatOf(c: Character): Seat | null {
    return this.occupied.find((s) => s.user === c) ?? null;
  }

  update(dt: number): void {
    if (!this.present) return;
    const { ctx } = this;
    for (let k = this.occupied.length - 1; k >= 0; k--) {
      const c = this.occupied[k].user;
      // Встал сам (пошёл, ранен, увели) — место свободно.
      if (c?.alive && !c.downed && c.perch && !c.perch.out) continue;
      if (c) this.leave(c);
      else this.occupied.splice(k, 1);
    }
    for (const o of this.lit) this.talkRadio(o);
    const p = ctx.player;
    if (!p) return;
    if (this.open && (!p.alive || p.downed || this.edge(this.open, p.x, p.y) > U.reach + 14)) this.open = null;
    if (p.alive && this.on(p)) this.rest(p, dt);
  }

  /** Отдых игрока: здоровье, хмель; во сне — быстрее, будят выстрелы. */
  private rest(p: Character, dt: number): void {
    const R = U.rest;
    const [heal, top] = p.asleep ? [R.sleep, R.sleepCap] : [R.sit, R.sitCap];
    // На подстилке во дворе — хуже, в уютном доме — лучше (systems/HomeCare).
    const rough = this.seatOf(p)?.item.kind === 'nook';
    const cap = rough ? HOMELESS_PLAYER.cap : top;
    const mul = rough ? HOMELESS_PLAYER.slow : this.ctx.homeCare?.restMul(p) ?? 1;
    if (p.health < p.maxHealth * cap) p.health = Math.min(p.maxHealth * cap, p.health + heal * mul * dt);
    if (p.drunk > 0) p.drunk = Math.max(0, p.drunk - R.sober * dt);
    if (p.asleep && !this.quiet(p)) {
      this.leave(p);
      this.log(L.alarm);
    }
  }

  /** Можно ли спать: никто рядом не стреляет, игрока не задерживают. */
  private quiet(p: Character): boolean {
    const now = this.ctx.combat.now;
    if (p.law.phase !== 'none' || now - p.lastHurt < 5) return false;
    for (const o of this.ctx.entities.near(p.x, p.y, U.rest.danger, [])) if (o !== p && o.alive && now - o.lastFired < 4) return false;
    return true;
  }

  /** Время идёт быстрее, пока игрок спит и вокруг тихо (core/Game.ts). */
  get timeMul(): number {
    const p = this.ctx.player;
    return p?.alive && p.asleep && this.on(p) ? U.rest.fast : 1;
  }

  // ——— E игрока ———

  /** Вещь под рукой у p: ближе и там, куда он смотрит. */
  reachable(p: Character): Furnish | null {
    if (!this.present) return null;
    let best: Furnish | null = null;
    let bestV = Infinity;
    for (const o of this.near(p.x, p.y, U.reach)) {
      if (!o.def.use) continue;
      const da = Math.atan2(Math.sin(Math.atan2(o.cy - p.y, o.cx - p.x) - p.facing), Math.cos(Math.atan2(o.cy - p.y, o.cx - p.x) - p.facing));
      const v = this.edge(o, p.x, p.y) + Math.abs(da) * U.swing;
      if (v < bestV && lineOfSight(this.ctx.map, p.x, p.y, o.cx, o.cy)) [best, bestV] = [o, v];
    }
    return best;
  }

  /** Мебель раньше двери и человека рядом: на неё смотрят прямее (front — PlayerController.facingTarget). */
  first(p: Character, front: (range: number, ok: (o: Character) => boolean) => Character | null): boolean {
    const o = this.reachable(p);
    if (!o) return false;
    const off = (x: number, y: number) => {
      const a = Math.atan2(y - p.y, x - p.x) - p.facing;
      return Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
    };
    const mine = off(o.cx, o.cy);
    const door = this.ctx.locks?.enabled ? this.ctx.locks.doorNear(p.x, p.y) : null;
    if (door && off(door.x, door.y) < mine) return false;
    const who = front(RELATIONS.player.reach, (c) => c.alive && !c.downed);
    return !who || off(who.x, who.y) >= mine;
  }

  /** Ближайшее к p свободное место вещи o; у стола — стул за ним. */
  private freeSeat(p: Character, o: Furnish): Seat | null {
    const list = o.def.use === 'eat' ? this.chairsAt(o) : o.seats;
    let best: Seat | null = null;
    for (const s of list) {
      if ((s.user && s.user !== p) || !this.standOf(s)) continue;
      if (!best || Math.hypot(s.x - p.x, s.y - p.y) < Math.hypot(best.x - p.x, best.y - p.y)) best = s;
    }
    return best;
  }

  /** Своё ли это для p (хозяйство его дома или общее в его здании). */
  owns(p: Character, o: Furnish): boolean {
    if (o.home >= 0) return o.home === p.home;
    const r = p.home >= 0 ? this.ctx.housing.dwellings[p.home]?.room : null;
    return !!r && this.buildingOf[r.y * this.ctx.map.width + r.x] === o.building;
  }

  /** Чужой ящик, который p ещё не обшаривал: на это нужно время (systems/Households). */
  private sealed(p: Character, o: Furnish): boolean {
    return !o.touched && !!this.ctx.households?.enabled && this.owned(p, o);
  }

  /** Есть ли у вещи живой хозяин (кроме p). */
  private owned(p: Character, o: Furnish): boolean {
    return o.home >= 0 && o.home !== p.home && this.ctx.housing.dwellings[o.home].households > 0;
  }

  /** Подпись к E: что будет и можно ли; null — мебели рядом нет. */
  hint(p: Character): { text: string; ok: boolean; at: Vec2 } | null {
    if (this.on(p)) return { text: p.asleep ? 'проснуться' : 'встать', ok: true, at: p };
    const o = this.reachable(p);
    if (!o) return null;
    const at = { x: o.cx, y: o.cy };
    const say = (text: string, ok = true) => ({ text, ok, at });
    const [, acc] = o.def.name;
    // Сломанное — починить, накопилось бельё — постирать (systems/HomeCare).
    const care = this.ctx.homeCare?.hint(p, o);
    if (care) return say(care.text, care.ok);
    switch (o.def.use) {
      case 'sleep': return this.owned(p, o) ? say(`${o.def.name[0]}: чужая`, false) : say('лечь спать');
      case 'sit': return this.freeSeat(p, o) ? say(p.soupBowl || (this.tableOf(o.seats[0]) && this.ctx.economy.hasFood(p)) ? 'сесть и поесть' : `сесть на ${acc}`) : say(`${o.def.name[0]}: занято`, false);
      case 'eat': return this.freeSeat(p, o) ? say(p.soupBowl || this.ctx.economy.hasFood(p) ? 'сесть и поесть' : 'сесть за стол') : null;
      case 'cook': return p.soupBowl ? say('тарелка уже в руках', false) : this.ingredient(p) ? say('приготовить горячее') : say(`${o.def.name[0]}: нет продуктов`, false);
      case 'wash': return say(p.bloodyUntil > this.ctx.law.now ? 'смыть кровь' : 'умыться');
      case 'bathe': return say('помыться');
      case 'toilet': return say('в туалет');
      case 'store': return say(`${this.sealed(p, o) ? 'обыскать' : 'открыть'} ${acc}${this.owned(p, o) ? ' (чужое)' : ''}`);
      case 'read': return say('посмотреть книги');
      case 'listen': return say(`${o.on ? 'выключить' : 'включить'} ${acc}`);
      case 'light': return say(`${o.on ? 'погасить' : 'зажечь'} ${acc}`);
      case 'music': return say('сыграть');
      default: return null;
    }
  }

  /** E игрока у мебели; null — её рядом нет. */
  use(p: Character): FurnAct | null {
    if (!this.present) return null;
    if (this.on(p)) {
      const slept = p.asleep;
      this.leave(p);
      return { text: slept ? L.woke : L.up };
    }
    const o = this.reachable(p);
    if (!o) return null;
    const care = this.ctx.homeCare?.use(p, o);
    if (care) return care;
    const time = U.time;
    switch (o.def.use) {
      case 'sleep': {
        if (this.owned(p, o)) return { text: L.foreignBed };
        if (!this.quiet(p)) return { text: L.danger };
        const s = this.freeSeat(p, o);
        return { text: s && this.take(p, s, 'sleep') ? (o.kind === 'nook' ? L.nookBed : L.slept) : L.busy };
      }
      case 'sit':
      case 'eat': {
        const s = this.freeSeat(p, o);
        if (!s || !this.take(p, s, 'sit')) return { text: L.busy };
        const table = o.def.use === 'eat' ? o : this.tableOf(s);
        if (table && table.def.use === 'eat' && (p.soupBowl || this.ctx.economy.hasFood(p))) {
          p.seated = 'eat';
          return { task: { item: table, act: 'eat', time: time.eat } };
        }
        return { text: L.sat };
      }
      case 'cook':
        if (p.soupBowl) return { text: L.haveBowl };
        return this.ingredient(p) ? { text: L.cooking, task: { item: o, act: 'cook', time: time.cook } } : { text: L.noFood };
      case 'wash': return { text: L.washing, task: { item: o, act: 'wash', time: time.wash } };
      case 'bathe': return { text: L.bathing, task: { item: o, act: 'bathe', time: time.bathe } };
      case 'toilet': return { text: L.toilet, task: { item: o, act: 'toilet', time: time.toilet } };
      case 'read': return { text: L.reading, task: { item: o, act: 'read', time: time.read } };
      case 'store':
        if (this.sealed(p, o)) {
          if (o.kind !== 'safe') return { text: L.rummage, task: { item: o, act: 'rummage', time: time.rummage } };
          return p.inventory.has('lockpick') ? { text: L.safePicking, task: { item: o, act: 'rummage', time: time.safe } } : { text: L.safeLocked };
        }
        // Свой шкаф, а в нём побывали воры (systems/Households).
        if (o.home >= 0 && o.home === p.home) this.ctx.households?.notice(p, o);
        this.open = o;
        o.touched = true;
        this.fill(o);
        this.stats.opened++;
        return { open: true };
      case 'listen':
        this.toggle(o);
        return { text: (o.on ? L.on : L.off).replace('{what}', o.def.name[0]) };
      case 'light':
        this.toggle(o);
        return { text: o.kind === 'fireplace' ? (o.on ? L.fireOn : L.fireOff) : o.on ? L.lampOn : L.lampOff };
      case 'music':
        this.toggle(o, true);
        return { text: L.playing, task: { item: o, act: 'play', time: time.play } };
      default: return null;
    }
  }

  /** Дело игрока закончено — что изменилось (строка в журнал). */
  finish(p: Character, item: Furnish, act: NonNullable<FurnAct['task']>['act']): string {
    const { ctx } = this;
    switch (act) {
      case 'rummage': {
        this.open = item;
        item.touched = true;
        this.fill(item);
        this.stats.opened++;
        return ctx.households.noise(item.home) ? L.wokeOwner : L.searched;
      }
      case 'cook': {
        const id = this.ingredient(p);
        if (!id || !p.inventory.remove(id, 1)) return L.noFood;
        // Горячее сытнее: разница — сверх того, что даст тарелка (StreetShops.eat → ARBAT.soup).
        p.soupBowl = true;
        this.extra = Math.max(0, (ITEMS[id].food ?? 0) * U.hot - ARBAT.soup.food);
        this.stats.cooked++;
        return L.cooked;
      }
      case 'eat': {
        if (p.soupBowl) {
          p.soupBowl = false;
          p.hunger = Math.min(ECONOMY.hunger.max, p.hunger + ARBAT.soup.food + this.extra);
          this.extra = 0;
        } else {
          const id = ctx.shops?.foodOf(p) ?? null;
          if (!id || !ctx.economy.use(p, id)) return L.noMeal;
        }
        this.stats.meals++;
        if (p.perch) p.seated = 'sit';
        return L.ate.replace('{n}', String(Math.round(p.hunger)));
      }
      case 'wash':
      case 'bathe': {
        const bloody = p.bloodyUntil > ctx.law.now;
        p.bloodyUntil = 0;
        if (act === 'bathe') p.health = Math.min(p.maxHealth, p.health + U.bathHeal);
        this.stats.washed++;
        return bloody ? L.clean : act === 'bathe' ? L.bathed : L.washed;
      }
      case 'mend':
      case 'laundry': return ctx.homeCare.finish(p, item, act);
      case 'read': return U.books[Math.floor(hash01(item.id, Math.floor(ctx.law.now)) * U.books.length)];
      case 'play': {
        // Кто дома и не спит — хлопает.
        for (const c of ctx.entities.near(p.x, p.y, U.seen, [])) {
          if (c === p || c.isPlayer || !c.alive || c.asleep || c.downed || !this.sameBuilding(c, p)) continue;
          c.say(U.applause[c.id % U.applause.length], ctx.law.now, 2.4);
          return L.applause;
        }
        return L.played;
      }
      default: return L.toiletDone;
    }
  }

  private extra = 0;

  /** Из чего сварить горячее: консервы, хлеб, паёк. */
  private ingredient(p: Character): ItemId | null {
    for (const id of ['provisions', 'canned', 'bread', 'ration'] as ItemId[]) if (p.inventory.has(id)) return id;
    return null;
  }

  // ——— Включено ———

  toggle(o: Furnish, on = !o.on): void {
    if (o.on === on) return;
    o.on = on;
    const i = this.lit.indexOf(o);
    if (on && i < 0) this.lit.push(o);
    if (!on && i >= 0) this.lit.splice(i, 1);
    this.nextLine.set(o, 0);
  }

  /** Приёмник говорит: реплика над ним, пока игрок рядом. */
  private talkRadio(o: Furnish): void {
    if (o.def.use !== 'listen') return;
    const { ctx } = this;
    const p = ctx.player;
    const now = ctx.law.now;
    if (now < (this.nextLine.get(o) ?? 0) || !p || Math.hypot(p.x - o.cx, p.y - o.cy) > U.radio.range) return;
    const u = hash01(o.id, Math.floor(now));
    this.nextLine.set(o, now + U.radio.every[0] + u * (U.radio.every[1] - U.radio.every[0]));
    this.log(`${cap(o.def.name[0])}: ${U.broadcast[Math.floor(hash01(o.id * 7, Math.floor(now)) * U.broadcast.length)]}`);
  }

  private log(text: string): void {
    this.ctx.bus.emit('log', { text, kind: 'world' });
  }

  // ——— Ящики ———

  /** Начинка: по хэшу карты и вещи; в пустых квартирах — реже. */
  fill(o: Furnish): Inventory {
    if (o.store) return o.store;
    const store = (o.store = new Inventory(o.def.slots ?? 4));
    const own = o.home >= 0 && o.home === this.ctx.player?.home;
    const lived = o.home < 0 || this.ctx.housing.dwellings[o.home].households > 0;
    const k = own ? 0.5 : lived ? this.ctx.households?.lootOf(o.home) ?? 1 : U.vacant;
    (U.loot[o.kind] ?? []).forEach(([id, chance, [lo, hi]], n) => {
      const seed = this.ctx.map.seed;
      if (hash01(o.x * 131 + n, o.y, seed) >= chance * k) return;
      store.add(id as ItemId, lo + Math.floor(hash01(o.x, o.y * 17 + n, seed) * (hi - lo + 1)));
    });
    return store;
  }

  /** Название открытого ящика и чьё это — для колонки «Рядом». */
  title(p: Character, o: Furnish): { title: string; note: string } {
    const who = this.owned(p, o) && o.home >= 0 ? this.ctx.households?.whose(o.home) : '';
    const whose = who ? `${L.foreign}: ${who}` : this.owned(p, o) ? L.foreign : this.owns(p, o) ? (o.home >= 0 ? L.own : L.common) : '';
    const empty = o.store?.slots.length ? '' : L.empty;
    return { title: cap(o.def.name[0]), note: [whose, empty].filter(Boolean).join(' · ') };
  }

  /** Игрок взял чужое: хозяин или стража увидели — тревога (CrimeSystem.cry). */
  took(p: Character, o: Furnish, id: ItemId, qty: number): void {
    if (!this.owned(p, o)) return;
    this.stats.stolen++;
    this.ctx.households?.lost(o, id, qty);
    this.ctx.hotGoods?.taken(p, id, qty, o.home);
    const { ctx } = this;
    let who: Character | null = null;
    let best: number = U.seen;
    for (const c of ctx.entities.near(p.x, p.y, U.seen, [])) {
      if (c === p || !c.alive || c.downed || c.asleep || c.isPlayer || c.faction === 'rebel' || (c.home !== o.home && c.faction !== 'cp')) continue;
      const d = Math.hypot(c.x - p.x, c.y - p.y);
      if (d < best && lineOfSight(ctx.map, c.x, c.y, p.x, p.y)) [who, best] = [c, d];
    }
    if (!who) return;
    ctx.crime.cry(who, p);
    this.log(L.stolen.replace('{who}', who.name));
  }

  /** Убрать вещь из рюкзака в открытый ящик; null — ящик не открыт. */
  put(p: Character, id: ItemId, qty: number): { ok: boolean; text: string } | null {
    const o = this.open;
    if (!o?.store) return null;
    const n = o.store.add(id, Math.min(qty, p.inventory.count(id)));
    if (n <= 0) return { ok: false, text: L.full };
    p.inventory.remove(id, n);
    o.touched = true;
    return { ok: true, text: L.stored.replace('{where}', o.def.name[0]).replace('{what}', `${ITEMS[id].name}${n > 1 ? ` ×${n}` : ''}`) };
  }

  /** Ящики, которые открывали, — в сохранение (мебель карты всегда та же: номер вещи постоянен). */
  save(): FurnSave {
    return this.items.filter((o) => o.store && o.touched && o.poi && !o.good && !o.gone).map((o) => [o.id, o.store!.slots.map((s) => [s.id, s.qty])]);
  }

  restore(list: FurnSave | undefined): void {
    for (const [id, slots] of list ?? []) {
      const o = this.items[id];
      if (!o?.def.slots || o.good || o.gone) continue;
      o.store = new Inventory(o.def.slots);
      o.touched = true;
      for (const [item, qty] of slots) if (item in ITEMS) o.store.add(item, qty);
    }
  }
}

function drop<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const i = m.get(k)?.indexOf(v) ?? -1;
  if (i >= 0) m.get(k)!.splice(i, 1);
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const l = m.get(k);
  if (l) l.push(v);
  else m.set(k, [v]);
}
