/**
 * Тактическое снаряжение и силовая броня пиксельной пешки (без DOM): шлемы — куполом по строкам (свет слева сверху,
 * блик, тёмная кромка), а не прямоугольником; броня — подсумки с клапанами, ремни, камербанд, наколенники; Легион —
 * скульптурная кираса, многослойные наплечники, шлем с гребнем и светящимся визором, энергетическое ядро и каналы.
 * Координаты — силуэта 24×36 (голова x 8..15, y 5..11; корпус x 7..16, y 13..23). Описание —
 * docs/rendering.md «Тактическое снаряжение и броня Легиона».
 */
import { PIXEL } from '../../config/pixelPawns';
import { line, mix, shade, type Grid, type Pattern } from './grid';
import type { BodyDir } from './pixelBody';
import type { PixelSpec } from './pixelSpec';

const G = PIXEL.gear;
const L = G.legion;
const SH = PIXEL.shade;
const r2 = (k: number): number => Math.round(k * 100) / 100;

type Span = readonly [number, number];

/**
 * Деталь по строкам: span — [x0, x1] на строку, сверху вниз от y0. Свет слева сверху: левая кромка строки светлее,
 * правая и нижняя строка — темнее. Так рисуются купола шлемов, кирасы и наплечники — округлые, не коробкой.
 */
function rows(u: Grid, y0: number, spans: readonly Span[], c: string, pat?: Pattern): void {
  const last = spans.length - 1;
  spans.forEach(([a, b], j) => {
    for (let x = a; x <= b; x++) {
      let k = 0;
      if (x === a && b > a) k += SH.light;
      if (x === b && b > a) k += SH.dark;
      if (j === last && last > 0) k += SH.bottom;
      const base = pat?.(x, y0 + j) ?? c;
      u.set(x, y0 + j, k ? shade(base, r2(k)) : base);
    }
  });
}
/** Светлее или темнее уже нарисованный пиксель (блик, кромка, шов). */
function tone(u: Grid, x: number, y: number, k: number): void {
  const c = u.get(x, y);
  if (c) u.set(x, y, shade(c, k));
}
function toneRow(u: Grid, x0: number, x1: number, y: number, k: number): void {
  for (let x = x0; x <= x1; x++) tone(u, x, y, k);
}

// ——— Шлемы ———

/**
 * Шлем MICH/FAST армии и «Грозы»: купол с бликом, кромка над бровями, рельсы по бокам, чашки гарнитуры на ушах и
 * микрофон; спереди — крепление ПНВ (и сам ПНВ, поднятый), очки на шлеме; сзади — маячок и противовес ПНВ.
 */
