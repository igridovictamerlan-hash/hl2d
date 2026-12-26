/** Геометрия оцепления: места преступлений (CrimeScenes) и зона штурма (Response). Описание — docs/underground.md, docs/response.md. */
import type { AiContext } from '../ai/AiContext';
import type { Vec2 } from '../core/math';
import { T } from '../world/tiles';

/**
 * Линия оцепления поперёк одного прохода: прямой отрезок вдоль улицы или поперёк неё, от стены до стены (или до угла
 * ограждения). Узкий проход — лента; широкий (улица, проспект) — ряд переносных козел (barrier); рисует world/CordonView.ts.
 */
export interface CordonLine {
  pts: Vec2[];
  barrier: boolean;
  /** Номер прохода: стороны одного ряда козел, сходящиеся углом, — один проход (его держит один постовой). */
  row: number;
}

/** Зона оцепления: клетки внутри, куда выталкивать посторонних, клетки края изнутри и линии поперёк проходов. */
export interface CordonShape {
  cells: Set<number>;
  outside: Vec2[];
  edge: Vec2[];
  lines: CordonLine[];
}

/**
 * Числа линий: минимум клеток в проходе, длина ленты (дальше — козлы), на сколько клеток сторону можно сдвинуть наружу; far — во сколько клеток
 * прохода обходится каждая клетка сдвига (нет — сдвиг даром).
 */
export interface CordonCfg {
  minGap: number;
  tapeMax: number;
  snap: number;
  far?: number;
}

const DIRS: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** Прямоугольник клеток (включительно). */
interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Прямоугольники вокруг точек (сторона — 2r); задевающие друг друга или почти (зазор до 2 клеток) — один общий. */
function boxesOf(seeds: readonly Vec2[], r: number, ts: number): Box[] {
  const out: Box[] = [];
  for (const k of seeds) {
    const b: Box = { x0: Math.ceil((k.x - r) / ts - 0.5), y0: Math.ceil((k.y - r) / ts - 0.5), x1: Math.floor((k.x + r) / ts - 0.5), y1: Math.floor((k.y + r) / ts - 0.5) };
    for (let i = 0; i < out.length; i++) {
      const o = out[i];
      if (o.x0 > b.x1 + 3 || b.x0 > o.x1 + 3 || o.y0 > b.y1 + 3 || b.y0 > o.y1 + 3) continue;
      b.x0 = Math.min(b.x0, o.x0);
      b.y0 = Math.min(b.y0, o.y0);
      b.x1 = Math.max(b.x1, o.x1);
      b.y1 = Math.max(b.y1, o.y1);
      out.splice(i, 1);
      i = -1;
    }
    out.push(b);
  }
  return out;
}

/**
 * Граница оцепления — прямоугольник вокруг точек seeds (ближе r px по каждой оси): клетки пола внутри, связные с ними
 * (стены и двери не пересекает). Сторону сдвигают наружу на cfg.snap клеток, если так перекрывать меньше: дотянуть до
 * стены вместо узкого прохода вдоль неё, встать в узком месте улицы. Клетки у края, за которыми ещё пол, — проходы;
 * каждый ряд таких клеток — прямая линия оцепления. taken — клетки чужой зоны: между ними и этой линии не ставят.
 * Результат — в out (поля очищаются).
 */
