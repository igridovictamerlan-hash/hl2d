import { TAVERN_LOOK } from '../../config/tavern';
import { hash2 } from '../../core/rng';
import { FLOOR } from '../../config/finishes';
import type { Obj } from './furniture';
import { drawFloor } from './finish';
import type { Ctx } from './model';
import { P, pick, shade } from './paint';

const K = TAVERN_LOOK;
const TAU = Math.PI * 2;
const dark = (c: string): string => shade(c, -0.3);

/** Вещи, что лежат на полу бара: без тени и под всей мебелью. */
export const BAR_FLAT = ['bar_tiles', 'bar_rug', 'bar_stage', 'bar_mat'] as const;
export const BAR_ROUND = ['bar_table', 'bar_cards', 'bar_vip', 'bar_arm'] as const;

/** Бутылка: низ в (x, y), рост h; цвет стекла, горлышко, этикетка и блик. */
function bottle(g: Ctx, x: number, y: number, h: number, v: number): void {
  const c = pick(K.bottles, v);
  const w = 1.9 + ((v >>> 5) % 3) * 0.3;
  g.fillStyle = dark(c); g.fillRect(x - w / 2 - 0.25, y - h * 0.68 - 0.2, w + 0.5, h * 0.68 + 0.2);
  g.fillStyle = c; g.fillRect(x - w / 2, y - h * 0.68, w, h * 0.68 - 0.2); g.fillRect(x - 0.42, y - h, 0.84, h * 0.4);
  g.fillStyle = (v >>> 9) & 1 ? P.brass : P.red; g.fillRect(x - 0.5, y - h - 0.2, 1, 0.7);
  if ((v >>> 11) % 3) { g.fillStyle = P.paper; g.fillRect(x - w / 2, y - h * 0.42, w, h * 0.2); }
  g.fillStyle = 'rgba(255,255,255,0.45)'; g.fillRect(x - w / 2 + 0.2, y - h * 0.64, 0.4, h * 0.5);
}

/** Ряд бутылок по полке от x до x + w, низ — на y: где-то просвет, где-то стопка рюмок. */
function bottles(g: Ctx, x: number, y: number, w: number, h: number, seed: number): void {
  for (let u = 1.6, k = 0; u < w - 1.2; k++) {
    const v = hash2(k, seed, 0x5e1f);
    if (v % 11 === 0) { u += 2.6; continue; }
    if (v % 11 === 1) { g.fillStyle = K.glass; for (const q of [0, 1.7]) g.fillRect(x + u + q - 0.6, y - 2.2, 1.3, 2.2); u += 4; continue; }
    bottle(g, x + u, y, h * (0.8 + ((v >>> 3) % 5) * 0.05), v);
    u += 2.7;
  }
}

/** Круглая столешница на ножке: радиус r, верх на высоте z. */
function round(o: Obj, r: number, z: number, top: string, edge = dark(top)): [number, number] {
  const { g, i } = o;
  const [cx, cy] = [i.x + i.w / 2, i.y + i.h / 2];
  g.fillStyle = P.woodD; g.beginPath(); g.ellipse(cx, cy + r * 0.5, r * 0.5, r * 0.34, 0, 0, TAU); g.fill(); o.line(0.7);
  g.fillStyle = dark(P.woodD); g.fillRect(cx - 1.5, cy, 3, r * 0.55);
  g.beginPath(); g.arc(cx, cy - z + 1.7, r, 0, TAU); g.fillStyle = edge; g.fill(); o.line();
  g.beginPath(); g.arc(cx, cy - z, r, 0, TAU); g.fillStyle = top; g.fill(); o.line();
  return [cx, cy - z];
}

