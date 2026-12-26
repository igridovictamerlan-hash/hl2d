/** Описание системы — docs/ui.md. */
import { HEAT } from '../config/heat';
import type { HeatView } from '../systems/HeatMeter';

const STAR = '<svg viewBox="0 0 24 24"><path d="M12 1.8l3.1 6.6 7.1.9-5.2 5 1.3 7.2L12 18l-6.3 3.5L7 14.3l-5.2-5 7.1-.9z"/></svg>';

/** Розыск в углу (левее мини-карты): «?» или звёзды и две строки — за что и что сейчас. DOM меняется, только если есть что. */
export class HeatPanel {
  readonly el: HTMLElement;
  private readonly row: HTMLElement;
  private readonly title: HTMLElement;
  private readonly note: HTMLElement;
  private last = '';
  private lastText = '';

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'heat';
    this.el.hidden = true;
    this.el.innerHTML = '<div class="heat-row"></div><div class="heat-title"></div><div class="heat-note"></div>';
    [this.row, this.title, this.note] = [...this.el.children] as HTMLElement[];
    parent.appendChild(this.el);
  }

  update(v: HeatView | null): void {
    const key = v ? `${v.kind}|${v.n}` : '';
    if (key !== this.last) {
      this.last = key;
      this.el.hidden = !v;
      if (v) this.row.innerHTML = v.kind === 'doubt' ? '<i class="on">?</i>'.repeat(v.n) : Array.from({ length: HEAT.max }, (_, i) => `<i class="${i < v.n ? 'on' : ''}">${STAR}</i>`).join('');
    }
    if (!v) return;
    this.el.className = `heat heat-${v.kind}${v.heavy ? ' heavy' : ''}${v.live ? ' live' : ''}`;
    const text = `${v.title}|${v.note}`;
    if (text === this.lastText) return;
    this.lastText = text;
    this.title.textContent = v.title;
    this.note.textContent = v.note;
  }
}
