/** Описание системы — docs/households.md («Домашние дела»). */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import type { Rng } from '../core/rng';
import type { Furnish, FurnAct } from './Furnishings';
import type { Household } from './Households';
import { HOME_CARE as C, HOME_GOODS } from '../config/homeMarket';
import { LIGHTING } from '../config/lighting';

const DAY = LIGHTING.dayLength;

/** Кучка сора на полу (px мира). */
export interface Litter extends Vec2 {
  /** Вид кучки: бумага, пыль, осколки (world/HomeView). */
  look: number;
  /** Кто уже убирает. */
  user: Character | null;
}

/** Дело по дому для жильца (ai/brains/homeLife.ts). */
export type Chore = { act: 'tidy'; litter: Litter } | { act: 'laundry' | 'mend'; item: Furnish };

const cap = (s: string): string => s[0].toUpperCase() + s.slice(1);
const costOf = (o: Furnish): number => C.breaks.cost[o.kind] ?? 0;
/** Где стирают: в машине, ванне, раковине. */
const washes = (o: Furnish): boolean => o.kind === 'washer' || o.kind === 'tub' || o.def.use === 'wash';

/**
 * Быт своего дома: на полу копится сор, в тазу — бельё, техника ломается — и всё это решают руками: метут, стирают (мыло),
 * чинят (детали со склада ТС). От этого и от мебели — уют: утром добрая или тяжёлая мысль, игроку — отдых быстрее. Живут
 * дома — копится; пусто — нет. Одни и те же дела — у жителей и у игрока (E). Своя случайность.
 */
