/**
 * ПРОБА стиля: «высокая» пиксельная пешка — голова в пятую часть роста, плечи вдвое шире головы, длинные ноги,
 * лицо — только глаза. Та же внешность (PixelSpec), те же цвета и контур «selout», что у пешек игры, но другой
 * силуэт. Только для листа sheets/tall-pawns.html — в игру не входит. Координаты силуэта: центр x = 12,
 * подошвы y = 44 (у пешек игры — 34).
 */
import { PIXEL } from '../config/pixelPawns';
import { Grid, line, outline, part, shade, type Pattern } from '../entities/pixel/grid';
import { sleeveOf } from '../entities/pixel/pixelBody';
import type { PixelSpec } from '../entities/pixel/pixelSpec';

export const TALL = { w: 37, h: 56, ox: 6, oy: 6, cx: 12, ground: 44 } as const;
export type TallDir = 'S' | 'E' | 'N' | 'W';
/** Шаг: 0 — стоит, 1 и 2 — две фазы шага. */
export type Step = 0 | 1 | 2;

const C = PIXEL.color;
const INK = C.ink;

/** Перекрасить только уже закрашенное (маска по форме головы, строчка по ткани). */
function ov(g: Grid, x: number, y: number, w: number, h: number, c: string): void {
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) g.over(x + i, y + j, c);
}

function camoOf(sp: PixelSpec): Pattern | undefined {
  const cols = sp.camo;
  if (!cols || !cols.length) return undefined;
  return (x, y) => {
    const h = ((Math.floor(x / 2) * 73856093) ^ (Math.floor(y / 2) * 19349663)) >>> 0;
    const v = h % (cols.length + 4);
    return v < cols.length ? cols[v] : null;
  };
}
function topPattern(sp: PixelSpec): Pattern | undefined {
  const b = sp.pattern2;
  switch (sp.pattern) {
    case 'stripes': return (_x, y) => (y % 2 ? b : null);
    case 'plaid': return (x, y) => (x % 3 === 0 || y % 3 === 0 ? b : null);
    case 'knit': return (x) => (x % 2 ? shade(sp.top, -0.12) : null);
    case 'argyle': return (x, y) => ((x + y) % 4 === 0 || (x - y + 40) % 4 === 0 ? b : null);
    default: return undefined;
  }
}
const longOuter = (sp: PixelSpec): boolean =>
  ['ragcoat', 'trench', 'camel', 'fur', 'greatcoat', 'labcoat', 'robe'].includes(sp.outer ?? '');
const openOuter = (sp: PixelSpec): boolean =>
  ['cardigan', 'blazer', 'suit', 'tux', 'greatcoat', 'labcoat', 'camel', 'suitcoat'].includes(sp.outer ?? '');

// ——— Ноги: брюки y 26…38, ботинки y 39…43 ———
function legsSN(g: Grid, sp: PixelSpec, step: Step): void {
  const pat = camoOf(sp);
  part(g, 8, 26, 8, 3, sp.pants, false, pat);
  for (const [x, bx, lifted] of [[8, 7, step === 1], [13, 13, step === 2]] as const) {
    const up = lifted ? 2 : 0;
    part(g, x, 28, 3, 11 - up, sp.pants, false, pat);
    part(g, bx, 39 - up, 4, 5, sp.boots, true);
  }
}
function legsE(g: Grid, sp: PixelSpec, step: Step): void {
  const pat = camoOf(sp);
  const far = shade(sp.pants, PIXEL.shade.far);
  const farBoot = shade(sp.boots, PIXEL.shade.far);
  if (!step) {
    part(g, 11, 26, 4, 13, far);
    part(g, 11, 39, 5, 5, farBoot, true);
    part(g, 10, 26, 4, 13, sp.pants, false, pat);
    part(g, 10, 39, 6, 5, sp.boots, true);
    return;
  }
  const d = step === 1 ? 3 : -3;
  // Дальняя нога — назад, ближняя — вперёд (и наоборот); толчковая ступня приподнята.
  line(g, 11, 26, 11 - d, 36, far, 3);
  part(g, 11 - d, 37 - (d > 0 ? 1 : 0), 5, 5, farBoot, true);
  part(g, 10, 26, 4, 3, sp.pants, false, pat);
  line(g, 10, 27, 10 + d, 36, sp.pants, 3);
  part(g, 10 + d, 39 - (d < 0 ? 2 : 0), 6, 5, sp.boots, true);
}

