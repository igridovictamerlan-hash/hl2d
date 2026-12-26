/**
 * Одежда горожан картами пикселей (docs/rendering.md «Горожане»): верх, рубахи, платья, комбинезоны, уборы, шарфы, сумки.
 * Координаты — силуэта 24×36. Цифры 0–8 — тон ткани (4 — свой цвет, больше — светлее), i j l — то, что под распахнутым
 * верхом (светлее, свой, темнее), k K — брюки под ним, U T t — отделка (мех, атлас, жилет), s z — кожа, остальные буквы — CIVIL.ink; точка —
 * пусто. Фактура (вязка, рогожа, мех, стёжка) и рисунок ткани (клетка, полоска, цветы) ложатся поверх тонов.
 */
import { CIVIL } from '../../config/civilWear';
import { mix, shade, type Grid, type Pattern } from './grid';
import type { BodyDir } from './pixelBody';
import type { PixelSpec } from './pixelSpec';

const INK = CIVIL.ink;
const toneCache = new Map<string, string[]>();
export function tones(base: string): string[] {
  let v = toneCache.get(base);
  if (!v) {
    v = CIVIL.tones.map((k) => (k === 0 ? base : k < 0 ? mix(base, CIVIL.dark, -k) : mix(base, CIVIL.light, k)));
    toneCache.set(base, v);
  }
  return v;
}
const hash = (x: number, y: number): number => (Math.imul(x + 31, 73856093) ^ Math.imul(y + 17, 19349663)) >>> 0;

// ——— Фактура ткани: сдвиг тона в пикселе ———
type Tex = (x: number, y: number) => number;
const TEX: Record<string, Tex> = {
  quilt: (x, y) => (y === 17 || y === 21 ? -1 : (x - 6) % 3 === 0 ? -1 : 0),
  tweed: (x, y) => { const h = (hash(x, y) >>> 7) % 9; return h === 0 ? -1 : h === 1 ? 1 : 0; },
  weave: (x, y) => ((x + y) & 1 ? 0 : -1),
  knit: (x, y) => (((x + (y >> 1)) & 1) === 0 ? 0 : -1),
  rib: (x) => (x & 1 ? 0 : -1),
  fur: (x, y) => { const h = Math.imul(hash(x, (y + (x & 1) * 2) >> 2), 0x85ebca6b) >>> 24; return h < 60 ? 1 : h > 190 ? -1 : 0; },
  pin: (x) => ((x - 6) % 3 === 2 ? 1 : 0),
};
const OUTER_TEX: Partial<Record<string, string>> = { quilted: 'quilt', ragcoat: 'tweed', sack: 'weave', cardigan: 'knit', blazer: 'tweed', suit: 'pin', fur: 'fur' };

// ——— Рисунок ткани: где второй цвет ———
type Print = (x: number, y: number) => boolean;
const PRINT: Record<string, Print> = {
  stripes: (_x, y) => (y & 1) === 0,
  plaid: (x, y) => (x - 6) % 4 === 1 || (y - 13) % 4 === 1,
  argyle: (x, y) => Math.abs(((x - 5) % 5) - 2) + Math.abs(((y - 13) % 5) - 2) <= 1,
  dots: (x, y) => (y % 2 === 0) && (x + (y % 4)) % 4 === 1,
  flowers: (x, y) => ((x + (y >> 1)) & 1) === 0 && (y & 1) === 0 && (hash(x, y) >>> 9) % 3 === 0,
  stripe: (x) => (x - 6) % 3 === 1,
  check: (x, y) => (x - 6) % 3 === 0 || (y - 13) % 3 === 0,
};
/** Рисунок и второй цвет нижней вещи (у платья — свой ситец по внешности). */
function printOf(sp: PixelSpec): [Print, string] | null {
  if (sp.pattern && sp.pattern !== 'knit' && PRINT[sp.pattern]) return [PRINT[sp.pattern], sp.pattern2];
  const c = sp.civ;
  if (sp.topKind === 'dress' && c && c.print !== 'plain') return [PRINT[c.print], c.print === 'check' || c.print === 'stripe' ? shade(sp.top, -0.3) : c.accent];
  return null;
}

interface Paint { base: string; inner?: string; pants?: string; trim?: string; tex?: Tex; print?: [Print, string] | null; skin: string }
function stamp(u: Grid, x0: number, y0: number, rows: readonly string[], P: Paint): void {
  const main = tones(P.base);
  const alt = P.print ? tones(P.print[1]) : main;
  const inner = tones(P.inner ?? P.base);
  const trim = tones(P.trim ?? P.base);
  for (let j = 0; j < rows.length; j++) for (let i = 0; i < rows[j].length; i++) {
    const ch = rows[j][i];
    if (ch === '.') continue;
    const x = x0 + i;
    const y = y0 + j;
    let c: string;
    if (ch >= '0' && ch <= '8') {
      const set = P.print?.[0](x, y) ? alt : main;
      c = set[Math.max(0, Math.min(8, +ch + (P.tex?.(x, y) ?? 0)))];
    } else switch (ch) {
      case 'i': c = inner[6]; break;
      case 'j': c = inner[4]; break;
      case 'l': c = inner[2]; break;
      case 'U': c = trim[6]; break;
      case 'T': c = trim[4]; break;
      case 't': c = trim[2]; break;
      case 'k': c = P.pants ?? inner[2]; break;
      case 'K': c = shade(P.pants ?? inner[2], -0.25); break;
      case 's': c = P.skin; break;
      case 'z': c = shade(P.skin, -0.2); break;
      case 'Z': c = y & 1 ? INK.M : INK.m; break;
      default: c = INK[ch];
    }
    u.set(x, y, c);
  }
}

