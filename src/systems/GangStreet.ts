/** Описание — docs/city-life.md «Живая улица». */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { GangSystem } from './Gangs';
import type { UseHint } from '../core/useHint';
import type { Rng } from '../core/rng';
import { JobBrain } from '../ai/brains/JobBrain';
import { CitizenBrain } from '../ai/brains/CitizenBrain';
import { randomAnchorAround } from '../ai/destinations';
import { fmt } from './GangLand';
import { gunOut } from './HiredHands';
import { RANK } from './GangRanks';
import { FACTIONS, cpHas, cpUnit } from '../config/factions';
import { CHARACTER } from '../config/entities';
import { GANG_LAND, GANG_STREET as S } from '../config/gangWar';
import { USE_TEXT } from '../config/hints';

/** hold — под стволом, beg — умоляет (ждёт решения), run — бежит, fight — дерётся, down — уложен, away — отпущен и уходит. */
type Phase = 'hold' | 'beg' | 'run' | 'fight' | 'down' | 'away';

/** Жертва игрока: своим мозгом она займётся, когда всё кончится. */
interface Mark {
  c: Character;
  brain: JobBrain;
  phase: Phase;
  since: number;
}

const near: Character[] = [];
const dist = (a: Character, b: Character): number => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Живая улица для игрока-бандита: жертва гоп-стопа отдаёт, умоляет, бежит или лезет в драку; патрульного на проверке можно
 * подкупить; своих — выкупить из камеры.
 */
export class GangStreet {
  mark: Mark | null = null;
  readonly stats = { pay: 0, beg: 0, run: 0, fight: 0, mercy: 0, bribes: 0, refused: 0, bails: 0 };
  private readonly rng: Rng;
  /** Кому из стражи уже предлагали на этой проверке; когда игрока выкупали. */
  private tried: Character | null = null;
  private jailedAt = -1;

