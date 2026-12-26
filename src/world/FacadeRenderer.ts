import { FACADES } from '../config/facades';
import { DOOR_LOOK } from '../config/doorLook';
import { TAVERN } from '../config/tavern';
import { hash2 } from '../core/rng';
import { windowOn, type WindowLook } from './windows';
import { drawPixelText } from './pixelFont';
import { facadeLayout, roomOf, type DoorSlot, type FacadeLayout, type FacadeSpec, type OrielSlot, type PlateSlot, type RoomSpan, type ShopSlot, type WindowSlot } from './facadeLayout';
import type { Entrance } from './entrances';
import type { Opening } from './facadeWindows';
import type { FacadeKit, WallMat } from './facadeStyle';

export { bayCenters, type Doorway, type FacadeSpec } from './facadeLayout';

/**
 * Европейский фасад и скатная крыша в виде ¾ (набор деталей — world/facadeStyle.ts, где что стоит —
 * world/facadeLayout.ts: здесь только рисование по готовой раскладке). Масштаб — по пешке: первый этаж
 * выше человека, дверь в его рост, окна ~12×18 px мира (FACADES.size, winH, door). Стены — кирпич с перевязкой,
 * штукатурка, руст, камень; окна с откосами, переплётами, подоконниками, перемычками и наличниками, ставни, шторы,
 * цветы; дверь с фрамугой, пилястрами или портиком, ступени и фонарь; витрина лавки с фризом и надписью; карниз с
 * сухариками, парапет или свес; щипцы (ступенчатый, с шеей, колоколом, треугольный); эркер, балкон с решёткой;
 * водосток, копоть, плакаты, бельё. Крыша — ряды черепицы (шифер, медь) с разбросом тона, конёк, вальмы, мансарда,
 * слуховые окна, трубы с горшками.
 *
 * Рисует дневной вид в пикселях мира (игра кэширует его по домам — world/RoofLayer.ts). Что меняется — горящие ночью
 * окна, витрины, фонари, двери (открыта, выбита) — пишется в FacadeRecord и рисуется поверх каждый кадр (drawLit).
 */
type Ctx = CanvasRenderingContext2D;
type Hsl = { readonly h: number; readonly s: number; readonly l: number };

const V = FACADES.view;
const NIGHT_BARS = 'rgba(60,40,24,0.85)';
const clampL = (l: number): number => Math.max(2, Math.min(97, l));
const col = (c: Hsl, dl = 0): string => `hsl(${c.h} ${c.s}% ${clampL(c.l + dl)}%)`;
/** Тона цвета c от −n до n с шагом step — строками: на кладке тысячи прямоугольников, собирать цвет на каждый дорого. */
const shades = (c: Hsl, base: number, step: number, n: number): string[] => Array.from({ length: n * 2 + 1 }, (_, i) => col(c, base + (i - n) * step));
const hv = (a: number, b: number, s: number): number => hash2(a | 0, b | 0, s | 0);
const r01 = (a: number, b: number, s: number): number => hv(a, b, s) / 4294967296;
const pick = <V>(list: readonly V[], a: number, b: number, s: number): V => list[hv(a, b, s) % list.length];

/** Окно (витрина, слуховое окно), которое может гореть ночью: где, по какому хэшу, со шторами ли. */
export interface LitWindow {
  x: number;
  y: number;
  w: number;
  h: number;
  seed: number;
  key: number;
  /** Доля горящих по вечерам (витрины — почти все). */
  share: number;
  curtain: string | null;
  bars: 'sash' | 'casement' | 'shop' | 'cross' | 'slit';
  trim: string;
  /** Этаж (0 — первый): свет на мостовую от верхних слабее. */
  storey: number;
  /** Низ фасада — от него свет ложится на мостовую. */
  street: number;
  /** Вид лавки: что стоит в витрине. */
  trade?: string | null;
  /** Комната за окном первого этажа (world/facadeWindows.ts): окно горит вместе с её лампой, а не по своему хэшу. */
  room?: RoomSpan;
}

/** Дверь фасада: проём со створками — для «открыта» и «выбита» поверх кэша. */
export interface FacadeDoor {
  /** Проём двери игры (пиксели мира) — по нему ищется дверь (DoorSystem). */
  x0: number;
  x1: number;
  /** Створки. */
  lx0: number;
  lx1: number;
  top: number;
  bottom: number;
  glass: boolean;
  color: string;
}

export interface FacadeLamp {
  x: number;
  y: number;
  street: number;
  /** Где свет ложится на мостовую (вход сбоку и сзади); null — светит только сам фонарь; нет — перед фасадом. */
  ground?: { x: number; y: number } | null;
  /** Фонарь у боковой двери — слабее (FACADES.entry.lamp). */
  dim?: boolean;
}

/** Дверь входа сбоку или сзади — для «открыта» и «выбита» поверх кэша (world/EntranceRenderer.ts). */
export interface SideDoor {
  e: Entrance;
  color: string;
}

/** Что рисуется поверх дневного фасада: горящие окна, двери, фонари. */
export interface FacadeRecord {
  windows: LitWindow[];
  doors: FacadeDoor[];
  lamps: FacadeLamp[];
  sides: SideDoor[];
  /** Вывески лавок: ночью под фонариками буквы горят. */
  signs: { text: string; x: number; y: number; unit: number }[];
  /** Окна у края крыши (стены, которых в ¾ не видно): стекло и свет комнаты за ним. */
  edges: { x: number; y: number; w: number; h: number; night: { lit: boolean; off: number; wake: number }; drawn: string | null }[];
}

export const emptyRecord = (): FacadeRecord => ({ windows: [], doors: [], lamps: [], sides: [], signs: [], edges: [] });

/**
 * Пятна света окна: обычное — одно посередине, витрина шире step — ряд пятен через step px, каждое размером с её
 * высоту (одно пятно по ширине витрины закрыло бы ореолом весь дом и полплощади). fn(x, размер).
 */
export function glowSpots(w: { x: number; w: number; h: number }, step: number, fn: (x: number, size: number) => void): void {
  if (w.w <= step) {
    fn(w.x + w.w / 2, Math.max(w.w, w.h));
    return;
  }
  const n = Math.round(w.w / step);
  for (let i = 0; i < n; i++) fn(w.x + (w.w * (i + 0.5)) / n, w.h * 1.4);
}

/** Окно горит ночью: свой час отбоя и утреннего света по хэшу (как окна плана, world/windows.ts). */
export function litAt(night: number | null, seed: number, k: number, share = 0.55): boolean {
  if (night === null) return false;
  if (r01(seed, k, 91) >= share) return false;
  return windowOn(litSchedule(seed, k), night);
}

/** Горит ли окно фасада сейчас; витрина бара — пока он открыт (config/tavern.ts), остальное — по своему часу отбоя. */
export function isLit(w: LitWindow, night: number | null): boolean {
  if (night === null) return false;
  if (w.room?.night) return w.room.night.lit && windowOn(w.room.night, night);
  if (w.trade !== 'bar') return litAt(night, w.seed, w.key, w.share);
  const h = night * 24;
  const { open, close } = TAVERN.hours;
  return open < close ? h >= open && h < close : h >= open || h < close;
}

/** Час отбоя и утреннего света окна (доли суток, как WindowSpot) — для света на мостовую (Lighting). */
export function litSchedule(seed: number, k: number): { off: number; wake: number } {
  const off = 0.9 + r01(seed, k, 92) * 0.22;
  const wake = r01(seed, k, 93) < 0.4 ? 1.22 + r01(seed, k, 94) * 0.06 : -1;
  return { off, wake };
}

/** Доля 0..1, по которой решается, горит ли окно по вечерам вообще: меньше share — горит. */
export const litShare = (seed: number, k: number): number => r01(seed, k, 91);

/** Смешать цвета #rrggbb: k — доля b. */
export function mix(a: string, b: string, k: number): string {
  if (a[0] !== '#' || b[0] !== '#') return a;
  const [p, q] = [parseInt(a.slice(1), 16), parseInt(b.slice(1), 16)];
  const ch = (s: number) => Math.round(((p >> s) & 255) * (1 - k) + ((q >> s) & 255) * k);
  return `rgb(${ch(16)} ${ch(8)} ${ch(0)})`;
}

// ——— Стены ———

/**
 * Кладка — узором: плитка с рядами и разбросом тона рисуется один раз на цвет и материал и замощает любую стену (дом
 * строится в разы быстрее, чем по кирпичику). Подложка — сам цвет стены: сквозь швы крыша не просвечивает.
 */
const patterns = new Map<string, CanvasPattern>();

function pattern(ctx: Ctx, key: string, w: number, h: number, paint: (g: Ctx) => void): CanvasPattern {
  let p = patterns.get(key);
  if (p) return p;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  paint(c.getContext('2d')!);
  p = ctx.createPattern(c, 'repeat')!;
  patterns.set(key, p);
  return p;
}

/** Замостить X0..X1 × Y0..Y1 узором p: его угол — в (ox, oy), пиксель в пиксель. */
function pave(ctx: Ctx, p: CanvasPattern, X0: number, Y0: number, X1: number, Y1: number, ox: number, oy: number): void {
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.translate(ox, oy);
  ctx.fillStyle = p;
  ctx.fillRect(X0 - ox, Y0 - oy, X1 - X0, Y1 - Y0);
  ctx.restore();
}

const keyOf = (c: Hsl): string => `${c.h},${c.s},${c.l}`;
/** Плитка узора: кратна ложку и блоку по ширине, двум рядам — по высоте; сдвиг по дому — чтобы соседи не повторялись. */
const TILE_W = 120;
const TILE_H = 60;
const shift = (seed: number, step: number, n: number): number => -step * (hv(seed, 7, 31) % n);

/** Кирпич: ряды по 3 px (2 — кирпич, 1 — шов), ложок 5 px, перевязка со сдвигом; тон кирпича — разброс. */
function brick(ctx: Ctx, X0: number, Y0: number, X1: number, Y1: number, c: Hsl, seed: number): void {
  const B = FACADES.brick;
  const p = pattern(ctx, `brick ${keyOf(c)}`, TILE_W, TILE_H, (g) => {
    const tone = shades(c, 0, 0.8, B.jitter);
    g.fillStyle = col(c);
    g.fillRect(0, 0, TILE_W, TILE_H);
    g.fillStyle = B.mortar;
    g.fillRect(0, 0, TILE_W, TILE_H);
    for (let y = 0, row = 0; y < TILE_H; y += 3, row++) {
      for (let x = -(row & 1) * 3; x < TILE_W; x += 6) {
        g.fillStyle = tone[hv((x + TILE_W) % TILE_W, y, 17) % tone.length];
        g.fillRect(x, y, 5, 2);
      }
    }
  });
  pave(ctx, p, X0, Y0, X1, Y1, X0 + shift(seed, 6, 20), Y0);
}

/** Штукатурка: ровный тон, лёгкие пятна; руст — швы рядами камня. */
function stucco(ctx: Ctx, X0: number, Y0: number, X1: number, Y1: number, c: Hsl, seed: number, rustic: boolean): void {
  const S = FACADES.stucco;
  const p = pattern(ctx, `stucco ${keyOf(c)}`, TILE_W, TILE_H, (g) => {
    g.fillStyle = col(c);
    g.fillRect(0, 0, TILE_W, TILE_H);
    g.fillStyle = S.noise;
    for (let y = 0; y < TILE_H; y += 2) for (let x = y & 2; x < TILE_W - 2; x += 5) if ((hv(x, y, 23) & 7) === 0) g.fillRect(x, y, 2, 1);
  });
  pave(ctx, p, X0, Y0, X1, Y1, X0 + shift(seed, 5, 24), Y0);
  if (!rustic) return;
  // Швы камней: светлая грань под каждым рядом — блоки выпуклые.
  for (let y = Y0 + 4, k = 0; y < Y1 - 1; y += 5, k++) {
    ctx.fillStyle = S.rustic;
    ctx.fillRect(X0, y, X1 - X0, 1);
    for (let x = X0 + 6 + (k & 1) * 6; x < X1 - 2; x += 12) ctx.fillRect(x, y - 4, 1, 4);
    ctx.fillStyle = S.rusticLight;
    ctx.fillRect(X0, y + 1, X1 - X0, 1);
  }
}

/** Тёсаный камень: блоки 10×5 со швами, тон блока — разброс. */
function stone(ctx: Ctx, X0: number, Y0: number, X1: number, Y1: number, c: Hsl, seed: number): void {
  const p = pattern(ctx, `stone ${keyOf(c)}`, TILE_W, TILE_H, (g) => {
    const tone = shades(c, 0, 1, 2);
    g.fillStyle = col(c);
    g.fillRect(0, 0, TILE_W, TILE_H);
    g.fillStyle = FACADES.joint;
    g.fillRect(0, 0, TILE_W, TILE_H);
    for (let y = 0, row = 0; y < TILE_H; y += 5, row++) {
      for (let x = -(row & 1) * 5; x < TILE_W; x += 10) {
        g.fillStyle = tone[hv((x + TILE_W) % TILE_W, y, 29) % tone.length];
        g.fillRect(x, y, 9, 4);
      }
    }
  });
  pave(ctx, p, X0, Y0, X1, Y1, X0 + shift(seed, 10, 12), Y0);
}

