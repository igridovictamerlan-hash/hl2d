/** Описание системы — docs/city-life.md («Мебель»). */
import type { AiContext } from '../AiContext';
import type { Character } from '../../entities/Character';
import type { Vec2 } from '../../core/math';
import type { CitizenBrain } from './CitizenBrain';
import type { Furnish, Seat } from '../../systems/Furnishings';
import type { Chore } from '../../systems/HomeCare';
import { ARBAT } from '../../config/arbat';
import { FURN_USE, type HomeAct } from '../../config/homeFurniture';
import { HOUSEHOLDS } from '../../config/households';

const L = FURN_USE.life;
const ACTS = Object.keys(L.acts) as HomeAct[];

/**
 * Житель у себя дома: идёт к своей мебели и пользуется ею — готовит и ест за столом, сидит на диване, моется, роется в шкафу,
 * читает, слушает приёмник; спать ложится в свою кровать. Вещь занята или к ней не пройти — берётся за другое. Работает в
 * состояниях «дома» и «комендантский час» (CitizenBrain) и только там, где стоит настоящая мебель (systems/Furnishings.ts).
 */
export class HomeLife {
  private act: HomeAct | null = null;
  private item: Furnish | null = null;
  private seat: Seat | null = null;
  /** Уборка, стирка, ремонт (systems/HomeCare); у уборки цель — кучка на полу, а не вещь. */
  private chore: Chore | null = null;
  /** Уже пользуется (иначе — идёт к вещи). */
  private busy = false;
  /** Идёт или пользуется до этого времени; без дела — следующее выбирает тогда же. */
  private until = 0;
  /** За семейным столом: когда снова заговорить. */
  private talkAt = 0;
  /** Включил сам — уходя, выключит. */
  private readonly lit: Furnish[] = [];

  /** Есть ли у c дом с настоящей мебелью, и он сейчас в нём. */
  static ready(ctx: AiContext, c: Character): boolean {
    const d = ctx.furnishings?.present ? ctx.housing.of(c) : null;
    return !!d && ctx.furnishings.sameBuilding(d.at, c);
  }

  /** Куда идти спать: к своей кровати; нет свободной — null. */
  static bed(ctx: AiContext, c: Character): Vec2 | null {
    const s = ctx.furnishings?.present ? ctx.furnishings.bedFor(c) : null;
    return s ? ctx.furnishings.standOf(s) : null;
  }

  /** Лечь в свою кровать (уже стоит у неё). */
  sleep(b: CitizenBrain): boolean {
    const { ctx, self } = b;
    this.stop(b);
    const s = ctx.furnishings.bedFor(self);
    const at = s && ctx.furnishings.standOf(s);
    return !!at && Math.hypot(at.x - self.x, at.y - self.y) < 60 && ctx.furnishings.take(self, s, 'sleep');
  }

  /** Стряпает или ест: из дома не срывается, пока не доест. */
  get atMeal(): boolean {
    return this.act === 'cook' || this.act === 'eat';
  }

  update(b: CitizenBrain): void {
    const { ctx, self } = b;
    const now = ctx.law.now;
    if (!this.act) {
      if (now >= this.until) this.choose(b, now);
      return;
    }
    if (this.busy) {
      if (now < this.until && (!this.seat || self.perch)) {
        if (this.act === 'eat') this.table(b, now);
        return;
      }
      this.finish(b, now);
      return;
    }
    const to = this.goal(ctx);
    const st = b.mover.status;
    if (to && Math.hypot(to.x - self.x, to.y - self.y) < 14) this.begin(b, now);
    else if (!to || now > this.until || st === 'failed') this.drop(b, now);
    else if (st !== 'moving' && st !== 'pending') b.goToPoint(to);
  }

  /** Куда встать: к вещи или к кучке сора; null — вещь вынесли или загородили. */
  private goal(ctx: AiContext): Vec2 | null {
    if (this.chore?.act === 'tidy') return this.chore.litter;
    return this.item && !this.item.gone ? ctx.furnishings.standOf(this.seat ?? this.item) : null;
  }

  /** Ушёл из дома, испугался, лёг спать: всё бросить, встать, погасить своё. */
  stop(b: CitizenBrain): void {
    const { ctx, self } = b;
    if (this.act) this.drop(b, 0);
    if (self.perch) ctx.furnishings.leave(self);
    for (const o of this.lit) ctx.furnishings.toggle(o, false);
    this.lit.length = 0;
    this.until = 0;
  }

