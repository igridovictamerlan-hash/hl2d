/** Описание — docs/headquarters.md «Игрок — старший на участке». */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import type { Affair, Headquarters } from './Headquarters';
import type { OfficerReviews, Review } from './OfficerReview';
import { HQ } from '../config/headquarters';
import { CP_UNIT } from '../config/factions';
import { CpBrain } from '../ai/brains/CpBrain';
import { faceTowards } from '../ai/facing';
import { fmt } from './Radio';

/** Что показать игроку (ui/ReviewPanel.ts): где, что сейчас, что доложили, из чего выбрать. */
export interface ReviewView {
  key: string;
  where: string;
  no: number | null;
  status: string;
  notes: readonly string[];
  choices: readonly { n: 1 | 2 | 3; text: string; hint: string }[];
}

/** Решение, которое ещё не проверено временем. */
interface Ruling {
  a: Affair;
  sectors: Set<number>;
  at: number;
  /** Сколько эпизодов было в деле. */
  n: number;
}

/**
 * Игрок — офицер или инспектор: штаб поручает красный участок ему. Приехал — ему докладывают, решает сам (закрыть, искать, снять посты);
 * не едет, ушёл или молчит — участок отдают другому. Верно ли решил, покажет время: убийца объявился там же — выговор, тихо — заслуга.
 */
export class PlayerOfficer {
  readonly stats = { called: 0, arrived: 0, passed: 0, late: 0, clear: 0, stay: 0, gone: 0, right: 0, wrong: 0, caught: 0 };
  /** Раньше этого времени снова не поручают. */
  private restUntil = -Infinity;
  private away = 0;
  private readonly rulings: Ruling[] = [];

  constructor(private readonly ctx: AiContext, private readonly hq: Headquarters, private readonly rv: OfficerReviews) {}

  private get now(): number {
    return this.ctx.law.now;
  }

  /** Проверка, которую ведёт игрок (null — нет). */
  get review(): Review | null {
    const p = this.ctx.player;
    return (p && this.rv.list.find((r) => r.officer === p)) || null;
  }

  /** Годится ли игрок в старшие: офицер или инспектор, на ногах, сам не под подозрением. */
  fits(p: Character | null): p is Character {
    return !!p && p.isPlayer && p === this.ctx.player && p.fit && p.faction === 'cp' && !p.cadet && (p.rank === CP_UNIT.ofc || p.rank === CP_UNIT.insp) && p.law.phase === 'none' && this.ctx.war.inCity(p.x, p.y);
  }

  /** Поручить ли участок игроку. */
  candidate(at: Vec2): Character | null {
    const p = this.ctx.player;
    if (!this.fits(p) || this.now < this.restUntil || this.review) return null;
    return Math.hypot(p.x - at.x, p.y - at.y) < HQ.player.seek ? p : null;
  }

  private log(text: string): void {
    this.ctx.bus.emit('log', { text, kind: 'law', you: true });
  }

  /** Участок поручили игроку. */
  call(r: Review, p: Character): void {
    const P = HQ.player;
    r.due = this.now + Math.hypot(p.x - r.at.x, p.y - r.at.y) / P.pace + P.slack;
    r.notes = [];
    this.away = 0;
    this.stats.called++;
    const where = this.hq.where(r.at.x, r.at.y);
    this.ctx.bus.emit('announce', { text: P.lines.banner });
    this.log(fmt(P.lines.call, { where }));
  }

  /** Проверка кончилась не решением игрока (остыло само, дело закрыли, перенесли). */
  dropped(): void {
    this.log(HQ.player.lines.over);
  }

  /** Отдать участок другому. */
  private pass(r: Review, line: string): void {
    this.restUntil = this.now + HQ.player.rest;
    this.stats.passed++;
    this.log(line);
    this.rv.hand(r);
  }

