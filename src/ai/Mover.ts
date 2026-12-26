/** Описание системы — docs/ai.md. */
import { linked } from '../entities/physics';
import { LOD } from '../config/population';
import type { Character } from '../entities/Character';
import type { AiContext } from './AiContext';
import type { PathRequest } from './PathService';
import { findYieldSpot, type YieldSpot } from './yieldSearch';
import { circleHitsSolid, segmentClear } from '../world/collision';
import { AI } from '../config/ai';
import { FACTIONS } from '../config/factions';
import { clamp, dist, lerp, pointPolylineDist, type Vec2 } from '../core/math';

export type MoveStatus = 'idle' | 'pending' | 'moving' | 'arrived' | 'failed';

const near: Character[] = [];
/** Поправка объезда за вызов (avoidance) — одна на всех: читается сразу, без нового объекта на шаг. */
const steer: Vec2 = { x: 0, y: 0 };

/** Приоритет в узком проходе: игрок > OTA > ВС > ТС > граждане. */
const priority = (c: Character) => (c.isPlayer ? 100 : FACTIONS[c.faction].yieldPriority);

/**
 * Передвижение NPC: запрос пути, следование по нему, объезд встречных «по правилу правой руки»,
 * распознавание блокировки и уступание дороги в узких проходах:
 *  - встречные лоб в лоб: уступает младший по приоритету, при равенстве — тот, кому ближе до «кармана»;
 *  - стоящего NPC просят отойти в сторону;
 *  - стоящего игрока NPC ждёт, потом разворачивается (статус failed → мозг выберет новую цель);
 *  - упёрся в стену без причины — перестраивает путь.
 */
export class Mover {
  status: MoveStatus = 'idle';
  avoidZones: ReadonlySet<number> | undefined;
  /** Множитель стоимости зон avoidZones (undefined — AI.avoidZoneCost). */
  avoidCost: number | undefined;
  /** Доп. цена входа в якорь для A* (например, открытые места под огнём — WAR.line.route); undefined — нет. */
  extraCost: ((anchor: number) => number) | undefined;
  /** Обходить людные места (карта толпы ctx.crowd, если включена) — жители города. */
  crowdAware = false;
  /** Целевой якорь, -1 — нет цели. */
  goal = -1;
  path: Vec2[] = [];
  wp = 0;
  /** Кто сейчас мешает (для отладки). */
  blocker: Character | null = null;
  /** Кого пропускаем. */
  yieldFrom: Character | null = null;

  private req: PathRequest | null = null;
  /** Новый путь ищется, а пока — по прежнему (не дольше coastT с): пересчёт на ходу не видно. */
  private coasting = false;
  private coastT = 0;
  /** Цель только что двигали рядом (погоня, «следом») — перед ней не притормаживать, с. */
  private liveT = 0;
  /** Идёт за движущейся точкой (track): она сама, за кем (его не объезжает), по прямой ли, когда смотреть и искать снова. */
  private tracking = false;
  private aimX = 0;
  private aimY = 0;
  private tail: Character | null = null;
  private direct = false;
  private lookT = 0;
  private seekT = 0;
  private detourT = 0;
  /** Сглаженная поправка объезда. */
  private sideX = 0;
  private sideY = 0;
  /** Шаг напрямую (drive) на этот тик. */
  private driving = false;
  private driveX = 0;
  private driveY = 0;
  private repaths = 0;
  private avgSpeed = 0;
  private blockedTime = 0;
  private stuckTime = 0;
  private waitTime = 0;
  private yieldPts: Vec2[] = [];
  private yieldWp = 0;
  private yieldTime = 0;
  /** Сторож затора: где стояли в начале окна и сколько секунд не отошли оттуда. */
  private spotX = 0;
  private spotY = 0;
  private noProgress = 0;

  constructor(public speed: number) {}

  goTo(self: Character, ctx: AiContext, goal: number): void {
    this.untrack();
    if (goal !== this.goal) this.liveT = this.walking && this.nearGoal(ctx, goal) ? AI.move.coast.hold : 0;
    this.repaths = 0;
    this.waitTime = 0;
    // Сторож затора не сбрасывается: мозг, заново посылающий к той же цели, не должен его обманывать.
    this.requestPath(self, ctx, goal);
  }

