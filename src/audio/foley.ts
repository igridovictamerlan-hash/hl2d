import { clack, scrape } from './guns';
import { bandLimit, buf, decay, filter, finish, grains, mix, modes, punch as lowHit, saturate, shape, sweep, wave, white, type Buf, type Noise } from './dsp';

/** Шумы тел и вещей: шаги, попадания, гильзы, затворы и магазины, двери, рукопашная. Всё — один канал. */

type Recipe = (sr: number, rnd: Noise) => Buf[];

/** Всплеск полосового шума: lo..hi Гц, нарастание, спад. */
function puff(out: Buf, sr: number, rnd: Noise, at: number, gain: number, lo: number, hi: number, attack: number, tau: number): void {
  const x = white(attack + tau * 7, sr, rnd);
  bandLimit(x, sr, lo, hi);
  decay(x, sr, attack, [[1, tau]]);
  mix(out, x, gain, at, sr);
}

/** Мягкий низкий удар (пятка, тело, дверь): глухая полоса шума, а не тон — иначе гудит, как барабан. */
const thud = (out: Buf, sr: number, rnd: Noise, at: number, gain: number, f: number, fall: number): void => lowHit(out, sr, rnd, at, gain * 0.5, f * 1.6, f, fall * 0.75);

// ——— Шаги: пятка, через долю секунды — носок (тише) и шарканье подошвы ———

export type StepKind = 'stone' | 'wood' | 'dirt' | 'gravel' | 'grass' | 'water';

function contact(out: Buf, sr: number, rnd: Noise, kind: StepKind, at: number, k: number): void {
  const j = rnd.range(0.88, 1.14);
  if (kind === 'stone') {
    thud(out, sr, rnd, at, 0.62 * k, 98 * j, 0.02);
    modes(out, sr, at + 0.001, 0.46 * k, [[338, 0.8, 0.009], [760, 0.6, 0.006], [1560, 0.42, 0.004], [2900, 0.26, 0.0025]], j);
    puff(out, sr, rnd, at, 0.5 * k, 900, 5200, 0.0012, 0.0065);
    puff(out, sr, rnd, at + 0.012, 0.11 * k, 1700, 7000, 0.012, 0.016);
  } else if (kind === 'wood') {
    thud(out, sr, rnd, at, 0.8 * k, 78 * j, 0.034);
    modes(out, sr, at + 0.001, 0.6 * k, [[128, 0.9, 0.034], [236, 0.7, 0.026], [412, 0.5, 0.017], [880, 0.28, 0.008], [1700, 0.14, 0.004]], j);
    puff(out, sr, rnd, at, 0.22 * k, 600, 3600, 0.0015, 0.008);
  } else if (kind === 'dirt') {
    thud(out, sr, rnd, at, 0.8 * k, 74 * j, 0.024);
    puff(out, sr, rnd, at, 1.2 * k, 120, 900, 0.004, 0.018);
    grains(out, sr, rnd, { from: at, to: at + 0.085, rate: 620, gain: 0.5 * k, lo: 700, hi: 4200, len: [0.0006, 0.002] });
  } else if (kind === 'gravel') {
    thud(out, sr, rnd, at, 0.45 * k, 84 * j, 0.018);
    grains(out, sr, rnd, { from: at, to: at + 0.13, rate: 1300, gain: 0.95 * k, lo: 1200, hi: 7200, len: [0.0007, 0.003], env: (t) => Math.exp(-(t - at) / 0.055) });
    puff(out, sr, rnd, at, 0.3 * k, 900, 4200, 0.008, 0.028);
  } else if (kind === 'grass') {
    thud(out, sr, rnd, at, 0.4 * k, 66 * j, 0.022);
    puff(out, sr, rnd, at, 0.5 * k, 1900, 8500, 0.02, 0.026);
    grains(out, sr, rnd, { from: at, to: at + 0.1, rate: 420, gain: 0.32 * k, lo: 2500, hi: 9000, len: [0.0004, 0.0014] });
  } else {
    thud(out, sr, rnd, at, 0.4 * k, 96 * j, 0.022);
    puff(out, sr, rnd, at, 0.75 * k, 420, 5200, 0.009, 0.038);
    // Пузырьки: каждый — короткий тон, уходящий вверх.
    for (let n = 0; n < 7; n++) {
      const f = rnd.range(420, 1300);
      sweep(out, sr, at + rnd.range(0.015, 0.16), 0.22 * k * rnd.next(), f, f * rnd.range(1.3, 1.9), 0.02, 0.002, rnd.range(0.007, 0.02));
    }
  }
}

