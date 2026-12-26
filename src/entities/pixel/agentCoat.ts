/**
 * Следователь ВС в духе агентов из фильмов (docs/rendering.md «Следователи»): тёмно-синий плащ, рубашка с галстуком,
 * жёлтые буквы на спине, полоска на груди, жетон. Рисунок — картами пикселей (координаты силуэта 24×36): цифры 0–8 — тон плаща, буквы — ткани и металл
 * (PIXEL.gear.agent.ink), точка — пусто: в разрезе плаща видны шагающие ноги. Что из набора надето — sp.agent (pixelSpec.agentPieces).
 */
import { PIXEL } from '../../config/pixelPawns';
import type { AgentWear } from '../agentKit';
import { ramp } from './cpBrush';
import { shade, type Grid } from './grid';
import type { BodyDir } from './pixelBody';
import type { PixelSpec } from './pixelSpec';

const A = PIXEL.gear.agent;

const OPEN_TOP = [
  '.56WWKkWw54.',
  '.567WKkw754.',
  '.456WKkw643.',
  '.457WKkw743.',
  '.456WKkwYYY.',
  '.455WKkw543.',
  '.454WKkw443.',
  '.455WWKw543.',
  '.454BMBB443.',
];
const S: Record<AgentWear['cut'], string[]> = {
  open: [...OPEN_TOP,
    '.454i..i443.',
    '.454i..i443.',
    '4554i..i4432',
    '4554i..i4432',
    '455i....i332',
    '454i....i332',
    '343i....i221',
  ],
  belted: [
    '.67WWKkWw65.',
    '.577WKkw764.',
    '.4577Kk7643.',
    '.4556677543.',
    '.45b552bYYY.',
    '.4555552543.',
    '.45b552b543.',
    '.4555552543.',
    '.2333MM3221.',
    '.4555552443.',
    '.45b552b443.',
    '455555525432',
    '455555525432',
    '455455524432',
    '45445..24332',
    '34334..23221',
  ],
  mac: [
    '.67WWKkWw65.',
    '.677WKkw765.',
    '.45677k6643.',
    '.4555526543.',
    '.4555525YYY.',
    '.4555525543.',
    '.4555525543.',
    '.4555525543.',
    '.4225525223.',
    '.4555525443.',
    '.4555525443.',
    '455555255432',
    '455555255432',
    '455455254432',
    '45445..24332',
    '34334..23221',
  ],
};
const BACK_TOP = [
  '.5677777654.',
  '.3444444432.',
  ...Array<string>(7).fill('.4555555543.'),
];
const N: Record<AgentWear['cut'], string[]> = {
  open: [...BACK_TOP,
    '.4555555543.',
    '.4555245543.',
    '455552455432',
    '455552455432',
    '455452445432',
    '455452445432',
    '344341343321',
  ],
  belted: [...BACK_TOP,
    '.2333333221.',
    '.4555245543.',
    '455552455432',
    '455552455432',
    '455452445432',
    '455452445432',
    '344341343321',
  ],
  mac: [...BACK_TOP,
    '.4555555543.',
    '.4555245543.',
    '455552455432',
    '455552455432',
    '455452445432',
    '455452445432',
    '344341343321',
  ],
};
const SIDE_TOP = [
  '..45667WK.',
  '..45567WK.',
  '..45566WK.',
  '..44556WK.',
  '..44555WK.',
  '..44555WK.',
  '..44555WK.',
  '..44555WW.',
  '..44555WB.',
];
const E: Record<AgentWear['cut'], string[]> = {
  open: [...SIDE_TOP,
    '..445551..',
    '..445551..',
    '.4445551..',
    '.4445551..',
    '3444551...',
    '3444551...',
    '2333440...',
  ],
  belted: [
    '..456777K.',
    '..455667W.',
    '..4455667.',
    '..4455566.',
    '..4455566.',
    '..4455566.',
    '..4455566.',
    '..4455566.',
    '..233333M.',
    '..4455566.',
    '..4455566.',
    '.44455556.',
    '.44455556.',
    '344455555.',
    '344455554.',
    '233344443.',
  ],
  mac: [
    '..456777K.',
    '..455667W.',
    '..4455667.',
    '..4455562.',
    '..4455562.',
    '..4455562.',
    '..4455562.',
    '..4455562.',
    '..4455562.',
    '..4455562.',
    '..4455562.',
    '.44455562.',
    '.44455562.',
    '344455562.',
    '344455552.',
    '233344442.',
  ],
};
/** Буквы на спине: левый край, строки (y от 15). */
const LETTERS: Record<string, { x: number; rows: string[] }> = {
  vs: { x: 8, rows: ['YYY..YYY', 'Y..Y.Y..', 'YYY..Y..', 'Y..Y.Y..', 'YYY..YYY'] },
};
/** Вторая строка надписи — мелкая, на вид нечитаемая. */
const SMALL = 'yyy.yy.yy';

