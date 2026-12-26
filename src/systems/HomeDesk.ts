/** Описание — docs/households.md («Окно жилконторы»). */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Dwelling } from './Housing';
import type { HomeMarket } from './HomeMarket';
import { unitOf } from './Households';
import { HOME_GOODS, HOME_MARKET as C, HOMELESS_PLAYER, type HomeGood } from '../config/homeMarket';
import { HOUSEHOLDS } from '../config/households';

export type DeskTab = 'mine' | 'free' | 'swap' | 'goods';
export interface DeskAct {
  act: string;
  label: string;
  off?: boolean;
}
/** Что показать в панели (ui/HomePanel). */
export interface DeskView {
  head: string;
  text: string;
  tabs: { id: DeskTab; label: string }[];
  rows: { name: string; desc: string; acts: DeskAct[]; active?: boolean }[];
  acts: DeskAct[];
}
export interface DeskReply {
  note?: string;
  err?: string;
}

const D = C.desk;
const fill = (s: string, v: Record<string, string | number>): string => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
const cap = (s: string): string => s[0].toUpperCase() + s.slice(1);

/** Разговор игрока у окна жилконторы: своё жильё, свободное, обмен, мебель. Что можно — решает HomeMarket, здесь — слова и кнопки. */
export class HomeDesk {
  /** Предложения обмена и свободное жильё считаются не каждый тик панели. */
  private cache: { at: number; free: Dwelling[]; swaps: ReturnType<HomeMarket['swapsFor']> } | null = null;

  constructor(
    private readonly ctx: AiContext,
    private readonly market: HomeMarket,
  ) {}

  /** Почему окно не работает с p; null — работает. */
  refusal(p: Character): string | null {
    if (p.faction !== 'citizen' && p.faction !== 'cwu') return D.alien;
    if (p.gang >= 0) return D.gang;
    if (!this.market.open) return fill(D.closed, { from: C.office.hours[0], to: C.office.hours[1] });
    if (p.law.wanted || !p.passport) return HOMELESS_PLAYER.lines.noPapers;
    return null;
  }

  private lists(p: Character): NonNullable<HomeDesk['cache']> {
    const now = this.ctx.law.now;
    if (this.cache && now - this.cache.at < D.refresh && now >= this.cache.at) return this.cache;
    const H = this.ctx.households;
    const all = this.ctx.housing.dwellings.filter((d) => d.id !== p.home && H.vacant(d) && d.kind !== 'dorm').sort((a, b) => this.market.priceOf(a) - this.market.priceOf(b));
    // Вразброс по цене — от лачуги до особняка, а не шесть одинаковых.
    const free: Dwelling[] = [];
    const step = Math.max(1, (all.length - 1) / (C.offers - 1));
    for (let k = 0; Math.round(k * step) < all.length && k < C.offers; k++) free.push(all[Math.round(k * step)]);
    return (this.cache = { at: now, free, swaps: this.market.swapsFor(p) });
  }

