import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { poiWorld } from '../src/systems/Population';
import { spawnRole } from '../src/systems/Roster';
import { randomAnchorAround } from '../src/ai/destinations';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { CP_UNIT, cpUnit } from '../src/config/factions';
import { CORDON } from '../src/config/cordon';
import type { Character } from '../src/entities/Character';
import type { Kit } from '../src/systems/CordonCrew';

/** Наряд оцепления (systems/CordonCrew.ts): предметы и ленты ставят, чинят и увозят люди — сами собой они не появляются и не исчезают. */

type Sim = ReturnType<typeof makeSim>;
type P = { x: number; y: number };

function town(on = true): { sim: Sim; at: P } {
  const sim = makeSim(12345, { features: { sceneWork: on } });
  sim.war.command.paused = true;
  sim.war.reinforcements = false;
  sim.ctx.insurgency.paused = true;
  return { sim, at: near(sim, poiWorld(sim.ctx, 'plaza_center')!, 0, 4) };
}
function near(sim: Sim, p: P, r0: number, r1: number): P {
  const a = randomAnchorAround(p, sim.ctx, r0, r1, new Set());
  expect(a).toBeGreaterThanOrEqual(0);
  return { x: sim.nav.worldX(a), y: sim.nav.worldY(a) };
}
const cp = (sim: Sim, p: P, rank: number = CP_UNIT.pcu3): Character => spawnRole(sim.ctx, { kind: 'patrol', faction: 'cp', profession: null, division: cpUnit(rank).group, rank, kit: cpUnit(rank).kit }, p)!;
function open(sim: Sim, at: P) {
  const v = spawnRole(sim.ctx, { kind: 'citizen', faction: 'citizen', profession: null, division: null, rank: 0, kit: 'citizen' }, at)!;
  sim.combat.damage(v, 9999, null);
  const s = sim.war.scenes.open(sim.combat.corpses[sim.combat.corpses.length - 1], 'civil')!;
  return { s, kit: sim.ctx.cordons.of(s)! };
}
const things = (k: Kit) => k.pieces.filter((p) => p.kind !== 'tie');
const up = (k: Kit) => things(k).filter((p) => p.state === 'up').length + k.spans.filter((s) => s.state === 'up').length;
function run(sim: Sim, seconds: number, each?: () => boolean | void): number {
  for (let t = 0; t < seconds * 60; t++) {
    sim.step();
    if (each?.()) return t / 60;
  }
  return seconds;
}

describe('наряд оцепления', () => {
  test('сперва пусто; каждый предмет ставит тот, кто рядом; потом всё снимают и увозят на той же тележке', { timeout: 120_000 }, () => {
    const { sim, at } = town();
    const C = sim.ctx.cordons;
    run(sim, 2);
    for (let k = 0; k < 4; k++) cp(sim, near(sim, at, 3, 9));
    const { s, kit } = open(sim, at);
    expect(things(kit).length + kit.spans.length).toBeGreaterThan(4);
    expect(up(kit)).toBe(0);
    const seen = new Set<unknown>();
    let alone = 0;
    const watch = (): void => {
      for (const p of things(kit)) {
        if (p.state !== 'up' || seen.has(p)) continue;
        seen.add(p);
        if (![...kit.crew].some((c) => Math.hypot(c.x - p.x, c.y - p.y) < 40)) alone++;
      }
    };
    const t = run(sim, 120, () => (watch(), kit.phase === 'up'));
    expect(t).toBeLessThan(120);
    expect(up(kit)).toBe(things(kit).length + kit.spans.length);
    expect(alone).toBe(0);
    const total = (): number => C.carts.reduce((n, q) => n + q.load.trestle + q.load.screen + q.load.lamp, 0) + C.kits.reduce((n, k) => n + k.pieces.filter((p) => ['trestle', 'screen', 'lamp'].includes(p.kind) && (p.state === 'up' || p.state === 'down')).length, 0);
    const before = total();
    // Место закрыли: пусто на улице — только после того, как всё унесли.
    (sim.war.scenes as unknown as { close(s: unknown): void }).close(s);
    expect(up(kit)).toBeGreaterThan(0);
    const back = run(sim, 150, () => !C.kits.includes(kit));
    expect(back).toBeLessThan(150);
    expect(total()).toBe(before);
    expect(C.stats.vanished).toBe(0);
    for (const c of sim.entities.list) if (c.brain instanceof CpBrain) expect(c.brain.crew).toBe(false);
  });

  test('опрокинули конус и порвали ленту — наряд поправляет', { timeout: 120_000 }, () => {
    const { sim, at } = town();
    run(sim, 2);
    for (let k = 0; k < 4; k++) cp(sim, near(sim, at, 3, 9));
    const { kit } = open(sim, at);
    run(sim, 120, () => kit.phase === 'up');
    expect(kit.phase).toBe('up');
    const p = things(kit).find((q) => q.kind !== 'case')!;
    const w = kit.spans[0];
    p.state = 'down';
    w.state = 'torn';
    const t = run(sim, 60, () => p.state === 'up' && w.state === 'up');
    expect(t).toBeLessThan(60);
  });

  test('выключено (как в прежней игре) — всё стоит сразу и пропадает вместе с местом', () => {
    const { sim, at } = town(false);
    const { s, kit } = open(sim, at);
    expect(kit.phase).toBe('up');
    expect(up(kit)).toBe(things(kit).length + kit.spans.length);
    (sim.war.scenes as unknown as { close(s: unknown): void }).close(s);
    expect(sim.ctx.cordons.kits.includes(kit)).toBe(false);
  });

  test('бегущий сбивает конус, идущего — обводит; за лентой прохожему дороже', { timeout: 60_000 }, () => {
    const { sim, at } = town();
    const C = sim.ctx.cordons;
    const kit = C.cones({}, at, [{ x: at.x, y: at.y }]);
    const q = kit.pieces[0];
    q.state = 'up';
    kit.phase = 'up';
    const c = spawnRole(sim.ctx, { kind: 'citizen', faction: 'citizen', profession: null, division: null, rank: 0, kit: 'citizen' }, { x: at.x - 30, y: at.y })!;
    c.brain = null;
    const go = (v: number): void => {
      c.x = at.x - 20;
      c.y = at.y - 5;
      for (let t = 0; t < 40 && q.state === 'up'; t++) {
        c.wantX = v;
        c.wantY = 0;
        sim.step();
      }
    };
    go(CORDON.move.go * 25);
    expect(q.state).toBe('up');
    go(260);
    expect(q.state).toBe('down');
  });
});
