import type { GameMap } from './GameMap';
import { WORKSHOP } from '../config/workshop';

/** Верстак цеха штаба ТС: прямоугольник в px мира и два рабочих места (середины, ещё не по сетке прохода). */
export interface BenchPlan {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Сторона стеллажей (спина рабочего): 0 — север, 1 — восток, 2 — юг, 3 — запад. */
  rot: 0 | 1 | 2 | 3;
  stands: { x: number; y: number }[];
}

/**
 * Где стоят верстаки: ряд вдоль стены со стеллажами (POI ration_line), между стеллажами и проходом к двери. Одна раскладка
 * для мебели (world/furnish.ts) и для работы (systems/Workshop.ts). Штаб на карте бывает повёрнут — ряд идёт поперёк
 * направления «стеллаж → середина цеха».
 */
export function benchPlans(map: GameMap): BenchPlan[] {
  const room = map.poisOf('cwu_production')[0];
  const racks = map.poisOf('ration_line');
  if (!room || !racks.length) return [];
  const B = WORKSHOP.bench;
  const ts = map.tileSize;
  const R = { x: room.x * ts, y: room.y * ts, w: (room.w ?? 1) * ts, h: (room.h ?? 1) * ts };
  const rx = racks.reduce((s, p) => s + (p.x + 0.5) * ts, 0) / racks.length;
  const ry = racks.reduce((s, p) => s + (p.y + 0.5) * ts, 0) / racks.length;
  // Стеллажи стоят вдоль длинной стены: шаг от них — поперёк длинной стороны цеха.
  const across = R.w >= R.h;
  const sign = across ? Math.sign(R.y + R.h / 2 - ry) || 1 : Math.sign(R.x + R.w / 2 - rx) || 1;
  const len = across ? R.w : R.h;
  const out: BenchPlan[] = [];
  for (let k = 0; k < B.count; k++) {
    const u = (len * (k + 0.5)) / B.count;
    const cx = across ? R.x + u : rx + sign * B.fromRack;
    const cy = across ? ry + sign * B.fromRack : R.y + u;
    const [w, h] = across ? [B.w, B.h] : [B.h, B.w];
    const stands = [-1, 1].map((s) => (across ? { x: cx + s * B.side, y: cy - sign * B.stand } : { x: cx - sign * B.stand, y: cy + s * B.side }));
    out.push({ x: cx - w / 2, y: cy - h / 2, w, h, rot: across ? (sign > 0 ? 0 : 2) : sign > 0 ? 3 : 1, stands });
  }
  return out;
}
