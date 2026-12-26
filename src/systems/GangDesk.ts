/** Окно банды для принятого в неё игрока: дела, общак, люди, район, делёж. Описание — docs/city-life.md «Окно банды». */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Gang, GangSystem } from './Gangs';
import type { GangView } from './GangPlayer';
import { GangOpBrain } from '../ai/brains/GangOpBrain';
import { fmt } from './GangLand';
import { RANK } from './GangRanks';
import { inCustody } from './CombatSystem';
import { GANG_DESK as D, GANG_JOBS as J, GANG_LAND as L, GANG_RANKS as R, type GangCourse } from '../config/gangWar';

export type GangTab = 'jobs' | 'stash' | 'people' | 'land';
type Act = GangView['acts'][number];
type Reply = { close?: boolean; err?: string; note?: string };

const TABS: readonly GangTab[] = ['jobs', 'stash', 'people', 'land'];
const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Логика окна: что показать и что сделать. Рисует ui/GangPanel, вкладку «Общак» заполняет GangPlayer. */
export class GangDesk {
  tab: GangTab = 'stash';

  constructor(private readonly ctx: AiContext, private readonly gangs: GangSystem) {}

  /** Решение, которое сейчас важнее вкладок: жертва умоляет или пора делить добычу. */
  urgent(): 'beg' | 'split' | null {
    if (this.gangs.street.begging) return 'beg';
    return this.gangs.jobs.due ? 'split' : null;
  }

  private act(act: string, label: string, off = false): Act {
    return { act, label, off };
  }

  view(p: Character, v: GangView): void {
    const what = this.urgent();
    if (what === 'beg') return this.beg(v);
    if (what === 'split') return this.split(v);
    v.tabs = TABS.map((t) => ({ act: `tab:${t}`, label: D.tabs[t], on: t === this.tab }));
    v.title = D.title[this.tab];
    const { player } = this.gangs;
    const g = player.gang!;
    v.head = `${R.list[player.rank].name} · вес ${player.weight} · у вас ${p.money} ток. · в общаке ${g.bank}`;
    v.rows = [];
    v.acts = [];
    if (this.tab === 'jobs') this.jobs(v);
    else if (this.tab === 'people') this.people(p, g, v);
    else if (this.tab === 'land') this.land(g, v);
    if (player.debt > 0 && this.tab !== 'land') {
      v.text = fmt(D.text.debt, { n: player.debt });
      v.acts = [this.act('debt', fmt(D.act.debt, { n: Math.min(player.debt, p.money) }), p.money <= 0)];
    }
  }

  private beg(v: GangView): void {
    const c = this.gangs.street.begging!;
    v.title = D.title.beg;
    v.head = c.name;
    v.text = fmt(D.text.beg, { name: c.name });
    v.rows = [];
    v.acts = [this.act('victim:rob', D.act.rob), this.act('victim:half', D.act.half), this.act('victim:mercy', D.act.mercy)];
  }

  private split(v: GangView): void {
    const { jobs, player } = this.gangs;
    const s = jobs.shares();
    v.title = D.title.split;
    v.head = `В общаке ${player.gang!.bank} ток.`;
    v.rows = [];
    if (s.loot <= 0) {
      v.text = fmt(D.text.report, { n: s.wage });
      v.acts = [this.act('split:honest', D.act.report)];
      return;
    }
    v.text = fmt(player.isBoss ? D.text.splitBoss : D.text.split, { n: s.loot, cut: s.cut });
    v.acts = [this.act('split:honest', fmt(D.act.all, { n: s.cut })), this.act('split:hide', fmt(player.isBoss ? D.act.keep : D.act.hide, { n: player.isBoss ? s.cut + s.hide : s.hide }))];
  }

