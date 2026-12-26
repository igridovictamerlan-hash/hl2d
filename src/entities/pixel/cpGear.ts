/**
 * Снаряжение Внутренней стражи на пиксельной пешке (без DOM). «Заслон» — патруль: стальная каска с прозрачным щитком,
 * жёсткий жилет со светлой полосой, щитки на плечах, предплечьях и голенях. «Дозор» — спецотряд, охрана, склад: шлем с
 * рельсами и панорамной маской на два фильтра, плитник с магазинами, боевой пояс, кобура, жёсткий ранец.
 * Рисунок — картами пикселей в координатах силуэта 24×36: цифры 0–8 — тон цвета самой вещи (4 — свой, к 0 темнее,
 * к 8 светлее), S/T/t — цвет звания (светлее, свой, темнее), остальные буквы — материалы (PIXEL.gear.cp). Точка —
 * пусто. Описание — docs/rendering.md «Снаряжение Внутренней стражи».
 */
import { PIXEL } from '../../config/pixelPawns';
import { art, artErrors, INK, inkOf, ramp, stamp, type Art } from './cpBrush';
import { cpAerial, cpArmDetails, cpArmKey, cpBackDetails, cpBodyDetails, cpDomeDetails, cpPads, cpTail, cpThigh, cpThighE, ONE_FILTER, RAISED, type CpSet } from './cpDetails';
import { shade, type Grid } from './grid';
import type { BodyDir } from './pixelBody';
import type { PixelSpec } from './pixelSpec';

const G = PIXEL.gear.cp;
type Views = Record<BodyDir, Art>;
type Hard = Exclude<CpSet, 'light'>;

/** Комплект по броне: жёсткий жилет ВС — «Заслон», мягкий — облегчённый, сегментная броня — «Дозор». */
export function cpSet(sp: PixelSpec): CpSet | null {
  return sp.armor === 'flak' ? (sp.armorLight ? 'light' : 'zaslon') : sp.armor === 'recon' ? 'dozor' : null;
}

// ——— Карты ———
const HELMET: Record<Hard, Views> = {
  zaslon: {
    S: art(5, 0,
      '.....6654.....',
      '...56765543...',
      '..4687554432..',
      '..4565MM4332..',
      '..TSSTMmTttt..',
      '.345665554432.',
      '.MkkkkkkkkkkM.',
      '.mejggggghhjn.',
      '.dejggggggjhd.',
      '.dejggggggjjd.',
      '..ejggggggjd..',
      '...eeeeeejj...'),
    E: art(6, 0,
      '....6654.....',
      '...5676544...',
      '..468765443..',
      '..456655434..',
      '..TSSTTTttM..',
      '.34566555432.',
      '..445Mmkkkkk.',
      '..3445mgghje.',
      '..2344dggghe.',
      '..d233dgggge.',
      '..DdD..gggj..',
      '..dDd..eeej..'),
    N: art(5, 0,
      '.....6654.....',
      '...56765543...',
      '..4687554432..',
      '..4565554332..',
      '..TSSTTTTttt..',
      '.345665554432.',
      '.M3455544332M.',
      '.m344LLLl321n.',
      '..2344443321..',
      '..dDdDdDdDdk..',
      '..kDdDdDdDkk..',
      '...kdddddkk...'),
  },
  dozor: {
    S: art(5, 1,
      '.....5ST4.....',
      '...567ST443...',
      '..4677nn4432..',
      '..4566kk4332..',
      '.n3455mm4432n.',
      '.ndkkkkkkkkDn.',
      '.DkQqWWwwvvkD.',
      '.dkWwExxEwvkD.',
      '.nmnwvvvvvnmn.',
      '.mknD5443Dmkn.',
      '.nnD.4kk3.nnD.'),
    E: art(6, 1,
      '....SSTTt....',
      '...56776544..',
      '..45776554nk.',
      '..45665544kk.',
      '..34mkkkkm4m.',
      '..34nmDkkkkk.',
      '..34mnDkwWqQ.',
      '..34DddkvxEx.',
      '..23ddkkvvwW.',
      '...2dk5kMmn..',
      '....dk4kmnD..',
      '.......kDDd..'),
    N: art(5, 1,
      '.....5ST4.....',
      '...567ST443...',
      '..4677ST4432..',
      '..4566ST4332..',
      '..3455sk4432..',
      '.nkkkkmmkkkkD.',
      '.m3455544432d.',
      '.D3444433322d.',
      '..2233kk3221..',
      '...dDddddDk...',
      '....kddddk....'),
  },
};

