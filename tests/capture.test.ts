import { CP_UNIT } from '../src/config/factions';
import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { equipKit } from '../src/systems/Population';
import { RebelBrain } from '../src/ai/brains/RebelBrain';
import { WAR } from '../src/config/war';
import { PrisonerBrain } from '../src/ai/brains/PrisonerBrain';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { DefectorBrain } from '../src/ai/brains/DefectorBrain';
import { spawnPopulation, poiWorld } from '../src/systems/Population';
import { STAFFING } from '../src/config/staffing';
import { spawnRole } from '../src/systems/Roster';

type Sim = ReturnType<typeof makeSim>;

/** n бойцов отряда фронта f во дворе k (или в точке at), готовых к приступу. */
function squadIn(sim: Sim, f: Sim['war']['fronts'][number], k: number, n: number, at?: { x: number; y: number }) {
  const floor = f.points[k].floor;
  return Array.from({ length: n }, (_, i) => {
    const a = floor[(Math.floor(floor.length / 2) + i * 5) % floor.length];
    const r = createCharacter(sim.entities, sim.ctx.rng, 'rebel', at ? at.x + (i % 3) * 14 : sim.nav.worldX(a), at ? at.y + Math.floor(i / 3) * 14 : sim.nav.worldY(a));
    equipKit(r, 'rebel_raider', sim.ctx);
    r.brain = new RebelBrain(r, sim.ctx, f.index, Infinity);
    f.squad.push(r);
    return r;
  });
}

/** Неубиваемый часовой во дворе k фронта f. */
function guardIn(sim: Sim, f: Sim['war']['fronts'][number], k: number) {
  const post = f.points[k].posts[0];
  const c = createCharacter(sim.entities, sim.ctx.rng, 'cp', post.x, post.y);
  c.maxHealth = c.health = 1e9;
  return c;
}

