/** Описание — docs/tavern.md («Дела», «Наёмники»). */
import type { Character } from '../entities/Character';
import type { JobPanelKind, TavernJobs } from '../systems/TavernJobs';
import type { HandOrder, HiredHands } from '../systems/HiredHands';
import { BAR_JOBS, HANDS } from '../config/tavernJobs';
import { ITEMS, type ItemId } from '../config/items';

const TITLES: Record<JobPanelKind, string> = { job: 'ДЕЛО', hire: 'НАЁМНИК', hands: 'ВАШИ ЛЮДИ', buyer: 'СКУПЩИК', debtor: 'ДОЛЖНИК', split: 'ДЕЛЁЖ' };
const clock = (s: number): string => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const row = (name: string, desc: string, acts: string): string => `<div class="inv-row"><div><b>${name}</b><div class="inv-desc">${desc}</div></div>${acts}</div>`;

/**
 * Панель дел и наёмников: предложение заказчика, наём, приказы своим (U), скупщик, должник, делёж добычи. Вид — как у панели
 * бара (TavernPanel); главные ответы — и клавишами 1–3. Отошёл от собеседника — закрывается.
 */
export class JobPanel {
  private readonly el: HTMLElement;
  private readonly title: HTMLElement;
  private readonly body: HTMLElement;
  private readonly msg: HTMLElement;
  private kind: JobPanelKind = 'job';
  private sig = '';
  private player: Character | null = null;
  private jobs: TavernJobs | null = null;
  private hands: HiredHands | null = null;
  isOpen = false;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'shop tavern panel';
    this.el.hidden = true;
    this.el.innerHTML = '<div class="inv-head"><span data-title></span><button class="role-close" title="Закрыть">×</button></div><div data-body></div><div class="shop-msg"></div>';
    this.title = this.el.querySelector('[data-title]')!;
    this.body = this.el.querySelector('[data-body]')!;
    this.msg = this.el.querySelector('.shop-msg')!;
    parent.appendChild(this.el);
    this.el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!b) return;
      b.blur();
      if (b.classList.contains('role-close')) return this.close();
      if (b.dataset.act) this.act(b.dataset.act);
    });
  }

  open(kind: JobPanelKind, jobs: TavernJobs, hands: HiredHands, player: Character): void {
    this.kind = kind;
    this.jobs = jobs;
    this.hands = hands;
    this.player = player;
    this.sig = '';
    this.note('');
    this.isOpen = true;
    this.el.hidden = false;
    this.title.textContent = TITLES[kind];
    this.update(player);
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.el.hidden = true;
  }

  /** Клавиши 1–3: главные ответы панели. */
  key(n: 1 | 2 | 3): void {
    const b = this.el.querySelectorAll<HTMLButtonElement>('.tv-acts button[data-act]')[n - 1] ?? null;
    if (b && !b.disabled) this.act(b.dataset.act!);
  }

  private note(text: string, error = false): void {
    this.msg.textContent = text;
    this.msg.classList.toggle('error', error);
  }

  private act(a: string): void {
    const J = this.jobs;
    const H = this.hands;
    const p = this.player;
    if (!J || !H || !p) return;
    const [what, arg] = a.split(':');
    let err: string | null = null;
    if (what === 'close') return this.close();
    if (what === 'take') {
      const o = J.jobOffer();
      err = o ? J.take(p, o) : null;
      if (!err) return this.close();
    } else if (what === 'refuse') {
      J.refuse();
      return this.close();
    } else if (what === 'hire') {
      const o = J.handOffer();
      err = o ? H.hire(p, o) : null;
      if (!err) return this.close();
    } else if (what === 'order') err = H.order(p, arg as HandOrder);
    else if (what === 'one') {
      const [order, id] = arg.split('.');
      const h = H.hands.find((q) => q.c.id === Number(id));
      if (h) err = H.order(p, order as HandOrder, h);
    } else if (what === 'sell') {
      err = J.sell(p, arg as ItemId);
      if (!err) this.note(`Продано: ${ITEMS[arg as ItemId].name}.`);
    } else if (what === 'press' || what === 'spare' || what === 'share' || what === 'keep') {
      J[what](p);
      return this.close();
    }
    if (err) this.note(err, true);
    this.sig = '';
    this.update(p);
  }

  /** Каждый тик: перерисовать, если что-то изменилось; разговор кончен — закрыть. */
  update(p: Character): void {
    const J = this.jobs;
    const H = this.hands;
    if (!this.isOpen || !J || !H) return;
    if (!p.alive || p !== this.player) return this.close();
    const away = (c: Character | null): boolean => !c || !c.fit || Math.hypot(c.x - p.x, c.y - p.y) > BAR_JOBS.talk + 50;
    if (this.kind === 'job') {
      const o = J.jobOffer();
      if (!o || away(o.by)) return this.close();
      this.set(`${o.by.id}|${o.kind}`, () => `<div class="shop-money">${o.by.name} · ${BAR_JOBS.names[o.kind]}</div><div class="inv-desc">«${o.text}»</div><div class="tv-note good">${o.kind === 'heist' ? 'Ваша доля — около' : 'Плата —'} ${o.pay} ток.</div>${this.acts(['take', 'Берусь'], ['refuse', 'Не моё дело'])}`);
    } else if (this.kind === 'hire') {
      const o = J.handOffer();
      if (!o || away(o.c)) return this.close();
      this.set(`${o.c.id}|${p.money}`, () => `<div class="shop-money">Токены: ${p.money}</div>${row(o.c.name, `${o.kind === 'gun' ? `Стрелок, свой ствол: ${o.arm}` : 'Кулачник: за вас — в любую драку, но не под пули'}. ${this.hands!.braveOf(o.c) ? 'Стражи не боится.' : 'Со стражей не связывается.'}`, '')}<div class="inv-desc">Пойдёт за вами на ${Math.round(HANDS.time / 60)} мин., приказы — клавиша U.</div>${this.acts(['hire', `Нанять за ${o.price}`, p.money < o.price], ['close', 'Не сейчас'])}`);
    } else if (this.kind === 'hands') {
      if (!H.hands.length) return this.close();
      const now = J.clock;
      const own = H.hands.filter((h) => !h.job && !h.own);
      const cost = own.reduce((n, h) => n + H.extendPrice(h), 0);
      this.set(H.hands.map((h) => `${h.c.id}${h.order}${Math.ceil((h.until - now) / 5)}${h.c.downed}${Math.ceil(h.c.health / 10)}`).join() + p.money, () => {
        const rows = H.hands.map((h) => {
          const state = h.c.downed ? 'тяжёлое ранение' : h.order === 'wait' ? 'ждёт на месте' : 'идёт за вами';
          const time = h.job ? 'по делу' : h.own ? 'ваш человек' : `ещё ${clock(Math.max(0, Math.ceil(h.until - now)))}`;
          const acts = `<button data-act="one:${h.order === 'wait' ? 'follow' : 'wait'}.${h.c.id}">${h.order === 'wait' ? 'За мной' : 'Жди'}</button>${h.job ? '' : `<button data-act="one:dismiss.${h.c.id}">Отпустить</button>`}`;
          return row(h.c.name, `${h.kind === 'gun' ? 'стрелок' : 'кулачник'} · ${state} · ${time} · здоровье ${Math.round((h.c.health / h.c.maxHealth) * 100)}%`, acts);
        });
        return `<div class="inv-list">${rows.join('')}</div>${this.acts(['order:follow', 'Все за мной'], ['order:wait', 'Все ждать'], ...(own.length ? [['order:extend', `Продлить (${cost})`, p.money < cost] as const] : []))}`;
      });
    } else if (this.kind === 'buyer') {
      if (away(J.buyer)) return this.close();
      const all = new Map<ItemId, number>();
      for (const s of p.inventory.slots) all.set(s.id, (all.get(s.id) ?? 0) + s.qty);
      const list = [...all].filter(([id]) => J.priceOf(id) > 0);
      this.set(`${p.money}|${J.buyerMoney}|${list.join()}`, () => {
        const rows = list.map(([id, n]) => row(`${ITEMS[id].name}${n > 1 ? ` ×${n}` : ''}`, ITEMS[id].desc, `<button data-act="sell:${id}">${J.priceOf(id)} ток.</button>`));
        return `<div class="shop-money">Токены: ${p.money} · у скупщика ${J.buyerMoney}</div>${rows.length ? `<div class="inv-list">${rows.join('')}</div>` : '<div class="inv-desc">У вас нет ничего, что он взял бы.</div>'}`;
      });
    } else if (this.kind === 'debtor') {
      const a = J.active;
      if (a?.phase !== 'beg' || away(a.target)) return this.close();
      this.set(`${a.target!.id}`, () => `<div class="shop-money">${a.target!.name} · долг ${a.sum} ток.</div><div class="inv-desc">Стоит с поднятыми руками и просит отсрочки. Можно додавить — а можно простить: заказчику это не понравится, а должник запомнит.</div>${this.acts(['press', 'Гони всё'], ['spare', 'Ладно, живи'])}`);
    } else {
      const a = J.active;
      if (a?.phase !== 'split') return this.close();
      this.set(`${a.loot}`, () => `<div class="shop-money">Взяли ${a.loot} ток.${a.goods ? ` и ${a.goods} шт. товара` : ''}</div><div class="inv-desc">Договаривались пополам. Товар остаётся вам. Зажмёте — полезут драться, а за бандитом встанет вся банда.</div>${this.acts(['share', `Отдать ${J.shareOf(a)}`], ['keep', 'Всё моё'])}`);
    }
  }

  /** Кнопки-ответы с номерами (1–3). */
  private acts(...list: readonly (readonly [act: string, label: string, off?: boolean])[]): string {
    return `<div class="tv-acts">${list.map(([a, label, off], k) => `<button data-act="${a}"${off ? ' disabled' : ''}>${k + 1}. ${label}</button>`).join('')}</div>`;
  }

  private set(sig: string, html: () => string): void {
    if (sig === this.sig) return;
    this.sig = sig;
    this.body.innerHTML = html();
  }
}
