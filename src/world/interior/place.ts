import { FURN } from '../../config/homeFurniture';
import { INTERIOR } from '../../config/interiorLook';
import type { Poi } from '../GameMap';

/** Сторона стены за вещью: 0 — север, 1 — восток, 2 — юг, 3 — запад. */
export type Side = 0 | 1 | 2 | 3;
export const BEHIND: Record<string, Side> = { S: 0, W: 1, N: 2, E: 3 };

/** Клетки вещи и куда она смотрит (POI furn). */
export type Spot = Pick<Poi, 'x' | 'y' | 'w' | 'h' | 'face' | 'sub'>;

/**
 * Где вещь нарисована (px мира) — общий расчёт для макета (model.ts) и для сидящих и лежащих (systems/Furnishings.ts).
 * Стена сразу за спиной — вещь вплотную к ней (пол на макете заходит под стену); иначе — посередине своих клеток.
 */
export function placeOf(p: Spot, wall: (tx: number, ty: number) => boolean, ts = 16): { x: number; y: number; w: number; h: number; rot: Side } {
  const [pw, ph] = [p.w ?? 1, p.h ?? 1];
  const [X, Y, w, h] = [p.x * ts, p.y * ts, pw * ts, ph * ts];
  if (p.sub === 'rug') return { x: X + 3, y: Y + 3, w: w - 6, h: h - 6, rot: 0 };
  const def = FURN[p.sub ?? ''];
  // Вещь без стены за спиной (обеденный стол) бывает поставлена поперёк: это видно по её клеткам, а не по лицу.
  const turned = !!def && def.size[0] !== def.size[1] && pw === def.size[1] && ph === def.size[0] && (p.face === 'S' || p.face === 'N' || !p.face);
  const rot = turned ? 3 : BEHIND[p.face ?? 'S'];
  const along = rot === 0 || rot === 2;
  const [a, d] = def?.draw ?? [(along ? w : h) - 2, (along ? h : w) - 2];
  const [iw, ih] = along ? [a, d] : [d, a];
  const { side, south } = INTERIOR.inset;
  let x = X + (w - iw) / 2;
  let y = Y + (h - ih) / 2;
  if (rot === 0 && wall(p.x, p.y - 1)) y = Y + 0.5;
  else if (rot === 2 && wall(p.x, p.y + ph)) y = Y + h + south - ih - 0.5;
  else if (rot === 3 && !turned && wall(p.x - 1, p.y)) x = X - side + 0.5;
  else if (rot === 1 && wall(p.x + pw, p.y)) x = X + w + side - iw - 0.5;
  return { x, y, w: iw, h: ih, rot };
}
