import { describe, expect, test } from 'vitest';
import { combatLab } from './combatLab';
import { Gunner } from '../src/ai/Gunner';
import { Mover } from '../src/ai/Mover';
import { Tactician } from '../src/ai/Tactics';
import { createCharacter } from '../src/entities/factory';
import { isRear } from '../src/systems/RearLine';
import { REARLINE } from '../src/config/rearline';
import { CP_UNIT } from '../src/config/factions';
import { CHARACTER } from '../src/config/entities';
import { T } from '../src/world/tiles';
import type { Contact } from '../src/systems/Odds';
import type { Brain } from '../src/ai/Brain';
import type { AiContext } from '../src/ai/AiContext';
import type { Character } from '../src/entities/Character';

type Lab = ReturnType<typeof combatLab>;
const rank = (id: string) => (CP_UNIT as Record<string, number>)[id];

/** Стоит и стреляет. */
class StandBrain implements Brain {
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

/** Стоит, ничего не делает (прохожий, мишень). */
class IdleBrain implements Brain {
  readonly mover = new Mover(CHARACTER.walkSpeed);
  readonly stateName = 'ждёт';
  update(self: Character): void {
    self.wantX = self.wantY = 0;
  }
}

/** Боец ВС: бой из укрытий, в тылу или впереди. */
class FightBrain implements Brain {
  readonly gunner: Gunner;
  readonly tactics = new Tactician();
  readonly mover = new Mover(CHARACTER.walkSpeed);
  readonly stateName = 'бой';
  constructor(ctx: AiContext) {
    this.gunner = new Gunner(ctx.rng);
  }
  update(self: Character, ctx: AiContext, dt: number): void {
    this.gunner.update(self, ctx, dt);
    this.tactics.rear = isRear(self);
    if (!this.tactics.fight(self, ctx, this.gunner, this.mover, dt)) this.mover.stop();
    this.mover.update(self, ctx, dt);
    this.gunner.look(self, ctx, dt);
  }
}

function civilian(w: Lab, dx: number, dy: number): Character {
  const c = createCharacter(w.sim.entities, w.sim.ctx.rng, 'citizen', w.x0 + dx, w.y0 + dy);
  c.brain = new IdleBrain();
  c.maxHealth = c.health = 1e6;
  w.sim.entities.rebuildHash();
  return c;
}

/** Стрелок слева, враг в 240 px справа, прохожий в at px от стрелка на той же линии; сколько выстрелов за 4 с. */
function blocked(on: boolean, at: number, exact = true, burn = 0) {
  const w = combatLab({ crossfire: on }, exact);
  // Другой бой на той же карте: сдвинуть случайность.
  for (let i = 0; i < burn; i++) w.sim.ctx.rng.next();
  const a = w.put('cp', -120, 0, 'mp7');
  const b = w.put('rebel', 120, 0, 'ak74');
  b.brain = new IdleBrain();
  a.brain = new StandBrain(w.sim.ctx);
  const man = civilian(w, -120 + at, 0);
  const n = w.combat.shotsFired;
  w.step(4 * 60);
  return { w, a, b, man, shots: w.combat.shotsFired - n };
}

describe('заслоны на линии огня', () => {
  test('прохожий позади врага не запирает стрельбу', { timeout: 60_000 }, () => {
    const now = blocked(true, 330, false);
    const old = blocked(false, 330, false);
    console.log(`прохожий за врагом: выстрелов ${now.shots}, раньше ${old.shots}`);
    expect(now.shots).toBeGreaterThan(8);
    expect(now.shots).toBeGreaterThan(old.shots * 2);
  });

  test('прохожий перед врагом пригибается, пули идут поверх: враг ранен, прохожий цел', { timeout: 60_000 }, () => {
    // Одна шальная пуля прохожего изредка задевает (примерно в одном бою из восьми) — судим по пяти боям, а не по одному.
    let shots = 0;
    let hurt = 0;
    for (let burn = 0; burn < 5; burn++) {
      const r = blocked(true, 120, true, burn * 7);
      shots += r.shots;
      if (r.man.health < r.man.maxHealth) hurt++;
      expect(r.w.combat.crossStats.ducked).toBeGreaterThan(0);
      expect(r.b.health).toBeLessThan(r.b.maxHealth);
    }
    expect(shots).toBeGreaterThan(5 * 7);
    expect(hurt).toBeLessThanOrEqual(2);
  });

  test('свой вплотную — огонь через плечо, своего не задевает; свой поодаль на линии — не стреляет в него', { timeout: 60_000 }, () => {
    for (const d of [22, 120]) {
      const w = combatLab({ crossfire: true });
      const a = w.put('cp', -120, 0, 'mp7');
      const mate = w.put('cp', -120 + d, 0, 'mp7');
      mate.brain = new IdleBrain();
      w.put('rebel', 120, 0, 'ak74').brain = new IdleBrain();
      a.brain = new StandBrain(w.sim.ctx);
      const n = w.combat.shotsFired;
      w.step(4 * 60);
      expect(mate.health).toBe(mate.maxHealth);
      expect(w.combat.shotsFired - n).toBeGreaterThan(d < 30 ? 8 : 0);
    }
  });
});

describe('тыл ВС', () => {
  test('впереди — только спецназ и охрана: следователь, медик, патрульный, рекрут — тыл', () => {
    const w = combatLab();
    const c = w.put('cp', 0, 0, 'mp7');
    const of = (id: string) => ((c.rank = rank(id)), isRear(c));
    for (const id of ['su1', 'su2', 'pcu1', 'pcu3', 'rct', 'ofc', 'insp']) expect(of(id)).toBe(true);
    for (const id of REARLINE.front) expect(of(id)).toBe(false);
  });

  /** Спецназовец и следователь рядом, двое врагов в 170 px, слева — угол, за который можно уйти. */
  function pair(on: boolean) {
    const w = combatLab({ careful: true, rearLine: on, crossfire: true });
    w.tile(-14, -8, -12, -2, T.WALL);
    w.tile(-14, 3, -12, 9, T.WALL);
    const swat = w.put('cp', -60, -30, 'mp7');
    swat.rank = rank('su3');
    const inv = w.put('cp', -60, 30, 'mp7');
    inv.rank = rank('su1');
    const foes = [-20, 20].map((y) => w.put('rebel', 110, y, 'ak74'));
    for (const f of foes) f.brain = new IdleBrain();
    for (const c of [swat, inv]) c.brain = new FightBrain(w.sim.ctx);
    const far = (c: Character) => Math.min(...foes.map((f) => Math.hypot(f.x - c.x, f.y - c.y)));
    let sum = 0;
    let n = 0;
    w.step(10 * 60, (i) => {
      if (i > 5 * 60) {
        sum += far(inv);
        n++;
      }
    });
    return { w, d: sum / n };
  }

  test('рядом спецназ, враг близко: следователь отходит, а не воюет в первом ряду', { timeout: 60_000 }, () => {
    const now = pair(true);
    const old = pair(false);
    console.log(`следователь до врага: ${now.d | 0} px, раньше ${old.d | 0} px`);
    expect(now.d).toBeGreaterThan(REARLINE.keep * 0.9);
    expect(now.d).toBeGreaterThan(old.d + 30);
  });

  test('спецназ рядом просто дежурит, врага у места нет — патруль идёт смотреть, а не ждёт поодаль; враг у места — ждёт', () => {
    const w = combatLab({ careful: true, rearLine: true });
    const line = w.sim.ctx.rearLine;
    const cp = w.put('cp', -200, 0, 'mp7');
    cp.rank = rank('pcu1');
    const swat = w.put('cp', 120, 60, 'mp7');
    swat.rank = rank('su3');
    const foe = w.put('rebel', 90, 0, 'ak74');
    for (const c of [cp, swat, foe]) c.brain = new IdleBrain();
    const at = { x: cp.x + 200, y: cp.y };
    const known = w.sim.ctx.odds.contacts(0) as Map<Character, Contact>;
    w.step(60);
    known.clear();
    w.sim.war.lastKnown.clear();
    expect(line.strikeNear(at.x, at.y)).toBe(true);
    expect(line.waits(cp, at)).toBe(false);
    // Видели только что — ждёт; давно — снова можно идти.
    known.set(foe, { x: foe.x, y: foe.y, t: w.sim.ctx.combat.now });
    expect(line.waits(cp, at)).toBe(true);
    known.set(foe, { x: foe.x, y: foe.y, t: w.sim.ctx.combat.now - REARLINE.calm - 1 });
    expect(line.waits(cp, at)).toBe(false);
    // Прорвавшийся, о котором известно, где он, — ждёт; убит — нет.
    w.sim.war.lastKnown.set(foe, { x: foe.x, y: foe.y });
    expect(line.waits(cp, at)).toBe(true);
    foe.alive = false;
    expect(line.waits(cp, at)).toBe(false);
  });

  test('врага не видит, но он известен рядом: отходит из его вида; одиночку без спецназа рядом — не обходит', { timeout: 60_000 }, () => {
    for (const swat of [true, false]) {
      const w = combatLab({ careful: true, rearLine: true });
      w.tile(-14, -8, -12, 9, T.WALL);
      const line = w.sim.ctx.rearLine;
      const inv = w.put('cp', -60, 0, 'mp7');
      inv.rank = rank('su1');
      if (swat) w.put('cp', -100, 40, 'mp7').rank = rank('su3');
      const foe = w.put('rebel', 90, 0, 'ak74');
      foe.brain = new IdleBrain();
      const mover = new Mover(CHARACTER.walkSpeed);
      const known = w.sim.ctx.odds.contacts(0) as Map<Character, Contact>;
      let busy = 0;
      inv.brain = {
        mover,
        stateName: 'осмотр',
        update(self: Character, ctx: AiContext, dt: number) {
          known.set(foe, { x: foe.x, y: foe.y, t: ctx.combat.now });
          if (line.backOff(self, mover, dt, false)) busy++;
          else mover.stop();
          mover.update(self, ctx, dt);
        },
      };
      w.step(6 * 60);
      if (swat) {
        expect(busy).toBeGreaterThan(60);
        expect(Math.hypot(foe.x - inv.x, foe.y - inv.y)).toBeGreaterThan(200);
      } else expect(busy).toBe(0);
    }
  });
});
