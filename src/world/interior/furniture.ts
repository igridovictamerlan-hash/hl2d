import { INTERIOR } from '../../config/interiorLook';
import type { Ctx, Hung, Item } from './model';
import { P, pick, shade } from './paint';
import { TAVERN } from '../../config/tavern';
import { drawPixelText } from '../pixelFont';
import { drawPublic } from './publicFurniture';
import { BAR_FLAT, BAR_ROUND, drawBar } from './barFurniture';

/**
 * Мебель макета в объёме (вид ¾, как фасады и пешки): верх вещи поднят на её высоту, к югу видна передняя сторона. Краски —
 * у кисти (paint.ts): палитра ремонта, в котором вещь стоит.
 * Рисунок — в местных координатах: u вдоль стены, t от стены (0 — у спинки); разворот — по стороне стены (Item.rot).
 */
const side = (c: string): string => shade(c, -0.26);

export class Obj {
  private z = 0;
  /** У южной стены виден только верх: вещь ниже, бок — её глухая спинка. */
  private readonly low: boolean;
  constructor(readonly g: Ctx, readonly i: Item) {
    this.low = i.rot === 2 && i.kind !== 'chair' && i.kind !== 'stool' && !i.kind.startsWith('fx_') && (!i.kind.startsWith('bar_') || i.kind === 'bar_shelf');
  }
  get a(): number { return this.i.rot === 1 || this.i.rot === 3 ? this.i.h : this.i.w; }
  get d(): number { return this.i.rot === 1 || this.i.rot === 3 ? this.i.w : this.i.h; }
  world(u: number, t: number, du: number, dt: number): [number, number, number, number] {
    const { x, y, w, h, rot } = this.i;
    if (rot === 0) return [x + u, y + t, du, dt];
    if (rot === 2) return [x + w - u - du, y + h - t - dt, du, dt];
    if (rot === 1) return [x + w - t - dt, y + u, dt, du];
    return [x + t, y + h - u - du, dt, du];
  }
  /** Брусок u, t, du, dt от высоты z0 до z1: передняя сторона и верх с контуром. */
  block(u: number, t: number, du: number, dt: number, z0: number, z1: number, top: string, front = side(top), r = 0): [number, number, number, number] {
    const [x, y, w, h] = this.world(u, t, du, dt);
    const g = this.g;
    if (this.low) { z0 *= 0.3; z1 *= 0.3; front = side(side(P.wood[1])); }
    g.lineWidth = P.lw;
    g.strokeStyle = P.line;
    if (z1 > z0) {
      g.fillStyle = front;
      g.beginPath(); g.rect(x, y + h - z1 - r, w, z1 - z0 + r); g.fill(); g.stroke();
    }
    g.fillStyle = top;
    g.beginPath();
    if (r) g.roundRect(x, y - z1, w, h, r);
    else g.rect(x, y - z1, w, h);
    g.fill();
    g.stroke();
    this.z = z1;
    return [x, y + h - z1, w, z1 - z0];
  }
  /** Плоская деталь на верхней стороне последнего бруска. */
  on(u: number, t: number, du: number, dt: number, fill: string, r = 0, stroke = false): void {
    const [x, y, w, h] = this.world(u, t, du, dt);
    const g = this.g;
    g.fillStyle = fill;
    g.beginPath();
    if (r) g.roundRect(x, y - this.z, w, h, r);
    else g.rect(x, y - this.z, w, h);
    g.fill();
    if (stroke) this.line(0.7);
  }
  disc(u: number, t: number, r: number, fill: string, stroke = true): void {
    const [x, y] = this.world(u, t, 0, 0);
    const g = this.g;
    g.beginPath(); g.arc(x, y - this.z, r, 0, 7);
    g.fillStyle = fill;
    g.fill();
    if (stroke) this.line(0.7);
  }
  /** Точка (u, t) на высоте z — в px мира. */
  pt(u: number, t: number, z: number): [number, number] {
    const [x, y] = this.world(u, t, 0, 0);
    return [x, y - z];
  }
  line(k = 1): void { this.g.lineWidth = P.lw * k; this.g.strokeStyle = P.line; this.g.stroke(); }
  /**
   * Высокая вещь у стены. У северной — почти вся передом (верх узкой полосой под срезом стены); у боковых — верх и короткий
   * бок; у южной — только низкий верх. Возвращает видимую переднюю сторону [x, y, w, h] или null.
   */
  tall(top: string, front: string): [number, number, number, number] | null {
    const { x, y, w, h, rot } = this.i;
    const g = this.g;
    if (rot === 0) {
      const lift = 9;
      g.fillStyle = front; g.beginPath(); g.rect(x, y - lift + 3.5, w, h + lift - 3.5); g.fill(); this.line();
      g.fillStyle = top; g.beginPath(); g.rect(x, y - lift, w, 3.5); g.fill(); this.line();
      return [x, y - lift + 3.5, w, h + lift - 3.5];
    }
    this.block(0, 0, this.a, this.d, 0, rot === 2 ? 3 : 9, top, front);
    return null;
  }
}

const FLAT: ReadonlySet<string> = new Set(['rug', ...BAR_FLAT]);
export const isFlat = (kind: string): boolean => FLAT.has(kind);
const ROUND: ReadonlySet<string> = new Set(['plant', 'lamp', 'stool', 'basin', 'turbine', 'turnstile', ...BAR_ROUND]);

export function shadowOf(g: Ctx, i: Item): void {
  if (isFlat(i.kind) || i.kind === 'mail') return;
  g.fillStyle = P.shadow;
  g.beginPath();
  if (ROUND.has(i.kind)) g.ellipse(i.x + i.w / 2 + 2, i.y + i.h / 2 + 2, i.w / 2, i.h / 2, 0, 0, 7);
  else g.roundRect(i.x + 1, i.y + 1.5, i.w + 2.2, i.h + 1.8, 1.5);
  g.fill();
}

const step = (s: number): number => (Math.imul(s, 1103515245) + 12345) >>> 0;

function booksRow(g: Ctx, x: number, y: number, w: number, h: number, v: number): void {
  let s = v | 1;
  for (let u = x + 0.6; u < x + w - 1.2;) {
    s = step(s);
    const bw = 1.1 + ((s >>> 8) % 3) * 0.4;
    const bh = h * (0.68 + ((s >>> 12) % 4) * 0.09);
    if ((s >>> 24) % 9 === 0) { u += 1.6; continue; }
    g.fillStyle = pick(P.books, s, 16);
    g.fillRect(u, y + h - bh, bw, bh);
    u += bw + 0.18;
  }
}

