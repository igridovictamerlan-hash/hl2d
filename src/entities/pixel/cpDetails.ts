/**
 * Личные детали бойцов ВС (без DOM): антенны, повязки, подсумки, щит за спиной, ПНВ на шлеме и прочее — чтобы строй не
 * был из близнецов. Набор у каждого свой и постоянный: выбирается по зерну внешности из весов PIXEL.gear.cp.extras,
 * часть положена по должности (PIXEL.gear.cp.always). Рисунки — картами cpBrush. Описание — docs/rendering.md.
 */
import { PIXEL } from '../../config/pixelPawns';
import { hash01 } from '../../core/rng';
import { art, artErrors, INK, stamp, type Art } from './cpBrush';
import { mix, shade, type Grid } from './grid';
import type { BodyDir } from './pixelBody';
import type { PixelSpec } from './pixelSpec';

const G = PIXEL.gear.cp;
export type CpSet = 'light' | 'zaslon' | 'dozor';
/** Места под деталь; порядок — номер слота в выборе по зерну (новые — в конец, чтобы прежние бойцы не сменили вид). */
const SLOTS = ['visor', 'dome', 'mask', 'aerial', 'sling', 'belly', 'chest', 'belt', 'band', 'pad', 'back', 'leg', 'shade', 'pack', 'arms', 'neck', 'hands', 'pants', 'plates'] as const;
export type CpSlot = (typeof SLOTS)[number];
/** Набор бойца; tail — длинные волосы: хвост из-под шлема (не выбор, а причёска человека). */
export type CpDetails = Partial<Record<CpSlot | 'tail', string>>;
type Weights = Partial<Record<CpSlot, Record<string, number>>>;

/** Набор деталей бойца: положенное должности — всегда, остальное — по весам и зерну. */
export function cpDetailsOf(set: CpSet, unit: string, seed: number): CpDetails {
  const table = G.extras[set] as Weights;
  const always = ((G.always as Record<string, CpDetails>)[unit] ?? {}) as CpDetails;
  const d: CpDetails = {};
  SLOTS.forEach((slot, k) => {
    const w = table[slot];
    if (always[slot]) d[slot] = always[slot];
    else if (w) {
      let r = hash01(seed, k + 1, G.salt) * Object.values(w).reduce((a, b) => a + b, 0);
      for (const name of Object.keys(w)) {
        r -= w[name];
        if (r < 0) { d[slot] = name; break; }
      }
    }
    if (d[slot] === 'none') delete d[slot];
  });
  // Кувалда за ранцем и большая антенна — на одном месте: остаётся короткая, на шлеме.
  if (d.back === 'tool' && d.aerial && !always.aerial) d.aerial = 'stub';
  return d;
}

type Sides = Partial<Record<BodyDir, readonly Art[]>>;
const both = (f: (dy: number) => Sides): { zaslon: Sides; dozor: Sides } => ({ zaslon: f(0), dozor: f(1) });

// ——— Каска и шлем ———
/** Поднятый щиток «Заслона»: стекло над козырьком (лицо под каской открыто). */
export const RAISED: Record<BodyDir, Art> = {
  S: art(6, -1,
    '...eeeeee...',
    '..eghggggj..',
    '.eghgggggge.',
    '.eghgggggge.',
    '.egghggggge.',
    '.eggggggggj.'),
  E: art(14, -2,
    '.eee..',
    'ejhje.',
    '.ejgge',
    '..ejge',
    '..ejge',
    '..ejge',
    '..ejge',
    '..kjje'),
  N: art(6, -1,
    '....eeee....',
    '..ee....ej..'),
};

/** Навесное на куполе: у шлема спецназа купол на строку ниже. */
const DOME: Record<string, { zaslon: Sides; dozor: Sides }> = {
  lamp: {
    zaslon: { S: [art(16, 2, 'nn', 'Mf', 'Dn')], E: [art(11, 2, 'nnnM', 'DnMf')], N: [art(6, 2, 'nn', 'Mn', 'nD')] },
    dozor: { S: [art(17, 3, 'nn', 'Mf', 'Dn')], E: [art(11, 3, 'nnnM', 'DnMf')], N: [art(5, 3, 'nn', 'Mn', 'nD')] },
  },
  marks: both((d) => ({ S: [art(8, 2 + d, 'L', 'L'), art(15, 2 + d, 'l', 'l')], E: [art(9, 1 + d, 'L.L', 'L.L', 'l.l')], N: [art(9, 1 + d, 'L....l', 'L....l', 'l....l')] })),
  nvg: {
    zaslon: {},
    dozor: {
      S: [art(9, 2, '.nDDn.', 'nDkkDn', 'DskksD', 'kDkkDk')],
      E: [art(14, 1, '..nD..', '.nDDkn', '.nDkks', '..DDkn')],
      N: [art(10, 3, 'nDDn', 'DkkD')],
    },
  },
};