// ——— Корпус: y 12…25, плечи x 6…17 ———
function torsoSN(g: Grid, sp: PixelSpec, back: boolean): void {
  const body = sp.outer ? sp.outerColor : sp.top;
  const long = longOuter(sp);
  if (sp.skirt && !long) part(g, 7, 25, 10, 8, sp.skirt);
  if (back && sp.cape) part(g, 7, 12, 10, 21, sp.cape);
  part(g, 8, 12, 8, 14, body, false, sp.outer ? undefined : (camoOf(sp) ?? topPattern(sp)));
  if (sp.outer) {
    if (long) part(g, 7, 24, 10, 11, body);
    if (!back && openOuter(sp)) g.rect(11, 13, 2, long ? 21 : 12, sp.top);
    if (sp.outer === 'quilted') for (const y of [15, 18, 21, 24]) ov(g, 8, y, 8, 1, shade(body, -0.16));
    if (sp.outerTrim) g.rect(sp.outer === 'fur' ? 8 : 9, 12, sp.outer === 'fur' ? 8 : 6, sp.outer === 'fur' ? 2 : 1, sp.outerTrim);
  } else if (!back) {
    if (sp.collar) g.rect(10, 12, 4, 1, sp.collar);
    if (sp.zip) g.rect(12, 13, 1, 12, shade(sp.top, -0.25));
  }
  if (!back && sp.tie) g.rect(12, 13, 1, 5, sp.tie);
  if (sp.belt && !long) {
    g.rect(8, 25, 8, 1, sp.belt);
    if (!back) g.rect(11, 25, 2, 1, C.brass);
  }
}
function armorSN(g: Grid, sp: PixelSpec, back: boolean): void {
  const a = sp.armorColor;
  if (sp.armor === 'flak' || sp.armor === 'marine') {
    part(g, 7, 12, 10, 11, a, true);
    for (const y of [15, 18, 21]) ov(g, 8, y, 8, 1, shade(a, -0.14));
  } else if (sp.armor) {
    part(g, 8, 13, 8, 10, a, true);
    if (!back) for (const x of [8, 11, 14]) g.rect(x, 20, 2, 2, shade(a, -0.16));
  }
}
function extrasSN(g: Grid, sp: PixelSpec, back: boolean): void {
  if (back) {
    if (sp.tank) part(g, 10, 13, 4, 10, sp.tank, true);
    if (sp.pack) {
      part(g, 9, 13, 6, 9, sp.pack, true);
      g.rect(10, 17, 4, 1, shade(sp.pack, -0.15));
    }
    return;
  }
  if (sp.hivis) {
    part(g, 8, 13, 8, 9, sp.hivis);
    g.rect(8, 16, 8, 1, C.white);
    g.rect(8, 20, 8, 1, C.white);
  }
  if (sp.apron) part(g, 9, 15, 6, 16, sp.apron);
  if (sp.suspenders) {
    g.rect(9, 12, 1, 13, sp.suspenders);
    g.rect(14, 12, 1, 13, sp.suspenders);
  }
  if (sp.bandolier) line(g, 14, 12, 8, 24, sp.bandolier);
  if (sp.bag) {
    line(g, 9, 12, 15, 24, shade(sp.bag, -0.2));
    part(g, 14, 24, 4, 5, sp.bag, true);
  }
  if (sp.cross) {
    g.rect(13, 14, 1, 3, sp.cross);
    g.rect(12, 15, 3, 1, sp.cross);
  }
  if (sp.number) g.rect(9, 15, 3, 1, sp.number);
  if (sp.medals) g.rect(9, 15, 2, 1, C.brass);
}
function armsSN(g: Grid, sp: PixelSpec, step: Step): void {
  const sl = sleeveOf(sp);
  for (const [x, sw] of [[6, step === 2 ? -1 : 0], [16, step === 1 ? -1 : 0]] as const) {
    part(g, x, 12, 2, 14 + sw, sl);
    g.rect(x, 26 + sw, 2, 2, sp.hand);
  }
  if (sp.band) g.rect(6, 16, 2, 2, sp.band);
  if (sp.patch) g.rect(16, 14, 2, 1, sp.patch);
  if (sp.pads) {
    const h = sp.bigPads ? 4 : 3;
    part(g, 5, 12, 3, h, sp.pads, true);
    part(g, 16, 12, 3, h, sp.pads, true);
  }
}

