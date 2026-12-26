import { describe, expect, test } from 'vitest';
import { combatLab } from './combatLab';
import { FIELDCRAFT } from '../src/config/fieldcraft';
import { GRENADE } from '../src/config/combat';
import { CHARACTER } from '../src/config/entities';
import { WEAPONS } from '../src/config/items';
import { Gunner } from '../src/ai/Gunner';
import { Mover } from '../src/ai/Mover';
import { PlayerController } from '../src/core/PlayerController';
import { EventBus } from '../src/core/EventBus';
import { T } from '../src/world/tiles';
import type { Action } from '../src/config/controls';
import type { Brain } from '../src/ai/Brain';
import type { AiContext } from '../src/ai/AiContext';
import type { Character } from '../src/entities/Character';

const LIFE = 1e6;

/** Стоит, где поставили, и стреляет по тем, кого видит. */
class Stand implements Brain {
  readonly mover = new Mover(CHARACTER.walkSpeed);
  readonly gunner: Gunner;
  readonly stateName = 'стоит';
  constructor(ctx: AiContext) {
    this.gunner = new Gunner(ctx.rng);
  }
  update(self: Character, ctx: AiContext, dt: number): void {
    self.wantX = self.wantY = 0;
    this.gunner.update(self, ctx, dt);
    this.gunner.look(self, ctx, dt);
  }
}

/** Стоит в бою и ничего не делает (want — куда идёт). */
class Idle implements Brain {
  readonly mover = new Mover(CHARACTER.walkSpeed);
  readonly stateName = 'ждёт';
  wx = 0;
  wy = 0;
  fight = false;
  update(self: Character, ctx: AiContext): void {
    self.wantX = this.wx;
    self.wantY = this.wy;
    if (this.fight) {
      self.engagedUntil = ctx.combat.now + 1;
      self.standUntil = -1e9;
    }
  }
}

