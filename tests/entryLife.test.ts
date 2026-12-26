/** Живой въездной КПП (docs/entry.md): караул за делом, машины, шлагбаумы, приезжие. Один долгий мир на весь файл. */
import { beforeAll, describe, expect, test } from 'vitest';
import { spawnPopulation } from '../src/systems/Population';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { ENTRY } from '../src/config/entry';
import { ENTRY_TRAFFIC } from '../src/config/entryWork';
import { EntryCrew } from '../src/systems/EntryCrew';
import { T } from '../src/world/tiles';
import type { Character } from '../src/entities/Character';
import { makeGameSim } from './simHarness';

const SEED = Number(process.env.ENTRY_SEED ?? 1096);
const S = makeGameSim(SEED);
const E = S.ctx.entry;
interface Life { x: number; y: number; f: number; turned: number; walked: number; acts: Set<string>; idle: number; idleMax: number }
const life = new Map<Character, Life>();
const settled: Character[] = [];
const seen = new Set<string>();
let squashed = 0;
let through = 0;
let stuck = '';

beforeAll(() => {
  spawnPopulation(S.ctx, 10);
  S.war.command.paused = true;
  const step = 1 / 30;
  for (let k = 0; k < 230 * 30; k++) {
    S.step(step);
    for (const v of E.traffic.list) {
      seen.add(`${v.kind}:${v.state}`);
      if (Math.abs(v.v) < 1 || k % 3) continue;
      // Под машину никто не попал: середина человека — не внутри кузова.
      const D = ENTRY_TRAFFIC[v.kind];
      for (const c of S.entities.near(v.x, v.y, 90)) {
        const dx = c.x - v.x;
        const dy = c.y - v.y;
        if (Math.abs(dx * Math.cos(v.ang) + dy * Math.sin(v.ang)) < D.l / 2 - 14 && Math.abs(-dx * Math.sin(v.ang) + dy * Math.cos(v.ang)) < D.w / 2 - 6) squashed++;
      }
      const g = E.gates.of('border')!;
      if (v.kind === 'truck' && Math.abs(v.x - g.mid.x) < D.l / 2 && Math.abs(v.y - g.mid.y) < 40 && g.k < 0.9) through++;
    }
    if (k % 15) continue;
    for (const c of E.crew.list) {
      let q = life.get(c);
      if (!q) life.set(c, (q = { x: c.x, y: c.y, f: c.facing, turned: 0, walked: 0, acts: new Set(), idle: 0, idleMax: 0 }));
      const turn = Math.abs(Math.atan2(Math.sin(c.facing - q.f), Math.cos(c.facing - q.f)));
      const step1 = Math.hypot(c.x - q.x, c.y - q.y);
      const busy = turn > 0.03 || step1 > 2 || (c.act && c.actUntil > E.now) || !!c.seated || c.smoking || !!c.speech;
      q.idle = busy ? 0 : q.idle + 0.5;
      q.idleMax = Math.max(q.idleMax, q.idle);
      q.turned += turn;
      q.walked += step1;
      if (c.act && c.actUntil > E.now) q.acts.add(c.act);
      if (c.seated) q.acts.add(c.seated);
      [q.x, q.y, q.f] = [c.x, c.y, c.facing];
    }
    for (const g of E.guests.list) if (['window', 'desk', 'out', 'search', 'back', 'held', 'board', 'load'].includes(g.stage) && E.now - g.since > 100) stuck = `${g.stage} ${((g.c.x - E.rect!.x) / 16).toFixed(1)},${((g.c.y - E.rect!.y) / 16).toFixed(1)}`;
  }
  for (const c of S.entities.list) if (c.brain instanceof CitizenBrain && c.luggage === 0 && c.role?.kind === 'citizen') settled.push(c);
}, 170_000);

