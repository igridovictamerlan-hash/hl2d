/** Описание — docs/street-scenes.md («Живность»). */
import type { Vec2 } from '../core/math';
import type { View } from '../core/Camera';
import type { GameMap } from './GameMap';
import type { Character } from '../entities/Character';
import type { EntityManager } from '../entities/EntityManager';
import type { StreetScenes, Eye } from '../systems/StreetScenes';
import type { Shown } from './CordonView';
import { CRITTERS, type CritterKind } from '../config/critters';
import { FACTIONS } from '../config/factions';
import { Rng } from '../core/rng';
import { openAir, standable } from '../systems/streetSpots';
import { lineOfSight } from './visibility';
import { blit } from './streetSprites';
import { critterSprite, type Pose } from './critterSprites';

type Act = 'idle' | 'sit' | 'lie' | 'go' | 'run' | 'fly' | 'land';

export interface Critter extends Vec2 {
  kind: CritterKind;
  /** Высота над мостовой (голубь в полёте, газета на подскоке). */
  z: number;
  left: boolean;
  act: Act;
  until: number;
  tx: number;
  ty: number;
  speed: number;
  look: number;
  /** Стая голубей. */
  flock: number;
  /** Пройдено px — кадры лап. */
  step: number;
  /** Видно ли игроку и насколько проявился, 0..1. */
  seen: boolean;
  alpha: number;
  /** Пёс увязался за прохожим. */
  after: Character | null;
  shown: Shown;
}

/** Что вокруг: карта, люди, час, погода. */
export interface CritterWorld {
  map: GameMap;
  entities: EntityManager;
  player: Character;
  scenes: StreetScenes;
  shots: readonly { x: number; y: number; t: number; noise: number }[];
  hour: number;
  now: number;
}

const C = CRITTERS;
const near: Character[] = [];
const inHours = (h: number, [a, b]: readonly [number, number]): boolean => (a <= b ? h >= a && h < b : h >= a || h < b);

/** Голуби, коты, псы, крысы и газеты вокруг кадра: живут сами по себе, людей не трогают. Случайность своя, не игровая. */
export class Critters {
  enabled = true;
  readonly list: Critter[] = [];
  private readonly rng: Rng;
  private flocks = 0;
  private checkLeft = 0;
  private lastShot = 0;
  private was: Vec2 = { x: NaN, y: NaN };

  constructor(seed = 0xca75) {
    this.rng = new Rng(seed);
  }

  clear(): void {
    this.list.length = 0;
    this.was = { x: NaN, y: NaN };
  }

  update(dt: number, eye: Eye, w: CritterWorld): void {
    const { list } = this;
    if (!this.enabled || w.map.levelAt(w.player.x, w.player.y) !== 'city') {
      if (list.length) list.length = 0;
      return;
    }
    const jump = !(Math.hypot(eye.x - this.was.x, eye.y - this.was.y) < 300);
    if (jump) list.length = 0;
    this.was.x = eye.x;
    this.was.y = eye.y;
    if ((this.checkLeft -= dt) <= 0) {
      this.checkLeft = C.every;
      this.check(eye, w, jump);
    }
    for (let i = list.length - 1; i >= 0; i--) {
      const c = list[i];
      this.move(c, dt, w);
      c.alpha += ((c.seen ? 1 : 0) - c.alpha) * Math.min(1, dt * 7);
      const off = Math.max(Math.abs(c.x - eye.x) - eye.hw, Math.abs(c.y - c.z - eye.y) - eye.hh);
      if (off > C.drop || (c.act === 'fly' && off > 30) || (c.kind === 'rat' && c.act === 'run' && w.now > c.until && c.alpha < 0.05)) list.splice(i, 1);
    }
  }

  // ───────────────────────────── кто и где ─────────────────────────────

