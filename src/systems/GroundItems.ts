import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Stack } from '../entities/Inventory';
import type { Corpse } from './CombatSystem';
import type { Furnish } from './Furnishings';
import { ITEMS, WEAPONS, type GearId, type GearSlot, type ItemId, type WeaponId } from '../config/items';
import { GROUND } from '../config/ground';
import { cpHas } from '../config/factions';
import { lineOfSight } from '../world/visibility';
import { capacityOf, refreshClothes, wearNow } from './Gear';

/** Вещь на земле: одна стопка на своём месте. */
export interface GroundPile {
  id: ItemId;
  qty: number;
  x: number;
  y: number;
  /** Поворот рисунка. */
  ang: number;
  until: number;
  /** Патронов в магазине выброшенного ствола. */
  mag: number;
}
export type GroundSave = Pick<GroundPile, 'id' | 'qty' | 'x' | 'y' | 'mag'>;

/** Строка окна: вещь рядом. */
export interface NearbyItem {
  id: ItemId;
  qty: number;
  /** Надето на теле. */
  worn: boolean;
  stack: Stack;
}
/** Тело или земля рядом — раздел окна инвентаря. */
export interface NearbySource {
  key: string;
  title: string;
  note: string;
  /** Смотреть можно, брать — нет (оцеплено, не осмотрено). */
  locked: boolean;
  corpse: Corpse | null;
  /** Открытый ящик или шкаф (systems/Furnishings.ts). */
  box?: Furnish;
  items: NearbyItem[];
}

const T = GROUND.text;
const fill = (s: string, n: string | number): string => s.replace('{n}', String(n));
/** «Бинт ×3». */
export const stackName = (id: ItemId, qty: number): string => `${ITEMS[id].name}${qty > 1 ? ` ×${qty}` : ''}`;

/**
 * Вещи на земле, как в RimWorld: выброшенное лежит стопкой на своём месте, взять можно любую вещь по отдельности — и с
 * земли, и с тела. Хватает руками только игрок; NPC обирают тела по-своему (CombatSystem.loot). Случайности мира не
 * трогает: место — по кольцам вокруг ног. Описание — docs/city-life.md.
 */
export class GroundItems {
  readonly list: GroundPile[] = [];

  constructor(private readonly ctx: AiContext) {}

  update(): void {
    if (!this.list.length) return;
    const now = this.ctx.law.now;
    for (let i = this.list.length - 1; i >= 0; i--) if (this.list[i].until < now) this.list.splice(i, 1);
  }

  /** Почему c сейчас не до вещей (мёртв, ранен, проверка, арест); null — можно. */
  refusal(c: Character): string | null {
    if (!c.alive) return T.dead;
    if (c.downed) return T.downed;
    if (c.law.phase !== 'none' && c.law.phase !== 'fleeing') return T.held;
    return c.isPlayer && c.brain ? T.busy : null;
  }

  /** Выбросить из рюкзака или из рук. Возвращает строку для журнала; ok — удалось ли. */
  drop(c: Character, id: ItemId, qty: number): { ok: boolean; text: string } {
    const no = this.refusal(c);
    if (no) return { ok: false, text: no };
    const n = Math.min(qty, c.inventory.count(id));
    if (n <= 0) return { ok: false, text: T.none };
    // Открыт шкаф — убирают в него, а не на пол.
    const box = c.isPlayer ? this.ctx.furnishings?.open : null;
    if (box?.store && box.store.room(id) > 0) {
      if (c.weapon === id && c.inventory.count(id) - n < 1) this.ctx.combat.equip(c, null);
      return this.ctx.furnishings.put(c, id, n)!;
    }
    let mag = 0;
    const gun = WEAPONS[id as WeaponId] ? (id as WeaponId) : null;
    // Последний такой ствол: из рук, патроны магазина — вместе с ним.
    if (gun && c.inventory.count(id) - n < 1) {
      if (c.weapon === gun) this.ctx.combat.equip(c, null);
      mag = c.mags[gun] ?? 0;
      delete c.mags[gun];
    }
    c.inventory.remove(id, n);
    this.place(c, id, n, mag);
    return { ok: true, text: fill(T.dropped, stackName(id, n)) };
  }

  /** Снять надетое и выбросить. */
  dropWorn(c: Character, slot: GearSlot): { ok: boolean; text: string } {
    const no = this.refusal(c);
    if (no) return { ok: false, text: no };
    const id = c.gear[slot];
    if (!id) return { ok: false, text: T.none };
    delete c.gear[slot];
    const over = c.inventory.slots.length - capacityOf(c);
    if (over > 0) {
      c.gear[slot] = id;
      return { ok: false, text: fill(T.noRoom, over) };
    }
    c.inventory.capacity = capacityOf(c);
    refreshClothes(c);
    this.place(c, id, 1, 0);
    return { ok: true, text: fill(T.dropped, ITEMS[id].name) };
  }

