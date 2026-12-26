import type { GunVoice } from '../config/gunsound';
import { bandLimit, buf, decay, filter, finish, grains, mix, modes, pink, punch, saturate, shape, swarm, sweep, wave, white, type Buf, type Noise } from './dsp';

/**
 * Рецепты выстрелов и взрывов: каждый возвращает левый и правый канал. Прямая волна одна на оба уха, отражения —
 * разные (звук «вокруг», а не в середине головы). Числа стволов — config/gunsound.ts.
 */

/** Момент хлопка от начала звука, с. */
const T0 = 0.0015;

/** Лязг металла: щелчок и звон коротких мод; size — чем больше деталь, тем ниже. */
export function clack(out: Buf, sr: number, rnd: Noise, at: number, gain: number, size = 1): void {
  const tick = white(0.012, sr, rnd);
  filter(tick, sr, 'high', 1800);
  decay(tick, sr, 0.0002, [[1, 0.0016]]);
  mix(out, tick, gain * 0.7, at, sr);
  const j = () => rnd.range(0.94, 1.06) / size;
  modes(out, sr, at, gain, [
    [620 * j(), 0.45, 0.009], [1480 * j(), 0.55, 0.008], [2650 * j(), 0.5, 0.007],
    [4150 * j(), 0.36, 0.005], [6300 * j(), 0.2, 0.0035],
  ]);
}

/** Шорох металла по металлу (затвор, магазин): полоса шума с дрожащей громкостью. */
export function scrape(out: Buf, sr: number, rnd: Noise, at: number, dur: number, gain: number, lo = 1600, hi = 6000): void {
  const x = white(dur, sr, rnd);
  bandLimit(x, sr, lo, hi);
  const p = rnd.range(0, 6);
  shape(x, sr, (t) => {
    const k = Math.min(1, Math.max(0, t / dur));
    return Math.sin(Math.PI * Math.sqrt(k)) * (0.65 + 0.35 * Math.sin(t * 210 + p) * Math.sin(t * 97));
  });
  mix(out, x, gain, at, sr);
}

function mechanics(out: Buf, sr: number, rnd: Noise, m: GunVoice['mech']): void {
  if (m.kind === 'none') return;
  const back = T0 + m.at * rnd.range(0.92, 1.08);
  // Затвор назад — удар в задний упор, вперёд — запирание: второй щелчок звонче.
  if (m.kind === 'slide') {
    clack(out, sr, rnd, back, m.amp * 0.7, 1);
    scrape(out, sr, rnd, back + 0.004, 0.03, m.amp * 0.3);
    clack(out, sr, rnd, back + 0.038, m.amp, 0.85);
  } else if (m.kind === 'bolt') {
    clack(out, sr, rnd, back, m.amp * 0.8, 0.9);
    clack(out, sr, rnd, back + 0.03, m.amp, 0.78);
    // Пружина в прикладе.
    modes(out, sr, back + 0.008, m.amp * 0.22, [[1130, 1, 0.03], [1710, 0.6, 0.022]]);
  } else {
    // АК: тяжёлая рама, лязг ниже и громче, дребезжит крышка.
    clack(out, sr, rnd, back, m.amp, 1.35);
    scrape(out, sr, rnd, back + 0.004, 0.026, m.amp * 0.4, 1100, 4500);
    clack(out, sr, rnd, back + 0.036, m.amp * 1.1, 1.15);
    modes(out, sr, back + 0.037, m.amp * 0.3, [[2050, 1, 0.02], [3120, 0.7, 0.014]]);
  }
}

