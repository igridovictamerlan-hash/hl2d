import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { equipKit, poiWorld } from '../src/systems/Population';
import { CHARACTER } from '../src/config/entities';
import { DASH, type DashKind } from '../src/config/dash';
import { T } from '../src/world/tiles';
import { dashLength } from '../src/entities/dash';
import { bodyEntry } from '../src/systems/hitbox';
import { skillOf } from '../src/ai/Footwork';
import { Dasher, dashChance } from '../src/ai/Dasher';
import { dodgeGrenades } from '../src/ai/Dodge';
import type { Character } from '../src/entities/Character';

/** Пустая мощёная площадка 60×30 тайлов посреди города; wall — стена поперёк справа от центра (тайлы dx 6–7). */
function setup(dash = true, wall = false) {
  const sim = makeSim(12345, { features: { weight: true, tempo: true, impact: true, teamwork: true, aiCombat: true, playerlike: true, hitbox: true, dash } });
  sim.war.command.paused = true;
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  const p = poiWorld(sim.ctx, 'plaza_center')!;
  const { map, nav } = sim;
  const ts = map.tileSize;
  const cx = Math.floor(p.x / ts);
  const cy = Math.floor(p.y / ts);
  for (let dy = -15; dy <= 15; dy++) for (let dx = -30; dx <= 30; dx++) map.tiles[(cy + dy) * map.width + cx + dx] = T.STREET;
  if (wall) for (let dy = -8; dy <= 8; dy++) for (let dx = 6; dx <= 7; dx++) map.tiles[(cy + dy) * map.width + cx + dx] = T.WALL;
  nav.refresh(cx - 31, cy - 16, cx + 31, cy + 16);
  // Прохожие — с площадки.
  for (const c of [...sim.entities.list]) if (!c.isPlayer && Math.abs(c.x - cx * ts) < 32 * ts && Math.abs(c.y - cy * ts) < 17 * ts) sim.entities.remove(c);
  sim.entities.rebuildHash();
  const at = (dx: number, dy: number) => ({ x: (cx + dx + 0.5) * ts, y: (cy + dy + 0.5) * ts });
  const put = (kit: string, dx: number, dy: number): Character => {
    const a = at(dx, dy);
    const c = createCharacter(sim.entities, sim.ctx.rng, kit.startsWith('rebel') ? 'rebel' : kit.startsWith('ota') ? 'ota' : 'cp', a.x, a.y);
    equipKit(c, kit, sim.ctx);
    c.brain = null;
    c.maxHealth = c.health = 1e6;
    sim.entities.rebuildHash();
    return c;
  };
  /** n шагов; каждый — want. */
  const step = (n: number, c?: Character, vx = 0, vy = 0, each?: () => boolean | void) => {
    for (let i = 0; i < n; i++) {
      if (c) {
        c.wantX = vx;
        c.wantY = vy;
      }
      sim.step();
      if (each?.()) return i;
    }
    return n;
  };
  return { sim, put, at, step, ts, D: sim.combat.dashes };
}

/** Путь приёма kind вправо с места (подкат — с разбега), px; время до того, как встал, с. */
function move(w: ReturnType<typeof setup>, c: Character, kind: DashKind) {
  if (kind === 'slide') w.step(40, c, CHARACTER.runSpeed);
  c.stamina = 1;
  expect(w.D.start(c, kind, 0)).toBe(true);
  const x = c.x;
  const n = w.step(120, c, 0, 0, () => c.dash === null);
  return { path: c.x - x, time: n / 60 };
}

