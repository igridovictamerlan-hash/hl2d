/** Описание — docs/rendering.md («Окна внутри и снаружи — одни и те же»). */
import type { GameMap } from './GameMap';
import { hash01 } from '../core/rng';
import { LIGHTING } from '../config/lighting';
import { RENDER } from '../config/render';
import { FACADES } from '../config/facades';
import { lookOf, renoAt, renovate, type Look, type Renovated } from './interior/renovation';
import { facadeLayout, roomOf, type RoomSpan } from './facadeLayout';
import { litSchedule, litShare, windowLook } from './FacadeRenderer';
import { kitOf, type Plan, type RoofLayer } from './RoofLayer';
import { T } from './tiles';
import { regionsOf, SIDE_DX, SIDE_DY, type WindowSpot, type WindowStyle } from './windows';

const FACE = 2;

/**
 * Окна города под крышами. Первый этаж к югу виден дважды — фасадом с улицы и стеной в разрезе, поэтому окна там одни: где их
 * поставила раскладка фасада (facadeLayout — против комнат), там они и внутри, px в px. base — окна по плану (computeWindows):
 * остаются на стенах, которых с улицы не видно. Заодно комната получает общий свет и шторы: горит окно — горит лампа за ним.
 */
export function joinWindows(map: GameMap, roofs: RoofLayer, base: readonly WindowSpot[]): WindowSpot[] {
  const w = map.width;
  const ts = map.tileSize;
  const region = regionsOf(map);
  /** Клетки стен, которые видно фасадом: окна плана к югу на них не нужны. */
  const faced = new Set<number>();
  const south: WindowSpot[] = [];
  const night = new Map<number, { lit: boolean; off: number; wake: number }>();
  const spans: { r: RoomSpan; region: number; style: WindowStyle }[] = [];
  const tall = tallThings(map, region);
  roofs.region = region;
  for (const p of roofs.plans) {
    if (!p.runs.some((r) => r.rooms)) continue;
    const inner = insideOf(map, p);
    for (const r of p.runs) {
      if (!r.rooms) continue;
      for (let x = r.x0; x <= r.x1; x++) faced.add(r.y * w + x);
      const k = kitOf(p.kit, r);
      const s = roofs.spec(p, r);
      const l = facadeLayout(k, s);
      const style: WindowStyle = l.shop ? 'shop' : k.family === 'block' || k.family === 'civic' ? 'civic' : p.b.district ?? 'old';
      for (const q of r.rooms) {
        const [x, y] = [q.x0 / ts, r.y - q.deep];
        const { look, kind, bare } = inner(x, y);
        const R = FACADES.layout.rooms;
        q.region = region[y * w + x];
        // Ванная — за матовым стеклом, в спальне шторы часто задёрнуты.
        q.drawn = !bare && !l.shop && hash01(q.region, 61, map.seed | 0) < (R.drawn[kind] ?? R.drawn.other);
        q.curtain = l.shop || bare ? null : kind === 'bath' ? R.frosted : look.palette.curtain;
        q.tone = look.finish.wall.low?.color ?? look.finish.wall.base;
        q.things = (tall.get(q.region) ?? []).filter((t) => t.y > (y - R.near) * ts).map(({ kind: k, ...t }) => ({ ...t, color: k === 'plant' ? look.palette.leaf[0] : k === 'floorlamp' ? look.palette.lamp : look.palette.wardrobe[0] }));
        spans.push({ r: q, region: q.region, style });
      }
      // Витрины одной лавки гаснут разом (FacadeRenderer.shopfront), а не с лампой комнаты.
      if (l.shop) for (const q of r.rooms) night.set(q.region!, { lit: litShare(k.seed, 999) < 0.9, ...litSchedule(k.seed, 999) });
      const holes = l.shop ? l.shop.panes.map((q) => ({ q, look: null })) : l.windows.filter((q) => q.storey === 0).sort((a, b) => a.x - b.x).map((q) => ({ q, look: windowLook(k, s, q) }));
      for (const { q, look } of holes) {
        const room = roomOf(r.rooms, q.x + q.w / 2, q.w);
        if (!room) continue;
        const deep = room.deep;
        const [u0, u1] = [q.x, q.x + q.w];
        const last = Math.floor((u1 - 1) / ts);
        for (let x = Math.floor(u0 / ts); x <= last; x++) {
          south.push({
            x, y: r.y, out: FACE, style, look: look?.look ?? 'plain', curtain: look ? look.curtain : null, deep,
            pair: ((x < last ? 1 : 0) | (x > Math.floor(u0 / ts) ? 2 : 0)) as WindowSpot['pair'],
            span: [Math.max(0, u0 - x * ts), Math.min(ts, u1 - x * ts)],
            tint: 0, lit: false, off: 0, wake: -1, glass: [q.y, q.h], room: region[(r.y - deep) * w + Math.min(Math.max(x, room.x0 / ts), room.x1 / ts - 1)],
          });
        }
      }
    }
  }
  const L = LIGHTING.window;
  const out = base.filter((o) => o.out !== FACE || !faced.has(o.y * w + o.x)).map((o) => ({ ...o }));
  // Свет — один на комнату: с её первого горящего окна, а если смотрит только на юг — по хэшу.
  for (const o of out) if (!night.get(o.room)?.lit) night.set(o.room, { lit: o.lit, off: o.off, wake: o.wake });
  for (const q of spans) {
    let n = night.get(q.region);
    if (!n) {
      const u = (k: number) => hash01(q.region, k, map.seed | 0);
      const r = u(47);
      n = { lit: u(37) < RENDER.windows.style[q.style].lit, off: L.off[0] + u(43) * (L.off[1] - L.off[0]), wake: r < L.wakeShare ? L.wake[0] + (r / L.wakeShare) * (L.wake[1] - L.wake[0]) : -1 };
      night.set(q.region, n);
    }
    q.r.night = n;
  }
  for (const o of [...out, ...south]) {
    const n = night.get(o.room);
    if (n) Object.assign(o, { off: n.off, wake: n.wake, lit: n.lit && o.look !== 'boarded' && o.look !== 'broken' && o.look !== 'closed' });
  }
  // Окна остальных стен — метками у края крыши: видно, где дом можно обойти и заглянуть.
  const wall = (x: number, y: number) => map.tileAt(x, y) === T.WALL || map.tileAt(x, y) === T.METAL;
  roofs.edgeWindows.clear();
  for (const o of openingsOf(out, ts, wall)) {
    const id = roofs.buildingAt(o.x, o.y);
    if (id < 0 || roofs.buildingAt(o.x + SIDE_DX[o.out], o.y + SIDE_DY[o.out]) >= 0) continue;
    const l = roofs.edgeWindows.get(id);
    if (l) l.push(o);
    else roofs.edgeWindows.set(id, [o]);
  }
  return [...out, ...south];
}

