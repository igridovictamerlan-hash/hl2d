/**
 * ПРОБЫ стилей пешек (лист sheets/style-trials.html): шесть способов нарисовать одну и ту же внешность (PixelSpec) —
 * плакатный силуэт, фишка на подставке, бумажная кукла на шарнирах, тушь, фигурка из блоков, мелкие пиксели.
 * Только эскизы для выбора, в игру не входят. Векторные стили рисуются в «единицах фигуры»: подошвы y = 0,
 * макушка y ≈ −103, U — px мира на единицу; p — фаза шага от −1 до 1 (0 — стоит).
 */
import { PIXEL } from '../config/pixelPawns';
import { Grid, hex, lum, mix, outline, part, rgb, shade } from '../entities/pixel/grid';
import { sleeveOf } from '../entities/pixel/pixelBody';
import { pixelSpecOf } from '../entities/pixel/pixelSpec';
import type { LookEntry } from './pixelLooks';
import { paintTall, TALL } from './tallPawn';

export type Dir4 = 'S' | 'E' | 'N' | 'W';
type Ctx = CanvasRenderingContext2D;
type P = [number, number];
type Hat = 'none' | 'helmet' | 'fullhelm' | 'cap' | 'peaked' | 'ushanka' | 'hood' | 'soft' | 'brim' | 'chef';

/** Общая для всех стилей выжимка внешности. */
export interface Fig {
  key: string;
  skin: string; hair: string; hairLong: boolean; bald: boolean;
  hat: Hat; hatColor: string; hatTrim: string;
  mask: string | null; lens: string; visor: string; eye: string;
  coat: string; long: boolean; shirt: string | null; vest: string | null;
  pants: string; boots: string; sleeve: string; hand: string;
  belt: string | null; band: string | null; pack: string | null; skirt: string | null;
  accent: string;
}

const HATS: Record<string, Hat> = {
  flak: 'helmet', recon: 'helmet', mich: 'helmet', marine: 'fullhelm', peaked: 'peaked', cap: 'cap', fieldcap: 'cap',
  flatcap: 'cap', cadet: 'cap', ushanka: 'ushanka', hood: 'hood', kerchief: 'soft', bandana: 'soft', beanie: 'soft',
  beret: 'soft', fedora: 'brim', bowler: 'brim', tophat: 'brim', pillbox: 'brim', chef: 'chef',
};
const LONG = ['ragcoat', 'trench', 'camel', 'fur', 'greatcoat', 'labcoat', 'robe'];
const OPEN = ['cardigan', 'blazer', 'suit', 'tux', 'greatcoat', 'labcoat', 'camel', 'suitcoat'];

export function figOf(e: LookEntry): Fig {
  const sp = pixelSpecOf(e.look);
  return {
    key: e.title,
    skin: sp.skin, hair: sp.hair, hairLong: sp.hairStyle === 'long', bald: sp.hairStyle === 'bald',
    hat: sp.head ? HATS[sp.head] ?? 'soft' : 'none', hatColor: sp.headColor, hatTrim: sp.headTrim || shade(sp.headColor, 0.25),
    mask: sp.face === 'gas' || sp.face === 's10' || sp.face === 'balaclava' ? sp.faceColor : null,
    lens: sp.lens, visor: sp.visor, eye: sp.eye,
    coat: sp.outer ? sp.outerColor : sp.top, long: LONG.includes(sp.outer ?? ''),
    shirt: sp.outer && OPEN.includes(sp.outer) ? sp.top : null, vest: sp.armor ? sp.armorColor : sp.hivis,
    pants: sp.pants, boots: sp.boots, sleeve: sleeveOf(sp), hand: sp.hand,
    belt: sp.belt, band: sp.band, pack: sp.pack, skirt: sp.skirt, accent: e.look.color,
  };
}

/** px мира на единицу фигуры: рост ≈ 34 px (пешка игры — 29). */
export const U = 0.33;
const INK = '#16130f';

