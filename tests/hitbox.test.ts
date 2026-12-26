import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { equipKit, poiWorld } from '../src/systems/Population';
import { bodyEntry, bodyZone, aimOffsetY, hitboxOf } from '../src/systems/hitbox';
import { frameGrid, newFrame, type PixelFrame } from '../src/entities/pixel/pixelPawn';
import { VIEW_DIR, VIEW_TURN } from '../src/entities/gait';
import { lookCatalog } from '../src/dev/pixelLooks';
import { PIXEL } from '../src/config/pixelPawns';
import { CHARACTER } from '../src/config/entities';
import { HITBOX } from '../src/config/hitbox';
import { Rng } from '../src/core/rng';
import type { Character } from '../src/entities/Character';
import type { HitZone } from '../src/config/combat';

/** Цель в начале координат: смотрит вниз (анфас), стоит. */
const body = (extra: Partial<Character> = {}): Character =>
  ({ x: 0, y: 0, facing: Math.PI / 2, crouch: false, trench: false, downed: false, fallAng: 0, dash: null, ...extra }) as unknown as Character;
/** Пуля слева направо на высоте y (от центра цели): попадает ли. */
const across = (o: Character, y: number) => bodyEntry(o, -100, y, 1, 0) >= 0;
/** Пуля сверху вниз в стороне x от центра. */
const down = (o: Character, x: number) => bodyEntry(o, x, -100, 0, 1) >= 0;

/** Какая часть тела нарисована в точке (x, y) от центра. */
const zoneAt = (o: Character, x: number, y: number): HitZone | null => hitboxOf(o).find((b) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1)?.zone ?? null;