/** Полки: у северной стены — ряды книг или коробок лицом, у остальных — корешки сверху. */
function shelves(o: Obj, v: number, goods: boolean): void {
  const { g, a, d } = o;
  const wood = goods ? P.metal : pick(P.wood, v);
  const f = o.tall(wood, P.back);
  if (!f) {
    o.on(1, 1, a - 2, d - 2, P.back);
    let s = v | 1;
    for (let u = 1.6; u < a - 2.4;) {
      s = step(s);
      const bw = goods ? 2.5 + ((s >>> 8) & 3) : 1.2 + ((s >>> 8) % 3) * 0.4;
      if (u + bw > a - 1.4) break;
      o.on(u, 2, bw, d - 4 + ((s >>> 14) & 1), pick(P.books, s, 16));
      u += bw + 0.3;
    }
    return;
  }
  const n = 3;
  for (let k = 0; k < n; k++) {
    const yy = f[1] + 0.8 + (k * (f[3] - 1)) / n;
    const hh = (f[3] - 1) / n - 1;
    if (!goods) booksRow(g, f[0] + 0.8, yy, f[2] - 1.6, hh, v + k * 77);
    else for (let u = f[0] + 1.2, s = v + k * 31; u < f[0] + f[2] - 3; s = step(s)) {
      const bw = 2 + ((s >>> 9) % 4);
      if ((s >>> 20) % 6) { g.fillStyle = (s >>> 5) & 1 ? pick(P.books, s, 11) : P.goods; g.fillRect(u, yy + hh * 0.25, bw, hh * 0.75); }
      u += bw + 0.5;
    }
    g.fillStyle = wood; g.fillRect(f[0], yy + hh, f[2], 1);
  }
  g.beginPath(); g.rect(...f); o.line();
}

/** Стол: ножки, столешница и приборы по местам. */
function table(o: Obj, v: number, wood: string, plates: number): void {
  const { g, a, d } = o;
  const { x, y, w, h } = o.i;
  g.fillStyle = side(wood);
  for (const px of [1.5, w - 3.5]) { g.beginPath(); g.rect(x + px, y + h - 7, 2, 7); g.fillStyle = side(wood); g.fill(); o.line(0.8); }
  o.block(0, 0, a, d, 6, 7.4, wood, side(wood), 1);
  for (let k = 0; k < plates; k++) {
    const u = a * ((Math.floor(k / 2) + 0.5) / Math.ceil(plates / 2));
    const t = d < 20 ? d / 2 : k & 1 ? d - 5 : 5;
    o.disc(u, t, 2.2, P.white);
    o.disc(u, t, 1.2, k === (v & 1) ? P.red : P.whiteS, false);
  }
  if (d >= 20) { o.disc(a / 2, d / 2, 2, P.steel); o.disc(a / 2, d / 2, 0.7, P.dark, false); }
}

function chair(o: Obj, c: string): void {
  const { a, d } = o;
  const r = o.i.rot;
  if (r !== 2) o.block(0.8, 0.2, a - 1.6, 1.6, 0, 9.4, shade(c, -0.12));
  o.block(0.8, 1.4, a - 1.6, d - 2, 0, 4.4, c, shade(c, -0.4), 0.8);
  if (r !== 0) o.block(0.8, 0.2, a - 1.6, 1.6, r === 2 ? 0 : 4, 9.4, shade(c, -0.12));
}

/** Спинка стула, кресла или дивана, повёрнутых от нас, — поверх сидящего. */
export function drawBack(g: Ctx, i: Item): void {
  const o = new Obj(g, i);
  if (i.kind === 'chair') o.block(0.8, 0.2, o.a - 1.6, 1.6, 0, 9.4, shade(pick(P.wood, i.v), -0.12));
  else if (i.kind === 'sofa' || i.kind === 'armchair') { const c = pick(P.sofa, i.v); o.block(0.4, 0, o.a - 0.8, 4.4, 0, 7, c, side(c), 1.4); }
}

/** Одеяло кровати поверх спящего: от груди до изножья, приподнято над телом. */
export function drawCover(g: Ctx, i: Item): void {
  const o = new Obj(g, i);
  const c = pick(P.blanket, i.v, 3);
  o.block(0.4, 17, o.a - 0.8, o.d - 18, 1.6, 6.4, c, side(c), 1.6);
  o.on(0.8, 17.4, o.a - 1.6, 2.4, shade(c, 0.35), 1);
  o.on(o.a * 0.3, 21, 0.35, o.d - 24, P.rugLine);
  o.on(o.a * 0.7, 22, 0.35, o.d - 26, P.rugLine);
}

/** Передний борт ванны и вода — поверх купальщика. */
export function drawFront(g: Ctx, i: Item): void {
  g.save();
  g.beginPath(); g.rect(i.x - 2, i.y + i.h / 2 - 5, i.w + 4, i.h / 2 + 8); g.clip();
  drawItem(g, i);
  g.restore();
}

