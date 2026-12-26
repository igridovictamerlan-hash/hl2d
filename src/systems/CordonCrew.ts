/** Описание системы — docs/cordon.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { Vec2 } from '../core/math';
import type { CordonLine } from './cordon';
import type { CrimeScene } from './CrimeScenes';
import { CORDON } from '../config/cordon';
import { CRIME } from '../config/crime';
import { LAW } from '../config/law';
import { CpBrain } from '../ai/brains/CpBrain';
import { turnTowards } from '../ai/facing';
import { T } from '../world/tiles';
import { fmt } from './Radio';
import { HEAVY, layParts, layScene, piece, relayParts, standing, type Piece, type PieceKind, type Span } from './cordonKit';

/** scene — место преступления, storm — зона штурма (Response), post — пост на выходе района (Headquarters), cart — только увезти тележку. */
export type KitKind = 'scene' | 'storm' | 'post' | 'cart';

/** Тележка оцепления: стоит у поста, на ней козлы, ширмы и прожектор. */
export interface Cart {
  id: number;
  x: number;
  y: number;
  /** Куда смотрит дышлом, рад. */
  ang: number;
  home: Vec2;
  homeAng: number;
  load: Record<'trestle' | 'screen' | 'lamp', number>;
  by: Character | null;
  kit: Kit | null;
  state: 'home' | 'push' | 'site' | 'left';
  /** Когда её бросили посреди улицы. */
  since: number;
}

/** Одно оцепление: предметы, ленты, кто его ставит. */
export interface Kit {
  id: number;
  kind: KitKind;
  /** Чьё: место преступления, зона штурма, пост района. */
  owner: object | null;
  x: number;
  y: number;
  r: number;
  pieces: Piece[];
  spans: Span[];
  /** build — ставят, up — стоит, strike — снимают, stray — брошено. */
  phase: 'build' | 'up' | 'strike' | 'stray';
  since: number;
  /** Когда всё стояло впервые; −1 — ещё нет. */
  builtAt: number;
  crew: Set<Character>;
  cart: Cart | null;
  /** Клетки внутри (мирные обходят). */
  cells: ReadonlySet<number> | null;
  /** Следующий набор людей, сколько раз уже искали, кого из нашедших звали. */
  callAt: number;
  tries: number;
  finder: number;
  called: boolean;
  /** Сколько раз тележку не докатили. */
  stuck: number;
  /** Кто при нём стоит и поднимет упавшее (пост района, зона штурма); null — кто рядом. */
  keep: (() => Character | null) | null;
}

type Deed = 'cart' | 'park' | 'lift' | 'place' | 'tie' | 'run' | 'take' | 'untie' | 'roll' | 'stow' | 'home' | 'wait';

interface Task {
  deed: Deed;
  x: number;
  y: number;
  fx: number;
  fy: number;
  /** Сколько осталось руками; −1 — ещё идёт. */
  left: number;
  total: number;
  until: number;
  piece: Piece | null;
  span: Span | null;
}

/** Кто работает с оцеплением: его дело, что в руках, какую тележку толкает. */
export interface Hand {
  c: Character;
  kit: Kit;
  task: Task | null;
  hold: { kind: PieceKind; n: number } | null;
  cart: Cart | null;
  /** За тележкой послан он. */
  fetch: boolean;
  /** Только эти проходы (лента зоны штурма); null — всё. */
  rows: ReadonlySet<number> | null;
  done: (() => void) | null;
  /** Когда последний раз был при деле. */
  seen: number;
  /** Ленту ведёт дальше от той же опоры. */
  chain: Piece | null;
}

const near: Character[] = [];
/** Мирные: обходят оцепление. */
const PEOPLE: ReadonlySet<string> = new Set(['citizen', 'cwu', 'vort']);

/** Расстояние от точки до отрезка a—b и где на нём ближайшее место (0..1). */
function toSpan(x: number, y: number, a: Vec2, b: Vec2): { d: number; t: number; side: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l = dx * dx + dy * dy || 1;
  const t = ((x - a.x) * dx + (y - a.y) * dy) / l;
  const k = Math.max(0, Math.min(1, t));
  return { d: Math.hypot(a.x + dx * k - x, a.y + dy * k - y), t, side: Math.sign((x - a.x) * dy - (y - a.y) * dx) };
}

/**
 * Оцепление руками: козлы, конусы, стойки и лента не возникают из воздуха — их привозят на тележке с ближайшего поста, ставят по одному и
 * тянут ленту от опоры к опоре, а потом снимают, складывают и увозят. Где что стоит — systems/cordonKit.ts. Наряд — свободные
 * патрульные рядом (состояние crew CpBrain); поставили — остаются у ленты постовыми. Бегущий сносит конусы и рвёт ленту — поднимут. Красный
 * код — бросают как есть, заберут после. Выключено (enabled) — всё стоит сразу, как раньше.
 */
