import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { equipKit, poiWorld } from '../src/systems/Population';
import { createCharacter } from '../src/entities/factory';
import { updateGait } from '../src/entities/gait';
import { gunLag, weaponPose } from '../src/entities/weaponPose';
import { Camera } from '../src/core/Camera';
import { Particles } from '../src/world/Particles';
import { HEFT } from '../src/config/heft';
import { CHARACTER } from '../src/config/entities';
import type { Character } from '../src/entities/Character';
import type { CombatSystem, Fx } from '../src/systems/CombatSystem';

/** Мир с весом тела; пешка на площади без мозга — движение задаём сами. */
function setup() {
  const sim = makeSim(12345, { features: { weight: true } });
  const p = poiWorld(sim.ctx, 'plaza_center')!;
  const pawn = (faction: 'citizen' | 'ota', dx: number, kit: string | null = null): Character => {
    const a = sim.nav.nearestWalkable(p.x + dx, p.y, 4);
    const c = createCharacter(sim.entities, sim.ctx.rng, faction, sim.nav.worldX(a), sim.nav.worldY(a));
    c.brain = null;
    if (kit) equipKit(c, kit, sim.ctx);
    return c;
  };
  const steps = (secs: number, each?: () => void) => {
    for (let i = 0; i < Math.round(secs * 60); i++) {
      sim.step();
      each?.();
    }
  };
  return { sim, pawn, steps };
}

describe('визуал веса: корпус', () => {
  test('разгон — наклон вперёд, торможение — назад, встал — качнулся вперёд и успокоился', () => {
    const { pawn, steps } = setup();
    const c = pawn('citizen', -60);
    steps(0.5);
    expect(c.heftLean).toBe(0);
    let peak = 0;
    c.wantX = CHARACTER.runSpeed;
    steps(0.5, () => (peak = Math.max(peak, c.heftLean)));
    expect(peak).toBeGreaterThan(0.04);
    expect(peak).toBeLessThanOrEqual(HEFT.body.leanMax + 1e-9);
    steps(1);
    // Бежит ровно — наклона от разгона нет (остаётся прежний наклон по скорости в отрисовке).
    expect(Math.abs(c.heftLean)).toBeLessThan(0.01);
    let back = 0;
    let fwd = 0;
    c.wantX = 0;
    steps(0.45, () => (back = Math.min(back, c.heftLean)));
    expect(back).toBeLessThan(-0.04);
    steps(0.6, () => (fwd = Math.max(fwd, c.heftLean)));
    // Перелёт пружины: после откидки назад корпус чуть уходит вперёд.
    expect(fwd).toBeGreaterThan(0.002);
    steps(2);
    expect(Math.abs(c.heftLean)).toBeLessThan(0.002);
  });

  test('толчки на месте корпус не качают (пиксели стоящих чёткие)', () => {
    const { pawn } = setup();
    const c = pawn('citizen', 0);
    for (let t = 0; t < 240; t++) updateGait(c, (t % 2 ? 1 : -1) * 0.04, (t % 3 ? 1 : -1) * 0.03, 1 / 60);
    expect(c.heftLean).toBe(0);
  });

  test('в выкладке корпус успокаивается дольше', () => {
    const settle = (heavy: boolean): number => {
      const { pawn, steps, sim } = setup();
      const c = heavy ? pawn('ota', -60, 'ota') : pawn('citizen', -60);
      steps(1);
      c.wantX = CHARACTER.runSpeed;
      steps(1.5);
      c.wantX = 0;
      for (let t = 0; t < 300; t++) {
        sim.step();
        if (t > 30 && Math.abs(c.heftLean) < 0.003 && Math.abs(c.heftLeanV) < 0.02) return t / 60;
      }
      return 5;
    };
    expect(settle(true)).toBeGreaterThan(settle(false));
  });
});

