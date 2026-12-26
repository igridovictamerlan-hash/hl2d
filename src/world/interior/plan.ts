import { INTERIOR } from '../../config/interiorLook';
import { TS, joined, type Ctx, type House, type Item, type Rect, type Room } from './model';
import { isFlat } from './furniture';
import { plot, textWidth } from './plotterFont';

const K = INTERIOR.plan;
const seg = (g: Ctx, ...p: number[]) => { g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.stroke(); };

/** Условное обозначение вещи: u вдоль стены, t от стены. */
function symbol(g: Ctx, i: Item): void {
  const flip = i.rot === 1 || i.rot === 3;
  const a = flip ? i.h : i.w;
  const d = flip ? i.w : i.h;
  g.save();
  g.translate(i.x + i.w / 2, i.y + i.h / 2);
  g.rotate((i.rot * Math.PI) / 2);
  g.translate(-a / 2, -d / 2);
  g.strokeStyle = K.mid; g.fillStyle = K.paper; g.lineWidth = 0.55;
  const box = (x: number, y: number, w: number, h: number, r = 0) => { g.beginPath(); if (r) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h); g.fill(); g.stroke(); };
  const circ = (x: number, y: number, r: number) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.stroke(); };
  const oval = (x: number, y: number, rx: number, ry: number) => { g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, 7); g.fill(); g.stroke(); };
  const fine = () => { g.lineWidth = 0.32; };
  switch (i.kind) {
    case 'rug': g.setLineDash([2, 1.2]); fine(); g.strokeRect(0, 0, a, d); g.setLineDash([]); break;
    case 'bed': case 'bed2': { box(0, 0, a, d); fine(); const n = i.kind === 'bed2' ? 2 : 1; const pw = (a - 3 - (n - 1)) / n; for (let q = 0; q < n; q++) box(1.5 + q * (pw + 1), 1.8, pw, 6, 1.5); seg(g, 0, 11, a, 11); seg(g, 0, 11, a * 0.45, 17, a, 11); break; }
    case 'nightstand': box(0, 0, a, d); fine(); circ(a / 2, d / 2, 2.2); seg(g, a / 2 - 3, d / 2, a / 2 + 3, d / 2); seg(g, a / 2, d / 2 - 3, a / 2, d / 2 + 3); break;
    case 'wardrobe': box(0, 0, a, d); fine(); seg(g, 1.5, d / 2, a - 1.5, d / 2); for (let u = 3; u < a - 2; u += 2.2) seg(g, u, d * 0.22, u + 0.7, d * 0.78); break;
    case 'bookshelf': case 'fx_shelf': case 'rack': case 'fx_pegboard': case 'fx_stand': box(0, 0, a, d); fine(); seg(g, 0, 0, a, d); seg(g, 0, d, a, 0); break;
    case 'fx_gondola': box(0, 0, a, d); fine(); seg(g, 0, d / 2, a, d / 2); for (let u = 8; u < a; u += 8) seg(g, u, 0, u, d); break;
    case 'dresser': case 'sideboard': box(0, 0, a, d); fine(); for (let q = 1; q < 3; q++) seg(g, (a * q) / 3, 0, (a * q) / 3, d); seg(g, 0, d - 1.6, a, d - 1.6); break;
    case 'radio': box(0, 0, a, d); fine(); circ(a * 0.3, d / 2, 2.2); seg(g, a * 0.55, d * 0.35, a - 1.5, d * 0.35); seg(g, a * 0.55, d * 0.6, a - 1.5, d * 0.6); break;
    case 'tv': box(0, 0, a, d); fine(); g.strokeRect(a / 2 - 8, 2, 16, 5); seg(g, a / 2 - 6, 7, a / 2, d - 1, a / 2 + 6, 7); break;
    case 'desk': box(0, 0, a, d); fine(); g.strokeRect(3, 2.4, 6, 7); seg(g, a - 8, 0, a - 8, d); circ(a - 4, 4, 2); break;
    case 'chair': box(0.8, 1.2, a - 1.6, d - 1.8, 1.8); fine(); seg(g, 0.8, 2.8, a - 0.8, 2.8); break;
    case 'stool': circ(a / 2, d / 2, a / 2); break;
    case 'table': case 'table_s': case 'table_l': box(0, 0, a, d, 1); fine(); circ(a * 0.18, d / 2, 2); circ(a * 0.82, d / 2, 2); break;
    case 'cardtable': box(0, 0, a, d, 1); fine(); g.strokeRect(2.6, 2.6, a - 5.2, d - 5.2); break;
    case 'coffee': box(0, 0, a, d, 2); break;
    case 'fx_table': circ(a / 2, d / 2, Math.min(a, d) / 2); fine(); circ(a / 2, d / 2, 1.6); break;
    case 'sofa': case 'armchair': box(0, 0, a, d, 2); fine(); g.strokeRect(2.8, 4, a - 5.6, d - 4); if (i.kind === 'sofa') for (const q of [1 / 3, 2 / 3]) seg(g, 2.8 + (a - 5.6) * q, 4, 2.8 + (a - 5.6) * q, d); break;
    case 'bench': box(0, 0, a, d); fine(); seg(g, 0, d / 2, a, d / 2); break;
    case 'piano': box(0, 0, a, d); fine(); seg(g, 0, d * 0.6, a, d * 0.6); for (let u = 2; u < a; u += 2) seg(g, u, d * 0.6, u, d); break;
    case 'plant': fine(); circ(a / 2, d / 2, a / 2); for (let q = 0; q < 8; q++) { const t = (q * Math.PI) / 4; seg(g, a / 2, d / 2, a / 2 + (Math.cos(t) * a) / 2, d / 2 + (Math.sin(t) * d) / 2); } break;
    case 'lamp': fine(); circ(a / 2, d / 2, a / 2 - 0.5); seg(g, a / 2 - 2.6, d / 2 - 2.6, a / 2 + 2.6, d / 2 + 2.6); seg(g, a / 2 - 2.6, d / 2 + 2.6, a / 2 + 2.6, d / 2 - 2.6); break;
    case 'coats': box(0, 0, a, d); fine(); for (let u = 2; u < a - 1; u += 2.4) seg(g, u, 0.6, u, d - 0.6); break;
    case 'fridge': case 'fx_fridge': box(0, 0, a, d, 0.8); fine(); seg(g, 0, d - 1.8, a, d - 1.8); plot(g, 'Х', a / 2, d / 2 + 1, 4, 0); break;
    case 'stove': box(0, 0, a, d); fine(); for (const [u, t] of [[0.28, 0.3], [0.72, 0.3], [0.28, 0.72], [0.72, 0.72]]) circ(a * u, d * t, 1.9); break;
    case 'unit': box(0, 0, a, d); fine(); seg(g, 0, d - 1.4, a, d - 1.4); break;
    case 'sinkunit': box(0, 0, a, d); fine(); box(2.4, 2, 7.6, d - 4.6, 1.4); circ(6.2, d / 2, 0.7); for (let u = 11.4; u < a - 1; u += 1.6) seg(g, u, 2.4, u, d - 3); break;
    case 'tub': box(0, 0, a, d); fine(); g.beginPath(); g.roundRect(1.8, 1.8, a - 3.6, d - 3.6, [2, 5, 5, 2]); g.stroke(); circ(5, d / 2, 0.9); break;
    case 'shower': box(0, 0, a, d); fine(); seg(g, 0, 0, a, d); seg(g, 0, d, a, 0); circ(a / 2, d / 2, 1.6); break;
    case 'toilet': box(0.4, 0, a - 0.8, 3.4); oval(a / 2, 8.6, a / 2 - 0.8, 5); fine(); oval(a / 2, 8.6, a / 2 - 2.2, 3.2); break;
    case 'sink': box(0, 0, a, d, 1.4); fine(); oval(a / 2, d / 2 + 0.6, a / 2 - 1.8, d / 2 - 2); break;
    case 'washer': box(0, 0, a, d); fine(); circ(a / 2, d / 2, 3.4); plot(g, 'СМ', a / 2, d / 2 + 1.3, 2.6, 0); break;
    case 'ironstove': g.lineWidth = 0.7; box(0, 0, a, d); fine(); circ(a / 2, d / 2, 2.4); for (let u = -d; u < a; u += 2.4) seg(g, Math.max(0, u), Math.min(d, d + u), Math.min(a, u + d), Math.max(0, u + d - a)); break;
    case 'basin': fine(); circ(a / 2, d / 2, a / 2); circ(a / 2, d / 2, a / 2 - 1.2); break;
    case 'bike': fine(); oval(a * 0.2, d / 2, 4.6, 0.8); oval(a * 0.8, d / 2, 4.6, 0.8); seg(g, a * 0.2, d / 2, a * 0.8, d / 2); seg(g, a * 0.72, d / 2 - 2.6, a * 0.72, d / 2 + 2.6); break;
    case 'fx_bar': case 'fx_counter': case 'fx_case': box(0, 0, a, d); fine(); seg(g, 0, d - 2, a, d - 2); if (i.kind === 'fx_case') seg(g, 0, 2, a, 2); break;
    // Казённая мебель (publicItems.ts).
    case 'cot': box(0, 0, a, d); fine(); box(1.6, 1.8, a - 3.2, 5, 1.2); seg(g, 0, 9, a, 9); break;
    case 'stretcher': box(0, 0, a, d, 1.4); fine(); box(1.8, 1.8, a - 3.6, 5, 1.2); for (const [u, t] of [[1.6, d - 2], [a - 1.6, d - 2]]) circ(u, t, 1); break;
    case 'locker': box(0, 0, a, d); fine(); seg(g, a / 2, 0, a / 2, d); seg(g, 0, d, a / 2, 0); seg(g, a / 2, 0, a, d); break;
    case 'medcab': box(0, 0, a, d); fine(); seg(g, a / 2 - 2.6, d / 2, a / 2 + 2.6, d / 2); seg(g, a / 2, d / 2 - 2.6, a / 2, d / 2 + 2.6); seg(g, 0, d - 1.4, a, d - 1.4); break;
    case 'mess': box(0, 0, a, d); fine(); seg(g, 0, d / 2, a, d / 2); for (let u = 8; u < a - 4; u += 16) { circ(u, 3.4, 1.7); circ(u, d - 3.4, 1.7); } break;
    case 'messbar': box(0, 0, a, d - 3); fine(); for (let u = 14, k = 0; u < a - 8; u += 24, k++) k % 3 < 2 ? circ(u, 5.6, 3.8) : g.strokeRect(u - 5, 2, 10, 7); for (const t of [d - 2, d - 0.6]) seg(g, 0, t, a, t); break;
    case 'post': box(0, 0, a, d); fine(); seg(g, 0, d - 2, a, d - 2); for (let u = Math.min(9, a / 2); u < a - 4; u += 30) { g.strokeRect(u - 4.4, 2, 5.4, 4); g.strokeRect(u + 3, 2, 4, 5.6); } break;
    case 'schoolrow': { box(0, 0, a, d); fine(); const n = Math.max(1, Math.round(a / 16)); for (let k = 0; k < n; k++) { if (k) seg(g, (a * k) / n, 0, (a * k) / n, d); g.strokeRect((a * (k + 0.5)) / n - 3, d - 7.4, 6, 4.6); } break; }
    case 'lectern': box(0, 0, a, d); fine(); seg(g, 0, d, a / 2, d * 0.3, a, d); break;
    case 'railing': seg(g, 0, d / 2, a, d / 2); for (let u = 1.5; u < a; u += 15.4) circ(u, d / 2, 1.3); break;
    case 'turnstile': fine(); for (let k = 0; k < 3; k++) { const t = (k * Math.PI * 2) / 3 + 0.5; seg(g, a / 2, d / 2, a / 2 + Math.cos(t) * a * 0.48, d / 2 + Math.sin(t) * d * 0.48); } circ(a / 2, d / 2, 1.8); break;
    case 'rangebar': box(0, 0, a, d); fine(); for (let u = 16; u < a; u += 16) seg(g, u, 0, u, d); seg(g, 0, d - 2, a, d - 2); break;
    case 'workbench': box(0, 0, a, d); fine(); g.strokeRect(3, 2.6, 5, 6); seg(g, 5.5, 1, 5.5, 11); seg(g, 0, d - 1.6, a, d - 1.6); break;
    case 'turbine': circ(a / 2, d / 2, a / 2 - 1); fine(); circ(a / 2, d / 2, a / 2 - 5); circ(a / 2, d / 2, 3); for (let k = 0; k < 12; k++) { const t = (k * Math.PI) / 6; seg(g, a / 2 + Math.cos(t) * 3, d / 2 + Math.sin(t) * 3, a / 2 + Math.cos(t + 0.5) * (a / 2 - 5), d / 2 + Math.sin(t + 0.5) * (a / 2 - 5)); } break;
    case 'crate': case 'cartons': case 'trunk': case 'safe': fine(); box(0, 0, a, d); seg(g, 0, 0, a, d); break;
    // Бар: стойка с кранами, горка, круглые столы, бильярд с лузами, помост и ковры — пунктиром.
    case 'bar_counter': box(0, 0, a, d); fine(); seg(g, 0, d - 3, a, d - 3); for (const q of [-8, 0, 8]) circ(a / 2 + q, d * 0.4, 1.4); g.strokeRect(a - 16, 3, 10, 7); break;
    case 'bar_shelf': box(0, 0, a, d); fine(); seg(g, 0, d / 2, a, d / 2); for (let u = 3; u < a - 1; u += 4) { circ(u, d * 0.27, 1.1); circ(u, d * 0.73, 1.1); } break;
    case 'bar_table': case 'bar_vip': circ(a / 2, d / 2, a / 2); fine(); circ(a / 2, d / 2, a / 2 - 2.4); if (i.kind === 'bar_vip') circ(a / 2, d / 2, 2); break;
    case 'bar_cards': circ(a / 2, d / 2, a / 2); fine(); circ(a / 2, d / 2, a / 2 - 3.4); g.strokeRect(a / 2 - 2, d / 2 - 2.8, 4, 5.6); break;
    case 'bar_arm': circ(a / 2, d / 2, a / 2); fine(); circ(a / 2, d / 2, a / 2 - 1.6); for (const q of [-3, 0, 3]) seg(g, a / 2 + q, 3, a / 2 + q, d - 3); break;
    case 'bar_pool': box(0, 0, a, d); fine(); g.strokeRect(3.4, 3.4, a - 6.8, d - 6.8); for (const u of [3, a / 2, a - 3]) { circ(u, 3, 2); circ(u, d - 3, 2); } seg(g, a * 0.24, 3.4, a * 0.24, d - 3.4); break;
    case 'bar_rug': case 'bar_stage': case 'bar_mat': g.setLineDash([2, 1.2]); fine(); g.strokeRect(0, 0, a, d); g.setLineDash([]); break;
    case 'bar_tiles': fine(); g.globalAlpha = 0.5; for (let u = 8; u < a; u += 8) seg(g, u, 0, u, d); for (let u = 8; u < d; u += 8) seg(g, 0, u, a, u); g.globalAlpha = 1; break;
    case 'fireplace': box(0, 0, a, d); fine(); seg(g, a / 2 - 11, d, a / 2 - 8, d * 0.35, a / 2 + 8, d * 0.35, a / 2 + 11, d); for (const q of [-4, 0, 4]) seg(g, a / 2 + q, d - 1, a / 2 + q, d * 0.55); break;
    case 'kegs': box(0, 0, a, d); fine(); circ(a * 0.27, d / 2, 5.4); circ(a * 0.73, d / 2, 5.4); break;
    default: fine(); box(0, 0, a, d);
  }
  g.restore();
}