/** Высокая мебель и растения (POI furn) по комнатам: середина, ширина и высота, px мира, — их макушки видно в окно. */
function tallThings(map: GameMap, region: Int32Array): Map<number, { x: number; y: number; w: number; h: number; kind: string }[]> {
  const H = FACADES.layout.rooms.things;
  const ts = map.tileSize;
  const out = new Map<number, { x: number; y: number; w: number; h: number; kind: string }[]>();
  for (const p of map.poisOf('furn')) {
    const h = H[p.sub ?? ''];
    if (!h) continue;
    // Под мебелью — барьер, не пол: комната — у соседней клетки.
    let k = -1;
    for (let y = p.y - 1; y <= p.y + (p.h ?? 1) && k < 0; y++) for (let x = p.x - 1; x <= p.x + (p.w ?? 1) && k < 0; x++) k = region[y * map.width + x];
    const l = out.get(k);
    const t = { x: (p.x + (p.w ?? 1) / 2) * ts, y: p.y * ts, w: (p.w ?? 1) * ts - 3, h, kind: p.sub! };
    if (l) l.push(t);
    else out.set(k, [t]);
  }
  return out;
}

/** Комната в клетке (x, y) дома p: ремонт (как внутри — interior/renovation.ts) и назначение; bare — служба, там штор нет. */
function insideOf(map: GameMap, p: Plan): (x: number, y: number) => { look: Look; kind: string; bare: boolean } {
  const { b } = p;
  const own = new Set(b.tiles);
  const inside = (q: { x: number; y: number }) => q.x >= b.x0 && q.y >= b.y0 && q.x <= b.x1 && q.y <= b.y1 && own.has(q.y * map.width + q.x);
  const rooms = map.poisOf('room').filter(inside).map((q) => ({ x: q.x, y: q.y, w: q.w ?? 1, h: q.h ?? 1, kind: q.sub ?? '' }));
  const bare = b.kind === 'civic' || b.kind === 'canteen';
  const reno: Renovated = renovate(map, b, map.poisOf('home').filter(inside), rooms);
  return (x, y) => {
    const kind = rooms.find((q) => x >= q.x && y >= q.y && x < q.x + q.w && y < q.y + q.h)?.kind ?? '';
    return { look: lookOf(renoAt(reno, { x, y }), kind), kind, bare };
  };
}

