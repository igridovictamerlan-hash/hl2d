import type { NavGrid } from '../world/NavGrid';
import type { GameMap } from '../world/GameMap';
import { AStar, type PathOptions } from './AStar';
import { smoothPath } from './smoothing';
import { CHARACTER } from '../config/entities';
import { AI } from '../config/ai';
import type { Vec2 } from '../core/math';

export type PathStatus = 'pending' | 'done' | 'failed' | 'cancelled';

export class PathRequest {
  status: PathStatus = 'pending';
  /** Сглаженный путь в пикселях мира (первая точка — текущая позиция). */
  points: Vec2[] = [];

  constructor(
    readonly fromX: number,
    readonly fromY: number,
    readonly goal: number,
    readonly opts: PathOptions,
  ) {}

  cancel(): void {
    if (this.status === 'pending') this.status = 'cancelled';
  }
}

/** Поисковик A* и запрос, чей поиск на нём идёт (null — свободен). */
interface Worker {
  astar: AStar;
  req: PathRequest | null;
}

/**
 * Очередь запросов пути. За тик — не больше budget новых поисков и nodeBudget раскрытых узлов на все (при очереди —
 * больше, nodeBurst): 20+ NPC, одновременно выбравшие цель, и длинный поиск (обход «чужих» зон через полгорода — до
 * 30 тыс. узлов, ~20 мс) не дают рывок кадра. Поиск, не уложившийся в остаток бюджета, откладывается на своём поисковике (до AI.pathWorkers
 * сразу) и продолжается на следующих тиках — путь тот же, приходит на несколько тиков позже.
 *
 * Порядок за тик: сначала новые запросы (короткие поиски — их большинство — не ждут длинных), потом отложенные
 * остатком бюджета, старые первыми. Все поисковики заняты отложенными — новые ждут.
 */
export class PathService {
  private readonly workers: Worker[] = [];
  /** Отложенные поиски — старые первыми. */
  private readonly active: Worker[] = [];
  /** Очередь запросов: голова — head (shift() по массиву в сотни запросов стоил O(n) на каждый поиск). */
  private queue: PathRequest[] = [];
  private head = 0;
  /** Поисков за тик (Game поднимает по числу NPC — config/population.ts, LOD.paths). */
  budget: number = AI.pathBudgetPerTick;
  /** Раскрытых узлов A* за тик на все поиски (Infinity — каждый поиск целиком в свой тик, как раньше). */
  nodeBudget: number = AI.pathNodesPerTick;
  /** Прибавка к nodeBudget при очереди: perRequest узлов на каждый ждущий запрос, всего не больше max. */
  nodeBurst: { perRequest: number; max: number } = AI.pathNodesBurst;
  /** Счётчики для замеров (npm run bench): поисков, раскрыто узлов, поисков дольше одного тика. */
  readonly stats = { searches: 0, nodes: 0, deferred: 0 };

  constructor(
    private readonly map: GameMap,
    private readonly nav: NavGrid,
  ) {
    this.workers.push({ astar: new AStar(nav), req: null });
  }

  get pending(): number {
    return this.queue.length - this.head + this.active.length;
  }

  request(fromX: number, fromY: number, goal: number, opts: PathOptions = {}): PathRequest {
    const req = new PathRequest(fromX, fromY, goal, opts);
    this.queue.push(req);
    return req;
  }

  /** Бюджет узлов на этот тик: базовый, при наплыве запросов — больше (AI.pathNodesBurst). */
  tickNodes(): number {
    const b = this.nodeBudget;
    return b + Math.min(this.nodeBurst.perRequest * this.pending, Math.max(0, this.nodeBurst.max - b));
  }

  /** Очередь за тик — разом (частями — begin и work). */
  process(budget = this.budget, nodes = this.tickNodes()): void {
    this.begin(budget, nodes);
    this.work(Infinity);
  }

  /** Остаток этого тика: новых поисков, узлов на все; поиск, прерванный по времени; идут ли ещё новые; какой отложенный — следующий. */
  private starts = 0;
  private left = 0;
  private current: Worker | null = null;
  private fresh = false;
  private at = 0;

  /** Начать тик очереди: бюджеты и отменённые. */
  begin(budget = this.budget, nodes = this.tickNodes()): void {
    // Отменённые, пока ждали (NPC сменил цель), — поисковик свободен.
    for (let i = this.active.length - 1; i >= 0; i--) {
      if (this.active[i].req!.status !== 'pending') this.release(i);
    }
    this.starts = budget;
    this.left = nodes;
    this.current = null;
    this.fresh = true;
    this.at = 0;
  }

