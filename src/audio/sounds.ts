import { GUN_SOUND } from '../config/gunsound';
import type { Buf, Noise } from './dsp';
import * as F from './foley';
import * as G from './guns';
import * as N from './nature';
import * as B from './tavern';
import * as C from './street';

/**
 * Все звуки игры по именам: рецепт, сколько разных вариантов считать (чтобы очередь и шаги не были «пулемётом» из
 * одного отсчёта), частота отсчётов (sr: глухим звукам верха не нужны — считать и хранить вчетверо дешевле), петля ли.
 * Порядок — очередь подготовки: сначала то, что слышно первым.
 */
export interface SoundDef {
  render(sr: number, rnd: Noise, variant: number): Buf[];
  variants: number;
  sr?: number;
  loop?: boolean;
}

const one = (render: SoundDef['render'], variants = 1, sr?: number): SoundDef => ({ render, variants, sr });
const looped = (render: SoundDef['render'], sr: number): SoundDef => ({ render, variants: 1, sr, loop: true });

function build(): Record<string, SoundDef> {
  const S: Record<string, SoundDef> = {
    ir_street: one(N.irStreet),
    ir_room: one(N.irRoom),
    ir_open: one(N.irOpen),
    ir_tunnel: one(N.irTunnel),
    ir_smear: one(N.irSmear),
    wind: looped(N.wind, 16000),
    city: looped(N.city, 8000),
  };
  for (const k of ['stone', 'wood', 'dirt', 'gravel', 'grass', 'water'] as const) S[`step_${k}`] = one(F.step(k), 6, 32000);
  S.step_wet = one(F.stepWet, 4, 32000);
  S.gear = one(F.gear(false), 4, 32000);
  S.gear_heavy = one(F.gear(true), 4, 32000);
  for (const [id, v] of Object.entries(GUN_SOUND)) {
    S[`gun_${id}`] = one((sr, rnd) => G.gunNear(v, sr, rnd), 4);
    S[`far_${id}`] = one((sr, rnd) => G.boom(sr, rnd, v.far), 2, 16000);
  }
  S.gun_ar2 = one(G.pulseNear, 4);
  S.far_ar2 = one((sr, rnd) => G.boom(sr, rnd, { T: 0.95, cut: 2700, roll: 1.5, weight: 0.4 }), 2, 16000);
  S.gun_crossbow = one(G.crossbowNear, 3);
  S.gun_rpg = one(G.rocketNear, 2);
  S.far_rpg = one((sr, rnd) => G.boom(sr, rnd, { T: 2.4, cut: 1300, roll: 1.8, weight: 0.8 }), 2, 16000);
  S.blast = one(G.explosionNear, 2);
  S.far_blast = one((sr, rnd) => G.boom(sr, rnd, { T: 5.5, cut: 800, roll: 3.2, weight: 1.3 }), 2, 12000);
  S.flash = one(G.flashNear, 2);
  S.fireburst = one(G.fireburst, 2);
  S.smokepop = one(G.smokepop, 1);
  S.crack = one(F.bulletCrack, 6);
  S.whizz = one(F.bulletWhizz, 5);
  S.hit_stone = one(F.hitStone, 6);
  S.hit_metal = one(F.hitMetal, 4);
  S.hit_wood = one(F.hitWood, 4);
  S.hit_dirt = one(F.hitDirt, 4);
  S.hit_flesh = one(F.hitFlesh, 5);
  S.hit_armor = one(F.hitArmor, 4);
  S.ricochet = one(F.ricochet, 6);
  S.casing = one(F.casing, 6);
  S.shutter = one(F.shutter, 3, 32000);
  S.hull = one(F.hull, 3);
  for (const [k, f] of Object.entries(F.HANDLING)) S[k] = one(f, 2);
  S.door_open = one(F.doorWoodOpen, 4, 32000);
  S.door_close = one(F.doorWoodClose, 4, 32000);
  S.gate_open = one(F.doorMetalOpen, 3, 32000);
  S.gate_close = one(F.doorMetalClose, 3, 32000);
  S.swish_fists = one(F.swish(420, 1500, 0.13), 4);
  S.swish_baton = one(F.swish(320, 1700, 0.17), 4);
  S.swish_blade = one(F.swish(1300, 5200, 0.12), 4);
  S.punch = one(F.punch(false), 5);
  S.punch_head = one(F.punch(true), 4);
  S.baton = one(F.baton, 4);
  S.slash = one(F.slash, 4);
  S.clang = one(F.clang, 4);
  S.bodyfall = one(F.bodyfall, 4, 32000);
  S.slide = one(F.slide, 4, 32000);
  S.lunge = one(F.lunge, 4, 32000);
  S.pant = one(F.pant, 4, 32000);
  S.squelch = one(N.squelch, 3, 16000);
  S.fire = looped(N.fire, 32000);
  S.rain = looped(N.rain, 32000);
  S.rain_roof = looped(N.rainRoof, 16000);
  S.water = looped(N.water, 24000);
  S.sewer = looped(N.sewer, 16000);
  S.heli = looped(N.heli, 24000);
  S.ship = looped(N.ship, 8000);
  S.crickets = looped(N.crickets, 24000);
  S.bar_waltz = looped(B.waltz, 16000);
  S.bar_polka = looped(B.polka, 16000);
  S.bar_chatter = looped(B.chatter, 11025);
  S.bar_cheer = one(B.cheer, 3, 16000);
  S.bar_clink = one(B.clink, 4, 32000);
  S.bar_glass = one(B.glass, 4, 32000);
  S.bar_crash = one(B.crash, 4, 24000);
  S.bar_bang = one(B.bang, 2, 24000);
  S.bar_pour = one(B.pour, 2, 16000);
  S.bar_coins = one(B.coins, 3, 32000);
  S.bar_ball = one(B.ball, 4, 32000);
  S.street_laugh = one(C.laugh, 5, 16000);
  S.street_cough = one(C.cough, 3, 16000);
  S.street_domino = one(C.domino, 4, 24000);
  S.street_strum = one(C.strum, 6, 16000);
  S.street_leak = one(C.leak, 2, 16000);
  S.street_clink = one(B.clink, 3, 32000);
  S.street_bark = one(C.bark, 4, 16000);
  S.street_meow = one(C.meow, 3, 16000);
  S.street_flap = one(C.flap, 3, 16000);
  S.sparrow = one(N.sparrow, 6, 32000);
  S.titmouse = one(N.titmouse, 3, 32000);
  S.crow = one(N.crow, 3, 24000);
  S.drip = one(N.drip, 6, 24000);
  S.thunder_near = one(N.thunder(true), 2, 16000);
  S.thunder_far = one(N.thunder(false), 2, 8000);
  return S;
}

export const SOUNDS: Readonly<Record<string, SoundDef>> = build();
