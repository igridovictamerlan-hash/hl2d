/**
 * Сборка пиксельной пешки на кадр: тело — один спрайт (ноги, опущенные руки, корпус с головой; корпус со сдвигом
 * присел / сидит / выдох — целыми пикселями силуэта), подскок в шаг и бег — всей пешкой, плавно, целыми экранными
 * пикселями. Части тела (ноги и руки — общие у пешек в одинаковой одежде, корпус — свой у внешности и стороны) — в
 * кэше сеток, кадры — в кэше спрайтов (pixelSprites). Руки к делу — те же анимации poses.ts (ест, курит,
 * жестикулирует, бьёт, бросает, перезаряжает), записанные «вместо рисования», — отдельным спрайтом поверх. Ствол —
 * модель игры тонким контуром (pixelWeapons), кисти — поверх. Моргание и речь — пиксели поверх лица.
 * Описание — docs/rendering.md «Пиксельные пешки».
 */
import { PAWN, bodySizeOf } from '../../config/pawns';
import { WEAPON_POSE } from '../../config/weaponSprites';
import { PIXEL } from '../../config/pixelPawns';
import { GORE } from '../../config/gore';
import { MELEE_LOOK } from '../../config/melee';
import { CUSTODY } from '../../config/cuffs';
import { WEAPON_SPRITES } from '../../config/weaponSprites';
import { Grid, line, lum, outline, part, shade, type Pattern } from './grid';
import { civilSleeve, sleeveKey } from './civilWear';
import { ARM_A, ARM_B, faceSpots, newGrid, paintArmE, paintArmTurn, paintArmsSN, paintBack, paintCaps, paintLegs, paintUpper, paintUpperTurned, shoulders, sleeveOf, paintUpperLook, turnShift, turned, turnedTo, type BodyDir, type Legs } from './pixelBody';
import { cpCapsKey, cpThin } from './cpGear';
import { pixelSpecOf, type PixelSpec } from './pixelSpec';
import { drawGun, gunPoint } from './pixelWeapons';
import { EMPTY, SpriteCache, type Sprite } from './pixelSprites';
import { composer } from './composer';
import { LruCache } from '../../core/spriteCache';
import type { PawnDir, PawnLook } from '../PawnRenderer';
import type { BloodMarks } from '../wounds';
import { forePoint, type GunHold } from './gunStance';
import type { RestLegs } from '../../config/rest';
import { STANCE } from '../../config/stance';
import { isJoint, isStep, legsPose } from './jointLegs';
import { drawBag, type Bag } from './bag';

/**
 * Кисть к делу. Стоящему вольно (restPose.ts) заданы и рука (arm), и локоть (ex, ey — середина); hide — кисть не видна (карман, за
 * спиной), dim — рука под другой рукой, темнее.
 */
export interface Hand { x: number; y: number; color: string; arm?: 'A' | 'B'; ex?: number; ey?: number; hide?: boolean; /** Кисть сбоку от корпуса: видна и со спины. */ out?: boolean; dim?: boolean; /** Кулак к нам — крупнее. */ big?: boolean; /** Браслет наручников на запястье — цвет. */ cuff?: string }
export interface Stick { x0: number; y0: number; x1: number; y1: number; color: string }
export interface Box { x: number; y: number; w: number; h: number; color: string }
export type { GunHold } from './gunStance';

/** Кадр пешки: сторона, ноги, сдвиг корпуса, мимика, ствол, руки к делу и предметы (координаты силуэта). */
export interface PixelFrame {
  dir: PawnDir;
  /** Вполоборота (только S и N): −1 — к западу, 1 — к востоку, 0 — прямо. */
  turn: number;
  legs: Legs;
  frame: number;
  /** Ноги идут не туда, куда корпус (боком, целясь): своя сторона и поворот; null — как корпус. */
  legDir: PawnDir | null;
  legTurn: number;
  /** Корпус, руки и ствол над ногами: сдвиг в пикселях силуэта (дробный; x — вперёд по взгляду сбоку). */
  bodyX: number;
  bodyY: number;
  blink: boolean;
  talk: boolean;
  gun: GunHold | null;
  hands: Hand[];
  sticks: Stick[];
  boxes: Box[];
  /** Чемодан в опущенной руке (bag.ts) или null. */
  bag: Bag | null;
  /** Перезаряжает: последняя рука к делу — вместо руки на цевье (идёт к поясу за магазином). */
  reload: boolean;
  /** В траншее и за прилавком (desk — руки лежат на нём, их не резать) — срезать ниже строки (координаты силуэта). */
  cut: number | null;
  desk: boolean;
  /** Крен, рад: поворот всей пешки вокруг подошв (по ходу, покачивание в шаг; плюс — по часовой). */
  lean: number;
  /** Кровь на одежде раненого (entities/wounds.ts) или null. */
  blood: BloodMarks | null;
  /** Стоит вольно (restPose.ts): ноги, корпус ниже ногами (sink) и вбок от них (sway), голова повёрнута (look), руки поверх спины. */
  rest: RestLegs;
  sink: number;
  sway: number;
  look: number;
  over: boolean;
  /** Согнут в поясе: голова вперёд на столько пикселей (минус — откинулся). */
  hunch: number;
  /** Кадр нужен сразу, прежний не показывать (игрок: его видно вблизи, рывок и присед — без задержек). */
  exact: boolean;
}

export function newFrame(): PixelFrame {
  return { dir: 'S', turn: 0, legs: 'stand', frame: 0, rest: '', sink: 0, sway: 0, look: 0, over: false, hunch: 0, exact: false, desk: false, legDir: null, legTurn: 0, bodyX: 0, bodyY: 0, blink: false, talk: false, gun: null, hands: [], sticks: [], boxes: [], bag: null, reload: false, cut: null, lean: 0, blood: null };
}

// ——— Перевод координат ———
const PX = PAWN.scale / PIXEL.unit;
const FIST_BIG = MELEE_LOOK.fists.r * MELEE_LOOK.fists.near - 0.01;
/**
 * Точки рук и предметов из poses.ts — в единицах фасолины (центр 0, рот −4.6, плечи −4.5, кисть у пояса 5.5, ступни
 * 14.2). У пиксельной пешки голова меньше и выше, поэтому высота переводится по опорным точкам, ширина — масштабом.
 */
const Y_MAP: readonly [number, number][] = [[-18, 2], [-10.5, 8], [-4, 11], [-2, 14], [6, 21.5], [14.2, 32]];
export function unitY(uy: number): number {
  const M = Y_MAP;
  if (uy <= M[0][0]) return M[0][1] + (uy - M[0][0]) * PX;
  for (let i = 1; i < M.length; i++) {
    if (uy <= M[i][0]) {
      const t = (uy - M[i - 1][0]) / (M[i][0] - M[i - 1][0]);
      return M[i - 1][1] + (M[i][1] - M[i - 1][1]) * t;
    }
  }
  return M[M.length - 1][1] + (uy - M[M.length - 1][0]) * PX;
}
export function unitX(ux: number): number {
  return PIXEL.cx + ux * PX;
}

