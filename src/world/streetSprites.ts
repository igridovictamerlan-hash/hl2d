import { RENDER } from '../config/render';
import { ARBAT } from '../config/arbat';
import { hash2 } from '../core/rng';
import { drawPixelText, pixelTextWidth } from './pixelFont';

/**
 * Пиксель-арт улицы в разрешении мира (1 px холста = 1 px мира): фонарь, дерево, ларёк, чаша фонтана. Рисуется один
 * раз при первом показе (холсты — только в браузере), на экран и в куски карты — drawImage без сглаживания.
 */

/** Прямоугольник цвета в px спрайта. */
export type Px = (x: number, y: number, w: number, h: number, color: string) => void;

export function makeSprite(w: number, h: number, draw: (px: Px, g: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  const g = c.getContext('2d')!;
  draw((x, y, ww, hh, color) => {
    g.fillStyle = color;
    g.fillRect(x, y, ww, hh);
  }, g);
  return c;
}

/** Круг из рядов пикселей (без сглаживания). */
export function disc(px: Px, cx: number, cy: number, r: number, color: string): void {
  for (let dy = -r; dy <= r; dy++) {
    const half = Math.floor(Math.sqrt(r * r - dy * dy) + 0.5);
    px(cx - half, cy + dy, half * 2 + 1, 1, color);
  }
}

/** Спрайт на экран: левый верх (x, y) в px экрана, масштаб s, без сглаживания. */
export function blit(ctx: CanvasRenderingContext2D, img: HTMLCanvasElement, x: number, y: number, s: number): void {
  const prev = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, Math.round(x), Math.round(y), Math.round(img.width * s), Math.round(img.height * s));
  ctx.imageSmoothingEnabled = prev;
}

/** Куча мусора, px спрайта: ширина, высота; середина — место кучи. */
const HEAP = { w: 25, h: 19 };
const heaps = new Map<number, HTMLCanvasElement>();

/** Завязанный мешок: (cx, by) — середина и низ, r — радиус; c — контур, тень, цвет, блик. */
function bag(px: Px, cx: number, by: number, r: number, c: readonly string[]): void {
  const cy = by - r;
  disc(px, cx, cy, r, c[0]);
  disc(px, cx, cy, r - 1, c[1]);
  disc(px, cx - 1, cy - 1, r - 2, c[2]);
  px(cx - r + 2, cy - 2, 1, 2, c[3]);
  px(cx - r + 3, cy - 3, 2, 1, c[3]);
  px(cx + 1, cy + 1, 1, r - 2, c[1]);
  // Узел с хвостиком.
  px(cx - 1, cy - r - 1, 3, 2, c[0]);
  px(cx, cy - r - 1, 1, 1, c[2]);
  px(cx + 1, cy - r - 2, 1, 1, c[0]);
}

