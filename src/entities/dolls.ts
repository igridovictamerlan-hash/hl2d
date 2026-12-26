/**
 * Тела на экране (docs/rendering.md «Тела»): у каждого падения (entities/fall) — свой регдолл и картинка. Пока тело
 * падает, картинка собирается заново каждый кадр (~0,1 мс), улеглось — готовый холст одним drawImage. Рисует убитых
 * (EffectsRenderer), тяжелораненых и нокаутированных (EntityRenderer), меловой контур по позе тела (SceneView) и ствол,
 * что вылетел из рук. Старый стиль пешек — вся фигура поворачивается по корпусу регдолла.
 */
import type { FactionId } from '../config/factions';
import type { ProfessionId } from '../config/professions';
import { PAWN, bodySizeOf } from '../config/pawns';
import { PIXEL } from '../config/pixelPawns';
import { RAGDOLL } from '../config/ragdoll';
import type { WeaponId } from '../config/items';
import type { GameMap } from '../world/GameMap';
import { drawPawnCached } from './PawnCache';
import { lookSeed, type PawnLook } from './PawnRenderer';
import type { Fall } from './fall';
import type { Tug } from './haul';
import { drawGun } from './pixel/pixelWeapons';
import { isPixelStyle } from './pixel/pawnStyle';
import { pixelSpecOf } from './pixel/pixelSpec';
import { DOLL_SIZE, composeDoll, dollParts, frame, stainsOf, type DollParts, type Stain } from './pixel/dollSprite';
import { DOLL_POINTS, Doll, J } from './ragdoll';

interface View {
  doll: Doll;
  /** Точки на экране, px мира от места гибели. */
  at: Float64Array;
  /** Поза сменилась после последней картинки; ещё жив (шевелится). */
  dirty: boolean;
  alive: boolean;
  /** Чья внешность в картинке (PixelSpec.key) и какая ступень крови на одежде. */
  key: string;
  stage: number;
  /** Когда картинка собрана, время боя. */
  drawn: number;
  parts: DollParts | null;
  stains: Stain[];
  /** Картинка: пока движется — по рамке с запасом (big), улеглось — ровно по рамке. x0, y0 — её угол от места гибели, точки холста. */
  cv: HTMLCanvasElement | null;
  big: boolean;
  x0: number;
  y0: number;
  w: number;
  h: number;
  /** Меловой контур (холст и угол, как у картинки). */
  chalk: { cv: HTMLCanvasElement; x0: number; y0: number } | null;
}

const views = new WeakMap<Fall, View>();
/** Холсты падающих тел — переиспользуются. */
const pool: HTMLCanvasElement[] = [];
let image: ImageData | null = null;
/** Сколько картинок собрано в этом кадре (время боя drawnAt). */
let drawn = 0;
let drawnAt = NaN;
let pixels: Uint32Array | null = null;

function viewOf(fall: Fall, wx: number, wy: number, map: GameMap | null): View {
  let v = views.get(fall);
  if (v) return v;
  const ts = map?.tileSize ?? 1;
  const solid = map ? (x: number, y: number) => map.blocksShot(Math.floor(x / ts), Math.floor(y / ts)) : null;
  v = { doll: new Doll(fall, wx, wy, solid), at: new Float64Array(DOLL_POINTS * 2), dirty: true, alive: false, key: '', stage: -1, drawn: -1e9, parts: null, stains: [], cv: null, big: false, x0: 0, y0: 0, w: 0, h: 0, chalk: null };
  v.doll.project(v.at);
  views.set(fall, v);
  return v;
}

/** Досчитать тело до now. */
function step(v: View, now: number): void {
  if (!v.doll.advance(now, v.alive)) return;
  v.doll.project(v.at);
  v.dirty = true;
}

/** Ступень крови на одежде по времени после ранения. */
function stageOf(age: number): number {
  const A = RAGDOLL.stain.at;
  let n = 0;
  while (n < A.length && age >= A[n]) n++;
  return n;
}

