/** Описание — docs/tavern.md («Вид»). */
import { hash2 } from '../../core/rng';
import { fixturePlace, tableRadius } from '../barPlace';
import type { GameMap } from '../GameMap';
import { INTERIOR } from '../../config/interiorLook';
import type { Item } from './model';
import { BEHIND, type Side } from './place';

/** Обстановка зала бара (POI bar_fixture, bar_spot) → вещи макета: bar_<вид>, рисует barFurniture.ts. */
export function barItems(map: GameMap, inside: (p: { x: number; y: number }) => boolean): Item[] {
  const hall = map.poisOf('bar')[0];
  if (!hall || !inside(hall)) return [];
  const ts = map.tileSize;
  const { side, south } = INTERIOR.inset;
  const out: Item[] = [];
  const add = (kind: string, x: number, y: number, w: number, h: number, rot: Side = 0, fix?: number) => out.push({ kind, x, y, w, h, rot, v: hash2(Math.round(x), Math.round(y), 0xba12), poi: -1, fix });
  const H = { x0: hall.x * ts - side, y0: hall.y * ts, x1: (hall.x + hall.w!) * ts + side, y1: (hall.y + hall.h!) * ts + south };
  const list = map.poisOf('bar_fixture').map((p) => ({ kind: p.sub!, id: p.id!, rot: BEHIND[p.face ?? 'S'], ...fixturePlace(p, hall, ts) }));
  const spot = (sub: string) => map.poisOf('bar_spot').find((p) => p.sub === sub);
  const counter = list.find((f) => f.kind === 'counter');
  const shelf = list.find((f) => f.kind === 'shelf');
  /** Плоское на полу: прямоугольник вокруг вещи, обрезанный стенами зала. */
  const flat = (kind: string, x0: number, y0: number, x1: number, y1: number, rot: Side = 0) => {
    const [a, b, c, d] = [Math.max(H.x0, x0), Math.max(H.y0, y0), Math.min(H.x1, x1), Math.min(H.y1, y1)];
    add(kind, a, b, c - a, d - b, rot);
  };
  // За стойкой — кафель до самых стен: там льют и моют.
  if (counter && shelf) {
    const across = counter.w >= counter.h;
    const pad = across ? 0 : ts;
    const [x0, y0, x1, y1] = [Math.min(counter.x, shelf.x), Math.min(counter.y, shelf.y), Math.max(counter.x + counter.w, shelf.x + shelf.w), Math.max(counter.y + counter.h, shelf.y + shelf.h)];
    flat('bar_tiles', x0 - (across ? ts : side), y0 - pad, x1 + (across ? ts : side), y1 + (across ? south : pad));
  }
  for (const f of list) {
    if (f.kind === 'vip') flat('bar_rug', f.cx - 38, f.cy - 30, f.cx + 38, f.cy + 32);
    else if (f.kind === 'cards') flat('bar_rug', f.cx - 37, f.cy - 34, f.cx + 37, f.cy + 38);
    else if (f.kind === 'piano') {
      // Помост: пианино и пятачок музыканта.
      const m = spot('musician');
      const [mx, my] = m ? [m.x * ts, m.y * ts] : [f.x, f.y];
      flat('bar_stage', Math.min(f.x, mx) - 14, Math.min(f.y, my) - 12, Math.max(f.x + f.w, mx + ts * 2) + 12, Math.max(f.y + f.h, my + ts * 2) + 12, f.rot);
    }
  }
  const door = spot('door');
  if (door) {
    const f = BEHIND[hall.face ?? 'S'];
    const [cx, cy] = [(door.x + 1) * ts, (door.y + 1) * ts];
    const [w, h] = f & 1 ? [22, 34] : [34, 22];
    flat('bar_mat', cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2, f & 1 ? 1 : 0);
  }
  for (const f of list) {
    const { x, y, w, h, rot } = f;
    if (f.kind === 'counter') add('bar_counter', x + 0.5, y + 0.5, w - 1, h - 1, rot);
    else if (f.kind === 'shelf') {
      // Горка с бутылками — вплотную к задней стене.
      const d = 11;
      if (rot === 0) add('bar_shelf', x, y + 0.5, w, d, rot);
      else if (rot === 2) add('bar_shelf', x, y + h + south - d - 0.5, w, d, rot);
      else add('bar_shelf', rot === 3 ? x - side + 0.5 : x + w + side - d - 0.5, y, d, h, rot);
    } else if (f.kind === 'piano') {
      const [a, d] = [30, 14];
      if (rot === 0) add('piano', x + (w - a) / 2, y + 0.5, a, d, rot);
      else if (rot === 2) add('piano', x + (w - a) / 2, y + h + south - d - 0.5, a, d, rot);
      else add('piano', rot === 3 ? x - side + 0.5 : x + w + side - d - 0.5, y + (h - a) / 2, d, a, rot);
    } else if (f.kind === 'pool') add('bar_pool', x + 1, y + 1, w - 2, h - 2, w >= h ? 0 : 3, f.id);
    else {
      const r = tableRadius(f.kind, w, h);
      add(`bar_${f.kind}`, f.cx - r, f.cy - r, r * 2, r * 2, 0, f.id);
    }
  }
  return out;
}

/** Топка камина на рисунке, px мира: середина основания огня, ширина и высота языков; у южной стены его не бывает. */
export function firebox(i: Pick<Item, 'x' | 'y' | 'w' | 'h' | 'rot'>): { x: number; y: number; w: number; h: number } {
  if (i.rot === 0) return { x: i.x + i.w / 2, y: i.y + i.h - 2.4, w: 17, h: 9 };
  return { x: i.rot === 3 ? i.x + i.w - 2 : i.x + 2, y: i.y + i.h / 2 + 3, w: 8, h: 12 };
}