/** Куча мусора: мешки, коробка, банка, бутылка, бумага — по seed; разрытая — мешок порван, хлам вокруг. */
export function heapSprite(seed: number, searched: boolean): HTMLCanvasElement {
  const kind = (seed >>> 3) % 3;
  const flip = (seed >>> 6) & 1;
  const key = kind * 4 + flip * 2 + (searched ? 1 : 0);
  const had = heaps.get(key);
  if (had) return had;
  const T = RENDER.effects.trash;
  const { w, h } = HEAP;
  const img = makeSprite(w, h, (put) => {
    const px: Px = (x, y, a, b, color) => put(flip ? w - x - a : x, y, a, b, color);
    px(4, h - 5, w - 7, 4, T.shadow);
    px(2, h - 4, w - 4, 2, T.shadow);
    const box = (x: number, y: number) => {
      const [line, side, front, top] = T.box;
      px(x, y, 10, 8, line);
      px(x + 1, y + 1, 8, 2, top);
      px(x + 1, y + 3, 8, 4, front);
      px(x + 7, y + 3, 2, 4, side);
      px(x + 4, y + 1, 2, 4, top);
    };
    const can = (x: number, y: number) => {
      px(x, y, 3, 4, T.can[0]);
      px(x, y, 2, 1, T.can[1]);
      px(x, y + 1, 3, 2, T.can[2]);
    };
    const paper = (x: number, y: number, a = 3) => {
      px(x, y, a, 2, T.paper[1]);
      px(x + 1, y + 1, a - 1, 1, T.paper[0]);
    };
    const bottle = (x: number, y: number) => {
      px(x, y, 6, 2, T.glass[0]);
      px(x + 1, y, 3, 1, T.glass[1]);
      px(x + 6, y, 2, 1, T.glass[1]);
      px(x + 1, y, 1, 1, T.glass[2]);
    };
    const [a, b] = [T.bags[kind], T.bags[(kind + 1) % T.bags.length]];
    if (searched) {
      // Мешок осел и порван, содержимое — вокруг.
      box(12, 4);
      disc(px, 8, 11, 4, a[0]);
      disc(px, 8, 12, 3, a[1]);
      px(5, 10, 5, 1, a[3]);
      px(6, 11, 5, 3, T.bags[0][0]);
      paper(7, 11);
      paper(1, 14, 4);
      paper(18, 14);
      paper(12, 16);
      can(15, 12);
      bottle(4, 16);
    } else if (kind === 0) {
      box(1, 5);
      bag(px, 17, 16, 6, a);
      bag(px, 10, 17, 4, b);
      paper(19, 15);
      can(3, 13);
    } else if (kind === 1) {
      bag(px, 8, 15, 6, a);
      bag(px, 17, 16, 5, b);
      bottle(9, 16);
      paper(1, 14);
      paper(20, 16);
    } else {
      bag(px, 15, 13, 5, b);
      box(12, 8);
      bag(px, 7, 16, 5, a);
      can(10, 14);
      paper(18, 16, 4);
    }
  });
  heaps.set(key, img);
  return img;
}

/** Фонарь: столб, днём — серые стёкла (post), ночью поверх — светящиеся (lit). Основание столба — (cx, h - 1). */
export interface LampSprites {
  post: HTMLCanvasElement;
  lit: HTMLCanvasElement;
  cx: number;
  h: number;
}

let lampCache: LampSprites | null = null;

export function lampSprites(): LampSprites {
  if (lampCache) return lampCache;
  const L = RENDER.effects.lamp;
  const H = L.height;
  const h = H + 3;
  const g = h - 1;
  // Стекло — 6 рядов, середина на высоте lift над землёй.
  const gy = g - L.lift - 3;
  const post = makeSprite(9, h, (px) => {
    px(4, gy - 3, 1, 1, L.cap);
    px(2, gy - 2, 5, 1, L.cap);
    px(1, gy - 1, 7, 1, L.cap);
    px(1, gy, 1, 6, L.cap);
    px(7, gy, 1, 6, L.cap);
    px(2, gy, 5, 6, L.glassDay);
    px(2, gy, 2, 1, 'rgba(255,255,255,0.35)');
    px(4, gy, 1, 6, 'rgba(0,0,0,0.35)');
    px(1, gy + 6, 7, 1, L.cap);
    px(2, gy + 7, 5, 1, L.cap);
    const top = gy + 8;
    px(3, top, 2, g - 2 - top, L.post);
    px(3, top, 1, g - 2 - top, L.postLight);
    px(2, top + Math.round((g - top) * 0.55), 4, 1, L.cap);
    px(2, g - 3, 5, 1, L.cap);
    px(1, g - 2, 7, 3, L.cap);
    px(1, g - 2, 7, 1, L.postLight);
  });
  const lit = makeSprite(9, h, (px) => {
    px(2, gy, 5, 6, L.glassLit);
    px(3, gy + 1, 3, 4, L.glassCore);
    px(4, gy, 1, 6, 'rgba(140,90,30,0.45)');
  });
  lampCache = { post, lit, cx: 4, h };
  return lampCache;
}

/** Дерево: крона (центр — cx, cy спрайта) и ствол (основание — низ по центру). */
export interface TreeSprites {
  crown: HTMLCanvasElement;
  trunk: HTMLCanvasElement;
  cx: number;
  cy: number;
}

const treeCache = new Map<number, TreeSprites>();

