import type { CpUnitId } from '../config/factions';
import { PIXEL } from '../config/pixelPawns';
import { hairStyleOf, type PawnDir, type PawnLook } from '../entities/PawnRenderer';
import { cpDetailErrors } from '../entities/pixel/cpDetails';
import { cpArtErrors } from '../entities/pixel/cpGear';
import { pixelSpecOf } from '../entities/pixel/pixelSpec';
import { card, DPR, fonts, lookOf, pawn, Q, rows, section, type Who } from './cpSheetKit';
import { cobble, type Ctx } from './pixelArt';

/**
 * Лист «Бойцы ВС — не близнецы» (sheets/cp-crew.html): строй с личными деталями (cpDetails) — ?only=patrol, spets — и
 * каталог самих деталей — ?only=parts (деталь — ярко, боец — бледно). Без ?only — всё подряд.
 */
await fonts();
const only = Q.get('only');
const bad = [...cpArtErrors(), ...cpDetailErrors()];
if (bad.length) { const p = document.createElement('pre'); p.textContent = `ОШИБКИ КАРТ\n${bad.join('\n')}`; document.body.prepend(p); }

const G = PIXEL.gear.cp as unknown as { always: Record<string, Record<string, string> | undefined>; extras: Record<string, Record<string, unknown>> };
const SLOTS = [...new Set(Object.values(G.extras).flatMap((t) => Object.keys(t)))];
let made = 0;
/** Боец ровно с этими деталями (для каталога): набор подменяется на время разбора внешности. */
function exact(unit: CpUnitId, d: Record<string, string>, seed = 4, tail = false): PawnLook {
  const keep = G.always[unit];
  G.always[unit] = { ...Object.fromEntries(SLOTS.map((k) => [k, 'none'])), ...d };
  const look: PawnLook = { ...lookOf(unit, seed), clothesKey: `sheet${made++}` };
  const sp = pixelSpecOf(look);
  if (sp.detail && !tail) delete sp.detail.tail;
  G.always[unit] = keep;
  return look;
}
const crew = (unit: CpUnitId, dirs: string, from: number, name?: string): Who[] => [...dirs].map((dir, i) => ({ look: lookOf(unit, (i + from) * 977), dir: dir as PawnDir, name }));

const S = 6.3;
if (!only || only === 'patrol') {
  const z = section('«Заслон» — сержанты и старшие патрульные', 'Броня у всех одна, а детали у каждого свои: повязка, щиток, антенна, наплечники, шарф, сумка, перчатки. Набор привязан к человеку: один и тот же боец всегда выглядит одинаково.');
  rows(z, 'Старшие патрульные: спереди', crew('pcu2', 'SSSSSSSSSS', 11), S, 10, 27, 46);
  rows(z, 'они же сбоку', crew('pcu2', 'EEEEEEEEEE', 11), S, 10, 27, 46);
  rows(z, 'они же сзади', crew('pcu2', 'NNNNNNNNNN', 11), S, 10, 27, 46);
  rows(z, 'Сержанты: рация с длинной антенной за спиной, полосы на плечах', crew('pcu1', 'SSSSEEENNN', 3), S, 10, 27, 46);
  const p = section('Остальные в патруле', 'Рядовой патрульный, офицер и инструктор — в лёгком жилете без пластин и щитков, рекрут — в одной каске.');
  rows(p, 'Патрульные', crew('pcu3', 'SSSSSSEENN', 3), S, 10, 27, 46);
  rows(p, 'Рекруты, офицеры и инструкторы', [...crew('rct', 'SSS', 1, 'рекрут'), ...crew('ofc', 'SSEN', 1, 'офицер'), ...crew('instr', 'SSE', 1, 'инструктор')], S, 10, 27, 46);
}
if (!only || only === 'spets') {
  const z = section('«Дозор» — спецназ', 'Прибор ночного видения, чехлы, шарфы, антенны, гранаты и патроны, скатки, кувалды: у каждого бойца свой набор.');
  rows(z, 'Спецназ: спереди', crew('su3', 'SSSSSSSSSS', 21), S, 10, 27, 46);
  rows(z, 'они же сбоку', crew('su3', 'EEEEEEEEEE', 21), S, 10, 27, 46);
  rows(z, 'они же сзади', crew('su3', 'NNNNNNNNNN', 21), S, 10, 27, 46);
  rows(z, 'Остальные в «Дозоре»: медики, охрана, кладовщики, инспектор', [...crew('su2', 'SEN', 2, 'медик'), ...crew('guard', 'SSN', 2, 'охрана'), ...crew('qm', 'SSN', 2, 'кладовщик'), ...crew('insp', 'S', 2, 'инспектор')], S, 10, 27, 46);
}

