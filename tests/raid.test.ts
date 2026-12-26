import { afterEach, describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { spawnRole } from '../src/systems/Roster';
import { CP_UNIT, cpUnit } from '../src/config/factions';
import { RESPONSE } from '../src/config/response';
import { RAID } from '../src/config/raid';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { HoldoutBrain } from '../src/ai/brains/HoldoutBrain';
import { lineOfSight } from '../src/world/visibility';
import type { Character } from '../src/entities/Character';
import type { BuildingPlan } from '../src/systems/Response';

type Sim = ReturnType<typeof makeSim>;

function run(sim: Sim, seconds: number, until?: () => boolean): boolean {
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    sim.step();
    if (until && i % 10 === 0 && until()) return true;
  }
  return false;
}

function city(): Sim {
  const sim = makeSim(12345);
  sim.ctx.response!.enabled = true;
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  sim.war.command.paused = true;
  return sim;
}

/** Группа реагирования 0 на дежурстве в Управе. */
function swat(sim: Sim): Character[] {
  const R = sim.ctx.response!;
  const out: Character[] = [];
  for (let k = 0; k < RESPONSE.swat.size; k++) {
    const r = R.restSpot(0, k)!;
    out.push(spawnRole(sim.ctx, { kind: 'swat', faction: 'cp', profession: null, division: 'su', rank: CP_UNIT.su3, kit: k === 1 ? 'cp_swat_breach' : 'cp_swat', squad: 0, lead: k === 0 }, { x: r.x, y: r.y })!);
  }
  return out;
}

const patrol = (sim: Sim, at: { x: number; y: number }) => {
  const rank = CP_UNIT.pcu3;
  return spawnRole(sim.ctx, { kind: 'squad', faction: 'cp', profession: null, division: cpUnit(rank).group, rank, kit: cpUnit(rank).kit, squad: 50, lead: false }, at)!;
};

/** Дом в 700–1700 px от Управы, 2–6 комнат; выход и точка на улице перед ним. */
function house(sim: Sim): { plan: BuildingPlan; street: { x: number; y: number } } {
  const R = sim.ctx.response!;
  const from = R.restSpot(0, 0)!;
  for (const g of sim.doors.groups) {
    const b = R.buildingAt(g.x + 4, g.y + 4) >= 0 ? R.buildingAt(g.x + 4, g.y + 4) : R.buildingAt(g.x - 4, g.y - 4);
    if (b < 0 || !R.holdable(b)) continue;
    const p = R.plan(b);
    const e = p?.exits.find((q) => q.door === g);
    if (!p || !e || p.rooms.length < 2 || p.rooms.length > 6) continue;
    const d = Math.hypot(g.x - from.x, g.y - from.y);
    if (d < 700 || d > 1700) continue;
    const a = sim.nav.nearestWalkable(e.out.x + e.nx * 150, e.out.y + e.ny * 150, 3);
    if (a < 0) continue;
    const street = { x: sim.nav.worldX(a), y: sim.nav.worldY(a) };
    if (R.buildingAt(street.x, street.y) >= 0 || !lineOfSight(sim.map, street.x, street.y, e.out.x, e.out.y)) continue;
    return { plan: p, street };
  }
  throw new Error('нет дома');
}

/** Житель в комнате дома (центр комнаты k). */
function inRoom(sim: Sim, plan: BuildingPlan, k: number, armed = false): Character {
  const r = plan.rooms[k % plan.rooms.length];
  const a = sim.nav.nearestWalkable(r.cx, r.cy, 2);
  const c = spawnRole(sim.ctx, { kind: 'citizen', faction: 'citizen', profession: null, division: null, rank: 0, kit: 'citizen' }, { x: sim.nav.worldX(a), y: sim.nav.worldY(a) })!;
  if (armed) {
    c.inventory.add('rebel_pistol', 1);
    c.mags.rebel_pistol = 12;
  }
  // Сидит дома (мозг ничего не делает, пока его не трогают).
  const b = c.brain as CitizenBrain;
  (b as unknown as { update(): void }).update = () => {
    const fu = (b as unknown as { freezeUntil: number }).freezeUntil;
    c.task = fu > sim.ctx.law.now ? 'hands' : '';
  };
  return c;
}

/** Жилец рядом с c (в той же комнате). */
function near(sim: Sim, c: Character): Character {
  const a = sim.nav.nearestWalkable(c.x + 24, c.y, 2);
  const o = spawnRole(sim.ctx, { kind: 'citizen', faction: 'citizen', profession: null, division: null, rank: 0, kit: 'citizen' }, { x: sim.nav.worldX(a), y: sim.nav.worldY(a) })!;
  const b = o.brain as CitizenBrain;
  (b as unknown as { update(): void }).update = () => {
    const fu = (b as unknown as { freezeUntil: number }).freezeUntil;
    o.task = fu > sim.ctx.law.now ? 'hands' : '';
  };
  return o;
}

