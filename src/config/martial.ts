/**
 * Боевые искусства (docs/melee.md «Школы боя»; systems/Melee.ts, ai/MartialFighter.ts, entities/martial.ts).
 *
 * У каждого — школа (чем и как бьёт) и уровень 0–100 (насколько хорошо): быстрее замах, сильнее удар, раньше видит чужой
 * замах, чаще уходит и ловит на контрприём. Уровень растёт от драк (learn), по нему — ранг (FIGHT_RANKS): чем выше, тем чаще
 * выходят приёмы и тем они круче (Technique).
 * Часть мира WorldFeatures.martial: выкл. — у всех одна серия кулаков (config/melee.ts), как раньше.
 * Время — секунды, расстояния — px, углы — градусы, урон — × FISTS.damage.
 */
import { MELEE, type MeleeStyle, type StrikeDef } from './melee';
import type { CpUnitId, RebelUnitId } from './factions';

export type School = 'street' | 'boxing' | 'karate' | 'sambo' | 'army';
export type Chain = readonly StrikeDef[];

/** Приём: серия ударов, которую боец проводит сам, целиком. rank — с какого ранга умеет (номер в FIGHT_RANKS). */
export interface Technique {
  name: string;
  rank: number;
  chain: Chain;
  /** Добивает: после последнего удара здоровья осталось меньше этой доли — нокаут. */
  finish?: number;
}

/** Ранги бойца: с какого уровня и как зовётся. Последний — единицы на весь город (MARTIAL.who.lethal). */
export const FIGHT_RANKS = [
  { from: 0, name: 'Простак', color: '#a9a69c' },
  { from: 20, name: 'Любитель', color: '#d9d2b8' },
  { from: 40, name: 'Уверенный', color: '#9fd48a' },
  { from: 58, name: 'Уверенный+', color: '#7cc8e8' },
  { from: 75, name: 'Уверенный++', color: '#ffb84d' },
  { from: 92, name: 'Смертоносный', color: '#ff5a4a' },
] as const;
export const LETHAL = FIGHT_RANKS.length - 1;

const S = (d: Partial<StrikeDef> & Pick<StrikeDef, 'name' | 'windup' | 'recover' | 'damage'>): StrikeDef => ({
  motion: 'thrust', side: 1, hand: 1, reach: 1, arc: 42, lunge: 90, knock: 60, stagger: 0.2, stun: 0.6, head: 0.35, ...d,
});

// ——— Удары ———
const jab = S({ name: 'джеб', hand: -1, windup: 0.1, recover: 0.15, damage: 0.58, lunge: 75, knock: 40, stagger: 0.15, head: 0.5 });
const cross = S({ name: 'кросс', windup: 0.13, recover: 0.22, damage: 1.05, reach: 1.08, lunge: 115, knock: 85, stagger: 0.24, stun: 0.8, head: 0.55 });
const bodyHook = S({ name: 'по корпусу', motion: 'slash', hand: -1, windup: 0.15, recover: 0.24, damage: 0.9, reach: 0.92, arc: 55, knock: 45, stagger: 0.28, stun: 1.2, head: 0 });
const hook = S({ name: 'боковой', motion: 'slash', hand: -1, windup: 0.17, recover: 0.3, damage: 1.5, reach: 0.95, arc: 60, lunge: 120, knock: 150, stagger: 0.42, stun: 1.4, head: 0.8, aim: 'high', heavy: true, fell: 0.22 });
const uppercut = S({ name: 'апперкот', windup: 0.21, recover: 0.42, damage: 1.85, reach: 0.92, lunge: 120, knock: 170, stagger: 0.55, stun: 1.6, head: 1, heavy: true, rise: true, fell: 0.5, show: true });

