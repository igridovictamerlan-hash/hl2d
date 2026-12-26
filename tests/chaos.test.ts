import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { spawnPopulation } from '../src/systems/Population';
import { RebelBrain } from '../src/ai/brains/RebelBrain';
import { DefectorBrain } from '../src/ai/brains/DefectorBrain';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import type { Character } from '../src/entities/Character';
import { WAR } from '../src/config/war';
import { dressIn } from '../src/systems/Gear';
import { GANGS } from '../src/config/gangs';
import { GangOpBrain } from '../src/ai/brains/GangOpBrain';
import type { GangOp, LootTarget } from '../src/systems/Gangs';

/**
 * Вакханалия красного кода (WorldFeatures.chaos, docs/war.md «Вакханалия красного кода»).
 * Этап 1 — перебежчики: при красном коде граждане бегут к повстанцам через город до внешней точки прорванного КПП и
 * становятся солдатами (в отряд КПП) или новобранцами (в лагерь армии).
 * Этап 2 — улицы: мобилизованные ВС сверх гарнизона Управы — звеньями на углах в городе (StreetDefense); при красном коде
 * не задерживают — окрик «в укрытие», не ушёл — огонь на поражение (WarSystem.redOrder, WAR.redFire).
 * Этап 3 — банды: при красном коде налёты на склад Протектората, склад ТС, академию ВС и лавки (дело loot, GANGS.red).
 */
