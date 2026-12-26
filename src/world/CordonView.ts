import type { View } from '../core/Camera';
import type { Vec2 } from '../core/math';
import type { Character } from '../entities/Character';
import type { CordonCrew, Cart, Hand } from '../systems/CordonCrew';
import type { Piece, Span } from '../systems/cordonKit';
import { CORDON, CORDON_LOOK } from '../config/cordon';
import { PIXEL } from '../config/pixelPawns';
import { hash01 } from '../core/rng';
import { lerp } from '../core/math';
import { blit } from './streetSprites';
import { carriedSprite, cartSprite, propSprite, type PropSprite } from './cordonSprites';

/** Кто стоит над землёй вместе с пешками (EntityRenderer.props): рисуется по глубине — кто ниже на экране, тот ближе. */
export interface StandingProps {
  readonly list: readonly { x: number; y: number }[];
  draw(ctx: CanvasRenderingContext2D, v: View, k: number): void;
}

/** Источник света этого кадра (Lighting.props): прожектор, мигалки козел. */
export interface PropLight {
  x: number;
  y: number;
  r: number;
  color: readonly [number, number, number];
  power: number;
}

/** Стоячий предмет кадра: место и глубина. */
export interface Shown {
  x: number;
  y: number;
  draw(ctx: CanvasRenderingContext2D, v: View): void;
}

const L = CORDON_LOOK;

/** Провис ленты на месте t (0..1) и как её сейчас качает ветер. */
function hang(len: number, t: number, now: number, seed: number): { down: number; side: number } {
  const T = L.tape;
  const k = Math.sin(Math.PI * t);
  const w = Math.sin(now * T.rate + seed * 6.3 + t * 2.4);
  return { down: k * (Math.min(len * T.sag, T.sagMax) + w * T.wave * 0.6), side: k * w * T.wave * 1.4 };
}

/**
 * Оцепление на улице (systems/CordonCrew.ts; рисунки — cordonSprites.ts): предметы и ленты стоят вперемешку с людьми по глубине, лента
 * провисает и колышется, пока её тянут — идёт к руке; груз в руках и тележка — вместе с тем, кто несёт. Тени и порванная лента — на земле.
 */
export class CordonView implements StandingProps {
  readonly list: Shown[] = [];
  /** Свет предметов на этот кадр. */
  readonly lights: PropLight[] = [];
  private now = 0;
  private crew: CordonCrew | null = null;
  private alpha = 1;

  /** Собрать то, что на экране: dark — насколько темно (0..1). */
  collect(v: View, crew: CordonCrew, alpha: number, now: number, dark: number): void {
    const { list, lights } = this;
    list.length = 0;
    lights.length = 0;
    this.now = now;
    this.crew = crew;
    this.alpha = alpha;
    const M = 48;
    const x1 = v.left + v.width / v.scale + M;
    const y1 = v.top + v.height / v.scale + M;
    const seen = (x: number, y: number, r = 0): boolean => x + r > v.left - M && y + r > v.top - M && x - r < x1 && y - r < y1;
    for (const q of crew.carts) {
      const p = this.cartAt(q);
      if (seen(p.x, p.y)) list.push({ x: p.x, y: p.y, draw: (ctx, w) => this.cart(ctx, w, q, p) });
    }
    for (const k of crew.kits) {
      if (!seen(k.x, k.y, k.r + 130)) continue;
      for (const p of k.pieces) {
        if (p.kind === 'tie' || (p.state !== 'up' && p.state !== 'down')) continue;
        if (seen(p.x, p.y, p.kind === 'lamp' ? L.light.r : 0)) {
          const glow = p.state === 'up' && dark > 0.15;
          if (glow && p.kind === 'lamp') lights.push({ x: p.x, y: p.y - 26, r: L.light.r, color: L.light.color, power: L.light.power * Math.min(1, dark * 1.6) });
          else if (glow && p.kind === 'trestle' && this.blink(p)) lights.push({ x: p.x, y: p.y - 12, r: L.light.blinkR, color: L.light.blinkColor, power: L.light.blinkPower * dark });
          list.push({ x: p.x, y: p.y, draw: (ctx, w) => this.piece(ctx, w, p, dark) });
        }
      }
      for (const s of k.spans) if (s.state === 'up' || s.state === 'run' || s.state === 'roll') this.tape(s, seen);
      for (const c of k.crew) {
        const h = crew.handOf(c);
        if (h?.hold?.n && seen(c.x, c.y)) this.load(c, h);
      }
    }
    list.sort((a, b) => a.y - b.y);
  }

  draw(ctx: CanvasRenderingContext2D, v: View, k: number): void {
    this.list[k].draw(ctx, v);
  }

  /** Где человек на этом кадре. */
  private body(c: Character): Vec2 {
    return { x: lerp(c.prevX, c.x, this.alpha), y: lerp(c.prevY, c.y, this.alpha) };
  }

