import type { View } from '../core/Camera';
import type { Lamp } from '../systems/StreetLife';
import type { Poi } from './GameMap';
import { RENDER } from '../config/render';
import { hash2 } from '../core/rng';
import { blit, fountainShape, lampSprites, treeSprites } from './streetSprites';

/** Сдвиг кроны дерева на ветру (px мира) в момент now: медленное качание и лёгкая дрожь, у каждого дерева — своя фаза. */
export function treeSway(now: number, phase: number): number {
  const F = RENDER.effects.furniture;
  return F.sway * (Math.sin(now * F.swaySpeed + phase) * 0.8 + Math.sin(now * F.swaySpeed * 2.7 + phase * 1.7) * 0.2);
}

/**
 * Вещи улицы, которые стоят над землёй (вид ¾) или движутся: фонари-столбы и деревья — после крыш и фасадов (столб
 * у стены заходит на фасад), вода фонтана (рябь, блики, струя с каплями) — на земле, каждый кадр. Пиксель-арт —
 * world/streetSprites.ts.
 */
export class StreetProps {
  /** Фонари: столб с фонарём; lit — насколько горят (время суток), стёкла светятся поверх дневных. */
  drawLamps(ctx: CanvasRenderingContext2D, v: View, lamps: readonly Lamp[], lit: number): void {
    const S = lampSprites();
    const s = v.scale;
    const pad = 12 * s;
    const up = S.h * s;
    for (let k = 0; k < lamps.length; k++) {
      const l = lamps[k];
      const x = (l.x - v.left) * s;
      const y = (l.y - v.top) * s;
      if (x < -pad || x > v.width + pad || y < -pad || y - up > v.height + pad) continue;
      const left = x - (S.cx + 0.5) * s;
      const top = y - (S.h - 0.5) * s;
      blit(ctx, S.post, left, top, s);
      if (lit > 0.02) {
        ctx.globalAlpha = Math.min(1, lit);
        blit(ctx, S.lit, left, top, s);
        ctx.globalAlpha = 1;
      }
    }
  }

