import { RENDER } from '../config/render';
import { CORDON_LOOK } from '../config/cordon';
import { makeSprite, type Px } from './streetSprites';

/**
 * Пиксель-арт оцепления (docs/cordon.md, рисует world/CordonView.ts), 1 px холста = 1 px мира: козлы лицом и наискось, конус, стойка с
 * лентой, ширма, прожектор на треноге, кейс следователя, тележка. Вид ¾: предмет стоит на земле, высота — вверх по экрану.
 */

/** Рисунок и где в нём опора на земле. */
export interface PropSprite {
  img: HTMLCanvasElement;
  cx: number;
  cy: number;
}

const K = CORDON_LOOK;

/** Косая полоска доски козел: красное или белое в точке t вдоль доски; light 1 — верхняя кромка, 0 — лицо, −1 — низ в тени. */
function stripe(t: number, light: number): string {
  const C = RENDER.effects.scene.barrier;
  const w = C.stripe;
  const red = ((t % (w * 2)) + w * 2) % (w * 2) < w;
  return red ? (light > 0 ? C.redLight : light < 0 ? C.redDark : C.red) : light > 0 ? C.whiteLight : light < 0 ? C.whiteDark : C.white;
}

/** Ножка от (x0, y0) к земле (x1, y1): столбик 2 px с обводкой (outline — только обводка: её кладут первой). */
function leg(px: Px, x0: number, y0: number, x1: number, y1: number, outline: boolean): void {
  const C = RENDER.effects.scene.barrier;
  for (let y = y0; y <= y1; y++) {
    const x = Math.round(x0 + ((x1 - x0) * (y - y0)) / Math.max(1, y1 - y0));
    if (outline) px(x - 1, y, 4, y === y1 ? 2 : 1, C.outline);
    else {
      px(x, y, 1, 1, C.legLight);
      px(x + 1, y, 1, 1, C.leg);
    }
  }
}

/** Козлы досками к нам: две доски с косыми полосами на ножках враспор, верхняя кромка светлее. */
function trestle(): PropSprite {
  const C = RENDER.effects.scene.barrier;
  const w = C.len;
  const x0 = 2;
  const foot = C.height + 1;
  const img = makeSprite(w + 6, foot + 5, (px) => {
    // Тень — полосой у ножек, чуть вправо.
    px(x0 + 1, foot, w + 1, 2, C.shadow);
    px(x0 + 3, foot + 2, w - 1, 1, C.shadow);
    // Дальние ножки — короче и темнее, ближние — до земли, к краям.
    const back = foot - 3;
    for (const o of [true, false]) {
      leg(px, x0 + 4, 4, x0 + 6, back, o);
      leg(px, x0 + w - 6, 4, x0 + w - 8, back, o);
    }
    px(x0 + 4, 4, 4, back - 3, C.legShade);
    px(x0 + w - 8, 4, 4, back - 3, C.legShade);
    for (const o of [true, false]) {
      leg(px, x0 + 3, 4, x0, foot, o);
      leg(px, x0 + w - 5, 4, x0 + w - 2, foot, o);
    }
    const plank = (y: number, h: number): void => {
      px(x0 - 1, y - 1, w + 2, h + 2, C.outline);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) px(x0 + i, y + j, 1, 1, stripe(i + j, j === 0 ? 1 : j === h - 1 ? -1 : 0));
    };
    plank(1, C.plank);
    plank(C.plank + 3, C.plank - 2);
  });
  return { img, cx: x0 + w / 2, cy: foot };
}

