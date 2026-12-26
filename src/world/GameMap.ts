import { SOLID, OPAQUE, T } from './tiles';
import type { MapStats } from './mapStats';
import type { CheckpointType } from '../config/generator';

export type ZoneKind =
  | 'residential'
  | 'avenue'
  | 'plaza'
  | 'nexus'
  | 'cells'
  | 'industrial'
  | 'restricted'
  | 'checkpoint'
  | 'outlands'
  | 'shop'
  | 'sewer'
  | 'rebel_base'
  | 'black_market'
  | 'wasteland'
  | 'rebel_camp'
  | 'cwu_hq'
  | 'arsenal'
  | 'canteen'
  | 'prison'
  | 'academy'
  /** ГЭС за восточной стеной города: двор, машинный зал, плотина (посторонним нельзя). */
  | 'ges'
  /** Городская больница (Старый город): палаты, ординаторская, приёмный покой. */
  | 'hospital'
  /** Въездной КПП на северном конце поперечной магистрали (посторонним нельзя). */
  | 'entry';

/** Уровень: город или канализация под ним. */
export type Level = 'city' | 'sewer';

/** Зоны канализации (по ним определяется её прямоугольник на сетке). */
export const UNDERGROUND_KINDS: readonly ZoneKind[] = ['sewer', 'rebel_base', 'black_market'];

export interface Zone {
  id: number;
  kind: ZoneKind;
  name: string;
  /** Символ зоны в JSON-сетке zoneGrid. */
  char: string;
}

