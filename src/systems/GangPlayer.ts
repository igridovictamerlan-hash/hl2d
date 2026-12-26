/** Описание — docs/city-life.md «Игрок в банде». */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import type { Gang, GangSystem } from './Gangs';
import { GANGS } from '../config/gangs';
import { GANG_ENTRY as E } from '../config/gangEntry';
import { ECONOMY } from '../config/economy';
import { ITEMS, WEAPONS, type ItemId, type WeaponId } from '../config/items';
import { lineOfSight } from '../world/visibility';
import { GANG_JOBS, GANG_RANKS as R, type GangCourse } from '../config/gangWar';
import { GangDesk } from './GangDesk';
import { RANK, rankFor } from './GangRanks';

/** Ступени входа: новенький → взнос или свёрток барыге → отчитаться → свой. */
export type GangStage = 'new' | 'dues' | 'parcel' | 'report' | 'own';

/** В сохранение (SaveData.gang): банда, ступень, взнос (внесено и сколько надо), вклад, не взят ли ещё первый ствол. */
export interface GangPlayerSave {
  gang: number;
  stage: GangStage;
  paid: number;
  due: number;
  credit: number;
  gift: boolean;
  /** Вес (ранг), долг банде, авторитет ли, курс банды; чьи районы и лавки (GangLand.save). Нет в сохранениях до 2026-12-24. */
  weight?: number;
  debt?: number;
  top?: boolean;
  course?: GangCourse;
  land?: number[];
}

export interface GangRow {
  name: string;
  desc: string;
  acts: { act: string; label: string; off?: boolean }[];
  /** Цвет хозяина района. */
  color?: string;
}

/** Что показать в панели (ui/GangPanel): строка денег, слова, ответы (клавиши 1–3) и строки общака. */
export interface GangView {
  title: string;
  head: string;
  text: string;
  acts: { act: string; label: string; off?: boolean }[];
  rows: GangRow[];
  /** Вкладки окна (GangDesk) — принятому. */
  tabs?: { act: string; label: string; on: boolean }[];
}

const STAGES: readonly GangStage[] = ['new', 'dues', 'parcel', 'report', 'own'];
const fill = (s: string, v: Record<string, string | number>): string => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Игрок в банде: авторитет даёт новичку выбор — взнос в общак или свёрток барыге; принятый берёт из общака первый ствол
 * даром, следующие — за вклад (деньги, стволы, гранаты, ящики с конвоя). После смерти и загрузки — та же банда и та же ступень.
 */
export class GangPlayer {
  private state: GangPlayerSave | null = null;
  private hailAt = 0;
  /** Убил своего авторитета: место ему не отдадут. */
  traitor = false;
  readonly desk: GangDesk;

  constructor(private readonly ctx: AiContext, private readonly gangs: GangSystem) {
    this.desk = new GangDesk(ctx, gangs);
  }

  // ——— Вход, выход, сохранение ———

  /** Игрок стал бандитом. fresh — роль выбрана заново: банда, где людей меньше, и всё с начала; иначе — своя прежняя. */
  enter(p: Character, fresh: boolean): Gang | null {
    if (fresh) {
      this.state = null;
      this.traitor = false;
    }
    this.gangs.jobs.reset();
    const g = this.gangs.join(p, this.state?.gang ?? -1);
    if (!g) return null;
    if (!this.state || this.state.gang !== g.id) this.state = { gang: g.id, stage: 'new', paid: 0, due: E.dues, credit: 0, gift: false };
    this.hailAt = 0;
    p.gangRank = this.gangs.ranks.enabled && this.state.stage === 'own' ? this.rank : -1;
    // Был авторитетом — NPC на его месте снова боец.
    if (this.isBoss) this.gangs.ranks.demote(g);
    return g;
  }

  /** Игрок больше не бандит. */
  reset(): void {
    this.gangs.jobs.reset();
    this.state = null;
    if (this.ctx.player) this.ctx.player.gangRank = -1;
  }

