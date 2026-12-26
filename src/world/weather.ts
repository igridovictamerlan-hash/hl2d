/** Описание системы — docs/rendering.md («Погода»). Без DOM: расписание погоды по игровому времени — проверяется тестами. */
import { WEATHER } from '../config/weather';
import { LIGHTING } from '../config/lighting';
import { hash2 } from '../core/rng';

/**
 * Погода сейчас: дождь (сила 0..1), мокрота мостовой, облачность, туман, вспышка молнии (0..1); strike — номер
 * последнего удара (-1 — нет; для грома), thunderIn — через сколько с гром.
 */
export interface WeatherState {
  rain: number;
  wet: number;
  overcast: number;
  mist: number;
  flash: number;
  strike: number;
  thunderIn: number;
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (t: number): number => {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
};
/** Хеш → [0, 1). */
const u01 = (h: number): number => (h >>> 8) / 16777216;

/** Сила дождя в слоте i: 0 — сухо, иначе rain.min..1 (по хешу слота и сида погоды). */
export function slotRain(i: number, seed: number): number {
  const R = WEATHER.rain;
  if (u01(hash2(i, 0x7a1, seed)) >= R.chance) return 0;
  return R.min + (1 - R.min) * u01(hash2(i, 0x51d, seed));
}

/** Облачность слота: с дождём — rainBase + доля силы, без дождя — иногда серое небо. */
export function slotCloud(i: number, seed: number): number {
  const O = WEATHER.overcast;
  const r = slotRain(i, seed);
  if (r > 0) return Math.min(1, O.rainBase + (1 - O.rainBase) * r);
  return u01(hash2(i, 0xc10, seed)) < O.grey ? O.greyLevel : 0;
}

/** Значение по слотам f(i) в момент t: на стыке слотов — плавный переход за ramp с. */
function blend(t: number, ramp: number, f: (i: number) => number): number {
  const S = WEATHER.slot;
  const i = Math.floor(t / S);
  const u = t - i * S;
  const half = ramp / 2;
  if (u < half) {
    const a = f(i - 1);
    return a + (f(i) - a) * smooth((u + half) / ramp);
  }
  if (u > S - half) {
    const a = f(i);
    return a + (f(i + 1) - a) * smooth((u - (S - half)) / ramp);
  }
  return f(i);
}

/** Сила дождя в момент t (с игрового времени). */
export function rainAt(t: number, seed: number): number {
  return blend(t, WEATHER.ramp, (i) => slotRain(i, seed));
}

/** Облачность в момент t: тучи приходят раньше дождя и уходят позже. */
export function overcastAt(t: number, seed: number): number {
  return blend(t, WEATHER.overcast.ramp, (i) => slotCloud(i, seed));
}

/** Шаг мокроты за dt с при дожде rain: в дождь — к base + сила (не суше, чем было), без дождя — сохнет. */
export function wetStep(w: number, rain: number, dt: number): number {
  const W = WEATHER.wet;
  if (rain > W.rainMin) {
    const target = Math.min(1, W.base + rain);
    return target > w ? w + (target - w) * Math.min(1, dt / W.up) : w;
  }
  return Math.max(0, w - dt / W.dry);
}

/** Мокрота мостовой в момент t: счёт с lookback с назад (с сухой мостовой). */
export function wetAt(t: number, seed: number): number {
  const W = WEATHER.wet;
  let w = 0;
  for (let x = t - W.lookback; x < t; x += W.step) {
    const d = Math.min(W.step, t - x);
    w = wetStep(w, rainAt(x + d, seed), d);
  }
  return w;
}

/** Доля суток (0 — полночь) и номер суток в момент t. */
function dayAt(t: number): { day: number; f: number } {
  const v = LIGHTING.start + t / LIGHTING.dayLength;
  const day = Math.floor(v);
  return { day, f: v - day };
}

/**
 * Туман в момент t: утренний (в часть рассветов, гуще после дождя), ночная дымка после дождя, пелена в дождь —
 * самый густой из них.
 */
export function mistAt(t: number, seed: number, rain: number, wet: number): number {
  const M = WEATHER.mist;
  const { day, f } = dayAt(t);
  let m = rain * M.rainHaze;
  if (f > M.from && f < M.to) {
    const foggy = u01(hash2(day, 0x3157, seed)) < M.chance;
    const dens = Math.min(1, (foggy ? M.min + (1 - M.min) * u01(hash2(day, 0x3158, seed)) : 0) + wet * M.afterRain);
    const env = f < M.peak ? smooth((f - M.from) / (M.peak - M.from)) : f < M.hold ? 1 : 1 - smooth((f - M.hold) / (M.to - M.hold));
    m = Math.max(m, dens * env);
  }
  // Ночь после дождя: над мокрой мостовой — лёгкая дымка (до утреннего тумана).
  if (f > 0.82 || f < M.from) m = Math.max(m, wet * M.night);
  return m;
}

/** Последний удар молнии к моменту t (в этой и прошлой ячейке): номер, сколько с прошло, через сколько с гром. */
export function strikeAt(t: number, seed: number): { id: number; age: number; thunder: number } | null {
  const L = WEATHER.lightning;
  const c = Math.floor(t / L.cell);
  for (let k = c; k >= c - 1; k--) {
    if (u01(hash2(k, 0x11a, seed)) >= L.chance) continue;
    const at = (k + u01(hash2(k, 0x11b, seed))) * L.cell;
    if (at > t || rainAt(at, seed) < WEATHER.rain.storm) continue;
    return { id: k, age: t - at, thunder: L.thunder[0] + (L.thunder[1] - L.thunder[0]) * u01(hash2(k, 0x11c, seed)) };
  }
  return null;
}

/** Яркость вспышки молнии через age с после удара: две вспышки подряд, потом гаснет. */
export function flashOf(age: number): number {
  const F = WEATHER.lightning.flash;
  if (age < 0 || age >= F) return 0;
  if (age < 0.06) return 1;
  if (age < 0.12) return 0.25;
  if (age < 0.18) return 0.8;
  const k = 1 - (age - 0.18) / (F - 0.18);
  return 0.8 * k * k;
}

/** Подпись погоды к часам HUD (null — ясно). */
export function weatherLabel(s: WeatherState): string | null {
  const L = WEATHER.labels;
  const F = WEATHER.labelFrom;
  const R = WEATHER.rain;
  if (s.rain >= F.rain) return s.rain >= R.storm ? L.storm : s.rain < R.drizzle ? L.drizzle : L.rain;
  if (s.mist >= F.mist) return L.mist;
  if (s.overcast >= F.overcast) return L.overcast;
  return null;
}

/**
 * Погода по игровому времени: всё — по хешу слотов от сида погоды (в игре свой на каждый запуск — небо не повторяется),
 * мокрота копится шагами (при загрузке и скачке времени — пересчёт). Выключена — ясно и сухо. force — подмена для
 * отладки и снимков (поля поверх расчёта).
 */
export class Weather {
  seed = 0;
  enabled = true;
  force: Partial<WeatherState> | null = null;
  readonly state: WeatherState = { rain: 0, wet: 0, overcast: 0, mist: 0, flash: 0, strike: -1, thunderIn: 0 };
  private last = Number.NaN;

  update(t: number): WeatherState {
    const s = this.state;
    if (!this.enabled) {
      s.rain = s.wet = s.overcast = s.mist = s.flash = s.thunderIn = 0;
      s.strike = -1;
      this.last = Number.NaN;
      return s;
    }
    const W = WEATHER.wet;
    if (!(t >= this.last) || t - this.last > W.resync) s.wet = wetAt(t, this.seed);
    else {
      for (let x = this.last; x < t; x += W.step) {
        const d = Math.min(W.step, t - x);
        s.wet = wetStep(s.wet, rainAt(x + d, this.seed), d);
      }
    }
    this.last = t;
    s.rain = rainAt(t, this.seed);
    s.overcast = Math.max(overcastAt(t, this.seed), s.rain);
    s.mist = mistAt(t, this.seed, s.rain, s.wet);
    const st = strikeAt(t, this.seed);
    s.flash = st ? flashOf(st.age) : 0;
    s.strike = st ? st.id : -1;
    s.thunderIn = st ? st.thunder - st.age : 0;
    if (this.force) Object.assign(s, this.force);
    return s;
  }
}
