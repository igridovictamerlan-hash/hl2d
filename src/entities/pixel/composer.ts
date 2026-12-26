import type { ComposeAsk, ComposeReply } from './pixelPawn';
import type { PixelSpec } from './pixelSpec';
import { EMPTY, type SpriteCache } from './pixelSprites';
import ComposeWorker from './compose.worker?worker&inline';

/**
 * Сборка спрайтов пешек в отдельном потоке (compose.worker.ts). Новый кадр шага — 0.2–0.3 мс расчёта, а в толпе их сотни в
 * секунду: здесь заказы кадра копятся и уходят одним сообщением, готовые картинки приходят через кадр-другой и
 * ложатся в кэш. Потока нет (тесты, запрет браузера, упал) — active = false, собирает сам кадр.
 */
class Composer {
  private worker: Worker | null = null;
  private tried = false;
  private next = 1;
  private readonly waits = new Map<number, { cache: SpriteCache; key: string }>();
  /** Внешности, которые поток уже знает. */
  private readonly known = new Set<string>();
  private batch: ComposeAsk[] = [];

  /** Запустить поток заранее, на экране загрузки: он читает свой код четверть секунды и больше — толпа ждала бы его. */
  start(): void {
    if (!this.tried) this.open();
  }

  get active(): boolean {
    this.start();
    return this.worker !== null;
  }

  private open(): void {
    this.tried = true;
    if (typeof Worker === 'undefined' || typeof createImageBitmap !== 'function') return;
    try {
      const w = new ComposeWorker();
      w.onmessage = ({ data }: MessageEvent<ComposeReply[]>) => {
        for (const r of data) this.take(r);
      };
      w.onerror = (e) => {
        e.preventDefault?.();
        console.warn(`Поток сборки пешек не работает — собирает кадр (${e.message}).`);
        this.close();
      };
      this.worker = w;
    } catch {
      this.worker = null;
    }
  }

  private take(r: ComposeReply): void {
    const q = this.waits.get(r.id);
    if (!q) {
      r.bmp?.close();
      return;
    }
    this.waits.delete(r.id);
    if (r.error) {
      console.warn(`Поток сборки пешек: ${r.error}`);
      return this.close();
    }
    q.cache.deliver(q.key, r.bmp ? { cv: r.bmp, x0: r.x0, y0: r.y0, w: r.w, h: r.h } : EMPTY);
  }

  /** Потока больше нет: ждущие кадры соберёт отрисовка. */
  private close(): void {
    this.worker?.terminate();
    this.worker = null;
    this.batch.length = 0;
    for (const q of this.waits.values()) q.cache.forget(q.key);
    this.waits.clear();
  }

  /** Заказать спрайт key кэша cache. */
  ask(cache: SpriteCache, key: string, sp: PixelSpec, job: Pick<ComposeAsk, 'f' | 'arms' | 'plan' | 'cut'>): void {
    const id = this.next++;
    this.waits.set(id, { cache, key });
    cache.expect(key);
    const fresh = !this.known.has(sp.key);
    if (fresh) this.known.add(sp.key);
    this.batch.push({ id, look: sp.key, sp: fresh ? sp : null, ...job });
  }

  /** Заказы кадра — потоку. */
  flush(): void {
    if (!this.batch.length || !this.worker) return;
    this.worker.postMessage(this.batch);
    this.batch = [];
  }
}

export const composer = new Composer();