export type PoiType =
  | 'plaza_center'
  | 'ration_window'
  | 'nexus_gate'
  | 'nexus_desk'
  | 'code_terminal'
  | 'nexus_yard'
  /**
   * Управа просторного города (generator/precinct.ts): здание целиком (x, y, w, h; face — куда фасад), её помещения
   * (прямоугольники) и места службы по клеткам — мебель, посты, снаряды плаца, мешки с песком.
   */
  | 'nexus'
  | 'nexus_interrogation'
  | 'nexus_sally'
  | 'nexus_booking'
  | 'nexus_evidence'
  | 'nexus_armory'
  | 'nexus_lockers'
  | 'nexus_range'
  | 'nexus_briefing'
  | 'nexus_detectives'
  | 'nexus_office'
  | 'nexus_guardroom'
  | 'nexus_duty'
  | 'nexus_lobby'
  | 'nexus_reports'
  | 'nexus_plac'
  | 'nexus_forecourt'
  | 'nexus_check'
  | 'nexus_target'
  | 'nexus_line'
  | 'nexus_lane'
  | 'nexus_board'
  | 'nexus_lectern'
  | 'nexus_school'
  | 'nexus_flag'
  | 'nexus_beam'
  | 'nexus_bag'
  | 'nexus_table'
  | 'nexus_locker'
  | 'nexus_bookcase'
  | 'nexus_safe'
  | 'nexus_sofa'
  | 'nexus_plant'
  | 'nexus_longtable'
  | 'nexus_counter'
  | 'nexus_clerk'
  | 'nexus_rail'
  | 'nexus_turnstile'
  | 'nexus_bench'
  | 'nexus_intake'
  | 'nexus_shelf'
  | 'nexus_itable'
  | 'nexus_rack'
  | 'nexus_ammo'
  | 'nexus_window'
  | 'nexus_sandbag'
  | 'nexus_spike'
  | 'entry'
  | 'entry_booth'
  | 'entry_office'
  | 'entry_armory'
  | 'entry_hall'
  | 'entry_search'
  | 'entry_cell'
  | 'entry_guardroom'
  | 'entry_issue'
  | 'entry_queue'
  | 'entry_outer'
  | 'entry_yard'
  | 'entry_bus'
  | 'entry_truck'
  | 'entry_tower'
  | 'entry_check'
  | 'entry_boom'
  | 'entry_rail'
  | 'entry_sandbag'
  | 'entry_spike'
  | 'entry_mast'
  | 'entry_vehicle'
  | 'entry_tower_side'
  | 'entry_window'
  | 'entry_safe'
  | 'entry_bookcase'
  | 'entry_table'
  | 'entry_locker'
  | 'entry_rack'
  | 'entry_longtable'
  | 'entry_shelf'
  | 'entry_plant'
  | 'entry_crate'
  | 'entry_cot'
  | 'entry_counter'
  | 'entry_bench'
  | 'cell'
  | 'common_cell'
  | 'dorm'
  | 'dorm_common'
  | 'dorm_table'
  | 'villa'
  | 'villa_living'
  | 'tree'
  | 'restricted_gate'
  | 'industrial_yard'
  | 'checkpoint_post'
  | 'gate_post'
  | 'city_exit'
  | 'outlands_exit'
  | 'dugout'
  | 'dugout_cache'
  | 'dugout_bunk'
  | 'checkpoint_type'
  | 'recruit_terminal'
  | 'shop_counter'
  | 'hatch'
  | 'sewer_hatch'
  | 'rebel_base'
  | 'rebel_cache'
  | 'black_market'
  | 'trader'
  | 'rebel_camp'
  | 'camp_cache'
  | 'home'
  | 'bunk'
  | 'clerk_desk'
  | 'ota_spot'
  | 'cwu_hq'
  | 'cwu_hire'
  | 'cwu_head_desk'
  | 'ration_line'
  | 'cwu_store'
  | 'cwu_lounge'
  | 'cwu_canteen'
  | 'cwu_office'
  | 'cwu_lobby'
  | 'cwu_production'
  | 'partisan_cage'
  | 'arsenal'
  | 'prison'
  | 'prison_cell'
  | 'prison_post'
  | 'prison_desk'
  | 'prison_shelf'
  | 'prison_office'
  | 'prison_guardroom'
  | 'prison_evidence'
  | 'prison_yard'
  | 'prison_rack'
  | 'prison_ammo'
  | 'prison_armory_door'
  | 'prison_armory'
  | 'prison_itable'
  | 'prison_interrogation'
  | 'prison_cot'
  | 'prison_table'
  | 'prison_locker'
  | 'prison_counter'
  | 'prison_intake'
  | 'prison_bench'
  | 'prison_reception'
  | 'prison_sally'
  | 'prison_beacon'
  | 'prison_mast'
  | 'prison_drop'
  | 'arsenal_rack'
  | 'arsenal_ammo'
  | 'arsenal_grenades'
  | 'arsenal_vault'
  | 'arsenal_window'
  | 'arsenal_desk'
  | 'arsenal_ledger'
  | 'arsenal_cot'
  | 'arsenal_bench'
  | 'arsenal_drop'
  | 'arsenal_beacon'
  | 'arsenal_post'
  | 'arsenal_hall'
  | 'arsenal_pad'
  | 'arsenal_office'
  | 'arsenal_guardroom'
  | 'arsenal_workshop'
  | 'arsenal_repair'
  | 'arsenal_issue'
  | 'arsenal_table'
  | 'arsenal_mast'
  | 'arsenal_issue_room'
  | 'arsenal_breakroom'
  | 'arsenal_vault_room'
  | 'facade'
  | 'shop_front'
  | 'vendor_spot'
  | 'canteen'
  | 'canteen_table'
  | 'canteen_cook'
  | 'canteen_serve'
  | 'cafe_table'
  /**
   * Комната помещения (x, y, w, h — пол; sub — назначение: hall, kitchen, living, bedroom, bath, studio, room, corridor,
   * sales, backroom, cafe, cafe_kitchen — generator/interiors.ts) и торговое оборудование лавки (прямоугольник; sub —
   * вид: counter, case, bar, shelf, gondola, fridge, rail, stand, pegboard, booth, mirror, table; face — к покупателю;
   * id — дом, POI facade).
   */
  | 'room'
  /**
   * Мебель просторных домов (generator/furnishing.ts, config/homeFurniture.ts): прямоугольник клеток, sub — вид, face —
   * куда обращена (от стены; стул — к столу). Под твёрдой — BARRIER; ковёр (sub: rug), стулья и вешалки — на полу.
   */
  | 'furn'
  | 'shop_fixture'
  | 'kiosk'
  | 'planter'
  /** Трибуна Коменданта на площади (помост; face — куда смотрит), фонтан посередине площади. */
  | 'tribune'
  | 'fountain'
  /**
   * ГЭС (generator/dam.ts): прямоугольник полосы, ворота с проспекта (x, y, w, h; face — сторона ГЭС), места часовых,
   * машинный зал (x, y, w, h), турбины и трансформаторы, плотина и водохранилище (прямоугольники), съезд на гребень.
   */
  | 'ges'
  | 'ges_gate'
  | 'ges_post'
  | 'ges_hall'
  | 'ges_turbine'
  | 'ges_transformer'
  | 'ges_dam'
  | 'reservoir'
  | 'channel'
  /**
   * Речной порт на берегу водохранилища: набережная (x, y, w, h; face — сторона воды), пирсы, причалы барж (в воде,
   * id — номер), краны 2×2 у воды, контейнеры (id — цвет), склад (пол).
   */
  | 'port_quay'
  | 'port_pier'
  | 'barge_berth'
  | 'port_crane'
  | 'port_container'
  | 'port_warehouse'
  | 'academy'
  | 'academy_target'
  | 'academy_line'
  | 'academy_lane'
  | 'academy_head_desk'
  | 'academy_locker'
  | 'academy_board'
  | 'academy_lectern'
  | 'academy_desk'
  | 'academy_flag'
  | 'academy_obstacle'
  | 'academy_bunk'
  | 'academy_bunk_tile'
  | 'academy_table'
  | 'academy_rail'
  | 'academy_turnstile'
  | 'academy_counter'
  | 'academy_post'
  | 'academy_range'
  | 'academy_office'
  | 'academy_class'
  | 'academy_plac'
  | 'academy_barracks'
  | 'academy_mess'
  | 'academy_vakhta'
  | 'academy_lobby'
  /** Городская больница: здание (x, y, w, h, face), койка (рамка изголовье+изножье, face — от изголовья к изножью),
   *  тайлы коек, шкафы, стол, стойка, места носилок, места медиков, посты у входа и помещения. */
  | 'hospital'
  | 'hospital_bed'
  | 'hospital_bed_head'
  | 'hospital_bed_tile'
  | 'hospital_cabinet'
  | 'hospital_table'
  | 'hospital_counter'
  | 'hospital_intake'
  | 'hospital_hub_spot'
  | 'hospital_post'
  | 'hospital_ward'
  | 'hospital_hub'
  | 'hospital_reception'
  | 'hospital_lobby'
  /** Бар «Перекат» (docs/tavern.md): зал, обстановка (sub — вид, id — номер), места у неё (якорь 2×2, sub — у чего, id —
   *  номер обстановки), места персонала и порог (sub), лампы и вывеска. */
  | 'bar'
  | 'bar_fixture'
  | 'bar_seat'
  | 'bar_spot'
  | 'bar_lamp'
  | 'bar_sign'
  | 'district'
  | 'border_gate'
  | 'border_post'
  | 'border_booth'
  | 'border_check'
  | 'border_duty'
  | 'border_table'
  | 'border_nest';

