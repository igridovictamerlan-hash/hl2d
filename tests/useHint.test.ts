/** Подсказка «E — …» (core/useHint.ts) говорит ровно то, что сделает E: есть подсказка — E отвечает, нет — «нечего делать». */
import { describe, expect, test } from 'vitest';
import { PlayerController } from '../src/core/PlayerController';
import { runWarning } from '../src/core/useHint';
import { RUN_WARN, USE_TEXT } from '../src/config/hints';
import { CHARACTER } from '../src/config/entities';
import { DEFAULT_PROFESSION } from '../src/config/professions';
import { spawnPopulation } from '../src/systems/Population';
import { issuePassport } from '../src/systems/Passports';
import { createCharacter } from '../src/entities/factory';
import type { Character } from '../src/entities/Character';
import type { FactionId } from '../src/config/factions';
import type { ProfessionId } from '../src/config/professions';
import { makeGameSim } from './simHarness';

type Sim = ReturnType<typeof makeGameSim>;
const run = (sim: Sim, seconds: number) => {
  for (let t = 0; t < seconds * 60; t++) sim.step();
};

function player(sim: Sim, faction: FactionId, profession: ProfessionId | null = null) {
  const p = createCharacter(sim.entities, sim.ctx.rng, faction, 0, 0, true);
  p.profession = profession ?? DEFAULT_PROFESSION[faction] ?? null;
  issuePassport(p);
  sim.ctx.player = p;
  sim.ctx.relations.register(p);
  const said: string[] = [];
  let opened = 0;
  const open = () => void opened++;
  const none = () => {};
  const input = { wasPressed: () => false, isDown: () => false };
  const ctl = new PlayerController(input as never, { screenToWorld: (x: number, y: number) => ({ x, y }) } as never, sim.ctx.bus, {
    openRoleMenu: open, menuOpen: () => false, openShop: open, tavernPanel: () => null, openTavern: open, openJob: open, openGang: open, openHome: open, openHq: open, openEntry: open, toggleInventory: none, openLoot: open, placeBarrier: () => null, checkPanelTarget: () => null,
    closeCheckPanel: none, openCodePanel: open, codePanelOpen: () => false, chooseCode: none, closeCodePanel: none, wheel: { open: false } as never, setSlow: none, setMarker: none,
  });
  sim.ctx.bus.on('log', (e) => said.push(e.text));
  /** Нажать E: ответила ли игра хоть чем-то, кроме «нечего делать». */
  const use = () => {
    said.length = 0;
    const raw = ctl as unknown as { rescue(p: Character, c: Sim['ctx']): boolean; interact(p: Character, c: Sim['ctx']): void };
    if (!raw.rescue(p, sim.ctx)) raw.interact(p, sim.ctx);
    ctl.reset();
    return !said.includes(USE_TEXT.nothing);
  };
  return { p, ctl, use, said, get opened() { return opened; } };
}

/** Места, где E что-то значит, и просто улица. */
function places(sim: Sim): { x: number; y: number }[] {
  const { ctx } = sim;
  const ts = ctx.map.tileSize;
  const out: { x: number; y: number }[] = [];
  const kinds = new Set(ctx.map.pois.map((q) => q.type));
  for (const k of kinds) for (const q of ctx.map.poisOf(k).slice(0, 3)) out.push({ x: (q.x + 0.5) * ts, y: (q.y + 0.5) * ts });
  for (const b of ctx.street.boards) out.push(b.stand);
  for (const s of ctx.shops.shops) out.push(s.front);
  for (const s of ctx.locks.list.slice(0, 30)) for (const g of s.doors.slice(0, 1)) out.push({ x: g.x, y: g.y });
  for (const h of ctx.map.hatches.slice(0, 4)) out.push(h.city, h.sewer);
  for (const h of ctx.labor.trash.slice(0, 5)) out.push(h);
  // Окно жилконторы, хата скупщика, сор на полу (docs/households.md).
  if (ctx.homeMarket.spot) out.push(ctx.homeMarket.spot);
  if (ctx.fence.counter) out.push(ctx.fence.counter);
  for (const l of [...ctx.homeCare.littered()].slice(0, 3)) out.push(...l.slice(0, 1));
  for (const c of ctx.entities.list.filter((o) => !o.isPlayer).slice(0, 40)) out.push({ x: c.x - 24, y: c.y });
  for (let i = 0; i < 40; i++) out.push({ x: ctx.map.width * ts * ctx.rng.next(), y: ctx.map.height * ts * ctx.rng.next() });
  return out;
}

