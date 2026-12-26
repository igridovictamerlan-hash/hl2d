/**
 * Заставка главного меню (docs/ui.md «Главное меню»): фоном — записанные реплеи массовых боёв (public/menu, снимает
 * sheets/replays.html) с плавной сменой, поверх — холст переднего плана: завалы, горожане и Сопротивление против ВС,
 * очереди и трассеры, искры, огонь. Город игры при этом не считается и не рисуется. Закрыто — ролики отпущены, цикл стоит.
 */
import { TITLE } from '../../config/title';
import { wholeCast, type CastMember } from './cast';
import { BARREL, drawGround } from './ground';

interface Actor extends CastMember {
  /** Выход на сцену: задержка, с. */
  delay: number;
  phase: number;
  period: number;
  /** Отдача 0..1, гаснет. */
  kick: number;
  lit: number;
}
interface Shot { who: Actor; x: number; y: number; t: number; v: number }
interface Tracer { x: number; y: number; vy: number; dir: number; end: number; big: boolean }
interface Bit { x: number; y: number; vx: number; vy: number; g: number; life: number; max: number; size: number; color: string }
interface Burst { who: Actor; left: number; at: number }

const rand = (a: number, b: number): number => a + Math.random() * (b - a);
const ease = (t: number): number => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;

/** Огонь клетками: жар поднимается, остывая и сносясь в сторону. */
const FIRE = ['#00000000', '#4a130b', '#7a1f0e', '#a93511', '#d15a16', '#ee8a22', '#ffb53c', '#ffd96e', '#fff3bd'];
class Flame {
  private readonly heat: Uint8Array;
  readonly cv = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D;
  constructor(private readonly w: number, private readonly h: number, private readonly cool: number) {
    this.heat = new Uint8Array(w * h);
    this.cv.width = w;
    this.cv.height = h;
    this.ctx = this.cv.getContext('2d')!;
  }
  step(): void {
    const { w, h, heat } = this;
    for (let x = 0; x < w; x++) heat[(h - 1) * w + x] = x > 0 && x < w - 1 && Math.random() < 0.9 ? 8 : 5;
    for (let y = 0; y < h - 1; y++) for (let x = 0; x < w; x++) {
      const from = heat[(y + 1) * w + Math.min(w - 1, Math.max(0, x + Math.floor(rand(-1, 2))))];
      const edge = Math.abs(x - (w - 1) / 2) / (w / 2);
      heat[y * w + x] = Math.max(0, from - (Math.random() < this.cool + edge * 0.35 ? 1 : 0));
    }
    this.ctx.clearRect(0, 0, w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = heat[y * w + x];
      if (!v) continue;
      this.ctx.fillStyle = FIRE[v];
      this.ctx.fillRect(x, y, 1, 1);
    }
  }
}

/** Мягкое пятно света. */
function glowSprite(r: number, color: string): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = cv.height = r * 2;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createRadialGradient(r, r, 0, r, r, r);
  g.addColorStop(0, color);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, r * 2, r * 2);
  return cv;
}

/** Вспышка у дула — клетками: ядро, язык вперёд, лучи; v — вариант. */
function flashSprite(k: number, v: number): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  const s = 9 * k;
  cv.width = s;
  cv.height = s;
  const ctx = cv.getContext('2d')!;
  const c = Math.floor(s / 2);
  const dot = (x: number, y: number, r: number, color: string): void => {
    ctx.fillStyle = color;
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (i * i + j * j <= r * r + 1) ctx.fillRect(Math.round(x + i), Math.round(y + j), 1, 1);
  };
  const ray = (ang: number, len: number, t: number, color: string): void => {
    for (let i = 0; i < len; i++) dot(c + Math.cos(ang) * i, c + Math.sin(ang) * i, Math.max(0, Math.round(t * (1 - i / len))), color);
  };
  for (const [grow, color] of [[1, '#e9731f'], [0.72, '#ffb238'], [0.42, '#fff1b0']] as const) {
    ray(0, 4.2 * k * grow, 0.75 * k * grow, color);
    ray(1.15 + v * 0.2, 2.5 * k * grow, 0.35 * k * grow, color);
    ray(-1.05 - v * 0.17, 2.6 * k * grow, 0.35 * k * grow, color);
    ray(Math.PI - 0.5 + v * 0.4, 1.3 * k * grow, 0.3 * k * grow, color);
    dot(c, c, Math.round(0.85 * k * grow), color);
  }
  return cv;
}