/**
 * Запись рук и предметов вместо рисования: функции poses.ts и meleePose.ts рисуют руки кружками и предметы
 * линиями и прямоугольниками — здесь те же вызовы запоминаются (в единицах фасолины), а пиксельная пешка рисует
 * по ним руки от плеча, предметы — пикселями. Контур (цвет обводки) не записывается.
 */
export class HandRecorder {
  hands: Hand[] = [];
  sticks: Stick[] = [];
  boxes: Box[] = [];
  fillStyle: string = '';
  strokeStyle: string = '';
  lineWidth = 1;
  lineCap = 'butt';
  lineJoin = 'miter';
  globalAlpha = 1;
  private arcs: number[] = [];
  private path: number[] = [];
  reset(): void {
    this.hands.length = 0;
    this.sticks.length = 0;
    this.boxes.length = 0;
    this.arcs.length = 0;
    this.path.length = 0;
  }
  beginPath(): void {
    this.arcs.length = 0;
    this.path.length = 0;
  }
  /** Радиус больше обычного (config/melee.ts fists.near) — кулак к нам, крупнее. */
  arc(x: number, y: number, r = 0): void {
    this.arcs.push(x, y, r);
  }
  moveTo(x: number, y: number): void {
    this.path.length = 0;
    this.path.push(x, y);
  }
  lineTo(x: number, y: number): void {
    this.path.push(x, y);
  }
  closePath(): void {}
  fill(): void {
    for (let i = 0; i < this.arcs.length; i += 3) this.hands.push({ x: this.arcs[i], y: this.arcs[i + 1], color: this.fillStyle, big: this.arcs[i + 2] >= FIST_BIG });
    this.arcs.length = 0;
  }
  stroke(): void {
    const p = this.path;
    if (p.length >= 4 && this.strokeStyle !== PAWN.outline && this.strokeStyle !== WEAPON_POSE.outline) {
      this.sticks.push({ x0: p[0], y0: p[1], x1: p[p.length - 2], y1: p[p.length - 1], color: this.strokeStyle });
    }
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    this.boxes.push({ x, y, w, h, color: this.fillStyle });
  }
  strokeRect(): void {}
  roundRect(): void {}
  save(): void {}
  restore(): void {}
  setTransform(): void {}
  /** Как CanvasRenderingContext2D — для функций поз. */
  get ctx(): CanvasRenderingContext2D {
    return this as unknown as CanvasRenderingContext2D;
  }
  /** Переносит записанное (единицы фасолины, центр в 0) в кадр (координаты силуэта). */
  into(f: PixelFrame): void {
    for (const h of this.hands) f.hands.push({ x: unitX(h.x), y: unitY(h.y), color: h.color, big: h.big });
    for (const s of this.sticks) f.sticks.push({ x0: unitX(s.x0), y0: unitY(s.y0), x1: unitX(s.x1), y1: unitY(s.y1), color: s.color });
    for (const b of this.boxes) {
      const x0 = unitX(b.x);
      const y0 = unitY(b.y);
      f.boxes.push({ x: x0, y: y0, w: Math.max(1, unitX(b.x + b.w) - x0), h: Math.max(1, unitY(b.y + b.h) - y0), color: b.color });
    }
  }
}

// ——— Поза ———
const OFF: [number, number] = [0, 0];
/**
 * Подскок пешки в шаг и в бег (пиксели силуэта, дробно — на экран целыми экранными пикселями, плавно): выше на
 * проходе ноги (phase — доля цикла 0..1), на бегу — вынос вперёд. Один массив на все вызовы.
 */
export function bodyOffset(legs: Legs, phase: number): [number, number] {
  const B = PIXEL.bob;
  OFF[0] = 0;
  OFF[1] = 0;
  if (legs === 'walk' || legs === 'run') {
    const run = legs === 'run';
    OFF[1] = -(1 - Math.abs(Math.sin(phase * Math.PI * 2))) * (run ? B.run : B.walk);
    OFF[0] = run ? B.lean : 0;
  } else if (isStep(legs)) OFF[1] = -(1 - Math.abs(Math.sin(phase * Math.PI * 2))) * STANCE[legs].bob;
  return OFF;
}
/** Корпус и руки над ногами — целыми пикселями силуэта, в спрайте: подкат +7, сидит +3, выдох стоя (кадр 1) +1; боевые позы — config/stance.ts (присел +4). */
export function upperShift(legs: Legs, frame: number): number {
  return isJoint(legs) ? legsPose(legs, frame).drop : legs === 'slide' ? 7 : legs === 'sit' ? 3 : legs === 'stand' && frame === 1 ? 1 : 0;
}
/** Куда на экране «вперёд» у согнутого корпуса: в профиль — по взгляду, вполоборота — вбок слабее, прямо — никуда. */
const bendSide = (f: PixelFrame): number => (f.dir === 'E' ? 1 : f.dir === 'W' ? -1 : f.turn * STANCE.leg.diag);
/**
 * Согнут в поясе (hunch): сдвиг строки y корпуса, пиксели силуэта — пояс, грудь (одним куском: надписи не рвутся), голова — всё
 * дальше. side — куда вперёд (1 — вправо).
 */
export function bendAt(hunch: number, side: number, y: number): number {
  if (!hunch || !side) return 0;
  const B = STANCE.bend;
  const v = hunch * side * (y >= B.hip ? 0 : y >= B.chest ? B.waistK : y >= B.neck ? B.chestK : 1);
  return Math.sign(v) * Math.round(Math.abs(v));
}
/** Сдвиг плеч, рук и ствола у согнутого корпуса. */
export const handShift = (f: PixelFrame): number => bendAt(f.hunch, bendSide(f), 15);
/** Спереди и со спины наклон виден высотой: согнулся — ниже на пиксель. */
const bendDrop = (f: PixelFrame): number => (f.hunch >= 2 && !f.turn && (f.dir === 'S' || f.dir === 'N') ? 1 : 0);
/** Насколько корпус ниже ног: поза, просел, согнулся. */
export const bodyDrop = (f: PixelFrame): number => upperShift(f.legs, f.frame) + f.sink + bendDrop(f);
/** Стоя — на выдохе (своя фаза у каждого): кадр 1. */
export function breathing(now: number, id: number): boolean {
  return Math.sin((now / PAWN.anim.idle.breathePeriod) * Math.PI * 2 + id * 1.7) > PIXEL.breathe;
}

/** Плечо руки (верх-лево кисти 2×2): S/N — левое и правое на экране, сбоку — ближнее (A) и дальнее (B); W — зеркально. */
function shoulderOf(dir: PawnDir, turn: number, arm: 'A' | 'B'): [number, number] {
  // Вполоборота плечи ближе к середине.
  if (turn && (dir === 'S' || dir === 'N')) return [arm === 'A' ? 6 : 16, 14];
  const [a, b] = shoulders(dir === 'W' ? 'E' : dir);
  const p = arm === 'A' ? a : b;
  return dir === 'W' ? [2 * PIXEL.cx - p[0] - 1, p[1]] : [p[0], p[1]];
}

const EL: [number, number] = [0, 0];
/**
 * Локоть руки от плеча к кисти: чем ближе кисть, тем сильнее согнут — вниз и наружу (out — куда на экране «от
 * корпуса»); вытянутая рука — прямая.
 */