  /**
   * Идти за движущейся точкой x, y — звать каждый тик (погоня, «следом», колонна). Прямая свободна — идёт прямо к ней и
   * поправляет ход каждый тик, без поиска пути; нет — путь раз в every с, на ходу. Перед точкой не притормаживает: темп
   * задаёт зовущий. tail — за кем идёт: его не объезжает и не просит посторониться.
   */
  track(self: Character, ctx: AiContext, x: number, y: number, dt: number, every: number, tail: Character | null = null): void {
    const T = AI.move.track;
    if (!this.tracking) {
      this.tracking = true;
      this.direct = false;
      this.lookT = this.seekT = this.detourT = 0;
      this.repaths = 0;
      this.waitTime = 0;
    }
    this.tail = tail;
    this.aimX = x;
    this.aimY = y;
    this.lookT -= dt;
    this.seekT -= dt;
    this.detourT -= dt;
    if (this.yieldFrom) return;
    const near = dist(self.x, self.y, x, y) < AI.move.arriveRadius;
    if (near && this.status === 'arrived') return;
    if (this.lookT <= 0 || !this.walking) {
      this.lookT = T.look;
      this.direct = this.detourT <= 0 && this.straightTo(self, ctx, self.x, self.y);
      if (this.direct) {
        this.req?.cancel();
        this.req = null;
        this.coasting = false;
        this.goal = ctx.nav.nearestWalkable(x, y, 4);
        this.path = [{ x: self.x, y: self.y }, { x, y }];
        this.wp = 1;
        this.repaths = 0;
        if (this.status !== 'moving') this.setOff(self);
        this.status = 'moving';
      } else if (this.status === 'moving' && this.path.length > 1) {
        // Точка сдвинулась, а угол перед ней тот же — подвинуть конец пути, не дожидаясь нового.
        const p = this.path[this.path.length - 2];
        if (this.wp < this.path.length - 1 && this.straightTo(self, ctx, p.x, p.y)) this.path[this.path.length - 1] = { x, y };
      }
    }
    if (this.direct) {
      const p = this.path[1];
      p.x = x;
      p.y = y;
      return;
    }
    // Пути нет — снова не раньше чем через every с; ищется дольше обычного — ждём, а не начинаем сначала.
    if (this.seekT > 0 && (this.walking || this.status === 'failed')) return;
    if (this.status === 'pending' && this.seekT > every - T.patience) return;
    this.seekT = every;
    const a = ctx.nav.nearestWalkable(x, y, 4);
    if (a < 0) return;
    this.repaths = 0;
    this.requestPath(self, ctx, a);
  }

  /** Идёт к цели или ждёт путь к ней. */
  private get walking(): boolean {
    return this.status === 'moving' || this.status === 'pending';
  }

  private untrack(): void {
    this.tracking = false;
    this.direct = false;
    this.tail = null;
  }

  /** Тронулся с места: разгон не считать затором. */
  private setOff(self: Character): void {
    this.avgSpeed = Math.max(this.speed, self.moveSpeed);
    this.blockedTime = 0;
    this.stuckTime = 0;
  }

  /** Новая цель — рядом с прежней (та же, но сдвинулась). */
  private nearGoal(ctx: AiContext, goal: number): boolean {
    if (this.goal < 0 || goal < 0) return false;
    const nav = ctx.nav;
    return dist(nav.worldX(this.goal), nav.worldY(this.goal), nav.worldX(goal), nav.worldY(goal)) < AI.move.coast.near;
  }

