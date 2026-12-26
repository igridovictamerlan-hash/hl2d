import { RENDER, type StreetBand } from '../config/render';
import { hash2 } from '../core/rng';

/**
 * Мостовая улиц и переулков: тротуар с бордюром вдоль домов, водостоки и решётки ливнёвки, заплаты, трещины, лужи,
 * мусор, листва, сорняки у стен. Всё по хешу тайла (без Rng, одинаково при каждой перерисовке) и в пределах тайла —
 * запекается в куски карты (MapRenderer.paint), на кадр не стоит ничего.
 */

/** Стороны тротуара у тайла: дом с севера, востока, юга, запада; углы — дом только по диагонали (тротуар огибает угол). */
export const WALK = { N: 1, E: 2, S: 4, W: 8, NW: 16, NE: 32, SE: 64, SW: 128 } as const;

/**
 * Где у тайла тротуар: стороны, к которым примыкает дом (isBuilding), и углы, где дом — только по диагонали.
 * Тайл не из ground (isGround false) — 0.
 */
export function computeWalk(w: number, h: number, isGround: (i: number) => boolean, isBuilding: (x: number, y: number) => boolean): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!isGround(i)) continue;
      const n = isBuilding(x, y - 1);
      const e = isBuilding(x + 1, y);
      const s = isBuilding(x, y + 1);
      const wv = isBuilding(x - 1, y);
      let m = (n ? WALK.N : 0) | (e ? WALK.E : 0) | (s ? WALK.S : 0) | (wv ? WALK.W : 0);
      if (!n && !wv && isBuilding(x - 1, y - 1)) m |= WALK.NW;
      if (!n && !e && isBuilding(x + 1, y - 1)) m |= WALK.NE;
      if (!s && !e && isBuilding(x + 1, y + 1)) m |= WALK.SE;
      if (!s && !wv && isBuilding(x - 1, y + 1)) m |= WALK.SW;
      out[i] = m;
    }
  }
  return out;
}

/** Что за тайл: улица (асфальт или брусчатка проспекта) с тротуаром или переулок (без тротуара, сор реже). */
export interface GroundKind {
  avenue: boolean;
  alley: boolean;
  /** Тон тротуара этого тайла (с шумом) — считает MapRenderer. */
  walkColor: string;
}

/** Шанс по хешу: доля p из [0, 1). */
const chance = (h: number, p: number): boolean => (h % 10007) / 10007 < p;

/** Лужа мостовой в тайле: левый верхний угол (px мира от угла тайла) и ширина рядов пиксельного эллипса сверху вниз. */
export interface StreetPuddle {
  x: number;
  y: number;
  rows: readonly number[];
}

const PUDDLE_BIG = [6, 10, 12, 10, 6] as const;
const PUDDLE_SMALL = [4, 8, 8, 4] as const;

/**
 * Лужа мостовой тайла (tx, ty) или null — по хешу тайла и доле луж полосы достатка; в пределах дороги (без тротуара,
 * бордюра и водостока). ts — размер тайла в px мира. Та же лужа запекается в кусок (paintGround) и рябит в дождь.
 */
export function puddleOf(tx: number, ty: number, seed: number, walk: number, B: StreetBand, kind: { avenue: boolean; alley: boolean }, ts: number): StreetPuddle | null {
  if (kind.avenue) return null;
  const S = RENDER.street;
  const strips = kind.alley ? 0 : walk;
  const d = strips ? S.depth : 0;
  const gut = strips && B.curb ? 1 + S.curb.gutterW : 0;
  const rx0 = strips & WALK.W ? d + gut : 0;
  const ry0 = strips & WALK.N ? d + gut : 0;
  const rw = ts - (strips & WALK.E ? d + gut : 0) - rx0;
  const rh = ts - (strips & WALK.S ? d + gut : 0) - ry0;
  const h3 = hash2(tx, ty, seed ^ 0x7f3b05);
  const k = kind.alley ? S.alley : 1;
  if (rw < 12 || rh < 6 || !chance(h3, B.puddle * k)) return null;
  const rows = (h3 >>> 20) & 1 ? PUDDLE_BIG : PUDDLE_SMALL;
  const fw = rows[(rows.length - 1) >> 1];
  const fh = rows.length;
  return {
    x: rx0 + (rw > fw ? (h3 >>> 3) % (rw - fw + 1) : 0),
    y: ry0 + (rh > fh ? (h3 >>> 13) % (rh - fh + 1) : 0),
    rows,
  };
}

