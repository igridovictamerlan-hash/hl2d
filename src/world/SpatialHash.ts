/**
 * Пространственный хэш для быстрых запросов «кто рядом». Перестраивается каждый тик. Ячейки — плоский массив по
 * прямоугольнику, где бывают объекты (растёт с запасом, когда объект выходит за него), а не Map: запрос с большим
 * радиусом (прицел стрелка — сотни ячеек) раньше делал по поиску в Map на ячейку. Порядок выдачи — ячейки по строкам
 * (y, затем x), в ячейке — в порядке вставки: от него зависят выборы ИИ (первый подходящий, равные расстояния).
 *
 * Массивы ячеек, `used`, `far` и выдача запросов не укорачиваются через `length = 0`: в V8 это выбрасывает буфер
 * массива, и следующий push выделяет новый — так хэш каждый тик порождал около 150 КБ мусора (четверть всего мира).
 * Вместо этого — счётчики: в ячейке действительны первые `counts[i]` элементов, хвост — старые ссылки, их перезапишут.
 */
export class SpatialHash<T extends { x: number; y: number }> {
  private cells: T[][] = [];
  /** Сколько объектов в каждой ячейке (элементы массива ячейки дальше счётчика — прошлые, недействительны). */
  private counts = new Int32Array(0);
  /** Левая верхняя ячейка прямоугольника и его размер в ячейках. */
  private cx0 = 0;
  private cy0 = 0;
  private cols = 0;
  private rows = 0;
  /** Непустые ячейки (что чистить): первые usedN. */
  private used: number[] = [];
  private usedN = 0;
  /** Объекты далеко за картой (прямоугольник не растёт без меры) — проверяются в каждом запросе: первые farN. */
  private far: T[] = [];
  private farN = 0;
  /** Все вставленные с последней очистки, в порядке вставки (кого вообще может вернуть запрос). */
  readonly items: T[] = [];
  /** Сколько в items вставлено после reset (до seal хвост items — прошлые). */
  private itemsN = 0;

  constructor(private readonly cellSize: number) {}

  clear(): void {
    this.reset();
    this.items.length = 0;
  }

  /**
   * Очистка перед перестройкой без выбрасывания буферов: items до seal() содержит хвост прошлых — между reset и seal
   * хэш не читать (EntityManager.rebuildHash).
   */
  reset(): void {
    const counts = this.counts;
    const used = this.used;
    for (let k = 0; k < this.usedN; k++) counts[used[k]] = 0;
    this.usedN = 0;
    this.farN = 0;
    this.itemsN = 0;
  }

  /** Перестройка закончена: items — ровно вставленные. */
  seal(): void {
    if (this.items.length !== this.itemsN) this.items.length = this.itemsN;
  }

  insert(item: T): void {
    const cx = Math.floor(item.x / this.cellSize);
    const cy = Math.floor(item.y / this.cellSize);
    // Не число (ошибка где-то ещё) — в запросы не попадает, как и раньше.
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
    const items = this.items;
    // Вставка вне перестройки (EntityManager.add): items уже ровно вставленные — дописываем в конец.
    if (this.itemsN < items.length) items[this.itemsN] = item;
    else items.push(item);
    this.itemsN++;
    if (cx < this.cx0 || cy < this.cy0 || cx >= this.cx0 + this.cols || cy >= this.cy0 + this.rows) {
      if (Math.abs(cx) > FAR || Math.abs(cy) > FAR) {
        this.far[this.farN++] = item;
        return;
      }
      this.grow(cx, cy);
    }
    const i = (cy - this.cy0) * this.cols + (cx - this.cx0);
    const n = this.counts[i];
    if (n === 0) this.used[this.usedN++] = i;
    this.cells[i][n] = item;
    this.counts[i] = n + 1;
  }

