import { FACADES } from '../config/facades';
import { concrete, type FacadeRecord } from './FacadeRenderer';
import type { FacadeKit } from './facadeStyle';

/**
 * Кровля больших зданий. У Протектората плоская: бетонные плиты, парапет по контуру, вентиляция, световые фонари, антенны; на широких скатах
 * больницы и общежитий — мансардные окна (RoofLayer — где, здесь — как; цвета — FACADES.block).
 */
type Ctx = CanvasRenderingContext2D;

export type GearKind = 'vent' | 'fan' | 'skylight' | 'antenna' | 'duct' | 'attic';
export const GEAR: readonly GearKind[] = ['vent', 'fan', 'skylight', 'skylight', 'antenna', 'duct', 'fan'];

export interface Gear {
  kind: GearKind;
  /** Середина, px мира. */
  x: number;
  y: number;
}

export function flatRoof(ctx: Ctx, k: FacadeKit, X0: number, Y0: number, X1: number, Y1: number): void {
  concrete(ctx, X0, Y0, X1, Y1, k.roofColor, k.seed, FACADES.roof.tileW.concrete, FACADES.roof.row.concrete);
}

/** Парапет вдоль края тайла (X, Y): side — 0 север, 1 восток, 2 юг, 3 запад; светлая плита и тень внутрь. */
export function parapet(ctx: Ctx, X: number, Y: number, ts: number, side: number): void {
  const B = FACADES.block;
  const R = (a: number, b: number, color: string): void => {
    ctx.fillStyle = color;
    if (side === 0) ctx.fillRect(X, Y + a, ts, b - a);
    else if (side === 2) ctx.fillRect(X, Y + ts - b, ts, b - a);
    else if (side === 1) ctx.fillRect(X + ts - b, Y, b - a, ts);
    else ctx.fillRect(X + a, Y, b - a, ts);
  };
  R(0, 4, B.parapet);
  R(0, 1, B.parapetHi);
  R(3, 4, B.seam);
  // Свет слева и сверху: тень от парапета — внутрь у западного и северного края.
  if (side === 0 || side === 3) R(4, 7, B.parapetShade);
}

export function paintGear(ctx: Ctx, g: Gear, seed: number, rec: FacadeRecord | null): void {
  const { x, y } = g;
  const box = (x0: number, y0: number, w: number, h: number, color: string): void => {
    ctx.fillStyle = color;
    ctx.fillRect(x0, y0, w, h);
  };
  const shade = 'rgba(0,0,0,0.3)';
  if (g.kind === 'vent') {
    box(x - 4, y - 3, 12, 11, shade);
    box(x - 6, y - 6, 12, 12, '#7d888f');
    box(x - 6, y - 6, 12, 1, '#a9b3b9');
    box(x - 6, y + 3, 12, 3, '#59636a');
    for (let i = 0; i < 3; i++) box(x - 4, y - 4 + i * 2, 8, 1, '#2b3237');
  } else if (g.kind === 'fan') {
    box(x - 7, y - 5, 18, 14, shade);
    box(x - 9, y - 8, 18, 14, '#8a949a');
    box(x - 9, y - 8, 18, 1, '#b3bcc1');
    box(x - 9, y + 3, 18, 3, '#5d676d');
    box(x - 5, y - 6, 9, 8, '#2a3136');
    box(x - 4, y - 7, 7, 10, '#2a3136');
    box(x - 1, y - 6, 1, 8, '#8a949a');
    box(x - 5, y - 2, 9, 1, '#8a949a');
  } else if (g.kind === 'skylight') {
    box(x - 11, y - 5, 26, 14, shade);
    box(x - 13, y - 8, 26, 14, '#89939a');
    box(x - 11, y - 6, 22, 10, FACADES.glass.day);
    box(x - 11, y - 6, 22, 3, FACADES.glass.dayHi);
    for (let i = 1; i < 4; i++) box(x - 11 + i * 5 + (i > 1 ? 1 : 0), y - 6, 1, 10, '#89939a');
    box(x - 11, y - 1, 22, 1, '#89939a');
    rec?.windows.push({ x: x - 11, y: y - 6, w: 22, h: 10, seed, key: 9000 + x + y * 3, share: 0.7, curtain: null, bars: 'slit', trim: '#89939a', storey: 9, street: y + 40 });
  } else if (g.kind === 'attic') {
    box(x - 5, y - 6, 13, 15, shade);
    box(x - 6, y - 8, 12, 15, '#5b6066');
    box(x - 6, y - 8, 12, 1, '#8c9298');
    box(x - 4, y - 6, 8, 11, FACADES.glass.day);
    box(x - 4, y - 6, 8, 3, FACADES.glass.dayHi);
    box(x, y - 6, 1, 11, '#5b6066');
    rec?.windows.push({ x: x - 4, y: y - 6, w: 8, h: 11, seed, key: 9000 + x + y * 3, share: 0.5, curtain: null, bars: 'cross', trim: '#5b6066', storey: 9, street: y + 40 });
  } else if (g.kind === 'antenna') {
    box(x - 3, y + 4, 9, 4, shade);
    box(x - 4, y + 2, 8, 4, '#59636a');
    box(x, y - 20, 1, 23, '#aab3b8');
    for (const [dy, w] of [[-18, 9], [-14, 7], [-10, 5]] as const) box(x - (w >> 1), y + dy, w, 1, '#aab3b8');
    box(x, y - 21, 1, 2, '#ff5a48');
  } else {
    box(x - 18, y - 1, 40, 8, shade);
    box(x - 20, y - 4, 40, 8, '#79848b');
    box(x - 20, y - 4, 40, 2, '#a3adb3');
    box(x - 20, y + 2, 40, 2, '#566067');
    for (let i = 0; i < 40; i += 8) box(x - 20 + i, y - 4, 1, 8, 'rgba(0,0,0,0.35)');
  }
}
