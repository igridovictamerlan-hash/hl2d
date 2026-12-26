import { describe, expect, test } from 'vitest';
import { combatLab } from './combatLab';
import { barrelPoint } from '../src/entities/pixel/gunStance';
import { actionAt, ejectDelay, foreShift, gunBounds, gunStateOf, magColor, GUN_REST, type GunState } from '../src/entities/gunModel';
import { GUN_ACTION, WEAPON_SPRITES } from '../src/config/weaponSprites';
import { WEAPONS, type WeaponId } from '../src/config/items';
import { T } from '../src/world/tiles';
import { friendInLineAt } from '../src/ai/Gunner';
import { bodyEntry } from '../src/systems/hitbox';

const GUNS = (Object.keys(WEAPONS) as WeaponId[]).filter((id) => WEAPONS[id].mode !== 'melee');

describe('пуля из ствола', () => {
  test('вылетает из нарисованного дула и проходит через точку прицела — из любого ствола, в любую сторону', () => {
    const w = combatLab();
    const c = w.put('rebel', 0, 0, 'ak74');
    for (const id of GUNS) for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 + 0.1;
      const tx = c.x + Math.cos(a) * 150;
      const ty = c.y + Math.sin(a) * 150;
      c.kick = c.sway = c.recoil = 0;
      const b = w.sim.combat.boreOf(c, WEAPONS[id], tx, ty);
      expect(b.on, id).toBe(true);
      const m = barrelPoint(c, id, a);
      expect(b.x).toBeCloseTo(c.x + m.x, 6);
      expect(b.y).toBeCloseTo(c.y + m.y, 6);
      // Точка прицела — на линии огня.
      const off = (tx - b.x) * Math.sin(b.ang) - (ty - b.y) * Math.cos(b.ang);
      expect(Math.abs(off), `${id} ${i}`).toBeLessThan(0.01);
    }
  });

  test('выстрел: трассер начинается у дула; цель вплотную, ближе ствола, — всё равно попадание', () => {
    const w = combatLab();
    const c = w.put('rebel', 0, 0, 'ak74');
    const far = w.put('cp', 160, 0);
    c.aim = 1;
    c.nextShot = 0;
    expect(w.sim.combat.fire(c, far.x, far.y - 2)).toBe(far);
    const b = w.sim.combat.bullets[w.sim.combat.bullets.length - 1];
    const m = barrelPoint(c, 'ak74', c.facing);
    expect(Math.hypot(b.x - c.x - m.x, b.y - c.y - m.y)).toBeLessThan(3);
    const near = w.put('cp', 15, 0);
    c.nextShot = c.kick = c.recoil = 0;
    expect(w.sim.combat.fire(c, near.x, near.y)).toBe(near);
  });

  test('угол стены между плечом и целью: видит цель от середины тела — стреляет, а не бьёт в стену', () => {
    const w = combatLab();
    const c = w.put('rebel', 0, 0, 'ak74');
    // Стена сверху впритык к линии взгляда, в 1 px над серединой тела.
    const ts = w.sim.map.tileSize;
    const row = Math.floor(c.y / ts);
    c.y = c.prevY = row * ts + 1;
    for (let x = 2; x < 6; x++) w.sim.map.tiles[(row - 1) * w.sim.map.width + Math.floor(c.x / ts) + x] = T.WALL;
    const b = w.sim.combat.boreOf(c, WEAPONS.ak74, c.x + 200, c.y);
    expect(b.on).toBe(false);
    expect(b.ang).toBeCloseTo(0, 6);
  });

  test('в своего точный выстрел не уйдёт: проверка линии видит его там же, где пуля из дула, — любая сторона, поза, место', () => {
    const w = combatLab({ crossfire: true });
    const M = WEAPONS.ak74;
    const c = w.put('rebel', 0, 0, 'ak74');
    const mate = w.put('rebel', 60, 0);
    const foe = w.put('cp', 200, 0);
    let seen = 0;
    const missed: string[] = [];
    for (let i = 0; i < 16; i++) {
      const a = (i * Math.PI) / 8;
      foe.x = foe.prevX = c.x + Math.cos(a) * 200;
      foe.y = foe.prevY = c.y + Math.sin(a) * 200;
      const { ang, x, y } = w.combat.boreOf(c, M, foe.x, foe.y);
      for (const d of [32, 60, 120]) for (let off = -24; off <= 24; off += 2) for (let view = 0; view < 8; view++) for (const run of [false, true]) {
        mate.x = mate.prevX = c.x + Math.cos(a) * d - Math.sin(a) * off;
        mate.y = mate.prevY = c.y + Math.sin(a) * d + Math.cos(a) * off;
        w.sim.entities.rebuildHash();
        mate.view = view as typeof mate.view;
        mate.moveSpeed = run ? 200 : 0;
        if (bodyEntry(mate, x, y, Math.cos(ang), Math.sin(ang)) < 0) continue;
        seen++;
        if (!friendInLineAt(c, foe.x, foe.y, w.sim.ctx, M, foe)) missed.push(`${i}/16, ${d} px, вбок ${off}, вид ${view}${run ? ', бежит' : ''}`);
      }
    }
    expect(seen).toBeGreaterThan(2000);
    expect(missed).toEqual([]);
  });

  test('револьвер: гильзы — в барабане, высыпаются при перезарядке; у автомата — на каждый выстрел', () => {
    const w = combatLab();
    const shells = (id: WeaponId) => w.sim.combat.decals.filter((d) => d.kind === 'casing' && d.gun === id).length;
    const c = w.put('rebel', 0, 0, 'revolver', 'ak74');
    for (let i = 0; i < 3; i++) {
      c.nextShot = 0;
      w.sim.combat.fire(c, c.x + 200, c.y);
    }
    expect(shells('revolver')).toBe(0);
    expect(w.sim.combat.reload(c)).toBe(true);
    expect(shells('revolver')).toBe(3);
    const a = w.put('rebel', 0, 60, 'ak74');
    a.nextShot = 0;
    w.sim.combat.fire(a, a.x + 200, a.y);
    expect(shells('ak74')).toBe(1);
  });
});

