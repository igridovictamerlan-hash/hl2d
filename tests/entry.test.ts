import { describe, expect, test } from 'vitest';
import { generateCity } from '../src/world/generator/CityGenerator';
import { ENTRY_H, ENTRY_TEMPLATE, ENTRY_W } from '../src/world/generator/entry';
import { analyzeMap, hatchLinks } from '../src/world/mapStats';
import { NavGrid } from '../src/world/NavGrid';
import { ENTRY } from '../src/config/entry';
import { CP_UNIT, cpUnit } from '../src/config/factions';
import { SOLID, T } from '../src/world/tiles';
import type { GameMap, Poi } from '../src/world/GameMap';
import { equipKit, spawnPopulation } from '../src/systems/Population';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { createCharacter } from '../src/entities/factory';
import { makeGameSim, makeSim } from './simHarness';

const SEEDS = (process.env.ENTRY_SEEDS ?? '1096,424242,55').split(',').map(Number);
const cities = new Map<number, GameMap>();
const city = (seed: number): GameMap => {
  let m = cities.get(seed);
  if (!m) cities.set(seed, (m = generateCity(seed)));
  return m;
};
const hits = (a: Poi, b: Poi) => a.x < b.x + (b.w ?? 1) && b.x < a.x + (a.w ?? 1) && a.y < b.y + (b.h ?? 1) && b.y < a.y + (a.h ?? 1);

describe('въездной КПП: чертёж и место', () => {
  test('чертёж: строки одной длины, посты и остановки — на свободных клетках', () => {
    expect(ENTRY_H).toBe(ENTRY.plan.block + 6);
    for (const r of ENTRY_TEMPLATE) expect(r.length).toBe(ENTRY_W);
    const free = (x: number, y: number) => ' k=o,d_'.includes(ENTRY_TEMPLATE[y]?.[x] ?? ' ');
    for (const p of ENTRY.posts) for (const [dx, dy] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) expect(free(p.at[0] + dx, p.at[1] + dy), `${p.id} ${p.at}`).toBe(true);
    for (const w of ENTRY.walks) for (const s of w.stops) for (const [dx, dy] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) expect(free(s[0] + dx, s[1] + dy), `${w.id} ${s}`).toBe(true);
  });

  for (const seed of SEEDS) {
    test(`город ${seed}: КПП на конце магистрали, крупные здания в стороне, всё достижимо`, () => {
      const map = city(seed);
      const at = map.poisOf('entry')[0];
      expect(at).toBeDefined();
      for (const t of ['prison', 'hospital', 'academy', 'arsenal', 'nexus', 'facade', 'home', 'dorm', 'villa', 'cwu_hq', 'kiosk'] as const) for (const p of map.poisOf(t)) expect(hits(at, p), `${t} ${p.x},${p.y}`).toBe(false);
      for (const t of ['prison', 'hospital', 'academy', 'arsenal', 'nexus', 'bar'] as const) expect(map.poisOf(t).length, t).toBeGreaterThan(0);
      // Клетки — по чертежу, люков и мебели города внутри нет.
      expect(map.tileAt(at.x + 30, at.y + 17)).toBe(T.DOOR);
      expect(map.tileAt(at.x + 47, at.y + 31)).toBe(T.STREET);
      const check = analyzeMap(map.tiles, map.width, map.height, hatchLinks(map));
      expect(check.components).toBe(1);
      expect(check.unreachableTiles).toBe(0);
      // Из города на ту сторону — только через будку: закрыли её двери — прохода нет.
      const shut = map.tiles.slice();
      for (const y of [17, 18]) for (const x of [30, 42]) shut[(at.y + y) * map.width + at.x + x] = T.METAL;
      const nav = (tiles: Uint8Array) => {
        const n = new NavGrid(Object.assign(Object.create(Object.getPrototypeOf(map)), map, { tiles }) as GameMap);
        const a = n.nearestWalkable((at.x + 47) * 16, (at.y + 40) * 16, 6);
        const seen = new Set([a]);
        for (const q of seen) for (let k = 0; k < 8; k++) if ((n.steps[q] >> k) & 1) seen.add(q + n.stepOff[k]);
        return seen.has(n.nearestWalkable((at.x + 20) * 16, (at.y + 18) * 16, 2));
      };
      expect(nav(map.tiles)).toBe(true);
      expect(nav(shut)).toBe(false);
      for (let x = 0; x < map.width; x++) expect(SOLID[map.tileAt(x, 0)]).toBe(1);
    });
  }

  test('тесный город старых тестов — без КПП', () => {
    const S = makeSim(12345);
    expect(S.map.poisOf('entry')).toHaveLength(0);
    expect(S.ctx.entry.present).toBe(false);
  });
});

