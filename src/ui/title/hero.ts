/**
 * Крупный герой заставки (docs/ui.md «Главное меню»): та же пиксельная пешка игры, но подробнее — сетка её кадра увеличена
 * в k раз со сглаживанием ступенек (Scale2x и Scale3x: новых цветов не появляется), ствол нарисован моделью в этом же
 * разрешении, кисти — с пальцами; сверху — свет боя: контровой край со стороны середины кадра и тень к ногам.
 */
import { rgb, shade } from '../../entities/pixel/grid';
import { bodyDrop, composeLayers, type FrameLayers, type PixelFrame } from '../../entities/pixel/pixelPawn';
import { drawGun, gunPoint } from '../../entities/pixel/pixelWeapons';
import { WEAPON_SPRITES } from '../../config/weaponSprites';
import { PIXEL } from '../../config/pixelPawns';
import { TITLE } from '../../config/title';
import type { PawnLook } from '../../entities/PawnRenderer';

/** Во сколько раз можно увеличить: 2, 3, 4 (2 × 2), 6 (3 × 2). */
export type HeroScale = 2 | 3 | 4 | 6;

/** Рисунок героя: обычный и при вспышке рядом; (ox, oy) — точка на земле между ступнями в этом рисунке. */
export interface HeroSprite {
  cv: HTMLCanvasElement;
  lit: HTMLCanvasElement;
  ox: number;
  oy: number;
  /** Строка пояса: выше — корпус (дышит, отдача), ниже — ноги. */
  hip: number;
  /** Дуло от точки на земле, пиксели рисунка. */
  muzzle: { x: number; y: number } | null;
}

/** Что рисует герою вызывающий: поверх тела и под кистями — в координатах силуэта (холст уже увеличен в k раз). */
export type HeroExtra = (ctx: CanvasRenderingContext2D) => void;

/** Пояс силуэта: строка, ниже которой ноги. */
const HIP = 24;

interface Raster { w: number; h: number; d: Uint32Array }

const pack = (r: number, g: number, b: number): number => ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
const packs = new Map<string, number>();
function packed(c: string): number {
  let v = packs.get(c);
  if (v === undefined) {
    const [r, g, b] = rgb(c);
    v = pack(Math.round(r), Math.round(g), Math.round(b));
    packs.set(c, v);
  }
  return v;
}

/** Scale2x: угол пикселя берёт цвет соседей, если те одинаковые, — ступеньки сглажены, мелочи целы. */
function twice(s: Raster): Raster {
  const { w, h, d } = s;
  const o = new Uint32Array(w * h * 4);
  const W = w * 2;
  const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const e = at(x, y);
    const b = at(x, y - 1), f = at(x + 1, y), g = at(x, y + 1), l = at(x - 1, y);
    const cut = b !== g && l !== f;
    const p = y * 2 * W + x * 2;
    o[p] = cut && l === b ? l : e;
    o[p + 1] = cut && b === f ? f : e;
    o[p + W] = cut && l === g ? l : e;
    o[p + W + 1] = cut && g === f ? f : e;
  }
  return { w: W, h: h * 2, d: o };
}

/** Scale3x — то же втрое. */
function thrice(s: Raster): Raster {
  const { w, h, d } = s;
  const W = w * 3;
  const o = new Uint32Array(w * h * 9);
  const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = at(x - 1, y - 1), b = at(x, y - 1), c = at(x + 1, y - 1);
    const l = at(x - 1, y), e = at(x, y), f = at(x + 1, y);
    const g = at(x - 1, y + 1), t = at(x, y + 1), i = at(x + 1, y + 1);
    const p = y * 3 * W + x * 3;
    const cut = b !== t && l !== f;
    const lb = cut && l === b, bf = cut && b === f, lt = cut && l === t, tf = cut && t === f;
    o[p] = lb ? l : e;
    o[p + 1] = (lb && e !== c) || (bf && e !== a) ? b : e;
    o[p + 2] = bf ? f : e;
    o[p + W] = (lb && e !== g) || (lt && e !== a) ? l : e;
    o[p + W + 1] = e;
    o[p + W + 2] = (bf && e !== i) || (tf && e !== c) ? f : e;
    o[p + W * 2] = lt ? l : e;
    o[p + W * 2 + 1] = (lt && e !== i) || (tf && e !== g) ? t : e;
    o[p + W * 2 + 2] = tf ? f : e;
  }
  return { w: W, h: h * 3, d: o };
}

/** Поля вокруг сетки кадра под ствол и вскинутые руки (с плакатом — больше), пиксели силуэта. */
const PAD = 10;
const PAD_EXTRA = 26;