/** Сталь Протектората: листы с тёмным стыком и светлой кромкой, заклёпки по углам. */
function steel(ctx: Ctx, X0: number, Y0: number, X1: number, Y1: number, c: Hsl, seed: number): void {
  const p = pattern(ctx, `steel ${keyOf(c)}`, TILE_W, TILE_H, (g) => {
    const B = FACADES.block;
    const tone = shades(c, 0, 1.4, 2);
    for (let y = 0, row = 0; y < TILE_H; y += 15, row++) {
      for (let x = -(row & 1) * 15; x < TILE_W; x += 30) {
        g.fillStyle = tone[hv((x + TILE_W) % TILE_W, y, 37) % tone.length];
        g.fillRect(x, y, 30, 15);
        g.fillStyle = B.seam;
        g.fillRect(x + 29, y, 1, 15);
        g.fillRect(x, y + 14, 30, 1);
        g.fillStyle = B.seamHi;
        g.fillRect(x, y, 29, 1);
        g.fillRect(x, y, 1, 14);
        g.fillStyle = B.rivet;
        for (const rx of [2, 26]) for (const ry of [2, 11]) g.fillRect(x + rx, y + ry, 1, 1);
      }
    }
  });
  pave(ctx, p, X0, Y0, X1, Y1, X0 + shift(seed, 15, 8), Y0);
}

/** Бетон: плиты опалубки со стыками, отверстиями от стяжек и подтёками. */
export function concrete(ctx: Ctx, X0: number, Y0: number, X1: number, Y1: number, c: Hsl, seed: number, w = 40, h = 20): void {
  const p = pattern(ctx, `concrete ${keyOf(c)} ${w}`, w * 3, h * 3, (g) => {
    const B = FACADES.block;
    const tone = shades(c, 0, 1, 2);
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 3; x++) {
        g.fillStyle = tone[hv(x, y, 41) % tone.length];
        g.fillRect(x * w, y * h, w, h);
        g.fillStyle = 'rgba(0,0,0,0.05)';
        for (let i = 0; i < (w * h) / 30; i++) g.fillRect(x * w + (hv(i, x + y * 3, 42) % w), y * h + (hv(i, x + y * 3, 43) % h), 1 + (i & 1), 1);
        g.fillStyle = B.seam;
        g.fillRect(x * w + w - 1, y * h, 1, h);
        g.fillRect(x * w, y * h + h - 1, w, 1);
        g.fillStyle = B.seamHi;
        g.fillRect(x * w, y * h, w - 1, 1);
        g.fillStyle = 'rgba(0,0,0,0.22)';
        for (const hx of [w * 0.25, w * 0.75]) g.fillRect(x * w + Math.round(hx), y * h + (h >> 1), 1, 1);
      }
    }
  });
  pave(ctx, p, X0, Y0, X1, Y1, X0 + shift(seed, w >> 1, 6), Y0);
}

function wall(ctx: Ctx, mat: WallMat | 'rustic', X0: number, Y0: number, X1: number, Y1: number, c: Hsl, seed: number): void {
  if (Y1 <= Y0 || X1 <= X0) return;
  if (mat === 'brick') brick(ctx, X0, Y0, X1, Y1, c, seed);
  else if (mat === 'stone') stone(ctx, X0, Y0, X1, Y1, c, seed);
  else if (mat === 'steel') steel(ctx, X0, Y0, X1, Y1, c, seed);
  else if (mat === 'concrete') concrete(ctx, X0, Y0, X1, Y1, c, seed);
  else stucco(ctx, X0, Y0, X1, Y1, c, seed, mat === 'rustic');
}

// ——— Окна ———

interface WinOpts {
  curtain: string | null;
  box: boolean;
  shutter: string | null;
  /** Ширина ставни. */
  leaf: number;
  /** 0 — целое, 1 — разбито, 2 — заколочено. */
  damage: 0 | 1 | 2;
  seed: number;
  key: number;
  storey: number;
  street: number;
  room?: RoomSpan;
}

/** Окно с откосом, рамой, стеклом, переплётом, подоконником и тем, что над ним (перемычка, арка, сандрик…). */
function window_(ctx: Ctx, k: FacadeKit, x: number, y: number, w: number, h: number, o: WinOpts, rec: FacadeRecord | null): void {
  const F = FACADES;
  const G = F.glass;
  const gx = x + 1;
  const gy = y + 1;
  const gw = w - 2;
  const gh = h - 2;
  // Наличник Мюнхена — крашеная рамка с «ушами» и полочкой сверху.
  if (k.head === 'surround') {
    ctx.fillStyle = k.trim;
    ctx.fillRect(x - 2, y - 2, w + 4, h + 3);
    ctx.fillRect(x - 3, y - 4, w + 6, 2);
    ctx.fillRect(x - 3, y - 1, 1, 3);
    ctx.fillRect(x + w + 2, y - 1, 1, 3);
    ctx.fillStyle = F.shade;
    ctx.fillRect(x - 3, y - 2, w + 6, 1);
  }
  // Ставни — по бокам, с ламелями и тёмной кромкой.
  if (o.shutter) {
    const sw = o.leaf;
    for (const sx of [x - sw - 1, x + w + 1]) {
      ctx.fillStyle = o.shutter;
      ctx.fillRect(sx, y, sw, h);
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      for (let yy = y + 2; yy < y + h - 1; yy += 2) ctx.fillRect(sx + 1, yy, sw - 2, 1);
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.fillRect(sx + sw - 1, y, 1, h);
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fillRect(sx, y, 1, h);
    }
  }
  // Откос: тень сверху и слева внутри проёма.
  ctx.fillStyle = F.shade;
  ctx.fillRect(x - 1, y - 1, w + 2, 2);
  ctx.fillRect(x - 1, y, 2, h);
  // Рама.
  ctx.fillStyle = k.trim;
  ctx.fillRect(x, y, w, h);
  if (o.damage === 2) {
    // Заколочено: доски крест-накрест поверх тёмного проёма.
    ctx.fillStyle = G.dark;
    ctx.fillRect(gx, gy, gw, gh);
    ctx.fillStyle = '#6e5233';
    const planks = Math.max(2, Math.round(h / 6));
    for (let i = 0; i < planks; i++) {
      const py = y + 1 + Math.round(((h - 4) * (i + 0.5)) / planks);
      ctx.fillRect(x - 1, py - 1, w + 2, 3);
    }
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    for (let i = 0; i < planks; i++) {
      const py = y + 1 + Math.round(((h - 4) * (i + 0.5)) / planks);
      ctx.fillRect(x - 1, py + 1, w + 2, 1);
      ctx.fillStyle = '#2a2018';
      ctx.fillRect(x, py, 1, 1);
      ctx.fillRect(x + w - 1, py, 1, 1);
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
    }
  } else if (o.damage === 1) {
    // Разбито: тёмный проём, осколки по краям.
    ctx.fillStyle = G.dark;
    ctx.fillRect(gx, gy, gw, gh);
    ctx.fillStyle = G.shine;
    ctx.fillRect(gx, gy, 2, Math.max(1, gh - 4));
    ctx.fillRect(gx + 2, gy, Math.max(1, gw - 5), 1);
    ctx.fillRect(gx + gw - 2, gy + gh - 3, 1, 3);
    ctx.fillRect(gx + gw - 4, gy + gh - 1, 3, 1);
    bars(ctx, k, gx, gy, gw, gh);
  } else {
    // Стекло: тёмное с отражением неба сверху и бликом наискось.
    // За стеклом первого этажа — комната: её стены и высокая мебель у окна.
    const room = o.room;
    ctx.fillStyle = room?.tone && !room.drawn ? mix(G.day, room.tone, V.tone) : G.day;
    ctx.fillRect(gx, gy, gw, gh);
    if (room && !room.drawn) for (const t of room.things ?? []) {
      const x0 = Math.max(gx, Math.round(t.x - t.w / 2));
      const x1 = Math.min(gx + gw, Math.round(t.x + t.w / 2));
      const y0 = Math.max(gy, o.street - t.h);
      if (x1 <= x0 || y0 >= gy + gh) continue;
      ctx.fillStyle = mix(t.color, G.day, V.dim);
      ctx.fillRect(x0, y0, x1 - x0, gy + gh - y0);
    }
    ctx.fillStyle = G.dayHi;
    ctx.fillRect(gx, gy, gw, Math.max(1, gh >> 3));
    ctx.fillStyle = G.shine;
    for (let i = 0; i < Math.min(gw, gh) - 2; i += 1) if (i % 4 < 2) ctx.fillRect(gx + gw - 2 - i, gy + 1 + i, 1, 1);
    if (room?.drawn && o.curtain) drape(ctx, mix(o.curtain, G.day, V.shade), gx, gy, gw, gh);
    else if (o.curtain) {
      ctx.fillStyle = room ? mix(o.curtain, G.day, V.shade) : o.curtain;
      ctx.fillRect(gx, gy, 2, gh);
      ctx.fillRect(gx + gw - 2, gy, 2, gh);
      ctx.fillRect(gx, gy, gw, 1);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(gx + 1, gy + 1, 1, gh - 1);
      ctx.fillRect(gx + gw - 1, gy + 1, 1, gh - 1);
    }
    bars(ctx, k, gx, gy, gw, gh);
    rec?.windows.push({ x: gx, y: gy, w: gw, h: gh, seed: o.seed, key: o.key, share: 0.55, curtain: o.curtain, bars: k.bars, trim: k.trim, storey: o.storey, room: o.room, street: o.street });
  }
  // Подоконник и тень под ним.
  ctx.fillStyle = k.trim;
  ctx.fillRect(x - 2, y + h, w + 4, 2);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(x - 1, y + h + 2, w + 2, 1);
  // Над окном.
  switch (k.head) {
    case 'lintel':
      ctx.fillStyle = k.trim;
      ctx.fillRect(x - 2, y - 3, w + 4, 2);
      ctx.fillStyle = 'rgba(0,0,0,0.2)';
      ctx.fillRect(x - 2, y - 1, w + 4, 1);
      break;
    case 'arch':
      // Лучковая арка из кирпича на ребро: тёмные клинья с поднятой серединой.
      ctx.fillStyle = 'rgba(0,0,0,0.32)';
      ctx.fillRect(x - 1, y - 2, w + 2, 1);
      ctx.fillRect(x, y - 3, w, 1);
      ctx.fillRect(x + 2, y - 4, w - 4, 1);
      ctx.fillStyle = 'rgba(255,230,200,0.12)';
      for (let i = x; i < x + w; i += 2) ctx.fillRect(i, y - 3, 1, 1);
      break;
    case 'keystone':
      ctx.fillStyle = k.trim;
      ctx.fillRect(x - 2, y - 3, w + 4, 2);
      ctx.fillRect(x + (w >> 1) - 1, y - 5, 3, 4);
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(x + (w >> 1) + 1, y - 5, 1, 4);
      ctx.fillRect(x - 2, y - 1, w + 4, 1);
      break;
    case 'pediment':
      ctx.fillStyle = k.trim;
      ctx.fillRect(x - 3, y - 3, w + 6, 2);
      for (let i = 1; i <= 3; i++) ctx.fillRect(x - 3 + i * 2, y - 3 - i, w + 6 - i * 4, 1);
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(x - 3, y - 1, w + 6, 1);
      break;
    case 'slit':
      ctx.fillStyle = k.trim;
      ctx.fillRect(x - 1, y - 2, w + 2, 1);
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.fillRect(x - 1, y - 1, w + 2, 1);
      break;
    case 'surround':
      break;
  }
  // Ящик с цветами.
  if (o.box) {
    ctx.fillStyle = '#6e4428';
    ctx.fillRect(x - 1, y + h + 2, w + 2, 3);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.fillRect(x - 1, y + h + 4, w + 2, 1);
    ctx.fillStyle = F.leaf;
    ctx.fillRect(x - 1, y + h, w + 2, 2);
    for (let i = 0; i < w; i += 2) {
      ctx.fillStyle = F.flowers[(hv(x, i, k.seed) >>> 3) % F.flowers.length];
      ctx.fillRect(x + i, y + h - 1 - ((hv(x, i, k.seed + 1) >>> 5) & 1), 1, 1);
    }
  }
}

