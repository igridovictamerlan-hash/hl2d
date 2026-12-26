/** Состав заставки (config/title.ts): из строки списка — внешность, поза и вещь в руках, готовый рисунок героя. */
import { TITLE, type TitleActor } from '../../config/title';
import { CP_UNIT } from '../../config/factions';
import { PIXEL } from '../../config/pixelPawns';
import { ITEMS, type GearId, type GearSlot } from '../../config/items';
import { handColor, lookSeed, type PawnLook } from '../../entities/PawnRenderer';
import { newFrame, type Hand, type PixelFrame } from '../../entities/pixel/pixelPawn';
import { gunStance } from '../../entities/pixel/gunStance';
import { gunPoint } from '../../entities/pixel/pixelWeapons';
import { WEAPON_SPRITES } from '../../config/weaponSprites';
import { clothesOf } from '../../systems/Gear';
import { drawPixelText, pixelTextWidth } from '../../world/pixelFont';
import { mannequin } from '../pawnFigure';
import { previewLook } from '../menuArt';
import { heroSprite, type HeroExtra, type HeroSprite } from './hero';

export interface CastMember {
  def: TitleActor;
  /** Куда смотрит: 1 — вправо (слева стоящие), −1 — влево. */
  dir: 1 | -1;
  sprite: HeroSprite;
  /** Горящий фитиль бутылки от точки на земле, точек. */
  flame: { x: number; y: number } | null;
}

function lookOf(a: TitleActor): PawnLook {
  if (a.cp) return previewLook('cp', CP_UNIT[a.cp], null, a.seed);
  if (a.rebel) return previewLook('rebel', 0, a.rebel, a.seed);
  if (a.cwu) return previewLook('cwu', 0, null, a.seed);
  const gear: Partial<Record<GearSlot, GearId>> = {};
  for (const id of a.wear ?? []) {
    const slot = ITEMS[id as GearId]?.gear?.slot;
    if (slot) gear[slot] = id as GearId;
  }
  return { faction: 'citizen', rank: 0, color: '#4f6d8f', seed: lookSeed(a.seed), fem: a.fem, profession: null, clothes: clothesOf(gear as Parameters<typeof clothesOf>[0]), clothesKey: (a.wear ?? []).join('|') };
}

/** Зеркально для смотрящих влево: x силуэта. */
const side = (x: number, dir: number): number => (dir > 0 ? x : 2 * PIXEL.cx - x);

function rect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, c: string): void {
  ctx.fillStyle = c;
  ctx.fillRect(x, y, w, h);
}

const INK = '#17100c';
/** Бутылка с горящей тряпкой в поднятой руке. */
function bottle(ctx: CanvasRenderingContext2D, x: number, y: number, dir: number): void {
  ctx.translate(x, y);
  ctx.rotate(-0.5 * dir);
  ctx.translate(0, 2.6);
  rect(ctx, -1.9, -7.4, 3.8, 6.6, INK);
  rect(ctx, -1.15, -10, 2.3, 3, INK);
  rect(ctx, -1.4, -6.9, 2.8, 5.6, '#4f7a3c');
  rect(ctx, -1.4, -4.6, 2.8, 3.3, '#b5863a');
  rect(ctx, -1.4, -6.9, 0.8, 5.2, '#8fb56a');
  rect(ctx, -0.7, -9.6, 1.4, 2.8, '#4f7a3c');
  rect(ctx, -0.8, -11.6, 1.6, 2.4, '#d9c9a4');
}
/** Разводной ключ. */
function wrench(ctx: CanvasRenderingContext2D, x: number, y: number, dir: number): void {
  ctx.translate(x, y);
  ctx.rotate(-0.55 * dir);
  rect(ctx, -1.3, -10.5, 2.6, 13, INK);
  rect(ctx, -0.8, -10, 1.6, 12, '#8d8f90');
  rect(ctx, -0.8, -10, 0.6, 12, '#c4c6c4');
  rect(ctx, -2.7, -14.4, 5.4, 4.8, INK);
  rect(ctx, -2.2, -13.9, 4.4, 3.8, '#9a9c9c');
  rect(ctx, -0.7, -14.6, 1.6, 2.6, INK);
}
/** Плакат из картона на рейке: надпись — шрифтом вывесок. */
function sign(ctx: CanvasRenderingContext2D, x: number, y: number, dir: number, lines: readonly string[]): void {
  const w = Math.max(...lines.map(pixelTextWidth)) + 5;
  const h = lines.length * 6.5 + 3.5;
  ctx.translate(x, y);
  ctx.rotate(0.07 * dir);
  // Рейка в руках у груди, лист — над головой.
  const low = -18;
  rect(ctx, -1, low - 1, 2, 28, INK);
  rect(ctx, -0.5, low - 1, 1, 27.5, '#8a6a42');
  rect(ctx, -w / 2 - 0.5, low - h - 0.5, w + 1, h + 1, INK);
  rect(ctx, -w / 2, low - h, w, h, '#d9c69a');
  rect(ctx, -w / 2, low - 1, w, 1, '#a98f62');
  lines.forEach((t, i) => drawPixelText(ctx, t, 0, low - h + 4.6 + i * 6.5, 1, '#7c1f18'));
}

