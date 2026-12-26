import type { View } from '../core/Camera';
import type { VisibilityPolygon } from './visibility';
import { VISION } from '../config/vision';

/**
 * Память тумана: где игрок ни разу не был — темнее, чем где бывал. canvas — карта мира по тайлу на пиксель
 * (непрозрачное — не виденное, прозрачное — виденное; цвет не важен), color — цвет «не бывал» (rgb без прозрачности),
 * alpha — с какой непрозрачностью он ложится поверх тумана «бывал» (Game.fogStyle).
 */
export interface FogMemory {
  canvas: HTMLCanvasElement;
  tileSize: number;
  color: string;
  alpha: number;
  /** Растёт, когда на карте отмечено новое. */
  version: number;
}

/**
 * Туман войны: затемнение всего экрана, кроме области видимости. Карта в тени видна
 * (затемнённой), персонажи в тени не рисуются вовсе.
 *
 * Мягкий край: туман рисуется в маленькую маску (клетка VISION.soft.cell px мира) — залить цветом тумана, стереть
 * многоугольник обзора радиальным градиентом (до fadeStart — целиком, к краю радиуса — на нет) с размытием
 * (VISION.soft.blur px мира), — и одной картинкой растягивается на экран со сглаживанием. Тени за углами и край
 * обзора — плавные, а не ступенька по многоугольнику. Маска крошечная (~200×120), дорого только растяжение на экран
 * (в программной отрисовке без видеокарты — около 1 мс сверх прежних двух заливок).
 *
 * Маска привязана к миру, с запасом за экраном (VISION.soft.margin), и перерисовывается, только когда изменился обзор,
 * цвет или память либо камера ушла за запас: размытие — самая дорогая часть тумана, а кадров между шагами игрока
 * несколько. На экран её каждый кадр кладёт готовый узор со сдвигом.
 *
 * С памятью (FogMemory): маска заливается цветом «бывал» (блёклая дымка), поверх — карта памяти цветом «не бывал»
 * (тоже размытая: граница изведанного мягкая), и только потом стирается обзор. На экран — та же одна картинка.
 */
export class FogRenderer {
  private mask: HTMLCanvasElement | null = null;
  private mctx: CanvasRenderingContext2D | null = null;
  /** Холст под карту памяти размером с маску: окрашивается цветом «не бывал» и ложится в маску. */
  private memo: HTMLCanvasElement | null = null;
  private memoCtx: CanvasRenderingContext2D | null = null;
  /** Размытие холста (ctx.filter) есть не везде: нет — край мягкий только от растяжения маски. */
  private blurOk = false;

  /**
   * rects — где туман ложится: прямоугольники экрана (x, y, w, h подряд, не пересекаются, целые пиксели), всё кроме
   * крыш домов (RoofLayer.fogRects: крыши видно и за углом — камера сверху); null — весь экран. Крыши — чёткие,
   * мягкий только край обзора. Маска кладётся узором в каждый прямоугольник: обрезка холста по сотням вырезанных крыш
   * считалась бы процессором каждый кадр.
   */
  draw(
    target: CanvasRenderingContext2D,
    v: View,
    poly: VisibilityPolygon,
    cx: number,
    cy: number,
    radius: number = VISION.radius,
    color: string = VISION.fogColor,
    rects: readonly number[] | null = null,
    memory: FogMemory | null = null,
  ): void {
    const ctx = target;
    const cell = VISION.soft.cell;
    const x0 = Math.floor(v.left / cell);
    const y0 = Math.floor(v.top / cell);
    const x1 = Math.ceil((v.left + v.width / v.scale) / cell);
    const y1 = Math.ceil((v.top + v.height / v.scale) / cell);
    const B = this.box;
    const of = `${poly.version}|${cx}|${cy}|${radius}|${color}|${memory ? `${memory.version}|${memory.color}|${memory.alpha}` : ''}`;
    if (of !== this.of || x0 < B.x0 || y0 < B.y0 || x1 > B.x1 || y1 > B.y1) {
      // Поле: размытие у края маски тянет туман внутрь — край маски уводим за экран.
      const pad = Math.ceil((VISION.soft.blur / cell) * 3) + 2;
      const m = Math.ceil(VISION.soft.margin / cell);
      B.x0 = x0 - m;
      B.y0 = y0 - m;
      B.x1 = x1 + m;
      B.y1 = y1 + m;
      this.of = of;
      this.ox = B.x0 - pad;
      this.oy = B.y0 - pad;
      this.pattern = null;
      this.paintMask(B.x1 - B.x0 + pad * 2, B.y1 - B.y0 + pad * 2, poly, cx, cy, radius, color, memory);
      this.pattern = ctx.createPattern(this.mask!, 'no-repeat');
    }
    const smooth = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = true;
    // Клетка маски → экран.
    const k = cell * v.scale;
    const ex = (this.ox * cell - v.left) * v.scale;
    const ey = (this.oy * cell - v.top) * v.scale;
    const pat = this.pattern;
    if (rects && pat) {
      const at = this.at;
      at.a = at.d = k;
      at.e = ex;
      at.f = ey;
      pat.setTransform(at);
      ctx.fillStyle = pat;
      for (let i = 0; i < rects.length; i += 4) ctx.fillRect(rects[i], rects[i + 1], rects[i + 2], rects[i + 3]);
    } else ctx.drawImage(this.mask!, ex, ey, this.mask!.width * k, this.mask!.height * k);
    ctx.imageSmoothingEnabled = smooth;
  }

