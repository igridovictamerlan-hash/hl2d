/** Описание — docs/city-life.md «Игрок в банде». */
import type { Character } from '../entities/Character';
import type { GangPlayer, GangView } from '../systems/GangPlayer';
import { GANG_ENTRY } from '../config/gangEntry';

type Act = GangView['acts'][number];
const button = (a: Act, k = -1): string => `<button data-act="${a.act}"${a.off ? ' disabled' : ''}>${k >= 0 ? `${k + 1}. ` : ''}${a.label}</button>`;

/**
 * Разговор с авторитетом и общак банды. Что показать и что выходит — решает systems/GangPlayer, панель только рисует. Вид — как у
 * панелей бара (JobPanel); главные ответы — и клавишами 1–3. Отошёл — закрывается.
 */
export class GangPanel {
  private readonly el: HTMLElement;
  private readonly title: HTMLElement;
  private readonly body: HTMLElement;
  private readonly msg: HTMLElement;
  private sig = '';
  private boss = false;
  private player: Character | null = null;
  private gang: GangPlayer | null = null;
  isOpen = false;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'shop tavern panel gang-desk';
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

  /** boss — разговор с авторитетом, иначе — общак. */
  open(boss: boolean, gang: GangPlayer, player: Character): void {
    this.boss = boss;
    this.gang = gang;
    this.player = player;
    // С авторитетом говорят о делах, у общака — о добре (вкладки — GangDesk).
    gang.desk.tab = boss ? 'jobs' : 'stash';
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

  /** Клавиши 1–3: главные ответы. */
  key(n: 1 | 2 | 3): void {
    const b = this.el.querySelectorAll<HTMLButtonElement>('.tv-acts button[data-act]')[n - 1] ?? null;
    if (b && !b.disabled) this.act(b.dataset.act!);
  }

  private note(text: string, error = false): void {
    this.msg.textContent = text;
    this.msg.classList.toggle('error', error);
  }

  private act(a: string): void {
    const { gang, player: p } = this;
    if (!gang || !p) return;
    const r = gang.act(p, a);
    if (r.close) return this.close();
    this.note(r.err ?? r.note ?? '', !!r.err);
    this.sig = '';
    this.update(p);
  }

  /** Каждый тик: перерисовать, если что-то изменилось; отошёл или говорить больше не с кем — закрыть. */
  update(p: Character): void {
    const { gang } = this;
    if (!this.isOpen || !gang) return;
    const at = gang.anchor(this.boss);
    if (!p.alive || p !== this.player || !at || Math.hypot(at.x - p.x, at.y - p.y) > GANG_ENTRY.leave) return this.close();
    const v = gang.view(p, this.boss);
    if (!v) return this.close();
    const sig = JSON.stringify(v);
    if (sig === this.sig) return;
    this.sig = sig;
    this.title.textContent = v.title;
    const rows = v.rows.map((r) => `<div class="inv-row${r.acts.length > 1 ? ' many' : ''}"${r.color ? ` style="border-left:4px solid ${r.color}"` : ''}><div><b>${r.name}</b><div class="inv-desc">${r.desc}</div></div>${r.acts.map((a) => button(a)).join('')}</div>`).join('');
    const tabs = v.tabs ? `<div class="gang-tabs">${v.tabs.map((t) => `<button data-act="${t.act}"${t.on ? ' class="on"' : ''}>${t.label}</button>`).join('')}</div>` : '';
    this.body.innerHTML = `${tabs}<div class="shop-money">${v.head}</div><div class="inv-desc">${v.text}</div>${rows ? `<div class="inv-list">${rows}</div>` : ''}<div class="tv-acts">${v.acts.map(button).join('')}</div>`;
  }
}
