/** Описание — docs/city-life.md «Дела с бандой». */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import type { Convoy } from './Arsenal';
import type { Gang, GangOp, GangSystem } from './Gangs';
import type { UseHint } from '../core/useHint';
import type { Rng } from '../core/rng';
import { fmt, type LandPoint } from './GangLand';
import { GANG_JOBS as J, GANG_LAND as L, type GangCourse } from '../config/gangWar';
import { GANGS } from '../config/gangs';
import { USE_TEXT } from '../config/hints';
import { inCustody } from './CombatSystem';
import { gunOut } from './HiredHands';

export type GangJobKind = 'racket' | 'raid' | 'patrol' | 'convoy';

/** Дело, которое сейчас можно взять. */
export interface GangOffer {
  id: string;
  kind: GangJobKind;
  stops: LandPoint[];
  convoy: Convoy | null;
  name: string;
  desc: string;
  /** Бригада уже идёт на это дело — можно догнать. */
  op: GangOp | null;
}

/** Дело, на котором игрок: go — к месту, stay — держит точку, back — с добычей к общаку. */
export interface GangJob {
  kind: GangJobKind;
  gang: Gang;
  /** Ведёт сам (иначе — с бригадой: op). */
  lead: boolean;
  op: GangOp | null;
  stops: LandPoint[];
  step: number;
  convoy: Convoy | null;
  phase: 'go' | 'stay' | 'back';
  /** Дозор: сколько ещё стоять. */
  left: number;
  ends: number;
  loot: number;
  crates: number;
  /** Набранный вес. */
  weight: number;
  pressed: boolean;
  /** Когда был рядом с бригадой. */
  near: number;
  /** Сколько бойцов видели добычу. */
  eyes: number;
}

const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const around: Character[] = [];

/**
 * Дела игрока вместе с бандой: дань, налёт на чужой район, дозор по своему, засада на конвой. Шестёрка идёт с бригадой, с бойца —
 * ведёт людей сам (HiredHands, приказы на U). Добычу несут к общаку и делят: честно или утаив часть.
 */
export class GangJobs {
  active: GangJob | null = null;
  readonly stats = { taken: 0, done: 0, failed: 0, hidden: 0, caught: 0 };
  private readonly rng: Rng;
  private hidAt = -Infinity;

  constructor(private readonly ctx: AiContext, private readonly gangs: GangSystem) {
    this.rng = ctx.rng.fork(0x90b5);
  }

  private get now(): number {
    return this.gangs.now;
  }

  private get rank(): number {
    return this.gangs.player.rank;
  }

  private log(text: string, v: Record<string, string | number> = {}): void {
    this.ctx.bus.emit('log', { text: fmt(text, v), kind: 'system' });
  }

  private say(c: Character | null | undefined, lines: readonly string[], time = 2.4): void {
    if (c?.alive) c.say(this.rng.pick(lines), this.ctx.law.now, time);
  }

  // ——— Что предложить ———

  /** Дела на сейчас. Без случайности: панель перерисовывается каждый тик. */
  offers(): GangOffer[] {
    const { land } = this.gangs;
    const g = this.gangs.player.gang;
    if (!g || !land.enabled) return [];
    const out: GangOffer[] = [];
    const add = (kind: GangJobKind, stops: LandPoint[], desc: string, convoy: Convoy | null = null, op: GangOp | null = null): void => {
      out.push({ id: `${kind}${stops[0]?.id ?? ''}`, kind, stops, convoy, name: J.names[kind], desc, op });
    };
    const op = g.op;
    if (op && (op.kind === 'racket' || op.kind === 'raid' || op.kind === 'convoy')) add(op.kind, op.point ? [op.point] : [], op.point ? `Бригада уже идёт: ${op.point.name}` : 'Бригада уже в пути', op.convoy, op);
    const pay = land.payers(g).slice(0, J.stops[this.rank]);
    if (pay.length && !out.some((o) => o.kind === 'racket')) add('racket', this.route(pay, g.hq), pay.map((p) => p.name).join(', '));
    // Чужой район и чужая лавка — самые желанные (потерянное — первым).
    for (const kind of ['quarter', 'shop'] as const) {
      const p = land.points.filter((q) => q.kind === kind && land.want(g, q) > 0).sort((a, b) => land.want(g, b) - land.want(g, a))[0];
      if (p) add('raid', [p], `${p.name}${p.owner >= 0 ? ` — под бандой «${this.gangs.gangs[p.owner].def.name}»` : ' — ничья земля'}${p.lostBy === g.id ? ', отбили у нас' : ''}`);
    }
    const own = land.held(g, 'quarter').sort((a, b) => a.guardAt - b.guardAt).slice(0, 3);
    if (own.length && this.now - own[0].guardAt > L.guard) add('patrol', this.route(own, g.hq), own.map((p) => p.name).join(', '));
    const v = this.convoy(g);
    if (v && !out.some((o) => o.kind === 'convoy')) add('convoy', [], 'Колонна склада Протектората на марше: ящики с патронами и гранатами', v);
    return out;
  }

