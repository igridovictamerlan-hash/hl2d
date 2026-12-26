import type { WeaponClass, WeaponId } from './items';

/**
 * Голос ствола — из чего складывается хлопок вблизи и раскат вдали (считает src/audio/guns.ts).
 *
 * Вблизи: ударная волна у дула (T мс — чем короче, тем звонче), выхлоп пороховых газов (gas: громкость, срез в начале и
 * в конце, Гц, спад — сумма экспонент [доля, с]), рой отражений от земли и стен (swarm: густота в секунду, громкость,
 * спад с, во сколько раз за секунду волна расплывается), удар в грудь (punch: громкость, от f0 к f1 Гц, спад с), всё
 * вместе прижато перегрузом (drive) и поверх — лязг автоматики (mech: вид, громкость, когда, с).
 *
 * Вдали (far): воздух съедает верха (cut Гц), волна расплывается (T мс), фронт мягче, длинный раскат по домам и склонам
 * долины (roll с); weight — доля низа.
 */
export interface GunVoice {
  T: number;
  drive: number;
  len: number;
  gas: { amp: number; hi: number; lo: number; slide: number; parts: readonly (readonly [number, number])[] };
  swarm: { rate: number; amp: number; tau: number; widen: number };
  punch: { amp: number; f0: number; f1: number; fall: number };
  mech: { kind: 'slide' | 'bolt' | 'ak' | 'none'; amp: number; at: number };
  far: { T: number; cut: number; roll: number; weight: number };
  /** Громкость вблизи, раската вдали, доля эха. */
  gain: number;
  farGain: number;
  wet: number;
}

const V = (v: GunVoice): GunVoice => v;

const pistol = V({
  T: 0.34, drive: 3, len: 0.42,
  gas: { amp: 1.5, hi: 9500, lo: 1500, slide: 0.022, parts: [[1, 0.011], [0.22, 0.045]] },
  swarm: { rate: 3800, amp: 0.5, tau: 0.04, widen: 14 },
  punch: { amp: 0.75, f0: 230, f1: 92, fall: 0.034 },
  mech: { kind: 'slide', amp: 0.11, at: 0.03 },
  far: { T: 0.75, cut: 2600, roll: 1.1, weight: 0.3 },
  gain: 0.8, farGain: 0.75, wet: 0.3,
});

/** Стволы по id оружия; AR2 (ИВЛ), арбалет и РПГ устроены иначе — у них свои рецепты (guns.ts), отсюда — громкость и даль. */
export const GUN_SOUND: Partial<Record<WeaponId, GunVoice>> = {
  usp: pistol,
  // Самоделка: ствол гуще и глуше, затвор болтается.
  rebel_pistol: V({
    ...pistol, T: 0.46, drive: 3.6,
    gas: { amp: 1.6, hi: 6500, lo: 1100, slide: 0.026, parts: [[1, 0.014], [0.28, 0.055]] },
    punch: { amp: 0.9, f0: 200, f1: 78, fall: 0.042 },
    mech: { kind: 'slide', amp: 0.17, at: 0.036 },
  }),
  revolver: V({
    T: 0.6, drive: 4.6, len: 0.62,
    gas: { amp: 2.1, hi: 9000, lo: 900, slide: 0.034, parts: [[1, 0.02], [0.32, 0.085]] },
    swarm: { rate: 3600, amp: 0.7, tau: 0.075, widen: 11 },
    punch: { amp: 1.15, f0: 170, f1: 55, fall: 0.07 },
    mech: { kind: 'none', amp: 0, at: 0 },
    far: { T: 1.1, cut: 2200, roll: 1.6, weight: 0.45 },
    gain: 1.05, farGain: 1, wet: 0.4,
  }),
  mp7: V({
    T: 0.26, drive: 2.9, len: 0.34,
    gas: { amp: 1.5, hi: 11000, lo: 2100, slide: 0.016, parts: [[1, 0.009], [0.2, 0.034]] },
    swarm: { rate: 4200, amp: 0.46, tau: 0.03, widen: 16 },
    punch: { amp: 0.62, f0: 240, f1: 105, fall: 0.027 },
    mech: { kind: 'bolt', amp: 0.13, at: 0.022 },
    far: { T: 0.65, cut: 2900, roll: 0.9, weight: 0.26 },
    gain: 0.7, farGain: 0.65, wet: 0.28,
  }),
  m4a4: V({
    T: 0.42, drive: 4.4, len: 0.5,
    gas: { amp: 2, hi: 12000, lo: 1500, slide: 0.024, parts: [[1, 0.014], [0.3, 0.06]] },
    swarm: { rate: 4200, amp: 0.66, tau: 0.055, widen: 12 },
    punch: { amp: 0.95, f0: 185, f1: 64, fall: 0.048 },
    mech: { kind: 'bolt', amp: 0.09, at: 0.026 },
    far: { T: 0.95, cut: 2500, roll: 1.7, weight: 0.4 },
    gain: 1, farGain: 1, wet: 0.4,
  }),
  ak74: V({
    T: 0.52, drive: 4.8, len: 0.54,
    gas: { amp: 2.1, hi: 9500, lo: 1150, slide: 0.028, parts: [[1, 0.017], [0.34, 0.066]] },
    swarm: { rate: 3800, amp: 0.72, tau: 0.06, widen: 11 },
    punch: { amp: 1.1, f0: 165, f1: 56, fall: 0.055 },
    mech: { kind: 'ak', amp: 0.13, at: 0.03 },
    far: { T: 1.1, cut: 2200, roll: 1.8, weight: 0.46 },
    gain: 1.02, farGain: 1.02, wet: 0.4,
  }),
  spas12: V({
    T: 1, drive: 5, len: 0.78,
    gas: { amp: 2.4, hi: 7000, lo: 520, slide: 0.045, parts: [[1, 0.03], [0.36, 0.11]] },
    swarm: { rate: 3000, amp: 0.85, tau: 0.095, widen: 8 },
    punch: { amp: 1.4, f0: 125, f1: 40, fall: 0.1 },
    mech: { kind: 'none', amp: 0, at: 0 },
    far: { T: 1.6, cut: 1600, roll: 1.9, weight: 0.6 },
    gain: 1.15, farGain: 1.1, wet: 0.45,
  }),
  sniper: V({
    T: 0.85, drive: 5.4, len: 0.95,
    gas: { amp: 2.6, hi: 12500, lo: 620, slide: 0.04, parts: [[1, 0.024], [0.4, 0.14]] },
    swarm: { rate: 3600, amp: 0.95, tau: 0.13, widen: 8 },
    punch: { amp: 1.4, f0: 120, f1: 34, fall: 0.13 },
    mech: { kind: 'none', amp: 0, at: 0 },
    far: { T: 1.5, cut: 2000, roll: 2.6, weight: 0.6 },
    gain: 1.25, farGain: 1.35, wet: 0.55,
  }),
};

