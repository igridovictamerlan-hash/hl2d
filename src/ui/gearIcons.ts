import type { ClothSlot } from '../config/clothes';
import type { UniformPiece } from '../config/uniforms';
import { agentIcon } from './agentIcons';
import { cpIcon } from './cpGearIcons';
import { fl, inside, ln, OUT, poly, shade, shp, TAU, type C2, type Pt } from './iconKit';

/**
 * Иконки того, что носят (инвентарь, лавки, обыск): у каждого вида шлема, брони, маски и одежды — свой рисунок цветом
 * самой вещи, тот же вид, что на пешке (entities/pixel). Квадрат 64×64 с центром в (0, 0), как у ui/icons.ts.
 */

// ——————————————————————— ткань: верх, низ, убор, шея, обувь ———————————————————————

type Coat = 'coat' | 'jacket';
/** Контур куртки (подол y = 20) или пальто (27): плечи, рукава отдельно от корпуса. */
function coatPath(c: C2, len: Coat): void {
  const b = len === 'coat' ? 27 : 20;
  const pts: Pt[] = [[-9, -25], [9, -25], [21, -18], [28, 10], [20, 13], [15, -3], [17, b], [-17, b], [-15, -3], [-20, 13], [-28, 10], [-21, -18]];
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
}
const LONG = new Set(['ragcoat', 'trench', 'camel', 'fur', 'greatcoat']);

/** Швы рукавов и тень по краю — чтобы рукав читался отдельно. */
function sleeves(c: C2, dark: string): void {
  ln(c, [[-15, -3], [-16, -14]], 1.8, dark);
  ln(c, [[15, -3], [16, -14]], 1.8, dark);
}

function buttons(c: C2, xs: number[], ys: number[], col: string): void {
  fl(c, col, () => { for (const x of xs) for (const y of ys) { c.moveTo(x + 1.7, y); c.arc(x, y, 1.7, 0, TAU); } });
}

function outerIcon(c: C2, f: string, col: string): void {
  const dark = shade(col, -0.35);
  const lite = shade(col, 0.16);
  if (f === 'sack') {
    // Накидка из мешковины: без рукавов, верёвка, рваный край.
    poly(c, col, [[-7, -24], [7, -24], [22, -10], [25, 18], [17, 15], [10, 21], [3, 16], [-5, 22], [-12, 16], [-19, 20], [-25, 16], [-22, -10]]);
    fl(c, dark, () => c.ellipse(0, -23, 6, 3.5, 0, 0, TAU));
    ln(c, [[-22, 5], [22, 5]], 3, '#a8946a');
    for (const [x, y] of [[-12, -8], [8, -4], [-6, 12], [14, 10]] as Pt[]) ln(c, [[x, y], [x + 5, y]], 1.4, dark);
    return;
  }
  if (f === 'cape') {
    poly(c, col, [[-9, -24], [9, -24], [17, -8], [26, 27], [9, 23], [0, 27], [-9, 23], [-26, 27], [-17, -8]]);
    for (const x of [-10, 0, 10]) ln(c, [[x * 0.4, -14], [x * 1.4, 20]], 1.8, dark);
    shp(c, '#d9b24a', () => c.arc(0, -21, 4, 0, TAU), 2);
    return;
  }
  const len: Coat = LONG.has(f) ? 'coat' : 'jacket';
  const b = len === 'coat' ? 27 : 20;
  shp(c, col, () => coatPath(c, len));
  sleeves(c, dark);
  const lapels = (inner: string, deep: number) => {
    fl(c, inner, () => { c.moveTo(-7, -23.5); c.lineTo(0, deep); c.lineTo(7, -23.5); c.closePath(); });
    poly(c, lite, [[-9, -24], [-4, -24], [0, deep], [-8, -8], [-13, -14]], 1.6);
    poly(c, lite, [[9, -24], [4, -24], [0, deep], [8, -8], [13, -14]], 1.6);
  };
  switch (f) {
    case 'blazer': case 'suit': case 'tux':
      lapels('#ece6d6', 4);
      poly(c, f === 'tux' ? '#17181b' : '#7c3f34', f === 'tux' ? [[-4, -21], [0, -19], [4, -21], [4, -16], [0, -18], [-4, -16]] : [[-1.6, -21], [1.6, -21], [2.4, -4], [0, 0], [-2.4, -4]], 1.2);
      ln(c, [[0, 4], [0, b - 2]], 1.8, dark);
      buttons(c, [2.6], [9, 14], '#c3b48a');
      if (f === 'suit') ln(c, [[-11, -4], [-6, -4]], 2, '#ece6d6');
      return;
    case 'cardigan':
      fl(c, '#d8d2c2', () => { c.moveTo(-6, -23.5); c.lineTo(0, 0); c.lineTo(6, -23.5); c.closePath(); });
      ln(c, [[-6, -23], [0, 0], [0, b - 2]], 2.4, lite);
      ln(c, [[6, -23], [0, 0]], 2.4, lite);
      buttons(c, [3], [3, 9, 15], '#e6dcc0');
      for (const x of [-10, 6]) ln(c, [[x, 10], [x + 5, 10]], 1.8, dark);
      return;
    case 'quilted':
      ln(c, [[0, -24], [0, b - 1]], 2, dark);
      for (const y of [-13, -6, 1, 8, 14]) ln(c, [[-14, y], [14, y]], 1.6, dark);
      fl(c, lite, () => { c.rect(-9, -25, 18, 4); });
      return;
    case 'zip':
      fl(c, lite, () => { c.moveTo(-9, -24.5); c.lineTo(0, -14); c.lineTo(9, -24.5); c.closePath(); });
      ln(c, [[0, -14], [0, b - 1]], 2.6, '#c3c8cf');
      ln(c, [[-16, b - 3], [16, b - 3]], 2.4, dark);
      ln(c, [[-11, 4], [-6, 9]], 2, dark);
      ln(c, [[11, 4], [6, 9]], 2, dark);
      return;
    case 'peacoat': case 'trench': case 'greatcoat':
      lapels(f === 'greatcoat' ? '#3a4048' : '#d8d2c2', -10);
      ln(c, [[1, -10], [1, b - 2]], 1.8, dark);
      buttons(c, [-6, 7], f === 'trench' ? [-3, 11, 18] : [-3, 5, 13], f === 'greatcoat' ? '#b9c0c8' : f === 'peacoat' ? '#d9b24a' : '#4a3b28');
      if (f === 'trench') { ln(c, [[-15, 5], [15, 5]], 4, dark); shp(c, '#c9b07a', () => c.rect(-3, 2.5, 6, 5), 1.4); }
      if (f === 'greatcoat') ln(c, [[-15, 1], [15, 1]], 2.6, '#15171a');
      return;
    case 'french':
      fl(c, lite, () => c.rect(-7, -26, 14, 5));
      ln(c, [[0, -22], [0, b - 1]], 1.8, dark);
      buttons(c, [0], [-15, -8, -1, 6, 13], '#d9b24a');
      for (const x of [-12, 5]) shp(c, lite, () => c.rect(x, -11, 7, 6), 1.4);
      return;
    case 'camel': case 'fur': {
      if (f === 'fur') fl(c, shade(col, 0.18), () => { for (const [x, y] of [[-10, 0], [6, -4], [-5, 10], [10, 8], [-12, 18], [2, 19], [12, 20], [-22, 0], [22, 2]] as Pt[]) { c.moveTo(x + 2.4, y); c.arc(x, y, 2.4, 0, TAU); } });
      ln(c, [[0, -8], [0, b - 2]], 1.8, dark);
      const fur = f === 'fur' ? shade(col, 0.28) : '#5a4434';
      shp(c, fur, () => { c.moveTo(-14, -20); c.quadraticCurveTo(-8, -28, 0, -26); c.quadraticCurveTo(8, -28, 14, -20); c.quadraticCurveTo(8, -10, 0, -8); c.quadraticCurveTo(-8, -10, -14, -20); }, 2);
      buttons(c, [3], [2, 11], '#3a2f22');
      return;
    }
    case 'ragcoat':
      lapels('#4a4440', -10);
      ln(c, [[0, -10], [0, b - 2]], 1.8, dark);
      ln(c, [[-15, 5], [15, 5]], 2.6, '#a08a5c');
      shp(c, '#8a7b60', () => c.rect(6, 11, 7, 7), 1.4);
      fl(c, OUT, () => { for (const x of [-12, -4, 5]) { c.moveTo(x - 2.5, b + 1); c.lineTo(x, b - 5); c.lineTo(x + 2.5, b + 1); } });
      return;
    default:
      lapels('#d8d2c2', -8);
      ln(c, [[0, -8], [0, b - 2]], 1.8, dark);
  }
}

