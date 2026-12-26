import type { WeaponClass } from './items';

/**
 * Темп перестрелки (docs/combat.md «Темп перестрелки»; часть мира `WorldFeatures.tempo` — в игре вкл., в тестах прежнего
 * поведения выкл., HL2D_TEMPO=1; worldstats TEMPO=0). Было: дуэль на открытом месте решалась меньше чем за секунду,
 * NPC попадал 60–90% пуль. Стало: ствол качается, раненый вздрагивает, NPC стреляет выдержаннее, пуля чуть слабее.
 */
export const TEMPO = {
  /**
   * Качание ствола (Character.sway — смещение, swayAmp — размах): ствол «плавает» плавно (сумма трёх синусов со своей
   * фазой у каждого — freq Гц, weights), пуля летит по стволу с качанием, конус и модель оружия качаются вместе с ним.
   * Размах, градусы: base по классу оружия × (1 − aimCut × прицел) × (присел ? crouch) × (1 + move × доля шага) ×
   * (1 + winded × запыхался) × (1 + load × нагрузка) × (рука ранена ? arm) + suppress × подавление + flinch × вздрагивание;
   * догоняет цель со скоростью rate (1/с).
   */
  sway: {
    base: { pistol: 2.9, magnum: 3.0, smg: 2.6, rifle: 2.0, pulse: 1.9, shotgun: 2.0, sniper: 2.6, crossbow: 2.2, launcher: 2.6 } as Partial<Record<WeaponClass, number>>,
    aimCut: 0.6,
    crouch: 0.55,
    move: 0.8,
    winded: 1.2,
    load: 0.3,
    arm: 1.5,
    suppress: 2.5,
    flinch: 3,
    rate: 4,
    freq: [0.29, 0.71, 1.63] as const,
    weights: [0.55, 0.3, 0.15] as const,
  },
  /** Запыхался (Character.winded 0..1): на бегу (быстрее BODY.ready.sprint) копится gain в секунду, иначе спадает loss. */
  winded: { gain: 0.25, loss: 0.2 },
  /**
   * Вздрагивание от попадания (Character.flinch 0..1, спадает за time с): прицел × aimKeep, ствол дёргает на kick°
   * (в случайную сторону), качание шире (sway.flinch).
   */
  flinch: { aimKeep: 0.4, kick: [2, 5] as const, time: 0.7 },
  /** Урон пули (огнестрел, не взрыв и не холодное) × это. */
  damageMul: 0.8,
  /**
   * ИИ (Gunner): реакция на новую цель × reactionMul; стреляет, когда полуширина конуса с качанием у цели ≤ радиус ×
   * fireWidth (вместо COMBAT.ai.fireWidth) или прицел полный; пауза между очередями × burstPauseMul.
   */
  ai: { reactionMul: 1.5, fireWidth: 1.5, burstPauseMul: 1.4 },
} as const;