describe('выносливость', () => {
  test('бег тратит силы: выдохся — трусцой, отдышался — снова бежит; шагом силы возвращаются', () => {
    const w = setup();
    const c = w.put('rebel_soldier', -20, 0);
    let dir = 1;
    const a = w.at(-25, 0).x;
    const b = w.at(25, 0).x;
    const run = () => {
      if (c.x > b) dir = -1;
      if (c.x < a) dir = 1;
      c.wantX = dir * CHARACTER.runSpeed;
      return c.spent;
    };
    let t = 0;
    for (; t < 60 * 60 && !c.spent; t++) {
      run();
      w.sim.step();
    }
    // Солдат с автоматом — около четверти минуты во весь дух.
    expect(t / 60).toBeGreaterThan(10);
    expect(t / 60).toBeLessThan(30);
    for (let i = 0; i < 30; i++) {
      run();
      w.sim.step();
    }
    expect(c.moveSpeed).toBeLessThan(DASH.stamina.jog + 6);
    // Трусцой отдыхает, но медленнее, чем стоя; после back — снова бежит.
    let back = 0;
    for (; back < 60 * 20 && c.spent; back++) {
      run();
      w.sim.step();
    }
    expect(back / 60).toBeLessThan(8);
    expect(c.stamina).toBeGreaterThanOrEqual(DASH.stamina.back);
    const was = c.stamina;
    w.step(60 * 3, c, CHARACTER.walkSpeed);
    expect(c.stamina).toBeGreaterThan(was + 0.1);
    w.step(60 * 12, c);
    expect(c.stamina).toBe(1);
  }, 60000);

  test('броня и стволы тяжелят, выучка бережёт', () => {
    const w = setup();
    const c = w.put('cp_su', 0, 0);
    const light = w.D.effort(c);
    c.burden = 1;
    expect(w.D.effort(c)).toBeGreaterThan(light);
    const recruit = w.put('cp_patrol', 0, 4);
    const elite = w.put('ota_soldier', 0, -4);
    recruit.burden = elite.burden = 0.5;
    expect(skillOf(elite)).toBeGreaterThan(skillOf(recruit));
    expect(w.D.cost(elite, 'dash')).toBeLessThan(w.D.cost(recruit, 'dash'));
  });

  test('без сил рывка нет', () => {
    const w = setup();
    const c = w.put('rebel_soldier', 0, 0);
    c.stamina = 0.05;
    expect(w.D.start(c, 'dash', 0)).toBe(false);
    expect(c.dash).toBeNull();
    c.stamina = 1;
    const cost = w.D.cost(c, 'dash');
    expect(w.D.start(c, 'dash', 0)).toBe(true);
    expect(c.stamina).toBeCloseTo(1 - cost);
  });
});

describe('приёмы', () => {
  test('каждый проходит свой путь; подкат — только с разбега; нырок — на землю и вставать', () => {
    const w = setup();
    const c = w.put('rebel_soldier', -10, 0);
    c.burden = 0;
    expect(w.D.start(c, 'slide', 0)).toBe(false);
    for (const kind of ['dash', 'slide', 'dive'] as DashKind[]) {
      const m = move(w, c, kind);
      expect(m.path, kind).toBeGreaterThan(dashLength(kind) * 0.8);
      expect(m.path, kind).toBeLessThan(dashLength(kind) * 1.15);
      expect(m.time, kind).toBeGreaterThan(DASH.moves[kind].time * 0.95);
      expect(c.crouch, kind).toBe(kind !== 'dash');
      c.crouch = false;
      c.lowUntil = 0;
      w.step(60, c);
    }
  });

  test('стена останавливает', () => {
    const w = setup(true, true);
    const c = w.put('rebel_soldier', 4, 0);
    const x = c.x;
    expect(w.D.start(c, 'dive', 0)).toBe(true);
    w.step(90, c, 0, 0, () => c.dash === null);
    expect(c.dash).toBeNull();
    expect(c.x).toBeGreaterThan(x);
    expect(c.x).toBeLessThan(w.at(5.5, 0).x);
  });

  test('в рывке и нырке не стреляет, в подкате — стреляет', () => {
    const w = setup();
    const c = w.put('rebel_soldier', -10, 0);
    const can = (kind: DashKind) => {
      if (kind === 'slide') w.step(40, c, CHARACTER.runSpeed);
      c.stamina = 1;
      expect(w.D.start(c, kind, 0)).toBe(true);
      let any = false;
      w.step(120, c, 0, 0, () => {
        if (!c.dash) return true;
        c.nextShot = 0;
        any ||= w.sim.combat.canFire(c);
      });
      w.step(60, c);
      return any;
    };
    expect(can('dash')).toBe(false);
    expect(can('dive')).toBe(false);
    c.crouch = false;
    expect(can('slide')).toBe(true);
  });

  test('низко: пуля на высоте груди стоящего проходит над подкатом и нырком', () => {
    const w = setup();
    const c = w.put('rebel_soldier', -10, 0);
    const over = (y: number) => bodyEntry(c, c.x, c.y - 100 + y * 0, 0, 1) >= 0 && bodyEntry(c, c.x - 100, c.y + y, 1, 0) >= 0;
    expect(over(-13)).toBe(true);
    for (const kind of ['slide', 'dive'] as DashKind[]) {
      if (kind === 'slide') w.step(40, c, CHARACTER.runSpeed);
      c.stamina = 1;
      expect(w.D.start(c, kind, 0)).toBe(true);
      w.step(14, c);
      expect(over(-13), kind).toBe(false);
      expect(over(6), kind).toBe(true);
      w.step(90, c);
      c.crouch = false;
      c.lowUntil = 0;
    }
  });

  test('упал плашмя — взрыв бьёт слабее', () => {
    const hurt = (dive: boolean) => {
      const w = setup();
      const foe = w.put('cp_su', -20, 10);
      const c = w.put('rebel_soldier', 0, 0);
      if (dive) {
        w.D.start(c, 'dive', 0);
        w.step(18, c);
      }
      const was = c.health;
      w.sim.combat.explode(c.x - 50, c.y, foe, 'frag', 1);
      return was - c.health;
    };
    const stood = hurt(false);
    expect(stood).toBeGreaterThan(5);
    expect(hurt(true)).toBeLessThan(stood * 0.75);
  });

  test('часть мира выключена — ни рывков, ни усталости', () => {
    const w = setup(false);
    const c = w.put('rebel_soldier', -20, 0);
    expect(w.D.start(c, 'dash', 0)).toBe(false);
    w.step(240, c, CHARACTER.runSpeed);
    expect(c.stamina).toBe(1);
  });
});

