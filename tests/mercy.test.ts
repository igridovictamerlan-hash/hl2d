import { describe, expect, test } from 'vitest';
import { combatLab } from './combatLab';
import { makeSim } from './simHarness';
import { Gunner } from '../src/ai/Gunner';
import { Mover } from '../src/ai/Mover';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { DefectorBrain } from '../src/ai/brains/DefectorBrain';
import { CHARACTER } from '../src/config/entities';
import { MERCY } from '../src/config/mercy';
import { createCharacter } from '../src/entities/factory';
import { spawnPopulation } from '../src/systems/Population';
import type { AiContext } from '../src/ai/AiContext';
import type { Brain } from '../src/ai/Brain';
import type { Character } from '../src/entities/Character';

/** Стоит и стреляет, если есть в кого (stand = false — просто мишень). */
class StandBrain implements Brain {
  readonly mover = new Mover(CHARACTER.walkSpeed);
  readonly gunner: Gunner;
  readonly stateName = 'стоит';
  constructor(ctx: AiContext, private readonly shoots = true) {
    this.gunner = new Gunner(ctx.rng);
  }
  update(self: Character, ctx: AiContext, dt: number): void {
    self.wantX = self.wantY = 0;
    if (!this.shoots) return;
    this.gunner.update(self, ctx, dt);
    this.gunner.look(self, ctx, dt);
  }
}

/** Красный код в городе; ВС и горожане — на своих местах, войну не ведут. */
function redCity() {
  const sim = makeSim(12345, { features: { chaos: true, mercy: true } });
  spawnPopulation(sim.ctx, 20);
  sim.war.command.paused = true;
  sim.insurgency.paused = true;
  const admin = sim.entities.list.find((c) => c.faction === 'admin')!;
  expect(sim.war.setCode('red', admin)).toBeNull();
  const cp = sim.entities.list.find((c) => c.alive && c.brain instanceof CpBrain && c.faction === 'cp')!;
  const people = sim.entities.list.filter((c) => c.alive && c.faction === 'citizen' && !c.isPlayer && c.gang < 0 && c.brain instanceof CitizenBrain);
  const wait = (s: number) => {
    for (let t = 0; t < s * 60; t++) sim.step();
  };
  return { sim, admin, cp, people, wait };
}

describe('пощада: сперва предупреждают', () => {
  test('окрик → выстрел вверх → огонь на поражение, и вор с разыскиваемым — так же', { timeout: 60_000 }, () => {
    const { sim, cp, people, wait } = redCity();
    const W = sim.war;
    const [thief] = people;
    // Стоит на улице и не слушается (мозга нет — уйти в укрытие некому).
    thief.brain = null;
    const order = () => W.redOrder(cp, thief, 'theft');
    expect(order()).toBe(true);
    expect(W.stats.warned).toBeGreaterThan(0);
    expect(W.marked.has(thief)).toBe(false);
    expect(sim.ctx.combat.threat(cp, thief)).toBe(false);
    wait(MERCY.order.grace - 1);
    order();
    expect(W.stats.warnShots).toBe(0);
    // Не ушёл — выстрел вверх, но ещё не по нему.
    cp.inventory.add('mp7', 1);
    cp.inventory.add('ammo_smg', 60);
    sim.ctx.combat.equip(cp, 'mp7');
    cp.mag = 10;
    wait(1.5);
    cp.nextShot = cp.reloadUntil = 0;
    order();
    expect(W.marked.has(thief)).toBe(false);
    wait(MERCY.order.shot - 1);
    order();
    expect(W.marked.has(thief)).toBe(false);
    wait(1.5);
    order();
    expect(W.marked.has(thief)).toBe(true);
    expect(sim.ctx.combat.threat(cp, thief)).toBe(true);
  });

  test('ушёл в укрытие — отметка снята; медика ТС не отмечают вовсе', { timeout: 60_000 }, () => {
    const { sim, cp, people, wait } = redCity();
    const W = sim.war;
    const man = people[1];
    const brain = man.brain as CitizenBrain;
    W.marked.add(man);
    brain.fsm.change('shelter');
    wait(1.5);
    expect(W.marked.has(man)).toBe(false);
    expect(W.stats.pardoned).toBe(1);
    const medic = sim.entities.list.find((c) => c.alive && c.profession === 'cwu_medic') ?? people[2];
    medic.profession = 'cwu_medic';
    medic.brain = null;
    for (let k = 0; k < 4; k++) {
      expect(W.redOrder(cp, medic, 'curfew')).toBe(true);
      wait(MERCY.order.grace + 0.5);
    }
    expect(W.marked.has(medic)).toBe(false);
    expect(W.challenged(medic)).toBe(false);
    // Из прорвавшихся остались одни медики — уходят, красный код из-за них не держится.
    const doc = createCharacter(sim.entities, sim.ctx.rng, 'rebel', cp.x + 200, cp.y);
    doc.profession = 'rebel_medic';
    W.infiltrators.add(doc);
    wait(1.5);
    expect(W.infiltrators.size).toBe(0);
  });

  test('бегущие к повстанцам после предупреждений почти все возвращаются', { timeout: 60_000 }, () => {
    const { sim, cp, people, wait } = redCity();
    const W = sim.war;
    const run = people.slice(0, 16);
    for (const c of run) {
      c.brain = new DefectorBrain(0, sim.ctx, true);
      W.defectors.add(c);
    }
    for (const c of run) W.redOrder(cp, c, 'running');
    const cried = run.filter((c) => c.brain instanceof CitizenBrain).length;
    expect(cried).toBeGreaterThan(4);
    expect(cried).toBeLessThan(16);
    wait(0.1);
    for (const c of run) expect(W.marked.has(c)).toBe(false);
  });
});