/** Козлы наискось: доски уходят вправо вниз (dir 1) или влево вниз (−1) — на улице поперёк экрана торцом их было бы не узнать. */
function trestleDiag(dir: 1 | -1): PropSprite {
  const C = RENDER.effects.scene.barrier;
  const run = 19;
  const rise = 12;
  const w = run + 10;
  const top = 2;
  const far = top + C.height - 1;
  const h = far + rise + 5;
  const X = (i: number): number => (dir > 0 ? 5 + i : w - 6 - i);
  const Y = (i: number): number => far + Math.round((i * rise) / run);
  const img = makeSprite(w, h, (px) => {
    for (let i = 0; i <= run; i++) px(X(i) - 1, Y(i) + 1, 5, 2, C.shadow);
    // Опоры у концов: ножки враспор поперёк доски, дальняя — первой.
    const foot = (i: number, o: boolean): void => {
      const x = X(i);
      const y = Y(i);
      leg(px, x + dir, y - 11, x + dir * 4, y - 3, o);
      leg(px, x - dir, y - 11, x - dir * 3, y + 2, o);
    };
    for (const o of [true, false]) foot(2, o);
    const plank = (up: number, t: number): void => {
      for (let i = -1; i <= run + 1; i++) px(X(i) - 1, Y(Math.max(0, Math.min(run, i))) - up - 1, 3, t + 2, C.outline);
      for (let i = 0; i <= run; i++) for (let j = 0; j < t; j++) px(X(i), Y(i) - up + j, 1, 1, stripe(i + j, j === 0 ? 1 : j === t - 1 ? -1 : 0));
    };
    plank(8, C.plank - 2);
    for (const o of [true, false]) foot(run - 2, o);
    plank(C.height - 1, C.plank);
  });
  return { img, cx: X(run / 2), cy: far + rise / 2 };
}

/** Козлы на боку: доски плашмя, ножки торчат. */
function trestleDown(): PropSprite {
  const C = RENDER.effects.scene.barrier;
  const w = C.len;
  const img = makeSprite(w + 8, 16, (px) => {
    px(3, 11, w + 3, 3, C.shadow);
    for (const x of [6, w - 2]) {
      px(x - 1, 1, 4, 8, C.outline);
      px(x, 2, 1, 7, C.legLight);
      px(x + 1, 2, 1, 7, C.leg);
    }
    for (const [y, h] of [[5, 3], [8, 5]] as const) {
      px(1, y - 1, w + 2, h + 2, C.outline);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) px(2 + i, y + j, 1, 1, stripe(i - j, j === 0 ? 1 : j === h - 1 ? -1 : 0));
    }
  });
  return { img, cx: w / 2 + 2, cy: 10 };
}

/** Дорожный конус: основание, тело со светлой и тёмной стороной, белый пояс. */
function cone(): PropSprite {
  const C = K.cone;
  const img = makeSprite(14, 16, (px) => {
    px(3, 13, 10, 2, K.shadow);
    px(0, 10, 11, 4, C.outline);
    px(1, 11, 9, 2, C.base);
    px(1, 11, 9, 1, C.dark);
    for (let y = 0; y < C.h; y++) {
      const half = 0.6 + (y / (C.h - 1)) * 2.9;
      const x0 = Math.round(5.5 - half);
      const x1 = Math.round(5.5 + half);
      px(x0 - 1, y, x1 - x0 + 2, 1, C.outline);
      const white = y >= 4 && y <= 6;
      for (let x = x0; x < x1; x++) px(x, y, 1, 1, white ? (x > 6 ? '#c9ccce' : C.stripe) : x <= x0 ? C.light : x > 6 ? C.dark : C.body);
    }
    px(4, 0, 3, 1, C.outline);
  });
  return { img, cx: 5.5, cy: 12 };
}

/** Конус на боку. */
function coneDown(): PropSprite {
  const C = K.cone;
  const img = makeSprite(17, 11, (px) => {
    px(2, 8, 14, 2, K.shadow);
    for (let x = 0; x < 12; x++) {
      const half = 0.6 + (x / 11) * 3;
      const y0 = Math.round(5 - half);
      const y1 = Math.round(5 + half);
      px(x, y0 - 1, 1, y1 - y0 + 2, C.outline);
      const white = x >= 4 && x <= 6;
      for (let y = y0; y < y1; y++) px(x, y, 1, 1, white ? C.stripe : y <= y0 ? C.light : y > 5 ? C.dark : C.body);
    }
    px(12, 0, 3, 10, C.outline);
    px(12, 1, 2, 8, C.base);
  });
  return { img, cx: 8, cy: 7 };
}

/** Стойка с лентой: тяжёлое основание, полосатый столбик, крючок. */
function stand(): PropSprite {
  const C = K.stand;
  const img = makeSprite(13, C.h + 6, (px) => {
    const g = C.h + 1;
    px(4, g + 1, 8, 2, K.shadow);
    px(1, g - 1, 9, 4, C.outline);
    px(2, g, 7, 2, C.base);
    px(3, g, 4, 1, C.baseLight);
    px(4, 0, 4, g, C.outline);
    for (let y = 1; y < g; y++) {
      const c = Math.floor((y - 1) / 3) % 2 ? C.white : C.red;
      px(5, y, 1, 1, c);
      px(6, y, 1, 1, c === C.red ? '#9e2a1e' : '#bdb8aa');
    }
    px(5, 1, 2, 1, C.hook);
  });
  return { img, cx: 6, cy: C.h + 2 };
}