describe('смекалка бойцов', () => {
  test('свой на линии огня — шаг в сторону и огонь; без смекалки стоит за его спиной', () => {
    const run = (fieldcraft: boolean) => {
      const w = combatLab({ fieldcraft });
      const c = w.put('cp', -150, 0, 'mp7');
      const f = w.put('cp', -110, 0);
      const t = w.put('rebel', 120, 0);
      c.brain = new Stand(w.sim.ctx);
      const y = c.y;
      w.step(360);
      return { shift: Math.abs(c.y - y), enemy: LIFE - t.health, friend: LIFE - f.health };
    };
    const off = run(false);
    expect(off.shift).toBeLessThan(6);
    expect(off.enemy).toBe(0);
    const on = run(true);
    expect(on.shift).toBeGreaterThan(8);
    expect(on.enemy).toBeGreaterThan(0);
    expect(on.friend).toBe(0);
  });

  test('шагнуть некуда (узкий проход) — передний приседает, задний стреляет поверх', () => {
    const w = combatLab();
    const c = w.put('cp', -152, 8, 'mp7');
    const f = w.put('cp', -104, 8);
    const t = w.put('rebel', 152, 8);
    w.tile(-14, -1, 14, -1, T.WALL);
    w.tile(-14, 1, 14, 1, T.WALL);
    c.brain = new Stand(w.sim.ctx);
    const idle = new Idle();
    idle.fight = true;
    f.brain = idle;
    let knelt = false;
    w.step(480, () => {
      knelt ||= f.crouch;
    });
    expect(knelt).toBe(true);
    expect(t.health).toBeLessThan(LIFE);
    expect(f.health).toBe(LIFE);
  });

  test('магазин пуст, враг рядом — второй ствол, а не перезарядка; туда-сюда не перекладывает', () => {
    const run = (fieldcraft: boolean) => {
      const w = combatLab({ fieldcraft });
      const c = w.put('cp', 0, 0, 'mp7', 'usp');
      w.put('rebel', 110, 0);
      c.brain = new Stand(w.sim.ctx);
      c.mag = 0;
      const seen: (string | null)[] = [c.weapon];
      let first = Infinity;
      w.step(420, (i) => {
        if (c.weapon !== seen[seen.length - 1]) seen.push(c.weapon);
        if (c.lastFired > 0 && i < first) first = i;
      });
      return { seen, first };
    };
    const on = run(true);
    expect(on.seen[1]).toBe('usp');
    expect(on.seen.length).toBeLessThanOrEqual(4);
    expect(on.first).toBeLessThan(run(false).first);
  });

  test('в затишье набивает полупустой магазин, а ствол в кобуре — чуть позже', () => {
    const w = combatLab();
    const c = w.put('rebel', 0, 0, 'mp7', 'usp');
    c.brain = new Stand(w.sim.ctx);
    c.mag = 10;
    c.mags.usp = 3;
    w.step(Math.ceil((FIELDCRAFT.topUp.after + WEAPONS.mp7.reload + 0.5) * 60));
    expect(c.mag).toBe(WEAPONS.mp7.magazine);
    w.step(Math.ceil((FIELDCRAFT.topUp.rest + 2.5) * 60));
    expect(c.mags.usp).toBe(WEAPONS.usp.magazine);
  });

  test('вплотную с пустым магазином бьёт прикладом', () => {
    const w = combatLab();
    const c = w.put('cp', 0, 0, 'mp7');
    const t = w.put('rebel', 24, 0);
    c.brain = new Stand(w.sim.ctx);
    c.mag = 0;
    let hit = -1;
    w.step(150, (i) => {
      if (t.health < LIFE) {
        hit = i;
        return true;
      }
    });
    expect(hit).toBeGreaterThan(0);
    expect(w.combat.craftStats.butt).toBeGreaterThan(0);
  });

  test('из огня выбегает, в огонь не идёт', () => {
    const burn = (fieldcraft: boolean) => {
      const w = combatLab({ fieldcraft });
      const c = w.put('rebel', 0, 0);
      c.brain = new Idle();
      w.combat.fires.push({ x: w.x0 + 10, y: w.y0, r: GRENADE.fire.radius, until: 1e9, owner: c });
      return w.step(240, () => Math.hypot(c.x - w.x0 - 10, c.y - w.y0) > GRENADE.fire.radius);
    };
    expect(burn(true)).toBeLessThan(90);
    expect(burn(false)).toBe(240);
    const w = combatLab();
    const c = w.put('rebel', -160, 3);
    const idle = new Idle();
    idle.wx = CHARACTER.walkSpeed;
    c.brain = idle;
    w.combat.fires.push({ x: w.x0, y: w.y0, r: GRENADE.fire.radius, until: 1e9, owner: c });
    w.step(240, () => {
      expect(Math.hypot(c.x - w.x0, c.y - w.y0)).toBeGreaterThan(GRENADE.fire.radius);
    });
  });

  test('пламя не поджигает сквозь стену', () => {
    const w = combatLab();
    const c = w.put('rebel', 24, 8);
    w.tile(0, -4, 0, 4, T.WALL);
    w.combat.fires.push({ x: w.x0 - 14, y: w.y0 + 8, r: GRENADE.fire.radius, until: 1e9, owner: c });
    w.step(60);
    expect(c.burnUntil).toBeLessThanOrEqual(0);
    expect(c.health).toBe(LIFE);
  });
});

/** Игрок с «клавиатурой»: hold — зажатые клавиши, курсор — точка мира. */
function player(kit: Parameters<ReturnType<typeof combatLab>['put']>[3][] = ['mp7']) {
  const w = combatLab();
  const p = w.put('rebel', 0, 0, ...kit);
  (p as { isPlayer: boolean }).isPlayer = true;
  p.inventory.remove('grenade', p.inventory.count('grenade'));
  p.inventory.add('grenade', 5);
  p.grenadeKind = 'grenade';
  const down = new Set<Action>();
  const pressed = new Set<Action>();
  const said: string[] = [];
  const bus = new EventBus();
  bus.on('log', (e) => said.push(e.text));
  const input = {
    mouseX: p.x + 150, mouseY: p.y, mouseInside: true, mouseDown: false, mousePressed: false, aimDown: false, wheel: 0,
    touch: false, moveX: 0, moveY: 0, moveRun: false, width: 800, height: 600,
    isDown: (a: Action) => down.has(a),
    wasPressed: (a: Action) => pressed.has(a),
  };
  const none = () => {};
  const ctl = new PlayerController(input as never, { screenToWorld: (x: number, y: number) => ({ x, y }) } as never, bus, {
    openRoleMenu: none, menuOpen: () => false, openShop: none, tavernPanel: () => null, openTavern: none, openJob: none, openGang: none, openHome: none, openHq: none, openEntry: () => {}, toggleInventory: none, openLoot: none, placeBarrier: () => null, checkPanelTarget: () => null,
    closeCheckPanel: none, openCodePanel: none, codePanelOpen: () => false, chooseCode: none, closeCodePanel: none,
    wheel: { open: false } as never, setSlow: none, setMarker: none,
  });
  const press = (a: Action) => {
    down.add(a);
    pressed.add(a);
  };
  const tick = (n: number, each?: (i: number) => boolean | void) => {
    for (let i = 0; i < n; i++) {
      ctl.update(p, w.sim.ctx, 1 / 60);
      pressed.clear();
      input.mousePressed = false;
      w.sim.world.tickCore(1 / 60, null);
      if (each?.(i)) return i;
    }
    return n;
  };
  return { w, p, ctl, input, press, release: (a: Action) => down.delete(a), tick, said };
}

