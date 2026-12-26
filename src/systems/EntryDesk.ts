/** Описание — docs/entry.md («Смена у окна»). */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { Vec2 } from '../core/math';
import { ENTRY_PAPERS as P, ENTRY_SHIFT as S, type EntryVerdict, type FlawId } from '../config/entryWork';
import { FACTIONS } from '../config/factions';
import type { EntryCrew } from './EntryCrew';
import type { EntryGuests, Guest } from './EntryGuests';
import { checksOf, compareFields, judgeEntry, type FieldId } from './entryPapers';

/** Смена игрока за окном инспектора: люди подходят по одному, решает он; за верное платят, за ошибки — замечания и вычет. */
export class EntryDesk {
  active = false;
  /** За эту смену. */
  n = 0;
  bad = 0;
  earned = 0;
  /** Последнее замечание начальника (или «верно») и до какого времени висит. */
  note = '';
  noteOk = false;
  noteUntil = -1;
  /** Найденный огрех и два поля, где его видно: держится, пока человек у окна. */
  found: FlawId | null = null;
  link: [FieldId, FieldId] | null = null;
  /** Последняя сверка сошлась — что именно. */
  fine = '';
  /** Что уже сверено: сошлось или нет. */
  readonly marks = new Map<FieldId, boolean>();
  /** Меняется — экран перерисовать. */
  rev = 0;
  private shifts = 0;
  private bannedDay = -1;
  private who: Character | null = null;
  /** Чьи бумаги на столе. */
  private facing: Guest | null = null;

  constructor(private readonly ctx: AiContext, private readonly guests: EntryGuests, private readonly crew: EntryCrew, private readonly rng: Rng, private readonly at: (x: number, y: number) => Vec2) {}

  /** Место за окном. */
  get seat(): Vec2 {
    return this.at(34, 15);
  }

  mayWork(p: Character): boolean {
    return p.faction === 'cp' && !p.cadet;
  }

  /** Почему сейчас не сесть (null — можно). */
  refusal(): string | null {
    if (this.bannedDay === this.guests.day) return S.text.banned;
    return this.guests.open && !this.guests.reserved ? null : S.text.closed;
  }

  /** Кто у окна и уже подошёл. */
  get guest(): Guest | null {
    const g = this.guests.at;
    return g && g.here >= 0 && g.stage === 'window' ? g : null;
  }

  start(p: Character): string | null {
    const why = this.refusal();
    if (why) return why;
    this.active = true;
    this.who = p;
    this.n = this.bad = this.earned = 0;
    this.note = '';
    this.guests.playerDesk = true;
    this.guests.flawed = Math.min(P.flawMax, P.flaw + this.shifts * 0.03);
    this.facing = this.guests.at;
    this.reset();
    const q = this.seat;
    p.x = p.prevX = q.x;
    p.y = p.prevY = q.y;
    p.facing = Math.PI / 2;
    this.yield();
    // Инспектор уже взял бумаги — передаёт их вам.
    const g = this.guests.at;
    if (g && g.stage === 'window') [g.step, g.until] = [0, 0];
    return null;
  }

  /** Сдать смену; dismissed — сняли. */
  stop(dismissed = false): void {
    if (!this.active) return;
    this.active = false;
    this.guests.playerDesk = false;
    this.guests.flawed = P.flaw;
    for (const c of this.crew.byPost('window')) this.crew.release(c, 'yield');
    if (this.n) this.shifts++;
    if (dismissed) this.bannedDay = this.guests.day;
    this.say(dismissed ? S.log.dismissed : S.log.end.replace('{n}', String(this.n)).replace('{bad}', String(this.bad)).replace('{sum}', String(this.earned)));
    this.who = null;
  }

  private say(text: string): void {
    this.ctx.bus.emit('log', { text, kind: 'world' });
  }

  private tell(text: string, ok: boolean, time: number): void {
    [this.note, this.noteOk, this.noteUntil] = [text, ok, this.ctx.law.now + time];
  }

  private reset(): void {
    this.found = this.link = null;
    this.fine = '';
    this.marks.clear();
    this.rev++;
  }

  /** Штатный инспектор уступает место и смотрит из-за плеча. */
  private yield(): void {
    for (const c of this.crew.byPost('window')) if (this.crew.free(c) || this.crew.taskOf(c)) this.crew.task(c, 'yield', { at: this.at(32, 14), face: 0.6, sweep: 0.3, act: 'note', until: Infinity });
  }

