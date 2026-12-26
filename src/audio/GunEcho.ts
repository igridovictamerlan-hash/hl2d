import { AUDIO } from '../config/audio';

/** Откуда вернётся отзвук: расстояние до преграды, px (0 — не вернётся), по сторонам света; склоны долины — отдельно. */
export interface EchoPlace {
  /** Дальние фасады (в коллекторе — конец трубы): восток, запад, север, юг. */
  walls: readonly [number, number, number, number];
  /** Склоны долины: север и юг. */
  hills: readonly [number, number];
}

interface Tap {
  delay: DelayNode;
  low: BiquadFilterNode;
  out: GainNode;
  /** На какое расстояние настроен, px (0 — молчит). */
  d: number;
  hill: boolean;
}

/**
 * Отзвук выстрелов и взрывов: хлопок уходит к дальним фасадам и склонам долины и возвращается через 2d / soundSpeed —
 * тем позже, тише и глуше, чем дальше преграда; от склонов — ещё и повторно. Отражение размазано (ir_smear): фасад с
 * окнами и склон отвечают россыпью, а не копией. Узлы общие на все выстрелы — очередь не множит голоса.
 */
export class GunEcho {
  /** Сюда шлют выстрелы. */
  readonly input: GainNode;
  private readonly smear: ConvolverNode;
  private readonly level: GainNode;
  private readonly taps: Tap[] = [];

  constructor(private readonly ctx: BaseAudioContext, out: AudioNode) {
    const E = AUDIO.echo;
    this.input = ctx.createGain();
    this.smear = ctx.createConvolver();
    this.level = ctx.createGain();
    this.level.gain.value = E.gain;
    const L = E.limit;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = L.threshold;
    comp.knee.value = L.knee;
    comp.ratio.value = L.ratio;
    comp.attack.value = L.attack;
    comp.release.value = L.release;
    this.smear.connect(this.level).connect(comp).connect(out);
    for (const pan of E.walls.pan) this.taps.push(this.tap(pan, E.walls.again, false));
    for (const pan of E.hills.pan) this.taps.push(this.tap(pan, E.hills.again, true));
  }

  /** Россыпь отражения (ir_smear) готова. */
  set impulse(b: AudioBuffer) {
    this.smear.buffer = b;
  }

  private tap(pan: number, again: number, hill: boolean): Tap {
    const { ctx } = this;
    const delay = ctx.createDelay(AUDIO.echo.max + 0.1);
    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.Q.value = 0.5;
    const back = ctx.createGain();
    back.gain.value = again;
    const out = ctx.createGain();
    out.gain.value = 0;
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    this.input.connect(delay).connect(low).connect(out).connect(p).connect(this.smear);
    low.connect(back).connect(delay);
    return { delay, low, out, d: 0, hill };
  }

  /**
   * Подстроиться под место; share — сколько отзвука доходит (в доме почти не слышно). Задержку плавно не двигаем —
   * отзвук поплыл бы тоном: на миг глушим, переставляем и возвращаем, и только когда расстояние заметно изменилось.
   */
  tune(place: EchoPlace, share: number): void {
    const E = AUDIO.echo;
    const now = this.ctx.currentTime;
    const all = [...place.walls, ...place.hills];
    for (let k = 0; k < this.taps.length; k++) {
      const t = this.taps[k];
      const d = all[k];
      const S = t.hill ? E.hills : E.walls;
      const gain = d > 0 ? share * S.gain * (S.ref / (S.ref + d)) : 0;
      if (d > 0 && Math.abs(d - t.d) > t.d * E.retune) {
        t.d = d;
        t.out.gain.cancelScheduledValues(now);
        t.out.gain.setTargetAtTime(0, now, 0.02);
        t.delay.delayTime.setValueAtTime(Math.min(E.max, (2 * d) / AUDIO.soundSpeed), now + 0.1);
        t.low.frequency.setValueAtTime(S.cut * Math.pow(0.5, d / S.fade), now + 0.1);
        t.out.gain.setTargetAtTime(gain, now + 0.1, 0.02);
      } else t.out.gain.setTargetAtTime(gain, now + 0.1, 0.15);
    }
  }
}
