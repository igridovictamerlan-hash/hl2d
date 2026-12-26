/**
 * Хитбокс по рисунку (config/hitbox.ts, docs/combat.md «Хитбоксы и прицел»): части тела персонажа — прямоугольники в
 * плоскости экрана (голова, корпус с руками, ноги; присел — ниже; лежит — поперёк), пересечение с ними пули и зона
 * попадания — та часть, через которую пуля прошла. Без выделений памяти: части — в общем буфере на время вызова.
 */
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import { HITBOX, type BodyPart } from '../config/hitbox';
import { PIXEL } from '../config/pixelPawns';
import { CHARACTER } from '../config/entities';
import { bodySizeOf } from '../config/pawns';
import type { HitZone } from '../config/combat';
import { isLow } from '../entities/dash';
import { viewOf } from '../entities/gait';

interface Box {
  zone: HitZone;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** Пуля входит и выходит (путь от начала луча); hit — пересекает. */
  tin: number;
  tout: number;
  hit: boolean;
}
const boxes: Box[] = [0, 1, 2, 3].map(() => ({ zone: 'torso' as HitZone, x0: 0, x1: 0, y0: 0, y1: 0, tin: 0, tout: 0, hit: false }));
let count = 0;

/** Подошвы (px от центра): от них растёт крупное тело (легионер — PAWN.size), как его рисунок. */
const SOLE = HITBOX.stand[HITBOX.stand.length - 1].y1;
const up = (y: number, k: number): number => SOLE + (y - SOLE) * k;

/** Сторона рисунка из восьми: у дальних (упрощённая физика) походка не считается — по взгляду. */
const viewNow = (o: Character): number => (o.lodFar || o.view === undefined ? viewOf(o.facing, 0, 0) : o.view);
/** Ракурс стороны и куда «вперёд» на экране (запад — зеркально). */
const ASPECT = ['side', 'diag', 'front', 'diag', 'side', 'diag', 'front', 'diag'] as const;
const FORWARD = [1, 1, 1, -1, -1, -1, 1, 1] as const;

/** Поза хитбокса: присел (или осел на колено), бежит (порог — как у рисунка), стоит или идёт. */
function partsOf(o: Character, now: number): readonly BodyPart[] {
  if (o.crouch || o.kneelUntil > now) return HITBOX.crouch;
  const run = CHARACTER.runSpeed * PIXEL.runFrom;
  return !o.lodFar && !o.aiming && o.gaitVx * o.gaitVx + o.gaitVy * o.gaitVy > run * run ? HITBOX.run : HITBOX.stand;
}

/** Части тела o в его местных координатах (px от центра). */
function fill(o: Character, now: number): void {
  count = 0;
  const k = bodySizeOf(o.faction, o.profession);
  if (o.downed) {
    const D = HITBOX.downed;
    const right = Math.cos(o.fallAng) >= 0;
    const b = boxes[count++];
    b.zone = 'torso';
    b.x0 = (right ? -D.back : -D.front) * k;
    b.x1 = (right ? D.front : D.back) * k;
    b.y0 = -D.hh * k;
    b.y1 = D.hh * k;
    return;
  }
  // Подкат и нырок — у земли, вытянут по ходу.
  if (isLow(o)) {
    const d = o.dash!;
    const H = d.kind === 'slide' ? HITBOX.slide : HITBOX.dive;
    const side = Math.abs(d.dx) >= Math.abs(d.dy);
    const flipX = side && d.dx < 0 ? -1 : 1;
    const flipY = !side && d.kind === 'dive' && d.dy > 0 ? -1 : 1;
    for (const p of side ? H.side : H.up) {
      const b = boxes[count++];
      b.zone = p.zone;
      b.x0 = (flipX > 0 ? p.x0 : -p.x1) * k;
      b.x1 = (flipX > 0 ? p.x1 : -p.x0) * k;
      b.y0 = flipY > 0 ? up(p.y0, k) : -p.y1 * k;
      b.y1 = flipY > 0 ? up(p.y1, k) : -p.y0 * k;
    }
    return;
  }
  // Стороной, которой нарисован: боком, вполоборота, лицом; запад — зеркально.
  const v = viewNow(o);
  const aspect = ASPECT[v];
  const east = FORWARD[v] > 0;
  const cut = o.trench ? HITBOX.trenchCut : Infinity;
  for (const p of partsOf(o, now)) {
    if (p.y0 >= cut) continue;
    const b = boxes[count++];
    const x = p[aspect];
    b.zone = p.zone;
    // Профиль на запад — отражение не вокруг центра: рисунок на пиксель силуэта восточнее.
    const shift = !east && aspect === 'side' ? HITBOX.west : 0;
    b.x0 = (east ? x[0] : shift - x[1]) * k;
    b.x1 = (east ? x[1] : shift - x[0]) * k;
    b.y0 = up(p.y0, k);
    b.y1 = Math.min(up(p.y1, k), cut);
  }
}

/** Части тела o сейчас, px от центра (копия — для листа sheets/weapons.html и тестов). */
export function hitboxOf(o: Character, now = Infinity): { zone: HitZone; x0: number; x1: number; y0: number; y1: number }[] {
  fill(o, now);
  return boxes.slice(0, count).map(({ zone, x0, x1, y0, y1 }) => ({ zone, x0, x1, y0, y1 }));
}

