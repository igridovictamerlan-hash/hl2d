/** Первые шаги новичка: что сделать сейчас и где это. Описание — docs/ui.md. Хранит и рисует не сама (core/Game, ui/StepsPanel). */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import { FIRST_STEPS as F, type StepId } from '../config/firstSteps';

export interface StepView {
  /** Номер шага с единицы (сделано + 1) и всего; прощальная строка — n = 0. */
  n: number;
  total: number;
  text: string;
  how: string;
  /** Куда идти (метка), подпись метки. */
  at: Vec2 | null;
  mark: string;
}

/** Что помнит браузер: сделанные шаги; off — закрыто игроком или пройдено. */
export interface StepsSave {
  done: StepId[];
  off: boolean;
  /** Шаги бандита скрыты игроком. */
  gangOff?: boolean;
}

export function parseSteps(raw: string | null): StepsSave {
  try {
    const s = JSON.parse(raw ?? '') as Partial<StepsSave>;
    return { done: F.order.filter((id) => Array.isArray(s.done) && s.done.includes(id)), off: s.off === true, ...(s.gangOff === true ? { gangOff: true } : {}) };
  } catch {
    return { done: [], off: false };
  }
}

export class FirstSteps {
  view: StepView | null = null;
  /** Задаёт Game: сохранить прогресс. */
  onChange: (s: StepsSave) => void = () => {};
  private readonly done: Set<StepId>;
  private off: boolean;
  private cur: StepId | null = null;
  private wait = 0;
  private bye = 0;
  /** Бандит: карточка скрыта; номер шага на прошлой проверке (0 — не показывали). */
  private gangOff: boolean;
  private gangStep = 0;
  /** Сейчас на экране шаги бандита (крестик скрывает их, а не городские). */
  private inGang = false;

  constructor(private readonly ctx: AiContext, save: StepsSave = { done: [], off: false }) {
    this.done = new Set(save.done);
    this.off = save.off;
    this.gangOff = save.gangOff === true;
  }

  get save(): StepsSave {
    return { done: F.order.filter((id) => this.done.has(id)), off: this.off, ...(this.gangOff ? { gangOff: true } : {}) };
  }

  update(p: Character, dt: number): void {
    if (this.bye > 0 && (this.bye -= dt) <= 0) this.view = null;
    if ((this.wait -= dt) > 0) return;
    this.wait = F.every;
    // У бандита — свои шаги: очередь за пайком и доски ему не указ.
    const G = this.ctx.gangs?.player;
    const bandit = !!G?.gang && p.gang === G.gang.id;
    if (this.ctx.errands && bandit) this.ctx.errands.gentle = false;
    this.inGang = bandit;
    if (bandit) return this.bandit(p);
    this.gangStep = 0;
    // Только сошёл с автобуса — сперва въездной КПП (systems/EntryPlayer).
    const kpp = this.ctx.entry?.present ? this.ctx.entry.player.stepView() : null;
    if (kpp) {
      this.bye = 0;
      this.view = this.off ? null : kpp;
      return;
    }
    // Первое поручение новичка — обычная посылка: за контрабанду сажают.
    if (this.ctx.errands) this.ctx.errands.gentle = !this.off && !this.done.has('deliver');
    if (this.off) return;
    if (!F.factions.includes(p.faction) || !p.alive) {
      this.view = null;
      return;
    }
    let news = false;
    for (const id of F.order) {
      if (this.done.has(id) || !this.reached(id, p)) continue;
      this.done.add(id);
      // Отнёс — значит, и взял.
      if (id === 'deliver') this.done.add('board');
      news = true;
    }
    if (this.done.size >= F.order.length) {
      this.off = true;
      this.bye = F.farewell;
      this.view = { n: 0, total: F.order.length, text: F.done.text, how: F.done.how, at: null, mark: '' };
    } else this.view = this.show(p);
    if (news) this.onChange(this.save);
  }

