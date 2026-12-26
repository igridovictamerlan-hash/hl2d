/**
 * Лист оружия (sheets/weapons.html): ?part=models — модели крупно, states — затвор отведён, магазин вынут, выстрел; hands —
 * в руках по восьми сторонам, fire — выстрел по кадрам, reload — перезарядка по кадрам, hitbox — части тела поверх пешек.
 * ?only=ar2,m4a4 — только эти, ?scale= — крупнее, ?bg= — фон.
 */
import { WEAPONS, type WeaponId } from '../config/items';
import { GUN_ACTION, WEAPON_SPRITES } from '../config/weaponSprites';
import { gunBounds, paintGun, type GunState } from '../entities/gunModel';
import { Character } from '../entities/Character';
import { EntityRenderer } from '../entities/EntityRenderer';
import { updateGait } from '../entities/gait';
import type { FactionId } from '../config/factions';
import type { ProfessionId } from '../config/professions';
import { CHARACTER } from '../config/entities';
import { PIXEL } from '../config/pixelPawns';
import { barrelPoint } from '../entities/pixel/gunStance';
import { hitboxOf } from '../systems/hitbox';

const q = new URLSearchParams(location.search);
const part = q.get('part') ?? 'models';
const ids = (q.get('only')?.split(',') ?? Object.keys(WEAPONS)) as WeaponId[];
const root = document.getElementById('sheet')!;
if (q.has('bg')) document.body.style.background = `#${q.get('bg')}`;

function card(w: number, h: number, name: string): CanvasRenderingContext2D {
  const d = document.createElement('div');
  d.className = 'card';
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const t = document.createElement('div');
  t.textContent = name;
  d.append(cv, t);
  root.append(d);
  return cv.getContext('2d')!;
}

function model(id: WeaponId, k: number, state: GunState | undefined, name: string): void {
  const [x0, y0, x1, y1] = gunBounds(id, 3);
  const ctx = card(Math.ceil((x1 - x0) * k), Math.ceil((y1 - y0) * k), name);
  ctx.scale(k, k);
  ctx.translate(-x0, -y0);
  paintGun(ctx, id, { ink: '#0b0c0d', outline: 0.75, k, state });
  if (!q.has('points')) return;
  const sp = WEAPON_SPRITES[id];
  for (const [p, c] of [[sp.muzzle, '#f33'], [sp.grip, '#3f3'], [sp.fore, '#3af'], [sp.port, '#ff3'], [sp.well, '#f3f']] as const) {
    if (!p) continue;
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(p[0], p[1], 0.5, 0, 7);
    ctx.fill();
  }
}

