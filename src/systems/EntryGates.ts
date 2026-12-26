/** Описание — docs/entry.md («Шлагбаумы»). */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import { ENTRY_GATES as G, type GateId } from '../config/entryWork';
import { FACTIONS } from '../config/factions';
import { coverAuthority } from '../entities/cover';
import { T } from '../world/tiles';

export interface EntryGate {
  id: GateId;
  /** Клетки стрелы (карта), включительно; down — стрела вдоль столбца (перекрывает проезд с запада на восток). */
  x0: number; y0: number; x1: number; y1: number;
  down: boolean;
  /** Поднят: 0 — опущен, 1 — вверх; want — куда идёт; open — под стрелой можно пройти. */
  k: number;
  want: 0 | 1;
  open: boolean;
  /** До какого времени держать открытым; mine — открыл игрок. */
  until: number;
  mine: boolean;
  pad: Vec2;
  mid: Vec2;
}

const near: Character[] = [];

/** Шлагбаумы КПП: стрела едет вверх и вниз, поднятая — проход (клетки меняются на ходу), под стрелой никого не давит. */
export class EntryGates {
  readonly list: EntryGate[] = [];
  readonly stats = { opened: 0, closed: 0, forced: 0 };
  /** Задаёт EntryPost: сменить клетки карты; занято ли место машиной. */
  paint: (x0: number, y0: number, x1: number, y1: number, tile: number) => void = () => {};
  covered: (x0: number, y0: number, x1: number, y1: number) => boolean = () => false;
  /** Игрок бросил открытым — караул закрывает сам. */
  onShut: (g: EntryGate) => void = () => {};

  constructor(private readonly ctx: AiContext, at: (x: number, y: number) => Vec2) {
    const cells = ctx.map.poisOf('entry_boom');
    const ts = ctx.map.tileSize;
    const left = new Set(cells.map((p) => p.y * ctx.map.width + p.x));
    for (const p of cells) {
      if (!left.has(p.y * ctx.map.width + p.x)) continue;
      let x1 = p.x;
      let y1 = p.y;
      while (left.has(p.y * ctx.map.width + x1 + 1)) x1++;
      while (left.has((y1 + 1) * ctx.map.width + p.x)) y1++;
      for (let y = p.y; y <= y1; y++) for (let x = p.x; x <= x1; x++) left.delete(y * ctx.map.width + x);
      const down = y1 > p.y;
      const id: GateId = down ? 'border' : 'exit';
      const [px, py] = G.pads[id];
      this.list.push({
        id, x0: p.x, y0: p.y, x1, y1, down, k: 0, want: 0, open: false, until: -1, mine: false, pad: at(px, py),
        mid: { x: ((p.x + x1 + 1) / 2) * ts, y: ((p.y + y1 + 1) / 2) * ts },
      });
    }
  }

  of(id: GateId): EntryGate | undefined {
    return this.list.find((g) => g.id === id);
  }

  /** Просьба открыть (машина, свой наряд): держать ещё hold с. */
  ask(id: GateId, hold: number = G.hold): EntryGate | undefined {
    const g = this.of(id);
    if (!g) return undefined;
    if (!g.want) this.stats.opened++;
    g.want = 1;
    g.until = Math.max(g.until, this.ctx.law.now + hold);
    return g;
  }

  private busy(g: EntryGate): boolean {
    const ts = this.ctx.map.tileSize;
    if (this.covered(g.x0 * ts, g.y0 * ts, (g.x1 + 1) * ts, (g.y1 + 1) * ts)) return true;
    const r = Math.hypot(g.x1 - g.x0 + 1, g.y1 - g.y0 + 1) * ts * 0.5 + 16;
    for (const c of this.ctx.entities.near(g.mid.x, g.mid.y, r, near)) {
      if (c.x > g.x0 * ts - 11 && c.x < (g.x1 + 1) * ts + 11 && c.y > g.y0 * ts - 11 && c.y < (g.y1 + 1) * ts + 11) return true;
    }
    return false;
  }

  /** Стрела рядом с человеком: пульт или сама стрела. */
  nearest(p: Vec2): EntryGate | null {
    const ts = this.ctx.map.tileSize;
    for (const g of this.list) {
      const cx = Math.max(g.x0 * ts, Math.min((g.x1 + 1) * ts, p.x));
      const cy = Math.max(g.y0 * ts, Math.min((g.y1 + 1) * ts, p.y));
      if (Math.hypot(p.x - cx, p.y - cy) < G.reach * 0.75 || Math.hypot(p.x - g.pad.x, p.y - g.pad.y) < G.reach * 0.75) return g;
    }
    return null;
  }

  /** Свой у шлагбаума — открывает и закрывает; чужой — только силой. */
  mayUse(p: Character): boolean {
    return FACTIONS[p.faction].authority || coverAuthority(p);
  }

  hint(p: Character): { text: string; at: Vec2; no?: boolean; force?: boolean } | null {
    const g = this.nearest(p);
    if (!g) return null;
    if (g.want && this.busy(g)) return this.mayUse(p) ? { text: G.text.busy, at: g.mid, no: true } : null;
    if (this.mayUse(p)) return { text: g.want ? G.text.down : G.text.up, at: g.mid };
    return g.want ? null : { text: G.text.force, at: g.mid, force: true };
  }

  /** Игрок у пульта: поднять или опустить. */
  toggle(p: Character): string {
    const g = this.nearest(p);
    if (!g) return '';
    if (g.want) {
      if (this.busy(g)) return G.log.busy;
      g.want = 0;
      g.until = -1;
      g.mine = false;
      this.stats.closed++;
      return G.log.down;
    }
    this.ask(g.id, G.mine);
    g.mine = true;
    return G.log.up;
  }

  /** Поднял силой (не свой): стрела вверх, а кто из караула видел — считает нарушителем. */
  force(p: Character): string {
    const g = this.nearest(p);
    if (!g) return '';
    this.ask(g.id, G.mine);
    g.mine = true;
    this.stats.forced++;
    return G.log.forced;
  }

  update(dt: number): void {
    const now = this.ctx.law.now;
    for (const g of this.list) {
      if (g.want && now > g.until) {
        if (this.busy(g)) g.until = now + 1.5;
        else {
          g.want = 0;
          this.stats.closed++;
          if (g.mine) this.onShut(g);
          g.mine = false;
        }
      }
      if (g.k === g.want) continue;
      // Опускается, а под стрелу шагнули — снова вверх.
      if (!g.want && g.open && g.k - dt / G.move < G.free && this.busy(g)) {
        g.want = 1;
        g.until = now + 2;
        continue;
      }
      g.k = g.want ? Math.min(1, g.k + dt / G.move) : Math.max(0, g.k - dt / G.move);
      const open = g.k >= G.free;
      if (open !== g.open) {
        g.open = open;
        this.paint(g.x0, g.y0, g.x1, g.y1, open ? T.STREET : T.BARRIER);
      }
    }
  }
}
