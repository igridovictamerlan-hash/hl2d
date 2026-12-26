/**
 * Лист походки и хвата оружия (sheets/gait.html): ряды — кто и как идёт, столбцы — восемь сторон (или кадры цикла),
 * как их рисует игра. ?part=run|walk|cycle|aim|strafe|carry|reload — раздел, ?rows=0,4 — только эти ряды, ?scale= — крупнее, ?move= — курс цикла, градусы.
 */
import { Character } from '../entities/Character';
import { EntityRenderer } from '../entities/EntityRenderer';
import { updateGait } from '../entities/gait';
import { CHARACTER } from '../config/entities';
import type { FactionId } from '../config/factions';
import type { ProfessionId } from '../config/professions';
import { WEAPONS, type WeaponId } from '../config/items';

const q = new URLSearchParams(location.search);
const S = Number(q.get('scale') ?? 2.6);
const part = q.get('part') ?? 'run';
const course = (Number(q.get('move') ?? 45) * Math.PI) / 180;
interface Who { name: string; faction: FactionId; rank: number; profession: ProfessionId | null; weapon: WeaponId | null }
const who = (name: string, faction: FactionId, rank: number, profession: string | null, weapon: string | null): Who =>
  ({ name, faction, rank, profession: profession as ProfessionId | null, weapon: weapon as WeaponId | null });
const ALL: Who[] = [
  who('житель', 'citizen', 0, null, null),
  who('ВС, дубинка', 'cp', 2, null, 'stunstick'),
  who('ВС, пистолет', 'cp', 4, null, 'usp'),
  who('ВС, MP7', 'cp', 8, null, 'mp7'),
  who('солдат, АК', 'rebel', 0, 'veteran', 'ak74'),
  who('солдат, дробовик', 'rebel', 0, 'soldier', 'spas12'),
  who('Легион, ИВЛ', 'ota', 0, 'ota_alpha', 'ar2'),
  who('снайпер', 'rebel', 0, 'veteran', 'sniper'),
  who('РПГ', 'rebel', 0, 'veteran', 'rpg'),
];
const only = q.get('rows');
const PEOPLE = only ? only.split(',').map((k) => ALL[Number(k)]) : ALL;
const cell = { w: 56, h: 46 };
const cols = 8;
const cv = document.createElement('canvas');
cv.width = cell.w * S * cols;
cv.height = cell.h * S * PEOPLE.length;
document.getElementById('sheet')!.append(cv);
const ctx = cv.getContext('2d')!;
const view = { left: 0, top: 0, scale: S, width: cv.width, height: cv.height, right: cv.width / S, bottom: cv.height / S };
const R = new EntityRenderer();

/** Спрайты готовятся асинхронно (пока — прежний кадр пешки): рисуем несколько раз, пока все не готовы. */
const draw = (): void => PEOPLE.forEach((p, row) => {
  for (let i = 0; i < cols; i++) {
    const x = (i + 0.5) * cell.w;
    const y = (row + 0.5) * cell.h + 2;
    ctx.fillStyle = (i + row) % 2 ? '#8b8678' : '#969182';
    ctx.fillRect(i * cell.w * S, row * cell.h * S, cell.w * S, cell.h * S);
    const c = new Character({ id: 7 + row, faction: p.faction, name: '', cid: '', x, y });
    c.rank = p.rank;
    c.profession = p.profession;
    c.weapon = p.weapon;
    const ang = part === 'cycle' ? course : (i / cols) * Math.PI * 2;
    const moving = part === 'run' || part === 'walk' || part === 'cycle' || part === 'strafe';
    const sp = part === 'run' || (part === 'cycle' && q.get('gait') !== 'walk') ? CHARACTER.runSpeed : CHARACTER.walkSpeed;
    c.facing = part === 'strafe' ? 0 : ang;
    c.aiming = part === 'aim' || part === 'strafe';
    if (moving) {
      c.wantX = Math.cos(ang) * sp;
      c.wantY = Math.sin(ang) * sp;
      if (p.weapon && sp === CHARACTER.runSpeed) c.lowered = 1;
    }
    for (let t = 0; t < 120; t++) updateGait(c, c.wantX / 60, c.wantY / 60, 1 / 60);
    const len = sp === CHARACTER.runSpeed ? 84 : 56;
    c.stride = part === 'cycle' ? ((i + 0.5) / cols) * len : len * 0.32;
    if (part === 'reload' && p.weapon) c.reloadUntil = 10 + (1 - (i + 0.5) / cols) * (WEAPONS[p.weapon].reload ?? 0);
    if (part === 'reload') c.view = Number(q.get('view') ?? 0);
    c.prevX = c.x;
    c.prevY = c.y;
    R.drawBodies(ctx, view as never, [c], 1, true, 10);
    ctx.fillStyle = '#1c1a17';
    ctx.font = '12px monospace';
    if (!i) ctx.fillText(p.name, 4, row * cell.h * S + 12);
  }
});
draw();
for (const ms of [150, 400, 900, 1600]) setTimeout(draw, ms);
setTimeout(() => (document.title = 'готово'), 1700);
