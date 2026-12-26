/** Описание системы — docs/ui.md. */
import type { Passport } from '../entities/Character';
import type { Character } from '../entities/Character';
import type { FactionId, DivisionId } from '../config/factions';
import { PROFESSIONS, type ProfessionId } from '../config/professions';
import type { Stack } from '../entities/Inventory';
import type { ItemId, WeaponId, GearId, GearSlot } from '../config/items';
import { capacityOf, issueUniform, refreshClothes, settleGear } from './Gear';
import { ITEMS, WEAPONS } from '../config/items';
import { LAW, type WantedCharge } from '../config/law';
import type { CadetRecord } from '../config/academy';
import { FACTIONS, cpUnit } from '../config/factions';
import { SCHOOLS, type School } from '../config/martial';
import type { SocialSave } from './Relations';
import type { GroundSave } from './GroundItems';
import type { GangPlayerSave } from './GangPlayer';
import type { FurnSave } from './Furnishings';
import type { HomeSave } from './HomeMarket';
import { HOME_GOODS, HOME_MARKET } from '../config/homeMarket';

/**
 * Сохранение игрока (формат версии 1): карта (seed), роль, личность, деньги, лояльность,
 * здоровье, сытость, инвентарь и оружие, статус CID, позиция, знание карты (исследованная
 * канализация, найденные люки). Чистые функции — хранилище (localStorage) задаёт Game.
 */
export interface SaveData {
  format: 'hl2d-save';
  version: 1;
  savedAt: number;
  seed: number;
  role: { faction: FactionId; rank: number; division: DivisionId | null; profession?: ProfessionId | null };
  name: string;
  civilName: string;
  cid: string;
  money: number;
  loyalty: number;
  health: number;
  hunger: number;
  inventory: Stack[];
  weapon: WeaponId | null;
  mag: number;
  mags: Partial<Record<WeaponId, number>>;
  /** Надетое снаряжение (нет в старых сохранениях). */
  gear?: Partial<Record<GearSlot, GearId>>;
  /** Следователю форма выдана вещами (нет в сохранениях до 2026-12-22: плащ был рисунком — при загрузке выдаётся). */
  agentKit?: boolean;
  /** wantedFor — статья розыска (нет в сохранениях до 2026-12-25: повстанцу — «участие в сопротивлении», прочим — «неподчинение»). */
  law: { hasCid: boolean; wanted: boolean; wantedFor?: WantedCharge };
  /** Паспорт в кармане (свой, чужой или поддельный; нет в старых сохранениях — выдаётся по роли). */
  passport?: Passport | null;
  pos: { x: number; y: number } | null;
  explored: string;
  hatches: number[];
  /** Служба ВС: заслуги; курсант — баллы учёбы (нет в старых сохранениях). */
  merit?: number;
  cadet?: CadetRecord | null;
  /** Знакомства и память отношений (systems/Relations.ts; нет в старых сохранениях). */
  social?: SocialSave;
  /** Выброшенное игроком лежит, где лежало (systems/GroundItems.ts; нет в старых сохранениях). */
  ground?: GroundSave[];
  /** Город: 2 — просторный (до него — тесный, дома стояли иначе: место, вещи на земле и туман карты не переносятся). */
  city?: number;
  /** Что лежит в открытых ящиках и шкафах (systems/Furnishings.ts). */
  furn?: FurnSave;
  /** Свой дом: где, чей, купленная мебель, ночлег бездомного (systems/HomeMarket.ts; нет в старых сохранениях — новая койка). */
  home?: HomeSave;
  /** Рукопашный бой: набранный опыт и школа (entities/martial.ts; нет в старых сохранениях). */
  fight?: { grown: number; school: string | null };
  /** Бандит: банда, ступень входа, взнос и вклад (systems/GangPlayer.ts; нет в старых сохранениях — новенький). */
  gang?: Partial<GangPlayerSave>;
}

/** Номер раскладки города в сохранениях: сменилась карта того же зерна — прибавить. */
export const CITY_LAYOUT = 5;