/** Рубаха с длинными рукавами. */
function longSleeve(c: C2): void {
  const pts: Pt[] = [[-10, -23], [10, -23], [21, -16], [27, 12], [19, 15], [14, -3], [15, 23], [-15, 23], [-14, -3], [-19, 15], [-27, 12], [-21, -16]];
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
}
function teePath(c: C2): void {
  c.moveTo(-12, -22); c.lineTo(-24, -13); c.lineTo(-18, -3); c.lineTo(-14, -6); c.lineTo(-14, 23); c.lineTo(14, 23); c.lineTo(14, -6); c.lineTo(18, -3); c.lineTo(24, -13); c.lineTo(12, -22); c.quadraticCurveTo(0, -13, -12, -22); c.closePath();
}
function tankPath(c: C2): void {
  c.moveTo(-13, -24); c.lineTo(-7, -24); c.quadraticCurveTo(0, -6, 7, -24); c.lineTo(13, -24); c.quadraticCurveTo(11, -10, 16, -5); c.lineTo(16, 24); c.lineTo(-16, 24); c.lineTo(-16, -5); c.quadraticCurveTo(-11, -10, -13, -24); c.closePath();
}
function dressPath(c: C2): void {
  const pts: Pt[] = [[-9, -25], [9, -25], [18, -17], [15, -9], [11, -11], [11, 0], [24, 26], [-24, 26], [-11, 0], [-11, -11], [-15, -9], [-18, -17]];
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
}