  private cartAt(q: Cart): Vec2 {
    if (!q.by || q.state !== 'push') return q;
    const p = this.body(q.by);
    return { x: p.x + Math.cos(q.ang) * CORDON.cart.ahead, y: p.y + PIXEL.footY - 4 + Math.sin(q.ang) * CORDON.cart.ahead };
  }

  private put(ctx: CanvasRenderingContext2D, v: View, S: PropSprite, x: number, y: number, flip = false, grow = 1): void {
    const s = v.scale;
    const w = S.img.width * s;
    const h = S.img.height * s;
    const X = (x - v.left) * s;
    const Y = (y - v.top) * s;
    if (!flip && grow === 1) return blit(ctx, S.img, X - S.cx * s, Y - S.cy * s, s);
    const smooth = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;
    ctx.save();
    ctx.translate(Math.round(X), Math.round(Y));
    ctx.scale(flip ? -1 : 1, grow);
    ctx.drawImage(S.img, Math.round(-S.cx * s), Math.round(-S.cy * s), Math.round(w), Math.round(h));
    ctx.restore();
    ctx.imageSmoothingEnabled = smooth;
  }

  private blink(p: Piece): boolean {
    const G = L.light;
    return ((this.now + hash01(p.id, 7) * G.period) % G.period) / G.period < G.on;
  }

  /** Предмет: раскладывается, когда поставили; упал — лежит. */
  private piece(ctx: CanvasRenderingContext2D, v: View, p: Piece, dark: number): void {
    const age = this.now - p.at;
    const down = p.state === 'down';
    const lit = p.kind === 'lamp' && !down && dark > 0.15 && age > 0.5;
    const S = propSprite(p.kind, p.turn, down, lit);
    const u = Math.min(1, Math.max(0, age / CORDON.time.unfold));
    // Раскрылся чуть с перелётом и сел.
    const grow = down || u >= 1 ? 1 : 0.35 + 0.65 * u + Math.sin(u * Math.PI) * 0.16;
    this.put(ctx, v, S, p.x, p.y, down && Math.cos(p.fell) < 0, grow);
    if (down) return;
    const s = v.scale;
    if (p.kind === 'trestle' && dark > 0.15 && u >= 1) {
      // Мигалка на козлах.
      ctx.fillStyle = this.blink(p) ? L.light.bulb : L.light.bulbOff;
      ctx.fillRect(Math.round((p.x - 1.5 - v.left) * s), Math.round((p.y - (p.turn ? 18 : 18) - v.top) * s), Math.round(3 * s), Math.round(3 * s));
    }
  }

  private cart(ctx: CanvasRenderingContext2D, v: View, q: Cart, p: Vec2): void {
    const side = Math.abs(Math.cos(q.ang)) >= Math.abs(Math.sin(q.ang));
    this.put(ctx, v, cartSprite(side, q.load), p.x, p.y, side && Math.cos(q.ang) < 0);
  }

  /** Козлы на плече, ширма под мышкой: чуть впереди пешки, спиной к нам — за ней не видно. */
  private load(c: Character, h: Hand): void {
    const p = this.body(c);
    const side = Math.abs(Math.cos(c.facing)) >= Math.abs(Math.sin(c.facing));
    const S = carriedSprite(h.hold!.kind, side, h.hold!.n);
    const step = c.moveSpeed > 8 ? Math.abs(Math.sin(this.now * 9 + c.id)) * 1.1 : 0;
    const up = side ? 9 : 7;
    const dx = side ? 0 : 7;
    this.list.push({ x: p.x, y: p.y + 0.4, draw: (ctx, v) => this.put(ctx, v, S, p.x + dx, p.y - up + S.cy / 2 + 2 - step, side && Math.cos(c.facing) < 0) });
  }

  /** Концы ленты: опора — на высоте крючка, рука — у пояса; ground — где она над землёй. */
  private ends(s: Span): { a: Vec2; b: Vec2 } {
    if (s.state === 'up' || !s.by || !s.from) return { a: s.a, b: s.b };
    const p = this.body(s.by);
    return { a: s.from, b: { x: p.x + Math.cos(s.by.facing) * -3, y: p.y + PIXEL.footY - 2 } };
  }

