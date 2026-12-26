/** Описание системы — docs/households.md («Розыск краденого»). */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { ItemId } from '../config/items';
import { CpBrain } from '../ai/brains/CpBrain';
import { Households, VALUABLES, unitOf } from './Households';
import { adjustLoyalty } from './Loyalty';
import { HOT_GOODS as C } from '../config/homeMarket';
import { ECONOMY } from '../config/economy';
import { ITEMS } from '../config/items';
import { CP_UNIT } from '../config/factions';

/** Чья вещь: хозяйство (Households.unitOf) и как зовут; unit null — неизвестно (принесли с рук). */
interface Origin {
  id: ItemId;
  unit: number | null;
  who: string;
}

/** Краденое на полке скупщика. */
export interface HotItem extends Origin {
  n: number;
  at: number;
  price: number;
}

/** Наряд к скупщику по заявлению. */
interface Raid {
  phase: 'wait' | 'go' | 'search';
  unit: Character | null;
  at: number;
  since: number;
  /** До этого времени обыск ещё имеет смысл. */
  until: number;
}

const RAID_CALL = -5;
const HELD = new Set(['cuffed', 'entering', 'jailed']);
const priceOf = (id: ItemId): number => Math.ceil((ECONOMY.blackMarket.sell[id] ?? 1) * C.markup);
const nameOf = (id: ItemId): string => ITEMS[id].name.toLowerCase();

/**
 * Розыск краденого: у вещи из чужого шкафа есть хозяин, и она это помнит. Вор сдаёт её скупщику — вещь лежит у него на полке;
 * хозяева, хватившись, идут к скупщику: узнали — выкупают или заявляют страже, наряд обыскивает хату, изъятое — по домам.
 * Задержали вора с добычей — её тоже возвращают. Игрок может выкупить своё, заявить, вернуть чужое за награду, а стражник —
 * обыскать скупщика сам. Своя случайность.
 */
