import type { Character } from '../entities/Character';
import type { Stack } from '../entities/Inventory';
import { ITEMS, type GearId, type GearSlot, type GearZone, type ItemId } from '../config/items';
import { ECONOMY } from '../config/economy';
import { CLOTHES, CLOTH_SLOTS, type ClothSlot, type ClothesLook, type ClothTier } from '../config/clothes';
import { AGENT_PIECES, CP_KITS, UNIFORM_PIECES, kitFrom, type KitLook, type UniformId } from '../config/uniforms';
import type { CpUnitId } from '../config/factions';
import { cpKitIds } from '../entities/agentKit';
import { lookSeed } from '../entities/lookSeed';

const TIERS: readonly ClothTier[] = ['poor', 'middle', 'rich'];
/** Порядок сборки комплекта: низ, верх, шея, убор, обувь (поношенность — от верха поверх низа). */
const ORDER: readonly ClothSlot[] = ['top', 'outer', 'neck', 'hat', 'feet'];

/** Надета ли в слоте гражданская вещь (не часть формы). */
function civil(id: GearId | undefined): id is GearId {
  return !!id && !!ITEMS[id].gear?.cloth;
}

/**
 * Комплект пешки из надетой одежды (низ и/или верх; без них — undefined: одежда фракции или форма). Достаток комплекта
 * — по низу, иначе по верху. Поношенность складывается (заплаты, дыры, пятна — что больше). Части формы (KitLook) сюда
 * не входят. bare — и без низа и верха, если надето что-то ещё (убор, шея, обувь поверх формы): комплект с `bare`.
 */
export function clothesOf(gear: Character['gear'], bare = false): ClothesLook | undefined {
  const top = civil(gear.top) ? gear.top : undefined;
  const out = civil(gear.outer) ? gear.outer : undefined;
  if (!top && !out && (!bare || !CLOTH_SLOTS.some((s) => civil(gear[s])))) return undefined;
  const base = top ?? out;
  const look: ClothesLook = { tier: base ? ITEMS[base].gear?.tier ?? 'middle' : 'middle', top: 'tee', topColor: CLOTHES.defaultTop };
  if (!base) look.bare = true;
  else if (!top) look.noTop = true;
  for (const slot of ORDER) {
    const id = gear[slot];
    const piece = civil(id) ? ITEMS[id].gear?.cloth : undefined;
    if (!piece) continue;
    const { patches, holes, stains, ...rest } = piece;
    Object.assign(look, rest);
    if (patches) look.patches = [...(look.patches ?? []), ...patches];
    if (holes) look.holes = Math.max(look.holes ?? 0, holes);
    if (stains) look.stains = Math.max(look.stains ?? 0, stains);
  }
  return look;
}

/** Порядок сборки формы: рубаха, броня, шинель, шея, убор, шлем (поверх убора), лицо, спина. */
const KIT_ORDER = ['top', 'torso', 'outer', 'neck', 'hat', 'head', 'face', 'back'] as const;

/** Комплект формы из надетых частей (config/uniforms.ts) или null. */
export function kitOf(gear: Character['gear']): KitLook | null {
  const ids: GearId[] = [];
  for (const s of KIT_ORDER) {
    const id = gear[s];
    if (id && ITEMS[id].gear?.kit) ids.push(id);
  }
  return ids.length ? kitFrom(ids) : null;
}

/** Часть формы? */
export function isUniform(id: GearId): boolean {
  return id in UNIFORM_PIECES;
}

/** Ключ внешности надетого — для кэша спрайтов. */
function gearKey(gear: Character['gear']): string {
  return Object.keys(gear).sort().map((s) => gear[s as GearSlot]).join('|');
}

/** Пересобрать комплект пешки после смены одежды (Character.clothes, форма и ключ кэша спрайтов — по всем слотам). */
export function refreshClothes(c: Character): void {
  c.clothes = clothesOf(c.gear) ?? null;
  c.trinkets = c.clothes ? null : clothesOf(c.gear, true) ?? null;
  c.kit = kitOf(c.gear);
  c.clothesKey = c.clothes || c.trinkets || c.kit ? gearKey(c.gear) : '';
  c.undress = c.gear.top ? null : underwear(c.gear);
}