  get save(): GangPlayerSave | null {
    if (!this.state) return null;
    const land = this.gangs.land.save;
    return { ...this.state, ...(land ? { land } : {}) };
  }

  // ——— Вес и ранг (GangRanks) ———

  get weight(): number {
    return this.state?.weight ?? 0;
  }

  get debt(): number {
    return this.state?.debt ?? 0;
  }

  /** Ранг игрока: авторитет — занял место, остальное — по весу. */
  get rank(): number {
    if (this.state?.stage !== 'own') return RANK.rookie;
    return this.state.top ? RANK.boss : rankFor(this.weight);
  }

  get isBoss(): boolean {
    return this.state?.stage === 'own' && !!this.state.top;
  }

  bossOf(g: Gang): boolean {
    return this.isBoss && this.state!.gang === g.id;
  }

  get course(): GangCourse {
    return this.state?.course ?? 'even';
  }

  set course(k: GangCourse) {
    if (this.state) this.state.course = k;
  }

  /** Вес меняется на n; перешагнул порог — новый ранг. */
  gain(p: Character, n: number): void {
    const s = this.state;
    if (!s || s.stage !== 'own' || !this.gangs.ranks.enabled) return;
    const was = this.rank;
    s.weight = Math.max(0, Math.round(this.weight + n));
    // Авторитет растерял весь вес — братва его снимает.
    if (s.top && s.weight < R.list[RANK.fighter].need) s.top = false;
    const r = this.rank;
    p.gangRank = r;
    if (r === was) return;
    const up = r > was;
    const { bus } = this.ctx;
    bus.emit('log', { text: fill(up ? R.log.up : R.log.down, { rank: R.list[r].short, perk: R.perks[r][0].toUpperCase() + R.perks[r].slice(1) }), kind: 'system' });
    if (up) bus.emit('announce', { text: fill(R.log.announce, { rank: R.list[r].short }) });
  }

  owe(n: number): void {
    if (this.state && n > 0) this.state.debt = this.debt + Math.round(n);
  }

  payDebt(p: Character): void {
    const g = this.gang;
    if (!g || !this.state) return;
    this.state.debt = this.debt - this.ctx.ledger.pay(p, this.gangs.purse(g), Math.min(this.debt, Math.floor(p.money)), 'gangDues');
  }

  /** Можно ли занять место авторитета: бригадир и место пустует — или веса хватит на сходку. */
  get canClaim(): boolean {
    const g = this.gang;
    if (!g || this.isBoss || this.rank < RANK.brigadier || this.debt > 0 || this.traitor || !this.gangs.ranks.enabled) return false;
    return this.gangs.ranks.vacant.has(g) || this.weight >= R.vote;
  }

  claim(p: Character): boolean {
    const g = this.gang;
    if (!g || !this.canClaim) return false;
    this.state!.top = true;
    this.gangs.ranks.demote(g);
    this.gangs.ranks.vacant.delete(g);
    p.gangRank = RANK.boss;
    const text = fill(R.log.boss, { gang: g.def.name });
    this.ctx.bus.emit('log', { text, kind: 'system' });
    this.ctx.bus.emit('announce', { text });
    return true;
  }

  /** Из сохранения (до выдачи роли): битое или чужой банды — с начала. */
  load(s: Partial<GangPlayerSave> | null | undefined): void {
    this.state = null;
    if (!s || !this.gangs.gangs[s.gang ?? -1] || !STAGES.includes(s.stage as GangStage)) return;
    const n = (v: unknown, d: number) => (Number.isFinite(v) ? Math.max(0, Math.floor(v as number)) : d);
    this.state = { gang: s.gang!, stage: s.stage!, paid: n(s.paid, 0), due: n(s.due, E.dues), credit: n(s.credit, 0), gift: s.gift === true };
    if (!this.gangs.ranks.enabled) return;
    // Старое сохранение веса не знало: считаем по вкладу.
    this.state.weight = n(s.weight, Math.round(this.state.credit * GANG_JOBS.weight.credit));
    this.state.debt = n(s.debt, 0);
    if (s.top === true) this.state.top = true;
    if (s.course && s.course in GANG_JOBS.course) this.state.course = s.course;
    this.gangs.land.load(s.land);
  }

