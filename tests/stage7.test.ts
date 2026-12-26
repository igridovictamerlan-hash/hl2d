import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { AStar } from '../src/ai/AStar';
import { createCharacter } from '../src/entities/factory';
import type { Character } from '../src/entities/Character';
import { spawnPopulation, poiWorld, armySpec } from '../src/systems/Population';
import { spawnRole } from '../src/systems/Roster';
import { RebelBrain } from '../src/ai/brains/RebelBrain';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { ROSTER, COMMAND } from '../src/config/roster';
import { ELECTION } from '../src/config/election';
import { GANGS } from '../src/config/gangs';
import { randomAnchorAround, randomAnchorInZone } from '../src/ai/destinations';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { WAR } from '../src/config/war';
import { lineOfSight } from '../src/world/visibility';

type Sim = ReturnType<typeof makeSim>;

function run(sim: Sim, secs: number, until?: () => boolean): number {
  for (let t = 0; t < secs * 60; t++) {
    sim.step();
    if (until?.()) return t / 60;
  }
  return secs;
}

const zoneKind = (sim: Sim, x: number, y: number) => sim.map.zoneAtWorld(x, y)?.kind;

describe('пустошь и лагерь сопротивления', () => {
  test('от лагеря прямой путь по тропе к пустошам обоих КПП; люков два, ходят партизаны', () => {
    const sim = makeSim(12345);
    const camp = poiWorld(sim.ctx, 'rebel_camp')!;
    expect(zoneKind(sim, camp.x, camp.y)).toBe('rebel_camp');
    const astar = new AStar(sim.nav);
    const from = sim.nav.nearestWalkable(camp.x, camp.y, 4);
    for (const f of sim.war.fronts) {
      const to = sim.nav.nearestWalkable(f.exit.x, f.exit.y, 6);
      const path = astar.find(from, to);
      expect(path).not.toBeNull();
      // Путь идёт через пустошь, в город не заходит.
      for (const a of path!) {
        const k = sim.map.zones[sim.nav.zone[a]]?.kind;
        expect(['rebel_camp', 'wasteland', 'outlands', 'checkpoint']).toContain(k);
      }
    }
    expect(sim.map.hatches).toHaveLength(2);
    const p = createCharacter(sim.entities, sim.ctx.rng, 'rebel', 0, 0);
    p.profession = 'partisan';
    expect(sim.ctx.underground.canUse(p)).toBe(true);
    p.profession = 'rebel_soldier';
    expect(sim.ctx.underground.canUse(p)).toBe(false);
  });
});

