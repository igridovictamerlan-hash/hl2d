/** Описание системы — docs/suspicion.md («Осведомители»). */
import { about } from '../core/journal';
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import { INFORMANTS } from '../config/informants';
import { SUSPICION } from '../config/suspicion';
import { FACTIONS } from '../config/factions';
import { ITEMS } from '../config/items';
import { CitizenBrain } from '../ai/brains/CitizenBrain';
import { coverAuthority, displayName } from '../entities/cover';
import { adjustLoyalty } from './Loyalty';
import { whereOf } from '../world/places';

export type TipKind = 'armed' | 'rebel' | 'courier' | 'gang' | 'cargo';

/** Источник ВС: кто, позывной, откуда (лоялист или сделка), счёт наводок. */
export interface Source {
  c: Character;
  code: string;
  kind: 'loyal' | 'deal';
  since: number;
  tips: number;
  confirmed: number;
  misses: number;
  burned: boolean;
  nextFalse: number;
}

/** Наводка в пути (через связного) или переданная — ждёт исхода. */
interface Tip {
  src: Source;
  o: Character;
  kind: TipKind;
  due: number;
  fake: boolean;
  raided: boolean;
  at: number;
}

/** Приговор стукачу: какая банда исполняет, бить или убить, когда пробовать снова. */
interface Sentence {
  src: Source;
  gang: number;
  kill: boolean;
  next: number;
  until: number;
}

const near: Character[] = [];
const IN_CUSTODY = new Set(['cuffed', 'entering', 'jailed']);

/**
 * Осведомители. ВС узнавал о людях только от свидетеля преступления, своими глазами или по уликам. Теперь у Управы
 * есть сеть источников среди жителей:
 * - **вербовка**: лоялистов (по одному раз в recruit.every с) и задержанных в КПЗ — «подпишешь — выйдешь сегодня»;
 * - **глаза**: источник замечает ствол в руках, а у знакомых — личину подполья, свёрток, ствол в рюкзаке бойца банды;
 *   ночью — ящик на улице; незнакомого подпольщика — у люка;
 * - **через связного**: наводка доходит не сразу (срочная — быстрее) и ставит человека на примету (systems/Suspicion:
 *   узнают в лицо — стоп и обыск); опасного у себя дома — рейд (Response.raid);
 * - **исход**: нашли — источнику лояльность; пусто несколько раз подряд — списан; подписавший ради свободы иногда
 *   сдаёт невиновного;
 * - **стукача вычисляют**: банда или подполье, потерявшие своего по наводке, подозревают его знакомых-источников;
 *   набралось — приговор: банда идёт бить (второй раз или по заказу подполья — убить).
 */