// ——— Фигура многоугольниками (плакат и тушь; голова и убор — ещё и у куклы) ———
type Role = 'coat' | 'pants' | 'boots' | 'skin' | 'head' | 'shade' | 'hair' | 'hat' | 'trim' | 'vest' | 'mask' | 'glow' | 'shirt' | 'dark';
interface Poly { pts: P[]; c: string; role: Role }
type Add = (pts: P[], c: string, role: Role) => void;
const R = (x0: number, y0: number, x1: number, y1: number): P[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

function adder(out: Poly[]): Add {
  return (pts, c, role) => {
    let a = 0;
    for (let i = 0; i < pts.length; i++) { const q = pts[(i + 1) % pts.length]; a += pts[i][0] * q[1] - q[0] * pts[i][1]; }
    out.push({ pts: a < 0 ? pts.slice().reverse() : pts, c, role });
  };
}

function headPolys(f: Fig, dir: 'S' | 'E' | 'N', add: Add): void {
  const side = dir === 'E';
  const S = dir === 'S';
  if (f.hat === 'hood' && S) add([[-11, -84], [-10, -103], [0, -108], [10, -103], [11, -84]], f.hatColor, 'hat');
  if (f.hairLong && S) add([[-10, -99], [10, -99], [11, -78], [-11, -78]], shade(f.hair, -0.12), 'hair');
  add(side ? R(-2, -87, 4, -81) : R(-3, -87, 3, -81), shade(f.skin, -0.2), 'skin');
  add(side ? [[-7, -103], [5, -103], [9, -97], [9, -90], [6, -84], [-4, -84], [-8, -90]] : [[-6, -103], [6, -103], [8, -97], [7, -88], [3, -84], [-3, -84], [-7, -88], [-8, -97]], f.skin, 'head');
  if (S) add(R(-7, -96, 7, -92.5), shade(f.skin, -0.45), 'shade');
  if (side) add(R(3, -96, 9, -92.5), shade(f.skin, -0.45), 'shade');
  if (!f.bald) {
    if (S) add([[-8.5, -97], [-7, -104.5], [7, -104.5], [8.5, -97], [6, -98.5], [-6, -98.5]], f.hair, 'hair');
    else if (side) add([[-9, -104], [6, -104.5], [8, -99], [0, -98], [-3, -88], [-9, -88]], f.hair, 'hair');
    else add([[-8.5, -96], [-7, -104.5], [7, -104.5], [8.5, -96], [7.5, f.hairLong ? -78 : -87], [-7.5, f.hairLong ? -78 : -87]], f.hair, 'hair');
    if (f.hairLong && side) add([[-10, -100], [-3, -100], [-2, -78], [-10, -78]], shade(f.hair, -0.12), 'hair');
  }
  if (f.mask && dir !== 'N') {
    add(side ? [[1, -94], [10, -94], [11, -86], [4, -84]] : [[-7.5, -94], [7.5, -94], [6, -84], [-6, -84]], f.mask, 'mask');
    if (S) { add(R(-6, -93, -2, -90), f.lens, 'glow'); add(R(2, -93, 6, -90), f.lens, 'glow'); add(R(-2.5, -89, 2.5, -84), shade(f.mask, 0.18), 'mask'); }
    else { add(R(4.5, -93, 8.5, -90), f.lens, 'glow'); add(R(9, -90, 14, -85), shade(f.mask, 0.18), 'mask'); }
  }
  const c = f.hatColor;
  const t = f.hatTrim;
  const dk = shade(c, -0.4);
  switch (f.hat) {
    case 'helmet':
      add(side ? [[-10, -96], [-9, -105], [0, -108], [8, -105], [10, -96]] : [[-10, -96], [-9, -104], [-5, -107.5], [5, -107.5], [9, -104], [10, -96]], c, 'hat');
      break;
    case 'fullhelm':
      add(side ? [[-9, -84], [-10, -100], [-5, -107], [6, -107], [11, -99], [11, -87], [7, -83]] : [[-8, -83], [-10, -98], [-6, -107], [6, -107], [10, -98], [8, -83]], c, 'hat');
      if (S) { add(R(-8, -97, 8, -91), f.visor, 'dark'); add(R(-6, -95.5, -2.5, -92.5), f.eye, 'glow'); add(R(2.5, -95.5, 6, -92.5), f.eye, 'glow'); }
      if (side) { add(R(1, -97, 11, -91), f.visor, 'dark'); add(R(6, -95.5, 9.5, -92.5), f.eye, 'glow'); }
      break;
    case 'cap':
      add(side ? [[-8, -97], [-8, -105], [7, -105], [8, -97]] : [[-8.5, -97], [-8, -105], [8, -105], [8.5, -97]], c, 'hat');
      if (S) add([[-9, -98], [9, -98], [8, -95], [-8, -95]], dk, 'dark');
      if (side) add([[7, -99], [15, -97], [15, -95], [7, -96]], dk, 'dark');
      break;
    case 'peaked':
      add(side ? [[-10, -109], [10, -109], [8, -101], [-8, -101]] : [[-11, -109], [11, -109], [9, -101], [-9, -101]], c, 'hat');
      add(side ? R(-8, -101, 8, -98) : R(-9, -101, 9, -98), t, 'trim');
      if (S) add([[-9, -98], [9, -98], [8, -95], [-8, -95]], INK, 'dark');
      if (side) add([[7, -98], [15, -96], [15, -94], [7, -95]], INK, 'dark');
      break;
    case 'ushanka':
      add(side ? [[-9, -98], [-9, -106], [8, -106], [9, -98]] : [[-10, -98], [-9, -106], [9, -106], [10, -98]], c, 'hat');
      add(side ? R(-9, -100, 9, -97) : R(-10, -100, 10, -97), t, 'trim');
      if (side) add(R(-8, -97, 0, -87), c, 'hat');
      else { add([[-11, -98], [-7.5, -98], [-7.5, -86], [-10.5, -87]], c, 'hat'); add([[11, -98], [7.5, -98], [7.5, -86], [10.5, -87]], c, 'hat'); }
      break;
    case 'hood':
      if (side) add([[-11, -82], [-11, -100], [-3, -108], [6, -106], [8, -100], [2, -98], [0, -82]], c, 'hat');
      else if (dir === 'N') add([[-11, -82], [-10, -103], [0, -108], [10, -103], [11, -82]], c, 'hat');
      else add([[-9, -98], [-8, -105], [0, -108], [8, -105], [9, -98], [6, -100], [-6, -100]], c, 'hat');
      break;
    case 'soft':
      add(side ? [[-9, -97], [-8, -105], [6, -106], [8, -98]] : [[-9, -97], [-8, -105], [8, -105], [9, -97]], c, 'hat');
      if (dir === 'N') add([[-8.5, -97], [8.5, -97], [7.5, -88], [-7.5, -88]], c, 'hat');
      break;
    case 'brim':
      add(R(-7.5, -109, 7.5, -98), c, 'hat');
      add(R(-7.5, -101, 7.5, -98), t, 'trim');
      add(R(-13, -98, 13, -95.5), shade(c, -0.15), 'hat');
      break;
    case 'chef':
      add([[-8, -98], [-10.5, -113], [10.5, -113], [8, -98]], c, 'hat');
      break;
    default:
  }
}

function figurePolys(f: Fig, dir: 'S' | 'E' | 'N', p: number): Poly[] {
  const out: Poly[] = [];
  const add = adder(out);
  if (dir === 'E') {
    const far = (c: string) => shade(c, -0.28);
    const leg = (q: number, dark: boolean) => {
      const fx = 9 * q;
      const up = q < 0 ? 0 : 3 * q;
      const tone = dark ? far : (c: string) => c;
      add([[-5, -48], [5, -48], [fx + 3.5, -7 - up], [fx - 3.5, -7 - up]], tone(f.pants), 'pants');
      add([[fx - 4, -8 - up], [fx + 4, -8 - up], [fx + 8.5, -up], [fx - 4, -up]], tone(f.boots), 'boots');
    };
    const arm = (q: number, dark: boolean) => {
      const hx = -9 * q;
      const tone = dark ? far : (c: string) => c;
      add([[-3, -80], [3, -80], [hx + 2.5, -46], [hx - 2.5, -46]], tone(f.sleeve), 'coat');
      add(R(hx - 2.5, -46, hx + 2.5, -40), tone(f.hand), 'skin');
    };
    arm(-p, true);
    leg(-p, true);
    leg(p, false);
    if (f.pack) add(R(-14, -79, -6, -55), f.pack, 'dark');
    if (f.skirt && !f.long) add([[-7, -48], [7, -48], [10, -28], [-10, -28]], f.skirt, 'coat');
    if (f.long) add([[-7, -50], [7, -50], [10, -20], [-10, -20]], f.coat, 'coat');
    add([[-6, -83], [5, -83], [8, -70], [7, -45], [-7, -45], [-8, -70]], f.coat, 'coat');
    if (f.vest) add([[-8, -81], [7, -81], [9, -56], [-8.5, -56]], f.vest, 'vest');
    if (f.belt && !f.long) add(R(-7.5, -48, 7.5, -45), f.belt, 'dark');
    arm(p, false);
    if (f.band) add(R(-3.2 - 2.2 * p, -68, 3.2 - 2.2 * p, -63), f.band, 'glow');
    headPolys(f, 'E', add);
    return out;
  }
  const back = dir === 'N';
  for (const s of [-1, 1]) {
    const lift = Math.max(0, -s * p) * 5;
    add([[s * 1, -48], [s * 12, -48], [s * 11, -7 - lift], [s * 3, -7 - lift]], f.pants, 'pants');
    add([[s * 2.5, -8 - lift], [s * 11.5, -8 - lift], [s * 12.5, -lift], [s * 2, -lift]], f.boots, 'boots');
  }
  if (f.skirt && !f.long) add([[-12, -48], [12, -48], [15, -28], [-15, -28]], f.skirt, 'coat');
  if (f.long) add([[-13, -50], [13, -50], [16, -20], [-16, -20]], f.coat, 'coat');
  add([[-10, -83], [10, -83], [17, -79], [13, -45], [-13, -45], [-17, -79]], f.coat, 'coat');
  if (f.shirt && !back) add([[-3.5, -83], [3.5, -83], [1.5, -50], [-1.5, -50]], f.shirt, 'shirt');
  if (f.vest) add([[-13.5, -80], [13.5, -80], [12.5, -55], [-12.5, -55]], f.vest, 'vest');
  if (f.belt && !f.long) add(R(-12.8, -48, 12.8, -45), f.belt, 'dark');
  if (f.pack && back) add(R(-9, -79, 9, -55), f.pack, 'dark');
  for (const s of [-1, 1]) {
    const sw = s * p * 3;
    add([[s * 17, -79], [s * 21, -76], [s * 22, -45 + sw], [s * 17, -45 + sw]], f.sleeve, 'coat');
    add([[s * 22, -45 + sw], [s * 17, -45 + sw], [s * 17.5, -39 + sw], [s * 21.5, -39 + sw]], f.hand, 'skin');
  }
  if (f.band) add(R(-22, -68, -17, -63), f.band, 'glow');
  headPolys(f, dir, add);
  return out;
}

function trace(ctx: Ctx, pts: P[]): void {
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}
/** Перейти в единицы фигуры (W — зеркало E). */
function enter(ctx: Ctx, dir: Dir4, k: number): 'S' | 'E' | 'N' {
  ctx.scale(k * U * (dir === 'W' ? -1 : 1), k * U);
  return dir === 'W' ? 'E' : dir;
}

// ——— 1. Плакатный силуэт: плоские тона без контура, тень на половину фигуры, лица нет ———
export function drawPoster(ctx: Ctx, f: Fig, dir: Dir4, p: number, k: number): void {
  const polys = figurePolys(f, enter(ctx, dir, k), p);
  for (const q of polys) {
    ctx.beginPath();
    trace(ctx, q.pts);
    ctx.fillStyle = q.role === 'glow' ? q.c : mix(q.c, '#857868', 0.14);
    ctx.fill();
  }
  ctx.beginPath();
  for (const q of polys) if (q.role !== 'glow') trace(ctx, q.pts);
  ctx.clip();
  ctx.fillStyle = 'rgba(24,16,10,0.26)';
  ctx.fillRect(0.6, -125, 60, 130);
}

// ——— 4. Тушь: чёрное и бумага, неровная линия, штрих в тени, один цвет на персонажа ———
const PAPER = '#e9e0cc';
function rnd(i: number, j: number): number {
  let n = Math.imul(i + 1, 374761393) ^ Math.imul(j + 7, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295 - 0.5;
}
export function drawInk(ctx: Ctx, f: Fig, dir: Dir4, p: number, k: number): void {
  const polys = figurePolys(f, enter(ctx, dir, k), p);
  const spot = mix(lum(f.coat) < 0.24 ? f.accent : f.coat, '#b5432e', 0.25);
  const tone = (q: Poly): string => {
    if (q.role === 'glow' || q.role === 'trim') return mix(f.accent, '#c8452f', 0.3);
    if (q.role === 'coat' && lum(f.coat) >= 0.24) return spot;
    if (q.role === 'skin' || q.role === 'head') return PAPER;
    if (q.role === 'shade' || q.role === 'boots' || q.role === 'dark') return INK;
    return lum(q.c) < 0.42 ? INK : PAPER;
  };
  ctx.lineJoin = 'round';
  const paper: P[][] = [];
  polys.forEach((q, i) => {
    const pts = q.pts.map(([x, y], j): P => [x + rnd(i, j) * 1.5, y + rnd(j, i + 31) * 1.5]);
    const c = tone(q);
    ctx.beginPath();
    trace(ctx, pts);
    ctx.fillStyle = c;
    ctx.fill();
    ctx.strokeStyle = c === INK ? PAPER : INK;
    ctx.lineWidth = c === INK ? 0.7 : 2.1;
    ctx.stroke();
    if (c !== INK) paper.push(pts);
  });
  // Штриховка — только по светлому, на теневой стороне.
  ctx.beginPath();
  for (const pts of paper) trace(ctx, pts);
  ctx.clip();
  ctx.beginPath();
  for (let y = -130; y < 40; y += 4.2) { ctx.moveTo(4, y); ctx.lineTo(34, y - 22); }
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.8;
  ctx.stroke();
}

// ——— 3. Бумажная кукла: части на шарнирах, вырезаны из бумаги (тень под каждой), суставы — заклёпки ———
const EDGE = '#2a231c';
function capsule(ctx: Ctx, a: P, b: P, w: number, c: string, shadow: number): void {
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b[0], b[1]);
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowOffsetX = shadow;
  ctx.shadowOffsetY = shadow;
  ctx.strokeStyle = EDGE;
  ctx.lineWidth = w + 2;
  ctx.stroke();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = c;
  ctx.lineWidth = w;
  ctx.stroke();
}
function shape(ctx: Ctx, pts: P[], c: string, shadow: number, round = 0): void {
  ctx.beginPath();
  if (round) ctx.roundRect(pts[0][0], pts[0][1], pts[2][0] - pts[0][0], pts[2][1] - pts[0][1], round);
  else trace(ctx, pts);
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowOffsetX = shadow;
  ctx.shadowOffsetY = shadow;
  ctx.fillStyle = c;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = EDGE;
  ctx.lineWidth = 1;
  ctx.lineJoin = 'round';
  ctx.stroke();
}
function brad(ctx: Ctx, at: P): void {
  ctx.beginPath();
  ctx.arc(at[0], at[1], 1.1, 0, Math.PI * 2);
  ctx.fillStyle = PIXEL.color.brass;
  ctx.fill();
}
const polar = (o: P, ang: number, len: number): P => [o[0] + Math.sin(ang) * len, o[1] + Math.cos(ang) * len];

export function drawDoll(ctx: Ctx, f: Fig, dir: Dir4, p: number, k: number): void {
  const d = enter(ctx, dir, k);
  const sh = k * 0.45;
  const paperOf = (c: string) => mix(c, '#cdbfa6', 0.12);
  const far = (c: string) => shade(paperOf(c), -0.25);
  const headPart = () => {
    const polys: Poly[] = [];
    headPolys(f, d, adder(polys));
    const cx = d === 'E' ? 1 : 0;
    for (const q of polys) {
      if (q.role === 'shade') continue;
      if (q.role !== 'head') { shape(ctx, q.pts, q.role === 'glow' ? q.c : paperOf(q.c), q.role === 'hat' || q.role === 'hair' ? sh : 0); continue; }
      ctx.beginPath();
      ctx.ellipse(cx, -94, 8.5, 10, 0, 0, Math.PI * 2);
      ctx.fillStyle = paperOf(f.skin);
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowOffsetX = sh;
      ctx.shadowOffsetY = sh;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = EDGE;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = EDGE;
      if (d === 'S') { ctx.fillRect(-4.4, -95, 2, 2.6); ctx.fillRect(2.4, -95, 2, 2.6); }
      if (d === 'E') ctx.fillRect(5, -95, 2, 2.6);
    }
  };
  if (d === 'E') {
    const hip: P = [0, -47];
    const leg = (q: number, dark: boolean) => {
      const a = 0.5 * q;
      const knee = polar(hip, a, 20);
      const ankle = polar(knee, a - (q < 0 ? -0.6 * q : 0.08 * q), 20);
      const tone = dark ? far : paperOf;
      capsule(ctx, hip, knee, 9, tone(f.pants), sh);
      capsule(ctx, knee, ankle, 7.5, tone(f.pants), 0);
      capsule(ctx, [ankle[0], ankle[1] + 3], [ankle[0] + 5, ankle[1] + 3.6], 6, tone(f.boots), sh);
      if (!dark) brad(ctx, knee);
    };
    const arm = (q: number, dark: boolean) => {
      const s: P = [0, -78];
      const a = -0.5 * q;
      const elbow = polar(s, a, 16);
      const wrist = polar(elbow, a + 0.25 + 0.25 * Math.abs(q), 15);
      const tone = dark ? far : paperOf;
      capsule(ctx, s, elbow, 6.5, tone(f.sleeve), sh);
      capsule(ctx, elbow, wrist, 5.5, tone(f.sleeve), 0);
      capsule(ctx, wrist, polar(wrist, a + 0.4, 2), 4.5, tone(f.hand), 0);
      if (!dark) { brad(ctx, s); brad(ctx, elbow); }
    };
    arm(-p, true);
    leg(-p, true);
    leg(p, false);
    if (f.pack) shape(ctx, R(-15, -79, -7, -55), paperOf(f.pack), sh, 2);
    if (f.long) shape(ctx, [[-8, -52], [8, -52], [10, -22], [-10, -22]], paperOf(f.coat), sh);
    shape(ctx, R(-7.5, -84, 7.5, -45), paperOf(f.coat), sh, 5);
    if (f.vest) shape(ctx, R(-8.5, -82, 8.5, -57), paperOf(f.vest), 0, 3);
    if (f.belt && !f.long) shape(ctx, R(-7.5, -49, 7.5, -45.5), f.belt, 0);
    headPart();
    arm(p, false);
    return;
  }
  for (const s of [-1, 1]) {
    const lift = Math.max(0, -s * p) * 6;
    const hip: P = [s * 5.5, -47];
    const knee: P = [s * (6 + lift * 0.35), -27 - lift * 0.6];
    const ankle: P = [s * 6, -7 - lift];
    capsule(ctx, hip, knee, 9, paperOf(f.pants), sh);
    capsule(ctx, knee, ankle, 7.5, paperOf(f.pants), 0);
    capsule(ctx, [s * 5.5, -3.4 - lift], [s * 8, -3.4 - lift], 6, paperOf(f.boots), sh);
    brad(ctx, knee);
  }
  if (f.long) shape(ctx, [[-13, -52], [13, -52], [15.5, -22], [-15.5, -22]], paperOf(f.coat), sh);
  shape(ctx, R(-13, -84, 13, -45), paperOf(f.coat), sh, 5);
  if (f.shirt && d === 'S') shape(ctx, [[-3.5, -83], [3.5, -83], [1.5, -50], [-1.5, -50]], paperOf(f.shirt), 0);
  if (f.vest) shape(ctx, R(-13.5, -82, 13.5, -57), paperOf(f.vest), 0, 3);
  if (f.pack && d === 'N') shape(ctx, R(-9, -80, 9, -56), paperOf(f.pack), sh, 2);
  if (f.belt && !f.long) shape(ctx, R(-13, -49, 13, -45.5), f.belt, 0);
  for (const s of [-1, 1]) {
    const sw = s * p * 3;
    const sho: P = [s * 15.5, -78];
    const elbow: P = [s * 18, -62 + sw * 0.4];
    const wrist: P = [s * 18, -47 + sw];
    capsule(ctx, sho, elbow, 6.5, paperOf(f.sleeve), sh);
    capsule(ctx, elbow, wrist, 5.5, paperOf(f.sleeve), 0);
    capsule(ctx, wrist, [wrist[0], wrist[1] + 2.5], 4.5, paperOf(f.hand), 0);
    if (s < 0 && f.band) capsule(ctx, [s * 16.6, -70], [s * 17, -67.5], 6.6, f.band, 0);
    brad(ctx, sho);
    brad(ctx, elbow);
  }
  headPart();
}

// ——— 5. Фигурка из блоков: каждая часть — коробка с лицевой, верхней и боковой гранью ———
function box(ctx: Ctx, x: number, y: number, w: number, h: number, d: number, c: string): void {
  const dx = d * 0.5;
  const dy = -d * 0.36;
  const face = (pts: P[], col: string) => {
    ctx.beginPath();
    trace(ctx, pts);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.strokeStyle = shade(c, -0.55);
    ctx.lineWidth = 0.7;
    ctx.lineJoin = 'round';
    ctx.stroke();
  };
  face([[x + w, y], [x + w + dx, y + dy], [x + w + dx, y + h + dy], [x + w, y + h]], shade(c, -0.28));
  face([[x, y], [x + w, y], [x + w + dx, y + dy], [x + dx, y + dy]], shade(c, 0.2));
  face(R(x, y, x + w, y + h), c);
}
function blockHead(ctx: Ctx, f: Fig, d: 'S' | 'E' | 'N'): void {
  const E = d === 'E';
  const x0 = E ? -8 : -9;
  const w = E ? 17 : 18;
  const dep = E ? 16 : 14;
  if (f.hairLong && d === 'N') box(ctx, x0 - 0.5, -103, w + 1, 24, dep, f.hair);
  box(ctx, x0, -103, w, 18, dep, f.skin);
  if (d === 'S') { ctx.fillStyle = INK; ctx.fillRect(-5.5, -96, 2.6, 3.2); ctx.fillRect(2.9, -96, 2.6, 3.2); }
  if (E) { ctx.fillStyle = INK; ctx.fillRect(4.5, -96, 2.6, 3.2); }
  if (f.mask && d !== 'N') {
    ctx.fillStyle = f.mask;
    ctx.fillRect(E ? 0 : x0, -98, E ? 9 : w, 13);
    ctx.fillStyle = f.lens;
    if (E) ctx.fillRect(4, -96.5, 4, 3.4); else { ctx.fillRect(-6.5, -96.5, 4.5, 3.4); ctx.fillRect(2, -96.5, 4.5, 3.4); }
    box(ctx, E ? 9 : -3, -91, E ? 5 : 6, 6, E ? 6 : 4, shade(f.mask, 0.15));
  }
  if (!f.bald && f.hat === 'none') {
    box(ctx, x0 - 0.5, -106, w + 1, d === 'N' ? 15 : 5, dep + 0.6, f.hair);
    if (E) box(ctx, x0 - 0.5, -101, 5, 9, dep + 0.6, f.hair);
  }
  const c = f.hatColor;
  switch (f.hat) {
    case 'helmet': box(ctx, x0 - 1.5, -108, w + 3, 9, dep + 3, c); break;
    case 'fullhelm':
      box(ctx, x0 - 1.5, -107, w + 3, 23, dep + 3, c);
      if (d !== 'N') {
        ctx.fillStyle = f.visor;
        ctx.fillRect(E ? 1 : -8, -98, E ? 9.5 : 16, 6);
        ctx.fillStyle = f.eye;
        if (E) ctx.fillRect(5.5, -96.5, 3.5, 3); else { ctx.fillRect(-6, -96.5, 3.5, 3); ctx.fillRect(2.5, -96.5, 3.5, 3); }
      }
      break;
    case 'cap':
      box(ctx, x0 - 0.5, -107, w + 1, 7, dep + 1, c);
      if (d === 'S') box(ctx, -9, -100, 18, 2, 3, shade(c, -0.35));
      if (E) box(ctx, 9, -100, 7, 2, dep, shade(c, -0.35));
      break;
    case 'peaked':
      box(ctx, x0 - 0.5, -103, w + 1, 3, dep + 1, f.hatTrim);
      box(ctx, x0 - 2.5, -110, w + 5, 7, dep + 4, c);
      if (d === 'S') box(ctx, -9, -100, 18, 2, 3, INK);
      if (E) box(ctx, 9, -100, 7, 2, dep, INK);
      break;
    case 'ushanka':
      if (E) box(ctx, x0 - 1, -99, 8, 11, dep + 2, c);
      else { box(ctx, x0 - 2.5, -99, 3, 11, dep, c); box(ctx, x0 + w - 0.5, -99, 3, 11, dep, c); }
      box(ctx, x0 - 1.5, -101.5, w + 3, 3, dep + 3, f.hatTrim);
      box(ctx, x0 - 1.5, -108, w + 3, 7, dep + 3, c);
      break;
    case 'hood':
      if (d === 'N') box(ctx, x0 - 1.5, -107, w + 3, 24, dep + 3, c);
      else if (E) { box(ctx, x0 - 1.5, -101, 8, 18, dep + 3, c); box(ctx, x0 - 1.5, -108, w + 2, 7, dep + 3, c); }
      else { box(ctx, x0 - 2.5, -101, 3, 18, dep, c); box(ctx, x0 + w - 0.5, -101, 3, 18, dep, c); box(ctx, x0 - 1.5, -108, w + 3, 7, dep + 3, c); }
      break;
    case 'soft': box(ctx, x0 - 0.5, -107, w + 1, d === 'N' ? 14 : 7, dep + 1, c); break;
    case 'brim':
      box(ctx, x0 - 5, -100, w + 10, 2, dep + 9, shade(c, -0.15));
      box(ctx, x0 + 1.5, -110, w - 3, 10, dep - 3, c);
      break;
    case 'chef': box(ctx, x0, -116, w, 14, dep, c); break;
    default:
  }
}
export function drawBlocks(ctx: Ctx, f: Fig, dir: Dir4, p: number, k: number): void {
  const d = enter(ctx, dir, k);
  if (d === 'E') {
    const limb = (hx: number, hy: number, ang: number, draw: () => void, deep: boolean) => {
      ctx.save();
      ctx.translate(hx + (deep ? 4.5 : 0), hy - (deep ? 3.2 : 0));
      ctx.rotate(ang);
      draw();
      ctx.restore();
    };
    const leg = (q: number, deep: boolean) => limb(0, -47, -0.42 * q, () => {
      const t = deep ? (c: string) => shade(c, -0.2) : (c: string) => c;
      box(ctx, -4.5, 0, 9, 40, 8, t(f.pants));
      box(ctx, -5, 39, 12, 8, 9, t(f.boots));
    }, deep);
    const arm = (q: number, deep: boolean) => limb(0, -80, 0.42 * q, () => {
      const t = deep ? (c: string) => shade(c, -0.2) : (c: string) => c;
      box(ctx, -3.5, 0, 7, 31, 7, t(f.sleeve));
      box(ctx, -3.5, 31, 7, 6, 7, t(f.hand));
    }, deep);
    arm(-p, true);
    leg(-p, true);
    leg(p, false);
    if (f.pack) box(ctx, -15, -79, 8, 24, 16, f.pack);
    if (f.long) box(ctx, -8, -50, 16, 29, 20, f.coat);
    box(ctx, -7, -83, 14, 38, 18, f.coat);
    if (f.vest) box(ctx, -8, -81, 16, 25, 20, f.vest);
    blockHead(ctx, f, 'E');
    arm(p, false);
    return;
  }
  for (const s of [-1, 1]) {
    const lift = Math.max(0, -s * p) * 5;
    const x = s < 0 ? -11 : 2;
    box(ctx, x, -47, 9, 40 - lift, 9, f.pants);
    box(ctx, x - 1, -8 - lift, 11, 8, 11, f.boots);
  }
  if (f.long) box(ctx, -14, -50, 28, 29, 12, f.coat);
  const armBox = (s: number) => {
    const sw = s * p * 3;
    const x = s < 0 ? -20.5 : 13.5;
    box(ctx, x, -45 + sw, 7, 6, 8, f.hand);
    box(ctx, x, -82, 7, 37 + sw, 8, f.sleeve);
    if (s < 0 && f.band) { ctx.fillStyle = f.band; ctx.fillRect(x, -70, 7, 5); }
  };
  armBox(-1);
  box(ctx, -13, -83, 26, 38, 11, f.coat);
  if (f.shirt && d === 'S') { ctx.fillStyle = f.shirt; ctx.fillRect(-2.5, -83, 5, 33); }
  if (f.belt && !f.long) { ctx.fillStyle = f.belt; ctx.fillRect(-13, -48, 26, 3); }
  if (f.vest) box(ctx, -14, -81, 28, 24, 13, f.vest);
  if (f.pack && d === 'N') box(ctx, -9, -79, 18, 24, 6, f.pack);
  armBox(1);
  blockHead(ctx, f, d);
}

// ——— Сеточные стили: общий вывод сетки на холст ———
const grids = new Map<string, Grid>();
function cached(key: string, make: () => Grid): Grid {
  let g = grids.get(key);
  if (!g) grids.set(key, (g = make()));
  return g;
}
function blitGrid(ctx: Ctx, g: Grid, cx: number, ground: number, px: number): void {
  for (let j = 0; j < g.h; j++) for (let i = 0; i < g.w; i++) {
    const c = g.px(i, j);
    if (!c) continue;
    ctx.fillStyle = c;
    ctx.fillRect((i - g.ox - cx) * px, (j - g.oy - ground) * px, px + 0.04, px + 0.04);
  }
}
const stepOf = (p: number): 0 | 1 | 2 => (p > 0.3 ? 1 : p < -0.3 ? 2 : 0);

// ——— 6. Мелкие пиксели: фигурка 8×25 без лица, читается силуэт, убор и цвет формы ———
const TINY = { w: 28, h: 34, ox: 2, oy: 5, ground: 26, unit: 1.2 };
function paintTiny(f: Fig, dir: Dir4, step: 0 | 1 | 2): Grid {
  const g = new Grid(TINY.w, TINY.h);
  g.ox = TINY.ox;
  g.oy = TINY.oy;
  const E = dir === 'E' || dir === 'W';
  const hat = f.hat;
  const hc = f.hatColor;
  if (E) {
    const farP = shade(f.pants, -0.25);
    if (step) {
      const d = step === 1 ? 2 : -2;
      g.rect(11 - d, 15, 2, 8, farP); g.rect(11 - d, 23, 3, 2, shade(f.boots, -0.25));
      g.rect(11, 15, 2, 3, f.pants);
      g.rect(11 + d, 17, 2, 6, f.pants); g.rect(11 + d, 23, 3, 2, f.boots);
    } else {
      part(g, 10, 15, 3, 8, f.pants);
      g.rect(10, 23, 4, 2, f.boots);
    }
    if (f.pack) g.rect(8, 7, 2, 6, f.pack);
    part(g, 10, 6, 4, 10, f.coat);
    if (f.long) part(g, 9, 14, 5, 6, f.coat);
    if (f.vest) g.rect(10, 7, 4, 5, f.vest);
    const ax = 11 + (step === 1 ? -1 : step === 2 ? 1 : 0);
    g.rect(11, 7, 1, 4, shade(f.sleeve, -0.12));
    g.rect(ax, 11, 1, 3, shade(f.sleeve, -0.12));
    g.set(ax, 14, f.hand);
    part(g, 10, 2, 4, 4, f.skin);
    if (!f.bald) { g.rect(10, 1, 4, 1, f.hair); g.rect(10, 2, 1, f.hairLong ? 5 : 2, f.hair); }
    if (f.mask) { g.rect(12, 3, 2, 3, f.mask); g.set(13, 3, f.lens); g.set(14, 5, shade(f.mask, 0.2)); }
    if (hat === 'helmet') g.rect(9, 0, 6, 2, hc);
    else if (hat === 'fullhelm') { g.rect(9, 0, 6, 6, hc); g.rect(12, 3, 3, 1, f.eye); }
    else if (hat === 'peaked') { g.rect(9, 0, 6, 1, hc); g.rect(10, 1, 4, 1, f.hatTrim); g.rect(13, 2, 3, 1, INK); }
    else if (hat === 'cap') { g.rect(10, 0, 4, 2, hc); g.rect(13, 2, 3, 1, shade(hc, -0.35)); }
    else if (hat === 'ushanka') { g.rect(9, 0, 6, 2, hc); g.rect(10, 2, 2, 3, hc); }
    else if (hat === 'hood') { g.rect(9, 0, 5, 2, hc); g.rect(9, 2, 2, 5, hc); }
    else if (hat === 'brim') { g.rect(10, -1, 4, 2, hc); g.rect(8, 1, 8, 1, shade(hc, -0.15)); }
    else if (hat === 'chef') g.rect(10, -3, 4, 5, hc);
    else if (hat === 'soft') g.rect(10, 0, 4, 2, hc);
  } else {
    const back = dir === 'N';
    g.rect(9, 15, 6, 1, f.pants);
    for (const [x, up] of [[9, step === 1 ? 1 : 0], [13, step === 2 ? 1 : 0]] as const) {
      g.rect(x, 16, 2, 7 - up, x === 13 ? shade(f.pants, -0.14) : f.pants);
      g.rect(x, 23 - up, 2, 2, f.boots);
    }
    part(g, 9, 6, 6, 10, f.coat);
    if (f.long) part(g, 8, 14, 8, 6, f.coat);
    if (f.shirt && !back) g.rect(11, 6, 2, 8, f.shirt);
    if (f.vest) part(g, 9, 7, 6, 5, f.vest);
    if (f.belt && !f.long) g.rect(9, 15, 6, 1, f.belt);
    if (f.pack && back) g.rect(10, 7, 4, 6, f.pack);
    for (const [x, sw] of [[8, step === 2 ? -1 : 0], [15, step === 1 ? -1 : 0]] as const) {
      g.rect(x, 6, 1, 8 + sw, x === 15 ? shade(f.sleeve, -0.18) : f.sleeve);
      g.set(x, 14 + sw, f.hand);
    }
    if (f.band) g.set(8, 9, f.band);
    if (f.hairLong) g.rect(9, 2, 6, 5, shade(f.hair, -0.1));
    part(g, 10, 2, 4, 4, f.skin);
    if (!f.bald) { g.rect(10, 1, 4, 1, f.hair); if (back) g.rect(10, 2, 4, 3, f.hair); }
    if (f.mask && !back) { g.rect(10, 3, 4, 3, f.mask); g.set(10, 3, f.lens); g.set(13, 3, f.lens); }
    if (hat === 'helmet') g.rect(9, 0, 6, 2, hc);
    else if (hat === 'fullhelm') { g.rect(9, 0, 6, 6, hc); if (!back) g.rect(10, 3, 4, 1, f.eye); }
    else if (hat === 'peaked') { g.rect(9, 0, 6, 1, hc); g.rect(10, 1, 4, 1, f.hatTrim); if (!back) g.rect(10, 2, 4, 1, INK); }
    else if (hat === 'cap') { g.rect(10, 0, 4, 2, hc); if (!back) g.rect(10, 2, 4, 1, shade(hc, -0.35)); }
    else if (hat === 'ushanka') { g.rect(9, 0, 6, 2, hc); g.rect(9, 2, 1, 3, hc); g.rect(14, 2, 1, 3, hc); }
    else if (hat === 'hood') { g.rect(9, 0, 6, 2, hc); g.rect(9, 2, 1, 4, hc); g.rect(14, 2, 1, 4, hc); if (back) g.rect(10, 2, 4, 4, hc); }
    else if (hat === 'brim') { g.rect(10, -1, 4, 2, hc); g.rect(8, 1, 8, 1, shade(hc, -0.15)); }
    else if (hat === 'chef') g.rect(10, -3, 4, 5, hc);
    else if (hat === 'soft') { g.rect(10, 0, 4, 2, hc); if (back) g.rect(10, 2, 4, 3, hc); }
  }
  const out = outline(g);
  return dir === 'W' ? out.mirror() : out;
}
export function drawTiny(ctx: Ctx, f: Fig, dir: Dir4, p: number, k: number): void {
  const step = stepOf(p);
  const g = cached(`tiny|${f.key}|${dir}|${step}`, () => paintTiny(f, dir, step));
  ctx.translate(0, -Math.round(Math.abs(p) * 1.2) * 0.5 * k);
  blitGrid(ctx, g, PIXEL.cx, TINY.ground, k * TINY.unit);
}

// ——— 2. Фишка на подставке: плоская картонка с белой кромкой на круглом основании цвета стороны ———
const STAND_PX = 0.8;
export function drawStandee(ctx: Ctx, e: LookEntry, f: Fig, dir: Dir4, p: number, k: number): void {
  const g = cached(`tall|${f.key}|${dir}`, () => paintTall(pixelSpecOf(e.look), dir, 0));
  const px = k * STAND_PX;
  const baseY = -1.2 * k;
  // Основание: борт цвета стороны, тёмный верх, прорезь.
  const disc = (y: number, c: string, rx = 9.5) => {
    ctx.beginPath();
    ctx.ellipse(0, y, rx * k, rx * 0.36 * k, 0, 0, Math.PI * 2);
    ctx.fillStyle = c;
    ctx.fill();
  };
  disc(0.6 * k, shade(f.accent, -0.45));
  disc(baseY, f.accent);
  disc(baseY, '#211e1b', 8.1);
  ctx.save();
  // Шаг — фишку переставляют: наклон и подскок.
  ctx.translate(0, baseY + 0.6 * k - Math.abs(p) * 1.6 * k);
  ctx.rotate(0.09 * p);
  const sil = cached(`sil|${f.key}|${dir}`, () => g.map(() => '#efe7d6'));
  const edge = cached(`edge|${f.key}|${dir}`, () => g.map(() => '#a89f8c'));
  const b = 1.5 * px;
  blitGrid(ctx, edge, TALL.cx - (b + px * 0.9) / px, TALL.ground, px);
  for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]]) {
    ctx.save();
    ctx.translate(dx * b, dy * b);
    blitGrid(ctx, sil, TALL.cx, TALL.ground, px);
    ctx.restore();
  }
  blitGrid(ctx, g, TALL.cx, TALL.ground, px);
  ctx.restore();
}

