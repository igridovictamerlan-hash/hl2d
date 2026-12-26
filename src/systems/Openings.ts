/** Описание — docs/melee.md «Ранги и приёмы». */
import type { Character } from '../entities/Character';
import type { EntityManager } from '../entities/EntityManager';
import type { GameMap } from '../world/GameMap';
import type { Rng } from '../core/rng';
import type { CombatSystem } from './CombatSystem';
import type { Melee } from './Melee';
import { MARTIAL, MARTIAL_LOOK, type Technique } from '../config/martial';
import { edge, fightRank, fightSkill, pickMove } from '../entities/martial';
import { lineOfSight } from '../world/visibility';

/** Соперник открылся: над ним горит клавиша. */
export interface Opening {
  foe: Character;
  tech: Technique;
  at: number;
  until: number;
  /** Нажал (для вспышки) — когда; −1 — ещё нет. */
  taken: number;
}

/** Чем кончилась драка игрока (строка в журнал): опыт и ранг до неё и после. */
export interface FightSummary {
  from: number;
  to: number;
}

const P = MARTIAL.move.prompt;
const near: Character[] = [];

/**
 * Приёмы игрока: в бою вплотную соперник время от времени открывается — над ним загорается клавиша (E); нажал, пока горит, —
 * приём выходит сам (Melee.perform). Как часто — от ранга и от того, кто сильнее (entities/martial.ts edge); чаще, когда соперник
 * сбит, провалился мимо или выдохся, и почти всегда — сразу после своего уклона или перехвата.
 */
export class Openings {
  now: Opening | null = null;
  private nextAt = 0;
  private grace = 0;
  private met = 0;
  private foughtAt = -1e9;
  /** Уровень до драки; −1 — не дерётся. */
  private from = -1;
  /** Соперник стоит вплотную: E сейчас — не разговор с ним. */
  private facing = false;

  constructor(
    private readonly melee: Melee,
    private readonly combat: CombatSystem,
    private readonly entities: EntityManager,
    private readonly map: GameMap,
    private readonly rng: Rng,
  ) {}

  clear(): void {
    this.now = null;
    this.facing = false;
    this.from = -1;
  }

  /** Игрок дерётся (и ещё calm с после). */
  get fighting(): boolean {
    return this.from >= 0;
  }

  /** Дерётся с p: сошлись в драке, только что замахнулся на него или получил от него. */
  private foe(p: Character, o: Character): boolean {
    const now = this.combat.now;
    const a = o.melee.attack;
    return this.melee.foes(p, o) || (!!a && a.aim === p && now - a.start < 4) || (o.melee.struckBy === p && now - o.melee.struckAt < 4);
  }

  /** Можно ли сейчас провести приём над o. */
  private open(p: Character, o: Character, reach: number): boolean {
    const { melee } = this;
    return (
      o.alive && !o.downed && !melee.lying(o) && !o.melee.flight && Math.hypot(o.x - p.x, o.y - p.y) <= reach && lineOfSight(this.map, p.x, p.y, o.x, o.y)
    );
  }

  /** Шаг: загорелась, погасла. Возвращает итог, когда драка кончилась. */
  update(p: Character, dt: number): FightSummary | null {
    const { melee, combat, rng } = this;
    if (!melee.arts) return null;
    const now = combat.now;
    const M = MARTIAL.move;
    const q = this.now;
    if (q) {
      const end = q.taken >= 0 ? now > q.taken + MARTIAL_LOOK.key.done : now >= q.until || !this.open(p, q.foe, P.reach * 1.5) || melee.lying(p) || !p.alive;
      if (end) {
        this.now = null;
        if (q.taken < 0) this.grace = now + P.grace;
        this.nextAt = now + P.gap;
      }
    }
    let best: Character | null = null;
    let bestD = Infinity;
    let any = false;
    for (const o of this.entities.near(p.x, p.y, 110, near)) {
      if (o === p || !o.alive || !this.foe(p, o)) continue;
      any = true;
      const d = Math.hypot(o.x - p.x, o.y - p.y);
      if (d < bestD && this.open(p, o, P.reach)) {
        bestD = d;
        best = o;
      }
    }
    this.facing = !!best;
    if (any) {
      if (this.from < 0) this.from = fightSkill(p).level;
      this.foughtAt = now;
    } else if (this.from >= 0 && now - this.foughtAt > MARTIAL.learn.calm) {
      const from = this.from;
      this.from = -1;
      const to = fightSkill(p).level;
      if (to > from) return { from, to };
    }
    if (this.now || !best || now < this.nextAt || !p.alive || p.downed || p.melee.move || melee.lying(p) || combat.busy(p)) return null;
    const style = melee.styleOf(p);
    const upper = style ? edge(p, best) : 0;
    if (!style || upper <= 0) return null;
    const rank = fightRank(p);
    const m = best.melee;
    let go = false;
    if (p.melee.counter > now && p.melee.counter !== this.met) {
      this.met = p.melee.counter;
      go = rng.chance(M.counter[rank] * Math.min(1, upper));
    }
    if (!go) {
      const W = M.when;
      const missed = !!m.attack && m.attack.done && !m.attack.hit && now < m.attack.end;
      const when = missed ? W.whiff : m.stagger > now ? W.stagger : melee.tired(best) ? W.tired : m.block ? W.block : 1;
      go = rng.chance((dt * upper * when) / M.every[rank]);
    }
    if (!go) return null;
    const tech = pickMove(rng, p, best, style, p.melee.lastMove);
    if (!tech) return null;
    const time = P.time * Math.max(P.spread[0], Math.min(P.spread[1], upper));
    this.now = { foe: best, tech, at: now, until: now + time, taken: -1 };
    return null;
  }

  /** Нажал E: true — клавиша занята боем (приём пошёл, идёт или только что погасла), ничего другого не делать. */
  press(p: Character): boolean {
    const now = this.combat.now;
    const q = this.now;
    if (!q || q.taken >= 0) return !!p.melee.move || !!q || now < this.grace || this.facing;
    if (this.melee.perform(p, q.foe, q.tech, true)) q.taken = now;
    return true;
  }
}
