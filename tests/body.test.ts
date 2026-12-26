import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { equipKit, poiWorld } from '../src/systems/Population';
import { spawnRole } from '../src/systems/Roster';
import { createCharacter } from '../src/entities/factory';
import { stepPhysics } from '../src/entities/physics';
import { readyTime, swingStep, turnRate } from '../src/entities/body';
import { BODY } from '../src/config/body';
import { CHARACTER } from '../src/config/entities';
import { WEAPONS } from '../src/config/items';
import { CP_UNIT } from '../src/config/factions';
import type { Character } from '../src/entities/Character';

type Sim = ReturnType<typeof makeSim>;

/** Мир с весом тела и пешка на площади (просторно), без мозга — движение задаём сами. */
function setup(weight = true) {
  const sim = makeSim(12345, { features: { weight } });
  const p = poiWorld(sim.ctx, 'plaza_center')!;
  const spot = (dx: number, dy = 0) => {
    const a = sim.nav.nearestWalkable(p.x + dx, p.y + dy, 4);
    return { x: sim.nav.worldX(a), y: sim.nav.worldY(a) };
  };
  const pawn = (faction: 'citizen' | 'cp' | 'rebel' | 'ota', dx = 0, kit: string | null = null): Character => {
    const s = spot(dx);
    const c = createCharacter(sim.entities, sim.ctx.rng, faction, s.x, s.y);
    c.brain = null;
    if (kit) equipKit(c, kit, sim.ctx);
    c.burden = sim.combat.gearKg(c) / BODY.fullLoad;
    return c;
  };
  /** Налегке, с ножом в руке. */
  const light = (dx = 0): Character => {
    const c = pawn('citizen', dx);
    c.inventory.add('knife', 1);
    sim.combat.equip(c, 'knife');
    c.burden = sim.combat.gearKg(c) / BODY.fullLoad;
    return c;
  };
  const physics = (secs: number) => {
    for (let t = 0; t < Math.round(secs * 60); t++) stepPhysics(sim.entities, sim.map, 1 / 60, weight);
  };
  return { sim, p, pawn, light, physics };
}

/** Сколько секунд до скорости v (не дольше max). */
function timeTo(c: Character, physics: (s: number) => void, v: number, max = 3): number {
  for (let t = 0; t < max * 60; t++) {
    physics(1 / 60);
    if (Math.hypot(c.vx, c.vy) >= v) return (t + 1) / 60;
  }
  return max;
}

function run(sim: Sim, seconds: number, until?: () => boolean): number {
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    sim.step();
    if (until && i % 10 === 0 && until()) return i / 60;
  }
  return seconds;
}

describe('вес тела: инерция', () => {
  test('бег набирается, а не включается; с ношей — дольше и медленнее', () => {
    const { light: lightPawn, physics } = setup();
    const light = lightPawn(-40);
    light.wantX = CHARACTER.runSpeed;
    const tLight = timeTo(light, physics, CHARACTER.runSpeed * 0.95);
    // Шаг — быстро, бег — заметно дольше (раньше NPC — 0,27 с, игрок — 0,15 с).
    expect(tLight).toBeGreaterThan(0.45);
    expect(tLight).toBeLessThan(0.8);

    const { pawn: pawn2, physics: physics2 } = setup();
    const heavy = pawn2('ota', 40);
    expect(heavy.burden).toBeGreaterThan(0.5);
    heavy.wantX = -CHARACTER.runSpeed;
    physics2(1.3);
    const top = Math.hypot(heavy.vx, heavy.vy);
    // Бег в выкладке медленнее (шаг прежний).
    const walk = CHARACTER.walkSpeed;
    expect(top).toBeCloseTo(walk + (CHARACTER.runSpeed - walk) * (1 - BODY.move.loadRun * heavy.burden), 0);
    expect(top).toBeLessThan(CHARACTER.runSpeed * 0.97);
    heavy.vx = heavy.vy = 0;
    heavy.wantX = CHARACTER.runSpeed;
    expect(timeTo(heavy, physics2, top * 0.95)).toBeGreaterThan(tLight);
  });

  test('с бега — пара шагов юзом; круто не свернуть', () => {
    const { light, physics } = setup();
    const c = light();
    c.wantX = CHARACTER.runSpeed;
    physics(1.5);
    const x0 = c.x;
    c.wantX = 0;
    let t = 0;
    while (Math.hypot(c.vx, c.vy) > 1 && t < 120) {
      physics(1 / 60);
      t++;
    }
    const slide = c.x - x0;
    expect(slide).toBeGreaterThan(12);
    expect(slide).toBeLessThan(40);
    // Бежал на запад, рванул на север: ещё долю секунды несёт на запад.
    c.wantX = -CHARACTER.runSpeed;
    physics(1);
    expect(c.vx).toBeLessThan(-CHARACTER.runSpeed * 0.95);
    c.wantX = 0;
    c.wantY = -CHARACTER.runSpeed;
    physics(0.1);
    expect(c.vx).toBeLessThan(-70);
  });

  test('со стволом наготове боком и спиной вперёд — медленнее', () => {
    const { sim, pawn, physics } = setup();
    const c = pawn('cp', 0, 'cp');
    sim.combat.equip(c, 'usp');
    c.aiming = true;
    c.facing = 0;
    c.wantX = -CHARACTER.walkSpeed;
    physics(1.5);
    expect(Math.abs(c.vx)).toBeCloseTo(CHARACTER.walkSpeed * BODY.move.back, 0);
    c.wantX = 0;
    c.wantY = CHARACTER.walkSpeed;
    physics(1.5);
    expect(Math.abs(c.vy)).toBeCloseTo(CHARACTER.walkSpeed * BODY.move.strafe, 0);
    // Не целится — идёт как обычно.
    c.aiming = false;
    physics(1);
    expect(Math.abs(c.vy)).toBeCloseTo(CHARACTER.walkSpeed, 0);
  });

  test('без веса тела — прежний разгон одним пределом', () => {
    const { pawn, physics } = setup(false);
    const c = pawn('citizen');
    c.wantX = CHARACTER.runSpeed;
    physics(0.1);
    expect(c.vx).toBeCloseTo(CHARACTER.npcAccel * 0.1, 0);
  });
});