const swingWide = S({ name: 'размашистый', motion: 'slash', windup: 0.27, recover: 0.36, damage: 1.45, arc: 62, lunge: 135, knock: 130, stagger: 0.36, stun: 1, head: 0.7, aim: 'high', fell: 0.12 });
const shovePush = S({ name: 'толчок', limb: 'push', both: true, windup: 0.13, recover: 0.24, damage: 0.15, reach: 0.95, arc: 50, knock: 190, stagger: 0.32, head: 0, fell: 0.08 });
const headbutt = S({ name: 'лбом', limb: 'head', pose: 'butt', windup: 0.2, recover: 0.4, damage: 1.6, reach: 0.72, lunge: 150, knock: 110, stagger: 0.6, stun: 1.6, head: 1, heavy: true, fell: 0.25, show: true });
const kickStreet = S({ name: 'пинок', limb: 'kick', pose: 'front', windup: 0.24, recover: 0.42, damage: 1.2, reach: 1.3, arc: 32, lunge: 60, knock: 250, stagger: 0.42, stun: 1, head: 0, heavy: true, fell: 0.25 });

const lowKick = S({ name: 'лоу-кик', limb: 'kick', pose: 'low', motion: 'slash', windup: 0.15, recover: 0.24, damage: 1, reach: 1.15, arc: 50, lunge: 45, knock: 40, stagger: 0.26, stun: 1.6, head: 0, aim: 'low', fell: 0.06 });
const frontKick = S({ name: 'маэ-гири', limb: 'kick', pose: 'front', windup: 0.18, recover: 0.27, damage: 1.25, reach: 1.35, arc: 30, lunge: 55, knock: 200, stagger: 0.36, stun: 1, head: 0, fell: 0.12 });
const roundHigh = S({ name: 'маваши', limb: 'kick', pose: 'high', motion: 'slash', windup: 0.24, recover: 0.4, damage: 2.2, reach: 1.25, arc: 60, lunge: 60, knock: 210, stagger: 0.6, stun: 1.8, head: 1, aim: 'high', heavy: true, fell: 0.5, show: true });
const sideKick = S({ name: 'йоко-гири', limb: 'kick', pose: 'side', windup: 0.24, recover: 0.38, damage: 1.7, reach: 1.45, arc: 26, lunge: 100, knock: 330, stagger: 0.5, stun: 1.2, head: 0.1, heavy: true, fell: 0.4, show: true });
const spinKick = S({ name: 'вертушка', limb: 'kick', pose: 'high', motion: 'slash', spin: 1, windup: 0.36, recover: 0.46, damage: 2.7, reach: 1.35, arc: 95, wide: true, lunge: 110, knock: 300, stagger: 0.8, stun: 2, head: 1, aim: 'high', heavy: true, fell: 0.8, show: true });

const sweep = S({ name: 'подсечка', limb: 'kick', pose: 'sweep', motion: 'slash', windup: 0.22, recover: 0.36, damage: 0.7, reach: 1.2, arc: 90, wide: true, lunge: 50, knock: 70, stagger: 0.4, stun: 0.6, head: 0, aim: 'low', heavy: true, fell: 0.85, show: true });
const hipThrow = S({ name: 'бросок через бедро', limb: 'grab', both: true, pose: 'throw', windup: 0.2, recover: 0.62, damage: 2.4, reach: 0.86, arc: 46, lunge: 120, knock: 0, stagger: 0.5, head: 0, heavy: true, throws: 'hip', show: true });
const legsThrow = S({ name: 'проход в ноги', limb: 'grab', both: true, pose: 'throw', windup: 0.24, recover: 0.6, damage: 2.6, reach: 1.15, arc: 40, lunge: 230, knock: 0, stagger: 0.5, head: 0, aim: 'low', heavy: true, throws: 'legs', show: true });

const elbow = S({ name: 'локтем', limb: 'elbow', motion: 'slash', windup: 0.13, recover: 0.2, damage: 1.25, reach: 0.78, arc: 55, lunge: 110, knock: 60, stagger: 0.32, stun: 1, head: 0.75, ext: 0.45 });
const knee = S({ name: 'коленом', limb: 'knee', pose: 'knee', windup: 0.16, recover: 0.27, damage: 1.45, reach: 0.75, arc: 40, lunge: 130, knock: 70, stagger: 0.4, stun: 1.4, head: 0.1 });
const trip = S({ ...sweep, name: 'подножка', windup: 0.2, damage: 0.8, fell: 0.8 });
const armyThrow = S({ ...hipThrow, name: 'бросок с захватом', windup: 0.26 });