describe('постоянный состав', () => {
  test('армия в лагере: глава, ветераны, солдаты, пиро, подрывник и HYDRA; резерв OTA; партизаны', () => {
    const sim = makeSim(12345);
    spawnPopulation(sim.ctx, 20);
    const army = sim.war.command.army;
    const count = (prof: string) => army.filter((c) => c.profession === prof).length;
    const want = new Map<string, number>();
    for (const [prof, n] of [...ROSTER.army, ...ROSTER.armyExtra, ...ROSTER.hydra]) want.set(prof, (want.get(prof) ?? 0) + n);
    for (const [prof, n] of want) expect(count(prof)).toBe(n);
    expect(sim.war.command.leader?.maxHealth).toBe(250);
    expect(sim.war.command.leader?.name).toBe(ROSTER.leaderName);
    for (const c of army) expect(zoneKind(sim, c.x, c.y)).toBe('rebel_camp');
    expect(sim.war.ota).toHaveLength(ROSTER.ota.reduce((n, [, k]) => n + k, 0));
    expect(sim.insurgency.garrison.every((c) => c.profession === 'partisan')).toBe(true);
    expect(sim.insurgency.garrison).toHaveLength(ROSTER.partisans);
    expect(sim.insurgency.agent?.profession).toBe('spec_agent');
    // У всех NPC — роль (по ней возвращаются после гибели).
    expect(sim.entities.list.filter((c) => !c.isPlayer && !c.role && c.profession !== 'cremator')).toHaveLength(0);
  });

  test('погибший возвращается на спавн своей стороны: боец — в лагерь, гражданин — в квартал', { timeout: 120_000 }, () => {
    const sim = makeSim(12345);
    spawnPopulation(sim.ctx, 20);
    sim.war.command.paused = true;
    const total = sim.entities.list.length;
    const soldier = sim.war.command.army.find((c) => c.profession === 'rebel_soldier')!;
    const civ = sim.entities.list.find((c) => c.faction === 'citizen' && c.role?.kind === 'citizen')!;
    const names = [soldier.name, civ.name];
    const kinds = [soldier.role!.kind, civ.role!.kind];
    sim.combat.damage(soldier, 1000, null);
    sim.combat.damage(civ, 1000, null);
    // По имени и виду роли: у бойца и горожанина могут совпасть имена.
    const find = () => names.map((n, i) => sim.entities.list.find((c) => c.alive && c.name === n && c.role?.kind === kinds[i]));
    // Где боец появился (потом он бродит по лагерю и может выйти на тропу у края).
    let spawnedIn: string | undefined;
    run(sim, Math.max(ROSTER.respawn.army, ROSTER.respawn.citizen) + 1, () => {
      const b = find()[0];
      if (b && spawnedIn === undefined) spawnedIn = zoneKind(sim, b.x, b.y);
      return false;
    });
    const back = find();
    expect(back[0]).toBeTruthy();
    expect(back[1]).toBeTruthy();
    expect(spawnedIn).toBe('rebel_camp');
    // Горожанин — снова горожанин (мог и попасть на проверку: тогда прежний мозг ждёт в law.savedBrain).
    expect(back[1]!.brain instanceof CitizenBrain || back[1]!.law.savedBrain instanceof CitizenBrain).toBe(true);
    // Новых персонажей сверх состава не появилось (санитар выходит сам, новый житель по притоку — когда граждан стало
    // меньше, например, кого-то наняли в ТС, — и новый подпольщик по вербовке взамен арестованного — не в счёт).
    expect(sim.entities.list.filter((c) => c.alive && c.profession !== 'cremator').length).toBeLessThanOrEqual(total + sim.roster.arrived + sim.insurgency.stats.recruits);
    // Вернулись оба (бойцы банд за это время могли подраться и тоже вернуться — не в счёт).
    expect(sim.roster.respawned).toBeGreaterThanOrEqual(2);
  });
});

