/**
 * Наручники в руках игрока: заковать, вести, оставить на месте, расковать — и что из этого выходит. Описание — docs/law.md
 * «Наручники», числа — config/cuffs.ts. Сама неволя — LawSystem (law.phase 'cuffed') и PrisonerBrain; здесь — кого можно,
 * присмотр за оставленными, помощь им и похищение. Пока игрок никого не заковал, система ничего не делает.
 */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import { CpBrain } from '../ai/brains/CpBrain';
import { HoldoutBrain } from '../ai/brains/HoldoutBrain';
import { SurrenderBrain } from '../ai/brains/SurrenderBrain';
import { FACTIONS } from '../config/factions';
import { coverAuthority } from '../entities/cover';
import { CUFFS } from '../config/cuffs';
import { SENSES } from '../config/senses';
import { fill } from '../config/lines';
import type { UseHint } from '../core/useHint';

const near: Character[] = [];

/** Что с оставленным: сколько он без присмотра, когда выпутается, крикнет, кто его освобождает. */
interface Watch {
  alone: number;
  away: number;
  slipAt: number;
  cryAt: number;
  pickupAt: number;
  rescue: number;
  /** Кто сейчас снимает с него наручники. */
  helper: Character | null;
}

/** Что можно сделать с человеком перед игроком; no — почему нельзя. */
interface Deed {
  c: Character;
  act: 'on' | 'off';
  time: number;
  no?: keyof typeof CUFFS.hint;
}

export class Cuffs {
  private left = 0;
  /** Сколько секунд идёт к тому, кого заковывает. */
  private coming = 0;
  private readonly watches = new Map<Character, Watch>();
  /** Освобождённые, которые заявят о похищении: когда. */
  private readonly tellers = new Map<Character, number>();
  readonly stats = { on: 0, off: 0, slips: 0, rescues: 0, pickups: 0, told: 0, seen: 0 };

  constructor(private readonly ctx: AiContext) {}

  /** Сотрудник Протектората: наручники и ключ на поясе всегда, и заковать — не преступление. */
  lawful(p: Character): boolean {
    return FACTIONS[p.faction].authority;
  }

  /** Задержанный или пленник этого человека (в наручниках, ещё не у камеры). */
  mine(p: Character, c: Character): boolean {
    return c.alive && c.law.phase === 'cuffed' && c.law.handler === p;
  }

  /** Не сопротивляется — можно заковать: руки вверх, сдался, в нокауте, оглушён. */
  yielding(p: Character, c: Character): boolean {
    if (c === p || c.isPlayer || !c.fit || !c.brain || CUFFS.never.includes(c.faction) || c.brain instanceof HoldoutBrain) return false;
    const ph = c.law.phase;
    if (ph !== 'none' && !((ph === 'ordered' || ph === 'checking') && c.law.handler === p)) return false;
    // Свои своих не вяжут.
    if (this.lawful(p) && FACTIONS[c.faction].authority) return false;
    const now = this.ctx.combat.now;
    return c.task === 'hands' || c.surrendering || c.melee.ko > now || c.stunUntil > now;
  }

  /** Ближайший перед игроком, кого можно заковать или расковать. */
  private deed(p: Character): Deed | null {
    const c = this.front(p, (o) => o.law.phase === 'cuffed' || this.yielding(p, o));
    if (!c) return null;
    const T = CUFFS.time;
    if (c.law.phase !== 'cuffed') return { c, act: 'on', time: T.on, no: this.lawful(p) || p.inventory.has('cuffs') ? undefined : 'none' };
    const h = c.law.handler;
    if (h !== p && h && h.fit && !c.law.parked && Math.hypot(h.x - c.x, h.y - c.y) < CUFFS.park.watch) return { c, act: 'off', time: T.off, no: 'convoy' };
    // Свой ключ — от своих наручников; любые открывает ключ сотрудника или запасных.
    if (h === p || this.lawful(p) || p.inventory.has('cuffs')) return { c, act: 'off', time: T.off };
    return { c, act: 'off', time: T.pick, no: p.inventory.has('lockpick') ? undefined : 'noKey' };
  }

