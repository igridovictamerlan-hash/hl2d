import { test } from 'vitest';
import { appendFileSync } from 'node:fs';
import { makeSim, makeGameSim } from './simHarness';
import { spawnPopulation } from '../src/systems/Population';
import { AI } from '../src/config/ai';

/**
 * Замер скорости логики и «тот же ли мир» (npm run bench; обычный `npm test` это не запускает).
 *
 * Для каждого мира и сида: безголовый город (все NPC думают каждый тик — LOD нет), SECS игровых секунд. Печатает
 * отпечаток мира — хеш позиций, скоростей, здоровья, жизни всех и состояния ГПСЧ раз в 10 с (оптимизация без смены
 * поведения обязана дать тот же отпечаток бит в бит; где он разошёлся — с той десятисекундки и ищите) — и время:
 * тик в среднем, медиана, p95, p99, худший; поиск пути (мс на тик, худший тик, поисков, раскрыто узлов, сколько шли по
 * частям — бюджет узлов за тик, AI.pathNodesPerTick); самые дорогие системы (update). Время шумит от загрузки машины
 * (у одного и того же кода — до ×2 между прогонами): сравнивать «до» и «после» запуском обоих одновременно, отпечатки —
 * всегда.
 *
 * Переменные: WORLDS — `game` (город как в игре, makeGameSim) и/или `tests` (как в тестах, makeSim), через запятую;
 * SEEDS — сиды через запятую (12345,7919,6); SECS — игровых секунд (60); WARM — с какой секунды считать время (10:
 * прогрев JIT); NODES — бюджет узлов A* за тик (0 — без бюджета, как до этапа 3); OUT — ещё и дописать сводку в этот файл.
 */
const RUN = process.env.npm_lifecycle_event === 'bench' || !!process.env.BENCH;

type Sim = ReturnType<typeof makeSim>;

const f64 = new Float64Array(1);
const u32 = new Uint32Array(f64.buffer);
const mix = (h: number, v: number): number => Math.imul(h ^ v, 16777619) >>> 0;
const mixF = (h: number, x: number): number => {
  f64[0] = x;
  return mix(mix(h, u32[0]), u32[1]);
};

/** Отпечаток мира: все персонажи (номер, место, скорость, здоровье, жив ли) и ГПСЧ мира. */
function fingerprint(sim: Sim): string {
  let h = 2166136261;
  for (const c of sim.entities.list) {
    h = mix(h, c.id);
    h = mixF(h, c.x);
    h = mixF(h, c.y);
    h = mixF(h, c.vx);
    h = mixF(h, c.vy);
    h = mixF(h, c.health);
    h = mix(h, c.alive ? 1 : 0);
  }
  h = mix(h, (sim.ctx.rng as unknown as { state: number }).state);
  h = mix(h, sim.entities.list.length);
  return h.toString(16).padStart(8, '0');
}

const worlds = (process.env.WORLDS ?? 'game,tests').split(',').filter(Boolean);
const seeds = (process.env.SEEDS ?? '12345,7919,6').split(',').map(Number);

for (const world of worlds) {
  for (const seed of seeds) {
    test.skipIf(!RUN)(`замер: ${world}, сид ${seed}`, { timeout: 3_600_000 }, () => {
      const secs = Number(process.env.SECS ?? 60);
      const warm = Number(process.env.WARM ?? 10) * 60;
      const sim = world === 'game' ? makeGameSim(seed) : makeSim(seed);
      spawnPopulation(sim.ctx, AI.citizens);

      // Время update каждой системы контекста.
      const sys = new Map<string, number>();
      let timing = false;
      for (const [k, v] of Object.entries(sim.ctx)) {
        const o = v as { update?: (...a: unknown[]) => unknown } | null;
        if (!o || typeof o !== 'object' || typeof o.update !== 'function') continue;
        const orig = o.update.bind(o);
        o.update = (...a: unknown[]) => {
          if (!timing) return orig(...a);
          const t = performance.now();
          const r = orig(...a);
          sys.set(k, (sys.get(k) ?? 0) + performance.now() - t);
          return r;
        };
      }
      // Поиск пути: время очереди за тик (худший — пик кадра от путей) и счётчики PathService. NODES — бюджет узлов за
      // тик (0 — без бюджета: длинный поиск целиком в свой тик, как до этапа 3).
      const paths = sim.ctx.paths;
      if (process.env.NODES !== undefined) paths.nodeBudget = Number(process.env.NODES) || Infinity;
      const work0 = paths.work.bind(paths);
      const P = { ms: 0, worst: 0, over: 0 };
      paths.work = (until: number) => {
        if (!timing) return work0(until);
        const t = performance.now();
        const done = work0(until);
        const d = performance.now() - t;
        P.ms += d;
        P.worst = Math.max(P.worst, d);
        if (d > 4) P.over++;
        return done;
      };
      let s0 = { ...paths.stats };

      const marks = [fingerprint(sim)];
      const ticks: number[] = [];
      for (let i = 1; i <= secs * 60; i++) {
        timing = i > warm;
        if (i === warm + 1) s0 = { ...paths.stats };
        const t = performance.now();
        sim.step(1 / 60);
        if (timing) ticks.push(performance.now() - t);
        if (i % 600 === 0) marks.push(fingerprint(sim));
      }
      const n = Math.max(1, ticks.length);
      const avg = ticks.reduce((a, b) => a + b, 0) / n;
      ticks.sort((a, b) => a - b);
      const q = (p: number) => ticks[Math.min(ticks.length - 1, Math.floor(ticks.length * p))] ?? 0;
      const alive = sim.entities.list.filter((c) => c.alive).length;
      const S = { searches: paths.stats.searches - s0.searches, nodes: paths.stats.nodes - s0.nodes, deferred: paths.stats.deferred - s0.deferred };
      const lines = [
        `${world} ${seed}: отпечаток ${marks.join(' ')}`,
        `  тик ${avg.toFixed(3)} мс (медиана ${q(0.5).toFixed(3)}, p95 ${q(0.95).toFixed(2)}, p99 ${q(0.99).toFixed(2)}, худший ${q(1).toFixed(1)}); живых ${alive}`,
        `  пути ${(P.ms / n).toFixed(3)} мс/тик (худший тик ${P.worst.toFixed(1)}, дольше 4 мс — ${P.over}): ${(S.searches / n).toFixed(2)} поисков/тик, ${(S.nodes / Math.max(1, S.searches)).toFixed(0)} узлов в среднем, по частям ${S.deferred}`,
        `  системы: ${[...sys].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k} ${((v / n) * 1000).toFixed(0)}`).join(', ')} (мкс/тик)`,
      ];
      console.log(lines.join('\n'));
      if (process.env.OUT) appendFileSync(process.env.OUT, lines.join('\n') + '\n');
    });
  }
}
