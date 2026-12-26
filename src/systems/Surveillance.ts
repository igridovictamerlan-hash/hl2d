/** Описание системы — docs/underworld.md, «Наружка». */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import type { Rng } from '../core/rng';
import { SURVEILLANCE } from '../config/surveillance';
import { cpUnit } from '../config/factions';
import { CpBrain } from '../ai/brains/CpBrain';
import { TailBrain } from '../ai/brains/TailBrain';
import { UndergroundBrain } from '../ai/brains/UndergroundBrain';
import { AgentBrain } from '../ai/brains/AgentBrain';
import { isUnderground } from './LawSystem';
import { canSeeCircle } from '../world/visibility';
import { displayName } from '../entities/cover';
import { whereOf } from '../world/places';

/** Наблюдение за одним подпольщиком. */
interface Watch {
  c: Character;
  why: string;
  since: number;
  phase: 'wait' | 'tail' | 'hatch';
  tail: Character | null;
  tailAt: number;
  lostT: number;
  hatchUntil: number;
  noticed: number;
  contacts: Set<Character>;
  contactT: Map<Character, number>;
  lastContact: number;
  aired: boolean;
}

const near: Character[] = [];
/** Состояния, из которых опера можно снять на наружку. */
const FREE = new Set(['patrol', 'patrol-again', 'follow', 'hunt', 'post']);
const IN_CUSTODY = new Set(['cuffed', 'entering', 'jailed']);

/**
 * Наружное наблюдение. Раньше выданного на допросе подпольщика сразу объявляли в розыск — его брали у первого поста,
 * а ячейка оставалась нетронутой. Теперь личину известного подпольщика (допрос, наводка источника) не трогают, а
 * ведут: вышел в город — за ним идёт опер в штатском (SU.01; нет свободного — любой ВС, его заметят легче), в min…max
 * px; кто из подполья подолгу рядом с объектом у него на глазах — связь вычислена. Связей набралось (или объект
 * взялся за ствол, или вели слишком долго) — «берём»: всех вычисленных — в розыск, личины сняты, тревога. Объект
 * заметил хвост — бросает дело, уходит вниз, наружка сорвана — в розыск. Ушёл под землю — опер ждёт у люка (люк
 * становится известен). Ячейки (InsurgencySystem.cellOf): на допросе пленный выдаёт только своих.
 */