  /** Взять стопку (или часть) с земли или тела. */
  take(c: Character, src: NearbySource, item: NearbyItem, qty = item.qty): { ok: boolean; text: string } {
    const no = this.refusal(c) ?? this.lockedText(c, src);
    if (no) return { ok: false, text: no };
    // Чужая заначка — сразу в кошелёк.
    if (item.id === 'cash') {
      const n = Math.min(qty, item.stack.qty);
      if (!this.remove(src, item, n, c)) return { ok: false, text: T.none };
      this.ctx.ledger.pay({ money: n }, c, n, 'burglary');
      if (src.box) this.ctx.furnishings.took(c, src.box, 'cash', n);
      return { ok: true, text: fill(T.took, stackName('cash', n)) };
    }
    const k = Math.min(qty, item.stack.qty, c.inventory.room(item.id));
    if (k <= 0) return { ok: false, text: fill(T.full, ITEMS[item.id].name) };
    if (!this.remove(src, item, k, c)) return { ok: false, text: T.none };
    c.inventory.add(item.id, k);
    if (src.box) this.ctx.furnishings.took(c, src.box, item.id, k);
    return { ok: true, text: fill(T.took, stackName(item.id, k)) };
  }

  /** Взять из раздела всё, что влезет. */
  takeAll(c: Character, src: NearbySource): { ok: boolean; text: string } {
    const got: string[] = [];
    let last = '';
    for (const it of src.items) {
      const n = Math.min(it.qty, c.inventory.room(it.id));
      const r = this.take(c, src, it);
      if (r.ok) got.push(stackName(it.id, n));
      else last = r.text;
    }
    return got.length ? { ok: true, text: `${fill(T.took, got.join(', '))}${last ? ` ${last}` : ''}` } : { ok: false, text: last || T.empty };
  }

  /** Надеть прямо с тела или с земли: снятое — в рюкзак, не влезло — на землю. */
  wear(c: Character, src: NearbySource, item: NearbyItem): { ok: boolean; text: string } {
    const no = this.refusal(c) ?? this.lockedText(c, src);
    if (no) return { ok: false, text: no };
    if (!ITEMS[item.id].gear || !this.remove(src, item, 1, c)) return { ok: false, text: T.none };
    const spill: string[] = [];
    for (const off of wearNow(c, item.id as GearId)) {
      if (c.inventory.add(off, 1) > 0) continue;
      this.place(c, off, 1, 0);
      spill.push(ITEMS[off].name);
    }
    // Рюкзак сменили на меньший — лишнее на землю.
    while (c.inventory.slots.length > c.inventory.capacity) {
      const s = c.inventory.slots.pop()!;
      if (c.weapon === s.id && !c.inventory.has(s.id)) this.ctx.combat.equip(c, null);
      this.place(c, s.id, s.qty, 0);
      spill.push(stackName(s.id, s.qty));
    }
    return { ok: true, text: `${fill(T.wore, ITEMS[item.id].name)}${spill.length ? ` ${fill(T.spilled, spill.join(', '))}` : ''}` };
  }

  /** Ближайшая вещь под ногами, что влезет в рюкзак (E); full — ближайшая из тех, что не влезут. */
  nearest(c: Character, full = false): GroundPile | null {
    let best: GroundPile | null = null;
    let bd: number = GROUND.pick;
    for (const p of this.list) {
      const d = Math.hypot(p.x - c.x, p.y - c.y);
      if (d < bd && c.inventory.room(p.id) > 0 !== full && lineOfSight(this.ctx.map, c.x, c.y, p.x, p.y)) {
        bd = d;
        best = p;
      }
    }
    return best;
  }

  /** Подобрать стопку с земли (E). */
  pick(c: Character, p: GroundPile): string {
    const src = this.ground(c);
    const it = src?.items.find((i) => i.stack === p);
    return src && it ? this.take(c, src, it).text : T.none;
  }

  /** Что рядом с c: тела (ближние первыми), затем земля. */
  around(c: Character): NearbySource[] {
    const { ctx } = this;
    const out: NearbySource[] = [];
    const box = c.isPlayer ? ctx.furnishings?.open : null;
    if (box?.store) {
      const items = box.store.slots.map((s) => ({ id: s.id, qty: s.qty, worn: false, stack: s }));
      out.push({ key: `f${box.id}`, ...ctx.furnishings.title(c, box), locked: false, corpse: null, box, items });
    }
    const near = ctx.combat.corpses
      .map((k) => ({ k, d: Math.hypot(k.x - c.x, k.y - c.y) }))
      .filter((o) => o.d < GROUND.reach && !o.k.burning && lineOfSight(ctx.map, c.x, c.y, o.k.x, o.k.y))
      .sort((a, b) => a.d - b.d);
    for (const { k } of near) {
      const left: Partial<Record<string, number>> = {};
      for (const id of Object.values(k.dress?.worn ?? {})) if (id) left[id] = (left[id] ?? 0) + 1;
      const src: NearbySource = {
        key: `b${k.pid}:${k.t}`,
        title: fill(T.body, k.name),
        note: k.ruined ? T.ruined : '',
        locked: false,
        corpse: k,
        // Надетое — первым: шлем и броню видно сразу.
        items: k.loot.filter((s) => s.qty > 0).map((s) => {
          const worn = (left[s.id] ?? 0) > 0;
          if (worn) left[s.id]!--;
          return { id: s.id, qty: s.qty, worn, stack: s };
        }).sort((a, b) => Number(b.worn) - Number(a.worn)),
      };
      const no = this.lockedText(c, src);
      if (no) {
        src.locked = true;
        src.note = no;
      }
      if (src.items.length || src.note) out.push(src);
    }
    const g = this.ground(c);
    if (g) out.push(g);
    return out;
  }

