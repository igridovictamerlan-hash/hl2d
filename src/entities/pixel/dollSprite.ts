/**
 * Тело, что падает по суставам (entities/ragdoll.ts), — картинкой (docs/rendering.md «Тела»): пиксельная пешка
 * разобрана на голову, корпус, плечи, предплечья, бёдра и голени; каждая часть повёрнута по своему отрезку и
 * поставлена в общий холст ближайшими пикселями — без размытия, в пикселях вдвое мельче силуэта. Одно тело — одна
 * картинка: улеглось — дальше просто drawImage. Без DOM: холст рисует entities/dolls.ts.
 */
import { LruCache } from '../../core/spriteCache';
import { cpThin } from './cpGear';
import { Rng } from '../../core/rng';
import { RAGDOLL } from '../../config/ragdoll';
import { PIXEL } from '../../config/pixelPawns';
import { J } from '../ragdoll';
import type { Fall, FallZone } from '../fall';
import { Grid, outline, rgb, shade } from './grid';
import { bbox } from './pixelSprites';
import type { PixelSpec } from './pixelSpec';
import { ARM_A, ARM_B, faceSpots, paintArmE, paintArmsSN, paintBack, paintCaps, paintLegE, paintLegs, paintUpper, type BodyDir } from './pixelBody';

const SS = RAGDOLL.sprite.sharp;
/** Сторона холста тела, точек. */
export const DOLL_SIZE = RAGDOLL.sprite.half * 2 * SS;
const STILL = { legs: 'stand' as const, frame: 0 };

/** Часть тела: пиксели силуэта и контур, сустав (откуда растёт) и длина до следующего. */
interface Part {
  w: number;
  h: number;
  x0: number;
  y0: number;
  fill: Uint32Array;
  line: Uint32Array;
  /** Сустав в координатах силуэта и длина до следующего (0 — концевая: голова). */
  px: number;
  py: number;
  len: number;
}
/** Части пешки (без накидки — null): A — левые на рисунке, B — правые. */
export interface DollParts {
  cape: Part | null;
  torso: Part;
  head: Part;
  armA: Part;
  foreA: Part;
  armB: Part;
  foreB: Part;
  legA: Part;
  shinA: Part;
  legB: Part;
  shinB: Part;
  /** Плечи и бёдра относительно оси корпуса: сдвиг вбок и вниз от шеи, пиксели силуэта. */
  joint: { shoulderA: [number, number]; shoulderB: [number, number]; hipA: [number, number]; hipB: [number, number] };
  profile: boolean;
}

/** Строки силуэта: до neck — голова, рука делится на elbow, нога — на knee; таз — hip. */
const CUT = { neck: 13, elbow: 19, knee: 27, hip: 22 };

const abgr = (c: string): number => {
  const [r, g, b] = rgb(c);
  return ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
};

/** Пиксели сетки, прошедшие отбор. */
function pick(g: Grid, keep: (x: number, y: number) => boolean): Grid {
  return g.map((c, x, y) => (keep(x - g.ox, y - g.oy) ? c : null));
}

/** thin — тонкие линии без контура (антенны): [x, y, цвет]. */
function partOf(g: Grid, px: number, py: number, len: number, thin: readonly [number, number, string][] = []): Part {
  const full = outline(g);
  for (const [x, y, c] of thin) if (!g.get(x, y)) full.set(x, y, c);
  const b = bbox(full) ?? [0, 0, 0, 0];
  const w = b[2] - b[0] + 1;
  const h = b[3] - b[1] + 1;
  const fill = new Uint32Array(w * h);
  const line = new Uint32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y + b[1]) * g.w + x + b[0];
      const c = g.c[i];
      const o = full.c[i];
      if (c) fill[y * w + x] = abgr(c);
      else if (o) line[y * w + x] = abgr(o);
    }
  }
  return { w, h, x0: b[0] - g.ox, y0: b[1] - g.oy, fill, line, px, py, len };
}