  private front(p: Character, ok: (o: Character) => boolean): Character | null {
    let best: Character | null = null;
    let score = Infinity;
    for (const o of this.ctx.entities.near(p.x, p.y, CUFFS.reach, near)) {
      if (o === p || !o.alive || !ok(o)) continue;
      const a = Math.abs(Math.atan2(Math.sin(Math.atan2(o.y - p.y, o.x - p.x) - p.facing), Math.cos(Math.atan2(o.y - p.y, o.x - p.x) - p.facing)));
      // Ведёт под локоть — он рядом, куда ни смотри.
      const s = Math.hypot(o.x - p.x, o.y - p.y) + (p.leading === o ? 0 : a * 30);
      if ((a < 1.4 || p.leading === o) && s < score) {
        score = s;
        best = o;
      }
    }
    return best;
  }

  /** Кого X возьмёт под локоть или оставит на месте. */
  private toggled(p: Character): Character | null {
    return p.leading && this.mine(p, p.leading) ? p.leading : this.front(p, (o) => this.mine(p, o));
  }

  /** Подпись над человеком: F — заковать, расковать; X — вести, оставить. */
  hint(p: Character): UseHint | null {
    if (p.cuffing) return null;
    const d = this.deed(p);
    if (!d) return null;
    const H = CUFFS.hint;
    const at = { x: d.c.x, y: d.c.y };
    if (d.no) return { text: H[d.no], no: true, ...at };
    const off: UseHint = { text: d.act === 'on' ? H.on : d.time === CUFFS.time.pick ? H.pick : H.off, key: CUFFS.keys.cuff, ...at };
    if (!this.mine(p, d.c)) return off;
    return { text: d.c.law.parked ? H.lead : H.park, key: CUFFS.keys.lead, ...at, also: [{ key: CUFFS.keys.cuff, text: off.text }] };
  }

  /** F: заковать или расковать. false — некого (клавиша пусть делает своё). */
  press(p: Character): boolean {
    if (p.cuffing) return true;
    const d = this.deed(p);
    if (!d) return false;
    const L = CUFFS.log;
    const now = this.ctx.law.now;
    if (d.no) {
      this.say(d.no === 'none' ? L.noCuffs : d.no === 'noKey' ? L.noKey : L.convoy);
      return true;
    }
    if (d.act === 'on') this.lock(p, d.c);
    else {
      p.cuffing = d.c;
      p.cuffOff = true;
      p.cuffFrom = now;
      p.cuffUntil = now + d.time;
      if (d.time === CUFFS.time.off) p.say(this.ctx.rng.pick(CUFFS.lines.off), now, 1.8);
    }
    return true;
  }

  /** X у закованного: оставить на месте или вести дальше. false — своих рядом нет. */
  toggle(p: Character): boolean {
    const c = this.toggled(p);
    if (!c || p.cuffing) return false;
    if (c.law.parked) this.take(p, c);
    else this.park(p, c);
    return true;
  }

  /** Игрок лезет в люк: кого ведёт — вместе с ним (оставленные ждут, где стоят). */
  through(p: Character, to: { x: number; y: number }): void {
    const { entities, underground } = this.ctx;
    const led = entities.list.filter((c) => this.mine(p, c) && !c.law.parked && Math.hypot(c.x - p.x, c.y - p.y) < CUFFS.park.watch / 3);
    underground.climb(p, to);
    for (const c of led) underground.climb(c, to);
  }

  private lock(p: Character, c: Character): void {
    const { ctx } = this;
    if (c.brain instanceof SurrenderBrain) c.brain.finish(c);
    c.task = '';
    c.surrendering = false;
    if (this.lawful(p)) {
      ctx.law.arrest(p, c, ctx.law.judge(c).reason);
    } else {
      if (!p.inventory.remove('cuffs', 1)) return;
      ctx.law.bind(p, c);
      p.say(ctx.rng.pick(CUFFS.lines.on), ctx.law.now, 1.8);
    }
    if (c.melee.ko <= ctx.combat.now) c.say(ctx.rng.pick(CUFFS.lines.caught), ctx.law.now + 0.01, 2);
    this.tellers.delete(c);
    this.stats.on++;
  }

  park(p: Character, c: Character): void {
    c.law.parked = true;
    if (p.leading === c) p.leading = null;
    p.say(this.ctx.rng.pick(CUFFS.lines.kneel), this.ctx.law.now, 1.8);
    this.say(fill(c.law.captive ? CUFFS.log.park : CUFFS.log.parkCp, { n: c.name }));
    this.watches.delete(c);
  }

