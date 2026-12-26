/** Розыск краденого: скупщик, хозяева, стража, игрок (docs/households.md). */
import { beforeEach, describe, expect, test } from 'vitest';
import { AStar } from '../src/ai/AStar';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { AI } from '../src/config/ai';
import { CP_UNIT } from '../src/config/factions';
import { HOT_GOODS } from '../src/config/homeMarket';
import type { Character } from '../src/entities/Character';
import { unitOf } from '../src/systems/Households';
import { spawnPopulation } from '../src/systems/Population';
import { clock, family, player, town, wait, type Sim } from './homeKit';
import { makeGameSim } from './simHarness';

describe('розыск краденого', () => {
  let sim: Sim;
  let m: readonly Character[];
  let thief: Character;
  beforeEach(() => {
    sim = town(42);
    const { ctx } = sim;
    m = family(sim);
    for (const c of ctx.entities.list) if (c.faction === 'rebel') c.alive = false;
    thief = ctx.entities.list.find((c) => c.profession === 'thief')!;
    const box = ctx.households.boxes(m[0].home).find((o) => ctx.furnishings.standOf(o))!;
    ctx.furnishings.fill(box).clear();
    ctx.households.of(m[0].home)!.loss = null;
    box.store!.add('camera', 1);
    box.store!.add('watch', 1);
    thief.inventory.clear();
    ctx.households.steal(thief, box);
    expect(thief.inventory.has('camera')).toBe(true);
    ctx.fence.money = 500;
    ctx.ledger.resync(ctx.fence, 150, 'start');
  }, 120000);

  /** Хозяин подошёл к шкафу — хватился. */
  const notice = () => {
    const h = sim.ctx.households.of(m[0].home)!;
    sim.ctx.households.visit(m[0], h.loss!.box);
    return h;
  };
  /** Хозяева точно пойдут смотреть. */
  const seek = () => {
    const H = sim.ctx.hotGoods;
    for (let k = 0; k < 60 && !(H as unknown as { seekers: Map<number, number> }).seekers.has(unitOf(m[0])); k++) H.missed(m[0].home, m[0]);
  };

  test('вор сдал — лежит у скупщика под именем хозяев; узнали и выкупили', () => {
    const { ctx } = sim;
    const H = ctx.hotGoods;
    ctx.households.sellLoot(thief);
    expect(H.list.map((q) => q.id).sort()).toEqual(['camera', 'watch']);
    expect(H.whose(H.list[0])).toContain(ctx.households.titleOf(m[0]));
    const h = notice();
    expect(h.loss!.known).toBe(true);
    seek();
    const c = m[0];
    c.loyalty = 0;
    ctx.ledger.set(c, 300, 'start');
    H.look(c);
    expect(c.inventory.has('camera') && c.inventory.has('watch')).toBe(true);
    expect(H.list.length).toBe(0);
    expect(h.loss!.what.size).toBe(0);
    expect(ctx.ledger.drift).toBeCloseTo(0, 5);
  });

  test('безденежные и лояльные заявляют: наряд обыскивает хату, вещи — дома, скупщику штраф', () => {
    const { ctx } = sim;
    const H = ctx.hotGoods;
    ctx.households.sellLoot(thief);
    notice();
    seek();
    m[0].loyalty = 60;
    H.look(m[0]);
    expect(H.pending).toBe(true);
    const f0 = ctx.fence.money;
    const loyal = m[0].loyalty;
    // Фотоаппараты дома: в других шкафах мог лежать свой.
    const cameras = () => ctx.households.boxes(m[0].home).reduce((n, o) => n + (o.store?.count('camera') ?? 0), m[0].inventory.count('camera'));
    const had = cameras();
    // Наряд дошёл: ставим стражника у хаты.
    for (let k = 0; k < 400 && H.pending; k++) {
      wait(sim, 1);
      const r = (H as unknown as { raid: { unit: Character | null } | null }).raid;
      if (r?.unit) Object.assign(r.unit, { x: ctx.fence.counter!.x, y: ctx.fence.counter!.y });
    }
    expect(H.stats.raids).toBe(1);
    expect(H.list.length).toBe(0);
    expect(cameras()).toBe(had + 1);
    expect(ctx.fence.money).toBe(f0 - HOT_GOODS.raid.fine);
    expect(m[0].loyalty).toBe(loyal + HOT_GOODS.back.loyalty);
    expect(ctx.ledger.drift).toBeCloseTo(0, 5);
  });

  test('вора задержали с добычей — вещи возвращают', () => {
    const { ctx } = sim;
    notice();
    thief.law.phase = 'cuffed';
    wait(sim, 2);
    expect(thief.inventory.has('camera')).toBe(false);
    expect(ctx.hotGoods.stats.caught).toBe(2);
    expect(ctx.households.boxes(m[0].home).some((o) => o.store?.has('camera'))).toBe(true);
  });

  test('игрок: купил краденое и вернул хозяевам за награду; стражник обыскивает скупщика сам', () => {
    const { ctx } = sim;
    const H = ctx.hotGoods;
    ctx.households.sellLoot(thief);
    notice();
    const w = player(sim);
    ctx.housing.house(w.p);
    w.money(200);
    ctx.fence.trader!.x = ctx.fence.spot!.x;
    ctx.fence.trader!.y = ctx.fence.spot!.y;
    expect(H.buy(w.p, H.list.find((q) => q.id === 'camera')!.n)).toBeNull();
    const c = m[0];
    ctx.ledger.set(c, 100, 'start');
    c.asleep = false;
    w.at(c.x - 20, c.y, c.x, c.y);
    expect(w.hint()).toContain('вернуть пропажу');
    const m0 = w.p.money;
    expect(w.e()).toContain('вернули хозяевам');
    expect(w.p.money).toBeGreaterThan(m0);
    expect(w.p.inventory.has('camera')).toBe(false);
    const cop = player(sim, 'citizen', 'cp');
    cop.at(ctx.fence.counter!.x, ctx.fence.counter!.y);
    expect(cop.hint()).toBe(HOT_GOODS.hint.seize);
    expect(cop.e()).toContain('Изъято: часы');
    expect(cop.p.merit).toBeGreaterThan(0);
    expect(cop.e()).toContain('краденого нет');
  });

  test('обокрали игрока: хватился у шкафа, заявил дежурному', () => {
    const { ctx } = sim;
    const w = player(sim);
    ctx.housing.house(w.p);
    ctx.households.update(1);
    const box = ctx.households.boxes(w.p.home).find((o) => ctx.furnishings.standOf(o))!;
    ctx.furnishings.fill(box).clear();
    box.touched = true;
    box.store!.add('jewelry', 1);
    ctx.households.steal(thief, box);
    w.to(box);
    expect(w.e()).toContain('Вас обокрали');
    expect(ctx.hotGoods.robbed(w.p)).toBe(true);
    expect(ctx.hotGoods.complain(w.p)).toBe(HOT_GOODS.lines.playerReport);
    expect(ctx.hotGoods.pending).toBe(true);
  });
});

