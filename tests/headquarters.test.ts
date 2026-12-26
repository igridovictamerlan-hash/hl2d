import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { HQ } from '../src/config/headquarters';
import { WAR } from '../src/config/war';
import { CP_UNIT, cpUnit } from '../src/config/factions';
import { spawnRole } from '../src/systems/Roster';
import { agoWords } from '../src/systems/OfficerReview';
import { districtOf, gatesOf, hopsBetween } from '../src/systems/District';
import { dressIn } from '../src/systems/Gear';
import type { Affair } from '../src/systems/Headquarters';
import type { Character } from '../src/entities/Character';
import type { Corpse } from '../src/systems/CombatSystem';
import type { Evidence } from '../src/systems/Casework';

type Sim = ReturnType<typeof makeSim>;

function run(sim: Sim, seconds: number, until?: () => boolean): number {
  for (let t = 0; t < seconds * 60; t++) {
    sim.step();
    if (until?.()) return t / 60;
  }
  return seconds;
}

/** Пустой город: сектора и штаб включены, война и подполье стоят. */
function town(on = true, sceneWork = false): Sim {
  const sim = makeSim(777, { search: true, features: { sectors: true, hq: on, sceneWork } });
  sim.war.command.paused = true;
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  return sim;
}

/** Жилой участок, у которого есть соседи и не меньше min выходов из района вокруг, и его жилой сосед. */
function pair(sim: Sim, min = 3): { a: number; b: number } {
  const g = sim.ctx.sectors.grid;
  const home = (s: number): boolean => sim.map.zones[sim.nav.zone[g.center[s]]]?.kind === 'residential';
  for (let a = 0; a < g.count; a++) {
    if (!home(a) || g.near[a].length < 3) continue;
    const b = g.near[a].find(home);
    if (b === undefined) continue;
    const d = districtOf(g, [a, b], HQ.district.ring, HQ.link.hops, HQ.district.max);
    if (gatesOf(sim.nav, g, d, HQ.posts.min, HQ.posts.spacing).length >= min) return { a, b };
  }
  throw new Error('нет пары участков');
}

const at = (sim: Sim, s: number): { x: number; y: number } => {
  const c = sim.ctx.sectors.grid.center[s];
  return { x: sim.nav.worldX(c), y: sim.nav.worldY(c) };
};
const citizen = (sim: Sim, x: number, y: number, player = false): Character => createCharacter(sim.entities, sim.ctx.rng, 'citizen', x, y, player);
const unit = (sim: Sim, kind: 'patrol' | 'officer', x0: number, y0: number): Character => {
  const rank = kind === 'officer' ? CP_UNIT.ofc : CP_UNIT.pcu3;
  const n = sim.nav.nearestWalkable(x0, y0, 6);
  const x = sim.nav.worldX(n);
  const y = sim.nav.worldY(n);
  return spawnRole(sim.ctx, { kind, faction: 'cp', profession: null, division: cpUnit(rank).group, rank, kit: cpUnit(rank).kit }, { x, y })!;
};
/** Убить и «найти» тело (заметили ВС). */
function murder(sim: Sim, v: Character, killer: Character): Corpse {
  sim.combat.kill(v, killer);
  const k = sim.combat.corpses.find((c) => c.pid === v.pid)!;
  sim.ctx.hq.body(k);
  return k;
}
const casing = (sim: Sim, k: Corpse, serial: number): Evidence => ({ kind: 'casing', x: k.x, y: k.y, t: sim.ctx.law.now, weapon: 'usp', serial, of: k.pid, found: true });
/** Далеко от всех — убийца, которого никто не видит. */
function killer(sim: Sim, p: { x: number; y: number }): Character {
  const c = citizen(sim, p.x, p.y);
  c.inventory.add('usp', 1);
  c.weapon = 'usp';
  return c;
}

