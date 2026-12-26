import { GENERATOR, HOUSES } from './generator';
import { TAVERN } from './tavern';
import { WORLD } from './world';

/**
 * Прежний тесный город (480 × 270, дома по 4–11 тайлов): на нём выверены старые тесты поведения, карта сида совпадает с
 * прежней побитово (tests/simHarness.ts). Игра всегда строит просторный — числа в config/world.ts и config/generator.ts.
 * Здесь — только то, чем тесный отличается.
 */
const COMPACT = [
  [WORLD, { widthTiles: 480, heightTiles: 270 }],
  [HOUSES, { lot: { min: 4, max: 11, split: 8 }, homes: { share: 0.6, minSide: 4, minArea: 20, max: [12, 11] } }],
  [TAVERN.site, { depth: [6, 10], areaMax: 190 }],
  [GENERATOR, {
    homes: 'compact',
    alley: { maxStraight: 25 },
    restricted: { size: [38, 44] },
    industrial: { size: [54, 62] },
    plaza: { size: [30, 34] },
    validation: { buildingRatio: [0.5, 0.78] },
    districts: { residential: { narrowChance: 0.42, loopChance: 0.18 } },
    lattice: { spacingMin: 13, spacingMax: 16 },
    avenue: { segmentLength: [6, 11], maxStep: 1 },
    facades: { width: [6, 11], depth: [7, 10], minWidth: 5, minDepth: 5, shopRow: null, artery: { width: [5, 9], depth: [6, 8] }, canteen: { width: [16, 22], depth: [10, 11] } },
    arsenal: { road: { maxLen: 80, reach: 60 } },
    prison: { nexusIdeal: 85, arsenalMin: 70, road: { maxLen: 80, reach: 60 } },
    academy: { nexusIdeal: 70, apart: 50, road: { maxLen: 90, reach: 60 } },
    hospital: { nexusIdeal: 45, apart: 40, road: { maxLen: 90, reach: 60 } },
    areaBase: 340 * 230,
    wealth: { oldWest: 60 },
    courtyards: { count: 18, size: [5, 8], maxLink: 8 },
    passages: { count: 34, maxLength: 9, minDetour: 45 },
    deadEnds: { count: 36 },
    connectorMax: 16,
    entry: { build: false },
    connectivity: { indoor: 0 },
  }],
] as unknown as readonly [Tree, Tree][];

type Tree = Record<string, unknown>;
const branch = (v: unknown): v is Tree => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Поменять местами значения config и patch (второй раз — вернуть как было). */
function swap(config: Tree, patch: Tree): void {
  for (const k of Object.keys(patch)) {
    if (branch(patch[k]) && branch(config[k])) swap(config[k], patch[k]);
    else [config[k], patch[k]] = [patch[k], config[k]];
  }
}

let compact = false;

/** Для тестов: тесный город прежних этапов (true) или просторный, как в игре (false). */
export function setCompactCity(on: boolean): void {
  if (on === compact) return;
  compact = on;
  for (const [config, patch] of COMPACT) swap(config, patch);
}

export const isCompactCity = (): boolean => compact;
