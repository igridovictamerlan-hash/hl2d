/**
 * Боевые позы пешки (docs/rendering.md «Боевые позы»): присед пружиной, шаг вприсядку, стойка, выпад с поворотом плеч, отдача,
 * попадание, рывок. Только картинка: читает персонажа, хранит лишь ход приседа и время последнего выстрела и рывка.
 */
import type { Character } from '../Character';
import { attackPhase } from '../meleePose';
import type { PawnAnim } from '../poses';
import { VIEW_DIR, VIEW_TURN, viewOf } from '../gait';
import { stretched } from '../dashPose';
import { PAWN } from '../../config/pawns';
import { IMPACT } from '../../config/impact';
import { STANCE } from '../../config/stance';
import { MARTIAL } from '../../config/martial';
import { HAUL } from '../../config/haul';
import { haulOf } from '../haul';
import { CUSTODY } from '../../config/cuffs';
import { fitting, heldBy, lowOf, shoveOf } from '../custody';
import { breathing } from './pixelPawn';
import { legsPose, type JointLegs } from './jointLegs';

export interface CombatPose {
  /** Ноги; '' — обычные (стоит, шаг, бег). */
  legs: JointLegs | 'slide' | '';
  frame: number;
  hunch: number;
  /** Корпус ниже ногами ещё на столько пикселей (шаг во время вставания, стойка на ходу). */
  sink: number;
  /** Плечи повёрнуты от взгляда, рад (удар). */
  twist: number;
  /** Сдвиг всей пешки, px мира, и добавка к крену, рад. */
  dx: number;
  dy: number;
  lean: number;
  /** Сторона ног из восьми, если не как у корпуса (рывок вбок); −1 — как обычно. */
  legView: number;
  /** Повернулся всем телом (вертушка, бросок): сторона из восьми; −1 — куда смотрит. */
  view: number;
}

interface State {
  t: number;
  low: number;
  v: number;
  recoil: number;
  shot: number;
  dash: boolean;
  dashEnd: number;
  /** На коленях в наручниках: 0 — стоит, 1 — опустился. */
  knees: number;
}

const EIGHTH = Math.PI / 4;
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const OUT: CombatPose = { legs: '', frame: 0, hunch: 0, sink: 0, twist: 0, dx: 0, dy: 0, lean: 0, legView: -1, view: -1 };

export class CombatPoses {
  private readonly states = new WeakMap<Character, State>();

