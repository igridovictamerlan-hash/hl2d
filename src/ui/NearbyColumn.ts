import type { NearbyItem, NearbySource } from '../systems/GroundItems';
import { GROUND } from '../config/ground';
import { HUD } from '../config/hud';
import { ITEMS, WEAPONS, type WeaponId } from '../config/items';
import { drawGunIcon, drawIcon, iconOf } from './icons';
import { cell, clipped, text, wrap, type Hit } from './paper';

/** Действия с вещью рядом (Game → systems/GroundItems). */
export interface NearbyHost {
  takeNear(src: NearbySource, item: NearbyItem, qty: number): void;
  takeAllNear(src: NearbySource): void;
  wearNear(src: NearbySource, item: NearbyItem): void;
}

const KIND: Record<string, string> = { food: 'еда', medical: 'лечение', weapon: 'оружие', ammo: 'патроны', tool: 'инструмент', gear: 'одежда', misc: '' };

/** Коротко, чем вещь полезна: броня, ячейки, лечение. */
function useful(id: NearbyItem['id']): string {
  const d = ITEMS[id];
  const g = d.gear;
  if (g?.capacity) return `+${g.capacity} ячейки`;
  const armor = Math.max(g?.head ?? 0, g?.torso ?? 0);
  if (armor > 0) return `броня ${Math.round(armor * 100)}%`;
  if (d.heal) return `лечит ${d.heal}`;
  return KIND[d.kind] ?? '';
}

/**
 * Правая колонка инвентаря «Рядом»: тела и вещи на земле списком — иконка, название, польза, число, как во вкладке
 * «Снаряжение» RimWorld. Клик — взять одну строку, ПКМ — надеть сразу, «взять всё» — у каждого тела своё. Список
 * длиннее колонки — колесо мыши или стрелки.
 */
export class NearbyColumn {
  private scroll = 0;
  private over = 0;

  constructor(private readonly host: NearbyHost) {}

  reset(): void {
    this.scroll = 0;
  }

  wheel(dy: number): void {
    this.scroll = Math.max(0, Math.min(this.over, this.scroll + Math.sign(dy) * HUD.inventory.near.row * 2));
  }

  /** Подпись состояния — перерисовать, когда изменилась. */
  key(list: readonly NearbySource[]): string {
    return `${this.scroll}|${list.map((s) => `${s.key}${s.locked ? '!' : ''}${s.note.length}:${s.items.map((i) => `${i.id}${i.qty}${i.worn ? 'w' : ''}`).join(',')}`).join(';')}`;
  }

  /** Палец ведёт список: сдвиг, px панели. */
  pan(dy: number): void {
    this.scroll = Math.max(0, Math.min(this.over, this.scroll - dy));
  }