describe('командование сопротивления', () => {
  test('глава выбирает КПП: большинство идёт туда тропой, отвлекающая группа — на второй', { timeout: 120_000 }, () => {
    const sim = makeSim(12345);
    spawnPopulation(sim.ctx, 20);
    const cmd = sim.war.command;
    // Между наступлениями армия в лагере (к КПП ходит разведка); наступление — сразу, не дожидаясь ночи.
    run(sim, 6);
    expect(cmd.offensive).toBeNull();
    cmd.launchOffensive();
    run(sim, 3);
    expect(cmd.stats.retargets).toBeGreaterThanOrEqual(1);
    const target = sim.war.fronts[cmd.target];
    // Отвлекающая группа — COMMAND.diversion бойцов на второй КПП, остальные — на КПП главы.
    const other = cmd.army.filter((c) => c.brain instanceof RebelBrain && c.brain.front !== target.index);
    expect(other.length).toBe(COMMAND.diversion);
    expect(other.every((c) => (c.brain as RebelBrain).mode === 'raid')).toBe(true);
    // Сколько бойцов главы разом было у его КПП (к концу минуты часть уже могла отойти ранеными).
    let peak = 0;
    for (let t = 0; t < 61 * 60; t++) {
      sim.step();
      if (t % 30) continue;
      peak = Math.max(peak, cmd.army.filter((c) => c.alive && (c.brain as RebelBrain).front === target.index && sim.war.frontAt(c.x, c.y) === target).length);
    }
    console.log(`у КПП главы (пик): ${peak}, отвлекают: ${other.length}`);
    expect(peak).toBeGreaterThanOrEqual(8);
    expect(other.length).toBeLessThan(cmd.army.length / 2);
  });

  test('наступление: между ними армия в лагере (к КПП — разведка); половина выбыла — отход в лагерь', { timeout: 120_000 }, () => {
    const sim = makeSim(12345);
    spawnPopulation(sim.ctx, 10);
    const cmd = sim.war.command;
    run(sim, 20);
    expect(cmd.offensive).toBeNull();
    expect(cmd.army.filter((c) => (c.brain as RebelBrain).mode !== 'camp').length).toBeLessThanOrEqual(COMMAND.scouts);
    cmd.launchOffensive(0);
    run(sim, 2);
    const o = cmd.offensive!;
    expect(o).not.toBeNull();
    expect(o.committed.size).toBeGreaterThanOrEqual(WAR.offensive.minReady);
    expect([...o.committed].every((c) => ['gather', 'raid'].includes((c.brain as RebelBrain).mode))).toBe(true);
    // Выбыла доля breakLoss наступавших — наступление сорвано, остальные отходят; следующее — не сразу.
    const men = [...o.committed].filter((c) => !c.isPlayer && c !== cmd.leader);
    for (const c of men.slice(0, Math.ceil(o.committed.size * WAR.offensive.breakLoss))) sim.combat.kill(c, null);
    run(sim, 2);
    expect(cmd.offensive).toBeNull();
    expect(cmd.stats.broken).toBe(1);
    expect(cmd.nextOffensive).toBeGreaterThan(cmd.now + WAR.offensive.interval[0] - 5);
    const alive = cmd.army.filter((c) => c.alive);
    // Отходят все, кроме разведки: между наступлениями к КПП снова ходят до COMMAND.scouts (как в начале теста).
    const out = alive.filter((c) => !['retreat', 'camp'].includes((c.brain as RebelBrain).mode));
    expect(out.length).toBeLessThanOrEqual(COMMAND.scouts);
    expect(out.every((c) => (c.brain as RebelBrain).mode === 'raid')).toBe(true);
  });

  test('клич главы: бойцы рядом идут за ним на штурм', { timeout: 60_000 }, () => {
    const sim = makeSim(12345);
    const f = sim.war.fronts[0];
    const spot = (k: number) => {
      const a = f.outlands[(k * 7) % f.outlands.length];
      return { x: sim.nav.worldX(a), y: sim.nav.worldY(a) };
    };
    const leader = spawnRole(sim.ctx, armySpec('rebel_leader', 'rebel_leader', 4), spot(0))!;
    const men = [1, 2, 3, 4].map((k) => spawnRole(sim.ctx, armySpec('rebel_soldier', 'rebel_raider', 0), spot(k))!);
    sim.war.command.target = 0;
    for (const c of [leader, ...men]) (c.brain as RebelBrain).march('gather');
    expect(sim.war.command.shout(leader)).toBeNull();
    expect(sim.war.command.shout(leader)).toMatch(/не готов/);
    run(sim, 1);
    for (const m of men) {
      if (Math.hypot(m.x - leader.x, m.y - leader.y) > COMMAND.rally.radius) continue;
      expect(sim.war.command.rallyFor(m)).toBe(leader);
      expect((m.brain as RebelBrain).mode).toBe('capture');
    }
  });
});

describe('выборы Коменданта', () => {
  test('Комендант погиб — выборы среди лоялистов, победитель занимает кабинет', { timeout: 120_000 }, () => {
    const sim = makeSim(12345);
    spawnPopulation(sim.ctx, 30);
    sim.war.command.paused = true;
    sim.insurgency.paused = true;
    // Пара лоялистов.
    const civ = sim.entities.list.filter((c) => c.faction === 'citizen').slice(0, 3);
    civ.forEach((c, i) => (c.loyalty = ELECTION.minLoyalty + 10 * (i + 1)));
    const admin = sim.entities.list.find((c) => c.faction === 'admin')!;
    sim.combat.damage(admin, 1000, null);
    const e = sim.ctx.elections.current!;
    expect(e).not.toBeNull();
    expect(e.candidates.length).toBeLessThanOrEqual(ELECTION.candidates);
    expect(e.candidates.every((c) => c.loyalty >= ELECTION.minLoyalty)).toBe(true);
    run(sim, ELECTION.duration + 2);
    expect(sim.ctx.elections.held).toBe(1);
    const next = sim.entities.list.filter((c) => c.alive && c.faction === 'admin');
    expect(next).toHaveLength(1);
    expect(e.candidates).toContain(next[0]);
    expect(e.votes.reduce((a, b) => a + b, 0)).toBeGreaterThan(5);
    // Старый не возрождается — только выборы.
    run(sim, 5);
    expect(sim.entities.list.filter((c) => c.alive && c.faction === 'admin')).toHaveLength(1);
  });
});