function rasterOf(l: FrameLayers, k: HeroScale, pad: number): Raster {
  const g = l.body;
  const w = g.w + pad * 2;
  const h = g.h + pad * 2;
  const d = new Uint32Array(w * h);
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
    const c = g.c[y * g.w + x];
    if (c) d[(y + pad) * w + x + pad] = packed(c);
  }
  const r: Raster = { w, h, d };
  if (k === 3) return thrice(r);
  if (k === 6) return twice(thrice(r));
  return k === 4 ? twice(twice(r)) : twice(r);
}

const canvasOf = (w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] => {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  return [cv, cv.getContext('2d', { willReadFrequently: true })!];
};

/** Кисть на стволе: кулак с пальцами. */
function fist(d: Uint32Array, w: number, x: number, y: number, k: number, color: string, far: boolean, dir: number): void {
  const [r, g, b] = rgb(color);
  const dim = far ? 0.72 : 1;
  const tone = (m: number): number => pack(Math.min(255, r * m * dim), Math.min(255, g * m * dim), Math.min(255, b * m * dim));
  const ink = packed(PIXEL.weapon.ink);
  const n = Math.round(PIXEL.arm.hand * k);
  const x0 = Math.round(x * k - n / 2);
  const y0 = Math.round(y * k - n / 2);
  const cut = Math.max(1, Math.floor(n / 5));
  for (let j = -1; j <= n; j++) for (let i = -1; i <= n; i++) {
    const ex = Math.min(i, n - 1 - i);
    const ey = Math.min(j, n - 1 - j);
    if (ex + ey < cut - 1) continue;
    const edge = i < 0 || j < 0 || i >= n || j >= n || ex + ey < cut;
    // Пальцы — тёмные щели, у ближнего к стволу края; сверху светлее.
    const finger = k >= 4 && j > n * 0.2 && j < n * 0.9 && Math.floor(((dir > 0 ? i : n - 1 - i) / n) * 4) !== Math.floor((((dir > 0 ? i : n - 1 - i) + 1) / n) * 4);
    const p = (y0 + j) * w + x0 + i;
    if (p >= 0 && p < d.length) d[p] = edge ? ink : tone(finger ? 0.72 : j < n * 0.3 ? 1.12 : j > n * 0.75 ? 0.86 : 1);
  }
}

const mixTo = (v: number, to: number, k: number): number => v + (to - v) * k;

/**
 * Лицо крупным планом: у пешки глаз — клетка, здесь — нахмуренные брови, белок и зрачок (смотрит на врага), нос, сжатый
 * рот. Координаты — в пикселях силуэта.
 */
