/** Описание системы — docs/rendering.md («Трассировка лучей»). Без DOM и WebGL: проверяется тестами. */
import type { GameMap } from '../GameMap';
import { RAYS } from '../../config/rays';
import { HEIGHT_UNIT } from '../shadows';
import { OPAQUE, T } from '../tiles';

/**
 * Что за поверхность в тайле (четвёртый байт). FACADE, PAWN и PROP бывают только в кадре: их считает шейдер. ROOM — пол и мебель
 * раскрытого дома; THIN — стена дома-макета: нарисована тоньше клетки, край клетки — уже комната (шейдер, roomSide).
 */
export const SURF = { FLOOR: 0, GROUND: 1, WATER: 2, ROOF: 3, WALL: 4, LOW: 5, FACADE: 6, PAWN: 7, PROP: 8, ROOM: 9, THIN: 10 } as const;

/** Кусок фасада: колонки x0..x1, нижний ряд тайлов y, высота h px мира. */
export interface FacadeSpan {
  x0: number;
  x1: number;
  y: number;
  h: number;
}

/** Что лучам нужно знать о городе. */
export interface SurfaceSource {
  map: GameMap;
  /** Высота тайла, этажи × HEIGHT_UNIT (MapRenderer.heights). */
  heights: Uint8Array;
  /** Здание в тайле (−1 — открытое место); стоит ли на нём крыша сейчас. */
  building: (tx: number, ty: number) => number;
  roofed: (id: number) => boolean;
  /** Дом-макет (world/interior): стены тоньше клетки. */
  thin?: (id: number) => boolean;
  /** Куски фасада здания (к югу). */
  facades: (id: number) => readonly FacadeSpan[];
  /** Мокнет ли тайл: 0 — сухо, 1 — земля, 2 — вода (WeatherRenderer.maskTile). */
  wet: (tx: number, ty: number) => number;
}

/** Рамка тайлов (включительно). */
export interface TileBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Карта поверхностей для лучей — 4 байта на тайл: высота преграды, px мира; сколько рядов до низа фасада; высота
 * фасада, px мира (0 — нет); вид поверхности (SURF). Дом под крышей — сплошной, с фасадом в нижних рядах; дом в
 * разрезе и подземелье — по плану: стены, закрытые двери, низкие укрытия.
 */
export class SurfaceMap {
  readonly data: Uint8Array;

  constructor(private readonly src: SurfaceSource) {
    this.data = new Uint8Array(src.map.width * src.map.height * 4);
    this.fill({ x0: 0, y0: 0, x1: src.map.width - 1, y1: src.map.height - 1 });
  }

  /** Пересчитать тайлы рамки (дом открылся, дверь, разрушение). Возвращает рамку в пределах карты. */
  fill(box: TileBox): TileBox {
    const { map } = this.src;
    const b = { x0: Math.max(0, box.x0), y0: Math.max(0, box.y0), x1: Math.min(map.width - 1, box.x1), y1: Math.min(map.height - 1, box.y1) };
    const seen = new Set<number>();
    for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) this.tile(x, y, seen);
    for (const id of seen) this.facade(id, b);
    return b;
  }

  private tile(x: number, y: number, seen: Set<number>): void {
    const S = this.src;
    const i = y * S.map.width + x;
    const t = S.map.tiles[i];
    const tall = Math.min(255, Math.round((S.heights[i] / HEIGHT_UNIT) * RAYS.storey));
    let h = 0;
    let kind: number = SURF.FLOOR;
    const id = S.building(x, y);
    // Пол и мебель раскрытого дома: крышу сняли для игрока, солнце в комнату не светит.
    const room = id >= 0 && (t === T.INTERIOR || t === T.BARRIER || t === T.DOOR);
    if (id >= 0 && S.roofed(id)) {
      seen.add(id);
      h = Math.max(RAYS.storey * 1.5, tall);
      kind = SURF.ROOF;
    } else if (OPAQUE[t]) {
      h = Math.max(RAYS.wall, tall);
      kind = id >= 0 && S.thin?.(id) ? SURF.THIN : SURF.WALL;
    } else if (t === T.DOOR && S.map.doorClosed[i]) {
      h = RAYS.wall;
      kind = SURF.WALL;
    } else if (tall > 0) {
      h = tall;
      kind = room ? SURF.ROOM : SURF.LOW;
    } else {
      const wet = S.wet(x, y);
      kind = room ? SURF.ROOM : wet === 2 ? SURF.WATER : wet === 1 ? SURF.GROUND : SURF.FLOOR;
    }
    const k = i * 4;
    this.data[k] = h;
    this.data[k + 1] = 0;
    this.data[k + 2] = 0;
    this.data[k + 3] = kind;
  }

  /** Фасады дома id: ряды тайлов, которые закрывает стена, — с расстоянием до её низа. Крыша не ниже фасада. */
  private facade(id: number, b: TileBox): void {
    const S = this.src;
    const { map } = S;
    for (const f of S.facades(id)) {
      const rows = Math.ceil(f.h / map.tileSize);
      for (let r = 0; r < rows; r++) {
        const y = f.y - r;
        if (y < b.y0 || y > b.y1) continue;
        for (let x = Math.max(b.x0, f.x0); x <= Math.min(b.x1, f.x1); x++) {
          if (S.building(x, y) !== id) continue;
          const k = (y * map.width + x) * 4;
          this.data[k + 1] = r;
          this.data[k + 2] = Math.min(255, Math.round(f.h));
          this.data[k] = Math.max(this.data[k], this.data[k + 2]);
        }
      }
    }
  }
}

/** Люди и столбы кадра: x, низ (земля), полуширина, высота, вид, номер — подряд. */
export const BOARD = 6;
/** Пешка для теней (EntityRenderer.feet): x, низ, доля роста для солнца (0 — сидит), пятно у ног. */
export const FEET = 4;

/**
 * Кто может заслонить источник (x, y, дальность reach): до max ближайших людей — номера в boards. Дальние от света
 * тени не видны, поэтому берутся ближние к источнику.
 */
export function pawnsNear(boards: Float32Array, count: number, x: number, y: number, reach: number, max: number, out: number[], dist: number[]): number {
  let n = 0;
  for (let i = 0; i < count; i++) {
    const k = i * BOARD;
    if (boards[k + 4] !== SURF.PAWN) continue;
    const d = (boards[k] - x) ** 2 + (boards[k + 1] - y) ** 2;
    if (d > reach * reach) continue;
    // Вставка по расстоянию (список короткий); полон — вылетает самый дальний.
    if (n === max && d >= dist[n - 1]) continue;
    let j = n < max ? n++ : n - 1;
    while (j > 0 && dist[j - 1] > d) {
      dist[j] = dist[j - 1];
      out[j] = out[j - 1];
      j--;
    }
    dist[j] = d;
    out[j] = i;
  }
  return n;
}
