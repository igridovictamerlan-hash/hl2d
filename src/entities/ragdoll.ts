/**
 * Мини-регдолл (config/ragdoll.ts, docs/combat.md «Падение тела»): одиннадцать точек тела, связанных жёсткими
 * отрезками (метод Верле), падают на землю с толчком пули. Без DOM и без случайностей боя: одно падение (entities/fall)
 * — всегда одна и та же поза. Считается, пока тело движется; улеглось — только хранит позу.
 *
 * Координаты — px мира от места гибели: x вправо, y по земле вниз экрана, z вверх; на экране — (x, y − z).
 */
import { Rng } from '../core/rng';
import { RAGDOLL } from '../config/ragdoll';
import { PIXEL } from '../config/pixelPawns';
import type { Fall, FallJolt, FallZone } from './fall';
import { HAUL } from '../config/haul';
import type { Tug } from './haul';

/** Точки тела. A — левые на рисунке рука и нога (сбоку — ближние), B — правые (сбоку — дальние). */
export const J = { head: 0, neck: 1, hip: 2, kneeA: 3, footA: 4, kneeB: 5, footB: 6, elbowA: 7, handA: 8, elbowB: 9, handB: 10 } as const;
const N = 11;
const R = RAGDOLL;
const U = PIXEL.unit;

/** Точки стоя, в пикселях силуэта: S и N — спереди и сзади, E — боком (W — зеркало E). z — высота над подошвами. */
const STAND: readonly (readonly [number, number])[] = [
  [0, 26], [0, 21], [0, 12], [-2, 6.5], [-2.2, 1], [2, 6.5], [2.2, 1], [-6, 15], [-6, 9], [6, 15], [6, 9],
];
/** Толщина точки — на какой высоте лежит на земле, px. */
const THICK: readonly number[] = [2.6, 2.2, 2.2, 1.4, 0.9, 1.4, 0.9, 1, 0.7, 1, 0.7];
/** Связи постоянной длины: две точки (длина — как стоя). */
const BONES: readonly (readonly [number, number])[] = [
  [J.head, J.neck], [J.neck, J.hip], [J.hip, J.kneeA], [J.kneeA, J.footA], [J.hip, J.kneeB], [J.kneeB, J.footB],
  [J.neck, J.elbowA], [J.elbowA, J.handA], [J.neck, J.elbowB], [J.elbowB, J.handB],
];
/** Суставы не складываются совсем: точки не ближе доли длины пути между ними. */
const LIMITS: readonly (readonly [number, number, number, number])[] = [
  [J.head, J.hip, J.neck, 0.9], [J.hip, J.footA, J.kneeA, 0.5], [J.hip, J.footB, J.kneeB, 0.5],
  [J.neck, J.handA, J.elbowA, 0.45], [J.neck, J.handB, J.elbowB, 0.45], [J.neck, J.kneeA, J.hip, 0.62], [J.neck, J.kneeB, J.hip, 0.62],
];

/** Длины связей и пределов, px мира (присевший при падении распрямляется). */
const LEN: readonly number[] = BONES.map(([i, j]) => Math.hypot(STAND[i][0] - STAND[j][0], STAND[i][1] - STAND[j][1]) * U);
const boneLen = (i: number, j: number): number => LEN[BONES.findIndex(([a, b]) => (a === i && b === j) || (a === j && b === i))];
const LIMIT: readonly number[] = LIMITS.map(([i, j, m, part]) => part * (boneLen(i, m) + boneLen(m, j)));
const LEG = boneLen(J.hip, J.kneeA) + boneLen(J.kneeA, J.footA);
const SPINE = boneLen(J.neck, J.hip);

/** Стена ли в точке мира (тело о неё опирается и сползает); без карты — нигде. */
export type SolidAt = (x: number, y: number) => boolean;

