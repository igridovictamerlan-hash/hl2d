/**
 * Стойка стоящего без дела (config/rest.ts, docs/rendering.md «Стоят — живые»): прислонился к стене или столбу, опёрся на
 * прилавок, а без опоры — вес на одной ноге, руки сложены или в карманах, оглядывается, изредка жест. Только картинка: сдвиг
 * к опоре, наклон, ноги, руки и поворот головы; опору ищет world/supports.ts, выбор — по id и времени, без Rng мира.
 */
import type { Character } from '../Character';
import type { Hand } from './pixelPawn';
import { VIEW_DIR, VIEW_TURN, isWalking } from '../gait';
import { REST, type RestArms, type RestLegs } from '../../config/rest';
import { CROUCH } from '../../config/tactics';
import { PIXEL } from '../../config/pixelPawns';
import { hash01 } from '../../core/rng';
import type { Support, Supports } from '../../world/supports';

export type RestKind = 'free' | 'back' | 'side' | 'front';
/** Рука: кисть и локоть — середины в координатах силуэта; hide — кисть не видна (карман, за спиной), dim — рука под другой. */
interface Arm { x: number; y: number; ex: number; ey: number; hide: boolean; dim: boolean }
type Pair = readonly [Arm, Arm];

/** Что добавить к кадру пешки. */
export interface Rest {
  kind: RestKind;
  /** Доля расслабленности 0..1 (подошёл к опоре — отошёл). */
  amt: number;
  /** Сдвиг к опоре на экране, px мира. */
  dx: number;
  dy: number;
  lean: number;
  /** Корпус ниже ногами (навалился на прилавок) и вбок от ног (вес на одной), пиксели силуэта. */
  sink: number;
  sway: number;
  legs: RestLegs;
  /** Поворот головы: −1 — к западу, 1 — к востоку (в профиль 1 — к нам). */
  look: number;
  /** Стоит за прилавком: ниже этой строки силуэта ничего не видно; null — видно всё. */
  cut: number | null;
}

interface State extends Rest {
  x: number;
  y: number;
  view: number;
  since: number;
  t: number;
  probe: number;
  sup: Support | null;
  tense: boolean;
  /** Куда сдвинут при полной позе. */
  tx: number;
  ty: number;
}

