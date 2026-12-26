/**
 * Как выглядят и открываются двери (world/DoorSwing.ts, world/DoorRenderer.ts, FacadeRenderer.drawDoorState; docs/rendering.md «Двери»).
 * Только картинка: проход и обзор открываются сразу (systems/DoorSystem.ts, config/vision.ts — DOORS).
 */
export const DOOR_LOOK = {
  /** Открывается и закрывается за столько с: дерево и железо. */
  open: { wood: 0.26, iron: 0.34 },
  close: { wood: 0.42, iron: 0.5 },
  /** Не видели дольше stale с — застаём уже открытой или закрытой. */
  stale: 0.8,
  /** Угол распахнутой створки, рад; сбоку — кто открывает, ищется в seek px от двери. */
  angle: 1.62,
  seek: 46,
  /** План дома, px мира: косяк, толщина створки, высота бока (вид чуть сбоку), тень. */
  jamb: 2.4,
  thick: 3.4,
  side: 1.5,
  shadow: 'rgba(0,0,0,0.34)',
  /** Порог и косяки. */
  wood: {
    floor: '#4b3a2a', seam: 'rgba(0,0,0,0.28)', jamb: '#2f2014', jambHi: '#5b4029', sill: '#6b5235',
    /** Дерево створок — своё у каждого дома. */
    leaf: ['#7a4f2a', '#6b3f2a', '#54603c', '#4a5566', '#7d6238', '#5a3324'] as readonly string[],
    knob: '#e0bd62',
  },
  iron: {
    floor: '#4a4f54', seam: 'rgba(0,0,0,0.3)', jamb: '#23282d', jambHi: '#5d6770', sill: '#6c7780',
    leaf: '#66727c', leafHi: '#93a1ab', rib: 'rgba(0,0,0,0.32)', stripe: ['#d9b233', '#23221f'] as const, rail: '#1b1f23',
    /** Огонёк на косяке: заперта, закрыта, открыта. */
    lamp: { locked: '#ff4a3c', closed: '#e8b23a', open: '#5fe08a' },
  },
  /** Толщина железной створки (раздвижной), px мира. */
  plate: 6,
  /** Шаг прутьев решётки, px мира. */
  bar: 4,
  /** Щепки выбитой двери. */
  splinter: '#a07a4c',
  /** Фасад: насколько дальний край створки уходит в глубину сверху и снизу, px; самая узкая створка. */
  facade: { top: 3, bottom: 2, thin: 3, shade: 0.42 },
  /**
   * Свет из открытой двери вечером: пятно на мостовой (сила, как у окна = 1) и прихожая в проёме (доли alpha: стены, дальняя стена, пол, лампа); taken — кто-то в проёме;
   * mat — полоса на мостовой от порога: сила, отступ, ступени и их высота, расширение, px.
   */
  spill: { power: 3.4, ahead: 14, glow: [255, 184, 104] as readonly [number, number, number], alpha: 0.6, side: 0.34, back: 0.5, floor: 0.4, lamp: 0.7, taken: 0.3, mat: { k: 0.3, from: 3, steps: 7, step: 3, widen: 2 } },
} as const;
