import { renderSound } from './synth';
import type { SynthAsk, SynthReply } from './SoundBank';

/** Поток синтеза: звуки считаются здесь, кадры игры не ждут (отдельные рецепты — до 100 мс). Без DOM и WebAudio. */
const port = self as unknown as { onmessage: (e: MessageEvent<SynthAsk>) => void; postMessage(m: SynthReply, transfer: Transferable[]): void };

port.onmessage = ({ data: { id, name, variant, rate } }) => {
  try {
    const { ch, rate: r } = renderSound(name, variant, rate);
    // Без копирования; каналы могут делить один буфер — в списке он должен быть один раз.
    port.postMessage({ id, rate: r, ch }, [...new Set(ch.map((c) => c.buffer as ArrayBuffer))]);
  } catch (e) {
    port.postMessage({ id, rate: 0, ch: null, error: `${name}: ${(e as Error).message}` }, []);
  }
};
