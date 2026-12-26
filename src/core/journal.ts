import type { Character } from '../entities/Character';
import type { LogKind } from './EventBus';
import type { Vec2 } from './math';
import { FACTIONS } from '../config/factions';
import { HUD } from '../config/hud';

/**
 * Кому видна строка журнала. Мир шлёт все события (их считают замеры и тесты), а показывает интерфейс (ui/EventLog)
 * только своё: раньше игрок читал задержания, штрафы и убитых всего города — строка жила меньше секунды.
 */
export interface LogWhere {
  /** Где это случилось: видно, только если игрок рядом (HUD.log.near). */
  at?: Vec2;
  /** Касается игрока (или он слышит это сам) — видно всегда. */
  you?: boolean;
}

/** Событие с этими людьми: среди них игрок — касается его; иначе — место первого из них. */
export function about(...who: (Character | null | undefined)[]): LogWhere {
  if (who.some((c) => c?.isPlayer)) return { you: true };
  const c = who.find((o) => !!o);
  return c ? { at: { x: c.x, y: c.y } } : {};
}

/** Слышит ли человек эфир: рация — у Протектората (кроме курсанта); сопротивление эфир перехватывает. */
export function hasRadio(c: Character): boolean {
  return (FACTIONS[c.faction].authority && !c.cadet) || c.faction === 'rebel';
}

/** Показать ли строку игроку: о нём — да; с местом — только рядом; эфир — тем, у кого рация; прочее (подсказки, речь, объявления городу) — да. */
export function journalShown(e: { kind: LogKind } & LogWhere, p: Character | null): boolean {
  if (!p || e.you || e.kind === 'system' || e.kind === 'chat') return true;
  if (e.at) return Math.hypot(e.at.x - p.x, e.at.y - p.y) <= HUD.log.near;
  return e.kind !== 'radio' || hasRadio(p);
}