/**
 * Дорисовать тайл мостовой (поверх базовой заливки и швов брусчатки): россыпь на дороге, тротуар и бордюр, сорняки.
 * x0, y0, cw, ch — тайл в px экрана куска, px — px мира → экрана (не меньше 1), ts — тайл в px мира.
 */
export function paintGround(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  cw: number,
  ch: number,
  px: (w: number) => number,
  tx: number,
  ty: number,
  seed: number,
  walk: number,
  B: StreetBand,
  kind: GroundKind,
  ts: number,
): void {
  const S = RENDER.street;
  const line = px(1);
  const strips = kind.alley ? 0 : walk;
  const d = strips ? px(kind.avenue ? S.avenueDepth : S.depth) : 0;
  const x1 = x0 + cw;
  const y1 = y0 + ch;
  // Дорога — тайл без полос тротуара (и без бордюра с водостоком).
  const curbOn = B.curb || kind.avenue;
  const gut = curbOn ? line + px(S.curb.gutterW) : 0;
  const rx0 = x0 + (strips & WALK.W ? d + gut : 0);
  const ry0 = y0 + (strips & WALK.N ? d + gut : 0);
  const rx1 = x1 - (strips & WALK.E ? d + gut : 0);
  const ry1 = y1 - (strips & WALK.S ? d + gut : 0);
  const k = kind.alley ? S.alley : kind.avenue ? S.avenue : 1;
  const h1 = hash2(tx, ty, seed ^ 0x51a7c3);
  const h2 = hash2(tx, ty, seed ^ 0x2c9e17);
  const h3 = hash2(tx, ty, seed ^ 0x7f3b05);
  const rw = rx1 - rx0;
  const rh = ry1 - ry0;
  // Точка в пределах дороги для предмета fw × fh px экрана (по битам хеша).
  const at = (h: number, fw: number, fh: number): [number, number] => [
    rx0 + (rw > fw ? (h >>> 3) % (rw - fw + 1) : 0),
    ry0 + (rh > fh ? (h >>> 13) % (rh - fh + 1) : 0),
  ];
  if (rw >= px(6) && rh >= px(5)) {
    // Заплата асфальта.
    if (!kind.avenue && chance(h1, B.patch * k)) {
      const fw = px(6 + ((h1 >>> 20) & 7));
      const fh = px(4 + ((h1 >>> 24) & 3));
      const [px0, py0] = at(h1, Math.min(fw, rw), Math.min(fh, rh));
      ctx.fillStyle = S.patch.color;
      ctx.fillRect(px0, py0, Math.min(fw, rx1 - px0), Math.min(fh, ry1 - py0));
      ctx.fillStyle = S.patch.edge;
      ctx.fillRect(px0, py0, Math.min(fw, rx1 - px0), line);
    }
    // Трещина: ломаная из коротких отрезков (на брусчатке — выпавший камень).
    if (chance(h2, B.crack * k)) {
      ctx.fillStyle = S.crack;
      if (kind.avenue) {
        const [cx, cy] = at(h2, px(4), px(3));
        ctx.fillRect(cx, cy, px(4), px(3));
      } else {
        let [cx, cy] = at(h2, px(6), px(4));
        const segs = 3 + ((h2 >>> 22) & 1);
        for (let s = 0; s < segs; s++) {
          const len = px(2 + ((h2 >>> (24 + s)) & 1) * 2);
          if (s % 2 === 0) {
            const w = Math.min(len, rx1 - cx);
            if (w > 0) ctx.fillRect(cx, cy, w, line);
            cx += w;
          } else {
            const down = (h2 >>> (27 + s)) & 1 ? 1 : -1;
            const ny = Math.max(ry0, Math.min(ry1 - line, cy + down * len));
            ctx.fillRect(cx, Math.min(cy, ny), line, Math.abs(ny - cy) + line);
            cy = ny;
          }
        }
      }
    }
  }
  // Лужа: вода с отблеском неба по верхнему краю и тёмной кромкой снизу (ряды — пиксельный эллипс). На брусчатке
  // вода уходит в швы — луж нет. Место — в px мира (puddleOf: там же рябь в дождь, world/WeatherRenderer).
  const pd = puddleOf(tx, ty, seed, walk, B, kind, ts);
  if (pd) {
    const rows = pd.rows;
    const fw = rows[(rows.length - 1) >> 1];
    const lx = x0 + px(pd.x);
    const ly = y0 + px(pd.y);
    const P = S.puddle;
    ctx.fillStyle = P.water;
    for (let r = 0; r < rows.length; r++) ctx.fillRect(lx + px((fw - rows[r]) >> 1), ly + px(r), px(rows[r]), px(1));
    ctx.fillStyle = P.sky;
    ctx.fillRect(lx + px((fw - rows[1]) >> 1) + line, ly + px(1), px(rows[1] >> 1), line);
    ctx.fillStyle = P.rim;
    const last = rows[rows.length - 1];
    ctx.fillRect(lx + px((fw - last) >> 1), ly + px(rows.length), px(last), line);
  }
  // Палая листва: несколько пятнышек.
  if (rw >= px(4) && rh >= px(4) && chance(h1 >>> 7, B.leaves * k)) {
    const n = 2 + ((h1 >>> 9) & 3);
    for (let j = 0; j < n; j++) {
      const hh = hash2(tx * 7 + j, ty, seed ^ 0x1eaf);
      ctx.fillStyle = S.leaves[hh % S.leaves.length];
      const [lx, ly] = at(hh, px(2), px(1));
      ctx.fillRect(lx, ly, px(1 + ((hh >>> 25) & 1)), px(1));
    }
  }
  // Мусор: бумажка, бутылка, банка, окурок.
  if (rw >= px(4) && rh >= px(4) && chance(h2 >>> 5, B.litter * (kind.alley ? 1.3 : kind.avenue ? S.avenue : 1))) {
    const n = 1 + ((h2 >>> 11) & 1);
    for (let j = 0; j < n; j++) {
      const hh = hash2(tx, ty * 5 + j, seed ^ 0x7a11);
      const c = hh % S.litter.length;
      ctx.fillStyle = S.litter[c];
      const shape = c < 2 ? [3, 2] : c === 2 ? [1, 3] : c === 3 ? [2, 2] : [1, 1];
      const [lx, ly] = at(hh, px(shape[0]), px(shape[1]));
      ctx.fillRect(lx, ly, px(shape[0]), px(shape[1]));
    }
  }
  if (strips) sidewalk(ctx, x0, y0, x1, y1, d, line, px, tx, ty, strips, B, kind, curbOn);
  // Сорняки у стены: пучок травинок у подножия (растут вверх, вид ¾).
  if (walk & (WALK.N | WALK.E | WALK.S | WALK.W) && chance(h3 >>> 3, B.weed * (kind.alley ? 1.4 : 1))) {
    const side = walk & WALK.N ? WALK.N : walk & WALK.S ? WALK.S : walk & WALK.W ? WALK.W : WALK.E;
    const along = ((h3 >>> 11) % 11) + 2;
    let bx: number;
    let by: number;
    if (side === WALK.N) [bx, by] = [x0 + px(along), y0 + px(4)];
    else if (side === WALK.S) [bx, by] = [x0 + px(along), y1 - px(1)];
    else if (side === WALK.W) [bx, by] = [x0 + px(1), y0 + px(along) + px(2)];
    else [bx, by] = [x1 - px(4), y0 + px(along) + px(2)];
    const blades = 3 + ((h3 >>> 17) & 1);
    for (let j = 0; j < blades; j++) {
      const hb = (h3 >>> (19 + j * 3)) & 7;
      ctx.fillStyle = S.weed[(hb + j) % S.weed.length];
      const hgt = px(2 + (hb & 3));
      ctx.fillRect(Math.min(x1 - line, bx + px(j)), Math.max(y0, by - hgt), line, hgt);
    }
  }
}