export const step = (kind: StepKind): Recipe => (sr, rnd) => {
  const x = buf(kind === 'water' ? 0.36 : 0.28, sr);
  contact(x, sr, rnd, kind, 0.002, 1);
  contact(x, sr, rnd, kind, 0.002 + rnd.range(0.06, 0.085), rnd.range(0.32, 0.5));
  return finish([filter(x, sr, 'high', 45)], sr, 1, 0.05);
};

/** Мокрая подошва: чавк и капли — поверх обычного шага в дождь. */
export const stepWet: Recipe = (sr, rnd) => {
  const x = buf(0.24, sr);
  puff(x, sr, rnd, 0.002, 0.7, 1300, 7600, 0.006, 0.024);
  puff(x, sr, rnd, 0.07, 0.35, 2000, 8000, 0.008, 0.018);
  grains(x, sr, rnd, { from: 0.03, to: 0.2, rate: 120, gain: 0.4, lo: 2200, hi: 7000, len: [0.0006, 0.002] });
  return finish([x], sr, 1, 0.05);
};

/** Снаряжение на ходу: ткань, ремни, пряжки; heavy — пластины брони Легиона. */
export const gear = (heavy: boolean): Recipe => (sr, rnd) => {
  const x = buf(0.3, sr);
  puff(x, sr, rnd, 0.004, 0.5, 700, 4200, 0.03, 0.04);
  for (let k = 0; k < (heavy ? 4 : 3); k++) {
    const at = rnd.range(0.01, 0.13);
    if (heavy) modes(x, sr, at, 0.5 * rnd.range(0.4, 1), [[410, 0.8, 0.018], [930, 0.7, 0.014], [1720, 0.5, 0.01], [3100, 0.35, 0.007]], rnd.range(0.85, 1.2));
    else modes(x, sr, at, 0.22 * rnd.range(0.3, 1), [[2400, 0.6, 0.007], [4100, 0.6, 0.006], [6200, 0.3, 0.004]], rnd.range(0.85, 1.2));
  }
  return finish([x], sr, 1, 0.06);
};

// ——— Попадания пуль ———

/** Камень, кирпич, бетон: сухой удар, крошка сыплется вниз. */
export const hitStone: Recipe = (sr, rnd) => {
  const x = buf(0.6, sr);
  wave(x, sr, 0.001, 1.5, 0.00016);
  puff(x, sr, rnd, 0.001, 1.6, 900, 9500, 0.0003, 0.009);
  lowHit(x, sr, rnd, 0.001, 0.3, 420, 160, 0.014);
  modes(x, sr, 0.001, 0.35, [[1350, 0.6, 0.006], [2480, 0.6, 0.005], [4300, 0.5, 0.003]], rnd.range(0.8, 1.25));
  grains(x, sr, rnd, { from: 0.02, to: 0.5, rate: 260, gain: 0.5, lo: 1500, hi: 8500, len: [0.0006, 0.003], env: (t) => Math.exp(-t / 0.13) });
  return finish([filter(x, sr, 'high', 80)], sr, 1, 0.08);
};

/** Железо: удар и гудящий лист. */
export const hitMetal: Recipe = (sr, rnd) => {
  const x = buf(0.75, sr);
  wave(x, sr, 0.001, 1.3, 0.00013);
  puff(x, sr, rnd, 0.001, 0.9, 2000, 12000, 0.0002, 0.005);
  modes(x, sr, 0.001, 0.55, [[412, 0.5, 0.06], [701, 0.6, 0.085], [1187, 0.7, 0.1], [1893, 0.62, 0.075], [2741, 0.5, 0.055], [4012, 0.4, 0.035], [5630, 0.28, 0.02]], rnd.range(0.82, 1.2));
  return finish([filter(x, sr, 'high', 90)], sr, 1, 0.1);
};