function torsoE(g: Grid, sp: PixelSpec, step: Step): void {
  const body = sp.outer ? sp.outerColor : sp.top;
  const long = longOuter(sp);
  if (sp.tank) part(g, 8, 13, 2, 10, sp.tank, true);
  if (sp.pack) part(g, 7, 13, 3, 9, sp.pack, true);
  if (sp.cape) part(g, 8, 12, 2, 21, sp.cape);
  if (sp.skirt && !long) part(g, 9, 25, 7, 8, sp.skirt);
  part(g, 10, 12, 5, 14, body, false, sp.outer ? undefined : (camoOf(sp) ?? topPattern(sp)));
  if (sp.outer) {
    if (long) part(g, 9, 24, 7, 11, body);
    if (sp.outer === 'quilted') for (const y of [15, 18, 21, 24]) ov(g, 10, y, 5, 1, shade(body, -0.16));
    if (sp.outerTrim) g.rect(10, 12, 5, sp.outer === 'fur' ? 2 : 1, sp.outerTrim);
  }
  if (sp.belt && !long) g.rect(10, 25, 5, 1, sp.belt);
  if (sp.armor) {
    const wide = sp.armor === 'flak' || sp.armor === 'marine';
    part(g, wide ? 9 : 10, wide ? 12 : 13, wide ? 7 : 5, wide ? 11 : 10, sp.armorColor, true);
    if (!wide) g.rect(13, 20, 2, 2, shade(sp.armorColor, -0.16));
  }
  if (sp.hivis) {
    part(g, 10, 13, 5, 9, sp.hivis);
    g.rect(10, 16, 5, 1, C.white);
    g.rect(10, 20, 5, 1, C.white);
  }
  if (sp.apron) part(g, 13, 15, 2, 16, sp.apron);
  if (sp.bag) part(g, 11, 24, 4, 5, sp.bag, true);
  // Ближняя рука: стоя — вдоль корпуса, в шаге — навстречу ближней ноге.
  const sl = sleeveOf(sp);
  const hx = 11 - (step === 1 ? 2 : step === 2 ? -2 : 0);
  if (step) line(g, 11, 13, hx, 24, sl, 2);
  else part(g, 11, 13, 2, 13, shade(sl, -0.06));
  g.rect(hx, step ? 25 : 26, 2, 2, sp.hand);
  if (sp.band) g.rect(11, 16, 2, 2, sp.band);
  if (sp.pads) part(g, 10, 12, 4, sp.bigPads ? 4 : 3, sp.pads, true);
}

