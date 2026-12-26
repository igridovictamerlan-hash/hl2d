import { PIXEL } from '../config/pixelPawns';
import type { PawnDir } from '../entities/PawnRenderer';
import { drawPixelFrame, newFrame } from '../entities/pixel/pixelPawn';
import { Grid, cobble, draw, outline, shade, type Ctx } from './pixelArt';
import { lookCatalog } from './pixelLooks';

/**
 * Лист «Легион: варианты» (dev-страница sheets/legion-variants.html): броня Легиона по референсу шлема (шапка-купол
 * с язычком посередине, высокие боковые пластины, большой светлый овальный визор в тёмной рамке, серый щиток-шеврон
 * под ним; большие круглые наплечники с тёмной окантовкой). Одна векторная модель в
 * координатах силуэта 24×36 — четыре способа её нарисовать: A — пиксели как у всех пешек, B — крупнее (×1.25) тем же
 * пикселем, C — пиксель вдвое мельче, D — гладко, без пикселей. Только эскизы для выбора, в игру не входит.
 */

type Pt = [number, number];
type Mat = 'plate' | 'grey' | 'trim' | 'suit' | 'visor' | 'accent' | 'glow' | 'spec';
type Tone = 'dome' | 'cyl' | 'flat' | 'none';
interface Shape {
  id?: string;
  mat: Mat;
  pts: Pt[];
  tone?: Tone;
  /** Где свет на детали — доли её рамки (для купола). */
  light?: Pt;
  /** Только внутри другой детали (визор — по шлему). */
  clip?: string;
  /** Выступает: тень вправо-вниз на то, что под ней. */
  raised?: boolean;
  /** Дальняя нога — на тон темнее. */
  far?: boolean;
  /** Пиксельные варианты: деталь только при плотности не меньше. */
  minK?: number;
}
interface Palette {
  name: string;
  plate: string[];
  trim: string[];
  suit: string[];
  visor: string[];
  /** Серые детали: щиток под визором, вставки боковых пластин. */
  grey: string[];
  accent: string[];
  glow: string;
  spec: string;
}
interface Opts { eyes: boolean; sheen: boolean; core: boolean; padAccent: boolean }

// ——— Палитры: претор — белый, как на референсе; альфа — воронёная сталь ———
const SUIT = ['#0e1013', '#171a1e', '#21252a', '#2d3238', '#3b4148'];
const PRAETOR: Palette = {
  name: 'претор',
  plate: ['#6c7179', '#9a9fa6', '#c7cace', '#e5e5e1', '#fbfaf5'],
  trim: ['#14171b', '#1f2329', '#2e343b', '#424b54', '#606c77'],
  suit: SUIT,
  visor: ['#7f8a94', '#a9b4bd', '#cdd5db', '#e8ecee', '#ffffff'],
  grey: ['#4c5056', '#6f747a', '#93989e', '#b4b8bc', '#d0d3d5'],
  accent: ['#3c0b09', '#64120e', '#951b16', '#bd2b24', '#e0503f'],
  glow: '#ff3a24',
  spec: '#ffffff',
};
const ALPHA: Palette = {
  name: 'альфа',
  plate: ['#262d34', '#3a444d', '#535f6a', '#717e89', '#98a6b1'],
  trim: ['#0f1215', '#181c21', '#22282e', '#313840', '#46515b'],
  suit: SUIT,
  visor: ['#1d3a48', '#2c5a6e', '#45829b', '#74b2ca', '#c4ecf8'],
  grey: ['#1f2429', '#2d343b', '#3e4750', '#525d67', '#6a7680'],
  accent: ['#0f1215', '#181c21', '#22282e', '#313840', '#46515b'],
  glow: '#58d0ff',
  spec: '#ffffff',
};
const OPTS: Record<string, Opts> = {
  претор: { eyes: false, sheen: true, core: true, padAccent: true },
  альфа: { eyes: true, sheen: false, core: true, padAccent: false },
};

// ——— Геометрия ———
function arc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, n = 12): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180;
    out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return out;
}
const ell = (cx: number, cy: number, rx: number, ry: number): Pt[] => arc(cx, cy, rx, ry, 0, 360, 28).slice(0, -1);
const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
function rrect(x0: number, y0: number, x1: number, y1: number, r: number): Pt[] {
  return [
    ...arc(x1 - r, y0 + r, r, r, 270, 360, 4), ...arc(x1 - r, y1 - r, r, r, 0, 90, 4),
    ...arc(x0 + r, y1 - r, r, r, 90, 180, 4), ...arc(x0 + r, y0 + r, r, r, 180, 270, 4),
  ];
}
/** Полоса шириной w вдоль ломаной (канавки, кромки). */
function band(pts: Pt[], w: number): Pt[] {
  const l: Pt[] = [];
  const r: Pt[] = [];
  pts.forEach((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = (-(b[1] - a[1]) / len) * (w / 2);
    const ny = ((b[0] - a[0]) / len) * (w / 2);
    l.push([p[0] + nx, p[1] + ny]);
    r.push([p[0] - nx, p[1] - ny]);
  });
  return [...l, ...r.reverse()];
}
/** Зеркально относительно центра силуэта (x = 12). */
const mirror = (pts: Pt[]): Pt[] => pts.map(([x, y]) => [24 - x, y] as Pt).reverse();
const both = (s: Shape): Shape[] => [s, { ...s, id: s.id ? `${s.id}R` : undefined, pts: mirror(s.pts), clip: s.clip ? `${s.clip}R` : undefined }];

