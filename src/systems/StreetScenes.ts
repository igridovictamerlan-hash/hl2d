/** Описание системы — docs/street-scenes.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import type { WallSide } from '../ai/leaning';
import { Rng } from '../core/rng';
import { CitizenBrain } from '../ai/brains/CitizenBrain';
import { SCENES, byHour, type SceneDef, type SceneKind, type SceneWho } from '../config/streetScenes';
import { STREET_LINES } from '../config/streetTalk';
import { STREET } from '../config/street';
import { ROUTINE } from '../config/routine';
import { lineOfSight } from '../world/visibility';
import { apparentFaction } from '../entities/cover';
import { FACTIONS } from '../config/factions';
import { female, gendered, phrase } from './phrases';
import { layout, type HangPose, type SceneProp } from './scenePlaces';
import { openAir, standable, streetSpots, type StreetSpot } from './streetSpots';
import { SceneTalk, type ChatRun } from './SceneTalk';

/** Что видно на экране: середина и половины сторон, px мира; all — видно и за углами (без тумана). */
export interface Eye extends Vec2 {
  hw: number;
  hh: number;
  all: boolean;
}

/** Участник сценки: место, поза, до какого времени стоит. */
export interface Member extends Vec2 {
  c: Character;
  scene: Scene;
  look: Vec2;
  pose: HangPose;
  side: WallSide | null;
  /** На месте; сколько раз не дошёл; сколько толкается у самого места. */
  there: boolean;
  fails: number;
  stuck: number;
  until: number;
  /** Сколько занят не сценкой (проверяют, испугался), с. */
  lost: number;
  /** Сытость, с какой пришёл: в компании найдётся чем закусить — не тает (к еде отсюда не отойти). */
  hunger: number;
  smoke: boolean;
  bottle: boolean;
  nextSip: number;
  /** Куда поглядывает сейчас и до какого времени. */
  glance: Vec2 | null;
  glanceUntil: number;
  /** На ходу: якорь цели (ведущий) или за кем идёт (второй). */
  goal: number;
  /** Куда — после goal (прошёл мимо игрока и дальше); −1 — некуда. */
  then: number;
  lead: Character | null;
  /** Отошёл к стене: где стоит и до какого времени (0 — ещё идёт). */
  leak: (Vec2 & { nx: number; ny: number; until: number }) | null;
}

export interface Scene extends Vec2 {
  id: number;
  kind: SceneKind;
  def: SceneDef;
  spot: StreetSpot | null;
  members: Member[];
  props: SceneProp[];
  /** Собирались на виду — вещи появятся с первым, кто дойдёт. */
  later: SceneProp[] | null;
  until: number;
  over: boolean;
  /** Кто говорит сейчас и кому; до какого времени. */
  speaker: Member | null;
  listener: Member | null;
  speakUntil: number;
  chat: ChatRun | null;
  nextChat: number;
  /** Притихли перед стражей: перед кем, до какого времени; когда последний раз. */
  hushBy: Character | null;
  hushUntil: number;
  hushAt: number;
  /** Когда последний раз заговаривали с игроком. */
  hailAt: number;
}

/** Звук сценки (ui/GunfireAudio): смех, звон, костяшка по столу, струны, плеск. */
export interface SceneSound extends Vec2 {
  seq: number;
  name: 'laugh' | 'clink' | 'domino' | 'strum' | 'cough' | 'leak' | 'bark' | 'meow' | 'flap';
  gain: number;
}

/** Из каких занятий зовут. */
const FREE: ReadonlySet<string> = new Set(['idle', 'walk', 'home', 'bench', 'barrel', 'smoke', 'notice', 'cards', 'listen', 'lounge', 'haunt']);
const BUSY_JOBS: ReadonlySet<string> = new Set(['cook', 'packer', 'loader', 'armorer', 'vendor', 'canteen_cook', 'cwu_head', 'cwu_medic', 'barman', 'bar_waiter', 'bouncer', 'musician', 'gang_boss']);
const SHIFTED: ReadonlySet<string> = new Set(ROUTINE.shifted);
const near: Character[] = [];
const spotBuf: StreetSpot[] = [];

/** Строка из списка, которая давно не звучала (last — последние сказанные), с родом говорящего. */
function freshLine(rng: Rng, c: Character, list: readonly string[], last: string[]): string {
  const l = list.filter((t) => !last.includes(t));
  const t = rng.pick(l.length ? l : list);
  last.push(t);
  if (last.length > 16) last.shift();
  return gendered(t, c, null);
}

/**
 * Живые улицы: вокруг игрока держит столько компаний, парочек, пьяных и прохожих, сколько положено часу. Людей берёт из тех же
 * жителей — свободных и не на глазах у игрока, — ставит их на места, которых он сейчас не видит (или ведёт из-за угла), и ведёт
 * их разговоры (SceneTalk). Что делает каждый — Member, исполняет состояние `hang` мозга жителя (ai/brains/hangState.ts).
 * Смотреть некому (eye не задан: безголовый мир) — ничего не делает. Своя случайность: общая не сдвигается.
 */
export class StreetScenes {
  enabled = true;
  /** Экран игрока (ставит Game каждый тик); null — смотреть некому. */
  eye: Eye | null = null;
  /** Дождь сейчас, 0..1 (ставит Game). */
  rain = 0;
  readonly rng: Rng;
  readonly scenes: Scene[] = [];
  /** Мелочь, что осталась на земле: до какого времени лежит. */
  readonly litter: (SceneProp & { until: number })[] = [];
  readonly sounds: SceneSound[] = [];
  readonly talk: SceneTalk;
  readonly stats = { opened: 0, joined: 0, walkers: 0, left: 0, lost: 0, hushed: 0, brawls: 0, leaks: 0, failed: 0, kinds: {} as Partial<Record<SceneKind, number>> };
  private readonly members = new Map<Character, Member>();
  private spotList: StreetSpot[] | null = null;
  private next = 0;
  private ids = 0;
  private seq = 0;
  /** Первый сбор (загрузка, камера перескочила): ставить можно и на глазах. */
  private blind = true;
  private readonly was: Vec2 = { x: NaN, y: NaN };
  /** Свободные жители: список набирается понемногу, по тику — без рывка кадра (sweep). */
  private pool: Character[] = [];
  private coming: Character[] = [];
  private sweepAt = 0;
  private sweepN = 0;
  private residents = 0;
  /** Кого откуда взяли и с какого времени он не на глазах: вернуть (comeBack). */
  private readonly away = new Map<Character, Vec2 & { gone: number }>();
  /** До какого времени человека не зовут: недавно стоял в компании. */
  private readonly rested = new WeakMap<Character, number>();