/** Окно у края крыши: стена к северу, востоку и западу в ¾ не видна, а окно в ней есть. */
export function edgeWindow(ctx: Ctx, k: FacadeKit, o: Opening, ts: number, rec: FacadeRecord | null): void {
  const E = FACADES.edgeWindow;
  const G = FACADES.glass;
  const w = o.u1 - o.u0;
  /** u — вдоль стены, t — внутрь от края дома. */
  const R = (u: number, t: number, du: number, dt: number): [number, number, number, number] =>
    o.out === 0 ? [o.u0 + u, o.y * ts + t, du, dt] : o.out === 1 ? [(o.x + 1) * ts - t - dt, o.u0 + u, dt, du] : [o.x * ts + t, o.u0 + u, dt, du];
  const fill = (c: string, u: number, t: number, du: number, dt: number) => { ctx.fillStyle = c; ctx.fillRect(...R(u, t, du, dt)); };
  fill('rgba(0,0,0,0.35)', -1, E.h, w + 2, 1);
  fill(k.trim, -1, -E.sill, w + 2, E.h + E.sill);
  if (o.look === 'boarded' || o.look === 'closed') { fill('#6e5233', 0, 0, w, E.h - 1); return; }
  const drawn = o.look === 'drawn' ? o.curtain ?? G.dayHi : null;
  fill(o.look === 'broken' ? G.dark : drawn ? mix(drawn, G.day, V.shade) : G.day, 0, 0, w, E.h - 1);
  if (!drawn) fill(G.shine, 1, 0, 2, 1);
  fill(k.trim, w / 2 - 0.5, 0, 1, E.h - 1);
  const [x, y, gw, gh] = R(0, 0, w, E.h - 1);
  if (o.look !== 'broken') rec?.edges.push({ x, y, w: gw, h: gh, night: o.night, drawn });
}

/** Задёрнутые шторы во всё стекло: складки и щель посередине. */
function drape(ctx: Ctx, color: string, x: number, y: number, w: number, h: number): void {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  for (let u = 2; u < w; u += 3) ctx.fillRect(x + u, y, 1, h);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(x + (w >> 1), y, 1, h);
}

/** Человек в комнате за окном w, если его видно в стекло: x — где стоит вдоль фасада, depth — как далеко от стены, px мира; lit — окно горит. */
export function drawInWindow(ctx: Ctx, w: LitWindow, x: number, depth: number, cloth: string, lit: boolean): void {
  const near = 1 / (1 + depth / V.far);
  const cx = Math.round(w.x + w.w / 2 + (x - w.x - w.w / 2) * near);
  const half = Math.max(2, Math.round((V.body * near) / 2));
  const x0 = Math.max(w.x, cx - half);
  const x1 = Math.min(w.x + w.w, cx + half);
  // Подоконник закрывает его по пояс; дальние — ниже: смотрим чуть сверху.
  const top = Math.max(w.y + 1, Math.round(w.street - V.sill - (V.tall - V.sill) * near));
  const bottom = w.y + w.h;
  if (x1 <= x0 || top + 3 >= bottom) return;
  const G = FACADES.glass;
  const head = Math.max(2, Math.round(4 * near));
  ctx.fillStyle = lit ? V.night : mix(cloth, G.day, V.dim);
  ctx.fillRect(x0, top + head, x1 - x0, bottom - top - head);
  ctx.fillStyle = lit ? V.night : mix(V.skin, G.day, V.dim);
  const h0 = Math.max(w.x, cx - (head >> 1));
  const h1 = Math.min(w.x + w.w, cx - (head >> 1) + head);
  if (h1 > h0) ctx.fillRect(h0, top, h1 - h0, head);
  if (w.bars !== 'shop') bars(ctx, { trim: lit ? NIGHT_BARS : w.trim, bars: w.bars }, w.x, w.y, w.w, w.h);
}

/**
 * Переплёт: подъёмное окно (Лондон, Амстердам) — две рамы по шесть стёкол, стык рам толще; створки (Мюнхен, казённые)
 * — крест с фрамугой; у слухового окна — простой крест.
 */
function bars(ctx: Ctx, k: FacadeKit | { trim: string; bars: LitWindow['bars'] }, gx: number, gy: number, gw: number, gh: number): void {
  ctx.fillStyle = k.trim;
  if (k.bars === 'sash') {
    const mid = gy + (gh >> 1);
    ctx.fillRect(gx, mid - 1, gw, 2);
    if (gw >= 7) for (const t of [1 / 3, 2 / 3]) ctx.fillRect(gx + Math.round(gw * t) - (t > 0.5 ? 1 : 0), gy, 1, gh);
    else ctx.fillRect(gx + (gw >> 1), gy, 1, gh);
    if (gh >= 12) {
      ctx.fillRect(gx, gy + Math.round(gh * 0.25), gw, 1);
      ctx.fillRect(gx, gy + Math.round(gh * 0.75), gw, 1);
    }
  } else if (k.bars === 'casement') {
    ctx.fillRect(gx + (gw >> 1), gy, 1, gh);
    ctx.fillRect(gx, gy + Math.max(2, Math.round(gh * 0.3)), gw, 1);
  } else if (k.bars === 'slit') {
    for (let x = gx + 4; x < gx + gw - 2; x += 5) ctx.fillRect(x, gy, 1, gh);
  } else if (k.bars === 'cross') {
    ctx.fillRect(gx + (gw >> 1), gy, 1, gh);
    ctx.fillRect(gx, gy + (gh >> 1), gw, 1);
  }
}

/** Каким окно w фасада s видно с улицы — таким же рисуется и внутри (world/facadeWindows.ts). */
export function windowLook(k: FacadeKit, s: FacadeSpec, w: WindowSlot): { look: WindowLook; curtain: string | null } {
  const o = winOpts(k, k.seed + s.X0 * 13, w, s.bottom, s.rooms);
  return { look: o.damage === 2 ? 'boarded' : o.damage === 1 ? 'broken' : o.room?.drawn ? 'drawn' : o.curtain ? 'curtains' : 'plain', curtain: o.curtain };
}

function winOpts(k: FacadeKit, seed: number, s: WindowSlot, street: number, rooms: FacadeSpec['rooms']): WinOpts {
  const key = s.index * 11 + s.storey * 101;
  const F = FACADES;
  const dmg = r01(seed, key, 61);
  const damage: 0 | 1 | 2 = dmg < k.broken * 0.45 ? 2 : dmg < k.broken ? 1 : 0;
  // Первый этаж — чья-то комната: в её окне её шторы и её свет.
  const room = s.storey === 0 && rooms ? roomOf(rooms, s.x + s.w / 2, s.w) : undefined;
  return {
    curtain: room ? room.curtain ?? null : r01(seed, key, 62) < k.curtains ? pick(F.curtains, seed, key, 63) : null,
    room,
    box: s.box && s.storey > 0 && damage === 0 && r01(seed, key, 64) < k.boxes,
    shutter: s.shutter && k.shutters && (k.family !== 'slum' || r01(seed, key, 65) < 0.5) ? k.shutters : null,
    leaf: s.shutter,
    damage,
    seed,
    key,
    storey: s.storey,
    street,
  };
}

// ——— Двери, витрины ———

/** Дверь в проёме: портал (пилястры, портик или просто рама), створки с филёнками, фрамуга, ступени, фонарь. */
function door(ctx: Ctx, k: FacadeKit, s: DoorSlot, bottom: number, rec: FacadeRecord | null): void {
  const F = FACADES;
  const { d, porch, px0, px1, top, lx0, lx1, leafTop, fan, glass } = s;
  const pw = px1 - px0;
  // Ниша портала.
  ctx.fillStyle = F.shade;
  ctx.fillRect(px0, top, pw, bottom - top);
  if (porch === 'portico') {
    // Колонны с базой и капителью, антаблемент, фронтон над дверью.
    ctx.fillStyle = k.trim;
    ctx.fillRect(px0, top - 2, 4, bottom - top + 2);
    ctx.fillRect(px1 - 4, top - 2, 4, bottom - top + 2);
    ctx.fillRect(px0 - 2, top - 4, pw + 4, 3);
    // Фронтон пологий: выше он упёрся бы в подоконник второго этажа.
    for (let i = 1; i <= 2; i++) ctx.fillRect(px0 - 2 + i * 5, top - 4 - i, pw + 4 - i * 10, 1);
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(px0 + 3, top, 1, bottom - top);
    ctx.fillRect(px1 - 1, top, 1, bottom - top);
    ctx.fillRect(px0 - 2, top - 1, pw + 4, 1);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(px0, top + 1, 1, bottom - top - 1);
    ctx.fillRect(px1 - 4, top + 1, 1, bottom - top - 1);
  } else if (porch === 'pilasters') {
    ctx.fillStyle = k.trim;
    ctx.fillRect(px0, top, 3, bottom - top);
    ctx.fillRect(px1 - 3, top, 3, bottom - top);
    ctx.fillRect(px0 - 1, top - 3, pw + 2, 3);
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.fillRect(px0 - 1, top - 1, pw + 2, 1);
    ctx.fillRect(px0 + 2, top, 1, bottom - top);
    ctx.fillRect(px1 - 1, top, 1, bottom - top);
  } else {
    ctx.fillStyle = k.trim;
    ctx.fillRect(px0 + 1, top, 2, bottom - top);
    ctx.fillRect(px1 - 3, top, 2, bottom - top);
    ctx.fillRect(px0 + 1, top, pw - 2, 2);
  }
  // Фрамуга — полукругом лучами.
  if (fan) {
    ctx.fillStyle = F.glass.day;
    ctx.fillRect(lx0, top + 2, lx1 - lx0, fan);
    ctx.fillStyle = F.glass.dayHi;
    ctx.fillRect(lx0, top + 2, lx1 - lx0, 1);
    ctx.fillStyle = k.trim;
    const cx = (lx0 + lx1) >> 1;
    ctx.fillRect(cx, top + 2, 1, fan);
    ctx.fillRect(lx0 + 3, top + 4, 1, fan - 2);
    ctx.fillRect(lx1 - 4, top + 4, 1, fan - 2);
    ctx.fillRect(lx0, top + 1 + fan, lx1 - lx0, 1);
    ctx.fillStyle = F.shade;
    ctx.fillRect(lx0, top + 2, 2, 2);
    ctx.fillRect(lx1 - 2, top + 2, 2, 2);
    rec?.windows.push({ x: lx0, y: top + 2, w: lx1 - lx0, h: fan - 1, seed: k.seed, key: 7000 + d.x0, share: 0.45, curtain: null, bars: 'cross', trim: k.trim, storey: 0, street: bottom });
  }
  drawLeaves(ctx, lx0, lx1, leafTop, bottom, k.door, glass, glass ? F.shop.frame : k.door);
  if (k.family === 'block') {
    // Ворота Протектората: жёлто-чёрная полоса над створками.
    const [a, b] = F.block.hazard;
    for (let x = px0; x < px1; x++) {
      ctx.fillStyle = ((x - px0) >> 2) & 1 ? b : a;
      ctx.fillRect(x, top - 1, 1, 3);
    }
  }
  // Ступени на мостовую: ближняя уже и светлее, дальняя шире.
  const [near, far, line] = F.entry.steps[k.family];
  ctx.fillStyle = far;
  ctx.fillRect(px0 - 3, bottom + 3, pw + 6, 3);
  ctx.fillStyle = near;
  ctx.fillRect(px0 - 1, bottom, pw + 2, 3);
  ctx.fillStyle = line;
  ctx.fillRect(px0 - 1, bottom + 2, pw + 2, 1);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(px0 - 3, bottom + 6, pw + 6, 1);
  rec?.doors.push({ x0: d.x0, x1: d.x1, lx0, lx1, top: leafTop, bottom, glass, color: k.door });
  // Фонарь — в своём простенке, некуда — над дверью (решает раскладка).
  if (s.lamp) {
    lantern(ctx, s.lamp.x, s.lamp.y, s.lamp.over);
    rec?.lamps.push({ x: s.lamp.x + (s.lamp.over ? 0 : 1), y: s.lamp.y + (s.lamp.over ? 1 : 3), street: bottom });
  }
}

/** Створки двери: филёнки, ручки, у лавки — стекло в переплёте. */
function drawLeaves(ctx: Ctx, lx0: number, lx1: number, leafTop: number, bottom: number, color: string, glass: boolean, frame: string): void {
  const F = FACADES;
  const lw = lx1 - lx0;
  const lh = bottom - leafTop;
  ctx.fillStyle = glass ? frame : color;
  ctx.fillRect(lx0, leafTop, lw, lh);
  const mid = (lx0 + lx1) >> 1;
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.fillRect(mid, leafTop, 1, lh);
  for (const [a, b] of [[lx0 + 2, mid - 1], [mid + 2, lx1 - 2]] as const) {
    if (b - a < 2) continue;
    if (glass) {
      ctx.fillStyle = F.glass.day;
      ctx.fillRect(a, leafTop + 2, b - a, Math.round(lh * 0.62));
      ctx.fillStyle = F.glass.dayHi;
      ctx.fillRect(a, leafTop + 2, b - a, 1);
      ctx.fillStyle = 'rgba(255,255,255,0.1)';
      ctx.fillRect(a, bottom - 6, b - a, 3);
    } else {
      // Две филёнки: верхняя выше, тень сверху и слева, свет снизу и справа.
      const ph = Math.round((lh - 6) * 0.58);
      for (const [py, h] of [[leafTop + 2, ph], [leafTop + 4 + ph, lh - ph - 6]] as const) {
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        ctx.fillRect(a, py, b - a, 1);
        ctx.fillRect(a, py, 1, h);
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fillRect(a, py + h - 1, b - a, 1);
        ctx.fillRect(b - 1, py, 1, h);
      }
    }
  }
  ctx.fillStyle = '#d8b35a';
  ctx.fillRect(mid - 2, leafTop + (lh >> 1), 1, 2);
  ctx.fillRect(mid + 2, leafTop + (lh >> 1), 1, 2);
}

