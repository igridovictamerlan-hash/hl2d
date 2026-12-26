/**
 * Пиксельный рисовальщик пешки (без DOM) — по слоям, каждый в своей сетке: ноги по позе (стоит, шаг, бег, присел,
 * сидит), руки по бокам (машут в шаг), корпус с одеждой, формой, бронёй и головой (лицо, причёска, убор, маска),
 * накидка за спиной. Слои собирает и двигает pixelPawn: корпус и руки поднимаются в шаг и дышат плавно (на экранные
 * пиксели), ноги стоят на земле; ноги и руки одинаковой одежды — общие у разных пешек. Стороны S, E, N (W — зеркало E).
 * Руки к оружию и к делу рисует сборщик. Координаты — силуэта 24×36: центр x = 12, подошвы y = 34.
 */
import { PIXEL } from '../../config/pixelPawns';
import { STANCE } from '../../config/stance';
import type { RestLegs } from '../../config/rest';
import { Grid, line, part, shade, type Pattern } from './grid';
import type { HeadGear, PixelSpec } from './pixelSpec';
import { isJoint, legsPose, paintJoint, type JointLegs, type LegCloth } from './jointLegs';
import { cpAccessories, cpArmor, cpBack, cpCaps, cpHelmet, cpLegE, cpLegs, cpSet } from './cpGear';
import { agentHead, agentLettered, agentSuit, agentTorso, agentTurnedLetters } from './agentCoat';
import { cpBodyDetails } from './cpDetails';
import { civilApron, civilCollar, civilFace, civilGear, civilHair, civilHat, civilHivis, civilNeck, civilPants, civilScarf, civilShoe, civilSleeve, civilTorso } from './civilWear';
import { helmetLegion, helmetMich, legPlateE, legPlates, legionArmorE, legionArmorS, legionBackN, legionBehind, legionPads, tacticalArmorE, tacticalArmorS } from './pixelGear';

export type BodyDir = 'S' | 'E' | 'N';
export type Legs = 'stand' | 'walk' | 'run' | 'sit' | 'slide' | JointLegs;

/** Поза ног: стоит, шаг или бег (кадр цикла), сидит, в подкате (ногами вперёд), боевые позы (jointLegs.ts). */
export interface LegPose {
  /** Стоит вольно (config/rest.ts): вес на одной ноге, скрещены, ступнёй в стену. */
  rest?: RestLegs;
  legs: Legs;
  /** Кадр шага или бега. */
  frame: number;
  /** Вполоборота: −1 — к западу, 1 — к востоку, 0 — прямо (только S и N). */
  turn?: number;
}
/** Руки по бокам (флаги): ARM_A — левая на экране (сбоку — ближняя), ARM_B — правая (сбоку — дальняя). */
export const ARM_A = 1;
export const ARM_B = 2;

const C = PIXEL.color;
const INK = C.ink;
const GLASS = C.glass;

export function newGrid(): Grid {
  const g = new Grid(PIXEL.grid.w, PIXEL.grid.h);
  g.ox = PIXEL.grid.ox;
  g.oy = PIXEL.grid.oy;
  return g;
}

const T = PIXEL.stride;
/**
 * Доля цикла правой (сбоку — ближней) ноги: 0 — пятка коснулась земли впереди; левая — на полцикла позже. Сдвиг — чтобы
 * низшая точка подскока (pixelPawn.bodyOffset) пришлась в шаге на касание, в беге — на опору.
 */
function legPhase(pose: LegPose): number {
  const run = pose.legs === 'run';
  const n = run ? PIXEL.runFrames : PIXEL.walkFrames;
  return (pose.frame + 0.5) / n - (run ? 0.1 : 0.25);
}
/** Мах рук −1..1: вперёд — правая (противоход ногам: правая рука вперёд, когда правая нога сзади); стоит — 0. */
function armSwing(pose: LegPose): number {
  // Вприсядку руки ходят коротко, в рывке — вразлёт.
  if (pose.legs === 'sneak') return -Math.cos(2 * Math.PI * ((pose.frame + 0.5) / STANCE.sneak.frames - 0.25)) * 0.55;
  if (pose.legs === 'leap') return [1, -1, -0.4, 0, 0.5, -0.6, 0][pose.frame] ?? 0;
  if (pose.legs !== 'walk' && pose.legs !== 'run') return 0;
  return -Math.cos(2 * Math.PI * legPhase(pose));
}

/** Ступня в цикле: вынос f −1..1 (вперёд +), подъём и сгиб колена (пиксели), носок: 1 — вверх, −1 — вниз, 0 — ровно. */
interface Foot { f: number; lift: number; knee: number; pitch: number }
export function footAt(t: number, run: boolean): Foot {
  const W = run ? T.run : T.walk;
  const q = ((t % 1) + 1) % 1;
  if (q < W.stance) {
    // На земле: от пятки впереди до носка позади; под весом колено чуть согнуто.
    const u = q / W.stance;
    return { f: 1 - 2 * u, lift: 0, knee: W.knee * 0.35 * Math.sin(Math.PI * u), pitch: u < 0.14 ? 1 : u > 0.74 ? -1 : 0 };
  }
  // В переносе: голень подбирается назад-вверх, колено вперёд, перед касанием нога выпрямляется.
  const u = (q - W.stance) / (1 - W.stance);
  return {
    f: -1 + 2 * u * u * (3 - 2 * u),
    lift: W.lift * Math.sin(Math.PI * Math.pow(u, 0.8)),
    knee: W.knee * Math.sin(Math.PI * Math.pow(u, 1.15)),
    pitch: u < 0.55 ? -1 : u > 0.86 ? 1 : 0,
  };
}

/** Ботинок сбоку носком вправо: ровно, на носке (пятка поднята), на пятке. */
const BOOT: Record<string, readonly string[]> = {
  '0': ['XXXX..', 'XXXXX.', 'XXXXXX'],
  '-1': ['XXXX..', 'XXXXX.', '.XXXXX', '...XXX'],
  '1': ['XXXXXX', 'XXXXX.', '.XXX..'],
  // На пальцах, пятка вверх (стоит на колене).
  '-2': ['.XXX..', '.XXXX.', '..XXX.', '..XXXX'],
};
function boot(g: Grid, x: number, y: number, pitch: number, toe: number, c: string): void {
  const rows = BOOT[String(pitch)];
  rows.forEach((r, j) => {
    for (let i = 0; i < r.length; i++) {
      if (r[i] !== 'X') continue;
      const px = toe > 0 ? x + i : x + 3 - i;
      const lit = toe > 0 ? r[i - 1] !== 'X' : r[i + 1] !== 'X';
      const dark = toe > 0 ? r[i + 1] !== 'X' : r[i - 1] !== 'X';
      const k = (lit ? 0.14 : 0) + (dark ? -0.2 : 0) + (j === rows.length - 1 ? -0.16 : 0);
      g.set(px, y + j, k ? shade(c, Math.round(k * 100) / 100) : c);
    }
  });
}

/**
 * Нога с коленом сбоку и вполоборота: бедро в строке 21 у столбца hip (ширина 4), ступня вынесена на fx (со знаком),
 * поднята на lift и ещё на drop (дальше от нас — выше), колено вперёд по toe. Щитки — по длине ноги (cpLegE, legPlateE).
 */
function stepLeg(g: Grid, sp: PixelSpec, hip: number, fx: number, ft: Foot, toe: number, drop: number, far: boolean, pat?: Pattern): void {
  const k = far ? PIXEL.shade.far : 0;
  const heel = ft.pitch < 0 && ft.lift < 0.5 ? 1 : 0;
  const ankle = 30 - Math.round(ft.lift) - drop - heel;
  const knee = Math.min(ankle - 1, 26 - Math.round(ft.lift * 0.35) - (drop > 1 ? 1 : 0));
  const kx = hip + fx * 0.5 + toe * ft.knee;
  const ax = hip + fx;
  const at = (y: number): number => (y <= knee ? hip + ((kx - hip) * (y - 21)) / (knee - 21) : kx + ((ax - kx) * (y - knee)) / (ankle - knee));
  for (let y = 21; y <= ankle; y++) {
    const a = Math.round(at(y));
    const b = y < ankle ? Math.round(at(y + 1)) : a;
    // Крутая голень (подобрана назад) — без разрывов между строками.
    const x0 = b < a - 1 ? b + 1 : a;
    const x1 = (b > a + 1 ? b - 1 : a) + 3;
    const j = Math.round(y <= knee ? ((y - 21) / (knee - 21)) * 4.5 : 4.5 + ((y - knee) / (ankle - knee)) * 4.5);
    for (let x = x0; x <= x1; x++) {
      const i = Math.max(0, Math.min(3, x - a));
      const front = toe > 0 ? i : 3 - i;
      const base = (cpSet(sp) ? cpLegE(sp, j, front, far) : legPlateE(sp, j, front, 10)) ?? pat?.(hip + (x - a), 21 + j) ?? sp.pants;
      const e = x === x0 ? 0.12 : x === x1 ? -0.2 : 0;
      g.set(x, y, shade(base, Math.round((k + e) * 100) / 100));
    }
  }
  boot(g, Math.round(ax), ankle + 1, ft.pitch, toe, shade(sp.boots, k));
  if (!far && !ft.pitch) civilShoe(g, sp, Math.round(ax) - (toe > 0 ? 0 : 2), ankle + 1, 6, toe);
}
/** Шаг и бег вполоборота: ступни идут наискось — вбок и по высоте экрана, дальняя нога выше и темнее. */
function legsTurn(g: Grid, sp: PixelSpec, pose: LegPose, back: boolean, turn: number): void {
  const pat = legCloth(sp);
  const run = pose.legs === 'run';
  const W = run ? T.run : T.walk;
  const t = legPhase(pose);
  const nearLeft = back !== turn > 0;
  for (const near of [false, true]) {
    const ft = footAt(near === turn > 0 ? t : t + 0.5, run);
    const drop = Math.round((back ? 1 + ft.f : 1 - ft.f) * W.depth * T.diag) + (near ? 0 : 1);
    const fx = turn * ft.f * W.reach * T.diag;
    stepLeg(g, sp, near === nearLeft ? 9 : 11, fx, { ...ft, knee: ft.knee * T.diag }, turn, drop, !near, pat);
  }
}
/** Стоит вполоборота: ступни рядом, дальняя чуть выше. */
function legsTurnStand(g: Grid, sp: PixelSpec, back: boolean, turn: number, rest: RestLegs): void {
  const pat = legCloth(sp);
  const nearLeft = back !== turn > 0;
  const F: Foot = { f: 0, lift: 0, knee: 0, pitch: 0 };
  const L = PIXEL.rest.turn[rest];
  stepLeg(g, sp, nearLeft ? 12 : 8, 0, F, turn, 1, true, pat);
  stepLeg(g, sp, nearLeft ? 9 : 11, L.x * turn, L, turn, 0, false, pat);
}