/** Поза: ноги, руки, ствол; вещь в руках — extra. */
function poseOf(a: TitleActor, look: PawnLook, dir: 1 | -1): { f: PixelFrame; extra?: HeroExtra; flame?: [number, number] } {
  const f = newFrame();
  f.dir = 'S';
  f.turn = dir;
  const skin = handColor(look);
  const hand = (x: number, y: number, arm: 'A' | 'B'): Hand => ({ x: side(x, dir), y, color: skin, arm: dir > 0 ? arm : arm === 'A' ? 'B' : 'A' });
  const level = dir > 0 ? -(a.tilt ?? 0) : Math.PI + (a.tilt ?? 0);
  const gun = (ang: number): void => { if (a.gun) f.gun = gunStance({ ...mannequin(a.gun, ang), gunUp: 1 } as Parameters<typeof gunStance>[0], ang, 'S', dir); };
  if (a.pose === 'aim') {
    f.legs = 'brace';
    f.hunch = 1;
    gun(level);
    return { f };
  }
  if (a.pose === 'ready' && a.gun) {
    // Ствол поперёк груди, дулом вверх, к врагу: рукоять — у пояса.
    f.legs = 'brace';
    f.hunch = 1;
    const up = 0.95 + (a.tilt ?? 0);
    const ang = dir > 0 ? -up : Math.PI + up;
    const [gx, gy] = gunPoint(WEAPON_SPRITES[a.gun].grip, 0, 0, ang, dir < 0);
    f.gun = { id: a.gun, x: side(11.5, dir) - gx, y: 21.5 - gy, ang, flip: dir < 0, len: 1 };
    return { f };
  }
  f.legs = 'lunge';
  if (a.pose === 'swing' && a.gun) {
    f.hunch = -1;
    gun(level - dir * 1.05);
    return { f };
  }
  f.hunch = a.pose === 'sign' ? 0 : -1;
  if (a.pose === 'sign') {
    f.legs = 'brace';
    const x = side(18.5, dir);
    f.hands.push(hand(18, 20, 'A'), hand(18.8, 15, 'B'));
    return { f, extra: (ctx) => sign(ctx, x, 15, dir, a.text ?? []) };
  }
  if (a.pose === 'fist') {
    f.hands.push(hand(3.5, 2, 'A'), hand(20, 17, 'B'));
    return { f, extra: () => undefined };
  }
  // Замах: рука с вещью за головой, вторая — вперёд, на врага.
  const hx = 2.5;
  const hy = a.pose === 'throw' ? 3 : 2;
  f.hands.push(hand(hx, hy, 'A'), hand(22, 13, 'B'));
  const x = side(hx, dir);
  if (a.prop === 'bottle') return { f, extra: (ctx) => bottle(ctx, x, hy, dir), flame: [x - Math.sin(0.5) * 9.4 * dir, hy - Math.cos(0.5) * 9.4] };
  return { f, extra: (ctx) => wrench(ctx, x, hy, dir) };
}

export function castMember(def: TitleActor, dir: 1 | -1): CastMember {
  const look = lookOf(def);
  const { f, extra, flame } = poseOf(def, look, dir);
  const sprite = heroSprite(look, f, def.k, dir, extra);
  return { def, dir, sprite, flame: flame ? { x: (flame[0] - PIXEL.cx) * def.k, y: (flame[1] - PIXEL.ground) * def.k } : null };
}

/** Обе стороны, дальние — первыми. */
export function wholeCast(): CastMember[] {
  const all = [...TITLE.people.map((a) => castMember(a, 1)), ...TITLE.guard.map((a) => castMember(a, -1))];
  return all.sort((a, b) => a.def.k - b.def.k || b.def.y - a.def.y);
}