  private convoy(g: Gang): Convoy | null {
    const A = this.ctx.arsenal;
    return A?.present ? A.convoys.find((v) => v.phase === 'march' && dist(v.lead, g.hq) < GANGS.ops.convoy.seek) ?? null : null;
  }

  /** Обход: каждый раз к ближней точке. */
  private route(list: LandPoint[], from: Vec2): LandPoint[] {
    const left = [...list];
    const out: LandPoint[] = [];
    for (let at = from; left.length; ) {
      left.sort((a, b) => dist(a.at, at) - dist(b.at, at));
      out.push(left.shift()!);
      at = out[out.length - 1].at;
    }
    return out;
  }

  /** Почему сейчас нельзя ('' — можно). */
  refusal(o: GangOffer, how: 'follow' | 'lead' | 'send'): string {
    const { gangs } = this;
    if (gangs.player.debt > 0) return J.err.debt;
    if (this.active && how !== 'send') return J.err.busy;
    if (this.ctx.war.code === 'red') return J.err.red;
    if (how === 'lead') return this.rank < 1 && o.kind !== 'patrol' ? J.err.rank : '';
    if (how === 'send' && this.rank < 2) return J.err.rank;
    if (o.op) return '';
    if (o.kind === 'patrol') return J.err.away;
    if (gangs.player.gang!.op) return J.err.away;
    return gangs.free(gangs.player.gang!).length < GANGS.pairs.min ? J.err.nobody : '';
  }

  // ——— Начать ———

  /** Взять дело; строка — почему нет, null — пошли. */
  take(p: Character, id: string, how: 'follow' | 'lead' | 'send'): string | null {
    const g = this.gangs.player.gang;
    const o = this.offers().find((q) => q.id === id);
    if (!g || !o) return J.err.gone;
    const why = this.refusal(o, how);
    if (why) return why;
    let op = o.op;
    if (how !== 'lead' && !op) {
      op = this.gangs.startOp(g, o.kind as 'racket' | 'raid' | 'convoy', false, undefined, o.stops[0]);
      if (!op) return J.err.nobody;
    }
    const T = J.log;
    const what = this.nameOf(o.kind, o.stops[0] ?? null);
    if (how === 'send') {
      this.log(T.sent, { what });
      return null;
    }
    const job: GangJob = {
      kind: o.kind, gang: g, lead: how === 'lead', op: how === 'lead' ? null : op, stops: how === 'lead' ? o.stops : o.stops.slice(0, 1), step: 0, convoy: o.convoy, phase: 'go',
      left: 0, ends: this.now + J.time[o.kind], loot: 0, crates: 0, weight: 0, pressed: false, near: this.now, eyes: 0,
    };
    if (job.lead) {
      if (!this.gather(p, g, J.crew[this.rank]) && o.kind !== 'patrol') return J.err.nobody;
      this.say(this.crew()[0], J.lines.go);
      this.log(T.start[o.kind], { n: o.stops.length, point: o.stops[0]?.name ?? '' });
    } else {
      op!.guest = p;
      op!.until += J.hold;
      const lead = op!.team[0];
      this.say(lead, J.lines.lead);
      this.log(T.follow, { name: lead.name, what });
    }
    this.active = job;
    this.stats.taken++;
    return null;
  }