function build(sp: PixelSpec, dir: Fall['dir']): DollParts {
  const west = dir === 'W';
  const bd: BodyDir = west ? 'E' : dir;
  const profile = bd === 'E';
  // Запад — восток, отражённый по оси силуэта: пиксель x → 2·cx − x, точка x → 2·cx + 1 − x.
  const turn = (g: Grid) => (west ? g.mirror() : g);
  const fx = (x: number) => (west ? 2 * PIXEL.cx + 1 - x : x);
  const upper = paintUpper(sp, bd);
  // Глаза закрыты.
  const spots = faceSpots(sp, bd);
  if (spots) for (const [x, y] of spots.eyes) upper.set(x, y, shade(sp.skin, -0.35));
  const limb = (g: Grid, at: number, from: number, cut: number, end: number): [Part, Part] => [
    partOf(turn(pick(g, (_x, y) => y < cut + 1)), fx(at), from, cut - from),
    partOf(turn(pick(g, (_x, y) => y >= cut)), fx(at), cut, end - cut),
  ];
  let arms: [Part, Part, Part, Part];
  let legs: [Part, Part, Part, Part];
  if (profile) {
    const near = paintArmE(sp, STILL, false);
    const caps = paintCaps(sp, 'E');
    if (caps) near.paste(caps);
    arms = [...limb(near, 12.5, 14.5, CUT.elbow, 25), ...limb(paintArmE(sp, STILL, true), 12.5, 14.5, CUT.elbow, 25)];
    legs = [...limb(paintLegE(sp, false), 12, 21.5, CUT.knee, 32.5), ...limb(paintLegE(sp, true), 13, 21.5, CUT.knee, 32.5)];
  } else {
    const d = bd as 'S' | 'N';
    const both = paintLegs(sp, d, STILL);
    arms = [...limb(paintArmsSN(sp, d, STILL, ARM_A), 6, 14.5, CUT.elbow, 25), ...limb(paintArmsSN(sp, d, STILL, ARM_B), 18, 14.5, CUT.elbow, 25)];
    legs = [...limb(pick(both, (x) => x < 12), 10, 21.5, CUT.knee, 32.5), ...limb(pick(both, (x) => x >= 12), 14, 21.5, CUT.knee, 32.5)];
  }
  const cx = fx(12);
  const back = paintBack(sp, bd);
  const at = (x: number, y: number): [number, number] => [fx(x) - cx, y - CUT.neck];
  const thin = (part: 'head' | 'torso') => cpThin(sp, bd, part).map(([x, y, c]): [number, number, string] => [west ? 2 * PIXEL.cx - x : x, y, c]);
  return {
    cape: back ? partOf(turn(back), cx, CUT.neck, CUT.hip - CUT.neck) : null,
    torso: partOf(turn(pick(upper, (_x, y) => y >= CUT.neck)), cx, CUT.neck, CUT.hip - CUT.neck, thin('torso')),
    head: partOf(turn(pick(upper, (_x, y) => y < CUT.neck)), cx, CUT.neck, 0, thin('head')),
    armA: arms[0], foreA: arms[1], armB: arms[2], foreB: arms[3],
    legA: legs[0], shinA: legs[1], legB: legs[2], shinB: legs[3],
    joint: profile
      ? { shoulderA: at(12.5, 15), shoulderB: at(12.5, 15), hipA: at(12, 21.5), hipB: at(13, 21.5) }
      : { shoulderA: at(6, 14.8), shoulderB: at(18, 14.8), hipA: at(10, 21.5), hipB: at(14, 21.5) },
    profile,
  };
}

const cache = new LruCache<DollParts>(RAGDOLL.sprite.parts);
export function dollParts(sp: PixelSpec, dir: Fall['dir']): DollParts {
  const key = `${sp.key}|${dir}`;
  let p = cache.get(key);
  if (!p) {
    p = build(sp, dir);
    cache.set(key, p);
  }
  return p;
}

// ——— Кровь на одежде ———
/** Пятно у раны: на какой части и какие её пиксели (значение — с какой ступени видно, 0 — чисто). */
export interface Stain {
  part: keyof Omit<DollParts, 'joint' | 'profile' | 'cape'>;
  mask: Uint8Array;
}
/** Где на части пятно (координаты силуэта) по зоне попадания; сбоку руки и ноги — у своей оси. */
function spotsOf(zone: FallZone, r: Rng, profile: boolean): { part: Stain['part']; x: number; y: number; n: number }[] {
  const P = RAGDOLL.stain.pixels;
  const side = r.chance(0.5);
  const x = (a: number, b: number) => (profile ? 12.5 : side ? a : b);
  switch (zone) {
    case 'head': return [{ part: 'head', x: r.range(10, 14), y: r.range(4, 8), n: P * 0.7 }, { part: 'torso', x: 12, y: 14, n: P * 0.35 }];
    case 'arm': return [{ part: side ? 'armA' : 'armB', x: x(6, 18), y: 17, n: P * 0.5 }];
    case 'leg': return [{ part: side ? 'legA' : 'legB', x: x(10, 14), y: 24, n: P * 0.6 }];
    case 'blast': return [
      { part: 'torso', x: r.range(9, 15), y: r.range(15, 20), n: P },
      { part: 'legA', x: x(10, 10), y: 24, n: P * 0.4 },
      { part: 'armB', x: x(18, 18), y: 17, n: P * 0.4 },
      { part: 'head', x: 12, y: 8, n: P * 0.3 },
    ];
    default: return [{ part: 'torso', x: r.range(9, 15), y: r.range(15, 20), n: P }];
  }
}

