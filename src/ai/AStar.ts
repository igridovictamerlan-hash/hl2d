import { STEP_DX, STEP_DY, type NavGrid } from '../world/NavGrid';
import { MinHeap } from '../core/MinHeap';
import { AI } from '../config/ai';

export interface PathOptions {
  /** id зон, которых стоит избегать (множитель стоимости avoidCost, по умолчанию AI.avoidZoneCost). */
  avoidZones?: ReadonlySet<number>;
  avoidCost?: number;
  /** Доп. стоимость входа в якорь (например, обход стоящего персонажа). */
  extraCost?: (anchor: number) => number;
  /** Цена людного места (карта толпы, systems/Crowd.ts): как extraCost, но путь спрямляется как обычно. */
  crowdCost?: (anchor: number) => number;
  /** Закрытые якоря (режимный объект без пропуска): снаружи в них не входят, изнутри — выходят. */
  blocked?: (anchor: number) => boolean;
  maxNodes?: number;
  /**
   * Вес эвристики (≥ 1): больше 1 — «жадный» A*, раскрывает в разы меньше узлов, путь длиннее не больше чем во столько
   * раз. Дальним от игрока NPC (config/population.ts, LOD.paths.weight) — их путей не видно.
   */
  weight?: number;
}

/** Состояние поиска: идёт (не уложился в бюджет — продолжить run), путь найден, пути нет. */
export type SearchState = 'running' | 'found' | 'failed';

const SQRT2 = Math.SQRT2;
/** Шаги NavGrid — целыми числами: в горячем цикле быстрее обычного массива. */
const DX = Int32Array.from(STEP_DX);
const DY = Int32Array.from(STEP_DY);

/**
 * Обход кармана цели: метки, очередь и счётчик поколений. Обход синхронный (не прерывается), поэтому один на все
 * поисковики сетки (AStar.sibling).
 */
class PocketScratch {
  readonly seen: Uint32Array;
  readonly queue = new Int32Array(AI.pathPocketMax);
  gen = 0;

  constructor(n: number) {
    this.seen = new Uint32Array(n);
  }
}

/**
 * A* по якорям 2×2 (учитывает радиус кружка), 8 направлений без срезания углов,
 * эвристика — октильное расстояние. Массивы переиспользуются между поисками (счётчик поколений).
 *
 * Поиск можно вести по частям: begin → run(бюджет узлов) → … → run → path. Всё состояние (куча, g, родители, метки)
 * лежит в массивах поисковика, прерывание — только между раскрытиями узлов: путь тот же, что одним вызовом find
 * (если между частями не менялись сетка и цены). Пока поиск не закончен, другой на этом поисковике не начинать —
 * для параллельных поисков есть sibling (PathService).
 */
export class AStar {
  private readonly g: Float64Array;
  private readonly parent: Int32Array;
  /** Метка узла: 2 × поиск — виден, +1 — раскрыт. Одна на узел — вдвое меньше обращений к памяти, чем двумя массивами. */
  private readonly mark: Uint32Array;
  private readonly heap = new MinHeap(4096);
  private gen = 0;
  private readonly pk: PocketScratch;
  /** Текущий поиск (begin): концы, параметры, раскрыто узлов. */
  private start = -1;
  private goal = -1;
  private opts: PathOptions = {};
  private expanded = 0;
  /** Где текущий поиск: 'failed' — нет поиска или пути. */
  state: SearchState = 'failed';
  /** Сколько узлов раскрыл последний (или идущий) поиск — для бюджета PathService и замеров. */
  lastExpanded = 0;
  /** Отказов по карману цели (для замеров). */
  pocketFails = 0;

  constructor(
    private readonly nav: NavGrid,
    pocket?: PocketScratch,
  ) {
    const n = nav.w * nav.h;
    this.g = new Float64Array(n);
    this.parent = new Int32Array(n);
    this.mark = new Uint32Array(n);
    this.pk = pocket ?? new PocketScratch(n);
  }

  /** Второй поисковик той же сетки (свои массивы поиска, общий обход кармана) — для отложенных поисков. */
  sibling(): AStar {
    return new AStar(this.nav, this.pk);
  }

  /**
   * Цель в замкнутом кармане, куда из start не попасть: обход в обратную сторону от цели (кто может шагнуть в узел),
   * не больше pathPocketMax якорей. true — карман исчерпан, start в нём нет (пути нет); false — дошли до start или
   * карман больше предела (неизвестно). Правило «в закрытое снаружи не входят» — то же, что в run: шаг u→v есть,
   * если u закрыт или v открыт.
   */
  private pocket(goal: number, start: number, blocked: ((anchor: number) => boolean) | undefined): boolean {
    const nav = this.nav;
    const gen = ++this.pk.gen;
    const seen = this.pk.seen;
    const q = this.pk.queue;
    let head = 0;
    let tail = 0;
    seen[goal] = gen;
    q[tail++] = goal;
    const steps = nav.steps;
    const off = nav.stepOff;
    while (head < tail) {
      const v = q[head++];
      const closedV = !!blocked && blocked(v);
      // Маска шагов симметрична: из u в v шагнуть можно, если можно из v в u (NavGrid.steps).
      const mask = steps[v];
      for (let k = 0; k < 8; k++) {
        if (((mask >> k) & 1) === 0) continue;
        const u = v + off[k];
        if (seen[u] === gen) continue;
        if (closedV && !blocked!(u)) continue;
        if (u === start || tail >= q.length) return false;
        seen[u] = gen;
        q[tail++] = u;
      }
    }
    return true;
  }

