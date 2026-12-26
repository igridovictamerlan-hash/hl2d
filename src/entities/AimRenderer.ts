import type { Character } from './Character';
import type { View } from '../core/Camera';
import type { GameMap } from '../world/GameMap';
import type { CombatSystem } from '../systems/CombatSystem';
import { arcOnScreen, clipToScreen, convexRun, seg } from './screenClip';
import { castRay } from '../world/visibility';
import { FACTIONS } from '../config/factions';
import { RENDER } from '../config/render';
import { WEAPONS, type WeaponDef } from '../config/items';
import { lerp } from '../core/math';
import { MELEE_LOOK, type MeleeStyle } from '../config/melee';
import { GUARD_ARC } from './meleePose';
import { MARTIAL_LOOK } from '../config/martial';
import { BODY } from '../config/body';
import { FIELDCRAFT } from '../config/fieldcraft';
import { GRENADE } from '../config/combat';
import { RESPONSE } from '../config/response';

const DEG = Math.PI / 180;
/** Точка прицела неизвестна (ведёт цель NPC) — линия огня как по далёкой, px. */
const AIM_FAR = 260;
const dist: number[] = [];
/** Цвета следов ударов и дуг — строки один раз, не на кадр. */
const TRAIL_RGB: Record<MeleeStyle, string> = {
  fists: `rgb(${MELEE_LOOK.trail.color.fists})`,
  baton: `rgb(${MELEE_LOOK.trail.color.baton})`,
  blade: `rgb(${MELEE_LOOK.trail.color.blade})`,
  butt: `rgb(${MELEE_LOOK.trail.color.butt})`,
};
const REACH_RGB = `rgb(${MELEE_LOOK.reach})`;
const GUARD_RGB = `rgb(${MELEE_LOOK.guard})`;

/**
 * Конус прицела как в Foxhole: из персонажа выходит треугольник разброса (полуугол — текущий
 * разброс оружия: сужается при прицеливании, расширяется от движения и отдачи), на предельной
 * дальности — дуга. Заливка обрезается стенами лучами DDA: видно, куда реально долетят пули.
 * Штрихами — дальность полного урона. Во время перезарядки дуга серая и заполняется по мере готовности.
 * У игрока конус виден всегда (от бедра — бледный), у NPC — только когда он ведёт цель.
 */
export class AimRenderer {
  /** Конусы NPC (до тумана войны: вне обзора игрока они притушены туманом); блок в драке — дуга-щит. */
  drawNpcCones(ctx: CanvasRenderingContext2D, v: View, map: GameMap, combat: CombatSystem, list: readonly Character[], alpha: number, showAll: boolean): void {
    for (const c of list) {
      if (c.isPlayer || !c.alive || (!c.visible && !showAll)) continue;
      if (c.melee.block) this.guardArc(ctx, v, c, alpha, 0.35);
      if (!c.aiming || !c.weapon) continue;
      const w = WEAPONS[c.weapon];
      if (w.mode === 'melee') continue;
      this.cone(ctx, v, map, combat, c, w, alpha, false);
    }
  }

  /**
   * Конус игрока (после тумана — всегда отчётливо), по линии огня через дуло в точку курсора (mx, my, px экрана); холодное
   * оружие и кулаки — дуга следующего удара.
   */
  drawPlayerCone(ctx: CanvasRenderingContext2D, v: View, map: GameMap, combat: CombatSystem, p: Character, alpha: number, mx: number | null = null, my = 0): void {
    if (!p.alive || p.brain) return;
    const w = p.weapon ? WEAPONS[p.weapon] : null;
    if (!w || w.mode === 'melee') return this.meleeReach(ctx, v, combat, p, alpha);
    const d = mx === null ? AIM_FAR : Math.hypot(mx / v.scale + v.left - lerp(p.prevX, p.x, alpha), my / v.scale + v.top - lerp(p.prevY, p.y, alpha));
    this.cone(ctx, v, map, combat, p, w, alpha, true, d);
  }

