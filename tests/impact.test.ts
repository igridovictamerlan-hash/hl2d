import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { equipKit, poiWorld } from '../src/systems/Population';
import { createCharacter } from '../src/entities/factory';
import { armorOf } from '../src/systems/wounds';
import { turnRate } from '../src/entities/body';
import { IMPACT } from '../src/config/impact';
import { RAGDOLL } from '../src/config/ragdoll';
import { GRENADE } from '../src/config/combat';
import { CP_UNIT } from '../src/config/factions';
import type { Character } from '../src/entities/Character';

const DEG = Math.PI / 180;

/** Мир с весом тела, темпом и попаданиями телом (или без попаданий); бойцы без мозга на площади. */
function setup(impact = true, seed = 12345) {
  const sim = makeSim(seed, { features: { weight: true, tempo: true, impact } });
  sim.war.command.paused = true;
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  const p = poiWorld(sim.ctx, 'plaza_center')!;
  const fighter = (faction: 'cp' | 'rebel' | 'ota', dx: number, kit: string, weapon: string, dy = 0): Character => {
    const a = sim.nav.nearestWalkable(p.x + dx, p.y + dy, 4);
    const c = createCharacter(sim.entities, sim.ctx.rng, faction, sim.nav.worldX(a), sim.nav.worldY(a));
    c.brain = null;
    equipKit(c, kit, sim.ctx);
    if (!c.inventory.has(weapon as never)) c.inventory.add(weapon as never, 1);
    sim.combat.equip(c, weapon as never);
    expect(c.weapon).toBe(weapon);
    return c;
  };
  const steps = (secs: number) => {
    for (let i = 0; i < Math.round(secs * 60); i++) sim.step();
  };
  return { sim, p, fighter, steps };
}

describe('попадания телом: толчок', () => {
  test('пуля толкает по ходу: очередь — пара шагов, тяжёлого в броне — меньше', () => {
    const shove = (kind: 'rebel' | 'ota') => {
      const { sim, fighter, steps } = setup();
      const a = fighter('cp', -90, 'cp', 'm4a4');
      const b = kind === 'ota' ? fighter('ota', 0, 'ota', 'ar2') : fighter('rebel', 0, 'rebel', 'ak74');
      steps(1.5);
      const x0 = b.x;
      const y0 = b.y;
      sim.combat.applyHit(b, 'm4a4', 'torso', a);
      expect(b.fit).toBe(true);
      expect(b.vx).toBeGreaterThan(10);
      steps(1);
      return { dx: b.x - x0, dy: b.y - y0, b };
    };
    const light = shove('rebel');
    // Толкнуло прочь от стрелка (он слева) — вправо, на пару px, не дальше полкорпуса.
    expect(light.dx).toBeGreaterThan(1.2);
    expect(light.dx).toBeLessThan(12);
    expect(Math.abs(light.dy)).toBeLessThan(1);
    const heavy = shove('ota');
    expect(heavy.b.burden).toBeGreaterThan(light.b.burden);
    expect(heavy.dx).toBeLessThan(light.dx);
  });

  test('толчок не складывается в полёт: скорость по ходу удара — не больше IMPACT.push.max', () => {
    const { sim, fighter } = setup();
    const a = fighter('rebel', -60, 'rebel', 'sniper');
    const b = fighter('rebel', 0, 'rebel', 'ak74');
    b.hostile = true;
    for (let k = 0; k < 6; k++) sim.combat.applyHit(b, 'spas12', 'arm', a);
    expect(b.vx).toBeLessThanOrEqual(IMPACT.push.max + 1e-9);
  });
});