  /** Шаги бандита: ступень помнит банда (systems/GangPlayer). */
  private bandit(p: Character): void {
    const { ctx } = this;
    const G = ctx.gangs.player;
    const g = G.gang!;
    const T = F.gang;
    const { stage } = G;
    if (this.gangOff || !p.alive) {
      this.view = null;
      return;
    }
    if (stage === 'own' && !G.gift) {
      // Ствол выбран при нас — прощальная строка; загрузили уже своим — молчим.
      if (this.gangStep) {
        this.bye = F.farewell;
        this.view = { n: 0, total: T.total, ...T.done, at: null, mark: '' };
      } else if (this.bye <= 0) this.view = null;
      this.gangStep = 0;
      return;
    }
    this.bye = 0;
    const { boss } = G;
    const lost = G.lost(p);
    const S = stage === 'own' ? T.gift : stage === 'dues' ? T.dues : lost ? T.lost : stage === 'parcel' ? T.parcel : stage === 'report' ? T.report : boss ? T.boss : T.away;
    const at = stage === 'own' || stage === 'dues' ? g.hq : stage === 'parcel' && !lost ? ctx.insurgency.market ?? null : G.meet;
    this.gangStep = stage === 'new' ? 1 : stage === 'own' ? 3 : 2;
    const put = (s: string): string => s.replace('{n}', String(G.owed)).replace('{name}', boss?.name ?? '').replace('{gang}', g.def.name);
    this.view = { n: this.gangStep, total: T.total, text: put(S.text), how: put(S.how), at, mark: at === g.hq ? T.gift.mark : S.mark };
  }

  /** Крестик на панели. */
  close(): void {
    if (this.inGang) {
      // Прощальную строку просто убираем: шаги и так пройдены.
      if (this.gangStep) this.gangOff = true;
      this.gangStep = 0;
      this.bye = 0;
      this.view = null;
      this.onChange(this.save);
      return;
    }
    this.off = true;
    this.bye = 0;
    this.view = null;
    this.onChange(this.save);
  }

  /** /шаги в чате: показать снова (пройденные — сначала). */
  reopen(): void {
    this.gangOff = false;
    if (this.done.size >= F.order.length) this.done.clear();
    this.off = false;
    this.bye = 0;
    this.cur = null;
    this.wait = 0;
    this.onChange(this.save);
  }

  private reached(id: StepId, p: Character): boolean {
    const { ctx } = this;
    if (id === 'talk') return (ctx.relations?.stats.talks ?? 0) > 0;
    if (id === 'ration') return ctx.economy.hasBeenServed(p);
    if (id === 'board') return !!ctx.errands?.active;
    if (id === 'deliver') return (ctx.errands?.stats.done ?? 0) > 0;
    const d = ctx.housing?.of(p);
    return !!d && ctx.housing.inside(d, p);
  }

  /** Можно ли заняться шагом сейчас: паёк — пока окно открыто, поручение — пока есть доски, дом — если он есть. */
  private ready(id: StepId, p: Character): boolean {
    const { ctx } = this;
    if (id === 'ration') return ctx.economy.open || !!(ctx.rations?.enabled && ctx.rations.soon);
    if (id === 'board' || id === 'deliver') return !!ctx.errands?.active || (ctx.street?.boards.length ?? 0) > 0;
    return id === 'home' ? !!ctx.housing?.of(p) : true;
  }

  private show(p: Character): StepView {
    const { ctx } = this;
    const left = F.order.filter((id) => !this.done.has(id));
    // Начатый шаг не бросаем: открылась раздача, пока несёте посылку, — посылка важнее.
    if (!this.cur || this.done.has(this.cur) || !this.ready(this.cur, p)) this.cur = left.find((id) => this.ready(id, p)) ?? left[0];
    const id = this.cur;
    const S = F.steps[id];
    const v: StepView = { n: this.done.size + 1, total: F.order.length, text: S.text, how: S.how, at: null, mark: S.mark };
    const a = ctx.errands?.active;
    const place = id === 'ration' ? ctx.economy.queue.indexOf(p) : -1;
    if (id === 'ration') v.at = place >= 0 ? ctx.economy.queueSlot(place) : ctx.economy.window;
    if (place >= 0) [v.how, v.mark] = [F.queued, F.queuedMark];
    else if (id === 'home') v.at = ctx.housing?.of(p)?.at ?? null;
    else if (id === 'deliver' && a) {
      v.at = a.to.at;
      v.how = S.how.replace('{name}', a.name).replace('{zone}', a.zone);
    } else if (id === 'board' || id === 'deliver') {
      v.at = this.nearestBoard(p);
      if (id === 'deliver') [v.how, v.mark] = [F.again, F.steps.board.mark];
    }
    return v;
  }

  private nearestBoard(p: Character): Vec2 | null {
    let best: Vec2 | null = null;
    let bestD = Infinity;
    for (const b of this.ctx.street?.boards ?? []) {
      const d = Math.hypot(b.stand.x - p.x, b.stand.y - p.y);
      if (d < bestD) [best, bestD] = [b.stand, d];
    }
    return best;
  }
}