export class Doll {
  readonly x = new Float64Array(N);
  readonly y = new Float64Array(N);
  readonly z = new Float64Array(N);
  private readonly px = new Float64Array(N);
  private readonly py = new Float64Array(N);
  private readonly pz = new Float64Array(N);
  /** Ствол на земле: где, под каким углом. */
  readonly gun = { x: 0, y: 0, z: 0, ang: 0, flip: false };
  private readonly gv = { x: 0, y: 0, z: 0, spin: 0 };
  /** Сколько времени боя уже посчитано; движется ли ещё. */
  private clock: number;
  moving = true;
  private until: number;
  private jolted = 0;
  private nextTwitch: number;
  private readonly rng: Rng;
  /** Заваливается вправо или влево (туда же — хитбокс лежащего: systems/hitbox.ts). */
  readonly side: 1 | -1;
  private readonly feet: number;
  /** Как вытянутся ноги (A, B) и всё тело, когда уляжется: доли длины. */
  private readonly ext: readonly [number, number];
  private readonly full: readonly [number, number];
  private readonly muscle: { hold: number; buckle: number };
  private readonly solid: SolidAt | null;
  /** Высота таза стоя — по ней поднимается тело к месту гибели. */
  private readonly tall: number;
  /** Волокут (entities/haul.ts): за что держат, взялся ли уже; тащили ли хоть раз — тогда тело лежит там, где бросили, и так, как тянулось. */
  private tug: Tug | null = null;
  private held = false;
  hauled = false;
  /** Опустилось на землю под ногами тащащего 0..1 (лежащее рисуется выше — у центра персонажа). */
  private sunk = 0;

  constructor(
    readonly fall: Fall,
    private wx: number,
    private wy: number,
    solid: SolidAt | null = null,
  ) {
    const f = fall;
    const r = (this.rng = new Rng(f.seed));
    this.side = Math.cos(f.ang) >= 0 ? 1 : -1;
    this.clock = f.at;
    this.until = f.at + R.restAfter;
    this.nextTwitch = f.at + 1.4 + r.next();
    this.feet = r.range(R.splay.feet[0], R.splay.feet[1]);
    const X = R.unfold;
    // Одна нога прямее, другая согнута.
    const bent = r.chance(0.5);
    const leg = (b: boolean) => (b ? r.range(X.bent[0], X.bent[1]) : r.range(X.leg[0], X.leg[1]));
    this.ext = [leg(bent), leg(!bent)];
    this.full = [(this.ext[0] * LEG + SPINE) * X.body, (this.ext[1] * LEG + SPINE) * X.body];
    this.solid = solid && !solid(wx, wy) ? solid : null;
    const M = R.muscle;
    this.muscle = f.zone === 'blast' ? M.blast : f.faint ? M.faint : f.zone === 'head' ? M.head : M.shot;
    // Стоя: боком — руки и ноги одна за другой (в глубину), спереди — врозь.
    const profile = f.dir === 'E' || f.dir === 'W';
    const drop = f.low ? 4 : 0;
    for (let i = 0; i < N; i++) {
      const [lx, lz] = STAND[i];
      const limb = i >= J.kneeA;
      this.x[i] = (profile ? (limb ? Math.sign(lx) * -0.5 : 0) : lx) * U;
      this.y[i] = (profile && limb ? (lx < 0 ? 1.4 : -1.4) : 0) * U;
      this.z[i] = Math.max(THICK[i], (lz - (i === J.footA || i === J.footB ? 0 : i === J.kneeA || i === J.kneeB ? drop * 0.4 : drop)) * U);
    }
    // Колени чуть вперёд (куда смотрел) — туда и подогнутся.
    const fx = f.dir === 'E' ? 1 : f.dir === 'W' ? -1 : 0;
    const fy = f.dir === 'S' ? 1 : f.dir === 'N' ? -1 : 0;
    for (const k of [J.kneeA, J.kneeB]) {
      const b = r.range(0.4, 1.3) + (f.low ? 2.4 : 0);
      this.x[k] += fx * b;
      this.y[k] += fy * b;
    }
    this.tall = this.z[J.hip];
    this.px.set(this.x);
    this.py.set(this.y);
    this.pz.set(this.z);
    for (let i = 0; i < N; i++) this.kick(i, f.vx * R.carry, f.vy * R.carry * R.push.depth, 0);
    this.shove(f.ang, f.push, f.zone, 1);
    // Руки и ноги врозь: левые на рисунке — на одну сторону лежащего тела, правые — на другую.
    for (const [a, b, span] of [[J.handA, J.handB, R.splay.arm], [J.footA, J.footB, R.splay.leg]] as const) {
      this.kick(a, r.range(-20, 20), -this.side * r.range(span[0], span[1]), r.range(0, 24));
      this.kick(b, r.range(-20, 20), this.side * r.range(span[0], span[1]), r.range(0, 24));
    }
    const G = R.gun;
    this.gun.x = this.side * -2;
    this.gun.z = 12;
    this.gun.flip = f.dir === 'W' || (f.dir !== 'E' && this.side < 0);
    this.gun.ang = this.gun.flip ? Math.PI : 0;
    this.gv.x = f.vx * R.carry + Math.cos(f.ang) * f.push * 0.3 + r.range(-G.side, G.side);
    this.gv.y = r.range(-0.4, 1) * G.side * 0.6;
    this.gv.z = r.range(G.up[0], G.up[1]);
    this.gv.spin = r.range(-G.spin, G.spin);
  }

