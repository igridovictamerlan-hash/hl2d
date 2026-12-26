import type { Character } from '../entities/Character';
import { ITEMS, type ItemId } from '../config/items';
import { ECONOMY } from '../config/economy';

import { goodsOf, type StreetShop } from '../systems/StreetShops';

export type ShopKind = 'cwu' | 'black' | 'street';

export interface ShopHandlers {
  /** Цена в магазине ТС для игрока (со скидкой лоялиста). */
  price(id: ItemId): number | undefined;
  buy(id: ItemId): string | null;
  buyBlack(k: number): string | null;
  /** Есть ли у барыги позиция чёрного рынка (стволы и гранаты — только принесённые). */
  blackInStock(k: number): boolean;
  sell(id: ItemId): string | null;
  /** Краденое на полке барыги: чьё и почём (systems/HotGoods); купить вещь n. */
  hot?(): { n: number; id: ItemId; price: number; whose: string; mine: boolean }[];
  buyHot?(n: number): string | null;
  /** Чья лавка проспекта: казённая точка ТС или частная (подпись и подсказка); null — без подписи. */
  owner?(street: StreetShop): { title: string; hint: string } | null;
}

/**
 * Прилавок (E): магазин ТС или чёрный рынок в канализации (покупка оружия и патронов,
 * скупка трофеев и рационов). Закрывается, если отойти.
 */
export class ShopPanel {
  private readonly el: HTMLElement;
  private readonly title: HTMLElement;
  private readonly list: HTMLElement;
  private readonly sellList: HTMLElement;
  private readonly money: HTMLElement;
  private readonly msg: HTMLElement;
  private sellSig = '';
  private hotSig = '';
  private readonly hotList: HTMLElement;
  kind: ShopKind = 'cwu';
  /** Лавка или ларёк проспекта (kind = 'street'). */
  street: StreetShop | null = null;
  isOpen = false;

