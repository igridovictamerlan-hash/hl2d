/** Описание — docs/tavern.md («Игрок в баре»). */
import type { Character } from '../entities/Character';
import type { Tavern } from '../systems/Tavern';
import { points, type Card } from '../systems/TavernPlayer';
import { TAVERN, type DrinkId } from '../config/tavern';

export type TavernPanelKind = 'bar' | 'arm' | 'cards';
const SUITS = ['♠', '♣', '♥', '♦'];

const cardHtml = (c: Card | null): string => (c ? `<span class="tv-card${c.suit > 1 ? ' red' : ''}">${c.rank}<i>${SUITS[c.suit]}</i></span>` : '<span class="tv-card back"></span>');

/**
 * Панель бара: меню у стойки (выпивка, закуска, угостить всех, сплетни), ставка на армрестлинг, партия в очко. Кнопки — и
 * мышью, и клавишами 1–3. Отошёл или началась драка — закрывается.
 */
export class TavernPanel {
  private readonly el: HTMLElement;
  private readonly title: HTMLElement;
  private readonly body: HTMLElement;
  private readonly msg: HTMLElement;
  private kind: TavernPanelKind = 'bar';
  private sig = '';
  private player: Character | null = null;
  private tavern: Tavern | null = null;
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

  open(kind: TavernPanelKind, tavern: Tavern, player: Character): void {
    this.kind = kind;
    this.tavern = tavern;
    this.player = player;
    this.sig = '';
    this.note('');
    if (kind === 'cards') {
      const err = tavern.player.openCards(player);
      if (err) {
        tavern.ctx.bus.emit('log', { text: err, kind: 'system' });
        return;
      }
    }
    this.isOpen = true;
    this.el.hidden = false;
    this.title.textContent = kind === 'bar' ? 'БАР «ПЕРЕКАТ»' : kind === 'arm' ? 'НА РУКАХ' : 'ОЧКО';
    this.update(player);
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.el.hidden = true;
    const t = this.tavern;
    if (this.kind === 'cards' && t?.player.cards && this.player) t.player.stand(this.player);
  }

  /** Клавиши 1–3: ответ в карты и на армрестлинг, первые три строки меню. */
  key(n: 1 | 2 | 3): void {
    const b = this.el.querySelectorAll<HTMLButtonElement>('button[data-act]')[n - 1];
    if (b?.dataset.act) this.act(b.dataset.act);
  }

  private note(text: string, error = false): void {
    this.msg.textContent = text;
    this.msg.classList.toggle('error', error);
  }

  private act(a: string): void {
    const t = this.tavern;
    const p = this.player;
    if (!t || !p) return;
    const [what, arg] = a.split(':');
    const P = t.player;
    let err: string | null = null;
    if (what === 'drink') {
      err = P.buy(p, arg as DrinkId);
      if (!err) this.note(p.drunk > 0.8 ? TAVERN.log.full : `${t.drink(arg as DrinkId).name}: пошло.`);
    } else if (what === 'treat') {
      err = P.treat(p);
      if (!err) this.note('Зал ревёт от восторга.');
    } else if (what === 'gossip') {
      err = P.gossip(p);
      if (!err) this.note('Бармен наклонился поближе…');
    } else if (what === 'work') this.note(t.ctx.jobs.askBarman());
    else if (what === 'arm') {
      err = P.startArm(p, Number(arg));
      if (!err) return this.close();
    } else if (what === 'bet') P.deal(p, Number(arg));
    else if (what === 'more') P.more(p);
    else if (what === 'enough') P.enough(p);
    else if (what === 'leave') return this.close();
    if (err) this.note(err, true);
    this.sig = '';
    this.update(p);
  }

  /** Каждый тик: перерисовать, если что-то изменилось; отошёл — закрыть. */
  update(p: Character): void {
    const t = this.tavern;
    if (!this.isOpen || !t) return;
    const P = t.player;
    const away = !t.inside(p, 14) || t.fight.active || !p.alive || !!P.blackout;
    if (away || (this.kind === 'cards' && !P.cards) || (this.kind === 'arm' && !!P.arm)) return this.close();
    if (this.kind === 'bar') this.bar(t, p);
    else if (this.kind === 'arm') this.arm(p);
    else this.cards(t, p);
  }

