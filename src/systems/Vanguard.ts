/** Описание системы — docs/fireteams.md «Ударные звенья». */
import type { AiContext } from '../ai/AiContext';
import type { Gunner } from '../ai/Gunner';
import type { Mover } from '../ai/Mover';
import type { Tactician } from '../ai/Tactics';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { Vec2 } from '../core/math';
import { FIRETEAMS } from '../config/fireteams';
import { CHARACTER } from '../config/entities';
import { TEAMWORK } from '../config/teamwork';
import { CpBrain } from '../ai/brains/CpBrain';
import { OtaBrain } from '../ai/brains/OtaBrain';
import { AirborneBrain } from '../ai/brains/AirborneBrain';
import { cornerSpots } from '../ai/cornerSpots';
import { call } from '../ai/Teamwork';
import { turnTowards } from '../ai/facing';
import { poiWorld } from './Population';

type Kind = 'swat' | 'legion' | 'air';
export type SquadState = 'march' | 'fight' | 'hold' | 'back';

/** Ударное звено: кто, что делает, куда идёт (live — там видели врага, иначе — место встречи), места на рубеже. */
export interface Squad {
  kind: Kind;
  members: Character[];
  state: SquadState;
  aim: Vec2 | null;
  live: boolean;
  /** Подошли к самому месту, где видели врага (второй подход — проверить). */
  close: boolean;
  spots: Map<Character, Vec2>;
  homes: Map<Character, Vec2>;
  since: number;
  hotAt: number;
  until: number;
  /** Перевес: половине half можно наступать. */
  push: boolean;
  half: 0 | 1;
  swapAt: number;
  /** Сколько было при сборе — по нему считают потери. */
  strength: number;
}

/** Ближайшая к p точка из list не дальше r px. */
function nearest(list: readonly Vec2[], p: Vec2, r: number): Vec2 | null {
  let best: Vec2 | null = null;
  let bestD = r;
  for (const q of list) {
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < bestD) {
      bestD = d;
      best = q;
    }
  }
  return best;
}

/** Состояния ВС, из которых в звено не берут (своё важнее). */
const AWAY = new Set(['retreat', 'heal', 'escort', 'resupply']);

/**
 * Ударные звенья Протектората (FIRETEAMS.squad): при красном коде в открытый бой в городе идут спецназ групп реагирования, резерв
 * Легиона и десант — звеньями до пяти, колонной от угла к углу (Fireteams), к ближайшему известному месту врага. Контакт — половины
 * по очереди: одна держит огнём, другая при перевесе обходит; врагов больше — держат углы; потеряли больше половины — назад к Управе,
 * ждать пополнения. Одиночки и вновь прибывшие собираются у Управы, пока не наберётся звено.
 */