  private check(eye: Eye, w: CritterWorld, jump: boolean): void {
    const { list, rng } = this;
    const wet = w.scenes.rain > C.rain;
    // Выстрел рядом — врассыпную.
    const last = w.shots.length ? w.shots[w.shots.length - 1] : null;
    if (last && last.t > this.lastShot) {
      this.lastShot = last.t;
      if (last.noise > 200) for (const c of list) if (Math.hypot(c.x - last.x, c.y - last.y) < C.shot) this.scare(c, last, w);
    }
    for (const c of list) this.notice(c, w);
    const count = (k: CritterKind): number => list.reduce((n, c) => n + (c.kind === k ? 1 : 0), 0);
    if (!wet && inHours(w.hour, C.pigeon.hours)) {
      const flocks = new Set<number>();
      for (const c of list) if (c.kind === 'pigeon' && c.act !== 'fly') flocks.add(c.flock);
      if (flocks.size < C.pigeon.flocks && (jump || rng.chance(0.1))) this.flock(eye, w, jump);
    }
    if (!wet && count('cat') < C.cat.many && (jump || rng.chance(0.08))) this.spawn('cat', eye, w, jump, true);
    if (count('dog') < C.dog.many && (jump ? rng.chance(0.7) : rng.chance(0.03))) this.spawn('dog', eye, w, jump, false);
    if (inHours(w.hour, C.rat.hours) && count('rat') < C.rat.many && (jump || rng.chance(0.1))) this.spawn('rat', eye, w, jump, true);
    if (!wet && count('paper') < C.paper.many && (jump || rng.chance(0.08))) this.spawn('paper', eye, w, jump, false);
  }

  /** Место за краем кадра (inside — и в кадре): под небом, wall — у стены. */
  private place(eye: Eye, map: GameMap, inside: boolean, wall: boolean): Vec2 | null {
    const { rng } = this;
    const ts = map.tileSize;
    for (let k = 0; k < 14; k++) {
      const x = eye.x + rng.range(-1, 1) * (eye.hw + C.beyond);
      const y = eye.y + rng.range(-1, 1) * (eye.hh + C.beyond);
      if (!inside && Math.abs(x - eye.x) < eye.hw + 14 && Math.abs(y - eye.y) < eye.hh + 14) continue;
      if (!standable(map, x, y)) continue;
      if (wall && openAir(map, x - ts * 1.3, y) && openAir(map, x + ts * 1.3, y) && openAir(map, x, y - ts * 1.6)) continue;
      return { x, y };
    }
    return null;
  }

  private add(kind: CritterKind, at: Vec2, look: number): Critter {
    const c: Critter = {
      kind, x: at.x, y: at.y, z: 0, left: this.rng.chance(0.5), act: 'idle', until: 0, tx: at.x, ty: at.y, speed: 0, look, flock: 0, step: 0, seen: false, alpha: 0, after: null,
      shown: { x: at.x, y: at.y, draw: () => undefined },
    };
    c.shown.draw = (ctx, v) => this.paint(ctx, v, c);
    this.list.push(c);
    return c;
  }

  private spawn(kind: CritterKind, eye: Eye, w: CritterWorld, inside: boolean, wall: boolean): void {
    const at = this.place(eye, w.map, inside, wall);
    if (!at) return;
    const c = this.add(kind, at, this.rng.int(0, 7));
    this.rest(c, w.now);
    this.look(c, w);
  }

  /** Стая: сидит на мостовой или прилетает и садится на глазах. */
  private flock(eye: Eye, w: CritterWorld, inside: boolean): void {
    const P = C.pigeon;
    const { rng } = this;
    const land = !inside && rng.chance(P.land);
    // Садится — в кадр (place берёт кадр с запасом beyond), не на глазах — за край; на людей не садятся.
    const box = land ? { ...eye, hw: Math.max(60, eye.hw - 40) - C.beyond, hh: Math.max(50, eye.hh - 30) - C.beyond } : eye;
    const quiet = (p: Vec2): boolean => !w.entities.near(p.x, p.y, P.room, near).some((o) => o.alive && Math.hypot(o.x - p.x, o.y - p.y) < P.room);
    let at: Vec2 | null = null;
    for (let k = 0; k < 6 && !at; k++) {
      const p = this.place(box, w.map, land || inside, false);
      if (p && quiet(p)) at = p;
    }
    if (!at) return;
    const id = ++this.flocks;
    const n = rng.int(P.size[0], P.size[1]);
    const from = rng.chance(0.5) ? -1 : 1;
    for (let k = 0; k < n; k++) {
      const p = { x: at.x + rng.range(-P.spread, P.spread), y: at.y + rng.range(-P.spread, P.spread) * 0.6 };
      if (!standable(w.map, p.x, p.y)) continue;
      const c = this.add('pigeon', p, rng.int(0, 9));
      c.flock = id;
      if (land) {
        const far = eye.hw + 60 + rng.range(0, 60);
        [c.tx, c.ty] = [p.x, p.y];
        c.x = eye.x + from * far;
        c.y = p.y + rng.range(-30, 30);
        c.act = 'land';
        c.speed = P.fly * rng.range(0.85, 1.05);
        c.z = 90 + rng.range(0, 40);
        c.seen = true;
        c.alpha = 1;
      } else {
        this.rest(c, w.now);
        this.look(c, w);
      }
    }
  }

