/** Описание — docs/entry.md («Автобус и грузовик»). */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import type { Rng } from '../core/rng';
import { ENTRY_TRAFFIC as V } from '../config/entryWork';
import { circleHitsSolid } from '../world/collision';
import { T } from '../world/tiles';
import type { EntryGates } from './EntryGates';

export type VehicleKind = 'bus' | 'truck';
export interface Vehicle {
  kind: VehicleKind;
  x: number;
  y: number;
  /** Куда смотрит нос, рад. */
  ang: number;
  /** Путь: точки через 4 px, где сейчас (px от начала) и скорость (минус — задним ходом). */
  path: Vec2[];
  s: number;
  v: number;
  /** Стоит на месте; едет сюда; уезжает; нет на КПП. */
  state: 'parked' | 'coming' | 'leaving' | 'away';
  until: number;
  /** Сколько с ждёт, пока освободят дорогу; гудел ли. */
  blocked: number;
  honkAt: number;
}

const STEP = 4;
const near: Character[] = [];

/** Точки пути с поворотами по дуге: через STEP px. */
function smooth(pts: readonly Vec2[], r: number): Vec2[] {
  const dense: Vec2[] = [];
  const line = (a: Vec2, b: Vec2): void => {
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    for (let s = 0; s < d; s += 1) dense.push({ x: a.x + ((b.x - a.x) * s) / d, y: a.y + ((b.y - a.y) * s) / d });
  };
  let from = pts[0];
  for (let i = 1; i < pts.length - 1; i++) {
    const [p, q, n] = [pts[i - 1], pts[i], pts[i + 1]];
    const a = Math.hypot(q.x - p.x, q.y - p.y);
    const b = Math.hypot(n.x - q.x, n.y - q.y);
    const A = { x: q.x - ((q.x - p.x) / a) * r, y: q.y - ((q.y - p.y) / a) * r };
    const B = { x: q.x + ((n.x - q.x) / b) * r, y: q.y + ((n.y - q.y) / b) * r };
    line(from, A);
    for (let u = 0; u < 1; u += 1 / (r * 1.6)) dense.push({ x: (1 - u) ** 2 * A.x + 2 * u * (1 - u) * q.x + u * u * B.x, y: (1 - u) ** 2 * A.y + 2 * u * (1 - u) * q.y + u * u * B.y });
    from = B;
  }
  line(from, pts[pts.length - 1]);
  dense.push(pts[pts.length - 1]);
  // Равный шаг.
  const out = [dense[0]];
  let left = STEP;
  for (let i = 1; i < dense.length; i++) {
    left -= Math.hypot(dense[i].x - dense[i - 1].x, dense[i].y - dense[i - 1].y);
    if (left <= 0) {
      out.push(dense[i]);
      left += STEP;
    }
  }
  return out;
}

/**
 * Автобус и грузовик КПП: ездят своей дорогой (config ENTRY_TRAFFIC.path) из тоннеля и задним ходом обратно. Людей не давят —
 * стоят и гудят; стоящая машина — твёрдая (клетки карты), едущая — нет. Перед границей ждут, пока поднимут шлагбаум.
 */
export class EntryTraffic {
  readonly list: Vehicle[] = [];
  readonly stats = { trips: 0, honks: 0 };
  paint: (x0: number, y0: number, x1: number, y1: number, tile: number) => void = () => {};
  /** Держать на стоянке (садятся люди, идёт досмотр); приехала, отправилась — задаёт EntryPost. */
  hold: (v: Vehicle) => boolean = () => false;
  /** Можно ли ехать сюда (ночью автобусы не ходят). */
  runs: (v: Vehicle) => boolean = () => true;
  onStop: (v: Vehicle) => void = () => {};
  onLeave: (v: Vehicle) => void = () => {};
  onCome: (v: Vehicle) => void = () => {};
  private readonly rect: { x: number; y: number };

  constructor(private readonly ctx: AiContext, private readonly gates: EntryGates, private readonly rng: Rng, private readonly at: (x: number, y: number) => Vec2) {
    const o = at(0, 0);
    this.rect = { x: Math.round(o.x / ctx.map.tileSize), y: Math.round(o.y / ctx.map.tileSize) };
    for (const kind of ['bus', 'truck'] as const) {
      const D = V[kind];
      const path = smooth(D.path.map(([x, y]) => at(x, y)), V.radius * ctx.map.tileSize);
      const v: Vehicle = { kind, path, s: (path.length - 1) * STEP, v: 0, x: 0, y: 0, ang: Math.PI / 2, state: 'parked', until: rng.range(D.stay[0], D.stay[1]) * (kind === 'bus' ? 0.6 : 1), blocked: 0, honkAt: -1e9 };
      this.place(v);
      this.list.push(v);
    }
  }

