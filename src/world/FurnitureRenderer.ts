import type { View } from '../core/Camera';
import type { Furniture, FurnitureKind } from './furnish';
import { FURNITURE } from '../config/furniture';
import { LruCache, scaleLevel } from '../core/spriteCache';
import { BoxGrid } from './BoxGrid';

type Ctx = CanvasRenderingContext2D;
const P = FURNITURE.palette;

/**
 * Мебель в духе RimWorld: каждый предмет — спрайт (рисуется один раз на вид, размер, поворот,
 * вариант и квантованный масштаб, дальше drawImage). В локальной системе предмет «прислонён» к
 * стене сверху: ширина a — вдоль стены, глубина b — от стены; поворот rot разворачивает его к своей
 * стене.
 */
const cache = new LruCache<HTMLCanvasElement>(FURNITURE.cache.max);

const pick = <T>(arr: readonly T[], v: number, salt = 0): T => arr[((v >>> salt) & 0xffff) % arr.length];

function box(g: Ctx, x: number, y: number, w: number, h: number, fill: string, r = 0): void {
  g.beginPath();
  if (r > 0 && g.roundRect) g.roundRect(x, y, w, h, r);
  else g.rect(x, y, w, h);
  g.fillStyle = fill;
  g.fill();
  g.lineWidth = P.line;
  g.strokeStyle = P.outline;
  g.stroke();
}

function grain(g: Ctx, x: number, y: number, w: number, h: number, horizontal: boolean, v: number): void {
  g.fillStyle = P.woodGrain;
  if (horizontal) for (let yy = y + 3; yy < y + h - 1; yy += 4) g.fillRect(x + 1 + ((v >> yy) & 3), yy, w - 3, 0.6);
  else for (let xx = x + 3; xx < x + w - 1; xx += 4) g.fillRect(xx, y + 1 + ((v >> xx) & 3), 0.6, h - 3);
}

