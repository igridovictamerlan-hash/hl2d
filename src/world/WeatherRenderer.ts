/** Описание системы — docs/rendering.md («Погода»). */
import type { View } from '../core/Camera';
import type { GameMap } from './GameMap';
import type { Light } from './Lighting';
import type { WeatherState } from './weather';
import { WEATHER } from '../config/weather';
import { RENDER } from '../config/render';
import { hash2 } from '../core/rng';
import { T } from './tiles';
import { cloudNoise } from './noise';
import { blit, makeSprite } from './streetSprites';

/** Маска погоды по тайлу: 1 — земля под открытым небом (мокнет, брызги, лужи), 2 — вода (рябь), 0 — под крышей и прочее. */
export const WET_GROUND = 1;
export const WET_WATER = 2;

/**
 * Земля под открытым небом: мостовая, площади, дворы, пустошь, сады, скалы, бетон КПП. Без укрытий и изгородей — на их
 * тайлах стоят ларьки, клумбы и кусты (рисунок выше тайла, вид ¾): мокрая маска легла бы на них квадратом.
 */
const OPEN = new Set<number>([T.FLOOR, T.STREET, T.PLAZA, T.GATE, T.COURTYARD, T.BUNKER, T.WASTE, T.ROCK, T.GARDEN, T.TRENCH, T.DAM, T.SHORE]);
/** Где собираются лужи дождя: мощёное и утоптанное. */
const PAVED = new Set<number>([T.FLOOR, T.STREET, T.PLAZA, T.COURTYARD, T.BUNKER, T.WASTE, T.GATE]);

/** Маска погоды карты (WET_GROUND / WET_WATER / 0); covered(tx, ty) — тайл под крышей дома. */
export function wetMask(map: GameMap, covered: (tx: number, ty: number) => boolean): Uint8Array {
  const out = new Uint8Array(map.width * map.height);
  for (let ty = 0; ty < map.height; ty++) {
    for (let tx = 0; tx < map.width; tx++) {
      const i = ty * map.width + tx;
      const t = map.tiles[i];
      if (t === T.WATER) out[i] = WET_WATER;
      else if (OPEN.has(t) && !covered(tx, ty)) out[i] = WET_GROUND;
    }
  }
  return out;
}

/** Ряды пиксельного эллипса луж дождя: малые и большие (по хешу места — какой). */
const SMALL: readonly (readonly number[])[] = [[6, 10, 12, 10, 6], [8, 12, 12, 8], [4, 8, 12, 12, 8, 4]];
const BIG: readonly (readonly number[])[] = [[8, 16, 22, 24, 22, 16, 8], [12, 20, 26, 26, 20, 12], [6, 14, 20, 24, 24, 20, 14, 6]];

/** Лужа: левый верх (px мира), размер; variant — номер формы (-1 — лужа мостовой, запечена в кусок); thr — с какой мокроты. */
interface Spot {
  x: number;
  y: number;
  w: number;
  h: number;
  variant: number;
  thr: number;
  id: number;
}

/** Ступени прозрачности колец и брызг по возрасту (0..1): на ступень — одна прозрачность холста. */
const STEPS = 4;
const step = (f: number): number => Math.min(STEPS - 1, Math.floor(f * STEPS));

/** Черновик колец и брызг кадра: точка экрана, радиус, возраст 0..1, род (маска). Растёт по надобности, не сжимается. */
class Scratch {
  n = 0;
  x = new Float32Array(256);
  y = new Float32Array(256);
  r = new Float32Array(256);
  f = new Float32Array(256);
  k = new Uint8Array(256);

  add(x: number, y: number, r: number, f: number, k: number): void {
    if (this.n >= this.x.length) {
      const grow = <A extends Float32Array | Uint8Array>(a: A): A => {
        const b = new (a.constructor as new (n: number) => A)(a.length * 2);
        b.set(a);
        return b;
      };
      this.x = grow(this.x);
      this.y = grow(this.y);
      this.r = grow(this.r);
      this.f = grow(this.f);
      this.k = grow(this.k);
    }
    const i = this.n++;
    this.x[i] = x;
    this.y[i] = y;
    this.r[i] = r;
    this.f[i] = f;
    this.k[i] = k;
  }
}