/** Полосы тротуара по сторонам и углам: плиты или грунт, бордюр (камень, тень, водосток) и решётки ливнёвки. */
function sidewalk(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  d: number,
  line: number,
  px: (w: number) => number,
  tx: number,
  ty: number,
  walk: number,
  B: StreetBand,
  kind: GroundKind,
  curbOn: boolean,
): void {
  const S = RENDER.street;
  const C = S.curb;
  const cw = x1 - x0;
  const ch = y1 - y0;
  const n = walk & WALK.N;
  const e = walk & WALK.E;
  const s = walk & WALK.S;
  const w = walk & WALK.W;
  const dirt = !kind.avenue && B.slab <= 0;
  ctx.fillStyle = kind.walkColor;
  if (dirt) {
    // Грунт: край к дороге неровный — по отрезкам в 2 px мира глубина то больше, то меньше.
    const seg = px(2);
    const jag = (k: number) => d - px((hash2(tx * 17 + k, ty * 13, 0x9d1) & 3) - 1);
    if (n) for (let k = 0, xx = x0; xx < x1; k++, xx += seg) ctx.fillRect(xx, y0, Math.min(seg, x1 - xx), jag(k));
    if (s) for (let k = 0, xx = x0; xx < x1; k++, xx += seg) { const dd = jag(k + 40); ctx.fillRect(xx, y1 - dd, Math.min(seg, x1 - xx), dd); }
    if (w) for (let k = 0, yy = y0; yy < y1; k++, yy += seg) ctx.fillRect(x0, yy, jag(k + 80), Math.min(seg, y1 - yy));
    if (e) for (let k = 0, yy = y0; yy < y1; k++, yy += seg) { const dd = jag(k + 120); ctx.fillRect(x1 - dd, yy, dd, Math.min(seg, y1 - yy)); }
  } else {
    if (n) ctx.fillRect(x0, y0, cw, d);
    if (s) ctx.fillRect(x0, y1 - d, cw, d);
    if (w) ctx.fillRect(x0, y0, d, ch);
    if (e) ctx.fillRect(x1 - d, y0, d, ch);
  }
  if (walk & WALK.NW) ctx.fillRect(x0, y0, d, d);
  if (walk & WALK.NE) ctx.fillRect(x1 - d, y0, d, d);
  if (walk & WALK.SE) ctx.fillRect(x1 - d, y1 - d, d, d);
  if (walk & WALK.SW) ctx.fillRect(x0, y1 - d, d, d);
  // Швы плит поперёк полосы — со сдвигом по координате мира (у соседних тайлов не совпадают с краем тайла).
  if (!dirt) {
    const slab = kind.avenue ? 8 : B.slab;
    const step = px(slab);
    ctx.fillStyle = B.joint;
    if (n || s) {
      const off = px((tx * 16) % slab);
      for (let xx = x0 + ((step - off) % step); xx < x1; xx += step) {
        if (n) ctx.fillRect(xx, y0, line, d);
        if (s) ctx.fillRect(xx, y1 - d, line, d);
      }
    }
    if (w || e) {
      const off = px((ty * 16) % slab);
      for (let yy = y0 + ((step - off) % step); yy < y1; yy += step) {
        if (w) ctx.fillRect(x0, yy, d, line);
        if (e) ctx.fillRect(x1 - d, yy, d, line);
      }
    }
  }
  if (!curbOn) return;
  // Бордюр: светлый камень по краю тротуара, тень на дорогу и тёмный водосток за ней. Вдоль полосы — без заходов
  // в соседние полосы (внутренний угол).
  const gw = px(C.gutterW);
  const hx0 = w ? x0 + d : x0;
  const hx1 = e ? x1 - d : x1;
  const vy0 = n ? y0 + d : y0;
  const vy1 = s ? y1 - d : y1;
  const hline = (y: number, xa: number, xb: number, dir: number) => {
    if (xb <= xa) return;
    ctx.fillStyle = C.stone;
    ctx.fillRect(xa, dir > 0 ? y - line : y, xb - xa, line);
    ctx.fillStyle = C.shade;
    ctx.fillRect(xa, dir > 0 ? y : y - line, xb - xa, line);
    ctx.fillStyle = C.gutter;
    ctx.fillRect(xa, dir > 0 ? y + line : y - line - gw, xb - xa, gw);
  };
  const vline = (x: number, ya: number, yb: number, dir: number) => {
    if (yb <= ya) return;
    ctx.fillStyle = C.stone;
    ctx.fillRect(dir > 0 ? x - line : x, ya, line, yb - ya);
    ctx.fillStyle = C.shade;
    ctx.fillRect(dir > 0 ? x : x - line, ya, line, yb - ya);
    ctx.fillStyle = C.gutter;
    ctx.fillRect(dir > 0 ? x + line : x - line - gw, ya, gw, yb - ya);
  };
  if (n) hline(y0 + d, hx0, hx1, 1);
  if (s) hline(y1 - d, hx0, hx1, -1);
  if (w) vline(x0 + d, vy0, vy1, 1);
  if (e) vline(x1 - d, vy0, vy1, -1);
  // Углы: бордюр по двум внутренним краям квадрата.
  if (walk & WALK.NW) { hline(y0 + d, x0, x0 + d, 1); vline(x0 + d, y0, y0 + d, 1); }
  if (walk & WALK.NE) { hline(y0 + d, x1 - d, x1, 1); vline(x1 - d, y0, y0 + d, -1); }
  if (walk & WALK.SE) { hline(y1 - d, x1 - d, x1, -1); vline(x1 - d, y1 - d, y1, -1); }
  if (walk & WALK.SW) { hline(y1 - d, x0, x0 + d, -1); vline(x0 + d, y1 - d, y1, 1); }
  // Решётка ливнёвки в водостоке — раз в drainEvery тайлов вдоль улицы.
  const every = B.drainEvery || (kind.avenue ? 8 : 0);
  if (!every) return;
  const D = S.drain;
  const grate = (gx: number, gy: number, gwid: number, ghgt: number, horiz: boolean) => {
    ctx.fillStyle = D.frame;
    ctx.fillRect(gx, gy, gwid, ghgt);
    ctx.fillStyle = D.bar;
    if (horiz) for (let xx = gx + line; xx < gx + gwid - line; xx += line * 2) ctx.fillRect(xx, gy + line, line, Math.max(line, ghgt - line * 2));
    else for (let yy = gy + line; yy < gy + ghgt - line; yy += line * 2) ctx.fillRect(gx + line, yy, Math.max(line, gwid - line * 2), line);
  };
  const gl = px(D.w);
  const gs = px(D.h);
  if ((n || s) && tx % every === 0) {
    const gx = x0 + ((cw - gl) >> 1);
    if (n) grate(gx, y0 + d + line, gl, gs, true);
    if (s) grate(gx, y1 - d - line - gs, gl, gs, true);
  }
  if ((w || e) && ty % every === 0) {
    const gy = y0 + ((ch - gl) >> 1);
    if (w) grate(x0 + d + line, gy, gs, gl, false);
    if (e) grate(x1 - d - line - gs, gy, gs, gl, false);
  }
}