/** Лицом к зрителю: шлем по референсу, нагрудник, наплечники, пластины на руках и ногах. */
function figureS(o: Opts): Shape[] {
  const L: Shape[] = [];
  // Ноги: поддоспешник, бедро, колено (тёмное кольцо и чашка), голень, ботинок.
  L.push(...both({ mat: 'suit', tone: 'cyl', pts: [[8.1, 23], [11.9, 23], [11.65, 28.5], [11.45, 33], [8.55, 33], [8.35, 28.5]] }));
  L.push(...both({ mat: 'plate', tone: 'cyl', raised: true, pts: rrect(8.3, 23.6, 11.6, 27.0, 0.6) }));
  L.push(...both({ mat: 'trim', tone: 'dome', pts: ell(9.95, 28.0, 1.75, 1.3) }));
  L.push(...both({ mat: 'plate', tone: 'dome', raised: true, light: [0.3, 0.3], pts: ell(9.95, 27.85, 1.3, 0.95) }));
  L.push(...both({ mat: 'plate', tone: 'cyl', raised: true, pts: [[8.55, 29.1], [11.4, 29.1], [11.25, 32.5], [8.75, 32.5]] }));
  L.push(...both({ mat: 'trim', tone: 'flat', pts: [[8.3, 32.2], [11.6, 32.2], [11.85, 34.0], [11.75, 35], [8.05, 35], [8.0, 34.0]] }));
  L.push(...both({ mat: 'suit', tone: 'none', pts: rect(8.0, 34.45, 11.85, 35) }));
  // Пояс, набедренники.
  L.push({ mat: 'suit', tone: 'flat', pts: [[7.9, 21.4], [16.1, 21.4], [16.2, 24.2], [7.8, 24.2]] });
  L.push(...both({ mat: 'plate', tone: 'flat', raised: true, pts: [[7.7, 22.9], [10.95, 22.9], [10.75, 25.3], [8.0, 25.8]] }));
  L.push({ mat: 'trim', tone: 'flat', pts: rect(7.8, 21.6, 16.2, 23.0) });
  L.push({ mat: 'plate', tone: 'flat', raised: true, pts: rect(11.1, 21.75, 12.9, 22.95) });
  // Корпус: поддоспешник, пластины живота, нагрудник с канавками, воротник, ядро.
  L.push({ mat: 'suit', tone: 'cyl', pts: [[7.3, 12.8], [16.7, 12.8], [16.4, 21.8], [7.6, 21.8]] });
  L.push({ mat: 'plate', tone: 'flat', raised: true, pts: rrect(9.3, 19.3, 14.7, 20.4, 0.3) });
  L.push({ mat: 'plate', tone: 'flat', raised: true, pts: rrect(9.6, 20.65, 14.4, 21.75, 0.3) });
  L.push({
    id: 'chest', mat: 'plate', tone: 'dome', raised: true, light: [0.3, 0.15],
    pts: [[7.9, 13.0], [9.8, 12.6], [14.2, 12.6], [16.1, 13.0], [16.65, 14.6], [16.4, 17.1], [15.5, 18.6], [13.7, 19.15], [12, 18.7], [10.3, 19.15], [8.5, 18.6], [7.6, 17.1], [7.35, 14.6]],
  });
  L.push({ mat: 'trim', clip: 'chest', pts: band([[7.2, 14.5], [10.2, 16.25], [12, 16.7], [13.8, 16.25], [16.8, 14.5]], 0.55) });
  L.push({ mat: 'trim', clip: 'chest', minK: 2, pts: band([[8.4, 18.2], [12, 18.55], [15.6, 18.2]], 0.35) });
  L.push({ mat: 'trim', clip: 'chest', minK: 2, pts: rect(11.75, 14.2, 12.25, 16.2) });
  L.push({ mat: 'trim', tone: 'flat', pts: [[9.4, 12.2], [14.6, 12.2], [15.1, 13.3], [13.4, 14.3], [10.6, 14.3], [8.9, 13.3]] });
  if (o.core) L.push({ mat: 'glow', pts: rrect(11.05, 16.05, 12.95, 17.0, 0.25) });
  // Руки: рукав, наруч, перчатка.
  L.push(...both({ mat: 'suit', tone: 'cyl', pts: rect(4.85, 15.5, 7.25, 20.5) }));
  L.push(...both({ mat: 'plate', tone: 'cyl', raised: true, pts: [[4.65, 19.9], [7.4, 19.9], [7.3, 23.4], [4.8, 23.4]] }));
  L.push(...both({ mat: 'trim', tone: 'flat', pts: rrect(4.9, 23.2, 7.2, 25.4, 0.5) }));
  // Наплечники: купол, окантовка (у претора — красная), пластина под ним.
  L.push(...both({ id: 'pad', mat: 'plate', tone: 'dome', raised: true, light: [0.3, 0.2], pts: [...arc(6.3, 15.3, 3.15, 2.9, 180, 360, 14), [9.35, 16.6], [6.3, 17.25], [3.25, 16.6]] }));
  L.push(...both({ mat: o.padAccent ? 'accent' : 'trim', clip: 'pad', tone: 'flat', pts: rect(3.0, 15.95, 9.7, 17.4) }));
  L.push(...both({ mat: 'plate', tone: 'flat', raised: true, pts: [[4.1, 16.95], [8.6, 16.95], [8.3, 18.0], [4.5, 18.0]] }));
  // Шлем по референсу: высокие боковые пластины, большой светлый овальный визор в тёмной рамке, серый щиток-шеврон
  // под ним, сверху шапка-купол с язычком посередине.
  L.push({ mat: 'trim', tone: 'flat', pts: [[8.2, 3.5], [15.8, 3.5], [16.4, 11.4], [14.6, 12.8], [9.4, 12.8], [7.6, 11.4]] });
  L.push(...both({ mat: 'plate', tone: 'cyl', raised: true, pts: [[6.3, 4.75], [8.15, 4.25], [8.3, 11.9], [7.3, 12.95], [6.5, 12.6], [6.15, 8.6]] }));
  L.push(...both({ mat: 'grey', tone: 'flat', minK: 2, pts: [[6.85, 6.4], [7.75, 6.2], [7.85, 10.6], [6.95, 11.0]] }));
  L.push({ id: 'visor', mat: 'visor', tone: 'dome', light: [0.36, 0.22], pts: ell(12, 7.05, 3.3, 3.05) });
  L.push({ mat: 'spec', clip: 'visor', minK: 2, pts: ell(10.3, 5.5, 1.1, 0.42) });
  if (o.eyes) L.push({ mat: 'glow', clip: 'visor', pts: [[8.6, 6.95], [15.4, 6.95], [15.4, 7.5], [8.6, 7.5]] });
  // Тёмная кромка под шапкой — визор отделён от купола, как на референсе.
  L.push({ mat: 'trim', clip: 'visor', minK: 1.25, pts: band([[8.5, 5.05], [10.5, 4.25], ...arc(12, 4.4, 1.15, 1.5, 180, 0, 10), [13.5, 4.25], [15.5, 5.05]], 0.6) });
  L.push({ mat: 'grey', tone: 'flat', raised: true, pts: [[8.3, 9.65], [10.4, 10.5], [13.6, 10.5], [15.7, 9.65], [15.5, 10.9], [13.7, 11.95], [10.3, 11.95], [8.5, 10.9]] });
  L.push({
    id: 'cap', mat: 'plate', tone: 'dome', light: [0.34, 0.2],
    pts: [...arc(12, 4.9, 3.7, 3.3, 180, 360, 20), [15.5, 4.75], [13.5, 3.95], ...arc(12, 4.1, 1.15, 1.5, 0, 180, 10), [10.5, 3.95], [8.5, 4.75]],
  });
  L.push({ mat: 'spec', clip: 'cap', minK: 2, pts: ell(10.2, 2.9, 1.0, 0.45) });
  return L;
}

