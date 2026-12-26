/**
 * Одежда горожан на пиксельных пешках (entities/pixel/civilWear.ts, docs/rendering.md «Горожане»): тона ткани, материалы
 * мелочей, брюки и чулки по достатку, личные детали. Сами вещи — каталог config/clothes.ts.
 */
import type { ClothTier } from './clothes';

export const CIVIL = {
  /** Девять тонов ткани (4 — свой цвет): тени — к тёплому тёмному, света — к тёплому светлому. */
  dark: '#120c0b',
  light: '#fff0d4',
  tones: [-0.72, -0.54, -0.36, -0.18, 0, 0.1, 0.22, 0.36, 0.54] as readonly number[],
  /** Материалы: латунь, металл, пуговица, кожа, верёвка, белое, тёмное, бумага, еда в авоське. */
  ink: {
    G: '#e4bd52', g: '#8f6a28', M: '#c9ced2', m: '#767d85', B: '#1b1512', D: '#6a4730', d: '#3c281b', r: '#b89e6c', R: '#7f6a44',
    W: '#efe9da', w: '#bfb7a5', n: '#17181b', N: '#33363c', p: '#e2d9c0', P: '#8d8570', c: '#c4823c', C: '#8a5524', v: '#7f9d58', V: '#4f6b3a',
    q: '#b8322a', Q: '#2c5aa0', e: '#d8d0ba',
  } as Record<string, string>,
  /** Брюки по достатку: цвет — вместе с тканью (extras.cloth, по порядку), чтобы общих слоёв ног было немного; чулки — под платьем и юбкой. */
  pants: {
    poor: ['#4a4440', '#3f4238', '#54483a', '#3c4048', '#5a5146'],
    middle: ['#3a3d44', '#2f3a4c', '#4a4034', '#45483f', '#4e4a50'],
    rich: ['#1e1f24', '#23293a', '#2e2723', '#33353b'],
  } as Record<ClothTier, readonly string[]>,
  stockings: { poor: ['#5a4c42', '#4a4642'], middle: ['#7a5c4a', '#3a3638'], rich: ['#2a2528', '#8a6a56'] } as Record<ClothTier, readonly string[]>,
  gloves: { wool: '#6a5548', grey: '#5a5d62', leather: '#2c241f', wine: '#5e2a30' },
  bags: { satchel: '#6e4a2e', gas: '#6a6a48', net: '#cfc6ac', sidor: '#7d7050', brief: '#3a2a20', purse: '#4a2028' },
  /** Второй цвет: полосы шарфа, цветы и горох ситца. */
  accents: ['#d8cfb4', '#b98a3e', '#8f3a34', '#4a6684', '#5f7a4c'],
  /** Заплаты на локтях и коленях — одни на всех: рукава и штанины общие у одинаковой одежды (кэш слоёв). */
  elbow: '#6b4a34',
  /** Где локти латают: у шубы, плаща и смокинга — нет. */
  elbowed: { outer: ['quilted', 'ragcoat', 'cardigan', 'zip', 'blazer', 'peacoat'], top: ['sweater', 'turtleneck', 'shirt', 'jumpsuit'] } as Record<'outer' | 'top', readonly string[]>,
  knee: '#6a5a46',
  lips: '#a24a42',
  blush: '#d9806a',
  /** Личные детали: вес на своём месте, по достатку. Новое место — в конец: иначе все горожане сменят вид. */
  extras: {
    poor: {
      beard: { none: 5, beard: 3, moustache: 2, goatee: 1 },
      hands: { bare: 6, wool: 2, grey: 2 },
      bag: { none: 6, net: 2, gas: 1.5, sidor: 2 },
      chest: { none: 5, tag: 3, paper: 1, pin: 1 },
      collar: { none: 3, up: 2 },
      sleeve: { none: 3, rolled: 2, elbow: 2 },
      cloth: { plain: 4, stripe: 1, check: 1, cord: 1, knees: 3 },
      print: { flowers: 3, dots: 2, plain: 1, check: 2 },
      scarf: { plain: 3, stripe: 2 },
      ear: { none: 6, ring: 1 },
    },
    middle: {
      beard: { none: 6, beard: 1.5, moustache: 2.5, goatee: 1 },
      hands: { bare: 7, wool: 1, leather: 2, wine: 1 },
      bag: { none: 6, net: 1.5, satchel: 2, gas: 0.7, brief: 0 },
      chest: { none: 5, tag: 3, paper: 1.5, pin: 1.5, pen: 1.5 },
      collar: { none: 4, up: 1 },
      sleeve: { none: 4, rolled: 2, elbow: 1 },
      cloth: { plain: 4, stripe: 2, check: 2, cord: 2 },
      print: { plain: 2, dots: 3, flowers: 2, stripe: 2 },
      scarf: { plain: 2, stripe: 3 },
      ear: { none: 4, ring: 2 },
    },
    rich: {
      beard: { none: 6, beard: 1, moustache: 3, goatee: 2 },
      hands: { bare: 5, leather: 4, wine: 1 },
      bag: { none: 8, purse: 2, satchel: 1 },
      chest: { none: 5, pin: 3, pen: 1, tag: 1 },
      collar: { none: 5, up: 1 },
      sleeve: { none: 1 },
      cloth: { plain: 3, stripe: 3, check: 1 },
      print: { plain: 4, dots: 2, stripe: 1 },
      scarf: { plain: 3, stripe: 1 },
      ear: { none: 2, ring: 3 },
    },
  } as Record<ClothTier, Record<string, Record<string, number>>>,
};
