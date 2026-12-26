import { Noise, bandLimit, buf, decay, filter, finish, grains, loop, mix, modes, shape, wave, white, type Buf } from './dsp';

/**
 * Звуки бара «Перекат»: расстроенное пианино (две свои мелодии — вальс и полька), гомон зала, крики, звон кружек, битое
 * стекло, грохот стульев, бита по стойке, струя из крана, монеты.
 */
type Recipe = (sr: number, rnd: Noise) => Buf[];

const hz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

/** Нота пианино: три обертона и вторая струна, чуть расстроенная. */
function note(out: Buf, sr: number, at: number, midi: number, gain: number, tau: number, rnd: Noise): void {
  const f = hz(midi);
  const off = 1 + rnd.range(0.003, 0.0055);
  const t = tau * Math.pow(0.5, (midi - 60) / 36);
  modes(out, sr, at, gain, [[f, 1, t], [f * off, 0.7, t * 0.9], [f * 2.003, 0.42, t * 0.6], [f * 3.01, 0.2, t * 0.4], [f * 4.03, 0.1, t * 0.25]]);
}

/** Мелодия: такт — [нота MIDI (0 — пауза), долей]…; аккорды — по одному на такт. */
interface Tune {
  beat: number;
  beats: number;
  bars: readonly (readonly (readonly [number, number])[])[];
  chords: readonly (readonly [number, readonly number[]])[];
}

const AM = [45, [57, 60, 64]] as const;
const DM = [50, [57, 62, 65]] as const;
const E7 = [40, [56, 59, 62]] as const;
const GM = [43, [58, 62, 67]] as const;
const A7 = [45, [57, 61, 67]] as const;
const FM = [41, [57, 60, 65]] as const;
const CM = [48, [55, 60, 64]] as const;

const WALTZ: Tune = {
  beat: 0.36,
  beats: 3,
  bars: [
    [[69, 1], [72, 1], [76, 1]], [[77, 0.5], [76, 0.5], [74, 1], [72, 1]], [[74, 1], [77, 1], [81, 1]], [[76, 2], [72, 1]],
    [[71, 1], [74, 1], [80, 1]], [[77, 0.5], [76, 0.5], [74, 1], [71, 1]], [[72, 1], [76, 0.5], [74, 0.5], [72, 1]], [[69, 3]],
    [[74, 1.5], [77, 0.5], [81, 1]], [[79, 0.5], [77, 0.5], [74, 2]], [[76, 1.5], [72, 0.5], [69, 1]], [[72, 0.5], [74, 0.5], [76, 2]],
    [[80, 1], [76, 1], [74, 1]], [[71, 0.5], [72, 0.5], [74, 1], [71, 1]], [[69, 1], [64, 1], [69, 1]], [[68, 2], [71, 1]],
  ],
  chords: [AM, AM, DM, AM, E7, E7, AM, AM, DM, DM, AM, AM, E7, E7, AM, E7],
};

const POLKA: Tune = {
  beat: 0.3,
  beats: 2,
  bars: [
    [[74, 0.5], [77, 0.5], [81, 0.5], [77, 0.5]], [[74, 0.5], [77, 0.5], [82, 1]], [[79, 0.5], [76, 0.5], [73, 0.5], [76, 0.5]], [[74, 0.5], [69, 0.5], [74, 1]],
    [[82, 0.5], [79, 0.5], [74, 0.5], [79, 0.5]], [[81, 0.5], [77, 0.5], [74, 0.5], [77, 0.5]], [[76, 0.5], [73, 0.5], [69, 0.5], [73, 0.5]], [[74, 1], [0, 1]],
    [[77, 0.5], [81, 0.5], [84, 0.5], [81, 0.5]], [[79, 0.5], [76, 0.5], [72, 0.5], [76, 0.5]], [[77, 0.5], [81, 0.5], [84, 0.5], [86, 0.5]], [[85, 0.5], [81, 0.5], [79, 0.5], [76, 0.5]],
    [[82, 0.5], [79, 0.5], [82, 0.5], [79, 0.5]], [[81, 0.5], [77, 0.5], [81, 0.5], [77, 0.5]], [[79, 0.5], [76, 0.5], [73, 0.5], [69, 0.5]], [[74, 1], [74, 0.5], [0, 0.5]],
  ],
  chords: [DM, DM, A7, DM, GM, DM, A7, DM, FM, CM, FM, A7, GM, DM, A7, DM],
};