/** Доски круга радиуса r в (x, y): линии через шаг. */
function grain(g: Ctx, x: number, y: number, r: number, step: number, up = false): void {
  g.fillStyle = 'rgba(24,12,4,0.42)';
  for (let k = -r + step; k < r; k += step) {
    const half = Math.sqrt(Math.max(0, r * r - k * k)) - 0.3;
    if (up) g.fillRect(x + k, y - half, 0.4, half * 2);
    else g.fillRect(x - half, y + k, half * 2, 0.4);
  }
  g.fillStyle = 'rgba(255,214,150,0.13)'; g.beginPath(); g.ellipse(x - r * 0.25, y - r * 0.35, r * 0.5, r * 0.26, -0.5, 0, TAU); g.fill();
}

/** Кружка, рюмка или стакан сверху-сбоку: низ в (x, y). */
function mug(g: Ctx, x: number, y: number, kind: number): void {
  if (kind === 0) {
    g.fillStyle = P.line; g.fillRect(x - 1.9, y - 4.1, 3.8, 4.3); g.fillRect(x + 1.6, y - 3.2, 1.6, 2.4);
    g.fillStyle = K.beer; g.fillRect(x - 1.5, y - 3, 3, 2.9); g.fillStyle = K.foam; g.fillRect(x - 1.6, y - 4, 3.2, 1.3); g.fillStyle = 'rgba(255,255,255,0.5)'; g.fillRect(x - 1.2, y - 2.6, 0.5, 2.1);
  } else if (kind === 1) { g.fillStyle = K.glass; g.fillRect(x - 1, y - 2.4, 2, 2.4); g.fillStyle = '#ffffff'; g.fillRect(x - 0.8, y - 2.2, 0.35, 1.8); }
  else { g.fillStyle = P.line; g.beginPath(); g.ellipse(x, y - 0.4, 2.7, 1.5, 0, 0, TAU); g.fill(); g.fillStyle = P.white; g.beginPath(); g.ellipse(x, y - 0.7, 2.4, 1.3, 0, 0, TAU); g.fill(); g.fillStyle = '#8f5a2c'; g.fillRect(x - 1.2, y - 1.6, 1.5, 1); g.fillStyle = P.leaf[1]; g.fillRect(x + 0.4, y - 1.3, 1, 0.7); }
}