/** Кровь на теле: расползается от раны по одежде (только по закрашенным пикселям части). */
export function stainsOf(p: DollParts, fall: Fall): Stain[] {
  const r = new Rng(fall.seed ^ 0xb100d);
  const out: Stain[] = [];
  for (const s of spotsOf(fall.zone, r, p.profile)) {
    const part = p[s.part];
    const mask = new Uint8Array(part.w * part.h);
    const grown: number[] = [];
    const add = (x: number, y: number): boolean => {
      if (x < 0 || y < 0 || x >= part.w || y >= part.h) return false;
      const i = y * part.w + x;
      if (!part.fill[i] || mask[i]) return false;
      const k = grown.length / s.n;
      mask[i] = k < 0.2 ? 1 : k < 0.5 ? 2 : k < 0.8 ? 3 : 4;
      grown.push(i);
      return true;
    };
    const cx = Math.max(0, Math.min(part.w - 1, Math.round(s.x - part.x0)));
    const cy = Math.max(0, Math.min(part.h - 1, Math.round(s.y - part.y0)));
    if (!add(cx, cy)) for (let i = 0; i < part.fill.length; i++) if (part.fill[i] && add(i % part.w, Math.floor(i / part.w))) break;
    for (let t = 0; t < 400 && grown.length && grown.length < s.n; t++) {
      const i = grown[Math.floor(r.next() * grown.length)];
      const d = r.int(0, 3);
      add((i % part.w) + (d === 0 ? 1 : d === 1 ? -1 : 0), Math.floor(i / part.w) + (d === 2 ? 1 : d === 3 ? -1 : 0));
    }
    out.push({ part: s.part, mask });
  }
  return out;
}
const BLOOD = abgr(RAGDOLL.stain.color);
const BLOOD_DARK = abgr(RAGDOLL.stain.dark);

// ——— Сборка ———
/** Куда нарисовано тело: рамка занятых точек холста и где на холсте место гибели (точки холста). */
export const frame = { x0: 0, y0: 0, x1: -1, y1: -1, ox: 0, oy: 0 };
let dest: Uint32Array;

/**
 * Часть p: сустав в точке (jx, jy) холста, ось вниз — по единичному (dx, dy), сжата вдоль оси в st (ракурс).
 * src — заливка или контур; mask — кровь (видна до ступени stage).
 */
function put(p: Part, src: Uint32Array, jx: number, jy: number, dx: number, dy: number, st: number, mask: Uint8Array | null, stage: number): void {
  // Углы части — рамка на холсте.
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let c = 0; c < 4; c++) {
    const u = ((c & 1 ? p.x0 + p.w : p.x0) - p.px) * SS;
    const v = ((c & 2 ? p.y0 + p.h : p.y0) - p.py) * SS * st;
    const x = jx + u * dy + v * dx;
    const y = jy - u * dx + v * dy;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  const ax = Math.max(0, Math.floor(x0));
  const ay = Math.max(0, Math.floor(y0));
  const bx = Math.min(DOLL_SIZE - 1, Math.ceil(x1));
  const by = Math.min(DOLL_SIZE - 1, Math.ceil(y1));
  const { w, h } = p;
  const ux = dy / SS;
  const uy = -dx / SS;
  const vx = dx / SS / st;
  const vy = dy / SS / st;
  for (let y = ay; y <= by; y++) {
    const ry = y + 0.5 - jy;
    const rx = ax + 0.5 - jx;
    let u = rx * ux + ry * uy + p.px - p.x0;
    let v = rx * vx + ry * vy + p.py - p.y0;
    for (let x = ax; x <= bx; x++, u += ux, v += vx) {
      if (u < 0 || v < 0 || u >= w || v >= h) continue;
      const i = (v | 0) * w + (u | 0);
      let c = src[i];
      if (!c) continue;
      if (mask && mask[i] && mask[i] <= stage) c = mask[i] <= 2 ? BLOOD_DARK : BLOOD;
      dest[y * DOLL_SIZE + x] = c;
      if (x < frame.x0) frame.x0 = x;
      if (x > frame.x1) frame.x1 = x;
      if (y < frame.y0) frame.y0 = y;
      if (y > frame.y1) frame.y1 = y;
    }
  }
}

/** Отрезок части на холсте: сустав, направление, сжатие. */
interface Pose { x: number; y: number; dx: number; dy: number; st: number }
const pose = (): Pose => ({ x: 0, y: 0, dx: 0, dy: 1, st: 1 });
const P = { torso: pose(), head: pose(), armA: pose(), foreA: pose(), armB: pose(), foreB: pose(), legA: pose(), shinA: pose(), legB: pose(), shinB: pose() };