  /** Следующее дело: по весам, в часы еды — чаще у плиты и за столом. */
  private choose(b: CitizenBrain, now: number): void {
    const { ctx, self } = b;
    const F = ctx.furnishings;
    const h = ctx.routine.hour();
    const meal = L.meals.some(([a, z]) => h >= a && h < z) ? L.mealMul : 1;
    const dark = h >= L.dark[0] || h < L.dark[1];
    const options = new Map<HomeAct, { item: Furnish; seat: Seat | null }[]>();
    for (const o of F.ofHome(self.home)) {
      if (o.def.use === 'light' && dark && !o.on && o.home === self.home) {
        F.toggle(o, true);
        this.lit.push(o);
      }
      for (const [act, seat] of this.offers(o, self, F)) {
        const list = options.get(act);
        if (list) list.push({ item: o, seat });
        else options.set(act, [{ item: o, seat }]);
      }
    }
    // Хозяйство (systems/Households): отложить деньги, убрать еду, проверить шкаф; готовят из запаса, а не из воздуха.
    const hh = ctx.households?.enabled ? ctx.households : null;
    if (hh) {
      const box = hh.errand(self);
      if (box && (!box.user || box.user === self || !box.user.alive) && F.standOf(box)) return this.start(b, now, 'store', { item: box, seat: null });
      // Насорено, сломалось, бельё копится — сперва это (если руки дошли).
      const q = ctx.homeCare?.chore(self);
      if (q) return this.take(b, now, q);
      if (!hh.canCook(self)) options.delete('cook');
    }
    // Сварил — за стол.
    let act: HomeAct | null = self.soupBowl && options.has('eat') ? 'eat' : null;
    if (!act && hh) {
      const supper = hh.supping(self);
      if (options.has('eat') && hh.served(self)) {
        act = 'eat';
        self.soupBowl = true;
      } else if (options.has('cook') && (supper || self.hunger < ARBAT.meal.hungerBelow)) act = 'cook';
      else if (supper && options.has('eat')) act = 'eat';
    }
    if (!act) {
      self.soupBowl = false;
      const weight = (a: HomeAct) => (options.has(a) ? L.acts[a].w * (a === 'cook' || a === 'eat' ? meal : 1) : 0);
      let u = ctx.rng.next() * ACTS.reduce((s, a) => s + weight(a), 0);
      act = ACTS.find((a) => (u -= weight(a)) < 0) ?? null;
    }
    let list = act ? options.get(act)! : [];
    // Ужинают все за одним столом — за самым большим.
    if (act === 'eat' && hh?.supping(self)) {
      const table = hh.table(self.home);
      const same = list.filter((q) => q.seat && F.tableOf(q.seat) === table);
      if (same.length) list = same;
    }
    const pick = act && ctx.rng.pick(list);
    if (!pick) {
      this.until = now + 20;
      return;
    }
    this.start(b, now, act!, pick);
  }

  /** Взяться за дело: к вещи. */
  private start(b: CitizenBrain, now: number, act: HomeAct, pick: { item: Furnish; seat: Seat | null }): void {
    this.act = act;
    this.item = pick.item;
    this.seat = pick.seat;
    this.busy = false;
    this.until = now + L.walk;
    if (!this.seat) pick.item.user = b.self;
    b.goToPoint(b.ctx.furnishings.standOf(this.seat ?? this.item)!);
  }

  /** Взяться за уборку, стирку или ремонт. */
  private take(b: CitizenBrain, now: number, q: Chore): void {
    this.chore = q;
    if (q.act !== 'tidy') return this.start(b, now, q.act, { item: q.item, seat: null });
    this.act = 'tidy';
    this.item = this.seat = null;
    this.busy = false;
    this.until = now + L.walk;
    q.litter.user = b.self;
    b.goToPoint(q.litter);
  }

  /** Семейный ужин: за столом разговаривают. */
  private table(b: CitizenBrain, now: number): void {
    const { ctx, self } = b;
    if (now < this.talkAt || !ctx.households?.supping(self)) return;
    const [lo, hi] = HOUSEHOLDS.supper.talkEvery;
    this.talkAt = now + ctx.rng.range(lo, hi);
    if (ctx.talk.busy(self) || (self.speech && self.speech.until > now)) return;
    const mate = ctx.households.members(self.home).find((o) => o !== self && !o.isPlayer && o.family === self.family && !!o.perch && o.seated === 'eat' && !ctx.talk.busy(o));
    if (mate && ctx.talk.converse(self, mate, 'family')) return;
    if (ctx.rng.chance(0.4)) self.say(ctx.rng.pick(HOUSEHOLDS.lines.supper), now, 2.4);
  }