  constructor(private readonly ctx: AiContext, private readonly gangs: GangSystem) {
    this.rng = ctx.rng.fork(0x57e7);
    ctx.combat.deathListeners.push((c, k) => {
      if (k && k.gang >= 0 && c.gang < 0 && gangs.land.enabled && !FACTIONS[c.faction].authority) gangs.land.crime(k, c, GANG_LAND.fear.kill);
    });
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  private log(text: string, v: Record<string, string | number> = {}): void {
    this.ctx.bus.emit('log', { text: fmt(text, v), kind: 'world' });
  }

  private say(c: Character, lines: readonly string[], delay = 0, time = 2.6): void {
    c.say(this.rng.pick(lines), this.now + delay, time);
  }

  // ——— Гоп-стоп ———

  /** Навёл ствол: жертва замирает с поднятыми руками. false — эту не остановить, гоп-стоп как обычно. */
  hold(p: Character, v: Character): boolean {
    if (!this.gangs.land.enabled || p.gang < 0 || !(v.brain instanceof CitizenBrain) || v.asleep || v.downed) return false;
    this.drop();
    const brain = new JobBrain(v, this.ctx, 'mark', v.brain);
    this.ctx.economy.leaveQueue(v);
    v.brain.leaveCrew();
    v.brain.dropCrew();
    v.brain = brain;
    brain.cower = true;
    brain.look = p;
    this.mark = { c: v, brain, phase: 'hold', since: this.now };
    return true;
  }

  /** Выдержка кончилась: что сделает жертва. panel — открыть окно решения. null — жертва не наша. */
  settle(p: Character, v: Character): { text: string; panel?: boolean } | null {
    const m = this.mark;
    if (!m || m.c !== v || m.phase !== 'hold') return null;
    const { ctx } = this;
    const O = S.outcome;
    const fear = 1 + this.gangs.land.fearOf(this.gangs.land.quarterAt(v.x, v.y)) * S.fear;
    const mates = this.gangs.jobs.crew().some((c) => dist(c, v) < S.crew) ? S.crewMul : 1;
    const brave = ctx.relations?.enabled && ctx.relations.persona(v).brave > S.brave ? S.braveMul : 1;
    const w = { pay: O.pay * fear * mates, beg: O.beg, run: O.run / mates, fight: ctx.brawls?.enabled ? (O.fight * brave * (gunOut(p) ? S.gun : 1)) / (fear * mates) : 0 };
    let r = this.rng.range(0, w.pay + w.beg + w.run + w.fight);
    const what = (['pay', 'beg', 'run', 'fight'] as const).find((k) => (r -= w[k]) <= 0) ?? 'pay';
    this.stats[what]++;
    if (v.money <= 0) {
      this.leave(p);
      return { text: 'У него ни гроша.' };
    }
    if (what === 'beg') {
      this.phase('beg');
      this.say(v, S.lines.beg, 0, 5);
      return { text: '', panel: true };
    }
    if (what === 'run') {
      this.phase('run');
      m.brain.cower = false;
      this.say(v, S.lines.run);
      this.bolt(m, p);
      ctx.crime.cry(v, p, false);
      return { text: S.log.run };
    }
    if (what === 'fight') {
      this.phase('fight');
      m.brain.cower = false;
      this.say(v, S.lines.fight);
      ctx.brawls.start(v, p, true, true);
      return { text: S.log.fight };
    }
    return this.collect(p, 1, null);
  }

  private phase(ph: Phase): void {
    this.mark!.phase = ph;
    this.mark!.since = this.now;
  }

  /** Забрать токены и отпустить. */
  private collect(p: Character, mul: number, line: readonly string[] | null): { text: string } {
    const { c } = this.mark!;
    const n = this.ctx.crime.rob(p, c, mul);
    if (line) this.say(c, line);
    this.leave(p);
    return { text: n > 0 ? '' : 'У него ни гроша.' };
  }

  /** Жертва уходит подальше, потом — по своим делам. */
  private leave(p: Character): void {
    const m = this.mark!;
    this.ctx.brawls?.part((b) => b.a === m.c || b.b === m.c);
    this.phase('away');
    m.brain.cower = false;
    m.brain.look = null;
    this.bolt(m, p);
  }

  private bolt(m: Mark, from: Character): void {
    const { ctx } = this;
    let best: { x: number; y: number } | null = null;
    let bestD = 0;
    for (let k = 0; k < 8; k++) {
      const a = randomAnchorAround(m.c, ctx, 14, 34, m.brain.mover.avoidZones ?? new Set());
      if (a < 0) continue;
      const q = { x: ctx.nav.worldX(a), y: ctx.nav.worldY(a) };
      const d = Math.hypot(q.x - from.x, q.y - from.y);
      if (d > bestD && ctx.war.outdoors(q)) [best, bestD] = [q, d];
    }
    if (best) m.brain.send(best, CHARACTER.runSpeed * S.run);
    else m.brain.stop();
  }

  /** Отпустить жертву совсем: прежний мозг. */
  private drop(): void {
    const m = this.mark;
    if (!m) return;
    this.mark = null;
    m.brain.finish(m.c);
  }

  /** Умоляет: решение игрока. */
  answer(p: Character, what: 'rob' | 'half' | 'mercy'): string {
    if (this.mark?.phase !== 'beg') return '';
    const { c } = this.mark;
    if (what === 'mercy') {
      this.stats.mercy++;
      this.say(c, S.lines.mercy);
      this.gangs.land.scare(this.gangs.land.quarterAt(c.x, c.y), GANG_LAND.fear.mercy);
      this.ctx.relations?.event('help', p, c);
      this.leave(p);
      return S.log.mercy;
    }
    return this.collect(p, what === 'half' ? S.half : S.all, S.lines.broken).text;
  }

  get begging(): Character | null {
    return this.mark?.phase === 'beg' ? this.mark.c : null;
  }

  private ripe(p: Character): Mark | null {
    const m = this.mark;
    return m && (m.phase === 'run' || m.phase === 'down') && dist(p, m.c) < S.reach ? m : null;
  }

  peek(p: Character): UseHint | null {
    const m = this.ripe(p);
    return m ? { text: USE_TEXT.gangCatch, x: m.c.x, y: m.c.y } : null;
  }

  /** E: догнал бегущего или стоит над уложенным. */
  use(p: Character): string | null {
    if (!this.ripe(p)) return null;
    return this.collect(p, S.caught, S.lines.broken).text;
  }

  update(p: Character | null): void {
    this.gang(p);
    const m = this.mark;
    if (!m) return;
    const { c } = m;
    const t = this.now - m.since;
    // Погиб, взяли, увезли или игрок пропал — не до того.
    if (!c.alive || c.brain !== m.brain || c.law.phase !== 'none' || !p?.alive || p.law.phase === 'cuffed') return this.drop();
    switch (m.phase) {
      case 'hold':
        if (t > S.hold) this.leave(p);
        break;
      case 'beg':
        if (t > S.begTime || dist(p, c) > 160) this.leave(p);
        break;
      case 'run':
        if (t > S.chase || dist(p, c) > S.lost) {
          this.log(S.log.lost);
          this.phase('away');
        } else if (m.brain.there) this.bolt(m, p);
        break;
      case 'fight':
        if (c.downed || this.ctx.combat.knockedOut(c)) {
          this.phase('down');
          m.brain.cower = true;
          this.log(S.log.down);
        } else if (t > 3 && !this.ctx.brawls.fighting(c)) this.leave(p);
        break;
      case 'down':
        if (t > S.down) this.leave(p);
        break;
      default:
        if (t > S.away) this.drop();
    }
  }

  // ——— Стража: взятка ———

  /** Сколько просит проверяющий; 0 — с ним не договориться. */
  private priceOf(p: Character): number {
    const h = p.law.handler;
    if (!h || h.isPlayer || h.faction !== 'cp' || cpHas(h, 'investigate') || cpUnit(h.rank).command > S.bribe.command) return 0;
    if (p.law.wantedFor === 'murder' || p.law.wantedFor === 'assault' || p.hostile) return 0;
    return S.bribe.price[p.law.reason ?? 'routine'] ?? 0;
  }

  private stopped(p: Character): boolean {
    return this.gangs.land.enabled && p.gang >= 0 && (p.law.phase === 'ordered' || p.law.phase === 'checking') && !!p.law.handler && this.tried !== p.law.handler;
  }

  peekBribe(p: Character): UseHint | null {
    if (!this.stopped(p)) return null;
    const h = p.law.handler!;
    const n = this.priceOf(p);
    return n ? { text: USE_TEXT.bribe.replace('{n}', String(n)), x: h.x, y: h.y } : { text: USE_TEXT.bribeNo, x: h.x, y: h.y, no: true };
  }

  /** E на проверке: сунуть патрульному денег. null — не тот случай. */
  bribe(p: Character): string | null {
    if (!this.stopped(p)) return null;
    const h = p.law.handler!;
    const n = this.priceOf(p);
    const B = S.bribe;
    if (!n) return S.log.bribeNever;
    if (dist(p, h) > B.reach) return S.log.bribeFar;
    if (p.money < n) return fmt(S.log.bribePoor, { n });
    this.tried = h;
    this.say(p, S.lines.bribe, 0, 2);
    const eyes = this.ctx.entities.near(p.x, p.y, B.see, near).filter((o) => o !== h && o.alive && o.fit && FACTIONS[o.faction].authority).length;
    if (this.rng.chance(B.chance - B.witness * eyes)) {
      this.stats.bribes++;
      this.ctx.ledger.pay(p, h, n, 'bribe');
      this.say(h, S.lines.bribeOk, 0.7);
      p.law.crimeUntil = -1;
      p.law.lastCheck = this.now + B.calm;
      this.ctx.law.clear(p);
      return fmt(S.log.bribeOk, { n });
    }
    this.stats.refused++;
    this.say(h, S.lines.bribeNo, 0.7);
    this.ctx.law.arrest(h, p, 'bribery');
    return S.log.bribeNo;
  }

  // ——— Камера: выкуп ———

  /** Сколько стоит вытащить своего; 0 — не выкупить (тюрьма, ещё ведут). */
  bailOf(c: Character): number {
    const L = c.law;
    if (L.phase !== 'jailed' || !Number.isFinite(L.jailUntil) || this.ctx.law.cells[L.cell]?.prison) return 0;
    return Math.min(S.bail.most, Math.round(S.bail.base + S.bail.per * Math.max(0, L.jailUntil - this.now)));
  }

  /** Выкупить: платит игрок или казна банды. */
  bail(p: Character, c: Character, bank: boolean): string | null {
    const n = this.bailOf(c);
    const g = this.gangs.player.gang;
    const from = bank && g ? this.gangs.purse(g) : p;
    if (!n || !g || from.money < n) return null;
    this.ctx.ledger.pay(from, this.ctx.ledger.treasury, n, 'bail');
    c.law.jailUntil = this.now;
    this.stats.bails++;
    const w = bank ? Math.round(S.bail.weight / 2) : S.bail.weight;
    this.gangs.player.gain(p, w);
    this.ctx.relations?.event('help', p, c);
    return fmt(S.log.bail, { name: c.name, n, w });
  }

  /** Своего бойца в беде не бросают: игрока из КПЗ банда выкупает сама. */
  private gang(p: Character | null): void {
    if (!p || p.law.phase === 'none') this.tried = null;
    const n = p && p.gang >= 0 && this.gangs.player.rank >= RANK.fighter ? this.bailOf(p) : 0;
    if (!p || !n) {
      this.jailedAt = -1;
      return;
    }
    if (this.jailedAt < 0) this.jailedAt = this.now;
    const g = this.gangs.player.gang!;
    if (this.now - this.jailedAt < S.bail.after || g.bank < n || p.law.jailUntil <= this.now) return;
    this.ctx.ledger.pay(this.gangs.purse(g), this.ctx.ledger.treasury, n, 'bail');
    p.law.jailUntil = this.now;
    this.gangs.player.gain(p, S.bail.cost);
    this.log(S.log.bailed);
  }
}