  /** Маска → экран (узор). */
  private readonly at: DOMMatrix = new DOMMatrix();
  private pattern: CanvasPattern | null = null;
  /** По чему нарисована маска (обзор, цвета, память), какие клетки мира ею накрыты и клетка её угла. */
  private of = '';
  private readonly box = { x0: 0, y0: 0, x1: 0, y1: 0 };
  private ox = 0;
  private oy = 0;

  /** Маска w × h клеток VISION.soft.cell px мира от клетки (ox, oy). */
  private paintMask(w: number, h: number, poly: VisibilityPolygon, cx: number, cy: number, radius: number, color: string, memory: FogMemory | null): void {
    const S = VISION.soft;
    const blur = S.blur / S.cell;
    if (!this.mask) {
      this.mask = document.createElement('canvas');
      this.mctx = this.mask.getContext('2d')!;
      this.mctx.filter = 'blur(1px)';
      this.blurOk = this.mctx.filter === 'blur(1px)';
      this.mctx.filter = 'none';
    }
    const mask = this.mask;
    const g = this.mctx!;
    if (mask.width < w || mask.height < h) {
      mask.width = Math.max(mask.width, w);
      mask.height = Math.max(mask.height, h);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'copy';
    g.fillStyle = color;
    g.fillRect(0, 0, mask.width, mask.height);
    // Мир → маска.
    const s = 1 / S.cell;
    const ox = -this.ox;
    const oy = -this.oy;
    if (memory && memory.alpha > 0.005) this.paintMemory(g, memory, s, ox, oy, w, h, blur);
    const p = poly.points;
    if (p.length >= 6) {
      g.globalCompositeOperation = 'destination-out';
      if (this.blurOk && blur > 0.05) g.filter = `blur(${blur.toFixed(2)}px)`;
      const sx = cx * s + ox;
      const sy = cy * s + oy;
      const r = radius * s;
      const grad = g.createRadialGradient(sx, sy, r * VISION.fadeStart, sx, sy, r);
      grad.addColorStop(0, 'rgba(0,0,0,1)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(p[0] * s + ox, p[1] * s + oy);
      for (let i = 2; i < p.length; i += 2) g.lineTo(p[i] * s + ox, p[i + 1] * s + oy);
      g.closePath();
      g.fill();
      g.filter = 'none';
    }
    g.globalCompositeOperation = 'source-over';
  }

  /**
   * Не виденное ни разу — поверх дымки «бывал»: кусок карты памяти под экраном растягивается в маску со сглаживанием
   * (и размытием), окрашивается цветом «не бывал» и ложится с его непрозрачностью.
   */
  private paintMemory(g: CanvasRenderingContext2D, M: FogMemory, s: number, ox: number, oy: number, w: number, h: number, blur: number): void {
    const ts = M.tileSize;
    // Тайлы под маской (с полем) и по тайлу сверх — для сглаживания у края.
    const tx0 = Math.max(0, Math.floor(-ox / s / ts) - 1);
    const ty0 = Math.max(0, Math.floor(-oy / s / ts) - 1);
    const tx1 = Math.min(M.canvas.width, Math.ceil((w - ox) / s / ts) + 1);
    const ty1 = Math.min(M.canvas.height, Math.ceil((h - oy) / s / ts) + 1);
    if (tx1 <= tx0 || ty1 <= ty0) return;
    if (!this.memo) {
      this.memo = document.createElement('canvas');
      this.memoCtx = this.memo.getContext('2d')!;
    }
    const c = this.memo;
    const mg = this.memoCtx!;
    if (c.width < w || c.height < h) {
      c.width = Math.max(c.width, w);
      c.height = Math.max(c.height, h);
    }
    mg.setTransform(1, 0, 0, 1, 0, 0);
    mg.globalCompositeOperation = 'source-over';
    mg.clearRect(0, 0, w, h);
    mg.imageSmoothingEnabled = true;
    if (this.blurOk && blur > 0.05) mg.filter = `blur(${blur.toFixed(2)}px)`;
    mg.drawImage(M.canvas, tx0, ty0, tx1 - tx0, ty1 - ty0, tx0 * ts * s + ox, ty0 * ts * s + oy, (tx1 - tx0) * ts * s, (ty1 - ty0) * ts * s);
    mg.filter = 'none';
    mg.globalCompositeOperation = 'source-in';
    mg.fillStyle = M.color;
    mg.fillRect(0, 0, w, h);
    mg.globalCompositeOperation = 'source-over';
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = M.alpha;
    g.drawImage(c, 0, 0, w, h, 0, 0, w, h);
    g.globalAlpha = 1;
  }
}
