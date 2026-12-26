import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { GameLoop } from '../src/core/GameLoop';
import { GAME } from '../src/config/game';

/** Игровой цикл: шаг, предел догоняния и ошибки в тике или кадре (кадры листает тест). */
describe('игровой цикл', () => {
  let queue: ((t: number) => void)[] = [];
  let now = 0;

  beforeEach(() => {
    queue = [];
    now = 0;
    vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => queue.push(f));
    vi.stubGlobal('cancelAnimationFrame', () => (queue = []));
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const frame = (ms: number): void => {
    now += ms;
    const run = queue;
    queue = [];
    for (const f of run) f(now);
  };

  test('тиков столько, сколько прошло времени; последний в кадре помечен', () => {
    const lasts: boolean[] = [];
    let drawn = 0;
    const loop = new GameLoop((_, last) => lasts.push(last), () => drawn++);
    loop.start();
    frame(50);
    expect(lasts).toEqual([false, false, true]);
    expect(drawn).toBe(1);
    for (let i = 0; i < 60; i++) frame(1000 / 60);
    expect(lasts.length).toBe(63);
  });

  test('долгий кадр: догоняет не больше предела и остаток не копит', () => {
    let ticks = 0;
    const loop = new GameLoop(() => ticks++, () => {});
    loop.start();
    frame(240);
    expect(ticks).toBe(GAME.maxStepsPerFrame);
    frame(1000 / 60);
    expect(ticks).toBe(GAME.maxStepsPerFrame + 1);
  });

  test('процессор не успевает: кадр не растягивается догонянием, мир идёт не медленнее половины', () => {
    const run = (cost: number, draw: number): { frame: number; speed: number } => {
      let ticks = 0;
      now = 0;
      queue = [];
      const loop = new GameLoop(() => { ticks++; now += cost; }, () => { now += draw; });
      loop.start();
      for (let i = 0; i < 60; i++) frame(1);
      const [from, was] = [now, ticks];
      for (let i = 0; i < 60; i++) frame(1);
      loop.stop();
      return { frame: (now - from) / 60, speed: ((ticks - was) * 1000) / GAME.tickRate / (now - from) };
    };
    // Успевает — время настоящее.
    expect(run(5, 4).speed).toBeCloseTo(1, 1);
    // Тик 15 мс из 16,7: раньше по пять тиков на кадр — 85 мс, теперь — два.
    const slow = run(15, 10);
    expect(slow.frame).toBeLessThan(GAME.loop.longest + 6);
    expect(slow.speed).toBeGreaterThan(0.7);
    // Совсем медленно — мир не встаёт.
    expect(run(30, 20).speed).toBeGreaterThan(0.3);
  });

  test('ошибка в тике: игра рисует и идёт дальше, об ошибке сообщено', () => {
    let ticks = 0;
    let drawn = 0;
    const errors: unknown[] = [];
    const loop = new GameLoop(() => {
      if (++ticks === 2) throw new Error('сломалось');
    }, () => drawn++);
    loop.onError = (e) => errors.push((e as Error).message);
    loop.onGiveUp = () => errors.push('остановка');
    loop.start();
    for (let i = 0; i < 30; i++) frame(17);
    expect(errors).toEqual(['сломалось']);
    expect(ticks).toBeGreaterThan(25);
    expect(drawn).toBe(30);
  });

  test('ошибки подряд дольше предела — остановка; один целый кадр обнуляет счёт', () => {
    let bad = true;
    let gave = 0;
    const loop = new GameLoop(() => {}, () => {
      if (bad) throw new Error('кадр');
    });
    loop.onError = () => {};
    loop.onGiveUp = () => gave++;
    loop.start();
    const most = GAME.loop.giveUp * 1000;
    for (let t = 0; t < most - 200; t += 100) frame(100);
    bad = false;
    frame(100);
    bad = true;
    for (let t = 0; t < most - 200; t += 100) frame(100);
    expect(gave).toBe(0);
    for (let t = 0; t < 600; t += 100) frame(100);
    expect(gave).toBe(1);
    expect(queue.length).toBe(0);
  });

  test('монитор быстрее логики: кадры без тика не прячут сломанный тик', () => {
    let gave = 0;
    let told = 0;
    const loop = new GameLoop(() => {
      throw new Error('тик');
    }, () => {});
    loop.onError = () => told++;
    loop.onGiveUp = () => gave++;
    loop.start();
    for (let t = 0; t < GAME.loop.giveUp * 1000 + 100; t += 6) frame(6);
    expect(told).toBeGreaterThan(100);
    expect(gave).toBe(1);
  });

  test.each([
    [165, 90, 82.5],
    [165, 60, 55],
    [144, 60, 72],
    [120, 60, 60],
    [60, 60, 60],
    [60, 90, 60],
    [165, 0, 165],
  ])('монитор %i Гц, предел %i — %f к/с, ровным шагом; логика — свои 60 тиков', (hz, cap, fps) => {
    let ticks = 0;
    const drawn: number[] = [];
    const loop = new GameLoop(() => ticks++, () => drawn.push(now));
    loop.maxFps = cap;
    loop.start();
    for (let i = 0; i < hz * 4; i++) frame(1000 / hz);
    expect(drawn.length / 4).toBeGreaterThan(fps - 1);
    expect(drawn.length / 4).toBeLessThan(fps + 1);
    expect(Math.abs(ticks - 240)).toBeLessThanOrEqual(2);
    const gaps = drawn.slice(1).map((t, k) => t - drawn[k]);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.01);
  });

  /** Сон игрока на экране hz: тик стоит tick мс, отрисовка — draw мс; кадр ждёт, пока код закончит. */
  const nap = (hz: number, tick: number, draw: number, secs = 6): { ticks: number; gaps: number[]; lasts: number } => {
    let ticks = 0;
    let lasts = 0;
    const at: number[] = [];
    const loop = new GameLoop((_, last) => {
      now += tick;
      ticks++;
      if (last) lasts++;
    }, () => {
      at.push(now);
      now += draw;
    });
    loop.timeScale = 5;
    loop.start();
    const step = 1000 / hz;
    while (now < secs * 1000) frame((Math.floor(now / step + 1e-6) + 1) * step - now);
    // Первая секунда — цикл узнаёт цену тика.
    const late = at.filter((t) => t > 1000);
    return { ticks, lasts, gaps: late.slice(1).map((t, k) => t - late[k]) };
  };

  test('сон на медленной логике: кадры ровные, лишние шаги не втискиваются', () => {
    // 300 тиков в секунду по 5 мс — полторы секунды работы на секунду: столько не успеть.
    const { ticks, gaps } = nap(165, 5, 2.5);
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    expect(1000 / mean).toBeGreaterThan(50);
    expect(Math.max(...gaps)).toBeLessThan(25);
    // Время всё равно идёт быстрее обычного.
    expect(ticks / 6).toBeGreaterThan(100);
  });

  test('сон на быстрой машине идёт впятеро быстрее; в каждом кадре с тиками последний помечен один раз', () => {
    const { ticks, gaps, lasts } = nap(165, 0.4, 1);
    expect(ticks / 6).toBeGreaterThan(290);
    expect(Math.max(...gaps)).toBeLessThan(20);
    expect(lasts).toBeLessThanOrEqual(gaps.length * 1.3);
  });

  test('тик длиннее кадра: во сне он в кадре один, игра не встаёт', () => {
    const { ticks, gaps } = nap(60, 30, 3);
    expect(Math.max(...gaps)).toBeLessThan(52);
    expect(ticks / 6).toBeGreaterThan(18);
  });

  test('логика наперёд упала — ошибка засчитана её тику, а не кадру без тика', () => {
    const errors: string[] = [];
    let ticks = 0;
    let bad = true;
    const post = pump();
    const loop = new GameLoop(() => ticks++, () => {}, () => {
      if (bad) throw new Error('наперёд');
      return false;
    });
    loop.onError = (e) => errors.push((e as Error).message);
    loop.start();
    frame(17);
    post();
    frame(6);
    expect(errors).toEqual([]);
    bad = false;
    post();
    frame(12);
    expect(errors).toEqual(['наперёд']);
    expect(ticks).toBe(2);
  });

  /** Очередь сообщений MessageChannel: листает тест. */
  function pump(): () => void {
    let sent: (() => void)[] = [];
    vi.stubGlobal('MessageChannel', class {
      port1: { onmessage: (() => void) | null } = { onmessage: null };
      port2 = { postMessage: () => sent.push(() => this.port1.onmessage?.()) };
    });
    return () => {
      const run = sent;
      sent = [];
      for (const f of run) f();
    };
  }
});