/** Собрать картинку тела заново. */
function render(v: View, look: PawnLook, stage: number): void {
  const sp = pixelSpecOf(look);
  if (v.key !== sp.key || !v.parts) {
    v.key = sp.key;
    v.parts = dollParts(sp, v.doll.fall.dir);
    v.stains = stainsOf(v.parts, v.doll.fall);
  }
  v.stage = stage;
  v.dirty = false;
  if (!image || !pixels) {
    image = new ImageData(DOLL_SIZE, DOLL_SIZE);
    pixels = new Uint32Array(image.data.buffer);
  }
  composeDoll(pixels, v.parts, v.doll.fall, v.at, v.stains, stage);
  if (frame.x1 < frame.x0) return;
  const w = frame.x1 - frame.x0 + 1;
  const h = frame.y1 - frame.y0 + 1;
  if (v.doll.moving) {
    // Холст — по телу, с округлением: меньше везти видеокарте, а размер почти не меняется. Вокруг тела в image пусто, поэтому
    // кусок целиком затирает прошлую картинку.
    const W = Math.min(DOLL_SIZE, Math.ceil(w / ROUND) * ROUND);
    const H = Math.min(DOLL_SIZE, Math.ceil(h / ROUND) * ROUND);
    const x = Math.min(frame.x0, DOLL_SIZE - W);
    const y = Math.min(frame.y0, DOLL_SIZE - H);
    if (!v.big || !v.cv) {
      v.cv = pool.pop() ?? newCanvas(W, H);
      v.big = true;
    }
    if (v.cv.width !== W) v.cv.width = W;
    if (v.cv.height !== H) v.cv.height = H;
    pen(v.cv).putImageData(image, -x, -y, x, y, W, H);
    v.x0 = x - frame.ox;
    v.y0 = y - frame.oy;
    v.w = W;
    v.h = H;
    return;
  }
  // Улеглось — холст по рамке, большой — обратно.
  if (v.big && v.cv && pool.length < 12) pool.push(v.cv);
  v.cv = newCanvas(w, h);
  pen(v.cv).putImageData(image, -frame.x0, -frame.y0, frame.x0, frame.y0, w, h);
  v.big = false;
  v.x0 = frame.x0 - frame.ox;
  v.y0 = frame.y0 - frame.oy;
  v.w = w;
  v.h = h;
}

/** Сторона холста падающего тела кратна этому, точек. */
const ROUND = 16;

/**
 * Кисть холста тела. Картинка собирается точками, поэтому холст — в обычной памяти (willReadFrequently): холст крупнее 128 × 128 браузер
 * держит у видеокарты, и putImageData в него посреди кадра ждёт её — десяток падающих тел останавливал бой на 40–60 мс.
 */
function pen(cv: HTMLCanvasElement): CanvasRenderingContext2D {
  return cv.getContext('2d', { willReadFrequently: true })!;
}

function newCanvas(w: number, h: number): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  return cv;
}

/**
 * Нарисовать тело: (sx, sy) — место гибели (или сам лежащий) на экране, s — масштаб вида, (wx, wy) — оно же в мире
 * (стены), now — время боя. alive — ещё жив: шевелится. gun — ствол, что лежит рядом (null — забрали или в руках).
 */
export function drawDoll(ctx: CanvasRenderingContext2D, fall: Fall, look: PawnLook, sx: number, sy: number, s: number, wx: number, wy: number, now: number, map: GameMap | null, alive: boolean, gun: WeaponId | null, tug: Tug | null = null): void {
  const v = viewOf(fall, wx, wy, map);
  v.alive = alive;
  v.doll.haul(tug);
  step(v, now);
  // Ствол того, кого волокли, — при нём, а не там, где упал.
  if (gun && !v.doll.hauled) {
    const g = v.doll.gunAt();
    ctx.save();
    drawGun(ctx, gun, sx + g.x * s, sy + g.y * s, g.ang, g.flip, s * PIXEL.unit);
    ctx.restore();
  }
  if (!isPixelStyle()) {
    bean(ctx, v, look, sx, sy, s);
    return;
  }
  const stage = stageOf(now - fall.at);
  if (v.dirty || !v.cv || stage !== v.stage || v.key !== pixelSpecOf(look).key) {
    // Падает толпа (взрыв) — первые perFrame тел каждый кадр, остальные — не чаще gap с.
    if (now !== drawnAt) {
      drawnAt = now;
      drawn = 0;
    }
    const S = RAGDOLL.sprite;
    if (!v.cv || !v.doll.moving || drawn < S.perFrame || Math.abs(now - v.drawn) >= S.gap) {
      render(v, look, stage);
      v.drawn = now;
      drawn++;
    }
  }
  if (!v.cv) return;
  const k = (s * PIXEL.unit * fall.size) / RAGDOLL.sprite.sharp;
  const smooth = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = k < 1;
  ctx.drawImage(v.cv, 0, 0, v.w, v.h, Math.round(sx + v.x0 * k), Math.round(sy + v.y0 * k), v.w * k, v.h * k);
  ctx.imageSmoothingEnabled = smooth;
}

