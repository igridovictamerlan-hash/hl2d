import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { spawnRole } from '../src/systems/Roster';
import { CP_UNIT, cpUnit } from '../src/config/factions';
import { spawnPopulation } from '../src/systems/Population';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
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
  const sim = makeSim(12345, { suspicion: true });
  spawnPopulation(sim.ctx, 24);
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  sim.war.command.paused = true;
  return sim;
}

/** Житель стоит на месте (мозг ничего не делает, пока его не трогают). */
function still(c: Character): void {
  const b = c.brain as CitizenBrain;
  (b as unknown as { update(): void }).update = () => {
    c.wantX = c.wantY = 0;
  };
}

/** Патрульный PCU с полным комплектом (как в рейде — tests/raid.test.ts). */
function cop(sim: Sim, x: number, y: number): Character {
  const k = sim.nav.nearestWalkable(x, y, 3);
  const rank = CP_UNIT.pcu3;
  return spawnRole(sim.ctx, { kind: 'squad', faction: 'cp', profession: null, division: cpUnit(rank).group, rank, kit: cpUnit(rank).kit, squad: 50, lead: false }, { x: sim.nav.worldX(k), y: sim.nav.worldY(k) })!;
}

/** Прямой участок улицы: две точки на dist px по оси x в прямой видимости. */
function street(sim: Sim, dist: number): { a: { x: number; y: number }; b: { x: number; y: number } } {
  const { nav, map } = sim;
  for (let i = 0; i < nav.walkable.length; i += 37) {
    const k = nav.walkable[i];
    const x = nav.worldX(k);
    const y = nav.worldY(k);
    if (map.levelAt(x, y) !== 'city' || !sim.war.outdoors({ x, y } as Character)) continue;
    const k2 = nav.nearestWalkable(x + dist, y, 1);
    if (k2 < 0) continue;
    const x2 = nav.worldX(k2);
    const y2 = nav.worldY(k2);
    if (Math.abs(y2 - y) > 2 || Math.abs(x2 - x - dist) > 20) continue;
    if (!canSeeCircle(map, x, y, x2, y2, 12)) continue;
    return { a: { x, y }, b: { x: x2, y: y2 } };
  }
  throw new Error('нет улицы');
}

describe('подозрительность', () => {
  test('наводка: узнали в лицо — «Стой», расспрос, обыск, свёрток нашли — задержан', { timeout: 120_000 }, () => {
    const sim = city();
    const S = sim.ctx.suspicion!;
    const c = sim.entities.list.find((o) => o.faction === 'citizen' && o.brain instanceof CitizenBrain && o.gang < 0)!;
    const { a, b } = street(sim, 90);
    c.x = b.x;
    c.y = b.y;
    still(c);
    c.inventory.add('parcel_x', 1);
    c.law.lastCheck = -1e9;
    const u = cop(sim, a.x, a.y);
    run(sim, 1);
    u.facing = Math.atan2(c.y - u.y, c.x - u.x);
    S.flag(c, 'courier');
    const done = run(sim, 40, () => c.law.phase === 'cuffed' || c.law.phase === 'entering' || c.law.phase === 'jailed');
    expect(S.stats.recognized).toBeGreaterThanOrEqual(1);
    expect(S.stats.legends).toBeGreaterThanOrEqual(1);
    expect(S.stats.frisks).toBeGreaterThanOrEqual(1);
    expect(done).toBe(true);
    expect(c.law.reason).toBe('contraband');
  });

  test('легенда: у своего дома — «домой» сходится; далеко от дома и стоит — не сходится', () => {
    const sim = city();
    const S = sim.ctx.suspicion!;
    const c = sim.entities.list.find((o) => o.faction === 'citizen' && o.home >= 0 && o.brain instanceof CitizenBrain)!;
    expect(c).toBeTruthy();
    c.profession = null;
    const d = sim.ctx.housing.of(c)!;
    const ts = sim.map.tileSize;
    const hx = (d.room.x + d.room.w / 2) * ts;
    const hy = (d.room.y + d.room.h / 2) * ts;
    c.x = hx;
    c.y = hy;
    c.vx = c.vy = 0;
    const home = S.legend(c, new Set());
    expect(home.kind).toBe('home');
    expect(home.ok).toBe(true);
    // Далеко от дома, от окна раздачи и лавок; стоит на месте.
    const win = sim.ctx.economy.window;
    const shops = sim.ctx.shops?.shops ?? [];
    let far: { x: number; y: number } | null = null;
    for (let i = 0; i < sim.nav.walkable.length && !far; i += 53) {
      const k = sim.nav.walkable[i];
      const x = sim.nav.worldX(k);
      const y = sim.nav.worldY(k);
      if (sim.map.levelAt(x, y) !== 'city' || Math.hypot(x - hx, y - hy) < 1500 || Math.hypot(x - win.x, y - win.y) < 600) continue;
      if (shops.some((s) => Math.hypot(s.front.x - x, s.front.y - y) < 400)) continue;
      far = { x, y };
    }
    c.x = far!.x;
    c.y = far!.y;
    const lie = S.legend(c, new Set(['loiter']));
    expect(lie.kind).toBe('home');
    expect(lie.ok).toBe(false);
  });

  test('идёт за патрулём по пятам — ВС чует спиной, оборачивается и останавливает', () => {
    const sim = city();
    const S = sim.ctx.suspicion!;
    const { a, b } = street(sim, 160);
    const u = cop(sim, b.x, b.y);
    const c = sim.entities.list.find((o) => o.faction === 'citizen' && o.brain instanceof CitizenBrain && o.gang < 0)!;
    run(sim, 1);
    expect((u.brain as CpBrain).mayStop(c) || c.law.lastCheck > -1e8).toBe(true);
    c.law.lastCheck = -1e9;
    // Без шагов мира: ВС идёт на восток, житель — в 160 px позади, туда же.
    for (const o of sim.entities.list) if (o !== u && o !== c && Math.hypot(o.x - b.x, o.y - b.y) < 400 && o.faction === 'cp') o.x += 3000;
    u.x = b.x;
    u.y = b.y;
    u.vx = 60;
    u.vy = 0;
    u.facing = 0;
    c.x = a.x;
    c.y = a.y;
    c.vx = 60;
    c.vy = 0;
    c.facing = 0;
    sim.entities.rebuildHash();
    let stopped = false;
    for (let i = 0; i < 80 && !stopped; i++) {
      S.update(0.5);
      stopped = c.law.handler === u;
    }
    expect(S.stats.shadow).toBe(1);
    expect(stopped).toBe(true);
    expect(c.law.phase).not.toBe('none');
  });
});