describe('попадания телом: по зоне', () => {
  test('в ногу: пошатнулся (шаг короче), от сильной пули — на колено (стоит, стрелять может)', { timeout: 120_000 }, () => {
    const { sim, fighter, steps } = setup();
    const a = fighter('cp', -90, 'cp', 'm4a4');
    const b = fighter('rebel', 0, 'rebel', 'ak74');
    steps(1.5);
    sim.combat.applyHit(b, 'usp', 'leg', a);
    expect(b.stagger).toBeGreaterThan(0.4);
    steps(1 / 60);
    expect(b.speedMul).toBeLessThan(0.8);
    steps(IMPACT.stagger.time + 0.1);
    expect(b.stagger).toBe(0);
    // Снайперская пуля в ногу — на колено с шансом IMPACT.knee.max; несколько попыток (по одному миру на каждую).
    let knelt = 0;
    for (let k = 0; k < 6; k++) {
      const w = setup(true, 100 + k);
      const s = w.fighter('cp', -90, 'cp', 'm4a4');
      const t = w.fighter('rebel', 0, 'rebel', 'ak74');
      t.maxHealth = t.health = 400;
      w.steps(1.2);
      w.sim.combat.applyHit(t, 'sniper', 'leg', s);
      if (t.kneelUntil > w.sim.combat.now) {
        knelt++;
        w.steps(1 / 60);
        expect(t.speedMul).toBe(0);
        // Стрелять с колена можно — как только опомнился от шока.
        expect(w.sim.combat.busy(t)).toBe(false);
        expect(t.nextShot - w.sim.combat.now).toBeLessThanOrEqual(IMPACT.shock.npc.stun[1]);
        w.steps(IMPACT.knee.time + 0.05);
        expect(t.speedMul).toBeGreaterThan(0);
      }
    }
    expect(knelt).toBeGreaterThan(1);
  });

  test('в руку: ствол выбило из хвата — увело, прицел сброшен, выстрела нет, пока не перехватил', () => {
    const { sim, fighter, steps } = setup();
    const a = fighter('cp', -90, 'cp', 'm4a4');
    const b = fighter('rebel', 0, 'rebel', 'ak74');
    b.aiming = true;
    steps(2);
    expect(b.aim).toBe(1);
    expect(sim.combat.canFire(b)).toBe(true);
    const kick = b.kick;
    sim.combat.applyHit(b, 'usp', 'arm', a);
    expect(b.aim).toBe(0);
    expect(Math.abs(b.kick - kick)).toBeGreaterThan((IMPACT.arm.kick[0] - 0.1) * DEG);
    expect(sim.combat.canFire(b)).toBe(false);
    steps(Math.max(IMPACT.arm.regrip[1], IMPACT.shock.npc.stun[1]) + 0.05);
    expect(sim.combat.canFire(b)).toBe(true);
  });

  test('шок: раненый NPC на миг бросает стрелять, потом бьёт реже и шире; проходит, но рана болит, пока не подлечат', () => {
    const { sim, fighter, steps } = setup();
    const a = fighter('cp', -90, 'cp', 'm4a4');
    const b = fighter('rebel', 0, 'rebel', 'ak74');
    b.aiming = true;
    steps(2);
    const calm = sim.combat.spreadOf(b);
    sim.combat.applyHit(b, 'usp', 'torso', a);
    b.bleed = 0;
    expect(b.shock).toBeGreaterThan(0.4);
    expect(sim.combat.canFire(b)).toBe(false);
    expect(sim.combat.spreadOf(b)).toBeGreaterThan(calm + 1);
    const stun = b.nextShot - sim.combat.now;
    expect(stun).toBeGreaterThan(IMPACT.shock.npc.stun[0] * 0.4);
    // Второе попадание сразу следом заминку не продлевает: ответить он всё-таки может.
    steps(0.2);
    const next = b.nextShot;
    sim.combat.applyHit(b, 'usp', 'torso', a);
    b.bleed = 0;
    expect(b.nextShot).toBe(next);
    steps(IMPACT.shock.hold + IMPACT.shock.time + 0.2);
    const pain = IMPACT.shock.npc.pain * (1 - b.health / b.maxHealth);
    expect(b.shock).toBeCloseTo(pain, 2);
    b.health = b.maxHealth;
    steps(1);
    expect(b.shock).toBe(0);
  });

  test('тащит раненого — обеими руками: сам не стреляет, отпустил — может', () => {
    const { sim, fighter, steps } = setup();
    const h = fighter('rebel', 0, 'rebel', 'ak74');
    const t = fighter('rebel', 20, 'rebel', 'ak74');
    steps(2);
    sim.combat.applyHit(t, 'sniper', 'torso', fighter('cp', -120, 'cp', 'm4a4'));
    if (!t.downed) sim.combat.damage(t, t.health + 1, null, 'torso');
    expect(t.downed).toBe(true);
    expect(sim.combat.canFire(h)).toBe(true);
    expect(sim.combat.startDrag(h, t)).toBe(true);
    h.aiming = true;
    steps(1 / 60);
    expect(sim.combat.canFire(h)).toBe(false);
    expect(h.aiming).toBe(false);
    sim.combat.stopDrag(h);
    expect(sim.combat.canFire(h)).toBe(true);
  });

  test('шлем выдержал — оглушён: ствол плавает и поворачивается хуже, потом проходит', () => {
    const { sim, fighter, steps } = setup();
    const a = fighter('rebel', -90, 'rebel', 'ak74');
    const b = fighter('cp', 0, 'cp_su', 'm4a4');
    b.rank = CP_UNIT.su3;
    expect(armorOf(b).head).toBeGreaterThan(0);
    b.maxHealth = b.health = 400;
    steps(1.5);
    const amp = b.swayAmp;
    const turn = turnRate(b, false);
    sim.combat.applyHit(b, 'usp', 'head', a);
    expect(b.fit).toBe(true);
    expect(b.daze).toBeGreaterThan(0.5);
    expect(turnRate(b, false)).toBeLessThan(turn * 0.85);
    steps(0.8);
    expect(b.swayAmp).toBeGreaterThan(amp + 1);
    steps(IMPACT.daze.time);
    expect(b.daze).toBe(0);
  });
});