export class HomeCare {
  enabled = true;
  readonly stats = { litter: 0, tidied: 0, laundry: 0, broke: 0, mended: 0, parts: 0, cozy: 0, bare: 0 };
  private readonly rng: Rng;
  private readonly litter = new Map<number, Litter[]>();
  private readonly linen = new Map<number, number>();
  private acc = 0;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x40eca);
  }

  // ——— Что накопилось ———

  update(dt: number): void {
    if (!this.enabled || (this.acc += dt) < C.tick) return;
    const days = this.acc / DAY;
    this.acc = 0;
    const H = this.ctx.households;
    for (const h of H.households()) {
      const n = H.members(h.home).length;
      if (this.rng.chance((C.mess.base + C.mess.perHead * n) * days)) this.drop(h.home);
      this.linen.set(h.home, Math.min(C.linen.top, (this.linen.get(h.home) ?? 0) + C.linen.perDay * days));
      for (const o of this.ctx.furnishings.itemsOf(h.home)) {
        if (o.broken || !costOf(o) || !this.rng.chance(C.breaks.perDay * days)) continue;
        this.fail(o, h);
      }
    }
  }

  /** Насорили: кучка на свободном полу. */
  private drop(home: number): void {
    const list = this.litter.get(home) ?? [];
    if (list.length >= C.mess.max) return;
    const d = this.ctx.housing.dwellings[home];
    for (let k = 0; k < 8; k++) {
      const p = this.rng.pick(d.spots);
      if (list.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 40)) continue;
      list.push({ x: p.x + this.rng.range(-4, 4), y: p.y + this.rng.range(-4, 4), look: this.rng.int(0, 2), user: null });
      this.litter.set(home, list);
      this.stats.litter++;
      return;
    }
  }

  private fail(o: Furnish, h: Household): void {
    o.broken = true;
    this.stats.broke++;
    this.ctx.furnishings.toggle(o, false);
    const now = this.ctx.law.now;
    for (const c of this.ctx.households.members(h.home)) {
      if (c.isPlayer) this.ctx.bus.emit('log', { text: C.text.brokenNow.replace('{what}', o.def.name[0]), kind: 'world', you: true });
      else if (o.user === c && !c.asleep) c.say(this.rng.pick(C.lines.broken), now, 2.4);
    }
  }

  /** Кучки сора в доме home. */
  litterOf(home: number): readonly Litter[] {
    return this.litter.get(home) ?? [];
  }

  /** Все дома с сором (рисует world/HomeView). */
  *littered(): Iterable<readonly Litter[]> {
    if (this.enabled) yield* this.litter.values();
  }

  /** Есть ли что стирать. */
  dirty(home: number): boolean {
    return (this.linen.get(home) ?? 0) >= 1;
  }

  /** Съехали — следующим всё заново. */
  forget(home: number): void {
    this.litter.delete(home);
    this.linen.delete(home);
  }

  stateOf(home: number): { mess: number; linen: number } {
    return { mess: this.litterOf(home).length, linen: Math.round((this.linen.get(home) ?? 0) * 100) / 100 };
  }

  setState(home: number, mess: number, linen: number): void {
    this.forget(home);
    for (let k = 0; k < Math.min(mess, C.mess.max); k++) this.drop(home);
    this.linen.set(home, linen);
  }

  // ——— Уют ———

  /** Очки уюта: мебель минус сор, поломки и нестираное. */
  comfort(home: number): number {
    if (!this.enabled || home < 0) return 0;
    const items = this.ctx.furnishings.itemsOf(home);
    let n = 0;
    for (const G of Object.values(HOME_GOODS)) if (G.comfort && items.some((o) => !o.broken && (o.kind === G.kind || G.same.includes(o.kind)))) n += G.comfort;
    for (const o of items) if (o.broken) n -= C.comfort.broken;
    return n - this.litterOf(home).length * C.comfort.mess - (this.dirty(home) ? C.comfort.linen : 0);
  }

  /** Для панели жилконторы: очки и слово. */
  report(home: number): { comfort: number; text: string } {
    const n = Math.round(this.comfort(home) * 10) / 10;
    const T = C.text;
    const why = [this.litterOf(home).length ? T.litter : '', this.dirty(home) ? T.linen : '', this.ctx.furnishings.itemsOf(home).some((o) => o.broken) ? T.brokenShort : ''].filter(Boolean);
    return { comfort: n, text: (n >= C.comfort.cozy ? T.cozy : n < C.comfort.bare ? T.bare : T.plain) + (why.length ? ` (${why.join(', ')})` : '') };
  }

  /** Утром дома: уютно или разруха. */
  woke(c: Character): void {
    if (!this.enabled || c.home < 0) return;
    const n = this.comfort(c.home);
    if (n >= C.comfort.cozy) {
      this.stats.cozy++;
      this.ctx.relations?.think(c, 'cozy');
    } else if (n < C.comfort.bare) {
      this.stats.bare++;
      this.ctx.relations?.think(c, 'messy');
    }
  }

  /** Во сколько раз быстрее отдыхает игрок у себя дома; в кресле и на диване — ещё быстрее. */
  restMul(p: Character): number {
    if (!this.enabled) return 1;
    const o = this.ctx.furnishings.seatOf(p)?.item;
    const K = C.comfort;
    const soft = o && (HOME_GOODS.armchair.kind === o.kind || HOME_GOODS.armchair.same.includes(o.kind)) ? K.armchair : 1;
    if (!o || o.home < 0 || o.home !== p.home) return soft;
    return Math.min(K.restMax, 1 + Math.max(0, this.comfort(p.home)) * K.rest) * soft;
  }

  // ——— Дела ———

  /** Чем заняться дома жителю c; null — всё в порядке или не до того. */
  chore(c: Character): Chore | null {
    if (!this.enabled || c.home < 0) return null;
    const F = this.ctx.furnishings;
    const free = (o: Furnish) => (!o.user || o.user === c || !o.user.alive) && !o.seats.some((s) => s.user) && !!F.standOf(o);
    const K = C.chance;
    const items = F.itemsOf(c.home);
    const bad = items.find((o) => o.broken && free(o));
    if (bad && this.rng.chance(K.mend)) {
      if (this.ctx.households.savings(c) + c.money >= this.partsFor(c, bad)) return { act: 'mend', item: bad };
      if (this.rng.chance(0.1)) c.say(this.rng.pick(C.lines.broke), this.ctx.law.now, 2.4);
    }
    if (this.dirty(c.home) && this.rng.chance(K.laundry)) {
      const at = [...F.ofHome(c.home)].filter((o) => washes(o) && !o.broken && free(o)).sort((a, b) => Number(b.kind === 'washer') - Number(a.kind === 'washer'))[0];
      if (at) return { act: 'laundry', item: at };
    }
    const heap = this.litterOf(c.home).find((q) => !q.user || !q.user.alive || q.user === c);
    if (heap && this.rng.chance(K.tidy * this.litterOf(c.home).length)) return { act: 'tidy', litter: heap };
    return null;
  }

  /** Дело жителя окончено (tidy, laundry, mend и обычные: приёмник, книги, мытьё). */
  done(c: Character, q: Chore): void {
    const now = this.ctx.law.now;
    if (q.act === 'tidy') this.sweep(c.home, q.litter);
    else if (q.act === 'laundry') this.wash(c, q.item);
    else if (!this.mend(c, q.item)) return;
    if (this.rng.chance(0.3)) c.say(this.rng.pick(C.lines[q.act]), now, 2.4);
  }

  /** Сколько стоят детали: с набором инструментов — дешевле. */
  partsFor(c: Character, o: Furnish): number {
    return Math.max(1, Math.round(costOf(o) * (c.inventory.has('toolkit') ? C.breaks.toolkit : 1)));
  }

  private mend(c: Character, o: Furnish): boolean {
    const L = this.ctx.ledger;
    const n = this.partsFor(c, o);
    this.ctx.households.draw(c, n);
    if (!o.broken || o.gone || L.afford(c, n) < n) return false;
    L.pay(c, L.cwu, n, 'parts');
    o.broken = false;
    this.stats.mended++;
    this.stats.parts += n;
    return true;
  }

  sweep(home: number, q: Litter): void {
    const list = this.litter.get(home);
    const i = list?.indexOf(q) ?? -1;
    if (i < 0) return;
    list!.splice(i, 1);
    this.stats.tidied++;
  }

  /** Стирка: в машине — дочиста, руками — с мылом; без мыла только наполовину. true — дочиста. */
  private wash(c: Character, o: Furnish): boolean {
    const clean = o.kind === 'washer' || c.inventory.remove('soap', 1);
    this.linen.set(c.home, clean ? 0 : (this.linen.get(c.home) ?? 0) * C.linen.noSoap);
    c.bloodyUntil = 0;
    this.stats.laundry++;
    return clean;
  }

  /** Житель послушал приёмник, почитал, помылся (homeLife.ts). */
  used(c: Character, act: string): void {
    if (!this.enabled) return;
    const N = this.ctx.needs?.enabled ? this.ctx.needs.of(c) : null;
    if (act === 'listen') {
      if (N) N.news = Math.max(N.news, C.news);
      this.ctx.relations?.think(c, 'radio');
    } else if (act === 'read') this.ctx.relations?.think(c, 'book');
    else if (N && act === 'wash') N.hygiene = Math.min(100, N.hygiene + C.wash);
    else if (N && act === 'bathe') N.hygiene = Math.min(100, N.hygiene + C.bathe);
  }

  // ——— Игрок ———

  /** Кучка сора под ногами игрока у себя дома. */
  litterNear(p: Character): Litter | null {
    if (!this.enabled || p.home < 0) return null;
    return this.litterOf(p.home).find((q) => Math.hypot(q.x - p.x, q.y - p.y) < C.mess.reach) ?? null;
  }

  /** Подпись E у своей вещи: починить, постирать; null — обычное дело (Furnishings). */
  hint(p: Character, o: Furnish): { text: string; ok: boolean } | null {
    if (!this.enabled) return null;
    const T = C.text;
    const what = cap(o.def.name[0]);
    if (o.broken) {
      if (o.home !== p.home) return { text: T.brokenHint.replace('{what}', what), ok: false };
      const n = this.partsFor(p, o);
      return { text: T.mendHint.replace('{what}', what).replace('{n}', String(n)), ok: p.money >= n };
    }
    return this.canWash(p, o) ? { text: T.laundryHint, ok: true } : null;
  }

  private canWash(p: Character, o: Furnish): boolean {
    return p.home >= 0 && this.dirty(p.home) && washes(o) && this.ctx.furnishings.owns(p, o);
  }

  use(p: Character, o: Furnish): FurnAct | null {
    if (!this.enabled) return null;
    const T = C.text;
    if (o.broken) {
      if (o.home !== p.home) return { text: T.foreign.replace('{what}', cap(o.def.name[0])) };
      const n = this.partsFor(p, o);
      return p.money < n ? { text: T.noMoney.replace('{n}', String(n)) } : { text: T.mending, task: { item: o, act: 'mend', time: C.breaks.player } };
    }
    return this.canWash(p, o) ? { text: T.washing, task: { item: o, act: 'laundry', time: C.linen.player * (o.kind === 'washer' ? C.linen.washerMul : 1) } } : null;
  }

  finish(p: Character, o: Furnish, act: 'mend' | 'laundry'): string {
    const T = C.text;
    if (act === 'laundry') return this.wash(p, o) ? T.washed : T.half;
    const n = this.partsFor(p, o);
    return this.mend(p, o) ? T.mended.replace('{what}', o.def.name[0]).replace('{n}', String(n)) : T.noMoney.replace('{n}', String(n));
  }

  summary(): string {
    const H = this.ctx.households;
    let n = 0;
    let sum = 0;
    let heaps = 0;
    for (const h of H.households()) {
      n++;
      sum += this.comfort(h.home);
      heaps += this.litterOf(h.home).length;
    }
    return `уют в среднем ${(sum / Math.max(1, n)).toFixed(1)}, кучек сора ${heaps}; ${JSON.stringify(this.stats)}`;
  }
}
