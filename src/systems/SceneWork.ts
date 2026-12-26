/** Описание системы — docs/crime-scene.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character, SceneAct } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { Vec2 } from '../core/math';
import type { Corpse, Decal } from './CombatSystem';
import type { CrimeScene } from './CrimeScenes';
import { CpBrain } from '../ai/brains/CpBrain';
import { CitizenBrain } from '../ai/brains/CitizenBrain';
import { SCENE_LOOK, SCENE_WORK } from '../config/sceneWork';
import type { BeamKind } from '../config/flashlight';
import { CRIME } from '../config/crime';
import { LAW } from '../config/law';
import { SECURITY } from '../config/security';
import { CP_UNIT, FACTIONS } from '../config/factions';
import { lineOfSight } from '../world/visibility';
import { turnTowards } from '../ai/facing';
import { fmt } from './Radio';
import type { Kit } from './CordonCrew';

export type ClueKind = 'casing' | 'blood' | 'print' | 'thing';

/** Улика на месте: новая → с табличкой → снята на плёнку → в пакете (табличка стоит, пока не снимут оцепление). */
export interface SceneClue {
  x: number;
  y: number;
  kind: ClueKind;
  /** Номер таблички, 0 — ещё не поставили. */
  n: number;
  state: 'new' | 'marked' | 'shot' | 'taken';
  /** След залит гипсом; расстояние до неё смерили (или решили не мерить). */
  cast?: boolean;
  measured?: boolean;
  /** Кто сейчас занят ею. */
  by: Character | null;
  ang: number;
  /** След боя, по которому её нашли: пакуют гильзу — с земли пропадает. */
  decal: Decal | null;
}

/** Меловой контур тела: как оно лежит (место, имя и удар — те же, что у тела: по ним рисуют), до какого времени виден. */
export interface ChalkMark {
  x: number;
  y: number;
  name: string;
  fell: Corpse['fell'];
  until: number;
}

/** Фонарик в руке (отрисовка): откуда, куда светит, докуда. */
export interface Torch {
  x: number;
  y: number;
  ang: number;
  reach: number;
  /** Каким лучом (config/flashlight.ts), его длина, веер до стен, сила 0..1, виден ли огонёк стекла — ставит Flashlights.collect. */
  beam?: BeamKind;
  len?: number;
  fan?: Float32Array;
  power?: number;
  dot?: boolean;
}

/** Одно действие у своего места: что делают руки, сколько, что сказать, что в конце. */
interface Step {
  act: SceneAct;
  time: number;
  low?: boolean;
  say?: string | null;
  /** Ведёт взглядом вокруг направления на цель, рад. */
  sway?: number;
  end?: () => void;
}

/** Дело: встать в (x, y) лицом к (fx, fy) и сделать steps по порядку. */
interface Job {
  scene: CrimeScene;
  kind: string;
  x: number;
  y: number;
  fx: number;
  fy: number;
  steps: Step[];
  i: number;
  left: number;
  walked: number;
  clue: SceneClue | null;
}

/** Ход работы на месте: что найдено, что сделано. */
interface Plan {
  clues: SceneClue[];
  known: Set<Corpse>;
  shot: Set<Corpse>;
  asked: Set<Character>;
  nextN: number;
  over: boolean;
  recruitAt: number;
  /** Кейс следователя раскрыт; он уже мерил рулеткой. */
  kit: boolean;
  pulled: boolean;
}

const near: Character[] = [];
/** Из каких занятий берут на место (остальные — заняты делом). */
const FREE: ReadonlySet<string> = new Set(['patrol', 'patrol-again', 'post', 'follow', 'hunt']);

/**
 * Работа на месте преступления и осмотр улиц (SCENE_WORK). На месте у каждого своё дело: следователь осматривает тело,
 * ставит таблички у улик, записывает и докладывает; помощники (следователи рядом) снимают, пакуют, опрашивают, осматривают
 * землю вокруг; патрульные ходят вдоль ленты и отводят прохожих; медик щупает пульс, пишет, застёгивает мешок. На
 * прочёсывании и поиске юнит не стоит столбом: присаживается к следам, светит по углам, докладывает. Действие —
 * Character.act (рисует entities/poses.ts), логику боя и закона не трогает.
 */
