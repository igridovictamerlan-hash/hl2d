import { ENTRY } from '../../config/entry';
import { ZONE_NAMES } from '../../config/names';
import { GameMap, type Poi, type PoiType, type Rect, type Zone } from '../GameMap';
import { T, type TileId } from '../tiles';
import type { GenGrid } from './GenGrid';
import { avenueSegAt, type Avenue } from './layout';

/**
 * Въездной КПП — северный конец поперечной магистрали (описание — docs/entry.md). Чертёж 64 × 38 клеток, север вверху: верхние
 * ENTRY.plan.ridge рядов врезаны в хребет, следующие — город, последние (от ENTRY.plan.block) — блок-пост на самом проспекте.
 * Слева — та сторона: дорога из тоннеля, автобус, очередь змейкой между перилами. Посередине — граница: двойная стена, проезд под
 * шлагбаумом и будка, сквозь которую и проходят в город. Справа — город: караулка, выдача бумаг, досмотр машин, выезд на магистраль.
 *   ^ — скала, M — стена, # — перегородка, d — дверь, , — пол, k — бетон, = — асфальт, o — земля, B — бетонный блок (под южной стеной будки — вместо стены: иначе фасад рвётся);
 *   | — шлагбаум, r — перила, S — мешки с песком, x — ежи, козлы и проволока, ф — мачта, b — автобус, t — грузовик;
 *   T — вышка (борт и опоры), _ — её площадка и лестница; W — окно инспектора, остальное — мебель (ENTRY_ITEMS).
 */
export const ENTRY_TEMPLATE: readonly string[] = [
  '^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^MMMMMMMMMMMMMMMMMMMMMMMMMMMMM',
  '^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^MMkkkkkkkkkkkkkkkkkkkkkkkkkkM',
  'Moo======ooooooooooooooooooooooooooMMkkkkkkkkkkkkkkkkkkkkkkkkkkM',
  'Moo======ooooooooooooooooooooooooooMMkkkkkkkkkkkkkkkkkkkkT__TkkM',
  'Moo===============================|=================kkkkkT__TkkM',
  'Moo===============================|=================kkkkkT__TkkM',
  'Mxo===============================|=================kkkkkTTTTkkM',
  'Moo===============================|=================kkkkkTTTTkkM',
  'Moo===============================|=================kkkkkkkkkkkM',
  'Moo===============================|=================kkkkkkkkkkkM',
  'Moo======kkkkkkkkkkkkkkkkkkkkkkkkkMMMkkkkkkk========kkMMMMMMMMMM',
  'Moo=bbb==kxxxxxxxxT__TkkkkkkkkMMMMMMMMMMMMMk========kkM,,ллщщ[[M',
  'Moo=bbb==kkkkkkkkkT__TkkSSSSkkMUKKЭЭщщ#[[[Mk========kkd,,лл,,,,M',
  'Moo=bbb==kkkkkkkkkT__TkkSkkSkkM,,,,,,,d,,,Mk========kkd,,,,,,,,M',
  'Moo=bbb==kkkkkkkkkTTTTkkkkkkkkM,,,,,,,d,,,Mk========kkM,,,,,,,,M',
  'Moo=bbb==kkkkkkkkkTTTTkkkkkkkkM,,,,,,,#,,,Mk========kkM,,,22,,,M',
  'Moo=bbb==kkkkkkkkkkkkkkkkkkkkkM##WW#dd####Mk========kkM########M',
  'Moo=bbb==kkkkkkkkkkkkkkkkkkkkkd,,,,,,,,,,,dk========kkM,,KKKKщщM',
  'Moo=bbb==kkkkkkkkkkkkkkkkkkkkkd,,,,,,,,,,,dk====ttt=kkM,,,,,,,,M',
  'Moo=bbb==kkkkkkkkkkkkkkkkkkkkkM,,,,,,,,,,,Mk====ttt=kkd,,,,,,,,M',
  'Moo=bbb==kkkrrrrrrrrrrrrrrrkkkM##dd####dd#Mk====ttt=kkd,,,ЯЯЯЯЯM',
  'Moo======kkkrkkkkkkkkkkkkkkkkkM,,,,пп#,,,,Mk====ttt=kkM,,,,,,,,M',
  'Moo======kkkrkkkkkkkkkkkkkkkkkM,,,,,,#,,,,Mk====ttt=kkM,,,,,,,,M',
  'Moo======kkkrkkkkkkkkkkkkkkkkkM,,,,,,#,,,,Mk====ttt=kkM,,,ШШШШOM',
  'Moo======kkkrkkrrrrrrrrrrrrrrrMш2222O#,,,,Mk====ttt=kkMMMMMMMMMM',
  'MooooooookkkrkkkkkkkkkkkkkkkkrMMMMMMMMMMMMMk====ttt=kkkkkkkkkkkM',
  'MxoooooookkkrkkkkkkkkkkkkkkkkrkkkkkBBkkkkkkk====ttt=kkkkkkkkkkkM',
  'MooooooookkkrkkkkkkkkkkkkkkkkrkkkkkMMkkkkkkk========SSSkkkkkkkkM',
  'MooooooookkkrrrrrrrrrrrrrrrkkrkkkkkMMxxxxxkk========SkkkkkkkфkkM',
  'MooooooookkkkkkkkkkkkkkkkkkkkkkkkkkMMkkkkkkk========SkkkkkkkkkkM',
  'MooooooookkkkkkkkkkkkkkkkkkkkkkkkkkMMkkkkkkk========SkkkkkkkkkkM',
  'MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM====||||MMMMMMMMMMMM',
  '                                          ============          ',
  '                                          ============          ',
  '                                          ========SSSS          ',
  '                                          ============          ',
  '                                          ============          ',
  '                                          BBB=========          ',
];

