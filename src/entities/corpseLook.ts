import type { Corpse } from '../systems/CombatSystem';
import { colorsOf } from '../config/factions';
import { ITEMS, type GearSlot } from '../config/items';
import { bodyClothes, type BodyGear } from '../systems/Gear';
import { defaultKit, lookSeed, type PawnLook } from './PawnRenderer';

const cache = new WeakMap<Corpse, { taken: number; look: PawnLook }>();

/**
 * Внешность тела: тот же человек, что был жив (снимок в миг гибели — Corpse.look), в том, что с него ещё не сняли. Взяли
 * шлем — тело без шлема, сняли рубаху — в исподнем. Пересобирается, только когда сняли очередную вещь.
 */
export function corpseLook(k: Corpse): PawnLook {
  const D = k.dress;
  const taken = D?.taken ?? 0;
  const had = cache.get(k);
  if (had && had.taken === taken) return had.look;
  const base: PawnLook = k.look ?? { faction: k.faction, rank: k.rank, color: colorsOf(k.faction, k.rank).color, seed: lookSeed(k.pid), profession: k.profession };
  let look = base;
  if (D && (taken || !k.look)) {
    const b = bodyClothes(D);
    // Форма роли, которой в луте не было, остаётся на теле; остальное — по вещам.
    const own = D.full ? null : defaultKit(base.faction, base.rank, base.profession, base.seed);
    const kit = own || b.kit ? { ...own, ...b.kit } : null;
    look = { ...base, clothes: b.clothes, kit, clothesKey: b.key, helmet: tint(D, 'head'), vest: tint(D, 'torso') };
  }
  cache.set(k, { taken, look });
  return look;
}

/** Цвет шлема и бронежилета без своего рисунка формы (как EntityRenderer.gearColor). */
function tint(k: BodyGear, slot: GearSlot): string | undefined {
  const id = k.worn[slot];
  return id && !ITEMS[id].gear?.kit ? ITEMS[id].gear?.color : undefined;
}
