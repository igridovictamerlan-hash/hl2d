import { describe, expect, it } from 'vitest';
import { hitKindAt, muffling, stepKindAt, surveyEcho, surveyPlace, wallsBetween } from '../src/audio/acoustics';
import { Noise, peakOf, type Buf } from '../src/audio/dsp';
import { SOUNDS } from '../src/audio/sounds';
import { AUDIO } from '../src/config/audio';
import { GUN_ALIAS, GUN_HANDLING, GUN_SOUND, ODD_GUNS } from '../src/config/gunsound';
import { WEAPONS, type WeaponId } from '../src/config/items';
import { GameMap } from '../src/world/GameMap';
import { T } from '../src/world/tiles';

const rateOf = (name: string) => Math.min(48000, SOUNDS[name].sr ?? 48000);
const render = (name: string, seed = 7) => SOUNDS[name].render(rateOf(name), new Noise(seed), 0);

/** Доля энергии звука в полосе lo..hi Гц (медленное преобразование Фурье по сетке частот — хватает для сравнения). */
function share(x: Buf, sr: number, lo: number, hi: number): number {
  let part = 0;
  let all = 0;
  const n = Math.min(x.length, Math.round(sr * 0.25));
  for (let f = 30; f < Math.min(sr * 0.45, 12000); f *= 1.06) {
    const w = (2 * Math.PI * f) / sr;
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      re += x[i] * Math.cos(w * i);
      im += x[i] * Math.sin(w * i);
    }
    // Шаг сетки пропорционален частоте — энергия на октаву.
    const e = (re * re + im * im) * f;
    all += e;
    if (f >= lo && f < hi) part += e;
  }
  return part / all;
}

/** Когда набралась доля k энергии, с. */
function energyTime(x: Buf, sr: number, k: number): number {
  let all = 0;
  for (const v of x) all += v * v;
  let s = 0;
  for (let i = 0; i < x.length; i++) if ((s += x[i] * x[i]) >= all * k) return i / sr;
  return x.length / sr;
}

/** Комната 10×10 за стеной, дальше — улица, железная стена и вода. */
function box(): GameMap {
  const w = 60;
  const h = 30;
  const tiles = new Uint8Array(w * h).fill(T.STREET);
  const set = (x: number, y: number, t: number) => (tiles[y * w + x] = t);
  for (let y = 5; y <= 16; y++) for (let x = 5; x <= 16; x++) set(x, y, x === 5 || y === 5 || x === 16 || y === 16 ? T.WALL : T.INTERIOR);
  for (let y = 0; y < h; y++) set(40, y, T.METAL);
  for (let y = 0; y < h; y++) for (let x = 50; x < w; x++) set(x, y, T.WATER);
  set(30, 20, T.GARDEN);
  set(31, 20, T.SEWER_WATER);
  set(32, 20, T.WASTE);
  return new GameMap(w, h, 16, tiles, new Uint8Array(w * h), [], [], 1, 'box');
}
const at = (t: number) => t * 16 + 8;

describe('звуки: рецепты', () => {
  it('все считаются без NaN, не громче единицы, конец — тишина, у петель — без щелчка на стыке', () => {
    for (const [name, d] of Object.entries(SOUNDS)) {
      const ch = render(name);
      expect(ch.length, name).toBeGreaterThan(0);
      expect(ch.length, name).toBeLessThan(3);
      const peak = peakOf(ch);
      expect(Number.isFinite(peak), name).toBe(true);
      expect(peak, name).toBeGreaterThan(0.3);
      expect(peak, name).toBeLessThanOrEqual(1.0001);
      for (const x of ch) {
        expect(x.some((v) => !Number.isFinite(v)), name).toBe(false);
        if (!d.loop) {
          expect(Math.abs(x[x.length - 1]), name).toBeLessThan(0.01);
          continue;
        }
        // Скачок через стык — не больше обычного скачка между соседними отсчётами.
        let step = 0;
        for (let i = 1; i < x.length; i++) step = Math.max(step, Math.abs(x[i] - x[i - 1]));
        expect(Math.abs(x[0] - x[x.length - 1]), name).toBeLessThanOrEqual(step);
      }
    }
  });

  it('один и тот же звук при том же числе, разные варианты — разные', () => {
    expect(render('gun_ak74', 3)[0]).toEqual(render('gun_ak74', 3)[0]);
    expect(render('gun_ak74', 3)[0]).not.toEqual(render('gun_ak74', 4)[0]);
  });

  it('у каждого ствола есть голос, а у перезарядки и затвора — звуки', () => {
    for (const id of Object.keys(WEAPONS) as WeaponId[]) {
      const w = WEAPONS[id];
      if (w.mode === 'melee') continue;
      const key = GUN_ALIAS[id]?.of ?? id;
      const v = GUN_SOUND[key as WeaponId] ?? ODD_GUNS[key as keyof typeof ODD_GUNS];
      expect(v, id).toBeTruthy();
      expect(SOUNDS[`gun_${key}`], id).toBeTruthy();
      if (v!.farGain > 0) expect(SOUNDS[`far_${key}`], id).toBeTruthy();
      for (const [name] of GUN_HANDLING.reload[w.class]) expect(SOUNDS[name], name).toBeTruthy();
      const cycle = GUN_HANDLING.cycle[id];
      if (cycle) expect(SOUNDS[cycle[0]], cycle[0]).toBeTruthy();
    }
  });

  it('выстрел — хлопок, а не тон: фронт за миллисекунды, энергия по всем полосам, ни одна не забивает остальные', () => {
    for (const id of Object.keys(GUN_SOUND)) {
      const x = render(`gun_${id}`)[0];
      const sr = rateOf(`gun_${id}`);
      let first = 0;
      while (Math.abs(x[first]) < 0.5) first++;
      expect(first / sr, id).toBeLessThan(0.006);
      const low = share(x, sr, 30, 250);
      const mid = share(x, sr, 250, 2500);
      const high = share(x, sr, 2500, 12000);
      expect(mid, id).toBeGreaterThan(0.25);
      expect(low, id).toBeLessThan(0.7);
      expect(low, id).toBeGreaterThan(0.05);
      expect(high, id).toBeGreaterThan(0.02);
    }
  });

  it('дробовик и снайперская — гулче и дольше пистолета и MP7, вдали любой глуше, чем вблизи', () => {
    const len = (id: string) => energyTime(render(`gun_${id}`)[0], 48000, 0.95);
    expect(len('spas12')).toBeGreaterThan(len('usp') * 2);
    expect(len('sniper')).toBeGreaterThan(len('m4a4') * 1.5);
    const low = (id: string) => share(render(`gun_${id}`)[0], 48000, 30, 250);
    expect(low('spas12')).toBeGreaterThan(low('m4a4'));
    for (const id of ['usp', 'm4a4', 'ak74', 'sniper']) {
      expect(share(render(`far_${id}`)[0], rateOf(`far_${id}`), 2500, 12000), id).toBeLessThan(0.03);
      // Раскат тянется: последние проценты энергии — намного позже хлопка.
      expect(energyTime(render(`far_${id}`)[0], rateOf(`far_${id}`), 0.95), id).toBeGreaterThan(0.4);
    }
  });
});