function standDown(): PropSprite {
  const C = K.stand;
  const img = makeSprite(C.h + 8, 11, (px) => {
    px(2, 8, C.h + 4, 2, K.shadow);
    px(0, 4, C.h + 1, 4, C.outline);
    for (let x = 1; x < C.h; x++) {
      const c = Math.floor((x - 1) / 3) % 2 ? C.white : C.red;
      px(x, 5, 1, 1, c);
      px(x, 6, 1, 1, c === C.red ? '#9e2a1e' : '#bdb8aa');
    }
    px(C.h, 1, 4, 9, C.outline);
    px(C.h + 1, 2, 2, 7, C.base);
    px(C.h + 1, 3, 1, 4, C.baseLight);
  });
  return { img, cx: C.h / 2 + 2, cy: 7 };
}

/** Ширма: рама и полотно в складку. dir 0 — лицом, ±1 — наискось. */
function screen(dir: -1 | 0 | 1): PropSprite {
  const C = K.screen;
  const run = dir ? 13 : C.w;
  const rise = dir ? 15 : 0;
  const w = run + 6;
  const h = C.h + rise + 5;
  const X = (i: number): number => (dir >= 0 ? 2 + i : w - 3 - i);
  const Y = (i: number): number => C.h + 1 + Math.round((i * rise) / run);
  const img = makeSprite(w, h, (px) => {
    for (let i = 0; i <= run; i++) px(X(i) + 1, Y(i) + 1, 2, 2, K.shadow);
    for (let i = -1; i <= run + 1; i++) px(X(i), Y(Math.max(0, Math.min(run, i))) - C.h, 1, C.h - 2, C.outline);
    for (let i = 0; i <= run; i++) {
      const y = Y(i) - C.h + 1;
      const f = i % 6;
      px(X(i), y, 1, C.h - 5, f === 0 ? C.clothDark : f < 3 ? C.clothLight : C.cloth);
      px(X(i), y, 1, 1, C.frame);
      px(X(i), y + C.h - 5, 1, 1, C.frameDark);
    }
    for (const i of dir ? [0, run] : [0, Math.round(run / 2), run]) {
      px(X(i), Y(i) - C.h, 1, C.h + 1, C.outline);
      px(X(i), Y(i) - C.h + 1, 1, C.h - 1, C.frame);
      px(X(i) - 2, Y(i) + 1, 5, 1, C.outline);
    }
  });
  return { img, cx: X(run / 2), cy: C.h + 1 + rise / 2 };
}

/** Прожектор на треноге: корпус, стекло; on — горит. */
function lamp(on: boolean): PropSprite {
  const C = K.lamp;
  const img = makeSprite(19, C.h + 5, (px) => {
    const g = C.h + 1;
    px(4, g, 13, 2, K.shadow);
    const line = (x0: number, y0: number, x1: number, y1: number): void => {
      const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
      for (let k = 0; k <= n; k++) {
        const x = Math.round(x0 + ((x1 - x0) * k) / n);
        const y = Math.round(y0 + ((y1 - y0) * k) / n);
        px(x - 1, y, 3, 1, C.outline);
      }
      for (let k = 0; k <= n; k++) px(Math.round(x0 + ((x1 - x0) * k) / n), Math.round(y0 + ((y1 - y0) * k) / n), 1, 1, C.legLight);
    };
    line(9, 9, 9, g - 2);
    line(9, 13, 3, g);
    line(9, 13, 15, g);
    line(9, 14, 9, g + 1);
    px(3, 0, 13, 10, C.outline);
    px(4, 1, 11, 8, C.head);
    px(4, 7, 11, 2, C.headDark);
    px(5, 2, 9, 5, on ? C.glass : C.off);
    if (on) px(6, 3, 7, 3, '#ffffff');
    px(8, 9, 3, 2, C.leg);
  });
  return { img, cx: 9, cy: C.h };
}