  /** Скорость точке i, px/с. */
  private kick(i: number, vx: number, vy: number, vz: number): void {
    this.px[i] -= vx * R.step;
    this.py[i] -= vy * R.step;
    this.pz[i] -= vz * R.step;
  }

  /** Толчок тела в сторону ang по зоне попадания. */
  private shove(ang: number, push: number, zone: FallZone, mul: number, up = 0): void {
    if (push <= 0) return;
    const S = R.share[zone];
    const r = this.rng;
    const vx = Math.cos(ang) * push * mul;
    const vy = Math.sin(ang) * push * mul * R.push.depth;
    const vz = (zone === 'blast' ? push * mul * R.push.up : 0) + up;
    this.kick(J.head, vx * S.head, vy * S.head, vz);
    this.kick(J.neck, vx * S.neck, vy * S.neck, vz);
    this.kick(J.hip, vx * S.hip, vy * S.hip, vz * 0.9);
    // Плечо и нога, в которые пришлось, — сильнее; взрыв треплет все.
    const all = zone === 'blast';
    const first = r.chance(0.5);
    const arm = (k: number, e: number, h: number) => {
      const j = all ? r.range(0.5, 1.5) : 1;
      this.kick(e, vx * k * j, vy * k * j, vz * j);
      this.kick(h, vx * k * j, vy * k * j, vz * j);
    };
    arm(first || all ? S.arm : 0.4, J.elbowA, J.handA);
    arm(!first || all ? S.arm : 0.4, J.elbowB, J.handB);
    arm(first || all ? S.leg : 0, J.kneeA, J.footA);
    arm(!first || all ? S.leg : 0, J.kneeB, J.footB);
  }

  /**
   * Досчитать до времени боя now; alive — ещё жив (шевелится). Возвращает, изменилась ли поза.
   */
  advance(now: number, alive = false): boolean {
    const jolts = this.fall.jolts;
    if (this.jolted < jolts.length && !this.moving) this.wake(jolts[this.jolted].at);
    // Шевелится, только когда уже лежит.
    if (alive && !this.moving && now >= this.nextTwitch) {
      this.wake(now);
      this.twitch();
      this.nextTwitch = now + this.rng.range(R.twitch.every[0], R.twitch.every[1]);
    }
    if (!this.moving) {
      this.clock = now;
      return false;
    }
    // Увидели поздно — сразу улеглось.
    const end = now - this.clock > R.lateAfter ? Infinity : now;
    let changed = false;
    while (this.moving && this.clock + R.step <= end) {
      this.clock += R.step;
      while (this.jolted < jolts.length && jolts[this.jolted].at <= this.clock) this.jolt(jolts[this.jolted++]);
      this.stepOnce();
      changed = true;
      if (this.clock >= this.until) this.moving = false;
    }
    return changed;
  }

  /**
   * Волокут: g — место тела в мире и где держат ворот на этот кадр; null — отпустили. Звать раз в кадр перед advance. Точки тела остаются
   * в мире там, где были, а начало координат уходит с человеком — тело тянется следом, трётся о землю и мотается на поворотах.
   */
  haul(g: Tug | null): void {
    const H = HAUL;
    if (!g) {
      if (!this.tug) return;
      this.left = this.tug;
      this.tug = null;
      this.wake(this.clock);
      return;
    }
    const k = 1 / this.fall.size;
    const { x, y, px, py } = this;
    let gx = 0;
    let gy = 0;
    if (!this.tug) {
      // Сдвиг картинки к месту гибели — в самих точках: дальше тело не привязано к нему.
      if (!this.hauled) {
        const s = this.shift();
        gx = -s.x;
        gy = -s.y;
      }
      this.wake(this.clock);
      this.held = false;
      this.hauled = true;
      this.tug = { ...g };
    } else {
      gx = (g.wx - this.wx) * k;
      gy = (g.wy - this.wy) * k;
      if (Math.hypot(gx, gy) > H.jump) gx = gy = 0;
    }
    const t = this.tug;
    if (Math.abs(gx) + Math.abs(gy) + Math.abs(t.x - g.x * k) + Math.abs(t.y - g.y * k) > 0.01) {
      if (!this.moving) this.wake(this.clock);
      this.until = Math.max(this.until, this.clock + H.settle);
      for (let i = 0; i < N; i++) {
        x[i] -= gx;
        y[i] -= gy;
        px[i] -= gx;
        py[i] -= gy;
      }
    }
    Object.assign(t, g);
    t.x *= k;
    t.y *= k;
    this.wx = g.wx;
    this.wy = g.wy;
  }