/** Выстрел вблизи. */
export function gunNear(v: GunVoice, sr: number, rnd: Noise): Buf[] {
  const T = v.T / 1000;
  const core = buf(v.len, sr);
  wave(core, sr, T0, 2.2, T);
  // Отражение от земли под ногами — следом, чуть шире.
  wave(core, sr, T0 + rnd.range(0.0024, 0.0042), 0.9, T * 1.5);
  // Выхлоп газов: шум, срез которого быстро опускается («бах» сходит в «ух»).
  const G = v.gas;
  const gas = pink(v.len, sr, rnd);
  filter(gas, sr, 'high', 130);
  filter(gas, sr, 'low', (t) => G.lo + (G.hi - G.lo) * Math.exp(-t / G.slide), 0.6);
  decay(gas, sr, 0.00025, G.parts);
  mix(core, gas, G.amp, T0, sr);
  punch(core, sr, rnd, T0, v.punch.amp, v.punch.f0, v.punch.f1, v.punch.fall);
  const out = [0, 1].map(() => {
    const ch = core.slice();
    swarm(ch, sr, rnd, { from: T0 + 0.004, to: Math.min(v.len, v.swarm.tau * 6), rate: v.swarm.rate, amp: v.swarm.amp, tau: v.swarm.tau, T, widen: v.swarm.widen });
    saturate(ch, v.drive / 2);
    filter(ch, sr, 'high', 42);
    return ch;
  });
  const mech = buf(v.len, sr);
  mechanics(mech, sr, rnd, v.mech);
  for (const ch of out) mix(ch, mech, 1);
  return finish(out, sr, 1, 0.05);
}

/**
 * Раскат вдали: расплывшаяся волна и отзвуки — сначала от домов вокруг стрелка, потом от склонов долины (каждый
 * тише, шире и глуше).
 */
export function boom(sr: number, rnd: Noise, o: { T: number; cut: number; roll: number; weight: number }): Buf[] {
  const len = 0.35 + o.roll * 1.15;
  const T = o.T / 1000;
  // Склоны: одни и те же моменты для обоих ушей, но слышны по-разному.
  const hills: { at: number; amp: number; pan: number }[] = [];
  for (let t = rnd.range(0.2, 0.34), a = 0.42; t < o.roll; t += rnd.range(0.16, 0.42), a *= rnd.range(0.55, 0.85)) {
    hills.push({ at: t, amp: a, pan: rnd.bi() * 0.7 });
  }
  return finish(
    [0, 1].map((ear) => {
      const ch = buf(len, sr);
      for (let k = 0; k < 5; k++) wave(ch, sr, 0.004 + k * rnd.range(0.002, 0.007), (k === 0 ? 1.3 : 0.8) * rnd.range(0.5, 1), T * rnd.range(0.8, 1.5));
      swarm(ch, sr, rnd, { from: 0.008, to: 0.5, rate: 900, amp: 0.85, tau: 0.085, T, widen: 5 });
      for (const h of hills) {
        const a = h.amp * (ear ? 1 + h.pan : 1 - h.pan);
        swarm(ch, sr, rnd, { from: h.at, to: h.at + 0.5, rate: 420, amp: a, tau: 0.1 + h.at * 0.09, T: T * (1.6 + h.at), widen: 3 });
      }
      // Низ раската — гул, который держится дольше всего.
      const low = white(len, sr, rnd);
      filter(low, sr, 'low', 230);
      filter(low, sr, 'high', 38);
      decay(low, sr, 0.012, [[1, 0.1], [0.35, o.roll * 0.3]]);
      mix(ch, low, o.weight * 2.4);
      filter(ch, sr, 'low', (t) => o.cut * (0.42 + 0.58 * Math.exp(-t / 0.25)), 0.6);
      saturate(ch, 0.9);
      return filter(ch, sr, 'high', 36);
    }),
    sr, 1, 0.2,
  );
}

/** Импульсная винтовка Легиона: сухой разряд и тяжёлый толчок, звон контура — оружие, а не «лазер». */
export function pulseNear(sr: number, rnd: Noise): Buf[] {
  const len = 0.5;
  const core = buf(len, sr);
  wave(core, sr, T0, 1.9, 0.00048);
  wave(core, sr, T0 + 0.0032, 0.8, 0.0008);
  // Разряд: шум, рубленный частотой контура.
  const arc = pink(len, sr, rnd);
  bandLimit(arc, sr, 300, 9000);
  const hz = rnd.range(148, 162);
  shape(arc, sr, (t) => (0.25 + 0.75 * Math.max(0, Math.sin(2 * Math.PI * hz * (1 - t * 0.7) * t)) ** 0.6) * (Math.exp(-t / 0.013) * 1.9 + 0.36 * Math.exp(-t / 0.055)));
  mix(core, arc, 1, T0, sr);
  sweep(core, sr, T0, 0.8, 2600, 240, 0.011, 0.0005, 0.02);
  punch(core, sr, rnd, T0, 0.8, 150, 48, 0.06);
  const out = [0, 1].map(() => {
    const ch = core.slice();
    swarm(ch, sr, rnd, { from: T0 + 0.004, to: 0.34, rate: 3600, amp: 0.55, tau: 0.055, T: 0.00045, widen: 12 });
    saturate(ch, 2.3);
    filter(ch, sr, 'high', 42);
    modes(ch, sr, T0 + 0.006, 0.12, [[486 * rnd.range(0.98, 1.02), 1, 0.07], [977, 0.6, 0.05], [1693 * rnd.range(0.99, 1.01), 0.5, 0.035]]);
    return ch;
  });
  const mech = buf(len, sr);
  clack(mech, sr, rnd, T0 + 0.055, 0.1, 1.5);
  for (const ch of out) mix(ch, mech);
  return finish(out, sr, 1, 0.05);
}

