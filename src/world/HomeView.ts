import type { HomeCare, Litter } from '../systems/HomeCare';
import type { HomeMarket } from '../systems/HomeMarket';
import type { Furnishings } from '../systems/Furnishings';
import type { View } from '../core/Camera';
import type { GameMap } from './GameMap';
import { HOME_CARE, HOME_MARKET } from '../config/homeMarket';

const V = HOME_CARE.view;
const W = HOME_MARKET.view;
type Ctx = CanvasRenderingContext2D;

/**
 * Быт на полу квартир: сор (газета и комки бумаги, тряпьё, бутылка с осколками), дымок и искры у сломанной вещи; окно
 * жилконторы на стене штаба ТС. Линия тонкая, как у мебели макета (world/interior). Под крышей не видно — её рисуют позже.
 */
export class HomeView {
  /** Низ стены над окном жилконторы, px мира; считается раз на карту. */
  private wall: { map: GameMap; y: number } | null = null;

  /** На полу: сор и окно жилконторы. */
  draw(ctx: Ctx, v: View, care: HomeCare | null, market: HomeMarket | null, map: GameMap): void {
    const s = v.scale;
    const seen = (x: number, y: number, r = 20): boolean => x > v.left - r && y > v.top - r && x < v.left + v.width / s + r && y < v.top + v.height / s + r;
    this.begin(ctx, v);
    if (market?.enabled && market.spot && seen(market.spot.x, market.spot.y, 80)) this.office(ctx, market, map);
    if (care?.enabled) for (const list of care.littered()) for (const q of list) if (seen(q.x, q.y)) this.heap(ctx, q);
    ctx.restore();
  }

  /** Над мебелью и людьми: дымок и искры у сломанного; roof — насколько закрывает крыша. */
  drawFaults(ctx: Ctx, v: View, furn: Furnishings | null, now: number, roof: ((x: number, y: number) => number) | null): void {
    if (!furn) return;
    const w = v.width / v.scale;
    const h = v.height / v.scale;
    this.begin(ctx, v);
    for (const o of furn.near(v.left + w / 2, v.top + h / 2, Math.hypot(w, h) / 2)) {
      if (!o.broken || (roof && roof(o.cx, o.cy) >= 0.5)) continue;
      const dx = o.face === 'E' ? -V.wall : o.face === 'W' ? V.wall : 0;
      const dy = o.face === 'S' ? -V.wall : o.face === 'N' ? V.wall : 0;
      this.fault(ctx, o.cx + dx, o.cy + dy, now + o.id);
    }
    ctx.restore();
  }

  private begin(ctx: Ctx, v: View): void {
    ctx.save();
    ctx.setTransform(v.scale, 0, 0, v.scale, -v.left * v.scale, -v.top * v.scale);
    ctx.lineWidth = V.width;
    ctx.lineJoin = 'round';
  }

  private shape(ctx: Ctx, points: readonly (readonly [number, number])[], fill: string): void {
    ctx.beginPath();
    points.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.stroke();
  }

  private line(ctx: Ctx, ...p: number[]): void {
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    for (let k = 2; k < p.length; k += 2) ctx.lineTo(p[k], p[k + 1]);
    ctx.stroke();
  }

