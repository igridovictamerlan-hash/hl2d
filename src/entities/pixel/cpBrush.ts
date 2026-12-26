/**
 * Кисть снаряжения ВС: карта пикселей → сетка пешки. Цифры 0–8 — тон цвета самой вещи (4 — свой, к 0 темнее, к 8
 * светлее), S/T/t — цвет звания (светлее, свой, темнее), g/j/e/h — стекло щитка поверх того, что под ним, E/x — глаза
 * визора, остальные буквы — материалы (PIXEL.gear.cp.ink). Точка — пусто. Координаты — силуэта 24×36.
 */
import { PIXEL } from '../../config/pixelPawns';
import { mix, type Grid } from './grid';
import type { PixelSpec } from './pixelSpec';

const G = PIXEL.gear.cp;
export const INK = G.ink as Record<string, string>;

/** Карта пикселей: левый верхний угол в координатах силуэта и строки. */
export interface Art { x: number; y: number; rows: readonly string[] }
export const art = (x: number, y: number, ...rows: string[]): Art => ({ x, y, rows });

const toneCache = new Map<string, string[]>();
/** Девять тонов цвета вещи: тени — к холодному тёмному, света — к холодному светлому (не просто темнее и светлее). */
export function ramp(base: string): string[] {
  let v = toneCache.get(base);
  if (!v) {
    v = G.tones.map((k) => (k === 0 ? base : k < 0 ? mix(base, G.dark, -k) : mix(base, G.light, k)));
    toneCache.set(base, v);
  }
  return v;
}

/** Цвет знака карты; null — пусто. under — что уже нарисовано (стекло видно насквозь). */
export function inkOf(ch: string, tones: string[], sp: PixelSpec, trim: string, under: string | null): string | null {
  if (ch === '.') return null;
  if (ch >= '0' && ch <= '8') return tones[+ch];
  const Q = G.glass;
  switch (ch) {
    case 'T': return trim;
    case 'S': return mix(trim, G.light, G.trim.hi);
    case 't': return mix(trim, G.dark, G.trim.lo);
    case 'g': return mix(under ?? Q.over, Q.color, Q.clear);
    case 'j': return mix(under ?? Q.over, Q.color, Q.tint);
    case 'e': return mix(under ?? Q.over, Q.color, Q.edge);
    case 'h': return mix(under ?? Q.over, Q.shine, Q.glare);
    case 'E': return sp.eye;
    case 'x': return mix(INK.v, sp.eye, G.halo);
    default: return INK[ch];
  }
}

/** Карта — на сетку; keep — какие уже нарисованные пиксели не закрывать (буквы на спине под ремнём). */
export function stamp(u: Grid, a: Art, base: string, sp: PixelSpec, trim: string, keep?: (c: string) => boolean): void {
  const tones = ramp(base);
  for (let j = 0; j < a.rows.length; j++) {
    const row = a.rows[j];
    for (let i = 0; i < row.length; i++) {
      const under = u.get(a.x + i, a.y + j);
      if (keep && under && keep(under)) continue;
      const c = inkOf(row[i], tones, sp, trim, under);
      if (c) u.set(a.x + i, a.y + j, c);
    }
  }
}

/** Ошибки карты: строки разной ширины или незнакомый знак. */
export function artErrors(name: string, a: Art): string[] {
  const known = new Set(['.', 'T', 'S', 't', 'g', 'j', 'e', 'h', 'E', 'x', ...'012345678', ...Object.keys(INK)]);
  return a.rows.flatMap((r, j) => (r.length !== a.rows[0].length || [...r].some((ch) => !known.has(ch)) ? [`${name} y${a.y + j}: ${r} (${r.length})`] : []));
}