/** Кейс следователя, раскрытый: крышка, поролон, инструмент. */
function caseSprite(): PropSprite {
  const C = K.case;
  const img = makeSprite(18, 15, (px) => {
    px(2, 12, 15, 2, K.shadow);
    // Крышка откинута назад.
    px(1, 0, 14, 6, C.outline);
    px(2, 1, 12, 4, C.body);
    px(2, 1, 12, 1, C.light);
    px(4, 2, 8, 2, C.dark);
    // Короб.
    px(0, 5, 16, 8, C.outline);
    px(1, 6, 14, 3, C.foam);
    px(2, 6, 3, 2, C.tool);
    px(6, 7, 4, 1, '#dfe8ec');
    px(11, 6, 2, 2, '#8fc3d8');
    px(1, 9, 14, 3, C.body);
    px(1, 9, 14, 1, C.light);
    px(6, 10, 4, 1, C.dark);
  });
  return { img, cx: 8, cy: 11 };
}

/** Сколько чего на тележке. */
export interface CartLoad {
  trestle: number;
  screen: number;
  lamp: number;
}

/** Тележка с грузом: вид сбоку (side; дышло справа) или вдоль (к нам или от нас). */
function cart(side: boolean, load: CartLoad): PropSprite {
  const C = K.cart;
  const B = RENDER.effects.scene.barrier;
  if (side) {
    const g = 26;
    const w = C.w;
    const img = makeSprite(w + 12, g + 5, (px) => {
      px(4, g, w + 4, 3, K.shadow);
      // Ручка сзади (слева): толкают её.
      px(1, g - 16, 3, 13, C.outline);
      px(2, g - 15, 1, 11, C.rail);
      px(0, g - 17, 4, 3, C.outline);
      px(1, g - 16, 2, 1, C.rail);
      const deck = g - C.h;
      px(3, deck - 1, w + 3, 5, C.outline);
      px(4, deck, w + 1, 2, C.deck);
      px(4, deck + 2, w + 1, 1, C.deckDark);
      for (const x of [8, w]) {
        px(x - 1, g - 4, 7, 6, C.outline);
        px(x, g - 3, 5, 4, C.wheel);
        px(x + 1, g - 2, 3, 2, C.hub);
      }
      let y = deck - 1;
      if (load.screen) {
        px(6, y - 14, 5, 14, K.screen.outline);
        px(7, y - 13, 3, 12, K.screen.cloth);
        px(7, y - 13, 1, 12, K.screen.clothLight);
      }
      if (load.lamp) {
        px(w - 3, y - 10, 9, 10, K.lamp.outline);
        px(w - 2, y - 9, 7, 6, K.lamp.head);
        px(w - 1, y - 8, 5, 4, K.lamp.off);
        px(w - 1, y - 3, 5, 2, K.lamp.leg);
      }
      const x0 = load.screen ? 12 : 7;
      const len = (load.lamp ? w - 4 : w + 2) - x0;
      for (let k = 0; k < load.trestle; k++) {
        y -= 3;
        px(x0 - 1, y - 1, len + 2, 4, B.outline);
        for (let i = 0; i < len; i++) for (let j = 0; j < 3; j++) px(x0 + i, y + j, 1, 1, stripe(i + j + k * 3, j === 0 ? 1 : j === 2 ? -1 : 0));
      }
    });
    return { img, cx: w / 2 + 5, cy: g };
  }
  const w = 20;
  const d = 22;
  const lift = 16;
  const img = makeSprite(w + 8, lift + d + 8, (px) => {
    const top = lift;
    px(3, top + d + 2, w + 3, 3, K.shadow);
    for (const [x, y] of [[1, top + 3], [w, top + 3], [1, top + d - 5], [w, top + d - 5]] as const) {
      px(x, y, 4, 8, C.outline);
      px(x + 1, y + 1, 2, 6, C.wheel);
    }
    px(2, top - 1, w + 1, d + 5, C.outline);
    px(3, top, w - 1, d, C.deck);
    px(3, top + d, w - 1, 3, C.deckDark);
    const n = Math.min(3, Math.ceil(load.trestle / 2));
    for (let k = 0; k < n; k++) {
      const x = 4 + k * 5;
      const up = load.trestle > n + k ? 3 : 0;
      px(x - 1, top + 1 - up, 6, d - 3 + 4, B.outline);
      for (let i = 0; i < d - 4; i++) for (let j = 0; j < 4; j++) px(x + j, top + 2 - up + i, 1, 1, stripe(i - j, j === 0 ? 1 : j === 3 ? -1 : 0));
      px(x, top + d - 2 - up, 4, 3, B.redDark);
    }
    if (load.screen) {
      px(w - 3, top - 4, 5, d, K.screen.outline);
      px(w - 2, top - 3, 3, d - 2, K.screen.cloth);
    }
    if (load.lamp) {
      px(w - 6, top - 7, 9, 9, K.lamp.outline);
      px(w - 5, top - 6, 7, 6, K.lamp.head);
      px(w - 4, top - 5, 5, 4, K.lamp.off);
    }
    px(4, top + d + 2, w - 3, 1, C.rail);
  });
  return { img, cx: w / 2 + 2, cy: lift + d - 2 };
}

