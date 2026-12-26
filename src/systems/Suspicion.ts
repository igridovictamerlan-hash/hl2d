/** Описание системы — docs/suspicion.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import { SUSPICION } from '../config/suspicion';
import { VISION } from '../config/vision';
import { FACTIONS } from '../config/factions';
import { CpBrain } from '../ai/brains/CpBrain';
import { coverAuthority } from '../entities/cover';
import { workplaceOf } from './Population';
import { confiscable } from './LawSystem';
import { whereOf } from '../world/places';
import { canSeeCircle } from '../world/visibility';

export type Sign = 'loiter' | 'shadow' | 'cargo' | 'blood' | 'nervous' | 'tip' | 'crowd';
type Legend = 'work' | 'home' | 'rations' | 'shop' | 'walk';

/** Шкала одного человека в глазах ВС. */
interface Sus {
  v: number;
  signs: Set<Sign>;
  /** Кто из ВС заметил последним (ему и останавливать). */
  by: Character | null;
  loiterT: number;
  shadowT: number;
  /** Видел ли ВС ближе nervous.range на прошлом осмотре; когда заметил; когда в последний раз «нервничал». */
  sawCp: boolean;
  sawAt: number;
  nervousAt: number;
  /** Отпустили — до этого времени по поведению не дёргают. */
  clearUntil: number;
  /** Наводка источника (Informants): до этого времени узнают в лицо; вид наводки. */
  flagUntil: number;
  flagKind: string;
}

/** Идёт расспрос: кто спрашивает, легенда, правдоподобна ли, обыск. */
interface Asking {
  by: Character;
  signs: Set<Sign>;
  stage: 'ask' | 'answered' | 'done';
  legend: Legend | null;
  ok: boolean;
  frisk: boolean;
  at: number;
}

const near: Character[] = [];
const crowdNear: Character[] = [];

/**
 * Подозрительность. Раньше ВС останавливал человека только за нарушение, по ориентировке или «для порядка» —
 * поведение не значило ничего: можно было часами стоять у ворот Управы или идти за патрулём по пятам. Теперь каждый
 * проверяющий юнит осматривает людей в поле зрения, и признаки копятся в шкалу:
 * - **слоняется** у режимного места (ворота Управы и запретной зоны, склад, тюрьма, люк канализации);
 * - **идёт за патрулём** — позади, в ту же сторону, долго;
 * - **ящик ночью** на улице не по работе; **одежда в крови**;
 * - **нервничает**: игрок развернулся и пошёл прочь, увидев ВС; житель, которому есть что скрывать, — с шансом.
 * Никто не видит — шкала спадает. Полная — «Стой. Куда идёшь?»: человек отвечает по легенде (смена, дом, очередь
 * за пайком, лавка, «гуляю»), ВС сверяет с тем, где он и куда шёл. Не сходится (или наводка, кровь, ящик не по
 * работе) — обыск: свёрток подполья, стволы в рюкзаке. Наводка осведомителя (systems/Informants) — узнают в лицо.
 */