function topIcon(c: C2, f: string, col: string): void {
  const dark = shade(col, -0.32);
  const lite = shade(col, 0.18);
  const collar = () => { poly(c, lite, [[-10, -24], [0, -15], [-7, -11], [-13, -20]], 1.8); poly(c, lite, [[10, -24], [0, -15], [7, -11], [13, -20]], 1.8); };
  switch (f) {
    case 'undershirt':
      shp(c, col, () => tankPath(c));
      for (const x of [-9, -3, 3, 9]) ln(c, [[x, -2], [x, 21]], 1.2, shade(col, -0.12));
      return;
    case 'telnyashka':
      shp(c, '#e6e1d4', () => tankPath(c));
      inside(c, () => tankPath(c), () => { for (const y of [-17, -9, -1, 7, 15, 22]) ln(c, [[-20, y], [20, y]], 3.4, col); });
      shp(c, 'rgba(0,0,0,0)', () => tankPath(c));
      return;
    case 'tee':
      shp(c, col, () => teePath(c));
      ln(c, [[-14, -6], [-15, -14]], 1.6, dark);
      ln(c, [[14, -6], [15, -14]], 1.6, dark);
      return;
    case 'dress': case 'chintz': case 'gown':
      shp(c, col, () => dressPath(c));
      if (f === 'chintz') inside(c, () => dressPath(c), () => fl(c, shade(col, 0.45), () => { for (const [x, y] of [[-4, -16], [6, -12], [-3, -4], [-12, 12], [0, 8], [11, 14], [-6, 20], [7, 22], [17, 23], [-17, 23]] as Pt[]) { c.moveTo(x + 1.8, y); c.arc(x, y, 1.8, 0, TAU); } }));
      else for (const x of [-7, 0, 7]) ln(c, [[x * 0.8, 4], [x * 2, 24]], 1.6, dark);
      ln(c, [[-11, 0], [11, 0]], 3, f === 'gown' ? '#d9b24a' : dark);
      return;
    default:
      break;
  }
  shp(c, col, () => longSleeve(c));
  if (f === 'plaid') {
    inside(c, () => longSleeve(c), () => { for (const x of [-20, -8, 4, 16]) ln(c, [[x, -26], [x, 26]], 3, dark); for (const y of [-14, -3, 8, 19]) ln(c, [[-30, y], [30, y]], 3, dark); });
    shp(c, 'rgba(0,0,0,0)', () => longSleeve(c));
  }
  if (f === 'argyle') for (const [x, y] of [[-7, -5], [7, -5], [0, 5], [-7, 15], [7, 15]] as Pt[]) fl(c, '#c9a86a', () => { c.moveTo(x, y - 6); c.lineTo(x + 4.5, y); c.lineTo(x, y + 6); c.lineTo(x - 4.5, y); c.closePath(); });
  sleeves(c, dark);
  if (f === 'turtleneck') {
    shp(c, lite, () => c.roundRect(-8, -28, 16, 9, 3), 2);
    ln(c, [[-14, 19], [14, 19]], 1.6, dark);
  } else if (f === 'sweater' || f === 'argyle') {
    fl(c, lite, () => { c.ellipse(0, -22, 9, 4.5, 0, 0, Math.PI); });
    for (const x of [-12, -6, 0, 6, 12]) ln(c, [[x, 18], [x, 22]], 1.6, dark);
    if (f === 'sweater') for (const y of [-6, 2, 10]) ln(c, [[-11, y], [11, y]], 1.2, dark);
  } else if (f === 'blouse') {
    collar();
    poly(c, lite, [[0, -13], [-8, -8], [-6, -2], [0, -10], [6, -2], [8, -8]], 1.6);
  } else {
    collar();
    ln(c, [[0, -15], [0, 21]], 1.6, dark);
    buttons(c, [3], [-6, 2, 10], shade(col, 0.4));
  }
}