  // ───────────────────────────── что делает ─────────────────────────────

  /** Постоять: сколько и в какой позе. */
  private rest(c: Critter, now: number): void {
    const { rng } = this;
    c.after = null;
    c.act = 'idle';
    if (c.kind === 'pigeon') c.until = now + rng.range(0.6, 3.2);
    else if (c.kind === 'cat') {
      c.act = rng.chance(0.3) ? 'lie' : 'sit';
      c.until = now + rng.range(C.cat.sit[0], C.cat.sit[1]);
    } else if (c.kind === 'dog') {
      const lie = rng.chance(0.45);
      const T = lie ? C.dog.lie : C.dog.sit;
      c.act = lie ? 'lie' : rng.chance(0.7) ? 'sit' : 'idle';
      c.until = now + rng.range(T[0], T[1]);
    } else if (c.kind === 'rat') c.until = now + rng.range(C.rat.wait[0], C.rat.wait[1]);
    else c.until = now + rng.range(C.paper.rest[0], C.paper.rest[1]);
  }

  /** Видно ли игроку. */
  private look(c: Critter, w: CritterWorld): void {
    c.seen = c.z > 20 || lineOfSight(w.map, w.player.x, w.player.y, c.x, c.y);
  }

  /** Раз в C.every: видно ли, кто рядом, не пора ли сорваться. */
  private notice(c: Critter, w: CritterWorld): void {
    this.look(c, w);
    if (c.act === 'fly' || c.act === 'land' || c.act === 'run' || c.kind === 'paper') return;
    const { rng } = this;
    const p = w.player;
    if (c.kind === 'dog') {
      if (!rng.chance(C.dog.bark * C.every * 4)) return;
      for (const o of w.entities.near(c.x, c.y, C.dog.guard, near)) {
        if (!o.alive || !FACTIONS[o.faction].authority || o.moveSpeed < 10 || Math.hypot(o.x - c.x, o.y - c.y) > C.dog.guard) continue;
        c.left = o.x < c.x;
        c.act = 'idle';
        c.until = Math.max(c.until, w.now + 2);
        if (c.seen) w.scenes.sound('bark', c, 0.9);
        return;
      }
      return;
    }
    if (c.kind === 'cat' && c.seen && rng.chance(C.meow)) w.scenes.sound('meow', c, 0.6);
    const R = c.kind === 'pigeon' ? C.pigeon : c.kind === 'cat' ? C.cat : { scare: C.rat.scare, player: C.rat.scare };
    if (Math.hypot(p.x - c.x, p.y - c.y) < R.player && (p.moveSpeed > 8 || c.kind === 'rat')) return this.scare(c, p, w);
    for (const o of w.entities.near(c.x, c.y, R.scare, near)) {
      if (o.alive && o !== p && o.moveSpeed > (c.kind === 'rat' ? 5 : 70) && Math.hypot(o.x - c.x, o.y - c.y) < R.scare) return this.scare(c, o, w);
      if (o.alive && c.kind === 'pigeon' && o.moveSpeed > 15 && Math.hypot(o.x - c.x, o.y - c.y) < 17) return this.hop(c, o, w);
    }
  }

  /** Голубь отбегает от чужих ног. */
  private hop(c: Critter, from: Vec2, w: CritterWorld): void {
    const a = Math.atan2(c.y - from.y, c.x - from.x) + this.rng.range(-0.5, 0.5);
    this.head(c, { x: c.x + Math.cos(a) * 26, y: c.y + Math.sin(a) * 20 }, C.pigeon.walk * 3.4, w);
  }

