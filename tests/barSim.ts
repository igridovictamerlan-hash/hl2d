import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { spawnRole } from '../src/systems/Roster';
import type { Character } from '../src/entities/Character';
import { lineOfSight } from '../src/world/visibility';
import type { AiContext } from '../src/ai/AiContext';
import type { Vec2 } from '../src/core/math';
import { goodsOf, type StreetShop } from '../src/systems/StreetShops';
import { BAR_JOBS } from '../src/config/tavernJobs';

/** Город с баром: персонал на постах и n жителей в зале. */
export function bar(n = 10, seed = 1096) {
  const sim = makeSim(seed, { bar: true });
  const { ctx } = sim;
  const T = ctx.tavern;
  const o = T.spots.outside!;
  for (const p of ['barman', 'bar_waiter', 'bouncer', 'musician'] as const) spawnRole(ctx, { kind: 'citizen', faction: 'citizen', profession: p, division: null, rank: 0, kit: 'citizen' }, o);
  const people: Character[] = [];
  for (let k = 0; k < n; k++) {
    const c = createCharacter(sim.entities, ctx.rng, 'citizen', o.x, o.y + 30, false, 0);
    c.profession = 'citizen';
    c.law.wanted = false;
    c.law.hasCid = true;
    ctx.ledger.set(c, 60, 'role');
    c.loyalty = 0;
    c.brain = new CitizenBrain(c, ctx);
    people.push(c);
  }
  const p = createCharacter(sim.entities, ctx.rng, 'citizen', o.x, o.y + 200, true, 0);
  ctx.ledger.set(p, 100, 'role');
  ctx.player = p;
  // Вечер: бар открыт.
  ctx.time = 0;
  const run = (sec: number, until?: () => boolean) => {
    for (let i = 0; i < sec * 60; i++) {
      sim.step(1 / 60);
      if (until?.()) return true;
    }
    return !until;
  };
  // Новых с улицы не зовём: в зале — только свои.
  (T as unknown as { recruit(): void }).recruit = () => undefined;
  run(1);
  for (const c of people) if (!T.guestOf(c)) T.join(c, 'worker', true);
  // Персонал дошёл до постов: музыка играет.
  run(20, () => !!T.music && !!T.barman?.there);
  return { ...sim, T, people, p, run };
}

/** Точка на улице (под открытым небом) примерно в d px от at. */
export function street(ctx: AiContext, at: Vec2, d: number): Vec2 {
  let best: Vec2 | null = null;
  let bestE = Infinity;
  for (let k = 0; k < 720; k++) {
    const r = d + (k % 9) * 12;
    const n = ctx.nav.nearestWalkable(at.x + Math.cos(k * 0.71) * r, at.y + Math.sin(k * 0.71) * r, 1);
    if (n < 0) continue;
    const p = { x: ctx.nav.worldX(n), y: ctx.nav.worldY(n) };
    const e = Math.abs(Math.hypot(p.x - at.x, p.y - at.y) - d);
    if (e >= bestE || !ctx.war.outdoors(p) || ctx.map.zoneAtWorld(p.x, p.y)?.kind === 'restricted') continue;
    bestE = e;
    best = p;
  }
  if (!best) throw new Error('нет улицы рядом');
  return best;
}

/** Лавка для налёта: единственная с деньгами в кассе. */
export function victimShop(ctx: AiContext, near: Vec2): StreetShop {
  const R = BAR_JOBS.heist.dist;
  const d = (s: StreetShop) => Math.hypot(s.front.x - near.x, s.front.y - near.y);
  const s = ctx.shops.shops.filter((q) => q.vendorSpot && d(q) > R[0] && d(q) < R[1]).sort((a, b) => d(a) - d(b))[0];
  for (const q of ctx.shops.shops) if (q !== s) ctx.ledger.set(q.till, 0, 'start');
  if (!goodsOf(s)) for (const id of s.stock) s.shelf.set(id, s.perItem);
  return s;
}

/** Улица в d px от at с открытым видом на неё. */
export function sight(ctx: AiContext, at: Vec2, d: number): Vec2 {
  for (let k = 0; k < 64; k++) {
    const n = ctx.nav.nearestWalkable(at.x + Math.cos(k * 0.1) * d, at.y + Math.sin(k * 0.1) * d, 1);
    if (n < 0) continue;
    const p = { x: ctx.nav.worldX(n), y: ctx.nav.worldY(n) };
    if (Math.abs(Math.hypot(p.x - at.x, p.y - at.y) - d) < 30 && ctx.war.outdoors(p) && lineOfSight(ctx.map, at.x, at.y, p.x, p.y)) return p;
  }
  throw new Error('нет открытого места рядом');
}
