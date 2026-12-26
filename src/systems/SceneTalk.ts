/** Описание — docs/street-scenes.md («Разговоры»). */
import type { Character } from '../entities/Character';
import type { Member, Scene, StreetScenes } from './StreetScenes';
import type { News } from './Talk';
import { SCENES } from '../config/streetScenes';
import { NICKNAMES, STREET_LINES, type TalkKind } from '../config/streetTalk';
import { FACTIONS } from '../config/factions';
import { apparentFaction } from '../entities/cover';
import { female, gendered, phrase } from './phrases';
import { scripts, type Script } from './streetScript';

export interface ChatRun {
  script: Script;
  cast: Member[];
  i: number;
  next: number;
  vars: Record<string, string>;
}

const near: Character[] = [];

/** Как зовут по-свойски: «Серёга», «Михалыч», «Ленка» — у каждого своё, всегда одно и то же. */
export function nickname(c: Character): string {
  const first = c.name.split(' ')[0];
  const l = NICKNAMES[first];
  return l ? l[Math.abs(c.pid) % l.length] : first;
}

/** Стража ли это на вид (переодетый — кем одет): перед ней притихают. */
const guard = (c: Character): boolean => c.alive && !c.downed && FACTIONS[apparentFaction(c)].authority;

/**
 * Разговоры сценок: компания в пределах слышимости играет беседу из библиотеки (config/streetTalk.ts) — роли раздаются тем, кто
 * стоит, реплики идут по очереди, на шутку ржут, стража подошла — притихли. Свежая новость города — тоже тема. Беседы не
 * повторяются, пока не прозвучат остальные.
 */
export class SceneTalk {
  readonly stats = { chats: 0, lines: 0, news: 0, cut: 0, hails: 0 };
  private readonly played = new Map<string, number>();
  /** Какие новости уже обсуждала каждая сценка. */
  private readonly told = new WeakMap<Scene, Set<number>>();
  private readonly later: { at: number; c: Character; text: string; time: number }[] = [];
  private watchAt = 0;
  private order = 0;

  constructor(private readonly scenes: StreetScenes) {}

  private get now(): number {
    return this.scenes.now;
  }

  inCast(s: Scene, m: Member): boolean {
    return !!s.chat && s.chat.cast.includes(m) && s.chat.i < s.chat.script.lines.length;
  }

  /** Беседа прервана: разошлись, увели. */
  cut(s: Scene): void {
    if (s.chat) this.stats.cut++;
    s.chat = null;
    s.speaker = s.listener = null;
  }

  /** Участник ушёл (или его увела стража): без него не договорить; остальные — вслед. */
  gone(m: Member): void {
    const s = m.scene;
    if (this.inCast(s, m)) this.cut(s);
    const { ctx, rng } = this.scenes;
    if (m.c.law.phase !== 'none' && s.members.length > 1 && this.scenes.near(s, SCENES.hear) && rng.chance(0.7)) {
      const o = s.members.find((q) => q !== m && q.there && q.c.fit);
      if (o) this.say(o, phrase(rng, o.c, STREET_LINES.taken, m.c).replace(/\{n\}/g, nickname(m.c)), ctx.law.now + rng.range(0.8, 1.8));
      s.nextChat = this.now + rng.range(4, 8);
    }
  }

  update(_dt: number): void {
    const now = this.now;
    const { scenes: S } = this;
    for (let i = this.later.length - 1; i >= 0; i--) {
      const l = this.later[i];
      if (now < l.at) continue;
      this.later.splice(i, 1);
      if (l.c.fit && S.memberOf(l.c)) l.c.say(l.text, now, l.time);
    }
    const watch = now >= this.watchAt;
    if (watch) this.watchAt = now + 0.25;
    for (const s of S.scenes) {
      if (watch) this.watch(s, now);
      if (s.chat) this.run(s, now);
      else if (!s.over && now >= s.nextChat && now > s.hushUntil) this.start(s, now);
    }
  }

  private say(m: Member, text: string, at = this.now, time = 2.4): void {
    if (at <= this.now) m.c.say(text, this.now, time);
    else this.later.push({ at, c: m.c, text, time });
  }