  /**
   * Граната в руке (T зажата, FIELDCRAFT.cook): путь до места падения, круг взрыва и кольцо запала — сколько ему осталось.
   * mx, my — курсор, px экрана; held — сколько держит, с.
   */
  drawGrenadeAim(ctx: CanvasRenderingContext2D, v: View, combat: CombatSystem, p: Character, alpha: number, held: number, mx: number, my: number): void {
    const C = FIELDCRAFT.cook;
    const k = held >= C.aim && p.fit ? combat.grenadeOf(p) : null;
    if (!k) return;
    const s = v.scale;
    const { ang, land } = combat.grenadeLanding(p, mx / s + v.left, my / s + v.top);
    const x0 = (lerp(p.prevX, p.x, alpha) - v.left) * s;
    const y0 = (lerp(p.prevY, p.y, alpha) - v.top) * s;
    const x = x0 + Math.cos(ang) * land * s;
    const y = y0 + Math.sin(ang) * land * s;
    const R = (k === 'smoke_grenade' ? GRENADE.smoke.radius : k === 'fire_grenade' ? GRENADE.fire.radius : k === 'flashbang' ? RESPONSE.flash.radius : GRENADE.radius) * s;
    ctx.save();
    ctx.lineWidth = Math.max(1, s * 0.6);
    ctx.strokeStyle = C.look.path;
    ctx.setLineDash([4 * s, 3 * s]);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x, y);
    ctx.stroke();
    // Заденет и самого — круг красный (дым не страшен).
    const self = k !== 'smoke_grenade' && land * s < R;
    ctx.fillStyle = self ? C.look.selfArea : C.look.area;
    ctx.strokeStyle = self ? C.look.fuse : C.look.edge;
    ctx.beginPath();
    ctx.arc(x, y, R, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(x, y, C.look.spot * s, 0, Math.PI * 2);
    ctx.stroke();
    const cooked = held - C.hold;
    if (cooked > 0) {
      ctx.strokeStyle = C.look.fuse;
      ctx.lineWidth = Math.max(2, s);
      ctx.beginPath();
      ctx.arc(x, y, C.look.spot * 2.4 * s, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, 1 - cooked / combat.fuseOf(k)));
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Кольцо разброса у курсора (игрок, огнестрел; RENDER.aimRing): куда сейчас ляжет пуля — на расстоянии курсора по
   * стволу (с уводом от отдачи и качанием), радиус — полуширина конуса там. Ствол ещё догоняет курсор или его увело
   * очередью — кольцо в стороне от перекрестья; ствол опущен или перезарядка — бледнее. mx, my — курсор, px экрана.
   */
  drawSpreadRing(ctx: CanvasRenderingContext2D, v: View, combat: CombatSystem, p: Character, alpha: number, mx: number, my: number, dpr: number): void {
    if (!p.alive || p.brain || !p.weapon) return;
    const w = WEAPONS[p.weapon];
    if (w.mode === 'melee') return;
    const A = RENDER.aimRing;
    const s = v.scale;
    const x = (lerp(p.prevX, p.x, alpha) - v.left) * s;
    const y = (lerp(p.prevY, p.y, alpha) - v.top) * s;
    const d = Math.hypot(mx - x, my - y) / s;
    if (d < p.radius + A.minDist) return;
    // Линия огня — через нарисованное дуло (BALLISTICS.barrel): без увода отдачей кольцо — точно на перекрестье.
    const bore = combat.boreOf(p, w, p.x + Math.cos(p.facing) * d, p.y + Math.sin(p.facing) * d);
    const dir = bore.ang + p.kick + p.sway;
    const mzx = bore.x - p.x;
    const mzy = bore.y - p.y;
    const far = Math.hypot(Math.cos(p.facing) * d - mzx, Math.sin(p.facing) * d - mzy);
    const r = Math.max(A.min * dpr, d * Math.tan(Math.max(0.2, combat.spreadOf(p, w)) * DEG) * s);
    const dim = combat.reloading(p) || (combat.weight && p.lowered > BODY.ready.block);
    ctx.strokeStyle = `rgba(${RENDER.aim.player},${dim ? A.dim : A.alpha})`;
    ctx.lineWidth = A.width * dpr;
    ctx.beginPath();
    ctx.arc(x + (mzx + Math.cos(dir) * far) * s, y + (mzy + Math.sin(dir) * far) * s, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  /**
   * Следы ударов (config/melee MELEE_LOOK.trail): у дуги — серп по краю взмаха, толщина растёт к
   * острию; у выпада — клин от корпуса к кончику. Тянутся за sweep с, гаснут за fade с (хвост догоняет).
   */
  drawSwings(ctx: CanvasRenderingContext2D, v: View, combat: CombatSystem, alpha: number, showAll: boolean): void {
    const s = v.scale;
    const L = MELEE_LOOK.trail;
    for (const sw of combat.melee.swings) {
      const c = sw.by;
      if (!c.visible && !showAll) continue;
      const age = sw.life - sw.t;
      const head = Math.min(1, age / L.sweep);
      const tail = age <= L.sweep ? 0 : Math.min(1, (age - L.sweep) / L.fade);
      if (head - tail < 0.02) continue;
      const x = (lerp(c.prevX, c.x, alpha) - v.left) * s;
      let y = (lerp(c.prevY, c.y, alpha) - v.top) * s;
      // Ногой — толще и на своей высоте: в голову — выше, подсечка — по земле.
      const T = MARTIAL_LOOK.trail;
      const leg = sw.strike.limb === 'kick';
      if (leg) y += (sw.strike.aim === 'high' ? T.high : sw.strike.aim === 'low' ? T.low : T.mid) * s;
      const w = L.width[sw.style] * (sw.heavy ? 1.45 : 1) * (leg ? T.kick : 1) * s;
      // След ноги — у цели, а не за её спиной.
      const R = (leg ? Math.min(sw.reach, sw.stop + 9) : sw.reach) * s;
      ctx.globalAlpha = (sw.hit ? L.hitAlpha : L.alpha) * (1 - tail * 0.5);
      ctx.fillStyle = TRAIL_RGB[sw.style];
      ctx.beginPath();
      if (sw.motion === 'slash') {
        const a0 = sw.ang - sw.side * sw.half;
        const span = 2 * sw.half * sw.side;
        const n = L.segments;
        for (let i = 0; i <= n; i++) {
          const a = a0 + span * (tail + ((head - tail) * i) / n);
          if (i) ctx.lineTo(x + Math.cos(a) * R, y + Math.sin(a) * R);
          else ctx.moveTo(x + Math.cos(a) * R, y + Math.sin(a) * R);
        }
        for (let i = n; i >= 0; i--) {
          const k = i / n;
          const a = a0 + span * (tail + (head - tail) * k);
          const r = R - w * Math.pow(k, 0.7);
          ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
        }
      } else {
        const base = c.radius * 0.6;
        const r0 = (base + (sw.stop - base) * tail) * s;
        const r1 = (base + (sw.stop - base) * head) * s;
        const rb = r1 - Math.min(r1 - r0, w * 1.6);
        const cs = Math.cos(sw.ang);
        const sn = Math.sin(sw.ang);
        const hw = w * 0.5;
        ctx.moveTo(x + cs * r0, y + sn * r0);
        ctx.lineTo(x + cs * rb - sn * hw, y + sn * rb + cs * hw);
        ctx.lineTo(x + cs * r1, y + sn * r1);
        ctx.lineTo(x + cs * rb + sn * hw, y + sn * rb - cs * hw);
      }
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    this.strikeLabels(ctx, v, combat);
  }

  /** Названия приёмов над дракой: всплывают и гаснут. */
  private strikeLabels(ctx: CanvasRenderingContext2D, v: View, combat: CombatSystem): void {
    const list = combat.melee.labels;
    const L = MARTIAL_LOOK.label;
    if (!list.length || v.scale < L.from) return;
    const s = v.scale;
    const font = (k: number): string => `${L.font} ${Math.round(Math.max(11, L.size * s) * k)}px "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(2.5, 1.2 * s);
    ctx.strokeStyle = L.stroke;
    for (const q of list) {
      const k = 1 - q.t / q.life;
      ctx.font = font(q.color ? L.rankSize : 1);
      const x = Math.round((q.x - v.left) * s);
      const y = Math.round((q.y + L.y - L.rise * (1 - (1 - k) * (1 - k)) - v.top) * s);
      ctx.globalAlpha = k > 0.65 ? (1 - k) / 0.35 : 1;
      ctx.strokeText(q.text, x, y);
      ctx.fillStyle = q.color ?? (q.counter ? L.counter : L.color);
      ctx.fillText(q.text, x, y);
    }
    ctx.globalAlpha = 1;
  }

  /** Блок поднят — дуга-щит перед корпусом (полуугол блока). */
  private guardArc(ctx: CanvasRenderingContext2D, v: View, c: Character, alpha: number, a: number): void {
    const s = v.scale;
    const x = (lerp(c.prevX, c.x, alpha) - v.left) * s;
    const y = (lerp(c.prevY, c.y, alpha) - v.top) * s;
    ctx.strokeStyle = GUARD_RGB;
    ctx.globalAlpha = a;
    ctx.lineWidth = Math.max(1.5, 2.2 * s);
    ctx.beginPath();
    ctx.arc(x, y, (c.radius + 5) * s, c.facing - GUARD_ARC, c.facing + GUARD_ARC);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  /**
   * Холодное оружие и кулаки (кулаки — только в стойке): дуга дальности и ширины следующего удара серии
   * (тяжёлый — толще), пока удар не готов — бледная; в блоке — дуга-щит.
   */
  private meleeReach(ctx: CanvasRenderingContext2D, v: View, combat: CombatSystem, c: Character, alpha: number): void {
    const style = combat.melee.styleOf(c);
    const m = c.melee;
    if (!style || (style === 'fists' && !m.engaged && !m.block)) return;
    if (m.block) return this.guardArc(ctx, v, c, alpha, 0.6);
    const s = v.scale;
    const x = (lerp(c.prevX, c.x, alpha) - v.left) * s;
    const y = (lerp(c.prevY, c.y, alpha) - v.top) * s;
    const strike = combat.melee.nextStrike(c, style);
    const half = strike.arc * DEG;
    const r = combat.melee.reachOf(c, style) * s;
    ctx.strokeStyle = REACH_RGB;
    ctx.globalAlpha = combat.melee.ready(c) ? MELEE_LOOK.reachAlpha : MELEE_LOOK.reachAlpha * 0.4;
    ctx.lineWidth = Math.max(1, (strike.heavy ? 2.2 : 1.3) * s);
    ctx.beginPath();
    ctx.arc(x, y, r, c.facing - half, c.facing + half);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  private cone(ctx: CanvasRenderingContext2D, v: View, map: GameMap, combat: CombatSystem, c: Character, w: WeaponDef, alpha: number, player: boolean, aimAt = AIM_FAR): void {
    const A = RENDER.aim;
    const s = v.scale;
    // Вершина конуса — на линии огня у тела: она проходит через нарисованное дуло.
    const bore = combat.boreOf(c, w, c.x + Math.cos(c.facing) * aimAt, c.y + Math.sin(c.facing) * aimAt);
    // Ствол качается (темп перестрелки) и его уводит отдача — конус вместе с ним: видно, куда уйдёт пуля сейчас.
    const dir = bore.ang + c.kick + c.sway;
    const back = bore.on ? (c.x - bore.x) * Math.cos(dir) + (c.y - bore.y) * Math.sin(dir) : 0;
    const wx = lerp(c.prevX, c.x, alpha) + bore.x - c.x + Math.cos(dir) * back;
    const wy = lerp(c.prevY, c.y, alpha) + bore.y - c.y + Math.sin(dir) * back;
    const range = w.range;
    // Конус за пределами экрана целиком — не рисуем.
    if (wx + range < v.left || wx - range > v.left + v.width / s || wy + range < v.top || wy - range > v.top + v.height / s) return;
    const half = Math.max(0.2, combat.spreadOf(c, w)) * DEG;
    const x = (wx - v.left) * s;
    const y = (wy - v.top) * s;
    const rgb = player ? A.player : FACTIONS[c.faction].authority ? A.combine : c.faction === 'rebel' ? A.rebel : A.neutral;
    const aimK = player ? c.aim : 0;

    // Заливка: лучи по сектору, каждый — до первой стены.
    const n = Math.min(A.maxRays, Math.max(4, Math.ceil((2 * half) / (A.rayStepDeg * DEG))));
    dist.length = n + 1;
    for (let k = 0; k <= n; k++) {
      const a = dir - half + (2 * half * k) / n;
      dist[k] = castRay(map, wx, wy, Math.cos(a), Math.sin(a), range);
    }
    ctx.fillStyle = `rgba(${rgb},${player ? lerp(A.fillHip, A.fillAim, aimK) : A.fillNpc})`;
    // У NPC — выпуклыми кусками: вогнутый контур во весь экран видеокарта считает ~1 мс, выпуклый — почти даром. При такой бледной
    // заливке стыков не видно; у игрока она гуще — одним контуром.
    for (let k = 0; k < n; ) {
      const to = player ? n : convexRun(dist, k, n, (2 * half) / n);
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (; ; k++) {
        const a = dir - half + (2 * half * k) / n;
        ctx.lineTo(x + Math.cos(a) * dist[k] * s, y + Math.sin(a) * dist[k] * s);
        if (k === to) break;
      }
      ctx.closePath();
      ctx.fill();
    }

    // Стороны треугольника — от края кружка до дальности (сквозь стены — как контур).
    const r0 = (c.radius + 2) * s;
    const R = range * s;
    ctx.strokeStyle = `rgba(${rgb},${player ? lerp(A.edgeHip, A.edgeAim, aimK) : A.edgeNpc})`;
    if (!player) ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = Math.max(1, s);
    // Обрезаны краем экрана, у NPC — повёрнутыми прямоугольниками: длинный наклонный путь видеокарта считает ~1 мс, а конусов в бою десяток.
    if (player) ctx.beginPath();
    for (const a of [dir - half, dir + half]) {
      if (!clipToScreen(x + Math.cos(a) * r0, y + Math.sin(a) * r0, x + Math.cos(a) * R, y + Math.sin(a) * R, v.width, v.height, ctx.lineWidth)) continue;
      if (player) {
        ctx.moveTo(seg.x0, seg.y0);
        ctx.lineTo(seg.x1, seg.y1);
        continue;
      }
      const m = ctx.getTransform();
      ctx.translate(seg.x0, seg.y0);
      ctx.rotate(a);
      ctx.fillRect(0, -ctx.lineWidth / 2, Math.hypot(seg.x1 - seg.x0, seg.y1 - seg.y0), ctx.lineWidth);
      ctx.setTransform(m);
    }
    if (player) ctx.stroke();

    // Дальность полного урона — штрихами (у дробовика и ПП заметно ближе предельной).
    if (w.effectiveRange < range * 0.95 && arcOnScreen(x, y, w.effectiveRange * s, dir - half, dir + half, v.width, v.height, ctx.lineWidth)) {
      ctx.setLineDash([3 * s, 4 * s]);
      ctx.beginPath();
      ctx.arc(x, y, w.effectiveRange * s, dir - half, dir + half);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Дуга на предельной дальности; при перезарядке — серая, заполняется по мере готовности.
    if (!arcOnScreen(x, y, R, dir - half, dir + half, v.width, v.height, 8 * s)) return;
    const reloading = combat.reloading(c);
    const steady = player && c.aim > 0.98 && c.recoil < 0.3;
    const arcA = player ? A.arc : A.arcNpc;
    ctx.lineWidth = Math.max(1.5, (player ? 2.2 : 1.4) * s);
    ctx.lineCap = 'round';
    if (reloading) {
      const t = w.perRound ? 0.5 : 1 - (c.reloadUntil - combat.now) / w.reload;
      ctx.strokeStyle = `rgba(${A.reload},${arcA * 0.5})`;
      ctx.beginPath();
      ctx.arc(x, y, R, dir - half, dir + half);
      ctx.stroke();
      ctx.strokeStyle = `rgba(${A.reload},${arcA})`;
      ctx.beginPath();
      ctx.arc(x, y, R, dir - half, dir - half + 2 * half * Math.max(0, Math.min(1, t)));
      ctx.stroke();
    } else {
      ctx.strokeStyle = `rgba(${steady ? A.steady : rgb},${arcA})`;
      ctx.beginPath();
      ctx.arc(x, y, R, dir - half, dir + half);
      ctx.stroke();
      // Засечки на концах дуги — как у Foxhole.
      const tick = 5 * s;
      ctx.beginPath();
      for (const a of [dir - half, dir + half]) {
        ctx.moveTo(x + Math.cos(a) * (R - tick), y + Math.sin(a) * (R - tick));
        ctx.lineTo(x + Math.cos(a) * (R + tick), y + Math.sin(a) * (R + tick));
      }
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
  }
}