  private jobs(v: GangView): void {
    const { jobs, player } = this.gangs;
    const a = jobs.active;
    v.text = player.rank < RANK.fighter ? D.text.jobs0 : D.text.jobs;
    if (a) {
      v.text = fmt(D.text.active, { what: jobs.nameOf(a.kind, a.stops[0] ?? null) });
      v.acts = [this.act('drop', D.act.drop)];
      return;
    }
    const list = jobs.offers();
    if (!list.length) v.text = D.text.none;
    for (const o of list) {
      const acts: Act[] = [];
      const add = (how: 'follow' | 'lead' | 'send', label: string): void => void acts.push(this.act(`job:${how}:${o.id}`, label, !!jobs.refusal(o, how)));
      if (o.op) add('follow', D.act.join);
      else {
        if (o.kind !== 'patrol') add('follow', D.act.follow);
        // Дозор — дело для себя: шестёрка обходит район без людей.
        if (o.kind === 'patrol' || player.rank >= RANK.fighter) acts.push(this.act(`job:lead:${o.id}`, o.kind === 'patrol' && player.rank < RANK.fighter ? 'Обойду' : D.act.lead, !!jobs.refusal(o, 'lead')));
        if (o.kind !== 'patrol' && player.rank >= RANK.brigadier) add('send', D.act.send);
      }
      v.rows.push({ name: o.name, desc: o.desc, acts });
    }
    if (player.isBoss) v.acts = (Object.keys(J.courses) as GangCourse[]).filter((k) => k !== player.course).map((k) => this.act(`course:${k}`, `Курс: ${J.courses[k].toLowerCase()}`));
    if (player.isBoss) v.text = `Курс банды — «${J.courses[player.course].toLowerCase()}». ${v.text}`;
  }

  private state(c: Character): string {
    const S = D.state;
    if (c.law.phase === 'jailed') return Number.isFinite(c.law.jailUntil) ? S.jail.replace('{t}', clock(Math.max(0, c.law.jailUntil - this.ctx.law.now))) : S.prison;
    if (inCustody(c)) return S.cuffed;
    if (c.downed || c.health < c.maxHealth * 0.4) return S.hurt;
    if (this.ctx.hands?.of(c)) return S.hand;
    if (c.brain instanceof GangOpBrain) return S.op;
    return c.profession === 'gang_boss' ? S.boss : S.free;
  }

  private people(p: Character, g: Gang, v: GangView): void {
    const { player, ranks, street, jobs } = this.gangs;
    const next = player.isBoss || player.rank >= RANK.brigadier ? null : R.list[player.rank + 1];
    v.text = fmt(D.text.people, { w: player.weight, next: next ? fmt(D.text.next, { rank: next.short, n: next.need }) : '', perk: R.perks[player.rank][0].toUpperCase() + R.perks[player.rank].slice(1) });
    if (player.canClaim) {
      v.text = ranks.vacant.has(g) ? D.text.vacant : D.text.vote;
      v.acts = [this.act('claim', ranks.vacant.has(g) ? D.act.claim : D.act.vote)];
    }
    const own = J.own[player.rank];
    for (const c of this.gangs.members(g).sort((a, b) => b.gangRank - a.gangRank || a.id - b.id)) {
      if (c === p) continue;
      const acts: Act[] = [];
      const n = street.bailOf(c);
      if (n) {
        acts.push(this.act(`bail:${c.id}`, fmt(D.act.bail, { n }), p.money < n));
        if (player.rank >= RANK.brigadier) acts.push(this.act(`bailBank:${c.id}`, fmt(D.act.bailBank, { n }), g.bank < n));
      } else if (jobs.guards.includes(c)) acts.push(this.act(`free:${c.id}`, D.act.free));
      else if (own > jobs.guards.length && this.gangs.free(g).includes(c)) acts.push(this.act(`own:${c.id}`, D.act.own));
      v.rows.push({ name: c.name, desc: `${R.list[Math.max(0, c.gangRank)].name} · ${this.state(c)}`, acts });
    }
  }