export function elbowOf(from: readonly [number, number], hx: number, hy: number, out: number): [number, number] {
  const A = PIXEL.arm;
  const dx = hx - from[0];
  const dy = hy - from[1];
  const d = Math.hypot(dx, dy);
  EL[0] = from[0] + dx / 2;
  EL[1] = from[1] + dy / 2;
  if (d < 1 || d >= A.upper + A.fore) return EL;
  let nx = -dy / d;
  let ny = dx / d;
  // Опущенная рука (сгиб ушёл бы вбок, крылом) — почти прямая.
  const h = Math.min(A.bend, Math.sqrt(Math.max(0, A.upper * A.upper - (d * d) / 4))) * (A.flat + (1 - A.flat) * Math.abs(ny));
  if (ny + nx * out * 0.7 < 0) {
    nx = -nx;
    ny = -ny;
  }
  EL[0] += nx * h;
  EL[1] += ny * h;
  return EL;
}
/** Ткань рукава (вязка, клетка, полоски) поверх руки, нарисованной тоном col: тон руки сохраняется. */
function weave(g: Grid, col: string, own: string, cloth: Pattern, x0: number, y0: number, x1: number, y1: number): void {
  const low = shade(col, -0.1);
  const k = lum(own) ? lum(col) / lum(own) - 1 : 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const was = g.get(x, y);
    if (was !== col && was !== low) continue;
    const c = cloth(x, y);
    if (c) g.set(x, y, shade(c, Math.round((k + (was === low ? -0.1 : 0)) * 100) / 100));
  }
}
function drawArm(g: Grid, sp: PixelSpec, from: [number, number], hand: Hand, far: boolean, marks: boolean, out: number): void {
  const col = shade(sleeveOf(sp), far ? -0.3 : hand.dim ? -0.22 : 0);
  const hx = Math.round(hand.x - 1);
  const hy = Math.round(hand.y - 1);
  const [ex, ey] = hand.ex === undefined ? elbowOf(from, hx, hy, out) : [Math.round(hand.ex - 1), Math.round(hand.ey! - 1)];
  line(g, from[0], from[1], ex, ey, col, PIXEL.arm.w);
  // Предплечье чуть темнее плеча — виден сгиб.
  line(g, ex, ey, hx, hy, shade(col, -0.1), PIXEL.arm.w);
  const cloth = civilSleeve(sp, true);
  if (cloth) weave(g, col, sleeveOf(sp), cloth, Math.min(from[0], ex, hx), Math.min(from[1], ey, hy), Math.max(from[0], ex, hx) + PIXEL.arm.w, Math.max(from[1], ey, hy) + PIXEL.arm.w);
  // Наручи силовой брони — на предплечье, у кисти.
  if (sp.bracers) line(g, (ex + hx) / 2, (ey + hy) / 2, hx, hy, shade(sp.bracers, far ? -0.3 : 0), PIXEL.arm.w);
  if (marks && sp.band) {
    const bx = Math.round(from[0] + (ex - from[0]) * 0.5);
    const by = Math.round(from[1] + (ey - from[1]) * 0.5);
    g.rect(bx, by, 2, 2, sp.band);
  }
}
function drawHand(g: Grid, hand: Hand, far: boolean): void {
  if (hand.hide) return;
  const w = PIXEL.arm.hand + (hand.big ? 1 : 0);
  part(g, Math.round(hand.x - 1), Math.round(hand.y - 1), w, w, shade(hand.color, far ? -0.25 : 0));
  if (hand.cuff) g.rect(Math.round(hand.x - 1), Math.round(hand.y - 1) - 1, w, 1, hand.cuff);
}
/** Цепочка наручников между кистями за спиной (сзади обе на виду). */
function drawChain(g: Grid, a: Hand, b: Hand): void {
  if (!a.cuff || !b.cuff || a.hide || b.hide) return;
  const [l, r] = a.x < b.x ? [a, b] : [b, a];
  const y = Math.round(l.y - 1) - 1;
  for (let x = Math.round(l.x - 1) + 2; x < Math.round(r.x - 1); x++) g.set(x, y, CUSTODY.chain);
}

/** Чем заняты руки в кадре: у оружия — обе (у ножа и дубинки — одна), иначе — по рукам к делу. */
export interface ArmPlan {
  arms: number;
  gripH: Hand | null;
  foreH: Hand | null;
  /** Кисть на цевье — дальняя (сбоку, не перезарядка): темнее. */
  foreFar: boolean;
  work: { hand: Hand; arm: 'A' | 'B' }[];
}
const plan: ArmPlan = { arms: 3, gripH: null, foreH: null, foreFar: false, work: [] };
/** Какая рука на рукояти: сбоку ближняя; спереди — слева на экране (правая рука), сзади — справа. */
function gripArm(f: PixelFrame, grip: Hand): 'A' | 'B' {
  if (f.dir === 'E' || f.dir === 'W') return 'A';
  return f.dir === 'S' ? (f.turn < 0 && grip.x > PIXEL.cx ? 'B' : 'A') : f.turn < 0 && grip.x < PIXEL.cx ? 'A' : 'B';
}
const GRIP: Hand = { x: 0, y: 0, color: '' };
const FORE: Hand = { x: 0, y: 0, color: '' };
function planArms(sp: PixelSpec, f: PixelFrame): ArmPlan {
  const side = f.dir === 'E' || f.dir === 'W';
  plan.arms = ARM_A | ARM_B;
  plan.gripH = null;
  plan.foreH = null;
  plan.foreFar = false;
  plan.work.length = 0;
  // Горожанин в перчатках — и за делом в них.
  if (sp.civ && sp.hand !== sp.skin) for (const h of f.hands) if (h.color === sp.skin) h.color = sp.hand;
  if (f.gun) {
    const sp0 = WEAPON_SPRITES[f.gun.id];
    const [gx, gy] = gunPoint(sp0.grip, f.gun.x, f.gun.y, f.gun.ang, f.gun.flip, f.gun.len);
    GRIP.x = gx;
    GRIP.y = gy;
    GRIP.color = sp.hand;
    plan.gripH = GRIP;
    if (sp0.fore && !f.gun.one) {
      const [fx, fy] = gunPoint(forePoint(f.gun)!, f.gun.x, f.gun.y, f.gun.ang, f.gun.flip, f.gun.len);
      FORE.x = fx;
      FORE.y = fy;
      FORE.color = sp.hand;
      plan.foreH = FORE;
      plan.foreFar = side;
    }
    if (f.reload && f.hands.length) {
      plan.foreH = f.hands[f.hands.length - 1];
      plan.foreFar = false;
    }
    // Одной рукой — вторая свободна: сбоку дальняя, спереди и сзади — та, что не держит.
    plan.arms = plan.foreH ? 0 : side || gripArm(f, GRIP) === 'A' ? ARM_B : ARM_A;
    // Стоит вольно с пистолетом или дубинкой: свободная рука — в кармане, на поясе.
    for (const h of f.hands) {
      if (!h.arm || !(plan.arms & (h.arm === 'A' ? ARM_A : ARM_B))) continue;
      plan.work.push({ hand: h, arm: h.arm });
      plan.arms = 0;
    }
    return plan;
  }
  for (let i = 0; i < f.hands.length && i < 2; i++) {
    const h = f.hands[i];
    let arm: 'A' | 'B' = h.arm ?? (side ? (plan.work.length ? 'B' : 'A') : h.x < PIXEL.cx ? 'A' : 'B');
    if (plan.work.length && plan.work[0].arm === arm) arm = arm === 'A' ? 'B' : 'A';
    plan.work.push({ hand: h, arm });
    plan.arms &= arm === 'A' ? ~ARM_A : ~ARM_B;
  }
  return plan;
}

