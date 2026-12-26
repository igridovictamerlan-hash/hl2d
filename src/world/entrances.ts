import { FACADES } from '../config/facades';
import type { Building } from './buildings';
import type { GameMap } from './GameMap';
import { T } from './tiles';

/**
 * Входы с невидимых в ¾ сторон (север, восток, запад): где стоят, насколько свободно по бокам, что на вывеске, где маркиза лавки.
 * Без рисования (рисует world/EntranceRenderer.ts, проверяет tests/entrances.test.ts). Свои координаты: u — вдоль стены от начала
 * проёма (на север — слева направо, на бока — сверху вниз), v — наружу от края дома, px мира.
 */
export interface Entrance {
  /** Первый тайл проёма и сколько тайлов подряд. */
  x: number;
  y: number;
  n: number;
  side: 0 | 1 | 3;
  len: number;
  /** Свободно вдоль стены до и после проёма, px (до FACADES.entry.wing и дальше — для кустов и маркизы). */
  before: number;
  after: number;
  /** Железная дверь (в стальной стене Протектората). */
  iron: boolean;
  /** Вывеска; null — жилой дом. inside — на краю крыши между from и to по u (иначе — на маркизе: у края дома фасад). */
  sign: { text: string; inside: boolean; from: number; to: number } | null;
  /** Маркиза лавки по обе стороны двери: отрезки по u. */
  awning: { colors: readonly [string, string]; spans: [number, number][] } | null;
}

export interface EntranceLook {
  sign: string | null;
  awning: readonly [string, string] | null;
  /** Самая длинная маркиза сбоку дома, тайлов. */
  awningSide: number;
  /** Точка дома закрыта его южным фасадом (px мира). */
  faced: (x: number, y: number) => boolean;
}

const OUT = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

export function entrancesOf(map: GameMap, of: Int32Array, b: Building, look: EntranceLook): Entrance[] {
  const ts = map.tileSize;
  const w = map.width;
  const key = (x: number, y: number, side: number): number => (y * w + x) * 4 + side;
  const doors = new Set(b.doors.map((e) => key(e.x, e.y, e.side)));
  const done = new Set<number>();
  const signed = new Set<number>();
  const own = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < w && y < map.height && of[y * w + x] === b.id;
  const out: Entrance[] = [];
  for (const d of b.doors) {
    if (d.side === 2 || done.has(key(d.x, d.y, d.side))) continue;
    const side = d.side as 0 | 1 | 3;
    const [ox, oy] = OUT[side];
    const [ax, ay] = side === 0 ? [1, 0] : [0, 1];
    let { x, y } = d;
    let n = 1;
    while (doors.has(key(x - ax, y - ay, side))) {
      x -= ax;
      y -= ay;
    }
    while (doors.has(key(x + ax * n, y + ay * n, side))) n++;
    for (let i = 0; i < n; i++) done.add(key(x + ax * i, y + ay * i, side));
    // Сколько тайлов своей стены со свободной мостовой перед ней идёт в сторону dir.
    const free = (from: number, dir: number, most: number): number => {
      let k = 0;
      while (k < most) {
        const tx = x + ax * (from + dir * k);
        const ty = y + ay * (from + dir * k);
        // Соседняя дверь того же дома — тоже край: маркиза и вывеска её не накрывают.
        if (!own(tx, ty) || doors.has(key(tx, ty, side)) || map.isSolid(tx + ox, ty + oy) || own(tx + ox, ty + oy)) break;
        k++;
      }
      return k;
    };
    const len = n * ts;
    const mx = (x + (ax * n) / 2 + (side === 0 ? 0 : 0.5)) * ts;
    const my = (y + (ay * n) / 2 + (side === 0 ? 0.5 : 0)) * ts;
    const roof = !look.faced(mx, my);
    // Сбоку маркиза короткая; у края дома фасад — длиннее: вывеска тогда висит на ней.
    const most = look.awning ? (side === 0 ? 40 : roof ? Math.max(1, (look.awningSide - n) >> 1) : look.awningSide - n) : 2;
    const before = free(-1, -1, most) * ts;
    const after = free(n, 1, most) * ts;
    let iron = false;
    for (let i = -1; i <= n; i += n + 1) if (map.tileAt(x + ax * i, y + ay * i) === T.METAL) iron = true;
    let awning: Entrance['awning'] = null;
    if (look.awning) {
      const E = FACADES.entry;
      const spans: [number, number][] = [];
      if (before >= ts) spans.push([4 - before, -E.wing - 2]);
      if (after >= ts) spans.push([len + E.wing + 2, len + after - 4]);
      awning = { colors: look.awning, spans };
    }
    let sign: Entrance['sign'] = null;
    // Одна вывеска на сторону дома: у столовой два входа рядом.
    if (look.sign && !signed.has(side)) {
      signed.add(side);
      // Доска — на своей крыше: не дальше стен дома и не поверх его южного фасада.
      let from = 3 - before - ts;
      let to = len + after + ts - 3;
      const faced = (u: number): boolean => side !== 0 && look.faced(mx, y * ts + u);
      while (to > len / 2 && faced(to + 2)) to -= 2;
      while (from < len / 2 && faced(from - 2)) from += 2;
      sign = { text: look.sign.toUpperCase(), inside: roof, from, to };
    }
    out.push({ x, y, n, side, len, before, after, iron, sign, awning });
  }
  return out;
}

/** Прямоугольник (u0, v0)–(u1, v1) входа в пикселях мира: x, y, w, h. */
export function entranceRect(e: Entrance, ts: number, u0: number, v0: number, u1: number, v1: number): [number, number, number, number] {
  if (e.side === 0) return [e.x * ts + u0, e.y * ts - v1, u1 - u0, v1 - v0];
  if (e.side === 1) return [(e.x + 1) * ts + v0, e.y * ts + u0, v1 - v0, u1 - u0];
  return [e.x * ts - v1, e.y * ts + u0, v1 - v0, u1 - u0];
}

/** Дверей в проёме: широкий вход — несколько пар створок рядом. */
export const entranceParts = (e: Entrance): number => Math.max(1, Math.round(e.len / FACADES.entry.part));