  private scare(c: Critter, from: Vec2, w: CritterWorld): void {
    const { rng } = this;
    const a = Math.atan2(c.y - from.y, c.x - from.x) + rng.range(-0.6, 0.6);
    if (c.kind === 'paper' || c.act === 'fly') return;
    if (c.kind === 'pigeon') {
      if (c.act !== 'land') w.scenes.sound('flap', c, 0.8);
      const side = Math.cos(a) < 0 ? -1 : 1;
      for (const o of this.list) {
        if (o.flock !== c.flock || o.kind !== 'pigeon' || o.act === 'fly') continue;
        o.act = 'fly';
        o.until = w.now + rng.range(0, 0.35);
        o.speed = C.pigeon.fly * rng.range(0.85, 1.2);
        o.tx = side * rng.range(0.75, 1);
        o.ty = rng.range(-0.75, -0.1);
        o.left = side < 0;
      }
      return;
    }
    // Коту и псу — подальше, крысе — в щель у стены.
    for (let k = 0; k < 6; k++) {
      const b = a + (k ? rng.range(-1.2, 1.2) : 0);
      const d = rng.range(90, 170) / (1 + k * 0.4);
      if (this.head(c, { x: c.x + Math.cos(b) * d, y: c.y + Math.sin(b) * d }, c.kind === 'cat' ? C.cat.run : c.kind === 'dog' ? C.dog.run : C.rat.run, w)) {
        c.act = 'run';
        c.until = w.now + 1.6;
        return;
      }
    }
  }

  /** Пойти к точке, если до неё прямая дорога. */
  private head(c: Critter, to: Vec2, speed: number, w: CritterWorld): boolean {
    if (!standable(w.map, to.x, to.y) || !lineOfSight(w.map, c.x, c.y, to.x, to.y)) return false;
    c.tx = to.x;
    c.ty = to.y;
    c.speed = speed;
    c.act = 'go';
    c.left = to.x < c.x;
    return true;
  }

  /** Отдохнул — что дальше. */
  private next(c: Critter, w: CritterWorld): void {
    const { rng } = this;
    const go = (from: number, to: number, speed: number): boolean => {
      const a = rng.range(0, Math.PI * 2);
      const d = rng.range(from, to);
      return this.head(c, { x: c.x + Math.cos(a) * d, y: c.y + Math.sin(a) * d * 0.8 }, speed, w);
    };
    switch (c.kind) {
      case 'pigeon':
        if (!rng.chance(0.55) || !go(5, 20, C.pigeon.walk)) c.until = w.now + rng.range(0.6, 2.6);
        break;
      case 'cat':
        if (!go(30, 120, C.cat.walk)) c.until = w.now + 0.4;
        break;
      case 'rat':
        if (!go(24, 90, C.rat.run)) c.until = w.now + 0.2;
        break;
      case 'paper':
        // По ветру: он меняется медленно, у всех один.
        if (!this.head(c, { x: c.x + Math.sin(w.now * 0.021) * rng.range(40, 120) + 20, y: c.y + rng.range(-16, 16) }, C.paper.wind * rng.range(0.7, 1.4), w)) c.until = w.now + 1;
        break;
      default: {
        const r = rng.next();
        // К людям: где стоят компании, там и перепадёт.
        if (r < 0.45) {
          const l = w.scenes.scenes.filter((s) => s.spot && s.members.length > 1 && Math.hypot(s.x - c.x, s.y - c.y) < C.dog.scene);
          const s = l.length ? rng.pick(l) : null;
          if (s && this.head(c, { x: s.x + (s.spot!.nx || rng.range(-1, 1)) * 34 + rng.range(-10, 10), y: s.y + s.spot!.ny * 34 + rng.range(-10, 10) }, C.dog.walk, w)) return;
        } else if (r < 0.7) {
          for (const o of w.entities.near(c.x, c.y, 150, near)) {
            if (!o.alive || o.moveSpeed < 15 || FACTIONS[o.faction].authority || !lineOfSight(w.map, c.x, c.y, o.x, o.y)) continue;
            c.after = o;
            c.act = 'go';
            c.speed = C.dog.walk;
            c.until = w.now + rng.range(C.dog.follow[0], C.dog.follow[1]);
            return;
          }
        }
        if (!go(50, 170, C.dog.walk)) c.until = w.now + 0.4;
      }
    }
  }