describe('штаб: связка убийств', () => {
  test('один вид оружия на соседних улицах — одно дело; гильзы из одного ствола — доказано; из разных — дела врозь', () => {
    const sim = town();
    const H = sim.ctx.hq;
    const { a, b } = pair(sim);
    const k = killer(sim, at(sim, a));
    const c1 = murder(sim, citizen(sim, at(sim, a).x, at(sim, a).y), k);
    expect(H.affairs.length).toBe(1);
    expect(H.affairs[0].link).toBe(0);
    const c2 = murder(sim, citizen(sim, at(sim, b).x, at(sim, b).y), k);
    // Второе убийство тем же видом оружия рядом — то же дело, связь «похоже».
    expect(H.affairs.length).toBe(1);
    expect(H.affairs[0].list.length).toBe(2);
    expect(H.affairs[0].link).toBe(1);
    // Следователь поднял гильзы: почерк один — доказано.
    H.evidence([casing(sim, c1, 77)]);
    expect(H.affairs[0].link).toBe(1);
    H.evidence([casing(sim, c2, 77)]);
    expect(H.affairs[0].link).toBe(2);
    // Третье — тем же видом, но из другого ствола: в своё дело.
    const other = killer(sim, at(sim, a));
    const c3 = murder(sim, citizen(sim, at(sim, a).x + 30, at(sim, a).y), other);
    expect(H.affairs.length).toBe(1);
    const n = H.affairs[0].list.length;
    // Связь уже доказана другими — эпизод остаётся, пока не разобрали; отдельное дело с мягкой связью — делится.
    H.evidence([casing(sim, c3, 99)]);
    expect(H.affairs[0].list.length).toBeGreaterThanOrEqual(n - 1);
  });

  test('мягкая связь, а стволы разные — дела разделяют', () => {
    const sim = town();
    const H = sim.ctx.hq;
    const { a, b } = pair(sim);
    const c1 = murder(sim, citizen(sim, at(sim, a).x, at(sim, a).y), killer(sim, at(sim, a)));
    const c2 = murder(sim, citizen(sim, at(sim, b).x, at(sim, b).y), killer(sim, at(sim, b)));
    expect(H.affairs.length).toBe(1);
    H.evidence([casing(sim, c1, 1), casing(sim, c2, 2)]);
    expect(H.affairs.length).toBe(2);
    expect(H.stats.split).toBe(1);
    expect(H.affairs.every((q) => q.list.length === 1)).toBe(true);
  });

  test('далеко друг от друга или другим оружием — разные дела; убитые ВС и повстанцы — не дела', () => {
    const sim = town();
    const H = sim.ctx.hq;
    const g = sim.ctx.sectors.grid;
    const { a, b } = pair(sim);
    const far = [...g.center.keys()].find((s) => hopsBetween(g, a, s, 8) < 0)!;
    const k = killer(sim, at(sim, a));
    murder(sim, citizen(sim, at(sim, a).x, at(sim, a).y), k);
    murder(sim, citizen(sim, at(sim, far).x, at(sim, far).y), k);
    expect(H.affairs.length).toBe(2);
    const knife = citizen(sim, at(sim, b).x, at(sim, b).y);
    knife.weapon = 'knife';
    murder(sim, citizen(sim, at(sim, b).x, at(sim, b).y), knife);
    expect(H.affairs.length).toBe(3);
    // Убил сам Протекторат — не дело.
    const cop = unit(sim, 'patrol', at(sim, b).x, at(sim, b).y);
    murder(sim, citizen(sim, at(sim, b).x + 20, at(sim, b).y), cop);
    expect(H.affairs.length).toBe(3);
  });

  test('экспертиза связала дела, а офицер уже работает по младшему — ведёт дальше объединённое', () => {
    const sim = town();
    const H = sim.ctx.hq;
    const g = sim.ctx.sectors.grid;
    const { a } = pair(sim);
    const far = [...g.center.keys()].find((s) => hopsBetween(g, a, s, 8) < 0)!;
    const k = killer(sim, at(sim, a));
    const c1 = murder(sim, citizen(sim, at(sim, a).x, at(sim, a).y), k);
    const c2 = murder(sim, citizen(sim, at(sim, far).x, at(sim, far).y), k);
    const [old, young] = H.affairs;
    H.lock(young, 'officer');
    const r = young.review!;
    expect(r.about).toBe(young);
    H.evidence([casing(sim, c1, 7), casing(sim, c2, 7)]);
    expect(H.affairs).toEqual([old]);
    expect(old.link).toBe(2);
    expect(old.review).toBe(r);
    expect(r.affair).toBe(old);
    expect(r.about).toBe(old);
  });
});