// ——— Корпус: карты спереди и сзади — 12 столбцов от x = 6, с y = 13; сбоку — 10 столбцов от x = 7 ———
const BACK = [
  '..66665554..',
  '.6666555443.',
  '.6555555443.',
  '.6555545443.',
  '.6555545433.',
  '.6545555443.',
  '.6545545443.',
  '.6555545433.',
  '.6555455443.',
  '.6554455433.',
  '.5444444332.',
];
const BACK_LONG = [...BACK.slice(0, 9),
  '.6554455433.',
  '655544554432',
  '655544554432',
  '655454554432',
  '655454545432',
  '654454545332',
  '443343434321',
];
/** Своя спина: строки y → замена, «_» — оставить как было. */
function back(long: boolean, edit: Record<number, string>): string[] {
  const rows = [...(long ? BACK_LONG : BACK)];
  for (const [y, s] of Object.entries(edit)) rows[+y - 13] = [...s].map((c, i) => (c === '_' ? rows[+y - 13][i] : c)).join('');
  return rows;
}
/** Бок: корпус под рукой одинаков, различается перед — f1 (кромка) и f2 (за ней) по строкам. */
function side(f1: string, f2: string, long = false, belt = -1): string[] {
  const n = f1.length;
  return Array.from({ length: n }, (_, j) => {
    const y = 13 + j;
    if (y === belt) return '..DDdDDDd.';
    if (j === 0) return '...6655' + (f2[0] === '.' ? '4' : f2[0]) + (f1[0] === '.' ? '.' : f1[0]) + '.';
    if (y === 12 + n) return long ? '.443333' + '3' + f2[j] + f1[j] : '..44333' + f2[j] + f1[j] + '.';
    return long && y > 22 ? '.655544' + '3' + f2[j] + f1[j] : '..65' + (j % 3 ? '5' : '4') + '44' + f2[j] + f1[j] + '.';
  });
}
interface Wear { s: readonly string[]; n: readonly string[]; e: readonly string[] }
const OUTER: Record<string, Wear> = {
  // Ватник: стойка, планка с пуговицами, накладные карманы.
  quilted: {
    s: ['..67766754..', '.6656725443.', '.6655B25443.', '.6555525443.', '.6555525443.', '.6555B25443.', '.6555525443.', '.6622525223.', '.6555B25443.', '.6555525443.', '.4333323222.'],
    n: back(false, { 13: '..67777654..', 14: '.5555444332.', 20: '._222B222__.', 23: '.4333333222.' }),
    e: side('66B66B66B63', '65544444443'),
  },
  // Рваное пальто: перекошенный отворот, разные пуговицы, бахрома по подолу.
  ragcoat: {
    s: ['..567jj654..', '.65672j7543.', '.6556726543.', '.5655B25443.', '.6545524543.', '.6554525433.', '.565M525443.', '.6222525224.', '.6545524443.', '.6455g25443.', '654554254432', '655454253432', '645544254432', '654454253433', '453443243322', '3.32.32.23.2'],
    n: back(true, { 13: '..56666554..', 14: '.6777665443.', 15: '.5333333322.', 23: '______2_____', 24: '______2_____', 25: '______2_____', 26: '5_____2____3', 27: '453443243322', 28: '33.2.32.3.22' }),
    e: side('66B64B65B6464532', '6554444444443432', true),
  },
  // Мешковина: ворот на верёвке, края рваные, шов через край.
  sack: {
    s: ['..56rRrR54..', '.6655555443.', '665555555443', '655555554443', '655R55554443', '655R55554433', '655R55544433', '655555554443', '655555554443', '655555R54443', '655555R54433', '544454444332', '4.443.43.332'],
    n: ['..56rRrR54..', '.6655555443.', '665555555443', '655555554443', '655555554443', '655555554433', '655555544433', '655R55554443', '655R55554443', '655R55554443', '655555554433', '544454444332', '44.43.343.32'],
    e: ['...6rRr4..', '..665544..', '.66555443.', '.65555443.', '.65555443.', '.65555443.', '.65555443.', '.65555443.', '.65555443.', '.65555443.', '.65555443.', '.54444332.', '.4.43.32..'],
  },
  // Кофта: планка с пуговицами, карманы, резинка.
  cardigan: {
    s: ['..56ijjl54..', '.656ijjl643.', '.6556ij6443.', '.655Bij7443.', '.6556ij6443.', '.655Bij7443.', '.6556ij6443.', '.6776ij7763.', '.622Bij2223.', '.6556ij6443.', '.4343ij3432.'],
    n: back(false, { 13: '..67777654..', 22: '.5454545343.', 23: '.4343434232.' }),
    e: side('jjjjjjjjjjj', '76666666664'),
  },
  // Куртка на молнии: кокетка, молния, карманы наискось, манжеты и пояс на резинке.
  zip: {
    s: ['..767ij754..', '.6577Z27543.', '.5333Z23322.', '.6555Z25443.', '.6511Z25443.', '.6555Z25443.', '.6555Z25443.', '.6525Z25243.', '.6552Z22443.', '.6555Z25443.', '.3232Z23221.'],
    n: back(false, { 13: '..77776654..', 15: '.5333333322.', 16: '._7_______4.', 23: '.3232323221.' }),
    e: side('7ZZZZZZZZZ2', '66354442443'),
  },
  // Пиджак: лацканы, клапаны карманов, одна пуговица.
  blazer: {
    s: ['..57ijjl74..', '.657ijjl743.', '.6572ij2743.', '.6567ij7643.', '.6557ij7443.', '.65562j5443.', '.6555B25443.', '.6555525443.', '.6222525222.', '.6555525443.', '.44443.4332.'],
    n: back(false, { 13: '..67777654..', 20: '______2_____', 21: '______2_____', 22: '______2_____', 23: '.44443.3332.' }),
    e: side('jjjj5B55553', '77766444243'),
  },
  // Плащ-тренч: двубортный, погончики, кокетка, пояс с пряжкой, карманы.
  trench: {
    s: ['..77ijjl76..', '.7677ij7754.', '.56677j7643.', '.6655772543.', '.65B552B443.', '.6555552443.', '.65B552B443.', '.6555552443.', '.2222GG2221.', '.6555552443.', '655B552B4432', '655555524432', '652255522432', '655555524432', '654555523432', '443443312321'],
    n: back(true, { 13: '..77776655..', 14: '.7666655443.', 16: '.6555555443.', 17: '.3333333322.', 21: '.2222222221.', 23: '______2_____', 24: '______2_____', 25: '______2_____', 26: '______2_____', 27: '______2_____', 28: '443343234321' }),
    e: side('7jj6666622666663', '7766544422444443', true),
  },
  // Бушлат: большой воротник, два ряда пуговиц, прорезные карманы.
  peacoat: {
    s: ['..77ijj765..', '.7677ij7764.', '.65677j7643.', '.6556772443.', '.65T552T443.', '.6555552443.', '.65T552T443.', '.6255552423.', '.62T552T423.', '.6555552443.', '.4444441332.'],
    n: back(false, { 13: '..77777665..', 14: '.6777776543.', 15: '.6333333323.', 19: '______3_____', 20: '______3_____', 21: '______3_____', 22: '______3_____' }),
    e: side('77766T66T63', '77655444243'),
  },
  // Тройка: пиджак нараспашку, жилет в пуговицах.
  suit: {
    s: ['..57ijjl74..', '.657ijjl743.', '.657TijT743.', '.657TTGt743.', '.655TTTt543.', '.655TTGt443.', '.655TTTt443.', '.622TTGt223.', '.655TTTt443.', '.6555tt4443.', '.4444..3332.'],
    n: back(false, { 13: '..67777654..', 20: '______2_____', 21: '______2_____', 22: '______2_____', 23: '.44443.3332.' }),
    e: side('jjTTTTTTTtt', '77665444244'),
  },
  // Пальто с меховым воротником и манжетами.
  camel: {
    s: ['.UTUijlTUTt.', '.TUTTijTTUt.', '.6TUTijTtT3.', '.65UTijTt43.', '.6556ij5443.', '.655Bij5443.', '.6556ij5443.', '.6556ij5443.', '.6226ij5223.', '.6556DD5443.', '65556kK54432', '65556kK54432', '65546kK54432', '65556kK54432', '55456kK54332', '44444kK33321'],
    n: back(true, { 13: '.UTUTTUTTTt.', 14: '.TUTUTTUTTt.', 15: '.6tTtTtTtt3.', 20: '._22B22B22_.', 23: '______2_____', 24: '______2_____', 25: '______2_____', 26: '______2_____', 27: '______2_____', 28: '444433233321' }),
    e: side('TTTjjjjjjjDkk553', 'UTT6666663666443', true),
  },
  // Шуба: пышный воротник, ворс клочьями.
  fur: {
    s: ['.8788778776.', '.7877887765.', '676565566554', '665555355443', '655555355443', '655555355443', '655555355443', '655555355443', '655555355443', '655555355443', '655555355443', '655555355443', '655555355443', '655555355443', '555545344433', '454343343232'],
    n: ['.8787877876.', '.7878787765.', '676767665554', '665555555443', '655555554443', '655555554443', '655555554443', '655555554443', '655555554443', '655555554443', '655555554443', '655555554443', '655555554443', '655555554443', '555545544433', '454343343232'],
    e: ['..887877..', '.78787876.', '.67665554.', '.65555443.', '.65555443.', '.65555443.', '.65555443.', '.65555443.', '.65555443.', '.65555443.', '.655554433', '.655554433', '.655554433', '.655554433', '.555444333', '.434343232'],
  },
  // Френч: стойка, накладные карманы, золотые пуговицы, ремень.
  french: {
    s: ['..56777754..', '.6555G25443.', '.6777527773.', '.6525G25243.', '.6335525333.', '.6555G25443.', '.6555525443.', '.6555525443.', '.DDDDGGDDDd.', '.6777G27773.', '.5333413332.'],
    n: back(false, { 13: '..67777654..', 21: '.DDDDDDDDDd.', 22: '______2_____', 23: '.44443.3332.' }),
    e: side('66G66G66.G3', '65544444244', false, 21),
  },
  // Смокинг: атласные лацканы, манишка с запонками.
  tux: {
    s: ['..5TijjlT4..', '.65TijjlT43.', '.65TTiBTT43.', '.655TijT443.', '.655TBjT443.', '.6555TT5443.', '.6555B25443.', '.6555525443.', '.6222525222.', '.6555525443.', '.44443.4332.'],
    n: back(false, { 13: '..5TTTTTT4..', 20: '______2_____', 21: '______2_____', 22: '______2_____', 23: '.44443.3332.' }),
    e: side('jjjjTB55553', 'TTTT5444243'),
  },
  // Халат: отвороты, карманы, планка.
  labcoat: {
    s: ['..67ijjl75..', '.667ijjl754.', '.6567ij7543.', '.6556ij5443.', '.6556ij5443.', '.6556ij5443.', '.655Bij5443.', '.6556ij5443.', '.6226ij5223.', '.6536DD5343.', '65536kK53432', '6555BkK54432', '65556kK54432', '65546kK54432', '65556kK54432', '54445kK43332'],
    n: back(true, { 13: '..77776654..', 20: '._B2222B2__.', 23: '______2_____', 24: '______2_____', 25: '______2_____', 26: '______2_____', 27: '______2_____' }),
    e: side('jjjjjjjjjjDkk653', '7766666663666443', true),
  },
};
OUTER.suitcoat = OUTER.blazer;
OUTER.robe = {
  s: ['..66szzs54..', '.6655z54443.', '.6555254443.', '.6555B54443.', '.6545254433.', '.6555254443.', '.6555B54443.', '.6555254433.', '.6777277743.', '.6525225243.', '655522522432', '655452545432', '655552554432', '655452545432', 'tttttttttttt', '554442443321'],
  n: back(true, { 13: '..66666554..', 14: '.6666655443.', 27: 'tttttttttttt' }),
  e: side('z554545545545353', '6544444444444243', true),
};