/** Дом из прежней карты не вернуть: за выкупленный и за купленную обстановку — деньгами. */
function homeRefund(h: HomeSave | undefined): number {
  if (!h) return 0;
  const goods = (h.goods ?? []).reduce((a, t) => a + (t.good in HOME_GOODS ? HOME_GOODS[t.good].price : 0), 0);
  return goods + (h.owned ? HOME_MARKET.price.street : 0);
}

/** Статья для сохранения: взят с поличным за убийство или нападение (розыска могло не быть) — она, иначе статья розыска. */
function savedCharge(p: Character): WantedCharge | undefined {
  const C = LAW.wanted.charges;
  const known = p.law.wanted ? p.law.wantedFor : undefined;
  const r = p.law.phase !== 'none' ? p.law.reason : null;
  if (r !== 'murder' && r !== 'assault') return known;
  return known && C[known].level >= C[r].level ? known : r;
}

export function capturePlayer(
  p: Character,
  seed: number,
  role: SaveData['role'],
  civilName: string,
  knowledge: { explored: Uint8Array; hatches: Iterable<number> },
  now = Date.now(),
  social?: SocialSave,
): SaveData {
  // Задержанный «сбежать» перезагрузкой не может: он в розыске.
  const caught = p.law.phase !== 'none';
  return {
    format: 'hl2d-save',
    version: 1,
    savedAt: now,
    seed,
    role,
    name: p.name,
    civilName,
    cid: p.cid,
    money: p.money,
    loyalty: p.loyalty,
    health: Math.max(1, Math.round(p.health)),
    hunger: Math.round(p.hunger),
    inventory: p.inventory.slots.map((s) => ({ id: s.id, qty: s.qty })),
    weapon: p.weapon,
    mag: p.mag,
    mags: { ...p.mags },
    gear: { ...p.gear },
    agentKit: true,
    law: { hasCid: p.law.hasCid, wanted: p.law.wanted || caught, wantedFor: savedCharge(p) },
    passport: p.passport ? { ...p.passport } : null,
    city: CITY_LAYOUT,
    pos: caught ? null : { x: Math.round(p.perch?.sx ?? p.x), y: Math.round(p.perch?.sy ?? p.y) },
    explored: encodeBits(knowledge.explored),
    hatches: [...knowledge.hatches],
    merit: p.merit,
    cadet: p.cadet ? { ...p.cadet } : null,
    fight: { grown: Math.round(p.training.grown * 1e5) / 1e5, school: p.training.school },
    social,
  };
}

/** Проверка и разбор сохранения; null — повреждено или чужой формат. */
export function parseSave(text: string | null): SaveData | null {
  if (!text) return null;
  try {
    const d = JSON.parse(text) as SaveData;
    if (d.format !== 'hl2d-save' || d.version !== 1 || !Number.isFinite(d.seed)) return null;
    if (!d.role || !(d.role.faction in FACTIONS) || !FACTIONS[d.role.faction].selectable) return null;
    if (!Array.isArray(d.inventory)) return null;
    if (d.role.profession && !(d.role.profession in PROFESSIONS)) d.role.profession = null;
    d.inventory = d.inventory.filter((s) => s && s.id in ITEMS && Number.isFinite(s.qty) && s.qty > 0);
    if (d.weapon && !(d.weapon in WEAPONS)) d.weapon = null;
    // Город того же зерна перестроен: игрок — у места возрождения, разведанное и вещи на земле — от прежней карты.
    if (d.city !== CITY_LAYOUT) {
      d.money = (Number(d.money) || 0) + homeRefund(d.home);
      d.pos = null;
      d.explored = '';
      d.hatches = [];
      delete d.ground;
      delete d.furn;
      delete d.home;
    }
    return d;
  } catch {
    return null;
  }
}