  view(p: Character, tab: DeskTab): DeskView {
    const { ctx, market } = this;
    const H = ctx.households;
    const d = ctx.housing.of(p);
    const h = H.of(p.home);
    const money = p.money;
    const tabs = (Object.keys(D.tabs) as DeskTab[]).map((id) => ({ id, label: D.tabs[id] }));
    const out: DeskView = { head: fill(D.head, { n: money }), text: '', tabs, rows: [], acts: [] };
    const beds = (q: Dwelling) => fill(D.beds, { n: Number.isFinite(q.places) ? q.places : 1 });
    if (tab === 'mine') {
      if (!d || !h) {
        out.text = D.homeless;
        out.acts.push({ act: 'bed', label: fill(D.bed, { n: HOUSEHOLDS.office.deposit }), off: money < HOUSEHOLDS.office.deposit });
        return out;
      }
      const care = ctx.homeCare.report(d.id);
      const debt = ctx.needs.debtOf(p);
      const price = market.priceOf(d);
      out.text = [
        `${d.kind === 'dorm' ? D.room : C.kindName[d.kind]} ${market.where(d)}, ${beds(d)}.`,
        fill(h.owned ? D.owned : D.rented, { n: H.rentOf(d.id) }) + (debt ? fill(D.debt, { n: debt }) : ''),
        fill(D.comfort, { n: care.comfort, state: care.text }),
      ].join(' ');
      if (h.owned) out.acts.push({ act: 'resell', label: fill(D.resell, { n: Math.round(price * C.resale) }) });
      else if (price) out.acts.push({ act: 'own', label: fill(D.buyOwn, { n: price }), off: money < price });
      if (!h.better) out.acts.push({ act: 'lock', label: fill(D.lock, { n: C.lock }), off: money < C.lock });
      if (d.kind !== 'dorm') out.acts.push({ act: 'bed', label: fill(D.toDorm, { n: HOUSEHOLDS.office.deposit }), off: money < HOUSEHOLDS.office.deposit });
      for (const o of ctx.furnishings.itemsOf(d.id)) {
        if (!o.good || o.owner !== unitOf(p)) continue;
        const G = HOME_GOODS[o.good];
        out.rows.push({ name: G.name, desc: `${cap(G.gives)}. ${fill(D.worn, { n: Math.round((1 - o.worn) * 100) })}${o.broken ? D.broken : ''}`, acts: [{ act: `sell:${o.id}`, label: fill(D.sell, { n: market.sellPrice(o) }) }] });
      }
      for (const g of market.coming(p)) out.rows.push({ name: HOME_GOODS[g].name, desc: D.coming, acts: [] });
      return out;
    }
    if (tab === 'free') {
      const { free } = this.lists(p);
      out.text = free.length ? D.free : D.noFree;
      for (const q of free) {
        if (!H.vacant(q)) continue;
        const dep = market.depositOf(q);
        const price = market.priceOf(q);
        out.rows.push({
          name: C.kindName[q.kind],
          desc: `${cap(market.where(q))}, ${beds(q)}. ${fill(D.rent, { n: ctx.needs.fullRent(q.id) })}`,
          acts: [{ act: `rent:${q.id}`, label: fill(D.toRent, { n: dep }), off: money < dep }, { act: `buy:${q.id}`, label: fill(D.toBuy, { n: price }), off: money < price }],
        });
      }
      return out;
    }
    if (tab === 'swap') {
      const { swaps } = this.lists(p);
      out.text = !d ? D.homeless : swaps.length ? D.swap : D.noSwap;
      for (const q of swaps) out.rows.push({ name: cap(q.who), desc: `${C.kindName[q.home.kind]}, ${market.where(q.home)}, ${beds(q.home)}${H.of(q.home.id)?.owned ? D.theirs : ''}.`, acts: [{ act: `swap:${q.home.id}`, label: fill(D.toSwap, { n: q.pay }), off: money < q.pay }] });
      return out;
    }
    out.text = d ? D.goods : D.homeless;
    for (const id of d ? (Object.keys(HOME_GOODS) as HomeGood[]) : []) {
      const G = HOME_GOODS[id];
      const have = id !== 'bed' && market.has(d!.id, id);
      out.rows.push({ name: G.name, desc: `${cap(G.gives)}.${have ? ` ${D.have}` : ''}`, active: have, acts: [{ act: `order:${id}`, label: fill(D.price, { n: G.price }), off: money < G.price }] });
    }
    return out;
  }

  /** Кнопка панели. */
  act(p: Character, a: string): DeskReply {
    const no = this.refusal(p);
    if (no) return { err: no };
    this.cache = null;
    const { ctx, market } = this;
    const H = ctx.households;
    const [what, arg] = a.split(':');
    const d = ctx.housing.of(p);
    const to = ctx.housing.dwellings[Number(arg)];
    const moved = { note: D.moved };
    switch (what) {
      case 'own': return market.buyOwn(p) ? { note: D.nowOwn } : { err: D.poor };
      case 'resell': {
        const n = market.resell(p);
        return n > 0 ? { note: fill(D.resold, { n }) } : { err: D.dry };
      }
      case 'lock': {
        const h = H.of(p.home);
        if (!h || ctx.ledger.afford(p, C.lock) < C.lock) return { err: D.poor };
        ctx.ledger.pay(p, ctx.ledger.cwu, C.lock, 'goods');
        h.better = true;
        return { note: D.locked };
      }
      case 'bed': {
        const room = H.bed(null, true);
        if (!room) return { err: D.noBeds };
        return market.move([p], room, false) ? moved : { err: D.poor };
      }
      case 'rent':
      case 'buy': {
        if (!to || !H.vacant(to)) return { err: D.gone };
        return market.move([p], to, what === 'buy') ? moved : { err: D.poor };
      }
      case 'swap': {
        const q = d && market.swapsFor(p).find((s) => s.home === to);
        if (!q) return { err: D.gone };
        return market.swap([p], H.members(to.id).slice(), q.pay) ? moved : { err: D.poor };
      }
      case 'order': {
        const good = arg as HomeGood;
        const G = HOME_GOODS[good];
        if (!d || !G) return { err: D.homeless };
        if (!ctx.furnishings.spotFor(d.id, G.kind, G.rooms)) return { err: D.noRoom };
        return market.order(p, good) ? { note: fill(D.ordered, { good: G.name }) } : { err: D.poor };
      }
      case 'sell': {
        const o = ctx.furnishings.items[Number(arg)];
        if (!o?.good || o.gone || o.owner !== unitOf(p)) return { err: D.gone };
        return { note: fill(D.sold, { good: HOME_GOODS[o.good].name, n: market.sell(p, o) }) };
      }
      default: return {};
    }
  }
}
