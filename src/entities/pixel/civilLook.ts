/**
 * Личные детали горожанина по зерну внешности (config/civilWear.ts, extras): борода, перчатки, сумка, пропуск, брюки,
 * рисунок ситца… У человека — всегда одни и те же. Только рисунок: вещи и приметы от них не зависят.
 */
import type { ClothTier } from '../../config/clothes';
import { CIVIL } from '../../config/civilWear';

export interface CivilLook {
  tier: ClothTier;
  fem: boolean;
  beard: 'none' | 'beard' | 'moustache' | 'goatee';
  hands: string;
  bag: 'none' | 'net' | 'gas' | 'sidor' | 'satchel' | 'brief' | 'purse';
  /** Цвет сумки профессии (курьер) — вместо своего. */
  bagColor: string | null;
  chest: 'none' | 'tag' | 'paper' | 'pin' | 'pen';
  collar: 'none' | 'up';
  sleeve: 'none' | 'rolled' | 'elbow';
  cloth: 'plain' | 'stripe' | 'check' | 'cord' | 'knees';
  print: 'plain' | 'dots' | 'flowers' | 'stripe' | 'check';
  scarf: 'plain' | 'stripe';
  ear: 'none' | 'ring';
  /** Второй цвет (шарф, ситец) и число для выбора оттенков. */
  accent: string;
  roll: number;
}

/** Перемешать биты: соседние люди и места не должны повторять друг друга. */
function scramble(v: number): number {
  let h = v | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

export function civilOf(seed: number, tier: ClothTier, fem: boolean): CivilLook {
  const out: Record<string, unknown> = {};
  const base = scramble(seed ^ 0x3c1f);
  Object.entries(CIVIL.extras[tier]).forEach(([slot, w], i) => {
    let r = (scramble(base ^ scramble(i * 6271 + 29)) / 4294967296) * Object.values(w).reduce((a, b) => a + b, 0);
    for (const [name, k] of Object.entries(w)) { r -= k; if (r < 0) { out[slot] = name; break; } }
    out[slot] ??= Object.keys(w)[0];
  });
  const roll = scramble(base ^ 0x77e1);
  const a = out as unknown as CivilLook;
  if (fem) a.beard = 'none';
  else if (a.bag === 'purse') a.bag = 'none';
  return { ...a, tier, fem, roll, bagColor: null, accent: CIVIL.accents[(roll >>> 9) % CIVIL.accents.length] };
}
