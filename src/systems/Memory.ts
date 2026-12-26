/** Описание системы — docs/pursuit.md («Память и сведения ВС»). */
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';

/** Что человек знает о другом: где и когда видел (или слышал), куда тот двигался. */
export interface Sighting {
  x: number;
  y: number;
  /** Скорость в момент наблюдения, px/с (слышал — 0: направления не знает). */
  vx: number;
  vy: number;
  /** Время закона (LawSystem.now). */
  t: number;
  /** Кто видел (для сведений сети ВС). */
  by: Character | null;
  /** Только слышал (топот), не видел. */
  heard: boolean;
}

/** Сколько людей помнит один наблюдатель (давнее забывается). */
const PER_OBSERVER = 12;
/** Через сколько секунд факт забывается совсем. */
const TTL = 600;

/**
 * Память наблюдений: у каждого — кого и где он видел последним; у сети ВС — общие сведения (что доложено по
 * рации). Мозги действуют по памяти, а не по настоящим координатам: потерял из виду — знает только последнюю точку.
 * Основа для погони (Pursuit); дальше — поиск, алиби, следствие.
 */
export class Memory {
  /** Личная память: наблюдатель → (о ком → последнее наблюдение). */
  private readonly own = new Map<Character, Map<Character, Sighting>>();
  /** Сведения сети ВС: о ком → последнее доложенное. */
  private readonly intel = new Map<Character, Sighting>();
  private sweepAt = 0;

  /** Наблюдатель видит (или слышит) человека сейчас. */
  see(observer: Character, subject: Character, now: number, heard = false): Sighting {
    let m = this.own.get(observer);
    if (!m) {
      m = new Map();
      this.own.set(observer, m);
    }
    const s: Sighting = { x: subject.x, y: subject.y, vx: heard ? 0 : subject.vx, vy: heard ? 0 : subject.vy, t: now, by: observer, heard };
    const prev = m.get(subject);
    // Слышал — направления не знает: оставить прежнее, если видел недавно.
    if (heard && prev && !prev.heard && now - prev.t < 3) {
      s.vx = prev.vx;
      s.vy = prev.vy;
    }
    m.delete(subject);
    m.set(subject, s);
    if (m.size > PER_OBSERVER) m.delete(m.keys().next().value!);
    return s;
  }

  /** Последнее, что наблюдатель знает о человеке. */
  lastSeen(observer: Character, subject: Character): Sighting | null {
    return this.own.get(observer)?.get(subject) ?? null;
  }

  /** Доклад в сеть ВС (по рации). */
  report(subject: Character, s: Sighting): void {
    const prev = this.intel.get(subject);
    if (!prev || prev.t <= s.t) this.intel.set(subject, { ...s });
  }

  /** Что сеть ВС знает о человеке. */
  intelOf(subject: Character): Sighting | null {
    return this.intel.get(subject) ?? null;
  }

  /** Забыть человека (задержан, погиб): и в сети, и у всех. */
  forget(subject: Character): void {
    this.intel.delete(subject);
    for (const m of this.own.values()) m.delete(subject);
  }

  /**
   * Где он может быть сейчас по наблюдению: последняя точка и дальше по ходу на rate px за секунду, но не дальше max.
   * Слышал или стоял — только точка.
   */
  static project(s: Sighting, now: number, rate: number, max: number): Vec2 {
    const sp = Math.hypot(s.vx, s.vy);
    if (sp < 10) return { x: s.x, y: s.y };
    const d = Math.min(max, Math.max(0, now - s.t) * rate);
    return { x: s.x + (s.vx / sp) * d, y: s.y + (s.vy / sp) * d };
  }

  /** Направление по наблюдению (рад) или null. */
  static heading(s: Sighting): number | null {
    return Math.hypot(s.vx, s.vy) < 10 ? null : Math.atan2(s.vy, s.vx);
  }

  /** Раз в минуту — забыть давнее и мёртвых. */
  update(now: number): void {
    if (now < this.sweepAt) return;
    this.sweepAt = now + 60;
    for (const [o, m] of this.own) {
      if (!o.alive) {
        this.own.delete(o);
        continue;
      }
      for (const [c, s] of m) if (!c.alive || now - s.t > TTL) m.delete(c);
      if (!m.size) this.own.delete(o);
    }
    for (const [c, s] of this.intel) if (!c.alive || now - s.t > TTL) this.intel.delete(c);
  }

  /** Для замеров. */
  get size(): { observers: number; intel: number } {
    return { observers: this.own.size, intel: this.intel.size };
  }
}
