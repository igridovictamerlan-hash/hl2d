/**
 * Лист боевых поз (sheets/combat.html): присед, шаг вприсядку, стойки, удары и попадания — по кадрам, как их рисует игра.
 * ?part=crouch|sneak|down|up|aim|shoot|fists|baton|blade|block|hit|guard|evade|throw — раздел (или школа боя: street, boxing,
 * karate, sambo, army — все её приёмы), ?rows=0,4 — только эти ряды, ?scale= — крупнее,
 * ?move= — курс хода и ?face= — куда смотрит, градусы. Каждая клетка — своя история персонажа: кадры идут подряд, как в игре.
 */
import { Character } from '../entities/Character';
import { EntityRenderer } from '../entities/EntityRenderer';
import { updateGait } from '../entities/gait';
import { CHARACTER } from '../config/entities';
import { MELEE, type MeleeStyle, type StrikeDef } from '../config/melee';
import { SCHOOLS, type School } from '../config/martial';
import type { FactionId } from '../config/factions';
import type { ProfessionId } from '../config/professions';
import type { WeaponId } from '../config/items';

const q = new URLSearchParams(location.search);
const S = Number(q.get('scale') ?? 2.6);
const part = q.get('part') ?? 'crouch';
const RAD = Math.PI / 180;
const course = Number(q.get('move') ?? 0) * RAD;
const face = q.has('face') ? Number(q.get('face')) * RAD : null;
interface Who { name: string; faction: FactionId; rank: number; profession: ProfessionId | null; weapon: WeaponId | null }
const who = (name: string, faction: FactionId, rank: number, profession: string | null, weapon: string | null): Who =>
  ({ name, faction, rank, profession: profession as ProfessionId | null, weapon: weapon as WeaponId | null });
const ALL: Who[] = [
  who('житель', 'citizen', 0, null, null),
  who('ВС, дубинка', 'cp', 2, null, 'stunstick'),
  who('ВС, пистолет', 'cp', 4, null, 'usp'),
  who('ВС, MP7', 'cp', 8, null, 'mp7'),
  who('солдат, АК', 'rebel', 0, 'veteran', 'ak74'),
  who('Легион, ИВЛ', 'ota', 0, 'ota_alpha', 'ar2'),
  who('бандит, нож', 'citizen', 0, 'bandit', 'knife'),
];
const pickRows = (d: string): Who[] => (q.get('rows') ?? d).split(',').map((k) => ALL[Number(k)]);
const VIEWS = [0, 45, 90, 135, 180, 225, 270, 315].map((a) => a * RAD);
const cols = 8;
const NOW = 10;
const DT = 1 / 60;

/** Ряд: подпись, кто, куда смотрит в столбце i, ход персонажа: step(c, t) — на каждый кадр до end(i) с. */
interface Row { name: string; who: Who; face: (i: number) => number; end: (i: number) => number; step?: (c: Character, t: number, i: number) => void }
const rows: Row[] = [];
const still = (): number => 1;
const dirs = [0, 45, 90, 225, 270].map((a) => a * RAD);

