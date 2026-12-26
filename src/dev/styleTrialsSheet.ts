import { drawPixelFrame, newFrame } from '../entities/pixel/pixelPawn';
import { PIXEL } from '../config/pixelPawns';
import { lum } from '../entities/pixel/grid';
import { lookCatalog, type LookEntry } from './pixelLooks';
import {
  BURLAP, PAPER_PENCIL, PAPER_RISO, PAPER_WATER, WALL, drawBlocks, drawDoll, drawInk, drawPatchwork, drawPencil, drawPoster,
  drawRetro, drawRiso, drawShadowPlay, drawStandee, drawStencil, drawTiny, drawWatercolor, figOf, setClock, textureOf,
  type Dir4, type Fig, type Texture,
} from './styleTrials';

/**
 * Лист «Пробы стилей» (sheets/style-trials.html): варианты оформления пешек на одних и тех же жителях — крупно
 * (спереди, сбоку, со спины, в шаге) и в масштабе игры рядом с пешкой игры. Анимируются только видимые разделы.
 * Только эскизы, в игру не входит.
 */
type Ctx = CanvasRenderingContext2D;
interface Style {
  id: string;
  title: string;
  note: string;
  bg: string;
  texture?: Texture;
  draw: (ctx: Ctx, e: LookEntry, f: Fig, dir: Dir4, p: number, k: number) => void;
}

const STYLES: Style[] = [
  { id: 's1', title: '1. Плакатный силуэт', note: 'Плоские тона без контура, тень на половину фигуры, вместо лица — тень у глаз. Сторона читается по яркому пятну.', bg: '#4f4a44', draw: (c, _e, f, d, p, k) => drawPoster(c, f, d, p, k) },
  { id: 's2', title: '2. Фишка на подставке', note: 'Плоская картонка с белой кромкой на круглом основании; ободок — цвет стороны. В шаге фишку «переставляют».', bg: '#4f4a44', draw: drawStandee },
  { id: 's3', title: '3. Бумажная кукла на шарнирах', note: 'Части тела вырезаны из бумаги и поворачиваются в суставах (заклёпки) — движение плавное, без кадров.', bg: '#4f4a44', draw: (c, _e, f, d, p, k) => drawDoll(c, f, d, p, k) },
  { id: 's4', title: '4. Тушь и линогравюра', note: 'Чёрное и бумага, неровная линия, штрих в тени, один цвет на персонажа.', bg: '#6b655c', draw: (c, _e, f, d, p, k) => drawInk(c, f, d, p, k) },
  { id: 's5', title: '5. Фигурка из блоков', note: 'Каждая часть — коробка с лицевой, верхней и боковой гранью; свет слева сверху.', bg: '#4f4a44', draw: (c, _e, f, d, p, k) => drawBlocks(c, f, d, p, k) },
  { id: 's6', title: '6. Мелкие пиксели', note: 'Фигурка 8×25 пикселей без лица: виден силуэт, головной убор и цвет формы.', bg: '#4f4a44', draw: (c, _e, f, d, p, k) => drawTiny(c, f, d, p, k) },
  { id: 's7', title: '7. Теневой театр', note: 'Почти чёрный силуэт с тёплым контровым светом (оттенок — цвет стороны); светятся только линзы, визоры и повязка. Хорош с туманом и ночью.', bg: '#5a554d', draw: (c, _e, f, d, p, k) => drawShadowPlay(c, f, d, p, k) },
  { id: 's8', title: '8. Трафарет и баллончик', note: 'Три слоя краски по стене — чёрный, один цвет на персонажа и белый; перемычки между вырезанными деталями, ореол распыления, потёки.', bg: WALL, texture: 'wall', draw: (c, _e, f, d, p, k) => drawStencil(c, f, d, p, k) },
  { id: 's9', title: '9. Ризограф (самиздат)', note: 'Две краски растром (красная и сине-зелёная) печатаются со сдвигом от чёрной формы и смешиваются наложением, как в листовке.', bg: PAPER_RISO, texture: 'paper', draw: (c, _e, f, d, p, k) => drawRiso(c, f, d, p, k) },
  { id: 's10', title: '10. Акварель', note: 'Прозрачные заливки в два слоя с неровным краем, пигмент собирается у кромки, тень — холодной лессировкой.', bg: PAPER_WATER, texture: 'paper', draw: (c, _e, f, d, p, k) => drawWatercolor(c, f, d, p, k) },
  { id: 's11', title: '11. Карандашный набросок', note: 'Цветной карандаш штрихом, графитовая штриховка в тенях; контур в два прохода и «кипит» — дрожит несколько раз в секунду.', bg: PAPER_PENCIL, texture: 'paper', draw: (c, _e, f, d, p, k) => drawPencil(c, f, d, p, k) },
  { id: 's12', title: '12. Старый ПК: 16 цветов', note: 'Высокая пиксельная пешка в жёсткой палитре из 16 цветов; переходы тонов — шахматным растром, как на старых мониторах.', bg: '#3d3b3f', draw: drawRetro },
  { id: 's13', title: '13. Лоскутная кукла', note: 'Детали сшиты из ткани: переплетение нитей, кромка, строчка по краю, глаза-пуговицы. Бедность города видна в самой фактуре.', bg: BURLAP, texture: 'burlap', draw: (c, _e, f, d, p, k) => drawPatchwork(c, f, d, p, k) },
];

