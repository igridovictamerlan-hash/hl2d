import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { poiWorld } from '../src/systems/Population';
import { spawnRole } from '../src/systems/Roster';
import { CP_UNIT } from '../src/config/factions';
import { RICOCHET } from '../src/config/ricochet';
import type { Character } from '../src/entities/Character';
import type { WeaponId } from '../src/config/items';

type Sim = ReturnType<typeof makeSim>;

/** Мир с рикошетом (или без), стрелок-повстанец и цель на площади, без мозгов (стоят и не отвечают). */
function setup(ricochet = true) {
  const sim = makeSim(12345, { features: { ricochet } });
  sim.war.command.paused = true;
  const p = poiWorld(sim.ctx, 'plaza_center')!;
  const shooter = createCharacter(sim.entities, sim.ctx.rng, 'rebel', p.x - 70, p.y);
  shooter.brain = null;
  const legion = (): Character => {
    const c = spawnRole(sim.ctx, { kind: 'ota', faction: 'ota', profession: 'ota_alpha', division: null, rank: 0, kit: 'ota_alpha' }, { x: p.x, y: p.y })!;
    c.brain = null;
    return c;
  };
  return { sim, p, shooter, legion };
}

/** n одиночных выстрелов из weapon в цель вплотную к прицелу: сколько отскочило и сколько ранило. */
function volley(sim: Sim, shooter: Character, target: Character, weapon: WeaponId, n: number) {
  if (!shooter.inventory.has(weapon)) shooter.inventory.add(weapon, 1);
  sim.combat.equip(shooter, weapon);
  let rico = 0;
  let wounded = 0;
  for (let i = 0; i < n; i++) {
    target.health = target.maxHealth;
    target.bleed = 0;
    shooter.aim = 1;
    shooter.recoil = shooter.kick = 0;
    shooter.mag = 30;
    shooter.nextShot = shooter.reloadUntil = 0;
    shooter.facing = Math.atan2(target.y - shooter.y, target.x - shooter.x);
    const before = sim.combat.ricochets;
    sim.combat.fire(shooter, target.x, target.y);
    for (let k = 0; k < 20; k++) sim.combat.update(1 / 60);
    if (sim.combat.ricochets > before) {
      rico++;
      // Отскочила — не ранила.
      expect(target.health).toBe(target.maxHealth);
      expect(target.bleed).toBe(0);
    } else if (target.health < target.maxHealth) wounded++;
  }
  return { rico, wounded };
}