// ——— Голова: 6×7 (y 4…10), лицо — только глаза ———
function head(g: Grid, sp: PixelSpec, dir: 'S' | 'E' | 'N'): void {
  const hx = dir === 'E' ? 10 : 9;
  const H = sp.hair;
  const style = sp.hairStyle;
  g.rect(dir === 'E' ? 12 : 11, 11, 2, 1, shade(sp.skin, -0.18));
  if (dir !== 'E' && style === 'long') g.rect(8, 5, 8, dir === 'N' ? 8 : 7, shade(H, -0.1));
  if (dir === 'E' && style === 'long') g.rect(9, 4, 3, 9, shade(H, -0.1));
  part(g, hx, 4, 6, 7, sp.skin, true);
  if (style !== 'bald') {
    g.rect(hx + 1, 3, 4, 1, H);
    g.rect(hx, 4, 6, 1, H);
    if (dir === 'S') {
      g.set(hx, 5, H);
      g.set(hx + 5, 5, H);
      if (style === 'messy') { g.set(hx + 4, 2, H); g.set(hx + 1, 5, H); }
    } else if (dir === 'N') {
      g.rect(hx, 5, 6, style === 'short' ? 3 : 4, H);
    } else {
      g.rect(hx, 5, 2, 3, H);
      g.set(hx + 2, 5, H);
      if (style === 'messy') g.set(hx + 5, 3, H);
    }
    if (style === 'bun') g.rect(dir === 'E' ? hx - 2 : hx + 2, dir === 'E' ? 5 : 1, 2, 2, H);
  }
  if (dir === 'S') {
    if (sp.stubble) ov(g, hx + 1, 9, 4, 2, shade(sp.skin, -0.12));
    g.set(hx + 1, 7, INK);
    g.set(hx + 4, 7, INK);
  } else if (dir === 'E') {
    if (sp.stubble) ov(g, hx + 3, 9, 3, 2, shade(sp.skin, -0.12));
    g.set(hx + 4, 7, INK);
  }
  faceGear(g, sp, dir, hx);
  headGear(g, sp, dir, hx);
}

function faceGear(g: Grid, sp: PixelSpec, dir: 'S' | 'E' | 'N', hx: number): void {
  const fc = sp.faceColor;
  switch (sp.face) {
    case 'gas':
    case 's10':
      if (dir === 'S') {
        ov(g, hx, 6, 6, 5, fc);
        g.set(hx + 1, 7, sp.lens);
        g.set(hx + 4, 7, sp.lens);
        g.rect(hx + 2, 9, 2, 2, sp.filter);
      } else if (dir === 'E') {
        ov(g, hx + 2, 6, 4, 5, fc);
        g.set(hx + 4, 7, sp.lens);
        g.rect(hx + 5, 9, 2, 2, sp.filter);
      } else ov(g, hx, 7, 6, 1, shade(fc, -0.2));
      break;
    case 'balaclava':
      ov(g, hx, 4, 6, 7, fc);
      if (dir === 'S') { g.rect(hx + 1, 7, 4, 1, sp.skin); g.set(hx + 1, 7, INK); g.set(hx + 4, 7, INK); }
      if (dir === 'E') { g.rect(hx + 3, 7, 3, 1, sp.skin); g.set(hx + 4, 7, INK); }
      break;
    case 'scarf':
      ov(g, hx, 9, 6, 2, fc);
      g.rect(hx + 1, 11, 4, 1, fc);
      break;
    case 'goggles':
      if (dir === 'S') { ov(g, hx, 7, 6, 1, INK); g.set(hx + 1, 7, sp.lens); g.set(hx + 4, 7, sp.lens); }
      else if (dir === 'E') { ov(g, hx, 7, 6, 1, INK); g.set(hx + 4, 7, sp.lens); }
      else ov(g, hx, 7, 6, 1, INK);
      break;
    default:
  }
}