export class Informants {
  enabled = INFORMANTS.enabled;
  readonly rng: Rng;
  readonly sources: Source[] = [];
  readonly stats = { recruited: 0, deals: 0, refused: 0, tips: 0, armed: 0, rebel: 0, courier: 0, gang: 0, cargo: 0, fake: 0, delivered: 0, raids: 0, confirmed: 0, misses: 0, dropped: 0, suspected: 0, sentenced: 0, beaten: 0, killed: 0 };
  private readonly bySrc = new Map<Character, Source>();
  private readonly tips: Tip[] = [];
  private readonly cool = new Map<Character, Map<Character, number>>();
  private readonly exposure = new Map<Source, number>();
  private readonly sentences: Sentence[] = [];
  private readonly beaten = new Set<Character>();
  private readonly jailedAt = new Map<Character, number>();
  private readonly offered = new Set<Character>();
  private recruitLeft = INFORMANTS.recruit.every;
  private watchLeft = 0;
  private dealLeft = 0;
  private nextRaid = -1e9;
  private codes = 0;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x1f0);
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  /** Источник ли (не раскрытый). */
  sourceOf(c: Character): Source | null {
    const s = this.bySrc.get(c);
    return s && !s.burned ? s : null;
  }

  /** Подозрение банды/подполья к источнику (0…). */
  exposureOf(c: Character): number {
    const s = this.bySrc.get(c);
    return s ? this.exposure.get(s) ?? 0 : 0;
  }

  /** Принять в сеть (вербовщик Управы или сделка в КПЗ; тесты). */
  enlist(c: Character, kind: Source['kind']): Source {
    const old = this.bySrc.get(c);
    if (old && !old.burned) return old;
    const names = INFORMANTS.codenames;
    const code = names[this.codes % names.length] + (this.codes >= names.length ? `-${Math.floor(this.codes / names.length) + 1}` : '');
    this.codes++;
    const s: Source = { c, code, kind, since: this.now, tips: 0, confirmed: 0, misses: 0, burned: false, nextFalse: this.now + INFORMANTS.falseEvery };
    this.sources.push(s);
    this.bySrc.set(c, s);
    if (kind === 'loyal') this.stats.recruited++;
    else this.stats.deals++;
    this.staffLog(INFORMANTS.lines.recruit[0].replace('{code}', code));
    return s;
  }

  /** Сеть источников — тайна Управы: в журнал — только игроку за ВС. */
  private staffLog(text: string): void {
    const p = this.ctx.player;
    if (p && FACTIONS[p.faction].authority) this.ctx.law.log(text, 'law');
  }

  private active(): Source[] {
    return this.sources.filter((s) => !s.burned && s.c.alive);
  }

  update(dt: number): void {
    if (!this.enabled) return;
    // Выбывшие источники — из сети.
    for (let i = this.sources.length - 1; i >= 0; i--) {
      const s = this.sources[i];
      if (!s.c.alive || s.burned) {
        if (!this.sentences.some((x) => x.src === s)) {
          this.sources.splice(i, 1);
          if (this.bySrc.get(s.c) === s) this.bySrc.delete(s.c);
        }
      }
    }
    this.recruitLeft -= dt;
    if (this.recruitLeft <= 0) {
      this.recruitLeft = INFORMANTS.recruit.every;
      this.recruitLoyal();
    }
    this.dealLeft -= dt;
    if (this.dealLeft <= 0) {
      this.dealLeft = 2;
      this.deals();
    }
    this.watchLeft -= dt;
    if (this.watchLeft <= 0) {
      this.watchLeft = INFORMANTS.watch.every;
      for (const s of this.active()) this.watch(s);
      this.fakes();
    }
    this.deliver();
    this.outcomes();
    this.sentence();
  }

  /** Лоялист с жильём, не из банды, не игрок — вербовщик предлагает; соглашается с шансом. */
  private recruitLoyal(): void {
    const R = INFORMANTS.recruit;
    if (this.active().length >= R.max) return;
    const pool = this.ctx.entities.list.filter(
      (c) => c.alive && !c.isPlayer && c.faction === 'citizen' && c.gang < 0 && c.home >= 0 && c.loyalty >= R.loyal && c.brain instanceof CitizenBrain && c.law.phase === 'none' && !this.sourceOf(c),
    );
    if (!pool.length) return;
    const c = this.rng.pick(pool);
    if (this.rng.chance(R.chance)) this.enlist(c, 'loyal');
  }

  /** Сделка в КПЗ: посидел after с — предложение; подписал — выходит сразу. */
  private deals(): void {
    const D = INFORMANTS.deal;
    const law = this.ctx.law;
    for (const [c] of this.jailedAt) if (c.law.phase !== 'jailed') {
      this.jailedAt.delete(c);
      this.offered.delete(c);
    }
    if (this.active().length >= INFORMANTS.recruit.max) return;
    for (const c of this.ctx.entities.list) {
      if (c.law.phase !== 'jailed' || c.isPlayer || !c.alive || (c.faction !== 'citizen' && c.faction !== 'cwu')) continue;
      const cell = law.cells[c.law.cell];
      if (!cell || cell.prison) continue;
      if (!this.jailedAt.has(c)) this.jailedAt.set(c, this.now);
      if (this.offered.has(c) || this.now - this.jailedAt.get(c)! < D.after || this.sourceOf(c)) continue;
      this.offered.add(c);
      const brave = this.ctx.relations?.persona(c).brave ?? 0.5;
      if (this.rng.chance(D.chance * (1 - brave * D.brave))) {
        c.say(this.rng.pick(INFORMANTS.lines.dealYes), this.now, 2.5);
        this.enlist(c, 'deal');
        c.law.jailUntil = this.now;
      } else {
        this.stats.refused++;
        c.say(this.rng.pick(INFORMANTS.lines.dealNo), this.now, 2.5);
      }
      return;
    }
  }

  private gun(o: Character): boolean {
    return o.inventory.slots.some((st) => ITEMS[st.id].kind === 'weapon');
  }

  /** Что источник видит вокруг: по каждому — не чаще watch.again с. */
  private watch(s: Source): void {
    const { ctx } = this;
    const c = s.c;
    if (!c.fit || c.law.phase !== 'none' || ctx.map.levelAt(c.x, c.y) !== 'city') return;
    const K = INFORMANTS.know;
    const W = INFORMANTS.watch;
    let cool = this.cool.get(c);
    if (!cool) this.cool.set(c, (cool = new Map()));
    const now = this.now;
    const night = ctx.routine.night;
    for (const o of ctx.entities.near(c.x, c.y, W.sight, near)) {
      if (o === c || !o.alive || o.downed || FACTIONS[o.faction].authority || o.faction === 'vort' || coverAuthority(o) || o.law.phase !== 'none') continue;
      if ((cool.get(o) ?? -1e9) > now) continue;
      if (this.sourceOf(o)) continue;
      if (!ctx.law.canSee(c, o)) continue;
      const knows = !!ctx.relations?.knows(c, o);
      let kind: TipKind | null = null;
      let roll = 0;
      if (o.weapon && !o.hostile) {
        kind = 'armed';
        roll = 1;
      } else if (o.faction === 'rebel' && o.disguised) {
        const hatch = ctx.map.hatches.some((h) => Math.hypot(h.city.x - o.x, h.city.y - o.y) < K.hatch);
        if (knows || hatch) {
          kind = 'rebel';
          roll = knows ? K.rebel : K.hatchSeen;
        }
      } else if (knows && o.inventory.has('parcel_x')) {
        kind = 'courier';
        roll = K.courier;
      } else if (knows && o.gang >= 0 && o.gang !== c.gang && this.gun(o)) {
        kind = 'gang';
        roll = K.gang;
      } else if (knows && o.gang >= 0 && o.gang === c.gang && this.gun(o)) {
        // Свои же: подписавший из банды сдаёт братву реже.
        kind = 'gang';
        roll = K.gang * 0.5;
      } else if (o.carrying && night && ctx.war.outdoors(o) && !(o.profession && SUSPICION.carriers.includes(o.profession) && ctx.routine.onShift(o))) {
        kind = 'cargo';
        roll = K.cargo;
      }
      if (!kind) continue;
      // Решил (сказать или промолчать) — по нему не раньше again с.
      cool.set(o, now + W.again);
      if (!this.rng.chance(roll)) continue;
      this.queue(s, o, kind, false);
    }
  }

  private queue(s: Source, o: Character, kind: TipKind, fake: boolean): void {
    const urgent = kind === 'armed' || kind === 'rebel';
    const [a, b] = urgent ? INFORMANTS.urgent : INFORMANTS.meet;
    this.tips.push({ src: s, o, kind, due: this.now + this.rng.range(a, b), fake, raided: false, at: -1 });
    this.stats.tips++;
    this.stats[kind]++;
    if (fake) this.stats.fake++;
  }

  /** Подписавший ради свободы отчитывается: иногда сдаёт невиновного знакомого («носит посылки»). */
  private fakes(): void {
    const now = this.now;
    for (const s of this.active()) {
      if (s.kind !== 'deal' || now < s.nextFalse) continue;
      s.nextFalse = now + INFORMANTS.falseEvery;
      if (!this.rng.chance(INFORMANTS.false)) continue;
      const pool = (this.ctx.relations?.circle(s.c, 'friends', false) ?? []).filter((o) => o.alive && o.law.phase === 'none' && !o.isPlayer && !FACTIONS[o.faction].authority);
      if (!pool.length) continue;
      this.queue(s, this.rng.pick(pool), 'courier', true);
    }
  }

  /** Наводки, дошедшие через связного: на примету, опасного дома — рейд, ствол на улице — тревога. */
  private deliver(): void {
    const { ctx } = this;
    const now = this.now;
    for (const t of this.tips) {
      if (t.at >= 0 || now < t.due) continue;
      t.at = now;
      const o = t.o;
      if (!t.src.c.alive || t.src.burned || !o.alive || o.law.phase !== 'none') continue;
      this.stats.delivered++;
      t.src.tips++;
      const where = whereOf(ctx.map.zoneAtWorld(o.x, o.y));
      ctx.radio?.announce(INFORMANTS.lines.tip[t.kind].replace('{code}', t.src.code).replace('{who}', displayName(o)).replace('{where}', where), 2);
      // Подпольщик под личиной — не брать, а вести (systems/Surveillance): выйти на ячейку.
      if (t.kind === 'rebel' && ctx.surveillance?.open(o, 'источник')) continue;
      if (ctx.suspicion?.enabled) ctx.suspicion.flag(o, t.kind);
      const dangerous = ctx.combat.maxRange(o) > 0 || (o.faction === 'rebel' && o.disguised);
      // Штаб (systems/Command): опасного — в план рейда (дома и спящим, когда группа свободна), а не сразу.
      const cmd = ctx.command?.enabled && ctx.response?.enabled ? ctx.command : null;
      // Ствол в руках на улице — тревога сейчас, как и без штаба.
      if (cmd && INFORMANTS.raidKinds.includes(t.kind) && dangerous && !(t.kind === 'armed' && o.weapon && !ctx.command!.atHome(o))) {
        if (cmd.planRaid(o, o.faction === 'rebel' ? 'rebel' : o.gang >= 0 ? 'gang' : 'armed', null)) {
          t.raided = true;
          this.stats.raids++;
        }
      } else if (INFORMANTS.raidKinds.includes(t.kind) && dangerous && now >= this.nextRaid && ctx.response?.enabled && ctx.response.raid(o)) {
        this.nextRaid = now + INFORMANTS.raidEvery;
        t.raided = true;
        this.stats.raids++;
        ctx.radio?.announce(INFORMANTS.lines.raid.replace('{where}', where), 3);
      } else if (t.kind === 'armed' && o.weapon) ctx.war.raiseAlarm(o.x, o.y, 'наводка: вооружённый', false, { kind: 'tip', suspect: o });
    }
    // Исход ждут credit с.
    for (let i = this.tips.length - 1; i >= 0; i--) {
      const t = this.tips[i];
      if ((t.at >= 0 && now - t.at > INFORMANTS.credit) || (t.at >= 0 && !t.src.c.alive)) this.tips.splice(i, 1);
    }
  }

  /** Проверка по наводке кончилась (Suspicion): нашли — подтвердилась; пусто — промах источника. */
  checked(o: Character, tip: boolean, found: boolean): void {
    if (!tip) return;
    const t = this.tips.find((x) => x.o === o && x.at >= 0);
    if (!t) return;
    if (found) return; // засчитают по задержанию (outcomes)
    this.tips.splice(this.tips.indexOf(t), 1);
    const s = t.src;
    s.misses++;
    this.stats.misses++;
    if (s.misses >= INFORMANTS.miss && !s.burned) {
      s.burned = true;
      this.stats.dropped++;
      this.staffLog(INFORMANTS.lines.unreliable.replace('{code}', s.code));
    }
  }

  /** Взят по наводке (задержан; убит на рейде) — источнику лояльность, а банде или подполью — повод искать стукача. */
  private outcomes(): void {
    for (let i = this.tips.length - 1; i >= 0; i--) {
      const t = this.tips[i];
      if (t.at < 0) continue;
      const o = t.o;
      const taken = IN_CUSTODY.has(o.law.phase) || (!o.alive && t.raided);
      if (!taken) continue;
      this.tips.splice(i, 1);
      const s = t.src;
      s.confirmed++;
      s.misses = 0;
      this.stats.confirmed++;
      adjustLoyalty(s.c, INFORMANTS.reward, 'наводка подтвердилась', this.ctx.bus);
      this.suspect(s, o);
    }
  }

  /** Свой взят по наводке: банда (или подполье) подозревает источник; набралось — приговор. */
  private suspect(s: Source, o: Character): void {
    const gang = o.gang >= 0 ? o.gang : o.faction === 'rebel' ? -2 : -1;
    if (gang === -1 || s.burned) return;
    const E = INFORMANTS.expose;
    const knows = !!this.ctx.relations?.knows(o, s.c) || (o.gang >= 0 && o.gang === s.c.gang);
    const v = (this.exposure.get(s) ?? 0) + E.tip * (knows ? E.knows : 1);
    this.exposure.set(s, v);
    this.stats.suspected++;
    if (v < E.over || this.sentences.some((x) => x.src === s)) return;
    // Подполье своих рук не марает: заказ через банду (района источника, иначе любую).
    const gangs = this.ctx.gangs?.gangs ?? [];
    let g = gang >= 0 ? gang : -1;
    if (g < 0) {
      const z = this.ctx.map.zoneAtWorld(s.c.x, s.c.y)?.id ?? -1;
      g = this.ctx.gangs?.turfOf(z)?.id ?? (gangs.length ? this.rng.pick(gangs).id : -1);
    }
    if (g < 0) return;
    const P = INFORMANTS.punish;
    this.sentences.push({ src: s, gang: g, kill: gang === -2 || this.beaten.has(s.c), next: this.now, until: this.now + P.ttl });
    this.stats.sentenced++;
  }

  /** Приговоры: банда посылает бойцов (нет свободных — позже). */
  private sentence(): void {
    const now = this.now;
    const P = INFORMANTS.punish;
    for (let i = this.sentences.length - 1; i >= 0; i--) {
      const x = this.sentences[i];
      const c = x.src.c;
      if (!c.alive || now > x.until) {
        this.sentences.splice(i, 1);
        continue;
      }
      if (now < x.next) continue;
      x.next = now + P.retry;
      if (c.law.phase !== 'none' || c.isPlayer || this.ctx.map.levelAt(c.x, c.y) !== 'city') continue;
      const g = this.ctx.gangs?.gangs[x.gang];
      if (!g) {
        this.sentences.splice(i, 1);
        continue;
      }
      const team = this.ctx.gangs.punish(g, c, x.kill);
      if (!team.length) continue;
      this.sentences.splice(i, 1);
      this.ctx.bus.emit('log', { text: INFORMANTS.lines.gangCall.replace('{gang}', g.def.name), kind: 'world', ...(this.ctx.player?.gang === g.id ? { you: true } : about(team[0])) });
    }
  }

  /** Банда дошла до стукача (GangOpBrain 'punish'): раскрыт; побили — запомнят (второй раз убьют). */
  punished(c: Character, kill: boolean): void {
    const s = this.bySrc.get(c);
    if (s && !s.burned) {
      s.burned = true;
      this.staffLog(INFORMANTS.lines.burned.replace('{code}', s.code));
    }
    if (kill) this.stats.killed++;
    else {
      this.stats.beaten++;
      this.beaten.add(c);
    }
  }
}