/** Один большой фильтр слева вместо двух (спереди). */
export const ONE_FILTER: readonly Art[] = [art(5, 9, 'nMmn', 'mkkm', 'nmmn', '.nn.'), art(15, 9, '4dk', '3dk', 'd..')];

// ——— Корпус ———
const SLING: Record<string, Sides> = {
  strap: {
    S: [art(8, 13, '......Bb', '.....Bb.', '.....Bb.', '....Mm..', '...Bb...', '...Bb...', '..Bb....', '.Bb.....', '.Bb.....', 'Bb......')],
    E: [art(13, 14, '..B', '..b', '.Bb', '.b.', 'Bb.', 'b..')],
    N: [art(8, 13, 'bB......', '.bB.....'), art(13, 20, 'bB.', '.bB', '.bB')],
  },
  bag: {
    S: [art(8, 13, 'U.......', '.U......', '..U.....', '...U....', '...U....', '....U...', '.....U..'), art(14, 20, 'CCCu', 'CuuU', 'uMmU', 'uuuU', 'UUUU')],
    E: [art(6, 20, 'CCCu', 'CuuU', 'uMmU', 'uuuU', 'UUUU')],
    N: [art(14, 13, '.U', 'U.'), art(6, 20, 'CCCu', 'CuuU', 'uuuU', 'uuuU', 'UUUU')],
  },
};
const BELLY: Record<string, Sides> = {
  pouches: {
    S: [art(8, 19, 'nnnbnnnb', 'DmDbDmDb', 'DDDbDDDb')],
    E: [art(13, 19, 'nnn', 'DmD', 'DDD')],
  },
  smokes: {
    S: [art(8, 18, 'nn.nn.nn', 'Ml.Ml.Ml', 'RR.RR.RR', 'Mm.Mm.Mm')],
    E: [art(13, 18, 'nn.', 'Ml.', 'RR.', 'Mm.')],
  },
};
const CHEST: Record<string, Sides> = {
  badge: { S: [art(9, 14, 'YY', 'yY')], E: [art(14, 14, 'Y', 'y')] },
  shells: {
    S: [art(8, 17, 'RrRrRrRr', 'YyYyYyYy')],
    E: [art(13, 17, 'RrRr', 'YyYy')],
  },
  frags: {
    S: [art(8, 17, '.m..m..m', 'OO.OO.OO', 'Oo.Oo.Oo', 'oo.oo.oo')],
    E: [art(13, 17, 'm..', 'OO.', 'Oo.', 'oo.')],
  },
};
/** Строка, с которой висит то, что на поясе: у «Дозора» пояс боевой, на строку выше. */
const BELT_AT: Record<CpSet, number> = { light: 23, zaslon: 23, dozor: 24 };
const BELT: Record<string, { S: string[]; E: string[]; N: string[] }> = {
  cuffs: { S: ['.M', 'Mm'], E: ['M', 'm'], N: ['M.', 'mM'] },
  flex: { S: ['XX', '.X', '.i'], E: ['X', 'X', 'i'], N: ['XX', 'X.', 'i.'] },
};

// ——— Плечи ———
/** Повязка поверх нижней пластины наплечника: ткань и строка надписи. Рука — правая: видна со всех сторон. */
const BAND: Record<string, readonly [string, string, string]> = {
  red: ['RRRr', 'RXXr', 'RRrr'],
  blue: ['SSTt', 'TXXt', 'TTtt'],
  white: ['XXXi', 'XTTi', 'XXii'],
};
/** Цвет простой повязки на рукаве — у кого нет наплечников. */
const CLOTH: Record<string, string> = { red: 'R', white: 'X' };
const PAD: Record<string, string[]> = { patch: ['LT', 'Tt'], chem: ['c', 'c', 'n'] };

