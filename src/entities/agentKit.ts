/**
 * Набор следователя: плащ, костюм и мелочи — свои у каждого, по зерну внешности (PIXEL.gear.agent.extras). Одежда — из
 * отдельных вещей (config/uniforms.ts, `un_agent_*`): что надето, то и нарисовано (pixelSpec.agentPieces). Выдаётся и
 * остаётся на теле то, что положено этому человеку (cpKitIds), — поэтому вещи и рисунок совпадают.
 */
import type { CpUnitId } from '../config/factions';
import { PIXEL } from '../config/pixelPawns';
import { AGENT_PIECES, CP_KITS, type UniformId } from '../config/uniforms';

const A = PIXEL.gear.agent;

type Keys<T> = keyof T & string;
export interface AgentLook {
  /** Плащ нараспашку, застёгнутый с поясом, застёгнутый прямой. */
  cut: 'open' | 'belted' | 'mac';
  coat: Keys<typeof A.coats>;
  lining: Keys<typeof A.linings>;
  shirt: Keys<typeof A.shirts>;
  tie: Keys<typeof A.ties>;
  /** Под плащом: рубашка, жилетка, водолазка, бронежилет, наплечная кобура. */
  under: 'shirt' | 'waist' | 'turtle' | 'armor' | 'holster';
  turtle: Keys<typeof A.turtles>;
  neck: 'none' | 'collar' | Keys<typeof A.scarves>;
  /** Надпись на спине. */
  letters: 'vs' | 'none';
  badge: 'none' | 'chain' | 'belt' | 'chest';
  hat: 'none' | 'hood' | Keys<typeof A.hats>;
  eyes: 'none' | 'shades' | 'glasses' | 'up';
  face: 'none' | 'beard' | 'moustache' | 'mask' | 'smoke';
  hands: 'bare' | Keys<typeof A.hands>;
  arm: 'none' | 'patch' | Keys<typeof A.arms>;
  sling: 'none' | 'camera' | Keys<typeof A.satchels>;
  pocket: 'none' | 'radio' | 'notes' | 'torch' | 'bags';
  ear: 'none' | 'on';
  back: 'none' | 'hood' | 'strip';
  belt: 'self' | 'leather';
  pants: Keys<typeof A.pants>;
  boots: Keys<typeof A.boots>;
}

/** Набор, каким он виден сейчас: чего не надето, того в нём нет. */
export interface AgentWear extends AgentLook {
  /** Сверху плащ, костюм без плаща или что-то чужое (null). */
  on: 'coat' | 'suit' | null;
  /** Плащ поверх чужой одежды: её цвет в вырезе; под плащом костюм — null. */
  own: string | null;
}

/** Перемешать биты: соседние люди и соседние места не должны повторять друг друга. */
function scramble(v: number): number {
  let h = v | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

type Table = Record<string, Record<string, number>>;
/** Набор мелочей по зерну: на каждое место — своя деталь по весам; у человека всегда один и тот же. */
export function agentOf(seed: number): AgentLook {
  const out: Record<string, string> = {};
  Object.entries(A.extras as Table).forEach(([slot, w], i) => {
    const h = scramble(scramble(seed) ^ scramble(i * 7919 + 13));
    let r = (h / 4294967296) * Object.values(w).reduce((a, b) => a + b, 0);
    for (const [name, k] of Object.entries(w)) { r -= k; if (r < 0) { out[slot] = name; break; } }
    out[slot] ??= Object.keys(w)[0];
  });
  return out as unknown as AgentLook;
}

/** Вещи следователя: костюм, бронежилет и плащ — у всех, остальное — по его набору. */
export function agentKitIds(seed: number): UniformId[] {
  const a = agentOf(seed);
  const P: Record<string, Partial<Record<string, UniformId>>> = AGENT_PIECES;
  // Слот лица один: маска вместо очков; очки на лбу под убором не видны — не выдаются.
  const face = a.face === 'mask' ? 'mask' : a.eyes === 'up' && a.hat !== 'none' ? 'none' : a.eyes;
  const own = [P.cut[a.cut], P.hat[a.hat], P.neck[a.neck], P.face[face], P.sling[a.sling]];
  return [...CP_KITS.su1.filter((id) => id !== AGENT_PIECES.cut.open), ...own.filter((id): id is UniformId => !!id)];
}

/** Форма юнита по частям для этого человека: у следователя — своя, у остальных — общая (CP_KITS). */
export function cpKitIds(unit: CpUnitId, seed: number): readonly UniformId[] {
  return unit === 'su1' ? agentKitIds(seed) : CP_KITS[unit];
}