export class SceneWork {
  enabled = true;
  readonly stats = { jobs: 0, marked: 0, photos: 0, bagged: 0, asked: 0, halted: 0, assists: 0, guards: 0, moved: 0, glances: 0, dropped: 0, measured: 0 };
  /** Меловые контуры тел (остаются и после того, как тело унесли). */
  readonly chalks: ChalkMark[] = [];
  private readonly torchList: Torch[] = [];
  private readonly rng: Rng;
  private readonly plans = new WeakMap<CrimeScene, Plan>();
  private readonly jobs = new Map<Character, Job>();
  private readonly haltAt = new WeakMap<Character, number>();
  /** Рулетка: откуда тянут (кто держит — ключ) и к какой улике. */
  readonly tapes = new Map<Character, { x: number; y: number; to: SceneClue }>();
  /** Осмотр на прочёсывании: куда смотрел, чем занят, когда вызывали в последний раз. */
  private readonly glances = new WeakMap<Character, { base: number; at: number; last: number; act: SceneAct }>();

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x5ce4e);
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  // ───────────────────────────── действие рук ─────────────────────────────

  /** Занять руки делом: фаза идёт от начала, держится, пока вызывают (и ещё hold с — упрощённая симуляция думает реже). */
  act(c: Character, kind: SceneAct, low = false, hold = 0.35): void {
    const now = this.now;
    // Пригнулся под лентой — сперва пройдёт.
    if (kind === 'calm' && c.act === 'duck' && c.actUntil > now) return;
    if (c.act !== kind || c.actUntil < now) {
      c.act = kind;
      c.actAt = now;
    }
    c.actLow = low;
    c.actUntil = now + hold;
  }

  // ───────────────────────────── улики ─────────────────────────────

  private plan(s: CrimeScene): Plan {
    let p = this.plans.get(s);
    if (!p) {
      p = { clues: [], known: new Set(), shot: new Set(), asked: new Set(), nextN: 1, over: false, recruitAt: 0, kit: false, pulled: false };
      this.plans.set(s, p);
    }
    return p;
  }

  /** Улики места (для отрисовки и тестов). */
  cluesOf(s: CrimeScene): readonly SceneClue[] {
    return this.plans.get(s)?.clues ?? [];
  }

  /**
   * Место открыто или рядом нашли ещё одно тело: следы у новых тел — сразу, пока не стёрлись (гильзы лежат
   * недолго). Настоящие следы боя и улики следствия (Casework), мало — отпечатки подошв и мелочь внутри ленты.
   */
  survey(s: CrimeScene): void {
    if (!this.enabled) return;
    const W = SCENE_WORK.clues;
    const { ctx } = this;
    const p = this.plan(s);
    for (const k of s.bodies) {
      if (p.known.has(k)) continue;
      p.known.add(k);
      p.over = false;
      const add = (x: number, y: number, kind: ClueKind, ang: number, decal: Decal | null): boolean => {
        if (p.clues.length >= W.max || Math.hypot(x - k.x, y - k.y) > W.reach) return false;
        if (s.bodies.some((o) => Math.hypot(o.x - x, o.y - y) < W.body) || p.clues.some((o) => Math.hypot(o.x - x, o.y - y) < W.gap)) return false;
        if (ctx.nav.nearestWalkable(x, y, 1) < 0 || !lineOfSight(ctx.map, k.x, k.y, x, y)) return false;
        p.clues.push({ x, y, kind, n: 0, state: 'new', by: null, ang, decal });
        return true;
      };
      for (let i = ctx.combat.decals.length - 1; i >= 0 && p.clues.length < W.max; i--) {
        const d = ctx.combat.decals[i];
        if (d.until <= ctx.combat.now) continue;
        if (d.kind === 'casing') add(d.x, d.y, 'casing', d.ang, d);
        else if (d.kind === 'blood' && d.size > 0.5) add(d.x, d.y, 'blood', d.ang, d);
      }
      if (ctx.casework?.enabled) for (const e of ctx.casework.pool) if (e.kind !== 'prints') add(e.x, e.y, e.kind, this.rng.range(0, Math.PI), null);
      const cells = [...s.cells];
      const mw = ctx.map.width;
      const ts = ctx.map.tileSize;
      for (let k0 = 0; k0 < 24 && p.clues.length < W.min && cells.length; k0++) {
        const c = this.rng.pick(cells);
        add(((c % mw) + this.rng.range(0.2, 0.8)) * ts, (Math.floor(c / mw) + this.rng.range(0.2, 0.8)) * ts, this.rng.chance(0.6) ? 'print' : 'thing', this.rng.range(0, Math.PI * 2), null);
      }
    }
  }

  // ───────────────────────────── люди ─────────────────────────────

  /** Набрать помощников следователю и патрульных к ленте из тех, кто рядом и свободен. */
  private recruit(s: CrimeScene): void {
    const T = SCENE_WORK.team;
    const p = this.plan(s);
    if (this.now < p.recruitAt) return;
    p.recruitAt = this.now + T.every;
    const at = (c: Character): CpBrain | null => (c.alive && c.brain instanceof CpBrain && c.brain.scene === s ? c.brain : null);
    for (let i = s.team.length - 1; i >= 0; i--) if (!at(s.team[i])) s.team.splice(i, 1);
    // Осмотр закончен — новых не зовут.
    if (s.investigatedAt >= 0) return;
    const count = (role: string): number => s.team.filter((c) => at(c)?.sceneRole === role).length;
    // Где-то ещё нет следователя — помощников не набирают: он нужнее там.
    const short = this.ctx.war.scenes.list.some((o) => !o.closed && o.investigatedAt < 0 && !o.investigator);
    if (!short && count('assist') < T.assist.max && s.investigator) {
      const c = this.free(s, T.assist.seek, (o) => o.rank === CP_UNIT.su1);
      if (c) this.join(s, c, 'assist');
    }
    // Кто ставит оцепление, потом встанет у ленты — лишних не зовут.
    if (count('guard') + this.ctx.cordons.crewOf(s) < T.guard.max && this.ctx.war.scenes.now - s.since >= T.guard.after) {
      const c = this.free(s, T.guard.seek, (o, b) => o.rank !== CP_UNIT.su1 && !b.lead && !b.activeCall()?.urgent);
      if (c) this.join(s, c, 'guard');
    }
  }

  /** Снять на место s ближайшего помощника — или главного, который на своём месте уже доложил. Вызывает CrimeScenes. */
  spare(s: CrimeScene): Character | null {
    if (!this.enabled) return null;
    let best: Character | null = null;
    let from: CrimeScene | null = null;
    let bd: number = CRIME.scene.seek;
    for (const o of this.ctx.war.scenes.list) {
      if (o.closed) continue;
      for (const c of [o.investigator, ...o.team]) {
        const b = c?.brain;
        if (!c?.alive || c.downed || !(b instanceof CpBrain) || b.scene !== o || b.fsm.current !== 'scene') continue;
        if (b.sceneRole !== 'assist' && (b.sceneRole !== 'investigate' || o.investigatedAt < 0 || o === s)) continue;
        const d = Math.hypot(c.x - s.x, c.y - s.y);
        if (d >= bd) continue;
        bd = d;
        best = c;
        from = o;
      }
    }
    if (!best || !from) return null;
    const i = from.team.indexOf(best);
    if (i >= 0) from.team.splice(i, 1);
    else from.investigator = null;
    (best.brain as CpBrain).releaseScene(from);
    this.stats.moved++;
    return best;
  }

  private join(s: CrimeScene, c: Character, role: 'assist' | 'guard'): void {
    s.team.push(c);
    (c.brain as CpBrain).assignScene(s, role);
    if (role === 'assist') this.stats.assists++;
    else this.stats.guards++;
  }

  /** Свободный патрульный у точки — в наряд оцепления (не следователь, не ведущий, не на срочном вызове). */
  handy(x: number, y: number, seek: number): Character | null {
    return this.free({ x, y }, seek, (c, b) => c.rank !== CP_UNIT.su1 && c.rank !== CP_UNIT.ofc && c.rank !== CP_UNIT.insp && c.rank !== CP_UNIT.su2 && !b.lead && !b.activeCall()?.urgent);
  }

  /** Поставил оцепление — остаётся постовым у ленты (если постовых ещё мало). */
  guard(s: CrimeScene, c: Character): void {
    const b = c.brain;
    if (s.closed || !this.enabled || !(b instanceof CpBrain) || b.scene || c.downed || !c.alive) return;
    const n = s.team.filter((o) => o.alive && o.brain instanceof CpBrain && o.brain.scene === s && o.brain.sceneRole === 'guard').length;
    if (n < SCENE_WORK.team.guard.max) this.join(s, c, 'guard');
  }

  /** Наряда не нашлось — ограждение ставит тот, кто уже работает на месте: офицер, помощник, под конец — сам следователь. */
  staff(s: CrimeScene): Character | null {
    let best: Character | null = null;
    let bs = Infinity;
    for (const c of [s.officer, ...s.team, s.investigator]) {
      const b = c?.brain;
      if (!c?.alive || c.downed || !(b instanceof CpBrain) || b.scene !== s || b.crew || b.fsm.current !== 'scene' || !this.at(s, c)) continue;
      const v = b.sceneRole === 'guard' ? 0 : b.sceneRole === 'assist' ? 1 : 2;
      // Следователь сперва закончит с телом.
      if (v === 2 && (!s.corpse.scanned || this.jobs.get(c)?.kind === 'body')) continue;
      if (v < bs) {
        bs = v;
        best = c;
      }
    }
    return best;
  }

  /** Кто из постовых починит упавшее: ближний к нему; починит — вернётся к своему делу. */
  keeper(s: CrimeScene, k: Kit): Character | null {
    const at = k.pieces.find((p) => p.state === 'down') ?? k.spans.find((q) => q.state === 'torn')?.a;
    let best: Character | null = null;
    let bd = Infinity;
    for (const c of s.team) {
      const b = c.brain;
      if (!c.alive || c.downed || !(b instanceof CpBrain) || b.scene !== s || b.crew || b.sceneRole !== 'guard' || b.fsm.current !== 'scene') continue;
      const d = at ? Math.hypot(at.x - c.x, at.y - c.y) : 0;
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  }

  private free(s: Vec2, seek: number, ok: (c: Character, b: CpBrain) => boolean): Character | null {
    let best: Character | null = null;
    let bd = seek;
    for (const c of this.ctx.entities.list) {
      const b = c.brain;
      if (!c.alive || c.isPlayer || c.downed || !(b instanceof CpBrain) || b.scene || b.crew || b.guardPost || b.medicStation || b.rally || b.raidPost || b.formation || b.ward || b.target) continue;
      if ((b.duty && b.duty !== 'squad') || c.cadet || c.law.phase !== 'none' || !FREE.has(b.fsm.current) || b.gunner.target || !this.ctx.war.inCity(c.x, c.y)) continue;
      if (c.health < c.maxHealth * 0.5 || !ok(c, b)) continue;
      const d = Math.hypot(c.x - s.x, c.y - s.y);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  }

  /** Ушёл с места (бой, другое дело, оцепление сняли): улика свободна, руки — тоже. */
  leave(c: Character): void {
    const j = this.jobs.get(c);
    if (j?.clue?.by === c) j.clue.by = null;
    this.jobs.delete(c);
    this.tapes.delete(c);
    c.act = '';
    c.actUntil = -1e9;
    c.actLow = false;
  }

  /** Фонарики, которые сейчас светят (для Lighting и луча): список переиспользуется; под крышей (covered) — не видно. */
  torches(covered?: ((x: number, y: number) => number) | null): readonly Torch[] {
    const out = this.torchList;
    out.length = 0;
    if (!this.enabled) return out;
    const now = this.now;
    const L = SCENE_LOOK.torch;
    for (const c of this.ctx.entities.list) {
      if (!c.act || c.actUntil <= now || !c.alive || (c.act !== 'torch' && c.act !== 'inspect')) continue;
      if (!c.visible || (covered && covered(c.x, c.y) > 0.5)) continue;
      out.push({ x: c.x, y: c.y, ang: c.facing, reach: c.act === 'torch' ? L.ahead : L.low });
    }
    return out;
  }

  update(): void {
    if (!this.enabled) return;
    for (let i = this.chalks.length - 1; i >= 0; i--) if (this.chalks[i].until <= this.now) this.chalks.splice(i, 1);
    for (const s of this.ctx.war.scenes.list) if (!s.closed) this.recruit(s);
    for (const [c, j] of this.jobs) if (!c.alive || j.scene.closed || !(c.brain instanceof CpBrain) || c.brain.scene !== j.scene) this.leave(c);
  }

  // ───────────────────────────── ход дела ─────────────────────────────

  /** Тик юнита на месте (CpBrain, состояние scene). false — дел больше нет. */
  step(b: CpBrain, s: CrimeScene, dt: number): boolean {
    const W = SCENE_WORK;
    const c = b.self;
    let j = this.jobs.get(c);
    if (j && j.scene !== s) {
      this.leave(c);
      j = undefined;
    }
    if (!j) {
      j = this.next(b, s);
      if (j.clue) j.clue.by = c;
      this.jobs.set(c, j);
      this.stats.jobs++;
      b.repath = 0;
    }
    const d = Math.hypot(j.x - c.x, j.y - c.y);
    if (d > W.arrive && j.i < 0) {
      const there = this.at(s, c);
      b.mover.speed = LAW.cpWalkSpeed * (there ? W.walk : CRIME.scene.speed);
      if (there) this.act(c, this.tapes.has(c) ? 'measure' : 'calm');
      b.goToPoint(j, dt, 2);
      if (there && (j.walked += dt) > W.giveUp) this.drop(c, j);
      return true;
    }
    b.mover.stop();
    if (j.i < 0) this.start(c, j, 0);
    const st = j.steps[j.i];
    let face = Math.atan2(j.fy - c.y, j.fx - c.x);
    if (st.sway) face += Math.sin(this.now * W.guard.rate + c.id) * st.sway;
    if (b.sceneRole === 'guard' && this.halt(c, s, dt)) return true;
    turnTowards(c, face, dt, st.sway ? 2 : 6);
    this.act(c, st.act, st.low);
    // Вспышка камеры: свет и щелчок — эффектом боя (логика его не читает).
    if (st.act === 'photo') {
      const at = st.time * (1 - W.flash);
      if (j.left > at && j.left - dt <= at) {
        this.stats.photos++;
        this.ctx.combat.emit('photo', c.x + Math.cos(c.facing) * 5, c.y + Math.sin(c.facing) * 5, c.facing, null, c);
      }
    }
    if ((j.left -= dt) > 0) return true;
    st.end?.();
    if (j.i + 1 < j.steps.length) this.start(c, j, j.i + 1);
    else {
      if (j.clue?.by === c) j.clue.by = null;
      this.jobs.delete(c);
    }
    return true;
  }

  private start(c: Character, j: Job, i: number): void {
    j.i = i;
    const st = j.steps[i];
    j.left = st.time;
    // То же движение подряд — с начала.
    c.act = '';
    if (st.say) c.say(st.say, this.now, 2.5);
  }

  /** Не дойти: улика за козлами или в толчее — пропускаем. */
  private drop(c: Character, j: Job): void {
    this.stats.dropped++;
    if (j.clue) {
      if (j.kind !== 'measure' && j.kind !== 'pin') j.clue.state = 'taken';
      j.clue.by = null;
    }
    this.tapes.delete(c);
    this.jobs.delete(c);
    c.brain?.mover.stop();
  }

  /** Уже на месте: внутри ленты или рядом с телом. */
  private at(s: CrimeScene, c: Character): boolean {
    return this.ctx.war.scenes.inScene(s, c.x, c.y) || s.bodies.some((k) => Math.hypot(k.x - c.x, k.y - c.y) < SCENE_WORK.near);
  }

  // ───────────────────────────── что дальше ─────────────────────────────

  private next(b: CpBrain, s: CrimeScene): Job {
    return b.sceneRole === 'investigate' ? this.lead(b.self, s) : b.sceneRole === 'assist' ? this.assist(b.self, s) : this.watch(b.self, s);
  }

  private job(s: CrimeScene, c: Character, kind: string, f: Vec2, r0: number, r1: number, steps: Step[], clue: SceneClue | null = null): Job {
    const p = this.stand(c, f, r0, r1);
    return { scene: s, kind, x: p.x, y: p.y, fx: f.x, fy: f.y, steps, i: -1, left: 0, walked: 0, clue };
  }

  /**
   * Где встать у точки: в r0..r1 px от неё, не за стеной, не на месте другого; лучше не снизу (снизу — спиной к нам: рук и
   * предметов не видно).
   */
  private stand(c: Character, f: Vec2, r0: number, r1: number): Vec2 {
    const { nav, map } = this.ctx;
    const R = Math.ceil(r1 / nav.ts) + 1;
    const a0 = nav.nearestWalkable(f.x, f.y, 3);
    if (a0 < 0) return { x: c.x, y: c.y };
    const ax = nav.ax(a0);
    const ay = nav.ay(a0);
    let best: Vec2 | null = null;
    let bs = Infinity;
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        const x = ax + dx;
        const y = ay + dy;
        if (x < 0 || y < 0 || x >= nav.w || y >= nav.h) continue;
        const a = y * nav.w + x;
        if (!nav.walk[a]) continue;
        const wx = nav.worldX(a);
        const wy = nav.worldY(a);
        const d = Math.hypot(wx - f.x, wy - f.y);
        if (d < r0 || d > r1) continue;
        let sc = Math.abs(d - (r0 + r1) / 2) * 0.4 + Math.hypot(wx - c.x, wy - c.y) * 0.08 + (wy > f.y + 8 ? 16 : 0);
        for (const [o, j] of this.jobs) if (o !== c && Math.hypot(j.x - wx, j.y - wy) < SCENE_WORK.spacing) sc += 200;
        if (sc >= bs || !lineOfSight(map, f.x, f.y, wx, wy)) continue;
        bs = sc;
        best = { x: wx, y: wy };
      }
    }
    return best ?? { x: nav.worldX(a0), y: nav.worldY(a0) };
  }

  private line(list: readonly string[], chance = 1): string | null {
    return this.rng.chance(chance) ? this.rng.pick(list) : null;
  }

  /** Ближайшая свободная улика в нужном состоянии. */
  private clue(c: Character, s: CrimeScene, ...states: SceneClue['state'][]): SceneClue | null {
    let best: SceneClue | null = null;
    let bd = Infinity;
    for (const q of this.plan(s).clues) {
      if (q.by || !states.includes(q.state)) continue;
      const d = Math.hypot(q.x - c.x, q.y - c.y);
      if (d < bd) {
        bd = d;
        best = q;
      }
    }
    return best;
  }

  private markSteps(s: CrimeScene, q: SceneClue): Step[] {
    const T = SCENE_WORK.time;
    const L = SCENE_WORK.lines;
    const p = this.plan(s);
    return [
      { act: 'inspect', time: T.peer, low: true },
      // Вещь могли держать в руках — порошок и кисть.
      ...(q.kind === 'thing' ? [{ act: 'dust' as const, time: T.dust, low: true, say: this.line(L.dust, 0.6) }] : []),
      {
        act: 'mark', time: T.mark, low: true, end: () => {
          q.n = p.nextN++;
          q.state = 'marked';
          this.stats.marked++;
        },
        say: this.rng.chance(0.6) ? fmt(this.rng.pick(q.kind === 'blood' ? L.markBlood : q.kind === 'print' ? L.markPrint : L.mark), { n: String(p.nextN) }) : null,
      },
    ];
  }

  private photoStep(q: SceneClue | null, k: Corpse | null, s: CrimeScene): Step {
    return {
      act: 'photo', time: SCENE_WORK.time.photo, say: this.line(SCENE_WORK.lines.photo, 0.35), end: () => {
        if (q) q.state = 'shot';
        if (k) this.plan(s).shot.add(k);
      },
    };
  }

  /** След подошвы не поднять — заливают гипсом; остальное — сразу в пакет. */
  private bagSteps(q: SceneClue): Step[] {
    const cast: Step = { act: 'cast', time: SCENE_WORK.time.cast, low: true, say: this.line(SCENE_WORK.lines.cast, 0.6), end: () => { q.cast = true; } };
    return q.kind === 'print' ? [cast, this.bagStep(q)] : [this.bagStep(q)];
  }

  private bagStep(q: SceneClue): Step {
    return {
      act: 'bag', time: SCENE_WORK.time.bag, low: true, say: this.line(SCENE_WORK.lines.bag, 0.5), end: () => {
        q.state = 'taken';
        this.stats.bagged++;
        if (q.kind === 'casing' && q.decal) {
          const i = this.ctx.combat.decals.indexOf(q.decal);
          if (i >= 0) this.ctx.combat.decals.splice(i, 1);
        }
      },
    };
  }

  /** Главный: тело — улики — оглядел место и записал — доклад; потом ждёт снятия ленты, не сидя без дела. */
  private lead(c: Character, s: CrimeScene): Job {
    const T = SCENE_WORK.time;
    const L = SCENE_WORK.lines;
    const { ctx } = this;
    const scenes = ctx.war.scenes;
    const p = this.plan(s);
    const k = scenes.nextBody(s, 'scan');
    if (k) {
      p.over = false;
      // Первым делом — раскрыть кейс рядом с телом.
      const kit = !p.kit && ctx.cordons.enabled;
      p.kit = true;
      return this.job(s, c, 'body', k, 12, 30, [
        ...(kit ? [{ act: 'place' as const, time: T.kit, low: true, say: this.line(L.kit, 0.7), end: () => this.openCase(c, s, k) }] : []),
        { act: 'look', time: T.look, say: this.line(L.body) },
        { act: 'inspect', time: T.scan, low: true, end: () => ctx.crime.investigate(k, c) },
        { act: 'chalk', time: T.chalk, low: true, end: () => { if (!k.covered) this.chalks.push({ x: k.x, y: k.y, name: k.name, fell: k.fell, until: this.now + SCENE_LOOK.outline.time }); } },
      ]);
    }
    const helped = s.team.some((o) => o.alive && o.brain instanceof CpBrain && o.brain.scene === s && o.brain.sceneRole === 'assist');
    // Времени мало (оцепление скоро снимут) — осталось только доложить.
    const late = scenes.now - s.since > CRIME.scene.maxTime - 25;
    if (s.investigatedAt < 0 && !late) {
      const pull = helped ? null : this.measure(c, s, true);
      if (pull) return pull;
      const q = this.clue(c, s, 'new');
      if (q) return this.job(s, c, 'mark', q, 6, 24, helped ? this.markSteps(s, q) : [...this.markSteps(s, q), this.photoStep(q, null, s), ...this.bagSteps(q)], q);
      // Помощники не успевают — сам.
      const w = this.clue(c, s, 'marked', 'shot');
      if (w) return this.job(s, c, 'bag', w, 6, 24, w.state === 'marked' ? [this.photoStep(w, null, s), ...this.bagSteps(w)] : this.bagSteps(w), w);
    }
    if (!p.over) {
      p.over = true;
      return this.job(s, c, 'over', s, 30, 70, [
        { act: 'think', time: T.think, sway: 0.6, say: this.line(L.over) },
        { act: 'sketch', time: T.sketch, sway: 0.4 },
        { act: 'note', time: T.note / 2 },
        { act: 'radio', time: T.report, say: s.investigatedAt < 0 ? this.line(L.report) : null, end: () => scenes.investigated(s) },
      ]);
    }
    if (s.investigatedAt < 0) scenes.investigated(s);
    // Доложил — собирает кейс.
    const box = ctx.cordons.piece(s, 'case');
    if (box) return this.job(s, c, 'kit', box, 8, 20, [{ act: 'take', time: T.kit, low: true, end: () => ctx.cordons.pick(s, 'case') }]);
    return this.witness(c, s) ?? this.idle(c, s);
  }

  /** Помощник: снимает тело и улики, пакует снятое, опрашивает, осматривает землю вокруг. */
  private assist(c: Character, s: CrimeScene): Job {
    const { ctx } = this;
    const p = this.plan(s);
    const k = s.bodies.find((o) => !p.shot.has(o) && !o.covered && ctx.combat.corpses.includes(o) && ![...this.jobs.values()].some((j) => j.scene === s && j.kind === 'shoot' && j.fx === o.x && j.fy === o.y));
    if (k) return this.job(s, c, 'shoot', k, 24, 46, [this.photoStep(null, null, s), this.photoStep(null, k, s)]);
    const pull = this.measure(c, s);
    if (pull) return pull;
    const q = this.clue(c, s, 'marked', 'shot');
    if (q) return this.job(s, c, 'bag', q, 6, 24, q.state === 'marked' ? [this.photoStep(q, null, s), ...this.bagSteps(q)] : this.bagSteps(q), q);
    const w = this.rng.chance(0.5) ? this.witness(c, s) : null;
    if (w) return w;
    return s.investigatedAt < 0 ? this.comb(c, s) : this.idle(c, s);
  }

  /** Кейс — рядом с телом, сбоку от следователя. */
  private openCase(c: Character, s: CrimeScene, k: Corpse): void {
    const { map } = this.ctx;
    const ts = map.tileSize;
    for (const dx of [Math.sign(c.x - k.x) * 20 || 20, -20, 30, -30]) {
      const x = c.x + dx;
      const y = c.y + 8;
      if (map.isSolid(Math.floor(x / ts), Math.floor(y / ts)) || s.bodies.some((o) => Math.hypot(o.x - x, o.y - y) < 20)) continue;
      this.ctx.cordons.put(s, 'case', x, y);
      return;
    }
  }

  /** Рулетка: конец — у тела, сам идёт к улике, читает расстояние. */
  private measure(c: Character, s: CrimeScene, alone = false): Job | null {
    const T = SCENE_WORK.time;
    const held = this.tapes.get(c);
    if (held) {
      const q = held.to;
      const m = Math.hypot(q.x - held.x, q.y - held.y) / 32;
      return this.job(s, c, 'measure', q, 4, 20, [
        { act: 'measure', time: T.read, say: fmt(this.rng.pick(SCENE_WORK.lines.measure), { n: m.toFixed(1).replace('.', ',') }), end: () => { this.tapes.delete(c); this.stats.measured++; } },
        { act: 'note', time: 1.2 },
      ], q);
    }
    // Помощник меряет то, что уже отмечено; следователь без помощника — один раз за место, перед табличкой.
    const p = this.plan(s);
    if (alone && p.pulled) return null;
    const q = alone ? this.clue(c, s, 'new') : this.clue(c, s, 'marked', 'shot');
    if (!q || q.measured) return null;
    q.measured = true;
    const k = s.bodies.find((o) => Math.hypot(o.x - q.x, o.y - q.y) > 34 && lineOfSight(this.ctx.map, o.x, o.y, q.x, q.y));
    if (!k || (!alone && !this.rng.chance(SCENE_WORK.measure))) return null;
    if (alone) p.pulled = true;
    return this.job(s, c, 'pin', k, 10, 26, [{ act: 'place', time: T.pin, low: true, end: () => this.tapes.set(c, { x: k.x, y: k.y, to: q }) }], q);
  }

  /** Осмотреть землю вокруг: присел, посмотрел, дальше. */
  private comb(c: Character, s: CrimeScene): Job {
    const W = SCENE_WORK;
    const k = this.rng.pick(s.bodies);
    const a = this.rng.range(0, Math.PI * 2);
    const r = this.rng.range(0.35, 1) * W.comb;
    let f: Vec2 = { x: k.x + Math.cos(a) * r, y: k.y + Math.sin(a) * r };
    if (!lineOfSight(this.ctx.map, k.x, k.y, f.x, f.y)) f = { x: k.x, y: k.y };
    return this.job(s, c, 'comb', f, 6, 26, [{ act: 'inspect', time: W.time.comb, low: true, say: this.line(W.lines.comb, 0.25) }, { act: 'look', time: 1, sway: 0.9 }]);
  }

  /** Опросить стоящего рядом прохожего (сами показания — у Suspects: здесь только разговор). */
  private witness(c: Character, s: CrimeScene): Job | null {
    const W = SCENE_WORK;
    const p = this.plan(s);
    const { ctx } = this;
    let best: Character | null = null;
    let bd: number = W.witness.seek;
    for (const o of ctx.entities.near(s.x, s.y, W.witness.seek, near)) {
      if (!o.alive || o.isPlayer || o.downed || o.asleep || (o.faction !== 'citizen' && o.faction !== 'cwu') || !(o.brain instanceof CitizenBrain)) continue;
      if (p.asked.has(o) || !o.brain.askable || o.law.phase !== 'none' || o === s.medic || !ctx.war.outdoors(o) || ctx.economy.queue.includes(o)) continue;
      const d = Math.hypot(o.x - c.x, o.y - c.y);
      if (d < bd && lineOfSight(ctx.map, s.x, s.y, o.x, o.y)) {
        bd = d;
        best = o;
      }
    }
    if (!best) return null;
    const o = best;
    p.asked.add(o);
    (o.brain as CitizenBrain).holdOn(this.now + W.witness.hold, Math.atan2(c.y - o.y, c.x - o.x));
    this.stats.asked++;
    const here = (): boolean => o.alive && Math.hypot(o.x - c.x, o.y - c.y) < 70 && o.law.phase === 'none';
    return this.job(s, c, 'witness', o, 16, 34, [
      { act: 'calm', time: 1.4, say: this.line(W.lines.witness), end: () => { if (here()) o.say(this.rng.pick(W.lines.answer), this.now, 2.5); } },
      { act: 'note', time: W.time.witness, end: () => { if (here()) c.nodAt = this.now; } },
    ]);
  }

  /** Ждёт: записывает, оглядывается, подходит к своим. */
  private idle(c: Character, s: CrimeScene): Job {
    const T = SCENE_WORK.time;
    const r = this.rng.next();
    if (r < 0.35) return this.comb(c, s);
    return this.job(s, c, 'idle', s, 24, 70, r < 0.7 ? [{ act: 'note', time: T.note }, { act: 'look', time: T.idle, sway: 0.9 }] : [{ act: 'think', time: T.think, sway: 0.5 }, { act: 'look', time: T.idle, sway: 1.1 }]);
  }

  /** Постовой у ленты: место у края лицом наружу, потом другое; иногда — к следователю или по рации. */
  private watch(c: Character, s: CrimeScene): Job {
    const G = SCENE_WORK.guard;
    const L = SCENE_WORK.lines;
    const { ctx } = this;
    const prev = this.posted.get(c) === s;
    const inv = s.investigator;
    if (prev && inv?.alive && this.at(s, inv) && this.rng.chance(G.lead)) {
      return this.job(s, c, 'news', inv, 20, 40, [{
        act: 'calm', time: 2.2, say: this.line(L.ask), end: () => {
          if (inv.alive && Math.hypot(inv.x - c.x, inv.y - c.y) < 80) inv.say(this.rng.pick(L.reply), this.now, 2);
          c.nodAt = this.now + 0.4;
        },
      }]);
    }
    let best: Vec2 | null = null;
    let bs = -Infinity;
    for (const e of s.edge) {
      const a = ctx.nav.nearestWalkable(e.x, e.y, 2);
      if (a < 0) continue;
      const q = { x: ctx.nav.worldX(a), y: ctx.nav.worldY(a) };
      const d = Math.hypot(q.x - c.x, q.y - c.y);
      let sc = prev ? (d < G.step ? -80 : -Math.abs(d - 80) * 0.3) : -d;
      for (const [o, j] of this.jobs) if (o !== c && j.scene === s && j.kind === 'watch' && Math.hypot(j.x - q.x, j.y - q.y) < 60) sc -= 150;
      sc += this.rng.range(0, 30);
      if (sc > bs) {
        bs = sc;
        best = q;
      }
    }
    const p = best ?? { x: c.x, y: c.y };
    this.posted.set(c, s);
    const out = Math.atan2(p.y - s.y, p.x - s.x);
    const steps: Step[] = [{ act: 'calm', time: this.rng.range(G.stay[0], G.stay[1]), sway: G.sway, say: prev ? null : this.line(CRIME.scene.lines.guard) }];
    if (this.rng.chance(G.ground)) steps.push({ act: 'inspect', time: SCENE_WORK.time.comb, low: true, say: this.line(L.comb, 0.2) });
    if (this.rng.chance(G.radio)) steps.push({ act: 'radio', time: 2.4, say: this.line(SECURITY.lines.postRadio) });
    return { scene: s, kind: 'watch', x: p.x, y: p.y, fx: p.x + Math.cos(out) * 60, fy: p.y + Math.sin(out) * 60, steps, i: -1, left: 0, walked: 0, clue: null };
  }

  /** На каком месте он уже стоял у ленты (первое место — ближайшее, дальше — обход). */
  private readonly posted = new WeakMap<Character, CrimeScene>();
  private readonly halting = new WeakMap<Character, { who: Character; until: number }>();

  /** Прохожий идёт к ленте: ладонь вперёд, окрик. true — занят им. */
  private halt(c: Character, s: CrimeScene, dt: number): boolean {
    const G = SCENE_WORK.guard;
    const now = this.now;
    const h = this.halting.get(c);
    if (h && now < h.until) {
      turnTowards(c, Math.atan2(h.who.y - c.y, h.who.x - c.x), dt, 6);
      // Остановил ладонью — показал, куда обходить.
      const show = h.until - now < G.point;
      if (show && c.act === 'halt') c.say(this.rng.pick(SCENE_WORK.lines.point), now, 1.8);
      this.act(c, show ? 'point' : 'halt');
      return true;
    }
    if (now < (this.haltAt.get(c) ?? 0)) return false;
    this.haltAt.set(c, now + 0.5);
    for (const o of this.ctx.entities.near(c.x, c.y, G.halt, near)) {
      if (!o.alive || o === c || o.moveSpeed < 20 || o === s.medic || FACTIONS[o.faction].authority || o.law.phase !== 'none') continue;
      // Идёт в сторону тела, а не мимо.
      if ((s.x - o.x) * o.vx + (s.y - o.y) * o.vy <= 0 || !lineOfSight(this.ctx.map, c.x, c.y, o.x, o.y)) continue;
      this.haltAt.set(c, now + G.haltEvery);
      this.halting.set(c, { who: o, until: now + G.haltTime });
      this.stats.halted++;
      c.say(this.rng.pick(SCENE_WORK.lines.halt), now, 2.2);
      return true;
    }
    return false;
  }

  // ───────────────────────────── медик ─────────────────────────────

  /** Руки медика у тела: left — сколько осталось из total: пульс и раны, запись, мешок. */
  medic(c: Character, left: number, total: number): void {
    const M = SCENE_WORK.medic;
    const act: SceneAct = left < M.zip ? 'zip' : left > total * (1 - M.pulse) ? 'pulse' : 'note';
    if (act === 'pulse' && c.act !== 'pulse') c.say(this.rng.pick(SCENE_WORK.lines.pulse), this.now, 2);
    this.act(c, act, true);
  }

  // ───────────────────────────── прочёсывание и поиск ─────────────────────────────

  /**
   * Юнит дошёл до точки прочёсывания и осматривает её: присел к следам, светит по углам, доложил — или ведёт взглядом вокруг.
   * Вызывают каждый тик, пока стоит; перерыв — новая точка, новое дело. ground — есть что искать на земле (обычная остановка
   * патруля — нет).
   */
  glance(c: Character, dt: number, ground = true): void {
    const H = SCENE_WORK.hunt;
    const now = this.now;
    let g = this.glances.get(c);
    if (!g || now - g.last > 0.6) {
      const h = this.ctx.routine.hour();
      const dark = h >= H.dark[0] || h < H.dark[1];
      const act: SceneAct = ground && this.rng.chance(H.inspect) ? 'inspect' : dark && this.rng.chance(H.torch) ? 'torch' : this.rng.chance(H.radio) ? 'radio' : 'look';
      g = { base: c.facing, at: now, last: now, act };
      this.glances.set(c, g);
      this.stats.glances++;
      if (act === 'inspect' && this.rng.chance(0.3)) c.say(this.rng.pick(SCENE_WORK.lines.ground), now, 1.8);
    }
    g.last = now;
    if (g.act === 'inspect') {
      this.act(c, 'inspect', true);
      return;
    }
    if (g.act !== 'look') this.act(c, g.act);
    turnTowards(c, g.base + Math.sin((now - g.at) * H.rate) * H.sway, dt, 3);
  }
}
