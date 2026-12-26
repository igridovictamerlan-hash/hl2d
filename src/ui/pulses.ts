/**
 * Бесконечные CSS-анимации HUD (пульс раненого, мигание значков и тревоги), когда лаунчер снял ограничитель кадров
 * браузера (?hz, html.paced). Сама по себе такая анимация гнала бы окно тысячу раз в секунду, поэтому в стилях она стоит
 * на паузе (styles.css, .paced), а её место задаёт задержка — отсюда, в такт игре. Описание — docs/architecture.md
 * («Настольная сборка»).
 */
const PULSING = '.hud-ring.pulse, .hud-stam.spent b, .hud-st.blink canvas, .alert-bar, .heat-stars .heat-row';

export class Pulses {
  private readonly on = document.documentElement.classList.contains('paced');
  private odd = false;

  constructor(private readonly root: HTMLElement) {}

  /** Раз в тик; анимациям хватает каждого второго. */
  update(): void {
    this.odd = !this.odd;
    if (!this.on || this.odd) return;
    const at = `${(-performance.now() / 1000).toFixed(2)}s`;
    for (const el of this.root.querySelectorAll<HTMLElement>(PULSING)) el.style.animationDelay = at;
  }
}
