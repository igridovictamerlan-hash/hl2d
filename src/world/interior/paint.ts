import { INTERIOR, type Palette } from '../../config/interiorLook';

/** Кисть макета: палитра ремонта, которым сейчас рисуют (config/finishes.ts). Меняет её dip — перед каждой вещью и комнатой. */
export let P: Palette = INTERIOR.model;
export function dip(p: Palette): void {
  P = p;
}

/** Краска из набора a по случайным битам v (s — с какого бита). */
export const pick = <T,>(a: readonly T[], v: number, s = 0): T => a[((v >>> s) & 0xffff) % a.length];

const memo = new Map<string, string>();
/** Сдвиг яркости цвета #rrggbb: k < 0 — темнее. */
export function shade(c: string, k: number): string {
  if (c[0] !== '#') return c;
  const key = `${c}${k}`;
  const m = memo.get(key);
  if (m) return m;
  const n = parseInt(c.slice(1), 16);
  const f = (x: number) => Math.round(k < 0 ? x * (1 + k) : x + (255 - x) * k);
  const out = `#${((1 << 24) | (f(n >> 16) << 16) | (f((n >> 8) & 255) << 8) | f(n & 255)).toString(16).slice(1)}`;
  memo.set(key, out);
  return out;
}