describe('визуал веса: ствол', () => {
  test('опущен на бегу — дулом к земле и ближе к телу, в обе стороны', () => {
    const { pawn, sim } = setup();
    const c = pawn('ota', 0, 'ota');
    sim.combat.equip(c, 'ar2');
    for (const facing of [0, Math.PI]) {
      c.facing = facing;
      c.lowered = 0;
      const up = weaponPose(c, false);
      c.lowered = 1;
      const down = weaponPose(c, false);
      // Дуло ниже по экрану (y вниз), чем у поднятого.
      expect(Math.sin(down.ang)).toBeGreaterThan(Math.sin(up.ang) + 0.5);
      expect(Math.hypot(down.x - c.x, down.y - c.y)).toBeLessThan(Math.hypot(up.x - c.x, up.y - c.y));
    }
  });

  test('при разгоне ствол отстаёт, при торможении уходит вперёд; тяжёлый — дальше', () => {
    const { pawn, sim } = setup();
    const c = pawn('ota', 0, 'ota');
    c.inventory.add('usp', 1);
    sim.combat.equip(c, 'usp');
    c.gaitAx = HEFT.body.accelNorm * 0.8;
    c.gaitAy = 0;
    const pistol = gunLag(c).x;
    expect(pistol).toBeLessThan(0);
    sim.combat.equip(c, 'ar2');
    const rifle = gunLag(c).x;
    expect(rifle).toBeLessThan(pistol);
    c.gaitAx = -HEFT.body.accelNorm * 10;
    expect(gunLag(c).x).toBeCloseTo(HEFT.gun.lagMax, 6);
  });
});

describe('визуал веса: камера', () => {
  const bounds = { x: -5000, y: -5000, w: 10000, h: 10000 };

  test('на бегу опережает по ходу с запаздыванием; в прицеле — нет', () => {
    const cam = new Camera();
    cam.resize(1400, 940, 1);
    cam.snapTo(0, 0);
    const run = (secs: number, vx: number, aiming = false) => {
      for (let t = 0; t < Math.round(secs * 60); t++) cam.follow(0, 0, 0, 0, 1 / 60, bounds, aiming, vx, 0);
    };
    run(0.15, CHARACTER.runSpeed);
    // Сразу не уехал — разгоняется.
    expect(cam.x).toBeLessThan(CHARACTER.runSpeed * HEFT.camera.lead * 0.4);
    run(3, CHARACTER.runSpeed);
    expect(cam.x).toBeCloseTo(Math.min(HEFT.camera.leadMax, CHARACTER.runSpeed * HEFT.camera.lead), 0);
    run(0.15, 0);
    expect(cam.x).toBeGreaterThan(CHARACTER.runSpeed * HEFT.camera.lead * 0.5);
    run(3, 0);
    expect(Math.abs(cam.x)).toBeLessThan(1);
    run(3, CHARACTER.runSpeed, true);
    expect(Math.abs(cam.x)).toBeLessThan(1);
  });

  test('свой выстрел — толчок назад по линии огня, попадание — по ходу пули; потом камера на месте', () => {
    const { pawn } = setup();
    const player = pawn('citizen', 0);
    const parts = new Particles();
    const fx: Fx[] = [];
    const combat = { fx, fxSeq: 0, decals: [], fires: [], blasts: [], now: 0 } as unknown as CombatSystem & { fxSeq: number };
    const emit = (f: Partial<Fx>) => {
      combat.fxSeq++;
      fx.push({ seq: combat.fxSeq, t: 0, x: 0, y: 0, ang: 0, cls: 'rifle', by: null, target: null, zone: null, power: 0, lethal: false, ...f } as Fx);
    };
    emit({ kind: 'muzzle', ang: 0, by: player, power: 4 });
    parts.update(combat, player, 1 / 60);
    // Стреляет вправо — камеру толкнуло влево.
    expect(parts.kickX).toBeLessThan(-2);
    expect(Math.abs(parts.kickY)).toBeLessThan(0.01);
    for (let t = 0; t < 120; t++) parts.update(combat, player, 1 / 60);
    expect(Math.hypot(parts.kickX, parts.kickY)).toBeLessThan(0.05);
    // Пуля летит вниз и попадает в игрока — камеру толкает вниз; толчок не больше hitMax.
    emit({ kind: 'hit', ang: Math.PI / 2, target: player, power: 500, zone: 'torso' });
    parts.update(combat, player, 1 / 60);
    expect(parts.kickY).toBeGreaterThan(2);
    expect(Math.hypot(parts.kickX, parts.kickY)).toBeLessThanOrEqual(HEFT.camera.hitMax);
    // Чужой выстрел камеру не толкает.
    for (let t = 0; t < 120; t++) parts.update(combat, player, 1 / 60);
    emit({ kind: 'muzzle', ang: 0, by: null, power: 4 });
    parts.update(combat, player, 1 / 60);
    expect(Math.hypot(parts.kickX, parts.kickY)).toBeLessThan(0.05);
  });
});