const TITLES = ['Н1', 'Н2', 'Гражданин', 'Патрульный', 'Офицер', 'Солдат', 'LGN.ALPHA', 'Комендант'];
const all = lookCatalog();
const looks = TITLES.map((t) => all.find((e) => e.title === t || e.title.startsWith(t + ' '))).filter((e): e is LookEntry => !!e);
const figs = looks.map(figOf);

function shadow(ctx: Ctx, x: number, y: number, k: number): void {
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath();
  ctx.ellipse(x, y, 8 * k, 2.4 * k, 0, 0, Math.PI * 2);
  ctx.fill();
}
function pawn(ctx: Ctx, st: Style, i: number, dir: Dir4, p: number, x: number, y: number, k: number): void {
  shadow(ctx, x, y, k);
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y));
  st.draw(ctx, looks[i], figs[i], dir, p, k);
  ctx.restore();
}

/** Фон раздела: цвет и фактура (стена, бумага, мешковина). */
const fills = new WeakMap<Ctx, CanvasPattern>();
function backdrop(ctx: Ctx, st: Style): void {
  const { width: w, height: h } = ctx.canvas;
  ctx.fillStyle = st.bg;
  ctx.fillRect(0, 0, w, h);
  if (!st.texture) return;
  let pat = fills.get(ctx);
  if (!pat) fills.set(ctx, (pat = ctx.createPattern(textureOf(st.texture), 'repeat')!));
  ctx.fillStyle = pat;
  ctx.fillRect(0, 0, w, h);
}
/** Линии сетки и разделители — светлые на тёмном фоне, тёмные на светлом. */
const lineOn = (st: Style, a: number): string => (lum(st.bg) > 0.5 ? `rgba(0,0,0,${a})` : `rgba(255,255,255,${a})`);

// ——— Крупно: у каждого жителя — спереди, сбоку, со спины, шаг вбок и шаг на нас ———
const K = 3.6;
const CW = 54;
const CH = 172;
const CELLS: [Dir4, boolean][] = [['S', false], ['E', false], ['N', false], ['E', true], ['S', true]];
const GROUP = CW * CELLS.length + 14;
const PER_ROW = 4;
function big(st: Style, ctx: Ctx, p: number): void {
  backdrop(ctx, st);
  looks.forEach((_e, i) => {
    const gx = (i % PER_ROW) * GROUP;
    const gy = Math.floor(i / PER_ROW) * CH;
    CELLS.forEach(([dir, walk], j) => pawn(ctx, st, i, dir, walk ? p : 0, gx + CW * j + CW / 2 + 6, gy + CH - 18, K));
    ctx.fillStyle = lineOn(st, 0.12);
    if (i % PER_ROW) ctx.fillRect(gx - 4, gy + 10, 2, CH - 20);
  });
}