  take(p: Character, c: Character): void {
    c.law.parked = false;
    this.watches.delete(c);
    p.say(this.ctx.rng.pick(CUFFS.lines.lead), this.ctx.law.now, 1.5);
    this.say(fill(CUFFS.log.lead, { n: c.name }));
  }

  /** Игрок отошёл, не закончив: застёгивал — человек вырвался, снимал — наручники остались. */
  cancel(p: Character): void {
    const c = p.cuffing;
    if (!c || this.ctx.law.now - p.cuffFrom < CUFFS.time.settle) return;
    const off = p.cuffOff;
    this.done(p);
    if (off || !this.mine(p, c)) return;
    this.say(fill(CUFFS.log.broke, { n: c.name }));
    const lawful = !c.law.captive;
    if (!lawful) this.regain(p);
    this.ctx.law.clear(c);
    if (!lawful) return this.scared(p, c);
    c.law.handler = p;
    this.ctx.law.startFlee(c);
  }

  /** Наручники — обратно в рюкзак; нет места — под ноги. */
  private regain(p: Character): void {
    if (!p.inventory.add('cuffs', 1)) this.ctx.ground.place(p, 'cuffs', 1, 0);
  }

  private done(p: Character): void {
    p.cuffing = null;
    p.cuffOff = false;
    p.cuffUntil = p.cuffFrom = 0;
  }

  update(dt: number): void {
    const p = this.ctx.player;
    if (!p) return;
    if (p.cuffing) this.work(p, dt);
    // Погиб, ранен или уже не его — руки свободны, шаг прежний.
    const led = p.leading;
    if (led && (!led.fit || led.law.parked || led.law.handler !== p || (led.law.phase !== 'cuffed' && led.law.phase !== 'entering'))) p.leading = null;
    if ((this.left -= dt) > 0) return;
    const step = CUFFS.every - this.left;
    this.left = CUFFS.every;
    for (const c of this.ctx.entities.list) if (c.law.phase === 'cuffed' && c.law.handler === p) this.tend(p, c, step);
    for (const [c, w] of this.watches) if (!this.mine(p, c) || !c.law.parked) this.unhand(c, w);
    if (this.tellers.size) this.tell(p);
  }

  /** Застёгивает или снимает: рядом, на ногах — до конца срока. */
  private work(p: Character, dt: number): void {
    const c = p.cuffing!;
    const { law } = this.ctx;
    const off = p.cuffOff;
    const d = Math.hypot(c.x - p.x, c.y - p.y);
    // Ещё подходит (шаг делает PlayerController) — срок не идёт.
    const coming = d > CUFFS.touch;
    this.coming = coming ? this.coming + dt : 0;
    if (!p.fit || p.brain || !c.alive || c.law.phase !== 'cuffed' || d > CUFFS.reach * 3 || this.coming > CUFFS.time.come) {
      p.cuffFrom = -1e9;
      return this.cancel(p);
    }
    if (coming) {
      p.cuffFrom += dt;
      p.cuffUntil += dt;
      if (!off) c.law.since += dt;
      return;
    }
    if (law.now < p.cuffUntil) return;
    const picked = off && p.cuffUntil - p.cuffFrom > CUFFS.time.off + 0.5;
    this.done(p);
    if (!off) return this.say(c.law.captive ? fill(CUFFS.log.on, { n: c.name }) : CUFFS.log.onCp);
    const captive = c.law.captive === true;
    const byMe = c.law.handler === p;
    if (picked && this.ctx.rng.chance(CUFFS.pickBreak)) {
      p.inventory.remove('lockpick', 1);
      this.say(CUFFS.log.pick);
    }
    law.release(c);
    // Свои наручники — обратно в рюкзак (у сотрудника они на поясе).
    if (!this.lawful(p)) this.regain(p);
    this.stats.off++;
    this.say(fill(CUFFS.log.off, { n: c.name }), 'world');
    c.law.lastCheck = law.now;
    if (captive && byMe) this.scared(p, c);
    else if (!this.ctx.combat.isHostile(c, p)) c.say(this.ctx.rng.pick(CUFFS.lines.thanks), law.now, 2);
    // Отпустил чужого задержанного на глазах у стражи — беспорядки.
    if (!captive && !this.lawful(p)) p.law.riotUntil = law.now + CUFFS.kidnap.hold * 4;
  }

