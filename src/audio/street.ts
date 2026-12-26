import { Noise, buf, filter, finish, grains, mix, modes, shape, wave, white, type Buf } from './dsp';
import { voice } from './tavern';

/** Звуки улицы у компаний (docs/street-scenes.md): хохот, кашель, костяшка по столу, гитара, струя о стену. */
type Recipe = (sr: number, rnd: Noise, variant: number) => Buf[];

const hz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

/** «Ха-ха-ха»: слоги чаще пяти в секунду, к концу тише и ниже; смеются двое-четверо вразнобой. */
export const laugh: Recipe = (sr, rnd) => {
  const len = 1.8;
  const x = buf(len, sr);
  const n = 2 + Math.floor(rnd.range(0, 2.99));
  for (let v = 0; v < n; v++) {
    const at = rnd.range(0, 0.25);
    const rate = rnd.range(4.6, 6.2);
    const count = Math.floor(rnd.range(4, 8));
    const f0 = v === 2 ? rnd.range(210, 300) : rnd.range(125, 200);
    const env = (t: number) => {
      const u = (t - at) * rate;
      const k = Math.floor(u);
      if (u < 0 || k >= count) return 0;
      const f = u - k;
      // Слог: выдох «х», потом гласная, к концу спад.
      return (f < 0.12 ? f / 0.12 : Math.exp(-(f - 0.12) * 3.4)) * (1 - (k / count) * 0.65);
    };
    mix(x, voice(len, sr, rnd, f0, [rnd.range(650, 860), rnd.range(1150, 1450)], env, (t) => 1.16 - 0.2 * Math.min(1, t / 1.4)), rnd.range(0.6, 1));
  }
  filter(x, sr, 'high', 110);
  return finish([x], sr, 1, 0.15);
};

export const cough: Recipe = (sr, rnd) => {
  const x = buf(0.95, sr);
  for (let k = 0, t = 0.01; k < 2 + Math.floor(rnd.range(0, 1.99)); k++, t += rnd.range(0.24, 0.32)) {
    const c = white(0.24, sr, rnd);
    filter(c, sr, 'band', rnd.range(700, 1100), 1.1);
    shape(c, sr, (u) => Math.min(1, u / 0.006) * Math.exp(-u / 0.05));
    mix(x, c, 1 - k * 0.2, t, sr);
    mix(x, voice(0.2, sr, rnd, rnd.range(105, 140), [520, 1100], (u) => Math.exp(-u / 0.045)), 0.5, t, sr);
  }
  return finish([x], sr, 1, 0.1);
};

/** Костяшка с размаху по доске: щелчок кости и гул ящика под ней. */
export const domino: Recipe = (sr, rnd) => {
  const x = buf(0.42, sr);
  const k = rnd.range(0.92, 1.1);
  wave(x, sr, 0.002, 0.9, 0.0012);
  modes(x, sr, 0.002, 0.8, [[1720, 1, 0.014], [2930, 0.6, 0.01], [4700, 0.3, 0.006]], k);
  modes(x, sr, 0.003, 0.9, [[148, 1, 0.07], [262, 0.7, 0.05], [515, 0.35, 0.03]], k);
  // Соседние кости подпрыгнули.
  for (let i = 0; i < 3; i++) modes(x, sr, rnd.range(0.03, 0.13), rnd.range(0.08, 0.2), [[2100, 1, 0.01], [3500, 0.5, 0.007]], rnd.range(0.9, 1.15));
  return finish([x], sr, 1, 0.05);
};

/** Струна щипком (Карплус — Стронг): кусок шума бегает по кругу и глохнет. */
function pluck(out: Buf, sr: number, at: number, midi: number, gain: number, tau: number, rnd: Noise): void {
  const n = Math.max(2, Math.round(sr / hz(midi)));
  const ring = new Float32Array(n);
  let low = 0;
  for (let i = 0; i < n; i++) ring[i] = low = low * 0.45 + rnd.bi() * 0.55;
  const damp = Math.exp(-n / (tau * sr));
  const i0 = Math.round(at * sr);
  const len = Math.min(out.length - i0, Math.ceil(tau * 5 * sr));
  for (let i = 0, k = 0; i < len; i++) {
    const nx = k + 1 < n ? k + 1 : 0;
    const y = ring[k];
    ring[k] = (y + ring[nx]) * 0.5 * damp;
    out[i0 + i] += y * gain * Math.min(1, i / 40);
    k = nx;
  }
}