  /** Кто-то из компании отвечает через delay с (крикнули из окна): беседа подождёт. */
  answer(s: Scene, list: readonly string[], delay: number): void {
    const who = this.talkers(s);
    if (!who.length) return;
    const { rng } = this.scenes;
    const m = rng.pick(who);
    this.say(m, phrase(rng, m.c, list), this.now + delay, 2.4);
    if (s.chat) s.chat.next = Math.max(s.chat.next, this.now + delay + 2.6);
    else s.nextChat = Math.max(s.nextChat, this.now + delay + 3);
  }

  // ───────────────────────────── беседа ─────────────────────────────

  /** Кто может говорить: на месте, не спит, не отошёл. */
  private talkers(s: Scene): Member[] {
    return s.members.filter((m) => (m.there || m.goal >= 0 || m.lead) && !m.leak && m.pose !== 'nap' && m.c.fit && m.c.law.phase === 'none' && m.lost === 0);
  }

  private start(s: Scene, now: number): void {
    const { scenes: S } = this;
    const { rng } = S;
    if (!S.near(s, SCENES.hear)) {
      s.nextChat = now + 0.8;
      return;
    }
    const who = this.talkers(s);
    // Ещё собираются — подождать; спящий бормочет сам с собой.
    if (!who.length) {
      const nap = s.members.find((m) => m.pose === 'nap' && m.there);
      if (nap && rng.chance(0.5)) this.say(nap, phrase(rng, nap.c, STREET_LINES.sleep), now, 2.2);
      s.nextChat = now + rng.range(7, 16);
      return;
    }
    const news = who.length > 1 && s.kind !== 'quarrel' && s.kind !== 'guitar' && s.kind !== 'couple' && rng.chance(SCENES.news.chance) ? this.fresh(s, now) : null;
    const c = (news && this.pick(s, who, news)) ?? this.pick(s, who, null);
    if (!c) {
      s.nextChat = now + 3;
      return;
    }
    s.chat = { ...c, i: 0, next: now + SCENES.pace.first };
    this.stats.chats++;
    if (news && c.script.news) {
      this.stats.news++;
      let t = this.told.get(s);
      if (!t) this.told.set(s, (t = new Set()));
      t.add(news.id);
    }
    this.played.set(c.script.id, ++this.order);
  }

  /** Свежая новость, о которой тут ещё не говорили. */
  private fresh(s: Scene, now: number): News | null {
    const N = SCENES.news;
    const told = this.told.get(s);
    const l = this.scenes.ctx.talk.news.filter((n) => now - n.at < N.age && now - n.at > 4 && !told?.has(n.id) && (n.big || Math.hypot(n.x - s.x, n.y - s.y) < N.reach));
    return l.length ? this.scenes.rng.pick(l) : null;
  }

  /** Беседа к месту: по роду сценки (или о новости), по часу, по составу; из подходящих — что звучало давнее всех. */
  private pick(s: Scene, who: Member[], news: News | null): Pick<ChatRun, 'script' | 'cast' | 'vars'> | null {
    const { rng, ctx } = this.scenes;
    const h = ctx.routine.hour();
    const p = ctx.player;
    const cp = !!p && FACTIONS[apparentFaction(p)].authority;
    let kind: TalkKind = 'news';
    if (!news) {
      const W = Object.entries(s.def.talk) as [TalkKind, number][];
      let r = rng.range(0, W.reduce((a, [, w]) => a + w, 0));
      kind = (W.find(([, w]) => (r -= w) < 0) ?? W[0])[0];
      if (kind === 'stroll') kind = who.length > 1 ? (who.every((m) => female(m.c)) ? 'gossip' : who.every((m) => !female(m.c)) ? 'pals' : 'couple') : 'alone';
      if (kind === 'reel') kind = who.length > 1 ? 'bar' : 'alone';
      // Одни женщины — о своём, а не мужицкие байки.
      if ((kind === 'bar' || kind === 'pals' || kind === 'work') && who.length > 1 && who.every((m) => female(m.c))) kind = 'gossip';
    }
    const ok = scripts().filter((x) => {
      if (x.kind !== kind || x.roles > who.length) return false;
      if (news ? !x.news?.includes(news.kind) : x.news) return false;
      if (x.hours && !(x.hours[0] <= x.hours[1] ? h >= x.hours[0] && h < x.hours[1] : h >= x.hours[0] || h < x.hours[1])) return false;
      const F = x.flags;
      if (F.has('who') && !news?.who) return false;
      return !(F.has('yellow') && ctx.war.code !== 'yellow') && !(F.has('rain') && this.scenes.rain < 0.25) && !(F.has('cp') && !cp) && !(F.has('civ') && cp);
    });
    // Сперва не звучавшие, потом — самые давние; из первых — наугад.
    const at = (x: Script): number => this.played.get(x.id) ?? 0;
    ok.sort((a, b) => at(a) - at(b));
    const head = ok.filter((x) => at(x) === 0);
    const list = head.length ? head : ok.slice(0, Math.max(1, Math.ceil(ok.length / 3)));
    // Людей больше — беседа на побольше ролей.
    for (let t = 0; t < 6 && list.length; t++) {
      const x = list.splice(Math.max(this.biggest(list, rng.int(0, list.length - 1), rng.int(0, list.length - 1)), 0), 1)[0];
      const cast = this.cast(x, who);
      if (cast) return { script: x, cast, vars: this.vars(cast, news) };
    }
    return null;
  }