export const hitWood: Recipe = (sr, rnd) => {
  const x = buf(0.35, sr);
  wave(x, sr, 0.001, 1.1, 0.0003);
  puff(x, sr, rnd, 0.001, 1, 500, 5200, 0.0004, 0.01);
  modes(x, sr, 0.001, 0.7, [[212, 0.9, 0.022], [455, 0.7, 0.016], [930, 0.5, 0.01], [1830, 0.3, 0.005]], rnd.range(0.85, 1.2));
  grains(x, sr, rnd, { from: 0.015, to: 0.22, rate: 90, gain: 0.4, lo: 900, hi: 4200, len: [0.0008, 0.003] });
  return finish([filter(x, sr, 'high', 70)], sr, 1, 0.06);
};

export const hitDirt: Recipe = (sr, rnd) => {
  const x = buf(0.45, sr);
  puff(x, sr, rnd, 0.001, 2.2, 90, 1500, 0.0012, 0.02);
  thud(x, sr, rnd, 0.001, 0.9, 88, 0.03);
  grains(x, sr, rnd, { from: 0.03, to: 0.4, rate: 260, gain: 0.35, lo: 600, hi: 4500, len: [0.0006, 0.002], env: (t) => Math.exp(-t / 0.12) });
  return finish([filter(x, sr, 'high', 45)], sr, 1, 0.08);
};

/** Пуля в тело: тупой шлепок через одежду, мягкий и короткий. */
export const hitFlesh: Recipe = (sr, rnd) => {
  const x = buf(0.26, sr);
  puff(x, sr, rnd, 0.001, 1.6, 180, 1500, 0.0012, 0.013);
  puff(x, sr, rnd, 0.009, 0.5, 500, 2600, 0.004, 0.014);
  thud(x, sr, rnd, 0.001, 1, 82, 0.034);
  saturate(x, 1.4);
  return finish([filter(x, sr, 'high', 50)], sr, 1, 0.06);
};

/** Пластина брони: твёрдый удар без долгого звона. */
export const hitArmor: Recipe = (sr, rnd) => {
  const x = buf(0.5, sr);
  wave(x, sr, 0.001, 1.4, 0.00018);
  puff(x, sr, rnd, 0.001, 0.9, 1500, 10000, 0.0002, 0.006);
  thud(x, sr, rnd, 0.001, 0.8, 130, 0.022);
  modes(x, sr, 0.001, 0.6, [[870, 0.6, 0.03], [1640, 0.7, 0.04], [2710, 0.7, 0.045], [3960, 0.5, 0.03], [5900, 0.3, 0.018]], rnd.range(0.88, 1.14));
  return finish([filter(x, sr, 'high', 80)], sr, 1, 0.08);
};

/** Рикошет: сплющенная пуля кувыркается и уходит — тон падает и дрожит от вращения, подмешан шум. */
export const ricochet: Recipe = (sr, rnd) => {
  const len = rnd.range(0.5, 0.8);
  const x = buf(len, sr);
  const f0 = rnd.range(2300, 4300);
  const f1 = f0 * rnd.range(0.28, 0.45);
  const spin = rnd.range(55, 130);
  const tau = len * rnd.range(0.35, 0.6);
  const air = white(len, sr, rnd);
  filter(air, sr, 'band', (t) => f1 + (f0 - f1) * Math.exp(-t / tau), 7);
  let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / sr;
    const f = (f1 + (f0 - f1) * Math.exp(-t / tau)) * (1 + 0.018 * Math.sin(2 * Math.PI * spin * t));
    ph += (2 * Math.PI * f) / sr;
    const trem = 0.55 + 0.45 * Math.sin(2 * Math.PI * spin * 0.5 * t + 1);
    x[i] = (Math.sin(ph) * 0.5 + Math.sin(ph * 2.01) * 0.12 + air[i] * 1.9) * trem;
  }
  shape(x, sr, (t) => Math.min(1, t / 0.03) * Math.exp(-t / (len * 0.28)));
  return finish([x], sr, 1, 0.1);
};