  /** Последнее место, где держали (волокуша лежит под телом и отпущенная); null — не тащили. */
  get lastTug(): Tug | null {
    return this.tug ?? this.left;
  }
  private left: Tug | null = null;

  /** Держат за ворот: шея — в руках; пока не взялся — тянется к ним. На волокуше — лежит ровно вдоль неё. */
  private grip(g: Tug): void {
    const step = this.held ? Infinity : HAUL.reach * R.step;
    let ok = this.toward(J.neck, g.x, g.y, g.z, step);
    if (g.litter) {
      const L = HAUL.litter;
      const at = (i: number, a: number, side: number, z: number): void => {
        ok = this.toward(i, g.x + g.ux * a - g.uy * side, g.y + g.uy * a + g.ux * side, z, step) && ok;
      };
      at(J.head, -4, 0, g.z + 0.8);
      at(J.hip, SPINE, 0, L.hip);
      const leg = LEG * 0.97;
      at(J.footA, SPINE + leg, -1.7, L.feet);
      at(J.footB, SPINE + leg, 1.7, L.feet);
      at(J.handA, SPINE * 0.8, -1.6, L.hip + 2.4);
      at(J.handB, SPINE * 0.8, 1.6, L.hip + 2.4);
    }
    if (ok) this.held = true;
  }

  /** Точку i — к месту, не дальше step; дошла ли. */
  private toward(i: number, tx: number, ty: number, tz: number, step: number): boolean {
    const { x, y, z } = this;
    const dx = tx - x[i];
    const dy = ty - y[i];
    const dz = tz - z[i];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const k = d > step ? step / d : 1;
    x[i] += dx * k;
    y[i] += dy * k;
    z[i] += dz * k;
    return k === 1;
  }

  private wake(at: number): void {
    this.clock = Math.max(this.clock, at);
    this.until = this.clock + R.jolt.time;
    this.moving = true;
    this.px.set(this.x);
    this.py.set(this.y);
    this.pz.set(this.z);
  }

  private jolt(q: FallJolt): void {
    this.until = Math.max(this.until, this.clock + R.jolt.time);
    this.shove(q.ang, q.push, q.zone, R.jolt.mul, q.push * R.jolt.mul * R.jolt.up);
  }

  private twitch(): void {
    const r = this.rng;
    const T = R.twitch;
    const a = r.range(0, Math.PI * 2);
    const v = r.range(T.speed[0], T.speed[1]);
    const i = r.pick([J.handA, J.handB, J.kneeA, J.kneeB, J.footA, J.head]);
    this.until = this.clock + 0.45;
    this.kick(i, Math.cos(a) * v, Math.sin(a) * v, r.next() * T.up);
  }

  /** Насколько ноги ещё держат: 1 — прямые, дальше — до bend. */
  private stiff(t: number): number {
    const M = this.muscle;
    if (t <= M.hold) return 1;
    const k = Math.min(1, (t - M.hold) / M.buckle);
    return 1 - k * k * (1 - R.muscle.bend);
  }