const WET = new Set(['bath', 'kitchen', 'cafe_kitchen']);

/** Дом чертежом (синька): штриховка стен, проёмы с дугами, окна, мебель условными знаками, номер и площадь комнат. */
export function drawPlan(g: Ctx, H: House): void {
  for (const _ of planSteps(g, H));
}

/** Тот же чертёж по кусочку (InteriorLayer.ahead). */
export function* planSteps(g: Ctx, H: House): Generator<void, void, void> {
  const cells = [...H.cells()];
  const { x0, y0, x1, y1 } = H.b;
  const X = x0 * TS;
  const Y = y0 * TS;
  const W = (x1 - x0 + 1) * TS;
  const D = (y1 - y0 + 1) * TS;
  g.lineCap = 'round'; g.lineJoin = 'round';
  // Штриховка — на всю рамку, лишнее снаружи дома стирается: вырезать контур дома из сотен клеток видеокарте втрое дольше.
  g.fillStyle = K.paper; g.fillRect(X, Y, W, D);
  // Каждая черта — повёрнутый тонкий прямоугольник: их видеокарта рисует пачкой, а росчерк во весь дом — нет.
  g.save(); g.translate(X, Y + D); g.rotate(-Math.PI / 4); g.fillStyle = K.hatch;
  for (let q = -D; q < W; q += 2.3) g.fillRect(q * Math.SQRT1_2, q * Math.SQRT1_2 - 0.16, D * Math.SQRT2, 0.32);
  g.restore();
  const away: Rect[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (H.cell(x, y) === 'out') away.push({ x: x * TS, y: y * TS, w: TS, h: TS });
  for (const r of joined(away)) g.clearRect(r.x, r.y, r.w, r.h);
  yield;
  // Наружная линия стены.
  g.fillStyle = K.line;
  for (const [x, y] of cells) {
    if (H.cell(x, y - 1) === 'out') g.fillRect(x * TS, y * TS, TS, 1.1);
    if (H.cell(x, y + 1) === 'out') g.fillRect(x * TS, (y + 1) * TS - 1.1, TS, 1.1);
    if (H.cell(x - 1, y) === 'out') g.fillRect(x * TS, y * TS, 1.1, TS);
    if (H.cell(x + 1, y) === 'out') g.fillRect((x + 1) * TS - 1.1, y * TS, 1.1, TS);
  }
  const open = cells.filter(([, , c]) => c !== 'wall');
  const rects = open.map(([x, y]) => H.floorRect(x, y, true));
  const floor = joined(rects);
  for (const r of floor) g.fillRect(r.x - 1.1, r.y - 1.1, r.w + 2.2, r.h + 2.2);
  g.fillStyle = K.paper; for (const r of floor) g.fillRect(r.x, r.y, r.w, r.h);
  yield;
  // Плитка в мокрых комнатах — одним росчерком на все.
  const q = 5.334;
  g.strokeStyle = K.thin; g.globalAlpha = 0.4; g.lineWidth = 0.22; g.beginPath();
  for (const r of joined(open.flatMap(([x, y, c], i) => (c === 'floor' && WET.has(H.roomAt(x, y)?.kind ?? '') ? [rects[i]] : [])))) {
    for (let u = Math.ceil(r.x / q) * q; u < r.x + r.w; u += q) { g.moveTo(u, r.y); g.lineTo(u, r.y + r.h); }
    for (let u = Math.ceil(r.y / q) * q; u < r.y + r.h; u += q) { g.moveTo(r.x, u); g.lineTo(r.x + r.w, u); }
  }
  g.stroke(); g.globalAlpha = 1;
  yield;
  doors(g, H);
  windows(g, H);
  const placed = [...H.items, ...H.signs].map((i) => onPlan(H, i));
  for (const [n, i] of placed.entries()) {
    if (n % 12 === 0) yield;
    symbol(g, i);
  }
  for (const r of H.rooms) {
    yield;
    mark(g, r, placed);
  }
}

/** Створки и дуги открывания. */
function doors(g: Ctx, H: House): void {
  for (const d of H.doors) {
    const [x, y, w, h] = [d.x * TS, d.y * TS, d.w * TS, d.h * TS];
    const leaf = (hx: number, hy: number, ax: number, ay: number, bx: number, by: number, n: number) => {
      g.strokeStyle = K.line; g.lineWidth = 0.9; seg(g, hx, hy, hx + ax * n, hy + ay * n);
      g.strokeStyle = K.thin; g.lineWidth = 0.35;
      const a0 = Math.atan2(ay, ax);
      const a1 = Math.atan2(by, bx);
      g.beginPath(); g.arc(hx, hy, n, a0, a1, (a1 - a0 + Math.PI * 2) % (Math.PI * 2) > Math.PI); g.stroke();
    };
    if (d.axis === 'x') {
      const west = H.cell(d.x - 1, d.y) === 'out';
      const hx = d.outer ? (west ? x + TS : x) : d.into > 0 ? x + 11 : x + 5;
      const dir = d.outer ? (west ? 1 : -1) : d.into;
      leaf(hx, y, dir, 0, 0, 1, h / 2); leaf(hx, y + h, dir, 0, 0, -1, h / 2);
    } else {
      const north = H.cell(d.x, d.y - 1) === 'out';
      const hy = d.outer ? (north ? y + TS : y) : d.into > 0 ? y + 11 : y + 5;
      const dir = d.outer ? (north ? 1 : -1) : d.into;
      leaf(x, hy, 0, dir, 1, 0, w / 2); leaf(x + w, hy, 0, dir, -1, 0, w / 2);
    }
  }
}

function windows(g: Ctx, H: House): void {
  for (const o of H.windows) {
    const v = o.out === 1 || o.out === 3;
    const deep = (o.deep - 1) * TS + 11;
    const line = (t0: number, u0: number, t1: number, u1: number, lw: number) => { g.lineWidth = lw; if (v) seg(g, t0, u0, t1, u1); else seg(g, u0, t0, u1, t1); };
    g.save();
    if (v) { g.translate((o.x + (o.out === 1 ? 1 : 0)) * TS, 0); g.scale(o.out === 1 ? -1 : 1, 1); } else { g.translate(0, (o.y + (o.out === 2 ? 1 : 0)) * TS); g.scale(1, o.out === 2 ? -1 : 1); }
    g.fillStyle = K.paper; if (v) g.fillRect(0, o.u0, deep + 0.8, o.u1 - o.u0); else g.fillRect(o.u0, 0, o.u1 - o.u0, deep + 0.8);
    g.strokeStyle = K.line;
    for (const [t, lw] of [[0.4, 0.6], [3.4, 0.35], [5.2, 0.35], [deep, 0.6]]) line(t, o.u0, t, o.u1, lw);
    for (const u of [o.u0, o.u1]) line(0, u, deep, u, 0.8);
    g.restore();
  }
}

/** Вещь на чертеже — вплотную к стене плана (на макете у северной и южной стен она стоит иначе). */
function onPlan(H: House, i: Item): Item {
  const cx = Math.floor((i.x + i.w / 2) / TS);
  if (i.rot === 0 && H.cell(cx, Math.floor((i.y - 2) / TS)) === 'wall') return { ...i, y: i.y - 4.8 };
  if (i.rot === 2 && H.cell(cx, Math.floor((i.y + i.h + 1) / TS)) === 'wall') return { ...i, y: i.y + 2.8 };
  return i;
}

/** Номер комнаты в кружке и площадь с чертой — на самом свободном месте комнаты. */
function mark(g: Ctx, r: Room, placed: readonly Item[]): void {
  // Клетка — полметра: площадь в квадратных метрах.
  const t = (r.area / 4).toFixed(1).replace('.', ',');
  const w = Math.max(10, textWidth(t, 4) + 3);
  const h = 16.5;
  let best: Rect = { x: r.x * TS, y: r.y * TS, w, h };
  let bs = Infinity;
  const near = placed.filter((i) => !isFlat(i.kind) && i.x < (r.x + r.w) * TS + 3 && i.x + i.w > r.x * TS - 3 && i.y < (r.y + r.h) * TS + 3 && i.y + i.h > r.y * TS - 3);
  for (let y = r.y * TS - 3; y + h <= (r.y + r.h) * TS + 3; y += 3) for (let x = r.x * TS - 3; x + w <= (r.x + r.w) * TS + 3; x += 3) {
    let s = Math.hypot(x + w / 2 - (r.x + r.w / 2) * TS, y + h / 2 - (r.y + r.h / 2) * TS) * 0.4;
    for (let k = 0; k < near.length && s < bs; k++) {
      const i = near[k];
      const ox = Math.min(x + w, i.x + i.w) - Math.max(x, i.x);
      const oy = Math.min(y + h, i.y + i.h) - Math.max(y, i.y);
      if (ox > 0 && oy > 0) s += ox * oy;
    }
    if (s < bs) { bs = s; best = { x, y, w, h }; }
  }
  const cx = best.x + w / 2;
  g.fillStyle = K.paper; g.globalAlpha = 0.82; g.fillRect(best.x, best.y, w, h); g.globalAlpha = 1;
  g.strokeStyle = K.line; g.lineWidth = 0.5; g.fillStyle = K.paper; g.beginPath(); g.arc(cx, best.y + 5, 4.4, 0, 7); g.fill(); g.stroke();
  plot(g, String(r.n), cx - 0.3, best.y + 7, 4, 0); g.lineWidth = 0.45; plot(g, t, cx - 0.4, best.y + 14.6, 4, 0);
  g.lineWidth = 0.6; seg(g, cx - textWidth(t, 4) / 2 - 1, best.y + 16, cx + textWidth(t, 4) / 2 + 1, best.y + 16);
}