/** Арбалет: удар плеч и тетивы о ложу, короткий гул струны. */
export function crossbowNear(sr: number, rnd: Noise): Buf[] {
  const x = buf(0.42, sr);
  wave(x, sr, T0, 0.7, 0.0011);
  modes(x, sr, T0, 0.8, [[88, 0.9, 0.05], [176, 0.7, 0.045], [351, 0.4, 0.03], [610, 0.55, 0.012], [1240, 0.4, 0.008], [2480, 0.22, 0.005]], rnd.range(0.96, 1.04));
  const air = white(0.16, sr, rnd);
  filter(air, sr, 'band', (t) => 3400 - 13000 * t, 1.2);
  shape(air, sr, (t) => Math.sin(Math.PI * Math.min(1, t / 0.16)) ** 2);
  mix(x, air, 0.55, 0.004, sr);
  return finish([filter(x, sr, 'high', 50)], sr, 1, 0.05);
}

/** РПГ: вышибной заряд и рёв двигателя, уходящий вдаль. */
export function rocketNear(sr: number, rnd: Noise): Buf[] {
  const len = 1.7;
  const core = buf(len, sr);
  wave(core, sr, T0, 2, 0.0022);
  punch(core, sr, rnd, T0, 1, 100, 34, 0.14);
  const blast = pink(len, sr, rnd);
  filter(blast, sr, 'low', (t) => 600 + 6500 * Math.exp(-t / 0.06), 0.6);
  decay(blast, sr, 0.0006, [[1, 0.04], [0.4, 0.15]]);
  mix(core, blast, 2.2, T0, sr);
  return finish(
    [0, 1].map(() => {
      const ch = core.slice();
      const jet = pink(len, sr, rnd);
      bandLimit(jet, sr, 240, 5200);
      const p = rnd.range(0, 6);
      shape(jet, sr, (t) => Math.min(1, t / 0.09) * Math.exp(-Math.max(0, t - 0.2) / 0.36) * (0.8 + 0.2 * Math.sin(t * 61 + p) * Math.sin(t * 23)));
      filter(jet, sr, 'low', (t) => 700 + 4500 * Math.exp(-t / 0.5), 0.7);
      mix(ch, jet, 1.2);
      swarm(ch, sr, rnd, { from: 0.006, to: 0.7, rate: 2200, amp: 0.7, tau: 0.12, T: 0.0016, widen: 6 });
      saturate(ch, 1.9);
      return filter(ch, sr, 'high', 38);
    }),
    sr, 1, 0.15,
  );
}

/** Взрыв вблизи: удар, давящий низ, клубящийся грохот и осыпь — комья и мелочь падают ещё пару секунд. */
export function explosionNear(sr: number, rnd: Noise): Buf[] {
  const len = 3.2;
  const core = buf(len, sr);
  wave(core, sr, T0, 2.4, 0.0016);
  wave(core, sr, T0 + 0.0004, 2.6, 0.0085, 1.2);
  punch(core, sr, rnd, T0, 1.7, 88, 25, 0.36);
  const fire = pink(len, sr, rnd);
  filter(fire, sr, 'low', (t) => 210 + 8500 * Math.exp(-t / 0.085), 0.6);
  decay(fire, sr, 0.0006, [[1, 0.055], [0.42, 0.28], [0.1, 0.8]]);
  mix(core, fire, 2.8, T0, sr);
  return finish(
    [0, 1].map(() => {
      const ch = core.slice();
      swarm(ch, sr, rnd, { from: 0.006, to: 1.3, rate: 2000, amp: 1, tau: 0.22, T: 0.0026, widen: 5 });
      saturate(ch, 2.3);
      filter(ch, sr, 'high', 26);
      const fall = (t: number) => Math.min(1, (t - 0.2) / 0.3) * Math.exp(-(t - 0.2) / 0.7);
      grains(ch, sr, rnd, { from: 0.2, to: 2.9, rate: 210, gain: 0.34, lo: 900, hi: 7500, len: [0.001, 0.005], env: fall });
      grains(ch, sr, rnd, { from: 0.35, to: 2.4, rate: 26, gain: 0.5, lo: 110, hi: 520, len: [0.006, 0.018], env: fall });
      return ch;
    }),
    sr, 1, 0.25,
  );
}

