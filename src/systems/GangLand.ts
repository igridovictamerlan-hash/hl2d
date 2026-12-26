/** Описание — docs/city-life.md «Война за районы». */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import type { StreetShop } from './StreetShops';
import type { Gang, GangSystem } from './Gangs';
import type { Rng } from '../core/rng';
import { FACTIONS } from '../config/factions';
import { GANG_LAND as L } from '../config/gangWar';

/** Точка, которую держит банда: район (жилой квартал) или лавка. */
export interface LandPoint {
  id: number;
  kind: 'quarter' | 'shop';
  name: string;
  /** Где стоять налётчикам: улица района, место перед прилавком. */
  at: Vec2;
  /** Зона квартала (у лавки −1) и район, за которым числится лавка. */
  zone: number;
  quarter: LandPoint | null;
  shop: StreetShop | null;
  /** Чья: номер банды или −1. */
  owner: number;
  /** Квартал у общаги этой банды: его не отбить (−1 — обычный). */
  home: number;
  fear: number;
  fearAt: number;
  /** Когда лавка платила и когда по району проходил дозор. */
  paidAt: number;
  guardAt: number;
  /** У кого отбили. */
  lostBy: number;
}

/** Идёт захват точки. held — почему время стоит. */
export interface Siege {
  point: LandPoint;
  by: Gang;
  left: number;
  total: number;
  since: number;
  idle: number;
  held: '' | 'foe' | 'cops' | 'empty';
}

const around: Character[] = [];
export const fmt = (s: string, v: Record<string, string | number>): string => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));
const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Земля банд: каждый район и каждая лавка кому-то платят. Банда приходит на чужую точку и держится там — точка переходит к ней,
 * хозяева сбегаются на оборону и потом возвращают своё. Здесь же страх района: он поднимает дань и злит стражу.
 */
export class GangLand {
  readonly points: LandPoint[] = [];
  readonly sieges: Siege[] = [];
  /** Меняется вместе с хозяевами: карта перекрашивается. */
  version = 0;
  readonly stats = { sieges: 0, taken: 0, failed: 0, angry: 0 };
  private readonly byZone = new Map<number, LandPoint>();
  private readonly byShop = new Map<StreetShop, LandPoint>();
  private readonly angryAt = new Map<LandPoint, number>();
  private lastAngry = -Infinity;
  private readonly rng: Rng;
  private built = false;
  private timer = 0;

  constructor(private readonly ctx: AiContext, private readonly gangs: GangSystem, readonly enabled: boolean) {
    this.rng = ctx.rng.fork(0x1a4d);
  }

  private get now(): number {
    return this.gangs.now;
  }

  /** Нарезать районы и лавки (раз, когда банды и лавки уже есть). */
  build(): void {
    if (this.built || !this.enabled || !this.gangs.gangs.length) return;
    this.built = true;
    const { map, nav, war, shops } = this.ctx;
    const ts = map.tileSize;
    const area = new Uint32Array(map.zones.length);
    for (let i = 0; i < map.zoneGrid.length; i++) if (map.zoneGrid[i] >= 0) area[map.zoneGrid[i]]++;
    const add = (p: Partial<LandPoint> & Pick<LandPoint, 'kind' | 'name' | 'at'>): LandPoint => {
      const q: LandPoint = { id: this.points.length, zone: -1, quarter: null, shop: null, owner: -1, home: -1, fear: 0, fearAt: 0, paidAt: -Infinity, guardAt: -Infinity, lostBy: -1, ...p };
      this.points.push(q);
      return q;
    };
    for (const z of map.zones) {
      const home = this.gangs.gangs.find((g) => g.turf.has(z.id) && z.name === g.quarter);
      if (z.kind !== 'residential' || (!home && (area[z.id] < L.area[0] || area[z.id] > L.area[1]))) continue;
      const list = nav.anchorsByZone.get(z.id) ?? [];
      let sx = 0;
      let sy = 0;
      for (const a of list) {
        sx += nav.worldX(a);
        sy += nav.worldY(a);
      }
      const mid = { x: sx / Math.max(1, list.length), y: sy / Math.max(1, list.length) };
      let at: Vec2 | null = null;
      let best = Infinity;
      for (const a of home ? home.anchors : list) {
        const q = { x: nav.worldX(a), y: nav.worldY(a) };
        const d = dist(q, mid);
        if (d < best && war.outdoors(q)) [best, at] = [d, q];
      }
      if (!at || (!home && L.skip.includes(map.districtAtWorld(at.x, at.y) ?? ''))) continue;
      const p = add({ kind: 'quarter', name: z.name, at, zone: z.id, owner: home?.id ?? -1, home: home?.id ?? -1 });
      this.byZone.set(z.id, p);
      if (home) for (const id of home.turf) this.byZone.set(id, p);
    }
    const quarters = [...this.points];
    // По очереди каждая банда берёт ближний к общаге ничейный район.
    for (let k = 0; k < L.start; k++) {
      for (const g of this.gangs.gangs) {
        const near = quarters.filter((q) => q.owner < 0).sort((a, b) => dist(a.at, g.hq) - dist(b.at, g.hq))[0];
        if (near) near.owner = g.id;
      }
    }
    const count = new Map<string, number>();
    for (const s of shops?.shops ?? []) {
      // Верхний город — под стражей: его лавки бандам не платят.
      if (L.skip.includes(map.districtAtWorld(s.front.x, s.front.y) ?? '')) continue;
      const q = this.nearQuarter(Math.floor(s.front.x / ts), Math.floor(s.front.y / ts));
      const boss = q && q.owner >= 0 ? q.owner : [...this.gangs.gangs].sort((a, b) => dist(a.hq, s.front) - dist(b.hq, s.front))[0].id;
      // Одинаковых ларьков много — в названии ещё и район.
      const n = (count.get(s.name) ?? 0) + 1;
      count.set(s.name, n);
      const p = add({ kind: 'shop', name: s.vendorSpot || !q ? `«${s.name}»` : `«${s.name}» (${q.name})`, at: s.front, shop: s, quarter: q, owner: boss });
      this.byShop.set(s, p);
    }
    // Банды выходят на чужое не разом: иначе бегут отбивать своё и оба налёта срываются.
    for (const g of this.gangs.gangs) g.nextRaid = this.now + this.rng.range(L.raid.first[0], L.raid.first[1]);
    this.version++;
  }