describe('хитбокс по рисунку', () => {
  test('части тела накрывают нарисованную пешку со всех восьми сторон: стоит, целится, присела, бежит', () => {
    const looks = lookCatalog().filter((l) => !/ota/.test(l.look.faction)).slice(0, 12).map((l) => l.look);
    const pose = (legs: PixelFrame['legs'], hunch: number, frames: number, extra: Partial<Character>) => {
      for (let v = 0; v < 8; v++) {
        const bs = hitboxOf(body({ facing: (v * Math.PI) / 4, view: v, ...extra, ...(extra.gaitVx ? { gaitVx: Math.cos((v * Math.PI) / 4) * CHARACTER.runSpeed, gaitVy: Math.sin((v * Math.PI) / 4) * CHARACTER.runSpeed } : {}) }));
        let drawn = 0;
        let out = 0;
        for (const look of looks) for (let i = 0; i < frames; i++) {
          const g = frameGrid(look, { ...newFrame(), dir: VIEW_DIR[v], turn: VIEW_TURN[v], legs, frame: i, hunch });
          for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
            if (!g.c[y * g.w + x]) continue;
            const wx = (x - g.ox + 0.5 - PIXEL.cx) * PIXEL.unit;
            const wy = PIXEL.footY + (y - g.oy + 0.5 - PIXEL.ground) * PIXEL.unit;
            drawn++;
            if (!bs.some((b) => wx >= b.x0 && wx <= b.x1 && wy >= b.y0 && wy <= b.y1)) out++;
          }
        }
        expect(out / drawn, `${legs} ${v}`).toBeLessThan(0.24);
      }
    };
    pose('stand', 0, 1, {});
    pose('brace', 1, 1, {});
    pose('crouch', 1, 1, { crouch: true });
  });

  test('пешка стоит: голова и ступни — в теле, воздух у плеча и над головой — мимо', () => {
    const o = body();
    // Голова (выше круга ходьбы r = 12) и ступни (ниже) — попадание.
    expect(across(o, -13.4)).toBe(true);
    expect(across(o, 12.5)).toBe(true);
    // Над макушкой — мимо.
    expect(across(o, -17.5)).toBe(false);
    // Сверху вниз у плеча — круг ходьбы задел бы (x < 12), рисунок — нет.
    expect(down(o, 6)).toBe(true);
    expect(down(o, 9)).toBe(false);
    // Пуля входит в тело у края рисунка, а не у края круга.
    expect(bodyEntry(o, -100, 0, 1, 0)).toBeCloseTo(100 + HITBOX.stand[1].front[0]);
  });

  test('в профиль — уже; присел — ниже; в траншее ниже бруствера и лёжа — по-своему', () => {
    expect(down(body(), -6)).toBe(true);
    expect(down(body({ facing: 0 }), -6)).toBe(false);
    // В профиль тело — впереди центра, на запад — зеркально.
    expect(down(body({ facing: 0 }), 5)).toBe(true);
    expect(down(body({ facing: Math.PI }), -5)).toBe(true);
    expect(down(body({ facing: Math.PI }), 5)).toBe(false);
    // Бежит — голова впереди таза; осел на колено — ниже.
    const runner = body({ facing: 0, gaitVx: CHARACTER.runSpeed, gaitVy: 0 });
    expect(zoneAt(runner, 7.5, -10)).toBe('head');
    expect(zoneAt(body({ facing: 0 }), 7.5, -10)).toBe(null);
    expect(bodyEntry(body({ kneelUntil: 5 }), -100, -13, 1, 0, 4)).toBe(-1);
    expect(bodyEntry(body({ kneelUntil: 5 }), -100, -13, 1, 0, 6)).toBeGreaterThan(0);
    // Присел: на высоте головы стоящего — уже над ним.
    expect(across(body(), -13.4)).toBe(true);
    expect(across(body({ crouch: true }), -14)).toBe(false);
    expect(across(body({ crouch: true }), -10)).toBe(true);
    // В траншее ноги ниже среза не видно.
    expect(across(body({ trench: true }), 10)).toBe(false);
    expect(across(body({ trench: true }), 0)).toBe(true);
    // Лежит поперёк: на уровне стоящей головы — мимо, вдоль тела в стороне — попадание (голова — в сторону падения).
    const lying = body({ downed: true, fallAng: 0 });
    expect(across(lying, -14)).toBe(false);
    expect(down(lying, 16)).toBe(true);
    expect(down(lying, -16)).toBe(false);
  });

  test('зона — часть тела на пути пули у точки прицела: сбоку по высоте, сверху — куда целился', () => {
    const o = body();
    const rng = new Rng(1);
    const zone = (ox: number, oy: number, dx: number, dy: number, ax: number, ay: number): HitZone => {
      const z = bodyZone(o, ox, oy, dx, dy, ax, ay, 0, rng);
      return z === 'arm' ? 'torso' : z;
    };
    // Сбоку: зона по высоте линии.
    expect(zone(-100, -13, 1, 0, 0, -13)).toBe('head');
    expect(zone(-100, 0, 1, 0, 0, 0)).toBe('torso');
    expect(zone(-100, 10, 1, 0, 0, 10)).toBe('leg');
    // Сверху вниз пуля проходит всё тело — зона там, куда целились.
    expect(zone(0, -100, 0, 1, 0, -12)).toBe('head');
    expect(zone(0, -100, 0, 1, 0, aimOffsetY(o))).toBe('torso');
    expect(zone(0, -100, 0, 1, 0, 11)).toBe('leg');
    // Прицел далеко от цели (пуля нашла другого) — середина пути сквозь тело.
    expect(zone(0, -100, 0, 1, 0, 200)).toBe('torso');
    // Попадания в корпус — часть в руку.
    let arms = 0;
    for (let i = 0; i < 400; i++) if (bodyZone(o, -100, 0, 1, 0, 0, 0, 0, rng) === 'arm') arms++;
    expect(arms).toBeGreaterThan(60);
    expect(arms).toBeLessThan(180);
  });

  /** Площадь, стрелок с винтовкой целится до упора; цель стоит, не умирает. */
  function range(hitbox: boolean) {
    const sim = makeSim(12345, { features: { hitbox } });
    sim.war.command.paused = true;
    sim.war.reinforcements = false;
    sim.insurgency.paused = true;
    const p = poiWorld(sim.ctx, 'plaza_center')!;
    const put = (faction: 'cp' | 'rebel', dx: number, dy: number): Character => {
      const a = sim.nav.nearestWalkable(p.x + dx, p.y + dy, 4);
      const c = createCharacter(sim.entities, sim.ctx.rng, faction, sim.nav.worldX(a), sim.nav.worldY(a));
      equipKit(c, faction, sim.ctx);
      c.brain = null;
      sim.entities.rebuildHash();
      return c;
    };
    const t = put('rebel', 0, 0);
    t.maxHealth = t.health = 1e6;
    t.facing = Math.PI / 2;
    /** n выстрелов из точки (dx, dy) от цели в точку (ax, ay) от неё: сколько попало и куда. */
    const shoot = (dx: number, dy: number, ax: number, ay: number, n = 60) => {
      const s = put('cp', dx, dy);
      s.inventory.add('ak74', 1);
      sim.combat.equip(s, 'ak74');
      const zones: Record<string, number> = {};
      let hits = 0;
      for (let i = 0; i < n; i++) {
        s.x = t.x + dx;
        s.y = t.y + dy;
        s.aim = 1;
        s.recoil = s.kick = s.sway = 0;
        s.mag = 30;
        s.nextShot = 0;
        t.facing = Math.PI / 2;
        if (sim.combat.fire(s, t.x + ax, t.y + ay) === t) {
          hits++;
          const z = sim.combat.bullets[sim.combat.bullets.length - 1].zone;
          zones[z] = (zones[z] ?? 0) + 1;
        }
      }
      s.alive = false;
      return { hits, zones };
    };
    return { sim, t, shoot };
  }

  test('в мире: в голову сбоку — попадает в голову; у плеча сверху — мимо (раньше круг ходьбы — наоборот)', () => {
    const on = range(true);
    const head = on.shoot(-110, 0, 0, -13);
    expect(head.hits).toBeGreaterThan(45);
    expect(head.zones.head ?? 0).toBeGreaterThan(head.hits * 0.7);
    const shoulder = on.shoot(0, -110, 10.5, 0);
    expect(shoulder.hits).toBeLessThan(15);

    const off = range(false);
    const headOld = off.shoot(-110, 0, 0, -13);
    expect(headOld.hits).toBeLessThan(30);
    const shoulderOld = off.shoot(0, -110, 10.5, 0);
    expect(shoulderOld.hits).toBeGreaterThan(45);
  });
});
