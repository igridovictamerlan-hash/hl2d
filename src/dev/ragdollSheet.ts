/**
 * Лист падений (sheets/ragdoll.html): каждый ряд — одно падение по кадрам (время под кадром), ниже — как ложатся тела
 * с разным seed. ?scale= — крупнее, ?cases=a,b — только эти ряды, ?poses=n — только позы с n-й.
 */
import { colorsOf } from '../config/factions';
import type { PawnLook } from '../entities/PawnRenderer';
import { drawPawnSprite } from '../entities/PawnCache';
import { drawDoll } from '../entities/dolls';
import { pushOf, type Fall, type FallZone } from '../entities/fall';
import type { ProfessionId } from '../config/professions';
import type { FactionId } from '../config/factions';

const q = new URLSearchParams(location.search);
const S = Number(q.get('scale') ?? 2.4);
const TIMES = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.75, 1, 1.8];

const look = (faction: FactionId, rank: number, profession: ProfessionId | null, seed: number): PawnLook => ({ faction, rank, color: colorsOf(faction, rank).color, seed, profession });
const WHO: [string, PawnLook, number][] = [
  ['житель', look('citizen', 0, null, 11), 1],
  ['ВС', look('cp', 1, null, 5), 1],
  ['повстанец', look('rebel', 1, 'rebel' as ProfessionId, 21), 1],
  ['легионер', look('ota', 0, 'ota' as ProfessionId, 3), 1.125],
];

const fall = (o: Partial<Fall>): Fall => ({ at: 0, ang: 0, push: pushOf(30), vx: 0, vy: 0, zone: 'torso', faint: false, dir: 'S', low: false, size: 1, seed: 1, weapon: 'ak74', jolts: [], ...o });
const CASES: [string, number, Partial<Fall>][] = [
  ['пистолет в грудь →', 1, { push: pushOf(18), dir: 'S', seed: 3 }],
  ['автомат в грудь ←', 2, { push: pushOf(35), ang: Math.PI, dir: 'E', seed: 4 }],
  ['снайпер в голову →', 0, { push: pushOf(100), zone: 'head', dir: 'W', seed: 5 }],
  ['в ногу на бегу →', 2, { push: pushOf(30), ang: Math.PI * 0.9, zone: 'leg', vx: 170, dir: 'E', seed: 6 }],
  ['в спину на бегу ↑', 1, { push: pushOf(35), ang: -Math.PI / 2, vy: -150, dir: 'N', seed: 7 }],
  ['взрыв ↙', 0, { push: 230, ang: 2.4, zone: 'blast', dir: 'S', seed: 8 }],
  ['истёк кровью', 1, { push: 0, faint: true, ang: 2, dir: 'S', seed: 9 }],
  ['легионер, дробь →', 3, { push: pushOf(90), dir: 'W', seed: 10, size: 1.125 }],
];

const cell = 160;
const rowH = 126;
const cv = document.createElement('canvas');
const poses = 24;
const cols = 5;
const only = q.has('poses');
const per = Math.ceil(TIMES.length / cols);
const list = q.has('cases') ? q.get('cases')!.split(',').map((k) => CASES[Number(k)]) : CASES;
cv.width = cell * cols;
cv.height = rowH * ((only ? 0 : list.length * per) + Math.ceil((poses * WHO.length) / cols)) + 20;
document.getElementById('sheet')!.append(cv);
const ctx = cv.getContext('2d')!;
const ms = { n: 0, t: 0 };

function at(i: number, j: number, f: Fall, who: PawnLook, t: number, label: string): void {
  const x = (i + 0.5) * cell;
  const y = (j + 0.5) * rowH;
  ctx.fillStyle = (i + j) % 2 ? '#8b8678' : '#969182';
  ctx.fillRect(i * cell, j * rowH, cell, rowH);
  ctx.strokeStyle = 'rgba(0,0,0,0.25)';
  // Хитбокс лежащего.
  const side = Math.cos(f.ang) >= 0 ? 1 : -1;
  ctx.strokeRect(x + (side > 0 ? -11.3 : -16.1) * S, y - 6.4 * S, 27.4 * S, 12.8 * S);
  if (t < 0) drawPawnSprite(ctx, who, x, y, S * 0.748, f.dir);
  else {
    const a = performance.now();
    drawDoll(ctx, f, who, x, y, S, 0, 0, t, null, false, f.weapon);
    ms.t += performance.now() - a;
    ms.n++;
  }
  ctx.fillStyle = '#1c1a17';
  ctx.font = '11px monospace';
  ctx.fillText(label, i * cell + 4, j * rowH + 12);
}

let row = 0;
if (!only) for (const [name, w, o] of list) {
  const f = fall({ ...o, size: WHO[w][2] });
  // Кадры — по ходу времени, как в игре.
  let i = 0;
  for (let t = 0; t <= 2 && i < TIMES.length; t += 1 / 60) {
    if (t + 1e-6 >= TIMES[i]) {
      at(i % cols, row + Math.floor(i / cols), f, WHO[w][1], t, i ? `${TIMES[i].toFixed(2)} с` : name);
      i++;
    } else if (t > 0) drawDoll(document.createElement('canvas').getContext('2d')!, f, WHO[w][1], 0, 0, 1, 0, 0, t, null, false, null);
  }
  row += per;
}
let n = 0;
if (only) scrollTo(0, Number(q.get('poses')) / cols * rowH);
for (const [name, l, size] of WHO) for (let k = 0; k < poses; k++, n++) {
  const dirs = ['S', 'E', 'N', 'W'] as const;
  const zones: FallZone[] = ['torso', 'head', 'torso', 'arm', 'leg', 'blast'];
  const f = fall({ seed: 100 + n * 7, dir: dirs[k % 4], ang: (k * 2.399) % (Math.PI * 2), zone: zones[k % 6], push: pushOf(15 + (k % 5) * 18), size, vx: k % 3 === 0 ? 140 : 0 });
  at(n % cols, row + Math.floor(n / cols), f, l, 10, k ? f.zone : name);
}
(window as unknown as { dollMs: unknown }).dollMs = ms;
document.title = `Падение: ${(ms.t / ms.n).toFixed(3)} мс на кадр`;
