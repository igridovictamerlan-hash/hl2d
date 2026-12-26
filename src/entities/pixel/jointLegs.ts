/**
 * Ноги с суставами (docs/rendering.md «Боевые позы»): поза задана ступнями и тазом в боковой плоскости (config/stance.ts), колено
 * сгибается само; одна поза рисуется на все восемь сторон — в профиль, вполоборота, к нам и от нас.
 */
import { PIXEL } from '../../config/pixelPawns';
import { STANCE, type FootPose, type LegsPose } from '../../config/stance';
import { Grid, shade, part, type Pattern } from './grid';
import type { PixelSpec } from './pixelSpec';

/** Шаги с суставами: вприсядку, волоча раненого, в наручниках (STANCE с тем же именем). */
export type JointStep = 'sneak' | 'haul' | 'led';
export type JointLegs = JointStep | 'crouch' | 'squat' | 'kneel' | 'guard' | 'lunge' | 'brace' | 'reel' | 'leap' | 'dive' | 'kick';
const KINDS: ReadonlySet<string> = new Set<JointLegs>(['crouch', 'squat', 'kneel', 'sneak', 'guard', 'lunge', 'brace', 'reel', 'leap', 'dive', 'kick', 'haul', 'led']);
export const isJoint = (legs: string): legs is JointLegs => KINDS.has(legs);
export const isStep = (legs: string): legs is JointStep => legs === 'sneak' || legs === 'haul' || legs === 'led';

const L = STANCE.leg;
const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
const mixed = (a: number, b: number, k: number): number => a + (b - a) * k;

/** Ступня в шаге вприсядку (как footAt у шага): вперёд по земле под тазом, потом перенос с подъёмом. */
function sneakFoot(t: number, S: (typeof STANCE)[JointStep]): FootPose {
  const q = ((t % 1) + 1) % 1;
  if (q < S.stance) {
    const u = q / S.stance;
    return { f: S.reach * (1 - 2 * u), pitch: u > 0.8 ? -1 : 0 };
  }
  const u = (q - S.stance) / (1 - S.stance);
  return { f: S.reach * (-1 + 2 * u * u * (3 - 2 * u)), lift: S.lift * Math.sin(Math.PI * u), pitch: u < 0.5 ? -1 : 0 };
}

/** Опускается: от стойки к позе p на долю k; колено на землю встаёт к концу. */
function lowered(p: LegsPose, k: number): LegsPose {
  const go = (q: FootPose, from: number): FootPose => ({
    f: mixed(from, q.f, k),
    lift: mixed(0, q.lift ?? 0, k),
    pitch: k < 0.3 ? 0 : q.pitch === -2 && k < 0.8 ? -1 : q.pitch,
    knee: q.knee && k >= 0.7 ? [q.knee[0], q.knee[1] + (1 - k) * 5] : undefined,
  });
  return { drop: Math.round(p.drop * k), hunch: Math.round(p.hunch * Math.min(1, k * 1.4)), near: go(p.near, 0), far: go(p.far, 0), wide: (p.wide ?? 0) * k };
}

const memo = new Map<string, LegsPose>();
/** Поза ног вида legs, кадр frame. */
export function legsPose(legs: JointLegs, frame: number): LegsPose {
  const key = `${legs}${frame}`;
  let p = memo.get(key);
  if (p) return p;
  if (legs === 'haul' && frame >= STANCE.haul.frames) p = STANCE.haul.still;
  else if (isStep(legs)) {
    const S = STANCE[legs];
    const t = (frame + 0.5) / S.frames - 0.25;
    p = { drop: S.drop, hunch: S.hunch, near: sneakFoot(t, S), far: sneakFoot(t + 0.5, S), wide: S.wide };
  } else if (legs === 'crouch' || legs === 'squat' || legs === 'kneel') {
    const full = STANCE.poses[legs][0];
    p = frame === 0 || frame === 4 ? full : frame === 5 ? { ...full, drop: full.drop + 1 } : lowered(full, frame / 4);
  } else {
    const list = STANCE.poses[legs];
    p = list[Math.min(frame, list.length - 1)];
  }
  memo.set(key, p);
  return p;
}

