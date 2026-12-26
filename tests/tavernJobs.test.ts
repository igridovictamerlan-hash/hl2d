import { describe, expect, it } from 'vitest';
import { bar } from './barSim';
import { createCharacter } from '../src/entities/factory';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { HirelingBrain } from '../src/ai/brains/HirelingBrain';
import { JobBrain } from '../src/ai/brains/JobBrain';
import { BAR_JOBS, HANDS } from '../src/config/tavernJobs';
import { sight, street, victimShop } from './barSim';
import type { Character } from '../src/entities/Character';
import type { JobKind } from '../src/config/tavernJobs';

type Sim = ReturnType<typeof bar>;

/** Гость с предложением kind (деньги, дом и цель — какие нужны делу). */
function offer(sim: Sim, kind: JobKind, by = sim.people[0]) {
  const J = sim.ctx.jobs;
  J.offers.clear();
  const o = J.make(kind, sim.T.guestOf(by)!);
  expect(o, kind).toBeTruthy();
  J.offers.set(by, o!);
  return o!;
}

/** Житель на улице в d px от бара. */
function passer(sim: Sim, d: number, money = 40): Character {
  const at = street(sim.ctx, sim.T.spots.outside!, d);
  const c = createCharacter(sim.entities, sim.ctx.rng, 'citizen', at.x, at.y, false, 0);
  // «Проучить» женщину не просят — прохожий всегда мужчина, кто бы ни выпал на этой карте.
  c.name = 'Иван Петров';
  c.profession = 'citizen';
  c.law.hasCid = true;
  c.law.wanted = false;
  c.loyalty = 0;
  sim.ctx.ledger.set(c, money, 'role');
  c.brain = new CitizenBrain(c, sim.ctx);
  return c;
}

const put = (c: Character, at: { x: number; y: number }, dx = 0, dy = 0) => {
  c.x = c.prevX = at.x + dx;
  c.y = c.prevY = at.y + dy;
};
const total = (sim: Sim) => sim.ctx.ledger.drift;

describe('Наёмники из бара', () => {
  it('нанимается за свои деньги, идёт следом, ждёт по приказу, после договора живёт как жил', () => {
    const sim = bar(6);
    const { ctx, T, p, people, run } = sim;
    const H = ctx.hands;
    const o = H.offerOf(T.guestOf(people[0])!)!;
    expect(o.kind).toBe('fists');
    const was = p.money;
    expect(H.hire(p, o)).toBeNull();
    expect(p.money).toBe(was - o.price);
    expect(people[0].brain).toBeInstanceOf(HirelingBrain);
    expect(T.guestOf(people[0])).toBeNull();
    const out = street(ctx, T.spots.outside!, 260);
    put(p, out);
    expect(run(25, () => Math.hypot(people[0].x - p.x, people[0].y - p.y) < 60)).toBe(true);
    H.order(p, 'wait');
    put(p, street(ctx, out, 200));
    const at = { x: people[0].x, y: people[0].y };
    run(5);
    expect(Math.hypot(people[0].x - at.x, people[0].y - at.y)).toBeLessThan(40);
    H.hands[0].until = ctx.law.now + 1;
    run(2);
    expect(H.hands.length).toBe(0);
    expect(people[0].brain).toBeInstanceOf(CitizenBrain);
    expect(total(sim)).toBe(0);
  });

  it('нанимателя бьют — наёмник впрягается; со стражей трус не связывается', () => {
    const sim = bar(6);
    const { ctx, T, p, people, run } = sim;
    const H = ctx.hands;
    H.enlist(p, people[0], 'fists', 10, HANDS.time, false);
    const at = street(ctx, T.spots.outside!, 240);
    put(p, at);
    put(people[0], at, 26);
    const foe = passer(sim, 300);
    put(foe, at, 0, 30);
    p.maxHealth = p.health = 400;
    ctx.brawls.start(foe, p, true);
    expect(run(8, () => ctx.brawls.opponentOf(people[0]) === foe)).toBe(true);
    expect(H.stats.fights).toBe(1);
    // Кулачная драка — не повод стрелять.
    expect(ctx.combat.isHostile(people[0], foe)).toBe(false);
    const cop = createCharacter(sim.entities, ctx.rng, 'cp', at.x + 60, at.y, false, 0);
    H.braveOf = () => false;
    H.foe(cop, true, false);
    expect(H.hands.length).toBe(0);
    expect(H.stats.quit).toBe(1);
  });

  it('стрелок отвечает стволом на ствол, нанимателя не задевает как врага', () => {
    const sim = bar(6);
    const { ctx, T, p, people, run } = sim;
    const g = people[0];
    g.inventory.add('mp7', 1);
    g.inventory.add('ammo_smg', 90);
    expect(ctx.hands.offerOf(T.guestOf(g)!)).toMatchObject({ kind: 'gun' });
    const H = ctx.hands;
    H.enlist(p, g, 'gun', 40, HANDS.time, false);
    const at = street(ctx, T.spots.outside!, 240);
    put(p, at);
    put(g, at, 26);
    const foe = passer(sim, 300);
    put(foe, sight(ctx, at, 130));
    foe.inventory.add('usp', 1);
    ctx.combat.equip(foe, 'usp');
    H.foe(foe, true, false);
    expect(ctx.combat.isHostile(g, foe) && ctx.combat.isHostile(foe, g)).toBe(true);
    expect(ctx.combat.isHostile(g, p)).toBe(false);
    expect(run(15, () => foe.health < foe.maxHealth)).toBe(true);
  });

  it('раненого нанимателя поднимает', () => {
    const sim = bar(4);
    const { ctx, T, p, people, run } = sim;
    ctx.hands.enlist(p, people[0], 'fists', 10, HANDS.time, false);
    const at = street(ctx, T.spots.outside!, 240);
    put(p, at);
    put(people[0], at, 60);
    ctx.combat.down(p, null);
    expect(p.downed).toBe(true);
    expect(run(30, () => !p.downed)).toBe(true);
    expect(p.alive).toBe(true);
  });
});

