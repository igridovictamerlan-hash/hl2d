/**
 * Кровь на одежде живого раненого (docs/rendering.md «Кровь»): попали — у раны расплывается пятно, подлечился —
 * пятна сходят. Только отрисовка: смотрит на здоровье и место последнего попадания, в бой ничего не пишет.
 * Пятна — в координатах силуэта пиксельной пешки (entities/pixel/pixelPawn.ts рисует их поверх корпуса, под стволом).
 */
import type { Character } from './Character';
import { GORE } from '../config/gore';

/** Прямоугольники пятен подряд: x, y, ширина, высота (пиксели силуэта), цвет — номер в GORE.worn.colors. */
export type BloodMarks = number[];

interface Worn {
  hurt: number;
  /** Пятна по порядку попаданий: ключ — место и вид. */
  spots: { zone: Zone; seed: number }[];
  marks: BloodMarks;
}
type Zone = keyof typeof GORE.worn.at;

const worn = new WeakMap<Character, Worn>();

/** Кровь на c сейчас; чист — null. */
export function bloodOn(c: Character): BloodMarks | null {
  const W = GORE.worn;
  const share = c.maxHealth > 0 ? 1 - c.health / c.maxHealth : 0;
  let w = worn.get(c);
  if (share < W.from) {
    if (w) {
      w.spots.length = 0;
      w.marks.length = 0;
      w.hurt = c.lastHurt;
    }
    return null;
  }
  if (!w) {
    w = { hurt: NaN, spots: [], marks: [] };
    worn.set(c, w);
  }
  const most = Math.max(1, Math.ceil(share * W.max));
  let changed = false;
  // Новая рана (кровотечение и огонь — по капле — пятен не добавляют).
  if (w.hurt !== c.lastHurt) {
    if (!w.spots.length || c.hurtPower >= W.power) {
      const zone: Zone = c.lastZone && c.lastZone in W.at ? c.lastZone : 'torso';
      w.spots.push({ zone, seed: (Math.imul(c.id + 1, 2654435761) ^ Math.imul(w.spots.length + 3, 1597334677) ^ Math.floor(c.lastHurt * 97)) >>> 0 });
      changed = true;
    }
    w.hurt = c.lastHurt;
  }
  while (w.spots.length > most) {
    w.spots.shift();
    changed = true;
  }
  if (changed) paint(w);
  return w.marks;
}

/** Пятно — три-четыре прямоугольника: тело пятна, край и потёк вниз. */
function paint(w: Worn): void {
  const m = w.marks;
  m.length = 0;
  for (const s of w.spots) {
    const [x0, x1, y0, y1] = GORE.worn.at[s.zone];
    const x = x0 + (s.seed % (x1 - x0 + 1));
    const y = y0 + ((s.seed >>> 5) % (y1 - y0 + 1));
    const side = s.seed & 1024 ? 1 : -1;
    m.push(x, y, 2, 2, 0);
    m.push(side > 0 ? x + 2 : x - 1, y + ((s.seed >>> 11) & 1), 1, 1, 1);
    m.push(x + ((s.seed >>> 12) & 1), y + 2, 1, 1 + ((s.seed >>> 13) % 3), 1);
    if (s.zone === 'torso' || s.zone === 'blast') m.push(x, y - 1, 1, 1, 1);
  }
}
