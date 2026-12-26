/** Описание — docs/households.md («Окно жилконторы»). */
import type { Character } from '../entities/Character';
import type { DeskAct, DeskTab } from '../systems/HomeDesk';
import type { HomeMarket } from '../systems/HomeMarket';
import { HOME_MARKET } from '../config/homeMarket';

const button = (a: DeskAct, k = -1): string => `<button data-act="${a.act}"${a.off ? ' disabled' : ''}>${k >= 0 ? `${k + 1}. ` : ''}${a.label}</button>`;

/**
 * Окно жилконторы в штабе ТС: своё жильё, свободное, обмен, мебель. Что показать и что выходит — решает systems/HomeDesk, панель
 * только рисует (вид — как у стойки нарядов, HqPanel). Главные кнопки — и клавишами 1–3. Отошёл от окна — закрывается.
 */
export class HomePanel {
  private readonly el: HTMLElement;
  private readonly body: HTMLElement;
  private readonly msg: HTMLElement;
  private sig = '';
  private tab: DeskTab = 'mine';
  private player: Character | null = null;
  private market: HomeMarket | null = null;
  isOpen = false;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'shop tavern home-desk panel';
    this.el.hidden = true;
    this.el.innerHTML = `<div class="inv-head"><span>${HOME_MARKET.desk.title}</span><button class="role-close" title="Закрыть">×</button></div><div data-body></div><div class="shop-msg"></div>`;
    this.body = this.el.querySelector('[data-body]')!;
    this.msg = this.el.querySelector('.shop-msg')!;
    parent.appendChild(this.el);
    this.el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!b) return;
      b.blur();
      if (b.classList.contains('role-close')) return this.close();
      if (b.dataset.tab) {
        this.tab = b.dataset.tab as DeskTab;
        this.note('');
        this.sig = '';
        this.body.scrollTop = 0;
        if (this.player) this.update(this.player);
      } else if (b.dataset.act) this.act(b.dataset.act);
    });
  }

  open(market: HomeMarket, player: Character): void {
    this.market = market;
    this.player = player;
    this.tab = 'mine';
    this.sig = '';
    this.note('');
    this.isOpen = true;
    this.el.hidden = false;
    this.update(player);
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.el.hidden = true;
  }

  /** Клавиши 1–3: главные кнопки вкладки. */
  key(n: 1 | 2 | 3): void {
    const b = this.el.querySelectorAll<HTMLButtonElement>('.tv-acts button[data-act]')[n - 1];
    if (b && !b.disabled) this.act(b.dataset.act!);
  }

  private note(text: string, error = false): void {
    this.msg.textContent = text;
    this.msg.classList.toggle('error', error);
  }

  private act(a: string): void {
    const { market, player: p } = this;
    if (!market || !p) return;
    const r = market.desk.act(p, a);
    this.note(r.err ?? r.note ?? '', !!r.err);
    this.sig = '';
    this.update(p);
  }

  /** Каждый тик: перерисовать, если что-то изменилось; отошёл или окно закрылось — закрыть. */
  update(p: Character): void {
    const { market } = this;
    if (!this.isOpen || !market) return;
    const at = market.spot;
    if (!p.alive || p !== this.player || !at || Math.hypot(at.x - p.x, at.y - p.y) > HOME_MARKET.office.reach * 1.5 || market.desk.refusal(p)) return this.close();
    const v = market.desk.view(p, this.tab);
    const sig = JSON.stringify(v);
    if (sig === this.sig) return;
    this.sig = sig;
    const tabs = v.tabs.map((t) => `<button data-tab="${t.id}"${t.id === this.tab ? ' class="on"' : ''}>${t.label}</button>`).join('');
    const rows = v.rows.map((r) => `<div class="inv-row${r.active ? ' active' : ''}"><div><b>${r.name}</b><div class="inv-desc">${r.desc}</div></div><div class="home-acts">${r.acts.map((a) => button(a)).join('')}</div></div>`).join('');
    this.body.innerHTML =
      `<div class="shop-money">${v.head}</div><div class="home-tabs">${tabs}</div><div class="inv-desc">${v.text}</div>` +
      (rows ? `<div class="inv-list">${rows}</div>` : '') +
      (v.acts.length ? `<div class="tv-acts">${v.acts.map(button).join('')}</div>` : '');
  }
}