describe('бандиты', () => {
  test('NPC-бандит грабит прохожего в подворотне', { timeout: 240_000 }, () => {
    const sim = makeSim(12345);
    sim.war.command.paused = true;
    // Раздача рационов не открывается: очередь на площади уводит из подворотни и бандитов, и прохожих.
    sim.economy.timer = Infinity;
    let bandit = null as ReturnType<typeof spawnRole>;
    // Самый «жилой» пятачок карты: больше всего жилых якорей вокруг (подворотни, а не проспект).
    const res = sim.nav.walkable.filter((a) => zoneKind(sim, sim.nav.worldX(a), sim.nav.worldY(a)) === 'residential');
    let bestN = -1;
    let best = res[0];
    for (let i = 0; i < res.length; i += 25) {
      const x = sim.nav.worldX(res[i]);
      const y = sim.nav.worldY(res[i]);
      let n = 0;
      for (let j = 0; j < res.length; j += 5) if (Math.abs(sim.nav.worldX(res[j]) - x) < 200 && Math.abs(sim.nav.worldY(res[j]) - y) < 200) n++;
      if (n > bestN) {
        bestN = n;
        best = res[i];
      }
    }
    for (const a of [best]) {
      const at = { x: sim.nav.worldX(a), y: sim.nav.worldY(a) };
      bandit = spawnRole(sim.ctx, { kind: 'citizen', faction: 'citizen', profession: 'bandit', division: null, rank: 0, kit: 'bandit' }, at);
      // Ещё двое из той же шайки неподалёку: кто-то да найдёт прохожего в подворотне.
      for (let k = 0; k < 2; k++) {
        const b = randomAnchorAround(at, sim.ctx, 2, 5, new Set());
        if (b >= 0) spawnRole(sim.ctx, { kind: 'citizen', faction: 'citizen', profession: 'bandit', division: null, rank: 0, kit: 'bandit' }, { x: sim.nav.worldX(b), y: sim.nav.worldY(b) });
      }
      // Прохожие рядом, в тех же переулках.
      for (let k = 0; k < 24; k++) {
        const b = randomAnchorAround(at, sim.ctx, 1, 6, new Set());
        if (b < 0) continue;
        const v = spawnRole(sim.ctx, { kind: 'citizen', faction: 'citizen', profession: 'citizen', division: null, rank: 0, kit: 'citizen' }, { x: sim.nav.worldX(b), y: sim.nav.worldY(b) });
        // Сыты и при деньгах: грабить есть кого, в столовую им пока рано.
        if (v) {
          v.money = 50;
          v.hunger = 100;
        }
      }
      break;
    }
    expect(bandit).toBeTruthy();
    expect(bandit!.weapon).toBeNull();
    run(sim, 240, () => sim.crime.stats.robberies > 0);
    expect(sim.crime.stats.robberies).toBeGreaterThan(0);
    // Бандиты теперь — в бандах (config/gangs.ts): авторитет и 4–5 бойцов у каждой.
    expect(GANGS.members[0]).toBeGreaterThanOrEqual(4);
  });
});