function put(u: Grid, x: number, y: number, rows: readonly string[], tones: string[], inks: Record<string, string>): void {
  rows.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) {
      const ch = row[i];
      if (ch !== '.') u.set(x + i, y + j, ch >= '0' && ch <= '8' ? tones[+ch] : inks[ch]);
    }
  });
}

const clothOf = (sp: PixelSpec): Record<string, string> => {
  const a = sp.agent!;
  const c = a.own;
  // Плащ поверх чужой одежды — в вырезе она, а не рубашка с галстуком.
  return { ...A.ink, i: A.linings[a.lining], ...(c ? { W: c, w: shade(c, -0.14), K: c, k: shade(c, -0.1) } : { ...A.shirts[a.shirt], ...A.ties[a.tie] }) };
};
/** Есть ли на спине жёлтые буквы: на плаще или, без него, на бронежилете поверх рубашки; под чужой бронёй не видны. */
export function agentLettered(sp: PixelSpec): boolean {
  const a = sp.agent;
  return !!a && a.letters !== 'none' && !sp.armor && (a.on === 'coat' || (a.on === 'suit' && a.under === 'armor'));
}
/** Те же буквы у́же — вполоборота: спина сжата, и широкие читались бы как «ЕС». x — середина спины. */
const NARROW = ['YY..YY', 'Y.Y.Y.', 'YY..Y.', 'Y.Y.Y.', 'YY..YY'];
export function agentTurnedLetters(u: Grid, x: number): void {
  put(u, x - 3, 15, NARROW, [], A.ink);
  put(u, x - 3, 21, ['yy.yyy'], [], A.ink);
}

function backLetters(u: Grid, sp: PixelSpec): void {
  const L = LETTERS[sp.agent!.letters];
  if (!L) return;
  put(u, L.x, 15, L.rows, [], A.ink);
  put(u, 8, 21, [SMALL], [], A.ink);
}

/** Что под распахнутым плащом (спереди — столбцы 10–13, сбоку — 14–15). */
function agentUnder(u: Grid, sp: PixelSpec, side: boolean): void {
  const a = sp.agent!;
  const x = side ? 14 : 10;
  const w = side ? 2 : 4;
  const I = A.ink;
  if (a.under === 'turtle') {
    const c = A.turtles[a.turtle];
    u.rect(side ? 13 : 9, 13, side ? 3 : 6, 1, shade(c, 0.1));
    u.rect(x, 14, w, 7, c);
    u.rect(x + w - 1, 14, 1, 7, shade(c, -0.2));
  } else if (a.under === 'waist') {
    u.rect(x, 16, w, 5, A.waist.K);
    u.rect(x + w - 1, 16, 1, 5, A.waist.k);
    if (!side) for (const y of [17, 19]) u.set(11, y, I.G);
  } else if (a.under === 'armor') {
    u.rect(x, 15, w, 6, A.armor.K);
    u.rect(x, 15, w, 1, A.armor.k);
    u.rect(x, 19, w, 1, A.armor.k);
    if (a.letters !== 'none') u.rect(x, 17, w, 1, I.Y);
  } else if (a.under === 'holster') {
    if (side) { u.rect(14, 14, 1, 5, I.O); u.rect(14, 18, 1, 2, I.n); return; }
    u.rect(10, 14, 1, 5, I.O);
    u.rect(13, 14, 1, 3, I.O);
    put(u, 13, 17, ['O', 'n', 'n', 'o'], [], I);
  }
}

function camera(u: Grid, side: boolean): void {
  if (side) { put(u, 14, 16, ['nn.', 'nnl', 'nnl'], [], A.ink); return; }
  put(u, 9, 13, ['s....s', 's....s', 's....s', 's....s'], [], A.ink);
  put(u, 9, 17, ['nnnfnn', 'nnLlnn', 'nnllnn'], [], A.ink);
}