  /**
   * Прямая от точки к цели (aimX, aimY) свободна: ни стен, ни закрытых мест, ни мест, которые путь обошёл бы (огонь,
   * оцепление), — те же правила, что у поиска пути.
   */
  private straightTo(self: Character, ctx: AiContext, x: number, y: number): boolean {
    const T = AI.move.track;
    const dx = this.aimX - x;
    const dy = this.aimY - y;
    const d = Math.hypot(dx, dy);
    if (d > T.far) return false;
    const nav = ctx.nav;
    const k = d > T.end ? 1 - T.end / d : 0;
    if (k > 0 && !segmentClear(ctx.map, x, y + self.wallDy, x + dx * k, y + dy * k + self.wallDy, self.bodyRadius + T.margin, nav.openTiles)) return false;
    if (!segmentClear(ctx.map, x + dx * k, y + dy * k + self.wallDy, this.aimX, this.aimY + self.wallDy, self.bodyRadius * 0.5, nav.openTiles)) return false;
    const blocked = this.blockedFor(self, ctx);
    const extra = this.extraCost ?? ctx.odds?.pathCost(self);
    const taped = ctx.cordons?.costFor(self);
    if (!blocked && !extra && !taped) return true;
    const from = nav.nearestWalkable(x, y, 2);
    const e0 = extra && from >= 0 ? extra(from) : 0;
    const t0 = taped && from >= 0 ? taped(from) : 0;
    const steps = Math.ceil(d / 16);
    for (let i = 1; i <= steps; i++) {
      const a = nav.nearestWalkable(x + (dx * i) / steps, y + (dy * i) / steps, 1);
      if (a < 0) continue;
      if (blocked?.(a) || (extra && extra(a) > e0) || (taped && taped(a) > t0)) return false;
    }
    return true;
  }

  /** Путь устарел (например, вахта не пустила на объект) — перестроить к той же цели. */
  replan(self: Character, ctx: AiContext): void {
    if (this.goal >= 0 && this.status === 'moving') this.requestPath(self, ctx, this.goal, false);
  }

  /**
   * Шаг напрямую на этот тик, без пути (ближний бой: подшаг, отход, обход противника по кругу).
   * Сбрасывает цель; следующий тик без drive — стоит.
   */
  drive(vx: number, vy: number): void {
    this.stop();
    this.yieldFrom = null;
    this.blocker = null;
    this.driveX = vx;
    this.driveY = vy;
    this.driving = true;
  }

  /**
   * Готовый путь (колонна звена, systems/Fireteams.ts): идёт по точкам pts без своего поиска, с объездом и сторожем затора, как
   * обычно; застрял — путь к якорю goal ищет сам.
   */
  along(pts: Vec2[], goal: number): void {
    this.untrack();
    this.req?.cancel();
    this.req = null;
    this.coasting = false;
    this.goal = goal;
    this.path = pts;
    this.wp = Math.min(1, pts.length - 1);
    if (this.status !== 'moving') {
      this.repaths = 0;
      this.stuckTime = 0;
      this.blockedTime = 0;
      this.avgSpeed = this.speed;
    }
    this.status = 'moving';
  }

  stop(): void {
    this.untrack();
    this.req?.cancel();
    this.req = null;
    this.coasting = false;
    this.liveT = 0;
    this.sideX = this.sideY = 0;
    this.goal = -1;
    this.path = [];
    this.wp = 0;
    this.status = 'idle';
  }

  /** Оставшиеся точки пути — по ним встречные решают, куда отступить. */
  remaining(max: number): Vec2[] {
    return this.status === 'moving' || this.coasting ? this.path.slice(this.wp, this.wp + max) : [];
  }

  /** Направление к текущей точке пути (единичный вектор) или null. */
  heading(self: Character): Vec2 | null {
    if ((this.status !== 'moving' && !this.coasting) || this.wp >= this.path.length) return null;
    const p = this.path[this.wp];
    const d = dist(self.x, self.y, p.x, p.y);
    return d > 0.5 ? { x: (p.x - self.x) / d, y: (p.y - self.y) / d } : null;
  }

  /** Закрыто: режимный объект без пропуска (вахта), чужой дом, комната, закрытая лавка (замки), зона штурма за лентой (Response). */
  private blockedFor(self: Character, ctx: AiContext): ((n: number) => boolean) | undefined {
    const access = ctx.access?.blockerFor(self);
    const locks = ctx.locks?.blockerFor(self);
    const tape = ctx.response?.cordonBlockerFor(self);
    return access || locks || tape ? (n: number) => !!access?.(n) || !!locks?.(n) || !!tape?.(n) : undefined;
  }