/** Старый стиль: вся пешка — вдоль корпуса регдолла. */
function bean(ctx: CanvasRenderingContext2D, v: View, look: PawnLook, sx: number, sy: number, s: number): void {
  const a = v.at;
  const nx = a[J.neck * 2];
  const ny = a[J.neck * 2 + 1];
  const hx = a[J.hip * 2];
  const hy = a[J.hip * 2 + 1];
  const ang = Math.atan2(hy - ny, hx - nx) - Math.PI / 2;
  ctx.save();
  ctx.translate(sx + ((nx + hx) / 2) * s, sy + ((ny + hy) / 2) * s);
  ctx.rotate(ang);
  drawPawnCached(ctx, look, 0, 1 * s, s * PAWN.scale, 'S');
  ctx.restore();
}

/** Падение тела; у тела без записи о нём (поставлено не боем) — просто лежит, на бок по имени. */
const lain = new WeakMap<object, Fall>();
export function corpseFall(c: { name: string; faction?: FactionId; profession?: ProfessionId | null; fell?: { ang: number; doll?: Fall } }): Fall {
  if (c.fell?.doll) return c.fell.doll;
  let f = lain.get(c);
  if (!f) {
    const seed = lookSeed(c.name);
    f = { at: -1e9, ang: c.fell ? c.fell.ang : seed % 2 ? 0 : Math.PI, push: 60, vx: 0, vy: 0, zone: 'torso', faint: false, dir: 'S', low: false, size: bodySizeOf(c.faction ?? 'citizen', c.profession ?? null), seed, weapon: null, jolts: [] };
    lain.set(c, f);
  }
  return f;
}

/** Волокуша под телом: где её держали в последний раз (null — не возили). */
export const litterOf = (fall: Fall): Tug | null => views.get(fall)?.doll.lastTug ?? null;

/** Где лежит корпус, px мира от места гибели (лужа, простыня, метка вещей); голова — head. */
const spot = { x: 0, y: 0, headX: 0, headY: 0, side: 1 };
export function dollSpot(fall: Fall, wx: number, wy: number, now: number, map: GameMap | null): typeof spot {
  const v = viewOf(fall, wx, wy, map);
  step(v, now);
  const a = v.at;
  spot.x = (a[J.neck * 2] + a[J.hip * 2]) / 2;
  spot.y = (a[J.neck * 2 + 1] + a[J.hip * 2 + 1]) / 2;
  spot.headX = a[J.head * 2];
  spot.headY = a[J.head * 2 + 1];
  spot.side = a[J.neck * 2] >= a[J.hip * 2] ? 1 : -1;
  return spot;
}

/**
 * Меловой контур по позе тела: белая линия вокруг лежащего с зазором (точки холста). look — чья внешность, если тело
 * ещё не рисовали.
 */
export function drawChalk(ctx: CanvasRenderingContext2D, fall: Fall, look: PawnLook, sx: number, sy: number, s: number, wx: number, wy: number, now: number, map: GameMap | null, color: string, alpha: number): void {
  const v = viewOf(fall, wx, wy, map);
  if (!v.chalk) {
    step(v, now);
    if (v.dirty || !v.cv || v.big) render(v, look, stageOf(now - fall.at));
    if (!v.cv || v.doll.moving) return;
    v.chalk = outlineOf(v, color);
  }
  const k = (s * PIXEL.unit * fall.size) / RAGDOLL.sprite.sharp;
  const c = v.chalk;
  ctx.globalAlpha = alpha;
  ctx.drawImage(c.cv, Math.round(sx + c.x0 * k), Math.round(sy + c.y0 * k), c.cv.width * k, c.cv.height * k);
  ctx.globalAlpha = 1;
}

/** Линия вокруг картинки тела: точки, до которых от тела больше gap и не больше gap + width точек. */
function outlineOf(v: View, color: string): { cv: HTMLCanvasElement; x0: number; y0: number } {
  const C = RAGDOLL.chalk;
  const pad = C.gap + C.width + 1;
  // Точки тела собираем заново: читать их с холста — ждать видеокарту, рывок посреди игры.
  composeDoll(pixels!, v.parts!, v.doll.fall, v.at, v.stains, v.stage);
  const src = pixels!;
  const w = v.w + pad * 2;
  const h = v.h + pad * 2;
  const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < v.w && y < v.h && src[(y + frame.y0) * DOLL_SIZE + x + frame.x0] >>> 24 > 0;
  const cv = newCanvas(w, h);
  const g = cv.getContext('2d')!;
  g.fillStyle = color;
  const far = C.gap + C.width;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let best = Infinity;
      for (let j = -far; j <= far && best > 0; j++) for (let i = -far; i <= far; i++) if (solid(x - pad + i, y - pad + j)) best = Math.min(best, i * i + j * j);
      if (best > C.gap * C.gap && best <= far * far) g.fillRect(x, y, 1, 1);
    }
  }
  return { cv, x0: v.x0 - pad, y0: v.y0 - pad };
}
