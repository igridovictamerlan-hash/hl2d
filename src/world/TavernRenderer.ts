/** Описание — docs/tavern.md («Вид»). */
import type { View } from '../core/Camera';
import { hash2 } from '../core/rng';
import { TAVERN, TAVERN_LOOK as K } from '../config/tavern';
import type { BarFixture, BarMark, BarSeat, Tavern } from '../systems/Tavern';
import { BakeCache } from './bake';
import { JOB_LOOK as J } from '../config/tavernJobs';
import { lineOfSight } from './visibility';
import type { GameMap } from './GameMap';
import type { Character } from '../entities/Character';
import { plateClear } from '../entities/NamePlates';
import type { HiredHands } from '../systems/HiredHands';
import type { TavernJobs } from '../systems/TavernJobs';
import type { Furnish } from '../systems/Furnishings';
import { RENOVATE, RENOVATIONS } from '../config/renovations';
import { tableRadius } from './barPlace';
import { PoolTable } from './PoolTable';
import { firebox } from './interior/barItems';
import { drawItem } from './interior/furniture';
import { TS, type Item } from './interior/model';
import { dip } from './interior/paint';
import { placeOf, type Side } from './interior/place';

type Ctx = CanvasRenderingContext2D;
const TAU = Math.PI * 2;

/** Доля 0..1 по номеру вещи: у каждой бутылки и кружки — своё место и цвет. */
const part = (a: number, b: number): number => hash2(a, b, 0x7a51) / 4294967296;

/**
 * Обстановка бара «Перекат»: стойка с кранами и кружками, полка с бутылками, столы (карточный — с сукном, для важных — со
 * скатертью и свечой, бочка для армрестлинга), табуреты и стулья (стоят и валяются), пианино, ковёр, лужи и осколки; поверх
 * людей — летящие бутылки и полоса армрестлинга. Неподвижное запечено в один холст (BakeCache).
 */
export class TavernRenderer {
  private readonly bake = new BakeCache<Tavern>();
  /** Стул макета по виду и стороне спинки — готовой картинкой, в масштабе chairScale. */
  private readonly chairs = new Map<string, HTMLCanvasElement>();
  private chairScale = 0;
  private pool: PoolTable | null = null;
  private clackAt = 0;

  /**
   * Пол и мебель — под людьми. hidden — крыша бара на месте (не рисуем). model — зал уже нарисован макетом (world/interior/barFurniture.ts):
   * здесь только то, что живёт, — стулья, лужи, кружки, карты, шары; hearths — его камины.
   */
  drawGround(ctx: Ctx, v: View, t: Tavern, now: number, hidden: boolean, model = false, hearths: readonly Furnish[] = []): void {
    if (!t.present || hidden) return;
    const h = t.hall;
    const s = v.scale;
    if ((h.x + h.w - v.left) * s < 0 || (h.y + h.h - v.top) * s < 0 || (h.x - v.left) * s > v.width || (h.y - v.top) * s > v.height) return;
    if (!model) this.bake.draw(ctx, v, t, { x0: h.x - 8, y0: h.y - 14, x1: h.x + h.w + 8, y1: h.y + h.h + 8 }, 0, (g, w) => this.still(g, w, t));
    const px = (x: number) => (x - v.left) * s;
    const py = (y: number) => (y - v.top) * s;
    for (const m of t.marks) this.mark(ctx, m, px(m.x), py(m.y), s, now);
    for (const f of hearths) if (f.on && f.kind === 'fireplace') this.fire(ctx, f, t, v, now);
    for (const q of t.seats) {
      if (q.kind === 'pool') continue;
      if (model && !q.fallen) this.seat(ctx, q, px(q.x), py(q.y), s);
      else this.chair(ctx, q, px(q.x), py(q.y), s);
    }
    // Свечи и кружки на столах живут: пламя дрожит, кружка — пока за столом сидят.
    t.fixtures.forEach((_, i) => this.top(ctx, v, t, i, now, model));
  }

  /** Живое на столе номер i. */
  top(ctx: Ctx, v: View, t: Tavern, i: number, now: number, model: boolean): void {
    const f = t.fixtures[i];
    if (f.kind === 'counter' || f.kind === 'shelf' || f.kind === 'piano') return;
    const [x, y] = [(f.cx - v.left) * v.scale, (f.cy - v.top - (model ? K.lift[f.kind] ?? 0 : 0)) * v.scale];
    if (f.kind === 'pool') this.balls(ctx, f, i, t, x, y, v.scale, now);
    else this.tableTop(ctx, f, i, t, x, y, v.scale, now);
  }