export function drawItem(g: Ctx, i: Item): void {
  const o = new Obj(g, i);
  const v = i.v;
  const wood = pick(P.wood, v);
  const kit = P.kitchen;
  const { a, d } = o;
  const { x, y, w, h, rot } = i;
  switch (i.kind) {
    case 'rug': {
      g.fillStyle = pick(P.rug, v); g.fillRect(x, y, w, h);
      g.fillStyle = P.rugLine;
      for (let k = 1; k < h - 0.5; k += 1.6) { g.fillRect(x - 1.1, y + k, 1.1, 0.5); g.fillRect(x + w, y + k, 1.1, 0.5); }
      g.strokeStyle = P.rugLine; g.lineWidth = 0.7;
      g.strokeRect(x + 1.8, y + 1.8, w - 3.6, h - 3.6);
      if (w > 30 && h > 22) {
        g.lineWidth = 0.45; g.strokeRect(x + 4, y + 4, w - 8, h - 8);
        g.beginPath(); g.moveTo(x + w / 2, y + 7); g.lineTo(x + w - 9, y + h / 2); g.lineTo(x + w / 2, y + h - 7); g.lineTo(x + 9, y + h / 2); g.closePath(); g.stroke();
      }
      return;
    }
    case 'bed': case 'bed2': {
      const bl = pick(P.blanket, v, 3);
      const n = i.kind === 'bed2' ? 2 : 1;
      if (rot === 0) o.block(0, 0, a, 2.4, 0, 8, wood);
      o.block(0, rot === 0 ? 2.4 : 0, a, d - (rot === 0 ? 2.4 : 0), 0, 3, P.woodD, side(wood));
      o.block(0.7, 2.4, a - 1.4, d - 3.4, 3, 4.6, P.sheet, side(P.sheet), 1);
      if (rot !== 0) o.block(0, 0, a, 2.4, 0, 7, wood);
      const pw = (a - 3 - (n - 1)) / n;
      for (let k = 0; k < n; k++) o.block(1.5 + k * (pw + 1), 3.6, pw, 5.6, 4.6, 5.8, P.pillow, P.whiteS, 1.6);
      o.block(0.4, 12, a - 0.8, d - 13, 1.6, 5.6, bl, side(bl), 1);
      o.on(0.7, 12.4, a - 1.4, 3, shade(bl, 0.35));
      o.on(a * 0.3, 17, 0.35, d - 20, P.rugLine); o.on(a * 0.7, 19, 0.35, d - 23, P.rugLine);
      return;
    }
    case 'nightstand': {
      const f = o.block(0, 0, a, d, 0, 5.5, wood);
      g.fillStyle = P.brass; g.fillRect(f[0] + f[2] / 2 - 0.8, f[1] + 2, 1.6, 0.8);
      if (v & 1) { o.disc(a / 2, d / 2, 2.7, P.lamp); o.disc(a / 2, d / 2, 0.8, P.brass, false); } else { o.on(1.5, 2, 4, 3, pick(P.books, v, 4), 0, true); o.disc(a - 2.8, d - 3, 1.3, P.white); }
      return;
    }
    case 'wardrobe': {
      const c = pick(P.wardrobe, v);
      const f = o.tall(shade(c, 0.18), c);
      if (!f) { o.on(a / 2 - 0.2, 0, 0.5, d, shade(c, -0.4)); return; }
      g.beginPath(); g.moveTo(f[0] + f[2] / 2, f[1]); g.lineTo(f[0] + f[2] / 2, f[1] + f[3]); g.moveTo(f[0], f[1] + f[3] - 3.4); g.lineTo(f[0] + f[2], f[1] + f[3] - 3.4);
      for (const k of [0, 1]) g.rect(f[0] + 1.6 + (k * f[2]) / 2, f[1] + 1.6, f[2] / 2 - 3.2, f[3] - 6.6);
      g.lineWidth = P.lw * 0.7; g.strokeStyle = shade(c, -0.45); g.stroke();
      g.fillStyle = P.brass; g.fillRect(f[0] + f[2] / 2 - 1.6, f[1] + f[3] * 0.42, 0.8, 2); g.fillRect(f[0] + f[2] / 2 + 0.8, f[1] + f[3] * 0.42, 0.8, 2);
      return;
    }
    case 'bookshelf': shelves(o, v, false); return;
    case 'rack': shelves(o, v, true); return;
    // Полки лавок — пустые: товар по запасу кладёт shopGoods.ts.
    case 'fx_shelf': case 'fx_fridge': {
      const c = i.kind === 'fx_fridge' ? P.white : P.wood[0];
      const f = o.tall(c, i.kind === 'fx_fridge' ? P.sky : P.back);
      if (!f) { o.on(1, 1, a - 2, d - 2, i.kind === 'fx_fridge' ? P.glass : P.back); return; }
      g.fillStyle = c;
      for (let k = 1; k <= 3; k++) g.fillRect(f[0], f[1] + (k * f[3]) / 3 - 1, f[2], 1);
      for (let u = 0; u <= f[2] + 0.1; u += f[2] / Math.max(1, Math.round(f[2] / 16))) g.fillRect(f[0] + Math.min(u, f[2] - 0.8), f[1], 0.8, f[3]);
      g.beginPath(); g.rect(...f); o.line();
      return;
    }
    case 'dresser': case 'sideboard': {
      const f = o.block(0, 0, a, d, 0, i.kind === 'dresser' ? 7.5 : 9, wood);
      if (rot === 0) {
        g.lineWidth = P.lw * 0.6; g.strokeStyle = shade(wood, -0.45);
        g.beginPath(); g.moveTo(f[0], f[1] + f[3] / 2); g.lineTo(f[0] + f[2], f[1] + f[3] / 2); g.moveTo(f[0] + f[2] / 2, f[1]); g.lineTo(f[0] + f[2] / 2, f[1] + f[3]); g.stroke();
        g.fillStyle = P.brass; for (const k of [0.25, 0.75]) for (const q of [0.2, 0.7]) g.fillRect(f[0] + f[2] * k - 0.9, f[1] + f[3] * q, 1.8, 0.8);
      }
      if (i.kind === 'dresser') { o.on(2, 2, 8, d - 4.4, P.white, 0.5); o.disc(6, d / 2, 1.7, pick(P.blanket, v, 6)); o.on(a - 8, 2.4, 5, 4, P.frame, 0, true); }
      else for (let k = 0; k < 4; k++) { o.disc(4 + k * ((a - 8) / 3), d / 2, 2.1, P.white); o.disc(4 + k * ((a - 8) / 3), d / 2, 1.1, k === (v & 3) ? pick(P.blanket, 3) : P.whiteS, false); }
      return;
    }
    case 'radio': {
      const f = o.block(0, 0, a, d, 0, 8, wood);
      if (rot === 0) {
        g.fillStyle = P.white; g.fillRect(f[0] + 1.4, f[1] + 1.2, f[2] * 0.52, 5);
        g.fillStyle = P.lamp; g.fillRect(f[0] + f[2] * 0.66, f[1] + 1.4, f[2] * 0.26, 1.8);
        g.fillStyle = P.brass; g.beginPath(); g.arc(f[0] + f[2] * 0.72, f[1] + 5.4, 0.8, 0, 7); g.arc(f[0] + f[2] * 0.88, f[1] + 5.4, 0.8, 0, 7); g.fill();
      }
      o.on(2, 1.5, a - 4, d - 4, P.white, 0.4);
      return;
    }
    case 'tv': {
      o.block(0, 0, a, d, 0, 4.6, wood);
      const tw = 17;
      const f = o.block((a - tw) / 2, 1.5, tw, rot === 2 ? 5 : 6.5, 4.6, 14, P.metalD, P.dark, 1);
      if (rot === 0) { g.fillStyle = P.sky; g.beginPath(); g.roundRect(f[0] + 1.4, f[1] + 1.2, tw - 5.6, 6.4, 1.2); g.fill(); g.fillStyle = P.steel; g.fillRect(f[0] + tw - 3.2, f[1] + 1.6, 1.4, 1.4); g.fillRect(f[0] + tw - 3.2, f[1] + 4, 1.4, 1.4); }
      return;
    }
    case 'desk': {
      const f = o.block(0, 0, a, d, 5.6, 7, wood);
      if (rot !== 2) { const fy = y + h - 5.6; g.fillStyle = side(wood); g.fillRect(x + 1, fy, 2, 5.6); g.beginPath(); g.rect(f[0] + f[2] - 8, fy, 7, 5.6); g.fill(); o.line(); g.fillStyle = P.shadow; g.fillRect(x + 3, fy, w - 11, 5.6); }
      o.on(3, 2.5, 6, 7.5, P.paper, 0, true); o.on(8.4, 3.4, 5, 7, P.paper, 0, true); o.on(4, 4.5, 4, 0.5, P.dark); o.on(4, 6, 3, 0.5, P.dark); o.on(a - 11, 6, 5, 4, P.red, 0, true); o.disc(a - 4, 3.6, 2.4, P.lamp);
      return;
    }
    case 'chair': chair(o, wood); return;
    case 'stool': o.block(0, 0, a, d, 0, 5, P.woodD, P.dark, a / 2); o.disc(a / 2, d / 2, a / 2 - 0.8, wood); return;
    case 'table': table(o, v, wood, 4); return;
    case 'table_s': table(o, v, wood, 2); return;
    case 'table_l': table(o, v, wood, 6); return;
    case 'cardtable': {
      table(o, v, wood, 0);
      o.on(2.4, 2.4, a - 4.8, d - 4.8, P.cloth, 1.5, true);
      for (let k = 0; k < 7; k++) o.on(5 + ((v >>> k) % (a - 13)), 5 + ((v >>> (k + 9)) % (d - 14)), 2.6, 3.8, k & 1 ? P.white : P.red, 0.4, true);
      return;
    }
    case 'coffee': o.block(0, 0, a, d, 0, 1, P.woodD); o.block(0, 0, a, d, 3.4, 4.6, wood, side(wood), 1); o.on(4, 3, 6, 5, pick(P.books, v), 0, true); o.disc(a - 7, d / 2, 1.6, P.white); return;
    case 'sofa': case 'armchair': case 'bar_armchair': {
      const c = pick(P.sofa, v);
      const back = 4.4;
      if (rot === 2) o.block(2.6, back, a - 5.2, d - back, 0, 4, shade(c, 0.12), side(c), 1.2);
      else {
        o.block(0.4, 0, a - 0.8, back, 0, 10, c, side(c), 1.4);
        o.block(2.6, back, a - 5.2, d - back, 0, 4.4, shade(c, 0.14), side(c), 1.2);
      }
      const n = i.kind === 'sofa' ? 3 : 1;
      for (let k = 1; k < n; k++) o.on(2.6 + (k * (a - 5.2)) / n, back + 0.6, 0.5, d - back - 1.2, shade(c, -0.4));
      o.block(0, 1.4, 3, d - 1.4, 0, 6.4, c, side(c), 1.2); o.block(a - 3, 1.4, 3, d - 1.4, 0, 6.4, c, side(c), 1.2);
      if (rot === 2) o.block(0.4, 0, a - 0.8, back, 0, 7, c, side(c), 1.4);
      if (n > 1) { o.on(4, back + 0.8, 5, 4.4, pick(P.blanket, v, 5), 1, true); o.on(a - 9.4, back + 0.8, 5, 4.4, pick(P.blanket, v, 9), 1, true); }
      return;
    }
    case 'bench': o.block(1, 1, 2.4, d - 2, 0, 4, P.woodD); o.block(a - 3.4, 1, 2.4, d - 2, 0, 4, P.woodD); o.block(0, 0, a, d, 4, 5.2, wood, side(wood), 0.6); o.on(1, d / 2 - 0.2, a - 2, 0.4, side(wood)); return;
    case 'piano': {
      const f = o.block(0, 0, a, d * 0.6, 0, 12, P.piano, shade(P.piano, -0.2));
      if (rot === 0) { g.fillStyle = P.paper; g.fillRect(f[0] + f[2] / 2 - 5, f[1] + 1.4, 10, 3.6); }
      o.block(0.6, d * 0.55, a - 1.2, d * 0.45, 4.6, 6.2, P.white, shade(P.piano, -0.1));
      for (let u = 2; u < a - 2; u += 2.1) o.on(u, d * 0.55, 0.9, d * 0.24, P.dark);
      return;
    }
    case 'plant': {
      o.block(1.8, 2, a - 3.6, d - 3.6, 0, 4, P.pot, side(P.pot), 2);
      for (let k = 0; k < 9; k++) {
        const ang = (k / 9) * 6.283 + (v & 7);
        const r = 2.4 + (k % 3) * 1.1;
        g.beginPath(); g.ellipse(x + w / 2 + Math.cos(ang) * r, y + h / 2 - 6 + Math.sin(ang) * r * 0.8 - (k % 3), 3, 1.25, ang, 0, 7);
        g.fillStyle = pick(P.leaf, v + k); g.fill(); o.line(0.5);
      }
      return;
    }
    case 'lamp':
      g.fillStyle = P.dark; g.fillRect(x + w / 2 - 0.5, y - 4, 1, h); o.disc(a / 2, d - 1.6, 2, P.dark);
      g.beginPath(); g.moveTo(x + 1.6, y - 8); g.lineTo(x + w - 1.6, y - 8); g.lineTo(x + w + 0.4, y - 2); g.lineTo(x - 0.4, y - 2); g.closePath(); g.fillStyle = P.lamp; g.fill(); o.line();
      return;
    case 'crate': {
      const f = o.block(0, 0, a, d, 0, 8, wood);
      g.strokeStyle = shade(wood, -0.45); g.lineWidth = P.lw * 0.7;
      for (const k of [2.6, 5.3]) { g.beginPath(); g.moveTo(f[0], f[1] + k); g.lineTo(f[0] + f[2], f[1] + k); g.stroke(); }
      for (let k = 1; k < 4; k++) o.on((k * a) / 4, 0, 0.5, d, shade(wood, -0.4));
      return;
    }
    case 'cartons': {
      const c = P.goods;
      o.block(0, 0, a * 0.62, d, 0, 7, c); o.on(a * 0.28, 0, 1.4, d, shade(c, 0.25));
      o.block(a * 0.55, d * 0.25, a * 0.45, d * 0.7, 0, 5, side(c));
      if (v & 1) o.block(1, 1.5, a * 0.42, d * 0.7, 7, 11, shade(c, 0.3));
      return;
    }
    case 'trunk': { const f = o.block(0, 0, a, d, 0, 6, pick(P.wood, v, 2), undefined, 1); o.on(a * 0.22, 0, 1.4, d, P.brass); o.on(a * 0.74, 0, 1.4, d, P.brass); g.fillStyle = P.brass; g.fillRect(f[0] + f[2] / 2 - 1, f[1] + 1, 2, 2); return; }
    case 'safe': {
      const f = o.block(0, 0, a, d, 0, 9, P.metalD, undefined, 1);
      o.on(1.6, 1.6, a - 3.2, d - 3.2, P.metal, 0.8);
      g.fillStyle = P.metal; g.fillRect(f[0] + 1.4, f[1] + 1.6, f[2] - 2.8, f[3] - 3);
      g.beginPath(); g.arc(f[0] + f[2] * 0.62, f[1] + f[3] / 2, 1.5, 0, Math.PI * 2); g.fillStyle = P.brass; g.fill(); o.line(0.6);
      return;
    }
    case 'shoes':
      o.block(0, 0, a, d, 0, 3, wood);
      for (let k = 0; k < Math.floor((a - 3) / 5.6); k++) { const c = P.shoes[(k + v) % P.shoes.length]; o.on(1.5 + k * 5.6, 1.2, 1.7, 3.8, c, 0.8, true); o.on(3.6 + k * 5.6, 1.4, 1.7, 3.8, c, 0.8, true); }
      return;
    case 'coats': {
      if (rot === 0) { g.fillStyle = P.woodD; g.fillRect(x, y - 8.6, w, 1.4); }
      for (let k = 0; k < Math.floor(a / 5); k++) {
        const c = pick(P.coats, v, k * 3);
        if (rot !== 0) { o.block(k * 5, 0.2, 4.4, d, 0, 8, c, side(c), 1); continue; }
        const cx = x + 0.6 + k * 5;
        const low = y + 4 - (k & 1) * 2;
        g.beginPath(); g.moveTo(cx + 1.4, y - 8); g.lineTo(cx + 3.4, y - 8); g.lineTo(cx + 4.8, y - 5.4); g.lineTo(cx + 4.3, low); g.lineTo(cx + 0.4, low); g.lineTo(cx, y - 5.4); g.closePath();
        g.fillStyle = c; g.fill(); o.line(0.8);
        g.beginPath(); g.moveTo(cx + 2.4, y - 7); g.lineTo(cx + 2.4, low - 1); g.lineWidth = 0.35; g.stroke();
      }
      return;
    }
    case 'mail': {
      if (rot !== 0) { o.block(0, 0, a, d, 0, 8, P.metal, P.metalD); return; }
      for (let q = 0; q < 2; q++) for (let k = 0; k < Math.floor(w / 5); k++) {
        g.beginPath(); g.rect(x + k * 5, y - 9 + q * 4.2, 4.6, 3.8); g.fillStyle = (k * 3 + q + v) % 5 ? P.steel : pick(P.blanket, 3); g.fill(); o.line(0.7);
        g.fillStyle = P.dark; g.fillRect(x + k * 5 + 1.2, y - 8.2 + q * 4.2, 2.2, 0.5);
      }
      return;
    }
    case 'fridge': {
      const f = o.tall(P.white, P.white);
      if (!f) return;
      g.strokeStyle = P.whiteS; g.lineWidth = 0.7; g.beginPath(); g.moveTo(f[0], f[1] + f[3] * 0.34); g.lineTo(f[0] + f[2], f[1] + f[3] * 0.34); g.stroke();
      g.fillStyle = P.metalD; g.fillRect(f[0] + 1.6, f[1] + f[3] * 0.42, 0.9, 3.4); g.fillRect(f[0] + 1.6, f[1] + 1.6, 0.9, 2.2);
      g.fillStyle = P.red; g.fillRect(f[0] + f[2] - 4, f[1] + 1.8, 2.2, 0.8);
      return;
    }
    case 'unit': case 'sinkunit': case 'stove': {
      const st = i.kind === 'stove';
      const c = st ? P.white : kit;
      const f = o.block(0, 0, a, d - 0.8, 0, 7.4, st ? P.metalD : P.worktop, c);
      g.lineWidth = P.lw * 0.6; g.strokeStyle = shade(c, -0.4);
      if (rot === 0 && st) { g.fillStyle = P.dark; g.fillRect(f[0] + 2, f[1] + 2.8, f[2] - 4, 3.4); g.fillStyle = P.metalD; for (let k = 0; k < 4; k++) g.fillRect(f[0] + 2.4 + k * 3, f[1] + 1, 1.1, 1.1); }
      else if (rot === 0) for (let k = 0; k < 2; k++) { g.strokeRect(f[0] + 0.9 + (k * a) / 2, f[1] + 1.2, a / 2 - 1.8, f[3] - 2.4); g.fillStyle = P.brass; g.fillRect(f[0] + (k * a) / 2 + a / 2 - 2.6, f[1] + 2.6, 0.8, 1.6); }
      if (st) { for (const [p, q] of [[0.28, 0.3], [0.72, 0.3], [0.28, 0.72], [0.72, 0.72]]) o.disc(a * p, (d - 0.8) * q, 1.9, P.dark, false); o.disc(a * 0.28, (d - 0.8) * 0.3, 2.6, P.steel); o.disc(a * 0.28, (d - 0.8) * 0.3, 0.8, P.dark, false); }
      else if (i.kind === 'sinkunit') { o.on(2.5, 2, 8, d - 5.4, P.steel, 1.2, true); o.on(3.6, 3.1, 5.8, d - 7.6, shade(P.steel, -0.25), 0.8); o.on(6, 0.5, 1, 3, P.metalD); o.disc(a - 3, d * 0.4, 1.8, P.white); o.disc(a - 3, d * 0.4 + 0.6, 1.4, P.whiteS); }
      else if (v & 1) { o.on(2, 2.2, 7, 4.6, wood, 0.8, true); o.disc(4.2, 4.2, 1, P.red, false); o.disc(6.4, 4.9, 0.9, P.leaf[1], false); }
      else { o.disc(4, 4, 1.9, P.brass); o.disc(9, 3.6, 1.5, P.white); o.on(a - 4, 1.6, 2, 5, pick(P.books, v, 7), 0.4, true); }
      return;
    }
    case 'tub': o.block(0, 0, a, d, 0, 6, P.white, P.whiteS, 3); o.on(2, 2, a - 4, d - 4, P.water, 2.6, true); o.on(4, 3, a * 0.35, 0.8, P.white); o.on(a - 4, d / 2 - 1, 2.8, 2, P.steel, 0, true); return;
    case 'shower': {
      o.block(0, 0, a, d, 0, 1.6, P.white, P.whiteS, 1); o.on(2, 2, a - 4, d - 4, P.water, 1); o.disc(a / 2, d / 2, 1, P.metalD, false);
      const [cx, cy] = [x + w / 2, y];
      g.fillStyle = P.metalD; g.fillRect(cx - 0.4, cy - 9, 0.8, 8); g.beginPath(); g.ellipse(cx, cy - 8.4, 2.6, 1, 0, 0, 7); g.fillStyle = P.steel; g.fill(); o.line(0.7);
      // Стеклянная шторка спереди и сбоку.
      g.fillStyle = P.glass; g.globalAlpha = 0.45; g.beginPath(); g.rect(x + 0.4, y + h - 13, w - 0.8, 12.6); g.fill(); g.globalAlpha = 1; o.line();
      g.fillStyle = P.white; g.fillRect(x + 3, y + h - 11, 0.8, 8);
      return;
    }
    case 'toilet': o.block(0.6, 0, a - 1.2, 3.6, 0, 9, P.white, P.whiteS, 0.6); o.block(0.9, 3.8, a - 1.8, d - 4.4, 0, 4.2, P.white, P.whiteS, 3); o.on(2.2, 5.4, a - 4.4, d - 7.6, P.water, 2, true); return;
    case 'sink': { g.fillStyle = P.whiteS; const [cx, cy, cw] = o.world(a / 2 - 1.2, d / 2 - 1, 2.4, 2); g.fillRect(cx, cy, cw, rot === 2 ? 2 : 6); o.block(0, 0, a, d, 5, 8, P.white, P.whiteS, 1.8); o.on(1.8, 2.2, a - 3.6, d - 3.6, P.water, 1.6, true); o.on(a / 2 - 0.5, 0.6, 1, 2.6, P.metalD); return; }
    case 'washer': { const f = o.block(0, 0, a, d, 0, 8, P.white, P.whiteS); if (rot === 0) { g.beginPath(); g.arc(f[0] + f[2] / 2, f[1] + 4.4, 2.8, 0, 7); g.fillStyle = P.glass; g.fill(); o.line(); } o.on(1.6, 1.6, a - 3.2, 2, P.whiteS); o.on(2, 5, 6, 4, pick(P.blanket, v), 0.6, true); return; }
    case 'ironstove':
      o.block(0, 1, a, d - 1, 0, 8, P.metalD, P.dark, 1);
      if (rot !== 2) { g.fillStyle = P.metal; g.fillRect(x + w / 2 - 2.4, y + h - 5.4, 4.8, 2.8); g.fillStyle = P.dark; for (const k of [-1, 0.6]) g.fillRect(x + w / 2 + k, y + h - 5.4, 0.7, 2.8); }
      o.disc(a / 2, d / 2, 2.4, P.dark); o.disc(a / 2, d / 2 + 0.4, 2.2, P.steel);
      return;
    case 'basin': o.block(0, 0, a, d, 0, 3, P.steel, P.metal, a / 2); o.disc(a / 2, d / 2, a / 2 - 1.2, P.water, false); o.on(3, 3, 4, 3, P.white, 1, true); return;
    case 'bike': {
      const [cx, cy] = [x + w / 2, y + h / 2 - 3];
      if (rot !== 0) {
        const bar = (u: number, t: number, du: number, dt: number, c: string) => { g.fillStyle = c; g.beginPath(); if (rot === 2) g.roundRect(cx - 13 + u, cy + 3 - dt / 2 + t, du, dt, 0.7); else g.roundRect(cx - dt / 2 + t, cy - 13 + u, dt, du, 0.7); g.fill(); o.line(0.6); };
        bar(0, 0, 9.5, 1.5, P.dark); bar(16.5, 0, 9.5, 1.5, P.dark); bar(6, 0, 14, 1.3, P.red); bar(18, 0, 1.4, 9, P.steel); bar(6.5, 0, 5, 2.6, P.woodD);
        return;
      }
      g.save(); g.translate(cx, cy);
      g.lineWidth = 0.8; g.strokeStyle = P.dark; for (const k of [-7, 7]) { g.beginPath(); g.arc(k, 1, 4.6, 0, 7); g.stroke(); }
      g.strokeStyle = P.red; g.lineWidth = 1; g.beginPath(); g.moveTo(-7, 1); g.lineTo(-3, -3); g.lineTo(4.5, -3); g.lineTo(0, 1); g.lineTo(-3, -3); g.moveTo(0, 1); g.lineTo(-7, 1); g.moveTo(4.5, -4.6); g.lineTo(7, 1); g.stroke();
      g.strokeStyle = P.dark; g.beginPath(); g.moveTo(3, -5.4); g.lineTo(6, -5); g.moveTo(-4.5, -4.4); g.lineTo(-1.8, -4.4); g.stroke(); g.restore();
      return;
    }
    case 'fx_bar': case 'fx_counter': case 'fx_case': {
      const c = P.kitchen;
      const f = o.block(0, 0, a, d, 0, 8, P.worktop, c);
      g.strokeStyle = shade(c, -0.3); g.lineWidth = P.lw * 0.7;
      for (let u = f[0] + 2; u + 11 < f[0] + f[2]; u += 13) g.strokeRect(u, f[1] + 1.6, 11, f[3] - 3.2);
      if (i.kind === 'fx_case') { o.on(1.5, 1.5, a - 3, d - 3, P.glass, 0, true); return; }
      if (i.kind === 'fx_bar') { const z = o.world(5, 1.6, 12, 7); g.fillStyle = P.steel; g.beginPath(); g.rect(z[0], z[1] - 14, z[2], z[3] + 6); g.fill(); o.line(); g.fillStyle = P.dark; g.fillRect(z[0] + 1.4, z[1] - 8, z[2] - 2.8, 4); g.fillStyle = P.red; g.fillRect(z[0] + 1.6, z[1] - 12.4, 2, 1.4); }
      for (let k = 0; k < 6 && 22 + k * 4 < a; k++) o.disc(22 + k * 4, 4.4, 1.4, P.white);
      return;
    }
    case 'register': o.block(0, 0, a, d, 8, 13, P.metalD, P.dark, 0.6); o.on(1.2, d * 0.5, a - 2.4, d * 0.35, P.whiteS); return;
    case 'fx_gondola': { const f = o.block(0, 0, a, d, 0, 9, P.metal, P.back); g.fillStyle = P.metal; g.fillRect(f[0], f[1] + f[3] / 2 - 0.5, f[2], 1); o.on(0.8, d / 2 - 0.4, a - 1.6, 0.8, P.metalD); return; }
    case 'fx_rail': o.block(1, d / 2 - 0.6, 1.2, 1.2, 0, 10, P.metalD); o.block(a - 2.2, d / 2 - 0.6, 1.2, 1.2, 0, 10, P.metalD); o.block(0.5, d / 2 - 0.6, a - 1, 1.2, 9, 10, P.metal); return;
    case 'fx_booth': { const c = pick(P.sofa, v); const f = o.tall(shade(c, 0.2), c); if (f) { g.fillStyle = P.shadow; for (let u = 1.6; u < f[2]; u += 2.6) g.fillRect(f[0] + u, f[1], 0.8, f[3]); } return; }
    case 'fx_mirror': { const f = o.tall(P.frame, P.frame); if (f) { g.fillStyle = P.sky; g.fillRect(f[0] + 1.4, f[1] + 1.2, f[2] - 2.8, f[3] - 3); g.fillStyle = P.white; g.beginPath(); g.moveTo(f[0] + 3, f[1] + f[3] - 4); g.lineTo(f[0] + 7, f[1] + 2); g.lineTo(f[0] + 9, f[1] + 2); g.lineTo(f[0] + 5, f[1] + f[3] - 4); g.fill(); } return; }
    case 'fx_pegboard': { const f = o.tall(P.frame, P.goods); if (f) { g.fillStyle = P.metalD; for (let u = 3; u < f[2] - 3; u += 5) { g.fillRect(f[0] + u, f[1] + 2, 1, 6); g.fillRect(f[0] + u - 1, f[1] + 2, 3, 1.6); } } return; }
    case 'fx_stand': { const f = o.block(0, 0, a, d, 0, 8, wood); for (let k = 0; k < 2; k++) for (let u = 1.4; u < f[2] - 4; u += 5) { g.fillStyle = P.paper; g.fillRect(f[0] + u, f[1] + 0.8 + k * 3.6, 4, 2.8); g.fillStyle = P.dark; g.fillRect(f[0] + u + 0.5, f[1] + 1.3 + k * 3.6, 3, 0.5); } for (let u = 1.5; u < a - 4; u += 5) o.on(u, 2, 4, d - 4, P.paper, 0, true); return; }
    case 'fx_table': { const s = Math.min(a, d) - 1; const r = new Obj(g, { ...i, x: x + (w - s) / 2, y: y + (h - s) / 2, w: s, h: s, rot: 0 }); r.block(0, 0, s, s, 5.6, 7, wood, side(wood), s / 2); r.disc(s * 0.4, s * 0.4, 1.6, P.white); return; }
    default: if (!drawBar(o) && !drawPublic(o)) o.block(0, 0, a, d, 0, 6, wood);
  }
}

