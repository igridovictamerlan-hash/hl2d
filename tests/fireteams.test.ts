import { describe, expect, test } from 'vitest';
import { combatLab } from './combatLab';
import { makeSim } from './simHarness';
import { spawnPopulation } from '../src/systems/Population';
import { Mover } from '../src/ai/Mover';
import { faceMovement } from '../src/ai/facing';
import { CHARACTER } from '../src/config/entities';
import { FIRETEAMS } from '../src/config/fireteams';
import { cpUnit } from '../src/config/factions';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { lineOfSight } from '../src/world/visibility';
import { T } from '../src/world/tiles';
import type { Contact } from '../src/systems/Odds';
import type { Brain } from '../src/ai/Brain';
import type { AiContext } from '../src/ai/AiContext';
import type { Character } from '../src/entities/Character';

/** Только идёт в колонне. */
class FileBrain implements Brain {
  readonly mover = new Mover(CHARACTER.walkSpeed);
  readonly stateName = 'колонна';
  update(self: Character, ctx: AiContext, dt: number): void {
    if (!ctx.fireteams.walk(self, this.mover, dt)) this.mover.stop();
    this.mover.update(self, ctx, dt);
    faceMovement(self, ctx, dt);
  }
}

/** Улица в пять тайлов между кварталами: слева направо и за углом — вверх. Четверо слева, цель — в конце, за углом. */
function street() {
  const w = combatLab({ careful: true, fireteams: true, playerlike: true }, true, 12346);
  w.tile(-10, -12, 10, 3, T.WALL);
  w.tile(16, -15, 30, 3, T.WALL);
  w.tile(-30, 9, 30, 15, T.WALL);
  const team = [0, 1, 2, 3].map((k) => {
    const c = w.put('cp', (-17 - k) * w.ts, 7 * w.ts, 'mp7');
    c.brain = new FileBrain();
    return c;
  });
  const goal = { x: w.x0 + 13 * w.ts, y: w.y0 - 12 * w.ts };
  return { ...w, team, goal, key: {} };
}

const known = (w: { sim: { ctx: AiContext } }) => w.sim.ctx.odds.contacts(0) as Map<Character, Contact>;

describe('звенья колонной', () => {
  test('врага нет: идут друг за другом, никто не отстаёт и не обгоняет, доходят все', () => {
    const w = street();
    const ft = w.sim.ctx.fireteams;
    const m = ft.march(w.key, w.team, w.goal, { short: 30 })!;
    expect(m).toBeTruthy();
    const gaps: number[] = [];
    const t = w.step(60 * 40, (i) => {
      if (m.phase === 'file' && i % 15 === 0) {
        const s = m.members.map((c) => m.files.get(c)!);
        for (let k = 1; k < s.length; k++) if (!s[k].off && !s[k - 1].off) gaps.push(s[k - 1].s - s[k].s);
      }
      return m.phase === 'done' || m.phase === 'failed';
    });
    gaps.sort((a, b) => a - b);
    console.log(`дошли за ${(t / 60).toFixed(1)} с, между бойцами ${gaps[gaps.length >> 2] | 0}–${gaps[(gaps.length * 3) >> 2] | 0} px (замеров ${gaps.length})`);
    expect(m.phase).toBe('done');
    expect(ft.stats.arrived).toBe(1);
    expect(gaps[gaps.length >> 1]).toBeGreaterThan(FIRETEAMS.march.gap * 0.5);
    expect(gaps[gaps.length >> 1]).toBeLessThan(FIRETEAMS.march.gap * 2);
    for (const c of m.members) expect(Math.hypot(c.x - w.goal.x, c.y - w.goal.y)).toBeLessThan(FIRETEAMS.march.gap * 6);
  });

  test('за углом враг: встают у угла, осматриваются, переходят половинами под прикрытием', () => {
    const w = street();
    const ft = w.sim.ctx.fireteams;
    const foe = w.put('rebel', 14 * w.ts, -9 * w.ts, 'ak74');
    const m = ft.march(w.key, w.team, w.goal, { short: 30 })!;
    const seen = new Set<string>();
    let hidden = 0;
    let stack = 0;
    let moved = 0;
    let crossing = 0;
    w.step(60 * 60, () => {
      known(w).set(foe, { x: foe.x, y: foe.y, t: w.combat.now });
      seen.add(m.phase);
      const inSight = (c: Character) => lineOfSight(w.sim.map, foe.x, foe.y, c.x, c.y);
      if (m.phase === 'stack' || m.phase === 'peek') {
        stack++;
        if (m.members.filter(inSight).length <= 1) hidden++;
      }
      if (m.phase === 'cross' && m.members.slice(0, m.half).some((c) => c.moveSpeed > 60)) {
        crossing++;
        // Пока первые бегут, прикрывающий стоит у края и держит улицу.
        if (m.members[m.half].moveSpeed < 12) moved++;
      }
      return m.phase === 'done' || m.phase === 'failed';
    });
    console.log(`фазы ${[...seen].join(' → ')}; у угла скрыты ${Math.round((hidden / Math.max(1, stack)) * 100)} % времени, переходят, пока другие стоят, ${Math.round((moved / Math.max(1, crossing)) * 100)} %`);
    expect(m.careful).toBe(true);
    for (const p of ['file', 'stack', 'peek', 'cross']) expect([...seen]).toContain(p);
    expect(ft.stats.corners).toBeGreaterThan(0);
    expect(hidden / Math.max(1, stack)).toBeGreaterThan(0.9);
    expect(moved / Math.max(1, crossing)).toBeGreaterThan(0.6);
    expect(m.phase).toBe('done');
  });

  test('обстреляли — колонна замирает, а отходящая идёт дальше', () => {
    const shift: number[] = [];
    for (const through of [false, true]) {
      const w = street();
      const m = w.sim.ctx.fireteams.march(w.key, w.team, w.goal, { short: 30, through })!;
      w.step(60 * 20, () => m.phase === 'file' && m.members.every((c) => !m.files.get(c)!.off) && m.files.get(m.members[0])!.s > 120);
      expect(m.phase).toBe('file');
      m.members[1].lastHurt = w.combat.now;
      w.step(45);
      const at = m.members.map((c) => ({ x: c.x, y: c.y }));
      w.step(60);
      shift.push(Math.max(...m.members.map((c, k) => Math.hypot(c.x - at[k].x, c.y - at[k].y))));
    }
    console.log(`после выстрела сдвинулись: в бою ${shift[0].toFixed(0)} px, отходя ${shift[1].toFixed(0)} px`);
    expect(shift[0]).toBeLessThan(12);
    expect(shift[1]).toBeGreaterThan(40);
  });

  test('цель сместилась на ходу — колонна не собирается заново, порядок прежний', () => {
    const w = street();
    const ft = w.sim.ctx.fireteams;
    const m = ft.march(w.key, w.team, w.goal, { short: 30 })!;
    w.step(60 * 20, () => m.phase === 'file' && m.files.get(m.members[0])!.s > 200);
    const order = [...m.members];
    const n = ft.march(w.key, w.team, { x: w.goal.x, y: w.goal.y + 110 }, { short: 30 })!;
    expect(n).not.toBe(m);
    const phases = new Set<string>();
    w.step(60 * 40, () => {
      phases.add(n.phase);
      return n.phase === 'done' || n.phase === 'failed';
    });
    expect(n.phase).toBe('done');
    expect([...phases]).not.toContain('gather');
    expect(n.members).toEqual(order);
  });

  test('выключено — звеньев нет, мозги ходят сами', () => {
    const w = combatLab({ fireteams: false });
    const c = w.put('cp', 0, 0, 'mp7');
    expect(w.sim.ctx.fireteams.march({}, [c], { x: c.x + 300, y: c.y })).toBeNull();
    expect(w.sim.ctx.fireteams.walk(c, new Mover(80), 1 / 60)).toBe(false);
  });
});

