import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import { FACTIONS } from '../config/factions';
import { SECTORS } from '../config/sectors';
import type { Rng } from '../core/rng';
import type { NavGrid } from '../world/NavGrid';
import type { GameMap } from '../world/GameMap';
import { whereOf } from '../world/places';
import { fmt } from './Radio';
import type { Corpse, Shot } from './CombatSystem';
import type { Case } from './Suspects';

/** 0 — спокойно, 1 — жёлтый, 2 — оранжевый, 3 — красный, 4 — багровый. */
export type SectorLevel = 0 | 1 | 2 | 3 | 4;
type Why = keyof typeof SECTORS.why;

/** Нарезка улиц на участки: чей якорь, соседи, центры. Считается один раз на карту. */
export interface SectorGrid {
  readonly count: number;
  /** Участок якоря (улица — свой, дом — ближайшей улицы), −1 — нет. */
  readonly of: Int16Array;
  /** Якорь на улице участка (а не в доме). */
  readonly street: Uint8Array;
  readonly near: readonly (readonly number[])[];
  /** Якорь в середине участка. */
  readonly center: readonly number[];
  readonly size: Int32Array;
}

/**
 * Нарезать улицы: центры не ближе cut.step по улице (жадно), куски — по пути до ближайшего центра, центр — в середину
 * куска (cut.relax раз), мелкие куски — соседям. Дома — за ближайшей улицей. Без случайности: карта та же — участки те же.
 */
export function cutSectors(nav: NavGrid, map: GameMap, outdoors: (c: { x: number; y: number }) => boolean): SectorGrid {
  const C = SECTORS.cut;
  const { w, h } = nav;
  const N = w * h;
  const kinds = new Set<string>(SECTORS.kinds);
  const street = new Uint8Array(N);
  const anchors: number[] = [];
  for (const i of nav.walkable) {
    if (nav.level[i] !== 0 || !kinds.has(map.zones[nav.zone[i]]?.kind ?? '') || !outdoors({ x: nav.worldX(i), y: nav.worldY(i) })) continue;
    street[i] = 1;
    anchors.push(i);
  }
  const off = [-1, 1, -w, w];
  const own = new Int16Array(N).fill(-1);
  const dist = new Int32Array(N);
  const queue = new Int32Array(anchors.length);
  /** Куски: каждому якорю улицы — ближайший по пути центр. */
  const grow = (seeds: readonly number[]): void => {
    own.fill(-1);
    let n = 0;
    seeds.forEach((s, k) => {
      own[s] = k;
      queue[n++] = s;
    });
    for (let q = 0; q < n; q++) {
      const i = queue[q];
      for (const d of off) {
        const j = i + d;
        if (j < 0 || j >= N || !street[j] || own[j] >= 0) continue;
        own[j] = own[i];
        queue[n++] = j;
      }
    }
  };
  // Посев: первый свободный якорь — центр, всё ближе step по улице — занято.
  const lim = C.step / map.tileSize;
  const taken = new Uint8Array(N);
  const stamp = new Int32Array(N).fill(-1);
  let seeds: number[] = [];
  for (const s of anchors) {
    if (taken[s]) continue;
    const id = seeds.length;
    seeds.push(s);
    let n = 0;
    queue[n++] = s;
    stamp[s] = id;
    dist[s] = 0;
    for (let q = 0; q < n; q++) {
      const i = queue[q];
      taken[i] = 1;
      if (dist[i] >= lim) continue;
      for (const d of off) {
        const j = i + d;
        if (j < 0 || j >= N || !street[j] || stamp[j] === id) continue;
        stamp[j] = id;
        dist[j] = dist[i] + 1;
        queue[n++] = j;
      }
    }
  }
  const sizes = (): Int32Array => {
    const n = new Int32Array(seeds.length);
    for (const i of anchors) if (own[i] >= 0) n[own[i]]++;
    return n;
  };
  grow(seeds);
  for (let k = 0; k < C.relax; k++) {
    const n = sizes();
    const sx = new Float64Array(seeds.length);
    const sy = new Float64Array(seeds.length);
    for (const i of anchors) {
      sx[own[i]] += i % w;
      sy[own[i]] += (i / w) | 0;
    }
    const best = new Float64Array(seeds.length).fill(Infinity);
    const mid = [...seeds];
    for (const i of anchors) {
      const o = own[i];
      const e = (i % w - sx[o] / n[o]) ** 2 + (((i / w) | 0) - sy[o] / n[o]) ** 2;
      if (e < best[o]) {
        best[o] = e;
        mid[o] = i;
      }
    }
    seeds = mid;
    grow(seeds);
  }
  const links = (): Set<number>[] => {
    const a = seeds.map(() => new Set<number>());
    for (const i of anchors) {
      if (own[i] < 0) continue;
      for (const j of [i + 1, i + w]) {
        if (j >= N || own[j] < 0 || own[j] === own[i]) continue;
        a[own[i]].add(own[j]);
        a[own[j]].add(own[i]);
      }
    }
    return a;
  };
  // Мелкие куски — соседям (одинокий дворик без соседей остаётся).
  const small = sizes();
  const joined = links();
  const kept = seeds.filter((_, k) => small[k] >= C.min || joined[k].size === 0);
  if (kept.length && kept.length < seeds.length) {
    seeds = kept;
    grow(seeds);
  }
  // Кусок, до которого центр не дошёл, бывает, только если выпал мелкий сосед без пути — такие якоря остаются без участка.
  const near = links().map((s) => [...s]);
  const size = sizes();
  const of = Int16Array.from(own);
  // Дома, дворы и стены — за ближайшей улицей.
  let edge: number[] = anchors.filter((i) => of[i] >= 0);
  for (let r = 0; r < C.reach && edge.length; r++) {
    const next: number[] = [];
    for (const i of edge) {
      for (const d of off) {
        const j = i + d;
        if (j < 0 || j >= N || of[j] >= 0 || nav.level[j] !== 0) continue;
        of[j] = of[i];
        next.push(j);
      }
    }
    edge = next;
  }
  return { count: seeds.length, of, street, near, center: seeds, size };
}

