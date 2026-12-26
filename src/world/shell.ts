import { RENDER } from '../config/render';
import type { WeaponId } from '../config/items';
import { WEAPONS } from '../config/items';

/** Гильза (config/render.ts particles.casing.shells) в осях холста: своего размера и цвета у каждого класса оружия. */
export function drawShell(ctx: CanvasRenderingContext2D, gun: WeaponId | undefined, s: number): void {
  const C = RENDER.particles.casing.shells;
  const [len, wide, color, rim] = (gun && C[WEAPONS[gun].class]) || C.rifle!;
  ctx.fillStyle = color;
  ctx.fillRect((-len / 2) * s, (-wide / 2) * s, len * s, wide * s);
  ctx.fillStyle = rim;
  ctx.fillRect((-len / 2) * s, (-wide / 2) * s, len * 0.3 * s, wide * s);
}
