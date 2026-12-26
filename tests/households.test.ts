/** Домохозяйства: кто где живёт, замки, добро в шкафах, кражи, ужин, жилконтора, бездомные (docs/households.md). */
import { beforeAll, describe, expect, test } from 'vitest';
import { PlayerController } from '../src/core/PlayerController';
import { useHint } from '../src/core/useHint';
import { HOUSEHOLDS } from '../src/config/households';
import { LIGHTING } from '../src/config/lighting';
import { LOCKS } from '../src/config/locks';
import { AI } from '../src/config/ai';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { createCharacter } from '../src/entities/factory';
import type { Character } from '../src/entities/Character';
import { equipKit, spawnPopulation } from '../src/systems/Population';
import { makeSim } from './simHarness';

type Sim = ReturnType<typeof makeSim>;
const C = HOUSEHOLDS;

const city = (seed: number): Sim => makeSim(seed, { roomy: true, households: true, needs: true, ledger: true });

/** Часы игры — на час h. */
function clock(sim: Sim, h: number): void {
  const now = sim.ctx.routine.hour();
  sim.ctx.time += (((h - now + 24) % 24) / 24) * LIGHTING.dayLength;
}

/** Игрок и его E. */
function player(sim: Sim) {
  const p = createCharacter(sim.entities, sim.ctx.rng, 'citizen', 0, 0, true, 0);
  p.inventory.clear();
  p.money = 0;
  sim.ctx.player = p;
  const said: string[] = [];
  let opened = 0;
  const none = () => {};
  const input = { wasPressed: () => false, isDown: () => false, mouseDown: false, aimDown: false, mouseInside: false, move: { x: 0, y: 0, mag: 0 } };
  const hooks = new Proxy({ openLoot: () => opened++ } as Record<string, unknown>, { get: (o, k: string) => o[k] ?? none });
  const pc = new PlayerController(input as never, { screenToWorld: (x: number, y: number) => ({ x, y }) } as never, sim.ctx.bus, hooks as never);
  sim.ctx.bus.on('log', (e) => said.push(e.text));
  const raw = pc as unknown as { interact(c: Character, x: Sim['ctx']): void; task: { kind: string; total: number } | null; updateTask(c: Character, x: Sim['ctx'], dt: number): void };
  return {
    p, said, raw,
    opened: () => opened,
    task: () => raw.task,
    at(x: number, y: number, tx: number, ty: number) {
      p.x = p.prevX = x;
      p.y = p.prevY = y;
      p.facing = Math.atan2(ty - y, tx - x);
      sim.step();
    },
    hint: () => useHint(p, sim.ctx, () => null, 0)?.text ?? null,
    e() {
      said.length = 0;
      raw.interact(p, sim.ctx);
    },
    finish() {
      for (let k = 0; k < 900 && raw.task; k++) raw.updateTask(p, sim.ctx, 0.05);
    },
  };
}

/** Житель с мозгом в жилище home. */
function resident(sim: Sim, home: number, extra: Partial<Character> = {}): Character {
  const d = sim.ctx.housing.dwellings[home];
  const c = createCharacter(sim.entities, sim.ctx.rng, 'citizen', d.at.x, d.at.y);
  equipKit(c, 'citizen', sim.ctx);
  c.brain = new CitizenBrain(c, sim.ctx);
  Object.assign(c, { loyalty: 10, hunger: 90, ...extra });
  if (c.law.wanted) sim.law.pardon(c);
  return c;
}

