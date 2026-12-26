/** Описание — docs/street-scenes.md («Места»). */
import type { AiContext } from '../ai/AiContext';
import type { Vec2 } from '../core/math';
import type { GameMap } from '../world/GameMap';
import type { WallSide } from '../ai/leaning';
import type { Barrel, Bench } from './StreetLife';
import type { StreetShop } from './StreetShops';
import type { SpotKind } from '../config/streetScenes';
import { SCENES } from '../config/streetScenes';
import { T } from '../world/tiles';
import { circleHitsSolid } from '../world/collision';

/** Место для уличной сценки: точка у стены (или посреди двора), нормаль к улице, сколько клеток до другой стороны. */
export interface StreetSpot extends Vec2 {
  kind: SpotKind;
  nx: number;
  ny: number;
  depth: number;
  side: WallSide | null;
  /** До этого времени место отдыхает (или занято сценкой). */
  freeAt: number;
  bench?: Bench;
  barrel?: Barrel;
  shop?: StreetShop;
}

const OPEN = new Set<number>([T.FLOOR, T.STREET, T.PLAZA, T.COURTYARD, T.GARDEN]);
/** Клетка под открытым небом, где ходят. */
export function openAir(map: GameMap, x: number, y: number): boolean {
  return OPEN.has(map.tileAt(Math.floor(x / map.tileSize), Math.floor(y / map.tileSize)));
}

/** Сколько клеток от края стены до другой стороны улицы (не больше max). */
function depthFrom(map: GameMap, x: number, y: number, nx: number, ny: number, max = 14): number {
  const ts = map.tileSize;
  for (let k = 0; k < max; k++) if (!openAir(map, x + nx * ts * (k + 0.5), y + ny * ts * (k + 0.5))) return k;
  return max;
}

/** Человек здесь встанет: тело не в стене, под небом. */
export function standable(map: GameMap, x: number, y: number): boolean {
  return openAir(map, x, y) && !circleHitsSolid(map, x, y + 5, SCENES.place.body);
}

/**
 * Места для сценок по всей карте: у стен (StreetLife.leans — уже не у дверей и не у постов), на скамейках, у бочек, у лавок,
 * посреди дворов, вдоль фасада бара. Без случайности: на той же карте — те же места.
 */
export function streetSpots(ctx: AiContext): StreetSpot[] {
  const { map, nav, street } = ctx;
  const ts = map.tileSize;
  const out: StreetSpot[] = [];
  const zoneOk = (x: number, y: number): boolean => {
    const k = map.zoneAtWorld(x, y)?.kind;
    return k === 'residential' || k === 'avenue' || k === 'industrial';
  };
  const add = (kind: SpotKind, x: number, y: number, side: WallSide | null, nx: number, ny: number, extra: Partial<StreetSpot> = {}): void => {
    const ex = side ? (side.nx ? side.edge : x) : x - nx * ts;
    const ey = side ? (side.ny ? side.edge : y) : y - ny * ts;
    out.push({ kind, x, y, nx, ny, side, depth: nx || ny ? depthFrom(map, ex, ey, nx, ny) : 14, freeAt: 0, ...extra });
  };
  for (const s of street.leans) if (zoneOk(s.x, s.y)) add('wall', s.x, s.y, s.side, s.side.nx, s.side.ny);
  for (const b of street.benches) add('bench', (b.seats[0].x + b.seats[1].x) / 2, (b.seats[0].y + b.seats[1].y) / 2, null, b.nx, b.ny, { bench: b });
  for (const b of street.barrels) add('barrel', b.x, b.y, null, 0, 0, { barrel: b });
  for (const s of ctx.shops.shops) {
    if (!openAir(map, s.front.x, s.front.y)) continue;
    const dx = s.front.x - s.look.x;
    const dy = s.front.y - s.look.y;
    const hor = Math.abs(dx) > Math.abs(dy);
    add('shop', s.front.x, s.front.y, null, hor ? Math.sign(dx) : 0, hor ? 0 : Math.sign(dy), { shop: s });
  }
  // Дворы: широкое место посреди двора-колодца или пятачка между домами, не ближе 9 клеток друг к другу.
  const yards: Vec2[] = [];
  for (const a of nav.walkable) {
    const ax = nav.ax(a);
    const ay = nav.ay(a);
    if ((ax + ay * 3) % 5) continue;
    const t = map.tileAt(ax + 1, ay + 1);
    if (t !== T.COURTYARD && t !== T.FLOOR) continue;
    const x = nav.worldX(a);
    const y = nav.worldY(a);
    if (!zoneOk(x, y)) continue;
    let ok = true;
    for (let j = -2; j <= 2 && ok; j++) for (let i = -2; i <= 2; i++) if (!nav.isWalkable(ax + i, ay + j) || !OPEN.has(map.tileAt(ax + 1 + i, ay + 1 + j))) { ok = false; break; }
    if (!ok || yards.some((q) => Math.hypot(q.x - x, q.y - y) < ts * 9)) continue;
    if (street.barrels.some((q) => Math.hypot(q.x - x, q.y - y) < ts * 5)) continue;
    yards.push({ x, y });
    add('yard', x, y, null, 0, 0);
  }
  barSpots(ctx, out, add);
  return out;
}