function features(r: Raster, face: NonNullable<FrameLayers['face']>, ox: number, oy: number, k: number, dir: number, fem: boolean): void {
  const box = (x: number, y: number, w: number, h: number, c: number): void => {
    const x0 = Math.round((ox + x) * k);
    const y0 = Math.round((oy + y) * k);
    for (let j = 0; j < Math.max(1, Math.round(h * k)); j++) for (let i = 0; i < Math.max(1, Math.round(w * k)); i++) {
      const p = (y0 + j) * r.w + x0 + i;
      if (r.d[p]) r.d[p] = c;
    }
  };
  const skin = packed(face.skin);
  const dark = packed(shade(face.skin, -0.3));
  const soft = packed(shade(face.skin, -0.15));
  const brow = packed(shade(face.hair, -0.35));
  const mid = face.eyes.reduce((a, e) => a + e[0], 0) / face.eyes.length + 0.5;
  for (const [ex, ey] of face.eyes) {
    box(ex - 0.3, ey - 1, 1.6, 2, skin);
    if (k < 4) box(ex + 0.2, ey - 0.2, 0.7, 1, packed('#20140e'));
    else {
      // Тёмное — только верхнее веко и зрачок: обводка кругом читается как очки.
      box(ex - 0.2, ey - 0.05, 1.4, 0.75, packed('#efe2cc'));
      box(ex + 0.2 + dir * 0.3, ey - 0.05, 0.6, 0.75, packed('#20140e'));
      box(ex - 0.35, ey - 0.3, 1.7, 0.3, packed('#2a1812'));
      box(ex - 0.2, ey + 0.72, 1.4, 0.2, dark);
    }
    // Бровь — к переносице ниже.
    const inner = ex + 0.5 < mid ? 1 : -1;
    const n = Math.round(2.3 * k);
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1) - 0.5;
      box(ex + 0.5 + u * 2.3, ey - 1.15 + u * inner * (fem ? 0.5 : 1), 1 / k, fem ? 0.4 : 0.62, brow);
    }
  }
  const nose = mid + dir * 0.35;
  if (face.mouth) {
    box(face.mouth[0] - 0.3, face.mouth[1] - 0.6, 1.6, 1.8, skin);
    box(nose + (dir > 0 ? 0.1 : -0.45), face.mouth[1] - 1.6, 0.35, 1.3, soft);
    box(nose - 0.45, face.mouth[1] - 0.45, 1.1, 0.32, dark);
    const mx = face.mouth[0] + 0.5 - dir * 0.1;
    box(mx - 1.15, face.mouth[1] + 0.55, 2.3, 0.36, packed(fem ? '#8c2f2a' : '#5e2a20'));
    box(mx - 0.75, face.mouth[1] + 1.05, 1.5, 0.22, soft);
    box(mx - 1.45, face.mouth[1] + 0.35, 0.3, 0.45, dark);
    box(mx + 1.15, face.mouth[1] + 0.35, 0.3, 0.45, dark);
  }
}
/** Чёрное забрало сливается со шлемом: в нём отсвет огня — косые полосы со стороны боя и тёплая кромка снизу. */
function glare(r: Raster, l: FrameLayers, pad: number, k: number, dir: number): void {
  const g = l.body;
  const glass = (x: number, y: number): boolean => g.c[y * g.w + x] === l.visor;
  // Стекло — верхний сплошной прямоугольник цвета забрала (таким же бывает и контур — в одну клетку).
  const at = g.c.findIndex((_, i) => i < g.w * 26 && [0, 1].every((y) => [0, 1, 2].every((x) => glass((i % g.w) + x, Math.floor(i / g.w) + y))));
  if (at < 0) return;
  const [x0, y0] = [at % g.w, Math.floor(at / g.w)];
  let [cw, ch] = [3, 2];
  while (glass(x0 + cw, y0)) cw++;
  while (glass(x0, y0 + ch)) ch++;
  const [w, h] = [cw * k, ch * k];
  const [hot, warm, edge] = [packed('#ffc27a'), packed('#c9692f'), packed('#6d3a20')];
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const p = ((pad + y0) * k + j) * r.w + (pad + x0) * k + i;
    if (!r.d[p]) continue;
    const s = (dir < 0 ? i : w - 1 - i) + (j * 2) / 3;
    if (j > 0 && j < h - 2 && s >= w * 0.3 && s < w * 0.3 + k * 0.7) r.d[p] = hot;
    else if (j > 0 && j < h - 2 && s >= w * 0.3 + k && s < w * 0.3 + k * 1.3) r.d[p] = warm;
    else if (j >= h - Math.ceil(k / 4)) r.d[p] = edge;
  }
}
const bright = (c: number): number => (c & 255) * 0.3 + ((c >> 8) & 255) * 0.59 + ((c >> 16) & 255) * 0.11;
const times = (c: number, m: number): number => pack(Math.min(255, (c & 255) * m) | 0, Math.min(255, ((c >> 8) & 255) * m) | 0, Math.min(255, ((c >> 16) & 255) * m) | 0);

/**
 * Мелочь, которой у пешки нет: у каждой детали верхняя кромка светлее, нижняя темнее (фактура ткани и железа — крупинкой),
 * — большие одноцветные клетки читаются как объём. Тёмный контур не трогает.
 */
function relief(s: Raster, k: number): void {
  const { w, h, d } = s;
  const src = d.slice();
  const row = Math.max(1, k >> 2);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const c = src[i];
    if (!c || bright(c) < 24) continue;
    let m = 1;
    const up = y >= row ? src[i - row * w] : 0;
    const dn = y + row < h ? src[i + row * w] : 0;
    if (up !== c) m += 0.13;
    else if (dn !== c) m -= 0.13;
    const n = Math.imul(x * 374761393 + y * 668265263, 1274126177) >>> 0;
    m += ((n >>> 24) / 255 - 0.5) * 0.07;
    d[i] = times(c, m);
  }
}

/**
 * Свет: dir — с какой стороны середина кадра (1 — справа). Общий тон сцены, к ногам темнее; край силуэта к свету — тёплый
 * (у тёмного контура тоже: фигура отделяется от фона), противоположный — темнее.
 */
