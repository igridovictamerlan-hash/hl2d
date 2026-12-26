import type { GameMap } from './GameMap';
import type { View } from '../core/Camera';
import { T, SOLID } from './tiles';
import { hash2, hash01 } from '../core/rng';
import { GENERATOR } from '../config/generator';
import { RENDER } from '../config/render';
import { computeLots, type Lot } from './houses';
import { ARBAT } from '../config/arbat';
import { TAVERN } from '../config/tavern';
import { ZONE_NAMES } from '../config/names';
import type { Poi } from './GameMap';
import { rockRelief } from './relief';
import { computeWindows, windowOn, type WindowSpot } from './windows';
import { drawWindow, fillWindowGlass } from './WindowRenderer';
import { LIGHTING } from '../config/lighting';
import { HEIGHT_UNIT } from './shadows';
import type { MaterialId } from '../config/materials';
import { materialPattern } from './materials';
import { ShadowRenderer, type SunState } from './ShadowRenderer';
import { computeWalk, paintGround, puddleOf } from './streetDetail';
import { isSoft, SoftGround } from './softGround';
import { blit, fountainSprite, kioskSprite, KIOSK_MARGIN } from './streetSprites';
import { drawPixelText, pixelTextWidth } from './pixelFont';

/** Дом в ряду вдоль улицы (POI facade) для отрисовки: цвет штукатурки и маркизы, вывеска. */
interface FacadeLook {
  p: Poi;
  color: [number, number, number];
  awning: readonly [string, string];
  sign: string | null;
}

/** Что стоит на тайле-укрытии: 1 — прилавок/стол (дерево), 2 — ларёк, 3 — клумба. */
const DECOR_WOOD = 1;
const DECOR_KIOSK = 2;
const DECOR_PLANTER = 3;
/** Мебель тюрьмы и академии (BARRIER): под ней пол, саму мебель рисуют PrisonRenderer и AcademyRenderer. */
const DECOR_FLOOR = 4;
/** Трибуна и фонтан площади (BARRIER): под ними — плиты площади, сами рисуются поверх (overlays). */
const DECOR_PLAZA = 5;
/** Мешки с песком на бетоне площадки Управы: под ними бетон, сами — PrecinctView. */
const DECOR_PAD = 6;
/** Пол помещения (MapRenderer.floor): доска, плитка, шахматка, белая плитка, паркет, бетон, щелястые доски. */
const FLOOR_CODE: Record<string, number> = { wood: 1, tile: 2, checker: 3, white: 4, parquet: 5, concrete: 6, planks: 7 };
const PRISON_FURNITURE = [
  'prison_rack', 'prison_ammo', 'prison_cot', 'prison_table', 'prison_locker', 'prison_counter', 'prison_bench', 'prison_itable', 'prison_desk', 'prison_shelf',
  // Академия ВС: рубеж тира, парты, койки, шкафчики, столы, ограждение и стойка вахты, стол начальника (AcademyRenderer).
  'academy_line', 'academy_desk', 'academy_bunk', 'academy_bunk_tile', 'academy_locker', 'academy_table', 'academy_rail', 'academy_counter', 'academy_head_desk',
  // Больница: койки, шкафы с аптечками, стол ординаторской, стойка регистратуры (HospitalRenderer).
  'hospital_bed_head', 'hospital_bed_tile', 'hospital_cabinet', 'hospital_table', 'hospital_counter',
  // Управа: мебель помещений (макет дома).
  'nexus_line', 'nexus_school', 'nexus_table', 'nexus_locker', 'nexus_bookcase', 'nexus_safe', 'nexus_sofa', 'nexus_plant', 'nexus_longtable', 'nexus_counter', 'nexus_rail',
  'nexus_bench', 'nexus_intake', 'nexus_shelf', 'nexus_itable', 'nexus_rack', 'nexus_ammo', 'nexus_window',
  // Въездной КПП: мебель будки и караулки (макет дома).
  'entry_window', 'entry_safe', 'entry_bookcase', 'entry_table', 'entry_locker', 'entry_rack', 'entry_longtable', 'entry_shelf', 'entry_plant', 'entry_crate', 'entry_cot', 'entry_counter', 'entry_bench',
] as const;

/**
 * Цвет HSL → '#rrggbb'. Цвета тайлов считаются один раз при загрузке, а разбираются браузером при
 * каждой заливке (тысячи раз за кадр) — короткий hex разбирается заметно быстрее строки hsl().
 */