/** Плечи (откуда руки): S/N — левое и правое на экране; E — ближнее и дальнее. */
export function shoulders(dir: BodyDir): [[number, number], [number, number]] {
  return dir === 'E' ? [[12, 15], [11, 14]] : [[5, 14], [17, 14]];
}

/** Цвет рукава: майка без верха — голые руки. */
export function sleeveOf(sp: PixelSpec): string {
  return sp.topKind === 'undershirt' && !sp.outer ? sp.skin : sp.sleeve;
}

/** Камуфляж — пятнами по клетке 2×2 (одинаково со всех сторон). */
function camoOf(sp: PixelSpec, cols: string[] | null = sp.camo): Pattern | undefined {
  if (!cols || !cols.length) return undefined;
  return (x, y) => {
    const h = ((Math.floor(x / 2) * 73856093) ^ (Math.floor(y / 2) * 19349663)) >>> 0;
    const v = h % (cols.length + 4);
    return v < cols.length ? cols[v] : null;
  };
}
/** Ткань штанин: камуфляж формы или своя у горожанина. */
const legCloth = (sp: PixelSpec): Pattern | undefined => camoOf(sp, sp.legCamo ?? sp.camo) ?? civilPants(sp);
/** Узор ткани без верха: полоски, клетка, вязка, ромбы. */
function topPattern(sp: PixelSpec): Pattern | undefined {
  const b = sp.pattern2;
  switch (sp.pattern) {
    case 'stripes': return (_x, y) => (y % 2 ? b : null);
    case 'plaid': return (x, y) => (x % 3 === 0 || y % 3 === 0 ? b : null);
    case 'knit': return (x) => (x % 2 ? shade(sp.top, -0.12) : null);
    case 'argyle': return (x, y) => ((x + y) % 4 === 0 || (x - y + 40) % 4 === 0 ? b : null);
    default: return undefined;
  }
}
/** Верх до колен: пальто, шинель, халат, роба, тренч, шуба. */
function longOuter(sp: PixelSpec): boolean {
  const o = sp.outer;
  return o === 'ragcoat' || o === 'trench' || o === 'camel' || o === 'fur' || o === 'greatcoat' || o === 'labcoat' || o === 'robe';
}
/** Распахнутый верх: видна рубашка или свитер посередине. */
function openOuter(sp: PixelSpec): boolean {
  const o = sp.outer;
  return o === 'cardigan' || o === 'blazer' || o === 'suit' || o === 'tux' || o === 'greatcoat' || o === 'labcoat' || o === 'camel' || o === 'suitcoat';
}
function lapels(sp: PixelSpec): boolean {
  const o = sp.outer;
  return o === 'blazer' || o === 'suit' || o === 'tux' || o === 'suitcoat';
}

// ——— Ноги ———
/** Щитки ноги спереди и сзади: у брони ВС — свои, у Легиона и армии — общие. */
function legArmor(g: Grid, sp: PixelSpec, x: number, knee: number, bottom: number, back: boolean): void {
  if (cpSet(sp)) cpLegs(g, sp, x, knee, bottom, back);
  else legPlates(g, sp, x, knee, bottom, back);
}
/**
 * Ноги стоящего вольно, к нам и от нас: вес на одной ноге (left, right — другая отставлена в сторону, колено мягкое),
 * ноги скрещены (cross — ближняя поперёк, на носке), ступнёй в стену за спиной (prop — бедро к нам, голень за ним),
 * ступня позади на носке (back).
 */
function legsRest(g: Grid, sp: PixelSpec, rest: RestLegs, back: boolean, pat?: Pattern): void {
  const P = sp.pants;
  const B = sp.boots;
  const straight = (x: number, k = 0): void => {
    part(g, x, 21, 4, 10, k ? shade(P, k) : P, false, pat);
    legArmor(g, sp, x, 25, 30, back);
    part(g, x === 8 ? 7 : 12, 31, 5, 3, k ? shade(B, k) : B, true);
    civilShoe(g, sp, x === 8 ? 7 : 12, 31, 5, 0);
  };
  /** Нога наискось: от бедра x0 к щиколотке x1 (с выносом колена bend). */
  const slant = (x0: number, x1: number, bend: number, k: number): void => {
    for (let y = 21; y <= 30; y++) {
      const t = (y - 21) / 9;
      const x = Math.round(x0 + (x1 - x0) * t + bend * Math.sin(Math.PI * t));
      for (let i = 0; i < 4; i++) g.set(x + i, y, shade(pat?.(x0 + i, y) ?? P, Math.round((k + (i === 0 ? 0.12 : i === 3 ? -0.2 : 0)) * 100) / 100));
    }
    legArmor(g, sp, Math.round((x0 + x1) / 2 + bend), 25, 28, back);
  };
  if (rest === 'left' || rest === 'right') {
    const l = rest === 'left';
    straight(l ? 8 : 12);
    slant(l ? 12 : 8, l ? 14 : 6, 0.4 * (l ? 1 : -1), 0);
    part(g, l ? 14 : 5, 31, 5, 3, B, true);
  } else if (rest === 'cross') {
    straight(12, -0.08);
    slant(8, 14, 0.4, 0);
    part(g, 15, 31, 4, 3, B, true);
  } else if (rest === 'prop') {
    straight(8);
    // Бедро к нам — светлее и шире, голень и ботинок — в тени за ним, у стены.
    part(g, 13, 27, 3, 3, shade(P, -0.34), false);
    part(g, 12, 29, 5, 2, shade(B, -0.25), true);
    part(g, 12, 21, 5, 6, shade(P, 0.05), false, pat);
    legArmor(g, sp, 12, 24, 27, back);
  } else {
    // Ступня позади на носке.
    const up = back ? 0 : 1;
    straight(8);
    part(g, 12, 21, 4, 9 - up, shade(P, -0.1), false, pat);
    part(g, 13, 30 - up, 4, back ? 4 : 3, shade(B, back ? 0 : -0.12), true);
  }
}
/** Ткань, щитки и обувь — для ног с суставами. */
function jointCloth(sp: PixelSpec): LegCloth {
  return {
    side: (j, i, far) => (cpSet(sp) ? cpLegE(sp, j, i, far) : legPlateE(sp, j, i, 10)),
    front: (g, x, knee, bottom, back) => legArmor(g, sp, x, knee, bottom, back),
    boot,
    pat: legCloth(sp),
  };
}
function legsSN(g: Grid, sp: PixelSpec, pose: LegPose, back: boolean): void {
  if (isJoint(pose.legs)) return paintJoint(g, sp, jointCloth(sp), legsPose(pose.legs, pose.frame), back ? 'N' : 'S', pose.turn ?? 0);
  const pat = legCloth(sp);
  const P = sp.pants;
  const B = sp.boots;
  if (pose.legs === 'sit') {
    part(g, 8, 25, 4, 3, shade(P, 0.08), false, pat);
    part(g, 12, 25, 4, 3, shade(P, 0.08), false, pat);
    part(g, 8, 28, 4, 3, P, false, pat);
    part(g, 12, 28, 4, 3, P, false, pat);
    legArmor(g, sp, 8, 27, 30, back);
    legArmor(g, sp, 12, 27, 30, back);
    part(g, 7, 31, 5, 2, B, true);
    part(g, 12, 31, 5, 2, B, true);
    return;
  }
  if (pose.legs === 'slide') {
    // Подкат к нам — ступни вперёд, врозь, подошвами к земле; от нас — ноги за корпусом, видны бёдра.
    if (back) {
      part(g, 8, 28, 4, 4, shade(P, -0.08), false, pat);
      part(g, 12, 28, 4, 4, shade(P, -0.08), false, pat);
      return;
    }
    part(g, 7, 27, 4, 6, P, false, pat);
    part(g, 13, 27, 4, 4, P, false, pat);
    legArmor(g, sp, 7, 28, 32, back);
    part(g, 6, 32, 5, 4, B, true);
    part(g, 13, 30, 5, 3, B, true);
    return;
  }
  const turn = pose.turn ?? 0;
  if (pose.legs === 'stand') {
    const rest = pose.rest ?? '';
    if (turn) return legsTurnStand(g, sp, back, turn, rest);
    if (rest) return legsRest(g, sp, rest, back, pat);
    for (const x of [8, 12]) {
      part(g, x, 21, 4, 10, P, false, pat);
      legArmor(g, sp, x, 25, 30, back);
      part(g, x === 8 ? 7 : 12, 31, 5, 3, B, true);
      civilShoe(g, sp, x === 8 ? 7 : 12, 31, 5, 0);
    }
    return;
  }
  if (turn) return legsTurn(g, sp, pose, back, turn);
  // Шаг к нам и от нас: вынесенная к нам ступня — у нижней линии, отставленная — выше и темнее; на бегу ноги ближе к
  // середине (ступни в одну линию). Ноги от строки 21 — под корпусом с запасом: корпус в шаг поднимается.
  const run = pose.legs === 'run';
  const W = run ? T.run : T.walk;
  const t = legPhase(pose);
  const legs = [8, 12].map((x) => {
    const ft = footAt((x === 8) !== back ? t : t + 0.5, run);
    const away = back ? 1 + ft.f : 1 - ft.f;
    return { x, away, ft, up: Math.round(away * W.depth + ft.lift * 0.6) };
  });
  legs.sort((a, b) => b.away - a.away);
  for (const { x, away, ft, up } of legs) {
    const lx = run ? (x === 8 ? 9 : 11) : x;
    const k = Math.round(away * -7) / 100;
    part(g, lx, 21, 4, 10 - up, shade(P, k), false, pat);
    legArmor(g, sp, lx, 25 - Math.round(up / 2), 30 - up, back);
    // Ступня позади на носке: от нас — видна подошва, к нам — ботинок короче.
    const sole = ft.pitch < 0 && ft.f < 0.3;
    part(g, x === 8 ? lx - 1 : lx, 31 - up, 5, sole && !back ? 2 : 3, sole && back ? shade(B, -0.3) : shade(B, k), true);
    if (!sole) civilShoe(g, sp, x === 8 ? lx - 1 : lx, 31 - up, 5, 0);
  }
}

