/** Описание системы — docs/dayplan.md, «Протесты». */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { Vec2 } from '../core/math';
import { PROTESTS } from '../config/protests';
import { PARTISANS } from '../config/underground';
import { FACTIONS } from '../config/factions';
import { CitizenBrain } from '../ai/brains/CitizenBrain';
import { lineOfSight } from '../world/visibility';
import { whereOf } from '../world/places';
import { adjustLoyalty } from './Loyalty';
import { phrase } from './phrases';

/** Сборище: где, когда, кто позвал, кто пришёл; как идёт разгон. */
export interface Protest {
  id: number;
  x: number;
  y: number;
  at: number;
  where: string;
  instigator: Character;
  members: Set<Character>;
  spots: Map<Character, Vec2>;
  phase: 'gather' | 'rally' | 'over';
  rallyAt: number;
  /** ВС впервые на месте (для конца «сами разошлись»). */
  cpAt: number;
  warned: number;
  nextWarn: number;
  /** После последнего «Разойтись!» — до какого времени держат «беспорядки». */
  riotEnd: number;
  reported: boolean;
}

const HUSTLERS = new Set(['thief', 'bandit', 'gang_boss']);
/** Куда горожане не ходят (CitizenBrain.avoid): там не стоять. */
const OFF = new Set(['nexus', 'cells', 'restricted', 'ges', 'checkpoint', 'outlands', 'wasteland', 'rebel_camp', 'arsenal', 'prison', 'academy', 'hospital', 'entry']);
/** Чем можно пожертвовать ради митинга (не работа, не очередь, не сон). */
const DROP = new Set(['idle', 'walk', 'bench', 'barrel', 'smoke', 'notice', 'chat', 'haunt', 'cards', 'listen', 'mourn']);

/**
 * Недовольство и протесты. Раньше бунт поднимал только спецагент подполья (InsurgencySystem.startRiot): плохое
 * настроение и низкая лояльность ни во что не выливались. Теперь недовольные (мрачные и неблагонадёжные) копятся по
 * кварталам; набралось — самый смелый зовёт соседей к трибуне на площади. Слух расходится: идут недовольные со всего
 * города, из квартала заводилы и его близкие — охотнее, из страшных кварталов — реже. Стоят кругом, кричат лозунги.
 * ВС видит сборище — вызов; на месте — «Разойтись!» трижды, после каждого часть расходится; оставшиеся — беспорядки,
 * их задерживают. ВС не пришли — постояли и разошлись. Слух может дойти до ВС заранее (штаб ставит патрули к месту).
 * Кровь на митинге (ВС убил участника) — бунт.
 */
