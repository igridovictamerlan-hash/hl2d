/** Описание системы — docs/combat.md «ИИ отряда». Реплики-команды: сказал — свои рядом действуют. */
import type { Character } from '../entities/Character';
import type { AiContext } from './AiContext';
import type { Rng } from '../core/rng';
import type { Vec2 } from '../core/math';
import type { Tactician } from './Tactics';
import { TEAMWORK, type CallKind } from '../config/teamwork';
import { BARKS } from '../config/barks';
import { FACTIONS } from '../config/factions';
import { barkSide } from '../systems/Barks';

const near: Character[] = [];

/** Тактика бойца (у мозгов с укрытиями — поле tactics), иначе null. */
export function tacticianOf(c: Character): Tactician | null {
  const t = (c.brain as { tactics?: unknown } | null)?.tactics as Tactician | undefined;
  return t && typeof t.coverFire === 'function' ? t : null;
}

/** Одна сторона: Протекторат или нет — одинаково, и не враги друг другу (на ногах ли — не важно). */
export function sameTeam(a: Character, b: Character, ctx: AiContext): boolean {
  return a !== b && FACTIONS[a.faction].authority === FACTIONS[b.faction].authority && !ctx.combat.isHostile(a, b) && !ctx.combat.isHostile(b, a);
}

/** Свой в строю: та же сторона, на ногах, не сдаётся. */
export function ally(self: Character, o: Character, ctx: AiContext): boolean {
  return o.fit && !o.surrendering && sameTeam(self, o, ctx);
}

/**
 * Сказать реплику-команду (облачко), если не говорит уже; игрок и мирные без текстов молчат. text — свой текст
 * (иначе из TEAMWORK.lines по стороне). at — с какого времени (ответ звучит чуть позже вызова). true — сказал.
 */
export function call(c: Character, kind: CallKind, now: number, rng: Rng, text: string | null = null, at = now): boolean {
  if (c.isPlayer || !c.alive) return false;
  if (c.speech && c.speech.until > now) return false;
  const lines = TEAMWORK.lines[barkSide(c)][kind] as readonly string[];
  if (!text && !lines.length) return false;
  c.say(text ?? rng.pick(lines), at, BARKS.duration);
  return true;
}

/**
 * «Прикройте!»: свои в бою ближе TEAMWORK.call.reach прикрывают огнём точку at time с (за углом — выглядывают, за
 * блоком — очереди туда). Первый ответивший говорит «Прикрываю!». Возвращает, сколько откликнулось.
 */
export function askCover(self: Character, ctx: AiContext, at: Vec2, time: number): number {
  const now = ctx.combat.now;
  let n = 0;
  for (const o of ctx.entities.near(self.x, self.y, TEAMWORK.call.reach, near)) {
    if (o.isPlayer || !ally(self, o, ctx)) continue;
    const tac = tacticianOf(o);
    if (!tac || tac.mode === 'none' || tac.mode === 'rout' || tac.mode === 'flank' || o.moraleState === 2) continue;
    tac.coverFire(at, now + time);
    if (n === 0) call(o, 'covering', now, ctx.rng, null, now + 0.6);
    n++;
  }
  return n;
}
