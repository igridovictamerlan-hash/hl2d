/**
 * Двери на плане дома (разрез, подземелья): порог, косяки и створки — деревянные на петлях, распахиваются от вошедшего; железные
 * (Управа, тюрьма, склад, КПП) раздвижные, с огоньком замка на косяке. Выбитая — створка набок и щепки (config/doorLook.ts).
 */
import type { View } from '../core/Camera';
import type { DoorGroup } from '../systems/DoorSystem';
import { DoorSwing } from './DoorSwing';
import { DOOR_LOOK } from '../config/doorLook';

type Ctx = CanvasRenderingContext2D;
const D = DOOR_LOOK;

export class DoorRenderer {
  /** Дом двери под закрытой крышей — не рисовать. */
  hidden: ((g: DoorGroup) => boolean) | null = null;
  /** Дверь-решётка (камера). */
  grate: ((g: DoorGroup) => boolean) | null = null;
  readonly stats = { drawn: 0 };

  constructor(readonly swing: DoorSwing, private readonly ts: number, private readonly houseOf: (g: DoorGroup) => number) {}

  draw(ctx: Ctx, v: View, now: number): void {
    const { ts } = this;
    const s = v.scale;
    const x1 = v.left + v.width / s;
    const y1 = v.top + v.height / s;
    this.stats.drawn = 0;
    ctx.save();
    for (const g of this.swing.doors.groups) {
      const b = g.bounds;
      if ((b.x1 + 2) * ts < v.left || (b.y1 + 2) * ts < v.top || (b.x0 - 1) * ts > x1 || (b.y0 - 1) * ts > y1 || this.hidden?.(g)) continue;
      const flat = DoorSwing.across(g);
      const ox = Math.round((b.x0 * ts - v.left) * s);
      const oy = Math.round((b.y0 * ts - v.top) * s);
      // Проём вдоль x: u — вдоль проёма, w — поперёк; в стене сбоку — то же, повёрнутое осями.
      if (flat) ctx.setTransform(s, 0, 0, s, ox, oy);
      else ctx.setTransform(0, s, s, 0, ox, oy);
      const p = this.swing.at(g, now);
      paintDoor(ctx, {
        len: (flat ? b.x1 - b.x0 + 1 : b.y1 - b.y0 + 1) * ts, deep: (flat ? b.y1 - b.y0 + 1 : b.x1 - b.x0 + 1) * ts,
        iron: this.swing.iron[g.id] === 1, open: p.open, side: p.side, flat, locked: g.locked || g.barred, broken: g.broken, tint: this.houseOf(g), bars: this.grate?.(g),
      });
      this.stats.drawn++;
    }
    ctx.restore();
  }
}

export interface DoorArt {
  len: number;
  deep: number;
  iron: boolean;
  open: number;
  side: number;
  /** Проём вдоль x (иначе оси поменяны: тень и бок — в другую сторону). */
  flat: boolean;
  locked: boolean;
  broken: boolean;
  tint: number;
  /** Решётка камеры: прутья отъезжают в стену (у камер их рисует EffectsRenderer — поверх людей). */
  bars?: boolean;
}

/** Дверь в своих осях: u — вдоль проёма 0..len, w — поперёк 0..deep. */
export function paintDoor(ctx: Ctx, a: DoorArt): void {
  const K = a.iron ? D.iron : D.wood;
  const { len, deep } = a;
  ctx.fillStyle = K.floor;
  ctx.fillRect(0, 0, len, deep);
  ctx.fillStyle = K.seam;
  if (a.iron) for (let u = 4; u < len; u += 4) ctx.fillRect(u, 1.5, 0.6, deep - 3);
  else for (let w = 4; w < deep; w += 4) ctx.fillRect(0, w, len, 0.6);
  ctx.fillStyle = K.sill;
  ctx.fillRect(0, 0, len, 0.9);
  ctx.fillRect(0, deep - 0.9, len, 0.9);
  if (a.bars) bars(ctx, a);
  else if (a.iron) sliding(ctx, a);
  else hinged(ctx, a);
  // Косяки — поверх: створка уходит за них.
  for (const u of [0, len - D.jamb]) {
    ctx.fillStyle = K.jamb;
    ctx.fillRect(u, 0, D.jamb, deep);
    ctx.fillStyle = K.jambHi;
    ctx.fillRect(u, 0, D.jamb, 0.8);
    ctx.fillRect(u ? u : D.jamb - 0.7, 0, 0.7, deep);
  }
  if (!a.iron || a.bars) return;
  const L = D.iron.lamp;
  ctx.fillStyle = a.broken ? '#30353a' : a.open > 0.5 ? L.open : a.locked ? L.locked : L.closed;
  ctx.fillRect(0.5, deep / 2 - 0.8, 1.4, 1.6);
  ctx.fillRect(len - 1.9, deep / 2 - 0.8, 1.4, 1.6);
}

