import type { UniformPiece } from '../config/uniforms';
import { letters } from './cpGearIcons';
import { fl, inside, ln, poly, shade, shp, TAU, type C2, type Pt } from './iconKit';

/** Иконки вещей следователя (config/uniforms.ts, `un_agent_*`): то же, что на пешке. Квадрат 64×64 с центром в (0, 0). */
const GOLD = '#f0c24a';
const YELLOW = '#ffd23e';
const SHIRT = '#e6e3da';
const TIE = '#2b2e36';
const LEATHER = '#4d311d';

const trace = (c: C2, pts: readonly Pt[]) => () => { pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); };

/** Рубашка с галстуком в вырезе: от ворота вниз до y. */
function shirtFront(c: C2, y: number): void {
  poly(c, SHIRT, [[-8, -25], [8, -25], [5, y], [-5, y]], 0);
  poly(c, TIE, [[-3, -23], [3, -23], [1.6, -18], [3.6, y - 5], [0, y], [-3.6, y - 5], [-1.6, -18]], 1.2);
}

function coat(c: C2, cut: string, col: string): void {
  const dark = shade(col, -0.42);
  const lite = shade(col, 0.2);
  const body = trace(c, [[-9, -26], [9, -26], [21, -19], [28, 9], [20, 12], [15, -3], [18, 28], [-18, 28], [-15, -3], [-20, 12], [-28, 9], [-21, -19]]);
  shp(c, col, body);
  ln(c, [[-15, -3], [-16, -14]], 1.8, dark);
  ln(c, [[15, -3], [16, -14]], 1.8, dark);
  if (cut === 'open') {
    // Нараспашку: подкладка, рубашка с галстуком, жетон на ремне.
    poly(c, '#0d1424', [[-7, -25], [7, -25], [8, 28], [-8, 28]], 1.6);
    shirtFront(c, 9);
    ln(c, [[-6, 10], [6, 10]], 3.4, LEATHER);
    shp(c, GOLD, () => c.rect(-7, 8, 5, 6), 1.2);
    fl(c, '#2b2e37', () => { c.rect(-5.5, 13.5, 5, 14.5); c.rect(0.5, 13.5, 5, 14.5); });
    shp(c, GOLD, () => c.rect(-7, 8, 5, 6), 1.2);
    poly(c, lite, [[-9, -26], [-5, -26], [-7, -3], [-13, -12]], 1.6);
    poly(c, lite, [[9, -26], [5, -26], [7, -3], [13, -12]], 1.6);
    poly(c, YELLOW, [[9.5, -5], [15, -5], [15, -2], [9.5, -2]], 1);
    return;
  }
  inside(c, body, () => shirtFront(c, -8));
  poly(c, lite, [[-9, -26], [-5, -26], [0, -9], [-7, -8], [-13, -15]], 1.6);
  poly(c, lite, [[9, -26], [5, -26], [0, -9], [7, -8], [13, -15]], 1.6);
  ln(c, [[1, -9], [1, 27]], 1.8, dark);
  poly(c, YELLOW, [[7, -4], [13.5, -4], [13.5, -1], [7, -1]], 1);
  if (cut === 'belted') {
    fl(c, dark, () => { for (const x of [-6, 7]) for (const y of [2, 14, 21]) { c.moveTo(x + 1.8, y); c.arc(x, y, 1.8, 0, TAU); } });
    ln(c, [[-15.5, 8], [15.5, 8]], 5, dark);
    shp(c, '#a08c56', () => c.rect(-3.5, 5, 7, 6), 1.4);
  } else {
    fl(c, dark, () => { for (const y of [0, 7, 14, 21]) { c.moveTo(-1.6, y); c.arc(-3.2, y, 1.6, 0, TAU); } });
    for (const s of [-1, 1]) ln(c, [[s * 7, 11], [s * 13, 9]], 2.4, dark);
  }
}

function suit(c: C2): void {
  // Рубашка с галстуком сверху, брюки с ремнём снизу.
  shp(c, '#2b2e37', trace(c, [[-13, 7], [13, 7], [15, 29], [3, 29], [0, 15], [-3, 29], [-15, 29]]), 2.8);
  shp(c, SHIRT, trace(c, [[-9, -27], [9, -27], [20, -21], [27, 1], [19, 5], [14, -7], [13, 8], [-13, 8], [-14, -7], [-19, 5], [-27, 1], [-20, -21]]));
  ln(c, [[-14, -7], [-15, -15]], 1.8, '#b9bbbd');
  ln(c, [[14, -7], [15, -15]], 1.8, '#b9bbbd');
  poly(c, '#f6f4ee', [[-9, -27], [-2, -21], [-7, -16], [-12, -22]], 1.6);
  poly(c, '#f6f4ee', [[9, -27], [2, -21], [7, -16], [12, -22]], 1.6);
  poly(c, TIE, [[-3, -22], [3, -22], [1.6, -16], [4.4, 1], [0, 6], [-4.4, 1], [-1.6, -16]], 1.6);
  ln(c, [[-13, 8.5], [13, 8.5]], 4, LEATHER);
  shp(c, GOLD, () => c.rect(-3, 6, 6, 5), 1.2);
}

function vest(c: C2, col: string): void {
  const body = () => { c.moveTo(-15, -25); c.lineTo(-7, -25); c.quadraticCurveTo(0, -12, 7, -25); c.lineTo(15, -25); c.quadraticCurveTo(13, -9, 22, -5); c.lineTo(20, 24); c.quadraticCurveTo(0, 29, -20, 24); c.lineTo(-22, -5); c.quadraticCurveTo(-13, -9, -15, -25); };
  const base = shade(col, 0.1);
  shp(c, base, body);
  inside(c, body, () => { for (const y of [6, 15]) ln(c, [[-24, y], [24, y]], 1.8, shade(col, 0.3)); });
  for (const s of [-1, 1]) ln(c, [[s * 11, -24], [s * 10, -10]], 2, shade(col, 0.34));
  letters(c, 0, -1, 9, 2.4, YELLOW);
}