/**
 * Сектора улиц (docs/sectors.md): у каждого участка улицы свой накал. Греют его замеченные тела, убийства, о которых
 * узнали ВС, убитые сотрудники, убитые самим Протекторатом и громкие выстрелы (тихие — нет) — кто бы ни стрелял, игрок
 * или NPC, и при красном коде тоже; стихло — быстро остывает. Цвет участка видят все на
 * карте (MapView). Вместе с секторами убитый ВС больше не поднимает код жёлтый на весь город (WarSystem, CodeSeven,
 * Escalation) — прочёсывают рядом с местом.
 */
export class Sectors {
  enabled = true;
  /** Меняется, когда хоть один участок сменил цвет (карта перерисовывает слой). */
  version = 0;
  readonly stats = { kills: 0, fights: 0, officers: 0, assaults: 0, shots: 0, blasts: 0, ups: [0, 0, 0, 0, 0] };
  private cut: SectorGrid | null = null;
  private heat = new Float64Array(0);
  private at = new Float64Array(0);
  /** Когда на участке самом что-то было в последний раз (не отголосок соседей) — от этого считается тишина. */
  private busy = new Float64Array(0);
  private level = new Uint8Array(0);
  /** Штаб (systems/Headquarters): дело на участке не закрыто — цвет не ниже этого, как бы ни остыло. */
  private floor = new Uint8Array(0);
  /** Где на участке было последнее событие (куда ехать офицеру). */
  private ex = new Float64Array(0);
  private ey = new Float64Array(0);
  private why: Why[] = [];
  /** Запас громкости участка: сколько выстрелов уже учтено (стекает cap в минуту) и когда считали. */
  private loud = new Float64Array(0);
  private loudAt = new Float64Array(0);
  private readonly warm = new Set<number>();
  /** Сколько участков сейчас с цветом. */
  private lit = 0;
  /** Кого уже посчитали (pid → когда): тело, найденное после доноса, второй раз не греет. */
  private readonly dead = new Map<number, number>();
  private readonly assaults = new WeakSet<Case>();
  private readonly seen = new WeakSet<Shot>();
  private readonly aired = new Map<number, number>();
  private readonly shown = new Map<number, number>();
  private airAt = -Infinity;
  private huntUntil = -Infinity;
  private timer = 0;
  /** Участок и цвет под игроком (строка сверху). */
  private under: { s: number; level: number } = { s: -1, level: 0 };
  private readonly rng: Rng;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x5ec70);
    ctx.combat.deathListeners.push((c, killer) => this.onDeath(c, killer));
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  /** Нарезка (при первом обращении; World зовёт при старте, чтобы не считать посреди игры). */
  get grid(): SectorGrid {
    if (!this.cut) {
      const { nav, map, war } = this.ctx;
      this.cut = cutSectors(nav, map, (c) => war.outdoors(c));
      const n = this.cut.count;
      this.heat = new Float64Array(n);
      this.at = new Float64Array(n);
      this.busy = new Float64Array(n).fill(-Infinity);
      this.level = new Uint8Array(n);
      this.floor = new Uint8Array(n);
      this.ex = Float64Array.from(this.cut.center, (a) => nav.worldX(a));
      this.ey = Float64Array.from(this.cut.center, (a) => nav.worldY(a));
      this.loud = new Float64Array(n);
      this.loudAt = new Float64Array(n);
      this.why = new Array<Why>(n).fill('kill');
    }
    return this.cut;
  }

  /** Участок точки (дом — за ближайшей улицей), −1 — не город. */
  sectorAt(x: number, y: number): number {
    const { nav } = this.ctx;
    const ax = Math.max(0, Math.min(nav.w - 1, Math.round(x / nav.ts) - 1));
    const ay = Math.max(0, Math.min(nav.h - 1, Math.round(y / nav.ts) - 1));
    return this.grid.of[ay * nav.w + ax];
  }

  /** Накал участка сейчас: пока там что-то происходит — остывает медленно, стихло — быстро (SECTORS.cool). */
  heatOf(s: number): number {
    if (s < 0 || s >= this.grid.count || this.heat[s] <= 0) return 0;
    const C = SECTORS.cool;
    const now = this.now;
    const quiet = Math.max(0, now - Math.max(this.at[s], this.busy[s] + C.hold));
    return this.heat[s] * 0.5 ** ((now - this.at[s] - quiet) / C.busy + quiet / C.quiet);
  }

  levelOf(s: number): SectorLevel {
    return (this.enabled && s >= 0 && s < this.grid.count ? this.level[s] : 0) as SectorLevel;
  }

  levelAt(x: number, y: number): SectorLevel {
    return this.levelOf(this.sectorAt(x, y));
  }

  /** Есть ли хоть один цветной участок (карта не рисует пустой слой). */
  get anyLit(): boolean {
    return this.enabled && this.lit > 0;
  }

  /** Сколько на участке тихо, с (отголоски соседей тишину не прерывают). */
  quietFor(s: number): number {
    return s < 0 || s >= this.grid.count ? Infinity : this.now - this.busy[s];
  }

  /** Место последнего события участка (не было — его середина). */
  placeOf(s: number): { x: number; y: number } {
    return { x: this.ex[s], y: this.ey[s] };
  }

  /** Отчего участок горячий. */
  reasonOf(s: number): Why {
    return this.why[s] ?? 'shots';
  }

  /** Штаб держит цвет участка не ниже lv, пока дело не закрыто (0 — отпустить: остынет сам). */
  pin(s: number, lv: SectorLevel): void {
    if (s < 0 || s >= this.grid.count || this.floor[s] === lv) return;
    this.floor[s] = lv;
    this.warm.add(s);
  }

  /** Участок закрыт (офицер принял доклад, наряд доложил «чисто»): цвета больше нет, накал — с нуля. */
  quench(s: number): void {
    if (s < 0 || s >= this.grid.count) return;
    this.floor[s] = 0;
    this.heat[s] = 0;
    this.loud[s] = 0;
    if (this.level[s] > 0) {
      this.level[s] = 0;
      this.lit--;
      this.version++;
    }
    this.warm.delete(s);
  }

  /** echo — отголосок соседнего участка: греет, но тишину не прерывает. */
  private add(s: number, v: number, why: Why, echo = false, x = NaN, y = NaN): void {
    if (s < 0 || v <= 0) return;
    if (!echo && x === x) {
      this.ex[s] = x;
      this.ey[s] = y;
    }
    this.heat[s] = Math.min(SECTORS.heat.max, this.heatOf(s) + v);
    this.at[s] = this.now;
    if (!echo) this.busy[s] = this.now;
    // Чем разгорелся: стрельба не перебивает убийство, пока участок горячий.
    if (why !== 'shots' || this.level[s] === 0) this.why[s] = why;
    this.warm.add(s);
  }

  /**
   * Недавно убит сотрудник ВС: патрули рядом прочёсывают и при зелёном коде (раньше — пока держался общий жёлтый), даже
   * когда точка тревоги истекла, — ведут к последнему известному месту нападавшего (CpBrain.shouldHunt).
   */
  get hunting(): boolean {
    return this.enabled && this.now < this.huntUntil;
  }

  // ───────────────────────────── события ─────────────────────────────

  /** Считается ли событие: город (КПП и пустошь — нет: там граница). */
  private counts(x: number, y: number): boolean {
    return this.enabled && this.ctx.war.inCity(x, y);
  }

  /** Погибшего ещё не считали (отмечает). */
  private fresh(pid: number): boolean {
    const t = this.dead.get(pid);
    if (t !== undefined && this.now - t < SECTORS.heat.once) return false;
    this.dead.set(pid, this.now);
    return true;
  }

  /**
   * Погиб: сотрудник Протектората — участок горит сразу (пропал биосигнал, тело искать не надо); убит самим Протекторатом —
   * тоже сразу (ВС об этом знают). Остальных, кого убили игрок, банда или подполье, — когда заметят (body, crime).
   */
  private onDeath(c: Character, killer: Character | null): void {
    if (!this.enabled) return;
    // Новая смерть — новый счёт (номер человека бывает и у того, кто погибал раньше); донос в тот же миг — уже в счёте.
    if (this.dead.get(c.pid) !== this.now) this.dead.delete(c.pid);
    if (killer === c || !this.counts(c.x, c.y)) return;
    const officer = FACTIONS[c.faction].authority;
    const police = !!killer && FACTIONS[killer.faction].authority;
    if ((!officer && !police) || !this.fresh(c.pid)) return;
    const s = this.sectorAt(c.x, c.y);
    if (officer && !police) {
      this.lost();
      this.add(s, SECTORS.heat.officer, 'officer', false, c.x, c.y);
    } else {
      this.stats.fights++;
      this.add(s, SECTORS.heat.kill, 'fight', false, c.x, c.y);
    }
  }

  /** Потеря ВС: патрули рядом прочёсывают (при красном коде у ВС свои задачи). */
  private lost(): void {
    this.stats.officers++;
    if (this.ctx.war.code !== 'red') this.huntUntil = this.now + SECTORS.hunt;
  }

  /** Тело заметили ВС (сами или по рассказу). Умерший сам — не в счёт; посчитанный при гибели (onDeath) — тоже. */
  body(k: Corpse): void {
    if (!this.counts(k.x, k.y)) return;
    const cp = k.faction === 'cp';
    if (k.killer ? FACTIONS[k.killer.faction].authority : !cp) return;
    if (!this.fresh(k.pid)) return;
    if (cp) this.lost();
    else this.stats.kills++;
    this.add(this.sectorAt(k.x, k.y), cp ? SECTORS.heat.officer : SECTORS.heat.kill, cp ? 'officer' : 'kill', false, k.x, k.y);
  }

  /** ВС узнал о преступлении (донос, видел сам): каждый убитый — на своём месте, нападение — один раз на дело. */
  crime(cs: Case): void {
    if (!this.enabled) return;
    for (const d of cs.dead ?? []) {
      if (!this.counts(d.x, d.y) || !this.fresh(d.pid)) continue;
      this.stats.kills++;
      this.add(this.sectorAt(d.x, d.y), SECTORS.heat.kill, 'kill', false, d.x, d.y);
    }
    if (cs.kills > 0 || this.assaults.has(cs) || !this.counts(cs.x, cs.y)) return;
    this.assaults.add(cs);
    this.stats.assaults++;
    this.add(this.sectorAt(cs.x, cs.y), SECTORS.heat.assault, 'assault', false, cs.x, cs.y);
  }

  /** Выстрел или взрыв в городе, чей угодно: чем громче, тем больше; стрельбище академии — не в счёт. */
  private heard(q: Shot): void {
    const S = SECTORS.shot;
    const blast = q.weapon === 'blast';
    if (q.noise <= S.quiet || q.weapon === 'smoke' || q.shooter.cadet || q.shooter.atRange || !this.counts(q.x, q.y)) return;
    const s = this.sectorAt(q.x, q.y);
    if (s < 0) return;
    if (blast) this.stats.blasts++;
    else this.stats.shots++;
    const now = this.now;
    const left = Math.max(0, this.loud[s] - ((now - this.loudAt[s]) * S.cap) / 60);
    this.loudAt[s] = now;
    this.loud[s] = left;
    if (left >= S.cap) return;
    const v = blast ? SECTORS.heat.blast : (S.per * (q.noise - S.quiet)) / S.scale;
    this.loud[s] = left + v;
    this.add(s, v, 'shots', false, q.x, q.y);
    for (const n of this.grid.near[s]) this.add(n, v * S.near, 'shots', true);
  }

  // ───────────────────────────── ход времени ─────────────────────────────

  update(dt: number): void {
    if (!this.enabled) return;
    // Выстрелы живут в combat.shots около 2 с — каждый считаем один раз.
    const shots = this.ctx.combat.shots;
    for (let i = shots.length - 1; i >= 0; i--) {
      const q = shots[i];
      if (this.seen.has(q)) break;
      this.seen.add(q);
      this.heard(q);
    }
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = SECTORS.every;
    for (const s of [...this.warm]) this.recolor(s);
    for (const [pid, t] of this.dead) if (this.now - t > SECTORS.heat.once) this.dead.delete(pid);
    this.tellPlayer();
  }

  private recolor(s: number): void {
    const L = SECTORS.levels;
    const h = this.heatOf(s);
    const was = this.level[s];
    let lv = 0;
    while (lv < L.length && h >= L[lv]) lv++;
    // Гаснет с запасом: пока накал не ниже порога × fall, цвет держится.
    while (lv < was && h >= L[lv] * SECTORS.fall) lv++;
    if (lv < this.floor[s]) lv = this.floor[s];
    if (lv === 0 && h < 1) {
      this.heat[s] = 0;
      this.warm.delete(s);
    }
    if (lv === was) return;
    this.level[s] = lv;
    this.version++;
    if (was === 0) this.lit++;
    else if (lv === 0) this.lit--;
    if (lv < was) return;
    this.stats.ups[lv]++;
    this.radio(s, lv);
  }

  /** Надзор — о разгоревшемся участке. Оранжевый из-за убитого ВС уже объявлен «кодом 7»; при красном коде эфир занят войной. */
  private radio(s: number, lv: number): void {
    const R = SECTORS.radio;
    const now = this.now;
    if (this.ctx.war.code === 'red' || lv < R.from || (lv === R.from && this.why[s] === 'officer') || now - this.airAt < R.gap || now - (this.aired.get(s) ?? -Infinity) < R.again) return;
    this.airAt = now;
    this.aired.set(s, now);
    const what = SECTORS.why[this.why[s]];
    const line = fmt(this.rng.pick(SECTORS.lines[lv]), { where: this.whereOf(s), what });
    this.ctx.radio?.announce(line.replace(/([.!] )([а-яё])/g, (_, p: string, c: string) => p + c.toUpperCase()), lv >= 3 ? 3 : 1);
  }

  /** Где участок — словами («на Главном проспекте»). */
  whereOf(s: number): string {
    const { nav, map } = this.ctx;
    return whereOf(map.zones[nav.zone[this.grid.center[s]]] ?? null);
  }

  /** Подпись участка точки: «красный участок»; спокойный — ''. */
  label(x: number, y: number): string {
    return SECTORS.labels[this.levelAt(x, y)];
  }

  private tellPlayer(): void {
    const p = this.ctx.player;
    if (!p?.alive) return;
    const B = SECTORS.banner;
    const s = this.ctx.war.inCity(p.x, p.y) ? this.sectorAt(p.x, p.y) : -1;
    const lv = this.levelOf(s);
    const u = this.under;
    const up = s !== u.s || lv > u.level;
    const hotter = s === u.s && lv > u.level;
    this.under = { s, level: lv };
    if (!up || lv < B.from || this.ctx.war.code === 'red') return;
    const now = this.now;
    if (!hotter && now - (this.shown.get(s) ?? -Infinity) < B.again) return;
    this.shown.set(s, now);
    const zone = this.ctx.map.zoneAtWorld(p.x, p.y)?.name;
    this.ctx.bus.emit('announce', { text: zone ? `${zone} · ${SECTORS.labels[lv]}` : SECTORS.labels[lv] });
  }
}