  /** В бою и не следом за кем-то: укрытия, отход, выглядывание — ходит, как заведено в бою (AI.move.coast, avoidClosing — не для него). */
  private fights(self: Character, ctx: AiContext): boolean {
    return !this.tracking && self.engagedUntil > ctx.combat.now;
  }

  /** Сколько ещё идти по прежнему пути, пока ищется новый к goal (0 — стоять и ждать). */
  private coastFor(self: Character, ctx: AiContext, goal: number): number {
    const C = AI.move.coast;
    if ((this.status !== 'moving' && !this.coasting) || this.fights(self, ctx)) return 0;
    if (this.wp >= this.path.length || self.moveSpeed < C.from || this.avgSpeed < this.speed * AI.move.slowFraction) return 0;
    if (this.tracking || this.nearGoal(ctx, goal)) return C.live;
    const p = this.path[this.wp];
    const on = (p.x - self.x) * (ctx.nav.worldX(goal) - self.x) + (p.y - self.y) * (ctx.nav.worldY(goal) - self.y);
    return on > 0 ? C.ahead : C.back;
  }

  /** Запросить путь к goal; soft — до ответа идти по прежнему пути (застрял или уступал — встать и ждать). */
  private requestPath(self: Character, ctx: AiContext, goal: number, soft = true): void {
    this.req?.cancel();
    // Шёл по прямой (track) и упёрся, уступал или не пустила вахта — дальше найденным путём: прежней прямой уже нет.
    if (this.direct) {
      this.direct = false;
      this.detourT = AI.move.track.detour;
      this.seekT = 1;
    }
    this.coastT = soft ? this.coastFor(self, ctx, goal) : 0;
    this.coasting = this.coastT > 0;
    this.goal = goal;
    // Вдали от игрока (упрощённая симуляция) — «жадный» поиск: дешевле, путь чуть длиннее (его не видно).
    const weight = self.lodFar ? LOD.paths.weight : undefined;
    const crowd = this.crowdAware && ctx.crowd?.enabled ? ctx.crowd.cost : undefined;
    // Готовое оцепление (CordonCrew) мирные обходят, если обход недалеко.
    const taped = ctx.cordons?.costFor(self);
    const crowdCost = taped ? (n: number) => (crowd ? crowd(n) : 0) + taped(n) : crowd;
    const blocked = this.blockedFor(self, ctx);
    this.req = ctx.paths.request(self.x, self.y, this.goal, { avoidZones: this.avoidZones, avoidCost: this.avoidCost, extraCost: this.extraCost ?? ctx.odds?.pathCost(self), crowdCost, blocked, weight });
    this.status = 'pending';
    if (!this.coasting) {
      this.path = [];
      this.wp = 0;
    }
    this.stuckTime = 0;
    this.blockedTime = 0;
  }

  /** Путь найден: на ходу — с того места, где уже идёт, а не с начала. */
  private takePath(self: Character, ctx: AiContext, points: Vec2[]): void {
    this.path = points;
    this.wp = Math.min(1, points.length - 1);
    this.status = 'moving';
    if (!this.coasting) {
      this.avgSpeed = this.speed;
      return;
    }
    this.coasting = false;
    const went = dist(self.x, self.y, points[0].x, points[0].y);
    while (this.wp < points.length - 1) {
      const p = points[this.wp];
      const q = points[this.wp + 1];
      if (dist(self.x, self.y, p.x, p.y) > went + 24 || (self.x - p.x) * (q.x - p.x) + (self.y - p.y) * (q.y - p.y) <= 0 || !this.openToward(self, q, ctx)) break;
      this.wp++;
    }
    // Свернул за угол, пока искали, — сперва туда, откуда искали (там путь начинается).
    if (this.wp === 1 && went > 12 && !this.openToward(self, points[1], ctx)) this.wp = 0;
  }

