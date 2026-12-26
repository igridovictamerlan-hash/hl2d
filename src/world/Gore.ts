/**
 * Кровь (docs/rendering.md «Кровь», числа — config/gore.ts): капли от попаданий, пятна на земле и стенах, лужи под
 * лежащими, полоса за раненым, которого волокут. Только отрисовка: читает эффекты (fx), следы (decals) и тела боя,
 * случайность — своя. Пятна — записи по кускам мира; кусок рисуется в свой холст один раз и показывается одним
 * drawImage, новое пятно дорисовывается поверх, а раз в GORE.refresh с один кусок в кадр перерисовывается — кровь
 * темнеет и рассыпается.
 */
import type { View } from '../core/Camera';
import { Rng } from '../core/rng';
import type { Character } from '../entities/Character';
import type { Fall } from '../entities/fall';
import { corpseFall, dollSpot } from '../entities/dolls';
import { COMBAT } from '../config/combat';
import { GORE } from '../config/gore';
import { PIXEL } from '../config/pixelPawns';
import type { CombatSystem, Decal, Fx } from '../systems/CombatSystem';
import type { GameMap } from './GameMap';

/** Пятно (точки GORE.cell от начала мира): эллипс с рваным краем. */
interface Stain {
  x: number;
  y: number;
  rx: number;
  ry: number;
  ang: number;
  seed: number;
  born: number;
  life: number;
}

interface Chunk {
  cx: number;
  cy: number;
  stains: Stain[];
  cv: HTMLCanvasElement | null;
  built: number;
  shown: number;
}

interface Pool {
  fall: Fall;
  /** Центр, px мира. */
  x: number;
  y: number;
  rx: number;
  seed: number;
  born: number;
  /** До какого времени видна (тело лежит — продлевается). */
  until: number;
  /** Что нарисовано: ступень роста, ступень засыхания. */
  step: number;
  level: number;
  /** Которая по счёту лужа этого падения, с 0. */
  nth: number;
  cv: HTMLCanvasElement | null;
  ox: number;
  oy: number;
}

interface Drop {
  x: number;
  /** Земля под каплей и высота над ней, px мира. */
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  dark: boolean;
}

/** Потёк по стене: растёт вниз, потом остаётся пятном. */
interface Drip {
  x: number;
  y: number;
  len: number;
  t: number;
}

/** Толчки крови из раны: осталось, когда следующий. */
interface Spurt {
  pool: Pool;
  wx: number;
  wy: number;
  left: number;
  next: number;
}

/** Кровавый след человека: от какой раны (падения), где был последний раз, сколько прошёл с неё и сколько накапало. */
interface Track {
  mark: number;
  x: number;
  y: number;
  path: number;
  n: number;
}

const C = GORE.cell;
const N = Math.round(GORE.chunk / C);
const L = GORE.levels;

/** Цвета по ступеням засыхания: [ступень][блик, обычная, край]. */
const SHADES: readonly (readonly string[])[] = Array.from({ length: L }, (_, k) => GORE.fresh.map((f, i) => mix(f, GORE.dried[i], k / (L - 1))));

function mix(a: string, b: string, k: number): string {
  const n = (s: string, i: number) => parseInt(s.slice(1 + i * 2, 3 + i * 2), 16);
  return `rgb(${[0, 1, 2].map((i) => Math.round(n(a, i) + (n(b, i) - n(a, i)) * k)).join(',')})`;
}