const WHO: Record<string, Who> = {
  mp7: ['cp', 8, null], usp: ['cp', 4, null], stunstick: ['cp', 2, null], spas12: ['cp', 8, null], ar2: ['ota', 0, 'ota_alpha'],
  m4a4: ['rebel', 0, 'veteran'], ak74: ['rebel', 0, 'soldier'], sniper: ['rebel', 0, 'veteran'], rpg: ['rebel', 0, 'soldier'],
  crossbow: ['rebel', 0, 'soldier'], rebel_smg: ['rebel', 0, 'soldier'], rebel_pistol: ['citizen', 0, 'bandit'], revolver: ['citizen', 0, 'bandit'], knife: ['citizen', 0, 'bandit'],
};
const S = Number(q.get('scale') ?? 5);
const NOW = 10;
const DT = 1 / 60;
type Setup = (c: Character) => void;
type Who = [FactionId, number, string | null];
const blank = document.createElement('canvas').getContext('2d')!;
/** Нарисовать персонажа в позе (центр — x, y на холсте): секунда жизни до кадра, чтобы ствол поднялся и поза встала. */
function shoot(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, gun: WeaponId | null, face: number, who: Who, set: Setup, last?: Setup): Character {
  const c = new Character({ id: 7, faction: who[0], name: '', cid: '', x: x / s, y: y / s });
  c.rank = who[1];
  c.profession = who[2] as ProfessionId | null;
  c.weapon = gun;
  c.mag = gun ? WEAPONS[gun].magazine : 0;
  c.facing = face;
  const R = new EntityRenderer();
  const v = { left: 0, top: 0, scale: s, width: ctx.canvas.width, height: ctx.canvas.height, right: ctx.canvas.width / s, bottom: ctx.canvas.height / s };
  for (let i = 0; i <= 60; i++) {
    set(c);
    updateGait(c, c.wantX * DT, c.wantY * DT, DT);
    c.prevX = c.x;
    c.prevY = c.y;
    if (i === 60) last?.(c);
    R.drawBodies(i === 60 ? ctx : blank, v as never, [c], 1, true, NOW - 1 + i * DT);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return c;
}
(PIXEL as unknown as { composeBudget: number }).composeBudget = 1e9;
const RAD = Math.PI / 180;
const VIEWS = [0, 45, 90, 135, 180, 225, 270, 315];

if (part === 'models') for (const id of ids) model(id, Number(q.get('scale') ?? 9), undefined, `${id} — ${WEAPONS[id].name}`);
else if (part === 'states') {
  for (const id of ids) {
    model(id, 6, { act: GUN_ACTION.steps, out: false, empty: false, hot: true }, `${id}: выстрел`);
    model(id, 6, { act: 0, out: true, empty: true, hot: false }, `${id}: пуст, без магазина`);
  }
} else {
  // Спрайты пешек готовятся понемногу (пока — прежний кадр) — лист рисуется несколько раз, верен последний.
  let left = 5;
  const draw = (): void => {
    root.replaceChildren();
    if (part === 'hitbox') hitboxes();
    else if (part === 'fit') fit();
    else inHands();
    if (--left > 0) setTimeout(draw, 250);
    else document.title = 'done';
  };
  draw();
}

function inHands(): void {
  if (part === 'hands' || part === 'fire' || part === 'reload') {
  for (const id of ids) {
    const n = 8;
    const ctx = card(n * 44 * S, 44 * S, `${id} — ${part}`);
    ctx.canvas.style.background = '#6b675f';
    const face = Number(q.get('face') ?? 0) * RAD;
    const period = 1 / WEAPONS[id].fireRate;
    for (let i = 0; i < n; i++) {
      const c = shoot(ctx, (i + 0.4) * 44 * S, 24 * S, S, id, part === 'hands' ? VIEWS[i] * RAD : face, WHO[id], (o) => { o.aiming = !q.has('carry'); o.crouch = q.has('low'); }, (o) => {
        if (part === 'fire') o.lastFired = NOW - (i / n) * (WEAPONS[id].mode === 'pump' ? period : 0.1);
        if (part === 'reload') o.reloadUntil = NOW + WEAPONS[id].reload * (1 - i / n);
      });
      if (q.has('points') && WEAPONS[id].mode !== 'melee') {
        const m = barrelPoint(c, id, c.facing);
        ctx.fillStyle = '#f33';
        ctx.fillRect((i + 0.4) * 44 * S + m.x * S - 2, 24 * S + m.y * S - 2, 4, 4);
      }
    }
  }
  }
}

/** Части тела поверх рисунка: сколько пикселей пешки не накрыто и сколько прямоугольников — мимо рисунка. */
function hitboxes(): void {
  const W = CHARACTER.walkSpeed;
  const R = CHARACTER.runSpeed;
  const go = (o: Character, v: number, a: number) => { o.wantX = Math.cos(a) * v; o.wantY = Math.sin(a) * v; };
  const POSES: [string, WeaponId | null, (o: Character, a: number) => void][] = [
    ['стоит', null, () => {}],
    ['целится', 'm4a4', (o) => { o.aiming = true; }],
    ['присел', null, (o) => { o.crouch = true; }],
    ['присел, целится', 'm4a4', (o) => { o.crouch = o.aiming = true; }],
    ['идёт', null, (o, a) => go(o, W, a)],
    ['бежит', 'm4a4', (o, a) => go(o, R, a)],
    ['Легион', 'ar2', (o) => { o.aiming = true; }],
  ];
  const Z = { head: '255,60,60', torso: '60,160,255', arm: '255,210,60', leg: '80,220,100' };
  const out: string[] = [];
  for (const [name, gun, set] of POSES) {
    const ctx = card(8 * 44 * S, 44 * S, name);
    ctx.canvas.style.background = '#6b675f';
    let miss = 0, air = 0, body = 0, box = 0;
    const line: string[] = [];
    for (let i = 0; i < 8; i++) {
      const a = VIEWS[i] * RAD;
      const who: Who = name === 'Легион' ? WHO.ar2 : ['rebel', 0, 'veteran'];
      // Тело без ствола — отдельным холстом: по нему и счёт.
      const cv = document.createElement('canvas');
      cv.width = cv.height = 44 * S;
      const g = cv.getContext('2d', { willReadFrequently: true })!;
      const c = shoot(g, 22 * S, 24 * S, S, gun, a, who, (o) => set(o, a), (o) => { o.weapon = null; });
      const d = g.getImageData(0, 0, cv.width, cv.height).data;
      const bs = hitboxOf(c);
      const inBox = (x: number, y: number) => bs.some((b) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1);
      let m = 0, ar = 0, bd = 0, bx = 0;
      for (let py = 0; py < cv.height; py++) for (let px = 0; px < cv.width; px++) {
        const solid = d[(py * cv.width + px) * 4 + 3] > 200;
        const inside = inBox((px + 0.5) / S - 22, (py + 0.5) / S - 24);
        if (solid) bd++;
        if (inside) bx++;
        if (solid && !inside) m++;
        if (!solid && inside) ar++;
      }
      miss += m; air += ar; body += bd; box += bx;
      line.push(`${Math.round((m / bd) * 100)}/${Math.round((ar / bx) * 100)}`);
      const ox = (i + 0.5) * 44 * S;
      shoot(ctx, ox, 24 * S, S, gun, a, who, (o) => set(o, a));
      for (const b of bs) {
        ctx.fillStyle = `rgba(${Z[b.zone]},0.28)`;
        ctx.strokeStyle = `rgb(${Z[b.zone]})`;
        ctx.fillRect(ox + b.x0 * S, 24 * S + b.y0 * S, (b.x1 - b.x0) * S, (b.y1 - b.y0) * S);
        ctx.strokeRect(ox + b.x0 * S, 24 * S + b.y0 * S, (b.x1 - b.x0) * S, (b.y1 - b.y0) * S);
      }
    }
    const t = `${name}: не накрыто ${Math.round((miss / body) * 100)} %, воздух ${Math.round((air / box) * 100)} % | по сторонам ${line.join(' ')}`;
    out.push(t);
    root.lastElementChild!.lastElementChild!.textContent = t;
  }
  (window as never as { result: string }).result = out.join('\n');
}

/**
 * Замер силуэтов для HITBOX (config/hitbox.ts): по сторонам и позам — края рисунка (медиана по людям и фазам шага) в полосах
 * голова, грудь, пояс, бёдра, ступни; вперёд по взгляду — плюс. Ствол не в счёт, руки на нём — в счёт.
 */
function fit(): void {
  const people: Who[] = [['citizen', 0, null], ['rebel', 0, 'soldier'], ['rebel', 0, 'veteran'], ['cp', 8, null], ['cp', 4, null], ['citizen', 0, 'bandit'], ['ota', 0, 'ota_alpha']];
  const GUNS: WeaponId[] = ['m4a4'];
  const blankCard = card(10, 10, '');
  for (const g of GUNS) {
    shoot(blankCard, 5, 5, 1, g, 0, people[1], (o) => { o.aiming = true; });
    WEAPON_SPRITES[g].parts = [{ o: [0, 0, 0.01], c: '#000' }];
  }
  const W = CHARACTER.walkSpeed;
  const RUN = CHARACTER.runSpeed;
  const go = (o: Character, v: number, a: number) => { o.wantX = Math.cos(a) * v; o.wantY = Math.sin(a) * v; };
  const POSES: [string, WeaponId | null, number, (o: Character, a: number) => void][] = [
    ['stand', null, 1, () => {}],
    ['aim', 'm4a4', 1, (o) => { o.aiming = true; }],
    ['crouch', 'm4a4', 1, (o) => { o.crouch = o.aiming = true; }],
    ['squat', null, 1, (o) => { o.crouch = true; }],
    ['walk', null, 4, (o, a) => go(o, W, a)],
    ['sneak', 'm4a4', 4, (o, a) => { o.crouch = true; go(o, W * 0.45, a); }],
    ['run', null, 6, (o, a) => go(o, RUN, a)],
  ];
  const V: [string, number, number][] = [['E', 0, 1], ['W', 180, -1], ['SE', 45, 1], ['SW', 135, -1], ['S', 90, 1], ['NE', 315, 1], ['NW', 225, -1], ['N', 270, 1]];
  const Q = 5;
  const N = 60 * Q;
  const med = (v: number[]): number => v.sort((a, b) => a - b)[v.length >> 1];
  const r1 = (v: number): number => Math.round(v * 10) / 10;
  const out: string[] = [];
  const cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  for (const [pose, gun, phases, set] of POSES) for (const [vn, deg, sgn] of V) {
    const rows = new Map<number, { l: number[]; r: number[] }>();
    const tops: number[] = [];
    let n = 0;
    for (const who of people) for (let ph = 0; ph < phases; ph++) {
      g.clearRect(0, 0, N, N);
      const k = who[0] === 'ota' ? 1.125 : 1;
      const a = deg * RAD;
      shoot(g, 30 * Q, 34 * Q, Q, gun, a, who, (o) => set(o, a), (o) => { o.stride += ph * 11; });
      const d = g.getImageData(0, 0, N, N).data;
      n++;
      let top = 1e9;
      // Строки — по полпикселя мира (у легионера — от подошв, в его масштабе).
      for (let y = -18; y < 14; y += 0.5) {
        const wy = 12.2 + (y - 12.2) * k;
        const py = Math.floor(34 * Q + (wy + 0.25) * Q);
        let l = 1e9, r = -1e9, c = 0;
        for (let px = 0; px < N; px++) if (d[(py * N + px) * 4 + 3] > 200) { l = Math.min(l, px); r = Math.max(r, px); c++; }
        if (c < 3) continue;
        top = Math.min(top, y);
        const e = rows.get(y) ?? { l: [], r: [] };
        e.l.push(((l / Q - 30) * sgn) / k);
        e.r.push((((r + 1) / Q - 30) * sgn) / k);
        rows.set(y, e);
      }
      tops.push(top);
    }
    const line = [...rows.entries()].filter(([, e]) => e.l.length > n / 2).sort((a, b) => a[0] - b[0]).map(([y, e]) => `${y}:${r1(med(e.l))}..${r1(med(e.r))}`);
    out.push(`${pose} ${vn} top=${med(tops)} ${line.join(' ')}`);
  }
  const pre = document.createElement('pre');
  pre.id = 'fit';
  pre.textContent = out.join('\n');
  root.replaceChildren(pre);
}
