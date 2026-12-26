/** Просторные дома с настоящей мебелью: размеры, полный набор, E у каждой вещи, жизнь жильцов (docs/city-life.md «Мебель»). */
import { HOME_GOODS, HOME_MARKET } from '../src/config/homeMarket';
import { describe, expect, test } from 'vitest';
import { PlayerController } from '../src/core/PlayerController';
import { useHint } from '../src/core/useHint';
import { FURN, FURN_USE } from '../src/config/homeFurniture';
import { LIGHTING } from '../src/config/lighting';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { createCharacter } from '../src/entities/factory';
import type { Character } from '../src/entities/Character';
import type { Furnish } from '../src/systems/Furnishings';
import { capturePlayer, parseSave } from '../src/systems/SaveGame';
import { spawnPopulation } from '../src/systems/Population';
import { analyzeMap } from '../src/world/mapStats';
import { makeSim } from './simHarness';

const SEED = 1096;
type Sim = ReturnType<typeof makeSim>;
const U = FURN_USE;
const T = FURN_USE.text;

/** Игрок и его E: что сказала игра, открылся ли инвентарь. */
function player(sim: Sim) {
  const p = createCharacter(sim.entities, sim.ctx.rng, 'citizen', 0, 0, true, 0);
  p.inventory.clear();
  sim.ctx.player = p;
  const said: string[] = [];
  let opened = 0;
  const keys = new Set<string>();
  const none = () => {};
  const input = { wasPressed: (k: string) => keys.has(k), isDown: () => false, mouseDown: false, aimDown: false, mouseInside: false, move: { x: 0, y: 0, mag: 0 } };
  const ctl = new PlayerController(input as never, { screenToWorld: (x: number, y: number) => ({ x, y }) } as never, sim.ctx.bus, {
    openRoleMenu: none, menuOpen: () => false, openShop: none, tavernPanel: () => null, openTavern: none, openJob: none, openGang: none, openHome: none, openHq: none, openEntry: () => {}, toggleInventory: none, openLoot: () => void opened++, placeBarrier: () => null, checkPanelTarget: () => null,
    closeCheckPanel: none, openCodePanel: none, codePanelOpen: () => false, chooseCode: none, closeCodePanel: none, wheel: { open: false } as never, setSlow: none, setMarker: none,
  });
  sim.ctx.bus.on('log', (e) => said.push(e.text));
  const raw = ctl as unknown as { interact(p: Character, c: Sim['ctx']): void; updateTask(p: Character, c: Sim['ctx'], dt: number): void; task: unknown };
  return {
    p, said,
    get opened() { return opened; },
    /** Встать у вещи лицом к ней. */
    face(o: Furnish) {
      const at = sim.ctx.furnishings.standOf(o)!;
      p.x = p.prevX = at.x;
      p.y = p.prevY = at.y;
      p.facing = Math.atan2(o.cy - at.y, o.cx - at.x);
    },
    hint: () => useHint(p, sim.ctx, () => null, 0)?.text ?? null,
    e() {
      said.length = 0;
      raw.interact(p, sim.ctx);
    },
    /** Довести начатое дело до конца. */
    finish() {
      for (let k = 0; k < 600 && raw.task; k++) raw.updateTask(p, sim.ctx, 0.05);
    },
  };
}

/** Квартира с кухней, ванной и спальней: в ней — всё. */
function flat(sim: Sim) {
  const F = sim.ctx.furnishings;
  const uses = ['sleep', 'cook', 'wash', 'toilet', 'store', 'eat'];
  const d = sim.ctx.housing.dwellings.find((q) => q.kind !== 'dorm' && uses.every((u) => F.items.some((o) => o.home === q.id && o.def.use === u)) && F.items.some((o) => o.home === q.id && o.kind === 'sofa'))!;
  return { d, item: (f: (o: Furnish) => boolean) => F.items.find((o) => o.home === d.id && f(o))! };
}

