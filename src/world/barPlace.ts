/** Описание — docs/tavern.md («Вид»). */
import { TAVERN_LOOK } from '../config/tavern';
import type { Poi } from './GameMap';

/** Обстановка бара в px мира: прямоугольник клеток и середина; круглый стол у стены — вплотную к ней, а не в ней. */
export function fixturePlace(p: Poi, hall: Poi, ts: number): { x: number; y: number; w: number; h: number; cx: number; cy: number } {
  const r = { x: p.x * ts, y: p.y * ts, w: p.w! * ts, h: p.h! * ts };
  const pad = p.sub === 'table' || p.sub === 'vip' || p.sub === 'arm' ? 12 : 0;
  const fit = (v: number, a: number, b: number) => (pad ? Math.max(a * ts + pad, Math.min(b * ts - pad, v)) : v);
  return { ...r, cx: fit(r.x + r.w / 2, hall.x, hall.x + hall.w!), cy: fit(r.y + r.h / 2, hall.y, hall.y + hall.h!) };
}

/** Радиус круглого стола kind на клетках w × h px. */
export function tableRadius(kind: string, w: number, h: number): number {
  const R = TAVERN_LOOK.radius;
  return kind === 'cards' ? Math.min(w, h) / 2 + R.cards : kind === 'arm' ? R.arm : R.table;
}