// ——— В масштабе игры: тайл 16 px, камера ×3; слева — пешка игры ———
const Z = 3;
const T = 16 * Z;
function scale(st: Style, ctx: Ctx, p: number): void {
  const { width: w, height: h } = ctx.canvas;
  backdrop(ctx, st);
  ctx.strokeStyle = lineOn(st, 0.08);
  ctx.beginPath();
  for (let x = 0; x <= w; x += T) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, h); }
  for (let y = 0; y <= h; y += T) { ctx.moveTo(0, y + 0.5); ctx.lineTo(w, y + 0.5); }
  ctx.stroke();
  const y = T * 3.4;
  // Пешка игры — для сравнения роста.
  const f = newFrame();
  shadow(ctx, T * 1, y, Z);
  drawPixelFrame(ctx, looks[2].look, f, T * 1, y - PIXEL.footY * Z, Z);
  ctx.fillStyle = lineOn(st, 0.2);
  ctx.fillRect(T * 2 - 1, 8, 2, h - 16);
  looks.forEach((_e, i) => pawn(ctx, st, i, 'S', 0, T * (3 + i * 1.5), y, Z));
  const from = T * (3.5 + looks.length * 1.5);
  ([[0, 'E'], [3, 'W'], [5, 'E'], [6, 'S']] as [number, Dir4][]).forEach(([i, dir], n) => pawn(ctx, st, i, dir, n % 2 ? -p : p, from + T * 1.5 * n, y, Z));
}

const root = document.getElementById('sheet')!;
const nav = document.createElement('nav');
nav.innerHTML = STYLES.map((st) => `<a href="#${st.id}">${st.title}</a>`).join('');
root.append(nav);

interface Board { st: Style; big: Ctx; scale: Ctx; sec: HTMLElement }
const boards: Board[] = [];
for (const st of STYLES) {
  const sec = document.createElement('section');
  sec.id = st.id;
  sec.innerHTML = `<h2>${st.title}</h2><p>${st.note}</p>`;
  const mk = (w: number, h: number, label: string): Ctx => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const card = document.createElement('div');
    card.className = 'card';
    card.append(c, Object.assign(document.createElement('div'), { textContent: label }));
    sec.append(card);
    return c.getContext('2d')!;
  };
  const names = looks.map((e) => e.title).join(' · ');
  boards.push({
    st,
    sec,
    big: mk(GROUP * PER_ROW, CH * Math.ceil(looks.length / PER_ROW), `крупно: спереди, сбоку, со спины, шаг — ${names}`),
    scale: mk(T * (3.5 + looks.length * 1.5 + 6), T * 4, 'в масштабе игры (клетка — тайл 16 px, камера ×3); слева — пешка игры'),
  });
  root.append(sec);
}

/** Видимые разделы — только их рисуем на каждом кадре. */
const visible = new Set<Board>();
const io = new IntersectionObserver((list) => {
  for (const en of list) {
    const b = boards.find((x) => x.sec === en.target)!;
    if (en.isIntersecting) visible.add(b);
    else visible.delete(b);
  }
});
for (const b of boards) io.observe(b.sec);

/** Кадр листа: t — секунды (фаза шага). window.__frame(t) рисует все разделы — для снимков. */
function frame(t: number, only?: Set<Board>): void {
  setClock(t);
  const p = Math.sin((t * Math.PI * 2) / 0.9);
  for (const b of only ?? boards) {
    big(b.st, b.big, p);
    scale(b.st, b.scale, p);
  }
}
(window as unknown as { __frame: (t: number) => void }).__frame = (t) => frame(t);
frame(0.225);
let paused = false;
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space') {
    paused = !paused;
    e.preventDefault();
  }
});
const loop = (ms: number) => {
  if (!paused) frame(ms / 1000, visible);
  requestAnimationFrame(loop);
};
requestAnimationFrame(loop);
