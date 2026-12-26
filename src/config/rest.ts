/**
 * Стоящие люди (entities/pixel/restPose.ts, world/supports.ts, docs/rendering.md «Стоят — живые»): постоял — расслабился:
 * прислонился к стене или фонарю, опёрся на прилавок, а если опоры нет — переносит вес с ноги на ногу, складывает руки,
 * оглядывается. Поза — только отрисовка (по id и времени, без Rng мира); подойти к стене — занятие LOUNGE (config/street.ts).
 */
export type RestArms = 'sides' | 'folded' | 'pockets' | 'pocket' | 'behind' | 'hips' | 'hip' | 'desk' | 'elbows' | 'wipe';
export type RestLegs = '' | 'left' | 'right' | 'cross' | 'prop' | 'back';

type Weights<K extends string> = readonly (readonly [K, number])[];

export const REST = {
  /** Через сколько с после остановки расслабляется (разброс по id); игрок — дольше: он стоит и по делу; после попадания (hurt) — тоже. */
  after: { npc: [0.6, 1.8] as const, player: 5, hurt: 6 },
  /** Стойку меняет раз в hold с (у каждого свой срок), руки переходят за blend с, к опоре придвигается за settle с, отходит за leave с. */
  hold: [7, 16] as const,
  blend: 0.45,
  /** Переход рук и жест — ступенями (как кадры пиксельной анимации): каждый промежуточный пиксель — новая картинка в кэше. */
  steps: { blend: 4, gesture: 3, sway: 2 },
  settle: 0.7,
  leave: 0.22,
  /**
   * Опора, px мира. reach — не дальше от подошв (north, south) или от оси тела (side); stand — сколько остаётся от подошв до
   * низа стены за спиной (back), до стены сбоку от нас (beside), до прилавка перед собой (front); over — насколько зайти за
   * прилавок снизу: ноги за ним не видны. body — от оси до плеча: спиной (back), плечом (side), руками (front).
   */
  reach: { north: 18, south: 12, side: 19 },
  stand: { back: 5, beside: 4, front: 1 },
  over: 8,
  body: { back: 5.6, side: 7.4, front: 10.5, post: 6.4 },
  /** Наклон к опоре, рад: спиной в профиль, плечом, вперёд на прилавок. */
  lean: { back: -0.15, side: 0.12, front: 0.17 },
  /** Столб (фонарь, дерево): не дальше side по x и depth по глубине; подошвы — на front ниже его основания. */
  post: { depth: 13, front: 1.5 },
  /** Оглядывается: взгляд меняется раз в every с, chance — в сторону. */
  look: { every: [2.1, 4.6] as const, chance: 0.42 },
  /** Один жест за стойку (доля стоек chance), длится time с: почесал голову, глянул на часы, зевнул, потянулся, растёр руки. */
  gesture: { chance: 0.34, time: 2.2, ease: 0.22, kinds: ['scratch', 'watch', 'yawn', 'stretch', 'rub'] as const },
  /** Ноги: стоя свободно и у опоры. */
  legs: {
    free: [['left', 4], ['right', 4], ['', 2]] as Weights<RestLegs>,
    back: [['prop', 6], ['cross', 2], ['left', 1]] as Weights<RestLegs>,
    side: [['cross', 6], ['left', 1], ['right', 1]] as Weights<RestLegs>,
    front: [['back', 4], ['left', 1], ['right', 1]] as Weights<RestLegs>,
  },
  /** Руки. strict — ВС от сержанта и выше: без вольностей. Кто при оружии, держит его; дубинка и пистолет — вторая рука свободна. */
  arms: {
    free: [['sides', 4], ['folded', 3], ['pockets', 3], ['behind', 1.5], ['hips', 1.2], ['hip', 1.5], ['pocket', 2]] as Weights<RestArms>,
    strict: [['sides', 3], ['behind', 5], ['hips', 0.8], ['folded', 0.8]] as Weights<RestArms>,
    back: [['folded', 5], ['pockets', 5], ['sides', 0.7], ['pocket', 1.5]] as Weights<RestArms>,
    side: [['folded', 6], ['pockets', 3], ['pocket', 2]] as Weights<RestArms>,
    front: [['desk', 5], ['elbows', 4], ['folded', 1.2]] as Weights<RestArms>,
    /** За прилавком на работе — ещё и протирает его. */
    vendor: [['desk', 5], ['elbows', 2.5], ['wipe', 3], ['folded', 1.5], ['hips', 1]] as Weights<RestArms>,
  },
  /** ВС с этого звания стоит строго и к стенам не прислоняется. */
  strictRank: 4,
  cloth: '#d8d4c6',
};