type Pt = [number, number];
/** Колено: f вперёд и y вниз; таз (0, hy), щиколотка (af, ay) — нога сгибается вперёд. */
function kneeOf(hy: number, af: number, ay: number): Pt {
  const dy = ay - hy;
  const d = Math.max(0.5, Math.hypot(af, dy));
  const a = (d * d + L.thigh * L.thigh - L.shin * L.shin) / (2 * d);
  const h = Math.sqrt(Math.max(0, L.thigh * L.thigh - a * a));
  const m = Math.min(1, a / d);
  return [af * m + (dy / d) * h, hy + dy * m - (af / d) * h];
}

/** Одежда и щитки ноги: по доле длины (j 0–9) и поперёк (i 0–3, 3 — спереди) — как у шага сбоку. */
export interface LegCloth {
  side: (j: number, i: number, far: boolean) => string | null;
  front: (g: Grid, x: number, knee: number, bottom: number, back: boolean) => void;
  boot: (g: Grid, x: number, y: number, pitch: number, toe: number, c: string) => void;
  pat?: Pattern;
}

/** Нога по суставам: бедро H–K и голень K–A полосой толщиной 2r; кромки — свет слева и сверху, тень справа. */
function bone(g: Grid, sp: PixelSpec, cloth: LegCloth, H: Pt, K: Pt, A: Pt, toe: number, k: number, far: boolean, side: boolean): void {
  const r = L.r;
  const x0 = Math.floor(Math.min(H[0], K[0], A[0]) - r);
  const x1 = Math.ceil(Math.max(H[0], K[0], A[0]) + r);
  const y0 = Math.floor(Math.min(H[1], K[1], A[1]) - r);
  const y1 = Math.min(PIXEL.ground - 1, Math.ceil(Math.max(H[1], K[1], A[1]) + r));
  const w = x1 - x0 + 1;
  const mask = new Int16Array(w * (y1 - y0 + 1)).fill(-1);
  const seg = (P: Pt, Q: Pt, x: number, y: number): [number, number, number] => {
    const dx = Q[0] - P[0];
    const dy = Q[1] - P[1];
    const l = Math.max(0.01, Math.hypot(dx, dy));
    const t = clamp(((x - P[0]) * dx + (y - P[1]) * dy) / (l * l), 0, 1);
    const ox = x - P[0] - dx * t;
    const oy = y - P[1] - dy * t;
    return [Math.hypot(ox, oy), t, ((ox * dy - oy * dx) / l) * toe];
  };
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const a = seg(H, K, x + 0.5, y + 0.5);
    const b = seg(K, A, x + 0.5, y + 0.5);
    const s = a[0] <= b[0] ? a : b;
    if (s[0] > r - 0.05) continue;
    const j = clamp(Math.round((s === a ? s[1] : 1 + s[1]) * 4.5), 0, 9);
    mask[(y - y0) * w + x - x0] = j * 4 + clamp(Math.round(s[2] + 1.5), 0, 3);
  }
  const at = (x: number, y: number): boolean => x >= x0 && x <= x1 && y >= y0 && y <= y1 && mask[(y - y0) * w + x - x0] >= 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const v = mask[(y - y0) * w + x - x0];
    if (v < 0) continue;
    const j = v >> 2;
    const i = v & 3;
    const base = (side ? cloth.side(j, i, far) : null) ?? cloth.pat?.(8 + i, 21 + j) ?? sp.pants;
    const e = (at(x - 1, y) ? 0 : 0.12) + (at(x + 1, y) ? 0 : -0.2) + (at(x, y - 1) ? 0 : 0.08);
    g.set(x, y, shade(base, Math.round((k + e) * 100) / 100));
  }
}