/** Каска с поднятым щитком: лицо открыто, по бокам — ремни; само стекло — RAISED поверх. */
const OPEN: Views = {
  S: art(5, 0,
    '.....6654.....',
    '...56765543...',
    '..4687554432..',
    '..4565MM4332..',
    '..TSSTMmTttt..',
    '.345665554432.',
    '.MkkkkkkkkkkM.',
    '.nd........Dn.',
    '.dd........dd.',
    '..d........d..',
    '..D........D..',
    '...dD....Dd...'),
  E: art(6, 0,
    '....6654.....',
    '...5676544...',
    '..468765443..',
    '..456655434..',
    '..TSSTTTttM..',
    '.34566555432.',
    '..445Mmkkkkk.',
    '..3445m......',
    '..2344d......',
    '..d233d......',
    '..DdD.d......',
    '..dDd........'),
  N: HELMET.zaslon.N,
};

/** Корпус: плиты, ворот, подсумки, пояс (низ «Дозора» — пояс и паховая пластина — под длинной шинелью не рисуется). */
const BODY: Record<CpSet, Views> = {
  // Мягкий жилет: уже корпуса, без пластин и ворота — рукава рубахи видны.
  light: {
    S: art(7, 12,
      '..Dd..dD..',
      '.456..543.',
      '.45665543.',
      '.45554443.',
      '.4LLLLLl3.',
      '.34444332.',
      '.22222221.',
      '.44454433.',
      '.22222221.',
      '.34443332.',
      '..222221..'),
    E: art(9, 12,
      '..Dd...',
      '.3565..',
      '2455654',
      '2445544',
      '23LLLLl',
      '1333443',
      '1222222',
      '2344543',
      '1222222',
      '1233332',
      '.12222.'),
    N: art(7, 12,
      '..DnnDDd..',
      '.45666543.',
      '.45555443.',
      '.LL544LL3.',
      '.L5L4L443.',
      '.LL54L443.',
      '.L4L4L332.',
      '.LL443LL2.',
      '.22222221.',
      '.34443332.',
      '..222221..'),
  },
  zaslon: {
    S: art(4, 12,
      '.....DnnDDd.....',
      '....56DddD54....',
      '...3677655443...',
      '...3566544332...',
      '...3LLLLLLLl2...',
      '...2444433322...',
      '...0111111110...',
      '...3555544432...',
      '...1222222111...',
      '...3444433321...',
      '....22222111....'),
    E: art(7, 12,
      '...DnDDd...',
      '..3566654..',
      '..24566765.',
      '..24455654.',
      '..3LLLLLLl.',
      '..23444332.',
      '..01111110.',
      '..24555543.',
      '..12222211.',
      '..23444432.',
      '..1222211..'),
    N: art(4, 12,
      '.....DnnDDd.....',
      '....56666544....',
      '...3566655442...',
      '...3LL544LL31...',
      '...3L5L4L4431...',
      '...3LL54L4431...',
      '...2L4L4L3331...',
      '...2LL443LL31...',
      '...0111111110...',
      '...3444443321...',
      '....22222111....'),
  },
  dozor: {
    S: art(4, 12,
      '.....DnnDDd.....',
      '....5mD..dm4....',
      '....56655443....',
      '....5STt4LLl....',
      '....43333322....',
      '...3mk0mk0mk2...',
      '...4650650542...',
      '...3540540431...',
      '...3430430321...',
      '...2111111110...'),
    E: art(7, 12,
      '...DnDDd...',
      '....5mD4...',
      '..35566654.',
      '..2444STt3.',
      '..12333332.',
      '..2Dd33mkmk',
      '..2nD431653',
      '..2DD431543',
      '..1dd321432',
      '..11111111.'),
    N: art(4, 12,
      '.....DnnDDd.....',
      '....5mDnnDm4....',
      '...3566655442...',
      '...3LL544LL31...',
      '...3L5L4L4431...',
      '...3LL54L4431...',
      '...2L4L4L3331...',
      '...2LL443LL31...',
      '...1111111110...',
      '...2444433321...'),
  },
};
/** Боевой пояс «Дозора» с подсумками; спереди — тёмный паховый клапан (строки 22–26). */
const BELT: Views = {
  S: art(4, 22,
    '...bBBmMbBBbb...',
    '...dnBddddnBd...',
    '......3322......',
    '......2221......',
    '.......11.......'),
  E: art(7, 22,
    '..bBBmBBBb.',
    '..dnBddnBd.'),
  N: art(4, 22,
    '...bBBBBBBBbb...',
    '...dnBddddnBd...'),
};

