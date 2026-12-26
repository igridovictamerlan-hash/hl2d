/**
 * Входы сбоку и сзади дома (север, восток, запад): стены с этих сторон в ¾ не видно, поэтому дверь лежит вдоль края дома и видна
 * целиком — светлая рама, створки цвета двери с ручками, ступени на мостовой, фонари; у лавки — маркизы по сторонам двери, у
 * лавки и казённого здания — вывеска на краю крыши. Где что стоит — world/entrances.ts, числа — FACADES.entry (config/facades.ts).
 * Дневной вид — в холсте дома (RoofLayer.paint), открытые и выбитые двери и отсвет из них — поверх каждый кадр.
 */
import { FACADES } from '../config/facades';
import { DOOR_LOOK } from '../config/doorLook';
import { drawPixelText, PIXEL_FONT_H, pixelTextWidth } from './pixelFont';
import { entranceParts, entranceRect, type Entrance } from './entrances';
import type { FacadeKit } from './facadeStyle';
import type { FacadeRecord, SideDoor } from './FacadeRenderer';

type Ctx = CanvasRenderingContext2D;
/** Прямоугольник в осях входа: u — вдоль стены, v — наружу. */
type Put = (u0: number, v0: number, u1: number, v1: number, color: string) => void;

const putter = (ctx: Ctx, e: Entrance, ts: number): Put => (u0, v0, u1, v1, color) => {
  if (u1 <= u0 || v1 <= v0) return;
  ctx.fillStyle = color;
  const [x, y, w, h] = entranceRect(e, ts, u0, v0, u1, v1);
  ctx.fillRect(x, y, w, h);
};

/** Точка (u, v) входа в пикселях мира. */
export function entrancePoint(e: Entrance, ts: number, u: number, v: number): { x: number; y: number } {
  if (e.side === 0) return { x: e.x * ts + u, y: e.y * ts - v };
  if (e.side === 1) return { x: (e.x + 1) * ts + v, y: e.y * ts + u };
  return { x: e.x * ts - v, y: e.y * ts + u };
}

/** Створки пары i: проём u0..u1 между рамами. */
function leaves(e: Entrance, i: number): [number, number] {
  const w = e.len / entranceParts(e);
  return [Math.round(i * w) + 4, Math.round((i + 1) * w) - 4];
}

