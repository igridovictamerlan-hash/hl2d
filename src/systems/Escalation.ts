/** Описание системы — docs/city-reacts.md. */
import { about } from '../core/journal';
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Stimulus } from './Senses';
import type { Case } from './Suspects';
import type { Rng } from '../core/rng';
import { ESCALATION } from '../config/escalation';
import { CODE7 } from '../config/codeSeven';
import { FACTIONS } from '../config/factions';
import { whereOf } from '../world/places';
import { fmt } from './Radio';
import { CitizenBrain } from '../ai/brains/CitizenBrain';
import { CpBrain } from '../ai/brains/CpBrain';
import { LINES } from '../config/lines';
import { phrase } from './phrases';
import { coverAuthority } from '../entities/cover';
import { T } from '../world/tiles';
import type { Vec2 } from '../core/math';

/** Ступень квартала: 0 — обычно, 1 — усиленный патруль, 2 — проверки всех, 3 — комендантский час. */
export type Tier = 0 | 1 | 2 | 3;

/** Пост на выходе из квартала: где стоять, куда смотреть (наружу), насколько выход широк и кто стоит. */
interface ExitPost {
  pos: Vec2;
  face: number;
  score: number;
  holder: Character | null;
}

/**
 * Квартал помнит (config/escalation.ts): страх района у жителей (Senses — каждый раздражитель в зоне) и внимание ВС
 * (Suspects — известные ВС преступления). Ступени ВС по кварталу растут от одиночного случая к серии и спадают,
 * когда тихо: усиленный патруль (вызовы по рации — прочёсывание квартала), проверки всех (CID чаще, посты у
 * выходов), серия по городу — код жёлтый (держится, пока серия) и комендантский час в квартале (штраф на улице,
 * жители — по домам). Жители обходят страшные кварталы, лавки там закрываются, робкие переезжают. Своя
 * случайность (rng.fork).
 */
export class Escalation {
  enabled = true;
  private readonly fear: Float32Array;
  private readonly fearAt: Float32Array;
  private readonly heat: Float32Array;
  private readonly heatAt: Float32Array;
  readonly tier: Uint8Array;
  /** Когда в квартале последний раз убили сотрудника ВС (для объявлений). */
  private readonly officers = new Map<number, number>();
  private readonly curfewSince: Float32Array;
  private readonly patrolAt: Float32Array;
  /** Когда квартал стал страшным для дома (переезд). */
  private readonly dangerSince: Float32Array;
  /** Известные ВС убийства: время и зона. */
  private readonly kills: { t: number; zone: number }[] = [];
  /** Сколько убийств дела уже учтено (новые — в серию). */
  private readonly counted = new WeakMap<Case, number>();
  /** Дела, по которым уже учтено нападение (без убийства). */
  private readonly assaulted = new WeakSet<Case>();
  private readonly rng: Rng;
  /** Зоны, где возможен комендантский час (ESCALATION.curfewKinds), и «внешние» зоны для выходов из квартала. */
  private readonly curfewZone: Uint8Array;
  private readonly outsideZone: Uint8Array;
  /** Сколько кварталов под комендантским часом сейчас. */
  private curfews = 0;
  /** Кого и когда окликнули: первый и последний окрик и начало часа в зоне (новый час — новый счёт). */
  private readonly warned = new WeakMap<Character, { first: number; last: number; since: number }>();
  /** Когда юнит ВС последний раз окликал. */
  private readonly unitWarned = new WeakMap<Character, number>();
  /** Выходы кварталов (кэш по зоне) и кто на них стоит. */
  private readonly exits = new Map<number, ExitPost[]>();
  private postsAt = 0;
  private timer = 0;
  private moveAt = 0;
  /** Кварталы, которых жители избегают: кэш объединения с базовым набором (версия меняется при пересчёте). */
  private feared = new Set<number>();
  private version = 0;
  private readonly avoidCache = new WeakMap<ReadonlySet<number>, { v: number; set: ReadonlySet<number> }>();
  /** Код жёлтый держится, пока по городу серия. */
  serial = false;
  readonly stats = { notes: 0, tierUps: 0, patrols: 0, moves: 0, serial: 0, curfews: 0, warns: 0, posts: 0, officer: 0 };