describe('проходная КПП', () => {
  test('между двором D и проспектом — проходная: ни прямой видимости, ни прострела даже при открытой двери', () => {
    const sim = makeSim(12345);
    const { map, nav } = sim;
    const astar = new AStar(nav);
    const nexus = nav.nearestWalkable(poiWorld(sim.ctx, 'nexus_gate')!.x, poiWorld(sim.ctx, 'nexus_gate')!.y, 6);
    // Двери настежь: остаётся только «зигзаг» стены.
    map.doorClosed.fill(0);
    for (const f of sim.war.fronts) {
      expect(f.gatehouse).toBeGreaterThanOrEqual(0);
      expect(map.zones[f.gatehouse].kind).toBe('checkpoint');
      expect([f.shortZone, f.longZone, ...f.points.map((p) => p.zone)]).not.toContain(f.gatehouse);
      expect(f.gatePosts).toHaveLength(2);
      for (const p of f.gatePosts) expect(sim.war.frontAt(p.x, p.y)).toBe(f);
      // За проходной — город.
      expect(zoneKind(sim, f.apron.x, f.apron.y)).not.toBe('checkpoint');
      // Проспект за дверью (в 10 тайлах) не виден ни из одной точки внутреннего двора.
      const city = nav.walkable.filter((a) => {
        const x = nav.worldX(a), y = nav.worldY(a);
        return zoneKind(sim, x, y) === 'avenue' && Math.hypot(x - f.apron.x, y - f.apron.y) < 160;
      });
      expect(city.length).toBeGreaterThan(5);
      expect(f.points[1].floor.length).toBeGreaterThan(20);
      for (const a of f.points[1].floor) {
        for (const b of city) expect(lineOfSight(map, nav.worldX(a), nav.worldY(a), nav.worldX(b), nav.worldY(b))).toBe(false);
      }
      // Из ГЭС к постам КПП — через проходную.
      expect(astar.find(nexus, f.points[1].floor[0])).not.toBeNull();
    }
  });

  test('в проходной стоят RCT; погибший не возвращается — пост занимает выпускник академии', { timeout: 60_000 }, () => {
    const sim = makeSim(12345);
    spawnPopulation(sim.ctx, 20);
    sim.war.command.paused = true;
    const rct = sim.entities.list.filter((c) => c.role?.kind === 'gate');
    expect(rct).toHaveLength(sim.war.fronts.length * 2);
    for (const c of rct) {
      expect(c.faction).toBe('cp');
      expect(c.rank).toBe(0);
      expect(c.brain).toBeInstanceOf(CpBrain);
    }
    run(sim, 5);
    for (const c of rct) {
      const post = (c.brain as CpBrain).guardPost!;
      expect(Math.hypot(c.x - post.x, c.y - post.y)).toBeLessThan(40);
    }
    const name = rct[0].name;
    const post = (rct[0].brain as CpBrain).guardPost!;
    sim.combat.damage(rct[0], 1000, null);
    run(sim, ROSTER.respawn.gate + 1);
    // ВС не возрождаются: должность пустует, пока нет выпускника.
    expect(sim.entities.list.some((c) => c.alive && c.name === name)).toBe(false);
    expect(sim.staffing.vacancies('rct').some((v) => v.spec.kind === 'gate')).toBe(true);
    // Присяга курсанта — он встаёт на пост проходной.
    const cit = sim.entities.list.find((c) => c.alive && c.faction === 'citizen' && !c.isPlayer && c.profession === 'citizen')!;
    sim.academy.enroll(cit);
    cit.cadet!.passed = true;
    sim.academy.graduate(cit);
    expect(cit.role?.kind).toBe('gate');
    expect((cit.brain as CpBrain).guardPost).toEqual(post);
  });
});