export function treeSprites(variant: number): TreeSprites {
  const hit = treeCache.get(variant);
  if (hit) return hit;
  const F = RENDER.effects.furniture;
  const [outline, dark, mid, light, hi] = F.tree;
  const W = 30;
  const Hc = 28;
  const cx = 15;
  const cy = 14;
  // Комья листвы вокруг середины; у каждого варианта — свой сдвиг (хеш).
  const lobes: [number, number, number][] = [
    [cx, cy, 11], [cx - 8, cy - 1, 6], [cx + 8, cy - 1, 6], [cx - 4, cy - 8, 6], [cx + 5, cy - 8, 6],
    [cx, cy + 7, 6], [cx - 7, cy + 5, 5], [cx + 7, cy + 5, 5],
  ].map(([x, y, r], k) => {
    const h = hash2(variant * 31 + k, 7, 0x7ee);
    const dx = (h & 3) === 0 ? -1 : (h & 3) === 3 ? 1 : 0;
    const dy = ((h >> 2) & 3) === 0 ? -1 : 0;
    return [x + dx, y + dy, r - ((h >> 4) & 1)] as [number, number, number];
  });
  const crown = makeSprite(W, Hc, (px) => {
    for (const [x, y, r] of lobes) disc(px, x, y, r + 1, outline);
    for (const [x, y, r] of lobes) disc(px, x, y, r, dark);
    for (const [x, y, r] of lobes) if (r > 2) disc(px, x - 1, y - 2, r - 2, mid);
    for (const [x, y, r] of lobes.slice(0, 5)) if (y <= cy) disc(px, x - 2, y - 3, Math.max(1, r - 4), light);
    for (let k = 0; k < 7; k++) {
      const h = hash2(variant, k, 0x1ea);
      const [x, y] = lobes[h % lobes.length];
      px(x - 3 + ((h >> 4) & 3), y - 4 + ((h >> 6) & 3), 1, 1, hi);
    }
  });
  const th = F.trunkH;
  const trunk = makeSprite(4, th + 1, (px) => {
    px(0, 0, 4, th + 1, F.trunk);
    px(2, 0, 2, th + 1, F.trunkDark);
    px(0, th, 4, 1, F.trunkDark);
  });
  const t = { crown, trunk, cx, cy };
  treeCache.set(variant, t);
  return t;
}

/** Поле спрайта ларька вокруг стоянки (маркиза выступает наружу). */
export const KIOSK_MARGIN = 4;
const kioskCache = new Map<string, HTMLCanvasElement>();

/**
 * Ларёк w × h px мира (вид ¾): крыша сверху, передняя (южная) стенка wall px; окошко на сторону face. Левый верх стоянки —
 * (KIOSK_MARGIN, KIOSK_MARGIN) спрайта.
 */
