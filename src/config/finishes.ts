import type { Palette } from './interiorLook';

/**
 * Отделка домов изнутри: материалы пола и стен, общая палитра мебели. Из них собраны ремонты — квартиры в renovations.ts,
 * лавки, общежития и казённые здания в renovationsPublic.ts; рисует world/interior/finish.ts.
 */
export type FloorKind = 'boards' | 'planks' | 'parquet' | 'checker' | 'tile' | 'metlakh' | 'lino' | 'concrete' | 'slabs' | 'terrazzo';
/** cols — краски материала (у шашки, метлаха и линолеума: первая — поле, вторая — рисунок), line — швы. */
export interface FloorLook { kind: FloorKind; cols: readonly string[]; line: string }
export type WallKind = 'plain' | 'stripes' | 'floral' | 'damask' | 'tile' | 'brick' | 'boards' | 'concrete' | 'news' | 'slabs';
/**
 * Лицевая сторона стены: материал, поле base и рисунок ink; low — низ до высоты h px (масляная краска, филёнка, кафель) с
 * чертой line по верху; trim — бордюр или карниз под потолком; skirt — плинтус.
 */
export interface WallLook {
  kind: WallKind; base: string; ink: string; ink2?: string;
  low?: { kind: 'paint' | 'panel' | 'tile'; h: number; color: string; line: string };
  trim?: string; skirt: string;
}
export interface Finish { floor: FloorLook; wall: WallLook }
export interface Renovation {
  name: string;
  palette: Palette;
  /** Износ 0..3: облезлые обои, трещины, пятна и щели. */
  wear: number;
  /** Ковёр на стене над кроватью и диваном. */
  carpet?: boolean;
  /**
   * Отделка по комнатам: dry — жилые (и всё, чего нет в списке), alt — спальня и кабинет, hall — прихожая и коридор, kitchen,
   * bath, store — кладовая; у казённых зданий — ещё и по назначению помещения (cell, office, ward…, renovationsPublic.ts).
   */
  finish: { dry: Finish } & { [use: string]: Finish };
}

/** Живые материалы — основа всех ремонтов, кроме белого. */
const NATURAL: Palette = {
  line: '#231c17', lw: 0.42, cap: '#d2c8b6', shadow: 'rgba(26,18,10,0.27)', ao: 'rgba(26,18,10,0.30)', light: 'rgba(255,238,200,0.26)',
  wood: ['#a9764a', '#9c6b41', '#b58557'], woodD: '#62432b', metal: '#8f9497', metalD: '#555b5f', steel: '#c3c9cc', white: '#f1eee6', whiteS: '#cdc9bf',
  sheet: '#ece7dc', pillow: '#f4f0e7', blanket: ['#7d8a5e', '#96503f', '#5f7694', '#b48d4e', '#77706a', '#8a6478'], sofa: ['#7d5a46', '#62725a', '#8a6d42', '#6a5f7c'],
  rug: ['#94433a', '#66785a', '#7f5a3b', '#4a6078', '#a28249'], rugLine: 'rgba(255,236,204,0.42)',
  kitchen: '#9db28c', worktop: '#d9ceb9', wardrobe: ['#8f6039', '#805331', '#9d6e44'],
  leaf: ['#628d48', '#79a55a', '#4f7a3b'], pot: '#ab6242', glass: 'rgba(200,221,229,0.75)', water: '#b9d3da',
  books: ['#7f3d32', '#42597a', '#caa95f', '#51704b', '#8b6d8d', '#d9ccb2', '#5c4838', '#ab5d3d'], back: '#43301f', paper: '#f3ebda', lamp: '#ffe3a3', dark: '#322d29',
  brass: '#c69d4e', red: '#b5453c', sky: '#cfe2ec', frame: '#6d4c30', door: '#8d613c', goods: '#cbaa7b', cloth: '#4f7158',
  shoes: ['#3b3029', '#7b4b31', '#565d61'], coats: ['#515c4c', '#6c4c3c', '#414c5e', '#8c7c5c'], curtain: '#e8dbc0', piano: '#211d1c',
};
export const live = (o: Partial<Palette>): Palette => ({ ...NATURAL, ...o });