/**
 * Паузы между кадрами на часах теста: задачи браузера (сообщения, таймеры, кадры) идут по одной, у каждой своя цена.
 */
describe('ритм кадра', () => {
  interface Task { at: number; run: () => void }
  let now = 0;
  let tasks: Task[] = [];

  beforeEach(() => {
    now = 1000;
    tasks = [];
    const put = (at: number, run: () => void): Task => {
      const t = { at, run };
      tasks.push(t);
      return t;
    };
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.stubGlobal('clearTimeout', () => {});
    // Таймер опаздывает до миллисекунды, как в браузере.
    let k = 0;
    vi.stubGlobal('setTimeout', (f: () => void, ms: number) => put(now + ms + ((k = (k * 7 + 3) % 10) / 10), f));
    vi.stubGlobal('MessageChannel', class {
      port1: { onmessage: (() => void) | null } = { onmessage: null };
      port2 = { postMessage: () => put(now, () => this.port1.onmessage?.()) };
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Крутить до момента end; каждая задача стоит хотя бы 0.02 мс. */
  const run = (end: number): void => {
    while (now < end && tasks.length) {
      let i = 0;
      for (let j = 1; j < tasks.length; j++) if (tasks[j].at < tasks[i].at) i = j;
      const [t] = tasks.splice(i, 1);
      now = Math.max(now, t.at);
      t.run();
      now += 0.02;
    }
  };

  /** Игра: кадр draw мс, срочная часть тика 1 мс, отложенная — rest мс, кусками. */
  function game(draw: number, rest: number) {
    let left = 0;
    const log = { frames: [] as number[], alpha: [] as number[], ticks: 0, late: 0, pieces: [] as number[] };
    const loop = new GameLoop(() => {
      // Не досчитали в паузах — в кадре.
      now += left + 1;
      log.late += left;
      left = rest;
      log.ticks++;
    }, () => {
      log.frames.push(now);
      now += draw;
    }, (until) => {
      const t = now;
      while (left > 0 && now < until) {
        const d = Math.min(0.1, left);
        now += d;
        left -= d;
      }
      log.pieces.push(now - t);
      return left > 1e-9;
    });
    return { loop, log };
  }
  const second = (log: { frames: number[] }): number => log.frames.filter((t) => t >= now - 1000).length;

  test('свой ритм: 165 к/с, 60 тиков, отложенное успевает в паузах кусками', () => {
    vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => tasks.push({ at: now + 0.3, run: () => f(now) }));
    const { loop, log } = game(3, 4);
    loop.hz = 165;
    loop.start();
    run(3000);
    expect(second(log)).toBeGreaterThanOrEqual(164);
    expect(second(log)).toBeLessThanOrEqual(166);
    expect(Math.abs(log.ticks - 120)).toBeLessThanOrEqual(2);
    expect(log.late).toBeLessThan(5);
    expect(Math.max(...log.pieces)).toBeLessThanOrEqual(GAME.pace.slice + 0.11);
    expect(loop.fps).toBeGreaterThan(163);
  });

  test('свой ритм: предел кадров — ровная доля частоты экрана', () => {
    vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => tasks.push({ at: now + 0.3, run: () => f(now) }));
    const { loop, log } = game(3, 4);
    loop.hz = 165;
    loop.maxFps = 90;
    loop.start();
    run(3000);
    expect(second(log)).toBeGreaterThan(81);
    expect(second(log)).toBeLessThan(84);
    expect(Math.abs(log.ticks - 120)).toBeLessThanOrEqual(2);
  });

  test('свой ритм не успевает: логика времени не теряет и делится между кадрами', () => {
    vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => tasks.push({ at: now + 0.3, run: () => f(now) }));
    const { loop, log } = game(6, 4);
    loop.hz = 165;
    loop.start();
    run(5000);
    expect(Math.abs(log.ticks - 240)).toBeLessThanOrEqual(3);
    // Весь тик одному кадру — это все 4 мс; кусками в паузах уходит больше половины.
    expect(log.late / log.ticks).toBeLessThan(2);
  });

  test('ритм браузера: отложенное — только до следующего кадра', () => {
    // Развёртка 60 Гц: кадр приходит к ближайшему её шагу.
    const vs = 1000 / 60;
    vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => {
      const at = (Math.floor(now / vs + 1e-6) + 1) * vs;
      tasks.push({ at, run: () => f(at) });
    });
    const { loop, log } = game(6, 6);
    loop.start();
    run(3000);
    expect(second(log)).toBeGreaterThanOrEqual(59);
    expect(log.late / log.ticks).toBeLessThan(0.1);
    expect(tasks.length).toBeLessThanOrEqual(2);
  });

  test('ритм сменили на ходу и остановили — цикл не теряется и не двоится', () => {
    vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => tasks.push({ at: now + 4, run: () => f(now) }));
    const { loop, log } = game(1, 1);
    loop.start();
    run(1300);
    loop.hz = 100;
    run(2600);
    expect(second(log)).toBeGreaterThan(97);
    expect(second(log)).toBeLessThan(103);
    loop.hz = 0;
    run(3800);
    const n = second(log);
    expect(n).toBeGreaterThan(150);
    loop.stop();
    run(4000);
    const drawn = log.frames.length;
    run(4500);
    expect(log.frames.length).toBe(drawn);
    expect(tasks.length).toBe(0);
  });
});
