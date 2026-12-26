/**
 * Кирпичики синтеза звука: чистый счёт по массивам отсчётов, без WebAudio и DOM (тесты считают звуки в Node).
 * Случайность своя, от числа (Noise): один и тот же звук при каждом запуске одинаков; игровую не трогает.
 */
export class Noise {
  private s: number;

  constructor(seed: number) {
    this.s = (seed * 2654435761) >>> 0 || 1;
  }

  /** 0..1 */
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** −1..1 */
  bi(): number {
    return this.next() * 2 - 1;
  }

  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
}

export type Buf = Float32Array<ArrayBuffer>;

export const buf = (sec: number, sr: number): Buf => new Float32Array(Math.max(1, Math.round(sec * sr)));

/** Белый шум. */
export function white(sec: number, sr: number, rnd: Noise): Buf {
  const out = buf(sec, sr);
  for (let i = 0; i < out.length; i++) out[i] = rnd.bi();
  return out;
}

/**
 * Розовый шум: поровну энергии на октаву (фильтр Пола Келлета). Выхлоп, пламя, ветер звучат так; белый — только шипит.
 */
export function pink(sec: number, sr: number, rnd: Noise): Buf {
  const out = buf(sec, sr);
  let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < out.length; i++) {
    const w = rnd.bi();
    b0 = 0.99765 * b0 + w * 0.099046;
    b1 = 0.963 * b1 + w * 0.2965164;
    b2 = 0.57 * b2 + w * 1.0526913;
    out[i] = (b0 + b1 + b2 + w * 0.1848) * 0.42;
  }
  return out;
}

/** Прибавить src к dst с отсчёта at секунд. */
export function mix(dst: Buf, src: Buf, gain = 1, at = 0, sr = 1): Buf {
  const o = Math.round(at * sr);
  const from = Math.max(0, -o);
  const to = Math.min(src.length, dst.length - o);
  for (let i = from; i < to; i++) dst[i + o] += src[i] * gain;
  return dst;
}

export type FilterKind = 'low' | 'high' | 'band';

/**
 * Фильтр второго порядка на месте (RBJ). Срез — число или функция времени (с): тогда коэффициенты пересчитываются
 * раз в 32 отсчёта.
 */
export function filter(x: Buf, sr: number, kind: FilterKind, freq: number | ((t: number) => number), q = 0.707): Buf {
  const vary = typeof freq === 'function';
  let b0 = 0, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
  const set = (f: number) => {
    const w = (2 * Math.PI * Math.max(10, Math.min(sr * 0.47, f))) / sr;
    const c = Math.cos(w);
    const al = Math.sin(w) / (2 * q);
    const a0 = 1 + al;
    if (kind === 'low') {
      b1 = (1 - c) / a0;
      b0 = b2 = b1 / 2;
    } else if (kind === 'high') {
      b1 = -(1 + c) / a0;
      b0 = b2 = -b1 / 2;
    } else {
      b0 = al / a0;
      b1 = 0;
      b2 = -b0;
    }
    a1 = (-2 * c) / a0;
    a2 = (1 - al) / a0;
  };
  set(vary ? freq(0) : freq);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    if (vary && (i & 31) === 0) set((freq as (t: number) => number)(i / sr));
    const v = x[i];
    const y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = v;
    y2 = y1;
    y1 = y;
    x[i] = y;
  }
  return x;
}

/** Полоса: верхний и нижний срез подряд. */
export const bandLimit = (x: Buf, sr: number, lo: number, hi: number): Buf => filter(filter(x, sr, 'high', lo), sr, 'low', hi);

/** Умножить на огибающую: нарастание attack с, потом спад — сумма экспонент [доля, постоянная времени с]. */
export function decay(x: Buf, sr: number, attack: number, parts: readonly (readonly [number, number])[]): Buf {
  const n = Math.max(1, attack * sr);
  const k = parts.map(([, tau]) => Math.exp(-1 / (tau * sr)));
  const a = parts.map(([g]) => g);
  for (let i = 0; i < x.length; i++) {
    let e = 0;
    for (let j = 0; j < a.length; j++) {
      e += a[j];
      if (i >= n) a[j] *= k[j];
    }
    x[i] *= i < n ? e * (i / n) : e;
  }
  return x;
}