/** В профиль (смотрит вправо): ранец, нагрудник выступает, наплечник ближней руки, лицевая пластина вперёд. */
function figureE(o: Opts): Shape[] {
  const L: Shape[] = [];
  // Ранец.
  L.push({ mat: 'trim', tone: 'flat', pts: rrect(6.2, 13.0, 9.7, 21.2, 0.8) });
  L.push({ mat: 'plate', tone: 'cyl', raised: true, pts: rrect(6.6, 13.6, 9.25, 18.6, 0.6) });
  if (o.core) L.push({ mat: 'glow', pts: rect(7.3, 19.3, 8.7, 19.85) });
  // Дальняя нога, ближняя нога.
  L.push({ mat: 'suit', far: true, tone: 'cyl', pts: [[10.2, 23], [13.3, 23], [13.2, 33], [10.6, 33]] });
  L.push({ mat: 'trim', far: true, tone: 'flat', pts: [[10.1, 32.3], [13.4, 32.3], [14.6, 33.6], [14.7, 35], [10.0, 35]] });
  L.push({ mat: 'suit', tone: 'cyl', pts: [[10.9, 23], [14.6, 23], [14.3, 28.5], [14.0, 33], [11.3, 33], [11.1, 28.5]] });
  L.push({ mat: 'plate', tone: 'cyl', raised: true, pts: rrect(11.9, 23.6, 14.75, 27.0, 0.6) });
  L.push({ mat: 'trim', tone: 'dome', pts: ell(14.0, 28.0, 1.25, 1.3) });
  L.push({ mat: 'plate', tone: 'dome', raised: true, pts: ell(14.15, 27.85, 0.9, 1.0) });
  L.push({ mat: 'plate', tone: 'cyl', raised: true, pts: [[12.3, 29.1], [14.5, 29.1], [14.25, 32.5], [12.5, 32.5]] });
  L.push({ mat: 'trim', tone: 'flat', pts: [[11.0, 32.2], [14.2, 32.2], [15.9, 33.3], [16.2, 34.2], [16.0, 35], [10.8, 35]] });
  L.push({ mat: 'suit', tone: 'none', pts: rect(10.8, 34.45, 16.2, 35) });
  // Пояс, набедренник.
  L.push({ mat: 'suit', tone: 'flat', pts: [[9.4, 21.4], [15.3, 21.4], [15.2, 24.2], [9.6, 24.2]] });
  L.push({ mat: 'plate', tone: 'flat', raised: true, pts: [[11.6, 22.9], [15.2, 22.9], [15.5, 25.6], [12.4, 25.9]] });
  L.push({ mat: 'trim', tone: 'flat', pts: rect(9.3, 21.6, 15.4, 23.0) });
  // Корпус.
  L.push({ mat: 'suit', tone: 'cyl', pts: [[9.0, 12.8], [15.0, 12.8], [15.3, 21.8], [9.4, 21.8]] });
  L.push({ mat: 'plate', tone: 'flat', raised: true, pts: rrect(11.0, 19.3, 15.4, 20.4, 0.3) });
  L.push({ mat: 'plate', tone: 'flat', raised: true, pts: rrect(11.2, 20.65, 15.2, 21.75, 0.3) });
  L.push({ mat: 'plate', tone: 'cyl', pts: [[8.7, 13.2], [10.4, 13.0], [10.2, 19.0], [9.0, 19.2]] });
  L.push({
    id: 'chest', mat: 'plate', tone: 'dome', raised: true, light: [0.25, 0.15],
    pts: [[10.2, 12.9], [14.5, 12.8], [15.75, 13.9], [16.25, 15.8], [15.85, 18.0], [14.8, 19.15], [10.6, 19.0], [10.0, 16.0]],
  });
  L.push({ mat: 'trim', clip: 'chest', pts: band([[10.0, 14.3], [13.4, 16.0], [16.4, 16.4]], 0.55) });
  L.push({ mat: 'trim', clip: 'chest', minK: 2, pts: band([[10.4, 18.1], [15.9, 18.2]], 0.35) });
  if (o.core) L.push({ mat: 'glow', pts: rrect(15.3, 15.95, 16.15, 16.9, 0.2) });
  L.push({ mat: 'trim', tone: 'flat', pts: [[10.6, 12.2], [14.6, 12.3], [15.3, 13.3], [14.0, 14.1], [10.6, 13.8]] });
  // Ближняя рука.
  L.push({ mat: 'suit', tone: 'cyl', pts: rect(11.0, 15.5, 13.4, 20.5) });
  L.push({ mat: 'plate', tone: 'cyl', raised: true, pts: [[10.85, 19.9], [13.6, 19.9], [13.5, 23.4], [11.0, 23.4]] });
  L.push({ mat: 'trim', tone: 'flat', pts: rrect(11.05, 23.2, 13.4, 25.4, 0.5) });
  L.push({ id: 'pad', mat: 'plate', tone: 'dome', raised: true, light: [0.3, 0.2], pts: [...arc(12.2, 15.3, 3.1, 2.9, 180, 360, 14), [15.2, 16.6], [12.2, 17.25], [9.2, 16.6]] });
  L.push({ mat: o.padAccent ? 'accent' : 'trim', clip: 'pad', tone: 'flat', pts: rect(9.0, 15.95, 15.6, 17.4) });
  L.push({ mat: 'plate', tone: 'flat', raised: true, pts: [[10.0, 16.95], [14.5, 16.95], [14.2, 18.0], [10.4, 18.0]] });
  // Шлем по референсу в профиль: боковая пластина над ухом, визор дугой вперёд, щиток под ним, шапка с язычком.
  L.push({ mat: 'trim', tone: 'flat', pts: [[7.6, 4.5], [16.4, 3.9], [17.25, 7.0], [16.95, 10.6], [15.6, 12.4], [13.2, 12.9], [9.6, 12.8], [7.9, 11.0]] });
  L.push({ id: 'visor', mat: 'visor', tone: 'dome', light: [0.45, 0.25], pts: [...arc(13.9, 7.1, 3.3, 3.05, 270, 450, 16)] });
  L.push({ mat: 'spec', clip: 'visor', minK: 2, pts: ell(15.4, 5.4, 0.9, 0.4) });
  if (o.eyes) L.push({ mat: 'glow', clip: 'visor', pts: [[14.0, 6.95], [17.3, 6.95], [17.3, 7.5], [14.0, 7.5]] });
  L.push({ mat: 'plate', tone: 'cyl', raised: true, pts: [[9.2, 4.6], [13.3, 4.1], [14.0, 6.0], [13.7, 9.6], [14.25, 12.0], [12.8, 12.95], [9.6, 12.75], [8.8, 10.5], [8.6, 6.5]] });
  L.push({ mat: 'grey', tone: 'flat', minK: 1.25, pts: [[10.2, 6.2], [12.6, 6.0], [12.6, 10.0], [10.4, 10.3]] });
  L.push({ mat: 'grey', tone: 'flat', raised: true, pts: [[13.9, 9.85], [16.9, 9.65], [16.65, 10.9], [15.3, 11.95], [13.9, 11.95]] });
  L.push({
    id: 'cap', mat: 'plate', tone: 'dome', raised: true, light: [0.4, 0.2],
    pts: [...arc(11.9, 5.0, 4.6, 3.4, 180, 360, 20), [16.55, 4.6], ...arc(16.0, 4.45, 0.75, 0.9, 0, 180, 8), [12.0, 4.0], [9.2, 4.5], [8.7, 6.2], [7.7, 7.8], [7.25, 6.4]],
  });
  L.push({ mat: 'spec', clip: 'cap', minK: 2, pts: ell(10.4, 2.7, 1.1, 0.45) });
  return L;
}

