/**
 * Фонарики в руках (config/flashlight.ts, docs/rendering.md «Фонарики»): ВС светят ночью на патруле и посту, часть жителей — на ходу
 * по тёмной улице. Только картинка: решает по id, времени и занятию, без Rng мира. Порядок кадра: frame → update (каждый, кто в
 * кадре) → hold/mount/busy (что с руками — EntityRenderer) → collect (лучи для Lighting, лучей видеокарты и воздуха).
 */
import type { Character } from './Character';
import type { GameMap } from '../world/GameMap';
import type { Torch } from '../systems/SceneWork';
import type { View } from '../core/Camera';
import { FLASHLIGHT, type BeamKind } from '../config/flashlight';
import { CHARACTER } from '../config/entities';
import { PIXEL } from '../config/pixelPawns';
import { bodySizeOf } from '../config/pawns';
import { castFan, inBeam } from '../world/torchBeam';
import { T } from '../world/tiles';

/** Ровная случайность 0..1 по человеку и ключам. */
function roll(id: number, k: number, salt: number): number {
  let h = Math.imul(id ^ 0x5bd1e995, 0x9e3779b1) ^ Math.imul(k + 1, 0x85ebca6b) ^ Math.imul(salt, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 12;
  return ((h >>> 0) % 100003) / 100003;
}

/** Стекло фонарика от центра человека, px мира, по сторонам (Character.view: E, SE, S, SW, W, NW, N, NE). */
const LENS: readonly (readonly [number, number])[] = [[8, -1], [6, 3], [4, 4], [-6, 3], [-8, -1], [-6, -9], [4, -11], [6, -9]];

interface Lamp {
  on: boolean;
  /** Сила 0..1 (зажигается и гаснет). */
  amt: number;
  t: number;
  check: number;
  /** Когда последний раз шёл. */
  walked: number;
  ang: number;
  low: boolean;
  /** Стекло от центра человека, px мира; dot — огонёк виден (не спиной к нам). */
  x: number;
  y: number;
  dot: boolean;
  dazzled: number;
  torch: Torch;
}

/** Носит ли фонарик вообще (постоянно: по человеку). */
export function carriesFlashlight(c: Character): boolean {
  if (c.isPlayer) return true;
  if (c.brain?.covert || FLASHLIGHT.hide.includes(c.profession ?? '')) return false;
  return roll(c.id, 0, 7) < FLASHLIGHT.carry[c.faction];
}
export const beamOf = (c: Character): BeamKind => (c.isPlayer ? FLASHLIGHT.beam.player : c.faction === 'cp' ? FLASHLIGHT.beam.cp : FLASHLIGHT.beam.citizen);

const outdoors = (map: GameMap, x: number, y: number): boolean => {
  const t = map.tileAt(Math.floor(x / map.tileSize), Math.floor(y / map.tileSize));
  return t !== T.INTERIOR && t !== T.DUGOUT && t !== T.DOOR;
};

export class Flashlights {
  /** Фонарик игрока (клавиша I). */
  player = false;
  map: GameMap | null = null;
  /** Фонари улиц: рядом с ними житель фонарик гасит. */
  lamps: readonly { x: number; y: number }[] = [];
  private dark = 0;
  private sewer = false;
  private now = 0;
  private readonly states = new WeakMap<Character, Lamp>();
  /** Кто в кадре со светом и кто может заслониться. */
  private readonly lit: Character[] = [];
  private readonly seen: Character[] = [];
  private readonly out: Torch[] = [];

  /** Начало кадра: темнота снаружи 0..1, игрок в канализации (там темно всегда). */
  frame(now: number, dark: number, sewer: boolean): void {
    this.now = now;
    this.dark = dark;
    this.sewer = sewer;
    this.lit.length = this.seen.length = 0;
  }

  /** Ещё кадр того же тика: рука и луч прежние — только снова в списки кадра. */
  again(c: Character): void {
    if (this.dark > FLASHLIGHT.dark.from[0] || this.sewer) this.seen.push(c);
    const s = this.states.get(c);
    if (s && s.t === this.now && s.amt > 0) this.lit.push(c);
  }

  /** Человек в кадре: зажечь, погасить, куда светит. */
  update(c: Character): void {
    const F = FLASHLIGHT;
    const now = this.now;
    const l = this.states.get(c);
    if (this.dark > F.dark.from[0] || this.sewer) this.seen.push(c);
    if (!l && !this.want(c, null)) return;
    const s = l ?? this.make(c);
    const dt = Math.max(0, now - s.t);
    s.t = now;
    if (c.moveSpeed > 12) s.walked = now;
    // Вышел из-за края экрана — застаём готовым.
    if (dt > 1.5) {
      s.walked = now;
      s.on = this.want(c, s);
      s.amt = s.on ? 1 : 0;
      s.check = now + F.check * (0.5 + roll(c.id, 1, 3));
    } else if (now >= s.check || c.isPlayer) {
      s.check = now + F.check * (0.7 + 0.6 * roll(c.id, Math.floor(now), 3));
      s.on = this.want(c, s);
    }
    s.amt = s.on ? Math.min(1, s.amt + dt / F.fade) : Math.max(0, s.amt - dt / F.fade);
    if (s.amt <= 0) return;
    const state = c.brain?.stateName ?? '';
    const speed = c.moveSpeed;
    const [amp, rate] = c.isPlayer || c.aiming || F.aimed.test(state) ? F.sway.aimed : speed > CHARACTER.walkSpeed * 1.35 ? F.sway.run : speed > 12 ? F.sway.walk : F.sway.stand;
    const p = c.id * 1.7;
    s.ang = c.facing + (c.isPlayer ? 0 : amp * (0.65 * Math.sin(now * rate + p) + 0.35 * Math.sin(now * rate * 0.43 + p * 2.3)));
    s.low = !c.isPlayer && speed < 12 && /chat/.test(state);
    const [lx, ly] = LENS[c.view];
    s.x = lx;
    s.y = ly;
    s.dot = c.view < 5;
    this.lit.push(c);
  }

  /** Светит ли сейчас (и насколько): чтобы нарисовать в руке. */
  at(c: Character): number {
    const s = this.states.get(c);
    return s && s.t === this.now ? s.amt : 0;
  }

  /** Фонарик в руке или под стволом: стекло — в точке силуэта (fx, fy). */
  hold(c: Character, fx: number, fy: number, dot: boolean, dx = 0, dy = 0): void {
    const s = this.states.get(c);
    if (!s) return;
    const k = PIXEL.unit * bodySizeOf(c.faction, c.profession);
    s.x = (fx - PIXEL.cx) * k + dx;
    s.y = PIXEL.footY + (fy - PIXEL.ground) * k + dy;
    s.dot = dot;
  }

  /** Руки заняты другим делом — фонарик убран. */
  busy(c: Character): void {
    const s = this.states.get(c);
    if (!s) return;
    s.on = false;
    s.amt = 0;
    s.check = this.now + FLASHLIGHT.check;
  }

  /** Светят в лицо — заслоняется рукой. */
  dazzled(c: Character): boolean {
    const s = this.states.get(c);
    return !!s && s.dazzled > this.now;
  }

  /** Лучи кадра: свои и фонарики осмотра места (scene — SceneWork.torches); covered — под крышей не видно. */
  collect(v: View, scene: readonly Torch[], covered: ((x: number, y: number) => number) | null): readonly Torch[] {
    const F = FLASHLIGHT;
    const out = this.out;
    out.length = 0;
    const cx = v.left + v.width / v.scale / 2;
    const cy = v.top + v.height / v.scale / 2;
    const near = (c: Character): number => (c.isPlayer ? -1 : Math.hypot(c.x - cx, c.y - cy));
    if (this.lit.length > F.max) this.lit.sort((a, b) => near(a) - near(b));
    for (const c of this.lit) {
      if (out.length >= F.max) break;
      const s = this.states.get(c)!;
      if (s.amt <= 0.02 || !c.visible || (!c.isPlayer && covered && covered(c.x, c.y) > 0.5)) continue;
      const beam = beamOf(c);
      const t = s.torch;
      t.x = c.x + s.x;
      t.y = c.y + s.y;
      t.ang = s.ang;
      t.beam = beam;
      t.len = beam.len * (s.low ? F.low : 1);
      t.reach = t.len * 0.4;
      t.power = s.amt;
      t.dot = s.dot;
      // Веер — от самого человека: стекло у стены может оказаться уже за ней.
      if (this.map) castFan(this.map, c.x, c.y, t.ang, beam, t.len, t.fan!);
      out.push(t);
    }
    this.dazzle();
    for (const t of scene) {
      t.beam ??= F.beam.citizen;
      t.fan ??= new Float32Array(F.rays);
      t.len = t.reach + F.beam.citizen.len * 0.55;
      t.power = 1;
      t.dot = false;
      if (this.map) castFan(this.map, t.x, t.y, t.ang, t.beam, t.len, t.fan);
      out.push(t);
    }
    return out;
  }

  /** Кто стоит лицом к лучу ВС вблизи — щурится и заслоняется. */
  private dazzle(): void {
    const D = FLASHLIGHT.dazzle;
    for (const t of this.out) {
      if (t.beam !== FLASHLIGHT.beam.cp || t.power! < 0.5) continue;
      for (const c of this.seen) {
        if (c.isPlayer || c.faction === 'cp' || c.faction === 'ota' || c.moveSpeed > 12 || c.weapon || Math.cos(c.facing - t.ang) > -D.facing || !inBeam(t, c.x, c.y, D.reach)) continue;
        (this.states.get(c) ?? this.make(c)).dazzled = this.now + D.hold;
      }
    }
  }

  private make(c: Character): Lamp {
    const s: Lamp = {
      on: false, amt: 0, t: -Infinity, check: 0, walked: -Infinity, ang: c.facing, low: false, x: 0, y: 0, dot: false, dazzled: -Infinity,
      torch: { x: 0, y: 0, ang: 0, reach: 0, fan: new Float32Array(FLASHLIGHT.rays) },
    };
    this.states.set(c, s);
    return s;
  }

  private want(c: Character, s: Lamp | null): boolean {
    const F = FLASHLIGHT;
    if (c.isPlayer) return this.player && !c.downed;
    if (this.dark <= F.dark.from[0] && !this.sewer) return false;
    if (!c.alive || c.downed || c.asleep || c.seated || c.act || c.smoking || (c.crouch && c.faction !== 'cp') || c.law.phase !== 'none' || !carriesFlashlight(c)) return false;
    const now = this.now;
    const cp = c.faction === 'cp';
    const from = F.dark.from[0] + (F.dark.from[1] - F.dark.from[0]) * roll(c.id, 0, 13) + (cp ? 0 : F.dark.later) - (s?.on ? F.dark.off : 0);
    if (!this.sewer && this.dark < from) return false;
    const state = c.brain?.stateName ?? '';
    const map = this.map;
    if (map && !this.sewer && !outdoors(map, c.x, c.y) && !(cp && F.indoors.test(state))) return false;
    const walking = c.moveSpeed > 12 || (!!s && now - s.walked < F.stop);
    const k = Math.floor(now / F.use.every + roll(c.id, 0, 17));
    const luck = roll(c.id, k, 19);
    if (cp) return luck < (walking ? F.use.cpWalk : F.use.cpStand);
    if (!walking || luck >= F.use.walker) return false;
    // Под фонарём и так светло.
    const near = F.lamp - (s?.on ? 10 : 0);
    for (const l of this.lamps) if (Math.abs(l.x - c.x) < near && Math.abs(l.y - c.y) < near) return false;
    return true;
  }
}

