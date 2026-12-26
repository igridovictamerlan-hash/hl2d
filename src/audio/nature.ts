import { bandLimit, buf, decay, filter, finish, grains, loop, mix, modes, saturate, shape, swarm, sweep, wave, white, type Buf, type Noise } from './dsp';

/** Фон: ветер, дождь, вода, огонь, винты, птицы и сверчки, гром — и отклики мест (эхо улицы, комнаты, коллектора). */

type Recipe = (sr: number, rnd: Noise) => Buf[];

/** Медленная случайная волна 0..1: точки раз в step с, между ними — плавно. */
function drift(rnd: Noise, len: number, step: number): (t: number) => number {
  const n = Math.ceil(len / step) + 2;
  const p = Array.from({ length: n }, () => rnd.next());
  return (t) => {
    const u = Math.max(0, t / step);
    const i = Math.min(n - 2, Math.floor(u));
    const k = u - i;
    const s = k * k * (3 - 2 * k);
    return p[i] + (p[i + 1] - p[i]) * s;
  };
}

/** Петля из двух каналов: общий рецепт, у каждого уха своя случайность. */
const stereoLoop = (fade: number, f: (sr: number, rnd: Noise, ear: number, shared: Noise) => Buf): Recipe => (sr, rnd) => {
  const seed = Math.floor(rnd.next() * 1e6) + 1;
  const list = [0, 1].map((ear) => loop(f(sr, new (rnd.constructor as new (s: number) => Noise)(seed + 77 * (ear + 1)), ear, new (rnd.constructor as new (s: number) => Noise)(seed)), sr, fade));
  return finish(list, sr, 1, 0);
};

/** Ветер в улицах: широкий шум с плывущим срезом и тихий подвыв в щелях. */
export const wind: Recipe = stereoLoop(2, (sr, rnd, _ear, shared) => {
  const len = 17;
  const gust = drift(shared, len, 1.7);
  const fine = drift(rnd, len, 0.45);
  const x = white(len, sr, rnd);
  filter(x, sr, 'low', (t) => 170 + 520 * gust(t) + 130 * fine(t), 0.6);
  filter(x, sr, 'high', 55);
  shape(x, sr, (t) => 0.3 + 0.7 * gust(t) ** 1.5 + 0.12 * fine(t));
  const howl = white(len, sr, rnd);
  filter(howl, sr, 'band', (t) => 430 + 260 * gust(t), 14);
  shape(howl, sr, (t) => gust(t) ** 3);
  mix(x, howl, 0.8);
  const leaf = white(len, sr, rnd);
  bandLimit(leaf, sr, 2400, 7000);
  shape(leaf, sr, (t) => gust(t) ** 2.6 * (0.5 + 0.5 * fine(t)));
  mix(x, leaf, 0.06);
  return x;
});

/** Дождь на улице: ровный шелест, отдельные капли по камню и бульканье в лужах. */
export const rain: Recipe = stereoLoop(0.6, (sr, rnd) => {
  const len = 6.6;
  const x = white(len, sr, rnd);
  bandLimit(x, sr, 700, 8500);
  filter(x, sr, 'low', 6500, 0.5);
  const k = drift(rnd, len, 0.3);
  shape(x, sr, (t) => 0.3 + 0.08 * k(t));
  grains(x, sr, rnd, { from: 0, to: len, rate: 900, gain: 0.85, lo: 1500, hi: 9000, len: [0.0003, 0.0016] });
  for (let t = 0; t < len; t += rnd.range(0.02, 0.16)) {
    const f = rnd.range(700, 2100);
    sweep(x, sr, t, 0.2 * rnd.next() ** 2, f, f * rnd.range(1.2, 1.8), 0.012, 0.001, rnd.range(0.004, 0.014));
  }
  return x;
});