  get stage(): GangStage | null {
    return this.state?.stage ?? null;
  }

  get gift(): boolean {
    return !!this.state?.gift;
  }

  get credit(): number {
    return this.state?.credit ?? 0;
  }

  /** Сколько ещё внести до приёма. */
  get owed(): number {
    return this.state ? Math.max(0, this.state.due - this.state.paid) : 0;
  }

  get gang(): Gang | null {
    return this.state ? this.gangs.gangs[this.state.gang] ?? null : null;
  }

  /** Свёрток взят, но его при игроке нет (отняли, выбросил, погиб). */
  lost(p: Character): boolean {
    return this.state?.stage === 'parcel' && !p.inventory.has(E.parcel.item);
  }

  /** Где появиться: улица своего района недалеко от общаги; null — такой нет. */
  spawn(): Vec2 | null {
    const g = this.gang;
    if (!g) return null;
    const { nav, war, rng } = this.ctx;
    const ok = g.anchors.map((a) => ({ x: nav.worldX(a), y: nav.worldY(a) })).filter((q) => {
      const d = dist(q, g.hq);
      return d > E.spawn.near && d < E.spawn.far && war.outdoors(q);
    });
    return ok.length ? rng.pick(ok) : null;
  }

  // ——— Авторитет ———

  /** Авторитет, с которым сейчас можно говорить; null — нет, спит, задержан или ранен. */
  get boss(): Character | null {
    const g = this.gang;
    const b = g ? this.gangs.boss(g) : null;
    return b && !b.isPlayer && b.alive && b.fit && !b.asleep && b.law.phase === 'none' && this.ctx.map.levelAt(b.x, b.y) === 'city' ? b : null;
  }

  /** Есть ли о чём говорить с этим человеком: авторитет — о входе в банду, принятому — о делах (GangDesk). */
  talksTo(o: Character): boolean {
    return !!this.state && (this.state.stage !== 'own' || this.gangs.land.enabled) && o === this.boss;
  }

  /** У кого или у чего открыто окно: жертва, авторитет, общак (null — закрыть). */
  anchor(boss: boolean): Vec2 | null {
    return this.gangs.street.begging ?? (boss ? this.boss : this.gang?.hq ?? null);
  }

  /** Куда идти за разговором: к авторитету, а нет его — к общаку. */
  get meet(): Vec2 | null {
    return this.boss ?? this.gang?.hq ?? null;
  }

  update(p: Character | null): void {
    // Новенький подошёл — авторитет окликает сам.
    if (!p || this.state?.stage !== 'new' || !p.alive || this.ctx.law.now < this.hailAt) return;
    const b = this.boss;
    if (!b || dist(b, p) > E.hail.see || !lineOfSight(this.ctx.map, b.x, b.y, p.x, p.y)) return;
    this.hailAt = this.ctx.law.now + E.hail.every;
    b.say(this.ctx.rng.pick(E.lines.hail), this.ctx.law.now, 2.6);
  }

  // ——— Барыга ———

  /** Свёрток при игроке, и барыга на месте. */
  canHandOver(p: Character): boolean {
    return this.state?.stage === 'parcel' && p.inventory.has(E.parcel.item) && !!this.ctx.fence?.open;
  }

  /** Отдать свёрток барыге: он платит в общак. */
  handOver(p: Character): string | null {
    const g = this.gang;
    const F = this.ctx.fence;
    if (!g || !this.state || !this.canHandOver(p)) return null;
    p.inventory.remove(E.parcel.item, 1);
    this.state.stage = 'report';
    const paid = this.ctx.ledger.pay(F, this.gangs.purse(g), E.parcel.pay, 'fenceBuy');
    F.trader?.say(this.ctx.rng.pick(E.lines.fence), this.ctx.law.now, 2.4);
    return fill(E.log.fence, { n: paid });
  }

