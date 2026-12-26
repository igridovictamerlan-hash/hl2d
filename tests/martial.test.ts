import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { poiWorld, spawnPopulation } from '../src/systems/Population';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { Mover } from '../src/ai/Mover';
import { MeleeFighter } from '../src/ai/MeleeFighter';
import { edge, fightRank, fightSkill, fightText, learn, pickMove } from '../src/entities/martial';
import { COMMON_MOVES, FIGHT_RANKS, LETHAL, MARTIAL, ROOKIE, SCHOOLS, type School } from '../src/config/martial';
import { applyToPlayer, capturePlayer, parseSave } from '../src/systems/SaveGame';
import { FISTS } from '../src/config/brawl';
import { CP_UNIT } from '../src/config/factions';
import { circleHitsSolid } from '../src/world/collision';
import type { Character } from '../src/entities/Character';

type Sim = ReturnType<typeof makeSim>;
const arts = (seed = 12345): Sim => makeSim(seed, { features: { martial: true } });

function man(sim: Sim, x: number, y: number, school: School, level: number, isPlayer = false): Character {
  const c = createCharacter(sim.entities, sim.ctx.rng, 'citizen', x, y, isPlayer);
  c.fight = { school, level, faction: c.faction, rank: c.rank, profession: c.profession };
  return c;
}
function pair(sim: Sim, a: [School, number], b: [School, number], gap = 26, player = false): { a: Character; b: Character } {
  const p = poiWorld(sim.ctx, 'plaza_center')!;
  const x = man(sim, p.x, p.y, a[0], a[1], player);
  const y = man(sim, p.x + gap, p.y, b[0], b[1]);
  x.facing = 0;
  y.facing = Math.PI;
  sim.entities.rebuildHash();
  return { a: x, b: y };
}
const run = (sim: Sim, secs: number): void => { for (let t = 0; t < Math.round(secs * 60); t++) sim.step(); };
const until = (sim: Sim, done: () => boolean, secs = 3): void => { for (let t = 0; t < secs * 60 && !done(); t++) sim.step(); };

describe('школы боя: кто чему учился', () => {
  test('ВС — армейский бой по званию, вышибала — самбист, горожане — кто как; у одного человека всегда одно и то же', () => {
    const sim = arts();
    const mk = (f: 'cp' | 'citizen', rank = 0) => createCharacter(sim.entities, sim.ctx.rng, f, 100, 100, false, rank);
    const rct = mk('cp', CP_UNIT.rct);
    const swat = mk('cp', CP_UNIT.su3);
    expect(fightSkill(rct).school).toBe('army');
    expect(fightSkill(swat).level).toBeGreaterThan(fightSkill(rct).level + 30);
    // Повысили — пересчитано.
    rct.rank = CP_UNIT.su3;
    expect(fightSkill(rct).level).toBeGreaterThan(60);
    const bouncer = mk('citizen');
    bouncer.profession = 'bouncer';
    expect(fightText(bouncer)).toContain('самбо');
    const all = Array.from({ length: 400 }, () => mk('citizen'));
    const trained = all.filter((c) => fightSkill(c).school !== 'street').length;
    expect(trained / all.length).toBeGreaterThan(MARTIAL.who.trained - 0.08);
    expect(trained / all.length).toBeLessThan(MARTIAL.who.trained + 0.08);
    expect(all.some((c) => fightSkill(c).level >= 86)).toBe(true);
    const was = all.map((c) => fightText(c));
    for (const c of all) c.fight = null;
    expect(all.map((c) => fightText(c))).toEqual(was);
  });

  test('у каждой школы комбинации кончаются тяжёлым, приём и контрприём есть', () => {
    for (const s of Object.values(SCHOOLS)) {
      for (const c of s.combos) {
        expect(c[c.length - 1].heavy).toBe(true);
        expect(c.slice(0, -1).some((x) => x.heavy)).toBe(false);
      }
      expect(s.counter.heavy).toBe(true);
      // Обычная серия — без зрелищного: оно выходит приёмом. Приём есть на каждый ранг, кроме Простака.
      expect(s.combos.flat().some((x) => x.show || x.throws)).toBe(false);
      for (let r = 1; r <= LETHAL; r++) expect(s.moves.some((m) => m.rank === r)).toBe(true);
      for (const m of s.moves) expect(m.chain[m.chain.length - 1].show).toBe(true);
    }
  });

  test('без части мира martial — прежняя серия кулаков', () => {
    const sim = makeSim(12345);
    const { a, b } = pair(sim, ['karate', 90], ['street', 10]);
    sim.combat.punch(a, b.x, b.y);
    expect(a.melee.attack!.strike.name).toBe('джеб');
    expect(sim.combat.melee.evade(b, 0)).toBe(false);
  });
});