describe('Дела из бара', () => {
  it('гости сами предлагают дела и руки, не одни и те же', () => {
    const sim = bar(16);
    const { ctx, people, run } = sim;
    for (let i = 0; i < 6; i++) passer(sim, 900 + i * 60);
    for (const c of people.slice(0, 5)) ctx.ledger.set(c, 140, 'role');
    run(40);
    expect(ctx.jobs.offers.size).toBeGreaterThan(0);
    expect(ctx.hands.offers.size).toBeGreaterThan(0);
    for (const c of ctx.jobs.offers.keys()) expect(ctx.hands.offers.has(c)).toBe(false);
    const kinds = [...ctx.jobs.offers.values()].map((o) => o.kind);
    expect(new Set(kinds).size).toBe(kinds.length);
  });

  it('долг: должника видно на карте, денег на руках — сколько выбил, заказчику — его доля', () => {
    const sim = bar(6);
    const { ctx, p, run } = sim;
    const J = ctx.jobs;
    const who = passer(sim, 700, 50);
    const o = offer(sim, 'debt');
    expect(o.target).toBe(who);
    expect(J.take(p, o)).toBeNull();
    expect(who.brain).toBeInstanceOf(JobBrain);
    run(3);
    expect(J.markOf()).toMatchObject({ x: who.x, y: who.y });
    // Нокаут от игрока — сдаётся.
    put(p, who, 22);
    const was = p.money;
    ctx.combat.onPunch(who, p);
    who.melee.ko = ctx.combat.now + 5;
    run(0.2);
    expect(J.active!.phase).toBe('back');
    expect(p.money - was).toBe(o.sum);
    expect(who.brain).toBeInstanceOf(CitizenBrain);
    put(p, o.by, 22);
    const had = o.by.money;
    expect(J.use(p)).toBeTruthy();
    expect(J.active).toBeNull();
    expect(o.by.money - had).toBe(o.sum - Math.floor(o.sum * BAR_JOBS.debt.cut));
    expect(p.money - was).toBe(Math.floor(o.sum * BAR_JOBS.debt.cut));
    expect(total(sim)).toBe(0);
  });

  it('должник: каждый исход приводит дело к концу', () => {
    const seen = new Set<string>();
    for (let k = 0; k < 14 && seen.size < 4; k++) {
      const sim = bar(4);
      const { ctx, p } = sim;
      const J = ctx.jobs;
      for (let i = 0; i < k * 3; i++) sim.ctx.jobs.rng.next();
      const who = passer(sim, 700, 50);
      J.take(p, offer(sim, 'debt'));
      put(p, who, 24);
      p.facing = Math.PI;
      J.use(p);
      const ph = J.active?.phase ?? 'none';
      seen.add(ph);
      if (ph === 'beg') {
        J.spare(p);
        expect(J.active).toBeNull();
        expect(who.brain).toBeInstanceOf(CitizenBrain);
      }
      if (ph === 'fight') expect(ctx.brawls.opponentOf(who)).toBe(p);
      expect(total(sim)).toBe(0);
    }
    expect([...seen].sort()).toEqual(['back', 'beg', 'chase', 'fight']);
  });

  it('проучить: нокаут кулаками — плата, убийство — гроши', () => {
    for (const kill of [false, true]) {
      const sim = bar(6);
      const { ctx, p, run } = sim;
      const J = ctx.jobs;
      const who = passer(sim, 700);
      let o = offer(sim, 'beat');
      for (let i = 0; i < 40 && o.target !== who; i++) o = offer(sim, 'beat');
      J.take(p, o);
      put(p, who, 22);
      if (kill) ctx.combat.kill(who, p);
      ctx.combat.onDamage(who, p, kill);
      if (!kill) who.melee.ko = ctx.combat.now + 5;
      run(0.2);
      expect(J.active!.phase).toBe('back');
      const was = p.money;
      put(p, o.by, 20);
      J.use(p);
      expect(p.money - was).toBe(kill ? Math.round(o.pay * BAR_JOBS.beat.kill) : o.pay);
    }
  });

  it('проводить домой: засада по пути, отбились — плата с надбавкой', () => {
    const sim = bar(8);
    const { ctx, T, p, people, run } = sim;
    const J = ctx.jobs;
    const by = people[0];
    ctx.ledger.set(by, 160, 'role');
    const far = ctx.housing.dwellings.filter((d) => Math.hypot(d.at.x - T.middle.x, d.at.y - T.middle.y) > 1100).sort((a, b) => Math.hypot(a.at.x - T.middle.x, a.at.y - T.middle.y) - Math.hypot(b.at.x - T.middle.x, b.at.y - T.middle.y))[0];
    ctx.housing.settle([by], far);
    for (const c of people.slice(1, 4)) {
      c.profession = 'bandit';
      T.guestOf(c)!.cls = 'bandit';
    }
    J.take(p, offer(sim, 'guard', by));
    p.maxHealth = p.health = 500;
    const follow = () => {
      // Игрок держится рядом с клиентом, грабителей «бьёт» взглядом.
      put(p, by, 30);
      const a = J.active;
      if (a?.phase === 'fight') for (const q of a.thugs) if (!q.beaten) q.c.health = 10;
      return !J.active;
    };
    expect(run(120, follow)).toBe(true);
    expect(J.stats.ambushes).toBe(1);
    expect(J.stats.done).toBe(1);
    expect(p.money).toBeGreaterThanOrEqual(100 + BAR_JOBS.guard.min + BAR_JOBS.guard.ambush.bonus[0]);
    expect(by.brain).toBeInstanceOf(CitizenBrain);
    for (const c of people.slice(1, 4)) expect(c.brain).toBeInstanceOf(CitizenBrain);
    expect(total(sim)).toBe(0);
  });

  it('охраны нет рядом — клиента обирают, дело сорвано', () => {
    const sim = bar(8);
    const { ctx, T, p, people, run } = sim;
    const J = ctx.jobs;
    const by = people[0];
    ctx.ledger.set(by, 160, 'role');
    const far = ctx.housing.dwellings.filter((d) => Math.hypot(d.at.x - T.middle.x, d.at.y - T.middle.y) > 1100)[0];
    ctx.housing.settle([by], far);
    for (const c of people.slice(1, 4)) {
      c.profession = 'bandit';
      T.guestOf(c)!.cls = 'bandit';
    }
    J.take(p, offer(sim, 'guard', by));
    const done = run(120, () => {
      if (J.active?.phase === 'walk') put(p, by, 30);
      else if (J.active) put(p, by, 900);
      return !J.active;
    });
    expect(done).toBe(true);
    expect(J.stats.failed).toBe(1);
    expect(by.money).toBeLessThan(160);
    expect(total(sim)).toBe(0);
  });

  it('налёт: касса и товар у игрока, делёж пополам; зажал — дружки враги', () => {
    for (const fair of [true, false]) {
      const sim = bar(8);
      const { ctx, T, p, people, run } = sim;
      const J = ctx.jobs;
      const s = victimShop(ctx, T.spots.outside!);
      ctx.ledger.set(s.till, 60, 'start');
      for (const c of people.slice(0, 3)) T.guestOf(c)!.cls = 'bandit';
      const o = offer(sim, 'heist');
      expect(o.shop).toBe(s);
      J.take(p, o);
      expect(ctx.hands.hands.length).toBe(1 + BAR_JOBS.heist.mates);
      put(p, s.front);
      for (const h of ctx.hands.hands) put(h.c, s.front, 10 * h.slot);
      p.facing = Math.atan2(s.look.y - p.y, s.look.x - p.x);
      const was = p.money;
      J.use(p);
      expect(J.active!.phase).toBe('rob');
      expect(run(BAR_JOBS.heist.time + 2, () => J.active!.phase === 'flee')).toBe(true);
      const loot = J.active!.loot;
      expect(loot).toBeGreaterThan(15);
      expect(p.money - was).toBe(loot);
      expect(J.active!.goods).toBeGreaterThan(0);
      const at = street(ctx, s.front, 800);
      put(p, at);
      for (const h of ctx.hands.hands) put(h.c, at, 20 * h.slot);
      expect(run(20, () => J.active!.phase === 'split')).toBe(true);
      const mate = ctx.hands.hands[0].c;
      if (fair) {
        J.share(p);
        expect(p.money - was).toBe(loot - Math.round(loot * BAR_JOBS.heist.share));
      } else {
        J.keep(p);
        expect(p.money - was).toBe(loot);
        expect(ctx.brawls.opponentOf(mate)).toBe(p);
      }
      expect(J.active).toBeNull();
      expect(ctx.hands.hands.length).toBe(0);
      expect(total(sim)).toBe(0);
    }
  });

  it('скупщик берёт вещи на деньги барыги', () => {
    const sim = bar(6);
    const { ctx, p, people } = sim;
    const J = ctx.jobs;
    J.buyer = people[1];
    if (!ctx.fence.present) return;
    p.inventory.add('usp', 1);
    const was = p.money;
    const guns = ctx.fence.wares.count('usp');
    expect(J.sell(p, 'usp')).toBeNull();
    expect(p.money - was).toBe(J.priceOf('usp'));
    expect(ctx.fence.wares.count('usp')).toBe(guns + 1);
    expect(J.sell(p, 'usp')).toBeTruthy();
    expect(total(sim)).toBe(0);
  });

  it('арест игрока: дело и договоры кончены, все вернулись к своей жизни', () => {
    const sim = bar(6);
    const { ctx, p, people, run } = sim;
    const who = passer(sim, 700, 50);
    ctx.jobs.take(p, offer(sim, 'debt'));
    ctx.hands.enlist(p, people[2], 'fists', 10, HANDS.time, false);
    p.law.phase = 'jailed';
    p.law.jailUntil = Infinity;
    run(0.1);
    expect(ctx.jobs.active).toBeNull();
    expect(ctx.hands.hands.length).toBe(0);
    for (const c of [who, people[2]]) expect(c.brain).toBeInstanceOf(CitizenBrain);
  });
});