const W0 = 2 * PIXEL.cx + 1;
const arm = (x: number, y: number, ex: number, ey: number, hide = false, dim = false): Arm => ({ x, y, ex, ey, hide, dim });
/** Руки спереди: [слева на экране, справа]. */
const FRONT: Record<RestArms, Pair> = {
  sides: [arm(6, 24, 6, 19.5), arm(18, 24, 18, 19.5)],
  folded: [arm(15, 19, 5.5, 20), arm(9, 20.6, 18.5, 20.6, true, true)],
  pockets: [arm(7.2, 22.6, 4.8, 19, true), arm(16.8, 22.6, 19.2, 19, true)],
  pocket: [arm(6, 24, 6, 19.5), arm(16.8, 22.6, 19.2, 19, true)],
  behind: [arm(6.2, 21.5, 5.2, 18.5, true), arm(17.8, 21.5, 18.8, 18.5, true)],
  hips: [arm(7.2, 22, 3, 19), arm(16.8, 22, 21, 19)],
  hip: [arm(7.2, 22, 3, 19), arm(18, 24, 18, 19.5)],
  desk: [arm(5.5, 25, 4, 20), arm(18.5, 25, 20, 20)],
  elbows: [arm(12.6, 24.6, 5, 24), arm(11.4, 25.6, 19, 25, false, true)],
  wipe: [arm(5.5, 25, 4, 20), arm(15, 25.4, 19.4, 20.6)],
};
/** Сзади: руки перед собой закрыты корпусом (видны локти), за спиной — на виду. */
const BACK: Partial<Record<RestArms, Pair>> = {
  behind: [arm(11, 22.4, 5, 20), arm(13, 22.4, 19, 20)],
  desk: [arm(8, 19, 4.4, 20.5), arm(16, 19, 19.6, 20.5)],
  elbows: [arm(9, 18, 3.8, 19), arm(15, 18, 20.2, 19)],
  wipe: [arm(8, 19, 4.4, 20.5), arm(16, 19, 19.6, 20.5)],
};
/** В профиль (лицом на восток): [ближняя, дальняя]. */
const SIDE: Record<RestArms, Pair> = {
  sides: [arm(12.5, 24, 12.5, 19.5), arm(13.5, 24, 13, 19.5, true, true)],
  folded: [arm(17, 19, 11.8, 20.6), arm(16, 20.6, 13.5, 20.6, true, true)],
  pockets: [arm(13, 23, 10.4, 19.4, true), arm(14.5, 23.6, 12, 19.8, true, true)],
  pocket: [arm(13, 23, 10.4, 19.4, true), arm(14, 24, 13.4, 19.5, true, true)],
  behind: [arm(8.4, 22.6, 10, 19.6), arm(9, 22.6, 11, 19.6, true, true)],
  hips: [arm(13.6, 22.6, 9.4, 19.6), arm(14, 22.6, 12, 19.6, true, true)],
  hip: [arm(13.6, 22.6, 9.4, 19.6), arm(13.5, 24, 13, 19.5, true, true)],
  desk: [arm(20, 22, 15.6, 20.4), arm(20.6, 21, 16.4, 19.4, false, true)],
  elbows: [arm(21, 20.4, 17, 21.8), arm(21.6, 19.6, 17.6, 21, false, true)],
  wipe: [arm(20.6, 22, 15.8, 20.6), arm(19.6, 21, 16, 19.4, false, true)],
};
type Gesture = (typeof REST.gesture.kinds)[number];
/** Жест: руки в его середине (null — рука остаётся, где была). */
const GESTURE: Record<Gesture, { front: [Arm | null, Arm | null]; side: [Arm | null, Arm | null] }> = {
  scratch: { front: [null, arm(16, 6.5, 21, 11)], side: [arm(12, 5.5, 16.5, 10.5), null] },
  watch: { front: [arm(11.5, 17.6, 5, 20), null], side: [arm(17.5, 16, 14, 20), null] },
  yawn: { front: [null, arm(12.6, 11.4, 18.8, 16.5)], side: [arm(16.6, 11, 15.4, 16.6), null] },
  stretch: { front: [arm(4, 5, 3.4, 10), arm(20, 5, 20.6, 10)], side: [arm(14.6, 4, 15, 9.6), arm(16, 4.4, 16, 10, false, true)] },
  rub: { front: [arm(11.4, 18.4, 5.4, 19.8), arm(13, 18.4, 18.6, 19.8)], side: [arm(18, 18, 13.6, 20.4), arm(18.6, 17.4, 14.6, 19.6, false, true)] },
};

/** Своё число 0..1 у пешки id в её k-й стойке. */
const roll = (id: number, k: number, salt: number): number => hash01(id, k, salt);
export function pick<K extends string>(list: readonly (readonly [K, number])[], u: number): K {
  let sum = 0;
  for (const [, w] of list) sum += w;
  let r = u * sum;
  for (const [k, w] of list) if ((r -= w) < 0) return k;
  return list[list.length - 1][0];
}
const ease = (t: number): number => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};
/** Сколько восьмых между сторонами: 0 — туда же, 4 — спиной. */
const apart = (a: number, b: number): number => {
  const d = Math.abs(a - b) % 8;
  return d > 4 ? 8 - d : d;
};

/** Можно ли стоять вольно: Легион — нет (стоит, как машина), дело в руках, тревога, задержан — нет. */
export function mayRest(c: Character, now: number): boolean {
  if (c.faction === 'ota' || c.asleep || c.seated || c.downed || c.crouch || c.trench || c.dash) return false;
  if (c.aiming || c.melee.engaged || c.melee.block || c.melee.attack || c.melee.ko > now || c.recoil > 0.02 || c.gunHot > 0) return false;
  if (c.reloadUntil > now || c.kneelUntil > now || c.stunUntil > now || c.bandageUntil > now || c.reviveUntil > now || c.plantUntil > now) return false;
  if (c.task || c.act || c.barPose || c.saluteUntil > now || c.law.phase !== 'none' || c.leading) return false;
  return !(c.isPlayer && c.weapon) && now - c.lastHurt > REST.after.hurt;
}
/** Прячется или бежит — не до поз (состояние мозга жителя; смотрим раз в пробу опоры). */
const TENSE: ReadonlySet<string> = new Set(['hide', 'shelter', 'panic', 'flee', 'stopped']);
const strict = (c: Character): boolean => c.faction === 'cp' && c.rank >= REST.strictRank;

