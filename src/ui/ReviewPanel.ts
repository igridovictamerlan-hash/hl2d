import type { ReviewView } from '../systems/PlayerOfficer';
import { HQ } from '../config/headquarters';

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);

/** Красный участок, который поручили игроку-офицеру (systems/PlayerOfficer.ts): что доложили и три решения — клавиши 1, 2, 3. */
export class ReviewPanel {
  private readonly el: HTMLElement;
  private key = '';

  constructor(parent: HTMLElement, private readonly choose: (n: 1 | 2 | 3) => void) {
    this.el = document.createElement('div');
    this.el.className = 'check-panel review-panel panel';
    this.el.hidden = true;
    parent.appendChild(this.el);
  }

  /** v — null: участка нет или место занято другой панелью. */
  update(v: ReviewView | null): void {
    if (!v) {
      if (this.key) {
        this.key = '';
        this.el.hidden = true;
      }
      return;
    }
    if (v.key === this.key) return;
    this.key = v.key;
    const L = HQ.player.lines;
    this.el.innerHTML = `
      <div class="check-head">${L.head}${v.no === null ? '' : ` · ${L.no} ${v.no}`}</div>
      <div class="check-name">${esc(v.where.charAt(0).toUpperCase() + v.where.slice(1))}</div>
      <div class="review-status">${esc(v.status)}</div>
      ${v.notes.length ? `<ul class="review-notes">${v.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
      <div class="check-actions">${v.choices.map((c) => `<button data-n="${c.n}" title="${esc(c.hint)}"><kbd>${c.n}</kbd> ${esc(c.text)}<small>${esc(c.hint)}</small></button>`).join('')}</div>`;
    this.el.querySelectorAll<HTMLButtonElement>('button[data-n]').forEach((b) => b.addEventListener('click', () => this.choose(Number(b.dataset.n) as 1 | 2 | 3)));
    this.el.hidden = false;
  }
}