/** Нога сбоку: от бедра, ступня смещена на off (наклон по строкам), поднята на lift. */
function legE(g: Grid, sp: PixelSpec, hip: number, off: number, lift: number, far: boolean, pat?: Pattern): void {
  const k = far ? PIXEL.shade.far : 0;
  const rows = 10 - lift;
  for (let j = 0; j < rows; j++) {
    const sh = Math.round((off * j) / 9);
    for (let i = 0; i < 4; i++) {
      const base = (cpSet(sp) ? cpLegE(sp, j, i, far) : legPlateE(sp, j, i, rows)) ?? pat?.(hip + sh + i, 21 + j) ?? sp.pants;
      const e = i === 0 ? 0.12 : i === 3 ? -0.2 : 0;
      g.set(hip + sh + i, 21 + j, shade(base, Math.round((k + e) * 100) / 100));
    }
  }
  part(g, hip + off, 31 - lift, 6, 3, shade(sp.boots, k), true);
  if (!far) civilShoe(g, sp, hip + off, 31 - lift, 6, 1);
}
function legsE(g: Grid, sp: PixelSpec, pose: LegPose): void {
  if (isJoint(pose.legs)) return paintJoint(g, sp, jointCloth(sp), legsPose(pose.legs, pose.frame), 'E', 0);
  const pat = legCloth(sp);
  const far = (c: string) => shade(c, PIXEL.shade.far);
  const plate = sp.greaves ?? sp.knees;
  if (pose.legs === 'sit') {
    part(g, 10, 26, 7, 2, far(sp.pants));
    part(g, 10, 25, 8, 3, sp.pants, false, pat);
    part(g, 15, 27, 3, 4, sp.pants, false, pat);
    if (sp.greaves) part(g, 15, 28, 3, 3, shade(sp.greaves, -0.05));
    if (plate) part(g, 16, 25, 2, 3, plate);
    part(g, 15, 31, 5, 2, sp.boots, true);
    return;
  }
  if (pose.legs === 'slide') {
    // Подкат: дальняя нога подогнута под себя, ближняя — прямая вперёд, ступня носком вверх.
    part(g, 11, 28, 7, 3, far(sp.pants), false);
    part(g, 14, 31, 5, 3, far(sp.boots), true);
    for (let j = 0; j < 12; j++) {
      const y = 27 + Math.round(j * 0.4);
      for (let i = 0; i < 4; i++) g.set(10 + j, y + i, shade(pat?.(10 + j, y + i) ?? sp.pants, i === 0 ? 0.12 : i === 3 ? -0.2 : 0));
    }
    if (sp.greaves) part(g, 17, 30, 4, 3, shade(sp.greaves, -0.05));
    if (plate) part(g, 15, 28, 2, 3, plate);
    part(g, 22, 29, 3, 6, sp.boots, true);
    return;
  }
  if (pose.legs === 'stand') {
    if (pose.rest) {
      const L = PIXEL.rest.side[pose.rest];
      stepLeg(g, sp, 11, L.far.x, L.far, 1, 0, true, pat);
      stepLeg(g, sp, 10, L.near.x, L.near, 1, 0, false, pat);
      return;
    }
    legE(g, sp, 11, 0, 0, true, pat);
    legE(g, sp, 10, 0, 0, false, pat);
    return;
  }
  const run = pose.legs === 'run';
  const W = run ? T.run : T.walk;
  const t = legPhase(pose);
  const f = footAt(t + 0.5, run);
  const n = footAt(t, run);
  stepLeg(g, sp, 11, f.f * W.reach, f, 1, 0, true, pat);
  stepLeg(g, sp, 10, n.f * W.reach, n, 1, 0, false, pat);
}

// ——— Руки по бокам ———
/** Повязка, нашивка и шевроны на рукаве (строки от плеча). */
function sleeveMarks(u: Grid, sp: PixelSpec, x: number, y: number, w: number, left: boolean): void {
  if (left && sp.band) u.rect(x, y + 2, w, 2, sp.band);
  if (!left && sp.patch) u.set(x + (w > 2 ? 1 : 0), y + 1, sp.patch);
  if (sp.acc.has('chevrons')) { u.rect(x, y + 3, w, 1, sp.trim); u.rect(x, y + 5, w, 1, sp.trim); }
  if (!left && sp.acc.has('medic')) { u.rect(x, y + 2, w, 2, '#f2f2f2'); u.set(x + (w > 2 ? 1 : 0), y + 2, '#c93030'); }
}
/**
 * Рука с локтем: плечо a, локоть e, кисть h (верх-лево кисти), ширина рукава w; k — тон (дальняя темнее). Кромки — свет
 * слева, тень справа и снизу, как у остальных деталей; наручи — у кисти.
 */
function limb(u: Grid, sp: PixelSpec, a: [number, number], e: [number, number], h: [number, number], w: number, k: number): void {
  const m = newGrid();
  const col = sleeveOf(sp);
  line(m, a[0], a[1], e[0], e[1], col, w);
  line(m, e[0], e[1], h[0], h[1], col, w);
  if (sp.bracers) line(m, (e[0] + h[0]) / 2, (e[1] + h[1]) / 2, h[0], h[1], sp.bracers, w);
  const pat = camoOf(sp) ?? civilSleeve(sp);
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
    const c = m.px(x, y);
    if (!c) continue;
    const edge = (m.px(x - 1, y) ? 0 : 0.12) + (m.px(x + 1, y) ? 0 : -0.2);
    const base = c === col ? pat?.(x - m.ox, y - m.oy) ?? col : c;
    u.put(x, y, shade(base, Math.round((k + edge) * 100) / 100));
  }
  part(u, Math.round(h[0]), Math.round(h[1]), w, 2, shade(sp.hand, k));
}
/** Рука на бегу: плечо в (x, y), мах s (−1..1), локоть согнут под прямым углом; dir — куда вперёд, wide — доля выноса вбок. */
function runArm(u: Grid, sp: PixelSpec, x: number, y: number, s: number, dir: number, wide: number, w: number, k: number): void {
  const a = s * T.elbow - 0.12;
  const b = a + (s > 0 ? 1.55 : 1.15);
  const ex = x + dir * wide * 4.3 * Math.sin(a);
  const ey = y + 4.3 * Math.cos(a);
  limb(u, sp, [x, y], [ex, ey], [ex + dir * wide * 4.3 * Math.sin(b), ey + 4.3 * Math.cos(b)], w, k);
}
/** Корпус низко — руки согнуты; на бегу и в рывке — локти под прямым углом. */
const lowArms = (legs: Legs): boolean => legs === 'crouch' || legs === 'squat' || legs === 'sneak' || legs === 'haul' || legs === 'led' || legs === 'kneel' || legs === 'sit' || legs === 'slide';
const runArms = (legs: Legs): boolean => legs === 'run' || legs === 'leap';
/** Свободная рука вполоборота: ближняя — поверх корпуса, дальняя — за ним. */
export function paintArmTurn(sp: PixelSpec, dir: 'S' | 'N', pose: LegPose, turn: number, near: boolean): Grid {
  const u = newGrid();
  const back = dir === 'N';
  const left = near !== (back !== turn > 0) ? 16 : 6;
  const x = left === 6 ? (near ? 6 : 7) : near ? 16 : 15;
  const k = near ? 0 : -0.24;
  // Правая рука спереди — слева на экране, со спины — справа.
  const s = armSwing(pose) * ((left === 6) !== back ? 1 : -1);
  if (runArms(pose.legs)) runArm(u, sp, x, 14, s, turn, T.diag, 2, k);
  else {
    const low = lowArms(pose.legs);
    const dx = turn * (s * T.walk.arm * T.diag + (low ? 1.5 : 0));
    const L = (low ? 7 : 9) + Math.round((back ? -s : s) * 0.6) - (near ? 0 : 1);
    limb(u, sp, [x, 14], [x + dx * 0.35, 14 + L * 0.5], [x + dx, 14 + L], 2, k);
  }
  sleeveMarks(u, sp, x, 14, 2, (left === 6) !== back);
  return u;
}
function restArmsSN(u: Grid, sp: PixelSpec, pose: LegPose, back: boolean, arms: number): void {
  const sw = armSwing(pose);
  if (runArms(pose.legs)) {
    // К нам и от нас: локти в стороны, кисть впереди поднята к груди, позади — у бедра.
    for (const flag of [ARM_A, ARM_B]) {
      if (!(arms & flag)) continue;
      const lf = flag === ARM_A;
      const s = sw * (lf !== back ? 1 : -1);
      const x = lf ? 5 : 17;
      const out = lf ? -1 : 1;
      limb(u, sp, [x, 14], [x + out * 0.6, 18], [x - out * (s > 0 ? 2 * s : 0), 19.5 - (back ? -1 : 1) * 3 * s], 2, 0);
      sleeveMarks(u, sp, x, 14, 2, lf !== back);
    }
    return;
  }
  // Кисть вперёд — к нам: ниже по экрану (рука A спереди и B сзади — правые).
  const a = -Math.round(sw);
  const base = lowArms(pose.legs) ? 7 : 9;
  const col = sleeveOf(sp);
  const pat = camoOf(sp) ?? civilSleeve(sp);
  if (arms & ARM_A) {
    const L = base - (back ? -a : a);
    part(u, 5, 14, 2, L, col, false, pat);
    sleeveMarks(u, sp, 5, 14, 2, !back);
    if (sp.bracers) part(u, 5, 14 + L - 3, 2, 3, sp.bracers);
    part(u, 5, 14 + L, 2, 2, sp.hand);
  }
  if (arms & ARM_B) {
    const L = base + (back ? -a : a);
    part(u, 17, 14, 2, L, col, false, pat);
    sleeveMarks(u, sp, 17, 14, 2, back);
    if (sp.bracers) part(u, 17, 14 + L - 3, 2, 3, shade(sp.bracers, -0.08));
    part(u, 17, 14 + L, 2, 2, sp.hand);
  }
}
/** Рука сбоку: от плеча, кисть смещена на hx. */
function armE(u: Grid, sp: PixelSpec, hx: number, len: number, far: boolean): void {
  const k = far ? -0.3 : 0;
  const col = sleeveOf(sp);
  const pat = camoOf(sp) ?? civilSleeve(sp);
  for (let j = 0; j < len; j++) {
    const sh = Math.round((hx * j) / (len - 1));
    for (let i = 0; i < 3; i++) {
      const base = (sp.bracers && j >= len - 3 ? sp.bracers : null) ?? pat?.(11 + sh + i, 14 + j) ?? col;
      const e = i === 0 ? 0.12 : i === 2 ? -0.2 : 0;
      u.set(11 + sh + i, 14 + j, shade(base, Math.round((k + e) * 100) / 100));
    }
  }
  if (!far) sleeveMarks(u, sp, 11, 14, 3, true);
  part(u, 11 + hx, 14 + len, 3, 2, shade(sp.hand, k));
}
function restArmsE(u: Grid, sp: PixelSpec, pose: LegPose, far: boolean): void {
  const s = armSwing(pose) * (far ? -1 : 1);
  if (runArms(pose.legs)) {
    runArm(u, sp, 11, 14, s, 1, 1, 3, far ? -0.3 : 0);
    if (!far) sleeveMarks(u, sp, 11, 14, 3, true);
    return;
  }
  const low = lowArms(pose.legs);
  armE(u, sp, (low ? 2 : 0) + Math.round(s * T.walk.arm), low ? 7 : 9, far);
}

