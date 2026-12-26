import { fl, inside, ln, poly, shade, shp, TAU, type C2 } from './iconKit';

/**
 * Иконки снаряжения Внутренней стражи: «Заслон» (каска с прозрачным щитком, жёсткий жилет) и «Дозор» (шлем с
 * панорамной маской, плитник, жёсткий ранец) — те же детали, что на пешке (entities/pixel/cpGear.ts). Квадрат 64×64 с
 * центром в (0, 0), цвет — самой вещи.
 */
const RANK = '#6fa0c8';
const RUBBER = '#14171b';
const NYLON = '#2b323a';
const METAL = '#a9b3bb';
const WHITE = '#e6edf0';
const EYE = '#7fd4ff';

type Hi = [number, number, number, number, number];
/** Деталь с объёмом: тень полумесяцем справа снизу, блик слева сверху, контур поверх. */
function solid(c: C2, col: string, path: () => void, lw = 2.6, hi: Hi | null = null): void {
  shp(c, col, path, 0);
  inside(c, path, () => {
    fl(c, shade(col, -0.26), () => c.rect(-40, -40, 80, 80));
    c.translate(-2.4, -2);
    fl(c, col, path);
    c.translate(2.4, 2);
    if (hi) fl(c, shade(col, 0.3), () => c.ellipse(hi[0], hi[1], hi[2], hi[3], hi[4], 0, TAU));
  });
  shp(c, 'rgba(0,0,0,0)', path, lw);
}
const box = (c: C2, x: number, y: number, w: number, h: number, r: number) => () => c.roundRect(x, y, w, h, r);
/** Обе стороны: s = −1 слева, 1 справа. */
const both = (f: (s: number) => void) => { f(-1); f(1); };

/** Буквы «ВС» линиями: центр (x, y), высота h, толщина w. */
export function letters(c: C2, x: number, y: number, h: number, w: number, col: string): void {
  const t = y - h / 2;
  const a = h * 0.6;
  c.save();
  c.lineWidth = w;
  c.strokeStyle = col;
  c.lineJoin = 'miter';
  c.lineCap = 'square';
  c.beginPath();
  const l = x - a - h * 0.14;
  c.moveTo(l, t + h);
  c.lineTo(l, t);
  c.lineTo(l + a * 0.5, t);
  c.quadraticCurveTo(l + a, t, l + a, t + h * 0.24);
  c.quadraticCurveTo(l + a, t + h * 0.48, l + a * 0.5, t + h * 0.48);
  c.lineTo(l, t + h * 0.48);
  c.moveTo(l + a * 0.5, t + h * 0.48);
  c.quadraticCurveTo(l + a * 1.1, t + h * 0.48, l + a * 1.1, t + h * 0.74);
  c.quadraticCurveTo(l + a * 1.1, t + h, l + a * 0.5, t + h);
  c.lineTo(l, t + h);
  const r = x + h * 0.2;
  c.moveTo(r + a, t + h * 0.18);
  c.quadraticCurveTo(r + a * 0.8, t, r + a * 0.5, t);
  c.quadraticCurveTo(r, t, r, t + h * 0.5);
  c.quadraticCurveTo(r, t + h, r + a * 0.5, t + h);
  c.quadraticCurveTo(r + a * 0.8, t + h, r + a, t + h * 0.82);
  c.stroke();
  c.restore();
}

