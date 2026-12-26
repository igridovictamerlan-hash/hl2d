import type { GroundItems } from '../systems/GroundItems';
import type { View } from '../core/Camera';
import { ITEMS, WEAPONS, type WeaponId } from '../config/items';
import { GROUND } from '../config/ground';
import { drawGunIcon, drawIcon, iconOf } from '../ui/icons';

const V = GROUND.view;
const PAD = 3;

/**
 * Выброшенные вещи на земле: та же иконка, что в инвентаре (ствол — моделью), с тенью и числом в стопке. Рисунок вещи
 * готовится раз на масштаб и дальше копируется.
 */
export class GroundView {
  private readonly sprites = new Map<string, HTMLCanvasElement>();
  private scale = -1;

  draw(ctx: CanvasRenderingContext2D, v: View, ground: GroundItems): void {
    if (!ground.list.length) return;
    const s = v.scale;
    if (s !== this.scale) {
      this.scale = s;
      this.sprites.clear();
    }
    for (const p of ground.list) {
      const x = Math.round((p.x - v.left) * s);
      const y = Math.round((p.y - v.top) * s);
      if (x < -40 || y < -40 || x > v.width + 40 || y > v.height + 40) continue;
      const w = this.sprite(p.id, s);
      ctx.fillStyle = V.shadow;
      ctx.beginPath();
      ctx.ellipse(x, y + w.height * 0.22, w.width * 0.36, Math.max(2, w.height * 0.16), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(p.ang);
      ctx.drawImage(w, -w.width / 2, -w.height / 2);
      ctx.restore();
      if (p.qty > 1) this.count(ctx, `×${p.qty}`, x, y + V.icon * 0.62 * s, s);
    }
  }

  private count(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, s: number): void {
    const px = Math.max(9, Math.round(V.count * s));
    ctx.font = `700 ${px}px "PT Sans", "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = Math.ceil(ctx.measureText(text).width) + 6;
    ctx.fillStyle = V.textBack;
    ctx.fillRect(Math.round(x - w / 2), Math.round(y - px * 0.6), w, Math.round(px * 1.2));
    ctx.fillStyle = V.text;
    ctx.fillText(text, x, y);
  }

  private sprite(id: GroundItems['list'][number]['id'], s: number): HTMLCanvasElement {
    let cv = this.sprites.get(id);
    if (cv) return cv;
    cv = document.createElement('canvas');
    const gun = ITEMS[id].kind === 'weapon' ? WEAPONS[id as WeaponId] : null;
    const short = !!gun && (gun.class === 'pistol' || gun.class === 'magnum' || gun.class === 'blade' || gun.class === 'melee');
    const len = Math.round((gun ? (short ? V.gun * 0.75 : V.longGun) : V.icon) * s);
    cv.width = len + PAD * 2;
    cv.height = Math.round((gun ? len * 0.6 : len) + PAD * 2);
    const c = cv.getContext('2d')!;
    if (gun) drawGunIcon(c, id as WeaponId, cv.width / 2, cv.height / 2, len, { maxH: cv.height - PAD * 2 });
    else drawIcon(c, iconOf(id), cv.width / 2, cv.height / 2, len / 64);
    this.sprites.set(id, cv);
    return cv;
  }
}
