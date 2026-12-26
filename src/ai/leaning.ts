/**
 * Встать вплотную к стене, чтобы прислониться (docs/city-life.md «Постоять у стены»): путь ведёт в середину прохода, последний
 * шаг — прямо к стене (Mover.drive). Саму позу рисует entities/pixel/restPose.ts — по стене рядом и по взгляду.
 */
import type { GameMap } from '../world/GameMap';
import type { Character } from '../entities/Character';
import type { Mover } from './Mover';
import { T } from '../world/tiles';
import { STREET } from '../config/street';

/** Стена рядом с точкой: нормаль от неё и край, px мира. */
export interface WallSide { nx: number; ny: number; edge: number }

const isWall = (map: GameMap, tx: number, ty: number): boolean => {
  const t = tx < 0 || ty < 0 || tx >= map.width || ty >= map.height ? T.WALL : map.tileAt(tx, ty);
  return t === T.WALL || t === T.METAL;
};

/** Стена вплотную к якорю точки (x, y): сверху или сбоку. К стене снизу не прислоняются — она закрыла бы человека крышей. */
export function wallBy(map: GameMap, x: number, y: number): WallSide | null {
  const ts = map.tileSize;
  const ax = Math.round(x / ts) - 1;
  const ay = Math.round(y / ts) - 1;
  if (isWall(map, ax, ay - 1) && isWall(map, ax + 1, ay - 1)) return { nx: 0, ny: 1, edge: ay * ts };
  if (isWall(map, ax - 1, ay) && isWall(map, ax - 1, ay + 1)) return { nx: 1, ny: 0, edge: ax * ts };
  if (isWall(map, ax + 2, ay) && isWall(map, ax + 2, ay + 1)) return { nx: -1, ny: 0, edge: (ax + 2) * ts };
  return null;
}

/** Держится у стены: подходит вплотную, а оттеснили — возвращается, но не топчется без конца. */
export class WallStand {
  side: WallSide | null = null;
  private tryUntil = 0;
  private retryAt = 0;

  set(side: WallSide | null, now: number): void {
    this.side = side;
    this.tryUntil = now + STREET.lounge.step.time;
    this.retryAt = 0;
  }

  /** Звать каждый тик, пока стоит (до Mover.update). */
  update(self: Character, mover: Mover, now: number): void {
    const s = this.side;
    if (!s || mover.yieldFrom) return;
    const P = STREET.lounge.step;
    // Круг тела у стены: по вертикали он ниже центра на wallDy.
    const r = self.bodyRadius + P.gap;
    const off = s.nx ? s.edge + s.nx * r - self.x : s.edge + r - self.wallDy - self.y;
    if (Math.abs(off) < P.near) return;
    if (now > this.tryUntil) {
      if (Math.abs(off) < P.pushed || now < this.retryAt) return;
      this.tryUntil = now + P.time;
      this.retryAt = now + P.retry;
    }
    const v = Math.sign(off) * Math.min(P.speed, Math.abs(off) * 10);
    mover.drive(s.nx ? v : 0, s.nx ? 0 : v);
  }
}