  private set(sig: string, html: () => string): void {
    if (sig === this.sig) return;
    this.sig = sig;
    this.body.innerHTML = html();
  }

  private bar(t: Tavern, p: Character): void {
    const n = t.player.treatPrice;
    const heat = p.drunk < 0.1 ? 'трезв' : p.drunk < 0.35 ? 'навеселе' : p.drunk < 0.65 ? 'пьян' : p.drunk < 0.85 ? 'в стельку' : 'на ногах не стоит';
    const c = t.counter!;
    const dx = Math.max(c.x - p.x, 0, p.x - c.x - c.w);
    const dy = Math.max(c.y - p.y, 0, p.y - c.y - c.h);
    if (Math.hypot(dx, dy) > TAVERN.player.reach + 24) return this.close();
    this.set(`${p.money}|${n}|${heat}`, () => {
      const rows = TAVERN.drinks.map((d) => `<div class="inv-row"><div><b>${d.name}</b><div class="inv-desc">${d.desc}</div></div><button data-act="drink:${d.id}"${p.money < d.price ? ' disabled' : ''}>${d.price} ток.</button></div>`);
      rows.push(`<div class="inv-row"><div><b>Всем за мой счёт!</b><div class="inv-desc">Пиво всему залу. Вас запомнят.</div></div><button data-act="treat"${!n || p.money < n ? ' disabled' : ''}>${n || '—'} ток.</button></div>`);
      rows.push(`<div class="inv-row"><div><b>Сплетни</b><div class="inv-desc">Угостить бармена — расскажет, что слышал.</div></div><button data-act="gossip"${p.money < 3 ? ' disabled' : ''}>3 ток.</button></div>`);
      rows.push('<div class="inv-row"><div><b>Кому нужны люди?</b><div class="inv-desc">Кто ищет охрану, кто зовёт на дело, кто сам наймётся.</div></div><button data-act="work">Спросить</button></div>');
      return `<div class="shop-money">Токены: ${p.money} · вы ${heat}</div><div class="inv-list">${rows.join('')}</div>`;
    });
  }

  private arm(p: Character): void {
    this.set(`${p.money}`, () => {
      const b = TAVERN.player.arm.stakes.map((n, k) => `<button data-act="arm:${n}"${p.money < n ? ' disabled' : ''}>${k + 1}. Ставка ${n}</button>`);
      return `<div class="shop-money">Токены: ${p.money}</div><div class="inv-desc">Руку на бочку. Кто чаще жмёт E, тот и прижал. Чем выше ставка, тем крепче соперник.</div><div class="tv-acts">${b.join('')}</div>`;
    });
  }

  private cards(t: Tavern, p: Character): void {
    const g = t.player.cards!;
    this.set(`${p.money}|${g.phase}|${g.mine.length}|${g.his.length}|${g.note}|${g.result}|${g.foe.c.money}`, () => {
      const play = g.phase === 'play';
      const his = g.his.map(cardHtml).join('') + (play ? cardHtml(null) : '');
      const acts = play
        ? '<button data-act="more">1. Ещё</button><button data-act="enough">2. Хватит</button>'
        : TAVERN.player.cards.bets.map((n, k) => `<button data-act="bet:${n}"${p.money < n || g.foe.c.money < n ? ' disabled' : ''}>${k + 1}. Ставлю ${n}</button>`).join('');
      const hands = g.mine.length
        ? `<div class="inv-sub">${g.foe.c.name}${play ? '' : ` · ${points(g.his)}`}</div><div class="tv-hand">${his}</div><div class="inv-sub">ВЫ · ${points(g.mine)}</div><div class="tv-hand">${g.mine.map(cardHtml).join('')}</div>`
        : '<div class="inv-desc">Двадцать одно. Туз — 11, король — 4, дама — 3, валет — 2. Банк добирает до 17.</div>';
      return `<div class="shop-money">Токены: ${p.money} · у банкующего ${g.foe.c.money}</div>${hands}<div class="tv-note${g.phase === 'done' ? (g.result > 0 ? ' good' : g.result < 0 ? ' bad' : '') : ''}">${g.note}</div><div class="tv-acts">${acts}<button data-act="leave">Встать</button></div>`;
    });
  }
}