// ——— Корпус ———
const PATCH_AT: readonly [number, number][] = [[9, 17], [13, 20], [8, 21], [14, 15]];
const HOLE_AT: readonly [number, number][] = [[14, 18], [10, 21], [12, 16], [9, 19]];

function torsoS(u: Grid, sp: PixelSpec, back: boolean): void {
  if (sp.agent?.on === 'coat') return agentTorso(u, sp, back ? 'N' : 'S');
  if (civilTorso(u, sp, back ? 'N' : 'S')) return;
  const camo = camoOf(sp);
  const coat = sp.outer ? sp.outerColor : sp.top;
  const pat = sp.outer ? undefined : camo ?? topPattern(sp);
  const long = longOuter(sp);
  // Пончо и шуба шире в плечах.
  const wide = sp.outer === 'sack' || sp.outer === 'fur';
  if (wide) part(u, 6, 13, 12, long ? 16 : 13, coat, true);
  else part(u, 7, 13, 10, long ? 16 : 11, coat, true, pat);
  if (long) part(u, 6, 24, 12, 5, coat, false);
  if (long && sp.frayed) for (let x = 6; x < 18; x += 2) u.set(x, 28, null);
  if (!long && sp.skirt) {
    part(u, 7, 23, 10, 3, sp.skirt);
    part(u, 6, 26, 12, 3, sp.skirt);
    if (sp.frayed) for (let x = 6; x < 18; x += 3) u.set(x, 28, null);
  }
  if (back) {
    if (sp.outer === 'quilted') for (const y of [16, 19, 22]) u.rect(8, y, 8, 1, shade(coat, -0.14));
    if (sp.outer === 'trench' || sp.outer === 'french') u.rect(7, 21, 10, 1, shade(coat, -0.2));
    if (long) u.rect(11, 22, 1, 7, shade(coat, -0.2));
    return;
  }
  // Верх нараспашку — видна рубашка (свитер) посередине.
  if (openOuter(sp)) {
    const inner = topPattern(sp);
    for (let y = 13; y <= (long ? 27 : 22); y++) for (const x of [11, 12]) u.set(x, y, inner?.(x, y) ?? (y === 13 ? shade(sp.top, 0.12) : sp.top));
  }
  if (lapels(sp)) {
    const sh = shade(sp.top, 0.1);
    u.rect(10, 13, 4, 2, sh);
    u.rect(10, 15, 1, 1, shade(coat, -0.2));
    u.rect(13, 15, 1, 1, shade(coat, -0.2));
    if (sp.outer === 'suit' && sp.outerTrim) { u.rect(10, 17, 1, 5, sp.outerTrim); u.rect(13, 17, 1, 5, sp.outerTrim); }
    if (sp.outer === 'tux') u.rect(10, 13, 4, 3, '#f2efe6');
  }
  switch (sp.outer) {
    case 'quilted':
      for (const y of [16, 19, 22]) u.rect(8, y, 8, 1, shade(coat, -0.14));
      u.rect(11, 14, 1, 9, shade(coat, -0.28));
      u.rect(9, 13, 6, 1, shade(coat, 0.12));
      break;
    case 'zip':
      u.rect(9, 13, 6, 1, shade(coat, 0.15));
      u.rect(11, 14, 1, 9, shade(coat, -0.3));
      u.set(11, 15, C.metal);
      break;
    case 'cardigan':
      for (const y of [15, 18, 21]) u.set(10, y, shade(coat, 0.3));
      break;
    case 'trench':
      u.rect(7, 21, 10, 1, shade(coat, -0.22));
      u.set(11, 21, C.metal);
      for (const y of [15, 18]) { u.set(9, y, shade(coat, -0.3)); u.set(14, y, shade(coat, -0.3)); }
      u.rect(9, 13, 6, 1, shade(coat, 0.15));
      u.rect(11, 22, 1, 6, shade(coat, -0.25));
      break;
    case 'peacoat':
      for (const y of [15, 18]) { u.set(10, y, sp.outerTrim ?? '#b9b0a0'); u.set(13, y, sp.outerTrim ?? '#b9b0a0'); }
      u.rect(9, 13, 6, 1, shade(coat, 0.15));
      break;
    case 'french':
      u.rect(8, 15, 3, 2, shade(coat, -0.15));
      u.rect(13, 15, 3, 2, shade(coat, -0.15));
      u.rect(7, 21, 10, 1, '#3a2f22');
      for (const y of [14, 17, 20]) u.set(11, y, '#d9b24a');
      break;
    case 'camel':
      u.rect(7, 13, 10, 2, sp.outerTrim ?? '#6b5a3e');
      break;
    case 'fur':
      for (const [x, y] of [[8, 16], [14, 18], [10, 22], [13, 25], [8, 26], [15, 23]]) u.set(x, y, shade(coat, 0.15));
      u.rect(7, 13, 10, 2, sp.outerTrim ?? shade(coat, 0.2));
      break;
    case 'sack':
      u.rect(6, 20, 12, 1, '#a8946a');
      break;
    case 'ragcoat':
      u.rect(11, 14, 1, 14, shade(coat, -0.3));
      break;
    case 'greatcoat':
      u.rect(9, 13, 2, 3, shade(coat, 0.12));
      u.rect(13, 13, 2, 3, shade(coat, 0.12));
      for (const y of [16, 19, 22]) { u.set(10, y, '#9aa3ab'); u.set(13, y, '#9aa3ab'); }
      break;
    case 'labcoat':
      u.rect(9, 13, 2, 3, shade(coat, -0.08));
      u.rect(13, 13, 2, 3, shade(coat, -0.08));
      u.rect(8, 19, 2, 2, shade(coat, -0.1));
      break;
    default:
      break;
  }
  // Низ без верха: воротник, пуговицы, вырез, рубчик.
  if (!sp.outer) {
    switch (sp.topKind) {
      case 'shirt':
        u.rect(10, 13, 4, 1, shade(sp.top, 0.22));
        for (const y of [15, 17, 19, 21]) u.set(11, y, shade(sp.top, -0.25));
        break;
      case 'undershirt':
      case 'tee':
        u.rect(10, 13, 4, 1, sp.skin);
        if (sp.topKind === 'undershirt') { u.rect(7, 13, 1, 2, sp.skin); u.rect(16, 13, 1, 2, sp.skin); u.rect(9, 14, 6, 1, sp.skin); }
        break;
      case 'sweater':
        for (let x = 7; x < 17; x += 2) u.set(x, 23, shade(sp.top, -0.18));
        u.rect(10, 13, 4, 1, shade(sp.top, -0.1));
        break;
      case 'turtleneck':
        u.rect(10, 12, 4, 2, shade(sp.top, 0.08));
        break;
      case 'blouse':
        u.rect(9, 13, 6, 1, shade(sp.top, 0.3));
        u.set(11, 14, shade(sp.top, 0.3));
        u.set(12, 14, shade(sp.top, 0.3));
        break;
      case 'uniform':
        u.rect(9, 13, 6, 1, shade(sp.top, -0.18));
        u.rect(9, 15, 2, 1, shade(sp.top, -0.15));
        u.rect(13, 15, 2, 1, shade(sp.top, -0.15));
        u.rect(11, 14, 1, 9, shade(sp.top, -0.12));
        break;
      case 'fatigues':
        u.rect(9, 13, 6, 1, shade(sp.top, -0.15));
        u.rect(8, 15, 3, 2, shade(sp.top, -0.12));
        u.rect(13, 15, 3, 2, shade(sp.top, -0.12));
        break;
      case 'jumpsuit':
        if (sp.collar) u.rect(9, 13, 6, 1, sp.collar);
        if (sp.zip) u.rect(11, 14, 1, 9, shade(sp.top, -0.25));
        break;
      default:
        break;
    }
  }
}