  // ——— Вклад ———

  /** Засчитать вклад: сперва — во взнос, у принятого — на стволы. */
  private count(p: Character, n: number): void {
    const s = this.state;
    if (!s || n <= 0) return;
    if (s.stage === 'own') {
      s.credit += n;
      this.gain(p, n * GANG_JOBS.weight.credit);
      return;
    }
    s.paid += n;
    if (s.stage === 'new') s.stage = 'dues';
    if (s.paid >= s.due) {
      // Внёс больше, чем просили, — лишнее не пропадает.
      s.credit += s.paid - s.due;
      this.accept(p);
    }
  }

  private accept(p: Character): void {
    const g = this.gang;
    const s = this.state;
    if (!g || !s) return;
    s.stage = 'own';
    s.gift = true;
    if (this.gangs.ranks.enabled) p.gangRank = this.rank;
    // Дело сменил на взнос, а свёрток остался — он банды.
    if (p.inventory.has(E.parcel.item) && !this.ctx.errands?.active?.secret) p.inventory.remove(E.parcel.item, 1);
    this.boss?.say(this.ctx.rng.pick(E.lines.own), this.ctx.law.now, 2.8);
    this.ctx.bus.emit('announce', { text: fill(E.log.announce, { gang: g.def.name }) });
    this.ctx.bus.emit('log', { text: fill(E.log.own, { gang: g.def.name }), kind: 'system' });
  }

  /** Ящик с конвоя донесён до общака. */
  crate(p: Character): string {
    this.count(p, E.crate);
    this.gangs.jobs.crate();
    return fill(E.log.crate, { gang: this.gang?.def.name ?? '', n: E.crate });
  }

  /** Цена ствола в общаке — вкладом. */
  priceOf(id: ItemId): number {
    const B = ECONOMY.blackMarket;
    return Math.max(1, Math.round((B.stock.find((s) => s.id === id)?.price ?? (B.sell[id] ?? 20) * 2) * E.price));
  }

  /** Сколько вклада дают за сданное (0 — общаку не нужно). */
  valueOf(id: ItemId): number {
    if (!WEAPONS[id as WeaponId]?.ammo && !E.grenades.includes(id)) return 0;
    return Math.round((ECONOMY.blackMarket.sell[id] ?? 0) * E.value);
  }

  /** По чину ли ствол. Подарок новичку — любой доступный, а нет такого — самый простой из того, что есть. */
  private allowed(g: Gang, id: WeaponId): boolean {
    if (!this.gangs.ranks.enabled) return true;
    const need = (w: WeaponId): number => R.arms[w] ?? 0;
    if (need(id) <= this.rank) return true;
    if (!this.state?.gift) return false;
    const guns = this.guns(g);
    return !guns.some((q) => need(q.id) <= this.rank) && guns[guns.length - 1]?.id === id;
  }

  /** Стволы общака: лучшие — первыми. */
  private guns(g: Gang): { id: WeaponId; qty: number }[] {
    return GANGS.arms.map((id) => ({ id, qty: g.stash.count(id) })).filter((q) => q.qty > 0);
  }

  // ——— Панель ———