const tune = (T: Tune): Recipe => (sr, rnd) => {
  const bar = T.beat * T.beats;
  const x = buf(bar * T.bars.length, sr);
  T.bars.forEach((line, b) => {
    let t = b * bar;
    for (const [m, n] of line) {
      // Играют живые руки: доли чуть гуляют.
      if (m) note(x, sr, Math.max(0, t + rnd.range(-0.008, 0.012)), m, 0.5 * rnd.range(0.8, 1.1), 0.34 + n * 0.1, rnd);
      t += n * T.beat;
    }
    const [bass, chord] = T.chords[b];
    note(x, sr, b * bar, bass, 0.5, 0.45, rnd);
    for (let k = 1; k < T.beats || (T.beats === 2 && k < 2); k++) for (const m of chord) note(x, sr, b * bar + k * T.beat + rnd.range(0, 0.01), m, 0.14, 0.16, rnd);
    if (T.beats === 2) for (const m of chord) note(x, sr, b * bar + T.beat * 0.5, m, 0.1, 0.12, rnd);
  });
  filter(x, sr, 'high', 70);
  return finish([x], sr, 1, 0.01);
};
export const waltz = tune(WALTZ);
export const polka = tune(POLKA);

/** Голос без слов: жужжание связок через две форманты, слоги — огибающей. */
export function voice(len: number, sr: number, rnd: Noise, f0: number, vowel: readonly [number, number], env: (t: number) => number, bend: (t: number) => number = () => 1): Buf {
  const x = buf(len, sr);
  let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / sr;
    ph += (f0 * bend(t) * (1 + Math.sin(t * 31 + f0) * 0.012)) / sr;
    x[i] = (2 * (ph % 1) - 1) * 0.7 + rnd.bi() * 0.18;
  }
  const a = filter(x.slice() as Buf, sr, 'band', vowel[0], 4);
  filter(x, sr, 'band', vowel[1], 6);
  mix(a, x, 0.55);
  return shape(a, sr, env);
}

/** Гомон: десяток голосов вразнобой, изредка звякнет посуда. */
export const chatter: Recipe = (sr, rnd) => {
  const len = 9;
  const out = [0, 1].map(() => {
    const x = buf(len, sr);
    for (let v = 0; v < 7; v++) {
      const f0 = v % 3 === 2 ? rnd.range(170, 230) : rnd.range(92, 140);
      const rate = rnd.range(3.6, 5.2);
      const p = rnd.range(0, 9);
      // Фраза — пауза — фраза; внутри — слоги.
      const env = (t: number) => Math.max(0, Math.sin(t * 0.9 + p)) ** 0.6 * (0.25 + 0.75 * Math.max(0, Math.sin(t * rate * 6.28 + p * 3 + Math.sin(t * 2.3 + p) * 2)));
      mix(x, voice(len, sr, rnd, f0, [rnd.range(380, 720), rnd.range(1000, 1700)], env, (t) => 1 + 0.12 * Math.sin(t * 1.7 + p)), rnd.range(0.5, 1));
    }
    for (let k = 0; k < 3; k++) modes(x, sr, rnd.range(0.3, len - 0.6), 0.12, [[rnd.range(1900, 2600), 1, 0.06], [rnd.range(3000, 3900), 0.6, 0.04]]);
    return loop(x, sr, 0.8);
  });
  return finish(out, sr, 1, 0);
};

/** Зал взревел: «А-а-а!», «Ого-о!». */
export const cheer: Recipe = (sr, rnd) => {
  const len = 1.7;
  const x = buf(len, sr);
  for (let v = 0; v < 11; v++) {
    const at = rnd.range(0, 0.28);
    const peak = rnd.range(0.3, 0.6);
    const f0 = v % 3 === 2 ? rnd.range(230, 330) : rnd.range(130, 210);
    const env = (t: number) => (t < at ? 0 : t < at + peak ? (t - at) / peak : Math.exp(-(t - at - peak) / 0.4));
    mix(x, voice(len, sr, rnd, f0, [rnd.range(620, 820), rnd.range(1100, 1350)], env, (t) => 1 + 0.35 * Math.sin(Math.min(1, t / 0.9) * Math.PI)), rnd.range(0.5, 1));
  }
  return finish([x], sr, 1, 0.2);
};

