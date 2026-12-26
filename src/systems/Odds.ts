/** Описание системы — docs/combat.md «Осторожный бой». */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import { CAREFUL } from '../config/careful';
import { WEAPONS } from '../config/items';
import { FACTIONS } from '../config/factions';
import { skillOf } from '../ai/Footwork';
import { castRay } from '../world/visibility';
import { cpUnit } from '../config/factions';
import { isRear } from './RearLine';

/** Соотношение сил у бойца. */
export interface Situation {
  /** Сила своих рядом (с собой) и известных врагов; своих и врагов в счёте. */
  friends: number;
  foes: number;
  mates: number;
  enemies: number;
  ratio: number;
  /** 0 — на равных или лучше, 1 — врагов больше (держаться), 2 — задавят (отходить к своим). */
  danger: 0 | 1 | 2;
  /** Перевес: можно наступать. */
  press: boolean;
  /** Середина своих рядом (без себя) — куда отходить; нет своих — null. */
  back: Vec2 | null;
  at: number;
}

/** Где и когда врага видел кто-то из стороны. */
export interface Contact {
  x: number;
  y: number;
  t: number;
}

/** Выстрел, сваливший бойца: кто и откуда. */
export interface Shot extends Contact {
  by: Character;
}

/** Стороны боя: Протекторат и сопротивление (без личины); остальные вооружённые — только как враги. */
export type Side = 0 | 1;

/** Сторона бойца, у которой считают обстановку; null — ни та ни другая. */
export function sideOf(c: Character): Side | null {
  if (FACTIONS[c.faction].authority) return 0;
  return c.faction === 'rebel' && !c.disguised ? 1 : null;
}

/** Боец в счёте: сила и место на этот осмотр. */
interface Fighter {
  c: Character;
  p: number;
}

/**
 * Обстановка боя (CAREFUL.odds; часть мира careful): раз в every с собирает, кто из бойцов на ногах и кого из врагов видели его
 * свои, и каждому, кто в бою, считает соотношение сил рядом. По нему Tactician держится, отходит или наступает, а звенья
 * (systems/Fireteams) решают, идти ли перекатом. Без случайности и без лучей: видел ли кто врага, уже знают стрелки (Gunner).
 */
export class Odds {
  enabled = true;
  private timer = 0;
  private readonly sides: [Fighter[], Fighter[]] = [[], []];
  private readonly count: [number, number] = [0, 0];
  private readonly known: [Map<Character, Contact>, Map<Character, Contact>] = [new Map(), new Map()];
  private readonly power = new Map<Character, number>();
  private readonly table = new Map<Character, Situation>();
  /** Прострелы (CAREFUL.lanes): до какого времени якорь на виду у известного врага — по сторонам; кого когда отмечали. */
  private readonly hot: [Float32Array | null, Float32Array | null] = [null, null];
  private readonly marked: [Map<Character, number>, Map<Character, number>] = [new Map(), new Map()];
  private turn: Side = 0;
  private now = 0;
  private readonly cost: [(a: number) => number, (a: number) => number] = [
    (a) => (this.hot[0]![a] > this.now ? CAREFUL.lanes.cost : 0),
    (a) => (this.hot[1]![a] > this.now ? CAREFUL.lanes.cost : 0),
  ];
  private readonly rearCost = (a: number): number => (this.hot[0]![a] > this.now + CAREFUL.lanes.keep - CAREFUL.lanes.rear.keep ? CAREFUL.lanes.rear.cost : 0);
  readonly stats = { held: 0, away: 0, refused: 0, smokes: 0, aborted: 0, traps: 0 };
  /** Кого откуда свалили: свои рядом видели, откуда стреляли (спасатель туда под огонь не идёт). */
  private readonly shots = new Map<Character, Shot>();
  /** Боец упал (Tactics: спасатель лёг — ловушка). */
  onFall: ((c: Character, now: number) => void) | null = null;

  constructor(private readonly ctx: AiContext) {
    const prev = ctx.combat.onDamage;
    ctx.combat.onDamage = (t, a, killed) => {
      prev(t, a, killed);
      if (this.enabled && (killed || t.downed)) this.fell(t, a, killed);
    };
  }

  private fell(c: Character, by: Character | null, killed: boolean): void {
    const now = this.ctx.combat.now;
    const side = sideOf(c);
    if (side === null) return;
    this.onFall?.(c, now);
    if (killed) this.shots.delete(c);
    if (!by || by === c || sideOf(by) === side) return;
    if (!killed) this.shots.set(c, { by, x: by.x, y: by.y, t: now });
    if (sideOf(by) !== null) this.known[side].set(by, { x: by.x, y: by.y, t: now });
  }

  /** Откуда и кто свалил лежащего; null — неизвестно или давно встал. */
  shotAt(c: Character): Shot | null {
    return this.shots.get(c) ?? null;
  }

  /** Обстановка бойца; null — не в бою. */
  of(c: Character): Situation | null {
    const s = this.table.get(c);
    return s && this.ctx.combat.now - s.at < CAREFUL.odds.every * 3 ? s : null;
  }