/** У бара — вдоль фасада, по обе стороны от двери (SCENES.bar.at). */
function barSpots(ctx: AiContext, out: StreetSpot[], add: (kind: SpotKind, x: number, y: number, side: WallSide | null, nx: number, ny: number) => void): void {
  const { tavern, map } = ctx;
  const o = tavern.spots.outside;
  const d = tavern.spots.door;
  if (!tavern.present || !o || !d) return;
  const ts = map.tileSize;
  const hor = Math.abs(o.x - d.x) > Math.abs(o.y - d.y);
  const nx = hor ? Math.sign(o.x - d.x) : 0;
  const ny = hor ? 0 : Math.sign(o.y - d.y);
  const solid = (x: number, y: number): boolean => {
    const t = map.tileAt(Math.floor(x / ts), Math.floor(y / ts));
    return t === T.WALL || t === T.METAL;
  };
  const B = SCENES.bar;
  for (const k of B.at) for (const sgn of [1, -1]) {
    // Напротив фасада в стороне от двери; стена — та, что за спиной, не дальше трёх клеток.
    const x = o.x + ny * k * sgn;
    const y = o.y + nx * k * sgn;
    if (!openAir(map, x, y)) continue;
    let bx = x;
    let by = y;
    for (let t = 0; t < 4 && !solid(bx, by); t++) {
      bx -= nx * ts;
      by -= ny * ts;
    }
    if (!solid(bx, by)) continue;
    const edge = nx ? (nx > 0 ? Math.floor(bx / ts) + 1 : Math.floor(bx / ts)) * ts : (ny > 0 ? Math.floor(by / ts) + 1 : Math.floor(by / ts)) * ts;
    const at = (off: number): Vec2 => (nx ? { x: edge + nx * off, y } : { x, y: edge + ny * off });
    // Первый ряд — у стены (к стене снизу не прислоняются: крыша закрыла бы человека), второй — в проходе улицы.
    const w = at(ts);
    if (standable(map, w.x, w.y)) add('bar', w.x, w.y, ny < 0 ? null : { nx, ny, edge }, nx, ny);
    const row = at(B.row);
    const f = at(B.row + 40);
    if (openAir(map, row.x, row.y) && openAir(map, f.x, f.y)) add('bar', row.x, row.y, null, nx, ny);
  }
  // Места бара заняты стоящими у стены? Сценки там — только барные.
  for (let i = out.length - 1; i >= 0; i--) {
    const s = out[i];
    if (s.kind !== 'bar' && s.kind !== 'barrel' && Math.hypot(s.x - o.x, s.y - o.y) < SCENES.bar.at[SCENES.bar.at.length - 1] + 30) out.splice(i, 1);
  }
}