  of(kind: VehicleKind): Vehicle {
    return this.list.find((v) => v.kind === kind)!;
  }

  private place(v: Vehicle): void {
    const i = Math.max(0, Math.min(v.path.length - 1.001, v.s / STEP));
    const k = Math.floor(i);
    const a = v.path[k];
    const b = v.path[k + 1];
    v.x = a.x + (b.x - a.x) * (i - k);
    v.y = a.y + (b.y - a.y) * (i - k);
    // Нос — по касательной, сглаженной на пару клеток: поворачивает плавно.
    const p = v.path[Math.max(0, k - 8)];
    const q = v.path[Math.min(v.path.length - 1, k + 9)];
    v.ang = Math.atan2(q.y - p.y, q.x - p.x);
  }

  /** Клетки стоянки: твёрдые, пока машина стоит. */
  private solid(v: Vehicle, on: boolean): void {
    const [x, y, w, h] = V[v.kind].tiles;
    const { x: ox, y: oy } = this.rect;
    this.paint(ox + x, oy + y, ox + x + w - 1, oy + y + h - 1, on ? T.BARRIER : T.STREET);
  }

  /** Накрывает ли машина прямоугольник (px) — под такую шлагбаум не опускают. */
  covers(x0: number, y0: number, x1: number, y1: number): boolean {
    for (const v of this.list) {
      if (v.state === 'away') continue;
      const D = V[v.kind];
      const hx = Math.abs(Math.cos(v.ang)) * D.l * 0.5 + Math.abs(Math.sin(v.ang)) * D.w * 0.5 + 6;
      const hy = Math.abs(Math.sin(v.ang)) * D.l * 0.5 + Math.abs(Math.cos(v.ang)) * D.w * 0.5 + 6;
      if (v.x + hx > x0 && v.x - hx < x1 && v.y + hy > y0 && v.y - hy < y1) return true;
    }
    return false;
  }

  /** Кто стоит на пути (dir — 1 вперёд, −1 назад); отводит в сторону своих и приезжих, если гудок не помог. */
  private inWay(v: Vehicle, dir: number, dt: number, shoo: boolean): boolean {
    const D = V[v.kind];
    const fx = Math.cos(v.ang) * dir;
    const fy = Math.sin(v.ang) * dir;
    const front = D.l / 2;
    let hit = false;
    for (const c of this.ctx.entities.near(v.x + fx * front, v.y + fy * front, V.look + V.half + 20, near)) {
      if (!c.alive) continue;
      const dx = c.x - v.x;
      const dy = c.y - v.y;
      const along = dx * fx + dy * fy;
      const side = -dx * fy + dy * fx;
      if (along < front * 0.4 || along > front + V.look || Math.abs(side) > V.half + c.bodyRadius) continue;
      hit = true;
      if (!shoo || c.isPlayer || c.downed || c.law.phase !== 'none') continue;
      const k = (side >= 0 ? 1 : -1) * V.shoo * dt;
      for (const m of [k, -k]) {
        const nx = c.x - fy * m;
        const ny = c.y + fx * m;
        if (circleHitsSolid(this.ctx.map, nx, ny + c.wallDy, c.bodyRadius - 1)) continue;
        c.x = nx;
        c.y = ny;
        break;
      }
    }
    return hit;
  }

  /** Кого на повороте задело боком (вперёд смотрит inWay) — отступает от кузова, а не стоит внутри него. */
  private brush(v: Vehicle, dt: number): void {
    const D = V[v.kind];
    const fx = Math.cos(v.ang);
    const fy = Math.sin(v.ang);
    for (const c of this.ctx.entities.near(v.x, v.y, D.l / 2 + 10, near)) {
      if (!c.alive) continue;
      const dx = c.x - v.x;
      const dy = c.y - v.y;
      const side = -dx * fy + dy * fx;
      const deep = D.w / 2 + c.bodyRadius * 0.5 - Math.abs(side);
      if (deep <= 0 || Math.abs(dx * fx + dy * fy) > D.l / 2) continue;
      const k = (side >= 0 ? 1 : -1) * Math.min(deep, V.step * dt);
      if (circleHitsSolid(this.ctx.map, c.x - fy * k, c.y + fx * k + c.wallDy, c.bodyRadius - 1)) continue;
      c.x -= fy * k;
      c.y += fx * k;
    }
  }