/** Предмет в локальной системе: a × b, стена сверху (y = 0). */
function drawLocal(g: Ctx, kind: FurnitureKind, a: number, b: number, v: number): void {
  const wood = pick(P.wood, v);
  switch (kind) {
    case 'bed':
    case 'bed_double':
    case 'cot': {
      const cot = kind === 'cot';
      box(g, 0, 0, a, b, cot ? P.metalDark : P.woodDark, 1.5);
      // Изголовье.
      box(g, 0, 0, a, 4, cot ? P.metal : wood, 1);
      g.fillStyle = cot ? '#8a9078' : P.sheet;
      g.fillRect(1.5, 4, a - 3, b - 6);
      // Подушки.
      const pillows = kind === 'bed_double' ? 2 : 1;
      const pw = (a - 4 - (pillows - 1) * 2) / pillows;
      for (let k = 0; k < pillows; k++) box(g, 2 + k * (pw + 2), 5.5, pw, 6, cot ? '#c9ccbf' : P.pillow, 2);
      // Одеяло с отогнутым краем.
      const top = cot ? 13 : 14;
      box(g, 1.5, top, a - 3, b - top - 2, cot ? P.cot : pick(P.blanket, v, 3), 1);
      g.fillStyle = 'rgba(255,255,255,0.28)';
      g.fillRect(2, top + 0.8, a - 4, 1.8);
      g.fillStyle = 'rgba(0,0,0,0.18)';
      g.fillRect(a / 2 - 0.3, top + 3, 0.6, b - top - 6);
      if (!cot) box(g, 0, b - 2.5, a, 2.5, wood);
      break;
    }
    case 'nightstand': {
      box(g, 0, 0, a, b, wood, 1);
      g.fillStyle = P.woodDark;
      g.fillRect(1.5, b / 2, a - 3, 0.8);
      g.fillStyle = '#d9c38a';
      g.fillRect(a / 2 - 1, b / 2 + 2, 2, 1.2);
      if (v & 1) {
        g.beginPath();
        g.arc(a / 2, b / 2 - 2, 2.2, 0, Math.PI * 2);
        g.fillStyle = P.lampShade;
        g.fill();
        g.stroke();
      }
      break;
    }
    case 'bookshelf': {
      box(g, 0, 0, a, b, P.woodDark, 1);
      g.fillStyle = P.shelfBack;
      g.fillRect(1.5, 1.5, a - 3, b - 3);
      // Два ряда корешков разной ширины и высоты.
      const rows = 2;
      const rh = (b - 3) / rows;
      let seed = v | 1;
      for (let r = 0; r < rows; r++) {
        let x = 2;
        while (x < a - 2.5) {
          seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
          const w = 1.6 + ((seed >>> 8) % 3) * 0.6;
          if (x + w > a - 2) break;
          const h = rh - 0.8 - ((seed >>> 12) % 3) * 0.5;
          g.fillStyle = pick(P.books, seed, 16);
          g.fillRect(x, 1.5 + r * rh + (rh - h), w, h);
          x += w + ((seed >>> 20) % 5 === 0 ? 1.2 : 0.3);
        }
        g.fillStyle = P.woodDark;
        g.fillRect(1.5, 1.5 + (r + 1) * rh - 0.4, a - 3, 0.8);
      }
      break;
    }
    case 'dresser':
    case 'wardrobe': {
      box(g, 0, 0, a, b, wood, 1);
      grain(g, 0, 0, a, b, true, v);
      g.fillStyle = P.woodDark;
      const n = kind === 'wardrobe' ? 2 : 3;
      for (let k = 1; k < n; k++) g.fillRect(k * (a / n) - 0.4, 1.5, 0.8, b - 3);
      g.fillStyle = '#d9c38a';
      for (let k = 0; k < n; k++) g.fillRect((k + 0.5) * (a / n) - 1, b - 4, 2, 1.2);
      break;
    }
    case 'stove': {
      box(g, 0, 0, a, b, P.metal, 1);
      g.fillStyle = P.metalDark;
      g.fillRect(1.5, 1.5, a - 3, 3);
      for (const cx of [a * 0.3, a * 0.7]) {
        g.beginPath();
        g.arc(cx, b * 0.62, 2.8, 0, Math.PI * 2);
        g.fillStyle = P.burner;
        g.fill();
        g.stroke();
      }
      break;
    }
    case 'crate': {
      box(g, 0, 0, a, b, wood, 0.5);
      g.fillStyle = P.woodDark;
      for (let k = 1; k < 3; k++) g.fillRect(1, (k * b) / 3 - 0.4, a - 2, 0.8);
      g.lineWidth = 0.8;
      g.strokeStyle = P.woodDark;
      g.beginPath();
      g.moveTo(1.5, 1.5);
      g.lineTo(a - 1.5, b - 1.5);
      g.stroke();
      break;
    }
    case 'plant': {
      g.beginPath();
      g.arc(a / 2, b / 2 + 1, a * 0.3, 0, Math.PI * 2);
      g.fillStyle = P.potTerra;
      g.fill();
      g.lineWidth = P.line;
      g.strokeStyle = P.outline;
      g.stroke();
      for (let k = 0; k < 5; k++) {
        const ang = (k / 5) * Math.PI * 2 + (v & 7);
        g.beginPath();
        g.ellipse(a / 2 + Math.cos(ang) * 2.6, b / 2 + Math.sin(ang) * 2.6, 3, 1.8, ang, 0, Math.PI * 2);
        g.fillStyle = pick(P.leaf, v + k);
        g.fill();
        g.lineWidth = 0.6;
        g.stroke();
      }
      break;
    }
    case 'sofa':
    case 'armchair': {
      const c = pick(P.sofa, v);
      box(g, 0, 0, a, b, c, 2);
      box(g, 0, 0, a, 5, c, 2);
      box(g, 0, 0, 3.5, b, c, 1.5);
      box(g, a - 3.5, 0, 3.5, b, c, 1.5);
      g.fillStyle = 'rgba(255,255,255,0.15)';
      if (kind === 'sofa') g.fillRect(a / 2 - 0.3, 6, 0.6, b - 7);
      break;
    }
    case 'workbench': {
      // Верстак цеха: доска, тиски, коробки под упаковку.
      box(g, 0, 0, a, b, wood, 1);
      grain(g, 0, 0, a, b, true, v);
      g.fillStyle = '#6d747a';
      g.fillRect(2.5, 3, 5, 6);
      for (let k = 0; k < 3; k++) box(g, 13 + k * 13, 3.5, 9, b - 7, k & 1 ? '#c49a5e' : '#b08a52', 0.6);
      break;
    }
    case 'desk': {
      box(g, 0, 0, a, b, wood, 1);
      grain(g, 0, 0, a, b, true, v);
      // Бумаги, папка и лампа.
      g.fillStyle = P.paper;
      g.fillRect(3, 3, 6, 7);
      g.fillRect(10.5, 4, 5, 6.5);
      g.fillStyle = P.ink;
      for (let k = 0; k < 3; k++) g.fillRect(4, 4.5 + k * 1.8, 4, 0.5);
      g.fillStyle = '#8a3a2a';
      g.fillRect(17, 3.5, 5, 7);
      g.beginPath();
      g.arc(a - 4, 4.5, 2, 0, Math.PI * 2);
      g.fillStyle = '#ffd36b';
      g.fill();
      g.lineWidth = 0.7;
      g.stroke();
      break;
    }
    case 'locker': {
      box(g, 0, 0, a, b, P.metal, 0.5);
      g.fillStyle = P.metalDark;
      g.fillRect(a / 2 - 0.4, 1, 0.8, b - 2);
      for (let k = 0; k < 3; k++) {
        g.fillRect(2, 2.5 + k * 1.6, a / 2 - 3.5, 0.6);
        g.fillRect(a / 2 + 1.5, 2.5 + k * 1.6, a / 2 - 3.5, 0.6);
      }
      g.fillStyle = P.metalLight;
      g.fillRect(a / 2 - 2, b - 4, 1, 2);
      g.fillRect(a / 2 + 1, b - 4, 1, 2);
      break;
    }
    case 'lamp': {
      g.beginPath();
      g.arc(a / 2, b / 2, a / 2 - 0.5, 0, Math.PI * 2);
      g.fillStyle = P.lampShade;
      g.fill();
      g.lineWidth = P.line;
      g.strokeStyle = P.outline;
      g.stroke();
      g.beginPath();
      g.arc(a / 2, b / 2, 1.2, 0, Math.PI * 2);
      g.fillStyle = P.woodDark;
      g.fill();
      break;
    }
    case 'chair': {
      // Сиденье и спинка (у стены / от стола).
      box(g, 1, 2.5, a - 2, b - 3, wood, 1);
      box(g, 0.5, 0.2, a - 1, 3, P.woodDark, 1);
      break;
    }
    case 'table': {
      box(g, 0, 0, a, b, wood, 1);
      grain(g, 0, 0, a, b, true, v);
      if (v & 2) {
        g.fillStyle = P.paper;
        g.fillRect(a * 0.2, b * 0.25, 6, 5);
      }
      if (v & 4) {
        g.beginPath();
        g.arc(a * 0.7, b * 0.5, 2.2, 0, Math.PI * 2);
        g.fillStyle = '#d8d2c4';
        g.fill();
        g.lineWidth = 0.7;
        g.stroke();
      }
      break;
    }
    case 'card_table': {
      box(g, 0, 0, a, b, P.woodDark, 2);
      g.fillStyle = P.felt;
      g.fillRect(2, 2, a - 4, b - 4);
      // Карты веером и колода.
      for (let k = 0; k < 4; k++) {
        const x = 5 + k * 3.2;
        const y = 6 + (k & 1) * 1.5;
        g.fillStyle = P.card;
        g.fillRect(x, y, 3, 4.2);
        g.fillStyle = k & 1 ? P.cardRed : P.outline;
        g.fillRect(x + 1, y + 1.2, 1, 1);
      }
      g.fillStyle = P.card;
      g.fillRect(a - 9, b - 9, 4, 5);
      g.fillStyle = 'rgba(0,0,0,0.3)';
      g.fillRect(a - 9, b - 4.4, 4, 0.6);
      break;
    }
    case 'rug': {
      g.fillStyle = pick(P.rug, v);
      g.fillRect(0, 0, a, b);
      g.strokeStyle = P.rugBorder;
      g.lineWidth = 1;
      g.strokeRect(2.5, 2.5, a - 5, b - 5);
      g.strokeRect(5, 5, a - 10, b - 10);
      break;
    }
    case 'coat_rack': {
      // Стойка-вешалка: основание и пальто с шапкой на крючках.
      g.beginPath();
      g.arc(a / 2, b / 2, a / 2 - 0.8, 0, Math.PI * 2);
      g.fillStyle = P.woodDark;
      g.fill();
      g.lineWidth = P.line;
      g.strokeStyle = P.outline;
      g.stroke();
      for (let k = 0; k < 3; k++) {
        const ang = (k / 3) * Math.PI * 2 + (v & 3);
        g.beginPath();
        g.ellipse(a / 2 + Math.cos(ang) * 2.4, b / 2 + Math.sin(ang) * 2.4, 2.4, 1.6, ang, 0, Math.PI * 2);
        g.fillStyle = pick(P.blanket, v, k * 3);
        g.fill();
        g.lineWidth = 0.6;
        g.stroke();
      }
      break;
    }
    case 'kitchen_counter': {
      // Тумба: столешница, мойка с краном, разделочная доска.
      box(g, 0, 0, a, b, P.porcelainShade, 1);
      box(g, 0, 0, a, b - 2.5, P.porcelain, 1);
      box(g, a * 0.12, 2, a * 0.36, b - 6.5, P.steel, 1.5);
      g.fillStyle = P.water;
      g.fillRect(a * 0.12 + 1.5, 3.5, a * 0.36 - 3, b - 9.5);
      g.fillStyle = P.metalDark;
      g.fillRect(a * 0.3 - 0.6, 0.6, 1.2, 2.6);
      box(g, a * 0.6, 3, a * 0.28, b - 8, pick(P.wood, v), 0.8);
      break;
    }
    case 'fridge': {
      box(g, 0, 0, a, b, P.porcelain, 1.2);
      g.fillStyle = P.porcelainShade;
      g.fillRect(1.2, b * 0.38, a - 2.4, 0.8);
      g.fillStyle = P.metalDark;
      g.fillRect(a - 3.2, b * 0.48, 1, b * 0.3);
      break;
    }
    case 'bathtub': {
      box(g, 0, 0, a, b, P.porcelain, 4);
      g.beginPath();
      if (g.roundRect) g.roundRect(2, 2, a - 4, b - 4, 3.5);
      else g.rect(2, 2, a - 4, b - 4);
      g.fillStyle = P.water;
      g.fill();
      g.fillStyle = 'rgba(255,255,255,0.35)';
      g.fillRect(4, 3.2, a * 0.4, 1);
      g.fillStyle = P.steel;
      g.fillRect(a - 4.5, b / 2 - 1, 3.2, 2);
      break;
    }
    case 'toilet': {
      box(g, 0.5, 0, a - 1, b * 0.36, P.porcelain, 1);
      g.beginPath();
      g.ellipse(a / 2, b * 0.66, a / 2 - 0.8, b * 0.32, 0, 0, Math.PI * 2);
      g.fillStyle = P.porcelain;
      g.fill();
      g.lineWidth = P.line;
      g.strokeStyle = P.outline;
      g.stroke();
      g.beginPath();
      g.ellipse(a / 2, b * 0.68, a / 2 - 2.6, b * 0.18, 0, 0, Math.PI * 2);
      g.fillStyle = P.porcelainShade;
      g.fill();
      break;
    }
    case 'sink': {
      box(g, 0, 0, a, b, P.porcelain, 2);
      g.beginPath();
      g.ellipse(a / 2, b * 0.58, a / 2 - 2.2, b * 0.3, 0, 0, Math.PI * 2);
      g.fillStyle = P.porcelainShade;
      g.fill();
      g.fillStyle = P.steel;
      g.fillRect(a / 2 - 0.7, 0.6, 1.4, 2.6);
      break;
    }
    case 'storage_rack': {
      // Металлический стеллаж подсобки с коробками.
      box(g, 0, 0, a, b, P.metalDark, 0.5);
      g.fillStyle = P.metal;
      g.fillRect(1, b / 2 - 0.4, a - 2, 0.8);
      for (let k = 0; k < 4; k++) {
        if ((v >> k) & 1) continue;
        box(g, 2 + k * ((a - 4) / 4), 1.5, (a - 4) / 4 - 1.5, b / 2 - 2.5, pick(P.wood, v, k), 0.4);
        box(g, 2 + k * ((a - 4) / 4), b / 2 + 1, (a - 4) / 4 - 1.5, b / 2 - 2.5, pick(P.wood, v, k + 4), 0.4);
      }
      break;
    }
    case 'register': {
      box(g, 0, 0, a, b, P.register, 1);
      g.fillStyle = P.registerKey;
      for (let k = 0; k < 3; k++) g.fillRect(1.6 + k * 2.4, b * 0.55, 1.6, 1.4);
      g.fillStyle = P.paper;
      g.fillRect(a * 0.3, 0.8, a * 0.4, 2);
      break;
    }
    case 'counter':
    case 'bar': {
      // Прилавок: стенка со стороны продавца, столешница, у бара — кофемашина и чашки.
      const top = kind === 'bar' ? P.bar : wood;
      box(g, 0, 0, a, b, P.woodDark, 1);
      box(g, 0.8, 1.6, a - 1.6, b - 3, top, 1);
      grain(g, 1, 2, a - 2, b - 4, true, v);
      g.fillStyle = 'rgba(255,240,210,0.18)';
      g.fillRect(1.5, b - 3.4, a - 3, 1);
      if (kind === 'bar') {
        box(g, 2, 2.5, 7, 5, P.steel, 1);
        g.fillStyle = P.coffee;
        g.fillRect(3.4, 4, 4, 2);
        for (let k = 0; k < Math.min(4, Math.floor((a - 14) / 4)); k++) {
          g.beginPath();
          g.arc(13 + k * 4, b / 2, 1.4, 0, Math.PI * 2);
          g.fillStyle = P.porcelain;
          g.fill();
          g.lineWidth = 0.5;
          g.stroke();
        }
      }
      break;
    }
    case 'glass_case': {
      // Витрина со стеклом: рама, стекло (товар внутри дорисовывается по полкам лавки).
      box(g, 0, 0, a, b, P.woodDark, 1);
      g.fillStyle = P.shelfBoard;
      g.fillRect(1.5, 1.5, a - 3, b - 3);
      g.fillStyle = P.glass;
      g.fillRect(2, 2, a - 4, b - 4);
      g.strokeStyle = P.glassEdge;
      g.lineWidth = 0.6;
      g.strokeRect(2, 2, a - 4, b - 4);
      g.fillStyle = 'rgba(255,255,255,0.45)';
      g.fillRect(3, 2.6, a * 0.25, 0.8);
      break;
    }
    case 'wall_shelf': {
      box(g, 0, 0, a, b, P.shelfBack, 0.5);
      g.fillStyle = P.shelfBoard;
      g.fillRect(1, b * 0.45, a - 2, 1);
      g.fillRect(1, b - 2.2, a - 2, 1.2);
      break;
    }
    case 'gondola': {
      // Островной стеллаж: две стороны полок, посередине — перегородка.
      box(g, 0, 0, a, b, P.metal, 0.8);
      g.fillStyle = P.metalDark;
      g.fillRect(1, b / 2 - 0.6, a - 2, 1.2);
      g.fillStyle = P.metalLight;
      g.fillRect(1.5, 1.2, a - 3, 0.6);
      g.fillRect(1.5, b - 1.8, a - 3, 0.6);
      break;
    }
    case 'cooler': {
      box(g, 0, 0, a, b, P.cooler, 1);
      g.fillStyle = P.coolerTrim;
      g.fillRect(0.8, 0.8, a - 1.6, 2);
      g.fillStyle = P.glass;
      g.fillRect(1.6, 3.6, a - 3.2, b - 5.4);
      g.fillStyle = P.coolerTrim;
      for (let x = a / 3; x < a - 1; x += a / 3) g.fillRect(x - 0.3, 3.6, 0.6, b - 5.4);
      break;
    }
    case 'clothes_rail': {
      // Вешалка: перекладина на двух стойках (одежда дорисовывается по полкам ателье).
      g.fillStyle = P.rail;
      g.fillRect(1.5, b / 2 - 0.6, a - 3, 1.2);
      for (const x of [1, a - 3]) box(g, x, b / 2 - 2.5, 2, 5, P.rail, 0.5);
      break;
    }
    case 'news_stand': {
      box(g, 0, 0, a, b, pick(P.wood, v), 0.8);
      g.fillStyle = P.woodDark;
      for (let k = 1; k < 3; k++) g.fillRect(1, (b * k) / 3, a - 2, 0.7);
      break;
    }
    case 'pegboard': {
      box(g, 0, 0, a, b, P.pegboard, 0.5);
      g.fillStyle = P.pegHole;
      for (let x = 2.5; x < a - 1.5; x += 3) for (let y = 2; y < b - 1; y += 3) g.fillRect(x, y, 0.8, 0.8);
      break;
    }
    case 'fitting_booth': {
      // Примерочная: штанга у стены и задёрнутая шторка складками.
      g.fillStyle = P.rail;
      g.fillRect(0.5, 0.5, a - 1, 1.2);
      const c = pick(P.curtain, v);
      box(g, 0.8, 1.5, a - 1.6, b - 2.2, c, 1);
      g.fillStyle = 'rgba(0,0,0,0.25)';
      for (let x = 3; x < a - 2; x += 3) g.fillRect(x, 2, 0.6, b - 3.4);
      break;
    }
    case 'mirror': {
      box(g, 0, 0, a, b * 0.45, P.woodDark, 0.8);
      g.fillStyle = P.mirror;
      g.fillRect(1.6, 1, a - 3.2, b * 0.45 - 2);
      g.fillStyle = 'rgba(255,255,255,0.6)';
      g.fillRect(2.4, 1.4, 1, b * 0.45 - 2.8);
      break;
    }
    case 'cafe_table': {
      g.beginPath();
      g.arc(a / 2, b / 2, Math.min(a, b) / 2 - 0.6, 0, Math.PI * 2);
      g.fillStyle = wood;
      g.fill();
      g.lineWidth = P.line;
      g.strokeStyle = P.outline;
      g.stroke();
      // Чашка и блюдце.
      g.beginPath();
      g.arc(a / 2 + 1.5, b / 2 - 1, 2, 0, Math.PI * 2);
      g.fillStyle = P.porcelain;
      g.fill();
      g.lineWidth = 0.6;
      g.stroke();
      if (v & 1) {
        g.fillStyle = P.paperStack;
        g.fillRect(a / 2 - 4.5, b / 2 + 0.5, 4, 3);
      }
      break;
    }
  }
}