const saved = { ...RAID, barricade: { ...RAID.barricade }, hostage: { ...RAID.hostage } };
afterEach(() => {
  Object.assign(RAID, { resist: saved.resist, recon: saved.recon });
  Object.assign(RAID.barricade, saved.barricade);
  Object.assign(RAID.hostage, saved.hostage);
});

describe('рейд по наводке', () => {
  test('разведка — оцепление тихо, группа ждёт; штурм — жильцам «лицом в пол», цель сдаётся и задержана', { timeout: 120_000 }, () => {
    (RAID as { resist: number }).resist = 0;
    (RAID as { recon: number }).recon = 15;
    const sim = city();
    swat(sim);
    const { plan, street } = house(sim);
    for (let i = 0; i < 4; i++) patrol(sim, { x: street.x + i * 20, y: street.y });
    const target = inRoom(sim, plan, plan.rooms.length - 1, true);
    const resident = near(sim, target);
    const R = sim.ctx.response!;
    expect(R.raid(target)).toBe(true);
    const op = R.opOf(target)!;
    expect(op.raid?.phase).toBe('recon');
    run(sim, 8);
    // Разведка: оцепление стоит, группы ещё нет.
    expect(op.posts.some((p) => p.unit)).toBe(true);
    expect(op.team).toBeNull();
    let floored = false;
    const done = run(sim, 150, () => {
      if (resident.task === 'hands') floored = true;
      return target.law.phase === 'cuffed' || target.law.phase === 'entering' || target.law.phase === 'jailed';
    });
    expect(R.stats.entries).toBeGreaterThanOrEqual(1);
    expect(R.stats.complied).toBe(1);
    expect(R.stats.floored).toBeGreaterThanOrEqual(1);
    expect(floored).toBe(true);
    expect(done).toBe(true);
  });

  test('вооружённая цель сопротивляется при входе — засела', { timeout: 120_000 }, () => {
    (RAID as { resist: number }).resist = 10;
    (RAID as { recon: number }).recon = 10;
    const sim = city();
    swat(sim);
    const { plan, street } = house(sim);
    for (let i = 0; i < 4; i++) patrol(sim, { x: street.x + i * 20, y: street.y });
    const target = inRoom(sim, plan, plan.rooms.length - 1, true);
    const R = sim.ctx.response!;
    expect(R.raid(target)).toBe(true);
    run(sim, 150, () => R.stats.resisted > 0);
    expect(R.stats.resisted).toBe(1);
    expect(target.hostile).toBe(true);
  });

  test('засевший в доме: баррикада и заложник; засевший выбыл — заложник свободен', { timeout: 120_000 }, () => {
    RAID.barricade.chance = 1;
    RAID.hostage.chance = 1;
    RAID.hostage.kill = 0;
    const sim = city();
    const { plan, street } = house(sim);
    for (let i = 0; i < 4; i++) patrol(sim, { x: street.x + i * 20, y: street.y });
    const target = inRoom(sim, plan, plan.rooms.length - 1, true);
    const resident = near(sim, target);
    target.hostile = true;
    sim.combat.equip(target, 'rebel_pistol');
    const R = sim.ctx.response!;
    R.spotted(target);
    run(sim, 30, () => target.brain instanceof HoldoutBrain && !!R.opOf(target)?.hostage);
    run(sim, 0.2);
    const op = R.opOf(target)!;
    expect(target.brain instanceof HoldoutBrain).toBe(true);
    expect(op.barricaded).toBe(true);
    expect(op.hostage?.c).toBe(resident);
    expect(resident.task).toBe('hands');
    // Засевший выбыл — заложника отпускают.
    sim.combat.kill(target, null, 'тест');
    run(sim, 2);
    expect(op.hostage ?? null).toBeNull();
    expect(R.stats.hostagesFreed).toBe(1);
  });

  test('следствие: опасный подозреваемый дома — рейд, а не стук в дверь', () => {
    const sim = makeSim(12345, { casework: true });
    sim.ctx.response!.enabled = true;
    const { plan } = house(sim);
    const c = inRoom(sim, plan, 0, true);
    expect(sim.ctx.casework!.dangerous(c)).toBe(true);
    const unarmed = inRoom(sim, plan, 1);
    expect(sim.ctx.casework!.dangerous(unarmed)).toBe(false);
  });
});