/**
 * Нарисованные части (ноги, руки, корпус, накидка) — в кэше сеток: кадр тела собирается из готовых частей (ноги и руки
 * общие у одинаковой одежды, корпус — один на внешность и сторону), а не рисуется заново на каждый кадр шага.
 */
const parts = new LruCache<Grid>(PIXEL.cache.parts);
const NONE = new Grid(1, 1);
function partGrid(key: string, make: () => Grid | null): Grid | null {
  let g = parts.get(key);
  if (!g) {
    g = make() ?? NONE;
    parts.set(key, g);
  }
  return g === NONE ? null : g;
}

/**
 * Тело кадра одной сеткой: накидка, ноги, опущенные руки (только свободные), корпус с головой; корпус и руки — со
 * сдвигом upperShift. Контур — общий. Запад — восток, отражённый при рисовании.
 */
function composeBody(sp: PixelSpec, f: PixelFrame, arms: number): Grid {
  const bd: BodyDir = f.dir === 'W' ? 'E' : (f.dir as BodyDir);
  // Стоя кадр 1 — выдох: ноги и руки те же, что в кадре 0.
  const frame = f.legs === 'stand' ? 0 : f.frame;
  const turn = bd === 'E' ? 0 : f.turn;
  const pose = { legs: f.legs, frame, turn };
  const lf = `${f.legs}${frame}`;
  const rest = f.legs === 'stand' ? f.rest : '';
  // Голова: со своей стороны (вполоборота — как корпус) или оглядывается.
  const head = lookOf(f);
  // Ноги — своя сторона (боком, целясь); корпус смотрит на запад — весь кадр потом отразится, и ноги с ним.
  let ld: PawnDir = f.legDir ?? f.dir;
  let lt = f.legDir ? f.legTurn : f.turn;
  if (f.dir === 'W') {
    if (ld === 'E' || ld === 'W') ld = ld === 'W' ? 'E' : 'W';
    else lt = -lt;
  }
  if (ld === 'E' || ld === 'W') lt = 0;
  const uy = bodyDrop(f);
  let g = newGrid();
  const put = (layer: Grid | null, dy: number, dx = 0) => {
    if (layer) g.paste(layer, dx, dy);
  };
  // Согнутый корпус (с руками и накидкой) — своей сеткой, строки сдвинуты; запад отразится потом.
  const side = bd === 'E' ? 1 : f.turn * STANCE.leg.diag;
  const bent = f.hunch !== 0 && side !== 0;
  const upper = () => put(partGrid(`U|${sp.key}|${bd}${turn}${head === null ? '' : `h${head}`}`, () => (head !== null ? paintUpperLook(sp, bd, turn, head) : turn ? paintUpperTurned(sp, bd, turn) : paintUpper(sp, bd))), uy);
  if (sp.cape) put(partGrid(`B|${sp.key}|${bd}`, () => paintBack(sp, bd)), uy, bent ? bendAt(f.hunch, side, 18) : 0);
  // Вес на одной ноге: корпус над ней — ноги сдвинуты в другую сторону (руки, лицо и ствол едут с корпусом).
  put(partGrid(`L|${sp.legsKey}|${ld}${lt}|${lf}${rest}`, () => {
    const l = paintLegs(sp, ld === 'W' ? 'E' : ld, { legs: f.legs, frame, turn: lt, rest });
    return ld === 'W' ? l.mirror() : l;
  }), 0, bd === 'E' ? 0 : -f.sway);
  const legsG = g;
  if (bent) g = newGrid();
  if (turn) {
    // Вполоборота: дальняя рука — за корпусом, ближняя — поверх; корпус — повёрнутый рисунок спереди или сзади.
    const nearA = (bd === 'N') !== turn > 0;
    const arm = (near: boolean) => {
      if (arms & (near === nearA ? ARM_A : ARM_B)) put(partGrid(`T|${sp.armsKey}|${bd}${turn}|${lf}|${near ? 1 : 0}`, () => paintArmTurn(sp, bd as 'S' | 'N', pose, turn, near)), uy);
    };
    arm(false);
    upper();
    arm(true);
    put(capsGrid(sp, bd, turn), uy);
  } else if (bd === 'E') {
    if (arms & ARM_B) put(partGrid(`F|${sp.armsKey}|${lf}`, () => paintArmE(sp, pose, true)), uy);
    upper();
    if (arms & ARM_A) put(partGrid(`N|${sp.armsKey}|${lf}`, () => paintArmE(sp, pose, false)), uy);
    put(capsGrid(sp, 'E', 0), uy);
  } else {
    if (arms) put(partGrid(`A|${sp.armsKey}|${bd}|${lf}|${arms}`, () => paintArmsSN(sp, bd, pose, arms)), uy);
    upper();
  }
  if (bent) {
    const top = g;
    g = legsG;
    for (let y = 0; y < top.h; y++) {
      const dx = bendAt(f.hunch, side, y - top.oy - uy);
      for (let x = 0; x < top.w; x++) {
        const c = top.c[y * top.w + x];
        if (c) g.put(x + dx, y, c);
      }
    }
  }
  if (f.cut !== null) g.cutBelow(f.cut);
  const full = outline(g);
  // Антенны — тонко, поверх контура.
  for (const [x, y, c] of cpThin(sp, bd)) {
    const to = y < PIXEL.turn.neck && head !== null && bd !== 'E' ? head : turn;
    full.set((to ? turnedTo(x, y, turnShift(y, bd, to)) : x) + (bent ? bendAt(f.hunch, side, y) : 0), y + uy, c);
  }
  return full;
}

/**
 * Руки к делу и к оружию (без ствола и без кистей на стволе — их рисует drawPixelFrame поверх ствола), предметы.
 * Пусто — null. Координаты — без сдвига корпуса (он при рисовании).
 */