const TILES: Readonly<Record<string, TileId>> = {
  '^': T.ROCK, M: T.METAL, '#': T.WALL, d: T.DOOR, ',': T.INTERIOR, k: T.BUNKER, '=': T.STREET, o: T.WASTE, _: T.BUNKER,
};

/** Клетка-укрытие → место службы (мебель помещений рисует макет дома, остальное — world/EntryView.ts). */
export const ENTRY_ITEMS: Readonly<Record<string, PoiType>> = {
  '|': 'entry_boom', r: 'entry_rail', S: 'entry_sandbag', x: 'entry_spike', 'ф': 'entry_mast', b: 'entry_vehicle', t: 'entry_vehicle', T: 'entry_tower_side',
  W: 'entry_window', U: 'entry_safe', K: 'entry_bookcase', 'Э': 'entry_table', 'щ': 'entry_locker', '[': 'entry_rack', '2': 'entry_longtable', 'п': 'entry_shelf',
  O: 'entry_plant', 'ш': 'entry_crate', 'л': 'entry_cot', 'Я': 'entry_counter', 'Ш': 'entry_bench',
};

/** Помещения и места: левый верхний угол и размер в клетках чертежа. */
const ROOMS: readonly (readonly [PoiType, number, number, number, number])[] = [
  ['entry_booth', 30, 11, 13, 15], ['entry_office', 31, 12, 7, 4], ['entry_armory', 39, 12, 3, 4], ['entry_hall', 31, 17, 11, 3], ['entry_search', 31, 21, 6, 4], ['entry_cell', 38, 21, 4, 4],
  ['entry_guardroom', 55, 11, 8, 5], ['entry_issue', 55, 17, 8, 7],
  ['entry_queue', 13, 17, 16, 14], ['entry_outer', 1, 2, 34, 29], ['entry_yard', 37, 1, 26, 30],
  ['entry_bus', 4, 11, 3, 10], ['entry_truck', 48, 18, 3, 9], ['entry_tower', 18, 11, 4, 5], ['entry_tower', 57, 3, 4, 5],
  // Досмотр на блок-посту магистрали (LawSystem.atBorder).
  ['entry_check', 42, 32, 12, 6],
];