/** Козлы сложенные, на плече: вдоль хода сбоку (side) или торцом. n — сколько несёт. */
function carried(side: boolean, n: number): PropSprite {
  const B = RENDER.effects.scene.barrier;
  const w = side ? B.len : 8;
  const h = side ? 5 : 13;
  const img = makeSprite(w + 3, h + (n - 1) * 3 + 3, (px) => {
    for (let k = 0; k < n; k++) {
      const y = 1 + (n - 1 - k) * 3;
      px(0, y - 1, w + 2, h + 2, B.outline);
      if (side) for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) px(1 + i, y + j, 1, 1, stripe(i + j + k * 4, j === 0 ? 1 : j === h - 1 ? -1 : 0));
      else for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) px(1 + i, y + j, 1, 1, i === 3 || i === 4 ? B.legShade : stripe(j + i + k * 4, i === 0 ? 1 : i === w - 1 ? -1 : 0));
    }
  });
  return { img, cx: w / 2 + 1, cy: h + (n - 1) * 3 };
}

/** Ширма сложенная под мышкой, прожектор на плече. */
function bundle(kind: 'screen' | 'lamp', side: boolean): PropSprite {
  if (kind === 'lamp') {
    const img = makeSprite(20, 12, (px) => {
      px(0, 3, 13, 5, K.lamp.outline);
      px(1, 4, 11, 1, K.lamp.legLight);
      px(1, 6, 11, 1, K.lamp.legLight);
      px(10, 0, 10, 10, K.lamp.outline);
      px(11, 1, 8, 8, K.lamp.head);
      px(13, 2, 5, 5, K.lamp.off);
    });
    return { img, cx: 10, cy: 8 };
  }
  const C = K.screen;
  const w = side ? 24 : 6;
  const h = side ? 6 : 16;
  const img = makeSprite(w + 2, h + 2, (px) => {
    px(0, 0, w + 2, h + 2, C.outline);
    px(1, 1, w, h, C.cloth);
    if (side) px(1, 1, w, 2, C.clothLight);
    else px(1, 1, 2, h, C.clothLight);
    px(1, h, w, 1, C.frameDark);
  });
  return { img, cx: w / 2 + 1, cy: h };
}

const cache = new Map<string, PropSprite>();
const once = (key: string, make: () => PropSprite): PropSprite => {
  let s = cache.get(key);
  if (!s) cache.set(key, (s = make()));
  return s;
};

/** Рисунок предмета: как стоит (turn), опрокинут ли, горит ли. */
export function propSprite(kind: string, turn: -1 | 0 | 1, down: boolean, on: boolean): PropSprite {
  switch (kind) {
    case 'trestle':
      return down ? once('td', trestleDown) : turn ? once(`t${turn}`, () => trestleDiag(turn)) : once('t', trestle);
    case 'cone':
      return down ? once('cd', coneDown) : once('c', cone);
    case 'screen':
      return once(`s${turn}`, () => screen(turn));
    case 'lamp':
      return once(`l${on ? 1 : 0}`, () => lamp(on));
    case 'case':
      return once('k', caseSprite);
    default:
      return down ? once('pd', standDown) : once('p', stand);
  }
}

/** Тележка с тем, что на ней осталось. */
export function cartSprite(side: boolean, load: CartLoad): PropSprite {
  return once(`q${side ? 1 : 0}.${load.trestle}.${load.screen}.${load.lamp}`, () => cart(side, load));
}

/** Груз в руках. */
export function carriedSprite(kind: string, side: boolean, n: number): PropSprite {
  return once(`h${kind}${side ? 1 : 0}.${n}`, () => (kind === 'trestle' ? carried(side, n) : bundle(kind === 'lamp' ? 'lamp' : 'screen', side)));
}
