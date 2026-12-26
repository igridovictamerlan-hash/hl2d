/** Описание системы — docs/population.md. */
import type { AiContext } from './AiContext';
import type { Character } from '../entities/Character';
import { dodgeGrenades } from './Dodge';
import { escapeFire, sidestep } from './Fieldcraft';
import { CROUCH } from '../config/tactics';
import { PLAYERLIKE } from '../config/playerlike';

/**
 * Обновляет мозги всех NPC (с уклонением от гранат) и обслуживает очередь поиска пути — весь проход разом.
 * Тяжелораненый лежит (мозг ждёт); в бою NPC, стоящий на месте, садится (CROUCH), пошёл — встал. Боец линии
 * фронта сидит на позиции и без боя (Brain.sits).
 * Упрощённая симуляция (`ctx.lod`, config/population.ts — LOD): NPC вдали от игрока, не в кадре и не занятый
 * (`busy`) думает раз в `every` тиков с шагом × `every` (совсем далеко — раз в `farEvery`), в остальные тики идёт,
 * куда шёл (wantX/wantY остаются).
 */
export function updateNpcs(ctx: AiContext, dt: number): void {
  const round = new NpcRound();
  round.begin(ctx, dt);
  round.run(ctx, Infinity);
}

/**
 * Проход мозгов, который можно вести частями: begin → run(до срока) → … → run (World.think: решения следующего тика
 * считаются в паузах между кадрами). Порядок людей и поисков тот же, что разом: мир бит в бит прежний, прерывание —
 * только между людьми и между кусками поиска пути. Людей проход не двигает — кадр между частями рисует прежние места.
 */
export class NpcRound {
  private at = 0;
  private dt = 0;
  private now = 0;
  private searching = false;

  begin(ctx: AiContext, dt: number): void {
    this.at = 0;
    this.dt = dt;
    this.now = ctx.combat.now;
    this.searching = false;
    if (ctx.lod) ctx.lod.tick++;
  }

  /** until — когда остановиться (мс performance.now(); Infinity — до конца). true — все решили, пути этого тика посчитаны. */
  run(ctx: AiContext, until: number): boolean {
    const list = ctx.entities.list;
    const lod = ctx.lod ?? null;
    while (this.at < list.length) {
      think(list[this.at++], ctx, this.dt, this.now, lod);
      if (until !== Infinity && (this.at & 3) === 0 && performance.now() >= until) return false;
    }
    if (!this.searching) {
      this.searching = true;
      ctx.paths.begin();
    }
    return ctx.paths.work(until);
  }
}

/** Решение одного NPC на этот тик (вдали от игрока — не каждый тик, LOD). */
function think(c: Character, ctx: AiContext, dt: number, now: number, lod: AiContext['lod'] | null): void {
  if (!c.alive || !c.brain) return;
  if (c.downed) {
    c.wantX = c.wantY = 0;
    c.aiming = false;
    c.lodFar = false;
    return;
  }
  let step = dt;
  if (lod) {
    const dx = c.x - lod.x;
    const dy = c.y - lod.y;
    const d2 = dx * dx + dy * dy;
    c.lodFar = d2 > lod.r2 && !c.visible && !busy(c, now);
    if (c.lodFar) {
      const every = d2 > lod.farR2 ? lod.farEvery : lod.every;
      if ((lod.tick + c.id) % every !== 0) return;
      step = dt * every;
    }
  } else c.lodFar = false;
  c.brain.update(c, ctx, step);
  // Граната рядом — убегает, что бы ни решил мозг.
  // Часовой на вышке остаётся на площадке: граната внизу его не гонит, с линии огня не отшагивает (из огня — уходит).
  const stays = c.brain.stays === true;
  const fled = !stays && dodgeGrenades(c, ctx);
  // Смекалка: из огня — наружу; свой на линии огня — шаг в сторону.
  if (ctx.combat.fieldcraft && !fled && !c.isPlayer && !escapeFire(c, ctx) && !stays && c.engagedUntil > now) sidestep(c, ctx);
  const still = c.wantX * c.wantX + c.wantY * c.wantY < CROUCH.npcStill * CROUCH.npcStill;
  if (!still || c.standUntil > now) c.stillFrom = now;
  const settled = !ctx.combat.playerlike || now - c.stillFrom > PLAYERLIKE.pose;
  // Поднимая раненого — на колене.
  c.crouch = c.reviving !== null || c.notepadUntil > now || (c.actLow && c.actUntil > ctx.law.now) || c.lowUntil > now || (still && settled && c.standUntil <= now && (c.engagedUntil > now || c.suppress >= 0.3 || c.brain.sits === true) && c.law.phase === 'none');
}

/**
 * Занят тем, где важен каждый тик: бой (огонь, укрытия), под огнём, драка на кулаках, проверка и конвой, тащит или
 * поднимает раненого, рядом граната.
 */
function busy(c: Character, now: number): boolean {
  return (
    c.engagedUntil > now || c.suppress > 0.05 || c.melee.attack !== null || c.melee.stance > now || c.law.phase !== 'none' ||
    c.law.handler !== null || c.guarding !== null || c.dragging !== null || c.reviving !== null || c.lastHurt > now - 3
  );
}