  /** Пленник на свободе: бежит от похитителя и, может быть, заявит. */
  private scared(p: Character, c: Character): void {
    const { ctx } = this;
    ctx.senses.frighten(c, SENSES.fear.panic, p, p, 0);
    if (c.faction === 'rebel' || c.gang >= 0 || p.disguised) return;
    if (ctx.rng.chance(CUFFS.kidnap.chance)) this.tellers.set(c, ctx.law.now + ctx.rng.range(CUFFS.kidnap.tell[0], CUFFS.kidnap.tell[1]));
  }

  private tell(p: Character): void {
    const { law, map } = this.ctx;
    for (const [c, at] of this.tellers) {
      if (!c.alive) this.tellers.delete(c);
      if (!c.alive || law.now < at || !c.fit || c.law.phase !== 'none' || map.levelAt(c.x, c.y) !== 'city') continue;
      this.tellers.delete(c);
      this.stats.told++;
      this.say(fill(CUFFS.log.told, { n: c.name }), 'law');
      law.declare(p, FACTIONS[c.faction].authority ? 'attackCp' : 'kidnap');
    }
  }

  /** Помощник убрал руки: освободил, ушёл или человека увели. */
  private unhand(c: Character, w: Watch): void {
    if (w.helper?.cuffing === c) {
      w.helper.cuffing = null;
      w.helper.cuffOff = false;
    }
    w.helper = null;
    w.rescue = 0;
    if (c.law.phase !== 'cuffed' || !c.law.parked) this.watches.delete(c);
  }

  private watchOf(c: Character): Watch {
    let w = this.watches.get(c);
    if (!w) {
      const { rng, relations } = this.ctx;
      const brave = relations?.enabled ? relations.persona(c).brave : 0.5;
      const S = CUFFS.park.slip;
      w = { alone: 0, away: 0, slipAt: rng.range(S[0], S[1]) * (1.35 - 0.7 * brave), cryAt: 3, pickupAt: CUFFS.pickup.after, rescue: 0, helper: null };
      this.watches.set(c, w);
    }
    return w;
  }

  /** Раз в CUFFS.every: присмотр за своим закованным. */
  private tend(p: Character, c: Character, step: number): void {
    const { law, map } = this.ctx;
    // Самого игрока взяли или ранили — удержать некому.
    if (!p.fit || p.law.phase === 'cuffed' || p.law.phase === 'entering' || p.law.phase === 'jailed') {
      this.say(fill(CUFFS.log.lost, { n: c.name }), 'world');
      return this.free(p, c);
    }
    const together = map.levelAt(p.x, p.y) === map.levelAt(c.x, c.y);
    const d = Math.hypot(p.x - c.x, p.y - c.y);
    const w = this.watchOf(c);
    if (c.law.captive && map.levelAt(p.x, p.y) === 'city' && together && d < CUFFS.park.watch && (!c.law.parked || d < CUFFS.reach * 2)) this.exposed(p, c);
    if (!c.law.parked) {
      w.away = !together || d > CUFFS.stray.far ? w.away + step : 0;
      if (w.away > CUFFS.stray.time) {
        c.law.parked = true;
        w.away = 0;
        this.say(fill(CUFFS.log.stray, { n: c.name }));
      }
      return;
    }
    if (this.helped(p, c, w, step)) return;
    if (together && d < CUFFS.park.watch) {
      w.alone = Math.max(0, w.alone - step);
      if (w.alone === 0 && this.ctx.rng.chance(step * 0.02)) c.say(this.ctx.rng.pick(CUFFS.lines.mutter), law.now, 2);
      return;
    }
    w.alone += step;
    if (w.alone >= w.cryAt) this.cry(c, w);
    if (!c.law.captive && w.alone >= w.pickupAt) {
      w.pickupAt = w.alone + CUFFS.pickup.every;
      if (law.takeOver(c)) {
        this.stats.pickups++;
        this.say(fill(CUFFS.log.pickup, { n: c.name }), 'law');
        return;
      }
    }
    if (w.alone < w.slipAt) return;
    this.stats.slips++;
    this.say(fill(CUFFS.log.slip, { n: c.name }), 'world');
    this.free(p, c);
  }

