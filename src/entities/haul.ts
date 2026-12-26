/**
 * Тащат раненого (config/haul.ts, docs/rendering.md «Тащат раненого»): кто как держит, где у тащащего руки и за что волочётся тело.
 * Только картинка: сам ход — CombatSystem.updateDrag.
 */
import type { Character } from './Character';
import { HAUL } from '../config/haul';
import { PIXEL } from '../config/pixelPawns';
import type { PixelFrame } from './pixel/pixelPawn';
import type { PawnDir } from './PawnRenderer';

/** За что волокут тело: где само тело в мире, где держат ворот (от тела: x, y по земле, z — высота) и куда оно тянется от тащащего. */
export interface Tug { wx: number; wy: number; x: number; y: number; z: number; ux: number; uy: number; litter: boolean }

/** Как c тащит: волоком, пятясь лицом к раненому, или на волокуше за спиной; null — не тащит или игрок целится (тащит одной рукой). */
export function haulOf(c: Character): 'drag' | 'litter' | null {
  const t = c.dragging;
  if (!t) return null;
  if (t.evacStable) return 'litter';
  return c.isPlayer && c.aiming ? null : 'drag';
}

const TUG: Tug = { wx: 0, wy: 0, x: 0, y: 0, z: 0, ux: 1, uy: 0, litter: false };
/** Тело t в точке (tx, ty), тащит h из (hx, hy) — координаты этого кадра. Один объект на все вызовы. */
export function tugOf(t: Character, h: Character, tx: number, ty: number, hx: number, hy: number): Tug {
  const litter = t.evacStable;
  const dx = tx - hx;
  const dy = ty - hy;
  const d = Math.hypot(dx, dy);
  if (d > 0.5) {
    TUG.ux = dx / d;
    TUG.uy = dy / d;
  }
  const H = litter ? HAUL.litter : HAUL;
  const pull = litter ? 0 : HAUL.heave * Math.abs(Math.sin((h.stride / PIXEL.cycle.walk) * Math.PI * 2));
  const g = H.grip - H.depth * TUG.uy - pull;
  TUG.wx = tx;
  TUG.wy = ty;
  TUG.x = hx + TUG.ux * g - tx;
  TUG.y = hy + TUG.uy * g - ty;
  TUG.z = H.z + pull * 0.6;
  TUG.litter = litter;
  return TUG;
}

/** Порядок по глубине: тело волокут вбок — оно за тащащим; к нам или от нас — как стоят. y — свой и тащащего, px экрана. */
export function haulDepth(y: number, hy: number, near: number): number {
  return y - hy > near ? y : Math.min(y, hy - 0.5);
}

/** Руки тащащего: у ворота перед собой или на жердях волокуши за спиной. */
export function haulHands(f: PixelFrame, kind: 'drag' | 'litter', dir: PawnDir, turn: number, color: string): void {
  const side = dir === 'E' || dir === 'W';
  const mx = (x: number): number => (dir === 'W' ? 2 * PIXEL.cx + 1 - x : x);
  const put = (x: number, y: number, arm: 'A' | 'B', hide = false): void => {
    f.hands.push({ x, y, color, arm, hide });
  };
  f.hands.length = 0;
  f.sticks.length = 0;
  f.boxes.length = 0;
  if (kind === 'litter') {
    const P = HAUL.poles;
    if (side) {
      put(mx(P.side[0]), P.side[1], 'A');
      put(mx(P.side[2]), P.side[3], 'B');
    } else {
      put(P.front[0], P.front[2], 'A');
      put(P.front[1], P.front[2], 'B');
    }
    return;
  }
  const H = HAUL.hands;
  if (side) {
    put(mx(H.side[0]), H.side[1], 'A');
    put(mx(H.side[2]), H.side[3], 'B');
  } else if (dir === 'N') {
    // От нас: кисти закрыты своим же корпусом.
    put(H.back[0] + turn * 3, H.back[2], 'A', true);
    put(H.back[1] + turn * 3, H.back[2], 'B', true);
  } else if (turn) {
    const x = PIXEL.cx + turn * H.diag[0];
    put(x - H.diag[1], H.diag[2], 'A');
    put(x + H.diag[1], H.diag[2], 'B');
  } else {
    put(H.front[0], H.front[2], 'A');
    put(H.front[1], H.front[2], 'B');
  }
}