  private land(g: Gang, v: GangView): void {
    const { land, player } = this.gangs;
    const q = land.held(g, 'quarter');
    const shops = land.held(g, 'shop');
    v.text = fmt(D.text.land, { q: q.length, s: shops.length });
    if (g.paidOff > this.gangs.now) v.text += ` ${fmt(D.text.paid, { t: clock(g.paidOff - this.gangs.now) })}`;
    if (player.rank >= RANK.brigadier) v.acts.push(this.act('payoff', fmt(D.act.payoff, { n: L.payoff.price }), g.bank < L.payoff.price || g.paidOff > this.gangs.now));
    if (player.isBoss) v.acts.push(this.act('draw', fmt(D.act.draw, { n: J.draw.sum }), g.bank < J.draw.sum + J.draw.keep));
    for (const p of land.points.filter((o) => o.kind === 'quarter').sort((a, b) => Number(b.owner === g.id) - Number(a.owner === g.id) || a.id - b.id)) {
      const own = land.gangOf(p);
      const f = land.fearOf(p);
      const Q = D.quarter;
      const around = land.points.filter((o) => o.quarter === p);
      const ours = around.filter((o) => o.owner === g.id).length;
      const theirs = around.filter((o) => o.owner >= 0 && o.owner !== g.id).length;
      const count = [ours ? fmt(Q.ours, { n: ours }) : '', theirs ? fmt(Q.theirs, { n: theirs }) : ''].filter(Boolean).join(', ');
      const s = land.siegeOf(p);
      v.rows.push({
        name: p.name,
        desc: `${own ? fmt(p.home >= 0 ? Q.home : Q.gang, { g: own.def.name }) : Q.free} · ${fmt(Q.shops, { n: around.length })}${count ? ` (${count})` : ''}${own === g ? ` · ${D.fear[Math.min(3, Math.floor(f / 25))]}` : ''}${s ? ` · ${fmt(Q.siege, { g: s.by.def.name })}` : ''}`,
        acts: [],
        color: own?.def.color ?? D.color.free,
      });
    }
  }

  /** Ответ на кнопку; null — не наша. */
  reply(p: Character, a: string): Reply | null {
    const { gangs } = this;
    const { player, jobs, street } = gangs;
    const [what, arg, id] = a.split(':');
    const g = player.gang!;
    const who = (): Character | undefined => gangs.members(g).find((c) => c.id === Number(arg));
    const note = (text: string | null): Reply => {
      if (text) this.ctx.bus.emit('log', { text, kind: 'system' });
      return text ? { note: text } : {};
    };
    const err = (text: string | null): Reply => (text ? { err: text } : {});
    switch (what) {
      case 'tab':
        if (TABS.includes(arg as GangTab)) this.tab = arg as GangTab;
        return {};
      case 'victim':
        note(street.answer(p, arg as 'rob' | 'half' | 'mercy'));
        return { close: true };
      case 'split':
        return jobs.due ? note(jobs.settle(p, arg === 'hide')) : {};
      case 'job': {
        const why = jobs.take(p, id, arg as 'follow' | 'lead' | 'send');
        return why ? { err: why } : arg === 'send' ? {} : { close: true };
      }
      case 'drop':
        jobs.drop();
        return {};
      case 'debt':
        player.payDebt(p);
        return {};
      case 'course':
        if (player.isBoss && arg in J.course) player.course = arg as GangCourse;
        return {};
      case 'bail':
      case 'bailBank': {
        const c = who();
        if (!c || (what === 'bailBank' && player.rank < RANK.brigadier)) return {};
        return note(street.bail(p, c, what === 'bailBank'));
      }
      case 'own': {
        const c = who();
        return c ? err(jobs.call(p, c)) : {};
      }
      case 'free': {
        const c = who();
        if (c) jobs.letGo(c);
        return {};
      }
      case 'claim':
        return player.claim(p) ? {} : { err: J.err.rank };
      case 'payoff': {
        if (player.rank < RANK.brigadier || g.bank < L.payoff.price || g.paidOff > gangs.now) return {};
        const cop = this.ctx.entities.list.find((c) => c.alive && c.faction === 'cp' && !c.isPlayer && !c.cadet);
        if (!cop) return { err: J.err.gone };
        this.ctx.ledger.pay(gangs.purse(g), cop, L.payoff.price, 'bribe');
        g.paidOff = gangs.now + L.payoff.time;
        return {};
      }
      case 'draw':
        if (!player.isBoss || g.bank < J.draw.sum + J.draw.keep) return { err: J.err.poor };
        this.ctx.ledger.pay(gangs.purse(g), p, J.draw.sum, 'gangWage');
        player.gain(p, J.draw.weight);
        return {};
      default:
        return null;
    }
  }
}