  private free(p: Character, c: Character): void {
    const captive = c.law.captive;
    this.watches.delete(c);
    this.ctx.law.release(c);
    if (captive) this.scared(p, c);
    else this.ctx.law.declare(c, 'escape');
  }

  /** Стража видит игрока с пленником: розыск; пока на виду — задерживают. */
  private exposed(p: Character, c: Character): void {
    const { law, entities } = this.ctx;
    // Под личиной ВС ведёт задержанного — всё как положено.
    if (p.law.phase !== 'none' || coverAuthority(p)) return;
    p.law.kidnapUntil = law.now + CUFFS.kidnap.hold;
    if (p.law.wanted && (p.law.wantedFor === 'kidnap' || p.law.wantedFor === 'attackCp')) return;
    for (const o of entities.near(p.x, p.y, CUFFS.kidnap.see, near)) {
      if (o === c || !o.fit || !(o.brain instanceof CpBrain) || !law.canSee(o, p)) continue;
      this.stats.seen++;
      this.say(CUFFS.log.seen, 'law');
      law.declare(p, FACTIONS[c.faction].authority ? 'attackCp' : 'kidnap');
      return;
    }
  }

  /** Свой рядом снимает наручники. true — освободили. */
  private helped(p: Character, c: Character, w: Watch, step: number): boolean {
    const { entities, combat, law, rng } = this.ctx;
    let helper: Character | null = null;
    // Мимоходом не снимают: остановился рядом. Кто начал — тот и продолжает.
    for (const o of entities.near(c.x, c.y, CUFFS.rescue.reach, near)) {
      if (o === c || o === p || !o.fit || o.law.phase !== 'none' || o.engagedUntil > combat.now || o.moveSpeed > 20 || !this.friend(o, c)) continue;
      helper = o;
      if (o === w.helper) break;
    }
    if (helper !== w.helper) this.unhand(c, w);
    if (!helper) return false;
    if (!w.helper) {
      w.helper = helper;
      helper.cuffing = c;
      helper.cuffOff = true;
      helper.say(rng.pick(CUFFS.lines.rescue), law.now, 2);
    }
    w.rescue += step;
    if (w.rescue < CUFFS.rescue.time) return false;
    this.unhand(c, w);
    this.stats.rescues++;
    this.say(fill(CUFFS.log.freed, { o: helper.name, n: c.name }), 'world');
    const captive = c.law.captive;
    this.free(p, c);
    c.say(rng.pick(CUFFS.lines.thanks), law.now, 2);
    // Страже расскажет сразу.
    if (captive && FACTIONS[helper.faction].authority && this.tellers.has(c)) this.tellers.set(c, law.now + 2);
    return true;
  }

  private friend(o: Character, c: Character): boolean {
    if (c.gang >= 0 && o.gang === c.gang) return true;
    if (c.faction === 'rebel') return o.faction === 'rebel';
    return c.law.captive === true && FACTIONS[o.faction].authority;
  }

  /** Зовёт на помощь: ближайший свободный патруль, который слышит, идёт на крик. */
  private cry(c: Character, w: Watch): void {
    const { rng, law, entities, map } = this.ctx;
    const K = CUFFS.park;
    w.cryAt = w.alone + rng.range(K.cry[0], K.cry[1]);
    if (c.speech && c.speech.until > law.now) return;
    c.say(rng.pick(CUFFS.lines.cry), law.now, 2.4);
    if (!c.law.captive || c.faction === 'rebel' || map.levelAt(c.x, c.y) !== 'city') return;
    let best: CpBrain | null = null;
    let bd: number = K.hear;
    for (const o of entities.near(c.x, c.y, K.hear, near)) {
      const d = Math.hypot(o.x - c.x, o.y - c.y);
      if (o.fit && o.brain instanceof CpBrain && d < bd && o.brain.canRespond(1)) {
        best = o.brain;
        bd = d;
      }
    }
    best?.unbind(c);
  }

  private say(text: string, kind: 'system' | 'world' | 'law' = 'system'): void {
    this.ctx.bus.emit('log', { text, kind, you: true });
  }
}
