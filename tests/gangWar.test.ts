/** Война банд за районы, ранги, дела игрока с бандой, живая улица (systems/GangLand, GangRanks, GangJobs, GangStreet). */
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { GANG_JOBS as J, GANG_LAND as L, GANG_RANKS as R, GANG_STREET as S } from '../src/config/gangWar';
import { spawnPopulation } from '../src/systems/Population';
import { issuePassport } from '../src/systems/Passports';
import { createCharacter } from '../src/entities/factory';
import { roleLabel } from '../src/entities/plateInfo';
import { useHint } from '../src/core/useHint';
import { USE_TEXT } from '../src/config/hints';
import type { Character } from '../src/entities/Character';
import type { Gang } from '../src/systems/Gangs';
import { makeGameSim } from './simHarness';

let sim: ReturnType<typeof makeGameSim>;
let p: Character;
const said: string[] = [];
const G = () => sim.ctx.gangs;
const P = () => G().player;
const last = () => said[said.length - 1] ?? '';

const put = (c: Character, q: { x: number; y: number }, dx = 0): void => void Object.assign(c, { x: q.x + dx, y: q.y, prevX: q.x + dx, prevY: q.y });
/** Случайность системы — заданная. */
const rig = (sys: object, r: { range?: number; chance?: boolean }): void => {
  Object.assign(sys, { rng: { range: (a: number, b: number) => a + (b - a) * (r.range ?? 0), int: (a: number) => a, chance: () => r.chance ?? true, pick: (l: readonly unknown[]) => l[0] } });
};
/** Все, кроме нужных, — подальше от точки. */
const clear = (at: { x: number; y: number }, keep: Character[]): void => {
  for (const c of sim.entities.list) if (!keep.includes(c) && Math.hypot(c.x - at.x, c.y - at.y) < 700) c.x += c.x > 4000 ? -2500 : 2500;
  sim.entities.rebuildHash();
};
const men = (g: Gang): Character[] => G().members(g).filter((c) => !c.isPlayer && c.profession === 'bandit');
const ready = (c: Character): void => {
  Object.assign(c.law, { phase: 'none', wanted: false, handler: null });
  Object.assign(c, { health: c.maxHealth, asleep: false, hostile: false });
};
const own = (weight = 0): void => P().load({ gang: 0, stage: 'own', credit: 0, weight });

beforeAll(() => {
  sim = makeGameSim(12345);
  spawnPopulation(sim.ctx, 60);
  for (let i = 0; i < 10; i++) sim.step();
  G().paused = true;
  sim.roster.paused = true;
  p = createCharacter(sim.entities, sim.ctx.rng, 'citizen', 0, 0, true);
  p.profession = 'bandit';
  issuePassport(p);
  sim.ctx.player = p;
  sim.ctx.relations.register(p);
  sim.bus.on('log', (e) => said.push(e.text));
}, 90_000);

beforeEach(() => {
  G().land.sieges.length = 0;
  p.inventory.clear();
  Object.assign(p, { weapon: null, money: 100, hostile: false });
  ready(p);
  own();
  P().enter(p, false);
  for (const g of G().gangs) men(g).forEach(ready);
});