const TOP: Record<string, Wear> = {
  undershirt: {
    s: ['..s66ss54s..', '.s665ss543s.', '.s65555444s.', '.6555554443.', '.6555545443.', '.6545554443.', '.6555554433.', '.6554554443.', '.6555455443.', '.6555545433.', '.4444443332.'],
    n: ['..s66ss54s..', '.s66655543s.', '.s65555444s.', '.6555554443.', '.6555545443.', '.6545554443.', '.6555554433.', '.6554554443.', '.6555455443.', '.6555545433.', '.4444443332.'],
    e: ['...s665s..', '..s6555s..', '..6555544.', '..6555443.', '..6554443.', '..6555443.', '..6545443.', '..6555443.', '..6555443.', '..6554443.', '..4443332.'],
  },
  tee: {
    s: ['..667zz654..', '.6656665443.', '.6655555443.', '.6555554443.', '.6545555443.', '.6555545443.', '.6555455433.', '.6554555443.', '.6555545443.', '.6545455433.', '.4444443332.'],
    n: back(false, { 13: '..66777654..' }),
    e: side('66555555554', '65544454443'),
  },
  shirt: {
    s: ['..778zz864..', '.6678828543.', '.6655B24443.', '.6555527773.', '.6555B23333.', '.6545523543.', '.6555B23333.', '.6554524443.', '.6555B25433.', '.5654524433.', '.DDDDMMDDDd.'],
    n: back(false, { 13: '..77777765..', 14: '.6777777643.', 15: '.6333333323.', 16: '______3_____', 17: '______3_____', 23: '.DDDDDDDDDd.' }),
    e: side('86B66B66B6.', '87544454444', false, 23),
  },
  sweater: {
    s: ['..57575754..', '.6666665443.', '.6635735443.', '.6653753443.', '.6635735443.', '.6653753443.', '.6635735443.', '.6653753443.', '.6635735443.', '.5454545343.', '.4343434232.'],
    n: back(false, { 13: '..57575754..', 22: '.5454545343.', 23: '.4343434232.' }),
    e: side('55665566553', '75545454454'),
  },
  turtleneck: {
    s: ['..67676754..', '.6666665443.', '.6655555443.', '.6555554443.', '.6555545443.', '.6545554443.', '.6555554433.', '.6554545443.', '.6555455443.', '.6555545433.', '.DDDDMMDDDd.'],
    n: back(false, { 13: '..67676754..', 23: '.DDDDDDDDDd.' }),
    e: side('6655555555.', '76444444444', false, 23),
  },
  blouse: {
    s: ['..87878775..', '.6787787653.', '.6658785443.', '.6556W64443.', '.6545564443.', '.6655W54543.', '.6545564443.', '..655W5443..', '..65455443..', '..54545433..', '..DDDDDDDd..'],
    n: back(false, { 13: '..87878775..', 14: '.7777776543.', 20: '..65555443..', 21: '..65455443..', 22: '..54545433..', 23: '..DDDDDDDd..' }),
    e: ['...878788.', '..6678787.', '..6554477.', '..655446W.', '..6554446.', '..655446W.', '..6554445.', '...65445..', '...65444..', '...54443..', '...DDDDd..'],
  },
  dress: {
    s: ['..776zz764..', '.66776z6543.', '.6656766443.', '.6655555443.', '.6555554443.', '.6554545433.', '..65544443..', '..55454433..', '..11111110..', '..66555443..', '.6655545443.', '665554554432', '656554554432', '656545545432', '655545545432', '545434434321'],
    n: ['..77777654..', '.6666B55443.', '.6655B55443.', '.6655B54443.', '.6555B54443.', '.6554545433.', '..65544443..', '..55454433..', '..11111110..', '..66555443..', '.6655545443.', '665554554432', '656554554432', '656545545432', '655545545432', '545434434321'],
    e: ['...6766z..', '..6655576.', '..6655556.', '..6554455.', '..6554445.', '..5544445.', '...554444.', '...454443.', '...111110.', '...654443.', '..6554443.', '.665544443', '.655544443', '.655454443', '.655454443', '.444343332'],
  },
  jumpsuit: {
    s: ['..6TTzzTT4..', '.665TZ2T543.', '.6655Z25443.', '.6777Z27773.', '.6535Z25343.', '.6333Z23333.', '.6545Z25443.', '.6555Z24443.', '.2222MM2221.', '.6525Z25243.', '.6552Z22443.'],
    n: back(false, { 13: '..6TTTTTT4..', 14: '.6777666543.', 15: '.5333333322.', 21: '.2222222221.', 22: '._7772777__.', 23: '._5552555__.' }),
    e: side('TZ66566ZZ66', 'T5544443244'),
  },
};
TOP.jumpsuit = { ...TOP.jumpsuit, e: TOP.jumpsuit.e.map((r, j) => (j === 8 ? '..2222221.' : r)) };
/** Юбка из-под короткого верха и блузки: с y = 23. */
const SKIRT: Wear = {
  s: ['.6655545443.', '665554554432', '656554554432', '656545545432', '655545545432', '545434434321'],
  n: ['.6655545443.', '665554554432', '656554554432', '656545545432', '655545545432', '545434434321'],
  e: ['..6554443.', '.665544443', '.655544443', '.655454443', '.655454443', '.444343332'],
};