describe('модели оружия', () => {
  const S: GunState = { ...GUN_REST };

  test('дуло — у переднего края, рукоять и цевьё — на модели, числа конечны', () => {
    for (const id of Object.keys(WEAPONS) as WeaponId[]) {
      const sp = WEAPON_SPRITES[id];
      const [x0, y0, x1, y1] = gunBounds(id);
      for (const v of [x0, y0, x1, y1]) expect(Number.isFinite(v), id).toBe(true);
      for (const p of [sp.muzzle, sp.grip, sp.fore, sp.port, sp.well]) {
        if (!p) continue;
        expect(p[0], id).toBeGreaterThanOrEqual(x0 - 0.5);
        expect(p[0], id).toBeLessThanOrEqual(x1 + 0.5);
        expect(p[1], id).toBeGreaterThanOrEqual(y0 - 0.5);
        expect(p[1], id).toBeLessThanOrEqual(y1 + 0.5);
      }
      // Ракета и болт торчат из ствола, у остального впереди дула ничего нет.
      if (WEAPONS[id].magazine !== 1) expect(x1 - sp.muzzle[0], id).toBeLessThan(0.8);
    }
  });

  test('затвор отходит и возвращается до следующего выстрела; помпа и продольный затвор — рукой, гильза — на середине хода', () => {
    for (const id of GUNS) {
      const period = 1 / WEAPONS[id].fireRate;
      expect(actionAt(id, period), id).toBe(0);
      if (WEAPONS[id].magazine === 1) continue;
      let top = 0;
      for (let t = 0; t < period; t += 0.002) top = Math.max(top, actionAt(id, t));
      expect(top, id).toBeGreaterThan(0.9);
    }
    expect(actionAt('spas12', 0.05)).toBe(0);
    expect(actionAt('spas12', ejectDelay('spas12'))).toBeCloseTo(1, 6);
    expect(ejectDelay('ak74')).toBe(0);
    // Вторая рука ходит с помпой, у автомата — на месте.
    expect(foreShift('spas12', { ...GUN_REST, act: GUN_ACTION.steps })).toBeLessThan(-2);
    expect(foreShift('ak74', { ...GUN_REST, act: GUN_ACTION.steps })).toBe(0);
  });

  test('пустой пистолет — затвор сзади; выпущенной ракеты нет; окна ИВЛ светятся в миг выстрела', () => {
    expect(gunStateOf('usp', 9, 0, false, S).act).toBe(GUN_ACTION.steps);
    expect(gunStateOf('usp', 9, 5, false, S).act).toBe(0);
    expect(gunStateOf('rpg', 9, 0, false, S).empty).toBe(true);
    expect(gunStateOf('ak74', 9, 0, false, S).empty).toBe(false);
    expect(gunStateOf('ar2', 0.02, 20, false, S).hot).toBe(true);
    expect(gunStateOf('ar2', 0.5, 20, false, S).hot).toBe(false);
    for (const id of GUNS) expect(magColor(id), id).toBeTruthy();
  });
});