describe('земля', () => {
  test('у каждой банды свой квартал и ещё один, лавки вне Верхнего города все чьи-то; своя общага не отбивается', () => {
    const { land, gangs } = G();
    for (const g of gangs) {
      const q = land.held(g, 'quarter');
      expect(q.filter((o) => o.home === g.id)).toHaveLength(1);
      expect(q).toHaveLength(1 + L.start);
      expect(land.begin(gangs[1 - g.id], q.find((o) => o.home === g.id)!)).toBeNull();
    }
    const shops = land.points.filter((o) => o.kind === 'shop');
    expect(shops.length).toBeGreaterThan(15);
    for (const s of shops) {
      expect(s.owner).toBeGreaterThanOrEqual(0);
      expect(sim.map.districtAtWorld(s.at.x, s.at.y)).not.toBe('upper');
    }
  });

  test('налётчики стоят у точки — район и его лавки переходят, карта знает; хозяева и стража рядом — время стоит', () => {
    const { land, gangs } = G();
    const [a, b] = gangs;
    const q = land.held(b, 'quarter').find((o) => o.home < 0)!;
    const team = men(a).slice(0, 2);
    team.forEach((c, i) => put(c, q.at, i * 20));
    clear(q.at, team);
    const v = land.version;
    const s = land.begin(a, q)!;
    expect(s.by === a).toBe(true);

    const foe = men(b)[0];
    expect(sim.combat.isHostile(team[0], foe)).toBe(true);
    put(foe, q.at, 60);
    sim.entities.rebuildHash();
    land.update(1);
    expect([s.held, s.left]).toEqual(['foe', s.total]);
    const cop = sim.entities.list.find((c) => c.faction === 'cp' && c.fit)!;
    put(foe, q.at, 3000);
    const was = { x: cop.x, y: cop.y };
    put(cop, q.at, 90);
    sim.entities.rebuildHash();
    land.update(1);
    expect(s.held).toBe('cops');
    put(cop, was);
    sim.entities.rebuildHash();
    for (let i = 0; i < 40 && q.owner !== a.id; i++) land.update(1);
    expect(q.owner).toBe(a.id);
    expect(land.version).toBeGreaterThan(v);
    expect(G().turfOf(q.zone) === a).toBe(true);
    expect(G().onLand(a, q.at.x, q.at.y)).toBe(true);
    expect(land.points.filter((o) => o.quarter === q).every((o) => o.owner === a.id)).toBe(true);
    // Отбитое хозяева хотят вернуть сильнее прочего.
    expect(land.want(b, q)).toBeGreaterThan(1);
    expect(b.nextRaid).toBeLessThanOrEqual(G().now + L.raid.back[1]);
    land.take(q, b);
  });

  test('никто не держит точку — захват сорван', () => {
    const { land, gangs } = G();
    const q = land.held(gangs[1], 'shop')[0];
    clear(q.at, []);
    land.begin(gangs[0], q);
    for (let i = 0; i < L.idle + 3; i++) land.update(1);
    expect(land.sieges).toHaveLength(0);
    expect(q.owner).toBe(1);
  });

  test('страх поднимает дань, со временем проходит; лавка платит не чаще положенного', () => {
    const { land, gangs } = G();
    const s = land.held(gangs[0], 'shop').find((o) => o.quarter)!;
    const calm = land.tribute(s, 20);
    expect(land.payers(gangs[0]).includes(s)).toBe(false);
    land.scare(s, 80);
    expect(land.fearOf(s.quarter)).toBeCloseTo(80, 0);
    expect(land.tribute(s, 20)).toBeGreaterThan(calm);
    land.scare(s, -100);
    expect(land.fearOf(s)).toBe(0);
    s.paidAt = -Infinity;
  });

  test('NPC-банда сама доходит до чужой лавки и берёт её', { timeout: 60_000 }, () => {
    const { land, gangs } = G();
    const [a, b] = gangs;
    const at = land.points.filter((o) => o.kind === 'shop' && !o.shop!.vendorSpot).sort((x, y) => Math.hypot(x.at.x - a.hq.x, x.at.y - a.hq.y) - Math.hypot(y.at.x - a.hq.x, y.at.y - a.hq.y))[0];
    at.owner = b.id;
    for (const c of men(b)) put(c, b.hq);
    men(a).forEach((c, i) => put(c, at.at, 200 + i * 18));
    clear(at.at, men(a));
    const op = G().startOp(a, 'raid', false, undefined, at)!;
    expect(op.point === at).toBe(true);
    // Ведёт старший.
    expect(op.team[0].gangRank).toBe(Math.max(...op.team.map((c) => c.gangRank)));
    for (let i = 0; i < 30 * 80 && at.owner !== a.id; i++) sim.step(1 / 30);
    expect(at.owner).toBe(a.id);
    expect(op.won).toBe(true);
    G().gangs[0].op = null;
    for (const c of op.team) if ('finish' in (c.brain ?? {})) (c.brain as unknown as { finish(c: Character, x: typeof sim.ctx): void }).finish(c, sim.ctx);
  });

  test('подполье не снимает банду с налёта и не зовёт, когда пора на чужой район; вдвоём ходят только на лавку', () => {
    const { land, gangs } = G();
    const [a, b] = gangs;
    const at = land.points.find((o) => o.kind === 'shop' && o.owner === b.id)!;
    const op = G().startOp(a, 'raid', false, undefined, at)!;
    if (b.op) (G() as unknown as { endOp(g: Gang): void }).endOp(b);
    const later = b.nextRaid;
    b.nextRaid = G().now;
    const paused = G().paused;
    G().paused = false;
    const went = G().joinStorm(a.hq, { task: 'prison' } as never).length;
    G().paused = paused;
    expect(went).toBe(0);
    expect(a.op === op).toBe(true);
    (G() as unknown as { endOp(g: Gang): void }).endOp(a);
    b.nextRaid = later;
    for (let i = 0; i < 30; i++) expect(land.prey(a, true)?.kind ?? 'shop').toBe('shop');
  });

  test('месть — отбить точку обидчика; отомстили — счёт обид сначала', () => {
    const [a, b] = G().gangs;
    men(a).forEach((c, i) => put(c, a.hq, i * 12));
    a.grudge.set(b.id, 99);
    const op = G().startOp(a)!;
    expect([op.kind, op.revenge, op.rival === b, op.point?.owner]).toEqual(['raid', true, true, b.id]);
    expect(a.grudge.has(b.id)).toBe(false);
    (G() as unknown as { endOp(g: Gang): void }).endOp(a);
  });
});