describe('прорыв и уличная жизнь', () => {
  test('КПП прорван — армия рвётся в город через него, Протекторат ставит заслон; ВС и OTA возвращаются не сразу', () => {
    const sim = makeSim(12345);
    spawnPopulation(sim.ctx, 20);
    run(sim, 6);
    const first = sim.war.command.target;
    const f = sim.war.fronts[first];
    f.retakeAt = Infinity;
    sim.war.breach(f);
    expect(sim.war.command.target).toBe(first);
    run(sim, 3);
    expect(sim.war.cityPush).toBe(true);
    // Заслон у выхода из проходной: патрули ВС с местом в городе рядом с выходом.
    const block = [...sim.war.blockaders].filter((c) => c.brain instanceof CpBrain && c.brain.rally);
    expect(block.length).toBeGreaterThanOrEqual(3);
    for (const c of block) {
      const p = (c.brain as CpBrain).rally!;
      const away = [f.apron, ...f.cityExits].map((e) => Math.hypot(p.x - e.x, p.y - e.y));
      // У своего выхода, но ни под одной дверью.
      expect(Math.min(...away)).toBeLessThanOrEqual(WAR.blockade.radius[1]);
      expect(Math.min(...away)).toBeGreaterThanOrEqual(WAR.blockade.radius[0]);
    }
    // КПП отбит — заслон снимается.
    f.held = 0;
    f.owner = 'combine';
    run(sim, WAR.blockade.every + 1);
    expect(sim.war.blockaders.size).toBe(0);
    expect(ROSTER.respawn.guard).toBeGreaterThanOrEqual(60);
    expect(ROSTER.respawn.ota).toBeGreaterThan(ROSTER.respawn.guard);
  });

  test('жители болтают, греются у бочек, заходят домой, слушают обращение', { timeout: 180_000 }, () => {
    const sim = makeSim(12345);
    spawnPopulation(sim.ctx, 55);
    sim.war.command.paused = true;
    const st = sim.ctx.street;
    expect(st.barrels.length).toBeGreaterThanOrEqual(5);
    expect(st.homes.length).toBeGreaterThan(10);
    let longest = 0;
    for (let t = 0; t < 60 * 260; t++) {
      sim.step();
      for (const c of sim.entities.list) {
        const b = c.brain;
        if (b instanceof CitizenBrain && (b.fsm.current === 'chat' || b.fsm.current === 'barrel')) longest = Math.max(longest, b.fsm.time);
      }
    }
    console.log(`уличная жизнь: ${JSON.stringify(st.stats)}, дольше всего в одном занятии ${longest.toFixed(0)} с`);
    expect(st.stats.chats).toBeGreaterThan(5);
    // Жители живут по своим домам (многие — на проспекте), бочки во дворах — реже по пути.
    expect(st.stats.barrels).toBeGreaterThan(3);
    expect(st.stats.homes).toBeGreaterThan(5);
    expect(st.stats.listeners).toBeGreaterThan(3);
    // Никто не залипает в беседе или у бочки.
    expect(longest).toBeLessThan(120);
  });
});

describe('штурм звеньями и терминал кодов', () => {
  test('капт: штурмующие разбиты на звенья с разными полосами и проходами, укрытия не совпадают', { timeout: 60_000 }, () => {
    const sim = makeSim(12345);
    sim.war.command.paused = true;
    const f = sim.war.fronts[0];
    const men = [];
    for (let k = 0; k < 11; k++) {
      const a = f.outlands[(k * 5) % f.outlands.length];
      const c = spawnRole(sim.ctx, armySpec('rebel_soldier', 'rebel_raider', 0), { x: sim.nav.worldX(a), y: sim.nav.worldY(a) })!;
      (c.brain as RebelBrain).march('gather');
      men.push(c);
    }
    // Защитник в глубине двора (без него точка без гарнизона берётся сразу).
    const post = f.points[0].posts[0];
    const guard = createCharacter(sim.entities, sim.ctx.rng, 'cp', post.x, post.y);
    guard.maxHealth = guard.health = 1e9;
    run(sim, 1);
    sim.war.startCapture(f);
    // Отвлекающая группа ушла на второй КПП — звенья у штурмующих этот.
    const attackers = men.filter((c) => (c.brain as RebelBrain).mode === 'capture');
    expect(attackers.length).toBeGreaterThanOrEqual(8);
    const teams = attackers.map((c) => (c.brain as RebelBrain).team);
    const sizes = new Map<number, number>();
    for (const t of teams) sizes.set(t, (sizes.get(t) ?? 0) + 1);
    expect(teams.every((t) => t >= 0)).toBe(true);
    expect(sizes.size).toBe(Math.ceil(attackers.length / WAR.capture.teamSize));
    for (const n of sizes.values()) expect(n).toBeLessThanOrEqual(WAR.capture.teamSize);
    run(sim, 12);
    // Цели штурмующих разнесены: почти никто не идёт в одно укрытие с другим.
    const goals = attackers.map((c) => (c.brain as RebelBrain)).filter((b) => b.mode === 'capture' && b.goalAnchor >= 0).map((b) => ({ x: sim.nav.worldX(b.goalAnchor), y: sim.nav.worldY(b.goalAnchor) }));
    let close = 0;
    for (let i = 0; i < goals.length; i++) for (let j = i + 1; j < goals.length; j++) if (Math.hypot(goals[i].x - goals[j].x, goals[i].y - goals[j].y) < 24) close++;
    expect(goals.length).toBeGreaterThan(5);
    expect(close).toBeLessThanOrEqual(1);
  });

  test('терминал Коменданта: жёлтый и красный держатся до отбоя; жителю доступа нет', { timeout: 120_000 }, () => {
    const sim = makeSim(12345);
    sim.war.command.paused = true;
    expect(sim.map.poisOf('code_terminal')).toHaveLength(1);
    const desk = poiWorld(sim.ctx, 'nexus_desk')!;
    const admin = createCharacter(sim.entities, sim.ctx.rng, 'admin', desk.x, desk.y);
    const civ = createCharacter(sim.entities, sim.ctx.rng, 'citizen', desk.x, desk.y);
    const rct = createCharacter(sim.entities, sim.ctx.rng, 'cp', desk.x, desk.y, false, 0);
    expect(sim.war.setCode('red', civ)).toMatch(/Доступ/);
    expect(sim.war.setCode('yellow', rct)).toMatch(/Доступ/);
    expect(sim.war.setCode('yellow', admin)).toBeNull();
    expect(sim.war.code).toBe('yellow');
    run(sim, 90);
    expect(sim.war.code).toBe('yellow');
    expect(sim.war.setCode('red', admin)).toBeNull();
    expect(sim.war.code).toBe('red');
    expect(sim.war.curfew).toBe(true);
    run(sim, 150);
    expect(sim.war.code).toBe('red');
    expect(sim.war.setCode('green', admin)).toBeNull();
    expect(sim.war.code).toBe('green');
    expect(sim.war.curfew).toBe(false);
    // Включивший погиб — код снова по обстановке (тревогу снимает автоматический отбой).
    expect(sim.war.setCode('yellow', admin)).toBeNull();
    admin.alive = false;
    run(sim, 90);
    expect(sim.war.code).toBe('green');
  });
});

