/** Описание системы — docs/households.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import type { ItemId } from '../config/items';
import type { Dwelling } from './Housing';
import type { Family } from './Families';
import type { Furnish } from './Furnishings';
import { hash01, type Rng } from '../core/rng';
import { lineOfSight } from '../world/visibility';
import { T } from '../world/tiles';
import { adjustLoyalty } from './Loyalty';
import { familyTitle } from './Families';
import { HOUSEHOLDS as C, type Wealth } from '../config/households';
import { HOMELESS_PLAYER, HOME_MARKET, HOT_GOODS, type HomeGood } from '../config/homeMarket';
import { FAMILIES } from '../config/families';
import { FENCE } from '../config/gangs';
import { ECONOMY } from '../config/economy';
import { ITEMS } from '../config/items';
import { LIGHTING } from '../config/lighting';
import { NEEDS } from '../config/needs';

/** Хозяйство одного жилища: семья или соседи по комнате. */
export interface Household {
  home: number;
  wealth: Wealth;
  /** Где лежат деньги семьи (у соседей по комнате — у каждого своё, own). */
  stash: Furnish | null;
  /** После кражи поставили замок получше; до этого времени запираются на засов и днём. */
  better: boolean;
  waryUntil: number;
  /** Кража: что пропало и откуда; known — уже хватились. */
  loss: { box: Furnish; sum: number; what: Map<ItemId, number>; known: boolean } | null;
  robbedAt: number;
  /** Сварено: сколько тарелок осталось и сытость каждой. */
  pot: { servings: number; food: number } | null;
  /** Жильё в собственности: в казну — только за воду и свет (systems/HomeMarket). */
  owned: boolean;
}

/** Собранное при переезде: деньги и вещи по шкафам и купленная мебель. */
interface Load {
  goods: Map<ItemId, number>;
  things: { good: HomeGood; worn: number; broken: boolean; store: { id: ItemId; qty: number }[] }[];
}

/** Чьё добро: семья — вместе, одиночка — сам по себе. */
export const unitOf = (c: Character): number => (c.family >= 0 ? -2 - c.family : c.pid);

/** Место ночлега бездомного во дворе у стены: якорь, куда встать, и подстилка (px мира). */
export interface Nook {
  x: number;
  y: number;
  box: { x: number; y: number; w: number; h: number; head: 'N' | 'S' | 'E' | 'W' };
  /** Узелок с вещами — центр, px: у изголовья, а там стена — в ногах или сбоку. */
  bag: Vec2;
  look: number;
  user: Character | null;
}

export const VALUABLES: readonly ItemId[] = ['jewelry', 'silver', 'camera', 'watch', 'records'];
const HOUR = LIGHTING.dayLength / 24;
const near: Character[] = [];
const cashIn = (o: Furnish | null): number => o?.store?.count('cash') ?? 0;
const foodOf = (id: ItemId): number => ITEMS[id].food ?? 0;
const surnameOf = (c: Character): string => c.name.split(' ').slice(-1)[0];