// ——— Пиксели: своя растеризация (центр пикселя внутри детали), тени полосами ———
function inside(pts: Pt[], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
interface Box { x0: number; y0: number; x1: number; y1: number }
function boxOf(pts: Pt[]): Box {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const [x, y] of pts) {
    b.x0 = Math.min(b.x0, x); b.y0 = Math.min(b.y0, y); b.x1 = Math.max(b.x1, x); b.y1 = Math.max(b.y1, y);
  }
  return b;
}
const rampOf = (p: Palette, m: Mat): string[] =>
  m === 'plate' ? p.plate : m === 'grey' ? p.grey : m === 'trim' ? p.trim : m === 'suit' ? p.suit : m === 'visor' ? p.visor : m === 'accent' ? p.accent : [p.glow];
/** Ступень тени 0..4 (4 — блик) по месту пикселя в детали. */
function toneAt(s: Shape, b: Box, x: number, y: number, across: number): number {
  const w = b.x1 - b.x0 || 1;
  const h = b.y1 - b.y0 || 1;
  const t = s.tone ?? 'none';
  if (t === 'dome') {
    const [lx, ly] = s.light ?? [0.3, 0.25];
    const d = Math.hypot((x - (b.x0 + w * lx)) / w, (y - (b.y0 + h * ly)) / h);
    return d < 0.17 ? 4 : d < 0.42 ? 3 : d < 0.68 ? 2 : d < 0.9 ? 1 : 0;
  }
  if (t === 'cyl') {
    const u = (x - b.x0) / w;
    if (across >= 4) return u < 0.12 ? 3 : u < 0.4 ? 4 : u < 0.68 ? 3 : u < 0.88 ? 2 : 1;
    return u < 0.5 ? 3 : 2;
  }
  if (t === 'flat') {
    const u = ((x - b.x0) / w + (y - b.y0) / h) / 2;
    return u < 0.3 ? 3 : u < 0.72 ? 2 : 1;
  }
  return 2;
}