/** Наплечники — поверх рук (и опущенных, и к оружию): иначе вскинутые руки их закрывают. */
const CAPS: Record<Hard, Views> = {
  zaslon: {
    S: art(4, 13,
      '.562........254.',
      '4671........1554',
      '4561........1443',
      '1110........0111',
      '3442........2433',
      '.22..........21.'),
    E: art(7, 13,
      '...35653...',
      '...56764...',
      '...45543...',
      '...11110...',
      '...34432...',
      '....221....'),
    N: art(4, 13,
      '.562........254.',
      '4671........1554',
      '4561........1443',
      '1110........0111',
      '3442........2433',
      '.22..........21.'),
  },
  dozor: {
    S: art(4, 13,
      '.462........254.',
      '4671........1543',
      '4551........1432',
      '2331........1221',
      '.11..........11.'),
    E: art(7, 13,
      '...35653...',
      '...46764...',
      '...45543...',
      '...22321...',
      '....111....'),
    N: art(4, 13,
      '.462........254.',
      '4671........1543',
      '4551........1432',
      '2331........1221',
      '.11..........11.'),
  },
};

/** Жёсткий ранец ВС: сзади — короб с буквами (у медика — крест), сбоку — выступает за спиной. */
const PACK: { E: Art; N: Art; cross: Art } = {
  E: art(5, 13,
    '.nm.',
    '5665',
    '4554',
    '4554',
    '4544',
    'kmkk',
    '4443',
    '3443',
    '3332',
    '.111'),
  N: art(4, 13,
    '....dDnmmnDd....',
    '...3566666543...',
    '...4LL544LL32...',
    '...4L5L4L4432...',
    '...4LL54L4432...',
    '...3L5L4L4332...',
    '...3LL444LL32...',
    '...1m11111m10...',
    '...3554444332...',
    '....22222111....'),
  cross: art(9, 15, 'XXRXX', 'XXRXX', 'RRRRR', 'XXRXX', 'XXRXX'),
};

/** Щитки ног от строки колена вниз: S — спереди (4 px ноги), E — сбоку (0 — зад, 3 — перед), N — ремни сзади. */
const LEGS: Record<Hard, Record<BodyDir, readonly string[]>> = {
  zaslon: {
    S: ['3542', '2431', 'kkkk', '3432', '2321', '.11.'],
    E: ['..56', '..45', 'kkkk', '..54', '..43', '...2'],
    N: ['....', 'kkkk', '....', 'kkkk'],
  },
  dozor: {
    S: ['....', '3542', '2431', '.kk.'],
    E: ['....', '..45', '..34', 'kkkk'],
    N: ['....', '....', 'kkkk'],
  },
};
// ——— Части ———
/** Каска ВС (щиток опущен или поднят) или закрытый шлем спецотряда — с деталями бойца. */
export function cpHelmet(u: Grid, sp: PixelSpec, dir: BodyDir): void {
  const closed = sp.head !== 'flak';
  const up = !closed && sp.detail?.visor === 'up';
  const a = closed ? HELMET.dozor[dir] : up ? OPEN[dir] : HELMET.zaslon[dir];
  const trim = sp.headTrim || sp.trim;
  stamp(u, a, sp.headColor, sp, trim);
  if (closed && dir === 'S' && sp.detail?.mask === 'one') for (const f of ONE_FILTER) stamp(u, f, sp.headColor, sp, trim);
  // Клетки купола — для чехла и сетки: тон вещи выше визора и щитка.
  const dome: [number, number][] = [];
  a.rows.slice(0, dir === 'S' ? 6 : 8).forEach((r, j) => { for (let i = 0; i < r.length; i++) if (r[i] >= '0' && r[i] <= '8' && (j < 6 || dir === 'N' || i < 5)) dome.push([a.x + i, a.y + j]); });
  cpDomeDetails(u, sp, dir, closed, dome);
  if (up) stamp(u, RAISED[dir], sp.headColor, sp, trim);
  cpTail(u, sp, dir);
}