  private heap(ctx: Ctx, q: Litter): void {
    ctx.save();
    ctx.translate(q.x, q.y);
    // Каждая кучка повёрнута по-своему, но всегда одинаково.
    ctx.rotate(((q.x * 13 + q.y * 7) % 628) / 100);
    ctx.fillStyle = V.dust;
    for (const [x, y, r] of [[-3, 1, 6], [3, -1, 5], [0, 3, 5]]) {
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * 0.7, 0.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = V.line;
    if (q.look === 0) {
      this.shape(ctx, [[-7, -4], [1, -6], [3, 1], [-5, 3]], V.paper);
      ctx.strokeStyle = V.paperD;
      for (let k = 0; k < 4; k++) this.line(ctx, -5.4 + k * 0.45, -2.7 + k * 1.4, 0.8 + k * 0.45, -4.3 + k * 1.4);
      ctx.strokeStyle = V.line;
      this.shape(ctx, [[3, 1], [6, 0], [8, 3], [6, 6], [3, 5]], V.paper);
      this.line(ctx, 4, 3, 6, 2, 6.6, 4);
      this.shape(ctx, [[-3, 4], [-1, 3.4], [0, 5.4], [-2, 6.4]], V.paper);
    } else if (q.look === 1) {
      const rag = V.rag[Math.abs(Math.round(q.x + q.y)) % V.rag.length];
      this.shape(ctx, [[-7, -1], [-4, -5], [1, -4], [3, -6], [6, -2], [4, 2], [0, 1], [-3, 4], [-6, 3]], rag);
      this.line(ctx, -4, -3, -2, 0, -4, 2);
      this.line(ctx, 1, -3, 3, -1);
      ctx.fillStyle = V.crust;
      for (const [x, y] of [[4, 5], [6, 3.4], [1, 5]]) ctx.fillRect(x, y, 1.4, 1);
    } else {
      this.shape(ctx, [[-7, -1.6], [0, -1.6], [2, -0.8], [5, -0.8], [5, 0.8], [2, 0.8], [0, 1.6], [-7, 1.6]], V.glass);
      ctx.fillStyle = V.label;
      ctx.fillRect(-5, -1.2, 3, 2.4);
      this.shape(ctx, [[3, 4], [5.6, 3], [5, 6]], V.glass);
      this.shape(ctx, [[-2, 4.4], [0, 4], [-0.6, 6]], V.glass);
    }
    ctx.restore();
  }

  /** Сломанное: над ним клубится дымок, изредка сыплет искрами. */
  private fault(ctx: Ctx, x: number, y: number, t: number): void {
    const k = (t % V.period) / V.period;
    for (let n = 0; n < 4; n++) {
      const u = (k + n / 4) % 1;
      ctx.globalAlpha = (1 - u) * Math.min(1, u * 6);
      ctx.fillStyle = V.smoke;
      ctx.beginPath();
      ctx.arc(x + Math.sin((u + n) * 5) * 2.4, y - 3 - u * 15, 1.6 + u * 3.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (k > 0.2) return;
    ctx.strokeStyle = V.spark;
    for (const a of [-2.6, -2, -1.4, -0.7]) {
      const r = 3 + k * 34;
      this.line(ctx, x + Math.cos(a) * r, y - 1 + Math.sin(a) * r, x + Math.cos(a) * (r + 2.2), y - 1 + Math.sin(a) * (r + 2.2));
    }
  }

  /** Окно жилконторы: рама с полкой на стене над местом посетителя и вывеска. */
  private office(ctx: Ctx, market: HomeMarket, map: GameMap): void {
    const p = market.spot!;
    if (this.wall?.map !== map) {
      let ty = Math.floor(p.y / map.tileSize);
      for (let k = 0; k < 6 && !map.isSolid(Math.floor(p.x / map.tileSize), ty); k++) ty--;
      this.wall = { map, y: (ty + 1) * map.tileSize };
    }
    const y = this.wall.y;
    const x = p.x;
    ctx.strokeStyle = V.line;
    const box = (dx: number, dy: number, w: number, h: number, fill: string): void => {
      ctx.fillStyle = fill;
      ctx.fillRect(x + dx, y + dy, w, h);
      ctx.strokeRect(x + dx, y + dy, w, h);
    };
    box(-14, -9, 28, 11, W.frame);
    box(-12, -7.4, 24, 7, market.open ? W.glass : W.shut);
    this.line(ctx, x, y - 7.4, x, y - 0.4);
    box(-15, 1.4, 30, 2.6, W.shelf);
    // Вывеска — слева на той же стене: выше её закрыл бы чертёж соседней комнаты.
    box(-56, -7.6, 38, 6.8, W.plate);
    ctx.fillStyle = W.text;
    ctx.font = W.font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(W.sign, x - 37, y - 4);
  }
}