export function helmetMich(u: Grid, sp: PixelSpec, dir: BodyDir, camo?: Pattern): void {
  const H = sp.headColor;
  if (dir === 'E') {
    rows(u, 2, [[10, 14], [9, 15], [8, 16], [8, 16], [8, 16]], H, camo);
    rows(u, 7, [[8, 10], [8, 9]], shade(H, -0.1), camo);
    toneRow(u, 13, 16, 6, G.rim);
    tone(u, 10, 3, G.hi);
    tone(u, 11, 2, G.hi2);
    tone(u, 9, 4, G.hi2);
    u.rect(10, 5, 4, 1, G.rail);
    // Гарнитура: чашка на ухе, микрофон к губам.
    rows(u, 7, [[11, 12], [11, 12], [11, 12]], G.headset);
    u.set(11, 7, G.headsetHi);
    u.set(13, 10, G.headset);
    u.set(14, 10, G.headset);
    if (sp.hgoggles) {
      u.rect(8, 5, 7, 1, PIXEL.color.strap);
      rows(u, 4, [[15, 16], [15, 16]], sp.hgoggles);
      u.set(15, 4, shade(sp.hgoggles, 0.45));
    }
    u.set(17, 4, G.shroud);
    u.set(17, 5, G.shroud);
    if (sp.nvg) {
      rows(u, 1, [[15, 17], [15, 17]], G.nvg);
      u.set(17, 2, G.nvgLens);
      u.set(17, 3, G.nvg);
    }
    return;
  }
  const back = dir === 'N';
  rows(u, 2, [[9, 14], [8, 15], [7, 16], [7, 16], [7, 16]], H, camo);
  if (back) rows(u, 7, [[7, 16], [8, 15]], shade(H, -0.08), camo);
  else {
    // Виски до ушей, кромка над бровями.
    u.set(7, 7, shade(H, -0.12));
    u.set(16, 7, shade(H, -0.3));
    toneRow(u, 8, 15, 6, G.rim);
  }
  tone(u, 9, 3, G.hi);
  tone(u, 10, 2, G.hi2);
  tone(u, 8, 4, G.hi2);
  u.set(7, 5, G.rail);
  u.set(16, 5, G.rail);
  u.set(16, 4, G.rail);
  rows(u, 7, [[6, 7], [6, 7], [6, 7]], G.headset);
  rows(u, 7, [[16, 17], [16, 17], [16, 17]], G.headset);
  u.set(6, 7, G.headsetHi);
  u.set(16, 7, G.headsetHi);
  if (back) {
    if (sp.hgoggles) u.rect(7, 5, 10, 1, PIXEL.color.strap);
    // Маячок наверху, противовес ПНВ на затылке.
    u.set(11, 2, G.nvg);
    u.set(12, 2, G.strobe);
    if (sp.nvg) rows(u, 4, [[10, 13], [10, 13], [10, 13]], shade(H, -0.32));
    return;
  }
  if (!back && !sp.face) u.set(15, 10, G.headset);
  if (sp.hgoggles) {
    u.rect(7, 5, 10, 1, PIXEL.color.strap);
    rows(u, 4, [[9, 10], [9, 10]], sp.hgoggles);
    rows(u, 4, [[13, 14], [13, 14]], sp.hgoggles);
    u.set(9, 4, shade(sp.hgoggles, 0.45));
    u.set(13, 4, shade(sp.hgoggles, 0.45));
  }
  rows(u, 3, [[11, 12], [11, 12]], G.shroud);
  u.set(11, 3, G.headsetHi);
  if (sp.nvg) {
    rows(u, 0, [[9, 14], [9, 14]], G.nvg);
    u.set(10, 1, G.nvgLens);
    u.set(13, 1, G.nvgLens);
    u.set(11, 2, G.nvg);
    u.set(12, 2, G.nvg);
  }
}

/**
 * Шлем Легиона (по референсу): шапка-купол с закруглённым язычком посередине, высокие боковые пластины от виска до
 * плеч, большой светлый овальный визор в тёмной рамке, серый щиток-шеврон под визором. Визор — цвет sp.visor
 * (у претора серебристый, у альфы голубое стекло); два глаза (альфа) — светящаяся полоса через визор.
 */
