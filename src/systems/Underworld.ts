/** Описание системы — docs/underworld.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { ClothSlot } from '../config/clothes';
import type { ItemId } from '../config/items';
import { UNDERWORLD } from '../config/underworld';
import { FACTIONS } from '../config/factions';
import { ITEMS } from '../config/items';
import { HOUSING } from '../config/housing';
import { Inventory } from '../entities/Inventory';
import { CitizenBrain } from '../ai/brains/CitizenBrain';
import { refreshClothes, wearsClothes } from './Gear';

/** После убийства: когда, где, до какого времени залёг, сделал ли уже «дела» дома. */
interface After {
  at: number;
  x: number;
  y: number;
  until: number;
  done: boolean;
}

const near: Character[] = [];
const IN_CUSTODY = new Set(['cuffed', 'entering', 'jailed']);
const CLOTH: readonly ClothSlot[] = ['hat', 'outer', 'top', 'neck', 'feet'];

/**
 * Преступный мир против патрулей. Раньше вор шёл к ближайшей жертве, лишь бы ВС не было видно прямо сейчас, подполье
 * ломало случайный узел, а убийца после дела жил как жил: ствол в кармане, та же куртка — его брали по гильзам и
 * приметам. Теперь:
 * - **присмотр** (`watched`): где патруль недавно проходил (точки обхода участков — systems/Beats) и где ВС рядом;
 *   вор и грабитель откладывают дело в людном для ВС месте и выбирают жертву там, где присмотра меньше; подполье —
 *   узел, место мины и патруль для охоты там, где ВС бывает реже;
 * - **после убийства** (не взяли на месте): залечь (чаще дома), дома — ствол в тайник (бандит — в общак), переодеться,
 *   попросить друга подтвердить алиби (Casework.alibi верит с шансом; ствол в тайнике находят при обыске с шансом).
 */