  update(self: Character, ctx: AiContext, dt: number): void {
    this.avgSpeed = lerp(this.avgSpeed, self.moveSpeed, Math.min(1, dt * 5));
    if (this.liveT > 0) this.liveT -= dt;
    if (this.watchdog(self, ctx, dt)) return;
    if (this.yieldFrom) {
      this.updateYield(self, ctx, dt);
      return;
    }
    switch (this.status) {
      case 'pending': {
        const req = this.req;
        if (req?.status === 'done') {
          this.takePath(self, ctx, req.points);
          this.follow(self, ctx, dt);
          break;
        }
        if (!req || req.status !== 'pending') {
          this.status = 'failed';
          this.coasting = false;
        } else if (this.coasting && ((this.coastT -= dt) <= 0 || !this.walkPath(self, ctx, dt))) this.coasting = false;
        if (!this.coasting) {
          this.path = [];
          this.wp = 0;
          self.wantX = self.wantY = 0;
        }
        break;
      }
      case 'moving':
        this.follow(self, ctx, dt);
        break;
      default:
        self.wantX = this.driving ? this.driveX : 0;
        self.wantY = this.driving ? this.driveY : 0;
    }
    this.driving = false;
  }

  /** Затор: давно топчемся на пятачке, не дойдя до цели, — бросаем её (true — сдались на этом тике). */
  private watchdog(self: Character, ctx: AiContext, dt: number): boolean {
    if (this.goal < 0 || (this.status !== 'moving' && this.status !== 'pending' && !this.yieldFrom)) {
      this.noProgress = 0;
      return false;
    }
    const M = AI.move;
    if (this.noProgress === 0 || dist(self.x, self.y, this.spotX, this.spotY) > M.giveUpProgress) {
      this.spotX = self.x;
      this.spotY = self.y;
      this.noProgress = dt;
      return false;
    }
    const before = this.noProgress;
    this.noProgress += dt;
    // Упёрлись в NPC — ненадолго проходим сквозь (раз в окно).
    if (before < M.ghostAfter && this.noProgress >= M.ghostAfter && self.ghost <= 0) {
      // Мешающий — не только впереди: сосед вплотную сбоку может прижимать к стене или завалу.
      const o = this.blocker ?? this.yieldFrom ?? ctx.entities.near(self.x, self.y, self.bodyRadius * 2 + M.ghostContact, near).find((n) => n !== self && n.alive && !n.downed) ?? null;
      if (o && !o.isPlayer) self.ghost = M.ghostTime;
    }
    if (this.noProgress < M.giveUpAfter) return false;
    this.noProgress = 0;
    this.yieldFrom = null;
    this.blocker = null;
    this.req?.cancel();
    this.req = null;
    this.coasting = false;
    this.status = 'failed';
    self.wantX = self.wantY = 0;
    return true;
  }

  /** Направление к текущей точке пути — пишет walkPath. */
  private dirX = 0;
  private dirY = 0;

  /** Шаг по пути: следующая точка, объезд соседей, желаемая скорость. false — дошёл до конца. */
  private walkPath(self: Character, ctx: AiContext, dt: number): boolean {
    const M = AI.move;
    const path = this.path;
    while (this.wp < path.length - 1) {
      const p = path[this.wp];
      const d = dist(self.x, self.y, p.x, p.y);
      if (d < M.waypointReach) {
        this.wp++;
        continue;
      }
      // Проскочили точку (например, оттолкнули) — берём следующую, если первые шаги к ней не в стену:
      // иначе, оттолкнутый вбок у поворота, упирался в угол стены и стоял (глава с охраной на тропе).
      const q = path[this.wp + 1];
      if (d < 24 && (self.x - p.x) * (q.x - p.x) + (self.y - p.y) * (q.y - p.y) > 0 && this.openToward(self, q, ctx)) {
        this.wp++;
        continue;
      }
      break;
    }
    const target = path[this.wp];
    const last = this.wp === path.length - 1;
    const d = dist(self.x, self.y, target.x, target.y);
    if (last && d < M.arriveRadius) return false;
    const dx = (target.x - self.x) / (d || 1);
    const dy = (target.y - self.y) / (d || 1);
    const av = this.avoidance(self, dx, dy, ctx);
    // Погоня и «следом»: сосед то в поле, то нет — ход не дёргать. Бой и обычный путь отзываются сразу.
    const k = this.tracking ? Math.min(1, dt * M.avoidSmooth) : 1;
    this.sideX += (av.x - this.sideX) * k;
    this.sideY += (av.y - this.sideY) * k;
    let mx = dx + this.sideX;
    let my = dy + this.sideY;
    const ml = Math.hypot(mx, my) || 1;
    mx /= ml;
    my /= ml;
    // К месту подходит тише; за движущейся целью — нет: точка впереди уже устарела, темп держит зовущий.
    const sp = this.speed * (last && !this.tracking && this.liveT <= 0 ? clamp(d / 28, 0.35, 1) : 1);
    self.wantX = mx * sp;
    self.wantY = my * sp;
    this.dirX = dx;
    this.dirY = dy;
    return true;
  }