/** Спрайт предмета (с поворотом) при масштабе q. */
function sprite(f: Furniture, q: number): HTMLCanvasElement {
  const key = `${f.kind}|${f.w}|${f.h}|${f.rot}|${f.variant & 0xffff}|${q}`;
  let c = cache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  const pad = 2;
  c.width = Math.ceil((f.w + pad * 2) * q);
  c.height = Math.ceil((f.h + pad * 2) * q);
  const g = c.getContext('2d')!;
  g.scale(q, q);
  g.translate(pad + f.w / 2, pad + f.h / 2);
  g.rotate((f.rot * Math.PI) / 2);
  // Локальные размеры: при повороте на 90° ширина и глубина меняются местами.
  const side = f.rot === 1 || f.rot === 3;
  const a = side ? f.h : f.w;
  const b = side ? f.w : f.h;
  g.translate(-a / 2, -b / 2);
  drawLocal(g, f.kind, a, b, f.variant);
  cache.set(key, c);
  return c;
}

export function drawFurnitureList(ctx: Ctx, v: View, list: readonly Furniture[], only?: readonly number[]): void {
  const s = v.scale;
  const q = scaleLevel(s, FURNITURE.cache.perOctave);
  const k = s / q;
  const pad = 2;
  const n = only ? only.length : list.length;
  // Ковры — первыми (под мебелью).
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < n; j++) {
      const f = list[only ? only[j] : j];
      if ((f.kind === 'rug') !== (pass === 0)) continue;
      const x = (f.x - pad - v.left) * s;
      const y = (f.y - pad - v.top) * s;
      if (x > v.width || y > v.height || x + (f.w + pad * 2) * s < 0 || y + (f.h + pad * 2) * s < 0) continue;
      const img = sprite(f, q);
      ctx.drawImage(img, x, y, img.width * k, img.height * k);
    }
  }
}