describe('красный код: спецназ и Легион впереди, патрульные в тылу', () => {
  test('ударные звенья — из спецназа и Легиона, уличные звенья патрульных — второй линией за ними', () => {
    const sim = makeSim(12346, { features: { chaos: true, careful: true, fireteams: true, teamwork: true, aiCombat: true, playerlike: true } });
    spawnPopulation(sim.ctx, 20);
    for (let i = 0; i < 20 * 60; i++) sim.step();
    const cmd = sim.war.command;
    const fi = cmd.target;
    const f = sim.war.fronts[fi];
    f.retakeAt = Infinity;
    // Прорвались — гарнизон во дворах уже выбит (двор держит тот, кто в нём стоит).
    for (const c of [...sim.entities.list]) if ((c.faction === 'cp' || c.faction === 'ota') && sim.war.frontAt(c.x, c.y) === f) sim.combat.damage(c, 99999, null, null, true);
    sim.war.breach(f);
    cmd.launchOffensive(fi);
    const V = sim.ctx.vanguard;
    let squads = 0;
    let elite = 0;
    let men = 0;
    let size = 0;
    let rear = 0;
    let teams = 0;
    let patrolAhead = 0;
    let patrols = 0;
    for (let s = 0; s < 80; s++) {
      for (let k = 0; k < 60; k++) sim.step();
      if (!sim.war.redChaos) continue;
      for (const q of V.squads) {
        squads++;
        size = Math.max(size, q.members.length);
        for (const c of q.members) {
          men++;
          if (c.faction === 'ota' || cpUnit(c.rank).id === 'su3' || (c.brain instanceof CpBrain && c.brain.duty === 'swat')) elite++;
        }
      }
      if (!V.leads) continue;
      const foes = [...sim.ctx.odds.contacts(0).keys()].filter((o) => o.fit);
      for (const t of sim.war.streets.teams) {
        if (!t.aim) continue;
        teams++;
        if (t.rear) rear++;
      }
      for (const c of sim.entities.list) {
        if (!c.fit || !(c.brain instanceof CpBrain) || cpUnit(c.rank).group !== 'pcu' || !sim.war.streets.has(c) || !foes.length) continue;
        patrols++;
        if (Math.min(...foes.map((o) => Math.hypot(o.x - c.x, o.y - c.y))) < 200) patrolAhead++;
      }
    }
    console.log(`ударных звеньев (замеров) ${squads}, до ${size} чел., свои по роду ${elite}/${men}; уличных в тылу ${rear}/${teams}; патрульный ближе 200 px к врагу ${patrolAhead}/${patrols}`);
    expect(squads).toBeGreaterThan(20);
    expect(elite).toBe(men);
    expect(size).toBeLessThanOrEqual(FIRETEAMS.squad.size);
    expect(teams).toBeGreaterThan(0);
    expect(rear / teams).toBeGreaterThan(0.8);
    expect(patrolAhead / Math.max(1, patrols)).toBeLessThan(0.3);
  }, 120_000);
});