  private stepOnce(): void {
    const { x, y, z, px, py, pz } = this;
    const h = R.step;
    const t = this.clock - this.fall.at;
    const g = R.gravity * h * h;
    // К концу падения движение гаснет быстрее — тело не дрожит.
    const left = (this.until - this.clock) / 0.5;
    const damp = left < 1 ? R.damp - 0.12 * (1 - left) : R.damp;
    const stiff = this.stiff(t);
    const standing = stiff > 0.75;
    // Улеглось — тело распрямляется под своим весом: не комком, а лёжа.
    const open = Math.max(0, Math.min(1, (t - R.unfold.from) / R.unfold.time));
    const F = R.friction;
    for (let i = 0; i < N; i++) {
      const vx = (x[i] - px[i]) * damp;
      const vy = (y[i] - py[i]) * damp;
      const vz = (z[i] - pz[i]) * damp;
      px[i] = x[i];
      py[i] = y[i];
      pz[i] = z[i];
      x[i] += vx;
      y[i] += vy;
      z[i] += vz - g;
    }
    const tug = this.tug;
    if (this.hauled && this.sunk < 1) this.sunk = Math.min(1, this.sunk + h / HAUL.sink);
    // Заваливается в сторону удара, пока шея не отошла от таза на длину корпуса.
    if (t < 0.9 && !this.hauled) {
      const lean = (x[J.neck] - x[J.hip]) * this.side;
      if (lean < 6) x[J.neck] += this.side * R.topple * h * h * Math.min(1, z[J.neck] / 8);
    }
    for (let k = 0; k < R.iterations; k++) {
      if (tug && (k === 0 || this.held)) this.grip(tug);
      for (let b = 0; b < BONES.length; b++) this.rod(BONES[b][0], BONES[b][1], LEN[b], false);
      for (let b = 0; b < LIMITS.length; b++) this.apart(LIMITS[b][0], LIMITS[b][1], LIMIT[b]);
      // Ноги и поясница ещё держат.
      if (stiff > R.muscle.bend + 0.01) {
        this.apart(J.hip, J.footA, LEG * stiff * 0.98);
        this.apart(J.hip, J.footB, LEG * stiff * 0.98);
        const w = R.muscle.waist;
        const tall = (LEG + SPINE) * stiff * (w + (0.97 - w) * Math.max(0, (stiff - R.muscle.bend) / (1 - R.muscle.bend)));
        this.apart(J.neck, J.footA, tall);
        this.apart(J.neck, J.footB, tall);
      }
      if (open > 0) {
        this.apart(J.hip, J.footA, LEG * this.ext[0] * open);
        this.apart(J.hip, J.footB, LEG * this.ext[1] * open);
        this.apart(J.neck, J.footA, this.full[0] * open);
        this.apart(J.neck, J.footB, this.full[1] * open);
      }
      this.apart(J.footA, J.footB, this.feet);
      this.apart(J.kneeA, J.kneeB, 2.4);
      this.apart(J.handA, J.hip, 3);
      this.apart(J.handB, J.hip, 3);
      // Корпус на земле ложится поперёк экрана, а не вдоль — читается, что лежит.
      if (z[J.neck] < 12 && !this.hauled) {
        this.level(J.neck, J.hip, this.side);
        this.level(J.footA, J.hip, -this.side);
        this.level(J.footB, J.hip, -this.side);
      }
      // Земля: трение и чуть отскок.
      for (let i = 0; i < N; i++) {
        const floor = THICK[i];
        if (z[i] >= floor) continue;
        const vz = z[i] - pz[i];
        z[i] = floor;
        if (k === 0) pz[i] = floor + Math.min(0, vz) * R.bounce;
        const mu = standing && (i === J.footA || i === J.footB) ? F.standing : i <= J.hip ? F.torso : F.limb;
        px[i] += (x[i] - px[i]) * mu;
        py[i] += (y[i] - py[i]) * mu;
      }
    }
    if (tug && this.held) this.grip(tug);
    if (this.solid) this.walls(this.solid);
    this.gunStep(h);
  }