export function paintEntrance(ctx: Ctx, k: FacadeKit, e: Entrance, ts: number, rec: FacadeRecord | null): void {
  const C = FACADES.entry;
  const P = putter(ctx, e, ts);
  const { len } = e;
  const a = -Math.min(e.before, C.wing);
  const b = len + Math.min(e.after, C.wing);
  const iron = e.iron || k.family === 'block';
  const [near, far, line] = C.steps[iron ? 'block' : k.family];
  const frame = C.frame[k.family] ?? k.trim;
  const color = iron ? FACADES.block.door : k.door;

  // Маркиза лавки — по обе стороны двери, под ней тень на мостовой.
  if (e.awning) for (const [u0, u1] of e.awning.spans) stripes(P, u0, u1, e.awning.colors);

  // Ступени: ближняя уже и светлее, дальняя шире; тень на мостовую.
  P(a + 1, C.step, b + 1, C.step + 1, C.shadow);
  P(a, C.leaf + 3, b, C.step, far);
  P(a + 2, C.leaf, b - 2, C.leaf + 3, near);
  P(a + 2, C.leaf + 2, b - 2, C.leaf + 3, line);
  P(a, C.step - 1, b, C.step, line);
  if (k.family === 'slum') for (let u = a + 6; u < b - 2; u += 7) P(u, C.leaf, u + 1, C.step - 1, line);
  if (iron) for (let u = a, i = 0; u < b; u += 4, i++) P(u, C.step - 3, Math.min(b, u + 4), C.step - 1, FACADES.block.hazard[i & 1]);

  // Рама: тёмный обвод, светлый камень, перемычка на краю крыши.
  P(0, -C.over - 1, len, C.leaf, C.outline);
  P(1, -C.over, len - 1, C.leaf, frame);
  P(1, -C.over, len - 1, -C.over + 1, 'rgba(255,255,255,0.35)');
  for (let i = 0; i < entranceParts(e); i++) {
    const [u0, u1] = leaves(e, i);
    P(u0 - 1, -1, u1 + 1, 0, 'rgba(0,0,0,0.45)');
    closed(P, u0, u1, color, iron);
  }
  rec?.sides.push({ e, color });

  // Перила крыльца, кусты в кадках — по стилю дома, если рядом свободно.
  const roomy = (side: 0 | 1): boolean => (side ? e.after : e.before) >= C.wing + 7 && !e.awning;
  if (k.family === 'london' || k.family === 'amsterdam') {
    for (const u of [a, b - 1]) {
      P(u, C.leaf - 1, u + 1, C.step, FACADES.iron);
      P(u - (u === a ? 0 : 1), C.step - 1, u + (u === a ? 2 : 1), C.step + 1, FACADES.iron);
    }
  } else if (k.family === 'grand' || k.family === 'munich') {
    if (roomy(0)) bush(P, a - 7, C.leaf - 4);
    if (roomy(1)) bush(P, b + 1, C.leaf - 4);
  }

  // Фонари по бокам двери; тесно — над перемычкой. Свет на мостовую — один на вход.
  const lampAt: number[] = [];
  if (e.before >= C.wing) lampAt.push(-3);
  if (e.after >= C.wing) lampAt.push(len + 2);
  const ground = entrancePoint(e, ts, len / 2, C.step + 6);
  if (!lampAt.length) {
    lantern(P, len / 2, -C.over + 1);
    const q = entrancePoint(e, ts, len / 2, -C.over + 2);
    rec?.lamps.push({ x: Math.round(q.x), y: Math.round(q.y), street: 0, ground, dim: true });
  }
  lampAt.forEach((u, i) => {
    lantern(P, u, 1);
    const q = entrancePoint(e, ts, u + 0.5, 2.5);
    rec?.lamps.push({ x: Math.round(q.x), y: Math.round(q.y), street: 0, ground: i ? null : ground, dim: true });
  });
  if (e.sign) sign(ctx, P, e, ts, rec);
}

/** Закрытые створки пары: филёнки, стык, ручки; железные — рёбра и полоса по стыку. */
function closed(P: Put, u0: number, u1: number, color: string, iron: boolean): void {
  const C = FACADES.entry;
  const mid = (u0 + u1) >> 1;
  P(u0, 0, u1, C.leaf, color);
  P(u0, C.leaf - 1, u1, C.leaf, 'rgba(255,255,255,0.28)');
  P(u0, 0, u1, 1, 'rgba(0,0,0,0.35)');
  if (iron) {
    for (let u = u0 + 3; u < u1 - 1; u += 4) P(u, 1, u + 1, C.leaf - 1, 'rgba(0,0,0,0.3)');
    P(mid - 2, 1, mid, C.leaf, FACADES.block.hazard[0]);
    P(mid, 1, mid + 2, C.leaf, FACADES.block.hazard[1]);
    return;
  }
  for (const [a, b] of [[u0 + 1, mid - 2], [mid + 2, u1 - 1]] as const) {
    P(a, 2, b, C.leaf - 2, 'rgba(0,0,0,0.26)');
    P(a, C.leaf - 2, b, C.leaf - 1, 'rgba(255,255,255,0.16)');
  }
  P(mid, 0, mid + 1, C.leaf, 'rgba(0,0,0,0.6)');
  P(mid - 2, C.leaf - 3, mid - 1, C.leaf - 1, C.knob);
  P(mid + 2, C.leaf - 3, mid + 3, C.leaf - 1, C.knob);
}

