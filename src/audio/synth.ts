import { Noise, type Buf } from './dsp';
import { SOUNDS } from './sounds';

const RATE = 48000;

/** Готовый звук: каналы и частота. */
export interface Rendered {
  rate: number;
  ch: Buf[];
}

/**
 * Посчитать звук по рецепту (audio/sounds.ts). Чистая функция, одна на поток синтеза и на главный поток. Отклик места
 * считается под частоту контекста (rate): свёртка другой не примет.
 */
export function renderSound(name: string, variant: number, rate?: number): Rendered {
  const d = SOUNDS[name];
  const r = rate ?? Math.min(RATE, d.sr ?? RATE);
  // Семя — от имени и варианта: звук один и тот же при каждом запуске.
  let h = 7 + variant * 131;
  for (let i = 0; i < name.length; i++) h = (Math.imul(h, 31) + name.charCodeAt(i)) >>> 0;
  return { rate: r, ch: d.render(r, new Noise(h), variant) };
}