  /** Ближайший район к тайлу — кольцами наружу. */
  private nearQuarter(tx: number, ty: number): LandPoint | null {
    const { map } = this.ctx;
    for (let r = 0; r <= L.shopReach; r += 2) {
      for (let k = -r; k <= r; k += 2) {
        for (const [x, y] of [[tx + k, ty - r], [tx + k, ty + r], [tx - r, ty + k], [tx + r, ty + k]]) {
          const z = map.zoneAtTile(x, y);
          const p = z ? this.byZone.get(z.id) : undefined;
          if (p) return p;
        }
      }
    }
    return null;
  }

  // ——— Чьё ———

  /** Район, в котором точка мира (null — не район банд). */
  quarterAt(x: number, y: number): LandPoint | null {
    const z = this.points.length ? this.ctx.map.zoneAtWorld(x, y) : null;
    return z ? this.byZone.get(z.id) ?? null : null;
  }

  zoneOwner(zone: number): Gang | null {
    const p = this.byZone.get(zone);
    return p ? this.gangs.gangs[p.owner] ?? null : null;
  }

  /** Захваченный или свой район банды g в этой точке мира. */
  owns(g: Gang, x: number, y: number): boolean {
    return this.points.length > 0 && this.quarterAt(x, y)?.owner === g.id;
  }

  of(shop: StreetShop | null): LandPoint | null {
    return (shop && this.byShop.get(shop)) ?? null;
  }

  held(g: Gang, kind: LandPoint['kind']): LandPoint[] {
    return this.points.filter((p) => p.kind === kind && p.owner === g.id);
  }

  gangOf(p: LandPoint): Gang | null {
    return this.gangs.gangs[p.owner] ?? null;
  }

  siegeOf(p: LandPoint | null): Siege | null {
    return p ? this.sieges.find((s) => s.point === p) ?? null : null;
  }

  /** Лавки, с которых банде пора брать дань: ближние к общаге — первыми. */
  payers(g: Gang): LandPoint[] {
    const locks = this.ctx.locks;
    return this.held(g, 'shop')
      .filter((p) => this.now - p.paidAt >= L.tribute.every && !this.siegeOf(p) && !locks?.shut(p.shop!))
      .sort((a, b) => dist(a.at, g.hq) - dist(b.at, g.hq));
  }

  /** Дань с лавки: ларёк платит меньше, страх района добавляет. */
  tribute(p: LandPoint, base: number): number {
    p.paidAt = this.now;
    return Math.max(1, Math.round(base * (p.shop?.vendorSpot ? 1 : L.tribute.kiosk) * (1 + (this.fearOf(p) / 100) * L.fear.tax)));
  }

  // ——— Страх ———

  fearOf(p: LandPoint | null): number {
    const q = p?.quarter ?? p;
    if (!q || q.fear <= 0) return 0;
    return q.fear * 0.5 ** ((this.now - q.fearAt) / L.fear.half);
  }

  /** Страх района точки мира меняется на n. */
  scare(p: LandPoint | null, n: number): void {
    const q = p?.quarter ?? p;
    if (!q || q.kind !== 'quarter') return;
    q.fear = Math.max(0, Math.min(100, this.fearOf(q) + n));
    q.fearAt = this.now;
  }