/** Полы. */
const DARK = 'rgba(26,14,6,0.5)';
export const FLOOR = {
  honey: { kind: 'boards', cols: ['#c4955d', '#bb8b54', '#cb9e68'], line: 'rgba(62,36,14,0.42)' },
  oak: { kind: 'boards', cols: ['#b18a5e', '#a88155', '#ba9468'], line: 'rgba(50,30,14,0.42)' },
  walnut: { kind: 'boards', cols: ['#7f5636', '#764f31', '#885f3e'], line: DARK },
  minium: { kind: 'boards', cols: ['#92523a', '#8a4b34', '#995a41'], line: 'rgba(44,16,8,0.42)' },
  pine: { kind: 'boards', cols: ['#cfb58c', '#c7ac82', '#d6bd96'], line: 'rgba(84,58,28,0.34)' },
  ochre: { kind: 'boards', cols: ['#bd8b50', '#b5844a', '#c59459'], line: 'rgba(70,40,12,0.42)' },
  rough: { kind: 'planks', cols: ['#8e806a', '#857762', '#988a74'], line: 'rgba(28,20,12,0.55)' },
  tarred: { kind: 'planks', cols: ['#6f5c47', '#675540', '#78644e'], line: 'rgba(16,10,6,0.6)' },
  herringHoney: { kind: 'parquet', cols: ['#c69459', '#bc8a4f', '#cf9f66'], line: 'rgba(74,42,16,0.4)' },
  herringWalnut: { kind: 'parquet', cols: ['#8b5c39', '#805332', '#966643'], line: DARK },
  herringLight: { kind: 'parquet', cols: ['#d8bc93', '#d1b388', '#dfc59f'], line: 'rgba(92,66,36,0.3)' },
  herringRed: { kind: 'parquet', cols: ['#a4643c', '#985a34', '#ae6e46'], line: 'rgba(48,20,6,0.45)' },
  linoBrown: { kind: 'lino', cols: ['#aa8860', '#9c7a53'], line: 'rgba(66,40,18,0.35)' },
  linoGreen: { kind: 'lino', cols: ['#97a58c', '#8a9880'], line: 'rgba(36,48,36,0.35)' },
    metlakhRed: { kind: 'metlakh', cols: ['#cb7f57', '#ead6ae'], line: 'rgba(70,30,14,0.4)' },
  metlakhCream: { kind: 'metlakh', cols: ['#e4d9c1', '#83503f'], line: 'rgba(90,70,44,0.35)' },
  metlakhBlue: { kind: 'metlakh', cols: ['#dfe3dc', '#4f6d86'], line: 'rgba(50,66,78,0.3)' },
  checkBlack: { kind: 'checker', cols: ['#ebe7db', '#454447'], line: 'rgba(30,28,26,0.35)' },
  checkRed: { kind: 'checker', cols: ['#ebd9b5', '#b4603f'], line: 'rgba(70,30,14,0.35)' },
  checkGreen: { kind: 'checker', cols: ['#e7e5d5', '#6a8b72'], line: 'rgba(36,50,40,0.3)' },
  checkOlive: { kind: 'checker', cols: ['#dcd5b4', '#8d8b5c'], line: 'rgba(50,48,24,0.32)' },
  tileWhite: { kind: 'tile', cols: ['#f0f3f3', '#eaefef', '#f3f5f5'], line: 'rgba(64,84,92,0.24)' },
  tileMint: { kind: 'tile', cols: ['#d5e8dc', '#cce2d4', '#dcece2'], line: 'rgba(50,90,70,0.26)' },
  tileBlue: { kind: 'tile', cols: ['#b9cfda', '#b0c8d4', '#c2d6e0'], line: 'rgba(40,66,84,0.28)' },
  tileOld: { kind: 'tile', cols: ['#cfcab9', '#c5c0ae', '#d6d1c1'], line: 'rgba(60,52,38,0.4)' },
  concrete: { kind: 'concrete', cols: ['#a09e97', '#99978f', '#a6a49d'], line: 'rgba(24,24,22,0.35)' },
  concreteDark: { kind: 'concrete', cols: ['#83847f', '#7c7d78', '#8a8b86'], line: 'rgba(14,14,14,0.42)' },
  terrazzo: { kind: 'terrazzo', cols: ['#b9b3a5', '#8f897b', '#dbd5c6', '#82604c'], line: 'rgba(150,120,70,0.5)' },
  terrazzoGreen: { kind: 'terrazzo', cols: ['#a9b09c', '#7d8871', '#d3d8c6', '#5d6b55'], line: 'rgba(120,112,70,0.5)' },
  marble: { kind: 'slabs', cols: ['#ebe3d3', '#e5dccb', '#efe8da'], line: 'rgba(122,98,62,0.34)' },
  barBoards: { kind: 'planks', cols: ['#6d472c', '#654126', '#765034'], line: 'rgba(18,8,2,0.62)' },
  barStage: { kind: 'boards', cols: ['#9a6538', '#905d32', '#a57044'], line: 'rgba(36,18,6,0.5)' },
  barTiles: { kind: 'checker', cols: ['#b9aa8c', '#3b4a45'], line: 'rgba(20,20,18,0.45)' },
  granite: { kind: 'slabs', cols: ['#74777a', '#6d7073', '#7b7e81'], line: 'rgba(12,14,16,0.45)' },
} as const satisfies Record<string, FloorLook>;

/** Низ стены: масляная краска, филёнчатая панель, кафель. */
export const paint = (color: string, line: string, h = 5) => ({ kind: 'paint' as const, h, color, line });
export const panel = (color: string, line: string, h = 5) => ({ kind: 'panel' as const, h, color, line });
export const tiles = (color: string, line: string, h = 6) => ({ kind: 'tile' as const, h, color, line });