/** Дождь над крышей: из комнаты — глухая дробь и вода в жёлобе. */
export const rainRoof: Recipe = stereoLoop(0.6, (sr, rnd) => {
  const len = 6.6;
  const x = white(len, sr, rnd);
  bandLimit(x, sr, 110, 900);
  shape(x, sr, () => 0.5);
  grains(x, sr, rnd, { from: 0, to: len, rate: 320, gain: 1, lo: 190, hi: 1300, len: [0.0015, 0.006] });
  const gutter = white(len, sr, rnd);
  const k = drift(rnd, len, 0.12);
  filter(gutter, sr, 'band', (t) => 700 + 700 * k(t), 2.4);
  mix(x, gutter, 0.22);
  return filter(x, sr, 'low', 2200);
});

/** Большая вода (водохранилище, водосброс): низкий рёв и шипение пены. */
export const water: Recipe = stereoLoop(1, (sr, rnd) => {
  const len = 10;
  const a = drift(rnd, len, 0.7);
  const b = drift(rnd, len, 0.16);
  const x = white(len, sr, rnd);
  filter(x, sr, 'low', (t) => 420 + 380 * a(t), 0.6);
  filter(x, sr, 'high', 60);
  shape(x, sr, (t) => 0.65 + 0.35 * a(t));
  const foam = white(len, sr, rnd);
  filter(foam, sr, 'band', (t) => 1500 + 1300 * b(t), 0.8);
  shape(foam, sr, (t) => 0.2 + 0.5 * b(t) * a(t));
  return mix(x, foam, 0.28);
});

/** Коллектор: сквозняк в трубе и ручей по лотку. */
export const sewer: Recipe = stereoLoop(1, (sr, rnd, _ear, shared) => {
  const len = 10;
  const a = drift(shared, len, 2);
  const x = white(len, sr, rnd);
  filter(x, sr, 'band', (t) => 115 + 34 * a(t), 2.2);
  const stream = white(len, sr, rnd);
  const b = drift(rnd, len, 0.09);
  filter(stream, sr, 'band', (t) => 620 + 900 * b(t), 3);
  shape(stream, sr, (t) => 0.35 + 0.65 * b(t));
  mix(x, stream, 0.1);
  for (let t = 0; t < len; t += rnd.range(0.02, 0.2)) {
    const f = rnd.range(380, 1200);
    sweep(x, sr, t, 0.035 * rnd.next(), f, f * rnd.range(1.3, 2), 0.02, 0.003, rnd.range(0.008, 0.025));
  }
  return x;
});

/** Костёр и бочка: гул тяги, треск смолы и редкие громкие щелчки. */
export const fire: Recipe = stereoLoop(0.8, (sr, rnd) => {
  const len = 8.8;
  const f = drift(rnd, len, 0.11);
  const x = white(len, sr, rnd);
  bandLimit(x, sr, 60, 420);
  shape(x, sr, (t) => 0.35 + 0.65 * f(t));
  const hiss = white(len, sr, rnd);
  bandLimit(hiss, sr, 1500, 6500);
  shape(hiss, sr, (t) => 0.03 + 0.05 * f(t));
  mix(x, hiss, 1);
  grains(x, sr, rnd, { from: 0, to: len, rate: 34, gain: 1.4, lo: 900, hi: 6500, len: [0.0004, 0.0022] });
  for (let t = rnd.range(0.2, 0.8); t < len; t += rnd.range(0.3, 1.5)) {
    const g = rnd.range(0.35, 1.1);
    wave(x, sr, t, g, 0.00025);
    modes(x, sr, t, g * 0.4, [[rnd.range(700, 1500), 1, 0.004], [rnd.range(2000, 3600), 0.6, 0.0025]]);
  }
  return x;
});