describe('ранги', () => {
  test('у бойцов ранги, видны бандитам и не видны прохожим; вес поднимает, пока есть место', () => {
    const g = G().gangs[0];
    const list = men(g);
    expect(Math.max(...list.map((c) => c.gangRank))).toBe(2);
    expect(G().boss(g)!.gangRank).toBe(3);
    const man = sim.entities.list.find((c) => c.faction === 'citizen' && c.gang < 0 && !c.isPlayer)!;
    const c = list.find((o) => o.gangRank === 0)!;
    expect(roleLabel(c, p)).toBe('Шестёрка');
    expect(roleLabel(c, man)).toBe('Гражданин');
    G().ranks.give(c, R.list[1].need);
    expect([c.gangRank, c.role!.gangRank, roleLabel(c, p)]).toEqual([1, 1, 'Боец']);
    // Бригадиров больше положенного не бывает.
    for (const o of list) G().ranks.give(o, 1000);
    expect(list.filter((o) => o.gangRank === 2).length).toBeLessThanOrEqual(R.npc.most[0]);
  });

  test('вес игрока — ранг и табличка; лучшие стволы — по чину', () => {
    expect([P().rank, p.gangRank]).toEqual([0, 0]);
    P().gain(p, R.list[1].need);
    expect([P().rank, p.gangRank, roleLabel(p, p)]).toEqual([1, 1, 'Боец']);
    const g = P().gang!;
    g.stash.add('ak74', 1);
    p.money = 1000;
    P().act(p, 'give:50');
    P().act(p, 'give:50');
    expect(P().act(p, 'take:ak74').err).toBe(J.err.rank);
    P().gain(p, 200);
    expect(P().rank).toBe(2);
    P().desk.tab = 'stash';
    expect(P().act(p, 'take:ak74').err ?? '').not.toBe(J.err.rank);
    P().gain(p, -500);
    expect(P().rank).toBe(0);
  });

  test('погиб авторитет: место занимает бригадир, а игрок-бригадир успевает раньше', () => {
    const g = P().gang!;
    const old = G().boss(g)!;
    old.alive = false;
    G().ranks.update();
    expect(G().ranks.vacant.has(g)).toBe(true);
    expect(P().canClaim).toBe(false);
    G().ranks.vacant.set(g, -1);
    G().ranks.update();
    const next = G().boss(g)!;
    expect(next !== old && next.gangRank === 3).toBe(true);
    // Теперь — игрок.
    P().gain(p, R.list[2].need);
    expect(P().canClaim).toBe(false);
    next.alive = false;
    G().ranks.update();
    expect(P().canClaim).toBe(true);
    expect(P().act(p, 'claim')).toEqual({});
    expect([P().isBoss, p.gangRank, G().ranks.vacant.has(g)]).toEqual([true, 3, false]);
    G().ranks.update();
    expect(G().boss(g)).toBeNull();
    // Курс банды — его дело; место помнит сохранение.
    P().act(p, 'course:war');
    expect(G().jobs.paceOf(g)).toBe(J.course.war.pace);
    const save = P().save!;
    P().load(JSON.parse(JSON.stringify(save)));
    expect([P().isBoss, P().course, P().weight]).toEqual([true, 'war', R.list[2].need]);
    old.alive = next.alive = true;
    G().ranks.demote(g);
    G().ranks.crown(g, next);
    own();
  });

  test('набрал вес — сходка сажает и при живом авторитете; своего убийцу — нет', () => {
    own(R.vote);
    expect(P().canClaim).toBe(true);
    P().traitor = true;
    expect(P().canClaim).toBe(false);
    P().traitor = false;
  });
});

