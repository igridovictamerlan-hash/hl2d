import { describe, expect, test } from 'vitest';
import { combatLab } from './combatLab';
import type { Character } from '../src/entities/Character';

/**
 * Взрыв среди своих: убитый посреди перебора пострадавших зовёт «свои заметили гибель» — тот перебор не должен сбиться.
 * Раньше сбивался: кому-то доставалось дважды, кому-то ни разу, а дальних зажигательная «лечила» отрицательным уроном.
 */
describe('взрыв: каждому — своё', () => {
  function scene() {
    const lab = combatLab();
    const by = lab.put('cp', -420, -180);
    // Кучка у взрыва (первый в списке соседей погибнет) и свои подальше: видят гибель, но взрыв их не достаёт.
    const close = [[4, 0], [18, 10], [-20, 8], [10, -22], [-14, -18], [26, -6]].map(([x, y]) => lab.put('rebel', x, y));
    const far = [[180, 40], [-190, 20], [150, -120], [-150, 110]].map(([x, y]) => lab.put('rebel', x, y));
    for (const c of close) c.maxHealth = c.health = 10;
    for (const c of far) c.maxHealth = c.health = 100;
    const hits = new Map<Character, number[]>();
    const was = lab.combat.damage.bind(lab.combat);
    // Насмерть, без тяжёлого ранения: нужна гибель посреди перебора.
    lab.combat.damage = (t, amount, a, zone) => {
      hits.set(t, [...(hits.get(t) ?? []), amount]);
      was(t, amount, a, zone, true);
    };
    return { ...lab, by, close, far, hits };
  }

  test('осколочная: в радиусе каждый получает урон один раз', () => {
    const { combat, by, close, far, hits, x0, y0 } = scene();
    combat.explode(x0, y0, by, 'frag', 1);
    expect(close.every((c) => !c.alive)).toBe(true);
    for (const c of close) expect(hits.get(c)?.length).toBe(1);
    for (const c of far) expect(hits.get(c)?.length ?? 0).toBeLessThanOrEqual(1);
  });

  test('зажигательная: дальних не жжёт и не лечит', () => {
    const { combat, by, close, far, hits, x0, y0, step } = scene();
    combat.grenades.push({ kind: 'fire_grenade', x: x0, y: y0, x0, y0, x1: x0, y1: y0, flight: 1, dur: 1, at: combat.now, thrower: by });
    step(1);
    expect(close.filter((c) => !c.alive).length).toBe(close.length);
    for (const c of far) {
      expect(c.health).toBeLessThanOrEqual(c.maxHealth);
      expect(c.burnUntil).toBeLessThanOrEqual(combat.now);
    }
    for (const list of hits.values()) for (const amount of list) expect(amount).toBeGreaterThanOrEqual(0);
  });
});
