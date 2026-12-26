import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { spawnRole } from '../src/systems/Roster';
import { HQ } from '../src/config/headquarters';
import { CP_UNIT, cpUnit } from '../src/config/factions';
import type { Character } from '../src/entities/Character';
import type { CpBrain } from '../src/ai/brains/CpBrain';

/** Игрок — офицер или инспектор: красный участок поручают ему (systems/PlayerOfficer.ts). */

type Sim = ReturnType<typeof makeSim>;
type P = { x: number; y: number };

function run(sim: Sim, seconds: number, until?: () => boolean): number {
  for (let t = 0; t < seconds * 60; t++) {
    sim.step();
    if (until?.()) return t / 60;
  }
  return seconds;
}
function town(rank: number): { sim: Sim; at: P; far: P; you: Character } {
  const sim = makeSim(12347, { search: true, features: { sectors: true, hq: true } });
  sim.war.command.paused = true;
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  const g = sim.ctx.sectors.grid;
  const home = (s: number): boolean => sim.map.zones[sim.nav.zone[g.center[s]]]?.kind === 'residential';
  const pos = (s: number): P => ({ x: sim.nav.worldX(g.center[s]), y: sim.nav.worldY(g.center[s]) });
  const a = [...Array(g.count).keys()].find((s) => home(s) && g.near[s].length > 2 && g.near[s].some(home))!;
  const at = pos(a);
  const far = pos(g.near[a].find(home)!);
  const you = createCharacter(sim.entities, sim.ctx.rng, 'cp', far.x, far.y, true, rank);
  sim.ctx.player = you;
  you.law.phase = 'none';
  return { sim, at, far, you };
}
const unit = (sim: Sim, rank: number, p: P): Character => {
  const n = sim.nav.nearestWalkable(p.x, p.y, 6);
  return spawnRole(sim.ctx, { kind: rank === CP_UNIT.ofc ? 'officer' : 'patrol', faction: 'cp', profession: null, division: cpUnit(rank).group, rank, kit: cpUnit(rank).kit }, { x: sim.nav.worldX(n), y: sim.nav.worldY(n) })!;
};
const citizen = (sim: Sim, p: P): Character => createCharacter(sim.entities, sim.ctx.rng, 'citizen', p.x, p.y, false);
/** Участок краснеет без преступника: трое налётчиков убиты нарядом. */
function brawl(sim: Sim, at: P, by: Character): void {
  for (let i = 0; i < 3; i++) sim.combat.kill(citizen(sim, { x: at.x + i * 6, y: at.y }), by);
  run(sim, 1.2);
}
/** Два тела одним стволом, убийца — далеко и безоружен. */
function series(sim: Sim, at: P): Character {
  const k = citizen(sim, at);
  k.inventory.add('usp', 1);
  k.weapon = 'usp';
  k.brain = null;
  for (let i = 0; i < 2; i++) {
    const v = citizen(sim, { x: at.x + i * 14, y: at.y });
    sim.combat.kill(v, k);
    sim.ctx.hq.body(sim.combat.corpses.find((c) => c.pid === v.pid)!);
  }
  k.weapon = null;
  run(sim, 1.2);
  return k;
}
const go = (c: Character, p: P): void => {
  c.x = c.prevX = p.x;
  c.y = c.prevY = p.y;
};

