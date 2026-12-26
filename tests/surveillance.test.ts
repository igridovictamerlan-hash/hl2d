import { afterEach, describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { spawnRole } from '../src/systems/Roster';
import { CP_UNIT, cpUnit } from '../src/config/factions';
import { TailBrain } from '../src/ai/brains/TailBrain';
import { SURVEILLANCE } from '../src/config/surveillance';
import { canSeeCircle } from '../src/world/visibility';
import type { Character } from '../src/entities/Character';

type Sim = ReturnType<typeof makeSim>;

function run(sim: Sim, seconds: number, until?: () => boolean): boolean {
  for (let t = 0; t < seconds * 60; t++) {
    sim.step();
    if (until && t % 10 === 0 && until()) return true;
  }
  return false;
}

function city(): Sim {
  const sim = makeSim(12345, { surveillance: true });
  sim.insurgency.populate();
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  sim.war.command.paused = true;
  return sim;
}

/** Стоит на месте (мозг ничего не делает); look — смотрит на него. */
function still(c: Character, look: () => Character | null = () => null): void {
  const b = c.brain as unknown as { update(): void; retreat?: unknown };
  b.update = () => {
    c.wantX = c.wantY = 0;
    const l = look();
    if (l) c.facing = Math.atan2(l.y - c.y, l.x - c.x);
  };
}

/** Улица в городе: точка a и b в 60 px, далеко (> 700) от ВС. */
function street(sim: Sim): { a: { x: number; y: number }; b: { x: number; y: number } } {
  const auth = sim.entities.list.filter((c) => c.faction === 'cp' || c.faction === 'ota');
  for (let i = 0; i < sim.nav.walkable.length; i += 29) {
    const k = sim.nav.walkable[i];
    const x = sim.nav.worldX(k);
    const y = sim.nav.worldY(k);
    if (sim.map.levelAt(x, y) !== 'city' || !sim.war.outdoors({ x, y } as Character)) continue;
    if (auth.some((c) => Math.hypot(c.x - x, c.y - y) < 700)) continue;
    const k2 = sim.nav.nearestWalkable(x + 60, y, 1);
    if (k2 < 0) continue;
    const b = { x: sim.nav.worldX(k2), y: sim.nav.worldY(k2) };
    if (!canSeeCircle(sim.map, x, y, b.x, b.y, 12)) continue;
    return { a: { x, y }, b };
  }
  throw new Error('нет улицы');
}

/** Опер в штатском (SU.01) у точки. */
function operative(sim: Sim, x: number, y: number): Character {
  const k = sim.nav.nearestWalkable(x, y, 4);
  const rank = CP_UNIT.su1;
  return spawnRole(sim.ctx, { kind: 'squad', faction: 'cp', profession: null, division: cpUnit(rank).group, rank, kit: cpUnit(rank).kit, squad: 60, lead: true }, { x: sim.nav.worldX(k), y: sim.nav.worldY(k) })!;
}

const saved = { contact: { ...SURVEILLANCE.contact }, burn: { ...SURVEILLANCE.burn } };
afterEach(() => {
  Object.assign(SURVEILLANCE.contact, saved.contact);
  Object.assign(SURVEILLANCE.burn, saved.burn);
});

describe('наружка и ячейки', () => {
  test('ячейки: не больше трёх, у каждого свои', () => {
    const sim = city();
    const I = sim.insurgency;
    const all = [...I.garrison, ...I.agents];
    expect(all.length).toBeGreaterThanOrEqual(4);
    const size = new Map<number, number>();
    for (const c of all) size.set(I.cellOf(c), (size.get(I.cellOf(c)) ?? 0) + 1);
    for (const n of size.values()) expect(n).toBeLessThanOrEqual(SURVEILLANCE.cell);
    for (const c of all) expect(I.cellmates(c).every((o) => I.cellOf(o) === I.cellOf(c))).toBe(true);
  });

  test('выдан — не берут, а ведут: в городе за ним опер в штатском; встретился со связью — берут обоих', { timeout: 120_000 }, () => {
    const sim = city();
    const S = sim.ctx.surveillance!;
    const I = sim.insurgency;
    const [p, mate] = I.garrison;
    const { a, b } = street(sim);
    expect(S.open(p, 'тест')).toBe(true);
    expect(p.law.wanted).toBe(false);
    // Вышел в город.
    p.x = a.x;
    p.y = a.y;
    still(p);
    const op = operative(sim, a.x + 400, a.y);
    run(sim, 2);
    expect(op.brain instanceof TailBrain).toBe(true);
    // Хвост держится на расстоянии.
    run(sim, 20);
    const d = Math.hypot(op.x - p.x, op.y - p.y);
    expect(d).toBeLessThan(SURVEILLANCE.tail.max * 1.6);
    expect(d).toBeGreaterThan(SURVEILLANCE.tail.min * 0.6);
    // Связь подошла.
    mate.x = b.x;
    mate.y = b.y;
    still(mate);
    const done = run(sim, 20, () => S.stats.takes > 0);
    if (process.env.DBG) console.log(JSON.stringify(S.stats), S.watches.map((w) => `${w.phase} lost=${w.lostT} n=${w.noticed.toFixed(1)} ct=${[...w.contactT.values()]}`), Math.hypot(mate.x - p.x, mate.y - p.y), Math.hypot(op.x - p.x, op.y - p.y), Math.hypot(op.x - mate.x, op.y - mate.y), mate.law.phase, sim.map.levelAt(mate.x, mate.y), op.brain?.constructor.name);
    expect(S.stats.contacts).toBe(1);
    expect(done).toBe(true);
    expect(p.law.wanted && mate.law.wanted).toBe(true);
    expect(p.disguised || mate.disguised).toBe(false);
  });

  test('объект заметил хвост (ВС в форме у него на виду) — уходит, наружка сорвана, в розыск', { timeout: 120_000 }, () => {
    SURVEILLANCE.burn.time = 3;
    const sim = city();
    const S = sim.ctx.surveillance!;
    const p = sim.insurgency.garrison[0];
    const { a } = street(sim);
    p.x = a.x;
    p.y = a.y;
    // Только ВС в форме рядом (опера в штатском нет): заметят быстрее.
    const k = sim.nav.nearestWalkable(a.x + 150, a.y, 4);
    const rank = CP_UNIT.pcu3;
    const u = spawnRole(sim.ctx, { kind: 'squad', faction: 'cp', profession: null, division: cpUnit(rank).group, rank, kit: cpUnit(rank).kit, squad: 61, lead: true }, { x: sim.nav.worldX(k), y: sim.nav.worldY(k) })!;
    still(p, () => u);
    S.open(p, 'тест');
    const done = run(sim, 30, () => S.stats.burned > 0);
    expect(done).toBe(true);
    expect(p.law.wanted).toBe(true);
    expect(S.watched(p)).toBe(false);
  });
});