export function kioskSprite(sub: string, face: string, w: number, h: number): HTMLCanvasElement {
  const key = `${sub}:${face}:${w}x${h}`;
  const hit = kioskCache.get(key);
  if (hit) return hit;
  const K = RENDER.facade.kiosk;
  const M = KIOSK_MARGIN;
  const aw = K.awning[sub] ?? RENDER.facade.awning[0];
  const goods = K.goods[sub] ?? K.goods.press;
  const sign = ARBAT.kiosks.find((d) => d.id === sub)?.sign ?? '';
  const img = makeSprite(w + M * 2, h + M * 2, (p, g) => {
    const px: Px = (x, y, ww, hh, c) => p(x + M, y + M, ww, hh, c);
    const wall = Math.min(K.wall, h - 8);
    const ry = h - wall;
    // Крыша: доски поперёк, светлый верхний край, свес над стенкой, труба.
    px(0, 0, w, ry, K.roof);
    for (let y = 3; y < ry - 1; y += 3) px(1, y, w - 2, 1, K.roofDark);
    px(1, 1, w - 2, 1, K.roofLight);
    px(0, 0, w, 1, K.outline);
    px(0, 0, 1, ry, K.outline);
    px(w - 1, 0, 1, ry, K.outline);
    px(-1, ry - 2, w + 2, 2, K.roofDark);
    px(-1, ry - 1, w + 2, 1, K.outline);
    px(w - 9, 3, 3, 4, K.pipe);
    px(w - 9, 3, 3, 1, '#5a6066');
    // Передняя стенка: доски, контур.
    px(0, ry, w, wall, K.body);
    for (let x = 3; x < w - 1; x += 4) px(x, ry, 1, wall, K.plank);
    px(0, ry, w, 1, K.wallLight);
    px(0, ry, 1, wall, K.outline);
    px(w - 1, ry, 1, wall, K.outline);
    px(0, h - 1, w, 1, K.outline);
    const stripes = (x0: number, y0: number, ww: number, hh: number, horiz: boolean) => {
      for (let k = 0; k * 3 < (horiz ? ww : hh); k++) {
        const c = aw[k & 1];
        if (horiz) px(x0 + k * 3, y0, Math.min(3, ww - k * 3), hh, c);
        else px(x0, y0 + k * 3, ww, Math.min(3, hh - k * 3), c);
      }
    };
    if (face === 'S') {
      // Окошко с товаром и прилавок, над ним — маркиза с фестонами.
      const wx0 = 5;
      const wx1 = w - 5;
      const wy0 = ry + 3;
      const wy1 = h - 3;
      px(wx0 - 1, wy0 - 1, wx1 - wx0 + 2, wy1 - wy0 + 1, K.outline);
      px(wx0, wy0, wx1 - wx0, wy1 - wy0, K.inside);
      kioskGoods(px, sub, goods, wx0, wy0, wx1, wy1);
      px(wx0 - 2, wy1, wx1 - wx0 + 4, 2, K.counter);
      px(wx0 - 2, wy1, wx1 - wx0 + 4, 1, K.counterLight);
      stripes(2, ry - 1, w - 4, 3, true);
      for (let x = 2; x < w - 2; x += 3) px(x, ry + 2, 2, 1, aw[((x - 2) / 3) & 1]);
      px(wx0, ry + 3, wx1 - wx0, 1, 'rgba(0,0,0,0.35)');
    } else {
      // Окошко не к нам: на стенке — афиша, маркиза — по стороне окошка.
      const cx = w >> 1;
      px(cx - 4, ry + 2, 8, wall - 4, K.poster);
      px(cx - 3, ry + 3, 6, 1, K.posterInk);
      px(cx - 3, ry + 5, 4, 1, 'rgba(0,0,0,0.35)');
      px(cx - 3, ry + 7, 5, 1, 'rgba(0,0,0,0.35)');
      // Маркиза сбоку или сзади: полосы, тёмная кромка снаружи, тень у стенки.
      if (face === 'N') {
        px(1, -4, w - 2, 4, K.outline);
        stripes(2, -3, w - 4, 3, true);
        px(2, -1, w - 4, 1, 'rgba(0,0,0,0.25)');
      } else if (face === 'E') {
        px(w, 1, 4, ry - 2, K.outline);
        stripes(w, 2, 3, ry - 4, false);
        px(w, 2, 1, ry - 4, 'rgba(0,0,0,0.25)');
      } else {
        px(-4, 1, 4, ry - 2, K.outline);
        stripes(-3, 2, 3, ry - 4, false);
        px(-1, 2, 1, ry - 4, 'rgba(0,0,0,0.25)');
      }
    }
    // Табличка с надписью на крыше: у южного свеса, у северного края или посередине.
    if (sign) {
      const tw = pixelTextWidth(sign);
      const pw = tw + 4;
      const ph = 9;
      const sx = (w - pw) >> 1;
      const sy = face === 'S' ? ry - ph - 3 : face === 'N' ? 2 : ((ry - ph) >> 1);
      px(sx - 1, sy - 1, pw + 2, ph + 2, K.outline);
      px(sx, sy, pw, ph, K.plate);
      px(sx, sy + ph - 1, pw, 1, 'rgba(0,0,0,0.35)');
      drawPixelText(g, sign, M + sx + pw / 2, M + sy + ph / 2, 1, K.sign);
    }
  });
  kioskCache.set(key, img);
  return img;
}