/** Сверхзвуковая пуля мимо уха: щелчок N-волной (две острые кромки) и эхо от ближних стен; за ним — шипение следа. */
export const bulletCrack: Recipe = (sr, rnd) => {
  const x = buf(0.22, sr);
  wave(x, sr, 0.001, 2.4, 0.00009);
  wave(x, sr, 0.001 + rnd.range(0.00022, 0.00034), -2.1, 0.0001);
  puff(x, sr, rnd, 0.001, 0.9, 2600, 14000, 0.0002, 0.0035);
  for (let k = 0, t = 0.006; k < 9; k++, t += rnd.range(0.003, 0.014)) wave(x, sr, t, rnd.bi() * 0.8 * Math.exp(-t / 0.03), 0.00013 * (1 + t * 20));
  const trail = white(0.14, sr, rnd);
  filter(trail, sr, 'band', (t) => 6500 - 30000 * t, 1.4);
  decay(trail, sr, 0.004, [[1, 0.022]]);
  mix(x, trail, 0.55, 0.002, sr);
  return finish([filter(x, sr, 'high', 500)], sr, 1, 0.05);
};

/** Дозвуковая пуля, дробь, болт: короткое «фьють» без щелчка. */
export const bulletWhizz: Recipe = (sr, rnd) => {
  const len = 0.2;
  const x = white(len, sr, rnd);
  const f = rnd.range(2600, 4200);
  filter(x, sr, 'band', (t) => f * (1.35 - 4.2 * t), 3);
  shape(x, sr, (t) => Math.exp(-(((t - 0.05) / 0.028) ** 2)) + 0.25 * Math.exp(-t / 0.06) * Math.min(1, t / 0.04));
  return finish([x], sr, 1, 0.05);
};

// ——— Гильзы, магазины, затворы ———

/** Гильза: звонкая латунь, несколько отскоков чаще и тише. */
export const casing: Recipe = (sr, rnd) => {
  const x = buf(0.6, sr);
  const tune = rnd.range(0.86, 1.16);
  let t = 0.002;
  let gap = rnd.range(0.085, 0.14);
  for (let k = 0, g = 1; k < 6 && t < 0.5; k++) {
    modes(x, sr, t, g, [[3350, 0.35, 0.018], [5240, 0.9, 0.034], [7480, 0.75, 0.026], [10300, 0.45, 0.014]], tune * rnd.range(0.985, 1.015));
    t += gap;
    gap *= rnd.range(0.5, 0.72);
    g *= rnd.range(0.4, 0.62);
  }
  return finish([x], sr, 1, 0.06);
};

/** Пластиковая гильза дробовика. */
export const hull: Recipe = (sr, rnd) => {
  const x = buf(0.4, sr);
  let t = 0.002;
  let gap = rnd.range(0.09, 0.13);
  for (let k = 0, g = 1; k < 4; k++) {
    modes(x, sr, t, g, [[720, 0.8, 0.009], [1530, 0.7, 0.007], [2900, 0.4, 0.004], [5100, 0.25, 0.006]], rnd.range(0.94, 1.06));
    t += gap;
    gap *= 0.62;
    g *= 0.48;
  }
  return finish([x], sr, 1, 0.05);
};

/** Стук крупной детали о деталь: магазин в горловину, барабан в раму. */
function clunk(x: Buf, sr: number, rnd: Noise, at: number, gain: number, tune = 1): void {
  modes(x, sr, at, gain, [[265, 0.7, 0.014], [540, 0.8, 0.012], [1120, 0.6, 0.009], [2250, 0.45, 0.007], [3900, 0.25, 0.004]], tune * rnd.range(0.96, 1.04));
  puff(x, sr, rnd, at, gain * 0.5, 900, 6000, 0.0004, 0.004);
}

const handling = (len: number, f: (x: Buf, sr: number, rnd: Noise) => void): Recipe => (sr, rnd) => {
  const x = buf(len, sr);
  f(x, sr, rnd);
  return finish([filter(x, sr, 'high', 110)], sr, 1, 0.04);
};

/** Фотоаппарат: зеркало вверх, шторки, зеркало вниз, взвод. */
export const shutter: Recipe = (sr, rnd) => {
  const x = buf(0.34, sr);
  clack(x, sr, rnd, 0.003, 0.8, 0.8);
  clack(x, sr, rnd, 0.052, 0.55, 0.62);
  scrape(x, sr, rnd, 0.085, 0.11, 0.16, 2200, 7200);
  clack(x, sr, rnd, 0.205, 0.32, 0.7);
  return finish([x], sr, 1, 0.04);
};