  /** Держать точки на расстоянии len (only — только не ближе). */
  private rod(i: number, j: number, len: number, only: boolean): void {
    const { x, y, z } = this;
    const dx = x[j] - x[i];
    const dy = y[j] - y[i];
    const dz = z[j] - z[i];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d < 1e-6 || (only && d >= len)) return;
    // Корпус тяжелее рук и ног.
    const wi = i === J.neck || i === J.hip ? 0.3 : 1;
    const wj = j === J.neck || j === J.hip ? 0.3 : 1;
    const c = (d - len) / d / (wi + wj);
    x[i] += dx * c * wi;
    y[i] += dy * c * wi;
    z[i] += dz * c * wi;
    x[j] -= dx * c * wj;
    y[j] -= dy * c * wj;
    z[j] -= dz * c * wj;
  }

  /** Точка i от j — ближе к горизонтали экрана, в сторону side: не круче RAGDOLL.lean. */
  private level(i: number, j: number, side: number): void {
    const { x, y } = this;
    const dx = (x[i] - x[j]) * side;
    const dy = y[i] - y[j];
    const over = Math.abs(dy) - R.lean * Math.max(0, dx) - 0.6;
    if (over <= 0) return;
    const c = Math.min(over, 4) * 0.05;
    y[i] -= Math.sign(dy) * c;
    y[j] += Math.sign(dy) * c * 0.3;
    x[i] += side * c * 0.9;
  }

  private apart(i: number, j: number, len: number): void {
    this.rod(i, j, len, true);
  }

  /** Стены: точка в стену не заходит — упирается и сползает по ней. */
  private walls(solid: SolidAt): void {
    const { x, y, px, py, wx, wy } = this;
    for (let i = 0; i < N; i++) {
      if (!solid(wx + x[i], wy + y[i])) continue;
      if (!solid(wx + px[i], wy + y[i])) x[i] = px[i];
      else if (!solid(wx + x[i], wy + py[i])) y[i] = py[i];
      else {
        // Связь затянула внутрь — к месту гибели.
        x[i] += (0 - x[i]) * 0.12;
        y[i] += (0 - y[i]) * 0.12;
        px[i] = x[i];
        py[i] = y[i];
      }
    }
  }

  private gunStep(h: number): void {
    const q = this.gun;
    const v = this.gv;
    if (q.z <= 0 && v.z === 0 && Math.abs(v.x) + Math.abs(v.y) < 2) return;
    v.z -= R.gravity * h;
    const nx = q.x + v.x * h;
    const ny = q.y + v.y * h;
    if (this.solid && this.solid(this.wx + nx, this.wy + ny)) {
      v.x *= -0.3;
      v.y *= -0.3;
    } else {
      q.x = nx;
      q.y = ny;
    }
    q.z += v.z * h;
    q.ang += v.spin * h;
    if (q.z > 0) return;
    q.z = 0;
    v.z = v.z < -60 ? -v.z * 0.22 : 0;
    v.x *= 1 - R.gun.friction;
    v.y *= 1 - R.gun.friction;
    v.spin *= 1 - R.gun.friction * 1.6;
  }

  /** Сдвиг всей картинки, чтобы тело осталось у места гибели (дальше — мягкий упор). */
  private shift(): { x: number; y: number } {
    if (this.hauled) return ZERO;
    const cx = this.x[J.hip];
    const cy = this.y[J.hip];
    const d = Math.hypot(cx, cy);
    const L = this.fall.zone === 'blast' ? R.blastReach : R.reach;
    if (d < 0.01) return ZERO;
    const k = (L * Math.tanh(d / L)) / d - 1;
    off.x = cx * k;
    off.y = cy * k;
    return off;
  }

  /** Подошвы ниже места гибели на столько px: падая, тело поднимается к нему (хитбокс и место тела — там). */
  private lift(): number {
    const k = Math.max(0, Math.min(1, (this.z[J.hip] - 3) / Math.max(1, this.tall - 3)));
    const f = R.foot.lie + (R.foot.stand - R.foot.lie) * k;
    return f + (HAUL.ground - f) * this.sunk;
  }

  /** Точки на экране, px мира от места гибели (в буфер out: x0, y0, x1, y1, …). */
  project(out: Float64Array): void {
    const s = this.shift();
    const f = this.lift();
    const k = this.fall.size;
    for (let i = 0; i < N; i++) {
      out[i * 2] = (this.x[i] + s.x) * k;
      out[i * 2 + 1] = (this.y[i] + s.y) * k - this.z[i] * k + f;
    }
  }

  /** Где на экране лежит ствол, px мира от места гибели. */
  gunAt(): { x: number; y: number; ang: number; flip: boolean } {
    gunOut.x = this.gun.x;
    gunOut.y = this.gun.y - this.gun.z + this.lift() + 2;
    gunOut.ang = this.gun.ang;
    gunOut.flip = this.gun.flip;
    return gunOut;
  }
}

const ZERO = { x: 0, y: 0 };
const off = { x: 0, y: 0 };
const gunOut = { x: 0, y: 0, ang: 0, flip: false };
export const DOLL_POINTS = N;