  /** Табурет, стул или кресло за столом — той же мебелью, что в домах: спинка — со стороны, обратной столу. */
  private seat(ctx: Ctx, q: BarSeat, x: number, y: number, s: number): void {
    const [dx, dy] = [q.look.x - q.x, q.look.y - q.y];
    const rot: Side = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 3 : 1) : dy > 0 ? 0 : 2;
    const k = Math.max(2, Math.min(4, Math.ceil(s - 0.05)));
    if (k !== this.chairScale) { this.chairs.clear(); this.chairScale = k; }
    const [kind, size] = q.kind === 'stool' ? ['stool', 9] : q.kind === 'vip' ? ['bar_armchair', 15] : ['chair', 11];
    const key = `${kind}${rot}`;
    let c = this.chairs.get(key);
    if (!c) {
      c = document.createElement('canvas');
      c.width = c.height = 32 * k;
      const g = c.getContext('2d')!;
      g.setTransform(k, 0, 0, k, 16 * k, 18 * k);
      dip(RENOVATIONS[RENOVATE.bar].palette);
      const i: Item = { kind, x: -size / 2, y: -size / 2, w: size, h: size, rot, v: 0, poi: -1 };
      g.fillStyle = 'rgba(20,10,4,0.3)';
      g.beginPath(); g.ellipse(1.4, size * 0.36, size * 0.6, size * 0.34, 0, 0, TAU); g.fill();
      drawItem(g, i);
      this.chairs.set(key, c);
    }
    ctx.drawImage(c, x - 16 * s, y + ((rot === 2 ? 1 : 4) - 18) * s, 32 * s, 32 * s);
  }

  /** Огонь в камине: языки качаются, искры летят в трубу, на плите перед ним — отсвет. */
  private fire(g: Ctx, o: Furnish, t: Tavern, v: View, now: number): void {
    const h = t.hall;
    const wall = (x: number, y: number) => x * TS < h.x || y * TS < h.y || (x + 1) * TS > h.x + h.w || (y + 1) * TS > h.y + h.h;
    const i = placeOf({ x: o.x, y: o.y, w: o.w, h: o.h, face: o.face, sub: o.kind }, wall);
    const f = firebox(i);
    g.save();
    g.setTransform(v.scale, 0, 0, v.scale, (f.x - v.left) * v.scale, (f.y - v.top) * v.scale);
    for (let n = 0; n < 3; n++) {
      g.fillStyle = K.fire[n];
      const wide = f.w * (1 - n * 0.24);
      const tongues = i.rot === 0 ? 4 : 2;
      for (let k = 0; k < tongues; k++) {
        const u = ((k + 0.5) / tongues - 0.5) * wide;
        const up = f.h * (0.95 - n * 0.27) * (0.62 + 0.38 * Math.sin(now * (7 + k * 1.7) + k * 2.1 + n) * Math.sin(now * 4.3 + k));
        const r = wide / tongues * 0.62;
        g.beginPath();
        g.moveTo(u - r, 0);
        g.quadraticCurveTo(u - r * 0.9, -up * 0.5, u + Math.sin(now * 5 + k * 3) * 1.1, -up);
        g.quadraticCurveTo(u + r * 0.9, -up * 0.5, u + r, 0);
        g.fill();
      }
    }
    g.fillStyle = K.fire[3];
    for (let k = 0; k < 3; k++) {
      const p = (now * 0.6 + k * 0.37) % 1;
      g.globalAlpha = 1 - p;
      g.fillRect(Math.sin(now * 2 + k * 9) * f.w * 0.3, -p * f.h * 1.2, 0.6, 0.6);
    }
    g.restore();
  }

  /** Бильярд: шары на сукне и кий того, кто целится. */
  private balls(g: Ctx, f: BarFixture, id: number, t: Tavern, x: number, y: number, s: number, now: number): void {
    const across = f.w >= f.h;
    const [a, d] = across ? [f.w - 2, f.h - 2] : [f.h - 2, f.w - 2];
    const P = (this.pool ??= new PoolTable(a, d));
    // Макет: торец 0 — слева, а у стола, стоящего поперёк, — снизу.
    const ends = t.seats.filter((q) => q.fix === id).sort((p, q) => (across ? p.x - q.x : q.y - p.y));
    const there = (q: BarSeat | undefined) => !!q?.taken && Math.hypot(q.taken.x - q.x, q.taken.y - q.y) < 16;
    P.update(now, [there(ends[0]), there(ends[1])]);
    if (P.clack > 0.12 && now > this.clackAt) {
      this.clackAt = now + 0.09;
      t.sound('ball', { x: f.cx, y: f.cy }, 0.15 + P.clack * 0.35);
    }
    P.clack = 0;
    const at = (u: number, w: number): [number, number] => (across ? [u - a / 2, w - d / 2] : [w - d / 2, a / 2 - u]);
    g.save();
    g.translate(x, y);
    g.scale(s, s);
    const R = K.pool.ball;
    for (const b of P.balls) {
      if (b.in) continue;
      const [bx, by] = at(b.x, b.y);
      g.fillStyle = 'rgba(0,0,0,0.35)';
      g.beginPath(); g.arc(bx + 0.5, by + 0.5, R, 0, TAU); g.fill();
      g.fillStyle = K.pool.colors[b.c];
      g.beginPath(); g.arc(bx, by, R, 0, TAU); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.7)';
      g.fillRect(bx - 0.6, by - 0.7, 0.5, 0.5);
    }
    const A = P.aim;
    if (A) {
      const cue = P.balls[0];
      const [cx, cy] = at(cue.x, cue.y);
      const [ex, ey] = at(cue.x + A.x, cue.y + A.y);
      const [ux, uy] = [ex - cx, ey - cy];
      // Примеряется, потом отводит и бьёт.
      const back = 3 + (A.left > 0.25 ? 1.6 + Math.sin(A.left * 14) * 1.6 : A.left * 14);
      g.lineCap = 'round';
      for (const [from, len, w, c] of [[back, K.pool.cue, 1.3, K.outline], [back, K.pool.cue, 0.8, '#d9b377'], [back + K.pool.cue * 0.6, K.pool.cue * 0.4, 1, '#4a2614']] as const) {
        g.strokeStyle = c;
        g.lineWidth = w;
        g.beginPath(); g.moveTo(cx - ux * from, cy - uy * from); g.lineTo(cx - ux * (from + len), cy - uy * (from + len)); g.stroke();
      }
    }
    g.restore();
  }

  // ───────────────────────────── неподвижное ─────────────────────────────

  private still(g: Ctx, v: View, t: Tavern): void {
    const s = v.scale;
    g.save();
    g.setTransform(s, 0, 0, s, -v.left * s, -v.top * s);
    const vip = t.fixtures.find((f) => f.kind === 'vip');
    if (vip) this.rug(g, vip.cx, vip.cy, 62, 46);
    const door = t.spots.door;
    if (door) {
      // Половик у входа.
      g.fillStyle = '#3d3226';
      g.fillRect(door.x - 13, door.y - 9, 26, 18);
      g.strokeStyle = '#57483a';
      g.lineWidth = 1;
      g.strokeRect(door.x - 11.5, door.y - 7.5, 23, 15);
    }
    t.fixtures.forEach((f, i) => {
      if (f.kind === 'shelf') this.shelf(g, f, i);
    });
    t.fixtures.forEach((f, i) => {
      if (f.kind === 'counter') this.counter(g, f, i);
      else if (f.kind === 'piano') this.piano(g, f);
      else if (f.kind !== 'shelf') this.table(g, f);
    });
    g.restore();
  }

  private box(g: Ctx, x: number, y: number, w: number, h: number, fill: string, r = 1.5): void {
    g.beginPath();
    g.roundRect(x, y, w, h, r);
    g.fillStyle = fill;
    g.fill();
    g.lineWidth = 1;
    g.strokeStyle = K.outline;
    g.stroke();
  }

  private rug(g: Ctx, x: number, y: number, w: number, h: number): void {
    g.fillStyle = K.rug;
    g.fillRect(x - w / 2, y - h / 2, w, h);
    g.strokeStyle = K.rugTrim;
    g.lineWidth = 1.2;
    g.strokeRect(x - w / 2 + 3, y - h / 2 + 3, w - 6, h - 6);
    g.lineWidth = 0.7;
    g.strokeRect(x - w / 2 + 6, y - h / 2 + 6, w - 12, h - 12);
  }

  /** Полка с бутылками на задней стене: ряды стекла вдоль неё. */
  private shelf(g: Ctx, f: BarFixture, id: number): void {
    const across = f.w >= f.h;
    const len = across ? f.w : f.h;
    // Прижата к стене за барменом — со стороны, обратной залу.
    const depth = 8;
    g.save();
    if (across) g.translate(f.x, f.face.y > 0 ? f.y - 3 : f.y + f.h - depth + 3);
    else {
      g.translate(f.face.x > 0 ? f.x - 3 + depth : f.x + f.w + 3, f.y);
      g.rotate(Math.PI / 2);
    }
    this.box(g, 0, 0, len, depth, K.woodDark, 1);
    g.fillStyle = K.woodLight;
    g.fillRect(1, depth - 2, len - 2, 1.4);
    for (let x = 3, k = 0; x < len - 3; k++) {
      const r = part(id, k);
      const w = 2 + (k % 3) * 0.5;
      const tall = 4.2 + r * 2.4;
      g.fillStyle = K.bottles[Math.floor(part(k, 5) * K.bottles.length)];
      g.fillRect(x, depth - 2 - tall, w, tall);
      g.fillRect(x + w / 2 - 0.4, depth - 3.4 - tall, 0.8, 1.6);
      g.fillStyle = 'rgba(255,255,255,0.35)';
      g.fillRect(x + 0.3, depth - 2 - tall + 0.6, 0.5, tall - 1.4);
      x += w + (r < 0.16 ? 4.5 : 0.9);
    }
    g.restore();
  }

  /** Стойка: столешница с латунной кромкой, краны, кружки, тряпка, касса. */
  private counter(g: Ctx, f: BarFixture, id: number): void {
    const { x, y, w, h } = f;
    this.box(g, x + 0.5, y + 0.5, w - 1, h - 1, K.woodDark, 2);
    const fx = f.face.x;
    const fy = f.face.y;
    // Столешница сдвинута к залу, со стороны бармена видна тумба.
    this.box(g, x + 1.5 + (fx > 0 ? 2 : 0), y + 1.5 + (fy > 0 ? 2 : 0), w - 3 - Math.abs(fx) * 2, h - 3 - Math.abs(fy) * 2, K.top, 1.5);
    g.fillStyle = K.brass;
    if (fy) g.fillRect(x + 2, fy > 0 ? y + h - 2.4 : y + 1.2, w - 4, 1.2);
    else g.fillRect(fx > 0 ? x + w - 2.4 : x + 1.2, y + 2, 1.2, h - 4);
    g.fillStyle = 'rgba(255,225,170,0.14)';
    if (fy) g.fillRect(x + 4, y + h / 2 - 2.5, w - 8, 1.2);
    else g.fillRect(x + w / 2 - 2.5, y + 4, 1.2, h - 8);
    const across = w >= h;
    const len = across ? w : h;
    const at = (u: number, side: number): [number, number] => (across ? [x + u, y + h / 2 + side * (fy || 1)] : [x + w / 2 + side * (fx || 1), y + u]);
    // Краны посередине.
    for (const k of [-7, 0, 7]) {
      const [cx, cy] = at(len / 2 + k, -2);
      g.fillStyle = K.brass;
      g.fillRect(cx - 1, cy - 4, 2, 6);
      g.beginPath();
      g.arc(cx, cy - 4.4, 1.6, 0, TAU);
      g.fillStyle = ['#b03a2c', '#e0c060', '#3a6a9a'][(k + 7) / 7];
      g.fill();
      g.lineWidth = 0.6;
      g.strokeStyle = K.outline;
      g.stroke();
    }
    for (let u = 9, k = 0; u < len - 8; u += 11 + part(id, k) * 9, k++) {
      if (Math.abs(u - len / 2) < 13) continue;
      const [cx, cy] = at(u, 1.5 + part(k, 3) * 2);
      const r = part(k, id + 2);
      if (r < 0.62) this.mug(g, cx, cy, r < 0.35 ? 'beer' : 'empty');
      else if (r < 0.8) {
        g.fillStyle = '#cdbfa2';
        g.fillRect(cx - 2.5, cy - 1.5, 5, 3);
      } else {
        g.fillStyle = K.bottles[Math.floor(r * 31) % K.bottles.length];
        g.beginPath();
        g.arc(cx, cy, 1.8, 0, TAU);
        g.fill();
        g.lineWidth = 0.6;
        g.strokeStyle = K.outline;
        g.stroke();
      }
    }
  }

  private mug(g: Ctx, x: number, y: number, kind: 'beer' | 'shot' | 'glass' | 'bottle' | 'empty'): void {
    g.lineWidth = 0.6;
    g.strokeStyle = K.outline;
    const r = kind === 'shot' ? 1.2 : kind === 'glass' ? 1.5 : 2;
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.fillStyle = kind === 'beer' ? K.beer : kind === 'shot' ? K.shot : kind === 'glass' ? K.cognac : K.glass;
    g.fill();
    g.stroke();
    if (kind === 'beer') {
      g.beginPath();
      g.arc(x - 0.3, y - 0.3, 1.3, 0, TAU);
      g.fillStyle = K.foam;
      g.fill();
      g.beginPath();
      g.arc(x + 2.4, y, 0.9, 0, TAU);
      g.stroke();
    }
  }

  /** Пианино спиной к стене: корпус, клавиши к залу, ноты. */
  private piano(g: Ctx, f: BarFixture): void {
    const { x, y, w, h } = f;
    this.box(g, x + 0.5, y + 0.5, w - 1, h - 1, K.piano, 1.5);
    const keys = (kx: number, ky: number, kw: number, kh: number, across: boolean) => {
      g.fillStyle = K.keys;
      g.fillRect(kx, ky, kw, kh);
      g.fillStyle = '#1a120c';
      const n = Math.floor((across ? kw : kh) / 2);
      for (let k = 0; k < n; k++) {
        if (k % 7 === 2 || k % 7 === 6) continue;
        if (across) g.fillRect(kx + k * 2 + 1.3, ky, 0.9, kh * 0.6);
        else g.fillRect(kx, ky + k * 2 + 1.3, kw * 0.6, 0.9);
      }
    };
    if (f.face.y) keys(x + 2.5, f.face.y > 0 ? y + h - 5 : y + 1.5, w - 5, 3.5, true);
    else keys(f.face.x > 0 ? x + w - 5 : x + 1.5, y + 2.5, 3.5, h - 5, false);
    g.fillStyle = '#efe6cf';
    g.fillRect(f.cx - 3.5 - f.face.x * 2, f.cy - 2 - f.face.y * 2, 3.2, 4);
    g.fillRect(f.cx + 0.3 - f.face.x * 2, f.cy - 2 - f.face.y * 2, 3.2, 4);
    g.fillStyle = K.brass;
    g.fillRect(f.cx - f.face.x * 6 - 0.8, f.cy - f.face.y * 6 - 0.8, 1.6, 1.6);
  }

  /** Стол: круглый (карточный — с сукном, для важных — со скатертью) или бочка для армрестлинга. */
  private table(g: Ctx, f: BarFixture): void {
    const r = this.radius(f);
    g.lineWidth = 1.1;
    g.strokeStyle = K.outline;
    const disc = (rr: number, fill: string, dy = 0) => {
      g.beginPath();
      g.arc(f.cx, f.cy + dy, rr, 0, TAU);
      g.fillStyle = fill;
      g.fill();
    };
    // Тень и толщина столешницы.
    disc(r, 'rgba(0,0,0,0.3)', 3);
    disc(r, K.edge, 1.6);
    disc(r, f.kind === 'vip' ? K.cloth : f.kind === 'cards' ? K.woodDark : f.kind === 'arm' ? K.woodLight : K.wood);
    g.stroke();
    if (f.kind === 'cards') {
      disc(r - 2.4, K.felt);
      g.lineWidth = 0.7;
      g.stroke();
    } else if (f.kind === 'vip') {
      g.beginPath();
      g.arc(f.cx, f.cy, r - 2, 0, TAU);
      g.strokeStyle = K.clothLight;
      g.lineWidth = 0.8;
      g.stroke();
    } else if (f.kind === 'arm') {
      // Донце бочки: обруч и доски.
      g.beginPath();
      g.arc(f.cx, f.cy, r - 1.8, 0, TAU);
      g.strokeStyle = '#4a4640';
      g.lineWidth = 1.6;
      g.stroke();
      g.strokeStyle = 'rgba(40,20,8,0.5)';
      g.lineWidth = 0.6;
      for (const k of [-4, 0, 4]) {
        const half = Math.sqrt(Math.max(0, (r - 2.6) ** 2 - k * k));
        g.beginPath();
        g.moveTo(f.cx + k, f.cy - half);
        g.lineTo(f.cx + k, f.cy + half);
        g.stroke();
      }
    } else {
      g.strokeStyle = 'rgba(30,14,4,0.4)';
      g.lineWidth = 0.6;
      for (const k of [-5, -1, 3]) {
        const half = Math.sqrt(Math.max(0, (r - 1.4) ** 2 - k * k));
        g.beginPath();
        g.moveTo(f.cx - half, f.cy + k);
        g.lineTo(f.cx + half, f.cy + k);
        g.stroke();
      }
    }
  }

  private radius(f: BarFixture): number {
    return tableRadius(f.kind, f.w, f.h);
  }

  // ───────────────────────────── живое ─────────────────────────────

  private tableTop(g: Ctx, f: BarFixture, id: number, t: Tavern, x: number, y: number, s: number, now: number): void {
    g.save();
    g.translate(x, y);
    g.scale(s, s);
    const r = this.radius(f);
    if (f.kind === 'vip' || (f.kind === 'table' && part(id, 9) < 0.6)) {
      const fl = 1 + Math.sin(now * 9 + id) * 0.12 + Math.sin(now * 23 + id * 3) * 0.08;
      g.fillStyle = '#e8dcc0';
      g.fillRect(-0.9, -2.6, 1.8, 3.4);
      g.beginPath();
      g.ellipse(0, -4.2, 1, 1.9 * fl, 0, 0, TAU);
      g.fillStyle = K.candle;
      g.fill();
    }
    let seated = 0;
    for (const q of t.seats) {
      if (q.fix !== id || !q.taken) continue;
      seated++;
      const dx = q.x - f.cx;
      const dy = q.y - f.cy;
      const d = Math.hypot(dx, dy) || 1;
      const c = q.taken;
      if (f.kind === 'cards') {
        // Карты рубашкой вверх перед игроком и его монеты.
        g.save();
        g.translate((dx / d) * (r - 5), (dy / d) * (r - 5));
        g.rotate(Math.atan2(dy, dx) + Math.PI / 2);
        for (let k = 0; k < 2; k++) {
          g.fillStyle = '#8a2f3a';
          g.fillRect(-2.6 + k * 2.6, -1.6, 2.3, 3.2);
          g.strokeStyle = K.foam;
          g.lineWidth = 0.4;
          g.strokeRect(-2.6 + k * 2.6, -1.6, 2.3, 3.2);
        }
        g.restore();
        g.fillStyle = K.brass;
        for (let k = 0; k < Math.min(4, 1 + Math.floor(c.money / 12)); k++) g.fillRect((dx / d) * (r - 9) + k * 1.4 - 2, (dy / d) * (r - 9) - k * 0.5, 1.6, 1.2);
      } else if (c.mug && f.kind !== 'arm') this.mug(g, (dx / d) * (r - 4), (dy / d) * (r - 4), c.mug);
    }
    if (f.kind === 'cards' && seated) {
      g.fillStyle = '#e9e0cc';
      g.fillRect(-1.6, -2.4, 3.2, 4.4);
      g.fillStyle = K.brass;
      for (let k = 0; k < 5; k++) g.fillRect(4 + part(k, 1) * 3, -2 + part(k, 2) * 4, 1.5, 1.1);
    }
    g.restore();
  }

  private chair(g: Ctx, q: BarSeat, x: number, y: number, s: number): void {
    g.save();
    g.translate(x, y + 4 * s);
    g.scale(s, s);
    g.lineWidth = 0.9;
    g.strokeStyle = K.outline;
    if (q.kind === 'stool') {
      g.beginPath();
      g.arc(0, 0, 4.4, 0, TAU);
      g.fillStyle = K.woodLight;
      g.fill();
      g.stroke();
      g.beginPath();
      g.arc(0, 0, 2.6, 0, TAU);
      g.strokeStyle = 'rgba(40,20,8,0.4)';
      g.stroke();
      g.restore();
      return;
    }
    const back = Math.atan2(q.look.y - q.y, q.look.x - q.x) - Math.PI / 2;
    const down = q.fallen > 0;
    g.rotate(down ? q.ang : back);
    const vip = q.kind === 'vip';
    // Лежит на боку — видны ножки.
    if (down) {
      g.strokeStyle = K.woodDark;
      g.lineWidth = 1.4;
      for (const k of [-3, 3]) {
        g.beginPath();
        g.moveTo(k, 3);
        g.lineTo(k * 1.3, 9);
        g.stroke();
      }
      g.lineWidth = 0.9;
      g.strokeStyle = K.outline;
    }
    g.fillStyle = vip ? K.cloth : K.wood;
    g.beginPath();
    g.roundRect(-4.6, -3.6, 9.2, down ? 5.4 : 7.4, 1.2);
    g.fill();
    g.stroke();
    g.fillStyle = vip ? K.clothLight : K.woodDark;
    g.beginPath();
    g.roundRect(-5.2, -6, 10.4, 2.8, 1);
    g.fill();
    g.stroke();
    g.restore();
  }

  private mark(g: Ctx, m: BarMark, x: number, y: number, s: number, now: number): void {
    const a = Math.min(1, (m.until - now) / 8);
    if (a <= 0) return;
    g.globalAlpha = a;
    if (m.kind === 'spill') {
      g.fillStyle = K.spill;
      g.beginPath();
      g.ellipse(x, y, (6 + part(m.seed, 1) * 4) * s, (4 + part(m.seed, 2) * 2) * s, part(m.seed, 3) * 3, 0, TAU);
      g.ellipse(x + 6 * s, y + 2 * s, 2.6 * s, 1.8 * s, 0, 0, TAU);
      g.fill();
    } else {
      g.fillStyle = K.shard;
      for (let k = 0; k < 8; k++) {
        const r = (2 + part(m.seed, k) * 7) * s;
        const u = part(m.seed, k + 40) * TAU;
        const z = (0.7 + part(m.seed, k + 80)) * s;
        g.fillRect(x + Math.cos(u) * r, y + Math.sin(u) * r * 0.7, z * 1.5, z * 0.8);
      }
    }
    g.globalAlpha = 1;
  }

  // ───────────────────────────── поверх людей ─────────────────────────────

  drawOver(ctx: Ctx, v: View, t: Tavern, now: number, hidden: boolean): void {
    if (!t.present || hidden) return;
    const s = v.scale;
    for (const b of t.throws) {
      const k = Math.max(0, Math.min(1, (now - b.t0) / Math.max(0.05, b.t1 - b.t0)));
      const x = (b.x0 + (b.x1 - b.x0) * k - v.left) * s;
      const y = (b.y0 + (b.y1 - b.y0) * k - v.top - Math.sin(k * Math.PI) * K.flightHeight) * s;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((now - b.t0) * 16);
      ctx.scale(s, s);
      ctx.lineWidth = 0.7;
      ctx.strokeStyle = K.outline;
      ctx.fillStyle = b.mug ? K.beer : K.bottles[Math.floor(b.t0 * 10) % K.bottles.length];
      ctx.beginPath();
      ctx.roundRect(-2, -3, 4, 6, 1);
      ctx.fill();
      ctx.stroke();
      if (!b.mug) ctx.fillRect(-0.8, -5.4, 1.6, 2.6);
      ctx.restore();
    }
    const a = t.player.arm;
    const live = t.scenes.live.find((q) => q.kind === 'arm' && q.step === 2);
    const p = a?.started ? a.p : live ? live.p : null;
    if (p === null) return;
    const f = t.fixtures.find((q) => q.kind === 'arm');
    if (!f) return;
    const x = (f.cx - v.left) * s;
    const y = (f.cy - v.top - 25) * s;
    const w = (a ? 60 : 34) * s;
    const h = (a ? 6 : 3.5) * s;
    ctx.fillStyle = K.barBack;
    ctx.fillRect(x - w / 2 - s, y - s, w + 2 * s, h + 2 * s);
    // Игрок — всегда справа: полоса растёт к нему зелёным, к сопернику — красным.
    ctx.fillStyle = p >= 0 ? K.barGood : K.barBad;
    ctx.fillRect(p >= 0 ? x : x + (w / 2) * p, y, (w / 2) * Math.min(1, Math.abs(p)), h);
    ctx.fillStyle = '#fff';
    ctx.fillRect(x - 0.5 * s, y - 1.5 * s, s, h + 3 * s);
    if (!a) return;
    ctx.font = `700 ${Math.round(8 * s)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.8)';
    const label = `E! E! E! · ставка ${a.stake}`;
    ctx.globalAlpha = 0.7 + 0.3 * Math.sin(now * 14);
    ctx.strokeText(label, x, y - 5 * s);
    ctx.fillStyle = '#ffe9b0';
    ctx.fillText(label, x, y - 5 * s);
    ctx.globalAlpha = 1;
  }

  /**
   * Значки дел над головами: в зале — кто ищет людей («!»), кто наймётся (клинки), скупщик («$»); везде — уголки над своими
   * наёмниками и над клиентом, целью и заказчиком дела. Только над теми, кого игрок видит.
   */
  drawJobs(ctx: Ctx, v: View, jobs: TavernJobs, hands: HiredHands, p: Character, map: GameMap, alpha: number, now: number, hidden: boolean): void {
    const s = v.scale;
    const at = (c: Character, dx: number, dy: number): [number, number] | null => {
      const wx = c.prevX + (c.x - c.prevX) * alpha;
      const wy = c.prevY + (c.y - c.prevY) * alpha;
      const x = (wx - v.left + dx) * s;
      const y = (wy - v.top - dy) * s;
      if (x < -20 || y < -20 || x > v.width + 20 || y > v.height + 20 || !c.alive || !lineOfSight(map, p.x, p.y, c.x, c.y)) return null;
      return [x, y];
    };
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const r = J.size * 0.75 * s;
    const badge = (c: Character, color: string, sign: string) => {
      const q = at(c, J.side, J.shoulder + Math.sin(now * 2.4 + c.id) * 1);
      if (!q) return;
      ctx.beginPath();
      ctx.arc(q[0], q[1], r, 0, TAU);
      ctx.fillStyle = color;
      ctx.strokeStyle = J.edge;
      ctx.lineWidth = 1.2 * s;
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = J.edge;
      if (sign) {
        ctx.font = `800 ${Math.round(r * 1.6)}px sans-serif`;
        ctx.fillText(sign, q[0], q[1] + r * 0.08);
        return;
      }
      // Скрещённые клинки.
      const k = r * 0.55;
      ctx.lineWidth = 1.1 * s;
      ctx.beginPath();
      for (const d of [-1, 1]) {
        ctx.moveTo(q[0] - k * d, q[1] - k);
        ctx.lineTo(q[0] + k * d, q[1] + k);
        ctx.moveTo(q[0] + k * d * 0.95, q[1] + k * 0.25);
        ctx.lineTo(q[0] + k * d * 0.25, q[1] + k * 0.95);
      }
      ctx.stroke();
    };
    const arrow = (c: Character, color: string) => {
      // Говорит — не закрывать реплику.
      if (c.speech && c.speech.until > now) return;
      const q = at(c, 0, J.lift + Math.sin(now * 3) * 1);
      if (!q) return;
      // Над табличкой с именем.
      q[1] -= plateClear(q[0] - r * 0.8, q[1] - r * 0.5, q[0] + r * 0.8, q[1] + r * 0.8, 1.5 * s);
      ctx.beginPath();
      ctx.moveTo(q[0], q[1] + r * 0.8);
      ctx.lineTo(q[0] - r * 0.8, q[1] - r * 0.5);
      ctx.lineTo(q[0] + r * 0.8, q[1] - r * 0.5);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.strokeStyle = J.edge;
      ctx.lineWidth = 1 * s;
      ctx.fill();
      ctx.stroke();
    };
    if (!hidden) {
      for (const c of jobs.offers.keys()) if (jobs.ready(c)) badge(c, J.job, '!');
      for (const c of hands.offers.keys()) if (jobs.ready(c)) badge(c, J.hand, '');
      if (jobs.buyer) badge(jobs.buyer, J.buyer, '$');
    }
    const a = jobs.active;
    for (const h of hands.hands) if (!h.job || a?.by !== h.c) arrow(h.c, J.mine);
    if (a) {
      if (a.kind === 'guard' || a.phase === 'back' || a.kind === 'heist') arrow(a.by, J.job);
      else if (a.target) arrow(a.target, J.target);
      for (const q of a.thugs) if (!q.beaten && a.phase !== 'walk') arrow(q.c, J.target);
    }
    ctx.restore();
  }

  /** Отключка игрока: темнота с «веками». */
  drawBlackout(ctx: Ctx, v: View, t: Tavern): void {
    const k = t.present ? t.player.dark : 0;
    if (k <= 0) return;
    ctx.fillStyle = '#050302';
    const lid = (v.height / 2) * Math.min(1, k * 1.05);
    ctx.globalAlpha = Math.min(1, k * 1.4);
    ctx.fillRect(0, 0, v.width, lid);
    ctx.fillRect(0, v.height - lid, v.width, lid);
    ctx.globalAlpha = k * 0.8;
    ctx.fillRect(0, 0, v.width, v.height);
    ctx.globalAlpha = 1;
  }
}

/** Насколько качает вид у пьяного игрока: сдвиг, px мира. */
export function drunkSway(drunk: number, now: number): { x: number; y: number } {
  const k = Math.max(0, drunk - 0.12) * 11;
  return { x: (Math.sin(now * 0.9) + Math.sin(now * 2.1) * 0.35) * k, y: (Math.cos(now * 0.7) + Math.sin(now * 1.7) * 0.3) * k * 0.7 };
}

/** Направление шага пьяного игрока: ноги заносит, рад. */
export function drunkTurn(drunk: number, now: number): number {
  return drunk < 0.15 ? 0 : Math.sin(now * 1.9 + Math.sin(now * 0.8) * 2) * TAVERN.player.wobble * (drunk - 0.15);
}
