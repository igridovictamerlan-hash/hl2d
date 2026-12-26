import type { WeaponClass, WeaponId } from './items';
import { GUN_MODELS } from './gunModels';

/**
 * Оружие — плоский силуэт сбоку с тёмным контуром, поворачивается за прицелом (целится влево — отражается, чтобы не
 * висеть вверх ногами). Сами модели — config/gunModels.ts, рисует их entities/gunModel.ts. Координаты — единицы модели
 * (× WEAPON_POSE.scale = px мира): x — вдоль ствола (0 — у рукояти), y — вниз. Детали по порядку:
 *   r — прямоугольник [x0, y0, x1, y1], p — многоугольник, l — линия (w — толщина), o — круг [x, y, r];
 *   c2 — тон внизу детали (сверху — c); glow — светится; fine — мелочь: только когда ствол крупно на экране;
 *   flat — без контура (щель, скоба спуска); hot — видна только в миг выстрела;
 *   m — подвижная часть: затвор, помпа, барабан, магазин, снаряженный болт или ракета (load) и спущенная тетива (spent).
 */
export type GunMove = 'bolt' | 'pump' | 'cyl' | 'mag' | 'load' | 'spent';
interface PartLook { c: string; c2?: string; glow?: boolean; fine?: boolean; flat?: boolean; hot?: boolean; m?: GunMove }
export type SpritePart = PartLook & ({ r: [number, number, number, number] } | { p: [number, number][] } | { l: [number, number][]; w: number } | { o: [number, number, number] });

export interface WeaponSprite {
  parts: SpritePart[];
  /** Дульный срез: оттуда пуля и вспышка. */
  muzzle: [number, number];
  /** Где рука на рукояти и где вторая (цевьё, рукоять РПГ; у пистолета — рядом: хват двумя руками). */
  grip: [number, number];
  fore: [number, number] | null;
  /** Окно выброса гильз (null — гильз нет или остаются в барабане). */
  port: [number, number] | null;
  /** Горловина магазина: туда рука подносит новый. */
  well: [number, number] | null;
  /** Ход затвора, помпы или барабана, единицы модели. */
  travel?: number;
}

export const WEAPON_SPRITES: Record<WeaponId, WeaponSprite> = GUN_MODELS;

/**
 * Механика ствола на рисунке (entities/gunModel.ts gunStateOf), с после выстрела: затвор отходит за open и возвращается к
 * shut (не дольше доли cycle темпа очереди); помпа и затвор снайперской — рукой (hand: начинает и дослано, с — под звук
 * GUNSOUND.cycle), гильза вылетает на середине хода; hot — сколько светятся окна ИВЛ. steps — кадров хода; fine — с какого
 * масштаба (px экрана на единицу модели) видна мелочь; round — заряжают не магазином: патрон в руке такого цвета.
 */
export const GUN_ACTION = {
  open: 0.025,
  shut: 0.085,
  cycle: 0.8,
  hand: { spas12: [0.26, 0.6], sniper: [0.46, 0.98] } as Partial<Record<WeaponId, readonly [number, number]>>,
  hot: 0.07,
  steps: 3,
  fine: 1.35,
  round: { shotgun: '#c0392b', magnum: '#c4a04c' } as Partial<Record<WeaponClass, string>>,
} as const;

/**
 * Как держит: рукоять — в hold px от центра пешки в сторону прицела, чуть ниже центра (y);
 * scale — модели крупнее «реального» размера, чтобы читались рядом с пешкой.
 * Перезарядка — ствол опущен на reloadTilt рад; отдача откатывает назад (kickPerDeg px на градус,
 * до kickMax) и уводит ствол (Character.kick). Длинные стволы (длиннее long ед.) держит у плеча:
 * рукоять ближе к телу на shoulder px. Руки — кружки радиуса hand (перчатки у силовиков и армии).
 * Кэш: модель рисуется в холст один раз на ствол и квантованный масштаб (cacheStep).
 */
export const WEAPON_POSE = {
  hold: 4,
  y: 2.5,
  scale: 0.66,
  reloadTilt: 0.6,
  kickPerDeg: 0.35,
  kickMax: 3,
  long: 34,
  shoulder: 2.5,
  outline: '#151515',
  outlineWidth: 1.25,
  hand: 2.3,
  gloves: '#2b2d31',
  gloveRebel: '#4a4636',
  cacheStep: 0.25,
} as const;