describe('штурм Управы', () => {
  test('все точки D у повстанцев — волна из внутреннего двора доходит до Управы', { timeout: 600_000 }, () => {
    // Исход штурма зависит от того, сколько армии успело к КПП и как лёг бой (ранения смертельны,
    // кровотечение), — смотрим шесть сидов: до Управы доходят в половине. Захват в мобилизованном
    // Управе (там весь силовой блок) — редкость; сам захват — в тесте ниже.
    let ok = 0;
    for (const seed of [12345, 777, 4242, 99, 2024, 31337]) {
      const sim = makeSim(seed);
      spawnPopulation(sim.ctx, 45);
      // Проверяем саму волну: OTA не выдвигаются к КПП и не отбивают точки (иначе исход решает бой у КПП).
      sim.war.reinforcements = false;
      run(sim, 5);
      for (const f of sim.war.fronts) {
        f.held = f.points.length;
        f.owner = 'rebels';
        f.capture = null;
      }
      // Точки взяты — гарнизоны дворов (часовые и медики) перебиты, как при настоящем капте;
      // иначе при красном коде они живыми уходят на оборону Управы.
      for (const c of sim.entities.list) {
        const k = c.role?.kind;
        if (c.alive && (k === 'guard' || k === 'medic')) sim.combat.damage(c, 99999, null, null, true);
      }
      // Наступление сразу (не ждём ночи): армия из лагеря идёт через прорванные КПП в город.
      sim.war.command.launchOffensive();
      let wave = false;
      let inside = 0;
      let progress = 0;
      let red = false;
      let rallied = false;
      run(sim, 240, () => {
        wave ||= sim.war.nexus.wave;
        red ||= sim.war.code === 'red';
        rallied ||= sim.entities.list.some((c) => c.alive && (c.brain as { rally?: unknown }).rally);
        inside = Math.max(inside, sim.war.nexus.rebels);
        progress = Math.max(progress, sim.war.nexus.progress);
        return sim.war.stats.nexusFalls > 0;
      });
      console.log(`сид ${seed}, штурм Управы: ${JSON.stringify(sim.war.stats)}, в Управе максимум ${inside}, захват ${progress.toFixed(0)} с, защитников ${sim.war.nexus.defenders}`);
      expect(wave).toBe(true);
      // Красный код — мобилизация: ВС с постов обороняют Управа; штурм отбит — код снова не красный.
      expect(red).toBe(true);
      expect(rallied).toBe(true);
      if (sim.war.code !== 'red') expect(sim.war.code).toBe('yellow');
      // Прорвавшиеся не топчутся у проходной — доходят до Управы.
      if (inside >= WAR.nexus.minAttackers) ok++;
    }
    expect(ok).toBeGreaterThanOrEqual(3);
  });

  test('штурмующих в Управе не меньше защитников — захват копится, выбили — убывает', () => {
    const sim = makeSim(12345);
    sim.war.command.paused = true;
    const men: Character[] = [];
    for (let k = 0; k < WAR.nexus.minAttackers; k++) {
      const a = randomAnchorInZone(sim.ctx, 'nexus');
      const r = spawnRole(sim.ctx, armySpec('rebel_soldier', 'rebel_raider', 0), { x: sim.nav.worldX(a), y: sim.nav.worldY(a) })!;
      (r.brain as RebelBrain).storm();
      men.push(r);
    }
    run(sim, 3);
    expect(sim.war.nexus.rebels).toBeGreaterThanOrEqual(WAR.nexus.minAttackers);
    const p = sim.war.nexus.progress;
    expect(p).toBeGreaterThan(0);
    for (const r of men) sim.combat.damage(r, 99999, null, null, true);
    run(sim, 1);
    expect(sim.war.nexus.progress).toBeLessThan(p);
  });

  test('Управа взят и Комендант мёртв — победа восстания, армия в лагерь, отбой, новая карта', () => {
    const sim = makeSim(12345);
    spawnPopulation(sim.ctx, 20);
    for (const f of sim.war.fronts) {
      f.held = f.points.length;
      f.owner = 'rebels';
    }
    const a = randomAnchorInZone(sim.ctx, 'nexus');
    const r = spawnRole(sim.ctx, armySpec('rebel_soldier', 'rebel_raider', 0), { x: sim.nav.worldX(a), y: sim.nav.worldY(a) })!;
    (r.brain as RebelBrain).storm();
    sim.war.nexus.fallen = true;
    // Управа взят, но Комендант жив — ещё не победа.
    sim.step();
    expect(sim.war.stats.victories).toBe(0);
    let restarted = false;
    sim.bus.on('restart', () => (restarted = true));
    for (const c of sim.entities.list) if (c.faction === 'admin') sim.combat.damage(c, 9999, null);
    sim.step();
    expect(sim.war.stats.victories).toBe(1);
    expect(sim.war.fronts.every((f) => f.held === 0 && f.owner === 'combine')).toBe(true);
    expect(sim.war.code).toBe('green');
    expect((r.brain as RebelBrain).mode).toBe('retreat');
    // Через restartDelay — новая карта (Game ловит 'restart').
    for (let t = 0; t < (WAR.nexus.restartDelay + 1) * 60 && !restarted; t++) sim.step();
    expect(restarted).toBe(true);
  });
});