describe('звуки: место и стены', () => {
  it('отзвук выстрела: от дальнего фасада и обоих склонов, а не от стены вплотную и не с простора без конца', () => {
    const w = 260;
    const h = 120;
    const tiles = new Uint8Array(w * h).fill(T.STREET);
    // Улица с запада на восток: дома вплотную к северу и югу, на востоке через 50 тайлов — торец, на западе торца нет —
    // отвечают дальние фасады вдоль улицы.
    for (let x = 0; x < w; x++) for (const y of [57, 63]) tiles[y * w + x] = T.WALL;
    for (let y = 57; y <= 63; y++) tiles[y * w + 200] = T.WALL;
    const map = new GameMap(w, h, 16, tiles, new Uint8Array(w * h), [], [], 1, 'street');
    const e = surveyEcho(map, at(150), at(60));
    const [east, west, north, south] = e.walls;
    expect(east).toBeGreaterThan(40 * 16);
    expect(east).toBeLessThan(51 * 16);
    expect(west).toBeGreaterThan(AUDIO.echo.walls.from);
    expect(north).toBe(0);
    expect(south).toBe(0);
    expect(e.hills[0]).toBeCloseTo(at(60));
    expect(e.hills[1]).toBeCloseTo(h * 16 - at(60));
    const field = new GameMap(w, h, 16, new Uint8Array(w * h).fill(T.STREET), new Uint8Array(w * h), [], [], 1, 'field');
    expect(surveyEcho(field, at(130), at(60)).walls.slice(0, 2)).toEqual([0, 0]);
    // Отзвук слышно отдельно от хлопка и не позже предела.
    for (const d of [east, west, ...e.hills]) {
      const t = (2 * d) / AUDIO.soundSpeed;
      expect(t).toBeGreaterThan(0.08);
      expect(t).toBeLessThan(AUDIO.echo.max);
    }
  });

  it('комната, улица и простор — разное эхо; вода рядом слышна', () => {
    const map = box();
    const room = surveyPlace(map, at(10), at(10));
    expect(room.indoor).toBe(1);
    expect(room.room).toBeGreaterThan(0.9);
    const out = surveyPlace(map, at(28), at(15));
    expect(out.indoor).toBe(0);
    expect(out.room).toBe(0);
    expect(out.street + out.open).toBeCloseTo(1);
    expect(out.right).toBeLessThan(AUDIO.place.reach);
    expect(surveyPlace(map, at(48), at(15)).water).toBeGreaterThan(out.water);
  });

  it('стена глушит, в доме — сильнее, чем через крыши на улице', () => {
    const map = box();
    expect(wallsBetween(map, at(20), at(10), at(30), at(10))).toBe(0);
    expect(muffling(map, at(20), at(10), at(30), at(10))).toBe(0);
    expect(wallsBetween(map, at(10), at(10), at(20), at(10))).toBe(1);
    const inside = muffling(map, at(10), at(10), at(20), at(10));
    const over = muffling(map, at(36), at(10), at(44), at(10));
    expect(inside).toBeGreaterThan(over);
    expect(over).toBeGreaterThan(0);
    expect(inside).toBeLessThan(1);
  });

  it('шаг и пуля звучат по тому, на что пришлись', () => {
    const map = box();
    expect(stepKindAt(map, at(10), at(10))).toBe('wood');
    expect(stepKindAt(map, at(25), at(10))).toBe('stone');
    expect(stepKindAt(map, at(30), at(20))).toBe('grass');
    expect(stepKindAt(map, at(31), at(20))).toBe('water');
    expect(stepKindAt(map, at(32), at(20))).toBe('dirt');
    expect(hitKindAt(map, 40 * 16 - 1, at(10), 0)).toBe('metal');
    expect(hitKindAt(map, 17 * 16 + 1, at(10), Math.PI)).toBe('stone');
    expect(hitKindAt(map, at(32), at(20), 0)).toBe('dirt');
  });
});