describe('игрок — старший на красном участке', () => {
  test.each(['ofc', 'insp'] as const)('%s: участок поручают игроку, наряд докладывает, «закрыть» гасит цвет и даёт заслугу', { timeout: 60_000 }, (id) => {
    const { sim, at, you } = town(CP_UNIT[id]);
    const R = sim.ctx.hq.reviews;
    unit(sim, CP_UNIT.ofc, at);
    const u = unit(sim, CP_UNIT.pcu3, { x: at.x + 60, y: at.y });
    brawl(sim, at, u);
    const r = R.mine.review!;
    expect(r.officer).toBe(you);
    expect(R.mine.view!.choices.map((c) => c.n)).toEqual([3]);
    expect(R.mine.mark).toMatchObject({ x: r.at.x, y: r.at.y });
    run(sim, HQ.review.quiet);
    go(you, r.at);
    run(sim, 40, () => r.phase === 'think');
    expect(r.phase).toBe('think');
    expect(r.notes.length).toBeGreaterThan(0);
    const before = you.merit;
    R.mine.choose(1);
    sim.step();
    expect(R.mine.review).toBeNull();
    expect(sim.ctx.sectors.levelOf(sim.ctx.sectors.sectorAt(at.x, at.y))).toBe(0);
    expect(you.merit).toBe(before + HQ.player.merit.close);
  });

  test('патрульному, далёкому и разыскиваемому игроку не поручают — едет офицер', { timeout: 60_000 }, () => {
    const { sim, at, you } = town(CP_UNIT.pcu3);
    const o = unit(sim, CP_UNIT.ofc, at);
    brawl(sim, at, unit(sim, CP_UNIT.pcu3, { x: at.x + 60, y: at.y }));
    expect(sim.ctx.hq.reviews.list[0].officer).toBe(o);
    const M = sim.ctx.hq.reviews.mine;
    expect(M.fits(you)).toBe(false);
    you.rank = CP_UNIT.ofc;
    expect(M.fits(you)).toBe(true);
    expect(M.candidate({ x: you.x + HQ.player.seek + 10, y: you.y })).toBeNull();
    you.law.phase = 'fleeing';
    expect(M.fits(you)).toBe(false);
  });

  test('отказался — едет другой, игроку какое-то время не поручают', { timeout: 60_000 }, () => {
    const { sim, at, you } = town(CP_UNIT.ofc);
    const M = sim.ctx.hq.reviews.mine;
    const o = unit(sim, CP_UNIT.ofc, at);
    brawl(sim, at, unit(sim, CP_UNIT.pcu3, { x: at.x + 60, y: at.y }));
    expect(M.review!.officer).toBe(you);
    M.choose(3);
    run(sim, 2.5);
    expect(sim.ctx.hq.reviews.list[0].officer).toBe(o);
    expect((o.brain as CpBrain).fsm.current).toBe('review');
    expect(M.candidate(at)).toBeNull();
  });

  test('ушёл с участка — старшим становится другой', { timeout: 60_000 }, () => {
    const { sim, at, far, you } = town(CP_UNIT.ofc);
    const M = sim.ctx.hq.reviews.mine;
    unit(sim, CP_UNIT.ofc, far);
    brawl(sim, at, unit(sim, CP_UNIT.pcu3, { x: at.x + 60, y: at.y }));
    run(sim, HQ.review.quiet);
    go(you, M.review!.at);
    run(sim, 3);
    expect(M.review!.phase).not.toBe('go');
    go(you, { x: at.x + HQ.player.leave + 400, y: at.y });
    for (let t = 0; t < (HQ.player.away + 3) * 60 && M.review; t++) sim.step();
    expect(M.review).toBeNull();
    expect(M.stats.passed).toBe(1);
  });

  test('«искать» закрывает район и держит красный; убийцу взяли — игрок был прав, осталось закрыть', { timeout: 90_000 }, () => {
    const { sim, at, you } = town(CP_UNIT.ofc);
    const M = sim.ctx.hq.reviews.mine;
    unit(sim, CP_UNIT.pcu3, { x: at.x + 60, y: at.y });
    const k = series(sim, at);
    const a = sim.ctx.hq.affairs[0];
    const r = M.review!;
    expect(r.affair).toBe(a);
    run(sim, HQ.review.quiet);
    go(you, r.at);
    run(sim, 40, () => r.phase === 'think');
    expect(M.view!.choices.map((c) => c.n)).toEqual([1, 2, 3]);
    M.choose(2);
    expect(r.phase).toBe('hold');
    expect(a.stage).toBe('lock');
    run(sim, 2);
    expect(sim.ctx.sectors.levelOf([...r.sectors][0])).toBeGreaterThanOrEqual(HQ.review.from);
    const before = you.merit;
    sim.combat.kill(k, you);
    run(sim, 4);
    expect(M.stats.caught).toBe(1);
    expect(you.merit).toBeGreaterThanOrEqual(before + HQ.player.merit.caught);
    if (M.review) {
      expect(M.view!.choices.map((c) => c.n)).toEqual([1]);
      M.choose(1);
    }
    expect(M.review).toBeNull();
  });

  test('закрыл, а убийца объявился там же — выговор; тихо — заслуга', { timeout: 90_000 }, () => {
    for (const again of [true, false]) {
      const { sim, at, you } = town(CP_UNIT.ofc);
      const M = sim.ctx.hq.reviews.mine;
      you.merit = 10;
      series(sim, at);
      const a = sim.ctx.hq.affairs[0];
      const r = M.review!;
      run(sim, HQ.review.quiet);
      go(you, r.at);
      run(sim, 40, () => r.phase === 'think');
      M.choose(3);
      expect(M.review).toBeNull();
      expect(a.posts.length).toBe(0);
      const t0 = sim.ctx.law.now;
      if (again) {
        a.trail.how = 'seen';
        a.trail.t = t0 + 5;
        a.trail.x = r.at.x;
        a.trail.y = r.at.y;
      } else {
        // Проверка не раньше срока: время решения — в прошлом.
        (M as unknown as { rulings: { at: number }[] }).rulings[0].at -= HQ.player.truth + 5;
        a.trail.how = 'crime';
      }
      M.judge();
      expect(M.stats[again ? 'wrong' : 'right']).toBe(1);
      expect(you.merit).toBe(10 + HQ.player.merit[again ? 'wrong' : 'right']);
    }
  });
});