export const clink: Recipe = (sr, rnd) => {
  const x = buf(0.5, sr);
  const k = rnd.range(0.9, 1.15);
  for (let i = 0; i < 2; i++) modes(x, sr, 0.002 + i * rnd.range(0.03, 0.08), 0.7 - i * 0.25, [[2350, 0.6, 0.09], [3910, 1, 0.12], [5870, 0.6, 0.07], [8120, 0.3, 0.04]], k * (1 + i * 0.06));
  return finish([x], sr, 1, 0.05);
};

/** Шар о шар: короткий костяной щелчок. */
export const ball: Recipe = (sr, rnd) => {
  const x = buf(0.16, sr);
  const k = rnd.range(0.94, 1.08);
  modes(x, sr, 0.002, 0.9, [[1850, 1, 0.012], [3100, 0.7, 0.009], [5200, 0.3, 0.006]], k);
  return finish([x], sr, 1, 0.02);
};

export const glass: Recipe = (sr, rnd) => {
  const x = buf(0.9, sr);
  const hit = white(0.05, sr, rnd);
  bandLimit(hit, sr, 1800, 9000);
  decay(hit, sr, 0.0006, [[1, 0.008]]);
  mix(x, hit, 1, 0.002, sr);
  modes(x, sr, 0.002, 0.5, [[2100, 0.5, 0.03], [3300, 1, 0.05], [5200, 0.8, 0.04], [7600, 0.6, 0.03]], rnd.range(0.85, 1.2));
  grains(x, sr, rnd, { from: 0.01, to: 0.6, rate: 130, gain: 0.9, lo: 2600, hi: 9500, len: [0.006, 0.03], env: (t) => Math.exp(-t / 0.13) });
  return finish([x], sr, 1, 0.08);
};

/** Стул грохнулся: дерево о доски, два-три удара. */
export const crash: Recipe = (sr, rnd) => {
  const x = buf(0.8, sr);
  let t = 0.002;
  for (let i = 0; i < 3; i++) {
    const g = 1 / (1 + i * 0.9);
    wave(x, sr, t, g * 0.7, 0.0022);
    modes(x, sr, t, g, [[132, 1, 0.07], [247, 0.8, 0.05], [431, 0.5, 0.035], [860, 0.3, 0.02]], rnd.range(0.85, 1.2));
    t += rnd.range(0.06, 0.16);
  }
  return finish([x], sr, 1, 0.08);
};

/** Бита по стойке. */
export const bang: Recipe = (sr, rnd) => {
  const x = buf(0.6, sr);
  wave(x, sr, 0.002, 1, 0.0016);
  modes(x, sr, 0.002, 1, [[96, 1, 0.12], [188, 0.9, 0.07], [352, 0.5, 0.04], [1240, 0.25, 0.012]], rnd.range(0.94, 1.06));
  modes(x, sr, 0.02, 0.2, [[3300, 1, 0.06], [4700, 0.6, 0.05]]);
  return finish([x], sr, 1, 0.06);
};

export const pour: Recipe = (sr, rnd) => {
  const len = 1.1;
  const x = white(len, sr, rnd);
  filter(x, sr, 'band', (t) => 700 + 900 * (t / len), 2.2);
  shape(x, sr, (t) => Math.min(1, t / 0.08) * Math.min(1, (len - t) / 0.15) * (0.75 + 0.25 * Math.sin(t * 70)));
  grains(x, sr, rnd, { from: 0.05, to: len - 0.1, rate: 60, gain: 0.5, lo: 500, hi: 1600, len: [0.008, 0.02] });
  return finish([x], sr, 1, 0.06);
};

export const coins: Recipe = (sr, rnd) => {
  const x = buf(0.6, sr);
  for (let i = 0, t = 0.003; i < 4; i++, t += rnd.range(0.04, 0.1)) modes(x, sr, t, 0.8 / (1 + i * 0.4), [[4200, 0.7, 0.05], [6150, 1, 0.07], [9100, 0.5, 0.04]], rnd.range(0.85, 1.15));
  return finish([x], sr, 1, 0.05);
};