function torsoE(u: Grid, sp: PixelSpec): void {
  if (sp.agent?.on === 'coat') return agentTorso(u, sp, 'E');
  if (civilTorso(u, sp, 'E')) return;
  const camo = camoOf(sp);
  const coat = sp.outer ? sp.outerColor : sp.top;
  const pat = sp.outer ? undefined : camo ?? topPattern(sp);
  const long = longOuter(sp);
  const wide = sp.outer === 'sack' || sp.outer === 'fur';
  part(u, wide ? 8 : 9, 13, wide ? 9 : 7, long ? 16 : 11, coat, true, pat);
  if (long) part(u, 8, 24, 9, 5, coat);
  if (long && sp.frayed) for (let x = 8; x < 17; x += 2) u.set(x, 28, null);
  if (!long && sp.skirt) { part(u, 9, 23, 7, 3, sp.skirt); part(u, 8, 26, 9, 3, sp.skirt); }
  if (sp.outer === 'quilted') for (const y of [16, 19, 22]) u.rect(10, y, 5, 1, shade(coat, -0.14));
  if (sp.outer === 'trench' || sp.outer === 'french') u.rect(9, 21, 7, 1, shade(coat, -0.22));
  if (sp.outer === 'camel' || sp.outer === 'fur') u.rect(10, 13, 5, 2, sp.outerTrim ?? shade(coat, 0.2));
  if (openOuter(sp)) u.rect(15, 13, 1, long ? 14 : 9, sp.top);
  if (lapels(sp)) u.rect(14, 13, 2, 3, shade(sp.top, 0.1));
  if (!sp.outer && sp.topKind === 'shirt') u.rect(13, 13, 3, 1, shade(sp.top, 0.22));
  if (!sp.outer && sp.topKind === 'turtleneck') u.rect(11, 12, 3, 2, shade(sp.top, 0.08));
  if (!sp.outer && sp.topKind === 'jumpsuit' && sp.collar) u.rect(11, 13, 4, 1, sp.collar);
}

/** Броня на корпусе: тактическая (плитник, разгрузка, жилеты ВС) и силовая Легиона — pixelGear. */
function armorS(u: Grid, sp: PixelSpec, back: boolean): void {
  if (sp.armor === 'marine') legionArmorS(u, sp, back);
  else if (cpSet(sp)) {
    cpArmor(u, sp, back ? 'N' : 'S', longOuter(sp) || !!sp.skirt);
    cpCaps(u, sp, back ? 'N' : 'S');
  }
  else tacticalArmorS(u, sp, back);
}
function armorE(u: Grid, sp: PixelSpec): void {
  if (sp.armor === 'marine') legionArmorE(u, sp);
  else if (cpSet(sp)) cpArmor(u, sp, 'E', longOuter(sp) || !!sp.skirt);
  else tacticalArmorE(u, sp);
}

/**
 * Одежда под бронёй (рисуется до неё — бронежилет закрывает): подтяжки, светоотражатель, фартук, верёвка, крест,
 * номер, часы, платок в кармане, брошь, медали, поношенность (заплаты, дыры, пятна), галстук, бабочка, жемчуг.
 */
function clothS(u: Grid, sp: PixelSpec, back: boolean): void {
  const long = longOuter(sp);
  if (sp.suspenders && !sp.outer) { u.rect(9, 13, 1, 10, sp.suspenders); u.rect(14, 13, 1, 10, sp.suspenders); }
  if (sp.hivis && sp.fine) civilHivis(u, sp, back ? 'N' : 'S');
  else if (sp.hivis) {
    part(u, 8, 14, 8, 9, sp.hivis, true);
    u.rect(8, 17, 8, 1, '#e8e6dc');
    u.rect(8, 20, 8, 1, '#e8e6dc');
  }
  if (sp.apron && sp.fine) civilApron(u, sp, back ? 'N' : 'S', long);
  else if (sp.apron && !back) {
    part(u, 9, 15, 6, long ? 12 : 11, sp.apron);
    u.set(10, 13, sp.apron);
    u.set(13, 13, sp.apron);
    u.set(10, 14, sp.apron);
    u.set(13, 14, sp.apron);
  }
  if (sp.rope) { u.rect(7, 21, 10, 1, '#a8946a'); if (!back) u.set(12, 22, '#a8946a'); }
  if (!back) {
    if (sp.cross) { u.rect(13, 15, 3, 1, sp.cross); u.rect(14, 14, 1, 3, sp.cross); }
    if (sp.number) { u.rect(9, 15, 3, 2, sp.number); u.set(10, 16, '#3a3f46'); u.set(9, 15, '#3a3f46'); }
    if (sp.watch) { u.set(14, 18, '#d9b24a'); u.set(13, 19, '#d9b24a'); }
    if (sp.pocket) u.set(9, 15, sp.pocket);
    if (sp.brooch) u.set(9, 14, sp.brooch);
    if (sp.medals) { u.set(9, 16, '#d9b24a'); u.set(10, 16, '#c93030'); u.set(9, 17, '#d9b24a'); }
  } else if (sp.number) { u.rect(9, 16, 6, 2, sp.number); u.set(10, 17, '#3a3f46'); u.set(13, 17, '#3a3f46'); }
  // Поношенность: заплаты, дыры, пятна.
  sp.patches.slice(0, 3).forEach((c, k) => { const [x, y] = PATCH_AT[k]; u.over(x, y, c); u.over(x + 1, y, c); u.over(x, y + 1, shade(c, -0.1)); });
  for (let k = 0; k < Math.min(sp.holes, 4); k++) { const [x, y] = HOLE_AT[k]; u.over(x, y, '#1e1a17'); }
  for (let k = 0; k < Math.min(sp.stains, 2); k++) { const [x, y] = HOLE_AT[3 - k]; u.over(x - 1, y + 1, shade(u.get(x - 1, y + 1) ?? sp.top, -0.18)); }
  neckUnderS(u, sp, back);
}

/** Поверх брони: ремень, рация, аксельбант, планшет, гранаты, подсумки, сумка, патронташ, погоны, фонарь, наплечники. */
function gearS(u: Grid, sp: PixelSpec, back: boolean): void {
  const long = longOuter(sp);
  const cp = cpSet(sp);
  civilGear(u, sp, back ? 'N' : 'S');
  if (sp.belt && !long && !sp.skirt && cp !== 'dozor') {
    u.rect(7, 23, 10, 1, sp.belt);
    if (!back) u.rect(11, 23, 2, 1, C.metal);
  }
  if (cp) {
    cpAccessories(u, sp, back ? 'N' : 'S', long || !!sp.skirt);
    if (sp.bag) { line(u, 8, 13, 15, 21, shade(sp.bag, -0.2)); if (!back) part(u, 14, 20, 4, 4, sp.bag, true); }
    return;
  }
  if (!back) {
    if (sp.acc.has('radio') && sp.armor !== 'plate' && sp.armor !== 'chest') { part(u, 13, 15, 2, 2, '#2b2f33'); u.set(14, 14, C.strap); u.set(14, 13, C.strap); }
    if (sp.acc.has('aiguillette')) { line(u, 15, 13, 13, 17, '#d9b24a'); }
    if (sp.acc.has('scanner')) { part(u, 14, 21, 2, 2, '#26303a'); u.set(14, 21, '#8fffc8'); }
    if (sp.acc.has('grenades')) { u.set(8, 22, '#4f5f3a'); u.set(10, 22, '#4f5f3a'); }
    if (sp.acc.has('pouches')) { u.rect(13, 22, 2, 2, shade(sp.belt ?? '#2a2a2a', 0.1)); }
    if (sp.bag) { line(u, 8, 13, 15, 21, shade(sp.bag, -0.2)); part(u, 14, 20, 4, 4, sp.bag, true); }
    if (sp.bandolier) {
      line(u, 8, 14, 15, 22, sp.bandolier);
      for (const [x, y] of [[9, 15], [11, 17], [13, 19]]) u.set(x, y, '#6f9a4a');
    }
  } else if (sp.bag) line(u, 8, 13, 15, 21, shade(sp.bag, -0.2));
  if (sp.acc.has('epaulettes')) { u.rect(7, 13, 2, 1, '#d9b24a'); u.rect(15, 13, 2, 1, '#d9b24a'); }
  if (sp.acc.has('lamp') && !back) { part(u, 7, 13, 2, 2, '#3a3f45'); u.set(8, 14, '#ffe9a8'); }
  if (sp.detail) cpBodyDetails(u, sp, back ? 'N' : 'S', 'light', long);
  if (sp.pads && sp.armor === 'marine') legionPads(u, sp, back ? 'N' : 'S');
  else if (sp.pads) {
    const big = sp.bigPads;
    part(u, big ? 3 : 4, 12, big ? 5 : 4, big ? 5 : 4, sp.pads, true);
    part(u, 16, 12, big ? 5 : 4, big ? 5 : 4, sp.pads, true);
    if (big) { u.rect(4, 13, 3, 1, sp.trim); u.rect(17, 13, 3, 1, sp.trim); }
  }
}
/** Сбоку под бронёй: светоотражатель, фартук, верёвка, номер, крест, галстук. */
function clothE(u: Grid, sp: PixelSpec): void {
  const long = longOuter(sp);
  if (sp.hivis && sp.fine) civilHivis(u, sp, 'E');
  else if (sp.hivis) { part(u, 9, 14, 7, 9, sp.hivis, true); u.rect(9, 17, 7, 1, '#e8e6dc'); u.rect(9, 20, 7, 1, '#e8e6dc'); }
  if (sp.apron && sp.fine) civilApron(u, sp, 'E', long);
  else if (sp.apron) part(u, 14, 15, 3, long ? 12 : 11, sp.apron);
  if (sp.rope) u.rect(9, 21, 7, 1, '#a8946a');
  if (sp.number) u.rect(13, 15, 2, 2, sp.number);
  if (sp.cross) { u.rect(12, 15, 3, 1, sp.cross); u.rect(13, 14, 1, 3, sp.cross); }
  neckUnderE(u, sp);
}
/** Сбоку поверх брони: ремень, рация, фонарь, погоны, сумка, патронташ, наплечники. */
function gearE(u: Grid, sp: PixelSpec): void {
  const long = longOuter(sp);
  const cp = cpSet(sp);
  civilGear(u, sp, 'E');
  if (sp.belt && !long && !sp.skirt && cp !== 'dozor') u.rect(9, 23, 7, 1, sp.belt);
  if (cp) {
    cpAccessories(u, sp, 'E', long || !!sp.skirt);
    if (sp.bag) part(u, 8, 20, 3, 4, sp.bag, true);
    return;
  }
  if (sp.acc.has('radio') && sp.armor !== 'plate' && sp.armor !== 'chest') part(u, 14, 15, 2, 2, '#2b2f33');
  if (sp.acc.has('lamp')) { part(u, 12, 12, 2, 2, '#3a3f45'); u.set(13, 12, '#ffe9a8'); }
  if (sp.acc.has('epaulettes')) u.rect(11, 13, 3, 1, '#d9b24a');
  if (sp.detail) cpBodyDetails(u, sp, 'E', 'light', long);
  if (sp.bag) part(u, 8, 20, 3, 4, sp.bag, true);
  if (sp.bandolier) line(u, 10, 14, 15, 22, sp.bandolier);
  if (sp.pads && sp.armor === 'marine') legionPads(u, sp, 'E');
  else if (sp.pads) {
    part(u, 9, 12, sp.bigPads ? 6 : 5, sp.bigPads ? 5 : 4, sp.pads, true);
    if (sp.bigPads) u.rect(10, 13, 4, 1, sp.trim);
  }
}