  /** Дело рук бойца банды на своей земле — страшнее, чем на чужой. */
  crime(c: Character, at: Vec2, n: number): void {
    const q = c.gang >= 0 ? this.quarterAt(at.x, at.y) : null;
    if (q && q.owner === c.gang) this.scare(q, n);
  }

  /** Застращали район — стража идёт с проверкой (если ей не занесли). */
  private anger(): void {
    const F = L.fear;
    if (this.now - this.lastAngry < F.gap || this.ctx.war.code === 'red') return;
    for (const p of this.points) {
      const g = p.kind === 'quarter' && p.fear > 0 ? this.gangOf(p) : null;
      if (!g || this.fearOf(p) < F.angry || g.paidOff > this.now || this.now - (this.angryAt.get(p) ?? -Infinity) < F.rest) continue;
      this.lastAngry = this.now;
      this.angryAt.set(p, this.now);
      this.scare(p, -F.calm);
      this.stats.angry++;
      this.ctx.war.raiseAlarm(p.at.x, p.at.y, 'жалобы на поборы');
      if (this.ctx.player?.gang === g.id) this.log(L.log.angry, { point: p.name }, { you: true });
      return;
    }
  }

  // ——— Захват ———

  /** Налётчики банды g дошли до точки: начать захват (null — уже своё, чужая общага или захват идёт). */
  begin(g: Gang, p: LandPoint): Siege | null {
    const now = this.siegeOf(p);
    if (now) return now.by === g ? now : null;
    if (p.owner === g.id || p.home >= 0) return null;
    const s: Siege = { point: p, by: g, left: L.hold[p.kind], total: L.hold[p.kind], since: this.now, idle: 0, held: '' };
    this.sieges.push(s);
    this.stats.sieges++;
    const own = this.gangOf(p);
    const near = this.raiders(s)[0];
    near?.say(this.rng.pick(L.lines.come), this.ctx.law.now, 2.4);
    this.log(L.log.come, { by: g.def.name, point: p.name, owner: own ? fmt(L.log.owner, { gang: own.def.name }) : '' }, this.whose(p, g));
    if (own) {
      this.gangs.rallyTo(own, p.at, g, p);
      if (this.ctx.player?.gang === own.id) this.ctx.bus.emit('announce', { text: fmt(L.log.alarm, { point: p.name }) });
    }
    return s;
  }

  private whose(p: LandPoint, g: Gang): { you: true } | { at: Vec2 } {
    const mine = this.ctx.player?.gang ?? -1;
    return mine >= 0 && (mine === g.id || mine === p.owner) ? { you: true } : { at: p.at };
  }

  private log(text: string, v: Record<string, string | number>, where: object): void {
    this.ctx.bus.emit('log', { text: fmt(text, v), kind: 'world', ...where });
  }

  /** Бойцы захватчика у точки. */
  raiders(s: Siege): Character[] {
    return this.men(s.by.id, s.point.at, L.r);
  }

  private men(gang: number, at: Vec2, r: number): Character[] {
    const out: Character[] = [];
    for (const c of this.ctx.entities.near(at.x, at.y, r, around)) if (c.gang === gang && c.alive && c.fit && c.law.phase === 'none') out.push(c);
    return out;
  }

  private cops(at: Vec2): boolean {
    for (const c of this.ctx.entities.near(at.x, at.y, L.cops, around)) if (c.alive && c.fit && !c.isPlayer && FACTIONS[c.faction].authority) return true;
    return false;
  }

  /** Хозяева и налётчики у точки — враги, пока идёт захват. */
  clash(a: Character, b: Character): boolean {
    for (const s of this.sieges) {
      const own = s.point.owner;
      if (own < 0 || !((a.gang === own && b.gang === s.by.id) || (b.gang === own && a.gang === s.by.id))) continue;
      if (dist(a, s.point.at) < L.clash || dist(b, s.point.at) < L.clash) return true;
    }
    return false;
  }

  update(dt: number): void {
    if (!this.enabled) return;
    this.build();
    this.timer += dt;
    if (this.timer < L.every) return;
    const step = this.timer;
    this.timer = 0;
    for (let i = this.sieges.length - 1; i >= 0; i--) this.tick(this.sieges[i], step);
    this.anger();
  }