// ——— «Заслон» ———
function riotHelmet(c: C2, col: string): void {
  // Валик на затылке виден сквозь щиток.
  shp(c, RUBBER, () => { c.moveTo(-17, 2); c.lineTo(17, 2); c.lineTo(14, 21); c.quadraticCurveTo(0, 26, -14, 21); c.closePath(); }, 0);
  for (const x of [-9, -3, 3, 9]) ln(c, [[x, 8], [x * 0.9, 21]], 1.6, '#2f363e');
  const glass = () => { c.moveTo(-22, 4); c.lineTo(22, 4); c.lineTo(19.5, 21); c.quadraticCurveTo(0, 32, -19.5, 21); c.closePath(); };
  shp(c, 'rgba(150,203,226,0.5)', glass, 0);
  inside(c, glass, () => {
    poly(c, 'rgba(255,255,255,0.78)', [[-17, 6], [-10, 6], [-14, 30], [-21, 30]], 0);
    poly(c, 'rgba(255,255,255,0.5)', [[-7, 6], [-4, 6], [-8, 30], [-11, 30]], 0);
    poly(c, 'rgba(255,255,255,0.35)', [[14, 6], [19, 6], [15, 30], [10, 30]], 0);
    c.lineWidth = 3;
    c.strokeStyle = 'rgba(232,247,253,0.9)';
    c.beginPath();
    c.moveTo(-19, 20);
    c.quadraticCurveTo(0, 30.5, 19, 20);
    c.stroke();
  });
  shp(c, 'rgba(0,0,0,0)', glass, 2.4);
  // Купол, лента звания, кокарда.
  solid(c, col, () => { c.moveTo(-23, 0); c.quadraticCurveTo(-24.5, -28, 0, -28); c.quadraticCurveTo(24.5, -28, 23, 0); c.closePath(); }, 2.8, [-10, -18, 7.5, 4.2, -0.6]);
  const band = () => { c.moveTo(-22.6, -3); c.quadraticCurveTo(0, -8, 22.6, -3); c.lineTo(22, -9.5); c.quadraticCurveTo(0, -15, -22, -9.5); c.closePath(); };
  shp(c, RANK, band, 0);
  inside(c, band, () => fl(c, shade(RANK, 0.45), () => c.rect(-19, -16, 12, 16)));
  shp(c, 'rgba(0,0,0,0)', band, 1.8);
  poly(c, '#c6cfd6', [[-4.6, -16], [0, -18.4], [4.6, -16], [3.8, -8.5], [0, -5.6], [-3.8, -8.5]], 1.8);
  fl(c, '#59636d', () => c.arc(0, -11.8, 1.7, 0, TAU));
  // Поля и резиновый валик щитка с шарнирами.
  solid(c, shade2(col, -0.08), box(c, -26.5, -3.4, 53, 6.4, 3), 2.2);
  shp(c, RUBBER, box(c, -23, 2.6, 46, 4.6, 2), 1.2);
  both((s) => { shp(c, '#77828c', () => c.arc(s * 23.6, 4.6, 4.5, 0, TAU), 2); fl(c, '#d5dde2', () => c.arc(s * 23.6 - 1, 3.6, 1.5, 0, TAU)); });
}

function riotVest(c: C2, col: string): void {
  // Щитки плеч: две пластины.
  both((s) => {
    solid(c, shade2(col, -0.12), box(c, s * 22.5 - 6, -5, 12, 10, 4), 2.4);
    solid(c, col, () => { c.moveTo(s * 13, -22); c.quadraticCurveTo(s * 24, -29, s * 30, -17); c.quadraticCurveTo(s * 32, -8, s * 29, -4); c.lineTo(s * 16, -4); c.closePath(); }, 2.6, s < 0 ? [-24, -18, 4, 2.4, -0.5] : [21, -19, 4, 2.2, 0.3]);
  });
  poly(c, '#1d232a', [[-17, -18], [17, -18], [19, 27], [-19, 27]], 2.6);
  // Пластины живота с пряжками по бокам.
  for (const [y, w] of [[6, 18.5], [15, 17.5]]) {
    solid(c, shade2(col, -0.06), box(c, -w, y, w * 2, 8.4, 3), 2.2);
    ln(c, [[-w + 4, y + 2.4], [w - 7, y + 2.4]], 1.5, shade(col, 0.24));
    both((s) => fl(c, METAL, () => c.rect(s * (w - 3.4) - 1.3, y + 3, 2.6, 3.4)));
  }
  shp(c, '#363f49', () => c.rect(-19, 24, 38, 4.4), 2);
  shp(c, METAL, () => c.rect(-4, 23.6, 8, 5.2), 1.6);
  // Грудная плита и полоса с буквами.
  solid(c, col, () => { c.moveTo(-17, -21); c.lineTo(-9, -22); c.quadraticCurveTo(0, -12, 9, -22); c.lineTo(17, -21); c.lineTo(18.5, -1); c.quadraticCurveTo(18, 5, 12, 5); c.lineTo(-12, 5); c.quadraticCurveTo(-18, 5, -18.5, -1); c.closePath(); }, 2.6, [-12, -15.5, 4.6, 2.6, -0.3]);
  shp(c, WHITE, () => c.rect(-18, -9.4, 36, 9.6), 1.8);
  fl(c, 'rgba(90,110,125,0.35)', () => c.rect(9, -8.5, 8.2, 7.8));
  letters(c, 0, -4.6, 6, 1.7, '#1d232a');
  // Ворот.
  shp(c, NYLON, () => { c.moveTo(-11, -28); c.quadraticCurveTo(0, -20, 11, -28); c.lineTo(10, -19); c.quadraticCurveTo(0, -10.5, -10, -19); c.closePath(); }, 2.4);
  c.save();
  c.lineWidth = 1.8;
  c.strokeStyle = '#59636d';
  c.beginPath();
  c.moveTo(-8.6, -24.4);
  c.quadraticCurveTo(0, -17.6, 8.6, -24.4);
  c.stroke();
  c.restore();
}