describe('медиков не трогают', () => {
  /** Стрелок слева, врач повстанцев справа, за ним (или вместо него) — боец. */
  function line(mercy: boolean, withFoe: boolean) {
    const w = combatLab({ mercy, crossfire: true });
    const a = w.put('cp', -120, 0, 'mp7');
    const m = w.put('rebel', 60, 0, 'ak74');
    m.profession = 'rebel_medic';
    m.brain = new StandBrain(w.sim.ctx);
    a.brain = new StandBrain(w.sim.ctx);
    a.maxHealth = a.health = 1e6;
    m.maxHealth = m.health = 1e6;
    let foe: Character | null = null;
    if (withFoe) {
      foe = w.put('rebel', 130, 0, 'ak74');
      foe.brain = new StandBrain(w.sim.ctx, false);
      foe.maxHealth = foe.health = 1e6;
    }
    const n = w.combat.shotsFired;
    w.step(5 * 60);
    return { w, a, m, foe, shots: w.combat.shotsFired - n };
  }

  test('в медика не стреляют, и сам он не стреляет; без пощады — перестрелка', { timeout: 60_000 }, () => {
    const now = line(true, false);
    expect(now.shots).toBe(0);
    expect(now.m.health).toBe(now.m.maxHealth);
    expect(line(false, false).shots).toBeGreaterThan(8);
  });

  test('медик на линии огня: по врагу за ним стреляют, пули проходят мимо медика', { timeout: 60_000 }, () => {
    const r = line(true, true);
    expect(r.shots).toBeGreaterThan(8);
    expect(r.m.health).toBe(r.m.maxHealth);
    expect(r.foe!.health).toBeLessThan(r.foe!.maxHealth);
  });

  test('ударили — отбивается и, пока стреляет, он обычный боец', { timeout: 60_000 }, () => {
    const { w, a, m } = line(true, false);
    m.lastHurt = w.combat.now;
    m.lastAttacker = a;
    w.step(3 * 60);
    expect(m.lastFired).toBeGreaterThan(0);
    expect(w.combat.spared(m)).toBe(false);
    m.lastFired = w.combat.now - MERCY.medic.calm - 1;
    expect(w.combat.spared(m)).toBe(true);
    // Медик ТС напал сам — защиты нет.
    m.profession = 'cwu_medic';
    m.hostile = true;
    expect(w.combat.spared(m)).toBe(false);
  });
});