export const HANDLING: Record<string, Recipe> = {
  magout: handling(0.3, (x, sr, rnd) => {
    clack(x, sr, rnd, 0.004, 0.6, 1);
    scrape(x, sr, rnd, 0.02, 0.13, 0.34, 1100, 5200);
    puff(x, sr, rnd, 0.16, 0.16, 500, 2600, 0.03, 0.03);
  }),
  magin: handling(0.32, (x, sr, rnd) => {
    scrape(x, sr, rnd, 0.002, 0.1, 0.3, 1000, 4800);
    clunk(x, sr, rnd, 0.11, 1);
    clack(x, sr, rnd, 0.122, 0.5, 1.1);
  }),
  slide: handling(0.34, (x, sr, rnd) => {
    scrape(x, sr, rnd, 0.002, 0.08, 0.4, 1600, 6500);
    clack(x, sr, rnd, 0.085, 0.6, 1.05);
    scrape(x, sr, rnd, 0.15, 0.03, 0.4, 1800, 7000);
    clack(x, sr, rnd, 0.182, 1, 0.95);
  }),
  boltrelease: handling(0.22, (x, sr, rnd) => {
    clack(x, sr, rnd, 0.003, 0.35, 0.8);
    clack(x, sr, rnd, 0.03, 1, 1.15);
    modes(x, sr, 0.031, 0.16, [[1270, 1, 0.035], [1930, 0.6, 0.026]]);
  }),
  pump: handling(0.44, (x, sr, rnd) => {
    scrape(x, sr, rnd, 0.002, 0.08, 0.55, 800, 4600);
    clunk(x, sr, rnd, 0.085, 0.9, 0.92);
    clack(x, sr, rnd, 0.09, 0.5, 1.3);
    scrape(x, sr, rnd, 0.2, 0.07, 0.55, 900, 5000);
    clunk(x, sr, rnd, 0.275, 1, 1.06);
    clack(x, sr, rnd, 0.281, 0.7, 1.15);
  }),
  boltaction: handling(0.85, (x, sr, rnd) => {
    clack(x, sr, rnd, 0.004, 0.5, 1);
    scrape(x, sr, rnd, 0.06, 0.13, 0.4, 1200, 5600);
    clack(x, sr, rnd, 0.2, 0.8, 1.2);
    scrape(x, sr, rnd, 0.42, 0.13, 0.4, 1300, 6000);
    clack(x, sr, rnd, 0.56, 0.9, 1.1);
    clunk(x, sr, rnd, 0.66, 0.5, 1.4);
  }),
  boltback: handling(0.34, (x, sr, rnd) => {
    clack(x, sr, rnd, 0.004, 0.6, 1);
    scrape(x, sr, rnd, 0.05, 0.14, 0.45, 1200, 5600);
    clack(x, sr, rnd, 0.2, 1, 1.2);
  }),
  boltfwd: handling(0.36, (x, sr, rnd) => {
    scrape(x, sr, rnd, 0.002, 0.13, 0.45, 1300, 6000);
    clack(x, sr, rnd, 0.14, 1, 1.1);
    clunk(x, sr, rnd, 0.24, 0.6, 1.4);
  }),
  shellin: handling(0.24, (x, sr, rnd) => {
    modes(x, sr, 0.003, 0.4, [[820, 0.7, 0.008], [1650, 0.5, 0.006]]);
    scrape(x, sr, rnd, 0.012, 0.07, 0.35, 1400, 5200);
    clack(x, sr, rnd, 0.09, 1, 1.1);
  }),
  cylopen: handling(0.24, (x, sr, rnd) => {
    clack(x, sr, rnd, 0.003, 0.7, 0.8);
    clunk(x, sr, rnd, 0.06, 0.6, 1.5);
  }),
  cylclose: handling(0.26, (x, sr, rnd) => {
    // Барабан щёлкает, проворачиваясь, и встаёт на место.
    for (let k = 0; k < 4; k++) clack(x, sr, rnd, 0.003 + k * 0.022, 0.22, 0.65);
    clunk(x, sr, rnd, 0.12, 0.9, 1.3);
    clack(x, sr, rnd, 0.124, 0.8, 0.95);
  }),
  casings: handling(0.7, (x, sr, rnd) => {
    for (let k = 0; k < 11; k++) modes(x, sr, 0.004 + rnd.next() ** 1.6 * 0.5, rnd.range(0.3, 1), [[3100, 0.5, 0.02], [4900, 0.9, 0.03], [7200, 0.6, 0.02]], rnd.range(0.85, 1.2));
  }),
  cellout: handling(0.36, (x, sr, rnd) => {
    clack(x, sr, rnd, 0.004, 0.7, 1.5);
    sweep(x, sr, 0.01, 0.24, 1500, 260, 0.05, 0.004, 0.06);
    puff(x, sr, rnd, 0.02, 0.35, 1800, 7000, 0.01, 0.05);
  }),
  cellin: handling(0.46, (x, sr, rnd) => {
    scrape(x, sr, rnd, 0.002, 0.08, 0.3, 900, 4200);
    clunk(x, sr, rnd, 0.09, 1, 0.85);
    sweep(x, sr, 0.12, 0.13, 220, 1050, 0.11, 0.03, 0.1);
  }),
  rocketin: handling(0.5, (x, sr, rnd) => {
    scrape(x, sr, rnd, 0.002, 0.26, 0.5, 500, 3000);
    clunk(x, sr, rnd, 0.28, 1, 0.8);
    clack(x, sr, rnd, 0.3, 0.5, 1.4);
  }),
  string: handling(0.5, (x, sr, rnd) => {
    // Тетива на взвод: скрип плеч и щелчок замка.
    for (let t = 0.01, k = 0; t < 0.33; t += rnd.range(0.011, 0.02) * (1 - t), k++) modes(x, sr, t, 0.3 * rnd.next(), [[480, 0.8, 0.01], [1120, 0.5, 0.006]], 1 + t * 0.7);
    clack(x, sr, rnd, 0.36, 1, 1.2);
  }),
  dry: handling(0.12, (x, sr, rnd) => {
    clack(x, sr, rnd, 0.003, 1, 0.75);
  }),
  draw: handling(0.3, (x, sr, rnd) => {
    puff(x, sr, rnd, 0.004, 0.6, 600, 4200, 0.04, 0.035);
    clack(x, sr, rnd, 0.13, 0.5, 1.1);
    clack(x, sr, rnd, 0.165, 0.28, 0.8);
  }),
};

