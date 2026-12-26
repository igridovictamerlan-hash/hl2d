import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { equipKit, spawnPopulation } from '../src/systems/Population';
import { RebelBrain } from '../src/ai/brains/RebelBrain';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { DefectorBrain } from '../src/ai/brains/DefectorBrain';
import { friendInLineAt } from '../src/ai/Gunner';
import { WAR } from '../src/config/war';
import { WEAPONS } from '../src/config/items';

type Sim = ReturnType<typeof makeSim>;

/** n повстанцев отряда фронта f на пустоше перед ним (в отряде, как подошедшие из лагеря). */
function squadAt(sim: Sim, n: number) {
  const f = sim.war.fronts[0];
  const out = [];
  for (let k = 0; k < n; k++) {
    const a = f.outlands[k * 3];
    const r = createCharacter(sim.entities, sim.ctx.rng, 'rebel', sim.nav.worldX(a), sim.nav.worldY(a));
    equipKit(r, 'rebel_raider', sim.ctx);
    r.brain = new RebelBrain(r, sim.ctx, 0, Infinity);
    f.squad.push(r);
    out.push(r);
  }
  return out;
}

/**
 * Бой на КПП (docs/war.md «Наступления», «Капт точки»): огонь на подавление — по занятым постам и не сквозь своих,
 * сломленный в капте отходит на сбор и возвращается, наступление идёт волнами, перебежчик после задержания — снова к своим.
 */