function composeAction(sp: PixelSpec, f: PixelFrame, p: ArmPlan, cut: number | null): Grid | null {
  if (!p.gripH && !p.work.length && !f.sticks.length && !f.boxes.length && !f.bag) return null;
  const side = f.dir === 'E' || f.dir === 'W';
  const back = f.dir === 'N';
  const g = new Grid(PIXEL.grid.w + 16, PIXEL.grid.h + 8);
  g.ox = PIXEL.grid.ox + 8;
  g.oy = PIXEL.grid.oy + 4;
  if (p.gripH) {
    const gArm = gripArm(f, p.gripH);
    const fArm: 'A' | 'B' = gArm === 'A' ? 'B' : 'A';
    if (p.foreH) drawArm(g, sp, shoulderOf(f.dir, f.turn, fArm), p.foreH, p.foreFar, !side && fArm === 'A', outOf(f.dir, fArm));
    drawArm(g, sp, shoulderOf(f.dir, f.turn, gArm), p.gripH, false, side || gArm === 'A', outOf(f.dir, gArm));
    if (f.reload) boxes(g, f);
  }
  if (f.bag) drawBag(g, f.bag);
  if (back) {
    // Спиной к нам: руки перед собой закрыты корпусом (по бокам видны локти), сложенные за спиной — на виду (over).
    for (const w of p.work) if (w.hand.arm) drawArm(g, sp, shoulderOf(f.dir, f.turn, w.arm), w.hand, false, w.arm === 'B', outOf(f.dir, w.arm));
    for (const w of p.work) if (f.over || w.hand.out) drawHand(g, w.hand, false);
    if (f.over && p.work.length > 1) drawChain(g, p.work[0].hand, p.work[1].hand);
  } else {
    for (const s of f.sticks) line(g, s.x0, s.y0, s.x1, s.y1, s.color, 1);
    if (!f.reload) boxes(g, f);
    for (const w of p.work) drawArm(g, sp, shoulderOf(f.dir, f.turn, w.arm), w.hand, side && w.arm === 'B', w.arm === 'A', outOf(f.dir, w.arm));
    // Наплечники — на плечах поверх вскинутых рук.
    const caps = p.gripH || p.work.length ? capsGrid(sp, side ? 'E' : 'S', side ? 0 : f.turn) : null;
    if (caps) g.paste(f.dir === 'W' ? caps.mirror() : caps, g.ox - caps.ox, g.oy - caps.oy);
    for (const w of p.work) drawHand(g, w.hand, side && w.arm === 'B');
  }
  if (cut !== null) g.cutBelow(cut);
  return outline(g);
}
/** Наплечники ВС (общие у одинаковой брони и нашивок); нет — null. */
/** Куда повёрнута голова, если не как корпус: −1, 0, 1 (в профиль только 1 — к нам); null — как корпус. */
function lookOf(f: PixelFrame): number | null {
  if (!f.look) return null;
  if (f.dir === 'E' || f.dir === 'W') return f.look > 0 ? 1 : null;
  const h = Math.max(-1, Math.min(1, f.turn + f.look));
  return h === f.turn ? null : h;
}
function capsGrid(sp: PixelSpec, dir: BodyDir, turn: number): Grid | null {
  const key = cpCapsKey(sp);
  if (!key) return null;
  return partGrid(`C|${key}|${dir}${turn}`, () => {
    const g = paintCaps(sp, dir);
    return g && turn ? turned(g, dir, turn) : g;
  });
}
/** Куда на экране «от корпуса» у руки (локоть отводится туда): сбоку — назад, спереди и сзади — в свою сторону. */
function outOf(dir: PawnDir, arm: 'A' | 'B'): number {
  return dir === 'E' ? -1 : dir === 'W' ? 1 : arm === 'A' ? -1 : 1;
}
function boxes(g: Grid, f: PixelFrame): void {
  for (const b of f.boxes) g.rect(Math.round(b.x), Math.round(b.y), Math.max(1, Math.round(b.w)), Math.max(1, Math.round(b.h)), b.color);
}

// ——— Кэш и ключи ———
/**
 * Счётчики кэша (замеры производительности, docs/rendering.md): попадания, промахи (собран новый спрайт), из них
 * сразу холстом (sync), время сборки, показы прежнего кадра; onMiss — ключ промаха (разбор, какие кадры не в кэше).
 */
export const pixelStats = { hits: 0, misses: 0, sync: 0, composeMs: 0, fallbacks: 0, onMiss: null as ((key: string) => void) | null };
// Для замеров в браузере (скилл playtest): window.__pixelStats.
if (import.meta.env?.DEV && typeof window !== 'undefined') (window as unknown as { __pixelStats: typeof pixelStats }).__pixelStats = pixelStats;

const bodies = new SpriteCache(PIXEL.cache.bodies);
const actions = new SpriteCache(PIXEL.cache.actions);
/**
 * Последний показанный спрайт пешки (тело — по внешности, стороне и занятым рукам; руки к делу — по внешности,
 * стороне и делу): им заменяется новый кадр, пока тот не готов.
 */
const last = new Map<string, Sprite>();
let budgetUsed = 0;
/** Кадр карты (между pixelFrameStart и pixelFrameEnd): новый кадр пешки можно показать с опозданием на кадр-другой. */
let lazy = false;
/** Начало кадра карты: бюджет сборки спрайтов заново (вызывает EntityRenderer.drawBodies). */
export function pixelFrameStart(): void {
  budgetUsed = 0;
  lazy = true;
}
/** Слой последнего собранного кадра показал прежний спрайт: новый ещё готовится. */
let stale = false;
/** Конец кадра карты: дальше (интерфейс, листы) — каждый кадр сразу точно. */
export function pixelFrameEnd(): void {
  lazy = false;
  composer.flush();
}

/** Заказ потоку сборки (compose.worker.ts): внешность (look — её ключ, sp — если поток её ещё не знает), кадр и что собрать. */
export interface ComposeAsk {
  id: number;
  look: string;
  sp: PixelSpec | null;
  f: PixelFrame;
  /** Тело: какие руки опущены. */
  arms: number;
  /** Руки к делу; null — тело. */
  plan: ArmPlan | null;
  cut: number | null;
}
export interface ComposeReply {
  id: number;
  bmp: ImageBitmap | null;
  x0: number;
  y0: number;
  w: number;
  h: number;
  error?: string;
}
type Job = Pick<ComposeAsk, 'f' | 'arms' | 'plan' | 'cut'>;
export const bodyGrid = (sp: PixelSpec, f: PixelFrame, arms: number): Grid => composeBody(sp, f, arms);
export const actionGrid = (sp: PixelSpec, f: PixelFrame, p: ArmPlan, cut: number | null): Grid => composeAction(sp, f, p, cut) ?? EMPTY_GRID;
/** Копия заказа: кадр и план рук — черновики, к отправке их уже займёт другая пешка. */
function snapshot({ f, arms, plan: p, cut }: Job): Job {
  const own = { ...f, gun: null, blood: null, hands: [], sticks: p ? f.sticks.slice() : [], boxes: p ? f.boxes.slice() : [] };
  const copy = (h: Hand | null): Hand | null => h && { ...h };
  return { f: own, arms, cut, plan: p && { arms: p.arms, gripH: copy(p.gripH), foreH: copy(p.foreH), foreFar: p.foreFar, work: p.work.map((w) => ({ arm: w.arm, hand: { ...w.hand } })) } };
}
const gridOf = (sp: PixelSpec, q: Job): Grid => (q.plan ? actionGrid(sp, q.f, q.plan, q.cut) : bodyGrid(sp, q.f, q.arms));

const EMPTY_GRID = new Grid(1, 1);

/** Прежний спрайт пешки по ключу, если ещё жив (не вытеснен). */
function lastOf(lkey: string | null): Sprite | undefined {
  const spr = lkey === null ? undefined : last.get(lkey);
  return spr && !spr.dead ? spr : undefined;
}