// Чем кончаются обычные серии: тяжёлые, но без зрелищных приёмов — те выходят отдельно (Technique).
const roundMid = S({ name: 'маваши в корпус', limb: 'kick', pose: 'side', motion: 'slash', windup: 0.23, recover: 0.36, damage: 1.6, reach: 1.3, arc: 52, lunge: 60, knock: 190, stagger: 0.42, stun: 1.2, head: 0, heavy: true, fell: 0.18 });
const ankle = S({ name: 'подбив', limb: 'kick', pose: 'sweep', motion: 'slash', windup: 0.22, recover: 0.36, damage: 0.95, reach: 1.15, arc: 60, lunge: 50, knock: 60, stagger: 0.36, stun: 1, head: 0, aim: 'low', heavy: true, fell: 0.36 });
const shoulderBump = S({ name: 'плечом', limb: 'push', both: true, windup: 0.18, recover: 0.34, damage: 1.25, reach: 0.95, arc: 46, lunge: 170, knock: 230, stagger: 0.42, stun: 0.9, head: 0, heavy: true, fell: 0.25 });

// ——— Зрелищное: только в приёмах ———
const quick = S({ ...jab, name: 'очередь', windup: 0.06, recover: 0.06, damage: 0.45, lunge: 50 });
const quickR = S({ ...quick, hand: 1 });
const flyPunch = S({ ...cross, name: 'удар с прыжка', windup: 0.27, recover: 0.45, damage: 2.5, reach: 1.2, lunge: 220, knock: 300, stagger: 0.7, head: 1, aim: 'high', heavy: true, fell: 0.85, show: true, hop: 9 });
const flyKnee = S({ ...knee, name: 'колено в прыжке', windup: 0.27, recover: 0.45, damage: 2.5, reach: 0.95, lunge: 220, knock: 240, stagger: 0.7, stun: 1.8, head: 0.9, aim: 'high', heavy: true, fell: 0.85, show: true, hop: 11 });
const flyKick = S({ ...sideKick, name: 'удар в прыжке', windup: 0.34, recover: 0.5, damage: 2.9, reach: 1.5, lunge: 240, knock: 480, stagger: 0.9, stun: 2, head: 0.8, aim: 'high', fell: 1, hop: 13 });
const doubleSpin = S({ ...spinKick, name: 'двойная вертушка', windup: 0.46, damage: 3.1, fell: 0.95, turns: 2 });
const shoulderThrow = S({ ...hipThrow, name: 'бросок через плечо', windup: 0.24, damage: 2.9, toss: { h: 27, dist: 46, turns: 0, time: 0.54 } });
const mill = S({ ...hipThrow, name: 'мельница', windup: 0.26, damage: 3.2, toss: { h: 33, dist: 52, turns: 1, time: 0.68 } });
const suplex = S({ ...hipThrow, name: 'бросок прогибом', windup: 0.28, damage: 3.6, toss: { h: 24, dist: 34, turns: 0, time: 0.5 } });

/** Пинок с оружием в руках: отбросить и снова замахнуться. */
const boot = S({ ...kickStreet, name: 'сапогом', windup: 0.2, recover: 0.32, heavy: false, fell: 0.18 });

export interface SchoolDef {
  name: string;
  /** Обычные серии: заканчиваются тяжёлым. Игрок — по очереди, NPC — по удаче. Простак дерётся сериями ROOKIE. */
  combos: readonly Chain[];
  /** Чем встречает NPC от «Уверенного» сразу после уклона или парирования. */
  counter: StrikeDef;
  /** Приёмы школы по рангам; к ним — общие (COMMON_MOVES). */
  moves: readonly Technique[];
  /**
   * Повадка NPC: держится дальше удара на band px, обходит со скоростью circle × шаг, ждёт × wait, идёт вперёд press × шаг; на
   * замах отвечает (веса): slip — уклон, parry — перехват, block — закрылся, step — шаг назад, hit — навстречу. bob — «челнок».
   */
  ai: { band: number; circle: number; wait: number; press: number; slip: number; parry: number; block: number; step: number; hit: number; bob: number };
  /** Крики (не чаще MARTIAL.shout.every). */
  lines: readonly string[];
}

/** Простак, чему бы ни учился, машет как умеет. */
export const ROOKIE: readonly Chain[] = [MELEE.styles.fists, [swingWide, kickStreet]];

