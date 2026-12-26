import { GAME } from '../config/game';

/**
 * Игровой цикл с фиксированным шагом логики (60 Гц) и отрисовкой на частоте монитора.
 * alpha — доля до следующего тика, для плавной интерполяции позиций.
 *
 * Паузы между кадрами не пустуют: кадр ушёл на экран — отдельной задачей считается логика следующего тика (ahead), кусками
 * до срока следующего кадра. В самом кадре остаётся только то, что обязано быть вместе с картинкой (update), поэтому тик
 * не съедает кадр: на 165 Гц кадр — 6 мс, а тик большого города — 5–7 мс, целиком он в кадр не помещался.
 *
 * Ритм обычно задаёт браузер (requestAnimationFrame по развёртке экрана). На ноутбуке с двумя видеокартами он развёртки
 * не видит и держит 126 к/с вместо 165; тогда лаунчер снимает ограничитель и сообщает частоту экрана (hz), а срок
 * каждого кадра держит сам цикл — по ровной сетке.
 *
 * Ошибка в тике или кадре игру не роняет: следующий кадр заказан до работы (в своём ритме — при любом исходе), ошибка
 * уходит в onError (Game показывает её строкой в журнале), и цикл идёт дальше. Кадры падают подряд дольше
 * GAME.loop.giveUp с — цикл останавливается и зовёт onGiveUp (экран «игра остановлена»): крутить сломанный мир и писать
 * его в сохранение незачем.
 */
export class GameLoop {
  private acc = 0;
  private last = 0;
  private raf = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  /** С какого момента (мс кадра) кадры падают подряд; −1 — последний кадр с тиком прошёл целиком. */
  private failingSince = -1;
  /** Ошибка логики, посчитанной наперёд: засчитывается тику, для которого считали. */
  private broken: { e: unknown } | null = null;
  readonly step = 1 / GAME.tickRate;
  /** Замедление времени (колесо оружия): доля реального времени, которая идёт в логику. */
  timeScale = 1;
  /** Предел кадров в секунду (0 — сколько даёт монитор): меньше кадров — меньше нагрев и шум ноутбука. */
  maxFps = 0;
  /** Частота экрана, Гц, когда ритм держит сам цикл (ограничитель браузера снят лаунчером); 0 — ритм задаёт браузер. */
  hz = 0;
  /** Меню или пауза: в своём ритме кадры реже (GAME.pace.calm) и ждут таймером — процессор свободен. */
  calm = false;
  /** Сглаженные кадры в секунду (для панели). */
  fps = 0;
  private meanDt = 0;
  /** Сглаженная цена одного тика в кадре и отрисовки, мс: сколько шагов ускоренного времени влезет в кадр. */
  private tickCost = 0;
  private drawCost = 0;
  /** Срок следующего кадра в своём ритме, мс; 0 — сетка ещё не начата. */
  private due = 0;
  /** Шаг кадров браузера (мс, по замеру) и когда ждать следующий. */
  private period = 1000 / 60;
  private stamp = 0;
  /** С каким запасом ставить таймер (подстраивается под его опоздания) и когда он обещал проснуться. */
  private nap: number = GAME.pace.nap;
  private wake = 0;
  private channel: MessageChannel | null = null;
  /** Кадр у браузера уже запрошен. */
  private asked = false;
  /** После кадра паузы ещё не было. */
  private fresh = false;
  /** Ошибка тика или кадра (цикл продолжается). */
  onError: (e: unknown) => void = (e) => console.error(e);
  /** Кадры падают подряд слишком долго — цикл остановлен. */
  onGiveUp: (e: unknown) => void = () => {};

