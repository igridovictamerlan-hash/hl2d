/**
 * Мягкие пятна света для вспышек, искр и пуль: радиальный градиент запекается один раз на цвет в маленький холст и
 * дальше рисуется drawImage — без градиентов на кадр. Рисовать сложением (globalCompositeOperation 'lighter'): пятно
 * светится поверх картинки, ночью — особенно.
 */
const SIZE = 64;
const cache = new Map<string, HTMLCanvasElement>();

/** Пятно цвета rgb ('r,g,b'): с белым горячим ядром (core) или ровное — от цвета к прозрачному. */
export function glowSprite(rgb: string, core = true): HTMLCanvasElement {
  const key = core ? rgb : `${rgb}|soft`;
  let c = cache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const g = c.getContext('2d')!;
  const h = SIZE / 2;
  const grad = g.createRadialGradient(h, h, 0, h, h, h);
  if (core) {
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.14, `rgba(${rgb},0.95)`);
    grad.addColorStop(0.4, `rgba(${rgb},0.32)`);
  } else {
    grad.addColorStop(0, `rgba(${rgb},0.7)`);
    grad.addColorStop(0.45, `rgba(${rgb},0.25)`);
  }
  grad.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, SIZE, SIZE);
  cache.set(key, c);
  return c;
}

/** Нарисовать пятно радиусом r px экрана в (x, y) — прозрачность и режим смешения задаёт вызывающий. */
export function drawGlow(ctx: CanvasRenderingContext2D, sprite: HTMLCanvasElement, x: number, y: number, r: number): void {
  ctx.drawImage(sprite, x - r, y - r, r * 2, r * 2);
}

/**
 * Комки клуба дыма (доля полуразмера): смещение x, y и радиус пятна. Три комковатых вида — клубы не одинаковые;
 * последний (ROUND_PUFF) — круглый, для мелкой пыли и дымка (комки на малом размере читаются «цветочком»).
 */
const PUFFS: readonly (readonly (readonly [number, number, number])[])[] = [
  [[0, 0.04, 0.6], [0.3, -0.22, 0.44], [-0.32, 0.1, 0.42], [0.08, 0.36, 0.38], [-0.16, -0.3, 0.36]],
  [[0.04, 0, 0.58], [-0.3, -0.18, 0.46], [0.34, 0.14, 0.4], [-0.12, 0.34, 0.36], [0.2, -0.34, 0.32]],
  [[-0.04, 0.02, 0.62], [0.26, 0.26, 0.42], [-0.28, -0.24, 0.4], [0.34, -0.16, 0.34], [-0.36, 0.26, 0.3]],
  [[0, 0, 0.95]],
];
/** Комковатых видов (0..PUFF_VARIANTS-1); круглый — ROUND_PUFF. */
export const PUFF_VARIANTS = PUFFS.length - 1;
export const ROUND_PUFF = PUFFS.length - 1;
const puffCache = new Map<string, HTMLCanvasElement>();

/**
 * Клуб дыма (пыли, пламени) цвета rgb: несколько мягких пятен внахлёст — плотная середина, комковатый тающий край.
 * Рисовать обычным смешением (пламя — можно сложением); variant — какой из видов (0..PUFF_VARIANTS-1).
 */
export function puffSprite(rgb: string, variant = 0): HTMLCanvasElement {
  const key = `${rgb}|${variant}`;
  let c = puffCache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const g = c.getContext('2d')!;
  const h = SIZE / 2;
  for (const [bx, by, br] of PUFFS[variant % PUFFS.length]) {
    const x = h + bx * h;
    const y = h + by * h;
    const grad = g.createRadialGradient(x, y, 0, x, y, br * h);
    grad.addColorStop(0, `rgba(${rgb},0.62)`);
    grad.addColorStop(0.55, `rgba(${rgb},0.34)`);
    grad.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, SIZE, SIZE);
  }
  puffCache.set(key, c);
  return c;
}