const hsl = (h: number, s: number, l: number): string => {
  const S = Math.max(0, Math.min(100, s)) / 100;
  const L = Math.max(0, Math.min(100, l)) / 100;
  const a = S * Math.min(L, 1 - L);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (L - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return '#' + [f(0), f(8), f(4)].map((c) => c.toString(16).padStart(2, '0')).join('');
};

/** Полосы достатка мостовой (RENDER.street.bands) — индекс в MapRenderer.band. */
const BANDS = ['old', 'slum', 'upper'] as const;
/** Покрытия по номерам (0 — нет). */
const MATERIAL: readonly (MaterialId | null)[] = [null, 'setts', 'avenue', 'cobble', 'asphalt', 'granite', 'dirt', 'grass', 'concrete', 'wood', 'grain'];
const GRAIN = MATERIAL.indexOf('grain');
/** Переулки (FLOOR) каких зон — с россыпью мостовой. */
const STREET_ALLEY_ZONES = ['residential', 'industrial'] as const;

/** Кусок карты, отрисованный в холст (MapRenderer.draw). */
interface Chunk {
  canvas: HTMLCanvasElement;
  cx: number;
  cy: number;
}

/**
 * Отрисовка тайлов: куски карты в кэше (холсты по уровням масштаба), двери поверх; координаты
 * округляются в пространстве экрана — без щелей между тайлами. Цвета и маски соседей считаются
 * один раз при загрузке карты.
 */
export class MapRenderer {
  private readonly color: string[];
  /** Для стен — биты соседей-пола (N=1,E=2,S=4,W=8); для пола — биты соседей-стен (+16 = стена по диагонали СЗ). */
  private readonly edges: Uint8Array;
  /** Участок-дом на тайл (computeLots) и сами участки — у каждого своя крыша. */
  private readonly parcel: Int32Array;
  private readonly lots: Lot[];
  /** Часть крыши: 0 — нет, 1 — светлый скат, 2 — тёмный, 3 — конёк, 4 — стена жилого дома; бит 8 — конёк вдоль x. */
  private readonly roofPart: Uint8Array;
  /** Трубы на крышах (тайлы). */
  private readonly chimney: Uint8Array;
  private readonly noise: Uint32Array;
  /** Пол помещения (FLOOR_CODE): 1 — доска, 2 — плитка (Управа, КПЗ, казённое), 3 — шахматка, 4 — белая плитка, 5 — паркет, 6 — бетон, 7 — щелястые доски. */
  readonly floor: Uint8Array;
  /** Пол по комнате (POI room) и лавке, 0 — по зоне и полосе достатка. */
  private readonly floorPlan: Uint8Array;
  /** Тёмные клетки шахматки (строка цвета — один раз). */
  private readonly checkerDark: string;
  private xs = new Float64Array(0);
  private ys = new Float64Array(0);
  /** Дом вдоль улицы на тайл (индекс в facades, -1 — нет), укрытие-мебель, брусчатка проспекта. */
  private readonly facadeOf: Int16Array;
  private readonly facades: FacadeLook[] = [];
  /** Фонтаны и трибуны площади (рисуются поверх тайлов). */
  private landmarks: Poi[] = [];
  private machines: Poi[] = [];
  private booths: readonly Poi[] = [];
  private borderGates: readonly Poi[] = [];
  private borderTables: readonly Poi[] = [];
  private borderNests: readonly Poi[] = [];
  private quays: readonly Poi[] = [];
  private readonly decor: Uint8Array;
  private readonly cobble: Uint8Array;
  /** Мостовая (world/streetDetail.ts): 1 — улица, 2 — переулок жилой или промышленной зоны; тротуар; полоса достатка. */
  private readonly ground: Uint8Array;
  private readonly walk: Uint8Array;
  private readonly band: Uint8Array;
  /** Тайлы под круглым фонтаном: ни контактной тени по краю квадрата, ни тени от солнца (у чаши — своя, в спрайте). */
  private readonly round: Uint8Array;
  /** Покрытие тайла (config/materials.ts): номер в MATERIAL, 0 — без текстуры. */
  private readonly material: Uint8Array;
  private readonly kiosks: readonly Poi[];
  /** Уступ скалы (world/relief.ts): 0 — подножие, выше — светлее; 255 — не скала. */
  private readonly relief: Uint8Array;
  /** Окна (world/windows.ts) и окно на тайле стены (индекс в windows, -1 — нет); горящие ночью. */
  windows: readonly WindowSpot[] = [];
  private readonly winAt: Int32Array;
  private litWindows: readonly WindowSpot[] = [];
  /** Высота тайла для теней (этажи × HEIGHT_UNIT, world/ShadowRenderer.ts): дома, стены, укрытия; 0 — без тени. */
  readonly heights: Uint8Array;
  /** Тени от зданий по солнцу — запекаются в куски карты. */
  private readonly shadows: ShadowRenderer;

  /**
   * Над домами — крыши и фасады (world/RoofLayer.ts): окна плана не выступают на улицу, а маркиза и вывеска лавки к югу
   * — на её фасаде, не на мостовой. Ставить до первого кадра (куски карты запекаются).
   */
  roofed = false;

  private readonly soft: SoftGround;
  /** Воду оживляют лучи (world/rays): неподвижных бликов на ней нет; задаёт Game. */
  flowing = false;

  constructor(private readonly map: GameMap) {
    this.soft = new SoftGround(map);
    const { width: w, height: h } = map;
    const n = w * h;
    this.color = new Array<string>(n);
    this.edges = new Uint8Array(n);
    this.facadeOf = new Int16Array(n).fill(-1);
    this.decor = new Uint8Array(n);
    this.cobble = new Uint8Array(n);
    const Fc = RENDER.facade;
    const signs = new Map<string, string>([...ARBAT.shops, ...ARBAT.cafes, { id: 'bar', sign: TAVERN.sign }].map((d) => [d.id, d.sign]));
    for (const p of map.poisOf('facade')) {
      const k = this.facades.length;
      const c = Fc.plaster[hash2(p.id ?? k, p.x, (map.seed | 0) + 17) % Fc.plaster.length];
      const sign = p.use === 'canteen' ? ARBAT.canteen.sign : p.use === 'house' ? null : signs.get(p.sub ?? '') ?? null;
      this.facades.push({ p, color: [c.h, c.s, c.l], awning: Fc.awning[hash2(p.x, p.y, 91) % Fc.awning.length], sign });
      for (let y = p.y; y < p.y + p.h!; y++) {
        for (let x = p.x; x < p.x + p.w!; x++) {
          const i = y * w + x;
          if (map.tiles[i] === T.STREET) continue;
          this.facadeOf[i] = k;
          if (map.tiles[i] === T.BARRIER) this.decor[i] = DECOR_WOOD;
        }
      }
    }
    // Торговое оборудование (укрытие) — предмет мебели поверх пола (FurnitureRenderer), под ним — пол комнаты; так же мебель домов.
    for (const p of [...map.poisOf('shop_fixture'), ...map.poisOf('furn')]) {
      for (let y = p.y; y < p.y + (p.h ?? 1); y++) for (let x = p.x; x < p.x + (p.w ?? 1); x++) if (map.tiles[y * w + x] === T.BARRIER) this.decor[y * w + x] = DECOR_FLOOR;
    }
    this.kiosks = map.poisOf('kiosk');
    for (const t of PRISON_FURNITURE) {
      for (const p of map.poisOf(t)) {
        const i = p.y * w + p.x;
        if (map.tiles[i] === T.BARRIER) this.decor[i] = DECOR_FLOOR;
      }
    }
    this.landmarks = [...map.poisOf('fountain'), ...map.poisOf('tribune')];
    this.machines = [...map.poisOf('ges_turbine'), ...map.poisOf('ges_transformer'), ...map.poisOf('port_container'), ...map.poisOf('port_crane')];
    this.quays = map.poisOf('port_quay');
    this.booths = map.poisOf('border_booth');
    this.borderGates = map.poisOf('border_gate');
    this.borderTables = map.poisOf('border_table');
    this.borderNests = map.poisOf('border_nest');
    for (const [list, kind] of [[this.kiosks, DECOR_KIOSK], [map.poisOf('planter'), DECOR_PLANTER], [this.landmarks, DECOR_PLAZA]] as const) {
      for (const p of list) for (let y = p.y; y < p.y + p.h!; y++) for (let x = p.x; x < p.x + p.w!; x++) this.decor[y * w + x] = kind;
    }
    this.round = new Uint8Array(n);
    for (const p of map.poisOf('fountain')) for (let y = p.y; y < p.y + p.h!; y++) for (let x = p.x; x < p.x + p.w!; x++) this.round[y * w + x] = 1;
    // Управа: снаряды и флагшток — на плитах плаца, мешки — на бетоне; всё это стоит на земле и рисуется с людьми (PrecinctView).
    for (const [type, kind] of [['nexus_flag', DECOR_PLAZA], ['nexus_beam', DECOR_PLAZA], ['nexus_bag', DECOR_PLAZA], ['nexus_sandbag', DECOR_PAD], ['nexus_spike', DECOR_PAD],
      // Въездной КПП: шлагбаумы, перила, мешки, ежи, вышки, автобус и грузовик — на бетоне (EntryView).
      ['entry_boom', DECOR_PAD], ['entry_rail', DECOR_PAD], ['entry_sandbag', DECOR_PAD], ['entry_spike', DECOR_PAD], ['entry_mast', DECOR_PAD], ['entry_vehicle', DECOR_PAD], ['entry_tower_side', DECOR_PAD]] as const) {
      for (const p of map.poisOf(type)) {
        this.decor[p.y * w + p.x] = kind;
        this.round[p.y * w + p.x] = 1;
      }
    }
    const avenues = new Set(map.zones.filter((z) => z.kind === 'avenue' && (ZONE_NAMES.avenue as readonly string[]).includes(z.name)).map((z) => z.id));
    for (let i = 0; i < n; i++) if (map.tiles[i] === T.STREET && avenues.has(map.zoneGrid[i])) this.cobble[i] = 1;
    // Мостовая: улицы и переулки жилых и промышленных зон — тротуар вдоль домов и россыпь по полосе достатка.
    this.ground = new Uint8Array(n);
    this.band = new Uint8Array(n);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const t = map.tiles[i];
        if (t === T.STREET) this.ground[i] = 1;
        else if (t === T.FLOOR && (STREET_ALLEY_ZONES as readonly string[]).includes(map.zoneAtTile(x, y)?.kind ?? '')) this.ground[i] = 2;
        else continue;
        this.band[i] = BANDS.indexOf(map.districtAt(x, y) ?? 'old');
      }
    }
    const building = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return false;
      const t = map.tiles[y * w + x];
      return t === T.WALL || t === T.DOOR || t === T.METAL;
    };
    this.walk = computeWalk(w, h, (i) => this.ground[i] > 0, building);
    this.material = new Uint8Array(n);
    // Крыши — только у глухой застройки: дома вдоль улицы рисуются штукатуркой и фасадом.
    const roofTiles = Uint8Array.from(map.tiles, (t, i) => (this.facadeOf[i] >= 0 ? T.INTERIOR : t));
    const lots = computeLots(w, h, roofTiles, map.seed | 0);
    this.parcel = lots.lot;
    this.lots = lots.lots;
    this.roofPart = new Uint8Array(n);
    this.chimney = new Uint8Array(n);
    this.noise = new Uint32Array(n);
    this.floor = new Uint8Array(n);
    // Пол по назначению комнаты и залу лавки (RENDER.tiles.roomFloor / shopFloor), с заменой по полосе достатка.
    this.floorPlan = new Uint8Array(n);
    const subOf = new Map(map.poisOf('facade').map((f) => [f.id, f.sub]));
    for (const r of map.poisOf('room')) {
      const st = this.floorStyle(r.sub ?? '', map.districtAt(r.x, r.y), r.sub === 'sales' ? subOf.get(r.id) : undefined);
      for (let y = r.y; y < r.y + (r.h ?? 1); y++) for (let x = r.x; x < r.x + (r.w ?? 1); x++) this.floorPlan[y * w + x] = st;
    }
    // Больница — белая плитка во всех помещениях (и в коридоре между ними).
    for (const t of ['hospital'] as const) {
      for (const r of map.poisOf(t)) for (let y = r.y; y < r.y + (r.h ?? 1); y++) for (let x = r.x; x < r.x + (r.w ?? 1); x++) this.floorPlan[y * w + x] = FLOOR_CODE.white;
    }
    const CF = RENDER.tiles.checkerFloor[1];
    this.checkerDark = hsl(CF.h, CF.s, CF.l);
    const seed = map.seed | 0;
    this.relief = rockRelief(map.tiles, w, h, seed);
    this.winAt = new Int32Array(n);
    this.setWindows(computeWindows(map));
    this.placeChimneys(seed);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) this.computeTile(x, y);
    for (let i = 0; i < n; i++) if (map.tiles[i] === T.DOOR) this.doorTiles.push(i);
    this.heights = new Uint8Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) this.heights[y * w + x] = this.heightOf(x, y);
    this.shadows = new ShadowRenderer(map, this.heights);
  }

  /** Окна города: по плану, а под крышами — сведённые с фасадами (world/facadeWindows.ts). До первого кадра. */
  setWindows(list: readonly WindowSpot[]): void {
    this.windows = list;
    this.winAt.fill(-1);
    // В одном тайле бывает конец одного окна фасада и начало другого — они в списке подряд, берётся первое.
    for (let k = list.length - 1; k >= 0; k--) this.winAt[list[k].y * this.map.width + list[k].x] = k;
    this.litWindows = list.filter((o) => o.lit);
  }

  /**
   * Высота тайла в этажах × HEIGHT_UNIT (LIGHTING.storeys): дом в ряду вдоль улицы, стена жилой комнаты и глухая
   * застройка — по полосе достатка, у каждого дома своя в пределах [от, до]; казённые здания, стена Протектората,
   * руины, укрытия и прочее низкое. Скалы, вода, канализация — без тени.
   */
  private heightOf(x: number, y: number): number {
    const map = this.map;
    const i = y * map.width + x;
    const H = LIGHTING.storeys;
    const seed = map.seed | 0;
    const range = (r: readonly [number, number], key: number) => r[0] + hash01(key, 211, seed) * (r[1] - r[0]);
    let st = 0;
    switch (map.tiles[i]) {
      case T.WALL: {
        const band = map.districtAt(x, y) ?? 'none';
        const part = this.roofPart[i] & 7;
        const fk = this.facadeOf[i];
        // Внутренняя стена (с обеих сторон — помещение): в разрезе по потолок, тень короткая.
        const room = (t: number) => t === T.INTERIOR || t === T.DOOR || t === T.BARRIER;
        const inner = (room(map.tileAt(x - 1, y)) && room(map.tileAt(x + 1, y))) || (room(map.tileAt(x, y - 1)) && room(map.tileAt(x, y + 1)));
        if (inner) st = H.internal;
        else if (fk >= 0) st = range(H.facade[band], fk);
        else if (part === 4) st = range(H.house[band], this.parcel[i] >= 0 ? this.parcel[i] : i);
        else if (part === 5) st = H.ruin;
        else if ((H.civicZones as readonly string[]).includes(map.zoneAtTile(x, y)?.kind ?? '')) st = H.civic;
        else st = range(H.block[band], this.parcel[i] >= 0 ? this.parcel[i] : i);
        break;
      }
      case T.METAL: st = H.metal; break;
      case T.BARRIER: {
        const d = this.decor[i];
        st = d === DECOR_KIOSK ? H.kiosk : d === DECOR_WOOD ? H.counter : d === DECOR_PLANTER ? H.planter : d === DECOR_PLAZA ? (this.round[i] ? 0 : H.landmark) : d === DECOR_FLOOR || d === DECOR_PAD ? 0 : H.barrier;
        break;
      }
      case T.HEDGE: st = H.hedge; break;
      case T.DUGOUT_WALL: st = H.dugout; break;
    }
    return Math.min(255, Math.round(st * HEIGHT_UNIT));
  }

  /** Пол по назначению комнаты (или залу лавки shop), с заменой по полосе достатка — код FLOOR_CODE. */
  private floorStyle(kind: string, district: string | null, shop?: string): number {
    const P = RENDER.tiles;
    let name = shop ? P.shopFloor[shop] ?? 'tile' : P.roomFloor[kind] ?? 'wood';
    if (district) name = P.districtFloor[district]?.[name] ?? name;
    return FLOOR_CODE[name] ?? 1;
  }

  /** Цвет пола st на тайле (x, y): доски одной полосы — один тон (полоса = ряд тайлов), плитка — чуть разная. */
  private floorColor(st: number, y: number, jit: number): string {
    const P = RENDER.tiles;
    const seed = this.map.seed | 0;
    const row = ((hash2(0, y, seed) & 7) - 3.5) * 0.5;
    const tone = (c: { h: number; s: number; l: number; noise: number }) => hsl(c.h, c.s, c.l + jit * c.noise);
    switch (st) {
      case 1: return hsl(P.woodFloor.h, P.woodFloor.s, P.woodFloor.l + row + jit * P.woodFloor.noise);
      case 3: return tone(P.checkerFloor[0]);
      case 4: return tone(P.whiteFloor);
      case 5: return hsl(P.parquet.h, P.parquet.s, P.parquet.l + row * 0.6 + jit * P.parquet.noise);
      case 6: return tone(P.concreteFloor);
      case 7: return hsl(P.planks.h, P.planks.s, P.planks.l + row * 1.4 + jit * P.planks.noise);
      default: return tone(P.tileFloor);
    }
  }

  /** Рисунок пола тайла: доски, швы плитки, клетки шахматки, «ёлочка» паркета, швы бетона, щели между досками. */
  private floorDetail(ctx: CanvasRenderingContext2D, i: number, tx: number, ty: number, x0: number, y0: number, cw: number, ch: number, hv: number, line: number, px: (w: number) => number): void {
    const P = RENDER.tiles;
    switch (this.floor[i]) {
      case 1:
      case 7: {
        // Доски вдоль x: две доски на тайл, стыки вразбежку; в Слободе — тёмные щели и выбитая доска.
        const slum = this.floor[i] === 7;
        ctx.fillStyle = slum ? P.planksGap : P.woodFloorLine;
        const gap = slum ? Math.max(line, px(1.5)) : line;
        ctx.fillRect(x0, y0, cw, gap);
        ctx.fillRect(x0, y0 + (ch >> 1), cw, gap);
        ctx.fillRect(x0 + ((hv & 3) * cw) / 4, y0, line, ch >> 1);
        ctx.fillRect(x0 + (((hv >> 2) & 3) * cw) / 4, y0 + (ch >> 1), line, ch >> 1);
        if (slum && (hv & 15) === 3) ctx.fillRect(x0 + px((hv >> 4) & 7), y0 + (hv & 16 ? ch >> 1 : 0) + gap, px(6), (ch >> 1) - gap);
        if ((hv & 31) === 5) {
          ctx.fillStyle = P.woodFloorKnot;
          ctx.fillRect(x0 + px((hv >> 5) & 11) + px(2), y0 + px((hv >> 9) & 5) + px(2), px(2), px(1.5));
        }
        return;
      }
      case 3:
        // Шахматка: по четыре клетки на тайл.
        ctx.fillStyle = this.checkerDark;
        ctx.fillRect(x0, y0, cw >> 1, ch >> 1);
        ctx.fillRect(x0 + (cw >> 1), y0 + (ch >> 1), cw - (cw >> 1), ch - (ch >> 1));
        return;
      case 4:
        ctx.fillStyle = P.whiteFloorLine;
        ctx.fillRect(x0, y0, cw, line);
        ctx.fillRect(x0, y0, line, ch);
        ctx.fillRect(x0, y0 + (ch >> 1), cw, line);
        ctx.fillRect(x0 + (cw >> 1), y0, line, ch);
        return;
      case 5: {
        // Паркет «ёлочкой»: соседние тайлы — планки вдоль и поперёк.
        ctx.fillStyle = P.parquetLine;
        if ((tx + ty) & 1) {
          for (const k of [0, 1, 2]) ctx.fillRect(x0, y0 + Math.round((ch * k) / 3), cw, line);
          ctx.fillRect(x0 + ((hv & 1) ? cw >> 1 : 0), y0, line, ch);
        } else {
          for (const k of [0, 1, 2]) ctx.fillRect(x0 + Math.round((cw * k) / 3), y0, line, ch);
          ctx.fillRect(x0, y0 + ((hv & 1) ? ch >> 1 : 0), cw, line);
        }
        return;
      }
      case 6:
        ctx.fillStyle = P.concreteSeam;
        if ((tx & 1) === 0) ctx.fillRect(x0, y0, line, ch);
        if ((ty & 1) === 0) ctx.fillRect(x0, y0, cw, line);
        ctx.fillStyle = P.speckle;
        ctx.fillRect(x0 + px((hv & 15) * 0.8), y0 + px(((hv >> 4) & 15) * 0.8), px(2), px(1));
        return;
      default:
        // Плитка: шов по краю тайла, изредка трещина.
        ctx.fillStyle = P.tileFloorLine;
        ctx.fillRect(x0, y0, cw, line);
        ctx.fillRect(x0, y0, line, ch);
        if ((hv & 63) === 7) {
          ctx.fillStyle = P.tileFloorCrack;
          ctx.fillRect(x0 + px(3), y0 + px(5), px(7), line);
          ctx.fillRect(x0 + px(9), y0 + px(5), line, px(5));
        }
    }
  }

  private readonly roofColor = new Map<number, [number, number, number]>();

  /** Мебель внесли или вынесли (Furnishings): под ней — пол комнаты, саму вещь рисует макет дома. */
  furnished(q: { x: number; y: number; w: number; h: number }): void {
    for (let y = q.y; y < q.y + q.h; y++) {
      for (let x = q.x; x < q.x + q.w; x++) {
        const i = y * this.map.width + x;
        this.decor[i] = this.map.tiles[i] === T.BARRIER ? DECOR_FLOOR : 0;
      }
    }
    for (let y = q.y; y < q.y + q.h; y++) for (let x = q.x; x < q.x + q.w; x++) this.refresh(x, y);
  }

  /** Пересчитать тайл и соседей (игрок поставил/убрал блок). */
  refresh(tx: number, ty: number): void {
    for (let y = ty - 1; y <= ty + 1; y++) {
      for (let x = tx - 1; x <= tx + 1; x++) {
        if (!this.map.inBounds(x, y)) continue;
        this.computeTile(x, y);
        this.heights[y * this.map.width + x] = this.heightOf(x, y);
      }
    }
    // Куски в кэше, которых касается изменение (и куда достаёт его тень), — перерисовать.
    const n = RENDER.mapCache.chunk;
    const r = this.shadows.reach + 1;
    for (const [key, c] of this.chunks) {
      if (c.cx >= Math.floor((tx - r) / n) && c.cx <= Math.floor((tx + r) / n) && c.cy >= Math.floor((ty - r) / n) && c.cy <= Math.floor((ty + r) / n)) this.chunks.delete(key);
    }
  }

  /** Цвет и маска соседей одного тайла. */
  private computeTile(x: number, y: number): void {
    const map = this.map;
    const seed = map.seed | 0;
    const P = RENDER.tiles;
    const i = y * map.width + x;
    const t = map.tiles[i];
    const hv = hash2(x, y, seed);
    this.noise[i] = hv;
    const jit = (hv / 4294967296 - 0.5) * 2;
    this.material[i] = MATERIAL.indexOf(this.materialOf(i, t));
    const solid = SOLID[t] === 1;
    let e = 0;
    const nb = (dx: number, dy: number) => map.isSolid(x + dx, y + dy) && !this.round[(y + dy) * map.width + x + dx];
    if (solid) {
      if (!nb(0, -1)) e |= 1;
      if (!nb(1, 0)) e |= 2;
      if (!nb(0, 1)) e |= 4;
      if (!nb(-1, 0)) e |= 8;
    } else {
      if (nb(0, -1)) e |= 1;
      if (nb(1, 0)) e |= 2;
      if (nb(0, 1)) e |= 4;
      if (nb(-1, 0)) e |= 8;
      if (nb(-1, -1)) e |= 16;
    }
    this.edges[i] = e;
    const tone = (c: { h: number; s: number; l: number; noise: number }) => hsl(c.h, c.s, c.l + jit * c.noise);
    switch (t) {
      case T.WALL: {
        // Дом вдоль улицы — штукатурка своего цвета (фасад дорисовывается в paint).
        const fk = this.facadeOf[i];
        if (fk >= 0) {
          const c = this.facades[fk].color;
          this.roofPart[i] = 6;
          this.color[i] = hsl(c[0], c[1], c[2] + jit * RENDER.facade.noise);
          break;
        }
        // Стена жилого дома (рядом с комнатой) — штукатурка, не крыша.
        let houseWall = false;
        for (let dy = -1; dy <= 1 && !houseWall; dy++) for (let dx = -1; dx <= 1; dx++) if (map.tileAt(x + dx, y + dy) === T.INTERIOR && map.zoneAtTile(x + dx, y + dy)?.kind === 'residential') houseWall = true;
        if (houseWall) {
          this.roofPart[i] = 4;
          this.color[i] = tone(P.houseWall);
          break;
        }
        // Стена руин на КПП (не бункер: у бункера рядом пол помещения): кладка без крыши.
        if (map.zoneAtTile(x, y)?.kind === 'checkpoint') {
          let bunker = false;
          for (let dy = -1; dy <= 1 && !bunker; dy++) for (let dx = -1; dx <= 1; dx++) if (map.tileAt(x + dx, y + dy) === T.INTERIOR) bunker = true;
          if (!bunker) {
            this.roofPart[i] = 5;
            this.color[i] = tone(P.ruinWall);
            break;
          }
        }
        const p = this.parcel[i];
        let rc = this.roofColor.get(p);
        if (!rc) {
          const r1 = hash01(p, 1, seed);
          const r2 = hash01(p, 2, seed);
          const r3 = hash01(p, 3, seed);
          const R = P.roof;
          rc = [R.hues[Math.floor(r1 * R.hues.length)], R.sat[0] + r2 * (R.sat[1] - R.sat[0]), R.light[0] + r3 * (R.light[1] - R.light[0])];
          this.roofColor.set(p, rc);
        }
        // Двускатная крыша: конёк вдоль длинной стороны участка.
        const lot = p >= 0 ? this.lots[p] : null;
        let shade = 0;
        if (lot && lot.tiles >= 6) {
          const alongX = lot.x1 - lot.x0 >= lot.y1 - lot.y0;
          const a = alongX ? y : x;
          const mid = alongX ? (lot.y0 + lot.y1) / 2 : (lot.x0 + lot.x1) / 2;
          const S = P.roofSlope;
          const part = Math.abs(a - mid) < 0.6 ? 3 : a < mid ? 1 : 2;
          shade = part === 3 ? S.ridge : part === 1 ? S.light : S.dark;
          this.roofPart[i] = part | (alongX ? 8 : 0);
        }
        this.color[i] = hsl(rc[0], rc[1], rc[2] + shade + jit * 0.8);
        break;
      }
      case T.METAL: this.color[i] = P.metal; break;
      case T.FLOOR: this.color[i] = tone(P.floor); break;
      case T.STREET: this.color[i] = this.cobble[i] ? tone(RENDER.facade.cobble) : tone(P.street); break;
      case T.PLAZA: {
        // Тон — у целой плиты (перевязка, как швы в paint), а не у каждого тайла: половинки плиты одного цвета.
        const PS = P.plazaSlab;
        const slab = Math.floor((x + (y & 1) * (PS.slab >> 1)) / PS.slab);
        const sj = (hash2(slab, y, seed ^ 0x5a1b) / 4294967296 - 0.5) * 2;
        this.color[i] = hsl(P.plaza.h, P.plaza.s, P.plaza.l + sj * P.plaza.noise);
        break;
      }
      case T.INTERIOR: {
        // По комнате (floorPlan), иначе жилое — доска (по полосе достатка), казённое — плитка.
        const st = this.floorPlan[i] || (map.zoneAtTile(x, y)?.kind === 'residential' ? this.floorStyle('studio', map.districtAt(x, y)) : FLOOR_CODE.tile);
        this.floor[i] = st;
        this.color[i] = this.floorColor(st, y, jit);
        break;
      }
      case T.COURTYARD: this.color[i] = tone(P.courtyard); break;
      case T.ARCH: this.color[i] = tone(P.arch); break;
      case T.DOOR: this.color[i] = P.doorFrame; break;
      case T.GATE: this.color[i] = P.gate; break;
      case T.BUNKER: this.color[i] = tone(P.bunker); break;
      case T.WASTE: this.color[i] = tone(P.waste); break;
      case T.BARRIER: {
        const d = this.decor[i];
        const F = RENDER.facade;
        if (d === DECOR_FLOOR) {
          // Под мебелью тюрьмы, академии и оборудованием лавок — пол комнаты.
          this.floor[i] = this.floorPlan[i] || FLOOR_CODE.tile;
          this.color[i] = this.floorColor(this.floor[i], y, jit);
          break;
        }
        this.color[i] = d === DECOR_WOOD ? F.wood : d === DECOR_KIOSK ? F.kiosk.body : d === DECOR_PLANTER ? F.planter.rim : d === DECOR_PLAZA ? tone(P.plaza) : d === DECOR_PAD ? tone(P.bunker) : P.barrier;
        break;
      }
      case T.SEWER: this.color[i] = tone(P.sewer); break;
      case T.SEWER_WATER: this.color[i] = tone(P.sewerWater); break;
      case T.SEWER_WALL: this.color[i] = tone(P.sewerWall); break;
      case T.ROCK: {
        // Уступы гор: выше — светлее и холоднее, на гребне — снег.
        const R = P.ridge;
        const lv = this.relief[i];
        if (lv >= R.snowLevel) this.color[i] = tone(R.snow);
        else this.color[i] = hsl(P.rock.h + lv * R.hueShift, P.rock.s + lv * R.satShift, P.rock.l + lv * R.light + jit * P.rock.noise);
        break;
      }
      case T.GARDEN: this.color[i] = tone(P.garden); break;
      case T.HEDGE: this.color[i] = tone(P.hedge); break;
      case T.TRENCH: this.color[i] = tone(P.trench); break;
      case T.CHASM: this.color[i] = tone(P.chasm); break;
      case T.DUGOUT_WALL: this.color[i] = tone(P.dugoutWall); break;
      case T.DUGOUT: this.color[i] = tone(P.dugoutFloor); break;
      case T.WATER: {
        // Мелководье: в 2 тайлах есть берег, пирс или набережная (плотина и скалы — не в счёт, там глубоко).
        let shallow = false;
        for (let dy = -2; dy <= 2 && !shallow; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const n = map.tileAt(x + dx, y + dy);
            if (n !== T.WATER && n !== T.DAM && n !== T.ROCK) {
              shallow = true;
              break;
            }
          }
        }
        this.color[i] = tone(shallow ? P.waterShallow : P.water);
        break;
      }
      case T.SHORE: this.color[i] = tone(P.shore); break;
      case T.DAM: this.color[i] = tone(P.dam); break;
      default: this.color[i] = '#f0f';
    }
  }

  /**
   * Чем покрыт тайл: проспект и Верхний город — тёсаный камень, Старый город — брусчатка, Слобода — старый асфальт,
   * переулки — булыжник (в Слободе — земля), площадь — гранит, полы — доска или бетон.
   */
  private materialOf(i: number, t: number): MaterialId | null {
    switch (t) {
      case T.STREET: return this.cobble[i] ? 'avenue' : BANDS[this.band[i]] === 'slum' ? 'asphalt' : 'setts';
      case T.FLOOR: return this.ground[i] && BANDS[this.band[i]] === 'slum' ? 'dirt' : 'cobble';
      case T.PLAZA: return 'granite';
      case T.COURTYARD: return 'cobble';
      case T.WASTE: case T.SHORE: case T.TRENCH: return 'dirt';
      case T.GARDEN: return 'grass';
      case T.BUNKER: case T.SEWER: case T.DAM: case T.ARCH: return 'concrete';
      case T.ROCK: return 'granite';
      case T.INTERIOR: {
        const f = this.floorPlan[i];
        return f === FLOOR_CODE.white || f === FLOOR_CODE.checker || f === FLOOR_CODE.tile ? null : f === FLOOR_CODE.concrete ? 'concrete' : 'wood';
      }
      default: return null;
    }
  }

  /** Текстуры покрытий: полосами одинаковых тайлов — узором по координатам мира (у соседних кусков совпадает). */
  private textures(ctx: CanvasRenderingContext2D, tx0: number, ty0: number, tx1: number, ty1: number, ox: number, oy: number, s: number, pick: (i: number) => number): void {
    if (typeof document === 'undefined') return;
    const w = this.map.width;
    const smooth = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;
    for (let m = 1; m < MATERIAL.length; m++) {
      let set = false;
      for (let ty = ty0; ty <= ty1; ty++) {
        const y0 = this.ys[ty - ty0];
        const hgt = this.ys[ty - ty0 + 1] - y0;
        for (let tx = tx0; tx <= tx1; tx++) {
          if (pick(ty * w + tx) !== m) continue;
          const a = tx;
          while (tx < tx1 && pick(ty * w + tx + 1) === m) tx++;
          if (!set) {
            const p = materialPattern(ctx, MATERIAL[m]!, ox, oy, s);
            if (!p) break;
            ctx.fillStyle = p;
            set = true;
          }
          const x0 = this.xs[a - tx0];
          ctx.fillRect(x0, y0, this.xs[tx - tx0 + 1] - x0, hgt);
        }
      }
    }
    ctx.imageSmoothingEnabled = smooth;
  }

  /** Центры труб в координатах мира (дымок из труб — world/Ambience). */
  chimneyPoints(): { x: number; y: number }[] {
    const out: { x: number; y: number }[] = [];
    const w = this.map.width;
    const ts = this.map.tileSize;
    for (let i = 0; i < this.chimney.length; i++) if (this.chimney[i]) out.push({ x: ((i % w) + 0.5) * ts, y: (Math.floor(i / w) + 0.5) * ts });
    return out;
  }

  /** Трубы: на каждом крупном доме одна, на скате, не на краю. */
  private placeChimneys(seed: number): void {
    const w = this.map.width;
    for (const l of this.lots) {
      if (l.tiles < 12 || hash2(l.id, 5, seed) % 3 === 0) continue;
      const x = l.x0 + 1 + (hash2(l.id, 6, seed) % Math.max(1, l.x1 - l.x0 - 1));
      const y = l.y0 + 1 + (hash2(l.id, 7, seed) % Math.max(1, l.y1 - l.y0 - 1));
      if (this.parcel[y * w + x] === l.id) this.chimney[y * w + x] = 1;
    }
  }


  /** Куски карты в кэше (LRU: порядок вставки в Map), ключ — кусок, уровень масштаба и солнце (SunState.key). */
  private readonly chunks = new Map<string, Chunk>();
  /** Последний построенный ключ куска на уровне масштаба (`cx,cy,q`): пока новый не готов — показывается он. */
  private readonly recent = new Map<string, string>();
  /** Все тайлы дверей — их состояние меняется, рисуются поверх кэша каждый кадр. */
  private readonly doorTiles: number[] = [];

  /**
   * Видимая часть карты. Куски по MAP_CACHE.chunk тайлов рисуются один раз в холст на уровне
   * масштаба (ближайший не меньше текущего из MAP_CACHE.levels) и дальше только копируются —
   * тысячи заливок на кадр превращаются в пару десятков drawImage (при прицеле камера отъезжает,
   * тайлов на экране больше — раньше из-за этого кадр проседал). Не больше buildPerFrame новых
   * кусков за кадр: остальные этот кадр — растянутым куском другого уровня, если он есть, иначе
   * напрямую. Двери — поверх, по состоянию. f — доля суток для теней от солнца (null — без теней: канализация);
   * солнце сдвинулось на шаг — куски строятся заново, до готовности виден прежний. sunDim — доля, на которую тени
   * бледнее (облачность погоды, ступенями — как у восхода).
   */
  draw(ctx: CanvasRenderingContext2D, v: View, f: number | null = null, sunDim = 0): void {
    const map = this.map;
    const ts = map.tileSize;
    const s = v.scale;
    const tx0 = Math.max(0, Math.floor(v.left / ts));
    const ty0 = Math.max(0, Math.floor(v.top / ts));
    const tx1 = Math.min(map.width - 1, Math.floor((v.left + v.width / s) / ts));
    const ty1 = Math.min(map.height - 1, Math.floor((v.top + v.height / s) / ts));
    if (tx1 < tx0 || ty1 < ty0) return;
    if (typeof document === 'undefined') {
      this.paint(ctx, tx0, ty0, tx1, ty1, v.left, v.top, s, true);
      return;
    }
    const C = RENDER.mapCache;
    let q: number = C.levels[C.levels.length - 1];
    for (const l of C.levels) {
      if (l >= s - 1e-6) {
        q = l;
        break;
      }
    }
    const n = C.chunk;
    let budget: number = C.buildPerFrame;
    // Солнце сдвинулось — прежний кусок ещё есть: обновлять понемногу (refreshPerFrame), пока виден прежний.
    let refresh: number = C.refreshPerFrame;
    const sun = f === null ? null : this.shadows.sunAt(f, sunDim);
    const sk = sun ? sun.key : -1;
    for (let cy = Math.floor(ty0 / n); cy <= Math.floor(ty1 / n); cy++) {
      for (let cx = Math.floor(tx0 / n); cx <= Math.floor(tx1 / n); cx++) {
        const ax = cx * n;
        const ay = cy * n;
        const bx = Math.min(map.width, ax + n);
        const by = Math.min(map.height, ay + n);
        const dx0 = Math.round((ax * ts - v.left) * s);
        const dy0 = Math.round((ay * ts - v.top) * s);
        const dx1 = Math.round((bx * ts - v.left) * s);
        const dy1 = Math.round((by * ts - v.top) * s);
        const key = `${cx},${cy},${q},${sk}${this.flowing ? 'w' : ''}`;
        let c = this.chunks.get(key);
        if (c) {
          // LRU: свежий — в конец.
          this.chunks.delete(key);
          this.chunks.set(key, c);
        } else {
          const prev = this.recent.get(`${cx},${cy},${q}`);
          const stale = prev !== undefined && this.chunks.has(prev);
          if (stale ? refresh > 0 : budget > 0) {
            if (stale) refresh--;
            else budget--;
            c = this.buildChunk(cx, cy, ax, ay, bx, by, q, sun);
            this.chunks.set(key, c);
            this.recent.set(`${cx},${cy},${q}`, key);
            if (this.chunks.size > C.max) this.chunks.delete(this.chunks.keys().next().value as string);
          }
        }
        // Нет в кэше и бюджет исчерпан — тот же кусок при прежнем солнце или другого уровня (камера только что
        // сменила масштаб: чуть мягче или резче один-два кадра лучше, чем рисовать десяток кусков напрямую).
        c ??= this.fallback(cx, cy, q);
        if (c) ctx.drawImage(c.canvas, dx0, dy0, dx1 - dx0, dy1 - dy0);
        else this.paint(ctx, Math.max(ax, tx0), Math.max(ay, ty0), Math.min(bx - 1, tx1), Math.min(by - 1, ty1), v.left, v.top, s, false);
      }
    }
    if (this.doorView) this.doorView(ctx, v);
    else this.drawDoors(ctx, v, tx0, ty0, tx1, ty1);
  }

  /** Двери створками, с плавным ходом (world/DoorRenderer.ts) — ставит игра; null — простые полотна (карта, листы). */
  doorView: ((ctx: CanvasRenderingContext2D, v: View) => void) | null = null;

  /**
   * Горящие окна ночью (после Lighting): стекло светится тёплым поверх затемнения. glow — 0..1 (свет ламп суток),
   * f — доля суток (у каждого окна свой час отбоя — windowOn).
   */
  /** only — какие окна (тайл стены): с крышами в игре горят только окна дома игрока в разрезе (фасады — RoofLayer). */
  drawLitWindows(ctx: CanvasRenderingContext2D, v: View, glow: number, f: number, only: ((tx: number, ty: number) => boolean) | null = null): void {
    const LW = LIGHTING.window;
    const a = glow * LW.glow;
    if (a <= 0.02) return;
    const ts = this.map.tileSize;
    const s = v.scale;
    const tx0 = Math.floor(v.left / ts) - 1;
    const ty0 = Math.floor(v.top / ts) - 1;
    const tx1 = Math.ceil((v.left + v.width / s) / ts) + 1;
    const ty1 = Math.ceil((v.top + v.height / s) / ts) + 1;
    const X = (wx: number) => Math.round((wx - v.left) * s);
    const Y = (wy: number) => Math.round((wy - v.top) * s);
    ctx.globalAlpha = a;
    ctx.fillStyle = LW.glass;
    for (const o of this.litWindows) {
      if (o.x < tx0 || o.x > tx1 || o.y < ty0 || o.y > ty1 || !windowOn(o, f) || (only && !only(o.x, o.y))) continue;
      fillWindowGlass(ctx, o, X(o.x * ts), Y(o.y * ts), X((o.x + 1) * ts), Y((o.y + 1) * ts));
    }
    ctx.globalAlpha = 1;
  }

  /** Последний построенный кусок (cx, cy): на уровне q (прежнее солнце), иначе на ближайшем к q уровне. */
  private fallback(cx: number, cy: number, q: number): Chunk | undefined {
    const L = RENDER.mapCache.levels;
    const i = L.indexOf(q);
    for (let d = 0; d < L.length; d++) {
      for (const j of d === 0 ? [i] : [i + d, i - d]) {
        if (j < 0 || j >= L.length) continue;
        const key = this.recent.get(`${cx},${cy},${L[j]}`);
        const c = key === undefined ? undefined : this.chunks.get(key);
        if (c) return c;
      }
    }
    return undefined;
  }

  /** Кусок карты в холст на масштабе q (двери — только основой, полотно рисуется поверх), с тенями от солнца sun. */
  private buildChunk(cx: number, cy: number, ax: number, ay: number, bx: number, by: number, q: number, sun: SunState | null): Chunk {
    const ts = this.map.tileSize;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round((bx - ax) * ts * q));
    canvas.height = Math.max(1, Math.round((by - ay) * ts * q));
    const g = canvas.getContext('2d')!;
    this.paint(g, ax, ay, bx - 1, by - 1, ax * ts, ay * ts, q, false);
    if (sun) this.shadows.paint(g, ax, ay, bx, by, q, sun);
    return { canvas, cx, cy };
  }

  /** Полотна дверей по их текущему состоянию (закрыта, открыта, заперта). */
  private drawDoors(ctx: CanvasRenderingContext2D, v: View, tx0: number, ty0: number, tx1: number, ty1: number): void {
    const map = this.map;
    const ts = map.tileSize;
    const s = v.scale;
    const w = map.width;
    const P = RENDER.tiles;
    const inset = Math.max(1, Math.round(2 * s));
    for (const i of this.doorTiles) {
      const tx = i % w;
      const ty = (i - tx) / w;
      if (tx < tx0 || tx > tx1 || ty < ty0 || ty > ty1) continue;
      const x0 = Math.round((tx * ts - v.left) * s);
      const y0 = Math.round((ty * ts - v.top) * s);
      const cw = Math.round(((tx + 1) * ts - v.left) * s) - x0;
      const ch = Math.round(((ty + 1) * ts - v.top) * s) - y0;
      this.doorFace(ctx, i, x0, y0, cw, ch, inset, P);
    }
  }

  private doorFace(ctx: CanvasRenderingContext2D, i: number, x0: number, y0: number, cw: number, ch: number, inset: number, P: typeof RENDER.tiles): void {
    const map = this.map;
    if (map.doorClosed[i]) {
      ctx.fillStyle = P.door;
      ctx.fillRect(x0 + inset, y0 + inset, cw - inset * 2, ch - inset * 2);
      if (map.doorLocked[i]) {
        ctx.fillStyle = P.doorLocked;
        ctx.fillRect(x0 + inset, y0 + (ch >> 1) - inset, cw - inset * 2, inset * 2);
      }
    } else {
      ctx.fillStyle = P.doorOpen;
      ctx.fillRect(x0 + inset, y0 + inset, cw - inset * 2, ch - inset * 2);
    }
  }

  /**
   * Нарисовать тайлы tx0..tx1 × ty0..ty1: мировая точка (ox, oy) — в (0, 0) холста, s — пикселей на
   * пиксель мира; координаты округляются — без щелей. doors — рисовать и полотна дверей.
   */
  private paint(ctx: CanvasRenderingContext2D, tx0: number, ty0: number, tx1: number, ty1: number, ox: number, oy: number, s: number, doors: boolean): void {
    const map = this.map;
    const ts = map.tileSize;
    const w = map.width;
    if (tx1 < tx0 || ty1 < ty0) return;
    const cols = tx1 - tx0 + 2;
    const rows = ty1 - ty0 + 2;
    if (this.xs.length < cols) this.xs = new Float64Array(cols);
    if (this.ys.length < rows) this.ys = new Float64Array(rows);
    for (let k = 0; k < cols; k++) this.xs[k] = Math.round(((tx0 + k) * ts - ox) * s);
    for (let k = 0; k < rows; k++) this.ys[k] = Math.round(((ty0 + k) * ts - oy) * s);
    const xs = this.xs;
    const ys = this.ys;
    const px = (world: number) => Math.max(1, Math.round(world * s));
    const P = RENDER.tiles;

    // 1. Базовая заливка.
    for (let ty = ty0; ty <= ty1; ty++) {
      const r = ty - ty0;
      const y0 = ys[r];
      const hgt = ys[r + 1] - y0;
      for (let tx = tx0; tx <= tx1; tx++) {
        const c = tx - tx0;
        ctx.fillStyle = this.color[ty * w + tx];
        ctx.fillRect(xs[c], y0, xs[c + 1] - xs[c], hgt);
      }
    }

    // Земля, песок, трава и вода — плавными пятнами, без клеток.
    this.soft.paint(ctx, tx0, ty0, tx1, ty1, xs[0], ys[0], xs[cols - 1], ys[rows - 1], s);
    this.textures(ctx, tx0, ty0, tx1, ty1, ox, oy, s, (i) => this.material[i]);
    this.soft.shoreline(ctx, xs[0], ys[0], xs[cols - 1], ys[rows - 1]);

    // 2. Детали по типам.
    const line = px(1);
    const shadow = px(P.shadowSize);
    for (let ty = ty0; ty <= ty1; ty++) {
      const r = ty - ty0;
      const y0 = ys[r];
      const y1 = ys[r + 1];
      for (let tx = tx0; tx <= tx1; tx++) {
        const c = tx - tx0;
        const x0 = xs[c];
        const x1 = xs[c + 1];
        const i = ty * w + tx;
        const t = map.tiles[i];
        const e = this.edges[i];
        const hv = this.noise[i];
        const cw = x1 - x0;
        const ch = y1 - y0;
        switch (t) {
          case T.WALL: {
            const part = this.roofPart[i];
            if ((part & 7) === 6) {
              this.facadeWall(ctx, i, tx, ty, x0, y0, x1, y1, e, line, px);
              continue;
            }
            if ((part & 7) === 4) {
              // Стена жилого дома: контур со стороны улицы и комнаты.
              if (e) {
                ctx.fillStyle = P.houseWallLine;
                if (e & 1) ctx.fillRect(x0, y0, cw, line);
                if (e & 4) ctx.fillRect(x0, y1 - line, cw, line);
                if (e & 8) ctx.fillRect(x0, y0, line, ch);
                if (e & 2) ctx.fillRect(x1 - line, y0, line, ch);
              }
              continue;
            }
            if ((part & 7) === 5) {
              // Руины: ряды кирпича со смещением, выщербленная кромка.
              ctx.fillStyle = P.ruinBrick;
              ctx.fillRect(x0, y0 + (ch >> 1), cw, line);
              ctx.fillRect(x0 + ((ty & 1) ? cw >> 1 : 0), y0, line, ch >> 1);
              ctx.fillRect(x0 + ((ty & 1) ? 0 : cw >> 1), y0 + (ch >> 1), line, ch >> 1);
              if (e) {
                ctx.fillStyle = P.ruinEdge;
                if (e & 1) ctx.fillRect(x0, y0, cw, line * 2);
                if (e & 4) ctx.fillRect(x0, y1 - line * 2, cw, line * 2);
                if (e & 8) ctx.fillRect(x0, y0, line * 2, ch);
                if (e & 2) ctx.fillRect(x1 - line * 2, y0, line * 2, ch);
              }
              continue;
            }
            // Черепица: штрихи поперёк ската; конёк — светлая линия.
            if (part) {
              const alongX = (part & 8) !== 0;
              ctx.fillStyle = P.roofTile;
              if (alongX) ctx.fillRect(x0 + (cw >> 1), y0, line, ch);
              else ctx.fillRect(x0, y0 + (ch >> 1), cw, line);
              if ((part & 7) === 3) {
                ctx.fillStyle = P.roofRidge;
                if (alongX) ctx.fillRect(x0, y0 + (ch >> 1) - line, cw, line * 2);
                else ctx.fillRect(x0 + (cw >> 1) - line, y0, line * 2, ch);
              }
            }
            if (this.chimney[i]) {
              ctx.fillStyle = P.chimney;
              ctx.fillRect(x0 + (cw >> 2), y0 + (ch >> 2), cw >> 1, ch >> 1);
              ctx.fillStyle = P.chimneyTop;
              ctx.fillRect(x0 + (cw >> 2) + line, y0 + (ch >> 2) + line, (cw >> 1) - line * 2, (ch >> 1) - line * 2);
            }
            // Швы между домами и карниз у края крыши.
            ctx.fillStyle = P.roofSeam;
            if (tx + 1 < w && map.tiles[i + 1] === T.WALL && this.parcel[i + 1] !== this.parcel[i]) ctx.fillRect(x1 - line, y0, line, ch);
            if (ty + 1 < map.height && map.tiles[i + w] === T.WALL && this.parcel[i + w] !== this.parcel[i]) ctx.fillRect(x0, y1 - line, cw, line);
            if (e) {
              ctx.fillStyle = P.roofEdge;
              if (e & 1) ctx.fillRect(x0, y0, cw, line * 2);
              if (e & 4) ctx.fillRect(x0, y1 - line * 2, cw, line * 2);
              if (e & 8) ctx.fillRect(x0, y0, line * 2, ch);
              if (e & 2) ctx.fillRect(x1 - line * 2, y0, line * 2, ch);
            }
            continue;
          }
          case T.METAL:
            ctx.fillStyle = P.metalLine;
            ctx.fillRect(x0 + (cw >> 1), y0, line, ch);
            if (e & 1) ctx.fillRect(x0, y0, cw, line * 2);
            if (e & 4) ctx.fillRect(x0, y1 - line * 2, cw, line * 2);
            if (e & 8) ctx.fillRect(x0, y0, line * 2, ch);
            if (e & 2) ctx.fillRect(x1 - line * 2, y0, line * 2, ch);
            continue;
          case T.BARRIER: {
            if (this.decor[i] === DECOR_FLOOR) {
              this.floorDetail(ctx, i, tx, ty, x0, y0, cw, ch, hv, line, px);
              continue;
            }
            if (this.decor[i]) {
              this.decorTile(ctx, i, x0, y0, cw, ch, hv, line, px);
              continue;
            }
            const b = px(1.5);
            ctx.fillStyle = P.barrierEdge;
            ctx.fillRect(x0, y1 - b, cw, b);
            ctx.fillRect(x1 - b, y0, b, ch);
            ctx.fillStyle = P.barrierTop;
            ctx.fillRect(x0, y0, cw, b);
            ctx.fillRect(x0, y0, b, ch);
            continue;
          }
          case T.HEDGE: {
            // Листва: пятна светлее и темнее, тень снизу.
            ctx.fillStyle = P.hedgeLeaf;
            ctx.fillRect(x0 + px((hv & 7) + 2), y0 + px(((hv >> 3) & 7) + 2), px(5), px(4));
            ctx.fillRect(x0 + px(((hv >> 6) & 7) + 1), y0 + px(((hv >> 9) & 7) + 4), px(4), px(4));
            ctx.fillStyle = P.hedgeShade;
            ctx.fillRect(x0, y1 - px(2), cw, px(2));
            continue;
          }
          case T.GARDEN:
            ctx.fillStyle = P.gardenBlade;
            ctx.fillRect(x0 + px((hv & 15) * 0.8), y0 + px(((hv >> 4) & 15) * 0.8), px(1), px(3));
            ctx.fillRect(x0 + px(((hv >> 8) & 15) * 0.8), y0 + px(((hv >> 12) & 15) * 0.8), px(1), px(2));
            break;
          case T.SEWER_WALL:
            // Кирпичная кладка со смещением рядов; кромка у прохода.
            ctx.fillStyle = P.sewerBrick;
            ctx.fillRect(x0, y0 + (ch >> 1), cw, line);
            ctx.fillRect(x0 + ((ty & 1) ? cw >> 1 : 0), y0, line, ch >> 1);
            ctx.fillRect(x0 + ((ty & 1) ? 0 : cw >> 1), y0 + (ch >> 1), line, ch >> 1);
            if (e) {
              ctx.fillStyle = P.sewerWallEdge;
              if (e & 1) ctx.fillRect(x0, y0, cw, line * 2);
              if (e & 4) ctx.fillRect(x0, y1 - line * 2, cw, line * 2);
              if (e & 8) ctx.fillRect(x0, y0, line * 2, ch);
              if (e & 2) ctx.fillRect(x1 - line * 2, y0, line * 2, ch);
            }
            continue;
          case T.SEWER:
            ctx.fillStyle = P.sewerLine;
            if ((tx % 3) === 0) ctx.fillRect(x0, y0, line, ch);
            if ((ty % 3) === 0) ctx.fillRect(x0, y0, cw, line);
            break;
          case T.SEWER_WATER:
            // Струи стока вдоль тоннеля.
            ctx.fillStyle = P.sewerFlow;
            ctx.fillRect(x0 + px((hv & 7) * 1.5), y0 + px(((hv >> 3) & 7) * 1.5), px(5), px(1));
            ctx.fillRect(x0 + px(((hv >> 6) & 7) * 1.5), y0 + px(((hv >> 9) & 7) * 1.5), px(1), px(4));
            break;
          case T.BUNKER:
            ctx.fillStyle = P.bunkerLine;
            if ((tx & 1) === 0) ctx.fillRect(x0, y0, line, ch);
            if ((ty & 1) === 0) ctx.fillRect(x0, y0, cw, line);
            break;
          case T.TRENCH: {
            // Дощатый настил поперёк канала и бруствер из мешков по кромке (там, где рядом не траншея).
            ctx.fillStyle = P.trenchPlank;
            ctx.fillRect(x0, y0 + (ch >> 1), cw, line);
            if ((hv & 3) === 0) ctx.fillRect(x0 + px((hv >> 2) & 7), y0, line, ch);
            const bag = px(3);
            const dirs = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
            for (const [dx, dy] of dirs) {
              const nt = map.tileAt(tx + dx, ty + dy);
              if (nt === T.TRENCH || nt === T.DUGOUT || nt === T.DUGOUT_WALL) continue;
              const bx = dx > 0 ? x1 - bag : x0;
              const by = dy > 0 ? y1 - bag : y0;
              const bw = dx !== 0 ? bag : cw;
              const bh = dy !== 0 ? bag : ch;
              ctx.fillStyle = P.trenchBag;
              ctx.fillRect(bx, by, bw, bh);
              ctx.fillStyle = P.trenchBagDark;
              if (dx !== 0) ctx.fillRect(dx > 0 ? bx + bag - line : bx, by, line, bh);
              else ctx.fillRect(bx, dy > 0 ? by + bag - line : by, bw, line);
              // Швы между мешками.
              ctx.fillStyle = P.trenchBagLight;
              if (dx !== 0) ctx.fillRect(bx, by + (ch >> 1), bw, line);
              else ctx.fillRect(bx + (cw >> 1), by, line, bh);
            }
            continue;
          }
          case T.DUGOUT_WALL: {
            // Сруб: брёвна вдоль стены (стена шире по горизонтали — брёвна лежат, иначе стоят), швы и блики,
            // на открытых концах — светлые торцы.
            const horiz = map.tileAt(tx - 1, ty) === T.DUGOUT_WALL || map.tileAt(tx + 1, ty) === T.DUGOUT_WALL;
            const third = Math.max(line, Math.round((horiz ? ch : cw) / 3));
            for (let k = 1; k < 3; k++) {
              ctx.fillStyle = P.dugoutSeam;
              if (horiz) ctx.fillRect(x0, y0 + third * k - line, cw, line);
              else ctx.fillRect(x0 + third * k - line, y0, line, ch);
              ctx.fillStyle = P.dugoutLight;
              if (horiz) ctx.fillRect(x0, y0 + third * (k - 1) + line, cw, line);
              else ctx.fillRect(x0 + third * (k - 1) + line, y0, line, ch);
            }
            ctx.fillStyle = P.dugoutLight;
            if (horiz) ctx.fillRect(x0, y0 + third * 2 + line, cw, line);
            else ctx.fillRect(x0 + third * 2 + line, y0, line, ch);
            ctx.fillStyle = P.dugoutEnd;
            const cap = px(3);
            if (horiz) {
              if (e & 8) ctx.fillRect(x0, y0, cap, ch);
              if (e & 2) ctx.fillRect(x1 - cap, y0, cap, ch);
            } else {
              if (e & 1) ctx.fillRect(x0, y0, cw, cap);
              if (e & 4) ctx.fillRect(x0, y1 - cap, cw, cap);
            }
            continue;
          }
          case T.DUGOUT: {
            // Доски: стык посередине и вразбежку; в проёме между срубами — мешки с песком по бокам.
            ctx.fillStyle = P.dugoutPlank;
            ctx.fillRect(x0, y0 + (ch >> 1), cw, line);
            ctx.fillRect(x0 + px(2 + (hv & 7)), y0, line, ch >> 1);
            ctx.fillRect(x0 + px(2 + ((hv >> 4) & 7)), y0 + (ch >> 1), line, ch - (ch >> 1));
            // Порог (клетка пола, у которой есть сосед снаружи): мешки вдоль примыкающих стен сруба — косяки проёма.
            const nW = map.tileAt(tx - 1, ty);
            const nE = map.tileAt(tx + 1, ty);
            const nN = map.tileAt(tx, ty - 1);
            const nS = map.tileAt(tx, ty + 1);
            const outside = (n: number) => n !== T.DUGOUT && n !== T.DUGOUT_WALL;
            if (outside(nW) || outside(nE) || outside(nN) || outside(nS)) {
              const bag = px(3);
              ctx.fillStyle = P.dugoutBag;
              if (nN === T.DUGOUT_WALL) ctx.fillRect(x0, y0, cw, bag);
              if (nS === T.DUGOUT_WALL) ctx.fillRect(x0, y1 - bag, cw, bag);
              if (nW === T.DUGOUT_WALL) ctx.fillRect(x0, y0, bag, ch);
              if (nE === T.DUGOUT_WALL) ctx.fillRect(x1 - bag, y0, bag, ch);
              ctx.fillStyle = P.dugoutBagShade;
              if (nN === T.DUGOUT_WALL) ctx.fillRect(x0, y0 + bag - line, cw, line);
              if (nS === T.DUGOUT_WALL) ctx.fillRect(x0, y1 - bag, cw, line);
              if (nW === T.DUGOUT_WALL) ctx.fillRect(x0 + bag - line, y0, line, ch);
              if (nE === T.DUGOUT_WALL) ctx.fillRect(x1 - bag, y0, line, ch);
            }
            break;
          }
          case T.WATER: {
            // Рябь — короткие блики вразбежку; у берега — светлая кромка пены.
            // С лучами воду оживляет видеокарта.
            if (!this.flowing) {
              ctx.fillStyle = P.waterRipple;
              ctx.fillRect(x0 + px((hv & 7) + 2), y0 + px(((hv >> 3) & 7) + 3), px(5), line);
              ctx.fillRect(x0 + px(((hv >> 6) & 7) + 1), y0 + px(((hv >> 9) & 7) + 6), px(3), line);
            }
            ctx.fillStyle = P.waterShore;
            const foam = px(2);
            // У песка и земли кромка рваная — её рисует softGround.
            const edge = typeof document === 'undefined' ? (t: number) => t !== T.WATER : (t: number) => !isSoft(t);
            if (edge(map.tileAt(tx, ty - 1))) ctx.fillRect(x0, y0, cw, foam);
            if (edge(map.tileAt(tx, ty + 1))) ctx.fillRect(x0, y1 - foam, cw, foam);
            if (edge(map.tileAt(tx - 1, ty))) ctx.fillRect(x0, y0, foam, ch);
            if (edge(map.tileAt(tx + 1, ty))) ctx.fillRect(x1 - foam, y0, foam, ch);
            continue;
          }
          case T.SHORE: {
            // Галька вразбежку.
            ctx.fillStyle = P.shorePebble;
            ctx.fillRect(x0 + px((hv & 7) + 2), y0 + px(((hv >> 3) & 7) + 2), px(2), px(2));
            ctx.fillRect(x0 + px(((hv >> 6) & 7) + 4), y0 + px(((hv >> 9) & 7) + 6), px(3), px(2));
            continue;
          }
          case T.DAM: {
            // Бетонные плиты откоса: горизонтальный шов, вертикальный вразбежку; тень у воды.
            ctx.fillStyle = P.damSeam;
            ctx.fillRect(x0, y0 + (ch >> 1), cw, line);
            ctx.fillRect(x0 + ((ty & 1) ? cw >> 1 : 0), y0, line, ch);
            ctx.fillStyle = P.damShade;
            if (map.tileAt(tx + 1, ty) === T.WATER) ctx.fillRect(x1 - px(3), y0, px(3), ch);
            if (map.tileAt(tx - 1, ty) === T.WATER) ctx.fillRect(x0, y0, px(3), ch);
            continue;
          }
          case T.CHASM: {
            // Чёрная щель: осыпающаяся кромка там, где рядом твёрдая земля, трещины в глубине.
            ctx.fillStyle = P.chasmCrack;
            ctx.fillRect(x0 + px((hv & 7) + 2), y0 + px(((hv >> 3) & 7) + 3), px(5), line);
            ctx.fillRect(x0 + px(((hv >> 6) & 7) + 2), y0 + px(((hv >> 9) & 7) + 2), line, px(4));
            ctx.fillStyle = P.chasmRim;
            const rimW = px(2);
            if (map.tileAt(tx, ty - 1) !== T.CHASM) ctx.fillRect(x0, y0, cw, rimW);
            if (map.tileAt(tx, ty + 1) !== T.CHASM) ctx.fillRect(x0, y1 - rimW, cw, rimW);
            if (map.tileAt(tx - 1, ty) !== T.CHASM) ctx.fillRect(x0, y0, rimW, ch);
            if (map.tileAt(tx + 1, ty) !== T.CHASM) ctx.fillRect(x1 - rimW, y0, rimW, ch);
            continue;
          }
          case T.ROCK: {
            // Трещины и камни.
            ctx.fillStyle = P.rockCrack;
            ctx.fillRect(x0 + px((hv & 15) * 0.8), y0 + px(((hv >> 4) & 15) * 0.8), px(4), px(1));
            ctx.fillRect(x0 + px(((hv >> 8) & 15) * 0.8), y0 + px(((hv >> 12) & 15) * 0.8), px(1), px(3));
            // Уступы: обрыв к нижнему соседу с юга и востока — тень, с севера и запада — светлая кромка.
            const R = P.ridge;
            const lv = this.relief[i];
            const lower = (j: number) => j >= 0 && j < this.relief.length && this.relief[j] < lv;
            const cliff = px(R.cliffSize);
            ctx.fillStyle = R.cliff;
            if (ty + 1 < map.height && lower(i + w)) ctx.fillRect(x0, y1 - cliff, cw, cliff);
            if (tx + 1 < w && lower(i + 1)) ctx.fillRect(x1 - cliff + line, y0, cliff - line, ch);
            ctx.fillStyle = R.rim;
            if (ty > 0 && lower(i - w)) ctx.fillRect(x0, y0, cw, line * 2);
            if (tx > 0 && lower(i - 1)) ctx.fillRect(x0, y0, line * 2, ch);
            if (lv === 0) {
              ctx.fillStyle = R.scree;
              ctx.fillRect(x0 + px(((hv >> 16) & 7) + 3), y0 + px(((hv >> 19) & 7) + 3), px(2), px(2));
              ctx.fillRect(x0 + px(((hv >> 22) & 7) + 2), y0 + px(((hv >> 25) & 7) + 5), px(3), px(2));
            }
            continue;
          }
          case T.FLOOR:
          case T.WASTE:
          case T.COURTYARD:
            ctx.fillStyle = P.speckle;
            ctx.fillRect(x0 + px((hv & 15) * 0.8), y0 + px(((hv >> 4) & 15) * 0.8), px(2), px(2));
            ctx.fillRect(x0 + px(((hv >> 8) & 15) * 0.8), y0 + px(((hv >> 12) & 15) * 0.8), px(3), px(1));
            if (this.ground[i]) this.groundDetail(ctx, i, tx, ty, x0, y0, cw, ch, px);
            break;
          case T.STREET:
            if (this.cobble[i] && typeof document === 'undefined') {
              // Брусчатка без текстур (нет холста): ряды камней со швами вразбежку.
              const C = RENDER.facade.cobble;
              ctx.fillStyle = C.joint;
              const sh = px(C.h2);
              for (let yy = 0; yy < ch; yy += sh) {
                ctx.fillRect(x0, y0 + yy, cw, line);
                const off = ((ty * 16 + yy / Math.max(1, s)) / C.h2) & 1 ? px(C.w / 2) : 0;
                for (let xx = off; xx < cw; xx += px(C.w)) ctx.fillRect(x0 + xx, y0 + yy, line, Math.min(sh, ch - yy));
              }
            } else if (hv % 9 === 0) {
              ctx.fillStyle = P.speckle;
              ctx.fillRect(x0 + px((hv >> 4) & 7), y0 + px((hv >> 8) & 15), px(6), px(1));
            }
            this.groundDetail(ctx, i, tx, ty, x0, y0, cw, ch, px);
            break;
          case T.PLAZA:
            this.plazaSlabs(ctx, tx, ty, x0, y0, cw, ch, line);
            break;
          case T.INTERIOR:
            this.floorDetail(ctx, i, tx, ty, x0, y0, cw, ch, hv, line, px);
            break;
          case T.ARCH:
            this.archway(ctx, tx, ty, x0, y0, cw, ch, line, px);
            break;
          case T.DOOR:
            // Закрытая — полотно двери, открытая — проём, запертая — с красной полосой (в кэше — поверх).
            if (doors) this.doorFace(ctx, i, x0, y0, cw, ch, px(2), P);
            break;
          case T.GATE:
            ctx.fillStyle = P.gateStripe;
            for (let k = 0; k < 4; k++) ctx.fillRect(x0 + ((cw * k) >> 2), y0 + ((ch * k) >> 2), cw >> 3, ch >> 2);
            break;
        }
        // Контактная тень у подножия стен (с любой стороны; солнечные тени — ShadowRenderer).
        if (e & 15) {
          ctx.fillStyle = P.shadow;
          if (e & 1) ctx.fillRect(x0, y0, cw, shadow);
          if (e & 4) ctx.fillRect(x0, y1 - shadow, cw, shadow);
          if (e & 8) ctx.fillRect(x0, y0, shadow, ch);
          if (e & 2) ctx.fillRect(x1 - shadow, y0, shadow, ch);
        }
      }
    }
    // Зерно — поверх тротуаров, заплат и луж: у камня и плит нет ровных заливок.
    this.textures(ctx, tx0, ty0, tx1, ty1, ox, oy, s, (i) => (this.walk[i] ? GRAIN : 0));
    // 3. Поверх тайлов: маркизы и вывески лавок, окошки и вывески ларьков.
    this.overlays(ctx, tx0, ty0, tx1, ty1, ox, oy, s);
  }

  /**
   * Плиты площади в перевязку (а не сетка по каждому тайлу): шов сверху у каждого ряда, сбоку — раз в плиту, ряды со
   * сдвигом на полплиты; часть плит потёрта (светлее) — целой плитой.
   */
  private plazaSlabs(ctx: CanvasRenderingContext2D, tx: number, ty: number, x0: number, y0: number, cw: number, ch: number, line: number): void {
    const P = RENDER.tiles;
    const PS = P.plazaSlab;
    const col = tx + (ty & 1) * (PS.slab >> 1);
    const slab = Math.floor(col / PS.slab);
    if ((((slab * 73856093) ^ (ty * 19349663)) >>> 0) % PS.wornEvery === 0) {
      ctx.fillStyle = PS.worn;
      ctx.fillRect(x0, y0, cw, ch);
    }
    ctx.fillStyle = P.plazaLine;
    ctx.fillRect(x0, y0, cw, line);
    if (col % PS.slab === 0) ctx.fillRect(x0, y0, line, ch);
  }

  /** Мостовая тайла улицы или переулка: тротуар с бордюром и россыпь (world/streetDetail.ts) по полосе достатка. */
  private groundDetail(ctx: CanvasRenderingContext2D, i: number, tx: number, ty: number, x0: number, y0: number, cw: number, ch: number, px: (w: number) => number): void {
    const S = RENDER.street;
    const B = S.bands[BANDS[this.band[i]]];
    const avenue = this.cobble[i] === 1;
    const c = avenue ? S.avenueWalk : B.walk;
    const jit = (hash2(tx >> 1, ty >> 1, (this.map.seed | 0) ^ 0x3e11) / 4294967296 - 0.5) * 2;
    paintGround(ctx, x0, y0, cw, ch, px, tx, ty, this.map.seed | 0, this.walk[i], B, { avenue, alley: this.ground[i] === 2, walkColor: hsl(c.h, c.s, c.l + jit * c.noise) }, this.map.tileSize);
  }

  /**
   * Лужи мостовой всей карты (px мира: левый верх и ряды пиксельного эллипса) — те же, что запечены в куски; в дождь
   * в них рябь (world/WeatherRenderer).
   */
  streetPuddles(): { x: number; y: number; rows: readonly number[] }[] {
    const map = this.map;
    const ts = map.tileSize;
    const out: { x: number; y: number; rows: readonly number[] }[] = [];
    for (let i = 0; i < this.ground.length; i++) {
      if (!this.ground[i]) continue;
      const tx = i % map.width;
      const ty = (i / map.width) | 0;
      const B = RENDER.street.bands[BANDS[this.band[i]]];
      const p = puddleOf(tx, ty, map.seed | 0, this.walk[i], B, { avenue: this.cobble[i] === 1, alley: this.ground[i] === 2 }, ts);
      if (p) out.push({ x: tx * ts + p.x, y: ty * ts + p.y, rows: p.rows });
    }
    return out;
  }

  /** Стена дома вдоль улицы: контур и цоколь по фасаду (окна и витрины — в overlays, world/windows.ts). */
  private facadeWall(ctx: CanvasRenderingContext2D, i: number, tx: number, ty: number, x0: number, y0: number, x1: number, y1: number, e: number, line: number, px: (w: number) => number): void {
    const F = RENDER.facade;
    const map = this.map;
    const cw = x1 - x0;
    const ch = y1 - y0;
    const b = this.facades[this.facadeOf[i]];
    if (e) {
      ctx.fillStyle = F.line;
      if (e & 1) ctx.fillRect(x0, y0, cw, line);
      if (e & 4) ctx.fillRect(x0, y1 - line, cw, line);
      if (e & 8) ctx.fillRect(x0, y0, line, ch);
      if (e & 2) ctx.fillRect(x1 - line, y0, line, ch);
    }
    // Фасад — сторона к улице (face): соседний тайл там — улица или площадь.
    const face = b.p.face;
    const [dx, dy] = face === 'N' ? [0, -1] : face === 'S' ? [0, 1] : face === 'W' ? [-1, 0] : [1, 0];
    const out = map.tileAt(tx + dx, ty + dy);
    if (out !== T.STREET && out !== T.PLAZA) return;
    // Цоколь по краю у улицы.
    const pl = px(2);
    ctx.fillStyle = F.plinth;
    if (dy > 0) ctx.fillRect(x0, y1 - pl, cw, pl);
    else if (dy < 0) ctx.fillRect(x0, y0, cw, pl);
    else if (dx > 0) ctx.fillRect(x1 - pl, y0, pl, ch);
    else ctx.fillRect(x0, y0, pl, ch);
  }

  /** Укрытие-мебель улицы и лавок: дерево прилавка и стола, ларёк, клумба. */
  private decorTile(ctx: CanvasRenderingContext2D, i: number, x0: number, y0: number, cw: number, ch: number, hv: number, line: number, px: (w: number) => number): void {
    const F = RENDER.facade;
    const d = this.decor[i];
    if (d === DECOR_FLOOR || d === DECOR_PAD) return;
    if (d === DECOR_PLAZA) {
      // Под фонтаном и трибуной — плиты площади (сами они — в overlays поверх).
      const w = this.map.width;
      this.plazaSlabs(ctx, i % w, Math.floor(i / w), x0, y0, cw, ch, line);
      return;
    }
    if (d === DECOR_WOOD) {
      ctx.fillStyle = F.woodTop;
      ctx.fillRect(x0 + line, y0 + line, cw - line * 2, ch - line * 3);
      ctx.fillStyle = F.woodEdge;
      ctx.fillRect(x0, y0 + ch - line * 2, cw, line * 2);
      ctx.fillRect(x0 + (cw >> 1), y0 + line, line, ch - line * 3);
    } else if (d === DECOR_KIOSK) {
      ctx.fillStyle = F.kiosk.roof;
      ctx.fillRect(x0, y0, cw, px(3));
      ctx.fillRect(x0, y0 + ch - px(2), cw, px(2));
    } else {
      ctx.fillStyle = F.planter.soil;
      ctx.fillRect(x0 + px(2), y0 + px(2), cw - px(4), ch - px(4));
      ctx.fillStyle = F.planter.leafDark;
      ctx.fillRect(x0 + px(3), y0 + px(3), cw - px(6), ch - px(6));
      ctx.fillStyle = F.planter.leaf;
      ctx.fillRect(x0 + px(4 + (hv & 3)), y0 + px(4 + ((hv >> 2) & 3)), px(5), px(4));
      ctx.fillRect(x0 + px(3 + ((hv >> 4) & 3)), y0 + px(8 + ((hv >> 6) & 1)), px(4), px(4));
      const fl = F.planter.flowers;
      for (let k = 0; k < 3; k++) {
        ctx.fillStyle = fl[(hv >> (8 + k * 2)) % fl.length];
        ctx.fillRect(x0 + px(3 + ((hv >> (12 + k * 3)) & 7)), y0 + px(3 + ((hv >> (14 + k * 3)) & 7)), px(2), px(2));
      }
    }
  }

  /** Середина входа дома p по y (тайлы) в его стене x; дверей нет — середина дома. */
  private doorAlong(p: Poi, x: number): number {
    let sum = 0;
    let n = 0;
    for (let y = p.y; y < p.y + p.h!; y++) {
      if (this.map.tileAt(x, y) !== T.DOOR) continue;
      sum += y + 0.5;
      n++;
    }
    return n ? sum / n : p.y + p.h! / 2;
  }

  /** Проезд под аркой: плиты в полумраке, тень вдоль стен, каменный порог на выезде. */
  private archway(ctx: CanvasRenderingContext2D, tx: number, ty: number, x0: number, y0: number, cw: number, ch: number, line: number, px: (v: number) => number): void {
    const P = RENDER.tiles;
    ctx.fillStyle = P.archRoof;
    ctx.fillRect(x0, y0, cw, ch);
    ctx.fillStyle = P.archJoint;
    ctx.fillRect(x0, y0, cw, line);
    ctx.fillRect(x0, y0 + (ch >> 1), cw, line);
    ctx.fillRect(x0 + ((tx + ty) & 1 ? cw >> 2 : 0), y0, line, ch >> 1);
    ctx.fillRect(x0 + (cw >> 1), y0 + (ch >> 1), line, ch - (ch >> 1));
    const map = this.map;
    for (let k = 0; k < 4; k++) {
      const nx = tx + (k === 1 ? 1 : k === 3 ? -1 : 0);
      const ny = ty + (k === 2 ? 1 : k === 0 ? -1 : 0);
      if (map.tileAt(nx, ny) === T.ARCH) continue;
      const wall = map.isSolid(nx, ny);
      const d = px(wall ? 4 : 2);
      ctx.fillStyle = wall ? P.archWall : P.archStone;
      if (k === 0) ctx.fillRect(x0, y0, cw, d);
      else if (k === 2) ctx.fillRect(x0, y0 + ch - d, cw, d);
      else ctx.fillRect(k === 1 ? x0 + cw - d : x0, y0, d, ch);
    }
  }

  /** Маркизы и вывески лавок, кафе и столовой; вывески и окошки ларьков. */
  private overlays(ctx: CanvasRenderingContext2D, tx0: number, ty0: number, tx1: number, ty1: number, ox: number, oy: number, s: number): void {
    const F = RENDER.facade;
    const ts = this.map.tileSize;
    const X = (wx: number) => Math.round((wx - ox) * s);
    const Y = (wy: number) => Math.round((wy - oy) * s);
    const near = (p: Poi, m: number) => p.x - m <= tx1 && p.x + p.w! + m >= tx0 && p.y - m <= ty1 && p.y + p.h! + m >= ty0;
    // Окна — поверх тайлов (подоконник, ящик с цветами и ставни выступают на улицу); соседи по краю куска — тоже.
    const map = this.map;
    for (let ty = Math.max(0, ty0 - 1); ty <= Math.min(map.height - 1, ty1 + 1); ty++) {
      for (let tx = Math.max(0, tx0 - 1); tx <= Math.min(map.width - 1, tx1 + 1); tx++) {
        for (let k = this.winAt[ty * map.width + tx]; k >= 0 && this.windows[k]?.x === tx && this.windows[k].y === ty; k++) drawWindow(ctx, this.windows[k], X(tx * ts), Y(ty * ts), X((tx + 1) * ts), Y((ty + 1) * ts), this.roofed);
      }
    }
    // Надписи — пиксельным шрифтом (world/pixelFont.ts): size — прежний кегль в px экрана, пиксель шрифта — его доля.
    const unitOf = (size: number) => Math.max(1, Math.round(size / F.signPixel));
    const text = (t: string, cx: number, cy: number, size: number, color: string) => {
      if (size < 5) return;
      drawPixelText(ctx, t, cx, cy, unitOf(size), color, F.signShadow);
    };
    for (const b of this.facades) {
      const p = b.p;
      if (p.use === 'house' || !near(p, 2)) continue;
      const face = p.face;
      // С крышами маркиза и вывеска — в холсте дома: на фасаде или у боковой двери (FacadeRenderer, EntranceRenderer).
      if (this.roofed) continue;
      const dAw = F.awningDepth * ts;
      // Маркиза — над улицей вдоль фасада, без крайних тайлов (стены соседей).
      let rx: number, ry: number, rw: number, rh: number;
      const horiz = face === 'N' || face === 'S';
      if (horiz) {
        rx = (p.x + 1) * ts;
        rw = (p.w! - 2) * ts;
        ry = face === 'S' ? (p.y + p.h!) * ts : p.y * ts - dAw;
        rh = dAw;
      } else {
        ry = (p.y + 1) * ts;
        rh = (p.h! - 2) * ts;
        rx = face === 'E' ? (p.x + p.w!) * ts : p.x * ts - dAw;
        rw = dAw;
        // Дом глубокий вдоль улицы: маркиза — только у входа, а не полосатым забором на весь дом.
        const most = F.awningSide * ts;
        if (rh > most) {
          const cy = this.doorAlong(p, face === 'E' ? p.x + p.w! - 1 : p.x) * ts;
          ry = Math.round(Math.max(ry, Math.min(ry + rh - most, cy - most / 2)));
          rh = most;
        }
      }
      const stripes = Math.max(2, Math.round((horiz ? rw : rh) / (ts * 0.5)));
      for (let k = 0; k < stripes; k++) {
        ctx.fillStyle = b.awning[k & 1];
        if (horiz) ctx.fillRect(X(rx + (rw * k) / stripes), Y(ry), X(rx + (rw * (k + 1)) / stripes) - X(rx + (rw * k) / stripes), Y(ry + rh) - Y(ry));
        else ctx.fillRect(X(rx), Y(ry + (rh * k) / stripes), X(rx + rw) - X(rx), Y(ry + (rh * (k + 1)) / stripes) - Y(ry + (rh * k) / stripes));
      }
      // Тень края маркизы (со стороны улицы).
      ctx.fillStyle = F.awningShade;
      const sh = Math.max(1, Math.round(2 * s));
      if (face === 'S') ctx.fillRect(X(rx), Y(ry + rh) - sh, X(rx + rw) - X(rx), sh);
      else if (face === 'N') ctx.fillRect(X(rx), Y(ry), X(rx + rw) - X(rx), sh);
      else if (face === 'E') ctx.fillRect(X(rx + rw) - sh, Y(ry), sh, Y(ry + rh) - Y(ry));
      else ctx.fillRect(X(rx), Y(ry), sh, Y(ry + rh) - Y(ry));
      if (b.sign && horiz) {
        // Вывеска — табличка на маркизе.
        const size = Math.min(rh * 0.62, (rw / Math.max(4, b.sign.length)) * 1.5) * s;
        const tw = Math.min(rw, (pixelTextWidth(b.sign) * unitOf(size)) / s + ts * 0.6);
        ctx.fillStyle = b.awning[0];
        ctx.fillRect(X(rx + rw / 2 - tw / 2), Y(ry + rh * 0.12), X(rx + rw / 2 + tw / 2) - X(rx + rw / 2 - tw / 2), Y(ry + rh * 0.88) - Y(ry + rh * 0.12));
        text(b.sign, X(rx + rw / 2), Y(ry + rh / 2), size, F.sign);
      } else if (b.sign) {
        // Вход сбоку: та же табличка, повёрнутая вдоль стены (читается снизу вверх на западе, сверху вниз на востоке).
        const size = Math.min(rw * 0.62, (rh / Math.max(4, b.sign.length)) * 1.5) * s;
        const th = Math.min(rh, (pixelTextWidth(b.sign) * unitOf(size)) / s + ts * 0.6);
        ctx.fillStyle = b.awning[0];
        ctx.fillRect(X(rx + rw * 0.12), Y(ry + rh / 2 - th / 2), X(rx + rw * 0.88) - X(rx + rw * 0.12), Y(ry + rh / 2 + th / 2) - Y(ry + rh / 2 - th / 2));
        ctx.save();
        ctx.translate(X(rx + rw / 2), Y(ry + rh / 2));
        ctx.rotate(face === 'E' ? Math.PI / 2 : -Math.PI / 2);
        text(b.sign, 0, 0, size, F.sign);
        ctx.restore();
      }
    }
    // Площадь: фонтан (каменная чаша, вода, струя) и трибуна Коменданта (помост, знамёна, кафедра).
    const L = F.landmark;
    for (const p of this.landmarks) {
      if (!near(p, 1)) continue;
      const x = X(p.x * ts);
      const y = Y(p.y * ts);
      const w = Math.round(p.w! * ts * s);
      const h = Math.round(p.h! * ts * s);
      if (p.type === 'fountain') {
        // Каменная чаша пиксель-артом (world/streetSprites.ts); вода, рябь и струя — каждый кадр (StreetProps).
        blit(ctx, fountainSprite(p.w! * ts, p.h! * ts), x, y, s);
      } else {
        // Помост с краем, полосой знамени по заднему краю и кафедрой спереди посередине.
        const back = p.face === 'S' ? y : y + h - Math.round(h * 0.3);
        ctx.fillStyle = L.edge;
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = L.deck;
        ctx.fillRect(x + 2, y + 2, w - 4, h - 4);
        ctx.fillStyle = L.banner;
        ctx.fillRect(x + 2, back, w - 4, Math.round(h * 0.3));
        for (const fx of [x + 3, x + w - 6]) {
          ctx.fillStyle = L.pole;
          ctx.fillRect(fx, back - Math.round(h * 0.2), 3, Math.round(h * 0.5));
        }
        const lw = Math.round(w * 0.18);
        const ly = p.face === 'S' ? y + h - Math.round(h * 0.45) : y + Math.round(h * 0.1);
        ctx.fillStyle = L.lectern;
        ctx.fillRect(x + (w - lw) / 2, ly, lw, Math.round(h * 0.35));
        text('ПРОТЕКТОРАТ', x + w / 2, back + Math.round(h * 0.15), Math.min(h * 0.22, w * 0.11), L.text);
      }
    }
    // ГЭС: турбины (кожух генератора, ступица, огонёк) и трансформаторы (рёбра, изоляторы).
    for (const p of this.machines) {
      if (!near(p, 1)) continue;
      const x = X(p.x * ts);
      const y = Y(p.y * ts);
      const w = Math.round(p.w! * ts * s);
      const h = Math.round(p.h! * ts * s);
      if (p.type === 'port_container') {
        ctx.fillStyle = L.containerEdge;
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = L.containers[(p.id ?? 0) % L.containers.length];
        ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
        ctx.fillStyle = L.containerRib;
        const long = w >= h;
        const n = Math.max(3, Math.round((long ? w : h) / (ts * s * 0.4)));
        for (let k = 1; k < n; k++) {
          if (long) ctx.fillRect(x + Math.round((w * k) / n), y + 2, Math.max(1, Math.round(s)), h - 4);
          else ctx.fillRect(x + 2, y + Math.round((h * k) / n), w - 4, Math.max(1, Math.round(s)));
        }
        continue;
      }
      if (p.type === 'port_crane') {
        // Опора, кабина и стрела над водой (в сторону face) с тросом и крюком.
        const cx = x + w / 2;
        const cy = y + h / 2;
        const dx = p.face === 'E' ? 1 : p.face === 'W' ? -1 : 0;
        const dy = p.face === 'N' ? -1 : p.face === 'S' ? 1 : 0;
        const boom = ts * s * 5;
        ctx.fillStyle = L.craneDark;
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = L.crane;
        ctx.fillRect(x + 2, y + 2, w - 4, h - 4);
        if (dy) ctx.fillRect(cx - w * 0.12, cy, w * 0.24, dy * boom);
        else ctx.fillRect(cx, cy - h * 0.12, dx * boom, h * 0.24);
        ctx.fillStyle = L.craneDark;
        ctx.fillRect(cx - w * 0.25, cy - h * 0.25, w * 0.5, h * 0.5);
        ctx.fillStyle = L.cable;
        const hx = cx + dx * boom * 0.85;
        const hy = cy + dy * boom * 0.85;
        ctx.fillRect(hx - 1, hy - 1, 2, 4);
        ctx.fillRect(hx - 3, hy + 2, 6, 2);
        continue;
      }
      if (p.type === 'ges_turbine') {
        const cx = x + w / 2;
        const cy = y + h / 2;
        const r = Math.min(w, h) / 2;
        ctx.fillStyle = L.turbineRim;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.98, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = L.turbine;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = L.turbineRim;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = L.signal;
        ctx.fillRect(cx + r * 0.45, cy - r * 0.55, Math.max(2, r * 0.16), Math.max(2, r * 0.16));
      } else {
        ctx.fillStyle = L.transformer;
        ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
        ctx.fillStyle = L.rib;
        for (let k = 1; k < 5; k++) ctx.fillRect(x + Math.round((w * k) / 5), y + 2, Math.max(1, Math.round(w / 24)), h - 4);
        ctx.fillStyle = L.insulator;
        for (const fx of [0.25, 0.5, 0.75]) ctx.fillRect(x + w * fx - 2, y + 2, 4, Math.round(h * 0.18));
      }
    }
    // Набережная: жёлтая кромка у воды и кнехты через 3 тайла.
    for (const q of this.quays) {
      if (!near(q, 1)) continue;
      const lw = Math.max(2, Math.round(s * 2));
      const r = Math.max(2, s * 2.2);
      ctx.fillStyle = L.quayEdge;
      if (q.face === 'E' || q.face === 'W') {
        const edgeX = q.face === 'W' ? q.x : q.x + q.w! - 1;
        const x = X(edgeX * ts) + (q.face === 'W' ? 0 : Math.round(ts * s) - lw);
        ctx.fillRect(x, Y(q.y * ts), lw, Math.round(q.h! * ts * s));
        ctx.fillStyle = L.bollard;
        for (let ty = q.y + 1; ty < q.y + q.h!; ty += 3) {
          ctx.beginPath();
          ctx.arc(x + (q.face === 'W' ? r + 2 : -r - 1), Y((ty + 0.5) * ts), r, 0, Math.PI * 2);
          ctx.fill();
        }
        continue;
      }
      const edgeY = q.face === 'N' ? q.y : q.y + q.h! - 1;
      const y = Y(edgeY * ts) + (q.face === 'N' ? 0 : Math.round(ts * s) - lw);
      ctx.fillRect(X(q.x * ts), y, Math.round(q.w! * ts * s), lw);
      ctx.fillStyle = L.bollard;
      for (let tx = q.x + 1; tx < q.x + q.w!; tx += 3) {
        ctx.beginPath();
        ctx.arc(X((tx + 0.5) * ts), y + (q.face === 'N' ? r + 2 : -r - 1), r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Блок-пост на стене Верхнего города: стоп-линии и надписи, полосатый нос островка, перила, стол досмотра, окно,
    // мебель поста, мешки огневой точки.
    const R = (tx: number, ty: number, tw: number, th: number, c: string) => {
      ctx.fillStyle = c;
      ctx.fillRect(X(tx * ts), Y(ty * ts), X((tx + tw) * ts) - X(tx * ts), Y((ty + th) * ts) - Y(ty * ts));
    };
    const PB = GENERATOR.wealth.post;
    for (const g of this.borderGates) {
      if (!near(g, PB.west + PB.east) || g.id === undefined || g.id < 0) continue;
      const i0 = g.y + g.id;
      const i1 = g.y + g.h! - 1 - PB.lane;
      const E = g.x + g.w!;
      const lw = Math.max(2, Math.round(s * 2.5));
      // Стоп-линии: въезд — перед носом островка с запада, выезд — за площадкой досмотра с востока.
      ctx.fillStyle = L.stopLine;
      ctx.fillRect(X((g.x - PB.nose) * ts) - lw, Y((i1 + 1) * ts), lw, Y((g.y + g.h!) * ts) - Y((i1 + 1) * ts));
      ctx.fillRect(X((E + PB.east) * ts), Y(g.y * ts), lw, Y(i0 * ts) - Y(g.y * ts));
      text('СТОП', X((g.x - 2) * ts), Y((i1 + 1 + PB.lane / 2) * ts), ts * s * 0.7, L.stopLine);
      text('ВЫЕЗД', X((E + PB.east - 3) * ts), Y((g.y + PB.lane / 2) * ts), ts * s * 0.6, L.stopLine);
      // Нос островка — полосы «зебры» по западной грани.
      const nx = g.x - PB.nose;
      for (let k = 0; k < (i1 - i0 + 1) * 2; k++) R(nx, i0 + k / 2, 1, 0.5, k % 2 ? L.hazardDark : L.hazard);
      // Перила вдоль выезда: бетонное основание, стойки и поручень.
      const rx = E + 3;
      const rw = PB.east - 3;
      R(rx, i0, rw, 1, L.concrete);
      R(rx, i0 + 0.42, rw, 0.16, L.rail);
      for (let t = 0; t <= rw; t++) R(rx + t - 0.08, i0 + 0.3, 0.16, 0.4, L.railLight);
    }
    for (const t of this.borderTables) {
      if (!near(t, 1)) continue;
      // Стол досмотра: столешница, раскрытый чемодан, бумаги со штампом.
      R(t.x, t.y, t.w!, t.h!, L.concrete);
      R(t.x + 0.05, t.y + 0.1, t.w! - 0.1, 0.8, L.table);
      R(t.x + 0.12, t.y + 0.16, t.w! - 0.24, 0.68, L.tableTop);
      R(t.x + 0.5, t.y + 0.22, 1.3, 0.56, L.suitcase);
      R(t.x + 0.58, t.y + 0.28, 0.55, 0.44, L.suitcaseLid);
      R(t.x + t.w! - 1.4, t.y + 0.25, 0.7, 0.5, L.papers);
      R(t.x + t.w! - 1.1, t.y + 0.4, 0.22, 0.2, L.stamp);
    }
    for (const b of this.booths) {
      if (!near(b, 1)) continue;
      // Окно в южной стене (стекло — см. генератор: со 2-го по 4-й тайл), мебель вдоль северной стены.
      const wy = b.y + b.h! - 1;
      R(b.x + 2, wy + 0.3, 3, 0.4, L.glass);
      R(b.x + 2.2, wy + 0.32, 1, 0.1, L.glint);
      const fy = b.y + 1;
      R(b.x + 1, fy, b.w! - 2, 1, L.floor);
      // Пирамида со стволами.
      R(b.x + 1.1, fy + 0.1, 2.6, 0.5, L.rack);
      for (let k = 0; k < 4; k++) R(b.x + 1.3 + k * 0.6, fy + 0.05, 0.14, 0.75, L.gun);
      // Стол дежурного с рацией.
      R(b.x + 4.3, fy + 0.1, 2.4, 0.8, L.desk);
      R(b.x + 4.6, fy + 0.25, 0.7, 0.45, L.radio);
      R(b.x + 5.15, fy + 0.3, 0.1, 0.1, L.radioLed);
      R(b.x + 5.6, fy + 0.3, 0.8, 0.45, L.papers);
      // Койки дежурной смены.
      for (let k = 0; k < 2; k++) {
        const bx = b.x + b.w! - 2.4 - k * 2.2;
        R(bx, fy + 0.05, 2, 0.9, L.bunk);
        R(bx + 0.1, fy + 0.12, 1.4, 0.76, L.blanket);
        R(bx + 1.55, fy + 0.15, 0.35, 0.7, L.pillow);
      }
      text('ВС', X((b.x + b.w! - 1.5) * ts), Y((b.y + 0.5) * ts), ts * s * 0.55, L.stopLine);
    }
    for (const n of this.borderNests) {
      if (!near(n, 1)) continue;
      // Мешки с песком по краю огневой точки (П открыта к полосе — сверху).
      const bag = (bx: number, by: number, bw: number, bh: number) => {
        R(bx, by, bw, bh, L.sandEdge);
        R(bx + 0.06, by + 0.06, bw - 0.12, bh - 0.12, L.sand);
        R(bx + 0.06, by + bh * 0.6, bw - 0.12, bh * 0.3, L.sandDark);
      };
      for (let ty = n.y; ty < n.y + n.h!; ty++) {
        for (let tx = n.x; tx < n.x + n.w!; tx++) {
          const edge = tx === n.x || tx === n.x + n.w! - 1 || ty === n.y + n.h! - 1;
          if (!edge) continue;
          bag(tx, ty, 0.5, 0.5);
          bag(tx + 0.5, ty + 0.15, 0.5, 0.5);
          bag(tx + 0.1, ty + 0.5, 0.5, 0.5);
        }
      }
    }
    // Ларьки — пиксель-артом (world/streetSprites.ts): крыша, стенка, окошко с товаром, маркиза, табличка.
    for (const k of this.kiosks) {
      if (!near(k, 1)) continue;
      blit(ctx, kioskSprite(k.sub ?? '', k.face ?? 'S', k.w! * ts, k.h! * ts), X(k.x * ts - KIOSK_MARGIN), Y(k.y * ts - KIOSK_MARGIN), s);
    }
  }
}