describe('штаб: район дела', () => {
  test('серия: район закрывают — у выходов встают люди, внутри ходит патруль; убийца убит — всё снимают, резерв сдаёт смену', { timeout: 60_000 }, () => {
    const sim = town();
    const H = sim.ctx.hq;
    const { a, b } = pair(sim);
    // Пятеро свободных патрульных рядом; на остальные посты — резерв из казармы.
    const g = sim.ctx.sectors.grid;
    for (const s of [a, b, ...g.near[a]].slice(0, 5)) unit(sim, 'patrol', at(sim, s).x, at(sim, s).y);
    const k = killer(sim, at(sim, a));
    k.brain = null;
    murder(sim, citizen(sim, at(sim, a).x, at(sim, a).y), k);
    run(sim, 2);
    // Одно убийство — района не закрывают.
    expect(H.affairs[0].stage).toBe('open');
    murder(sim, citizen(sim, at(sim, b).x, at(sim, b).y), k);
    // Убийца ушёл далеко — его никто не видит.
    const far = [...g.center.keys()].find((s) => hopsBetween(g, a, s, 10) < 0)!;
    k.x = at(sim, far).x;
    k.y = at(sim, far).y;
    k.weapon = null;
    run(sim, 2);
    const q = H.affairs[0];
    expect(q.stage).toBe('lock');
    expect(q.district.size).toBeGreaterThanOrEqual(4);
    expect(q.posts.length).toBeGreaterThanOrEqual(2);
    // Каждый пост — на границе района, внутри.
    for (const p of q.posts) expect(q.district.has(p.gate.from)).toBe(true);
    const t = run(sim, 60, () => q.ringAt >= 0);
    expect(t).toBeLessThan(60);
    const men = q.posts.flatMap((p) => p.spots.map((s) => s.holder)).filter((c): c is Character => !!c);
    expect(men.length).toBeGreaterThanOrEqual(q.posts.length - 1);
    for (const c of men) expect(c.brain instanceof CpBrain && c.brain.filterPost).toBe(true);
    expect(H.stats.reserve).toBeGreaterThan(0);
    const crew = sim.entities.list.filter((c) => c.reserve);
    expect(crew.length).toBeGreaterThan(0);
    // Точка внутри района — под штабом: поиск и квартал своих постов там не ставят.
    expect(H.holds(at(sim, a).x, at(sim, a).y)).toBe(true);
    expect(H.holds(at(sim, far).x, at(sim, far).y)).toBe(false);
    // Убит ВС: дело закрыто, посты сняты.
    sim.combat.kill(k, men[0]);
    run(sim, 2);
    expect(H.affairs.length).toBe(0);
    expect(men.every((c) => !(c.brain instanceof CpBrain) || c.brain.rally === null)).toBe(true);
    // Резерв возвращается в казарму и сдаёт смену.
    run(sim, HQ.reserve.giveUp + 20, () => !sim.entities.list.some((c) => c.reserve));
    expect(sim.entities.list.some((c) => c.reserve)).toBe(false);
    expect(H.stats.returned).toBe(crew.length);
  });

  test('постовой на выходе ставит конусы сам; пост сняли — собирают', { timeout: 60_000 }, () => {
    const sim = town(true, true);
    const H = sim.ctx.hq;
    const C = sim.ctx.cordons;
    const { a, b } = pair(sim);
    const g = sim.ctx.sectors.grid;
    for (const s of [a, b, ...g.near[a]].slice(0, 5)) unit(sim, 'patrol', at(sim, s).x, at(sim, s).y);
    const k = killer(sim, at(sim, a));
    k.brain = null;
    for (const s of [a, b]) murder(sim, citizen(sim, at(sim, s).x, at(sim, s).y), k);
    const far = [...g.center.keys()].find((s) => hopsBetween(g, a, s, 10) < 0)!;
    k.x = at(sim, far).x;
    k.y = at(sim, far).y;
    k.weapon = null;
    run(sim, 2);
    const q = H.affairs[0];
    expect(q.stage).toBe('lock');
    expect(q.posts.some((p) => p.coned)).toBe(false);
    run(sim, 45, () => q.posts.some((p) => C.of(p)?.phase === 'up'));
    const p = q.posts.find((o) => C.of(o)?.phase === 'up')!;
    const kit = C.of(p)!;
    expect(kit.pieces.every((o) => o.kind === 'cone' && o.state === 'up')).toBe(true);
    // Поставил — снова на посту.
    run(sim, 6, () => p.spots.some((s) => (s.holder?.brain as CpBrain | undefined)?.fsm.current === 'guard'));
    expect(p.spots.some((s) => (s.holder?.brain as CpBrain | undefined)?.fsm.current === 'guard')).toBe(true);
    H.lift(q, 'cold');
    expect(C.kits.includes(kit)).toBe(true);
    run(sim, 40, () => !C.kits.includes(kit));
    expect(C.kits.includes(kit)).toBe(false);
    expect(C.stats.vanished).toBe(0);
  });

  test('люди на постах района не потеряны для штата: погиб часовой заставы — его можно назначить, на улицу выйдет другой', () => {
    const sim = town();
    const H = sim.ctx.hq;
    const { a, b } = pair(sim);
    const g = sim.ctx.sectors.grid;
    for (const s of [a, b, ...g.near[a]].slice(0, 4)) unit(sim, 'patrol', at(sim, s).x, at(sim, s).y);
    const k = killer(sim, at(sim, a));
    k.brain = null;
    murder(sim, citizen(sim, at(sim, a).x, at(sim, a).y), k);
    murder(sim, citizen(sim, at(sim, b).x, at(sim, b).y), k);
    k.x = k.y = 0;
    k.weapon = null;
    run(sim, 40, () => H.affairs[0].posts.some((p) => p.spots.some((s) => s.holder && !s.holder.reserve && (s.holder.brain as CpBrain).fsm.current === 'guard')));
    const spot = H.affairs[0].posts.flatMap((p) => p.spots).find((s) => s.holder && !s.holder.reserve && (s.holder.brain as CpBrain).fsm.current === 'guard')!;
    expect(spot).toBeTruthy();
    const man = spot.holder!;
    expect((man.brain as CpBrain).rally).toBe(spot.pos);
    expect(sim.ctx.staffing.free(man)).toBe(true);
    // Назначили на другую должность — новый мозг: место на посту свободно, встаёт другой.
    man.brain = new CpBrain(man, sim.ctx, { post: { x: man.x, y: man.y }, facing: 0 });
    run(sim, 2);
    expect(H.holder(man)).toBe(false);
    expect(spot.holder).not.toBe(man);
  });

  test('КПП прорван — патрульных с постов района берут в заслон у проходной', () => {
    const sim = town();
    const H = sim.ctx.hq;
    const { a, b } = pair(sim);
    const g = sim.ctx.sectors.grid;
    for (const s of [a, b, ...g.near[a]].slice(0, 5)) unit(sim, 'patrol', at(sim, s).x, at(sim, s).y);
    const k = killer(sim, at(sim, a));
    k.brain = null;
    murder(sim, citizen(sim, at(sim, a).x, at(sim, a).y), k);
    murder(sim, citizen(sim, at(sim, b).x, at(sim, b).y), k);
    k.x = k.y = 0;
    k.weapon = null;
    const mine = (): Character[] => sim.entities.list.filter((c) => H.holder(c) && !c.reserve);
    run(sim, 40, () => mine().length > 1);
    const men = mine();
    expect(men.length).toBeGreaterThan(1);
    const f = sim.war.fronts[0];
    sim.war.reinforcements = true;
    f.owner = 'rebels';
    f.held = f.points.length;
    run(sim, WAR.blockade.every + 1);
    const { blockaders } = sim.war as unknown as { blockaders: Set<Character> };
    for (const c of men) expect(blockaders.has(c)).toBe(true);
    run(sim, HQ.every + 0.1);
    for (const c of men) expect(H.holder(c)).toBe(false);
  });

  test('рядом бьют наших, а свободных нет — патрульный с поста бежит на помощь, на пост встаёт другой', () => {
    const sim = town();
    const H = sim.ctx.hq;
    const { a, b } = pair(sim);
    const g = sim.ctx.sectors.grid;
    for (const s of [a, b, ...g.near[a]].slice(0, 5)) unit(sim, 'patrol', at(sim, s).x, at(sim, s).y);
    const k = killer(sim, at(sim, a));
    k.brain = null;
    murder(sim, citizen(sim, at(sim, a).x, at(sim, a).y), k);
    murder(sim, citizen(sim, at(sim, b).x, at(sim, b).y), k);
    k.x = k.y = 0;
    k.weapon = null;
    const walker = (c: Character | null): c is Character => !!c && !c.reserve && (c.brain as CpBrain).fsm.current === 'guard';
    run(sim, 40, () => H.affairs[0].posts.some((p) => p.spots.some((s) => walker(s.holder))));
    const spot = H.affairs[0].posts.flatMap((p) => p.spots).find((s) => walker(s.holder))!;
    expect(spot).toBeTruthy();
    const man = spot.holder!;
    expect((man.brain as CpBrain).canRespond(3)).toBe(false);
    // Далеко — остаётся на посту; рядом — снимают, и он снова в распоряжении рации.
    expect(H.lend(man.x + HQ.posts.lend * 3, man.y, 5)).not.toContain(man);
    expect(H.holder(man)).toBe(true);
    expect(H.lend(man.x + 200, man.y, 1)).toEqual([man]);
    expect(H.holder(man)).toBe(false);
    expect((man.brain as CpBrain).canRespond(3)).toBe(true);
    // Резерв из казармы с кольца не снимают.
    for (const c of H.lend(man.x, man.y, 20)) expect(c.reserve).toBe(false);
  });

  test('убиты сотрудники, а резерв уже у другого дела — постовых снимают оттуда', () => {
    const sim = town();
    const H = sim.ctx.hq;
    const g = sim.ctx.sectors.grid;
    // Районы с многими выходами: на оба резерва не хватает.
    const { a, b } = pair(sim, 6);
    const k = killer(sim, at(sim, a));
    k.brain = null;
    murder(sim, citizen(sim, at(sim, a).x, at(sim, a).y), k);
    murder(sim, citizen(sim, at(sim, b).x, at(sim, b).y), k);
    k.x = k.y = 0;
    k.weapon = null;
    const first = H.affairs[0];
    const held = (): number => first.posts.flatMap((p) => p.spots).filter((s) => s.holder).length;
    run(sim, 45, () => first.posts.length > 0 && first.posts.flatMap((p) => p.spots).every((s) => s.holder && (s.holder.brain as CpBrain).fsm.current === 'guard'));
    const had = held();
    expect(had).toBeGreaterThan(4);
    // Второе место — не рядом, но и не на другом конце города.
    const p = at(sim, a);
    const c = [...g.center.keys()].find((s) => {
      const q = at(sim, s);
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      const wide = (): boolean => gatesOf(sim.nav, g, districtOf(g, [s], HQ.district.ringStorm, HQ.link.hops, HQ.district.maxStorm), HQ.posts.min, HQ.posts.spacing).length >= 6;
      return wide() && sim.map.zones[sim.nav.zone[g.center[s]]]?.kind === 'residential' && !first.district.has(s) && d > 1600 && d < HQ.posts.seek * 0.9 && !g.near[s].some((n) => first.district.has(n));
    })!;
    expect(c).toBeGreaterThanOrEqual(0);
    const k2 = killer(sim, at(sim, c));
    k2.brain = null;
    for (const d of [0, 30]) sim.combat.kill(unit(sim, 'patrol', at(sim, c).x + d, at(sim, c).y), k2);
    k2.x = k2.y = 0;
    k2.weapon = null;
    run(sim, 14);
    const storm = H.affairs.find((q) => q.storm)!;
    expect(storm).toBeTruthy();
    expect(storm).not.toBe(first);
    expect(H.stats.borrowed).toBeGreaterThan(0);
    expect(held()).toBeLessThan(had);
    expect(storm.posts.flatMap((q) => q.spots).filter((s) => s.holder).length).toBeGreaterThan(2);
  });

  test('красный код — район открывают: люди нужны войне', () => {
    const sim = town();
    const H = sim.ctx.hq;
    const { a, b } = pair(sim);
    unit(sim, 'patrol', at(sim, a).x, at(sim, a).y);
    const k = killer(sim, at(sim, a));
    k.brain = null;
    murder(sim, citizen(sim, at(sim, a).x, at(sim, a).y), k);
    murder(sim, citizen(sim, at(sim, b).x, at(sim, b).y), k);
    run(sim, 2);
    expect(H.affairs[0].stage).toBe('lock');
    sim.war.code = 'red';
    run(sim, 1.5);
    expect(H.affairs.every((q) => q.stage !== 'lock')).toBe(true);
    expect(sim.entities.list.every((c) => !(c.brain instanceof CpBrain) || c.brain.rally === null)).toBe(true);
    expect(H.reviews.list.length).toBe(0);
  });
});