  private follow(self: Character, ctx: AiContext, dt: number): void {
    const M = AI.move;
    if (!this.walkPath(self, ctx, dt)) {
      this.status = 'arrived';
      self.wantX = self.wantY = 0;
      return;
    }
    const dx = this.dirX;
    const dy = this.dirY;
    // Догнал того, за кем идёт, — не затор.
    const tail = this.tail;
    if (tail && dist(self.x, self.y, tail.x, tail.y) < self.bodyRadius + tail.bodyRadius + 6) {
      this.blocker = null;
      this.blockedTime = 0;
      this.stuckTime = 0;
      return;
    }
    // Блокировка: движемся заметно медленнее желаемого.
    const slow = this.avgSpeed < this.speed * M.slowFraction;
    const blocker = slow ? (this.findBlocker(self, dx, dy, ctx) ?? this.findContact(self, dx, dy, ctx)) : null;
    this.blocker = blocker;
    if (slow && blocker) {
      this.blockedTime += dt;
      this.stuckTime = 0;
    } else if (slow) {
      this.stuckTime += dt;
      this.blockedTime = Math.max(0, this.blockedTime - dt);
    } else {
      this.blockedTime = 0;
      this.stuckTime = 0;
      this.waitTime = Math.max(0, this.waitTime - dt);
    }
    if (blocker && this.blockedTime > M.blockedToYield) {
      this.blockedTime = 0;
      this.resolveBlock(self, blocker, dx, dy, ctx);
    } else if (this.stuckTime > M.stuckToRepath) {
      this.stuckTime = 0;
      if (++this.repaths > M.maxRepaths) this.status = 'failed';
      else this.requestPath(self, ctx, this.goal, false);
    }
  }

  /** Первые AI.move.skipCheck px прямо к точке — не в стену (тонким кругом: у стены идти можно). */
  private openToward(self: Character, q: Vec2, ctx: AiContext): boolean {
    const d = dist(self.x, self.y, q.x, q.y);
    const k = Math.min(1, AI.move.skipCheck / (d || 1));
    return segmentClear(ctx.map, self.x, self.y + self.wallDy, self.x + (q.x - self.x) * k, self.y + self.wallDy + (q.y - self.y) * k, self.bodyRadius * 0.5);
  }

