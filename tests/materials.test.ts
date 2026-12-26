import { describe, expect, test } from 'vitest';
import { MATERIALS, type MaterialId } from '../src/config/materials';
import { materialAt } from '../src/world/materials';

const ids = Object.keys(MATERIALS.defs) as MaterialId[];

/** Рисунок листа целиком, как его печёт materialSheet. */
function sheet(id: MaterialId): { n: number; v: Float64Array } {
  const n = MATERIALS.defs[id].size;
  const v = new Float64Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) v[y * n + x] = materialAt(id, x, y);
  return { n, v };
}

describe('текстуры покрытий', () => {
  test('камни и ячейки укладываются в лист целиком — у повтора нет разрезанных камней', () => {
    for (const id of ['setts', 'avenue'] as const) {
      const n = MATERIALS.defs[id].size;
      const [w, h] = MATERIALS.stone[id];
      expect(n % w, `${id}: ширина`).toBe(0);
      // Ряды вразбежку: чётное число рядов, иначе сдвиг не сойдётся.
      expect(n % (h * 2), `${id}: ряды`).toBe(0);
    }
    expect(MATERIALS.defs.cobble.size % MATERIALS.cell).toBe(0);
  });

  test.each(ids)('%s: шов листа не заметнее соседних пикселей, рисунок виден и не выбивается', (id) => {
    const { n, v } = sheet(id);
    let mean = 0;
    let max = 0;
    for (const a of v) {
      expect(Number.isFinite(a)).toBe(true);
      mean += a / v.length;
      max = Math.max(max, Math.abs(a));
    }
    let dev = 0;
    for (const a of v) dev += (a - mean) ** 2 / v.length;
    expect(Math.sqrt(dev)).toBeGreaterThan(0.05);
    expect(max).toBeLessThan(1.6);
    // Перепад через край листа — как между любыми соседними столбцами и рядами.
    const step = (f: (k: number, i: number) => number, k: number): number => {
      let s = 0;
      for (let i = 0; i < n; i++) s += Math.abs(f(k, i) - f((k + 1) % n, i)) / n;
      return s;
    };
    for (const f of [(k: number, i: number) => v[i * n + k], (k: number, i: number) => v[k * n + i]]) {
      let worst = 0;
      for (let k = 0; k < n - 1; k++) worst = Math.max(worst, step(f, k));
      expect(step(f, n - 1)).toBeLessThanOrEqual(worst * 1.05);
    }
  });

  test('рисунок один и тот же всегда: без случайности', () => {
    for (const id of ids) for (const [x, y] of [[0, 0], [17, 93], [101, 5]]) expect(materialAt(id, x, y)).toBe(materialAt(id, x, y));
  });
});