/**
 * Как опереться на опору s, глядя в сторону view: спиной, плечом, руками — или никак. Прислонившись спиной к северной стене,
 * видно лицо; к южной — вид на затылок поверх крыши, так не стоят. Низкая опора — только перед собой.
 */
export function leanOn(s: Support, view: number): RestKind | null {
  const d = apart(view, s.side);
  if (s.low) return d <= 1 ? 'front' : null;
  if (s.side === 2) return null;
  if (s.post) return d === 2 || d === 3 ? 'side' : null;
  return d >= 3 ? 'back' : d === 2 ? 'side' : null;
}

export class RestPoses {
  /** Опоры карты; null — позы только свободные (листы, меню). */
  supports: Supports | null = null;
  private readonly states = new WeakMap<Character, State>();
  private readonly found: Support[] = [];
  private readonly hands: [Arm, Arm] = [arm(0, 0, 0, 0), arm(0, 0, 0, 0)];

  /** Поза на этот кадр; null — обычная. Звать раз в кадр: ведёт переходы по времени now. */
  update(c: Character, now: number): Rest | null {
    let s = this.states.get(c);
    const walking = isWalking(c) || Math.hypot(c.wantX, c.wantY) > CROUCH.npcStill;
    const ok = !walking && mayRest(c, now);
    if (!s) {
      s = { kind: 'free', amt: 0, dx: 0, dy: 0, lean: 0, sink: 0, sway: 0, legs: '', look: 0, cut: null, x: c.x, y: c.y, view: c.view, since: now, t: c.isPlayer ? now : -Infinity, probe: -1, sup: null, tense: false, tx: 0, ty: 0 };
      this.states.set(c, s);
    }
    // Впервые в кадре или долго за экраном — позу застаём готовой, без перехода.
    const dt = Math.min(10, Math.max(0, now - s.t));
    s.t = now;
    const wait = c.isPlayer ? REST.after.player : REST.after.npc[0] + roll(c.id, 0, 11) * (REST.after.npc[1] - REST.after.npc[0]);
    if (dt > 1.5) {
      s.since = ok ? now - wait - 1 : now;
      s.amt = ok ? 1 : 0;
      s.probe = -1;
    }
    if (ok && now > s.probe) s.tense = TENSE.has(c.brain?.stateName ?? '');
    if (!ok || s.tense) {
      s.since = now;
      if (s.tense && now > s.probe) s.probe = now + 2;
      s.amt = Math.max(0, s.amt - dt / REST.leave);
      this.place(s);
      return s.amt > 0 ? s : null;
    }
    // Подвинули или повернулся — опору ищем заново (и раз в пару секунд: карта меняется).
    if (s.view !== c.view || Math.hypot(c.x - s.x, c.y - s.y) > 1 || now > s.probe) {
      const before = s.sup;
      s.x = c.x;
      s.y = c.y;
      s.view = c.view;
      s.probe = now + 2;
      this.settle(s, c);
      if (!!before !== !!s.sup || (before && s.sup && before.side !== s.sup.side)) s.amt = Math.min(s.amt, 0.3);
    }
    if (now - s.since < wait) {
      s.amt = Math.max(0, s.amt - dt / REST.leave);
      this.place(s);
      return s.amt > 0 ? s : null;
    }
    s.amt = Math.min(1, s.amt + dt / REST.settle);
    const k = this.turn(c, now).k;
    const legs = pick(REST.legs[s.kind], roll(c.id, k, 23));
    // Скрестить ноги и упереться ступнёй в стену, стоя к стене боком или на посту, — вольность.
    s.legs = s.amt < 0.5 ? '' : legs;
    s.sway = s.legs === 'left' ? -1 : s.legs === 'right' ? 1 : 0;
    s.sink = s.kind === 'front' && s.amt > 0.5 ? (this.arms(c, s, k) === 'elbows' ? 3 : 1) : 0;
    s.look = s.amt < 0.5 ? 0 : this.gaze(c, now);
    this.place(s);
    return s;
  }

  /** Поза, посчитанная update в этот кадр; стоит обычно — null. */
  at(c: Character): Rest | null {
    const s = this.states.get(c);
    return s && s.amt > 0 ? s : null;
  }

