/**
 * Фонарики в руках (entities/flashlights.ts, world/torchBeam.ts, docs/rendering.md «Фонарики»): кто носит, когда светит, каким лучом.
 * Только картинка: по id и времени, без Rng мира — ночь на зрение NPC не влияет.
 */
import type { FactionId } from './factions';

type Rgb = readonly [number, number, number];

export interface BeamKind {
  /** Длина луча, px мира; половина раствора и мягкий край, рад; цвет; сила в карте света; видимый в воздухе луч. */
  len: number;
  half: number;
  soft: number;
  color: Rgb;
  power: number;
  air: number;
}

export const FLASHLIGHT = {
  /** Доля людей с фонариком. ВС — у каждого на службе; Легиону хватает визоров, подполье себя не выдаёт. */
  carry: { cp: 1, cwu: 0.4, citizen: 0.28, admin: 0.5, rebel: 0, ota: 0, vort: 0 } as Record<FactionId, number>,
  /** Этим светить ни к чему: прячутся. */
  hide: ['thief', 'bandit', 'gang_boss', 'fugitive'] as readonly string[],
  /**
   * Темнота (Lighting.darkness), с которой достают: у каждого своя в этих пределах — на закате загораются вразнобой. Житель — на
   * later темнее; off — гаснет на столько светлее, чем зажёгся.
   */
  dark: { from: [0.33, 0.44] as const, later: 0.06, off: 0.04 },
  /** Доля времени, когда светит: ВС на ходу и на посту, житель на ходу; решает заново раз в every с. */
  use: { cpWalk: 0.97, cpStand: 0.88, walker: 0.85, every: 38 },
  /** Житель гасит у фонаря улицы ближе lamp px и постояв stop с. */
  lamp: 58,
  stop: 2.5,
  /** Решение пересматривается раз в check с; зажигается и гаснет за fade с. */
  check: 0.4,
  fade: 0.09,
  /** ВС в помещении светит только на обыске и облаве. */
  indoors: /hunt|search|raid|sweep|swat|зачистк/i,
  /** Держит луч на человеке: проверка, погоня, арест. */
  aimed: /check|chase|arrest|cuff|escort|stop|fight/i,
  beam: {
    cp: { len: 122, half: 0.36, soft: 0.16, color: [222, 234, 255], power: 1, air: 0.24 } as BeamKind,
    citizen: { len: 84, half: 0.32, soft: 0.18, color: [255, 226, 170], power: 0.8, air: 0.2 } as BeamKind,
    player: { len: 134, half: 0.38, soft: 0.16, color: [236, 240, 250], power: 1, air: 0.24 } as BeamKind,
  },
  /** Опущен к земле (разговаривает): доля длины. */
  low: 0.5,
  /** Водит лучом, рад и рад/с: стоя — осматривается, на ходу — слегка, бегом — трясётся. */
  sway: { stand: [0.42, 0.5] as const, walk: [0.1, 1.7] as const, run: [0.08, 11] as const, aimed: [0.025, 1.3] as const },
  /** Лучей на экране не больше. */
  max: 26,
  /** Лучей по карте на край светового пятна; за край стены свет заходит на wall px (на фасад к северу — ещё на facade). */
  rays: 9,
  wall: 7,
  facade: 26,
  /** Светят в лицо ближе reach px — заслоняется рукой (hold с после). */
  dazzle: { reach: 76, hold: 0.45, facing: 0.35 },
  /** Фонарик в руке: корпус и стекло; огонёк у стекла — радиус ореола, px мира. */
  look: { body: '#2b2f33', lens: '#fff4d2', halo: 7, dot: 1.7 },
} as const;
