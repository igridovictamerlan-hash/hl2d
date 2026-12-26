import { AUDIO } from '../config/audio';
import type { GameMap, ZoneKind } from '../world/GameMap';
import { T } from '../world/tiles';
import { castRay, castRayWith } from '../world/visibility';
import type { StepKind } from './foley';
import type { EchoPlace } from './GunEcho';

/** Где стоит слушатель: доли откликов (в сумме 1), стены слева и справа (px), что рядом. Только чтение карты. */
export interface Place {
  street: number;
  open: number;
  room: number;
  tunnel: number;
  /** Под крышей 0..1 (дождь и ветер глуше). */
  indoor: number;
  left: number;
  right: number;
  /** Вода и зелень рядом 0..1. */
  water: number;
  green: number;
}

/** Помещения с каменным полом (казённые); в остальных — дощатый. */
const HARD_FLOOR: ReadonlySet<ZoneKind> = new Set<ZoneKind>(['nexus', 'cells', 'prison', 'academy', 'hospital', 'arsenal', 'checkpoint', 'restricted', 'industrial', 'canteen', 'rebel_base', 'entry']);
/** Зоны с железными дверями. */
const IRON_DOORS: ReadonlySet<ZoneKind> = new Set<ZoneKind>(['nexus', 'cells', 'prison', 'arsenal', 'checkpoint', 'restricted', 'rebel_base', 'sewer', 'black_market', 'entry']);

export const isIndoorTile = (id: number): boolean => id === T.INTERIOR || id === T.DUGOUT || id === T.DOOR;

const tileAtPx = (map: GameMap, x: number, y: number): number => map.tileAt(Math.floor(x / map.tileSize), Math.floor(y / map.tileSize));

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Осмотреться: лучи во все стороны — простор, тайл под ногами — крыша, сетка вокруг — вода и зелень. */
export function surveyPlace(map: GameMap, x: number, y: number): Place {
  const P = AUDIO.place;
  let sum = 0;
  let left: number = P.reach;
  let right: number = P.reach;
  for (let k = 0; k < P.rays; k++) {
    const a = ((k + 0.5) / P.rays) * Math.PI * 2;
    const dx = Math.cos(a);
    const d = castRay(map, x, y, dx, Math.sin(a), P.reach);
    sum += d;
    if (dx > 0.7) right = Math.min(right, d);
    else if (dx < -0.7) left = Math.min(left, d);
  }
  const mean = sum / P.rays;
  let water = 0;
  let green = 0;
  const A = P.around;
  const cx = Math.floor(x / map.tileSize);
  const cy = Math.floor(y / map.tileSize);
  for (let dy = -A.tiles; dy <= A.tiles; dy += A.step) {
    for (let dx = -A.tiles; dx <= A.tiles; dx += A.step) {
      if (!map.inBounds(cx + dx, cy + dy)) continue;
      const id = map.tileAt(cx + dx, cy + dy);
      const w = id === T.WATER || id === T.SEWER_WATER || id === T.DAM ? 1 : 0;
      const g = id === T.GARDEN || id === T.HEDGE || id === T.WASTE ? 1 : 0;
      if (!w && !g) continue;
      const near = 1 - Math.hypot(dx, dy) / (A.tiles * 1.42);
      if (w) water += near * near;
      else green += near * near;
    }
  }
  const out: Place = { street: 0, open: 0, room: 0, tunnel: 0, indoor: 0, left, right, water: clamp01(water / 22), green: clamp01(green / 26) };
  if (map.levelAt(x, y) === 'sewer') {
    out.tunnel = 1;
    out.indoor = 1;
    return out;
  }
  if (isIndoorTile(tileAtPx(map, x, y))) {
    // Большой зал звучит просторнее комнаты.
    const hall = clamp01((mean - P.hall * 0.5) / P.hall) * 0.5;
    out.room = 1 - hall;
    out.street = hall;
    out.indoor = 1;
    return out;
  }
  const o = clamp01((mean - P.open[0]) / (P.open[1] - P.open[0]));
  out.open = o * o * (3 - 2 * o);
  out.street = 1 - out.open;
  return out;
}

/**
 * Откуда вернётся отзвук выстрела: дальний фасад в каждую сторону света (вдоль улицы — самый далёкий из трёх лучей) и
 * склоны долины — северный и южный край города. 0 — оттуда не вернётся (стена вплотную, простор без конца).
 */