export class Households {
  enabled = true;
  readonly nooks: Nook[] = [];
  readonly stats = { moved: 0, evicted: 0, housed: 0, pawned: 0, saved: 0, spent: 0, cooked: 0, meals: 0, suppers: 0, alms: 0, burgled: 0, stolen: 0, found: 0, caught: 0 };
  private readonly rng: Rng;
  private readonly byHome = new Map<number, Household>();
  /** Кто где прописан (живые): пересчёт раз в C.tick с. */
  private people = new Map<number, Character[]>();
  /** Своё место для вещей у соседей по комнате: человек → шкаф или тумбочка. */
  private readonly own = new Map<number, Furnish>();
  /** Комната целиком за игроком — соседей не подселяют. */
  private readonly solo = new Set<number>();
  private readonly whole: boolean[];
  private readonly mates: number[];
  private readonly suppedOn = new Map<number, number>();
  private readonly begAt = new Map<number, number>();
  /** Взломал дверь: чья квартира, до какого времени он там чужой, когда на него кричали. */
  private readonly broke = new Map<Character, { homes: number[]; until: number; cryAt: number }>();
  private readonly raided = new Map<number, number>();
  private nextRaid = 0;
  private villas = 0;
  private acc = 0;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x40e5e);
    const D = ctx.housing.dwellings;
    const F = ctx.furnishings;
    // Отдельная ли квартира (своя плита) и сколько жилищ в здании.
    this.whole = D.map((d) => F.itemsOf(d.id).some((o) => o.def.use === 'cook'));
    const count = new Map<number, number>();
    const b = D.map((d) => F.buildingAt(d.at));
    for (const k of b) count.set(k, (count.get(k) ?? 0) + 1);
    this.mates = b.map((k) => count.get(k) ?? 1);
    ctx.housing.policy = (c, at) => (this.enabled ? this.homeFor(c, at) : undefined);
  }

  // ——— Расселение ———

  /** Кого раздать по семьям: жители (кроме отбросов) и рабочие ТС, которые вечером идут домой. */
  familyPool(residents: Character[]): Character[] {
    const cwu = this.ctx.entities.list.filter((c) => c.faction === 'cwu' && C.cwuFamily.professions.includes(c.profession ?? '') && hash01(c.pid, 81) < C.cwuFamily.share);
    this.villas = this.ctx.housing.free('villa');
    return [...residents.filter((c) => c.profession !== 'outcast'), ...cwu];
  }

  /** Хватит ли особняка ещё одной богатой семье. */
  villaFor(c: Character): boolean {
    return c.loyalty >= FAMILIES.richLoyalty && this.villas-- > 0;
  }

  /** Поселить семьи: большие выбирают первыми. */
  settleFamilies(list: { fam: Family; members: Character[] }[]): void {
    const { housing: H, nav } = this.ctx;
    for (const { fam, members } of [...list].sort((a, b) => Number(b.fam.rich) - Number(a.fam.rich) || b.members.length - a.members.length)) {
      const wealth: Wealth = fam.rich ? 'rich' : hash01(fam.seed, 82) < C.poorShare ? 'poor' : 'common';
      const d = this.choose(members.length, wealth, null);
      if (!d) continue;
      H.settle(members, d);
      this.found(d, wealth);
      this.addressOf(fam, d);
      fam.homeAnchor = nav.nearestWalkable(d.at.x, d.at.y, 1);
    }
  }

  private addressOf(fam: Family, d: Dwelling): void {
    fam.home = { type: 'home', ...d.room, kind: d.kind === 'villa' || d.kind === 'dorm' ? d.kind : undefined };
    fam.homeAnchor = this.ctx.nav.nearestWalkable(d.at.x, d.at.y, 1);
  }

  /** Лучшее свободное жильё на n человек по достатку (C.place); below — только дешевле стольких токенов в сутки. */
  choose(n: number, wealth: Wealth, at: Vec2 | null, below = Infinity, room = false): Dwelling | null {
    let best: Dwelling | null = null;
    let bestScore = Infinity;
    for (const d of this.ctx.housing.dwellings) {
      if (d.households || d.reserved || NEEDS.rent.perDay[d.kind] >= below) continue;
      let s = this.fit(d, n, wealth, room) + this.rng.range(0, C.place.noise);
      if (at) s += Math.hypot(d.at.x - at.x, d.at.y - at.y) / 90;
      if (s < bestScore) [best, bestScore] = [d, s];
    }
    return best;
  }

  /** Дом одиночке: койка в общежитии, ворам — комната в Слободе, начальству и лоялистам — квартира. undefined — решает Housing. */
  private homeFor(c: Character, at: Vec2 | null): Dwelling | null | undefined {
    if (c.faction !== 'citizen' && c.faction !== 'cwu') return undefined;
    // Игрок-отброс и беглец — на улице: подстилка во дворе (systems/HomeMarket).
    if (c.isPlayer && this.ctx.homeMarket?.enabled && HOMELESS_PLAYER.professions.includes(c.profession ?? '')) return null;
    const crook = c.profession === 'thief' || c.profession === 'bandit' || c.profession === 'outcast' || c.profession === 'fugitive';
    const better = c.profession === 'cwu_head' || c.profession === 'barman' || (c.faction === 'citizen' && c.loyalty >= FAMILIES.richLoyalty);
    const near = at && this.rng.chance(C.dorm.workNear) ? at : null;
    const d = crook ? this.choose(1, 'poor', null, Infinity, true) : better ? this.choose(1, 'common', near) : this.bed(near, c.isPlayer) ?? this.choose(1, 'poor', near, Infinity, true);
    if (!d) return null;
    if (c.isPlayer) this.solo.add(d.id);
    this.found(d, crook ? 'poor' : better ? 'common' : hash01(c.pid, 83) < C.poorShare ? 'poor' : 'common');
    return d;
  }

  /** Койка в общежитии: сперва по beds человек в комнату, потом до max; alone — только пустая комната. */
  bed(at: Vec2 | null, alone: boolean): Dwelling | null {
    const rooms = this.ctx.housing.dwellings.filter((d) => d.kind === 'dorm' && !d.reserved && !this.solo.has(d.id));
    for (const cap of alone ? [1] : [C.dorm.beds, C.dorm.max]) {
      const free = rooms.filter((d) => d.households < Math.min(cap, d.places));
      if (!free.length) continue;
      if (at) return free.reduce((a, b) => (Math.hypot(b.at.x - at.x, b.at.y - at.y) < Math.hypot(a.at.x - at.x, a.at.y - at.y) ? b : a));
      // Подселяют к тому, кто уже живёт, чаще, чем открывают новую комнату.
      const shared = free.filter((d) => d.households > 0);
      return this.rng.pick(shared.length && this.rng.chance(0.6) ? shared : free);
    }
    return null;
  }

  /** Завести хозяйство в жилище (у соседей по комнате — одно на комнату). */
  private found(d: Dwelling, wealth: Wealth): Household {
    let h = this.byHome.get(d.id);
    if (!h) this.byHome.set(d.id, (h = { home: d.id, wealth, stash: null, better: false, waryUntil: -1, loss: null, robbedAt: -Infinity, pot: null, owned: false }));
    return h;
  }

  /** Поселить игрока или жителя в d как хозяина комнаты: без соседей (solo). */
  claim(d: Dwelling, wealth: Wealth, alone: boolean): Household {
    if (alone) this.solo.add(d.id);
    return this.found(d, wealth);
  }

  /** Суточная плата за жилище: у хозяина — только вода и свет. */
  rentOf(home: number): number {
    const d = this.ctx.housing.dwellings[home];
    if (!d) return 0;
    const full = NEEDS.rent.perDay[d.kind];
    return this.enabled && this.byHome.get(home)?.owned ? Math.ceil(full * HOME_MARKET.upkeep) : full;
  }

  /** Свободно: никто не живёт и не занято особым делом. */
  vacant(d: Dwelling): boolean {
    return !d.households && !d.reserved && !this.solo.has(d.id);
  }

  /** Насколько жильё d годится на n человек с достатком wealth — штраф, меньше лучше (C.place). */
  fit(d: Dwelling, n: number, wealth: Wealth, room = false): number {
    const P = C.place;
    let s = P.kind[wealth][d.kind] + (P.district[wealth][this.ctx.map.districtAt(d.room.x, d.room.y) ?? 'old'] ?? 0);
    if (Number.isFinite(d.places)) s += Math.max(0, n - d.places) * P.short + Math.max(0, d.places - n) * P.spare;
    // Семье — квартира со своей кухней, большой — отдельный дом; одинокому бедняку хватит и комнаты.
    if (room ? this.whole[d.id] : !this.whole[d.id]) s += P.room;
    if (n >= P.big && this.mates[d.id] > 1) s += P.shared;
    return s;
  }

  /** Все хозяйства с жильцами. */
  *households(): Iterable<Household> {
    for (const h of this.byHome.values()) if (this.members(h.home).length) yield h;
  }

  /** Токены во всех шкафах города: они тоже «в городе» (Ledger.stored). */
  cashAtHomes(): number {
    let n = 0;
    for (const o of this.ctx.furnishings.items) if (o.store && !o.gone) n += cashIn(o);
    return n;
  }

  of(home: number): Household | null {
    return this.byHome.get(home) ?? null;
  }

  /** Кто на улице с самого начала: отбросы, часть беглецов и одиночки — пока не наберётся доля C.homeless.share. */
  pickHomeless(): Set<Character> {
    const { ctx } = this;
    const K = C.homeless;
    const singles = ctx.entities.list.filter((c) => !c.isPlayer && c.alive && c.faction === 'citizen' && c.family < 0 && c.gang < 0 && c.home < 0);
    const want = Math.round(ctx.entities.list.filter((c) => c.faction === 'citizen').length * K.share);
    const out = new Set(singles.filter((c) => hash01(c.pid, 84) < (K.professions[c.profession ?? ''] ?? 0)));
    for (const c of singles) if (out.size < want && c.profession === 'citizen' && c.loyalty < FAMILIES.richLoyalty) out.add(c);
    return out;
  }

  homeless(c: Character): boolean {
    // Приезжий с чемоданом (въездной КПП) — не нищий.
    return this.enabled && c.home < 0 && c.alive && c.gang < 0 && c.faction === 'citizen' && !c.luggage;
  }

  /** После заселения: деньги и вещи по домам, кошельки по достатку, бездомным — места во дворах. */
  stockAll(): void {
    const { ctx } = this;
    this.findNooks();
    this.census();
    for (const c of ctx.entities.list) {
      if (c.isPlayer || c.gang >= 0 || (c.faction !== 'citizen' && c.faction !== 'cwu')) continue;
      const h = this.byHome.get(c.home);
      const [lo, hi] = C.purse[h ? h.wealth : 'homeless'];
      ctx.ledger.set(c, Math.round(lo + hash01(c.pid, 85) * (hi - lo)), 'start');
    }
    for (const h of this.byHome.values()) this.stock(h);
    ctx.ledger.found(this.cashAtHomes());
  }

  /** Что дома: обычные вещи по шкафам, ценности и сбережения. */
  private stock(h: Household): void {
    const F = this.ctx.furnishings;
    const V = C.valuables;
    const members = this.people.get(h.home) ?? [];
    const boxes = this.boxes(h.home);
    if (!boxes.length || !members.length) return;
    for (const o of boxes) F.fill(o);
    const { rng } = this;
    const put = (id: ItemId, qty: number): void => {
      const o = this.boxFor(id, boxes);
      o?.store!.add(id, qty);
    };
    const [slo, shi] = C.savings[h.wealth];
    const family = members[0].family >= 0;
    if (family) {
      h.stash = this.boxFor('cash', boxes);
      const n = rng.int(slo, shi);
      if (n > 0) h.stash?.store!.add('cash', n);
      const [lo, hi] = V.count[h.wealth];
      for (let k = rng.int(lo, hi); k > 0; k--) put(this.weighted(V.kinds[h.wealth]), 1);
      return;
    }
    for (const c of members) {
      const o = this.boxOf(c);
      const n = Math.round(rng.int(slo, shi) * C.part);
      if (n > 0) o?.store!.add('cash', n);
      if (rng.chance(V.solo[h.wealth])) (o?.store!.room('watch') ? o.store! : null)?.add(this.weighted(V.kinds[h.wealth]), 1);
    }
  }

  private weighted(list: readonly (readonly [ItemId, number])[]): ItemId {
    let u = this.rng.next() * list.reduce((n, q) => n + q[1], 0);
    return (list.find((q) => (u -= q[1]) < 0) ?? list[0])[0];
  }

  /** Шкафы и ящики жилища (без общих). */
  boxes(home: number): Furnish[] {
    return this.ctx.furnishings.itemsOf(home).filter((o) => o.def.use === 'store' && o.def.slots);
  }

  /** Куда такое кладут: по списку видов мебели, нет — в любой шкаф, где есть место. */
  private boxFor(id: ItemId, boxes: Furnish[]): Furnish | null {
    const free = boxes.filter((o) => this.ctx.furnishings.fill(o).room(id) > 0);
    // Есть несгораемый ящик — деньги и ценное в него.
    const safe = id === 'cash' || VALUABLES.includes(id) ? free.find((o) => o.kind === 'safe') : undefined;
    if (safe) return safe;
    for (const kind of C.valuables.where[id] ?? []) {
      const list = free.filter((o) => o.kind === kind);
      if (list.length) return this.rng.pick(list);
    }
    return free.length ? this.rng.pick(free) : null;
  }

  /** Положить вещь домой к c, туда, где такое держат; false — некуда. */
  store(c: Character, id: ItemId): boolean {
    const o = c.home >= 0 ? this.boxFor(id, this.boxes(c.home)) : null;
    return !!o && o.store!.add(id, 1) > 0;
  }

  /** Привезли несгораемый ящик: заначка и ценности семьи переезжают в него. */
  secure(o: Furnish, c: Character): void {
    const h = this.byHome.get(o.home);
    if (!h || !o.store) return;
    const from = c.family >= 0 ? this.boxes(o.home) : [this.boxOf(c)].filter((q): q is Furnish => !!q);
    for (const q of from) {
      if (q === o || !q.store) continue;
      for (const id of ['cash', ...VALUABLES] as ItemId[]) {
        const n = Math.min(q.store.count(id), o.store.room(id));
        if (n > 0 && q.store.remove(id, n)) o.store.add(id, n);
      }
    }
    if (c.family >= 0) h.stash = o;
    else this.own.set(c.pid, o);
  }

  /** Где деньги c: семейная заначка, у соседа по комнате — своя тумбочка. */
  boxOf(c: Character): Furnish | null {
    const h = this.byHome.get(c.home);
    if (!h) return null;
    if (h.stash?.gone) h.stash = null;
    if (c.family >= 0) return (h.stash ??= this.boxFor('cash', this.boxes(h.home)));
    const old = this.own.get(c.pid);
    if (old?.home === c.home && !old.gone) return old;
    const taken = new Set((this.people.get(c.home) ?? []).map((o) => this.own.get(o.pid)));
    const o = this.boxFor('cash', this.boxes(c.home).filter((q) => !taken.has(q))) ?? this.boxFor('cash', this.boxes(c.home));
    if (o) this.own.set(c.pid, o);
    return o;
  }

  private census(): void {
    const m = new Map<number, Character[]>();
    for (const c of this.ctx.entities.list) {
      if (!c.alive || c.home < 0) continue;
      const l = m.get(c.home);
      if (l) l.push(c);
      else m.set(c.home, [c]);
    }
    this.people = m;
  }

  /** Живые жильцы жилища. */
  members(home: number): readonly Character[] {
    return this.people.get(home) ?? [];
  }

  // ——— Ночлег на улице ———

  /** Места во дворах: у стены, просторно, чтобы не мешать проходу. */
  private findNooks(): void {
    const { map, nav } = this.ctx;
    if (this.nooks.length) return;
    const ts = map.tileSize;
    const cands: Nook[] = [];
    const yard = (x: number, y: number) => map.tileAt(x, y) === T.COURTYARD;
    for (let a = 0; a < nav.w * nav.h; a++) {
      const x = nav.ax(a);
      const y = nav.ay(a);
      if (!nav.isWalkable(x, y) || !yard(x, y) || !yard(x + 1, y + 1)) continue;
      const wall = (dx: number, dy: number) => map.isSolid(x + (dx > 0 ? 2 : dx < 0 ? -1 : 0), y + (dy > 0 ? 2 : dy < 0 ? -1 : 0)) && map.isSolid(x + (dx > 0 ? 2 : dx < 0 ? -1 : 1), y + (dy > 0 ? 2 : dy < 0 ? -1 : 1));
      const cx = (x + 1) * ts;
      const cy = (y + 1) * ts;
      const look = Math.floor(hash01(x, y, map.seed) * 3);
      const free = (p: Vec2) => [-4, 4].every((dx) => [-4, 4].every((dy) => !map.isSolid(Math.floor((p.x + dx) / ts), Math.floor((p.y + dy) / ts))));
      const add = (box: Nook['box'], bags: readonly (readonly [number, number])[]) => {
        const spots = bags.map(([dx, dy]) => ({ x: box.x + dx, y: box.y + dy }));
        cands.push({ x: cx, y: cy, box, bag: spots.find(free) ?? spots[spots.length - 1], look, user: null });
      };
      if (wall(0, -1)) add({ x: cx, y: cy - 4, w: 32, h: 18, head: 'W' }, [[-21, 5], [21, 5], [-10, 14]]);
      else if (wall(-1, 0) || wall(1, 0)) {
        const k = wall(-1, 0) ? -1 : 1;
        add({ x: cx + 4 * k, y: cy, w: 18, h: 32, head: 'N' }, [[-5 * k, -21], [-5 * k, 21], [-14 * k, -10]]);
      }
    }
    for (const q of this.rng.shuffle(cands)) {
      if (this.nooks.length >= C.homeless.nooks) break;
      if (this.nooks.every((o) => Math.hypot(o.x - q.x, o.y - q.y) >= C.homeless.gap * ts)) this.nooks.push(q);
    }
  }

  /** Место ночлега бездомного c (своё, а нет — ближайшее свободное); null — у него есть дом или мест нет. */
  nookOf(c: Character): Nook | null {
    if (!this.homeless(c)) return null;
    let best: Nook | null = null;
    for (const q of this.nooks) {
      if (q.user === c) return q;
      if (q.user && this.homeless(q.user)) continue;
      if (!best || Math.hypot(q.x - c.x, q.y - c.y) < Math.hypot(best.x - c.x, best.y - c.y)) best = q;
    }
    if (best) best.user = c;
    return best;
  }

  // ——— Быт ———

  /** К какому шкафу пойти по делу: отложить или взять деньги, убрать еду на кухню, проверить обворованный. */
  errand(c: Character): Furnish | null {
    const h = this.enabled && !c.isPlayer ? this.byHome.get(c.home) : undefined;
    if (!h) return null;
    if (h.loss && !h.loss.known && !h.loss.box.gone) return h.loss.box;
    const box = this.boxOf(c);
    // Отложенное на покупку (systems/HomeMarket) носят с собой до жилконторы.
    const M = this.ctx.homeMarket;
    const keep = C.purseKeep + (M?.earmark(c) ?? 0);
    if (box && ((c.money > keep + C.purseOver && box.store!.room('cash') > 0) || (c.money < C.purseLow && cashIn(box) > 0))) return box;
    if (box && M?.collects(c, cashIn(box))) return box;
    const nice = this.keepsake(c);
    if (nice) {
      const o = this.boxFor(nice, this.boxes(h.home));
      if (o) return o;
    }
    const spare = this.spareFood(c);
    return spare ? this.pantry(h).find((o) => o.store!.room(spare) > 0) ?? null : null;
  }

  /** Ценность в кармане честного человека: ей место дома, в шкафу. */
  private keepsake(c: Character): ItemId | null {
    return c.profession === 'thief' || c.gang >= 0 ? null : VALUABLES.find((id) => c.inventory.has(id)) ?? null;
  }

  private spareFood(c: Character): ItemId | null {
    let n = 0;
    for (const s of c.inventory.slots) if (foodOf(s.id)) n += s.qty;
    return n > C.pantry.carry ? c.inventory.slots.find((s) => foodOf(s.id))!.id : null;
  }

  /** Кухонные шкафы хозяйства. */
  private pantry(h: Household): Furnish[] {
    const K = C.pantry.kinds;
    const list = this.boxes(h.home).filter((o) => K.includes(o.kind));
    for (const o of list) this.ctx.furnishings.fill(o);
    return list.sort((a, b) => K.indexOf(a.kind) - K.indexOf(b.kind));
  }

  /** Сколько еды в запасе дома. */
  stockOf(home: number): number {
    const h = this.byHome.get(home);
    if (!h) return 0;
    let n = 0;
    for (const o of this.pantry(h)) for (const s of o.store!.slots) if (foodOf(s.id) >= 15) n += s.qty;
    return n;
  }

  /** Дома есть что поесть, и идти недалеко. */
  fedAtHome(c: Character): boolean {
    const d = c.home >= 0 ? this.ctx.housing.dwellings[c.home] : null;
    return !!d && Math.hypot(d.at.x - c.x, d.at.y - c.y) < C.supper.seek && this.stockOf(c.home) > 0;
  }

  /** Пора докупить еду домой: запаса меньше, чем на едоков. */
  pantryLow(c: Character): boolean {
    return this.enabled && this.byHome.has(c.home) && this.stockOf(c.home) < C.pantry.perHead * (this.chilled(c.home) ? C.pantry.chilled : 1) * this.members(c.home).length;
  }

  /** Есть ли дома работающий холодильник. */
  chilled(home: number): boolean {
    return this.ctx.furnishings.itemsOf(home).some((o) => o.kind === 'fridge' && !o.broken);
  }

  /** Жилец у шкафа o закончил дело: деньги, еда — а если обокрали, хватился. */
  visit(c: Character, o: Furnish): void {
    const h = this.enabled ? this.byHome.get(c.home) : undefined;
    if (!h || o.home !== h.home || c.isPlayer) return;
    this.ctx.furnishings.fill(o);
    if (h.loss && !h.loss.known && h.loss.box === o) return this.discover(c, h);
    const now = this.ctx.law.now;
    const M = this.ctx.homeMarket;
    const nice = this.keepsake(c);
    if (nice) {
      const n = o.store!.add(nice, c.inventory.count(nice));
      if (n > 0) c.inventory.remove(nice, n);
    }
    if (this.boxOf(c) === o) {
      const have = cashIn(o);
      const keep = C.purseKeep + (M?.earmark(c) ?? 0);
      // Собрались за покупкой: взять отложенное с собой.
      if (M?.collects(c, have)) return this.draw(c, M.collect(c));
      if (c.money > keep) {
        const n = o.store!.add('cash', c.money - keep);
        c.money -= n;
        this.stats.saved += n;
        if (n > 0 && this.rng.chance(0.15)) c.say(this.rng.pick(C.lines.save), now, 2);
      } else if (c.money < C.purseLow && have > 0) {
        this.draw(c, C.purseKeep);
        if (this.rng.chance(0.15)) c.say(this.rng.pick(C.lines.take), now, 2);
      }
    }
    if (C.pantry.kinds.includes(o.kind)) {
      for (let id = this.spareFood(c); id && o.store!.add(id, 1) > 0; id = this.spareFood(c)) c.inventory.remove(id, 1);
    }
  }

  /** Пришёл домой спать: по пути — всё, что положено, по местам. */
  tuck(c: Character): void {
    for (let k = 0; k < 3; k++) {
      const o = this.errand(c);
      if (!o) return;
      this.visit(c, o);
    }
  }

  /** Обычных вещей в шкафах — по достатку. */
  lootOf(home: number): number {
    const h = this.enabled ? this.byHome.get(home) : undefined;
    return h ? C.loot[h.wealth] : 1;
  }

  /** В заначке хватит на rent: кошелёк можно потратить на еду домой. */
  covered(c: Character, rent: number): boolean {
    return this.enabled && !c.isPlayer && c.home >= 0 && cashIn(this.boxOf(c)) >= Math.max(1, rent);
  }

  /** Сколько отложено дома у c. */
  savings(c: Character): number {
    return this.enabled && c.home >= 0 ? cashIn(this.boxOf(c)) : 0;
  }

  /** Достать из заначки, чтобы в кармане стало need токенов (квартплата). */
  draw(c: Character, need: number): void {
    const o = this.enabled && !c.isPlayer && c.home >= 0 ? this.boxOf(c) : null;
    const n = Math.min(cashIn(o), Math.ceil(need - c.money));
    if (!o || n <= 0 || !o.store!.remove('cash', n)) return;
    c.money += n;
    this.stats.spent += n;
  }

  /** Пора ли готовить: котёл пуст, кто-то дома голоден и есть из чего (дома или с собой). */
  canCook(c: Character): boolean {
    const h = this.byHome.get(c.home);
    return !!h && !h.pot && this.members(h.home).some((o) => o.hunger < C.pantry.eatBelow) && (!!this.ingredient(c, h) || c.inventory.slots.some((s) => foodOf(s.id) >= 15));
  }

  private ingredient(_c: Character, h: Household): { box: Furnish; id: ItemId } | null {
    for (const box of this.pantry(h)) for (const s of box.store!.slots) if (foodOf(s.id) >= 15) return { box, id: s.id };
    return null;
  }

  /** Сварил: из одной вещи — несколько тарелок, себе и домашним. */
  cook(c: Character): boolean {
    const h = this.byHome.get(c.home);
    if (!h) return false;
    const at = this.ingredient(c, h);
    const id = at?.id ?? c.inventory.slots.find((s) => foodOf(s.id) >= 15)?.id;
    if (!id || !(at ? at.box.store! : c.inventory).remove(id, 1)) return false;
    const P = C.pantry;
    // С холодильником остаётся на лишнюю тарелку: та же сытость каждой, а тарелок больше.
    const base = Math.min(P.servings, Math.max(1, this.members(c.home).length));
    const n = base + (this.chilled(c.home) && this.members(c.home).length > base ? 1 : 0);
    h.pot = { servings: (h.pot?.servings ?? 0) + n, food: (foodOf(id) * P.hot) / base };
    this.stats.cooked++;
    return true;
  }

  /** Ждёт ли c тарелка из общего котла. */
  served(c: Character): boolean {
    return (this.byHome.get(c.home)?.pot?.servings ?? 0) > 0 && c.hunger < C.pantry.eatBelow;
  }

  /** Поел из котла. */
  eat(c: Character): boolean {
    const h = this.byHome.get(c.home);
    if (!h?.pot || c.hunger >= C.pantry.eatBelow) return false;
    c.hunger = Math.min(ECONOMY.hunger.max, c.hunger + h.pot.food);
    if (--h.pot.servings <= 0) h.pot = null;
    this.stats.meals++;
    return true;
  }

  /** Час семейного ужина. */
  get supperTime(): boolean {
    const h = this.enabled && this.ctx.routine.enabled ? this.ctx.routine.hour() : -1;
    return h >= C.supper.from && h < C.supper.to;
  }

  /** Ужинает ли сейчас семья c (он дома и не один). */
  supping(c: Character): boolean {
    return this.supperTime && c.family >= 0 && this.members(c.home).some((o) => o !== c && o.family === c.family && this.ctx.housing.inside(this.ctx.housing.dwellings[c.home], o));
  }

  /** Семейный стол жилища: у которого больше стульев. */
  table(home: number): Furnish | null {
    const F = this.ctx.furnishings;
    let best: Furnish | null = null;
    let most = 0;
    for (const o of F.itemsOf(home)) {
      const n = o.def.use === 'eat' ? F.chairsAt(o).length : 0;
      if (n > most) [best, most] = [o, n];
    }
    return best;
  }

  /** Звать ли c на семейный ужин: до какого времени сидеть дома, 0 — нет (раз в вечер). */
  supperCall(c: Character): number {
    if (!this.supperTime || c.family < 0 || c.home < 0 || c.isPlayer || this.ctx.war.code === 'red' || (c.faction === 'cwu' && this.ctx.routine.onShift(c))) return 0;
    const now = this.ctx.law.now;
    if (now - (this.suppedOn.get(c.pid) ?? -Infinity) < LIGHTING.dayLength / 2) return 0;
    const d = this.ctx.housing.dwellings[c.home];
    if (Math.hypot(d.at.x - c.x, d.at.y - c.y) > C.supper.seek || !this.members(c.home).some((o) => o !== c && o.family === c.family)) return 0;
    this.suppedOn.set(c.pid, now);
    this.stats.suppers++;
    return now + (C.supper.to - this.ctx.routine.hour()) * HOUR;
  }

  // ——— Замки ———

  /** Во сколько раз дольше вскрывать и выбивать замок (по самому богатому жильцу за дверью). */
  grade(lock: number): { pick: number; kick: number } {
    const g = { pick: 1, kick: 1 };
    const L = this.ctx.locks.list[lock];
    if (!this.enabled || !L || L.kind === 'shop') return g;
    let top: Household | null = null;
    for (const k of L.homes) {
      const h = this.byHome.get(k);
      if (h && (!top || C.lock[h.wealth].pick * (h.better ? C.better : 1) > C.lock[top.wealth].pick * (top.better ? C.better : 1))) top = h;
    }
    if (!top) return g;
    const q = C.lock[top.wealth];
    const m = top.better ? C.better : 1;
    return { pick: q.pick * m, kick: q.kick * m };
  }

  /** Дверь на засове: ночью или после кражи, если дома кто-то есть (общая дверь подъезда — только на защёлке). */
  bolted(lock: number): boolean {
    const L = this.ctx.locks.list[lock];
    if (!this.enabled || !L || L.homes.length !== 1) return false;
    const h = this.byHome.get(L.homes[0]);
    if (!h) return false;
    const hour = this.ctx.routine.enabled ? this.ctx.routine.hour() : 12;
    const night = hour >= C.bolt[0] || hour < C.bolt[1];
    return (night || this.ctx.law.now < h.waryUntil) && this.someoneIn(h.home);
  }

  private someoneIn(home: number): boolean {
    const d = this.ctx.housing.dwellings[home];
    return this.members(home).some((c) => c.alive && this.ctx.housing.inside(d, c));
  }

  /** Табличка на двери: чьи квартиры за ней; пустая строка — никто не живёт. */
  plate(lock: number): string {
    const L = this.ctx.locks.list[lock];
    if (!this.enabled || !L || L.kind === 'shop') return '';
    const names = L.homes.map((k) => this.whose(k)).filter(Boolean);
    // Пустующий дом: снять или купить — в жилконторе.
    if (!names.length && this.ctx.homeMarket?.enabled && L.homes.some((k) => this.vacant(this.ctx.housing.dwellings[k]))) return 'свободно: жилконтора в штабе ТС';
    return names.length > 2 ? `${names.slice(0, 2).join(', ')} и другие` : names.join(', ');
  }

  /** Чьё жилище: «семья Зайцевых», «Новак, Петров». */
  whose(home: number): string {
    const m = this.members(home).filter((c) => !c.isPlayer && c.faction !== 'rebel');
    if (!m.length) return '';
    const fam = this.ctx.families.of(m[0]);
    return fam ? familyTitle(fam.surname) : m.map(surnameOf).join(', ');
  }

  // ——— Кражи ———

  /** Взломали дверь lock: пока чужой внутри, хозяева его гонят. Возвращает прохожего, который это видел (или null). */
  broken(c: Character, lock: number): Character | null {
    if (!this.enabled) return null;
    const homes = this.ctx.locks.list[lock]?.homes ?? [];
    const old = this.broke.get(c);
    this.broke.set(c, { homes: [...new Set([...(old?.homes ?? []), ...homes])], until: this.ctx.law.now + 240, cryAt: old?.cryAt ?? -Infinity });
    const P = C.passerby;
    let best: Character | null = null;
    let bd: number = P.r;
    for (const o of this.ctx.entities.near(c.x, c.y, P.r, near)) {
      if (o === c || !o.alive || o.isPlayer || o.asleep || o.downed || o.gang >= 0 || (o.faction !== 'citizen' && o.faction !== 'cwu') || o.profession === 'thief') continue;
      const d = Math.hypot(o.x - c.x, o.y - c.y);
      if (d < bd && lineOfSight(this.ctx.map, o.x, o.y, c.x, c.y)) [best, bd] = [o, d];
    }
    if (!best || !this.rng.chance(P.chance)) return null;
    best.say(this.rng.pick(C.lines.passerby), this.ctx.law.now, 2.5);
    return best;
  }

  /** Унесли из шкафа o: хозяева хватятся, когда к нему подойдут. */
  lost(o: Furnish, id: ItemId, qty: number): void {
    const h = this.enabled ? this.byHome.get(o.home) : undefined;
    if (!h) return;
    const sum = id === 'cash' ? qty : (ECONOMY.blackMarket.sell[id] ?? ITEMS[id].price ?? 1) * qty;
    this.stats.stolen += sum;
    if (!h.loss || h.loss.known) h.loss = { box: o, sum: 0, what: new Map(), known: false };
    h.loss.sum += sum;
    h.loss.what.set(id, (h.loss.what.get(id) ?? 0) + qty);
    if (h.loss.sum < C.loss.notice) return;
    h.robbedAt = this.ctx.law.now;
  }

  /** Игрок открыл свой шкаф: хватился пропажи, если в доме побывали воры. */
  notice(p: Character, o: Furnish): void {
    const h = this.enabled ? this.byHome.get(o.home) : undefined;
    if (h?.loss && !h.loss.known) this.discover(p, h);
  }

  /** Что пропало — словами. */
  static lossText(what: Iterable<readonly [ItemId, number]>): string {
    return [...what].map(([id, n]) => (id === 'cash' ? `${n} ток.` : `${ITEMS[id].name.toLowerCase()}${n > 1 ? ` ×${n}` : ''}`)).join(', ');
  }

  /** Хватились пропажи: горе, новый замок, засов, заявление ВС — патруль чаще заходит на эту улицу. */
  private discover(c: Character, h: Household): void {
    const { ctx } = this;
    const loss = h.loss!;
    loss.known = true;
    if (loss.sum < C.loss.notice) return;
    const now = ctx.law.now;
    this.stats.found++;
    h.better = true;
    h.waryUntil = now + C.wary;
    const what = Households.lossText(loss.what);
    ctx.hotGoods?.missed(h.home, c);
    if (c.isPlayer) {
      ctx.bus.emit('log', { text: HOT_GOODS.lines.playerRobbed.replace('{what}', what), kind: 'law', you: true });
      return;
    }
    c.say(this.rng.pick(C.lines.robbed), now, 3);
    for (const o of this.members(h.home)) {
      ctx.relations?.think(o, 'burgled');
      adjustLoyalty(o, -C.loss.loyalty, 'обокрали, а стража не уберегла', undefined);
    }
    const d = ctx.housing.dwellings[h.home];
    ctx.beats?.hot(d.at.x, d.at.y, 2);
    ctx.law.log(C.lines.theft.replace('{who}', this.whose(h.home) || c.name).replace('{where}', ctx.map.zoneAtWorld(d.at.x, d.at.y)?.name ?? 'квартал').replace('{what}', what), 'law');
  }

  /** Хозяева застали чужого у себя: кричат, стража рядом бежит на крик. */
  private intruders(now: number): void {
    const K = C.intruder;
    for (const [c, q] of this.broke) {
      if (!c.alive || now > q.until) {
        this.broke.delete(c);
        continue;
      }
      if (now - q.cryAt < K.every || c.law.phase !== 'none') continue;
      const home = q.homes.find((k) => this.ctx.housing.inside(this.ctx.housing.dwellings[k], c));
      if (home === undefined || home === c.home) continue;
      const who = this.members(home).find((o) => o !== c && !o.isPlayer && !o.asleep && !o.downed && o.law.phase === 'none' && Math.hypot(o.x - c.x, o.y - c.y) < K.r && lineOfSight(this.ctx.map, o.x, o.y, c.x, c.y));
      if (!who) continue;
      q.cryAt = now;
      this.stats.caught++;
      who.say(this.rng.pick(C.lines.intruder), now, 2.5);
      this.ctx.crime.cry(who, c, false);
    }
  }

  /** Гремел в чужом шкафу: спящий рядом хозяин может проснуться. true — проснулся. */
  noise(home: number): boolean {
    if (!this.enabled) return false;
    const d = this.ctx.housing.dwellings[home];
    const c = this.members(home).find((o) => o.asleep && !o.isPlayer && this.ctx.housing.inside(d, o));
    if (!c || !this.rng.chance(C.intruder.wake)) return false;
    this.ctx.furnishings.leave(c);
    c.asleep = false;
    return true;
  }

  /** Куда вору-NPC лезть: дом без хозяев, не на засове, подороже и поближе; null — сейчас некуда. */
  target(c: Character): number {
    const { ctx } = this;
    const B = C.burglar;
    const now = ctx.law.now;
    if (!this.enabled || !ctx.locks.enabled || now < this.nextRaid) return -1;
    let best = -1;
    let bestScore = 0;
    for (const h of this.byHome.values()) {
      if (h.home === c.home || now - (this.raided.get(h.home) ?? -Infinity) < B.again || now - h.robbedAt < B.again) continue;
      const d = ctx.housing.dwellings[h.home];
      const dist = Math.hypot(d.at.x - c.x, d.at.y - c.y);
      const m = this.members(h.home);
      if (dist > B.seek || !m.length || this.someoneIn(h.home) || !ctx.locks.keysOfHome(h.home).length) continue;
      // К игроку — только если у него есть что унести.
      if (m.every((o) => o.isPlayer) && !this.boxes(h.home).some((o) => o.kind !== 'safe' && VALUABLES.some((id) => o.store?.has(id)))) continue;
      const s = (B.weight[h.wealth] / (400 + dist)) * (1 + this.rng.next());
      if (s > bestScore) [best, bestScore] = [h.home, s];
    }
    if (best >= 0) {
      this.nextRaid = now + B.every;
      this.raided.set(best, now);
    }
    return best;
  }

  /** Где вор ищет: сперва там, где обычно прячут деньги и ценное. */
  searchList(home: number): Furnish[] {
    const order = ['wardrobe', 'dresser', 'trunk', 'desk', 'nightstand', 'sideboard'];
    const rank = (o: Furnish) => (order.includes(o.kind) ? order.indexOf(o.kind) : 9) + this.rng.next() * 3;
    // Несгораемый ящик вору за минуту не открыть.
    return this.boxes(home).filter((o) => o.kind !== 'safe' && this.ctx.furnishings.standOf(o)).map((o) => ({ o, r: rank(o) })).sort((a, b) => a.r - b.r).slice(0, C.burglar.boxes).map((q) => q.o);
  }

  /** Вор-NPC опустошает шкаф: деньги, ценности. Сколько это стоит. */
  steal(c: Character, o: Furnish): number {
    const store = this.ctx.furnishings.fill(o);
    let sum = 0;
    const n = store.count('cash');
    if (n > 0 && store.remove('cash', n)) {
      this.ctx.ledger.pay({ money: n }, c, n, 'burglary');
      this.lost(o, 'cash', n);
      sum += n;
    }
    for (const id of VALUABLES) {
      const k = Math.min(store.count(id), c.inventory.room(id));
      if (k <= 0 || !store.remove(id, k)) continue;
      c.inventory.add(id, k);
      this.lost(o, id, k);
      this.ctx.hotGoods?.taken(c, id, k, o.home);
      sum += (ECONOMY.blackMarket.sell[id] ?? 0) * k;
    }
    return sum;
  }

  /** На взломщика только что кричали хозяева. */
  spooked(c: Character): boolean {
    const q = this.broke.get(c);
    return !!q && this.ctx.law.now - q.cryAt < C.intruder.every;
  }

  /** Есть ли у c краденые ценности на продажу. */
  loaded(c: Character): boolean {
    return VALUABLES.some((id) => c.inventory.has(id));
  }

  /** Сдать ценности скупщику: деньги из его кассы, вещи уходят за стену. */
  sellLoot(c: Character): number {
    const f = this.ctx.fence;
    let got = 0;
    for (const id of VALUABLES) {
      while (c.inventory.has(id)) {
        const price = Math.round((ECONOMY.blackMarket.sell[id] ?? 0) * FENCE.buyBack);
        if (this.ctx.ledger.afford(f, price) < price) return got;
        c.inventory.remove(id, 1);
        this.ctx.hotGoods?.fenced(c, id);
        got += this.ctx.ledger.pay(f, c, price, 'fenceBuy');
      }
    }
    return got;
  }

  // ——— Жилконтора ———

  /** После сбора квартплаты: долги — заложить ценности, переехать подешевле, на улицу; бездомный с деньгами — снова койка. */
  office(): void {
    if (!this.enabled) return;
    const { ctx } = this;
    const { housing: H, needs, ledger } = ctx;
    this.census();
    for (const [home, h] of [...this.byHome]) {
      const list = this.members(home).filter((c) => !c.isPlayer && (c.faction === 'citizen' || c.faction === 'cwu'));
      if (!list.length || this.solo.has(home)) continue;
      const d = H.dwellings[home];
      const rent = this.rentOf(home);
      // Соседи по комнате отвечают каждый за себя, семья — вместе.
      const groups = list[0].family >= 0 ? [list] : list.map((c) => [c]);
      for (const g of groups) {
        const debt = () => g.reduce((n, c) => n + needs.debtOf(c), 0);
        if (debt() < (rent * g.length * C.office.evictDays) / list.length) continue;
        this.pawn(h, g[0]);
        for (const c of g) needs.repay(c);
        if (debt() < (rent * g.length * C.office.evictDays) / list.length) continue;
        // Своё жильё сперва выкупает обратно казна — живут дальше как съёмщики.
        if (h.owned && ctx.homeMarket?.reclaim(h, g[0])) {
          for (const c of g) needs.repay(c);
          continue;
        }
        this.evict(g, d, NEEDS.rent.perDay[d.kind]);
      }
    }
    for (const c of ctx.entities.list) {
      if (c.isPlayer || !this.homeless(c) || c.money < C.office.deposit || c.profession === 'outcast' || c.profession === 'fugitive' || c.law.wanted) continue;
      const d = this.bed(null, false);
      if (!d) break;
      ledger.pay(c, ledger.treasury, C.office.deposit / 2, 'rent');
      H.settle([c], d);
      this.found(d, 'poor');
      this.stats.housed++;
      ctx.law.log(C.lines.housed.replace('{who}', c.name), 'world');
    }
    this.census();
    ctx.homeMarket?.daily();
  }

  /** Нужда: несут ценности скупщику (сколько он может заплатить). */
  private pawn(h: Household, c: Character): void {
    const f = this.ctx.fence;
    if (!f?.present) return;
    const mine = c.family >= 0 ? this.boxes(h.home) : [this.boxOf(c)].filter((o): o is Furnish => !!o);
    for (const o of mine) {
      for (const id of VALUABLES) {
        const price = Math.round((ECONOMY.blackMarket.sell[id] ?? 0) * C.office.pawn);
        while ((o.store?.has(id) ?? false) && this.ctx.ledger.afford(f, price) >= price) {
          o.store!.remove(id, 1);
          this.ctx.hotGoods?.pawned(id);
          this.ctx.ledger.pay(f, c, price, 'fenceBuy');
          this.stats.pawned++;
        }
      }
    }
  }

  /** Съезжают: туда, где дешевле, а одиночке дешевле общежития некуда — на улицу. Вещи и деньги — с собой. */
  private evict(g: Character[], from: Dwelling, rent: number): void {
    const { ctx } = this;
    const c = g[0];
    const family = c.family >= 0;
    const to = family ? this.choose(g.length, 'poor', from.at, rent) : from.kind === 'dorm' ? null : this.bed(null, false);
    if (!to) {
      const out = ctx.entities.list.filter((o) => this.homeless(o)).length;
      const all = ctx.entities.list.filter((o) => o.alive && o.faction === 'citizen').length;
      // Семью на улицу не выставляют — копится долг; и город не превращают в ночлежку.
      if (family || c.faction !== 'citizen' || out >= all * C.homeless.max) return;
    }
    const who = this.titleOf(c);
    if (!to) {
      const load = this.pack(g, from);
      // Мебель на улицу не вынести — сдают обратно на склад.
      ctx.homeMarket?.returnGoods(c, load.things);
      c.money += load.goods.get('cash') ?? 0;
      this.stats.evicted++;
      ctx.relations?.think(c, 'homeless');
      ctx.law.log(C.lines.street.replace('{who}', who), 'world');
      return;
    }
    this.relocate(g, from, to, 'poor');
    ctx.law.log(C.lines.evicted.replace('{who}', who).replace('{where}', C.kindName[to.kind]), 'world');
  }

  /** «Семья Зайцевых» или имя одиночки. */
  titleOf(c: Character): string {
    return c.family >= 0 ? familyTitle(this.ctx.families.of(c)?.surname ?? surnameOf(c)) : c.name;
  }

  /** Переезд семьи или одиночки со всем добром: деньги, ценности, купленная мебель; прежний долг списан. */
  relocate(g: Character[], from: Dwelling | null, to: Dwelling, wealth: Wealth): Household {
    return this.unpack(g, this.pack(g, from), to, wealth);
  }

  /** Игрока выселили на улицу: деньги и ценности — с собой, мебель — на склад. */
  expel(c: Character, from: Dwelling): void {
    const load = this.pack([c], from);
    this.ctx.homeMarket?.returnGoods(c, load.things);
    for (const [id, n] of load.goods) {
      if (id === 'cash') c.money += n;
      else c.inventory.add(id, n);
    }
  }

  /** Вернуть c в его прежнее жилище d (загрузка сохранения): кто там живёт — переезжает, прежняя комната c свободна. */
  makeRoom(c: Character, d: Dwelling): void {
    this.census();
    for (let k = 0; k < 6; k++) {
      const m = this.members(d.id).filter((o) => o !== c);
      if (!m.length) break;
      const g = m[0].family >= 0 ? m.filter((o) => o.family === m[0].family) : [m[0]];
      const wealth = this.byHome.get(d.id)?.wealth ?? 'common';
      const to = (g.length === 1 ? this.bed(null, false) : null) ?? this.choose(g.length, wealth, d.at);
      if (!to) break;
      this.relocate(g, d, to, wealth);
    }
    this.vacate(c);
    if (c.home >= 0) this.ctx.housing.evict(c);
    this.ctx.housing.settle([c], d);
    this.census();
  }

  /** Обмен: две семьи меняются жильём; право собственности едет с хозяевами. */
  swap(a: Character[], b: Character[]): void {
    const { housing: H } = this.ctx;
    const [da, db] = [H.of(a[0])!, H.of(b[0])!];
    const [ha, hb] = [this.byHome.get(da.id)!, this.byHome.get(db.id)!];
    const [la, lb] = [this.pack(a, da), this.pack(b, db)];
    this.unpack(a, la, db, ha.wealth).owned = ha.owned && db.kind !== 'dorm';
    this.unpack(b, lb, da, hb.wealth).owned = hb.owned && da.kind !== 'dorm';
  }

  /** Сложить добро и съехать: у семьи — всё жилище, у соседа по комнате — своя тумбочка; игрок увозит всё, что трогал. */
  private pack(g: Character[], from: Dwelling | null): Load {
    const { ctx } = this;
    const F = ctx.furnishings;
    const c = g[0];
    const load: Load = { goods: new Map(), things: [] };
    if (from) {
      const unit = unitOf(c);
      const alone = this.members(from.id).every((o) => g.includes(o));
      const mine = c.family >= 0 || c.isPlayer ? this.boxes(from.id) : [this.boxOf(c)].filter((o): o is Furnish => !!o);
      const put = (id: ItemId, n: number) => load.goods.set(id, (load.goods.get(id) ?? 0) + n);
      for (const o of mine) {
        for (const s of [...(o.store?.slots ?? [])]) {
          if (s.id !== 'cash' && !VALUABLES.includes(s.id) && !(c.isPlayer && o.touched)) continue;
          const n = s.qty;
          if (o.store!.remove(s.id, n)) put(s.id, n);
        }
      }
      for (const o of [...F.itemsOf(from.id)]) {
        if (!o.good || o.owner !== unit) continue;
        load.things.push({ good: o.good, worn: o.worn, broken: o.broken, store: (o.store?.slots ?? []).map((s) => ({ id: s.id, qty: s.qty })) });
        F.remove(o);
      }
      if (alone) {
        this.byHome.delete(from.id);
        this.solo.delete(from.id);
        ctx.homeCare?.forget(from.id);
      }
    }
    for (const o of g) {
      if (o.home >= 0) ctx.housing.evict(o);
      this.own.delete(o.pid);
      ctx.needs.forgive(o);
    }
    this.census();
    return load;
  }

  private unpack(g: Character[], load: Load, to: Dwelling, wealth: Wealth): Household {
    const { ctx } = this;
    const c = g[0];
    ctx.housing.settle(g, to);
    const h = this.found(to, wealth);
    if (c.isPlayer) this.solo.add(to.id);
    this.census();
    const fam = ctx.families.of(c);
    if (fam) this.addressOf(fam, to);
    const boxes = this.boxes(to.id);
    for (const [id, n] of load.goods) {
      let left = n;
      for (let k = 0; k < 6 && left > 0; k++) {
        const o = id === 'cash' ? this.boxOf(c) : this.boxFor(id, boxes);
        const got = o?.store!.add(id, left) ?? 0;
        if (o && c.isPlayer) o.touched = true;
        left -= got;
        if (!got) break;
      }
      // Не влезло: деньги — в карман, остальное — с собой в рюкзак.
      if (left > 0 && id === 'cash') c.money += left;
      else if (left > 0) c.inventory.add(id, left);
    }
    if (c.family < 0) this.boxOf(c);
    else h.stash ??= this.boxFor('cash', boxes);
    ctx.homeMarket?.carry(c, load.things);
    this.stats.moved++;
    return h;
  }

  /** Игрок сменил роль: его комната снова свободна, купленную мебель вывезли. */
  vacate(c: Character): void {
    if (c.home < 0 || !this.solo.has(c.home)) return;
    const F = this.ctx.furnishings;
    for (const o of [...F.itemsOf(c.home)]) if (o.good && o.owner === unitOf(c)) F.remove(o);
    this.solo.delete(c.home);
    this.byHome.delete(c.home);
    this.ctx.homeCare?.forget(c.home);
  }

  // ——— Шаг ———

  update(dt: number): void {
    if (!this.enabled || (this.acc += dt) < C.tick) return;
    this.acc = 0;
    const now = this.ctx.law.now;
    this.census();
    this.intruders(now);
    this.beg(now);
  }

  /** Подаяние: прохожий с деньгами рядом с бездомным, который сидит у огня или стоит у стены. */
  private beg(now: number): void {
    const B = C.homeless.beg;
    for (const c of this.ctx.entities.list) {
      if (!this.homeless(c) || c.asleep || c.downed || c.law.phase !== 'none' || now < (this.begAt.get(c.pid) ?? 0)) continue;
      // Игроку подают, только когда он присел и без оружия.
      if (c.isPlayer && (!c.crouch || c.weapon)) continue;
      this.begAt.set(c.pid, now + B.every);
      // Посреди драки не просят и не подают.
      if (Math.hypot(c.vx, c.vy) > 20 || this.ctx.brawls?.fighting(c)) continue;
      let giver: Character | null = null;
      for (const o of this.ctx.entities.near(c.x, c.y, B.r, near)) {
        if (o === c || !o.alive || o.isPlayer || o.asleep || o.money < B.rich || (o.faction !== 'citizen' && o.faction !== 'cwu') || o.gang >= 0 || this.ctx.brawls?.fighting(o)) continue;
        giver = o;
        break;
      }
      if (!giver) continue;
      if (this.rng.chance(c.isPlayer ? 0.6 : 0.3)) c.say(this.rng.pick(C.lines.beg), now, 2.5);
      const kind = this.ctx.relations?.persona(giver).kind ?? 0.5;
      if (!this.rng.chance(B.chance * kind * 2)) continue;
      const n = this.ctx.ledger.pay(giver, c, this.rng.int(B.alms[0], B.alms[1]), 'alms');
      this.stats.alms += n;
      this.begAt.set(c.pid, now + (c.isPlayer ? B.pausePlayer : B.pause));
      if (c.isPlayer) this.ctx.bus.emit('log', { text: HOMELESS_PLAYER.lines.alms.replace('{n}', String(n)), kind: 'world', you: true });
      giver.say(this.rng.pick(C.lines.alms), now, 2);
      c.say(this.rng.pick(C.lines.thanks), now + 0.1, 2.5);
    }
  }

  /** Строка для worldstats. */
  summary(): string {
    const D = this.ctx.housing.dwellings;
    const kinds = new Map<string, number>();
    let cash = 0;
    let food = 0;
    for (const h of this.byHome.values()) {
      const n = this.members(h.home).length;
      if (!n) continue;
      const k = `${D[h.home].kind}/${h.wealth}`;
      kinds.set(k, (kinds.get(k) ?? 0) + n);
      for (const o of this.boxes(h.home)) cash += cashIn(o);
      food += this.stockOf(h.home);
    }
    const out = this.ctx.entities.list.filter((c) => this.homeless(c)).length;
    return `${[...kinds].sort().map(([k, n]) => `${k} ${n}`).join(', ')}; бездомных ${out}; дома денег ${cash}, еды ${food}; ${JSON.stringify(this.stats)}`;
  }
}