/** Лёгкий жилет патрульного: мягкий, без пластин и щитков плеч. */
function softVest(c: C2, col: string): void {
  solid(c, col, () => {
    c.moveTo(-17, -25); c.lineTo(-8, -26); c.quadraticCurveTo(-7, -12, 0, -10); c.quadraticCurveTo(7, -12, 8, -26); c.lineTo(17, -25);
    c.quadraticCurveTo(15, -13, 20, -7); c.lineTo(20, 24); c.quadraticCurveTo(0, 29, -20, 24); c.lineTo(-20, -7); c.quadraticCurveTo(-15, -13, -17, -25); c.closePath();
  }, 2.8, [-12.5, -17, 3.4, 5.4, 0.2]);
  for (const y of [8, 15]) { ln(c, [[-18.5, y], [18.5, y]], 2.2, shade(col, -0.38)); ln(c, [[-17.5, y + 1.8], [15, y + 1.8]], 1.1, shade(col, 0.2)); }
  shp(c, WHITE, () => c.rect(-19, -4.6, 38, 8.6), 1.8);
  letters(c, 0, -0.3, 5.4, 1.6, '#1d232a');
  // Липучки боков и пояс.
  both((s) => shp(c, NYLON, box(c, s * 20 - 3, 9.5, 6, 9, 1.6), 1.8));
  shp(c, '#363f49', box(c, -19.6, 20.4, 39.2, 4.8, 1.6), 2);
  shp(c, METAL, () => c.rect(-3.6, 20, 7.2, 5.4), 1.6);
}