const at = (w: Wear, dir: BodyDir): readonly string[] => (dir === 'S' ? w.s : dir === 'N' ? w.n : w.e);
/** Корпус в гражданской одежде вместо общего прямоугольника; false — такой вещи здесь нет, рисует pixelBody. */
/** Есть ли у верхней вещи (а без верха — у нижней) свой рисунок. */
export const civilWears = (sp: PixelSpec): boolean => (sp.outer ? sp.outer in OUTER : !sp.camo && sp.topKind in TOP);
export const civilHatted = (sp: PixelSpec): boolean => !!sp.head && sp.head in HATS;
export function civilTorso(u: Grid, sp: PixelSpec, dir: BodyDir): boolean {
  if (!sp.fine) return false;
  const W = sp.outer ? OUTER[sp.outer] : TOP[sp.topKind];
  if (!W) return false;
  const x = dir === 'E' ? 7 : 6;
  const print = printOf(sp);
  const skirt = sp.skirt && !(sp.outer && W.s.length > 13) && !(sp.topKind === 'dress' && !sp.outer);
  if (skirt) stamp(u, x, 23, at(SKIRT, dir), { base: sp.skirt!, print: sp.topKind === 'dress' ? print : null, skin: sp.skin });
  if (sp.outer) {
    const trim = sp.outer === 'fur' ? shade(sp.outerColor, 0.2) : sp.outer === 'peacoat' ? sp.outerTrim ?? INK.w : sp.outerTrim ?? shade(sp.outerColor, sp.outer === 'camel' ? -0.45 : 0.12);
    const name = OUTER_TEX[sp.outer];
    stamp(u, x, 13, at(W, dir), { base: sp.outerColor, inner: sp.top, pants: sp.pants, trim, tex: name ? TEX[name] : undefined, skin: sp.skin });
    return true;
  }
  const knit = sp.topKind === 'sweater' ? (sp.pattern === 'argyle' ? TEX.rib : TEX.knit) : sp.topKind === 'turtleneck' ? TEX.rib : undefined;
  let rows = at(W, dir);
  // Свитер с ромбами — гладкий, узор свой.
  if (sp.topKind === 'sweater' && sp.pattern === 'argyle' && dir === 'S') rows = rows.map((r, j) => (j > 1 && j < 9 ? '.6555555443.' : r));
  // Комбинезон без молнии — на пуговицах.
  if (sp.topKind === 'jumpsuit' && !sp.zip) rows = rows.map((r, j) => r.replace('Z', j % 2 ? 'B' : '5'));
  stamp(u, x, 13, rows, { base: sp.top, trim: sp.collar ?? shade(sp.top, 0.16), tex: sp.pattern === 'argyle' ? undefined : knit, print, skin: sp.skin });
  // Ворот водолазки — под подбородок.
  if (sp.frayed && sp.skirt) for (let i = 6; i < 18; i += 3) u.set(i, 28, null);
  if (sp.topKind === 'turtleneck') stamp(u, dir === 'E' ? 10 : 9, 12, [dir === 'E' ? '6754' : '.6754.'], { base: sp.top, skin: sp.skin });
  return true;
}

// ——— Рукава и брюки: фактура по строкам, поверх неё — объём (part) ———
/** Рукав той же ткани, что верх; заплаты на локтях, шов и манжета. busy — рука за делом: только ткань (локоть и кисть не на своих строках). */
export function civilSleeve(sp: PixelSpec, busy = false): Pattern | undefined {
  if (!sp.fine) return undefined;
  const elbow = sp.civ?.sleeve === 'elbow' && !busy ? CIVIL.elbow : null;
  const name = sp.outer ? OUTER_TEX[sp.outer] : sp.topKind === 'sweater' ? 'knit' : sp.topKind === 'turtleneck' ? 'rib' : undefined;
  const tex = name && name !== 'fur' ? TEX[name] : name ? TEX.fur : undefined;
  const print = sp.outer ? null : printOf(sp);
  const c = sp.outer ? sp.outerColor : sp.top;
  if (sleeveBare(sp) || (busy && !tex && !print)) return undefined;
  const main = tones(c);
  const alt = print ? tones(print[1]) : main;
  return (x, y) => {
    if (elbow && (y === 18 || y === 19)) return elbow;
    const p = print?.[0](x, y);
    const fold = busy ? 0 : y === 14 || y === 17 || y === 22 ? 1 : y === 19 || y === 21 ? -1 : 0;
    const k = Math.max(0, Math.min(8, 4 + (tex?.(x, y) ?? 0) + fold));
    return p ? alt[k] : k === 4 ? null : main[k];
  };
}
const sleeveBare = (sp: PixelSpec): boolean => sp.topKind === 'undershirt' && !sp.outer;
/** Чем рисунок рукава отличается от простого — в ключи слоёв рук. */
export function sleeveKey(sp: PixelSpec): string {
  if (!sp.fine) return '';
  const p = sp.outer ? null : sp.pattern ? `${sp.pattern}${sp.pattern2}` : sp.topKind === 'dress' ? `${sp.civ?.print}${sp.civ?.accent}` : sp.topKind;
  return `${p ?? OUTER_TEX[sp.outer!] ?? 'c'}${sp.civ?.sleeve === 'elbow' ? 'e' : ''}`;
}
/** Брюки: стрелка, клетка, вельвет, заплаты на коленях, отвороты; валенки — поверх штанин. */
export function civilPants(sp: PixelSpec): Pattern | undefined {
  const c = sp.civ;
  if (!sp.fine || !c) return undefined;
  const P = tones(sp.pants);
  const B = tones(sp.boots);
  const skirt = !!sp.skirt;
  return (x, y) => {
    if (sp.shoe === 'felt' && y >= 28) return y === 28 ? B[6] : B[(x + y) & 1 ? 4 : 3];
    if (skirt) return null;
    if (c.cloth === 'knees' && (y === 25 || y === 26 || y === 27) && (x === 9 || x === 10)) return y === 27 ? shade(CIVIL.knee, -0.2) : CIVIL.knee;
    let k = 4;
    if (c.cloth === 'stripe' && x % 3 === 0) k = 5;
    else if (c.cloth === 'check' && (x % 3 === 0 || y % 3 === 0)) k = x % 3 === 0 && y % 3 === 0 ? 2 : 3;
    else if (c.cloth === 'cord' && x & 1) k = 3;
    if (y === 25) k++;
    else if (y === 26 && x & 1) k--;
    if (c.tier !== 'poor' && y === 29) k = 2;
    else if (c.tier !== 'poor' && y === 30) k = 6;
    return k === 4 ? null : P[k];
  };
}
/** Обувь поверх общей формы: подошва, шнурки, галоши, блик; (x, y) — верх-лево, w — ширина, toe — куда носок (0 — к нам). */
export function civilShoe(g: Grid, sp: PixelSpec, x: number, y: number, w: number, toe: number): void {
  if (!sp.shoe) return;
  const B = tones(sp.boots);
  if (sp.shoe === 'felt') { for (let i = 0; i < w; i++) { g.over(x + i, y + 2, '#1f1d1c'); if (i > 0 && i < w - 1) g.over(x + i, y + 1, i === 1 ? '#3b3836' : '#2a2827'); } return; }
  if (sp.shoe === 'laced') {
    for (let i = 0; i < w; i++) g.over(x + i, y + 2, B[1]);
    const c = x + (toe ? (toe > 0 ? w - 3 : 2) : 2);
    g.over(c, y, B[7]);
    g.over(c, y + 1, B[6]);
    return;
  }
  g.over(x + (toe < 0 ? 1 : w - 2), y + 1, B[8]);
  g.over(x + 1, y, B[6]);
}