/** Приёмы, которым научится любой, лишь бы хватило ранга. */
export const COMMON_MOVES: readonly Technique[] = [
  { name: 'бросок через бедро', rank: 2, chain: [shovePush, hipThrow] },
  { name: 'подсечка', rank: 2, chain: [jab, sweep] },
  { name: 'бросок через плечо', rank: 4, chain: [knee, shoulderThrow] },
];

export const SCHOOLS: Record<School, SchoolDef> = {
  street: {
    name: 'уличная драка',
    combos: [MELEE.styles.fists, [swingWide, kickStreet], [shovePush, swingWide, kickStreet], [jab, swingWide, swingWide, kickStreet]],
    counter: headbutt,
    moves: [
      { name: 'пинок с разбега', rank: 1, chain: [S({ ...kickStreet, name: 'пинок с разбега', lunge: 170, damage: 1.6, fell: 0.7, show: true, hop: 5 })] },
      { name: 'лбом в нос', rank: 2, chain: [headbutt] },
      { name: 'коленом и лбом', rank: 3, chain: [knee, headbutt] },
      { name: 'с вертушки по-дворовому', rank: 4, chain: [swingWide, elbow, roundHigh] },
      { name: 'мясорубка', rank: 5, finish: 0.3, chain: [quick, quickR, swingWide, knee, headbutt] },
    ],
    ai: { band: 10, circle: 0.55, wait: 1, press: 1.1, slip: 0.5, parry: 0.3, block: 2, step: 1.2, hit: 1.4, bob: 0 },
    lines: ['На!', 'Получай!', 'Ну, давай!', 'Ща как дам!', 'Иди сюда!'],
  },
  boxing: {
    name: 'бокс',
    combos: [[jab, jab, cross, hook], [jab, bodyHook, hook], [cross, hook], [jab, cross, bodyHook, hook]],
    counter: uppercut,
    moves: [
      { name: 'двойка в печень', rank: 1, chain: [jab, S({ ...bodyHook, name: 'в печень', damage: 1.5, stagger: 0.6, heavy: true, fell: 0.4, show: true })] },
      { name: 'апперкот', rank: 2, chain: [bodyHook, uppercut] },
      { name: 'двойка и апперкот', rank: 3, chain: [jab, cross, uppercut] },
      { name: 'удар с прыжка', rank: 4, chain: [bodyHook, flyPunch] },
      { name: 'пулемёт', rank: 5, finish: 0.3, chain: [quick, quickR, quick, quickR, bodyHook, uppercut] },
    ],
    ai: { band: 7, circle: 0.8, wait: 0.8, press: 1.25, slip: 2.4, parry: 0.5, block: 1.6, step: 1, hit: 0.6, bob: 0.75 },
    lines: ['Двоечка!', 'Работаем!', 'Подбородок держи!', 'Раунд!', 'Бокс — это шахматы.'],
  },
  karate: {
    name: 'карате',
    combos: [[frontKick, cross, roundMid], [lowKick, jab, roundMid], [cross, cross, roundMid], [lowKick, frontKick, roundMid]],
    counter: roundHigh,
    moves: [
      { name: 'йоко-гири', rank: 1, chain: [sideKick] },
      { name: 'маваши в голову', rank: 2, chain: [lowKick, roundHigh] },
      { name: 'вертушка', rank: 3, chain: [frontKick, spinKick] },
      { name: 'двойная вертушка', rank: 4, chain: [doubleSpin] },
      { name: 'удар в прыжке', rank: 4, chain: [cross, flyKick] },
      { name: 'ураган', rank: 5, finish: 0.3, chain: [lowKick, roundMid, roundHigh, flyKick] },
    ],
    ai: { band: 20, circle: 0.6, wait: 1.25, press: 1.35, slip: 1.6, parry: 1.6, block: 0.5, step: 1.6, hit: 0.7, bob: 0.25 },
    lines: ['Кия-а!', 'Кия!', 'Хай!', 'Осс!', 'Тело — оружие.'],
  },
  sambo: {
    name: 'самбо',
    combos: [[jab, shoulderBump], [lowKick, ankle], [jab, cross, shoulderBump], [shovePush, ankle]],
    counter: hipThrow,
    moves: [
      { name: 'подсечка', rank: 1, chain: [sweep] },
      { name: 'проход в ноги', rank: 2, chain: [legsThrow] },
      { name: 'бросок через плечо', rank: 3, chain: [shoulderThrow] },
      { name: 'мельница', rank: 4, chain: [shovePush, mill] },
      { name: 'бросок прогибом', rank: 5, finish: 0.35, chain: [elbow, knee, suplex] },
    ],
    ai: { band: 4, circle: 0.5, wait: 0.75, press: 1.3, slip: 1, parry: 3, block: 1, step: 0.4, hit: 0.5, bob: 0 },
    lines: ['Иди-ка сюда!', 'Полетели!', 'На ковёр!', 'Отдохни полежи.', 'Держись за воздух!'],
  },
  army: {
    name: 'армейский рукопашный бой',
    combos: [[elbow, knee, kickStreet], [lowKick, cross, ankle], [jab, elbow, knee, kickStreet], [frontKick, cross, ankle]],
    counter: armyThrow,
    moves: [
      { name: 'подножка', rank: 1, chain: [trip] },
      { name: 'локтем и подножка', rank: 2, chain: [elbow, trip] },
      { name: 'бросок с захватом', rank: 3, chain: [knee, armyThrow] },
      { name: 'колено в прыжке', rank: 4, chain: [elbow, flyKnee] },
      { name: 'на поражение', rank: 5, finish: 0.35, chain: [elbow, knee, elbow, flyKnee] },
    ],
    ai: { band: 8, circle: 0.5, wait: 0.75, press: 1.3, slip: 1, parry: 2.2, block: 1.2, step: 0.6, hit: 1, bob: 0 },
    lines: ['Лежать!', 'Спокойно!', 'Отставить!', 'Мордой вниз!', 'Не дёргайся!'],
  },
};

