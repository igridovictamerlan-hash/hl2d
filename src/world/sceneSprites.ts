import { SCENE_LOOK } from '../config/streetScenes';
import type { ScenePropKind } from '../systems/scenePlaces';
import type { PropSprite } from './cordonSprites';
import { makeSprite, type Px } from './streetSprites';

/**
 * Пиксель-арт уличных компаний (docs/street-scenes.md, рисует world/StreetSceneView.ts), 1 px холста = 1 px мира: ящик, стол для
 * домино, бутылки, товар на ящике, инструмент, люк, шапка с мелочью, окурки, шелуха, лужица. cx, cy — точка опоры на земле.
 */
const K = SCENE_LOOK;

/** Число 0..1 из номера вещи и соли: у каждой своя мелочь. */
const h = (seed: number, salt: number): number => {
  let t = Math.imul(seed + 1, 374761393) ^ Math.imul(salt + 7, 668265263);
  t = Math.imul(t ^ (t >>> 13), 1274126177);
  return ((t ^ (t >>> 16)) >>> 0) / 4294967296;
};

/** Ящик в виде ¾: крышка w × top, под ней лицо высотой face; доски поперёк. */
function box(px: Px, x: number, y: number, w: number, top: number, face: number, plastic: readonly [string, string, string] | null): void {
  const C = K.crate;
  const [light, mid, dark] = plastic ?? [C.light, C.mid, C.dark];
  px(x - 1, y - 1, w + 2, top + face + 2, C.line);
  px(x, y, w, top, light);
  px(x, y + top, w, face, mid);
  if (plastic) {
    // Пивной ящик: ручка-прорезь и рёбра.
    for (let u = 2; u < w - 2; u += 3) px(x + u, y + 1, 1, top - 2, dark);
    px(x + Math.floor(w / 2) - 2, y + top + 1, 5, 2, C.line);
    px(x, y + top, w, 1, dark);
    return;
  }
  for (let u = 4; u < w - 1; u += 5) px(x + u, y, 1, top, C.gap);
  px(x, y + top, w, 1, dark);
  for (let r = 2; r < face; r += 3) px(x, y + top + r, w, 1, dark);
  px(x, y + top, 2, face, light);
  px(x + w - 2, y + top, 2, face, dark);
}

/** Стоячая бутылка: низ — (x, y). */
function bottle(px: Px, x: number, y: number, tone: number): void {
  const [body, light, cap] = K.bottles[Math.floor(tone * K.bottles.length) % K.bottles.length];
  px(x - 1, y - 4, 3, 5, K.crate.line);
  px(x, y - 6, 1, 2, cap);
  px(x, y - 4, 2, 4, body);
  px(x, y - 4, 1, 3, light);
}

const crate = (seed: number): PropSprite => ({
  img: makeSprite(17, 13, (px) => {
    px(2, 11, 14, 2, K.shade);
    box(px, 2, 2, 13, 4, 5, h(seed, 1) < K.crate.plastic ? K.plastic[Math.floor(h(seed, 2) * K.plastic.length)] : null);
  }),
  cx: 8.5,
  cy: 11,
});

/** Стол для домино: крышка на ящиках, цепочка костяшек, у края — кружка или бутылка. */
const table = (seed: number): PropSprite => ({
  img: makeSprite(38, 28, (px) => {
    const T = K.table;
    px(4, 25, 32, 3, K.shade);
    box(px, 8, 15, 22, 2, 9, null);
    px(2, 4, 34, 13, K.crate.line);
    px(3, 5, 32, 10, T.top);
    for (const y of [8, 11]) px(3, y, 32, 1, T.gap);
    px(3, 15, 32, 1, T.edge);
    // Цепочка: где прямо, где с поворотом.
    let x = 7;
    let y = 9;
    for (let k = 0; k < 8 && x < 30; k++) {
      const dub = h(seed, k + 10) < 0.25;
      px(x, y - (dub ? 1 : 0), dub ? 2 : 3, dub ? 4 : 2, T.bone);
      px(x + (dub ? 0 : 1), y + (dub ? 1 : 0), 1, 1, T.pip);
      x += dub ? 3 : 4;
      if (h(seed, k + 30) < 0.2) y = Math.max(7, Math.min(12, y + (h(seed, k + 40) < 0.5 ? -3 : 3)));
    }
    for (const [u, w] of [[6, 5], [27, 6], [15, 13]] as const) px(u, w, 3, 1, T.bone);
    if (h(seed, 3) < 0.7) bottle(px, 31, 10, h(seed, 4));
  }),
  cx: 19,
  cy: 25,
});

