import type { EntityManager } from './EntityManager';
import type { GameMap } from '../world/GameMap';
import { resolveBodyVsTiles } from '../world/collision';
import type { Character } from './Character';
import { updateGait } from './gait';
import { accelerate } from './body';
import { bump, glide } from './dash';
import { FURN_USE } from '../config/homeFurniture';

const tmp: Character[] = [];

/**
 * Шаг физики: разгон к желаемой скорости (с весом тела — инерция, см. ниже) → перемещение → расталкивание кружков
 * (по массам: игрок тяжелее; NPC-«призрак» из затора — сквозь NPC) → выталкивание из стен (стены всегда побеждают).
 * Упрощённая симуляция (Character.lodFar — вдали от игрока): дальний расталкивает соседей один проход из двух,
 * стоящего на месте не выталкивают из стен заново, походка дальнего не считается (её не видно).
 */
/**
 * На мебели (Character.perch): садится, сидит и встаёт — без ног, инерции и стен (место — внутри кровати или вплотную к
 * столу). Пошёл, ранен, ведут, рывок — встаёт на клетку рядом. false — уже на ногах.
 */
function perched(c: Character, dt: number): boolean {
  const p = c.perch!;
  if (Math.hypot(p.x - c.x, p.y - c.y) > FURN_USE.perch.lost || c.dash) {
    c.perch = null;
    return false;
  }
  if (Math.hypot(c.wantX, c.wantY) > 1 || c.downed || c.draggedBy) p.out = true;
  const dx = (p.out ? p.sx : p.x) - c.x;
  const dy = (p.out ? p.sy : p.y) - c.y;
  const d = Math.hypot(dx, dy);
  const step = Math.min(d, FURN_USE.perch.speed * dt);
  if (d > 0) {
    c.x += (dx / d) * step;
    c.y += (dy / d) * step;
  }
  c.vx = c.vy = 0;
  if (p.out && d <= step) c.perch = null;
  return true;
}

/** Связанная пара (конвоир и задержанный, охранник и подопечный, ведущий и ведомый) — друг другу не помеха. */
export function linked(a: Character, b: Character): boolean {
  return (
    a.law.handler === b || b.law.handler === a || a.guarding === b || b.guarding === a || a.squadLead === b || b.squadLead === a ||
    a.dragging === b || b.dragging === a || a.reviving === b || b.reviving === a || a.cuffing === b || b.cuffing === a ||
    // Летит от броска — над головами.
    a.melee.flight !== null || b.melee.flight !== null
  );
}

/**
 * weight — вес тела (часть мира weight, entities/body.ts): разгон, торможение и поворот по отдельности, тяжелее с
 * нагрузкой; без него — прежний разгон одним пределом accel во все стороны.
 */
export function stepPhysics(entities: EntityManager, map: GameMap, dt: number, weight = false): void {
  const list = entities.list;
  for (const c of list) {
    c.prevX = c.x;
    c.prevY = c.y;
    if (!c.alive) continue;
    if (c.ghost > 0) c.ghost -= dt;
    if (c.perch && perched(c, dt)) continue;
    // Рывок, подкат, нырок: скорость задаёт приём, а не ноги.
    if (c.dash && glide(c, dt)) {
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      continue;
    }
    if (weight) {
      accelerate(c, dt);
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      continue;
    }
    let dvx = c.wantX * c.speedMul - c.vx;
    let dvy = c.wantY * c.speedMul - c.vy;
    const dv = Math.hypot(dvx, dvy);
    const maxDv = c.accel * dt;
    if (dv > maxDv) {
      dvx *= maxDv / dv;
      dvy *= maxDv / dv;
    }
    c.vx += dvx;
    c.vy += dvy;
    c.x += c.vx * dt;
    c.y += c.vy * dt;
  }

  entities.rebuildHash();
  for (let iter = 0; iter < 2; iter++) {
    for (const a of list) {
      // Лежащий раненый не мешает проходу (через него переступают) — его соседей и не ищем.
      if (!a.alive || a.downed || a.perch || (iter > 0 && a.lodFar)) continue;
      const aGhost = a.ghost > 0;
      const aPlayer = a.isPlayer;
      entities.near(a.x, a.y, a.bodyRadius * 2 + 2, tmp);
      for (const b of tmp) {
        if (b.id <= a.id || !b.alive || b.downed || b.perch) continue;
        // Разбор затора: «призрак» проходит сквозь NPC, но не сквозь игрока.
        if ((aGhost || b.ghost > 0) && !aPlayer && !b.isPlayer) continue;
        // Конвоир и его задержанный не толкают друг друга: в переулке в 2 тайла задержанный иначе
        // встаёт на пути конвоира, и оба стоят.
        if (linked(a, b)) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const minD = a.bodyRadius + b.bodyRadius;
        const d2 = dx * dx + dy * dy;
        if (d2 >= minD * minD) continue;
        const d = Math.sqrt(d2) || 0.01;
        const nx = d2 > 0 ? dx / d : 1;
        const ny = d2 > 0 ? dy / d : 0;
        const overlap = minD - d;
        const wa = b.mass / (a.mass + b.mass);
        const wb = a.mass / (a.mass + b.mass);
        a.x -= nx * overlap * wa;
        a.y -= ny * overlap * wa;
        b.x += nx * overlap * wb;
        b.y += ny * overlap * wb;
      }
    }
  }

  for (const c of list) {
    if (!c.alive) continue;
    // Дальний и с места не сдвинулся (стоит, сидит, спит) — из стен его выталкивали в прошлый раз.
    if (!c.perch && (!c.lodFar || c.x !== c.prevX || c.y !== c.prevY)) resolveBodyVsTiles(map, c);
    const mx = c.x - c.prevX;
    const my = c.y - c.prevY;
    c.moveSpeed = Math.hypot(mx, my) / dt;
    if (!c.lodFar) updateGait(c, c.perch ? 0 : mx, c.perch ? 0 : my, dt);
    // Упёрлись — гасим скорость, чтобы не «разгоняться в стену».
    if (c.moveSpeed < Math.hypot(c.vx, c.vy) * 0.5) {
      c.vx = mx / dt;
      c.vy = my / dt;
      if (c.dash) bump(c);
    }
  }
}
