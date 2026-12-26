import type { Poi, PoiType, Rect } from '../GameMap';

/**
 * Управа просторного города — участок ВС (каноническая ориентация — вход и ворота внизу), 62 × 46: здание с плацем 62 × 40 и
 * площадка с баррикадами перед фасадом. Описание — docs/precinct.md; тесный город старых тестов — NEXUS_TEMPLATE (templates.ts).
 * Символы, которых нет в общей легенде templates.ts (что это за место — PRECINCT_ITEMS):
 *   : — плац, ф — флагшток, б — снаряды полосы препятствий, Ы — боксёрская груша на раме;
 *   и — тир (ш мишени, ч рубеж, ж места стрелков); Д — доска на стене (брифинг, розыск), Л — место у доски, з — парты;
 *   Э — столы, щ — шкафы, K — стеллаж с делами, U — сейф, V — диван, O — фикус, 2 — длинный стол караула;
 *   Я — стойка дежурной части (я — места дежурных), ь т — ограждение и турникеты проходной, Ш — скамьи (на них сидят);
 *   { — стойка оформления, = — изъятое, ~ — стол допросной; [ ] — стойки и ящики оружейной, W — её окно;
 *   k — бетон площадки, B — блоки, S — мешки с песком (гнёзда часовых), € — ежи, козлы и проволока между блоками.
 */
export const PRECINCT_TEMPLATE: readonly string[] = [
  'MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM',
  'Mcccc#cccc#cccc#cccc#cccc#cccc#cccc#,,~,,#CCCCCCCCCCCCCCCCCCCM',
  'Mcccc#cccc#cccc#cccc#cccc#cccc#cccc#,,~,,#CCCCCCCCCCCCCCCCCCCM',
  'Mcccc#cccc#cccc#cccc#cccc#cccc#cccc#,,,,,#CCCCCCCCCCCCCCCCCCCM',
  'Mcccc#cccc#cccc#cccc#cccc#cccc#cccc#,,,,,#CCCCCCCCCCCCCCCCCCCM',
  'M#DD###DD###DD###DD###DD###DD###DD###dd#####DD#######ДДДДД###M',
  'M,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#KK,,,,,,,,M',
  'M,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#,,,,,,,,,,M',
  'M,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#,,ЭЭ,,ЭЭ,,M',
  'M###################dd###############ДДДДДДД###dd##,,,,,,,,,щM',
  'Mb,b,b,b,b,,#,,,,,d,,,,,,,,,#=====#,,,,,,,,,,,#,,,#,,,,,,,,,щM',
  'M,,,,,,,,,,,#,,,,,d,,,,,,,,,#,,,,,#,,,,,Л,,,,,#,,,d,,ЭЭ,,ЭЭ,,M',
  'M,,,,,,,,,,,#,,,,,#,,{{{{{,,#,,,,,#,,,,,,,,,,,#,,,d,,,,,,,,,,M',
  'M,,,,,,,,,,,#,,,,,#,,,,,,,,,d,,,,,#зззз,,,зззз#,,,#O,,,,,,,,,M',
  'M,,,,,,,,,,,#,,,,,#,,,,,,,,,d,,,,,#,,,,,,,,,,,#,,,###########M',
  'M,,,,,,,,,,,##dd###################,,,,,,,,,,,#,,,#KK,,,,,,UOM',
  'M,,,,,,,,,,,d:::::::::::::::::::::#зззз,,,зззз#,,,#,,,,,F,,,,M',
  'Mb,b,b,b,b,,d:::::::::::::::::::::#,,,,,,,,,,,#,,,d,,,,,,,,,,M',
  'M############::::::::::ф::::::::::d,,,,,,,,,,,d,,,d,,,,ЭЭЭ,,TM',
  'M[[[[#щщщщщщ#:::::::::::::::::::::d,,,,,,,,,,,d,,,#,,,,,,,,,,M',
  'M[,,,W,,,,,,#:::::::::::::::::::::#,,,,,,,,,,,#,,,#VV,,,,,,,,M',
  'M[,,,W,,ШШШ,#:::::::::::::::::::::#############,,,###########M',
  'M[,,,#,,,,,,d:::::::::::::::::::::d,,,,,,,,,,,,,,,,,,,,,,,,,,d',
  'M[,,,d,,,,,,d:::::::::::::::::::::d,,,,,,,,,,,,,,,,,,,,,,,,,,d',
  'M]],,d,,,,,,#:::::::::::::::::::::#,,,,,,,,,,,,,,,,,,,,,,,,,,M',
  'M############:::::::::::::::::::::###dd#########dd#####,,,,,,M',
  'Mиииииииииии#:::::::::::::::::::::#q,,,,q,q#ЭЭЭ,,,,,KK#,,,,,,M',
  'Mишиишиишиии#:::::::::::::::бббб::#,,,,,,,,#,,,,,,,,,,#,,,,,,M',
  'Mиииииииииии#Ы::::::::::::::::::::#,,,22,,,#,,,,,,,,,,#,,,,,,M',
  'Mиииииииииии#:::::::::::::::::::::#,,,,,,,,#,,,,,,,,,,#,,,,,,M',
  'Mиииииииииии#:::::::::::::::бббб::#,,,,,,,,#,,,,,,,,,,#,,,,,,M',
  'Mиииииииииии#Ы::::::::::::::::::::#q,,q,,q,#,,я,,,,я,,#,,,,,,M',
  'Mиииииииииии#:::::::::::::::::::::##########ЯЯЯЯЯЯЯЯЯЯ#ьттьттM',
  'Mиииииииииии#:::::::::::::::бббб::#,,,,,,,,#,,,,,,,,,,,,,,,,OM',
  'Mиииииииииии#Ы::::::::::::::::::::#,,,,,,,,d,,,,,,,,,,,,,,,,ШM',
  'Mчччччччччии#:::::::::::::::::::::#,,ЭЭ,,,,d,,,,,,,,,,,,,,,,ШM',
  'Mижиижиижиииd:::::::::::::::бббб::#,,,,,,,,#,,,,,,,,,,,,,,,,ШM',
  'Mиииииииииииd:::::::::::::::::::::#щ,,,,,,,#,,,,,,,,,,,,,,,,ШM',
  'Mиииииииииии#:::::::::::::::::::::#щ,,,,,,O#OШШШ,,,,,,,,ШШШ,ШM',
  'MMMMMMMMMMMMMMMMMMMMggggggMMMMMMMMMMMMMMMMMMMMMMMMddddMMMMMMMM',
  'kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk',
  'kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk',
  'kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk',
  'kkkkkkkkkkkkkkSkkkkkkkkkkkkkkkkSkkkkkkkkkkkSkkkkkkkkkkkkkkkkkS',
  '€BBBB€BBBB€BB€SSSSkkkBBBBkkkSSSS€BBBBkkBBB€SSSSkkkBBBBkkkSSSSS',
  'kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk',
];