  /** Что показать: разговор с авторитетом (boss) или общак. */
  view(p: Character, boss: boolean): GangView | null {
    const g = this.gang;
    const s = this.state;
    if (!g || !s) return null;
    const desk = this.gangs.land.enabled ? this.desk : null;
    const A = E.act;
    const T = E.ask;
    const left = this.owed;
    const v: GangView = { title: boss ? E.title.boss : `${E.title.stash} «${g.def.name}»`, head: boss ? `${this.boss?.name ?? ''} · «${g.def.name}»` : `В общаке ${g.bank} ток. · у вас ${p.money}`, text: '', acts: [], rows: [] };
    const pay = { act: 'pay', label: fill(A.pay, { n: Math.min(left, p.money) }), off: p.money <= 0 };
    const job = { act: 'parcel', label: s.stage === 'new' ? A.parcel : A.parcelLate, off: !this.ctx.fence?.present };
    if (s.stage === 'new') {
      v.text = boss ? T.new : this.boss ? T.newStash : T.away;
      v.acts = [{ act: 'dues', label: fill(A.dues, { n: left }) }, job, { act: 'close', label: A.later }];
    } else if (s.stage === 'dues') {
      v.text = fill(boss ? T.dues : T.duesStash, { n: left });
      // Долг за потерянный товар делом уже не закрыть.
      v.acts = [pay, ...(s.due > E.dues ? [] : [job]), { act: 'close', label: A.later }];
    } else if (this.lost(p)) {
      const n = Math.max(0, E.lost - s.paid);
      v.text = fill(boss ? T.lost : T.lostStash, { n });
      v.acts = [{ act: 'lost', label: A.bye }];
    } else if (s.stage === 'parcel') {
      v.text = boss ? T.parcel : T.parcelStash;
      v.acts = [{ act: 'close', label: A.bye }];
    } else if (s.stage === 'report') {
      v.text = boss ? T.report : T.reportStash;
      v.acts = [{ act: 'join', label: A.join }];
    } else {
      desk?.view(p, v);
      if (!desk || (!desk.urgent() && desk.tab === 'stash')) this.stash(p, g, s, v);
      return v;
    }
    // Гоп-стоп новичка: решение о жертве важнее разговора.
    if (desk?.urgent() === 'beg') desk.view(p, v);
    return v;
  }

  /** Общак для своего: ствол (первый — даром, дальше — за вклад), взнос токенами, сданное добро. */
  private stash(p: Character, g: Gang, s: GangPlayerSave, v: GangView): void {
    const A = E.act;
    const guns = this.guns(g);
    v.head += ` · ваш вклад ${s.credit}`;
    // За должником — ни стволов, ни вклада: сперва долг (кнопка — от GangDesk).
    if (this.debt > 0) return;
    v.text = !guns.length ? E.ask.empty : s.gift ? E.ask.gift : E.ask.own;
    v.acts = E.give.map((n) => ({ act: `give:${n}`, label: fill(A.give, { n }), off: p.money < n }));
    for (const q of guns) {
      const n = this.priceOf(q.id);
      const have = p.inventory.has(q.id);
      const ok = this.allowed(g, q.id);
      v.rows.push({
        name: `${ITEMS[q.id].name}${q.qty > 1 ? ` ×${q.qty}` : ''}`,
        desc: have ? 'Такой у вас уже есть.' : ITEMS[q.id].desc,
        acts: [{ act: `take:${q.id}`, label: !ok ? fill(E.act.rank, { rank: R.list[R.arms[q.id] ?? 0].short }) : s.gift ? A.gift : fill(A.buy, { n }), off: have || !ok || (!s.gift && s.credit < n) }],
      });
    }
    const mine = new Map<ItemId, number>();
    for (const q of p.inventory.slots) mine.set(q.id, (mine.get(q.id) ?? 0) + q.qty);
    for (const [id, qty] of mine) {
      const n = this.valueOf(id);
      if (n) v.rows.push({ name: `Ваше: ${ITEMS[id].name}${qty > 1 ? ` ×${qty}` : ''}`, desc: 'Сдать в общак.', acts: [{ act: `put:${id}`, label: fill(A.put, { n }), off: p.weapon === id }] });
    }
  }

