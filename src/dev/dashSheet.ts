/**
 * Лист приёмов (sheets/dash.html): каждый ряд — один рывок, подкат или нырок по кадрам, как его рисует игра; рамки —
 * хитбоксы (systems/hitbox.ts). ?scale= — крупнее, ?cases=a,b — только эти ряды, ?box=0 — без рамок.
 */
import { Character } from '../entities/Character';
import { EntityRenderer } from '../entities/EntityRenderer';
import { viewOf } from '../entities/gait';
import { HITBOX } from '../config/hitbox';
import { DASH, type DashKind } from '../config/dash';
import type { FactionId } from '../config/factions';
import type { ProfessionId } from '../config/professions';
import type { WeaponId } from '../config/items';
import type { PawnDir } from '../entities/PawnRenderer';

const q = new URLSearchParams(location.search);
const S = Number(q.get('scale') ?? 2.6);
const boxes = q.get('box') !== '0';
const COLS = 8;
const E = 0;
const W = Math.PI;
const N = -Math.PI / 2;
const D = Math.PI / 2;
interface Who { faction: FactionId; rank: number; profession: ProfessionId | null; weapon: WeaponId | null }
const CP: Who = { faction: 'cp', rank: 8, profession: null, weapon: 'mp7' };
const OTA: Who = { faction: 'ota', rank: 0, profession: 'ota_alpha' as ProfessionId, weapon: 'ar2' as WeaponId };
const REB: Who = { faction: 'rebel', rank: 0, profession: 'veteran' as ProfessionId, weapon: 'ak74' };
const CIT: Who = { faction: 'citizen', rank: 0, profession: null, weapon: null };
/** Ряд: подпись, приём, куда, кто, куда целится (иначе — по ходу). */
const CASES: [string, DashKind, number, Who, number?][] = [
  ['рывок →', 'dash', E, CP],
  ['рывок ←, целясь вправо', 'dash', W, REB, E],
  ['подкат →', 'slide', E, REB],
  ['подкат ←', 'slide', W, CP],
  ['подкат →, целясь назад', 'slide', E, OTA, W],
  ['подкат ↓', 'slide', D, REB],
  ['подкат ↑', 'slide', N, CP],
  ['нырок →', 'dive', E, REB],
  ['нырок ←', 'dive', W, CP],
  ['нырок ↘', 'dive', 0.7, OTA],
  ['нырок ↓', 'dive', D, REB],
  ['нырок ↑', 'dive', N, CP],
  ['нырок →, без оружия', 'dive', E, CIT],
  ['подкат ←, без оружия', 'slide', W, CIT],
];

const list = q.has('cases') ? q.get('cases')!.split(',').map((k) => CASES[Number(k)]) : CASES;
const cw = 58 * S;
const ch = 46 * S;
const cv = document.createElement('canvas');
cv.width = cw * COLS;
cv.height = ch * list.length;
document.getElementById('sheet')!.append(cv);
const ctx = cv.getContext('2d')!;
const view = { left: 0, top: 0, scale: S, width: cv.width, height: cv.height, right: cv.width / S, bottom: cv.height / S };
const R = new EntityRenderer();
const dirOf = (a: number): PawnDir => (Math.abs(Math.cos(a)) >= Math.abs(Math.sin(a)) ? (Math.cos(a) >= 0 ? 'E' : 'W') : Math.sin(a) >= 0 ? 'S' : 'N');

/** Спрайты готовятся понемногу (пока — прежний кадр пешки): лист рисуется несколько раз. */
const draw = (): void => list.forEach(([name, kind, ang, who, aim], row) => {
  const M = DASH.moves[kind];
  const rest = M.rest * 0.6;
  for (let i = 0; i < COLS; i++) {
    const x = (i + 0.5) * 58;
    const y = (row + 0.5) * 46 + 2;
    ctx.fillStyle = (i + row) % 2 ? '#8b8678' : '#969182';
    ctx.fillRect(i * cw, row * ch, cw, ch);
    const c = new Character({ id: 7 + row, faction: who.faction, name: '', cid: '', x, y });
    c.rank = who.rank;
    c.profession = who.profession;
    c.weapon = who.weapon;
    c.facing = aim ?? ang;
    const t = (i / (COLS - 1)) * (M.time + rest) * 0.98;
    c.dash = { kind, dx: Math.cos(ang), dy: Math.sin(ang), ang, v0: M.v0, v1: M.v1, time: M.time, rest, t, pvx: 0, pvy: 0, puff: 0 };
    c.crouch = kind !== 'dash';
    c.gaitVx = c.vx = Math.cos(ang) * 180;
    c.gaitVy = c.vy = Math.sin(ang) * 180;
    c.stride = i * 9;
    c.bodyDir = dirOf(kind === 'dash' && aim === undefined ? ang : c.facing);
    c.view = c.legView = viewOf(kind === 'dash' && aim === undefined ? ang : c.facing, 0, 0);
    R.drawBodies(ctx, view as never, [c], 1, true, 10);
    if (boxes && kind !== 'dash') {
      const H = HITBOX[kind];
      const side = Math.abs(c.dash.dx) >= Math.abs(c.dash.dy);
      for (const p of side ? H.side : H.up) {
        const fx = side && c.dash.dx < 0;
        const fy = !side && kind === 'dive' && c.dash.dy > 0;
        ctx.strokeStyle = p.zone === 'head' ? '#ff4040' : p.zone === 'torso' ? '#ffe040' : '#40c0ff';
        ctx.lineWidth = 1;
        ctx.strokeRect((x + (fx ? -p.x1 : p.x0)) * S, (y + (fy ? -p.y1 : p.y0)) * S, (p.x1 - p.x0) * S, (p.y1 - p.y0) * S);
      }
    }
    ctx.fillStyle = '#1c1a17';
    ctx.font = '11px monospace';
    ctx.fillText(i ? `${t.toFixed(2)} с` : name, i * cw + 4, row * ch + 12);
  }
});
draw();
let left = 6;
const again = (): void => {
  draw();
  if (--left > 0) setTimeout(again, 120);
  else document.title = 'готово';
};
setTimeout(again, 120);