/** Умножить на произвольную огибающую от времени (с). */
export function shape(x: Buf, sr: number, f: (t: number) => number): Buf {
  let e = f(0);
  for (let i = 0; i < x.length; i += 32) {
    const next = f((i + 32) / sr);
    const d = (next - e) / 32;
    for (let j = i, v = e; j < Math.min(x.length, i + 32); j++, v += d) x[j] *= v;
    e = next;
  }
  return x;
}

/**
 * Ударная волна (Фридлендер): скачок давления, спад за T с и пологая фаза разрежения. Именно она, а не шум, и есть
 * хлопок выстрела: короче волна — звонче (пистолет), длиннее — гулче (дробовик, взрыв). Амплитуда может быть
 * отрицательной (отражение с переворотом).
 */
export function wave(out: Buf, sr: number, at: number, amp: number, T: number, b = 1.6): void {
  const i0 = Math.round(at * sr);
  const n = Math.min(out.length - i0, Math.ceil(T * 6 * sr));
  // Фронт — за 2 отсчёта: идеальный скачок звенел бы зеркальными частотами.
  for (let i = Math.max(0, -i0); i < n; i++) {
    const t = i / (T * sr);
    const front = i === 0 ? 0.45 : 1;
    out[i0 + i] += amp * front * (1 - t) * Math.exp(-b * t);
  }
}

/**
 * Рой отражений: копии ударной волны, рассеянные по времени, с падающей густотой и громкостью; чем позже копия — тем
 * она шире (верха съедены стенами и воздухом). Так звучит хлопок среди домов: не гладкий шум, а зернистая россыпь.
 */
export function swarm(
  out: Buf,
  sr: number,
  rnd: Noise,
  o: { from: number; to: number; rate: number; amp: number; tau: number; T: number; widen: number; b?: number },
): void {
  let t = o.from;
  while (t < o.to) {
    const k = t - o.from;
    const a = o.amp * Math.exp(-k / o.tau) * (0.25 + 0.75 * rnd.next());
    wave(out, sr, t, rnd.next() < 0.5 ? a : -a, o.T * (1 + k * o.widen) * rnd.range(0.75, 1.3), o.b ?? 1.6);
    t += -Math.log(1 - rnd.next() * 0.999) / (o.rate / (1 + k * 6));
  }
}

/** Затухающие моды (металл, дерево, стекло): [частота Гц, громкость, время спада с]. */
export function modes(out: Buf, sr: number, at: number, gain: number, list: readonly (readonly [number, number, number])[], tune = 1): void {
  const i0 = Math.round(at * sr);
  for (const [f, a, tau] of list) {
    const w = (2 * Math.PI * f * tune) / sr;
    if (w > Math.PI * 0.92) continue;
    const r = Math.exp(-1 / (tau * sr));
    const c = 2 * r * Math.cos(w);
    const r2 = r * r;
    let y1 = 0;
    let y2 = -Math.sin(w) * a * gain / r;
    const n = Math.min(out.length - i0, Math.ceil(tau * 7 * sr));
    for (let i = 0; i < n; i++) {
      const y = c * y1 - r2 * y2;
      y2 = y1;
      y1 = y;
      if (i0 + i >= 0) out[i0 + i] += y;
    }
  }
}

/** Тон, скользящий от f0 к f1 (постоянная времени tau с), с плавным фронтом и спадом. */
export function sweep(out: Buf, sr: number, at: number, gain: number, f0: number, f1: number, tau: number, attack: number, fall: number): void {
  const i0 = Math.round(at * sr);
  let ph = 0;
  for (let i = Math.max(0, i0); i < out.length; i++) {
    const t = (i - i0) / sr;
    const f = f1 + (f0 - f1) * Math.exp(-t / tau);
    ph += (2 * Math.PI * f) / sr;
    const e = Math.exp(-t / fall);
    if (t > attack && e < 0.0005) break;
    out[i] += Math.sin(ph) * gain * e * (t < attack ? 0.5 - 0.5 * Math.cos((Math.PI * t) / attack) : 1);
  }
}