  /** Поза на этот кадр (общий объект — до следующего вызова). Звать раз в кадр. */
  update(c: Character, an: PawnAnim, walking: boolean, running: boolean, now: number): CombatPose {
    const o = OUT;
    o.legs = '';
    o.frame = o.hunch = o.sink = o.twist = o.dx = o.dy = o.lean = 0;
    o.legView = o.view = -1;
    let s = this.states.get(c);
    if (!s) {
      s = { t: -1e9, low: 0, v: 0, recoil: c.recoil, shot: -1e9, dash: false, dashEnd: -1e9, knees: c.kneeling ? 1 : 0 };
      this.states.set(c, s);
    }
    const busy = an.kind === 'busy';
    const kneel = !!c.weapon || c.kneelUntil > now || busy || (c.actLow && c.actUntil > now);
    const gone = now - s.t;
    s.knees = gone < 0 || gone > 1 ? (c.kneeling ? 1 : 0) : Math.max(0, Math.min(1, s.knees + ((c.kneeling ? 1 : -1) * gone) / CUSTODY.kneel));
    this.sinkLow(s, (c.crouch || c.kneelUntil > now || busy) && an.kind !== 'sit' ? 1 : 0, now);
    if (c.recoil > s.recoil + STANCE.shot.jump) s.shot = now;
    s.recoil = c.recoil;
    if (s.dash && !c.dash) s.dashEnd = now;
    s.dash = c.dash?.kind === 'dash';
    if (an.kind === 'sit') return o;
    if (c.dash) {
      this.dash(c, s, o);
      return o;
    }

    // Тащит раненого: пятится, согнувшись, всем весом назад; с волокушей — идёт как обычно, чуть подавшись вперёд.
    const haul = haulOf(c);
    if (haul === 'drag') {
      const face = c.view * EIGHTH;
      o.legs = 'haul';
      o.frame = walking ? 0 : STANCE.haul.frames;
      o.hunch = STANCE.haul.hunch;
      const step = walking ? Math.abs(Math.sin((c.stride / STANCE.haul.cycle) * Math.PI * 2)) : 0;
      o.lean = -Math.cos(face) * (HAUL.lean + HAUL.sway * step);
      o.dx = -Math.cos(face) * step * 0.6;
      o.dy = -Math.sin(face) * step * 0.4;
      return o;
    }
    if (haul === 'litter') {
      o.hunch = HAUL.litterHunch;
      return o;
    }
    // В наручниках: на коленях — ждёт; ведут — семенит, согнувшись, от толчка подаётся вперёд; стоит — понурился.
    if (s.knees > 0 && !walking) {
      o.legs = 'kneel';
      o.frame = s.knees >= 1 ? 0 : Math.max(1, Math.min(3, Math.round(s.knees * 4)));
      o.hunch = legsPose('kneel', o.frame).hunch;
      return o;
    }
    if (c.bound > 0) {
      const by = c.law.handler;
      const push = walking && by && heldBy(by) === c ? shoveOf(c, now) : 0;
      if (walking) o.legs = 'led';
      o.hunch = walking ? CUSTODY.hunch + Math.round(push * CUSTODY.push.hunch) : CUSTODY.hunch - 1;
      this.shoved(c, push, o);
      return o;
    }
    const fit = fitting(c);
    if (fit && !walking) {
      if (lowOf(fit, now) > 0) o.legs = 'crouch';
      o.hunch = 2;
      return o;
    }
    const led = heldBy(c);
    if (led && walking) this.shoved(c, shoveOf(led, now) * 0.5, o);

    const level = Math.round(s.low * 4);
    const hit = this.hit(c, now);
    const kick = now - s.shot < STANCE.shot.kick ? 1 : 0;
    const danger = c.suppress > STANCE.shot.cower;
    if (level > 0) {
      if (walking && level >= 2) {
        const S = STANCE.sneak;
        o.legs = 'sneak';
        o.sink = Math.min(1, level - S.drop);
        o.hunch = c.aiming || c.gunHot > 0 ? S.aimed : S.hunch;
      } else if (walking) o.sink = level;
      else {
        o.legs = kneel ? 'crouch' : 'squat';
        o.frame = level === 4 ? 0 : Math.min(5, level);
        o.hunch = legsPose(o.legs, o.frame).hunch;
        if (level === 4 && STANCE.low.breathe && !(c.aiming || c.gunHot > 0) && breathing(now, c.id)) o.sink = 1;
      }
      if (danger && !walking) o.hunch++;
      o.hunch += hit.hunch - kick;
      return o;
    }

    if (this.kip(c, now, o) || this.evade(c, now, o) || this.strike(c, now, o)) return o;
    const face = c.view * EIGHTH;
    if (hit.on) {
      o.hunch = walking ? Math.sign(hit.hunch) : hit.hunch;
      if (!walking) {
        o.legs = 'reel';
        o.frame = hit.hunch > 0 ? 2 : hit.k > STANCE.hit.even ? 1 : 0;
        o.hunch = legsPose('reel', o.frame).hunch;
      }
      return o;
    }
    if (c.melee.engaged || c.melee.block) {
      const f = c.melee.block ? 2 : Math.sin(now * STANCE.guard.bounce + c.id * 1.9) > 0 ? 1 : 0;
      o.hunch = legsPose('guard', f).hunch;
      if (c.stamina < STANCE.guard.tired && !c.melee.block) o.hunch += 1;
      if (walking) o.sink = 1;
      else {
        o.legs = 'guard';
        o.frame = f;
      }
      return o;
    }
    const ready = !!c.weapon && (c.aiming || c.gunHot > 0);
    if (walking) {
      if (danger) o.hunch = STANCE.shot.run;
      else if (ready && !running) o.hunch = 1 - kick;
      return o;
    }
    if (now - s.dashEnd < STANCE.dash.settle) {
      o.legs = 'leap';
      o.frame = 3;
      return o;
    }
    if (ready || (danger && c.weapon)) {
      o.legs = 'brace';
      o.frame = kick ? 1 : danger ? 2 : 0;
      o.hunch = legsPose('brace', o.frame).hunch;
      // Отдача толкает назад — чуть, всем телом.
      if (kick) {
        o.dx = -Math.cos(face) * 0.5;
        o.dy = -Math.sin(face) * 0.3;
      }
    }
    return o;
  }

