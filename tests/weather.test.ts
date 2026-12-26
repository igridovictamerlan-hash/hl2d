import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { Weather, flashOf, mistAt, overcastAt, rainAt, slotRain, strikeAt, weatherLabel, wetAt, wetStep, type WeatherState } from '../src/world/weather';
import { WET_GROUND, WET_WATER, wetMask } from '../src/world/WeatherRenderer';
import { Lighting } from '../src/world/Lighting';
import { ShadowRenderer } from '../src/world/ShadowRenderer';
import { MapRenderer } from '../src/world/MapRenderer';
import { puddleOf } from '../src/world/streetDetail';
import { defaultAtmo, effective, simplify, toggle } from '../src/world/atmosphere';
import { WEATHER } from '../src/config/weather';
import { LIGHTING } from '../src/config/lighting';
import { RENDER } from '../src/config/render';
import { T } from '../src/world/tiles';
import type { GameMap } from '../src/world/GameMap';

const SEED = 0x5eed;
const S = WEATHER.slot;

/** Первый слот с дождём после сухого (от from). */
function rainStart(seed: number, from = 1): number {
  for (let i = from; i < from + 2000; i++) if (slotRain(i - 1, seed) === 0 && slotRain(i, seed) > 0) return i;
  throw new Error('нет дождя');
}