/**
 * Зёрна: россыпь коротких щелчков полосового шума (гравий, крошка, осколки, треск) — rate в секунду, громкость зерна
 * по env(t), частоты lo..hi.
 */
export function grains(
  out: Buf,
  sr: number,
  rnd: Noise,
  o: { from: number; to: number; rate: number; gain: number; lo: number; hi: number; len: readonly [number, number]; env?: (t: number) => number },
): void {
  let t = o.from;
  for (;;) {
    t += -Math.log(1 - rnd.next() * 0.999) / o.rate;
    if (t >= o.to) return;
    const f = o.lo * Math.pow(o.hi / o.lo, rnd.next());
    const tau = rnd.range(o.len[0], o.len[1]);
    // Кубы: много тихих зёрен и редкие громкие — как в настоящей россыпи.
    const g = o.gain * rnd.next() ** 3 * (o.env ? o.env(t) : 1);
    if (g < 1e-4) continue;
    modes(out, sr, t, g, [[f, 1, tau], [f * rnd.range(1.4, 2.3), 0.5, tau * 0.6]]);
  }
}

/**
 * Низкий удар взрыва: полоса шума вокруг скользящего низкого тона (сам тон — малой долей). Один чистый тон звучал бы
 * как бочка ударной установки, а не как выстрел.
 */
export function punch(out: Buf, sr: number, rnd: Noise, at: number, gain: number, f0: number, f1: number, fall: number): void {
  const x = white(Math.min(out.length / sr - at, fall * 8), sr, rnd);
  filter(x, sr, 'low', (t) => f1 * 1.5 + (f0 * 2.2 - f1 * 1.5) * Math.exp(-t / (fall * 0.6)), 0.8);
  filter(x, sr, 'high', f1 * 0.6);
  // Узкая полоса шума тихая — поднять до громкости тона.
  const lift = Math.sqrt(sr / (f0 + f1)) * 0.5;
  decay(x, sr, 0.0012, [[lift, fall * 0.55], [lift * 0.25, fall * 1.3]]);
  mix(out, x, gain, at, sr);
  sweep(out, sr, at, gain * 0.28, f0, f1, fall * 0.35, 0.0016, fall * 0.5);
}

/** Мягкое насыщение (перегруз микрофона и уха): drive 1 — почти нет, 4 — плотный «прижатый» хлопок. */
export function saturate(x: Buf, drive: number): Buf {
  const k = 1 / Math.tanh(drive);
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * drive) * k;
  return x;
}

export function peakOf(list: readonly Buf[]): number {
  let p = 0;
  for (const x of list) for (let i = 0; i < x.length; i++) p = Math.max(p, Math.abs(x[i]));
  return p;
}

/** Пик — к заданному, конец — плавно в ноль (без щелчка), постоянная составляющая снята заранее фильтром. */
export function finish(list: Buf[], sr: number, peak = 1, tail = 0.03): Buf[] {
  const p = peakOf(list);
  const g = p > 0 ? peak / p : 0;
  for (const x of list) {
    const n = Math.min(x.length, Math.round(tail * sr));
    for (let i = 0; i < x.length; i++) x[i] *= g;
    for (let i = 0; i < n; i++) x[x.length - 1 - i] *= i / n;
  }
  return list;
}

/** Бесшовная петля: конец переплавлен в начало (кроссфейд равной мощности) — возвращает буфер короче на fade с. */
export function loop(x: Buf, sr: number, fade: number): Buf {
  const n = Math.min(Math.floor(x.length / 2), Math.round(fade * sr));
  const out = x.slice(0, x.length - n);
  for (let i = 0; i < n; i++) {
    const k = i / n;
    out[i] = x[i] * Math.sin((k * Math.PI) / 2) + x[out.length + i] * Math.cos((k * Math.PI) / 2);
  }
  return out;
}