  private move(c: Critter, dt: number, w: CritterWorld): void {
    if (c.act === 'fly') {
      if (w.now < c.until) return;
      c.x += c.tx * c.speed * dt;
      c.y += c.ty * c.speed * 0.5 * dt;
      c.z += C.pigeon.climb * dt;
      c.step += dt;
      return;
    }
    if (c.act === 'idle' || c.act === 'sit' || c.act === 'lie') {
      if (w.now >= c.until) this.next(c, w);
      return;
    }
    if (c.after) {
      const o = c.after;
      const d = Math.hypot(o.x - c.x, o.y - c.y);
      if (w.now > c.until || !o.alive || d > 220) return this.rest(c, w.now);
      if (d < 26) return;
      if (!lineOfSight(w.map, c.x, c.y, o.x, o.y)) return this.rest(c, w.now);
      [c.tx, c.ty] = [o.x, o.y];
      c.speed = d > 60 ? C.dog.run : C.dog.walk;
    }
    const dx = c.tx - c.x;
    const dy = c.ty - c.y;
    const d = Math.hypot(dx, dy);
    const s = c.speed * dt;
    if (c.act === 'land') c.z = Math.max(0, Math.min(c.z, d * 0.55));
    if (d <= s + 0.5) {
      if (c.after) return;
      c.x = c.tx;
      c.y = c.ty;
      c.z = 0;
      return this.rest(c, w.now);
    }
    const nx = c.x + (dx / d) * s;
    const ny = c.y + (dy / d) * s;
    if (c.act !== 'land' && !openAir(w.map, nx, ny)) return this.rest(c, w.now);
    c.x = nx;
    c.y = ny;
    if (Math.abs(dx) > 2) c.left = dx < 0;
    c.step += c.act === 'land' ? dt : s;
    if (c.kind === 'paper') c.z = Math.abs(Math.sin(c.step * 0.09)) * C.paper.hop;
  }

  // ───────────────────────────── рисунок ─────────────────────────────

  /** На земле — в общий список по глубине; кто летит, рисуется отдельно (drawAir). */
  collect(v: View, list: Shown[]): void {
    let n = 0;
    for (const c of this.list) {
      if (c.z > 12 || c.alpha < 0.03 || !this.inView(v, c)) continue;
      c.shown.x = c.x;
      c.shown.y = c.y;
      list.push(c.shown);
      n++;
    }
    if (n) list.sort((a, b) => a.y - b.y);
  }

  drawAir(ctx: CanvasRenderingContext2D, v: View): void {
    for (const c of this.list) if (c.z > 12 && this.inView(v, c)) this.paint(ctx, v, c);
  }

  private inView(v: View, c: Critter): boolean {
    const x = (c.x - v.left) * v.scale;
    const y = (c.y - c.z - v.top) * v.scale;
    const M = 20 * v.scale;
    return x > -M && y > -M && x < v.width + M && y < v.height + M;
  }

  private pose(c: Critter): Pose {
    if (c.act === 'sit') return 'sit';
    if (c.act === 'lie') return 'lie';
    if (c.act === 'fly' || c.act === 'land') return c.act === 'fly' && c.z <= 0 ? 'stand' : Math.floor(c.step * 11) % 2 ? 'up' : 'down';
    if (c.act === 'go' || c.act === 'run') {
      const long = c.kind === 'dog' ? 9 : c.kind === 'cat' ? 7 : c.kind === 'paper' ? 14 : 4;
      if (c.kind === 'pigeon' || c.kind === 'rat') return Math.floor(c.step / long) % 2 ? 'a' : 'stand';
      if (c.after && Math.hypot(c.after.x - c.x, c.after.y - c.y) < 26) return 'stand';
      return Math.floor(c.step / long) % 2 ? 'a' : 'b';
    }
    // Голубь клюёт: то клюнет, то поднимет голову.
    return c.kind === 'pigeon' && Math.sin(c.until * 7 + c.look * 3 + performance.now() / 170) > 0.2 ? 'peck' : 'stand';
  }

  private paint(ctx: CanvasRenderingContext2D, v: View, c: Critter): void {
    const S = critterSprite(c.kind, this.pose(c), c.look, c.left);
    const s = v.scale;
    const a = ctx.globalAlpha;
    if (c.alpha < 0.99) ctx.globalAlpha = a * c.alpha;
    // Тень — на мостовой под ним.
    if (c.z < 60) {
      ctx.fillStyle = C.shade;
      const w = S.img.width * 0.72;
      ctx.fillRect(Math.round((c.x - w / 2 - v.left) * s), Math.round((c.y - 1 - v.top) * s), Math.round(w * s), Math.round(2 * s));
    }
    blit(ctx, S.img, (c.x - S.cx - v.left) * s, (c.y - c.z - S.cy - v.top) * s, s);
    ctx.globalAlpha = a;
  }
}
