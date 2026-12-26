/** Лист «Следователи» (sheets/agents.html): ?only=main — разные люди, ?only=parts — вещи по одной; без него — всё. */
import { PIXEL } from '../config/pixelPawns';
import { UNIFORM_PIECES, kitFrom, type UniformId } from '../config/uniforms';
import { agentKitIds, agentOf } from '../entities/agentKit';
import type { PawnDir, PawnLook } from '../entities/PawnRenderer';
import { agentArtErrors } from '../entities/pixel/agentCoat';
import { drawIcon, iconOf } from '../ui/icons';
import { card, DPR, fonts, lookOf, pawn, Q, rows, section, type Who } from './cpSheetKit';
import { cobble } from './pixelArt';

await fonts();
const only = Q.get('only');
const bad = agentArtErrors();
if (bad.length) { const p = document.createElement('pre'); p.textContent = `ОШИБКИ КАРТ\n${bad.join('\n')}`; document.body.prepend(p); }

const seedOf = (i: number): number => Math.imul(i + 3, 0x9e3779b1) >>> 1;
/** Следователь, на котором надеты только эти вещи (без списка — весь его набор); без костюма — в исподнем. */
function man(i: number, ids?: readonly UniformId[]): PawnLook {
  const base = lookOf('su1', seedOf(i));
  const worn = ids ?? agentKitIds(base.seed);
  const bare = !worn.includes('un_agent_suit');
  return { ...base, kit: kitFrom(worn), clothes: bare ? { tier: 'poor', top: 'undershirt', topColor: '#d8d2c4', pants: '#8d8a82' } : undefined, clothesKey: `ag|${worn.join('|')}` };
}
const row = (dirs: string, from = 1): Who[] => [...dirs].map((d, i) => ({ look: man(from + i), dir: d as PawnDir }));

if (!only || only === 'main') {
  const z = section('Следователи', 'Каждому выдаётся свой постоянный набор вещей; мелочи надетого — тоже свои.');
  rows(z, 'Спереди: двадцать разных людей', row('SSSSSSSSSSSSSSSSSSSS'), 6.3, 10, 27, 46);
  rows(z, 'первые десять сбоку', row('EEEEEEEEEE'), 6.3, 10, 27, 46);
  rows(z, 'они же сзади', row('NNNNNNNNNN'), 6.3, 10, 27, 46);
}

/** Карточка: иконка вещи (если есть) и пешка с нужных сторон. */
function show(host: HTMLElement, label: string, look: PawnLook, dirs: string, icon?: UniformId): void {
  const s = 5.3;
  const cw = 26 * s * PIXEL.unit;
  const iw = icon ? 78 : 0;
  const h = Math.round(46 * s * PIXEL.unit);
  const ctx = card(host, Math.round(cw * dirs.length + iw), h, label);
  cobble(ctx, ctx.canvas.width, ctx.canvas.height, Math.round(16 * s * DPR));
  if (icon) {
    ctx.fillStyle = '#e7dcc0';
    ctx.fillRect(6 * DPR, (h / 2 - 36) * DPR, 72 * DPR, 72 * DPR);
    ctx.save();
    ctx.scale(DPR, DPR);
    drawIcon(ctx, iconOf(icon), 42, h / 2, 1);
    ctx.restore();
  }
  [...dirs].forEach((dir, i) => pawn(ctx, look, dir as PawnDir, (iw + cw * (i + 0.5)) * DPR, (h - 12) * DPR, s * DPR));
}
/** Человек, у которого под плащом то, что нужно показать. */
const with_ = (under: string, n = 0): number => { let k = n; for (let i = 0; i < 4000; i++) { const a = agentOf(lookOf('su1', seedOf(i)).seed); if (a.under === under && a.hat === 'none' && a.neck === 'none' && a.eyes === 'none' && a.face !== 'mask' && a.sling === 'none' && k-- === 0) return i; } return 0; };

if (!only || only === 'parts') {
  const u = section('Одевается по частям', 'Один и тот же человек: снял вещь — её нет и на рисунке.');
  const who = with_('holster');
  const steps: [string, UniformId[]][] = [
    ['раздет', []],
    ['костюм', ['un_agent_suit']],
    ['и плащ', ['un_agent_suit', 'un_agent_coat']],
    ['и шляпа', ['un_agent_suit', 'un_agent_coat', 'un_agent_fedora']],
    ['и шарф', ['un_agent_suit', 'un_agent_coat', 'un_agent_fedora', 'un_agent_scarf_maroon']],
    ['и очки, сумка', ['un_agent_suit', 'un_agent_coat', 'un_agent_fedora', 'un_agent_scarf_maroon', 'un_agent_shades', 'un_agent_bag']],
    ['плащ без костюма', ['un_agent_coat']],
  ];
  for (const [t, ids] of steps) show(u, t, man(who, ids), 'SEN');
  const w = section('Без плаща: что под ним', 'У каждого своё.');
  for (const [k, t] of [['shirt', 'рубашка'], ['waist', 'жилетка'], ['turtle', 'водолазка'], ['holster', 'кобура'], ['armor', 'бронежилет поверх']] as const) show(w, t, man(with_(k), ['un_agent_suit', 'un_agent_vest']), 'SEN');
  const p = section('Вещи', 'Иконка в инвентаре и вещь на человеке.');
  for (const id of Object.keys(UNIFORM_PIECES).filter((x) => x.startsWith('un_agent_')) as UniformId[]) {
    const { name, slot } = UNIFORM_PIECES[id];
    const ids: UniformId[] = id === 'un_agent_suit' ? [id] : ['un_agent_suit', id];
    show(p, name, man(with_(id === 'un_agent_vest' ? 'armor' : 'shirt'), ids), slot === 'outer' ? 'SN' : 'S', id);
  }
}
// Сколько разных наборов у тысячи человек.
const sets = new Set(Array.from({ length: 1000 }, (_, i) => JSON.stringify(agentOf(lookOf('su1', seedOf(i)).seed))));
document.body.dataset.sets = String(sets.size);
document.body.dataset.ready = '1';