const one = (seed: number): PropSprite => ({
  img: makeSprite(8, 10, (px) => {
    px(3, 8, 4, 2, K.shade);
    bottle(px, 3, 8, h(seed, 1));
  }),
  cx: 4,
  cy: 8,
});

/** Батарея у ног компании: две-три стоят, одна уже лежит. */
const several = (seed: number): PropSprite => ({
  img: makeSprite(20, 14, (px) => {
    px(3, 11, 13, 2, K.shade);
    const n = 2 + Math.round(h(seed, 1));
    for (let k = 0; k < n; k++) bottle(px, 4 + k * 4, 9 + (k % 2) * 2, h(seed, 10 + k));
    const [body, light, cap] = K.bottles[Math.floor(h(seed, 5) * K.bottles.length)];
    px(13, 11, 4, 2, body);
    px(13, 11, 3, 1, light);
    px(17, 11, 2, 1, cap);
  }),
  cx: 10,
  cy: 11,
});

/** Товар: на перевёрнутом ящике тряпка, на ней — банки, спички, мыло, носки. */
const goods = (seed: number): PropSprite => ({
  img: makeSprite(30, 22, (px) => {
    px(3, 19, 25, 3, K.shade);
    box(px, 3, 5, 23, 7, 8, null);
    const cloth = K.cloth[Math.floor(h(seed, 1) * K.cloth.length)];
    px(2, 4, 25, 8, cloth[0]);
    px(2, 11, 25, 2, cloth[1]);
    for (let k = 0; k < 9; k++) {
      const c = K.goods[Math.floor(h(seed, 10 + k) * K.goods.length)];
      const x = 4 + (k % 5) * 4 + (k > 4 ? 2 : 0);
      const y = k > 4 ? 8 : 5;
      const tall = h(seed, 30 + k) < 0.5;
      px(x, y - (tall ? 1 : 0), 3, tall ? 3 : 2, c);
      px(x, y - (tall ? 1 : 0), 3, 1, K.gloss);
    }
  }),
  cx: 14.5,
  cy: 19,
});

const tools = (seed: number): PropSprite => ({
  img: makeSprite(22, 13, (px) => {
    const T = K.tools;
    px(2, 10, 17, 2, K.shade);
    px(1, 3, 13, 8, K.crate.line);
    px(2, 4, 11, 3, h(seed, 1) < 0.5 ? T.red : T.blue);
    px(2, 7, 11, 3, h(seed, 1) < 0.5 ? T.redDark : T.blueDark);
    px(5, 1, 5, 1, T.steel);
    px(5, 1, 1, 3, T.steel);
    px(9, 1, 1, 3, T.steel);
    // Ключ и молоток рядом.
    px(15, 9, 5, 1, T.steel);
    px(19, 8, 2, 1, T.steel);
    px(19, 10, 2, 1, T.steel);
    px(15, 11, 4, 1, T.wood);
  }),
  cx: 9,
  cy: 10,
});

/** Открытый люк: чёрная дыра с ободом, крышка — рядом на мостовой. */
const manhole = (): PropSprite => ({
  img: makeSprite(44, 20, (px, g) => {
    const M = K.manhole;
    const oval = (x: number, y: number, a: number, b: number, c: string) => {
      g.fillStyle = c;
      for (let r = -b; r <= b; r++) {
        const w = Math.floor(a * Math.sqrt(Math.max(0, 1 - (r * r) / (b * b + 0.6))));
        g.fillRect(x - w, y + r, w * 2 + 1, 1);
      }
    };
    oval(13, 10, 12, 8, M.rim);
    oval(13, 10, 10, 6, M.dark);
    oval(13, 12, 8, 4, M.deep);
    oval(34, 11, 9, 6, K.crate.line);
    oval(34, 10, 8, 5, M.lid);
    for (let y = 7; y < 14; y += 2) px(29, y, 11, 1, M.lidLine);
  }),
  cx: 13,
  cy: 10,
});