  /** Известные стороне враги: где и когда видели. */
  contacts(side: Side): ReadonlyMap<Character, Contact> {
    return this.known[side];
  }

  /** Сила бойца в этот осмотр (0 — не в счёте: лежит, без оружия, под стражей). */
  powerOf(c: Character): number {
    return this.power.get(c) ?? 0;
  }

  /** Отношение сил стороны side к известным ей врагам вокруг точки (свои — ближе friendR, враги — ближе foeR px). */
  ratioAt(side: Side, x: number, y: number, friendR: number = CAREFUL.odds.friendR, foeR: number = CAREFUL.odds.foeR): number {
    let friends = 0;
    const list = this.sides[side];
    for (let i = 0; i < this.count[side]; i++) if (Math.hypot(list[i].c.x - x, list[i].c.y - y) < friendR) friends += list[i].p;
    return friends / Math.max(0.3, this.foesAt(side, x, y, foeR).power);
  }

  /** Известные стороне side враги ближе R px к точке: сила, сколько их и ближайший. */
  foesAt(side: Side, x: number, y: number, R: number): { power: number; n: number; at: Vec2 | null } {
    const O = CAREFUL.odds;
    const now = this.ctx.combat.now;
    let power = 0;
    let n = 0;
    let at: Vec2 | null = null;
    let best = Infinity;
    for (const [o, k] of this.known[side]) {
      const d = Math.hypot(k.x - x, k.y - y);
      if (d > R) continue;
      power += (this.power.get(o) ?? 0) * (now - k.t > O.fresh ? O.stale : 1);
      n++;
      if (d < best) {
        best = d;
        at = k;
      }
    }
    return { power, n, at };
  }

  /** Цена пути бойца: якоря на виду у известных врагов — дороже (Mover, Fireteams). undefined — не боец или врагов не знают. */
  pathCost(c: Character, far = false): ((a: number) => number) | undefined {
    if (!this.enabled || c.isPlayer) return undefined;
    const side = sideOf(c);
    if (side === null || !this.hot[side] || !this.known[side].size) return undefined;
    // Бой далеко — путь обычный (поиск дешевле); колонне нужен весь путь сразу (far).
    if (!far) {
      const R = CAREFUL.lanes.near;
      let close = false;
      for (const k of this.known[side].values()) {
        if (Math.abs(k.x - c.x) < R && Math.abs(k.y - c.y) < R) {
          close = true;
          break;
        }
      }
      if (!close) return undefined;
    }
    return (this.ctx.rearLine?.enabled ? isRear(c) : c.faction === 'cp' && cpUnit(c.rank).group === 'pcu') ? this.rearCost : this.cost[side];
  }

  /** Один враг за тик: веер лучей от места, где его видели, — в карту прострелов стороны. */
  private sweep(): void {
    const L = CAREFUL.lanes;
    const side = (this.turn = this.turn ? 0 : 1);
    const known = this.known[side];
    if (!known.size) return;
    const seen = this.marked[side];
    let at: Contact | null = null;
    let who: Character | null = null;
    let oldest = this.now - L.every;
    for (const [o, k] of known) {
      if (this.now - k.t > L.fresh) continue;
      const m = seen.get(o) ?? -1e9;
      if (m < oldest) {
        oldest = m;
        at = k;
        who = o;
      }
    }
    if (!at || !who) return;
    seen.set(who, this.now);
    const { nav, map } = this.ctx;
    const h = (this.hot[side] ??= new Float32Array(nav.w * nav.h).fill(-1e9));
    const until = this.now + L.keep;
    const ts = map.tileSize;
    for (let r = 0; r < L.rays; r++) {
      const a = (r / L.rays) * Math.PI * 2;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      const end = castRay(map, at.x, at.y, dx, dy, L.reach);
      for (let t = L.step; t < end; t += L.step) {
        const ax = Math.round((at.x + dx * t) / ts) - 1;
        const ay = Math.round((at.y + dy * t) / ts) - 1;
        if (ax >= 0 && ay >= 0 && ax < nav.w && ay < nav.h) h[ay * nav.w + ax] = until;
      }
    }
  }

