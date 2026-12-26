import { describe, expect, test } from 'vitest';
import { combatLab } from './combatLab';
import { Gunner } from '../src/ai/Gunner';
import { Mover } from '../src/ai/Mover';
import { CHARACTER } from '../src/config/entities';
import { BLINDFIRE } from '../src/config/blindfire';
import { canSeeCircle, lineOfSight, throughSmoke } from '../src/world/visibility';
import { T } from '../src/world/tiles';
import type { Brain } from '../src/ai/Brain';
import type { AiContext } from '../src/ai/AiContext';
import type { Character } from '../src/entities/Character';
import type { Corpse } from '../src/systems/CombatSystem';

type Lab = ReturnType<typeof combatLab>;

/** Стоит и стреляет (или подбирает оружие с тел). */
class StandBrain implements Brain {
  readonly mover = new Mover(CHARACTER.walkSpeed);
  readonly gunner: Gunner;
  readonly stateName = 'стоит';
  constructor(ctx: AiContext) {
    this.gunner = new Gunner(ctx.rng);
  }
  update(self: Character, ctx: AiContext, dt: number): void {
    this.gunner.update(self, ctx, dt);
    if (!ctx.scavenge.step(self, this.gunner, this.mover, dt)) this.mover.stop();
    this.mover.update(self, ctx, dt);
    this.gunner.look(self, ctx, dt);
  }
}

function smoke(w: Lab, dx: number, dy: number): void {
  (w.combat as unknown as { addSmoke(x: number, y: number): void }).addSmoke(w.x0 + dx, w.y0 + dy);
}

/** Боец Протектората и повстанец в 220 px, видят друг друга; потом между ними встаёт завеса. */
function duel(on: boolean) {
  const w = combatLab({ blindFire: on });
  const a = w.put('cp', -110, 0, 'mp7');
  const b = w.put('rebel', 110, 0, 'ak74');
  a.brain = new StandBrain(w.sim.ctx);
  w.step(60);
  expect((a.brain as StandBrain).gunner.target).toBe(b);
  smoke(w, 0, 0);
  w.step(10);
  return { w, a, b };
}

describe('дым и огонь вслепую', () => {
  test('в завесе видно в упор, дальше — нет; поровну с обеих сторон; без части мира — как раньше', () => {
    const w = combatLab({ blindFire: true });
    smoke(w, 0, 0);
    const sees = (ax: number, bx: number) => lineOfSight(w.sim.map, w.x0 + ax, w.y0, w.x0 + bx, w.y0);
    expect(sees(-20, 20)).toBe(true);
    expect(sees(20, -20)).toBe(true);
    // Снаружи внутрь — только край; насквозь — нет.
    expect(sees(-120, 0)).toBe(false);
    expect(sees(0, -120)).toBe(false);
    expect(sees(-120, 120)).toBe(false);
    for (const [a, b] of [[-120, -30], [-90, 10], [-40, 40], [-64, 5]]) expect(sees(a, b)).toBe(sees(b, a));
    expect(BLINDFIRE.near).toBeLessThan(64);

    const old = combatLab();
    smoke(old, 0, 0);
    expect(lineOfSight(old.sim.map, old.x0 - 20, old.y0, old.x0 + 20, old.y0)).toBe(false);
  });

  test('врага закрыл дым — поливает завесу; без части мира молчит', { timeout: 60_000 }, () => {
    const { w, a, b } = duel(true);
    expect(canSeeCircle(w.sim.map, a.x, a.y, b.x, b.y, b.radius)).toBe(false);
    expect(throughSmoke(w.sim.map, a.x, a.y, b.x, b.y)).toBe(true);
    const n = w.combat.blindStats.shots;
    w.step(5 * 60);
    expect(w.combat.blindStats.shots - n).toBeGreaterThan(8);

    const old = duel(false);
    const shots = old.w.combat.shotsFired;
    old.w.step(4 * 60);
    expect(old.w.combat.blindStats.shots).toBe(0);
    expect(old.w.combat.shotsFired).toBe(shots);
  });

  test('сквозь стену и сквозь своего в дым не стреляют', { timeout: 60_000 }, () => {
    const { w } = duel(true);
    // Стена перед завесой — ни до врага, ни до дыма не достать.
    w.tile(-5, -14, -5, 14, T.WALL);
    // Начатую до стены очередь (до 13 патронов) достреливает.
    w.step(100);
    const n = w.combat.blindStats.shots;
    w.step(4 * 60);
    expect(w.combat.blindStats.shots).toBe(n);

    const two = duel(true);
    const mate = two.w.put('cp', -40, 0, 'mp7');
    two.w.step(4 * 60);
    expect(mate.health).toBe(mate.maxHealth);
  });
});