describe('бой за КПП: дворы держит тот, кто в них стоит', () => {
  test('собрались у КПП — поднимаются на приступ', () => {
    const sim = makeSim(12345);
    sim.war.command.paused = true;
    const f = sim.war.fronts[0];
    f.nextCaptureAt = 0;
    for (let k = 0; k < WAR.capture.minAttackers; k++) {
      const a = f.outlands[k * 3];
      const r = createCharacter(sim.entities, sim.ctx.rng, 'rebel', sim.nav.worldX(a), sim.nav.worldY(a));
      equipKit(r, 'rebel_raider', sim.ctx);
      r.brain = new RebelBrain(r, sim.ctx, 0, Infinity);
      f.squad.push(r);
    }
    sim.step();
    expect(f.capture).not.toBeNull();
    expect(f.squad.every((r) => (r.brain as RebelBrain).mode === 'capture')).toBe(true);
  });

  test('дворы берут по очереди; оба двора — ещё не прорыв: в город входят, только когда туда пробились; контрудар отбивает оба', { timeout: 240_000 }, () => {
    const sim = makeSim(12345);
    sim.war.command.paused = true;
    const f = sim.war.fronts[0];
    expect(f.points.map((p) => p.name)).toEqual(['D3', 'D4']);
    squadIn(sim, f, 0, 3);
    sim.war.startCapture(f);
    expect(f.capture!.point).toBe(0);
    for (let t = 0; t < 20 * 60 && f.held < 1; t++) sim.step();
    expect(f.held).toBe(1);
    expect(f.owner).toBe('combine');
    // Двор потерян — точка тревоги (патрули стягиваются), код жёлтый — только за убитого патрульного в городе.
    expect(sim.war.alarmActive).toBe(true);
    expect(sim.war.code).toBe('green');
    // Второй двор: стоят в нём одни повстанцы — он их, но КПП ещё не прорван и волны в город нет.
    for (const c of f.squad) c.alive = false;
    squadIn(sim, f, 1, 3);
    sim.war.startCapture(f);
    for (let t = 0; t < 20 * 60 && f.held < 2; t++) sim.step();
    expect(f.held).toBe(2);
    expect(sim.war.atGate(f)).toBe(true);
    expect(f.owner).toBe('combine');
    expect(sim.war.nexus.wave).toBe(false);
    // Пробились: у выходов в городе — WAR.battle.through бойцов.
    const street = [...sim.nav.walkable].map((a) => ({ x: sim.nav.worldX(a), y: sim.nav.worldY(a) })).filter((p) => sim.war.inCity(p.x, p.y))
      .sort((a, b) => Math.hypot(a.x - f.apron.x, a.y - f.apron.y) - Math.hypot(b.x - f.apron.x, b.y - f.apron.y))[40];
    for (const r of squadIn(sim, f, 1, WAR.battle.through, street)) {
      (r.brain as RebelBrain).orderHold({ x: r.x, y: r.y });
      (r.brain as RebelBrain).orderAssault();
    }
    expect(sim.war.through(f)).toBeGreaterThanOrEqual(WAR.battle.through);
    sim.step();
    expect(f.owner).toBe('rebels');
    // Повстанцев нет — резерв Легиона с ГЭС занимает дворы и отбивает КПП (сначала D4, потом D3).
    for (const c of sim.entities.list) if (c.faction === 'rebel') c.alive = false;
    for (let k = 0; k < 4; k++) spawnRole(sim.ctx, { kind: 'ota', faction: 'ota', profession: 'ota_alpha', division: null, rank: 0, kit: 'ota_alpha' });
    // Бойцы Протектората (санитары — не бойцы: выходят из Управы по одному, LABOR.cremator).
    const fighters = () => sim.entities.list.filter((c) => c.alive && (c.faction === 'cp' || c.faction === 'ota') && c.profession !== 'cremator').length;
    const cpBefore = fighters();
    const held: number[] = [];
    for (let t = 0; t < 6 * WAR.capture.retakeEvery * 60 && f.held > 0; t++) {
      sim.step();
      if (held[held.length - 1] !== f.held) held.push(f.held);
    }
    expect(held).toEqual([2, 1, 0]);
    expect(f.owner).toBe('combine');
    expect(sim.war.stats.counterattacks).toBeGreaterThan(0);
    // Новых бойцов не появилось — отбивал резерв (постоянный состав).
    expect(fighters()).toBe(cpBefore);
  });

  test('время само ничего не решает: пока часовой во дворе жив, двор не берут; остались одни — берут', { timeout: 120_000 }, () => {
    const sim = makeSim(12345);
    sim.war.command.paused = true;
    const f = sim.war.fronts[1];
    const men = squadIn(sim, f, 0, 4);
    for (const r of men) r.maxHealth = r.health = 1e9;
    const guard = guardIn(sim, f, 0);
    sim.war.startCapture(f);
    for (let t = 0; t < 90 * 60; t++) sim.step();
    expect(f.held).toBe(0);
    guard.alive = false;
    squadIn(sim, f, 0, 3);
    if (!f.capture) sim.war.startCapture(f);
    for (let t = 0; t < 20 * 60 && f.held < 1; t++) sim.step();
    expect(f.held).toBe(1);
  });

  test('задержанный боец отряда (мозг конвоя) не ломает бой за двор', () => {
    const sim = makeSim(12345);
    sim.war.command.paused = true;
    const f = sim.war.fronts[0];
    const a = f.outlands[0];
    const r = createCharacter(sim.entities, sim.ctx.rng, 'rebel', sim.nav.worldX(a), sim.nav.worldY(a));
    r.brain = new PrisonerBrain(r);
    f.squad.push(r);
    squadIn(sim, f, 0, 2);
    expect(() => {
      sim.war.startCapture(f);
      for (let t = 0; t < 20 * 60 && f.held < 1; t++) sim.step();
    }).not.toThrow();
    expect(f.held).toBe(1);
  });

  test('дальняя пуля NPC у КПП прижимает, а не валит; игрок стреляет и ранен как везде; раненый у КПП лежит дольше', () => {
    const sim = makeSim(12345);
    const f = sim.war.fronts[0];
    const T = WAR.battle.trade;
    const at = f.points[0].center;
    const hit = (d: number, who: 'npc' | 'player') => {
      const cp = createCharacter(sim.entities, sim.ctx.rng, 'cp', at.x, at.y);
      const r = createCharacter(sim.entities, sim.ctx.rng, 'rebel', at.x + d, at.y);
      (r as { isPlayer: boolean }).isPlayer = who === 'player';
      cp.maxHealth = cp.health = 1000;
      sim.combat.applyHit(cp, 'ak74', 'torso', r);
      const lost = 1000 - cp.health;
      cp.alive = r.alive = false;
      return lost;
    };
    expect(hit(T.far + 20, 'npc')).toBeCloseTo(hit(T.near - 10, 'npc') * T.hurt, 3);
    expect(hit(T.far + 20, 'player')).toBeCloseTo(hit(T.near - 10, 'npc'), 3);
    const lie = (x: number, y: number) => {
      const c = createCharacter(sim.entities, sim.ctx.rng, 'cp', x, y);
      sim.combat.down(c, null);
      return c.downedSpan;
    };
    expect(lie(at.x, at.y)).toBe(WAR.battle.bleed);
    const plaza = poiWorld(sim.ctx, 'nexus_gate')!;
    expect(lie(plaza.x, plaza.y)).toBeLessThan(WAR.battle.bleed);
  });

  test('гарнизон двора перебит — двор берут, войдя в него', () => {
    const sim = makeSim(12345);
    const f = sim.war.fronts[0];
    sim.war.command.paused = true;
    // Гарнизон D3 на постах.
    for (const post of f.points[0].posts) {
      spawnRole(sim.ctx, { kind: 'guard', faction: 'cp', profession: null, division: 'su', rank: CP_UNIT.su3, kit: 'cp_su', front: 0, post, facing: 0 }, post);
    }
    for (let t = 0; t < 2 * 60; t++) sim.step();
    const cps = () => sim.entities.list.filter((c) => c.alive && c.faction === 'cp' && sim.war.frontAt(c.x, c.y) === f).length;
    expect(cps()).toBeGreaterThan(0);
    for (let k = 0; k < WAR.capture.minAttackers; k++) {
      const a = f.outlands[k * 3];
      const r = createCharacter(sim.entities, sim.ctx.rng, 'rebel', sim.nav.worldX(a), sim.nav.worldY(a));
      equipKit(r, 'rebel_raider', sim.ctx);
      r.brain = new RebelBrain(r, sim.ctx, 0, Infinity);
      f.squad.push(r);
    }
    sim.war.startCapture(f);
    expect(f.capture!.defenders.length).toBeGreaterThan(0);
    // Убиваем гарнизон без стрельбы и ждём: повстанцы входят во двор и остаются в нём одни.
    // Гарнизон D3 — часовые двух постов внешней камеры.
    expect(f.capture!.defenders.every((d) => sim.war.pointOfPost(f, (d.brain as CpBrain).guardPost!) === 0)).toBe(true);
    for (const d of f.capture!.defenders) sim.combat.damage(d, 1000, null);
    // Пока они не вошли, двор не их.
    sim.step();
    expect(f.held).toBe(0);
    for (let t = 0; t < 90 * 60 && f.held < 1; t++) sim.step();
    expect(f.held).toBe(1);
  });

  test('штурмующих не осталось — приступ отбит, повстанцы снова собираются', () => {
    const sim = makeSim(12345);
    const f = sim.war.fronts[0];
    const a = f.outlands[0];
    const r = createCharacter(sim.entities, sim.ctx.rng, 'rebel', sim.nav.worldX(a), sim.nav.worldY(a));
    r.brain = new RebelBrain(r, sim.ctx, 0, Infinity);
    f.squad.push(r);
    sim.war.startCapture(f);
    const reinforcements = sim.entities.list.filter((c) => c.faction === 'cp').length;
    sim.combat.damage(r, 1000, null);
    for (let t = 0; t < 4 * 60 && f.capture; t++) sim.step();
    expect(f.capture).toBeNull();
    expect(f.owner).toBe('combine');
    expect(reinforcements).toBe(0);
  });

  test('часовой КПП погиб — не возрождается: на пост переводят сотрудника PCU, он бежит туда', { timeout: 120_000 }, () => {
    const sim = makeSim(12345);
    const f = sim.war.fronts[0];
    const post = f.points[1].posts[0];
    const spec = { kind: 'guard' as const, faction: 'cp' as const, profession: null, division: 'su' as const, rank: CP_UNIT.su3, kit: 'cp_su', front: 0, post, facing: 0 };
    const g0 = spawnRole(sim.ctx, spec, post)!;
    // Кандидат на перевод — патрульный PCU.02 у Управы.
    const nexus = poiWorld(sim.ctx, 'nexus_gate')!;
    const p2 = spawnRole(sim.ctx, { kind: 'patrol', faction: 'cp', profession: null, division: 'pcu', rank: CP_UNIT.pcu2, kit: 'cp' }, nexus)!;
    p2.merit = STAFFING.minScore.su3 + 1;
    sim.combat.damage(g0, 1000, null);
    for (let t = 0; t < (STAFFING.wait + STAFFING.every * 3) * 60; t++) sim.step();
    // Прежний часовой не вернулся, на его посту — переведённый.
    expect(sim.entities.list.some((c) => c.alive && c.name === g0.name)).toBe(false);
    const g = sim.entities.list.find((c) => c.alive && c.brain instanceof CpBrain && c.brain.guardPost === post)!;
    expect(g).toBe(p2);
    expect(g.rank).toBe(CP_UNIT.su3);
    expect(g.inventory.has('m4a4')).toBe(true);
    for (let t = 0; t < 150 * 60 && Math.hypot(g.x - post.x, g.y - post.y) > 30; t++) sim.step();
    expect(Math.hypot(g.x - post.x, g.y - post.y)).toBeLessThan(30);
  });

  test('КПП прорван — граждане бегут туда и становятся повстанцами', { timeout: 120_000 }, () => {
    const sim = makeSim(12345);
    spawnPopulation(sim.ctx, 30);
    sim.war.command.paused = true;
    sim.insurgency.paused = true;
    const f = sim.war.fronts[0];
    sim.war.breach(f);
    f.heldSince = sim.war.now;
    f.retakeAt = Infinity;
    // Двор держит тот, кто в нём стоит: у проходной — повстанцы.
    for (const r of squadIn(sim, f, 1, 2)) {
      r.maxHealth = r.health = 1e9;
      (r.brain as RebelBrain).orderHold({ x: r.x, y: r.y });
    }
    for (let t = 0; t < 150 * 60 && sim.war.stats.defected === 0; t++) sim.step();
    console.log(`бегут: ${sim.war.defectors.size}, перешли: ${sim.war.stats.defected}`);
    expect(sim.war.stats.defected).toBeGreaterThan(0);
    const turned = f.squad.find((r) => r.profession === 'rebel_soldier' && r.faction === 'rebel')!;
    expect(turned).toBeTruthy();
    expect(turned.weapon).not.toBeNull();
    // КПП отбит — бегущие возвращаются к обычной жизни.
    f.held = 0;
    f.owner = 'combine';
    sim.step();
    expect([...sim.entities.list].some((c) => c.brain instanceof DefectorBrain)).toBe(false);
    expect(sim.entities.list.some((c) => c.faction === 'citizen' && c.brain instanceof CitizenBrain)).toBe(true);
  });

  test('КПП прорван — повстанцы рвутся в город через него (красный код), второй КПП не трогают', { timeout: 120_000 }, () => {
    const sim = makeSim(12345);
    for (const f of sim.war.fronts) {
      f.retakeAt = Infinity;
      for (let k = 0; k < 4; k++) {
        const a = f.corridor[Math.floor(f.corridor.length * (0.3 + k * 0.15))];
        const r = createCharacter(sim.entities, sim.ctx.rng, 'rebel', sim.nav.worldX(a), sim.nav.worldY(a));
        equipKit(r, 'rebel_raider', sim.ctx);
        const b = new RebelBrain(r, sim.ctx, f.index, Infinity);
        r.brain = b;
        b.orderHold(f.posts[k % f.posts.length]);
        f.squad.push(r);
      }
    }
    // Ни один КПП не прорван (одна точка взята) — в город никто не идёт.
    sim.war.fronts[0].held = 1;
    sim.war.fronts[1].held = 1;
    sim.step();
    expect(sim.war.cityPush).toBe(false);
    // Западный прорван — рвутся в город через него; на восточном держат свою точку.
    sim.war.fronts[0].held = 2;
    sim.war.fronts[0].owner = 'rebels';
    sim.step();
    expect(sim.war.cityPush).toBe(true);
    const modes = (f: Sim['war']['fronts'][number]) => f.squad.map((r) => (r.brain as RebelBrain).mode);
    expect(modes(sim.war.fronts[0]).filter((m) => m === 'hold').length).toBe(WAR.holdKeep);
    expect(modes(sim.war.fronts[0]).filter((m) => m === 'assault').length).toBe(2);
    expect(modes(sim.war.fronts[1]).filter((m) => m === 'assault').length).toBe(0);
    // Сначала сбор волны во внутреннем дворе (до WAR.nexus.stageMax), потом — в город.
    for (let t = 0; t < 150 * 60 && sim.war.code !== 'red'; t++) sim.step();
    expect(sim.war.code).toBe('red');
  });
});
