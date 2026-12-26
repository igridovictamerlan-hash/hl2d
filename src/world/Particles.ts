import type { View } from '../core/Camera';
import type { Character } from '../entities/Character';
import type { CombatSystem, Fx } from '../systems/CombatSystem';
import { WEAPONS, type WeaponClass, type WeaponId } from '../config/items';
import { Rng } from '../core/rng';
import { RENDER } from '../config/render';
import { COMBAT, GRENADE } from '../config/combat';
import { SUPPRESS } from '../config/tactics';
import { MELEE } from '../config/melee';
import { MARTIAL_LOOK } from '../config/martial';
import { HEFT } from '../config/heft';
import { IMPACT } from '../config/impact';
import { COZY } from '../config/lighting';
import { isPixelStyle } from '../entities/pixel/pawnStyle';
import { shownMuzzle, shownPort } from '../entities/pixel/gunStance';
import { muzzleWorld as beanMuzzle } from '../entities/weaponPose';
import { ejectDelay } from '../entities/gunModel';
import { drawShell } from './shell';
import { drawGlow, glowSprite, puffSprite, PUFF_VARIANTS, ROUND_PUFF } from './glow';

/** Виды частиц (индекс — порядок отрисовки). */
const enum K {
  Dust,
  Smoke,
  DarkSmoke,
  BloodMist,
  Debris,
  Casing,
  Fire,
  FireCore,
  Ember,
  Spark,
  HotSpark,
  Energy,
  Flash,
  Muzzle,
  MuzzlePulse,
  Impact,
  /** Дым взрыва, пожара и за ракетой — рисуется отдельно (drawSmoke, до света суток), живёт долго, уходит по ветру. */
  PlumeDark,
  Plume,
}
const KINDS = 18;
/** Чья гильза летит: номер ствола в поле частицы. */
const SHELL_GUNS = Object.keys(WEAPONS) as WeaponId[];

const P = RENDER.particles;
/**
 * Цвет, прозрачность в начале жизни (дальше — к нулю), рисовать ли чёрточкой по скорости (искры, линии удара) и
 * мягким клубом (puff — его цвет r,g,b: пыль, дым, пламя).
 */
const LOOK: readonly { color: string; alpha: number; streak: boolean; puff?: string; round?: boolean }[] = [
  { color: P.colors.dust, alpha: 0.5, streak: false, puff: P.puff.dust, round: true },
  { color: P.colors.smoke, alpha: 0.55, streak: false, puff: P.puff.smoke, round: true },
  { color: P.colors.darkSmoke, alpha: 0.65, streak: false, puff: P.puff.darkSmoke, round: true },
  { color: P.colors.bloodMist, alpha: 0.45, streak: false, puff: P.puff.bloodMist, round: true },
  { color: P.colors.debris, alpha: 1, streak: false },
  { color: P.colors.casing, alpha: 1, streak: false },
  { color: P.colors.fire, alpha: 0.85, streak: false, puff: P.puff.fire },
  { color: P.colors.fireCore, alpha: 0.95, streak: false, puff: P.puff.fireCore },
  { color: P.colors.ember, alpha: 1, streak: true },
  { color: P.colors.spark, alpha: 1, streak: true },
  { color: P.colors.hotSpark, alpha: 1, streak: true },
  { color: P.colors.energy, alpha: 1, streak: true },
  { color: P.colors.flash, alpha: 0.9, streak: false },
  { color: P.colors.muzzle, alpha: 1, streak: false },
  { color: P.colors.muzzlePulse, alpha: 1, streak: false },
  { color: P.colors.impact, alpha: 0.85, streak: true },
  { color: P.colors.darkSmoke, alpha: P.plume.darkAlpha, streak: false, puff: P.plume.dark },
  { color: P.colors.smoke, alpha: P.plume.alpha, streak: false, puff: P.plume.color },
];

/** Клуб этой частицы (вид спрайта) — по её углу, что задан при рождении (номер в массиве меняется при уплотнении). */
const variantOf = (ang: number): number => Math.floor(Math.abs(ang) * 7.3) % PUFF_VARIANTS;

/** Вспышка-блик (сложением): мягкое пятно, звезда лучей (рикошет), дуга энергощита Легиона, клуб огненного шара. */
const enum F {
  Glow,
  Star,
  Shield,
  Ball,
}
interface Flare {
  kind: F;
  x: number;
  y: number;
  t: number;
  life: number;
  r: number;
  ang: number;
  alpha: number;
  rgb: string;
  /** Огненный шар: на сколько px мира всплывает (вид ¾ — вверх по экрану) к концу жизни. */
  rise: number;
  /** Строка цвета для обводки и заливки (rgb(...)) — один раз на вспышку. */
  style: string;
}

/** Кольцо ударной волны (взрыв, тяжёлый удар) или давления у ствола, энергии ИВЛ. */
interface Ring {
  x: number;
  y: number;
  t: number;
  life: number;
  r: number;
  color: string;
  alpha: number;
  width: number;
}

/**
 * Ударная волна взрыва: кольцо до r px за life с (быстро, к краю медленнее); prev — где была кромка в прошлый кадр
 * (частицы между prev и кромкой сдувает).
 */
interface Wave {
  x: number;
  y: number;
  t: number;
  life: number;
  r: number;
  prev: number;
  /** Светошумовая — белая, без тёмного края. */
  white: boolean;
}

/** Курится воронка: тонкие струйки дыма до life с, раз в every с, в круге r, клубы size px. */
interface Emitter {
  x: number;
  y: number;
  t: number;
  life: number;
  every: number;
  acc: number;
  r: number;
  size: number;
}

/** Толчок камеры, когда волна дойдёт до игрока: через t с — тряска shake и толчок kick px от взрыва (ang). */
interface Shock {
  t: number;
  shake: number;
  kick: number;
  ang: number;
}

/** Кромка волны на доле жизни k: быстро, к концу медленнее. */
const waveFront = (w: Wave, k: number): number => w.r * (1 - Math.pow(1 - Math.min(1, k), 2.4));

/** Цвет обычной вспышки (Flash) — пятном света. */
const FLASH_RGB = '255,243,200';

/** Язык пламени у ствола в местных координатах (u — вдоль выстрела × длину, v — поперёк × полуширину): два лепестка. */
const FLAME: readonly (readonly [number, number])[] = [
  [-0.1, 0],
  [0.18, 1],
  [0.42, 0.52],
  [0.66, 0.66],
  [1, 0],
  [0.66, -0.66],
  [0.42, -0.52],
  [0.18, -1],
];

/**
 * Частицы боя (только отрисовка, у логики их нет): читают новые эффекты боя (CombatSystem.fx) и
 * рождают вспышки у ствола, гильзы, кровь, искры, пыль, огонь, дым, осколки, рикошеты; ударные волны взрывов.
 * Массивы фиксированного размера — без сборки мусора; отрисовка без save/restore и градиентов на кадр (мягкие пятна
 * света — запечённые спрайты world/glow.ts, сложением). Случайность — своя (к игровой логике отношения не имеет).
 * Плюс тряска экрана и маркер попадания.
 */
export class Particles {
  private readonly n = P.max;
  private count = 0;
  private readonly x = new Float32Array(this.n);
  private readonly y = new Float32Array(this.n);
  private readonly vx = new Float32Array(this.n);
  private readonly vy = new Float32Array(this.n);
  private readonly life = new Float32Array(this.n);
  private readonly max = new Float32Array(this.n);
  private readonly size = new Float32Array(this.n);
  private readonly grow = new Float32Array(this.n);
  private readonly drag = new Float32Array(this.n);
  private readonly ang = new Float32Array(this.n);
  /** Своё у вида: язык пламени — длина, полуширина, струи тормоза; гильза — подлёт и вращение. */
  private readonly a1 = new Float32Array(this.n);
  private readonly a2 = new Float32Array(this.n);
  private readonly a3 = new Float32Array(this.n);
  private readonly kind = new Uint8Array(this.n);
  private readonly rings: Ring[] = [];
  private readonly waves: Wave[] = [];
  private readonly emitters: Emitter[] = [];
  private readonly shocks: Shock[] = [];
  /** Гильзы, что вылетят, когда рука передёрнет помпу (затвор). */
  private readonly ejects: { t: number; f: Fx }[] = [];
  /** Спрайты клубов по виду частицы (все варианты) — печётся при первой отрисовке. */
  private puffs: (HTMLCanvasElement[] | null)[] | null = null;
  private readonly lights: { x: number; y: number; t: number; life: number; r: number }[] = [];
  /** Вспышки-блики (пул: живые — первые flareCount). */
  private readonly flares: Flare[] = [];
  private flareCount = 0;
  private readonly rng = new Rng(0x5eed);
  private seq = 0;
  /** Тряска экрана (px экрана), вспышка ранения 0..1, маркер попадания. */
  shake = 0;
  /** Замирание кадра от удара в ближнем бою (реальные секунды; Game замедляет время, пока > 0). */
  hitstop = 0;
  /**
   * Толчок камеры с направлением (визуал веса, HEFT.camera): свой выстрел — назад по линии огня, попадание и удар —
   * по ходу пули или удара; сдвиг вида, px мира, возвращается пружиной (kickVx/kickVy — её скорость).
   */
  kickX = 0;
  kickY = 0;
  kickVx = 0;
  kickVy = 0;
  hurt = 0;
  marker = 0;
  markerKill = false;
  /** Маркер «отскочило от брони» (пуля игрока — рикошетом от легионера). */
  markerDeflect = false;