/**
 * Спрайт слоя: из кэша; промах — заказать потоку сборки (composer.ts), а пока показать прежний спрайт этой пешки (lkey,
 * иначе alt — например, тело той же пешки в другую сторону: повернётся на кадр позже). Прежнего нет (только вошла в
 * кадр) — собрать сразу, в бюджете composeBudget за кадр; сверх него (вход в игру, прыжок в толпу) — тоже потоку, пешка
 * появится через кадр-другой. Потока нет — собрать самим, сверх бюджета — тоже прежний. Кадр нужен точно (игрок) или он
 * не для карты — сразу холстом.
 */
function layer(cache: SpriteCache, key: string, lkey: string, alt: string | null, sp: PixelSpec, job: Job, exact = false): Sprite {
  let spr = cache.get(key);
  if (spr) pixelStats.hits++;
  else {
    const prev = lazy && !exact ? lastOf(lkey) ?? lastOf(alt) : undefined;
    if (lazy && !exact && composer.active && (prev || budgetUsed > PIXEL.composeBudget)) {
      stale = true;
      if (!cache.waiting(key)) {
        pixelStats.misses++;
        pixelStats.onMiss?.(key);
        composer.ask(cache, key, sp, snapshot(job));
      } else pixelStats.fallbacks++;
      return prev ?? EMPTY;
    }
    if (prev && (cache.waiting(key) || budgetUsed > PIXEL.composeBudget)) {
      pixelStats.fallbacks++;
      stale = true;
      return prev;
    }
    const t = performance.now();
    const g = gridOf(sp, job);
    spr = (prev && cache.request(key, g)) || prev;
    if (spr && spr === prev) stale = true;
    if (!spr) {
      spr = cache.now(key, g);
      pixelStats.sync++;
    }
    const ms = performance.now() - t;
    budgetUsed += ms;
    pixelStats.misses++;
    pixelStats.composeMs += ms;
    pixelStats.onMiss?.(key);
  }
  last.set(lkey, spr);
  if (alt !== null) last.set(alt, spr);
  if (last.size > PIXEL.cache.bodies) last.delete(last.keys().next().value as string);
  return spr;
}

const r1 = (v: number) => Math.round(v);
function actionKey(sp: PixelSpec, f: PixelFrame, p: ArmPlan, cut: number | null): string {
  let k = `X|${sleeveOf(sp)}|${sp.hand}|${sp.band ?? ''}|${sp.bracers ?? ''}|${sleeveKey(sp)}|${cpCapsKey(sp)}|${f.dir}${f.turn}|${cut ?? ''}|${f.reload ? 'r' : ''}`;
  if (p.gripH) k += `|g${r1(p.gripH.x)},${r1(p.gripH.y)}`;
  if (p.foreH) k += `|f${r1(p.foreH.x)},${r1(p.foreH.y)}${p.foreFar ? 'd' : ''}`;
  for (const w of p.work) {
    k += `|h${w.arm}${r1(w.hand.x)},${r1(w.hand.y)}${w.hand.hide ? '-' : w.hand.color}${w.hand.cuff ? 'c' : ''}`;
    if (w.hand.ex !== undefined) k += `e${r1(w.hand.ex)},${r1(w.hand.ey!)}${w.hand.dim ? 'd' : ''}`;
  }
  if (f.over) k += '|o';
  if (f.bag) k += `|L${f.bag.x},${f.bag.y},${f.bag.w}${f.bag.color}`;
  for (const s of f.sticks) k += `|s${r1(s.x0)},${r1(s.y0)},${r1(s.x1)},${r1(s.y1)}${s.color}`;
  for (const b of f.boxes) k += `|b${r1(b.x)},${r1(b.y)},${r1(b.w)},${r1(b.h)}${b.color}`;
  return k;
}

// ——— Рисование ———
/**
 * Спрайт на экран: (ox, oy) — экранная точка начала координат силуэта (целая, с подскоком), k — px экрана на пиксель
 * силуэта, shift — сдвиг по высоте в пикселях силуэта (руки к делу и ствол — вместе с корпусом), mirror — запад (ось —
 * между пикселями cx и cx + 1). Угол спрайта — точно на сетке силуэта (без округления): пиксель силуэта всегда
 * ложится на одни и те же пиксели экрана, в каком бы кадре и слое он ни был (без дрожания при дробном масштабе).
 */
function blit(ctx: CanvasRenderingContext2D, spr: Sprite, ox: number, oy: number, k: number, shift: number, mirror: boolean): void {
  if (spr === EMPTY) return;
  const w = spr.w * k;
  const h = spr.h * k;
  const y = oy + (spr.y0 + shift) * k;
  if (!mirror) {
    ctx.drawImage(spr.cv, 0, 0, spr.w, spr.h, ox + spr.x0 * k, y, w, h);
    return;
  }
  // Отражение: второй раз то же преобразование возвращает холст как был.
  const x = ox + (2 * PIXEL.cx + 1 - spr.x0 - spr.w) * k;
  ctx.transform(-1, 0, 0, 1, 2 * x + w, 0);
  ctx.drawImage(spr.cv, 0, 0, spr.w, spr.h, x, y, w, h);
  ctx.transform(-1, 0, 0, 1, 2 * x + w, 0);
}

/** Кисть на стволе — поверх модели: квадрат цвета руки с тёмной каймой в экранный пиксель. */
function handRect(ctx: CanvasRenderingContext2D, h: Hand, ox: number, oy: number, k: number, far: boolean): void {
  const size = Math.round(PIXEL.arm.hand * k);
  const x = Math.round(ox + h.x * k - size / 2);
  const y = Math.round(oy + h.y * k - size / 2);
  ctx.fillStyle = PIXEL.weapon.ink;
  ctx.fillRect(x - 1, y - 1, size + 2, size + 2);
  ctx.fillStyle = far ? shade(h.color, -0.25) : h.color;
  ctx.fillRect(x, y, size, size);
}

/** Моргание и речь — пиксели поверх лица (shift — корпус ниже: присел, сидит, выдох), по той же сетке, что спрайт. */
function faceOverlay(ctx: CanvasRenderingContext2D, sp: PixelSpec, f: PixelFrame, ox: number, oy: number, k: number, shift: number): void {
  if (!f.blink && !f.talk) return;
  const head = lookOf(f);
  const side = f.dir === 'E' || f.dir === 'W';
  const spots = head === null ? faceSpots(sp, side ? 'E' : (f.dir as BodyDir), f.turn) : faceSpots(sp, side ? 'S' : (f.dir as BodyDir), head);
  if (!spots) return;
  const west = f.dir === 'W';
  const at = (x: number, y: number, c: string) => {
    const fx = west ? 2 * PIXEL.cx - x : x;
    const x0 = Math.round(ox + fx * k);
    const y0 = Math.round(oy + (y + shift) * k);
    ctx.fillStyle = c;
    ctx.fillRect(x0, y0, Math.max(1, Math.round(ox + (fx + 1) * k) - x0), Math.max(1, Math.round(oy + (y + shift + 1) * k) - y0));
  };
  if (f.blink) for (const [x, y] of spots.eyes) at(x, y, shade(sp.skin, -0.35));
  if (f.talk) {
    const [x, y] = spots.mouth;
    const wide = f.dir === 'S' ? 2 : 1;
    for (let i = 0; i < wide; i++) {
      at(x + i, y, PIXEL.color.mouth);
      at(x + i, y + 1, shade(PIXEL.color.mouth, -0.3));
    }
  }
}