export function helmetLegion(u: Grid, sp: PixelSpec, dir: BodyDir): void {
  const H = sp.headColor;
  const V = sp.visor;
  const E = sp.eye;
  const F = mix(H, L.groove, L.frame);
  const Gy = shade(H, L.guard);
  const P = shade(H, L.plate);
  if (dir === 'E') {
    // Шапка: купол, сзади спускается ниже, спереди — язычок над визором.
    rows(u, 1, [[10, 13], [9, 15], [8, 16], [8, 9]], H);
    u.set(16, 4, shade(H, -0.12));
    u.set(16, 5, shade(H, -0.2));
    rows(u, 5, [[8, 9], [8, 9]], shade(H, -0.1));
    tone(u, 10, 2, G.hi);
    tone(u, 9, 3, G.hi2);
    // Затылок и шея — тёмные; рамка визора.
    rows(u, 7, [[8, 9], [8, 9], [8, 9], [9, 9], [11, 14]], F);
    for (let y = 4; y <= 10; y++) u.set(14, y, F);
    u.set(15, 4, F);
    // Визор дугой вперёд: блик сверху, тень снизу.
    rows(u, 5, [[15, 15], [15, 17], [15, 17], [15, 17], [15, 16]], V);
    u.set(15, 5, shade(V, L.lensHi));
    u.set(15, 6, shade(V, L.lensHi / 2));
    toneRow(u, 15, 16, 9, L.lensLow);
    if (sp.eyes >= 2) { u.set(16, 7, E); u.set(17, 7, E); u.set(15, 7, mix(V, E, L.halo)); }
    // Боковая пластина над ухом со вставкой, щиток под визором.
    rows(u, 4, [[10, 13], [10, 13], [10, 13], [10, 13], [10, 13], [10, 13], [10, 13], [10, 13], [10, 13]], P);
    for (let y = 6; y <= 10; y++) { tone(u, 11, y, L.inset); tone(u, 12, y, L.inset); }
    rows(u, 10, [[15, 17], [14, 16]], Gy);
    return;
  }
  const back = dir === 'N';
  // Боковые пластины — от виска до плеч.
  rows(u, 4, [[7, 7]], P);
  rows(u, 4, [[16, 16]], shade(P, -0.1));
  rows(u, 5, [[6, 7], [6, 7], [6, 7], [6, 7], [6, 7], [6, 7], [6, 7], [6, 7]], P);
  rows(u, 5, [[16, 17], [16, 17], [16, 17], [16, 17], [16, 17], [16, 17], [16, 17], [16, 17]], shade(P, -0.1));
  if (back) {
    rows(u, 1, [[10, 13], [9, 14], [8, 15], [8, 15], [8, 15], [8, 15], [8, 15], [8, 15], [8, 15], [9, 14], [9, 14]], shade(H, -0.06));
    tone(u, 9, 2, G.hi2);
    toneRow(u, 8, 15, 5, G.seam);
    for (let y = 6; y <= 11; y++) tone(u, 12, y, -0.1);
    rows(u, 12, [[10, 13]], F);
    return;
  }
  // Шапка с язычком посередине.
  rows(u, 1, [[10, 13], [9, 14], [8, 15]], H);
  rows(u, 4, [[8, 8]], H);
  rows(u, 4, [[15, 15]], shade(H, -0.12));
  rows(u, 4, [[11, 12], [11, 12]], H);
  tone(u, 9, 2, G.hi);
  tone(u, 8, 3, G.hi2);
  tone(u, 12, 5, -0.18);
  // Тёмная рамка вокруг визора.
  rows(u, 4, [[9, 10]], F);
  rows(u, 4, [[13, 14]], F);
  for (let y = 5; y <= 9; y++) { u.set(8, y, F); u.set(15, y, F); }
  // Визор — большой светлый овал: блик слева сверху, тень справа и снизу.
  rows(u, 5, [[9, 10]], V);
  rows(u, 5, [[13, 14]], V);
  rows(u, 6, [[9, 14], [9, 14], [9, 14], [10, 13]], V);
  u.set(9, 9, F);
  u.set(14, 9, F);
  tone(u, 9, 5, L.lensHi);
  tone(u, 9, 6, L.lensHi / 2);
  tone(u, 10, 5, L.lensHi / 2);
  for (let y = 6; y <= 8; y++) tone(u, 14, y, L.lensLow);
  toneRow(u, 10, 13, 9, L.lensLow);
  if (sp.eyes >= 2) {
    for (let x = 10; x <= 13; x++) u.set(x, 7, E);
    u.set(9, 7, mix(V, E, L.halo));
    u.set(14, 7, mix(V, E, L.halo));
  }
  // Щиток-шеврон под визором, ниже — тёмная челюсть.
  rows(u, 10, [[8, 15], [10, 13]], Gy);
  tone(u, 8, 10, G.hi2);
  u.set(9, 11, F);
  u.set(14, 11, F);
  rows(u, 12, [[10, 13]], F);
}

// ——— Силовая броня Легиона ———

/** Энергия: ядро — светлее к центру, канал — смесь с бронёй. */
const core = (E: string): string => mix(E, L.white, L.core);
const conduit = (E: string): string => mix(E, L.groove, L.conduit);

/**
 * Кираса Легиона спереди и сзади: горжет, грудные пластины с ребром и тенью под ними, энергетическое ядро с каналами
 * к плечам, брюшные сегменты, набедренники; сзади — спинная пластина с хребтом.
 */