/** Без плаща: галстук, жилетка, бронежилет, кобура, ремень и жетон — поверх рубашки (её рисует общий корпус); фотоаппарат. */
export function agentSuit(u: Grid, sp: PixelSpec, dir: BodyDir): void {
  const a = sp.agent!;
  const I = A.ink;
  if (a.on === 'suit' && !sp.armor) {
    const T = A.ties[a.tie];
    const back = dir === 'N';
    if (dir === 'E') {
      if (a.under !== 'turtle') u.rect(15, 14, 1, 7, T.K);
      if (a.under === 'waist') { u.rect(10, 15, 6, 8, A.waist.K); u.rect(10, 15, 1, 8, A.waist.k); }
      if (a.under === 'armor') {
        u.rect(9, 14, 7, 8, A.armor.K);
        for (const y of [14, 18, 21]) u.rect(9, y, 7, 1, A.armor.k);
        if (a.letters !== 'none') u.rect(14, 16, 2, 1, I.Y);
      }
      if (a.under === 'holster') { u.rect(11, 13, 1, 5, I.O); put(u, 11, 17, ['nn', 'no', '.o'], [], I); }
      u.rect(9, 23, 7, 1, I.o);
      if (a.badge === 'belt') u.rect(14, 22, 1, 2, I.G);
      if (a.badge === 'chain') u.set(15, 17, I.G);
    } else {
      if (!back && a.under !== 'turtle') { u.rect(11, 13, 1, 8, T.K); u.rect(12, 13, 1, 8, T.k); }
      if (a.under === 'waist') {
        u.rect(8, 16, 8, 7, A.waist.K);
        u.rect(14, 16, 2, 7, A.waist.k);
        if (back) u.rect(8, 14, 8, 2, A.waist.K);
        else { for (const x of [8, 9, 14, 15]) u.rect(x, 14, 1, 2, x > 12 ? A.waist.k : A.waist.K); for (const y of [17, 19, 21]) u.set(11, y, I.G); }
      }
      if (a.under === 'armor') {
        u.rect(7, 15, 10, 7, A.armor.K);
        for (const x of [8, 14]) u.rect(x, 13, 2, 2, A.armor.K);
        if (back) u.rect(7, 13, 10, 2, A.armor.K);
        else { for (const y of [15, 19, 21]) u.rect(7, y, 10, 1, A.armor.k); if (a.letters !== 'none') u.rect(9, 17, 6, 1, I.Y); }
        u.rect(15, 15, 2, 7, shade(A.armor.K, -0.2));
      }
      if (a.under === 'holster') {
        if (back) for (let k = 0; k < 6; k++) { u.set(8 + k, 13 + k, I.O); u.set(15 - k, 13 + k, I.O); }
        else { u.rect(8, 13, 1, 6, I.O); u.rect(15, 13, 1, 4, I.O); put(u, 14, 17, ['nO', 'nn', 'on', 'o.'], [], I); }
      }
      u.rect(7, 23, 10, 1, I.o);
      if (!back) {
        u.set(12, 23, I.M);
        if (a.badge === 'belt') put(u, 8, 22, ['GG', 'Gg'], [], I);
        if (a.badge === 'chain') { u.set(10, 14, I.c); u.set(13, 14, I.c); u.set(10, 15, I.c); u.set(13, 15, I.c); put(u, 11, 16, ['GG', 'Gg'], [], I); }
      } else if (agentLettered(sp)) backLetters(u, sp);
    }
  }
  if (a.sling === 'camera' && dir !== 'N') camera(u, dir === 'E');
}

/** Плащ с рубашкой, галстуком, жетоном и надписью — вместо обычного корпуса. */
export function agentTorso(u: Grid, sp: PixelSpec, dir: BodyDir): void {
  const a = sp.agent!;
  const tones = ramp(sp.outerColor);
  const cloth = clothOf(sp);
  const I = A.ink;
  const open = a.cut === 'open';
  const side = dir === 'E';
  if (side) put(u, 7, 13, E[a.cut], tones, cloth);
  else put(u, 6, 13, (dir === 'N' ? N : S)[a.cut], tones, cloth);
  const strap = a.cut === 'belted' && a.belt === 'leather';
  if (strap) { u.rect(side ? 9 : 7, 21, side ? 7 : 10, 1, I.o); if (dir === 'S') u.rect(11, 21, 2, 1, I.G); }
  if (a.back === 'strip') {
    // Светоотражающая полоса по подолу.
    for (let x = 5; x < 19; x++) { const c = u.get(x, 24); if (c && (dir !== 'S' || !open || x < 10 || x > 13)) u.set(x, 24, x > 14 ? shade(A.strip, -0.2) : A.strip); }
  }
  if (dir === 'N') {
    if (a.pocket === 'radio') put(u, 15, 20, ['nn', 'nl', 'nn'], [], I);
    backLetters(u, sp);
    if (a.back === 'hood' && a.hat !== 'hood') put(u, 8, 12, ['.366663.', '36555542', '.344443.'], tones, cloth);
    return;
  }
  if (open) agentUnder(u, sp, side);
  if (dir === 'S') {
    if (a.letters === 'none') u.rect(14, 17, 3, 1, tones[4]);
    if (a.badge === 'chain') { u.set(10, 14, I.c); u.set(13, 14, I.c); u.set(10, 15, I.c); u.set(13, 15, I.c); put(u, 11, 16, ['GG', 'Gg'], [], I); }
    else if (a.badge === 'belt' && open) put(u, 9, 20, ['GG', 'Gg'], [], I);
    else if (a.badge !== 'none') put(u, 8, 16, ['GG', 'gG'], [], I);
    if (a.pocket === 'radio') { put(u, 15, 13, ['nn', 'nx', 'n.'], [], I); u.set(15, 16, I.s); }
    if (a.pocket === 'notes') put(u, 14, 19, ['pp', 'pt', 'tt'], [], I);
    if (a.pocket === 'torch') put(u, 8, 18, ['f', 'n', 'n'], [], I);
    if (a.pocket === 'bags') put(u, 7, 21, ['zz', 'zr', 'zz'], [], I);
    if (a.sling === 'camera') camera(u, false);
  } else {
    if (a.badge === 'chain') u.set(15, 17, I.G);
    if (a.badge === 'belt' && open) u.set(14, 21, I.G);
    if (a.pocket === 'notes') put(u, 13, 19, ['pp', 'pt', 'tt'], [], I);
    if (a.sling === 'camera') camera(u, true);
  }
}