/**
 * Мебель карты для кадра: сетка (FURNITURE.grid px) — перебираются только предметы у экрана; предмет целиком в доме,
 * чья крыша сейчас на месте, не рисуется — его всё равно закрывает крыша (в кадре таких большинство).
 */
export class FurnitureLayer {
  private readonly grid: BoxGrid;
  /** Дом, в котором предмет целиком (-1 — снаружи или на границе домов). */
  private readonly inside: Int32Array;
  private readonly near: number[] = [];
  private readonly shown: number[] = [];

  constructor(
    readonly list: readonly Furniture[],
    width: number,
    height: number,
    buildingAt: ((x: number, y: number) => number) | null,
  ) {
    const pad = 2;
    this.grid = new BoxGrid(FURNITURE.grid, width, height, list.length, (i) => {
      const f = list[i];
      return [f.x - pad, f.y - pad, f.x + f.w + pad, f.y + f.h + pad];
    });
    this.inside = new Int32Array(list.length).fill(-1);
    if (buildingAt) {
      list.forEach((f, i) => {
        const a = buildingAt(f.x - pad, f.y - pad);
        if (a >= 0 && a === buildingAt(f.x + f.w + pad, f.y - pad) && a === buildingAt(f.x - pad, f.y + f.h + pad) && a === buildingAt(f.x + f.w + pad, f.y + f.h + pad)) this.inside[i] = a;
      });
    }
  }

  /** roofOn(id) — крыша дома id сейчас целиком на месте (под ней не видно); null — крыш нет (канализация, ?roofs=0). */
  draw(ctx: Ctx, v: View, roofOn: ((id: number) => boolean) | null): void {
    const near = this.grid.query(v.left, v.top, v.left + v.width / v.scale, v.top + v.height / v.scale, this.near);
    const shown = this.shown;
    shown.length = 0;
    for (const i of near) {
      const b = this.inside[i];
      if (roofOn && b >= 0 && roofOn(b)) continue;
      shown.push(i);
    }
    drawFurnitureList(ctx, v, this.list, shown);
  }
}