/** Без своего низа: исподнее, поверх — что надето. */
function underwear(gear: Character['gear']): ClothesLook {
  const U = CLOTHES.underwear;
  const over = clothesOf(gear, true);
  return over ? { ...over, bare: false, noTop: false, top: U.top, topColor: U.topColor, pants: U.pants } : { ...U };
}

const NO_ZONES: readonly GearZone[] = [];

/** Зоны головы вещи (config/items.ts GEAR.zones). */
export function zonesOf(id: GearId): readonly GearZone[] {
  return ITEMS[id].gear?.zones ?? NO_ZONES;
}

/**
 * Какие ещё слоты освободить, чтобы надеть вещь: те, где надетое занимает ту же зону головы (шляпа — под шлем не
 * надеть, противогаз — под закрытый шлем, платок на лице — с противогазом). Свой слот вещи не в счёте: там и так замена.
 */
export function clashes(gear: Character['gear'], id: GearId): GearSlot[] {
  const want = zonesOf(id);
  if (!want.length) return [];
  const own = ITEMS[id].gear?.slot;
  const out: GearSlot[] = [];
  for (const s of Object.keys(gear) as GearSlot[]) {
    const on = gear[s];
    if (!on || s === own) continue;
    if (zonesOf(on).some((z) => want.includes(z))) out.push(s);
  }
  return out;
}

/**
 * Надеть в слот без инвентаря: что было в слоте и что мешает (clashes) — снято и возвращено (куда девать — решает
 * вызывающий: в рюкзак, на пол или в никуда).
 */
function putOn(c: Character, id: GearId): GearId[] {
  const slot = ITEMS[id].gear!.slot;
  const off: GearId[] = [];
  for (const s of clashes(c.gear, id)) {
    off.push(c.gear[s]!);
    delete c.gear[s];
  }
  const prev = c.gear[slot];
  if (prev) off.push(prev);
  c.gear[slot] = id;
  return off;
}

/**
 * Разложить надетое без пересечений (загрузка сохранения, старые наряды): по порядку слотов вещь, что занимает уже
 * занятую зону, снимается. Возвращает снятое.
 */
export function settleGear(c: Character): GearId[] {
  const kept: Character['gear'] = {};
  const off: GearId[] = [];
  for (const s of Object.keys(c.gear) as GearSlot[]) {
    const id = c.gear[s];
    if (!id) continue;
    if (clashes(kept, id).length) off.push(id);
    else kept[s] = id;
  }
  c.gear = kept;
  return off;
}

/** Надеть части формы в свои слоты; вещь, занимавшая слот или мешающая (clashes), — в инвентарь (нет места — пропадает). */
export function dressPieces(c: Character, ids: readonly GearId[]): void {
  for (const id of ids) {
    if (c.gear[ITEMS[id].gear!.slot] === id) continue;
    const off = putOn(c, id);
    c.inventory.capacity = capacityOf(c);
    for (const prev of off) c.inventory.add(prev, 1);
  }
  c.inventory.capacity = capacityOf(c);
  refreshClothes(c);
}

/**
 * Выдать форму по частям (игроку ВС при назначении и повышении, бойцу армии сопротивления — по профессии): прежние
 * части формы сняты (в никуда), новые — в свои слоты; гражданская вещь из занятого слота уходит в инвентарь.
 */
export function issueKit(c: Character, key: string, ids: readonly GearId[]): void {
  for (const s of Object.keys(c.gear) as GearSlot[]) {
    const id = c.gear[s];
    if (id && isUniform(id)) delete c.gear[s];
  }
  c.kitUnit = key;
  dressPieces(c, ids);
}

/** Форма юнита ВС (следователю — его набор по внешности). */
export function issueUniform(c: Character, unit: CpUnitId): void {
  issueKit(c, unit, cpKitIds(unit, lookSeed(c.pid)));
}

/** Части формы ВС, по которым узнают стражника: рубаха или броня ВС и каска, шлем, фуражка или противогаз. */
const CP_BODY = new Set<string>(['un_cp_shirt', 'un_epu_suit', 'un_flak_vest', 'un_light_vest', 'un_flak_vest_ofc', 'un_flak_vest_instr', 'un_recon_armor', 'un_recon_armor_guard', 'un_recon_armor_insp', 'un_recon_armor_qm', 'un_marine_armor']);
const CP_HEAD = new Set<string>(['helmet_cp', 'un_recon_helmet', 'un_recon_helmet_guard', 'un_recon_helmet_qm', 'un_marine_helmet', 'un_peaked_cap', 'un_gasmask']);

