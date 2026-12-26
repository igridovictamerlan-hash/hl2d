import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { equipKit, poiWorld } from '../src/systems/Population';
import { createCharacter } from '../src/entities/factory';
import { Gunner } from '../src/ai/Gunner';
import { Rng } from '../src/core/rng';
import { TEMPO } from '../src/config/tempo';
import { CHARACTER } from '../src/config/entities';
import { WEAPONS } from '../src/config/items';
import { CP_UNIT } from '../src/config/factions';
import { weaponPose } from '../src/entities/weaponPose';
import { falloffMul } from '../src/systems/CombatSystem';
import type { Character } from '../src/entities/Character';

const DEG = Math.PI / 180;

/**
 * Мир с весом тела и темпом перестрелки (или без темпа); бойцы без мозга на площади. Попадания телом выключены:
 * темп проверяется сам по себе (выбитый из хвата ствол сбросил бы прицел, который здесь сбивает вздрагивание).
 */
function setup(tempo = true) {
  const sim = makeSim(12346, { features: { weight: true, tempo, impact: false } });
  sim.war.command.paused = true;
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  const p = poiWorld(sim.ctx, 'plaza_center')!;
  const fighter = (faction: 'cp' | 'rebel', dx: number, kit: string, weapon: string): Character => {
    const a = sim.nav.nearestWalkable(p.x + dx, p.y, 4);
    const c = createCharacter(sim.entities, sim.ctx.rng, faction, sim.nav.worldX(a), sim.nav.worldY(a));
    c.brain = null;
    equipKit(c, kit, sim.ctx);
    sim.combat.equip(c, weapon as never);
    return c;
  };
  const steps = (secs: number) => {
    for (let i = 0; i < Math.round(secs * 60); i++) sim.step();
  };
  return { sim, p, fighter, steps };
}

describe('темп перестрелки: качание ствола', () => {
  test('ствол плавает в пределах размаха; прицел и присед — меньше; без темпа — неподвижен', () => {
    const { fighter, steps } = setup();
    const c = fighter('rebel', 0, 'rebel', 'ak74');
    steps(1.5);
    const hip = c.swayAmp;
    expect(hip).toBeCloseTo(TEMPO.sway.base.rifle! * (1 + TEMPO.sway.load * c.burden), 1);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < 240; i++) {
      steps(1 / 60);
      lo = Math.min(lo, c.sway);
      hi = Math.max(hi, c.sway);
      expect(Math.abs(c.sway)).toBeLessThanOrEqual(c.swayAmp * DEG + 1e-9);
    }
    // Плавает, а не стоит.
    expect(hi - lo).toBeGreaterThan(hip * DEG * 0.5);
    c.aiming = true;
    steps(2);
    expect(c.aim).toBe(1);
    const aimed = c.swayAmp;
    expect(aimed).toBeLessThan(hip * 0.5);
    c.crouch = true;
    steps(1.5);
    expect(c.swayAmp).toBeLessThan(aimed * 0.7);
    // Модель оружия и пуля — по стволу с качанием.
    expect(weaponPose(c, false).ang).toBeCloseTo(c.facing + c.kick + c.sway, 6);

    const { fighter: f2, steps: s2 } = setup(false);
    const d = f2('rebel', 0, 'rebel', 'ak74');
    s2(2);
    expect(d.sway).toBe(0);
    expect(d.swayAmp).toBe(0);
  });

  test('после бега запыхался — ствол качается сильнее, потом успокаивается', () => {
    const { fighter, steps } = setup();
    const c = fighter('rebel', 0, 'rebel', 'ak74');
    steps(1.5);
    const calm = c.swayAmp;
    // Бег туда-обратно по площади.
    for (let k = 0; k < 4; k++) {
      c.wantX = (k % 2 ? -1 : 1) * CHARACTER.runSpeed;
      steps(1.6);
    }
    c.wantX = 0;
    expect(c.winded).toBeGreaterThan(0.4);
    steps(0.8);
    expect(c.swayAmp).toBeGreaterThan(calm * 1.4);
    steps(8);
    expect(c.winded).toBe(0);
    expect(c.swayAmp).toBeCloseTo(calm, 1);
  });

  test('попадание: раненый вздрагивает — прицел сбит, ствол дёрнуло, качание шире', () => {
    const { sim, fighter, steps } = setup();
    const a = fighter('cp', -80, 'cp', 'usp');
    const b = fighter('rebel', 80, 'rebel', 'ak74');
    b.aiming = true;
    steps(2);
    expect(b.aim).toBe(1);
    const amp = b.swayAmp;
    const kick = b.kick;
    sim.combat.applyHit(b, 'usp', 'arm', a);
    expect(b.fit).toBe(true);
    expect(b.aim).toBeCloseTo(TEMPO.flinch.aimKeep, 5);
    expect(Math.abs(b.kick - kick)).toBeGreaterThanOrEqual(TEMPO.flinch.kick[0] * DEG - 1e-9);
    expect(b.flinch).toBe(1);
    steps(0.3);
    expect(b.swayAmp).toBeGreaterThan(amp + 0.5);
    steps(TEMPO.flinch.time);
    expect(b.flinch).toBe(0);
  });

  test('пуля слабее на TEMPO.damageMul', () => {
    for (const tempo of [false, true]) {
      const { sim, fighter } = setup(tempo);
      const a = fighter('cp', -60, 'cp', 'usp');
      for (let i = 0; i < 60; i++) sim.step();
      a.mag = WEAPONS.usp.magazine;
      sim.combat.fire(a, a.x + 200, a.y);
      expect(sim.combat.bullets.length).toBeGreaterThan(0);
      const b = sim.combat.bullets[sim.combat.bullets.length - 1];
      expect(b.damage).toBeCloseTo(WEAPONS.usp.damage * falloffMul(WEAPONS.usp, b.end + a.radius) * (tempo ? TEMPO.damageMul : 1), 5);
    }
  });
});

describe('темп перестрелки: ИИ', () => {
  test('NPC открывает огонь позже и стреляет реже, но ведёт бой', { timeout: 60_000 }, () => {
    const firstShot = (tempo: boolean) => {
      const { sim, fighter } = setup(tempo);
      const cp = fighter('cp', -150, 'cp_su', 'm4a4');
      cp.rank = CP_UNIT.su3;
      const r = fighter('rebel', 150, 'rebel', 'ak74');
      r.hostile = true;
      cp.facing = 0;
      const g = new Gunner(new Rng(99));
      sim.entities.rebuildHash();
      const shots0 = sim.combat.shotsFired;
      let first = -1;
      for (let i = 0; i < 60 * 6; i++) {
        g.update(cp, sim.ctx, 1 / 60);
        g.look(cp, sim.ctx, 1 / 60);
        sim.step();
        if (first < 0 && sim.combat.shotsFired > shots0) first = i / 60;
      }
      return { first, shots: sim.combat.shotsFired - shots0 };
    };
    const before = firstShot(false);
    const after = firstShot(true);
    expect(before.first).toBeGreaterThan(0);
    expect(after.first).toBeGreaterThan(before.first);
    expect(after.shots).toBeGreaterThan(3);
  });
});
