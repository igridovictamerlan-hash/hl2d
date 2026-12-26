/** Описание — docs/entry.md («Караул за делом»). */
import type { AiContext } from '../ai/AiContext';
import { CpBrain } from '../ai/brains/CpBrain';
import type { Character, SceneAct } from '../entities/Character';
import type { Vec2 } from '../core/math';
import type { Rng } from '../core/rng';
import { ENTRY, type EntryPostId } from '../config/entry';
import { ENTRY_CREW as C, ENTRY_DEEDS, ENTRY_TRAFFIC, type CrewDeed } from '../config/entryWork';
import type { EntryStand } from './EntryPost';

export const SIDE_ANGLE = { E: 0, S: Math.PI / 2, W: Math.PI, N: -Math.PI / 2 } as const;

/** Что делать караульному сейчас: дойти до at, встать лицом face, заняться делом. exact — ровно на точку (стул, окно). */
export interface CrewOrder {
  at: Vec2;
  face: number;
  sweep: number;
  act: SceneAct;
  low: boolean;
  sit: '' | 'sit' | 'cards' | 'eat';
  smoke: boolean;
  run: boolean;
  until: number;
  /** Задание распорядителя (автобус, грузовик, смена, задержанный) — своими делами не перебивать. */
  task: string;
}

interface Relief { old: Character; fresh: Character; post: EntryStand; back: EntryStand; stage: 'go' | 'meet' | 'swap'; at: number; since: number }

/**
 * Распорядитель караула: у каждого поста свой набор дел (ENTRY_DEEDS), и человек живёт ими — обходит очередь, пишет, курит, играет в
 * карты, оглядывает тоннель. Поверх — общие события: приехал автобус, досмотр грузовика, смена караула с вышки и из гнёзд.
 * Двигает людей мозг (CpBrain, состояние guard → ai/entryLife).
 */
export class EntryCrew {
  private readonly orders = new Map<Character, CrewOrder>();
  private readonly posts = new Map<Character, EntryStand>();
  private readonly chatAt = new Map<Character, number>();
  /** Тот, кто на досмотре грузовика, и сколько точек обошёл. */
  private round: { men: Character[]; k: number[]; done: boolean } | null = null;
  private relief: Relief | null = null;
  private nextRelief: number = C.relief.first;
  private reliefK = 0;
  private scanAt = 0;
  list: Character[] = [];
  readonly stats = { deeds: 0, reliefs: 0, chats: 0, rounds: 0 };
  /** Есть ли на стоянке грузовик, который ещё не досмотрен; досмотр окончен — задаёт EntryPost. */
  truckWaits: () => boolean = () => false;
  onTruck: (by: Character) => void = () => {};

  constructor(private readonly ctx: AiContext, private readonly rng: Rng, private readonly at: (x: number, y: number) => Vec2) {}

  /** Место караульного (пост переходит при смене). */
  postOf(c: Character): EntryStand | undefined {
    return this.posts.get(c);
  }

  assign(c: Character, s: EntryStand): void {
    this.posts.set(c, s);
    if (c.role) {
      c.role.entry = s.id;
      c.role.post = { x: s.x, y: s.y };
      c.role.facing = s.facing;
    }
    this.orders.delete(c);
  }

  byPost(id: EntryPostId): Character[] {
    return this.list.filter((c) => c.role?.entry === id);
  }

  /** На ногах и при своём деле (не дерётся, не ведёт, не по тревоге). */
  free(c: Character): boolean {
    const b = c.brain;
    return c.fit && !c.isPlayer && b instanceof CpBrain && !b.rally && !b.raidPost && !b.target && b.fsm.current === 'guard';
  }

  private spot(p: readonly [number, number]): Vec2 {
    const q = this.at(p[0], p[1]);
    const { nav } = this.ctx;
    const a = nav.nearestWalkable(q.x, q.y, 3);
    return a >= 0 ? { x: nav.worldX(a), y: nav.worldY(a) } : q;
  }

  /** Поставить задачу: распорядитель занят им до until (или пока не снимут). */
  task(c: Character, task: string, o: Partial<CrewOrder> & { at: Vec2 }): void {
    const cur = this.orders.get(c);
    if (cur && cur.task === task && Math.hypot(cur.at.x - o.at.x, cur.at.y - o.at.y) < 2) {
      Object.assign(cur, o);
      return;
    }
    this.orders.set(c, { face: 0, sweep: 0, act: '', low: false, sit: '', smoke: false, run: false, until: Infinity, ...o, task });
  }

  release(c: Character, task?: string): void {
    const o = this.orders.get(c);
    if (o && (!task || o.task === task)) this.orders.delete(c);
  }

  taskOf(c: Character): string {
    return this.orders.get(c)?.task ?? '';
  }

  private deedFits(d: CrewDeed, c: Character): boolean {
    if (d.night && !this.ctx.routine.night) return false;
    if (!d.at) return true;
    // Место занято другим — выбирает другое дело.
    const q = this.spot(d.at);
    return !this.list.some((o) => o !== c && (Math.hypot(o.x - q.x, o.y - q.y) < 20 || (this.orders.get(o) && Math.hypot(this.orders.get(o)!.at.x - q.x, this.orders.get(o)!.at.y - q.y) < 20)));
  }