function stripes(P: Put, u0: number, u1: number, colors: readonly [string, string]): void {
  const d = FACADES.entry.awning;
  const step = FACADES.shopfront.stripe * 2;
  const n = Math.max(2, Math.round((u1 - u0) / step));
  P(u0 + 1, d, u1 + 1, d + 2, FACADES.entry.shadow);
  for (let i = 0; i < n; i++) {
    const a = Math.round(u0 + ((u1 - u0) * i) / n);
    const b = Math.round(u0 + ((u1 - u0) * (i + 1)) / n);
    P(a, -1, b, d, colors[i & 1]);
    // Фестоны по краю.
    if (b - a > 2) P(a + 1, d, b - 1, d + 1, colors[i & 1]);
  }
  P(u0, -1, u1, 0, 'rgba(255,255,255,0.25)');
  P(u0, d - 2, u1, d - 1, FACADES.awning.fold);
}

/** Кадка с подстриженным кустом 7×8. */
function bush(P: Put, u: number, v: number): void {
  const [dark, mid, light] = FACADES.entry.bush;
  P(u + 1, v + 7, u + 7, v + 9, FACADES.entry.shadow);
  P(u + 1, v + 1, u + 6, v + 8, FACADES.entry.pot);
  P(u, v + 1, u + 7, v + 7, dark);
  P(u + 1, v, u + 6, v + 7, mid);
  P(u + 2, v + 4, u + 4, v + 6, light);
  P(u + 4, v + 2, u + 5, v + 3, light);
}

function lantern(P: Put, u: number, v: number): void {
  const L = FACADES.lantern;
  P(u - 1, v - 1, u + 2, v + 3, L.body);
  P(u, v, u + 1, v + 2, L.dim);
}

/**
 * Доска вывески в осях входа: на краю крыши над дверью, а если там фасад — на более длинной маркизе; сбоку буквы стоят столбиком. Не
 * влезает целиком — только главное слово («ТС · ПРОДУКТЫ» → «ПРОДУКТЫ»). null — места нет.
 */
export function signBoard(e: Entrance): { text: string; unit: number; pad: number; u0: number; v0: number; w: number; h: number } | null {
  if (!e.sign) return null;
  const S = FACADES.entry.sign;
  const flat = e.side === 0;
  // На маркизе места меньше — поля доски уже.
  const pad = e.sign.inside ? S.pad : S.tight;
  // Длина вдоль стены и глубина доски при размере буквы unit.
  const size = (text: string, unit: number): [number, number] => {
    const wide = Math.max(...[...text].map((ch) => pixelTextWidth(ch)));
    return flat ? [pixelTextWidth(text) * unit + pad * 2, PIXEL_FONT_H * unit + 4] : [text.length * (PIXEL_FONT_H + 1) * unit - unit + pad * 2, wide * unit + 4];
  };
  const span = e.sign.inside ? null : e.awning?.spans.slice().sort((p, q) => q[1] - q[0] - (p[1] - p[0]))[0];
  if (span === undefined) return null;
  const [lo, hi] = span ?? [e.sign.from, e.sign.to];
  const word = e.sign.text.split(' ').reduce((a, t) => (t.length > a.length ? t : a), '');
  for (const text of [e.sign.text, word]) {
    const unit = !span && size(text, 2)[0] <= Math.min(S.big, hi - lo) ? 2 : 1;
    const [w, h] = size(text, unit);
    if (w > hi - lo) continue;
    const u0 = Math.round(Math.max(lo, Math.min(hi - w, (span ? (lo + hi) / 2 : e.len / 2) - w / 2)));
    return { text, unit, pad, u0, v0: span ? 0 : -FACADES.entry.over - S.inset - h, w, h };
  }
  return null;
}