export function legionArmorS(u: Grid, sp: PixelSpec, back: boolean): void {
  const A = sp.armorColor;
  const E = sp.energy;
  rows(u, 12, [[9, 14]], shade(A, -0.08));
  rows(u, 13, [[8, 15], [7, 16], [7, 16], [7, 16], [7, 16], [8, 15]], A);
  rows(u, 19, [[8, 15], [8, 15]], shade(A, -0.07));
  rows(u, 21, [[8, 15], [8, 15]], shade(A, -0.13));
  // Набедренники.
  rows(u, 24, [[7, 10], [7, 10], [8, 10]], shade(A, -0.04));
  rows(u, 24, [[13, 16], [13, 16], [13, 15]], shade(A, -0.1));
  if (sp.crest) { u.rect(7, 26, 3, 1, sp.trim); u.rect(13, 26, 3, 1, shade(sp.trim, -0.2)); }
  if (back) {
    for (let y = 14; y <= 22; y++) { tone(u, 11, y, 0.08); tone(u, 12, y, -0.16); }
    toneRow(u, 8, 15, 18, G.seam);
    if (E) { u.set(9, 15, conduit(E)); u.set(14, 15, conduit(E)); }
    return;
  }
  // Грудь: блик слева сверху, ребро посередине, тень под грудными пластинами.
  tone(u, 8, 14, G.hi);
  tone(u, 9, 14, G.hi2);
  tone(u, 8, 15, G.hi2);
  for (let y = 14; y <= 17; y++) { tone(u, 11, y, 0.06); tone(u, 12, y, -0.12); }
  toneRow(u, 8, 10, 18, G.seam);
  toneRow(u, 13, 15, 18, G.seam);
  for (let y = 19; y <= 22; y++) tone(u, 12, y, -0.1);
  if (!E) return;
  // Ядро в гнезде посередине груди; каналы светятся в швах под грудью и вниз по животу.
  const nest = shade(A, L.gap);
  for (const [x, y] of [[10, 15], [10, 16], [13, 15], [13, 16], [11, 14], [12, 14], [11, 17], [12, 17]] as const) u.set(x, y, nest);
  u.set(11, 15, core(E));
  u.set(12, 15, E);
  u.set(11, 16, E);
  u.set(12, 16, shade(E, -0.25));
  for (const x of [8, 9, 14, 15]) u.set(x, 18, conduit(E));
  for (let y = 19; y <= 22; y++) u.set(11, y, conduit(E));
}

/** Кираса Легиона сбоку: грудь вперёд, горжет, ядро и канал по боку, брюшные сегменты, набедренник. */
export function legionArmorE(u: Grid, sp: PixelSpec): void {
  const A = sp.armorColor;
  const E = sp.energy;
  rows(u, 12, [[10, 14]], shade(A, -0.08));
  rows(u, 13, [[9, 15], [9, 16], [9, 16], [9, 16], [9, 16], [9, 15]], A);
  rows(u, 19, [[9, 15], [9, 15]], shade(A, -0.07));
  rows(u, 21, [[9, 15], [9, 15]], shade(A, -0.13));
  rows(u, 24, [[9, 13], [9, 13], [10, 13]], shade(A, -0.04));
  if (sp.crest) u.rect(10, 26, 3, 1, sp.trim);
  tone(u, 15, 14, G.hi);
  tone(u, 14, 14, G.hi2);
  toneRow(u, 12, 16, 18, G.seam);
  for (let y = 14; y <= 22; y++) tone(u, 9, y, -0.12);
  if (!E) return;
  u.set(16, 15, core(E));
  u.set(16, 16, shade(E, -0.2));
  u.set(15, 15, shade(A, L.gap));
  u.set(15, 16, shade(A, L.gap));
  for (const x of [13, 14]) u.set(x, 18, conduit(E));
}

/**
 * Наплечники Легиона: купол и две ламели под ним (у претора — гребень), полоса цвета полос, огонь энергии на
 * кромке. Спереди и сзади — оба плеча, сбоку — ближнее.
 */
