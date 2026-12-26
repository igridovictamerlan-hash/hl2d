/** Описание — docs/rendering.md («Заглянуть в окно»). */
import { INTERIOR } from '../../config/interiorLook';
import type { GameMap } from '../GameMap';
import type { Opening } from '../facadeWindows';
import { T } from '../tiles';
import { castRay } from '../visibility';
import { SIDE_DX, SIDE_DY } from '../windows';

/** Сквозь это окно комнату видно: не заколочено, ставни открыты, шторы не задёрнуты. */
export const clearGlass = (o: Opening): boolean => o.look !== 'boarded' && o.look !== 'closed' && o.look !== 'drawn';

/** Ячейка сетки окон, px мира. */
const CELL = 128;

/**
 * Куда игрок заглядывает с улицы: ближайшее окно, у которого он стоит и в которое смотрит. Видно столько, сколько позволяет
 * проём, — веером от глаз до стен комнаты; чем ближе к стеклу, тем веер шире.
 */
export class Peek {
  /** Окно, в которое смотрят, номер его дома и насколько картинка проявилась, 0..1. */
  at: Opening | null = null;
  house = -1;
  k = 0;
  /** Дом, к окну которого игрок подходит (-1 — нет): его пора рисовать. */
  soon = -1;
  /** Картинка в этом кадре показана. */
  shown = false;
  /** Граница видимого, px мира: x, y подряд; глаз — откуда смотрят. */
  readonly poly: number[] = [];
  eye = { x: 0, y: 0 };
  private readonly grid = new Map<number, Opening[]>();

  constructor(private readonly map: GameMap, openings: readonly Opening[], private readonly houseOf: (x: number, y: number) => number) {
    for (const o of openings) {
      if (!clearGlass(o)) continue;
      const [x, y] = this.mid(o);
      const key = this.key(x, y);
      const l = this.grid.get(key);
      if (l) l.push(o);
      else this.grid.set(key, [o]);
    }
  }

  private key(x: number, y: number): number {
    return Math.floor(y / CELL) * 4096 + Math.floor(x / CELL);
  }

  /** Середина окна на наружной грани стены. */
  private mid(o: Opening): [number, number] {
    const ts = this.map.tileSize;
    const u = (o.u0 + o.u1) / 2;
    return o.out === 0 ? [u, o.y * ts] : o.out === 2 ? [u, (o.y + 1) * ts] : o.out === 3 ? [o.x * ts, u] : [(o.x + 1) * ts, u];
  }

  /** Идёт ли к окну o тот, кто в (x, y) смотрит под углом facing. */
  private coming(o: Opening, x: number, y: number, facing: number): boolean {
    const [mx, my] = this.mid(o);
    const [dx, dy] = [mx - x, my - y];
    const d = Math.hypot(dx, dy);
    return d < INTERIOR.peek.soon && dx * Math.cos(facing) + dy * Math.sin(facing) > d * 0.5 && dx * SIDE_DX[o.out] + dy * SIDE_DY[o.out] < 0;
  }

  /** Насколько подходит окно o тому, кто стоит в (x, y) и смотрит под углом facing: меньше — лучше, Infinity — не видно. */
  private score(o: Opening, x: number, y: number, facing: number): number {
    const P = INTERIOR.peek;
    const [mx, my] = this.mid(o);
    const [nx, ny] = [SIDE_DX[o.out], SIDE_DY[o.out]];
    const d = (x - mx) * nx + (y - my) * ny;
    if (d < -1 || d > P.far) return Infinity;
    const u = o.out === 0 || o.out === 2 ? x : y;
    const side = Math.max(0, o.u0 - u, u - o.u1);
    if (side > P.side) return Infinity;
    const turn = Math.cos(facing) * -nx + Math.sin(facing) * -ny;
    return turn < Math.cos(P.angle) ? Infinity : d + side * 1.5 - turn * 6;
  }