export class Protests {
  enabled = PROTESTS.enabled;
  readonly rng: Rng;
  readonly stats = { scans: 0, discontent: 0, called: 0, invited: 0, fizzled: 0, rallies: 0, present: 0, leaked: 0, reported: 0, warnings: 0, dispersed: 0, rioters: 0, selfEnd: 0, blood: 0, riots: 0, declared: 0 };
  active: Protest | null = null;
  readonly history: Protest[] = [];
  private scanLeft = 3;
  private nextAt = PROTESTS.every * 0.25;
  private nextId = 1;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x9207);
    ctx.combat.deathListeners.push((v, k) => this.onDeath(v, k));
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  /** Недоволен: мрачный и неблагонадёжный горожанин или рабочий ТС (не банда, не вор), на свободе. */
  discontent(c: Character): boolean {
    const D = PROTESTS.discontent;
    if (!c.alive || c.isPlayer || c.downed || !(c.brain instanceof CitizenBrain) || (c.faction !== 'citizen' && c.faction !== 'cwu')) return false;
    if (c.gang >= 0 || (c.profession && HUSTLERS.has(c.profession)) || c.law.phase !== 'none' || c.law.wanted) return false;
    const rel = this.ctx.relations;
    return !!rel?.enabled && c.loyalty < D.loyalty && rel.mood(c) <= D.mood;
  }

  /** Можно ли там стоять горожанину (не режимная зона). */
  private open(x: number, y: number): boolean {
    const z = this.ctx.map.zoneAtWorld(x, y);
    return !z || !OFF.has(z.kind);
  }

  /**
   * Где собираются: у трибуны на площади (обращения Коменданта), если она не в режимной зоне (у ворот Управы горожане не
   * ходят), иначе центр площади.
   */
  site(): Vec2 | null {
    const st = this.ctx.street;
    if (st?.stage && this.open(st.stage.x, st.stage.y)) return st.stage;
    return st?.plaza ?? st?.stage ?? null;
  }

  private brave(c: Character): number {
    return this.ctx.relations?.enabled ? this.ctx.relations.persona(c).brave : 0.5;
  }

  // ───────────────────────────── позвать ─────────────────────────────

  private scan(): void {
    const { ctx } = this;
    const P = PROTESTS;
    const now = this.now;
    this.stats.scans++;
    if (this.active || now < this.nextAt || ctx.war.code !== 'green' || ctx.war.curfew) return;
    if (ctx.routine.enabled) {
      const h = ctx.routine.hour();
      if (h < P.hours[0] || h >= P.hours[1]) return;
    }
    const site = this.site();
    if (!site) return;
    const all = ctx.entities.list.filter((c) => this.discontent(c));
    this.stats.discontent = all.length;
    // По кварталам — по дому.
    const groups = new Map<unknown, Character[]>();
    for (const c of all) {
      const h = ctx.housing?.of(c);
      if (!h) continue;
      if (ctx.escalation?.enabled && ctx.escalation.curfewAt(h.at.x, h.at.y)) continue;
      const z = ctx.map.zoneAtWorld(h.at.x, h.at.y);
      if (!z) continue;
      const g = groups.get(z);
      if (g) g.push(c);
      else groups.set(z, [c]);
    }
    if (all.length < P.quorum) return;
    let best: Character[] | null = null;
    for (const g of groups.values()) if (g.length >= P.hood && (!best || g.length > best.length)) best = g;
    if (!best) return;
    const lead = best.filter((c) => this.brave(c) >= P.boldMin && !c.asleep).sort((a, b) => this.brave(b) - this.brave(a))[0];
    if (!lead) return;
    this.call(lead, best, all, site);
  }

  /** Позвать на митинг (scan; сюжет, тесты): заводила, его квартал, все недовольные, место. */
  call(lead: Character, local: readonly Character[], all: readonly Character[], site: Vec2): void {
    const { ctx } = this;
    const P = PROTESTS;
    const now = this.now;
    const p: Protest = {
      id: this.nextId++, x: site.x, y: site.y, at: now + P.delay, where: whereOf(ctx.map.zoneAtWorld(site.x, site.y)), instigator: lead,
      members: new Set(), spots: new Map(), phase: 'gather', rallyAt: 0, cpAt: 0, warned: 0, nextWarn: 0, riotEnd: 0, reported: false,
    };
    this.active = p;
    this.nextAt = now + P.every;
    this.stats.called++;
    const close = new Set<Character>([...(ctx.families?.kin(lead) ?? []), ...(ctx.relations?.enabled ? ctx.relations.circle(lead, 'friends', false) : [])]);
    const invited: Character[] = [lead];
    for (const c of all) {
      if (c === lead || invited.length >= P.max || c.asleep || this.working(c)) continue;
      let ch = P.join * (0.4 + this.brave(c));
      if (local.includes(c)) ch *= P.local;
      if (close.has(c)) ch *= P.friends;
      if (ctx.escalation?.enabled && ctx.escalation.dread(c.x, c.y) > 0) ch *= P.fear;
      if (this.rng.chance(Math.min(0.95, ch))) invited.push(c);
    }
    invited.forEach((c, k) => {
      p.members.add(c);
      // Место в кругу — где горожанину можно стоять (не в режимной зоне); нет такого — ближе к центру.
      let spot: Vec2 = { x: site.x, y: site.y };
      for (let t = 0; t < 6; t++) {
        const a = (k / invited.length) * Math.PI * 2 + this.rng.range(-0.4, 0.4) + t * 0.9;
        const r = this.rng.range(P.radius * 0.35, P.radius) * (1 - t * 0.12);
        const ai = ctx.nav.nearestWalkable(site.x + Math.cos(a) * r, site.y + Math.sin(a) * r, 3);
        if (ai < 0) continue;
        const q = { x: ctx.nav.worldX(ai), y: ctx.nav.worldY(ai) };
        if (!this.open(q.x, q.y)) continue;
        spot = q;
        break;
      }
      p.spots.set(c, spot);
      const b = c.brain as CitizenBrain;
      b.protest = p;
      if (DROP.has(b.fsm.current) && !b.nightSleep) b.fsm.change('protest');
    });
    this.stats.invited += invited.length;
    lead.say(phrase(this.rng, lead, P.lines.call), now, 3);
    ctx.law.log(`Слух: у трибуны на площади собираются недовольные (${invited.length} чел.).`, 'world');
    // Слух дошёл до ВС (источник, лоялист): штаб ставит патрули к месту заранее.
    if (this.rng.chance(P.leak)) {
      this.stats.leaked++;
      ctx.radio?.announce(this.rng.pick(P.lines.tip), 2);
      ctx.command?.expect(site.x, site.y, p.at, P.expect);
    }
  }

  /** Рабочий ТС на смене (с работы на митинг не уходят). */
  private working(c: Character): boolean {
    return this.ctx.routine.enabled && this.ctx.routine.onShift(c) && !!c.profession && c.profession !== 'citizen';
  }

  // ───────────────────────────── участники ─────────────────────────────

  /** Место участника в кругу. */
  spotOf(p: Protest, c: Character): Vec2 | null {
    return p.spots.get(c) ?? null;
  }

  /** Участник ушёл (сам, по приказу, задержан). line — что сказать; kick — увести с митинга (сменить занятие). */
  leave(c: Character, line: readonly string[] | null, kick = false): void {
    const p = this.active;
    if (!p || !p.members.has(c)) return;
    p.members.delete(c);
    const b = c.brain;
    if (!(b instanceof CitizenBrain)) return;
    if (b.protest === p) b.protest = null;
    if (line && c.alive && !(c.speech && c.speech.until > this.now)) c.say(phrase(this.rng, c, line), this.now, 2.2);
    if (kick && b.fsm.current === 'protest') {
      b.idleLeft = this.rng.range(0.3, 1.2);
      b.fsm.change(this.ctx.housing?.of(c) ? 'home' : 'walk');
    }
  }

  /** Кто стоит на месте сейчас. */
  present(p: Protest): Character[] {
    const R = PROTESTS.radius * 1.6;
    const out: Character[] = [];
    for (const c of p.members) {
      const b = c.brain;
      if (c.alive && b instanceof CitizenBrain && b.fsm.current === 'protest' && Math.hypot(c.x - p.x, c.y - p.y) < R) out.push(c);
    }
    return out;
  }

  private end(p: Protest, line: readonly string[] | null): void {
    for (const c of [...p.members]) this.leave(c, this.rng.chance(0.35) ? line : null, true);
    p.phase = 'over';
    this.history.push(p);
    if (this.history.length > 10) this.history.shift();
    this.active = null;
  }

  // ───────────────────────────── митинг и разгон ─────────────────────────────

  private rally(p: Protest): void {
    const { ctx } = this;
    const P = PROTESTS;
    const now = this.now;
    // Выбывшие (задержаны, погибли, ушли) — не в счёт; проверка документов — вернётся после неё.
    for (const c of [...p.members]) {
      const b = c.brain;
      const held = c.law.phase === 'ordered' || c.law.phase === 'checking';
      if (!c.alive || (c.law.phase !== 'none' && !held) || !(b instanceof CitizenBrain) || b.protest !== p) this.leave(c, null);
    }
    if (p.phase === 'gather') {
      if (now < p.at) return;
      const here = this.present(p);
      if (here.length < P.min && now < p.at + P.grace) return;
      if (here.length < P.min) {
        this.stats.fizzled++;
        if (here[0]) here[0].say(phrase(this.rng, here[0], P.lines.fizzle), now, 2.5);
        this.end(p, null);
        return;
      }
      p.phase = 'rally';
      p.rallyAt = now;
      this.stats.rallies++;
      this.stats.present += here.length;
      for (const c of here) adjustLoyalty(c, -P.loyalty.join, 'митинг', ctx.bus);
      ctx.law.log(`Митинг у трибуны на площади: ${here.length} чел., лозунги.`, 'world');
    }
    const here = this.present(p);
    if (!here.length && now - p.rallyAt > 10) {
      this.end(p, null);
      return;
    }
    if (ctx.war.code !== 'green' || ctx.war.curfew) {
      this.end(p, P.lines.leave);
      return;
    }
    // ВС видит сборище — вызов; ближе warn.reach — предупреждения.
    let warner: Character | null = null;
    let wd = Infinity;
    for (const c of ctx.entities.near(p.x, p.y, P.see)) {
      if (!c.alive || c.downed || c.faction !== 'cp' || !this.ctx.war.inCity(c.x, c.y)) continue;
      const sees = here.some((m) => Math.hypot(m.x - c.x, m.y - c.y) < P.see && lineOfSight(ctx.map, c.x, c.y, m.x, m.y));
      if (!sees) continue;
      if (!p.reported && !c.isPlayer) {
        p.reported = true;
        this.stats.reported++;
        ctx.radio?.report('protest', p.x, p.y, { reporter: c, what: 'сборище у трибуны' });
      }
      const d = Math.hypot(c.x - p.x, c.y - p.y);
      if (d < P.warn.reach && d < wd && !c.isPlayer) {
        wd = d;
        warner = c;
      }
    }
    if (warner && !p.cpAt) p.cpAt = now;
    if (warner && p.warned < P.warn.count && now >= p.nextWarn) this.warn(p, warner, here);
    // Последнее предупреждение прошло: держали «беспорядки» — конец; заводила ушёл — в розыск.
    if (p.riotEnd && now >= p.riotEnd) {
      const lead = p.instigator;
      if (lead.alive && lead.law.phase === 'none' && !lead.law.wanted) {
        ctx.law.declare(lead, 'riot');
        this.stats.declared++;
      }
      this.end(p, P.lines.leave);
      return;
    }
    // ВС так и не пришли — постояли и разошлись: выговорились.
    if (!p.cpAt && now - p.rallyAt > P.selfEnd) {
      this.stats.selfEnd++;
      for (const c of here) ctx.relations?.think(c, 'vented');
      this.end(p, P.lines.over);
    }
  }

  private warn(p: Protest, cp: Character, here: readonly Character[]): void {
    const { ctx } = this;
    const P = PROTESTS;
    const now = this.now;
    const L = P.lines.warn;
    cp.say(L[Math.min(p.warned, L.length - 1)], now, 3);
    p.warned++;
    p.nextWarn = now + P.warn.every;
    this.stats.warnings++;
    const pl = ctx.player;
    const plHere = !!pl && pl.alive && !FACTIONS[pl.faction].authority && Math.hypot(pl.x - p.x, pl.y - p.y) < P.radius * 1.6;
    if (plHere) ctx.bus.emit('log', { text: `ВС: «${L[Math.min(p.warned - 1, L.length - 1)]}» (${p.warned}/${P.warn.count})`, kind: 'system' });
    if (p.warned < P.warn.count) {
      for (const c of here) {
        if (c === p.instigator) continue;
        const ch = P.disperse * (1.3 - this.brave(c)) * (1 + 0.35 * (p.warned - 1));
        if (this.rng.chance(Math.min(0.95, ch))) {
          this.stats.dispersed++;
          this.leave(c, P.lines.leave, true);
        }
      }
      return;
    }
    // Последнее: кто остался — беспорядки (ВС задерживает), игрок в кругу — тоже.
    p.riotEnd = now + P.riotTime;
    for (const c of here) {
      if (!p.members.has(c)) continue;
      c.law.riotUntil = p.riotEnd;
      this.stats.rioters++;
      if (this.rng.chance(0.3)) c.say(phrase(this.rng, c, P.lines.stay), now, 2.2);
    }
    if (plHere && pl) {
      pl.law.riotUntil = p.riotEnd;
      ctx.bus.emit('log', { text: 'Вы остались на митинге после последнего предупреждения — ВС задержит за беспорядки.', kind: 'system' });
    }
  }

  /** Кровь на митинге: ВС убил участника (или рядом) — бунт, лояльность видевших падает. */
  private onDeath(victim: Character, killer: Character | null): void {
    const p = this.active;
    if (!this.enabled || !p || p.phase !== 'rally' || !killer || !FACTIONS[killer.faction].authority) return;
    if (!p.members.has(victim) && Math.hypot(victim.x - p.x, victim.y - p.y) > PROTESTS.radius * 2) return;
    this.stats.blood++;
    const P = PROTESTS;
    const now = this.now;
    for (const c of this.present(p)) {
      adjustLoyalty(c, -P.blood, 'кровь на митинге', this.ctx.bus);
      if (this.rng.chance(0.25)) c.say(phrase(this.rng, c, P.lines.blood), now, 2.2);
      if (!this.rng.chance(P.riot)) continue;
      const b = c.brain as CitizenBrain;
      this.leave(c, null);
      if (b.startRiot(c, { x: p.x, y: p.y }, now + PARTISANS.riot.time)) this.stats.riots++;
    }
  }

  // ───────────────────────────── тик ─────────────────────────────

  update(dt: number): void {
    if (!this.enabled) return;
    const p = this.active;
    if (p) this.rally(p);
    if ((this.scanLeft -= dt) > 0) return;
    this.scanLeft = PROTESTS.scan;
    this.scan();
  }
}
