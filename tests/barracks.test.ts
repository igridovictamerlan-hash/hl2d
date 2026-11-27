import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { spawnRole, type RoleSpec } from '../src/systems/Roster';
import { createCharacter } from '../src/entities/factory';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { BARRACKS } from '../src/config/barracks';
import { ECONOMY } from '../src/config/economy';
import { ITEMS } from '../src/config/items';
import { CP_UNIT, cpUnit, type CpUnitId } from '../src/config/factions';
import type { Character } from '../src/entities/Character';

type Sim = ReturnType<typeof makeSim>;

function run(sim: Sim, secs: number, until?: () => boolean): number {
  for (let t = 0; t < secs * 60; t++) {
    sim.step();
    if (until?.()) return t / 60;
  }
  return secs;
}

const cp = (kind: RoleSpec['kind'], unit: CpUnitId, extra: Partial<RoleSpec> = {}): RoleSpec => {
  const rank = CP_UNIT[unit];
  return { kind, faction: 'cp', profession: null, division: cpUnit(rank).group, rank, kit: cpUnit(rank).kit, ...extra };
};

function noFood(c: Character): void {
  for (const s of [...c.inventory.slots]) if (ITEMS[s.id].food) c.inventory.remove(s.id, s.qty);
}

/** Час суток h (распорядок — по часам игры). */
function setHour(sim: Sim, h: number): void {
  for (let k = 0; k < 4 * 1080; k++) {
    sim.ctx.time = k / 4;
    if (Math.abs(sim.ctx.routine.hour() - h) < 0.02) return;
  }
  throw new Error(`нет часа ${h}`);
}

/** Все лавки — полные полки и продавец на месте. */
function stockAll(sim: Sim): void {
  for (const s of sim.ctx.shops.shops) {
    sim.ctx.shops.restock(s);
    if (s.vendorSpot && !s.vendor) {
      const v = createCharacter(sim.entities, sim.ctx.rng, 'cwu', s.vendorSpot.x, s.vendorSpot.y);
      v.profession = 'vendor';
      s.vendor = v;
    }
  }
}

const state = (c: Character) => (c.brain as CpBrain).fsm.current;
/** Разрешить стражнику увольнительную сейчас (не ждать расписания). */
const allowNow = (sim: Sim, c: Character) => (sim.ctx.barracks as unknown as { next: Map<number, number> }).next.set(c.id, 0);

