/**
 * Лист стоящих без дела (sheets/rest.html, config/rest.ts): ряды — кто, столбцы — разные стойки одного человека по времени.
 * ?kind=free|back|backE|side|frontS|frontE|frontN|post — у чего стоит, ?view= — сторона из восьми (free), ?rows=0,2 — ряды,
 * ?scale= — крупнее, ?from= — с какой секунды. Коричневое — опора.
 */
import { Character } from '../entities/Character';
import { EntityRenderer } from '../entities/EntityRenderer';
import type { Support, Supports } from '../world/supports';
import type { FactionId } from '../config/factions';
import type { ProfessionId } from '../config/professions';
import type { WeaponId } from '../config/items';
import { PIXEL } from '../config/pixelPawns';

const q = new URLSearchParams(location.search);
const S = Number(q.get('scale') ?? 3);
const kind = q.get('kind') ?? 'free';
interface Who { name: string; faction: FactionId; rank: number; profession: string | null; weapon: string | null; smoking?: boolean }
const ALL: Who[] = [
  { name: 'житель', faction: 'citizen', rank: 0, profession: null, weapon: null },
  { name: 'курит', faction: 'citizen', rank: 0, profession: null, weapon: null, smoking: true },
  { name: 'продавец', faction: 'cwu', rank: 1, profession: null, weapon: null },
  { name: 'рекрут', faction: 'cp', rank: 0, profession: null, weapon: 'stunstick' },
  { name: 'патрульный', faction: 'cp', rank: 2, profession: null, weapon: 'usp' },
  { name: 'спецназ', faction: 'cp', rank: 5, profession: null, weapon: 'mp7' },
  { name: 'солдат', faction: 'rebel', rank: 2, profession: 'veteran', weapon: 'ak74' },
  { name: 'начальник', faction: 'cp', rank: 10, profession: null, weapon: null },
];
/** Сторона взгляда и опора: сторона, зазор, низкая ли, столб ли. */
const SETS: Record<string, [number, Support | null]> = {
  free: [Number(q.get('view') ?? 2), null],
  back: [2, { side: 6, gap: 16, low: false, post: false }],
  backE: [0, { side: 4, gap: 9, low: false, post: false }],
  side: [2, { side: 0, gap: 9, low: false, post: false }],
  sideN: [0, { side: 6, gap: 16, low: false, post: false }],
  post: [2, { side: 4, gap: 10, low: false, post: true }],
  frontS: [2, { side: 2, gap: 5, low: true, post: false }],
  frontE: [0, { side: 0, gap: 13, low: true, post: false }],
  frontN: [6, { side: 6, gap: 15, low: true, post: false }],
};
const [view8, sup] = SETS[kind];
const only = q.get('rows');
const PEOPLE = only ? only.split(',').map((k) => ALL[Number(k)]) : ALL;
const cell = { w: 48, h: 48 };
const cols = Number(q.get('cols') ?? 10);
const cv = document.createElement('canvas');
cv.width = cell.w * S * cols;
cv.height = cell.h * S * PEOPLE.length;
document.getElementById('sheet')!.append(cv);
const ctx = cv.getContext('2d')!;
const view = { left: 0, top: 0, scale: S, width: cv.width, height: cv.height, right: cv.width / S, bottom: cv.height / S };
const R = new EntityRenderer();
R.rests.supports = sup ? ({ around: (_x: number, _y: number, out: Support[]) => { out.length = 0; out.push(sup); return out; } } as unknown as Supports) : null;

const people = PEOPLE.flatMap((p, row) => Array.from({ length: cols }, (_, i) => {
  const c = new Character({ id: 7 + row, faction: p.faction, name: '', cid: '', x: (i + 0.5) * cell.w, y: (row + 0.5) * cell.h + 3 });
  c.rank = p.rank;
  c.profession = p.profession as ProfessionId | null;
  c.weapon = p.weapon as WeaponId | null;
  c.smoking = !!p.smoking;
  c.view = c.legView = view8;
  c.facing = (view8 * Math.PI) / 4;
  c.prevX = c.x;
  c.prevY = c.y;
  return { c, row, i, now: Number(q.get('from') ?? 40) + i * Number(q.get('step') ?? 8.7) };
}));
for (const { c, now } of people) for (let t = now - 6; t < now; t += 0.1) R.rests.update(c, t);
const draw = (): void => {
  for (const { c, row, i, now } of people) {
    const x0 = i * cell.w * S;
    const y0 = row * cell.h * S;
    ctx.fillStyle = (i + row) % 2 ? '#8b8678' : '#969182';
    ctx.fillRect(x0, y0, cell.w * S, cell.h * S);
    if (sup) {
      const feet = c.y + PIXEL.footY;
      ctx.fillStyle = sup.low ? '#6b4a30' : '#7a4038';
      const W = cell.w * S;
      if (sup.side === 6) ctx.fillRect(x0, sup.low ? (feet - sup.gap - 14) * S : y0, W, sup.low ? 14 * S : (feet - sup.gap) * S - y0);
      if (sup.side === 2) ctx.fillRect(x0, (feet + sup.gap) * S, W, y0 + cell.h * S - (feet + sup.gap) * S);
      if (sup.side === 0) ctx.fillRect((c.x + sup.gap) * S, y0, sup.post ? 4 * S : x0 + W - (c.x + sup.gap) * S, cell.h * S);
      if (sup.side === 4) ctx.fillRect(sup.post ? (c.x - sup.gap - 4) * S : x0, y0, sup.post ? 4 * S : (c.x - sup.gap) * S - x0, cell.h * S);
    }
    R.drawBodies(ctx, view as never, [c], 1, true, now);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    if (!i) {
      ctx.fillStyle = '#1c1a17';
      ctx.font = '12px monospace';
      ctx.fillText(PEOPLE[row].name, 4, y0 + 12);
    }
  }
};
draw();
for (const ms of [150, 400, 900, 1600]) setTimeout(draw, ms);
setTimeout(() => (document.title = 'готово'), 1700);
