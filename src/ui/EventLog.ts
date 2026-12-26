import type { EventBus } from '../core/EventBus';
import { HUD } from '../config/hud';
import { journalShown } from '../core/journal';
import type { Character } from '../entities/Character';

const KIND_PREFIX: Record<string, string> = { radio: '[Рация] ', law: '', world: '', system: '', chat: '' };

/**
 * Журнал событий мира и чат (задержания, штрафы, рация ВС, речь персонажей). В игре — компактно:
 * последние HUD.log.lines строк в одну строку, гаснут через fadeAfter с. Открыт чат (expand) —
 * вся история целиком, с прокруткой. Показывает то, что касается игрока или случилось рядом (core/journal.ts);
 * viewer — игрок (null — показывать всё: «отряд на отряд»).
 */
export class EventLog {
  readonly el: HTMLElement;
  private expanded = false;
  /** Строки, что ещё не на странице, и показанные: когда гаснуть (мс performance.now()). */
  private readonly waiting: { text: string; kind: string }[] = [];
  private readonly fading: { line: HTMLElement; at: number }[] = [];

  constructor(parent: HTMLElement, bus: EventBus, viewer: () => Character | null = () => null) {
    this.el = document.createElement('div');
    this.el.className = 'event-log';
    parent.appendChild(this.el);
    // Клик по истории не уводит фокус из строки чата (иначе чат закроется); листать — колесом.
    this.el.addEventListener('mousedown', (e) => e.preventDefault());
    bus.on('log', (e) => {
      if (journalShown(e, viewer())) this.waiting.push({ text: e.text, kind: e.kind });
    });
  }

  /** Раз в тик, в кадре (UI.update): события приходят и в паузах между кадрами, а страницу там менять нельзя (Game, GameLoop). */
  update(): void {
    if (this.waiting.length) {
      for (const q of this.waiting) this.push(q.text, q.kind);
      this.waiting.length = 0;
    }
    const now = performance.now();
    while (this.fading.length && this.fading[0].at <= now) this.fading.shift()!.line.classList.add('old');
  }

  private push(text: string, kind: string): void {
    const line = document.createElement('div');
    line.className = `log-line log-${kind}${kind === 'chat' && text.startsWith('* ') ? ' log-emote' : ''}`;
    line.textContent = KIND_PREFIX[kind] + text;
    line.title = line.textContent;
    this.el.appendChild(line);
    while (this.el.children.length > HUD.log.history) this.el.firstElementChild?.remove();
    this.fading.push({ line, at: performance.now() + HUD.log.fadeAfter * 1000 });
    this.trim();
  }

  /** Чат открыт — показать историю; закрыт — снова компактно. */
  expand(on: boolean): void {
    this.expanded = on;
    this.el.classList.toggle('expanded', on);
    this.trim();
    if (on) this.el.scrollTop = this.el.scrollHeight;
  }

  /** Компактно видны только последние lines строк. */
  private trim(): void {
    const n = this.el.children.length;
    for (let i = 0; i < n; i++) (this.el.children[i] as HTMLElement).classList.toggle('hidden-line', !this.expanded && i < n - HUD.log.lines);
    if (this.expanded) this.el.scrollTop = this.el.scrollHeight;
  }
}