// ——— Двери ———

/** Скрип петель: прерывистое трение (зубцы) через моды дерева или железа, частота зубцов плывёт. */
function creak(x: Buf, sr: number, rnd: Noise, at: number, dur: number, gain: number, metal: boolean): void {
  const base = metal ? rnd.range(150, 210) : rnd.range(60, 100);
  const bend = rnd.range(-0.35, 0.5);
  for (let t = 0; t < dur; ) {
    const k = t / dur;
    const g = gain * Math.sin(Math.PI * k) ** 1.4 * rnd.range(0.6, 1);
    modes(x, sr, at + t, g, metal ? [[1230, 0.7, 0.012], [2080, 0.6, 0.01], [3350, 0.4, 0.007]] : [[390, 0.6, 0.009], [840, 0.8, 0.008], [1480, 0.5, 0.006], [2350, 0.25, 0.004]], 1 + bend * k);
    t += (1 / (base * (1 + bend * k))) * rnd.range(0.9, 1.1);
  }
}

export const doorWoodOpen: Recipe = (sr, rnd) => {
  const x = buf(0.7, sr);
  clack(x, sr, rnd, 0.004, 0.5, 1.2);
  clunk(x, sr, rnd, 0.03, 0.5, 1.1);
  creak(x, sr, rnd, 0.08, rnd.range(0.28, 0.5), 0.16, false);
  puff(x, sr, rnd, 0.06, 0.12, 200, 1400, 0.08, 0.08);
  return finish([filter(x, sr, 'high', 60)], sr, 1, 0.08);
};

export const doorWoodClose: Recipe = (sr, rnd) => {
  const x = buf(0.55, sr);
  puff(x, sr, rnd, 0.001, 1.1, 90, 2200, 0.0015, 0.016);
  thud(x, sr, rnd, 0.002, 1, 68, 0.05);
  modes(x, sr, 0.002, 0.75, [[104, 0.9, 0.045], [187, 0.8, 0.034], [342, 0.5, 0.022], [690, 0.3, 0.012], [1350, 0.18, 0.006]], rnd.range(0.9, 1.12));
  clack(x, sr, rnd, 0.021, 0.5, 1.1);
  clack(x, sr, rnd, 0.052, 0.18, 1.2);
  return finish([filter(x, sr, 'high', 45)], sr, 1, 0.08);
};