interface Raster { g: Grid; x0: number; y0: number; k: number }
/** Деталь за деталью в сетку плотностью k пикселей на пиксель силуэта; центр x = 12 и подошвы — по краю пикселя. */
function raster(shapes: Shape[], pal: Palette, k: number): Raster {
  const M = 2;
  const X0 = 12 - Math.round(13.5 * k) / k;
  const Y0 = 35 - Math.round(37 * k) / k;
  const w = Math.round(27 * k) + 2 * M;
  const h = Math.round(37 * k) + 2 * M;
  const g = new Grid(w, h);
  const own = new Int16Array(w * h).fill(-1);
  const ux = (i: number) => X0 + (i - M + 0.5) / k;
  const uy = (j: number) => Y0 + (j - M + 0.5) / k;
  const byId = new Map<string, Shape>();
  shapes.forEach((s, si) => {
    if (s.id) byId.set(s.id, s);
    if (s.minK && k < s.minK) return;
    const b = boxOf(s.pts);
    const clip = s.clip ? byId.get(s.clip) : undefined;
    const ramp = rampOf(pal, s.mat);
    const i0 = Math.max(0, Math.floor((b.x0 - X0) * k) + M - 1);
    const i1 = Math.min(w - 1, Math.ceil((b.x1 - X0) * k) + M + 1);
    const j0 = Math.max(0, Math.floor((b.y0 - Y0) * k) + M - 1);
    const j1 = Math.min(h - 1, Math.ceil((b.y1 - Y0) * k) + M + 1);
    const across = (b.x1 - b.x0) * k;
    const mine: number[] = [];
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = ux(i);
      const y = uy(j);
      if (!inside(s.pts, x, y) || (clip && !inside(clip.pts, x, y))) continue;
      let c: string;
      if (s.mat === 'glow') c = pal.glow;
      else if (s.mat === 'spec') c = s.clip ? pal.visor[4] : pal.spec;
      else c = ramp[Math.max(0, toneAt(s, b, x, y, across) - (s.far ? 1 : 0))];
      g.put(i, j, c);
      own[j * w + i] = si;
      mine.push(j * w + i);
    }
    if (s.raised) {
      for (const p of mine) {
        const q = p + w + 1;
        const c = g.c[q];
        if (c && own[q] !== si && own[q] >= 0 && own[q] < si) g.c[q] = shade(c, -0.25);
      }
    }
  });
  return { g: outline(g), x0: X0 - M / k, y0: Y0 - M / k, k };
}
const gridCanvas = new Map<string, HTMLCanvasElement>();
function rasterCanvas(key: string, r: Raster): HTMLCanvasElement {
  let c = gridCanvas.get(key);
  if (!c) {
    c = document.createElement('canvas');
    c.width = r.g.w;
    c.height = r.g.h;
    draw(c.getContext('2d')!, r.g, 0, 0, 1);
    gridCanvas.set(key, c);
  }
  return c;
}