  /** Присед — пружина с небольшим перелётом: сел — просел и поднялся. Не видели — сразу готовая поза. */
  /** Подался вперёд по ходу от толчка k. */
  private shoved(c: Character, k: number, o: CombatPose): void {
    if (k <= 0) return;
    const a = c.view * EIGHTH;
    o.dx = Math.cos(a) * k * CUSTODY.push.step;
    o.dy = Math.sin(a) * k * CUSTODY.push.step;
  }

  private sinkLow(s: State, target: number, now: number): void {
    const W = STANCE.low;
    const dt = now - s.t;
    s.t = now;
    if (dt > W.snap || dt < 0) {
      s.low = target;
      s.v = 0;
      return;
    }
    const n = Math.max(1, Math.ceil(dt / 0.02));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      s.v += (W.rate * W.rate * (target - s.low) - 2 * W.damp * W.rate * s.v) * h;
      s.low += s.v * h;
    }
    // Вставая, выше роста не подпрыгивает.
    if (target === 0 && s.low < 0) s.low = s.v = 0;
    if (Math.abs(s.low - target) < 0.004 && Math.abs(s.v) < 0.05) {
      s.low = target;
      s.v = 0;
    }
  }

  /** Последнее попадание — удар или пуля: on — ещё держит, k — доля времени, hunch — откинуло (минус) или бросило вперёд. */
  private hit(c: Character, now: number): { on: boolean; k: number; hunch: number } {
    const H = STANCE.hit;
    HIT.on = false;
    HIT.k = 1;
    HIT.hunch = 0;
    const m = c.melee;
    const blow = m.struckAt >= c.lastHurt - 0.01;
    const at = blow ? m.struckAt : c.lastHurt;
    const pow = blow ? m.struckPow : Math.min(1, c.hurtPower / IMPACT.look.pushDamage);
    const len = H.time + H.power * pow;
    const t = now - at;
    if (t < 0 || t >= len || pow < H.min) return HIT;
    HIT.on = true;
    HIT.k = t / len;
    // Направление удара против взгляда — пришёл спереди.
    const back = Math.cos((blow ? m.struckAng : c.hurtAng) - c.view * EIGHTH) < 0.2;
    const early = HIT.k < H.even;
    HIT.hunch = m.block ? (early ? -1 : 0) : back ? (early ? -2 : -1) : early ? 2 : 1;
    return HIT;
  }

  /** Бьёт или бросает: замах — вес назад, выпад, возврат в стойку. */
  private strike(c: Character, now: number, o: CombatPose): boolean {
    const S = STANCE.strike;
    const p = attackPhase(c, now);
    let u = 0;
    let e = 0;
    let ang = c.facing;
    if (p) {
      const a = c.melee.attack!;
      if (a.strike.pose) return this.kick(c, now, o);
      u = p.u;
      e = now < a.at ? -Math.abs(p.u) : a.strike.motion === 'thrust' ? p.e : Math.max(0, 1 - (now - a.at) / Math.max(0.01, a.end - a.at));
      o.twist = S.twist * (a.strike.motion === 'thrust' ? -a.strike.hand * p.e : a.strike.side * u);
      o.frame = now < a.at ? 0 : now - a.at < (a.end - a.at) * S.back ? 1 : 2;
      o.hunch = legsPose('lunge', o.frame).hunch - (o.frame === 1 && a.strike.motion === 'slash' ? 1 : 0);
    } else {
      const A = PAWN.anim;
      const sp = (now - c.strikeAt) / A.strike.time;
      const tp = (now - c.throwAt) / A.throw.time;
      const t = sp >= 0 && sp < 1 ? sp : tp >= 0 && tp < 1 ? tp : -1;
      if (t < 0) return false;
      const w = t === tp ? A.throw.release : A.strike.windup;
      ang = t === tp ? c.throwAng : c.strikeAng;
      o.frame = t < w ? 0 : t < 0.8 ? 1 : 2;
      e = t < w ? -t / w : 1 - (t - w) / (1 - w);
      o.hunch = legsPose('lunge', o.frame).hunch;
    }
    o.legs = 'lunge';
    const k = e < 0 ? e * S.pull : e * S.step;
    o.dx = Math.cos(ang) * k;
    o.dy = Math.sin(ang) * k * 0.6 - (p ? this.hop(c, now) : 0);
    return true;
  }

  /** Удар в прыжке: оторвался от земли к концу замаха, приземлился в начале отхода. */
  private hop(c: Character, now: number): number {
    const a = c.melee.attack!;
    if (!a.strike.hop) return 0;
    const from = a.start + (a.at - a.start) * 0.4;
    const k = (now - from) / (a.at + Math.min(0.14, (a.end - a.at) * 0.5) - from);
    return k > 0 && k < 1 ? a.strike.hop * Math.sin(Math.PI * k) : 0;
  }

  /** Удар ногой, коленом, лбом, захват и бросок (config/martial.ts): позы — STANCE.poses.kick. */
  private kick(c: Character, now: number, o: CombatPose): boolean {
    const K = STANCE.kick;
    const a = c.melee.attack!;
    const s = a.strike;
    const kind = s.pose!;
    const set = (legs: JointLegs, frame: number): void => {
      o.legs = legs;
      o.frame = frame;
      o.hunch = legsPose(legs, frame).hunch;
    };
    const w = now < a.at ? clamp01((now - a.start) / Math.max(0.01, a.at - a.start)) : 1;
    const t = now - a.at;
    let step = 0;
    if (kind === 'throw') {
      const f = a.aim?.melee.flight ?? null;
      if (w < 1) {
        // Нырнул к сопернику, руки вперёд.
        set('lunge', w < 0.45 ? 0 : 1);
        step = w * 0.7;
      } else if (f && f.by === c) {
        // Тело летит — бросающий поворачивается за ним.
        set('kick', 7);
        o.view = viewOf(Math.atan2(a.aim!.y - c.y, a.aim!.x - c.x), c.view, 0);
      } else set(t < K.hold ? 'kick' : 'guard', t < K.hold ? 7 : 1);
    } else if (kind === 'butt') {
      set('lunge', w < 1 ? 0 : t < K.hold ? 1 : 2);
      o.hunch = w < 1 ? -3 : t < K.hold ? 5 : 1;
      step = w < 1 ? -0.4 * w : t < K.hold ? 1 : 0;
    } else {
      const low = kind === 'sweep';
      if (w < 1) {
        if (s.spin && w < K.spin) {
          set('kick', 10);
          o.view = (((c.view + s.spin * Math.round((w / K.spin) * 8 * (s.turns ?? 1))) % 8) + 8) % 8;
        } else if (low) set('kick', 8);
        else if (w < K.chamber && !s.spin) set('lunge', 0);
        else set('kick', 0);
        step = -0.3 * w;
      } else if (t < K.hold) {
        set('kick', K.frame[kind]);
        step = 1;
      } else {
        const back = (a.end - a.at - K.hold) * 0.4;
        if (t < K.hold + back) set('kick', low ? 8 : 0);
        else set('guard', 1);
      }
      // К нам и от нас нога не видна — бьёт, развернувшись боком.
      if (o.legs === 'kick' && o.view < 0 && VIEW_TURN[c.view] === 0 && VIEW_DIR[c.view] !== 'E' && VIEW_DIR[c.view] !== 'W') o.view = (c.view + (c.id % 2 ? 1 : 7)) % 8;
    }
    o.dx = Math.cos(c.facing) * step * K.step;
    o.dy = Math.sin(c.facing) * step * K.step * 0.6 - this.hop(c, now);
    return true;
  }

  /** Уклон: отклонился назад или нырнул под руку, корпус в сторону. */
  private evade(c: Character, now: number, o: CombatPose): boolean {
    const m = c.melee;
    if (m.evade <= now) return false;
    const K = STANCE.kick;
    const u = Math.sin(Math.PI * clamp01((now - m.evadeAt) / Math.max(0.01, m.evade - m.evadeAt)));
    const f = m.evadeSide > 0 ? 9 : 8;
    o.legs = 'kick';
    o.frame = f;
    o.hunch = legsPose('kick', f).hunch;
    o.lean = K.tilt * u * m.evadeSide * (Math.sin(c.facing) >= 0 ? -1 : 1);
    o.dx = -Math.sin(c.facing) * m.evadeSide * K.slip * u - Math.cos(c.facing) * (f === 9 ? 1.6 : 0) * u;
    o.dy = (Math.cos(c.facing) * m.evadeSide * K.slip * u - Math.sin(c.facing) * (f === 9 ? 1.6 : 0) * u) * 0.6;
    return true;
  }

  /** Вскочил разгибом (мастер): из положения лёжа — прыжком на ноги. */
  private kip(c: Character, now: number, o: CombatPose): boolean {
    const k = (now - c.melee.kipAt) / MARTIAL.fell.kipTime;
    if (k < 0 || k >= 1) return false;
    o.legs = 'leap';
    o.frame = k < 0.25 ? 0 : k < 0.7 ? 1 : 2;
    o.hunch = legsPose('leap', o.frame).hunch - (k < 0.7 ? 3 : 0);
    o.dy = -STANCE.kick.kip * Math.sin(Math.PI * k);
    return true;
  }

  /** Рывок, подкат и нырок (пока не вытянут): по ходу приёма. */
  private dash(c: Character, s: State, o: CombatPose): void {
    const d = c.dash!;
    if (d.kind === 'dash') {
      const D = STANCE.dash;
      const p = clamp01(d.t / d.time);
      const stage = p < D.push ? 0 : p < D.fly ? 1 : 2;
      const along = Math.cos(d.ang - c.view * EIGHTH);
      const back = along < -0.4;
      o.legs = 'leap';
      o.frame = stage + (back ? 4 : 0);
      o.hunch = along > 0.6 || back ? legsPose('leap', o.frame).hunch : stage === 1 ? 1 : 0;
      if (!back && along <= 0.6) o.legView = viewOf(d.ang, 0, 0);
      if (stage === 1) o.dy = -D.hop * Math.sin((Math.PI * (p - D.push)) / (D.fly - D.push));
      return;
    }
    // Дальше остаётся присев — без повторного приседания.
    s.low = 1;
    s.v = 0;
    if (d.kind === 'slide') {
      const D = STANCE.slide;
      const end = d.time + d.rest;
      if (d.t < D.enter) {
        o.legs = 'leap';
        o.frame = 2;
      } else if (d.t > end - D.exit) {
        o.legs = 'crouch';
        o.frame = 5;
        o.hunch = 2;
      } else o.legs = 'slide';
      return;
    }
    if (!stretched(c) && d.t < d.time) {
      o.legs = 'leap';
      o.hunch = 3;
      o.lean = Math.sign(Math.round(d.dx * 2)) * 0.2;
      return;
    }
    o.legs = 'crouch';
    o.frame = 5;
    o.hunch = 3;
  }
}
const HIT = { on: false, k: 1, hunch: 0 };

/** Плечи повёрнуты на twist: сторона из восьми, если рисунок спереди (сзади) тот же; иначе — как смотрит. */
export function twisted(view: number, twist: number): number {
  if (!twist) return view;
  const v = viewOf(view * EIGHTH + twist, view, 0);
  return VIEW_DIR[v] === VIEW_DIR[view] && VIEW_TURN[v] !== VIEW_TURN[view] ? v : view;
}
