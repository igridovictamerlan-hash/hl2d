/** Покрытие земли и пола (world/materials.ts): текстура size px мира, повторяется без шва; сила рисунка strength. */
export interface MaterialDef {
  size: number;
  strength: number;
}

/**
 * Текстуры покрытий (docs/rendering.md «Текстуры покрытий»): рисунок по пикселям мира — тёмное и светлое поверх цвета
 * тайла. Запекаются в куски карты. Камни (setts, avenue) — stone [ширина, высота] px мира, булыжник — ячейка cell.
 */
export const MATERIALS = {
  defs: {
    setts: { size: 140, strength: 0.62 },
    avenue: { size: 160, strength: 0.55 },
    cobble: { size: 126, strength: 0.66 },
    asphalt: { size: 128, strength: 0.62 },
    granite: { size: 128, strength: 0.5 },
    dirt: { size: 128, strength: 0.75 },
    grass: { size: 128, strength: 0.72 },
    concrete: { size: 128, strength: 0.55 },
    wood: { size: 128, strength: 0.5 },
    grain: { size: 128, strength: 0.28 },
  } satisfies Record<string, MaterialDef>,
  stone: { setts: [7, 5], avenue: [8, 5] } as Record<'setts' | 'avenue', readonly [number, number]>,
  cell: 7,
  /** Чем светлеет и темнеет рисунок. */
  light: [255, 243, 224] as const,
  dark: [10, 11, 20] as const,
} as const;

export type MaterialId = keyof typeof MATERIALS.defs;