  /** Чем заняться сейчас (спрашивает мозг каждый тик). */
  order(c: Character): CrewOrder | null {
    const now = this.ctx.law.now;
    const cur = this.orders.get(c);
    if (cur && now < cur.until) return cur;
    const post = this.posts.get(c);
    // Патрули и обход офицера ведёт EntryPost.
    if (cur) this.orders.delete(c);
    if (!post || EntryCrew.walks(post.id)) return null;
    const all = (ENTRY_DEEDS[post.id] ?? []).filter((d) => this.deedFits(d, c));
    let left = this.rng.next() * all.reduce((a, d) => a + d.w, 0);
    const d = all.find((q) => (left -= q.w) <= 0) ?? all[0] ?? { w: 1, stay: [8, 14] as const, sweep: 0.6 };
    const at = d.at ? this.spot(d.at) : { x: post.x, y: post.y };
    const walk = Math.hypot(at.x - c.x, at.y - c.y) / C.walk;
    const o: CrewOrder = {
      at, face: d.face ? SIDE_ANGLE[d.face] : post.facing, sweep: d.sweep ?? 0, act: d.act ?? '', low: !!d.low, sit: d.sit ?? '', smoke: !!d.smoke, run: false,
      until: now + walk + this.rng.range(d.stay[0], d.stay[1]), task: '',
    };
    this.orders.set(c, o);
    this.stats.deeds++;
    if (d.say && this.rng.chance(d.talk ?? 0.5) && this.ctx.war.code !== 'red') c.say(this.rng.pick(d.say as string[]), now + Math.min(3, walk), 2.6);
    return o;
  }

  /** Приехал автобус: патруль — к дверям, сержант — к очереди. */
  meetBus(): void {
    const now = this.ctx.law.now;
    const men = this.byPost('patrolOut').filter((c) => this.free(c));
    men.forEach((c, i) => {
      const p = C.meetBus[i % C.meetBus.length];
      this.task(c, 'bus', { at: this.spot(p), face: Math.PI, sweep: 0.5, act: i ? 'halt' : 'point', until: now + 26 });
    });
    const s = this.byPost('queue').find((c) => this.free(c));
    s?.say(this.rng.pick(ENTRY_TRAFFIC.lines.arrive as readonly string[] as string[]), now, 2.6);
  }

  /** Досмотр грузовика: двое обходят его с двух сторон. */
  private truckRound(now: number): void {
    if (!this.truckWaits()) {
      if (this.round) for (const c of this.round.men) this.release(c, 'truck');
      this.round = null;
      return;
    }
    if (!this.round) {
      const men = this.byPost('truck').filter((c) => this.free(c));
      if (!men.length) return;
      this.round = { men, k: men.map(() => -1), done: false };
    }
    const R = this.round;
    if (R.done) return;
    const per = C.truckRound.length / 2;
    let left = 0;
    R.men.forEach((c, i) => {
      if (!this.free(c)) return;
      const o = this.orders.get(c);
      const busy = o?.task === 'truck' && now < o.until;
      if (!busy) R.k[i]++;
      if (R.k[i] >= per) return;
      left++;
      if (busy) return;
      const q = C.truckRound[i * per + R.k[i]];
      const at = this.spot(q.at);
      this.task(c, 'truck', { at, face: SIDE_ANGLE[q.face], act: q.act, low: q.low, until: now + Math.hypot(at.x - c.x, at.y - c.y) / C.walk + this.rng.range(C.truckStay[0], C.truckStay[1]) });
    });
    if (left) return;
    R.done = true;
    this.stats.rounds++;
    for (const c of R.men) this.release(c, 'truck');
    if (R.men[0]?.alive) this.onTruck(R.men[0]);
  }

