/** Описание системы — docs/dayplan.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { Vec2 } from '../core/math';
import { DAY_PLAN } from '../config/dayPlan';
import { LIGHTING } from '../config/lighting';
import { ROUTINE } from '../config/routine';
import { LABOR } from '../config/labor';
import { CitizenBrain } from '../ai/brains/CitizenBrain';

/** Дело на сегодня: любимое место, в гости, ждать гостя, искать работу. Часы — от начала суток плана (dayStart). */
export type SlotKind = 'haunt' | 'visit' | 'host' | 'job';
export interface Slot {
  kind: SlotKind;
  at: number;
  /** До какого часа (хозяин — ждать дома; остальные — опоздал позже, не пойдёт). */
  end: number;
  /** К кому в гости (visit) или кто придёт (host). */
  other: Character | null;
  done: boolean;
}

/** Любимое место жителя (навсегда): кафе (столик), скамейка или бочка; свой час. */
export interface Haunt {
  kind: 'cafe' | 'bench' | 'barrel';
  /** Номер кафе (seats.cafe), скамейки или бочки. */
  idx: number;
  x: number;
  y: number;
  name: string;
  hour: number;
}

/** Место, куда сесть или встать на любимом месте, и куда смотреть. */
export interface HauntSpot extends Vec2 {
  lookX: number;
  lookY: number;
  sit: boolean;
  kind: Haunt['kind'];
  idx: number;
}

/** Стул у столика кафе (или место у стойки, если столиков нет — sit = false). */
interface CafeSeat {
  x: number;
  y: number;
  lookX: number;
  lookY: number;
  cafe: number;
  sit: boolean;
  taken: Character | null;
}

/** Профессии со сменой (продавцы, повара, курьеры…) — дела только вне смены. */
const SHIFTED = new Set<string>(ROUTINE.shifted);
const SKIP = new Set(DAY_PLAN.skip);

/** Попадает ли час h в [a, b) по кругу суток. */
function within(h: number, a: number, b: number): boolean {
  a = ((a % 24) + 24) % 24;
  b = ((b % 24) + 24) % 24;
  return a <= b ? h >= a && h < b : h >= a || h < b;
}

/**
 * План дня горожанина. Распорядок (systems/Routine) задаёт общий ритм — сон, смены, фазы; но у каждого были только
 * случайные занятия по фазе. Теперь у жителя свои дела в своё время:
 * - **любимое место** — кафе, скамейка или бочка у дома, свой час (утренний кофе, обед, вечер), там свои завсегдатаи;
 * - **в гости** — к родне или другу к условленному часу; хозяин в это время ждёт дома, нет его — «а договаривались»;
 * - **поиск работы** — безработный утром идёт в штаб ТС: место есть — устраивается, нет — «опять ничего».
 * Выходит заранее — по длине пути. Опоздал сильно — сегодня уже не идёт.
 */