  /** Раз в кадр: дорога, доклады, ожидание решения. */
  step(dt: number): void {
    const r = this.review;
    const p = this.ctx.player;
    if (!r || !this.fits(p)) return;
    const R = HQ.review;
    const P = HQ.player;
    const now = this.now;
    const d = Math.hypot(p.x - r.at.x, p.y - r.at.y);
    if (r.phase === 'call' || r.phase === 'go' || r.phase === 'wait') {
      const loud = this.rv.loud(r);
      r.phase = loud && d < R.stay ? 'wait' : 'go';
      if (!loud && d < P.arrive) {
        this.stats.arrived++;
        this.rv.stats.arrived++;
        this.rv.to(r, 'hear');
      } else if (now > r.due && d > R.stay) {
        this.stats.late++;
        this.pass(r, P.lines.late);
      }
      return;
    }
    this.away = d > P.leave ? this.away + dt : 0;
    if (this.away > P.away) return this.pass(r, P.lines.left);
    if (r.phase === 'hear') this.hear(r, p);
    else if (r.phase === 'think' && now - r.t > P.patience) this.pass(r, P.lines.silent);
    else if (r.phase === 'hold' && now >= r.again) {
      r.heard.clear();
      this.rv.to(r, 'hear');
    }
  }

  /** Доклады: подходят и докладывают по реплике; кто стоит у ленты или на посту — ждёт, пока подойдёт игрок. */
  private hear(r: Review, p: Character): void {
    const R = HQ.review;
    const P = HQ.player;
    const L = P.lines;
    const now = this.now;
    const c = r.teller;
    if (!c) {
      const q = r.heard.size < R.hear ? this.rv.teller(r, p) : null;
      if (!q) {
        if (r.heard.size === 0 && now - r.t < P.look) return;
        if (r.heard.size === 0 && !r.notes.length) this.note(r, L.alone);
        this.rv.to(r, 'think');
        return;
      }
      r.teller = q.c;
      r.visit = q.visit;
      r.tellAt = now;
      r.lines = null;
      if (!q.visit) (q.c.brain as CpBrain).assignReport(p, now + P.come + R.line * 4);
      return;
    }
    const cb = c.brain;
    const d = Math.hypot(c.x - p.x, c.y - p.y);
    const lost = !c.fit || !(cb instanceof CpBrain) || cb.gunner.target || cb.target || (!r.visit && cb.reportTo !== p) || (r.visit && d > R.call);
    if (lost || (!r.lines && now - r.tellAt > P.come)) {
      r.heard.add(c);
      this.rv.dismiss(r);
      return;
    }
    if (!r.lines) {
      if (d > R.talk + 8) return;
      // Козырнул — и докладывает.
      c.saluteUntil = now + P.salute;
      c.say(this.hq.rng.pick(L.report), now, P.salute + 0.6);
      r.lines = this.rv.facts(r, R.facts);
      if (!r.lines.length) r.lines = [this.hq.rng.pick(HQ.lines.nothing)];
      r.lineAt = now + P.salute + 0.6;
      this.rv.stats.heard++;
      return;
    }
    if (r.visit) faceTowards(c, p.x, p.y, 1 / 60);
    if (now < r.lineAt) return;
    const line = r.lines.shift();
    if (line) {
      c.say(line, now, R.line);
      this.note(r, `${c.name}: ${line}`);
      r.lineAt = now + R.line;
      return;
    }
    r.heard.add(c);
    this.rv.dismiss(r);
  }

  private note(r: Review, text: string): void {
    r.notes.push(text);
    if (r.notes.length > HQ.player.notes) r.notes.shift();
  }

  /** Убийцу убили или взяли, пока игрок держал район: он был прав. */
  over(r: Review, how: 'down' | 'taken'): void {
    this.note(r, HQ.lines.report[how][0]);
    if (!r.hiding) return;
    this.stats.caught++;
    this.reward(HQ.player.merit.caught, HQ.player.lines.caught);
  }

  private reward(pts: number, line: string): void {
    this.ctx.staffing?.merit(this.ctx.player, pts);
    this.log(fmt(line, { n: Math.abs(pts) }));
  }