/** Аккорды дворовой гитары (ноты MIDI от баса): ля минор, ре минор, ми, до, соль. */
const AM = [45, 52, 57, 60, 64] as const;
const DM = [50, 57, 62, 65] as const;
const EM = [40, 47, 52, 56, 59, 64] as const;
const CM = [48, 52, 55, 60, 64] as const;
const GM = [43, 47, 50, 55, 59, 67] as const;
const PAIRS = [[AM, DM], [EM, AM], [CM, GM], [DM, AM], [AM, EM], [DM, EM]] as const;

/** Бой: бас, вниз, вверх, вниз-вверх — по аккорду на такт; третья струна чуть врёт. */
export const strum: Recipe = (sr, rnd, variant) => {
  const beat = 0.3;
  const x = buf(beat * 8 + 0.7, sr);
  PAIRS[variant % PAIRS.length].forEach((ch, c) => {
    const t0 = 0.004 + c * beat * 4;
    pluck(x, sr, t0, ch[0], 0.9, 0.7, rnd);
    for (const [b, up, g] of [[1, false, 0.55], [1.5, true, 0.34], [2, false, 0.6], [3, false, 0.5], [3.5, true, 0.32]] as const) {
      const l = up ? [...ch].reverse().slice(0, 3) : ch.slice(1);
      l.forEach((m, k) => pluck(x, sr, t0 + b * beat + k * 0.011 + rnd.range(0, 0.004), m + (m === ch[2] ? 0.07 : 0), g * rnd.range(0.85, 1.1), up ? 0.22 : 0.42, rnd));
    }
  });
  filter(x, sr, 'high', 75);
  modes(x, sr, 0.004, 0.12, [[104, 1, 0.06], [205, 0.6, 0.04]]);
  return finish([x], sr, 1, 0.25);
};

export const leak: Recipe = (sr, rnd) => {
  const len = 3.4;
  const x = white(len, sr, rnd);
  filter(x, sr, 'band', 1900, 0.9);
  shape(x, sr, (t) => Math.min(1, t / 0.25) * Math.min(1, (len - t) / 0.9) * (0.6 + 0.4 * Math.sin(t * 9 + Math.sin(t * 3.1) * 2)) * 0.5);
  grains(x, sr, rnd, { from: 0.1, to: len - 0.5, rate: 70, gain: 0.35, lo: 900, hi: 3200, len: [0.004, 0.012] });
  return finish([x], sr, 1, 0.3);
};

/** Лай: два-три отрывистых «гав». */
export const bark: Recipe = (sr, rnd) => {
  const x = buf(1.1, sr);
  const f0 = rnd.range(190, 330);
  for (let k = 0, t = 0.01; k < 2 + Math.floor(rnd.range(0, 1.99)); k++, t += rnd.range(0.26, 0.36)) {
    mix(x, voice(0.24, sr, rnd, f0 * rnd.range(0.95, 1.08), [780, 1500], (u) => Math.min(1, u / 0.012) * Math.exp(-u / 0.06), (u) => 1.35 - u * 2.4), 1, t, sr);
    const c = white(0.12, sr, rnd);
    filter(c, sr, 'band', 1300, 1.2);
    shape(c, sr, (u) => Math.exp(-u / 0.025));
    mix(x, c, 0.35, t, sr);
  }
  return finish([x], sr, 1, 0.1);
};

export const meow: Recipe = (sr, rnd) => {
  const len = rnd.range(0.6, 0.95);
  const x = voice(len, sr, rnd, rnd.range(480, 620), [1050, 2300], (t) => Math.min(1, t / 0.09) * Math.min(1, (len - t) / 0.28), (t) => 0.92 + 0.34 * Math.sin((t / len) * Math.PI));
  return finish([x], sr, 1, 0.12);
};

/** Стая сорвалась: частые хлопки крыльев, стихают. */
export const flap: Recipe = (sr, rnd) => {
  const x = buf(1.2, sr);
  for (let b = 0; b < 4; b++) {
    const rate = rnd.range(8.5, 11.5);
    for (let k = 0, t = rnd.range(0, 0.12); t < 1; k++, t += 1 / rate) {
      const c = white(0.07, sr, rnd);
      filter(c, sr, 'band', rnd.range(700, 1500), 0.9);
      shape(c, sr, (u) => Math.min(1, u / 0.012) * Math.exp(-u / 0.018));
      mix(x, c, 0.8 * Math.exp(-t / 0.42), t, sr);
    }
  }
  return finish([x], sr, 1, 0.15);
};
