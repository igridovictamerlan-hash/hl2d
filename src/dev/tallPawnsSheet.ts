import type { PawnDir } from '../entities/PawnRenderer';
import { drawPixelFrame, newFrame } from '../entities/pixel/pixelPawn';
import { pixelSpecOf } from '../entities/pixel/pixelSpec';
import type { Grid } from '../entities/pixel/grid';
import { rgb } from '../entities/pixel/grid';
import { PIXEL } from '../config/pixelPawns';
import { lookCatalog, type LookEntry } from './pixelLooks';
import { paintTall, TALL, type Step, type TallDir } from './tallPawn';

/**
 * ПРОБА стиля (sheets/tall-pawns.html): высокие пешки рядом с пешками игры — те же внешности каталога. В игру не входит.
 */
const root = document.getElementById('sheet')!;
const BG = '#4f4a44';

/** Сетка — на холст: пиксель силуэта = k экранных; (x, y) — где центр по x и подошвы. */
function blit(ctx: CanvasRenderingContext2D, g: Grid, x: number, y: number, k: number): void {
  for (let j = 0; j < g.h; j++) for (let i = 0; i < g.w; i++) {
    const c = g.px(i, j);
    if (!c) continue;
    const [r, gg, b] = rgb(c);
    ctx.fillStyle = `rgb(${r},${gg},${b})`;
    ctx.fillRect(Math.round(x + (i - g.ox - TALL.cx) * k), Math.round(y + (j - g.oy - TALL.ground) * k), Math.ceil(k), Math.ceil(k));
  }
}
function shadow(ctx: CanvasRenderingContext2D, x: number, y: number, k: number): void {
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(x, y - k * 0.5, 7.5 * k, 2 * k, 0, 0, Math.PI * 2);
  ctx.fill();
}
/** Пешка игры (как сейчас): подошвы — на y. */
function current(ctx: CanvasRenderingContext2D, e: LookEntry, dir: PawnDir, x: number, y: number, k: number): void {
  const f = newFrame();
  f.dir = dir;
  const s = k / PIXEL.unit;
  drawPixelFrame(ctx, e.look, f, x, y - PIXEL.footY * s, s);
}

// ——— В масштабе игры: тайл 16 px, камера ×3 ———
function scaleRow(entries: LookEntry[]): void {
  const sec = document.createElement('section');
  sec.innerHTML = '<h2>В масштабе игры (клетка — тайл 16 px, камера ×3)</h2>';
  const Z = 3;
  const variants: [string, (ctx: CanvasRenderingContext2D, e: LookEntry, x: number, y: number) => void][] = [
    ['сейчас', (ctx, e, x, y) => current(ctx, e, 'S', x, y, PIXEL.unit * Z)],
    ['высокие, тот же пиксель (рост ×1.3)', (ctx, e, x, y) => blit(ctx, paintTall(pixelSpecOf(e.look), 'S'), x, y, PIXEL.unit * Z)],
    ['высокие, рост как сейчас (пиксель мельче)', (ctx, e, x, y) => blit(ctx, paintTall(pixelSpecOf(e.look), 'S'), x, y, PIXEL.unit * Z * 0.77)],
  ];
  for (const [title, draw] of variants) {
    const c = document.createElement('canvas');
    const T = 16 * Z;
    c.width = T * 2 * entries.length + T;
    c.height = T * 4;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    for (let x = 0; x <= c.width; x += T) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, c.height); ctx.stroke(); }
    for (let y = 0; y <= c.height; y += T) { ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(c.width, y + 0.5); ctx.stroke(); }
    entries.forEach((e, i) => {
      const x = T * (2 * i + 1.5);
      const y = T * 3.5;
      shadow(ctx, x, y, Z);
      draw(ctx, e, x, y);
    });
    const card = document.createElement('div');
    card.className = 'card';
    card.append(c, Object.assign(document.createElement('div'), { textContent: title }));
    sec.append(card);
  }
  root.append(sec);
}

// ——— Каталог: сейчас | высокая со всех сторон и в шаге ———
const K = 4;
const CELLS: [TallDir, Step][] = [['S', 0], ['E', 0], ['N', 0], ['W', 0], ['S', 1], ['E', 1], ['E', 2]];
function catalog(entries: LookEntry[]): void {
  const groups = new Map<string, HTMLElement>();
  for (const e of entries) {
    let grid = groups.get(e.group);
    if (!grid) {
      const sec = document.createElement('section');
      sec.innerHTML = `<h2>${e.group}</h2>`;
      grid = document.createElement('div');
      grid.className = 'grid';
      sec.append(grid);
      root.append(sec);
      groups.set(e.group, grid);
    }
    const cw = 84;
    const c = document.createElement('canvas');
    c.width = cw * (CELLS.length + 1) + 12;
    c.height = 232;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, c.width, c.height);
    const ground = 214;
    shadow(ctx, cw / 2, ground, K);
    current(ctx, e, 'S', cw / 2, ground, K);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(cw + 5, 10, 2, c.height - 20);
    const sp = pixelSpecOf(e.look);
    CELLS.forEach(([dir, step], i) => {
      const x = cw + 12 + cw * i + cw / 2;
      shadow(ctx, x, ground, K);
      blit(ctx, paintTall(sp, dir, step), x, ground, K);
    });
    const card = document.createElement('div');
    card.className = 'card';
    card.append(c, Object.assign(document.createElement('div'), { textContent: e.title }));
    grid.append(card);
  }
}

const all = lookCatalog();
const pickTitles = ['Гражданин', 'Н1 Ватник', 'Курьер ТС', 'Патрульный', 'Офицер', 'Солдат', 'Ветеран', 'LGN.ALPHA', 'Комендант'];
scaleRow(pickTitles.map((t) => all.find((e) => e.title === t)).filter((e): e is LookEntry => !!e));
catalog(all);