export class CordonCrew {
  enabled = true;
  readonly kits: Kit[] = [];
  readonly carts: Cart[] = [];
  readonly stats = { kits: 0, built: 0, buildTime: 0, placed: 0, tapes: 0, taken: 0, rolled: 0, carts: 0, parked: 0, home: 0, hauled: 0, knocked: 0, torn: 0, fixed: 0, ducked: 0, dropped: 0, stray: 0, strayTaken: 0, vanished: 0, called: 0, stuck: 0 };
  private readonly hands = new Map<Character, Hand>();
  private readonly rng: Rng;
  private nextId = 1;
  private readyCarts = false;
  private readonly touched = new WeakMap<Character, number>();
  /** Плата за шаг внутри готовых оцеплений: клетки всех сразу (пересобирается, когда меняется набор). */
  private zones: ReadonlySet<number>[] = [];

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0xc02d);
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  /** Оцепление этого места (зоны, поста). */
  of(owner: object): Kit | null {
    return this.kits.find((k) => k.owner === owner && k.phase !== 'stray' && k.phase !== 'strike') ?? null;
  }

  /** Сколько человек сейчас ставят оцепление этого места. */
  crewOf(owner: object): number {
    return this.of(owner)?.crew.size ?? 0;
  }

  /** Кто чем занят (отрисовка: груз в руках, тележка, конец ленты; тесты). */
  handOf(c: Character): Hand | null {
    return this.hands.get(c) ?? null;
  }

  // ───────────────────────────── тележки ─────────────────────────────

  /** Тележки — у постов ВС: место у стены, не у двери и не поперёк прохода. Один раз, когда город населён. */
  private setCarts(): void {
    this.readyCarts = true;
    const C = CORDON.cart;
    const { ctx } = this;
    const posts: Vec2[] = [];
    for (const c of ctx.entities.list) {
      const b = c.brain;
      if (c.faction !== 'cp' || !(b instanceof CpBrain) || !b.guardPost || b.front >= 0 || b.duty !== 'post') continue;
      const r = c.role;
      if (r?.kind === 'post' && (r.access || r.border || r.hospital)) continue;
      if (ctx.war.inCity(b.guardPost.x, b.guardPost.y)) posts.push({ x: b.guardPost.x, y: b.guardPost.y });
    }
    const ts = ctx.map.tileSize;
    for (const p of ctx.map.pois) if (p.type === 'nexus_gate') posts.unshift({ x: (p.x + 0.5) * ts, y: (p.y + 0.5) * ts });
    // Постов на город мало: ещё тележки — вдоль проспектов и улиц, через равные куски.
    const step = Math.round(CORDON.cart.gap / ts / 3);
    for (let ty = step; ty < ctx.map.height; ty += step) {
      for (let tx = step; tx < ctx.map.width; tx += step) {
        const kind = ctx.map.zoneAtTile(tx, ty)?.kind;
        const q = { x: (tx + 0.5) * ts, y: (ty + 0.5) * ts };
        if ((kind === 'avenue' || kind === 'plaza' || kind === 'residential') && !ctx.map.isSolid(tx, ty) && ctx.war.inCity(q.x, q.y)) posts.push(q);
      }
    }
    // Управа — первая, дальше — самые далёкие друг от друга посты.
    const taken: Vec2[] = [];
    const left = [...posts];
    while (left.length && this.carts.length < C.count) {
      let bi = 0;
      let bd = -1;
      for (let i = 0; i < left.length; i++) {
        const d = taken.length ? Math.min(...taken.map((o) => Math.hypot(o.x - left[i].x, o.y - left[i].y))) : i === 0 ? Infinity : 0;
        if (d > bd) {
          bd = d;
          bi = i;
        }
      }
      const p = left.splice(bi, 1)[0];
      if (taken.length && bd < C.gap) break;
      const at = this.wallSpot(p);
      if (!at) continue;
      taken.push(p);
      this.carts.push({ id: this.nextId++, x: at.x, y: at.y, ang: 0, home: at, homeAng: 0, load: { ...C.load }, by: null, kit: null, state: 'home', since: 0 });
    }
  }

  /** Место у стены рядом с постом: сзади стена, по бокам и впереди свободно, дверей нет. */
  private wallSpot(p: Vec2): Vec2 | null {
    const { map, nav, street } = this.ctx;
    const ts = map.tileSize;
    const R = CORDON.cart.near;
    const cx = Math.floor(p.x / ts);
    const cy = Math.floor(p.y / ts);
    let best: Vec2 | null = null;
    let bs = Infinity;
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        const tx = cx + dx;
        const ty = cy + dy;
        const open = (x: number, y: number): boolean => !map.isSolid(x, y) && map.tileAt(x, y) !== T.DOOR;
        let ok = map.isSolid(tx, ty - 1) && map.isSolid(tx - 1, ty - 1) && map.isSolid(tx + 1, ty - 1);
        for (let y = 0; ok && y < 5; y++) for (let x = -1; ok && x <= 1; x++) ok = open(tx + x, ty + y);
        for (let x = -4; ok && x <= 4; x++) for (let y = -2; ok && y <= 1; y++) ok = map.tileAt(tx + x, ty + y) !== T.DOOR;
        if (!ok) continue;
        const q = { x: (tx + 0.5) * ts, y: (ty + 0.62) * ts };
        if (!this.ctx.war.inCity(q.x, q.y) || nav.nearestWalkable(q.x, q.y, 2) < 0 || !this.ctx.war.outdoors(q)) continue;
        if (street?.lamps.some((l) => Math.hypot(l.x - q.x, l.y - q.y) < 26) || street?.benches.some((l) => Math.hypot(l.x - q.x, l.y - q.y) < 44) || street?.boards.some((l) => Math.hypot(l.x - q.x, l.y - q.y) < 34)) continue;
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        // Не под ногами у постового.
        const s = d < 26 ? d + 200 : d;
        if (s < bs) {
          bs = s;
          best = q;
        }
      }
    }
    return best;
  }

  /**
   * Свободная тележка, которую ближе всего катить: по дороге, а не по прямой (за стеной та же сотня метров — вокруг квартала). Дорога
   * дальше max — без тележки. Путь считается только для CORDON.cart.tries ближних, один раз на оцепление.
   */
  private cartFor(x: number, y: number, max: number): Cart | null {
    const { nav, paths } = this.ctx;
    const goal = nav.nearestWalkable(x, y, 6);
    if (goal < 0) return null;
    const near = this.carts
      .filter((c) => !c.kit && !c.by && (c.state === 'home' || c.state === 'left'))
      .map((c) => ({ c, d: Math.hypot(c.x - x, c.y - y) }))
      .filter((o) => o.d < max)
      .sort((a, b) => a.d - b.d)
      .slice(0, CORDON.cart.tries);
    let best: Cart | null = null;
    let bd = max;
    for (const { c, d } of near) {
      if (d >= bd) break;
      const way = paths.findNow(c.x, c.y, goal, { weight: CORDON.cart.weight });
      if (!way) continue;
      let l = 0;
      let px = c.x;
      let py = c.y;
      for (const p of way) {
        l += Math.hypot(p.x - px, p.y - py);
        px = p.x;
        py = p.y;
      }
      if (l < bd) {
        bd = l;
        best = c;
      }
    }
    return best;
  }

  /** Дышлом к стене у поста: на месте и полная (недостающее — со склада поста). */
  private garage(c: Cart): void {
    c.x = c.home.x;
    c.y = c.home.y;
    c.ang = c.homeAng;
    c.load = { ...CORDON.cart.load };
    c.by = null;
    c.kit = null;
    c.state = 'home';
  }

  // ───────────────────────────── заказать оцепление ─────────────────────────────

  /**
   * Место преступления: разложить (или перестроить — границу сдвинули). Предметы ещё не стоят: их принесёт наряд. bodies[0] — тело, у
   * которого ширма и свет.
   */
  scene(s: CrimeScene): void {
    const { ctx } = this;
    if (this.enabled && !this.readyCarts) this.setCarts();
    let k = this.of(s);
    const wide = s.lines.some((l) => l.barrier);
    if (!k) {
      k = this.create('scene', s, s.x, s.y);
      if (this.enabled) k.cart = this.cartFor(s.x, s.y, wide ? CORDON.crew.cart : CORDON.crew.cart * 0.55);
      if (k.cart) k.cart.kit = k;
    }
    k.cells = s.cells;
    this.lay(k, s.lines, s, !this.enabled ? CORDON.layout.heavy : k.cart ? CORDON.cart.load.trestle : 0);
    if (!this.enabled) return;
    // Ширмы и прожектор — один раз, к первому телу.
    if (k.cart && !k.pieces.some((p) => p.kind === 'screen' || p.kind === 'lamp')) {
      const h = ctx.routine.hour();
      const D = CORDON.scene.dark;
      for (const p of layScene(ctx, s.corpse, h >= D[0] || h < D[1], true)) if (!k.pieces.some((o) => o.kind !== 'tie' && Math.hypot(o.x - p.x, o.y - p.y) < 16)) k.pieces.push(p);
    }
  }

  /** Ленты зоны штурма или поста: без тележки — только то, что у наряда с собой. */
  order(kind: 'storm' | 'post', owner: object, lines: readonly CordonLine[], inside: Vec2, cells: ReadonlySet<number> | null = null): Kit {
    const k = this.of(owner) ?? this.create(kind, owner, inside.x, inside.y);
    k.cells = cells;
    k.called = true;
    this.lay(k, lines, inside, this.enabled ? 0 : CORDON.layout.heavy);
    return k;
  }

  /** Пост на выходе: пара конусов по краям прохода (места — cones). */
  cones(owner: object, at: Vec2, cones: readonly Vec2[]): Kit {
    const k = this.of(owner) ?? this.create('post', owner, at.x, at.y);
    k.called = true;
    for (const q of cones) {
      const dx = at.x - q.x;
      const dy = at.y - q.y;
      const d = Math.hypot(dx, dy) || 1;
      k.pieces.push(piece('cone', q.x, q.y, 0, dx / d, dy / d));
    }
    this.fit(k);
    if (!this.enabled) this.raise(k);
    return k;
  }

  private create(kind: KitKind, owner: object | null, x: number, y: number): Kit {
    const k: Kit = { id: this.nextId++, kind, owner, x, y, r: 0, pieces: [], spans: [], phase: 'build', since: this.now, builtAt: -1, crew: new Set(), cart: null, cells: null, callAt: this.now + CORDON.crew.after, tries: 0, finder: -1, called: false, stuck: 0, keep: null };
    this.kits.push(k);
    this.stats.kits++;
    return k;
  }

  private lay(k: Kit, lines: readonly CordonLine[], inside: Vec2, heavy: number): void {
    const rest = k.pieces.filter((p) => p.row < 0);
    const next = layParts(this.ctx, lines, inside, heavy);
    const got = k.pieces.length ? relayParts({ pieces: k.pieces.filter((p) => p.row >= 0), spans: k.spans }, next) : next;
    k.pieces = [...got.pieces, ...rest];
    k.spans = got.spans;
    k.x = inside.x;
    k.y = inside.y;
    this.fit(k);
    if (!this.enabled) this.raise(k);
    else if (this.wanting(k)) k.phase = 'build';
    this.rezone();
  }

  /** Охват (кого проверять на «задел», что рисовать). */
  private fit(k: Kit): void {
    k.r = 40;
    for (const p of k.pieces) k.r = Math.max(k.r, Math.hypot(p.x - k.x, p.y - k.y) + 20);
  }

  /** Всё стоит сразу (система выключена). */
  private raise(k: Kit): void {
    k.pieces = k.pieces.filter((p) => !p.drop);
    k.spans = k.spans.filter((s) => !s.drop);
    for (const p of k.pieces) p.state = 'up';
    for (const s of k.spans) s.state = 'up';
    k.phase = 'up';
    k.builtAt = this.now;
  }

  /** Осталось ли что ставить, чинить или убирать. */
  private wanting(k: Kit, rows: ReadonlySet<number> | null = null): boolean {
    const mine = (r: number): boolean => !rows || rows.has(r);
    return (
      k.pieces.some((p) => p.kind !== 'tie' && mine(p.row) && p.state !== 'gone' && (p.drop || p.state !== 'up')) ||
      k.spans.some((s) => mine(s.row) && s.state !== 'gone' && (s.drop || s.state !== 'up'))
    );
  }

  private rezone(): void {
    this.zones = this.kits.filter((k) => k.kind === 'scene' && k.cells && (k.phase === 'up' || k.phase === 'build') && k.spans.some((s) => s.state === 'up')).map((k) => k.cells!);
  }

  /** Поставить у тела вещь следователя (кейс). */
  put(owner: object, kind: PieceKind, x: number, y: number): void {
    const k = this.of(owner);
    if (!k || !this.enabled || k.pieces.some((p) => p.kind === kind && p.state === 'up')) return;
    const p = piece(kind, x, y, -1);
    p.state = 'up';
    p.at = this.now;
    k.pieces.push(p);
    this.fit(k);
  }

  /** Забрать вещь следователя. */
  pick(owner: object, kind: PieceKind): void {
    const p = this.piece(owner, kind);
    if (p) this.gone(p);
  }

  /** Стоящая вещь этого вида у места. */
  piece(owner: object, kind: PieceKind): Piece | null {
    return this.of(owner)?.pieces.find((p) => p.kind === kind && p.state === 'up') ?? null;
  }

  // ───────────────────────────── снять ─────────────────────────────

  /** Больше не нужно: снимают те, кто его держал (people), нет их — кто рядом. rush — красный код: бросают. */
  strike(owner: object, people: readonly (Character | null)[] = [], rush = false): void {
    const k = this.of(owner);
    if (!k) return;
    k.owner = null;
    if (!this.enabled) {
      this.kits.splice(this.kits.indexOf(k), 1);
      return;
    }
    for (const c of [...k.crew]) this.fire(c);
    // Не успели поставить — и снимать нечего.
    for (const p of k.pieces) if (p.state === 'want') p.state = 'gone';
    for (const s of k.spans) if (s.state === 'want' || s.state === 'run') s.state = 'gone';
    k.since = this.now;
    this.rezone();
    if (this.empty(k)) return this.drop(k);
    if (rush) {
      k.phase = 'stray';
      this.stats.stray++;
      return;
    }
    k.phase = 'strike';
    k.callAt = this.now;
    k.tries = 0;
    const max = k.cart ? CORDON.crew.max : CORDON.crew.light;
    let said = false;
    for (const c of people) {
      const b = c?.brain;
      if (!c || k.crew.size >= max || !(b instanceof CpBrain) || !this.usable(c, b)) continue;
      this.enlist(c, k);
      if (said) continue;
      said = true;
      c.say(this.rng.pick(CORDON.lines.strike), this.now, 2.2);
    }
  }

  private empty(k: Kit): boolean {
    return !k.pieces.some((p) => p.kind !== 'tie' && (p.state === 'up' || p.state === 'down')) && !k.spans.some((s) => s.state !== 'gone' && s.state !== 'want') && (!k.cart || k.cart.state === 'home');
  }

  /** Оцепления больше нет. */
  private drop(k: Kit): void {
    for (const c of [...k.crew]) this.fire(c);
    if (k.cart) {
      if (k.cart.state === 'home') this.garage(k.cart);
      else {
        // Осталась посреди улицы — увезут отдельно.
        k.cart.kit = null;
        k.cart.by = null;
        k.cart.state = 'left';
        k.cart.since = this.now;
      }
    }
    const i = this.kits.indexOf(k);
    if (i >= 0) this.kits.splice(i, 1);
    this.rezone();
  }

  private gone(p: Piece): void {
    p.state = 'gone';
    p.at = this.now;
    p.by = null;
  }

  // ───────────────────────────── наряд ─────────────────────────────

  /** Можно ли поставить на это дело: на ногах, не в бою и не при своём срочном деле. */
  private usable(c: Character, b: CpBrain): boolean {
    return c.alive && !c.downed && !c.isPlayer && !b.crew && !b.target && !b.gunner.target && !b.review && c.law.phase === 'none' && !['fight', 'retreat', 'escort', 'chase', 'pursue', 'swat'].includes(b.fsm.current);
  }

  /** Поставить человека к оцеплению. rows — только эти проходы; done — когда закончит. */
  enlist(c: Character, k: Kit, rows: ReadonlySet<number> | null = null, done: (() => void) | null = null, fetch = false): void {
    const b = c.brain;
    if (!(b instanceof CpBrain)) return;
    if (this.hands.has(c)) this.fire(c);
    this.hands.set(c, { c, kit: k, task: null, hold: null, cart: null, fetch, rows, done, seen: this.now, chain: null });
    k.crew.add(c);
    b.assignCrew();
  }

  /** Снять человека с оцепления: что держал — на землю, конец ленты отпустил. */
  fire(c: Character): void {
    const h = this.hands.get(c);
    if (!h) return;
    this.hands.delete(c);
    h.kit.crew.delete(c);
    this.release(h);
    const b = c.brain;
    if (b instanceof CpBrain) b.releaseCrew();
  }

  /** Отпустить то, чем занят: предмет свободен, лента упала, тележка стоит где стояла, козлы из рук — обратно в счёт тележки. */
  private release(h: Hand): void {
    this.free(h);
    if (h.hold && h.kit.cart && h.hold.kind in h.kit.cart.load) h.kit.cart.load[h.hold.kind as 'trestle'] += h.hold.n;
    h.hold = null;
    if (h.cart) {
      h.cart.by = null;
      h.cart.state = 'left';
      h.cart.since = this.now;
      h.cart = null;
    }
  }

  private free(h: Hand): void {
    const t = h.task;
    if (t?.piece?.by === h.c) t.piece.by = null;
    if (t?.span?.by === h.c) {
      const s = t.span;
      s.by = null;
      s.at = this.now;
      if (s.state === 'run') s.state = 'want';
      else if (s.state === 'roll') s.state = 'torn';
    }
    h.task = null;
  }

  /** Собрать наряд: ближние свободные; за тележкой — кому до неё и обратно ближе. */
  private recruit(k: Kit): void {
    const C = CORDON.crew;
    if (this.now < k.callAt) return;
    k.callAt = this.now + C.every;
    const stray = k.phase === 'stray';
    const heavy = !!k.cart;
    const max = stray || k.kind === 'cart' ? 1 : heavy ? C.max : C.light;
    // Зону штурма и пост ставят те, кого назначили, — чужих зовут только чинить.
    if (k.crew.size >= max || (k.kind !== 'scene' && k.phase === 'build' && k.builtAt < 0)) return;
    const seek = stray || k.kind === 'cart' ? CORDON.stray.seek : C.seek;
    // Первый идёт к телу и ставит то, что с собой; за тележкой — следующий, если она ещё не здесь.
    const cart = k.crew.size && k.cart && k.phase === 'build' && k.cart.state !== 'site' && !k.cart.by && ![...k.crew].some((c) => this.hands.get(c)?.fetch) ? k.cart : null;
    const from = cart ?? k;
    const c = this.finder(k) ?? this.ctx.sceneWork.handy(from.x, from.y, Math.min(C.far, seek + k.tries++ * C.more)) ?? (k.kind === 'scene' && k.owner && this.now - k.since > C.staff && !k.crew.size ? this.ctx.sceneWork.staff(k.owner as CrimeScene) : null);
    if (!c) {
      // Некому — тележку не ждём: стойки и ленту поставит, кто есть. Один от тела не уходит.
      if (cart && this.now - k.since > 25) this.without(k);
      return;
    }
    if (stray) k.phase = 'strike';
    this.enlist(c, k, null, null, !!cart);
    if (stray) {
      this.stats.strayTaken++;
      c.say(this.rng.pick(CORDON.lines.stray), this.now, 2.2);
    } else if (!k.called && k.phase === 'build') {
      k.called = true;
      this.stats.called++;
      const where = this.ctx.hq.where(k.x, k.y);
      this.ctx.radio?.opNadzor(fmt(this.rng.pick(CORDON.lines.call), { unit: c.name, where }), [c], { x: k.x, y: k.y }, 1);
    }
  }

  /** Кто нашёл тело — он и начинает: стоит рядом (следователь — нет: его дело тело). */
  private finder(k: Kit): Character | null {
    if (k.kind !== 'scene' || k.phase !== 'build' || !k.owner || k.builtAt >= 0) return null;
    const pid = (k.owner as CrimeScene).corpse.foundBy;
    if (pid === undefined || k.finder === pid) return null;
    k.finder = pid;
    const c = this.ctx.entities.list.find((o) => o.pid === pid && o.alive);
    const b = c?.brain;
    if (!c || !(b instanceof CpBrain) || b.guardPost || b.rally || b.ward || (b.duty && b.duty !== 'squad') || c === (k.owner as CrimeScene).investigator || !this.usable(c, b) || Math.hypot(c.x - k.x, c.y - k.y) > CORDON.crew.seek) return null;
    return c;
  }

  /** Тележки не будет: вместо козел — стойки, ширмы и света нет. */
  private without(k: Kit): void {
    if (k.cart) {
      if (k.cart.state === 'home') this.garage(k.cart);
      else k.cart.kit = null;
      k.cart = null;
    }
    for (const p of k.pieces) {
      if (p.state !== 'want' || !HEAVY.has(p.kind)) continue;
      if (p.kind === 'trestle') {
        p.kind = 'stand';
        p.turn = 0;
      } else p.state = 'gone';
    }
  }

  // ───────────────────────────── ход одного человека ─────────────────────────────

  /** Тик наряда (CpBrain, состояние crew). false — дел больше нет. */
  step(b: CpBrain, dt: number): boolean {
    const h = this.hands.get(b.self);
    if (!h) return false;
    const c = b.self;
    const M = CORDON.move;
    h.seen = this.now;
    if (!h.task) {
      h.task = this.next(h);
      if (!h.task) {
        this.finish(h);
        return false;
      }
      b.repath = 0;
    }
    const t = h.task;
    const W = LAW.cpWalkSpeed;
    if (t.left < 0) {
      const d = Math.hypot(t.x - c.x, t.y - c.y);
      const run = t.deed === 'run' || t.deed === 'roll';
      const here = d < M.reach || (b.mover.status === 'arrived' && d < M.reach * 2.6);
      if (!here && this.now < t.until) {
        const far = Math.hypot(h.kit.x - c.x, h.kit.y - c.y) > h.kit.r + 60;
        b.mover.speed = W * (h.cart ? M.push : h.hold?.n ? M.heavy : run ? M.tape : far || d > 220 ? M.go : M.work);
        b.goToPoint(t, dt, 2);
        const act = h.cart ? 'push' : run ? 'unroll' : h.hold?.n ? 'carry' : far ? null : 'calm';
        if (act) this.ctx.sceneWork.act(c, act);
        this.pull(h);
        return true;
      }
      b.mover.stop();
      if (!here) {
        // Не дойти: ставить не будут, снятое — считай, убрали.
        this.stats.dropped++;
        this.skip(h, t);
        return true;
      }
      t.left = t.total;
      c.act = '';
    }
    b.mover.stop();
    turnTowards(c, Math.atan2(t.fy - c.y, t.fx - c.x), dt, 8);
    this.hold(h, t);
    if (h.cart && t.deed !== 'home') this.pull(h);
    if ((t.left -= dt) > 0) return true;
    h.task = null;
    this.did(h, t);
    return true;
  }

  /** Тележка — перед тем, кто её толкает. */
  private pull(h: Hand): void {
    const q = h.cart;
    if (!q) return;
    const A = CORDON.cart.ahead;
    q.ang = h.c.facing;
    q.x = h.c.x + Math.cos(h.c.facing) * A;
    q.y = h.c.y + Math.sin(h.c.facing) * A;
  }

  /** Что видно, пока руки заняты делом. */
  private hold(h: Hand, t: Task): void {
    const S = this.ctx.sceneWork;
    switch (t.deed) {
      case 'cart':
      case 'park':
      case 'home':
        return S.act(h.c, 'push');
      case 'lift':
      case 'stow':
        return S.act(h.c, 'lift');
      case 'place':
        return S.act(h.c, 'place', true);
      case 'take':
        return S.act(h.c, 'take', true);
      case 'tie':
      case 'untie':
      case 'run':
      case 'roll':
        return S.act(h.c, 'tie');
      default:
        return S.act(h.c, 'calm');
    }
  }

  private task(deed: Deed, h: Hand, x: number, y: number, fx: number, fy: number, total: number, p: Piece | null = null, s: Span | null = null): Task {
    const { nav } = this.ctx;
    const a = nav.nearestWalkable(x, y, 3);
    const q = a >= 0 ? { x: nav.worldX(a), y: nav.worldY(a) } : { x, y };
    if (p) p.by = h.c;
    if (s) s.by = h.c;
    const d = Math.hypot(q.x - h.c.x, q.y - h.c.y);
    return { deed, x: q.x, y: q.y, fx, fy, left: -1, total, until: this.now + CORDON.move.giveUp + (d / LAW.cpWalkSpeed) * 1.8, piece: p, span: s };
  }

  /** Встать у предмета изнутри. */
  private atPiece(deed: Deed, h: Hand, p: Piece, total: number, s: Span | null = null): Task {
    const I = CORDON.move.inset;
    return this.task(deed, h, p.x + p.nx * I, p.y + p.ny * I, p.x, p.y, total, s ? null : p, s);
  }

  /** Встать у тележки: сбоку, где свободно. */
  private atCart(deed: Deed, h: Hand, q: Cart, total: number): Task {
    return this.task(deed, h, q.x, q.y + 14, q.x, q.y, total);
  }

  /** Что дальше: за тележкой, ленту, предметы — или снимать. null — всё. */
  private next(h: Hand): Task | null {
    const k = h.kit;
    return k.phase === 'strike' || k.phase === 'stray' ? this.unmake(h) : this.make(h);
  }

  private nearest<Q>(list: readonly Q[], ok: (q: Q) => boolean, d: (q: Q) => number): Q | null {
    let best: Q | null = null;
    let bd = Infinity;
    for (const q of list) {
      if (!ok(q)) continue;
      const v = d(q);
      if (v < bd) {
        bd = v;
        best = q;
      }
    }
    return best;
  }

  private make(h: Hand): Task | null {
    const { kit: k, c } = h;
    const D = CORDON.time;
    const mine = (r: number): boolean => !h.rows || h.rows.has(r);
    const to = (p: Vec2): number => Math.hypot(p.x - c.x, p.y - c.y);
    const q = k.cart;
    // Тележка: взять и прикатить.
    if (h.cart) {
      const at = this.parking(k, h.cart);
      return this.task('park', h, at.x, at.y, k.x, k.y, 0.5);
    }
    if (h.fetch && q) {
      if (q.state === 'home' || q.state === 'left') return this.atCart('cart', h, q, D.grab);
      h.fetch = false;
    }
    if (h.hold) {
      const want = this.nearest(k.pieces, (p) => p.kind === h.hold!.kind && p.state === 'want' && !p.by && !p.drop, to);
      if (want) return this.atPiece('place', h, want, D.place[want.kind as 'cone']);
      if (q) return this.atCart('stow', h, q, D.stow);
      h.hold = null;
    }
    // Начал вести ленту — ведёт дальше от той же опоры.
    const spans = k.spans.filter((s) => !s.by && !s.drop && mine(s.row) && (s.state === 'want' || s.state === 'torn') && standing(s.a) && standing(s.b));
    if (h.chain) {
      const s = spans.find((o) => o.a === h.chain || o.b === h.chain);
      const from = h.chain;
      h.chain = null;
      if (s) return this.start(h, s, from, D.chain);
    }
    // Упавшее — поднять.
    const fallen = this.nearest(k.pieces, (p) => p.state === 'down' && !p.by && !p.drop && mine(p.row), to);
    if (fallen) return this.atPiece('place', h, fallen, D.place[fallen.kind as 'cone'] * 0.8);
    // Сперва стойки: без них ленту не натянуть; потом ленты; потом то, что привезли; конусы — последними.
    const light = this.nearest(k.pieces, (p) => p.kind === 'stand' && p.state === 'want' && !p.by && !p.drop && mine(p.row), to);
    if (light) return this.atPiece('place', h, light, D.place.stand);
    const s = this.nearest(spans, () => true, (o) => Math.min(to(o.a), to(o.b)));
    if (s) return this.start(h, s, to(s.a) <= to(s.b) ? s.a : s.b, D.tie);
    if (q && q.state === 'site') {
      const kinds: PieceKind[] = ['trestle', 'lamp', 'screen'];
      for (const kind of kinds) {
        if (!k.pieces.some((p) => p.kind === kind && p.state === 'want' && !p.by && !p.drop && mine(p.row))) continue;
        if (q.load[kind as 'trestle'] > 0) {
          const t = this.atCart('lift', h, q, D.lift);
          h.hold = { kind, n: 0 };
          return t;
        }
        // Кончились: вместо козел — стойка.
        for (const p of k.pieces) {
          if (p.kind !== kind || p.state !== 'want' || p.by) continue;
          if (kind === 'trestle') {
            p.kind = 'stand';
            p.turn = 0;
          } else p.state = 'gone';
        }
        return this.make(h);
      }
    }
    const cone = this.nearest(k.pieces, (p) => p.kind === 'cone' && p.state === 'want' && !p.by && !p.drop && mine(p.row), to);
    if (cone) return this.atPiece('place', h, cone, D.place.cone);
    // Лишнее после перестройки — снять.
    const extra = this.nearest(k.spans, (o) => o.drop && !o.by && (o.state === 'up' || o.state === 'torn'), (o) => Math.min(to(o.a), to(o.b)));
    if (extra) return this.rollFrom(h, extra);
    const old = this.nearest(k.pieces, (p) => p.drop && !p.by && (p.state === 'up' || p.state === 'down') && p.kind !== 'tie', to);
    if (old) return this.atPiece('take', h, old, D.take[old.kind as 'cone']);
    if (!this.wanting(k, h.rows)) return null;
    // Ждёт: тележку везут или другой ещё занят своим куском.
    const heavyLeft = k.pieces.some((p) => HEAVY.has(p.kind) && p.state === 'want');
    if (heavyLeft && !q) this.without(k);
    const busy = k.pieces.some((p) => p.by && p.by !== c) || k.spans.some((o) => o.by && o.by !== c) || (heavyLeft && !!q);
    if (!busy) return null;
    const g = this.edge(k, c);
    return this.task('wait', h, g.x, g.y, g.x * 2 - k.x, g.y * 2 - k.y, 1.2);
  }

  /** Где постоять, пока ждёт: у ближнего края, лицом наружу. */
  private edge(k: Kit, c: Character): Vec2 {
    const p = this.nearest(k.pieces, (o) => o.row >= 0, (o) => Math.hypot(o.x - c.x, o.y - c.y));
    return p ? { x: p.x + p.nx * 14, y: p.y + p.ny * 14 } : { x: c.x, y: c.y };
  }

  private start(h: Hand, s: Span, from: Piece, total: number): Task {
    s.from = from;
    return this.atPiece('tie', h, from, total, s);
  }

  private rollFrom(h: Hand, s: Span): Task {
    const to = (p: Vec2): number => Math.hypot(p.x - h.c.x, p.y - h.c.y);
    const near = to(s.a) <= to(s.b) ? s.a : s.b;
    // Отвязал ближний конец и идёт к дальнему, сматывая.
    s.from = near === s.a ? s.b : s.a;
    return this.atPiece('untie', h, near, CORDON.time.untie, s);
  }

  private unmake(h: Hand): Task | null {
    const { kit: k, c } = h;
    const D = CORDON.time;
    const to = (p: Vec2): number => Math.hypot(p.x - c.x, p.y - c.y);
    const q = k.cart;
    if (h.cart) return this.task('home', h, h.cart.home.x, h.cart.home.y + CORDON.cart.ahead, h.cart.home.x, h.cart.home.y, 0.4);
    const s = this.nearest(k.spans, (o) => !o.by && (o.state === 'up' || o.state === 'torn'), (o) => Math.min(to(o.a), to(o.b)));
    const there = (p: Piece): boolean => !p.by && p.kind !== 'tie' && (p.state === 'up' || p.state === 'down');
    // Что держит ленту, снимают после неё.
    const tied = (p: Piece): boolean => k.spans.some((o) => (o.a === p || o.b === p) && (o.state === 'up' || o.state === 'roll'));
    if (h.hold) {
      const more = h.hold.n < CORDON.cart.hold ? this.nearest(k.pieces, (p) => there(p) && p.kind === h.hold!.kind && !tied(p), to) : null;
      if (more && (!q || to(more) < 160)) return this.atPiece('take', h, more, D.take[more.kind as 'cone']);
      if (q) return this.atCart('stow', h, q, D.stow);
      h.hold = null;
    }
    if (s) return this.rollFrom(h, s);
    const p = this.nearest(k.pieces, (o) => there(o) && !tied(o), to);
    if (p) return this.atPiece('take', h, p, D.take[p.kind as 'cone']);
    if (!q || q.state === 'home' || q.by) return null;
    // Всё собрали: последний увозит тележку. Другой ещё несёт или сматывает — ждёт его.
    const others = [...k.crew].map((o) => this.hands.get(o)).filter((o) => o && o !== h);
    if (others.some((o) => o!.task?.deed === 'cart')) return null;
    if (others.some((o) => o!.hold || (o!.task && o!.task.deed !== 'wait'))) return this.task('wait', h, c.x, c.y, q.x, q.y, 0.8);
    return this.atCart('cart', h, q, D.grab);
  }

  /** Где поставить тележку: внутри, в стороне от тел и предметов, ближе к той стороне, откуда её везут. */
  private parking(k: Kit, q: Cart): Vec2 {
    const { nav, map } = this.ctx;
    const P = CORDON.cart;
    const ts = map.tileSize;
    let best: Vec2 = { x: k.x, y: k.y };
    let bs = Infinity;
    for (let i = 0; i < 32; i++) {
      const a = (i % 16) * (Math.PI / 8);
      const r = i < 16 ? P.park * 0.7 : P.park;
      const x = k.x + Math.cos(a) * r;
      const y = k.y + Math.sin(a) * r;
      const n = nav.nearestWalkable(x, y, 1);
      if (n < 0) continue;
      const w = { x: nav.worldX(n), y: nav.worldY(n) };
      if (k.cells && !k.cells.has(Math.floor(w.y / ts) * map.width + Math.floor(w.x / ts))) continue;
      if (Math.hypot(w.x - k.x, w.y - k.y) < P.parkMin) continue;
      let v = Math.hypot(w.x - q.x, w.y - q.y);
      for (const p of k.pieces) if (Math.hypot(p.x - w.x, p.y - w.y) < 26) v += 120;
      if (v < bs) {
        bs = v;
        best = w;
      }
    }
    return best;
  }

  /** Дело сделано руками: что изменилось. */
  private did(h: Hand, t: Task): void {
    const { kit: k, c } = h;
    const now = this.now;
    const say = (list: readonly string[], p: number): void => {
      if (this.rng.chance(p)) c.say(this.rng.pick(list), now, 2);
    };
    const q = k.cart;
    switch (t.deed) {
      case 'cart':
        if (!q || q.by || q.state === 'push') return;
        q.by = c;
        q.state = 'push';
        h.cart = q;
        h.fetch = false;
        this.stats.carts++;
        return;
      case 'park':
        if (!h.cart) return;
        this.pull(h);
        h.cart.by = null;
        h.cart.state = 'site';
        h.cart = null;
        this.stats.parked++;
        say(CORDON.lines.cart, 0.7);
        return;
      case 'home':
        if (h.cart) this.garage(h.cart);
        h.cart = null;
        k.cart = null;
        this.stats.home++;
        return;
      case 'lift': {
        if (!h.hold || !q) return;
        const kind = h.hold.kind as 'trestle';
        const need = k.pieces.filter((p) => p.kind === kind && p.state === 'want' && !p.by && !p.drop).length;
        const n = Math.min(CORDON.cart.hold, q.load[kind], Math.max(1, need), kind === 'trestle' ? 2 : 1);
        if (n <= 0) {
          h.hold = null;
          return;
        }
        q.load[kind] -= n;
        h.hold.n = n;
        return;
      }
      case 'stow':
        if (h.hold && q) q.load[h.hold.kind as 'trestle'] += h.hold.n;
        if (h.hold) this.stats.hauled += h.hold.n;
        h.hold = null;
        return;
      case 'place': {
        const p = t.piece!;
        p.by = null;
        const again = p.state === 'down';
        p.state = 'up';
        p.at = now;
        if (h.hold && HEAVY.has(p.kind) && !again && --h.hold.n <= 0) h.hold = null;
        this.stats[again ? 'fixed' : 'placed']++;
        if (again) say(CORDON.lines.fix, 0.5);
        else say(CORDON.lines.start, this.stats.placed % 5 === 1 ? 0.9 : 0.1);
        return;
      }
      case 'take': {
        const p = t.piece!;
        this.gone(p);
        this.stats.taken++;
        if (!HEAVY.has(p.kind) || !q) return;
        if (h.hold && h.hold.kind === p.kind) h.hold.n++;
        else h.hold = { kind: p.kind, n: 1 };
        return;
      }
      case 'tie': {
        // Привязал — тянет к другой опоре.
        const s = t.span!;
        const to = s.from === s.a ? s.b : s.a;
        if (!standing(to) || !standing(s.from!)) {
          s.by = null;
          return;
        }
        s.state = 'run';
        s.at = now;
        say(CORDON.lines.tape, 0.35);
        h.task = this.atPiece('run', h, to, CORDON.time.tie, s);
        return;
      }
      case 'run': {
        const s = t.span!;
        s.by = null;
        s.state = 'up';
        s.at = now;
        this.stats.tapes++;
        h.chain = s.from === s.a ? s.b : s.a;
        this.rezone();
        return;
      }
      case 'untie': {
        const s = t.span!;
        s.state = 'roll';
        s.at = now;
        h.task = this.atPiece('roll', h, s.from!, CORDON.time.untie, s);
        return;
      }
      case 'roll': {
        const s = t.span!;
        s.by = null;
        s.state = 'gone';
        s.at = now;
        this.stats.rolled++;
        return;
      }
    }
  }

  /** Не дошёл до своего места: дело пропускают, чтобы не топтаться. */
  private skip(h: Hand, t: Task): void {
    const p = t.piece;
    const s = t.span;
    this.free(h);
    if (t.deed === 'cart' || t.deed === 'park') {
      if (h.cart) {
        const q = h.cart;
        q.by = null;
        h.cart = null;
        // Почти доехал — разгружают отсюда; застрял далеко — докатит другой, не вышло и у него — обойдутся стойками.
        if (Math.hypot(q.x - h.kit.x, q.y - h.kit.y) < CORDON.cart.park * 2.5) q.state = 'site';
        else {
          q.state = 'left';
          q.since = this.now;
          h.fetch = false;
          this.stats.stuck++;
          if (h.kit.phase === 'build' && ++h.kit.stuck > 1) this.without(h.kit);
        }
      } else {
        h.fetch = false;
        if (h.kit.phase === 'build') this.without(h.kit);
        else h.kit.cart = null;
      }
      return;
    }
    if (t.deed === 'home') {
      if (h.cart) this.garage(h.cart);
      h.cart = null;
      h.kit.cart = null;
      return;
    }
    if (t.deed === 'lift' || t.deed === 'stow') {
      h.hold = null;
      return;
    }
    if (p) {
      this.gone(p);
      if (h.hold && HEAVY.has(p.kind) && t.deed === 'place') h.hold.n = Math.max(1, h.hold.n);
      // Опоры не будет — и ленте держаться не за что.
      for (const o of h.kit.spans) if ((o.a === p || o.b === p) && o.state !== 'gone') o.state = 'gone';
    }
    if (s) {
      s.state = 'gone';
      s.by = null;
    }
  }

  /** Дел больше нет: к своей службе или постовым у ленты. */
  private finish(h: Hand): void {
    const { kit: k, c } = h;
    this.hands.delete(c);
    k.crew.delete(c);
    this.release(h);
    const b = c.brain as CpBrain;
    b.releaseCrew();
    h.done?.();
    if (k.kind === 'scene' && k.phase !== 'strike' && k.owner) this.ctx.sceneWork.guard(k.owner as CrimeScene, c);
  }

  // ───────────────────────────── раз в тик ─────────────────────────────

  update(dt: number): void {
    if (!this.enabled) return;
    if (!this.readyCarts && this.ctx.entities.list.length > 20 && this.now > 1) this.setCarts();
    if (!this.kits.length && !this.carts.some((c) => c.state === 'left')) return;
    const now = this.now;
    const red = this.ctx.war.code === 'red';
    // Бросил дело (бой, погоня, погиб) — место в наряде свободно.
    for (const [c, h] of [...this.hands]) {
      const b = c.brain;
      if (!c.alive || c.downed || !(b instanceof CpBrain) || !b.crew) this.fire(c);
      else if (b.fsm.current !== 'crew') {
        this.free(h);
        if (now - h.seen > CORDON.crew.lost) this.fire(c);
      }
    }
    for (const k of [...this.kits]) this.tick(k, now, red);
    // Тележка брошена посреди улицы — отвезти к посту.
    for (const q of this.carts) {
      if (q.state !== 'left' || q.kit || q.by || red || now - q.since < 12) continue;
      const k = this.create('cart', null, q.x, q.y);
      k.phase = 'strike';
      k.cart = q;
      q.kit = k;
    }
    if (dt > 0) this.touch(dt);
  }

  private tick(k: Kit, now: number, red: boolean): void {
    if (k.phase === 'build') {
      if (!this.wanting(k)) {
        k.phase = 'up';
        if (k.builtAt < 0) {
          k.builtAt = now;
          this.stats.built++;
          this.stats.buildTime += now - k.since;
          const c = [...k.crew][0];
          if (c && this.rng.chance(0.7)) c.say(this.rng.pick(CORDON.lines.done), now, 2.2);
        }
        this.rezone();
      } else this.recruit(k);
      return;
    }
    if (k.phase === 'up') {
      // Уронили или порвали — чинит постовой у ленты, а нет его — кто рядом.
      if (this.wanting(k)) {
        k.phase = 'build';
        const g = k.keep?.() ?? (k.kind === 'scene' && k.owner ? this.ctx.sceneWork.keeper(k.owner as CrimeScene, k) : null);
        if (g) this.enlist(g, k);
      }
      return;
    }
    if (this.empty(k)) return this.drop(k);
    if (k.phase === 'strike' && !k.crew.size && now - k.since > 20) {
      k.phase = 'stray';
      this.stats.stray++;
    }
    // Брошенное: забрать, а если некому и игрок не видит — его нет.
    if (!k.crew.size) {
      const p = this.ctx.entities.list.find((c) => c.isPlayer);
      const far = !p || Math.hypot(p.x - k.x, p.y - k.y) > CORDON.stray.far;
      if (far && (now - k.since > CORDON.stray.fade || this.kits.length > CORDON.stray.max + 6)) {
        this.stats.vanished++;
        for (const q of k.pieces) q.state = 'gone';
        if (k.cart) this.garage(k.cart);
        k.cart = null;
        return this.drop(k);
      }
    }
    if (!red) this.recruit(k);
  }

  // ───────────────────────────── задели ─────────────────────────────

  /** Бегущий роняет конусы и рвёт ленту, идущий обходит предмет вплотную, под лентой пригибаются. */
  private touch(dt: number): void {
    const C = CORDON.touch;
    const { ctx, now } = this;
    const { map } = ctx;
    const ts = map.tileSize;
    for (const k of this.kits) {
      const up = k.pieces.some((p) => p.state === 'up' && p.kind !== 'tie');
      if (!up && !k.spans.some((s) => s.state === 'up')) continue;
      for (const c of ctx.entities.near(k.x, k.y, k.r + 20, near)) {
        if (!c.alive || c.downed || c.law.phase === 'jailed' || k.crew.has(c) || c.moveSpeed < 6) continue;
        const run = c.moveSpeed > C.run;
        const fresh = now - (this.touched.get(c) ?? -1e9) > C.again;
        for (const p of k.pieces) {
          if (p.state !== 'up' || p.kind === 'tie') continue;
          const dx = c.x - p.x;
          const dy = c.y - p.y;
          const d = Math.hypot(dx, dy) || 0.01;
          const R = C.solid[p.kind as 'cone'];
          if (d > Math.max(R, C.hit)) continue;
          if (run && d < C.hit + (p.kind === 'trestle' ? 3 : 0) && p.kind !== 'case' && p.kind !== 'screen') {
            const light = p.kind === 'cone' || p.kind === 'stand';
            if (light || (fresh && this.rng.chance(C.trestle))) {
              p.state = 'down';
              p.at = now;
              p.fell = Math.atan2(c.vy, c.vx);
              this.stats.knocked++;
              // Стойка упала — лента на ней порвана.
              for (const s of k.spans) if ((s.a === p || s.b === p) && s.state === 'up') this.tear(s);
            }
            this.touched.set(c, now);
            continue;
          }
          if (run || d > R) continue;
          const x = c.x + (dx / d) * C.push * dt * (c.isPlayer ? 2 : 1);
          const y = c.y + (dy / d) * C.push * dt * (c.isPlayer ? 2 : 1);
          if (map.isSolid(Math.floor(x / ts), Math.floor(y / ts))) continue;
          c.x = x;
          c.y = y;
        }
        for (const s of k.spans) {
          if (s.state !== 'up') continue;
          const q = toSpan(c.x, c.y, s.a, s.b);
          if (q.d > C.near || q.t < 0 || q.t > 1) continue;
          const l = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) || 1;
          // Идёт поперёк ленты, а не вдоль.
          const across = Math.abs(c.vx * (s.b.y - s.a.y) - c.vy * (s.b.x - s.a.x)) / l;
          if (across < c.moveSpeed * 0.5) continue;
          if (run) {
            const was = toSpan(c.prevX, c.prevY, s.a, s.b).side;
            if (was === q.side || was === 0) continue;
            if (this.rng.chance(C.tear)) this.tear(s);
            continue;
          }
          if (c.act && c.act !== 'duck' && c.act !== 'calm') continue;
          if (c.act !== 'duck') this.stats.ducked++;
          ctx.sceneWork.act(c, 'duck', true, C.duck);
        }
      }
    }
  }

  private tear(s: Span): void {
    s.state = 'torn';
    s.at = this.now;
    s.by = null;
    this.stats.torn++;
  }

  // ───────────────────────────── путь ─────────────────────────────

  /** Мирным шаг внутри готового оцепления дороже: идут в обход, если обход недалеко. undefined — обходить нечего. */
  costFor(c: Character): ((anchor: number) => number) | undefined {
    if (!this.enabled || !this.zones.length || !PEOPLE.has(c.faction) || c.hostile || CRIME.scene.blockCivilians) return undefined;
    const { nav, map } = this.ctx;
    const ts = map.tileSize;
    const zones = this.zones;
    return (a) => {
      const t = Math.floor(nav.worldY(a) / ts) * map.width + Math.floor(nav.worldX(a) / ts);
      for (const z of zones) if (z.has(t)) return CORDON.avoid;
      return 0;
    };
  }
}