function hatIcon(c: C2, f: string, col: string): void {
  const dark = shade(col, -0.32);
  const lite = shade(col, 0.18);
  switch (f) {
    case 'fedora': case 'bowler': case 'tophat': {
      const top = f === 'tophat' ? -27 : -14;
      const w = f === 'tophat' ? 17 : 15;
      shp(c, dark, () => c.ellipse(0, 12, 29, 7, 0, 0, TAU));
      shp(c, col, () => {
        c.moveTo(-w + 1, 12);
        c.lineTo(-w, top + 4);
        if (f === 'bowler') c.bezierCurveTo(-w, top - 10, w, top - 10, w, top + 4);
        else if (f === 'fedora') { c.quadraticCurveTo(-8, top - 5, 0, top + 2); c.quadraticCurveTo(8, top - 5, w, top + 4); } else c.lineTo(w, top + 4);
        c.lineTo(w - 1, 12);
        c.closePath();
      });
      fl(c, f === 'tophat' ? '#6e1f2a' : shade(col, -0.55), () => c.rect(-w + 1.5, 3, w * 2 - 3, 5.5));
      ln(c, [[-w + 5, top + 6], [-w + 5, 0]], 2.4, lite);
      return;
    }
    case 'kerchief':
      shp(c, col, () => { c.moveTo(-23, 12); c.quadraticCurveTo(-23, -24, 0, -24); c.quadraticCurveTo(23, -24, 23, 12); c.quadraticCurveTo(12, 8, 6, 18); c.lineTo(9, 27); c.lineTo(0, 21); c.lineTo(-9, 27); c.lineTo(-6, 18); c.quadraticCurveTo(-12, 8, -23, 12); });
      shp(c, shade(col, -0.6), () => { c.moveTo(-13, 6); c.quadraticCurveTo(-13, -12, 0, -12); c.quadraticCurveTo(13, -12, 13, 6); c.quadraticCurveTo(6, 14, 0, 16); c.quadraticCurveTo(-6, 14, -13, 6); }, 2);
      fl(c, 'rgba(255,255,255,0.6)', () => { for (const [x, y] of [[-15, -8], [-6, -18], [6, -18], [15, -8], [-18, 3], [18, 3]] as Pt[]) { c.moveTo(x + 1.8, y); c.arc(x, y, 1.8, 0, TAU); } });
      return;
    case 'hood':
      shp(c, col, () => { c.moveTo(-25, 24); c.quadraticCurveTo(-27, -26, 0, -27); c.quadraticCurveTo(27, -26, 25, 24); c.closePath(); });
      shp(c, '#14120e', () => { c.moveTo(-13, 14); c.quadraticCurveTo(-16, -14, 0, -15); c.quadraticCurveTo(16, -14, 13, 14); c.quadraticCurveTo(0, 21, -13, 14); }, 2);
      ln(c, [[-6, 18], [-7, 26]], 1.8, '#d8d2c2');
      ln(c, [[6, 18], [7, 26]], 1.8, '#d8d2c2');
      return;
    case 'beret':
      shp(c, col, () => { c.moveTo(-20, 8); c.bezierCurveTo(-34, -8, -10, -20, 8, -17); c.bezierCurveTo(30, -15, 32, 2, 18, 8); c.closePath(); });
      shp(c, dark, () => c.roundRect(-20, 6, 38, 6, 3), 2);
      ln(c, [[6, -17], [8, -22]], 3, OUT);
      fl(c, lite, () => c.ellipse(-6, -8, 10, 4, -0.2, 0, TAU));
      return;
    case 'flatcap':
      shp(c, dark, () => { c.moveTo(4, 6); c.quadraticCurveTo(26, 3, 31, 12); c.quadraticCurveTo(18, 15, 2, 12); c.closePath(); });
      shp(c, col, () => { c.moveTo(-24, 9); c.bezierCurveTo(-28, -12, -4, -18, 8, -13); c.quadraticCurveTo(24, -8, 24, 7); c.quadraticCurveTo(0, 13, -24, 9); });
      ln(c, [[-2, -15], [2, 9]], 1.6, dark);
      ln(c, [[-14, -11], [-12, 9]], 1.6, dark);
      shp(c, lite, () => c.arc(0, -15, 2.4, 0, TAU), 1.4);
      return;
    case 'pillbox':
      shp(c, col, () => c.roundRect(-19, -9, 38, 19, 4));
      shp(c, lite, () => c.ellipse(0, -9, 19, 5, 0, 0, TAU), 2);
      shp(c, '#e8e2d4', () => { c.moveTo(12, 0); c.quadraticCurveTo(14, -24, 26, -26); c.quadraticCurveTo(26, -10, 15, 2); c.closePath(); }, 1.8);
      return;
    case 'peaked':
      // Фуражка: широкая тулья, околыш, лакированный козырёк, кокарда.
      shp(c, '#14161a', () => { c.moveTo(-15, 12); c.quadraticCurveTo(0, 26, 18, 12); c.quadraticCurveTo(0, 16, -15, 12); });
      shp(c, col, () => { c.moveTo(-17, 6); c.quadraticCurveTo(-34, -10, -20, -15); c.quadraticCurveTo(0, -23, 20, -15); c.quadraticCurveTo(34, -10, 17, 6); c.closePath(); });
      shp(c, '#7f9ab8', () => c.roundRect(-17, 4, 34, 9, 2), 2);
      shp(c, '#d9b24a', () => c.arc(0, 0, 4.5, 0, TAU), 2);
      fl(c, lite, () => c.ellipse(-9, -11, 8, 3, -0.25, 0, TAU));
      return;
    case 'cadet':
      // Пилотка: клин с отворотом и звёздочкой.
      shp(c, col, () => { c.moveTo(-26, 10); c.quadraticCurveTo(-16, -18, 4, -17); c.quadraticCurveTo(24, -10, 27, 10); c.quadraticCurveTo(0, 16, -26, 10); });
      shp(c, dark, () => { c.moveTo(-26, 10); c.quadraticCurveTo(-4, -8, 27, 10); c.quadraticCurveTo(0, 16, -26, 10); }, 2);
      shp(c, '#d9b24a', () => c.arc(9, 3, 3.4, 0, TAU), 1.8);
      return;
    case 'fieldcap':
      shp(c, dark, () => { c.moveTo(2, 6); c.quadraticCurveTo(26, 5, 31, 13); c.quadraticCurveTo(16, 17, 0, 13); c.closePath(); });
      shp(c, col, () => { c.moveTo(-22, 11); c.lineTo(-20, -12); c.quadraticCurveTo(0, -20, 18, -12); c.lineTo(20, 9); c.quadraticCurveTo(0, 14, -22, 11); });
      ln(c, [[-21, 3], [19, 2]], 1.8, dark);
      fl(c, lite, () => c.ellipse(-6, -10, 9, 3.5, -0.1, 0, TAU));
      return;
    default:
      // Вязаная шапка, ушанка, шапка с помпоном: купол с отворотом.
      if (f === 'ushanka') { shp(c, dark, () => c.roundRect(-27, 0, 11, 25, 5)); shp(c, dark, () => c.roundRect(16, 0, 11, 25, 5)); }
      shp(c, col, () => { c.moveTo(-21, 8); c.quadraticCurveTo(-21, -23, 0, -23); c.quadraticCurveTo(21, -23, 21, 8); c.closePath(); });
      if (f !== 'ushanka') for (const x of [-10, 0, 10]) ln(c, [[x, -19 + Math.abs(x) * 0.4], [x * 1.2, 4]], 1.6, dark);
      shp(c, f === 'ushanka' ? shade(col, 0.24) : dark, () => c.roundRect(-23, 3, 46, 12, 5));
      if (f === 'ushanka') fl(c, 'rgba(255,255,255,0.25)', () => { for (const x of [-16, -8, 0, 8, 16]) { c.moveTo(x + 1.6, 9); c.arc(x, 9, 1.6, 0, TAU); } });
      if (f === 'pompom') shp(c, '#ece6d6', () => c.arc(0, -25, 6.5, 0, TAU), 2.4);
  }
}