export function buildCordon(ctx: Pick<AiContext, 'map' | 'nav'>, seeds: readonly Vec2[], r: number, cfg: CordonCfg, out: CordonShape, taken?: (tile: number) => boolean): void {
  const { map, nav } = ctx;
  const ts = map.tileSize;
  const W = map.width;
  out.cells.clear();
  out.outside.length = 0;
  out.edge.length = 0;
  out.lines.length = 0;
  if (!seeds.length) return;
  const boxes = boxesOf(seeds, r, ts);
  // Окно карты вокруг прямоугольников: сдвиги сторон перебирают заливкой, по массивам окна это доли миллисекунды.
  const pad = cfg.snap + 1;
  const wx0 = Math.min(...boxes.map((b) => b.x0)) - pad;
  const wy0 = Math.min(...boxes.map((b) => b.y0)) - pad;
  const ww = Math.max(...boxes.map((b) => b.x1)) + pad - wx0 + 1;
  const wh = Math.max(...boxes.map((b) => b.y1)) + pad - wy0 + 1;
  const open = new Uint8Array(ww * wh);
  for (let y = 0; y < wh; y++) for (let x = 0; x < ww; x++) if (!map.isSolid(wx0 + x, wy0 + y) && map.tileAt(wx0 + x, wy0 + y) !== T.DOOR) open[y * ww + x] = 1;
  const inBox = (tx: number, ty: number): boolean => boxes.some((b) => tx >= b.x0 && tx <= b.x1 && ty >= b.y0 && ty <= b.y1);
  const inside = new Uint8Array(ww * wh);
  const cells: number[] = [];
  /** Залить от точек; вернуть, сколько граней клеток края смотрит на пол снаружи (столько и перекрывать). */
  const flood = (): number => {
    inside.fill(0);
    cells.length = 0;
    for (const k of seeds) {
      const i = (Math.floor(k.y / ts) - wy0) * ww + Math.floor(k.x / ts) - wx0;
      if (i < 0 || i >= inside.length || inside[i]) continue;
      inside[i] = 1;
      cells.push(i);
    }
    let gaps = 0;
    for (let n = 0; n < cells.length; n++) {
      const x = cells[n] % ww;
      const y = (cells[n] - x) / ww;
      for (const [dx, dy] of DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= ww || ny >= wh) continue;
        const j = ny * ww + nx;
        if (!open[j] || inside[j]) continue;
        if (!inBox(wx0 + nx, wy0 + ny)) {
          gaps++;
          continue;
        }
        inside[j] = 1;
        cells.push(j);
      }
    }
    return gaps;
  };
  let gaps = flood();
  if (cfg.snap > 0) {
    for (const b of boxes) {
      for (const [side, step] of [['x0', -1], ['x1', 1], ['y0', -1], ['y1', 1]] as const) {
        const from = b[side];
        let best = from;
        for (let k = 1; k <= cfg.snap; k++) {
          b[side] = from + step * k;
          const g = flood() + k * (cfg.far ?? 0);
          if (g >= gaps) continue;
          gaps = g;
          best = b[side];
        }
        b[side] = best;
      }
    }
    flood();
  }
  // Клетки края: рядом пол вне оцепления.
  const border: number[] = [];
  const beyond = new Set<number>();
  for (const i of cells) {
    const x = i % ww;
    const y = (i - x) / ww;
    out.cells.add((wy0 + y) * W + wx0 + x);
    let edge = false;
    for (const [dx, dy] of DIRS) {
      const j = (y + dy) * ww + x + dx;
      if (inside[j] || !open[j]) continue;
      edge = true;
      beyond.add(j);
    }
    if (edge) border.push(i);
  }
  // Куда выталкивать: проходимые якоря за краем.
  const seen = new Set<number>();
  for (const j of beyond) {
    const jx = j % ww;
    const a = nav.nearestWalkable((wx0 + jx + 0.5) * ts, (wy0 + (j - jx) / ww + 0.5) * ts, 2);
    if (a < 0 || seen.has(a)) continue;
    const x = nav.worldX(a);
    const y = nav.worldY(a);
    if (out.cells.has(Math.floor(y / ts) * W + Math.floor(x / ts))) continue;
    seen.add(a);
    out.outside.push({ x, y });
  }
  for (const i of border) {
    const x = i % ww;
    out.edge.push({ x: (wx0 + x + 0.5) * ts, y: (wy0 + (i - x) / ww + 0.5) * ts });
  }
  // Группы клеток края (8-связность) — проходы: в одном — или ленты, или козлы.
  const left = new Set(border);
  let rows = 0;
  while (left.size) {
    const first = left.values().next().value as number;
    left.delete(first);
    const group = [first];
    for (let g = 0; g < group.length; g++) {
      const gx = group[g] % ww;
      const gy = (group[g] - gx) / ww;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const j = (gy + dy) * ww + gx + dx;
          if (!left.has(j)) continue;
          left.delete(j);
          group.push(j);
        }
      }
    }
    if (group.length < cfg.minGap) continue;
    const runs: [Vec2, Vec2][] = [];
    for (const [dx, dy] of DIRS) {
      // Ряд клеток, чья сторона (dx, dy) смотрит наружу: подряд вдоль другой оси.
      const along = dx ? ww : 1;
      const row = group.filter((i) => {
        const j = i + dy * ww + dx;
        if (!open[j] || inside[j]) return false;
        const x = i % ww;
        const tile = (wy0 + (i - x) / ww) * W + wx0 + x;
        return !taken?.(tile) && !taken?.(tile + dy * W + dx);
      });
      row.sort((p, q) => (dx ? (p % ww) - (q % ww) || p - q : p - q));
      for (let a = 0; a < row.length; ) {
        let b = a;
        while (b + 1 < row.length && row[b + 1] === row[b] + along) b++;
        // Конец — грань стены; если за ним пол снаружи (угол ограждения) — середина клетки: там сходятся две линии.
        const end = (i: number, dir: 1 | -1): Vec2 => {
          const n = i + along * dir;
          const half = open[n] && !inside[n] ? 0 : ts / 2;
          const x = i % ww;
          return { x: (wx0 + x + 0.5) * ts + (dx ? 0 : half * dir), y: (wy0 + (i - x) / ww + 0.5) * ts + (dx ? half * dir : 0) };
        };
        const p = end(row[a], -1);
        const q = end(row[b], 1);
        if (Math.hypot(q.x - p.x, q.y - p.y) >= ts) runs.push([p, q]);
        a = b + 1;
      }
    }
    let len = 0;
    for (const [p, q] of runs) len += Math.hypot(q.x - p.x, q.y - p.y);
    if (len > cfg.tapeMax) {
      for (const pts of runs) out.lines.push({ pts, barrier: true, row: rows });
      rows++;
    } else for (const pts of runs) out.lines.push({ pts, barrier: false, row: rows++ });
  }
}