  constructor(private readonly ctx: AiContext) {
    const n = Math.max(1, ctx.map.zones.length);
    this.fear = new Float32Array(n);
    this.fearAt = new Float32Array(n);
    this.heat = new Float32Array(n);
    this.heatAt = new Float32Array(n);
    this.tier = new Uint8Array(n);
    this.curfewSince = new Float32Array(n).fill(-1);
    this.patrolAt = new Float32Array(n).fill(-1e9);
    this.dangerSince = new Float32Array(n).fill(-1);
    this.rng = ctx.rng.fork(0xe5ca1);
    const curfewKinds = new Set<string>(ESCALATION.curfewKinds);
    const outsideKinds = new Set<string>(ESCALATION.posts.outside);
    this.curfewZone = new Uint8Array(n);
    this.outsideZone = new Uint8Array(n);
    for (const z of ctx.map.zones) {
      if (z.id >= n) continue;
      if (curfewKinds.has(z.kind)) this.curfewZone[z.id] = 1;
      if (outsideKinds.has(z.kind)) this.outsideZone[z.id] = 1;
    }
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  private zoneAt(x: number, y: number): number {
    return this.ctx.map.zoneAtWorld(x, y)?.id ?? -1;
  }

  /** Страх района сейчас (лениво спадает). */
  zoneFear(z: number): number {
    if (z < 0 || z >= this.fear.length || this.fear[z] <= 0) return 0;
    return this.fear[z] * 0.5 ** ((this.now - this.fearAt[z]) / ESCALATION.fear.halfLife);
  }

  /** Внимание ВС к кварталу сейчас. */
  zoneHeat(z: number): number {
    if (z < 0 || z >= this.heat.length || this.heat[z] <= 0) return 0;
    return this.heat[z] * 0.5 ** ((this.now - this.heatAt[z]) / ESCALATION.heat.halfLife);
  }

  fearAtPoint(x: number, y: number): number {
    return this.zoneFear(this.zoneAt(x, y));
  }

  private addFear(z: number, v: number): void {
    if (z < 0 || z >= this.fear.length || v <= 0) return;
    this.fear[z] = Math.min(ESCALATION.fear.max, this.zoneFear(z) + v);
    this.fearAt[z] = this.now;
  }

  private addHeat(z: number, v: number): void {
    if (z < 0 || z >= this.heat.length || v <= 0) return;
    this.heat[z] = this.zoneHeat(z) + v;
    this.heatAt[z] = this.now;
  }

  // ───────────────────────────── события ─────────────────────────────

  /** Раздражитель (Senses): квартал запоминает страх. Пересказы крика — почти не в счёт. */
  note(s: Stimulus): void {
    if (!this.enabled || !this.ctx.war.inCity(s.x, s.y)) return;
    const F = ESCALATION.fear as unknown as Record<string, number>;
    const v = (F[s.kind] ?? 0) * (s.hop > 0 ? 0.3 : 1);
    if (v <= 0) return;
    this.stats.notes++;
    this.addFear(this.zoneAt(s.x, s.y), v);
  }

  /** ВС узнал о преступлении (донос, видел сам, экспертиза): внимание к кварталу, учёт убийств серии. */
  caseKnown(cs: Case, _first: boolean): void {
    if (!this.enabled) return;
    const H = ESCALATION.heat;
    const before = this.counted.get(cs) ?? 0;
    const fresh = cs.kills - before;
    const assault = this.assaulted.has(cs);
    if (fresh > 0) {
      this.counted.set(cs, cs.kills);
      for (let i = 0; i < fresh; i++) this.kills.push({ t: this.now, zone: cs.zone });
      // Нападение того же дела уже учтено — убийство добавляет только разницу.
      const already = assault && before === 0 ? H.assault : 0;
      this.addHeat(cs.zone, H.murder * fresh - already + (cs.kills >= 2 ? H.serial : 0));
    } else if (before === 0 && !assault && cs.kind === 'assault') {
      this.assaulted.add(cs);
      this.addHeat(cs.zone, H.assault);
    }
    this.timer = 0;
  }

  /**
   * Код 7 (systems/CodeSeven): убит сотрудник ВС — внимание квартала сразу на высшую ступень (CODE7.heat): комендантский
   * час (в жилых и заводских кварталах), посты на выходах и проверки всех; спадает, как всякое внимание.
   */
  officerDown(x: number, y: number, heat: number = CODE7.heat): void {
    if (!this.enabled) return;
    const z = this.zoneAt(x, y);
    if (z < 0) return;
    this.addHeat(z, heat);
    this.officers.set(z, this.now);
    this.stats.officer++;
    this.timer = 0;
  }

  // ───────────────────────────── ступени ─────────────────────────────

  update(dt: number): void {
    if (!this.enabled) {
      this.releasePosts(() => 0);
      return;
    }
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = ESCALATION.every;
    const now = this.now;
    const T = ESCALATION.tiers;
    while (this.kills.length && now - this.kills[0].t > T.window) this.kills.shift();
    const cityKills = this.kills.length;
    this.serial = cityKills >= T.serialKills;
    // Кварталы, которых избегают.
    const feared = new Set<number>();
    let curfewN = 0;
    for (let z = 0; z < this.tier.length; z++) {
      const f = this.zoneFear(z);
      if (f >= ESCALATION.avoid) feared.add(z);
      if (f >= ESCALATION.move.at) {
        if (this.dangerSince[z] < 0) this.dangerSince[z] = now;
      } else this.dangerSince[z] = -1;
      const h = this.zoneHeat(z);
      if (h <= 0.5 && this.tier[z] === 0) continue;
      const zk = this.kills.reduce((n, k) => n + (k.zone === z ? 1 : 0), 0);
      let t: 0 | 1 | 2 | 3 = 0;
      if (h >= T.patrol) t = 1;
      if (h >= T.lockdown || zk >= T.zoneKills) t = 2;
      if ((this.serial && zk >= 1) || h >= T.curfew) t = 3;
      // Комендантский час — только там, где живут и работают; проспект, площадь, лавки и т. п. — не выше проверок.
      if (t === 3 && !this.curfewZone[z]) t = 2;
      if (t !== this.tier[z]) this.setTier(z, t as Tier);
      if (t === 3) curfewN++;
      if (t >= 1 && now - this.patrolAt[z] >= ESCALATION.patrol.every) {
        this.patrolAt[z] = now;
        this.patrol(z, t as Tier);
      }
    }
    if (!sameSet(feared, this.feared)) {
      this.feared = feared;
      this.version++;
    }
    this.curfews = curfewN;
    this.updatePosts(now);
    // Серия — код жёлтый (держит WarSystem.holdYellow, пока серия идёт). Комендантский час в квартале (убит ВС) код города
    // не меняет: он — дело квартала (без секторов улиц — меняет, как раньше).
    if ((this.serial || (curfewN > 0 && !this.ctx.sectors?.enabled)) && this.ctx.war.code === 'green') {
      this.stats.serial++;
      const k = this.kills[this.kills.length - 1];
      const z = k ? k.zone : 0;
      const p = this.zonePoint(z);
      if (p) this.ctx.war.raiseAlarm(p.x, p.y, 'серия убийств', true, { kind: 'serial', radio: false });
    }
    if (now >= this.moveAt) {
      this.moveAt = now + ESCALATION.move.every;
      this.moveOut();
    }
  }

  /** За что ступень: серия по городу, убитый сотрудник ВС, убийства в квартале. */
  private reason(z: number, t: Tier): string {
    const W = ESCALATION.why;
    if (t >= 3 && this.serial) return W.serial;
    if (this.now - (this.officers.get(z) ?? -Infinity) < ESCALATION.heat.halfLife) return W.officer;
    return t >= 2 ? W.kills : W.assault;
  }

  private setTier(z: number, t: Tier): void {
    const prev = this.tier[z] as Tier;
    this.tier[z] = t;
    const zone = this.ctx.map.zones[z];
    if (!zone) return;
    const L = ESCALATION.lines;
    const vars = { zone: zone.name, where: whereOf(zone), what: this.reason(z, t), grace: ESCALATION.curfewGrace };
    if (t > prev) {
      this.stats.tierUps++;
      if (t === 3) {
        this.curfewSince[z] = this.now;
        this.stats.curfews++;
      }
      const text = fmt(L.up[t - 1], vars);
      this.ctx.radio?.announce(text, 3);
      this.ctx.talk?.event(t === 3 && vars.what === ESCALATION.why.serial ? 'serial' : 'district', this.zonePoint(z)?.x ?? 0, this.zonePoint(z)?.y ?? 0, { what: vars.what, big: t >= 2, radius: 900 });
      if (this.ctx.player && this.zoneAt(this.ctx.player.x, this.ctx.player.y) === z) {
        this.ctx.bus.emit('announce', { text: `${zone.name}: ${ESCALATION.labels[t]}` });
      }
    } else {
      if (t < 3) this.curfewSince[z] = -1;
      if (t === 0) this.ctx.radio?.announce(fmt(this.rng.pick(L.down), vars), 1);
    }
  }

  /** Усиленный патруль: юниты по рации — прочесать квартал (ступень 2 — у выходов). */
  private patrol(z: number, t: Tier): void {
    const p = this.zonePoint(z);
    if (!p) return;
    this.stats.patrols++;
    const units = ESCALATION.patrol.units[t];
    this.ctx.radio?.report('district', p.x, p.y, { what: ESCALATION.labels[t], units });
  }

  /** Случайная точка квартала (проходимая). */
  zonePoint(z: number): { x: number; y: number } | null {
    const list = this.ctx.nav.anchorsByZone.get(z);
    if (!list || !list.length) return null;
    const a = this.rng.pick(list);
    return { x: this.ctx.nav.worldX(a), y: this.ctx.nav.worldY(a) };
  }

  // ───────────────────────────── посты на выходах ─────────────────────────────

  /** Якорь на открытом месте (не комната, не двор под крышей, не дверь): тайл под центром якоря. */
  private openAir(ax: number, ay: number): boolean {
    const t = this.ctx.map.tileAt(ax + 1, ay + 1);
    return t !== T.INTERIOR && t !== T.COURTYARD && t !== T.DOOR;
  }

  /**
   * Выходы из квартала z (кэш): якоря квартала на открытом месте не дальше posts.reach якорей от проходимого места
   * «внешней» зоны (улица, площадь, соседний квартал). Широкие выходы — первыми (больше проходимых якорей чужой
   * зоны рядом), не ближе posts.spacing px друг к другу; лицом — в сторону чужой зоны (наружу).
   */
  private exitsOf(z: number): ExitPost[] {
    let list = this.exits.get(z);
    if (list) return list;
    list = [];
    this.exits.set(z, list);
    const { nav } = this.ctx;
    const P = ESCALATION.posts;
    const R = P.reach;
    const cand: { a: number; n: number; face: number }[] = [];
    for (const a of nav.anchorsByZone.get(z) ?? []) {
      const ax = nav.ax(a);
      const ay = nav.ay(a);
      if (!this.openAir(ax, ay)) continue;
      let n = 0;
      let sx = 0;
      let sy = 0;
      for (let dy = -R; dy <= R; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          const bx = ax + dx;
          const by = ay + dy;
          if (!nav.isWalkable(bx, by)) continue;
          const b = by * nav.w + bx;
          if (nav.zone[b] === z || !this.outsideZone[nav.zone[b]] || nav.level[b] !== nav.level[a] || !this.openAir(bx, by)) continue;
          n++;
          sx += dx;
          sy += dy;
        }
      }
      if (n > 0) cand.push({ a, n, face: Math.atan2(sy, sx) });
    }
    cand.sort((u, v) => v.n - u.n || u.a - v.a);
    const keep = P.count[P.count.length - 1];
    for (const c of cand) {
      const x = nav.worldX(c.a);
      const y = nav.worldY(c.a);
      if (list.every((o) => Math.hypot(o.pos.x - x, o.pos.y - y) >= P.spacing)) list.push({ pos: { x, y }, face: c.face, score: c.n, holder: null });
      if (list.length >= keep) break;
    }
    return list;
  }