describe('вес оружия', () => {
  test('тяжёлый ствол поворачивается медленнее, к цели — без перелёта', () => {
    const { sim, pawn } = setup();
    const c = pawn('rebel', 0, 'rebel_soldier');
    for (const id of ['usp', 'ak74', 'sniper'] as const) c.inventory.add(id, 1);
    const turnTime = (id: 'usp' | 'ak74' | 'sniper', aiming: boolean) => {
      sim.combat.equip(c, id);
      expect(c.weapon).toBe(id);
      let a = 0;
      let v = 0;
      let max = 0;
      for (let t = 1; t < 300; t++) {
        const r = swingStep(a, v, Math.PI * 0.75, turnRate(c, aiming), 1 / 60);
        a = r.angle;
        v = r.vel;
        max = Math.max(max, a);
        if (Math.abs(a - Math.PI * 0.75) < 0.01) {
          expect(max).toBeLessThanOrEqual(Math.PI * 0.75 + 1e-9);
          return t / 60;
        }
      }
      return 5;
    };
    const pistol = turnTime('usp', false);
    const rifle = turnTime('ak74', false);
    const sniper = turnTime('sniper', false);
    expect(pistol).toBeLessThan(rifle);
    expect(rifle).toBeLessThan(sniper);
    // Пистолет — доля секунды; винтовка в прицеле — заметно дольше, но не «кирпич».
    expect(pistol).toBeLessThan(0.35);
    const rifleAim = turnTime('ak74', true);
    expect(rifleAim).toBeGreaterThan(rifle);
    expect(rifleAim).toBeLessThan(0.9);
  });

  test('на бегу ствол опущен — не стреляет; встал — поднимается за readyTime', () => {
    const { sim, pawn } = setup();
    const c = pawn('rebel', 0, 'rebel_soldier');
    sim.combat.equip(c, 'ak74');
    c.wantX = CHARACTER.runSpeed;
    for (let t = 0; t < 90; t++) sim.step();
    expect(c.lowered).toBe(1);
    expect(sim.combat.canFire(c)).toBe(false);
    // Ствол на бегу и сразу после — конус шире.
    c.wantX = 0;
    let t = 0;
    while (!sim.combat.canFire(c) && t < 120) {
      sim.step();
      t++;
    }
    const ready = readyTime(c, WEAPONS.ak74);
    expect(t / 60).toBeGreaterThan(ready * (1 - BODY.ready.block) * 0.8);
    expect(t / 60).toBeLessThan(ready + 0.35);
    for (let k = 0; k < 60; k++) sim.step();
    expect(c.lowered).toBe(0);
  });

  test('NPC-стрелок доворачивает ствол и ведёт бой как прежде', { timeout: 60_000 }, () => {
    const { sim, p } = setup();
    sim.war.command.paused = true;
    sim.war.reinforcements = false;
    sim.insurgency.paused = true;
    const cp = spawnRole(sim.ctx, { kind: 'patrol', faction: 'cp', profession: null, division: null, rank: CP_UNIT.su3, kit: 'cp_su' }, { x: p.x - 120, y: p.y })!;
    // Видит краем глаза: сначала повернуться.
    cp.facing = -0.8;
    const a = sim.nav.nearestWalkable(p.x + 60, p.y, 4);
    const r = createCharacter(sim.entities, sim.ctx.rng, 'rebel', sim.nav.worldX(a), sim.nav.worldY(a));
    r.brain = null;
    r.hostile = true;
    r.inventory.add('usp', 1);
    sim.combat.equip(r, 'usp');
    // Без брони и с весом: ВС поворачивается, целится и попадает.
    const fired = sim.combat.shotsFired;
    run(sim, 8, () => !r.fit);
    expect(sim.combat.shotsFired).toBeGreaterThan(fired);
    expect(r.fit).toBe(false);
  });
});