/** Цвет в rgb() — для подписи‑образца на листе. */
export const css = (c: string): string => `rgb(${rgb(c).join(',')})`;

// ═══════════ Вторая серия проб (7–13) ═══════════

/** Часы листа, с: «кипящая» линия карандаша меняется по ним, а не по шагу. */
let clock = 0;
export function setClock(t: number): void {
  clock = t;
}
function union(ctx: Ctx, polys: Poly[]): void {
  ctx.beginPath();
  for (const q of polys) trace(ctx, q.pts);
}
function bounds(pts: P[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}
function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function hsl(c: string): [number, number, number] {
  const [r, g, b] = rgb(c).map((v) => v / 255);
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  const d = mx - mn;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function fromHsl(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return hex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}
function resetShadow(ctx: Ctx): void {
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.shadowColor = 'transparent';
}

// ——— 7. Теневой театр: фигура — тёмный силуэт с контровым светом слева сверху, светятся только линзы и повязка ———
const NIGHT = '#0f0e0d';
export function drawShadowPlay(ctx: Ctx, f: Fig, dir: Dir4, p: number, k: number): void {
  const flip = dir === 'W' ? -1 : 1;
  const polys = figurePolys(f, enter(ctx, dir, k), p);
  ctx.save();
  union(ctx, polys);
  ctx.clip();
  // Контровой свет — тёплый, с оттенком стороны: виден там, куда не дотянулся сдвинутый силуэт.
  ctx.fillStyle = mix(f.accent, '#f2d7a0', 0.55);
  ctx.fillRect(-40, -130, 80, 140);
  ctx.translate(1.6 * flip, 1.3);
  for (const q of polys) {
    if (q.role === 'glow') continue;
    ctx.beginPath();
    trace(ctx, q.pts);
    ctx.fillStyle = mix(NIGHT, q.c, 0.16);
    ctx.fill();
  }
  ctx.restore();
  for (const q of polys) {
    if (q.role !== 'glow') continue;
    ctx.beginPath();
    trace(ctx, q.pts);
    ctx.fillStyle = q.c;
    ctx.shadowColor = q.c;
    ctx.shadowBlur = 3 * k;
    ctx.fill();
  }
  resetShadow(ctx);
}

// ——— 8. Трафарет: три слоя краски из баллона (чёрный, цвет, белый) по стене, перемычки, ореол и потёки ———
export const WALL = '#8f897e';
const SPRAY_DARK = '#1c1b1e';
const SPRAY_LIGHT = '#ebe6da';
/** Один цвет на фигуру: цвет стороны, если он яркий, иначе — одежды, иначе — кирпично-красный. */
function spotOf(f: Fig): string {
  for (const c of [f.accent, f.coat]) {
    const [h, s] = hsl(c);
    if (s > 0.22) return fromHsl(h, Math.max(0.5, s), 0.44);
  }
  return '#b5452f';
}
export function drawStencil(ctx: Ctx, f: Fig, dir: Dir4, p: number, k: number): void {
  const d = enter(ctx, dir, k);
  const polys = figurePolys(f, d, p);
  const spot = spotOf(f);
  const paint = (c: string, role: Role): string => {
    if (role === 'glow') return spot;
    if (role === 'shade') return SPRAY_DARK;
    if (role === 'skin' || role === 'head') return SPRAY_LIGHT;
    const l = lum(c);
    return l < 0.3 ? SPRAY_DARK : l > 0.6 ? SPRAY_LIGHT : spot;
  };
  for (const q of polys) {
    const c = paint(q.c, q.role);
    ctx.beginPath();
    trace(ctx, q.pts);
    ctx.fillStyle = c;
    ctx.shadowColor = c;
    ctx.shadowBlur = 1.3 * k;
    ctx.fill();
  }
  resetShadow(ctx);
  // Перемычки: деталь вырезана отдельно — между деталями просвет стены.
  ctx.strokeStyle = WALL;
  ctx.lineWidth = 0.9;
  ctx.lineJoin = 'miter';
  for (const q of polys) {
    if (q.role === 'glow' || q.role === 'shade') continue;
    ctx.beginPath();
    trace(ctx, q.pts);
    ctx.stroke();
  }
  // Потёки из-под полы.
  const h = hashStr(f.key);
  const c = paint(f.coat, 'coat');
  const half = d === 'E' ? 5 : 10;
  ctx.fillStyle = c;
  for (let i = 0; i < 2; i++) {
    const x = ((h >>> (i * 5)) % (half * 2)) - half;
    const len = 3 + ((h >>> (i * 7 + 3)) % 7);
    const y0 = f.long ? -21 : -46;
    ctx.fillRect(x, y0, 0.9, len);
    ctx.beginPath();
    ctx.arc(x + 0.45, y0 + len, 0.75, 0, Math.PI * 2);
    ctx.fill();
  }
}

// ——— 9. Ризограф (самиздат): две краски растром со сдвигом от чёрной формы, наложение «умножением» ———
export const PAPER_RISO = '#efe7d4';
const RISO_RED = '#e2553f';
const RISO_TEAL = '#2f7a8a';
const RISO_BLACK = '#262224';
const halftones = new WeakMap<Ctx, Map<string, CanvasPattern>>();
/** Растр: точки на ромбической решётке, доля закраски level; угол растра — свой у каждой краски (розетка). */
function halftone(ctx: Ctx, ink: string, level: number, angle: number): CanvasPattern {
  let m = halftones.get(ctx);
  if (!m) halftones.set(ctx, (m = new Map()));
  const key = `${ink}|${level}|${angle}`;
  let pat = m.get(key);
  if (!pat) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 16;
    const g = cv.getContext('2d')!;
    g.fillStyle = ink;
    const r = Math.min(8, Math.sqrt((level * 128) / Math.PI));
    for (const [x, y] of [[8, 8], [0, 0], [16, 0], [0, 16], [16, 16]]) {
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
    pat = ctx.createPattern(cv, 'repeat')!;
    pat.setTransform(new DOMMatrix().rotate(angle).scale(0.22));
    m.set(key, pat);
  }
  return pat;
}
const quant = (v: number): number => Math.round(Math.max(0, Math.min(1, v)) * 6) / 6;
function risoLevel(q: Poly, red: boolean): number {
  if (q.role === 'glow') return red ? 1 : 0;
  if (q.role === 'skin' || q.role === 'head') return red ? 0.34 : 0;
  const [r, , b] = rgb(q.c);
  const dark = 1 - lum(q.c);
  const warm = (r - b) / 255;
  return quant(red ? dark * (0.35 + warm * 2.2) : dark * (0.75 - warm * 1.6));
}
export function drawRiso(ctx: Ctx, f: Fig, dir: Dir4, p: number, k: number): void {
  const flip = dir === 'W' ? -1 : 1;
  const polys = figurePolys(f, enter(ctx, dir, k), p);
  ctx.globalCompositeOperation = 'multiply';
  for (const [ink, ang, dx, dy] of [[RISO_RED, 15, 1.1, -0.6], [RISO_TEAL, 75, -0.7, 0.9]] as const) {
    ctx.save();
    ctx.translate(dx * flip, dy);
    for (const q of polys) {
      const level = risoLevel(q, ink === RISO_RED);
      if (level < 0.1) continue;
      ctx.beginPath();
      trace(ctx, q.pts);
      ctx.fillStyle = level > 0.95 ? ink : halftone(ctx, ink, level, ang);
      ctx.fill();
    }
    ctx.restore();
  }
  // Чёрная форма: глубокие тени сплошь, полутени — растром, линия по всем деталям.
  for (const q of polys) {
    if (q.role === 'glow') continue;
    const l = lum(q.c);
    if (q.role !== 'shade' && l >= 0.34) continue;
    const level = q.role === 'shade' || l < 0.09 ? 1 : quant(((0.34 - l) / 0.34) * 0.75);
    if (level < 0.1) continue;
    ctx.beginPath();
    trace(ctx, q.pts);
    ctx.fillStyle = level > 0.95 ? RISO_BLACK : halftone(ctx, RISO_BLACK, level, 45);
    ctx.fill();
  }
  ctx.strokeStyle = RISO_BLACK;
  ctx.lineWidth = 0.9;
  ctx.lineJoin = 'round';
  for (const q of polys) {
    if (q.role === 'glow' || q.role === 'shade') continue;
    ctx.beginPath();
    trace(ctx, q.pts);
    ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';
}

// ——— 10. Акварель: два прозрачных слоя заливки со сдвигом краёв, пигмент у кромки, холодная лессировка в тени ———
export const PAPER_WATER = '#ece4d2';
export function drawWatercolor(ctx: Ctx, f: Fig, dir: Dir4, p: number, k: number): void {
  const flip = dir === 'W' ? -1 : 1;
  const polys = figurePolys(f, enter(ctx, dir, k), p);
  ctx.lineJoin = 'round';
  polys.forEach((q, i) => {
    const wash = q.role === 'glow' ? q.c : mix(q.c, PAPER_WATER, 0.16);
    for (let pass = 0; pass < 2; pass++) {
      const pts = q.pts.map(([x, y], j): P => [x + rnd(i + pass * 57, j) * 2.2, y + rnd(j + pass * 31, i) * 2.2]);
      ctx.beginPath();
      trace(ctx, pts);
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = wash;
      ctx.fill();
      ctx.globalAlpha = 0.4;
      ctx.strokeStyle = shade(wash, -0.3);
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }
  });
  // Лессировка: холодный тон по теневой стороне, край — неровный.
  ctx.save();
  union(ctx, polys);
  ctx.clip();
  ctx.globalCompositeOperation = 'multiply';
  ctx.globalAlpha = 0.3;
  ctx.fillStyle = '#5d6290';
  ctx.beginPath();
  ctx.moveTo(40 * flip, -125);
  for (let y = -125; y <= 6; y += 6) ctx.lineTo((1.5 + rnd(y, 3) * 3) * flip, y);
  ctx.lineTo(40 * flip, 6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.globalAlpha = 1;
}

// ——— 11. Карандашный набросок: штрих цветным карандашом по форме, графит в тенях, контур «кипит» ———
export const PAPER_PENCIL = '#ece6d8';
const GRAPHITE = '#3a3836';
function hatch(ctx: Ctx, b: [number, number, number, number], gap: number, rising: boolean): void {
  const [x0, y0, x1, y1] = b;
  const h = y1 - y0 + 2;
  ctx.beginPath();
  for (let s = x0 - h - 2; s < x1 + 2; s += gap) {
    if (rising) {
      ctx.moveTo(s, y1 + 1);
      ctx.lineTo(s + h, y0 - 1);
    } else {
      ctx.moveTo(s, y0 - 1);
      ctx.lineTo(s + h, y1 + 1);
    }
  }
  ctx.stroke();
}
export function drawPencil(ctx: Ctx, f: Fig, dir: Dir4, p: number, k: number): void {
  const polys = figurePolys(f, enter(ctx, dir, k), p);
  const boil = Math.floor(clock / 0.15) % 3;
  ctx.lineCap = 'round';
  for (const q of polys) {
    const b = bounds(q.pts);
    ctx.save();
    ctx.beginPath();
    trace(ctx, q.pts);
    ctx.clip();
    ctx.globalAlpha = 0.8;
    ctx.strokeStyle = q.c;
    ctx.lineWidth = 1.1;
    hatch(ctx, b, 1.9, true);
    if (q.role === 'shade' || lum(q.c) < 0.3) {
      ctx.globalAlpha = 0.7;
      ctx.strokeStyle = GRAPHITE;
      ctx.lineWidth = 0.55;
      hatch(ctx, b, 1.5, false);
    }
    ctx.restore();
  }
  ctx.globalAlpha = 0.85;
  ctx.strokeStyle = GRAPHITE;
  ctx.lineWidth = 0.65;
  ctx.lineJoin = 'round';
  polys.forEach((q, i) => {
    if (q.role === 'shade') return;
    for (let pass = 0; pass < 2; pass++) {
      const pts = q.pts.map(([x, y], j): P => [x + rnd(i + boil * 101 + pass * 13, j) * 1.3, y + rnd(j + boil * 7, i + pass * 29) * 1.3]);
      ctx.beginPath();
      trace(ctx, pts);
      ctx.stroke();
    }
  });
  ctx.globalAlpha = 1;
}

// ——— 12. Старый ПК: высокая пиксельная пешка в жёсткой палитре из 16 цветов, полутона — шахматным растром ———
const RETRO = [
  '#0e0d10', '#2c2b30', '#55545a', '#8a877f', '#c2bcae', '#efe9da', '#3e2a1e', '#74502f',
  '#b07a49', '#e0ae80', '#2d3a22', '#5c6b37', '#1f2d47', '#43678a', '#8a2f22', '#d0a443',
];
const near2 = new Map<string, [string, string, number]>();
/** Два ближайших цвета палитры и доля второго (0…0.5). */
function nearest2(c: string): [string, string, number] {
  let v = near2.get(c);
  if (v) return v;
  const [r, g, b] = rgb(c);
  const dist = (q: string) => {
    const [r2, g2, b2] = rgb(q);
    return Math.sqrt(2 * (r - r2) ** 2 + 4 * (g - g2) ** 2 + 3 * (b - b2) ** 2);
  };
  const by = RETRO.map((q) => [q, dist(q)] as const).sort((x, y) => x[1] - y[1]);
  const [a, da] = by[0];
  const [o, db] = by[1];
  v = [a, o, da + db ? da / (da + db) : 0];
  near2.set(c, v);
  return v;
}
const BAYER = [[0, 2], [3, 1]];
function quantize(g: Grid): Grid {
  return g.map((c, x, y) => {
    const [a, b, t] = nearest2(c);
    return t > (BAYER[y & 1][x & 1] + 0.5) / 4 ? b : a;
  });
}
export function drawRetro(ctx: Ctx, e: LookEntry, f: Fig, dir: Dir4, p: number, k: number): void {
  const step = stepOf(p);
  const g = cached(`retro|${f.key}|${dir}|${step}`, () => quantize(paintTall(pixelSpecOf(e.look), dir, step)));
  ctx.translate(0, -Math.abs(p) * 0.8 * k);
  blitGrid(ctx, g, TALL.cx, TALL.ground, k * STAND_PX);
}

// ——— 13. Лоскутная кукла: детали из ткани (переплетение, кромка, строчка), глаза-пуговицы ———
export const BURLAP = '#7a6a50';
export function drawPatchwork(ctx: Ctx, f: Fig, dir: Dir4, p: number, k: number): void {
  const d = enter(ctx, dir, k);
  const polys = figurePolys(f, d, p);
  ctx.lineJoin = 'round';
  for (const q of polys) {
    if (q.role === 'shade') continue;
    const c = q.role === 'glow' ? q.c : mix(q.c, '#b9a98a', 0.12);
    const b = bounds(q.pts);
    // Лоскут с тенью (лежит поверх соседнего).
    ctx.beginPath();
    trace(ctx, q.pts);
    ctx.shadowColor = 'rgba(0,0,0,0.4)';
    ctx.shadowOffsetX = 0.5 * k;
    ctx.shadowOffsetY = 0.5 * k;
    ctx.shadowBlur = 0.8 * k;
    ctx.fillStyle = c;
    ctx.fill();
    resetShadow(ctx);
    // Переплетение нитей.
    ctx.save();
    ctx.clip();
    ctx.globalAlpha = 0.3;
    ctx.strokeStyle = shade(c, -0.18);
    ctx.lineWidth = 0.35;
    ctx.beginPath();
    for (let x = Math.floor(b[0]); x <= b[2]; x += 1.2) { ctx.moveTo(x, b[1]); ctx.lineTo(x, b[3]); }
    for (let y = Math.floor(b[1]); y <= b[3]; y += 1.2) { ctx.moveTo(b[0], y); ctx.lineTo(b[2], y); }
    ctx.stroke();
    ctx.restore();
    // Кромка и строчка внутри неё.
    ctx.beginPath();
    trace(ctx, q.pts);
    ctx.strokeStyle = shade(c, -0.45);
    ctx.lineWidth = 0.8;
    ctx.stroke();
    const w = b[2] - b[0];
    const h = b[3] - b[1];
    if (w > 5 && h > 5 && q.role !== 'glow') {
      const cx = (b[0] + b[2]) / 2;
      const cy = (b[1] + b[3]) / 2;
      const sx = (w - 2.8) / w;
      const sy = (h - 2.8) / h;
      ctx.beginPath();
      trace(ctx, q.pts.map(([x, y]): P => [cx + (x - cx) * sx, cy + (y - cy) * sy]));
      ctx.setLineDash([1.5, 1.2]);
      ctx.strokeStyle = lum(c) < 0.45 ? '#d9cfb8' : '#3b3226';
      ctx.lineWidth = 0.55;
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  // Глаза-пуговицы — там, где лицо открыто.
  if (!f.mask && f.hat !== 'fullhelm' && d !== 'N') {
    const eyes: P[] = d === 'E' ? [[5, -94.5]] : [[-3.6, -94.5], [3.6, -94.5]];
    for (const [x, y] of eyes) {
      ctx.beginPath();
      ctx.arc(x, y, 2, 0, Math.PI * 2);
      ctx.fillStyle = '#1d1a17';
      ctx.fill();
      ctx.fillStyle = '#6a6056';
      for (const s of [-0.6, 0.6]) {
        ctx.beginPath();
        ctx.arc(x + s, y, 0.38, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

/** Фактуры фона: стена (бетон), бумага, мешковина — плитка 128×128, общая на все холсты. */
const textures = new Map<string, HTMLCanvasElement>();
export type Texture = 'wall' | 'paper' | 'burlap';
export function textureOf(kind: Texture): HTMLCanvasElement {
  let cv = textures.get(kind);
  if (cv) return cv;
  cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    const n = rnd(x * 3 + 1, y * 5 + 2);
    if (kind === 'wall') {
      if (Math.abs(n) > 0.36) {
        g.fillStyle = n > 0 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.14)';
        g.fillRect(x, y, 1 + (Math.abs(n) > 0.46 ? 1 : 0), 1);
      }
    } else if (kind === 'paper') {
      if (Math.abs(n) > 0.44) {
        g.fillStyle = 'rgba(90,70,40,0.07)';
        g.fillRect(x, y, 3, 1);
      }
    } else {
      g.fillStyle = (x % 4 < 2) !== (y % 4 < 2) ? 'rgba(0,0,0,0.12)' : 'rgba(255,240,210,0.06)';
      g.fillRect(x, y, 1, 1);
    }
  }
  textures.set(kind, cv);
  return cv;
}