function neckIcon(c: C2, f: string, col: string): void {
  const dark = shade(col, -0.32);
  if (f === 'pearls') {
    for (let k = 0; k < 11; k++) {
      const a = Math.PI * (k / 10);
      shp(c, '#efeae0', () => c.arc(-Math.cos(a) * 21, -11 + Math.sin(a) * 25, 3.8, 0, TAU), 1.6);
    }
  } else if (f === 'bow') {
    poly(c, col, [[0, 0], [-23, -13], [-23, 13]]);
    poly(c, col, [[0, 0], [23, -13], [23, 13]]);
    shp(c, dark, () => c.roundRect(-5, -6, 10, 12, 3), 2.4);
  } else if (f === 'tie') {
    poly(c, col, [[-6, -26], [6, -26], [3.5, -17], [8, 16], [0, 27], [-8, 16], [-3.5, -17]]);
    ln(c, [[-4, -17], [4, -17]], 2, dark);
    for (const y of [-6, 3, 12]) ln(c, [[-6, y + 4], [6, y - 3]], 2.2, dark);
  } else if (f === 'facemask' || f === 'mask') {
    // Платок, натянутый на лицо: треугольник с узлами по бокам.
    shp(c, dark, () => { c.moveTo(-20, -10); c.lineTo(-29, -16); c.lineTo(-27, -4); c.closePath(); c.moveTo(20, -10); c.lineTo(29, -16); c.lineTo(27, -4); c.closePath(); }, 2);
    shp(c, col, () => { c.moveTo(-22, -13); c.quadraticCurveTo(0, -21, 22, -13); c.quadraticCurveTo(18, 12, 0, 24); c.quadraticCurveTo(-18, 12, -22, -13); });
    ln(c, [[-15, -6], [-4, 2]], 1.8, dark);
    ln(c, [[15, -6], [4, 2]], 1.8, dark);
    ln(c, [[-9, 6], [0, 12], [9, 6]], 1.8, dark);
  } else if (f === 'shawl') {
    shp(c, col, () => { c.moveTo(-28, -8); c.quadraticCurveTo(0, -26, 28, -8); c.lineTo(22, 6); c.quadraticCurveTo(8, 0, 4, 22); c.lineTo(-4, 22); c.quadraticCurveTo(-8, 0, -22, 6); c.closePath(); });
    ln(c, [[-20, -4], [0, -10], [20, -4]], 2, dark);
    for (const x of [-3, 0, 3]) ln(c, [[x, 22], [x * 1.4, 27]], 1.8, shade(col, 0.3));
  } else {
    // Шарф: виток и два конца с бахромой.
    shp(c, dark, () => c.roundRect(2, -4, 11, 26, 3), 2.6);
    shp(c, col, () => c.roundRect(-22, -18, 44, 14, 7));
    shp(c, col, () => c.roundRect(-13, -8, 12, 32, 3));
    ln(c, [[-15, -11], [15, -11]], 1.8, dark);
    for (const y of [8, 15]) ln(c, [[-12, y], [-2, y]], 2.6, shade(col, 0.32));
    for (const x of [-11, -7, -3]) ln(c, [[x, 24], [x, 28]], 1.8, col);
  }
}

function feetIcon(c: C2, f: string, col: string): void {
  const dark = shade(col, -0.35);
  for (const [dx, dy, tone] of [[-9, -4, -0.18], [4, 4, 0]] as [number, number, number][]) {
    c.save();
    c.translate(dx, dy);
    const k = tone ? shade(col, tone) : col;
    if (f === 'shoes') {
      shp(c, k, () => { c.moveTo(-15, -6); c.lineTo(-2, -7); c.quadraticCurveTo(6, 2, 17, 3); c.quadraticCurveTo(21, 6, 20, 11); c.lineTo(-15, 11); c.closePath(); });
      ln(c, [[-15, 12], [20, 12]], 3, '#14120e');
      ln(c, [[2, 0], [8, -1]], 2, dark);
      fl(c, 'rgba(255,255,255,0.35)', () => c.ellipse(12, 6, 4, 1.6, 0.2, 0, TAU));
    } else if (f === 'valenki') {
      shp(c, k, () => { c.moveTo(-13, -22); c.lineTo(5, -22); c.lineTo(6, 2); c.quadraticCurveTo(20, 2, 20, 11); c.quadraticCurveTo(20, 15, 14, 15); c.lineTo(-14, 15); c.closePath(); });
      ln(c, [[-13, -16], [5, -16]], 1.8, dark);
    } else {
      shp(c, k, () => { c.moveTo(-12, -20); c.lineTo(3, -20); c.lineTo(4, 1); c.quadraticCurveTo(18, 2, 19, 11); c.lineTo(-13, 11); c.closePath(); });
      ln(c, [[-14, 13], [20, 13]], 4, '#14120e');
      for (const y of [-13, -7, -1]) ln(c, [[-3, y], [4, y + 1]], 2, '#d8cfb8');
    }
    c.restore();
  }
}

/** Вещь из ателье: слот, фасон (config/clothes.ts) и цвет. */
export function clothIcon(c: C2, slot: ClothSlot, fashion: string, col: string): void {
  if (slot === 'hat') hatIcon(c, fashion, col);
  else if (slot === 'outer') outerIcon(c, fashion, col);
  else if (slot === 'top') topIcon(c, fashion, col);
  else if (slot === 'neck') neckIcon(c, fashion, col);
  else feetIcon(c, fashion, col);
}