  /** Дорога у тоннеля одна: пока другая машина едет, эта ждёт. */
  private otherMoves(v: Vehicle): boolean {
    return this.list.some((o) => o !== v && (o.state === 'coming' || o.state === 'leaving'));
  }

  /** Стоянка занята людьми — встать нельзя (клетки станут твёрдыми). */
  private spotFree(v: Vehicle, dt: number): boolean {
    const [x, y, w, h] = V[v.kind].tiles;
    const a = this.at(x, y);
    const ts = this.ctx.map.tileSize;
    const cx = a.x + (w * ts) / 2;
    let free = true;
    for (const c of this.ctx.entities.near(cx, a.y + (h * ts) / 2, (h * ts) / 2 + 30, near)) {
      if (c.x < a.x - 11 || c.x > a.x + w * ts + 11 || c.y < a.y - 11 || c.y > a.y + h * ts + 11) continue;
      free = false;
      // Замешкался у самой машины — шаг в сторону.
      const nx = c.x + (c.x >= cx ? 1 : -1) * V.shoo * 1.6 * dt;
      if (!circleHitsSolid(this.ctx.map, nx, c.y + c.wallDy, c.bodyRadius - 1)) c.x = nx;
      else c.y += V.shoo * dt;
    }
    return free;
  }

  update(dt: number): void {
    const now = this.ctx.law.now;
    for (const v of this.list) {
      const D = V[v.kind];
      const end = (v.path.length - 1) * STEP;
      if (v.state === 'parked') {
        if (now < v.until || this.hold(v) || this.otherMoves(v)) continue;
        v.state = 'leaving';
        v.v = 0;
        this.solid(v, false);
        this.onLeave(v);
        continue;
      }
      if (v.state === 'away') {
        if (now < v.until || !this.runs(v)) continue;
        if (this.otherMoves(v)) continue;
        v.state = 'coming';
        v.s = 0;
        v.v = 0;
        this.place(v);
        this.onCome(v);
        continue;
      }
      const dir = v.state === 'coming' ? 1 : -1;
      // У границы: стрела должна быть вверху, пока машина под ней.
      let limit = dir > 0 ? end : 0;
      if (v.kind === 'truck') {
        const g = this.gates.of('border');
        if (g) {
          const half = D.l / 2 + 26;
          const over = Math.abs(v.x - g.mid.x);
          const before = dir > 0 ? v.x < g.mid.x : v.x > g.mid.x;
          const level = Math.abs(v.y - g.mid.y) < 40;
          if (level && over < half + 150) this.gates.ask('border', 1.6);
          if (level && before && over < half + 20 && g.k < 0.95) limit = v.s;
        }
      }
      const blocked = this.inWay(v, dir, dt, v.blocked > V.honk);
      if (blocked) {
        v.blocked += dt;
        if (v.blocked > V.honk && now - v.honkAt > 5) {
          v.honkAt = now;
          this.stats.honks++;
        }
      } else v.blocked = 0;
      const top = dir > 0 ? D.speed : D.rev;
      const left = Math.abs(limit - v.s);
      // Плавно трогается и плавно встаёт; в повороте — тише.
      const turn = Math.abs(Math.sin(v.ang) * Math.cos(v.ang)) > 0.12 ? 0.62 : 1;
      const want = blocked ? 0 : Math.min(top * turn, Math.sqrt(2 * D.acc * 0.7 * left) + 2);
      const cur = Math.abs(v.v);
      v.v = dir * (cur < want ? Math.min(want, cur + D.acc * dt) : Math.max(want, cur - D.acc * 2.4 * dt));
      v.s = Math.max(0, Math.min(end, v.s + v.v * dt));
      if (left < 0.6 && limit !== v.s) v.s = limit;
      this.place(v);
      this.brush(v, dt);
      if (dir > 0 && end - v.s < 1) {
        if (!this.spotFree(v, dt)) continue;
        v.s = end;
        v.v = 0;
        v.state = 'parked';
        v.until = now + this.rng.range(D.stay[0], D.stay[1]);
        this.place(v);
        this.solid(v, true);
        this.stats.trips++;
        this.onStop(v);
      } else if (dir < 0 && v.s < 1) {
        v.state = 'away';
        v.v = 0;
        v.until = now + this.rng.range(D.away[0], D.away[1]);
      }
    }
  }

  /** Водитель гудит только что (подпись над машиной). */
  honking(v: Vehicle): boolean {
    return this.ctx.law.now - v.honkAt < 1;
  }

}