describe('казарма', () => {
  test('довольствие рабочего ТС — со склада ТС, склад пуст — не выдают; стражнику — по линии Протектората в счёт жалованья', { timeout: 60_000 }, () => {
    const sim = makeSim(12345, { ledger: true, barracks: true });
    const B = sim.ctx.barracks!;
    const sup = sim.ctx.supply;
    // Рабочий ТС, отработавший период: паёк со склада ТС; склад пуст — нет.
    const w = createCharacter(sim.entities, sim.ctx.rng, 'cwu', 320, 300);
    noFood(w);
    w.hunger = 30;
    sim.economy.markWorked(w);
    sup.stock.set('ration', 5);
    const g = createCharacter(sim.entities, sim.ctx.rng, 'cp', 300, 300);
    noFood(g);
    g.hunger = 30;
    const m0 = g.money;
    // Первое жалованье (раз в ECONOMY.salary.interval с): удержание — казарма и паёк по довольствию.
    run(sim, ECONOMY.salary.interval + 1, () => B.stats.withheld > 0);
    expect(w.inventory.count('ration')).toBe(1);
    expect(B.stats.issued).toBeGreaterThanOrEqual(1);
    // Стражнику — не со склада ТС (иначе склад пайков пустел и будке раздачи нечего было нести).
    expect(g.inventory.count('ration')).toBe(1);
    expect(B.stats.state).toBeGreaterThanOrEqual(1);
    expect(sup.count('ration')).toBe(4);
    // Удержание — не больше жалованья (у рекрута 10 за период): что не удержали за паёк, переходит дальше.
    const pay = ECONOMY.salary.cp + ECONOMY.salary.cpPerRank * cpUnit(g.rank).command;
    const due = BARRACKS.deduct.barracks + BARRACKS.deduct.board;
    const w0 = Math.min(pay, due);
    expect(g.money - m0).toBe(pay - w0);
    // Склад ТС пуст — рабочему ТС довольствия нет; у стражника удерживают казарму и остаток долга за прошлый паёк
    // (сыт — довольствия не берёт).
    noFood(w);
    w.hunger = 30;
    sim.economy.markWorked(w);
    g.hunger = 90;
    sup.stock.set('ration', 0);
    const m1 = g.money;
    const w1 = B.stats.withheld;
    run(sim, ECONOMY.salary.interval + 1, () => B.stats.withheld > w1);
    expect(w.inventory.count('ration')).toBe(0);
    expect(B.stats.short).toBeGreaterThanOrEqual(1);
    expect(g.money - m1).toBe(pay - Math.min(pay, BARRACKS.deduct.barracks + (due - w0)));
    // За паёк удержано ровно board — за два жалованья.
    expect(B.stats.board).toBe(BARRACKS.deduct.board);
    expect(Math.abs(sim.ledger.drift)).toBeLessThan(1e-6);
  });

  test('без казармы — как раньше: довольствие из воздуха, жалованье целиком', { timeout: 60_000 }, () => {
    const sim = makeSim(12345, { ledger: true });
    const sup = sim.ctx.supply;
    const g = createCharacter(sim.entities, sim.ctx.rng, 'cp', 300, 300);
    noFood(g);
    g.hunger = 30;
    sup.stock.set('ration', 5);
    const m0 = g.money;
    run(sim, ECONOMY.salary.interval + 1, () => g.money > m0);
    expect(g.inventory.count('ration')).toBe(1);
    expect(sup.count('ration')).toBe(5);
    expect(g.money - m0).toBe(ECONOMY.salary.cp + ECONOMY.salary.cpPerRank * cpUnit(g.rank).command);
    expect(sim.ctx.barracks!.stats.withheld).toBe(0);
  });

  test('увольнительная: стражник с поста идёт днём в лавку, тратит там и возвращается на пост; тревога — назад сразу', { timeout: 240_000 }, () => {
    const sim = makeSim(12345, { ledger: true, needs: true, commerce: true, barracks: true });
    sim.war.command.paused = true;
    const B = sim.ctx.barracks!;
    stockAll(sim);
    setHour(sim, 11);
    // Пост в городе — у частной лавки (в радиусе увольнительной есть куда пойти).
    const shop = sim.ctx.shops.shops.find((s) => s.sub === 'bakery' && s.kind !== 'kiosk')!;
    const a = sim.nav.nearestWalkable(shop.front.x + 400, shop.front.y, 10);
    const post = { x: sim.nav.worldX(a), y: sim.nav.worldY(a) };
    const g = spawnRole(sim.ctx, cp('post', 'rct', { post, facing: 0 }), post)!;
    g.hunger = 50;
    sim.ledger.set(g, 200, 'arrival');
    run(sim, 10);
    allowNow(sim, g);
    const got = run(sim, 60, () => state(g) === 'leave');
    expect(got).toBeLessThan(60);
    expect(B.onLeave).toBe(1);
    const m0 = g.money;
    // Дошёл, купил (лавка частная — выручка хозяину), постоял и вернулся.
    run(sim, BARRACKS.leave.giveUp + 60, () => state(g) !== 'leave');
    expect(B.stats.spent).toBeGreaterThan(0);
    expect(g.money).toBeLessThan(m0);
    expect(g.hunger).toBeGreaterThan(50);
    expect(B.onLeave).toBe(0);
    expect(B.stats.cut).toBe(0);
    expect(Math.abs(sim.ledger.drift)).toBeLessThan(1e-6);
    // Снова в увольнительной — и комендантский час: сразу назад, увольнительная прервана.
    allowNow(sim, g);
    run(sim, 60, () => state(g) === 'leave');
    expect(state(g)).toBe('leave');
    sim.war.curfew = true;
    run(sim, 2);
    expect(state(g)).not.toBe('leave');
    expect(B.stats.cut).toBe(1);
  });

  test('отпускают не всех: с одного КПП — не больше perFront, ночью и с вахты Управы — нет', () => {
    const sim = makeSim(12345, { ledger: true, needs: true, commerce: true, barracks: true });
    const B = sim.ctx.barracks!;
    stockAll(sim);
    setHour(sim, 12);
    const shop = sim.ctx.shops.shops.find((s) => s.sub === 'cafe')!;
    const near = (dx: number) => createCharacter(sim.entities, sim.ctx.rng, 'cp', shop.front.x + dx, shop.front.y);
    const a = near(100);
    const b = near(120);
    a.role = cp('guard', 'su3', { front: 0 });
    b.role = cp('guard', 'su3', { front: 0 });
    for (const c of [a, b]) allowNow(sim, c);
    expect(B.grant(a, 0)).not.toBe(null);
    expect(B.grant(b, 0)).toBe(null);
    // С другого КПП — можно.
    allowNow(sim, b);
    expect(B.grant(b, 1)).not.toBe(null);
    // Вахта Управы — не отпускают.
    const n = near(140);
    n.role = cp('post', 'rct', { access: 'nexus' });
    allowNow(sim, n);
    expect(B.grant(n, -1)).toBe(null);
    // Ночью — нет.
    const p = near(160);
    p.role = cp('post', 'rct');
    allowNow(sim, p);
    setHour(sim, 23);
    expect(B.grant(p, -1)).toBe(null);
    setHour(sim, 12);
    expect(B.grant(p, -1)).not.toBe(null);
  });
});
