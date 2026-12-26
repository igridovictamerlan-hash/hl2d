import { actionGrid, bodyGrid, type ComposeAsk, type ComposeReply } from './pixelPawn';
import { frameOf, imageOf, bbox } from './pixelSprites';
import type { PixelSpec } from './pixelSpec';

/** Поток сборки пешек: сетка кадра и картинка из неё — здесь, кадр игры их не ждёт (composer.ts). Без холста и DOM. */
const port = self as unknown as { onmessage: (e: MessageEvent<ComposeAsk[]>) => void; postMessage(m: ComposeReply[], transfer: Transferable[]): void };
/** Внешности приходят один раз, дальше — по ключу. */
const specs = new Map<string, PixelSpec>();

port.onmessage = async ({ data }) => {
  // Вошла толпа — картинки уходят пачками, а не все в конце.
  for (let i = 0; i < data.length; i += 8) {
    const out = await Promise.all(data.slice(i, i + 8).map(make));
    port.postMessage(out, out.flatMap((r) => (r.bmp ? [r.bmp] : [])));
  }
};

async function make(q: ComposeAsk): Promise<ComposeReply> {
  try {
    if (q.sp) specs.set(q.look, q.sp);
    const sp = specs.get(q.look)!;
    const g = q.plan ? actionGrid(sp, q.f, q.plan, q.cut) : bodyGrid(sp, q.f, q.arms);
    const b = bbox(g);
    if (b) return { id: q.id, bmp: await createImageBitmap(imageOf(g, b)), ...frameOf(g, b) };
    return { id: q.id, bmp: null, x0: 0, y0: 0, w: 0, h: 0 };
  } catch (e) {
    return { id: q.id, bmp: null, x0: 0, y0: 0, w: 0, h: 0, error: (e as Error).message };
  }
}
