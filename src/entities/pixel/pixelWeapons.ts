/**
 * Оружие пиксельных пешек: те же модели (config/gunModels.ts), что в инвентаре и у фасолин, но мельче (по руке пиксельной
 * пешки, PIXEL.weapon.scale) и с тонким контуром — чётко видно, что в руках. Модель рисуется в холст один раз на ствол,
 * шаг масштаба и состояние (entities/gunModel.ts), на экран — с поворотом за прицелом (плавно, без шагов угла). Руки — на
 * рукояти и цевье модели.
 */
import type { WeaponId } from '../../config/items';
import { WEAPON_POSE } from '../../config/weaponSprites';
import { PAWN } from '../../config/pawns';
import { PIXEL } from '../../config/pixelPawns';
import { GunSprites, type GunState } from '../gunModel';

/** Пиксель силуэта на единицу модели оружия. */
export const GUN_FIG = (WEAPON_POSE.scale * PAWN.scale * PIXEL.weapon.scale) / PIXEL.unit;

const sprites = new GunSprites(PIXEL.weapon.ink, PIXEL.weapon.outline, PIXEL.weapon.cacheStep);

/**
 * Ствол на экране: (x, y) — точка модели (0, 0) в координатах холста, ang — угол, flip — отражён (целится влево),
 * k — px холста на пиксель силуэта, len — длина модели на экране (вдоль взгляда на нас и от нас — короче), state — затвор,
 * магазин, вспышка. Поверх текущего преобразования холста (интерфейс масштабирован под экран) — вызывающий обрамляет
 * save/restore.
 */
export function drawGun(ctx: CanvasRenderingContext2D, id: WeaponId, x: number, y: number, ang: number, flip: boolean, k: number, len = 1, state?: GunState): void {
  const mk = GUN_FIG * k;
  const img = sprites.get(id, mk, state);
  const f = mk / img.k;
  const c = Math.cos(ang) * f;
  const s = Math.sin(ang) * f;
  const fy = flip ? -1 : 1;
  ctx.transform(c * len, s * len, -s * fy, c * fy, x, y);
  ctx.drawImage(img.cv, -img.ox, -img.oy);
}

/** Точка модели (единицы WEAPON_SPRITES) в координатах силуэта при точке (0, 0) модели в (x, y), угле и отражении. */
export function gunPoint(p: readonly [number, number], x: number, y: number, ang: number, flip: boolean, len = 1): [number, number] {
  const lx = p[0] * GUN_FIG * len;
  const ly = p[1] * GUN_FIG * (flip ? -1 : 1);
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  return [x + lx * c - ly * s, y + lx * s + ly * c];
}