  /** Объезд: встречного прямо по курсу обходим справа, остальных — в сторону от них. */
  private avoidance(self: Character, dx: number, dy: number, ctx: AiContext): Vec2 {
    const M = AI.move;
    const rx = -dy;
    const ry = dx;
    let ax = 0;
    let ay = 0;
    const fights = this.fights(self, ctx);
    for (const o of ctx.entities.near(self.x, self.y, self.bodyRadius * 2 + M.avoidRange, near)) {
      // Лежащий раненый не мешает: через него переступают.
      if (o === self || !o.alive || o.downed || o === this.tail || linked(self, o)) continue;
      const ox = o.x - self.x;
      const oy = o.y - self.y;
      const d = Math.hypot(ox, oy);
      if (d < 1e-3) continue;
      const ahead = (ox * dx + oy * dy) / d;
      if (ahead < 0.3) continue;
      // Идёт в ту же сторону не медленнее — не догоним, объезжать нечего (иначе в спину идущему виляли).
      const closing = this.speed * ahead - (o.vx * ox + o.vy * oy) / d;
      if (closing <= 0 && !fights) continue;
      const gap = d - self.bodyRadius - o.bodyRadius;
      if (gap > M.avoidRange) continue;
      const lateral = ox * rx + oy * ry;
      const side = Math.abs(lateral) < 4 ? 1 : lateral > 0 ? -1 : 1;
      let w = M.avoidStrength * (1 - Math.max(0, gap) / M.avoidRange) * ahead * (fights ? 1 : Math.min(1, closing / (this.speed * M.avoidClosing || 1)));
      // Сбоку стена (узкий проход) — объезжать некуда: идём прямо и просим уступить.
      if (circleHitsSolid(ctx.map, self.x + rx * side * 8, self.y + self.wallDy + ry * side * 8, self.bodyRadius - 1)) w *= 0.15;
      ax += rx * side * w;
      ay += ry * side * w;
    }
    steer.x = ax;
    steer.y = ay;
    return steer;
  }

  private findBlocker(self: Character, dx: number, dy: number, ctx: AiContext): Character | null {
    let best: Character | null = null;
    let bestD = Infinity;
    for (const o of ctx.entities.near(self.x, self.y, self.bodyRadius * 2 + 10, near)) {
      // Лежащий раненый не мешает: через него переступают.
      if (o === self || !o.alive || o.downed || linked(self, o)) continue;
      const ox = o.x - self.x;
      const oy = o.y - self.y;
      const d = Math.hypot(ox, oy);
      if (d < 1e-3 || (ox * dx + oy * dy) / d < 0.45) continue;
      if (d - self.bodyRadius - o.bodyRadius > 12) continue;
      if (d < bestD) {
        bestD = d;
        best = o;
      }
    }
    return best;
  }

  /**
   * Упираемся, а прямо по курсу никого — возможно, мешает тот, кто касается нас сбоку
   * (например, стоит у входа в узкий проход, куда мы поворачиваем).
   */
  private findContact(self: Character, dx: number, dy: number, ctx: AiContext): Character | null {
    for (const o of ctx.entities.near(self.x, self.y, self.bodyRadius * 2 + 4, near)) {
      // Лежащий раненый не мешает: через него переступают.
      if (o === self || !o.alive || o.downed || linked(self, o)) continue;
      const ox = o.x - self.x;
      const oy = o.y - self.y;
      const d = Math.hypot(ox, oy);
      if (d > 1e-3 && d - self.bodyRadius - o.bodyRadius < 4 && (ox * dx + oy * dy) / d > -0.3) return o;
    }
    return null;
  }

  private resolveBlock(self: Character, b: Character, dx: number, dy: number, ctx: AiContext): void {
    const M = AI.move;
    if (b.isPlayer) {
      const approaching = b.moveSpeed > 20 && b.vx * (self.x - b.x) + b.vy * (self.y - b.y) > 0;
      if (approaching) {
        this.makeWay(self, b, ctx);
        return;
      }
      this.waitTime += M.blockedToYield;
      if (this.waitTime > M.waitForPlayer) {
        this.waitTime = 0;
        this.status = 'failed';
      }
      return;
    }
    const bm = b.brain?.mover;
    if (!bm || bm.yieldFrom) return; // уже кого-то пропускает — ждём
    const bDir = bm.heading(b);
    if (!bDir) {
      // Стоит на месте — просим отойти; не может — ищем другую дорогу.
      if (!bm.makeWay(b, self, ctx)) {
        this.waitTime += M.blockedToYield;
        if (this.waitTime > 2) {
          this.waitTime = 0;
          this.status = 'failed';
        }
      }
      return;
    }
    if (bDir.x * dx + bDir.y * dy > 0.2) {
      // Идём следом — ждём; если долго, перестраиваем путь.
      this.waitTime += M.blockedToYield;
      if (this.waitTime > 3) {
        this.waitTime = 0;
        this.requestPath(self, ctx, this.goal);
      }
      return;
    }
    // Встречные лоб в лоб.
    const pa = priority(self);
    const pb = priority(b);
    if (pa !== pb) {
      const [loser, winner] = pa < pb ? [self, b] : [b, self];
      loser.brain?.mover.makeWay(loser, winner, ctx);
      return;
    }
    const mine = this.findSpot(self, b, ctx, false);
    const his = bm.findSpot(b, self, ctx, false);
    if (mine && (!his || mine.steps <= his.steps)) this.beginYield(b, mine);
    else if (his) bm.beginYield(self, his);
    else if (self.id > b.id) this.makeWay(self, b, ctx);
    else bm.makeWay(b, self, ctx);
  }