describe('прочёсывание по тревоге', () => {
  test('патрули ищут вокруг места тревоги каждый в своей точке, а не толпой в одной', { timeout: 60_000 }, () => {
    const sim = makeSim(12345);
    spawnPopulation(sim.ctx, 20);
    sim.war.command.paused = true;
    // Банды и подполье не уводят патрули на свои тревоги — проверяется только расстановка по точкам.
    sim.ctx.gangs.paused = true;
    sim.ctx.insurgency.paused = true;
    const p = poiWorld(sim.ctx, 'plaza_center')!;
    sim.war.raiseAlarm(p.x, p.y, 'проверка');
    // Прочёсывание — пока группы не отвлеклись на задержания (ведущий с задержанным уводит своих).
    const searching = () => sim.entities.list.filter((c) => c.alive && c.brain instanceof CpBrain && c.brain.fsm.current === 'hunt' && c.brain.huntSpot >= 0);
    run(sim, 25, () => sim.ctx.time > 4 && searching().length >= 4);
    const hunters = searching();
    expect(hunters.length).toBeGreaterThanOrEqual(4);
    const spots = hunters.map((c) => (c.brain as CpBrain).huntSpot).map((a) => ({ x: sim.nav.worldX(a), y: sim.nav.worldY(a) }));
    let close = 0;
    for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) if (Math.hypot(spots[i].x - spots[j].x, spots[i].y - spots[j].y) < 24) close++;
    expect(close).toBeLessThanOrEqual(1);
  });
});