/** Вертолёт: шлепки лопастей (11 в секунду), вой турбины и рёв потока. Петля — целое число оборотов. */
export const heli: Recipe = (sr, rnd) => {
  const beat = 1 / 11;
  const len = beat * 33;
  const list = [0, 1].map(() => {
    const x = buf(len, sr);
    const slap = (t: number) => {
      const k = (t % beat) / beat;
      return 0.2 + 0.8 * Math.exp(-k / 0.2) * Math.min(1, k / 0.04);
    };
    const air = white(len, sr, rnd);
    bandLimit(air, sr, 70, 900);
    shape(air, sr, slap);
    mix(x, air, 1);
    const top = white(len, sr, rnd);
    bandLimit(top, sr, 1200, 5000);
    shape(top, sr, (t) => 0.5 + 0.5 * slap(t));
    mix(x, top, 0.1);
    for (let k = 0; k < 33; k++) wave(x, sr, k * beat + 0.003, 0.75 * (k % 3 === 0 ? 1 : 0.8), 0.0055);
    // Турбина: ряд тонов, целое число периодов на петлю.
    for (const [f, g] of [[1247, 0.035], [2495, 0.02], [3120, 0.012]]) {
      const w = (2 * Math.PI * Math.round(f * len)) / len;
      for (let i = 0; i < x.length; i++) x[i] += Math.sin((w * i) / sr) * g;
    }
    return x;
  });
  return finish(list, sr, 1, 0);
};

/** Грузовой корабль над складом: низкий многоголосый гул с биениями и шум двигателей. */
export const ship: Recipe = (sr, rnd) => {
  const len = 8;
  const tones = [[46, 1], [46.75, 0.8], [92.5, 0.5], [93.375, 0.4], [138.5, 0.26], [185, 0.14], [277.5, 0.07]] as const;
  const list = [0, 1].map((ear) => {
    const x = buf(len, sr);
    const ph = rnd.range(0, 6);
    for (const [f, g] of tones) {
      // Частоты кратны 1/8 Гц — петля без шва.
      for (let i = 0; i < x.length; i++) x[i] += Math.sin((2 * Math.PI * f * i) / sr + ph * (ear + 1)) * g * 0.4;
    }
    const air = loop(filter(white(len + 1, sr, rnd), sr, 'low', 420, 0.6), sr, 1);
    mix(x, air, 1.6);
    return x;
  });
  return finish(list, sr, 1, 0);
};

/** Город за домами: далёкий неразборчивый гул. */
export const city: Recipe = stereoLoop(1.5, (sr, rnd, _ear, shared) => {
  const len = 12.5;
  const a = drift(shared, len, 1.3);
  const x = white(len, sr, rnd);
  bandLimit(x, sr, 45, 210);
  shape(x, sr, (t) => 0.6 + 0.4 * a(t));
  const mid = white(len, sr, rnd);
  bandLimit(mid, sr, 260, 900);
  shape(mid, sr, (t) => 0.3 + 0.7 * a(t) ** 2);
  return mix(x, mid, 0.13);
});

/** Сверчки: каждый — очереди по 3–4 коротких импульса на своей частоте, вразнобой. */
export const crickets: Recipe = (sr, rnd) => {
  const len = 7;
  const out = [buf(len, sr), buf(len, sr)];
  for (let n = 0; n < 6; n++) {
    const f = rnd.range(4150, 5000);
    const g = rnd.range(0.15, 1);
    const pan = rnd.next();
    const pulses = rnd.next() < 0.5 ? 3 : 4;
    const count = Math.round(len / rnd.range(0.52, 0.8));
    const every = len / count;
    const shift = rnd.next() * every * 0.6;
    for (let c = 0; c < count; c++) {
      if (rnd.next() < 0.08) continue;
      for (let p = 0; p < pulses; p++) {
        const i0 = Math.round((shift + c * every + p * 0.029) * sr);
        const m = Math.round(0.017 * sr);
        const a = g * (0.6 + (0.4 * (p + 1)) / pulses);
        for (let i = 0; i < m && i0 + i < out[0].length; i++) {
          const v = Math.sin((2 * Math.PI * f * i) / sr) * Math.sin((Math.PI * i) / m) ** 1.3 * a;
          out[0][i0 + i] += v * (1 - pan);
          out[1][i0 + i] += v * pan;
        }
      }
    }
  }
  return finish(out, sr, 1, 0);
};

