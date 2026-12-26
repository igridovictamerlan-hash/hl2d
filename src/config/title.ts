import type { CpUnitId } from './factions';
import type { ProfessionId } from './professions';
import type { WeaponId } from './items';

/**
 * Главное меню — заставка (ui/title, docs/ui.md «Главное меню»): фоном — реплеи массовых боёв, на переднем плане —
 * горожане и Сопротивление против ВС в броне, сверху — название. Размеры — в точках рисунка: точка — 1/rows высоты окна
 * (на 1080 — ровно 3 px), у всего переднего плана и логотипа она одна.
 */

/** Поза: целится; ствол у груди дулом вверх; бросает бутылку; держит плакат; вскинул кулак; замахнулся. */
export type TitlePose = 'aim' | 'ready' | 'throw' | 'sign' | 'fist' | 'swing';
export interface TitleActor {
  /** Кто: юнит ВС, профессия Сопротивления, рабочий ТС (cwu) или горожанин в одежде wear (вещи каталога). */
  cp?: CpUnitId;
  rebel?: ProfessionId;
  cwu?: boolean;
  wear?: readonly string[];
  fem?: boolean;
  /** Зерно внешности: лицо, мелочи снаряжения. */
  seed: number;
  gun?: WeaponId;
  pose: TitlePose;
  /** Что в руке у безоружного; надпись на плакате — строками. */
  prop?: 'bottle' | 'wrench';
  text?: readonly string[];
  /** Крупность: точек на пиксель пешки (6 — у самой рамки, 2 — в глубине). */
  k: 2 | 3 | 4 | 6;
  /** Середина ступней: от своего края окна и от его низа, точек (y меньше нуля — ноги за кадром). */
  x: number;
  y: number;
  /** Ствол выше или ниже горизонтали, рад (плюс — вверх). */
  tilt?: number;
  /** Стреляет очередями: только те, у кого впереди никого своих. */
  shoots?: boolean;
}

