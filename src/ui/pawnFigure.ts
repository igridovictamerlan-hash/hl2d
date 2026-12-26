import type { GunHolder } from '../entities/weaponPose';
import type { WeaponId } from '../config/items';
import { drawPawn, handColor, type PawnDir, type PawnLook } from '../entities/PawnRenderer';
import { drawWeapon } from '../entities/WeaponRenderer';
import { drawFeet } from '../entities/EntityRenderer';
import { PAWN } from '../config/pawns';
import { isPixelStyle } from '../entities/pixel/pawnStyle';
import { PIXEL } from '../config/pixelPawns';
import { drawPixelFrame, newFrame } from '../entities/pixel/pixelPawn';
import { gunStance } from '../entities/pixel/gunStance';
import { pixelSpecOf, type PixelSpec } from '../entities/pixel/pixelSpec';
import { paintUpper } from '../entities/pixel/pixelBody';
import { bbox } from '../entities/pixel/pixelSprites';
import { cpThin } from '../entities/pixel/cpGear';

/** Куда пешка держит ствол, стоя лицом в сторону dir (как в игре: ствол — по взгляду). */
const HOLD: Record<PawnDir, number> = { E: 0, S: Math.PI / 2, W: Math.PI, N: -Math.PI / 2 };

/** «Манекен» в начале координат: стоит и держит ствол — позу оружия берут от персонажа. */
export function mannequin(weapon: WeaponId | null, facing: number): GunHolder {
  return { x: 0, y: 0, weapon, facing, recoil: 0, kick: 0, lowered: 0, sway: 0, gaitAx: 0, gaitAy: 0 };
}

/**
 * Пешка с оружием в руках для интерфейса (инвентарь, портрет) — теми же функциями, что на карте:
 * ступни, ствол за спиной (смотрит от нас) или в руках, руки на рукояти и цевье.
 * (x, groundY) — точка у ног, ps — масштаб пешки (px экрана на единицу модели); room — сколько px свободно над
 * землёй: кто не помещается (антенна, поднятый щиток каски), рисуется мельче, чтобы рамка его не срезала.
 */
export function drawPawnFigure(ctx: CanvasRenderingContext2D, look: PawnLook, weapon: WeaponId | null, x: number, groundY: number, ps: number, dir: PawnDir, reloading = false, room = Infinity): void {
  if (isPixelStyle()) {
    drawPixelFigure(ctx, look, weapon, x, groundY, ps, dir, reloading, room);
    return;
  }
  const footY = PAWN.walk.foot.y * ps;
  const y = groundY - footY;
  ctx.save();
  ctx.translate(x, groundY);
  drawFeet(ctx, dir, look, ps, null, 0);
  ctx.restore();
  const hold = HOLD[dir];
  const dummy = mannequin(weapon, hold);
  const s = ps / PAWN.scale;
  const hand = weapon ? handColor(look) : null;
  if (weapon && dir === 'N') drawWeapon(ctx, dummy, x, y, s, reloading, hold, hand);
  drawPawn(ctx, look, x, y, ps, dir);
  if (weapon && dir !== 'N') drawWeapon(ctx, dummy, x, y, s, reloading, hold, hand);
}

/** Верхняя строка фигуры — самая высокая со всех сторон, с контуром и антеннами: при повороте размер не прыгает. */
const tops = new WeakMap<PixelSpec, number>();
function topOf(sp: PixelSpec): number {
  let top = tops.get(sp);
  if (top === undefined) {
    top = PIXEL.ground;
    for (const dir of ['S', 'E', 'N'] as const) {
      const box = bbox(paintUpper(sp, dir));
      top = Math.min(top, box ? box[1] - PIXEL.grid.oy - 1 : top, ...cpThin(sp, dir).map((p) => p[1]));
    }
    tops.set(sp, top);
  }
  return top;
}

const fig = newFrame();
/** Пиксельная пешка для интерфейса: подошвы на groundY, ствол — по взгляду (смотрит от нас — за спиной). */
function drawPixelFigure(ctx: CanvasRenderingContext2D, look: PawnLook, weapon: WeaponId | null, x: number, groundY: number, ps: number, dir: PawnDir, reloading: boolean, room: number): void {
  const s = Math.min(ps / PAWN.scale, room / ((PIXEL.ground - topOf(pixelSpecOf(look))) * PIXEL.unit));
  fig.dir = dir;
  fig.blink = false;
  fig.gun = null;
  fig.reload = false;
  if (weapon) {
    const hold = HOLD[dir];
    fig.gun = gunStance(mannequin(weapon, hold), hold, dir, 0, null, null, reloading ? 0.5 : -1);
  }
  drawPixelFrame(ctx, look, fig, x, groundY - PIXEL.footY * s, s, false);
}