/** Кровь на одежде — прямоугольники поверх корпуса (под стволом и руками на нём), по той же сетке, что спрайт. */
function bloodOverlay(ctx: CanvasRenderingContext2D, m: BloodMarks, ox: number, oy: number, k: number, shift: number, west: boolean, cut: number | null, hunch = 0, side = 0): void {
  for (let i = 0; i < m.length; i += 5) {
    const y = m[i + 1] + shift;
    if (cut !== null && y + m[i + 3] > cut) continue;
    const x = (west ? 2 * PIXEL.cx + 1 - m[i] - m[i + 2] : m[i]) + bendAt(hunch, side, m[i + 1]);
    const x0 = Math.round(ox + x * k);
    const y0 = Math.round(oy + y * k);
    ctx.fillStyle = GORE.worn.colors[m[i + 4]];
    ctx.fillRect(x0, y0, Math.max(1, Math.round(ox + (x + m[i + 2]) * k) - x0), Math.max(1, Math.round(oy + (y + m[i + 3]) * k) - y0));
  }
}

/**
 * Кадр пешки, готовый лечь на экран: спрайты найдены, руки и сдвиги посчитаны. Место в нём не записано: пока поза та же
 * (между тиками логики), следующие кадры рисуют его на новом месте (putFrame), ничего не считая заново.
 */
export interface PosedFrame {
  sp: PixelSpec;
  f: PixelFrame;
  /** Крупнее обычного тела (легионер — PAWN.size). */
  size: number;
  body: Sprite;
  action: Sprite | null;
  /** Корпус ниже ногами, руки вбок с ним, куда согнут. */
  uy: number;
  hx: number;
  bend: number;
  /** Кисти на стволе. */
  grip: Hand;
  fore: Hand;
  hasGrip: boolean;
  hasFore: boolean;
  foreFar: boolean;
  /** Показан прежний спрайт, пока новый готовится: в следующем кадре собрать заново. */
  stale: boolean;
}
export function newPosed(): PosedFrame {
  const hand = (): Hand => ({ x: 0, y: 0, color: '' });
  return { sp: null as unknown as PixelSpec, f: null as unknown as PixelFrame, size: 1, body: EMPTY, action: null, uy: 0, hx: 0, bend: 0, grip: hand(), fore: hand(), hasGrip: false, hasFore: false, foreFar: false, stale: false };
}
/** Картинки кадра ещё живы (кэш их не вытеснил). */
export function posedAlive(o: PosedFrame): boolean {
  return !o.body.dead && !o.action?.dead;
}
const keep = (to: Hand, from: Hand | null): boolean => {
  if (!from) return false;
  to.x = from.x;
  to.y = from.y;
  to.color = from.color;
  return true;
};

/** Собрать кадр: спрайты тела и рук к делу — из кэша, кисти и сдвиги — в out. */
export function poseFrame(look: PawnLook, f: PixelFrame, out: PosedFrame, sized = true): void {
  const sp = pixelSpecOf(look);
  const p = planArms(sp, f);
  const west = f.dir === 'W';
  const bd: BodyDir = west ? 'E' : (f.dir as BodyDir);
  out.sp = sp;
  out.f = f;
  stale = false;
  // Крупное тело — тот же рисунок крупнее от подошв, со стволом и предметами в руках.
  out.size = sized ? bodySizeOf(look.faction, look.profession) : 1;
  out.uy = bodyDrop(f);
  out.hx = handShift(f);
  out.bend = bendSide(f);
  out.hasGrip = keep(out.grip, p.gripH);
  out.hasFore = keep(out.fore, p.foreH);
  out.foreFar = p.foreFar;
  // Тело и руки к делу — из кэша; нового кадра ещё нет — пока прежний кадр этой пешки (догонит через кадр-другой).
  // За прилавком ноги скрыты, а руки — на нём: их не срезаем.
  const cut = f.cut === null || f.desk ? null : f.cut - out.uy;
  const tail = `${p.arms}|${f.cut ?? ''}`;
  const rest = f.rest || f.sink || f.sway || f.look || f.hunch ? `~${f.legs === 'stand' ? f.rest : ''}${f.sink},${f.sway},${lookOf(f) ?? ''},${f.hunch}` : '';
  const face = `${bd}${f.turn}`;
  const step = f.legDir ? `${west ? '-' : ''}${f.legDir}${f.legTurn}` : '';
  out.body = layer(bodies, `${sp.key}|${face}|${f.legs}${f.frame}${step}${rest}|${tail}`, `B|${sp.key}|${face}|${tail}`, `T|${sp.key}|${tail}`, sp, { f, arms: p.arms, plan: null, cut: null }, f.exact);
  // Руки нырка (за головой) — не замена рукам стоящего, пока новый кадр готовится, и наоборот. Со стволом угол рук меняется
  // с каждым движением мыши — их сразу не готовим.
  const busy = p.gripH || p.work.length || f.sticks.length || f.boxes.length;
  out.action = busy
    ? layer(actions, actionKey(sp, f, p, cut), `A|${sp.key}|${f.dir}${f.turn}|${f.gun?.id ?? ''}|${p.work.length}|${f.reload ? 'r' : ''}${f.legs === 'dive' ? 'd' : ''}`, null, sp, { f, arms: 0, plan: p, cut }, f.exact && !f.gun)
    : null;
  out.stale = stale;
}

/**
 * Собранный кадр — на экран: (sx, sy) — центр персонажа, s — масштаб вида (px экрана на px мира). Тело — одним
 * спрайтом; руки к делу, ствол и кисти — поверх (спиной к нам — за телом); подскок в шаг (bodyX, bodyY) — всей пешкой,
 * целыми экранными пикселями. Учитывает текущее преобразование холста (лежащие — повёрнуты вызывающим).
 */
export function putFrame(ctx: CanvasRenderingContext2D, o: PosedFrame, sx: number, sy: number, s: number): void {
  // Только вошёл в кадр, спрайт ещё собирается: один ствол в воздухе не рисуем.
  if (o.body === EMPTY) return;
  const { f, uy } = o;
  const k = s * PIXEL.unit * o.size;
  const west = f.dir === 'W';
  const side = west || f.dir === 'E';
  const ox = Math.round(sx - PIXEL.cx * k) + (side ? Math.round((west ? -f.bodyX : f.bodyX) * k) : Math.round(f.sway * k));
  const oy = Math.round(sy + PIXEL.footY * s - PIXEL.ground * k) + Math.round(f.bodyY * k);
  // Крен — вокруг подошв. Крупнее пикселя — без сглаживания (чёткие пиксели); мельче (камера далеко) и в повороте — со
  // сглаживанием (PIXEL.lean.smooth): иначе пиксели «шевелятся» при каждом угле.
  const tilt = Math.abs(f.lean) > PIXEL.lean.min;
  // Небольшой крен — сдвигом строк: подошвы на месте, плечи ровные, пиксели чёткие; круче — поворотом.
  const steep = Math.abs(f.lean) > PIXEL.lean.shear;
  if (tilt) {
    const fx = sx;
    const fy = sy + PIXEL.footY * s;
    ctx.save();
    if (steep) {
      ctx.translate(fx, fy);
      ctx.rotate(f.lean);
      ctx.translate(-fx, -fy);
    } else {
      const c = -Math.tan(f.lean);
      ctx.transform(1, 0, c, 1, -c * fy, 0);
    }
  }
  const prevSmooth = ctx.imageSmoothingEnabled;
  const smooth = k < 1 || (steep && PIXEL.lean.smooth);
  if (smooth !== prevSmooth) ctx.imageSmoothingEnabled = smooth;
  const behind = f.dir === 'N';
  const hx = ox + Math.round(o.hx * k);
  if (behind && !f.over) drawHeld(ctx, o, hx, oy, k);
  blit(ctx, o.body, ox, oy, k, 0, west);
  if (f.blood) bloodOverlay(ctx, f.blood, ox, oy, k, uy, west, f.cut, f.hunch, o.bend);
  if (!behind || f.over) drawHeld(ctx, o, hx, oy, k);
  if (f.blink || f.talk) faceOverlay(ctx, o.sp, f, ox + Math.round(bendAt(f.hunch, o.bend, 8) * k), oy, k, uy);
  if (smooth !== prevSmooth) ctx.imageSmoothingEnabled = prevSmooth;
  if (tilt) ctx.restore();
}

