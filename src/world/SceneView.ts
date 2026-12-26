import type { View } from '../core/Camera';
import type { Vec2 } from '../core/math';
import type { Character } from '../entities/Character';
import type { PawnLook } from '../entities/PawnRenderer';
import type { CombatSystem } from '../systems/CombatSystem';
import type { CrimeScene } from '../systems/CrimeScenes';
import type { ChalkMark, SceneClue, SceneWork, Torch } from '../systems/SceneWork';
import { SCENE_LOOK } from '../config/sceneWork';
import { corpseFall, drawChalk } from '../entities/dolls';
import type { GameMap } from './GameMap';
import { FLASHLIGHT } from '../config/flashlight';
import { drawBeam } from './torchBeam';

/** Ореол стекла фонарика — один спрайт на всех. */
let halo: HTMLCanvasElement | null = null;
function lensHalo(): HTMLCanvasElement {
  if (halo) return halo;
  halo = document.createElement('canvas');
  halo.width = halo.height = 32;
  const g = halo.getContext('2d')!;
  const f = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  f.addColorStop(0, 'rgba(255,246,220,0.85)');
  f.addColorStop(0.3, 'rgba(255,240,205,0.3)');
  f.addColorStop(1, 'rgba(255,240,205,0)');
  g.fillStyle = f;
  g.fillRect(0, 0, 32, 32);
  return halo;
}

/**
 * Следы работы на месте преступления (systems/SceneWork.ts): меловые контуры тел, улики и жёлтые таблички с номерами на
 * земле; после света суток — вспышка камеры и луч фонарика.
 */

/** Чей контур, уже не важно: тело могли увезти. */
const ANYONE: PawnLook = { faction: 'citizen', profession: null, rank: 0, seed: 0, color: '#000' };
const CHALK = `rgb(${SCENE_LOOK.outline.color})`;

export class SceneView {
  /** Меловые контуры — под телами, по позе лежащего (entities/dolls.ts). */
  drawChalk(ctx: CanvasRenderingContext2D, v: View, list: readonly ChalkMark[], now: number, map: GameMap | null): void {
    const O = SCENE_LOOK.outline;
    const s = v.scale;
    for (const m of list) {
      const x = (m.x - v.left) * s;
      const y = (m.y - v.top) * s;
      const a = Math.min(1, (m.until - now) / 20) * O.alpha;
      if (a <= 0 || x < -40 * s || y < -40 * s || x > v.width + 40 * s || y > v.height + 40 * s) continue;
      drawChalk(ctx, corpseFall(m), ANYONE, x, y, s, m.x, m.y, now, map, CHALK, a);
    }
  }