/** Плащи следователя: плащ с буквами и его костюм — уже следователь, каска не нужна. */
const AGENT_COATS: readonly string[] = Object.values(AGENT_PIECES.cut);

/**
 * Под кого из ВС сойдёт надетая форма (маскировка из настоящих вещей): нужно хотя бы одна часть на корпус и одна на
 * голову или лицо (следователь — плащ и костюм); юнит — тот, с чьей формой больше всего совпадений. null — за
 * стражника не примут.
 */
export function cpCoverOf(gear: Character['gear']): CpUnitId | null {
  const worn = Object.values(gear).filter((id): id is GearId => !!id && isUniform(id));
  if (!worn.some((id) => CP_BODY.has(id)) || !worn.some((id) => CP_HEAD.has(id))) {
    return gear.top === 'un_agent_suit' && !!gear.outer && AGENT_COATS.includes(gear.outer) ? 'su1' : null;
  }
  let best: CpUnitId | null = null;
  let score = 0;
  for (const [u, ids] of Object.entries(CP_KITS) as [CpUnitId, readonly UniformId[]][]) {
    if (u === 'cdt' || u === 'su1') continue;
    const n = ids.filter((id) => worn.includes(id)).length - (ids.length - worn.length) * 0.01;
    if (n > score) {
      score = n;
      best = u;
    }
  }
  return best;
}

/** Надеть вещь без инвентаря (заселение, покупка NPC): прежняя в этом слоте и мешающие (clashes) выброшены. */
export function dressIn(c: Character, id: GearId): void {
  const g = ITEMS[id].gear;
  if (!g) return;
  putOn(c, id);
  if (g.slot === 'top' || g.slot === 'outer' || g.slot === 'torso') c.bloodyUntil = 0;
  refreshClothes(c);
  // В деле роли — возродится в том же.
  if (c.role) c.role.outfit = CLOTH_SLOTS.map((s) => c.gear[s]).filter((x): x is GearId => !!x);
}

/** Носит ли NPC гражданскую одежду (горожанин без своей одежды профессии). */
export function wearsClothes(c: Character): boolean {
  return c.faction === 'citizen' && (!c.profession || CLOTHES.npc.professions.includes(c.profession));
}

/** Достаток вещи: 0 — бедное, 1 — среднее, 2 — богатое. */
export function tierRank(t: ClothTier | undefined): number {
  return Math.max(0, TIERS.indexOf(t ?? 'middle'));
}

/**
 * Снаряжение: шлем, бронежилет, рюкзак надеваются из инвентаря в слоты пешки (Character.gear) и
 * снимаются обратно. Броня надетого заменяет броню формы роли, если крепче (wounds.armorOf); рюкзак
 * добавляет ячейки инвентаря. Надетое — не в ячейках; при гибели всё остаётся на теле (gearLoot).
 */
export function isGear(id: ItemId): id is GearId {
  return !!ITEMS[id].gear;
}

/** Вместимость инвентаря с учётом рюкзака. */
export function capacityOf(c: Character): number {
  let n = ECONOMY.inventorySlots;
  for (const id of Object.values(c.gear)) if (id) n += ITEMS[id].gear?.capacity ?? 0;
  return n;
}

/** Броня надетого по зонам (0 — ничего). */
export function wornArmor(c: Character): { head: number; torso: number } {
  let head = 0;
  let torso = 0;
  for (const id of Object.values(c.gear)) {
    const g = id ? ITEMS[id].gear : undefined;
    if (!g) continue;
    head = Math.max(head, g.head ?? 0);
    torso = Math.max(torso, g.torso ?? 0);
  }
  return { head, torso };
}

/**
 * Надеть предмет из инвентаря; что было в слоте и что мешает (clashes: шляпа под шлем, противогаз под закрытый
 * шлем) — в инвентарь, снятое — в off. null — удалось, иначе причина (ничего не меняется).
 */