  /** Стоит ли на посту его юнит: жив, мозг тот же и пост за ним (rally). */
  private holds(p: ExitPost): boolean {
    const c = p.holder;
    const b = c?.brain;
    return !!c && c.alive && b instanceof CpBrain && b.rally === p.pos;
  }

  /** Снять юнита с поста: назад к патрулю (пост освобождается). */
  private release(p: ExitPost): void {
    if (this.holds(p)) {
      const b = p.holder!.brain as CpBrain;
      b.rally = null;
      if (b.fsm.current === 'guard') b.fsm.change(b.idleState);
    }
    p.holder = null;
  }

  /** Снять посты, которых больше не нужно: want(z) — сколько постов нужно в квартале z; лишние и осиротевшие уходят. */
  private releasePosts(want: (z: number) => number): void {
    for (const [z, list] of this.exits) {
      const n = want(z);
      for (let i = 0; i < list.length; i++) if (list[i].holder && (i >= n || !this.holds(list[i]))) this.release(list[i]);
    }
  }

  /** Свободные патрульные ВС города, которых можно поставить на пост. */
  private postPool(): Character[] {
    const out: Character[] = [];
    for (const c of this.ctx.entities.list) {
      const b = c.brain;
      if (!c.alive || c.isPlayer || !(b instanceof CpBrain) || c.law.phase !== 'none' || !b.canExitPost() || !this.ctx.war.inCity(c.x, c.y)) continue;
      out.push(c);
    }
    return out;
  }