export class DayPlan {
  enabled = DAY_PLAN.enabled;
  readonly rng: Rng;
  readonly stats = { cups: 0, plans: 0, haunts: 0, hauntGo: 0, hauntSat: 0, hauntFailed: 0, hauntTimeout: 0, hauntBroken: 0, noSpot: 0, closed: 0, barrelInstead: 0, regulars: 0, full: 0, visits: 0, visitGo: 0, met: 0, stoodUp: 0, hosts: 0, jobGo: 0, applied: 0, noJob: 0, late: 0 };
  readonly seats: CafeSeat[] = [];
  readonly cafes: { x: number; y: number; name: string; id: number }[] = [];
  private readonly habit = new Map<number, Haunt | null>();
  /** Завсегдатаи мест: «вид:номер» → их любимые места (часы). */
  private readonly regulars = new Map<string, Haunt[]>();
  private readonly plans = new Map<Character, { day: number; slots: Slot[] }>();
  private built = false;
  private sweepLeft = 5;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0xda7a);
  }

  // ───────────────────────────── часы ─────────────────────────────

  /** Сутки плана (номер) и час от их начала. */
  private clock(): { day: number; h: number } {
    const f = LIGHTING.start + this.ctx.time / LIGHTING.dayLength - DAY_PLAN.dayStart / 24;
    const day = Math.floor(f);
    return { day, h: (f - day) * 24 };
  }

  /** Час сейчас — от начала суток плана (для сравнения с Slot.at / end). */
  hourNow(): number {
    return this.clock().h;
  }

  /** Час суток (0..24) → час от начала суток плана. */
  private rel(h: number): number {
    return (((h - DAY_PLAN.dayStart) % 24) + 24) % 24;
  }

  /** Смена жителя сейчас или в час h (со сдвигом распорядка); профессии без смен — нет смены. */
  private onShiftAt(c: Character, h: number): boolean {
    if (!c.profession || !SHIFTED.has(c.profession)) return false;
    const o = this.ctx.routine.offset(c);
    return within(h, ROUTINE.shift9to5.from + o, ROUTINE.shift9to5.to + o);
  }

  /** Спит в час h (по распорядку жителя). */
  private asleepAt(c: Character, h: number): boolean {
    const o = this.ctx.routine.offset(c);
    const late = this.ctx.routine.owl(c) ? ROUTINE.owlLate : 0;
    return within(h, ROUTINE.bed + o + late, ROUTINE.wake + o + late);
  }

  /** Свободен в час h: не спит и не на смене. */
  private freeAt(c: Character, h: number): boolean {
    return !this.asleepAt(c, h) && !this.onShiftAt(c, h);
  }

  // ───────────────────────────── кто и где ─────────────────────────────

  /** Живёт по плану: горожанин или рабочий ТС с жильём, не банда, не вор, не круглосуточная работа. */
  lives(c: Character): boolean {
    if (!c.alive || c.isPlayer || !(c.brain instanceof CitizenBrain) || (c.faction !== 'citizen' && c.faction !== 'cwu')) return false;
    if (c.gang >= 0 || (c.profession && SKIP.has(c.profession))) return false;
    return !!this.ctx.housing?.of(c);
  }

  /**
   * Стулья у столиков кафе (один раз): клетки вокруг стола, куда можно встать. Кафе без столиков (тесный зал — только
   * стойка) — места у стойки по бокам от покупателя: там стоят.
   */
  private build(): void {
    this.built = true;
    const { map, nav } = this.ctx;
    const ts = map.tileSize;
    const byId = new Map<number, number>();
    for (const t of map.poisOf('cafe_table')) {
      const id = t.id ?? -1;
      let ci = byId.get(id);
      if (ci === undefined) {
        const shop = this.ctx.shops?.shops.find((s) => s.id === id && s.kind === 'cafe');
        ci = this.cafes.length;
        byId.set(id, ci);
        this.cafes.push({ x: (t.x + 0.5) * ts, y: (t.y + 0.5) * ts, name: shop?.name ?? 'кафе', id });
      }
      const w = t.w ?? 1;
      const h = t.h ?? 1;
      const cx = (t.x + w / 2) * ts;
      const cy = (t.y + h / 2) * ts;
      const cand: Vec2[] = [];
      for (let k = 0; k < w; k++) cand.push({ x: (t.x + k + 0.5) * ts, y: (t.y - 0.5) * ts }, { x: (t.x + k + 0.5) * ts, y: (t.y + h + 0.5) * ts });
      for (let k = 0; k < h; k++) cand.push({ x: (t.x - 0.5) * ts, y: (t.y + k + 0.5) * ts }, { x: (t.x + w + 0.5) * ts, y: (t.y + k + 0.5) * ts });
      for (const p of cand) {
        const a = nav.nearestWalkable(p.x, p.y, 1);
        if (a < 0) continue;
        const x = nav.worldX(a);
        const y = nav.worldY(a);
        if (Math.hypot(x - p.x, y - p.y) > ts * 1.2 || this.seats.some((s) => Math.hypot(s.x - x, s.y - y) < 20)) continue;
        this.seats.push({ x, y, lookX: cx, lookY: cy, cafe: ci, sit: true, taken: null });
      }
    }
    // Кафе без столиков: у стойки, сбоку от места покупателя (оно — для тех, кто берёт кофе).
    for (const shop of this.ctx.shops?.shops ?? []) {
      if (shop.kind !== 'cafe' || this.cafes.some((c) => c.id === shop.id)) continue;
      const ci = this.cafes.length;
      this.cafes.push({ x: shop.front.x, y: shop.front.y, name: shop.name, id: shop.id });
      const dx = shop.look.x - shop.front.x;
      const dy = shop.look.y - shop.front.y;
      const d = Math.hypot(dx, dy) || 1;
      const sx = -dy / d;
      const sy = dx / d;
      for (const k of [-1, 1, -2, 2]) {
        const a = nav.nearestWalkable(shop.front.x + sx * 22 * k, shop.front.y + sy * 22 * k, 1);
        if (a < 0) continue;
        const x = nav.worldX(a);
        const y = nav.worldY(a);
        if (Math.hypot(x - shop.front.x, y - shop.front.y) < 16 || this.seats.some((q) => Math.hypot(q.x - x, q.y - y) < 18)) continue;
        if (map.zoneAtWorld(x, y) !== map.zoneAtWorld(shop.front.x, shop.front.y)) continue;
        this.seats.push({ x, y, lookX: x + dx, lookY: y + dy, cafe: ci, sit: false, taken: null });
      }
    }
    // Средняя точка кафе — по его стульям (для расстояния до дома).
    this.cafes.forEach((c, i) => {
      const s = this.seats.filter((q) => q.cafe === i);
      if (!s.length) return;
      c.x = s.reduce((n, q) => n + q.x, 0) / s.length;
      c.y = s.reduce((n, q) => n + q.y, 0) / s.length;
    });
  }

  /** Любимое место жителя (один раз за жизнь; null — нет такого). */
  hauntOf(c: Character): Haunt | null {
    if (this.habit.has(c.pid)) return this.habit.get(c.pid)!;
    const H = DAY_PLAN.haunt;
    const home = this.ctx.housing?.of(c)?.at;
    let pick: Haunt | null = null;
    if (home && this.rng.chance(H.share)) {
      const st = this.ctx.street;
      const opts: { h: Omit<Haunt, 'hour'>; w: number }[] = [];
      // Ближе к дому — охотнее; где уже есть свои завсегдатаи — тоже.
      const near = (x: number, y: number): number => {
        const d = Math.hypot(x - home.x, y - home.y);
        return d > H.reach ? 0 : 1 / (1 + d / 600);
      };
      const pop = (kind: string, i: number): number => 1 + H.popular * (this.regulars.get(`${kind}:${i}`)?.length ?? 0);
      this.cafes.forEach((cf, i) => {
        if (this.seats.some((s) => s.cafe === i)) opts.push({ h: { kind: 'cafe', idx: i, x: cf.x, y: cf.y, name: cf.name }, w: H.kinds.cafe * near(cf.x, cf.y) * pop('cafe', i) });
      });
      st?.benches.forEach((b, i) => opts.push({ h: { kind: 'bench', idx: i, x: b.x, y: b.y, name: 'скамейка' }, w: H.kinds.bench * near(b.x, b.y) * pop('bench', i) }));
      st?.barrels.forEach((b, i) => opts.push({ h: { kind: 'barrel', idx: i, x: b.x, y: b.y, name: 'бочка' }, w: H.kinds.barrel * near(b.x, b.y) * pop('barrel', i) }));
      const live = opts.filter((o) => o.w > 0);
      // Ближайшие несколько — из них по весу (своё место у дома, а не через весь город).
      live.sort((a, b) => b.w - a.w);
      const top = live.slice(0, 6);
      const sum = top.reduce((n, o) => n + o.w, 0);
      let r = this.rng.range(0, sum);
      for (const o of top) {
        if ((r -= o.w) <= 0) {
          pick = { ...o.h, hour: this.hauntHour(c) };
          break;
        }
      }
      if (!pick && top.length) pick = { ...top[0].h, hour: this.hauntHour(c) };
    }
    if (pick) {
      // В своей компании — часто в тот же час, что кто-то из завсегдатаев.
      const key = `${pick.kind}:${pick.idx}`;
      const mates = this.regulars.get(key) ?? [];
      if (mates.length && this.rng.chance(H.sameHour)) {
        const h = (((this.rng.pick(mates).hour + this.rng.range(-0.2, 0.2)) % 24) + 24) % 24;
        if (this.freeAt(c, h)) pick.hour = h;
      }
      this.regulars.set(key, [...mates, pick]);
      this.stats.haunts++;
    }
    this.habit.set(c.pid, pick);
    return pick;
  }

  /** Свой час на любимом месте: из DAY_PLAN.haunt.hours, свободный от смены и сна (рабочему — до смены или после). */
  private hauntHour(c: Character): number {
    const H = DAY_PLAN.haunt;
    const o = this.ctx.routine.offset(c);
    // Со сменой — до неё (сразу после подъёма) или после; без смены — утро, обед или вечер.
    const opts = (c.profession && SHIFTED.has(c.profession) ? [ROUTINE.wake + o + 0.4, ROUTINE.shift9to5.to + o + 0.6] : H.hours.map((h) => h + o)).filter((h) => this.freeAt(c, h));
    const base = opts.length ? this.rng.pick(opts) : H.hours[H.hours.length - 1];
    const h = (((base + this.rng.range(-H.jitter, H.jitter)) % 24) + 24) % 24;
    // Сдвиг не залезает в сон и смену.
    return this.freeAt(c, h) ? h : base;
  }

  // ───────────────────────────── план на день ─────────────────────────────

  /** План жителя на эти сутки (составляет при первом обращении за сутки). */
  private planOf(c: Character): Slot[] {
    const { day } = this.clock();
    let p = this.plans.get(c);
    if (p && p.day === day) return p.slots;
    // Запись — до составления: к хозяину, который сам зовёт в гости, план не составляется по кругу.
    p = { day, slots: [] };
    this.plans.set(c, p);
    this.compose(c, p.slots);
    this.stats.plans++;
    return p.slots;
  }

  /** Записать дело на сегодня (сюжет, тесты): kind в час hour (0..24), к кому; хозяину визита — «жду гостя». */
  add(c: Character, kind: SlotKind, hour: number, other: Character | null = null): void {
    const D = DAY_PLAN;
    const slots = this.planOf(c);
    const at = this.rel(hour);
    const late = kind === 'haunt' ? D.haunt.late : kind === 'job' ? D.job.late : kind === 'visit' ? D.visit.late : D.visit.hostStay;
    slots.push({ kind, at, end: at + late, other, done: false });
    if (kind === 'visit' && other) this.planOf(other).push({ kind: 'host', at: at - D.visit.hostEarly, end: at + D.visit.hostStay, other: c, done: false });
    slots.sort((x, y) => x.at - y.at);
  }

  /** Дела жителя на сегодня (тесты, подсказки). */
  today(c: Character): readonly Slot[] {
    return this.planOf(c);
  }

  /** Есть ли у жителя дело в часы [a, b] (от начала суток плана). */
  private busy(slots: readonly Slot[], a: number, b: number): boolean {
    return slots.some((s) => s.at < b + 0.6 && s.end > a - 0.6);
  }

  private compose(c: Character, slots: Slot[]): void {
    const D = DAY_PLAN;
    const R = this.ctx.routine;
    // Дела, чьё время на момент плана уже прошло (план составлен среди дня), не пишем.
    const nowH = this.clock().h;
    // Любимое место.
    const hn = this.hauntOf(c);
    if (hn && this.rng.chance(D.haunt.daily)) {
      const at = this.rel(hn.hour);
      if (at + D.haunt.late > nowH && !this.busy(slots, at, at + 1.5)) slots.push({ kind: 'haunt', at, end: at + D.haunt.late, other: null, done: false });
    }
    // Поиск работы: безработный горожанин (лоялисты сидят над бумагами в Управе).
    if (c.faction === 'citizen' && c.profession === 'citizen' && c.loyalty < LABOR.paperwork.minLoyalty && this.ctx.cwuHq?.present && this.rng.chance(D.job.chance)) {
      const h = this.rng.range(D.job.hours[0], D.job.hours[1]) + R.offset(c);
      const at = this.rel(h);
      if (at + D.job.late > nowH && this.freeAt(c, h) && !this.busy(slots, at, at + 1)) slots.push({ kind: 'job', at, end: at + D.job.late, other: null, done: false });
    }
    // В гости: к родне или другу с жильём; хозяин в этот час свободен — ему «жду гостя».
    if (this.rng.chance(D.visit.chance)) {
      const home = this.ctx.housing?.of(c);
      const kin = this.ctx.families?.kin(c) ?? [];
      const friends = this.ctx.relations?.enabled ? this.ctx.relations.circle(c, 'friends', false) : [];
      const hosts = [...kin, ...friends].filter((o, i, a) => a.indexOf(o) === i && this.lives(o) && o.home !== c.home && !!home && Math.hypot(this.ctx.housing!.of(o)!.at.x - home.at.x, this.ctx.housing!.of(o)!.at.y - home.at.y) < D.visit.seek);
      if (hosts.length) {
        const host = this.rng.pick(hosts);
        const h = this.rng.range(D.visit.hours[0], D.visit.hours[1]);
        const at = this.rel(h);
        const hostSlots = this.planOf(host);
        if (at > nowH && this.freeAt(c, h) && this.freeAt(host, h) && !this.busy(slots, at, at + D.visit.hostStay) && !this.busy(hostSlots, at - D.visit.hostEarly, at + D.visit.hostStay)) {
          slots.push({ kind: 'visit', at, end: at + D.visit.late, other: host, done: false });
          hostSlots.push({ kind: 'host', at: at - D.visit.hostEarly, end: at + D.visit.hostStay, other: c, done: false });
          this.stats.visits++;
        }
      }
    }
    slots.sort((a, b) => a.at - b.at);
  }

  /** Сколько часов идти до места (выйти заранее). */
  private leadOf(c: Character, s: Slot): number {
    const p = this.placeOf(c, s);
    if (!p) return DAY_PLAN.lead.margin;
    const sec = Math.hypot(p.x - c.x, p.y - c.y) / DAY_PLAN.lead.speed;
    return (sec / LIGHTING.dayLength) * 24 + DAY_PLAN.lead.margin;
  }

  /** Куда идти по делу. */
  private placeOf(c: Character, s: Slot): Vec2 | null {
    if (s.kind === 'haunt') return this.hauntOf(c);
    if (s.kind === 'visit') return s.other ? this.ctx.housing?.of(s.other)?.at ?? null : null;
    if (s.kind === 'host') return this.ctx.housing?.of(c)?.at ?? null;
    if (s.kind === 'job') return this.ctx.cwuHq?.counter ?? null;
    return null;
  }

  /**
   * Пора по делу (CitizenBrain.decide): первое дело, чьё время подошло (с запасом на дорогу) и ещё не прошло. Взял —
   * дело сделано (больше не предложит). Хозяин («жду гостя») — отдельно, через hosting.
   */
  due(c: Character): Slot | null {
    if (!this.enabled || !this.ctx.routine.enabled || !this.lives(c)) return null;
    if (!this.built) this.build();
    const { h } = this.clock();
    for (const s of this.planOf(c)) {
      if (s.done || s.kind === 'host') continue;
      if (h > s.end) {
        s.done = true;
        this.stats.late++;
        continue;
      }
      if (h < s.at - this.leadOf(c, s)) continue;
      s.done = true;
      return s;
    }
    return null;
  }

  /** Ждёт гостя: до какого времени (с игры) быть дома; 0 — не ждёт. */
  hosting(c: Character): number {
    if (!this.enabled || !this.ctx.routine.enabled) return 0;
    const p = this.plans.get(c);
    if (!p || p.day !== this.clock().day) return 0;
    const { h } = this.clock();
    for (const s of p.slots) {
      if (s.kind !== 'host' || h < s.at || h > s.end || !s.other?.alive) continue;
      if (!s.done) {
        s.done = true;
        this.stats.hosts++;
      }
      return this.ctx.law.now + ((s.end - h) / 24) * LIGHTING.dayLength;
    }
    return 0;
  }

  /** Гость пришёл — хозяину больше ждать не надо (беседа началась). */
  met(guest: Character, host: Character): void {
    this.stats.met++;
    const p = this.plans.get(host);
    if (p) for (const s of p.slots) if (s.kind === 'host' && s.other === guest) s.end = -1;
  }

  // ───────────────────────────── любимое место ─────────────────────────────

  /** Занять место на любимом месте: стул в кафе, место на скамейке, у бочки. null — всё занято. */
  claim(c: Character): HauntSpot | null {
    const hn = this.hauntOf(c);
    if (!hn) return null;
    this.release(c);
    const st = this.ctx.street;
    if (hn.kind === 'cafe') {
      // Стул рядом со своими (завсегдатаи за одним столом), иначе любой свободный.
      const free = this.seats.filter((s) => s.cafe === hn.idx && (!s.taken || !s.taken.alive));
      if (!free.length) return this.full();
      const mates = this.seats.filter((s) => s.cafe === hn.idx && s.taken?.alive);
      free.sort((a, b) => this.mateDist(a, mates) - this.mateDist(b, mates));
      const s = free[0];
      s.taken = c;
      return { x: s.x, y: s.y, lookX: s.lookX, lookY: s.lookY, sit: s.sit, kind: 'cafe', idx: hn.idx };
    }
    if (hn.kind === 'bench') {
      const b = st?.benches[hn.idx];
      // Не зелёный код — на скамейках не сидят (как и в уличной жизни): к ближайшей бочке во дворе, если есть рядом.
      if (!b || this.ctx.war.code !== 'green') {
        this.stats.closed++;
        let best = -1;
        let bd = DAY_PLAN.haunt.barrelNear;
        st?.barrels.forEach((q, i) => {
          const d = Math.hypot(q.x - hn.x, q.y - hn.y);
          if (d < bd && q.taken.some((t) => !t || !t.alive)) {
            bd = d;
            best = i;
          }
        });
        const q = best >= 0 ? st!.barrels[best] : null;
        if (!q) return null;
        const k = q.taken.findIndex((t) => !t || !t.alive);
        q.taken[k] = c;
        this.stats.barrelInstead++;
        return { x: q.slots[k].x, y: q.slots[k].y, lookX: q.x, lookY: q.y, sit: false, kind: 'barrel', idx: best };
      }
      const k = b.taken.findIndex((t) => !t || !t.alive);
      if (k < 0) return this.full();
      b.taken[k] = c;
      const p = b.seats[k];
      return { x: p.x, y: p.y, lookX: p.x + b.nx * 60, lookY: p.y + b.ny * 60, sit: true, kind: 'bench', idx: hn.idx };
    }
    const b = st?.barrels[hn.idx];
    if (!b) return null;
    const k = b.taken.findIndex((t) => !t || !t.alive);
    if (k < 0) return this.full();
    b.taken[k] = c;
    const p = b.slots[k];
    return { x: p.x, y: p.y, lookX: b.x, lookY: b.y, sit: false, kind: 'barrel', idx: hn.idx };
  }

  private full(): null {
    this.stats.full++;
    return null;
  }

  /** Чашка за столиком кафе idx: в кассу хозяину, если c по карману (сверх квартплаты и запаса на еду). */
  cup(c: Character, idx: number): void {
    const { needs, ledger, shops } = this.ctx;
    const price = DAY_PLAN.haunt.cup;
    const shop = shops?.shops.find((s) => s.id === this.cafes[idx]?.id && s.kind === 'cafe');
    if (!needs?.enabled || c.isPlayer || !shop || shops.refusal(shop) === 'closed' || needs.budget(c, false) < price) return;
    if (ledger.pay(c, shop.till, price, 'cafe') > 0) this.stats.cups++;
  }

  private mateDist(s: CafeSeat, mates: readonly CafeSeat[]): number {
    let d = 1e9;
    for (const m of mates) d = Math.min(d, Math.hypot(m.x - s.x, m.y - s.y));
    return mates.length ? d : 0;
  }

  /** Освободить место (ушёл с любимого места). */
  release(c: Character): void {
    for (const s of this.seats) if (s.taken === c) s.taken = null;
    const st = this.ctx.street;
    if (!st) return;
    st.releaseBenchSeat(c);
    st.releaseBarrelSlot(c);
  }

  /** Свои на любимом месте сейчас: сидят там же (кафе, скамейка, бочка), в состоянии haunt. */
  mates(c: Character, spot: HauntSpot): Character[] {
    const out: Character[] = [];
    const st = this.ctx.street;
    const list: (Character | null)[] =
      spot.kind === 'cafe' ? this.seats.filter((s) => s.cafe === spot.idx).map((s) => s.taken) : spot.kind === 'bench' ? st?.benches[spot.idx]?.taken ?? [] : st?.barrels[spot.idx]?.taken ?? [];
    for (const o of list) {
      if (!o || o === c || !o.alive) continue;
      const b = o.brain;
      if (b instanceof CitizenBrain && b.fsm.current === 'haunt' && b.stayUntil > 0) out.push(o);
    }
    return out;
  }

  update(dt: number): void {
    if (!this.enabled) return;
    if (!this.built) this.build();
    // Ушедшие из жизни — места свободны, планы не нужны.
    for (const s of this.seats) if (s.taken && (!s.taken.alive || !(s.taken.brain instanceof CitizenBrain) || s.taken.brain.fsm.current !== 'haunt')) s.taken = null;
    if ((this.sweepLeft -= dt) > 0) return;
    this.sweepLeft = 5;
    for (const c of this.plans.keys()) if (!c.alive) this.plans.delete(c);
    // Место на скамейке или у бочки держит только тот, кто там (задержанного, сменившего мозг, — освободить).
    const st = this.ctx.street;
    const keep = (t: Character | null): boolean => !!t && t.alive && t.brain instanceof CitizenBrain && ['bench', 'barrel', 'haunt', 'hang'].includes(t.brain.fsm.current);
    for (const b of st?.benches ?? []) b.taken.forEach((t, k) => t && !keep(t) && (b.taken[k] = null));
    for (const b of st?.barrels ?? []) b.taken.forEach((t, k) => t && !keep(t) && (b.taken[k] = null));
  }
}
