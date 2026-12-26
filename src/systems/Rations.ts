/** Описание системы — docs/rations.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { Vec2 } from '../core/math';
import { hash01 } from '../core/rng';
import { RATIONS } from '../config/rations';
import { ECONOMY } from '../config/economy';
import { ROUTINE } from '../config/routine';
import { LIGHTING } from '../config/lighting';
import { PLAZA_CROWD } from '../config/streetScenes';

/** Кому положена карточка: жители (горожане, рабочие ТС, поднадзорные) — те, кто ходит к окну раздачи. */
function cardHolder(c: Character): boolean {
  return c.faction === 'citizen' || c.faction === 'cwu' || c.faction === 'vort';
}

/**
 * Паёк по карточке — этап 4 «настоящей экономики» (после счетов, нужд и торговли: docs/ledger.md, needs.md,
 * commerce.md). Раньше окно раздачи кормило 5–11 человек за раздачу: место в очереди занимал любой, кто решил идти,
 * хоть с другого конца города, и держал его всю дорогу; повар выходил к окну, только если в этот миг гулял или стоял
 * без дела; паёк брали по жребию — сытые наравне с голодными. Теперь:
 *  - карточка: до `card.perDay` пайков в сутки на человека (первый — всем, второй — голодным без еды);
 *  - живая очередь: место — только у окна (`queue.join`), мест нет — ждут у хвоста; в очередь встают заранее
 *    (`go.early` с до открытия) — состояние `queue` в CitizenBrain;
 *  - повара зовут к окну заранее и с досуга или из дома (не из ночного сна); окно по карточкам выдаёт быстрее;
 *  - будка берёт большую коробку (`booth`, LaborSystem).
 * Подключение — крючки EconomySystem (`cardGate`, `onRation`, `preOpen`, `cardMode`, `serveTime`).
 *
 * Своя случайность (общая не сдвигается). `enabled = false` в безголовых тестах прежнего поведения: раздача, очередь,
 * повар и будка — как раньше.
 */
