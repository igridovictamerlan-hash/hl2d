/** Описание системы — docs/code7.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import { CODE7 } from '../config/codeSeven';
import { FACTIONS } from '../config/factions';
import { CpBrain } from '../ai/brains/CpBrain';
import { OtaBrain } from '../ai/brains/OtaBrain';
import { whereOf } from '../world/places';
import { fmt } from './Radio';
import { coverAuthority } from '../entities/cover';

/** Код 7: где убит ВС, когда, сколько раз рядом. */
interface Down {
  x: number;
  y: number;
  t: number;
  n: number;
}

/** Вызов «всем постам» — не происшествие рации (Radio ищет вызовы по id, −3 ни с чем не совпадёт). */
const CODE7_CALL = -3;

const near: Character[] = [];

/**
 * «Код 7: всем постам». Убит сотрудник ВС в городе (не КПП, не пустошь, не красный код) — Надзор теряет биосигнал и
 * поднимает всё сразу, не дожидаясь, пока тело найдут:
 * - участок улицы краснеет (Sectors), патрули рядом прочёсывают; код города прежний (без секторов — жёлтый);
 * - убийца — враг (`hostile`, розыск «нападение на Протекторат») и помечен: операции ВС (Response) ведут и игрока, и
 *   повстанца, группа реагирования выезжает сразу;
 * - квартал — на высшую ступень (Escalation: посты на выходах, проверки всех, комендантский час);
 * - поиск с перекрытием улиц от места, где убийцу видел погибший (Search);
 * - все свободные патрульные рядом — бегом к месту.
 * Второе убийство рядом за короткое время — только метка и подмога (всё уже поднято).
 */