describe('дела', () => {
  /** Обойти лавки: E у каждого прилавка. */
  const round = (): void => {
    for (let i = 0; i < 8 && G().jobs.target; i++) {
      put(p, G().jobs.target!.at);
      expect(G().jobs.peek(p)!.text).toBe(USE_TEXT.gangDemand);
      expect(useHint(p, sim.ctx, () => null, -1)!.text).toBe(USE_TEXT.gangDemand);
      G().jobs.use(p);
    }
  };
  const lead = (kind: string): void => {
    const o = G().jobs.offers().find((q) => q.kind === kind)!;
    expect(G().jobs.take(p, o.id, 'lead')).toBeNull();
  };
  const tills = (): void => {
    for (const o of G().land.points) if (o.shop) Object.assign(o.shop.till, { money: 60 });
  };

  test('шестёрка людей не водит, а дозор обходит; боец ведёт двоих', () => {
    const { jobs } = G();
    const o = jobs.offers().find((q) => q.kind === 'racket')!;
    expect(jobs.refusal(o, 'lead')).toBe(J.err.rank);
    expect(jobs.refusal(o, 'send')).toBe(J.err.rank);
    expect(jobs.refusal(jobs.offers().find((q) => q.kind === 'patrol')!, 'lead')).toBe('');
    own(R.list[1].need);
    men(P().gang!).forEach((c) => put(c, p));
    lead('racket');
    expect(sim.ctx.hands.hands.filter((h) => h.job)).toHaveLength(J.crew[1]);
    jobs.drop();
    expect(sim.ctx.hands.hands).toHaveLength(0);
    expect(jobs.active).toBeNull();
  });

  test('дань: собрал, донёс, сдал честно — доля и вес; деньги ниоткуда не взялись', () => {
    const { jobs } = G();
    own(R.list[1].need);
    men(P().gang!).forEach((c) => put(c, p));
    tills();
    rig(jobs, { chance: true });
    lead('racket');
    p.money = 0;
    const bank = P().gang!.bank;
    round();
    const loot = jobs.active!.loot;
    expect(loot).toBeGreaterThan(10);
    expect([p.money, jobs.due]).toEqual([loot, true]);
    const { cut } = jobs.shares();
    const w = P().weight;
    P().act(p, 'split:honest');
    expect([p.money, P().gang!.bank]).toEqual([cut, bank + loot - cut]);
    expect(P().weight).toBeGreaterThan(w);
    expect(jobs.active).toBeNull();
  });

  test('утаил: не заметили — больше денег; заметили — долг, пока не отдал — ни дел, ни стволов', () => {
    const { jobs, land } = G();
    for (const caught of [false, true]) {
      own(R.list[1].need);
      men(P().gang!).forEach((c) => put(c, p));
      tills();
      for (const o of land.points) o.paidAt = -Infinity;
      rig(jobs, { chance: true });
      lead('racket');
      p.money = 0;
      round();
      const s = jobs.shares();
      rig(jobs, { chance: caught });
      P().act(p, 'split:hide');
      expect(p.money).toBe(s.cut + s.hide);
      expect(P().debt).toBe(caught ? s.hide * J.split.back : 0);
    }
    expect(jobs.refusal(jobs.offers()[0], 'follow')).toBe(J.err.debt);
    p.money = 500;
    P().act(p, 'debt');
    expect(P().debt).toBe(0);
  });

  test('лавочник отказал — E ещё раз: давят, и на районе страшнее', () => {
    const { jobs, land } = G();
    own(R.list[1].need);
    men(P().gang!).forEach((c) => put(c, p));
    tills();
    for (const o of land.points) o.paidAt = -Infinity;
    lead('racket');
    const t = land.points.find((o) => o.shop?.vendor?.alive && o.quarter)!;
    jobs.active!.stops[0] = t;
    t.owner = 0;
    t.quarter!.owner = 0;
    put(t.shop!.vendor!, t.at, 30);
    ready(t.shop!.vendor!);
    put(p, t.at);
    rig(jobs, { chance: false });
    jobs.use(p);
    expect([jobs.active!.pressed, jobs.active!.loot]).toEqual([true, 0]);
    expect(jobs.peek(p)!.text).toBe(USE_TEXT.gangPress);
    const f = land.fearOf(t);
    jobs.use(p);
    expect(jobs.active!.loot).toBeGreaterThan(0);
    expect(land.fearOf(t)).toBeGreaterThan(f);
    jobs.reset();
  });

  test('налёт: игрок с людьми держит точку — район его банды; люди видят хозяев врагами', () => {
    const { jobs, land } = G();
    own(R.list[1].need);
    men(P().gang!).forEach((c) => put(c, p));
    lead('raid');
    const t = jobs.target!;
    t.owner = 1;
    const mine = jobs.crew();
    put(p, t.at);
    mine.forEach((c, i) => put(c, t.at, 20 + i * 20));
    clear(t.at, [p, ...mine]);
    jobs.update(p, 0.1);
    expect(land.siegeOf(t)?.by === P().gang).toBe(true);
    const foe = men(G().gangs[1])[0];
    put(foe, t.at, 120);
    sim.entities.rebuildHash();
    jobs.update(p, 0.1);
    expect(sim.ctx.hands.foes.has(foe)).toBe(true);
    put(foe, t.at, 3000);
    sim.entities.rebuildHash();
    for (let i = 0; i < 40 && t.owner !== 0; i++) land.update(1);
    expect(t.owner).toBe(0);
    jobs.update(p, 0.1);
    expect(jobs.due).toBe(true);
    jobs.reset();
  });

  test('дозор: постоял у каждой точки — и к общаку; просрочил дань — она в долг', () => {
    const { jobs, land } = G();
    for (const o of land.points) o.guardAt = -Infinity;
    const q = land.held(P().gang!, 'quarter').find((o) => o.home < 0)!;
    const open = land.want(G().gangs[1], q);
    lead('patrol');
    for (let i = 0; i < 5 && !jobs.due; i++) {
      put(p, jobs.target!.at);
      jobs.update(p, 0.1);
      jobs.update(p, J.stay + 0.1);
    }
    expect(jobs.due).toBe(true);
    expect(land.want(G().gangs[1], q)).toBeCloseTo(open * L.raid.guarded, 5);
    Object.assign(jobs.active!, { loot: 30, ends: -1 });
    jobs.update(p, 0.1);
    expect([jobs.active, P().debt]).toEqual([null, 30]);
  });

  test('с бригадой: ведущий ждёт игрока, дань несёт игрок', () => {
    const { jobs, land } = G();
    const g = P().gang!;
    g.op = null;
    for (const o of land.points) o.paidAt = -Infinity;
    tills();
    men(g).forEach((c) => put(c, g.hq));
    put(p, g.hq, 40);
    const o = jobs.offers().find((q) => q.kind === 'racket')!;
    expect(jobs.take(p, o.id, 'follow')).toBeNull();
    const op = jobs.active!.op!;
    expect(op.guest === p).toBe(true);
    p.money = 0;
    G().collectRacket(op, op.team[0]);
    expect(p.money).toBe(jobs.active!.loot);
    expect(p.money).toBeGreaterThan(0);
    jobs.update(p, 0.1);
    expect(jobs.due).toBe(true);
    jobs.reset();
    for (const c of op.team) (c.brain as unknown as { finish(c: Character, x: typeof sim.ctx): void }).finish(c, sim.ctx);
    g.op = null;
  });

  test('свой человек бригадира — без срока и платы, отпускается', () => {
    own(R.list[2].need);
    const c = men(P().gang!)[0];
    put(c, p);
    expect(P().act(p, `own:${c.id}`)).toEqual({});
    expect(G().jobs.guards.includes(c)).toBe(true);
    sim.ctx.hands.update(1000);
    expect(G().jobs.guards.includes(c)).toBe(true);
    P().act(p, `free:${c.id}`);
    expect(G().jobs.guards).toHaveLength(0);
  });
});

