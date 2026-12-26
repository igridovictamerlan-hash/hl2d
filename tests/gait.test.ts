import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { poiWorld } from '../src/systems/Population';
import { createCharacter } from '../src/entities/factory';
import { stepPhysics } from '../src/entities/physics';
import { VIEW_DIR, VIEW_TURN, dirWithHysteresis, viewOf } from '../src/entities/gait';
import { CHARACTER } from '../src/config/entities';
import { PAWN } from '../src/config/pawns';
import { CP_UNIT, FACTIONS } from '../src/config/factions';
import { accessoriesOf } from '../src/entities/pawnArmor';

/** Пешка на площади (там просторно), без мозга — движение задаём сами. */
function pawn() {
  const sim = makeSim(12346);
  const p = poiWorld(sim.ctx, 'plaza_center')!;
  const a = sim.nav.nearestWalkable(p.x, p.y, 4);
  const c = createCharacter(sim.entities, sim.ctx.rng, 'cp', sim.nav.worldX(a), sim.nav.worldY(a));
  const step = (secs: number) => {
    for (let t = 0; t < secs * 60; t++) stepPhysics(sim.entities, sim.map, 1 / 60);
  };
  return { c, step };
}

describe('походка', () => {
  test('идёт вбок — профиль, а не спина, даже если смотрит вверх; шаги копятся', () => {
    const { c, step } = pawn();
    c.facing = -Math.PI / 2;
    c.wantX = 90;
    step(0.5);
    expect(c.bodyDir).toBe('E');
    expect(c.stride).toBeGreaterThan(20);
    c.wantX = -90;
    step(0.5);
    expect(c.bodyDir).toBe('W');
  });

  test('целится — к цели; стоит — куда смотрит', () => {
    const { c, step } = pawn();
    c.facing = -Math.PI / 2;
    c.wantX = 90;
    c.aiming = true;
    step(0.3);
    expect(c.bodyDir).toBe('N');
    c.aiming = false;
    c.wantX = 0;
    step(0.5);
    expect(c.bodyDir).toBe('N');
    const stride = c.stride;
    step(0.5);
    expect(c.stride).toBe(stride);
  });

  test('на диагонали сторона не мигает (гистерезис)', () => {
    const h = PAWN.walk.hysteresis;
    // 50° вниз-вправо: у «востока» остаётся восток, у «юга» — юг.
    const a = (50 * Math.PI) / 180;
    expect(dirWithHysteresis(a, 'E', h)).toBe('E');
    expect(dirWithHysteresis(a, 'S', h)).toBe('S');
    // Явно вниз — юг, даже если шли на восток.
    expect(dirWithHysteresis(Math.PI / 2, 'E', h)).toBe('S');
  });
});

describe('восемь сторон пиксельной пешки', () => {
  test('бежит наискось — вполоборота, а не боком и не анфас; все четыре диагонали — свои', () => {
    const want: [number, number, string, number][] = [[1, 1, 'S', 1], [-1, 1, 'S', -1], [-1, -1, 'N', -1], [1, -1, 'N', 1]];
    for (const [sx, sy, dir, turn] of want) {
      const { c, step } = pawn();
      c.facing = 0;
      c.wantX = sx * CHARACTER.runSpeed * Math.SQRT1_2;
      c.wantY = sy * CHARACTER.runSpeed * Math.SQRT1_2;
      step(0.4);
      expect(VIEW_DIR[c.view], `${sx},${sy}`).toBe(dir);
      expect(VIEW_TURN[c.view], `${sx},${sy}`).toBe(turn);
      expect(c.legView).toBe(c.view);
    }
  });

  test('на границе сторон не мигает: сторона держится с запасом', () => {
    const h = PAWN.walk.viewHysteresis;
    const edge = Math.PI / 8;
    expect(viewOf(edge + h * 0.9, 0, h)).toBe(0);
    expect(viewOf(edge - h * 0.9, 1, h)).toBe(1);
    expect(viewOf(edge + h * 1.1, 0, h)).toBe(1);
    // Через полный круг и отрицательные углы — тот же номер.
    expect(viewOf(-Math.PI / 2, 0, h)).toBe(6);
    expect(viewOf(Math.PI * 2.5, 0, h)).toBe(2);
  });

  test('целится и идёт боком — ноги по ходу, корпус к цели; назад — пятится, ноги к цели', () => {
    const { c, step } = pawn();
    c.facing = 0;
    c.aiming = true;
    c.wantY = 80;
    step(0.4);
    expect(c.view).toBe(0);
    expect(c.legView).toBe(2);
    expect(c.backstep).toBe(false);
    c.wantY = 0;
    c.wantX = -80;
    step(0.4);
    expect(c.view).toBe(0);
    expect(c.backstep).toBe(true);
    expect(c.legView).toBe(0);
  });

  test('ствол: целится — поднят быстро, перестал — ещё держит, потом опускает', () => {
    const { c, step } = pawn();
    c.weapon = 'ak74';
    step(0.2);
    expect(c.gunUp).toBe(0);
    c.aiming = true;
    step(0.25);
    expect(c.gunUp).toBe(1);
    c.aiming = false;
    step(0.5);
    expect(c.gunUp).toBe(1);
    step(2.5);
    expect(c.gunUp).toBe(0);
  });
});

describe('снаряжение силового блока', () => {
  test('у каждого юнита ВС свой стиль брони по эскизам; OTA — силовая броня', () => {
    const ranks = FACTIONS.cp.ranks!;
    expect(Object.keys(PAWN.cpUnits).sort()).toEqual(ranks.map((r) => r.id).sort());
    expect(PAWN.cpUnits.pcu3.style).toBe('flak');
    expect(PAWN.cpUnits.su3.style).toBe('recon');
    expect(PAWN.cpUnits.epu.style).toBe('marine');
    expect(PAWN.outfits.ota.style).toBe('marine');
    expect(CP_UNIT.ofc).toBeGreaterThan(CP_UNIT.pcu1);
  });

  test('необязательные аксессуары — у части юнитов, обязательные — у всех', () => {
    const O = PAWN.cpUnits.pcu3;
    let radio = 0;
    for (let seed = 1; seed <= 400; seed++) if (accessoriesOf(O, seed * 7919).has('radio')) radio++;
    expect(radio).toBeGreaterThan(400 * PAWN.accChance * 0.6);
    expect(radio).toBeLessThan(400 * PAWN.accChance * 1.4);
    for (let seed = 1; seed <= 50; seed++) expect(accessoriesOf(PAWN.cpUnits.pcu1, seed).has('chevrons')).toBe(true);
  });
});
