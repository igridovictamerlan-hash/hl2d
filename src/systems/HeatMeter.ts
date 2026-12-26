/** Описание системы — docs/law.md, «Индикатор в углу». */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import { FACTIONS } from '../config/factions';
import { HEAT } from '../config/heat';
import { LAW } from '../config/law';
import { fill } from '../config/lines';
import { chargeDef, wantedLevel } from './LawSystem';

/** Что показать в углу: «?» (не раскрыли) или звёзды (знают, кто вы). */
export interface HeatView {
  kind: 'doubt' | 'stars';
  /** Сколько знаков или звёзд, 1..HEAT.max. */
  n: number;
  /** «?»: тяжкое — оранжевые, иначе жёлтые. */
  heavy: boolean;
  /** Горит ярко: по «?» ВС уже ищут, по звёздам — погоня. */
  live: boolean;
  title: string;
  note: string;
}

const HELD = new Set(['cuffed', 'entering', 'jailed', 'releasing']);
const STOPPED = new Set(['ordered', 'checking', 'fleeing']);

const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Розыск глазами игрока. Только читает мир: на ход игры не влияет. */
export class HeatMeter {
  private seenAt = -1e9;
  private lookAt = -1e9;

  constructor(private readonly ctx: AiContext) {}

  view(p: Character): HeatView | null {
    if (!p.alive || FACTIONS[p.faction].authority || HELD.has(p.law.phase)) return null;
    // Боец армии без личины — на войне: звёзды — только в городе.
    if (p.faction === 'rebel' && !p.disguised && !this.ctx.war.inCity(p.x, p.y)) return null;
    return p.law.wanted || p.hostile || p.law.phase === 'fleeing' ? this.stars(p) : this.doubt(p);
  }

  private stars(p: Character): HeatView {
    const { law } = this.ctx;
    const L = HEAT.lines;
    const live = this.chased(p);
    const left = law.wantedLeft(p);
    const note = live ? L.chase
      : law.wantedHeld(p) ? L.lost
      : left === null || !Number.isFinite(left) ? L.forever
      : fill(law.faceMul(p) < 1 ? L.dressed : L.wanted, { time: clock(left) });
    // Враг ВС без статьи не бывает надолго (LawSystem.declare); бегущий от приказа — «неподчинение».
    const def = p.law.wanted ? chargeDef(p) : p.hostile ? LAW.wanted.charges.attackCp : LAW.wanted.charges.flight;
    const name: string = def.name;
    return { kind: 'stars', n: p.law.wanted ? wantedLevel(p) : def.level, heavy: false, live, title: name[0].toUpperCase() + name.slice(1), note };
  }

  /** Гонятся: приказали стоять или бежит от них; иначе — враг или разыскиваемый, которого видели не позже HEAT.hold с назад. */
  private chased(p: Character): boolean {
    const now = this.ctx.law.now;
    if (STOPPED.has(p.law.phase)) return true;
    // Разыскиваемого, но не врага, увидеть мало — надо узнать: узнали — прикажут стоять (выше).
    if (!p.hostile && !(p.faction === 'rebel' && !p.disguised)) return false;
    if (now - this.lookAt >= HEAT.look) {
      this.lookAt = now;
      if (this.ctx.hq.watched(p)) this.seenAt = now;
    }
    return now - this.seenAt <= HEAT.hold;
  }

  private doubt(p: Character): HeatView | null {
    const now = this.ctx.law.now;
    const C = LAW.wanted.charges;
    const T = HEAT.titles;
    const L = HEAT.lines;
    const S = this.ctx.suspects;
    let best: HeatView | null = null;
    const offer = (kind: keyof typeof T, live: boolean, note: string): void => {
      const n = C[kind].level;
      if (best && (best.n > n || (best.n === n && (best.live || !live)))) return;
      best = { kind: 'doubt', n, heavy: n >= HEAT.heavy, live, title: T[kind], note };
    };
    if ((p.law.kidnapUntil ?? -1) > now) offer('kidnap', true, L.hot);
    if ((p.law.crimeUntil ?? -1) > now) offer('theft', true, L.hot);
    if ((p.law.riotUntil ?? -1) > now) offer('riot', true, L.hot);
    if (S.enabled) {
      for (const cs of S.cases) {
        if (cs.closed || cs.actorPid !== p.pid) continue;
        if (!cs.known) offer(cs.kind, false, L.unknown);
        else if (p.disguised) offer(cs.kind, false, L.hidden);
        else if (cs.cleared.has(p.pid)) offer(cs.kind, false, L.released);
        else offer(cs.kind, true, cs.named || cs.seenByCp ? L.face : L.search);
      }
    }
    return best;
  }
}