  findSpot(self: Character, other: Character, ctx: AiContext, backOff: boolean): YieldSpot | null {
    const om = other.brain?.mover;
    const pos = { x: other.x, y: other.y };
    let poly: Vec2[] = [pos];
    if (om && om.status === 'moving') poly = [pos, ...om.remaining(AI.yield.otherPathPoints)];
    else if (other.isPlayer && other.moveSpeed > 20) {
      const k = 200 / other.moveSpeed;
      poly = [pos, { x: other.x + other.vx * k, y: other.y + other.vy * k }];
    }
    return findYieldSpot(ctx.nav, ctx.bfs, self, pos, poly, {
      clearance: AI.yield.clearance,
      maxNodes: AI.yield.searchNodes,
      backOff,
    });
  }

  /** Отойти в сторону, пропуская other. false — отойти некуда. */
  makeWay(self: Character, other: Character, ctx: AiContext): boolean {
    if (this.yieldFrom === other) return true;
    const spot = this.findSpot(self, other, ctx, false) ?? this.findSpot(self, other, ctx, true);
    if (!spot) return false;
    this.beginYield(other, spot);
    return true;
  }

  beginYield(other: Character, spot: YieldSpot): void {
    this.yieldFrom = other;
    this.blocker = other;
    this.yieldPts = spot.points;
    this.yieldWp = 1;
    this.yieldTime = 0;
  }

  /**
   * Встречный больше не мешает: стоит на месте (если загораживает — попросим отойти),
   * либо удаляется и его оставшийся путь проходит достаточно далеко от нас.
   */
  private otherPassed(self: Character, o: Character): boolean {
    const Y = AI.yield;
    const om = o.brain?.mover;
    const moving = o.isPlayer ? o.moveSpeed > 10 : om?.status === 'moving' || om?.status === 'pending';
    if (!moving) return true;
    const approaching = o.vx * (self.x - o.x) + o.vy * (self.y - o.y) > 0 && o.moveSpeed > 10;
    if (approaching) return false;
    if (dist(self.x, self.y, o.x, o.y) > Y.resumeDistance) return true;
    const rest = om ? om.remaining(Y.otherPathPoints) : [];
    return rest.length > 0 && pointPolylineDist(self.x, self.y, [{ x: o.x, y: o.y }, ...rest]) >= Y.clearance;
  }

  private updateYield(self: Character, ctx: AiContext, dt: number): void {
    const Y = AI.yield;
    const o = this.yieldFrom!;
    this.yieldTime += dt;
    const pts = this.yieldPts;
    while (this.yieldWp < pts.length && dist(self.x, self.y, pts[this.yieldWp].x, pts[this.yieldWp].y) < 5) this.yieldWp++;
    if (this.yieldWp < pts.length) {
      const p = pts[this.yieldWp];
      const d = dist(self.x, self.y, p.x, p.y);
      const sp = this.speed * 1.1;
      self.wantX = ((p.x - self.x) / d) * sp;
      self.wantY = ((p.y - self.y) / d) * sp;
    } else {
      self.wantX = self.wantY = 0;
    }
    const reached = this.yieldWp >= pts.length;
    if (!o.alive || this.yieldTime > Y.maxWait || (this.yieldTime > 0.5 && this.otherPassed(self, o) && (reached || this.yieldTime > 1.5))) {
      this.yieldFrom = null;
      this.blocker = null;
      if (this.goal >= 0) this.requestPath(self, ctx, this.goal, false);
      else this.status = 'idle';
    }
  }
}
