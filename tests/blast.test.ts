import { describe, expect, test } from 'vitest';
import { Particles } from '../src/world/Particles';
import { RENDER } from '../src/config/render';
import { COZY } from '../src/config/lighting';
import type { Character } from '../src/entities/Character';
import type { CombatSystem, Fx } from '../src/systems/CombatSystem';

/**
 * Взрыв глазами частиц (world/Particles.ts): дым, что рассеивается по ветру, ударная волна, толчок камеры.
 * Бой — заглушка: только поток эффектов (как в heft.test).
 */
function setup(px = 0, py = 0) {
  const parts = new Particles();
  const fx: Fx[] = [];
  const combat = { fx, fxSeq: 0, decals: [], fires: [], blasts: [], now: 0 } as unknown as CombatSystem & { fxSeq: number };
  const player = { x: px, y: py } as unknown as Character;
  const emit = (f: Partial<Fx>) => {
    combat.fxSeq++;
    fx.push({ seq: combat.fxSeq, t: 0, x: 0, y: 0, ang: 0, cls: null, by: null, target: null, zone: null, power: 0, lethal: false, ...f } as Fx);
  };
  const step = (secs: number) => {
    for (let t = 0; t < Math.round(secs * 60); t++) parts.update(combat, player, 1 / 60);
  };
  // Внутренности частиц — для проверки (номера видов — порядок enum K в Particles.ts).
  const raw = parts as unknown as {
    count: number;
    kind: Uint8Array;
    x: Float32Array;
    y: Float32Array;
    size: Float32Array;
    add(kind: number, x: number, y: number, vx: number, vy: number, life: number, size: number, grow?: number, drag?: number): void;
  };
  return { parts, emit, step, raw };
}

const K_SMOKE = 1;
const K_PLUME_DARK = 17;
const K_PLUME = 18;
const R = 88;

describe('взрыв: дым рассеивается', () => {
  test('клубы дыма живут секунды, уходят вверх и по ветру, растут не больше предела, потом тают', () => {
    const { emit, step, raw } = setup(5000, 5000);
    emit({ kind: 'blast', x: 0, y: 0, power: R });
    step(1 / 60);
    const plume = () => {
      const ids: number[] = [];
      for (let i = 0; i < raw.count; i++) if (raw.kind[i] === K_PLUME || raw.kind[i] === K_PLUME_DARK) ids.push(i);
      return ids;
    };
    const first = plume();
    expect(first.length).toBeGreaterThanOrEqual(RENDER.particles.plume.puffs);
    step(4);
    const later = plume();
    expect(later.length).toBeGreaterThan(5);
    // Середина облака ушла вверх (вид ¾) и по ветру.
    const mid = (ids: number[]) => ids.reduce((a, i) => [a[0] + raw.x[i] / ids.length, a[1] + raw.y[i] / ids.length], [0, 0]);
    const [x4, y4] = mid(later);
    expect(y4).toBeLessThan(-20);
    expect(Math.sign(x4)).toBe(Math.sign(COZY.smoke.wind[0]));
    for (const i of later) expect(raw.size[i]).toBeLessThanOrEqual(R * RENDER.particles.plume.maxSize * RENDER.particles.plume.rocketMul * 1.1 + 1e-3);
    step(RENDER.particles.plume.life[1] + RENDER.particles.plume.smolder);
    expect(plume().length).toBe(0);
  });
});

describe('взрыв: ударная волна', () => {
  test('волна сдувает дым, через который проходит, — от центра', () => {
    const { emit, step, raw } = setup(5000, 5000);
    raw.add(K_SMOKE, 100, 0, 0, 0, 3, 4, 0, 2);
    raw.add(K_SMOKE, 0, -100, 0, 0, 3, 4, 0, 2);
    emit({ kind: 'blast', x: 0, y: 0, power: R });
    step(1);
    const smoke: [number, number][] = [];
    for (let i = 0; i < raw.count; i++) if (raw.kind[i] === K_SMOKE) smoke.push([raw.x[i], raw.y[i]]);
    expect(smoke.length).toBe(2);
    const right = smoke.find(([x]) => x > 50)!;
    const up = smoke.find(([, y]) => y < -50)!;
    expect(right[0]).toBeGreaterThan(108);
    expect(up[1]).toBeLessThan(-108);
  });

  test('камеру толкает от взрыва, когда до игрока дошла волна, а не в миг вспышки', () => {
    const { parts, emit, step } = setup(300, 0);
    emit({ kind: 'blast', x: 0, y: 0, power: R });
    step(1 / 60);
    expect(parts.shake).toBe(0);
    expect(Math.abs(parts.kickX)).toBeLessThan(1e-6);
    step(300 / RENDER.particles.blast.shockSpeed + 0.05);
    expect(parts.shake).toBeGreaterThan(0);
    // Взрыв слева от игрока — камеру толкнуло вправо.
    expect(parts.kickX).toBeGreaterThan(0);
  });
});