  /**
   * Посты на выходах из кварталов со ступенью 2 и выше (зоны curfewKinds): раз в posts.every с — снять лишних и
   * осиротевших, поставить на свободные места ближайших свободных патрульных (не дальше posts.seek px, всего не больше
   * posts.max). Ступень упала, красный код (мобилизация) — посты снимают.
   */
  private updatePosts(now: number): void {
    const P = ESCALATION.posts;
    if (now < this.postsAt) return;
    this.postsAt = now + P.every;
    const red = this.ctx.war.code === 'red';
    const want: { z: number; n: number; t: number }[] = [];
    if (!red) {
      for (let z = 0; z < this.tier.length; z++) {
        const t = this.tier[z];
        if (t >= 2 && this.curfewZone[z]) want.push({ z, n: P.count[t], t });
      }
    }
    const need = new Map<number, number>();
    for (const w of want) need.set(w.z, w.n);
    this.releasePosts((z) => need.get(z) ?? 0);
    let total = 0;
    for (const list of this.exits.values()) for (const p of list) if (p.holder) total++;
    if (!want.length || total >= P.max) return;
    want.sort((a, b) => b.t - a.t || this.zoneHeat(b.z) - this.zoneHeat(a.z) || a.z - b.z);
    let pool: Character[] | null = null;
    for (const w of want) {
      const list = this.exitsOf(w.z);
      for (let i = 0; i < Math.min(w.n, list.length) && total < P.max; i++) {
        const p = list[i];
        // Район закрыл штаб — выходы держат его посты.
        if (p.holder || this.ctx.hq.holds(p.pos.x, p.pos.y)) continue;
        pool ??= this.postPool();
        let best = -1;
        let bestD: number = P.seek;
        for (let k = 0; k < pool.length; k++) {
          const d = Math.hypot(pool[k].x - p.pos.x, pool[k].y - p.pos.y);
          if (d < bestD) {
            bestD = d;
            best = k;
          }
        }
        if (best < 0) continue;
        const c = pool.splice(best, 1)[0];
        (c.brain as CpBrain).assignExitPost(p.pos, p.face);
        p.holder = c;
        total++;
        this.stats.posts++;
      }
    }
  }

