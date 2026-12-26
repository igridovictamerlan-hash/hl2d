/**
 * Лист «тащат раненого» (sheets/haul.html): столбцы — куда тащит (восемь сторон), ряды — волоком (кадры шага), медик с волокушей, игрок
 * целится и тащит одной рукой, поворот за угол. ?scale= — крупнее, ?rows=0,3 — только эти ряды.
 */
import { Character } from '../entities/Character';
import { EntityRenderer } from '../entities/EntityRenderer';
import { newFall, type FallZone } from '../entities/fall';
import { updateGait } from '../entities/gait';
import { DOWNED } from '../config/tactics';
import type { FactionId } from '../config/factions';
import type { ProfessionId } from '../config/professions';
import type { WeaponId } from '../config/items';

const q = new URLSearchParams(location.search);
const S = Number(q.get('scale') ?? 2.6);
const DT = 1 / 60;
const cols = 8;
interface Row { name: string; who: [FactionId, number, string | null, WeaponId | null]; hurt: [FactionId, number, string | null]; litter?: boolean; aim?: boolean; turn?: boolean; still?: boolean; speed: number; at: number; zone: FallZone }
const cp: Row['who'] = ['cp', 4, null, 'mp7'];
const reb: Row['who'] = ['rebel', 0, 'veteran', 'ak74'];
const ALL: Row[] = [
  { name: 'ВС, шаг 1', who: cp, hurt: ['cp', 2, null], speed: 46, at: 1.5, zone: 'leg' },
  { name: 'ВС, шаг 2', who: cp, hurt: ['cp', 2, null], speed: 46, at: 1.64, zone: 'torso' },
  { name: 'солдат', who: reb, hurt: ['rebel', 0, 'rebel_soldier'], speed: 46, at: 1.76, zone: 'arm' },
  { name: 'стоит', who: reb, hurt: ['citizen', 0, null], speed: 46, at: 2, still: true, zone: 'torso' },
  { name: 'медик', who: ['cwu', 0, 'medic', null], hurt: ['citizen', 0, null], litter: true, speed: 90, at: 1.4, zone: 'torso' },
  { name: 'медик 2', who: ['cwu', 0, 'medic', null], hurt: ['cp', 2, null], litter: true, speed: 90, at: 1.52, zone: 'torso' },
  { name: 'целится', who: reb, hurt: ['rebel', 0, 'rebel_soldier'], aim: true, speed: 40, at: 1.5, zone: 'torso' },
  { name: 'поворот', who: cp, hurt: ['cp', 2, null], turn: true, speed: 46, at: 0, zone: 'torso' },
];
const rows = q.has('rows') ? q.get('rows')!.split(',').map((k) => ALL[Number(k)]) : ALL;
const cell = { w: 62, h: 62 };
const cv = document.createElement('canvas');
cv.width = Math.round(cell.w * S * cols);
cv.height = Math.round(cell.h * S * rows.length);
document.getElementById('sheet')!.append(cv);
const ctx = cv.getContext('2d')!;
const blank = document.createElement('canvas').getContext('2d')!;
let id = 1;
const man = (f: FactionId, rank: number, profession: string | null, isPlayer = false): Character => {
  const c = new Character({ id: id++, faction: f, name: '', cid: '', x: 0, y: 0, isPlayer });
  c.rank = rank;
  c.profession = profession as ProfessionId | null;
  c.visible = true;
  return c;
};

const draw = (): void => rows.forEach((r, row) => {
  for (let i = 0; i < cols; i++) {
    id = 7 + row * 2;
    const R = new EntityRenderer();
    const h = man(r.who[0], r.who[1], r.who[2], !!r.aim);
    h.weapon = r.who[3];
    const t = man(...r.hurt);
    const go0 = (i / 8) * Math.PI * 2;
    // Упал как упал, взялись — и поволокли.
    t.x = -Math.cos(go0) * 18;
    t.y = -Math.sin(go0) * 18;
    t.downedAt = 9;
    t.downedUntil = 29;
    t.downedSpan = 20;
    t.fall = newFall(t, 9, i * 1.3, 60, r.zone);
    t.evacStable = !!r.litter;
    h.dragging = t;
    t.draggedBy = h;
    const end = r.turn ? 0.9 + i * 0.16 : r.at;
    const n = Math.round(end / DT);
    ctx.fillStyle = (i + row) % 2 ? '#8b8678' : '#969182';
    ctx.fillRect(Math.round(i * cell.w * S), Math.round(row * cell.h * S), Math.ceil(cell.w * S), Math.ceil(cell.h * S));
    for (let k = 0; k <= n; k++) {
      const s = k * DT;
      const go = r.turn ? (s < 0.9 ? 0 : Math.min(Math.PI / 2, (s - 0.9) * 6)) : go0;
      const v = r.still && s > end - 0.5 ? 0 : r.speed;
      h.wantX = Math.cos(go) * v;
      h.wantY = Math.sin(go) * v;
      h.aiming = !!r.aim;
      h.facing = r.aim ? go + Math.PI * 0.75 : go;
      h.prevX = h.x;
      h.prevY = h.y;
      t.prevX = t.x;
      t.prevY = t.y;
      h.x += h.wantX * DT;
      h.y += h.wantY * DT;
      const d = Math.hypot(t.x - h.x, t.y - h.y);
      if (d > DOWNED.dragDist) {
        const u = (d - DOWNED.dragDist) / d;
        t.x -= (t.x - h.x) * u;
        t.y -= (t.y - h.y) * u;
      }
      updateGait(h, h.wantX * DT, h.wantY * DT, DT);
      const mx = (h.x + t.x) / 2;
      const my = (h.y + t.y) / 2;
      const view = { left: mx - (i + 0.5) * cell.w, top: my - (row + 0.55) * cell.h, scale: S, width: cv.width, height: cv.height };
      R.drawBodies(k === n ? ctx : blank, view as never, [h, t], 1, true, 10 + s);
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