/** Луч (lx, ly) + t·(dx, dy) против прямоугольника: отрезок пути внутри (метод плит). */
function slab(b: Box, lx: number, ly: number, dx: number, dy: number): boolean {
  let tin = -Infinity;
  let tout = Infinity;
  if (Math.abs(dx) < 1e-9) {
    if (lx < b.x0 || lx > b.x1) return false;
  } else {
    const a = (b.x0 - lx) / dx;
    const c = (b.x1 - lx) / dx;
    tin = Math.min(a, c);
    tout = Math.max(a, c);
  }
  if (Math.abs(dy) < 1e-9) {
    if (ly < b.y0 || ly > b.y1) return false;
  } else {
    const a = (b.y0 - ly) / dy;
    const c = (b.y1 - ly) / dy;
    tin = Math.max(tin, Math.min(a, c));
    tout = Math.min(tout, Math.max(a, c));
  }
  if (tin > tout || tout < 0) return false;
  b.tin = Math.max(0, tin);
  b.tout = tout;
  return true;
}

/**
 * Пуля из (ox, oy) по единичному (dx, dy) входит в тело o: путь до входа (0 — начало луча уже в теле) или −1 — мимо. now —
 * время боя (кто осел на колено, ниже).
 */
export function bodyEntry(o: Character, ox: number, oy: number, dx: number, dy: number, now = Infinity): number {
  fill(o, now);
  const lx = ox - o.x;
  const ly = oy - o.y;
  let best = Infinity;
  exit = -1;
  for (let i = 0; i < count; i++) {
    const b = boxes[i];
    b.hit = slab(b, lx, ly, dx, dy);
    if (!b.hit) continue;
    if (b.tin < best) best = b.tin;
    if (b.tout > exit) exit = b.tout;
  }
  return best === Infinity ? -1 : best;
}
let exit = -1;
/** Где пуля последнего bodyEntry выходит из тела (путь от начала луча; −1 — мимо). */
export function bodyExit(): number {
  return exit;
}

/**
 * Зона попадания пули в o: точка её пути сквозь тело, ближайшая к прицелу (aimX, aimY) — если он ближе HITBOX.near к
 * центру цели, иначе середина пути, — со сдвигом вдоль пути ± sigma (разброс у цели); в корпус — в руку с долей
 * HITBOX.arm (руки висят у корпуса). Лежащий — наугад по весам (зовущий решает сам). Мимо тела — корпус.
 */
export function bodyZone(o: Character, ox: number, oy: number, dx: number, dy: number, aimX: number, aimY: number, sigma: number, rng: Rng, now = Infinity): HitZone {
  if (bodyEntry(o, ox, oy, dx, dy, now) < 0) return 'torso';
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < count; i++) {
    const b = boxes[i];
    if (!b.hit) continue;
    lo = Math.min(lo, b.tin);
    hi = Math.max(hi, b.tout);
  }
  const near = Math.hypot(aimX - o.x, aimY - o.y) < HITBOX.near;
  const s = (near ? (aimX - ox) * dx + (aimY - oy) * dy : (lo + hi) / 2) + (rng.next() + rng.next() - 1) * sigma * HITBOX.along;
  let zone: HitZone = 'torso';
  let bestD = Infinity;
  for (let i = 0; i < count; i++) {
    const b = boxes[i];
    if (!b.hit) continue;
    const d = Math.abs(Math.max(b.tin, Math.min(b.tout, s)) - s);
    if (d < bestD) {
      bestD = d;
      zone = b.zone;
    }
  }
  if (zone === 'torso' && rng.chance(HITBOX.arm)) zone = 'arm';
  return zone;
}

/**
 * Край тела o поперёк линии огня по единичному (dx, dy) с той стороны, где она проходит (через (x, y)), px от центра: пуля
 * слева направо — до макушки или ступней, сверху вниз — до плеча (в профиль ближе; у бегущего корпус вынесен вперёд).
 * Свой на линии огня (Gunner) — по рисунку, а не по кругу ходьбы.
 */
export function bodyAcross(o: Character, dx: number, dy: number, x: number, y: number, now = Infinity): number {
  fill(o, now);
  const s = (y - o.y) * dx - (x - o.x) * dy < 0 ? -1 : 1;
  const nx = -dy * s;
  const ny = dx * s;
  let far = 0;
  for (let i = 0; i < count; i++) {
    const b = boxes[i];
    far = Math.max(far, nx * (nx > 0 ? b.x1 : b.x0) + ny * (ny > 0 ? b.y1 : b.y0));
  }
  return far;
}

/** Куда целиться ИИ по цели t: сдвиг от центра по вертикали (середина корпуса), px. */
export function aimOffsetY(t: Character): number {
  if (t.downed) return 0;
  if (isLow(t)) return t.dash!.kind === 'slide' ? HITBOX.slide.aimY : HITBOX.dive.aimY;
  const A = t.trench ? HITBOX.aimY.trench : HITBOX.aimY;
  return up(t.crouch ? A.crouch : A.stand, bodySizeOf(t.faction, t.profession));
}