describe('погода: расписание по игровому времени', () => {
  test('дождь — в доле слотов около rain.chance, сила 0..1, без скачков', () => {
    let wet = 0;
    const n = 4000;
    for (let i = 0; i < n; i++) {
      const r = slotRain(i, SEED);
      expect(r === 0 || (r >= WEATHER.rain.min && r <= 1)).toBe(true);
      if (r > 0) wet++;
    }
    expect(wet / n).toBeGreaterThan(WEATHER.rain.chance - 0.04);
    expect(wet / n).toBeLessThan(WEATHER.rain.chance + 0.04);
    // Плавно: за полсекунды сила меняется на малую долю.
    let prev = rainAt(0, SEED);
    for (let t = 0.5; t < 40 * S; t += 0.5) {
      const r = rainAt(t, SEED);
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThanOrEqual(1);
      expect(Math.abs(r - prev)).toBeLessThan(0.05);
      prev = r;
    }
    // Тот же сид — та же погода, другой — другая.
    expect(rainAt(1234.5, SEED)).toBe(rainAt(1234.5, SEED));
    const a = Array.from({ length: 200 }, (_, i) => slotRain(i, SEED) > 0);
    const b = Array.from({ length: 200 }, (_, i) => slotRain(i, SEED + 1) > 0);
    expect(a).not.toEqual(b);
  });

  test('тучи приходят раньше дождя', () => {
    const i = rainStart(SEED);
    const before = i * S - WEATHER.overcast.ramp / 2 + 5;
    expect(rainAt(before, SEED)).toBe(0);
    expect(overcastAt(before, SEED)).toBeGreaterThan(0);
    // В разгар дождя облачность — не меньше rainBase.
    expect(overcastAt(i * S + S / 2, SEED)).toBeGreaterThanOrEqual(WEATHER.overcast.rainBase);
  });

  test('мостовая мокнет в дождь и сохнет за wet.dry с', () => {
    const W = WEATHER.wet;
    let w = 0;
    for (let t = 0; t < 120; t += W.step) w = wetStep(w, 0.8, W.step);
    expect(w).toBeGreaterThan(0.9);
    // Морось не сушит мокрую мостовую.
    expect(wetStep(1, 0.3, 10)).toBe(1);
    let dry = w;
    let half = 0;
    for (let t = 0; t < W.dry + 10; t += W.step) {
      const next = wetStep(dry, 0, W.step);
      expect(next).toBeLessThanOrEqual(dry);
      dry = next;
      if (t < W.dry / 2) half = dry;
    }
    expect(half).toBeGreaterThan(0.3);
    expect(dry).toBe(0);
    // После начала дождя мокрота растёт; посреди долгой суши — сухо.
    const i = rainStart(SEED, 10);
    expect(wetAt(i * S + S * 0.6, SEED)).toBeGreaterThan(wetAt(i * S - WEATHER.ramp, SEED));
  });

  test('Weather: мокрота по шагам кадров — как пересчёт с нуля; выключена — ясно', () => {
    const wx = new Weather();
    wx.seed = SEED;
    const i = rainStart(SEED, 20);
    let t = i * S - 60;
    wx.update(t);
    for (let k = 0; k < 60 * 120; k++) {
      t += 1 / 60;
      wx.update(t);
    }
    expect(Math.abs(wx.state.wet - wetAt(t, SEED))).toBeLessThan(0.05);
    expect(wx.state.rain).toBe(rainAt(t, SEED));
    expect(wx.state.overcast).toBeGreaterThanOrEqual(wx.state.rain);
    wx.force = { rain: 1 };
    expect(wx.update(t + 1).rain).toBe(1);
    wx.force = null;
    wx.enabled = false;
    const off = wx.update(t + 2);
    expect(off.rain + off.wet + off.overcast + off.mist + off.flash).toBe(0);
  });

  test('туман — утром (в часть рассветов), в полдень сухо — нет; в дождь — пелена', () => {
    const M = WEATHER.mist;
    const at = (day: number, f: number) => (day + f - LIGHTING.start) * LIGHTING.dayLength;
    let foggy = 0;
    for (let d = 1; d <= 200; d++) {
      if (mistAt(at(d, (M.peak + M.hold) / 2), SEED, 0, 0) > 0) foggy++;
      expect(mistAt(at(d, 0.5), SEED, 0, 0)).toBe(0);
      expect(mistAt(at(d, M.to + 0.01), SEED, 0, 0)).toBe(0);
    }
    expect(foggy / 200).toBeGreaterThan(M.chance - 0.12);
    expect(foggy / 200).toBeLessThan(M.chance + 0.12);
    expect(mistAt(at(3, 0.5), SEED, 0.8, 1)).toBeCloseTo(0.8 * M.rainHaze, 6);
    // Ночью после дождя — дымка.
    expect(mistAt(at(3, 0.95), SEED, 0, 1)).toBeCloseTo(M.night, 6);
  });

  test('молния — только в ливень; вспышка двойная и гаснет', () => {
    let strikes = 0;
    for (let t = 0; t < 3000 * S; t += WEATHER.lightning.cell) {
      const st = strikeAt(t, SEED);
      if (!st) continue;
      strikes++;
      expect(rainAt(t - st.age, SEED)).toBeGreaterThanOrEqual(WEATHER.rain.storm);
      expect(st.thunder).toBeGreaterThanOrEqual(WEATHER.lightning.thunder[0]);
    }
    expect(strikes).toBeGreaterThan(0);
    expect(flashOf(0.01)).toBe(1);
    expect(flashOf(0.09)).toBeLessThan(flashOf(0.15));
    expect(flashOf(WEATHER.lightning.flash)).toBe(0);
    expect(flashOf(-1)).toBe(0);
  });

  test('подпись к часам: морось, дождь, ливень, туман, пасмурно', () => {
    const s = (o: Partial<WeatherState>): WeatherState => ({ rain: 0, wet: 0, overcast: 0, mist: 0, flash: 0, strike: -1, thunderIn: 0, ...o });
    const L = WEATHER.labels;
    expect(weatherLabel(s({}))).toBeNull();
    expect(weatherLabel(s({ rain: 0.35 }))).toBe(L.drizzle);
    expect(weatherLabel(s({ rain: 0.6 }))).toBe(L.rain);
    expect(weatherLabel(s({ rain: 0.95 }))).toBe(L.storm);
    expect(weatherLabel(s({ mist: 0.8 }))).toBe(L.mist);
    expect(weatherLabel(s({ overcast: 0.6 }))).toBe(L.overcast);
  });
});