/** Боец бледно, а то, чем он отличается от такого же без детали, — ярко. */
function focus(ctx: Ctx, full: PawnLook, bare: PawnLook, dir: PawnDir, x: number, ground: number, s: number): void {
  const shot = (look: PawnLook) => {
    const cv = document.createElement('canvas');
    cv.width = ctx.canvas.width;
    cv.height = ctx.canvas.height;
    const c = cv.getContext('2d', { willReadFrequently: true })!;
    pawn(c, look, dir, x, ground, s);
    return { cv, c, img: c.getImageData(0, 0, cv.width, cv.height) };
  };
  const a = shot(full);
  const b = shot(bare);
  const [p, q] = [new Uint32Array(a.img.data.buffer), new Uint32Array(b.img.data.buffer)];
  for (let i = 0; i < p.length; i++) if (p[i] === q[i]) a.img.data[i * 4 + 3] *= 0.36;
  a.c.putImageData(a.img, 0, 0);
  ctx.drawImage(a.cv, 0, 0);
}
function part(host: HTMLElement, label: string, unit: CpUnitId, d: Record<string, string>, dirs = 'S', base: Record<string, string> = {}): void {
  const s = 5.3;
  const cw = 26 * s * PIXEL.unit;
  const h = Math.round(46 * s * PIXEL.unit);
  const ctx = card(host, Math.round(cw * dirs.length), h, label);
  cobble(ctx, ctx.canvas.width, ctx.canvas.height, Math.round(16 * s * DPR));
  const tail = 'tail' in d;
  let seed = 4;
  if (tail) while (hairStyleOf(lookOf(unit, seed).seed) !== 'long') seed += 977;
  const [full, bare] = [exact(unit, tail ? base : { ...base, ...d }, seed, tail), exact(unit, base, seed)];
  [...dirs].forEach((dir, i) => focus(ctx, full, bare, dir as PawnDir, cw * (i + 0.5) * DPR, (h - 12) * DPR, s * DPR));
}
if (!only || only === 'parts') {
  const a = section('Детали, из которых собран боец', 'Деталь — ярко, сам боец — бледно. Каждому достаётся несколько таких вещей.');
  part(a, 'красная повязка — только у патруля', 'pcu2', { band: 'red' });
  part(a, 'повязка цвета звания', 'pcu2', { band: 'blue' });
  part(a, 'белая повязка', 'pcu2', { band: 'white' });
  part(a, 'без наплечников, повязка на рукаве', 'pcu2', { arms: 'bare', band: 'red' });
  part(a, 'наплечник только слева', 'pcu2', { arms: 'left' });
  part(a, 'нашивка на плече', 'pcu2', { pad: 'patch' });
  part(a, 'короткая антенна на каске', 'pcu2', { aerial: 'stub' });
  part(a, 'фонарь на каске', 'pcu2', { dome: 'lamp' }, 'E');
  part(a, 'чехол хаки', 'pcu2', { dome: 'khaki' }, 'E');
  part(a, 'тёмный чехол', 'pcu2', { dome: 'cover' }, 'E');
  part(a, 'белые метки', 'pcu2', { dome: 'marks' }, 'E');
  part(a, 'шарф: хаки, серый или зелёный', 'pcu2', { neck: 'khaki' });
  part(a, 'перчатки: коричневые, хаки, серые', 'pcu2', { hands: 'brown' });
  part(a, 'серые штаны', 'pcu3', { pants: 'grey' });
  part(a, 'жгут на бедре', 'pcu2', { leg: 'tourniquet' });
  part(a, 'аптечка на бедре', 'pcu2', { leg: 'medkit' });
  part(a, 'кобура', 'pcu2', { leg: 'holster' });
  part(a, 'наручники', 'pcu2', { belt: 'cuffs' });
  part(a, 'выгоревшая броня; бывает темнее и светлее', 'pcu2', { shade: 'dust' });
  part(a, 'длинные волосы — хвост из-под шлема', 'su3', { tail: 'long' }, 'N');
  const z = section('Только «Заслон»', '');
  part(z, 'щиток поднят', 'pcu2', { visor: 'up' }, 'SE');
  part(z, 'прозрачный щит за спиной', 'pcu2', { back: 'shield' }, 'NE');
  part(z, 'сержант: рация за спиной и длинная антенна', 'pcu1', { aerial: 'whip', back: 'radio' }, 'NE');
  part(z, 'сумка противогаза', 'pcu2', { sling: 'bag' });
  part(z, 'ремень через плечо', 'pcu2', { sling: 'strap' });
  part(z, 'дымовые шашки', 'pcu2', { belly: 'smokes' });
  part(z, 'подсумки на животе', 'pcu2', { belly: 'pouches' });
  part(z, 'жетон', 'pcu2', { chest: 'badge' });
  part(z, 'сетка на каске', 'pcu2', { dome: 'net' }, 'E');
  part(z, 'наколенники без щитков голени', 'pcu2', { plates: 'knee' });
  const v = section('Только «Дозор»', '');
  part(v, 'прибор ночного видения на лбу', 'su3', { dome: 'nvg' }, 'SE');
  part(v, 'кувалда за ранцем', 'su3', { back: 'tool' }, 'NE');
  part(v, 'скатка под ранцем', 'su3', { back: 'roll' }, 'NE');
  part(v, 'песочный ранец', 'su3', { pack: 'sand' }, 'N');
  part(v, 'длинная антенна', 'su3', { aerial: 'whip' });
  part(v, 'две антенны', 'su3', { aerial: 'twin' });
  part(v, 'патроны для дробовика', 'su3', { chest: 'shells' });
  part(v, 'гранаты на груди', 'su3', { chest: 'frags' });
  part(v, 'один большой фильтр вместо двух', 'su3', { mask: 'one' });
  part(v, 'белые стяжки вместо наручников', 'su3', { belt: 'flex' });
  part(v, 'химический свет на плече', 'su3', { pad: 'chem' });
  part(v, 'тяжёлые наплечники', 'su3', { arms: 'big' });
  part(v, 'штаны в камуфляже', 'su3', { pants: 'camo' }, 'N');
}
document.body.dataset.ready = '1';