const B = MELEE.styles.baton;
const K = MELEE.styles.blade;
const bootHard = S({ ...boot, name: 'сапогом в грудь', damage: 1.7, knock: 330, heavy: true, fell: 0.7, show: true });
/** С оружием в руках: обученный (уровень от MARTIAL.armed.from) вставляет пинки; приёмы — ногами и захватом, дубинкой — оглушить. */
export const ARMED: Partial<Record<MeleeStyle, { plain: readonly Chain[]; trained: readonly Chain[]; moves: readonly Technique[] }>> = {
  baton: {
    plain: [B],
    trained: [B, [B[0], boot, B[1], B[2]], [B[0], lowKick, B[2]]],
    moves: [
      { name: 'сапогом в грудь', rank: 1, chain: [bootHard] },
      { name: 'дубинкой и подножка', rank: 2, chain: [B[0], trip] },
      { name: 'бросок с захватом', rank: 3, chain: [knee, armyThrow] },
      { name: 'два удара и вертушка', rank: 4, chain: [B[0], B[1], spinKick] },
    ],
  },
  blade: {
    plain: [K],
    trained: [K, [K[0], boot, K[2]], [K[0], K[1], lowKick, K[2]]],
    moves: [
      { name: 'сапогом в грудь', rank: 1, chain: [bootHard] },
      { name: 'подсечка', rank: 2, chain: [sweep] },
      { name: 'коленом и бросок', rank: 3, chain: [knee, hipThrow] },
    ],
  },
};