describe('вакханалия красного кода', () => {
  test('красный код: граждане бегут к повстанцам до внешней точки КПП — солдатами и новобранцами', { timeout: 240_000 }, () => {
    const sim = makeSim(12348, { features: { chaos: true } });
    spawnPopulation(sim.ctx, 40);
    sim.war.command.paused = true;
    sim.insurgency.paused = true;
    const f = sim.war.fronts[0];
    sim.war.breach(f);
    f.heldSince = sim.war.now;
    f.retakeAt = Infinity;
    // Код с терминала держится, пока жив Комендант: красный — без прорвавшихся в городе.
    const admin = sim.entities.list.find((c) => c.faction === 'admin')!;
    expect(sim.war.setCode('red', admin)).toBeNull();
    expect(sim.war.curfew).toBe(true);
    // Где перебежчик стал повстанцем: часть КПП (0 — внешний двор).
    const turnedAt = new Map<Character, number>();
    const seen = new Set<Character>();
    // До шести перешедших — и пока среди них нет и солдат, и новобранцев (солдат — доля soldierChance: шестеро подряд
    // новобранцами выпадают в каждом восьмом прогоне).
    const both = () => sim.war.stats.recruits > 0 && sim.war.stats.recruits < sim.war.stats.defected;
    for (let t = 0; t < 240 * 60; t++) {
      sim.step();
      if (t % 10) continue;
      for (const c of sim.war.defectors) seen.add(c);
      for (const c of seen) if (c.faction === 'rebel' && !turnedAt.has(c)) turnedAt.set(c, sim.war.sectionAt(f, c.x, c.y));
      if (sim.war.stats.defected >= 6 && both()) break;
    }
    const S = sim.war.stats;
    console.log(`красный код: перешли ${S.defected} (новобранцами ${S.recruits}), бегут ${sim.war.defectors.size}, побежало ${seen.size}`);
    // Бегут и при комендантском часе (прежде — никто).
    expect(seen.size).toBeGreaterThanOrEqual(6);
    expect(S.defected).toBeGreaterThanOrEqual(4);
    // Принимают у своих — во внешнем дворе (D3/D5), а не в коридоре у города.
    expect([...turnedAt.values()].every((s) => s === 0)).toBe(true);
    // И солдаты, и новобранцы; новобранцы с пистолетом уходят в лагерь, солдаты — в отряд КПП.
    const turned = [...turnedAt.keys()];
    const recruits = turned.filter((c) => c.profession === 'rebel_recruit');
    const soldiers = turned.filter((c) => c.profession === 'rebel_soldier');
    expect(recruits.length).toBeGreaterThan(0);
    expect(soldiers.length).toBeGreaterThan(0);
    for (const r of recruits) {
      expect(r.weapon === 'rebel_pistol' || r.inventory.has('rebel_pistol')).toBe(true);
      const m = (r.brain as RebelBrain).mode;
      expect(m === 'retreat' || m === 'camp').toBe(true);
      expect(f.squad.includes(r)).toBe(false);
    }
    for (const s of soldiers) if (s.alive && s.brain instanceof RebelBrain) expect(f.squad.includes(s) || s.brain.mode === 'storm' || s.brain.mode === 'assault').toBe(true);
  });

  test('принятый перебежчик — в форме армии, а не в гражданском (иначе выглядит горожанином с автоматом)', { timeout: 60_000 }, () => {
    const sim = makeSim(12348, { features: { chaos: true } });
    spawnPopulation(sim.ctx, 10);
    const f = sim.war.fronts[0];
    sim.war.breach(f);
    const civ = sim.entities.list.filter((c) => c.alive && c.faction === 'citizen' && !c.isPlayer).slice(0, 6);
    for (const c of civ) {
      dressIn(c, 'cl_tee_moloko');
      dressIn(c, 'cl_quilted_olive');
      dressIn(c, 'cl_beanie_moh');
      expect(c.clothes).not.toBeNull();
      sim.war.defect(c, f);
      expect(c.faction).toBe('rebel');
      expect(c.clothes).toBeNull();
      expect(Object.keys(c.gear)).toHaveLength(0);
      // Вернётся из лагеря тоже в форме.
      expect(c.role?.outfit ?? []).toHaveLength(0);
    }
  });

  test('без вакханалии при красном коде к повстанцам не бегут (как раньше)', { timeout: 120_000 }, () => {
    const sim = makeSim(12348, { features: { chaos: false } });
    spawnPopulation(sim.ctx, 40);
    sim.war.command.paused = true;
    sim.insurgency.paused = true;
    const f = sim.war.fronts[0];
    sim.war.breach(f);
    f.retakeAt = Infinity;
    const admin = sim.entities.list.find((c) => c.faction === 'admin')!;
    sim.war.setCode('red', admin);
    for (let t = 0; t < 60 * 60; t++) sim.step();
    expect(sim.war.stats.defected).toBe(0);
    expect(sim.entities.list.some((c) => c.brain instanceof DefectorBrain)).toBe(false);
  });
  test('красный код: в Управе гарнизон, остальные мобилизованные — звеньями на улицах; отбой — к службе', { timeout: 240_000 }, () => {
    const sim = makeSim(12348, { features: { chaos: true } });
    spawnPopulation(sim.ctx, 40);
    sim.war.command.paused = true;
    sim.insurgency.paused = true;
    const f = sim.war.fronts[0];
    sim.war.breach(f);
    f.heldSince = sim.war.now;
    f.retakeAt = Infinity;
    const admin = sim.entities.list.find((c) => c.faction === 'admin')!;
    expect(sim.war.setCode('red', admin)).toBeNull();
    for (let t = 0; t < 30 * 60; t++) sim.step();
    const S = sim.war.streets;
    const street = S.teams.flatMap((t) => t.members);
    const garrison = [...(sim.war as unknown as { mobilized: Set<Character> }).mobilized].filter((c) => c.alive && !S.has(c));
    console.log(`улицы: звеньев ${S.teams.length}, бойцов ${street.length}, в Управе ${garrison.length}; ${JSON.stringify(S.stats)}`);
    expect(garrison.length).toBeLessThanOrEqual(WAR.streets.garrison);
    expect(street.length).toBeGreaterThan(garrison.length);
    for (const t of S.teams) expect(t.members.length).toBeLessThanOrEqual(WAR.streets.teamSize);
    // Места звеньев — в городе, не в Управе и не на КПП; бойцы на местах (guard) или в бою.
    const spots = street.map((c) => (c.brain as CpBrain).rally).filter((p) => p !== null);
    expect(spots.length).toBe(street.length);
    for (const p of spots) {
      const k = sim.map.zoneAtWorld(p.x, p.y)?.kind;
      expect(k === 'nexus' || k === 'checkpoint' || k === 'outlands').toBe(false);
      expect(sim.map.levelAt(p.x, p.y)).toBe('city');
    }
    // Разные звенья — в разных местах, не все в одну кучу.
    expect(new Set(spots.map((p) => `${Math.round(p.x / 80)},${Math.round(p.y / 80)}`)).size).toBeGreaterThan(2);
    // Отбой красного — звенья распущены, места сняты.
    expect(sim.war.setCode('yellow', admin)).toBeNull();
    for (let t = 0; t < 5 * 60; t++) sim.step();
    expect(S.teams.length).toBe(0);
    for (const c of street) if (c.alive && c.brain instanceof CpBrain) expect(c.brain.rally).toBeNull();
  });

  test('красный код: не задерживают — окрик, не ушёл с улицы — огонь на поражение; без вакханалии — как раньше', { timeout: 120_000 }, () => {
    for (const chaos of [true, false]) {
      const sim = makeSim(12348, { features: { chaos } });
      spawnPopulation(sim.ctx, 20);
      sim.war.command.paused = true;
      sim.insurgency.paused = true;
      const admin = sim.entities.list.find((c) => c.faction === 'admin')!;
      expect(sim.war.setCode('red', admin)).toBeNull();
      const cp = sim.entities.list.find((c) => c.alive && c.brain instanceof CpBrain && c.faction === 'cp')!;
      const civ = sim.entities.list.find((c) => c.alive && c.faction === 'citizen' && !c.isPlayer)!;
      const W = sim.war;
      if (!chaos) {
        expect(W.redOrder(cp, civ, 'curfew')).toBe(false);
        expect(sim.ctx.combat.threat(cp, civ)).toBe(false);
        continue;
      }
      // Идёт в укрытие (горожанин в «укрыться») — подчиняется: окрик, но огня нет и после grace.
      const obedient = sim.entities.list.find((c) => c.alive && c.brain instanceof CitizenBrain && c !== civ && !c.isPlayer)!;
      (obedient.brain as CitizenBrain).fsm.change('shelter');
      expect(W.redOrder(cp, obedient, 'curfew')).toBe(true);
      // Стоит на улице и не уходит (мозг не ведёт его в укрытие).
      civ.brain = null;
      // Первый раз — окрик, огня нет.
      expect(W.redOrder(cp, civ, 'curfew')).toBe(true);
      expect(W.stats.warned).toBe(2);
      expect(W.marked.has(civ)).toBe(false);
      expect(sim.ctx.combat.threat(cp, civ)).toBe(false);
      // До grace — ещё ждут.
      for (let t = 0; t < (WAR.redFire.grace - 1) * 60; t++) sim.step();
      expect(W.redOrder(cp, civ, 'curfew')).toBe(true);
      expect(W.marked.has(civ)).toBe(false);
      // Не ушёл с улицы — огонь на поражение: враг для ВС, хоть и безоружный.
      for (let t = 0; t < 2 * 60; t++) sim.step();
      expect(W.redOrder(cp, civ, 'curfew')).toBe(true);
      expect(W.marked.has(civ)).toBe(true);
      expect(sim.ctx.combat.threat(cp, civ)).toBe(true);
      (obedient.brain as CitizenBrain).fsm.change('shelter');
      expect(W.redOrder(cp, obedient, 'curfew')).toBe(true);
      expect(W.marked.has(obedient)).toBe(false);
      // Разыскиваемый, грабитель — огонь сразу, без окрика.
      const thief = sim.entities.list.find((c) => c.alive && c.faction === 'citizen' && c !== civ && !c.isPlayer)!;
      expect(W.redOrder(cp, thief, 'theft')).toBe(true);
      expect(W.marked.has(thief)).toBe(true);
      // Отбой — отметки сняты.
      expect(W.setCode('yellow', admin)).toBeNull();
      for (let t = 0; t < 3 * 60; t++) sim.step();
      expect(W.marked.size).toBe(0);
      expect(sim.ctx.combat.threat(cp, civ)).toBe(false);
    }
  });

  test('красный код при вакханалии: за комендантский час не задерживают', { timeout: 240_000 }, () => {
    const sim = makeSim(7922, { features: { chaos: true } });
    spawnPopulation(sim.ctx, 40);
    sim.war.command.paused = true;
    sim.insurgency.paused = true;
    const admin = sim.entities.list.find((c) => c.faction === 'admin')!;
    expect(sim.war.setCode('red', admin)).toBeNull();
    const reasons: string[] = [];
    const order = sim.law.order.bind(sim.law);
    sim.law.order = (h, t, why) => {
      reasons.push(why);
      order(h, t, why);
    };
    for (let t = 0; t < 120 * 60; t++) sim.step();
    console.log(`красный код 120 с: окриков ${sim.war.stats.warned}, огонь ${sim.war.stats.marked}, приказов стоять ${reasons.length} (${reasons.join(',')})`);
    expect(reasons.filter((r) => r === 'curfew' || r === 'running' || r === 'wanted').length).toBe(0);
  });
  test('красный код при вакханалии: банды идут на налёты (склад, академия, лавки); без вакханалии — пережидают', { timeout: 240_000 }, () => {
    for (const chaos of [true, false]) {
      const sim = makeSim(12348, { features: { chaos } });
      spawnPopulation(sim.ctx, 40);
      sim.war.command.paused = true;
      sim.insurgency.paused = true;
      const admin = sim.entities.list.find((c) => c.faction === 'admin')!;
      expect(sim.war.setCode('red', admin)).toBeNull();
      const G = sim.ctx.gangs;
      const kinds = new Set<string>();
      for (let t = 0; t < 120 * 60; t++) {
        sim.step();
        for (const g of G.gangs) if (g.op?.kind === 'loot' && g.op.loot) kinds.add(g.op.loot.kind);
      }
      console.log(`налёты (chaos=${chaos}): ${JSON.stringify(G.stats)}; виды ${[...kinds].join(',')}`);
      if (!chaos) {
        expect(G.stats.loots).toBe(0);
        continue;
      }
      expect(G.stats.loots).toBeGreaterThanOrEqual(2);
      expect(kinds.size).toBeGreaterThanOrEqual(1);
    }
  });

  test('налёт: команда с мозгом дела идёт к объекту; добыча с каждого объекта — в общак, объект беднеет', { timeout: 120_000 }, () => {
    const sim = makeSim(12348, { features: { chaos: true } });
    spawnPopulation(sim.ctx, 40);
    sim.war.command.paused = true;
    sim.insurgency.paused = true;
    const admin = sim.entities.list.find((c) => c.faction === 'admin')!;
    sim.war.setCode('red', admin);
    sim.step();
    const G = sim.ctx.gangs;
    const g = G.gangs[0];
    const op = G.startOp(g, 'loot')!;
    expect(op?.kind).toBe('loot');
    expect(op.loot).toBeTruthy();
    expect(op.team.length).toBeGreaterThanOrEqual(GANGS.pairs.min);
    for (const c of op.team) expect(c.brain).toBeInstanceOf(GangOpBrain);
    const by = op.team[0];
    const stashN = () => g.stash.slots.reduce((n, q) => n + q.qty, 0);
    const probe = (t: Omit<LootTarget, 'key' | 'alt' | 'approach' | 'name'>): GangOp => ({ ...op, loot: { ...t, key: t.kind, alt: null, approach: null, name: t.kind }, hauls: 1 });
    // Склад Протектората: ящик со стеллажа — в общак.
    const A = sim.ctx.arsenal;
    if (A.present) {
      const crates = () => A.slots.filter((x) => x.crate).length;
      const c0 = crates();
      const n0 = stashN();
      expect(G.grab(probe({ kind: 'arsenal', at: A.hall!, shop: null }), by)).toBe(true);
      expect(crates()).toBe(c0 - 1);
      expect(stashN()).toBeGreaterThan(n0);
    }
    // Склад ТС: товар поштучно.
    const S = sim.ctx.supply;
    const stock = () => [...S.stock.values()].reduce((a, b) => a + b, 0);
    const s0 = stock();
    expect(G.grab(probe({ kind: 'depot', at: S.store ?? by, shop: null }), by)).toBe(true);
    expect(stock()).toBeLessThan(s0);
    // Лавка: с полок и из кассы.
    const shop = sim.ctx.shops.shops.find((x) => [...x.shelf.values()].some((n) => n > 0))!;
    const shelf = () => [...shop.shelf.values()].reduce((a, b) => a + b, 0);
    const h0 = shelf();
    const n1 = stashN();
    expect(G.grab(probe({ kind: 'shop', at: shop.front, shop }), by)).toBe(true);
    expect(shelf()).toBeLessThan(h0);
    expect(h0 - shelf()).toBeLessThanOrEqual(GANGS.red.shopTake);
    expect(stashN()).toBeGreaterThan(n1);
    // Академия: оружейная тира.
    const n2 = stashN();
    expect(G.grab(probe({ kind: 'academy', at: by, shop: null }), by)).toBe(true);
    expect(stashN()).toBeGreaterThan(n2);
    // Порции кончились — больше не берут.
    const done = probe({ kind: 'academy', at: by, shop: null });
    done.hauls = 0;
    expect(G.grab(done, by)).toBe(false);
  });
  test('налёт: путь — в обход ВС; ВС столпились у объекта — банда туда не идёт; полегла половина — отход', { timeout: 120_000 }, () => {
    const sim = makeSim(12348, { features: { chaos: true } });
    spawnPopulation(sim.ctx, 40);
    sim.war.command.paused = true;
    sim.insurgency.paused = true;
    const admin = sim.entities.list.find((c) => c.faction === 'admin')!;
    sim.war.setCode('red', admin);
    sim.step();
    const G = sim.ctx.gangs;
    const g = G.gangs[0];
    const fresh = () => ((G as unknown as { heatTime: number }).heatTime = -Infinity);
    // Цена пути: у бойца ВС — avoid.cost, вдали от всех ВС — 0.
    const cost = G.lootCost();
    const cp = sim.entities.list.find((c) => c.alive && c.fit && c.faction === 'cp' && !c.cadet)!;
    const nav = sim.nav;
    expect(cost(nav.nearestWalkable(cp.x, cp.y, 4))).toBe(GANGS.red.avoid.cost);
    let calm = -1;
    for (let k = 0; k < 2000; k++) {
      const i = nav.nearestWalkable(sim.ctx.rng.range(0, sim.map.width * sim.map.tileSize), sim.ctx.rng.range(0, sim.map.height * sim.map.tileSize), 4);
      if (i >= 0 && G.vsNear(nav.worldX(i), nav.worldY(i)) === 0) {
        calm = i;
        break;
      }
    }
    expect(calm).toBeGreaterThanOrEqual(0);
    expect(cost(calm)).toBe(0);
    // ВС столпились у объекта — пока не прождали своё (watch.patience), банда туда не идёт. Склад Протектората
    // (arsenal) не отсеивают и под охраной (идут редко: вес ÷ опасность) — проверяем склад снабжения и академию. Сперва
    // их ВС (инструкторы, кладовщики) — прочь: «тихий» объект банда выбирает (раньше это зависело от того, где в этот
    // миг оказались инструкторы академии).
    const kinds = ['depot', 'academy'] as const;
    const atOf = (k: (typeof kinds)[number]) => (k === 'depot' ? sim.ctx.supply.store : (sim.ctx.academy.counter ?? sim.ctx.academy.turnstile));
    const quiet = GANGS.red.avoid.r + GANGS.red.avoid.cell * 2;
    for (const c of [...sim.entities.list]) {
      if (c.faction !== 'cp' || c.cadet) continue;
      if (kinds.some((k) => { const p = atOf(k); return !!p && Math.hypot(c.x - p.x, c.y - p.y) < quiet; })) sim.entities.remove(c);
    }
    fresh();
    const picks = () => {
      const n: Record<string, number> = {};
      for (let i = 0; i < 300; i++) {
        const k = G.lootTarget(g)?.kind ?? '-';
        n[k] = (n[k] ?? 0) + 1;
      }
      return n;
    };
    const before = picks();
    const kind = [...kinds].sort((a, b) => (before[b] ?? 0) - (before[a] ?? 0))[0];
    expect(before[kind] ?? 0, `какой-то из объектов (${JSON.stringify(before)}) выбирают`).toBeGreaterThan(10);
    const at = atOf(kind)!;
    const guards = sim.entities.list.filter((c) => c.alive && c.fit && c.faction === 'cp' && !c.cadet).slice(0, 8);
    for (const c of guards) {
      c.x = at.x;
      c.y = at.y;
    }
    fresh();
    G.lootCost();
    expect(G.vsNear(at.x, at.y)).toBeGreaterThanOrEqual(guards.length);
    const after = picks();
    console.log(`${kind}: ${JSON.stringify(before)} → ${JSON.stringify(after)}`);
    expect(after[kind] ?? 0).toBe(0);
    // Налёт: полегла половина команды — сорван, команда расходится (stats.aborted).
    const op = G.startOp(g, 'loot')!;
    expect(op?.kind).toBe('loot');
    const lost = op.team.slice(0, Math.ceil(op.team.length / 2));
    for (const c of lost) sim.combat.damage(c, 9999, null);
    for (let t = 0; t < 120 && g.op === op; t++) sim.step();
    expect(G.stats.aborted).toBe(1);
    expect(g.op).toBeNull();
  });
  test('красный код: банда бросает мирное дело (дань) ради налётов; разыскиваемых берут в последнюю очередь', { timeout: 120_000 }, () => {
    const sim = makeSim(12348, { features: { chaos: true } });
    spawnPopulation(sim.ctx, 40);
    sim.war.command.paused = true;
    sim.insurgency.paused = true;
    const G = sim.ctx.gangs;
    // Банда с лавкой для дани в пределах досягаемости.
    const g = G.gangs.find((o) => sim.ctx.shops.shops.some((s) => s.vendorSpot && Math.hypot(s.front.x - o.hq.x, s.front.y - o.hq.y) < GANGS.ops.racket.seek))!;
    const op = G.startOp(g, 'racket')!;
    expect(op?.kind).toBe('racket');
    const admin = sim.entities.list.find((c) => c.faction === 'admin')!;
    sim.war.setCode('red', admin);
    sim.step();
    expect(g.op === op).toBe(false);
    for (const c of op.team) expect(c.brain instanceof GangOpBrain && c.brain.op === op).toBe(false);
    // Налёт: в команде сперва — не в розыске.
    if (g.op) (G as unknown as { endOp(g: unknown): void }).endOp(g);
    const free = G.members(g).filter((c) => c.profession === 'bandit' && c.fit && c.law.phase === 'none' && !(c.brain instanceof GangOpBrain));
    const wanted = free[0];
    sim.ctx.law.declare(wanted, 'attackCp');
    expect(wanted.law.wanted).toBeTruthy();
    const loot = G.startOp(g, 'loot')!;
    expect(loot?.kind).toBe('loot');
    if (loot.team.length < free.length) expect(loot.team).not.toContain(wanted);
  });
});
