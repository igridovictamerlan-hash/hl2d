import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { spawnPopulation } from '../src/systems/Population';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { Mover } from '../src/ai/Mover';
import { SEARCH } from '../src/config/search';
import { PURSUIT } from '../src/config/pursuit';
import { lineOfSight } from '../src/world/visibility';
import { T } from '../src/world/tiles';
import type { Character } from '../src/entities/Character';
import type { Brain } from '../src/ai/Brain';
import type { Sighting } from '../src/systems/Memory';
import type { SearchOp } from '../src/systems/Search';

type Sim = ReturnType<typeof makeSim>;

function run(sim: Sim, seconds: number, until?: () => boolean, each?: () => void): number {
  for (let t = 0; t < seconds * 60; t++) {
    sim.step();
    each?.();
    if (until?.()) return t / 60;
  }
  return seconds;
}

/** Город со стражей и жителями; война и подполье не мешают. */
function city(seed = 12345): Sim {
  const sim = makeSim(seed, { pursuit: true, search: true });
  spawnPopulation(sim.ctx, 24);
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  sim.war.command.paused = true;
  return sim;
}

function frozen(): Brain {
  return { mover: new Mover(0), stateName: 'stub', update() {} };
}

/**
 * Точка на улице жилого квартала в 400–900 px от свободного патрульного (их набирает поиск); minFree — сколько
 * свободных должно быть в пределах SEARCH.cordon.seek (перекрытию нужны свои: до SEARCH.units заберёт сам поиск);
 * east — улица открыта на восток (куда «бежал» беглец из lostAt) на 5 узлов навигации, а не тупик.
 */
function streetSpot(sim: Sim, minFree = 1, east = false): { x: number; y: number } {
  const { nav, map } = sim;
  const free = sim.entities.list.filter((c) => c.brain instanceof CpBrain && c.brain.canExitPost());
  for (const a of nav.walkable) {
    const x = nav.worldX(a);
    const y = nav.worldY(a);
    const t = map.tileAt(nav.ax(a) + 1, nav.ay(a) + 1);
    if (map.zoneAtWorld(x, y)?.kind !== 'residential' || map.levelAt(x, y) !== 'city' || t === T.INTERIOR || t === T.COURTYARD) continue;
    if (!free.some((c) => Math.hypot(c.x - x, c.y - y) > 400 && Math.hypot(c.x - x, c.y - y) < 900)) continue;
    if (free.filter((c) => Math.hypot(c.x - x, c.y - y) < SEARCH.cordon.seek).length < minFree) continue;
    if (east) {
      const e = nav.ay(a) * nav.w + nav.ax(a);
      let open = true;
      for (let k = 1; k <= 5 && open; k++) open = !!nav.walk[e + k] && map.tileAt(nav.ax(e + k) + 1, nav.ay(e + k) + 1) !== T.INTERIOR;
      if (!open || !lineOfSight(map, x, y, nav.worldX(e + 5), nav.worldY(e + 5))) continue;
    }
    return { x, y };
  }
  throw new Error('нет места');
}

/** Беглец, которого «упустили» в p: шёл на восток. */
function lostAt(sim: Sim, p: { x: number; y: number }, hostile = false): { t: Character; op: SearchOp } {
  const t = createCharacter(sim.entities, sim.ctx.rng, 'citizen', p.x, p.y);
  t.brain = frozen();
  sim.law.declare(t, 'flight');
  t.hostile = hostile;
  const s: Sighting = { x: p.x, y: p.y, vx: 120, vy: 0, t: sim.ctx.law.now, by: null, heard: false };
  const op = sim.ctx.search!.openFugitive(t, s);
  expect(op).toBeTruthy();
  return { t, op: op! };
}