/** Какой голос у оружия, если у id своего нет: трофейный MP7 — чуть ниже тоном, остальное — по классу. */
export const GUN_ALIAS: Partial<Record<WeaponId, { of: string; rate: number }>> = {
  rebel_smg: { of: 'mp7', rate: 0.94 },
};

/** Громкость, раскат и эхо стволов со своим рецептом. */
export const ODD_GUNS = {
  ar2: { gain: 0.95, farGain: 0.9, wet: 0.42 },
  crossbow: { gain: 0.34, farGain: 0, wet: 0.12 },
  rpg: { gain: 1.15, farGain: 1.05, wet: 0.5 },
} as const;

/**
 * Что слышно после выстрела и при перезарядке вблизи (GUN_HANDLING.hear px): pump / boltaction — передёргивание через
 * at с; casing — гильза звенит о землю через casing с (у дробовика — пластик). reload — шаги перезарядки: [звук, доля
 * времени перезарядки 0..1].
 */
export const GUN_HANDLING = {
  hear: 420,
  gain: 0.2,
  /** Свой ствол у уха слышно лучше, чем чужой рядом. */
  own: 1.35,
  cycle: { spas12: ['pump', 0.3], sniper: ['boltaction', 0.5] } as Partial<Record<WeaponId, readonly [string, number]>>,
  casing: { delay: [0.42, 0.62] as const, gain: 0.075, hear: 260 },
  /** Оружие достали или сменили, патроны кончились — щелчок вхолостую. */
  draw: { gain: 0.1 },
  dry: { gain: 0.16 },
  reload: {
    pistol: [['magout', 0.08], ['magin', 0.55], ['slide', 0.86]],
    magnum: [['cylopen', 0.06], ['casings', 0.2], ['shellin', 0.45], ['shellin', 0.6], ['cylclose', 0.88]],
    smg: [['magout', 0.08], ['magin', 0.55], ['slide', 0.86]],
    rifle: [['magout', 0.08], ['magin', 0.54], ['boltrelease', 0.86]],
    pulse: [['cellout', 0.08], ['cellin', 0.6]],
    shotgun: [['shellin', 0.55]],
    crossbow: [['string', 0.15], ['boltrelease', 0.85]],
    sniper: [['boltback', 0.06], ['magout', 0.22], ['magin', 0.6], ['boltfwd', 0.88]],
    launcher: [['cellout', 0.1], ['rocketin', 0.6], ['boltrelease', 0.9]],
    melee: [],
    blade: [],
  } as Record<WeaponClass, readonly (readonly [string, number])[]>,
} as const;