  /** Улики и таблички на местах преступления. */
  drawClues(ctx: CanvasRenderingContext2D, v: View, work: SceneWork, scenes: readonly CrimeScene[]): void {
    const s = v.scale;
    for (const sc of scenes) {
      if (sc.closed) continue;
      for (const q of work.cluesOf(sc)) {
        const x = (q.x - v.left) * s;
        const y = (q.y - v.top) * s;
        if (x < -20 * s || y < -20 * s || x > v.width + 20 * s || y > v.height + 20 * s) continue;
        this.clue(ctx, q, x, y, s);
        if (q.n > 0 && q.state !== 'taken' && (q.kind === 'print' || q.kind === 'blood')) this.ruler(ctx, x - 9 * s, y + 5 * s, s);
        if (q.n > 0) this.marker(ctx, q.n, x + 5 * s, y - 1 * s, s);
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Рулетка: конец у тела, лента по земле до руки того, кто меряет (pos — где он на этом кадре). */
  drawMeasures(ctx: CanvasRenderingContext2D, v: View, work: SceneWork, pos: (c: Character) => Vec2): void {
    if (!work.tapes.size) return;
    const M = SCENE_LOOK.measure;
    const s = v.scale;
    for (const [c, q] of work.tapes) {
      const p = pos(c);
      const x0 = (q.x - v.left) * s;
      const y0 = (q.y - v.top) * s;
      const x1 = (p.x - v.left) * s;
      const y1 = (p.y + 5 - v.top) * s;
      ctx.lineWidth = 2.4 * s;
      ctx.strokeStyle = M.dark;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      ctx.lineWidth = 1.2 * s;
      ctx.strokeStyle = M.line;
      ctx.stroke();
      // Деления.
      const n = Math.floor(Math.hypot(p.x - q.x, p.y - q.y) / 8);
      ctx.fillStyle = M.dark;
      for (let k = 1; k < n; k++) ctx.fillRect(x0 + ((x1 - x0) * k) / n - 0.4 * s, y0 + ((y1 - y0) * k) / n - 0.6 * s, 0.8 * s, 1.2 * s);
    }
  }

  /** Масштабная линейка уголком у следа: белая, с делениями. */
  private ruler(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
    const R = SCENE_LOOK.ruler;
    ctx.fillStyle = R.ink;
    ctx.fillRect(x - 0.6 * s, y - 7.6 * s, 3.2 * s, 9.2 * s);
    ctx.fillRect(x - 0.6 * s, y - 0.6 * s, 10.2 * s, 3.2 * s);
    ctx.fillStyle = R.body;
    ctx.fillRect(x, y - 7 * s, 2 * s, 9 * s);
    ctx.fillRect(x, y, 9 * s, 2 * s);
    ctx.fillStyle = R.ink;
    for (let k = 1; k < 5; k++) {
      ctx.fillRect(x + k * 1.9 * s, y, 0.6 * s, (k % 2 ? 0.9 : 1.4) * s);
      ctx.fillRect(x, y - k * 1.5 * s, (k % 2 ? 0.9 : 1.4) * s, 0.6 * s);
    }
  }

  private clue(ctx: CanvasRenderingContext2D, q: SceneClue, x: number, y: number, s: number): void {
    const C = SCENE_LOOK.clue;
    const taken = q.state === 'taken';
    if (taken && (q.kind === 'casing' || q.kind === 'thing')) return;
    const c = Math.cos(q.ang);
    const n = Math.sin(q.ang);
    ctx.setTransform(c, n, -n, c, x, y);
    ctx.beginPath();
    if (q.kind === 'casing') {
      ctx.fillStyle = C.casing;
      ctx.rect(-1.5 * s, -0.7 * s, 3 * s, 1.4 * s);
    } else if (q.kind === 'blood') {
      ctx.fillStyle = C.blood;
      ctx.ellipse(0, 0, 2.6 * s, 1.6 * s, 0, 0, Math.PI * 2);
      ctx.moveTo(5 * s, 0.6 * s);
      ctx.arc(4.2 * s, 0.6 * s, 0.8 * s, 0, Math.PI * 2);
      ctx.moveTo(-3.4 * s, -1.4 * s);
      ctx.arc(-4 * s, -1.4 * s, 0.6 * s, 0, Math.PI * 2);
    } else if (q.kind === 'print') {
      // Две подошвы: носок и каблук; залиты гипсом — белые.
      if (taken && q.cast) return void ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = q.cast ? SCENE_LOOK.cast.mark : C.print;
      for (let k = 0; k < 2; k++) {
        const ox = (k ? 4.4 : -4.4) * s;
        const oy = (k ? 2 : -2) * s;
        ctx.moveTo(ox + 2.4 * s, oy);
        ctx.ellipse(ox, oy, 2.4 * s, 1.3 * s, 0, 0, Math.PI * 2);
        ctx.moveTo(ox - 2.4 * s, oy);
        ctx.arc(ox - 3.4 * s, oy, 1 * s, 0, Math.PI * 2);
      }
    } else {
      ctx.fillStyle = C.thing;
      ctx.rect(-1.6 * s, -1.1 * s, 3.2 * s, 2.2 * s);
    }
    ctx.fill();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Жёлтая табличка «домиком» с номером. */
  private marker(ctx: CanvasRenderingContext2D, n: number, x: number, y: number, s: number): void {
    const M = SCENE_LOOK.marker;
    const w = M.w * s;
    const h = M.h * s;
    ctx.fillStyle = M.shadow;
    ctx.beginPath();
    ctx.ellipse(x + 1.2 * s, y + 0.4 * s, w * 0.62, 1.7 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    // Боковая (дальняя) сторона, затем лицевая — чуть сужается кверху.
    ctx.fillStyle = M.side;
    ctx.beginPath();
    ctx.moveTo(x + w * 0.4, y - h);
    ctx.lineTo(x + w * 0.78, y - h * 0.24);
    ctx.lineTo(x + w * 0.5, y);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = M.face;
    ctx.beginPath();
    ctx.moveTo(x - w * 0.5, y);
    ctx.lineTo(x - w * 0.4, y - h);
    ctx.lineTo(x + w * 0.4, y - h);
    ctx.lineTo(x + w * 0.5, y);
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = Math.max(1, 0.5 * s);
    ctx.strokeStyle = M.ink;
    ctx.stroke();
    ctx.fillStyle = M.ink;
    ctx.font = `bold ${Math.max(5, 5.6 * s).toFixed(1)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(n), x, y - h * 0.46);
  }

  /** После света суток: вспышка камеры и луч фонарика (dark — насколько темно, 0..1). */
  drawLights(ctx: CanvasRenderingContext2D, v: View, combat: CombatSystem, torches: readonly Torch[], dark: number): void {
    const F = SCENE_LOOK.flash;
    const s = v.scale;
    ctx.globalCompositeOperation = 'lighter';
    for (let i = combat.fx.length - 1; i >= 0; i--) {
      const e = combat.fx[i];
      const age = combat.now - e.t;
      if (age > F.time) break;
      if (e.kind !== 'photo') continue;
      const x = (e.x - v.left) * s;
      const y = (e.y - 8 - v.top) * s;
      const r = F.r * s * (1.6 - age / F.time);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${F.color},${(1 - age / F.time).toFixed(3)})`);
      g.addColorStop(1, `rgba(${F.color},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    const T = FLASHLIGHT.look;
    if (dark > 0.1) {
      // Лучи внахлёст светлеют, но не выбеливают (screen), в отличие от вспышки камеры (lighter).
      ctx.globalCompositeOperation = 'screen';
      for (const t of torches) {
        if (!t.beam) continue;
        drawBeam(ctx, v, 1, t, t.beam.air * dark * 2 * (t.power ?? 1));
        // Огонёк у стекла: точка и мягкий ореол.
        if (!t.dot) continue;
        const x = (t.x - v.left) * s;
        const y = (t.y - v.top) * s;
        const r = T.halo * s;
        if (x < -r || y < -r || x > v.width + r || y > v.height + r) continue;
        ctx.globalAlpha = Math.min(1, dark * 1.6) * (t.power ?? 1);
        ctx.drawImage(lensHalo(), x - r, y - r, r * 2, r * 2);
        const d = Math.max(1, Math.round(T.dot * s));
        ctx.fillStyle = T.lens;
        ctx.fillRect(Math.round(x - d / 2), Math.round(y - d / 2), d, d);
        ctx.globalAlpha = 1;
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }
}