/** Поставить отрезок из (x, y) к точке (tx, ty): направление — туда, длина — в ракурсе не короче min доли. */
function aim(q: Pose, x: number, y: number, tx: number, ty: number, len: number, min: number): void {
  const dx = tx - x;
  const dy = ty - y;
  const d = Math.hypot(dx, dy);
  q.x = x;
  q.y = y;
  if (d > 1e-3) {
    q.dx = dx / d;
    q.dy = dy / d;
  }
  q.st = Math.max(min, Math.min(1, d / (len * SS)));
}

/**
 * Собрать тело в холст buf (DOLL_SIZE × DOLL_SIZE, цвета ABGR): at — точки тела на экране, px мира от места гибели
 * (Doll.project); stage — ступень крови на одежде. Рамка и место гибели на холсте — в frame.
 */
export function composeDoll(buf: Uint32Array, p: DollParts, fall: Fall, at: Float64Array, stains: readonly Stain[], stage: number): void {
  dest = buf;
  buf.fill(0);
  frame.x0 = frame.y0 = DOLL_SIZE;
  frame.x1 = frame.y1 = -1;
  const k = SS / (PIXEL.unit * fall.size);
  const gx = (i: number) => at[i * 2] * k;
  const gy = (i: number) => at[i * 2 + 1] * k;
  // Холст — вокруг корпуса, сдвиг — целыми точками.
  const ox = (frame.ox = Math.round(DOLL_SIZE / 2 - (gx(J.neck) + gx(J.hip)) / 2));
  const oy = (frame.oy = Math.round(DOLL_SIZE / 2 - (gy(J.neck) + gy(J.hip)) / 2));
  const T = P.torso;
  aim(T, ox + gx(J.neck), oy + gy(J.neck), ox + gx(J.hip), oy + gy(J.hip), p.torso.len, 0.8);
  // Голова — по своему отрезку, но шея не сворачивается круче ~50° от корпуса.
  const H = P.head;
  aim(H, T.x, T.y, 2 * T.x - (ox + gx(J.head)), 2 * T.y - (oy + gy(J.head)), 5, 1);
  const cos = H.dx * T.dx + H.dy * T.dy;
  const sin = T.dx * H.dy - T.dy * H.dx;
  const a = Math.max(-0.85, Math.min(0.85, Math.atan2(sin, cos)));
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  H.dx = T.dx * ca - T.dy * sa;
  H.dy = T.dx * sa + T.dy * ca;
  H.st = 1;
  const joint = (j: [number, number]): [number, number] => {
    const u = j[0] * SS;
    const v = j[1] * SS * T.st;
    return [T.x + u * T.dy + v * T.dx, T.y - u * T.dx + v * T.dy];
  };
  const limb = (j: [number, number], first: Part, second: Part, q1: Pose, q2: Pose, mid: number, end: number) => {
    const [x, y] = joint(j);
    aim(q1, x, y, ox + gx(mid), oy + gy(mid), first.len, 0.72);
    const l = first.len * SS * q1.st;
    aim(q2, q1.x + q1.dx * l, q1.y + q1.dy * l, ox + gx(end), oy + gy(end), second.len, 0.72);
  };
  limb(p.joint.shoulderA, p.armA, p.foreA, P.armA, P.foreA, J.elbowA, J.handA);
  limb(p.joint.shoulderB, p.armB, p.foreB, P.armB, P.foreB, J.elbowB, J.handB);
  limb(p.joint.hipA, p.legA, p.shinA, P.legA, P.shinA, J.kneeA, J.footA);
  limb(p.joint.hipB, p.legB, p.shinB, P.legB, P.shinB, J.kneeB, J.footB);
  const maskOf = (part: Stain['part']): Uint8Array | null => {
    for (const s of stains) if (s.part === part) return s.mask;
    return null;
  };
  type Key = keyof typeof P;
  // Сперва контур всей конечности, потом заливка — без линии поперёк сустава.
  const group = (a1: Key, b1: Key) => {
    for (const q of [a1, b1]) put(p[q], p[q].line, P[q].x, P[q].y, P[q].dx, P[q].dy, P[q].st, null, 0);
    for (const q of [a1, b1]) put(p[q], p[q].fill, P[q].x, P[q].y, P[q].dx, P[q].dy, P[q].st, maskOf(q), stage);
  };
  if (p.cape) {
    put(p.cape, p.cape.line, T.x, T.y, T.dx, T.dy, T.st, null, 0);
    put(p.cape, p.cape.fill, T.x, T.y, T.dx, T.dy, T.st, null, 0);
  }
  // Сбоку ближние рука и нога — поверх; спереди и сзади одна рука ложится на корпус, другая под него (по seed).
  const top = p.profile ? 1 : fall.seed & 3;
  group('armB', 'foreB');
  group('legB', 'shinB');
  group('legA', 'shinA');
  if (top === 0) group('armA', 'foreA');
  group('torso', 'head');
  if (top !== 0) group('armA', 'foreA');
}