  /** Собрать людей: свои при игроке плюс ближние свободные до n. */
  private gather(p: Character, g: Gang, n: number): number {
    const H = this.ctx.hands;
    const have = H.hands.filter((h) => h.c.gang === g.id).length;
    const free = this.gangs.free(g).filter((c) => dist(c, p) < J.seek).sort((a, b) => dist(a, p) - dist(b, p));
    let k = have;
    for (const c of free) {
      if (k >= n) break;
      if (H.enlist(p, c, this.ctx.combat.maxRange(c) > 0 ? 'gun' : 'fists', 0, 0, true)) k++;
    }
    return k;
  }

  /** Бойцы банды при игроке. */
  crew(): Character[] {
    const g = this.gangs.player.gang;
    return this.ctx.hands?.hands.filter((h) => h.c.gang === g?.id && h.c.fit).map((h) => h.c) ?? [];
  }

  /** Отпустить бойцов дела (своих людей — оставить). */
  private dismiss(): void {
    const H = this.ctx.hands;
    const id = this.active?.gang.id;
    for (const h of [...(H?.hands ?? [])]) if (h.job && h.c.gang === id && !this.ctx.jobs?.involved(h.c)) H.release(h);
  }

  nameOf(kind: GangJobKind, p: LandPoint | null): string {
    return `${J.names[kind].toLowerCase()}${kind === 'raid' && p ? ` — ${p.name}` : ''}`;
  }

  // ——— Ход дела ———

  get target(): LandPoint | null {
    const a = this.active;
    return a && a.phase !== 'back' ? a.stops[a.step] ?? null : null;
  }

  update(p: Character | null, dt: number): void {
    this.hostiles();
    const a = this.active;
    if (!a) return;
    if (!p?.alive || p.gang !== a.gang.id) return this.fail('вы выбыли', 0);
    if (inCustody(p)) return this.fail('вас взяла стража', 0);
    if (this.now > a.ends) {
      if (a.phase !== 'back') return this.fail('слишком долго');
      return this.late(a);
    }
    if (a.phase === 'back') return;
    if (!a.lead) return this.withCrew(p, a);
    if (a.kind === 'convoy') return this.ambush(a);
    const t = this.target!;
    if (a.kind === 'raid') {
      const s = this.gangs.land.siegeOf(t);
      if (t.owner === a.gang.id) return this.won(p, a, t);
      if (!s && dist(p, this.gangs.land.spot(t)) < L.r * 0.7) this.gangs.land.begin(a.gang, t);
      a.phase = s ? 'stay' : 'go';
    } else if (a.kind === 'patrol') this.watch(p, a, t, dt);
  }

  /** Дозор: постоять у точки — и к следующей. */
  private watch(p: Character, a: GangJob, t: LandPoint, dt: number): void {
    const d = dist(p, t.at);
    if (a.phase === 'go') {
      if (d > J.near) return;
      a.phase = 'stay';
      a.left = J.stay;
    }
    if (d > J.leave || (a.left -= dt) > 0) return;
    t.guardAt = this.now;
    a.weight += J.weight.patrol / a.stops.length;
    this.next(a);
  }

  private next(a: GangJob): void {
    a.pressed = false;
    a.phase = 'go';
    if (++a.step >= a.stops.length) this.home(a);
  }

  /** Всё сделано — к общаку. */
  private home(a: GangJob): void {
    a.phase = 'back';
    a.ends = this.now + J.back;
    a.eyes = Math.max(a.eyes, this.crew().length);
    this.log(a.loot > 0 ? J.log.carry : J.log.back, { n: a.loot });
  }

  /** Идёт с бригадой: дело делает она, игрок — рядом. */
  private withCrew(p: Character, a: GangJob): void {
    const op = a.op!;
    const live = op.team.filter((c) => c.alive && c.fit);
    if (live.some((c) => dist(c, p) < J.beside)) a.near = this.now;
    if (op.won) {
      op.guest = null;
      if (this.now - a.near > J.late) return this.fail('бригада управилась без вас', 0);
      a.eyes = live.length;
      const W = J.weight;
      a.weight = (a.kind === 'raid' ? (op.point?.kind === 'quarter' ? W.quarter : W.shop) : W[a.kind]) * W.follow;
      if (a.loot > 0) this.say(live[0], J.lines.carry, 3);
      return this.home(a);
    }
    if (a.gang.op !== op) {
      op.guest = null;
      this.fail('бригада вернулась ни с чем', 0);
    }
  }