/** Ширина створки, распахнутой на open 0..1 (вид с улицы). */
export function leafWidth(d: FacadeDoor, open: number): number {
  return Math.max(DOOR_LOOK.facade.thin, Math.round(((d.lx1 - d.lx0) / 2) * Math.cos((open * Math.PI) / 2)));
}
/** Створка, уходящая внутрь: dir 1 — петли слева, −1 — справа; дальний край ниже сверху и выше снизу. */
function swingLeaf(ctx: Ctx, d: FacadeDoor, dir: number, open: number): void {
  const L = DOOR_LOOK.facade;
  const w = leafWidth(d, open);
  const x0 = dir > 0 ? d.lx0 : d.lx1 - 1;
  const base = d.glass ? FACADES.shop.frame : d.color;
  const h = d.bottom - d.top;
  // Филёнки или стекло — от 2-го пикселя створки до предпоследнего.
  const in0 = Math.max(1, Math.round(w * 0.2));
  const in1 = w - 1 - in0;
  for (let i = 0; i < w; i++) {
    const t = w > 1 ? i / (w - 1) : 0;
    const top = d.top + Math.round(L.top * t * open);
    const bottom = d.bottom - Math.round(L.bottom * t * open);
    const x = x0 + dir * i;
    ctx.fillStyle = base;
    ctx.fillRect(x, top, 1, bottom - top);
    if (i >= in0 && i <= in1) {
      if (d.glass) {
        ctx.fillStyle = FACADES.glass.day;
        ctx.fillRect(x, top + 2, 1, Math.round((bottom - top) * 0.62));
      } else {
        const ph = Math.round((h - 6) * 0.58);
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        ctx.fillRect(x, top + 2, 1, 1);
        ctx.fillRect(x, top + 4 + ph, 1, 1);
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fillRect(x, top + 1 + ph, 1, 1);
        ctx.fillRect(x, bottom - 3, 1, 1);
      }
    }
  }
  ctx.fillStyle = `rgba(0,0,0,${(L.shade * open).toFixed(2)})`;
  ctx.fillRect(dir > 0 ? d.lx0 : d.lx1 - w, d.top, w, h);
  // Кромка и ручка на свободном краю.
  ctx.fillStyle = 'rgba(255,255,255,0.2)';
  ctx.fillRect(x0 + dir * (w - 1), d.top + Math.round(L.top * open), 1, h - Math.round((L.top + L.bottom) * open));
  if (w < 4) return;
  ctx.fillStyle = '#d8b35a';
  ctx.fillRect(x0 + dir * (w - 2), d.top + (h >> 1), 1, 2);
}

/** Дальняя стена прихожей в проёме двери: меньше проёма — видна глубина. */
const hall = (d: FacadeDoor): { x: number; y: number; w: number; h: number } => ({ x: d.lx0 + 5, y: d.top + 3, w: d.lx1 - d.lx0 - 10, h: d.bottom - d.top - 11 });

/** Вечером из открытой двери — тёплый отсвет (сложением, поверх темноты): a — сила 0..1. */
export function drawDoorGlow(ctx: Ctx, d: FacadeDoor, open: number, a: number): void {
  const S = DOOR_LOOK.spill;
  const w = leafWidth(d, open);
  const x0 = d.lx0 + w;
  const x1 = d.lx1 - w;
  if (x1 - x0 < 1) return;
  const mid = (d.lx0 + d.lx1) >> 1;
  const fill = (k: number, x: number, y: number, w0: number, h: number): void => {
    ctx.fillStyle = `rgba(${S.glow},${(S.alpha * a * k).toFixed(3)})`;
    const l = Math.max(x0, x);
    const r = Math.min(x1, x + w0);
    if (r > l) ctx.fillRect(l, y, r - l, h);
  };
  // Прихожая: боковые стены и пол тусклее, дальняя стена светлее, под потолком лампа, на полу — отсвет.
  const { x: bx, y: by, w: bw, h: bh } = hall(d);
  ctx.globalCompositeOperation = 'lighter';
  fill(S.side, x0, d.top + 1, x1 - x0, d.bottom - d.top - 1);
  fill(S.back, bx, by, bw, bh);
  fill(S.floor, bx - 1, by + bh + 1, bw + 2, 2);
  fill(S.lamp, mid - 3, by, 6, 4);
  fill(S.lamp, mid - 1, by + 1, 2, 2);
  // Полоса света от порога по мостовой: шире и слабее с каждым шагом.
  const M = S.mat;
  for (let i = 0; i < M.steps; i++) {
    ctx.fillStyle = `rgba(${S.glow},${(S.alpha * a * M.k * (1 - i / M.steps)).toFixed(3)})`;
    ctx.fillRect(x0 - i * M.widen, d.bottom + M.from + i * M.step, x1 - x0 + i * M.widen * 2, M.step);
  }
  ctx.globalCompositeOperation = 'source-over';
}

/**
 * Дверь фасада в игре — поверх кэша дома: открыта (тёмный проём, створки внутрь) или выбита (щепки, перекошенная
 * створка). Закрытая (и запертая) — как в кэше. open — насколько распахнута (world/DoorSwing.ts).
 */
export function drawDoorState(ctx: Ctx, d: FacadeDoor, state: 'open' | 'broken', open = 1): void {
  const lw = d.lx1 - d.lx0;
  const lh = d.bottom - d.top;
  ctx.fillStyle = '#0b0b0c';
  ctx.fillRect(d.lx0, d.top, lw, lh);
  ctx.fillStyle = 'rgba(255,214,150,0.07)';
  ctx.fillRect(d.lx0 + 2, d.bottom - 4, lw - 4, 4);
  if (state === 'open') {
    const b = hall(d);
    ctx.fillStyle = 'rgba(255,220,180,0.06)';
    ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.fillStyle = 'rgba(255,220,180,0.05)';
    ctx.fillRect(b.x - 2, b.y + b.h, b.w + 4, 1);
    // Створки уходят внутрь на петлях у косяков: чем шире распахнуты, тем уже и темнее.
    swingLeaf(ctx, d, 1, open);
    swingLeaf(ctx, d, -1, open);
    return;
  }
  // Выбита: одна створка висит наискось, щепки на пороге.
  ctx.fillStyle = d.color;
  const half = lw >> 1;
  for (let i = 0; i < lh; i++) ctx.fillRect(d.lx0 + Math.round((i * 3) / lh), d.top + i, half - 1, 1);
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(d.lx0 + half - 2, d.top + 2, 1, lh - 4);
  ctx.fillStyle = '#8a6a44';
  for (let i = 0; i < 5; i++) ctx.fillRect(d.lx0 + 1 + ((i * 7) % Math.max(1, lw - 3)), d.bottom - 1 - (i & 1), 2, 1);
  ctx.fillRect(d.lx1 - 2, d.top + 3, 1, 4);
  ctx.fillRect(d.lx1 - 3, d.top + 9, 1, 3);
}

/** Настенный фонарь: кронштейн, колпак, стекло в оправе; over — плафон над дверью (свет ночью — drawLit). */
function lantern(ctx: Ctx, x: number, y: number, over: boolean): void {
  const L = FACADES.lantern;
  ctx.fillStyle = L.body;
  if (over) {
    ctx.fillRect(x - 2, y - 1, 5, 1);
    ctx.fillStyle = L.dim;
    ctx.fillRect(x - 1, y, 3, 2);
    return;
  }
  ctx.fillRect(x + 1, y - 1, 1, 1);
  ctx.fillRect(x - 1, y, 5, 1);
  ctx.fillRect(x, y + 1, 3, 4);
  ctx.fillRect(x + 1, y + 5, 1, 1);
  ctx.fillStyle = L.dim;
  ctx.fillRect(x + 1, y + 1, 1, 3);
}

/** Витрина лавки: доска фриза с вывеской, витрины в переплёте с товаром на полках, маркиза, цоколь; дверь — стеклянная. */
function shopfront(ctx: Ctx, k: FacadeKit, s: FacadeSpec, l: ShopSlot, rec: FacadeRecord | null): void {
  const S = FACADES.shop;
  const SF = FACADES.shopfront;
  const { X0, X1, bottom } = s;
  const f = l.fascia;
  const color = pick(S.fascia, k.seed, 3, 7);
  const gb = bottom - SF.riser;
  // Деревянная рама витрины во всю ширину, пилястры по краям.
  ctx.fillStyle = S.frame;
  ctx.fillRect(X0, f.y, X1 - X0, bottom - f.y);
  ctx.fillStyle = color;
  ctx.fillRect(X0, f.y + f.h, 2, bottom - f.y - f.h);
  ctx.fillRect(X1 - 2, f.y + f.h, 2, bottom - f.y - f.h);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(X0, f.y + f.h, 1, bottom - f.y - f.h);
  // Доска фриза с золотой кромкой.
  ctx.fillStyle = color;
  ctx.fillRect(f.x, f.y, f.w, f.h);
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(f.x, f.y, f.w, 1);
  ctx.fillStyle = 'rgba(216,184,96,0.45)';
  ctx.fillRect(f.x, f.y + f.h - 1, f.w, 1);
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.fillRect(f.x, f.y + f.h, f.w, 1);
  // Витрины и цоколь под ними.
  const trade = s.trade ?? null;
  for (const p of l.panes) {
    shopPane(ctx, p.x, p.y, p.w, p.h, trade, k.seed + p.x, false);
    ctx.fillStyle = S.riser;
    ctx.fillRect(p.x, gb, p.w, SF.riser);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(p.x, gb, p.w, 1);
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    const n = Math.max(1, Math.round(p.w / 12));
    for (let i = 0; i < n; i++) {
      const a = Math.round(p.x + (p.w * i) / n) + 1;
      const b = Math.round(p.x + (p.w * (i + 1)) / n) - 1;
      ctx.fillRect(a, gb + 2, b - a, 1);
      ctx.fillRect(a, gb + 2, 1, SF.riser - 3);
    }
    if (s.awning) awning(ctx, p.x - 1, l.panes[0].y - 1, p.w + 2, SF.awning, s.awning);
    // Ночью горит то, что видно под маркизой; рубильник в лавке один — все её витрины гаснут разом.
    const y = s.awning ? l.glassTop + 1 : p.y;
    rec?.windows.push({ x: p.x, y, w: p.w, h: p.y + p.h - y, seed: k.seed, key: 999, share: 0.9, curtain: null, bars: 'shop', trim: S.frame, storey: 0, street: bottom, trade });
  }
}

/** Вывеска лавки: доска выше фриза, крупные буквы, над ней — два фонарика. Висит и поверх решётки балкона. */
function shopSign(ctx: Ctx, k: FacadeKit, l: ShopSlot, bottom: number, rec: FacadeRecord | null): void {
  const S = FACADES.shop;
  const color = pick(S.fascia, k.seed, 3, 7);
  const b = l.board;
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(b.x + 1, b.y + 1, b.w, b.h);
  ctx.fillStyle = l.unit > 1 ? S.board : color;
  ctx.fillRect(b.x, b.y, b.w, b.h);
  if (l.unit > 1) {
    ctx.fillStyle = S.letters;
    ctx.fillRect(b.x, b.y, b.w, 1);
    ctx.fillRect(b.x, b.y + b.h - 1, b.w, 1);
    ctx.fillRect(b.x, b.y, 1, b.h);
    ctx.fillRect(b.x + b.w - 1, b.y, 1, b.h);
  }
  drawPixelText(ctx, l.text, b.x + b.w / 2, b.y + b.h / 2, l.unit, S.letters, l.unit > 1 ? 'rgba(0,0,0,0.6)' : null);
  rec?.signs.push({ text: l.text, x: b.x + b.w / 2, y: b.y + b.h / 2, unit: l.unit });
  for (const x of b.w > 24 ? [b.x + 5, b.x + b.w - 7] : [b.x + (b.w >> 1) - 1]) {
    ctx.fillStyle = S.lamp;
    ctx.fillRect(x, b.y - 3, 1, 3);
    ctx.fillRect(x - 1, b.y - 3, 4, 1);
    ctx.fillRect(x + 1, b.y - 2, 3, 1);
    rec?.lamps.push({ x: x + 2, y: b.y + 1, street: bottom });
  }
}