// ——————————————————————— форма и броня ———————————————————————

/** Комбинезон: рукава и штанины; одежда роли без своего низа — тем же рисунком. */
export function jumpsuitIcon(c: C2, col: string): void {
  const dark = shade(col, -0.32);
  poly(c, col, [[-9, -26], [9, -26], [20, -19], [26, 4], [18, 7], [13, -6], [14, 27], [3, 27], [0, 7], [-3, 27], [-14, 27], [-13, -6], [-18, 7], [-26, 4], [-20, -19]]);
  fl(c, shade(col, 0.18), () => { c.moveTo(-9, -25); c.lineTo(0, -15); c.lineTo(9, -25); c.closePath(); });
  ln(c, [[0, -15], [0, 6]], 1.8, dark);
  ln(c, [[-13, 2], [13, 2]], 3, dark);
  shp(c, shade(col, 0.1), () => c.rect(4, -11, 7, 6), 1.4);
}

/** Пятна камуфляжа внутри контура. */
function camo(c: C2, path: () => void, colors: string): void {
  const list = colors.split(' ').filter(Boolean);
  if (!list.length) return;
  inside(c, path, () => {
    const at: Pt[] = [[-20, -8], [-9, -15], [4, -9], [15, -16], [22, 2], [-14, 4], [-2, 3], [11, 5], [-22, 9], [-8, 14], [5, 15], [14, 21], [-15, 22]];
    at.forEach(([x, y], i) => fl(c, list[i % list.length], () => c.ellipse(x, y, 6 + (i % 3), 3.4 + (i % 2), (i % 5) * 0.5 - 1, 0, TAU)));
  });
  shp(c, 'rgba(0,0,0,0)', path);
}

function shirtIcon(c: C2, p: UniformPiece): void {
  const col = p.color;
  const dark = shade(col, -0.35);
  const lite = shade(col, 0.2);
  shp(c, col, () => longSleeve(c));
  if (p.kit.camo) camo(c, () => longSleeve(c), p.kit.camo);
  sleeves(c, dark);
  poly(c, lite, [[-10, -24], [0, -15], [-7, -11], [-13, -20]], 1.8);
  poly(c, lite, [[10, -24], [0, -15], [7, -11], [13, -20]], 1.8);
  ln(c, [[0, -15], [0, 12]], 1.6, dark);
  for (const x of [-11, 4]) { shp(c, shade(col, 0.08), () => c.rect(x, -7, 7, 8), 1.5); ln(c, [[x, -4], [x + 7, -4]], 1.4, dark); }
  ln(c, [[-14, 14], [14, 14]], 4.4, p.kit.belt ?? '#2c2a24');
  shp(c, '#b9a05a', () => c.rect(-3, 11.5, 6, 5), 1.4);
}

function helmetIcon(c: C2, p: UniformPiece): void {
  const K = p.kit;
  const col = K.headColor ?? p.color;
  const dark = shade(col, -0.35);
  const lite = shade(col, 0.22);
  const eye = K.eye ?? '#6fd0ff';
  switch (K.head) {
    case 'flak':
      cpIcon(c, 'flakHelmet', col);
      return;
    case 'recon':
      cpIcon(c, 'reconHelmet', col);
      return;
    case 'marine': {
      // Силовой шлем: высокие боковые пластины, полоса звания, узкий визор с огнём.
      const trim = K.trim ?? '#d9b24a';
      poly(c, col, [[-24, 22], [-26, -6], [-15, -24], [0, -28], [15, -24], [26, -6], [24, 22], [12, 27], [-12, 27]]);
      poly(c, lite, [[-24, 20], [-25, -5], [-15, -22], [-12, -6], [-14, 22]], 1.8);
      poly(c, dark, [[24, 20], [25, -5], [15, -22], [12, -6], [14, 22]], 1.8);
      shp(c, K.visor ?? '#0d0f12', () => { c.moveTo(-13, -8); c.quadraticCurveTo(0, -15, 13, -8); c.lineTo(11, 9); c.quadraticCurveTo(0, 14, -11, 9); c.closePath(); }, 2.2);
      ln(c, [[0, -27], [0, -13]], 5, trim);
      fl(c, eye, () => { if (K.eyes === 2) { c.ellipse(-5, -1, 3, 2.4, 0, 0, TAU); c.ellipse(5, -1, 3, 2.4, 0, 0, TAU); } else c.ellipse(4, -1, 4.5, 2.8, 0, 0, TAU); });
      for (const y of [17, 22]) ln(c, [[-7, y], [7, y]], 2, dark);
      return;
    }
    default: {
      // Армейский MICH: вырез над ухом, рельсы, чехол, очки на шлеме, крепление ПНВ.
      const dome = () => { c.moveTo(-24, 5); c.quadraticCurveTo(-25, -24, 0, -24); c.quadraticCurveTo(25, -24, 24, 5); c.lineTo(18, 5); c.quadraticCurveTo(17, 15, 9, 15); c.lineTo(-9, 15); c.quadraticCurveTo(-17, 15, -18, 5); c.closePath(); };
      shp(c, dark, () => { c.arc(-21, 9, 7, 0, TAU); c.moveTo(28, 9); c.arc(21, 9, 7, 0, TAU); }, 2.6);
      shp(c, col, dome);
      if (K.headCamo) camo(c, dome, K.headCamo);
      ln(c, [[-19, 1], [-9, -3]], 3, dark);
      ln(c, [[19, 1], [9, -3]], 3, dark);
      ln(c, [[-12, 9], [12, 9]], 2, dark);
      if (!K.headCamo) fl(c, lite, () => c.ellipse(-9, -14, 8, 4.5, -0.45, 0, TAU));
      if (K.hgoggles) {
        shp(c, '#2b2d31', () => c.roundRect(-17, -15, 34, 12, 5), 2.2);
        fl(c, K.hgoggles, () => { c.roundRect(-14, -12.5, 12.5, 7, 3); c.roundRect(1.5, -12.5, 12.5, 7, 3); });
      }
      if (K.nvg) { shp(c, '#0f1012', () => c.rect(-6, -22, 12, 9), 2); shp(c, '#3a3f45', () => c.roundRect(-4, -28, 8, 9, 2), 2); fl(c, '#7be07b', () => c.arc(0, -17.5, 2, 0, TAU)); }
    }
  }
}