describe('школы боя: приёмы', () => {
  test('каратист бьёт ногой; комбинация кончилась — у игрока следующая другая', () => {
    const sim = arts();
    const { a, b } = pair(sim, ['karate', 60], ['street', 10], 34, true);
    const first = SCHOOLS.karate.combos[0];
    const names: string[] = [];
    for (let k = 0; k < first.length + 1; k++) {
      until(sim, () => sim.combat.melee.ready(a) && !sim.combat.melee.lying(b));
      b.health = b.maxHealth;
      b.x = b.prevX = a.x + 30;
      b.y = b.prevY = a.y;
      sim.entities.rebuildHash();
      sim.combat.punch(a, b.x, b.y);
      names.push(a.melee.attack!.strike.name);
      until(sim, () => a.melee.attack!.done);
    }
    expect(names).toEqual([...first.map((s) => s.name), SCHOOLS.karate.combos[1][0].name]);
  });

  test('уклон: удар мимо, бьющий провалился, следом — контрприём', () => {
    const sim = arts();
    const { a, b } = pair(sim, ['boxing', 60], ['karate', 80]);
    sim.combat.punch(a, b.x, b.y);
    expect(sim.combat.melee.evade(b, 0)).toBe(true);
    until(sim, () => a.melee.attack!.done);
    expect(b.health).toBe(b.maxHealth);
    expect(sim.combat.melee.stats.evades).toBe(1);
    expect(sim.combat.melee.nextStrike(b, 'fists')).toBe(SCHOOLS.karate.counter);
    until(sim, () => sim.combat.melee.ready(b));
    sim.combat.punch(b, a.x, a.y);
    expect(b.melee.attack!.counter).toBe(true);
    until(sim, () => b.melee.attack!.done);
    expect(a.health).toBeLessThan(a.maxHealth);
    expect(sim.combat.melee.stats.counters).toBe(1);
  });

  test('присел под удар в голову — мимо; подсечку так не обмануть', () => {
    const sim = arts();
    const { a, b } = pair(sim, ['karate', 60], ['street', 0]);
    const high = SCHOOLS.karate.counter;
    expect(high.aim).toBe('high');
    b.crouch = true;
    sim.combat.melee.start(a, b.x, b.y, 'fists', high);
    until(sim, () => a.melee.attack!.done);
    expect(b.health).toBe(b.maxHealth);
    const low = SCHOOLS.sambo.combos[1][1];
    until(sim, () => sim.combat.melee.ready(a));
    b.crouch = true;
    sim.combat.melee.start(a, b.x, b.y, 'fists', low);
    until(sim, () => a.melee.attack!.done);
    expect(b.health).toBeLessThan(b.maxHealth);
    expect(b.limpUntil).toBeGreaterThan(sim.combat.now);
  });

  test('сбит с ног: лежит, кулаком не достать, сам не бьёт — и встаёт; это не нокаут', () => {
    const sim = arts();
    const { a, b } = pair(sim, ['sambo', 60], ['street', 0]);
    expect(sim.combat.melee.knockdown(b, a, 0, 60)).toBe(true);
    expect(sim.combat.melee.lying(b)).toBe(true);
    expect(sim.combat.knockedOut(b)).toBe(false);
    sim.step();
    expect(b.speedMul).toBe(0);
    expect(sim.combat.punch(a, b.x, b.y)).toBeNull();
    expect(sim.combat.punch(b, a.x, a.y)).toBeNull();
    expect(b.melee.attack).toBeNull();
    run(sim, MARTIAL.fell.time[1] + MARTIAL.fell.rise + 0.1);
    expect(sim.combat.melee.lying(b)).toBe(false);
    sim.step();
    expect(b.speedMul).toBeGreaterThan(0);
    // Только встал — сразу снова не свалить.
    expect(sim.combat.melee.knockdown(b, a, 0, 60)).toBe(false);
  });

  test('бросок: летит над землёй, падает за спину, бросающий на месте; насмерть не разобьётся', () => {
    const sim = arts();
    const { a, b } = pair(sim, ['sambo', 90], ['street', 0], 24);
    b.health = FISTS.floor + 2;
    b.melee.stagger = sim.combat.now + 0.5;
    const at = { x: a.x, y: a.y };
    for (let k = 0; k < 12 && !b.melee.flight; k++) {
      until(sim, () => sim.combat.melee.ready(a));
      b.x = b.prevX = a.x + 24;
      b.y = b.prevY = a.y;
      b.melee.stagger = sim.combat.now + 0.5;
      sim.entities.rebuildHash();
      sim.combat.melee.start(a, b.x, b.y, 'fists', SCHOOLS.sambo.counter);
      until(sim, () => a.melee.attack!.done);
    }
    expect(sim.combat.melee.stats.throws).toBe(1);
    const f = b.melee.flight!;
    expect(sim.combat.melee.lying(b)).toBe(true);
    until(sim, () => !b.melee.flight);
    expect(Math.hypot(b.x - f.x1, b.y - f.y1)).toBeLessThan(6);
    expect(Math.hypot(a.x - at.x, a.y - at.y)).toBeLessThan(40);
    expect(b.alive).toBe(true);
    expect(b.health).toBeGreaterThanOrEqual(FISTS.floor - 0.01);
    expect(sim.combat.knockedOut(b)).toBe(true);
  });

  test('бросок у стены: в стену не попадает', () => {
    const sim = arts();
    const ts = sim.map.tileSize;
    const wall = sim.map.pois.find((p) => p.type !== 'plaza_center')!;
    const n = sim.nav.nearestWalkable(wall.x * ts, wall.y * ts, 12);
    const { a, b } = pair(sim, ['sambo', 97], ['street', 0], 22);
    a.x = a.prevX = sim.nav.worldX(n);
    a.y = a.prevY = sim.nav.worldY(n);
    for (let k = 0; k < 16; k++) {
      until(sim, () => sim.combat.melee.ready(a) && !sim.combat.melee.lying(b));
      const w = (k / 16) * Math.PI * 2;
      const x = a.x + Math.cos(w) * 22;
      const y = a.y + Math.sin(w) * 22;
      if (circleHitsSolid(sim.map, x, y, b.bodyRadius)) continue;
      b.x = b.prevX = x;
      b.y = b.prevY = y;
      b.health = b.maxHealth;
      b.melee.footing = 0;
      sim.entities.rebuildHash();
      sim.combat.melee.start(a, b.x, b.y, 'fists', SCHOOLS.sambo.counter);
      until(sim, () => a.melee.attack!.done && !b.melee.flight);
      expect(circleHitsSolid(sim.map, b.x, b.y, 3)).toBe(false);
    }
  });
});