/** Окно целиком: куски соседних клеток — вместе (px мира вдоль стены u0..u1); deep — сколько клеток стены до комнаты. */
export interface Opening {
  out: WindowSpot['out'];
  u0: number;
  u1: number;
  /** Клетка стены у начала окна и клетка пола за ним. */
  x: number;
  y: number;
  inner: { x: number; y: number };
  deep: number;
  style: WindowStyle;
  look: WindowSpot['look'];
  /** Цвет штор; null — их нет, нет поля — по ремонту комнаты. */
  curtain?: string | null;
  /** Свет в комнате за ним; стекло на фасаде — верх и высота, px мира (у окон, которые видно с улицы). */
  night: { lit: boolean; off: number; wake: number };
  glass?: readonly [number, number];
}

/** Собрать окна из кусков по клеткам; wall — стена ли клетка дома. */
export function openingsOf(windows: readonly WindowSpot[], ts: number, wall: (x: number, y: number) => boolean): Opening[] {
  const out: Opening[] = [];
  const at = new Map<string, Opening>();
  for (const o of windows) {
    const v = o.out === 1 || o.out === 3;
    const base = (v ? o.y : o.x) * ts;
    // Окно по плану — на клетку с простенком в полтора пикселя, парное — на две.
    const [a, b] = o.span ?? [o.pair & 2 ? 0 : 1.5, o.pair & 1 ? ts : ts - 1.5];
    const key = (u: number) => `${o.out},${v ? o.x : o.y},${u}`;
    const prev = o.pair & 2 ? at.get(key(base)) : undefined;
    if (prev) {
      at.delete(key(base));
      prev.u1 = base + b;
      if (o.pair & 1) at.set(key(base + ts), prev);
      continue;
    }
    const [dx, dy] = [-SIDE_DX[o.out], -SIDE_DY[o.out]];
    let deep = o.deep ?? 1;
    if (o.deep === undefined) while (deep < 4 && wall(o.x + dx * deep, o.y + dy * deep)) deep++;
    const q: Opening = { out: o.out, u0: base + a, u1: base + b, x: o.x, y: o.y, inner: { x: o.x + dx * deep, y: o.y + dy * deep }, deep, style: o.style, look: o.look, curtain: o.curtain, night: { lit: o.lit, off: o.off, wake: o.wake }, glass: o.glass };
    out.push(q);
    if (o.pair & 1) at.set(key(base + ts), q);
  }
  // Окно начинается у самой перегородки — комната видна со следующей клетки.
  for (const q of out) if (wall(q.inner.x, q.inner.y)) { if (q.out === 1 || q.out === 3) q.inner.y++; else q.inner.x++; }
  return out;
}