describe('въездной КПП: гарнизон', () => {
  const S = makeGameSim(1096, { underground: false, gangs: false } as never);
  spawnPopulation(S.ctx, 20);
  S.war.command.paused = true;
  const crew = () => S.entities.list.filter((c) => c.role?.entry);

  test('полный состав: спецназ, сержанты, офицеры, инспектор — каждый у своего места', () => {
    const list = crew();
    expect(list).toHaveLength(ENTRY.posts.length);
    const n = (u: keyof typeof CP_UNIT) => list.filter((c) => cpUnit(c.rank).unit === u).length;
    expect(n('su3')).toBeGreaterThanOrEqual(10);
    expect(n('pcu1')).toBeGreaterThanOrEqual(5);
    expect(n('ofc')).toBe(2);
    expect(n('insp')).toBe(1);
    ENTRY.posts.forEach((p, i) => {
      const s = S.ctx.entry.posts[i];
      const q = S.ctx.entry.at(p.at[0], p.at[1]);
      expect(Math.hypot(s.x - q.x, s.y - q.y), `${p.id} ${p.at}`).toBeLessThan(12);
    });
  });

  test('через минуту посты заняты, патрули ходят, офицер спрашивает обстановку', () => {
    for (let k = 0; k < 60 * 30; k++) S.step(1 / 30);
    let away = 0;
    for (const c of crew()) {
      const s = S.ctx.entry.posts.find((p) => p.id === c.role!.entry && Math.hypot(p.x - c.x, p.y - c.y) < 90);
      if (!s && !c.role!.entry!.startsWith('patrol') && c.role!.entry !== 'rounds') away++;
      expect(c.brain).toBeInstanceOf(CpBrain);
    }
    // В один миг не у своего места 1–4 из 38: резерв и санитар на выходе, смена в пути.
    expect(away).toBeLessThanOrEqual(5);
    expect(S.ctx.entry.stats.moves).toBeGreaterThan(4);
    expect(S.ctx.entry.stats.reports).toBeGreaterThan(0);
  }, 90_000);

  test('горожанина без пропуска внутрь не пускают', () => {
    const c = S.entities.list.find((o) => o.faction === 'citizen' && o.role?.kind === 'citizen' && o.law.phase === 'none' && !o.hostile)!;
    expect(S.ctx.access.manned('entry')).toBe(true);
    expect(S.ctx.access.allowed(c, 'entry')).toBe('no');
    const p = S.ctx.entry.at(46, 28);
    expect(S.ctx.access.siteAt(p.x, p.y)).toBe('entry');
    const q = S.ctx.entry.at(46, 34);
    expect(S.ctx.access.siteAt(q.x, q.y)).toBe(null);
  });

  test('часовой на вышке: стреляет с площадки, вниз не сходит, пули снизу в него попадают', () => {
    const E = S.ctx.entry;
    const post = E.posts.find((p) => p.id === 'tower')!;
    // Как раз смена караула — дождаться, пока новый часовой поднимется.
    const up = () => crew().find((c) => c.role!.entry === 'tower' && E.crew.free(c) && !E.crew.taskOf(c) && Math.hypot(c.x - post.x, c.y - post.y) < 12);
    for (let k = 0; k < 60 && !up(); k++) for (let i = 0; i < 30; i++) S.step(1 / 30);
    const guard = up()!;
    expect(guard).toBeTruthy();
    // Остальной гарнизон — прочь: бой часового один на один.
    for (const c of crew()) if (c !== guard) S.entities.remove(c);
    const at = E.at(20, 24);
    const foe = createCharacter(S.entities, S.ctx.rng, 'rebel', at.x, at.y);
    foe.brain = null;
    equipKit(foe, 'rebel_soldier', S.ctx);
    S.combat.equip(foe, 'ak74');
    foe.maxHealth = foe.health = 1e6;
    const life = guard.maxHealth;
    guard.maxHealth = guard.health = 1e6;
    S.entities.rebuildHash();
    let far = 0;
    let hits = 0;
    let shots = 0;
    for (let k = 0; k < 25 * 30; k++) {
      S.step(1 / 30);
      // Пока живой на его месте был бы жив: с миллионом здоровья толчки десятка пуль складываются и сдвигают с площадки.
      if (1e6 - guard.health < life) far = Math.max(far, Math.hypot(guard.x - post.x, guard.y - post.y));
      // Вторую половину боя повстанец отвечает.
      if (k > 12 * 30 && k % 10 === 0) {
        shots++;
        if (S.combat.fire(foe, guard.x, guard.y) === guard) hits++;
      }
    }
    console.log(`вышка: часовой снял ${Math.round(1e6 - foe.health)}, отходил на ${far.toFixed(1)} px; в него ${hits} из ${shots}`);
    expect(1e6 - foe.health).toBeGreaterThan(300);
    expect(hits).toBeGreaterThan(0);
    expect(guard.health).toBeLessThan(1e6);
    expect(far).toBeLessThan(ENTRY.tower.deck);
  }, 60_000);
});