export function legionPads(u: Grid, sp: PixelSpec, dir: BodyDir): void {
  const A = sp.pads ?? sp.armorColor;
  const T = sp.trim;
  const E = sp.energy;
  if (dir === 'E') {
    rows(u, 11, [[10, 13], [9, 14], [9, 14], [9, 14]], A);
    rows(u, 15, [[9, 14], [10, 14]], shade(A, -0.08));
    rows(u, 17, [[10, 13]], shade(A, -0.16));
    tone(u, 10, 11, G.hi);
    tone(u, 9, 12, G.hi2);
    u.rect(9, 13, 6, 1, T);
    if (E) { u.set(10, 15, conduit(E)); u.set(11, 15, conduit(E)); }
    if (sp.crest) u.rect(9, 15, 6, 1, shade(T, -0.15));
    return;
  }
  const one = (x0: number, x1: number, hiX: number): void => {
    rows(u, 11, [[x0 + 1, x1 - 1], [x0, x1], [x0, x1], [x0, x1]], A);
    rows(u, 15, [[x0, x1 - 1], [x0, x1 - 1]], shade(A, -0.08));
    rows(u, 17, [[x0 + 1, x1 - 2]], shade(A, -0.16));
    tone(u, hiX, 11, G.hi);
    tone(u, x0, 12, G.hi2);
    u.rect(x0, 13, x1 - x0 + 1, 1, T);
    if (sp.crest) u.rect(x0, 15, x1 - x0, 1, shade(T, -0.15));
  };
  one(3, 8, 4);
  one(15, 20, 16);
  if (E) for (const x of [4, 5, 18, 19]) u.set(x, 16, conduit(E));
}

/**
 * За спиной Легиона: энергоранец (рёбра охлаждения, огни, антенна) и баллон претора с окном, где светится заряд.
 * Сзади — поверх спины, сбоку — за корпусом.
 */
export function legionBackN(u: Grid, sp: PixelSpec): void {
  const E = sp.energy;
  if (sp.pack) {
    const P = sp.pack;
    rows(u, 14, [[8, 15], [8, 15], [8, 15], [8, 15], [8, 15], [8, 15], [8, 15], [9, 14]], P);
    for (const y of [17, 19]) toneRow(u, 9, 14, y, G.seam);
    tone(u, 8, 14, G.hi2);
    if (E) { u.set(9, 15, E); u.set(10, 15, mix(E, P, 0.5)); u.set(14, 15, conduit(E)); }
    if (sp.acc.has('antenna')) u.rect(15, 8, 1, 6, G.antenna);
  }
  if (sp.tank) {
    const K = sp.tank;
    rows(u, 12, [[10, 13], [9, 14], [9, 14], [9, 14], [9, 14], [9, 14], [9, 14], [9, 14], [9, 14], [10, 13]], K);
    toneRow(u, 9, 14, 14, G.seam);
    toneRow(u, 9, 14, 19, G.seam);
    tone(u, 10, 13, G.hi);
    if (E) for (let y = 15; y <= 18; y++) { u.set(11, y, y === 15 ? core(E) : E); u.set(12, y, shade(E, -0.2)); }
  }
}
export function legionBehind(g: Grid, sp: PixelSpec, dir: BodyDir): void {
  const E = sp.energy;
  if (dir === 'S') {
    if (sp.tank) { rows(g, 8, [[16, 17], [16, 18], [16, 18], [16, 18], [16, 18]], sp.tank); if (E) g.set(17, 10, E); }
    return;
  }
  if (sp.tank) {
    rows(g, 11, [[5, 7], [4, 7], [4, 7], [4, 7], [4, 7], [4, 7], [4, 7], [4, 7], [4, 7], [4, 7], [5, 7]], sp.tank);
    if (E) for (let y = 14; y <= 18; y++) g.set(5, y, y === 14 ? core(E) : E);
  }
  if (sp.pack) {
    rows(g, 13, [[5, 9], [4, 9], [4, 9], [4, 9], [4, 9], [4, 9], [4, 9], [4, 9], [5, 9]], sp.pack);
    toneRow(g, 5, 8, 16, G.seam);
    toneRow(g, 5, 8, 18, G.seam);
    if (E) g.set(5, 14, E);
    if (sp.acc.has('antenna')) g.rect(5, 8, 1, 5, G.antenna);
  }
}