// ——— «Дозор» ———
function watchHelmet(c: C2, col: string): void {
  both((s) => { shp(c, NYLON, box(c, s * 23 - 5, -9, 10, 18, 4.5), 2.4); fl(c, '#59636d', box(c, s * 23 - 2, -5, 3.4, 8, 1.7)); });
  solid(c, col, () => { c.moveTo(-22, 3); c.quadraticCurveTo(-24, -29, 0, -29); c.quadraticCurveTo(24, -29, 22, 3); c.lineTo(15, 21); c.lineTo(-15, 21); c.closePath(); }, 2.8, [-11, -18, 7, 4, -0.7]);
  // Полоса звания, скоба прибора, рельсы.
  poly(c, RANK, [[-3.8, -28.6], [3.8, -28.6], [3.4, -19], [-3.4, -19]], 1.6);
  fl(c, shade(RANK, 0.45), () => c.rect(-2.8, -27.4, 2.6, 7.6));
  shp(c, NYLON, box(c, -6.4, -19.4, 12.8, 7.4, 1.6), 1.8);
  fl(c, RUBBER, () => c.rect(-3, -17.4, 6, 3.4));
  both((s) => { ln(c, [[s * 20.6, -6], [s * 11.5, -10.6]], 4, RUBBER); fl(c, METAL, () => { c.arc(s * 19, -6.8, 1.2, 0, TAU); c.moveTo(s * 13 + 1.2, -9.8); c.arc(s * 13, -9.8, 1.2, 0, TAU); }); });
  // Панорамная маска: отражение, блик, глаза в глубине.
  const visor = () => { c.moveTo(-20.5, -5.5); c.quadraticCurveTo(0, -12.5, 20.5, -5.5); c.quadraticCurveTo(22, 9, 9, 12); c.lineTo(-9, 12); c.quadraticCurveTo(-22, 9, -20.5, -5.5); };
  shp(c, '#0f1c29', visor, 0);
  inside(c, visor, () => {
    fl(c, '#1b3850', () => { c.moveTo(-24, -14); c.lineTo(24, -14); c.lineTo(24, -4); c.quadraticCurveTo(0, 0, -24, 4); c.closePath(); });
    poly(c, 'rgba(127,185,214,0.55)', [[-19, -14], [-8, -14], [-14, 14], [-25, 14]], 0);
    poly(c, 'rgba(226,245,253,0.9)', [[-16.5, -9], [-12.5, -9.6], [-14.5, -1], [-18, -1]], 0);
    fl(c, 'rgba(127,212,255,0.3)', () => { c.ellipse(-6.5, 1.5, 6.4, 4.6, 0, 0, TAU); c.ellipse(8, 1.5, 6.4, 4.6, 0, 0, TAU); });
    fl(c, EYE, () => { c.ellipse(-6.5, 1.5, 3.6, 2.3, 0, 0, TAU); c.moveTo(11.6, 1.5); c.ellipse(8, 1.5, 3.6, 2.3, 0, 0, TAU); });
    c.lineWidth = 2;
    c.strokeStyle = 'rgba(51,104,138,0.9)';
    c.beginPath();
    c.moveTo(-10, 10.6);
    c.lineTo(9, 10.6);
    c.quadraticCurveTo(18, 8, 19.6, -1);
    c.stroke();
  });
  shp(c, 'rgba(0,0,0,0)', visor, 2.8);
  // Дыхательный блок и два фильтра кольцами.
  solid(c, shade2(col, -0.1), box(c, -7.5, 12, 15, 15, 4), 2.4);
  for (const y of [16.5, 20, 23.5]) ln(c, [[-3.6, y], [3.6, y]], 1.6, RUBBER);
  both((s) => {
    shp(c, '#59636d', () => c.arc(s * 15, 18, 8, 0, TAU), 2.4);
    fl(c, NYLON, () => c.arc(s * 15, 18, 5.2, 0, TAU));
    fl(c, RUBBER, () => c.arc(s * 15, 18, 2.2, 0, TAU));
    c.save();
    c.lineWidth = 1.7;
    c.strokeStyle = '#c6cfd6';
    c.beginPath();
    c.arc(s * 15, 18, 6.2, Math.PI * 0.95, Math.PI * 1.5);
    c.stroke();
    c.restore();
  });
}