describe('попадания телом: взрыв, кровь на стене, падение', () => {
  test('взрыв рядом толкает от центра и оглушает, дальше — слабее', () => {
    const { sim, fighter, steps } = setup();
    const near = fighter('rebel', 0, 'rebel', 'ak74');
    const far = fighter('rebel', 0, 'rebel', 'ak74', 60);
    near.maxHealth = near.health = 1000;
    far.maxHealth = far.health = 1000;
    steps(1);
    const thrower = fighter('cp', -200, 'cp', 'm4a4');
    sim.combat.explode(near.x - GRENADE.radius * 0.6, near.y, thrower, 'frag', 1);
    expect(near.daze).toBeGreaterThan(far.daze);
    expect(far.daze).toBeGreaterThan(0);
    expect(near.vx).toBeGreaterThan(20);
  });

  test('стена за раненым — кровь на ней (брызги по ходу пули)', () => {
    const { sim, fighter } = setup();
    const a = fighter('cp', -90, 'cp', 'm4a4');
    const b = fighter('rebel', 0, 'rebel', 'ak74');
    b.maxHealth = b.health = 5000;
    // Стена справа от раненого в пределах IMPACT.splat.reach: ищем такую клетку на площади, ставим его рядом.
    const ts = sim.map.tileSize;
    let spot: { x: number; y: number } | null = null;
    for (let gx = Math.floor(b.x / ts) - 40; gx < Math.floor(b.x / ts) + 40 && !spot; gx++)
      for (let gy = Math.floor(b.y / ts) - 40; gy < Math.floor(b.y / ts) + 40 && !spot; gy++)
        if (sim.map.blocksShot(gx + 1, gy) && !sim.map.blocksShot(gx, gy) && !sim.map.blocksShot(gx - 1, gy) && !sim.map.blocksShot(gx - 2, gy)) spot = { x: gx * ts + ts * 0.5, y: gy * ts + ts * 0.5 };
    expect(spot).not.toBeNull();
    b.x = b.prevX = spot!.x;
    b.y = b.prevY = spot!.y;
    a.x = a.prevX = spot!.x - 40;
    a.y = a.prevY = spot!.y;
    const before = sim.combat.decals.filter((d) => d.kind === 'splat').length;
    for (let k = 0; k < 8; k++) {
      a.nextShot = 0;
      a.mag = 30;
      a.aim = 1;
      sim.combat.fire(a, b.x, b.y);
      for (let t = 0; t < 10; t++) sim.step();
    }
    const splats = sim.combat.decals.filter((d) => d.kind === 'splat');
    expect(splats.length).toBeGreaterThan(before);
    for (const d of splats) expect(d.x).toBeGreaterThan(b.x - 4);
  });

  test('тяжелораненый падает по ходу удара; умер — тело лежит так же, а не падает заново', () => {
    const { sim, fighter, steps } = setup();
    const a = fighter('cp', -90, 'cp', 'm4a4');
    const b = fighter('rebel', 0, 'rebel', 'ak74');
    steps(1);
    b.health = 5;
    sim.combat.applyHit(b, 'm4a4', 'torso', a);
    expect(b.downed).toBe(true);
    expect(Math.cos(b.fallAng)).toBeGreaterThan(0.9);
    const fall = b.fall!;
    expect(fall.push).toBeGreaterThan(RAGDOLL.push.base);
    expect(fall.zone).toBe('torso');
    expect(fall.weapon).toBe('ak74');
    sim.combat.kill(b, a);
    const body = sim.combat.corpses[sim.combat.corpses.length - 1];
    expect(body.fell!.at).toBeLessThan(0);
    expect(body.fell!.ang).toBeCloseTo(b.fallAng, 6);
    expect(body.fell!.doll).toBe(fall);
    expect(fall.jolts.length).toBe(0);
  });
});

describe('попадания телом выключены — как раньше', () => {
  test('без части мира impact пуля не толкает, без колена, оглушения и крови на стене', () => {
    const { sim, fighter, steps } = setup(false);
    const a = fighter('cp', -90, 'cp', 'm4a4');
    const b = fighter('cp', 0, 'cp_su', 'm4a4');
    b.rank = CP_UNIT.su3;
    b.maxHealth = b.health = 1000;
    steps(1);
    const vx = b.vx;
    sim.combat.applyHit(b, 'sniper', 'leg', a);
    sim.combat.applyHit(b, 'usp', 'head', a);
    sim.combat.applyHit(b, 'usp', 'arm', a);
    expect(b.vx).toBe(vx);
    expect(b.stagger).toBe(0);
    expect(b.kneelUntil).toBe(0);
    expect(b.daze).toBe(0);
    expect(sim.combat.decals.some((d) => d.kind === 'splat')).toBe(false);
  });
});
