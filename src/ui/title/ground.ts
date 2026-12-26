/**
 * Завал под ногами героев заставки: слева — баррикада (мешки, доски, ящики, шины, бочка с огнём), справа — блокпост ВС
 * (бетонные блоки, полосы, колючая проволока). Посередине низкий (TITLE.ridge): за ним видна улица. Рисуется один раз на
 * размер окна, точка рисунка — точка холста.
 */
import { TITLE } from '../../config/title';
import { Rng } from '../../core/rng';

const INK = '#150e0a';
const BAG = ['#a48a5e', '#7e6644', '#5c4930', '#3f3121'] as const;
const BLOCK = ['#9a9184', '#726b60', '#565047', '#3a3630'] as const;
const WOOD = ['#a97c4c', '#7f5a36', '#573c25'] as const;

type Side = 'people' | 'guard';
/** Высота завала в x точках от своего края: слева — склон, справа — уступы блоков. */
export function ridgeAt(side: Side, x: number): number {
  const R = TITLE.ridge[side];
  for (let i = 1; i < R.length; i++) {
    const [x1, y1] = R[i];
    if (x > x1) continue;
    const [x0, y0] = R[i - 1];
    return x1 === x0 ? y1 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return R[R.length - 1][1];
}

/** Бочка с огнём: середина от левого края, дно от низа, точек. */
export const BARREL = { x: 270, y: 82, w: 20, h: 25 } as const;

export function drawGround(w: number, h: number): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d')!;
  const rng = new Rng(77);
  const box = (x: number, y: number, bw: number, bh: number, c: string): void => {
    ctx.fillStyle = c;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(bw), Math.round(bh));
  };
  /** Мешок: пузатый, концы завязаны, шов и складки; лежит чуть косо. */
  const bag = (x0: number, y0: number, bw: number, bh: number, slope: number): void => {
    for (const [grow, tone] of [[1, false], [0, true]] as const) for (let i = -grow; i < bw + grow; i++) {
      const u = (i + 0.5) / bw;
      const round = Math.sqrt(Math.max(0, 1 - Math.abs(2 * u - 1) ** 3.4));
      const half = Math.max(1.5, (bh / 2) * round) + grow;
      const mid = y0 + bh / 2 + slope * (i - bw / 2);
      if (!tone) { box(x0 + i, mid - half, 1, half * 2, INK); continue; }
      box(x0 + i, mid - half, 1, half * 2, BAG[1]);
      box(x0 + i, mid - half, 1, 2, BAG[0]);
      box(x0 + i, mid + half * 0.25, 1, half * 0.75, BAG[2]);
      box(x0 + i, mid + half - 1.5, 1, 1.5, BAG[3]);
      if (i % 4 === 1 && u > 0.12 && u < 0.88) box(x0 + i, mid - half * 0.35, 2, 1, BAG[2]);
    }
    for (const e of [0, bw - 1]) box(x0 + e, y0 + bh / 2 - 2 + slope * (e - bw / 2), 1, 4, BAG[3]);
  };
  /** Бетонный блок: фаска, щербины, трещина, иногда — полосы. */
  const block = (x: number, y: number, bw: number, bh: number, stripes: boolean): void => {
    box(x - 1, y - 1, bw + 2, bh + 2, INK);
    box(x, y, bw, bh, BLOCK[1]);
    box(x, y, bw, 2, BLOCK[0]);
    box(x, y, 1, bh, BLOCK[0]);
    box(x, y + bh - 4, bw, 4, BLOCK[2]);
    if (stripes) for (let j = 0; j < 7; j++) for (let i = 1; i < bw - 1; i++) box(x + i, y + 4 + j, 1, 1, ((i + j) >> 2) % 2 ? '#2a221b' : '#c08a30');
    for (let i = 0; i < 7; i++) box(x + rng.range(1, bw - 3), y + rng.range(3, bh - 3), rng.chance(0.4) ? 2 : 1, 1, rng.chance(0.5) ? BLOCK[2] : BLOCK[3]);
    if (rng.chance(0.45)) for (let i = 0, cx = x + rng.range(6, bw - 6); i < bh - 3; i++, cx += rng.range(-1, 1)) box(cx, y + 2 + i, 1, 1, BLOCK[3]);
  };
  /** Доска от точки к точке, толщина t. */
  const plank = (x0: number, y0: number, x1: number, y1: number, t: number): void => {
    const n = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)));
    const at = (i: number): [number, number] => [x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n];
    const flat = Math.abs(x1 - x0) >= Math.abs(y1 - y0);
    const put = (i: number, from: number, len: number, c: string): void => {
      const [x, y] = at(i);
      if (flat) box(x, y + from, 1, len, c);
      else box(x + from, y, len, 1, c);
    };
    for (let i = -1; i <= n + 1; i++) put(i, -1, t + 2, INK);
    for (let i = 0; i <= n; i++) {
      put(i, 0, t, WOOD[1]);
      put(i, 0, 1, WOOD[0]);
      put(i, t - 1, 1, WOOD[2]);
      if (i % 9 < 5) put(i, t >> 1, 1, WOOD[2]);
    }
    for (const i of [3, n - 4]) put(i, 1, 1, '#d9c9a4');
  };
  /** Ящик с перекладиной. */
  const crate = (x: number, y: number, a: number): void => {
    box(x - 1, y - 1, a + 2, a + 2, INK);
    box(x, y, a, a, WOOD[1]);
    for (let i = 4; i < a; i += 5) box(x, y + i, a, 1, WOOD[2]);
    for (let i = 0; i < a; i++) box(x + i - 1, y + a - 1 - i, 3, 1, WOOD[0]);
    for (const [bx, by, bw, bh] of [[0, 0, a, 3], [0, a - 3, a, 3], [0, 0, 3, a], [a - 3, 0, 3, a]] as const) box(x + bx, y + by, bw, bh, WOOD[0]);
    box(x, y + a - 1, a, 1, WOOD[2]);
  };
  /** Шина стоймя. */
  const tyre = (cx: number, cy: number, r: number): void => {
    for (let j = -r - 1; j <= r + 1; j++) for (let i = -r - 1; i <= r + 1; i++) {
      const d = Math.hypot(i, j);
      if (d > r + 1 || d < r * 0.42) continue;
      const rim = d > r || d < r * 0.5;
      box(cx + i, cy + j, 1, 1, rim ? INK : d > r - 2 ? (((Math.atan2(j, i) * 8) | 0) % 2 ? '#3a342e' : '#221d19') : j < -r * 0.3 ? '#4b443c' : '#2c2722');
    }
  };
  const ring = (cx: number, cy: number, r: number, c: string): void => {
    for (let a = 0; a < 44; a++) box(cx + Math.cos((a / 44) * Math.PI * 2) * r * 0.8, cy + Math.sin((a / 44) * Math.PI * 2) * r, 1, 1, c);
  };

  const half = Math.ceil(w / 2);
  // Дальние ряды — первыми: нижние (ближние) их перекрывают.
  for (let level = 168, row = 0; level > -14; level -= 10, row++) {
    for (let x = -14 + (row % 2 ? 13 : 0); x < half - 6; x += 26) {
      const top = ridgeAt('people', Math.max(0, x + 13));
      if (top >= level - 3) bag(x + rng.range(-1, 1), h - level + rng.range(-1, 1), 27, 13, rng.range(-0.05, 0.09));
    }
  }
  crate(236, h - 106, 22);
  tyre(298, h - 86, 11);
  tyre(314, h - 78, 10);
  for (const [x0, y0, x1, y1, t] of [[92, 152, 146, 120, 5], [180, 126, 214, 98, 5], [150, 108, 200, 122, 4], [226, 84, 262, 90, 4], [286, 96, 334, 74, 4]] as const) plank(x0, h - y0, x1, h - y1, t);
  for (let level = 160, row = 0; level > -20; level -= 20, row++) {
    for (let x = -26 + (row % 2 ? 24 : 0); x < half - 14; x += 48) if (ridgeAt('guard', Math.max(0, x + 24)) >= level - 4) block(w - x - 47, h - level, 47, 19, (x * 7 + row * 3) % 5 === 0 || (level > 100 && rng.chance(0.3)));
  }
  // Колючая проволока — по верхним уступам.
  for (const [from, to, y] of [[78, 120, 152], [206, 262, 99], [264, 312, 81]] as const) for (let x = from; x < to; x += 7) {
    ring(w - x, h - y, 7, '#191310');
    ring(w - x - 1, h - y - 1, 7, '#b3a68e');
    box(w - x - 3, h - y - 9, 1, 3, '#d8ccb0');
  }
  // Бочка: огонь над ней рисует сцена.
  const B = BARREL;
  const bx = B.x - B.w / 2;
  const by = h - B.y - B.h;
  box(bx - 1, by - 1, B.w + 2, B.h + 2, INK);
  box(bx, by, B.w, B.h, '#6d432a');
  box(bx, by, 3, B.h, '#9a6440');
  box(bx + B.w - 6, by, 6, B.h, '#43291a');
  for (const j of [0, 9, 18]) {
    box(bx - 1, by + j, B.w + 2, 2, '#a26c45');
    box(bx - 1, by + j + 2, B.w + 2, 1, INK);
  }
  for (const [x, y] of [[4, 13], [10, 14], [14, 12], [7, 22], [13, 23]] as const) box(bx + x, by + y, 2, 2, '#ffb04c');

  // К низу — в темноту: там кнопки и ноги ближних героев.
  ctx.globalCompositeOperation = 'source-atop';
  const g = ctx.createLinearGradient(0, h - 168, 0, h);
  g.addColorStop(0, 'rgba(24, 13, 8, 0.18)');
  g.addColorStop(0.45, 'rgba(20, 12, 8, 0.42)');
  g.addColorStop(0.72, 'rgba(16, 10, 7, 0.74)');
  g.addColorStop(1, 'rgba(13, 8, 6, 0.97)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';
  return cv;
}