export class Surveillance {
  enabled = SURVEILLANCE.enabled;
  readonly rng: Rng;
  readonly stats = { opened: 0, tails: 0, plain: 0, contacts: 0, takes: 0, revealed: 0, burned: 0, lost: 0, hatches: 0, expired: 0, caught: 0 };
  readonly watches: Watch[] = [];
  /** Известные люки (куда уходил объект). */
  readonly hatches: Vec2[] = [];
  private tick = 0;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x7a11);
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  /** Под наблюдением (не трогать: ни остановок за поведение, ни наводок). */
  watched(c: Character): boolean {
    return this.enabled && this.watches.some((w) => w.c === c);
  }

  /** Кто ведёт объект (или null). */
  tailOf(c: Character): Character | null {
    return this.watches.find((w) => w.c === c)?.tail ?? null;
  }

  /**
   * Личина подпольщика известна (допрос, наводка): не брать — вести. false — наблюдение не открыто (выключено, не
   * подпольщик, уже раскрыт, в розыске, уже ведут) — тогда по-старому.
   */
  open(c: Character, why: string): boolean {
    if (!this.enabled || !c.alive || c.isPlayer || !isUnderground(c) || !c.disguised || c.law.wanted || IN_CUSTODY.has(c.law.phase)) return false;
    if (this.watches.some((w) => w.c === c)) return true;
    this.watches.push({ c, why, since: this.now, phase: 'wait', tail: null, tailAt: 0, lostT: 0, hatchUntil: 0, noticed: 0, contacts: new Set(), contactT: new Map(), lastContact: -1e9, aired: false });
    this.stats.opened++;
    this.ctx.law.log(SURVEILLANCE.lines.open.replace('{who}', displayName(c)), 'radio');
    return true;
  }

  /** Свободный опер в штатском (иначе любой свободный ВС) ближе tail.seek к объекту. */
  private freeTail(c: Character): Character | null {
    let best: Character | null = null;
    let bs = Infinity;
    for (const u of this.ctx.entities.list) {
      const b = u.brain;
      if (!u.alive || !u.fit || u.isPlayer || u.faction !== 'cp' || !(b instanceof CpBrain)) continue;
      // Опер в штатском ходит ведомым в группе — на наружку его снимают, если не занят (не ведёт задержанного, без вызова).
      const plain = cpUnit(u.rank).plainclothes && b.duty === 'squad' && !b.target && !b.gunner.target && FREE.has(b.fsm.current) && !(b.call && b.call.until > this.now);
      if (!plain && !b.canRespond(2)) continue;
      const d = Math.hypot(u.x - c.x, u.y - c.y);
      if (d > SURVEILLANCE.tail.seek) continue;
      // Опер в штатском — в первую очередь (его не отличить от прохожего).
      const s = d + (cpUnit(u.rank).plainclothes ? 0 : SURVEILLANCE.tail.seek);
      if (s < bs) {
        bs = s;
        best = u;
      }
    }
    return best;
  }

  private release(w: Watch): void {
    const t = w.tail;
    if (t && t.brain instanceof TailBrain) t.brain.finish(t);
    w.tail = null;
  }

  /** Раскрыть: личина снята, розыск, на примету, тревога. */
  private reveal(c: Character): void {
    if (!c.alive || IN_CUSTODY.has(c.law.phase)) return;
    c.disguised = false;
    c.cover = null;
    this.ctx.law.declare(c, 'rebel');
    if (this.ctx.suspicion?.enabled) this.ctx.suspicion.flag(c, 'rebel');
    this.stats.revealed++;
  }

  /** «Берём»: объект и вычисленные связи. */
  private take(w: Watch): void {
    const { ctx } = this;
    const c = w.c;
    const all = [c, ...w.contacts].filter((o) => o.alive && !IN_CUSTODY.has(o.law.phase));
    const tail = w.tail;
    this.release(w);
    for (const o of all) this.reveal(o);
    this.stats.takes++;
    const others = all.length - 1;
    ctx.radio?.announce(SURVEILLANCE.lines.take.replace('{who}', displayName(c)).replace('{and}', others > 0 ? ` и связь (${others})` : ''), 3);
    if (c.alive && ctx.map.levelAt(c.x, c.y) === 'city') ctx.war.raiseAlarm(c.x, c.y, 'наружка: подпольщик', false, { kind: 'tip', reporter: tail, suspect: c });
    // Опер рядом — «Стоять!» сам.
    if (tail && tail.alive && tail.brain instanceof CpBrain && c.alive && c.law.phase === 'none' && Math.hypot(tail.x - c.x, tail.y - c.y) < SURVEILLANCE.tail.max * 1.5) tail.brain.engage(c, 'rebel');
  }

  private close(i: number): void {
    const w = this.watches[i];
    this.release(w);
    this.watches.splice(i, 1);
  }

  update(dt: number): void {
    if (!this.enabled) return;
    this.tick -= dt;
    if (this.tick > 0) return;
    const step = 0.5;
    this.tick = step;
    const { ctx } = this;
    const now = this.now;
    const T = SURVEILLANCE.tail;
    const K = SURVEILLANCE.contact;
    const B = SURVEILLANCE.burn;
    for (let i = this.watches.length - 1; i >= 0; i--) {
      const w = this.watches[i];
      const c = w.c;
      // Взяли иначе (проверка, бой) или погиб: вычисленных связей — всё равно в розыск.
      if (!c.alive || IN_CUSTODY.has(c.law.phase) || !c.disguised || c.law.wanted) {
        if (IN_CUSTODY.has(c.law.phase)) this.stats.caught++;
        for (const o of w.contacts) this.reveal(o);
        this.close(i);
        continue;
      }
      // Взялся за ствол на деле — берут всех, кого вычислили.
      if (c.hostile) {
        this.take(w);
        this.close(i);
        continue;
      }
      const city = ctx.map.levelAt(c.x, c.y) === 'city';
      // Хвост выбыл (ранен, отвлёкся) — ищем нового при следующем осмотре.
      if (w.tail && (!w.tail.alive || !(w.tail.brain instanceof TailBrain) || w.tail.brain.target !== c)) {
        w.tail = null;
        if (w.phase !== 'wait') w.phase = 'wait';
      }
      if (w.phase === 'wait') {
        if (now - w.since > SURVEILLANCE.wait) {
          // Так и не вышел — в розыск.
          this.stats.expired++;
          this.reveal(c);
          this.close(i);
          continue;
        }
        if (!city || c.law.phase !== 'none') continue;
        const u = this.freeTail(c);
        if (!u) continue;
        u.brain = new TailBrain(c, u.brain);
        w.tail = u;
        w.phase = 'tail';
        w.tailAt = now;
        w.lostT = 0;
        w.noticed = 0;
        this.stats.tails++;
        if (cpUnit(u.rank).plainclothes) this.stats.plain++;
        if (!w.aired) {
          w.aired = true;
          ctx.law.log(SURVEILLANCE.lines.tail.replace('{who}', displayName(c)), 'radio');
        }
        continue;
      }
      const u = w.tail!;
      const tb = u.brain as TailBrain;
      if (w.phase === 'hatch') {
        if (city) {
          // Вышел снова — ведём дальше.
          tb.wait = null;
          w.phase = 'tail';
        } else if (now >= w.hatchUntil) {
          this.release(w);
          w.phase = 'wait';
        }
        continue;
      }
      // Ушёл под землю — ждать у люка (люк известен).
      if (!city) {
        let h: Vec2 | null = null;
        let hd = Infinity;
        for (const p of ctx.map.hatches) {
          const d = Math.hypot(p.city.x - u.x, p.city.y - u.y);
          if (d < hd) {
            hd = d;
            h = p.city;
          }
        }
        if (h && !this.hatches.some((q) => Math.hypot(q.x - h!.x, q.y - h!.y) < 20)) {
          this.hatches.push({ x: h.x, y: h.y });
          this.stats.hatches++;
          ctx.radio?.announce(SURVEILLANCE.lines.hatch.replace('{where}', whereOf(ctx.map.zoneAtWorld(h.x, h.y))), 2);
          ctx.beats?.incident('tip', h.x, h.y);
        }
        tb.wait = h;
        w.phase = 'hatch';
        w.hatchUntil = now + T.hatch;
        continue;
      }
      const d = Math.hypot(u.x - c.x, u.y - c.y);
      const sees = d < T.max * 2.5 && canSeeCircle(ctx.map, u.x, u.y, c.x, c.y, c.radius);
      // Упустил.
      w.lostT = sees ? 0 : w.lostT + step;
      if (w.lostT > T.lose) {
        this.stats.lost++;
        ctx.law.log(SURVEILLANCE.lines.lost.replace('{who}', displayName(c)), 'radio');
        this.release(w);
        w.phase = 'wait';
        continue;
      }
      // Объект замечает хвост.
      if (d < B.r && ctx.law.canSee(c, u)) w.noticed += step * (cpUnit(u.rank).plainclothes ? B.plain : 1);
      else w.noticed = Math.max(0, w.noticed - step * B.decay);
      if (w.noticed >= B.time) {
        this.stats.burned++;
        c.say(this.rng.pick(SURVEILLANCE.lines.noticed), now, 2.5);
        const b = c.brain;
        if (b instanceof UndergroundBrain || b instanceof AgentBrain) b.retreat(c, ctx);
        ctx.radio?.announce(SURVEILLANCE.lines.burned.replace('{who}', displayName(c)), 3);
        // Связи — уже вычисленные — тоже.
        for (const o of w.contacts) this.reveal(o);
        this.release(w);
        this.reveal(c);
        this.watches.splice(i, 1);
        continue;
      }
      // Связи: подпольщик рядом с объектом, на глазах у хвоста.
      if (sees) {
        for (const o of ctx.entities.near(c.x, c.y, K.r, near)) {
          if (o === c || !o.alive || !isUnderground(o) || o.law.phase !== 'none' || w.contacts.has(o)) continue;
          if (!canSeeCircle(ctx.map, u.x, u.y, o.x, o.y, o.radius)) continue;
          const t = (w.contactT.get(o) ?? 0) + step;
          w.contactT.set(o, t);
          if (t < K.time) continue;
          w.contacts.add(o);
          w.lastContact = now;
          this.stats.contacts++;
          ctx.law.log(SURVEILLANCE.lines.contact.replace('{who}', displayName(c)).replace('{where}', whereOf(ctx.map.zoneAtWorld(c.x, c.y))), 'radio');
        }
      }
      const enough = w.contacts.size >= K.need && now - w.lastContact >= K.settle;
      if (enough || now - w.tailAt > T.maxTime) {
        this.take(w);
        this.close(i);
      }
    }
  }
}