  constructor(parent: HTMLElement, private readonly h: ShopHandlers) {
    this.el = document.createElement('div');
    this.el.className = 'shop panel';
    this.el.hidden = true;
    this.el.innerHTML = `<div class="inv-head"><span data-title></span><button class="role-close" title="Закрыть">×</button></div>
      <div class="shop-money"></div><div class="inv-list shop-hot" data-hot hidden></div><div class="inv-list" data-buy></div><div class="inv-list shop-sell" data-sell></div><div class="shop-msg"></div>`;
    this.title = this.el.querySelector('[data-title]')!;
    this.list = this.el.querySelector('[data-buy]')!;
    this.sellList = this.el.querySelector('[data-sell]')!;
    this.hotList = this.el.querySelector('[data-hot]')!;
    this.money = this.el.querySelector('.shop-money')!;
    this.msg = this.el.querySelector('.shop-msg')!;
    parent.appendChild(this.el);
    this.el.querySelector('.role-close')!.addEventListener('click', () => this.close());
    this.el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!b) return;
      let err: string | null = null;
      let done = '';
      if (b.dataset.buy) {
        const id = b.dataset.buy as ItemId;
        err = this.h.buy(id);
        done = `Куплено: ${ITEMS[id].name}.`;
      } else if (b.dataset.black !== undefined) {
        const s = ECONOMY.blackMarket.stock[Number(b.dataset.black)];
        err = this.h.buyBlack(Number(b.dataset.black));
        done = `Куплено: ${ITEMS[s.id].name}${s.qty > 1 ? ` ×${s.qty}` : ''}.`;
      } else if (b.dataset.hotbuy) {
        const q = this.h.hot?.().find((o) => o.n === Number(b.dataset.hotbuy));
        err = this.h.buyHot?.(Number(b.dataset.hotbuy)) ?? null;
        done = q ? `Куплено: ${ITEMS[q.id].name}.` : '';
      } else if (b.dataset.sell) {
        const id = b.dataset.sell as ItemId;
        err = this.h.sell(id);
        done = `Продано: ${ITEMS[id].name}.`;
      } else return;
      this.msg.textContent = err ?? done;
      this.msg.classList.toggle('error', !!err);
      this.sellSig = '';
      b.blur();
    });
  }

  open(kind: ShopKind = 'cwu', street: StreetShop | null = null): void {
    this.kind = kind;
    this.street = street;
    this.isOpen = true;
    this.el.hidden = false;
    this.msg.textContent = '';
    this.sellSig = this.hotSig = '';
    this.hotList.hidden = true;
    this.el.classList.toggle('black', kind === 'black');
    if (kind === 'cwu' || kind === 'street') {
      const owner = kind === 'street' && street ? this.h.owner?.(street) ?? null : null;
      this.title.textContent = kind === 'street' && street ? `${street.name.toUpperCase()}${owner ? ` · ${owner.title}` : ''}` : 'МАГАЗИН ТС';
      this.title.title = owner?.hint ?? '';
      // Лавка проспекта — что лежит на полках (в ателье — только то, что висит сейчас: вещей много).
      const atelier = !!street && street.stock.some((id) => ITEMS[id].gear?.cloth);
      const ids = kind === 'street' && street ? street.stock.filter((id) => !atelier || (street.shelf.get(id) ?? 0) > 0) : ECONOMY.shop.stock;
      this.list.innerHTML = ids
        .map((id) => {
          const d = ITEMS[id];
          const price = this.h.price(id) ?? d.price;
          // Зачёркнутая цена — только если дешевле обычной (скидка); дороже — просто цена лавки.
          const sale = price !== undefined && d.price !== undefined && price < d.price ? ` <s>${d.price}</s>` : '';
          const left = kind === 'street' && street ? ` · на полке ${street.shelf.get(id) ?? 0}` : '';
          return `<div class="inv-row"><div><b>${d.name}</b><div class="inv-desc">${d.desc}${left}</div></div><button data-buy="${id}">${price}${sale} ток.</button></div>`;
        })
        .join('') || '<div class="inv-desc">Полки пусты — ждут привоза со склада ТС.</div>';
    } else {
      this.title.title = '';
      this.title.textContent = 'БАРЫГА · ЧЁРНЫЙ РЫНОК';
      this.list.innerHTML = ECONOMY.blackMarket.stock
        .map((s, k) => {
          const d = ITEMS[s.id];
          const has = this.h.blackInStock(k);
          return `<div class="inv-row"><div><b>${d.name}${s.qty > 1 ? ` ×${s.qty}` : ''}</b><div class="inv-desc">${has ? d.desc : 'Нет в наличии — принесут, будет.'}</div></div><button data-black="${k}"${has ? '' : ' disabled'}>${s.price} ток.</button></div>`;
        })
        .join('');
    }
  }

  close(): void {
    this.isOpen = false;
    this.el.hidden = true;
  }

  update(p: Character, counter: { x: number; y: number } | null): void {
    if (!this.isOpen) return;
    const s = this.kind === 'street' ? this.street : null;
    this.money.textContent = s && s.stock.length ? `Токены: ${p.money} · на полках ${goodsOf(s)}/${s.cap}` : `Токены: ${p.money}`;
    if (!counter || Math.hypot(counter.x - p.x, counter.y - p.y) > 80) {
      this.close();
      return;
    }
    // Скупка — только на чёрном рынке: что из инвентаря берут и почём.
    if (this.kind !== 'black') {
      this.sellList.hidden = true;
      return;
    }
    this.hotGoods();
    const sellable = p.inventory.slots.filter((s) => ECONOMY.blackMarket.sell[s.id] !== undefined);
    const sig = sellable.map((s) => `${s.id}:${s.qty}`).join(',');
    if (sig === this.sellSig) return;
    this.sellSig = sig;
    this.sellList.hidden = sellable.length === 0;
    this.sellList.innerHTML =
      '<div class="inv-sub">СКУПКА</div>' +
      sellable
        .map((s) => `<div class="inv-row"><div><b>${ITEMS[s.id].name}</b>${s.qty > 1 ? ` ×${s.qty}` : ''}</div><button data-sell="${s.id}">+${ECONOMY.blackMarket.sell[s.id]} ток.</button></div>`)
        .join('');
  }

  /** Краденое: своё — первым. */
  private hotGoods(): void {
    const list = this.h.hot?.() ?? [];
    const sig = list.map((q) => `${q.n}${q.mine}`).join();
    if (sig === this.hotSig) return;
    this.hotSig = sig;
    this.hotList.hidden = !list.length;
    this.hotList.innerHTML =
      '<div class="inv-sub">КРАДЕНОЕ</div>' +
      [...list]
        .sort((a, b) => Number(b.mine) - Number(a.mine))
        .map((q) => `<div class="inv-row${q.mine ? ' active' : ''}"><div><b>${ITEMS[q.id].name}</b><div class="inv-desc">${q.whose}</div></div><button data-hotbuy="${q.n}">${q.price} ток.</button></div>`)
        .join('');
  }
}
