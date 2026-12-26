import { T } from './tiles';
import { hash01 } from '../core/rng';
import { CITY_MAP } from '../config/cityMap';
import { RENDER } from '../config/render';
import { rockRelief } from './relief';
import type { Building, Buildings } from './buildings';
import type { GameMap, Poi, Rect } from './GameMap';

/**
 * План города (мини-карта и большая карта): земля, крыши со скатами и тенью, вода, горы, деревья — готовая картинка RGBA,
 * scale пикселей на тайл. Чистые данные, без DOM: рисуется один раз на карту. Цвета — config/cityMap.ts.
 */
export function paintCityPlan(map: GameMap, B: Buildings, r: Rect, scale: number = CITY_MAP.scale): { w: number; h: number; data: Uint8ClampedArray } {
  const C = CITY_MAP;
  const W = r.w * scale;
  const H = r.h * scale;
  const data = new Uint8ClampedArray(W * H * 4);
  const { tiles, width } = map;
  const relief = rockRelief(tiles, width, map.height, map.seed | 0);
  const snowAt = RENDER.tiles.ridge.snowLevel;
  const depth = waterDepth(map, r);
  const roofs = B.list.map((b) => roofOf(map, b));
  const inRect = (x: number, y: number) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
  const house = (x: number, y: number) => inRect(x, y) && B.of[y * width + x] >= 0;
  const ofAt = (x: number, y: number) => (inRect(x, y) ? B.of[y * width + x] : -1);
  const tileAt = (x: number, y: number) => (inRect(x, y) ? tiles[y * width + x] : -1);
  const sh = C.shadow.px;
  for (let ty = r.y; ty < r.y + r.h; ty++) {
    for (let tx = r.x; tx < r.x + r.w; tx++) {
      const ti = ty * width + tx;
      const id = B.of[ti];
      const t = tiles[ti];
      const px = (tx - r.x) * scale;
      const py = (ty - r.y) * scale;
      if (id >= 0) {
        // Крыша: скат — по ближайшему краю дома, контур — где сосед другой.
        const b = B.list[id];
        const roof = roofs[id];
        const eN = ofAt(tx, ty - 1) !== id;
        const eS = ofAt(tx, ty + 1) !== id;
        const eW = ofAt(tx - 1, ty) !== id;
        const eE = ofAt(tx + 1, ty) !== id;
        const S = C.slope;
        for (let oy = 0; oy < scale; oy++) {
          for (let ox = 0; ox < scale; ox++) {
            let k = 1;
            if ((eN && oy === 0) || (eS && oy === scale - 1) || (eW && ox === 0) || (eE && ox === scale - 1)) k = S.outline;
            else if (roof.flat) {
              if ((eN && oy === 1) || (eW && ox === 1)) k = S.rim;
            } else {
              const x = tx * scale + ox;
              const y = ty * scale + oy;
              const dn = y - b.y0 * scale;
              const ds = (b.y1 + 1) * scale - 1 - y;
              const dw = x - b.x0 * scale;
              const de = (b.x1 + 1) * scale - 1 - x;
              const m = Math.min(dn, ds, dw, de);
              k = m === dn ? S.n : m === dw ? S.w : m === de ? S.e : S.s;
            }
            put(data, ((py + oy) * W + px + ox) * 4, roof.r * k, roof.g * k, roof.b * k);
          }
        }
        continue;
      }
      let cr: number;
      let cg: number;
      let cb: number;
      let lit = 0;
      let dark = 0;
      if (t === T.WATER) {
        const f = Math.min(1, depth[(ty - r.y) * r.w + tx - r.x] / C.water.reach);
        [cr, cg, cb] = mix(C.water.shallow, C.water.deep, f);
      } else if (t === T.ROCK) {
        const lv = relief[ti];
        const add = lv * C.rock.step;
        if (lv >= snowAt) [cr, cg, cb] = C.rock.snow;
        else [cr, cg, cb] = [C.rock.base[0] + add, C.rock.base[1] + add, C.rock.base[2] + add * 1.06];
        // Свет с северо-запада: уступ выше соседа сверху или слева — светлая кромка, выше соседа снизу или справа — тёмная.
        const lower = (x: number, y: number) => inRect(x, y) && tiles[y * width + x] === T.ROCK && relief[y * width + x] < lv;
        lit = (lower(tx, ty - 1) ? 1 : 0) | (lower(tx - 1, ty) ? 2 : 0);
        dark = (lower(tx, ty + 1) ? 1 : 0) | (lower(tx + 1, ty) ? 2 : 0);
      } else [cr, cg, cb] = C.ground[t] ?? C.ground[T.FLOOR];
      const street = t === T.STREET;
      const cN = street && tileAt(tx, ty - 1) !== T.STREET && tileAt(tx, ty - 1) !== T.PLAZA;
      const cS = street && tileAt(tx, ty + 1) !== T.STREET && tileAt(tx, ty + 1) !== T.PLAZA;
      const cW = street && tileAt(tx - 1, ty) !== T.STREET && tileAt(tx - 1, ty) !== T.PLAZA;
      const cE = street && tileAt(tx + 1, ty) !== T.STREET && tileAt(tx + 1, ty) !== T.PLAZA;
      const sN = house(tx, ty - 1);
      const sW = house(tx - 1, ty);
      const sNW = house(tx - 1, ty - 1);
      const grain = (hash01(tx, ty, 71) - 0.5) * 2 * C.grain;
      for (let oy = 0; oy < scale; oy++) {
        for (let ox = 0; ox < scale; ox++) {
          let a = grain;
          if ((cN && oy === 0) || (cS && oy === scale - 1) || (cW && ox === 0) || (cE && ox === scale - 1)) a += C.curb;
          if (((lit & 1) && oy === 0) || ((lit & 2) && ox === 0)) a += C.rock.lit;
          else if (((dark & 1) && oy === scale - 1) || ((dark & 2) && ox === scale - 1)) a += C.rock.dark;
          if (t === T.WATER && hash01(px + (ox >> 1), py + oy, 73) < C.water.ripple) a += C.water.light;
          if (t === T.PLAZA && ((tx + ty) & 1) === 0) a -= C.grain;
          // Тень дома: пиксель, сдвинутый на sh вверх и влево, — на крыше.
          const up = oy < sh;
          const left = ox < sh;
          const k = (up && left && sNW) || (up && sN) || (left && sW) ? C.shadow.k : 1;
          put(data, ((py + oy) * W + px + ox) * 4, (cr + a) * k, (cg + a) * k, (cb + a) * k);
        }
      }
    }
  }
  const out = { w: W, h: H, data };
  for (const type of Object.keys(C.props)) for (const p of map.poisOf(type as Poi['type'])) prop(out, r, scale, p, C.props[type], type === 'port_crane' ? 2 : 1);
  for (const p of map.poisOf('port_container')) prop(out, r, scale, p, C.containers[(p.id ?? 0) % C.containers.length], 1);
  for (const p of map.poisOf('tree')) crown(out, (p.x + 0.5 - r.x) * scale, (p.y + 0.5 - r.y) * scale);
  return out;
}