/** Броня на корпусе; long — поверх шинели (пояс и паховая пластина не видны). */
export function cpArmor(u: Grid, sp: PixelSpec, dir: BodyDir, long: boolean): void {
  const set = cpSet(sp);
  if (!set) return;
  stamp(u, BODY[set][dir], sp.armorColor, sp, sp.trim);
  if (set === 'dozor' && !long) stamp(u, BELT[dir], sp.armorColor, sp, sp.trim);
}

/** Наплечники с нашивками: полосы звания у сержанта и инструктора, золотой кант погон у офицеров, крест медика. */
export function cpCaps(u: Grid, sp: PixelSpec, dir: BodyDir): void {
  const set = cpSet(sp);
  if (!set) return;
  const heavy = set === 'zaslon' || sp.acc.has('bigPads') || sp.detail?.arms === 'big';
  const pads = cpPads(sp);
  // Только левый наплечник: спереди — справа по рисунку, сзади — слева, сбоку (правый бок) его не видно.
  const one = pads === 'left' && dir !== 'E';
  const a = CAPS[heavy ? 'zaslon' : 'dozor'][dir];
  if (set !== 'light' && (pads === 'both' || one)) stamp(u, one ? { ...a, rows: a.rows.map((r) => (dir === 'S' ? '.'.repeat(8) + r.slice(8) : r.slice(0, 8))) } : a, sp.armorColor, sp, sp.trim);
  const spans: [number, number][] = dir === 'E' ? [[11, 13]] : [[5, 6], [17, 18]];
  const strip = (y: number, c: string) => {
    for (const [a, b] of spans) for (let x = a; x <= b; x++) u.set(x, y, x === b ? shade(c, G.stripEdge) : c);
  };
  // У облегчённого жилета шевроны — на рукаве (pixelBody.sleeveMarks), на плече — только погоны.
  if (sp.acc.has('chevrons') && set !== 'light') {
    strip(15, sp.trim);
    if (heavy) strip(17, sp.trim);
  }
  if (sp.acc.has('epaulettes')) strip(13, INK.Y);
  if (sp.acc.has('medic')) {
    const x = dir === 'E' ? 11 : dir === 'S' ? 16 : 4;
    stamp(u, art(x, 14, 'XRX', 'RRR', 'XRX'), sp.armorColor, sp, sp.trim);
  }
  if (set !== 'light') cpArmDetails(u, sp, dir, heavy);
}
/** Ключ наплечников для кэша рук к делу (руки общие у одинаковых рукавов); нет их — пусто. */
export function cpCapsKey(sp: PixelSpec): string {
  const set = cpSet(sp);
  if (!set) return '';
  const a = sp.acc;
  return `${set}${a.has('bigPads') ? 2 : ''}${sp.armorColor}${sp.trim}${a.has('chevrons') ? 'c' : ''}${a.has('epaulettes') ? 'g' : ''}${a.has('medic') ? 'm' : ''}|${cpArmKey(sp)}`;
}

/** Навесное поверх брони: рация с антенной, фонарь, планшет, гранаты, подсумки на поясе, аксельбант. */
export function cpAccessories(u: Grid, sp: PixelSpec, dir: BodyDir, long: boolean): void {
  const set = cpSet(sp);
  if (!set) return;
  cpBodyDetails(u, sp, dir, set, long);
  if (dir === 'N') return;
  const a = sp.acc;
  const side = dir === 'E';
  const put = (x: number, y: number, ...rows: string[]) => stamp(u, art(x, y, ...rows), sp.armorColor, sp, sp.trim);
  if (a.has('radio')) {
    if (side) put(14, 13, 'mn', 'cD', 'nD', 'DD');
    else put(13, 13, 'mnk', 'cDk', 'nDk', 'DDk');
  }
  if (a.has('lamp')) put(side ? 15 : 8, set === 'dozor' ? 13 : 14, 'm', 'f');
  if (a.has('aiguillette') && !side) for (const [x, y] of [[15, 14], [14, 15], [14, 16], [13, 17]]) u.set(x, y, y % 2 ? INK.y : INK.Y);
  if (a.has('grenades')) {
    if (side) put(15, 21, 'O', 'o');
    else put(7, 21, 'O.O', 'o.o');
  }
  if (a.has('scanner')) put(side ? 14 : 14, 21, 'cD', 'Dk');
  if (a.has('pouches')) put(side ? 13 : 13, 22, 'nB', 'Bb');
}