/** Удар n стиля: начат в момент 0, кадры — поровну на замах, удар и отход. */
const strike = (style: MeleeStyle, n: number, w: Who, a: number, s: StrikeDef = MELEE.styles[style][n]): Row => {
  const len = s.windup + s.recover;
  return {
    name: s.name, who: w, face: () => a, end: (i) => 0.5 + (i / (cols - 1)) * len * 0.98,
    step: (c, t) => {
      c.melee.engaged = true;
      if (t >= 0.5 && !c.melee.attack) c.melee.attack = { strike: s, style, start: NOW + 0.5, at: NOW + 0.5 + s.windup, end: NOW + 0.5 + len, ang: a, broken: false, hit: false } as never;
    },
  };
};
if (part === 'crouch' || part === 'aim') {
  for (const w of pickRows(part === 'aim' ? '1,2,3,4,5' : '0,1,2,3,4,5')) rows.push({ name: w.name, who: w, face: (i) => VIEWS[i], end: still, step: (c) => { c.crouch = part === 'crouch'; c.aiming = part === 'aim' || q.has('aim'); } });
} else if (part === 'sneak') {
  for (const w of pickRows('0,3,4')) {
    rows.push({
      name: w.name, who: w, face: () => face ?? course, end: (i) => 1 + (i / cols) * (Number(q.get('len') ?? 40) / CHARACTER.walkSpeed),
      step: (c) => { c.crouch = true; c.aiming = face !== null; c.wantX = Math.cos(course) * CHARACTER.walkSpeed; c.wantY = Math.sin(course) * CHARACTER.walkSpeed; },
    });
  }
} else if (part === 'down' || part === 'up') {
  for (const w of pickRows('0,4')) for (const a of [0, Math.PI / 2, Math.PI / 4]) rows.push({ name: w.name, who: w, face: () => a, end: (i) => 0.5 + (i / (cols - 1)) * 0.32, step: (c, t) => { c.crouch = t < 0.5 ? part === 'up' : part === 'down'; } });
} else if (part === 'shoot') {
  for (const w of pickRows('2,3,4')) for (const a of [0, Math.PI / 2]) {
    rows.push({ name: w.name, who: w, face: () => a, end: (i) => 0.5 + i * 0.05, step: (c, t) => { c.aiming = true; c.crouch = q.has('low'); c.recoil = t < 0.5 ? 0 : Math.max(0, 6 - (t - 0.5) * 18); } });
  }
} else if (part === 'fists' || part === 'baton' || part === 'blade' || part === 'butt') {
  const w = part === 'fists' ? ALL[0] : part === 'baton' ? ALL[1] : part === 'blade' ? ALL[6] : ALL[4];
  const list = MELEE.styles[part as MeleeStyle];
  for (let n = 0; n < list.length; n++) for (const a of face !== null ? [face] : [0, Math.PI / 2]) rows.push(strike(part as MeleeStyle, n, w, a));
} else if (part in SCHOOLS) {
  const S0 = SCHOOLS[part as School];
  const all = [...new Set([...S0.combos.flat(), S0.counter, ...S0.moves.flatMap((m) => m.chain)])];
  for (const s of all) for (const a of face !== null ? [face] : [0, Math.PI / 2]) rows.push(strike('fists', 0, part === 'army' ? { ...ALL[1], weapon: null } : ALL[0], a, s));
} else if (part === 'evade' || part === 'throw') {
  const mode = part;
  for (const side of [1, -1] as const) for (const a of [0, Math.PI / 2]) {
    rows.push({ name: mode === 'evade' ? (side > 0 ? 'отклон' : 'нырок') : side > 0 ? 'через бедро' : 'в ноги', who: ALL[0], face: () => a, end: (i) => 0.5 + (i / (cols - 1)) * (mode === 'evade' ? 0.3 : 0.44) * 0.98, step: (c, t) => {
      const m = c.melee;
      m.engaged = true;
      if (t < 0.5 || m.evade || m.flight) return;
      if (mode === 'evade') {
        m.evadeAt = NOW + 0.5;
        m.evade = NOW + 0.8;
        m.evadeSide = side;
      } else m.flight = { x0: c.x, y0: c.y, x1: c.x, y1: c.y, at: NOW + 0.5, until: NOW + 0.94, h: side > 0 ? 17 : 10, by: c, strike: side > 0 ? SCHOOLS.sambo.counter : SCHOOLS.sambo.moves[1].chain[0], turn: 1, mul: 1, finish: 0 };
    } });
  }
} else if (part === 'guard' || part === 'block') {
  for (const w of pickRows('0,1,6')) rows.push({ name: w.name, who: w, face: (i) => VIEWS[i], end: still, step: (c, t) => { c.melee.engaged = true; c.melee.block = part === 'block' && t > 0.6; c.melee.blockSince = NOW + 0.6; } });
} else if (part === 'hit') {
  for (const w of pickRows('0,4')) for (const a of dirs.slice(0, 3)) {
    rows.push({ name: w.name, who: w, face: () => a, end: (i) => 0.5 + (i / (cols - 1)) * 0.42, step: (c, t) => {
      c.melee.engaged = !w.weapon;
      if (t < 0.5 || c.melee.struckAt === NOW + 0.5) return;
      c.melee.struckAt = NOW + 0.5;
      c.melee.struckAng = a + Math.PI;
      c.melee.struckPow = 1;
      c.lastHurt = NOW + 0.5;
      c.hurtAng = a + Math.PI;
      c.hurtPower = 30;
    } });
  }
}

const cell = { w: 56, h: 46 };
const cv = document.createElement('canvas');
cv.width = Math.round(cell.w * S * cols);
cv.height = Math.round(cell.h * S * rows.length);
document.getElementById('sheet')!.append(cv);
const ctx = cv.getContext('2d')!;
const view = { left: 0, top: 0, scale: S, width: cv.width, height: cv.height, right: cv.width / S, bottom: cv.height / S };
const blank = document.createElement('canvas').getContext('2d')!;

/** Спрайты готовятся понемногу (пока — прежний кадр пешки): лист рисуется несколько раз. */
const draw = (): void => rows.forEach((r, row) => {
  const R = new EntityRenderer();
  for (let i = 0; i < cols; i++) {
    const x = (i + 0.5) * cell.w;
    const y = (row + 0.5) * cell.h + 2;
    ctx.fillStyle = (i + row) % 2 ? '#8b8678' : '#969182';
    ctx.fillRect(i * cell.w * S, row * cell.h * S, cell.w * S, cell.h * S);
    const c = new Character({ id: 7 + row, faction: r.who.faction, name: '', cid: '', x, y });
    c.rank = r.who.rank;
    c.profession = r.who.profession;
    c.weapon = r.who.weapon;
    c.facing = r.face(i);
    const end = r.end(i);
    const n = Math.round(end / DT);
    for (let k = 0; k <= n; k++) {
      const t = end - (n - k) * DT;
      r.step?.(c, t, i);
      updateGait(c, c.wantX * DT, c.wantY * DT, DT);
      c.prevX = c.x;
      c.prevY = c.y;
      R.drawBodies(k === n ? ctx : blank, view as never, [c], 1, true, NOW + t);
    }
    ctx.fillStyle = '#1c1a17';
    ctx.font = '12px monospace';
    ctx.fillText(i ? `${end.toFixed(2)}` : r.name, i * cell.w * S + 4, row * cell.h * S + 12);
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