  /** Конвой: ящик донесён — дело сделано; колонна ушла и ящиков нет — сорвалось. */
  private ambush(a: GangJob): void {
    const A = this.ctx.arsenal;
    const at = this.crew()[0] ?? this.ctx.player!;
    const loose = A.looseOutside.some((c) => dist(c, at) < 700);
    if (loose) return;
    if (a.crates > 0) return this.home(a);
    if (!a.convoy || !A.convoys.includes(a.convoy)) this.fail('колонна ушла');
  }

  /** Ящик с конвоя — в общак (PlayerController). */
  crate(): void {
    const a = this.active;
    if (a?.kind !== 'convoy') return;
    a.crates++;
    a.weight = Math.max(a.weight, J.weight.convoy * (a.lead ? 1 : J.weight.follow));
  }

  /** Точка взята, пока игрок был на налёте. */
  private won(p: Character, a: GangJob, t: LandPoint): void {
    const T = L.tribute;
    for (const q of t.kind === 'quarter' ? this.gangs.land.points.filter((o) => o.quarter === t) : [t]) {
      if (q.shop) a.loot += this.ctx.ledger.pay(q.shop.till, p, t.kind === 'quarter' ? T.tillQuarter : T.tillShop, 'racket');
    }
    a.weight += t.kind === 'quarter' ? J.weight.quarter : J.weight.shop;
    this.next(a);
  }

  /** GangLand: точка перешла к банде g. */
  took(p: LandPoint, g: Gang): void {
    const op = g.op;
    if (op?.point === p) op.won = true;
    // Игрок с бригадой: касса взятой лавки — ему в руки, нести.
    const a = this.active;
    const who = this.ctx.player;
    if (a && !a.lead && a.op === op && op?.point === p && p.shop && who && dist(who, p.at) < J.beside) a.loot += this.ctx.ledger.pay(p.shop.till, who, L.tribute.tillShop, 'racket');
  }

  /** GangLand: захват сорвался; игрок-хозяин был рядом — его заслуга. */
  repelled(t: LandPoint): void {
    const p = this.ctx.player;
    if (!p?.alive || p.gang < 0 || p.gang !== t.owner || dist(p, t.at) > L.clash) return;
    this.gangs.player.gain(p, J.weight.defend);
    this.log(J.log.defended, { w: J.weight.defend });
  }

  /** Добыча бригады: дань — игроку, если он рядом (понесёт к общаку). */
  carries(op: GangOp): Character | null {
    const p = op.guest;
    return p?.alive && this.active?.op === op && op.team.some((c) => dist(c, p) < J.beside) ? p : null;
  }

  hauled(n: number): void {
    if (this.active) this.active.loot += n;
  }

  private fail(why: string, weight: number = J.weight.fail): void {
    const a = this.active;
    if (!a) return;
    if (a.op) a.op.guest = null;
    this.dismiss();
    this.active = null;
    this.stats.failed++;
    this.log(why === 'бригада управилась без вас' ? J.log.alone : J.log.broke, { why });
    const p = this.ctx.player;
    if (p && weight) this.gangs.player.gain(p, weight);
  }

  /** Бросить дело самому. */
  drop(): void {
    const a = this.active;
    if (a?.phase === 'back' && a.loot > 0) return this.late(a);
    this.fail('вы его бросили');
  }

  /** Добычу не донёс — вся в долг. */
  private late(a: GangJob): void {
    this.dismiss();
    this.active = null;
    this.stats.failed++;
    const P = this.gangs.player;
    if (a.loot > 0 && !P.isBoss) {
      P.owe(a.loot);
      this.log(J.log.late, { n: a.loot });
      P.gain(this.ctx.player!, J.split.lateWeight);
    }
  }

  reset(): void {
    this.dismiss();
    if (this.active?.op) this.active.op.guest = null;
    this.active = null;
  }

  /** Захват рядом с людьми игрока: чужие бойцы у точки — враги и им. */
  private hostiles(): void {
    const H = this.ctx.hands;
    const p = this.ctx.player;
    if (!p || p.gang < 0 || !H?.hands.length || !this.gangs.land.sieges.length) return;
    for (const c of this.ctx.entities.near(p.x, p.y, 340, around)) if (c.gang >= 0 && c.gang !== p.gang && c.fit && this.gangs.land.clash(p, c)) H.foe(c, true, false);
  }