/** Клетка → место службы. Символы общие с академией, тюрьмой и складом, а места — свои: системы тех зданий сюда не смотрят. */
export const PRECINCT_ITEMS: Readonly<Record<string, PoiType>> = {
  'ш': 'nexus_target', 'ч': 'nexus_line', 'ж': 'nexus_lane', 'Д': 'nexus_board', 'Л': 'nexus_lectern', 'з': 'nexus_school', 'ф': 'nexus_flag', 'б': 'nexus_beam', 'Ы': 'nexus_bag',
  'Э': 'nexus_table', 'щ': 'nexus_locker', K: 'nexus_bookcase', U: 'nexus_safe', V: 'nexus_sofa', O: 'nexus_plant', '2': 'nexus_longtable', 'Я': 'nexus_counter', 'я': 'nexus_clerk', 'ь': 'nexus_rail', 'т': 'nexus_turnstile',
  'Ш': 'nexus_bench', '{': 'nexus_intake', '=': 'nexus_shelf', '~': 'nexus_itable', '[': 'nexus_rack', ']': 'nexus_ammo', W: 'nexus_window', S: 'nexus_sandbag', '€': 'nexus_spike',
};

/** Первая клетка площадки перед фасадом: дальше — улица, а не Управа. */
export const PRECINCT_FRONT = 40;

/** Помещения: место, левый верхний угол и размер в клетках шаблона. */
const ROOMS: readonly (readonly [PoiType, number, number, number, number])[] = [
  ['nexus_interrogation', 36, 1, 5, 4], ['nexus_sally', 13, 10, 5, 5], ['nexus_booking', 19, 10, 9, 5], ['nexus_evidence', 29, 10, 5, 5],
  ['nexus_armory', 1, 19, 4, 6], ['nexus_lockers', 6, 19, 6, 6], ['nexus_range', 1, 26, 11, 13], ['nexus_briefing', 35, 10, 11, 11],
  ['nexus_detectives', 51, 6, 10, 8], ['nexus_office', 51, 15, 10, 6], ['nexus_guardroom', 35, 26, 8, 6], ['nexus_duty', 44, 26, 10, 6],
  ['nexus_lobby', 44, 33, 17, 6], ['nexus_reports', 35, 33, 8, 6], ['nexus_plac', 13, 16, 21, 23], ['nexus_forecourt', 0, 40, 62, 6],
  // Досмотр: проход за баррикадами к дверям (LawSystem.atBorder).
  ['nexus_check', 46, 40, 12, 6],
];

/** Середина строя на плацу и ворота плаца (клетки шаблона). */
const YARD = [23, 23] as const;
const GATE = [22, 39] as const;

/**
 * Помещения и точки Управы, поставленной в (x0, y0) повёрнутой на rot: nexus — само здание (face — куда смотрит фасад),
 * nexus_gate — ворота плаца, nexus_yard — середина строя.
 */
export function precinctPois(x0: number, y0: number, rot: 0 | 180): Poi[] {
  const W = PRECINCT_TEMPLATE[0].length;
  const H = PRECINCT_TEMPLATE.length;
  const at = (x: number, y: number, w = 1, h = 1): Rect => (rot === 0 ? { x: x0 + x, y: y0 + y, w, h } : { x: x0 + W - x - w, y: y0 + H - y - h, w, h });
  const out: Poi[] = [{ type: 'nexus', x: x0, y: y0, w: W, h: H, face: rot === 0 ? 'S' : 'N' }];
  for (const [type, x, y, w, h] of ROOMS) out.push({ type, ...at(x, y, w, h) });
  for (const [type, [x, y]] of [['nexus_gate', GATE], ['nexus_yard', YARD]] as const) {
    const p = at(x, y);
    out.push({ type, x: p.x, y: p.y });
  }
  return out;
}