describe('погода на картинке', () => {
  test('облачность приглушает свет суток и тени, молния высвечивает', () => {
    const L = new Lighting();
    const noon = (0.5 - LIGHTING.start + 1) * LIGHTING.dayLength;
    const clear = [...L.day(noon).ambient];
    const w: WeatherState = { rain: 0.8, wet: 1, overcast: 1, mist: 0, flash: 0, strike: -1, thunderIn: 0 };
    L.weather = w;
    const grey = [...L.day(noon).ambient];
    for (let k = 0; k < 3; k++) expect(grey[k]).toBeLessThan(clear[k]);
    // Холоднее: красный приглушён сильнее синего.
    expect(grey[0] / clear[0]).toBeLessThan(grey[2] / clear[2]);
    expect(L.darkness(noon)).toBeGreaterThan(0.2);
    const night = (0.95 - LIGHTING.start + 1) * LIGHTING.dayLength;
    const dark = L.day(night).ambient[0];
    w.flash = 1;
    expect(L.day(night).ambient[0]).toBeGreaterThan(dark + 60);
    // Тени от солнца бледнеют ступенями, в сплошной облачности — нет.
    const map = { tileSize: 16, width: 4, height: 4 } as unknown as GameMap;
    const sh = new ShadowRenderer(map, new Uint8Array(16));
    const a0 = sh.sunAt(0.5)!.alpha;
    const a1 = sh.sunAt(0.5, 0.5)!.alpha;
    expect(a1).toBeLessThan(a0);
    expect(sh.sunAt(0.5, 0.5)!.key).not.toBe(sh.sunAt(0.5)!.key);
    expect(sh.sunAt(0.5, 1)).toBeNull();
  });

  test('маска: мокнет земля под открытым небом, вода рябит, под крышей и в стенах — сухо', () => {
    const sim = makeSim(12345);
    const map = sim.map;
    const covered = (tx: number, ty: number) => map.tiles[ty * map.width + tx] === T.INTERIOR;
    const m = wetMask(map, covered);
    let ground = 0;
    for (let i = 0; i < m.length; i++) {
      const t = map.tiles[i];
      if (t === T.WALL || t === T.INTERIOR || t === T.SEWER || t === T.DOOR) expect(m[i]).toBe(0);
      if (t === T.WATER) expect(m[i]).toBe(WET_WATER);
      if (t === T.STREET) expect(m[i]).toBe(WET_GROUND);
      if (m[i] === WET_GROUND) ground++;
    }
    expect(ground).toBeGreaterThan(map.width * map.height * 0.1);
  });

  test('лужи мостовой: в пределах дороги тайла, на брусчатке проспекта — нет', () => {
    const sim = makeSim(12345);
    const mr = new MapRenderer(sim.map);
    const list = mr.streetPuddles();
    expect(list.length).toBeGreaterThan(10);
    const ts = sim.map.tileSize;
    for (const p of list) {
      const w = Math.max(...p.rows);
      const tx = Math.floor(p.x / ts);
      const ty = Math.floor(p.y / ts);
      expect(p.x + w).toBeLessThanOrEqual((tx + 1) * ts);
      expect(p.y + p.rows.length).toBeLessThanOrEqual((ty + 1) * ts);
    }
    const B = RENDER.street.bands.slum;
    for (let k = 0; k < 200; k++) expect(puddleOf(k, k * 3, 7, 0, B, { avenue: true, alley: false }, ts)).toBeNull();
  });

  test('настройки: погода — свой выключатель; на низком качестве — без подробностей', () => {
    const s = defaultAtmo();
    expect(effective(s).weather && effective(s).weatherDetail).toBe(true);
    expect(effective(toggle(s, 'weather')).weather).toBe(false);
    expect(effective(toggle(s, 'on')).weather).toBe(false);
    // Ступени: без лучей → среднее → низкое.
    const low = effective(simplify(simplify(simplify(s)!)!)!);
    expect(low.rays).toBe(false);
    expect(low.weather).toBe(true);
    expect(low.weatherDetail).toBe(false);
  });
});
