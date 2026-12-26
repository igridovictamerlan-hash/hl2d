/** Описание — docs/headquarters.md «Район». */
import type { NavGrid } from '../world/NavGrid';
import type { SectorGrid } from './Sectors';

/** Проход из района наружу: середина (у самой границы изнутри), куда ведёт, сколько якорей в ширину. */
export interface Gate {
  x: number;
  y: number;
  /** Направление наружу, рад. */
  face: number;
  width: number;
  /** С какого участка района на какой чужой. */
  from: number;
  to: number;
}

/** Сколько переходов от участка a до b по соседям (0 — тот же); дальше max или нет пути — −1. */
export function hopsBetween(grid: SectorGrid, a: number, b: number, max: number): number {
  if (a < 0 || b < 0) return -1;
  if (a === b) return 0;
  const seen = new Set([a]);
  let edge = [a];
  for (let k = 1; k <= max && edge.length; k++) {
    const next: number[] = [];
    for (const s of edge) {
      for (const n of grid.near[s]) {
        if (seen.has(n)) continue;
        if (n === b) return k;
        seen.add(n);
        next.push(n);
      }
    }
    edge = next;
  }
  return -1;
}

/** Участки кратчайшего пути от a до b (оба — в списке); дальше max переходов — только концы. */
export function wayBetween(grid: SectorGrid, a: number, b: number, max: number): number[] {
  if (a === b) return [a];
  const from = new Map<number, number>([[a, -1]]);
  let edge = [a];
  for (let k = 1; k <= max && edge.length; k++) {
    const next: number[] = [];
    for (const s of edge) {
      for (const n of grid.near[s]) {
        if (from.has(n)) continue;
        from.set(n, s);
        if (n === b) {
          const out = [b];
          for (let q = s; q >= 0; q = from.get(q)!) out.push(q);
          return out;
        }
        next.push(n);
      }
    }
    edge = next;
  }
  return [a, b];
}

/**
 * Район вокруг мест seeds (важнейшие — первыми): сами участки, улицы между ними (не длиннее link переходов) и ring переходов вокруг; не
 * больше max участков — дальние от первых мест отбрасываются.
 */
export function districtOf(grid: SectorGrid, seeds: readonly number[], ring: number, link: number, max: number): Set<number> {
  const core: number[] = [];
  const add = (s: number): void => {
    if (s >= 0 && !core.includes(s)) core.push(s);
  };
  for (const s of seeds) add(s);
  for (let i = 1; i < seeds.length; i++) if (seeds[i] >= 0 && seeds[0] >= 0) for (const s of wayBetween(grid, seeds[0], seeds[i], link)) add(s);
  const out = new Set(core.slice(0, max));
  let edge = [...out];
  for (let k = 0; k < ring && out.size < max; k++) {
    const next: number[] = [];
    for (const s of edge) {
      for (const n of grid.near[s]) {
        if (out.has(n) || out.size >= max) continue;
        out.add(n);
        next.push(n);
      }
    }
    edge = next;
  }
  return out;
}

/**
 * Проходы на границе района: якоря улиц района, у которых рядом улица чужого участка, собираются в куски (сосед — не дальше двух якорей);
 * кусок уже min якорей — щель, не проход. Широкие — первыми, не ближе spacing px друг к другу. Без случайности.
 */
export function gatesOf(nav: NavGrid, grid: SectorGrid, inside: ReadonlySet<number>, min: number, spacing: number): Gate[] {
  const { w, h } = nav;
  const off: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  /** Якорь границы → куда ведёт: сумма направлений наружу и чужой участок. */
  const edge = new Map<number, { dx: number; dy: number; to: number }>();
  for (const i of nav.walkable) {
    if (!grid.street[i] || !inside.has(grid.of[i])) continue;
    const x = i % w;
    const y = (i / w) | 0;
    let dx = 0;
    let dy = 0;
    let to = -1;
    for (const [ox, oy] of off) {
      const nx = x + ox;
      const ny = y + oy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (!grid.street[j] || grid.of[j] < 0 || inside.has(grid.of[j])) continue;
      dx += ox;
      dy += oy;
      to = grid.of[j];
    }
    if (to >= 0) edge.set(i, { dx, dy, to });
  }
  const gates: Gate[] = [];
  const seen = new Set<number>();
  for (const i0 of edge.keys()) {
    if (seen.has(i0)) continue;
    const part = [i0];
    seen.add(i0);
    for (let q = 0; q < part.length; q++) {
      const x = part[q] % w;
      const y = (part[q] / w) | 0;
      for (let oy = -2; oy <= 2; oy++) {
        for (let ox = -2; ox <= 2; ox++) {
          const nx = x + ox;
          const ny = y + oy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          if (!edge.has(j) || seen.has(j)) continue;
          seen.add(j);
          part.push(j);
        }
      }
    }
    if (part.length < min) continue;
    let sx = 0;
    let sy = 0;
    let dx = 0;
    let dy = 0;
    for (const i of part) {
      const e = edge.get(i)!;
      sx += i % w;
      sy += (i / w) | 0;
      dx += e.dx;
      dy += e.dy;
    }
    const cx = sx / part.length;
    const cy = sy / part.length;
    let best = part[0];
    let bd = Infinity;
    for (const i of part) {
      const d = (i % w - cx) ** 2 + (((i / w) | 0) - cy) ** 2;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    // Граница замкнулась сама на себя (дворик) — наружу смотрит хотя бы её середина.
    if (!dx && !dy) {
      dx = edge.get(best)!.dx;
      dy = edge.get(best)!.dy;
    }
    gates.push({ x: nav.worldX(best), y: nav.worldY(best), face: Math.atan2(dy, dx), width: part.length, from: grid.of[best], to: edge.get(best)!.to });
  }
  gates.sort((a, b) => b.width - a.width || a.y - b.y || a.x - b.x);
  const out: Gate[] = [];
  for (const g of gates) if (out.every((o) => Math.hypot(o.x - g.x, o.y - g.y) >= spacing)) out.push(g);
  return out;
}
