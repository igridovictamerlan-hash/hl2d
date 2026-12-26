import type { AiContext } from '../ai/AiContext';
import { SHAPES } from '../config/population';

/**
 * Формы объектов в V8 и рывки первых минут игры.
 *
 * V8 хранит числовое поле, заведённое целым (`vx = 0`, `queueUntil = 0`, `timer = 0`), как Smi; первая дробная запись
 * меняет представление поля на Double, а это не делается на месте: скрытый класс объекта объявляется устаревшим вместе
 * со всеми формами, добавленными после этого поля (у персонажа ~275 полей — сотни форм), и весь оптимизированный код,
 * полагавшийся на них, сбрасывается разом — тик 25–40 мс вместо 5–10. Так раз на каждое поле, но поля «дозревают»
 * постепенно — по первой стрельбе, первому аресту, первой очереди — всю первую игровую минуту и дальше (замер вне vitest,
 * журнал --log-maps: около 60 таких перестроек за 20 с, ~6400 устаревших форм).
 *
 * Лечение — до первого тика записать в целые числовые поля дробь и вернуть прежнее значение: представление сразу
 * Double, значение то же (мир бит в бит прежний), перестройка одна — пока оптимизированного кода ещё нет. Только
 * субъекты мира, чьи поля и правда становятся дробными (часы, таймеры, координаты, скорости): персонажи (с law и melee),
 * их мозги и части мозга (Mover, Gunner, StateMachine…), системы. Инфраструктуру с целыми по природе полями (ГПСЧ, A*,
 * куча, хэш, карта) не трогаем: Double там — лишняя распаковка в горячих циклах (весь граф объектов — −3% в прогретом режиме).
 */

/** Номера: целые по природе, в горячих циклах (физика сравнивает id пар) — остаются Smi. */
const KEEP_INT: ReadonlySet<string> = new Set(['id', 'pid']);

/** Записать в целые числовые поля объекта дробь и вернуть прежнее значение (свои записываемые поля данных). */
export function widenFields(o: unknown): void {
  if (!o || typeof o !== 'object') return;
  const r = o as Record<string, unknown>;
  for (const k of Object.keys(r)) {
    const v = r[k];
    if (typeof v !== 'number' || !Number.isInteger(v) || KEEP_INT.has(k)) continue;
    // Свойство с сеттером или только для чтения — не трогаем (запись вызвала бы код или не прошла бы).
    const d = Object.getOwnPropertyDescriptor(r, k);
    if (!d || !d.writable) continue;
    r[k] = v + 0.5;
    r[k] = v;
  }
}

/** Экземпляр класса (не литерал, не массив и не коллекция). */
function instance(v: unknown): v is object {
  if (!v || typeof v !== 'object' || Array.isArray(v) || v instanceof Map || v instanceof Set || ArrayBuffer.isView(v)) return false;
  const p = Object.getPrototypeOf(v);
  return p !== null && p !== Object.prototype;
}

/** Система или исполнитель: экземпляр класса с update. */
function actor(v: unknown): v is object {
  return instance(v) && typeof (v as { update?: unknown }).update === 'function';
}

/** Мозг и его части — экземпляры классов в его полях (Mover, Gunner, StateMachine, преследователь, память…). */
function widenBrain(b: object): void {
  widenFields(b);
  for (const v of Object.values(b)) if (instance(v)) widenFields(v);
}

/**
 * Заранее расширяет представление полей мира (World.tickCore): в первый тик — всех персонажей, их мозги, системы
 * контекста и мира; потом раз в SHAPES.sweepTicks — мозги классов, которых ещё не было (арест, ранение, вербовка дают
 * NPC новый мозг; его поля иначе дозрели бы посреди игры).
 */
export class ShapeWarmer {
  private ticks = 0;
  private readonly brains = new WeakSet<object>();

  constructor(private readonly systems: readonly unknown[] = []) {}

  tick(ctx: AiContext): void {
    if (this.ticks++ % SHAPES.sweepTicks !== 0) return;
    const first = this.ticks === 1;
    const fresh: object[] = [];
    for (const c of ctx.entities.list) {
      if (first) {
        widenFields(c);
        widenFields(c.law);
        widenFields(c.melee);
      }
      const b = c.brain;
      if (!b || this.brains.has(b.constructor)) continue;
      widenBrain(b);
      fresh.push(b.constructor);
    }
    for (const k of fresh) this.brains.add(k);
    if (!first) return;
    for (const v of Object.values(ctx)) if (actor(v)) widenFields(v);
    for (const v of this.systems) if (actor(v)) widenFields(v);
  }
}