/** Вещь на стене: q.y — низ стены (пол), вся стена высотой face px. */
export function drawHung(g: Ctx, q: Hung): void {
  const x = q.x - q.w / 2;
  const t = q.y - INTERIOR.face;
  const L = () => { g.lineWidth = P.lw * 0.8; g.strokeStyle = P.line; g.stroke(); };
  const box = (bx: number, by: number, w: number, h: number, c: string) => { g.beginPath(); g.rect(bx, by, w, h); g.fillStyle = c; g.fill(); L(); };
  switch (q.kind) {
    case 'cabinet': {
      const c = P.kitchen;
      box(x + 0.3, t - 1.6, q.w - 0.6, 5, shade(c, 0.1));
      g.lineWidth = P.lw * 0.6; g.strokeStyle = shade(c, -0.4);
      g.beginPath(); g.moveTo(q.x, t - 1.4); g.lineTo(q.x, t + 3.2); g.stroke();
      g.fillStyle = P.brass; for (const k of [0.25, 0.75]) g.fillRect(x + q.w * k - 0.4, t + 2.2, 0.8, 0.8);
      break;
    }
    case 'hood': g.beginPath(); g.moveTo(x + 4, t - 1.6); g.lineTo(x + q.w - 4, t - 1.6); g.lineTo(x + q.w - 1, t + 2.6); g.lineTo(x + 1, t + 2.6); g.closePath(); g.fillStyle = P.steel; g.fill(); L(); break;
    case 'mirror': box(x, t + 0.6, q.w, 6.4, P.frame); g.fillStyle = P.sky; g.fillRect(x + 0.9, t + 1.5, q.w - 1.8, 4.6); g.fillStyle = P.white; g.fillRect(x + 1.6, t + 2, 0.8, 3); break;
    case 'clock': g.beginPath(); g.arc(q.x, t + 3.6, 2.9, 0, 7); g.fillStyle = P.white; g.fill(); L(); g.lineWidth = 0.5; g.beginPath(); g.moveTo(q.x, t + 1.8); g.lineTo(q.x, t + 3.6); g.lineTo(q.x + 1.4, t + 4.2); g.stroke(); break;
    case 'keys': box(x, t + 2, q.w, 1.3, P.woodD); g.fillStyle = P.brass; for (let k = 0; k < 3; k++) g.fillRect(x + 1.2 + k * 2.2, t + 3.3, 0.7, 2.4); break;
    case 'meters': for (let k = 0; k < 2; k++) { box(x + k * 6, t + 1, 5, 5.4, P.metalD); g.fillStyle = P.white; g.fillRect(x + k * 6 + 1, t + 2, 3, 1.5); g.fillStyle = P.red; g.fillRect(x + k * 6 + 1, t + 4.4, 1, 1); } break;
    case 'phone': box(x + 0.4, t + 1, 4.2, 5.6, P.dark); g.beginPath(); g.arc(q.x, t + 4.2, 1.2, 0, 7); g.fillStyle = P.white; g.fill(); break;
    case 'notice': box(x, t + 1, q.w, 5.6, P.paper); g.fillStyle = P.dark; for (let k = 0; k < 4; k++) g.fillRect(x + 1, t + 2 + k * 1.1, q.w - 2 - (k & 1) * 1.6, 0.4); break;
    case 'poster': box(x, t + 0.2, q.w, 8, P.red); g.fillStyle = P.paper; g.beginPath(); g.moveTo(q.x, t + 1.2); g.lineTo(q.x + 2, t + 4.6); g.lineTo(q.x - 2, t + 4.6); g.fill(); g.fillRect(x + 1, t + 5.6, q.w - 2, 0.8); g.fillRect(x + 1.6, t + 6.9, q.w - 3.2, 0.5); break;
    case 'spoons': g.fillStyle = P.woodD; g.fillRect(x, t + 1.2, q.w, 0.9); g.fillStyle = P.metal; for (let k = 0; k < 4; k++) { g.fillRect(x + 1 + k * 2.4, t + 2, 0.6, 3); g.beginPath(); g.arc(x + 1.3 + k * 2.4, t + 5.4, 1, 0, 7); g.fill(); } break;
    case 'shelf': box(x, t + 4.6, q.w, 1, P.woodD); for (let k = 0; k < 4; k++) box(x + 0.8 + k * 3, t + 2 + (k & 1) * 0.6, 2, 2.6 - (k & 1) * 0.6, pick(P.books, q.v, k * 4)); break;
    case 'towel': g.fillStyle = P.steel; g.fillRect(x, t + 1.6, q.w, 0.7); box(x + 0.8, t + 1.8, 4, 5.4, pick(P.blanket, q.v)); break;
    case 'picture': case 'picture2': { const h = q.kind === 'picture' ? 6.4 : 5.4; box(x, t + 0.8, q.w, h, P.frame); g.fillStyle = P.sky; g.fillRect(x + 0.9, t + 1.7, q.w - 1.8, h - 1.8); g.fillStyle = P.steel; g.beginPath(); g.moveTo(x + 0.9, t + h - 0.1); g.lineTo(x + q.w * 0.4, t + h * 0.5); g.lineTo(x + q.w * 0.62, t + h * 0.75); g.lineTo(x + q.w - 0.9, t + h * 0.55); g.lineTo(x + q.w - 0.9, t + h - 0.1); g.fill(); break; }
    case 'carpet': {
      // Ковёр на стене: поле, кайма, ромбы и бахрома.
      const c = pick(P.rug, q.v);
      box(x, t - 0.6, q.w, 7.6, c);
      g.strokeStyle = P.rugLine; g.lineWidth = 0.55; g.strokeRect(x + 1.2, t + 0.6, q.w - 2.4, 5.2);
      g.beginPath(); for (let u = x + 5; u < x + q.w - 3; u += 5) { g.moveTo(u, t + 1.4); g.lineTo(u + 1.8, t + 3.2); g.lineTo(u, t + 5); g.lineTo(u - 1.8, t + 3.2); g.closePath(); } g.fillStyle = P.rugLine; g.fill();
      g.fillStyle = P.rugLine; for (let u = x + 0.6; u < x + q.w; u += 1.3) g.fillRect(u, t + 7, 0.5, 1);
      break;
    }
    case 'neon': {
      // Вывеска-трубка на щите: горит всегда, ореол — на кирпиче.
      box(x, t + 0.4, q.w, 7, P.back);
      g.fillStyle = 'rgba(255,90,70,0.22)'; g.fillRect(x - 2, t - 1, q.w + 4, 10);
      drawPixelText(g, TAVERN.name.replace(/^[^«]*«|»$/g, '').toUpperCase(), q.x, t + 3.9, 0.8, '#ff8a68');
      break;
    }
    case 'darts': {
      box(q.x - 4.4, t - 0.4, 8.8, 8.8, P.woodD);
      for (const [r, c] of [[3.9, P.dark], [3.1, P.paper], [2.3, P.red], [1.5, P.paper], [0.7, P.red]] as const) { g.beginPath(); g.arc(q.x, t + 4, r, 0, 7); g.fillStyle = c; g.fill(); }
      g.fillStyle = P.brass; g.fillRect(q.x + 0.9, t + 2.6, 2.6, 0.5); g.fillRect(q.x - 2, t + 4.8, 2.4, 0.5);
      break;
    }
    case 'trophy': {
      // Кабанья голова на щите.
      g.beginPath(); g.moveTo(x, t + 0.4); g.lineTo(x + q.w, t + 0.4); g.lineTo(x + q.w - 1, t + 5.6); g.lineTo(q.x, t + 8.6); g.lineTo(x + 1, t + 5.6); g.closePath(); g.fillStyle = P.wood[2]; g.fill(); L();
      g.fillStyle = '#4c3a2e'; g.beginPath(); g.ellipse(q.x, t + 3.6, 3, 2.9, 0, 0, 7); g.fill(); g.fillRect(q.x - 3.1, t - 0.4, 1.5, 2.2); g.fillRect(q.x + 1.6, t - 0.4, 1.5, 2.2);
      g.fillStyle = '#6d5343'; g.beginPath(); g.ellipse(q.x, t + 5.4, 1.7, 1.3, 0, 0, 7); g.fill(); g.fillStyle = P.paper; g.fillRect(q.x - 2.3, t + 4.6, 0.7, 1.7); g.fillRect(q.x + 1.6, t + 4.6, 0.7, 1.7); g.fillStyle = P.line; g.fillRect(q.x - 1.6, t + 2.6, 0.7, 0.7); g.fillRect(q.x + 0.9, t + 2.6, 0.7, 0.7);
      break;
    }
    case 'bulbs': {
      // Гирлянда лампочек под потолком.
      g.lineWidth = 0.4; g.strokeStyle = P.line; g.beginPath(); g.moveTo(x, t - 0.4);
      for (let u = 0; u < q.w; u += 14) g.quadraticCurveTo(x + u + 7, t + 3.2, x + Math.min(q.w, u + 14), t - 0.4);
      g.stroke();
      for (let u = 2; u < q.w - 1; u += 3.4) { const s = ((u % 14) / 14) * 2 - 1; const by = t + 1.6 - s * s * 1.8; g.fillStyle = 'rgba(255,208,132,0.28)'; g.fillRect(x + u - 1.4, by - 0.8, 3, 3); g.fillStyle = P.lamp; g.fillRect(x + u - 0.5, by, 1.1, 1.3); }
      break;
    }
    case 'lampwall': g.beginPath(); g.moveTo(q.x - 1.2, t + 1.4); g.lineTo(q.x + 1.2, t + 1.4); g.lineTo(q.x + 2.2, t + 4.4); g.lineTo(q.x - 2.2, t + 4.4); g.closePath(); g.fillStyle = P.lamp; g.fill(); L(); break;
    case 'menu': box(x, t + 0.4, q.w, 7, P.dark); g.fillStyle = P.paper; for (let k = 0; k < 4; k++) { g.fillRect(x + 1.4, t + 1.6 + k * 1.4, q.w * 0.45, 0.5); g.fillRect(x + q.w * 0.72, t + 1.6 + k * 1.4, 2.4, 0.5); } break;
  }
}