  /** Клавиши 1, 2, 3 (или кнопка панели). */
  choose(n: 1 | 2 | 3): void {
    const r = this.review;
    const p = this.ctx.player;
    if (!r || !this.fits(p)) return;
    const L = HQ.player.lines;
    if (r.phase === 'call' || r.phase === 'go' || r.phase === 'wait') {
      if (n === 3) this.pass(r, L.pass);
      return;
    }
    const a = r.affair;
    const how = r.how ?? (a ? this.hq.settled(a) : null);
    const mine = !!a?.list.some((e) => e.actor === p);
    const sectors = new Set(r.sectors);
    this.rv.dismiss(r);
    if (n === 2) {
      if (how) return this.log(L.settled);
      this.stats.stay++;
      this.rv.keep(r, p);
      return;
    }
    r.done = true;
    if (n === 1) {
      this.stats.clear++;
      this.rv.shut(r, p, how);
    } else {
      this.stats.gone++;
      this.rv.leave(r, p);
    }
    // Дело ясное — заслуга сразу; убийца на воле — покажет время (сам стрелял — не хвалят).
    if (!a || how) this.reward(HQ.player.merit.close, L.closed);
    else if (!mine) this.rulings.push({ a, sectors, at: this.now, n: a.list.length });
  }

  /** Раз в разбор: прав ли был, когда закрыл участок с убийцей на воле. */
  judge(): void {
    const P = HQ.player;
    const now = this.now;
    for (let i = this.rulings.length - 1; i >= 0; i--) {
      const q = this.rulings[i];
      const t = q.a.trail;
      const { sectors } = this.ctx;
      const seen = t.how !== 'crime' && t.t > q.at + 1 && q.sectors.has(sectors.sectorAt(t.x, t.y));
      const again = q.a.list.slice(q.n).some((e) => q.sectors.has(e.s));
      if (seen || again) {
        this.stats.wrong++;
        this.reward(P.merit.wrong, P.lines.wrong);
      } else if (now - q.at < P.truth) continue;
      else {
        this.stats.right++;
        this.reward(P.merit.right, P.lines.right);
      }
      this.rulings.splice(i, 1);
    }
  }

  /** Куда идти: участок, а на месте — тот, кто ждёт, чтобы доложить. */
  get mark(): { x: number; y: number; label: string } | null {
    const r = this.review;
    if (!r) return null;
    const M = HQ.player.lines.mark;
    if (r.phase === 'go' || r.phase === 'wait' || r.phase === 'call') return { x: r.at.x, y: r.at.y, label: M.go };
    return r.phase === 'hear' && r.teller && r.visit && !r.lines ? { x: r.teller.x, y: r.teller.y, label: M.talk } : null;
  }

  /** Что показать в панели (null — участок игроку не поручен). */
  get view(): ReviewView | null {
    const r = this.review;
    const p = this.ctx.player;
    if (!r || !p) return null;
    const L = HQ.player.lines;
    const now = this.now;
    const far = r.phase === 'call' || r.phase === 'go' || r.phase === 'wait';
    const how = r.how ?? (r.affair ? this.hq.settled(r.affair) : null);
    const S = L.status;
    const left = Math.max(0, Math.ceil(r.due - now));
    const status = r.phase === 'wait' ? S.wait
      : far ? fmt(S.go, { left: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` })
      : r.phase === 'hold' ? S.hold
      : r.phase === 'think' ? S.think
      : !r.teller ? S.look
      : fmt(r.visit && !r.lines ? S.visit : S.hear, { unit: r.teller.name });
    const C = L.choice;
    const choices: ReviewView['choices'] = far ? [{ n: 3, text: C.pass[0], hint: C.pass[1] }]
      : how || !r.affair ? [{ n: 1, text: C.close[0], hint: C.close[1] }, ...(how ? [] : [{ n: 2 as const, text: C.stay[0], hint: C.stay[1] }])]
      : [{ n: 1, text: C.close[0], hint: C.shelve }, { n: 2, text: r.hiding ? C.more : C.stay[0], hint: C.stay[1] }, { n: 3, text: C.gone[0], hint: C.gone[1] }];
    return {
      key: `${r.id}|${r.phase}|${status}|${r.notes.join('/')}|${choices.map((c) => c.text).join('/')}`,
      where: this.hq.where(r.at.x, r.at.y), no: r.about?.no ?? null, status, notes: r.notes, choices,
    };
  }
}