function watchArmor(c: C2, col: string): void {
  both((s) => solid(c, col, () => { c.moveTo(s * 13, -21); c.quadraticCurveTo(s * 23, -28, s * 30, -17); c.quadraticCurveTo(s * 32, -7, s * 27, -3); c.quadraticCurveTo(s * 20, -1, s * 15, -5); c.closePath(); }, 2.6, s < 0 ? [-24, -17, 4, 2.4, -0.5] : [21, -18, 4, 2.2, 0.3]));
  // Лямки с пряжками, боковины.
  both((s) => { shp(c, NYLON, () => c.rect(s * 11.5 - 4, -29, 8, 16), 2.4); fl(c, METAL, () => c.rect(s * 11.5 - 3, -22, 6, 2.8)); });
  shp(c, NYLON, box(c, -22, 1, 44, 17, 3), 2.6);
  solid(c, col, box(c, -16.5, -17, 33, 36, 4), 2.6);
  // Нашивки звания и имени, стропы.
  shp(c, RANK, () => c.rect(-13, -13, 9.5, 6), 1.5);
  fl(c, shade(RANK, 0.45), () => c.rect(-12.2, -12.2, 3, 4.4));
  shp(c, WHITE, () => c.rect(0.5, -13, 12.5, 6), 1.5);
  ln(c, [[3, -10], [10.5, -10]], 1.5, '#59636d');
  for (const x of [-11, -5.5, 0, 5.5, 11]) ln(c, [[x - 1.8, -4], [x + 1.8, -4]], 1.7, shade(col, -0.4));
  // Магазины парами в подсумках.
  for (const i of [-1, 0, 1]) {
    const x = i * 10.8;
    for (const d of [-2.3, 2.3]) { shp(c, RUBBER, () => c.rect(x + d - 1.9, -2.4, 3.8, 7), 1); fl(c, METAL, () => c.rect(x + d - 1.2, -1.8, 2.4, 1.4)); }
    solid(c, shade2(col, 0.1), box(c, x - 4.9, 2.4, 9.8, 14, 2), 2);
    ln(c, [[x - 3.8, 7], [x + 3.8, 7]], 1.6, shade(col, -0.4));
    fl(c, NYLON, () => c.rect(x - 1, 5.4, 2, 4));
  }
  // Боевой пояс с подсумками и пряжкой.
  shp(c, '#363f49', box(c, -21, 19, 42, 6.6, 2), 2.4);
  both((s) => solid(c, NYLON, box(c, s * 15.5 - 4.6, 19.6, 9.2, 10, 2), 2.2));
  shp(c, METAL, () => c.rect(-4.4, 19.2, 8.8, 6), 1.8);
  fl(c, '#59636d', () => c.rect(-1.8, 20.8, 3.6, 2.8));
}

function hardPack(c: C2, col: string): void {
  shp(c, NYLON, box(c, -9, -31, 18, 10, 4), 2.4);
  fl(c, '#b9ab8c', box(c, -4.6, -28, 9.2, 3.6, 1.8));
  solid(c, col, box(c, -21, -24.5, 42, 51, 5.5), 2.8, [-11, -19.5, 7, 2.2, 0]);
  both((s) => { ln(c, [[s * 16, -18], [s * 16, 5]], 2, shade(col, -0.4)); ln(c, [[s * 16 - 1.6, -18], [s * 16 - 1.6, 5]], 1, shade(col, 0.24)); });
  letters(c, 0, -7, 15, 4, WHITE);
  ln(c, [[-20, 8.5], [20, 8.5]], 4.4, RUBBER);
  both((s) => { shp(c, METAL, box(c, s * 11 - 3.4, 5.6, 6.8, 5.8, 1), 1.6); fl(c, '#59636d', () => c.rect(s * 11 - 1.4, 7.4, 2.8, 2.2)); });
  solid(c, shade2(col, 0.08), box(c, -15.5, 13.5, 31, 9.5, 2.4), 2.2);
  ln(c, [[-12, 16.8], [12, 16.8]], 1.5, shade(col, -0.4));
}

/** Тот же цвет светлее или темнее в виде #rrggbb (его ещё раз осветляют детали). */
function shade2(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.round(k >= 0 ? v + (255 - v) * k : v * (1 + k)).toString(16).padStart(2, '0');
  return `#${f((n >> 16) & 255)}${f((n >> 8) & 255)}${f(n & 255)}`;
}

export type CpIcon = 'flakHelmet' | 'reconHelmet' | 'flak' | 'light' | 'recon' | 'pack';
const DRAW: Record<CpIcon, (c: C2, col: string) => void> = { flakHelmet: riotHelmet, flak: riotVest, light: softVest, reconHelmet: watchHelmet, recon: watchArmor, pack: hardPack };
export function cpIcon(c: C2, kind: CpIcon, col: string): void {
  DRAW[kind](c, col);
}
