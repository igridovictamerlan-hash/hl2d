/** Лист «Горожане» (sheets/citizens.html): ?only=people — случайные жители по достатку, ?only=pose — в движении, ?only=clothes — вещи каталога, ?only=work — профессии. */
import { CLOTHES, CLOTH_ITEMS, type ClothItem, type ClothSlot, type ClothTier } from '../config/clothes';
import type { GearSlot } from '../config/items';
import type { Character } from '../entities/Character';
import { lookSeed, type PawnDir, type PawnLook } from '../entities/PawnRenderer';
import { clothesOf } from '../systems/Gear';
import { fonts, lookOf, Q, rows, section, type Who } from './cpSheetKit';
import { lookCatalog } from './pixelLooks';

await fonts();
const only = Q.get('only');
let state = 77;
const rnd = (): number => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 8) / 16777216; };
const TIERS: ClothTier[] = ['poor', 'middle', 'rich'];

/** Одет как в игре (systems/Wardrobe): своего достатка или ступенью ниже, по полу. */
function person(i: number, tier: ClothTier): PawnLook {
  const N = CLOTHES.npc;
  const fem = rnd() < 0.45;
  const r = TIERS.indexOf(tier);
  const gear: Partial<Record<GearSlot, string>> = {};
  const take = (slot: ClothSlot): void => {
    const list = CLOTH_ITEMS.filter((it) => { const d = r - TIERS.indexOf(it.fashion.tier); return it.fashion.slot === slot && !it.fashion.crook && (d === 0 || (d === 1 && rnd() < 0.4)) && (!it.fashion.who || (it.fashion.who === 'f') === fem); });
    if (list.length) gear[slot] = list[Math.floor(rnd() * list.length)].id;
  };
  take('top');
  take('feet');
  if (rnd() < N.outer[tier]) take('outer');
  if (rnd() < N.hat[tier]) take('hat');
  if (rnd() < N.neck[tier]) take('neck');
  return { faction: 'citizen', rank: 0, color: '#4f6d8f', seed: lookSeed(1000 + i), fem, profession: null, clothes: clothesOf(gear as Character['gear']), clothesKey: Object.values(gear).join('|') };
}
const view = (list: PawnLook[], dir: PawnDir): Who[] => list.map((look) => ({ look, dir }));

if (!only || only === 'people') {
  const z = section('Горожане', 'Одеты так же, как в игре: по достатку дома. Последний ряд — стража для сравнения.');
  let n = 0;
  for (const [t, name] of [['poor', 'Слобода'], ['middle', 'Старый город'], ['rich', 'Верхний город']] as const) {
    const list = Array.from({ length: 10 }, () => person(n++, t));
    rows(z, name, [...view(list, 'S'), ...view(list.slice(0, 5), 'E'), ...view(list.slice(0, 5), 'N')], 6.3, 10, 27, 46);
  }
  rows(z, 'стража', view([lookOf('pcu3', 5), lookOf('pcu3', 90), lookOf('pcu2', 7), lookOf('pcu1', 11), lookOf('ofc', 3), lookOf('su3', 4), lookOf('su3', 40), lookOf('su1', 5), lookOf('su1', 77), lookOf('insp', 1)], 'S'), 6.3, 10, 27, 46);
}
if (!only || only === 'clothes') {
  const z = section('Вещи каталога', 'Каждый фасон на одном и том же человеке.');
  const one = (it: ClothItem): PawnLook => {
    const base = it.fashion.slot === 'top' ? { top: it.id } : { top: 'cl_shirt_moloko', [it.fashion.slot]: it.id };
    return { faction: 'citizen', rank: 0, color: '#4f6d8f', seed: lookSeed(it.fashion.who === 'f' ? 1031 : 1004), fem: it.fashion.who === 'f', profession: null, clothes: clothesOf(base as unknown as Character['gear']), clothesKey: it.id };
  };
  for (const [slot, t, dirs] of [['outer', 'Верх', 'SEN'], ['top', 'Низ', 'SEN'], ['hat', 'Уборы', 'SEN'], ['neck', 'На шее', 'SEN'], ['feet', 'Обувь', 'SEN']] as const) {
    const list = CLOTHES.fashions.filter((f) => f.slot === slot).map((f) => CLOTH_ITEMS.find((it) => it.fashion === f)!);
    rows(z, t, list.flatMap((it) => [...dirs].map((d, i) => ({ look: one(it), dir: d as PawnDir, name: i === 1 ? it.fashion.name : ' ' }))), 5.4, 12, 25, 44);
  }
}
if (!only || only === 'work') {
  const z = section('Профессии и прочие', 'Своя одежда профессии.');
  const list = lookCatalog().filter((q) => /Стороны|рофесс/.test(q.group));
  rows(z, 'спереди, сбоку, сзади', list.flatMap((q) => (['S', 'E', 'N'] as const).map((dir, i) => ({ look: q.look, dir, name: i === 1 ? q.title : ' ' }))), 5.4, 12, 25, 44);
}
if (!only || only === 'pose') {
  const z = section('В движении', 'Вполоборота, шаг, бег, присел, сидит.');
  state = 77;
  const list = Array.from({ length: 9 }, (_, i) => person(i, TIERS[i % 3]));
  const P = [{ dir: 'S', turn: 1 }, { dir: 'S', turn: -1, legs: 'walk', frame: 2 }, { dir: 'N', turn: 1, legs: 'walk', frame: 1 }, { dir: 'E', legs: 'walk', frame: 1 }, { dir: 'E', legs: 'run', frame: 2 }, { dir: 'S', legs: 'run', frame: 1 }, { dir: 'S', turn: 1, legs: 'run', frame: 3 }, { dir: 'N', legs: 'walk', frame: 3 }, { dir: 'E', legs: 'crouch' }, { dir: 'S', legs: 'crouch' }, { dir: 'W', legs: 'sit' }, { dir: 'S', legs: 'sit' }] as const;
  rows(z, 'каждый ряд — один человек', list.flatMap((look) => P.map((q) => ({ look, dir: q.dir as PawnDir, pose: q as Who['pose'] }))), 5.4, 12, 25, 42);
}
document.body.dataset.ready = '1';