describe('штаб: убиты сотрудники', () => {
  test('двое убитых рядом — «шторм»: район шире, посты, спецназ идёт прочёсывать; один — нет', { timeout: 60_000 }, () => {
    const sim = town();
    sim.ctx.response.enabled = true;
    const H = sim.ctx.hq;
    const R = sim.ctx.response;
    const { a, b } = pair(sim);
    for (const t of R.teams) {
      for (let i = 0; i < 4; i++) {
        const p = R.bunkSpots[i] ?? at(sim, a);
        const rank = CP_UNIT.su3;
        const c = spawnRole(sim.ctx, { kind: 'swat', faction: 'cp', profession: null, division: cpUnit(rank).group, rank, kit: cpUnit(rank).kit, squad: t.id } as never, p)!;
        if (!t.members.includes(c)) t.members.push(c);
      }
    }
    const k = killer(sim, at(sim, a));
    k.brain = null;
    const v1 = unit(sim, 'patrol', at(sim, a).x, at(sim, a).y);
    const v2 = unit(sim, 'patrol', at(sim, b).x, at(sim, b).y);
    sim.combat.kill(v1, k);
    run(sim, 1.5);
    expect(H.affairs[0].storm).toBe(false);
    sim.combat.kill(v2, k);
    k.x = 0;
    k.weapon = null;
    run(sim, 2);
    const q = H.affairs[0];
    expect(q.storm).toBe(true);
    expect(q.stage).toBe('lock');
    expect(H.cops(q)).toBe(2);
    expect(H.teams(q).length).toBe(HQ.swat.teams);
    // Группа дошла до района и работает по заданиям.
    run(sim, 45, () => R.stats.houses > 0 || H.teams(q)[0]?.phase === 'look');
    const t = H.teams(q)[0];
    expect(t).toBeTruthy();
    expect(['comb', 'look', 'clear']).toContain(t.phase);
    // Видели на другом конце города — район и группу разворачивают туда (дом, в который вошла, дочистит).
    run(sim, 60, () => t.phase === 'comb' || t.phase === 'look');
    const g = sim.ctx.sectors.grid;
    const far = [...g.center.keys()].find((s) => !q.district.has(s) && sim.map.zones[sim.nav.zone[g.center[s]]]?.kind === 'residential' && Math.hypot(at(sim, s).x - at(sim, a).x, at(sim, s).y - at(sim, a).y) > 1500)!;
    q.trail = { x: at(sim, far).x, y: at(sim, far).y, t: sim.ctx.law.now, dir: null, how: 'seen' };
    H.shift(q);
    expect(q.district.has(far)).toBe(true);
    run(sim, 1);
    expect(H.teams(q)).toContain(t);
    expect(Math.hypot(t.task!.x - at(sim, far).x, t.task!.y - at(sim, far).y)).toBeLessThan(1);
    // Отбой — группа домой.
    H.lift(q, 'watch');
    expect(H.teams(q).length).toBe(0);
    expect(t.phase).toBe('return');
    // Прошло время, и по тому же делу убит ещё один сотрудник — спецназ вызывают снова.
    q.stormAt -= HQ.swat.max + 10;
    sim.combat.kill(unit(sim, 'patrol', at(sim, b).x, at(sim, b).y), k);
    run(sim, 2);
    expect(q.stage).toBe('lock');
    expect(sim.ctx.law.now - q.stormAt).toBeLessThan(5);
    expect(H.teams(q).length).toBeGreaterThan(0);
  });
});