export class HotGoods {
  enabled = true;
  readonly list: HotItem[] = [];
  readonly stats = { stolen: 0, fenced: 0, looked: 0, bought: 0, reports: 0, raids: 0, seized: 0, returned: 0, caught: 0, expired: 0, reassigned: 0 };
  private readonly rng: Rng;
  /** Что вор несёт с собой. */
  private readonly carried = new Map<Character, Origin[]>();
  /** Хозяева, которые пойдут посмотреть к скупщику: хозяйство → до какого времени. */
  private readonly seekers = new Map<number, number>();
  private raid: Raid | null = null;
  private nextNo = 1;
  private acc = 0;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x407600d);
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  // ——— Путь вещи ———

  /** Вор c вынул из шкафа дома home: k штук id. */
  taken(c: Character, id: ItemId, k: number, home: number): void {
    if (!this.enabled || !VALUABLES.includes(id)) return;
    const m = this.ctx.households.members(home)[0];
    const list = this.carried.get(c) ?? [];
    for (let n = 0; n < k; n++) list.push({ id, unit: m ? unitOf(m) : null, who: m ? this.whoOf(m) : '' });
    this.carried.set(c, list);
    this.stats.stolen += k;
  }

  private whoOf(c: Character): string {
    return c.isPlayer ? '' : this.ctx.households.titleOf(c);
  }

  /** c сдал вещь скупщику. */
  fenced(c: Character, id: ItemId): void {
    if (!this.enabled || !VALUABLES.includes(id)) return;
    const list = this.carried.get(c);
    const i = list?.findIndex((q) => q.id === id) ?? -1;
    this.shelve(i >= 0 ? list!.splice(i, 1)[0] : { id, unit: null, who: '' });
    if (list && !list.length) this.carried.delete(c);
    this.stats.fenced++;
  }

  /** Заложили своё: хозяев у вещи больше нет. */
  pawned(id: ItemId): void {
    if (this.enabled) this.shelve({ id, unit: null, who: '' });
  }

  private shelve(o: Origin): void {
    this.list.push({ ...o, n: this.nextNo++, at: this.now, price: priceOf(o.id) });
    if (this.list.length > C.max) this.list.shift();
  }

  /** Подпись вещи на полке: чья. */
  whose(q: HotItem): string {
    const p = this.ctx.player;
    if (q.unit === null) return C.lines.unknown;
    return p && q.unit === unitOf(p) ? C.lines.yours : C.lines.theirs.replace('{who}', q.who || '—');
  }

  // ——— Хозяева ———

  /** Дома хватились пропажи: кто-то из жильцов пойдёт посмотреть к скупщику. */
  missed(home: number, c: Character): void {
    if (!this.enabled || c.isPlayer || !this.ctx.fence?.present || c.gang >= 0) return;
    if (this.ctx.households.of(home) && this.rng.chance(C.owner.look)) this.seekers.set(unitOf(c), this.now + C.owner.seek);
  }

  /** Идти ли c к скупщику искать своё. */
  errand(c: Character): boolean {
    const until = this.enabled && !c.isPlayer ? this.seekers.get(unitOf(c)) : undefined;
    if (until === undefined) return false;
    if (this.now > until) {
      this.seekers.delete(unitOf(c));
      return false;
    }
    return this.ctx.war.code !== 'red' && !this.ctx.war.curfew && this.ctx.fence.open;
  }

  /** c у скупщика: узнал своё — выкупает, а нет денег или верит страже — заявляет. */
  look(c: Character): void {
    const unit = unitOf(c);
    const mine = this.list.filter((q) => q.unit === unit);
    if (!this.seekers.delete(unit)) return;
    this.stats.looked++;
    const { ctx } = this;
    const now = this.now;
    if (!mine.length) return;
    c.say(this.rng.pick(C.lines.look), now, 2.6);
    ctx.fence.trader?.say(this.rng.pick(C.lines.fence), now + 1.5, 2.6);
    const got: ItemId[] = [];
    if (c.loyalty < C.owner.loyal) {
      for (const q of mine) {
        if (c.money - C.owner.keep < q.price || !c.inventory.room(q.id)) continue;
        ctx.ledger.pay(c, ctx.fence, q.price, 'hotBuy');
        c.inventory.add(q.id, 1);
        this.drop(q);
        got.push(q.id);
      }
    }
    if (got.length) {
      this.stats.bought += got.length;
      this.found(unit, got);
      ctx.law.log(C.lines.bought.replace('{who}', cap(this.whoOf(c))).replace('{what}', this.names(got)), 'world');
    }
    if (got.length < mine.length) this.report(cap(this.whoOf(c)));
  }

  private drop(q: HotItem): void {
    const i = this.list.indexOf(q);
    if (i >= 0) this.list.splice(i, 1);
  }

  names(ids: Iterable<ItemId>): string {
    const m = new Map<ItemId, number>();
    for (const id of ids) m.set(id, (m.get(id) ?? 0) + 1);
    return Households.lossText(m);
  }

  /** Живой человек хозяйства unit, у которого есть дом. */
  private ownerOf(unit: number): Character | null {
    return this.ctx.entities.list.find((c) => c.alive && c.home >= 0 && unitOf(c) === unit) ?? null;
  }

  /** Пропажа нашлась: семья рада, пропавшее вычёркивают. */
  private found(unit: number, ids: readonly ItemId[]): void {
    const c = this.ownerOf(unit);
    if (!c) return;
    const H = this.ctx.households;
    const loss = H.of(c.home)?.loss;
    for (const id of ids) {
      const n = loss?.what.get(id) ?? 0;
      if (n > 1) loss!.what.set(id, n - 1);
      else loss?.what.delete(id);
    }
    for (const m of H.members(c.home)) {
      if (unitOf(m) !== unit) continue;
      this.ctx.relations?.think(m, 'returned');
      adjustLoyalty(m, C.back.loyalty, 'вернули украденное', m.isPlayer ? this.ctx.bus : undefined);
    }
    this.stats.returned += ids.length;
  }

  /** Вернуть вещи хозяевам домой (стража). Что вернули. */
  private giveBack(things: readonly Origin[]): ItemId[] {
    const by = new Map<number, ItemId[]>();
    for (const q of things) if (q.unit !== null) by.set(q.unit, [...(by.get(q.unit) ?? []), q.id]);
    const all: ItemId[] = [];
    for (const [unit, ids] of by) {
      const c = this.ownerOf(unit);
      if (!c) continue;
      for (const id of ids) if (!this.ctx.households.store(c, id)) c.inventory.add(id, 1);
      this.found(unit, ids);
      all.push(...ids);
    }
    return all;
  }

  // ——— Стража ———

  /** Заявление: к скупщику поедет наряд. */
  report(who: string): boolean {
    this.stats.reports++;
    if (this.raid || !this.ctx.fence?.present) return false;
    this.raid = { phase: 'wait', unit: null, at: this.now + C.raid.delay, since: this.now, until: this.now + C.raid.expire };
    if (who) this.ctx.law.log(C.lines.report.replace('{who}', who), 'radio');
    return true;
  }

  get pending(): boolean {
    return !!this.raid;
  }

  /** Свободный стражник ближе всех к хате. */
  private patrol(): Character | null {
    const at = this.ctx.fence.counter!;
    let best: Character | null = null;
    let score = Infinity;
    for (const c of this.ctx.entities.list) {
      const b = c.brain;
      if (!c.alive || c.isPlayer || c.faction !== 'cp' || !(b instanceof CpBrain) || !b.canRespond(C.raid.prio)) continue;
      const d = Math.hypot(c.x - at.x, c.y - at.y);
      if (d > C.raid.seek) continue;
      const s = d - (c.rank === CP_UNIT.su1 ? 600 : 0);
      if (s < score) [best, score] = [c, s];
    }
    return best;
  }

  private runRaid(now: number): void {
    const r = this.raid;
    if (!r) return;
    const at = this.ctx.fence.counter!;
    if (r.phase === 'wait') {
      if (now < r.at) return;
      // Город воюет — не до скупщика.
      if (this.ctx.war.code === 'red' || now > r.until) return void (this.raid = null);
      const u = this.patrol();
      if (!u) return void (r.at = now + 5);
      r.unit = u;
      r.phase = 'go';
      r.since = now;
      (u.brain as CpBrain).call = { id: RAID_CALL, x: at.x, y: at.y, until: now + C.raid.giveUp, urgent: false, prio: C.raid.prio, calm: true };
      return;
    }
    const u = r.unit;
    const b = u?.brain;
    const other = b instanceof CpBrain && !!b.call && b.call.id !== RAID_CALL;
    if (!u?.alive || u.downed || !(b instanceof CpBrain) || other || now - r.since > C.raid.giveUp) {
      if (b instanceof CpBrain && b.call?.id === RAID_CALL) b.call = null;
      // Посланный выбыл, уехал на другой вызов или не дошёл — поедет другой.
      this.stats.reassigned++;
      Object.assign(r, { phase: 'wait', unit: null, at: now + 5 });
      return;
    }
    // Отвлёкся на нарушителя — закончит и поедет дальше.
    if (b.target) return;
    if (!b.call) b.call = { id: RAID_CALL, x: at.x, y: at.y, until: r.since + C.raid.giveUp, urgent: false, prio: C.raid.prio, calm: true };
    if (r.phase === 'go') {
      if (Math.hypot(u.x - at.x, u.y - at.y) > C.raid.meet) return;
      r.phase = 'search';
      r.since = now;
      u.say(this.rng.pick(C.lines.search), now, 3);
      return;
    }
    if (now - r.since < C.raid.search) return;
    b.call = null;
    this.raid = null;
    this.stats.raids++;
    const got = this.seize(u);
    this.ctx.law.log(got.length ? C.lines.raided.replace('{what}', this.names(got)) : C.lines.clean, 'law');
  }

  /** Обыск хаты: краденое — хозяевам, вещи без хозяев — на склад Управы, скупщику — штраф. Что вернули. */
  seize(u: Character): ItemId[] {
    const { ctx } = this;
    const things = this.list.splice(0, this.list.length);
    if (!things.length) return [];
    const back = this.giveBack(things);
    ctx.ledger.pay(ctx.fence, ctx.ledger.treasury, C.raid.fine, 'fine');
    ctx.staffing.merit(u, C.back.merit);
    this.stats.seized += things.length;
    return back;
  }

  /** Задержали вора с добычей — изъяли и вернули. */
  private caught(): void {
    for (const [c, list] of this.carried) {
      if (!c.alive || !list.length || !this.ctx.entities.list.includes(c)) {
        this.carried.delete(c);
        continue;
      }
      if (!HELD.has(c.law.phase)) continue;
      const held = list.filter((q) => c.inventory.remove(q.id, 1));
      this.carried.delete(c);
      if (!held.length) continue;
      this.stats.caught += held.length;
      const back = this.giveBack(held);
      if (back.length) this.ctx.law.log(C.lines.caught.replace('{thief}', c.name).replace('{what}', this.names(back)), 'law');
      if (c.law.handler) this.ctx.staffing.merit(c.law.handler, C.back.merit);
    }
  }

  // ——— Игрок ———

  /** Купить вещь n с полки скупщика. */
  buy(p: Character, n: number): string | null {
    const f = this.ctx.fence;
    const q = this.list.find((o) => o.n === n);
    if (!q) return 'Уже унесли.';
    if (!f.open) return 'Барыги нет на месте.';
    if (p.money < q.price) return `Не хватает токенов: нужно ${q.price}.`;
    if (!p.inventory.add(q.id, 1)) return 'Инвентарь полон.';
    this.ctx.ledger.pay(p, f, q.price, 'hotBuy');
    this.drop(q);
    if (q.unit === unitOf(p)) this.found(q.unit, [q.id]);
    return null;
  }

  /** Есть ли у p вещь, пропавшая у c (заметили и ищут). */
  lostBy(c: Character, p: Character): ItemId | null {
    if (!this.enabled || c.isPlayer || c.home < 0 || c.home === p.home) return null;
    const loss = this.ctx.households.of(c.home)?.loss;
    return loss?.known ? VALUABLES.find((id) => (loss.what.get(id) ?? 0) > 0 && p.inventory.has(id)) ?? null : null;
  }

  /** p отдаёт c найденную вещь: награда и благодарность. Строка в журнал. */
  handBack(p: Character, c: Character): string {
    const id = this.lostBy(c, p);
    if (!id || !p.inventory.remove(id, 1)) return '';
    const { ctx } = this;
    if (!ctx.households.store(c, id)) c.inventory.add(id, 1);
    const want = Math.round((ITEMS[id].price ?? 0) * C.back.reward);
    ctx.households.draw(c, want);
    const n = ctx.ledger.pay(c, p, want, 'finder');
    this.found(unitOf(c), [id]);
    ctx.relations?.event('help', p, c);
    c.say(this.rng.pick(C.lines.thanks), this.now, 3);
    const own = this.carried.get(p);
    const i = own?.findIndex((q) => q.id === id) ?? -1;
    if (i >= 0) own!.splice(i, 1);
    return C.lines.giveBack.replace('{what}', nameOf(id)).replace('{n}', String(n));
  }

  /** Обокрали ли p (и он это знает). */
  robbed(p: Character): boolean {
    const loss = this.enabled && p.home >= 0 ? this.ctx.households.of(p.home)?.loss : null;
    return !!loss?.known && loss.what.size > 0;
  }

  /** p заявляет дежурному о краже у себя. */
  complain(p: Character): string {
    if (!this.robbed(p)) return '';
    return this.report('') ? C.lines.playerReport : C.lines.playerReportNone;
  }

  // ——— Шаг ———

  update(dt: number): void {
    if (!this.enabled || (this.acc += dt) < C.tick) return;
    this.acc = 0;
    const now = this.now;
    // Залежалось — уходит за стену.
    while (this.list.length && now - this.list[0].at > C.keep) {
      this.list.shift();
      this.stats.expired++;
    }
    this.caught();
    this.runRaid(now);
  }

  summary(): string {
    return `краденого у скупщика ${this.list.length}, ищут ${this.seekers.size}; ${JSON.stringify(this.stats)}`;
  }
}

const cap = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s);