function lighten(src: Raster, k: number, dir: number, footRow: number, flash: boolean): Uint32Array {
  const L = flash ? TITLE.light.flash : TITLE.light.calm;
  const haze = TITLE.haze.by[k] * (flash ? 0.6 : 1);
  const [hr, hg, hb] = rgb(TITLE.haze.color);
  const { w, h, d } = src;
  const o = new Uint32Array(d.length);
  const reach = Math.max(1, Math.round(k * L.reach));
  const solid = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < w && y < h && d[y * w + x] !== 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = d[y * w + x];
    if (!c) continue;
    let r = c & 255;
    let g = (c >> 8) & 255;
    let b = (c >> 16) & 255;
    // Насыщенность и тон сцены.
    const fall = 1 - L.fall * Math.max(0, Math.min(1, 1 - (footRow - y) / (34 * k)));
    // Тёмное чуть приподнято: чёрная броня не сливается в пятно.
    const lift = L.lift * (1 - (r * 0.3 + g * 0.59 + b * 0.11) / 255);
    r = (r * L.tone[0] + lift) * fall;
    g = (g * L.tone[1] + lift) * fall;
    b = (b * L.tone[2] + lift) * fall;
    // До края силуэта в сторону света (и чуть вверх).
    let near = 0;
    for (let i = 1; i <= reach; i++) if (!solid(x + dir * i, y - (i >> 1))) { near = 1 - (i - 1) / reach; break; }
    if (near > 0) {
      const q = near * L.rim;
      r = mixTo(r, L.color[0], q);
      g = mixTo(g, L.color[1], q);
      b = mixTo(b, L.color[2], q);
    } else {
      let away = 0;
      for (let i = 1; i <= reach; i++) if (!solid(x - dir * i, y)) { away = 1 - (i - 1) / reach; break; }
      const q = 1 - away * L.shade;
      r *= q;
      g *= q;
      b *= q;
    }
    o[y * w + x] = pack(Math.min(255, mixTo(r, hr, haze)) | 0, Math.min(255, mixTo(g, hg, haze)) | 0, Math.min(255, mixTo(b, hb, haze)) | 0);
  }
  return o;
}

/**
 * Герой в позе f: k — пикселей рисунка на пиксель пешки, dir — куда смотрит (1 — вправо), extra — что ещё в руках.
 */
export function heroSprite(look: PawnLook, f: PixelFrame, k: HeroScale, dir: 1 | -1, extra?: HeroExtra): HeroSprite {
  const l = composeLayers(look, f);
  const pad = extra ? PAD_EXTRA : PAD;
  const r = rasterOf(l, k, pad);
  relief(r, k);
  const ox = l.body.ox + pad;
  const oy = l.body.oy + pad;
  if (l.face && k >= 3) features(r, l.face, ox, oy, k, dir, !!look.fem);
  if (!l.face && k >= 4) glare(r, l, pad, k, dir);
  let muzzle: HeroSprite['muzzle'] = null;
  if (l.gun || extra) {
    const [cv, ctx] = canvasOf(r.w, r.h);
    if (l.gun) {
      ctx.save();
      drawGun(ctx, l.gun.id, (ox + l.gun.x) * k, (oy + l.gun.y) * k, l.gun.ang, l.gun.flip, k, l.gun.len);
      ctx.restore();
      const [mx, my] = gunPoint(WEAPON_SPRITES[l.gun.id].muzzle, l.gun.x, l.gun.y, l.gun.ang, l.gun.flip, l.gun.len);
      muzzle = { x: (mx - PIXEL.cx) * k, y: (my - PIXEL.ground) * k };
    }
    if (extra) {
      ctx.save();
      ctx.setTransform(k, 0, 0, k, ox * k, oy * k);
      extra(ctx);
      ctx.restore();
    }
    // Края модели сглажены — в пиксели: полупрозрачное либо есть, либо нет.
    const px = new Uint32Array(ctx.getImageData(0, 0, cv.width, cv.height).data.buffer);
    for (let i = 0; i < px.length; i++) if (px[i] >>> 24 > 120) r.d[i] = (px[i] | 0xff000000) >>> 0;
    if (l.fore) fist(r.d, r.w, ox + l.fore.x, oy + l.fore.y, k, l.fore.color, l.foreFar, dir);
    if (l.grip) fist(r.d, r.w, ox + l.grip.x, oy + l.grip.y, k, l.grip.color, false, dir);
    if (extra) for (const h of f.hands) fist(r.d, r.w, ox + h.x, oy + h.y + (l.gun ? 0 : bodyDrop(f)), k, h.color, false, dir);
  }
  const foot = (oy + PIXEL.ground) * k;
  const put = (flash: boolean): HTMLCanvasElement => {
    const [cv, ctx] = canvasOf(r.w, r.h);
    const img = ctx.createImageData(r.w, r.h);
    new Uint32Array(img.data.buffer).set(lighten(r, k, dir, foot, flash));
    ctx.putImageData(img, 0, 0);
    return cv;
  };
  return { cv: put(false), lit: put(true), ox: (ox + PIXEL.cx) * k, oy: foot, hip: (oy + HIP) * k, muzzle };
}