  /** Переезд: робкий одинокий житель из страшного квартала съезжает в свободное жильё подальше. */
  private moveOut(): void {
    const { ctx } = this;
    const M = ESCALATION.move;
    const now = this.now;
    const housing = ctx.housing;
    if (!housing) return;
    for (const c of ctx.entities.list) {
      if (!c.alive || c.isPlayer || c.family >= 0 || c.gang >= 0 || c.home < 0 || !(c.brain instanceof CitizenBrain) || c.faction !== 'citizen') continue;
      const d = housing.of(c);
      if (!d) continue;
      const z = this.zoneAt(d.at.x, d.at.y);
      if (z < 0 || this.dangerSince[z] < 0 || now - this.dangerSince[z] < M.after) continue;
      if ((ctx.relations?.persona(c).brave ?? 0.5) > M.maxBrave) continue;
      const nd = housing.pick(housing.prefsOf(c), null, (o) => this.zoneFear(this.zoneAt(o.at.x, o.at.y)) < ESCALATION.avoid && Math.hypot(o.at.x - d.at.x, o.at.y - d.at.y) > 500);
      if (!nd) return;
      housing.evict(c);
      housing.settle([c], nd);
      this.stats.moves++;
      const zone = ctx.map.zones[z];
      ctx.law.log(fmt(this.rng.pick(ESCALATION.lines.move), { who: c.name, where: whereOf(zone ?? null) }), 'world', about(c));
      return;
    }
  }