describe('ранги и приёмы', () => {
  test('Смертоносных — единицы: авторитеты банд и редкие горожане; служба выше «Уверенный++» не поднимает', () => {
    const sim = arts();
    const mk = (f: 'cp' | 'ota' | 'citizen', rank = 0): Character => createCharacter(sim.entities, sim.ctx.rng, f, 100, 100, false, rank);
    const all = Array.from({ length: 2000 }, () => mk('citizen'));
    const n = all.filter((c) => fightRank(c) === LETHAL).length;
    expect(n).toBeGreaterThan(3);
    expect(n).toBeLessThan(40);
    const boss = mk('citizen');
    boss.profession = 'gang_boss';
    expect(FIGHT_RANKS[fightRank(boss)].name).toBe('Смертоносный');
    for (let k = 0; k < 60; k++) expect(fightRank(mk('ota'))).toBeLessThan(LETHAL);
    expect(fightText(boss)).toContain('Смертоносный');
  });

  test('опыт: растёт от драк, у сильного учишься быстрее, груша не учит; NPC до Смертоносного не дорастёт, игрок — дорастёт', () => {
    const sim = arts();
    const grown = (level: number, foe: number, fights = true): number => {
      const { a, b } = pair(sim, ['boxing', level], ['karate', foe], 26, true);
      if (fights) sim.combat.punch(b, a.x, a.y);
      const was = fightSkill(a).level;
      learn(a, b, 'heavy', sim.combat.now);
      return fightSkill(a).level - was;
    };
    expect(grown(30, 60)).toBeGreaterThan(grown(30, 30) * 1.5);
    expect(grown(60, 10)).toBeLessThan(grown(60, 60) * 0.2);
    expect(grown(30, 30, false)).toBeLessThan(grown(30, 30) * 0.2);
    // Чем выше, тем медленнее.
    const { a, b } = pair(sim, ['boxing', 12], ['karate', 88], 26, true);
    const npc = pair(sim, ['boxing', 12], ['karate', 88]).a;
    const ups: number[] = [];
    for (let k = 0; k < 6000; k++) {
      const r = learn(a, b, 'beaten', 0);
      if (r > 0) ups.push(r);
      learn(npc, b, 'beaten', 0);
    }
    expect(ups).toEqual([1, 2, 3, 4, 5]);
    expect(fightSkill(npc).level).toBe(MARTIAL.learn.cap);
    // Повысили или сменил службу — набранное при нём.
    const { grown: g } = a.training;
    a.profession = 'loader';
    expect(fightSkill(a).level).toBeGreaterThan(90);
    expect(a.training.grown).toBe(g);
  });

  test('Простак машет как умеет; приёмы — по рангу, у того, кто выше, — чаще', () => {
    const sim = arts();
    const { a, b } = pair(sim, ['karate', 10], ['street', 10]);
    expect(sim.combat.melee.combosOf(a, 'fists')).toBe(ROOKIE);
    expect(edge(a, b)).toBe(0);
    b.fight!.level = 2;
    expect(edge(a, b)).toBeGreaterThan(0);
    a.fight!.level = 95;
    expect(edge(a, b)).toBe(MARTIAL.move.edge.max);
    expect(edge(b, a)).toBe(0);
    const names = (level: number): Set<string> => {
      a.fight!.level = level;
      return new Set(Array.from({ length: 300 }, () => pickMove(sim.ctx.rng, a, b, 'fists', null)!.name));
    };
    expect(names(25)).toEqual(new Set(['йоко-гири']));
    expect(names(45).has('бросок через бедро')).toBe(true);
    expect(names(45).has('ураган')).toBe(false);
    expect(names(95).size).toBe(SCHOOLS.karate.moves.length + COMMON_MOVES.length);
  });

  test('клавиша: загорается над соперником в драке, нажал — приём проходит целиком, блок не спасает; без нажатия гаснет', () => {
    const sim = arts();
    const { a, b } = pair(sim, ['sambo', 80], ['street', 20], 28, true);
    const { melee } = sim.combat;
    const O = melee.openings;
    melee.foes = () => true;
    const wait = (secs: number): void => {
      for (let t = 0; t < secs * 60 && !O.now; t++) {
        O.update(a, 1 / 60);
        sim.step();
      }
    };
    wait(20);
    expect(O.now!.foe).toBe(b);
    const q = O.now!;
    for (let t = 0; t < 120 && O.now === q; t++) {
      O.update(a, 1 / 60);
      sim.step();
    }
    expect(O.now).not.toBe(q);
    expect(b.health).toBe(b.maxHealth);
    wait(20);
    melee.guard(b, true);
    const { tech } = O.now!;
    expect(O.press(a)).toBe(true);
    until(sim, () => !a.melee.move && !b.melee.flight, 5);
    expect(b.health).toBeLessThan(b.maxHealth);
    expect(melee.stats.movesDone).toBe(1);
    expect(a.melee.lastMove).toBe(tech);
    expect(a.training.grown).toBeGreaterThan(0);
  });

  test('NPC проводит приём сам, но от первого удара можно уйти — тогда серия срывается', () => {
    const sim = arts();
    const { a, b } = pair(sim, ['boxing', 90], ['karate', 80]);
    const { melee } = sim.combat;
    const flurry = SCHOOLS.boxing.moves[4];
    expect(melee.perform(a, b, flurry)).toBe(true);
    expect(melee.evade(b, 0)).toBe(true);
    until(sim, () => !a.melee.move);
    expect(b.health).toBe(b.maxHealth);
    expect(melee.stats.movesDone).toBe(0);
    until(sim, () => melee.ready(a) && b.melee.evade < sim.combat.now, 2);
    b.x = b.prevX = a.x + 26;
    b.y = b.prevY = a.y;
    sim.entities.rebuildHash();
    const hits = melee.stats.hits;
    expect(melee.perform(a, b, flurry)).toBe(true);
    until(sim, () => !a.melee.move, 5);
    expect(melee.stats.hits - hits).toBe(flurry.chain.length);
  });

  test('Смертоносный может убить одним ударом; остальные — никогда, а закрывшегося и он не убьёт', () => {
    const sim = arts();
    const { melee } = sim.combat;
    const slain = (level: number, foe: number, block: boolean, n: number): number => {
      let k = 0;
      for (let i = 0; i < n; i++) {
        const { a, b } = pair(sim, ['karate', level], ['street', foe]);
        if (block) melee.guard(b, true);
        melee.start(a, b.x, b.y, 'fists', block ? SCHOOLS.karate.combos[1][1] : SCHOOLS.karate.counter);
        until(sim, () => a.melee.attack!.done);
        if (!b.alive) k++;
        sim.entities.remove(a);
        sim.entities.remove(b);
        melee.clear();
      }
      return k;
    };
    expect(slain(91, 10, false, 80)).toBe(0);
    const n = slain(96, 10, false, 200);
    expect(n).toBeGreaterThan(4);
    expect(n).toBeLessThan(40);
    expect(slain(96, 95, false, 200)).toBeLessThan(n + 8);
    expect(slain(96, 10, true, 60)).toBe(0);
    expect(melee.stats.slain).toBeGreaterThanOrEqual(n);
  });

  test('опыт и школа игрока — в сохранении', () => {
    const sim = arts();
    const { a, b } = pair(sim, ['sambo', 12], ['street', 40], 26, true);
    a.fight = null;
    fightSkill(a);
    for (let k = 0; k < 60; k++) learn(a, b, 'beaten', 0);
    const was = fightSkill(a);
    const text = JSON.stringify(capturePlayer(a, 1, { faction: 'citizen', rank: 0, division: null }, a.name, { explored: new Uint8Array(4), hatches: [] }));
    const other = man(sim, 100, 100, 'street', 5, true);
    other.fight = null;
    applyToPlayer(other, parseSave(text)!);
    expect(fightSkill(other).school).toBe(was.school);
    expect(fightSkill(other).level).toBeCloseTo(was.level, 1);
  });
});