  private biggest(l: Script[], a: number, b: number): number {
    return l[a].roles >= l[b].roles ? a : b;
  }

  /** Раздать роли: сначала те, где важен пол; остальные — кому выпадет. */
  private cast(x: Script, who: Member[]): Member[] | null {
    const free = this.scenes.rng.shuffle([...who]);
    const out: Member[] = new Array(x.roles);
    for (const [roles, f] of [[x.women, true], [x.men, false]] as const) for (const r of roles) {
      const k = free.findIndex((m) => female(m.c) === f);
      if (k < 0) return null;
      out[r] = free.splice(k, 1)[0];
    }
    for (let r = 0; r < x.roles; r++) if (!out[r]) out[r] = free.pop()!;
    return out;
  }

  private vars(cast: Member[], news: News | null): Record<string, string> {
    const v: Record<string, string> = {};
    cast.forEach((m, k) => (v[`n${k}`] = nickname(m.c)));
    const g = this.scenes.ctx.gangs?.gangs ?? [];
    v.gang = news?.gang || (g.length ? this.scenes.rng.pick(g).def.name : 'местные');
    v.where = news?.where ?? '';
    v.who = news?.who || 'кого-то';
    return v;
  }

  private run(s: Scene, now: number): void {
    const r = s.chat!;
    if (now < r.next) return;
    const { rng } = this.scenes;
    if (r.i >= r.script.lines.length) {
      s.chat = null;
      s.speaker = s.listener = null;
      const P = SCENES.pause;
      s.nextChat = now + rng.range(P[0], P[1]) * (this.scenes.near(s, SCENES.hear * 0.6) ? 1 : SCENES.farMul);
      if (s.kind === 'quarrel' || s.kind === 'barpair') this.afterQuarrel(s, r);
      return;
    }
    const l = r.script.lines[r.i];
    const m = r.cast[l.who];
    if (!s.members.includes(m)) return this.cut(s);
    // Стража подошла или он говорит с игроком — реплика чуть позже.
    if (now < s.hushUntil || (m.c.speech && m.c.speech.until > now && s.speaker !== m)) {
      r.next = now + 0.3;
      return;
    }
    const before = s.speaker;
    const to = before && before !== m ? before : (r.cast[r.script.lines[r.i + 1]?.who ?? -1] ?? r.cast.find((o) => o !== m) ?? null);
    const said = gendered(l.text, m.c, to?.c ?? null).replace(/\{(\w+)\}/g, (_x, k: string) => r.vars[k] ?? '');
    // «на Заводской улице…» в начале реплики — с большой буквы.
    const text = said.charAt(0).toUpperCase() + said.slice(1);
    const P = SCENES.pace;
    const hold = Math.min(P.max, Math.max(P.min, P.base + P.perChar * text.length));
    if (before && before !== m && before.c.speech && before.c.speech.kind === 'say') before.c.speech.until = Math.min(before.c.speech.until, now + 0.15);
    m.c.say(text, now, hold + P.tail);
    this.stats.lines++;
    s.speaker = m;
    s.listener = to === m ? null : to;
    s.speakUntil = now + hold;
    if (to && to !== m) to.c.nodAt = now + 0.35;
    if (l.sip && m.bottle) {
      m.c.sipAt = now + hold * 0.5;
      this.scenes.sound('clink', m.c, 0.5);
    }
    if (l.laugh) this.laugh(s, m, now + hold * 0.75);
    this.noise(s);
    r.i++;
    r.next = now + hold;
  }