  // ───────────────────────────── запросы ─────────────────────────────

  /** Ступень квартала в точке. */
  tierAt(x: number, y: number): Tier {
    const z = this.zoneAt(x, y);
    return z >= 0 && z < this.tier.length ? (this.tier[z] as Tier) : 0;
  }

  /** Множитель плановых проверок CID в точке. */
  checkMul(x: number, y: number): number {
    return this.enabled ? ESCALATION.checkMul[this.tierAt(x, y)] : 1;
  }

  /** Комендантский час в квартале действует (после отсрочки) в этой точке. */
  curfewAt(x: number, y: number): boolean {
    const z = this.zoneAt(x, y);
    return this.enabled && z >= 0 && this.tier[z] === 3 && this.curfewSince[z] >= 0 && this.now - this.curfewSince[z] > ESCALATION.curfewGrace;
  }

  /** Идёт ли комендантский час хоть в одном квартале (быстрый выход для осмотра ВС). */
  get curfewOn(): boolean {
    return this.enabled && this.curfews > 0;
  }

  /**
   * Житель должен сидеть дома: комендантский час в квартале, где он сейчас или где его дом. Час бывает только в зонах
   * ESCALATION.curfewKinds (в остальных ступень не выше 2), так что житель с домом в проходной зоне его не получает.
   */
  curfewFor(c: Character): boolean {
    if (!this.enabled || this.curfews === 0 || FACTIONS[c.faction].authority) return false;
    if (this.tierAt(c.x, c.y) === 3) return true;
    const d = this.ctx.housing?.of(c);
    return !!d && this.tierAt(d.at.x, d.at.y) === 3;
  }

  /**
   * Подчиняется ли час: мозг горожанина в состоянии «домой» или «укрыться» (идёт или уже пришёл к двери) — он и
   * так делает то, что ему приказали бы, останавливать его незачем. Всё остальное (стоит, гуляет, игрок) — нет.
   */
  private complying(c: Character): boolean {
    const b = c.brain;
    if (!(b instanceof CitizenBrain)) return false;
    const s = b.fsm.current;
    return s === 'shelter' || s === 'home';
  }

  /**
   * Может ли человек сейчас быть нарушителем часа: час в его квартале действует (после отсрочки), он на улице, не
   * сотрудник Протектората (и не переодет в него), не под разбирательством, не идёт домой.
   */
  private breaker(c: Character): boolean {
    return (
      this.curfewAt(c.x, c.y) && c.alive && !c.downed && !FACTIONS[c.faction].authority && c.faction !== 'vort' && c.law.phase === 'none' &&
      !coverAuthority(c) && this.ctx.war.outdoors(c) && !this.complying(c)
    );
  }