describe('штаб: офицер на красном участке', () => {
  test('красный участок без преступника: офицер едет, слушает доклад, закрывает — цвет гаснет сразу', { timeout: 60_000 }, () => {
    const sim = town();
    const H = sim.ctx.hq;
    const S = sim.ctx.sectors;
    const { a, b } = pair(sim);
    const o = unit(sim, 'officer', at(sim, b).x, at(sim, b).y);
    const u = unit(sim, 'patrol', at(sim, a).x + 60, at(sim, a).y);
    // ВС сами положили троих налётчиков: участок красный, преступления больше нет.
    for (let i = 0; i < 3; i++) sim.combat.kill(citizen(sim, at(sim, a).x + i * 6, at(sim, a).y), u);
    sim.step();
    run(sim, 1.2);
    expect(S.levelOf(a)).toBeGreaterThanOrEqual(3);
    expect(H.reviews.of(a)).toBeTruthy();
    expect(H.reviews.of(a)!.officer).toBe(o);
    expect((o.brain as CpBrain).fsm.current).toBe('review');
    const t = run(sim, 80, () => S.levelOf(a) === 0);
    expect(t).toBeLessThan(80);
    expect(H.reviews.stats.arrived).toBe(1);
    // Докладывает наряд; охранник офицера — тоже наряд.
    expect(H.reviews.stats.heard).toBeGreaterThan(0);
    expect(H.reviews.stats.clear).toBe(1);
    expect(H.reviews.list.length).toBe(0);
    // Офицер свободен.
    run(sim, 1);
    expect((o.brain as CpBrain).review).toBeNull();
    expect((o.brain as CpBrain).fsm.current).not.toBe('review');
  });

  test('посты сняты, патрули ещё ходят: новая стрельба на том же месте — снова едет офицер, прежнее дело не трогает', { timeout: 60_000 }, () => {
    const sim = town();
    const H = sim.ctx.hq;
    const S = sim.ctx.sectors;
    const { a, b } = pair(sim);
    unit(sim, 'officer', at(sim, b).x, at(sim, b).y);
    const k = killer(sim, at(sim, a));
    k.brain = null;
    murder(sim, citizen(sim, at(sim, a).x, at(sim, a).y), k);
    k.x = k.y = 0;
    k.weapon = null;
    const q = H.affairs[0];
    H.lock(q, 'officer');
    H.reviews.timeout(q);
    expect(q.stage).toBe('watch');
    expect(S.levelOf(a)).toBe(0);
    expect(H.reviews.of(a)).toBeNull();
    const u = unit(sim, 'patrol', at(sim, a).x + 60, at(sim, a).y);
    for (let i = 0; i < 3; i++) sim.combat.kill(citizen(sim, at(sim, a).x + i * 6, at(sim, a).y), u);
    sim.step();
    run(sim, 1.2);
    expect(S.levelOf(a)).toBeGreaterThanOrEqual(3);
    expect(H.reviews.of(a)).toBeTruthy();
    expect(H.reviews.of(a)!.affair).toBeNull();
    expect(run(sim, 80, () => S.levelOf(a) === 0)).toBeLessThan(80);
    expect(H.reviews.stats.arrived).toBe(1);
    expect(q.stage).toBe('watch');
  });

  test('след свежий — «он ещё здесь»: участок держат красным и закрывают район; след остыл — «ушёл», цвет снят, посты сняты', { timeout: 60_000 }, () => {
    const sim = town();
    const H = sim.ctx.hq;
    const S = sim.ctx.sectors;
    const { a, b } = pair(sim);
    unit(sim, 'officer', at(sim, a).x + 40, at(sim, a).y);
    const k = killer(sim, at(sim, a));
    k.brain = null;
    // Два тела на одном участке одним стволом.
    murder(sim, citizen(sim, at(sim, a).x, at(sim, a).y), k);
    murder(sim, citizen(sim, at(sim, a).x + 14, at(sim, a).y), k);
    k.x = at(sim, b).x;
    k.weapon = null;
    const q = H.affairs[0];
    run(sim, 60, () => q.review?.phase === 'hold');
    expect(q.review?.phase).toBe('hold');
    expect(q.review!.hiding).toBe(true);
    expect(q.stage).toBe('lock');
    run(sim, 1);
    expect(S.levelOf(a)).toBeGreaterThanOrEqual(HQ.review.from);
    // Давно никто не видел: след остыл, срок закрытия вышел — офицер отпускает район.
    q.trail.t = sim.ctx.law.now - 1200;
    q.lockedAt = sim.ctx.law.now - HQ.lock.min - 5;
    q.review!.again = 0;
    // Свидетель по дороге может сказать «видел» — след всё равно старый.
    const cold = q.trail.t;
    run(sim, 60, () => {
      q.trail.t = cold;
      return q.stage !== 'lock';
    });
    expect(q.stage).toBe('watch');
    expect(q.posts.length).toBe(0);
    expect(S.levelOf(a)).toBe(0);
    expect(H.reviews.stats.gone).toBe(1);
  });

  test('офицеров нет — штаб решает по докладам; жёлтый участок закрывает любой наряд рядом', { timeout: 60_000 }, () => {
    const sim = town();
    const H = sim.ctx.hq;
    const S = sim.ctx.sectors;
    const { a } = pair(sim);
    const u = unit(sim, 'patrol', at(sim, a).x + 60, at(sim, a).y);
    sim.combat.kill(citizen(sim, at(sim, a).x, at(sim, a).y), u);
    run(sim, 1);
    expect(S.levelOf(a)).toBe(1);
    expect(H.reviews.list.length).toBe(0);
    // Держим наряд на месте: докладывает «чисто», цвет снят раньше, чем участок остыл бы сам.
    u.brain = null;
    const b2 = new CpBrain(u, sim.ctx, { post: { x: u.x, y: u.y }, facing: 0, duty: 'post' });
    u.brain = b2;
    expect(Math.hypot(u.x - at(sim, a).x, u.y - at(sim, a).y)).toBeLessThan(HQ.calm.near);
    const t = run(sim, 60, () => S.levelOf(a) === 0);
    expect(t).toBeLessThan(HQ.calm.quiet + HQ.calm.settle + 6);
    expect(H.reviews.stats.calm).toBe(1);
  });
});

