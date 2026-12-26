/** Описание — docs/households.md («Что делает игрок»). */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from './math';
import type { Litter } from '../systems/HomeCare';
import { USE_REACH as REACH, USE_TEXT as T } from '../config/hints';
import { HOME_CARE, HOME_MARKET, HOT_GOODS } from '../config/homeMarket';
import { ITEMS } from '../config/items';
import { RELATIONS } from '../config/relations';
import { poiWorld } from '../systems/Population';

/** Дело игрока, связанное с домом: подпись к E и что сделать. */
export interface HomeDeed {
  kind: 'desk' | 'seize' | 'back' | 'report' | 'tidy';
  text: string;
  ok: boolean;
  at: Vec2;
  who?: Character;
  litter?: Litter;
}

type Front = (range: number, ok: (o: Character) => boolean) => Character | null;

/**
 * Окно жилконторы, обыск скупщика, возврат пропажи хозяину, заявление о краже, сор на своём полу — что из этого сейчас под
 * рукой. Одно и то же — для подписи (core/useHint) и для действия (core/PlayerController).
 */
export function homeDeed(p: Character, ctx: AiContext, front: Front): HomeDeed | null {
  const d = (q: Vec2 | null | undefined): number => (q ? Math.hypot(q.x - p.x, q.y - p.y) : Infinity);
  const hot = ctx.hotGoods?.enabled ? ctx.hotGoods : null;
  const M = ctx.homeMarket;
  if (M?.enabled && M.spot && d(M.spot) < REACH && d(M.spot) < d(ctx.cwuHq.applicantSpot) && d(M.spot) < d(ctx.cwuHq.counter)) {
    const no = M.desk.refusal(p);
    return { kind: 'desk', text: no ? T.homeDeskNo : T.homeDesk, ok: !no, at: M.spot };
  }
  if (hot && p.faction === 'cp' && !p.cadet && ctx.fence.present && d(ctx.fence.counter) < REACH + 8) return { kind: 'seize', text: HOT_GOODS.hint.seize, ok: true, at: ctx.fence.counter! };
  const o = hot ? front(RELATIONS.player.reach, (c) => c.alive && !c.downed && !c.asleep && !!hot.lostBy(c, p)) : null;
  if (o) return { kind: 'back', text: HOT_GOODS.hint.back.replace('{what}', ITEMS[hot!.lostBy(o, p)!].name.toLowerCase()), ok: true, at: o, who: o };
  if (hot && p.faction !== 'cp' && !p.law.wanted && hot.robbed(p)) {
    const desk = dutyDesk(p, ctx);
    if (desk && d(desk) < REACH * 1.5) return { kind: 'report', text: HOT_GOODS.hint.report, ok: true, at: desk };
  }
  const litter = p.perch ? null : ctx.homeCare?.litterNear(p);
  return litter ? { kind: 'tidy', text: HOME_CARE.text.tidyHint, ok: true, at: litter, litter } : null;
}

/** Стойка дежурного Управы: в участке — ближнее окно приёмной, иначе — стол Коменданта. */
export const dutyDesk = (p: Character, ctx: AiContext): Vec2 | null => (ctx.precinct?.present ? ctx.precinct.windowNear(p) : poiWorld(ctx, 'nexus_desk'));

/** Почему окно жилконторы не обслужит игрока. */
export const deskRefusal = (p: Character, ctx: AiContext): string => ctx.homeMarket.desk.refusal(p) ?? HOME_MARKET.desk.closed;