/**
 * Тонкие линии поверх готового кадра (без контура): антенны бойца и рации на груди. part — только то, что стоит на
 * шлеме или на теле (у упавшего голова и тело поворачиваются отдельно).
 */
export function cpThin(sp: PixelSpec, dir: BodyDir, part?: 'head' | 'torso'): [number, number, string][] {
  if (!cpSet(sp) && !sp.detail) return [];
  const onHead = sp.detail?.aerial === 'stub';
  const out = part && onHead !== (part === 'head') ? [] : cpAerial(sp, dir);
  if (part === 'head') return out;
  const tall = sp.detail?.aerial === 'whip' || sp.detail?.aerial === 'twin';
  if (sp.acc.has('radio') && !tall && dir !== 'N' && cpSet(sp)) for (let y = 12; y >= 9; y--) out.push([dir === 'E' ? 16 : 18, y, y === 9 ? INK.M : INK.m]);
  return out;
}

/** Что за спиной: ранец, щит, радиостанция, скатка — сбоку до корпуса, сзади поверх брони. */
export function cpBack(u: Grid, sp: PixelSpec, dir: 'E' | 'N'): void {
  if (sp.pack && sp.packHard) cpPack(u, sp, dir);
  cpBackDetails(u, sp, dir);
}
function cpPack(u: Grid, sp: PixelSpec, dir: 'E' | 'N'): void {
  if (!sp.pack) return;
  stamp(u, PACK[dir], sp.pack, sp, sp.trim);
  if (dir === 'N' && sp.acc.has('medic')) {
    for (let y = 15; y <= 19; y++) for (let x = 8; x <= 14; x++) u.set(x, y, ramp(sp.pack)[x > 12 ? 3 : 4]);
    stamp(u, PACK.cross, sp.pack, sp, sp.trim);
  }
}

/** Щитки на ноге спереди или сзади: x — левый край ноги, knee — строка колена, bottom — последняя строка штанины. */
export function cpLegs(g: Grid, sp: PixelSpec, x: number, knee: number, bottom: number, back: boolean): void {
  const set = cpSet(sp);
  if (!set) return;
  if (set !== 'light') {
    const rows = LEGS[set][back ? 'N' : 'S'];
    const base = sp.knees ?? sp.armorColor;
    const last = sp.detail?.plates === 'knee' ? 3 : rows.length;
    for (let j = 0; j < last && knee + j <= bottom; j++) stamp(g, art(x, knee + j, rows[j]), base, sp, sp.trim);
  }
  // Правая нога бойца: спереди — левая по рисунку, сзади — правая.
  cpThigh(g, sp, x, knee, back, back ? x >= 12 : x < 12);
}
/** Щиток ноги сбоку: цвет пикселя по ряду j от бедра и столбцу i (0 — зад, 3 — перед); пусто — null. */
export function cpLegE(sp: PixelSpec, j: number, i: number, far: boolean): string | null {
  const set = cpSet(sp);
  if (!set) return null;
  const tones = ramp(sp.knees ?? sp.armorColor);
  const row = set === 'light' || (sp.detail?.plates === 'knee' && j > 6) ? undefined : LEGS[set].E[j - 4];
  const ch = (row && row[i] !== '.' ? row[i] : null) ?? (far ? null : cpThighE(sp, j, i));
  return ch ? inkOf(ch, tones, sp, sp.trim, null) : null;
}

/** Проверка карт (тест, лист): ширина строк одинакова, знаки известны. */
export function cpArtErrors(): string[] {
  const bad: string[] = [];
  const views = (name: string, v: Views) => { for (const d of ['S', 'E', 'N'] as BodyDir[]) bad.push(...artErrors(`${name} ${d}`, v[d])); };
  views('каска', HELMET.zaslon);
  views('каска, щиток поднят', OPEN);
  views('шлем', HELMET.dozor);
  for (const set of ['light', 'zaslon', 'dozor'] as CpSet[]) views(`${set} корпус`, BODY[set]);
  for (const set of ['zaslon', 'dozor'] as Hard[]) {
    views(`${set} плечи`, CAPS[set]);
    for (const d of ['S', 'E', 'N'] as BodyDir[]) bad.push(...artErrors(`${set} ноги ${d}`, art(0, 0, ...LEGS[set][d])));
  }
  views('пояс', BELT);
  bad.push(...artErrors('ранец E', PACK.E), ...artErrors('ранец N', PACK.N));
  return bad;
}