/** Вернуть игроку сохранённое (после того как роль уже применена). */
export function applyToPlayer(p: Character, d: SaveData): void {
  p.name = d.name || p.name;
  p.cid = d.cid || p.cid;
  p.money = Math.max(0, Math.floor(d.money));
  p.loyalty = d.loyalty ?? p.loyalty;
  p.health = Math.min(p.maxHealth, Math.max(1, d.health));
  p.hunger = Math.max(0, Math.min(100, d.hunger));
  p.inventory.clear();
  // Снаряжение — до вещей: рюкзак добавляет ячейки.
  p.gear = {};
  for (const [, id] of Object.entries(d.gear ?? {}) as [GearSlot, GearId][]) {
    // Слот — по предмету: плащ и кепка из старых сохранений (были на месте брони) переходят в слоты одежды.
    const slot = id in ITEMS ? ITEMS[id].gear?.slot : undefined;
    if (slot && !p.gear[slot]) p.gear[slot] = id;
  }
  // Старые сохранения: шляпа под каской, платок под противогазом — лишнее в рюкзак (Gear.settleGear).
  const spill = settleGear(p);
  // Форма ВС из сохранения — как была (что снял, то снято): заново не выдаётся.
  if (p.faction === 'cp') p.kitUnit = cpUnit(p.rank).unit;
  if (p.kitUnit === 'su1' && !d.agentKit) issueUniform(p, 'su1');
  refreshClothes(p);
  p.inventory.capacity = capacityOf(p);
  for (const s of d.inventory) p.inventory.add(s.id as ItemId, s.qty);
  for (const id of spill) p.inventory.add(id, 1);
  p.mags = { ...(d.mags ?? {}) };
  p.weapon = d.weapon && p.inventory.has(d.weapon) ? d.weapon : null;
  p.mag = p.weapon ? Math.max(0, Math.min(WEAPONS[p.weapon].magazine, d.mag)) : 0;
  p.law.hasCid = d.law?.hasCid ?? true;
  // Свой паспорт — на сохранённый номер и имя (роль его уже выдала); чужой или поддельный — как был.
  if (d.passport !== undefined) p.passport = d.passport ? { ...d.passport, owner: d.passport.owner === -1 ? -1 : d.passport.forged || d.passport.no === p.cid ? p.pid : d.passport.owner } : null;
  else if (p.passport) Object.assign(p.passport, { no: p.cid, name: p.name });
  p.law.wanted = d.law?.wanted ?? false;
  const charge = d.law?.wantedFor;
  p.law.wantedFor = !p.law.wanted ? undefined : charge && Object.hasOwn(LAW.wanted.charges, charge) ? charge : p.faction === 'rebel' ? 'rebel' : undefined;
  p.merit = Math.max(0, d.merit ?? 0);
  // Чему научился в драках.
  if (d.fight) {
    p.training.grown = Math.max(0, Math.min(1, Number(d.fight.grown) || 0));
    if (d.fight.school && d.fight.school in SCHOOLS) p.training.school = d.fight.school as School;
    p.fight = null;
  }
  // Курсант продолжает учёбу с теми же баллами.
  if (p.cadet && d.cadet) p.cadet = { ...p.cadet, ...d.cadet, hits: d.cadet.hits ?? 0 };
}

/** Битовая маска → base64 и обратно. */
export function encodeBits(bytes: Uint8Array): string {
  const packed = new Uint8Array(Math.ceil(bytes.length / 8));
  for (let i = 0; i < bytes.length; i++) if (bytes[i]) packed[i >> 3] |= 1 << (i & 7);
  let s = '';
  // Кусками: по одному знаку на карту в 26 тысяч байт — заметная доля кадра.
  for (let i = 0; i < packed.length; i += 8192) s += String.fromCharCode(...packed.subarray(i, i + 8192));
  return btoa(s);
}

export function decodeBits(text: string, length: number): Uint8Array {
  const out = new Uint8Array(length);
  try {
    const s = atob(text);
    for (let i = 0; i < length; i++) out[i] = (s.charCodeAt(i >> 3) >> (i & 7)) & 1;
  } catch {
    /* повреждено — пусто */
  }
  return out;
}