/** Дом без крыши — тайл в пиксель: стены, пол, двери, мебель. Прямоугольник — границы дома. */
export function paintInside(map: GameMap, b: Building): { w: number; h: number; data: Uint8ClampedArray } {
  const I = CITY_MAP.inside;
  const w = b.x1 - b.x0 + 1;
  const h = b.y1 - b.y0 + 1;
  const data = new Uint8ClampedArray(w * h * 4);
  for (const i of b.tiles) {
    const x = i % map.width;
    const y = (i - x) / map.width;
    const t = map.tiles[i];
    const c = t === T.WALL || t === T.METAL ? I.wall : t === T.DOOR || t === T.GATE ? I.door : t === T.BARRIER ? I.furn : I.floor;
    put(data, ((y - b.y0) * w + x - b.x0) * 4, c[0], c[1], c[2]);
  }
  return { w, h, data };
}

function put(d: Uint8ClampedArray, i: number, r: number, g: number, b: number): void {
  d[i] = r;
  d[i + 1] = g;
  d[i + 2] = b;
  d[i + 3] = 255;
}

function mix(a: readonly [number, number, number], b: readonly [number, number, number], f: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

function roofOf(map: GameMap, b: Building): { r: number; g: number; b: number; flat: boolean } {
  const C = CITY_MAP;
  const zone = map.zoneAtTile((b.x0 + b.x1) >> 1, (b.y0 + b.y1) >> 1)?.kind ?? '';
  const [r, g, bl] = C.civic[zone] ?? C.roofs[b.kind] ?? C.roofs.mass;
  const k = 1 + (hash01(b.x0, b.y0, 77) - 0.5) * 2 * C.slope.vary;
  return { r: r * k, g: g * k, b: bl * k, flat: C.flat.includes(b.kind) };
}

/** Сколько тайлов до берега (волной от суши), не дальше reach. */
function waterDepth(map: GameMap, r: Rect): Uint8Array {
  const out = new Uint8Array(r.w * r.h);
  const max = CITY_MAP.water.reach;
  let front: number[] = [];
  const isWater = (i: number) => map.tiles[(r.y + Math.floor(i / r.w)) * map.width + r.x + (i % r.w)] === T.WATER;
  for (let i = 0; i < out.length; i++) {
    if (!isWater(i)) continue;
    out[i] = max;
    const x = i % r.w;
    const y = (i - x) / r.w;
    if ((x > 0 && !isWater(i - 1)) || (x < r.w - 1 && !isWater(i + 1)) || (y > 0 && !isWater(i - r.w)) || (y < r.h - 1 && !isWater(i + r.w))) {
      out[i] = 1;
      front.push(i);
    }
  }
  for (let d = 2; d < max && front.length; d++) {
    const next: number[] = [];
    for (const i of front) {
      const x = i % r.w;
      for (const j of [x > 0 ? i - 1 : -1, x < r.w - 1 ? i + 1 : -1, i - r.w, i + r.w]) {
        if (j < 0 || j >= out.length || out[j] <= d) continue;
        out[j] = d;
        next.push(j);
      }
    }
    front = next;
  }
  return out;
}

type Plan = { w: number; h: number; data: Uint8ClampedArray };

function prop(p: Plan, r: Rect, scale: number, poi: Poi, c: readonly [number, number, number], size: number): void {
  const x0 = (poi.x - r.x) * scale;
  const y0 = (poi.y - r.y) * scale;
  const w = (poi.w ?? size) * scale;
  const h = (poi.h ?? size) * scale;
  for (let y = Math.max(0, y0); y < Math.min(p.h, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(p.w, x0 + w); x++) {
      const edge = x === x0 || y === y0 || x === x0 + w - 1 || y === y0 + h - 1;
      const k = edge ? CITY_MAP.slope.outline : y - y0 < h / 2 ? CITY_MAP.slope.n : 1;
      put(p.data, (y * p.w + x) * 4, c[0] * k, c[1] * k, c[2] * k);
    }
  }
}

function crown(p: Plan, cx: number, cy: number): void {
  const Tr = CITY_MAP.tree;
  for (let y = Math.floor(cy - Tr.r); y <= cy + Tr.r; y++) {
    for (let x = Math.floor(cx - Tr.r); x <= cx + Tr.r; x++) {
      if (x < 0 || y < 0 || x >= p.w || y >= p.h || (x - cx) ** 2 + (y - cy) ** 2 > Tr.r * Tr.r) continue;
      const c = x - cx + (y - cy) < 0 ? Tr.light : Tr.dark;
      put(p.data, (y * p.w + x) * 4, c[0], c[1], c[2]);
    }
  }
}