// ——— Мелочи поверх одежды ———
/** Фартук: лямки, нагрудник, завязки, карман. */
export function civilApron(u: Grid, sp: PixelSpec, dir: BodyDir, long: boolean): void {
  const P: Paint = { base: sp.apron!, skin: sp.skin };
  if (dir === 'S') stamp(u, 7, 13, ['..6....4..', '..6....4..', '..666554..', '..655544..', '..655544..', '..654544..', '..655544..', '2222222221', '.66555443.', '.65222543.', '.65444543.', '.65555443.', long ? '.65545443.' : '.54444332.', long ? '.54444332.' : '..........'], P);
  else if (dir === 'E') stamp(u, 9, 13, ['.....5..', '.....55.', '.....55.', '.....554', '.....544', '.....554', '.....544', '22222221', '....6544', '....5544', '....6544', '....5544', '....4433'], P);
  else stamp(u, 7, 13, ['..6....4..', '...6..4...', '....64....', '...6..4...', '..6....4..', '..........', '..........', '2222662221', '....54....', '...5..4...'], P);
}
/** Жилет со светоотражателем: вырез, застёжка, две полосы. */
export function civilHivis(u: Grid, sp: PixelSpec, dir: BodyDir): void {
  const P: Paint = { base: sp.hivis!, skin: sp.skin };
  if (dir === 'E') stamp(u, 9, 13, ['.6....5.', '.66..55.', '.665555.', '.665554.', 'WWWWWWw.', '.665554.', '.655554.', 'WWWWWWw.', '.655554.', '.544443.'].map((r) => r.slice(0, 7)), P);
  else stamp(u, 7, 13, dir === 'S'
    ? ['.76....54.', '.665..544.', '.6655Z544.', '.6555Z444.', 'WWWWWZWWWw', '.6555Z444.', '.6555Z444.', 'WWWWWZWWWw', '.6555Z444.', '.5444Z433.']
    : ['.76666554.', '.66655544.', '.6Ww5Ww44.', '.65Ww5Ww4.', 'WWWWWWWWWw', '.65555444.', '.65555444.', 'WWWWWWWWWw', '.65555444.', '.54444433.'], P);
}
/** Галстук кончается там, где застёгнут верх. */
const TIE_END: Partial<Record<string, number>> = { blazer: 18, suitcoat: 18, suit: 15, tux: 17, trench: 15, peacoat: 15, ragcoat: 14, zip: 13, quilted: 12, french: 12, fur: 12, sack: 12 };
/** На груди под верхней одеждой: галстук, бабочка, жемчуг. */
export function civilNeck(u: Grid, sp: PixelSpec, dir: BodyDir): boolean {
  if (!sp.fine) return false;
  const kind = sp.neck === 'tie' || sp.neck === 'bow' || sp.neck === 'pearls' ? sp.neck : sp.tie ? 'tie' : null;
  if (!kind) return false;
  if (dir === 'N') return true;
  const C = tones(sp.neck === kind ? sp.neckColor : sp.tie!);
  if (kind === 'tie') {
    const end = sp.outer ? TIE_END[sp.outer] ?? 20 : sp.topKind === 'sweater' ? 14 : 20;
    for (let y = 13; y <= end; y++) {
      const k = y === 13 ? 1 : (y & 1 ? 0 : 1);
      if (dir === 'E') { u.set(15, y, C[4 + k]); continue; }
      u.set(11, y, C[5 + (y % 3 === 0 ? 2 : 0)]);
      if (y < 20) u.set(12, y, C[y % 3 === 2 ? 5 : 3]);
    }
    if (dir === 'S') { u.set(11, 13, C[6]); u.set(12, 13, C[3]); }
  } else if (kind === 'bow') {
    if (dir === 'E') { u.set(14, 13, C[5]); u.set(15, 13, C[6]); u.set(15, 14, C[4]); return true; }
    [[10, 13, 6], [11, 13, 2], [12, 13, 5], [13, 13, 4], [9, 13, 5], [14, 13, 3], [9, 14, 4], [14, 14, 2]].forEach(([x, y, k]) => u.set(x, y, C[k]));
  } else {
    const pts = dir === 'E' ? [[13, 13], [14, 14], [15, 14]] : [[9, 13], [10, 14], [11, 15], [12, 15], [13, 14], [14, 13]];
    pts.forEach(([x, y], i) => u.set(x, y, i & 1 ? INK.w : '#fbf8ee'));
  }
  return true;
}
/** Поверх всего на шее: шарф с бахромой, шаль с каймой. */
export function civilScarf(u: Grid, sp: PixelSpec, dir: BodyDir): boolean {
  if (!sp.fine || (sp.neck !== 'scarf' && sp.neck !== 'shawl')) return false;
  const c = sp.civ;
  const P: Paint = { base: sp.neckColor, trim: shade(sp.neckColor, 0.35), skin: sp.skin };
  if (sp.neck === 'scarf') {
    P.tex = TEX.rib;
    if (c?.scarf === 'stripe') P.print = [(_x, y) => y === 15 || y === 17, c.accent];
    if (dir === 'S') stamp(u, 8, 11, ['.6....4.', '67766554', '56655443', '....6654', '....6543', '....6543', '....6543', '....6543', '....5.4.'], P);
    else if (dir === 'N') stamp(u, 8, 11, ['.666554.', '67766554', '56655443'], P);
    else stamp(u, 8, 11, ['..6....4', '.6776654', '66655443', '655.....', '654.....', '654.....', '654.....', '5.4.....'], P);
    return true;
  }
  if (dir === 'S') stamp(u, 6, 12, ['...66..66...', '..77677665..', '.7666766554.', '766T666T5543', '.66655T5543.', '..5T655T44..', '...566544...', '....5T4.....', '....6.4.....'], P);
  else if (dir === 'N') stamp(u, 6, 12, ['....6666....', '..77777665..', '.7666665554.', '766T66T55543', '.6665T65543.', '..566T5544..', '...566544...', '....5T4.....', '....6.4.....'], P);
  else stamp(u, 8, 12, ['..6666..', '.7766554', '76665543', '76T65T43', '.665T543', '..5T54..', '...54...'], P);
  return true;
}

