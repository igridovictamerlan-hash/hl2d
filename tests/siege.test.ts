import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { equipKit } from '../src/systems/Population';
import { spawnRole } from '../src/systems/Roster';
import { CP_UNIT, cpUnit } from '../src/config/factions';
import { RESPONSE } from '../src/config/response';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { HoldoutBrain } from '../src/ai/brains/HoldoutBrain';
import { OtaBrain } from '../src/ai/brains/OtaBrain';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { lineOfSight } from '../src/world/visibility';
import type { Character } from '../src/entities/Character';
import type { BuildingPlan, Exit } from '../src/systems/Response';

type Sim = ReturnType<typeof makeSim>;

function run(sim: Sim, seconds: number, until?: () => boolean): boolean {
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    sim.step();
    if (until && i % 10 === 0 && until()) return true;
  }
  return false;
}

function city(byHand = false): Sim {
  const sim = makeSim(12345, { features: { sceneWork: byHand } });
  sim.ctx.response!.enabled = true;
  sim.law.escortHold = true;
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  sim.war.command.paused = true;
  return sim;
}

const cp = (sim: Sim, at: { x: number; y: number }) => {
  const rank = CP_UNIT.pcu3;
  return spawnRole(sim.ctx, { kind: 'squad', faction: 'cp', profession: null, division: cpUnit(rank).group, rank, kit: cpUnit(rank).kit, squad: 50, lead: false }, at)!;
};

/** Дом в 700–2500 px от Управы, 2–6 комнат; выход и точка на улице перед ним. */
function house(sim: Sim): { plan: BuildingPlan; exit: Exit; street: { x: number; y: number } } {
  const R = sim.ctx.response!;
  const from = R.restSpot(0, 0)!;
  for (const g of sim.doors.groups) {
    const b = R.buildingAt(g.x + 4, g.y + 4) >= 0 ? R.buildingAt(g.x + 4, g.y + 4) : R.buildingAt(g.x - 4, g.y - 4);
    if (b < 0 || !R.holdable(b)) continue;
    const p = R.plan(b);
    const e = p?.exits.find((q) => q.door === g);
    if (!p || !e || p.rooms.length < 2 || p.rooms.length > 6) continue;
    const d = Math.hypot(g.x - from.x, g.y - from.y);
    if (d < 700 || d > 2500) continue;
    const a = sim.nav.nearestWalkable(e.out.x + e.nx * 160, e.out.y + e.ny * 160, 3);
    if (a < 0) continue;
    const street = { x: sim.nav.worldX(a), y: sim.nav.worldY(a) };
    if (R.buildingAt(street.x, street.y) >= 0 || !lineOfSight(sim.map, street.x, street.y, e.out.x, e.out.y)) continue;
    return { plan: p, exit: e, street };
  }
  throw new Error('нет дома');
}

/** Вооружённый (напал на ВС), засел в доме: мозг засевшего сразу. */
function holdout(sim: Sim, plan: BuildingPlan, exit: Exit): Character {
  const R = sim.ctx.response!;
  const c = spawnRole(sim.ctx, { kind: 'citizen', faction: 'citizen', profession: null, division: null, rank: 0, kit: 'citizen' }, exit.inside)!;
  equipKit(c, 'rebel_raider', sim.ctx);
  sim.combat.equip(c, 'rebel_smg');
  c.hostile = true;
  R.spotted(c);
  c.brain = new HoldoutBrain(R, plan, exit, c.brain, sim.ctx.rng);
  return c;
}