  /**
   * Вести поиски этого тика до срока until (мс performance.now(); Infinity — пока не кончится бюджет). true — бюджет тика
   * отработан; false — вышло время, позвать ещё раз. Какие поиски и сколько узлов — от сроков не зависит.
   */
  work(until: number): boolean {
    const active = this.active;
    const q = this.queue;
    while (this.fresh) {
      let worker = this.current;
      if (!worker) {
        if (this.head >= q.length || this.starts <= 0 || this.left <= 0 || !(worker = this.freeWorker(AI.pathWorkers))) {
          this.fresh = false;
          break;
        }
        const req = q[this.head++];
        if (req.status !== 'pending') continue;
        this.starts--;
        if (!this.open(req, worker)) continue;
        worker.req = req;
      }
      const inTime = this.dig(worker.astar, until);
      this.current = inTime ? null : worker;
      if (!inTime) return false;
      if (worker.astar.state === 'running') {
        active.push(worker);
        this.stats.deferred++;
      } else {
        const req = worker.req!;
        worker.req = null;
        this.finish(req, worker.astar);
      }
    }
    while (this.at < active.length && this.left > 0) {
      const worker = active[this.at];
      if (!this.dig(worker.astar, until)) return false;
      if (worker.astar.state === 'running') this.at++;
      else {
        this.finish(worker.req!, worker.astar);
        this.release(this.at);
      }
    }
    // Голова ушла далеко — убрать обработанные (порядок оставшихся прежний).
    if (this.head === q.length) {
      q.length = 0;
      this.head = 0;
    } else if (this.head > 256 && this.head * 2 > q.length) {
      q.splice(0, this.head);
      this.head = 0;
    }
    return true;
  }

  /** Раскрывать узлы, пока поиск не кончится или не кончится бюджет тика (true) — либо пока не вышло время (false). */
  private dig(astar: AStar, until: number): boolean {
    for (;;) {
      const before = astar.lastExpanded;
      const state = astar.run(until === Infinity ? this.left : Math.min(this.left, AI.pathChunk));
      const n = astar.lastExpanded - before;
      this.left -= n;
      this.stats.nodes += n;
      if (state !== 'running' || this.left <= 0) return true;
      if (performance.now() >= until) return false;
    }
  }

  /** Синхронный поиск (тесты, отладка): целиком, на свободном поисковике — отложенные не трогает. */
  findNow(fromX: number, fromY: number, goal: number, opts: PathOptions = {}): Vec2[] | null {
    const req = new PathRequest(fromX, fromY, goal, opts);
    const { astar } = this.freeWorker(Infinity)!;
    if (this.open(req, { astar, req: null })) {
      astar.run(Infinity);
      this.stats.nodes += astar.lastExpanded;
      this.finish(req, astar);
    }
    return req.status === 'done' ? req.points : null;
  }

  /** Свободный поисковик (новый — пока их меньше max) или null. */
  private freeWorker(max: number): Worker | null {
    for (const w of this.workers) if (!w.req) return w;
    if (this.workers.length >= max) return null;
    const w: Worker = { astar: this.workers[0].astar.sibling(), req: null };
    this.workers.push(w);
    return w;
  }

  private release(i: number): void {
    this.active[i].req = null;
    this.active.splice(i, 1);
  }

  /** Поставить запрос на поисковик; false — пути нет заведомо (отказ уже записан). */
  private open(req: PathRequest, worker: Worker): boolean {
    const nav = this.nav;
    this.stats.searches++;
    const from = nav.nearestWalkable(req.fromX, req.fromY);
    // Между городом и канализацией пути нет (только люки) — не перебираем всю карту зря.
    const sameLevel = from >= 0 && req.goal >= 0 && nav.level[from] === nav.level[req.goal];
    if (!sameLevel) {
      req.status = 'failed';
      return false;
    }
    worker.astar.begin(from, req.goal, req.opts);
    return true;
  }

  /** Поиск закончен: сглаженный путь в запрос или отказ. */
  private finish(req: PathRequest, astar: AStar): void {
    const nav = this.nav;
    const anchors = astar.path();
    if (!anchors) {
      req.status = 'failed';
      return;
    }
    const pts: Vec2[] = [{ x: req.fromX, y: req.fromY }];
    for (const a of anchors) pts.push({ x: nav.worldX(a), y: nav.worldY(a) });
    // Путь с ценой местности (укрытия) спрямляется только внутри одного класса: открытое место не срезает ход сообщения.
    const extra = req.opts.extraCost;
    let classes: number[] | undefined;
    if (extra) {
      classes = [extra(anchors[0]) > 0 ? 1 : 0];
      for (const a of anchors) classes.push(extra(a) > 0 ? 1 : 0);
    }
    req.points = smoothPath(this.map, pts, CHARACTER.radius, 2, classes, nav.openTiles);
    req.status = 'done';
  }
}
