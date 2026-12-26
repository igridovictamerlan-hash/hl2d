import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { computeWalk, WALK } from '../src/world/streetDetail';
import { PIXEL_FONT_H, pixelTextWidth } from '../src/world/pixelFont';
import { treeSway } from '../src/world/StreetProps';
import { staticLights } from '../src/world/Lighting';
import { LIGHTING } from '../src/config/lighting';
import { RENDER } from '../src/config/render';
import { ARBAT } from '../src/config/arbat';
import { T } from '../src/world/tiles';
import { MapRenderer } from '../src/world/MapRenderer';

describe('улицы: тротуар, вывески, фонари, деревья', () => {
  test('тротуар — по сторонам, где дом, и вокруг угла дома (диагональ)', () => {
    // 5 × 4: дом # в левом верхнем углу (2 × 2), остальное — улица.
    const plan = ['##...', '##...', '.....', '.....'];
    const w = 5;
    const h = 4;
    const at = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && plan[y][x] === '#';
    const walk = computeWalk(w, h, (i) => plan[Math.floor(i / w)][i % w] === '.', at);
    // Справа от дома — тротуар по западной стороне, под домом — по северной.
    expect(walk[0 * w + 2]).toBe(WALK.W);
    expect(walk[1 * w + 2]).toBe(WALK.W);
    expect(walk[2 * w + 0]).toBe(WALK.N);
    expect(walk[2 * w + 1]).toBe(WALK.N);
    // У внешнего угла дома — только угол (тротуар огибает дом).
    expect(walk[2 * w + 2]).toBe(WALK.NW);
    // Дальше от дома тротуара нет; сам дом — не улица.
    expect(walk[3 * w + 3]).toBe(0);
    expect(walk[0]).toBe(0);
  });

  test('мостовая карты: тротуар есть у улиц вдоль домов, у полос достатка — свои доли сора', () => {
    const sim = makeSim(12345);
    const mr = new MapRenderer(sim.map) as unknown as { walk: Uint8Array; ground: Uint8Array };
    let streets = 0;
    let walked = 0;
    for (let i = 0; i < sim.map.tiles.length; i++) {
      if (sim.map.tiles[i] !== T.STREET) continue;
      streets++;
      if (mr.walk[i] & (WALK.N | WALK.E | WALK.S | WALK.W)) walked++;
      expect(mr.ground[i]).toBe(1);
    }
    expect(walked).toBeGreaterThan(streets * 0.1);
    const B = RENDER.street.bands;
    // Слобода — грязнее Верхнего города, без бордюра; Верхний город — без сорняков.
    expect(B.slum.litter).toBeGreaterThan(B.upper.litter);
    expect(B.slum.puddle).toBeGreaterThan(B.upper.puddle);
    expect(B.slum.curb).toBe(false);
    expect(B.upper.curb && B.old.curb).toBe(true);
    expect(B.upper.weed).toBe(0);
  });

  test('пиксельный шрифт: у каждой буквы вывесок — свой знак в 5 рядов', () => {
    const signs = [...ARBAT.shops, ...ARBAT.cafes, ...ARBAT.kiosks].map((d) => d.sign).concat(ARBAT.canteen.sign, 'ПРОТЕКТОРАТ', 'СТОП', 'ВЫЕЗД', 'ВС');
    for (const s of signs) {
      for (const ch of s) {
        // Пробел — шириной 2, любая буква шире 0 и не «пробел по умолчанию».
        if (ch === ' ') continue;
        const w = pixelTextWidth(ch);
        expect(w, `знак «${ch}» в «${s}»`).toBeGreaterThan(0);
        expect(pixelTextWidth(ch + ch)).toBe(w * 2 + 1);
      }
    }
    expect(PIXEL_FONT_H).toBe(5);
    // Надпись ларька помещается на крышу ларька (3 тайла и 2 тайла поперёк).
    for (const k of ARBAT.kiosks) expect(pixelTextWidth(k.sign) + 4).toBeLessThanOrEqual(2 * 16);
  });

  test('крона качается на ветру в пределах sway, у деревьев — своя фаза', () => {
    const F = RENDER.effects.furniture;
    let lo = Infinity;
    let hi = -Infinity;
    for (let t = 0; t < 30; t += 0.05) {
      const d = treeSway(t, 1.3);
      lo = Math.min(lo, d);
      hi = Math.max(hi, d);
      expect(Math.abs(d)).toBeLessThanOrEqual(F.sway + 1e-9);
    }
    expect(hi - lo).toBeGreaterThan(F.sway);
    expect(treeSway(2, 0)).not.toBeCloseTo(treeSway(2, 2), 3);
  });

  test('фонари: только у стен домов; пятно света — на земле, ореол — у плафона над столбом', () => {
    const sim = makeSim(12345);
    const { map } = sim;
    const lamps = sim.ctx.street.lamps;
    expect(lamps.length).toBeGreaterThan(0);
    const ts = map.tileSize;
    for (const l of lamps) {
      // Стена — за столбом, против нормали к улице.
      const wx = Math.floor((l.x - l.nx * ts * 0.5) / ts);
      const wy = Math.floor((l.y - l.ny * ts * 0.5) / ts);
      expect([T.WALL, T.METAL]).toContain(map.tileAt(wx, wy));
    }
    const lights = staticLights(map, lamps, [], []).filter((l) => l.color === LIGHTING.lamp.color);
    for (let k = 0; k < lamps.length; k++) {
      const l = lamps[k];
      const L = lights[k];
      expect(L.x).toBeCloseTo(l.x + l.nx * LIGHTING.lamp.head, 6);
      expect(L.glow).toEqual({ x: l.x, y: l.y - RENDER.effects.lamp.lift });
    }
    expect(RENDER.effects.lamp.lift).toBeLessThan(RENDER.effects.lamp.height);
  });
});