export const MARTIAL = {
  /** От уровня 0 к уровню 100: × замаха, × урона, × урона по себе (стойкость), × шанса сбить с ног; сопротивление падению — доля уровня цели. */
  /** Урон кулаков, ног и бросков × : драка — зрелище на 15–25 с, а не три удара (с дубинкой и ножом — как есть). */
  damage: 0.58,
  skill: { windup: [1.25, 0.86] as const, damage: [0.85, 1.15] as const, tough: [1, 0.62] as const, fell: [0.6, 1.25] as const, footing: 0.45 },
  armed: { from: 40 },
  /**
   * Приём (Technique; у игрока — клавиша над соперником, systems/Openings.ts, у NPC — сам, ai/MartialFighter.ts): соперник
   * открывается в среднем раз в every[ранг] с боя вплотную. × edge: 1 + разница уровней ÷ per, в пределах min–max; Простаку —
   * только против того, кто слабее хотя бы на rookie. × when: сбит ударом, провалился мимо, выдохся, закрылся блоком.
   * Сразу после своего уклона или перехвата — с шансом counter[ранг].
   */
  move: {
    every: [14, 7.5, 5, 3.5, 2.4, 1.6] as const,
    edge: { per: 35, min: 0.25, max: 2.2, rookie: 6 },
    when: { stagger: 2.2, whiff: 2.6, tired: 1.6, block: 1.3 },
    counter: [0.1, 0.4, 0.6, 0.75, 0.9, 1] as const,
    /** Клавиша горит time с (× от разницы уровней: spread), следующая — не раньше gap с; ближе reach px; прошла — E ещё grace с ничего другого не делает. */
    prompt: { time: 1.15, spread: [0.75, 1.35] as const, gap: 1.1, reach: 48, grace: 0.45 },
    /** × урона ударов приёма; недобор здоровья до нокаута — Technique.finish. */
    damage: 1,
    /** Во время приёма: скользит к сопернику до glide px/с, если тот не дальше slack px сверх удара; отход между ударами × rest; держит соперника ещё hold с. */
    glide: 260, slack: 34, rest: 0.45, hold: 0.22,
    /** Отброс у ударов не последних ×; урон по проводящему ×. */
    pull: 0.2, armor: 0.5,
    /** Не повторяется: только что проведённый приём выбирают в столько раз реже. */
    again: 0.15,
  },
  /**
   * Смертоносный голыми руками может убить одним ударом: шанс за попавший мимо блока удар — light, тяжёлый, последний в приёме или
   * бросок — heavy. Мастерство цели сбавляет шанс (на hold при уровне 100), каска — на helmet × защиту головы.
   */
  lethal: { light: 0.015, heavy: 0.09, hold: 0.6, helmet: 0.7 },
  /**
   * Опыт (entities/martial.ts learn): за что сколько; × (1 + разница уровней ÷ per) в пределах min–max — слабый ничему не научит;
   * соперник не отбивался — × idle; NPC — × npc. Всё, что набрал, — доля пути от исходного уровня до 100: чем ближе к потолку,
   * тем медленнее (в квадрате; full — опыта на половину пути). Равные соперники: Любитель — после 3 драк, Уверенный — после 10,
   * «+» — 20, «++» — 40, Смертоносный — больше сотни. NPC выше cap не вырастет: Смертоносными рождаются, а игрок им станет.
   */
  learn: {
    gain: { hit: 0.1, heavy: 0.2, taken: 0.07, block: 0.05, evade: 0.25, parry: 0.3, move: 0.7, ko: 1.4, beaten: 1 },
    per: 40, min: 0.08, max: 2, idle: 0.12, npc: 0.6, full: 130, cap: 91,
    /** Соперник «отбивался», если замахивался за последние fresh с; итог драки в журнал — через calm с после неё. */
    fresh: 8, calm: 4,
  },
  /**
   * Уклон: держится time с, шаг вбок push px/с; ушёл от удара — бьющий проваливается (отход длиннее на miss с), а у ушедшего
   * counter с на контрприём: замах × counterWindup, урон × counterMul, блоком не остановить. Новый уклон — не раньше gap с.
   */
  evade: { time: 0.3, push: 62, miss: 0.22, counter: 0.7, gap: 0.55 },
  counter: { windup: 0.7, mul: 1.3 },
  /** Рывок (Space) в первые early с — тоже уклон. */
  dash: { early: 0.2 },
  /**
   * Сбит с ног: лежит time с (мастер — короче на quick), потом встаёт с колена (rise с) или — уровень от kip — вскакивает разгибом.
   * После подъёма guard с снова не свалить: дать очухаться.
   */
  fell: { time: [1.1, 1.7] as const, quick: 0.5, rise: 0.32, kip: 62, kipTime: 0.3, guard: 1.4, push: 60 },
  /**
   * Бросок: летит flight с, поднимаясь на height px, падает в dist px от бросающего; упал — урон, лежит дольше (stay). Не дался
   * (resist: база + разница уровней) — расцепились, оба качнулись. На кого упал (domino px) — того сбивает с шансом knock.
   */
  throw: { flight: 0.44, height: 17, dist: 30, stay: 1.35, resist: { base: 0.1, perLevel: 0.006, min: 0.04, max: 0.6 }, domino: { r: 21, knock: 0.45, push: 120, time: 0.9 } },
  /** Отбросили в стену ближе reach px (сильный удар — knock от from): ещё урон × mul удара, сбит дольше, чаще падает. */
  slam: { from: 180, reach: 24, mul: 0.45, stagger: 0.3, fell: 0.25 },
  /**
   * Держит удар: сбит короче на hold × уровень; получает подряд (чаще gap с) — каждый раз ещё короче (× repeat): серией, да ещё
   * вдвоём, не заколотить до конца.
   */
  poise: { hold: 0.4, gap: 0.9, repeat: 0.55 },
  /** Лоу-кик: хромает столько секунд. */
  deadLeg: 2.2,
  /** Силы (Character.stamina, часть мира dash): удар, тяжёлый, приём; ниже low — замах и урон хуже (tired). Мастер тратит меньше на thrift. */
  stamina: { strike: 0.022, heavy: 0.05, special: 0.07, thrift: 0.45, low: 0.18, tired: { windup: 1.25, damage: 0.8 } },
  /** Пьяный (Character.drunk от from): промахнулся тяжёлым — с шансом trip падает сам; зато чаще уходит от удара (дёргает его): + sway. */
  drunk: { from: 0.45, trip: 0.45, sway: 0.18 },
  /**
   * Как дерётся NPC: видит замах через react с (уровень 0 → 100), отвечает на него с шансом defend; серия обрывается раньше
   * с шансом stop за удар (новичок); одного разом бьют не больше crowd человек, остальные ходят кругом на ring px дальше.
   */
  ai: {
    react: [0.22, 0.05] as const, defend: [0.3, 0.94] as const,
    /** Только что получил — настороже: замах видит раньше (× react) и закрывается охотнее (+ defend), wary с после удара. */
    wary: { time: 0.7, react: 0.55, defend: 0.25 },
    /** Соперник наседает — сам не лезет, работает вторым номером, с шансом hold (уличный — нет: рубится навстречу). */
    hold: 0.85, stop: [0.38, 0.05] as const,
    wait: [0.35, 1.05] as const, back: [0.3, 0.6] as const, guard: [0.3, 0.55] as const, turn: 1.6, press: 2.6,
    crowd: 2, ring: 24,
    /**
     * Робеют: соперник сильнее на awe уровней — подходят по одному; упал — следующий заход позже (× shy за каждое падение, у
     * новичка — полностью, у мастера — нет).
     */
    awe: 28, shy: 0.55, crowdSeek: 90, tired: 0.22,
    /** Замах любого противника ближе watch px виден (сбоку и сзади — хуже: × behind к шансу ответить). */
    watch: 66, behind: 0.45,
    /** Соперник лежит: отходит на respect px и ждёт, дразнит с шансом taunt. */
    respect: 40, taunt: 0.45,
  },
  shout: { every: 3.5, chance: 0.22, show: 0.7 },
  taunts: ['Вставай!', 'Подъём!', 'Ну что, хватит?', 'Уже всё?', 'Отдохнул? Давай ещё.', 'Я жду.'],
  /** Драка дольше, чем просто на кулаках: до time с. Избитый (здоровье ниже hp доли, падал) сдаётся с шансом yield за подъём. */
  brawl: { time: [26, 44] as const, hp: 0.42, yield: 0.45 },
  /** Зеваки: встают кругом в ring px, держась от драки не ближе; на зрелищный приём кричат с шансом cheer (не чаще every с) и вскидывают руки. */
  crowd: { ring: [74, 104] as const, speed: 0.75, cheer: 0.4, every: 1.4, hands: 1.1 },
  lines: {
    yield: ['Всё, всё! Сдаюсь!', 'Хватит, хватит!', 'Твоя взяла…', 'Лежачего не бьют!'],
    win: ['То-то же!', 'Кто следующий?', 'Запомни меня.', 'Иди проспись.', 'Ещё есть желающие?'],
    show: ['Ого!', 'Вот это да!', 'Ничего себе!', 'Красиво пошёл!', 'Как в кино!'],
    throw: ['Полетел!', 'Ух, как он его!', 'Приземлился!', 'Ой, больно…', 'Вот это бросок!'],
    ko: ['Нокаут!', 'Готов!', 'Уноси готовенького!', 'Чисто сработал!', 'Ну и удар!'],
    dodge: ['Мимо!', 'Увернулся!', 'Как уж!'],
    kill: ['Он его убил!', 'Насмерть…', 'С одного удара!', 'Зовите патруль!', 'Не дышит!'],
  },
  /** Кто чему учился: школы и уровни. Горожане — trained обучены, из них master — мастера; остальные — улица. */
  who: {
    cp: { rct: 24, cdt: 18, pcu3: 38, pcu2: 48, pcu1: 58, ofc: 62, su3: 82, su2: 52, su1: 46, guard: 76, insp: 45, epu: 60, qm: 26, instr: 88 } as Record<CpUnitId, number>,
    ota: 88,
    rebel: { recruit: 28, soldier: 44, veteran: 60, medic: 36, demo: 42, pyro: 42, leader: 72, hydra_rct: 72, hydra_sergeant: 84, hydra_sniper: 66, commando: 90, partisan: 46, agent: 88 } as Record<RebelUnitId, number>,
    /** Повстанцы: часть пришла со своей школой. */
    rebelOwn: 0.35,
    trained: 0.22, master: 0.13,
    level: { trained: [42, 76] as const, master: [78, 91] as const, street: [4, 38] as const, bandit: [34, 66] as const, lethal: [93, 99] as const },
    /** Смертоносные: авторитеты банд — все, прочие горожане — такая доля (один-два на город). */
    lethal: 0.008,
    /** Бандит обучен чаще. */
    bandit: 0.45,
    /** Грузчики, докеры и прочие с тяжёлой работой — крепче на улице на столько. */
    strong: 14,
    schools: [['boxing', 0.34], ['sambo', 0.32], ['karate', 0.24], ['army', 0.1]] as readonly (readonly [School, number])[],
    bouncer: ['sambo', 84] as readonly [School, number],
    /** Игрок начинает Простаком (в банде — уже дрался): школа по жребию, дальше растёт сам; на службе — выучка службы. */
    player: 12, playerGang: 24,
  },
} as const;