/** За спиной: накидка, ранец, баллон, длинные волосы (спереди и сбоку — то, что видно из-за корпуса). */
function behind(g: Grid, sp: PixelSpec, dir: BodyDir): void {
  if (sp.energy && dir !== 'N') {
    legionBehind(g, sp, dir);
    if (dir === 'S' && sp.hairStyle === 'long' && sp.head !== 'hood') part(g, 7, 7, 10, 7, shade(sp.hair, -0.1), true);
    return;
  }
  if (dir === 'S') {
    if (sp.tank) part(g, 15, 9, 3, 5, sp.tank, true);
    // Под закрытым шлемом ВС волосы спереди не видны: хвост — сзади (cpDetails).
    if (sp.hairStyle === 'long' && sp.head !== 'hood' && sp.head !== 'recon') { part(g, 7, 7, 10, 7, shade(sp.hair, -0.1), true); }
  } else if (dir === 'E') {
    if (sp.tank) part(g, 5, 11, 3, 11, sp.tank, true);
    if (cpSet(sp) || sp.packHard) cpBack(g, sp, 'E');
    if (sp.pack && !sp.packHard) { part(g, 5, 14, 5, 8, sp.pack, true); if (sp.acc.has('antenna')) line(g, 6, 13, 5, 6, '#16181b'); }
  }
}
/** Сзади поверх спины: ранец, баллон, накидка. */
function backGear(u: Grid, sp: PixelSpec): void {
  if (sp.cape) { part(u, 6, 13, 12, 16, sp.cape, true); u.rect(6, 13, 12, 1, shade(sp.cape, 0.12)); }
  if (sp.energy) {
    legionBackN(u, sp);
    return;
  }
  if (cpSet(sp) || sp.packHard) cpBack(u, sp, 'N');
  if (sp.pack && !sp.packHard) {
    part(u, 8, 14, 8, 9, sp.pack, true);
    u.rect(9, 17, 6, 1, shade(sp.pack, -0.15));
    if (sp.acc.has('antenna')) line(u, 14, 14, 15, 6, '#16181b');
  }
  if (sp.tank) { part(u, 9, 12, 6, 10, sp.tank, true); u.rect(9, 15, 6, 1, shade(sp.tank, -0.2)); }
}

// ——— Голова ———
/** Лицо без мимики (моргание и рот — поверх, pixelPawn.faceOverlay). */
function faceS(u: Grid, sp: PixelSpec): void {
  const sk = sp.skin;
  if (sp.stubble) { u.rect(9, 10, 6, 2, shade(sk, -0.12)); u.rect(10, 11, 4, 1, shade(sk, -0.18)); }
  u.set(10, 8, INK);
  u.set(13, 8, INK);
  u.set(10, 7, shade(sp.hair, 0.05));
  u.set(13, 7, shade(sp.hair, 0.05));
  u.set(12, 9, shade(sk, -0.12));
  if (sp.wrinkles) { u.set(9, 9, shade(sk, -0.14)); u.set(14, 9, shade(sk, -0.14)); }
  if (sp.freckles) { u.set(10, 9, '#c08a6a'); u.set(13, 9, '#c08a6a'); }
  u.rect(11, 10, 2, 1, shade(sk, -0.3));
  if (sp.glasses) {
    u.rect(9, 8, 2, 1, '#9ab4cc');
    u.rect(13, 8, 2, 1, '#9ab4cc');
    u.rect(11, 8, 2, 1, '#2a2622');
    u.set(9, 8, '#2a2622');
    u.set(14, 8, '#2a2622');
  }
}
function faceE(u: Grid, sp: PixelSpec): void {
  const sk = sp.skin;
  u.set(16, 8, sk);
  u.set(16, 9, shade(sk, -0.12));
  if (sp.stubble) u.rect(13, 10, 3, 2, shade(sk, -0.12));
  u.set(14, 8, INK);
  u.set(14, 7, shade(sp.hair, 0.05));
  u.set(15, 10, shade(sk, -0.3));
  if (sp.wrinkles) u.set(13, 9, shade(sk, -0.14));
  u.set(11, 8, shade(sk, -0.16));
  if (sp.glasses) { u.rect(14, 8, 2, 1, '#9ab4cc'); u.rect(11, 8, 3, 1, '#2a2622'); }
}
function hairS(u: Grid, sp: PixelSpec, back: boolean): void {
  if (civilHair(u, sp, back ? 'N' : 'S')) return;
  const h = sp.hair;
  const st = sp.hairStyle;
  if (st === 'bald') {
    if (back) u.rect(9, 5, 6, 1, shade(sp.skin, 0.1));
    return;
  }
  if (!back) {
    u.rect(9, 4, 6, 1, h);
    u.rect(8, 5, 8, 1, h);
    u.set(8, 6, h);
    u.set(15, 6, h);
    if (st === 'messy') { u.set(9, 3, h); u.set(12, 3, h); u.set(14, 3, h); u.rect(9, 6, 3, 1, h); }
    if (st === 'long') { u.rect(7, 6, 2, 7, h); u.rect(15, 6, 2, 7, h); u.set(7, 6, shade(h, 0.1)); }
    if (st === 'bun') part(u, 10, 2, 4, 2, h, true);
  } else {
    part(u, 8, 4, 8, st === 'long' ? 9 : 7, h, true);
    if (st === 'long') part(u, 7, 7, 10, 7, h, true);
    if (st === 'messy') { u.set(9, 3, h); u.set(12, 3, h); u.set(14, 3, h); }
    if (st === 'bun') part(u, 10, 2, 4, 3, h, true);
  }
}
function hairE(u: Grid, sp: PixelSpec): void {
  if (civilHair(u, sp, 'E')) return;
  const h = sp.hair;
  const st = sp.hairStyle;
  if (st === 'bald') return;
  u.rect(10, 4, 5, 1, h);
  u.rect(9, 5, 7, 1, h);
  u.rect(9, 6, 2, 3, h);
  if (st === 'messy') { u.set(11, 3, h); u.set(13, 3, h); u.rect(14, 6, 2, 1, h); }
  if (st === 'long') part(u, 8, 6, 3, 8, h, true);
  if (st === 'bun') part(u, 7, 4, 3, 3, h, true);
}

function maskS(u: Grid, sp: PixelSpec, back: boolean): void {
  // Медицинская маска следователя сзади не видна.
  if (back && sp.agent?.face === 'mask') return;
  const f = sp.face;
  if (!f) return;
  if (back) {
    if (f === 'balaclava') part(u, 8, 5, 8, 7, sp.faceColor, true);
    else if (f === 'scarf') part(u, 10, 10, 4, 2, sp.faceColor);
    else u.rect(8, 8, 8, 1, C.strap);
    return;
  }
  switch (f) {
    case 'gas':
      part(u, 9, 7, 6, 5, sp.faceColor, true);
      u.rect(9, 8, 2, 2, GLASS);
      u.rect(13, 8, 2, 2, GLASS);
      u.set(9, 8, sp.lens);
      u.set(13, 8, sp.lens);
      part(u, 11, 10, 2, 3, sp.filter);
      u.set(8, 8, C.strap);
      u.set(15, 8, C.strap);
      break;
    case 's10':
      part(u, 8, 6, 8, 6, sp.faceColor, true);
      u.rect(9, 8, 2, 1, sp.lens);
      u.rect(13, 8, 2, 1, sp.lens);
      part(u, 11, 10, 2, 2, shade(sp.faceColor, 0.15));
      part(u, 14, 10, 2, 2, sp.filter);
      u.set(15, 10, sp.filterRing);
      break;
    case 'balaclava':
      part(u, 8, 5, 8, 7, sp.faceColor, true);
      u.rect(9, 8, 6, 1, sp.skin);
      u.set(10, 8, INK);
      u.set(13, 8, INK);
      break;
    case 'scarf':
      part(u, 8, 9, 8, 3, sp.faceColor);
      u.set(12, 10, shade(sp.faceColor, -0.15));
      break;
    case 'goggles':
      u.rect(8, 7, 8, 1, C.strap);
      u.rect(9, 7, 2, 2, sp.lens);
      u.rect(13, 7, 2, 2, sp.lens);
      break;
  }
  if (sp.mouth) { part(u, 8, 9, 8, 3, sp.mouth); u.set(12, 10, shade(sp.mouth, -0.15)); }
}
function maskE(u: Grid, sp: PixelSpec): void {
  switch (sp.face) {
    case 'gas':
      part(u, 12, 7, 4, 5, sp.faceColor);
      u.rect(14, 8, 2, 1, GLASS);
      u.set(14, 8, sp.lens);
      part(u, 16, 10, 2, 2, sp.filter);
      u.rect(10, 8, 2, 1, C.strap);
      break;
    case 's10':
      part(u, 11, 6, 5, 6, sp.faceColor);
      u.rect(14, 8, 2, 1, sp.lens);
      part(u, 12, 10, 2, 2, sp.filter);
      u.set(12, 10, sp.filterRing);
      part(u, 16, 9, 1, 2, shade(sp.faceColor, 0.15));
      break;
    case 'balaclava':
      part(u, 9, 5, 7, 7, sp.faceColor, true);
      u.rect(13, 8, 3, 1, sp.skin);
      u.set(14, 8, INK);
      break;
    case 'scarf':
      part(u, 12, 9, 5, 3, sp.faceColor);
      break;
    case 'goggles':
      u.rect(9, 7, 5, 1, C.strap);
      u.rect(14, 7, 2, 2, sp.lens);
      break;
    default:
      break;
  }
  if (sp.mouth) part(u, 12, 9, 5, 3, sp.mouth);
}

