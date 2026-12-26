/** Описание — docs/melee.md «Школы боя». */
import type { Character } from './Character';
import type { FactionId } from '../config/factions';
import type { ProfessionId } from '../config/professions';
import { cpUnit, rebelUnitOf } from '../config/factions';
import type { MeleeStyle } from '../config/melee';
import type { Rng } from '../core/rng';
import { ARMED, COMMON_MOVES, FIGHT_RANKS, MARTIAL, SCHOOLS, type School, type Technique } from '../config/martial';

/** Чему учился и насколько хорошо дерётся (0–100). Служба и работа, при которых посчитано: сменились — пересчитать. */
export interface FightSkill {
  school: School;
  level: number;
  /** Уровень без опыта (служба, работа, жребий); нет — нынешний и есть исходный. */
  base?: number;
  faction: FactionId;
  rank: number;
  profession: ProfessionId | null;
}

/** Постоянное «случайное» число 0..1 человека: без ГСЧ мира — кто чему учился, от хода игры не зависит. */
function lot(pid: number, salt: number): number {
  let h = Math.imul(pid + 1, 2654435761) ^ Math.imul(salt + 11, 1597334677);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const between = (r: readonly [number, number], k: number): number => Math.round(r[0] + (r[1] - r[0]) * k);

function schoolBy(k: number): School {
  let left = k;
  for (const [id, share] of MARTIAL.who.schools) if ((left -= share) < 0) return id;
  return 'boxing';
}

const HARD_WORK: ReadonlySet<string> = new Set(['loader', 'janitor', 'courier']);

/** Набранный опыт: какую долю пути от исходного уровня до 100 прошёл; школа, раз и навсегда (игрок). */
export interface FightTraining {
  grown: number;
  school: School | null;
}

export const newTraining = (): FightTraining => ({ grown: 0, school: null });

const grow = (base: number, grown: number): number => base + (100 - base) * grown;

function assign(c: Character): FightSkill {
  const W = MARTIAL.who;
  const a = lot(c.pid, 1);
  const b = lot(c.pid, 2);
  const d = lot(c.pid, 3);
  // Смертоносные — наперечёт: выше cap без опыта только авторитеты и редкие горожане (lethal).
  const as = (school: School, level: number, top: number = MARTIAL.learn.cap): FightSkill => {
    const base = Math.max(0, Math.min(top, level));
    return { school, level: grow(base, c.training.grown), base, faction: c.faction, rank: c.rank, profession: c.profession };
  };
  const spread = Math.round((d - 0.5) * 12);
  switch (c.faction) {
    case 'cp':
      return as('army', W.cp[cpUnit(c.rank).unit] + spread);
    case 'ota':
      return as('army', W.ota + spread);
    case 'rebel': {
      const unit = rebelUnitOf(c.profession)?.def.unit ?? 'recruit';
      return as(a < W.rebelOwn ? schoolBy(b) : 'army', W.rebel[unit] + spread);
    }
    case 'citizen':
      break;
    default:
      return as('street', 8 + Math.round(d * 14));
  }
  if (c.profession === 'bouncer') return as(W.bouncer[0], W.bouncer[1]);
  const gang = c.gang >= 0 || c.profession === 'bandit';
  if (c.isPlayer) return as((c.training.school ??= schoolBy(b)), gang ? W.playerGang : W.player);
  if (c.profession === 'gang_boss' || lot(c.pid, 5) < W.lethal) return as(schoolBy(b), between(W.level.lethal, d), 100);
  if (a < (gang ? W.bandit : W.trained)) {
    const master = lot(c.pid, 4) < W.master;
    return as(schoolBy(b), between(master ? W.level.master : W.level.trained, d));
  }
  const strong = c.profession !== null && HARD_WORK.has(c.profession) ? W.strong : 0;
  return as('street', between(gang ? W.level.bandit : W.level.street, d) + strong);
}

/** Школа и уровень человека (считаются один раз; повысили или сменил службу — заново). */
export function fightSkill(c: Character): FightSkill {
  const f = c.fight;
  if (f && f.faction === c.faction && f.rank === c.rank && f.profession === c.profession) return f;
  return (c.fight = assign(c));
}

/** Доля уровня 0..1. */
export const fightK = (c: Character): number => fightSkill(c).level / 100;

/** Номер ранга по уровню (FIGHT_RANKS). */
export function rankAt(level: number): number {
  let r = 0;
  while (r + 1 < FIGHT_RANKS.length && level >= FIGHT_RANKS[r + 1].from) r++;
  return r;
}

export const fightRank = (c: Character): number => rankAt(fightSkill(c).level);

/** Сколько пройдено от своего ранга до следующего, 0..1 (последний — 1). */
export function rankProgress(c: Character): number {
  const { level } = fightSkill(c);
  const r = rankAt(level);
  return r + 1 < FIGHT_RANKS.length ? (level - FIGHT_RANKS[r].from) / (FIGHT_RANKS[r + 1].from - FIGHT_RANKS[r].from) : 1;
}

/** «Уверенный+ · самбо» — для карточки, таблички и журнала. */
export function fightText(c: Character): string {
  const f = fightSkill(c);
  return `${FIGHT_RANKS[rankAt(f.level)].name} · ${SCHOOLS[f.school].name}`;
}

/** Во сколько раз чаще обычного c ловит foe на приём: кто выше уровнем — чаще. 0 — Простаку против равного не по зубам. */
export function edge(c: Character, foe: Character): number {
  const E = MARTIAL.move.edge;
  const d = fightSkill(c).level - fightSkill(foe).level;
  if (d < E.rookie && fightRank(c) === 0) return 0;
  return Math.max(E.min, Math.min(E.max, 1 + d / E.per));
}

const pool: Technique[] = [];
const weights: number[] = [];

/** Приём по рангу: чем круче, тем вероятнее; только что проведённый — редко; закрылся блоком — скорее бросок. */
export function pickMove(rng: Rng, c: Character, foe: Character, style: MeleeStyle, last: Technique | null): Technique | null {
  const r = Math.max(1, fightRank(c));
  pool.length = weights.length = 0;
  let sum = 0;
  for (const list of style === 'fists' ? [SCHOOLS[fightSkill(c).school].moves, COMMON_MOVES] : [ARMED[style]?.moves ?? []]) {
    for (const t of list) {
      if (t.rank > r) continue;
      const end = t.chain[t.chain.length - 1];
      const w = (list === COMMON_MOVES ? 0.6 : 1) * (1 + t.rank) ** 1.4 * (t === last ? MARTIAL.move.again : 1) * (foe.melee.block && end.limb === 'grab' ? 2.5 : 1);
      pool.push(t);
      weights.push(w);
      sum += w;
    }
  }
  let k = rng.next() * sum;
  for (let i = 0; i < pool.length; i++) if ((k -= weights[i]) < 0) return pool[i];
  return pool[pool.length - 1] ?? null;
}

/**
 * Тренировка (груша, ковёр, полоса — systems/Precinct.ts): xp опыта, но не дальше top уровней от своей выучки — остальное дают
 * только драки. Возвращает новый ранг, если дорос, иначе −1.
 */
export function train(c: Character, xp: number, top: number): number {
  const L = MARTIAL.learn;
  const f = fightSkill(c);
  const base = (f.base ??= f.level);
  const cap = Math.min(c.isPlayer || base >= L.cap ? 100 : L.cap, base + top);
  if (f.level >= cap) return -1;
  const was = rankAt(f.level);
  const T = c.training;
  T.grown = Math.min(1, T.grown + (xp * (1 - T.grown) ** 2) / L.full);
  f.level = Math.min(cap, grow(base, T.grown));
  const r = rankAt(f.level);
  return r > was ? r : -1;
}

export type Lesson = keyof typeof MARTIAL.learn.gain;

/**
 * Опыт драки: c научился у foe (бил, получал, ушёл, провёл приём, вырубил, вырубили его). Сильный соперник учит быстрее, слабый —
 * почти ничему; кто не отбивается — груша. Возвращает новый ранг, если дорос, иначе −1.
 */
export function learn(c: Character, foe: Character, what: Lesson, now: number): number {
  const L = MARTIAL.learn;
  const f = fightSkill(c);
  const d = fightSkill(foe).level - f.level;
  const a = foe.melee.attack;
  const fights = what === 'taken' || what === 'beaten' || what === 'block' || (!!a && now - a.start < L.fresh);
  const xp = L.gain[what] * Math.max(L.min, Math.min(L.max, 1 + d / L.per)) * (fights ? 1 : L.idle) * (c.isPlayer ? 1 : L.npc);
  const was = rankAt(f.level);
  const base = (f.base ??= f.level);
  const T = c.training;
  T.grown = Math.min(1, T.grown + (xp * (1 - T.grown) ** 2) / L.full);
  // Свои пределы — у всех, кроме игрока: Смертоносных на город единицы.
  const level = grow(base, T.grown);
  f.level = c.isPlayer || base >= L.cap ? level : Math.min(L.cap, level);
  const r = rankAt(f.level);
  return r > was ? r : -1;
}