// ——— За спиной ———
const BACK: Record<string, { E: readonly Art[]; N: readonly Art[] }> = {
  shield: {
    E: [art(5, 11, '.m.', 'Mj.', 'Mj.', 'Mj.', 'Mjk', 'Mjk', 'Mjk', 'Mj.', 'Mj.', 'Mj.', 'Mj.', 'Mj.', 'mj.', '.m.')],
    N: [art(5, 12,
      '..MmmmmmmmM..',
      '.MjgggggggjM.',
      'MjhggggggggjM',
      'mddLLdddLLddm',
      'mddLdLdLddddm',
      'mddLLddLddddm',
      'mddLdLdLddddm',
      'mddLLdddLLddm',
      'mjhggggggggjm',
      'mjghgggggggjm',
      'mjgghggggggjm',
      'mjgggggggggjm',
      '.mjjjjjjjjjm.',
      '..mmmmmmmmm..')],
  },
  radio: {
    E: [art(5, 17, '.nnD', 'nBBb', 'nBcb', 'nBBb', 'nBBb', 'nBBb', '.bbb')],
    N: [art(8, 20, 'DnmmmnnD', 'nBBBBBBb', 'nBcBMMBb', 'nBBBBBBb', '.bbbbbb.')],
  },
  roll: {
    E: [art(4, 22, '.CC.', 'CuuU', 'uuuU', '.UU.')],
    N: [art(6, 22, '.CCkCCCCkCC.', 'uuukuuuukuuU', '.UUkUUUUkUU.')],
  },
  tool: {
    E: [art(3, 5, 'mMMm', 'nMMn', '.HH.', '.Ha.', '.Ha.', '.Ha.', '.Ha.', '.Ha.')],
    N: [art(15, 4, 'mMMm', 'nMMn', '.HH.', '.Ha.', '.Ha.', '.Ha.', '.Ha.', '.Ha.', '.Ha.', '.Ha.', '.Ha.', '.Ha.', '.Ha.', '.Ha.', '.Ha.', '.Ha.', '.Ha.', '.aa.')],
  },
};

// ——— Рисование ———
/** Чехлы каски: тёмное пятно, основа, светлое пятно. */
const COVER: Record<string, string> = { cover: 'PNp', khaki: 'UuC' };
/** Чехол (ткань с пятнами) и сетка — перекраска купола: ch — знак карты шлема в этой клетке. */
function clothOf(kind: string, x: number, y: number, c: string): string | null {
  if (kind === 'net') return (x + y) % 2 ? mix(c, INK.U, G.net) : mix(c, INK.k, G.net * 0.5);
  const spots = COVER[kind];
  if (!spots) return null;
  const h = hash01(x >> 1, y >> 1, G.salt);
  return shade(INK[spots[h < 0.3 ? 0 : h > 0.68 ? 2 : 1]], y < 3 ? 0.1 : 0);
}
/** Детали шлема поверх нарисованного купола; digits — клетки самого купола (для чехла и сетки). */
export function cpDomeDetails(u: Grid, sp: PixelSpec, dir: BodyDir, heavy: boolean, digits: readonly (readonly [number, number])[]): void {
  const d = sp.detail;
  if (!d) return;
  if (d.dome && (d.dome === 'net' || COVER[d.dome])) for (const [x, y] of digits) {
    const c = clothOf(d.dome, x, y, u.get(x, y)!);
    if (c) u.set(x, y, c);
  }
  const parts = d.dome ? DOME[d.dome]?.[heavy ? 'dozor' : 'zaslon'][dir] : undefined;
  for (const a of parts ?? []) stamp(u, a, sp.headColor, sp, sp.trim);
}

/** Ремень или сумка, подсумки на животе, жетон, патронташ, гранаты, наручники и стяжки на поясе. */
export function cpBodyDetails(u: Grid, sp: PixelSpec, dir: BodyDir, set: CpSet, long: boolean): void {
  const d = sp.detail;
  if (!d) return;
  const put = (list: readonly Art[] | undefined, keep?: (c: string) => boolean) => {
    for (const a of list ?? []) stamp(u, a, sp.armorColor, sp, sp.trim, keep);
  };
  if (d.neck && dir !== 'N') cpScarf(u, sp, dir);
  if (d.belly) put(BELLY[d.belly][dir]);
  if (d.chest) put(CHEST[d.chest]?.[dir]);
  // Ремень на спине — под буквами.
  if (d.sling) put(SLING[d.sling][dir], (c) => dir === 'N' && c === INK.L);
  if (d.belt && !long && d.sling !== 'bag') put([art(dir === 'S' ? 15 : dir === 'N' ? 7 : 15, BELT_AT[set], ...BELT[d.belt][dir])]);
}