export function wear(c: Character, id: GearId, off?: GearId[]): string | null {
  const g = ITEMS[id].gear;
  if (!g) return 'Это не надеть.';
  if (!c.inventory.has(id)) return 'Этого нет в инвентаре.';
  const before = { ...c.gear };
  c.inventory.remove(id, 1);
  const taken = putOn(c, id);
  c.inventory.capacity = capacityOf(c);
  const stored: GearId[] = [];
  for (const prev of taken) {
    if (c.inventory.add(prev, 1) < 1) {
      // Некуда убрать — вернуть как было.
      for (const s of stored) c.inventory.remove(s, 1);
      c.gear = before;
      c.inventory.capacity = capacityOf(c);
      c.inventory.add(id, 1);
      return taken.length > 1 ? `Некуда убрать: ${taken.map((t) => ITEMS[t].name).join(', ')}.` : 'Некуда убрать то, что надето сейчас.';
    }
    stored.push(prev);
  }
  if (off) off.push(...taken.filter((t) => ITEMS[t].gear!.slot !== g.slot));
  // Свежая одежда на корпус: кровь с прежней смыта (Character.bloodyUntil — по часам закона).
  if (g.slot === 'torso' || g.slot === 'top' || g.slot === 'outer') c.bloodyUntil = 0;
  refreshClothes(c);
  return null;
}

/** Надеть сразу, минуя рюкзак (с тела, с земли — GroundItems.wear). Возвращает снятое: куда его деть, решает вызывающий. */
export function wearNow(c: Character, id: GearId): GearId[] {
  const off = putOn(c, id);
  c.inventory.capacity = capacityOf(c);
  const { slot } = ITEMS[id].gear!;
  if (slot === 'torso' || slot === 'top' || slot === 'outer') c.bloodyUntil = 0;
  refreshClothes(c);
  return off;
}

/** Снять из слота в инвентарь. Рюкзак не снять, если без него вещи не помещаются. */
export function takeOff(c: Character, slot: GearSlot): string | null {
  const id = c.gear[slot];
  if (!id) return 'Ничего не надето.';
  delete c.gear[slot];
  const cap = capacityOf(c);
  if (c.inventory.slots.length + 1 > cap) {
    c.gear[slot] = id;
    return 'Не помещается: освободите ячейку.';
  }
  c.inventory.capacity = cap;
  c.inventory.add(id, 1);
  refreshClothes(c);
  return null;
}

/** Одежда тела (Corpse.dress): что на нём ещё надето и сколько вещей с него сняли. */
export interface BodyGear {
  worn: Character['gear'];
  /** Все части формы — вещи в луте (иначе форма роли на теле нарисована, но негодная). */
  full: boolean;
  /** Низ снят — тело в исподнем. */
  bare: boolean;
  /** Сколько надетого сняли: рисунок тела пересобирается (entities/corpseLook.ts). */
  taken: number;
}

/** С тела сняли вещь id: из надетого убрать; то, что лежало в карманах, рисунка не меняет. */
export function stripBody(k: BodyGear, id: ItemId): void {
  const slot = ITEMS[id].gear?.slot;
  if (!slot || k.worn[slot] !== id) return;
  delete k.worn[slot];
  if (slot === 'top') k.bare = true;
  k.taken++;
}

/** С тела сняли одежду или форму целиком (переодевание подпольщика): fit — какие вещи. */
export function stripAll(k: BodyGear | undefined, fit: (id: GearId) => boolean): void {
  if (!k) return;
  for (const s of Object.keys(k.worn) as GearSlot[]) if (fit(k.worn[s]!)) delete k.worn[s];
  k.full = k.bare = true;
  k.taken++;
}

/** Одежда на теле по тому, что с него ещё не сняли; низа нет — исподнее. key — для кэша спрайтов. */
export function bodyClothes(k: BodyGear): { clothes: ClothesLook | null; kit: KitLook | null; key: string } {
  const clothes = k.bare && !k.worn.top ? { boots: CLOTHES.barefoot, ...underwear(k.worn) } : clothesOf(k.worn, true) ?? null;
  return { clothes, kit: kitOf(k.worn), key: `t${k.bare ? 1 : 0}${k.full ? 1 : 0}|${gearKey(k.worn)}` };
}

/** Снять всё надетое (на тело при гибели). */
export function gearLoot(c: Character): Stack[] {
  const out: Stack[] = [];
  for (const id of Object.values(c.gear)) if (id) out.push({ id, qty: 1 });
  c.gear = {};
  c.inventory.capacity = ECONOMY.inventorySlots;
  refreshClothes(c);
  return out;
}