describe('бой на КПП', () => {
  test('огонь на подавление: по посту, где стоит защитник, а не за которым часовой только числится', () => {
    const sim = makeSim(12345);
    spawnPopulation(sim.ctx, 10);
    sim.war.command.paused = true;
    const f = sim.war.fronts[0];
    sim.step();
    const guards = sim.entities.list.filter((c) => c.alive && c.brain instanceof CpBrain && c.brain.front === 0 && c.brain.guardPost);
    expect(guards.length).toBeGreaterThan(1);
    for (const g of guards) {
      const p = (g.brain as CpBrain).guardPost!;
      g.x = p.x;
      g.y = p.y;
    }
    expect(sim.war.guardPosts(f).length).toBe(guards.length);
    // Часовой погиб и бежит с ГЭС (далеко от поста) — его пост больше не цель: там, может быть, уже свои.
    const away = guards[0];
    const post = (away.brain as CpBrain).guardPost!;
    away.x = post.x + WAR.mannedReach * 4;
    expect(sim.war.guardPosts(f)).not.toContain(post);
    expect(sim.war.guardPosts(f).length).toBe(guards.length - 1);
    // Лежит на посту — тоже не защитник.
    away.x = post.x;
    sim.combat.down(away, null);
    expect(sim.war.guardPosts(f)).not.toContain(post);
  });

  test('очередь по месту не идёт сквозь своего на линии огня (лежащий не мешает, враг — не свой)', () => {
    const sim = makeSim(12345);
    const a = sim.nav.nearestWalkable(sim.war.fronts[0].outerGate.x, sim.war.fronts[0].outerGate.y, 8);
    const x = sim.nav.worldX(a);
    const y = sim.nav.worldY(a);
    const shooter = createCharacter(sim.entities, sim.ctx.rng, 'rebel', x, y);
    const at = { x: x + 300, y };
    const w = WEAPONS.ak74;
    expect(friendInLineAt(shooter, at.x, at.y, sim.ctx, w)).toBe(false);
    const friend = createCharacter(sim.entities, sim.ctx.rng, 'rebel', x + 120, y + 3);
    expect(friendInLineAt(shooter, at.x, at.y, sim.ctx, w)).toBe(true);
    sim.combat.down(friend, null);
    expect(friendInLineAt(shooter, at.x, at.y, sim.ctx, w)).toBe(false);
    createCharacter(sim.entities, sim.ctx.rng, 'cp', x + 150, y);
    expect(friendInLineAt(shooter, at.x, at.y, sim.ctx, w)).toBe(false);
  });

  test('сломленный в капте отходит на точку сбора (не в лагерь), придя в себя — снова в капт; подошедший — тоже в капт', () => {
    const sim = makeSim(12345);
    sim.ctx.morale.enabled = true;
    const f = sim.war.fronts[0];
    f.nextCaptureAt = 0;
    sim.war.command.paused = true;
    const men = squadAt(sim, WAR.capture.minAttackers + 1);
    sim.step();
    expect(f.capture).not.toBeNull();
    const shaken = men[0];
    const b = shaken.brain as RebelBrain;
    expect(b.mode).toBe('capture');
    shaken.morale = 0;
    shaken.moraleState = 2;
    sim.step();
    expect(b.mode).toBe('gather');
    expect(f.capture).not.toBeNull();
    // Пришёл в себя — пока капт идёт, снова штурмует (звено даёт командование).
    shaken.morale = 1;
    shaken.moraleState = 0;
    for (let t = 0; t < 3; t++) sim.step();
    expect(b.mode).toBe('capture');
    // Подошедший к идущему капту из лагеря — не ждёт на сборе конца капта.
    const late = squadAt(sim, 1)[0];
    (late.brain as RebelBrain).toCamp();
    (late.brain as RebelBrain).march('gather');
    for (let t = 0; t < 3; t++) sim.step();
    expect((late.brain as RebelBrain).mode).toBe('capture');
    expect((late.brain as RebelBrain).team).toBeGreaterThanOrEqual(0);
  });

  test('наступление: лежащие не в счёт потерь; срока у него нет — идёт, пока есть кому', { timeout: 120_000 }, () => {
    const sim = makeSim(12345);
    spawnPopulation(sim.ctx, 10);
    const cmd = sim.war.command;
    for (let t = 0; t < 20 * 60; t++) sim.step();
    cmd.launchOffensive(0);
    for (let t = 0; t < 2 * 60; t++) sim.step();
    const o = cmd.offensive!;
    expect(o.committed.size).toBeGreaterThanOrEqual(WAR.offensive.minReady);
    // Половину тяжело ранило — их ещё поднимут: наступление идёт.
    const men = [...o.committed].filter((c) => c !== cmd.leader);
    for (const c of men.slice(0, Math.ceil(o.committed.size * WAR.offensive.breakLoss))) sim.combat.down(c, null);
    sim.step();
    expect(cmd.offensive).toBe(o);
    for (const c of men) if (c.downed) sim.combat.raise(c, c.maxHealth);
    // Начато давно и без успеха — но бойцы у КПП: наступление идёт, часов у него нет.
    o.since -= 3600;
    sim.step();
    expect(cmd.offensive).toBe(o);
    // Настоящие потери — отход.
    for (const c of men.slice(0, Math.ceil(o.committed.size * WAR.offensive.breakLoss))) sim.combat.kill(c, null);
    sim.step();
    expect(cmd.offensive).toBeNull();
  });

  test('перебежчик, задержанный и отпущенный по дороге, снова в списке бегущих — у своих его принимают', () => {
    const sim = makeSim(12345, { features: { chaos: true } });
    sim.war.command.paused = true;
    const f = sim.war.fronts[0];
    sim.war.breach(f);
    f.retakeAt = Infinity;
    const floor = f.points[0].floor;
    const a = floor[Math.floor(floor.length / 2)];
    const c = createCharacter(sim.entities, sim.ctx.rng, 'citizen', sim.nav.worldX(a), sim.nav.worldY(a));
    // Мозг вернул LawSystem после освобождения, а из списка бегущих его вычеркнули при задержании.
    c.brain = new DefectorBrain(f.index, sim.ctx, true);
    expect(sim.war.defectors.has(c)).toBe(false);
    for (let t = 0; t < 3; t++) sim.step();
    expect(c.faction).toBe('rebel');
  });
});