  /** Забрать новые эффекты боя и продвинуть частицы на dt (реальное время кадра). */
  update(combat: CombatSystem, player: Character, dt: number): void {
    if (this.seq > combat.fxSeq) this.seq = 0;
    for (const f of combat.fx) {
      if (f.seq <= this.seq) continue;
      this.spawn(f, player, combat);
    }
    this.seq = combat.fxSeq;
    const d = Math.min(dt, 0.05);
    // Дым взрыва тянет к ветру (тот же, что у дымка из труб) и вверх — вид ¾.
    const PL = P.plume;
    const windX = COZY.smoke.wind[0] * PL.wind;
    const windY = COZY.smoke.wind[1] * PL.wind - PL.rise;
    const pull = Math.min(1, PL.pull * d);
    let w = 0;
    for (let i = 0; i < this.count; i++) {
      const life = this.life[i] - d;
      if (life <= 0) continue;
      const k = Math.max(0, 1 - this.drag[i] * d);
      let vx = this.vx[i] * k;
      let vy = this.vy[i] * k;
      if (this.kind[i] >= K.PlumeDark) {
        vx += (windX - vx) * pull;
        vy += (windY - vy) * pull;
      }
      this.life[w] = life;
      this.vx[w] = vx;
      this.vy[w] = vy;
      this.x[w] = this.x[i] + this.vx[w] * d;
      this.y[w] = this.y[i] + this.vy[w] * d;
      this.max[w] = this.max[i];
      // Клуб дыма растёт до своего предела (a3), дальше только редеет.
      const sz = this.size[i] + this.grow[i] * d;
      this.size[w] = this.kind[i] >= K.PlumeDark && this.a3[i] > 0 ? Math.min(sz, this.a3[i]) : sz;
      this.grow[w] = this.grow[i];
      this.drag[w] = this.drag[i];
      this.ang[w] = this.ang[i];
      this.a1[w] = this.a1[i];
      this.a2[w] = this.a2[i];
      this.a3[w] = this.a3[i];
      this.kind[w] = this.kind[i];
      w++;
    }
    this.count = w;
    this.updateWaves(d);
    this.updateSmoke(combat, d);
    for (let i = this.shocks.length - 1; i >= 0; i--) {
      const sh = this.shocks[i];
      if ((sh.t -= d) > 0) continue;
      this.addShake(sh.shake);
      this.kick(sh.ang, sh.kick, HEFT.camera.hitMax);
      this.shocks.splice(i, 1);
    }
    for (let i = this.ejects.length - 1; i >= 0; i--) if ((this.ejects[i].t -= d) <= 0) this.casing(this.ejects.splice(i, 1)[0].f, combat);
    for (let i = this.rings.length - 1; i >= 0; i--) if ((this.rings[i].t += d) >= this.rings[i].life) this.rings.splice(i, 1);
    for (let i = this.lights.length - 1; i >= 0; i--) if ((this.lights[i].t += d) >= this.lights[i].life) this.lights.splice(i, 1);
    // Вспышки: живые сдвигаются в начало пула (объекты не пропадают — переиспользуются).
    let fw = 0;
    for (let i = 0; i < this.flareCount; i++) {
      const fl = this.flares[i];
      fl.t += d;
      if (fl.t >= fl.life) continue;
      if (fw !== i) {
        this.flares[i] = this.flares[fw];
        this.flares[fw] = fl;
      }
      fw++;
    }
    this.flareCount = fw;
    const fade = Math.exp(-P.decay * d);
    this.shake *= fade;
    this.springKick(d);
    this.hurt *= Math.exp(-4 * d);
    this.marker = Math.max(0, this.marker - d);
  }

  private add(kind: K, x: number, y: number, vx: number, vy: number, life: number, size: number, grow = 0, drag = 0, ang = 0, a1 = 0, a2 = 0, a3 = 0): void {
    let i = this.count;
    if (i >= this.n) {
      // Места нет — заменяем случайную (старые и так скоро погаснут).
      i = Math.floor(this.rng.next() * this.n);
    } else this.count++;
    this.x[i] = x;
    this.y[i] = y;
    this.vx[i] = vx;
    this.vy[i] = vy;
    this.life[i] = life;
    this.max[i] = life;
    this.size[i] = size;
    this.grow[i] = grow;
    this.drag[i] = drag;
    this.ang[i] = ang;
    this.a1[i] = a1;
    this.a2[i] = a2;
    this.a3[i] = a3;
    this.kind[i] = kind;
  }