  draw(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, list: readonly NearbySource[], hover: Hit | null, press: string, touch: boolean, target: boolean): Hit[] {
    const C = HUD.inventory.colors;
    const N = HUD.inventory.near;
    const Z = touch ? N.touch : N;
    const hits: Hit[] = [];
    cell(ctx, x, y, w, h, '', null, target, C.slotEmpty);
    if (!list.length) {
      text(ctx, GROUND.text.empty, x + w / 2, y + h / 2 - 12, 13, C.textDim, 'center', 700);
      text(ctx, GROUND.text.hint, x + w / 2, y + h / 2 + 10, 11, C.textDim, 'center', 600);
      this.over = this.scroll = 0;
      return hits;
    }
    const pad = 8;
    const top = y + 6;
    const view = h - 12 - Z.foot;
    let full = 0;
    for (const s of list) full += Z.head + (s.note ? N.note : 0) + s.items.length * Z.row + N.gap;
    this.over = Math.max(0, full - view);
    this.scroll = Math.min(this.scroll, this.over);
    /** Видимая часть строки — туда и попадает мышь. */
    const hit = (o: Hit) => {
      const y0 = Math.max(o.y, top);
      const y1 = Math.min(o.y + o.h, top + view);
      if (y1 - y0 > 4) hits.push({ ...o, y: y0, h: y1 - y0 });
    };
    const isHot = (rx: number, ry: number, rh: number) => !!hover && hover.x === rx && hover.y >= ry - 0.5 && hover.y < ry + rh;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + 3, top, w - 6, view);
    ctx.clip();
    let cy = top - this.scroll;
    for (const s of list) {
      const all = !s.locked && s.items.length > 1;
      text(ctx, clipped(ctx, s.title, w - pad * 2 - (all ? N.all + 8 : 0), 12, 800), x + pad, cy + Z.head / 2, 12, C.text, 'left', 800);
      if (all) {
        const bx = x + w - pad - N.all;
        const by = cy + 3;
        const hot = isHot(bx, by, Z.head - 6);
        ctx.fillStyle = hot ? C.selected : C.badge;
        ctx.beginPath();
        ctx.roundRect(bx, by, N.all, Z.head - 6, 4);
        ctx.fill();
        text(ctx, 'взять всё', bx + N.all / 2, by + (Z.head - 6) / 2, 11, hot ? C.ink : C.text, 'center', 800);
        hit({ x: bx, y: by, w: N.all, h: Z.head - 6, title: 'Взять всё', desc: 'Всё, что поместится в рюкзак.', act: `${press} — взять всё`, click: () => this.host.takeAllNear(s) });
      }
      cy += Z.head;
      if (s.note) {
        const lines = wrap(ctx, s.note, w - pad * 2, '600 10px "Segoe UI", Arial, sans-serif').slice(0, 2);
        lines.forEach((l, i) => text(ctx, l, x + pad, cy + 6 + i * 12, 10, s.locked ? C.warn : C.textDim, 'left', 600));
        cy += N.note;
      }
      for (const it of s.items) {
        this.row(ctx, x + pad, cy, w - pad * 2, Z.row - 3, s, it, isHot(x + pad, cy, Z.row));
        const d = ITEMS[it.id];
        const one = it.qty > 1 && !d.gear;
        hit({
          x: x + pad, y: cy, w: w - pad * 2, h: Z.row,
          title: `${d.name}${it.qty > 1 ? ` ×${it.qty}` : ''}`,
          desc: d.desc,
          act: s.locked ? '' : `${press} — взять`,
          altText: s.locked ? '' : touch ? '' : d.gear ? 'ПКМ — надеть сразу' : one ? 'ПКМ — взять одну штуку' : '',
          click: s.locked ? undefined : () => this.host.takeNear(s, it, it.qty),
          alt: s.locked ? undefined : d.gear ? () => this.host.wearNear(s, it) : one ? () => this.host.takeNear(s, it, 1) : undefined,
          drag: s.locked ? undefined : { icon: it.id, bag: () => this.host.takeNear(s, it, it.qty), body: d.gear ? () => this.host.wearNear(s, it) : () => this.host.takeNear(s, it, it.qty) },
        });
        cy += Z.row;
      }
      cy += N.gap;
    }
    ctx.restore();
    // Подвал: стрелки списка или подсказка про выброс.
    const fy = y + h - Z.foot / 2 - 4;
    const ah = Z.foot - 2;
    const aw = touch ? 60 : 36;
    if (this.over > 0) {
      for (const up of [true, false]) {
        const can = up ? this.scroll > 0 : this.scroll < this.over;
        const ax = up ? x + w / 2 - 8 - aw : x + w / 2 + 8;
        const hot = isHot(ax, fy - ah / 2, ah);
        ctx.fillStyle = can ? (hot ? C.selected : C.badge) : C.shade;
        ctx.beginPath();
        ctx.roundRect(ax, fy - ah / 2, aw, ah, 4);
        ctx.fill();
        text(ctx, up ? '▲' : '▼', ax + aw / 2, fy + 1, 12, can ? (hot ? C.ink : C.text) : C.textDim, 'center', 800);
        if (can) hits.push({ x: ax, y: fy - ah / 2, w: aw, h: ah, title: up ? 'Выше' : 'Ниже', desc: touch ? 'Список можно листать пальцем.' : 'Колесо мыши — листать.', act: '', click: () => this.wheel(up ? -1 : 1) });
      }
    } else text(ctx, GROUND.text.hint, x + w / 2, fy, 10, C.textDim, 'center', 600);
    return hits;
  }

  private row(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, s: NearbySource, it: NearbyItem, hot: boolean): void {
    const C = HUD.inventory.colors;
    const N = HUD.inventory.near;
    ctx.globalAlpha = s.locked ? 0.5 : 1;
    ctx.fillStyle = hot ? C.rowHot : C.row;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = C.slot;
    ctx.fillRect(x, y, N.icon, h);
    ctx.lineWidth = 2;
    ctx.strokeStyle = hot && !s.locked ? C.selected : C.line;
    ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
    if (ITEMS[it.id].kind === 'weapon' && WEAPONS[it.id as WeaponId]) drawGunIcon(ctx, it.id as WeaponId, x + N.icon / 2, y + h / 2, N.icon - 8, { maxH: h - 8 });
    else drawIcon(ctx, iconOf(it.id), x + N.icon / 2, y + h / 2, Math.min(h - 6, N.icon - 6) / 64);
    const right = it.qty > 1 ? 34 : 6;
    text(ctx, clipped(ctx, ITEMS[it.id].name, w - N.icon - 8 - right, 12, 700), x + N.icon + 7, y + h * 0.34, 12, C.text, 'left', 700);
    const sub = useful(it.id);
    if (it.worn) text(ctx, sub ? `надето · ${sub}` : 'надето', x + N.icon + 7, y + h * 0.74, 10, C.warn, 'left', 700);
    else if (sub) text(ctx, sub, x + N.icon + 7, y + h * 0.74, 10, C.textDim, 'left', 600);
    if (it.qty > 1) text(ctx, `×${it.qty}`, x + w - 8, y + h / 2, 13, C.text, 'right', 800);
    ctx.globalAlpha = 1;
  }
}
