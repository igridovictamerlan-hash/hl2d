import { WEAPON_SPRITES, WEAPON_POSE } from '../config/weaponSprites';
import { gunLag, weaponPose, type GunHolder } from './weaponPose';
import { GunSprites, foreShift, type GunState } from './gunModel';
import type { MeleeSwing } from './meleePose';
import { PAWN } from '../config/pawns';

const sprites = new GunSprites(WEAPON_POSE.outline, WEAPON_POSE.outlineWidth, WEAPON_POSE.cacheStep);

/**
 * Оружие в руках пешки (стиль RimWorld): плоская модель сбоку с тёмным контуром, повёрнута за
 * прицелом, влево — отражена; руки — на рукояти и на цевье (у пистолета — обе на рукояти).
 * ox, oy — экранная позиция центра персонажа; s — масштаб вида; hand — цвет рук (перчатки или кожа);
 * swing — дубинка или нож в ударе и блоке; state — затвор, магазин, вспышка.
 */
export function drawWeapon(ctx: CanvasRenderingContext2D, c: GunHolder, ox: number, oy: number, s: number, reloading: boolean, ang: number = c.facing, hand: string | null = null, swing: MeleeSwing | null = null, state?: GunState): void {
  if (!c.weapon) return;
  const sp = WEAPON_SPRITES[c.weapon];
  const pose = weaponPose(c, reloading, ang, swing);
  const k = s * WEAPON_POSE.scale * PAWN.scale;
  const img = sprites.get(c.weapon, k, state);
  const f = k / img.k;
  ctx.save();
  // Поза считается от c.x, c.y (без интерполяции) — переносим её к экранной позиции; ствол с инерцией (визуал веса).
  const lag = swing ? null : gunLag(c);
  ctx.translate(ox + (pose.x - c.x + (lag?.x ?? 0)) * s, oy + (pose.y - c.y + (lag?.y ?? 0)) * s);
  ctx.rotate(pose.ang);
  ctx.scale(f, pose.flip ? -f : f);
  ctx.drawImage(img.cv, -img.ox, -img.oy);
  if (hand) {
    // Руки: кружки с контуром в точках хвата (в единицах холста спрайта).
    const r = WEAPON_POSE.hand * img.k;
    ctx.fillStyle = hand;
    ctx.strokeStyle = WEAPON_POSE.outline;
    ctx.lineWidth = WEAPON_POSE.outlineWidth * img.k;
    ctx.beginPath();
    ctx.arc(sp.grip[0] * img.k, sp.grip[1] * img.k, r, 0, Math.PI * 2);
    if (sp.fore) {
      const fx = (sp.fore[0] + (state ? foreShift(c.weapon, state) : 0)) * img.k;
      ctx.moveTo(fx + r, sp.fore[1] * img.k);
      ctx.arc(fx, sp.fore[1] * img.k, r, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}