export const ENTRY_W = ENTRY_TEMPLATE[0].length;
export const ENTRY_H = ENTRY_TEMPLATE.length;

/** Часть КПП в городе (клетки города): всё до проспекта и сам блок-пост на нём. Выезд — ровно на магистраль. */
export function entryRect(av: Avenue): { yard: Rect; block: Rect } {
  const P = ENTRY.plan;
  const h = P.block - P.ridge;
  const seg = avenueSegAt(av, h);
  const x = seg.offset + (seg.width >> 1) - P.axis;
  return { yard: { x, y: 0, w: ENTRY_W, h }, block: { x: x + P.road[0], y: h, w: P.road[1], h: ENTRY_H - P.block } };
}

/** Место под КПП в городе: стена и асфальт блок-поста, всё заблокировано — застройка его обходит (сам чертёж ставит addEntry). */
export function reserveEntry(g: GenGrid, av: Avenue, zone: number, pois: Poi[]): void {
  const { yard, block } = entryRect(av);
  // По бокам блок-поста — глухая стена: дом в ряду упёрся бы дверью в мешки.
  const side = { x: block.x - 2, y: block.y, w: block.w + 4, h: block.h };
  for (const [r, t] of [[yard, T.METAL], [side, T.WALL], [block, T.STREET]] as const) {
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
      g.set(x, y, t, true);
      g.zones[y * g.w + x] = zone;
    }
    g.lockRect(r);
  }
  // Дальше по магистрали у блок-поста — ни ларьков, ни клумб.
  for (let y = block.y + block.h; y < block.y + block.h + ENTRY.plan.clear; y++) for (let x = block.x; x < block.x + block.w; x++) if (g.get(x, y) === T.STREET) g.locked[y * g.w + x] = 1;
  pois.push({ type: 'entry', x: yard.x, y: yard.y - ENTRY.plan.ridge, w: ENTRY_W, h: ENTRY.plan.block, face: 'S' });
}

/** Поставить КПП по чертежу на карту с хребтами (после addWastes): место — POI entry, оставленный reserveEntry. */
export function addEntry(map: GameMap): GameMap {
  const at = map.poisOf('entry')[0];
  if (!at) return map;
  const { width: W } = map;
  const zones: Zone[] = map.zones.map((z) => ({ ...z }));
  const addZone = (name: string, char: string): number => zones.push({ id: zones.length, kind: 'entry', name, char }) - 1;
  const [outer, booth, yard] = ZONE_NAMES.entryParts.map((part, k) => addZone(`${ZONE_NAMES.entry} · ${part}`, ZONE_NAMES.entryChars[k]));
  const pois = map.pois;
  const inRoom = (x: number, y: number, type: PoiType) => ROOMS.some(([t, rx, ry, rw, rh]) => t === type && x >= rx && y >= ry && x < rx + rw && y < ry + rh);
  for (let y = 0; y < ENTRY_H; y++) {
    for (let x = 0; x < ENTRY_W; x++) {
      const ch = ENTRY_TEMPLATE[y][x];
      if (ch === ' ') continue;
      const i = (at.y + y) * W + at.x + x;
      map.tiles[i] = TILES[ch] ?? T.BARRIER;
      if (y < ENTRY.plan.block) map.zoneGrid[i] = inRoom(x, y, 'entry_booth') ? booth : x < ENTRY.plan.wall ? outer : yard;
      const type = ENTRY_ITEMS[ch];
      if (type) pois.push({ type, x: at.x + x, y: at.y + y });
    }
  }
  for (const [type, x, y, w, h] of ROOMS) pois.push({ type, x: at.x + x, y: at.y + y, w, h });
  return new GameMap(W, map.height, map.tileSize, map.tiles, map.zoneGrid, zones, pois, map.seed, map.name, map.stats);
}