const BAG_C = CIVIL.bags as Record<string, string>;
const strap = (u: Grid, x0: number, y0: number, x1: number, y1: number, c: string): void => {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let i = 0; i <= n; i++) u.over(Math.round(x0 + ((x1 - x0) * i) / n), Math.round(y0 + ((y1 - y0) * i) / n), c);
};
/** Личное поверх одежды: сумка, пропуск, значок, газета, ручка, поднятый воротник. Под бронёй и жилетом груди не видно. */
export function civilGear(u: Grid, sp: PixelSpec, dir: BodyDir): void {
  const c = sp.civ;
  if (!c) return;
  const P: Paint = { base: c.bagColor ?? BAG_C[c.bag] ?? '#6e4a2e', trim: sp.neckColor, skin: sp.skin };
  const belt = shade(P.base, -0.3);
  if (c.bag === 'sidor') {
    // Вещмешок на лямках.
    if (dir === 'N') { stamp(u, 8, 13, ['6......4', '56.rR.44', '.665544.', '66655443', '65655443', '65554443', '65r55R43', '65554443', '55444432', '.443332.'], P); }
    else if (dir === 'E') stamp(u, 5, 14, ['..rR.', '.6654', '66543', '65543', '65443', '65443', '54432', '.332.'], P);
    else for (let y = 13; y < 20; y++) { u.over(8, y, y & 1 ? belt : P.base); u.over(15, y, belt); }
  } else if (c.bag !== 'none' && c.bag !== 'purse') {
    const net = c.bag === 'net';
    const rows = net ? ['e.e.', 'ecve', 'cCeV', 'eCve', '.ee.'] : c.bag === 'gas' ? ['6665', '7775', '6B54', '5443'] : ['6665', '7776', '6G65', '6554', '4332'];
    const y = net ? 19 : 20;
    if (dir === 'S') { strap(u, 8, 13, 14, y, net ? shade(P.base, -0.25) : belt); stamp(u, 13, y, rows, P); }
    else if (dir === 'N') { strap(u, 15, 13, 9, y, net ? shade(P.base, -0.25) : belt); stamp(u, 7, y, rows, P); }
    else stamp(u, 8, y, rows, P);
  } else if (c.bag === 'purse') {
    if (dir === 'S') { strap(u, 15, 13, 15, 19, belt); stamp(u, 14, 19, ['665', '6G4', '543'], P); } else if (dir === 'E') stamp(u, 9, 19, ['665', '6G4', '543'], P);
  }
  if (sp.armor || sp.hivis || sp.apron || sp.cross || sp.number || dir === 'N') return;
  const right = sp.outer || sp.topKind !== 'shirt';
  if (dir === 'E') { if (c.chest === 'tag') { u.set(14, 16, INK.W); u.set(14, 17, INK.w); } return; }
  if (sp.neck === 'shawl') return;
  if (c.chest === 'tag') { u.set(14, 15, INK.m); u.set(14, 16, INK.W); u.set(15, 16, INK.w); u.set(14, 17, INK.n); u.set(15, 17, INK.w); }
  else if (c.chest === 'pin') { u.set(9, 15, c.roll & 1 ? INK.q : INK.G); if (c.tier === 'rich') { u.set(9, 16, INK.G); u.set(8, 15, INK.Q); } }
  else if (c.chest === 'pen' && right) { u.set(14, 15, INK.M); u.set(14, 16, INK.Q); }
  else if (c.chest === 'paper' && c.bag === 'none') stamp(u, 14, 18, ['pP', 'Pp', 'pP'], P);
}