test('обыск: патрульный доходит до хаты, даже если рядом с ней стоит спецназ', () => {
  const sim = makeGameSim(7);
  const { ctx } = sim;
  spawnPopulation(ctx, AI.citizens);
  sim.war.command.paused = true;
  sim.insurgency.paused = true;
  clock(sim, 10);
  for (let k = 0; k < 60; k++) sim.step(1 / 30);
  const at = ctx.fence.counter!;
  const H = ctx.hotGoods as unknown as { report(c: Character): void; raid: { unit: Character | null } | null };
  const route = new AStar(sim.nav);
  const elite = ctx.entities.list.filter((c) => c.faction === 'cp' && !c.isPlayer).sort((a, b) => Math.hypot(b.x - at.x, b.y - at.y) - Math.hypot(a.x - at.x, a.y - at.y))[0];
  elite.rank = CP_UNIT.su3;
  elite.brain = null;
  H.report(ctx.entities.list.find((c) => c.faction === 'citizen' && c.home >= 0)!);
  let held = 0;
  let sent: Character | null = null;
  for (let k = 0; k < 30 * 120 && ctx.hotGoods.pending; k++) {
    Object.assign(elite, { x: at.x + 60, y: at.y, vx: 0, vy: 0 });
    sim.step(1 / 30);
    const u = H.raid?.unit;
    if (u && u !== sent) {
      // Наряд выехал: дорогу через город пропускаем, ставим его на его же пути в 600 px от хаты.
      sent = u;
      u.rank = CP_UNIT.pcu3;
      const path = route.find(sim.nav.nearestWalkable(u.x, u.y), sim.nav.nearestWalkable(at.x, at.y))!;
      const n = path.reverse().find((q) => Math.hypot(sim.nav.worldX(q) - at.x, sim.nav.worldY(q) - at.y) > 600) ?? path[path.length - 1];
      u.x = u.prevX = sim.nav.worldX(n);
      u.y = u.prevY = sim.nav.worldY(n);
    }
    if (u && ctx.rearLine.waits(u, at)) held++;
  }
  // Спецназ у хаты просто стоит, врага нет — ждать поодаль нечего (RearLine.danger); раньше вставал бы и без пометки «мирное дело».
  expect(held).toBe(0);
  expect(ctx.hotGoods.stats.raids).toBe(1);
}, 120000);

test('мозг берётся за поход к скупщику, если дома обокрали', () => {
  const sim = town(42);
  const { ctx } = sim;
  clock(sim, 11);
  const m = family(sim, (q) => q.some((c) => c.brain instanceof CitizenBrain));
  const c = m.find((q) => q.brain instanceof CitizenBrain)!;
  ctx.fence.trader!.x = ctx.fence.spot!.x;
  ctx.fence.trader!.y = ctx.fence.spot!.y;
  for (let k = 0; k < 60 && !ctx.hotGoods.errand(c); k++) ctx.hotGoods.missed(c.home, c);
  expect(ctx.hotGoods.errand(c)).toBe(true);
});