// ——— Ноги и руки: наколенники, поножи, наручи ———

/**
 * Наколенник или поножи на ноге спереди/сзади: x — левый край ноги (4 px), knee — строка колена, bottom — последняя
 * строка штанины. Поножи силовой брони — наколенник-купол и пластина голени; армейский наколенник — только спереди.
 */
export function legPlates(g: Grid, sp: PixelSpec, x: number, knee: number, bottom: number, back: boolean): void {
  if (sp.greaves) {
    const A = sp.greaves;
    const shin: Span[] = [];
    for (let y = knee + 2; y <= bottom; y++) shin.push([x, x + 3]);
    if (shin.length) rows(g, knee + 2, shin, shade(A, back ? -0.14 : -0.05));
    rows(g, knee, [[x, x + 3], [x, x + 3]], back ? shade(A, -0.2) : A);
    if (!back) {
      tone(g, x, knee, G.hi);
      toneRow(g, x, x + 3, knee + 1, -0.12);
      if (sp.energy && shin.length > 2) g.set(x + 1, knee + 3, conduit(sp.energy));
    }
    return;
  }
  if (sp.knees && !back) {
    rows(g, knee, [[x, x + 3], [x, x + 3]], sp.knees);
    tone(g, x + 1, knee, G.hi2);
  }
}

/** Наколенник или поножи сбоку: цвет пикселя ноги по ряду j и столбцу i (0 — зад, 3 — перед); нет брони — null. */
export function legPlateE(sp: PixelSpec, j: number, i: number, rowsN: number): string | null {
  if (sp.greaves) {
    if (j === 4 || j === 5) return i >= 1 ? (j === 4 && i === 3 ? shade(sp.greaves, G.hi2) : sp.greaves) : null;
    if (j > 5 && j < rowsN && i >= 1) return shade(sp.greaves, i === 3 ? 0 : -0.08);
    return null;
  }
  if (sp.knees && (j === 4 || j === 5) && i >= 2) return sp.knees;
  return null;
}

// ——— Тактическая броня ———

/** Подсумок 2×h с клапаном: клапан светлее, щель справа темнее (соседний подсумок читается отдельно). */
function pouch(u: Grid, x: number, y: number, h: number, c: string): void {
  const col: Span[] = [];
  for (let j = 0; j < h; j++) col.push([x, x + 1]);
  rows(u, y, col, c);
  toneRow(u, x, x + 1, y, G.flap);
}
/** Рация в подсумке на груди и антенна над плечом. */
function radio(u: Grid, x: number, y: number, ax: number): void {
  rows(u, y, [[x, x + 1], [x, x + 1]], PAWN_RADIO);
  u.set(x, y, shade(PAWN_RADIO, 0.25));
  u.rect(ax, y - 4, 1, 4, G.antenna);
}
const PAWN_RADIO = G.radio;

/**
 * Броня на корпусе спереди и сзади: плитник (лямки, камербанд, админ-панель, три подсумка магазинов с клапанами,
 * рация с антенной; сзади — ручка эвакуации и стропы MOLLE), разгрузка (лямки, четыре подсумка, пояс; сзади —
 * лямки крестом), простой жилет. Броня Внутренней стражи — cpGear.
 */