function faceIcon(c: C2, p: UniformPiece): void {
  const K = p.kit;
  if (K.face === 'goggles') {
    const g = K.goggles ?? '#ff8a3a';
    ln(c, [[-29, -2], [29, -2]], 7, '#3a3226');
    shp(c, '#2b2d31', () => c.roundRect(-24, -13, 48, 23, 9));
    shp(c, g, () => c.roundRect(-20, -9, 18, 15, 6), 2);
    shp(c, g, () => c.roundRect(2, -9, 18, 15, 6), 2);
    fl(c, 'rgba(255,255,255,0.55)', () => { c.ellipse(-15, -5, 3.4, 1.8, -0.5, 0, TAU); c.ellipse(7, -5, 3.4, 1.8, -0.5, 0, TAU); });
    return;
  }
  if (K.face === 'balaclava') {
    const col = K.maskColor ?? p.color;
    shp(c, col, () => { c.moveTo(-19, 26); c.lineTo(-20, -4); c.quadraticCurveTo(-20, -27, 0, -27); c.quadraticCurveTo(20, -27, 20, -4); c.lineTo(19, 26); c.quadraticCurveTo(0, 21, -19, 26); });
    shp(c, '#d8a884', () => c.roundRect(-14, -9, 28, 10, 5), 2.2);
    fl(c, OUT, () => { c.arc(-6, -4, 2, 0, TAU); c.moveTo(8, -4); c.arc(6, -4, 2, 0, TAU); });
    for (const x of [-10, 0, 10]) ln(c, [[x, 6], [x, 20]], 1.6, shade(col, -0.35));
    return;
  }
  const s10 = K.face === 's10';
  const col = K.maskColor ?? p.color;
  const lens = K.lens ?? '#7fb0c8';
  shp(c, col, () => { c.moveTo(-20, -15); c.quadraticCurveTo(0, -28, 20, -15); c.quadraticCurveTo(24, 6, 11, 18); c.lineTo(-11, 18); c.quadraticCurveTo(-24, 6, -20, -15); });
  fl(c, shade(col, 0.18), () => c.ellipse(0, -18, 11, 3.4, 0, 0, TAU));
  if (s10) {
    // S10: каплевидные линзы, клапан посередине, фильтр сбоку.
    shp(c, s10 && lens === '#7fb0c8' ? '#4d6a80' : lens, () => { c.ellipse(-9, -5, 6.5, 8, 0.5, 0, TAU); c.moveTo(15.5, -5); c.ellipse(9, -5, 6.5, 8, -0.5, 0, TAU); }, 2.4);
    shp(c, '#3a3f45', () => c.arc(0, 10, 6, 0, TAU), 2.2);
    shp(c, K.filter ?? '#4a4f55', () => c.arc(18, 14, 9, 0, TAU), 2.6);
    ln(c, [[13, 14], [23, 14]], 2, '#8d949c');
  } else {
    shp(c, lens, () => { c.arc(-8.5, -5, 7, 0, TAU); c.moveTo(15.5, -5); c.arc(8.5, -5, 7, 0, TAU); }, 2.6);
    shp(c, '#5a5f66', () => c.roundRect(-8, 7, 16, 18, 4), 2.6);
    for (const y of [12, 16.5, 21]) ln(c, [[-5, y], [5, y]], 1.6, '#2a2c30');
  }
  fl(c, 'rgba(255,255,255,0.6)', () => { c.arc(-11, -8, 2, 0, TAU); c.moveTo(8, -8); c.arc(6, -8, 2, 0, TAU); });
}

/** Контур мягкого жилета: лямки, проймы. */
function vestPath(c: C2): void {
  const pts: Pt[] = [[-18, -25], [-9, -25], [-6, -15], [6, -15], [9, -25], [18, -25], [19, -9], [23, -4], [22, 23], [-22, 23], [-23, -4], [-19, -9]];
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
}