/** Шарф на шее: тоны — от цвета ткани. */
const SCARF: Record<BodyDir, Art> = {
  S: art(8, 12, '.555443.', '56445433', '.334432.', '...45...', '....4...'),
  E: art(8, 12, '..55443.', '.5644543', '4.33432.', '44......', '.3......'),
  N: art(8, 11, '..5444..', '.564443.', '35443322'),
};
function cpScarf(u: Grid, sp: PixelSpec, dir: BodyDir): void {
  stamp(u, SCARF[dir], (G.scarf as Record<string, string>)[sp.detail!.neck!], sp, sp.trim);
}

/** Хвост волос из-под шлема: сзади и сбоку. */
const TAIL: Partial<Record<BodyDir, Art>> = {
  E: art(6, 10, '.56', '564', '453', '43.', '3..'),
  N: art(10, 10, '.56.', '5654', '.443', '.43.', '.3..'),
};
export function cpTail(u: Grid, sp: PixelSpec, dir: BodyDir): void {
  const a = TAIL[dir];
  if (a && sp.detail?.tail) stamp(u, a, sp.hair, sp, sp.trim);
}

/** Какие наплечники на бойце: у части бойцов — только левый (приклад не мешает) или никаких. */
export const cpPads = (sp: PixelSpec): 'both' | 'left' | 'bare' => {
  const a = sp.detail?.arms;
  return a === 'left' || a === 'bare' ? a : 'both';
};
/** Повязка, нашивка и химический свет — поверх наплечников; heavy — пластины «Заслона» (повязка на строку выше). */
export function cpArmDetails(u: Grid, sp: PixelSpec, dir: BodyDir, heavy: boolean): void {
  const d = sp.detail;
  const pads = cpPads(sp);
  const put = (x: number, y: number, rows: readonly string[], base = sp.armorColor) => stamp(u, art(x, y, ...rows), base, sp, sp.trim);
  // Повязка — на правом наплечнике; нет его — на рукаве (sp.band). Чужая повязка (десант) закрывает свою.
  const band = sp.band ? PLAIN : d?.band ? BAND[d.band] : null;
  if (band && pads === 'both') {
    const y = heavy ? 16 : 15;
    const base = sp.band ?? sp.armorColor;
    if (dir === 'E') put(10, y, band.map((r) => r[0] + r), base);
    else put(dir === 'S' ? 4 : 16, y, band, base);
  }
  if (d?.pad && pads !== 'bare' && !(pads === 'left' && dir === 'E')) put(dir === 'E' ? 12 : dir === 'S' ? 17 : 5, heavy ? 14 : 13, PAD[d.pad]);
}
/** Повязка чужого цвета (десант): тоны — от её цвета. */
const PLAIN = ['5543', '5443', '4432'] as const;
/** Цвет простой повязки на рукаве (без наплечников); нет — null. */
export function cpClothBand(d: CpDetails, trim: string): string | null {
  return d.band ? (CLOTH[d.band] ? INK[CLOTH[d.band]] : trim) : null;
}

/** За спиной: сбоку — до корпуса, сзади — поверх брони и ранца (скатка и инструмент — только на ранце). */
export function cpBackDetails(u: Grid, sp: PixelSpec, dir: 'E' | 'N'): void {
  const back = sp.detail?.back;
  if (back && (sp.pack || (back !== 'roll' && back !== 'tool'))) for (const a of BACK[back][dir]) stamp(u, a, sp.armorColor, sp, sp.trim);
  if (dir === 'N' && sp.detail?.neck) cpScarf(u, sp, 'N');
}

/** Антенны — тонкой линией без контура (поверх готового кадра): [x, y, цвет]. */
export function cpAerial(sp: PixelSpec, dir: BodyDir): [number, number, string][] {
  const kind = sp.detail?.aerial;
  if (!kind) return [];
  const A = G.aerial[kind as 'whip' | 'stub' | 'twin'];
  const x = A.x[dir][0];
  const boxed = sp.detail?.back === 'radio';
  const from = kind === 'whip' && boxed ? G.aerial.pack[dir] : A.from;
  const out: [number, number, string][] = [];
  for (const c of A.x[dir]) for (let y = from; y >= A.to; y--) out.push([c, y, y <= A.to + A.tip - 1 ? INK.M : y > from - A.root ? INK.n : INK.m]);
  // Кронштейн: к плечу сбоку, к коробу сзади.
  if (kind === 'whip' && dir === 'E' && !boxed && !sp.pack) out.push([x + 1, from, INK.n], [x + 2, from, INK.n]);
  if (kind === 'whip' && dir === 'N' && boxed) out.push([x + 1, from, INK.n], [x + 2, from, INK.n]);
  return out;
}

