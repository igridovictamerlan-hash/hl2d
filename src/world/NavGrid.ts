import type { GameMap } from './GameMap';
import { buildAnchorWalk } from './connectivity';
import { AI } from '../config/ai';
import { SOLID, T } from './tiles';

/** Восемь шагов по якорям: сначала прямые (0–3), затем диагонали (4–7). Порядок важен — от него зависит A*. */
export const STEP_DX = [1, -1, 0, 0, 1, 1, -1, -1] as const;
export const STEP_DY = [0, 0, 1, -1, 1, -1, 1, -1] as const;

/**
 * Навигационная сетка «якорей» 2×2 тайла. Якорь (ax, ay) — это позиция центра персонажа
 * в точке ((ax+1)·16, (ay+1)·16): круг радиусом 12 целиком помещается в квадрат 32×32.
 * Проходы шириной 2 тайла дают ровно одну «полосу» якорей, 3 тайла — две.
 */
export class NavGrid {
  readonly w: number;
  readonly h: number;
  readonly ts: number;
  readonly walk: Uint8Array;
  /** Множитель стоимости: в узких проходах (без бокового манёвра) дороже. */
  readonly cost: Float32Array;
  /** Зона тайла под центром якоря. */
  readonly zone: Uint8Array;
  /** Проходимые якоря по зонам — для выбора целей прогулки. */
  readonly anchorsByZone = new Map<number, number[]>();
  readonly walkable: number[] = [];
  /** Уровень якоря: 0 — город, 1 — канализация. Пути между уровнями — только через люки. */
  readonly level: Uint8Array;
  /**
   * Шаги из якоря (для A* и обходов): бит k — шаг (STEP_DX[k], STEP_DY[k]) возможен: сосед проходим, а по
   * диагонали — ещё и оба прямых соседа (углы не срезаем). Считается заранее и обновляется в refresh — поиск не
   * проверяет проходимость до 16 раз на каждый раскрытый узел. Шаг из u в v есть тогда и только тогда, когда есть
   * обратный: маска симметрична.
   */
  readonly steps: Uint8Array;
  /** Сдвиг индекса якоря на шаг k: STEP_DY[k]·w + STEP_DX[k]. */
  readonly stepOff: Int32Array;
  /**
   * Тайлы карты (map.width × map.height), в окрестности 3×3 которых стен не бывает: ни твёрдых тайлов, ни дверей
   * (дверь бывает заперта — тогда стена). Сглаживание пути не проверяет круг с центром в таком тайле
   * (collision.segmentClear). Обновляется в refresh — после постановки блока (Game.refreshTile).
   */
  readonly openTiles: Uint8Array;

  constructor(readonly map: GameMap) {
    this.w = map.width - 1;
    this.h = map.height - 1;
    this.ts = map.tileSize;
    this.walk = buildAnchorWalk(map.tiles, map.width, map.height);
    this.cost = new Float32Array(this.w * this.h).fill(1);
    this.zone = new Uint8Array(this.w * this.h);
    this.level = new Uint8Array(this.w * this.h);
    for (let ay = 0; ay < this.h; ay++) {
      for (let ax = 0; ax < this.w; ax++) {
        const i = ay * this.w + ax;
        this.zone[i] = map.zoneGrid[(ay + 1) * map.width + ax + 1];
        this.level[i] = map.levelAt((ax + 1) * this.ts, (ay + 1) * this.ts) === 'sewer' ? 1 : 0;
        if (!this.walk[i]) continue;
        this.walkable.push(i);
        let list = this.anchorsByZone.get(this.zone[i]);
        if (!list) this.anchorsByZone.set(this.zone[i], (list = []));
        list.push(i);
        const lr = !this.isWalkable(ax - 1, ay) && !this.isWalkable(ax + 1, ay);
        const ud = !this.isWalkable(ax, ay - 1) && !this.isWalkable(ax, ay + 1);
        if (lr || ud) this.cost[i] = AI.narrowCost;
      }
    }
    this.steps = new Uint8Array(this.w * this.h);
    this.stepOff = Int32Array.from(STEP_DX, (dx, k) => STEP_DY[k] * this.w + dx);
    this.updateSteps(0, 0, this.w - 1, this.h - 1);
    this.openTiles = new Uint8Array(map.width * map.height);
    this.updateOpen(0, 0, map.width - 1, map.height - 1);
  }