function cap(c: C2, col: string, knit: boolean): void {
  if (knit) {
    shp(c, col, () => { c.moveTo(-22, 10); c.bezierCurveTo(-24, -30, 24, -30, 22, 10); c.closePath(); });
    for (const x of [-12, -4, 4, 12]) ln(c, [[x * 0.7, -17], [x, 3]], 1.8, shade(col, 0.16));
    shp(c, shade(col, 0.12), () => c.roundRect(-25, 5, 50, 14, 5));
    letters(c, 0, 12, 8, 2.2, YELLOW);
    return;
  }
  shp(c, shade(col, -0.35), () => { c.moveTo(-20, 11); c.quadraticCurveTo(0, 5, 20, 11); c.quadraticCurveTo(29, 21, 24, 23); c.quadraticCurveTo(0, 14, -24, 23); c.quadraticCurveTo(-29, 21, -20, 11); });
  shp(c, col, () => { c.moveTo(-21, 12); c.bezierCurveTo(-24, -28, 24, -28, 21, 12); c.quadraticCurveTo(0, 5, -21, 12); });
  ln(c, [[-11, 7], [-9, -15]], 1.6, shade(col, 0.2));
  ln(c, [[11, 7], [9, -15]], 1.6, shade(col, 0.2));
  letters(c, 0, -3, 10, 2.6, YELLOW);
}

function glasses(c: C2, dark: boolean): void {
  const frame = dark ? '#15171c' : '#2b2e36';
  for (const s of [-1, 1]) ln(c, [[s * 21, -4], [s * 29, -8]], 3.4, frame);
  ln(c, [[-6, -4], [6, -4]], 3.6, frame);
  for (const s of [-1, 1]) {
    const lens = () => (dark ? c.roundRect(s * 14 - 10, -10, 20, 17, [3, 3, 9, 9]) : c.arc(s * 14, -1, 9.5, 0, TAU));
    shp(c, dark ? '#20242c' : 'rgba(190,222,236,0.55)', lens, dark ? 3 : 4, frame);
    ln(c, [[s * 14 - 5, 1], [s * 14 + 1, -6]], 2.2, dark ? '#5d6b80' : 'rgba(255,255,255,0.85)');
  }
}

function mask(c: C2, col: string): void {
  for (const s of [-1, 1]) {
    c.beginPath();
    c.ellipse(s * 21, 0, 8, 11, 0, 0, TAU);
    c.lineWidth = 2.4;
    c.strokeStyle = '#d9dcdc';
    c.stroke();
  }
  shp(c, col, () => { c.moveTo(-21, -11); c.quadraticCurveTo(0, -19, 21, -11); c.lineTo(19, 10); c.quadraticCurveTo(0, 22, -19, 10); c.closePath(); });
  for (const y of [-5, 1, 7]) ln(c, [[-18, y], [0, y + 2.4], [18, y]], 1.7, shade(col, -0.24));
  ln(c, [[-7, -14], [7, -14]], 2.4, '#eef2f2');
}

function satchel(c: C2, col: string): void {
  ln(c, [[-19, -4], [-9, -27], [9, -27], [19, -4]], 3.6, shade(col, -0.35));
  shp(c, col, () => c.roundRect(-23, -8, 46, 32, 5));
  shp(c, shade(col, 0.14), () => { c.moveTo(-23, -5); c.quadraticCurveTo(-23, -10, -17, -10); c.lineTo(17, -10); c.quadraticCurveTo(23, -10, 23, -5); c.lineTo(20, 9); c.quadraticCurveTo(0, 14, -20, 9); c.closePath(); }, 2.4);
  for (const x of [-11, 11]) { ln(c, [[x, -8], [x, 15]], 3.6, shade(col, -0.4)); shp(c, GOLD, () => c.rect(x - 2.5, 8, 5, 5), 1.2); }
}

function camera(c: C2): void {
  ln(c, [[-19, -8], [-12, -27], [12, -27], [19, -8]], 2.8, '#2a2d33');
  shp(c, '#4a4f58', () => c.rect(-9, -15, 18, 9), 2.4);
  shp(c, '#23262c', () => c.roundRect(-25, -9, 50, 31, 4));
  fl(c, '#8c8f96', () => c.rect(-23.5, -7.5, 47, 5));
  shp(c, '#14161a', () => c.arc(0, 8, 12.5, 0, TAU), 2.6);
  shp(c, '#31404f', () => c.arc(0, 8, 8, 0, TAU), 1.8);
  fl(c, '#7fb2d8', () => c.arc(-2.5, 5.5, 3.2, 0, TAU));
  fl(c, '#ffe9a8', () => c.rect(14, 0, 6, 4));
}

/** Иконка вещи следователя; false — вещь не его, рисует общая (gearIcons.uniformIcon). */
export function agentIcon(c: C2, p: UniformPiece): boolean {
  const K = p.kit;
  if (K.suit) suit(c);
  else if (K.coat === 'agent') coat(c, K.cut ?? 'open', p.color);
  else if (K.soft) vest(c, p.color);
  else if (K.head === 'cap' || K.head === 'beanie') cap(c, p.color, K.head === 'beanie');
  else if (K.face === 'shades' || K.face === 'glasses') glasses(c, K.face === 'shades');
  else if (K.face === 'medmask') mask(c, p.color);
  else if (K.sling === 'camera') camera(c);
  else if (K.sling) satchel(c, p.color);
  else return false;
  return true;
}