/** Деталь на бедре спереди или сзади: правая нога бойца (right) — кобура, левая — жгут или аптечка. */
export function cpThigh(g: Grid, sp: PixelSpec, x: number, knee: number, back: boolean, right: boolean): void {
  const leg = sp.detail?.leg;
  if (!leg || right !== (leg === 'holster')) return;
  const put = (px: number, y: number, ...rows: string[]) => stamp(g, art(px, y, ...rows), sp.armorColor, sp, sp.trim);
  if (leg === 'holster') put(back ? x + 3 : x - 1, knee - 2, ...HOLSTER.map((r) => (back ? r[1] + r[0] : r)));
  else if (leg === 'tourniquet') put(x, knee - 1, 'GGGF');
  else if (leg === 'medkit') put(back ? x - 2 : x + 3, knee - 1, 'nnD', 'nRD', 'DDd');
}
const HOLSTER = ['mk', 'Dk', 'nk', 'dk'];
/** То же на ближней ноге сбоку: знак карты по ряду j от бедра и столбцу i; пусто — null. */
export function cpThighE(sp: PixelSpec, j: number, i: number): string | null {
  const leg = sp.detail?.leg;
  if (leg === 'holster') return HOLSTER[j - 2]?.[i - 1] ?? null;
  if (leg === 'tourniquet') return j === 3 ? 'GGGF'[i] ?? null : null;
  if (leg === 'medkit') return ['nnD', 'nRD', 'DDd'][j - 3]?.[i - 1] ?? null;
  return null;
}
/** Ключи для общих слоёв: ноги и наплечники рисуются один раз на набор, а не на бойца. */
export const cpLegKey = (sp: PixelSpec): string => `${sp.detail?.leg ?? ''}/${sp.detail?.plates ?? ''}`;
export const cpArmKey = (sp: PixelSpec): string => (sp.detail ? `${sp.detail.band ?? ''}/${sp.detail.pad ?? ''}/${sp.detail.arms ?? ''}` : '') + (sp.band ?? '');

/** Проверка (тест, лист): карты ровные, у каждой детали из весов есть рисунок. */
export function cpDetailErrors(): string[] {
  const bad: string[] = [];
  const sides = (name: string, s: Sides) => { for (const [d, list] of Object.entries(s)) for (const a of list ?? []) bad.push(...artErrors(`${name} ${d}`, a)); };
  for (const [k, v] of Object.entries(RAISED)) bad.push(...artErrors(`щиток ${k}`, v));
  for (const a of ONE_FILTER) bad.push(...artErrors('фильтр', a));
  for (const [k, v] of [...Object.entries(SCARF), ...Object.entries(TAIL)]) bad.push(...artErrors(`шарф, хвост ${k}`, v));
  for (const [k, v] of Object.entries(DOME)) { sides(`${k} каска`, v.zaslon); sides(`${k} шлем`, v.dozor); }
  for (const [n, t] of [['ремень', SLING], ['живот', BELLY], ['грудь', CHEST], ['спина', BACK]] as const) for (const [k, v] of Object.entries(t)) sides(`${n} ${k}`, v as Sides);
  const known: Record<CpSlot, string[]> = {
    visor: ['down', 'up'], dome: [...Object.keys(DOME), ...Object.keys(COVER), 'net'], mask: ['both', 'one'], aerial: ['whip', 'stub', 'twin'], sling: Object.keys(SLING), belly: Object.keys(BELLY),
    chest: [...Object.keys(CHEST), 'mags', 'radio'], belt: Object.keys(BELT), band: Object.keys(BAND), pad: Object.keys(PAD), back: Object.keys(BACK), leg: ['holster', 'tourniquet', 'medkit'],
    shade: Object.keys(G.shades), pack: Object.keys(G.shades), arms: ['left', 'bare', 'big'], neck: Object.keys(G.scarf), hands: Object.keys(G.gloves), pants: Object.keys(G.pants), plates: ['knee'],
  };
  const check = (where: string, slot: string, name: string) => { if (name !== 'none' && !known[slot as CpSlot]?.includes(name)) bad.push(`${where}: нет рисунка ${slot}.${name}`); };
  for (const [set, t] of Object.entries(G.extras)) for (const [slot, w] of Object.entries(t)) for (const name of Object.keys(w as object)) check(set, slot, name);
  for (const [unit, t] of Object.entries(G.always)) for (const [slot, name] of Object.entries(t)) check(unit, slot, name as string);
  return bad;
}