  /** Костяшка по столу — вместе с репликой. */
  private noise(s: Scene): void {
    if (s.kind === 'domino') this.scenes.sound('domino', s, 0.8);
  }

  /** Все ржут: смех слышно, один-двое — вслух. */
  private laugh(s: Scene, by: Member, at: number): void {
    const { rng } = this.scenes;
    let n = 0;
    for (const m of s.members) {
      if (m === by || !m.there || m.pose === 'nap') continue;
      m.c.nodAt = at + rng.range(0, 0.3);
      if (n < 2 && rng.chance(SCENES.laugh)) {
        n++;
        this.say(m, phrase(rng, m.c, STREET_LINES.laugh), at + rng.range(0.1, 0.5), 1.4);
      }
    }
    this.scenes.sound('laugh', s, 0.5 + 0.15 * s.members.length);
  }

  /** Поругались — бывает, и сцепились. */
  private afterQuarrel(s: Scene, r: ChatRun): void {
    const S = this.scenes;
    const B = S.ctx.brawls;
    const [a, b] = r.cast;
    s.until = Math.min(s.until, this.now + 6);
    if (!S.rng.chance(SCENES.brawl) || !B.enabled || !B.canBrawl(a.c) || !B.canBrawl(b.c)) return;
    if (B.start(a.c, b.c)) S.stats.brawls++;
  }

  // ───────────────────────────── стража и игрок рядом ─────────────────────────────

  /** Подошла стража — притихли; отошла — выдохнули. Кто встал рядом и смотрит — спросят, чего надо. */
  private watch(s: Scene, now: number): void {
    const H = SCENES.hush;
    const { scenes: S } = this;
    const { ctx, rng } = S;
    if (s.over || !S.near(s, SCENES.hear)) return;
    const who = this.talkers(s);
    if (!who.length) return;
    if (s.hushBy) {
      const d = Math.hypot(s.hushBy.x - s.x, s.hushBy.y - s.y);
      if (now < s.hushUntil && d < H.gone) return;
      const left = d >= H.gone || !guard(s.hushBy);
      s.hushBy = null;
      s.hushUntil = 0;
      if (who.length > 1) this.say(rng.pick(who), phrase(rng, null, left ? STREET_LINES.after : STREET_LINES.used), now, 2.2);
      s.nextChat = now + rng.range(2, 4);
      if (s.chat) s.chat.next = now + 2.4;
      return;
    }
    const p = ctx.player;
    if (now - s.hushAt > H.every && s.members.length > 1) {
      for (const c of ctx.entities.near(s.x, s.y, H.near + 24, near)) {
        if (!guard(c) || Math.hypot(c.x - s.x, c.y - s.y) > H.near + (s.members.length > 3 ? 14 : 4)) continue;
        s.hushAt = now;
        s.hushBy = c;
        s.hushUntil = now + rng.range(H.time[0], H.time[1]);
        S.stats.hushed++;
        this.say(rng.pick(who), phrase(rng, null, c.isPlayer && rng.chance(0.5) ? STREET_LINES.toCp : STREET_LINES.hush), now, 2);
        s.speaker = null;
        return;
      }
    }
    // Игрок встал рядом.
    if (p && p.alive && !p.downed && !s.chat && now - s.hailAt > 26 && p.moveSpeed < 6 && Math.hypot(p.x - s.x, p.y - s.y) < 56 && rng.chance(0.25)) {
      s.hailAt = now;
      const m = rng.pick(who);
      const f = apparentFaction(p);
      const hurt = p.health < p.maxHealth * 0.5;
      const armed = !!p.weapon && !FACTIONS[f].authority;
      const list = FACTIONS[f].authority ? STREET_LINES.toCp : hurt ? STREET_LINES.toHurt : armed ? STREET_LINES.toArmed : STREET_LINES.toCiv;
      this.say(m, phrase(rng, m.c, list, p), now, 2.6);
      m.glance = p;
      m.glanceUntil = now + 3;
      s.nextChat = now + rng.range(3, 6);
      this.stats.hails++;
    }
  }
}