describe('штаб: видели за кольцом', () => {
  test('район, посты и офицер — на новое место, прежний участок гаснет; узнали далеко — закрывают там, а не у старого убийства', { timeout: 60_000 }, () => {
    const sim = town();
    const H = sim.ctx.hq;
    const S = sim.ctx.sectors;
    const g = S.grid;
    const { a, b } = pair(sim);
    const p = at(sim, a);
    unit(sim, 'officer', p.x + 40, p.y);
    const k = killer(sim, p);
    k.brain = null;
    murder(sim, citizen(sim, p.x, p.y), k);
    murder(sim, citizen(sim, at(sim, b).x, at(sim, b).y), k);
    k.x = k.y = 0;
    k.weapon = null;
    const q = H.affairs[0];
    run(sim, HQ.lock.shift + 2);
    expect(q.stage).toBe('lock');
    expect(q.district.has(a)).toBe(true);
    // Сотрудник видит его на другом конце города.
    const far = [...g.center.keys()].find((s) => sim.map.zones[sim.nav.zone[g.center[s]]]?.kind === 'residential' && hopsBetween(g, a, s, 8) < 0 && Math.hypot(at(sim, s).x - p.x, at(sim, s).y - p.y) > 1800)!;
    const f = at(sim, far);
    const eye = unit(sim, 'patrol', f.x, f.y);
    eye.brain = null;
    // Рядом и лицом к нему: видит наверняка.
    const watched = (x: number, y: number): void => {
      const n = sim.nav.nearestWalkable(x, y, 6);
      k.x = sim.nav.worldX(n);
      k.y = sim.nav.worldY(n);
      const from = sim.nav.walkable.find((m) => {
        const d = Math.hypot(sim.nav.worldX(m) - k.x, sim.nav.worldY(m) - k.y);
        if (d < 30 || d > 90) return false;
        eye.x = sim.nav.worldX(m);
        eye.y = sim.nav.worldY(m);
        eye.facing = Math.atan2(k.y - eye.y, k.x - eye.x);
        return sim.ctx.law.canSee(eye, k);
      });
      expect(from).toBeDefined();
    };
    k.hostile = true;
    watched(f.x, f.y);
    const old = q.review!;
    run(sim, 3);
    expect(H.stats.shifts).toBe(1);
    expect(q.district.has(S.sectorAt(k.x, k.y))).toBe(true);
    expect(q.district.has(a)).toBe(false);
    for (const w of q.posts) expect(q.district.has(S.sectorAt(w.spots[0].pos.x, w.spots[0].pos.y))).toBe(true);
    expect(old.closed).toBe(true);
    expect(S.levelOf(a)).toBe(0);
    expect(q.review!.sectors.has(S.sectorAt(k.x, k.y))).toBe(true);
    expect(Math.hypot(q.review!.at.x - k.x, q.review!.at.y - k.y)).toBeLessThan(1);
    // Прежние места — уже не этого дела: загорятся снова — у них будет своя проверка.
    expect(H.affairAt(a)).toBe(null);
    expect(H.affairAt(S.sectorAt(k.x, k.y))).toBe(q);
    // Стоит там же — район на месте.
    run(sim, HQ.lock.shift + 3);
    expect(H.stats.shifts).toBe(1);
    // Район сняли, прошло время — его снова видят у первого места и закрывают уже там.
    H.lift(q, 'cold');
    watched(p.x, p.y);
    run(sim, 2);
    H.lock(q, 'officer');
    expect(q.district.has(S.sectorAt(k.x, k.y))).toBe(true);
  });
});

