import { SOUNDS } from './sounds';
import { renderSound, type Rendered } from './synth';
import SynthWorker from './synth.worker?worker&inline';

interface Job {
  name: string;
  variant: number;
  /** Отклик места считается под частоту контекста (свёртка другой не примет) и отдаётся сюда. */
  rate?: number;
  done?: (b: AudioBuffer) => void;
}

/** Задание потоку синтеза и его ответ (ch: null — рецепт упал). */
export interface SynthAsk {
  id: number;
  name: string;
  variant: number;
  rate?: number;
}
export interface SynthReply {
  id: number;
  rate: number;
  ch: Rendered['ch'] | null;
  error?: string;
}

/** Заданий у потока синтеза сразу: второе — чтобы он не ждал главный поток между звуками; больше — очередь не обогнать. */
const AHEAD = 2;
/** Без потока: сколько мс счёта за раз и пауза между порциями — звуки готовятся, пока открыто меню. */
const SLICE = 6;
const PAUSE = 12;

/**
 * Готовые звуки: считает их по рецептам (audio/sounds.ts) с запуска игры в отдельном потоке (synth.worker.ts) —
 * сначала по одному варианту каждого, потом остальные. Чего ещё нет, того не слышно, но оно встаёт в очередь первым.
 * Поток не поднялся (страница его запрещает) — считает маленькими порциями здесь же, как раньше.
 */
export class SoundBank {
  private readonly ready = new Map<string, AudioBuffer[]>();
  private readonly last = new Map<string, number>();
  private jobs: Job[] = [];
  private timer = 0;
  private worker: Worker | null = null;
  /** Отданы потоку, ответа ещё нет. */
  private readonly sent = new Map<number, Job>();
  private nextId = 1;
  /** Поток не поднялся или упал — считаем на главном. */
  private refused = false;

  constructor() {
    const most = Math.max(...Object.values(SOUNDS).map((d) => d.variants));
    for (let v = 0; v < most; v++) {
      for (const [name, d] of Object.entries(SOUNDS)) if (v < d.variants && !name.startsWith('ir_')) this.jobs.push({ name, variant: v });
    }
  }

  /** Сколько ещё считать (0 — всё готово). */
  get pending(): number {
    return this.jobs.length + this.sent.size;
  }

  start(): void {
    if (!this.worker && !this.refused && this.jobs.length) this.hire();
    this.pump();
  }

  private hire(): void {
    try {
      const w = new SynthWorker();
      w.onmessage = (e: MessageEvent<SynthReply>) => this.reply(e.data);
      w.onerror = () => this.refuse();
      this.worker = w;
    } catch {
      this.refused = true;
    }
  }

  /** Поток отказал: его задания — обратно в начало очереди, дальше — здесь. */
  private refuse(): void {
    this.refused = true;
    this.worker?.terminate();
    this.worker = null;
    this.jobs.unshift(...this.sent.values());
    this.sent.clear();
    this.pump();
  }

  private pump(): void {
    if (!this.worker) return this.slice();
    while (this.jobs.length && this.sent.size < AHEAD) {
      const j = this.jobs.shift()!;
      const id = this.nextId++;
      this.sent.set(id, j);
      this.worker.postMessage({ id, name: j.name, variant: j.variant, rate: j.rate } satisfies SynthAsk);
    }
    // Всё посчитано — поток не нужен; понадобится отклик места (impulse) — поднимется новый.
    if (!this.sent.size) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  private reply(r: SynthReply): void {
    const j = this.sent.get(r.id);
    this.sent.delete(r.id);
    if (j && r.ch) this.keep(j, { rate: r.rate, ch: r.ch });
    else if (r.error) console.error(`Звук не посчитан: ${r.error}`);
    this.pump();
  }

  /** Порция счёта на главном потоке. */
  private slice(): void {
    if (this.timer || !this.jobs.length) return;
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      const t0 = performance.now();
      while (this.jobs.length && performance.now() - t0 < SLICE) {
        const j = this.jobs.shift()!;
        // Один сломанный рецепт — без одного звука, а не без всех следующих.
        try {
          this.keep(j, renderSound(j.name, j.variant, j.rate));
        } catch (e) {
          console.error(`Звук не посчитан: ${j.name}`, e);
        }
      }
      this.slice();
    }, PAUSE);
  }

  private keep(j: Job, { rate, ch }: Rendered): void {
    const b = new AudioBuffer({ length: ch[0].length, numberOfChannels: ch.length, sampleRate: rate });
    for (let k = 0; k < ch.length; k++) b.copyToChannel(ch[k], k);
    if (j.done) return j.done(b);
    const list = this.ready.get(j.name);
    if (list) list.push(b);
    else this.ready.set(j.name, [b]);
  }

  /** Отклик места под частоту контекста — вне очереди. */
  impulse(name: string, rate: number, done: (b: AudioBuffer) => void): void {
    this.jobs.unshift({ name, variant: 0, rate, done });
    this.start();
  }

  /** Случайный вариант звука, не тот же, что в прошлый раз; null — ещё не готов (тогда — в начало очереди). */
  pick(name: string): AudioBuffer | null {
    const list = this.ready.get(name);
    if (!list) {
      const i = this.jobs.findIndex((j) => j.name === name && !j.done);
      if (i > 0) this.jobs.unshift(this.jobs.splice(i, 1)[0]);
      return null;
    }
    if (list.length === 1) return list[0];
    const was = this.last.get(name) ?? -1;
    // Звук — не игровая логика: Math.random допустим.
    let k = Math.floor(Math.random() * (list.length - (was >= 0 && was < list.length ? 1 : 0)));
    if (was >= 0 && k >= was) k++;
    this.last.set(name, k);
    return list[k];
  }
}
