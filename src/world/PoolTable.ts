/** Описание — docs/tavern.md («Вид»): шары на бильярде бара. Только рисунок: мир о них не знает. */
import { hash2 } from '../core/rng';
import { TAVERN_LOOK } from '../config/tavern';

const K = TAVERN_LOOK.pool;
interface Ball { x: number; y: number; vx: number; vy: number; c: number; in: boolean }

/** Стол a × d px (вдоль и поперёк): шары катаются, стукаются, падают в лузы; кто стоит у торцов — бьют по очереди. */
export class PoolTable {
  readonly balls: Ball[] = [];
  /** Кто бьёт (0 — у начала стола, 1 — у конца), куда целится и сколько до удара, с (0 — не целится). */
  turn = 0;
  aim: { x: number; y: number; left: number; hit: number } | null = null;
  /** Стукнулись с прошлого вопроса: громкость 0..1 (TavernRenderer озвучивает). */
  clack = 0;
  private last = -1;
  private next = 0;
  private n = 0;

  constructor(readonly a: number, readonly d: number) {
    this.rack();
  }

  private rnd(): number {
    return hash2(this.n++, 77, 0x9001) / 4294967296;
  }

  /** Пирамида у дальней отметки, биток — на линии. */
  private rack(): void {
    this.balls.length = 0;
    this.balls.push({ x: this.a * 0.24, y: this.d / 2, vx: 0, vy: 0, c: 0, in: false });
    const s = K.ball * 2.04;
    for (let row = 0, c = 1; row < 4 && c < K.colors.length; row++) for (let k = 0; k <= row && c < K.colors.length; k++, c++) {
      this.balls.push({ x: this.a * 0.7 + row * s * 0.88, y: this.d / 2 + (k - row / 2) * s, vx: 0, vy: 0, c, in: false });
    }
  }

  /** who — кто стоит у торцов. */
  update(now: number, who: readonly [boolean, boolean]): void {
    const dt = this.last < 0 ? 0 : Math.max(0, Math.min(0.1, now - this.last));
    this.last = now;
    if (dt <= 0) return;
    const moving = this.balls.some((b) => !b.in && (b.vx || b.vy));
    if (moving) {
      const steps = Math.max(1, Math.ceil(dt / 0.008));
      for (let k = 0; k < steps; k++) this.step(dt / steps);
      this.next = now + K.every[0] + this.rnd() * (K.every[1] - K.every[0]);
      return;
    }
    const cue = this.balls[0];
    if (cue.in) Object.assign(cue, { x: this.a * 0.24, y: this.d / 2, in: false });
    if (this.balls.filter((b) => !b.in).length < 3) this.rack();
    if (!who[0] && !who[1]) { this.aim = null; return; }
    if (this.aim) {
      if ((this.aim.left -= dt) > 0) return;
      cue.vx = this.aim.x * this.aim.hit;
      cue.vy = this.aim.y * this.aim.hit;
      this.clack = Math.max(this.clack, 0.6);
      this.aim = null;
      return;
    }
    if (now < this.next) return;
    this.turn = who[this.turn ^ 1] ? this.turn ^ 1 : this.turn;
    const left = this.balls.filter((b) => !b.in && b !== cue);
    const at = left[Math.floor(this.rnd() * left.length)];
    const ang = Math.atan2(at.y - cue.y, at.x - cue.x) + (this.rnd() - 0.5) * 0.12;
    this.aim = { x: Math.cos(ang), y: Math.sin(ang), left: K.aim, hit: K.hit[0] + this.rnd() * (K.hit[1] - K.hit[0]) };
  }

  private step(dt: number): void {
    const { a, d } = this;
    const R = K.ball;
    const slow = Math.pow(K.friction, dt);
    const [x0, y0, x1, y1] = [K.rail + R, K.rail + R, a - K.rail - R, d - K.rail - R];
    for (const b of this.balls) {
      if (b.in) continue;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      // Луза: по углам и посередине длинных бортов.
      for (const px of [K.rail, a / 2, a - K.rail]) if (Math.abs(b.x - px) < K.pocket && (b.y < y0 + 0.5 || b.y > y1 - 0.5) && (b.vx || b.vy)) { b.in = true; b.vx = b.vy = 0; }
      if (b.in) continue;
      if (b.x < x0 || b.x > x1) { b.x = b.x < x0 ? x0 : x1; b.vx *= -0.82; }
      if (b.y < y0 || b.y > y1) { b.y = b.y < y0 ? y0 : y1; b.vy *= -0.82; }
      b.vx *= slow;
      b.vy *= slow;
      if (Math.hypot(b.vx, b.vy) < K.stop) b.vx = b.vy = 0;
    }
    for (let i = 0; i < this.balls.length; i++) for (let j = i + 1; j < this.balls.length; j++) {
      const [p, q] = [this.balls[i], this.balls[j]];
      if (p.in || q.in) continue;
      const [dx, dy] = [q.x - p.x, q.y - p.y];
      const l = Math.hypot(dx, dy) || 0.01;
      if (l >= R * 2) continue;
      const [nx, ny] = [dx / l, dy / l];
      const v = (p.vx - q.vx) * nx + (p.vy - q.vy) * ny;
      const push = (R * 2 - l) / 2;
      p.x -= nx * push; p.y -= ny * push; q.x += nx * push; q.y += ny * push;
      if (v <= 0) continue;
      p.vx -= v * nx * 0.96; p.vy -= v * ny * 0.96; q.vx += v * nx * 0.96; q.vy += v * ny * 0.96;
      this.clack = Math.max(this.clack, Math.min(1, v / 120));
    }
  }
}