/** Деревянные створки на петлях у косяков. */
function hinged(ctx: Ctx, a: DoorArt): void {
  const { len, deep, side } = a;
  const color = D.wood.leaf[((a.tint % D.wood.leaf.length) + D.wood.leaf.length) % D.wood.leaf.length];
  const leaf = len / 2 - D.jamb;
  const ang = a.open * D.angle;
  if (a.broken) {
    // Одна висит на нижней петле, другая лежит за порогом.
    slab(ctx, a, D.jamb, deep / 2, 0.95 * side, leaf, color);
    slab(ctx, a, len / 2 + 1, deep / 2 + side * 7, 0.32 * side, leaf, color);
    ctx.fillStyle = D.splinter;
    for (let i = 0; i < 7; i++) ctx.fillRect(D.jamb + 2 + ((i * 11.3) % (len - 8)), 2 + ((i * 5.7) % (deep - 4)), 1.8, 0.7);
    return;
  }
  slab(ctx, a, D.jamb, deep / 2, ang * side, leaf, color);
  slab(ctx, a, len - D.jamb, deep / 2, Math.PI - ang * side, leaf, color);
}

/** Створка сверху: тень, бок и верх с филёнкой и ручкой; (u, w) — петля. */
function slab(ctx: Ctx, a: DoorArt, u: number, w: number, ang: number, len: number, color: string): void {
  const t = D.thick;
  // На экране тень и бок — вниз; в повёрнутых осях «вниз» — это вдоль u.
  const [du, dw] = a.flat ? [0, 1] : [1, 0];
  const cos = Math.cos(ang);
  const sin = Math.sin(ang);
  const at = (k: number, fill: string): void => {
    ctx.save();
    ctx.transform(cos, sin, -sin, cos, u + du * k, w + dw * k);
    ctx.fillStyle = fill;
    ctx.fillRect(0, -t / 2, len, t);
    ctx.restore();
  };
  at(D.side + 1.6, D.shadow);
  at(D.side, color);
  at(D.side, 'rgba(0,0,0,0.45)');
  at(0, color);
  ctx.save();
  ctx.transform(cos, sin, -sin, cos, u, w);
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fillRect(0, -t / 2, len, 0.7);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(1.6, -0.3, len * 0.36, 0.7);
  ctx.fillRect(len * 0.52, -0.3, len * 0.3, 0.7);
  ctx.fillRect(len - 0.6, -t / 2, 0.6, t);
  ctx.fillStyle = D.wood.knob;
  ctx.fillRect(len - 2.6, -t / 2 - 0.9, 1.3, 1.1);
  ctx.fillRect(len - 2.6, t / 2 - 0.2, 1.3, 1.1);
  ctx.restore();
}

/** Решётка: прутья поперёк проёма, отъезжает за дальний косяк. */
function bars(ctx: Ctx, a: DoorArt): void {
  const gone = a.broken ? a.len * 0.6 : a.open * a.len;
  ctx.fillStyle = D.iron.leafHi;
  for (let u = D.jamb + 1.5 + gone; u < a.len - D.jamb; u += D.bar) ctx.fillRect(u, 1, 1.1, a.deep - 2);
}

/** Железные половины: разъезжаются в стены по рельсу. */
function sliding(ctx: Ctx, a: DoorArt): void {
  const I = D.iron;
  const { len, deep } = a;
  const t = D.plate;
  const w = deep / 2 - t / 2;
  const half = len / 2 - D.jamb;
  ctx.fillStyle = I.rail;
  ctx.fillRect(D.jamb, deep / 2 - 0.6, len - D.jamb * 2, 1.2);
  const gone = a.open * (half - 1);
  const [du, dw] = a.flat ? [0, 1] : [1, 0];
  for (const dir of [-1, 1]) {
    // Выбитая: одна половина застряла на полпути и перекошена.
    const off = a.broken ? (dir < 0 ? half * 0.35 : half - 2) : gone;
    const vis = half - off;
    if (vis <= 0.5) continue;
    const u = dir < 0 ? D.jamb : len / 2 + off;
    ctx.save();
    if (a.broken && dir < 0) {
      ctx.translate(D.jamb, deep / 2);
      ctx.rotate(0.22 * a.side);
      ctx.translate(-D.jamb, -deep / 2);
    }
    ctx.fillStyle = D.shadow;
    ctx.fillRect(u + du * 2.6, w + dw * 2.6, vis, t);
    ctx.fillStyle = '#3b444c';
    ctx.fillRect(u + du * D.side, w + dw * D.side, vis, t);
    ctx.fillStyle = I.leaf;
    ctx.fillRect(u, w, vis, t);
    ctx.fillStyle = I.leafHi;
    ctx.fillRect(u, w, vis, 0.8);
    // Рёбра — на самой створке: уезжают вместе с ней.
    ctx.fillStyle = I.rib;
    for (let k = 4; k < half - 3; k += 4) {
      const x = dir < 0 ? len / 2 - off - k : len / 2 + off + k;
      if (x > D.jamb && x < len - D.jamb) ctx.fillRect(x - 0.3, w + 0.8, 0.7, t - 0.8);
    }
    // Полоса у стыка.
    const e = dir < 0 ? len / 2 - off - 2.2 : len / 2 + off;
    for (let k = 0; k < 3; k++) {
      ctx.fillStyle = I.stripe[k & 1];
      ctx.fillRect(e, w + (k * t) / 3, 2.2, t / 3);
    }
    ctx.restore();
  }
}