describe('просторные дома', () => {
  // Редкой ванной 3 × 4 (одна на 414 квартир, не в каждом городе) не хватает места ни ванне, ни душу — берём города без неё.
  test.each([3, 7, 2024])('карта %i: квартиры нормального размера, в каждой комнате — всё, что нужно, и ко всему можно подойти', (seed) => {
    const { map, ctx } = makeSim(seed, { roomy: true });
    const area = ctx.housing.dwellings.filter((d) => d.kind !== 'dorm').map((d) => d.room.w * d.room.h).sort((a, b) => a - b);
    expect(area.length).toBeGreaterThan(250);
    expect(area[area.length >> 1]).toBeGreaterThan(80);
    expect(area[0]).toBeGreaterThanOrEqual(20);
    const st = analyzeMap(map.tiles, map.width, map.height);
    // Город и канализация под ним.
    expect(st.components).toBe(2);
    const F = ctx.furnishings;
    const need: Record<string, readonly string[]> = { kitchen: ['cook', 'wash'], bath: ['bathe', 'toilet', 'wash'], bedroom: ['sleep'], living: ['sit'], room: ['sleep'], studio: ['sleep', 'cook'] };
    const lack: string[] = [];
    for (const r of map.poisOf('room')) {
      const here = F.items.filter((o) => o.x >= r.x && o.y >= r.y && o.x < r.x + r.w! && o.y < r.y + r.h!);
      for (const u of need[r.sub ?? ''] ?? []) if (!here.some((o) => o.def.use === u)) lack.push(`${r.sub} ${r.w}x${r.h}: нет ${u}`);
    }
    expect(lack).toEqual([]);
    // К каждой вещи, которой пользуются, можно подойти, и сесть — на каждое место.
    const far = F.items.filter((o) => o.def.use && !F.standOf(o));
    const seats = F.items.flatMap((o) => o.seats);
    expect(far.map((o) => `${o.kind} ${o.x},${o.y}`)).toEqual([]);
    expect(seats.filter((s) => !F.standOf(s)).length / seats.length).toBeLessThan(0.02);
    // Твёрдое — стоит на клетках и не даёт пройти, стул — пропускает.
    for (const o of F.items) if (o.kind !== 'rug') expect(map.isSolid(o.x, o.y), o.kind).toBe(!FURN[o.kind].soft);
  });

  test('сесть, посидеть, встать и пойти; чужое место не занять, сидящего не сдвинуть', () => {
    const sim = makeSim(SEED, { roomy: true });
    const F = sim.ctx.furnishings;
    const { item } = flat(sim);
    const u = player(sim);
    const { p } = u;
    const sofa = item((o) => o.kind === 'sofa');
    u.face(sofa);
    expect(u.hint()).toBe('сесть на диван');
    p.health = 40;
    u.e();
    expect(u.said).toContain(T.sat);
    for (let k = 0; k < 120; k++) sim.step(1 / 60);
    expect(p.seated).toBe('sit');
    expect(sim.map.isSolid(Math.floor(p.x / sim.map.tileSize), Math.floor(p.y / sim.map.tileSize))).toBe(true);
    expect(p.health).toBeGreaterThan(40);
    expect(u.hint()).toBe('встать');
    // Второй садится рядом, а не на колени; толчок сидящего не сдвигает.
    const b = createCharacter(sim.entities, sim.ctx.rng, 'citizen', p.x + 6, p.y, false, 0);
    b.brain = null;
    const seat = F.seatOf(p)!;
    expect(F.take(b, seat)).toBe(false);
    for (let k = 0; k < 30; k++) sim.step(1 / 60);
    expect(Math.hypot(p.x - seat.x, p.y - seat.y)).toBeLessThan(0.5);
    // Пошёл — встал рядом с диваном на пол и идёт.
    for (let k = 0; k < 40; k++) {
      p.wantX = 90;
      sim.step(1 / 60);
    }
    expect(p.perch).toBeNull();
    expect(p.seated).toBe('');
    expect(seat.user).toBeNull();
    expect(sim.nav.nearestWalkable(p.x, p.y, 1)).toBeGreaterThanOrEqual(0);
  });

  test('сон в кровати лечит и торопит время, выстрел рядом будит; чужая кровать — нельзя', () => {
    const sim = makeSim(SEED, { roomy: true });
    const F = sim.ctx.furnishings;
    const { d, item } = flat(sim);
    const u = player(sim);
    const { p } = u;
    const bed = item((o) => o.def.use === 'sleep');
    u.face(bed);
    d.households = 1;
    expect(u.hint()).toMatch(/чужая/);
    u.e();
    expect(u.said).toEqual([T.foreignBed]);
    p.home = d.id;
    expect(u.hint()).toBe('лечь спать');
    p.health = 30;
    u.e();
    expect(p.asleep).toBe(true);
    expect(p.sleepAt).not.toBeNull();
    expect(F.timeMul).toBe(U.rest.fast);
    for (let k = 0; k < 300; k++) sim.step(1 / 60);
    expect(p.health).toBeGreaterThan(35);
    const foe = createCharacter(sim.entities, sim.ctx.rng, 'citizen', p.x + 60, p.y, false, 0);
    foe.brain = null;
    foe.lastFired = sim.combat.now;
    sim.step(1 / 60);
    expect(p.asleep).toBe(false);
    expect(F.timeMul).toBe(1);
  });

  test('плита, стол, раковина, ванная: сварил, поел за столом, смыл кровь', () => {
    const sim = makeSim(SEED, { roomy: true });
    const { d, item } = flat(sim);
    const u = player(sim);
    const { p } = u;
    p.home = d.id;
    const stove = item((o) => o.def.use === 'cook');
    u.face(stove);
    expect(u.hint()).toMatch(/нет продуктов/);
    p.inventory.add('bread', 1);
    p.hunger = 30;
    expect(u.hint()).toBe('приготовить горячее');
    u.e();
    expect(u.said).toContain(T.cooking);
    u.finish();
    expect(p.soupBowl).toBe(true);
    expect(p.inventory.count('bread')).toBe(0);
    const table = item((o) => o.def.use === 'eat');
    u.face(table);
    expect(u.hint()).toBe('сесть и поесть');
    u.e();
    expect(p.seated).toBe('eat');
    u.finish();
    expect(p.soupBowl).toBe(false);
    expect(p.hunger).toBeGreaterThan(50);
    sim.ctx.furnishings.leave(p);
    p.perch = null;
    p.bloodyUntil = sim.law.now + 500;
    u.face(item((o) => o.def.use === 'wash'));
    expect(u.hint()).toBe('смыть кровь');
    u.e();
    u.finish();
    expect(p.bloodyUntil).toBe(0);
    expect(u.said).toContain(T.clean);
  });

  test('шкаф: открыть, взять, убрать своё; содержимое переживает сохранение, место сидящего — рядом с мебелью', () => {
    const sim = makeSim(SEED, { roomy: true });
    const F = sim.ctx.furnishings;
    const G = sim.ctx.ground;
    const { d, item } = flat(sim);
    const u = player(sim);
    const { p } = u;
    p.home = d.id;
    const box = item((o) => o.def.use === 'store' && (o.def.slots ?? 0) >= 4);
    u.face(box);
    expect(u.hint()).toMatch(/^открыть/);
    u.e();
    expect(u.opened).toBe(1);
    box.store!.slots.length = 0;
    box.store!.add('bandage', 2);
    const src = () => G.around(p).find((s) => s.box === box)!;
    expect(src().note).toMatch(/ваше/);
    expect(G.take(p, src(), src().items[0], 1).ok).toBe(true);
    expect(p.inventory.count('bandage')).toBe(1);
    p.inventory.add('soap', 1);
    expect(G.drop(p, 'soap', 1).ok).toBe(true);
    expect(G.list).toHaveLength(0);
    expect(box.store!.count('soap')).toBe(1);
    const saved = JSON.parse(JSON.stringify(F.save()));
    box.store = null;
    F.restore(saved);
    expect(box.store!.count('soap')).toBe(1);
    expect(box.store!.count('bandage')).toBe(1);
    // Отошёл — ящик закрылся.
    p.x += 200;
    sim.step(1 / 60);
    expect(F.open).toBeNull();
    // Сохранение сидя: загрузится стоящим рядом, а не в диване.
    const sofa = item((o) => o.kind === 'sofa');
    u.face(sofa);
    u.e();
    for (let k = 0; k < 60; k++) sim.step(1 / 60);
    const s = capturePlayer(p, SEED, { faction: 'citizen', rank: 0, division: null }, 'А', { explored: new Uint8Array(8), hatches: [] });
    expect(sim.map.isSolid(Math.floor(s.pos!.x / 16), Math.floor(s.pos!.y / 16))).toBe(false);
    expect(parseSave(JSON.stringify(s))!.pos).toEqual(s.pos);
    // Сохранение прежнего, тесного города: вещи и роль — на месте, но не место в мире.
    const old = parseSave(JSON.stringify({ ...s, city: undefined }))!;
    expect(old.pos).toBeNull();
    expect(old.money).toBe(s.money);
    // Дом из прежней карты не вернуть — за выкупленный и за обстановку отдают деньгами.
    const home = { home: 3, owned: true, better: false, goods: [{ good: 'tv', worn: 0, broken: false, store: [], spot: null }], mess: 0, linen: 0, bag: [], debt: 0 };
    const paid = parseSave(JSON.stringify({ ...s, city: 3, home }))!;
    expect(paid.home).toBeUndefined();
    expect(paid.money).toBe(s.money + HOME_MARKET.price.street + HOME_GOODS.tv.price);
  });

  test('взял из чужого шкафа на глазах у хозяина — тревога; никто не видел — тихо', () => {
    const sim = makeSim(SEED, { roomy: true });
    const F = sim.ctx.furnishings;
    const { d, item } = flat(sim);
    d.households = 1;
    const u = player(sim);
    const { p } = u;
    const box = item((o) => o.def.use === 'store' && (o.def.slots ?? 0) >= 4);
    u.face(box);
    expect(u.hint()).toMatch(/чужое/);
    u.e();
    box.store!.add('soap', 2);
    const take = () => {
      const src = sim.ctx.ground.around(p).find((s) => s.box === box)!;
      return sim.ctx.ground.take(p, src, src.items.find((i) => i.id === 'soap')!, 1).ok;
    };
    let cried = 0;
    sim.crime.cry = (() => void cried++) as never;
    expect(take()).toBe(true);
    expect(cried).toBe(0);
    const at = F.standOf(box)!;
    const host = createCharacter(sim.entities, sim.ctx.rng, 'citizen', at.x, at.y, false, 0);
    host.brain = null;
    host.home = d.id;
    expect(take()).toBe(true);
    expect(cried).toBe(1);
  });

  test('приёмник и торшер включаются и выключаются, горит — светит', () => {
    const sim = makeSim(SEED, { roomy: true });
    const F = sim.ctx.furnishings;
    const u = player(sim);
    for (const use of ['listen', 'light'] as const) {
      const o = F.items.find((q) => q.def.use === use && F.standOf(q))!;
      u.face(o);
      u.e();
      expect(o.on, use).toBe(true);
      expect(F.lit).toContain(o);
      u.e();
      expect(o.on, use).toBe(false);
      expect(F.lit).toHaveLength(0);
    }
  });

  test('жильцы: днём и вечером заняты своей мебелью, ночью — каждый в своей кровати', { timeout: 120_000 }, () => {
    const sim = makeSim(SEED, { roomy: true, game: true });
    spawnPopulation(sim.ctx, 60);
    const F = sim.ctx.furnishings;
    const clock = sim.ctx as { time: number };
    // Ночь: два часа по игровым суткам.
    clock.time = (((26 / 24 - LIGHTING.start) % 1) + 1) * LIGHTING.dayLength;
    for (let k = 0; k < 90 * 30; k++) sim.step(1 / 30);
    const home = sim.entities.list.filter((c) => c.home >= 0 && c.asleep && c.alive);
    expect(home.length).toBeGreaterThan(10);
    const inBed = home.filter((c) => c.perch && c.sleepAt && F.seatOf(c)?.item.home === c.home);
    expect(inBed.length / home.length).toBeGreaterThan(0.95);
    expect(new Set(inBed.map((c) => F.seatOf(c))).size).toBe(inBed.length);
    // Вечером: кто пришёл домой — при деле у своих вещей, а не стоит столбом.
    clock.time += LIGHTING.dayLength * 0.75;
    for (let k = 0; k < 30; k++) sim.step(1 / 30);
    const people = sim.entities.list.filter((c) => c.home >= 0 && c.alive && c.brain instanceof CitizenBrain && c.law.phase === 'none').slice(0, 14);
    for (const c of people) {
      const at = sim.ctx.housing.of(c)!.at;
      c.perch = null;
      c.x = c.prevX = at.x;
      c.y = c.prevY = at.y;
      (c.brain as CitizenBrain).fsm.change('home');
    }
    const did = new Map<Character, Set<string>>();
    for (let k = 0; k < 40 * 30; k++) {
      sim.step(1 / 30);
      if (k % 15) continue;
      for (const c of people) {
        const act = c.barPose || (c.perch ? c.seated || 'lie' : c.act);
        if (act) did.set(c, (did.get(c) ?? new Set()).add(act));
      }
    }
    expect(did.size).toBeGreaterThan(people.length * 0.7);
    expect(new Set([...did.values()].flatMap((s) => [...s])).size).toBeGreaterThan(2);
  });
});