// ——— Голова ———
/** Причёска с прядями вместо сплошной заливки. */
export function civilHair(u: Grid, sp: PixelSpec, dir: BodyDir): boolean {
  if (!sp.civ) return false;
  const st = sp.hairStyle;
  if (st === 'bald') return bald(u, sp, dir);
  const P: Paint = { base: sp.hair, skin: sp.skin };
  const fem = sp.civ.fem;
  const side = (sp.civ.roll & 1) === 0;
  if (dir === 'S') {
    if (st === 'long') stamp(u, 7, 3, ['...6665...', '..6776554.', '.677655443', '665....443', '65......43', '65......43', '65......43', '64......32', '65......43', '54......32', '.4......3.'], P);
    else if (st === 'bun') stamp(u, 8, 1, ['..6654..', '..5543..', '.677654.', '66766543', '65....43', '4......3'], P);
    else if (st === 'messy' && fem) stamp(u, 7, 3, ['...6665...', '..6776554.', '.677655443', '.65.76.543', '.6......43', '.5......3.', '.........4', '........64', '........53', '........64', '........53', '........64', '........rR', '........5.'], P);
    else if (st === 'messy') stamp(u, 8, 2, ['.6..5.4.', '66765543', '67665544', '65745643', '6.5..4.3', '4......3'], P);
    else if (fem) stamp(u, 7, 3, ['...6665...', '..6776554.', '.676655443', '66......43', '65......43', '54......32'], P);
    else stamp(u, 8, 3, side ? ['..5555..', '.677654.', '67765443', '5.....43', '4......3'] : ['..5555..', '.566764.', '56677543', '65.....3', '4......3'], P);
  } else if (dir === 'N') {
    if (st === 'long') stamp(u, 7, 3, ['...6665...', '..6776554.', '.677665443', '6766655443', '6676565443', '6656565443', '6656565433', '6656564433', '6556565433', '5546464332', '.4.5.4.32.'], P);
    else if (st === 'bun') stamp(u, 8, 1, ['..6754..', '..6543..', '.265542.', '66766543', '66656443', '65656443', '65565433', '54454332', '.4.44.3.'], P);
    else if (st === 'messy' && fem) stamp(u, 8, 3, ['..6665..', '.677655.', '67765544', '66765543', '66665443', '56665432', '.465532.', '...64...', '...53...', '...64...', '...53...', '...64...', '...rR...', '...5....'], P);
    else if (st === 'messy') stamp(u, 8, 2, ['.6..5.4.', '66765543', '67666544', '66756543', '65665443', '65656433', '54654432', '.4.54.3.'], P);
    else if (fem) stamp(u, 7, 3, ['...6665...', '..6776554.', '.677665443', '6766655443', '6666555443', '5655554433', '.544443322'], P);
    else stamp(u, 8, 3, ['..5555..', '.677654.', '67766543', '66666543', '65565443', '54554432', '.443332.'], P);
  } else {
    if (st === 'long') stamp(u, 8, 3, ['..56654.', '.6776654', '67765543', '6765....', '665.....', '665.....', '654.....', '654.....', '654.....', '543.....', '.32.....'], P);
    else if (st === 'bun') stamp(u, 6, 3, ['....56654.', '.65.776654', '6653765543', '654.665...', '.3..54....', '....4.....'], P);
    else if (st === 'messy' && fem) stamp(u, 7, 3, ['...56654.', '..6776654', '.67765543', '.6665....', '.6654....', '.654.....', '64.......', '53.......', '64.......', '53.......', '64.......', 'rR.......', '.5.......'], P);
    else if (st === 'messy') stamp(u, 9, 2, ['.6.5.4.', '6765554', '6776554', '6765.45', '66.....', '54.....'], P);
    else if (fem) stamp(u, 8, 3, ['..56654.', '.6776654', '67765543', '6665....', '6654....', '5543....'], P);
    else stamp(u, 9, 3, ['.55554.', '6776654', '6766543', '665....', '54.....', '4......'], P);
  }
  return true;
}
/** Лысина: блик на темени, венчик коротких волос по бокам и на затылке. */
function bald(u: Grid, sp: PixelSpec, dir: BodyDir): boolean {
  // Под платком и капюшоном затылка не видно; под остальными уборами — виден.
  if (sp.head === 'hood' || sp.head === 'kerchief' || (sp.head && !sp.fineHat)) return false;
  const lit = shade(sp.skin, 0.22);
  const rim = mix(sp.skin, sp.hair, 0.38);
  const low = mix(sp.skin, sp.hair, 0.55);
  if (dir === 'E') { u.rect(11, 5, 2, 1, lit); u.rect(9, 7, 2, 3, rim); u.set(9, 10, low); return true; }
  u.rect(10, 5, 2, 1, lit);
  if (dir === 'S') { for (const y of [7, 8, 9]) { u.set(8, y, rim); u.set(15, y, low); } return true; }
  u.set(10, 6, lit);
  u.rect(8, 7, 8, 3, rim);
  u.rect(9, 10, 6, 1, low);
  u.rect(14, 7, 2, 3, low);
  return true;
}
/** Лицо поверх общего: борода и усы, губы и румянец, серьга. Рисуется до маски и убора. */
export function civilFace(u: Grid, sp: PixelSpec, dir: BodyDir): void {
  const c = sp.civ;
  if (!c || dir === 'N') return;
  const P: Paint = { base: shade(sp.hair, -0.08), skin: sp.skin };
  const E = dir === 'E';
  if (c.fem) {
    if (E) { u.set(15, 10, CIVIL.lips); u.set(13, 9, mix(sp.skin, CIVIL.blush, 0.35)); u.set(13, 8, mix(sp.skin, INK.B, 0.3)); u.set(14, 7, mix(sp.skin, sp.hair, 0.45)); }
    else {
      u.rect(11, 10, 2, 1, CIVIL.lips);
      for (const x of [9, 14]) u.set(x, 9, mix(sp.skin, CIVIL.blush, 0.35));
      for (const x of [10, 13]) u.set(x, 7, mix(sp.skin, sp.hair, 0.4));
      if (!sp.glasses) for (const x of [9, 14]) u.set(x, 8, mix(sp.skin, INK.B, 0.3));
    }
  } else if (c.beard === 'beard') {
    if (E) stamp(u, 10, 8, ['.6....', '.65...', '..654.', '..5544', '...443'], P);
    else stamp(u, 8, 8, ['5......3', '65.54.43', '665..443', '56655443', '..5443..'], P);
  } else if (c.beard === 'moustache') {
    if (E) stamp(u, 14, 9, ['54'], P); else stamp(u, 10, 9, ['6543'], P);
  } else if (c.beard === 'goatee') {
    if (E) stamp(u, 13, 10, ['.5.', '554'], P); else stamp(u, 10, 9, ['5443', '5..3', '.54.'], P);
  }
  if (c.ear === 'ring' && c.fem) { if (E) u.set(11, 10, INK.G); else { u.set(8, 10, INK.G); u.set(15, 10, INK.g); } }
}
/** Поднятый воротник — поверх головы и шарфа. */
export function civilCollar(u: Grid, sp: PixelSpec, dir: BodyDir): void {
  if (sp.civ?.collar !== 'up' || !sp.outer || !sp.fine || sp.neck === 'scarf' || sp.neck === 'shawl' || sp.head === 'hood' || sp.head === 'kerchief') return;
  if (sp.outer !== 'trench' && sp.outer !== 'peacoat' && sp.outer !== 'ragcoat' && sp.outer !== 'zip' && sp.outer !== 'quilted' && sp.outer !== 'camel') return;
  const P: Paint = { base: sp.outer === 'camel' ? sp.outerTrim ?? shade(sp.outerColor, -0.45) : sp.outerColor, skin: sp.skin };
  if (dir === 'S') stamp(u, 8, 11, ['5......3', '66....43', '.76..54.'], P);
  else if (dir === 'N') stamp(u, 8, 11, ['56655443', '67766554'], P);
  else stamp(u, 9, 11, ['566...', '5677..', '.6677.'], P);
}