/** Птичий голос: слоги [с какой частоты, на какую, длительность с, пауза после с], обертон тихий. */
function chirp(x: Buf, sr: number, at: number, gain: number, f0: number, f1: number, dur: number, curve: number, buzz = 0): void {
  const i0 = Math.round(at * sr);
  const n = Math.round(dur * sr);
  let ph = 0;
  for (let i = 0; i < n && i0 + i < x.length; i++) {
    const k = i / n;
    const f = f0 + (f1 - f0) * k + curve * Math.sin(Math.PI * k);
    ph += (2 * Math.PI * f) / sr;
    const e = Math.sin(Math.PI * Math.min(1, k * 1.15) ** 0.6) ** 1.2;
    const am = buzz ? 0.6 + 0.4 * Math.sin(2 * Math.PI * buzz * (i / sr)) : 1;
    x[i0 + i] += (Math.sin(ph) + 0.12 * Math.sin(2 * ph)) * Math.max(0, e) * gain * am;
  }
}

/** Воробьи: чириканье парами и тройками. */
export const sparrow: Recipe = (sr, rnd) => {
  const x = buf(1.6, sr);
  const base = rnd.range(3300, 4300);
  let t = 0.01;
  const n = 2 + Math.floor(rnd.next() * 4);
  for (let k = 0; k < n; k++) {
    const d = rnd.range(0.06, 0.1);
    chirp(x, sr, t, rnd.range(0.6, 1), base * rnd.range(1.05, 1.3), base * rnd.range(0.75, 0.95), d, rnd.range(-300, 900), rnd.next() < 0.4 ? 95 : 0);
    t += d + rnd.range(0.07, 0.24);
  }
  return finish([x], sr, 1, 0.05);
};

/** Синица: «ци-ци-пи» — две ноты по кругу. */
export const titmouse: Recipe = (sr, rnd) => {
  const x = buf(1.7, sr);
  const hi = rnd.range(5200, 6000);
  const lo = hi * rnd.range(0.7, 0.78);
  let t = 0.01;
  for (let k = 0; k < 3; k++) {
    chirp(x, sr, t, 1, hi, hi * 0.97, 0.1, 60);
    chirp(x, sr, t + 0.16, 0.85, lo, lo * 0.98, 0.14, 40);
    t += 0.38 + rnd.range(0, 0.05);
  }
  return finish([x], sr, 1, 0.05);
};

/** Ворона: хриплое «кар» — пила с дрожью через полосы гортани. */
export const crow: Recipe = (sr, rnd) => {
  const n = 2 + Math.floor(rnd.next() * 2);
  const x = buf(0.2 + n * 0.55, sr);
  const f0 = rnd.range(470, 560);
  for (let k = 0; k < n; k++) {
    const dur = rnd.range(0.26, 0.36);
    const src = buf(dur, sr);
    let ph = 0;
    for (let i = 0; i < src.length; i++) {
      const u = i / src.length;
      const f = f0 * (1 + 0.16 * Math.sin(Math.PI * Math.min(1, u * 1.6)) - 0.14 * u) * (1 + 0.035 * rnd.bi());
      ph += f / sr;
      src[i] = (2 * (ph % 1) - 1) * (0.72 + 0.28 * Math.sin(2 * Math.PI * 62 * (i / sr))) + rnd.bi() * 0.28;
    }
    const a = filter(src.slice(), sr, 'band', 1180, 2.6);
    const b = filter(src.slice(), sr, 'band', 1850, 3.2);
    const c = filter(src, sr, 'band', 2900, 3);
    mix(a, b, 0.8);
    mix(a, c, 0.35);
    shape(a, sr, (t) => Math.min(1, t / 0.03) * Math.min(1, Math.max(0, dur - t) / 0.09));
    mix(x, a, rnd.range(0.8, 1), 0.02 + k * rnd.range(0.46, 0.54), sr);
  }
  return finish([x], sr, 1, 0.05);
};