describe('поиск по карте вероятностей', () => {
  test('вероятнее — по ходу бегства и в пределах, куда мог дойти; дальше — почти ноль', () => {
    const sim = city();
    run(sim, 1);
    const S = sim.ctx.search!;
    // Улица открыта по ходу бегства: в тупике «впереди» нет клеток — сравнивать не с чем (точка бралась первая попавшаяся).
    const { op } = lostAt(sim, streetSpot(sim, 1, true));
    let ahead = 0;
    let behind = 0;
    let na = 0;
    let nb = 0;
    let far = 0;
    let near = 0;
    for (let i = 0; i < op.dist.length; i++) {
      if (op.anchor[i] < 0) continue;
      const w = S.weight(op, i);
      const d = op.dist[i];
      if (d > SEARCH.r0 + 400) far = Math.max(far, w);
      if (d <= SEARCH.r0) near = Math.max(near, w);
      const x = op.gx + ((i % op.gw) + 0.5) * SEARCH.cell;
      if (d > SEARCH.r0) continue;
      if (x > op.x + SEARCH.cell) {
        ahead += w;
        na++;
      } else if (x < op.x - SEARCH.cell) {
        behind += w;
        nb++;
      }
    }
    expect(near).toBeGreaterThan(0);
    expect(far).toBeLessThan(near * 0.2);
    if (na && nb) expect(ahead / na).toBeGreaterThan(behind / nb);
    // Через минуту беглец мог уйти дальше: круг вырос.
    const r0 = S.reach(op);
    run(sim, 10);
    expect(S.reach(op)).toBeGreaterThan(r0);
  });

  test('свободные патрульные ищут по клеткам и осматривают их; пойман — отбой, все к службе', { timeout: 120_000 }, () => {
    const sim = city();
    run(sim, 2);
    const S = sim.ctx.search!;
    const { t, op } = lostAt(sim, streetSpot(sim));
    expect(op.units.size).toBeGreaterThanOrEqual(1);
    const units = [...op.units];
    for (const u of units) expect((u.brain as CpBrain).fsm.current).toBe('search');
    run(sim, 20);
    let cleared = 0;
    for (let i = 0; i < op.cleared.length; i++) if (op.cleared[i] > 0) cleared++;
    expect(cleared).toBeGreaterThan(5);
    expect(S.stats.cells).toBeGreaterThan(0);
    // Взяли беглеца — поиск закрыт, поисковики вернулись к службе.
    const cp = units[0];
    sim.law.arrest(cp, t, 'wanted');
    run(sim, 1);
    expect(op.closed).toBe(true);
    expect(S.stats.caught).toBe(1);
    // Из этого поиска вышли все (рядом мог открыться другой — его поисковики там законно).
    for (const u of units) expect((u.brain as CpBrain).searchOp).not.toBe(op);
  });

  test('поисковик видит беглеца рядом и узнаёт — «Стоять!»', { timeout: 60_000 }, () => {
    const sim = city();
    run(sim, 2);
    const S = sim.ctx.search!;
    const { t, op } = lostAt(sim, streetSpot(sim));
    const u = [...op.units][0];
    // Беглец прямо перед поисковиком.
    const a = sim.nav.nearestWalkable(u.x + Math.cos(u.facing) * 40, u.y + Math.sin(u.facing) * 40, 2);
    t.x = sim.nav.worldX(a);
    t.y = sim.nav.worldY(a);
    expect(lineOfSight(sim.map, u.x, u.y, t.x, t.y)).toBe(true);
    u.facing = Math.atan2(t.y - u.y, t.x - u.x);
    // Проверка поиска — на ближайшем шаге (тик раз в SEARCH.tick: иначе патрульный мог успеть узнать беглеца сам, по
    // розыску, раньше поиска — исход зависел от фазы тика).
    (S as unknown as { tickLeft: number }).tickLeft = 0;
    run(sim, 1, () => S.stats.spotted > 0);
    expect(S.stats.spotted).toBe(1);
    expect(['ordered', 'checking', 'fleeing', 'cuffed']).toContain(t.law.phase);
  });

  test('опрос: видевший беглеца прохожий рассказывает — поиск сдвигается туда, куда он шёл', () => {
    const sim = city();
    run(sim, 2);
    const S = sim.ctx.search!;
    const { t, op } = lostAt(sim, streetSpot(sim));
    const unit = [...op.units][0];
    const who = sim.entities.list.find((c) => c.faction === 'citizen' && c.alive && c.gang < 0 && !c.profession?.match(/thief|bandit|outcast/) && c.brain instanceof CitizenBrain)!;
    expect(who).toBeTruthy();
    who.loyalty = 100;
    // Прохожий видел беглеца в другом месте: тот шёл на север.
    const P = { x: op.x + 300, y: op.y };
    sim.ctx.memory!.report(t, { x: 0, y: 0, vx: 0, vy: 0, t: 0, by: null, heard: false });
    const mem = sim.ctx.memory!;
    t.x = P.x;
    t.y = P.y;
    t.vx = 0;
    t.vy = -100;
    mem.see(who, t, sim.ctx.law.now);
    const tell = SEARCH.ask.tell;
    (SEARCH.ask as { tell: number }).tell = 1;
    try {
      (S as unknown as { answer(op: SearchOp, a: { unit: Character; who: Character; at: number }): void }).answer(op, { unit, who, at: sim.ctx.law.now });
    } finally {
      (SEARCH.ask as { tell: number }).tell = tell;
    }
    expect(S.stats.told).toBe(1);
    expect(Math.hypot(op.x - P.x, op.y - P.y)).toBeLessThan(2);
    expect(op.heading).toBeCloseTo(-Math.PI / 2, 1);
  });

  test('вооружённый — перекрытие: посты на улицах вокруг, на посту проверяют, после поиска посты сняты', { timeout: 120_000 }, () => {
    const sim = city();
    run(sim, 2);
    const S = sim.ctx.search!;
    // Свободных рядом больше, чем берёт поиск (SEARCH.units): остальные встают на посты. Раньше точка бралась первая
    // попавшаяся — свободных рядом могло не хватить и на поиск (исход зависел от того, где патрули в этот момент).
    const { op } = lostAt(sim, streetSpot(sim, SEARCH.units + 1), true);
    expect(op.cordon).toBe(true);
    expect(op.posts.length).toBeGreaterThanOrEqual(1);
    const held = op.posts.filter((p) => p.holder);
    expect(held.length).toBeGreaterThanOrEqual(1);
    for (const p of held) {
      const b = p.holder!.brain as CpBrain;
      expect(b.filterPost).toBe(true);
      expect(b.rally).toBe(p.pos);
      // Пост — на кольце: по пути от места поиска около cordon.radius.
      expect(Math.hypot(p.pos.x - op.x, p.pos.y - op.y)).toBeLessThan(SEARCH.cordon.radius + SEARCH.cordon.band + SEARCH.cell * 2);
    }
    run(sim, 8);
    const holders = op.posts.flatMap((p) => (p.holder ? [p.holder] : []));
    S.close(op, 'timeout');
    for (const h of holders) {
      const b = h.brain as CpBrain;
      expect(b.filterPost).toBe(false);
      expect(b.rally).toBeNull();
    }
  });

  test('погоня потеряна — открывается поиск от последней точки', { timeout: 60_000 }, () => {
    const sim = makeSim(12345, { pursuit: true, search: true });
    const nav = sim.nav;
    // Двое в прямой видимости на улице.
    let a = -1;
    let b = -1;
    for (let k = 0; k < 5000 && b < 0; k++) {
      const s = sim.ctx.rng.pick(nav.walkable);
      if (sim.map.zoneAtTile(nav.ax(s) + 1, nav.ay(s) + 1)?.kind !== 'residential') continue;
      const e = nav.ay(s) * nav.w + nav.ax(s) + 6;
      if (nav.walk[e] && lineOfSight(sim.map, nav.worldX(s), nav.worldY(s), nav.worldX(e), nav.worldY(e))) {
        a = s;
        b = e;
      }
    }
    const cp = createCharacter(sim.entities, sim.ctx.rng, 'cp', nav.worldX(a), nav.worldY(a));
    const brain = new CpBrain(cp, sim.ctx);
    cp.brain = brain;
    const t = createCharacter(sim.entities, sim.ctx.rng, 'citizen', nav.worldX(b), nav.worldY(b));
    t.brain = frozen();
    brain.engage(t, 'running');
    if (t.law.phase !== 'fleeing') sim.law.startFlee(t);
    brain.fsm.change('chase');
    run(sim, 0.5);
    const S0 = { x: t.x, y: t.y };
    // Исчез далеко за стенами.
    for (const k of nav.walkable) {
      const x = nav.worldX(k);
      const y = nav.worldY(k);
      const d = Math.hypot(x - S0.x, y - S0.y);
      if (d < 700 || d > 1000 || sim.map.levelAt(x, y) !== 'city' || lineOfSight(sim.map, x, y, S0.x, S0.y) || lineOfSight(sim.map, x, y, cp.x, cp.y)) continue;
      t.x = x;
      t.y = y;
      break;
    }
    run(sim, PURSUIT.searchTime + 20, () => t.law.phase !== 'fleeing');
    const op = sim.ctx.search!.of(t);
    expect(op).toBeTruthy();
    expect(Math.hypot(op!.x - S0.x, op!.y - S0.y)).toBeLessThan(80);
  });
});
