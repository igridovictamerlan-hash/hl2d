import type { Building } from '../buildings';
import type { GameMap, Poi } from '../GameMap';
import type { Finish, Renovation } from '../../config/finishes';
import { RENOVATE, RENOVATIONS, type RenoId } from '../../config/renovations';
import type { Palette } from '../../config/interiorLook';
import { hash2 } from '../../core/rng';
import type { Rect } from './model';

/** Вид комнаты: ремонт и её пол со стенами. */
export interface Look { reno: Renovation; finish: Finish; palette: Palette }

/** Назначение комнаты → строка отделки, если своей (по имени комнаты) в ремонте нет. */
const USE: Record<string, string> = {
  bedroom: 'alt', study: 'alt', hall: 'hall', corridor: 'hall', lobby: 'hall', kitchen: 'kitchen', cafe_kitchen: 'kitchen', bath: 'bath', storage: 'store', backroom: 'store',
};

const finishOf = ({ finish: F }: Renovation, kind: string): Finish => F[kind] ?? F[USE[kind] ?? 'dry'] ?? F.dry;

/** Вид комнаты kind в ремонте reno; house — чей пол: жилец меняет обои, а доски остаются домовые (разве что застелет линолеум). */
export function lookOf(reno: Renovation, kind: string, house: Renovation = reno): Look {
  const f = finishOf(reno, kind);
  return { reno, finish: house === reno || f.floor.kind === 'lino' ? f : { wall: f.wall, floor: finishOf(house, kind).floor }, palette: reno.palette };
}

const inside = (p: Rect, q: { x: number; y: number }): boolean => q.x >= p.x && q.y >= p.y && q.x < p.x + p.w && q.y < p.y + p.h;
const rectOf = (p: Poi): Rect => ({ x: p.x, y: p.y, w: p.w ?? 1, h: p.h ?? 1 });

/**
 * Ремонт дома: общий (подъезд, коридоры, вход, срез стен) и по квартирам; rooms — сдаются комнаты (общежитие, коммуналка), полы
 * в них общие. Решает карта — один и тот же при каждом запуске.
 */
export interface Renovated { base: Renovation; flats: { at: Rect; reno: Renovation }[]; rooms: boolean }

export function renovate(map: GameMap, b: Building, homes: readonly Poi[], rooms: readonly Rect[]): Renovated {
  const own = new Set(b.tiles);
  const mine = (p: { x: number; y: number }) => own.has(p.y * map.width + p.x);
  const seed = (map.seed | 0) ^ 0x2e40;
  const roll = (x: number, y: number, n: number) => hash2(x, y, seed) % n;
  const get = (id: RenoId): Renovation => RENOVATIONS[id];
  const some = (list: readonly RenoId[], x = b.x0, y = b.y0): Renovation => get(list[roll(x, y, list.length)]);
  /** Который по счёту дом этого рода — чтобы соседние особняки и общежития были разными. */
  const nth = (type: 'villa' | 'dorm') => Math.max(0, map.poisOf(type).findIndex(mine)) + (seed >>> 5) % 7;
  const R = RENOVATE;
  const d = b.district ?? 'old';
  const flats: Renovated['flats'] = [];
  if (b.kind === 'shop') return { base: get(R.shop[map.poisOf('facade').find((f) => f.use === 'shop' && mine(f))?.sub ?? 'cwu'] ?? R.shop.cwu), flats, rooms: false };
  if (map.poisOf('bar').some(mine)) return { base: get(R.bar), flats, rooms: false };
  if (b.kind === 'cafe') return { base: get(R.cafe[d] ?? R.cafe.old), flats, rooms: false };
  if (b.kind === 'villa') return { base: get(R.villa[nth('villa') % R.villa.length]), flats, rooms: false };
  if (b.kind === 'civic' || b.kind === 'canteen') return { base: get(R.civic[b.kind === 'canteen' ? 'canteen' : map.zoneAtTile((b.x0 + b.x1) >> 1, (b.y0 + b.y1) >> 1)?.kind ?? ''] ?? R.civic.industrial), flats, rooms: false };
  /** Комнаты жильцов: у кого как в доме, у кого своё. */
  const tenants = (base: Renovation, list: readonly (RenoId | '')[]): Renovated => {
    for (const h of homes) { const id = list[roll(h.x, h.y, list.length)]; flats.push({ at: rectOf(h), reno: id ? get(id) : base }); }
    return { base, flats, rooms: true };
  };
  if (b.kind === 'dorm') return tenants(get(R.dorm[nth('dorm') % R.dorm.length]), R.dormRoom);
  // Каждая квартира дома — одна комната: коммуналка.
  if (homes.length > 1 && homes.every((h) => rooms.some((r) => r.x === h.x && r.y === h.y && r.w === h.w && r.h === h.h))) return tenants(some(R.communal[d] ?? R.communal.old), R.tenant);
  // Жилой дом: соседям — разное, пока в списке есть из чего выбирать.
  const used = new Set<RenoId>();
  for (const h of homes) {
    const list = R.quarter[map.zoneAtTile(h.x, h.y)?.name ?? ''] ?? R.house[map.districtAt(h.x, h.y) ?? d] ?? R.house.old;
    let k = roll(h.x, h.y, list.length);
    for (let n = 0; n < list.length && used.has(list[k]); n++) k = (k + 1) % list.length;
    used.add(list[k]);
    flats.push({ at: rectOf(h), reno: get(list[k]) });
  }
  // Дом на одну семью — весь в её ремонте; на несколько — лестница и вход общие.
  return { base: flats.length === 1 ? flats[0].reno : some((flats.length ? R.stairs : R.house)[d] ?? R.house.old), flats, rooms: false };
}

/** Ремонт комнаты r: квартиры, в которой она, или общий. */
export function renoAt(q: Renovated, r: { x: number; y: number }): Renovation {
  return q.flats.find((f) => inside(f.at, r))?.reno ?? q.base;
}
