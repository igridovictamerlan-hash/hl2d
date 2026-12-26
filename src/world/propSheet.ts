import type { View } from '../core/Camera';

export type Ctx = CanvasRenderingContext2D;
/** Рисунок предмета в px мира: (0, 0) — его место (левый верх клетки или середина — у каждого своё). */
export type Paint = (g: Ctx) => void;

/** Стоячий предмет: место, глубина (низ), поля рисунка от места, px мира. */
export interface Thing {
  key: string;
  x: number;
  y: number;
  base: number;
  box: readonly [number, number, number, number];
  paint: Paint;
}

export const FONT = '"PT Sans Narrow", sans-serif';

export const fill = (g: Ctx, c: string, x: number, y: number, w: number, h: number): void => {
  g.fillStyle = c;
  g.fillRect(x, y, w, h);
};
export const pen = (g: Ctx, c: string, w: number, dash: readonly number[] = []): void => {
  g.strokeStyle = c;
  g.lineWidth = w;
  g.setLineDash(dash as number[]);
};
export const seg = (g: Ctx, x0: number, y0: number, x1: number, y1: number): void => {
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
};

/** Неподвижные предметы участка: каждый рисуется в холст один раз на масштаб, дальше — drawImage. */
export class PropSheet {
  private readonly sprites = new Map<string, HTMLCanvasElement>();
  private scale = -1;

  clear(): void {
    this.sprites.clear();
  }

  put(ctx: Ctx, v: View, t: Thing): void {
    const s = v.scale;
    const [bx, by, bw, bh] = t.box;
    const X = (t.x + bx - v.left) * s;
    const Y = (t.y + by - v.top) * s;
    if (X > v.width || Y > v.height || X + bw * s < 0 || Y + bh * s < 0) return;
    if (this.scale !== s) {
      this.scale = s;
      this.sprites.clear();
    }
    let img = this.sprites.get(t.key);
    if (!img) {
      img = document.createElement('canvas');
      img.width = Math.ceil(bw * s);
      img.height = Math.ceil(bh * s);
      const g = img.getContext('2d')!;
      g.setTransform(s, 0, 0, s, -bx * s, -by * s);
      t.paint(g);
      this.sprites.set(t.key, img);
    }
    ctx.drawImage(img, Math.round(X), Math.round(Y));
  }
}
