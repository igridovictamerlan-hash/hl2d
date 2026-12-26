/**
 * Лист ремонтов (sheets/renovations.html, config/renovations.ts): по дому на каждый ремонт — макетом, как в игре, без света.
 * ?only=navy,news — только эти, ?kind=house|dorm|villa|shop|cafe|civic — только такие дома, ?ids=12,40 — дома по номеру,
 * ?scale= — крупнее, ?max= — больше домов на ремонт, ?plan=1 — рядом чертёж, ?seed= — другой город.
 */
import { RENOVATIONS, type RenoId } from '../config/renovations';
import { furnishMap } from '../world/furnish';
import { generateCity } from '../world/generator/CityGenerator';
import { drawHouse, drawSun } from '../world/interior/house';
import { House, TS } from '../world/interior/model';
import { drawPlan } from '../world/interior/plan';
import { RoofLayer } from '../world/RoofLayer';
import { computeWindows } from '../world/windows';
import { joinWindows } from '../world/facadeWindows';

const q = new URLSearchParams(location.search);
const list = (k: string) => (q.get(k) ? q.get(k)!.split(',') : null);
const S = Number(q.get('scale') ?? 2);
const max = Number(q.get('max') ?? 1);
const map = generateCity(Number(q.get('seed') ?? 1096));
const shop = furnishMap(map);
const KINDS = list('kind') ?? ['house', 'shop', 'cafe', 'dorm', 'villa', 'civic', 'canteen'];
const ids = list('ids')?.map(Number);
const roofs = new RoofLayer(map);
const windows = joinWindows(map, roofs, computeWindows(map));
const houses = roofs.list.filter((b) => (ids ? ids.includes(b.id) : KINDS.includes(b.kind)));
const root = document.getElementById('sheet')!;

function card(H: House, title: string): void {
  const el = root.appendChild(document.createElement('div'));
  el.className = 'card';
  el.appendChild(document.createElement('div')).textContent = title;
  const row = el.appendChild(document.createElement('span'));
  row.style.cssText = 'display:flex;gap:6px';
  for (const paint of q.get('plan') ? [drawHouse, drawPlan] : [drawHouse]) {
    const c = row.appendChild(document.createElement('canvas'));
    const { x0, y0, x1, y1 } = H.b;
    c.width = (x1 - x0 + 1) * TS * S;
    c.height = (y1 - y0 + 1) * TS * S;
    const g = c.getContext('2d')!;
    g.setTransform(S, 0, 0, S, -x0 * TS * S, -y0 * TS * S);
    paint(g, H);
    if (paint === drawHouse) drawSun(g, H);
  }
}

const name = (id: RenoId) => RENOVATIONS[id].name;
const idOf = new Map(Object.entries(RENOVATIONS).map(([k, r]) => [r, k as RenoId]));
const want = (list('only') as RenoId[] | null) ?? (Object.keys(RENOVATIONS) as RenoId[]);
const seen = new Map<RenoId, number>();
const t = performance.now();
let n = 0;
for (const b of houses.sort((p, r) => p.tiles.length - r.tiles.length)) {
  if (!ids && want.every((id) => (seen.get(id) ?? 0) >= max)) break;
  // Мелочь и глухая застройка — мимо.
  if (!ids && (b.tiles.length < 40 || !b.doors.length)) continue;
  const H = new House(map, b, windows, shop);
  const have = [...new Set([H.reno.base, ...H.reno.flats.map((f) => f.reno)])].map((r) => idOf.get(r)!);
  const hit = have.find((id) => want.includes(id) && (seen.get(id) ?? 0) < max);
  if (!ids && !hit) continue;
  for (const id of have) seen.set(id, (seen.get(id) ?? 0) + 1);
  card(H, `№ ${b.id} ${b.kind}/${b.district} — ${have.map((id) => `${id}: ${name(id)}`).join('; ')}`);
  n++;
}
document.title = `Ремонты: ${n} домов за ${Math.round(performance.now() - t)} мс`;
