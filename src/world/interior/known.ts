import { INTERIOR } from '../../config/interiorLook';
import type { House } from './model';

const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

/** Клетка стены → ближайший к ней пол: глухая толща дома знакома вместе с ним. */
function nearestFloor(H: House): Map<string, readonly [number, number]> {
  const from = new Map<string, readonly [number, number]>();
  const queue: [number, number][] = [];
  for (const [x, y, c] of H.cells()) if (c === 'floor') { from.set(`${x},${y}`, [x, y]); queue.push([x, y]); }
  for (let k = 0; k < queue.length; k++) {
    const [x, y] = queue[k];
    const f = from.get(`${x},${y}`)!;
    // Только прямые шаги: наискось сквозь угол ближе оказалась бы чужая комната.
    for (const [dx, dy] of SIDES) {
      const key = `${x + dx},${y + dy}`;
      if (from.has(key) || H.cell(x + dx, y + dy) === 'out') continue;
      from.set(key, f);
      queue.push([x + dx, y + dy]);
    }
  }
  return from;
}

/**
 * Что игрок уже знает о доме: комната — целиком, если видел её большую часть (INTERIOR.known); половины клетки стены — по комнатам
 * со своей стороны (граница синьки идёт по середине стены, а не сквозь комнату). От каких комнат зависит каждая четверть клетки,
 * считается один раз; дальше — только сверка, поэтому обходить большое здание ничего не стоит.
 */
export class Known {
  /** Точек карты: по две на клетку. */
  readonly w: number;
  readonly h: number;
  /** Точка → кого достаточно увидеть: номер комнаты или −1 − тайл (коридор без имени); null — не дом. */
  private readonly by: (readonly number[] | null)[];
  private readonly open: number[] = [];
  private count = -1;

  constructor(private readonly H: House) {
    const { x0, y0, x1, y1 } = H.b;
    this.w = (x1 - x0 + 1) * 2;
    this.h = (y1 - y0 + 1) * 2;
    this.by = new Array<readonly number[] | null>(this.w * this.h).fill(null);
    const near = nearestFloor(H);
    const saw = (x: number, y: number): number[] => {
      const c = H.cell(x, y);
      if (c === 'wall' || c === 'out') return [];
      const r = H.rooms.findIndex((q) => x >= q.x && y >= q.y && x < q.x + q.w && y < q.y + q.h);
      if (r >= 0) return [r];
      if (c === 'floor') return [-1 - (y * H.map.width + x)];
      // Проём — вместе с любой из своих комнат (или с виденным коридором без имени).
      return SIDES.flatMap(([dx, dy]) => (H.cell(x + dx, y + dy) === 'floor' ? saw(x + dx, y + dy) : []));
    };
    for (const [x, y, c] of H.cells()) {
      if (c !== 'wall') this.open.push(y * H.map.width + x);
      for (const i of [0, 1]) for (const j of [0, 1]) {
        // Наружная половина стены дома — заодно с внутренней.
        const dx = (i ? 1 : -1) * (H.cell(x + (i ? 1 : -1), y) === 'out' ? -1 : 1);
        const dy = (j ? 1 : -1) * (H.cell(x, y + (j ? 1 : -1)) === 'out' ? -1 : 1);
        let from: number[];
        if (c !== 'wall') from = saw(x, y);
        else {
          // Четверть стены видна вместе с полом рядом; у проёма, но лицом к другой комнате, — вместе с той комнатой.
          const a = H.cell(x + dx, y);
          const b = H.cell(x, y + dy);
          const side = a === 'floor' || (a === 'door' && b !== 'floor');
          const face = b === 'floor' || (b === 'door' && a !== 'floor');
          const corner = H.cell(x + dx, y + dy);
          if (side || face) from = [...(side ? saw(x + dx, y) : []), ...(face ? saw(x, y + dy) : [])];
          else from = saw(...(corner === 'floor' || corner === 'door' ? ([x + dx, y + dy] as const) : (near.get(`${x},${y}`) ?? ([x, y] as const))));
        }
        this.by[((y - y0) * 2 + j) * this.w + (x - x0) * 2 + i] = [...new Set(from)];
      }
    }
  }

  /** Сверить с виденным explored (клетки карты): в точках RGBA rgba непрозрачно то, где ещё не был. false — ничего нового. */
  update(explored: Uint8Array, rgba: Uint8ClampedArray): boolean {
    let count = 0;
    for (const i of this.open) if (explored[i]) count++;
    if (count === this.count) return false;
    this.count = count;
    const w = this.H.map.width;
    const rooms = this.H.rooms.map((r) => {
      let n = 0;
      for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (explored[y * w + x]) n++;
      return n >= r.area * INTERIOR.known;
    });
    for (let q = 0; q < this.by.length; q++) {
      const from = this.by[q];
      let ok = from === null;
      if (from) for (let k = 0; k < from.length && !ok; k++) ok = from[k] >= 0 ? rooms[from[k]] : explored[-1 - from[k]] > 0;
      rgba[q * 4 + 3] = ok ? 0 : 255;
    }
    return true;
  }
}