export class Suspicion {
  enabled = SUSPICION.enabled;
  readonly rng: Rng;
  readonly stats = { noticed: 0, loiter: 0, shadow: 0, cargo: 0, blood: 0, nervous: 0, tip: 0, crowd: 0, stops: 0, legends: 0, lies: 0, frisks: 0, found: 0, cleared: 0, flagged: 0, recognized: 0 };
  private readonly sus = new Map<Character, Sus>();
  private readonly asking = new Map<Character, Asking>();
  private sites: { x: number; y: number; r: number }[] | null = null;
  private scanLeft = 0;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x5005);
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  /** Шкала человека (0 — не на примете). */
  level(c: Character): number {
    return this.sus.get(c)?.v ?? 0;
  }

  /** Признаки, замеченные за человеком. */
  signsOf(c: Character): ReadonlySet<Sign> {
    return this.sus.get(c)?.signs ?? new Set();
  }

  private entry(c: Character): Sus {
    let s = this.sus.get(c);
    if (!s) {
      s = { v: 0, signs: new Set(), by: null, loiterT: 0, shadowT: 0, sawCp: false, sawAt: -1e9, nervousAt: -1e9, clearUntil: -1e9, flagUntil: -1e9, flagKind: '' };
      this.sus.set(c, s);
    }
    return s;
  }

  /** Режимные места: ворота Управы и запретной зоны, ворота склада и тюрьмы; люки — ближе (hatch). */
  private sitesList(): { x: number; y: number; r: number }[] {
    if (this.sites) return this.sites;
    const { map } = this.ctx;
    const ts = map.tileSize;
    const L = SUSPICION.signs.loiter;
    const out: { x: number; y: number; r: number }[] = [];
    for (const t of ['nexus_gate', 'restricted_gate'] as const) {
      for (const p of map.poisOf(t)) out.push({ x: (p.x + (p.w ?? 1) / 2) * ts, y: (p.y + (p.h ?? 1) / 2) * ts, r: L.radius });
    }
    const g = this.ctx.arsenal?.gate;
    if (g) out.push({ x: g.x, y: g.y, r: L.radius });
    const pg = this.ctx.law.prisonGate;
    if (pg) out.push({ x: pg.x, y: pg.y, r: L.radius });
    for (const h of map.hatches) out.push({ x: h.city.x, y: h.city.y, r: L.hatch });
    this.sites = out;
    return out;
  }

  /** Кого вообще осматривают за поведение: не власти (и не в их форме), не поднадзорные, без процедуры, на ногах. */
  private candidate(o: Character): boolean {
    return o.alive && !o.downed && !o.inBed && !FACTIONS[o.faction].authority && o.faction !== 'vort' && o.law.phase === 'none' && !coverAuthority(o);
  }

  /** Есть что скрывать (житель-NPC нервничает при ВС): ствол в рюкзаке, свёрток, личина, розыск. */
  hides(c: Character): boolean {
    return c.law.wanted || (c.faction === 'rebel' && c.disguised) || c.inventory.slots.some((st) => confiscable(st.id) || st.id === 'parcel_x');
  }

  /** Ящик не по работе (курьер, грузчик на смене — по работе). */
  private cargoOdd(c: Character): boolean {
    return !(c.profession && SUSPICION.carriers.includes(c.profession) && this.ctx.routine.onShift(c));
  }

  /** Наводка источника: узнают в лицо ближе flag.face — стоп и обыск. */
  flag(c: Character, kind: string): void {
    const s = this.entry(c);
    s.flagUntil = this.now + SUSPICION.flag.ttl;
    s.flagKind = kind;
    s.signs.add('tip');
    this.stats.flagged++;
  }

  flagged(c: Character): boolean {
    return (this.sus.get(c)?.flagUntil ?? -1e9) > this.now;
  }

  private add(s: Sus, sign: Sign, dv: number, by: Character): void {
    if (dv <= 0) return;
    if (!s.signs.has(sign)) this.stats[sign]++;
    s.signs.add(sign);
    s.v = Math.min(SUSPICION.threshold * 1.5, s.v + dv);
    s.by = by;
  }

  update(dt: number): void {
    if (!this.enabled) return;
    // Расспросы: человек вышел из процедуры (сбежал, ВС отвлёкся) — расспрос снят.
    for (const [c, a] of this.asking) if (c.law.phase === 'none' && this.now - a.at > 2) this.asking.delete(c);
    this.scanLeft -= dt;
    if (this.scanLeft > 0) return;
    const step = SUSPICION.scan;
    this.scanLeft = step;
    const { ctx } = this;
    const law = ctx.law;
    const G = SUSPICION.signs;
    const seen = new Map<Character, Character>();
    const tail = new Map<Character, Character>();
    const R = Math.max(VISION.npcRange, G.shadow.max);
    const closer = (m: Map<Character, Character>, o: Character, u: Character): boolean => {
      const p = m.get(o);
      return !p || Math.hypot(p.x - o.x, p.y - o.y) > Math.hypot(u.x - o.x, u.y - o.y);
    };
    // Кого видит ВС (ближайший видящий — «заметил он»); кто идёт следом за идущим ВС — тот чует спиной (оглянулся).
    for (const u of ctx.entities.list) {
      const b = u.brain;
      if (!u.alive || !u.fit || u.isPlayer || !(b instanceof CpBrain) || ctx.map.levelAt(u.x, u.y) !== 'city') continue;
      const us = Math.hypot(u.vx, u.vy);
      for (const o of ctx.entities.near(u.x, u.y, R, near)) {
        if (o === u || !this.candidate(o)) continue;
        const d = Math.hypot(u.x - o.x, u.y - o.y);
        if (d <= VISION.npcRange && closer(seen, o, u) && law.canSee(u, o)) seen.set(o, u);
        else if (us > G.shadow.move && d > G.shadow.min && d < G.shadow.max && ((u.x - o.x) * u.vx + (u.y - o.y) * u.vy) / (d * us) > 0.5 && closer(tail, o, u) && canSeeCircle(ctx.map, u.x, u.y, o.x, o.y, o.radius)) tail.set(o, u);
      }
    }
    const now = this.now;
    const night = ctx.routine.night;
    const sites = this.sitesList();
    const who = new Set<Character>([...seen.keys(), ...tail.keys()]);
    for (const o of who) {
      const eyes = seen.get(o) ?? null;
      const u = eyes ?? tail.get(o)!;
      const s = this.entry(o);
      const sp = Math.hypot(o.vx, o.vy);
      // Идёт за патрулём: позади идущего ВС, в ту же сторону (за кем — f).
      const f = tail.get(o) ?? u;
      const fs = Math.hypot(f.vx, f.vy);
      const fd = Math.hypot(f.x - o.x, f.y - o.y);
      let follows = false;
      if (fs > G.shadow.move && sp > G.shadow.move && fd > G.shadow.min && fd < G.shadow.max) {
        const cos = (f.vx * o.vx + f.vy * o.vy) / (fs * sp);
        const behind = ((f.x - o.x) * f.vx + (f.y - o.y) * f.vy) / (fd * fs);
        follows = cos >= G.shadow.align && behind > 0.5;
      }
      if (follows) {
        s.shadowT += step;
        if (s.shadowT > G.shadow.after) this.add(s, 'shadow', G.shadow.rate * step, f);
      } else s.shadowT = Math.max(0, s.shadowT - step);
      if (!eyes) {
        // Только чует спиной: остальные признаки — глазами.
        const by = s.v >= SUSPICION.threshold && now >= s.clearUntil ? this.stopper(f, o) : null;
        if (by) this.stop(by, o, s, false);
        continue;
      }
      // Слоняется у режимного места (очередь за пайком — не в счёт).
      const site = sites.some((p) => Math.hypot(p.x - o.x, p.y - o.y) < p.r);
      if (site && sp < G.loiter.slow && !ctx.economy.queue.includes(o) && ctx.war.outdoors(o)) {
        s.loiterT += step;
        if (s.loiterT > G.loiter.after) this.add(s, 'loiter', G.loiter.rate * step, u);
      } else s.loiterT = Math.max(0, s.loiterT - step * 2);
      const d = Math.hypot(u.x - o.x, u.y - o.y);
      // Ящик ночью на улице.
      if (o.carrying && night && ctx.war.outdoors(o) && this.cargoOdd(o)) this.add(s, 'cargo', G.cargo.rate * step, u);
      // Кровь на одежде.
      if (o.bloodyUntil > now) this.add(s, 'blood', G.blood.rate * step, u);
      // Сборище банды: свои (видно по цвету банды) кучкой стоят на улице.
      if (o.gang >= 0 && !o.disguised && sp < G.crowd.slow && ctx.war.outdoors(o)) {
        let n = 0;
        for (const q of ctx.entities.near(o.x, o.y, G.crowd.r, crowdNear)) if (q !== o && q.alive && q.gang === o.gang && Math.hypot(q.vx, q.vy) < G.crowd.slow) n++;
        if (n >= G.crowd.n) this.add(s, 'crowd', G.crowd.rate * step, u);
      }
      // Нервничает при виде ВС.
      const close = d < G.nervous.range && law.canSee(o, u);
      if (close && !s.sawCp) s.sawAt = now;
      if (close && now - s.nervousAt > G.nervous.again) {
        if (o.isPlayer) {
          if (now - s.sawAt < G.nervous.window && sp > 30) {
            const cos = ((u.x - o.x) * o.vx + (u.y - o.y) * o.vy) / (d * sp);
            if (cos <= G.nervous.turn) {
              s.nervousAt = now;
              this.add(s, 'nervous', G.nervous.add, u);
            }
          }
        } else if (!s.sawCp && this.hides(o)) {
          const brave = ctx.relations?.persona(o).brave ?? 0.5;
          s.nervousAt = now;
          if (this.rng.chance(G.nervous.chance * (1.3 - brave))) this.add(s, 'nervous', G.nervous.add, u);
        }
      }
      s.sawCp = close;
      // Наводка: узнали в лицо.
      const face = s.flagUntil > now && d <= SUSPICION.flag.face;
      if (face) s.by = u;
      const full = s.v >= SUSPICION.threshold && now >= s.clearUntil;
      if (!face && !full) continue;
      // Под наружным наблюдением (systems/Surveillance) — не спугнуть.
      if (ctx.surveillance?.watched(o)) continue;
      const b = this.stopper(u, o);
      if (!b) continue;
      if (face) this.stats.recognized++;
      this.stop(b, o, s, face);
    }
    // Не видят — шкала спадает; давно забытых — убрать.
    for (const [o, s] of this.sus) {
      if (who.has(o)) continue;
      s.v = Math.max(0, s.v - SUSPICION.decay * step);
      s.loiterT = Math.max(0, s.loiterT - step);
      s.shadowT = Math.max(0, s.shadowT - step);
      s.sawCp = false;
      if (!o.alive || (s.v <= 0 && s.flagUntil < now && s.clearUntil < now && !this.asking.has(o))) {
        if (s.v <= 0 && s.signs.size && s.flagUntil < now) s.signs.clear();
        if (!o.alive || (!s.signs.size && s.clearUntil < now)) this.sus.delete(o);
      }
    }
  }

  /**
   * Кто остановит: заметивший, если может (свободен, проверяет людей); иначе — ближайший свободный ВС в прямой
   * видимости ближе stopReach (часовой у ворот, патруль рядом), заметивший — кивает ему.
   */
  private stopper(u: Character, o: Character): CpBrain | null {
    const b = u.brain as CpBrain;
    if (b.mayStop(o)) return b;
    let best: CpBrain | null = null;
    let bd: number = SUSPICION.stopReach;
    for (const c of this.ctx.entities.near(o.x, o.y, SUSPICION.stopReach, near)) {
      const cb = c.brain;
      if (c === u || !c.alive || c.isPlayer || !(cb instanceof CpBrain)) continue;
      const d = Math.hypot(c.x - o.x, c.y - o.y);
      if (d >= bd || !cb.mayStop(o) || !canSeeCircle(this.ctx.map, c.x, c.y, o.x, o.y, o.radius)) continue;
      bd = d;
      best = cb;
    }
    if (best && u.alive && !u.isPlayer) u.say(this.rng.pick(SUSPICION.lines.point), this.now, 2);
    return best;
  }

  /** Остановить: «Стой» по главному признаку; дальше CpBrain (approach → check, расспрос — question). */
  private stop(b: CpBrain, o: Character, s: Sus, tip: boolean): void {
    const top: Sign = tip ? 'tip' : (['blood', 'crowd', 'cargo', 'shadow', 'loiter', 'nervous'] as Sign[]).find((k) => s.signs.has(k)) ?? 'nervous';
    b.engage(o, 'routine');
    if (o.law.handler !== b.self) return;
    this.stats.stops++;
    if (s.v >= SUSPICION.threshold) this.stats.noticed++;
    b.self.say(this.rng.pick(SUSPICION.lines.stop[top] ?? SUSPICION.lines.ask), this.now, 2.5);
    this.asking.set(o, { by: b.self, signs: new Set(s.signs), stage: 'ask', legend: null, ok: false, frisk: false, at: this.now });
    if (o.isPlayer) this.ctx.bus.emit('log', { text: `ВС обратил на вас внимание (${SIGN_NAMES[top]}).`, kind: 'law' });
  }

  /** Новый персонаж: прежние подозрения — не о нём. */
  forget(c: Character): void {
    this.sus.delete(c);
    this.asking.delete(c);
  }

  /** Идёт ли по человеку расспрос (CpBrain CHECK ждёт question). */
  asks(c: Character): boolean {
    return this.enabled && this.asking.has(c);
  }

  /**
   * Шаг расспроса (CpBrain CHECK, t — время проверки): «Куда идёшь?» → ответ по легенде → решение. true — решено,
   * можно проверять документы (обыск — frisked).
   */
  question(by: Character, c: Character, t: number): boolean {
    const a = this.asking.get(c);
    if (!a) return true;
    const A = SUSPICION.ask;
    const now = this.now;
    if (a.stage === 'ask') {
      if (t < 0.3) return false;
      by.say(this.rng.pick(SUSPICION.lines.ask), now, 2);
      const leg = this.legend(c, a.signs);
      a.legend = leg.kind;
      a.ok = leg.ok;
      a.stage = 'answered';
      this.stats.legends++;
      c.say(leg.text, now, 2.5);
      if (c.isPlayer) this.ctx.bus.emit('log', { text: SUSPICION.lines.playerAsk.replace('{line}', SUSPICION.lines.ask[0]).replace('{answer}', leg.text), kind: 'law' });
      return false;
    }
    if (a.stage === 'answered') {
      if (t < A.verdict) return false;
      const must = a.signs.has('tip') || a.signs.has('blood') || a.signs.has('crowd') || (a.signs.has('cargo') && !(c.profession && SUSPICION.carriers.includes(c.profession)));
      a.frisk = must || !a.ok;
      if (!a.ok) this.stats.lies++;
      if (a.frisk) {
        this.stats.frisks++;
        by.say(this.rng.pick(a.ok ? SUSPICION.lines.frisk : SUSPICION.lines.lie), now, 2);
      }
      a.stage = 'done';
      return true;
    }
    return t >= A.verdict;
  }

  /** Обыск при проверке (LawSystem.judge): свёрток и стволы в рюкзаке находят. */
  frisked(c: Character): boolean {
    const a = this.asking.get(c);
    return !!a && a.stage === 'done' && a.frisk;
  }

  /** Проверка кончилась (CpBrain CHECK): шкала — в ноль, отпущенного какое-то время не дёргают. */
  done(by: Character, c: Character, arrest: boolean): void {
    const a = this.asking.get(c);
    if (!a) return;
    this.asking.delete(c);
    const s = this.entry(c);
    if (a.frisk) {
      if (arrest) this.stats.found++;
      else by.say(this.rng.pick(SUSPICION.lines.clean), this.now, 2);
    } else if (!arrest) by.say(this.rng.pick(SUSPICION.lines.pass), this.now, 2);
    if (!arrest) this.stats.cleared++;
    const tip = a.signs.has('tip');
    s.v = 0;
    s.loiterT = s.shadowT = 0;
    s.signs.clear();
    s.flagUntil = -1e9;
    s.clearUntil = this.now + SUSPICION.grace;
    this.onChecked?.(c, tip, a.frisk && arrest);
  }

  /** Задаёт Informants: наводка проверена (нашли — подтвердилась, иначе — пустая). */
  onChecked: ((c: Character, tip: boolean, found: boolean) => void) | null = null;

  /**
   * Легенда: что человек отвечает и сходится ли. Честный выбирает правду (смена, дом, паёк, лавка), если она есть;
   * правды нет — врёт «домой» или «гуляю», и ВС сверяет с тем, где он и куда шёл.
   */
  legend(c: Character, signs: ReadonlySet<Sign>): { kind: Legend; text: string; ok: boolean } {
    const { ctx } = this;
    const A = SUSPICION.ask;
    const L = SUSPICION.lines.legend;
    const sp = Math.hypot(c.vx, c.vy);
    const fits = (p: { x: number; y: number } | null): boolean => {
      if (!p) return false;
      const d = Math.hypot(p.x - c.x, p.y - c.y);
      if (d < A.near) return true;
      return sp > 10 && ((p.x - c.x) * c.vx + (p.y - c.y) * c.vy) / (d * sp) >= A.toward;
    };
    const say = (k: Legend, place = ''): string => this.rng.pick(L[k]).replace('{place}', place);
    // Смена.
    const wp = c.profession ? workplaceOf(ctx, c) : null;
    if (wp && ctx.routine.onShift(c) && fits(wp)) return { kind: 'work', text: say('work', whereOf(ctx.map.zoneAtWorld(wp.x, wp.y))), ok: true };
    // Дом.
    const home = ctx.housing.of(c);
    const ts = ctx.map.tileSize;
    const hp = home ? { x: (home.room.x + home.room.w / 2) * ts, y: (home.room.y + home.room.h / 2) * ts } : null;
    if (hp && fits(hp)) return { kind: 'home', text: say('home'), ok: true };
    // Паёк.
    const win = ctx.economy.window;
    if (ctx.routine.rationsHours() && (ctx.economy.queue.includes(c) || Math.hypot(win.x - c.x, win.y - c.y) < A.rations)) return { kind: 'rations', text: say('rations'), ok: true };
    // Лавка (днём).
    const shop = !ctx.routine.night && ctx.shops?.shops.some((s) => Math.hypot(s.front.x - c.x, s.front.y - c.y) < A.shop);
    if (shop) return { kind: 'shop', text: say('shop'), ok: true };
    // Правды нет: «домой» (есть дом — но далеко и не туда) или «гуляю» — днём верят с шансом.
    if (hp) return { kind: 'home', text: say('home'), ok: false };
    const walk = !ctx.routine.night && !signs.has('shadow') && !signs.has('loiter') && this.rng.chance(A.walk);
    return { kind: 'walk', text: say('walk'), ok: walk };
  }
}

const SIGN_NAMES: Record<Sign, string> = {
  loiter: 'слоняетесь у режимного места',
  shadow: 'идёте за патрулём',
  cargo: 'ящик ночью',
  blood: 'кровь на одежде',
  nervous: 'нервничаете при ВС',
  tip: 'наводка',
  crowd: 'стоите кучкой со своими',
};