/**
 * Полоса достатка (вариант B): Слобода у фронта — Старый город у площади — Верхний город за стеной Протектората.
 * POI district — прямоугольник полосы (kind), GameMap.districtAt — полоса тайла.
 */
export type District = 'slum' | 'old' | 'upper';

/** Чем занят дом в ряду вдоль улицы (POI facade). */
export type FacadeUse = 'house' | 'shop' | 'cafe' | 'canteen';

/**
 * Точка интереса в координатах тайлов. Люки (hatch — в городе, sewer_hatch — в канализации)
 * задают якорь 2×2 (x, y — его левый верхний тайл, центр — на стыке четырёх тайлов) и связаны
 * попарно одинаковым id. checkpoint_type — пограничный КПП: прямоугольник (x, y, w, h), вид в kind
 * (classic / trenches / suburb / pass) и сторона пустоши в face (W — пустошь с запада; E — зеркальный, пока не бывает).
 * dugout — передовой блиндаж повстанцев в полосе пустоши КПП: внутренний пол (x, y, w, h), face — сторона входа;
 * dugout_cache — ящик, dugout_bunk — место отдыха (по тайлу).
 */
export interface Poi {
  type: PoiType;
  x: number;
  y: number;
  id?: number;
  /** Комната (дом): ширина и высота пола в тайлах — для мебели. */
  w?: number;
  h?: number;
  /** Жилая комната: в общежитии или в особняке (id — номер здания), иначе — отдельный дом. */
  kind?: 'dorm' | 'villa' | CheckpointType | District;
  /** Дом в ряду вдоль улицы и ларёк: куда смотрит фасад (окно), чем занят, какая лавка (ARBAT). */
  face?: 'N' | 'S' | 'E' | 'W';
  use?: FacadeUse;
  sub?: string;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Пара люков: центры в px мира. */
export interface HatchPair {
  id: number;
  city: { x: number; y: number };
  sewer: { x: number; y: number };
}

/** Карта города: сетка тайлов, сетка зон, точки интереса. Только данные и запросы. */
const NO_POIS: readonly Poi[] = Object.freeze([]);

export class GameMap {
  readonly worldWidth: number;
  readonly worldHeight: number;
  /** Динамика дверей (не сохраняется в JSON): 1 — дверь закрыта и перекрывает обзор. */
  readonly doorClosed: Uint8Array;
  /** 1 — дверь заперта и непроходима (камеры КПЗ). */
  readonly doorLocked: Uint8Array;
  /** Дверь на замке с ключом закрыта (systems/Locks.ts): стена для столкновений, но не для навигации — у кого ключ, тот откроет. */
  readonly doorBarred: Uint8Array;
  /** 1 — дверь-решётка (камеры тюрьмы): закрытая держит пулю, но сквозь неё видно. */
  readonly grate: Uint8Array;
  /** Дым от дымовых гранат: сколько облаков накрывает тайл (> 0 — не видно насквозь, пули летят). */
  readonly smoke: Uint8Array;
  /** Сквозь сколько px дыма видно (config/blindfire.ts; 0 — ни сквозь один тайл, как раньше). */
  smokeNear = 0;
  /** Прямоугольник канализации в тайлах (null — карта без неё). */
  readonly underground: Rect | null;
  readonly hatches: HatchPair[];

