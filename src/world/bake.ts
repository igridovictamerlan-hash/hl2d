import type { View } from '../core/Camera';
import { RENDER } from '../config/render';

/** Прямоугольник рисунка в мире (px мира). */
export interface WorldRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Нарисовать рисунок key как обычно — в холст ctx с видом view (мир → пиксели этого холста). */
export type Paint<K> = (ctx: CanvasRenderingContext2D, view: View, key: K) => void;

interface Baked {
  canvas: HTMLCanvasElement;
  /** Масштаб, на котором запечено; левый верхний угол рисунка в мире (холст шире на BAKE.pad px с каждой стороны). */
  s: number;
  x0: number;
  y0: number;
  /** Что запечено: сменилось — запечь заново. */
  version: unknown;
  /** Номер показа, когда рисовали в последний раз (уборка). */
  used: number;
}

/**
 * Запечённые рисунки (docs/rendering.md, «Запечённые рисунки»): неподвижный в мире векторный рисунок из сотен фигур —
 * ленты, конусы и барьеры оцепления — рисуется один раз в свой холст на масштабе кадра, дальше — одним drawImage.
 * Зачем: на встроенной графике (замер — Intel UHD через ANGLE/D3D11) каждый путь (fill/stroke) стоит видеокарте
 * ~3–5 мкс, а одни козлы — ~12 путей; оцепление на экране съедало ~7 мс кадра. Сам drawImage недёшев (~10 мкс), так что
 * запекать стоит только то, что заменяет десятки фигур.
 *
 * Ключ — объект рисунка (линия оцепления), version — его содержимое (массив точек): сменилось — запечь заново.
 * Масштаб вида: отличается от запечённого меньше чем на `BAKE.tolerance` — холст как есть (разница меньше пикселя);
 * больше и камера ещё зумит (плавный зум V, прицел — масштаб менялся последние `BAKE.settleMs`) — прежний холст
 * растягивается (на мгновение чуть мягче); камера встала — запечь заново. Холст, который не показывали `BAKE.keep`
 * показов, отпускается. Рисунок больше `BAKE.maxPixels` (огромное оцепление на дальнем зуме) и без DOM (тесты) —
 * напрямую.
 */
export class BakeCache<K> {
  private readonly entries = new Map<K, Baked>();
  /** Счётчик показов (часы уборки). */
  private shows = 0;
  /** Масштаб вида при прошлом показе и когда он последний раз заметно менялся (мс, performance.now). */
  private lastScale = NaN;
  private changedAt = -Infinity;

  /**
   * Нарисовать рисунок key в прямоугольнике мира rect: из кэша или запечь (paint рисует как обычно, но в холст — вид
   * view переводит мир в его пиксели). Холст ставится в целый пиксель экрана (сдвиг < 0,5 px — незаметно, зато чётко).
   */
  draw(ctx: CanvasRenderingContext2D, v: View, key: K, rect: WorldRect, version: unknown, paint: Paint<K>): void {
    const s = v.scale;
    const B = RENDER.bake;
    const pad = B.pad;
    const w = Math.ceil((rect.x1 - rect.x0) * s) + 2 * pad;
    const h = Math.ceil((rect.y1 - rect.y0) * s) + 2 * pad;
    if (typeof document === 'undefined' || w * h > B.maxPixels) {
      paint(ctx, v, key);
      return;
    }
    const now = performance.now();
    if (!(Math.abs(s - this.lastScale) <= s * B.tolerance)) this.changedAt = now;
    this.lastScale = s;
    this.shows++;
    let e = this.entries.get(key);
    const near = e !== undefined && Math.abs(s / e.s - 1) <= B.tolerance;
    if (!e || e.version !== version || (!near && now - this.changedAt >= B.settleMs)) e = this.bake(e, key, rect, s, w, h, version, paint);
    e.used = this.shows;
    if (e.s === s || Math.abs(s / e.s - 1) <= B.tolerance) {
      ctx.drawImage(e.canvas, Math.round((e.x0 - v.left) * s) - pad, Math.round((e.y0 - v.top) * s) - pad);
    } else {
      // Камера зумит: прежний холст в новом масштабе (тот же угол мира).
      const k = s / e.s;
      ctx.drawImage(e.canvas, (e.x0 - v.left) * s - pad * k, (e.y0 - v.top) * s - pad * k, e.canvas.width * k, e.canvas.height * k);
    }
    if (this.shows % B.sweepEvery === 0) this.sweep();
  }

  /** Сколько холстов в кэше (тесты, отладка). */
  get size(): number {
    return this.entries.size;
  }

  private bake(prev: Baked | undefined, key: K, rect: WorldRect, s: number, w: number, h: number, version: unknown, paint: Paint<K>): Baked {
    // Прежний холст — тот же объект (размер меняется только при нужде): без нового выделения на каждый зум.
    const canvas = prev ? prev.canvas : document.createElement('canvas');
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const g = canvas.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, w, h);
    const pad = RENDER.bake.pad;
    paint(g, { left: rect.x0 - pad / s, top: rect.y0 - pad / s, scale: s, width: w, height: h }, key);
    const e: Baked = { canvas, s, x0: rect.x0, y0: rect.y0, version, used: this.shows };
    this.entries.set(key, e);
    return e;
  }

  /** Отпустить холсты, которых давно не показывали (сцена закрыта, ушла с экрана). */
  private sweep(): void {
    const old = this.shows - RENDER.bake.keep;
    for (const [k, e] of this.entries) if (e.used < old) this.entries.delete(k);
  }
}