describe('осада дома', () => {
  test('в доме под операцией и сразу после неё никто не возрождается', { timeout: 120_000 }, () => {
    const sim = city();
    const R = sim.ctx.response!;
    const h = house(sim);
    const g = holdout(sim, h.plan, h.exit);
    cp(sim, h.street);
    run(sim, 3, () => !!R.opOf(g));
    const op = R.opOf(g)!;
    expect(op).toBeTruthy();
    run(sim, 2, () => op.building?.id === h.plan.id);
    expect(op.building?.id).toBe(h.plan.id);
    const room = h.plan.rooms[0];
    expect(R.holdsSpawn(room.cx, room.cy)).toBe(true);
    // На улице — можно.
    expect(R.holdsSpawn(h.street.x, h.street.y)).toBe(false);
    // Операция кончилась — ещё respawnHold с нельзя.
    g.alive = false;
    run(sim, 2, () => op.closed);
    expect(op.closed).toBe(true);
    expect(R.holdsSpawn(room.cx, room.cy)).toBe(true);
    // Очередь возрождения: роль с домом в этом здании ждёт.
    const dw = sim.ctx.housing!.dwellings.findIndex((d) => R.buildingAt(d.at.x, d.at.y) === h.plan.id);
    if (dw >= 0) {
      const before = sim.entities.list.length;
      const q = (sim.roster as unknown as { queue: { spec: unknown; at: number }[] }).queue;
      q.push({ spec: { kind: 'gang', faction: 'citizen', profession: 'bandit', division: null, rank: 0, kit: 'citizen', home: dw }, at: 0 });
      run(sim, 2);
      expect(sim.entities.list.length).toBe(before);
      expect(q.length).toBe(1);
    }
  });

  test('при большом перевесе ВС засевший уходит через выход, где их меньше, и бежит прочь', { timeout: 120_000 }, () => {
    const sim = city();
    const R = sim.ctx.response!;
    const h = house(sim);
    const g = holdout(sim, h.plan, h.exit);
    sim.ctx.relations.persona(g).brave = 0.1;
    // Толпа ВС у главного входа; не стреляют (проверяем решение уйти).
    const cops: Character[] = [];
    for (let k = 0; k < 7; k++) {
      const c = cp(sim, { x: h.street.x + (k - 3) * 22, y: h.street.y });
      (c.brain as CpBrain).gunner.holdFire = true;
      cops.push(c);
    }

    // Уговоры не действуют: проверяем прорыв, а не сдачу.
    const base = { ...RESPONSE.talk.base };
    Object.assign(RESPONSE.talk.base, { gang: 0, hired: 0, citizen: 0, other: 0 });
    try {
      run(sim, 40, () => R.stats.bolted > 0);

    } finally {
      Object.assign(RESPONSE.talk.base, base);
    }
    expect(R.stats.bolted).toBeGreaterThanOrEqual(1);
    run(sim, 30, () => !(g.brain instanceof HoldoutBrain));
    expect(g.brain instanceof HoldoutBrain).toBe(false);
    expect(R.buildingAt(g.x, g.y)).not.toBe(h.plan.id);
    // Ушёл от дома прочь (ВС стоят вокруг со всех сторон — от их центра не померить); догнали — тоже исход.
    // Мерить, пока бежит: убежав, он снова горожанин и может пойти по делам мимо того же дома.
    const fromHouse = () => Math.min(...h.plan.exits.map((e) => Math.hypot(g.x - e.out.x, g.y - e.out.y)));
    run(sim, 10, () => g.law.phase !== 'none' || !g.alive || fromHouse() > 200);
    if (g.law.phase !== 'none' || !g.alive) return;
    expect(fromHouse()).toBeGreaterThan(200);
  });

  test('один патрульный на засевшего — не перевес: не бежит', { timeout: 120_000 }, () => {
    const sim = city();
    const R = sim.ctx.response!;
    const h = house(sim);
    const g = holdout(sim, h.plan, h.exit);
    sim.ctx.relations.persona(g).brave = 0.1;
    const c = cp(sim, h.street);
    (c.brain as CpBrain).gunner.holdFire = true;
    expect(R.boltPlan(h.plan, g)).toBeNull();
    run(sim, 25);
    expect(R.stats.bolted).toBe(0);
  });

  test('потери спецназа — на штурм идёт Легион: внутрь, по комнатам; операция кончилась — домой', { timeout: 180_000 }, () => {
    const sim = city();
    const R = sim.ctx.response!;
    const h = house(sim);
    // Легион в резерве Управы.
    const ota: Character[] = [];
    for (let k = 0; k < 4; k++) ota.push(spawnRole(sim.ctx, { kind: 'ota', faction: 'ota', profession: 'ota_alpha', division: null, rank: 0, kit: 'ota_alpha' })!);
    const g = holdout(sim, h.plan, h.exit);
    // Не прорывается и не сдаётся — сидит.
    (RESPONSE.bolt as { min: number }).min = 999;
    const base = { ...RESPONSE.talk.base };
    Object.assign(RESPONSE.talk.base, { gang: 0, hired: 0, citizen: 0, other: 0 });
    try {
      cp(sim, h.street);
      run(sim, 3, () => !!R.opOf(g));
      const op = R.opOf(g)!;
      run(sim, 2, () => op.building?.id === h.plan.id);
      // Спецназ уже потерял двоих на этом доме.
      op.swatLost = RESPONSE.legion.losses;
      run(sim, 2, () => R.stats.legion > 0);
      expect(R.stats.legion).toBe(1);
      expect(op.legion!.length).toBeGreaterThanOrEqual(1);
      for (const o of op.legion!) expect((o.brain as OtaBrain).mode).toBe('storm');
      // Легион заходит в дом.
      run(sim, 90, () => ota.some((o) => R.buildingAt(o.x, o.y) === h.plan.id) || !g.alive);
      expect(ota.some((o) => R.buildingAt(o.x, o.y) === h.plan.id) || !g.alive).toBe(true);
      // Засевшего нет — операция закрыта, Легион — домой.
      if (g.alive) g.alive = false;
      run(sim, 3, () => op.closed);
      expect(op.closed).toBe(true);
      for (const o of ota) if (o.alive) expect((o.brain as OtaBrain).mode === 'home' || (o.brain as OtaBrain).mode === 'reserve').toBe(true);
      // Второй раз за операцию не зовут.
      expect(R.stats.legion).toBe(1);
    } finally {
      (RESPONSE.bolt as { min: number }).min = 4;
      Object.assign(RESPONSE.talk.base, base);
    }
  });

  test.each([false, true])('зона штурма: ВС натягивают ленты поперёк проходов, мирные внутрь не проходят, кто был внутри — уходит (наряд оцепления: %s)', { timeout: 180_000 }, (byHand) => {
    const sim = city(byHand);
    const R = sim.ctx.response!;
    const h = house(sim);
    const g = holdout(sim, h.plan, h.exit);
    // Не прорывается и не сдаётся — сидит, пока натягивают.
    (RESPONSE.bolt as { min: number }).min = 999;
    const base = { ...RESPONSE.talk.base };
    Object.assign(RESPONSE.talk.base, { gang: 0, hired: 0, citizen: 0, other: 0 });
    try {
      const cops: Character[] = [];
      for (let k = 0; k < 8; k++) {
        const c = cp(sim, { x: h.street.x + (k - 4) * 20, y: h.street.y + 10 });
        (c.brain as CpBrain).gunner.holdFire = true;
        cops.push(c);
      }
      run(sim, 4, () => !!R.opOf(g)?.cordon);
      const op = R.opOf(g)!;
      const co = op.cordon!;
      expect(co).toBeTruthy();
      expect(co.lines.length).toBeGreaterThanOrEqual(1);
      const kit = sim.ctx.cordons.of(co);
      expect(!!kit).toBe(byHand);
      // Само не появляется: пока никто не дошёл — ни стойки, ни ленты.
      if (kit) expect(kit.spans.some((s) => s.state === 'up') || kit.pieces.some((p) => p.state === 'up')).toBe(false);
      // Ленты натягивают ВС, по очереди.
      run(sim, 90, () => co.lines.every((l) => l.up));
      expect(co.lines.filter((l) => l.up).length).toBeGreaterThanOrEqual(1);
      expect(R.stats.tapes).toBeGreaterThanOrEqual(1);
      expect(R.cordonViews().length).toBe(1);
      // У натянутой ленты стоит кто-то из ВС.
      const up = co.lines.filter((l) => l.up);
      if (kit) for (const l of up) expect(kit.spans.some((s) => s.row === l.row && s.state === 'up')).toBe(true);
      expect(up.some((l) => cops.some((c) => Math.hypot(c.x - l.at.x, c.y - l.at.y) < 40))).toBe(true);
      // Мирный снаружи хочет пройти к дому — путь в обход или стоп: внутрь не попадает.
      const line = up[0];
      const d = Math.hypot(line.at.x - co.x, line.at.y - co.y) || 1;
      const outA = sim.nav.nearestWalkable(line.at.x + ((line.at.x - co.x) / d) * 90, line.at.y + ((line.at.y - co.y) / d) * 90, 4);
      const civ = spawnRole(sim.ctx, { kind: 'citizen', faction: 'citizen', profession: null, division: null, rank: 0, kit: 'citizen' }, { x: sim.nav.worldX(outA), y: sim.nav.worldY(outA) })!;
      expect(R.cordonAt(civ.x, civ.y)).toBeNull();
      const cb = civ.brain as CitizenBrain;
      cb.fsm.change('walk');
      cb.goToPoint(h.exit.out);
      let entered = false;
      run(sim, 20, () => {
        if (R.cordonAt(civ.x, civ.y)) entered = true;
        return false;
      });
      expect(entered).toBe(false);
      // Мирный внутри зоны — уходит за ленту.
      const inA = sim.nav.nearestWalkable((h.exit.out.x + line.at.x) / 2, (h.exit.out.y + line.at.y) / 2, 3);
      const stray = spawnRole(sim.ctx, { kind: 'citizen', faction: 'citizen', profession: null, division: null, rank: 0, kit: 'citizen' }, { x: sim.nav.worldX(inA), y: sim.nav.worldY(inA) })!;
      (stray.brain as CitizenBrain).fsm.change('idle');
      (stray.brain as CitizenBrain).idleLeft = 30;
      if (R.cordonAt(stray.x, stray.y)) {
        run(sim, 30, () => !R.cordonAt(stray.x, stray.y));
        expect(R.cordonAt(stray.x, stray.y)).toBeNull();
        expect(R.stats.cleared).toBeGreaterThanOrEqual(1);
      }
      // Операция кончилась — лент нет, ВС свободны.
      g.alive = false;
      run(sim, 3, () => op.closed);
      expect(op.closed).toBe(true);
      expect(R.cordonViews().length).toBe(0);
      for (const c of cops) expect((c.brain as CpBrain).opPost).toBe(-1);
      // Снимают руками: сразу — ещё натянуто, потом — ничего.
      if (kit) {
        expect(kit.phase).not.toBe('up');
        run(sim, 90, () => !sim.ctx.cordons.kits.includes(kit));
        expect(sim.ctx.cordons.kits.includes(kit)).toBe(false);
      }
    } finally {
      (RESPONSE.bolt as { min: number }).min = 4;
      Object.assign(RESPONSE.talk.base, base);
    }
  });
});
