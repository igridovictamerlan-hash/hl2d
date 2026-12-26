/** Тайлящийся мягкий шум (облака, туман погоды): сумма октав сглаженного значения на решётке с переносом краёв. */
export function cloudNoise(n: number, octaves: number, seed: number): Float32Array {
  const out = new Float32Array(n * n);
  let amp = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const g = 4 << o;
    const val = new Float32Array(g * g);
    let h = (seed + o * 0x9e3779b1) >>> 0;
    for (let i = 0; i < g * g; i++) {
      h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
      h = (h ^ Math.imul(h ^ (h >>> 12), 0x297a2d39)) >>> 0;
      val[i] = (h >>> 8) / 16777216;
    }
    for (let y = 0; y < n; y++) {
      const fy = (y / n) * g;
      const y0 = Math.floor(fy);
      const ty = fy - y0;
      const sy = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < n; x++) {
        const fx = (x / n) * g;
        const x0 = Math.floor(fx);
        const tx = fx - x0;
        const sx = tx * tx * (3 - 2 * tx);
        const a = val[(y0 % g) * g + (x0 % g)];
        const b = val[(y0 % g) * g + ((x0 + 1) % g)];
        const c = val[((y0 + 1) % g) * g + (x0 % g)];
        const d = val[((y0 + 1) % g) * g + ((x0 + 1) % g)];
        out[y * n + x] += amp * (a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy);
      }
    }
    total += amp;
    amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}