export function surveyEcho(map: GameMap, x: number, y: number): EchoPlace {
  const W = AUDIO.echo.walls;
  const look = (a: number): number => {
    let far = 0;
    for (const s of [-W.spread, 0, W.spread]) {
      const d = castRay(map, x, y, Math.cos(a + s), Math.sin(a + s), W.reach);
      if (d < W.reach) far = Math.max(far, d);
    }
    return far < W.from ? 0 : far;
  };
  const walls = [look(0), look(Math.PI), look(-Math.PI / 2), look(Math.PI / 2)] as const;
  const level = map.levelAt(x, y);
  if (level === 'sewer') return { walls, hills: [0, 0] };
  const b = map.levelBounds(level);
  const from = AUDIO.echo.hills.from;
  return { walls, hills: [Math.max(from, y - b.y), Math.max(from, b.y + b.h - y)] };
}

/** Сколько тайлов стен (и закрытых дверей) между точками — не больше reach. */
export function wallsBetween(map: GameMap, ax: number, ay: number, bx: number, by: number): number {
  const d = Math.hypot(bx - ax, by - ay);
  if (d < 1) return 0;
  const max = AUDIO.walls.reach;
  let n = 0;
  castRayWith(map, ax, ay, (bx - ax) / d, (by - ay) / d, d, (tx, ty) => map.blocksShot(tx, ty) && ++n >= max);
  return n;
}

/** Заглушение стенами 0..1 (AUDIO.walls): оба под открытым небом — слабее, звук идёт поверх крыш. */
export function muffling(map: GameMap, ax: number, ay: number, bx: number, by: number): number {
  const n = wallsBetween(map, ax, ay, bx, by);
  if (n === 0) return 0;
  const W = AUDIO.walls;
  const m = Math.min(W.max, W.first + W.per * (n - 1));
  return isIndoorTile(tileAtPx(map, ax, ay)) || isIndoorTile(tileAtPx(map, bx, by)) ? m : m * W.open;
}

/** По чему ступает: звук шага. */
export function stepKindAt(map: GameMap, x: number, y: number): StepKind {
  const id = tileAtPx(map, x, y);
  if (id === T.INTERIOR || id === T.DOOR) {
    const z = map.zoneAtWorld(x, y);
    return z && HARD_FLOOR.has(z.kind) ? 'stone' : 'wood';
  }
  if (id === T.DUGOUT) return 'wood';
  if (id === T.WASTE || id === T.TRENCH) return 'dirt';
  if (id === T.SHORE) return 'gravel';
  if (id === T.GARDEN) return 'grass';
  if (id === T.SEWER_WATER) return 'water';
  return 'stone';
}

export type HitKind = 'stone' | 'metal' | 'wood' | 'dirt';

/** Во что ударила пуля, летевшая под углом ang: тайл чуть дальше точки попадания. */
export function hitKindAt(map: GameMap, x: number, y: number, ang: number): HitKind {
  for (const k of [3, 9]) {
    const id = tileAtPx(map, x + Math.cos(ang) * k, y + Math.sin(ang) * k);
    if (id === T.METAL) return 'metal';
    if (id === T.DOOR) return ironDoor(map, x + Math.cos(ang) * k, y + Math.sin(ang) * k) ? 'metal' : 'wood';
    if (id === T.DUGOUT_WALL || id === T.HEDGE) return 'wood';
    if (id === T.WALL || id === T.BARRIER || id === T.ROCK || id === T.SEWER_WALL || id === T.DAM) return 'stone';
  }
  const under = tileAtPx(map, x, y);
  return under === T.WASTE || under === T.TRENCH || under === T.GARDEN || under === T.SHORE ? 'dirt' : 'stone';
}

export function ironDoor(map: GameMap, x: number, y: number): boolean {
  const tx = Math.floor(x / map.tileSize);
  const ty = Math.floor(y / map.tileSize);
  if (map.inBounds(tx, ty) && map.grate[ty * map.width + tx]) return true;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (map.tileAt(tx + dx, ty + dy) === T.METAL) return true;
  const z = map.zoneAtTile(tx, ty);
  return !!z && IRON_DOORS.has(z.kind);
}

/** Мягкая земля: гильза не звенит. */
export const softGround = (k: StepKind): boolean => k === 'dirt' || k === 'grass' || k === 'water';