/** Светошумовая: резкий удар почти без низа — бьёт по ушам. */
export function flashNear(sr: number, rnd: Noise): Buf[] {
  const len = 0.9;
  const core = buf(len, sr);
  wave(core, sr, T0, 3, 0.0007);
  const x = white(len, sr, rnd);
  filter(x, sr, 'high', 300);
  filter(x, sr, 'low', (t) => 1500 + 12000 * Math.exp(-t / 0.03), 0.6);
  decay(x, sr, 0.0003, [[1, 0.018], [0.3, 0.09]]);
  mix(core, x, 2.8, T0, sr);
  punch(core, sr, rnd, T0, 0.6, 190, 62, 0.06);
  return finish(
    [0, 1].map(() => {
      const ch = core.slice();
      swarm(ch, sr, rnd, { from: 0.005, to: 0.6, rate: 3600, amp: 0.9, tau: 0.1, T: 0.0008, widen: 8 });
      saturate(ch, 2.8);
      return filter(ch, sr, 'high', 48);
    }),
    sr, 1, 0.1,
  );
}

/** Зажигательная: звон бьющегося стекла и «вуф» вспыхнувшей смеси. */
export function fireburst(sr: number, rnd: Noise): Buf[] {
  const len = 2.2;
  return finish(
    [0, 1].map(() => {
      const ch = buf(len, sr);
      const glass = (t: number) => Math.exp(-t / 0.1);
      wave(ch, sr, T0, 0.5, 0.0005);
      grains(ch, sr, rnd, { from: T0, to: 0.5, rate: 520, gain: 0.6, lo: 2400, hi: 11000, len: [0.003, 0.024], env: glass });
      const woof = pink(len, sr, rnd);
      filter(woof, sr, 'low', (t) => 240 + 1500 * Math.exp(-Math.max(0, t - 0.1) / 0.2), 0.6);
      const p = rnd.range(0, 6);
      shape(woof, sr, (t) => Math.min(1, t / 0.11) ** 2 * (Math.exp(-Math.max(0, t - 0.11) / 0.22) + 0.25 * Math.exp(-t / 0.9)) * (0.8 + 0.2 * Math.sin(t * 47 + p)));
      mix(ch, woof, 3.2);
      punch(ch, sr, rnd, 0.05, 0.45, 96, 40, 0.2);
      grains(ch, sr, rnd, { from: 0.3, to: 2.1, rate: 60, gain: 0.3, lo: 1300, hi: 5200, len: [0.001, 0.004] });
      saturate(ch, 1.2);
      return filter(ch, sr, 'high', 32);
    }),
    sr, 1, 0.3,
  );
}

/** Дымовая: хлопок запала и шипение. */
export function smokepop(sr: number, rnd: Noise): Buf[] {
  const len = 3;
  const x = buf(len, sr);
  wave(x, sr, T0, 0.9, 0.0012);
  sweep(x, sr, T0, 0.5, 190, 80, 0.02, 0.002, 0.04);
  const hiss = white(len, sr, rnd);
  bandLimit(hiss, sr, 1700, 7200);
  shape(hiss, sr, (t) => Math.min(1, t / 0.06) * Math.exp(-Math.max(0, t - 0.5) / 0.75) * (0.85 + 0.15 * Math.sin(t * 34) * Math.sin(t * 11)));
  mix(x, hiss, 0.75);
  return finish([x], sr, 1, 0.4);
}
