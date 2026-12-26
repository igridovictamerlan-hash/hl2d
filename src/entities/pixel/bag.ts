import { PIXEL } from '../../config/pixelPawns';
import { RENDER } from '../../config/render';
import { WEAPON_SPRITES } from '../../config/weaponSprites';
import { shade, type Grid } from './grid';
import type { PixelFrame } from './pixelPawn';

/** Чемодан в опущенной руке: левый верх и размер в пикселях силуэта, цвет. */
export interface Bag { x: number; y: number; w: number; h: number; color: string }

/** Где чемодан: в руке, стоит у ног (сидит, обе руки заняты делом) или его нет на виду (в наручниках — забрал караул). */
export type BagPlace = 'hand' | 'ground' | 'none';

/**
 * Даёт чемодан kind (Character.luggage) в свободную руку кадра f: ближнюю к нам, спереди и сзади — правую. Ставит на пол, только если
 * сидит или стоит за делом (busy) обеими руками; идёт или жестикулирует — ноша важнее второй руки. phase — доля цикла шага: рука с
 * ношей почти не машет.
 */
export function carryBag(f: PixelFrame, kind: number, skin: string, walking: boolean, phase: number, bound: boolean, busy = false): BagPlace {
  const L = PIXEL.bag;
  if (bound) return 'none';
  if (f.cut !== null || (f.legs !== 'stand' && f.legs !== 'walk' && f.legs !== 'run')) return 'ground';
  const side = f.dir === 'E' || f.dir === 'W';
  let arm: 'A' | 'B' = side ? 'A' : f.turn ? ((f.dir === 'N') !== f.turn > 0 ? 'A' : 'B') : f.dir === 'S' ? 'A' : 'B';
  if (f.gun) {
    if (WEAPON_SPRITES[f.gun.id].fore && !f.gun.one) return walking ? 'none' : 'ground';
    arm = side || f.gun.x < PIXEL.cx ? 'B' : 'A';
    f.hands.length = 0;
  } else if (f.hands.length) {
    if (f.hands.length > 1 && busy && !walking) return 'ground';
    f.hands.length = 1;
    const h = f.hands[0];
    h.arm ??= side || h.x < PIXEL.cx ? 'A' : 'B';
    if (h.arm === arm) arm = arm === 'A' ? 'B' : 'A';
  }
  const sway = walking ? Math.round(Math.sin(phase * Math.PI * 2) * L.sway) : 0;
  const west = f.dir === 'W';
  const x = side ? (west ? 2 * PIXEL.cx + 1 - L.hand.side : L.hand.side) + (west ? -sway : sway) : (f.turn ? L.hand.turned : L.hand.front)[arm === 'A' ? 0 : 1];
  const y = L.hand.y + (side ? 0 : Math.abs(sway) ? 1 : 0);
  // Рука прямая: ноша тянет вниз.
  f.hands.push({ x, y, color: skin, arm, ex: x, ey: y - 5, out: true });
  const w = side ? L.w.side : f.turn ? L.w.turned : L.w.front;
  // Со спины ноша наполовину за одеждой — отодвинута дальше.
  const out = side ? 0 : (arm === 'A' ? -1 : 1) * (f.dir === 'N' ? 2 : 1);
  const colors = RENDER.effects.luggage;
  f.bag = { x: Math.round(x - w / 2) + out, y: y + 1, w, h: L.h, color: colors[kind % colors.length] };
  return 'hand';
}

/** Чемодан пикселями: корпус, светлый верх, тёмный низ, ручка под кистью, замки (торцом — ремень). */
export function drawBag(g: Grid, b: Bag): void {
  const L = PIXEL.bag;
  g.rect(b.x, b.y, b.w, b.h, b.color);
  g.rect(b.x, b.y, b.w, 1, shade(b.color, 0.22));
  g.rect(b.x, b.y + b.h - 1, b.w, 1, shade(b.color, -0.25));
  const mid = b.x + Math.floor(b.w / 2);
  if (b.w > L.w.front) {
    g.rect(b.x, b.y + 3, b.w, 1, shade(b.color, -0.18));
    for (const k of [2, b.w - 3]) g.rect(b.x + k, b.y + 2, 1, 2, L.clasp);
  } else g.rect(mid, b.y, 1, b.h, shade(b.color, -0.3));
  g.rect(mid - 1, b.y - 1, 3, 1, L.handle);
}