  /** Смена караула: отдохнувший из караулки идёт на пост, у поста — «принял — сдал», прежний — греться. */
  private relieve(now: number): void {
    const K = C.relief;
    const R = this.relief;
    if (!R) {
      if (now < this.nextRelief || this.ctx.war.code === 'red') return;
      this.nextRelief = now + this.rng.range(K.each[0], K.each[1]);
      const id = K.posts[this.reliefK++ % K.posts.length];
      const olds = this.byPost(id).filter((c) => this.free(c) && !this.taskOf(c));
      if (!olds.length) return;
      const old = this.rng.pick(olds);
      const fresh = this.byPost('reserve').find((c) => this.free(c) && !this.taskOf(c) && c.rank === old.rank);
      const post = this.posts.get(old);
      const back = fresh ? this.posts.get(fresh) : null;
      if (!fresh || !post || !back) return;
      this.relief = { old, fresh, post, back, stage: 'go', at: 0, since: now };
      return;
    }
    if (!this.free(R.old) || !this.free(R.fresh) || now - R.since > K.giveUp) {
      this.release(R.old, 'relief');
      this.release(R.fresh, 'relief');
      this.relief = null;
      return;
    }
    // На вышке — одному место: сменщик ждёт у лестницы, часовой спускается к нему.
    const tower = R.post.id === 'tower';
    const foot = tower ? this.spot([R.post.at[0] - 2 + K.foot[0], R.post.at[1] - 2 + K.foot[1]]) : { x: R.post.x, y: R.post.y };
    const face = (a: Vec2, b: Vec2): number => Math.atan2(b.y - a.y, b.x - a.x);
    if (R.stage === 'go') {
      const at = tower ? foot : this.beside(R.post);
      this.task(R.fresh, 'relief', { at, face: face(at, R.old) });
      if (Math.hypot(R.fresh.x - at.x, R.fresh.y - at.y) > K.meet) return;
      R.stage = 'meet';
      if (tower) this.task(R.old, 'relief', { at: this.spot([R.post.at[0] - 2 + K.foot[0] + 2.4, R.post.at[1] - 2 + K.foot[1]]), face: Math.PI });
      return;
    }
    if (R.stage === 'meet') {
      if (Math.hypot(R.fresh.x - R.old.x, R.fresh.y - R.old.y) > K.meet + 26) return;
      R.stage = 'swap';
      R.at = now + K.wait;
      R.old.saluteUntil = R.fresh.saluteUntil = now + 1.4;
      R.old.say(this.rng.pick(C.lines.relieved as readonly string[] as string[]), now, 2);
      R.fresh.say(this.rng.pick(C.lines.relieve as readonly string[] as string[]), now + 1, 2);
      this.task(R.old, 'relief', { at: { x: R.old.x, y: R.old.y }, face: face(R.old, R.fresh) });
      this.task(R.fresh, 'relief', { at: { x: R.fresh.x, y: R.fresh.y }, face: face(R.fresh, R.old) });
      return;
    }
    if (now < R.at) return;
    this.assign(R.fresh, R.post);
    this.assign(R.old, R.back);
    for (const [c, s] of [[R.fresh, R.post], [R.old, R.back]] as const) if (c.brain instanceof CpBrain) c.brain.walkPost({ x: s.x, y: s.y }, s.facing);
    this.ctx.staffing?.swap(R.old, R.fresh);
    this.relief = null;
    this.stats.reliefs++;
  }

  private beside(s: EntryStand): Vec2 {
    const { nav } = this.ctx;
    for (const [dx, dy] of [[2, 0], [-2, 0], [0, -2], [0, 2], [2, 2], [-2, -2]]) {
      const q = this.at(s.at[0] + dx, s.at[1] + dy);
      const a = nav.nearestWalkable(q.x, q.y, 0);
      if (a >= 0) return { x: nav.worldX(a), y: nav.worldY(a) };
    }
    return { x: s.x, y: s.y };
  }

  /** Соседи по посту перебрасываются словом (тему ведёт Talk). */
  private chats(now: number): void {
    for (const c of this.list) {
      if (now < (this.chatAt.get(c) ?? 0)) continue;
      const wait = this.rng.range(C.every[0], C.every[1]);
      this.chatAt.set(c, now + wait);
      if (!this.free(c) || c.moveSpeed > 8 || this.taskOf(c) || this.ctx.talk.busy(c)) continue;
      const o = this.list.find((q) => q !== c && this.free(q) && q.moveSpeed < 8 && !this.taskOf(q) && !this.ctx.talk.busy(q) && Math.hypot(q.x - c.x, q.y - c.y) < C.chat);
      if (!o || !this.ctx.talk.converse(c, o, 'post')) continue;
      this.chatAt.set(o, now + wait);
      this.stats.chats++;
    }
  }

  update(posts: readonly EntryStand[]): void {
    const now = this.ctx.law.now;
    if (now >= this.scanAt) {
      this.scanAt = now + 1;
      this.list = this.ctx.entities.list.filter((c) => c.role?.entry && c.alive && !c.isPlayer);
      // Погиб, переведён (Staffing) — место свободно.
      for (const [c, s] of [...this.posts]) {
        if (c.alive && c.role?.entry === s.id) continue;
        this.posts.delete(c);
        this.orders.delete(c);
      }
      // Новый человек на посту (пополнение) — на свободное место своего поста.
      const used = new Set(this.posts.values());
      for (const c of this.list) {
        if (this.posts.has(c)) continue;
        const id = c.role!.entry!;
        let best: EntryStand | null = null;
        for (const s of posts) if (s.id === id && !used.has(s) && (!best || Math.hypot(s.x - c.x, s.y - c.y) < Math.hypot(best.x - c.x, best.y - c.y))) best = s;
        if (!best) continue;
        used.add(best);
        this.posts.set(c, best);
      }
    }
    this.truckRound(now);
    this.relieve(now);
    if (this.ctx.war.code !== 'red') this.chats(now);
  }

  /** Ходит ли пост обходом (его остановки ведёт EntryPost). */
  static walks(id: EntryPostId): boolean {
    return ENTRY.walks.some((w) => w.id === id);
  }
}