export const TITLE = {
  /** Кадров в секунду, не больше, когда лаунчер снял ограничитель браузера (?hz): заставка идёт в кадрах игры (GAME.pace.calm). */
  fps: 90,
  /** Реплеи: public/menu/<имя>.webm и .jpg (снимает sheets/replays.html). Первый — случайный, дальше по кругу; смена — fade с. */
  clips: ['avenue', 'uptown', 'plaza'],
  fade: 1.6,
  /** Высота окна в точках; уже minCols точек — точка мельче, чтобы стороны не сошлись. */
  rows: 360,
  minCols: 540,

  /** Горожане и Сопротивление — слева. */
  people: [
    { wear: ['cl_quilted_olive', 'cl_ushanka_bur'], seed: 12, pose: 'fist', k: 2, x: 12, y: 160 },
    { rebel: 'rebel_recruit', seed: 21, gun: 'rebel_pistol', pose: 'aim', k: 2, x: 44, y: 155 },
    { wear: ['cl_cardigan_ohra', 'cl_kerchief_vishnya'], fem: true, seed: 31, pose: 'sign', text: ['МЫ НЕ', 'СКОТ'], k: 2, x: 78, y: 148 },
    { rebel: 'rebel_soldier', seed: 5, gun: 'ak74', pose: 'aim', shoots: true, k: 2, x: 126, y: 136 },
    { wear: ['cl_peacoat_sazha', 'cl_beanie_moh'], seed: 44, pose: 'fist', k: 2, x: 176, y: 126 },
    { rebel: 'veteran', seed: 9, gun: 'ak74', pose: 'aim', shoots: true, k: 3, x: 184, y: 84 },
    { cwu: true, seed: 3, pose: 'swing', prop: 'wrench', k: 3, x: 146, y: 90 },
    { rebel: 'partisan', seed: 6, gun: 'rebel_smg', pose: 'aim', k: 3, x: 26, y: 92 },
    { wear: ['cl_zip_kirpich', 'cl_flatcap_tvid', 'cl_facemask_chern', 'cl_boots_bur'], seed: 17, pose: 'throw', prop: 'bottle', k: 4, x: 212, y: 30 },
    { rebel: 'rebel_leader', seed: 9, gun: 'ak74', pose: 'ready', k: 6, x: 66, y: -30 },
  ] as TitleActor[],

  /** ВС в броне — справа. */
  guard: [
    { cp: 'pcu2', seed: 3, gun: 'mp7', pose: 'aim', k: 2, x: 20, y: 158 },
    { cp: 'pcu2', seed: 14, gun: 'mp7', pose: 'aim', k: 2, x: 58, y: 152 },
    { cp: 'pcu1', seed: 25, gun: 'mp7', pose: 'aim', k: 2, x: 98, y: 142 },
    { cp: 'pcu2', seed: 33, gun: 'mp7', pose: 'aim', shoots: true, k: 2, x: 142, y: 128 },
    { cp: 'pcu2', seed: 41, gun: 'mp7', pose: 'aim', shoots: true, k: 2, x: 184, y: 114 },
    { cp: 'su3', seed: 12, gun: 'spas12', pose: 'aim', shoots: true, k: 3, x: 166, y: 84 },
    { cp: 'pcu1', seed: 1, gun: 'stunstick', pose: 'swing', k: 3, x: 120, y: 92 },
    { cp: 'su2', seed: 9, gun: 'mp7', pose: 'aim', k: 3, x: 26, y: 92 },
    { cp: 'epu', seed: 24, gun: 'usp', pose: 'aim', shoots: true, k: 4, x: 212, y: 30 },
    { cp: 'su3', seed: 79, gun: 'm4a4', pose: 'ready', k: 6, x: 66, y: -30 },
  ] as TitleActor[],

  /** Высота завала под ногами: [от края, над низом окна], точек; посередине — низкий, за ним видна улица. */
  ridge: {
    people: [[0, 160], [40, 156], [84, 146], [118, 136], [160, 126], [196, 114], [222, 96], [244, 88], [296, 86], [318, 70], [420, 66]],
    guard: [[0, 160], [76, 160], [76, 146], [120, 146], [120, 130], [164, 130], [164, 116], [204, 116], [204, 92], [262, 92], [262, 74], [420, 74]],
  } as Record<'people' | 'guard', [number, number][]>,

  /**
   * Свет на героях: tone — множитель цвета, fall — насколько темнее к ногам, rim — сила тёплого края со стороны боя, reach —
   * его ширина (доли пикселя пешки), shade — насколько темнее противоположный край, lift — на сколько подняты тени. flash — когда рядом стреляют.
   */
  light: {
    calm: { tone: [1.04, 0.95, 0.86], fall: 0.34, rim: 0.7, reach: 0.5, shade: 0.36, lift: 17, color: [255, 176, 92] },
    flash: { tone: [1.36, 1.16, 0.94], fall: 0.1, rim: 0.95, reach: 1.1, shade: 0.15, lift: 30, color: [255, 236, 178] },
  },
  /** Дальние ряды — в дымке: доля цвета haze по крупности. */
  haze: { color: '#7a5233', by: { 2: 0.24, 3: 0.12, 4: 0, 6: 0 } as Record<number, number> },
  /** Дышит: корпус ходит на breathe пикселя пешки, период с; отдача — назад на kick пикселя пешки. */
  breathe: { amp: 0.28, period: [2.6, 3.8] as const },
  kick: 0.9,

  /** Очереди: пауза между ними, с; выстрелов в очереди, раз в every с; вспышка живёт flash с и освещает радиус reach точек. */
  shots: { pause: [0.35, 1.5] as const, burst: [2, 5] as const, every: 0.085, flash: 0.06, reach: 130, speed: 1500, tail: 34 },
  embers: 44,

  logo: {
    top: 'PROJECT',
    main: 'OCCUPATION',
    /** Лицо букв — полосами сверху вниз; кант, толща вниз (светлая и тёмная), контур, тень. */
    face: ['#fff4d6', '#ffe7b4', '#f6cd86', '#dda35c'],
    shine: '#fffdf2', low: '#a8703a',
    side: ['#b5402f', '#8e2c22', '#671d18', '#4a1411'], ink: '#170c08',
    /** Точек на клетку буквы: верхняя строка и главная; толща букв, точек. */
    cell: [2, 3] as const, depth: [4, 7] as const, gap: 9,
    /** Пробоины и сколы на главной строке. */
    chips: 0.05, holes: [[0.16, 0.3], [0.545, 0.62], [0.83, 0.36]] as const,
  },
} as const;
