/**
 * Живность улиц (world/Critters.ts, docs/street-scenes.md «Живность»): голуби, коты, бродячие псы, ночью крысы, газеты по ветру.
 * Только картинка и звук — на людей и на игру не влияют. Расстояния — px мира, время — с, скорость — px/с, часы — 0..24.
 */
export type CritterKind = 'pigeon' | 'cat' | 'dog' | 'rat' | 'paper';

export const CRITTERS = {
  /** Появляются за краем кадра, не дальше beyond px от него; дальше drop от края — исчезают. */
  beyond: 190,
  drop: 330,
  /** Раз в столько с проверяют, кого не хватает, и кто кого пугает. */
  every: 0.25,
  /** Сколько вокруг кадра: [с какого часа, до какого, стай голубей | зверей]. */
  pigeon: { hours: [6, 20.5] as const, flocks: 2, size: [4, 8] as const, spread: 26, scare: 40, player: 34, walk: 14, fly: 150, climb: 74, land: 0.55, /** Садятся, где до людей не ближе room px. */ room: 48 },
  cat: { many: 2, scare: 34, player: 46, walk: 30, run: 150, sit: [6, 20] as const },
  dog: { many: 2, walk: 52, run: 120, sit: [4, 11] as const, lie: [9, 26] as const, follow: [6, 14] as const, bark: 0.1, guard: 96, scene: 300 },
  rat: { hours: [21, 5] as const, many: 3, scare: 66, run: 105, wait: [0.4, 2.6] as const },
  paper: { many: 3, wind: 34, hop: 5, rest: [1.5, 7] as const },
  /** Выстрел ближе shot px распугивает всех. */
  shot: 560,
  /** Дождь сильнее rain — голуби и коты прячутся. */
  rain: 0.3,
  /** Кот мяукнет, с⁻¹. */
  meow: 0.012,
  shade: 'rgba(0,0,0,0.26)',
  /** Окрасы: тело, тёмное, светлое (грудь, крыло). */
  looks: {
    pigeon: [['#7d8794', '#4d5663', '#a9b3bd'], ['#6a727c', '#3f4650', '#8f99a4'], ['#b8bbbb', '#7f8586', '#dadcda'], ['#8a7468', '#5c4a42', '#b09a8c']],
    cat: [['#b8763a', '#7f4c20', '#e0b07a'], ['#77736c', '#474440', '#a8a49b'], ['#2c2a2b', '#171516', '#4a4648'], ['#cfcac0', '#8f8a80', '#ece8de']],
    dog: [['#9a6a3c', '#5f3e20', '#caa070'], ['#6d6861', '#403c37', '#98928a'], ['#35302d', '#1c1917', '#8a5c34'], ['#b9a88c', '#7c6d54', '#dccfb6']],
    rat: [['#3b3531', '#231f1c', '#6b5a50']],
    paper: [['#cfc9b8', '#a49e8e', '#e4dfd0'], ['#bdb6a2', '#8d8674', '#d3ccba']],
  } as Record<CritterKind, readonly (readonly [string, string, string])[]>,
} as const;