interface Hat { x: number; y: number; rows: readonly string[] }
const H = (x: number, y: number, ...rows: string[]): Hat => ({ x, y, rows });
const HATS: Record<string, { s: Hat; n: Hat; e: Hat; tex?: Tex }> = {
  ushanka: {
    s: H(6, 1, '...666554...', '..67665543..', '.6656655443.', '.UTUTUTUTTt.', '.TUTTUTTUTt.', 'UT.zzzzzz.Tt', 'TU........Tt', 'UT........Tt', 'TT........tT', '.t........t.', '.r........r.'),
    n: H(6, 1, '...666554...', '..67665543..', '.6656655443.', '.6655655443.', '.UTTUTTTTTt.', 'UTTTTTUTTTtt', 'TTUTTTTTTtTt', 'UTTTTUTTTTtt', 'TTTUTTTTtTtt', '.tTtTTtTttt.'),
    e: H(7, 1, '...66654..', '..6766543.', '.665655443', '.6655655UT', '.655655TUT', '.TUTUT.zz.', '.UTTUt....', '.TUTTt....', '.UTTUt....', '..tTt.....', '...r......'),
  },
  beanie: {
    s: H(7, 1, '...6654...', '..676543..', '.67656543.', '.66565443.', '6757575453', '4545454342'),
    n: H(7, 1, '...6654...', '..676543..', '.67656543.', '.66565443.', '6757575453', '4545454342'),
    e: H(8, 1, '...6654..', '..676543.', '.6765654.', '.6656544.', '67575754.', '45454543.'),
  },
  kerchief: {
    s: H(7, 2, '...6665...', '..67T6554.', '.67665T43.', '.6T655543.', '66zzzzzz43', '65......T3', '6T......43', '65......43', '.65....T3.', '.565..443.', '..6T5543..', '...6642...', '...6..3...'),
    n: H(7, 2, '...6665...', '..67T6554.', '.6766T543.', '.6T65654T.', '6665T55443', '65T6555T43', '66565T5443', '.6T655543.', '.65655T43.', '..5T5443..', '...6543...', '...5.4....'),
    e: H(7, 2, '...66654..', '..67T6554.', '.6766T5543', '.6T65554zz', '.665T54...', '.65554....', '.6T5T4....', '.65554....', '6655T43...', '6T.55443..', '5....54...'),
  },
  flatcap: {
    s: H(7, 1, '....22....', '..676554..', '.67656543.', '6665655443', '5333333332', '.21111110.', '..zzzzzz..'),
    n: H(7, 1, '....22....', '..676554..', '.67656543.', '6665655443', '5554554332', '.32222221.'),
    e: H(8, 1, '....2.....', '..67655...', '.6765655..', '6665655544', '5444443332', '.322221110'),
    tex: TEX.tweed,
  },
  beret: {
    s: H(6, 1, '......2.....', '...67766554.', '..6766655543', '.66655555443', '..5544444332', '..32222221..'),
    n: H(6, 1, '.....2......', '.67766554...', '67666555443.', '66555554443.', '.5444443332.', '..32222221..'),
    e: H(7, 1, '....2.....', '.6776655..', '6766655543', '6655554443', '.544443332', '..3222221.'),
  },
  fedora: {
    s: H(5, -1, '.....66.54....', '....6763543...', '....6563443...', '....6553443...', '....6555443...', '....TUTTTTt...', '.6666555544432', '...zzzzzzzz...'),
    n: H(5, -1, '.....66554....', '....6765543...', '....6565443...', '....6555443...', '....6555443...', '....TUTTTTt...', '.6666555544432', '..............'),
    e: H(6, -1, '....66654...', '...6765543..', '...6555443..', '...6555443..', '...6555443..', '...TUTTTt...', '666655554443', '............'),
  },
  bowler: {
    s: H(6, 0, '...667654...', '..67765543..', '..67655443..', '..66555443..', '..TUTTTTTt..', '.6555555443.', '6..zzzzzz..3'),
    n: H(6, 0, '...667654...', '..67765543..', '..67655443..', '..66555443..', '..TUTTTTTt..', '.6555555443.', '6..........3'),
    e: H(6, 0, '....66765...', '...677655...', '...676554...', '...665554...', '...TUTTTt...', '665555554443', '............'),
  },
  pillbox: {
    s: H(8, 2, '..6776..', '.676554.', '.UTTTTt.', 'n.n.n.n.', '.n.n.n.n', 'n...n...'),
    n: H(8, 2, '..6776..', '.676554.', '.UTTTTt.'),
    e: H(9, 2, '..6776U.', '.676554.', '.UTTTTt.', '...n.n.n', '....n.n.', '.....n..'),
  },
  tophat: {
    s: H(6, -4, '...667654...', '..67755443..', '..67655443..', '..67655443..', '..67655443..', '..67655443..', '..67655443..', '..TUTTTTTt..', '..TTTTTTtt..', '665555554443', '.4.zzzzzz.2.'),
    n: H(6, -4, '...667654...', '..67755443..', '..67655443..', '..67655443..', '..67655443..', '..67655443..', '..67655443..', '..TUTTTTTt..', '..TTTTTTtt..', '665555554443', '.4........2.'),
    e: H(6, -4, '....66765...', '...677554...', '...676554...', '...676554...', '...676554...', '...676554...', '...676554...', '...TUTTTt...', '...TTTTtt...', '666555554443', '.4........2.'),
  },
  hood: {
    s: H(7, 1, '...6654...', '..677554..', '.67665543.', '.66111143.', '661....143', '651....132', '65......32', '65......32', '65......32', '651....132', '.65111132.', '.6654443..', '..5W44W...', '...w..w...'),
    n: H(7, 1, '...6654...', '..677554..', '.67665543.', '.66655543.', '6665355443', '6655355443', '6655355443', '6555355433', '6555355433', '6554355433', '.65544433.', '.44333332.', '..222222..'),
    e: H(7, 1, '...66654..', '..6776554.', '.677665543', '.66655541.', '.6665551..', '.6655541..', '.6555541..', '.6555541..', '.6555443..', '.65554432.', '.65554433.', '..555443..', '..2222w...'),
  },
  cap: {
    s: H(7, 2, '..667654..', '.67676543.', '.66565443.', '.33333332.', '2111111110', '..zzzzzz..'),
    n: H(7, 2, '..667654..', '.67676543.', '.66565443.', '.65555443.', '.33122132.'),
    e: H(8, 2, '..66765...', '.6767654..', '.6656544..', '.6555544..', '.333332111'),
  },
  chef: {
    s: H(7, -2, '..667665..', '.77676654.', '7676766554', '6767665544', '.66565554.', '.65655444.', '.66666554.', '.55555443.', '.66655544.'),
    n: H(7, -2, '..667665..', '.77676654.', '7676766554', '6767665544', '.66565554.', '.65655444.', '.66666554.', '.55555443.', '.66655544.'),
    e: H(8, -2, '..66766..', '.7767665.', '76767665.', '67676554.', '.6656554.', '.6565544.', '.6666554.', '.5555443.', '.6655544.'),
  },
};
/** Убор горожанина; false — такого здесь нет. */
export function civilHat(u: Grid, sp: PixelSpec, dir: BodyDir): boolean {
  if (!sp.fineHat || !sp.head) return false;
  const h = HATS[sp.head];
  if (!h) return false;
  const m = dir === 'S' ? h.s : dir === 'N' ? h.n : h.e;
  const P: Paint = { base: sp.headColor, trim: sp.headTrim, tex: h.tex, skin: sp.skin };
  stamp(u, m.x, m.y, m.rows, P);
  // Помпон — у шапки со своим цветом отделки.
  if (sp.head === 'beanie' && sp.headTrim !== shade(sp.headColor, -0.3)) stamp(u, dir === 'E' ? 11 : 10, -1, ['.UU.', 'UTUT', '.Tt.'], P);
  return true;
}

/** Ошибки карт: строки разной ширины, незнакомые знаки. */
export function civilArtErrors(): string[] {
  const known = new Set(['.', ...'012345678ijlkKUTtszZ', ...Object.keys(INK)]);
  const out: string[] = [];
  const check = (name: string, rows: readonly string[], w: number): void => rows.forEach((r, j) => { if (r.length !== w || [...r].some((c) => !known.has(c))) out.push(`${name}[${j}]: ${r} (${r.length})`); });
  for (const [set, all] of [['верх', OUTER], ['низ', TOP], ['юбка', { skirt: SKIRT }]] as const) for (const [k, w] of Object.entries(all as Record<string, Wear>)) {
    check(`${set} ${k} S`, w.s, 12);
    check(`${set} ${k} N`, w.n, 12);
    check(`${set} ${k} E`, w.e, 10);
    if (w.s.length !== w.n.length || w.s.length !== w.e.length) out.push(`${set} ${k}: строк ${w.s.length}/${w.n.length}/${w.e.length}`);
  }
  for (const [k, h] of Object.entries(HATS)) for (const d of ['s', 'n', 'e'] as const) check(`убор ${k} ${d}`, h[d].rows, h[d].rows[0].length);
  return out;
}