describe('школы боя: NPC', () => {
  /** Дуэль до нокаута; победитель — 0 или 1. */
  function duel(sim: Sim, s: [School, number][], secs = 70): { win: number; time: number } {
    const p = poiWorld(sim.ctx, 'plaza_center')!;
    const list = s.map(([school, level], i) => {
      const c = man(sim, p.x + (i ? 30 : -30), p.y, school, level);
      return { c, mv: new Mover(60), f: new MeleeFighter(c) };
    });
    let t = 0;
    for (; t < secs * 60 && !list.some((x) => sim.combat.knockedOut(x.c)); t++) {
      list.forEach((x, i) => {
        x.f.tick(list[1 - i].c, sim.ctx, x.mv, 60, 1 / 60);
        x.mv.update(x.c, sim.ctx, 1 / 60);
      });
      sim.step();
    }
    const win = sim.combat.knockedOut(list[1].c) ? 0 : 1;
    for (const x of list) {
      expect(x.c.alive).toBe(true);
      sim.entities.remove(x.c);
    }
    sim.combat.melee.clear();
    return { win, time: t / 60 };
  }

  test('мастер побеждает новичка; равные дерутся долго — с уклонами, контрприёмами и падениями', { timeout: 60_000 }, () => {
    const sim = arts();
    let wins = 0;
    for (let k = 0; k < 6; k++) wins += duel(sim, [['karate', 90], ['street', 15]]).win === 0 ? 1 : 0;
    expect(wins).toBeGreaterThanOrEqual(5);
    let time = 0;
    for (let k = 0; k < 6; k++) time += duel(sim, [['sambo', 65], ['boxing', 65]]).time / 6;
    expect(time).toBeGreaterThan(9);
    expect(time).toBeLessThan(55);
    const st = sim.combat.melee.stats;
    expect(st.evades).toBeGreaterThan(3);
    expect(st.counters).toBeGreaterThan(3);
    expect(st.falls).toBeGreaterThan(5);
    expect(st.throws).toBeGreaterThan(3);
  });

  test('уличная драка: зеваки встают кругом и не лезут под удар; драка кончается, все живы', { timeout: 60_000 }, () => {
    const sim = arts();
    sim.war.command.paused = true;
    spawnPopulation(sim.ctx, 30);
    for (const c of sim.entities.list) if (c.faction === 'cp') c.brain = null;
    const p = poiWorld(sim.ctx, 'plaza_center')!;
    const cits = sim.entities.list.filter((c) => c.faction === 'citizen' && c.gang < 0 && c.brain instanceof CitizenBrain && c.loyalty < 60).slice(0, 8);
    cits.forEach((c, i) => {
      c.x = c.prevX = p.x + (i < 2 ? i * 30 : Math.cos(i) * 130);
      c.y = c.prevY = p.y + (i < 2 ? 0 : Math.sin(i) * 130);
      c.law.lastCheck = sim.law.now;
      (c.brain as CitizenBrain).fsm.change('idle');
      (c.brain as CitizenBrain).idleLeft = 60;
    });
    sim.entities.rebuildHash();
    const [a, b, ...crowd] = cits;
    expect(sim.ctx.brawls.start(a, b)).toBe(true);
    let ring = 0;
    for (let t = 0; t < 60 * 60 && sim.ctx.brawls.fighting(a); t++) {
      sim.step();
      if (t === 240) ring = crowd.filter((c) => (c.brain as CitizenBrain).ring).length;
    }
    expect(ring).toBeGreaterThan(1);
    expect(sim.ctx.brawls.fighting(a)).toBe(false);
    for (const c of cits) expect(c.alive).toBe(true);
  });
});