  /** Раз в кадр. inside — дом, где сам игрок: в его окна он не заглядывает. */
  update(x: number, y: number, facing: number, inside: number, dt: number): void {
    const P = INTERIOR.peek;
    let best: Opening | null = null;
    let bs = Infinity;
    this.soon = -1;
    if (inside < 0) {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        for (const o of this.grid.get(this.key(x + dx * CELL, y + dy * CELL)) ?? []) {
          // Нынешнее окно держится, пока соседнее не станет заметно удобнее.
          const s = this.score(o, x, y, facing) - (o === this.at ? P.keep : 0);
          if (s < bs) { bs = s; best = o; }
          if (this.soon < 0 && this.coming(o, x, y, facing)) this.soon = this.houseOf(o.x, o.y);
        }
      }
    }
    const step = dt / P.fade;
    if (best && (best === this.at || this.k <= 0)) {
      this.at = best;
      this.house = this.houseOf(best.x, best.y);
      this.k = Math.min(1, this.k + step);
    } else {
      this.k = Math.max(0, this.k - step);
      if (this.k <= 0) { this.at = null; this.house = -1; this.poly.length = 0; }
    }
    if (this.at && best === this.at) this.cast(this.at, x, y);
  }

  /** Веер лучей от глаза сквозь проём до стен комнаты. */
  private cast(o: Opening, x: number, y: number): void {
    const P = INTERIOR.peek;
    const ts = this.map.tileSize;
    const flat = o.out === 0 || o.out === 2;
    const [ix, iy] = [-SIDE_DX[o.out], -SIDE_DY[o.out]];
    const [mx, my] = this.mid(o);
    // Внутренняя грань стены и глаз в толще стены перед ней: вплотную к стеклу — у самой комнаты.
    const deep = o.deep * ts;
    const d = Math.max(0, (x - mx) * -ix + (y - my) * -iy);
    const back = P.eye[0] + (P.eye[1] - P.eye[0]) * Math.min(1, d / P.far);
    const mid = (o.u0 + o.u1) / 2;
    const u = Math.max(o.u0 - 3, Math.min(o.u1 + 3, mid + ((flat ? x : y) - mid) * P.lean));
    const face = flat ? my + iy * deep : mx + ix * deep;
    const eye = flat ? { x: u, y: face - iy * back } : { x: face - ix * back, y: u };
    this.eye = eye;
    const out = this.poly;
    out.length = 0;
    const [a, b] = flat ? [{ x: o.u0, y: face }, { x: o.u1, y: face }] : [{ x: face, y: o.u0 }, { x: face, y: o.u1 }];
    out.push(a.x, a.y);
    for (let k = 0; k <= P.rays; k++) {
      const t = 0.02 + (0.96 * k) / P.rays;
      const [px, py] = [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t];
      const len = Math.hypot(px - eye.x, py - eye.y) || 1;
      const [dx, dy] = [(px - eye.x) / len, (py - eye.y) / len];
      // Край углового окна заходит на соседнюю клетку стены: оттуда луч ушёл бы насквозь.
      const from = this.map.tileAt(Math.floor((px + ix * 0.5) / ts), Math.floor((py + iy * 0.5) / ts));
      let r = from === T.WALL || from === T.METAL ? 0 : castRay(this.map, px + ix * 0.5, py + iy * 0.5, dx, dy, P.depth);
      // Дверь взгляд с улицы не проходит: за ней — другая комната или уже двор.
      for (let q = 4; q < r; q += 4) if (this.map.tileAt(Math.floor((px + dx * q) / ts), Math.floor((py + dy * q) / ts)) === T.DOOR) r = q;
      // Стены на рисунке тоньше клетки, а северная видна лицом — веер заходит на них.
      out.push(px + dx * r + Math.sign(dx) * (r < P.depth ? P.over.side : 0), py + dy * r + (r < P.depth ? (dy < 0 ? -P.over.face : P.over.side) : 0));
    }
    out.push(b.x, b.y);
  }

  /** Видна ли точка сейчас. */
  sees(x: number, y: number): boolean {
    const p = this.poly;
    let inside = false;
    for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
      if (p[i + 1] > y !== p[j + 1] > y && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) inside = !inside;
    }
    return inside;
  }
}