/** 0..1 по точке и пятну. */
function grain(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Нарисовать пятно точками: отрезками по строкам. (ox, oy) — начало холста в точках мира; level — ступень засыхания,
 * gone — какая доля точек уже рассыпалась; k — рост (лужа); shine — мокрый блик.
 */
function paint(g: CanvasRenderingContext2D, st: Stain, ox: number, oy: number, level: number, gone: number, k = 1, shine = false): void {
  const rx = Math.max(0.55, st.rx * k);
  const ry = Math.max(0.55, st.ry * k);
  const cs = Math.cos(st.ang);
  const sn = Math.sin(st.ang);
  const ex = Math.ceil(Math.hypot(rx * cs, ry * sn) * 1.3) + 1;
  const ey = Math.ceil(Math.hypot(rx * sn, ry * cs) * 1.3) + 1;
  const X = Math.floor(st.x);
  const Y = Math.floor(st.y);
  const p = (st.seed % 628) / 100;
  const rough = Math.min(1, rx / 4);
  const pal = SHADES[level];
  for (let y = Y - ey; y <= Y + ey; y++) {
    if (y < oy || y >= oy + g.canvas.height) continue;
    let run = -1;
    let from = 0;
    for (let x = X - ex; x <= X + ex + 1; x++) {
      const dx = x + 0.5 - st.x;
      const dy = y + 0.5 - st.y;
      const u = (dx * cs + dy * sn) / rx;
      const v = (dy * cs - dx * sn) / ry;
      let shade = -1;
      const q2 = u * u + v * v;
      if (q2 < 1.9 && x <= X + ex) {
        const a = Math.atan2(v, u);
        const edge = 1 + rough * (Math.sin(a * 2 + p) * 0.1 + Math.sin(a * 3 + p * 2.3) * 0.11 + Math.sin(a * 5 + p * 3.1) * 0.08 + Math.sin(a * 8 + p * 1.7) * 0.05);
        const q = Math.sqrt(q2) / edge;
        if (q < 1 && (gone <= 0 || grain(x, y, st.seed) >= gone)) {
          const border = 1 - 0.9 / Math.max(1, Math.min(rx, ry));
          shade = rx > 1.6 && q > border ? 2 : 1;
          if (shade === 1 && rx > 1.6 && grain(x >> 1, y, st.seed + 7) < 0.12) shade = 2;
          if (shine && u > -0.62 && u < -0.12 && v > -0.6 && v < -0.36) shade = 0;
        }
      }
      if (shade === run) continue;
      if (run >= 0) {
        g.fillStyle = pal[run];
        g.fillRect(from - ox, y - oy, x - from, 1);
      }
      run = shade;
      from = x;
    }
  }
}

export class Gore {
  private readonly rng = new Rng(0xb100d);
  private readonly chunks = new Map<number, Chunk>();
  private readonly pools: Pool[] = [];
  /** Последняя лужа этого падения (раненого перетащили — натечёт новая). */
  private readonly poolOf = new WeakMap<Fall, Pool>();
  private readonly drops: Drop[] = [];
  private readonly drips: Drip[] = [];
  private readonly spurts: Spurt[] = [];
  private readonly seen = new WeakSet<Decal>();
  /** Полоса за раненым — одна на падение; капли под идущим — на рану, под лежащим — на падение. */
  private readonly dragged = new WeakMap<Fall, Track>();
  private readonly leaks = new WeakMap<Character, Track>();
  private seq = 0;
  private now = 0;
  /** Что было на экране в последний кадр, px мира (с запасом): капли и лужи — только там. */
  private readonly seenAt = { x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity };

  /** Сколько чего сейчас (тесты и отладка). */
  get stats(): { drops: number; stains: number; pools: number; canvases: number } {
    let stains = 0;
    let canvases = 0;
    for (const c of this.chunks.values()) {
      stains += c.stains.length;
      if (c.cv) canvases++;
    }
    return { drops: this.drops.length, stains, pools: this.pools.length, canvases };
  }

  /** Новый мир боя (отряд на отряд, новая игра): всё смыть. */
  clear(): void {
    this.chunks.clear();
    this.pools.length = this.drops.length = this.drips.length = this.spurts.length = 0;
  }

  private near(x: number, y: number): boolean {
    const r = this.seenAt;
    return x > r.x0 && y > r.y0 && x < r.x1 && y < r.y1;
  }

  /** Забрать новое из боя и продвинуть капли на dt. list — люди (кого волокут, кто лежит). */
  update(combat: CombatSystem, list: readonly Character[], map: GameMap | null, dt: number): void {
    const now = combat.now;
    // Время пошло заново (новая игра).
    if (now < this.now - 1) this.clear();
    this.now = now;
    if (this.seq > combat.fxSeq) this.seq = 0;
    for (const f of combat.fx) if (f.seq > this.seq) this.hit(f);
    this.seq = combat.fxSeq;
    for (const d of combat.decals) if ((d.kind === 'blood' || d.kind === 'splat') && !this.seen.has(d)) this.decal(d);
    for (const b of combat.corpses) if (!b.covered) this.bleed(corpseFall(b), b.x, b.y, false, map);
    for (const c of list) {
      if (!c.downed || !c.alive || !c.fall) continue;
      // Перевязан и на носилках — ни полосы, ни лужи там, где поставили.
      if (c.evacStable) continue;
      if (c.draggedBy) this.smear(c, c.fall);
      else this.bleed(c.fall, c.x, c.y, true, map);
    }
    for (let i = this.pools.length - 1; i >= 0; i--) if (this.pools[i].until <= now) this.pools.splice(i, 1);
    this.pulse(now, map);
    this.fly(Math.min(dt, 0.05), map);
  }

  /** Брызги от попадания: дальше по ходу пули, немного назад; убило или в голову — гуще. */
  private hit(f: Fx): void {
    const H = GORE.hit;
    const zone = f.zone ?? 'torso';
    let n = 0;
    if (f.kind === 'hit') n = Math.min(H.max, H.base + f.power * H.perDamage) + (f.lethal ? H.lethal : 0) + (zone === 'head' ? H.head : 0);
    else if (f.kind === 'stab') {
      if ((f.style ?? (f.cls === 'blade' ? 'blade' : 'baton')) === 'blade') n = H.blade + (f.lethal ? H.lethal : f.heavy ? 4 : 0);
      // Кулаком или ногой — только разбитое лицо: драка длинная, площадь кровью не заливают.
      else if (f.style === 'fists') n = zone === 'head' && f.power > 5 ? (f.heavy ? H.blow - 1 : 1) : 0;
      else if ((zone === 'head' || f.heavy) && f.power > 4) n = H.blow + (f.heavy ? 2 : 0);
    } else if (f.kind === 'block' && f.style === 'blade' && f.guard === 'fists' && f.power > 0) n = H.blow;
    if (n <= 0 || !this.near(f.x, f.y)) return;
    const D = GORE.drop;
    // Земля под раной: подошвы цели; высота — сколько до точки попадания.
    const foot = f.target ? f.target.y + PIXEL.footY - 2 : f.y + D.height[zone];
    const z = Math.max(2, Math.min(26, foot - f.y));
    this.spray(f.x, f.y + z, z, f.ang, n, D.spread, D.speed, D.up, D.back);
  }

  /** n капель из точки (x, y) на высоте z веером spread вокруг ang; доля back летит назад. */
  private spray(x: number, y: number, z: number, ang: number, n: number, spread: number, speed: readonly [number, number], up: readonly [number, number], back = 0): void {
    const D = GORE.drop;
    const r = this.rng;
    for (let i = Math.round(n); i > 0; i--) {
      if (this.drops.length >= D.max) return;
      const behind = r.chance(back);
      // Чем дальше от оси, тем медленнее: узкий конус из быстрых капель и облако медленных.
      const off = (r.next() + r.next() - 1) * (behind ? 0.9 : spread * 1.6);
      const v = (speed[0] + (speed[1] - speed[0]) * r.next() * (1 - Math.min(0.8, Math.abs(off)))) * (behind ? 0.45 : 1);
      const a = ang + (behind ? Math.PI : 0) + off;
      const big = r.chance(D.big);
      this.drops.push({ x, y, z, vx: Math.cos(a) * v, vy: Math.sin(a) * v * D.depth, vz: r.range(up[0], up[1]), size: r.range(D.size[0], D.size[1]) * (big ? 1.7 : 1), dark: r.chance(0.4) });
    }
  }

  private fly(dt: number, map: GameMap | null): void {
    const D = GORE.drop;
    const ts = map?.tileSize ?? 1;
    let w = 0;
    for (const d of this.drops) {
      const k = Math.max(0, 1 - D.drag * dt);
      d.vx *= k;
      d.vy *= k;
      d.vz -= D.gravity * dt;
      const nx = d.x + d.vx * dt;
      const ny = d.y + d.vy * dt;
      d.z += d.vz * dt;
      if (map && map.blocksShot(Math.floor(nx / ts), Math.floor(ny / ts))) {
        // Стена: пятно там, где ударилась, крупная капля стекает.
        this.stain(d.x, d.y - Math.max(0, d.z), d.size * 1.1, d.size * 1.1, 0);
        if (d.size > 1.9 && this.drips.length < 24) this.drips.push({ x: d.x, y: d.y - Math.max(0, d.z), len: this.rng.range(2, 5), t: 0 });
        continue;
      }
      d.x = nx;
      d.y = ny;
      if (d.z <= 0) {
        // Пятно вытянуто по ходу: быстрая капля — чёрточкой.
        const sp = Math.hypot(d.vx, d.vy);
        const long = 1 + Math.min(1.8, sp / 70);
        this.stain(d.x, d.y, d.size * long, d.size * 0.8, Math.atan2(d.vy, d.vx));
        continue;
      }
      this.drops[w++] = d;
    }
    this.drops.length = w;
    for (let i = this.drips.length - 1; i >= 0; i--) {
      const q = this.drips[i];
      q.t += dt;
      if (q.t * GORE.splat.speed < q.len) continue;
      this.stain(q.x, q.y + q.len / 2, q.len / 2 / C, 0.55, Math.PI / 2);
      this.drips.splice(i, 1);
    }
  }

  /** След боя — пятно с брызгами вокруг; на стене — поперёк хода пули и с потёками. */
  private decal(d: Decal): void {
    this.seen.add(d);
    if (d.from) {
      this.leak(d, d.from);
      return;
    }
    const r = this.rng;
    const born = Math.min(this.now, d.until - COMBAT.decals.bloodTime);
    if (d.kind === 'blood') {
      const K = GORE.decal;
      this.stain(d.x, d.y, K.rx * d.size, K.ry * d.size, d.ang, born);
      for (let i = r.int(K.dots[0], K.dots[1]); i > 0; i--) {
        const a = r.range(0, Math.PI * 2);
        const far = r.range(0.6, 1) * K.reach * d.size;
        const z = r.range(0.6, 1.4);
        this.stain(d.x + Math.cos(a) * far, d.y + Math.sin(a) * far * 0.65, z * 1.3, z, a, born);
      }
      return;
    }
    const K = GORE.splat;
    const side = d.ang + Math.PI / 2;
    this.stain(d.x, d.y, K.along * d.size, K.across * d.size, side, born);
    for (let i = r.int(K.dots[0], K.dots[1]); i > 0; i--) {
      const far = (r.next() + r.next() - 1) * K.reach * d.size * 1.6;
      const z = r.range(0.6, 1.5);
      this.stain(d.x + Math.cos(side) * far + r.range(-2, 2), d.y + Math.sin(side) * far + r.range(-3, 3), z, z, 0, born);
    }
    for (let i = r.int(K.drips[0], K.drips[1]); i > 0 && this.drips.length < 24; i--) {
      const far = r.range(-0.8, 0.8) * K.along * d.size * C;
      this.drips.push({ x: d.x + Math.cos(side) * far, y: d.y + Math.sin(side) * far, len: r.range(K.drip[0], K.drip[1]) * Math.min(1.4, d.size), t: 0 });
    }
  }

  /** Капля под раненым c: рядом с местом, где ранили, — каждая, дальше всё реже и сходит на нет. */
  private leak(d: Decal, c: Character): void {
    const K = GORE.leak;
    const r = this.rng;
    // Новая рана (или падение) — след начинается заново.
    const mark = c.downed ? (c.fall?.at ?? 0) : c.lastHurt;
    let t = this.leaks.get(c);
    if (!t || t.mark !== mark) this.leaks.set(c, (t = { mark, x: c.x, y: c.y, path: 0, n: 0 }));
    t.path += Math.hypot(c.x - t.x, c.y - t.y);
    t.x = c.x;
    t.y = c.y;
    if ((c.downed && t.n >= K.lying) || r.next() * K.reach < t.path) return;
    t.n++;
    const born = Math.min(this.now, d.until - COMBAT.decals.bloodTime);
    const z = r.range(K.size[0], K.size[1]);
    this.stain(d.x, d.y, z * 1.25, z, d.ang, born, K.life);
    if (r.chance(K.second)) this.stain(d.x + r.range(-4, 4), d.y + r.range(-2.5, 2.5), z * 0.7, z * 0.6, d.ang, born, K.life);
  }

  /** Пятно: (x, y) — px мира, rx и ry — точки. */
  private stain(x: number, y: number, rx: number, ry: number, ang: number, born = this.now, life: number = GORE.life): void {
    const st: Stain = { x: x / C, y: y / C, rx, ry, ang, seed: this.rng.int(1, 1e6), born, life: life * this.rng.range(0.8, 1.2) };
    const m = Math.max(rx, ry) * 1.3 + 1;
    for (let cy = Math.floor((st.y - m) / N); cy <= Math.floor((st.y + m) / N); cy++) {
      for (let cx = Math.floor((st.x - m) / N); cx <= Math.floor((st.x + m) / N); cx++) {
        const key = cy * 4096 + cx;
        let c = this.chunks.get(key);
        if (!c) this.chunks.set(key, (c = { cx, cy, stains: [], cv: null, built: -1e9, shown: -1e9 }));
        if (c.stains.length >= GORE.max) c.stains.shift();
        c.stains.push(st);
        if (c.cv) paint(c.cv.getContext('2d')!, st, cx * N, cy * N, this.levelOf(this.now - born), 0);
      }
    }
  }

  private levelOf(age: number): number {
    return Math.max(0, Math.min(L - 1, Math.floor((age / GORE.dry) * (L - 1))));
  }

  /** Из лежащего течёт: лужа под раной; утащили дальше gap px — натекает новая. */
  private bleed(fall: Fall, x: number, y: number, alive: boolean, map: GameMap | null): void {
    const P = GORE.pool;
    const age = this.now - fall.at;
    if (age < P.delay * (fall.zone === 'blast' ? 2 : 1) || !this.near(x, y)) return;
    let p = this.poolOf.get(fall);
    if (p && Math.hypot(p.x - x, p.y - y) < P.gap + Math.abs(p.x - x) * 0.5) {
      p.until = Math.max(p.until, this.now + P.life);
      return;
    }
    const nth = p ? p.nth + 1 : 0;
    if (nth > P.again) return;
    const at = dollSpot(fall, x, y, this.now, map);
    const head = fall.zone === 'head';
    const k = P.zone[fall.zone] * fall.size * 0.6 ** nth;
    const leg = fall.zone === 'leg' ? -at.side * 6 : 0;
    const r = this.rng;
    const fresh = !p;
    // Бой давно прошёл — лужа уже натекла.
    p = { fall, x: x + (head ? at.headX : at.x + leg), y: y + (head ? at.headY : at.y) + 2.5, rx: r.range(P.rx[0], P.rx[1]) * k, seed: r.int(1, 1e6), born: fresh ? Math.max(fall.at + P.delay, this.now - 60) : this.now, until: this.now + P.life, step: -1, level: -1, nth, cv: null, ox: 0, oy: 0 };
    this.poolOf.set(fall, p);
    this.pools.push(p);
    if (this.pools.length > P.max) this.pools.shift();
    const S = GORE.spurt;
    if (fresh && !fall.faint && fall.zone !== 'arm' && age < 1 && r.chance(S.chance * (alive ? 0.5 : 1))) this.spurts.push({ pool: p, wx: x, wy: y, left: r.int(S.n[0], S.n[1]), next: this.now });
  }

  /** Рана убитого ещё толчками бьёт кровью. */
  private pulse(now: number, map: GameMap | null): void {
    const S = GORE.spurt;
    const r = this.rng;
    for (let i = this.spurts.length - 1; i >= 0; i--) {
      const q = this.spurts[i];
      if (now < q.next) continue;
      q.next = now + r.range(S.every[0], S.every[1]);
      const at = dollSpot(q.pool.fall, q.wx, q.wy, now, map);
      const head = q.pool.fall.zone === 'head';
      const x = q.wx + (head ? at.headX : at.x);
      const y = q.wy + (head ? at.headY : at.y);
      this.spray(x, y + 2, 3, r.range(0, Math.PI * 2), r.int(S.drops[0], S.drops[1]), 0.5, S.speed, S.up);
      if (--q.left <= 0) this.spurts.splice(i, 1);
    }
  }

  /** Волокут раненого: полоса крови за ним — короткая, к GORE.drag.reach px сходит на нет (отпустили и взяли — та же). */
  private smear(c: Character, fall: Fall): void {
    const D = GORE.drag;
    const r = this.rng;
    const t = this.dragged.get(fall);
    if (!t) {
      this.dragged.set(fall, { mark: fall.at, x: c.x, y: c.y, path: 0, n: 0 });
      return;
    }
    const d = Math.hypot(c.x - t.x, c.y - t.y);
    if (d < D.step) return;
    t.path += d;
    const k = 1 - t.path / D.reach;
    // Скачок (отпускали и взяли в другом месте) — без пятна посреди улицы.
    if (k > 0 && d < D.step * 3 && !r.chance((1 - k) * D.ragged)) {
      this.stain((c.x + t.x) / 2 + r.range(-1.2, 1.2), (c.y + t.y) / 2 + 4 + r.range(-1, 1), D.rx * r.range(0.7, 1.2) * (0.5 + 0.5 * k), D.ry * r.range(0.6, 1.2) * (0.4 + 0.6 * k), Math.atan2(c.y - t.y, c.x - t.x), this.now, D.life);
      t.n++;
    }
    t.x = c.x;
    t.y = c.y;
  }

  /** Пятна, лужи и потёки — на земле, под телами. */
  drawGround(ctx: CanvasRenderingContext2D, v: View): void {
    const s = v.scale;
    const now = this.now;
    const R = this.seenAt;
    R.x0 = v.left - 160;
    R.y0 = v.top - 160;
    R.x1 = v.left + v.width / s + 160;
    R.y1 = v.top + v.height / s + 160;
    const smooth = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = GORE.alpha;
    const size = GORE.chunk;
    const x1 = Math.floor((v.left + v.width / s) / size);
    const y1 = Math.floor((v.top + v.height / s) / size);
    let old: Chunk | null = null;
    for (let cy = Math.floor(v.top / size); cy <= y1; cy++) {
      for (let cx = Math.floor(v.left / size); cx <= x1; cx++) {
        const c = this.chunks.get(cy * 4096 + cx);
        if (!c || !c.stains.length) continue;
        c.shown = now;
        if (!c.cv) this.build(c);
        else if (now - c.built > GORE.refresh && (!old || c.built < old.built)) old = c;
        const px = Math.round((cx * size - v.left) * s);
        const py = Math.round((cy * size - v.top) * s);
        ctx.drawImage(c.cv!, px, py, Math.round(((cx + 1) * size - v.left) * s) - px, Math.round(((cy + 1) * size - v.top) * s) - py);
      }
    }
    // Стареет по куску в кадр; давно не показанные холсты отпускаются.
    if (old) {
      this.build(old);
      for (const [k, c] of this.chunks) {
        if (c.cv && now - c.shown > GORE.keep) c.cv = null;
        if (!c.cv && now - c.shown > GORE.life * 2 && !c.stains.some((q) => now - q.born < q.life)) this.chunks.delete(k);
      }
    }
    for (const p of this.pools) {
      const x = (p.x - v.left) * s;
      const y = (p.y - v.top) * s;
      const m = 30 * s;
      if (x < -m || y < -m || x > v.width + m || y > v.height + m) continue;
      this.drawPool(ctx, p, x, y, s);
    }
    if (this.drips.length) {
      ctx.fillStyle = SHADES[0][1];
      for (const q of this.drips) ctx.fillRect((q.x - v.left) * s, (q.y - v.top) * s, Math.max(1, C * s), Math.min(q.len, q.t * GORE.splat.speed) * s);
    }
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = smooth;
  }

  /** Нарисовать кусок заново: рассыпавшиеся пятна уходят, остальные темнеют. */
  private build(c: Chunk): void {
    c.built = this.now;
    if (!c.cv) {
      c.cv = document.createElement('canvas');
      c.cv.width = c.cv.height = N;
    }
    const g = c.cv.getContext('2d')!;
    g.clearRect(0, 0, N, N);
    let w = 0;
    for (const st of c.stains) {
      const age = this.now - st.born;
      if (age >= st.life) continue;
      c.stains[w++] = st;
      paint(g, st, c.cx * N, c.cy * N, this.levelOf(age), Math.max(0, (age / st.life - 1 + GORE.fade) / GORE.fade));
    }
    c.stains.length = w;
  }

  private drawPool(ctx: CanvasRenderingContext2D, p: Pool, x: number, y: number, s: number): void {
    const P = GORE.pool;
    const age = this.now - p.born;
    const step = Math.min(P.steps, Math.floor((1 - Math.exp(-age / P.grow)) * (P.steps + 0.5)));
    const level = this.levelOf(age * 0.8);
    const left = (p.until - this.now) / (P.life * GORE.fade);
    const gone = left < 1 ? Math.floor((1 - left) * 8) / 8 : 0;
    const mark = level * 100 + Math.round(gone * 8) + (age < P.shine ? 50 : 0);
    if (!p.cv || p.step !== step || p.level !== mark) {
      p.step = step;
      p.level = mark;
      const w = Math.ceil(p.rx * 1.35) + 2;
      const h = Math.ceil(p.rx * P.ry * 1.35) + 2;
      if (!p.cv) {
        p.cv = document.createElement('canvas');
        p.cv.width = w * 2;
        p.cv.height = h * 2;
      }
      const g = p.cv.getContext('2d')!;
      g.clearRect(0, 0, w * 2, h * 2);
      paint(g, { x: w, y: h, rx: p.rx, ry: p.rx * P.ry, ang: ((p.seed % 100) / 100 - 0.5) * 0.4, seed: p.seed, born: 0, life: 0 }, 0, 0, level, gone, P.start + (1 - P.start) * (step / P.steps), age < P.shine);
      p.ox = w;
      p.oy = h;
    }
    const k = C * s;
    ctx.drawImage(p.cv, Math.round(x - p.ox * k), Math.round(y - p.oy * k), p.cv.width * k, p.cv.height * k);
  }

  /** Капли в полёте — поверх людей, до света суток. */
  drawDrops(ctx: CanvasRenderingContext2D, v: View): void {
    const s = v.scale;
    const D = GORE.drop;
    for (let pass = 0; pass < 2; pass++) {
      ctx.fillStyle = pass ? D.color : D.dark;
      for (const d of this.drops) {
        if (d.dark !== !pass) continue;
        const x = (d.x - v.left) * s;
        const y = (d.y - d.z - v.top) * s;
        if (x < 0 || y < 0 || x > v.width || y > v.height) continue;
        const z = Math.max(1, d.size * C * s);
        ctx.fillRect(x - z / 2, y - z / 2, z, z);
      }
    }
  }
}