/** Доска с названием казённого здания: тёмная эмаль, светлый кант и буквы, лампа над ней. */
function plateBoard(ctx: Ctx, p: PlateSlot, bottom: number, rec: FacadeRecord | null): void {
  const P = FACADES.plates;
  ctx.fillStyle = 'rgba(0,0,0,0.38)';
  ctx.fillRect(p.x + 1, p.y + 2, p.w, p.h);
  ctx.fillStyle = P.edge;
  ctx.fillRect(p.x, p.y, p.w, p.h);
  ctx.fillStyle = P.board;
  ctx.fillRect(p.x + 1, p.y + 1, p.w - 2, p.h - 2);
  drawPixelText(ctx, p.text, p.x + p.w / 2, p.y + p.h / 2, p.unit, P.text, null);
  rec?.signs.push({ text: p.text, x: p.x + p.w / 2, y: p.y + p.h / 2, unit: p.unit });
  for (const x of [p.x + 5, p.x + p.w - 7]) {
    ctx.fillStyle = FACADES.shop.lamp;
    ctx.fillRect(x, p.y - 3, 1, 3);
    ctx.fillRect(x - 1, p.y - 3, 4, 1);
    rec?.lamps.push({ x: x + 2, y: p.y - 1, street: bottom });
  }
}

/** Маркиза над витриной: полосы, складки, фестоны по краю, тень на стекле. */
export function awning(ctx: Ctx, x: number, y: number, w: number, h: number, colors: readonly [string, string]): void {
  const A = FACADES.awning;
  const step = FACADES.shopfront.stripe;
  const n = Math.max(2, Math.round(w / step));
  ctx.fillStyle = A.shadow;
  ctx.fillRect(x + 1, y + h, w - 2, 3);
  for (let i = 0; i < n; i++) {
    const a = Math.round(x + (w * i) / n);
    const b = Math.round(x + (w * (i + 1)) / n);
    ctx.fillStyle = colors[i & 1];
    ctx.fillRect(a, y, b - a, h);
    // Фестон: полукруг в два пикселя под каждой полосой.
    if (b - a > 2) ctx.fillRect(a + (i ? 1 : 0), y + h, b - a - (i ? 1 : 0) - (i < n - 1 ? 1 : 0), 1);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.fillRect(x, y, w, 1);
  ctx.fillStyle = A.fold;
  ctx.fillRect(x, y + h - 2, w, 2);
}

/** Витрина x..x+w: темнота лавки (ночью — тёплый свет), товар на двух полках, переплёт, блик. */
function shopPane(ctx: Ctx, x: number, y: number, w: number, h: number, trade: string | null, seed: number, lit: boolean): void {
  const S = FACADES.shop;
  const G = FACADES.glass;
  const SF = FACADES.shopfront;
  const def = S.trades[trade ?? ''] ?? { shape: 'box', colors: S.goods };
  ctx.fillStyle = lit ? G.night : S.back;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = lit ? G.nightHi : G.day;
  ctx.fillRect(x, y, w, lit ? Math.max(2, h >> 2) : Math.max(2, h >> 1));
  const bottom = y + h;
  // Ателье — манекены во весь рост, остальные — две полки с товаром.
  const shelves = def.shape === 'cloth' ? [bottom - 1] : [bottom - 1, bottom - 1 - SF.shelf];
  const step = def.shape === 'cloth' ? SF.goods * 2 + 1 : SF.goods;
  const n = Math.max(1, Math.floor((w - 2) / step));
  const pad = (w - n * step) / 2;
  shelves.forEach((base, row) => {
    if (base - 5 < y) return;
    ctx.fillStyle = lit ? S.litGoods : S.shelf;
    ctx.fillRect(x, base, w, 1);
    for (let i = 0; i < n; i++) {
      const v = hv(i, seed, 41 + row);
      if (v % 7 === 0) continue;
      ctx.fillStyle = lit ? S.litGoods : def.colors[(v >>> 4) % def.colors.length];
      good(ctx, def.shape, Math.round(x + pad + i * step), base, v >>> 9, lit);
    }
  });
  // Переплёт — равными стёклами, у рамы — тень.
  const m = Math.max(1, Math.round(w / SF.mullion));
  ctx.fillStyle = lit ? S.litFrame : S.frame;
  for (let i = 1; i < m; i++) ctx.fillRect(Math.round(x + (w * i) / m), y, 1, h);
  if (lit) return;
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(x, y, w, 1);
  ctx.fillRect(x, y, 1, h);
  ctx.fillStyle = G.shine;
  for (let i = 0; i < m; i += 2) {
    const gx = Math.round(x + (w * (i + 1)) / m) - 3;
    for (let j = 0; j < 5; j++) if (gx - j > x + 1 && y + h - 12 + j > y) ctx.fillRect(gx - j, y + h - 12 + j, 1, 1);
  }
}

/** Товар на полке: низ — base, место — 5 px (у манекена — 11). */
function good(ctx: Ctx, shape: string, x: number, base: number, v: number, lit: boolean): void {
  const fill = ctx.fillStyle;
  switch (shape) {
    case 'bottle':
      ctx.fillRect(x + 1, base - 3, 2, 3);
      ctx.fillRect(x + 1 + (v & 1), base - 5, 1, 2);
      break;
    case 'loaf':
      ctx.fillRect(x, base - 2, 4, 2);
      ctx.fillRect(x + 1, base - 3, 2, 1);
      break;
    case 'cake':
      if (v & 1) {
        ctx.fillRect(x, base - 2, 4, 2);
        ctx.fillRect(x + 1, base - 4, 2, 2);
      } else {
        ctx.fillRect(x + 1, base - 3, 2, 2);
        ctx.fillRect(x, base - 1, 4, 1);
      }
      break;
    case 'cloth':
      // Манекен: плечи, платье или пальто, стойка.
      ctx.fillRect(x + 2, base - 11, 6, 3);
      ctx.fillRect(x + 3, base - 8, 4, 3);
      ctx.fillRect(x + 2, base - 5, 6, v & 1 ? 4 : 2);
      ctx.fillStyle = lit ? fill : '#c9b79a';
      ctx.fillRect(x + 4, base - 13, 2, 2);
      ctx.fillRect(x + 4, base - (v & 1 ? 1 : 3), 1, v & 1 ? 1 : 3);
      ctx.fillStyle = fill;
      break;
    case 'tool':
      if (v & 1) {
        ctx.fillRect(x + 1, base - 5, 1, 5);
        ctx.fillRect(x, base - 5, 3, 2);
      } else ctx.fillRect(x, base - 3, 4, 3);
      break;
    default:
      ctx.fillRect(x, base - 3 - (v & 1), 4, 3 + (v & 1));
      if (!lit) {
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.fillRect(x, base - 3 - (v & 1), 4, 1);
        ctx.fillStyle = fill;
      }
  }
}

// ——— Верх фасада ———

/** Карниз 6 px: полка, выкружка, сухарики, тень под ним. */
function cornice(ctx: Ctx, k: FacadeKit, X0: number, X1: number, y: number): void {
  ctx.fillStyle = k.trim;
  ctx.fillRect(X0 - 1, y, X1 - X0 + 2, 2);
  if (k.family === 'block') {
    // Стальной отлив без сухариков.
    ctx.fillStyle = FACADES.shade;
    ctx.fillRect(X0, y + 2, X1 - X0, 2);
    return;
  }
  ctx.fillStyle = 'rgba(0,0,0,0.2)';
  ctx.fillRect(X0, y + 2, X1 - X0, 1);
  ctx.fillStyle = k.trim;
  for (let x = X0 + 1; x < X1 - 1; x += 3) ctx.fillRect(x, y + 3, 2, 2);
  ctx.fillStyle = FACADES.shade;
  ctx.fillRect(X0, y + 5, X1 - X0, 1);
}

/** Пояс между этажами: светлая тяга и тень под ней. */
function band(ctx: Ctx, k: FacadeKit, X0: number, X1: number, y: number): void {
  ctx.fillStyle = k.trim;
  ctx.fillRect(X0, y - 1, X1 - X0, 2);
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fillRect(X0, y + 1, X1 - X0, 1);
}

/** Щипец над фасадом шириной X0..X1 от линии top вверх: силуэт, кладка, белый камень по краю, окно, балка. */
export function gable(ctx: Ctx, k: FacadeKit, X0: number, X1: number, top: number, rec: FacadeRecord | null = null, maxH = Infinity): void {
  const W = X1 - X0;
  const G = gableHeight(W, maxH);
  if (G < 12) return;
  const cx = (X0 + X1) / 2;
  const pts: [number, number][] = [];
  if (k.top === 'spout') {
    pts.push([X0, top], [X0 + W * 0.36, top - G], [X1 - W * 0.36, top - G], [X1, top]);
  } else if (k.top === 'step') {
    const steps = W >= 70 ? 4 : 3;
    const sw = (W * 0.36) / steps;
    const sh = G / (steps + 0.6);
    pts.push([X0, top]);
    for (let i = 0; i < steps; i++) pts.push([X0 + sw * i, top - sh * (i + 1)], [X0 + sw * (i + 1), top - sh * (i + 1)]);
    pts.push([X0 + sw * steps, top - G], [X1 - sw * steps, top - G]);
    for (let i = steps - 1; i >= 0; i--) pts.push([X1 - sw * (i + 1), top - sh * (i + 1)], [X1 - sw * i, top - sh * (i + 1)]);
    pts.push([X1, top]);
  } else if (k.top === 'neck') {
    const nw = W * 0.42;
    pts.push([X0, top], [X0, top - 3], [cx - nw / 2, top - G * 0.5], [cx - nw / 2, top - G + 5], [cx, top - G], [cx + nw / 2, top - G + 5], [cx + nw / 2, top - G * 0.5], [X1, top - 3], [X1, top]);
  } else {
    // Колокол: плавные плечи к узкому верху.
    const n = 12;
    pts.push([X0, top]);
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      pts.push([X0 + W * (0.06 + 0.3 * Math.sin((t * Math.PI) / 2)), top - G * (0.15 + 0.85 * t)]);
    }
    for (let i = n; i >= 1; i--) {
      const t = i / n;
      pts.push([X1 - W * (0.06 + 0.3 * Math.sin((t * Math.PI) / 2)), top - G * (0.15 + 0.85 * t)]);
    }
    pts.push([X1, top]);
  }
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (const [x, y] of pts.slice(1)) ctx.lineTo(x, y);
  ctx.closePath();
  ctx.clip();
  wall(ctx, k.wall, Math.floor(X0), Math.floor(top - G - 1), Math.ceil(X1), top + 1, k.wallColor, k.seed + 5);
  // Окно чердака.
  const ww = Math.max(6, k.win - 2);
  window_(ctx, k, Math.round(cx - ww / 2), Math.round(top - G * 0.6), ww, 11, { curtain: null, box: false, shutter: null, leaf: 0, damage: 0, seed: k.seed, key: 5000, storey: 9, street: top }, rec);
  ctx.restore();
  // Белый камень по краю (кромка щипца) — в два пикселя.
  ctx.save();
  ctx.strokeStyle = k.trim;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pts[0][0] + 1, pts[0][1]);
  for (const [x, y] of pts.slice(1, -1)) ctx.lineTo(x + (x < cx ? 1 : -1), y + 1);
  ctx.lineTo(pts[pts.length - 1][0] - 1, pts[pts.length - 1][1]);
  ctx.stroke();
  ctx.restore();
  if (k.top === 'neck') {
    // Завитки на плечах шеи.
    ctx.fillStyle = k.trim;
    for (const sx of [-1, 1]) {
      const bx = cx + sx * (W * 0.21 + 2);
      ctx.fillRect(Math.round(bx - 1), Math.round(top - G * 0.5), 3, 3);
      ctx.fillRect(Math.round(bx + sx * 5), Math.round(top - G * 0.3), 3, 3);
    }
  }
  if (k.family === 'amsterdam') {
    // Балка с крюком для подъёма мебели.
    ctx.fillStyle = '#2a1f16';
    ctx.fillRect(Math.round(cx) - 1, Math.round(top - G + 2), 2, 5);
    ctx.fillRect(Math.round(cx) - 2, Math.round(top - G + 2), 5, 1);
    ctx.fillStyle = '#6a6a66';
    ctx.fillRect(Math.round(cx), Math.round(top - G + 7), 1, 2);
  }
}

/** Высота щипца над фасадом шириной W (не выше maxH — места на крыше над фасадом). */
export function gableHeight(W: number, maxH = Infinity): number {
  const S = FACADES.size;
  return Math.min(Math.floor(maxH), Math.max(S.gableMin, Math.min(S.gableMax, Math.round(W * 0.5))));
}

/** Конёк крыши (y) по верху дома Y0 и свесу над главным фасадом eave. */
export function ridgeOf(k: FacadeKit, Y0: number, eave: number): number {
  if (k.roof === 'ns') return Y0 + Math.max(10, Math.round((eave - Y0) * 0.3));
  return Math.min(eave - 4, Y0 + Math.max(4, Math.round((eave - Y0) * FACADES.roof.ridge)));
}

/** Основание трубы: на коньке, но так, чтобы горшки не торчали за край дома. */
export function chimneyBase(k: FacadeKit, Y0: number, eave: number): number {
  return Math.max(ridgeOf(k, Y0, eave), Y0 + FACADES.chimney.h + 6);
}