export class TitleScene {
  readonly el: HTMLElement;
  private readonly film: HTMLVideoElement[];
  /** Кадры считает сама игра (лаунчер снял ограничитель браузера, html.paced): свой requestAnimationFrame звали бы без остановки. */
  private readonly paced = document.documentElement.classList.contains('paced');
  /**
   * Где ролики видно. Обычно это сами видео; когда кадры считает игра (paced) — холсты, куда кадр ролика перерисовывает
   * tick: видео на странице само просит у браузера кадры, без ограничителя — без остановки (лишнее ядро и видеокарта).
   */
  private readonly screens: (HTMLVideoElement | HTMLCanvasElement)[];
  private readonly cv: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private actors: Actor[] = [];
  private ground: HTMLCanvasElement | null = null;
  /** Кадр в точках и точка в пикселях холста. */
  private w = 0;
  private h = 0;
  private s = 1;
  private live = false;
  private raf = 0;
  private last = 0;
  private born = 0;
  private front = 0;
  private clip = 0;
  private shownAt = 0;
  private fading = false;
  private look = { x: 0, y: 0, tx: 0, ty: 0 };
  private burst: Burst | null = null;
  private nextBurst = 1.2;
  private turn = 0;
  private readonly shots: Shot[] = [];
  private readonly tracers: Tracer[] = [];
  private readonly bits: Bit[] = [];
  private readonly fire = new Flame(BARREL.w + 2, 34, 0.24);
  private readonly wick = new Flame(9, 17, 0.42);
  private fireAt = 0;
  private flicker = 0;
  private readonly flashes = new Map<number, HTMLCanvasElement[]>();
  private readonly glow = glowSprite(64, 'rgba(255, 190, 96, 0.55)');
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)');

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'tt-scene';
    this.el.setAttribute('aria-hidden', 'true');
    this.el.innerHTML = '<div class="tt-film"></div><div class="tt-shade"></div><canvas class="tt-cast"></canvas>';
    this.film = [0, 1].map(() => Object.assign(document.createElement('video'), { muted: true, playsInline: true }));
    this.screens = this.paced ? this.film.map(() => document.createElement('canvas')) : this.film;
    this.el.querySelector('.tt-film')!.append(...this.screens);
    this.cv = this.el.querySelector<HTMLCanvasElement>('.tt-cast')!;
    this.ctx = this.cv.getContext('2d')!;
    window.addEventListener('resize', () => this.live && this.fit());
    window.addEventListener('pointermove', (e) => {
      this.look.tx = (e.clientX / window.innerWidth) * 2 - 1;
      this.look.ty = (e.clientY / window.innerHeight) * 2 - 1;
    }, { passive: true });
  }

  open(): void {
    if (this.live) return;
    this.live = true;
    if (!this.actors.length) {
      this.actors = wholeCast().map((m) => ({ ...m, delay: 0.12 + (6 - m.def.k) * 0.07 + Math.random() * 0.12, phase: Math.random() * 7, period: rand(...TITLE.breathe.period), kick: 0, lit: 0 }));
    }
    this.fit();
    this.born = this.last = performance.now() / 1000;
    this.nextBurst = this.born + 1.5;
    this.clip = Math.floor(Math.random() * TITLE.clips.length);
    this.front = 0;
    this.fading = false;
    this.load(0, this.clip);
    this.show();
    if (this.calm.matches) this.paint(this.born + 9);
    else this.next();
  }

  private next(): void {
    if (!this.paced) this.raf = requestAnimationFrame(this.tick);
  }

  /** Кадр игры (Game.render), пока открыта заставка. */
  frame(): void {
    if (this.paced && this.live && !this.calm.matches && performance.now() - this.last * 1000 > 1000 / TITLE.fps - 1) this.tick();
  }

  close(): void {
    if (!this.live) return;
    this.live = false;
    cancelAnimationFrame(this.raf);
    // Отпустить ролики: декодер и память видеокарты нужны игре.
    for (const v of this.film) {
      v.pause();
      v.removeAttribute('src');
      v.load();
    }
    for (const s of this.screens) {
      s.classList.remove('on');
      if (s instanceof HTMLCanvasElement) s.width = s.height = 1;
    }
    this.shots.length = this.tracers.length = this.bits.length = 0;
    this.burst = null;
  }

  // ——— Реплеи ———

  private load(n: number, clip: number): void {
    const v = this.film[n];
    const base = `${import.meta.env.BASE_URL}menu/${TITLE.clips[clip % TITLE.clips.length]}`;
    v.src = `${base}.webm`;
    v.load();
    const s = this.screens[n];
    if (s instanceof HTMLVideoElement) s.poster = `${base}.jpg`;
    else {
      const still = new Image();
      // Ролик уже пошёл — кадр-заставка не нужен.
      still.onload = () => v.src.includes(base.slice(base.lastIndexOf('/'))) && !v.currentTime && this.project(n, still, still.width, still.height);
      still.src = `${base}.jpg`;
    }
  }

  /** Кадр ролика (или его заставка) — на холст n. */
  private project(n: number, from: CanvasImageSource, w: number, h: number): void {
    const s = this.screens[n] as HTMLCanvasElement;
    if (s.width !== w || s.height !== h) [s.width, s.height] = [w, h];
    s.getContext('2d', { alpha: false })!.drawImage(from, 0, 0, w, h);
  }

  private show(): void {
    const v = this.film[this.front];
    this.shownAt = performance.now() / 1000;
    this.screens[this.front].classList.add('on');
    // Не играет (старый браузер, экономия данных) — останется кадр-заставка, смена — по времени.
    if (!this.calm.matches) v.play().catch(() => undefined);
    const back = 1 - this.front;
    this.screens[back].classList.remove('on');
    window.setTimeout(() => {
      if (!this.live) return;
      this.film[back].pause();
      this.load(back, this.clip + 1);
      this.fading = false;
    }, TITLE.fade * 1000 + 100);
  }

  private roll(now: number): void {
    if (this.fading || now - this.shownAt < TITLE.fade * 2) return;
    const v = this.film[this.front];
    const left = Number.isFinite(v.duration) && !v.paused ? v.duration - v.currentTime : 11 - (now - this.shownAt);
    if (left > TITLE.fade) return;
    this.fading = true;
    this.clip++;
    this.front = 1 - this.front;
    this.show();
  }

  // ——— Передний план ———

  private fit(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    // Свёрнутое или скрытое окно — 0 × 0: точка нулевого размера уронила бы рисунок земли. Откроют — придёт resize.
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.cv.width = Math.round(w * dpr);
    this.cv.height = Math.round(h * dpr);
    const dot = Math.min(h / TITLE.rows, w / TITLE.minCols);
    // Название и кнопки (title.css) — в той же сетке.
    this.el.parentElement?.style.setProperty('--dot', `${dot.toFixed(4)}px`);
    this.s = dot * dpr;
    this.w = this.cv.width / this.s;
    this.h = this.cv.height / this.s;
    this.ground = drawGround(Math.ceil(this.w), Math.ceil(this.h));
    if (this.calm.matches && this.live) this.paint(performance.now() / 1000 + 9);
  }

  private readonly tick = (): void => {
    if (!this.live) return;
    this.next();
    const now = performance.now() / 1000;
    const dt = Math.min(0.05, now - this.last);
    this.last = now;
    const L = this.look;
    const f = 1 - Math.exp(-dt * 3.2);
    L.x += (L.tx - L.x) * f;
    L.y += (L.ty - L.y) * f;
    this.el.style.setProperty('--px', L.x.toFixed(4));
    this.el.style.setProperty('--py', L.y.toFixed(4));
    this.roll(now);
    if (this.paced) this.film.forEach((v, n) => !v.paused && v.readyState >= 2 && this.project(n, v, v.videoWidth, v.videoHeight));
    this.fight(now, dt);
    this.paint(now);
  };

  /** Место героя на кадре, точек: со сдвигом за взглядом и выходом из-за края. */
  private at(a: Actor, now: number): { x: number; y: number } {
    const k = a.def.k;
    const out = (1 - ease((now - this.born - a.delay) / 0.75)) * (70 + k * 24);
    return {
      x: (a.dir > 0 ? a.def.x : this.w - a.def.x) - a.dir * out - this.look.x * k * 1.5,
      y: this.h - a.def.y - this.look.y * k * 0.5,
    };
  }

  private fight(now: number, dt: number): void {
    const S = TITLE.shots;
    if (!this.burst && now > this.nextBurst) {
      // Стороны — по очереди.
      this.turn = 1 - this.turn;
      const dir = this.turn ? 1 : -1;
      const list = this.actors.filter((a) => a.dir === dir && a.sprite.muzzle && a.def.shoots);
      if (list.length) this.burst = { who: list[Math.floor(Math.random() * list.length)], left: Math.round(rand(...S.burst)), at: now };
      this.nextBurst = now + rand(...S.pause);
    }
    const b = this.burst;
    if (b && now >= b.at) {
      this.fireShot(b.who, now);
      b.at = now + S.every * rand(0.85, 1.3);
      if (--b.left <= 0) this.burst = null;
    }
    for (const a of this.actors) {
      a.kick = Math.max(0, a.kick - dt * 9);
      a.lit = Math.max(0, a.lit - dt * 11);
    }
    for (let i = this.shots.length - 1; i >= 0; i--) if (now - this.shots[i].t > S.flash) this.shots.splice(i, 1);
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.x += t.dir * S.speed * dt;
      t.y += t.vy * S.speed * dt;
      if ((t.end - t.x) * t.dir > 0) continue;
      this.tracers.splice(i, 1);
      for (let n = 0; n < 7; n++) this.bit(t.end, t.y, -t.dir * rand(10, 90), rand(-90, 20), 220, rand(0.15, 0.4), 1, Math.random() < 0.5 ? '#ffd27a' : '#ff9a3c');
    }
    for (let i = this.bits.length - 1; i >= 0; i--) {
      const p = this.bits[i];
      p.life -= dt;
      p.vy += p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.life <= 0 || p.y < -4) this.bits.splice(i, 1);
    }
    // Искры пожаров — снизу и от бочки.
    if (this.bits.length < TITLE.embers + 60 && Math.random() < dt * 11) {
      const near = Math.random() < 0.35;
      this.bit(near ? BARREL.x + rand(-7, 7) : rand(0, this.w), near ? this.h - BARREL.y - BARREL.h : this.h + 2, rand(-7, 9), rand(-34, -14), -3, rand(3, 7), 1, ['#ffb347', '#ff8a34', '#ffd98a'][Math.floor(rand(0, 3))]);
    }
    if (now > this.fireAt) {
      this.fireAt = now + 0.055;
      this.fire.step();
      this.wick.step();
      this.flicker = this.flicker * 0.6 + rand(0.12, 0.42) * 0.4;
    }
  }

  private bit(x: number, y: number, vx: number, vy: number, g: number, life: number, size: number, color: string): void {
    this.bits.push({ x, y, vx, vy, g, life, max: life, size, color });
  }

  private fireShot(a: Actor, now: number): void {
    const p = this.at(a, now);
    const m = a.sprite.muzzle!;
    const x = p.x + m.x;
    const y = p.y + m.y;
    a.kick = 1;
    this.shots.push({ who: a, x, y, t: now, v: Math.floor(rand(0, 3)) });
    for (const o of this.actors) {
      const q = this.at(o, now);
      const d = Math.hypot(q.x - x, q.y - 18 * o.def.k - y);
      o.lit = Math.max(o.lit, (o === a ? 0.8 : 0.75) * Math.max(0, 1 - d / TITLE.shots.reach));
    }
    this.tracers.push({ x: x + a.dir * 4 * a.def.k, y, vy: rand(-0.05, 0.07), dir: a.dir, end: a.dir > 0 ? this.w - rand(40, 230) : rand(40, 230), big: a.def.k >= 4 });
    if (a.def.k >= 3) this.bit(p.x + m.x * 0.4, y, -a.dir * rand(14, 40), rand(-70, -40), 260, 0.6, a.def.k >= 6 ? 2 : 1, '#d9a33f');
  }

  private paint(now: number): void {
    const { ctx, s } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.cv.width, this.cv.height);
    ctx.imageSmoothingEnabled = false;
    const gx = -this.look.x * 3 * s;
    const gy = -this.look.y * s;
    const rise = (1 - ease((now - this.born) / 0.8)) * 90 * s;
    ctx.drawImage(this.ground!, gx, gy + rise, this.ground!.width * s, this.ground!.height * s);
    // Огонь в бочке: свет вокруг и языки.
    const bx = BARREL.x * s + gx;
    const by = (this.h - BARREL.y - BARREL.h + 3) * s + gy + rise;
    this.light(bx, by - 8 * s, 84 * s, 0.35 + this.flicker * 0.8);
    ctx.drawImage(this.fire.cv, bx - (this.fire.cv.width / 2) * s, by - this.fire.cv.height * s, this.fire.cv.width * s, this.fire.cv.height * s);
    // Вспышка — сразу за стрелком: кто ближе к нам, тот её закрывает.
    for (const a of this.actors) {
      this.actor(a, now);
      for (const f of this.shots) if (f.who === a) this.flash(f);
    }
    ctx.globalCompositeOperation = 'lighter';
    for (const t of this.tracers) {
      const tail = TITLE.shots.tail * (t.big ? 1.5 : 1);
      for (let i = 0; i < 4; i++) {
        ctx.globalAlpha = 1 - i * 0.24;
        ctx.fillStyle = i ? '#ff9a3c' : '#fff0b8';
        const x = t.x - t.dir * ((i + 0.5) * tail) / 4;
        ctx.fillRect((x - tail / 8) * s, (t.y - (x - t.x) * -t.vy * t.dir) * s, (tail / 4) * s, (t.big ? 2 : 1) * s);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    for (const p of this.bits) {
      ctx.globalAlpha = Math.min(1, (p.life / p.max) * 1.6);
      ctx.fillStyle = p.color;
      ctx.fillRect(Math.round(p.x * s), Math.round(p.y * s), Math.ceil(p.size * s), Math.ceil(p.size * s));
    }
    ctx.globalAlpha = 1;
  }

  private flash(f: Shot): void {
    const { ctx, s } = this;
    const { k } = f.who.def;
    let set = this.flashes.get(k);
    if (!set) this.flashes.set(k, (set = [0, 1, 2].map((v) => flashSprite(k, v))));
    const w = set[f.v].width * s;
    this.light(f.x * s, f.y * s, k * 17 * s, 0.9);
    ctx.save();
    ctx.translate(Math.round(f.x * s), Math.round(f.y * s));
    ctx.scale(f.who.dir, 1);
    ctx.drawImage(set[f.v], -w * 0.42, -w / 2, w, w);
    ctx.restore();
  }

  private light(x: number, y: number, r: number, alpha: number): void {
    const { ctx } = this;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.glow, x - r, y - r, r * 2, r * 2);
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  private actor(a: Actor, now: number): void {
    const { ctx, s } = this;
    const { sprite: q, def, dir } = a;
    const k = def.k;
    const p = this.at(a, now);
    const x = Math.round((p.x - q.ox) * s);
    const y = Math.round((p.y - q.oy) * s);
    const w = q.cv.width;
    const h = q.cv.height;
    // Тень под ногами.
    ctx.fillStyle = 'rgba(12, 7, 5, 0.42)';
    ctx.beginPath();
    ctx.ellipse(p.x * s, p.y * s, 9.5 * k * s, 2.4 * k * s, 0, 0, Math.PI * 2);
    ctx.fill();
    const up = Math.round(Math.sin((now / a.period) * Math.PI * 2 + a.phase) * TITLE.breathe.amp * k * s);
    const back = Math.round(-dir * a.kick * TITLE.kick * k * s);
    // У самой рамки ноги за кадром — ходит вся фигура, шва на поясе нет.
    const hip = def.y < 0 ? h : q.hip;
    const seam = hip < h ? k : 0;
    const near = dir > 0 ? Math.max(0, 1 - Math.hypot(p.x - BARREL.x, p.y - 17 * k - (this.h - BARREL.y - 40)) / 150) * (0.35 + this.flicker) : 0;
    const lit = Math.min(1, a.lit + near);
    for (const [cv, alpha] of [[q.cv, 1], [q.lit, lit]] as const) {
      if (alpha < 0.03) continue;
      ctx.globalAlpha = alpha;
      if (hip < h) ctx.drawImage(cv, 0, hip, w, h - hip, x, y + hip * s, w * s, (h - hip) * s);
      ctx.drawImage(cv, 0, 0, w, hip + seam, x + back, y + up, w * s, (hip + seam) * s);
    }
    ctx.globalAlpha = 1;
    if (a.flame) {
      const f = this.wick.cv;
      const z = (k / 4) * s;
      const fx = (p.x + a.flame.x) * s + back;
      const fy = (p.y + a.flame.y) * s + up;
      this.light(fx, fy, 60 * z, 0.5 + this.flicker);
      ctx.drawImage(f, fx - (f.width / 2) * z, fy - (f.height - 3) * z, f.width * z, f.height * z);
    }
  }
}
