/**
 * Лист «в наручниках» (sheets/cuffs.html): столбцы — куда идут или смотрят (восемь сторон), ряды — застёгивают, ведут (кадры
 * шага, толчок), стоят, на коленях, снимают. ?scale= — крупнее, ?rows=0,3 — только эти ряды, ?ahead= — место задержанного.
 */
import { Character } from '../entities/Character';
import { EntityRenderer } from '../entities/EntityRenderer';
import { updateGait } from '../entities/gait';
import { CUSTODY } from '../config/cuffs';
import { LAW } from '../config/law';
import type { FactionId } from '../config/factions';
import type { ProfessionId } from '../config/professions';
import type { WeaponId } from '../config/items';

const q = new URLSearchParams(location.search);
const S = Number(q.get('scale') ?? 2.6);
const ahead = Number(q.get('ahead') ?? LAW.escortHold.ahead);
const aside = LAW.escortHold.side;
const DT = 1 / 60;
const cols = 8;
type Who = [FactionId, number, string | null, WeaponId | null];
interface Row { name: string; who: Who; held: Who; act: 'fit' | 'lead' | 'stand' | 'kneel' | 'off' | 'alone'; at: number; bound?: number; push?: boolean }
const cp: Who = ['cp', 4, null, 'mp7'];
const cop: Who = ['cp', 2, null, 'usp'];
const thug: Who = ['citizen', 0, 'bandit', null];
const reb: Who = ['rebel', 0, 'veteran', 'ak74'];
const man0: Who = ['citizen', 0, null, null];
const ALL: Row[] = [
  { name: 'руки назад', who: thug, held: man0, act: 'fit', at: 1, bound: 0.5 },
  { name: 'застёгивает', who: cp, held: ['rebel', 0, 'rebel_soldier', null], act: 'fit', at: 1, bound: 1 },
  { name: 'ведёт, шаг 1', who: cp, held: man0, act: 'lead', at: 1.5 },
  { name: 'ведёт, шаг 2', who: cop, held: ['cwu', 0, 'loader', null], act: 'lead', at: 1.62 },
  { name: 'ведёт, шаг 3', who: thug, held: ['cp', 2, null, null], act: 'lead', at: 1.74 },
  { name: 'толчок', who: reb, held: man0, act: 'lead', at: 1.5, push: true },
  { name: 'стоят', who: cp, held: ['citizen', 0, 'bandit', null], act: 'stand', at: 1.5 },
  { name: 'на коленях', who: thug, held: man0, act: 'kneel', at: 1.5 },
  { name: 'снимает', who: thug, held: ['cp', 2, null, null], act: 'off', at: 1 },
];
const rows = q.has('rows') ? q.get('rows')!.split(',').map((k) => ALL[Number(k)]) : ALL;
const cell = { w: 62, h: 60 };
const cv = document.createElement('canvas');
cv.width = Math.round(cell.w * S * cols);
cv.height = Math.round(cell.h * S * rows.length);
document.getElementById('sheet')!.append(cv);
const ctx = cv.getContext('2d')!;
const blank = document.createElement('canvas').getContext('2d')!;
let id = 1;
const man = ([f, rank, profession, weapon]: Who): Character => {
  const c = new Character({ id: id++, faction: f, name: '', cid: '', x: 0, y: 0, isPlayer: false });
  c.rank = rank;
  c.profession = profession as ProfessionId | null;
  c.weapon = weapon;
  c.visible = true;
  return c;
};

const draw = (): void => rows.forEach((r, row) => {
  for (let i = 0; i < cols; i++) {
    id = 7 + row * 2;
    const R = new EntityRenderer();
    const h = man(r.who);
    const p = man(r.held);
    const go = (i / 8) * Math.PI * 2;
    const fx = Math.cos(go);
    const fy = Math.sin(go);
    const near = r.act === 'fit' || r.act === 'off' || r.act === 'kneel';
    const a = near ? CUSTODY.fit.close : ahead;
    p.x = fx * a - (near ? 0 : fy * aside.x);
    p.y = fy * a + (near ? 0 : fx * aside.y);
    p.law.phase = 'cuffed';
    p.law.handler = h;
    p.bound = r.act === 'fit' ? r.bound! : 1;
    p.kneeling = p.law.parked = r.act === 'kneel' || r.act === 'off';
    if (r.act === 'fit' || r.act === 'off') h.cuffing = p;
    else if (r.act !== 'kneel') h.leading = p;
    const n = Math.round(r.at / DT);
    const v = r.act === 'lead' ? 72 : 0;
    ctx.fillStyle = (i + row) % 2 ? '#8b8678' : '#969182';
    ctx.fillRect(Math.round(i * cell.w * S), Math.round(row * cell.h * S), Math.ceil(cell.w * S), Math.ceil(cell.h * S));
    // Толчок — на последнем кадре: время мира такое, чтобы он пришёлся на середину.
    const E = CUSTODY.push;
    const t0 = 100 - (((100 + r.at + p.pid * 1.37) % E.every) - (r.push ? E.time / 2 : E.time * 2));
    for (let k = 0; k <= n; k++) {
      for (const c of [h, p]) {
        c.wantX = fx * v;
        c.wantY = fy * v;
        c.facing = go;
        c.prevX = c.x;
        c.prevY = c.y;
        c.x += c.wantX * DT;
        c.y += c.wantY * DT;
        updateGait(c, c.wantX * DT, c.wantY * DT, DT);
      }
      const mx = (h.x + p.x) / 2;
      const my = (h.y + p.y) / 2;
      const view = { left: mx - (i + 0.5) * cell.w, top: my - (row + 0.55) * cell.h, scale: S, width: cv.width, height: cv.height };
      R.drawBodies(k === n ? ctx : blank, view as never, [h, p], 1, true, t0 + k * DT);
    }
    ctx.fillStyle = '#1c1a17';
    ctx.font = '12px monospace';
    ctx.fillText(i ? String(i * 45) : r.name, i * cell.w * S + 4, row * cell.h * S + 12);
  }
});
draw();
let left = 5;
const again = (): void => {
  draw();
  if (--left > 0) setTimeout(again, 150);
  else document.title = 'готово';
};
setTimeout(again, 150);