export const doorMetalOpen: Recipe = (sr, rnd) => {
  const x = buf(0.9, sr);
  clunk(x, sr, rnd, 0.004, 0.9, 0.75);
  clack(x, sr, rnd, 0.012, 0.7, 1.6);
  creak(x, sr, rnd, 0.1, rnd.range(0.35, 0.55), 0.1, true);
  modes(x, sr, 0.006, 0.2, [[236, 0.9, 0.12], [518, 0.6, 0.1], [903, 0.4, 0.07]]);
  return finish([filter(x, sr, 'high', 60)], sr, 1, 0.1);
};

export const doorMetalClose: Recipe = (sr, rnd) => {
  const x = buf(1, sr);
  puff(x, sr, rnd, 0.001, 0.9, 200, 5200, 0.0008, 0.012);
  thud(x, sr, rnd, 0.002, 1, 72, 0.055);
  modes(x, sr, 0.002, 0.62, [[143, 0.9, 0.16], [262, 0.8, 0.13], [431, 0.7, 0.11], [787, 0.5, 0.08], [1310, 0.35, 0.05], [2240, 0.22, 0.03]], rnd.range(0.92, 1.1));
  clack(x, sr, rnd, 0.05, 0.7, 1.6);
  return finish([filter(x, sr, 'high', 45)], sr, 1, 0.15);
};

// ——— Рукопашная ———

/** Взмах: воздух рвётся тем выше, чем быстрее и тоньше предмет. */
export const swish = (from: number, to: number, dur: number): Recipe => (sr, rnd) => {
  const x = white(dur * 1.5, sr, rnd);
  const peak = dur * rnd.range(0.5, 0.65);
  filter(x, sr, 'band', (t) => from + (to - from) * Math.exp(-(((t - peak) / (dur * 0.4)) ** 2)), 1.7);
  shape(x, sr, (t) => Math.exp(-(((t - peak) / (dur * 0.26)) ** 2)));
  return finish([x], sr, 1, 0.02);
};

/** Кулак: мякоть и кость; в голову — суше и звонче. */
export const punch = (head: boolean): Recipe => (sr, rnd) => {
  const x = buf(0.28, sr);
  thud(x, sr, rnd, 0.001, 1, head ? 105 : 76, 0.032);
  puff(x, sr, rnd, 0.001, head ? 1.3 : 1.5, head ? 400 : 160, head ? 3200 : 1500, 0.001, head ? 0.009 : 0.014);
  if (head) modes(x, sr, 0.001, 0.4, [[540, 0.8, 0.012], [1180, 0.5, 0.007], [2100, 0.25, 0.004]], rnd.range(0.9, 1.1));
  puff(x, sr, rnd, 0.02, 0.16, 800, 3800, 0.012, 0.02);
  saturate(x, 1.5);
  return finish([filter(x, sr, 'high', 48)], sr, 1, 0.05);
};

/** Дубинка: гулкий полимер по телу и треск разряда (рваные щелчки с частотой сети). */
export const baton: Recipe = (sr, rnd) => {
  const x = buf(0.36, sr);
  thud(x, sr, rnd, 0.001, 0.95, 92, 0.03);
  puff(x, sr, rnd, 0.001, 1, 250, 2600, 0.0008, 0.01);
  modes(x, sr, 0.001, 0.5, [[370, 0.8, 0.016], [810, 0.6, 0.011], [1620, 0.35, 0.007]], rnd.range(0.92, 1.1));
  for (let t = 0.006; t < 0.24; t += 0.01) {
    if (rnd.next() < 0.28) continue;
    wave(x, sr, t + rnd.range(0, 0.003), 0.5 * rnd.range(0.4, 1) * Math.exp(-t / 0.11), 0.00008);
    puff(x, sr, rnd, t, 0.2 * Math.exp(-t / 0.11), 3200, 12000, 0.0002, 0.0016);
  }
  return finish([filter(x, sr, 'high', 55)], sr, 1, 0.06);
};

