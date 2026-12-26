/** Подпись «E — …» у предмета и предупреждение о беге над игроком. Описание — docs/ui.md. */
import type { Character } from '../entities/Character';
import type { UseHint } from '../core/useHint';
import { RUN_WARN, USE_HINT as U } from '../config/hints';
import type { View } from '../core/Camera';
import { StampCache } from '../core/stamps';
import { plateClear } from '../entities/NamePlates';

/** Подпись с клавишами одной строкой: «E▸ограбить│F▸заковать» — разбирает paintTag. */
const KEY = '▸';
const NEXT = '│';
function keyed(h: UseHint): string {
  if (h.no) return h.text;
  let s = `${h.key ?? 'E'}${KEY}${h.text}`;
  for (const a of h.also ?? []) s += `${NEXT}${a.key}${KEY}${a.text}`;
  return s;
}

export class UseTag {
  private hint: UseHint | null = null;
  private left = 0;
  private warnLeft = 0;

  /** Раз в USE_HINT.every с спросить, что сделает E (find) и рядом ли стража, пока игрок бежит (warn). */
  update(dt: number, find: () => UseHint | null, warn: () => boolean): void {
    this.warnLeft -= dt;
    if ((this.left -= dt) > 0) return;
    this.left = U.every;
    this.hint = find();
    if (warn()) this.warnLeft = RUN_WARN.hold;
  }

  get text(): string {
    return this.hint?.text ?? '';
  }

  get warning(): boolean {
    return this.warnLeft > 0;
  }

  draw(ctx: CanvasRenderingContext2D, v: View, dpr: number, p: Character): void {
    const h = this.hint;
    // Собеседника подписываем с дальней от игрока стороны, чтобы не закрыть лицо ни ему, ни себе; то, что сверху, —
    // выше таблички с именем (рисуется после них).
    if (h && !(h.talk && p.moveSpeed > U.talkSpeed)) this.tag(ctx, v, dpr, h.x, h.y + (h.talk && h.y >= p.y ? U.lift : -U.lift), keyed(h), h.no ? 'off' : 'key', !(h.talk && h.y >= p.y));
    if (this.warning) this.tag(ctx, v, dpr, p.x, p.y - U.lift * 1.9, RUN_WARN.text, 'warn', true);
  }

  private tag(ctx: CanvasRenderingContext2D, v: View, dpr: number, wx: number, wy: number, text: string, kind: 'key' | 'off' | 'warn', above: boolean): void {
    const px = (n: number) => n * dpr;
    const cv = this.stampOf(ctx, text, kind, dpr);
    // Картинка — с полем под обводку в 1 px.
    const w = cv.width - px(2);
    const h = cv.height - px(2);
    const e = px(U.edge);
    const x = Math.max(e, Math.min(v.width - w - e, (wx - v.left) * v.scale - w / 2));
    let y = (wy - v.top) * v.scale - h / 2;
    if (above) y -= plateClear(x, y, x + w, y + h, px(U.gap));
    y = Math.max(e, Math.min(v.height - h - e, y));
    ctx.drawImage(cv, Math.round(x - px(1)), Math.round(y - px(1)));
  }

  private readonly stamps = new StampCache(60);

  private stampOf(probe: CanvasRenderingContext2D, text: string, kind: 'key' | 'off' | 'warn', dpr: number): HTMLCanvasElement {
    const key = `${kind}|${dpr}|${text}`;
    const ready = this.stamps.peek(key);
    if (ready) return ready;
    const px = (n: number) => n * dpr;
    const font = U.font.replace(/(\d+)px/, (_, n) => `${Number(n) * dpr}px`);
    probe.font = font;
    // Каждая клавиша — своим квадратиком перед своей подписью.
    const lead = px(U.key + U.gap);
    const parts: Part[] = [];
    let at = 0;
    for (const p of kind === 'key' ? text.split(NEXT) : [text]) {
      const [k, t] = kind === 'key' ? p.split(KEY) : ['', p];
      parts.push({ key: k, text: t, x: at });
      at += probe.measureText(t).width + (k ? lead : 0) + px(U.pad + U.gap);
    }
    const w = Math.ceil(at + px(U.pad - U.gap));
    const h = Math.ceil(px(U.height));
    return this.stamps.get(key, w + px(2), h + px(2), (g) => paintTag(g, parts, kind, dpr, font, lead, w, h));
  }
}

interface Part {
  key: string;
  text: string;
  x: number;
}

function paintTag(ctx: CanvasRenderingContext2D, parts: readonly Part[], kind: 'key' | 'off' | 'warn', dpr: number, font: string, lead: number, w: number, h: number): void {
  const px = (n: number) => n * dpr;
  const x = px(1);
  const y = px(1);
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, px(U.radius));
  ctx.fillStyle = kind === 'warn' ? RUN_WARN.back : U.back;
  ctx.fill();
  ctx.lineWidth = px(1);
  ctx.strokeStyle = kind === 'warn' ? RUN_WARN.rim : kind === 'off' ? U.offRim : U.rim;
  ctx.stroke();
  for (const p of parts) {
    const at = x + p.x;
    if (p.key) {
      const k = px(U.key);
      ctx.beginPath();
      ctx.roundRect(at + px(U.pad) * 0.6, y + (h - k) / 2, k, k, px(U.radius - 2));
      ctx.fillStyle = U.keyBack;
      ctx.fill();
      ctx.fillStyle = U.keyText;
      ctx.textAlign = 'center';
      ctx.fillText(p.key, at + px(U.pad) * 0.6 + k / 2, y + h / 2 + px(0.5));
      ctx.textAlign = 'left';
    }
    ctx.fillStyle = kind === 'warn' ? RUN_WARN.color : kind === 'off' ? U.offText : U.text;
    ctx.fillText(p.text, at + px(U.pad) + (p.key ? lead : 0), y + h / 2 + px(0.5));
  }
}