  constructor(readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x57ee7);
    this.talk = new SceneTalk(this);
  }

  get now(): number {
    return this.ctx.law.now;
  }

  /** Места для сценок на этой карте (считаются при первом обращении). */
  get spots(): StreetSpot[] {
    return (this.spotList ??= streetSpots(this.ctx));
  }

  memberOf(c: Character): Member | null {
    return this.members.get(c) ?? null;
  }

  /** Занят в сценке (идёт к ней или стоит): другие системы его не зовут. */
  holds(c: Character): boolean {
    return this.members.has(c);
  }

  // ───────────────────────────── что видит игрок ─────────────────────────────

  /** Видно ли точку игроку: в кадре (с запасом) и не за углом. */
  seen(x: number, y: number): boolean {
    const e = this.eye;
    if (this.blind || !e) return false;
    const M = SCENES.margin;
    if (Math.abs(x - e.x) > e.hw + M || Math.abs(y - e.y) > e.hh + M) return false;
    const p = this.ctx.player;
    if (!p || e.all || Math.hypot(x - p.x, y - p.y) < SCENES.corner) return true;
    return lineOfSight(this.ctx.map, p.x, p.y, x, y);
  }

  /** На экране ли точка: в кадре и на виду, без запаса (seen — с запасом: туда никого не ставят). */
  shows(x: number, y: number): boolean {
    const e = this.eye;
    const p = this.ctx.player;
    return !!e && Math.abs(x - e.x) < e.hw && Math.abs(y - e.y) < e.hh && (!p || e.all || lineOfSight(this.ctx.map, p.x, p.y, x, y));
  }

  // ───────────────────────────── тик ─────────────────────────────

  update(dt: number): void {
    if (!this.enabled || !this.eye) return;
    const now = this.now;
    const at = this.focus();
    if (!at) {
      this.disperse();
      return;
    }
    if (Math.hypot(at.x - this.was.x, at.y - this.was.y) > SCENES.jump || Number.isNaN(this.was.x)) this.blind = true;
    this.was.x = at.x;
    this.was.y = at.y;
    this.listen(at, now);
    for (let i = this.scenes.length - 1; i >= 0; i--) this.step(this.scenes[i], dt, now, at);
    this.talk.update(dt);
    this.sweep(false);
    this.mutter(at, now);
    if (now < this.next && !this.blind) return;
    this.next = now + SCENES.tick;
    for (let i = this.litter.length - 1; i >= 0; i--) if (this.litter[i].until < now) this.litter.splice(i, 1);
    this.comeBack(at, now);
    this.gather(at);
    this.blind = false;
  }

  /** Где недавно стреляли (SCENES.scare): t — когда в последний раз. */
  private readonly scares: { x: number; y: number; t: number }[] = [];
  private heard = -1;

  /** Свежая стрельба и взрывы (combat.shots живут пару секунд); учения и тир — не в счёт. */
  private listen(at: Vec2, now: number): void {
    const { shots } = this.ctx.combat;
    const D = SCENES.scare;
    for (let i = shots.length - 1; i >= 0 && shots[i].t > this.heard; i--) {
      const s = shots[i];
      if (s.noise < D.noise || s.weapon === 'smoke' || s.shooter?.cadet || s.shooter?.atRange || Math.hypot(s.x - at.x, s.y - at.y) > SCENES.drop) continue;
      const q = this.scares.find((o) => Math.hypot(o.x - s.x, o.y - s.y) < D.merge);
      if (q) q.t = now;
      else this.scares.push({ x: s.x, y: s.y, t: now });
    }
    if (shots.length) this.heard = shots[shots.length - 1].t;
    for (let i = this.scares.length - 1; i >= 0; i--) if (now - this.scares[i].t > D.time) this.scares.splice(i, 1);
  }

  /** Игрок под землёй или за стеной — смотреть некому: все по своим делам; вернётся — соберутся заново. */
  private disperse(): void {
    while (this.scenes.length) this.dissolve(this.scenes[this.scenes.length - 1], true);
    for (const [c, a] of this.away) if (this.strays(c)) this.put(c, a.x, a.y);
    this.away.clear();
    this.was.x = NaN;
  }

  /** Вокруг чего держим жизнь: игрок в городе (под землёй и за стенами — никого). */
  private focus(): Vec2 | null {
    const p = this.ctx.player;
    if (!p) return this.eye;
    return this.ctx.map.levelAt(p.x, p.y) === 'city' ? p : null;
  }

  /** Сколько народу сейчас уместно: 0 — никого (красный код, комендантский час, рядом только что стреляли). */
  mood(x: number, y: number): number {
    const { ctx } = this;
    const M = SCENES.mood;
    if (ctx.war.curfew || ctx.war.code === 'red') return 0;
    for (const q of this.scares) if (Math.hypot(q.x - x, q.y - y) < SCENES.scare.near) return 0;
    let k = ctx.war.code === 'yellow' ? M.yellow : 1;
    if (ctx.escalation.enabled) {
      if (ctx.escalation.tierAt(x, y) === 3) return 0;
      const f = ctx.escalation.dread(x, y);
      if (f) k *= f === 2 ? M.danger : M.uneasy;
    }
    return this.rain > 0.45 ? k * M.rain : k;
  }

  /** Позвать, кого не хватает: толпа у бара, сценки по часам, прохожие. */
  private gather(at: Vec2): void {
    const mood = this.mood(at.x, at.y);
    if (mood <= 0) return;
    const h = this.ctx.routine.hour();
    const [, scenes, walkers] = SCENES.hours.find(([to]) => h < to) ?? SCENES.hours[SCENES.hours.length - 1];
    const all = this.blind;
    if (all || !this.residents) this.sweep(true);
    let room = Math.max(0, Math.round(this.residents * SCENES.borrow) - this.members.size);
    // Бар — первым: вечером у дверей всегда толпа.
    for (let k = all ? 8 : 1; k > 0 && room > 0; k--) if (!this.barCrowd(at, h, mood)) break;
    this.loudspeakers(at);
    // Считаем только круг вокруг игрока: компании, что остались позади (до drop px), новой улицы не оживляют.
    let have = 0;
    let close = 0;
    for (const s of this.scenes) {
      if (s.over || !s.spot || s.spot.kind === 'bar' || s.kind === 'loud') continue;
      const d = Math.hypot(s.x - at.x, s.y - at.y);
      if (d < SCENES.reach) have++;
      if (d < SCENES.close.reach) close++;
    }
    const want = Math.round(scenes * mood);
    for (let k = all ? want * 2 : SCENES.perTick.scenes; k > 0 && have < want && room > 0; k--) {
      const s = (close < want * SCENES.close.share ? this.openNear(at, h, SCENES.close.reach) : null) ?? this.openNear(at, h, SCENES.reach);
      if (s) {
        have++;
        if (Math.hypot(s.x - at.x, s.y - at.y) < SCENES.close.reach) close++;
        room -= s.members.length;
      } else if (!all) break;
    }
    const bare = this.bare(all, h, mood);
    if (bare) {
      this.bareAt += SCENES.shown.every;
      if (this.roomInView(at)) {
        // Вся норма людей уже стоит за углами — сперва отпустить дальнюю компанию.
        if (room < 5 || have >= want + SCENES.shown.extra) room += this.thin(at);
        if (room > 1) this.openNear(at, h, SCENES.reach, true);
      }
    }
    this.flow(at, h, Math.round(Math.min(walkers, this.residents * SCENES.walkers.share) * mood), all, bare);
  }

  private bareAt = -1;

  /** Есть ли на экране свободное место для компании (в тупике или у глухой стены — нет). */
  private roomInView(at: Vec2): boolean {
    const S = SCENES.shown;
    return this.spots.some((s) => s.kind !== 'bar' && s.freeAt <= this.now && Math.hypot(s.x - at.x, s.y - at.y) > S.clear && this.shows(s.x + s.nx * 12, s.y + s.ny * 12) && this.vacant(s, S.spacing));
  }

  /** На экране пусто, и не первую секунду (SCENES.shown): игрок стоит, а компании — за углами. Площадь, КПП, Управа — не в счёт. */
  private bare(all: boolean, h: number, mood: number): boolean {
    const S = SCENES.shown;
    const { now } = this;
    const p = this.ctx.player;
    let n = 0;
    for (const s of this.scenes) if (!s.over && s.spot && this.shows(s.x, s.y)) n++;
    if (all || n >= Math.max(1, Math.round((h < 6 ? S.night : S.scenes) * mood)) || (p && (!openAir(this.ctx.map, p.x, p.y) || this.avoid.has(this.ctx.map.zoneAtWorld(p.x, p.y)?.id ?? -1)))) this.bareAt = now;
    // Долго было некого звать — не наверстывать разом.
    this.bareAt = Math.max(this.bareAt, now - S.after - S.every);
    return now - this.bareAt > S.after;
  }

  /** Лишняя компания — самая дальняя из тех, кого игрок не видит, — расходится; сколько людей освободилось. */
  private thin(at: Vec2): number {
    let far: Scene | null = null;
    let best = 0;
    for (const s of this.scenes) {
      const d = Math.hypot(s.x - at.x, s.y - at.y);
      if (d <= best || s.over || !s.spot || s.spot.kind === 'bar' || s.kind === 'loud' || this.seen(s.x, s.y) || s.members.some((m) => this.seen(m.c.x, m.c.y))) continue;
      best = d;
      far = s;
    }
    if (!far) return 0;
    const n = far.members.length;
    this.dissolve(far);
    return n;
  }

  // ───────────────────────────── кого звать ─────────────────────────────

  /** Свободен ли житель для улицы: не на смене, не при деле, не спит, никто его не ведёт и он ни с кем не говорит. */
  free(c: Character): boolean {
    if (c.isPlayer || !c.alive || (c.faction !== 'citizen' && c.faction !== 'cwu') || c.temp || c.asleep || c.disguised || c.gang >= 0) return false;
    const b = c.brain;
    if (!(b instanceof CitizenBrain) || this.members.has(c) || (this.rested.get(c) ?? 0) > this.now || !this.loose(c, b)) return false;
    if (c.law.wanted || c.hostile || b.protest || c.health < c.maxHealth * 0.6) return false;
    if (c.profession && (BUSY_JOBS.has(c.profession) || c.profession === 'fugitive')) return false;
    const { ctx } = this;
    if (ctx.tavern?.wants(c) || ctx.relations?.mourning(c) || ctx.underworld?.lyingLow(c)) return false;
    if (ctx.routine.enabled && c.profession && SHIFTED.has(c.profession)) {
      const h = ctx.routine.hour() - ctx.routine.offset(c);
      if (h >= ROUTINE.shift9to5.from && h < ROUTINE.shift9to5.to) return false;
    }
    // Голоден, и есть куда пойти поесть, — пусть идёт.
    return !b.bedtime() && !b.districtCurfew() && !(b.starving() && b.foodReachable()) && (ctx.senses?.tier(c) ?? 0) === 0;
  }

  /** Ничем не занят: стоит, гуляет, отдыхает — не при деле, ни с кем не говорит, никто его не ведёт. */
  private loose(c: Character, b: CitizenBrain): boolean {
    if (!c.fit || c.asleep || c.law.phase !== 'none' || c.carrying || c.cart || c.luggage || c.load.length || c.placed || c.dragging || c.draggedBy) return false;
    if (!FREE.has(b.fsm.current) || b.job || b.partner || b.nightSleep || b.sleeping || b.crewLead || b.escort.length || b.gawk || b.tip) return false;
    return !this.ctx.brawls.fighting(c) && !this.ctx.talk.busy(c);
  }

  /** Бродит без дела там, куда его позвали (не зашёл в дом, не занялся своим). */
  private strays(c: Character): boolean {
    return c.alive && c.brain instanceof CitizenBrain && this.loose(c, c.brain) && openAir(this.ctx.map, c.x, c.y);
  }

  /** Кого позвали издалека и кто ушёл с глаз — туда, откуда взяли (SCENES.back). Успел заняться своим делом — остаётся при нём. */
  private comeBack(at: Vec2, now: number): void {
    const B = SCENES.back;
    for (const [c, a] of this.away) {
      if (!c.alive) this.away.delete(c);
      else if (this.members.has(c) || Math.hypot(c.x - at.x, c.y - at.y) < B.near || this.seen(c.x, c.y)) a.gone = now;
      else if (now - a.gone > B.after && !this.seen(a.x, a.y)) {
        if (this.strays(c)) this.put(c, a.x, a.y);
        this.away.delete(c);
      }
    }
  }

  /**
   * Кто сейчас свободен: по SCENES.sweep человек за тик, список целиком — раз в секунду-две (перед тем как позвать, человек
   * проверяется снова); all — весь город разом (первый сбор).
   */
  private sweep(all: boolean): void {
    const { list } = this.ctx.entities;
    if (all) this.sweepAt = this.sweepN = this.coming.length = 0;
    for (let k = all ? list.length : SCENES.sweep; k > 0 && this.sweepAt < list.length; k--) {
      const c = list[this.sweepAt++];
      if (!c.alive || (c.faction !== 'citizen' && c.faction !== 'cwu')) continue;
      this.sweepN++;
      if (this.free(c)) this.coming.push(c);
    }
    if (this.sweepAt < list.length) return;
    const was = this.pool;
    this.pool = this.coming;
    this.coming = was;
    this.coming.length = 0;
    this.residents = this.sweepN;
    this.sweepAt = this.sweepN = 0;
  }

  /** Позвать свободного жителя, которого игрок не видит: сперва тех, кто в домах рядом и за пределами круга. */
  private call(at: Vec2, ok: (c: Character) => boolean): Character | null {
    const C = SCENES.cost;
    const f = this.focus() ?? at;
    let best: Character | null = null;
    let bestV = Infinity;
    for (const c of this.pool) {
      const d = Math.hypot(c.x - at.x, c.y - at.y);
      if (d > C.far || !ok(c)) continue;
      const here = Math.hypot(c.x - f.x, c.y - f.y) < SCENES.reach && openAir(this.ctx.map, c.x, c.y);
      const v = d + this.rng.next() * C.noise + (here ? C.here : 0);
      if (v < bestV && !this.seen(c.x, c.y) && this.free(c)) {
        bestV = v;
        best = c;
      }
    }
    if (!best) return null;
    this.pool.splice(this.pool.indexOf(best), 1);
    // Зовут, а ему как раз за пайком: идёт к окну, вместо него — другой.
    const R = this.ctx.rations;
    const b = best.brain as CitizenBrain;
    if (R.enabled && b.rationNow(R)) {
      b.fsm.change('queue');
      return this.call(at, ok);
    }
    return best;
  }

  private fits(who: SceneWho, k: number, kind: SceneKind): (c: Character) => boolean {
    if (kind === 'works' && k === 0) return (c) => c.faction === 'cwu' && !female(c);
    if (who === 'men') return (c) => !female(c);
    if (who === 'women') return (c) => female(c);
    if (who === 'couple') return (c) => female(c) === (k === 1);
    return () => true;
  }

  /** Взять человека и поставить в точку, где его не видно; откуда взяли — запомнить. */
  private take(c: Character, x: number, y: number): void {
    const a = this.away.get(c);
    if (a) a.gone = this.now;
    else this.away.set(c, { x: c.x, y: c.y, gone: this.now });
    this.put(c, x, y);
  }

  /** Переставить: бросает прежнее занятие. */
  private put(c: Character, x: number, y: number): void {
    const b = c.brain as CitizenBrain;
    if (b.fsm.current !== 'idle') {
      b.idleLeft = 1;
      b.fsm.change('idle');
    }
    b.mover.stop();
    b.mover.yieldFrom = null;
    c.perch = null;
    c.x = c.prevX = x;
    c.y = c.prevY = y;
    c.vx = c.vy = c.wantX = c.wantY = 0;
    c.moveSpeed = 0;
  }

  // ───────────────────────────── сценки ─────────────────────────────

  /** Место не занято и по соседству никого: ни другой сценки, ни посторонних людей. */
  private vacant(s: StreetSpot, gap: number): boolean {
    if (s.freeAt > this.now) return false;
    for (const o of this.scenes) if (Math.hypot(o.x - s.x, o.y - s.y) < (o.spot ? gap : 40)) return false;
    let n = 0;
    for (const c of this.ctx.entities.near(s.x, s.y, 44, near)) if (c.alive && c.moveSpeed < 8 && Math.hypot(c.x - s.x, c.y - s.y) < 44) n++;
    return n < 2;
  }

  /** Новая сценка рядом с игроком: место — которого он не видит; все места на виду — люди подойдут из-за угла. show — место как раз на виду. */
  private openNear(at: Vec2, h: number, reach: number, show = false): Scene | null {
    const { rng, ctx } = this;
    const near = spotBuf;
    near.length = 0;
    for (const s of this.spots) {
      if (s.kind === 'bar' || s.freeAt > this.now) continue;
      const d = Math.hypot(s.x - at.x, s.y - at.y);
      if (d < reach && d > (show ? SCENES.shown.clear : SCENES.clear) && (!show || this.shows(s.x + s.nx * 12, s.y + s.ny * 12))) near.push(s);
    }
    if (!near.length) return null;
    // Род сценки: по часу, не больше max разом, где есть для него места.
    const count = new Map<SceneKind, number>();
    for (const s of this.scenes) if (!s.over) count.set(s.kind, (count.get(s.kind) ?? 0) + 1);
    const kinds: SceneKind[] = [];
    const weights: number[] = [];
    let sum = 0;
    for (const k of Object.keys(SCENES.kinds) as SceneKind[]) {
      const d = SCENES.kinds[k];
      if (!d.spots.length || d.spots[0] === 'bar' || k === 'loud' || (show ? !SCENES.shown.kinds.includes(k) : (count.get(k) ?? 0) >= d.max)) continue;
      if (!near.some((s) => d.spots.includes(s.kind))) continue;
      const w = byHour(d.hours, h) / (1 + (count.get(k) ?? 0) * 0.7);
      if (w <= 0) continue;
      kinds.push(k);
      weights.push(w);
      sum += w;
    }
    for (let tries = 0; tries < 3 && kinds.length; tries++) {
      let r = rng.range(0, sum);
      let i = 0;
      while (i < kinds.length - 1 && (r -= weights[i]) >= 0) i++;
      const kind = kinds[i];
      const def = SCENES.kinds[kind];
      let inView: StreetSpot | null = null;
      for (const s of rng.shuffle(near)) {
        if (!def.spots.includes(s.kind) || s.depth < def.depth || !this.vacant(s, show ? SCENES.shown.spacing : SCENES.spacing)) continue;
        if (ctx.escalation.enabled && this.mood(s.x, s.y) <= 0) continue;
        if (kind === 'queue' && (h < SCENES.shop.from || h > SCENES.shop.to || !s.shop || !s.shop.vendor || ctx.shops.refusal(s.shop))) continue;
        if (show) {
          const sc = this.open(kind, s, true, SCENES.shown.from);
          if (sc) return sc;
          continue;
        }
        if (this.seen(s.x, s.y)) {
          inView ??= s;
          continue;
        }
        const sc = this.open(kind, s, false);
        if (sc) return sc;
      }
      if (inView && rng.chance(0.35)) return this.open(kind, inView, true);
    }
    return null;
  }

  /** Собрать сценку: walk — на виду, участники идут из-за угла (from px); иначе уже стоят. */
  open(kind: SceneKind, spot: StreetSpot, walk: boolean, from: readonly [number, number] = SCENES.walkIn): Scene | null {
    const def = SCENES.kinds[kind];
    const n = this.rng.int(def.size[0], def.size[1]);
    const L = layout(this.ctx.map, spot, kind, def, n, this.rng);
    if (!L) {
      spot.freeAt = this.now + 20;
      this.stats.failed++;
      return null;
    }
    const scene = this.scene(kind, spot, L.x, L.y);
    // На виду вещи не возникают из воздуха: появятся с первым, кто дойдёт (step).
    if (walk) scene.later = L.props;
    else scene.props = L.props;
    for (let k = 0; k < L.places.length; k++) {
      const p = L.places[k];
      const fits = this.fits(def.who, k, kind);
      const c = this.call(p, fits) ?? (def.who === 'couple' || def.who === 'women' ? null : this.call(p, () => true));
      if (!c) continue;
      if (!walk && this.seen(p.x, p.y)) {
        // Край компании попал в кадр — этот подойдёт сам.
        if (!this.walkIn(c, p, from)) continue;
      } else if (walk) {
        if (!this.walkIn(c, p, from)) continue;
      } else this.take(c, p.x, p.y);
      this.join(scene, c, p, p.look, p.pose, p.side, !walk);
    }
    if (scene.members.length < def.size[0]) {
      // Не набралось — всех отпустить.
      this.dissolve(scene, true);
      this.stats.failed++;
      return null;
    }
    this.scenes.push(scene);
    spot.freeAt = Infinity;
    this.stats.opened++;
    this.stats.kinds[kind] = (this.stats.kinds[kind] ?? 0) + 1;
    if (spot.barrel) for (const m of scene.members) this.takeSlot(spot, m);
    if (spot.bench) for (const m of scene.members) if (m.pose === 'bench' || m.pose === 'nap') spot.bench.taken[Math.hypot(spot.bench.seats[0].x - m.x, spot.bench.seats[0].y - m.y) < 6 ? 0 : 1] = m.c;
    return scene;
  }

  private scene(kind: SceneKind, spot: StreetSpot | null, x: number, y: number): Scene {
    const def = SCENES.kinds[kind];
    const now = this.now;
    return {
      id: ++this.ids, kind, def, spot, x, y, members: [], props: [], later: null, until: now + this.rng.range(def.time[0], def.time[1]), over: false, speaker: null, listener: null,
      speakUntil: 0, chat: null, nextChat: now + this.rng.range(0.4, 4), hushBy: null, hushUntil: 0, hushAt: -1e9, hailAt: -1e9,
    };
  }

  private takeSlot(spot: StreetSpot, m: Member): void {
    const B = spot.barrel!;
    for (let k = 0; k < B.slots.length; k++) if (Math.hypot(B.slots[k].x - m.x, B.slots[k].y - m.y) < 3) B.taken[k] = m.c;
  }

  /** Участник: место, поза, что в руках, хмель; there — уже на месте. */
  private join(scene: Scene, c: Character, at: Vec2, look: Vec2, pose: HangPose, side: WallSide | null, there: boolean): Member {
    const { rng } = this;
    const D = scene.def;
    const now = this.now;
    const bottle = rng.chance(D.bottle ?? 0) && pose !== 'guitar' && pose !== 'cards' && pose !== 'nap';
    const m: Member = {
      c, scene, x: at.x, y: at.y, look, pose, side, there: false, fails: 0, stuck: 0, until: scene.until + rng.range(-12, 14), lost: 0, hunger: c.hunger,
      smoke: !bottle && pose !== 'nap' && pose !== 'guitar' && rng.chance(D.smoke ?? 0), bottle, nextSip: now + rng.range(1, 9), glance: null, glanceUntil: 0,
      goal: -1, then: -1, lead: null, leak: null,
    };
    if (D.drunk) c.drunk = Math.max(c.drunk, rng.range(D.drunk[0], D.drunk[1]));
    this.members.set(c, m);
    scene.members.push(m);
    const b = c.brain as CitizenBrain;
    b.leaveCrew();
    b.fsm.change('hang');
    if (there) c.facing = Math.atan2(look.y - at.y, look.x - at.x);
    this.stats.joined++;
    return m;
  }

  /** Подойти на глазах: встать за углом, откуда близко идти. false — такого места нет. */
  private walkIn(c: Character, to: Vec2, from: readonly [number, number]): boolean {
    const a = this.hidden(to, from[0], from[1]);
    if (!a) return false;
    this.take(c, a.x, a.y);
    return true;
  }

  /** Точка улицы вокруг at, которой игрок не видит; null — не нашлась. */
  private hidden(at: Vec2, from: number, to: number, ang: number | null = null, spread = Math.PI): Vec2 | null {
    const { nav, map } = this.ctx;
    const avoid = this.avoid;
    for (let k = 0; k < 26; k++) {
      const a = ang === null ? this.rng.range(0, Math.PI * 2) : ang + this.rng.range(-spread, spread);
      const r = this.rng.range(from, to);
      const i = nav.nearestWalkable(at.x + Math.cos(a) * r, at.y + Math.sin(a) * r, 2);
      if (i < 0 || avoid.has(nav.zone[i])) continue;
      const x = nav.worldX(i);
      const y = nav.worldY(i);
      if (openAir(map, x, y) && !this.seen(x, y)) return { x, y };
    }
    return null;
  }

  private avoidSet: ReadonlySet<number> | null = null;
  /** Куда прохожих не ставить: Управа, КПП, пустошь, площадь (на ней и так людно). */
  private get avoid(): ReadonlySet<number> {
    return (this.avoidSet ??= new Set(this.ctx.map.zones.filter((z) => z.kind !== 'residential' && z.kind !== 'avenue' && z.kind !== 'industrial').map((z) => z.id)));
  }

  /** Тик сценки: кто потерялся, кто собрался уходить, не пора ли расходиться. */
  private step(s: Scene, dt: number, now: number, at: Vec2): void {
    const far = Math.hypot(s.x - at.x, s.y - at.y) > SCENES.drop;
    if (s.members.length && s.members[0].goal >= 0) {
      s.x = s.members[0].c.x;
      s.y = s.members[0].c.y;
    }
    if (!s.over && (now > s.until || far || (s.spot && this.mood(s.x, s.y) <= 0))) this.finish(s, far);
    if (s.later && s.members.some((m) => m.there)) {
      s.props = s.later;
      s.later = null;
    }
    for (let i = s.members.length - 1; i >= 0; i--) {
      const m = s.members[i];
      const { c } = m;
      const b = c.brain;
      if (!c.alive || !(b instanceof CitizenBrain) || c.downed) {
        this.drop(m);
        continue;
      }
      if (b.fsm.current !== 'hang') {
        // Проверка, испуг, драка: отпустили — вернётся; надолго — без него.
        const back = (b.fsm.current === 'idle' || b.fsm.current === 'walk') && c.law.phase === 'none' && !b.job;
        if (back && !s.over && m.lost > 0.2 && !this.ctx.brawls.fighting(c) && (this.ctx.senses?.tier(c) ?? 0) === 0) {
          m.lost = 0;
          m.there = false;
          b.fsm.change('hang');
        } else if ((m.lost += dt) > SCENES.lost || s.over) this.drop(m);
        continue;
      }
      m.lost = 0;
      if (c.hunger < m.hunger) c.hunger = m.hunger;
      if (now > m.until && !(s.chat && this.talk.inCast(s, m)) && !m.leak) this.leave(m, s.members.length > 1 && !s.over);
      else if (m.leak) this.leaking(m, now);
      else if (m.bottle && m.there && !s.over && this.rng.chance((SCENES.leak.perMin / 60) * dt)) this.goLeak(m);
    }
    if (!s.over && s.members.length < Math.max(1, s.def.size[0] - 1)) this.finish(s, false);
    if (!s.members.length) this.dissolve(s);
  }

  /** Пора расходиться: по одному, не строем; fast — сразу (далеко от игрока). */
  private finish(s: Scene, fast: boolean): void {
    s.over = true;
    this.talk.cut(s);
    const now = this.now;
    s.members.forEach((m, k) => (m.until = fast ? 0 : now + this.rng.range(0.3, 2) + k * this.rng.range(0.6, 2.2)));
  }

  /** Сценки больше нет: место отдыхает, мелочь остаётся лежать. */
  private dissolve(s: Scene, silent = false): void {
    for (const m of [...s.members]) this.drop(m, true, !silent);
    const i = this.scenes.indexOf(s);
    if (i >= 0) this.scenes.splice(i, 1);
    this.talk.cut(s);
    const now = this.now;
    if (s.spot) {
      s.spot.freeAt = now + (silent ? 15 : SCENES.cooldown * this.rng.range(0.6, 1.4));
      if (s.spot.shop) s.spot.freeAt = now + 40;
    }
    if (silent) return;
    const L = SCENES.litter;
    for (const p of s.props) {
      if (p.kind === 'crate' || p.kind === 'table' || p.kind === 'goods' || p.kind === 'hat' || p.kind === 'tools' || p.kind === 'manhole') continue;
      this.drip(p.kind, p.x, p.y, this.rng.range(L.time[0], L.time[1]), p.seed);
    }
  }

  /** Оставить мелочь на земле на time с. */
  private drip(kind: SceneProp['kind'], x: number, y: number, time: number, seed = this.rng.int(0, 9999)): void {
    if (this.litter.length >= SCENES.litter.most) this.litter.shift();
    this.litter.push({ kind, x, y, seed, until: this.now + time });
  }

  /** Уходит по своим делам: прощается; от бара — часто внутрь. */
  private leave(m: Member, bye: boolean): void {
    const { c, scene } = m;
    const b = c.brain as CitizenBrain;
    this.stats.left++;
    if (bye && this.near(c, SCENES.hear) && this.rng.chance(0.6)) c.say(phrase(this.rng, c, STREET_LINES.bye), this.now, 2.2);
    this.drop(m);
    if (b.fsm.current === 'hang') {
      b.idleLeft = 0.05;
      b.fsm.change('idle');
    }
    const T = this.ctx.tavern;
    if (scene.spot?.kind === 'bar' && T.open && this.rng.chance(SCENES.bar.inside) && T.guests.size < T.target() + 4 && T.eligible(c)) T.join(c);
  }

  /** Вычеркнуть из сценки; free — и отпустить его дальше по делам; rest — какое-то время снова не звать. */
  private drop(m: Member, free = false, rest = true): void {
    const { c, scene } = m;
    if (rest) this.rested.set(c, this.now + SCENES.rest);
    const i = scene.members.indexOf(m);
    if (i >= 0) scene.members.splice(i, 1);
    if (this.members.get(c) === m) this.members.delete(c);
    if (scene.speaker === m) scene.speaker = null;
    if (scene.listener === m) scene.listener = null;
    const sp = scene.spot;
    if (sp?.barrel) sp.barrel.taken.forEach((o, k) => o === c && (sp.barrel!.taken[k] = null));
    if (sp?.bench) sp.bench.taken.forEach((o, k) => o === c && (sp.bench!.taken[k] = null));
    const b = c.brain;
    if (free && c.alive && b instanceof CitizenBrain && b.fsm.current === 'hang') {
      b.idleLeft = 0.1;
      b.fsm.change('idle');
    }
  }

  // ───────────────────────────── для состояния hang ─────────────────────────────

  /** Не дошёл: пути нет. */
  quit(m: Member): void {
    this.stats.lost++;
    this.drop(m, true);
  }

  /** Отпустить из сценки (натянули ленту, увели): дальше сам. */
  release(c: Character): void {
    const m = this.members.get(c);
    if (m) this.drop(m);
  }

  /** Вышел из состояния hang (проверка, испуг, сценка кончилась). */
  stepped(c: Character): void {
    const m = this.members.get(c);
    if (m) {
      m.there = false;
      m.leak = null;
      this.talk.gone(m);
    }
  }

  arrived(m: Member): void {
    if (m.leak && !m.leak.until) {
      m.leak.until = this.now + this.rng.range(SCENES.leak.time[0], SCENES.leak.time[1]);
      this.sound('leak', m.c, 0.6);
    }
  }

  /** Куда смотрит: на стражу, на говорящего, на соседа, по сторонам. */
  lookOf(m: Member): Vec2 {
    const { c, scene: s } = m;
    const now = this.now;
    if (m.leak) return { x: c.x - m.leak.nx * 40, y: c.y - m.leak.ny * 40 };
    if (s.hushBy && now < s.hushUntil) return s.hushBy;
    if (s.speaker && now < s.speakUntil) {
      if (s.speaker !== m) return s.speaker.c;
      return s.listener?.c ?? s;
    }
    if (now >= m.glanceUntil) {
      const G = SCENES.glance;
      m.glanceUntil = now + this.rng.range(G[0], G[1]);
      const p = this.ctx.player;
      const r = this.rng.next();
      if (p && r < 0.4 && Math.hypot(p.x - c.x, p.y - c.y) < SCENES.hush.look) m.glance = p;
      else if (r < 0.62) m.glance = null;
      else if (r < 0.82 && s.members.length > 1) m.glance = this.rng.pick(s.members).c;
      else {
        const a = Math.atan2(m.look.y - c.y, m.look.x - c.x) + this.rng.range(-1.4, 1.4);
        m.glance = { x: c.x + Math.cos(a) * 60, y: c.y + Math.sin(a) * 60 };
      }
      if (m.glance === c) m.glance = null;
    }
    return m.glance ?? m.look;
  }

  /** Поза и вещи в руках, пока стоит на месте. */
  posture(m: Member): void {
    const { c } = m;
    const now = this.now;
    const pose = m.leak ? '' : m.pose;
    c.seated = pose === 'cards' ? 'cards' : pose === 'sit' || pose === 'bench' || pose === 'nap' || pose === 'guitar' ? 'sit' : '';
    c.nap = pose === 'nap';
    c.barPose = pose === 'guitar' ? 'guitar' : '';
    if (pose === 'tool') c.task = 'tool';
    if (pose === 'squat') c.lowUntil = this.ctx.combat.now + 0.35;
    c.smoking = m.smoke && !m.leak;
    c.mug = m.bottle && !m.leak ? 'bottle' : '';
    if (now < m.nextSip) return;
    if (pose === 'guitar') {
      this.sound('strum', c);
      m.nextSip = now + this.rng.range(SCENES.strum[0], SCENES.strum[1]);
    } else {
      if (c.mug) c.sipAt = now;
      else if (c.smoking && this.rng.chance(SCENES.cough)) this.sound('cough', c, 0.45);
      m.nextSip = now + this.rng.range(SCENES.sip[0], SCENES.sip[1]);
    }
  }

  // ───────────────────────────── голоса ─────────────────────────────

  /** Из окна крикнули (StreetSceneView): компания под ним огрызается. */
  shouted(p: Vec2): void {
    const W = SCENES.window;
    let best: Scene | null = null;
    let bestD: number = W.near;
    for (const s of this.scenes) {
      const d = Math.hypot(s.x - p.x, s.y - p.y);
      if (s.members.length < 2 || s.over || d >= bestD) continue;
      best = s;
      bestD = d;
    }
    if (best && this.rng.chance(W.reply)) this.talk.answer(best, STREET_LINES.toWindow, this.rng.range(2.2, 3.4));
  }

  private mutterAt = 0;
  /** Прохожий бурчит себе под нос; мимо стражника — о нём. */
  private mutter(at: Vec2, now: number): void {
    const M = SCENES.mutter;
    if (now < this.mutterAt) return;
    this.mutterAt = now + this.rng.range(M.every[0], M.every[1]);
    const p = this.ctx.player;
    let who: Character | null = null;
    let n = 0;
    for (const c of this.ctx.entities.near(at.x, at.y, M.reach, near)) {
      if (!c.alive || c.isPlayer || (c.faction !== 'citizen' && c.faction !== 'cwu') || c.moveSpeed < 12 || c.law.phase !== 'none' || this.members.has(c)) continue;
      if ((c.speech && c.speech.until > now) || this.ctx.talk.busy(c) || (this.ctx.senses?.tier(c) ?? 0) > 0 || Math.hypot(c.x - at.x, c.y - at.y) > M.reach || !this.seen(c.x, c.y)) continue;
      if (this.rng.chance(1 / ++n)) who = c;
    }
    if (!who) return;
    const cp = !!p && FACTIONS[apparentFaction(p)].authority && Math.hypot(p.x - who.x, p.y - who.y) < M.cp;
    who.say(freshLine(this.rng, who, cp ? STREET_LINES.passbyCp : STREET_LINES.passby, this.muttered), now, 2.6);
  }
  private readonly muttered: string[] = [];

  // ───────────────────────────── мелкие дела ─────────────────────────────

  /** Отойти к стене за угол. */
  private goLeak(m: Member): void {
    const R = SCENES.leak.reach;
    const { c } = m;
    let best: StreetSpot | null = null;
    let bestD = Infinity;
    for (const s of this.spots) {
      if (s.kind !== 'wall' || !s.side || s.freeAt > this.now) continue;
      const d = Math.hypot(s.x - m.x, s.y - m.y);
      if (d < R[0] || d > R[1] || d >= bestD || this.scenes.some((o) => Math.hypot(o.x - s.x, o.y - s.y) < 46)) continue;
      best = s;
      bestD = d;
    }
    if (!best) return;
    m.leak = { x: best.x, y: best.y, nx: best.nx, ny: best.ny, until: 0 };
    m.there = false;
    this.stats.leaks++;
    if (this.near(c, SCENES.hear) && !(c.speech && c.speech.until > this.now)) c.say(phrase(this.rng, c, STREET_LINES.leak), this.now, 2);
  }

  private leaking(m: Member, now: number): void {
    const l = m.leak!;
    if (!l.until || now < l.until) return;
    this.drip('puddle', l.x - l.nx * 8, l.y - l.ny * 6 + 8, 90);
    m.leak = null;
    m.there = false;
  }

  /** Слышно ли игроку: ближе r px. */
  near(p: Vec2, r: number): boolean {
    const f = this.ctx.player ?? this.eye;
    return !!f && Math.hypot(f.x - p.x, f.y - p.y) < r;
  }

  sound(name: SceneSound['name'], at: Vec2, gain = 1): void {
    this.sounds.push({ seq: ++this.seq, name, x: at.x, y: at.y, gain });
    if (this.sounds.length > 40) this.sounds.splice(0, 20);
  }

  /** Сколько народу гудит рядом с точкой, 0..1 (гомон компаний — ui/GunfireAudio). */
  hubbub(p: Vec2, range: number): number {
    let k = 0;
    for (const s of this.scenes) {
      if (s.members.length < 2) continue;
      const d = Math.hypot(s.x - p.x, s.y - p.y);
      if (d < range) k += (1 - d / range) ** 2 * Math.min(1, s.members.length / 5);
    }
    return Math.min(1, k);
  }

  // ───────────────────────────── бар, громкоговорители, прохожие ─────────────────────────────

  /** У бара вечером толпятся: курят, пьют, спорят; true — кого-то позвал. */
  private barCrowd(at: Vec2, h: number, mood: number): boolean {
    const T = this.ctx.tavern;
    const B = SCENES.bar;
    const door = T.spots.outside;
    if (!T.present || !T.open || !door || T.fight.active || Math.hypot(door.x - at.x, door.y - at.y) > B.reach) return false;
    if (this.mood(door.x, door.y) <= 0) return false;
    const want = Math.round(byHour(B.hours, h) * mood);
    let have = 0;
    const count = new Map<SceneKind, number>();
    for (const s of this.scenes) {
      if (s.over || s.spot?.kind !== 'bar') continue;
      have += s.members.length;
      count.set(s.kind, (count.get(s.kind) ?? 0) + 1);
    }
    if (have >= want) return false;
    const free = this.spots.filter((s) => s.kind === 'bar' && this.vacant(s, B.spacing));
    if (!free.length) return false;
    const kinds = (['barpals', 'barsmoke', 'barpair', 'bardrunk'] as const).filter((k) => (count.get(k) ?? 0) < SCENES.kinds[k].max && SCENES.kinds[k].size[0] <= want - have + 1);
    if (!kinds.length) return false;
    let r = this.rng.range(0, kinds.reduce((a, k) => a + SCENES.kinds[k].hours[0][1], 0));
    const kind = kinds.find((k) => (r -= SCENES.kinds[k].hours[0][1]) < 0) ?? kinds[0];
    // Ближе к двери — охотнее.
    free.sort((a, b) => Math.hypot(a.x - door.x, a.y - door.y) - Math.hypot(b.x - door.x, b.y - door.y));
    const s = free[Math.min(free.length - 1, Math.floor(this.rng.next() * 3))];
    const walk = this.seen(s.x, s.y);
    return !!this.open(kind, s, walk) && !walk;
  }

  /** Обращение Коменданта: у громкоговорителей на улицах слушают кучками, а не толпой на площади. */
  private loudspeakers(at: Vec2): void {
    const st = this.ctx.street;
    if (!st.broadcasting || st.broadcastUntil - st.now < 12) return;
    let have = 0;
    for (const s of this.scenes) if (s.kind === 'loud') have++;
    if (have >= SCENES.kinds.loud.max) return;
    const l = this.spots.filter((s) => s.kind === 'wall' && s.depth >= SCENES.kinds.loud.depth && Math.hypot(s.x - at.x, s.y - at.y) < SCENES.reach && this.vacant(s, SCENES.spacing) && this.mood(s.x, s.y) > 0);
    if (!l.length) return;
    const s = this.rng.pick(l);
    const sc = this.open('loud', s, this.seen(s.x, s.y));
    if (sc) sc.until = this.now + (st.broadcastUntil - st.now) + this.rng.range(4, 14);
  }

  /** Прохожие: на улицах круга не меньше want идущих; новых пускает из-за угла — через место, где игрок, и дальше. */
  private flow(at: Vec2, h: number, quota: number, all: boolean, bare: boolean): void {
    const { ctx, rng } = this;
    const { map, nav } = ctx;
    let have = 0;
    for (const c of ctx.entities.near(at.x, at.y, SCENES.reach, near)) {
      if (!c.alive || c.isPlayer || (c.faction !== 'citizen' && c.faction !== 'cwu') || c.moveSpeed < 8) continue;
      if (Math.hypot(c.x - at.x, c.y - at.y) < SCENES.reach && openAir(map, c.x, c.y)) have++;
    }
    const W = SCENES.walkers;
    // На экране пусто — ещё один, сверх нормы (она могла набраться на соседних улицах).
    const want = bare ? Math.max(quota, have + 1) : quota;
    const count = new Map<SceneKind, number>();
    for (const s of this.scenes) count.set(s.kind, (count.get(s.kind) ?? 0) + 1);
    for (let k = all ? want : SCENES.perTick.walkers; k > 0 && have < want; k--) {
      const from = bare ? this.hidden(at, SCENES.shown.from[0], SCENES.shown.from[1]) : this.hidden(at, all ? 60 : W.from[0], W.from[1]);
      if (!from) return;
      const goal = this.beyond(from, at);
      if (goal < 0) continue;
      const a = Math.atan2(nav.worldY(goal) - from.y, nav.worldX(goal) - from.x);
      // Короткая дорога редко ведёт мимо игрока: на экране пусто — сперва к нему на глаза, потом дальше.
      const mid = bare ? this.pass(at) : -1;
      const late = h >= 21 || h < 5;
      const kind: SceneKind | null = late && rng.chance(0.2) && (count.get('reel') ?? 0) < SCENES.kinds.reel.max ? 'reel' : rng.chance(W.pair) && (count.get('stroll') ?? 0) < SCENES.kinds.stroll.max ? 'stroll' : null;
      const c = this.call(from, kind === 'reel' ? (o) => !female(o) : () => true);
      if (!c) return;
      this.take(c, from.x, from.y);
      const b = c.brain as CitizenBrain;
      this.stats.walkers++;
      have++;
      if (!kind) {
        b.mover.goTo(c, ctx, mid >= 0 ? mid : goal);
        b.fsm.change('walk');
        c.facing = a;
        continue;
      }
      // Вдвоём, за разговором; пьяный — и один.
      const s = this.scene(kind, null, from.x, from.y);
      const lead = this.join(s, c, from, at, '', null, true);
      lead.goal = mid >= 0 ? mid : goal;
      if (mid >= 0) lead.then = goal;
      count.set(kind, (count.get(kind) ?? 0) + 1);
      if (kind === 'stroll' || rng.chance(0.5)) {
        const o = this.call(from, kind === 'reel' ? (q) => !female(q) : () => true);
        if (o) {
          const p = { x: from.x - Math.cos(a) * 18, y: from.y - Math.sin(a) * 18 };
          this.take(o, standable(map, p.x, p.y) ? p.x : from.x + 1, standable(map, p.x, p.y) ? p.y : from.y + 1);
          this.join(s, o, from, at, '', null, true).lead = c;
          have++;
        }
      }
      if (s.members.length < SCENES.kinds[kind].size[0]) this.dissolve(s, true);
      else {
        this.scenes.push(s);
        this.stats.opened++;
        this.stats.kinds[kind] = (this.stats.kinds[kind] ?? 0) + 1;
      }
    }
  }

  /** Куда идёт прохожий: улица по другую сторону от игрока (не чужой дом за замком); −1 — не нашлось. */
  private beyond(from: Vec2, at: Vec2): number {
    const { nav, map } = this.ctx;
    const W = SCENES.walkers;
    for (let k = 0; k < 8; k++) {
      const a = Math.atan2(at.y - from.y, at.x - from.x) + this.rng.range(-0.7, 0.7) * (1 + k * 0.25);
      const d = Math.hypot(at.x - from.x, at.y - from.y) + this.rng.range(W.beyond[0], W.beyond[1]);
      const goal = nav.nearestWalkable(from.x + Math.cos(a) * d, from.y + Math.sin(a) * d, 6);
      if (goal >= 0 && !this.avoid.has(nav.zone[goal]) && openAir(map, nav.worldX(goal), nav.worldY(goal))) return goal;
    }
    return -1;
  }

  /** Пути нет (двор за воротами) — гуляющие идут в другую сторону; не вышло и так — расходятся. */
  reroute(m: Member): boolean {
    if (++m.fails > 2) return false;
    const goal = this.beyond(m.c, this.focus() ?? m.c);
    if (goal < 0) return false;
    m.goal = goal;
    m.then = -1;
    return true;
  }

  /** Точка улицы на виду у игрока, через которую пройдёт прохожий; −1 — нет такой. */
  private pass(at: Vec2): number {
    const { nav, map } = this.ctx;
    const P = SCENES.shown.pass;
    for (let k = 0; k < 14; k++) {
      const a = this.rng.range(0, Math.PI * 2);
      const r = this.rng.range(P[0], P[1]);
      const i = nav.nearestWalkable(at.x + Math.cos(a) * r, at.y + Math.sin(a) * r, 1);
      if (i >= 0 && openAir(map, nav.worldX(i), nav.worldY(i)) && this.shows(nav.worldX(i), nav.worldY(i))) return i;
    }
    return -1;
  }

  /** Строка для замера (worldstats). */
  summary(): string {
    const S = this.stats;
    const k = Object.entries(S.kinds).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0)).map(([n, v]) => `${n} ${v}`).join(', ');
    return `сценок ${S.opened} (${k || '—'}), позвано ${S.joined}, прохожих ${S.walkers}, бесед ${this.talk.stats.chats}, реплик ${this.talk.stats.lines}, притихали ${S.hushed}, драк ${S.brawls}, не собралось ${S.failed}; обращение слушают до ${STREET.broadcast.radius} px`;
  }
}
