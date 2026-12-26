import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { spawnPopulation } from '../src/systems/Population';
import { spawnRole } from '../src/systems/Roster';
import { Beats } from '../src/systems/Beats';
import { COMMAND } from '../src/config/command';
import { RESPONSE } from '../src/config/response';
import { CP_UNIT } from '../src/config/factions';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import type { Character } from '../src/entities/Character';
import type { CaseFile } from '../src/systems/Casework';

type Sim = ReturnType<typeof makeSim>;

function run(sim: Sim, seconds: number, until?: () => boolean): boolean {
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    sim.step();
    if (until && i % 10 === 0 && until()) return true;
  }
  return false;
}

function city(opts: Parameters<typeof makeSim>[1] = {}): Sim {
  const sim = makeSim(12345, { beats: true, command: true, ...opts });
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  sim.war.command.paused = true;
  return sim;
}

const walkers = (sim: Sim): Character[] => sim.entities.list.filter((c) => Beats.walker(c));

describe('штаб ВС — «директор»', () => {
  test('неспокойный участок усиливают патрулём со спокойного; пустой берёт под присмотр сосед; стихло — назад', { timeout: 120_000 }, () => {
    const sim = city();
    spawnPopulation(sim.ctx, 24);
    run(sim, 2);
    const B = sim.ctx.beats!;
    const C = sim.ctx.command!;
    expect(walkers(sim).length).toBeGreaterThanOrEqual(3);
    // Серия происшествий на одном участке.
    const hot = 0;
    const h = B.beats[hot];
    for (let k = 0; k < 4; k++) B.incident('murder', h.x + k * 30, h.y);
    const before = B.unitsOn(hot).length;
    run(sim, COMMAND.review + 2, () => C.stats.reinforced > 0);
    expect(C.stats.reinforced).toBe(1);
    const r = C.reinforcements[0];
    expect(r.to).toBe(hot);
    expect(B.beatOfUnit(r.u)).toBe(hot);
    expect(B.homeBeat(r.u)).toBe(r.from);
    expect(B.unitsOn(hot).length).toBe(before + 1);
    // Патруль ведёт обход по новому участку.
    const a = B.next(r.u);
    const p = B.points.find((q) => q.a === a);
    expect(p).toBeTruthy();
    // Его прежний участок остался без патруля — присматривает ближайший.
    if (!B.unitsOn(r.from).length) {
      run(sim, COMMAND.review + 1, () => walkers(sim).some((u) => B.coverOf(u).includes(r.from)));
      expect(walkers(sim).some((u) => B.coverOf(u).includes(r.from))).toBe(true);
    }
    // Стихло: прошло stay с — усиление снимают, патруль — на свой участок.
    B.hotspots.length = 0;
    r.at -= COMMAND.reinforce.stay;
    run(sim, COMMAND.review + 2, () => C.stats.released > 0);
    expect(C.stats.released).toBe(1);
    expect(B.beatOfUnit(r.u)).toBe(r.from);
  });

  test('дела по важности: в работе — сколько тянут следователи, тяжкие первыми; без движения — висяк', () => {
    const sim = city({ casework: true });
    run(sim, 1);
    const cw = sim.ctx.casework!;
    const C = sim.ctx.command!;
    const now = sim.ctx.law.now;
    const file = (kind: 'murder' | 'assault', kills: number, progress: number): CaseFile => {
      const cs = { kind, kills, wounds: kind === 'assault' ? 1 : 0, known: true, closed: false, statements: [], x: 0, y: 0, at: now, first: now } as unknown as CaseFile['cs'];
      const f: CaseFile = { cs, evidence: [], victims: [], board: [], framed: new Map(), visit: null, visited: new Set(), thinkAt: 1e9, progress, sig: '', cold: false, active: true };
      cw.files.set(cs, f);
      return f;
    };
    // Следователей нет — в работе не меньше cases.min.
    for (const c of sim.entities.list) if (c.rank === CP_UNIT.su1 && c.faction === 'cp') c.alive = false;
    const big = file('murder', 2, now);
    const mid = file('murder', 1, now);
    const small = file('assault', 0, now);
    const stale = file('murder', 3, now - COMMAND.cases.cold - 5);
    run(sim, COMMAND.review + 1, () => C.stats.reviews >= 1);
    expect(stale.cold).toBe(true);
    expect(stale.active).toBe(false);
    expect(big.active).toBe(true);
    expect(mid.active).toBe(true);
    expect(small.active).toBe(COMMAND.cases.min > 2);
    expect(C.stats.cold).toBe(1);
    expect(C.stats.waiting).toBe(COMMAND.cases.min > 2 ? 0 : 1);
    expect(C.casePrio(big)).toBeGreaterThan(C.casePrio(small));
  });

  test('рейд по плану: опасного не берут на улице — ждут, когда дома и спит; группа свободна', { timeout: 120_000 }, () => {
    const sim = city();
    sim.ctx.response!.enabled = true;
    const R = sim.ctx.response!;
    const C = sim.ctx.command!;
    for (let k = 0; k < RESPONSE.swat.size; k++) {
      const r = R.restSpot(0, k)!;
      spawnRole(sim.ctx, { kind: 'swat', faction: 'cp', profession: null, division: 'su', rank: CP_UNIT.su3, kit: k === 1 ? 'cp_swat_breach' : 'cp_swat', squad: 0, lead: k === 0 }, { x: r.x, y: r.y });
    }
    // Жильё в доме, который можно держать (комната внутри здания плана).
    const H = sim.ctx.housing!;
    const k = H.dwellings.findIndex((d) => {
      const bi = R.buildingAt(d.at.x, d.at.y);
      const plan = bi >= 0 && R.holdable(bi) ? R.plan(bi) : null;
      return !!plan && plan.rooms.length >= 2 && plan.rooms.length <= 6;
    });
    expect(k).toBeGreaterThanOrEqual(0);
    const d = H.dwellings[k];
    // Далеко от дома, на улице.
    const far = sim.nav.nearestWalkable(d.at.x + 600, d.at.y, 8);
    const c = spawnRole(sim.ctx, { kind: 'citizen', faction: 'citizen', profession: null, division: null, rank: 0, kit: 'citizen' }, { x: sim.nav.worldX(far), y: sim.nav.worldY(far) })!;
    c.home = k;
    c.inventory.add('rebel_pistol', 1);
    c.mags.rebel_pistol = 12;
    // Мозг ничего не делает (стоит, где поставили).
    (c.brain as unknown as { update(): void }).update = () => {};
    expect(c.brain instanceof CitizenBrain).toBe(true);
    expect(C.planRaid(c, 'case', null)).toBe(true);
    expect(C.planned(c)).toBe(true);
    run(sim, 6);
    expect(C.stats.raids).toBe(0);
    expect(R.ops.some((o) => o.raid?.target === c)).toBe(false);
    // Пришёл домой, не спит — пока ждут (ночи).
    c.x = d.at.x;
    c.y = d.at.y;
    sim.entities.rebuildHash();
    run(sim, 6);
    expect(C.stats.raids).toBe(0);
    // Уснул — берут.
    c.asleep = true;
    run(sim, 6, () => C.stats.raids > 0);
    expect(C.stats.raids).toBe(1);
    expect(C.stats.asleep).toBe(1);
    expect(R.ops.some((o) => !o.closed && o.raid?.target === c)).toBe(true);
    expect(C.planned(c)).toBe(false);
  });

  test('убийцу ВС берут сразу, как дома, даже не спящим; не дождались за ttl — по делу в розыск', { timeout: 120_000 }, () => {
    const sim = city();
    sim.ctx.response!.enabled = true;
    const C = sim.ctx.command!;
    const R = sim.ctx.response!;
    for (let j = 0; j < RESPONSE.swat.size; j++) {
      const r = R.restSpot(0, j)!;
      spawnRole(sim.ctx, { kind: 'swat', faction: 'cp', profession: null, division: 'su', rank: CP_UNIT.su3, kit: j === 1 ? 'cp_swat_breach' : 'cp_swat', squad: 0, lead: j === 0 }, { x: r.x, y: r.y });
    }
    const H = sim.ctx.housing!;
    const k = H.dwellings.findIndex((d) => {
      const bi = R.buildingAt(d.at.x, d.at.y);
      return bi >= 0 && R.holdable(bi) && (R.plan(bi)?.rooms.length ?? 0) >= 2;
    });
    const d = H.dwellings[k];
    const spot = (dx: number) => {
      const a = sim.nav.nearestWalkable(d.at.x + dx, d.at.y, 8);
      return { x: sim.nav.worldX(a), y: sim.nav.worldY(a) };
    };
    const mk = (dx: number): Character => {
      const c = spawnRole(sim.ctx, { kind: 'citizen', faction: 'citizen', profession: null, division: null, rank: 0, kit: 'citizen' }, spot(dx))!;
      c.home = k;
      c.inventory.add('rebel_pistol', 1);
      (c.brain as unknown as { update(): void }).update = () => {};
      return c;
    };
    const cop = mk(0);
    cop.x = d.at.x;
    cop.y = d.at.y;
    const other = mk(900);
    sim.entities.rebuildHash();
    expect(C.planRaid(cop, 'cop', null)).toBe(true);
    run(sim, 5, () => C.stats.raids > 0);
    expect(C.stats.raids).toBe(1);
    // Не появлялся дома — план истёк: по делу — объявить для допроса.
    const fake = { cs: {}, board: [] } as unknown as CaseFile;
    expect(C.planRaid(other, 'case', fake)).toBe(true);
    C.plans.find((p) => p.c === other)!.at -= COMMAND.raids.ttl + 1;
    run(sim, 4);
    expect(C.planned(other)).toBe(false);
    expect(C.stats.dropped).toBe(1);
    expect(other.law.wanted).toBe(true);
  });
});