/** Капля в коллекторе: «кап» с уходом вверх. */
export const drip: Recipe = (sr, rnd) => {
  const x = buf(0.3, sr);
  const f = rnd.range(650, 1500);
  wave(x, sr, 0.001, 0.25, 0.0002);
  sweep(x, sr, 0.004, 1, f, f * rnd.range(1.35, 1.8), 0.018, 0.002, rnd.range(0.014, 0.035));
  if (rnd.next() < 0.5) sweep(x, sr, rnd.range(0.05, 0.12), 0.35, f * 1.4, f * 2, 0.015, 0.002, 0.012);
  return finish([x], sr, 1, 0.05);
};

/** Гром: близкий — с сухим треском разряда в начале, дальний — одни раскаты. */
export const thunder = (close: boolean): Recipe => (sr, rnd) => {
  const len = 8;
  const peals = Array.from({ length: 6 }, (_, k) => ({ at: (k === 0 ? 0.02 : rnd.range(0.15, 4.2)), g: k === 0 ? 1 : rnd.range(0.25, 0.8), tau: rnd.range(0.35, 1.1), pan: rnd.bi() * 0.6 }));
  return finish(
    [0, 1].map((ear) => {
      const x = buf(len, sr);
      if (close) {
        for (let k = 0; k < 7; k++) swarm(x, sr, rnd, { from: 0.02 + k * rnd.range(0.02, 0.09), to: 0.02 + k * 0.1 + 0.35, rate: 1500, amp: 0.9, tau: 0.06, T: 0.0011, widen: 10 });
      }
      for (const p of peals) {
        const n = white(len - p.at, sr, rnd);
        filter(n, sr, 'low', (t) => (close ? 260 : 130) * Math.exp(-t / 2.4) + 60, 0.6);
        filter(n, sr, 'high', 26);
        const w = drift(rnd, len, 0.13);
        shape(n, sr, (t) => Math.min(1, t / (close ? 0.05 : 0.35)) * Math.exp(-t / p.tau) * (0.35 + 0.65 * w(t)));
        mix(x, n, 4.2 * p.g * (ear ? 1 + p.pan : 1 - p.pan), p.at, sr);
      }
      return saturate(x, 0.8);
    }),
    sr, 1, 0.8,
  );
};

// ——— Отклики мест (свёртка) ———

/**
 * Отклик: первые отражения — отдельными ударами early [задержка с, громкость], дальше — шум, у которого каждая полоса
 * частот стихает за своё время ([верх полосы Гц, время спада на 60 дБ с, громкость]): верха съедаются первыми.
 */
function impulse(sr: number, rnd: Noise, len: number, early: readonly (readonly [number, number])[], bands: readonly (readonly [number, number, number, number])[], onset: number): Buf[] {
  const out = [0, 1].map((ear) => {
    const x = buf(len, sr);
    for (const [at, g] of early) wave(x, sr, at * (ear ? 1.04 : 0.97) + rnd.range(0, 0.0012), g * rnd.range(0.7, 1.1), 0.00012 + at * 0.0012, 1);
    for (const [lo, hi, rt, g] of bands) {
      const n = white(len, sr, rnd);
      bandLimit(n, sr, lo, hi);
      const tau = rt / 6.9;
      shape(n, sr, (t) => g * Math.min(1, t / onset) * Math.exp(-t / tau));
      mix(x, n);
    }
    return x;
  });
  return finish(out, sr, 0.9, 0.05);
}

/** Улица между домами: хлопок мечется между фасадами (частые чёткие отражения) и гаснет за полторы секунды. */
export const irStreet: Recipe = (sr, rnd) =>
  impulse(sr, rnd, 1.7, [[0.021, 0.8], [0.037, -0.65], [0.058, 0.6], [0.083, -0.46], [0.109, 0.42], [0.142, 0.34], [0.187, -0.28], [0.241, 0.24], [0.32, 0.16]],
    [[60, 260, 1.9, 0.5], [260, 1200, 1.5, 0.34], [1200, 4000, 0.95, 0.2], [4000, 11000, 0.45, 0.12]], 0.03);