  /** С чем сверится поле f (подсветить пару); пусто — сверять нечего. */
  pairs(f: FieldId): [FieldId, FieldId][] {
    const g = this.guest;
    return g ? checksOf(g.papers, this.guests.order, f) : [];
  }

  /** Щёлкнули поле — сверить его со своей парой (имя с именем, вес с весами). Что сверено, помечено, пока человек у окна. */
  pick(f: FieldId): void {
    const g = this.guest;
    const pairs = this.pairs(f);
    if (!g || !pairs.length) return;
    const again = this.marks.has(f);
    const hit = pairs.find(([a, b]) => compareFields(g.papers, this.guests.order, a, b));
    const [a, b] = hit ?? pairs[0];
    for (const k of [a, b]) if (!k.startsWith('rule.') && this.marks.get(k) !== false) this.marks.set(k, !hit);
    this.fine = '';
    if (hit) {
      this.found = compareFields(g.papers, this.guests.order, a, b);
      this.link = [a, b];
    } else this.fine = P.ok[a] ?? P.ok[b] ?? '';
    this.note = '';
    this.rev++;
    // Несовпадение — приезжий объясняется; сходится — изредка удивляется.
    if (hit ? !again : this.rng.chance(0.25)) g.c.say(this.rng.pick((hit ? P.excuse[this.found!] : P.fine) as readonly string[] as string[]), this.ctx.law.now, 4);
  }

  /** Какие решения верны при том, что уже найдено (огрех или вещь в чемодане); ничего не найдено — null. */
  get allowed(): readonly EntryVerdict[] | null {
    if (this.guest?.searched && this.guest.papers.stash) return ['detain', 'refuse'];
    return this.found ? P.right[this.found] : null;
  }

  /** Отправить на досмотр вещей (один раз). */
  search(): boolean {
    const g = this.guest;
    if (!g || g.searched || !this.who) return false;
    // Сверенное помним: человек вернётся к окну с теми же бумагами.
    this.fine = '';
    this.rev++;
    this.guests.search(g, this.who);
    return true;
  }

  decide(v: EntryVerdict): void {
    const g = this.guest;
    const p = this.who;
    if (!g || !p) return;
    const { ctx } = this;
    const searched = g.searched && !!g.papers.stash;
    const j = judgeEntry(g.papers, v);
    this.n++;
    this.guests.decide(g, v, p);
    // Нашли в чемодане лишнее — задержать верно, пропустить — нет.
    const right = searched ? v !== 'pass' : j.right;
    if (right) {
      const sum = S.pay + (v === 'detain' ? S.caught : 0) + (searched ? S.find : 0);
      const got = ctx.ledger.pay(ctx.ledger.treasury, p, sum, 'entryPay');
      this.earned += got;
      ctx.staffing?.merit(p, S.merit.right);
      this.tell(S.log.right.replace('{sum}', String(got)), true, 3);
    } else {
      this.bad++;
      ctx.staffing?.merit(p, S.merit.wrong);
      const fined = this.bad > S.free ? ctx.ledger.pay(p, ctx.ledger.treasury, Math.min(S.fine, p.money), 'entryFine') : 0;
      this.earned -= fined;
      this.tell((fined ? S.log.fined : S.log.note).replace('{why}', j.why).replace('{sum}', String(fined)), false, 9);
      this.say(this.note);
      const boss = this.crew.byPost('chief').find((c) => this.crew.free(c));
      boss?.say(this.rng.pick(S.scold as readonly string[] as string[]), ctx.law.now + 1, 3);
    }
    this.reset();
    if (this.bad >= S.dismiss) this.stop(true);
  }

  update(p: Character): void {
    if (!this.active) return;
    const q = this.seat;
    if (!p.alive || p.downed || !FACTIONS[p.faction].authority || p !== this.who || !this.guests.open || Math.hypot(p.x - q.x, p.y - q.y) > S.reach) return this.stop();
    // Подошёл другой — прежние пометки не его.
    const at = this.guests.at;
    if (at && at !== this.facing) {
      this.facing = at;
      this.reset();
    }
    if (this.noteUntil > 0 && this.ctx.law.now > this.noteUntil) {
      this.noteUntil = -1;
      this.note = '';
      this.rev++;
    }
    this.yield();
  }
}