export class CodeSeven {
  enabled = CODE7.enabled;
  readonly rng: Rng;
  readonly stats = { down: 0, merged: 0, yellow: 0, ops: 0, searches: 0, rallied: 0, marked: 0, challenged: 0, passed: 0, exposed: 0, byNumber: 0, fled: 0, ladder: 0, legion: 0 };
  /** Этап Б: номера погибших ВС (имя на форме) → когда объявлен. */
  private readonly dead = new Map<string, number>();
  /** Раскрытые ряженые → до какого времени форма ВС их не прячет. */
  private readonly burned = new Map<Character, number>();
  /** Кто кого уже спрашивал (id юнита:id человека) → когда. */
  private readonly asked = new Map<string, number>();
  /** Идущие вопросы «номер, подразделение?». */
  private readonly challenges: { unit: Character; d: Character; at: number }[] = [];
  private scanLeft = 0;
  /** Места, куда созвать всех свободных (rally → update). */
  private readonly pending: { x: number; y: number }[] = [];
  private readonly downs: Down[] = [];
  /** Убийца ВС → до какого времени помечен. */
  private readonly marks = new Map<Character, number>();
  /** Этап В: убийца → времена его убийств ВС. */
  private readonly kills = new Map<Character, number[]>();
  /** Этап В: идущая зачистка — ступень, убийца, место, до какого времени, бойцы Легиона. */
  hunt: { level: number; killer: Character | null; x: number; y: number; where: string; until: number; ota: Set<Character> } | null = null;

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0xc0de7);
    ctx.combat.deathListeners.push((c, killer) => this.onDeath(c, killer));
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  /** Помечен ли как убийца ВС (операции ВС ведут его, даже игрока и повстанца). */
  marked(c: Character): boolean {
    if (!this.enabled) return false;
    const u = this.marks.get(c);
    if (u === undefined) return false;
    if (u > this.now && c.alive) return true;
    this.marks.delete(c);
    return false;
  }

  /** Розыск снят или новый персонаж: метки убийцы ВС, счёта убитых и «горелой» формы на нём нет. */
  forget(c: Character): void {
    this.marks.delete(c);
    this.kills.delete(c);
    this.burned.delete(c);
    if (this.hunt?.killer === c) this.hunt.killer = null;
    for (let i = this.challenges.length - 1; i >= 0; i--) if (this.challenges[i].d === c) this.challenges.splice(i, 1);
  }

  private onDeath(c: Character, killer: Character | null): void {
    const ctx = this.ctx;
    if (!this.enabled || c.faction !== 'cp' || ctx.war.code === 'red' || !ctx.war.inCity(c.x, c.y)) return;
    // Этап Б: номер погибшего — в эфир (кто увидит его на чужом — задержит).
    this.dead.set(c.name, this.now);
    ctx.radio?.announce(fmt(this.rng.pick(CODE7.lines.deadRadio), { name: c.name }), 2);
    if (killer && (killer === c || FACTIONS[killer.faction].authority)) return;
    const now = this.now;
    this.stats.down++;
    // Убийца — враг Протектората: розыск, огонь на поражение, метка для операций.
    let byKiller = 1;
    if (killer && killer.alive) {
      killer.hostile = true;
      ctx.law.declare(killer, 'attackCp');
      this.marks.set(killer, now + CODE7.mark);
      this.stats.marked++;
      const list = (this.kills.get(killer) ?? []).filter((t) => now - t < CODE7.ladder.window);
      list.push(now);
      this.kills.set(killer, list);
      byKiller = list.length;
    }
    const zone = ctx.map.zoneAtWorld(c.x, c.y);
    const vars = { name: c.name, where: whereOf(zone) };
    const same = this.downs.find((d) => now - d.t < CODE7.window && Math.hypot(d.x - c.x, d.y - c.y) < CODE7.merge);
    if (same) {
      same.n++;
      same.t = now;
      this.stats.merged++;
      if (killer?.alive) this.track(killer, c);
      this.rally(c.x, c.y);
      ctx.radio?.announce(fmt(this.rng.pick(CODE7.lines.again), vars), 3);
      this.escalate(Math.max(byKiller, same.n), c.x, c.y, killer);
      return;
    }
    if (byKiller >= 2) this.escalate(byKiller, c.x, c.y, killer);
    this.downs.push({ x: c.x, y: c.y, t: now, n: 1 });
    while (this.downs.length && now - this.downs[0].t > CODE7.window * 4) this.downs.shift();
    // Точка тревоги сразу (в эфир — свой «код 7» ниже; «потеря биосигнала» уже ушла от Radio). Код города не меняется:
    // красится участок улицы (Sectors.onDeath), ответ — на месте. Без секторов — код жёлтый на весь город, как раньше.
    const wide = !ctx.sectors?.enabled;
    if (wide && ctx.war.code === 'green') this.stats.yellow++;
    ctx.war.raiseAlarm(c.x, c.y, `потеря биосигнала ${c.name}`, wide, { kind: 'officerDown', victim: c, suspect: killer, radio: false });
    ctx.radio?.announce(fmt(this.rng.pick(CODE7.lines.radio), vars), 4);
    // Квартал — на высшую ступень.
    ctx.escalation?.officerDown(c.x, c.y);
    if (killer?.alive) this.track(killer, c);
    // Все свободные рядом — бегом к месту (после операции и поиска: те набирают своих первыми).
    this.rally(c.x, c.y);
  }

  // ───────────────────────────── этап В: не остановили — хуже ─────────────────────────────

  /** Ступень 2+: Легион на зачистку, соседние кварталы — на высшую ступень; выше прежней — объявить. */
  private escalate(level: number, x: number, y: number, killer: Character | null): void {
    const ctx = this.ctx;
    const L = CODE7.ladder;
    const lv = Math.min(3, level);
    if (lv < 2) return;
    const now = this.now;
    const h = this.hunt;
    const where = whereOf(ctx.map.zoneAtWorld(x, y));
    if (h && h.level >= lv) {
      h.until = now + L.hold;
      if (killer?.alive) h.killer = killer;
      return;
    }
    this.stats.ladder = Math.max(this.stats.ladder, lv);
    const hunt = h ?? { level: lv, killer, x, y, where, until: now + L.hold, ota: new Set<Character>() };
    hunt.level = lv;
    hunt.until = now + L.hold;
    hunt.x = x;
    hunt.y = y;
    hunt.where = where;
    if (killer?.alive) hunt.killer = killer;
    this.hunt = hunt;
    ctx.radio?.announce(fmt(this.rng.pick(lv >= 3 ? CODE7.lines.ladder3 : CODE7.lines.ladder2), { n: level, where }), 4);
    // Соседние кварталы — проверки всех и посты (каждый квартал — один раз; квартал убийства уже на высшей ступени).
    const R = L.spread[lv];
    const seen = new Set<unknown>();
    for (let k = 0; k < 16; k++) {
      const r = k < 8 ? R * 0.5 : R;
      const a = (k % 8) * (Math.PI / 4);
      const px = x + Math.cos(a) * r;
      const py = y + Math.sin(a) * r;
      const z = ctx.map.zoneAtWorld(px, py);
      if (!z || seen.has(z) || !ctx.war.inCity(px, py)) continue;
      seen.add(z);
      ctx.escalation?.officerDown(px, py, L.heat);
    }
    // Поиск — продлить.
    const op = killer ? ctx.search?.of(killer) : null;
    if (op) op.opened = now;
    // Легион из резерва Управы.
    const want = L.ota[lv];
    for (const o of ctx.entities.list) {
      if (hunt.ota.size >= want) break;
      const b = o.brain;
      if (!o.alive || o.faction !== 'ota' || !(b instanceof OtaBrain) || !b.available || hunt.ota.has(o)) continue;
      hunt.ota.add(o);
      b.assignHunt({ x, y });
      this.stats.legion++;
    }
  }

  /** Зачистка: место — к вероятному месту убийцы; убийца пойман или погиб, вышло время — Легион домой. */
  private updateHunt(): void {
    const h = this.hunt;
    if (!h) return;
    const ctx = this.ctx;
    const now = this.now;
    const k = h.killer;
    const caught = !!k && (!k.alive || k.law.phase === 'cuffed' || k.law.phase === 'entering' || k.law.phase === 'jailed');
    const done = now > h.until || caught || ctx.war.code === 'red' || ctx.war.cityPush;
    for (const o of [...h.ota]) if (!o.alive || !(o.brain instanceof OtaBrain) || o.brain.mode !== 'hunt') h.ota.delete(o);
    if (done) {
      for (const o of h.ota) (o.brain as OtaBrain).goHome(true);
      if (h.ota.size) ctx.radio?.announce(fmt(this.rng.pick(CODE7.lines.legionOff), { where: h.where }), 2);
      this.hunt = null;
      return;
    }
    // Где искать: самое вероятное место поиска, иначе последний доклад о нём, иначе место потерь.
    const op = k ? ctx.search?.of(k) : null;
    const hot = op ? ctx.search!.hottest(op) : null;
    const intel = k ? ctx.memory?.intelOf(k) : null;
    const p = hot ?? (intel ? { x: intel.x, y: intel.y } : { x: h.x, y: h.y });
    for (const o of h.ota) (o.brain as OtaBrain).assignHunt({ x: p.x, y: p.y });
  }

  /** Опознан ряженым недавно: форма ВС его не прячет (InsurgencySystem.dressAs / wornCover). */
  burnedNow(c: Character): boolean {
    const u = this.burned.get(c);
    return u !== undefined && u > this.now;
  }

  // ───────────────────────────── этап Б: ряженые ─────────────────────────────

  /** Кого этот ВС сейчас спрашивает «номер, подразделение?» — стоит и ждёт ответа (CpBrain), а не уходит с патрулём. */
  asking(u: Character): Character | null {
    for (const c of this.challenges) if (c.unit === u) return c.d;
    return null;
  }

  /** Раз в тик — вопросы; раз в impostor.scan с — кто из ВС видит переодетого в форму ВС и что замечает. */
  update(dt: number): void {
    if (!this.enabled) return;
    for (const p of this.pending.splice(0)) this.doRally(p.x, p.y);
    const ctx = this.ctx;
    const I = CODE7.impostor;
    const now = this.now;
    for (let i = this.challenges.length - 1; i >= 0; i--) {
      const ch = this.challenges[i];
      const { unit, d } = ch;
      if (!unit.alive || unit.downed || !d.alive || !coverAuthority(d)) {
        this.challenges.splice(i, 1);
        continue;
      }
      if (Math.hypot(unit.x - d.x, unit.y - d.y) > I.challenge.leave) {
        this.challenges.splice(i, 1);
        this.stats.fled++;
        unit.say(this.rng.pick(CODE7.lines.fled), now, 1.5);
        this.expose(d, unit, 'ушли от проверки «свой — чужой»');
        continue;
      }
      if (now - ch.at < I.challenge.time) continue;
      this.challenges.splice(i, 1);
      if (this.rng.chance(I.challenge.reveal)) this.expose(d, unit, 'не назвали свой номер и подразделение');
      else {
        this.stats.passed++;
        unit.say(this.rng.pick(CODE7.lines.pass), now, 1.5);
      }
    }
    if ((this.scanLeft -= dt) > 0) return;
    this.scanLeft = I.scan;
    this.updateHunt();
    for (const [k, t] of this.dead) if (now - t > I.deadTtl) this.dead.delete(k);
    for (const d of ctx.entities.list) {
      if (!d.alive || d.downed || !coverAuthority(d) || ctx.map.levelAt(d.x, d.y) !== 'city') continue;
      if (this.challenges.some((c) => c.d === d)) continue;
      const name = d.cover?.name ?? null;
      const deadAt = name ? this.dead.get(name) : undefined;
      const known = deadAt !== undefined && now - deadAt >= I.announce;
      const bloody = d.bloodyUntil > now || d.bleed > 0;
      for (const u of ctx.entities.near(d.x, d.y, Math.max(I.number.range, I.blood.range, I.post.range), near)) {
        const b = u.brain;
        if (u === d || !u.alive || u.downed || u.isPlayer || u.faction !== 'cp' || u.disguised || !(b instanceof CpBrain)) continue;
        if (!ctx.law.canSee(u, d)) continue;
        const dd = Math.hypot(u.x - d.x, u.y - d.y);
        if (known && dd <= I.number.range && this.rng.chance(I.number.chance)) {
          this.stats.byNumber++;
          u.say(fmt(this.rng.pick(CODE7.lines.number), { name: name! }), now, 2);
          this.expose(d, u, `опознаны: на вас номер погибшего ${name}`);
          break;
        }
        const watch = b.filterPost || b.opPost >= 0 || !!b.searchOp?.urgent;
        const ask = (bloody && dd <= I.blood.range && this.rng.chance(I.blood.chance)) || (watch && dd <= I.post.range && this.rng.chance(I.post.chance));
        const key = `${u.id}:${d.id}`;
        if (!ask || now - (this.asked.get(key) ?? -1e9) < I.challenge.again) continue;
        this.asked.set(key, now);
        this.challenges.push({ unit: u, d, at: now });
        this.stats.challenged++;
        u.say(this.rng.pick(CODE7.lines.challenge), now, 2.5);
        if (d.isPlayer) ctx.bus.emit('log', { text: `${u.name} требует назвать номер и подразделение. Уйдёте — раскроют.`, kind: 'law' });
        break;
      }
    }
  }

  /** Ряженый раскрыт: личина долой, враг, операция и поиск с перекрытием; форма ВС его какое-то время не прячет. */
  private expose(d: Character, by: Character, why: string): void {
    const ctx = this.ctx;
    const now = this.now;
    this.stats.exposed++;
    ctx.combat.reveal(d, why);
    d.hostile = true;
    ctx.law.declare(d, 'attackCp');
    this.burned.set(d, now + CODE7.impostor.burn);
    this.marks.set(d, now + CODE7.mark);
    by.say(this.rng.pick(CODE7.lines.exposed), now, 2);
    ctx.radio?.searchNews(this.rng.pick(CODE7.lines.exposedRadio), d, d, null, [], by);
    this.track(d, by);
  }

  /** Убийца: операция ВС (видел погибший — там и последнее место) и поиск с перекрытием. */
  private track(killer: Character, victim: Character): void {
    const ctx = this.ctx;
    const now = this.now;
    if (ctx.response?.officerDown(killer)) this.stats.ops++;
    const s = { x: killer.x, y: killer.y, vx: killer.vx, vy: killer.vy, t: now, by: victim, heard: false };
    ctx.memory?.report(killer, s);
    if (ctx.search?.enabled && ctx.search.openFugitive(killer, s, true)) this.stats.searches++;
  }

  /** Созыв — на своём тике (update): к этому времени рация уже открыла «потерю биосигнала» и отправила своих. */
  private rally(x: number, y: number): void {
    this.pending.push({ x, y });
  }

  /** Все свободные патрульные ближе rally px — бегом к месту (вызов поверх плановых дел). */
  private doRally(x: number, y: number): void {
    const ctx = this.ctx;
    const now = this.now;
    const cands: { b: CpBrain; d: number }[] = [];
    for (const u of ctx.entities.list) {
      const b = u.brain;
      if (!u.alive || u.isPlayer || u.downed || !(b instanceof CpBrain) || ctx.map.levelAt(u.x, u.y) !== 'city') continue;
      const d = Math.hypot(u.x - x, u.y - y);
      if (d > CODE7.rally || !b.canRespond(CODE7.prio)) continue;
      // Уже едет сюда по рации (потеря биосигнала, подмога) — вызов не перебивать: рация считает его своим.
      const call = b.activeCall();
      if (call && Math.hypot(call.x - x, call.y - y) < CODE7.merge) continue;
      cands.push({ b, d });
    }
    cands.sort((a, b) => a.d - b.d);
    const sent = cands.slice(0, CODE7.rallyMax).map((c) => c.b);
    // Происшествие рации рядом (потеря биосигнала) — вписать их туда: Надзор ведёт их как своих (на месте, контакт,
    // подмога), а не считает, что на место никто не едет.
    const adopted = ctx.radio?.adopt(sent.map((b) => b.self), x, y) ?? false;
    for (const b of sent) {
      if (!adopted) b.call = { id: CODE7_CALL, x, y, until: now + CODE7.callTime, urgent: true, prio: CODE7.prio };
      this.stats.rallied++;
    }
  }
}