  /** Сдвиг пешки к опоре сейчас (px мира) — для подписей и облачков; нет — нули. */
  shift(c: Character): { dx: number; dy: number } {
    return this.states.get(c) ?? NONE;
  }

  /**
   * Руки: в hands кадра (координаты силуэта). busy — какая рука занята делом (сигарета, жест речи, рукоять) или null; обе у
   * оружия — звать незачем. Вернёт true — руки нарисовать поверх спины (сложены за спиной, вид сзади).
   */
  pushArms(c: Character, r: Rest, now: number, out: Hand[], busy: 'A' | 'B' | null, color: string): boolean {
    if (r.amt < 0.35) return false;
    const s = r as State;
    const { k, u, len } = this.turn(c, now);
    const dir = VIEW_DIR[c.view];
    const turn = VIEW_TURN[c.view];
    const side = dir === 'E' || dir === 'W';
    const cur = this.arms(c, s, k);
    const was = this.arms(c, s, k - 1);
    const table = (a: RestArms): Pair => (side ? SIDE[a] : (dir === 'N' ? BACK[a] : undefined) ?? FRONT[a]);
    // Одна рука занята — вторая не складывается с ней: в карман или на пояс.
    const solo = (a: RestArms): RestArms => (busy && (a === 'folded' || a === 'behind' || a === 'elbows' || a === 'wipe') ? 'pockets' : a);
    const from = table(solo(was));
    const to = table(solo(cur));
    const p = stepped(ease((u * len) / REST.blend), REST.steps.blend);
    const e = stepped(ease((r.amt - 0.35) / 0.65), REST.steps.blend);
    const rest = table('sides');
    const g = busy || c.weapon ? null : this.gesture(c, k, u * len, len);
    const gp = g ? stepped(g.p, REST.steps.gesture) : 0;
    for (let i = 0; i < 2; i++) {
      const id = i ? 'B' : 'A';
      if (busy === id) continue;
      const h = this.hands[i];
      blend(h, from[i], to[i], p);
      blend(h, rest[i], h, e);
      const over = g && (side ? GESTURE[g.kind].side : GESTURE[g.kind].front)[i];
      if (over && dir !== 'N') blend(h, h, over, gp);
      if (cur === 'wipe' && !side && i === 1 && p >= 1) h.x += stepped(Math.sin(now * 5 + c.id), REST.steps.sway) * 2.4;
      if (g?.kind === 'rub') h.x += Math.sign(Math.sin(now * 14 + i * Math.PI)) * 0.8 * gp;
      if (g?.kind === 'scratch' && over) h.y += Math.sign(Math.sin(now * 16)) * 0.7 * gp;
      const sh = side ? 0 : turn;
      const mx = dir === 'W' ? (x: number): number => W0 - x : (x: number): number => x + sh;
      out.push({ x: mx(h.x), y: h.y, color, arm: id, ex: mx(h.ex), ey: h.ey, hide: h.hide, dim: h.dim });
    }
    // Нижняя рука — первой: верхняя ложится поверх.
    if (out.length === 2 && out[1].dim && !out[0].dim) out.reverse();
    return dir === 'N' && cur === 'behind';
  }

  /** Тряпка в руке, пока протирает прилавок. */
  wiping(c: Character, r: Rest, now: number): boolean {
    return r.amt >= 1 && r.kind === 'front' && this.arms(c, r as State, this.turn(c, now).k) === 'wipe';
  }

  /** Номер стойки k, доля её срока u и срок len, с. */
  private turn(c: Character, now: number): { k: number; u: number; len: number } {
    const H = REST.hold;
    const len = H[0] + roll(c.id, 1, 7) * (H[1] - H[0]);
    const t = now / len + roll(c.id, 2, 7);
    const k = Math.floor(t);
    TURN.k = k;
    TURN.u = t - k;
    TURN.len = len;
    return TURN;
  }

  private arms(c: Character, s: State, k: number): RestArms {
    const A = REST.arms;
    const list = s.kind === 'front' ? (c.faction === 'cwu' || c.profession === 'barman' ? A.vendor : A.front) : s.kind === 'free' ? (strict(c) ? A.strict : A.free) : A[s.kind];
    return pick<RestArms>(list, roll(c.id, k, 41));
  }