describe('рикошет от брони Легиона', () => {
  test('обычная пуля отскакивает примерно в 30 % попаданий и тогда не ранит', () => {
    const { sim, shooter, legion } = setup();
    const ota = legion();
    const { rico, wounded } = volley(sim, shooter, ota, 'ak74', 240);
    expect(rico + wounded).toBeGreaterThan(220);
    const share = rico / (rico + wounded);
    expect(share).toBeGreaterThan(RICOCHET.chance - 0.08);
    expect(share).toBeLessThan(RICOCHET.chance + 0.08);
  });

  test('ИВЛ пробивает без рикошетов; не легионер и выключенный рикошет — без рикошетов', () => {
    const a = setup();
    expect(volley(a.sim, a.shooter, a.legion(), 'ar2', 80).rico).toBe(0);
    const b = setup();
    const cp = spawnRole(b.sim.ctx, { kind: 'patrol', faction: 'cp', profession: null, division: null, rank: CP_UNIT.pcu3, kit: 'cp' }, { x: b.p.x, y: b.p.y })!;
    cp.brain = null;
    expect(volley(b.sim, b.shooter, cp, 'ak74', 60).rico).toBe(0);
    const c = setup(false);
    const off = volley(c.sim, c.shooter, c.legion(), 'ak74', 80);
    expect(off.rico).toBe(0);
    expect(off.wounded).toBeGreaterThan(70);
  });

  test('отскочившая пуля уходит в сторону ослабленной, второй раз не отскакивает', () => {
    const { sim, shooter, legion } = setup();
    const ota = legion();
    if (!shooter.inventory.has('ak74')) shooter.inventory.add('ak74', 1);
    sim.combat.equip(shooter, 'ak74');
    let seen = 0;
    for (let i = 0; i < 120 && seen < 10; i++) {
      ota.health = ota.maxHealth;
      shooter.aim = 1;
      shooter.recoil = shooter.kick = 0;
      shooter.mag = 30;
      shooter.nextShot = shooter.reloadUntil = 0;
      const before = sim.combat.ricochets;
      sim.combat.fire(shooter, ota.x, ota.y);
      const shot = sim.combat.bullets[sim.combat.bullets.length - 1];
      for (let k = 0; k < 20 && sim.combat.ricochets === before; k++) sim.combat.update(1 / 60);
      if (sim.combat.ricochets === before) continue;
      const r = sim.combat.bullets.find((b) => b.bounce === 1 && !b.done) ?? sim.combat.bullets.find((b) => b.bounce === 1);
      expect(r).toBeDefined();
      seen++;
      // Поворот не меньше turn[0] − jitter от хода пули, урон и скорость слабее.
      const turn = Math.abs(Math.atan2(shot.dx * r!.dy - shot.dy * r!.dx, shot.dx * r!.dx + shot.dy * r!.dy)) * (180 / Math.PI);
      expect(turn).toBeGreaterThanOrEqual(RICOCHET.turn[0] - RICOCHET.jitter - 0.01);
      expect(turn).toBeLessThanOrEqual(RICOCHET.turn[1] + RICOCHET.jitter + 0.01);
      expect(r!.damage).toBeCloseTo(shot.damage * RICOCHET.damage, 5);
      expect(r!.speed).toBeCloseTo(shot.speed * RICOCHET.speed, 5);
      expect(r!.target).not.toBe(ota);
      // Легионер знает, кто стрелял: стрелок — враг Протектората.
      expect(ota.lastAttacker).toBe(shooter);
      expect(shooter.hostile).toBe(true);
      // Эффект для отрисовки и звука.
      expect(sim.combat.fx.some((f) => f.kind === 'ricochet' && f.target === ota)).toBe(true);
      for (let k = 0; k < 30; k++) sim.combat.update(1 / 60);
    }
    expect(seen).toBeGreaterThanOrEqual(10);
  });

  test('рикошет может ранить того, кто рядом, — слабее прямого попадания', () => {
    const { sim, shooter, legion, p } = setup();
    const ota = legion();
    // Прохожие вокруг легионера — куда бы ни ушла пуля, кто-то может оказаться на пути.
    const ring: Character[] = [];
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2;
      if (Math.abs(Math.cos(a) + 1) < 0.3) continue;
      const c = createCharacter(sim.entities, sim.ctx.rng, 'citizen', p.x + Math.cos(a) * 40, p.y + Math.sin(a) * 40);
      c.brain = null;
      ring.push(c);
    }
    if (!shooter.inventory.has('ak74')) shooter.inventory.add('ak74', 1);
    sim.combat.equip(shooter, 'ak74');
    let hurtBy = 0;
    for (let i = 0; i < 200; i++) {
      ota.health = ota.maxHealth;
      for (const c of ring) c.health = c.maxHealth;
      shooter.aim = 1;
      shooter.recoil = shooter.kick = 0;
      shooter.mag = 30;
      shooter.nextShot = shooter.reloadUntil = 0;
      sim.combat.fire(shooter, ota.x, ota.y);
      for (let k = 0; k < 30; k++) sim.combat.update(1 / 60);
      for (const c of ring) {
        if (c.health >= c.maxHealth) continue;
        hurtBy++;
        // Отскочившая пуля — треть прямого урона АК (66 × 0,8 темпа нет) — не валит с ног.
        expect(c.maxHealth - c.health).toBeLessThan(66 * 0.5 * 2.5);
        c.bleed = 0;
      }
    }
    expect(sim.combat.ricochets).toBeGreaterThan(30);
    expect(hurtBy).toBeGreaterThan(0);
  });
});
