/**
 * Название на заставке — трафаретными пиксельными буквами: тёплое лицо полосами, кирпичная толща, тёмный контур, пробоины и
 * сколы. Точка рисунка — та же, что у героев (TITLE.rows). Буква — 14 рядов клеток; ступеньки сглажены Scale2x и Scale3x.
 */
import { TITLE } from '../../config/title';
import { Rng } from '../../core/rng';
import { rgb } from '../../entities/pixel/grid';

const bar = (n: number, row: string): string[] => Array.from({ length: n }, () => row);
const ROUND_TOP = ['..###.###..', '.####.####.', '#####.#####', '####...####'];
const ROUND_LOW = [...ROUND_TOP].reverse();
const SIDES = '###.....###';
const BOWL = ['###.#####..', '###.######.', '###.#######', '###....####', SIDES, SIDES, '###....####', '###.#######', '###.######.', '###.#####..'];
const GLYPHS: Record<string, string[]> = {
  O: [...ROUND_TOP, ...bar(6, SIDES), ...ROUND_LOW],
  C: [...ROUND_TOP, SIDES, ...bar(4, '###........'), SIDES, ...ROUND_LOW],
  U: [...bar(10, SIDES), ...ROUND_LOW],
  P: [...BOWL, ...bar(4, '###........')],
  R: [...BOWL, '###..####..', '###...####.', '###....####', SIDES],
  A: ['....###....', '...#####...', '...#####...', '..###.###..', '..###.###..', '..###.###..', '.###...###.', '.###...###.', '.###...###.', '###.###.###', '###.###.###', ...bar(3, SIDES)],
  T: [...bar(3, '###########'), '...........', ...bar(10, '....###....')],
  I: bar(14, '###'),
  N: [SIDES, '####....###', '####....###', '#####...###', '#####...###', '###.##..###', '###.###.###', '###.###.###', '###..##.###', '###...#####', '###...#####', '###....####', '###....####', SIDES],
  J: [...bar(9, '......###'), '###...###', '####..###', '#####.###', '.###.###.', '..##.##..'],
  E: [...bar(3, '###.#####'), ...bar(2, '###......'), ...bar(3, '###.####.'), ...bar(3, '###......'), ...bar(3, '###.#####')],
};
const ROWS = 14;

/** Маска строки: клетка — u точек, ступеньки сглажены. */
function maskOf(text: string, u: number): { w: number; h: number; d: Uint8Array } {
  const space = 2;
  const letters = [...text].map((ch) => GLYPHS[ch]);
  const cols = letters.reduce((a, g) => a + g[0].length + space, -space);
  const cell = new Uint8Array(cols * ROWS);
  let x0 = 0;
  for (const g of letters) {
    g.forEach((row, y) => [...row].forEach((c, x) => { if (c === '#') cell[y * cols + x0 + x] = 1; }));
    x0 += g[0].length + space;
  }
  const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= cols || y >= ROWS ? 0 : cell[y * cols + x]);
  const w = cols * u;
  const h = ROWS * u;
  const d = new Uint8Array(w * h);
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < cols; x++) {
    const e = at(x, y), b = at(x, y - 1), t = at(x, y + 1), l = at(x - 1, y), r = at(x + 1, y);
    const cut = b !== t && l !== r;
    for (let j = 0; j < u; j++) for (let i = 0; i < u; i++) {
      let v = e;
      const up = j === 0, dn = j === u - 1, lf = i === 0, rt = i === u - 1;
      if (cut && up && lf && l === b) v = l;
      else if (cut && up && rt && r === b) v = r;
      else if (cut && dn && lf && l === t) v = l;
      else if (cut && dn && rt && r === t) v = r;
      d[(y * u + j) * w + x * u + i] = v;
    }
  }
  return { w, h, d };
}