  /**
   * update(dt, last) — тик логики; last — последний в этом кадре (после него — отрисовка): интерфейсу и звуку хватает
   * одного обновления на кадр. ahead(until) — логика наперёд, пока performance.now() < until; true — есть ещё работа.
   */
  constructor(
    private readonly update: (dt: number, last: boolean) => void,
    private readonly render: (alpha: number) => void,
    private readonly ahead: ((until: number) => boolean) | null = null,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.failingSince = -1;
    this.broken = null;
    this.last = performance.now();
    this.due = 0;
    this.stamp = 0;
    this.wake = 0;
    this.ask();
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.timer);
  }

  private ask(): void {
    this.asked = true;
    this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (now: number) => {
    this.asked = false;
    if (!this.running) return;
    this.fresh = true;
    if (this.hz > 0) {
      // Свой ритм: следующий кадр просит пауза — при любом исходе этого.
      try {
        this.beat(this.slot());
      } finally {
        if (this.running) this.post();
      }
      return;
    }
    // Следующий кадр — сразу, до работы: исключение ниже не должно оставить игру без цикла.
    this.ask();
    if (this.stamp > 0 && now > this.stamp) {
      const dt = now - this.stamp;
      this.period = Math.min(34, dt < this.period ? dt : this.period + (dt - this.period) * 0.02);
    }
    this.stamp = now;
    const limit = this.limit();
    if (limit > 0 && now - this.last < (1000 / limit) * GAME.fps.slack) return;
    this.beat(now);
    if (this.running && this.ahead) this.post();
  };

  /** Время идёт быстрее обычного (игрок спит). */
  get rushing(): boolean {
    return this.timeScale > 1;
  }

  /** Предел кадров в секунду сейчас (0 — без предела): выбор игрока, в ускоренном времени — не больше GAME.rush.fps. */
  private limit(): number {
    const max = this.maxFps;
    return this.rushing && !(max > 0 && max < GAME.rush.fps) ? GAME.rush.fps : max;
  }

  /** Мс между кадрами: предел кадров — каждый второй или третий кадр экрана, ровным шагом. */
  private gap(): number {
    const hz = this.hz > 0 ? this.hz : 1000 / this.period;
    const own = this.limit();
    const max = this.calm && !(own > 0 && own < GAME.pace.calm) ? GAME.pace.calm : own;
    const n = max > 0 ? Math.max(1, Math.ceil((GAME.fps.slack * hz) / max - 1e-6)) : 1;
    return (1000 * n) / hz;
  }

  /**
   * Срок этого кадра по сетке: мир движется ровным шагом, как бы ни дрожал вызов. Опоздал на шаг и больше — пропущенные
   * кадры экрана не догоняем, сетка та же.
   */
  private slot(): number {
    const real = performance.now();
    const gap = this.gap();
    if (this.due <= 0) this.due = real;
    const late = Math.floor((real - this.due) / gap);
    if (late > 0) this.due += late * gap;
    const at = this.due;
    this.due += gap;
    return at;
  }

  /** Тики к моменту now и кадр. */
  private beat(now: number): void {
    const frameDt = Math.max(0, Math.min(0.25, (now - this.last) / 1000));
    this.last = now;
    if (frameDt > 0) {
      this.meanDt = this.meanDt > 0 ? this.meanDt * 0.95 + frameDt * 0.05 : frameDt;
      this.fps = 1 / this.meanDt;
    }
    this.acc += frameDt * this.timeScale;
    const most = this.rushing ? GAME.rush.steps : GAME.maxStepsPerFrame;
    let steps = Math.min(most, Math.floor(this.acc / this.step + GAME.loop.early));
    const ticks = steps;
    let failed = ticks > 0 ? this.broken : null;
    if (ticks > 0) this.broken = null;
    try {
      // Отстали больше, чем на предел шагов, — остаток не догоняем.
      let behind = steps === most;
      // Ускоренное время: шаги — только пока влезают в кадр (первый — всегда).
      const from = performance.now();
      const rush = this.rushing;
      // Обычное время: не успеваем — кадр не длиннее GAME.loop.longest, но мир идёт хотя бы вполовину.
      const room = (rush ? this.gap() - GAME.rush.margin : GAME.loop.longest) - this.drawCost;
      const must = rush ? 1 : Math.ceil(ticks / 2);
      let at = from;
      while (steps > 0) {
        // Шаг снят до тика: упавший тик не повторяется.
        this.acc -= this.step;
        steps--;
        if (steps > 0 && ticks - steps >= must && at - from + this.tickCost * 2 > room) {
          steps = 0;
          behind = true;
        }
        this.update(this.step, steps === 0);
        const t = performance.now();
        this.tickCost += (t - at - this.tickCost) * 0.1;
        at = t;
      }
      if (behind) this.acc = 0;
    } catch (e) {
      this.acc = 0;
      failed ??= { e };
    }
    // Кадр рисуется и после упавшего тика: картинка и меню живы.
    try {
      const from = performance.now();
      this.render(Math.max(0, Math.min(1, this.acc / this.step)));
      this.drawCost += (performance.now() - from - this.drawCost) * 0.1;
    } catch (e) {
      failed ??= { e };
    }
    if (!failed) {
      // Кадр без тика (монитор быстрее логики) ничего не доказывает: сломанный тик упадёт в следующем.
      if (ticks > 0) this.failingSince = -1;
      return;
    }
    if (this.failingSince < 0) this.failingSince = now;
    this.onError(failed.e);
    if (now - this.failingSince >= GAME.loop.giveUp * 1000) {
      this.stop();
      this.onGiveUp(failed.e);
    }
  }

  /** Продолжить паузу отдельной задачей: кадр успевает уйти на экран, а ввод — дойти до игры. */
  private post(): void {
    if (!this.channel) {
      this.channel = new MessageChannel();
      this.channel.port1.onmessage = this.pause;
    }
    this.channel.port2.postMessage(0);
  }

  /** Пауза до следующего кадра: логика наперёд, потом (в своём ритме) — дождаться срока и попросить кадр. */
  private readonly pause = (): void => {
    if (!this.running) return;
    const P = GAME.pace;
    const own = this.hz > 0;
    const end = own ? this.due - P.lead : this.stamp + this.period - P.guard;
    let now = performance.now();
    // Таймер проснулся позже обещанного — дальше ставить его с запасом; просыпается вовремя — запас понемногу обратно.
    if (this.wake > 0) {
      const over = now - this.wake + 0.4;
      this.nap = over > this.nap ? Math.min(P.napMax, over) : this.nap + (P.nap - this.nap) * 0.02;
      this.wake = 0;
    }
    // Свой ритм и уже опаздываем — кусок логики всё равно: иначе весь тик достанется одному кадру.
    const must = own && this.fresh;
    this.fresh = false;
    if (this.ahead && (must || end - now > P.least)) {
      let more = false;
      try {
        more = this.ahead(must ? now + P.slice : Math.min(now + P.slice, end));
      } catch (e) {
        this.broken ??= { e };
      }
      now = performance.now();
      if (more && end - now > P.least) return this.post();
    }
    if (this.asked) return;
    const left = end - now;
    if (left <= 0) this.ask();
    else if (this.calm) this.timer = setTimeout(this.pause, Math.ceil(left));
    else if (left > this.nap + 1) {
      const ms = Math.floor(left - this.nap);
      this.wake = now + ms;
      this.timer = setTimeout(this.pause, ms);
    } else this.post();
  };
}