  // ——— У прилавка (E) ———

  private shopNear(p: Character): LandPoint | null {
    const a = this.active;
    const t = this.target;
    return a?.lead && a.kind === 'racket' && t && dist(p, t.at) < J.reach ? t : null;
  }

  peek(p: Character): UseHint | null {
    const t = this.shopNear(p);
    if (!t) return null;
    return { text: this.active!.pressed ? USE_TEXT.gangPress : USE_TEXT.gangDemand, x: t.shop!.look.x, y: t.shop!.look.y };
  }

  /** Потребовать дань; строка — что вышло (null — не наше дело). */
  use(p: Character): string | null {
    const t = this.shopNear(p);
    if (!t) return null;
    const a = this.active!;
    const S = J.shop;
    const { ctx, gangs } = this;
    const { land } = gangs;
    const shop = t.shop!;
    const v = shop.vendor?.alive && shop.vendor.fit && dist(shop.vendor, p) < 160 ? shop.vendor : null;
    this.say(p, a.pressed ? J.lines.press : J.lines.demand, 2);
    if (v && !a.pressed && !this.rng.chance(S.pay + land.fearOf(t) * S.fear + (gunOut(p) ? S.gun : 0))) {
      a.pressed = true;
      v.say(this.rng.pick(J.lines.refuse), ctx.law.now + 0.7, 2.6);
      return fmt(J.log.refuse, { shop: shop.name });
    }
    const sum = land.tribute(t, this.rng.int(S.take[0], S.take[1]) * (a.pressed ? S.press : 1));
    let paid = v ? ctx.ledger.pay(v, p, sum, 'racket') : 0;
    if (paid < sum) paid += ctx.ledger.pay(shop.till, p, sum - paid, 'racket');
    v?.say(this.rng.pick(J.lines.pay), ctx.law.now + 0.7, 2.4);
    if (a.pressed) {
      land.scare(t, L.fear.press);
      if (v && this.rng.chance(S.cry)) ctx.crime.cry(v, p);
    }
    a.loot += paid;
    a.weight += J.weight.racket;
    gangs.player.gang!.stats.racket++;
    this.next(a);
    return fmt(paid > 0 ? J.log.paid : J.log.empty, { shop: shop.name, n: paid });
  }

  // ——— Делёж ———

  /** Пора делить: дело сделано, игрок у общака. */
  get due(): boolean {
    return this.active?.phase === 'back';
  }

  /** Честная доля и сколько ещё можно утаить. */
  shares(): { loot: number; cut: number; hide: number; wage: number } {
    const a = this.active;
    const loot = a?.loot ?? 0;
    const cut = Math.round(loot * J.cut[this.rank]);
    return { loot, cut, hide: Math.round(loot * J.split.hide), wage: a && a.kind !== 'racket' ? Math.min(J.wage[a.kind], Math.floor(a.gang.bank)) : 0 };
  }

  settle(p: Character, hide: boolean): string {
    const a = this.active!;
    const P = this.gangs.player;
    const S = J.split;
    const s = this.shares();
    const purse = this.gangs.purse(a.gang);
    const keep = s.cut + (hide ? s.hide : 0);
    const n = this.ctx.ledger.pay(p, purse, Math.min(Math.floor(p.money), s.loot - keep), 'gangDues');
    // Добычу потратил по дороге — недостача в долг.
    const short = s.loot - keep - n;
    const wage = hide ? 0 : this.ctx.ledger.pay(purse, p, s.wage, 'gangWage');
    this.dismiss();
    this.active = null;
    this.stats.done++;
    const boss = P.boss;
    let w = Math.round(a.weight);
    if (short > 0 && !P.isBoss) P.owe(short);
    if (!hide) {
      w += Math.round(s.loot * S.honest);
      P.gain(p, w);
      this.say(boss, J.lines.honest);
      return s.loot > 0 ? fmt(J.log.honest, { n, cut: s.cut + wage, w }) : fmt(J.log.wage, { n: wage, w });
    }
    this.stats.hidden++;
    if (P.isBoss) {
      P.gain(p, J.draw.weight);
      return fmt(J.log.honest, { n, cut: keep, w: J.draw.weight });
    }
    const risk = S.risk + S.witness * a.eyes + (this.now - this.hidAt < S.memory ? S.again : 0) - S.rank * this.rank;
    this.hidAt = this.now;
    if (!this.rng.chance(risk)) {
      P.gain(p, w + S.clean);
      this.say(boss, J.lines.clean);
      return fmt(J.log.clean, { n: s.hide });
    }
    this.stats.caught++;
    P.gain(p, S.caught);
    P.owe(s.hide * S.back);
    this.say(boss, J.lines.caught, 3);
    return fmt(J.log.caught, { w: S.caught, n: P.debt });
  }