/** Открытое место в долине: почти сухо, зато с запозданием отвечают склоны. */
export const irOpen: Recipe = (sr, rnd) => {
  const out = impulse(sr, rnd, 2.6, [[0.012, 0.35]], [[50, 300, 2.6, 0.2], [300, 1300, 1.7, 0.1], [1300, 3500, 0.7, 0.03]], 0.09);
  for (const at of [0.34, 0.61, 0.97, 1.45]) {
    for (const x of out) swarm(x, sr, rnd, { from: at + rnd.range(0, 0.03), to: at + 0.35, rate: 700, amp: 0.3 * Math.exp(-at * 0.9), tau: 0.07, T: 0.0012 + at * 0.0012, widen: 5 });
  }
  return finish(out, sr, 0.9, 0.2);
};

/** Россыпь одного отражения (GunEcho): фасад с окнами или склон отвечает чётким фронтом и коротким рассеянным хвостом. */
export const irSmear: Recipe = (sr, rnd) =>
  finish([0, 1].map(() => {
    const x = buf(0.6, sr);
    wave(x, sr, 0.001 + rnd.range(0, 0.0008), 1, 0.00025, 1);
    swarm(x, sr, rnd, { from: 0.003, to: 0.5, rate: 1500, amp: 0.42, tau: 0.07, T: 0.0003, widen: 9 });
    return x;
  }), sr, 0.9, 0.08);

/** Комната: плотно, коротко и громко. */
export const irRoom: Recipe = (sr, rnd) =>
  impulse(sr, rnd, 0.6, [[0.004, 0.9], [0.0071, -0.8], [0.0113, 0.7], [0.0168, 0.55], [0.0235, -0.42], [0.031, 0.35]],
    [[80, 300, 0.6, 0.5], [300, 1500, 0.46, 0.42], [1500, 5000, 0.36, 0.28], [5000, 12000, 0.22, 0.16]], 0.006);

/** Коллектор: труба гудит, высокие летят далеко, хвост — больше двух секунд. */
export const irTunnel: Recipe = (sr, rnd) => {
  const out = impulse(sr, rnd, 3, [[0.009, 0.9], [0.0185, -0.8], [0.028, 0.72], [0.0385, -0.62], [0.049, 0.54], [0.06, -0.46], [0.072, 0.4], [0.085, 0.33]],
    [[70, 240, 3.4, 0.44], [240, 900, 2.9, 0.4], [900, 3200, 1.9, 0.22], [3200, 9000, 0.8, 0.1]], 0.02);
  for (const x of out) modes(x, sr, 0.004, 0.16, [[131, 1, 0.5], [197, 0.7, 0.42], [263, 0.5, 0.34]]);
  return finish(out, sr, 0.9, 0.3);
};

/** Помехи рации: «кшш» — шум узкой полосы с рваным краем и щелчок тангенты. */
export const squelch: Recipe = (sr, rnd) => {
  const dur = 0.17;
  const x = buf(dur + 0.04, sr);
  const n = white(dur, sr, rnd);
  bandLimit(n, sr, 650, 3000);
  const j = drift(rnd, dur, 0.008);
  shape(n, sr, (t) => Math.min(1, t / 0.002) * (t > dur - 0.006 ? Math.max(0, (dur - t) / 0.006) : 1) * (0.55 + 0.45 * j(t)));
  saturate(n, 2.4);
  mix(x, n, 0.8, 0.004, sr);
  modes(x, sr, 0.001, 0.5, [[1450, 1, 0.002], [2600, 0.6, 0.0015]]);
  return finish([decay(x, sr, 0.0005, [[1, 10]])], sr, 1, 0.01);
};