/** Товар в окошке ларька: бутылки, вёдра с цветами, газеты, пачки сигарет. */
function kioskGoods(px: Px, sub: string, c: readonly string[], x0: number, y0: number, x1: number, y1: number): void {
  const h = y1 - y0;
  if (sub === 'water') {
    for (let x = x0 + 1, k = 0; x < x1 - 1; x += 3, k++) {
      px(x, y0 + 2, 2, h - 2, c[k % 2]);
      px(x, y0 + 1, 1, 1, c[2]);
    }
  } else if (sub === 'flowers') {
    for (let x = x0 + 1, k = 0; x < x1 - 2; x += 4, k++) {
      px(x + 1, y0 + 2, 1, h - 2, c[4]);
      px(x, y0, 3, 2, c[k % 4]);
      px(x + 1, y0 + 1, 1, 1, c[(k + 1) % 4]);
    }
  } else if (sub === 'smokes') {
    for (let x = x0 + 1, k = 0; x < x1 - 1; x += 3, k++) {
      px(x, y0 + 1, 2, 2, c[k % 4]);
      px(x, y0 + 4, 2, 2, c[(k + 2) % 4]);
    }
  } else {
    for (let x = x0 + 1, k = 0; x < x1 - 4; x += 6, k++) {
      const y = y0 + 1 + (k & 1);
      px(x, y, 5, 3, c[0]);
      px(x + 1, y + 1, 3, 1, c[1]);
      px(x, y + 3, 5, 1, c[2]);
    }
  }
}

const fountainCache = new Map<string, HTMLCanvasElement>();

/** Геометрия фонтана w × h px мира: центр, радиус чаши (по верху бортика), ширина бортика, середина. */
export function fountainShape(w: number, h: number): { cx: number; cy: number; r: number; rim: number; bowl: number } {
  const r = Math.floor(Math.min(w, h) / 2) - 3;
  return { cx: w >> 1, cy: (h >> 1) - 2, r, rim: 6, bowl: Math.max(6, Math.round(r * 0.27)) };
}

/**
 * Чаша фонтана w × h px мира (вид ¾): тень, передняя стенка чаши снизу, бортик из камней со швами и светлой кромкой,
 * вода с тенью бортика; посередине — малая чаша на постаменте. Рябь, блики и струя — каждый кадр (StreetProps).
 */
export function fountainSprite(w: number, h: number): HTMLCanvasElement {
  const key = `${w}x${h}`;
  const hit = fountainCache.get(key);
  if (hit) return hit;
  const L = RENDER.facade.landmark;
  const { cx, cy, r, rim, bowl } = fountainShape(w, h);
  const img = makeSprite(w, h, (px) => {
    disc(px, cx + 2, cy + 5, r + 1, L.basinShadow);
    // Передняя стенка — тот же круг ниже на 5 px, бортик — сверху.
    disc(px, cx, cy + 5, r, L.stoneDark);
    disc(px, cx, cy, r, L.stoneLight);
    disc(px, cx, cy + 1, r, L.stone);
    // Швы между камнями бортика.
    const n = Math.max(12, Math.round(r / 3));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      for (let t = r - rim + 1; t < r; t++) px(Math.round(cx + Math.cos(a) * t), Math.round(cy + Math.sin(a) * t), 1, 1, L.joint);
      // Шов и на передней стенке (южная половина).
      if (Math.sin(a) > 0.2) px(Math.round(cx + Math.cos(a) * r), Math.round(cy + Math.sin(a) * r) + 1, 1, 4, L.joint);
    }
    // Вода: у северного бортика — тень, по воде — светлые полосы.
    disc(px, cx, cy, r - rim, L.waterDark);
    disc(px, cx, cy + 2, r - rim - 1, L.water);
    for (let k = 0; k < 5; k++) {
      const hh = hash2(k, w, 0xf0a);
      const len = 4 + (hh & 7);
      const ox = ((hh >> 3) % (r - rim)) - ((r - rim) >> 1);
      const oy = (((hh >> 9) % (r - rim)) - ((r - rim) >> 1)) | 0;
      if (ox * ox + oy * oy < (r - rim - 6) * (r - rim - 6)) px(cx + ox, cy + oy + 2, len, 1, L.waterLight);
    }
    // Малая чаша на постаменте: стенка, бортик, вода, сопло.
    disc(px, cx, cy + 3, bowl, L.stoneDark);
    disc(px, cx, cy, bowl, L.stoneLight);
    disc(px, cx, cy + 1, bowl, L.rim);
    disc(px, cx, cy + 1, bowl - 2, L.water);
    disc(px, cx, cy, 2, L.stone);
    px(cx, cy - 1, 1, 1, L.stoneLight);
  });
  fountainCache.set(key, img);
  return img;
}