/** Рисунок названия, точка в пиксель; вокруг — поле под контур и толщу. */
export function drawLogo(): HTMLCanvasElement {
  const L = TITLE.logo;
  const rng = new Rng(5);
  const lines = [maskOf(L.top, L.cell[0]), maskOf(L.main, L.cell[1])];
  const pad = 6;
  const W = lines[1].w + pad * 2;
  const H = pad + lines[0].h + L.depth[0] + L.gap + lines[1].h + L.depth[1] + pad + 4;
  const face = new Uint8Array(W * H);
  const line = new Uint8Array(W * H);
  const tops = [pad, pad + lines[0].h + L.depth[0] + L.gap];
  lines.forEach((m, n) => {
    const x0 = Math.round((W - m.w) / 2);
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (m.d[y * m.w + x]) {
      face[(y + tops[n]) * W + x + x0] = 1;
      line[(y + tops[n]) * W + x + x0] = n + 1;
    }
  });
  const solid = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H && face[y * W + x] > 0;
  // Полосы по сторонам верхней строки.
  const bx = Math.round((W - lines[0].w) / 2) - 12;
  const by = tops[0] + Math.round(lines[0].h / 2) - 2;
  for (const s of [-1, 1]) for (let i = 0; i < bx - 22; i++) for (let j = 0; j < 4; j++) {
    const x = s < 0 ? bx - i : W - 1 - bx + i;
    if (i > bx - 26 && (j === 0 || j === 3)) continue;
    face[(by + j) * W + x] = 1;
    line[(by + j) * W + x] = 3;
  }
  // Сколы по краям и пробоины — на главной строке.
  const edge: number[] = [];
  for (let y = tops[1]; y < tops[1] + lines[1].h; y++) for (let x = 0; x < W; x++) if (solid(x, y) && (!solid(x - 1, y) || !solid(x + 1, y) || !solid(x, y - 1))) edge.push(y * W + x);
  for (const p of edge) if (rng.chance(L.chips)) face[p] = 0;
  const holes = L.holes.map(([hx, hy]) => [Math.round(pad + hx * lines[1].w), Math.round(tops[1] + hy * lines[1].h)] as const);

  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(W, H);
  const px = new Uint32Array(img.data.buffer);
  const put = (x: number, y: number, c: string, a = 255, m = 1): void => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const [r, g, b] = rgb(c);
    px[y * W + x] = ((a << 24) | (Math.min(255, b * m) << 16) | (Math.min(255, g * m) << 8) | Math.min(255, r * m)) >>> 0;
  };
  // Толща: лицо, сдвинутое вниз; контур — вокруг лица и толщи.
  const depthOf = (n: number): number => (n === 2 ? L.depth[1] : n === 1 ? L.depth[0] : 2);
  const side = new Int8Array(W * H).fill(-1);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (solid(x, y)) for (let d = 1; d <= depthOf(line[y * W + x]); d++) {
    const p = (y + d) * W + x;
    if (y + d < H && !face[p] && (side[p] < 0 || side[p] > d)) side[p] = d;
  }
  const body = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H && (face[y * W + x] > 0 || side[y * W + x] > 0);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (body(x, y)) continue;
    let near = false;
    for (let j = -2; j <= 2 && !near; j++) for (let i = -2; i <= 2 && !near; i++) if (Math.abs(i) + Math.abs(j) < 4 && body(x + i, y + j)) near = true;
    if (near) put(x, y, L.ink);
    else if (body(x, y - 5) || body(x, y - 4) || body(x - 1, y - 4)) put(x, y, L.ink, 120);
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x;
    if (side[p] > 0) {
      const n = depthOf(line[p] || (y > tops[1] ? 2 : y < by || y > by + 6 ? 1 : 3));
      put(x, y, L.side[Math.min(3, Math.floor(((side[p] - 1) / n) * 4))]);
    } else if (face[p]) {
      const n = line[p];
      const top = n === 3 ? by : tops[n - 1];
      const tall = n === 3 ? 4 : lines[n - 1].h;
      // Полосы цвета с шахматным переходом.
      const v = ((y - top) / tall) * L.face.length;
      const k = Math.floor(v);
      const blend = v - k > 0.72 && (x + y) % 2 === 0 ? 1 : 0;
      const c = L.face[Math.min(L.face.length - 1, k + blend)];
      const scratch = n === 2 && rng.chance(0.035) ? 0.86 : 1;
      if (!solid(x, y - 1)) put(x, y, L.shine);
      else if (!solid(x, y + 1)) put(x, y, L.low);
      else put(x, y, c, 255, !solid(x - 1, y) ? 1.06 : !solid(x + 1, y) ? 0.88 : scratch);
    }
  }
  for (const [hx, hy] of holes) for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) {
    if (!solid(hx + i, hy + j)) continue;
    const r = Math.hypot(i, j);
    if (r < 2.4) put(hx + i, hy + j, L.ink);
    else if (r < 3.3) put(hx + i, hy + j, j > 0 ? L.shine : L.low);
    else if (r < 4.3 && rng.chance(0.3)) put(hx + i, hy + j, L.low);
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}
