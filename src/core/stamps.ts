import { LruCache } from './spriteCache';

/** Готовая картинка. */
export type Stamp = HTMLCanvasElement;

const all: StampCache[] = [];

/**
 * Надписи, значки и тени картинками: рисуются один раз, дальше на кадр — одна копия. Текст на холсте дорог: строка каждый
 * раз заново раскладывается по буквам, а обводка ещё и превращается в контуры. Ключ называет всё, от чего зависит вид.
 */
export class StampCache {
  private map: LruCache<Stamp>;

  constructor(private readonly max: number) {
    this.map = new LruCache(max);
    all.push(this);
  }

  /** Картинка w × h px (дробное — вверх); paint рисует её один раз. */
  get(key: string, w: number, h: number, paint: (g: CanvasRenderingContext2D) => void): Stamp {
    let cv = this.map.get(key);
    if (cv) return cv;
    cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.ceil(w));
    cv.height = Math.max(1, Math.ceil(h));
    paint(cv.getContext('2d')!);
    this.map.set(key, cv);
    return cv;
  }

  /** Готовая картинка по ключу, если она уже есть (размер ещё не посчитан). */
  peek(key: string): Stamp | undefined {
    return this.map.get(key);
  }

  clear(): void {
    this.map = new LruCache(this.max);
  }
}

// Шрифт интерфейса догрузился — надписи, нарисованные запасным, заново.
if (typeof document !== 'undefined' && document.fonts) document.fonts.addEventListener?.('loadingdone', () => all.forEach((c) => c.clear()));

const ellipses = new StampCache(64);

/**
 * Закрашенный эллипс (тень под ногами, тень от солнца) с центром в (x, y): радиусы — до четверти пикселя, поворот — до
 * сотой радиана. Одна картинка на все одинаковые тени кадра — видеокарта кладёт их пачкой, а путь считала бы по одному.
 */
export function stampEllipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, rot: number, color: string): void {
  const a = Math.max(1, Math.round(rx * 4));
  const b = Math.max(1, Math.round(ry * 4));
  const r = Math.round(rot * 100);
  // Половина рамки повёрнутого эллипса и пиксель на сглаженный край.
  const cos = Math.cos(r / 100);
  const sin = Math.sin(r / 100);
  const hw = Math.ceil(Math.hypot((a / 4) * cos, (b / 4) * sin)) + 1;
  const hh = Math.ceil(Math.hypot((a / 4) * sin, (b / 4) * cos)) + 1;
  const cv = ellipses.get(`${a}|${b}|${r}|${color}`, hw * 2, hh * 2, (g) => {
    g.fillStyle = color;
    g.beginPath();
    g.ellipse(hw, hh, a / 4, b / 4, r / 100, 0, Math.PI * 2);
    g.fill();
  });
  ctx.drawImage(cv, x - hw, y - hh);
}