// ——— Гладко: те же детали путями с градиентами, тенью, бликом и тонким контуром ———
function pathOf(pts: Pt[], U: number): Path2D {
  const p = new Path2D();
  pts.forEach(([x, y], i) => (i ? p.lineTo(x * U, y * U) : p.moveTo(x * U, y * U)));
  p.closePath();
  return p;
}
function smooth(shapes: Shape[], pal: Palette, U: number): HTMLCanvasElement {
  const W = Math.ceil(27 * U);
  const H = Math.ceil(39 * U);
  const pad = 1.5 * U;
  const off = document.createElement('canvas');
  off.width = W;
  off.height = H;
  const c = off.getContext('2d')!;
  c.translate(pad, 2 * U);
  const byId = new Map<string, Shape>();
  for (const s of shapes) {
    if (s.id) byId.set(s.id, s);
    const p = pathOf(s.pts, U);
    const b = boxOf(s.pts);
    const ramp = rampOf(pal, s.mat).slice();
    if (s.far) ramp.unshift(ramp[0]);
    const clip = s.clip ? byId.get(s.clip) : undefined;
    c.save();
    if (clip) c.clip(pathOf(clip.pts, U));
    if (s.raised) {
      c.save();
      c.globalCompositeOperation = 'source-atop';
      c.translate(0.22 * U, 0.3 * U);
      c.fillStyle = 'rgba(0,0,0,0.38)';
      c.filter = `blur(${0.12 * U}px)`;
      c.fill(p);
      c.restore();
    }
    if (s.mat === 'glow') {
      c.shadowColor = pal.glow;
      c.shadowBlur = 0.9 * U;
      c.fillStyle = pal.glow;
      c.fill(p);
      c.shadowBlur = 0;
      c.fillStyle = 'rgba(255,255,255,0.55)';
      c.fill(p);
      c.restore();
      continue;
    }
    if (s.mat === 'spec') {
      c.filter = `blur(${0.1 * U}px)`;
      c.fillStyle = s.clip ? 'rgba(170,195,220,0.55)' : 'rgba(255,255,255,0.75)';
      c.fill(p);
      c.restore();
      continue;
    }
    const w = (b.x1 - b.x0) * U;
    const h = (b.y1 - b.y0) * U;
    const t = s.tone ?? 'none';
    if (t === 'dome') {
      const [lx, ly] = s.light ?? [0.3, 0.25];
      c.clip(p);
      c.translate(b.x0 * U + w * lx, b.y0 * U + h * ly);
      c.scale(w, h);
      const gr = c.createRadialGradient(0, 0, 0, 0, 0, 1.15);
      gr.addColorStop(0, ramp[4]);
      gr.addColorStop(0.17, ramp[4]);
      gr.addColorStop(0.37, ramp[3]);
      gr.addColorStop(0.61, ramp[2]);
      gr.addColorStop(0.83, ramp[1]);
      gr.addColorStop(1, ramp[0]);
      c.fillStyle = gr;
      c.fillRect(-2, -2, 4, 4);
    } else if (t === 'cyl') {
      const gr = c.createLinearGradient(b.x0 * U, 0, b.x1 * U, 0);
      gr.addColorStop(0, ramp[3]);
      gr.addColorStop(0.28, ramp[4]);
      gr.addColorStop(0.55, ramp[3]);
      gr.addColorStop(0.85, ramp[2]);
      gr.addColorStop(1, ramp[1]);
      c.fillStyle = gr;
      c.fill(p);
    } else if (t === 'flat') {
      const gr = c.createLinearGradient(b.x0 * U, b.y0 * U, b.x1 * U, b.y1 * U);
      gr.addColorStop(0, ramp[3]);
      gr.addColorStop(0.55, ramp[2]);
      gr.addColorStop(1, ramp[1]);
      c.fillStyle = gr;
      c.fill(p);
    } else {
      c.fillStyle = ramp[2];
      c.fill(p);
    }
    c.restore();
    // Кромка детали — тонкая тёмная линия (стыки пластин).
    c.save();
    if (clip) c.clip(pathOf(clip.pts, U));
    c.lineWidth = Math.max(0.6, 0.07 * U);
    c.strokeStyle = ramp[0];
    c.globalAlpha = s.mat === 'plate' || s.mat === 'accent' ? 0.75 : 0.4;
    c.stroke(p);
    c.restore();
  }
  // Контур силуэта.
  const ink = document.createElement('canvas');
  ink.width = W;
  ink.height = H;
  const ic = ink.getContext('2d')!;
  ic.drawImage(off, 0, 0);
  ic.globalCompositeOperation = 'source-in';
  ic.fillStyle = '#101216';
  ic.fillRect(0, 0, W, H);
  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  const oc = out.getContext('2d')!;
  const o = Math.max(1, 0.32 * U);
  for (let a = 0; a < 8; a++) oc.drawImage(ink, Math.round(Math.cos((a * Math.PI) / 4) * o), Math.round(Math.sin((a * Math.PI) / 4) * o));
  oc.drawImage(off, 0, 0);
  (out as HTMLCanvasElement & { pad?: Pt }).pad = [pad, 2 * U];
  return out;
}