/** Фасад целиком: стены по этажам, пояса, окна по осям, дверь или витрина, эркер, балкон, верх, мелочи. */
export function paintFacade(ctx: Ctx, k: FacadeKit, s: FacadeSpec, rec: FacadeRecord | null = null): void {
  const { X0, X1, bottom } = s;
  if (X1 - X0 < 8) return;
  const F = FACADES;
  const S = F.size;
  const W = X1 - X0;
  const seed = k.seed + X0 * 13;
  const l = facadeLayout(k, s);
  const { top, groundTop, upperTop } = l;
  const H = l.height;
  if (l.low) wall(ctx, k.ground === 'rustic' ? 'stucco' : k.ground, X0, top, X1, bottom, k.groundColor, seed);
  else {
    wall(ctx, k.ground, X0, groundTop, X1, bottom, k.groundColor, seed);
    wall(ctx, k.wall, X0, upperTop, X1, groundTop, k.wallColor, seed + 1);
    if (k.quoins && !l.shop) quoins(ctx, k, X0, X1, upperTop, bottom);
    else if (k.quoins) quoins(ctx, k, X0, X1, upperTop, groundTop);
    if (s.storeys > 1) band(ctx, k, X0, X1, groundTop);
    if (k.family === 'block') ribs(ctx, l, X0, X1);
    if (k.family === 'grand' || k.family === 'civic' || k.family === 'london') for (let st = 2; st < s.storeys; st++) band(ctx, k, X0, X1, l.sb[st]);
  }
  // Грани дома: свет слева, тень справа — соседние дома ряда не сливаются.
  ctx.fillStyle = F.corner.light;
  ctx.fillRect(X0, top, 1, H);
  ctx.fillStyle = F.corner.dark;
  ctx.fillRect(X1 - 1, top, 1, H);
  if (!l.shop) plinth(ctx, X0, X1, bottom, l.vents);
  // Копоть — на стене, под окнами и вывесками.
  if (k.grime > 0) grime(ctx, k, l, X0, X1, bottom, seed);
  if (k.moss && !l.shop) moss(ctx, X0, X1, bottom, seed);
  if (l.ivy) ivy(ctx, X0, X1, bottom, seed, l.ivy);
  const win = (w: WindowSlot) => window_(ctx, k, w.x, w.y, w.w, w.h, winOpts(k, seed, w, bottom, s.rooms), rec);
  if (l.shop) shopfront(ctx, k, s, l.shop, rec);
  for (const w of l.windows) if (!w.oriel) win(w);
  for (const d of l.doors) door(ctx, k, d, bottom, rec);
  if (l.balcony) balcony(ctx, k, l.balcony.x, l.balcony.x + l.balcony.w, groundTop);
  if (l.shop) shopSign(ctx, k, l.shop, bottom, rec);
  if (l.plate) plateBoard(ctx, l.plate, bottom, rec);
  for (const o of l.oriels) oriel(ctx, k, o, top, seed);
  for (const w of l.windows) if (w.oriel) win(w);
  for (const b of l.banners) banner(ctx, b.x, b.y, b.w, b.h);
  if (l.poster) poster(ctx, l.poster.x, l.poster.y, pick(F.posters, seed, 2, 5));
  if (l.laundry) laundry(ctx, l.laundry.x, l.laundry.x + l.laundry.w, l.laundry.y, seed);
  // Верх фасада; под свесом и карнизом — мягкая тень.
  ctx.fillStyle = F.drop.color;
  ctx.fillRect(X0, upperTop, W, F.drop.h);
  if (l.low) eave(ctx, k, X0, X1, top);
  else if (s.gable) {
    ctx.fillStyle = k.trim;
    ctx.fillRect(X0, upperTop - 2, W, 2);
  } else if (k.top === 'parapet') {
    wall(ctx, k.wall === 'brick' || k.wall === 'steel' ? k.wall : 'stucco', X0, top, X1, top + S.parapet, k.wallColor, seed + 3);
    ctx.fillStyle = k.trim;
    ctx.fillRect(X0 - 1, top, W + 2, 2);
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.fillRect(X0, top + 2, W, 1);
    cornice(ctx, k, X0, X1, top + S.parapet - 6);
  } else if (k.top === 'cornice') cornice(ctx, k, X0, X1, top);
  else eave(ctx, k, X0, X1, top);
  for (const o of l.oriels) orielTop(ctx, k, o, top, seed);
  if (l.pipe !== null) pipe(ctx, l.pipe, s.gable ? upperTop - 2 : k.top === 'parapet' ? top + S.parapet - 6 : top, bottom);
}

/** Стальные рёбра между осями окон: от первого этажа до парапета. */
function ribs(ctx: Ctx, l: FacadeLayout, X0: number, X1: number): void {
  const B = FACADES.block;
  const xs = [X0 + 1, X1 - 4];
  for (let i = 1; i < l.axes.length; i++) xs.push(Math.round((l.axes[i - 1] + l.axes[i]) / 2) - 1);
  for (const x of xs) {
    ctx.fillStyle = B.rib;
    ctx.fillRect(x, l.upperTop, 3, l.groundTop - l.upperTop);
    ctx.fillStyle = B.seamHi;
    ctx.fillRect(x, l.upperTop, 1, l.groundTop - l.upperTop);
    ctx.fillStyle = B.seam;
    ctx.fillRect(x + 3, l.upperTop, 1, l.groundTop - l.upperTop);
  }
}

/** Цоколь: тёмный камень со светлой кромкой и швами, продухи подвала под окнами. */
function plinth(ctx: Ctx, X0: number, X1: number, bottom: number, vents: readonly { x: number; y: number; w: number; h: number }[]): void {
  const C = FACADES.plinth;
  ctx.fillStyle = C.color;
  ctx.fillRect(X0, bottom - C.h, X1 - X0, C.h);
  ctx.fillStyle = C.light;
  ctx.fillRect(X0, bottom - C.h, X1 - X0, 1);
  ctx.fillStyle = C.joint;
  for (let x = X0 + C.step; x < X1 - 3; x += C.step) ctx.fillRect(x, bottom - C.h + 1, 1, C.h - 1);
  for (const v of vents) {
    ctx.fillStyle = FACADES.glass.dark;
    ctx.fillRect(v.x, v.y, v.w, v.h);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    for (let x = v.x + 1; x < v.x + v.w; x += 2) ctx.fillRect(x, v.y, 1, v.h);
  }
}

/** Угловой камень: светлые блоки вперевязку — длинный, короткий — по обоим углам дома. */
function quoins(ctx: Ctx, k: FacadeKit, X0: number, X1: number, y0: number, y1: number): void {
  const C = FACADES.corner;
  for (let y = y1 - C.quoinH, i = 0; y >= y0; y -= C.quoinH, i++) {
    const w = C.quoin[i & 1];
    ctx.fillStyle = k.trim;
    ctx.fillRect(X0, y, w, C.quoinH - 1);
    ctx.fillRect(X1 - w, y, w, C.quoinH - 1);
    ctx.fillStyle = C.joint;
    ctx.fillRect(X0, y + C.quoinH - 1, w, 1);
    ctx.fillRect(X1 - w, y + C.quoinH - 1, w, 1);
  }
}

/** Копоть: темнее к верху, потёки под подоконниками (до окон: стекло и наличники не пачкает). */
function grime(ctx: Ctx, k: FacadeKit, l: FacadeLayout, X0: number, X1: number, bottom: number, seed: number): void {
  const h = Math.round((bottom - l.top) * 0.6);
  // Ступенями по 4 px — пиксельный стиль, без плавного градиента.
  const n = Math.ceil(h / 4);
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = `rgba(10,8,6,${(k.grime * 0.3 * (1 - i / n)).toFixed(3)})`;
    ctx.fillRect(X0, l.top + i * 4, X1 - X0, 4);
  }
  ctx.fillStyle = `rgba(10,8,6,${(k.grime * 0.3).toFixed(3)})`;
  for (const w of l.windows) {
    const v = hv(w.index, w.storey, seed);
    if ((v & 1) === 0) ctx.fillRect(w.x - 1 + ((v >>> 4) % (w.w + 1)), w.y + w.h + 3, 1, 2 + ((v >>> 9) & 5));
  }
}

/** Балкон во всю длину бельэтажа: плита, тень, кованая решётка. */
function balcony(ctx: Ctx, k: FacadeKit, x0: number, x1: number, y: number): void {
  ctx.fillStyle = k.trim;
  ctx.fillRect(x0 - 1, y - 2, x1 - x0 + 2, 2);
  ctx.fillStyle = 'rgba(0,0,0,0.32)';
  ctx.fillRect(x0, y, x1 - x0, 1);
  ctx.fillStyle = 'rgba(0,0,0,0.14)';
  ctx.fillRect(x0 + 1, y + 1, x1 - x0 - 1, 2);
  ctx.fillStyle = FACADES.iron;
  ctx.fillRect(x0, y - 9, x1 - x0, 1);
  for (let x = x0; x < x1; x += 2) ctx.fillRect(x, y - 8, 1, 6);
  for (let x = x0 + 3; x < x1 - 2; x += 8) ctx.fillRect(x - 1, y - 6, 3, 1);
}

/** Эркер: выступ через этажи выше первого — светлая грань, тень на стене справа, кронштейн снизу. */
function oriel(ctx: Ctx, k: FacadeKit, o: OrielSlot, top: number, seed: number): void {
  const y0 = top + 2;
  const y1 = o.y + o.h;
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(o.x + o.w, o.y + 3, 3, y1 - o.y - 3);
  wall(ctx, k.wall, o.x, y0, o.x + o.w, y1, { h: k.wallColor.h, s: k.wallColor.s, l: k.wallColor.l + 3 }, seed + 9);
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(o.x, y0, 2, y1 - y0);
  ctx.fillStyle = 'rgba(0,0,0,0.24)';
  ctx.fillRect(o.x + o.w - 2, y0, 2, y1 - y0);
  ctx.fillStyle = k.trim;
  ctx.fillRect(o.x, y1 - 2, o.w, 2);
  ctx.fillStyle = 'rgba(0,0,0,0.34)';
  for (let i = 0; i < 4; i++) ctx.fillRect(o.x + 2 + i * 3, y1 + i, Math.max(0, o.w - 4 - i * 6), 1);
}

/** Верх эркера: щипец над свесом (окно чердака, кровля по скатам) или медная крышка. */
function orielTop(ctx: Ctx, k: FacadeKit, o: OrielSlot, top: number, seed: number): void {
  const g = o.gable;
  if (!g) {
    const cap = k.roofMat === 'copper' ? k.roofColor : FACADES.roof.copper[0];
    ctx.fillStyle = col(cap, 4);
    ctx.fillRect(o.x + 1, top - 4, o.w - 2, 2);
    ctx.fillStyle = col(cap, -2);
    ctx.fillRect(o.x - 1, top - 2, o.w + 2, 3);
    ctx.fillStyle = col(cap, -12);
    ctx.fillRect(o.x - 1, top + 1, o.w + 2, 1);
    return;
  }
  const half = o.w / 2;
  const rows = (y: number, w: number, dx: number) => ctx.fillRect(Math.round(o.x + dx), y, w, 1);
  // Тень щипца на скате, стена ступенями по пикселю, кровля кромкой.
  const wc = { h: k.wallColor.h, s: k.wallColor.s, l: k.wallColor.l + 3 };
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < g; i++) {
    const dx = Math.round((half * i) / g);
    ctx.rect(o.x + dx, top + 2 - i, o.w - dx * 2, 1);
  }
  ctx.clip();
  wall(ctx, k.wall, o.x, top + 2 - g, o.x + o.w, top + 3, wc, seed + 9);
  ctx.restore();
  for (let i = 0; i < g; i++) {
    const dx = Math.round((half * i) / g);
    const next = Math.round((half * (i + 1)) / g);
    const run = Math.max(2, next - dx + 1);
    const y = top + 2 - i;
    ctx.fillStyle = col(k.roofColor, 4);
    rows(y - 1, run, dx - 1);
    ctx.fillStyle = col(k.roofColor, -8);
    rows(y - 1, run, o.w - dx - run + 1);
    ctx.fillStyle = k.trim;
    rows(y, run, dx);
    rows(y, run, o.w - dx - run);
  }
  if (g >= 16) {
    const x = Math.round(o.x + half) - 3;
    const y = top - Math.round(g * 0.42);
    ctx.fillStyle = k.trim;
    ctx.fillRect(x - 1, y - 1, 8, 9);
    ctx.fillStyle = FACADES.glass.day;
    ctx.fillRect(x, y, 6, 7);
    ctx.fillStyle = FACADES.glass.dayHi;
    ctx.fillRect(x, y, 6, 1);
    bars(ctx, { trim: k.trim, bars: 'cross' }, x, y, 6, 7);
  }
}