describe('оружие с тел', () => {
  const body = (w: Lab, dx: number, loot: Corpse['loot']): Corpse => {
    const k = { x: w.x0 + dx, y: w.y0, faction: 'cp', profession: null, killer: null, rank: 0, name: 'тело', until: 1e9, loot, pid: -1, t: 0 } as unknown as Corpse;
    w.combat.corpses.push(k);
    return k;
  };

  test('с пистолетом у тела с автоматом — берёт автомат и патроны; лучшего нет — не подходит', { timeout: 60_000 }, () => {
    const w = combatLab({ scavenge: true });
    const c = w.put('rebel', 0, 0, 'rebel_pistol');
    c.brain = new StandBrain(w.sim.ctx);
    const k = body(w, 90, [{ id: 'm4a4', qty: 1 }, { id: 'ammo_556', qty: 60 }, { id: 'usp', qty: 1 }]);
    w.step(8 * 60, () => c.inventory.has('m4a4'));
    expect(c.inventory.has('m4a4')).toBe(true);
    expect(c.weapon).toBe('m4a4');
    expect(c.inventory.count('ammo_556')).toBeGreaterThan(0);
    expect(k.loot.some((s) => s.id === 'm4a4')).toBe(false);
    // Пистолет хуже — остался на теле.
    w.step(6 * 60);
    expect(k.loot.some((s) => s.id === 'usp')).toBe(true);
    expect(w.sim.ctx.scavenge.stats.guns).toBe(1);
  });

  test('ВС в мирном городе тела не обирают; вдвоём к одному телу не идут; без части мира — никто', { timeout: 60_000 }, () => {
    const w = combatLab({ scavenge: true });
    const cop = w.put('cp', 0, 0, 'usp');
    cop.brain = new StandBrain(w.sim.ctx);
    body(w, 60, [{ id: 'm4a4', qty: 1 }, { id: 'ammo_556', qty: 60 }]);
    w.step(5 * 60);
    expect(cop.inventory.has('m4a4')).toBe(false);

    const two = combatLab({ scavenge: true });
    const pair = [two.put('rebel', 0, -30, 'rebel_pistol'), two.put('rebel', 0, 30, 'rebel_pistol')];
    for (const c of pair) c.brain = new StandBrain(two.sim.ctx);
    body(two, 90, [{ id: 'ak74', qty: 1 }, { id: 'ammo_545', qty: 60 }]);
    let most = 0;
    two.step(8 * 60, () => void (most = Math.max(most, pair.filter((c) => two.sim.ctx.scavenge.tripOf(c)).length)));
    expect(most).toBe(1);
    expect(pair.filter((c) => c.inventory.has('ak74')).length).toBe(1);

    const old = combatLab();
    const c = old.put('rebel', 0, 0, 'rebel_pistol');
    c.brain = new StandBrain(old.sim.ctx);
    body(old, 60, [{ id: 'ak74', qty: 1 }, { id: 'ammo_545', qty: 60 }]);
    old.step(5 * 60);
    expect(c.inventory.has('ak74')).toBe(false);
  });
});
