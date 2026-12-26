import { expect, test } from 'vitest';
(globalThis as { __HL2D_DEBUG_GEN?: boolean }).__HL2D_DEBUG_GEN = !!process.env.DEBUG_GEN;
const { generateCity, validateMap } = await import('../src/world/generator/CityGenerator');
const { GENERATOR } = await import('../src/config/generator');

/**
 * Регрессия генератора по многим сидам + сводная таблица метрик (npm run mapstats).
 * DEBUG_GEN=1 — печатать причины отбракованных попыток.
 */
// Просторный город больше прежнего в 1,6 раза: 30 карт в одиночку — полторы минуты.
test('сводка метрик по сидам', { timeout: 300_000 }, () => {
  const n = Number(process.env.SEEDS ?? 30);
  const rows: string[] = [];
  const bad: string[] = [];
  for (let seed = 1; seed <= n; seed++) {
    const map = generateCity(seed * 7919);
    const s = map.stats!;
    const problems = validateMap(map);
    if (s.longestAlleyRun > GENERATOR.alley.maxStraight) problems.push(`прямая ${s.longestAlleyRun}`);
    // Люки в канализацию: ровно два (и в застроенной целиком запретной зоне — прорезаются площадки).
    if (map.hatches.length !== 2) problems.push(`люков ${map.hatches.length}`);
    if (problems.length) bad.push(`${seed * 7919}: ${problems.join('; ')}`);
    rows.push(
      [
        String(seed * 7919).padStart(7),
        `att ${s.attempt}`,
        `bld ${(s.buildingRatio * 100).toFixed(1)}%`,
        `run ${s.longestAlleyRun}`,
        `av ${s.avenues}`,
        `dead ${s.deadEnds}`,
        `narrow ${s.chokepoints}`,
        `court ${s.courtyards}`,
        `pass ${s.passages}/${s.arches}`,
        `comp ${s.initialComponents}→${s.components}`,
        `tun ${s.tunnels}`,
        `fill ${s.fragmentsFilled}/${s.unreachableRemoved}`,
        `${s.genMs}ms`,
        problems.join('; '),
      ].join(' | '),
    );
  }
  console.log(rows.join('\n'));
  expect(bad).toEqual([]);
});