const hat = (seed: number): PropSprite => ({
  img: makeSprite(13, 9, (px) => {
    const H = K.hat;
    px(2, 7, 10, 1, K.shade);
    px(1, 3, 11, 4, K.crate.line);
    px(2, 3, 9, 3, H.felt);
    px(3, 3, 7, 1, H.inside);
    for (let k = 0; k < 3; k++) px(4 + Math.floor(h(seed, k) * 5), 3, 1, 1, H.coin);
  }),
  cx: 6.5,
  cy: 6,
});

/** Россыпь мелочи w × h px: окурки, шелуха. */
const strew = (seed: number, n: number, w: number, hh: number, colors: readonly string[], long: boolean): PropSprite => ({
  img: makeSprite(w, hh, (px) => {
    for (let k = 0; k < n; k++) {
      const a = h(seed, k) * Math.PI * 2;
      const r = Math.sqrt(h(seed, k + 50)) * 0.48;
      const x = Math.floor(w / 2 + Math.cos(a) * r * w);
      const y = Math.floor(hh / 2 + Math.sin(a) * r * hh);
      px(x, y, 1, 1, colors[k % colors.length]);
      if (long) px(x + 1, y, 1, 1, colors[(k + 1) % colors.length]);
    }
  }),
  cx: w / 2,
  cy: hh / 2,
});

const puddle = (seed: number): PropSprite => ({
  img: makeSprite(24, 14, (px) => {
    for (let y = 0; y < 12; y++) {
      const t = (y - 5.5) / 6;
      const w = Math.floor(9.5 * Math.sqrt(Math.max(0, 1 - t * t)) + (h(seed, y) - 0.5) * 3);
      if (w > 0) px(12 - w + Math.floor(h(seed, y + 20) * 2), y, w * 2, 1, K.puddle);
    }
    px(8, 3, 4, 1, K.puddleLight);
  }),
  cx: 12,
  cy: 6,
});

/** Газета с закуской: рыбина, хлеб, огурец. */
const snack = (seed: number): PropSprite => ({
  img: makeSprite(18, 11, (px) => {
    const S = K.snack;
    px(1, 2, 16, 8, S.paper);
    px(1, 9, 16, 1, S.paperDark);
    for (let y = 3; y < 9; y += 2) px(2, y, 14, 1, S.print);
    px(3, 4, 7, 2, S.fish);
    px(10, 3, 2, 4, S.fish);
    px(12, 6, 4, 2, S.bread);
    px(12, 6, 4, 1, S.crust);
    if (h(seed, 1) < 0.5) px(5, 7, 4, 1, S.green);
  }),
  cx: 9,
  cy: 6,
});

const paper = (seed: number): PropSprite => ({
  img: makeSprite(10, 8, (px) => {
    const S = K.snack;
    px(1, 1 + Math.floor(h(seed, 1) * 2), 7, 5, S.paper);
    px(2, 5, 7, 1, S.paperDark);
    px(2, 3, 4, 1, S.print);
  }),
  cx: 5,
  cy: 4,
});

const MAKE: Record<ScenePropKind, (seed: number) => PropSprite> = {
  crate, table, bottle: one, bottles: several, goods, tools, manhole, hat, puddle, snack, paper,
  butts: (s) => strew(s, 7, 22, 14, K.butts, true),
  husk: (s) => strew(s, 26, 26, 16, K.husk, false),
};
const cache = new Map<string, PropSprite>();

/** Спрайт вещи: своих видов у каждой — SCENE_LOOK.looks. */
export function sceneSprite(kind: ScenePropKind, seed: number): PropSprite {
  const s = seed % K.looks;
  const key = `${kind}${s}`;
  let S = cache.get(key);
  if (!S) cache.set(key, (S = MAKE[kind](s)));
  return S;
}