  /**
   * Ударные волны: кромка бежит наружу; частицы дыма, пыли и углей, через которые она прошла в этот кадр, получают
   * скорость от центра — сдвиг до push px (тем меньше, чем дальше и чем позже), с учётом того, как быстро частица тормозит.
   */
  private updateWaves(d: number): void {
    const B = P.blast;
    for (let n = this.waves.length - 1; n >= 0; n--) {
      const wv = this.waves[n];
      wv.t += d;
      const k = wv.t / wv.life;
      const front = waveFront(wv, k);
      const prev = wv.prev;
      wv.prev = front;
      if (k >= 1) {
        this.waves.splice(n, 1);
        continue;
      }
      if (front <= prev) continue;
      const force = B.push * (1 - k);
      for (let i = 0; i < this.count; i++) {
        const kd = this.kind[i];
        if (kd !== K.Dust && kd !== K.Smoke && kd !== K.DarkSmoke && kd !== K.BloodMist && kd !== K.Ember && kd !== K.PlumeDark && kd !== K.Plume) continue;
        const dx = this.x[i] - wv.x;
        const dy = this.y[i] - wv.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= prev || dist > front || dist < 1) continue;
        // Сдвиг s при торможении с темпом rate даёт начальная скорость s × rate.
        const rate = kd >= K.PlumeDark ? P.plume.pull : Math.max(0.5, this.drag[i]);
        const v = force * (1 - dist / (wv.r * 1.5)) * rate;
        if (v <= 0) continue;
        this.vx[i] += (dx / dist) * v;
        this.vy[i] += (dy / dist) * v;
      }
    }
  }

  /** Курятся воронки, коптит пламя зажигательных (зоны огня боя) — тонкие клубы дыма уходят по ветру. */
  private updateSmoke(combat: CombatSystem, d: number): void {
    const PL = P.plume;
    const r = this.rng;
    for (let n = this.emitters.length - 1; n >= 0; n--) {
      const e = this.emitters[n];
      e.t += d;
      if (e.t >= e.life) {
        this.emitters.splice(n, 1);
        continue;
      }
      e.acc += d;
      // К концу курится реже и тоньше.
      const left = 1 - e.t / e.life;
      while (e.acc >= e.every) {
        e.acc -= e.every;
        const a = r.range(0, Math.PI * 2);
        const dd = r.range(0, e.r);
        const z = e.size * (0.5 + 0.5 * left);
        this.add(K.Plume, e.x + Math.cos(a) * dd, e.y + Math.sin(a) * dd, r.range(-3, 3), r.range(-6, -2), r.range(2.6, 4.6), z, z * 0.5, 0, r.range(0, Math.PI * 2), 0, r.range(-0.4, 0.4), z * 2.5);
      }
    }
    const fires = combat.fires;
    for (let n = 0; n < fires.length; n++) {
      const f = fires[n];
      if (f.until <= combat.now || !r.chance(Math.min(1, (d / PL.fireEvery) * (f.r / 58)))) continue;
      const a = r.range(0, Math.PI * 2);
      const dd = r.range(0, f.r * 0.7);
      const z = f.r * r.range(0.12, 0.2);
      this.add(K.PlumeDark, f.x + Math.cos(a) * dd, f.y + Math.sin(a) * dd - 4, r.range(-4, 4), r.range(-10, -4), r.range(2.4, 4.4), z, z * 0.6, 0, r.range(0, Math.PI * 2), 0, r.range(-0.4, 0.4), z * 2.2);
    }
  }

  /**
   * Дым после взрыва радиуса R (mul — крупнее у ракеты): тёмные клубы в середине (держатся меньше), светлые вокруг —
   * проявляются, пока горит шар, всплывают, уходят по ветру и тают; воронка ещё курится.
   */
  private plume(x: number, y: number, R: number, mul: number): void {
    const PL = P.plume;
    const r = this.rng;
    const puff = (kind: K, n: number, life: readonly [number, number], spread: number, sizeMul: number) => {
      for (let k = 0; k < n; k++) {
        const a = r.range(0, Math.PI * 2);
        const dd = R * r.range(0, spread);
        const v = R * r.range(0.1, 0.32);
        const z = R * r.range(PL.size[0], PL.size[1]) * sizeMul;
        this.add(kind, x + Math.cos(a) * dd, y + Math.sin(a) * dd * 0.8 - R * 0.12, Math.cos(a) * v, Math.sin(a) * v * 0.7, r.range(life[0], life[1]), z, R * PL.grow * r.range(0.7, 1.3), 0, r.range(0, Math.PI * 2), 0, r.range(-0.25, 0.25), R * PL.maxSize * sizeMul * r.range(0.8, 1.1));
      }
    };
    puff(K.PlumeDark, Math.round(PL.darkPuffs * mul), PL.darkLife, 0.25, mul);
    puff(K.Plume, Math.round(PL.puffs * mul), PL.life, 0.4, mul);
    this.emitters.push({ x, y, t: 0, life: PL.smolder, every: PL.smolderEvery, acc: 0, r: R * 0.22, size: R * 0.09 });
  }

  /** Веер частиц вокруг направления ang (± spread рад). */
  private fan(kind: K, n: number, x: number, y: number, ang: number, spread: number, speed: readonly [number, number], life: readonly [number, number], size: readonly [number, number], grow = 0, drag = 0): void {
    const r = this.rng;
    for (let k = 0; k < n; k++) {
      const a = ang + r.range(-spread, spread);
      const v = r.range(speed[0], speed[1]);
      this.add(kind, x, y, Math.cos(a) * v, Math.sin(a) * v, r.range(life[0], life[1]), r.range(size[0], size[1]), grow, drag, a);
    }
  }

  /** Вспышка-блик: kind, где, сколько живёт, радиус (px мира), цвет 'r,g,b', поворот, прозрачность. */
  private flare(kind: F, x: number, y: number, life: number, r: number, rgb: string, ang = 0, alpha = 1, rise = 0): void {
    let fl = this.flares[this.flareCount];
    if (!fl) {
      if (this.flareCount >= P.max / 4) return;
      fl = { kind, x, y, t: 0, life, r, ang, alpha, rgb, rise, style: '' };
      this.flares.push(fl);
    }
    this.flareCount++;
    fl.kind = kind;
    fl.x = x;
    fl.y = y;
    fl.t = 0;
    fl.life = life;
    fl.r = r;
    fl.ang = ang;
    fl.alpha = alpha;
    fl.rise = rise;
    if (fl.rgb !== rgb || !fl.style) {
      fl.rgb = rgb;
      fl.style = `rgb(${rgb})`;
    }
  }

  private ring(x: number, y: number, life: number, r: number, color: string = P.colors.ring, alpha = 0.55, width = 4): void {
    this.rings.push({ x, y, t: 0, life, r, color, alpha, width });
  }

  private addShake(v: number): void {
    this.shake = Math.min(P.maxShake, this.shake + v);
  }

  /** Толкнуть камеру на v px мира в сторону ang (общий сдвиг — не дальше max). */
  private kick(ang: number, v: number, max: number): void {
    let x = this.kickX + Math.cos(ang) * v;
    let y = this.kickY + Math.sin(ang) * v;
    const len = Math.hypot(x, y);
    if (len > max) {
      x *= max / len;
      y *= max / len;
    }
    this.kickX = x;
    this.kickY = y;
  }

  /** Толчок камеры возвращается пружиной (с лёгким перелётом — камера «тяжёлая»). */
  private springKick(d: number): void {
    const C = HEFT.camera;
    const w = Math.PI * 2 * C.freq;
    this.kickVx += (-w * w * this.kickX - 2 * C.damping * w * this.kickVx) * d;
    this.kickVy += (-w * w * this.kickY - 2 * C.damping * w * this.kickVy) * d;
    this.kickX += this.kickVx * d;
    this.kickY += this.kickVy * d;
  }

  /** Замереть на t реальных секунд (удар в ближнем бою у игрока, его выстрел свалил человека). */
  private stop(t: number): void {
    this.hitstop = Math.max(this.hitstop, t);
  }

  /**
   * Гильза этого выстрела: бой кладёт её следом за вспышкой (CombatSystem.fire) — та, что легла в тот же миг ближе
   * всех к стрелку. Летит из окна ствола дугой туда, где будет лежать (декаль до приземления не рисуется).
   */
  private casing(f: Fx, combat: CombatSystem): void {
    const by = f.by;
    if (!by) return;
    const until = f.t + COMBAT.decals.casingTime;
    const D = combat.decals;
    let best = -1;
    let bd = 40;
    for (let i = D.length - 1; i >= 0 && i >= D.length - 40; i--) {
      const d = D[i];
      if (d.kind !== 'casing' || d.until !== until) continue;
      const dist = Math.hypot(d.x - by.x, d.y - by.y);
      if (dist < bd) {
        bd = dist;
        best = i;
      }
    }
    if (best < 0) return;
    const C = P.casing;
    const d = D[best];
    // Из окна выброса нарисованного ствола.
    const port = isPixelStyle() ? shownPort(by) : null;
    const sx = port ? by.x + port.x : by.x + (f.x - by.x) * 0.45;
    const sy = port ? by.y + port.y : by.y + (f.y - by.y) * 0.45 - 2;
    const r = this.rng;
    // Крутится в свою сторону и ложится ровно так, как лежит гильза на земле.
    const spin = C.spin * r.range(0.8, 1.2) * (r.chance(0.5) ? 1 : -1);
    this.add(K.Casing, sx, sy, (d.x - sx) / C.flight, (d.y - sy) / C.flight, C.flight, 1, 0, 0, d.ang - spin * C.flight, C.lift * r.range(0.7, 1.3), spin, d.gun ? SHELL_GUNS.indexOf(d.gun) : 0);
  }

  /**
   * Взрыв радиуса R (big — ракета крупнее): вспышка, огненный шар клубами (сложением) над непрозрачным пламенем,
   * ударная волна с пылью по земле, обломки дугой, осколки, угли и дым, который рассеивается.
   */
  private explosion(x: number, y: number, R: number, big: number): void {
    const B = P.blast;
    const r = this.rng;
    this.add(K.Flash, x, y, 0, 0, 0.14, R * 0.75 * big);
    for (let n = 0; n < B.lobes; n++) {
      const a = r.range(0, Math.PI * 2);
      const dd = R * r.range(0, 0.28);
      this.flare(F.Ball, x + Math.cos(a) * dd, y + Math.sin(a) * dd * 0.8, r.range(B.ballTime[0], B.ballTime[1]) * big, R * B.ball * r.range(0.7, 1.1) * big, B.fire, 0, 0.9, R * B.rise * r.range(0.6, 1.2));
    }
    // Белое ядро — гаснет первым.
    this.flare(F.Ball, x, y, B.ballTime[0] * 0.6, R * B.ball * 0.75 * big, B.core, 0, 1, R * B.rise * 0.4);
    this.flames(x, y, R * big, B.flames, 1);
    this.waves.push({ x, y, t: 0, life: B.waveTime * big, r: R * B.wave * big, prev: 0, white: false });
    // Пыль с земли кольцом впереди волны.
    for (let n = 0; n < B.dust; n++) {
      const a = (n / B.dust) * Math.PI * 2 + r.range(-0.2, 0.2);
      const d0 = R * r.range(0.08, 0.3);
      const v = R * B.dustReach * 5 * r.range(0.55, 1.1) * big;
      this.add(K.Dust, x + Math.cos(a) * d0, y + Math.sin(a) * d0, Math.cos(a) * v, Math.sin(a) * v, r.range(0.7, 1.4), R * r.range(0.035, 0.07), R * 0.1, 5, a);
    }
    // Обломки дугой: подлетают и падают.
    for (let n = 0; n < B.chunks; n++) {
      const a = r.range(0, Math.PI * 2);
      const v = R * r.range(1.5, 4.5);
      this.add(K.Debris, x, y, Math.cos(a) * v, Math.sin(a) * v, r.range(0.45, 0.9), r.range(1, 2.4), 0, 2.2, a, r.range(B.lift[0], B.lift[1]));
    }
    this.fan(K.Debris, 12, x, y, 0, Math.PI, [160, 520], [0.3, 0.6], [0.8, 1.6], 0, 3);
    this.fan(K.Spark, GRENADE.frags, x, y, 0, Math.PI, [300, 700], [0.12, 0.3], [1, 1], 0, 3);
    this.fan(K.HotSpark, 6, x, y, 0, Math.PI, [400, 800], [0.08, 0.18], [1, 1.3], 0, 3);
    this.fan(K.Ember, 12, x, y, 0, Math.PI, [40, 160], [0.8, 1.8], [1, 1.6], 0, 2);
    this.plume(x, y, R, big > 1 ? P.plume.rocketMul : 1);
    this.lights.push({ x, y, t: 0, life: 0.45, r: R * 2.2 * big });
  }

  /** Пламя взрыва: непрозрачные клубы огня (ядро — сложением) разлетаются и всплывают, тают за доли секунды. */
  private flames(x: number, y: number, R: number, n: number, rise: number): void {
    const r = this.rng;
    for (let k = 0; k < n; k++) {
      const core = k < n / 3;
      const a = r.range(0, Math.PI * 2);
      const v = R * r.range(core ? 0.3 : 0.6, core ? 1.2 : 2);
      this.add(core ? K.FireCore : K.Fire, x, y, Math.cos(a) * v, Math.sin(a) * v * 0.8 - R * 1.1 * rise, r.range(core ? 0.16 : 0.25, core ? 0.32 : 0.5), R * r.range(0.1, 0.18), R * 0.35, 4, r.range(0, Math.PI * 2), 0, r.range(-2, 2));
    }
  }

  /** Светошумовая: белая вспышка, звезда, белая волна, искры и клуб серого дыма — без огня. */
  private flashbang(x: number, y: number, R: number): void {
    const B = P.blast;
    const r = this.rng;
    this.flare(F.Glow, x, y, 0.22, R * B.flash * 2, B.flashColor, 0, 1);
    this.flare(F.Star, x, y, 0.16, R * 1.4, '255,255,255', r.range(0, Math.PI), 1);
    this.waves.push({ x, y, t: 0, life: B.waveTime * 0.8, r: R * B.wave, prev: 0, white: true });
    this.fan(K.HotSpark, 14, x, y, 0, Math.PI, [200, 600], [0.08, 0.2], [1, 1.2], 0, 4);
    for (let n = 0; n < 4; n++) {
      const a = r.range(0, Math.PI * 2);
      this.add(K.Plume, x + Math.cos(a) * 3, y + Math.sin(a) * 3, Math.cos(a) * 12, Math.sin(a) * 8, r.range(3, 5), R * 0.14, R * 0.05, 0, r.range(0, Math.PI * 2), 0, r.range(-0.3, 0.3), R * 0.3);
    }
    this.lights.push({ x, y, t: 0, life: 0.3, r: R * 2.4 });
  }

  /**
   * Взрыв рядом с игроком: тряска и толчок камеры от взрыва — когда до него дойдёт волна (вспышку видно сразу).
   */
  private shock(x: number, y: number, player: Character, mul: number): void {
    const B = P.blast;
    const range = GRENADE.shakeRange * 1.5;
    const d = Math.hypot(player.x - x, player.y - y);
    if (d >= range) return;
    const k = (1 - d / range) * mul;
    const ang = d > 1 ? Math.atan2(player.y - y, player.x - x) : this.rng.range(0, Math.PI * 2);
    this.shocks.push({ t: Math.min(B.shockDelay, d / B.shockSpeed), shake: P.maxShake * k, kick: B.kick * k, ang });
  }

  private spawn(f: Fx, player: Character, combat: CombatSystem): void {
    const r = this.rng;
    const fromPlayer = f.by === player;
    switch (f.kind) {
      case 'muzzle': {
        const cls = f.cls as WeaponClass;
        const sz = P.muzzleSize[cls] ?? 5;
        const M = P.muzzle[cls];
        // Вспышка — у нарисованного дула: пиксельная пешка держит ствол у плеча, а срез логики — у пояса.
        const at = f.by && isPixelStyle() ? shownMuzzle(f.by) : f.by?.weapon ? beanMuzzle(f.by, f.by.weapon) : null;
        const mx = at ? f.by!.x + at.x : f.x;
        const my = at ? f.by!.y + at.y : f.y;
        if (sz > 0 && M) {
          const pulse = cls === 'pulse';
          const j = P.muzzleJitter;
          // Язык пламени: каждый выстрел — своей длины и ширины, струи тормоза — своей силы.
          this.add(pulse ? K.MuzzlePulse : K.Muzzle, mx, my, 0, 0, M.time, sz, 0, 0, f.ang + r.range(-0.05, 0.05), M.len * r.range(1 - j, 1 + j), M.wide * r.range(1 - j * 0.6, 1 + j * 0.6), M.jets * r.range(0.6, 1.3));
          // Мягкое пятно света вокруг ствола.
          this.flare(F.Glow, mx + Math.cos(f.ang) * sz * 0.5, my + Math.sin(f.ang) * sz * 0.5, M.time * 1.8, sz * M.glow, pulse ? P.glow.pulse : P.glow.muzzle, 0, P.glow.alpha);
          // Искры пороха вперёд (у дроби — веером), у ИВЛ — разряды энергии.
          if (M.sparks > 0) this.fan(pulse ? K.Energy : K.HotSpark, M.sparks, mx, my, f.ang, pulse ? 0.55 : cls === 'shotgun' ? 0.24 : 0.1, [260, 600], [0.04, 0.11], [1, 1.2], 0, 6);
          if (pulse) {
            this.ring(mx, my, 0.12, M.ring, P.colors.energy, 0.75, 2);
            this.flare(F.Star, mx, my, 0.07, sz * 1.1, P.glow.pulse, f.ang + Math.PI / 4, 0.9);
          } else if (M.ring > 0) this.ring(mx, my, 0.22, M.ring, P.colors.dust, 0.35, 3);
          this.fan(K.Smoke, cls === 'shotgun' || cls === 'sniper' || cls === 'launcher' ? 4 : 1, mx, my, f.ang, 0.5, [15, 45], [0.4, 0.9], [2, 3.5], 9, 3);
          if (cls === 'launcher') this.fan(K.DarkSmoke, 8, f.x, f.y, f.ang + Math.PI, 0.6, [60, 160], [0.6, 1.2], [4, 7], 14, 3);
        }
        if (cls !== 'crossbow' && cls !== 'launcher' && cls !== 'pulse' && cls !== 'magnum' && sz > 0) {
          const wait = f.by?.weapon ? ejectDelay(f.by.weapon) : 0;
          if (wait > 0) this.ejects.push({ t: wait, f });
          else this.casing(f, combat);
        }
        if (fromPlayer) {
          this.addShake(f.power * P.shot);
          // Отдача в плечо — камера назад по линии огня, тяжёлый ствол — сильнее.
          this.kick(f.ang + Math.PI, f.power * HEFT.camera.kick, HEFT.camera.kickMax);
        }
        break;
      }
      case 'hit': {
        const lethal = f.lethal;
        // Облачко крови за раной, по ходу пули (капли и пятна — Gore).
        const H = P.bloodPuff;
        this.fan(K.BloodMist, (lethal || f.zone === 'head' ? H.lethal : H.n) + (f.power > H.heavy ? 1 : 0), f.x, f.y, f.ang, H.spread, H.speed, H.life, H.size, H.grow, 5);
        if (f.cls === 'pulse') {
          this.fan(K.Energy, 6, f.x, f.y, f.ang + Math.PI, 1.1, [80, 220], [0.1, 0.25], [1, 1], 0, 5);
          this.flare(F.Glow, f.x, f.y, 0.12, 9, P.glow.pulse, 0, 0.8);
        }
        if (fromPlayer) {
          this.marker = P.markerTime;
          this.markerKill = lethal || !(f.target?.alive ?? true);
          this.markerDeflect = false;
          // Свалил — кадр замер на миг, камера качнулась по ходу пули.
          if (f.target !== player && (this.markerKill || f.target?.downed)) {
            const I = IMPACT.kill;
            this.stop(f.zone === 'head' ? I.headStop : I.stop);
            this.kick(f.ang, I.kick, HEFT.camera.hitMax);
          }
        }
        if (f.target === player) {
          this.addShake(P.hurt + f.power * P.hurtPerDamage);
          // Пуля (удар) толкает — камера по её ходу.
          this.kick(f.ang, Math.min(HEFT.camera.hitMax, HEFT.camera.hit + f.power * HEFT.camera.hitPerDamage), HEFT.camera.hitMax);
          this.hurt = Math.min(1, this.hurt + 0.35 + f.power * 0.01);
        }
        break;
      }
      case 'ricochet': {
        // Пуля отскочила от брони Легиона: раскалённые искры по ходу отскока, звезда-блик, дуга энергощита там, куда ударила.
        const R = P.ricochet;
        this.fan(K.HotSpark, R.sparks, f.x, f.y, f.ang, 0.38, [300, 700], [0.07, 0.2], [1, 1.5], 0, 6);
        this.fan(K.Spark, R.scatter, f.x, f.y, f.ang, Math.PI, [100, 320], [0.06, 0.16], [1, 1], 0, 6);
        this.flare(F.Glow, f.x, f.y, R.starTime * 1.4, R.glow, R.glowColor, 0, 0.9);
        this.flare(F.Star, f.x, f.y, R.starTime, R.star, R.starColor, r.range(-0.3, 0.3), 1);
        const t = f.target;
        if (t) {
          const cy = t.y - 3;
          const toHit = Math.atan2(f.y - cy, f.x - t.x);
          const rad = Math.max(t.radius * 0.8, Math.hypot(f.x - t.x, f.y - cy)) + R.shield;
          this.flare(F.Shield, t.x, cy, R.shieldTime, rad, R.shieldColor, toHit, 1);
          this.fan(K.Energy, 4, f.x, f.y, toHit, 0.9, [50, 150], [0.08, 0.18], [1, 1], 0, 5);
        }
        if (fromPlayer) {
          this.marker = P.markerTime;
          this.markerKill = false;
          this.markerDeflect = true;
        }
        if (t === player) this.addShake(R.shake);
        break;
      }
      case 'swing': {
        // Дубинка трещит разрядом на взмахе; тяжёлый удар — пыль из-под ног бьющего.
        if (f.style === 'baton') this.fan(K.Energy, f.heavy ? 4 : 2, f.x, f.y, f.ang, 0.6, [40, 120], [0.06, 0.14], [1, 1], 0, 6);
        if (f.heavy && f.by) this.fan(K.Dust, 3, f.by.x, f.by.y + 8, f.ang + Math.PI, 0.9, [20, 60], [0.3, 0.6], [2, 3.2], 8, 4);
        break;
      }
      case 'stab': {
        const style = f.style ?? (f.cls === 'blade' ? 'blade' : 'baton');
        const heavy = !!f.heavy;
        const head = f.zone === 'head';
        this.add(K.Flash, f.x, f.y, 0, 0, 0.05, style === 'baton' ? 5 : heavy ? 4.5 : 3.2);
        if (style === 'blade') {
          // Кровь — по ходу клинка; в спину и тычком — гуще.
          this.fan(K.BloodMist, f.lethal || heavy ? 2 : 1, f.x, f.y, f.ang, 0.3, [10, 30], [0.3, 0.5], [3, 5], 12, 4);
        } else {
          // Линии удара веером от точки попадания; в голову или тяжёлым — капли крови.
          this.fan(K.Impact, heavy ? 8 : 5, f.x, f.y, f.ang + Math.PI, 1.3, [150, 260], [0.07, 0.13], [0.9, 1.3], 0, 9);
          if (style === 'baton') this.fan(K.Energy, heavy ? 12 : 7, f.x, f.y, f.ang + Math.PI, 1.3, [60, 180], [0.1, 0.25], [1, 1], 0, 5);
          if (!((head || heavy) && f.power > 4)) this.fan(K.Dust, 2, f.x, f.y, f.ang, 0.7, [15, 40], [0.25, 0.4], [1.8, 2.6], 6, 4);
        }
        if (heavy) this.ring(f.x, f.y, 0.18, 16);
        if (fromPlayer) {
          this.addShake(MELEE.shake[style] * (heavy ? MELEE.shake.heavyMul : 1));
          this.marker = P.markerTime;
          this.markerKill = !(f.target?.alive ?? true);
          this.markerDeflect = false;
          this.stop(heavy ? MELEE.hitstop.heavy : MELEE.hitstop.hit);
        }
        if (f.target === player) {
          this.addShake(P.hurt + f.power * P.hurtPerDamage);
          // Пуля (удар) толкает — камера по её ходу.
          this.kick(f.ang, Math.min(HEFT.camera.hitMax, HEFT.camera.hit + f.power * HEFT.camera.hitPerDamage), HEFT.camera.hitMax);
          this.hurt = Math.min(1, this.hurt + 0.3 + f.power * 0.01);
          this.stop(heavy ? MELEE.hitstop.heavy : MELEE.hitstop.hit);
        }
        break;
      }
      case 'block':
      case 'parry': {
        // Оружие об оружие — искры; кулаки и предплечья — глухой удар (пыль, линии).
        const parry = f.kind === 'parry';
        const metal = f.style !== 'fists' && f.guard !== 'fists';
        this.add(K.Flash, f.x, f.y, 0, 0, 0.05, parry ? 6 : metal ? 4 : 3);
        if (metal) this.fan(K.Spark, parry ? 12 : 7, f.x, f.y, f.ang + Math.PI, 1.2, [120, 340], [0.06, 0.16], [1, 1], 0, 6);
        else this.fan(K.Impact, parry ? 6 : 3, f.x, f.y, f.ang + Math.PI, 1.1, [120, 220], [0.06, 0.11], [0.9, 1.2], 0, 9);
        this.fan(K.Dust, 2, f.x, f.y, f.ang, 0.8, [15, 40], [0.25, 0.4], [1.8, 2.6], 6, 4);
        if (parry || f.heavy) this.ring(f.x, f.y, 0.2, parry ? 14 : 18);
        if (fromPlayer || f.target === player) {
          this.addShake(MELEE.shake.block * (parry || f.heavy ? 1.5 : 1));
          this.stop(parry ? MELEE.hitstop.parry : f.heavy ? MELEE.hitstop.heavy : MELEE.hitstop.hit);
        }
        if (f.kind === 'block' && f.target === player && f.power > 0) this.hurt = Math.min(1, this.hurt + 0.12 + f.power * 0.01);
        break;
      }
      case 'ko': {
        // Нокаут: линии удара от головы, пыль от падения, волна.
        this.fan(K.Impact, 8, f.x, f.y - 8, 0, Math.PI, [140, 240], [0.08, 0.15], [1, 1.4], 0, 9);
        this.fan(K.Dust, 5, f.x, f.y + 6, 0, Math.PI, [20, 70], [0.4, 0.8], [2.2, 3.4], 8, 3);
        this.ring(f.x, f.y, 0.25, 22);
        if (fromPlayer || f.target === player) {
          this.addShake(2.5);
          this.stop(MARTIAL_LOOK.hitstop.ko);
        }
        break;
      }
      case 'evade':
        // Ушёл от удара: пыль из-под переставленных ног.
        this.fan(K.Dust, 2, f.x, f.y + 10, f.ang, 1.4, [20, 55], [0.25, 0.5], [1.8, 2.8], 8, 4);
        if (f.target === player) this.stop(MARTIAL_LOOK.hitstop.evade);
        break;
      case 'throw':
        this.fan(K.Dust, 4, f.x, f.y + 9, 0, Math.PI, [25, 80], [0.3, 0.6], [2, 3.2], 9, 4);
        if (fromPlayer || f.target === player) this.stop(MARTIAL_LOOK.hitstop.throw);
        break;
      case 'fall': {
        // Грохнулся: клубы по сторонам, от броска — ещё крошка и волна.
        const hard = f.power >= 1;
        this.fan(K.Dust, hard ? 9 : 4, f.x, f.y + 5, 0, Math.PI, [20, hard ? 95 : 60], [0.35, 0.85], [2.2, hard ? 4 : 3], 9, 3);
        if (hard) {
          this.fan(K.Debris, 4, f.x, f.y + 5, 0, Math.PI, [50, 130], [0.2, 0.4], [0.8, 1.3], 0, 6);
          this.ring(f.x, f.y + 4, 0.26, 24);
        }
        if (fromPlayer || f.target === player) this.addShake(hard ? MARTIAL_LOOK.shake.throw : MARTIAL_LOOK.shake.fall);
        break;
      }
      case 'slam':
        // Впечатали в стену: пыль со стены и крошка.
        this.fan(K.Dust, 6, f.x, f.y - 4, f.ang + Math.PI, 1.1, [20, 80], [0.4, 0.9], [2.2, 3.8], 9, 3);
        this.fan(K.Debris, 5, f.x, f.y - 4, f.ang + Math.PI, 1, [50, 150], [0.2, 0.45], [0.8, 1.4], 0, 6);
        this.ring(f.x, f.y - 4, 0.2, 18);
        if (fromPlayer || f.target === player) this.addShake(MARTIAL_LOOK.shake.slam);
        break;
      case 'wall': {
        const back = f.ang + Math.PI;
        const barrier = f.power > 0;
        if (f.cls === 'pulse') {
          // Энергия о камень: голубой всплеск, кольцо, разряды.
          this.fan(K.Energy, 9, f.x, f.y, back, 1.2, [80, 280], [0.08, 0.24], [1, 1], 0, 5);
          this.flare(F.Glow, f.x, f.y, 0.16, 11, P.glow.pulse, 0, 0.9);
          this.ring(f.x, f.y, 0.16, 10, P.colors.energy, 0.7, 2);
        } else {
          const heavy = f.cls === 'sniper' || f.cls === 'magnum' || f.cls === 'rifle';
          this.fan(K.Spark, r.int(3, 6), f.x, f.y, back, 1.1, [120, 380], [0.06, 0.18], [1, 1], 0, 6);
          if (heavy) this.fan(K.HotSpark, 2, f.x, f.y, back, 0.7, [220, 480], [0.05, 0.12], [1, 1.2], 0, 6);
          // Миг белого каления в месте удара.
          this.flare(F.Glow, f.x, f.y, 0.07, heavy ? 7 : 5, P.glow.impact, 0, 0.7);
        }
        this.fan(K.Dust, barrier ? 3 : 2, f.x, f.y, back, 0.8, [10, 50], [0.4, 0.9], [2, 3.5], 10, 3);
        this.fan(K.Debris, barrier ? 4 : 2, f.x, f.y, back, 1, [40, 140], [0.2, 0.45], [0.8, 1.4], 0, 6);
        break;
      }
      case 'blast': {
        const R = f.power;
        // Светошумовая пишет тот же эффект — отличаем по взрыву боя в этой точке (белая вспышка, без огня).
        const flash = combat.blasts.some((b) => b.kind === 'flash' && b.x === f.x && b.y === f.y);
        if (flash) this.flashbang(f.x, f.y, R);
        else this.explosion(f.x, f.y, R, f.cls === 'launcher' ? 1.25 : 1);
        this.shock(f.x, f.y, player, flash ? 0.7 : f.cls === 'launcher' ? 1.25 : 1);
        break;
      }
      case 'fire': {
        const R = f.power;
        const B = P.blast;
        this.add(K.Flash, f.x, f.y, 0, 0, 0.12, R * 0.6);
        // «Вух»: пламя шаром во все стороны, ниже и шире, чем у осколочной; волна слабая.
        for (let n = 0; n < B.lobes - 2; n++) {
          const a = r.range(0, Math.PI * 2);
          const dd = R * r.range(0.1, 0.5);
          this.flare(F.Ball, f.x + Math.cos(a) * dd, f.y + Math.sin(a) * dd * 0.8, r.range(B.ballTime[0], B.ballTime[1]) * 1.2, R * r.range(0.35, 0.55), B.fire, 0, 0.85, R * 0.18);
        }
        this.flames(f.x, f.y, R, 18, 0.6);
        this.fan(K.Ember, 16, f.x, f.y, 0, Math.PI, [40, 180], [0.6, 1.6], [1, 1.6], 0, 2);
        this.waves.push({ x: f.x, y: f.y, t: 0, life: B.waveTime, r: R * 1.4, prev: 0, white: false });
        this.lights.push({ x: f.x, y: f.y, t: 0, life: 0.5, r: R * 2 });
        break;
      }
      case 'dash': {
        // Оттолкнулся — пыль из-под ног назад; подкат и нырок — гуще.
        const low = f.move !== 'dash';
        this.fan(K.Dust, low ? 4 : 3, f.x, f.y + 11, f.ang + Math.PI, 0.6, [25, 80], [0.3, 0.6], [1.8, 3], 9, 4);
        if (fromPlayer) this.kick(f.ang, low ? 2 : 1.4, HEFT.camera.hitMax);
        break;
      }
      case 'skid': {
        // Едет по земле: клубы по сторонам и крошка — пока быстро.
        const n = f.power > 0.5 ? 2 : 1;
        this.fan(K.Dust, n, f.x, f.y + 11, f.ang + Math.PI, 1.1, [12, 45], [0.35, 0.8], [2, 3.6], 10, 3);
        if (f.power > 0.35) this.fan(K.Debris, 1, f.x, f.y + 11, f.ang, 0.7, [50, 130], [0.15, 0.35], [0.8, 1.2], 0, 6);
        break;
      }
      case 'smoke':
        this.fan(K.Smoke, 10, f.x, f.y, 0, Math.PI, [40, 140], [0.8, 1.6], [6, 10], 16, 3);
        break;
      case 'whiz':
        // Пуля над ухом — лёгкая дрожь.
        if (f.target === player) this.addShake(SUPPRESS.shake * f.power);
        break;
      case 'rocket':
        // Дымный след ракеты висит и тает по ветру.
        this.add(K.Plume, f.x, f.y, r.range(-10, 10), r.range(-10, 10), r.range(1.6, 2.8), 3, 7, 1.5, r.range(0, Math.PI * 2), 0, r.range(-0.5, 0.5), 10);
        this.add(K.Fire, f.x - Math.cos(f.ang) * 4, f.y - Math.sin(f.ang) * 4, 0, 0, 0.08, 3.2, -10, 0);
        break;
      default:
        break;
    }
  }

  /** Частицы, вспышки и ударные волны (до тумана; дым взрыва — раньше, в drawSmoke). */
  draw(ctx: CanvasRenderingContext2D, v: View): void {
    this.drawKinds(ctx, v, 0, K.PlumeDark);
    const s = v.scale;
    const L = v.left;
    const T = v.top;
    this.drawWaves(ctx, v);
    // Кольца давления у ствола, энергия ИВЛ — расширяющиеся кольца.
    for (const g of this.rings) {
      const k = g.t / g.life;
      ctx.strokeStyle = g.color;
      ctx.globalAlpha = g.alpha * (1 - k);
      ctx.lineWidth = Math.max(1, (g.width - (g.width - 1) * k) * s);
      ctx.beginPath();
      ctx.arc((g.x - L) * s, (g.y - T) * s, g.r * Math.sqrt(k) * s, 0, Math.PI * 2);
      ctx.stroke();
    }
    this.drawFlares(ctx, v);
    ctx.globalAlpha = 1;
  }

  /**
   * Дым взрывов, пожаров и ракет — до света суток (Game: после дымка из труб): ночью тёмный, огонь и фонари его
   * подсвечивают; под туманом войны.
   */
  drawSmoke(ctx: CanvasRenderingContext2D, v: View): void {
    this.drawKinds(ctx, v, K.PlumeDark, KINDS);
    ctx.globalAlpha = 1;
  }

  /** Спрайты клубов (все варианты) для видов-клубов — один раз. */
  private puffSet(): (HTMLCanvasElement[] | null)[] {
    if (this.puffs) return this.puffs;
    this.puffs = LOOK.map((l) => (l.puff ? (l.round ? [puffSprite(l.puff, ROUND_PUFF)] : Array.from({ length: PUFF_VARIANTS }, (_, n) => puffSprite(l.puff!, n))) : null));
    return this.puffs;
  }

  /** Частицы видов from..to-1 (по порядку видов). */
  /** Есть ли что рисовать draw в этом кадре (дым взрывов — отдельно, до света). */
  active(v: View): boolean {
    if (this.rings.length || this.waves.length || this.flareCount) return true;
    const pad = 40;
    const x1 = v.left + v.width / v.scale + pad;
    const y1 = v.top + v.height / v.scale + pad;
    for (let i = 0; i < this.count; i++) {
      if (this.kind[i] < K.PlumeDark && this.x[i] > v.left - pad && this.y[i] > v.top - pad && this.x[i] < x1 && this.y[i] < y1) return true;
    }
    return false;
  }

  private drawKinds(ctx: CanvasRenderingContext2D, v: View, from: number, to: number): void {
    const s = v.scale;
    const L = v.left;
    const T = v.top;
    const W = v.width / s;
    const H = v.height / s;
    const puffs = this.puffSet();
    const PL = P.plume;
    for (let kind = from; kind < to; kind++) {
      const look = LOOK[kind];
      const streak = look.streak;
      const flash = kind === K.Flash;
      const flame = kind === K.Muzzle || kind === K.MuzzlePulse;
      const sprites = puffs[kind];
      const plume = kind >= K.PlumeDark;
      // Вспышка и ядро пламени светятся — сложением.
      const add = flash || kind === K.FireCore;
      if (add) ctx.globalCompositeOperation = 'lighter';
      if (streak) {
        ctx.strokeStyle = look.color;
        ctx.lineCap = 'round';
      } else ctx.fillStyle = look.color;
      const pad = plume ? 120 : 40;
      for (let i = 0; i < this.count; i++) {
        if (this.kind[i] !== kind) continue;
        const x = this.x[i];
        const y = this.y[i];
        if (x < L - pad || y < T - pad || x > L + W + pad || y > T + H + pad) continue;
        const k = this.life[i] / this.max[i];
        const age = this.max[i] - this.life[i];
        // Дым взрыва проявляется, пока горит шар, и тает медленнее к концу — редеет, расползаясь.
        const alpha = plume ? look.alpha * Math.min(1, age / PL.fadeIn) * Math.pow(k, 0.8) : look.alpha * (kind === K.Casing ? 1 : k);
        // Почти растаявший клуб не рисуем — большая заливка ради невидимого.
        if (alpha < 0.02) continue;
        ctx.globalAlpha = alpha;
        const sx = (x - L) * s;
        const sy = (y - T) * s;
        if (sprites) {
          const z = Math.max(1, this.size[i] * s * P.puff.scale);
          const a = this.ang[i] + age * this.a2[i];
          const cs = Math.cos(a);
          const sn = Math.sin(a);
          ctx.setTransform(cs, sn, -sn, cs, sx, sy);
          ctx.drawImage(sprites.length > 1 ? sprites[variantOf(this.ang[i])] : sprites[0], -z, -z, z * 2, z * 2);
        } else if (streak) {
          const len = 0.028;
          ctx.lineWidth = Math.max(1, this.size[i] * s);
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx - this.vx[i] * len * s, sy - this.vy[i] * len * s);
          ctx.stroke();
        } else if (flame) this.drawFlame(ctx, i, sx, sy, s, k, kind === K.MuzzlePulse, look.color);
        else if (flash) drawGlow(ctx, glowSprite(FLASH_RGB), sx, sy, Math.max(1, this.size[i] * s * 2));
        else if (kind === K.Casing) this.drawCasing(ctx, i, sx, sy, s);
        else if (kind === K.Debris) {
          // Обломок взрыва (a1 — подлёт) летит дугой: вид ¾ — вверх по экрану.
          const z = Math.max(1, this.size[i] * s);
          const lift = this.a1[i] > 0 ? Math.sin(Math.PI * (1 - k)) * this.a1[i] * s : 0;
          ctx.fillRect(sx - z / 2, sy - z / 2 - lift, z, z);
        } else {
          ctx.beginPath();
          ctx.arc(sx, sy, Math.max(0.6, this.size[i] * s), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (sprites) ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (add) ctx.globalCompositeOperation = 'source-over';
    }
  }

  /**
   * Ударные волны: широкая светлая полоса сжатого воздуха, тёмный край за ней (как преломление — земля «плывёт») и
   * яркая кромка; к краю бледнеют. Светошумовая — белая, без тёмного края.
   */
  private drawWaves(ctx: CanvasRenderingContext2D, v: View): void {
    const B = P.blast;
    const s = v.scale;
    for (const wv of this.waves) {
      const k = wv.t / wv.life;
      const rad = waveFront(wv, k) * s;
      if (rad < 1) continue;
      const sx = (wv.x - v.left) * s;
      const sy = (wv.y - v.top) * s;
      if (sx < -rad || sy < -rad || sx > v.width + rad || sy > v.height + rad) continue;
      const fade = Math.pow(1 - k, 1.2);
      const band = Math.max(2, wv.r * 0.14 * s * (1 - 0.5 * k));
      ctx.strokeStyle = B.waveEdge;
      ctx.globalAlpha = 0.16 * fade;
      ctx.lineWidth = band;
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(1, rad - band / 2), 0, Math.PI * 2);
      ctx.stroke();
      if (!wv.white) {
        ctx.strokeStyle = B.waveShade;
        ctx.globalAlpha = 0.22 * fade;
        ctx.lineWidth = Math.max(1, 2.2 * s);
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(1, rad - band - 1.1 * s), 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = B.waveEdge;
      }
      ctx.globalAlpha = 0.7 * fade;
      ctx.lineWidth = Math.max(1, 1.4 * s);
      ctx.beginPath();
      ctx.arc(sx, sy, rad, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  /**
   * Язык пламени у ствола: два лепестка вперёд (каждый выстрел — свой), боковые струи дульного тормоза, светлое ядро.
   * Рисуется в местных координатах выстрела (setTransform) — без save/restore.
   */
  private drawFlame(ctx: CanvasRenderingContext2D, i: number, sx: number, sy: number, s: number, k: number, pulse: boolean, color: string): void {
    const a = this.ang[i];
    const cs = Math.cos(a);
    const sn = Math.sin(a);
    // Пламя вытягивается в первый миг и опадает к концу.
    const z = this.size[i] * s * (0.7 + 0.3 * k);
    const len = z * this.a1[i];
    const wd = z * this.a2[i];
    const jets = z * this.a3[i];
    ctx.setTransform(cs, sn, -sn, cs, sx, sy);
    ctx.fillStyle = color;
    this.flamePath(ctx, len, wd, jets);
    ctx.fill();
    ctx.globalAlpha = Math.min(1, 1.25 * k);
    ctx.fillStyle = pulse ? P.colors.muzzlePulseCore : P.colors.muzzleCore;
    const c = P.muzzleCoreMul;
    this.flamePath(ctx, len * c, wd * c, jets * c);
    ctx.fill();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  private flamePath(ctx: CanvasRenderingContext2D, len: number, wd: number, jets: number): void {
    ctx.beginPath();
    ctx.moveTo(FLAME[0][0] * len, FLAME[0][1] * wd);
    for (let p = 1; p < FLAME.length; p++) ctx.lineTo(FLAME[p][0] * len, FLAME[p][1] * wd);
    ctx.closePath();
    if (jets > 0) {
      // Струи тормоза: узкие клинья в стороны и чуть вперёд.
      const b = wd * 0.28;
      ctx.moveTo(0.02 * len, b);
      ctx.lineTo(0.22 * jets, jets);
      ctx.lineTo(0.12 * len, b * 0.4);
      ctx.closePath();
      ctx.moveTo(0.02 * len, -b);
      ctx.lineTo(0.22 * jets, -jets);
      ctx.lineTo(0.12 * len, -b * 0.4);
      ctx.closePath();
    }
  }

  /** Гильза в полёте: дугой (подлёт по синусу), кувыркаясь, — тем же прямоугольником, что ляжет на землю. */
  private drawCasing(ctx: CanvasRenderingContext2D, i: number, sx: number, sy: number, s: number): void {
    const q = 1 - this.life[i] / this.max[i];
    const lift = Math.sin(Math.PI * q) * this.a1[i] * s;
    const a = this.ang[i] + (this.max[i] - this.life[i]) * this.a2[i];
    const cs = Math.cos(a);
    const sn = Math.sin(a);
    ctx.setTransform(cs, sn, -sn, cs, sx, sy - lift);
    drawShell(ctx, SHELL_GUNS[this.a3[i]], s);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Вспышки-блики сложением: мягкие пятна, звёзды лучей, дуги энергощита. */
  private drawFlares(ctx: CanvasRenderingContext2D, v: View): void {
    if (this.flareCount === 0) return;
    const s = v.scale;
    const L = v.left;
    const T = v.top;
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < this.flareCount; i++) {
      const fl = this.flares[i];
      const sx = (fl.x - L) * s;
      const sy = (fl.y - T) * s;
      const rr = fl.r * s;
      if (sx < -rr * 2 || sy < -rr * 2 || sx > v.width + rr * 2 || sy > v.height + rr * 2) continue;
      const q = fl.t / fl.life;
      const fade = 1 - q;
      if (fl.kind === F.Glow) {
        ctx.globalAlpha = fl.alpha * fade;
        drawGlow(ctx, glowSprite(fl.rgb), sx, sy, rr * (0.8 + 0.2 * fade));
      } else if (fl.kind === F.Ball) {
        // Клуб огненного шара: быстро вспухает, всплывает (вид ¾) и гаснет.
        const g = 1 - Math.pow(1 - q, 3);
        ctx.globalAlpha = fl.alpha * Math.pow(fade, 1.6);
        // Белое горячее ядро — только у клуба-ядра; остальные — ровный огонь (иначе семь клубов сливаются в белое).
        drawGlow(ctx, glowSprite(fl.rgb, fl.rgb === P.blast.core), sx, sy - fl.rise * s * g, rr * (0.3 + 0.7 * g));
      } else if (fl.kind === F.Star) {
        // Звезда: длинный луч вдоль, короткий поперёк, оба тают и укорачиваются; в середине — пятно.
        ctx.globalAlpha = fl.alpha * fade;
        drawGlow(ctx, glowSprite(fl.rgb), sx, sy, rr * 0.55);
        const len = rr * (0.55 + 0.45 * fade);
        const w = Math.max(0.8, 1.3 * s * fade);
        const cs = Math.cos(fl.ang);
        const sn = Math.sin(fl.ang);
        ctx.fillStyle = fl.style;
        ctx.setTransform(cs, sn, -sn, cs, sx, sy);
        ctx.beginPath();
        ctx.moveTo(-len, 0);
        ctx.lineTo(0, w);
        ctx.lineTo(len, 0);
        ctx.lineTo(0, -w);
        ctx.closePath();
        ctx.moveTo(0, -len * 0.6);
        ctx.lineTo(w, 0);
        ctx.lineTo(0, len * 0.6);
        ctx.lineTo(-w, 0);
        ctx.closePath();
        ctx.fill();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      } else {
        // Энергощит: дуга из сегментов-панелей вокруг тела там, куда ударила пуля, расходится и гаснет.
        const R = P.ricochet;
        const rad = rr * (1 + 0.22 * q);
        const segs = 5;
        const span = (R.arc * 2) / segs;
        const gap = span * 0.12;
        ctx.strokeStyle = fl.style;
        ctx.lineCap = 'butt';
        ctx.globalAlpha = fl.alpha * fade * 0.85;
        ctx.lineWidth = Math.max(1, (1.7 * fade + 0.4) * s);
        ctx.beginPath();
        for (let k = 0; k < segs; k++) {
          // Средние панели ярче и толще: дуга сходит на нет к краям.
          const a0 = fl.ang - R.arc + k * span + gap;
          ctx.moveTo(sx + Math.cos(a0) * rad, sy + Math.sin(a0) * rad);
          ctx.arc(sx, sy, rad, a0, a0 + span - gap * 2);
        }
        ctx.stroke();
        ctx.globalAlpha = fl.alpha * fade * 0.45;
        ctx.lineWidth = Math.max(1, 1.2 * s);
        ctx.beginPath();
        ctx.arc(sx, sy, rad + 2.2 * s, fl.ang - R.arc * 0.6, fl.ang + R.arc * 0.6);
        ctx.stroke();
        ctx.lineCap = 'round';
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  /** Поверх тумана: отсвет взрывов и дымовые завесы (облако видно и снаружи). */
  drawOver(ctx: CanvasRenderingContext2D, v: View, combat: CombatSystem): void {
    const s = v.scale;
    // Отсвет — мягким пятном сложением (без резкого края).
    if (this.lights.length) {
      const glow = glowSprite(P.light, false);
      ctx.globalCompositeOperation = 'lighter';
      for (const g of this.lights) {
        const k = g.t / g.life;
        ctx.globalAlpha = 0.55 * (1 - k);
        drawGlow(ctx, glow, (g.x - v.left) * s, (g.y - v.top) * s, g.r * 1.1 * s);
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    // Дым: клубы по кругу облака, медленно дрейфуют; растёт за grow с, тает в последние 3 с.
    const now = combat.now;
    const S = GRENADE.smoke;
    ctx.fillStyle = `rgb(${P.smokeCloud})`;
    for (const c of combat.smokes) {
      const age = now - c.born;
      const grow = Math.min(1, age / S.grow);
      const fade = Math.min(1, (c.until - now) / 3);
      const x0 = (c.x - v.left) * s;
      const y0 = (c.y - v.top) * s;
      if (x0 < -c.r * 2 * s || y0 < -c.r * 2 * s || x0 > v.width + c.r * 2 * s || y0 > v.height + c.r * 2 * s) continue;
      for (let k = 0; k < P.smokePuffs; k++) {
        const a = k * 2.399 + age * 0.08 * (k % 2 ? 1 : -1);
        const d = c.r * grow * (0.15 + 0.7 * ((k * 37) % 100) / 100);
        const rr = c.r * grow * (0.38 + 0.2 * ((k * 53) % 100) / 100);
        ctx.globalAlpha = 0.55 * fade;
        ctx.beginPath();
        ctx.arc(x0 + Math.cos(a) * d * s, y0 + Math.sin(a) * d * s, rr * s, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  /** Вспышка ранения и маркер попадания у прицела (экранные координаты). */
  drawHud(ctx: CanvasRenderingContext2D, v: View, mx: number | null, my: number | null, dpr: number): void {
    if (this.hurt > 0.02) {
      ctx.fillStyle = `rgba(${P.hurtFlash},${(this.hurt * 0.28).toFixed(3)})`;
      ctx.fillRect(0, 0, v.width, v.height);
    }
    if (this.marker > 0 && mx !== null && my !== null) {
      const k = this.marker / P.markerTime;
      const a = 4 * dpr;
      const b = (9 + 3 * (1 - k)) * dpr;
      ctx.strokeStyle = this.markerDeflect ? P.markerDeflect : this.markerKill ? P.markerKill : P.marker;
      ctx.globalAlpha = Math.min(1, k * 1.5);
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      if (this.markerDeflect) {
        // Отскочило от брони: короткие засечки и кольцо — «не пробил».
        const c = (6 + 3 * (1 - k)) * dpr;
        for (const [sx, sy] of DIAG) {
          ctx.moveTo(mx + sx * c, my + sy * c);
          ctx.lineTo(mx + sx * (c + 4 * dpr), my + sy * (c + 4 * dpr));
        }
        ctx.moveTo(mx + a, my);
        ctx.arc(mx, my, a, 0, Math.PI * 2);
      } else {
        for (const [sx, sy] of DIAG) {
          ctx.moveTo(mx + sx * a, my + sy * a);
          ctx.lineTo(mx + sx * b, my + sy * b);
        }
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
}

const DIAG: readonly [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