export class Underworld {
  enabled = UNDERWORLD.enabled;
  readonly rng: Rng;
  readonly stats = { skipped: 0, picked: 0, kills: 0, lieLow: 0, cleaned: 0, stashed: 0, dumped: 0, changed: 0, alibis: 0, vouched: 0, doubted: 0, homeFound: 0 };
  private readonly after = new Map<Character, After>();
  private readonly alibis = new Map<Character, { by: Character; from: number; to: number }>();
  private readonly believed = new Map<string, boolean>();
  private tick = 0;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x0dd);
    ctx.combat.deathListeners.push((c, killer) => this.onKill(c, killer));
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  /**
   * Присмотр ВС в точке (0 — никого и давно не было, больше — патруль рядом или только что прошёл): по ВС ближе
   * watch.live и по свежести ближайших точек обхода участков.
   */
  watched(x: number, y: number): number {
    const W = UNDERWORLD.watch;
    let live = 0;
    for (const o of this.ctx.entities.near(x, y, W.live, near)) {
      if (o.alive && o.fit && FACTIONS[o.faction].authority && !o.isPlayer) live += W.liveW;
    }
    let beat = 0;
    const B = this.ctx.beats;
    if (B?.enabled) {
      const now = this.now;
      for (const p of B.points) {
        if (Math.abs(p.x - x) > W.beatR || Math.abs(p.y - y) > W.beatR) continue;
        beat = Math.max(beat, 1 - Math.min(1, (now - p.visited) / W.stale));
      }
    }
    return Math.min(W.liveMax, live) + W.beatW * beat;
  }

  /** Вор или грабитель у места под присмотром — дело отложить (true). */
  tooWatched(c: Character): boolean {
    if (!this.enabled) return false;
    const T = UNDERWORLD.thief;
    if (this.watched(c.x, c.y) < T.skipAt || !this.rng.chance(T.skip)) return false;
    this.stats.skipped++;
    return true;
  }

  /** Штраф к выбору жертвы: где присмотр сильнее — «дальше» (в долях seek). */
  victimCost(o: Character): number {
    return this.enabled ? UNDERWORLD.thief.weight * this.watched(o.x, o.y) : 0;
  }

  /** Из кандидатов — где присмотр слабее (подполье: узел, место мины, патруль для охоты). */
  leastWatched<T extends { x: number; y: number }>(list: readonly T[]): T | null {
    if (!list.length) return null;
    let best = list[0];
    let bw = Infinity;
    for (const p of list) {
      const w = this.watched(p.x, p.y) + this.rng.range(0, 0.05);
      if (w < bw) {
        bw = w;
        best = p;
      }
    }
    this.stats.picked++;
    return best;
  }

  // ───────────────────────────── после убийства ─────────────────────────────

  private onKill(c: Character, killer: Character | null): void {
    if (!this.enabled || !killer || killer === c || killer.isPlayer || !killer.alive) return;
    if (FACTIONS[killer.faction].authority || killer.faction === 'rebel' || killer.faction === 'vort') return;
    if (killer.law.phase !== 'none') return;
    const A = UNDERWORLD.after;
    const now = this.now;
    this.after.set(killer, { at: now, x: c.x, y: c.y, until: now + this.rng.range(A.lieLow[0], A.lieLow[1]), done: false });
    this.stats.kills++;
    this.stats.lieLow++;
    // Алиби: друг (не лоялист) скажет, что был с ним.
    if (this.rng.chance(A.alibi)) {
      const friends = (this.ctx.relations?.circle(killer, 'friends') ?? []).filter((f) => f.alive && f !== c && !f.isPlayer && !FACTIONS[f.faction].authority && f.loyalty < A.friendLoyalty);
      if (friends.length) {
        this.alibis.set(killer, { by: this.rng.pick(friends), from: now - 60, to: now + 60 });
        this.stats.alibis++;
      }
    }
  }

  /** Залёг после убийства (CitizenBrain — чаще домой). */
  lyingLow(c: Character): boolean {
    if (!this.enabled) return false;
    const a = this.after.get(c);
    return !!a && this.now < a.until;
  }

  /**
   * Друг подтверждает алиби на время t (Casework.alibi): договорились — следствие верит с шансом believe (решается
   * один раз на дело).
   */
  vouches(c: Character, t: number): boolean {
    if (!this.enabled) return false;
    const a = this.alibis.get(c);
    if (!a || !a.by.alive || t < a.from || t > a.to) return false;
    const key = `${c.pid}:${Math.round(t)}`;
    let ok = this.believed.get(key);
    if (ok === undefined) {
      ok = this.rng.chance(UNDERWORLD.after.believe);
      this.believed.set(key, ok);
      if (ok) {
        this.stats.vouched++;
        a.by.say(this.rng.pick(UNDERWORLD.lines.vouch), this.now, 2.5);
      } else this.stats.doubted++;
    }
    return ok;
  }

  /** Обыск дома (Casework.charge): ствол w в тайнике задержанного находят с шансом homeSearch. */
  homeHas(c: Character, w: ItemId): boolean {
    if (!this.enabled) return false;
    const s = this.ctx.housing.of(c)?.stash;
    if (!s || !s.has(w) || !this.rng.chance(UNDERWORLD.after.homeSearch)) return false;
    this.stats.homeFound++;
    return true;
  }

  /** Дома: ствол — в тайник (бандит — в общак), одежду — сменить. */
  private cleanup(c: Character, home: boolean): void {
    const { ctx } = this;
    const A = UNDERWORLD.after;
    this.stats.cleaned++;
    const d = ctx.housing.of(c);
    const g = ctx.gangs?.of(c) ?? null;
    let stash: Inventory | null = null;
    if (home && d) {
      d.stash ??= new Inventory(HOUSING.safe.stash);
      stash = d.stash;
    }
    const guns = c.inventory.slots.filter((s) => ITEMS[s.id].kind === 'weapon' && s.id !== 'knife').map((s) => s.id);
    if (guns.length && this.rng.chance(A.stash)) {
      if (c.weapon && guns.includes(c.weapon)) ctx.combat.equip(c, null);
      for (const id of guns) {
        const n = c.inventory.count(id);
        const to = g ? g.stash : stash;
        if (to) {
          const k = to.add(id, n);
          c.inventory.remove(id, k);
          this.stats.stashed += k;
        } else {
          // Не дома — выбросил (в реку, в мусор): ствола больше нет ни у кого.
          c.inventory.remove(id, n);
          this.stats.dumped += n;
        }
      }
      c.say(this.rng.pick(UNDERWORLD.lines.stash), this.now, 2);
    }
    // Переодеться: прежнее — в тайник (или бросить), новое — из шкафа (Wardrobe).
    const W = ctx.wardrobe;
    if (W?.enabled && wearsClothes(c) && this.rng.chance(A.change)) {
      for (const slot of CLOTH) {
        const id = c.gear[slot];
        if (!id) continue;
        delete c.gear[slot];
        stash?.add(id, 1);
      }
      refreshClothes(c);
      c.clothes = null;
      W.dress(c);
      this.stats.changed++;
      c.say(this.rng.pick(UNDERWORLD.lines.change), this.now, 2);
    }
  }

  update(dt: number): void {
    if (!this.enabled) return;
    this.tick -= dt;
    if (this.tick > 0) return;
    this.tick = 1;
    const { ctx } = this;
    const now = this.now;
    const A = UNDERWORLD.after;
    for (const [c, a] of this.after) {
      if (!c.alive || IN_CUSTODY.has(c.law.phase) || now > a.until) {
        this.after.delete(c);
        continue;
      }
      if (a.done || c.law.phase !== 'none' || c.hostile || !(c.brain instanceof CitizenBrain)) continue;
      const d = ctx.housing.of(c);
      const home = !!d && (ctx.housing.inside(d, c) || Math.hypot(d.at.x - c.x, d.at.y - c.y) < A.near);
      if (!home && now - a.at < A.home) continue;
      a.done = true;
      this.cleanup(c, home);
    }
    for (const [c, a] of this.alibis) if (now - a.to > 1800 || !c.alive) this.alibis.delete(c);
  }
}