  // ——— Свои люди и курс ———

  get guards(): Character[] {
    return this.ctx.hands?.hands.filter((h) => h.own).map((h) => h.c) ?? [];
  }

  /** Позвать бойца к себе; строка — почему нет. */
  call(p: Character, c: Character): string | null {
    const g = this.gangs.player.gang;
    if (!g || J.own[this.rank] <= this.guards.length) return J.err.rank;
    if (!this.gangs.free(g).includes(c)) return J.err.nobody;
    const h = this.ctx.hands.enlist(p, c, this.ctx.combat.maxRange(c) > 0 ? 'gun' : 'fists', 0, 0, false);
    if (!h) return J.err.nobody;
    h.own = true;
    this.say(c, J.lines.go);
    this.log(J.log.bodyguard, { name: c.name });
    return null;
  }

  letGo(c: Character): void {
    const h = this.ctx.hands.of(c);
    if (h?.own) this.ctx.hands.release(h);
  }

  courseOf(g: Gang): GangCourse {
    return this.gangs.player.bossOf(g) ? this.gangs.player.course : 'even';
  }

  paceOf(g: Gang): number {
    return J.course[this.courseOf(g)].pace;
  }

  // ——— Подсказки ———

  markOf(): (Vec2 & { label: string }) | null {
    const a = this.active;
    const { land, player } = this.gangs;
    const g = player.gang;
    if (!a) {
      const s = g ? land.sieges.find((q) => q.point.owner === g.id) : null;
      return s ? { ...s.point.at, label: 'на нас напали' } : null;
    }
    if (a.phase === 'back') return { ...a.gang.hq, label: 'общак' };
    if (a.op) {
      const c = a.op.team.find((o) => o.alive && o.fit);
      return c ? { x: c.x, y: c.y, label: 'бригада' } : null;
    }
    if (a.kind === 'convoy') {
      const loose = this.ctx.arsenal.looseOutside[0];
      return loose ? { x: loose.x, y: loose.y, label: 'ящик' } : a.convoy ? { x: a.convoy.lead.x, y: a.convoy.lead.y, label: 'конвой' } : null;
    }
    const t = this.target;
    return t ? { ...land.spot(t), label: t.name } : null;
  }

  /** Строка HUD: дело и захват. */
  hint(): string {
    const a = this.active;
    const g = this.gangs.player.gang;
    if (!g) return '';
    const out: string[] = [];
    const s = this.gangs.land.sieges.find((q) => q.by === g || q.point.owner === g.id);
    if (a) {
      const t = this.target;
      const what = a.phase === 'back' ? (a.loot > 0 ? `несите ${a.loot} ток. в общак` : 'вернитесь к общаку')
        : a.op ? 'держитесь с бригадой'
        : a.kind === 'convoy' ? 'догоните колонну, отбейте ящик (E)'
        : a.kind === 'patrol' && a.phase === 'stay' ? `стойте на виду, ещё ${Math.ceil(a.left)} с`
        : `${t?.name ?? ''}${a.stops.length > 1 ? ` (${a.step + 1} из ${a.stops.length})` : ''}`;
      out.push(`${J.names[a.kind]}: ${what} · ${clock(Math.max(0, a.ends - this.now))}`);
    }
    if (s) {
      const mine = s.by === g;
      const why = s.held === 'foe' ? (mine ? 'мешают хозяева' : 'держимся') : s.held === 'cops' ? 'рядом стража' : s.held === 'empty' ? 'на точке никого' : `ещё ${Math.ceil(s.left)} с`;
      out.push(`${mine ? 'Берём' : `Напали «${s.by.def.name}»`}: ${s.point.name} — ${why}`);
    }
    return out.join('\n');
  }
}