  /** Расширить прямоугольник до ячейки (cx, cy) с запасом; содержимое ячеек переносится как есть. */
  private grow(cx: number, cy: number): void {
    const M = 16;
    const x0 = this.cols ? Math.min(this.cx0, cx - M) : cx - M;
    const y0 = this.rows ? Math.min(this.cy0, cy - M) : cy - M;
    const x1 = this.cols ? Math.max(this.cx0 + this.cols, cx + M + 1) : cx + M + 1;
    const y1 = this.rows ? Math.max(this.cy0 + this.rows, cy + M + 1) : cy + M + 1;
    const cols = x1 - x0;
    const rows = y1 - y0;
    const cells: T[][] = new Array(cols * rows);
    for (let i = 0; i < cells.length; i++) cells[i] = [];
    const counts = new Int32Array(cols * rows);
    const used: number[] = [];
    for (let k = 0; k < this.usedN; k++) {
      const i = this.used[k];
      const j = (Math.floor(i / this.cols) + this.cy0 - y0) * cols + ((i % this.cols) + this.cx0 - x0);
      cells[j] = this.cells[i];
      counts[j] = this.counts[i];
      used.push(j);
    }
    this.cells = cells;
    this.counts = counts;
    this.used = used;
    this.cx0 = x0;
    this.cy0 = y0;
    this.cols = cols;
    this.rows = rows;
  }

  /** Все объекты в ячейках, задевающих круг (x, y, r). Точную дистанцию проверяет вызывающий. */
  query(x: number, y: number, r: number, out: T[] = []): T[] {
    let n = 0;
    const s = this.cellSize;
    const x0 = Math.max(0, Math.floor((x - r) / s) - this.cx0);
    const x1 = Math.min(this.cols - 1, Math.floor((x + r) / s) - this.cx0);
    const y0 = Math.max(0, Math.floor((y - r) / s) - this.cy0);
    const y1 = Math.min(this.rows - 1, Math.floor((y + r) / s) - this.cy0);
    const cells = this.cells;
    const counts = this.counts;
    for (let cy = y0; cy <= y1; cy++) {
      let i = cy * this.cols + x0;
      for (let cx = x0; cx <= x1; cx++, i++) {
        const arr = cells[i];
        for (let k = 0, e = counts[i]; k < e; k++) out[n++] = arr[k];
      }
    }
    for (let k = 0; k < this.farN; k++) {
      const it = this.far[k];
      if (Math.abs(it.x - x) <= r + s && Math.abs(it.y - y) <= r + s) out[n++] = it;
    }
    if (out.length !== n) out.length = n;
    return out;
  }

  /** Объекты не дальше r от точки (точная проверка) — тот же порядок, что query с отсевом, за один проход. */
  within(x: number, y: number, r: number, out: T[] = []): T[] {
    let n = 0;
    const s = this.cellSize;
    const r2 = r * r;
    const x0 = Math.max(0, Math.floor((x - r) / s) - this.cx0);
    const x1 = Math.min(this.cols - 1, Math.floor((x + r) / s) - this.cx0);
    const y0 = Math.max(0, Math.floor((y - r) / s) - this.cy0);
    const y1 = Math.min(this.rows - 1, Math.floor((y + r) / s) - this.cy0);
    const cells = this.cells;
    const counts = this.counts;
    for (let cy = y0; cy <= y1; cy++) {
      let i = cy * this.cols + x0;
      for (let cx = x0; cx <= x1; cx++, i++) {
        const arr = cells[i];
        for (let k = 0, e = counts[i]; k < e; k++) {
          const it = arr[k];
          const dx = it.x - x;
          const dy = it.y - y;
          if (dx * dx + dy * dy <= r2) out[n++] = it;
        }
      }
    }
    for (let k = 0; k < this.farN; k++) {
      const it = this.far[k];
      const dx = it.x - x;
      const dy = it.y - y;
      if (dx * dx + dy * dy <= r2) out[n++] = it;
    }
    // Укорачивать только при меньшей выдаче (length = 0 выбросит буфер — см. выше; пустая выдача, увы, тоже).
    if (out.length !== n) out.length = n;
    return out;
  }
}

/** Дальше стольких ячеек от начала координат — не в сетку (её размер ограничен). */
const FAR = 2048;