describe('караул', () => {
  test('никто не стоит столбом: каждый поворачивается, берётся за дело, говорит', () => {
    const all = [...life].filter(([c]) => c.alive && E.crew.postOf(c));
    expect(all.length).toBeGreaterThan(30);
    const dull = all.filter(([, q]) => q.turned < 2 && q.walked < 60 && q.acts.size < 2).map(([c]) => c.role?.entry);
    expect(dull).toEqual([]);
    const worst = all.map(([c, q]) => [c.role?.entry, q.idleMax] as const).sort((a, b) => b[1] - a[1]);
    console.log('дольше всех без движения, с:', worst.slice(0, 5).map((w) => `${w[0]} ${w[1]}`).join(', '), '· дел', E.crew.stats.deeds, '· смен', E.crew.stats.reliefs);
    expect(worst[0][1]).toBeLessThan(25);
    expect(new Set(all.flatMap(([, q]) => [...q.acts])).size).toBeGreaterThanOrEqual(8);
  });

  test('посты сменяются, а гарнизон — весь на КПП', () => {
    expect(E.crew.stats.reliefs).toBeGreaterThan(0);
    expect(E.crew.stats.rounds).toBeGreaterThan(0);
    const crew = S.entities.list.filter((c) => c.role?.entry);
    expect(crew.length).toBeGreaterThanOrEqual(ENTRY.posts.length - 2);
    // Место каждого — своего поста, двоих на одном нет.
    const posts = crew.map((c) => E.crew.postOf(c)).filter((s) => !!s);
    expect(new Set(posts).size).toBe(posts.length);
    for (const c of crew) expect(E.crew.postOf(c)?.id ?? c.role!.entry).toBe(c.role!.entry);
    const away = crew.filter((c) => !E.holds(c) && !EntryCrew.walks(c.role!.entry!) && c.brain && (c.brain as { stateName?: string }).stateName !== 'fight');
    expect(away.length).toBeLessThanOrEqual(3);
  });
});

describe('машины и шлагбаумы', () => {
  test('автобус и грузовик уезжают и приезжают, никого не давят, под опущенной стрелой не едут', () => {
    for (const s of ['bus:leaving', 'bus:away', 'bus:coming', 'truck:leaving', 'truck:away']) expect([...seen]).toContain(s);
    expect(E.traffic.stats.trips).toBeGreaterThan(0);
    expect(squashed).toBe(0);
    expect(through).toBe(0);
  });

  test('стрела: поднята — проход, опущена — нет; на человека не опускается', () => {
    const g = E.gates.of('exit')!;
    const spot = () => S.ctx.nav.nearestWalkable(g.mid.x, g.mid.y, 0) >= 0;
    const wait = (s: number) => { for (let k = 0; k < s * 60; k++) E.gates.update(1 / 60); };
    // Мир стоит: кто оказался у стрелы — в сторону.
    for (const c of S.entities.near(g.mid.x, g.mid.y, 70)) c.y += 90;
    S.entities.rebuildHash();
    g.want = 0; g.until = -1; wait(3);
    expect(S.map.tileAt(g.x0, g.y0)).toBe(T.BARRIER);
    expect(spot()).toBe(false);
    E.gates.ask('exit', 1e6);
    wait(2);
    expect(g.k).toBe(1);
    expect(spot()).toBe(true);
    const c = E.crew.list[0];
    const was = { x: c.x, y: c.y };
    c.x = g.mid.x; c.y = g.mid.y;
    S.entities.rebuildHash();
    g.until = -1;
    wait(4);
    expect(g.k).toBe(1);
    Object.assign(c, was);
    S.entities.rebuildHash();
    g.until = -1;
    wait(4);
    expect(g.k).toBe(0);
    expect(spot()).toBe(false);
  });
});

describe('приезжие', () => {
  test('очередь идёт, одних пускают, других — назад; впущенный становится жителем с домом', () => {
    const s = E.guests.stats;
    console.log('приезжие:', JSON.stringify(s), 'сейчас', E.guests.list.map((g) => g.stage).join(' '));
    expect(s.arrived).toBeGreaterThan(8);
    expect(s.passed).toBeGreaterThan(2);
    expect(s.refused + s.detained).toBeGreaterThan(0);
    expect(s.settled).toBeGreaterThan(0);
    expect(stuck).toBe('');
    expect(S.ctx.roster.arrived).toBe(s.settled);
    expect(settled.length).toBeGreaterThan(0);
    for (const g of E.guests.list) expect(S.ctx.access.allowed(g.c, 'entry') === 'yes' || g.stage === 'city').toBe(true);
  });

  test('ночью окно закрыто, очередь расходится', () => {
    const at = S.ctx.routine as unknown as { clock: { time: number } };
    void at;
    const open = E.guests.open;
    const h = S.ctx.routine.hour();
    expect(open).toBe(h >= 5 && h < 23);
  });
});