  private ground(c: Character): NearbySource | null {
    const items: NearbyItem[] = [];
    for (const p of this.list) {
      if (Math.hypot(p.x - c.x, p.y - c.y) >= GROUND.reach || !lineOfSight(this.ctx.map, c.x, c.y, p.x, p.y)) continue;
      items.push({ id: p.id, qty: p.qty, worn: false, stack: p });
    }
    return items.length ? { key: 'ground', title: T.ground, note: '', locked: false, corpse: null, items } : null;
  }

  private lockedText(c: Character, src: NearbySource): string | null {
    const k = src.corpse;
    if (!k) return null;
    if (this.ctx.war?.scenes.sealed(k, c)) return T.sealed;
    return cpHas(c, 'investigate') && !k.scanned ? T.unscanned : null;
  }

  /** Убрать k штук из источника; false — вещи там уже нет. */
  private remove(src: NearbySource, it: NearbyItem, k: number, c: Character): boolean {
    if (src.corpse) return this.ctx.combat.unload(src.corpse, it.stack, k);
    if (src.box) return src.box.store?.slots.includes(it.stack) === true && src.box.store.remove(it.id, k);
    const p = it.stack as GroundPile;
    const i = this.list.indexOf(p);
    if (i < 0 || p.qty < k) return false;
    p.qty -= k;
    // Ствол поднят с тем, что было в магазине (свой такой же уже есть — патроны в нём не трогаем).
    const gun = WEAPONS[p.id as WeaponId] ? (p.id as WeaponId) : null;
    if (gun && p.mag && c.mags[gun] === undefined && c.weapon !== gun) c.mags[gun] = p.mag;
    if (p.qty <= 0) this.list.splice(i, 1);
    return true;
  }

  /** Положить у ног: к такой же стопке, иначе на свободное место перед c. */
  place(c: Character, id: ItemId, qty: number, mag: number): void {
    const until = this.ctx.law.now + GROUND.life;
    const max = ITEMS[id].stack;
    let left = qty;
    if (!mag) {
      for (const p of this.list) {
        if (left <= 0) break;
        if (p.id !== id || p.mag || p.qty >= max || Math.hypot(p.x - c.x, p.y - c.y) >= GROUND.reach) continue;
        const k = Math.min(left, max - p.qty);
        p.qty += k;
        p.until = until;
        left -= k;
      }
    }
    while (left > 0) {
      const k = Math.min(left, max);
      const at = this.spot(c);
      this.list.push({ id, qty: k, x: at.x, y: at.y, ang: ((Math.round(at.x * 7 + at.y * 13) % 9) - 4) * 0.09, until, mag });
      left -= k;
    }
    while (this.list.length > GROUND.max) this.list.shift();
  }

  /** Свободное место: по кольцам, начиная с того, куда c смотрит; не в стене и не за ней. */
  private spot(c: Character): { x: number; y: number } {
    const { map } = this.ctx;
    const ts = map.tileSize;
    for (const r of GROUND.rings) {
      for (let i = 0; i < GROUND.spots; i++) {
        const a = c.facing + ((i % 2 ? -1 : 1) * Math.ceil(i / 2) * Math.PI * 2) / GROUND.spots;
        const x = Math.round(c.x + Math.cos(a) * r);
        const y = Math.round(c.y + Math.sin(a) * r);
        if (map.isSolid(Math.floor(x / ts), Math.floor(y / ts))) continue;
        if (this.list.some((p) => Math.hypot(p.x - x, p.y - y) < GROUND.gap)) continue;
        if (lineOfSight(map, c.x, c.y, x, y)) return { x, y };
      }
    }
    return { x: Math.round(c.x), y: Math.round(c.y) };
  }

  /** В сохранение: выброшенное не пропадает при перезапуске. */
  save(): GroundSave[] {
    return this.list.map((p) => ({ id: p.id, qty: p.qty, x: p.x, y: p.y, mag: p.mag }));
  }

  restore(list: readonly GroundSave[] | undefined): void {
    this.list.length = 0;
    const until = this.ctx.law.now + GROUND.life;
    for (const p of list ?? []) {
      if (!(p.id in ITEMS) || !(p.qty > 0) || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      this.list.push({ id: p.id, qty: Math.min(Math.floor(p.qty), ITEMS[p.id].stack), x: p.x, y: p.y, ang: 0, until, mag: Math.max(0, Math.floor(p.mag) || 0) });
      if (this.list.length >= GROUND.max) break;
    }
  }
}