export function tacticalArmorS(u: Grid, sp: PixelSpec, back: boolean): void {
  const A = sp.armorColor;
  switch (sp.armor) {
    case 'plate': {
      rows(u, 13, [[8, 9]], shade(A, -0.04));
      rows(u, 13, [[14, 15]], shade(A, -0.1));
      rows(u, 14, [[8, 15], [8, 15], [8, 15], [8, 15], [8, 15], [8, 15], [8, 15], [8, 15]], A);
      rows(u, 17, [[7, 7], [7, 7], [7, 7], [7, 7], [7, 7]], shade(A, -0.2));
      rows(u, 17, [[16, 16], [16, 16], [16, 16], [16, 16], [16, 16]], shade(A, -0.28));
      if (back) {
        u.rect(11, 13, 2, 1, G.rail);
        for (const y of [16, 18, 20]) for (let x = 8; x <= 15; x += 2) tone(u, x, y, G.seam);
        return;
      }
      tone(u, 8, 14, G.hi2);
      // Админ-панель с липучкой, три подсумка магазинов с клапанами, щели между ними.
      rows(u, 14, [[10, 13], [10, 13]], shade(A, -0.07));
      u.set(11, 15, shade(A, 0.22));
      u.set(12, 15, shade(A, 0.16));
      for (const x of [8, 11, 14]) pouch(u, x, 17, 4, A);
      for (const x of [10, 13]) for (let y = 17; y <= 20; y++) tone(u, x, y, G.gap);
      toneRow(u, 8, 15, 21, -0.1);
      if (sp.acc.has('radio')) radio(u, 14, 14, 15);
      return;
    }
    case 'chest': {
      rows(u, 13, [[9, 9], [9, 9], [9, 9]], shade(A, -0.08));
      rows(u, 13, [[14, 14], [14, 14], [14, 14]], shade(A, -0.16));
      if (back) {
        line(u, 9, 14, 14, 20, shade(A, -0.1));
        line(u, 14, 14, 9, 20, shade(A, -0.16));
        rows(u, 21, [[8, 15]], shade(A, -0.12));
        return;
      }
      for (const x of [8, 10, 12, 14]) pouch(u, x, 16, 4, x % 4 ? A : shade(A, -0.07));
      rows(u, 20, [[8, 15]], shade(A, -0.16));
      if (sp.acc.has('radio')) radio(u, 14, 14, 15);
      return;
    }
    case 'vest': {
      rows(u, 13, [[9, 9]], shade(A, -0.05));
      rows(u, 13, [[14, 14]], shade(A, -0.12));
      rows(u, 14, [[8, 15], [8, 15], [8, 15], [8, 15], [8, 15], [8, 15], [8, 15], [9, 14]], A);
      if (back) return;
      rows(u, 15, [[9, 14], [9, 14]], shade(A, -0.07));
      tone(u, 8, 14, G.hi2);
      pouch(u, 9, 19, 3, A);
      pouch(u, 13, 19, 3, shade(A, -0.05));
      return;
    }
    default:
      break;
  }
}

/** Броня на корпусе сбоку (лицом вправо): то же, в профиль — подсумки торчат вперёд, спина плиты — сзади. */
export function tacticalArmorE(u: Grid, sp: PixelSpec): void {
  const A = sp.armorColor;
  switch (sp.armor) {
    case 'plate':
      rows(u, 13, [[12, 13]], shade(A, -0.06));
      rows(u, 14, [[9, 15], [9, 15], [9, 15], [9, 15], [9, 15], [9, 15], [9, 15], [9, 15]], A);
      for (let y = 14; y <= 21; y++) tone(u, 9, y, -0.16);
      for (const y of [17, 19]) for (const x of [11, 13]) tone(u, x, y, G.seam);
      rows(u, 17, [[16, 16], [16, 16], [16, 16], [16, 16]], shade(A, -0.1));
      tone(u, 16, 17, G.flap);
      tone(u, 15, 14, G.hi2);
      if (sp.acc.has('radio')) radio(u, 14, 14, 14);
      return;
    case 'chest':
      rows(u, 13, [[12, 12], [12, 12], [12, 12]], shade(A, -0.1));
      rows(u, 16, [[14, 16], [14, 16], [14, 16], [14, 16]], A);
      toneRow(u, 14, 16, 16, G.flap);
      rows(u, 20, [[10, 16]], shade(A, -0.16));
      if (sp.acc.has('radio')) radio(u, 14, 14, 14);
      return;
    case 'vest':
      rows(u, 14, [[10, 15], [10, 15], [10, 15], [10, 15], [10, 15], [10, 15], [10, 15], [10, 14]], A);
      for (let y = 14; y <= 21; y++) tone(u, 10, y, -0.14);
      rows(u, 19, [[15, 16], [15, 16], [15, 16]], shade(A, -0.08));
      tone(u, 15, 19, G.flap);
      return;
    default:
      break;
  }
}