// ——— Варианты ———
type View = 'S' | 'E';
interface Variant { key: string; name: string; k: number | null; note: string }
const VARIANTS: Variant[] = [
  { key: 'A', name: 'Пиксели как у всех', k: 1, note: 'та же сетка 24×36 и тот же размер пикселя, что у ВС и армии — смотрится одним миром, но на шлем 10 пикселей: гребень, визор и прорезь — по пикселю' },
  { key: 'B', name: 'Крупнее, тот же пиксель', k: 1.25, note: 'Легион на четверть выше остальных (сетка 30×45) тем же пикселем — выглядит грозно и деталей больше, стиль един; шире и выше на экране' },
  { key: 'C', name: 'Пиксель вдвое мельче', k: 2, note: 'сетка 48×72 в том же росте — видны канавки, окантовка, блики; рядом с обычными пешками пиксель мельче (Легион «чётче» остальных)' },
  { key: 'D', name: 'Гладко, без пикселей', k: null, note: 'как на референсе: градиенты, блик на куполе и визоре, тонкий контур — больше всего «технологии», но выбивается из пиксельного мира' },
];
const shapesOf = (v: View, p: Palette): Shape[] => (v === 'S' ? figureS : figureE)(OPTS[p.name]);
const DPR = Math.max(1, Math.round(window.devicePixelRatio * 100) / 100);

/** Фигура варианта: точка (ox, oy) — где пиксель силуэта (0, 0), U — px экрана на пиксель силуэта. */
function drawVariant(ctx: Ctx, va: Variant, view: View, pal: Palette, ox: number, oy: number, U: number): void {
  const shapes = shapesOf(view, pal);
  if (va.k === null) {
    const key = `D|${view}|${pal.name}|${U.toFixed(3)}`;
    let cv = smoothCache.get(key);
    if (!cv) {
      cv = smooth(shapes, pal, U);
      smoothCache.set(key, cv);
    }
    const [px, py] = (cv as HTMLCanvasElement & { pad?: Pt }).pad!;
    ctx.drawImage(cv, Math.round(ox - px), Math.round(oy - py));
    return;
  }
  const key = `${va.key}|${view}|${pal.name}`;
  let r = rasters.get(key);
  if (!r) {
    r = raster(shapes, pal, va.k);
    rasters.set(key, r);
  }
  const cv = rasterCanvas(key, r);
  const kd = U / va.k;
  ctx.imageSmoothingEnabled = kd < 1;
  ctx.drawImage(cv, Math.round(ox + r.x0 * U), Math.round(oy + r.y0 * U), Math.round(r.g.w * kd), Math.round(r.g.h * kd));
  ctx.imageSmoothingEnabled = false;
}
const smoothCache = new Map<string, HTMLCanvasElement>();
const rasters = new Map<string, Raster>();

// ——— Страница ———
const root = document.getElementById('sheet')!;
function section(title: string, note: string): HTMLElement {
  const sec = document.createElement('section');
  sec.innerHTML = `<h2>${title}</h2><p class="note">${note}</p>`;
  const grid = document.createElement('div');
  grid.className = 'grid';
  sec.append(grid);
  root.append(sec);
  return grid;
}
function card(grid: HTMLElement, cssW: number, cssH: number, caption: string, bg = '#4f4a44'): Ctx {
  const c = document.createElement('canvas');
  c.width = Math.round(cssW * DPR);
  c.height = Math.round(cssH * DPR);
  c.style.width = `${cssW}px`;
  c.style.height = `${cssH}px`;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, c.width, c.height);
  const d = document.createElement('div');
  d.className = 'card';
  const cap = document.createElement('div');
  cap.innerHTML = caption;
  d.append(c, cap);
  grid.append(d);
  return ctx;
}

// Параметры листа: ?u=14 — шлем крупнее, ?f=8 — фигуры крупнее, ?only=CD — только эти варианты (без сводки).
const QS = new URLSearchParams(location.search);
const ONLY = QS.get('only');
const shown = VARIANTS.filter((v) => !ONLY || ONLY.includes(v.key));
// 0. Сводка на один экран: шлем крупно и фигуры каждого варианта, ниже — как в игре.
if (!ONLY) {
  const grid = section('<b>0</b>Легион по референсу: четыре варианта', 'Одна модель брони (шлем как на референсе: шапка с язычком, боковые пластины, большой светлый овальный визор в тёмной рамке, щиток-шеврон; круглые наплечники) — четыре способа нарисовать. Крупно — претор; под ним: претор лицом и в профиль, альфа лицом. Ниже — как это выглядит в игре рядом с ВС и армией.');
  for (const va of VARIANTS) {
    const ctx = card(grid, 180, 262, `<b>${va.key}</b> ${va.name}`, '#3a3733');
    (ctx.canvas.nextElementSibling as HTMLElement).style.maxWidth = '180px';
    const U = 8 * DPR;
    drawVariant(ctx, va, 'S', PRAETOR, -0.75 * U, 0.4 * U, U);
    const F = 2.5 * DPR;
    ctx.fillStyle = '#4f4a44';
    ctx.fillRect(0, 166 * DPR, ctx.canvas.width, ctx.canvas.height);
    const figs: [View, Palette][] = [['S', PRAETOR], ['E', PRAETOR], ['S', ALPHA]];
    figs.forEach(([view, pal], i) => drawVariant(ctx, va, view, pal, (i * 24 * 2.5) * DPR, 167 * DPR, F));
  }
  gameStrip(grid, 1.3, false);
}