/** Головной убор или шлем: спереди (S), сзади (N), сбоку (E). */
function headgear(u: Grid, sp: PixelSpec, dir: BodyDir): void {
  const k = sp.head;
  if (!k || civilHat(u, sp, dir)) return;
  const H = sp.headColor;
  const T = sp.headTrim;
  const back = dir === 'N';
  const side = dir === 'E';
  const dk = (c: string, v = -0.2) => shade(c, v);
  const camo: Pattern | undefined = sp.headCamo?.length
    ? (x, y) => {
        const h = ((Math.floor(x / 2) * 73856093) ^ (Math.floor(y / 2) * 19349663)) >>> 0;
        const v = h % (sp.headCamo!.length + 3);
        return v < sp.headCamo!.length ? sp.headCamo![v] : null;
      }
    : undefined;
  switch (k as HeadGear) {
    case 'ushanka':
      if (side) { part(u, 8, 2, 9, 4, H, true); part(u, 8, 5, 9, 2, T); part(u, 10, 7, 3, 4, T, true); part(u, 8, 7, 2, 4, T); }
      else if (back) { part(u, 7, 2, 10, 4, H, true); part(u, 7, 5, 10, 6, T, true); }
      else { part(u, 7, 2, 10, 4, H, true); part(u, 7, 5, 10, 2, T); part(u, 6, 6, 2, 5, T, true); part(u, 16, 6, 2, 5, T, true); }
      break;
    case 'beanie':
      if (side) { part(u, 9, 2, 7, 4, H, true); part(u, 8, 5, 8, 2, dk(H, -0.12)); }
      else { part(u, 8, 2, 8, 4, H, true); part(u, 7, 5, 10, 2, dk(H, -0.12)); for (let x = 8; x < 16; x += 2) u.set(x, 3, dk(H, -0.1)); }
      if (sp.headTrim && sp.headTrim !== dk(H, -0.3)) part(u, side ? 11 : 11, 0, 2, 2, T, false);
      break;
    case 'kerchief':
      if (side) { part(u, 9, 3, 7, 4, H, true); part(u, 9, 7, 4, 4, H); part(u, 7, 10, 3, 3, H); u.set(11, 4, T); u.set(14, 5, T); u.set(10, 8, T); }
      else if (back) { part(u, 8, 3, 8, 9, H, true); part(u, 10, 12, 4, 2, H); for (const [x, y] of [[10, 4], [13, 5], [9, 7], [14, 8], [11, 10], [13, 11]]) u.set(x, y, T); }
      else { part(u, 8, 3, 8, 4, H, true); u.rect(8, 7, 1, 4, H); u.rect(15, 7, 1, 4, dk(H)); part(u, 10, 12, 4, 1, H); for (const [x, y] of [[10, 4], [13, 5], [9, 6], [14, 3]]) u.set(x, y, T); }
      break;
    case 'flatcap':
      if (side) { part(u, 9, 3, 7, 3, H, true); part(u, 14, 5, 4, 1, dk(H, -0.25)); }
      else { part(u, 8, 3, 8, 3, H, true); if (!back) part(u, 7, 5, 10, 2, dk(H, -0.25)); else u.rect(8, 5, 8, 1, dk(H)); }
      break;
    case 'beret':
      if (side) { part(u, 8, 3, 9, 3, H, true); u.set(7, 5, H); }
      else { part(u, 7, 3, 10, 3, H, true); u.set(16, 5, H); u.set(11, 2, dk(H)); }
      break;
    case 'fedora':
    case 'bowler':
      if (side) { part(u, 10, 1, 6, 4, H, k === 'bowler'); u.rect(10, 4, 6, 1, T); part(u, 7, 5, 11, 1, dk(H, -0.15)); }
      else { part(u, 9, 1, 6, 4, H, k === 'bowler'); u.rect(9, 4, 6, 1, T); part(u, k === 'fedora' ? 6 : 7, 5, k === 'fedora' ? 12 : 10, 1, dk(H, -0.15)); if (k === 'fedora') u.rect(11, 1, 2, 1, dk(H, -0.15)); }
      break;
    case 'pillbox':
      part(u, side ? 11 : 10, 3, 4, 2, H);
      if (!back) for (const [x, y] of side ? [[13, 5], [15, 6], [14, 7]] : [[9, 5], [11, 6], [13, 5], [14, 7], [10, 7]]) u.set(x, y, T);
      break;
    case 'tophat':
      if (side) { part(u, 10, -3, 6, 8, H); u.rect(10, 3, 6, 1, T); part(u, 8, 5, 10, 1, dk(H, -0.1)); }
      else { part(u, 9, -3, 6, 8, H); u.rect(9, 3, 6, 1, T); part(u, 7, 5, 10, 1, dk(H, -0.1)); }
      break;
    case 'hood':
      if (side) { part(u, 8, 3, 8, 4, H, true); part(u, 8, 7, 4, 6, H); part(u, 15, 4, 1, 3, dk(H)); }
      else if (back) { part(u, 7, 3, 10, 11, H, true); u.rect(11, 2, 2, 1, H); }
      else { part(u, 7, 3, 10, 3, H, true); part(u, 7, 6, 2, 7, H); part(u, 15, 6, 2, 7, dk(H, -0.1)); part(u, 8, 12, 8, 2, H); u.rect(9, 6, 6, 1, shade(sp.skin, -0.3)); }
      break;
    case 'cap':
      if (side) { part(u, 9, 3, 7, 3, H, true); part(u, 15, 5, 3, 1, dk(H, -0.3)); }
      else { part(u, 8, 3, 8, 3, H, true); if (!back) part(u, 8, 6, 8, 1, dk(H, -0.3)); else u.rect(9, 6, 6, 1, dk(H)); }
      break;
    case 'chef':
      if (side) { part(u, 9, -1, 7, 6, H, true); u.rect(9, 4, 7, 1, dk(H, -0.06)); }
      else { part(u, 8, -1, 8, 6, H, true); u.rect(8, 4, 8, 1, dk(H, -0.06)); u.set(11, 0, dk(H, -0.08)); }
      break;
    case 'bandana':
      if (side) { part(u, 9, 3, 7, 3, H, true); u.rect(7, 5, 2, 1, H); u.set(7, 6, H); }
      else { part(u, 8, 3, 8, 3, H, true); if (back) { part(u, 11, 6, 2, 2, H); } }
      break;
    case 'flak':
      cpHelmet(u, sp, dir);
      break;
    case 'peaked':
      if (side) { part(u, 8, 2, 9, 3, H, true); u.rect(9, 5, 7, 1, T); part(u, 14, 6, 4, 1, '#0e1013'); }
      else { part(u, 7, 2, 10, 3, H, true); u.rect(8, 5, 8, 1, T); if (!back) { part(u, 8, 6, 8, 1, '#0e1013'); u.rect(11, 3, 2, 1, '#d9b24a'); } }
      break;
    case 'cadet':
      if (side) { part(u, 9, 3, 7, 2, H); u.set(15, 2, H); }
      else { part(u, 9, 3, 6, 2, H); u.rect(10, 2, 4, 1, dk(H, -0.1)); }
      break;
    case 'recon':
      cpHelmet(u, sp, dir);
      break;
    case 'marine':
      helmetLegion(u, sp, dir);
      break;
    case 'mich':
      helmetMich(u, sp, dir, camo);
      break;
    case 'fieldcap':
      if (side) { part(u, 9, 2, 7, 4, H, true); part(u, 15, 5, 3, 1, dk(H, -0.25)); }
      else { part(u, 8, 2, 8, 4, H, true); if (!back) part(u, 8, 6, 8, 1, dk(H, -0.25)); }
      break;
  }
}

