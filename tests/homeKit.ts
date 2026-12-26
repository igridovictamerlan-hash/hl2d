/** Общее для тестов этапа 2 домов: город с домохозяйствами, игрок у E, семья, часы (tests/homeMarket, homeCare, hotGoods). */
import { PlayerController } from '../src/core/PlayerController';
import { useHint } from '../src/core/useHint';
import { AI } from '../src/config/ai';
import { LIGHTING } from '../src/config/lighting';
import type { Character } from '../src/entities/Character';
import { createCharacter } from '../src/entities/factory';
import type { Furnish } from '../src/systems/Furnishings';
import { issuePassport } from '../src/systems/Passports';
import { spawnPopulation } from '../src/systems/Population';
import { makeSim } from './simHarness';

export type Sim = ReturnType<typeof makeSim>;

const world = (seed = 42): Sim => makeSim(seed, { roomy: true, households: true, homeMarket: true, homeCare: true, hotGoods: true, needs: true, ledger: true, features: { relations: true, routine: true } });
export const town = (seed = 42): Sim => {
  const sim = world(seed);
  spawnPopulation(sim.ctx, AI.citizens);
  return sim;
};

export function clock(sim: Sim, h: number): void {
  sim.ctx.time += (((h - sim.ctx.routine.hour() + 24) % 24) / 24) * LIGHTING.dayLength;
}

/** Часы закона — на s секунд вперёд, никто не двигается. */
export function skip(sim: Sim, s: number): void {
  (sim.law as unknown as { time: number }).time += s;
}

/** Системы дома идут, люди стоят: s секунд. */
export function wait(sim: Sim, s: number): void {
  const { ctx } = sim;
  for (let k = 0; k < s * 2; k++) {
    skip(sim, 0.5);
    ctx.homeMarket.update(0.5);
    ctx.homeCare.update(0.5);
    ctx.hotGoods.update(0.5);
  }
}

export function player(sim: Sim, profession: 'citizen' | 'outcast' = 'citizen', faction: 'citizen' | 'cp' = 'citizen') {
  const { ctx } = sim;
  const p = createCharacter(sim.entities, ctx.rng, faction, 0, 0, true, 0);
  p.inventory.clear();
  ctx.ledger.set(p, 0, 'role');
  if (faction === 'citizen') p.profession = profession;
  issuePassport(p);
  ctx.player = p;
  ctx.relations.register(p);
  const said: string[] = [];
  const opened: string[] = [];
  const none = () => {};
  const input = { wasPressed: () => false, isDown: () => false, mouseDown: false, aimDown: false, mouseInside: false, move: { x: 0, y: 0, mag: 0 } };
  const hooks = new Proxy({} as Record<string, unknown>, { get: (_, k: string) => (k.startsWith('open') ? () => opened.push(k) : none) });
  const pc = new PlayerController(input as never, { screenToWorld: (x: number, y: number) => ({ x, y }) } as never, ctx.bus, hooks as never);
  ctx.bus.on('log', (e) => said.push(e.text));
  const raw = pc as unknown as { interact(c: Character, x: Sim['ctx']): void; task: { kind: string } | null; updateTask(c: Character, x: Sim['ctx'], dt: number): void };
  const w = {
    p, said, opened,
    money: (n: number) => ctx.ledger.set(p, n, 'role'),
    at(x: number, y: number, tx = x, ty = y - 10) {
      if (p.perch) ctx.furnishings.leave(p);
      p.perch = null;
      Object.assign(p, { x, y, prevX: x, prevY: y, vx: 0, vy: 0, facing: Math.atan2(ty - y, tx - x) });
      sim.entities.rebuildHash();
    },
    to(o: Furnish) {
      const s = ctx.furnishings.standOf(o)!;
      w.at(s.x, s.y, o.cx, o.cy);
    },
    hint: () => useHint(p, ctx, (r, ok) => ctx.entities.near(p.x, p.y, r, []).find((o) => o !== p && ok(o)) ?? null, 0)?.text ?? null,
    e() {
      said.length = 0;
      raw.interact(p, ctx);
      for (let k = 0; k < 900 && raw.task; k++) raw.updateTask(p, ctx, 0.05);
      return said.join(' | ');
    },
  };
  return w;
}

export const family = (sim: Sim, ok: (m: readonly Character[]) => boolean = () => true): readonly Character[] => {
  const H = sim.ctx.households;
  for (const h of H.households()) {
    const m = H.members(h.home);
    if (m[0].family >= 0 && m.length === m.filter((c) => c.family === m[0].family).length && ok(m)) return m;
  }
  throw new Error('нет такой семьи');
};
/** Положить в заначку семьи n токенов. */
export function save(sim: Sim, c: Character, n: number): void {
  const o = sim.ctx.households.boxOf(c)!;
  o.store!.add('cash', n);
  sim.ctx.ledger.found(n);
}