describe('штаб: доклад', () => {
  test('каждый говорит не больше двух фактов, остальное — следующий; дважды не повторяют', { timeout: 60_000 }, () => {
    const sim = town();
    const H = sim.ctx.hq;
    const { a, b } = pair(sim);
    const p = at(sim, a);
    unit(sim, 'officer', p.x + 40, p.y);
    for (const d of [70, 100, 130]) unit(sim, 'patrol', p.x + d, p.y);
    const k = killer(sim, p);
    k.brain = null;
    murder(sim, citizen(sim, p.x, p.y), k);
    murder(sim, citizen(sim, p.x + 14, p.y), k);
    k.x = at(sim, b).x;
    k.weapon = null;
    const said: { who: number; text: string }[] = [];
    const seen = new WeakSet<object>();
    const q = H.affairs[0];
    run(sim, 70, () => {
      for (const c of sim.entities.list) {
        const s = c.speech as { text?: string } | null | undefined;
        if (s && typeof s === 'object' && s.text && !seen.has(s)) {
          seen.add(s);
          if (c === q.review?.teller) said.push({ who: c.id, text: s.text });
        }
      }
      return q.review?.phase === 'hold' || q.stage === 'watch';
    });
    expect(H.reviews.stats.heard).toBeGreaterThanOrEqual(2);
    const facts = said.map((s) => s.text);
    expect(new Set(facts).size).toBe(facts.length);
    // Первым делом — сколько убитых.
    expect(facts.some((t) => /Убитых/.test(t))).toBe(true);
    expect(facts.length).toBeGreaterThanOrEqual(3);
  });
});

