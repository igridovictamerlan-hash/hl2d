import type { Households, Nook } from '../systems/Households';
import type { View } from '../core/Camera';
import { HOUSEHOLDS } from '../config/households';

const V = HOUSEHOLDS.view;

/** Ночлеги бездомных во дворах: подстилка у стены — матрас, картон или тряпьё, рядом узелок с вещами. */
export class NookView {
  draw(ctx: CanvasRenderingContext2D, v: View, hh: Households | null): void {
    if (!hh?.enabled) return;
    const s = v.scale;
    for (const q of hh.nooks) {
      if (!q.user || !hh.homeless(q.user)) continue;
      const x = (q.box.x - v.left) * s;
      const y = (q.box.y - v.top) * s;
      if (x < -60 * s || y < -60 * s || x > v.width + 60 * s || y > v.height + 60 * s) continue;
      ctx.save();
      ctx.translate(Math.round(x), Math.round(y));
      ctx.scale(s, s);
      ctx.save();
      if (q.box.h > q.box.w) ctx.rotate(Math.PI / 2);
      this.bed(ctx, q);
      ctx.restore();
      ctx.translate(Math.round(q.bag.x - q.box.x), Math.round(q.bag.y - q.box.y));
      this.bag(ctx, q);
      ctx.restore();
    }
  }

  /** Лежанка 32 × 18, изголовье слева. */
  private bed(ctx: CanvasRenderingContext2D, q: Nook): void {
    const c = V.looks[q.look % V.looks.length];
    const box = (x: number, y: number, w: number, h: number, fill: string) => {
      ctx.fillStyle = fill;
      ctx.fillRect(x, y, w, h);
    };
    box(-17, -7, 35, 18, V.shadow);
    box(-18, -9, 35, 18, V.line);
    box(-17, -8, 33, 16, c.base);
    // Полосы матраса, сгибы картона, складки тряпья.
    for (let k = -12; k < 16; k += c.step) box(k, -8, 1, 16, c.stripe);
    box(-16, -6, 7, 12, V.line);
    box(-15, -5, 5, 10, c.pillow);
  }

  /** Узелок с вещами. */
  private bag(ctx: CanvasRenderingContext2D, q: Nook): void {
    const c = V.looks[q.look % V.looks.length];
    ctx.fillStyle = V.line;
    ctx.fillRect(-4, -4, 8, 8);
    ctx.fillStyle = c.bag;
    ctx.fillRect(-3, -3, 6, 6);
    ctx.fillRect(-1, -5, 3, 2);
  }
}