describe('приёмы игрока', () => {
  test('T коротко — бросок сразу, с полным запалом, туда, что показано', () => {
    const g = player();
    g.press('grenade');
    g.tick(2);
    g.release('grenade');
    g.tick(1);
    const n = g.w.combat.grenades[0];
    expect(n).toBeDefined();
    expect(n.at - g.w.combat.now).toBeGreaterThan(GRENADE.fuse - 0.1);
    const l = g.w.combat.grenadeLanding(g.p, g.input.mouseX, g.input.mouseY);
    expect(Math.hypot(n.x1 - n.x0, n.y1 - n.y0)).toBeCloseTo(l.land, 3);
  });

  test('T зажать — запал горит в руке: рванёт раньше; в руке не взорвётся — бросит сам', () => {
    const C = FIELDCRAFT.cook;
    const g = player();
    g.press('grenade');
    g.tick(Math.round((C.hold + 0.8) * 60));
    expect(g.w.combat.grenades.length).toBe(0);
    expect(g.ctl.nadeHeld).toBeGreaterThan(C.hold);
    g.release('grenade');
    g.tick(1);
    const left = g.w.combat.grenades[0].at - g.w.combat.now;
    expect(left).toBeGreaterThan(GRENADE.fuse - 0.8 - 0.1);
    expect(left).toBeLessThan(GRENADE.fuse - 0.8 + 0.1);
    const h = player();
    h.press('grenade');
    const thrown = h.tick(400, () => h.w.combat.grenades.length > 0);
    expect(thrown / 60).toBeLessThan(C.hold + GRENADE.fuse - C.left + 0.1);
    expect(h.w.combat.grenades[0].at - h.w.combat.now).toBeGreaterThan(C.min - 0.05);
  });

  test('пока запал не горит, ПКМ отменяет бросок; с гранатой в руке не стреляет', () => {
    const g = player();
    const mag = g.p.mag;
    g.press('grenade');
    g.tick(5);
    g.input.mouseDown = true;
    g.tick(10);
    expect(g.p.mag).toBe(mag);
    g.input.mouseDown = false;
    g.input.aimDown = true;
    g.tick(2);
    expect(g.ctl.nadeHeld).toBe(-1);
    g.release('grenade');
    g.tick(5);
    expect(g.w.combat.grenades.length).toBe(0);
    expect(g.p.inventory.count('grenade')).toBe(5);
  });

  test('прикладом — и посреди перезарядки: враг получает, перезарядка доходит до конца', () => {
    const g = player();
    const t = g.w.put('cp', 24, 0);
    g.p.mag = 0;
    g.p.facing = 0;
    g.w.combat.reload(g.p);
    g.tick(10);
    g.press('butt');
    g.tick(40);
    expect(t.health).toBeLessThan(LIFE);
    g.tick(Math.ceil(WEAPONS.mp7.reload * 60) + 40);
    expect(g.p.mag).toBe(WEAPONS.mp7.magazine);
  });

  test('перевязка, когда руки заняты, — об этом и пишет', () => {
    const g = player();
    g.p.inventory.add('bandage', 1);
    g.w.combat.startPlant(g.p, 'grenade');
    g.press('bandage');
    g.tick(1);
    expect(g.said.at(-1)).toContain('руки заняты');
  });
});