  constructor(
    readonly width: number,
    readonly height: number,
    readonly tileSize: number,
    readonly tiles: Uint8Array,
    readonly zoneGrid: Uint8Array,
    readonly zones: Zone[],
    readonly pois: Poi[],
    readonly seed: number,
    readonly name: string,
    public stats: MapStats | null = null,
  ) {
    this.worldWidth = width * tileSize;
    this.worldHeight = height * tileSize;
    this.doorClosed = new Uint8Array(width * height);
    this.doorLocked = new Uint8Array(width * height);
    this.doorBarred = new Uint8Array(width * height);
    this.grate = new Uint8Array(width * height);
    this.smoke = new Uint8Array(width * height);
    for (let i = 0; i < tiles.length; i++) if (tiles[i] === T.DOOR) this.doorClosed[i] = 1;
    // Канализация — описывающий прямоугольник её зон.
    const ug = new Set(zones.filter((z) => UNDERGROUND_KINDS.includes(z.kind)).map((z) => z.id));
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    if (ug.size) {
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (!ug.has(zoneGrid[y * width + x])) continue;
          if (x < x0) x0 = x;
          if (y < y0) y0 = y;
          if (x > x1) x1 = x;
          if (y > y1) y1 = y;
        }
      }
    }
    this.underground = x1 >= 0 ? { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } : null;
    this.hatches = [];
    const cityH = pois.filter((p) => p.type === 'hatch');
    for (const p of cityH) {
      const q = pois.find((o) => o.type === 'sewer_hatch' && o.id === p.id);
      if (q && p.id !== undefined) {
        this.hatches.push({ id: p.id, city: { x: (p.x + 1) * tileSize, y: (p.y + 1) * tileSize }, sewer: { x: (q.x + 1) * tileSize, y: (q.y + 1) * tileSize } });
      }
    }
  }

  /** Уровень точки мира: в прямоугольнике канализации — 'sewer'. */
  levelAt(x: number, y: number): Level {
    const u = this.underground;
    if (!u) return 'city';
    const tx = x / this.tileSize;
    const ty = y / this.tileSize;
    return tx >= u.x && ty >= u.y && tx < u.x + u.w && ty < u.y + u.h ? 'sewer' : 'city';
  }

  /** Границы уровня в px мира (для камеры): город — всё левее канализации. */
  levelBounds(level: Level): Rect {
    const ts = this.tileSize;
    const u = this.underground;
    if (!u) return { x: 0, y: 0, w: this.worldWidth, h: this.worldHeight };
    if (level === 'sewer') return { x: u.x * ts, y: u.y * ts, w: u.w * ts, h: u.h * ts };
    return { x: 0, y: 0, w: u.x * ts, h: this.worldHeight };
  }

  inBounds(tx: number, ty: number): boolean {
    return tx >= 0 && ty >= 0 && tx < this.width && ty < this.height;
  }

  tileAt(tx: number, ty: number): number {
    return this.inBounds(tx, ty) ? this.tiles[ty * this.width + tx] : T.WALL;
  }

  /** За пределами карты — стена. Запертая дверь — тоже стена. */
  isSolid(tx: number, ty: number): boolean {
    if (!this.inBounds(tx, ty)) return true;
    const i = ty * this.width + tx;
    return SOLID[this.tiles[i]] === 1 || this.doorLocked[i] === 1;
  }

  /** Перекрывает ли тайл обзор (стены, закрытые двери — кроме решёток, дым). */
  isOpaque(tx: number, ty: number): boolean {
    if (!this.inBounds(tx, ty)) return true;
    const i = ty * this.width + tx;
    return OPAQUE[this.tiles[i]] === 1 || (this.doorClosed[i] === 1 && this.grate[i] === 0) || this.smoke[i] > 0;
  }

  /** Перекрывает ли тайл обзор без дыма: стена, закрытая дверь (кроме решётки). */
  blocksView(tx: number, ty: number): boolean {
    if (!this.inBounds(tx, ty)) return true;
    const i = ty * this.width + tx;
    return OPAQUE[this.tiles[i]] === 1 || (this.doorClosed[i] === 1 && this.grate[i] === 0);
  }

  /** Останавливает ли тайл пулю и гранату (стены и закрытые двери; дым — нет). */
  blocksShot(tx: number, ty: number): boolean {
    if (!this.inBounds(tx, ty)) return true;
    const i = ty * this.width + tx;
    return OPAQUE[this.tiles[i]] === 1 || this.doorClosed[i] === 1;
  }

  zoneAtTile(tx: number, ty: number): Zone | null {
    if (!this.inBounds(tx, ty)) return null;
    const id = this.zoneGrid[ty * this.width + tx];
    return this.zones[id] ?? null;
  }

  zoneAtWorld(x: number, y: number): Zone | null {
    return this.zoneAtTile(Math.floor(x / this.tileSize), Math.floor(y / this.tileSize));
  }

  zoneByKind(kind: ZoneKind): Zone | undefined {
    return this.zones.find((z) => z.kind === kind);
  }

  private byType: Map<PoiType, Poi[]> | null = null;

  /**
   * POI одного типа в порядке карты — общий массив из кэша (POI после создания карты меняет только addPoi; зовут сотни раз за
   * тик — фильтр всего списка на каждый вызов был заметной долей тика). Не менять.
   */
  poisOf(type: PoiType): readonly Poi[] {
    if (!this.byType) {
      const m = new Map<PoiType, Poi[]>();
      for (const p of this.pois) {
        const list = m.get(p.type);
        if (list) list.push(p);
        else m.set(p.type, [p]);
      }
      this.byType = m;
    }
    return this.byType.get(type) ?? NO_POIS;
  }

  /** Вещь обстановки, которую внесли (Furnishings.place) или вынесли по ходу игры: в список карты и в кэш по типам. */
  addPoi(p: Poi): void {
    this.pois.push(p);
    if (!this.byType) return;
    const list = this.byType.get(p.type);
    if (list) list.push(p);
    else this.byType.set(p.type, [p]);
  }

  removePoi(p: Poi): void {
    for (const list of [this.pois, this.byType?.get(p.type)]) {
      const i = list?.indexOf(p) ?? -1;
      if (i >= 0) list!.splice(i, 1);
    }
  }

  private districts: readonly Poi[] | null = null;

  /** Полоса достатка тайла (по POI district), null — вне города или карта без полос. */
  districtAt(tx: number, ty: number): District | null {
    this.districts ??= this.poisOf('district');
    for (const d of this.districts) {
      if (tx >= d.x && ty >= d.y && tx < d.x + (d.w ?? 0) && ty < d.y + (d.h ?? 0)) return d.kind as District;
    }
    return null;
  }

  districtAtWorld(x: number, y: number): District | null {
    return this.districtAt(Math.floor(x / this.tileSize), Math.floor(y / this.tileSize));
  }

  /** Центр тайла в пикселях мира. */
  tileCenter(tx: number, ty: number): { x: number; y: number } {
    return { x: (tx + 0.5) * this.tileSize, y: (ty + 0.5) * this.tileSize };
  }
}