// 1. Шлем крупно: лицом и в профиль, претор и альфа.
{
  const grid = section('<b>1</b>Шлем по референсу — четыре способа нарисовать', 'Одна и та же модель брони: шлем как на референсе — шапка-купол с язычком посередине, высокие белые боковые пластины, большой светлый овальный визор в тёмной рамке, серый щиток-шеврон под ним; большие круглые наплечники с окантовкой. Претор — белый, визор серебристый, как на референсе, красная окантовка наплечников; альфа — воронёная сталь, визор голубоватый со светящейся полосой. Ядро на груди — у обоих.');
  const uc = Number(QS.get('u')) || 11;
  const U = uc * DPR;
  for (const va of shown) {
    for (const pal of [PRAETOR, ALPHA]) {
      const ctx = card(grid, 36 * uc, 20 * uc, `<b>${va.key}</b> ${va.name} · ${pal.name}`, '#3a3733');
      drawVariant(ctx, va, 'S', pal, -1.5 * U, 0.5 * U, U);
      drawVariant(ctx, va, 'E', pal, 13 * U, 0.5 * U, U);
    }
  }
}

// 2. В полный рост.
{
  const grid = section('<b>2</b>В полный рост', 'Лицом и в профиль, претор и альфа. Профиль: ранец, нагрудник вперёд, боковая пластина шлема над ухом, визор дугой вперёд.');
  const Uc = Number(QS.get('f')) || 5;
  for (const va of shown) {
    const ctx = card(grid, 4 * 24 * Uc, 38 * Uc, `<b>${va.key}</b> ${va.name} — ${va.note}`);
    const U = Uc * DPR;
    let i = 0;
    for (const pal of [PRAETOR, ALPHA]) for (const view of ['S', 'E'] as View[]) drawVariant(ctx, va, view, pal, (i++ * 24) * U, 1.5 * U, U);
  }
}

// 3. Как в игре.
{
  const grid = section('<b>3</b>Как в игре: рядом с ВС и армией', 'Масштаб камеры как в игре (обычный и ближний ×1.3) на брусчатке. Слева — настоящие пешки игры: патрульный ВС, ветеран армии, Легион сейчас (альфа, претор); дальше — варианты A–D (претор и альфа, лицом и в профиль).');
  for (const zoom of [1, 1.3]) for (const night of [false, true]) gameStrip(grid, zoom, night);
}

/** Полоса «как в игре»: настоящие пешки игры и варианты A–D в масштабе камеры, днём или ночью. */
function gameStrip(grid: HTMLElement, zoom: number, night: boolean): void {
  const cat = lookCatalog();
  const game = ['Патрульный', 'Ветеран', 'LGN.ALPHA', 'LGN.PRAETOR'].map((t) => cat.find((e) => e.title === t)!.look);
  const unitCss = 1.125 * zoom * PIXEL.unit;
  const step = 26 * unitCss;
  const groups = 1 + VARIANTS.length;
  const cssW = Math.round(step * (4 + VARIANTS.length * 4) + groups * 14 * unitCss);
  const cssH = Math.round(58 * unitCss);
  const ctx = card(grid, cssW, cssH, `${night ? 'ночь' : 'день'} · масштаб камеры ×${zoom}: сейчас (патрульный, ветеран, альфа, претор) | A | B | C | D`);
  cobble(ctx, ctx.canvas.width, ctx.canvas.height, Math.round(14 * zoom * DPR), night);
  const U = unitCss * DPR;
  const ground = Math.round(52 * U);
  let x = 7 * U;
  const lights: [number, number, string][] = [];
  const labels: [number, string][] = [[x, 'сейчас в игре']];
  const s = 1.125 * zoom * DPR;
  for (const lk of game) {
    x += (step * DPR) / 2;
    const f = newFrame();
    f.dir = 'S' as PawnDir;
    drawPixelFrame(ctx, lk, f, Math.round(x), Math.round(ground - PIXEL.footY * s), s);
    x += (step * DPR) / 2;
  }
  for (const va of VARIANTS) {
    x += 14 * U;
    labels.push([x, va.key]);
    for (const pal of [PRAETOR, ALPHA]) {
      for (const view of ['S', 'E'] as View[]) {
        x += (step * DPR) / 2;
        // B — крупнее: та же плотность пикселей, вся фигура больше от подошв.
        const sc = va.k === 1.25 ? 1.25 : 1;
        drawVariant(ctx, va, view, pal, x - 12 * U * sc, ground - 35 * U * sc + 0.5 * U, U * sc);
        if (night) lights.push([x + (view === 'S' ? 0 : 3.7) * U * sc, ground - 19 * U * sc, pal.glow]);
        x += (step * DPR) / 2;
      }
    }
  }
  if (night) {
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = '#3a4258';
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.globalCompositeOperation = 'lighter';
    for (const [lx, ly, col] of lights) {
      const gr = ctx.createRadialGradient(lx, ly, 0, lx, ly, 8 * U);
      gr.addColorStop(0, `${col}50`);
      gr.addColorStop(1, `${col}00`);
      ctx.fillStyle = gr;
      ctx.fillRect(lx - 8 * U, ly - 8 * U, 16 * U, 16 * U);
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.font = `${11 * DPR}px "PT Mono", monospace`;
  ctx.fillStyle = '#e8e2d4';
  for (const [lx, t] of labels) ctx.fillText(t, lx + 4 * DPR, 13 * DPR);
}

// Для отладки в консоли: сетки вариантов.
(window as unknown as Record<string, unknown>).legionDebug = { raster, figureS, figureE, PRAETOR, ALPHA, OPTS };