describe('подсказка E', () => {
  const roles: [FactionId, ProfessionId | null][] = [['citizen', null], ['citizen', 'thief'], ['citizen', 'bandit'], ['cwu', 'courier'], ['cwu', 'packer'], ['cwu', 'janitor'], ['cwu', 'loader'], ['cwu', 'armorer'], ['cp', null], ['rebel', null], ['rebel', 'spec_agent']];
  test.each([12345, 7919])('совпадает с тем, что делает E, во всех ролях (карта %i)', { timeout: 120_000 }, (seed) => {
    const sim = makeGameSim(seed);
    spawnPopulation(sim.ctx, 60);
    run(sim, 3);
    const seen = new Set<string>();
    const wrong: string[] = [];
    for (const [f, prof] of roles) {
      const w = player(sim, f, prof);
      for (const q of places(sim)) {
        Object.assign(w.p, { x: q.x, y: q.y, facing: 0, faction: f, profession: prof ?? DEFAULT_PROFESSION[f] ?? null, brain: null, carrying: false, cart: false, reviving: null, soupBowl: false });
        w.p.law.phase = 'none';
        sim.entities.rebuildHash();
        sim.ctx.combat.stopDrag(w.p);
        const h = w.ctl.hint(w.p, sim.ctx);
        const did = w.use();
        if (h) seen.add(h.text);
        if (!!h !== did) wrong.push(`${f}/${w.p.profession}: «${h?.text ?? '—'}» · E: ${w.said.join(' | ').slice(0, 90) || '(молча)'}`);
      }
      w.p.alive = false;
      sim.entities.remove(w.p);
    }
    console.log(`видели ${seen.size} подсказок: ${[...seen].join(', ')}`);
    expect(wrong.slice(0, 12)).toEqual([]);
    for (const t of [USE_TEXT.board, USE_TEXT.talk, USE_TEXT.roles, USE_TEXT.homeDesk]) expect([...seen]).toContain(t);
    // У двери — ещё и табличка: чья она или «свободно».
    expect([...seen].some((t) => t.startsWith(USE_TEXT.doorKnock))).toBe(true);
  });

  test('у окна раздачи E ставит в очередь, а не заговаривает с поваром; из очереди — говорит', { timeout: 60_000 }, () => {
    const sim = makeGameSim(12345);
    run(sim, 0.2);
    const { ctx } = sim;
    const w = player(sim, 'citizen');
    const at = ctx.economy.window;
    const cook = createCharacter(sim.entities, ctx.rng, 'cwu', at.x, at.y - 10);
    Object.assign(w.p, { x: at.x, y: at.y + 24, facing: Math.atan2(-1, 0) });
    ctx.economy.open = true;
    sim.entities.rebuildHash();
    expect(w.ctl.hint(w.p, ctx)?.text).toBe(USE_TEXT.queue);
    expect(w.use()).toBe(true);
    expect(ctx.economy.queue).toContain(w.p);
    expect(cook.alive).toBe(true);
    expect(w.ctl.hint(w.p, ctx)?.text).toBe(USE_TEXT.talk);
  });

  test('бег: предупреждает, пока стража рядом; шагом, у лоялиста и у ВС — молчит', { timeout: 60_000 }, () => {
    const sim = makeGameSim(12345);
    run(sim, 0.2);
    const { p } = player(sim, 'citizen');
    const at = sim.ctx.street.boards[0].stand;
    Object.assign(p, { x: at.x, y: at.y, loyalty: 10 });
    const cp = createCharacter(sim.entities, sim.ctx.rng, 'cp', at.x + RUN_WARN.radius - 40, at.y);
    for (const o of sim.entities.list) if (o.faction === 'cp' && o !== cp) o.alive = false;
    sim.entities.rebuildHash();
    const speed = (v: number) => (p.moveSpeed = v);
    speed(CHARACTER.runSpeed);
    expect(runWarning(p, sim.ctx)).toBe(cp);
    speed(CHARACTER.walkSpeed);
    expect(runWarning(p, sim.ctx)).toBeNull();
    speed(CHARACTER.runSpeed);
    p.loyalty = 60;
    expect(runWarning(p, sim.ctx)).toBeNull();
    p.loyalty = 10;
    cp.x += 80;
    sim.entities.rebuildHash();
    expect(runWarning(p, sim.ctx)).toBeNull();
  });
});