describe('штаб: розыск', () => {
  test('потеряли из виду — огонь с первого взгляда снят, но в розыске; переоделся — узнают вдвое ближе; узнали со стволом — снова враг', { timeout: 60_000 }, () => {
    const sim = town();
    const H = sim.ctx.hq;
    const { a, b } = pair(sim);
    const p = citizen(sim, at(sim, a).x, at(sim, a).y, true);
    dressIn(p, 'coat');
    p.inventory.add('usp', 1);
    p.weapon = 'usp';
    const v = unit(sim, 'patrol', at(sim, a).x + 50, at(sim, a).y);
    p.hostile = true;
    sim.ctx.law.declare(p, 'attackCp');
    sim.combat.kill(v, p);
    p.weapon = null;
    p.x = at(sim, b).x;
    p.y = at(sim, b).y;
    run(sim, HQ.lose.after - 4);
    expect(p.hostile).toBe(true);
    run(sim, 8);
    expect(p.hostile).toBe(false);
    expect(p.law.wanted).toBe(true);
    expect(H.stats.lost).toBe(1);
    expect(H.faceMul(p)).toBe(1);
    // Сменил верх — ориентировка не та.
    const worn = sim.ctx.suspects.lookOf(p).torso;
    delete p.gear.outer;
    expect(sim.ctx.suspects.lookOf(p).torso).not.toBe(worn);
    expect(H.faceMul(p)).toBe(HQ.lose.changed);
    // Без ствола и с ножом — «стоять», со стволом — враг сразу.
    const u = unit(sim, 'patrol', p.x + 40, p.y);
    expect(H.known(u, p, 'wanted')).toBe(false);
    p.weapon = 'knife';
    expect(H.known(u, p, 'weapon')).toBe(false);
    p.weapon = 'usp';
    // Переоделся: издалека — просто вооружённый, вблизи узнают в лицо.
    const far = unit(sim, 'patrol', p.x + 190, p.y);
    expect(Math.hypot(far.x - p.x, far.y - p.y)).toBeGreaterThan(130);
    expect(H.known(far, p, 'weapon')).toBe(false);
    expect(p.hostile).toBe(false);
    expect(H.known(u, p, 'weapon')).toBe(true);
    expect(p.hostile).toBe(true);
    expect(sim.ctx.war.operatives.has(p)).toBe(true);
  });

  test('мест на поиск мало — ищут убийцу сотрудника, а не мелкого беглеца', () => {
    const sim = town();
    const H = sim.ctx.hq;
    const { a } = pair(sim);
    const thief = citizen(sim, at(sim, a).x, at(sim, a).y);
    const k = killer(sim, at(sim, a));
    sim.combat.kill(unit(sim, 'patrol', at(sim, a).x + 30, at(sim, a).y), k);
    expect(H.weigh(k)).toBeGreaterThan(H.weigh(thief));
  });

  test('выключен — ничего не делает: сектора остывают сами', () => {
    const sim = town(false);
    const H = sim.ctx.hq;
    const { a, b } = pair(sim);
    const k = killer(sim, at(sim, a));
    murder(sim, citizen(sim, at(sim, a).x, at(sim, a).y), k);
    murder(sim, citizen(sim, at(sim, b).x, at(sim, b).y), k);
    run(sim, 3);
    expect(H.affairs.length).toBe(0);
    expect(H.reviews.list.length).toBe(0);
    expect(H.faceMul(k)).toBe(1);
  });
});

describe('штаб: слова и район', () => {
  test('«столько-то назад» — по-русски', () => {
    expect(agoWords(3)).toBe('5 секунд');
    expect(agoWords(42)).toBe('40 секунд');
    expect(agoWords(120)).toBe('2 минуты');
    expect(agoWords(300)).toBe('5 минут');
    expect(agoWords(21 * 60)).toBe('21 минуту');
    expect(agoWords(12 * 60)).toBe('12 минут');
  });

  test('переходы: сосед — 1, сам — 0, дальше предела — −1; район связный и не больше предела', () => {
    const sim = town();
    const g = sim.ctx.sectors.grid;
    const { a, b } = pair(sim);
    expect(hopsBetween(g, a, a, 3)).toBe(0);
    expect(hopsBetween(g, a, b, 3)).toBe(1);
    const d = districtOf(g, [a, b], 3, 3, 9);
    expect(d.size).toBeLessThanOrEqual(9);
    expect(d.has(a) && d.has(b)).toBe(true);
    const one: Affair | undefined = sim.ctx.hq.affairs[0];
    expect(one).toBeUndefined();
    expect(sim.entities.list.every((c) => !(c.brain instanceof CitizenBrain) || c.alive)).toBe(true);
  });
});