/** Водосток: труба с хомутами, воронка сверху, отмёт внизу. */
function pipe(ctx: Ctx, x: number, top: number, bottom: number): void {
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fillRect(x - 1, top + 3, 1, bottom - top - 6);
  ctx.fillStyle = FACADES.pipe;
  ctx.fillRect(x, top + 2, 2, bottom - top - 4);
  ctx.fillRect(x - 1, top + 1, 4, 2);
  ctx.fillRect(x - 1, bottom - 3, 3, 2);
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fillRect(x, top + 3, 1, bottom - top - 6);
  ctx.fillStyle = FACADES.pipe;
  for (let y = top + 10; y < bottom - 6; y += 12) ctx.fillRect(x - 1, y, 4, 1);
}

/** Полотнище Протектората. */
function banner(ctx: Ctx, x: number, y: number, w: number, h: number): void {
  const B = FACADES.banner;
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(x + w, y + 1, 1, h);
  ctx.fillStyle = B.cloth;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = B.edge;
  ctx.fillRect(x - 1, y, w + 2, 1);
  ctx.fillRect(x + w - 1, y + 1, 1, h - 1);
  ctx.fillStyle = B.mark;
  ctx.fillRect(x + 2, y + 5, 5, 5);
  ctx.fillStyle = B.cloth;
  ctx.fillRect(x + 3, y + 6, 3, 3);
  ctx.fillStyle = B.mark;
  ctx.fillRect(x + 4, y + 7, 1, 1);
  for (let i = 0; i < w; i += 2) ctx.fillRect(x + i, y + h, 1, 2);
}

/** Плакат Протектората: бумага, строки, отклеенный уголок. */
function poster(ctx: Ctx, x: number, y: number, color: string): void {
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(x + 1, y + 1, 9, 12);
  ctx.fillStyle = color;
  ctx.fillRect(x, y, 9, 12);
  ctx.fillStyle = 'rgba(0,0,0,0.32)';
  ctx.fillRect(x + 2, y + 2, 5, 4);
  ctx.fillRect(x + 2, y + 7, 5, 1);
  ctx.fillRect(x + 2, y + 9, 4, 1);
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.fillRect(x + 7, y + 10, 2, 2);
}

/** Бельё на верёвке между окнами. */
function laundry(ctx: Ctx, x0: number, x1: number, y: number, seed: number): void {
  ctx.fillStyle = 'rgba(30,30,30,0.6)';
  ctx.fillRect(x0, y, x1 - x0, 1);
  for (let x = x0 + 1; x < x1 - 3; x += 5) {
    ctx.fillStyle = pick(FACADES.laundry, x, seed, 9);
    ctx.fillRect(x, y + 1, 3, 5 + (hv(x, seed, 10) & 1));
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(x + 2, y + 1, 1, 5);
  }
}

/** Мох пятнами по цоколю. */
function moss(ctx: Ctx, X0: number, X1: number, bottom: number, seed: number): void {
  ctx.fillStyle = FACADES.green.mossColor;
  for (let x = X0 + 1; x < X1 - 2; x += 3) {
    const h = hv(x, seed, 61);
    if (h % 4 !== 0) continue;
    const w = Math.min(X1 - 1 - x, 2 + ((h >>> 3) & 3));
    ctx.fillRect(x, bottom - 3 - ((h >>> 6) & 1), w, 2 + ((h >>> 7) & 1));
  }
}

/**
 * Плющ: от земли вверх по одному краю фасада (место — раскладка, не у двери) — гуще и шире внизу, к верху реже и уже;
 * листья — пары пикселей от тёмных к светлым, под ними — стебли. Рисуется до окон: проёмы остаются чистыми.
 */
function ivy(ctx: Ctx, X0: number, X1: number, bottom: number, seed: number, o: { left: boolean; width: number; reach: number }): void {
  const G = FACADES.green;
  const { left, width: w0, reach } = o;
  // Стебли — от земли вверх, с изломами.
  ctx.fillStyle = G.stem;
  for (let k = 0; k < 3; k++) {
    let x = left ? X0 + 2 + k * 4 : X1 - 3 - k * 4;
    for (let y = bottom - 1; y > bottom - reach * (0.6 + k * 0.15); y -= 3) {
      ctx.fillRect(x, y - 3, 1, 3);
      x += ((hv(k, y, seed + 63) % 3) - 1) * (left ? 1 : -1);
    }
  }
  for (let y = bottom - 2; y > bottom - reach; y -= 2) {
    const t = (bottom - y) / reach;
    const width = Math.max(2, Math.round(w0 * (1 - t * 0.6)) + ((hv(y, seed, 64) % 5) - 2));
    for (let x = (y >> 1) & 1; x < width; x += 2) {
      const h = hv(x, y, seed + 65);
      if ((h & 7) < Math.round(t * t * 5)) continue;
      ctx.fillStyle = G.leaf[Math.min(G.leaf.length - 1, ((h >>> 3) & 3) + (y & 2 ? 0 : 1) - (x === width - 2 ? 1 : 0))] ?? G.leaf[0];
      ctx.fillRect(left ? X0 + 1 + x : X1 - 3 - x, y, 2, 2);
    }
  }
}

/** Свес крыши над фасадом: водосток, тень под ним, у Мюнхена — концы стропил. */
function eave(ctx: Ctx, k: FacadeKit, X0: number, X1: number, top: number): void {
  const F = FACADES;
  ctx.fillStyle = F.roof.gutter;
  ctx.fillRect(X0 - 1, top, X1 - X0 + 2, 2);
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(X0, top, X1 - X0, 1);
  ctx.fillStyle = F.shade;
  ctx.fillRect(X0, top + 2, X1 - X0, 2);
  if (k.family === 'munich' || k.family === 'slum') {
    ctx.fillStyle = k.family === 'munich' ? '#4a3020' : '#2e2620';
    for (let x = X0 + 2; x < X1 - 1; x += 5) ctx.fillRect(x, top + 2, 2, 2);
  }
}

// ——— Ночь ———

/**
 * Горящее: окна, витрины, фрамуги, слуховые окна — по своему часу отбоя (litAt), фонари у дверей — когда темно
 * (lamps > 0). Стекло ярко-тёплое со шторами и переплётом, вокруг — ореол сложением цвета. После затемнения.
 */
export function drawLit(ctx: Ctx, rec: FacadeRecord, night: number, lamps: number, halos = true): void {
  const F = FACADES;
  const N = F.night;
  if (lamps <= 0.02) return;
  // Ореолы — здесь (лист ассетов) или в общем буфере свечения (игра: Lighting.facadeGlows ← RoofLayer.forEachGlow).
  if (halos) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = Math.min(1, lamps);
    const halo = haloSprite(N.halo);
    for (const w of rec.windows) {
      if (!isLit(w, night)) continue;
      glowSpots(w, N.wide, (x, size) => {
        const r = size * N.haloR * 0.5;
        ctx.drawImage(halo, x - r, w.y + w.h / 2 - r, r * 2, r * 2);
      });
    }
    const lamp = haloSprite(N.lampHalo);
    for (const l of rec.lamps) ctx.drawImage(lamp, l.x - N.lampR, l.y - N.lampR, N.lampR * 2, N.lampR * 2);
    ctx.restore();
  }
  ctx.save();
  ctx.globalAlpha = Math.min(1, 0.35 + lamps);
  for (const w of rec.windows) {
    if (!isLit(w, night)) continue;
    if (w.bars === 'shop') {
      shopPane(ctx, w.x, w.y, w.w, w.h, w.trade ?? null, w.seed + w.x, true);
      continue;
    }
    ctx.fillStyle = F.glass.night;
    ctx.fillRect(w.x, w.y, w.w, w.h);
    ctx.fillStyle = F.glass.nightHi;
    ctx.fillRect(w.x, w.y + Math.max(1, w.h >> 2), w.w, Math.max(1, w.h >> 2));
    if (w.curtain && w.room?.drawn) {
      // Свет сквозь задёрнутые шторы.
      ctx.save();
      ctx.globalAlpha *= 0.62;
      drape(ctx, w.curtain, w.x, w.y, w.w, w.h);
      ctx.restore();
    } else if (w.curtain) {
      ctx.fillStyle = w.curtain;
      ctx.fillRect(w.x, w.y, 2, w.h);
      ctx.fillRect(w.x + w.w - 2, w.y, 2, w.h);
      ctx.fillRect(w.x, w.y, w.w, 1);
    }
    bars(ctx, { trim: NIGHT_BARS, bars: w.bars }, w.x, w.y, w.w, w.h);
  }
  for (const w of rec.edges) {
    if (!w.night.lit || !windowOn(w.night, night)) continue;
    ctx.fillStyle = w.drawn ?? F.glass.night;
    if (w.drawn) ctx.globalAlpha *= 0.7;
    ctx.fillRect(w.x, w.y, w.w, w.h);
    ctx.globalAlpha = Math.min(1, 0.35 + lamps);
  }
  ctx.fillStyle = F.lantern.glass;
  for (const l of rec.lamps) ctx.fillRect(l.x - 1, l.y - 1, 3, 2);
  for (const s of rec.signs) drawPixelText(ctx, s.text, s.x, s.y, s.unit, N.sign, null);
  ctx.restore();
}

const halos = new Map<string, HTMLCanvasElement>();

/** Мягкий ореол цвета color (спрайт 32×32, один на цвет). */
function haloSprite(color: string): HTMLCanvasElement {
  let s = halos.get(color);
  if (s) return s;
  s = document.createElement('canvas');
  s.width = s.height = 32;
  const g = s.getContext('2d')!;
  const grad = g.createRadialGradient(16, 16, 3, 16, 16, 16);
  grad.addColorStop(0, color);
  grad.addColorStop(1, color.replace(/[\d.]+\)$/, '0)'));
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 32);
  halos.set(color, s);
  return s;
}

// ——— Крыша ———

export interface RoofDecor {
  /** Оси слуховых окон (x) на южном скате. */
  dormers: number[];
  /** Трубы (x) на коньке. */
  chimneys: number[];
}

/**
 * Скатная крыша над прямоугольником X0..X1 × Y0..Y1 (дом обрезает её своим контуром); eave — линия свеса над
 * главным фасадом (по ней — доля конька). Конёк вдоль улицы (ew), поперёк (ns, щипец к улице), вальмы (hip), мансарда.
 * Возвращает точки дымоходов (для дымка) в пикселях мира.
 */
export function paintRoof(ctx: Ctx, k: FacadeKit, X0: number, Y0: number, X1: number, Y1: number, eave: number, decor: RoofDecor, rec: FacadeRecord | null = null): { x: number; y: number }[] {
  const R = FACADES.roof;
  const c = k.roofColor;
  const row = R.row[k.roofMat];
  const seed = k.seed + 31;
  const smoke: { x: number; y: number }[] = [];
  if (k.roof === 'ns') {
    const rx = Math.round((X0 + X1) / 2);
    slope(ctx, k, X0, Y0, rx, Y1, c, R.south + 3, row, seed, 'v');
    slope(ctx, k, rx, Y0, X1, Y1, c, R.north + 2, row, seed + 1, 'v');
    ctx.fillStyle = R.ridgeCap;
    ctx.fillRect(rx - 1, Y0, 2, Y1 - Y0);
    ctx.fillStyle = 'rgba(255,240,220,0.18)';
    ctx.fillRect(rx + 1, Y0, 1, Y1 - Y0);
    extras(ctx, k, X0, Y0, X1, Y1, seed);
    for (const x of decor.chimneys) smoke.push(chimney(ctx, k, x, chimneyBase(k, Y0, eave), seed + x));
    return smoke;
  }
  const ridge = ridgeOf(k, Y0, eave);
  slope(ctx, k, X0, Y0, X1, ridge, c, R.north, Math.max(2, row - 1), seed + 2, 'h');
  if (k.roof === 'mansard') {
    // Мансарда: крутой нижний скат со слуховыми окнами, пологий верхний — светлее.
    const m = Math.max(10, Math.min(18, Math.round((eave - ridge) * 0.62)));
    slope(ctx, k, X0, ridge, X1, eave - m, c, R.south + 6, row, seed + 3, 'h');
    slope(ctx, k, X0, eave - m, X1, Y1, c, R.south - 3, row, seed + 4, 'h');
    ctx.fillStyle = 'rgba(255,248,236,0.28)';
    ctx.fillRect(X0, eave - m, X1 - X0, 1);
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.fillRect(X0, eave - m + 1, X1 - X0, 1);
  } else slope(ctx, k, X0, ridge, X1, Y1, c, R.south, row, seed + 5, 'h');
  if (k.roof === 'hip') {
    // Вальмы: торцевые скаты треугольниками, западный светлее, восточный в тени.
    const hw = Math.min((X1 - X0) / 3, (eave - Y0) * 0.7);
    for (const [ex, sx, dl] of [[X0, 1, 3], [X1, -1, R.hip]] as const) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(ex, Y0);
      ctx.lineTo(ex + sx * hw, ridge);
      ctx.lineTo(ex, eave);
      ctx.closePath();
      ctx.clip();
      slope(ctx, k, Math.min(ex, ex + sx * hw) - 1, Y0, Math.max(ex, ex + sx * hw) + 1, eave, c, dl, row, seed + 6 + sx, 'v');
      ctx.restore();
      ctx.strokeStyle = R.ridgeCap;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ex, Y0);
      ctx.lineTo(ex + sx * hw, ridge);
      ctx.lineTo(ex, eave);
      ctx.stroke();
    }
    ctx.fillStyle = R.ridgeCap;
    ctx.fillRect(Math.round(X0 + hw), ridge - 1, Math.round(X1 - X0 - 2 * hw), 2);
    ctx.fillStyle = 'rgba(255,240,220,0.18)';
    ctx.fillRect(Math.round(X0 + hw), ridge + 1, Math.round(X1 - X0 - 2 * hw), 1);
  } else {
    // Конёк — коньковая черепица полукругами.
    ctx.fillStyle = R.ridgeCap;
    ctx.fillRect(X0, ridge - 1, X1 - X0, 2);
    ctx.fillStyle = 'rgba(255,240,220,0.2)';
    ctx.fillRect(X0, ridge + 1, X1 - X0, 1);
    for (let x = X0 + 2; x < X1; x += 5) {
      ctx.fillStyle = 'rgba(0,0,0,0.2)';
      ctx.fillRect(x, ridge - 1, 1, 3);
    }
  }
  extras(ctx, k, X0, Y0, X1, Y1, seed);
  for (const x of decor.chimneys) smoke.push(chimney(ctx, k, x, chimneyBase(k, Y0, eave), seed + x));
  if (eave - ridge >= 16) for (const x of decor.dormers) dormer(ctx, k, x, eave, rec);
  return smoke;
}