function headGear(g: Grid, sp: PixelSpec, dir: 'S' | 'E' | 'N', hx: number): void {
  const c = sp.headColor;
  const t = sp.headTrim || shade(c, 0.2);
  const brim = shade(c, -0.3);
  switch (sp.head) {
    case null: return;
    case 'flak': case 'recon': case 'mich':
      part(g, hx - 1, 2, 8, 4, c, true);
      g.rect(hx - 1, 5, 8, 1, shade(c, -0.2));
      break;
    case 'marine':
      part(g, hx - 1, 2, 8, 9, c, true);
      if (dir === 'S') { g.rect(hx, 6, 6, 2, sp.visor); g.set(hx + 1, 7, sp.eye); g.set(hx + 4, 7, sp.eye); }
      if (dir === 'E') { g.rect(hx + 3, 6, 4, 2, sp.visor); g.set(hx + 5, 7, sp.eye); }
      break;
    case 'peaked':
      g.rect(hx - 1, 1, 8, 2, c);
      g.rect(hx, 3, 6, 1, c);
      g.rect(hx, 4, 6, 1, t);
      if (dir === 'S') g.rect(hx, 5, 6, 1, INK);
      if (dir === 'E') g.rect(hx + 3, 5, 5, 1, INK);
      break;
    case 'ushanka':
      part(g, hx - 1, 2, 8, 3, c, true);
      g.rect(hx - 1, 4, 8, 1, t);
      if (dir === 'E') g.rect(hx, 5, 3, 4, c);
      else { g.rect(hx - 1, 5, 1, 4, c); g.rect(hx + 6, 5, 1, 4, c); }
      break;
    case 'hood':
      if (dir === 'S') { part(g, hx - 1, 2, 8, 3, c, true); g.rect(hx - 1, 5, 1, 7, c); g.rect(hx + 6, 5, 1, 7, c); }
      else if (dir === 'N') part(g, hx - 1, 2, 8, 10, c, true);
      else { part(g, hx - 1, 2, 5, 10, c, true); g.rect(hx + 3, 2, 3, 2, c); }
      break;
    case 'kerchief':
      part(g, hx, 3, 6, 2, c, true);
      if (dir === 'S') { g.rect(hx - 1, 5, 1, 6, c); g.rect(hx + 6, 5, 1, 6, c); g.rect(hx + 2, 11, 2, 1, c); }
      else if (dir === 'N') part(g, hx - 1, 3, 8, 8, c, true);
      else part(g, hx - 1, 3, 4, 8, c, true);
      break;
    case 'beret':
      part(g, hx - 1, 2, 7, 3, c, true);
      break;
    case 'fedora': case 'bowler': case 'tophat': case 'pillbox': {
      const top = sp.head === 'tophat' ? -1 : sp.head === 'pillbox' ? 2 : 1;
      g.rect(hx, top, 6, 4 - top, c);
      g.rect(hx, 3, 6, 1, t);
      if (sp.head !== 'pillbox') g.rect(hx - 2, 4, 10, 1, shade(c, -0.15));
      break;
    }
    case 'chef':
      g.rect(hx - 1, -1, 8, 3, c);
      g.rect(hx, 2, 6, 3, c);
      g.rect(hx, 4, 6, 1, shade(c, -0.12));
      break;
    default:
      // Кепки и шапочки: тулья, у кепок — козырёк.
      part(g, hx, 2, 6, 3, c, true);
      if (sp.head === 'beanie' || sp.head === 'bandana') { g.rect(hx, 4, 6, 1, t); break; }
      if (dir === 'S') g.rect(hx, 5, 6, 1, brim);
      if (dir === 'E') g.rect(hx + 3, 5, 5, 1, brim);
  }
}

/** Высокая пешка: сетка с контуром. */
export function paintTall(sp: PixelSpec, dir: TallDir, step: Step = 0): Grid {
  const g = new Grid(TALL.w, TALL.h);
  g.ox = TALL.ox;
  g.oy = TALL.oy;
  if (dir === 'E' || dir === 'W') {
    legsE(g, sp, step);
    torsoE(g, sp, step);
    head(g, sp, 'E');
  } else {
    const back = dir === 'N';
    legsSN(g, sp, step);
    torsoSN(g, sp, back);
    armorSN(g, sp, back);
    extrasSN(g, sp, back);
    armsSN(g, sp, step);
    head(g, sp, dir);
  }
  const out = outline(g);
  return dir === 'W' ? out.mirror() : out;
}