function armorIcon(c: C2, kind: string, col: string, trim: string): void {
  const dark = shade(col, -0.35);
  const lite = shade(col, 0.2);
  switch (kind) {
    case 'flak':
    case 'light':
    case 'recon':
      cpIcon(c, kind, col);
      return;
    case 'marine':
      // Силовая броня: огромные наплечники с полосой звания, кираса с ядром, пластины живота.
      poly(c, dark, [[-15, -6], [15, -6], [13, 26], [-13, 26]], 2.6);
      poly(c, col, [[-16, -20], [16, -20], [19, 0], [10, 10], [-10, 10], [-19, 0]], 2.8);
      ln(c, [[-8, -20], [0, -12], [8, -20]], 3, dark);
      shp(c, trim, () => c.arc(0, -3, 4.4, 0, TAU), 2);
      for (const y of [14, 20]) shp(c, col, () => c.roundRect(-10, y, 20, 5, 1.6), 1.8);
      for (const s of [-1, 1]) {
        shp(c, col, () => { c.moveTo(s * 11, -14); c.quadraticCurveTo(s * 14, -28, s * 25, -25); c.quadraticCurveTo(s * 32, -20, s * 30, -4); c.quadraticCurveTo(s * 20, -8, s * 11, -14); }, 2.8);
        ln(c, [[s * 13, -17], [s * 29, -10]], 3.4, trim);
      }
      return;
    case 'plate':
      // Плитник: грудная плита, широкие лямки, подсумки под магазины.
      poly(c, dark, [[-17, -26], [-9, -26], [-8, -14], [8, -14], [9, -26], [17, -26], [18, -12], [22, -2], [21, 22], [-21, 22], [-22, -2], [-18, -12]]);
      shp(c, col, () => c.roundRect(-15, -15, 30, 22, 3), 2.4);
      for (const y of [-10, -5, 0]) ln(c, [[-12, y], [12, y]], 1.6, dark);
      for (let i = 0; i < 3; i++) { shp(c, lite, () => c.roundRect(-19 + i * 13.2, 6, 11.6, 16, 2), 2.2); ln(c, [[-19 + i * 13.2, 11], [-7.4 + i * 13.2, 11]], 1.8, dark); }
      return;
    case 'chest':
      // Разгрузка: ремни крест-накрест и ряд подсумков — корпуса нет.
      for (const s of [-1, 1]) { ln(c, [[s * 15, -26], [-s * 11, 2]], 8, OUT); ln(c, [[s * 15, -26], [-s * 11, 2]], 4, dark); }
      ln(c, [[-25, 8], [25, 8]], 8, OUT);
      ln(c, [[-25, 8], [25, 8]], 4, dark);
      for (let i = 0; i < 4; i++) { shp(c, col, () => c.roundRect(-24 + i * 12.2, -1, 11, 20, 2), 2.4); ln(c, [[-24 + i * 12.2, 5], [-13 + i * 12.2, 5]], 2, lite); }
      return;
    default:
      // Мягкий бронежилет: застёжки по бокам, накладной карман.
      shp(c, col, () => vestPath(c));
      fl(c, lite, () => c.rect(-13, -8, 26, 3));
      shp(c, shade(col, 0.08), () => c.roundRect(-13, 1, 26, 14, 3), 2.2);
      ln(c, [[-13, 6], [13, 6]], 1.8, dark);
      for (const x of [-19, 15]) shp(c, dark, () => c.rect(x, 5, 5, 9), 1.6);
  }
}

function packIcon(c: C2, p: UniformPiece, hard: boolean): void {
  const col = p.kit.packColor ?? p.color;
  const dark = shade(col, -0.3);
  if (hard) {
    cpIcon(c, 'pack', col);
    return;
  }
  shp(c, dark, () => c.roundRect(-25, 2, 9, 18, 4), 2.4);
  shp(c, dark, () => c.roundRect(16, 2, 9, 18, 4), 2.4);
  shp(c, col, () => c.roundRect(-19, -20, 38, 45, 9));
  shp(c, dark, () => c.roundRect(-9, -28, 18, 9, 3), 2.4);
  shp(c, shade(col, 0.14), () => { c.moveTo(-19, -12); c.quadraticCurveTo(-18, -21, -8, -21); c.lineTo(8, -21); c.quadraticCurveTo(18, -21, 19, -12); c.lineTo(17, -2); c.quadraticCurveTo(0, 4, -17, -2); c.closePath(); }, 2.4);
  shp(c, dark, () => c.roundRect(-12, 7, 24, 14, 4), 2.2);
  for (const x of [-9, 9]) { ln(c, [[x, -6], [x, 7]], 2.6, '#2b2418'); shp(c, '#b9a05a', () => c.rect(x - 2, 1, 4, 4), 1.2); }
}

const COATS: Record<string, string> = { greatcoat: 'greatcoat', cape: 'cape' };
/** Рубахи-комбинезоны: одна вещь с брюками (под силовую броню, штурмовой). */
const COVERALLS = new Set(['un_epu_suit', 'rb_coverall', 'rb_leader_suit']);

/** Часть формы или броня (config/uniforms.ts). */
export function uniformIcon(c: C2, id: string, p: UniformPiece): void {
  const K = p.kit;
  if (agentIcon(c, p)) return;
  if (p.slot === 'neck') neckIcon(c, 'scarf', p.color);
  else if (p.slot === 'head') helmetIcon(c, p);
  else if (p.slot === 'hat') hatIcon(c, K.head ?? 'flatcap', K.headColor ?? p.color);
  else if (p.slot === 'face') faceIcon(c, p);
  else if (p.slot === 'torso') armorIcon(c, K.light ? 'light' : K.armor ?? 'vest', K.armorColor ?? p.color, K.trim ?? '#d9b24a');
  else if (p.slot === 'outer') outerIcon(c, COATS[K.coat ?? ''] ?? 'trench', K.coatColor ?? p.color);
  else if (p.slot === 'back') packIcon(c, p, id === 'un_pack');
  else if (COVERALLS.has(id)) jumpsuitIcon(c, p.color);
  else shirtIcon(c, p);
}

/** Мягкий бронежилет (предмет `vest`). */
export function softVestIcon(c: C2, col: string): void {
  armorIcon(c, 'vest', col, col);
}