describe('домохозяйства', () => {
  describe.each([42, 7])('карта %i заселена', (seed) => {
    let sim: Sim;
    beforeAll(() => {
      sim = city(seed);
      spawnPopulation(sim.ctx, AI.citizens);
    }, 120000);

    test('семьи — в квартирах и домах, большие — в отдельных, кровать каждому; одиночки — в общежитиях', () => {
      const { ctx, map } = sim;
      const hh = ctx.households;
      const alone = new Map<number, number>();
      for (const d of ctx.housing.dwellings) alone.set(ctx.furnishings.buildingAt(d.at), (alone.get(ctx.furnishings.buildingAt(d.at)) ?? 0) + 1);
      let big = 0;
      for (const f of ctx.families.families) {
        const m = ctx.entities.list.filter((c) => c.family === f.id);
        const d = ctx.housing.of(m[0])!;
        expect(m.every((c) => c.home === d.id), f.surname).toBe(true);
        expect(d.kind).not.toBe('dorm');
        expect(d.places, `${f.surname}: ${m.length} чел.`).toBeGreaterThanOrEqual(m.length);
        if (m.length >= C.place.big) {
          big++;
          expect(alone.get(ctx.furnishings.buildingAt(d.at)), `${f.surname} в подъезде`).toBe(1);
        }
        if (hh.of(d.id)!.wealth === 'poor') expect(map.districtAt(d.room.x, d.room.y)).not.toBe('upper');
      }
      expect(big).toBeGreaterThan(4);
      const singles = ctx.entities.list.filter((c) => (c.faction === 'citizen' || c.faction === 'cwu') && c.family < 0 && c.gang < 0 && c.home >= 0);
      const dorm = singles.filter((c) => ctx.housing.of(c)!.kind === 'dorm');
      const where: Record<string, number> = {};
      for (const c of singles) if (!dorm.includes(c)) where[`${c.profession}${c.loyalty >= 45 ? '+' : ''}`] = (where[`${c.profession}${c.loyalty >= 45 ? '+' : ''}`] ?? 0) + 1;
      expect(dorm.length / singles.length, JSON.stringify(where)).toBeGreaterThan(0.6);
      for (const c of dorm) expect(hh.members(c.home).length).toBeLessThanOrEqual(C.dorm.max);
    });

    test('есть бедные и бездомные; у каждого бездомного — место во дворе', () => {
      const { ctx, nav } = sim;
      const hh = ctx.households;
      const out = ctx.entities.list.filter((c) => hh.homeless(c));
      const all = ctx.entities.list.filter((c) => c.faction === 'citizen').length;
      expect(out.length).toBeGreaterThanOrEqual(Math.floor(all * C.homeless.share));
      expect(out.length).toBeLessThanOrEqual(Math.ceil(all * C.homeless.max));
      const spots = out.map((c) => hh.nookOf(c)!);
      expect(new Set(spots).size).toBe(out.length);
      for (const n of spots) {
        expect(nav.nearestWalkable(n.x, n.y, 0)).toBeGreaterThanOrEqual(0);
        expect(ctx.war.outdoors(n)).toBe(false);
      }
      expect(ctx.entities.list.filter((c) => c.home >= 0 && hh.of(c.home)?.wealth === 'poor').length).toBeGreaterThan(10);
    });

    test('в шкафах — сбережения и ценности: у богатых больше, чем у бедных', () => {
      const { ctx } = sim;
      const hh = ctx.households;
      const worth = { poor: [] as number[], common: [] as number[], rich: [] as number[] };
      for (const f of ctx.families.families) {
        const m = ctx.entities.list.find((c) => c.family === f.id)!;
        const h = hh.of(m.home)!;
        let n = 0;
        for (const o of hh.boxes(m.home)) for (const s of o.store!.slots) n += s.id === 'cash' ? s.qty : ['watch', 'jewelry', 'silver', 'camera'].includes(s.id) ? 20 * s.qty : 0;
        worth[h.wealth].push(n);
      }
      const avg = (l: number[]) => l.reduce((a, b) => a + b, 0) / l.length;
      expect(avg(worth.rich)).toBeGreaterThan(100);
      expect(avg(worth.common)).toBeGreaterThan(avg(worth.poor));
      expect(avg(worth.rich)).toBeGreaterThan(avg(worth.common));
    });

    test('комнаты общежитий под замком, общаги банд и вход — открыты; жилец пройдёт, чужой нет', () => {
      const { ctx } = sim;
      sim.step();
      for (let k = 0; k < 40; k++) ctx.locks.update(0.05);
      const rooms = ctx.housing.dwellings.filter((d) => d.kind === 'dorm');
      let shut = 0;
      for (const d of rooms) {
        const keys = ctx.locks.keysOfHome(d.id);
        if (d.reserved) for (const id of keys) expect(ctx.locks.engaged(id)).toBe(false);
        else if (keys.some((id) => ctx.locks.engaged(id))) shut++;
      }
      expect(shut).toBe(rooms.filter((d) => !d.reserved).length);
      const me = ctx.entities.list.find((c) => c.home >= 0 && c.faction === 'citizen' && ctx.housing.of(c)!.kind === 'dorm' && c.gang < 0)!;
      const other = ctx.entities.list.find((c) => c.faction === 'citizen' && c.home >= 0 && c.home !== me.home && c.gang < 0)!;
      const id = ctx.locks.keysOfHome(me.home)[0];
      expect(ctx.locks.can(me, id)).toBe(true);
      expect(ctx.locks.can(other, id)).toBe(false);
    });
  });

  test('игрок: табличка на двери, отмычка по достатку, ночью засов; обыск шкафа, деньги — в кошелёк, хозяева хватились', () => {
    const sim = city(42);
    spawnPopulation(sim.ctx, AI.citizens);
    const { ctx } = sim;
    const hh = ctx.households;
    const u = player(sim);
    u.p.inventory.add('lockpick', 3);
    ctx.routine.enabled = true;
    // Богатая семья в своём доме, никого нет.
    const rich = ctx.families.families.find((f) => f.rich)!;
    const own = ctx.entities.list.filter((c) => c.family === rich.id);
    const home = own[0].home;
    for (const c of own) [c.x, c.y] = [c.prevX, c.prevY] = [40, 40];
    clock(sim, 14);
    ctx.households.update(5);
    const door = ctx.locks.list[ctx.locks.keysOfHome(home)[0]].doors[0];
    const out = { x: door.x - door.inside!.x * 26, y: door.y - door.inside!.y * 26 };
    u.at(out.x, out.y, door.x, door.y);
    expect(u.hint()).toContain('вскрыть');
    expect(u.hint()).toContain('семья');
    u.e();
    expect(u.task()?.kind).toBe('lockpick');
    expect(u.task()!.total).toBeGreaterThan(LOCKS.pick.time);
    u.raw.task = null;
    // Ночь, хозяин дома — засов.
    clock(sim, 23.5);
    const d = ctx.housing.dwellings[home];
    [own[0].x, own[0].y] = [own[0].prevX, own[0].prevY] = [d.at.x, d.at.y];
    ctx.households.update(5);
    u.e();
    expect(u.task()).toBeNull();
    expect(u.said.join()).toContain('засов');
    [own[0].x, own[0].y] = [own[0].prevX, own[0].prevY] = [40, 40];
    // Внутри: заначка семьи.
    const stash = hh.of(home)!.stash!;
    const n = stash.store!.count('cash');
    expect(n).toBeGreaterThan(20);
    const at = ctx.furnishings.standOf(stash)!;
    u.at(at.x, at.y, stash.cx, stash.cy);
    expect(u.hint()).toContain('обыскать');
    u.e();
    expect(u.task()?.kind).toBe('furn');
    expect(u.opened()).toBe(0);
    u.finish();
    expect(u.opened()).toBe(1);
    const src = ctx.ground.around(u.p).find((s) => s.box === stash)!;
    expect(src.note).toContain('чужое');
    expect(ctx.ground.take(u.p, src, src.items.find((i) => i.id === 'cash')!).ok).toBe(true);
    expect(u.p.money).toBe(n);
    expect(u.p.inventory.has('cash')).toBe(false);
    // Второй раз — сразу, и пока хозяева не заглянули, пропажи не знают.
    expect(hh.of(home)!.loss?.known).toBe(false);
    expect(hh.errand(own[0])).toBe(stash);
    const loyal = own[0].loyalty;
    hh.visit(own[0], stash);
    expect(hh.of(home)!.loss?.known).toBe(true);
    expect(own[0].loyalty).toBeLessThan(loyal);
    expect(sim.log.some((t) => t.includes('Кража из квартиры') && t.includes(`${n} ток.`))).toBe(true);
    expect(hh.grade(door.lock).pick).toBeGreaterThan(C.lock.rich.pick);
    // В сохранение идёт только то, что открывал игрок.
    expect(ctx.furnishings.save().map(([id]) => id)).toEqual([stash.id]);
  }, 120000);

  test('жилец откладывает деньги, убирает еду на кухню, готовит из запаса и кормит домашних', () => {
    const sim = city(42);
    spawnPopulation(sim.ctx, AI.citizens);
    const { ctx } = sim;
    const hh = ctx.households;
    const fam = ctx.families.families.find((f) => ctx.entities.list.filter((c) => c.family === f.id).length >= 3)!;
    const [a, b] = ctx.entities.list.filter((c) => c.family === fam.id);
    ctx.households.update(5);
    a.money = 100;
    const box = hh.boxOf(a)!;
    const had = box.store!.count('cash');
    expect(hh.errand(a)).toBe(box);
    hh.visit(a, box);
    expect(a.money).toBe(C.purseKeep);
    expect(box.store!.count('cash')).toBe(had + 100 - C.purseKeep);
    a.money = 0;
    hh.draw(a, 12);
    expect(a.money).toBe(12);
    a.inventory.clear();
    a.inventory.add('canned', 3);
    const before = hh.stockOf(a.home);
    hh.tuck(a);
    expect(a.inventory.count('canned')).toBe(C.pantry.carry);
    expect(hh.stockOf(a.home)).toBe(before + 2);
    a.hunger = b.hunger = 30;
    expect(hh.canCook(a)).toBe(true);
    expect(hh.cook(a)).toBe(true);
    expect(hh.canCook(b)).toBe(false);
    expect(hh.eat(a) && hh.eat(b)).toBe(true);
    expect(a.hunger).toBeGreaterThan(38);
    // С холодильником остаётся ещё тарелка.
    expect(hh.served(a)).toBe(hh.chilled(a.home));
  }, 120000);

  test('ужин: в свой час семья дома, за столом; бездомный ночью спит на подстилке', () => {
    const sim = city(42);
    const { ctx } = sim;
    ctx.routine.enabled = true;
    sim.economy.paused = () => true;
    const d = ctx.housing.dwellings.find((q) => q.kind === 'house' && q.places >= 3 && ctx.furnishings.itemsOf(q.id).some((o) => o.def.use === 'cook'))!;
    const kin = [0, 1, 2].map(() => resident(sim, d.id, { family: 0, hunger: 50 }));
    ctx.families.families.push({ id: 0, surname: 'Зайцев', color: '#fff', seed: 1, rich: false, home: null, homeAnchor: -1 });
    ctx.families.families[0].rich = false;
    ctx.households.settleFamilies([]);
    ctx.housing.settle(kin, d);
    (ctx.households as unknown as { found(q: typeof d, w: 'common'): void }).found(d, 'common');
    ctx.households.stockAll();
    const pantry = ctx.households.boxes(d.id).find((o) => C.pantry.kinds.includes(o.kind))!;
    ctx.furnishings.fill(pantry).add('bread', 4);
    const tramp = resident(sim, d.id, { profession: 'citizen' });
    const n = ctx.households.nookOf(tramp)!;
    [tramp.x, tramp.y] = [tramp.prevX, tramp.prevY] = [n.x, n.y];
    clock(sim, C.supper.from + 0.05);
    let together = 0;
    let oneTable = 0;
    for (let t = 0; t < 85 * 60; t++) {
      sim.step();
      const at = t % 30 === 0 ? kin.filter((c) => c.perch && c.seated === 'eat') : [];
      // Общий стол — только в час ужина: позже каждый ест где хочет.
      if (at.length < 2 || !ctx.households.supperTime) continue;
      together++;
      if (new Set(at.map((c) => ctx.furnishings.tableOf(ctx.furnishings.seatOf(c)!))).size === 1) oneTable++;
    }
    expect(ctx.households.stats.suppers).toBeGreaterThanOrEqual(2);
    expect(together).toBeGreaterThan(5);
    expect(oneTable).toBe(together);
    expect(ctx.households.stats.meals).toBeGreaterThan(0);
    clock(sim, 1.5);
    [tramp.x, tramp.y] = [tramp.prevX, tramp.prevY] = [n.x, n.y];
    tramp.brain = new CitizenBrain(tramp, ctx);
    (tramp.brain as CitizenBrain).idleLeft = 0;
    for (let t = 0; t < 60 * 60 && !tramp.asleep; t++) sim.step();
    expect(tramp.asleep, `${tramp.brain!.stateName} ${tramp.law.wanted} ${tramp.law.phase} ${Math.hypot(tramp.x - n.x, tramp.y - n.y)} ${ctx.routine.hour()}`).toBe(true);
    expect(tramp.sleepAt).toBe(n.box);
    expect(Math.hypot(tramp.x - n.x, tramp.y - n.y)).toBeLessThan(30);
  }, 120000);

  test('вор-NPC вскрывает пустую квартиру, выносит деньги и ценности, сдаёт скупщику; хозяев дома — не лезет', () => {
    const sim = city(42);
    const { ctx } = sim;
    sim.economy.paused = () => true;
    ctx.routine.enabled = false;
    const hh = ctx.households;
    const fence = ctx.fence;
    const d = ctx.housing.dwellings.filter((q) => q.kind === 'house' && !q.reserved && q.places >= 2 && hh.boxes(q.id).length >= 3)
      .sort((a, b) => Math.hypot(a.at.x - fence.spot!.x, a.at.y - fence.spot!.y) - Math.hypot(b.at.x - fence.spot!.x, b.at.y - fence.spot!.y))[0];
    const own = resident(sim, d.id);
    own.brain = null;
    ctx.housing.settle([own], d);
    (hh as unknown as { found(q: typeof d, w: 'rich'): void }).found(d, 'rich');
    hh.stockAll();
    for (const o of hh.boxes(d.id)) {
      ctx.furnishings.fill(o).add('cash', 10);
      o.store!.add('jewelry', 1);
    }
    const door = ctx.locks.list[ctx.locks.keysOfHome(d.id)[0]].doors[0];
    const a = sim.nav.nearestWalkable(door.x - door.inside!.x * 60, door.y - door.inside!.y * 60, 4);
    const thief = createCharacter(sim.entities, ctx.rng, 'citizen', sim.nav.worldX(a), sim.nav.worldY(a));
    thief.profession = 'thief';
    thief.money = 0;
    thief.inventory.add('lockpick', 5);
    // Хозяин дома — вору здесь делать нечего.
    hh.update(5);
    expect(hh.target(thief)).toBe(-1);
    [own.x, own.y] = [own.prevX, own.prevY] = [40, 40];
    hh.update(5);
    // Скупщик на месте.
    const t = createCharacter(sim.entities, ctx.rng, 'citizen', fence.spot!.x, fence.spot!.y);
    fence.trader = t;
    thief.brain = new CitizenBrain(thief, ctx);
    (thief.brain as CitizenBrain).idleLeft = 0;
    thief.hunger = 100;
    let sold = false;
    for (let k = 0; k < 300 * 60 && !sold; k++) {
      sim.step();
      sold = hh.stats.burgled > 0 && thief.money >= 30 && !hh.loaded(thief);
    }
    expect(hh.stats.burgled).toBe(1);
    expect(hh.of(d.id)!.loss?.sum).toBeGreaterThan(60);
    expect(sold).toBe(true);
  }, 120000);

  test('жилконтора: должника из общежития — на улицу, накопил на койку — снова под крышей', () => {
    const sim = city(42);
    spawnPopulation(sim.ctx, AI.citizens);
    const { ctx } = sim;
    const hh = ctx.households;
    // Мест на улице больше, чем бездомных: иначе контора терпит долг.
    for (const c of ctx.entities.list.filter((o) => hh.homeless(o)).slice(0, 5)) c.alive = false;
    ctx.households.update(5);
    const c = ctx.entities.list.find((o) => o.faction === 'citizen' && o.family < 0 && o.gang < 0 && o.home >= 0 && o.profession === 'citizen' && ctx.housing.of(o)!.kind === 'dorm')!;
    c.money = 0;
    for (const o of hh.boxes(c.home)) o.store?.clear();
    ctx.fence.money = 0;
    for (let k = 0; k < 5 && c.home >= 0; k++) {
      c.money = 0;
      ctx.needs.collectRent();
    }
    expect(hh.homeless(c)).toBe(true);
    expect(ctx.needs.debtOf(c)).toBe(0);
    expect(hh.nookOf(c)).not.toBeNull();
    c.money = C.office.deposit + 5;
    ctx.needs.collectRent();
    expect(c.home).toBeGreaterThanOrEqual(0);
    expect(ctx.housing.of(c)!.kind).toBe('dorm');
  }, 120000);
});