/** Игрок целится, а раненого не отпускает: ствол в одной руке, другая — к телу (dx, dy — до него, px мира). */
export function haulOne(f: PixelFrame, dx: number, dy: number, color: string): void {
  if (!f.gun) return;
  f.gun.one = true;
  const O = HAUL.one;
  const d = Math.hypot(dx, dy) || 1;
  const at = (v: number): number => Math.round((v * O.reach) / O.snap) * O.snap;
  const free: 'A' | 'B' = f.dir === 'E' || f.dir === 'W' ? 'B' : f.gun.x < PIXEL.cx ? 'B' : 'A';
  f.hands.length = 0;
  f.hands.push({ x: PIXEL.cx + 0.5 + at(dx / d), y: 20 + at((dy / d) * 0.4), color, arm: free });
}

/**
 * Волокуша под телом: полотно на двух жердях, головой к медику и чуть приподнята. (sx, sy) — тело на экране, s — масштаб; g — где держат
 * (tugOf или последнее место), held — медик держит жерди (нет — лежат на земле).
 */
export function drawLitter(ctx: CanvasRenderingContext2D, g: Tug, sx: number, sy: number, s: number, held: boolean): void {
  const L = HAUL.sled;
  const { ux, uy } = g;
  const nx = -uy * L.wide;
  const ny = ux * L.deep;
  // Точка по ходу тела: a px от ворота, b — поперёк (−1..1), z — высота.
  const px = (a: number, b: number): number => Math.round(sx + (g.x + ux * a + nx * b) * s);
  const py = (a: number, b: number, z: number): number => Math.round(sy + (g.y + uy * a + ny * b + HAUL.ground - z) * s);
  const top = -L.head;
  const end = 16 + L.feet;
  const hz = held ? HAUL.litter.z : 0;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const quad = (): void => {
    ctx.beginPath();
    ctx.moveTo(px(top, -1), py(top, -1, hz));
    ctx.lineTo(px(top, 1), py(top, 1, hz));
    ctx.lineTo(px(end, 1), py(end, 1, 0));
    ctx.lineTo(px(end, -1), py(end, -1, 0));
    ctx.closePath();
  };
  quad();
  ctx.fillStyle = L.cloth;
  ctx.fill();
  ctx.lineWidth = Math.max(1, 0.8 * s);
  ctx.strokeStyle = L.edge;
  ctx.stroke();
  // Жерди: от рук медика до земли за ногами.
  const far = held ? -(HAUL.litter.grip - 3) : top - 5;
  const up = held ? hz + 3 : 0;
  for (const [w, c] of [[2.4, L.edge], [1.3, L.pole]] as const) {
    ctx.lineWidth = Math.max(1, w * s);
    ctx.strokeStyle = c;
    ctx.beginPath();
    for (const b of [-1, 1]) {
      ctx.moveTo(px(far, b), py(far, b, up));
      ctx.lineTo(px(end + 4, b), py(end + 4, b, 0));
    }
    ctx.stroke();
  }
  ctx.lineCap = 'butt';
}

/** Ремни поверх тела на волокуше. */
export function drawStraps(ctx: CanvasRenderingContext2D, g: Tug, sx: number, sy: number, s: number): void {
  const L = HAUL.sled;
  const { ux, uy } = g;
  ctx.lineWidth = Math.max(1, 1.2 * s);
  ctx.strokeStyle = L.strap;
  ctx.beginPath();
  for (const a of [3.5, 10.5]) {
    const z = 4.4 - a * 0.12;
    ctx.moveTo(Math.round(sx + (g.x + ux * a + uy * L.wide) * s), Math.round(sy + (g.y + uy * a - ux * L.deep + HAUL.ground - z * 0.4) * s));
    ctx.quadraticCurveTo(sx + (g.x + ux * a) * s, sy + (g.y + uy * a + HAUL.ground - z * 1.7) * s, Math.round(sx + (g.x + ux * a - uy * L.wide) * s), Math.round(sy + (g.y + uy * a + ux * L.deep + HAUL.ground - z * 0.4) * s));
  }
  ctx.stroke();
}