export class Rations {
  enabled = true;
  readonly rng: Rng;
  readonly stats = {
    /** Выдано пайков: первых за сутки и вторых. */
    first: 0, second: 0,
    /** Встали в очередь до открытия окна; ждали у хвоста (мест не было); ушли, не встав. */
    early: 0, waited: 0, gaveUp: 0,
    /** Повара позвали к окну (с досуга, из дома, заранее). */
    cookCalls: 0,
    /** Окно открыто, с; из них повар у окна, с; очередь × с; очередь полна, с. */
    open: 0, staffed: 0, queueSum: 0, full: 0,
    days: 0,
  };
  /** К окну идут понемногу (часть мира streetScenes, PLAZA_CROWD): кто сейчас идёт или стоит в очереди. */
  spread = false;
  readonly seekers = new Set<Character>();
  /** По суткам карточки: сколько жителей получили хоть один паёк и сколько было жителей с карточкой. */
  readonly days: { served: number; holders: number }[] = [];
  /** Пайков по карточке за текущие сутки: номер человека → штук. */
  private readonly cards = new Map<number, number>();
  /** Номера получивших за эти сутки. */
  private readonly daily = new Set<number>();
  private lastHour = -1;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x9a7c0d);
    const eco = ctx.economy;
    eco.cardGate = (c) => !this.enabled || this.left(c) > 0;
    eco.onRation = (c) => this.served(c);
    eco.preOpen = () => this.enabled && this.soon;
    eco.cardMode = () => this.enabled;
    eco.serveTime = () => (this.enabled ? RATIONS.serveTime : ECONOMY.rations.serveTime);
  }

  // ——— Карточка ———

  /** Сколько пайков человек взял по карточке за эти сутки. */
  got(c: Character): number {
    return this.cards.get(c.pid) ?? 0;
  }

  /** Сколько ещё положено сегодня. */
  left(c: Character): number {
    return Math.max(0, RATIONS.card.perDay - this.got(c));
  }

  /** Окно выдало паёк (EconomySystem.serveNext): отметка в карточке. */
  private served(c: Character): void {
    if (!this.enabled) return;
    const n = this.got(c);
    this.cards.set(c.pid, n + 1);
    if (n === 0) {
      this.stats.first++;
      this.daily.add(c.pid);
    } else this.stats.second++;
  }

  // ——— Окно и очередь ———

  /**
   * Окно закрыто, но откроется не позже go.early с: днём — по таймеру раздачи (не на паузе); утром — до первой
   * раздачи (ROUTINE.rations[0] ч) остаётся не больше go.early с и пауза только из-за часа, не комендантский час.
   * Без утреннего правила к первой раздаче дня очередь не собиралась: таймер на паузе, «скоро» — за секунду.
   */
  get soon(): boolean {
    const eco = this.ctx.economy;
    if (eco.open) return false;
    const routine = this.ctx.routine;
    const R = ROUTINE.rations;
    if (!eco.paused()) {
      if (eco.timer > RATIONS.go.early) return false;
      // Вечером таймер может дойти до нуля уже после конца раздач — тогда окно не откроется (не звать зря).
      if (!routine.enabled) return true;
      const at = (routine.hour() + (eco.timer / LIGHTING.dayLength) * 24) % 24;
      return at >= R[0] && at < R[1];
    }
    if (!routine.enabled || this.ctx.war.curfew || routine.rationsHours()) return false;
    const hours = (R[0] - routine.hour() + 24) % 24;
    return (hours / 24) * LIGHTING.dayLength <= RATIONS.go.early;
  }

  /** Окно открыто или вот-вот откроется: к нему идут и встают в очередь. */
  get windowUp(): boolean {
    return this.ctx.economy.open || this.soon;
  }

  /** Номер раздачи, к которой идут сейчас (открыта — эта, вот-вот — следующая). */
  get cycleKey(): number {
    const eco = this.ctx.economy;
    return eco.open ? eco.cycle : eco.cycle + 1;
  }

  /**
   * Пойти ли к окну (CitizenBrain.decide, раз за раздачу): первый паёк за сутки — голодный или без своей еды всегда,
   * сытый — с шансом go.first; второй — только голодный без еды.
   */
  wants(c: Character): boolean {
    const n = this.got(c);
    if (n >= RATIONS.card.perDay) return false;
    const G = RATIONS.go;
    const food = this.ctx.economy.hasFood(c);
    if (n === 0) return c.hunger < G.hungryBelow || !food || this.rng.chance(G.first);
    return c.hunger < G.secondBelow && !food;
  }

  /**
   * Есть ли смысл идти к окну сейчас (PLAZA_CROWD): успеет ли дойти до закрытия и не придут ли туда в одно с ним время больше людей, чем
   * окно успеет обслужить (кто придёт до открытия — все к открытию).
   * Раньше вечером к одному окну шли двести с лишним человек разом: площадь стояла толпой, а улицы пустели; выдаёт окно столько же.
   */
  room(c: Character): boolean {
    if (!this.spread || this.seekers.has(c)) return true;
    const P = PLAZA_CROWD;
    const eco = this.ctx.economy;
    const w = eco.window;
    const wait = eco.open ? 0 : eco.paused() ? RATIONS.go.early : Math.max(0, eco.timer);
    const come = (o: Character): number => Math.max(wait, Math.hypot(w.x - o.x, w.y - o.y) / P.speed);
    const at = come(c);
    if (at > (eco.open ? eco.timer : wait + ECONOMY.rations.duration)) return false;
    const gap = (P.queue * eco.serveTime()) / 2;
    let n = 0;
    for (const o of this.seekers) {
      if (!o.alive) this.seekers.delete(o);
      else if (Math.abs(come(o) - at) < gap && ++n >= P.queue) return false;
    }
    return true;
  }

  /** Куда идти к очереди: следующая свободная отметка (очередь полна — последняя). */
  tailSpot(): Vec2 {
    const eco = this.ctx.economy;
    return eco.queueSlot(Math.min(eco.queue.length, ECONOMY.rations.queueSlots - 1));
  }

  /** Где ждать, пока освободится отметка: за последней, своя точка у каждого (без общей случайности). */
  waitSpot(c: Character): Vec2 {
    const eco = this.ctx.economy;
    const R = ECONOMY.rations;
    const last = eco.queueSlot(R.queueSlots - 1);
    const dir = eco.queueDir;
    const along = R.queueSpacing * (1 + hash01(c.pid, 41) * 1.5);
    const side = (hash01(c.pid, 42) * 2 - 1) * RATIONS.queue.wait;
    return { x: last.x + dir.x * along - dir.y * side, y: last.y + dir.y * along + dir.x * side };
  }

  // ——— Сутки и замер ———

  update(dt: number): void {
    if (!this.enabled) return;
    const eco = this.ctx.economy;
    if (eco.open) {
      const S = this.stats;
      S.open += dt;
      if (eco.dispenser && eco.dispenserBusy(eco.dispenser)) S.staffed += dt;
      S.queueSum += eco.queue.length * dt;
      if (eco.queue.length >= ECONOMY.rations.queueSlots) S.full += dt;
    }
    // Новые сутки карточки — в card.hour ч.
    const h = this.ctx.routine.hour();
    const H = RATIONS.card.hour;
    if (this.lastHour >= 0) {
      const crossed = h >= this.lastHour ? this.lastHour < H && H <= h : this.lastHour < H || H <= h;
      if (crossed) this.newDay();
    }
    this.lastHour = h;
  }

  private newDay(): void {
    this.days.push({ served: this.daily.size, holders: this.holders() });
    this.cards.clear();
    this.daily.clear();
    this.stats.days++;
  }

  /** Живых жителей с карточкой (не игрок). */
  private holders(): number {
    let n = 0;
    for (const c of this.ctx.entities.list) if (c.alive && !c.isPlayer && cardHolder(c)) n++;
    return n;
  }

  /** Строка подсказки игроку-жителю (HUD): сколько пайков по карточке осталось на сегодня. */
  cardLine(c: Character): string | null {
    if (!this.enabled || !cardHolder(c)) return null;
    const n = RATIONS.card.perDay;
    return RATIONS.lines.card.replace('{left}', String(this.left(c))).replace('{n}', String(n));
  }

  /** Игроку у окна: по карточке на сегодня всё выдано. */
  cardDoneLine(): string {
    return RATIONS.lines.cardDone.replace(/\{n\}/g, String(RATIONS.card.perDay)).replace('{h}', String(RATIONS.card.hour));
  }

  /** Строка для замера (worldstats). */
  summary(): string {
    const S = this.stats;
    const pct = (a: number, b: number) => (b > 0 ? Math.round((100 * a) / b) : 0);
    const days = this.days.map((d) => `${d.served}/${d.holders}`).join(', ');
    const today = `${this.daily.size}/${this.holders()}`;
    return (
      `выдано ${S.first + S.second} (первых ${S.first}, вторых ${S.second}) за ${S.days} сут.; получили хоть раз за сутки (из жителей с карточкой): ${days ? `${days}, ` : ''}сегодня ${today}; ` +
      `заранее встали ${S.early}, ждали у хвоста ${S.waited}, ушли ни с чем ${S.gaveUp}; повара звали ${S.cookCalls}; ` +
      `окно открыто ${Math.round(S.open)} с, повар у окна ${pct(S.staffed, S.open)}%, очередь ср. ${(S.open > 0 ? S.queueSum / S.open : 0).toFixed(1)}, полна ${pct(S.full, S.open)}%`
    );
  }
}