export class Vanguard {
  enabled = true;
  readonly squads: Squad[] = [];
  private readonly byUnit = new Map<Character, Squad>();
  /** Места, где врага не нашли: туда же пока не посылать. */
  private readonly empty: { x: number; y: number; until: number }[] = [];
  private readonly rng: Rng;
  private timer = 0;
  readonly stats = { formed: 0, fights: 0, holds: 0, backs: 0, clears: 0 };

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0xf17e);
  }

  squadOf(c: Character): Squad | null {
    return this.byUnit.get(c) ?? null;
  }

  /** Ведёт ли звенья в бой сейчас (красный код с уличной обороной). */
  get active(): boolean {
    return this.enabled && this.ctx.war.redChaos;
  }

  /** Есть ли хоть одно звено на улицах — тогда патрульные встают за ним (StreetDefense). */
  get leads(): boolean {
    return this.squads.length > 0;
  }

  update(dt: number): void {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = FIRETEAMS.squad.every;
    if (!this.active) {
      if (this.squads.length) for (const s of [...this.squads]) this.dissolve(s);
      return;
    }
    const now = this.ctx.combat.now;
    for (let i = this.empty.length - 1; i >= 0; i--) if (this.empty[i].until < now) this.empty.splice(i, 1);
    this.muster();
    const known = this.known();
    for (const s of [...this.squads]) this.tick(s, now, known);
  }

  /**
   * Шаг бойца звена (зовёт мозг вместо своих дел, после спасения раненых): бой, колонна, место на рубеже. false — он не в звене.
   */
  act(self: Character, gunner: Gunner, mover: Mover, tactics: Tactician, dt: number): boolean {
    const s = this.byUnit.get(self);
    if (!s) return false;
    const { ctx } = this;
    const t = gunner.target;
    const half = (s.members.indexOf(self) & 1) === s.half;
    // Отход: половина прикрывает, другая идёт, отстреливаясь на ходу; потом меняются.
    if (t && s.state === 'back' && half && ctx.fireteams.walk(self, mover, dt)) {
      if (tactics.mode !== 'none') tactics.reset(self);
      return true;
    }
    if (t) {
      ctx.war.sighted(t);
      let home = s.homes.get(self);
      if (!home) s.homes.set(self, (home = { x: self.x, y: self.y }));
      tactics.led = !(s.push && half);
      if (!tactics.fight(self, ctx, gunner, mover, dt, home, FIRETEAMS.squad.leash)) mover.stop();
      return true;
    }
    if (s.homes.has(self)) {
      s.homes.delete(self);
      if (tactics.mode !== 'none') tactics.reset(self);
    }
    if (ctx.fireteams.walk(self, mover, dt)) return true;
    const p = s.spots.get(self);
    if (!p) {
      mover.stop();
      return true;
    }
    if (Math.hypot(p.x - self.x, p.y - self.y) > 14) {
      mover.speed = CHARACTER.runSpeed * FIRETEAMS.march.careful * 1.2;
      const st = mover.status;
      if (st !== 'moving' && st !== 'pending') {
        const a = ctx.nav.nearestWalkable(p.x, p.y, 2);
        if (a >= 0) mover.goTo(self, ctx, a);
      }
      return true;
    }
    mover.stop();
    const aim = s.aim;
    if (aim && self.moveSpeed < 12) turnTowards(self, Math.atan2(aim.y - self.y, aim.x - self.x), dt, 4);
    return true;
  }

  /** Стоит в строю звена и смотрит в свой сектор: мозгу не вертеть его к соседям. */
  steady(self: Character): boolean {
    return self.moveSpeed < 12 && (this.byUnit.has(self) || this.ctx.fireteams.of(self) !== null);
  }

  // ————— Сбор —————

  private kindOf(c: Character): Kind | null {
    if (!c.fit || c.isPlayer || c.surrendering || c.law.phase !== 'none') return null;
    const b = c.brain;
    if (b instanceof CpBrain) return (b.duty === 'swat' || this.ctx.war.vanguardPool.has(c)) && !AWAY.has(b.fsm.current) ? 'swat' : null;
    if (b instanceof OtaBrain) return b.mode === 'squad' || b.mode === 'reserve' || b.mode === 'home' ? 'legion' : null;
    if (b instanceof AirborneBrain) return b.mode !== 'extract' ? 'air' : null;
    return null;
  }

  /** Выбывшие — из звеньев; свободные — в ближнее неполное звено или новое, когда рядом набралось ready бойцов. */
  private muster(): void {
    const S = FIRETEAMS.squad;
    const pool: { c: Character; k: Kind }[] = [];
    for (const s of [...this.squads]) {
      for (const c of [...s.members]) if (this.kindOf(c) !== s.kind) this.drop(s, c);
      if (s.members.length < 2) this.dissolve(s);
    }
    for (const c of this.ctx.entities.list) {
      if (this.byUnit.has(c)) continue;
      const k = this.kindOf(c);
      if (!k || this.ctx.map.levelAt(c.x, c.y) !== 'city') continue;
      const near = this.squads.find((s) => s.kind === k && s.members.length < S.size && Math.hypot(s.members[0].x - c.x, s.members[0].y - c.y) < S.search * 2.5);
      if (near) this.join(near, c);
      else pool.push({ c, k });
    }
    while (pool.length) {
      const { c, k } = pool.shift()!;
      const mates = pool.filter((o) => o.k === k && Math.hypot(o.c.x - c.x, o.c.y - c.y) < S.search * 3);
      if (mates.length + 1 < S.ready) {
        this.wait(c);
        continue;
      }
      mates.sort((a, b) => Math.hypot(a.c.x - c.x, a.c.y - c.y) - Math.hypot(b.c.x - c.x, b.c.y - c.y));
      const s: Squad = {
        kind: k, members: [], state: 'hold', aim: null, live: false, close: false, spots: new Map(), homes: new Map(), since: this.ctx.combat.now, hotAt: -1e9, until: 0,
        push: false, half: 0, swapAt: 0, strength: 0,
      };
      this.squads.push(s);
      this.stats.formed++;
      this.join(s, c);
      for (const m of mates.slice(0, S.size - 1)) {
        this.join(s, m.c);
        pool.splice(pool.indexOf(m), 1);
      }
      s.strength = s.members.length;
    }
  }

  private join(s: Squad, c: Character): void {
    s.members.push(c);
    s.strength = Math.max(s.strength, s.members.length);
    this.byUnit.set(c, s);
    this.enter(c);
  }

  /** Мозг — в подчинение звена. */
  private enter(c: Character): void {
    const b = c.brain;
    if (b instanceof CpBrain) {
      if (b.rally) b.rally = null;
      if (b.fsm.current !== 'swat') b.joinSwat();
    } else if (b instanceof OtaBrain && b.mode !== 'squad') b.assignSquad();
  }

  /** Один и своих рядом нет — ждёт у Управы, пока не наберётся звено. */
  private wait(c: Character): void {
    const b = c.brain;
    if (b instanceof CpBrain) b.leaveSwat();
    else if (b instanceof OtaBrain && b.mode === 'squad') b.goHome(true);
  }

  private drop(s: Squad, c: Character): void {
    s.members = s.members.filter((o) => o !== c);
    s.spots.delete(c);
    s.homes.delete(c);
    this.byUnit.delete(c);
    this.ctx.fireteams.leave(c);
  }

  private dissolve(s: Squad): void {
    this.ctx.fireteams.halt(s);
    for (const c of [...s.members]) {
      this.drop(s, c);
      this.wait(c);
    }
    const i = this.squads.indexOf(s);
    if (i >= 0) this.squads.splice(i, 1);
  }

  // ————— Ход звена —————

  /** Известные места вооружённых врагов в городе. */
  private known(): Vec2[] {
    const { war, odds, map } = this.ctx;
    const out: Vec2[] = [];
    for (const [c, p] of war.lastKnown) if (c.alive && !c.downed && (war.infiltrators.has(c) || war.operatives.has(c))) out.push(p);
    for (const [c, k] of odds.contacts(0)) {
      if (war.lastKnown.has(c) || !c.fit) continue;
      const z = map.zoneAtWorld(k.x, k.y)?.kind;
      if (map.levelAt(k.x, k.y) === 'city' && z !== 'checkpoint' && z !== 'outlands' && z !== 'wasteland') out.push(k);
    }
    return out;
  }

  private tick(s: Squad, now: number, known: readonly Vec2[]): void {
    const S = FIRETEAMS.squad;
    const { ctx } = this;
    const n = s.members.length;
    let cx = 0;
    let cy = 0;
    let hot = false;
    for (const c of s.members) {
      this.enter(c);
      cx += c.x / n;
      cy += c.y / n;
      const g = (c.brain as { gunner?: Gunner } | null)?.gunner;
      if ((g?.target && g.target.fit && now - g.lastSeenAt.t < 1) || now - c.lastHurt < 1.5) hot = true;
    }
    const ratio = ctx.odds.ratioAt(0, cx, cy);
    if (hot) s.hotAt = now;
    const fresh = now - s.hotAt < S.calm;
    s.push = fresh && ratio > S.press;
    if (fresh && now >= s.swapAt) {
      s.swapAt = now + this.rng.range(S.swap[0], S.swap[1]);
      s.half = s.half ? 0 : 1;
      const go = s.members[s.half];
      if (s.push && go && this.rng.chance(0.6)) call(go, 'moving', now, this.rng, this.rng.pick(TEAMWORK.lines.combine.moving));
    }
    if (hot && s.state !== 'fight' && s.state !== 'back') {
      s.state = 'fight';
      s.since = now;
      this.stats.fights++;
    }
    const spent = n <= s.strength * (1 - S.lost) || (fresh && ratio < S.weak);
    switch (s.state) {
      case 'fight':
        if (spent) this.fallBack(s, now);
        else if (!fresh) this.next(s, now, known, cx, cy);
        break;
      case 'march':
        if (ctx.fireteams.active(s)) {
          // Цель ушла или появилась ближе — путь правится на ходу.
          if (now - s.since > 3) {
            s.since = now;
            // Прежний враг ещё известен рядом с целью — путь правится, только если он ушёл заметно; цели больше нет — новая.
            const p = s.live && s.aim ? nearest(known, s.aim, 280) : null;
            if (!p) this.next(s, now, known, cx, cy);
            else if (Math.hypot(p.x - s.aim!.x, p.y - s.aim!.y) > 150) {
              s.aim = { x: p.x, y: p.y };
              ctx.fireteams.march(s, s.members, s.aim, { short: S.standoff });
            }
          }
        } else this.settle(s, now, cx, cy);
        break;
      case 'hold':
        if (s.live && now < s.until) break;
        if (s.live && !s.close && s.aim) {
          // Рубеж удержали, никто не вышел — к самому месту.
          s.close = true;
          s.state = 'march';
          s.since = now + 1e6;
          s.spots.clear();
          ctx.fireteams.march(s, s.members, s.aim, { short: S.near });
          break;
        }
        if (s.live && s.aim) {
          this.stats.clears++;
          this.empty.push({ x: s.aim.x, y: s.aim.y, until: now + S.known });
        }
        if (n >= S.ready || now >= s.until) this.next(s, now, known, cx, cy);
        break;
      case 'back':
        if (ctx.fireteams.active(s)) break;
        this.settle(s, now, cx, cy);
        s.live = false;
        s.strength = n;
        s.until = now + S.hold[1] * 2;
        break;
    }
  }

  /** Следующая цель звена: ближнее известное место врага; никого — место встречи на пути от прорыва к Управе. */
  private next(s: Squad, now: number, known: readonly Vec2[], cx: number, cy: number): void {
    const S = FIRETEAMS.squad;
    const { ctx } = this;
    let aim: Vec2 | null = null;
    let best = Infinity;
    for (const p of known) {
      const d = Math.hypot(p.x - cx, p.y - cy);
      if (d > S.reach || this.empty.some((e) => Math.hypot(e.x - p.x, e.y - p.y) < 90)) continue;
      let cost = d;
      for (const o of this.squads) if (o !== s && o.aim && o.live && Math.hypot(o.aim.x - p.x, o.aim.y - p.y) < 220) cost += S.loadCost;
      // Прежняя цель — чтобы не метаться.
      if (s.aim && s.live && Math.hypot(s.aim.x - p.x, s.aim.y - p.y) < 160) cost -= 120;
      if (cost < best) {
        best = cost;
        aim = p;
      }
    }
    s.live = !!aim;
    s.close = false;
    if (!aim) aim = this.meeting(s);
    if (!aim) return;
    // Уже на месте встречи — стоит.
    if (!s.live && s.state === 'hold' && s.aim && Math.hypot(cx - aim.x, cy - aim.y) < S.search * 1.5) return;
    s.aim = { x: aim.x, y: aim.y };
    s.spots.clear();
    s.state = 'march';
    s.since = now;
    ctx.fireteams.march(s, s.members, s.aim, { short: s.live ? S.standoff : 40 });
  }

  /** Где встречать прорвавшихся, пока никого не видели. */
  private meeting(s: Squad): Vec2 | null {
    const { ctx } = this;
    const gate = poiWorld(ctx, 'nexus_gate');
    if (!gate) return null;
    const from = ctx.war.fronts.find((f) => f.owner === 'rebels')?.apron;
    if (!from) return gate;
    const k = FIRETEAMS.squad.meet + (this.squads.indexOf(s) % 3) * 0.08;
    const a = ctx.nav.nearestWalkable(gate.x + (from.x - gate.x) * k, gate.y + (from.y - gate.y) * k, 8);
    return a >= 0 ? { x: ctx.nav.worldX(a), y: ctx.nav.worldY(a) } : gate;
  }

  /** Пришли: по углам вокруг, лицом к месту врага. */
  private settle(s: Squad, now: number, cx: number, cy: number): void {
    const S = FIRETEAMS.squad;
    const { ctx } = this;
    ctx.fireteams.halt(s);
    s.state = 'hold';
    s.since = now;
    s.until = now + this.rng.range(S.hold[0], S.hold[1]);
    this.stats.holds++;
    const at = { x: s.members[0]?.x ?? cx, y: s.members[0]?.y ?? cy };
    const gate = poiWorld(ctx, 'nexus_gate');
    const look = s.aim && Math.hypot(s.aim.x - at.x, s.aim.y - at.y) > 60 ? s.aim : (ctx.war.nearestKnown(at.x, at.y) ?? gate ?? at);
    const taken: Vec2[] = [];
    for (const o of this.squads) if (o !== s) taken.push(...o.spots.values());
    const free = cornerSpots(ctx, at, look, s.members.length, { search: S.search, spacing: S.spacing, minWalls: S.minWalls, taken });
    s.spots.clear();
    for (const c of s.members) {
      if (!free.length) break;
      let j = 0;
      for (let i = 1; i < free.length; i++) if (Math.hypot(free[i].x - c.x, free[i].y - c.y) < Math.hypot(free[j].x - c.x, free[j].y - c.y)) j = i;
      s.spots.set(c, free.splice(j, 1)[0]);
    }
  }

  /** Потери или врагов вдвое больше: к Управе, там ждать пополнения. */
  private fallBack(s: Squad, now: number): void {
    const gate = poiWorld(this.ctx, 'nexus_gate');
    if (!gate) return;
    this.stats.backs++;
    s.state = 'back';
    s.since = now;
    s.live = false;
    s.aim = { x: gate.x, y: gate.y };
    s.spots.clear();
    s.homes.clear();
    this.ctx.fireteams.march(s, s.members, gate, { short: 90, through: true });
    const c = s.members[0];
    if (c) call(c, 'fallback', now, this.rng);
  }
}