/**
 * Как это выглядит: название приёма над дракой (rise px вверх за time с), след ноги × kick и его высота, замирание кадра на
 * нокауте и броске (реальные секунды), тряска; полёт — оборотов turns.
 */
export const MARTIAL_LOOK = {
  label: { time: 1.05, rise: 13, y: -27, kill: 'СМЕРТЕЛЬНЫЙ УДАР', killTime: 1.8, font: '700', size: 6.4, color: '#ffe9a8', counter: '#9fe8ff', stroke: 'rgba(20,14,8,0.85)', from: 1.1, rankTime: 2.6, rankSize: 1.35 },
  /** Клавиша приёма над соперником, px экрана: круг r, кольцо времени, название; pop — за сколько с «впрыгивает»; done — вспышка по нажатию. */
  key: {
    r: 20, ring: 4, lift: 32, gap: 7, pop: 0.13, popFrom: 1.7, done: 0.28, late: 0.35,
    back: 'rgba(14,16,20,0.92)', rim: 'rgba(255,255,255,0.22)', time: '#ffd257', soon: '#ff6a4a', text: '#fff6dc', hit: '#9fffb0',
    keyFont: '800 21px "PT Sans Narrow", "Segoe UI", Arial, sans-serif', nameFont: '700 14px "PT Sans Narrow", "Segoe UI", Arial, sans-serif', nameBack: 'rgba(14,16,20,0.78)',
  },
  trail: { kick: 1.75, high: -7, low: 9, mid: 1 },
  hitstop: { ko: 0.2, throw: 0.09, evade: 0.045 },
  shake: { throw: 3.4, fall: 1.6, slam: 2.6 },
  flight: { turns: 1 },
  cheer: { rate: 9, amp: 1.6, y: -13, x: 7 },
} as const;
