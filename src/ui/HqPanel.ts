/** Описание — docs/workshop.md («Наряды»). */
import type { Character } from '../entities/Character';
import type { CwuHqSystem } from '../systems/CwuHq';
import type { Workshop } from '../systems/Workshop';
import { WORKSHOP, type OrderKind } from '../config/workshop';
import { SUPPLY } from '../config/port';
import { ARBAT } from '../config/arbat';
import { LABOR } from '../config/labor';
import { ECONOMY } from '../config/economy';
import { PROFESSIONS, type ProfessionId } from '../config/professions';

const row = (name: string, desc: string, acts: string, active = false): string =>
  `<div class="inv-row${active ? ' active' : ''}"><div><b>${name}</b><div class="inv-desc">${desc}</div></div>${acts}</div>`;

/** Чем занята работа и сколько платят — строка под названием наряда. */
function about(kind: OrderKind, count: number): string {
  const W = WORKSHOP;
  const D = W.orders[kind];
  const extra = D.bonus ? ` · премия за ${D.need} — ${D.bonus} ток.` : '';
  switch (kind) {
    case 'shift':
      return `Свободных мест ${count} · ${W.pay.batch} ток. за партию, +${W.pay.bonus} за норму (${W.norm} партий). E в жёлтой зоне — точная работа: быстрее и дороже.`;
    case 'dock':
      return `У пирсов ждут ${count} ящ. · ${SUPPLY.cart.pay} ток. за ящик${extra}`;
    case 'supply':
      return `Лавка ждёт товар: коробка со склада штаба · ${ARBAT.supply.pay} ток.${extra}`;
    case 'clean':
      return `Куч мусора ${count} · ${LABOR.trash.pay} ток. за кучу${extra}`;
    case 'repair':
      return `Сломано щитков ${count} · ${ECONOMY.cwuPay.repair} ток.${extra} Нужен набор инструментов.`;
  }
}

/**
 * Стойка штаба ТС: план дня, наряды (взять — метка на карте) и места в штате. Вид — как у панелей бара (JobPanel). Отошёл от
 * стойки — закрывается.
 */
export class HqPanel {
  private readonly el: HTMLElement;
  private readonly body: HTMLElement;
  private readonly msg: HTMLElement;
  private sig = '';
  private player: Character | null = null;
  private hq: CwuHqSystem | null = null;
  private shop: Workshop | null = null;
  isOpen = false;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'shop tavern panel';
    this.el.hidden = true;
    this.el.innerHTML = '<div class="inv-head"><span>ШТАБ ТС — НАРЯДЫ</span><button class="role-close" title="Закрыть">×</button></div><div data-body></div><div class="shop-msg"></div>';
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

  open(hq: CwuHqSystem, shop: Workshop, player: Character): void {
    this.hq = hq;
    this.shop = shop;
    this.player = player;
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

  /** Клавиши 1–3: первые кнопки панели. */
  key(n: 1 | 2 | 3): void {
    const b = this.el.querySelectorAll<HTMLButtonElement>('button[data-act]:not([disabled])')[n - 1];
    if (b) this.act(b.dataset.act!);
  }

  private note(text: string, error = false): void {
    this.msg.textContent = text;
    this.msg.classList.toggle('error', error);
  }

  private act(a: string): void {
    const { hq, shop, player: p } = this;
    if (!hq || !shop || !p) return;
    const [what, arg] = a.split(':');
    if (what === 'take') {
      const err = shop.take(p, arg as OrderKind);
      this.note(err ?? 'Наряд ваш. Место отмечено на карте.', !!err);
    } else if (what === 'drop') {
      shop.drop();
      this.note('Вы отказались от наряда. Сделанное уже оплачено, премии не будет.');
    } else if (what === 'hire') {
      const head = hq.head;
      if (!head || !hq.vacancies().some((v) => v.prof === arg)) this.note('Место уже занято.', true);
      else {
        hq.hire(p, arg as ProfessionId, head);
        return this.close();
      }
    }
    this.sig = '';
    this.update(p);
  }

  /** Каждый тик: перерисовать, если что-то изменилось; отошёл от стойки — закрыть. */
  update(p: Character): void {
    const { hq, shop } = this;
    if (!this.isOpen || !hq || !shop) return;
    const at = hq.applicantSpot ?? hq.counter;
    if (!p.alive || p !== this.player || !at || Math.hypot(at.x - p.x, at.y - p.y) > 110) return this.close();
    const board = shop.board(p);
    const jobs = p.faction === 'citizen' && hq.head ? shop.vacancies() : [];
    const { plan, order } = shop;
    const sig = `${board.map((o) => o.count).join()}|${order?.kind}${order?.done}|${jobs.map((v) => v.prof).join()}|${plan.done}/${plan.quota}|${p.money}|${p.faction}|${shop.open}`;
    if (sig === this.sig) return;
    this.sig = sig;
    const orders = board.map((o) => {
      const mine = order?.kind === o.kind;
      const D = WORKSHOP.orders[o.kind];
      const desc = mine && order ? `Сделано ${order.done} из ${order.need} (${D.unit}). ${about(o.kind, o.count)}` : o.kind === 'shift' && !shop.open ? `Цех закрыт: работает с ${WORKSHOP.hours[0]} до ${WORKSHOP.hours[1]} ч, не при тревоге.` : o.count ? about(o.kind, o.count) : 'Сейчас работы нет.';
      return row(D.name, desc, mine ? '<button data-act="drop:">Отказаться</button>' : `<button data-act="take:${o.kind}"${o.count ? '' : ' disabled'}>Взять</button>`, mine);
    });
    const staff =
      p.faction !== 'citizen'
        ? `<div class="inv-desc">Вы в штате: ${p.profession ? PROFESSIONS[p.profession].name : 'рабочий ТС'}. По наряду можно делать и чужую работу.</div>`
        : !hq.head
          ? '<div class="inv-desc">Глава ТС вышел — в штат сейчас не берут. Наряды — без него.</div>'
          : jobs.length
            ? `<div class="inv-list">${jobs.slice(0, 4).map((v) => row(v.name, PROFESSIONS[v.prof].desc, `<button data-act="hire:${v.prof}">Устроиться</button>`)).join('')}</div>`
            : '<div class="inv-desc">Штат укомплектован. Наряды — сдельно, без оформления.</div>';
    this.body.innerHTML =
      `<div class="shop-money">Токены: ${p.money} · план дня ${plan.done} из ${plan.quota}${plan.premium ? ' — выполнен' : ''}</div>` +
      `<div class="inv-desc">Выполнят план — премия ${WORKSHOP.order.premium} ток. каждому, кто сегодня стоял у станка.</div>` +
      `<div class="inv-list">${orders.join('')}</div><div class="shop-money">Места в штате</div>${staff}`;
  }
}