  /** Пересчитать openTiles в прямоугольнике тайлов (включительно). */
  private updateOpen(tx0: number, ty0: number, tx1: number, ty1: number): void {
    const { width: mw, height: mh, tiles } = this.map;
    const wall = (x: number, y: number) => {
      const t = tiles[y * mw + x];
      return SOLID[t] === 1 || t === T.DOOR;
    };
    for (let ty = Math.max(0, ty0); ty <= Math.min(mh - 1, ty1); ty++) {
      for (let tx = Math.max(0, tx0); tx <= Math.min(mw - 1, tx1); tx++) {
        let open = tx > 0 && ty > 0 && tx < mw - 1 && ty < mh - 1 ? 1 : 0;
        for (let dy = -1; open && dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (wall(tx + dx, ty + dy)) open = 0;
        this.openTiles[ty * mw + tx] = open;
      }
    }
  }

  /** Пересчитать маски шагов якорей в прямоугольнике (включительно). */
  private updateSteps(ax0: number, ay0: number, ax1: number, ay1: number): void {
    const w = this.w;
    for (let ay = Math.max(0, ay0); ay <= Math.min(this.h - 1, ay1); ay++) {
      for (let ax = Math.max(0, ax0); ax <= Math.min(w - 1, ax1); ax++) {
        let m = 0;
        for (let k = 0; k < 8; k++) {
          if (!this.isWalkable(ax + STEP_DX[k], ay + STEP_DY[k])) continue;
          if (k >= 4 && (!this.isWalkable(ax + STEP_DX[k], ay) || !this.isWalkable(ax, ay + STEP_DY[k]))) continue;
          m |= 1 << k;
        }
        this.steps[ay * w + ax] = m;
      }
    }
  }

  /** Пересчёт проходимости якорей в прямоугольнике тайлов (после запирания/отпирания двери, постановки блока). */
  refresh(tx0: number, ty0: number, tx1: number, ty1: number): void {
    const map = this.map;
    for (let ay = Math.max(0, ty0 - 1); ay <= Math.min(this.h - 1, ty1); ay++) {
      for (let ax = Math.max(0, tx0 - 1); ax <= Math.min(this.w - 1, tx1); ax++) {
        const free =
          !map.isSolid(ax, ay) && !map.isSolid(ax + 1, ay) && !map.isSolid(ax, ay + 1) && !map.isSolid(ax + 1, ay + 1);
        this.walk[ay * this.w + ax] = free ? 1 : 0;
      }
    }
    // Маска шага зависит от якоря и его соседей (по диагонали — тоже соседей): поле на якорь шире.
    this.updateSteps(tx0 - 2, ty0 - 2, tx1 + 1, ty1 + 1);
    this.updateOpen(tx0 - 1, ty0 - 1, tx1 + 1, ty1 + 1);
  }

  /** Уровень точки мира (0 — город, 1 — канализация). */
  levelAt(x: number, y: number): number {
    return this.map.levelAt(x, y) === 'sewer' ? 1 : 0;
  }

  isWalkable(ax: number, ay: number): boolean {
    return ax >= 0 && ay >= 0 && ax < this.w && ay < this.h && this.walk[ay * this.w + ax] === 1;
  }

  ax(i: number): number {
    return i % this.w;
  }

  ay(i: number): number {
    return (i - (i % this.w)) / this.w;
  }

  worldX(i: number): number {
    return ((i % this.w) + 1) * this.ts;
  }

  worldY(i: number): number {
    return (Math.floor(i / this.w) + 1) * this.ts;
  }

  /** Ближайший проходимый якорь к точке мира (в радиусе maxR якорей), -1 — нет. */
  nearestWalkable(x: number, y: number, maxR = 4): number {
    const cx = Math.round(x / this.ts) - 1;
    const cy = Math.round(y / this.ts) - 1;
    let best = -1;
    let bestD = Infinity;
    for (let dy = -maxR; dy <= maxR; dy++) {
      for (let dx = -maxR; dx <= maxR; dx++) {
        const ax = cx + dx;
        const ay = cy + dy;
        if (!this.isWalkable(ax, ay)) continue;
        const wx = (ax + 1) * this.ts - x;
        const wy = (ay + 1) * this.ts - y;
        const d = wx * wx + wy * wy;
        if (d < bestD) {
          bestD = d;
          best = ay * this.w + ax;
        }
      }
    }
    return best;
  }
}