  /** Чем вещь может занять жильца: дело и место на ней. */
  private *offers(o: Furnish, self: Character, F: AiContext['furnishings']): Iterable<[HomeAct, Seat | null]> {
    const use = o.def.use;
    if (!use || use === 'sleep' || use === 'eat' || use === 'light' || o.broken) return;
    if (use === 'sit' || use === 'toilet' || o.kind === 'tub') {
      const s = o.seats.find((q) => !q.user && F.standOf(q));
      if (s) yield [use === 'sit' ? (F.tableOf(s)?.def.use === 'eat' ? 'eat' : 'sit') : (use as HomeAct), s];
      return;
    }
    if (o.user && o.user !== self && o.user.alive) return;
    if (use === 'listen' && o.on) return;
    if (F.standOf(o)) yield [use as HomeAct, null];
  }

  private begin(b: CitizenBrain, now: number): void {
    const { ctx, self } = b;
    const act = this.act!;
    const o = this.item;
    b.mover.stop();
    if (this.seat && !ctx.furnishings.take(self, this.seat, act === 'eat' ? 'eat' : 'sit')) return this.drop(b, now);
    this.busy = true;
    const [lo, hi] = act === 'eat' && ctx.households?.supping(self) ? HOUSEHOLDS.supper.sit : L.acts[act].time;
    this.until = now + ctx.rng.range(lo, hi);
    if (o && !this.seat) self.facing = Math.atan2(o.cy - self.y, o.cx - self.x);
    if (act === 'cook' || act === 'wash' || act === 'store' || this.chore) self.barPose = 'wipe';
    else if (o && act === 'music') {
      self.barPose = 'play';
      ctx.furnishings.toggle(o, true);
    }
    else if (act === 'read') [self.act, self.actAt, self.actUntil] = ['note', now, this.until];
    else if (o && act === 'listen') {
      ctx.furnishings.toggle(o, true);
      this.lit.push(o);
    }
    if (!this.chore && ctx.rng.chance(L.talk) && !(self.speech && self.speech.until > now)) self.say(ctx.rng.pick(FURN_USE.lines[act] ?? FURN_USE.lines.sit), now, 2);
  }

  private finish(b: CitizenBrain, now: number): void {
    const { ctx, self } = b;
    const hh = ctx.households?.enabled ? ctx.households : null;
    if (this.chore) ctx.homeCare.done(self, this.chore);
    else if (this.act === 'cook') self.soupBowl = hh ? hh.cook(self) : true;
    else if (this.act === 'store') hh?.visit(self, this.item!);
    else if (this.act === 'eat') {
      self.soupBowl = false;
      if (hh?.supping(self)) ctx.relations?.think(self, 'supper');
      if (hh?.eat(self)) return this.drop(b, now);
      // Голоден и есть чем — поел своего, как в столовой.
      const id = self.hunger < ARBAT.meal.hungerBelow ? ctx.shops?.foodOf(self) : null;
      if (id) ctx.economy.use(self, id);
    } else if (hh) ctx.homeCare?.used(self, this.act!);
    this.drop(b, now);
  }

  /** Дело кончено или сорвалось: встать, руки свободны, вещь — другим. */
  private drop(b: CitizenBrain, now: number): void {
    const { ctx, self } = b;
    if (this.item?.user === self) this.item.user = null;
    if (this.chore?.act === 'tidy' && this.chore.litter.user === self) this.chore.litter.user = null;
    this.chore = null;
    if (this.busy && this.act === 'music') ctx.furnishings.toggle(this.item!, false);
    if (this.busy && this.act === 'eat') ctx.talk?.stop(self);
    if (self.perch) ctx.furnishings.leave(self);
    if (self.barPose === 'wipe' || self.barPose === 'play') self.barPose = '';
    if (self.act === 'note') self.act = '';
    this.act = null;
    this.item = null;
    this.seat = null;
    this.busy = false;
    this.until = now + ctx.rng.range(L.pause[0], L.pause[1]);
  }
}