  /** Ответ в панели. close — закрыть её; err — почему не вышло; note — что вышло. */
  act(p: Character, a: string): { close?: boolean; err?: string; note?: string } {
    const { ctx } = this;
    const g = this.gang;
    const s = this.state;
    if (!g || !s) return { close: true };
    const [what, arg] = a.split(':');
    if (this.gangs.land.enabled && (s.stage === 'own' || what === 'victim')) {
      const r = this.desk.reply(p, a);
      if (r) return r;
    }
    const log = (text: string): void => ctx.bus.emit('log', { text, kind: 'system' });
    const say = (list: readonly string[]): void => this.boss?.say(ctx.rng.pick(list), ctx.law.now, 2.4);
    switch (what) {
      case 'dues':
        if (s.stage !== 'new') return { close: true };
        s.stage = 'dues';
        say(E.lines.dues);
        log(fill(E.log.dues, { n: this.owed }));
        return {};
      case 'parcel':
        if ((s.stage !== 'new' && s.stage !== 'dues') || s.due > E.dues || !ctx.fence?.present) return { close: true };
        if (!p.inventory.add(E.parcel.item, 1)) return { err: E.err.full };
        s.stage = 'parcel';
        say(E.lines.parcel);
        log(E.log.parcel);
        return { close: true };
      case 'lost':
        if (!this.lost(p)) return { close: true };
        s.stage = 'dues';
        s.due = E.lost;
        log(fill(E.log.lost, { n: this.owed }));
        return {};
      case 'join':
        if (s.stage !== 'report') return { close: true };
        // Начал со взноса, а закончил делом — внесённое засчитано вкладом.
        s.credit += s.paid;
        this.accept(p);
        return { close: true };
      case 'pay':
      case 'give': {
        const n = what === 'pay' ? Math.min(this.owed, p.money) : Number(arg);
        if (what === 'pay' ? s.stage !== 'dues' : s.stage !== 'own') return { close: true };
        if (!(n > 0) || p.money < n) return { err: E.err.money };
        this.count(p, ctx.ledger.pay(p, this.gangs.purse(g), n, 'gangDues'));
        return {};
      }
      case 'take':
        return this.take(p, g, s, arg as WeaponId);
      case 'put': {
        const id = arg as ItemId;
        const n = this.valueOf(id);
        if (s.stage !== 'own' || !n || !p.inventory.has(id)) return {};
        if (p.weapon === id) return { err: E.err.held };
        if (!g.stash.add(id, 1)) return { err: E.err.stash };
        p.inventory.remove(id, 1);
        this.count(p, n);
        return {};
      }
      default:
        return { close: true };
    }
  }

  private take(p: Character, g: Gang, s: GangPlayerSave, id: WeaponId): { err?: string; note?: string } {
    if (s.stage !== 'own' || !GANGS.arms.includes(id) || p.inventory.has(id)) return {};
    if (!g.stash.has(id)) return { err: E.err.gone };
    if (this.debt > 0) return { err: GANG_JOBS.err.debt };
    if (!this.allowed(g, id)) return { err: GANG_JOBS.err.rank };
    const n = this.priceOf(id);
    if (!s.gift && s.credit < n) return { err: fill(E.err.credit, { n }) };
    if (!p.inventory.add(id, 1)) return { err: E.err.full };
    g.stash.remove(id, 1);
    if (s.gift) s.gift = false;
    else s.credit -= n;
    this.ctx.economy.refillAmmo(p, 2);
    const note = fill(E.log.gun, { gang: g.def.name, gun: ITEMS[id].name });
    this.ctx.bus.emit('log', { text: note, kind: 'system' });
    return { note };
  }

  /** Строка HUD, пока не приняли ('' — нечего). */
  hint(p: Character): string {
    const s = this.state;
    if (s?.stage === 'own') return this.gangs.land.enabled ? this.gangs.jobs.hint() : '';
    if (!s) return '';
    if (s.stage === 'dues') return fill(E.hint.dues, { paid: s.paid, due: s.due });
    return this.lost(p) ? E.hint.lost : E.hint[s.stage];
  }
}
