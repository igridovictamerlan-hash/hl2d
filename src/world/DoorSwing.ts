/**
 * Насколько открыта каждая дверь на картинке (config/doorLook.ts): DoorSystem открывает и закрывает сразу, здесь — плавный ход
 * створки между ними и куда она распахнута — от того, кто вошёл. Считается лениво, когда дверь рисуют.
 */
import type { DoorGroup, DoorSystem } from '../systems/DoorSystem';
import { DOOR_LOOK } from '../config/doorLook';

export interface DoorPose {
  /** 0 — закрыта, 1 — распахнута (уже со сглаживанием хода). */
  open: number;
  /** Куда створки: −1 — вверх (влево), 1 — вниз (вправо) от двери. */
  side: number;
}

const pose: DoorPose = { open: 0, side: 1 };
const ease = (t: number): number => t * t * (3 - 2 * t);

export class DoorSwing {
  /** Кто стоит у двери (ближайший) — от него и распахивается; null — внутрь или вниз. */
  who: ((g: DoorGroup) => { x: number; y: number } | null) | null = null;
  readonly iron: Uint8Array;
  private readonly amt: Float32Array;
  private readonly t: Float64Array;
  private readonly side: Int8Array;

  constructor(readonly doors: DoorSystem, ironAt: (x: number, y: number) => boolean) {
    const n = doors.groups.length;
    this.amt = new Float32Array(n);
    this.t = new Float64Array(n).fill(-Infinity);
    this.side = new Int8Array(n).fill(1);
    this.iron = Uint8Array.from(doors.groups, (g) => (ironAt(g.x, g.y) ? 1 : 0));
  }

  /** Поза двери сейчас (объект общий — прочитать сразу). */
  at(g: DoorGroup, now: number): DoorPose {
    const i = g.id;
    const to = g.closed ? 0 : 1;
    const dt = now - this.t[i];
    if (dt !== 0) {
      this.t[i] = now;
      const kind = this.iron[i] ? 'iron' : 'wood';
      if (dt < 0 || dt > DOOR_LOOK.stale) this.amt[i] = to;
      else if (this.amt[i] !== to) {
        if (to && this.amt[i] === 0) this.side[i] = this.away(g);
        const step = dt / DOOR_LOOK[to ? 'open' : 'close'][kind];
        this.amt[i] = to ? Math.min(1, this.amt[i] + step) : Math.max(0, this.amt[i] - step);
      }
    }
    pose.open = ease(this.amt[i]);
    pose.side = this.side[i];
    return pose;
  }

  /** Дверь поперёк хода: проём шире по x — ходят вверх-вниз. */
  static across(g: DoorGroup): boolean {
    return g.bounds.x1 - g.bounds.x0 >= g.bounds.y1 - g.bounds.y0;
  }

  /** От того, кто открыл; его не видно — внутрь дома. */
  private away(g: DoorGroup): number {
    const flat = DoorSwing.across(g);
    const w = this.who?.(g);
    if (w) return (flat ? w.y > g.y : w.x > g.x) ? -1 : 1;
    if (g.inside) return (flat ? g.inside.y : g.inside.x) < 0 ? -1 : 1;
    return 1;
  }
}