/** Нож: короткий «вжик» по ткани и мягкое тело. */
export const slash: Recipe = (sr, rnd) => {
  const x = buf(0.24, sr);
  scrape(x, sr, rnd, 0.001, 0.07, 0.8, 2600, 9500);
  puff(x, sr, rnd, 0.018, 0.9, 200, 1400, 0.004, 0.014);
  thud(x, sr, rnd, 0.018, 0.5, 90, 0.022);
  return finish([x], sr, 1, 0.05);
};

/** Оружие в оружие: звон с биением. */
export const clang: Recipe = (sr, rnd) => {
  const x = buf(0.7, sr);
  clack(x, sr, rnd, 0.001, 0.6, 1);
  modes(x, sr, 0.001, 0.6, [[1420, 0.7, 0.09], [1444, 0.5, 0.08], [2730, 0.7, 0.07], [4180, 0.5, 0.045], [6350, 0.3, 0.025]], rnd.range(0.9, 1.12));
  return finish([x], sr, 1, 0.08);
};

/** Подкат: толчок, шарканье подошвы и ткани по земле с мелкой крошкой — к концу тише. */
export const slide: Recipe = (sr, rnd) => {
  const x = buf(0.75, sr);
  thud(x, sr, rnd, 0.003, 0.5, 82, 0.03);
  puff(x, sr, rnd, 0.02, 0.9, 300, 2600, 0.04, 0.12);
  puff(x, sr, rnd, 0.06, 0.35, 1800, 6500, 0.06, 0.1);
  grains(x, sr, rnd, { from: 0.02, to: 0.55, rate: 700, gain: 0.5, lo: 900, hi: 5200, len: [0.0007, 0.0028], env: (t) => Math.exp(-t / 0.2) });
  for (let k = 0; k < 2; k++) modes(x, sr, rnd.range(0.03, 0.3), 0.1 * rnd.next(), [[2100, 0.6, 0.009], [3900, 0.5, 0.006]], rnd.range(0.85, 1.2));
  return finish([filter(x, sr, 'high', 60)], sr, 1, 0.1);
};

/** Рывок: толчок ногой и хлопок одежды. */
export const lunge: Recipe = (sr, rnd) => {
  const x = buf(0.32, sr);
  thud(x, sr, rnd, 0.003, 0.9, 84, 0.026);
  puff(x, sr, rnd, 0.004, 0.5, 700, 3800, 0.004, 0.02);
  puff(x, sr, rnd, 0.04, 0.4, 350, 1700, 0.045, 0.05);
  return finish([filter(x, sr, 'high', 45)], sr, 1, 0.06);
};

/** Выдохся: короткий вдох ртом и выдох пониже. */
export const pant: Recipe = (sr, rnd) => {
  const x = buf(0.95, sr);
  puff(x, sr, rnd, 0.01, 0.35, 900, 3600, 0.16, 0.05);
  puff(x, sr, rnd, 0.4, 0.7, 350, 1900, 0.09, 0.09);
  puff(x, sr, rnd, 0.42, 0.2, 1500, 4200, 0.07, 0.07);
  return finish([filter(x, sr, 'high', 180)], sr, 1, 0.12);
};

/** Тело упало: колени, потом корпус, шорох одежды и снаряжение. */
export const bodyfall: Recipe = (sr, rnd) => {
  const x = buf(0.75, sr);
  thud(x, sr, rnd, 0.003, 0.5, 88, 0.03);
  puff(x, sr, rnd, 0.003, 0.5, 150, 1300, 0.003, 0.02);
  const at = rnd.range(0.14, 0.22);
  thud(x, sr, rnd, at, 1, 60, 0.055);
  puff(x, sr, rnd, at, 1.3, 90, 1100, 0.003, 0.032);
  puff(x, sr, rnd, at + 0.03, 0.22, 900, 4500, 0.03, 0.06);
  for (let k = 0; k < 3; k++) modes(x, sr, at + rnd.range(0.01, 0.16), 0.1 * rnd.next(), [[1900, 0.6, 0.01], [3600, 0.5, 0.007]], rnd.range(0.8, 1.2));
  return finish([filter(x, sr, 'high', 40)], sr, 1, 0.12);
};