  update(dt: number): void {
    if (!this.enabled) return;
    this.now = this.ctx.combat.now;
    this.sweep();
    this.timer -= dt;
    if (this.timer > 0) return;
    const O = CAREFUL.odds;
    this.timer = O.every;
    const { combat, entities } = this.ctx;
    const now = combat.now;
    this.power.clear();
    this.count[0] = this.count[1] = 0;
    for (const c of entities.list) {
      if (!c.alive || !c.fit || c.surrendering || c.law.phase === 'cuffed' || c.law.phase === 'entering' || c.law.phase === 'jailed') continue;
      const side = sideOf(c);
      if (side === null && !c.hostile) continue;
      const p = this.strength(c);
      if (p <= 0) continue;
      this.power.set(c, p);
      if (side === null) continue;
      const list = this.sides[side];
      const n = this.count[side]++;
      if (n < list.length) {
        list[n].c = c;
        list[n].p = p;
      } else list.push({ c, p });
      this.spot(c, side, now);
    }
    for (const k of this.known) for (const [o, s] of k) if (!o.alive || o.downed || o.surrendering || now - s.t > O.memory) k.delete(o);
    for (const side of [0, 1] as const) {
      const list = this.sides[side];
      const known = this.known[side];
      if (!known.size) continue;
      for (let i = 0; i < this.count[side]; i++) {
        const c = list[i].c;
        if (!c.isPlayer && (c.engagedUntil > now || now - c.lastHurt < O.active || c.suppress > 0.05 || this.close(c, known))) this.weigh(c, side, now);
      }
    }
    for (const [c, s] of this.table) if (!c.alive || now - s.at > O.active) this.table.delete(c);
    for (const m of this.marked) for (const o of m.keys()) if (!o.alive) m.delete(o);
    for (const o of this.shots.keys()) if (!o.alive || !o.downed) this.shots.delete(o);
  }

  /** Кого видит этот боец (цель стрелка) и кто его только что ранил — в сведения стороны. */
  private spot(c: Character, side: Side, now: number): void {
    const known = this.known[side];
    const g = (c.brain as { gunner?: { target: Character | null; lastSeenAt?: Contact } } | null)?.gunner;
    const t = g?.target;
    if (t && g.lastSeenAt && t.alive && !t.downed && now - g.lastSeenAt.t < CAREFUL.odds.every + 0.2) this.note(known, t, t.x, t.y, now);
    const a = c.lastAttacker;
    if (a && a.alive && !a.downed && now - c.lastHurt < CAREFUL.odds.every + 0.2 && this.ctx.combat.isHostile(c, a)) this.note(known, a, a.x, a.y, now);
  }

  private note(known: Map<Character, Contact>, t: Character, x: number, y: number, now: number): void {
    const k = known.get(t);
    if (k) {
      k.x = x;
      k.y = y;
      k.t = now;
    } else known.set(t, { x, y, t: now });
  }

  private close(c: Character, known: ReadonlyMap<Character, Contact>): boolean {
    for (const k of known.values()) if (Math.abs(k.x - c.x) < CAREFUL.odds.foeR && Math.hypot(k.x - c.x, k.y - c.y) < CAREFUL.odds.foeR) return true;
    return false;
  }

  /** Сила бойца: лучший ствол с патронами, здоровье, выучка. */
  private strength(c: Character): number {
    const O = CAREFUL.odds;
    const id = this.ctx.combat.bestWeapon(c, 200) ?? c.weapon;
    if (!id) return 0;
    const gun = CAREFUL.power[WEAPONS[id].class] ?? 0.8;
    const skill = c.isPlayer ? O.player : O.skill[0] + skillOf(c) * O.skill[1];
    return gun * Math.sqrt(Math.max(0.1, Math.min(2.2, c.health / 100))) * skill;
  }

  /** Соотношение сил у бойца: переходы — с запасом, чтобы не дёргался на границе. */
  private weigh(c: Character, side: Side, now: number): void {
    const O = CAREFUL.odds;
    let s = this.table.get(c);
    if (!s) this.table.set(c, (s = { friends: 0, foes: 0, mates: 0, enemies: 0, ratio: 1, danger: 0, press: false, back: null, at: now }));
    let friends = 0;
    let mates = 0;
    let bx = 0;
    let by = 0;
    const list = this.sides[side];
    for (let i = 0; i < this.count[side]; i++) {
      const o = list[i].c;
      const dx = o.x - c.x;
      const dy = o.y - c.y;
      if (Math.abs(dx) > O.friendR || Math.abs(dy) > O.friendR) continue;
      const d = Math.hypot(dx, dy);
      if (d > O.friendR) continue;
      friends += list[i].p * (d > O.nearR ? O.farMul : 1);
      mates++;
      if (o !== c) {
        bx += o.x;
        by += o.y;
      }
    }
    const foe = this.foesAt(side, c.x, c.y, O.foeR);
    s.friends = friends;
    s.foes = foe.power;
    s.mates = mates;
    s.enemies = foe.n;
    s.ratio = foe.power > 0 ? friends / foe.power : 9;
    if (mates > 1) {
      if (s.back) {
        s.back.x = bx / (mates - 1);
        s.back.y = by / (mates - 1);
      } else s.back = { x: bx / (mates - 1), y: by / (mates - 1) };
    } else s.back = null;
    const r = s.ratio;
    // Один-единственный враг — не перевес, как бы опасен он ни был: бьются в полную силу, а вдвоём и больше — зажимают.
    const few = foe.n <= O.few;
    s.danger = few ? 0 : r < O.lost || (s.danger === 2 && r < O.lostOff) ? 2 : r < O.low || (s.danger > 0 && r < O.lowOff) ? 1 : 0;
    s.press = r > O.press || (s.press && r > O.pressOff) || (few && foe.n > 0 && mates >= O.gang);
    s.at = now;
  }
}