/** Цвет c, светлее на dl, — байтами: красный, зелёный, синий. */
function bytes(c: Hsl, dl: number): [number, number, number] {
  const l = clampL(c.l + dl) / 100;
  const a = (c.s / 100) * Math.min(l, 1 - l);
  const f = (n: number): number => {
    const k = (n + (((c.h % 360) + 360) % 360) / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

/**
 * Скат: ряды черепицы (шифера) параллельно свесу с разбросом тона, тень нахлёста; dir — ряды горизонтально или
 * вертикально. Плиток тысячи, поэтому — точками в картинку, а она на холст целиком: прямоугольниками холста крыши одного
 * квартала (сто с лишним тысяч) занимали видеокарту на полсекунды.
 */
function slope(ctx: Ctx, k: FacadeKit, ax: number, ay: number, bx: number, by: number, c: Hsl, dl: number, row: number, seed: number, dir: 'h' | 'v'): void {
  const [X0, Y0, X1, Y1] = [Math.round(ax), Math.round(ay), Math.round(bx), Math.round(by)];
  if (X1 <= X0 || Y1 <= Y0) return;
  const R = FACADES.roof;
  if (k.roofMat === 'copper') {
    // Медь: фальцы и пятна патины.
    ctx.fillStyle = col(c, dl);
    ctx.fillRect(X0, Y0, X1 - X0, Y1 - Y0);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    if (dir === 'h') for (let x = X0 + 2; x < X1; x += row) ctx.fillRect(x, Y0, 1, Y1 - Y0);
    else for (let y = Y0 + 2; y < Y1; y += row) ctx.fillRect(X0, y, X1 - X0, 1);
    for (let y = Y0; y < Y1; y += 3) for (let x = X0; x < X1; x += 4) if ((hv(x, y, seed) & 7) === 0) {
      ctx.fillStyle = col(c, (hv(x, y, seed + 1) % 7) - 3);
      ctx.fillRect(x, y, 3, 2);
    }
    return;
  }
  const W = X1 - X0;
  const img = new ImageData(W, Y1 - Y0);
  const d = img.data;
  /** Прямоугольник мира цвета (r, g, b) с плотностью a — поверх уже нарисованного. */
  const put = (x0: number, y0: number, x1: number, y1: number, [r, g, b]: readonly [number, number, number], a = 1): void => {
    for (let y = y0; y < y1; y++) {
      let i = ((y - Y0) * W + x0 - X0) * 4;
      for (let x = x0; x < x1; x++, i += 4) {
        d[i] += (r - d[i]) * a;
        d[i + 1] += (g - d[i + 1]) * a;
        d[i + 2] += (b - d[i + 2]) * a;
        d[i + 3] = 255;
      }
    }
  };
  const tw = R.tileW[k.roofMat];
  const tones = Array.from({ length: R.jitter * 2 + 1 }, (_, i) => bytes(c, dl + (i - R.jitter) * (dir === 'h' ? 0.7 : 0.6)));
  const light = [255, 230, 200] as const;
  const dark = [0, 0, 0] as const;
  put(X0, Y0, X1, Y1, bytes(c, dl));
  if (dir === 'h') {
    for (let y = Y1 - row, r = 0; y > Y0 - row; y -= row, r++) {
      const off = (r & 1) * (tw >> 1);
      const y0 = Math.max(Y0, y);
      const y1 = Math.min(Y1, y0 + row - 1);
      for (let x = X0 - off; x < X1 && y0 < Y1; x += tw) {
        const x0 = Math.max(X0, x);
        const x1 = Math.min(X1, x + tw - 1);
        if (x1 <= x0) continue;
        put(x0, y0, x1, y1, tones[hv(x, y, seed) % tones.length]);
        if (k.roofMat === 'pantile') {
          // Волна голландской черепицы: светлый гребень и тёмный желобок.
          put(x0, y0, Math.min(x0 + 2, x1), y1, light, 0.16);
          if (x1 - x0 >= 4) put(x1 - 2, y0, x1 - 1, y1, dark, 0.14);
        } else if (k.roofMat === 'tile') put(x0, y0, x1, y0 + 1, light, 0.1);
      }
      const seam = y + row - 1;
      if (seam < Y1 && seam >= Y0) put(X0, seam, X1, seam + 1, dark, 0.3);
    }
  } else {
    // Ряды вдоль ската к коньку: плитки стыкуются поперёк, швы рядов мягче, чем у ската к улице.
    for (let x = X0, r = 0; x < X1; x += row, r++) {
      const off = (r & 1) * (tw >> 1);
      const x1 = Math.min(X1, x + row);
      for (let y = Y0 - off; y < Y1; y += tw) {
        const y0 = Math.max(Y0, y);
        const y1 = Math.min(Y1, y + tw);
        if (y1 <= y0) continue;
        put(x, y0, x1, y1, tones[hv(x, y, seed) % tones.length]);
        const seam = y + tw - 1;
        if (seam >= Y0 && seam < Y1) put(x, seam, x1, seam + 1, dark, 0.22);
      }
      if (x + row - 1 < X1) put(x + row - 1, Y0, x + row, Y1, dark, 0.12);
    }
  }
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = Y1 - Y0;
  cv.getContext('2d')!.putImageData(img, 0, 0);
  const smooth = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(cv, X0, Y0);
  ctx.imageSmoothingEnabled = smooth;
}

/** Мох на старой черепице, заплаты жести и дыры в кровле Слободы. */
function extras(ctx: Ctx, k: FacadeKit, X0: number, Y0: number, X1: number, Y1: number, seed: number): void {
  const R = FACADES.roof;
  if (k.roofMat === 'tile' || k.roofMat === 'pantile') {
    ctx.fillStyle = R.moss;
    for (let y = Y0 + 1; y < Y1; y += 4) for (let x = X0 + 1; x < X1; x += 4) if (hv(x, y, seed + 7) % 19 === 0) ctx.fillRect(x, y, 3, 1);
  }
  if (k.family !== 'slum') return;
  // Слобода: редкие заплаты из жести разного размера с ржавым потёком и дыры с обломанной черепицей.
  const P = FACADES.roof.patch;
  for (let y = Y0 + 2; y < Y1 - 8; y += P.step + 2) {
    for (let x = X0 + 2; x < X1 - 12; x += P.step + 5) {
      const v = hv(x, y, seed + 9);
      const jx = x + ((v >>> 8) % 5);
      const jy = y + ((v >>> 12) % 4);
      if (v % P.tin === 0) {
        const w = 7 + ((v >>> 4) % 6);
        const h = 4 + ((v >>> 16) % 4);
        ctx.fillStyle = pick(R.tin, x, y, seed);
        ctx.fillRect(jx, jy, w, h);
        // Гофр — светлые полоски поперёк ската, кромка с тенью.
        ctx.fillStyle = 'rgba(255,255,255,0.10)';
        for (let i = 1; i < w - 1; i += 2) ctx.fillRect(jx + i, jy, 1, h - 1);
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.fillRect(jx, jy + h - 1, w, 1);
        ctx.fillRect(jx + w - 1, jy, 1, h);
        ctx.fillStyle = 'rgba(255,255,255,0.16)';
        ctx.fillRect(jx, jy, w - 1, 1);
        // Ржавый потёк вниз по черепице.
        ctx.fillStyle = P.rust;
        const rx = jx + 1 + ((v >>> 20) % Math.max(1, w - 2));
        ctx.fillRect(rx, jy + h, 1, 2 + ((v >>> 24) % 4));
      } else if (v % P.hole === 0) {
        ctx.fillStyle = R.hole;
        ctx.fillRect(jx + 1, jy, 4, 3);
        ctx.fillRect(jx, jy + 1, 1, 1);
        ctx.fillStyle = P.broken;
        ctx.fillRect(jx + 1, jy + 3, 4, 1);
        ctx.fillRect(jx + 5, jy + 1, 1, 2);
      }
    }
  }
}

/** Труба на коньке: кладка, оголовок, горшки, тень на скате. Возвращает точку дыма. */
function chimney(ctx: Ctx, k: FacadeKit, cx: number, ridge: number, seed: number): { x: number; y: number } {
  const C = FACADES.chimney;
  const x0 = cx - (C.w >> 1);
  const h = C.h;
  ctx.fillStyle = C.shadow;
  ctx.fillRect(x0 + 3, ridge - 1, C.w + 2, 4);
  ctx.fillRect(x0 + C.w, ridge - h + 2, 2, h - 2);
  const mat = k.wall === 'stone' ? 'stucco' : k.wall;
  wall(ctx, mat, x0, ridge - h, x0 + C.w, ridge + 2, k.wall === 'stone' ? k.wallColor : k.family === 'london' || k.family === 'slum' || k.family === 'amsterdam' ? k.wallColor : FACADES.brick.amsterdam[0], seed);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(x0 + C.w - 2, ridge - h, 2, h + 2);
  ctx.fillStyle = C.top;
  ctx.fillRect(x0 - 1, ridge - h - 2, C.w + 2, 2);
  ctx.fillStyle = C.soot;
  ctx.fillRect(x0, ridge - h, C.w, 1);
  const pots = 1 + (hv(cx, seed, 3) % 3);
  for (let i = 0; i < pots; i++) {
    const px = x0 + 1 + (pots === 1 ? (C.w >> 1) - 1 : Math.round((i * (C.w - 3)) / (pots - 1)));
    ctx.fillStyle = C.pot;
    ctx.fillRect(px, ridge - h - 5, 2, 3);
    ctx.fillStyle = C.potDark;
    ctx.fillRect(px, ridge - h - 5, 2, 1);
  }
  return { x: cx, y: ridge - h - 5 };
}

/** Слуховое окно на южном скате: щёки, лоб с окном, двускатная крышка, тень. */
function dormer(ctx: Ctx, k: FacadeKit, cx: number, eave: number, rec: FacadeRecord | null): void {
  const D = FACADES.dormer;
  const y1 = eave - 3;
  const y0 = y1 - D.h + 2;
  const hw = D.w >> 1;
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(cx - hw + 2, y1, D.w, 2);
  const face = k.family === 'london' || k.family === 'grand' ? k.trim : col(k.wallColor, k.wall === 'brick' ? 0 : 2);
  ctx.fillStyle = face;
  ctx.fillRect(cx - hw, y0, D.w, y1 - y0);
  ctx.fillStyle = D.cheek;
  ctx.fillRect(cx + hw, y0 + 1, 2, y1 - y0 - 1);
  const gx = cx - 3;
  const gy = y0 + 2;
  ctx.fillStyle = FACADES.glass.day;
  ctx.fillRect(gx, gy, 6, y1 - y0 - 4);
  ctx.fillStyle = FACADES.glass.dayHi;
  ctx.fillRect(gx, gy, 6, 1);
  bars(ctx, { trim: k.trim, bars: 'cross' }, gx, gy, 6, y1 - y0 - 4);
  rec?.windows.push({ x: gx, y: gy, w: 6, h: y1 - y0 - 4, seed: k.seed, key: 3000 + cx, share: 0.4, curtain: null, bars: 'cross', trim: k.trim, storey: 9, street: eave });
  // Крышка треугольником.
  ctx.fillStyle = col(k.roofColor, -4);
  for (let i = 0; i < 5; i++) ctx.fillRect(cx - hw - 1 + i, y0 - 1 - i, D.w + 2 - i * 2, 1);
  ctx.fillStyle = col(k.roofColor, 6);
  ctx.fillRect(cx - hw - 1, y0 - 1, hw + 1, 1);
}
