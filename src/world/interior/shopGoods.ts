import { INTERIOR } from '../../config/interiorLook';
import { SUPPLY_LOOK } from '../../config/port';
import type { View } from '../../core/Camera';
import type { ItemId } from '../../config/items';
import type { ShopDisplay, StreetShop } from '../../systems/StreetShops';
import { good, goodColor } from '../PortRenderer';
import { P, shade } from './paint';
import { TS, type Ctx, type Rect } from './model';

const S = INTERIOR.shop;

/** Товар лавки, который сейчас есть, и заполненность полок 0..1. */
function stockOf(sh: StreetShop): { have: ItemId[]; fill: number } {
  let total = 0;
  for (const id of sh.stock) total += sh.shelf.get(id) ?? 0;
  return { have: sh.stock.filter((id) => (sh.shelf.get(id) ?? 0) > 0), fill: sh.cap > 0 ? Math.min(1, total / sh.cap) : 0 };
}

/** Кисть вещей: точка мира → экран, тонкий контур макета. */
function pen(ctx: Ctx, v: View): (x: number, y: number, id: ItemId) => void {
  ctx.lineWidth = P.lw * v.scale;
  ctx.strokeStyle = P.line;
  return (x, y, id) => good(ctx, (x - v.left) * v.scale, (y - v.top) * v.scale, v.scale * S.glyph, id);
}

/** Товар на оборудовании d: на стеллаже у северной стены — рядами лицом, на остальном — сверху, на высоте вещи. */
function goodsOn(ctx: Ctx, v: View, d: ShopDisplay, have: readonly ItemId[], fill: number, k0: number): number {
  const put = pen(ctx, v);
  const horiz = d.w >= d.h;
  const len = horiz ? d.w : d.h;
  const tiles = Math.max(1, Math.round(len / TS));
  const front = horiz && d.face.y >= 0 && S.front.includes(d.kind);
  const rows = front ? S.rows : d.kind === 'gondola' ? [-0.25, 0.25] : [0];
  const per = (front ? S.perRow * rows.length : SUPPLY_LOOK.display[d.kind] ?? 3) * tiles;
  const cols = Math.ceil(per / rows.length);
  const z = S.lift[d.kind] ?? (d.face.y < 0 ? S.low : S.lift.shelf);
  let k = k0;
  for (let i = 0; i < Math.round(per * fill); i++) {
    const along = (horiz ? d.x : d.y) + 1 + ((len - 2) * (Math.floor(i / rows.length) + 0.5)) / cols;
    const row = rows[i % rows.length];
    const id = have[k++ % have.length];
    if (front) put(along, d.y + row, id);
    else {
      const x = horiz ? along : d.x + d.w / 2 + d.w * row;
      const y = (horiz ? d.y + d.h / 2 + d.h * row : along) - z;
      if (d.kind !== 'rail') { put(x, y, id); continue; }
      // Одежда поперёк перекладины: плечи сверху, полы вниз; вдоль боковой стены — плечами к нам.
      const c = goodColor(id);
      const s = v.scale;
      const [w, h] = horiz ? S.coat : [S.coat[1], S.coat[0]];
      const [sx, sy] = [(x - v.left) * s, (y - v.top) * s];
      ctx.beginPath(); ctx.rect(sx - (w / 2) * s, sy, w * s, (h / 2 + S.coat[2]) * s); ctx.fillStyle = shade(c, -0.25); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.roundRect(sx - (w / 2) * s, sy - (h / 2) * s, w * s, h * s, s); ctx.fillStyle = c; ctx.fill(); ctx.stroke();
    }
  }
  return k;
}

/** Лавка на макете: стеллаж за продавцом и весь товар — по запасу. */
export function drawShop(ctx: Ctx, v: View, sh: StreetShop): void {
  const { have, fill } = stockOf(sh);
  const s = v.scale;
  const box = (x: number, y: number, w: number, h: number, c: string) => {
    ctx.fillStyle = c; ctx.beginPath(); ctx.rect((x - v.left) * s, (y - v.top) * s, w * s, h * s); ctx.fill(); ctx.stroke();
  };
  ctx.lineWidth = P.lw * s;
  ctx.strokeStyle = P.line;
  const { x: dx, y: dy } = sh.rackDir;
  const I = INTERIOR.inset;
  const R = S.rack;
  const slots: [number, number][] = [];
  const wood = P.wood[0];
  for (const t of sh.rack) {
    const x = t.x - TS / 2;
    const y = t.y - TS / 2;
    if (dy < 0) {
      // На северной стене — полки лицом.
      box(x, y - R.top, TS, R.h, P.back);
      box(x, y - R.top, TS, 1.6, wood);
      for (const r of R.rows) { box(x, y + r, TS, 0.9, wood); for (let k = 0; k < 3; k++) slots.push([x + 3 + k * 5, y + r - 2.4]); }
    } else {
      const z = dy > 0 ? S.low : R.z;
      const [bx, by, bw, bh] = dx ? [dx < 0 ? x - I.side + 0.5 : x + TS + I.side - R.d - 0.5, y, R.d, TS] : [x, y + TS + I.south - R.d - 0.5, TS, R.d];
      box(bx, by + bh - z, bw, z, shade(wood, -0.26));
      box(bx, by - z, bw, bh, wood);
      for (let k = 0; k < 6; k++) slots.push(dx ? [bx + (k & 1 ? 6.8 : 2.4), by - z + 2.8 + (k >> 1) * 5] : [bx + 3 + (k % 3) * 5, by - z + (k > 2 ? 6.6 : 2.6)]);
    }
  }
  const put = pen(ctx, v);
  let n = 0;
  for (const id of sh.stock) for (let k = sh.shelf.get(id) ?? 0; k > 0 && n < slots.length; k--) put(slots[n][0], slots[n++][1], id);
  if (have.length) for (let i = 0, k = 0; i < sh.displays.length; i++) k = goodsOn(ctx, v, sh.displays[i], have, fill, k);
}

/** Товар одного прилавка — ещё раз поверх него, когда он закрывает продавца. */
export function drawGoodsAt(ctx: Ctx, v: View, sh: StreetShop, r: Rect): void {
  const { have, fill } = stockOf(sh);
  if (!have.length) return;
  for (let i = 0, k = 0; i < sh.displays.length; i++) {
    const d = sh.displays[i];
    if (Math.abs(d.x + d.w / 2 - r.x - r.w / 2) < 4 && Math.abs(d.y + d.h / 2 - r.y - r.h / 2) < 10) k = goodsOn(ctx, v, d, have, fill, k);
    else k += 1;
  }
}