  /** Путь из якорей от start до goal (включительно) или null — весь поиск сразу. */
  find(start: number, goal: number, opts: PathOptions = {}): number[] | null {
    this.begin(start, goal, opts);
    this.run(Infinity);
    return this.path();
  }

  /** Начать поиск (прежний, если не закончен, бросается). Сразу ясные случаи — 'found' / 'failed' без раскрытий. */
  begin(start: number, goal: number, opts: PathOptions = {}): SearchState {
    const nav = this.nav;
    this.lastExpanded = this.expanded = 0;
    this.start = start;
    this.goal = goal;
    this.opts = opts;
    if (start < 0 || goal < 0 || !nav.walk[start] || !nav.walk[goal]) return (this.state = 'failed');
    if (start === goal) return (this.state = 'found');
    if (opts.blocked && opts.blocked(goal) && !opts.blocked(start)) return (this.state = 'failed');
    const gen = ++this.gen;
    const heap = this.heap;
    heap.clear();
    this.g[start] = 0;
    this.mark[start] = gen * 2;
    this.parent[start] = -1;
    // Октильное расстояние до цели × вес: у первого узла порядок в куче от него не зависит.
    heap.push(start, 0);
    return (this.state = 'running');
  }

  /**
   * Продолжить текущий поиск: раскрыть не больше budget узлов. 'running' — бюджет кончился, поиск ждёт следующего
   * вызова (lastExpanded — сколько раскрыто всего).
   */
  run(budget: number): SearchState {
    if (this.state !== 'running') return this.state;
    const nav = this.nav;
    const start = this.start;
    const goal = this.goal;
    const opts = this.opts;
    const seen = this.gen * 2;
    const shut = seen + 1;
    const avoid = opts.avoidZones;
    const avoidCost = opts.avoidCost ?? AI.avoidZoneCost;
    const extra = opts.extraCost;
    const crowd = opts.crowdCost;
    const blocked = opts.blocked;
    const maxNodes = opts.maxNodes ?? AI.pathMaxNodes;
    const heap = this.heap;
    // Горячий цикл (до AI.pathMaxNodes узлов): массивы и сетка — в локальных, шаги — по готовой маске NavGrid.steps
    // (проходимость соседа и углы диагонали уже проверены). Порядок шагов и арифметика цены — прежние: путь тот же.
    const g = this.g;
    const parent = this.parent;
    const mark = this.mark;
    const steps = nav.steps;
    const off = nav.stepOff;
    const cost = nav.cost;
    const zone = nav.zone;
    const pocketAfter = AI.pathPocketAfter;
    // Эвристика — октильное расстояние до цели × вес: место узла считаем раз, соседей — сдвигом.
    const w = nav.w;
    const gx = goal % w;
    const gy = (goal - gx) / w;
    const hw = opts.weight ?? 1;
    let expanded = this.expanded;
    // Прерывание — до извлечения из кучи: всё состояние поиска в массивах, продолжение идёт точно тем же порядком.
    const stopAt = expanded + budget;
    let state: SearchState = 'failed';
    while (heap.size > 0) {
      if (expanded >= stopAt) {
        state = 'running';
        break;
      }
      const cur = heap.pop();
      if (mark[cur] === shut) continue;
      mark[cur] = shut;
      if (cur === goal) {
        state = 'found';
        break;
      }
      if (++expanded > maxNodes) break;
      // Поиск затянулся — не в замкнутом ли кармане цель (один раз за поиск).
      if (expanded === pocketAfter && this.pocket(goal, start, blocked)) {
        this.pocketFails++;
        break;
      }
      const inside = !!blocked && blocked(cur);
      const gCur = g[cur];
      const mask = steps[cur];
      const cx = cur % w;
      const ex = cx - gx;
      const ey = (cur - cx) / w - gy;
      for (let k = 0; k < 8; k++) {
        // Сосед проходим; диагональ — только если оба прямых соседа проходимы (не режем углы).
        if (((mask >> k) & 1) === 0) continue;
        const n = cur + off[k];
        const m = mark[n];
        if (m === shut) continue;
        if (blocked && !inside && blocked(n)) continue;
        let step = (k >= 4 ? SQRT2 : 1) * cost[n];
        if (avoid && n !== goal && avoid.has(zone[n])) step *= avoidCost;
        if (extra) step += extra(n);
        if (crowd) step += crowd(n);
        const ng = gCur + step;
        if (m !== seen || ng < g[n]) {
          mark[n] = seen;
          g[n] = ng;
          parent[n] = cur;
          const dx = Math.abs((ex + DX[k]) | 0);
          const dy = Math.abs((ey + DY[k]) | 0);
          heap.push(n, ng + hw * (dx > dy ? dx + (SQRT2 - 1) * dy : dy + (SQRT2 - 1) * dx));
        }
      }
    }
    this.expanded = this.lastExpanded = expanded;
    return (this.state = state);
  }

  /** Путь законченного поиска (якоря от start до goal) или null — пути нет или поиск ещё идёт. */
  path(): number[] | null {
    if (this.state !== 'found') return null;
    if (this.start === this.goal) return [this.start];
    const parent = this.parent;
    const path: number[] = [];
    for (let i = this.goal; i !== -1; i = parent[i]) path.push(i);
    return path.reverse();
  }
}