/** Поверх головы: воротник, очки, борода, сигарета, наушник, метка на уборе; сзади — буквы поверх ремня сумки. */
export function agentHead(u: Grid, sp: PixelSpec, dir: BodyDir): void {
  const a = sp.agent!;
  const I = A.ink;
  const tones = ramp(sp.outerColor);
  const hair = shade(sp.hair, -0.12);
  const mark = a.letters !== 'none' && (a.hat === 'cap' || a.hat === 'beanie');
  if (dir === 'S') {
    if (a.face === 'beard') { u.rect(9, 10, 6, 2, hair); u.rect(8, 9, 1, 2, hair); u.rect(15, 9, 1, 2, hair); u.rect(11, 10, 2, 1, shade(sp.skin, -0.35)); }
    if (a.face === 'moustache') { u.rect(10, 9, 4, 1, hair); }
    if (a.eyes === 'shades') { u.rect(8, 7, 8, 1, I.n); u.rect(9, 8, 2, 1, I.n); u.rect(13, 8, 2, 1, I.n); u.set(9, 7, I.f); u.set(13, 7, I.f); }
    if (a.eyes === 'up' && a.hat === 'none') { u.rect(8, 5, 8, 1, I.n); u.rect(9, 5, 2, 1, I.f); u.rect(13, 5, 2, 1, I.f); }
    if (a.face === 'smoke') { u.set(13, 10, I.p); u.set(14, 10, I.p); u.set(15, 10, I.q); }
    if (a.ear === 'on' && a.hat !== 'hood') { u.set(15, 9, I.e); u.set(14, 12, I.l); }
    if (mark) u.rect(11, a.hat === 'cap' ? 4 : 5, 2, 1, I.Y);
    if (a.neck === 'collar') { u.set(8, 11, tones[5]); u.set(8, 12, tones[6]); u.set(9, 12, tones[7]); u.set(14, 12, tones[6]); u.set(15, 12, tones[4]); u.set(15, 11, tones[3]); }
  } else if (dir === 'E') {
    if (a.face === 'beard') { u.rect(12, 10, 4, 2, hair); u.rect(11, 9, 1, 2, hair); u.set(15, 10, shade(sp.skin, -0.35)); }
    if (a.face === 'moustache') u.rect(14, 9, 2, 1, hair);
    if (a.eyes === 'shades') { u.rect(11, 7, 5, 1, I.n); u.rect(14, 8, 2, 1, I.n); u.set(15, 7, I.f); }
    if (a.eyes === 'up' && a.hat === 'none') { u.rect(11, 5, 5, 1, I.n); u.rect(14, 5, 2, 1, I.f); }
    if (a.face === 'smoke') { u.set(16, 10, I.p); u.set(17, 10, I.q); }
    if (a.ear === 'on' && a.hat !== 'hood') { u.set(11, 8, I.e); u.set(10, 10, I.l); u.set(10, 11, I.l); }
    if (mark) u.set(14, a.hat === 'cap' ? 4 : 5, I.Y);
    if (a.neck === 'collar') put(u, 9, 11, ['566.', '5677'], tones, A.ink);
  } else {
    if (a.neck === 'collar') put(u, 8, 11, ['45555543', '56666654'], tones, A.ink);
    if (sp.bag && agentLettered(sp)) backLetters(u, sp);
  }
}

/** Ошибки карт: строки разной ширины, незнакомые знаки, края за корпусом. */
export function agentArtErrors(): string[] {
  const known = new Set(['.', ...'012345678', 'W', 'w', 'K', 'k', 'i', ...Object.keys(A.ink)]);
  const out: string[] = [];
  for (const [side, maps, w] of [['S', S, 12], ['N', N, 12], ['E', E, 10]] as const) for (const [cut, rows] of Object.entries(maps)) {
    rows.forEach((r, j) => { if (r.length !== w || [...r].some((c) => !known.has(c))) out.push(`${side} ${cut} y${13 + j}: ${r} (${r.length})`); });
  }
  return out;
}