  /** Тени деревьев на земле (до людей). */
  drawTreeShadows(ctx: CanvasRenderingContext2D, v: View, trees: readonly Poi[], ts: number): void {
    const s = v.scale;
    ctx.fillStyle = RENDER.effects.furniture.treeShade;
    for (let k = 0; k < trees.length; k++) {
      const p = trees[k];
      if (p.type !== 'tree') continue;
      const x = ((p.x + 0.5) * ts + 3 - v.left) * s;
      const y = ((p.y + 0.75) * ts + 1 - v.top) * s;
      if (x < -30 * s || y < -30 * s || x > v.width + 30 * s || y > v.height + 30 * s) continue;
      ctx.beginPath();
      ctx.ellipse(x, y, 13 * s, 6 * s, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** Деревья: ствол из земли, крона над ним качается на ветру. */
  drawTrees(ctx: CanvasRenderingContext2D, v: View, trees: readonly Poi[], ts: number, now: number): void {
    const s = v.scale;
    const F = RENDER.effects.furniture;
    for (let k = 0; k < trees.length; k++) {
      const p = trees[k];
      if (p.type !== 'tree') continue;
      const bx = (p.x + 0.5) * ts;
      const by = (p.y + 0.75) * ts;
      const x = (bx - v.left) * s;
      const y = (by - v.top) * s;
      if (x < -30 * s || x > v.width + 30 * s || y < -20 * s || y - 50 * s > v.height) continue;
      const h = hash2(p.x, p.y, 0x7ee);
      const T = treeSprites(h & 3);
      blit(ctx, T.trunk, x - 2 * s, y - F.trunkH * s, s);
      const sway = treeSway(now, ((h >>> 4) & 255) / 40);
      blit(ctx, T.crown, x + (sway - T.cx - 0.5) * s, y - (F.trunkH + 8 + T.cy) * s, s);
    }
  }

  /** Вода фонтанов: рябь кругами от середины, блики, струя из сопла и капли в малую чашу. */
  drawFountains(ctx: CanvasRenderingContext2D, v: View, fountains: readonly Poi[], ts: number, now: number): void {
    const s = v.scale;
    const L = RENDER.facade.landmark;
    for (const p of fountains) {
      const w = (p.w ?? 1) * ts;
      const h = (p.h ?? 1) * ts;
      const X0 = (p.x * ts - v.left) * s;
      const Y0 = (p.y * ts - v.top) * s;
      if (X0 > v.width || Y0 > v.height + 30 * s || X0 + w * s < 0 || Y0 + h * s < 0) continue;
      const { cx, cy, r, rim, bowl } = fountainShape(w, h);
      const X = X0 + (cx + 0.5) * s;
      const Y = Y0 + (cy + 0.5) * s;
      const pool = r - rim - 1;
      ctx.strokeStyle = L.ripple;
      ctx.lineWidth = Math.max(1, 0.9 * s);
      // Рябь: от малой чаши к бортику, тает к краю.
      for (let k = 0; k < 3; k++) {
        const f = (now * 0.22 + k / 3) % 1;
        const rr = bowl + 3 + f * (pool - bowl - 4);
        ctx.globalAlpha = (1 - f) * 0.7;
        ctx.beginPath();
        ctx.ellipse(X, Y + 2 * s, rr * s, rr * s, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      // Рябь в малой чаше — от падающих капель.
      const fb = (now * 0.8) % 1;
      ctx.globalAlpha = (1 - fb) * 0.6;
      ctx.beginPath();
      ctx.ellipse(X, Y + s, (2 + fb * (bowl - 4)) * s, (2 + fb * (bowl - 4)) * s, 0, 0, Math.PI * 2);
      ctx.stroke();
      // Блики: вспыхивают и гаснут по местам (смена раз в треть секунды).
      ctx.fillStyle = L.sparkle;
      const tick = Math.floor(now * 3);
      const ph = now * 3 - tick;
      for (let k = 0; k < 7; k++) {
        const hh = hash2(k, tick, 0x5a1);
        const a = ((hh & 1023) / 1024) * Math.PI * 2;
        const d = bowl + 3 + (((hh >>> 10) & 1023) / 1024) * (pool - bowl - 6);
        ctx.globalAlpha = Math.sin(ph * Math.PI) * 0.85;
        ctx.fillRect(Math.round(X + Math.cos(a) * d * s), Math.round(Y + (Math.sin(a) * d + 2) * s), Math.round((1 + ((hh >>> 20) & 1)) * s), Math.max(1, Math.round(s)));
      }
      // Струя: столбик из сопла и капли по параболам вниз, в малую чашу.
      const jh = 15 + Math.sin(now * 2.3) * 1.5;
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = L.jet;
      ctx.fillRect(Math.round(X - 0.6 * s), Math.round(Y - jh * s), Math.max(1, Math.round(1.2 * s)), Math.round(jh * s));
      ctx.fillRect(Math.round(X - 1.5 * s), Math.round(Y - (jh + 1) * s), Math.round(3 * s), Math.round(1.5 * s));
      ctx.fillStyle = L.drop;
      for (let k = 0; k < 10; k++) {
        const f = (now * 0.9 + k / 10) % 1;
        const a = (k / 10) * Math.PI * 2 + 0.3;
        const d = f * (bowl - 1);
        const z = jh * (1 - f * f);
        ctx.globalAlpha = 0.9 - f * 0.4;
        ctx.fillRect(Math.round(X + Math.cos(a) * d * s), Math.round(Y + (Math.sin(a) * d - z) * s), Math.max(1, Math.round(s)), Math.max(1, Math.round(s)));
      }
      ctx.globalAlpha = 1;
    }
  }
}