/** Вывеска у входа: у лавки — золотом на чёрном, у казённого здания — светлым на синей эмали. */
function sign(ctx: Ctx, P: Put, e: Entrance, ts: number, rec: FacadeRecord | null): void {
  const board = signBoard(e);
  if (!board) return;
  const { text, unit, pad, u0, v0, w, h } = board;
  const flat = e.side === 0;
  const shop = e.awning !== null;
  const A = FACADES.plates;
  P(u0 + 1, v0 - 1, u0 + w + 1, v0 + h - 1, FACADES.entry.shadow);
  P(u0, v0, u0 + w, v0 + h, shop ? FACADES.shop.letters : A.edge);
  P(u0 + 1, v0 + 1, u0 + w - 1, v0 + h - 1, shop ? FACADES.shop.board : A.board);
  const color = shop ? FACADES.shop.letters : A.text;
  const put = (t: string, u: number): void => {
    const c = entrancePoint(e, ts, u, v0 + h / 2);
    drawPixelText(ctx, t, c.x, c.y, unit, color, null);
    rec?.signs.push({ text: t, x: c.x, y: c.y, unit });
  };
  if (flat) put(text, u0 + w / 2);
  else [...text].forEach((ch, i) => ch !== ' ' && put(ch, u0 + pad + (i * (PIXEL_FONT_H + 1) + PIXEL_FONT_H / 2) * unit));
}

/** Дверь сбоку или сзади в игре — поверх кэша дома: распахнута (тёмный проём, створки уходят внутрь) или выбита. */
export function drawSideDoor(ctx: Ctx, d: SideDoor, ts: number, state: 'open' | 'broken', open: number): void {
  const C = FACADES.entry;
  const P = putter(ctx, d.e, ts);
  for (let i = 0; i < entranceParts(d.e); i++) {
    const [u0, u1] = leaves(d.e, i);
    const half = (u1 - u0) / 2;
    P(u0, 0, u1, C.leaf, C.gap);
    if (state === 'broken') {
      P(u0, 1, u0 + half - 2, C.leaf - 2, d.color);
      P(u0 + 2, 2, u0 + half - 4, C.leaf - 3, 'rgba(0,0,0,0.3)');
      for (let s = 0; s < 6; s++) P(u0 + 1 + ((s * 7) % Math.max(1, u1 - u0 - 3)), C.leaf - 1 + (s % 3) * 2, u0 + 3 + ((s * 7) % Math.max(1, u1 - u0 - 3)), C.leaf + (s % 3) * 2, DOOR_LOOK.splinter);
      continue;
    }
    const w = Math.max(DOOR_LOOK.facade.thin - 1, Math.round(half * Math.cos((open * Math.PI) / 2)));
    for (const [a, b] of [[u0, u0 + w], [u1 - w, u1]] as const) {
      P(a, 0, b, C.leaf, d.color);
      P(a, 0, b, C.leaf, `rgba(0,0,0,${(DOOR_LOOK.facade.shade * open).toFixed(2)})`);
      P(a, C.leaf - 1, b, C.leaf, 'rgba(255,255,255,0.22)');
    }
  }
}

/** Вечером из открытой двери — отсвет в проёме и полоса света по мостовой (сложением): a — сила 0..1. */
export function drawSideGlow(ctx: Ctx, d: SideDoor, ts: number, open: number, a: number): void {
  const C = FACADES.entry;
  const S = DOOR_LOOK.spill;
  const M = S.mat;
  const P = putter(ctx, d.e, ts);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < entranceParts(d.e); i++) {
    const [u0, u1] = leaves(d.e, i);
    const w = Math.round(((u1 - u0) / 2) * (1 - Math.cos((open * Math.PI) / 2)));
    const mid = (u0 + u1) / 2;
    P(mid - w, 0, mid + w, C.leaf, `rgba(${S.glow},${(S.alpha * a * S.back).toFixed(3)})`);
    for (let s = 0; s < M.steps; s++) P(mid - w - s * M.widen, C.leaf + s * M.step, mid + w + s * M.widen, C.leaf + (s + 1) * M.step, `rgba(${S.glow},${(S.alpha * a * M.k * (1 - s / M.steps)).toFixed(3)})`);
  }
  ctx.globalCompositeOperation = 'source-over';
}
