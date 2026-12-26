import type { MeleeStyle, StrikeDef } from '../config/melee';
import type { Technique } from '../config/martial';
import type { WeaponId } from '../config/items';
import type { Character } from './Character';

/** Удар в работе (systems/Melee.ts): замах с start до at, урон в at, отход до end. */
export interface MeleeAttack {
  style: MeleeStyle;
  /** Что было в руках при замахе (сменил — удар сорван). */
  weapon: WeaponId | null;
  strike: StrikeDef;
  /** Номер удара в серии (0…). */
  step: number;
  /** На кого замахнулся (null — ни на кого): NPC бьёт только его (ушёл — мимо), игрок — его, а ушёл — кто подвернулся. */
  aim: Character | null;
  start: number;
  at: number;
  end: number;
  /** Контрприём (после уклона или перехвата): сильнее, блоком не остановить. */
  counter?: boolean;
  /** Удар приёма (MeleeState.move): sure — не закрыться и не уйти, last — последний в нём. */
  sure?: boolean;
  last?: boolean;
  /** Удар нанесён (или сорван); попал ли; сбили замах — анимация обрывается. */
  done: boolean;
  hit: boolean;
  broken: boolean;
}

/** Проводит приём (systems/Melee.ts perform): чем, на ком, какой удар сейчас; sure — первый удар прошёл (у игрока — сразу): соперник не вырвется. */
export interface MoveRun {
  tech: Technique;
  foe: Character;
  step: number;
  sure: boolean;
}

/** Летит от броска (systems/Melee.ts): откуда, куда, на какую высоту, кто бросил и чем. Земля — в until. */
export interface Flight {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  at: number;
  until: number;
  h: number;
  by: Character;
  strike: StrikeDef;
  /** Переворачивается вправо или влево. */
  turn: 1 | -1;
  /** × урона (бросок в приёме — часть приёма); добивающий (Technique.finish): здоровья осталось меньше этой доли — нокаут, 0 — обычный. */
  mul: number;
  finish: number;
}

/** Ближний бой персонажа: удар, серия, блок, сбит, нокаут — для логики и отрисовки (игровое время). */
export interface MeleeState {
  attack: MeleeAttack | null;
  /** Следующий удар серии и до какого времени она продолжается. */
  combo: number;
  comboUntil: number;
  /** Блок поднят и с какого времени (парирование); пробит — не закрыться до guardBreak. */
  block: boolean;
  blockSince: number;
  guardBreak: number;
  /** Сбит ударом: не бьёт, замах сорван — до. */
  stagger: number;
  /** Нокаут: лежит до. */
  ko: number;
  /** Стойка (кулаки видны, пешка лицом к противнику) до; engaged — стойка сейчас (ставит бой каждый тик). */
  stance: number;
  engaged: boolean;
  /** Последний полученный удар: когда, направление удара (рад), сила 0..1 — вздрагивание и вспышка. */
  struckAt: number;
  struckAng: number;
  struckPow: number;
  /** Выпад или отброс: до этого времени скорость не считается бегом. */
  impulse: number;
  /** Нажал удар раньше времени — выйдет сам до этого времени. */
  queued: number;
  // ——— Боевые искусства (часть мира martial, config/martial.ts) ———
  /** Какая из комбинаций школы сейчас. */
  chain: number;
  /** Уклон до (и когда начат), в какую сторону; следующий — не раньше evadeNext; контрприём — до counter. */
  evade: number;
  evadeAt: number;
  evadeSide: 1 | -1;
  evadeNext: number;
  counter: number;
  /** NPC успел перехватить удар (у игрока решает время, как всегда). */
  parryOk: boolean;
  /** Сбит с ног: лежит до; сколько раз падал в этой драке; снова не свалить до footing; когда вскочил разгибом. */
  fell: number;
  downs: number;
  footing: number;
  kipAt: number;
  flight: Flight | null;
  /** Проводит приём сейчас; прошлый приём (не повторяться); кто ударил последним. */
  move: MoveRun | null;
  lastMove: Technique | null;
  struckBy: Character | null;
  /** Кого сейчас теснит и до какого времени (одного бьют не всей толпой). */
  press: Character | null;
  pressUntil: number;
}

export function newMeleeState(): MeleeState {
  return {
    attack: null, combo: 0, comboUntil: 0, block: false, blockSince: -1e9, guardBreak: 0, stagger: 0, ko: 0,
    stance: 0, engaged: false, struckAt: -1e9, struckAng: 0, struckPow: 0, impulse: 0, queued: 0,
    chain: 0, evade: 0, evadeAt: -1e9, evadeSide: 1, evadeNext: 0, counter: 0, parryOk: false, fell: 0, downs: 0, footing: 0, kipAt: -1e9,
    flight: null, move: null, lastMove: null, struckBy: null, press: null, pressUntil: 0,
  };
}

/** Сбросить (гибель, возрождение). */
export function resetMelee(m: MeleeState): void {
  Object.assign(m, newMeleeState());
}
