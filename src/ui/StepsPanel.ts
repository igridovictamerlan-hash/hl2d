import { FIRST_STEPS as F } from '../config/firstSteps';
import type { StepView } from '../systems/FirstSteps';

/** Карточка «Первые шаги» слева сверху: что сделать сейчас и как; крестик — скрыть. */
export class StepsPanel {
  private readonly el: HTMLElement;
  private readonly head: HTMLElement;
  private readonly text: HTMLElement;
  private readonly how: HTMLElement;
  private last = '';
  /** Где карточка (CSS px; bottom 0 — скрыта): стрелки у края экрана её обходят. */
  readonly box = { left: 0, right: 0, bottom: 0 };

  constructor(parent: HTMLElement, close: () => void) {
    this.el = document.createElement('div');
    this.el.className = 'steps panel';
    this.el.hidden = true;
    this.el.innerHTML = '<div class="steps-head"><span></span><button type="button">×</button></div><div class="steps-text"></div><div class="steps-how"></div>';
    this.head = this.el.querySelector('span')!;
    this.text = this.el.querySelector('.steps-text')!;
    this.how = this.el.querySelector('.steps-how')!;
    const x = this.el.querySelector('button')!;
    x.title = F.hide;
    x.setAttribute('aria-label', F.hide);
    x.addEventListener('click', () => {
      close();
      x.blur();
    });
    parent.appendChild(this.el);
  }

  update(v: StepView | null): void {
    const key = v ? `${v.n}|${v.text}|${v.how}` : '';
    if (key === this.last) return;
    this.last = key;
    this.el.hidden = !v;
    this.box.bottom = 0;
    if (!v) return;
    this.head.textContent = v.n ? `${F.title} · ${v.n} из ${v.total}` : F.title;
    this.text.textContent = v.text;
    this.how.textContent = v.how;
    // Размер читаем, только когда сменился текст.
    const { left, right, bottom } = this.el.getBoundingClientRect();
    Object.assign(this.box, { left, right, bottom });
  }
}