describe('бойцы ИИ', () => {
  test('бежит к укрытию под огнём — последние метры подкатом; решает раз на укрытие', () => {
    const w = setup();
    const c = w.put('ota_soldier', -15, 0);
    const to = w.at(0, 0);
    let slides = 0;
    for (let k = 0; k < 12; k++) {
      const a = w.at(-15, 0);
      c.x = c.prevX = a.x;
      c.y = c.prevY = a.y;
      c.vx = c.vy = 0;
      c.crouch = false;
      c.lowUntil = 0;
      c.stamina = 1;
      const d = new Dasher();
      const key = {};
      let asked = 0;
      w.step(240, c, CHARACTER.runSpeed, 0, () => {
        if (d.toCover(c, w.sim.ctx, to, key)) asked++;
        return c.x >= to.x - 8;
      });
      expect(asked).toBeLessThanOrEqual(1);
      slides += asked;
      w.step(80, c);
      // Доехал до места, а не мимо.
      if (asked) expect(Math.abs(c.x - to.x)).toBeLessThan(26);
    }
    expect(slides).toBeGreaterThan(8);
  });

  test('элита рвётся в разы чаще рекрута и чаще отдыхает между рывками меньше', () => {
    const w = setup();
    const count = (kit: string) => {
      const c = w.put(kit, 0, 0);
      const d = new Dasher();
      const at = w.at(12, 0);
      const home = w.at(0, 0);
      let n = 0;
      for (let t = 0; t < 60 * 120; t++) {
        c.wantX = c.wantY = 0;
        // Попадание раз в полторы секунды; сил хватает.
        if (t % 90 === 0) c.lastHurt = w.sim.combat.now;
        c.stamina = 1;
        if (d.aside(c, w.sim.ctx, at, home, 0)) n++;
        w.sim.step();
        if (c.dash === null) {
          c.x = c.prevX = home.x;
          c.y = c.prevY = home.y;
        }
      }
      w.sim.entities.remove(c);
      return n;
    };
    const elite = count('ota_soldier');
    const rookie = count('cp_patrol');
    expect(elite).toBeGreaterThan(8);
    expect(elite).toBeGreaterThan(rookie * 2);
  }, 120000);

  test('шанс растёт с выучкой', () => {
    const w = setup();
    const c = w.put('ota_soldier', 0, 0);
    const r = w.put('cp_patrol', 0, 4);
    expect(dashChance(c, 0, 1)).toBeGreaterThan(dashChance(r, 0, 1) * 2);
  });

  test('граната у ног — выученный ныряет прочь', () => {
    const w = setup();
    let dives = 0;
    for (let k = 0; k < 12; k++) {
      const c = w.put('ota_soldier', -8 + k, (k % 5) * 3 - 6);
      const foe = w.put('rebel_soldier', -25, 12);
      w.sim.combat.grenades.push({ x: c.x - 14, y: c.y, x0: c.x - 14, y0: c.y, x1: c.x - 14, y1: c.y, flight: 1, dur: 0.1, at: w.sim.combat.now + 0.8, thrower: foe, kind: 'grenade' });
      for (let i = 0; i < 40 && !c.dash; i++) {
        c.wantX = c.wantY = 0;
        dodgeGrenades(c, w.sim.ctx);
        w.sim.step();
      }
      if (c.dash?.kind === 'dive') {
        dives++;
        expect(c.dash.dx).toBeGreaterThan(0);
      }
      w.sim.combat.grenades.length = 0;
      w.sim.entities.remove(c);
      w.sim.entities.remove(foe);
    }
    expect(dives).toBeGreaterThan(7);
  });
});