/** Мебель бара «Перекат». false — такой вещи здесь нет. */
export function drawBar(o: Obj): boolean {
  const { g, i, a, d } = o;
  const { x, y, w, h, v, rot } = i;
  const wood = P.wood[0];
  switch (i.kind) {
    case 'bar_tiles': drawFloor(g, [i], FLOOR.barTiles, v); g.fillStyle = P.brass; g.fillRect(x, y, w, 0.5); g.fillRect(x, y + h - 0.5, w, 0.5); g.fillRect(x, y, 0.5, h); g.fillRect(x + w - 0.5, y, 0.5, h); return true;
    case 'bar_mat': {
      g.fillStyle = '#2c2722'; g.fillRect(x, y, w, h);
      g.fillStyle = '#4b423a'; for (let u = x + 2; u < x + w - 1.4; u += 2.4) g.fillRect(u, y + 1.4, 1, h - 2.8);
      g.strokeStyle = '#6a5a49'; g.lineWidth = 0.6; g.strokeRect(x + 0.8, y + 0.8, w - 1.6, h - 1.6);
      return true;
    }
    case 'bar_rug': {
      const c = pick(P.rug, v);
      g.fillStyle = P.rugLine; const flat = w >= h;
      for (let u = 0.6; u < (flat ? h : w) - 0.6; u += 1.5) { if (flat) { g.fillRect(x - 1.4, y + u, 1.6, 0.6); g.fillRect(x + w - 0.2, y + u, 1.6, 0.6); } else { g.fillRect(x + u, y - 1.4, 0.6, 1.6); g.fillRect(x + u, y + h - 0.2, 0.6, 1.6); } }
      g.fillStyle = c; g.fillRect(x, y, w, h);
      g.fillStyle = shade(c, -0.32); g.fillRect(x + 2.6, y + 2.6, w - 5.2, h - 5.2);
      g.fillStyle = c; g.fillRect(x + 6.4, y + 6.4, w - 12.8, h - 12.8);
      g.strokeStyle = P.brass; g.lineWidth = 0.6; g.strokeRect(x + 1.4, y + 1.4, w - 2.8, h - 2.8); g.strokeRect(x + 6.4, y + 6.4, w - 12.8, h - 12.8);
      g.fillStyle = P.brass;
      const diamond = (cx: number, cy: number, r: number) => { g.beginPath(); g.moveTo(cx, cy - r); g.lineTo(cx + r, cy); g.lineTo(cx, cy + r); g.lineTo(cx - r, cy); g.fill(); };
      for (let u = x + 8; u < x + w - 6; u += 6) { diamond(u, y + 4.5, 1.1); diamond(u, y + h - 4.5, 1.1); }
      for (let u = y + 10; u < y + h - 8; u += 6) { diamond(x + 4.5, u, 1.1); diamond(x + w - 4.5, u, 1.1); }
      for (const [p, q] of [[10, 10], [w - 10, 10], [10, h - 10], [w - 10, h - 10]]) diamond(x + p, y + q, 2.4);
      return true;
    }
    case 'bar_stage': {
      // Помост на ступень выше зала: доски, латунная кромка, передняя грань и лампочки по ней.
      const z = 2.6;
      g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(x + 1.5, y + 1, w + 1, h + 1.8);
      g.fillStyle = P.woodD; g.fillRect(x, y + h - z, w, z);
      drawFloor(g, [{ x, y: y - (rot === 0 ? 0 : 0), w, h: h - z }], FLOOR.barStage, v);
      g.fillStyle = P.brass; g.fillRect(x, y + h - z - 0.7, w, 0.7);
      if (rot !== 3) g.fillRect(x, y, 0.7, h - z);
      if (rot !== 1) g.fillRect(x + w - 0.7, y, 0.7, h - z);
      for (let u = 4; u < w - 2; u += 7.5) { g.fillStyle = P.lamp; g.fillRect(x + u, y + h - z + 0.7, 1.5, 1); }
      g.strokeStyle = P.line; g.lineWidth = 0.42; g.strokeRect(x, y, w, h);
      return true;
    }
    case 'bar_counter': {
      const Z = 9.6;
      const f = o.block(0, 0.6, a, d - 2.4, 0, Z - 1.4, P.kitchen, shade(P.kitchen, -0.12));
      if (rot === 0) {
        // Лицом в зал: филёнки, пилястры и латунная подножка.
        for (let u = 0; u < f[2] - 6; u += 15) {
          g.fillStyle = shade(P.kitchen, 0.16); g.fillRect(f[0] + u, f[1], 1.4, f[3]);
          g.fillStyle = shade(P.kitchen, -0.32); g.fillRect(f[0] + u + 3, f[1] + 2, Math.min(10.4, f[2] - u - 5), f[3] - 4.6);
          g.fillStyle = shade(P.kitchen, 0.08); g.fillRect(f[0] + u + 3.8, f[1] + 2.8, Math.min(8.8, f[2] - u - 6.6), f[3] - 6.2);
        }
        g.fillStyle = P.brass; g.fillRect(x + 2, y + h - 1.5, w - 4, 0.9); for (let u = 6; u < w - 4; u += 22) g.fillRect(x + u, y + h - 1.6, 0.9, 1.9);
      }
      // Столешница с свесом в зал: полированная доска, латунный борт, отсвет ламп.
      o.block(-0.6, 0, a + 1.2, d, Z - 1.4, Z, P.worktop, shade(P.worktop, -0.34), 1.2);
      o.on(1.4, 1.4, a - 2.8, 0.45, shade(P.worktop, -0.3)); o.on(1.4, d - 3, a - 2.8, 0.45, shade(P.worktop, -0.3));
      o.on(0.4, d - 1.5, a - 0.8, 0.9, P.brass);
      for (let u = 10; u < a - 16; u += 34) o.on(u, d * 0.42, 17, 1, 'rgba(255,226,170,0.26)', 0.5);
      // Что стоит на стойке: краны посередине, касса с краю, кружки, рюмки, закуска, солонка.
      const across = rot === 0 || rot === 2;
      const things: { u: number; t: number; paint: (px: number, py: number) => void }[] = [];
      const tap = (k: number) => (px: number, py: number) => {
        g.fillStyle = P.line; g.fillRect(px - 1.5, py - 8.2, 3, 8.4); g.fillStyle = P.brass; g.fillRect(px - 1.1, py - 7.8, 2.2, 7.8); g.fillStyle = '#ffe9b0'; g.fillRect(px - 0.8, py - 7.4, 0.5, 7);
        g.fillStyle = P.line; g.beginPath(); g.arc(px, py - 9, 1.9, 0, TAU); g.fill(); g.fillStyle = [P.red, '#e6c65a', '#3f6f9e'][k]; g.beginPath(); g.arc(px, py - 9, 1.4, 0, TAU); g.fill();
        g.fillStyle = P.brass; g.fillRect(px - 0.4, py - 5.6, across ? 0.8 : 3, 1.2);
      };
      o.on(a / 2 - 13, d * 0.2, 26, d * 0.5, P.steel, 1, true); o.on(a / 2 - 12, d * 0.28, 24, d * 0.34, shade(P.steel, -0.3), 0.6);
      [-8, 0, 8].forEach((q, k) => things.push({ u: a / 2 + q, t: d * 0.4, paint: tap(k) }));
      things.push({ u: a - 11, t: d * 0.45, paint: (px, py) => {
        g.fillStyle = P.line; g.fillRect(px - 5, py - 8, 10, 9); g.fillStyle = P.metalD; g.fillRect(px - 4.5, py - 4.6, 9, 5.2); g.fillStyle = P.brass; g.fillRect(px - 4.5, py - 7.5, 9, 3); g.fillStyle = P.paper; g.fillRect(px - 2.6, py - 6.8, 5.2, 1.6);
        g.fillStyle = P.white; for (let k = 0; k < 6; k++) g.fillRect(px - 3.4 + (k % 3) * 2.5, py - 3.8 + Math.floor(k / 3) * 1.8, 1.3, 1);
      } });
      for (let u = 8, k = 0; u < a - 22; k++) {
        const q = hash2(k, v, 0xc0);
        if (Math.abs(u - a / 2) > 17) {
          const kind = [0, 1, 0, 2, 3, 1, 0][q % 7];
          const t = d * (0.36 + ((q >>> 6) % 5) * 0.09);
          things.push({ u, t, paint: (px, py) => {
            if (kind < 3) mug(g, px, py, kind);
            else bottle(g, px, py, 6.4, q >>> 3);
          } });
          if (kind === 1) things.push({ u: u + 2.6, t, paint: (px, py) => mug(g, px, py, 1) });
        }
        u += 7 + ((q >>> 10) % 8);
      }
      for (const [px, py, paint] of things.map((q) => [...o.pt(q.u, q.t, Z), q.paint] as const).sort((p, q) => p[1] - q[1])) paint(px, py);
      return true;
    }
    case 'bar_shelf': {
      if (rot === 0) {
        // Горка лицом: зеркало, полки с бутылками, колонны, карниз и тумбы понизу.
        const [X, Y, W, D] = [x, y - 11, w, h + 11];
        g.fillStyle = P.back; g.beginPath(); g.rect(X, Y, W, D); g.fill(); o.line();
        g.fillStyle = '#5d6b70'; g.fillRect(X + 1.4, Y + 2.4, W - 2.8, 10.6); g.fillStyle = 'rgba(255,232,190,0.2)'; for (let u = 6; u < W - 8; u += 23) { g.beginPath(); g.moveTo(X + u, Y + 13); g.lineTo(X + u + 5, Y + 2.4); g.lineTo(X + u + 9, Y + 2.4); g.lineTo(X + u + 4, Y + 13); g.fill(); }
        for (const [n, q] of [7.6, 13].entries()) { bottles(g, X + 1.6, Y + q, W - 3.2, 5, v + n * 7); g.fillStyle = wood; g.fillRect(X, Y + q, W, 1); g.fillStyle = P.lamp; g.globalAlpha = 0.35; g.fillRect(X + 1, Y + q + 1, W - 2, 0.7); g.globalAlpha = 1; }
        g.fillStyle = P.kitchen; g.fillRect(X, Y + 14, W, D - 14); g.fillStyle = shade(P.kitchen, -0.35); for (let u = 1.5; u + 9 < W; u += 11) g.fillRect(X + u, Y + 15.2, 9, D - 16.8);
        g.fillStyle = P.brass; for (let u = 9; u + 3 < W; u += 11) g.fillRect(X + u, Y + 17.4, 0.8, 1.6);
        g.fillStyle = shade(wood, 0.1); for (let u = 0; u <= W; u += Math.max(30, W / Math.round(W / 38))) g.fillRect(X + Math.min(u, W - 1.8), Y + 1, 1.8, 13);
        g.fillStyle = shade(wood, 0.14); g.fillRect(X - 0.8, Y - 1.2, W + 1.6, 2.6); g.beginPath(); g.rect(X - 0.8, Y - 1.2, W + 1.6, 2.6); o.line();
        return true;
      }
      if (rot === 2) { o.block(0, 0, a, d, 0, 3, P.kitchen); for (let u = 2.4, k = 0; u < a - 2; u += 2.9, k++) { const q = hash2(k, v, 9); o.disc(u, d * 0.6, 1.2, pick(K.bottles, q)); o.disc(u, d * 0.6, 0.45, P.brass, false); } return true; }
      // У боковой стены: верх горки, бутылки стоят рядами и заслоняют друг друга.
      o.block(0, 0, a, d, 0, 7, P.kitchen, shade(P.kitchen, -0.2));
      o.on(0.8, 0.8, a - 1.6, 1.8, '#5d6b70'); o.on(0.4, d - 1.6, a - 0.8, 0.8, shade(wood, 0.12));
      const n = Math.floor((a - 4) / 2.9);
      for (let k = 0; k < n; k++) {
        const u = rot === 3 ? a - 3 - k * 2.9 : 3 + k * 2.9;
        for (const t of [d * 0.34, d * 0.66]) { const q = hash2(k, v + Math.round(t), 0x5e1f); if (q % 9) bottle(g, ...o.pt(u, t, 7), 5.4 + (q % 4) * 0.4, q); }
      }
      return true;
    }
    case 'bar_table': {
      const r = w / 2;
      const [cx, cy] = round(o, r, K.lift.table, pick(P.wood, v));
      grain(g, cx, cy, r, 4.2);
      g.beginPath(); g.arc(cx, cy, r - 1.2, 0, TAU); g.lineWidth = 0.4; g.strokeStyle = 'rgba(24,12,4,0.4)'; g.stroke();
      // Следы кружек, пепельница.
      g.lineWidth = 0.5; g.strokeStyle = 'rgba(30,14,4,0.3)'; for (let k = 0; k < 3; k++) { const q = hash2(k, v, 3); g.beginPath(); g.arc(cx - 5 + (q % 10), cy - 5 + ((q >>> 8) % 10), 1.7, 0, TAU); g.stroke(); }
      g.fillStyle = P.metalD; g.beginPath(); g.arc(cx + 4.2, cy - 3.6, 1.7, 0, TAU); g.fill(); o.line(0.6); g.fillStyle = '#b9b3aa'; g.beginPath(); g.arc(cx + 4.2, cy - 3.6, 1, 0, TAU); g.fill(); g.fillStyle = P.paper; g.fillRect(cx + 4.6, cy - 5.6, 0.6, 2);
      return true;
    }
    case 'bar_cards': {
      const r = w / 2;
      const [cx, cy] = round(o, r, K.lift.cards, P.woodD);
      g.beginPath(); g.arc(cx, cy, r - 0.7, 0, TAU); g.fillStyle = '#5b3420'; g.fill();
      g.fillStyle = P.brass; for (let k = 0; k < 20; k++) { const t = (k / 20) * TAU; g.fillRect(cx + Math.cos(t) * (r - 1.8) - 0.35, cy + Math.sin(t) * (r - 1.8) - 0.35, 0.7, 0.7); }
      g.beginPath(); g.arc(cx, cy, r - 3.2, 0, TAU); g.fillStyle = K.felt; g.fill(); o.line(0.8);
      g.beginPath(); g.arc(cx, cy, r - 7.6, 0, TAU); g.lineWidth = 0.4; g.strokeStyle = 'rgba(240,226,170,0.5)'; g.stroke();
      g.fillStyle = 'rgba(255,246,200,0.10)'; g.beginPath(); g.arc(cx, cy, r - 9, 0, TAU); g.fill();
      return true;
    }
    case 'bar_vip': {
      const r = w / 2;
      const [cx, cy] = [x + r, y + r];
      // Скатерть до пола: складки, кружево, ведёрко со льдом.
      g.beginPath(); g.arc(cx, cy + 0.8, r + 0.8, 0, Math.PI); g.lineTo(cx - r - 0.2, cy - K.lift.vip); g.lineTo(cx + r + 0.2, cy - K.lift.vip); g.closePath(); g.fillStyle = shade(K.cloth, -0.24); g.fill(); o.line();
      g.fillStyle = 'rgba(0,0,0,0.26)'; for (let k = 1; k < 9; k++) { const t = (k / 9) * Math.PI; const q = cx + Math.cos(t) * r; g.fillRect(q, cy - K.lift.vip + Math.sin(t) * r * 0.9, 0.9, K.lift.vip + 1); }
      g.beginPath(); g.arc(cx, cy - K.lift.vip, r, 0, TAU); g.fillStyle = K.cloth; g.fill(); o.line();
      g.beginPath(); g.arc(cx, cy - K.lift.vip, r - 1.6, 0, TAU); g.strokeStyle = P.brass; g.lineWidth = 0.6; g.stroke();
      g.beginPath(); g.arc(cx, cy - K.lift.vip, r - 5, 0, TAU); g.fillStyle = shade(K.cloth, 0.12); g.fill();
      bottle(g, cx + 4.6, cy - K.lift.vip - 3.6, 6, 0x4803);
      g.fillStyle = P.line; g.fillRect(cx + 2.2, cy - K.lift.vip - 5.4, 4.8, 4.2); g.fillStyle = P.steel; g.fillRect(cx + 2.6, cy - K.lift.vip - 5, 4, 3.4); g.fillStyle = P.white; g.fillRect(cx + 2.9, cy - K.lift.vip - 5.6, 3.4, 0.9);
      return true;
    }
    case 'bar_arm': {
      // Бочка стоймя: клёпка, обручи, донце.
      const r = w / 2;
      const Z = K.lift.arm;
      const [cx, cy] = [x + r, y + r];
      g.beginPath(); g.arc(cx, cy, r, 0, Math.PI); g.lineTo(cx - r, cy - Z); g.lineTo(cx + r, cy - Z); g.closePath(); g.fillStyle = P.wood[1]; g.fill(); o.line();
      g.fillStyle = 'rgba(20,10,4,0.4)'; for (let k = 1; k < 8; k++) { const t = (k / 8) * Math.PI; g.fillRect(cx + Math.cos(t) * r, cy - Z + Math.sin(t) * r, 0.5, Z); }
      g.strokeStyle = P.metalD; g.lineWidth = 1.5; for (const q of [2.4, Z - 1.6]) { g.beginPath(); g.arc(cx, cy - q, r - 0.3, 0.05, Math.PI - 0.05); g.stroke(); }
      g.beginPath(); g.arc(cx, cy - Z, r, 0, TAU); g.fillStyle = P.metalD; g.fill(); o.line();
      g.beginPath(); g.arc(cx, cy - Z, r - 1.2, 0, TAU); g.fillStyle = P.wood[2]; g.fill();
      grain(g, cx, cy - Z, r - 1.2, 3.4, true);
      return true;
    }
    case 'bar_pool': {
      const Z = K.lift.pool;
      const R = K.pool.rail;
      for (const [u, t] of [[2, 2], [a - 6, 2], [2, d - 6], [a - 6, d - 6]]) o.block(u, t, 4, 4, 0, 4, P.woodD);
      o.block(0, 0, a, d, 3, Z, P.wood[0], P.woodD, 2);
      o.on(R - 1, R - 1, a - R * 2 + 2, d - R * 2 + 2, shade(K.felt, -0.3)); o.on(R, R, a - R * 2, d - R * 2, K.felt);
      o.on(a * 0.24, R, 0.35, d - R * 2, 'rgba(255,255,255,0.35)'); o.disc(a * 0.74, d / 2, 0.5, 'rgba(255,255,255,0.5)', false);
      const cloth = o.world(a * 0.2, d * 0.2, a * 0.6, d * 0.6);
      g.fillStyle = 'rgba(255,250,210,0.10)'; g.beginPath(); g.ellipse(cloth[0] + cloth[2] / 2, cloth[1] + cloth[3] / 2 - Z, cloth[2] / 2, cloth[3] / 2, 0, 0, TAU); g.fill();
      for (const u of [R - 0.6, a / 2, a - R + 0.6]) for (const t of [R - 0.6, d - R + 0.6]) { o.disc(u, t, K.pool.pocket + 0.6, P.brass); o.disc(u, t, K.pool.pocket, '#0d0b0a', false); }
      for (const q of [0.14, 0.26, 0.38, 0.62, 0.74, 0.86]) { o.disc(a * q, 1.4, 0.42, P.paper, false); o.disc(a * q, d - 1.4, 0.42, P.paper, false); }
      return true;
    }
    case 'fireplace': {
      const stone = '#8d8478';
      const slab = '#6d655b';
      if (rot === 0) {
        // Лицом: каменный портал, топка, полка с часами и подсвечниками, труба до потолка, плита перед огнём.
        const top = y - 12;
        g.fillStyle = slab; g.fillRect(x + 2, y + h - 0.6, w - 4, 3); g.beginPath(); g.rect(x + 2, y + h - 0.6, w - 4, 3); o.line(0.8);
        g.fillStyle = stone; g.beginPath(); g.rect(x + 5, top, w - 10, 9); g.fill(); o.line();
        g.fillStyle = shade(stone, 0.12); g.beginPath(); g.rect(x, y - 3, w, h + 3); g.fill(); o.line();
        for (let r = 0; r < 6; r++) for (let u = (r & 1) * 3.4; u < w; u += 6.8) { const q = hash2(r, Math.round(u * 10), v); g.fillStyle = shade(stone, ((q % 7) - 3) * 0.045); g.fillRect(x + u + 0.3, y - 2.6 + r * 2.8, Math.min(6.2, w - u - 0.6), 2.4); }
        const [fx, fw, fh] = [x + w / 2 - 11, 22, 12];
        g.fillStyle = '#120c09'; g.beginPath(); g.moveTo(fx, y + h - 0.6); g.lineTo(fx, y + h - fh + 4); g.quadraticCurveTo(fx + fw / 2, y + h - fh - 3, fx + fw, y + h - fh + 4); g.lineTo(fx + fw, y + h - 0.6); g.closePath(); g.fill(); o.line(1.2);
        g.fillStyle = '#4a2c18'; g.fillRect(fx + 4, y + h - 3, fw - 8, 1.6); g.fillStyle = '#6b4122'; g.fillRect(fx + 6, y + h - 4.4, fw - 12, 1.6);
        g.fillStyle = P.wood[0]; g.beginPath(); g.rect(x - 1.4, y - 5, w + 2.8, 2.6); g.fill(); o.line();
        const [cx, cy] = [x + w / 2, y - 5];
        g.fillStyle = P.woodD; g.beginPath(); g.moveTo(cx - 4, cy); g.lineTo(cx - 2.6, cy - 5.6); g.lineTo(cx + 2.6, cy - 5.6); g.lineTo(cx + 4, cy); g.fill(); g.fillStyle = P.paper; g.beginPath(); g.arc(cx, cy - 2.9, 1.7, 0, TAU); g.fill(); g.fillStyle = P.line; g.fillRect(cx - 0.2, cy - 4, 0.4, 1.3); g.fillRect(cx, cy - 3, 1.1, 0.4);
        for (const q of [-15, 15]) { g.fillStyle = P.brass; g.fillRect(cx + q - 1.3, cy - 0.9, 2.6, 0.9); g.fillRect(cx + q - 0.4, cy - 2.4, 0.8, 2); g.fillStyle = P.paper; g.fillRect(cx + q - 0.6, cy - 5, 1.2, 2.8); }
        bottle(g, cx + 9, cy, 5, v);
        return true;
      }
      // У боковой стены: полка сверху, топка смотрит в зал, перед ней плита.
      o.on(3, d - 1, a - 6, 3.4, slab, 0, true);
      o.block(0, 0, a, d - 1, 0, 11, P.wood[0], stone);
      o.on(1.2, 1.2, a - 2.4, d - 6.4, stone); for (let u = 5; u < a - 4; u += 7) o.on(u, 1.2, 0.5, d - 6.4, shade(stone, -0.3));
      for (const u of [6, a - 6]) { const [px, py] = o.pt(u, d - 3.4, 11); g.fillStyle = P.brass; g.fillRect(px - 1.2, py - 0.8, 2.4, 1); g.fillStyle = P.paper; g.fillRect(px - 0.6, py - 3.8, 1.2, 3); }
      { const [bx, by, bw, bh] = o.world(a / 2 - 10, d - 3.4, 20, 3); g.fillStyle = '#120c09'; g.fillRect(bx, by - 1, bw, bh); o.line(0.8); g.fillStyle = K.ember; g.globalAlpha = 0.5; g.fillRect(bx + bw * 0.2, by + 1.5, bw * 0.6, bh - 5); g.globalAlpha = 1; }
      return true;
    }
    case 'kegs': {
      if (rot === 0) {
        // Три бочонка на козлах, донцами в зал.
        const keg = (cx: number, cy: number) => { g.beginPath(); g.arc(cx, cy, 5.6, 0, TAU); g.fillStyle = P.metalD; g.fill(); o.line(); g.beginPath(); g.arc(cx, cy, 4.5, 0, TAU); g.fillStyle = pick(P.wood, hash2(Math.round(cx), Math.round(cy), v)); g.fill(); grain(g, cx, cy, 4.5, 2.2, true); g.fillStyle = P.brass; g.fillRect(cx - 0.7, cy + 1.4, 1.4, 2.2); };
        g.fillStyle = P.woodD; g.fillRect(x, y + h - 2, w, 2); g.beginPath(); g.rect(x, y + h - 2, w, 2); o.line();
        keg(x + w / 2, y - 3); keg(x + w / 2 - 7.4, y + h - 7); keg(x + w / 2 + 7.4, y + h - 7);
        return true;
      }
      for (const u of [a * 0.27, a * 0.75]) { o.block(u - 6, d / 2 - 6, 12, 12, 0, 10, P.metalD, P.wood[1], 6); o.disc(u, d / 2, 5, P.wood[0]); const [px, py] = o.pt(u, d / 2, 10); grain(g, px, py, 5, 2.6, true); }
      return true;
    }
  }
  return false;
}