describe('улица', () => {
  const victim = (): Character => {
    const v = sim.entities.list.find((c) => c.faction === 'citizen' && c.gang < 0 && c.alive && !c.isPlayer && !c.asleep && c.brain?.constructor.name === 'CitizenBrain' && c.law.phase === 'none')!;
    const q = G().land.held(P().gang!, 'quarter')[0];
    put(v, q.at);
    put(p, q.at, -24);
    v.money = 100;
    sim.entities.rebuildHash();
    return v;
  };
  /** Навести ствол и дождаться ответа: доля броска k. */
  const mug = (k: number): { v: Character; r: { text: string; panel?: boolean } | null } => {
    const { street } = G();
    const v = victim();
    p.weapon = 'rebel_pistol';
    rig(street, { range: k });
    expect(street.hold(p, v)).toBe(true);
    return { v, r: street.settle(p, v) };
  };

  test('отдаёт — страх растёт; умоляет — решает игрок', () => {
    const { street, land } = G();
    const q = land.held(P().gang!, 'quarter')[0];
    land.scare(q, -100);
    p.money = 0;
    const { v } = mug(0);
    expect(p.money).toBeGreaterThan(0);
    expect(v.money).toBe(100 - p.money);
    expect(land.fearOf(q)).toBeCloseTo(L.fear.rob, 0);
    street.mark!.since = -1e9;
    street.update(p);
    expect(v.brain?.constructor.name).toBe('CitizenBrain');
    const b = mug(0.6);
    expect(b.r!.panel).toBe(true);
    expect(P().view(p, false)!.acts.map((a) => a.act)).toEqual(['victim:rob', 'victim:half', 'victim:mercy']);
    const m = p.money;
    P().act(p, 'victim:mercy');
    expect([p.money, street.begging]).toEqual([m, null]);
    mug(0.6);
    P().act(p, 'victim:rob');
    expect(p.money).toBeGreaterThan(m);
  });

  test('бежит — догнать и забрать; ушла далеко — ушла', () => {
    const { street } = G();
    const { v } = mug(0.93);
    expect(street.mark!.phase).toBe('run');
    p.money = 0;
    expect(street.peek(p)!.text).toBe(USE_TEXT.gangCatch);
    street.use(p);
    expect(p.money).toBeGreaterThan(0);
    const again = mug(0.93);
    put(again.v, v, S.lost + 100);
    street.update(p);
    expect(last()).toBe(S.log.lost);
  });

  test('взятка: патрульный берёт — свободен; не берёт — задержан; следователю не предложить', () => {
    const { street } = G();
    const cop = sim.entities.list.find((c) => c.faction === 'cp' && c.alive && !c.cadet)!;
    const rank = cop.rank;
    const stop = (r: number): void => {
      cop.rank = r;
      put(cop, p, 40);
      clear(p, [p, cop]);
      sim.law.order(cop, p, 'running');
      street.update(p);
    };
    p.weapon = null;
    rig(street, { chance: true });
    stop(1);
    expect(useHint(p, sim.ctx, () => null, -1)!.text).toBe(USE_TEXT.bribe.replace('{n}', String(S.bribe.price.running)));
    const m = p.money;
    street.bribe(p);
    expect([p.law.phase, m - p.money]).toEqual(['none', S.bribe.price.running]);
    street.update(p);
    stop(7);
    expect(street.bribe(p)).toBe(S.log.bribeNever);
    sim.law.clear(p);
    street.update(p);
    rig(street, { chance: false });
    stop(1);
    expect(street.bribe(p)).toBe(S.log.bribeNo);
    expect(p.law.phase).toBe('cuffed');
    sim.law.release(p);
    cop.rank = rank;
  });

  test('своего выкупают из камеры, и он выходит', () => {
    const { street } = G();
    const c = men(P().gang!)[0];
    expect(street.bailOf(c)).toBe(0);
    const cell = sim.law.cells.findIndex((k) => !k.prison);
    Object.assign(c.law, { phase: 'jailed', cell, jailUntil: sim.law.now + 60, savedBrain: c.brain });
    const n = street.bailOf(c);
    expect(n).toBeGreaterThan(S.bail.base);
    P().desk.tab = 'people';
    expect(P().view(p, false)!.rows.find((r) => r.name === c.name)!.acts[0].act).toBe(`bail:${c.id}`);
    p.money = 200;
    P().act(p, `bail:${c.id}`);
    expect(p.money).toBe(200 - n);
    sim.law.update(0.01, p);
    expect(c.law.phase).toBe('releasing');
    sim.law.release(c);
  });
});

describe('сохранение', () => {
  test('вес, долг и чьи районы — помнит; старое сохранение — вес по вкладу', () => {
    const { land } = G();
    const q = land.points.find((o) => o.kind === 'quarter' && o.owner !== 0 && o.home < 0)!;
    const was = q.owner;
    q.owner = 0;
    P().gain(p, 50);
    P().owe(12);
    const save = JSON.parse(JSON.stringify(P().save));
    q.owner = was;
    P().load(save);
    expect([q.owner, P().weight, P().debt, P().rank]).toEqual([0, 50, 12, 1]);
    q.owner = was;
    P().load({ gang: 0, stage: 'own', paid: 60, due: 60, credit: 200, gift: false });
    expect(P().weight).toBe(200 * J.weight.credit);
    P().load({ gang: 0, stage: 'own', land: [5, 5] });
    expect(q.owner).toBe(was);
  });
});