  /**
   * Предупредить: ВС видит на улице квартала с часом человека, который не идёт домой, — окликает («По домам!»), но
   * не останавливает. Не чаще warn.every с на человека и warn.unitEvery с на юнита. Игроку — строка в журнал,
   * горожанин иногда отвечает. true — окрик прозвучал.
   */
  warn(cp: Character, c: Character): boolean {
    if (!this.enabled || this.curfews === 0 || !this.breaker(c)) return false;
    const W = ESCALATION.warn;
    const now = this.now;
    if (now - (this.unitWarned.get(cp) ?? -1e9) < W.unitEvery) return false;
    const since = this.curfewSince[this.zoneAt(c.x, c.y)];
    const prev = this.warned.get(c);
    // Тот же час и окрик не старше forget — счёт идёт с первого окрика; иначе начинается заново.
    const w = prev && prev.since === since && now - prev.last <= W.forget ? prev : null;
    if (w && now - w.last < W.every) return false;
    if (!this.ctx.law.canSee(cp, c)) return false;
    this.unitWarned.set(cp, now);
    if (w) w.last = now;
    else this.warned.set(c, { first: now, last: now, since });
    this.stats.warns++;
    cp.say(phrase(this.rng, cp, LINES.cpWarnZoneCurfew, c), now, W.sayTime);
    if (c.isPlayer) this.ctx.bus.emit('log', { text: W.playerLog, kind: 'law' });
    else if (this.rng.chance(W.replyChance)) c.say(phrase(this.rng, c, LINES.zoneCurfewReply, cp), now, W.replyTime);
    return true;
  }

  /**
   * Нарушает ли комендантский час квартала (ВС — приказ стоять, штраф «по домам», повторно — арест). Только тот, кого
   * окликнули не меньше warn.grace с назад (и окрик не старше warn.forget, в этом же часе), кто не идёт домой
   * (complying) и кого не проверяли ближе warn.recheck с.
   */
  curfewViolation(c: Character): boolean {
    if (!this.curfewOn || !this.breaker(c)) return false;
    const W = ESCALATION.warn;
    const now = this.now;
    const w = this.warned.get(c);
    if (!w || w.since !== this.curfewSince[this.zoneAt(c.x, c.y)] || now - w.first < W.grace || now - w.last > W.forget) return false;
    return now - c.law.lastCheck > W.recheck;
  }

  /** Избегаемые зоны: базовый набор плюс страшные кварталы (кэш — не новый Set на каждый путь). */
  avoidFor(base: ReadonlySet<number>): ReadonlySet<number> {
    if (!this.enabled || !this.feared.size) return base;
    const c = this.avoidCache.get(base);
    if (c && c.v === this.version) return c.set;
    const set = new Set(base);
    for (const z of this.feared) set.add(z);
    this.avoidCache.set(base, { v: this.version, set });
    return set;
  }

  /** Страшно ли в квартале точки: 0 — нет, 1 — неспокойно, 2 — опасно. */
  dread(x: number, y: number): 0 | 1 | 2 {
    const f = this.fearAtPoint(x, y);
    return f >= ESCALATION.fear.danger ? 2 : f >= ESCALATION.fear.uneasy ? 1 : 0;
  }

  /** Подпись квартала для игрока (баннер зоны, карта): режим ВС или «неспокойно/опасно». */
  label(z: number): string {
    if (!this.enabled || z < 0 || z >= this.tier.length) return '';
    const t = this.tier[z];
    if (t > 0) return ESCALATION.labels[t];
    const f = this.zoneFear(z);
    return f >= ESCALATION.fear.danger ? ESCALATION.fearLabels.danger : f >= ESCALATION.fear.uneasy ? ESCALATION.fearLabels.uneasy : '';
  }

  /** Держать ли код жёлтый (серия убийств идёт). */
  get holdYellow(): boolean {
    return this.enabled && this.serial;
  }
}

function sameSet(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}