  /** Лента кусками по глубине: идёт вдоль улицы — ближняя часть закрывает людей за собой, дальняя — нет. */
  private tape(s: Span, seen: (x: number, y: number, r?: number) => boolean): void {
    const { a, b } = this.ends(s);
    const n = Math.max(1, Math.ceil(Math.abs(b.y - a.y) / L.tape.slice));
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 2) return;
    const seed = hash01(s.a.id, s.b.id);
    const now = this.now;
    for (let k = 0; k < n; k++) {
      const t0 = k / n;
      const t1 = (k + 1) / n;
      const x = a.x + ((b.x - a.x) * (t0 + t1)) / 2;
      const y = a.y + ((b.y - a.y) * (t0 + t1)) / 2;
      if (seen(x, y, len / n)) this.list.push({ x, y, draw: (ctx, v) => this.strip(ctx, v, a, b, len, t0, t1, seed, now) });
    }
  }

  /** Полосатая лента от t0 до t1: по полоске за раз, полоска — прямоугольник в px мира. */
  private strip(ctx: CanvasRenderingContext2D, v: View, a: Vec2, b: Vec2, len: number, t0: number, t1: number, seed: number, now: number): void {
    const T = L.tape;
    const s = v.scale;
    const flat = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
    const n0 = Math.round((len * t0) / T.stripe);
    const n1 = Math.round((len * t1) / T.stripe);
    const at = (d: number): Vec2 => {
      const t = Math.min(1, d / len);
      const q = hang(len, t, now, seed);
      return { x: a.x + (b.x - a.x) * t + (flat ? 0 : q.side), y: a.y + (b.y - a.y) * t - T.h + q.down };
    };
    const px = Math.max(1, Math.round(s));
    for (let k = n0; k < n1; k++) {
      const p = at(k * T.stripe);
      const q = at((k + 1) * T.stripe);
      const x = Math.round((Math.min(p.x, q.x) - v.left) * s);
      const y = Math.round((Math.min(p.y, q.y) - v.top) * s);
      const w = flat ? Math.max(px, Math.ceil(Math.abs(q.x - p.x) * s) + 1) : 3 * px;
      const h = flat ? 3 * px : Math.max(px, Math.ceil(Math.abs(q.y - p.y) * s) + 1);
      const on = k % 2 === 0;
      ctx.fillStyle = on ? T.yellow : T.black;
      ctx.fillRect(x, y, w, h);
      // Нижняя (дальняя от света) кромка темнее — лента не сливается с мостовой.
      ctx.fillStyle = on ? T.yellowDark : T.edge;
      if (flat) ctx.fillRect(x, y + h - px, w, px);
      else ctx.fillRect(x + w - px, y, px, h);
    }
  }

  /** На земле, под людьми: тени лент и порванные концы. */
  drawGround(ctx: CanvasRenderingContext2D, v: View): void {
    const crew = this.crew;
    if (!crew) return;
    const T = L.tape;
    const s = v.scale;
    const vis = (x: number, y: number): boolean => x > v.left - 200 && y > v.top - 200 && x < v.left + v.width / s + 200 && y < v.top + v.height / s + 200;
    for (const k of crew.kits) {
      if (!vis(k.x, k.y)) continue;
      for (const q of k.spans) {
        if (q.state === 'torn') {
          this.scrap(ctx, v, q.a, q.b, q);
          this.scrap(ctx, v, q.b, q.a, q);
          continue;
        }
        if (q.state !== 'up' && q.state !== 'run' && q.state !== 'roll') continue;
        const { a, b } = this.ends(q);
        ctx.strokeStyle = T.shadow;
        ctx.lineWidth = 1.6 * s;
        ctx.beginPath();
        ctx.moveTo((a.x + 1 - v.left) * s, (a.y + 1 - v.top) * s);
        ctx.lineTo((b.x + 1 - v.left) * s, (b.y + 1 - v.top) * s);
        ctx.stroke();
      }
    }
  }

  /** Конец порванной ленты: свисает с опоры и лежит змейкой. */
  private scrap(ctx: CanvasRenderingContext2D, v: View, a: Vec2, b: Vec2, s: Span): void {
    const T = L.tape;
    const z = v.scale;
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const ux = (b.x - a.x) / d;
    const uy = (b.y - a.y) / d;
    const px = Math.max(1, Math.round(z));
    const n = Math.min(12, Math.floor(d / 6));
    const seed = hash01(s.a.id, Math.round(a.x)) * 6;
    for (let k = 0; k < n; k++) {
      const hang = k < 4;
      const l = hang ? k * 0.8 : 3 + (k - 4) * 2.6;
      const x = a.x + ux * l + (hang ? 0 : -uy * Math.sin(k * 1.3 + seed) * 2.4);
      const y = a.y + uy * l + (hang ? -T.h + k * 3 : ux * Math.sin(k * 1.3 + seed) * 2.4);
      const X = Math.round((x - v.left) * z);
      const Y = Math.round((y - v.top) * z);
      ctx.fillStyle = k % 2 ? T.black : T.yellow;
      ctx.fillRect(X, Y, 3 * px, 3 * px);
      ctx.fillStyle = k % 2 ? T.edge : T.yellowDark;
      ctx.fillRect(X, Y + 2 * px, 3 * px, px);
    }
  }
}
