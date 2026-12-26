import type { Character } from './Character';
import { PAWN } from '../config/pawns';
import { SCENE_LOOK, SCENE_WORK } from '../config/sceneWork';
import { drawHand, drawStick, isTalking } from './poses';
import { handColor, type PawnDir, type PawnLook } from './PawnRenderer';

/**
 * Руки на месте преступления и при осмотре улиц (Character.act, systems/SceneWork.ts): табличка, камера, пакет с пинцетом,
 * блокнот, рация, мел, фонарик, ладонь «стой». Как остальные позы (poses.ts): руки-кружки и предметы поверх корпуса, для
 * пиксельных пешек — записью; без выделения памяти на кадр.
 */

let g: CanvasRenderingContext2D;
let X = 0;
let Y = 0;
let S = 1;
let skin = '';

/** Кисть в перчатке или голая — в единицах пешки от её центра. */
const hand = (x: number, y: number): void => drawHand(g, X + x * S, Y + y * S, S, skin);
const stick = (x: number, y: number, dx: number, dy: number, color: string, w: number): void => drawStick(g, X + x * S, Y + y * S, dx, dy, S, color, w);
function box(x: number, y: number, w: number, h: number, color: string, outline = true): void {
  g.fillStyle = color;
  g.fillRect(X + x * S, Y + y * S, w * S, h * S);
  if (!outline) return;
  g.strokeStyle = PAWN.outline;
  g.lineWidth = Math.max(1, PAWN.outlineWidth * 0.5 * S);
  g.strokeRect(X + x * S, Y + y * S, w * S, h * S);
}
const ease = (t: number): number => {
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  return k * k * (3 - 2 * k);
};

