/** Описание — docs/entry.md («Рисунок»). */
import type { View } from '../core/Camera';
import type { Vec2 } from '../core/math';
import type { EntryPost } from '../systems/EntryPost';
import type { GameMap, Poi } from './GameMap';
import type { PropLight, Shown } from './CordonView';
import { ENTRY_LOOK as L } from '../config/entry';
import { drawFlag, hedgehog, sandbag, wire } from './PrecinctView';
import { FONT, PropSheet, fill, pen, seg, type Ctx, type Paint, type Thing } from './propSheet';
import { propSprite } from './cordonSprites';
import { blit } from './streetSprites';
import { drawVehicle, vehicleBase } from './entryVehicles';
import type { EntryGate } from '../systems/EntryGates';

const TS = 16;

/** Щит на ножках: (0, 0) — середина верха. */
const sign = (text: string, legs: number): Paint => (g) => {
  g.font = `bold 7px ${FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const w = g.measureText(text).width + 8;
  if (legs) for (const u of [-w / 2 + 3, w / 2 - 5]) fill(g, '#2b2f33', u, 11, 2, legs);
  fill(g, L.line, -w / 2 - 1, -1, w + 2, 13);
  fill(g, '#e4dcc4', -w / 2, 0, w, 11);
  g.fillStyle = '#a9352c';
  g.fillText(text, 0, 6);
};

/** Перила очереди на клетке: перекладина до соседа справа и снизу, стойка. */
const rail = (right: boolean, down: boolean): Paint => (g) => {
  const [post, light] = L.steel;
  if (right) fill(g, 'rgba(0,0,0,0.25)', 9, 10, 16, 2);
  for (const [c, a] of [[L.line, 1.7], [light, 0.8]] as const) {
    if (right) fill(g, c, 8 - a, 1 - a, 16 + 2 * a, 2 * a);
    if (down) fill(g, c, 8 - a, 1 - a, 2 * a, 16 + 2 * a);
  }
  fill(g, L.line, 6.3, 0, 3.4, 11);
  fill(g, post, 7.2, 0.8, 1.6, 9.8);
};

/** Шлагбаум: стрела длиной len px вниз (down) или вправо, поднята на угол a. (x, y) — начало стрелы у стойки, px мира. */
export function drawBoom(g: Ctx, v: View, x: number, y: number, len: number, down: boolean, a: number): void {
  const s = v.scale;
  g.save();
  g.setTransform(s, 0, 0, s, (x - v.left) * s, (y - v.top) * s);
  const flat = Math.cos(a) * len;
  const up = Math.sin(a) * len;
  // Тень на асфальте и опора другого конца — на месте.
  if (down) fill(g, 'rgba(0,0,0,0.24)', 4, 4, 4, flat);
  else fill(g, 'rgba(0,0,0,0.24)', 0, 4, flat, 3);
  const cradle = (): void => (down ? fill(g, L.line, -2, len - 5, 8, 8) : fill(g, L.line, len - 3, -6, 5, 10));
  if (a > 0.05) cradle();
  // Стойка с приводом; стрела от неё — полосами, вытянута вдоль своего вида.
  const post = (): void => {
    fill(g, L.line, -8, -15, 13, 19);
    fill(g, L.steel[2], -7, -14, 11, 17);
    fill(g, L.hazard, -7, -4, 11, 2.4);
    // Противовес: стрела вверх — он вниз.
    fill(g, L.line, -10, -13 + Math.sin(a) * 6, 5, 8);
  };
  if (!down) post();
  const ex = down ? 0 : flat;
  const ey = down ? flat - up : -up;
  const d = Math.hypot(ex, ey);
  const w = 4;
  g.save();
  g.translate(down ? 2 : 0, down ? -8 : -5.5);
  if (d > 1) {
    g.rotate(Math.atan2(ey, ex));
    fill(g, L.line, -1, -w / 2 - 1, d + 2, w + 2);
    const n = Math.max(1, Math.round(len / 9));
    for (let k = 0; k < n; k++) fill(g, L.boom[k % 2], (d * k) / n, -w / 2, d / n + 0.2, w);
    // Фонарь на конце.
    fill(g, a > 0.05 ? '#8fe0a0' : '#ff7a55', d - 3, -w / 2, 3, w);
  }
  g.restore();
  if (down) post();
  if (a <= 0.05) down ? fill(g, L.line, -2, len - 9, 8, 12) : fill(g, L.line, len - 3, -10, 5, 14);
  g.restore();
}

/** Портал тоннеля в скале: (0, 0) — левый верх. */
const tunnel: Paint = (g) => {
  const w = 122;
  fill(g, L.line, -2, -5, w + 4, 46);
  fill(g, L.tunnel.face, 0, -3, w, 42);
  fill(g, L.tunnel.top, 0, -3, w, 5);
  g.fillStyle = L.tunnel.dark;
  g.beginPath();
  g.moveTo(11, 41);
  g.lineTo(11, 20);
  g.quadraticCurveTo(w / 2, -4, w - 11, 20);
  g.lineTo(w - 11, 41);
  g.fill();
  for (let k = 0; k < w - 8; k += 12) fill(g, L.hazard, 4 + k, -1.4, 6, 2);
};

/** Мачта с громкоговорителем: (0, 0) — основание; флаг — отдельно, он полощется. */
const mast: Paint = (g) => {
  g.fillStyle = L.shade;
  g.beginPath();
  g.ellipse(3, 1, 10, 4, 0, 0, 7);
  g.fill();
  g.fillStyle = '#4b5358';
  g.beginPath();
  g.ellipse(0, 0, 7, 3.6, 0, 0, 7);
  g.fill();
  fill(g, L.line, -2, -74, 4, 74);
  fill(g, L.steel[0], -1, -73, 2, 73);
  for (const [k, c] of [[1, L.line], [0, L.steel[1]]] as const) {
    g.fillStyle = c;
    g.beginPath();
    g.moveTo(-2, -44 - k);
    g.lineTo(-12 - k, -50 - k);
    g.lineTo(-12 - k, -36 + k);
    g.lineTo(-2, -42 + k);
    g.fill();
  }
};

/**
 * Вышка сверху в ¾: площадка нарисована там, где стрелок и стоит, а опоры уходят от неё вниз — к зрителю. Низ вышки (тень, настил,
 * задний борт) — до людей: стрелок стоит на нём.
 */
const towerBack: Paint = (g) => {
  const W = L.tower;
  fill(g, L.shade, 9, 22, 68, 66);
  // Опоры и раскосы под площадкой.
  for (const x of [2, 56]) {
    fill(g, L.line, x - 1, 40, 8, 40);
    fill(g, W.leg[0], x, 40, 6, 39);
    fill(g, 'rgba(255,255,255,0.18)', x, 40, 1.6, 39);
  }
  pen(g, L.line, 4);
  seg(g, 7, 78, 57, 60);
  seg(g, 57, 78, 7, 60);
  pen(g, W.leg[1], 2);
  seg(g, 7, 78, 57, 60);
  seg(g, 57, 78, 7, 60);
  // Настил.
  fill(g, L.line, -2, -2, 68, 62);
  fill(g, W.deck, 0, 0, 64, 58);
  pen(g, W.seam, 1);
  for (let k = 7; k < 58; k += 7) seg(g, 0, k, 64, k);
  // Боковые борта и столбы у задней кромки.
  for (const x of [0, 57]) {
    fill(g, L.line, x - 1, -1, 9, 60);
    fill(g, W.rail[1], x, 0, 7, 58);
    fill(g, W.rail[0], x, 0, 7, 2);
    fill(g, W.rail[2], x === 0 ? 5 : 57, 2, 2, 56);
  }
  // Лестница сзади.
  for (let k = 0; k < 4; k++) fill(g, W.leg[0], 18, 1 + k * 4, 28, 1.6);
};

/** Верх вышки: передний борт, столбы и крыша, прожектор — поверх стрелка. */
const towerFront = (lit: boolean): Paint => (g) => {
  const W = L.tower;
  // Передний борт с полосами.
  fill(g, L.line, -3, 45, 70, 17);
  fill(g, W.rail[1], -2, 46, 68, 14);
  fill(g, W.rail[0], -2, 46, 68, 2.4);
  for (let k = 1; k < 66; k += 11) fill(g, L.hazard, k, 56, 6, 2.6);
  // Столбы от борта до крыши.
  for (const x of [-1, 60]) {
    fill(g, L.line, x - 1, -2, 6, 50);
    fill(g, W.leg[0], x, -2, 4, 49);
  }
  // Крыша из профлиста — над задней половиной площадки.
  fill(g, L.line, -7, -34, 78, 42);
  fill(g, W.roof[1], -6, -33, 76, 36);
  fill(g, W.roof[0], -6, -33, 76, 15);
  for (let x = -2; x < 70; x += 7) fill(g, W.roof[2], x, -33, 1.4, 36);
  fill(g, W.roof[2], -6, 3, 76, 4);
  // Прожектор на борту.
  fill(g, L.line, 44, 38, 13, 11);
  fill(g, L.steel[2], 45, 39, 11, 9);
  fill(g, lit ? L.tower.lamp : '#c9d2d4', 46, 41, 9, 6.4);
};

/** Въездной КПП: разметка — под людьми, всё стоячее — вперемешку с ними по глубине (список CordonView). */
export class EntryView {
  private readonly sheet = new PropSheet();
  private map: GameMap | null = null;
  private things: Thing[] = [];
  private flags: Vec2[] = [];
  private towers: Vec2[] = [];

  private build(E: EntryPost, map: GameMap): void {
    if (this.map === map) return;
    this.map = map;
    this.sheet.clear();
    this.flags = [];
    const out: Thing[] = [];
    const add = (key: string, at: Vec2, down: number, box: Thing['box'], paint: Paint) => out.push({ key, x: at.x, y: at.y, base: at.y + down, box, paint });
    const cell = (p: Poi): Vec2 => ({ x: p.x * TS, y: p.y * TS });
    const set = (type: Poi['type']) => {
      const list = map.poisOf(type);
      const keys = new Set(list.map((p) => p.y * map.width + p.x));
      return { list, has: (x: number, y: number) => keys.has(y * map.width + x) };
    };
    const bags = set('entry_sandbag');
    for (const p of bags.list) {
      const low = !bags.has(p.x, p.y + 1);
      const odd = p.x % 2;
      const tone = (p.x + p.y) % 3;
      add(`s${low ? 1 : 0}${odd}${tone}`, cell(p), TS, [-3, -7, 28, 28], sandbag(low, odd, tone));
    }
    const rails = set('entry_rail');
    for (const p of rails.list) {
      const right = rails.has(p.x + 1, p.y);
      const down = rails.has(p.x, p.y + 1);
      add(`r${right ? 1 : 0}${down ? 1 : 0}`, cell(p), 10, [0, -2, 28, 22], rail(right, down));
    }
    this.towers = map.poisOf('entry_tower').map(cell);
    for (const t of this.towers) add('tb', t, 1, [-4, -4, 84, 96], towerBack);
    for (const p of map.poisOf('entry_mast')) {
      const at = { x: p.x * TS + 8, y: p.y * TS + 10 };
      this.flags.push(at);
      add('m', at, 2, [-14, -76, 30, 84], mast);
    }
    add('tun', E.at(2.2, -0.7), 30, [-4, -7, 132, 52], tunnel);
    for (const [x, y] of L.hedgehogs) add('h', E.at(x, y), 8, [-15, -16, 32, 32], hedgehog);
    const [wx, wy, wn] = L.wire;
    add('w', E.at(wx, wy), 2, [-3, -18, wn * TS + 8, 22], wire(wn * TS));
    for (const s of L.signs) {
      const half = s.text.length * 2.6 + 12;
      add(`t${s.text}`, E.at(s.at[0], s.at[1]), 12 + s.legs, [-half, -2, half * 2, 14 + s.legs], sign(s.text, s.legs));
    }
    this.things = out;
  }

  private seen(E: EntryPost, v: View, pad: number): boolean {
    const r = E.rect;
    return !!r && r.x - pad < v.left + v.width / v.scale && r.x + r.w + pad > v.left && r.y - pad < v.top + v.height / v.scale && r.y + r.h + pad > v.top;
  }

  /** Разметка дорог, стоп-линии, переход у будки, стрелки очереди, рамка досмотра машин. */
  drawGround(ctx: Ctx, v: View, E: EntryPost, map: GameMap): void {
    if (!E.present || !this.seen(E, v, 120)) return;
    this.build(E, map);
    const s = v.scale;
    const r = E.rect!;
    ctx.save();
    ctx.setTransform(s, 0, 0, s, (r.x - v.left) * s, (r.y - v.top) * s);
    const way = (...p: readonly (readonly [number, number])[]): void => {
      ctx.beginPath();
      p.forEach(([x, y], k) => (k ? ctx.lineTo(x * TS, y * TS) : ctx.moveTo(x * TS, y * TS)));
      ctx.stroke();
    };
    pen(ctx, L.paint, 1.6);
    way([3.05, 2.4], [3.05, 24.9], [8.95, 24.9], [8.95, 10.05], [33.6, 10.05]);
    way([8.95, 2.4], [8.95, 3.95], [33.6, 3.95]);
    way([37.2, 3.95], [51.95, 3.95], [51.95, 30.9]);
    way([37.2, 10.05], [43.95, 10.05], [43.95, 30.9]);
    pen(ctx, L.paint, 1.4, [9, 8]);
    way([10, 7], [32, 7]);
    way([38, 7], [46, 7]);
    way([48, 10], [48, 16.4]);
    ctx.setLineDash([]);
    pen(ctx, L.stop, 3);
    way([32.6, 4.2], [32.6, 9.8]);
    way([44.2, 30.3], [51.8, 30.3]);
    way([45, 36.2], [53.8, 36.2]);
    // Переход от двери будки к выдаче бумаг.
    ctx.fillStyle = 'rgba(240,234,214,0.55)';
    for (const x of [44.4, 45.4, 46.4, 47.4]) ctx.fillRect(x * TS, 17.1 * TS, 7, 30);
    ctx.fillRect(51.3 * TS, 17.1 * TS, 7, 30);
    // Очередь: куда идти.
    ctx.fillStyle = 'rgba(222,176,60,0.6)';
    for (const [x, y, d] of [[16, 30, 1], [23, 30, 1], [23, 26.6, -1], [16.5, 26.6, -1], [17, 22.6, 1], [24, 22.6, 1], [28.6, 17.9, 1]] as const) {
      ctx.beginPath();
      ctx.moveTo(x * TS + 9 * d, y * TS);
      ctx.lineTo(x * TS - 4 * d, y * TS - 6);
      ctx.lineTo(x * TS - 4 * d, y * TS + 6);
      ctx.fill();
    }
    // Рамка досмотра машин.
    pen(ctx, 'rgba(222,176,60,0.75)', 1.8, [10, 6]);
    ctx.strokeRect(47.6 * TS, 17.6 * TS, 3.9 * TS, 9.7 * TS);
    ctx.setLineDash([]);
    ctx.restore();
  }

  /** Стоячее и свет — в общий список предметов кадра. dark — насколько темно, 0..1. */
  collect(v: View, E: EntryPost, now: number, dark: number, list: Shown[], lights: PropLight[]): void {
    if (!E.present || !this.map || !this.seen(E, v, 200)) return;
    const on = dark > 0.15;
    for (const t of this.things) list.push({ x: t.x, y: t.base, draw: (ctx, w) => this.sheet.put(ctx, w, t) });
    for (const f of this.flags) list.push({ x: f.x, y: f.y + 2.1, draw: (ctx, w) => drawFlag(ctx, w, f.x + 1, f.y - 72, now) });
    for (const g of E.gates.list) this.gate(g, list);
    for (const q of E.traffic.list) {
      if (q.state !== 'away') list.push({ x: q.x, y: vehicleBase(q), draw: (ctx, w) => drawVehicle(ctx, w, q, E.at(2.2, -0.7), on, E.traffic.honking(q)) });
      if (on && q.state !== 'away') lights.push({ x: q.x + Math.cos(q.ang) * 130, y: q.y + Math.sin(q.ang) * 130, r: 90, color: L.tower.beam.color, power: 0.7 * Math.min(1, dark * 1.6) });
    }
    this.towers.forEach((t, k) => {
      const top: Thing = { key: on ? 'tf1' : 'tf0', x: t.x, y: t.y, base: t.y + 78, box: [-8, -36, 82, 100], paint: towerFront(on) };
      list.push({ x: t.x + 32, y: top.base, draw: (ctx, w) => this.sheet.put(ctx, w, top) });
      if (!on) return;
      // Луч — куда смотрит часовой (или игрок, взявший прожектор); часового нет — темно.
      const B = L.tower.beam;
      const at = E.beam(k);
      if (at) lights.push({ x: at.x, y: at.y, r: B.r, color: B.color, power: B.power * Math.min(1, dark * 1.6) });
    });
    for (const [x, y] of L.trestles) this.prop(list, 'trestle', E.at(x, y), false);
    for (const [x, y] of L.lamps) {
      const p = E.at(x, y);
      this.prop(list, 'lamp', p, on);
      if (on) lights.push({ x: p.x, y: p.y + L.lampLight.ahead * TS, r: L.lampLight.r, color: L.lampLight.color, power: L.lampLight.power * Math.min(1, dark * 1.6) });
    }
    list.sort((a, b) => a.y - b.y);
  }

  /** Шлагбаум: стойка с приводом стоит, стрела поднимается — в ¾ верх уходит вверх по экрану. */
  private gate(g: EntryGate, list: Shown[]): void {
    const x = g.x0 * TS + (g.down ? 5 : 0);
    const y = g.y0 * TS + (g.down ? 0 : 9);
    const len = (g.down ? g.y1 - g.y0 + 1 : g.x1 - g.x0 + 1) * TS;
    // Плавный ход: разгон и остановка.
    const a = g.k * g.k * (3 - 2 * g.k) * 1.4;
    const flat = Math.cos(a) * len;
    list.push({ x, y: g.down ? y + Math.max(4, flat) : y + 5, draw: (ctx, v) => drawBoom(ctx, v, x, y, len, g.down, a) });
  }

  private prop(list: Shown[], kind: string, p: Vec2, on: boolean): void {
    list.push({
      x: p.x, y: p.y,
      draw: (ctx, v) => {
        const S = propSprite(kind, 0, false, on);
        blit(ctx, S.img, (p.x - v.left) * v.scale - S.cx * v.scale, (p.y - v.top) * v.scale - S.cy * v.scale, v.scale);
      },
    });
  }
}
