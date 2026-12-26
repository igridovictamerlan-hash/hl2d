import { CITY_MAP, type PlaceKind } from '../config/cityMap';
import { ZONE_NAMES } from '../config/names';
import type { GameMap, Poi, PoiType } from './GameMap';

/** Место на карте: значок в (x, y), идти — в (gx, gy); координаты мира, px. */
export interface MapPlace {
  id: string;
  kind: PlaceKind;
  name: string;
  x: number;
  y: number;
  gx: number;
  gy: number;
  /** Свой цвет (банда); иначе — CITY_MAP.kinds. */
  color?: string;
}

/** Подпись улицы или квартала (тайлы); len — длина улицы, wide — проспект. */
export interface MapLabel {
  name: string;
  x: number;
  y: number;
  zone: number;
  vertical?: boolean;
  wide?: boolean;
}

/** Постоянные места города — по POI карты. Тайники сопротивления сюда не входят: их карта показывает своим (ui/MapView). */
export function cityPlaces(map: GameMap): MapPlace[] {
  const ts = map.tileSize;
  const out: MapPlace[] = [];
  const mid = (p: Poi) => ({ x: (p.x + (p.w ?? 1) / 2) * ts, y: (p.y + (p.h ?? 1) / 2) * ts });
  const first = (t: PoiType): Poi | undefined => map.poisOf(t)[0];
  const add = (kind: PlaceKind, at: Poi | undefined, go: Poi | undefined, name: string, n = 0): void => {
    if (!at) return;
    const c = mid(at);
    const g = go ? mid(go) : c;
    out.push({ id: `${kind}${n}`, kind, name, x: c.x, y: c.y, gx: g.x, gy: g.y });
  };
  const zoneName = (p: Poi | undefined, other: string) => (p ? map.zoneAtTile(p.x + ((p.w ?? 1) >> 1), p.y + ((p.h ?? 1) >> 1))?.name : null) ?? other;
  const gate = first('nexus_gate');
  add('nexus', first('nexus') ?? gate, gate, 'Управа');
  add('ration', first('ration_window'), first('ration_window'), 'Раздача рационов');
  const lobby = first('hospital_lobby');
  add('hospital', first('hospital') ?? lobby, lobby, 'Городская больница');
  add('cwu', first('cwu_hq') ?? first('cwu_hire'), first('cwu_hire'), 'Штаб ТС');
  add('canteen', first('canteen'), first('canteen_serve'), zoneName(first('canteen'), 'Столовая'));
  add('bar', first('bar') ?? first('bar_sign'), first('bar_sign'), 'Бар «Перекат»');
  add('prison', first('prison'), undefined, 'Тюрьма');
  add('academy', first('academy'), first('academy_counter'), 'Академия ВС');
  add('arsenal', first('arsenal'), first('arsenal_desk'), 'Склад Протектората');
  add('ges', first('ges_hall') ?? first('ges'), first('ges_gate'), 'ГЭС');
  add('entry', first('entry_booth'), first('entry_check'), ZONE_NAMES.entry);
  add('port', first('port_quay'), first('port_quay'), 'Речной порт');
  // Лавки — дома в ряду; у ТС, столовой и бара свои значки. Имя — зона самой лавки.
  map.poisOf('facade').forEach((p, i) => {
    if ((p.use !== 'shop' && p.use !== 'cafe') || p.sub === 'bar') return;
    const counter = map.poisOf('shop_counter').find((c) => c.x >= p.x && c.y >= p.y && c.x < p.x + (p.w ?? 1) && c.y < p.y + (p.h ?? 1));
    add(p.use, p, counter, shopName(map, p), i);
  });
  for (const p of map.poisOf('dorm')) add('dorm', p, undefined, zoneName(p, 'Общежитие'), p.id);
  for (const p of map.poisOf('villa')) add('villa', p, undefined, 'Особняк', p.id);
  return out;
}

/** Имя лавки — самая частая зона вида shop внутри дома. */
function shopName(map: GameMap, p: Poi): string {
  const count = new Map<string, number>();
  for (let y = p.y; y < p.y + (p.h ?? 1); y++) {
    for (let x = p.x; x < p.x + (p.w ?? 1); x++) {
      const z = map.zoneAtTile(x, y);
      if (z?.kind === 'shop') count.set(z.name, (count.get(z.name) ?? 0) + 1);
    }
  }
  let best = p.use === 'cafe' ? 'Кафе' : 'Лавка';
  let n = 0;
  for (const [name, c] of count) if (c > n) [best, n] = [name, c];
  return best;
}

/** Подписи кварталов: середина их тайлов (зоны мельче 40 отсчётов — двор, подворотня — без подписи). */
export function quarterLabels(map: GameMap, w: number): MapLabel[] {
  const sums = new Map<number, [number, number, number]>();
  for (let y = 0; y < map.height; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const id = map.zoneGrid[y * map.width + x];
      const s = sums.get(id);
      if (!s) sums.set(id, [x, y, 1]);
      else {
        s[0] += x;
        s[1] += y;
        s[2]++;
      }
    }
  }
  const out: MapLabel[] = [];
  for (const [id, [sx, sy, n]] of sums) {
    const z = map.zones[id];
    // Общежития и особняки — тоже residential, но у них свои значки.
    if (!z || n < 40 || (z.kind !== 'residential' && z.kind !== 'industrial' && z.kind !== 'restricted') || /^(Общежитие|Особняки)/.test(z.name)) continue;
    out.push({ name: z.name, x: sx / n, y: sy / n, zone: id });
  }
  return out;
}

/** Подписи улиц — вдоль них: посередине, у длинных — через каждые repeat тайлов. */
export function streetLabels(map: GameMap, w: number): MapLabel[] {
  const boxes = new Map<number, { x0: number; y0: number; x1: number; y1: number; n: number }>();
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < w; x++) {
      const id = map.zoneGrid[y * map.width + x];
      if (map.zones[id]?.kind !== 'avenue') continue;
      const b = boxes.get(id);
      if (!b) boxes.set(id, { x0: x, y0: y, x1: x, y1: y, n: 1 });
      else {
        b.x0 = Math.min(b.x0, x);
        b.x1 = Math.max(b.x1, x);
        b.y1 = y;
        b.n++;
      }
    }
  }
  const out: MapLabel[] = [];
  for (const [id, b] of boxes) {
    const bw = b.x1 - b.x0 + 1;
    const bh = b.y1 - b.y0 + 1;
    const vertical = bh > bw;
    const len = Math.max(bw, bh);
    const wide = b.n / len >= 8;
    const count = Math.max(1, Math.round(len / CITY_MAP.text.repeat));
    for (let k = 0; k < count; k++) {
      // Середина улицы поперёк — по тайлам зоны рядом с этой точкой (проспект изгибается).
      const along = Math.round((vertical ? b.y0 : b.x0) + (len * (k + 0.5)) / count);
      let sum = 0;
      let n = 0;
      for (let a = along - 3; a <= along + 3; a++) {
        for (let c = vertical ? b.x0 : b.y0; c <= (vertical ? b.x1 : b.y1); c++) {
          const x = vertical ? c : a;
          const y = vertical ? a : c;
          if (x < 0 || y < 0 || x >= w || y >= map.height || map.zoneGrid[y * map.width + x] !== id) continue;
          sum += c + 0.5;
          n++;
        }
      }
      if (n) out.push({ name: map.zones[id].name, zone: id, vertical, wide, x: vertical ? sum / n : along, y: vertical ? along : sum / n });
    }
  }
  return out;
}