/** Ноги позы p: dir — сбоку, к нам или от нас, turn — вполоборота. */
export function paintJoint(g: Grid, sp: PixelSpec, cloth: LegCloth, p: LegsPose, dir: 'E' | 'S' | 'N', turn: number): void {
  const back = dir === 'N';
  const hy = 22 + p.drop;
  const wide = p.wide ?? 0;
  // Со спины вполоборота впереди — ближняя нога: иначе ступни скрестились бы.
  const pair = back && turn ? [p.near, p.far] : [p.far, p.near];
  const legs = pair.map((q, n) => {
    const far = n === 0;
    const ay = PIXEL.ground - 3 - (q.lift ?? 0);
    // На колене — голень по земле, ступня на пальцах.
    const K: Pt = q.knee ? [q.knee[0], PIXEL.ground - q.knee[1]] : kneeOf(hy, q.f, ay);
    return { q, far, K, A: [q.f, q.pitch === -2 ? PIXEL.ground - 2 : ay] as Pt };
  });
  const side = dir === 'E';
  if (!side && !turn) legs.sort((a, b) => (back ? b.q.f - a.q.f : a.q.f - b.q.f));
  for (const { q, far, K, A } of legs) {
    const pitch = q.pitch ?? 0;
    if (side || turn) {
      const toe = side ? 1 : turn;
      const nearLeft = back !== turn > 0;
      const cx = side ? (far ? 13 : 12) : far === nearLeft ? 13 : 11;
      const out = side ? 0 : (cx > 12 ? 1 : -1) * wide * 0.4;
      const fx = side ? 1 : turn * L.diag;
      const fy = side ? 0 : (back ? -1 : 1) * L.diagDepth;
      const up = !side && far ? 1 : 0;
      const pt = (v: Pt, o: number): Pt => [cx + v[0] * fx + out * o, v[1] + v[0] * fy - up];
      const a = pt(A, 0.8);
      const k = far ? PIXEL.shade.far : 0;
      bone(g, sp, cloth, [cx, hy], pt(K, 1), a, toe, k, far, true);
      const bx = Math.round(a[0] - 2);
      const by = Math.min(PIXEL.ground - 3, Math.round(a[1]));
      cloth.boot(g, pitch === -2 ? bx + (toe > 0 ? -1 : 1) : bx, pitch < 0 ? by - (pitch === -2 ? 1 : by >= PIXEL.ground - 3 ? 1 : 0) : by, pitch, toe, shade(sp.boots, k));
      continue;
    }
    // К нам и от нас: вынесенная к нам ступня ниже, колено врозь.
    const right = far === back;
    const cx = right ? 10 : 14;
    const out = (right ? -1 : 1) * wide;
    const z = (back ? -1 : 1) * L.depth;
    const pt = (v: Pt, o: number): Pt => [cx + out * o, v[1] + v[0] * z];
    const a = pt(A, 0.7);
    const kn = pt(K, 1);
    const away = back ? q.f : -q.f;
    const k = Math.round(clamp(away * 0.022, 0, 0.16) * -100) / 100;
    bone(g, sp, cloth, [cx, hy], kn, a, right ? -1 : 1, k, false, false);
    const kneel = pitch === -2;
    const ax = Math.round(a[0]);
    const ay = Math.min(PIXEL.ground - 3, Math.round(a[1]));
    const ky = Math.round(kn[1]) - 1;
    if (ay - ky >= 2) cloth.front(g, Math.round(kn[0]) - 2, Math.max(ky, hy + 1), ay - 1, back);
    // Ступня за коленом к нам не видна; от нас — подошва.
    if (kneel && !back) continue;
    const heel = pitch < 0;
    part(g, right ? ax - 3 : ax - 2, ay, 5, heel && !back ? 2 : 3, heel && back ? shade(sp.boots, -0.3) : shade(sp.boots, k), true);
  }
}