  private tick(s: Siege, dt: number): void {
    const p = s.point;
    const men = this.raiders(s);
    s.held = !men.length ? 'empty' : p.owner >= 0 && this.men(p.owner, p.at, L.r).length ? 'foe' : this.cops(p.at) ? 'cops' : '';
    s.idle = men.length ? 0 : s.idle + dt;
    if (!s.held) s.left -= dt * Math.min(L.rush, 1 + L.perMan * (men.length - 1));
    if (s.left <= 0) {
      this.end(s);
      men[0].say(this.rng.pick(L.lines.done), this.ctx.law.now, 2.4);
      this.take(p, s.by, men);
    } else if (s.idle > L.idle || this.now - s.since > L.most) {
      this.end(s);
      this.stats.failed++;
      men[0]?.say(this.rng.pick(L.lines.fail), this.ctx.law.now, 2.4);
      this.log(L.log.failed, { point: p.name, by: s.by.def.name }, this.whose(p, s.by));
      this.gangs.jobs.repelled(p);
    }
  }

  private end(s: Siege): void {
    const i = this.sieges.indexOf(s);
    if (i >= 0) this.sieges.splice(i, 1);
  }

  /** Точка переходит к банде g: район — вместе со своими лавками. */
  take(p: LandPoint, g: Gang, men: readonly Character[] = []): void {
    const old = this.gangOf(p);
    const where = this.whose(p, g);
    for (const q of p.kind === 'quarter' ? [p, ...this.points.filter((o) => o.quarter === p)] : [p]) {
      if (q.owner === g.id) continue;
      q.lostBy = q.owner;
      q.owner = g.id;
    }
    p.guardAt = -Infinity;
    this.version++;
    this.stats.taken++;
    g.stats.taken++;
    if (old) old.nextRaid = Math.min(old.nextRaid, this.now + this.rng.range(L.raid.back[0], L.raid.back[1]));
    this.log(L.log.taken, { point: p.name, by: g.def.name }, where);
    const mine = this.ctx.player?.gang ?? -1;
    if (mine >= 0 && mine === g.id) this.ctx.bus.emit('announce', { text: fmt(L.log.announceTaken, { point: p.name }) });
    else if (mine >= 0 && mine === old?.id) this.ctx.bus.emit('announce', { text: fmt(L.log.announceLost, { point: p.name, by: g.def.name }) });
    for (const c of men) this.gangs.ranks.took(c);
    this.gangs.jobs.took(p, g);
  }

  // ——— Куда идти ———

  /** Насколько банде g хочется эту точку (0 — не цель). */
  want(g: Gang, p: LandPoint): number {
    const R = L.raid;
    if (p.owner === g.id || p.home >= 0 || this.siegeOf(p)) return 0;
    const d = dist(p.at, g.hq);
    if (d > R.seek || (p.shop && this.ctx.locks?.shut(p.shop) && !p.shop.vendorSpot)) return 0;
    return (R.far / (R.far + d)) * (p.lostBy === g.id ? R.lost : 1) * (p.owner >= 0 ? R.enemy : 1) * (p.kind === 'shop' ? R.shop : 1) * (this.now - p.guardAt < L.guard ? R.guarded : 1);
  }

  /** Цель налёта NPC-банды (null — некуда); few — людей двое: только на лавку; of — месть: точка этой банды. */
  prey(g: Gang, few = false, of?: Gang): LandPoint | null {
    const full = this.held(g, 'quarter').length >= L.raid.most;
    // Лавок втрое больше районов — вес делим, чтобы ходили и туда и туда.
    const list = this.points.map((p) => [p, (of && p.owner !== of.id) || (p.kind === 'quarter' && (few || (full && p.lostBy !== g.id))) ? 0 : this.want(g, p) * (p.kind === 'shop' ? 0.25 : 1)] as const).filter(([, w]) => w > 0);
    let r = this.rng.range(0, list.reduce((n, [, w]) => n + w, 0));
    for (const [p, w] of list) if ((r -= w) < 0) return p;
    return null;
  }

  /** Когда банде снова на чужой район. */
  schedule(g: Gang): void {
    const pace = this.gangs.jobs.paceOf(g);
    g.nextRaid = this.now + this.rng.range(L.raid.every[0], L.raid.every[1]) / Math.max(0.2, pace);
  }

  /** Место у точки, куда можно дойти: лавка заперта — у её двери. */
  spot(p: LandPoint): Vec2 {
    const L2 = this.ctx.locks;
    const out = p.shop && L2?.enabled && L2.shut(p.shop) ? L2.outsideShop(p.shop, this.ctx.map.tileSize * 1.5) : null;
    return out ?? p.at;
  }

  // ——— Сохранение ———

  /** Хозяева точек по порядку: карта зерна та же — точки те же. */
  get save(): number[] | undefined {
    return this.points.length ? this.points.map((p) => p.owner) : undefined;
  }

  load(list: unknown): void {
    this.build();
    if (!Array.isArray(list) || list.length !== this.points.length) return;
    list.forEach((v, i) => {
      const p = this.points[i];
      if (p.home < 0 && Number.isInteger(v) && (v === -1 || this.gangs.gangs[v])) p.owner = v;
    });
    this.version++;
  }
}