const POSED = newPosed();
/** Нарисовать кадр пешки сразу (собрать и положить на экран). */
export function drawPixelFrame(ctx: CanvasRenderingContext2D, look: PawnLook, f: PixelFrame, sx: number, sy: number, s: number, sized = true): void {
  poseFrame(look, f, POSED, sized);
  putFrame(ctx, POSED, sx, sy, s);
}

/** Руки к делу (слой), ствол (модель) и кисти на нём — со сдвигом корпуса. */
function drawHeld(ctx: CanvasRenderingContext2D, o: PosedFrame, ox: number, oy: number, k: number): void {
  const { f, uy } = o;
  if (o.action) blit(ctx, o.action, ox, oy, k, uy, false);
  if (!f.gun) return;
  const sm = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = true;
  ctx.save();
  drawGun(ctx, f.gun.id, ox + f.gun.x * k, oy + (f.gun.y + uy) * k, f.gun.ang, f.gun.flip, k, f.gun.len, f.gun.state);
  ctx.restore();
  ctx.imageSmoothingEnabled = sm;
  const hy = oy + Math.round(uy * k);
  if (o.hasFore) handRect(ctx, o.fore, ox, hy, k, o.foreFar);
  if (o.hasGrip) handRect(ctx, o.grip, ox, hy, k, false);
}

const still = newFrame();
/**
 * Пешка стоя без дела (как drawPawnCached у фасолин): (x, y) — центр пешки, ps — масштаб пешки (s × PAWN.scale).
 * Для лежащих (тела, раненые, спящие, нокаут) — вызывающий поворачивает холст.
 */
export function drawPixelSprite(ctx: CanvasRenderingContext2D, look: PawnLook, x: number, y: number, ps: number, dir: PawnDir, blink = false, sized = true): void {
  still.dir = dir;
  still.blink = blink;
  drawPixelFrame(ctx, look, still, x, y, ps / PAWN.scale, sized);
}

/**
 * Кадр целиком в одной сетке без DOM (тесты, листы): тело и руки к делу (без ствола — он модель, не пиксели),
 * подскок — целыми пикселями силуэта.
 */
export function composeFrame(sp: PixelSpec, f: PixelFrame, held = false): Grid {
  const ff = held ? f : { ...f, gun: null };
  const p = planArms(sp, ff);
  const west = f.dir === 'W';
  const uy = bodyDrop(f);
  const hx = handShift(f);
  const cut = f.cut === null || f.desk ? null : f.cut - uy;
  const g = new Grid(PIXEL.grid.w + 16, PIXEL.grid.h + 8);
  g.ox = PIXEL.grid.ox + 8;
  g.oy = PIXEL.grid.oy + 4;
  const bx = (west ? -Math.round(f.bodyX) : Math.round(f.bodyX)) + (f.dir === 'E' || west ? 0 : f.sway);
  const by = Math.round(f.bodyY);
  const put = (layer: Grid | null, dx: number, dy: number) => {
    if (layer) g.paste(layer, g.ox - layer.ox + dx, g.oy - layer.oy + dy);
  };
  const body = composeBody(sp, ff, p.arms);
  const action = composeAction(sp, ff, p, cut);
  if (f.dir === 'N' && !f.over) put(action, bx + hx, by + uy);
  put(west ? body.mirror() : body, bx, by);
  if (f.dir !== 'N' || f.over) put(action, bx + hx, by + uy);
  return g;
}

/** Для тестов и листов: сетка кадра без DOM. */
export function frameGrid(look: PawnLook, f: PixelFrame): Grid {
  return composeFrame(pixelSpecOf(look), f);
}

/** Кадр по слоям (composeLayers): тело с руками на стволе; ствол и кисти на нём — координаты силуэта, со сдвигом корпуса. */
export interface FrameLayers {
  body: Grid;
  gun: GunHold | null;
  grip: Hand | null;
  fore: Hand | null;
  foreFar: boolean;
  /** Открытое лицо: глаза, рот (под платком — null), цвет кожи и волос; маска, щиток, со спины — null. */
  face: { eyes: [number, number][]; mouth: [number, number] | null; skin: string; hair: string } | null;
  /** Цвет забрала или очков — такими клетками они и нарисованы. */
  visor: string;
}

/**
 * Кадр по слоям — для крупного рисунка вне карты (ui/title/hero.ts): руки держат ствол, но сам он и кисти на нём не
 * нарисованы — их вызывающий рисует поверх сам, в своём разрешении (drawGun).
 */
export function composeLayers(look: PawnLook, f: PixelFrame): FrameLayers {
  const sp = pixelSpecOf(look);
  const body = composeFrame(sp, f, true);
  const p = planArms(sp, f);
  const west = f.dir === 'W';
  const dx = (west ? -Math.round(f.bodyX) : Math.round(f.bodyX)) + (f.dir === 'E' || west ? 0 : f.sway) + handShift(f);
  const dy = Math.round(f.bodyY) + bodyDrop(f);
  const at = (h: Hand | null): Hand | null => h && { ...h, x: h.x + dx, y: h.y + dy };
  const head = dx - handShift(f) + bendAt(f.hunch, bendSide(f), 8);
  const spot = ([x, y]: readonly [number, number]): [number, number] => [(west ? 2 * PIXEL.cx - x : x) + head, y + dy];
  // Повязка и балаклава закрывают рот, но не глаза.
  const wrap = !!sp.mouth || sp.face === 'scarf' || sp.face === 'balaclava';
  const spots = faceSpots(wrap ? { ...sp, mouth: null, face: sp.face === 'goggles' ? sp.face : null } : sp, west ? 'E' : (f.dir as BodyDir), f.turn);
  const face = spots?.eyes.length ? { eyes: spots.eyes.map(spot), mouth: wrap ? null : spot(spots.mouth), skin: sp.skin, hair: sp.hair ?? '#3a2a1e' } : null;
  return { body, gun: f.gun && { ...f.gun, x: f.gun.x + dx, y: f.gun.y + dy }, grip: at(p.gripH), fore: at(p.foreH), foreFar: p.foreFar, face, visor: sp.visor };
}