/** Нарисовать руки за делом. true — руки заняты (ствол убран); смотрит от нас — руки скрыты корпусом. */
export function drawSceneAct(ctx: CanvasRenderingContext2D, c: Character, look: PawnLook, x: number, y: number, ps: number, dir: PawnDir, now: number): boolean {
  if (!c.act || c.actUntil <= now) return false;
  if (dir === 'N') return true;
  const L = SCENE_LOOK;
  const T = SCENE_WORK.time;
  const t = now - c.actAt;
  const side = dir !== 'S';
  // Вперёд по ходу взгляда: в профиль — вправо или влево, анфас дело ведёт правая рука.
  const f = dir === 'W' ? -1 : 1;
  g = ctx;
  X = x;
  Y = y;
  S = ps;
  const bare = handColor(look);
  skin = bare;
  switch (c.act) {
    case 'inspect': {
      // Водит рукой над землёй, другой держит фонарик у самой земли.
      const k = Math.sin(t * 2.1);
      stick(side ? f * 1.8 : -4.6, 5, side ? f * 2.6 : 0.8, 2.2, L.torch.body, 1.5);
      box((side ? f * 4.4 : -3.8) - 0.8, 6.8, 1.6, 1.5, L.torch.lens, false);
      hand(side ? f * 1.8 : -4.6, 5);
      skin = L.glove;
      hand(side ? f * (5.6 + k * 2) : 2 + k * 3.6, 9.4 + Math.cos(t * 4.2) * 0.8);
      return true;
    }
    case 'mark': {
      // Достаёт табличку с пояса, ставит на землю, убирает руку.
      const u = t / T.mark;
      const p = u < 0.72 ? ease(u / 0.5) : 1 - ease((u - 0.72) / 0.28);
      const hx = f * (2.6 + 4 * p);
      const hy = 4.5 + 6.5 * p;
      if (u < 0.72) box(hx - 1.8, hy - 0.4, 3.6, 3.2, L.marker.face);
      hand(side ? f * 1 : -4.4, 7.6);
      skin = L.glove;
      hand(hx, hy);
      return true;
    }
    case 'photo': {
      // Поднял камеру к глазам, замер, снял, опустил.
      const u = t / T.photo;
      const p = Math.min(ease(t / 0.35), ease((1 - u) * T.photo / 0.3));
      const C = L.camera;
      const cx = side ? f * 4.4 : 0;
      const cy = 4.2 - 8.6 * p + (u > SCENE_WORK.flash && u < SCENE_WORK.flash + 0.12 ? 0.6 : 0);
      hand(side ? cx - f * 2 : -3.4, cy + 1);
      box(cx - C.w / 2, cy - C.h / 2, C.w, C.h, C.body);
      box(side ? cx + (f > 0 ? C.w / 2 - 0.6 : -C.w / 2 - 1.2) : cx - 1, cy - 1, 2, 2, C.lens, false);
      hand(side ? cx + f * 0.6 : 3.4, cy + 1.4);
      return true;
    }
    case 'bag': {
      // Пинцетом с земли — в пакет; в конце — закрыл и встряхнул.
      const u = t / T.bag;
      const B = L.bag;
      const bx = side ? f * 2.2 : -4.2;
      const by = 4.4 + (u > 0.78 ? Math.sin(t * 24) * 0.5 : 0);
      const gx = f * 6.4;
      const gy = 10.4;
      const p = u < 0.32 ? 1 : 1 - ease((u - 0.32) / 0.34);
      const hx = bx + (gx - bx) * p;
      const hy = by - 1.6 + (gy - by + 1.6) * p;
      box(bx - 1.8, by + 0.4, 3.6, 4.4, B.color);
      if (u >= 0.66) box(bx - 0.6, by + 2.4, 1.4, 1.2, B.clue, false);
      skin = L.glove;
      hand(bx, by);
      if (u < 0.78) stick(hx, hy, f * 0.9, 2.4, B.tweezer, 0.9);
      if (u > 0.3 && u < 0.66) box(hx + f * 0.9 - 0.6, hy + 2, 1.3, 1.2, B.clue, false);
      hand(hx, hy);
      return true;
    }
    case 'note': {
      // Строчит в блокноте; раз в несколько секунд перелистывает.
      const N = L.note;
      const px = side ? f * 4 : -1.4;
      const flip = t % 3.2 > 2.8;
      box(px - 2.4, -1.6, 4.8, 5.8, N.board);
      box(px - 1.8, flip ? -2.6 : -0.6, 3.6, 4.2, N.paper, false);
      hand(side ? f * 2 : px - 2, 3.6);
      const row = ((t * 0.7) % 1) * 2.4;
      const hx = px + 1.6 * f + Math.sin(t * 13) * 1.1;
      const hy = 1 + row;
      stick(hx, hy, f * 1.1, -2.4, N.pen, 0.9);
      hand(hx, hy);
      return true;
    }
    case 'radio': {
      const p = ease(t / 0.3);
      const hx = side ? f * 3 : 4.2;
      const hy = 3.6 - 7 * p + (isTalking(c, now) ? Math.sin(now * 9) * 0.3 : 0);
      stick(hx + 0.4 * f, hy - 2.4, 0, -2.8, L.radio, 0.8);
      box(hx - 1.1, hy - 3, 2.2, 3.4, L.radio);
      hand(hx, hy);
      return true;
    }
    case 'halt': {
      // Ладонь вперёд: выставил, чуть толкает воздух.
      const p = ease(t / 0.22);
      const e = Math.sin(t * 5.5) * 0.7;
      if (side) {
        hand(f * (2 + 2.4 * p), 3);
        hand(f * (3 + 6 * p + e), 3 - 6 * p);
      } else {
        hand(-5.4, 3 - 4 * p + e * 0.6);
        hand(5.4, 3 - 4 * p - e * 0.6);
      }
      return true;
    }
    case 'think': {
      // Рука у подбородка, другая под локтем.
      const k = Math.sin(t * 2.4) * 0.35;
      hand(side ? f * 1.4 : -2.4, 2.4);
      hand(side ? f * 3 : 1.6, -2.6 + k);
      return true;
    }
    case 'chalk': {
      const a = t * 2.7;
      const hx = f * (5.2 + Math.cos(a) * 3);
      const hy = 9.6 + Math.sin(a) * 1.3;
      hand(side ? f * 1 : -4.4, 7.4);
      stick(hx, hy, f * 0.9, 2.2, L.chalk, 1.1);
      hand(hx, hy);
      return true;
    }
    case 'pulse': {
      // Сперва — пальцы на шее, замер; потом осматривает раны обеими руками.
      skin = L.glove;
      const w = t > 1.7 ? Math.sin(t * 5) : 0;
      hand(side ? f * (t > 1.7 ? 4 + w * 1.4 : 1.4) : -3.6 + w, t > 1.7 ? 9 : 7.4);
      hand(side ? f * (6.4 - w) : 3.4 - w, 9.6 + w * 0.5);
      return true;
    }
    case 'zip': {
      const p = ease(t / SCENE_WORK.medic.zip);
      skin = L.glove;
      hand(side ? f * 1.4 : -4.2, 8.4);
      hand(side ? f * (2 + 6 * p) : -3 + 7.4 * p, 9.8);
      return true;
    }
    case 'torch': {
      const hx = side ? f * 4 : 4.4;
      const hy = -0.6;
      const dx = side ? f * 3.4 : 0;
      const dy = side ? -0.2 : 2.6;
      stick(hx, hy, dx, dy, L.torch.body, 1.8);
      box(hx + dx - 0.9, hy + dy - 0.9, 1.8, 1.8, L.torch.lens, false);
      hand(hx, hy);
      return true;
    }
    case 'place': {
      // Опускает вещь на землю двумя руками, поправляет, отпускает.
      const p = ease(t / 0.55);
      const k = p >= 1 ? Math.sin(t * 9) * 0.6 : 0;
      hand(side ? f * (2.6 + 1.4 * p) : -4.2 + k, 3.4 + 6 * p);
      hand(side ? f * (5.4 + 1.6 * p + k) : 4.2 + k, 3.4 + 6 * p);
      return true;
    }
    case 'take': {
      // Нагнулся, взялся, поднял к поясу.
      const p = ease(t / 0.3) * (1 - ease((t - 0.45) / 0.4));
      hand(side ? f * (2.6 + 1.4 * p) : -4.2, 3 + 6.6 * p);
      hand(side ? f * (5.4 + 1.6 * p) : 4.2, 3 + 6.6 * p);
      return true;
    }
    case 'lift': {
      // У тележки: берёт сверху, на себя.
      const p = Math.sin(Math.min(1, t / 0.7) * Math.PI);
      hand(side ? f * (3 + 4 * p) : -4.2, 2.4 - 3.2 * p);
      hand(side ? f * (4.4 + 4 * p) : 4.2, 3 - 3.2 * p);
      return true;
    }
    case 'tie': {
      // Обводит ленту вокруг опоры и затягивает.
      const a = t * 9;
      const T0 = L.measure;
      const cx = side ? f * 5.4 : 0;
      box(cx - 1, 0.6, 2, 1.8, T0.reel, false);
      hand(cx + Math.cos(a) * 2.2, 1.4 + Math.sin(a) * 1.5);
      hand(cx - Math.cos(a) * 2.2, 2 - Math.sin(a) * 1.5);
      return true;
    }
    case 'unroll': {
      // Идёт и травит ленту с рулона за спину.
      const T0 = L.measure;
      const k = Math.sin(now * 8) * 0.5;
      const hx = side ? -f * 3.6 : 5;
      box(hx - 1.7, 1.2 + k, 3.4, 3.2, T0.reel);
      box(hx - 0.6, 2.3 + k, 1.2, 1, T0.dark, false);
      hand(hx, 4.4 + k);
      hand(side ? f * 2.8 : -4.6, 4 - k);
      return true;
    }
    case 'carry':
      // Придерживает груз на плече.
      hand(side ? f * 2.2 : 5.6, -3.4);
      hand(side ? -f * 2.4 : -4.6, 4.4 + Math.sin(now * 9) * 0.7);
      return true;
    case 'push': {
      const k = Math.sin(now * 9) * 0.3;
      hand(side ? f * 6.2 : -4, 1.8 + k);
      hand(side ? f * 6.8 : 4, 3 + k);
      return true;
    }
    case 'duck':
      // Приподнял ленту над собой и проходит.
      hand(side ? f * 2.8 : 3.8, -8.4);
      hand(side ? f * 1 : -4.2, 4.6);
      return true;
    case 'dust': {
      // Банка с порошком в одной руке, кисть кругами по вещи.
      const D = L.dust;
      const a = t * 7;
      const hx = side ? f * (6 + Math.cos(a) * 1.4) : 2.4 + Math.cos(a) * 1.8;
      const hy = 7.4 + Math.sin(a) * 0.9;
      box((side ? f * 1.6 : -4.6) - 1.2, 3.4, 2.4, 2.6, D.jar);
      if (t % 0.9 < 0.35) box(hx - 1.6, hy + 2.6, 3.4, 1.6, D.puff, false);
      stick(hx, hy, f * 0.4, 2, D.brush, 0.9);
      box(hx + f * 0.4 - 0.8, hy + 1.9, 1.6, 1.4, D.bristle, false);
      skin = L.glove;
      hand(side ? f * 1.6 : -4.6, 5.6);
      hand(hx, hy);
      return true;
    }
    case 'cast': {
      // Льёт гипс из кружки тонкой струйкой, ведёт вдоль следа.
      const C = L.cast;
      const p = ease(t / 0.4);
      const k = Math.sin(t * 2.6) * 1.6;
      const hx = side ? f * 5.2 + k : 2.6 + k;
      const hy = 4.4 + 1.2 * p;
      if (t > 0.45 && t < SCENE_WORK.time.cast - 0.5) stick(hx + f * 1.8, hy + 1, 0, 5, C.plaster, 1.1);
      box(hx - 1.4, hy - 1.6, 3, 3, C.jug);
      box(hx - 0.8, hy - 1.4, 1.8, 0.9, C.plaster, false);
      skin = L.glove;
      hand(side ? f * 1.4 : -4.4, 7.8);
      hand(hx, hy + 1);
      return true;
    }
    case 'measure': {
      // Рулетка в руке: лента тянется с земли, нагнулся прочитать.
      const M = L.measure;
      const hx = side ? f * 4.4 : 3.4;
      box(hx - 1.5, 3.2, 3, 2.8, M.reel);
      box(hx - 0.5, 4.1, 1, 1, M.dark, false);
      hand(hx, 5.8);
      hand(side ? f * 1.4 : -4.4, 5.2);
      return true;
    }
    case 'sketch': {
      // План места на планшете: длинные линии, сверяется взглядом.
      const N = L.note;
      const px = side ? f * 4 : -1.2;
      box(px - 3, -2, 6, 6.4, N.board);
      box(px - 2.4, -1.4, 4.8, 5.2, N.paper, false);
      const n = Math.min(4, Math.floor(t / 0.7) + 1);
      for (let k = 0; k < n; k++) box(px - 1.8 + (k % 2) * 1.4, -0.8 + k * 1.1, k % 2 ? 0.5 : 3.2, k % 2 ? 2 : 0.5, L.plan, false);
      hand(px - 2.2 * f, 3.8);
      const hx = px + Math.sin(t * 4.5) * 1.8;
      const hy = -0.4 + (n - 1) * 1.1;
      stick(hx, hy, f * 1.1, -2.4, N.pen, 0.9);
      hand(hx, hy);
      return true;
    }
    case 'point': {
      // Рука в сторону: «туда, в обход».
      const p = ease(t / 0.25);
      const e = Math.sin(t * 6) * 0.6;
      hand(side ? f * (3 + 6.4 * p + e) : 4 + 5.4 * p + e, 3 - 5 * p);
      hand(side ? -f * 2.4 : -4.8, 4.6);
      return true;
    }
    default:
      // Руки свободны (calm, look): говорит — показывает рукой.
      if (isTalking(c, now)) hand((side ? f * 5 : 6.8) + Math.sin(now * 5 + c.id), 0.4 + Math.sin(now * 6.5 + c.id) * 1.4);
      return true;
  }
}