/** Голова целиком: волосы, лицо, маска, убор; ошейник и шея. */
function headS(u: Grid, sp: PixelSpec, back: boolean): void {
  const fullHelmet = sp.head === 'recon' || sp.head === 'marine';
  // Под закрытым шлемом шея — в подшлемнике (тон формы), не кожа.
  u.rect(10, 12, 4, 1, fullHelmet ? shade(sp.top, -0.3) : shade(sp.skin, -0.2));
  if (!fullHelmet) {
    part(u, 8, 5, 8, 7, sp.skin, true);
    if (!back) { faceS(u, sp); civilFace(u, sp, 'S'); }
    hairS(u, sp, back);
    maskS(u, sp, back);
  }
  if (sp.beacon) { u.rect(9, 12, 6, 1, sp.beacon[0]); if (!back) u.set(11, 12, sp.beacon[1]); }
  headgear(u, sp, back ? 'N' : 'S');
  if (sp.agent) agentHead(u, sp, back ? 'N' : 'S');
  helmetMark(u, sp);
  neckS(u, sp, back);
}
function headE(u: Grid, sp: PixelSpec): void {
  const fullHelmet = sp.head === 'recon' || sp.head === 'marine';
  u.rect(10, 12, 3, 1, fullHelmet ? shade(sp.top, -0.3) : shade(sp.skin, -0.2));
  if (!fullHelmet) {
    part(u, 9, 5, 7, 7, sp.skin, true);
    faceE(u, sp);
    civilFace(u, sp, 'E');
    hairE(u, sp);
    maskE(u, sp);
  }
  if (sp.beacon) { u.rect(10, 12, 5, 1, sp.beacon[0]); u.set(14, 12, sp.beacon[1]); }
  headgear(u, sp, 'E');
  if (sp.agent) agentHead(u, sp, 'E');
  helmetMark(u, sp);
  neckE(u, sp);
}
/** Опознавательная лента десанта: строки PIXEL.mark.rows убора перекрашены (края — в тени); без убора — не рисуем. */
function helmetMark(u: Grid, sp: PixelSpec): void {
  if (!sp.mark || !sp.head) return;
  for (const y of PIXEL.mark.rows) {
    let x0 = -1;
    let x1 = -1;
    for (let x = 4; x <= 19; x++) {
      if (!u.get(x, y)) continue;
      if (x0 < 0) x0 = x;
      x1 = x;
    }
    if (x0 < 0) continue;
    for (let x = x0; x <= x1; x++) u.set(x, y, x === x0 || x === x1 ? shade(sp.mark, PIXEL.mark.edge) : sp.mark);
  }
}
/** Под бронёй на груди: галстук (и костюма), бабочка, жемчуг — бронежилет их закрывает. */
function neckUnderS(u: Grid, sp: PixelSpec, back: boolean): void {
  if (back || civilNeck(u, sp, 'S')) return;
  const c = sp.neckColor;
  if (sp.tie) { u.rect(11, 13, 2, 1, sp.tie); u.rect(11, 14, 1, 6, sp.tie); }
  if (sp.neck === 'tie') { u.rect(11, 13, 2, 1, c); u.rect(11, 14, 1, 6, c); }
  if (sp.neck === 'bow') { u.rect(10, 13, 4, 1, c); u.set(11, 13, shade(c, -0.2)); }
  if (sp.neck === 'pearls') for (let x = 9; x < 15; x += 2) u.set(x, 13, '#f2efe6');
}
/** Поверх всего на шее: шарф и шаль (их носят поверх бронежилета). */
function neckS(u: Grid, sp: PixelSpec, back: boolean): void {
  civilCollar(u, sp, back ? 'N' : 'S');
  if (civilScarf(u, sp, back ? 'N' : 'S')) return;
  const c = sp.neckColor;
  if (sp.neck === 'scarf') {
    part(u, 9, 12, 6, 2, c);
    if (!back) part(u, 13, 14, 2, 4, shade(c, -0.08));
  } else if (sp.neck === 'shawl') part(u, 6, 13, 12, 3, c, true);
}
function neckUnderE(u: Grid, sp: PixelSpec): void {
  if (civilNeck(u, sp, 'E')) return;
  const c = sp.neckColor;
  if (sp.tie) u.rect(15, 13, 1, 5, sp.tie);
  if (sp.neck === 'tie') u.rect(15, 13, 1, 5, c);
  if (sp.neck === 'bow') u.rect(15, 13, 1, 1, c);
}
function neckE(u: Grid, sp: PixelSpec): void {
  civilCollar(u, sp, 'E');
  if (civilScarf(u, sp, 'E')) return;
  const c = sp.neckColor;
  if (sp.neck === 'scarf') { part(u, 10, 12, 6, 2, c); part(u, 8, 13, 2, 4, shade(c, -0.08)); }
  if (sp.neck === 'shawl') part(u, 9, 13, 8, 3, c, true);
}

/** Ноги на сторону и позу (без контура). */
export function paintLegs(sp: PixelSpec, dir: BodyDir, pose: LegPose): Grid {
  const g = newGrid();
  if (dir === 'E') legsE(g, sp, pose);
  else legsSN(g, sp, pose, dir === 'N');
  return g;
}

/** Одна нога сбоку, стоя (для тела, что падает по суставам): дальняя или ближняя. */
export function paintLegE(sp: PixelSpec, far: boolean): Grid {
  const g = newGrid();
  legE(g, sp, far ? 11 : 10, 0, 0, far, legCloth(sp));
  return g;
}

/** Руки по бокам спереди или сзади (флаги ARM_A, ARM_B) — в позе ног (мах в шаг, короче присев и сидя). */
export function paintArmsSN(sp: PixelSpec, dir: 'S' | 'N', pose: LegPose, arms: number): Grid {
  const g = newGrid();
  restArmsSN(g, sp, pose, dir === 'N', arms);
  return g;
}

/** Рука сбоку: дальняя (за корпусом, темнее) или ближняя. */
export function paintArmE(sp: PixelSpec, pose: LegPose, far: boolean): Grid {
  const g = newGrid();
  restArmsE(g, sp, pose, far);
  return g;
}

/** Корпус и голова (без рук и ног): за спиной, одежда, броня, навесное, голова. */
export function paintUpper(sp: PixelSpec, dir: BodyDir): Grid {
  const u = newGrid();
  behind(u, sp, dir);
  // Слои: одежда и её мелочи → броня → за спиной (сзади) → навесное поверх брони → голова, шарф.
  if (dir === 'E') {
    torsoE(u, sp);
    clothE(u, sp);
    armorE(u, sp);
    if (sp.agent && sp.agent.on !== 'coat') agentSuit(u, sp, 'E');
    gearE(u, sp);
    headE(u, sp);
  } else {
    const back = dir === 'N';
    torsoS(u, sp, back);
    clothS(u, sp, back);
    armorS(u, sp, back);
    if (sp.agent && sp.agent.on !== 'coat') agentSuit(u, sp, dir);
    if (back) backGear(u, sp);
    gearS(u, sp, back);
    headS(u, sp, back);
  }
  return u;
}

/** Столбец рисунка, который виден в столбце x строки y, когда середина ушла вбок на side пикселей (со знаком). */
export function turnedFrom(x: number, y: number, side: number): number {
  const Q = PIXEL.turn;
  const head = y < Q.neck;
  const d = x - Q.cx;
  const d1 = Math.abs(d);
  const w = head ? (d1 < Q.radius.head ? Math.cos((d1 / Q.radius.head) * (Math.PI / 2)) : 0) : Math.max(0, Math.min(1, (Q.radius.body - d1) / Q.edge));
  return Math.round(x - side * w);
}
/** На сколько уходит середина вполоборота: голова, грудь, спина (со спины — в другую сторону). */
export function turnShift(y: number, dir: BodyDir, turn: number): number {
  const S = PIXEL.turn.shift;
  if (dir === 'N') return -turn * S.back;
  return turn * (y < PIXEL.turn.neck ? S.head : S.front);
}
/** Куда уходит столбец x вполоборота (глаза, рот, антенны — точки поверх спрайта). */
export function turnedTo(x: number, y: number, side: number): number {
  let best = x;
  let gap = Infinity;
  for (let k = x - 4; k <= x + 4; k++) {
    const g = Math.abs(turnedFrom(k, y, side) - x) + Math.abs(k - x) * 0.01;
    if (g < gap) { gap = g; best = k; }
  }
  return best;
}
/** Рисунок спереди или сзади, повёрнутый вполоборота: со спины середина уходит в другую сторону. */
export function turned(src: Grid, dir: BodyDir, turn: number): Grid {
  const g = src.blank();
  for (let y = 0; y < src.h; y++) {
    const side = turnShift(y - src.oy, dir, turn);
    for (let x = 0; x < src.w; x++) {
      const c = src.px(turnedFrom(x - src.ox, y - src.oy, side) + src.ox, y);
      if (c) g.put(x, y, c);
    }
  }
  return g;
}

/** Корпус с головой вполоборота; буквы на спине следователя — свои, у́же: сжатые вместе со спиной не читаются. */
export function paintUpperTurned(sp: PixelSpec, dir: BodyDir, turn: number): Grid {
  const letters = dir === 'N' && agentLettered(sp);
  const g = turned(paintUpper(letters ? { ...sp, agent: { ...sp.agent!, letters: 'none' } } : sp, dir), dir, turn);
  if (letters) agentTurnedLetters(g, turnedTo(12, 17, -turn));
  return g;
}

/** Наплечники ВС отдельной сеткой — поверх ближней руки сбоку и рук к оружию; нет их — null. */
/**
 * Корпус вполоборота turn, а голова — head (−1, 0, 1): стоящий оглядывается. В профиль head = 1 — лицом вполоборота к нам.
 * Голова — строки выше шеи (PIXEL.turn.neck) из рисунка нужной стороны.
 */
export function paintUpperLook(sp: PixelSpec, dir: BodyDir, turn: number, head: number): Grid {
  const g = turn ? paintUpperTurned(sp, dir, turn) : paintUpper(sp, dir);
  const from: BodyDir = dir === 'E' ? 'S' : dir;
  const src = head ? paintUpperTurned(sp, from, head) : paintUpper(sp, from);
  const L = PIXEL.rest.look;
  const dx = dir === 'E' ? L.dx : 0;
  const neck = (dir === 'E' ? L.neck : PIXEL.turn.neck) + g.oy;
  const top = newGrid();
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
    const c = y < neck ? src.px(x - dx, y) : g.px(x, y);
    if (c) top.put(x, y, c);
  }
  return top;
}

export function paintCaps(sp: PixelSpec, dir: BodyDir): Grid | null {
  if (!cpSet(sp)) return null;
  const u = newGrid();
  cpCaps(u, sp, dir);
  return u;
}

/** Накидка за спиной (позади рук и ног); сзади накидка — часть корпуса. Нет накидки — null. */
export function paintBack(sp: PixelSpec, dir: BodyDir): Grid | null {
  if (!sp.cape || dir === 'N') return null;
  const g = newGrid();
  if (dir === 'S') part(g, 5, 13, 14, 15, shade(sp.cape, -0.1), true);
  else part(g, 6, 13, 5, 15, shade(sp.cape, -0.1), true);
  return g;
}

/** Где на голове глаза и рот (моргание и речь поверх корпуса): спереди и сбоку; лица не видно — null. */
export function faceSpots(sp: PixelSpec, dir: BodyDir, turn = 0): { eyes: [number, number][]; mouth: [number, number] } | null {
  if (dir === 'N' || sp.head === 'recon' || sp.head === 'marine') return null;
  if ((sp.face && sp.face !== 'goggles') || sp.mouth) return null;
  if (dir === 'E') return { eyes: sp.face ? [] : [[14, 8]], mouth: [15, 10] };
  const at = (x: number, y: number): [number, number] => [turn ? turnedTo(x, y, turnShift(y, dir, turn)) : x, y];
  return { eyes: sp.face ? [] : [at(10, 8), at(13, 8)], mouth: at(turn > 0 ? 12 : 11, 10) };
}