  private gesture(c: Character, k: number, t: number, len: number): { kind: Gesture; p: number } | null {
    const G = REST.gesture;
    if (strict(c) || roll(c.id, k, 53) > G.chance) return null;
    const at = REST.blend + roll(c.id, k, 59) * Math.max(0, len - G.time - REST.blend * 2);
    const u = (t - at) / G.time;
    if (u <= 0 || u >= 1) return null;
    GEST.kind = G.kinds[Math.floor(roll(c.id, k, 61) * G.kinds.length) % G.kinds.length];
    GEST.p = ease(Math.min(u, 1 - u) / G.ease);
    return GEST;
  }

  /** Куда повёрнута голова. */
  private gaze(c: Character, now: number): number {
    const L = REST.look;
    const every = L.every[0] + roll(c.id, 3, 67) * (L.every[1] - L.every[0]);
    const k = Math.floor(now / every + roll(c.id, 4, 67));
    const u = roll(c.id, k, 71);
    return u < L.chance / 2 ? -1 : u < L.chance ? 1 : 0;
  }

  /** Выбрать опору и куда к ней придвинуться. */
  private settle(s: State, c: Character): void {
    s.sup = null;
    s.kind = 'free';
    s.tx = s.ty = 0;
    if (!this.supports || strict(c)) return;
    let score = Infinity;
    for (const o of this.supports.around(c.x, c.y, this.found)) {
      const kind = leanOn(o, c.view);
      if (!kind) continue;
      // Прилавок перед собой — первым делом, потом — что ближе.
      const v = o.gap + (kind === 'front' ? -100 : kind === 'side' && !o.post ? 4 : 0);
      if (v >= score) continue;
      score = v;
      s.sup = { ...o };
      s.kind = kind;
    }
    const o = s.sup as Support | null;
    if (!o) return;
    const S = REST.stand;
    const B = REST.body;
    if (o.side === 6) s.ty = -(o.gap - (s.kind === 'back' ? S.back : s.kind === 'side' ? S.beside : S.front));
    else if (o.side === 2) s.ty = o.gap + REST.over;
    else {
      const body = o.post ? B.post : s.kind === 'back' ? B.back : s.kind === 'side' ? B.side : B.front;
      s.tx = Math.max(s.kind === 'front' ? 0 : -3, o.gap - body) * (o.side === 0 ? 1 : -1);
      if (o.base !== undefined) s.ty = o.base + REST.post.front;
    }
  }

  /** Сдвиг, наклон и срез по доле amt. */
  private place(s: State): void {
    const e = ease(s.amt);
    s.dx = s.tx * e;
    s.dy = s.ty * e;
    s.lean = 0;
    s.cut = null;
    const o = s.sup;
    if (s.amt <= 0) {
      s.legs = '';
      s.sway = s.sink = s.look = 0;
    }
    if (!o) return;
    const L = REST.lean;
    const dir = VIEW_DIR[s.view];
    const fwd = dir === 'E' ? 1 : dir === 'W' ? -1 : 0;
    if (s.kind === 'back') s.lean = (o.side === 0 ? 1 : o.side === 4 ? -1 : 0) * -L.back * e;
    else if (s.kind === 'side') s.lean = (o.side === 0 ? 1 : o.side === 4 ? -1 : 0) * L.side * e;
    else s.lean = fwd * L.front * e;
    if (o.side === 2 && s.dy > o.gap) s.cut = Math.round(PIXEL.ground - (s.dy - o.gap) / PIXEL.unit);
  }
}

const NONE = Object.freeze({ dx: 0, dy: 0 });
const TURN = { k: 0, u: 0, len: 1 };
const GEST: { kind: Gesture; p: number } = { kind: 'scratch', p: 0 };
/** Доля ступенями: n шагов от 0 до 1. */
const stepped = (p: number, n: number): number => Math.round(p * n) / n;

function blend(out: Arm, a: Arm, b: Arm, p: number): void {
  const near = p < 0.5 ? a : b;
  const hide = p <= 0 ? a.hide : p >= 1 ? b.hide : a.hide && b.hide;
  const dim = near.dim;
  out.x = a.x + (b.x - a.x) * p;
  out.y = a.y + (b.y - a.y) * p;
  out.ex = a.ex + (b.ex - a.ex) * p;
  out.ey = a.ey + (b.ey - a.ey) * p;
  out.hide = hide;
  out.dim = dim;
}
