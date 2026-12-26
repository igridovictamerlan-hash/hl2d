import { describe, expect, test } from 'vitest';
import { combatLab } from './combatLab';
import { BALLISTICS } from '../src/config/ballistics';
import { WEAPONS } from '../src/config/items';

const LIFE = 1e6;

describe('полёт пули', () => {
  test('от пули можно уйти: шагнул с линии, пока она летит, — мимо (раньше догоняла)', () => {
    const run = (ballistics: boolean) => {
      const w = combatLab({ ballistics });
      const c = w.put('cp', -200, 0, 'ar2');
      const t = w.put('rebel', 200, 0);
      w.combat.fire(c, t.x, t.y - 4);
      t.y += 60;
      t.prevY = t.y;
      w.sim.entities.rebuildHash();
      w.step(60);
      return LIFE - t.health;
    };
    expect(run(false)).toBeGreaterThan(0);
    expect(run(true)).toBe(0);
  });

  test('шагнул на линию, когда пуля ещё не долетела, — поймал её вместо цели', () => {
    const w = combatLab();
    const c = w.put('cp', -200, 0, 'mp7');
    const t = w.put('rebel', 200, 0);
    const o = w.put('rebel', 120, 80);
    w.combat.fire(c, t.x, t.y - 4);
    o.y = o.prevY = t.y;
    w.sim.entities.rebuildHash();
    w.step(60);
    expect(LIFE - o.health).toBeGreaterThan(0);
    expect(t.health).toBe(LIFE);
  });

  test('навылет: винтовочная пуля задевает и того, кто сзади, — слабее и только его; дробь — никогда', () => {
    const w = combatLab();
    let second = 0;
    let third = 0;
    const c = w.put('cp', -200, 0, 'sniper');
    const row = [0, 60, 120].map((dx) => w.put('rebel', dx, 0));
    for (const t of row) t.gear = {};
    for (let i = 0; i < 30; i++) {
      for (const t of row) {
        t.health = LIFE;
        t.x = t.prevX = w.x0 + [0, 60, 120][row.indexOf(t)];
        t.y = t.prevY = w.y0;
      }
      w.sim.entities.rebuildHash();
      c.mag = 1;
      c.nextShot = 0;
      c.reloadUntil = c.recoil = c.kick = c.lowered = 0;
      c.facing = 0;
      w.combat.fire(c, row[0].x, row[0].y - 4);
      w.step(40);
      const [a, b, d] = row.map((t) => LIFE - t.health);
      expect(a).toBeGreaterThan(0);
      if (b > 0) {
        second++;
        expect(b).toBeLessThan(WEAPONS.sniper.damage);
      }
      if (d > 0) third++;
    }
    // Шанс навылет у снайперской — 90 %, но пуля отклоняется и может пройти мимо второго.
    expect(second).toBeGreaterThan(10);
    expect(BALLISTICS.through.chance.shotgun).toBeUndefined();
    // Насквозь двоих не проходит: третий цел, если пуля не разминулась со вторым.
    expect(third).toBeLessThanOrEqual(30 - second);
  });

  test('двумя шеренгами: стоящий стреляет поверх присевшего своего — и если сам присел, пока пуля летит', () => {
    const run = (fieldcraft: boolean) => {
      const w = combatLab({ fieldcraft });
      const c = w.put('cp', -200, 0, 'mp7');
      const f = w.put('cp', -160, 0);
      const t = w.put('rebel', 200, 0);
      f.crouch = true;
      w.combat.fire(c, t.x, t.y - 4);
      c.crouch = true;
      w.step(60);
      return { friend: LIFE - f.health, enemy: LIFE - t.health };
    };
    const on = run(true);
    expect(on.friend).toBe(0);
    expect(on.enemy).toBeGreaterThan(0);
    expect(run(false).friend).toBeGreaterThan(0);
  });
});