/** Кольцо ряби (вид ¾ — приплюснутое). */
const ring = (ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void => {
  ctx.beginPath();
  ctx.ellipse(x, y, r, r * 0.55, 0, 0, Math.PI * 2);
  ctx.stroke();
};

const u01 = (h: number): number => (h >>> 8) / 16777216;
const frac = (x: number): number => x - Math.floor(x);

/**
 * Погода на картинке (только отрисовка, всё по хешу — без своей случайности): мокрая земля темнее (маска тайлов под
 * открытым небом — один drawImage умножением), лужи дождя растут с мокротой, рябь в лужах и брызги капель на земле
 * (до света суток: ночью — тёмные, у фонарей — в свете), струи дождя двумя слоями и туман (до света), отражения огней
 * на мокрой мостовой (после свечения, сложением), вспышка молнии (поверх всего).
 */
export class WeatherRenderer {
  /** Подробности: брызги, рябь, отражения, пятна тумана (на низком качестве — только дождь, мокрота, лужи, пелена). */
  detail = true;
  /** Кадр считают лучи: лужи с отражениями рисует видеокарта. */
  rays = false;
  private map: GameMap | null = null;
  private mask: Uint8Array = new Uint8Array(0);
  private tint: HTMLCanvasElement | null = null;
  private spots: Spot[] = [];
  private cells: number[][] = [];
  private gridW = 1;
  private sprites: HTMLCanvasElement[] | null = null;
  private mistPattern: CanvasPattern | null = null;
  private readonly glows = new Map<string, HTMLCanvasElement>();
  private readonly near: number[] = [];
  private readonly scratch = new Scratch();

  /**
   * Новая карта: маска погоды (covered — тайл под крышей), лужи дождя на мощёном (по хешу) и лужи мостовой (baked —
   * запечены в куски; в дождь в них тоже рябь).
   */
  setWorld(map: GameMap, covered: (tx: number, ty: number) => boolean, baked: readonly { x: number; y: number; rows: readonly number[] }[]): void {
    this.map = map;
    this.mask = wetMask(map, covered);
    this.tint = null;
    // Фонтан стоит на плитах площади — мокнет вместе с ней; ларёк и трибуна (вид ¾) заходят крышей на ряд улицы
    // над собой — там и под ними маски нет (иначе мокрый квадрат лёг бы на их рисунок).
    const W = map.width;
    for (const p of map.poisOf('fountain')) {
      for (let y = p.y; y < p.y + (p.h ?? 1); y++) for (let x = p.x; x < p.x + (p.w ?? 1); x++) if (!covered(x, y)) this.mask[y * W + x] = WET_GROUND;
    }
    for (const p of [...map.poisOf('kiosk'), ...map.poisOf('tribune')]) {
      for (let y = Math.max(0, p.y - 1); y < p.y + (p.h ?? 1); y++) for (let x = p.x; x < p.x + (p.w ?? 1); x++) this.mask[y * W + x] = 0;
    }
    const P = WEATHER.puddles;
    const ts = map.tileSize;
    const seed = (map.seed | 0) ^ 0x9d11;
    const spots: Spot[] = [];
    const taken = new Set<number>();
    for (const b of baked) {
      const w = Math.max(...b.rows);
      taken.add(Math.floor(b.y / ts) * map.width + Math.floor(b.x / ts));
      spots.push({ x: b.x, y: b.y, w, h: b.rows.length, variant: -1, thr: 0, id: spots.length });
    }
    for (let i = 0; i < this.mask.length; i++) {
      if (this.mask[i] !== WET_GROUND || taken.has(i) || !PAVED.has(map.tiles[i])) continue;
      const tx = i % map.width;
      const ty = (i / map.width) | 0;
      const h = hash2(tx, ty, seed);
      if (u01(h) >= P.chance) continue;
      const h2 = hash2(tx, ty, seed ^ 0x51);
      const variant = h2 % SMALL.length;
      const big = BIG[variant];
      const w = Math.max(...big);
      // Большая лужа может выйти за тайл (лужи не по сетке), но не дальше полутайла.
      const x = tx * ts + Math.floor(u01(h2) * ts) - (w >> 1);
      const y = ty * ts + Math.floor(u01(hash2(ty, tx, seed)) * (ts - 4)) - 2;
      spots.push({ x, y, w, h: big.length, variant, thr: P.appear[0] + (P.appear[1] - P.appear[0]) * u01(hash2(tx, ty, seed ^ 0x7e)), id: spots.length });
    }
    this.spots = spots;
    const cell = P.cell * ts;
    this.gridW = Math.ceil((map.width * ts) / cell) + 1;
    const gh = Math.ceil((map.height * ts) / cell) + 1;
    this.cells = Array.from({ length: this.gridW * gh }, () => []);
    for (const s of spots) {
      const cx = Math.max(0, Math.floor((s.x + s.w / 2) / cell));
      const cy = Math.max(0, Math.floor((s.y + s.h / 2) / cell));
      this.cells[cy * this.gridW + cx]?.push(s.id);
    }
  }

  /** Тайл маски в точке мира (вне карты — 0). */
  maskAt(x: number, y: number): number {
    const m = this.map;
    if (!m) return 0;
    const tx = Math.floor(x / m.tileSize);
    const ty = Math.floor(y / m.tileSize);
    return tx < 0 || ty < 0 || tx >= m.width || ty >= m.height ? 0 : this.mask[ty * m.width + tx];
  }

  /** Чем мокнет тайл: 0 — сухо, 1 — земля, 2 — вода (лучам — world/rays). */
  wetAt(tx: number, ty: number): number {
    const m = this.map;
    if (!m || tx < 0 || ty < 0 || tx >= m.width || ty >= m.height) return 0;
    const k = this.mask[ty * m.width + tx];
    return k === WET_WATER ? 2 : k === WET_GROUND ? 1 : 0;
  }

  /** Лужи у экрана (с запасом в ячейку). */
  private visible(v: View): number[] {
    const out = this.near;
    out.length = 0;
    const m = this.map;
    if (!m) return out;
    const cell = WEATHER.puddles.cell * m.tileSize;
    const x0 = Math.max(0, Math.floor(v.left / cell) - 1);
    const y0 = Math.max(0, Math.floor(v.top / cell) - 1);
    const x1 = Math.floor((v.left + v.width / v.scale) / cell) + 1;
    const y1 = Math.floor((v.top + v.height / v.scale) / cell) + 1;
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= Math.min(x1, this.gridW - 1); cx++) {
      const list = this.cells[cy * this.gridW + cx];
      if (list) for (const id of list) out.push(id);
    }
    return out;
  }

  /** Маска для умножения: тайл — пиксель тона мокрой земли (прозрачно — не мокнет). */
  private tintCanvas(): HTMLCanvasElement | null {
    if (this.tint) return this.tint;
    const m = this.map;
    if (!m) return null;
    const c = document.createElement('canvas');
    c.width = m.width;
    c.height = m.height;
    const g = c.getContext('2d')!;
    const img = g.createImageData(m.width, m.height);
    const t = WEATHER.ground.tint;
    for (let i = 0; i < this.mask.length; i++) {
      if (this.mask[i] !== WET_GROUND) continue;
      img.data[i * 4] = t[0];
      img.data[i * 4 + 1] = t[1];
      img.data[i * 4 + 2] = t[2];
      img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    this.tint = c;
    return c;
  }

  /** Спрайты луж дождя (px мира): сперва малые формы, за ними большие — вода, отблеск неба, кромка снизу. */
  private puddleSprites(): HTMLCanvasElement[] {
    if (this.sprites) return this.sprites;
    const P = WEATHER.puddles;
    this.sprites = [...SMALL, ...BIG].map((rows) => {
      const fw = Math.max(...rows);
      return makeSprite(fw, rows.length + 1, (px) => {
        for (let r = 0; r < rows.length; r++) px((fw - rows[r]) >> 1, r, rows[r], 1, P.water);
        px(((fw - rows[1]) >> 1) + 1, 1, Math.max(1, rows[1] >> 1), 1, P.sky);
        const last = rows[rows.length - 1];
        px((fw - last) >> 1, rows.length, last, 1, P.rim);
      });
    });
    return this.sprites;
  }

  /**
   * Земля в погоду (после кусков карты, до мебели и людей): мокрая — темнее, лужи дождя, рябь в лужах и брызги капель.
   * now — игровое время (с).
   */
  drawGround(ctx: CanvasRenderingContext2D, v: View, w: WeatherState, now: number): void {
    const m = this.map;
    if (!m || (w.wet < 0.01 && w.rain < 0.01)) return;
    const ts = m.tileSize;
    const s = v.scale;
    // Мокрая земля: маска тайлов умножением (тайл — пиксель маски, без сглаживания — края по сетке).
    const tint = w.wet > 0.01 ? this.tintCanvas() : null;
    if (tint) {
      const tx0 = Math.max(0, Math.floor(v.left / ts));
      const ty0 = Math.max(0, Math.floor(v.top / ts));
      const tx1 = Math.min(m.width, Math.floor((v.left + v.width / s) / ts) + 1);
      const ty1 = Math.min(m.height, Math.floor((v.top + v.height / s) / ts) + 1);
      if (tx1 > tx0 && ty1 > ty0) {
        const dx0 = Math.round((tx0 * ts - v.left) * s);
        const dy0 = Math.round((ty0 * ts - v.top) * s);
        const dx1 = Math.round((tx1 * ts - v.left) * s);
        const dy1 = Math.round((ty1 * ts - v.top) * s);
        const prev = ctx.imageSmoothingEnabled;
        ctx.imageSmoothingEnabled = false;
        ctx.globalCompositeOperation = 'multiply';
        ctx.globalAlpha = Math.min(1, w.wet * WEATHER.ground.alpha);
        ctx.drawImage(tint, tx0, ty0, tx1 - tx0, ty1 - ty0, dx0, dy0, dx1 - dx0, dy1 - dy0);
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
        ctx.imageSmoothingEnabled = prev;
      }
    }
    // С лучами лужи, кольца на них и брызги считает видеокарта (world/rays).
    if (this.rays) return;
    this.drawPuddles(ctx, v, w, now);
    if (!this.detail || w.rain < 0.02) return;
    const q = this.scratch;
    // Брызги капель: на земле — коронка из точек, на воде — колечко. Места — по ячейкам мира (не ползут за камерой).
    const S = WEATHER.splash;
    const cell = S.cell;
    const n = Math.round(S.perCell * w.rain);
    const dot = Math.max(1, Math.round(s));
    const cx0 = Math.floor(v.left / cell);
    const cy0 = Math.floor(v.top / cell);
    const cx1 = Math.floor((v.left + v.width / s) / cell);
    const cy1 = Math.floor((v.top + v.height / s) / cell);
    q.n = 0;
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
      for (let j = 0; j < n; j++) {
        const t = now / S.life + u01(hash2(cx * 13 + j, cy, 0x5e1));
        const tick = Math.floor(t);
        const h = hash2(cx * 131 + j, cy * 977 + tick, 0x5e2);
        const wx = cx * cell + u01(h) * cell;
        const wy = cy * cell + u01(hash2(h, j, 0x5e3)) * cell;
        const kind = this.maskAt(wx, wy);
        if (kind) q.add(Math.round((wx - v.left) * s), Math.round((wy - v.top) * s), 0, t - tick, kind);
      }
    }
    ctx.fillStyle = S.color;
    ctx.strokeStyle = S.color;
    for (let b = 0; b < STEPS; b++) {
      ctx.globalAlpha = S.alpha * (1 - (b + 0.5) / STEPS);
      for (let i = 0; i < q.n; i++) {
        const f = q.f[i];
        if (step(f) !== b) continue;
        const x = q.x[i];
        const y = q.y[i];
        if (q.k[i] === WET_WATER) {
          ring(ctx, x, y, (1 + f * 3) * s);
        } else if (f < 0.45) {
          // Капля ударила: точка и брызги вверх по сторонам.
          ctx.fillRect(x, y, dot, dot);
          ctx.fillRect(x - dot * 2, y - dot, dot, dot);
          ctx.fillRect(x + dot * 2, y - dot, dot, dot);
        } else {
          // Брызги разлетелись и падают.
          const d = Math.round((2 + f * 2) * s);
          ctx.fillRect(x - d, y, dot, dot);
          ctx.fillRect(x + d, y, dot, dot);
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  /** Лужи дождя спрайтами и рябь в них (и в лужах мостовой). */
  private drawPuddles(ctx: CanvasRenderingContext2D, v: View, w: WeatherState, now: number): void {
    const s = v.scale;
    // Лужи дождя: появляются по одной (у каждой свой порог мокроты), сперва малые, потом большие; сохнут обратно.
    const P = WEATHER.puddles;
    const sprites = this.puddleSprites();
    const near = this.visible(v);
    const W = v.width + 20 * s;
    const H = v.height + 20 * s;
    for (const id of near) {
      const p = this.spots[id];
      if (p.variant < 0) continue;
      const a = Math.min(1, (w.wet - p.thr) / 0.12);
      if (a <= 0.02) continue;
      const big = w.wet - p.thr > P.big;
      const img = sprites[big ? SMALL.length + p.variant : p.variant];
      const x = (p.x + (p.w - img.width) / 2 - v.left) * s;
      const y = (p.y + (p.h - img.height + 1) / 2 - v.top) * s;
      if (x > W || y > H || x + img.width * s < -20 || y + img.height * s < -20) continue;
      ctx.globalAlpha = a;
      blit(ctx, img, x, y, s);
    }
    ctx.globalAlpha = 1;
    if (!this.detail || w.rain < 0.02) return;
    // Рябь: кольца от капель в лужах (у луж дождя — когда налились). Кольца — в черновик, на холст — по ступеням
    // прозрачности (меньше смен состояния). Каждое кольцо и каждая брызга — своей мелкой фигурой: один путь на сотни
    // фигур размером во весь экран видеокарта не рисует сама, его считает процессор (10 мс кадра в ливень).
    const R = WEATHER.ripple;
    const q = this.scratch;
    q.n = 0;
    for (const id of near) {
      const p = this.spots[id];
      if (p.variant >= 0 && w.wet - p.thr < 0.1) continue;
      const big = p.variant < 0 || w.wet - p.thr > P.big;
      const pw = big ? p.w : p.w * 0.6;
      const ph = big ? p.h : p.h * 0.7;
      const cx = p.x + p.w / 2;
      const cy = p.y + p.h / 2;
      for (let k = 0; k < R.perPuddle; k++) {
        const t = now / R.life + u01(hash2(p.id, k, 0x91));
        const n = Math.floor(t);
        const hh = hash2(p.id * 7 + k, n, 0x92);
        if (u01(hh) > w.rain) continue;
        const f = t - n;
        const x = (cx + (u01(hash2(hh, 1, 0x93)) - 0.5) * pw * 0.55 - v.left) * s;
        const y = (cy + (u01(hash2(hh, 2, 0x93)) - 0.5) * ph * 0.4 - v.top) * s;
        if (x < -10 || y < -10 || x > v.width + 10 || y > v.height + 10) continue;
        q.add(x, y, (0.6 + f * (big ? R.radius : R.radius * 0.6)) * s, f, 0);
      }
    }
    ctx.strokeStyle = R.color;
    ctx.lineWidth = Math.max(1, 0.7 * s);
    for (let b = 0; b < STEPS; b++) {
      ctx.globalAlpha = (1 - (b + 0.5) / STEPS) * 0.9;
      for (let i = 0; i < q.n; i++) if (step(q.f[i]) === b) ring(ctx, q.x[i], q.y[i], q.r[i]);
    }
  }

  /** Пятна тумана: тайл мягкого шума — цвет тумана с прозрачностью по шуму (плотные клочья и просветы). */
  private mistOf(ctx: CanvasRenderingContext2D): CanvasPattern | null {
    if (this.mistPattern) return this.mistPattern;
    const M = WEATHER.mistLayer;
    const n = M.texture;
    const noise = cloudNoise(n, M.octaves, M.seed);
    const c = document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d')!;
    const img = g.createImageData(n, n);
    for (let i = 0; i < noise.length; i++) {
      const t = Math.max(0, Math.min(1, (noise[i] - 0.32) / 0.45));
      img.data[i * 4] = M.color[0];
      img.data[i * 4 + 1] = M.color[1];
      img.data[i * 4 + 2] = M.color[2];
      img.data[i * 4 + 3] = Math.round(255 * t * t * (3 - 2 * t));
    }
    g.putImageData(img, 0, 0);
    this.mistPattern = ctx.createPattern(c, 'repeat');
    return this.mistPattern;
  }

  /**
   * Воздух (после людей и крыш, до света суток — туман и струи им окрашены: на рассвете розовые, ночью синие, у фонарей
   * тёплые): туман — ровная пелена и клочья, плывущие по ветру; струи дождя — дальний слой тоньше и медленнее.
   */
  drawAir(ctx: CanvasRenderingContext2D, v: View, w: WeatherState, now: number): void {
    const s = v.scale;
    if (w.mist > 0.01) {
      const M = WEATHER.mistLayer;
      ctx.fillStyle = `rgb(${M.color[0]},${M.color[1]},${M.color[2]})`;
      ctx.globalAlpha = Math.min(1, w.mist * M.veil);
      ctx.fillRect(0, 0, v.width, v.height);
      const pat = this.detail ? this.mistOf(ctx) : null;
      if (pat) {
        const k = M.size / M.texture;
        const ox = (-(v.left + now * M.speed[0]) % M.size) * s;
        const oy = (-(v.top + now * M.speed[1]) % M.size) * s;
        pat.setTransform(new DOMMatrix([k * s, 0, 0, k * s, ox, oy]));
        ctx.globalAlpha = Math.min(1, w.mist * M.alpha);
        ctx.fillStyle = pat;
        ctx.fillRect(0, 0, v.width, v.height);
      }
      ctx.globalAlpha = 1;
    }
    // Струи с лучами — тоже на видеокарте: их освещают лампы.
    if (w.rain < 0.02 || this.rays) return;
    const R = WEATHER.streaks;
    const cell = R.cell;
    ctx.fillStyle = R.color;
    let layer = 0;
    for (const L of [R.far, R.near]) {
      layer++;
      const n = L.count * w.rain;
      const cx0 = Math.floor(v.left / cell) - 1;
      const cy0 = Math.floor(v.top / cell);
      const cx1 = Math.floor((v.left + v.width / s) / cell);
      const cy1 = Math.floor((v.top + v.height / s + L.len) / cell);
      // Струи слоя параллельны: холст повёрнут вдоль ветра, каждая — прямоугольник (один путь на сотни линий во весь
      // экран считал бы процессор, а не видеокарта). Вниз по струе — ось y повёрнутого холста.
      const h1 = 1 / Math.hypot(1, L.wind);
      const ux = L.wind * h1;
      const wide = Math.max(1, L.width * s);
      const long = (L.len * s) / h1;
      ctx.setTransform(h1, -ux, ux, h1, 0, 0);
      ctx.globalAlpha = L.alpha * Math.min(1, 0.45 + w.rain * 0.7);
      for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
        const extra = u01(hash2(cx, cy, 0xd40 + layer));
        const count = Math.floor(n + extra);
        for (let j = 0; j < count; j++) {
          const h = hash2(cx * 7 + j, cy, 0xd41 + layer);
          const sp = L.speed * (0.85 + 0.3 * u01(hash2(h, 3, 0xd42)));
          const fall = now * sp;
          const wx = cx * cell + frac((u01(h) * cell + fall * L.wind) / cell) * cell;
          const wy = cy * cell + frac((u01(hash2(h, 1, 0xd42)) * cell + fall) / cell) * cell;
          const x = (wx - v.left) * s;
          const y = (wy - v.top) * s;
          ctx.fillRect(x * h1 - y * ux - wide / 2, x * ux + y * h1 - long, wide, long);
        }
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
  }

  /** Мягкое пятно света цвета c (для отражений): ядро светлее, к краю — прозрачно. */
  private glow(c: readonly number[]): HTMLCanvasElement {
    const key = c.join(',');
    let g = this.glows.get(key);
    if (g) return g;
    g = document.createElement('canvas');
    g.width = g.height = 32;
    const x = g.getContext('2d')!;
    const grad = x.createRadialGradient(16, 16, 0, 16, 16, 16);
    const core = c.map((v) => Math.round(v + (255 - v) * 0.35));
    grad.addColorStop(0, `rgba(${core[0]},${core[1]},${core[2]},1)`);
    grad.addColorStop(0.35, `rgba(${c[0]},${c[1]},${c[2]},0.6)`);
    grad.addColorStop(1, `rgba(${c[0]},${c[1]},${c[2]},0)`);
    x.fillStyle = grad;
    x.fillRect(0, 0, 32, 32);
    this.glows.set(key, g);
    return g;
  }

  /**
   * Отражения огней на мокрой мостовой (после свечения, сложением): плафон фонаря — вытянутый вниз отсвет под столбом
   * (зеркально его высоте), горящие окна — пятно под окном на тротуаре. Только где земля под открытым небом; в дождь
   * дрожат. lamps — насколько горят фонари; lights — источники у экрана; windows — свет окон на мостовую (x, y, сила).
   */
  drawReflections(
    ctx: CanvasRenderingContext2D,
    v: View,
    w: WeatherState,
    lamps: number,
    now: number,
    lights: readonly Light[],
    windows: ((fn: (x: number, y: number, power: number) => void) => void) | null,
    windowColor: readonly number[],
  ): void {
    if (!this.detail || w.wet < 0.05 || lamps <= 0.05) return;
    const s = v.scale;
    const F = WEATHER.reflect;
    const lift = RENDER.effects.lamp.lift;
    const base = w.wet * lamps;
    ctx.globalCompositeOperation = 'lighter';
    const prev = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = true;
    for (const L of lights) {
      if (!L.glow || !L.night || L.off?.broken) continue;
      const by = L.glow.y + lift;
      const cy = by + lift * 0.5;
      if (this.maskAt(L.glow.x, cy) !== WET_GROUND) continue;
      const x = (L.glow.x - v.left) * s;
      const y = (cy - v.top) * s;
      const rx = F.lamp.rx * s;
      const ry = lift * F.lamp.ry * s;
      if (x < -rx || y < -ry || x > v.width + rx || y > v.height + ry) continue;
      const shim = 1 - F.shimmer * w.rain * (0.5 + 0.5 * Math.sin(now * 9 + L.seed * 2.1));
      ctx.globalAlpha = Math.min(1, base * F.lamp.power * L.power * shim);
      ctx.drawImage(this.glow(L.color), x - rx, y - ry, rx * 2, ry * 2);
    }
    if (windows) {
      const img = this.glow(windowColor);
      const rx = F.window.rx * s;
      const ry = F.window.ry * s;
      windows((wx, wy, p) => {
        const yy = wy + F.window.dy;
        if (this.maskAt(wx, yy) !== WET_GROUND) return;
        const x = (wx - v.left) * s;
        const y = (yy - v.top) * s;
        if (x < -rx || y < -ry || x > v.width + rx || y > v.height + ry) return;
        ctx.globalAlpha = Math.min(1, base * F.window.power * p);
        ctx.drawImage(img, x - rx, y - ry, rx * 2, ry * 2);
      });
    }
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = prev;
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Вспышка молнии поверх всего (до интерфейса): весь экран на миг светлее. */
  drawFlash(ctx: CanvasRenderingContext2D, v: View, w: WeatherState): void {
    if (w.flash <= 0.01) return;
    const L = WEATHER.lightning;
    ctx.globalAlpha = w.flash * L.overlay;
    ctx.fillStyle = L.color;
    ctx.fillRect(0, 0, v.width, v.height);
    ctx.globalAlpha = 1;
  }
}
