import type { Cell } from '../systems/LawSystem';
import type { View } from '../core/Camera';
import type { Bullet, CombatSystem } from '../systems/CombatSystem';
import { drawGlow, glowSprite } from './glow';
import type { LaborSystem } from '../systems/LaborSystem';
import type { Scanner } from '../systems/ScannerSystem';
import { CP_UNITS } from '../config/cpUnits';
import { LABOR } from '../config/labor';
import type { EconomySystem } from '../systems/EconomySystem';
import type { Character } from '../entities/Character';
import type { WarSystem } from '../systems/WarSystem';
import type { GameMap } from './GameMap';
import { lookSeed } from '../entities/PawnRenderer';
import { corpseFall, dollSpot, drawDoll } from '../entities/dolls';
import { corpseLook } from '../entities/corpseLook';
import type { Barrel, Bench, Lamp, NoticeBoard } from '../systems/StreetLife';
import { PAWN } from '../config/pawns';
import { RENDER } from '../config/render';
import { drawShell } from './shell';
import { ejectDelay } from '../entities/gunModel';
import { DASH } from '../config/dash';
import { COMBAT, GRENADE, MINE } from '../config/combat';
import { RAGDOLL } from '../config/ragdoll';
import { FACTIONS } from '../config/factions';
import { lineOfSight } from './visibility';
import { smokeCycle } from '../entities/poses';
import type { Memorial } from '../systems/Memorials';
import { MEMORIALS } from '../config/memorials';
import { hash2 } from '../core/rng';
import { blit, heapSprite } from './streetSprites';
import { StampCache } from '../core/stamps';

/** Буфер цикла перекура (без выделения памяти на кадр). */
const smokeState = { raise: 0, exhale: -1 };

/** След пули в воздухе: от (x0, y0) до головы (x1, y1); t — когда пуля была там в последний раз (дальше тает live с). */
interface Trail {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  t: number;
  live: number;
  width: number;
  alpha: number;
  style: string;
  /** Светится (сложением) — энергия, рикошет; снайперская полоса — обычным наложением. */
  glow: boolean;
}

/** Цвет пули (r,g,b): ИВЛ — голубой, болт — оранжевый, отскочившая — раскалённая, снайперская — белёсая, по стороне. */
function tracerRgb(b: Bullet): string {
  const TR = RENDER.tracers;
  if (b.kind === 'pulse') return TR.pulse;
  if (b.kind === 'crossbow') return TR.bolt;
  if (b.bounce > 0) return TR.ricochet;
  if (b.kind === 'sniper') return TR.sniper;
  return b.combine ? TR.combine : TR.rebel;
}
/** Строки цвета пуль — один раз, не на кадр. */
const TRACER_STYLE = new Map<string, string>(
  [RENDER.tracers.pulse, RENDER.tracers.bolt, RENDER.tracers.ricochet, RENDER.tracers.sniper, RENDER.tracers.combine, RENDER.tracers.rebel].map((c) => [c, `rgb(${c})`]),
);

/**
 * Эффекты мира: тела погибших, поломки (щитки), места в очереди за рационом, трассеры и
 * попадания, красная тревога и «ранен» по краям экрана.
 */
export class EffectsRenderer {
  drawGround(ctx: CanvasRenderingContext2D, v: View, combat: CombatSystem, economy: EconomySystem, now: number, map?: GameMap, cache?: { x: number; y: number } | null): void {
    const s = v.scale;
    const E = RENDER.effects;
    const onScreen = (x: number, y: number, m: number) => x > -m && y > -m && x < v.width + m && y < v.height + m;
    // Люки: в городе — крышка, в канализации — лестница и свет сверху.
    if (map) {
      for (const h of map.hatches) {
        const cx = (h.city.x - v.left) * s;
        const cy = (h.city.y - v.top) * s;
        if (onScreen(cx, cy, 20)) {
          ctx.fillStyle = E.hatchCover;
          ctx.beginPath();
          ctx.arc(cx, cy, 9 * s, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = E.hatchRim;
          ctx.lineWidth = Math.max(1, 1.2 * s);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(cx - 5 * s, cy - 3 * s); ctx.lineTo(cx + 5 * s, cy - 3 * s);
          ctx.moveTo(cx - 6 * s, cy); ctx.lineTo(cx + 6 * s, cy);
          ctx.moveTo(cx - 5 * s, cy + 3 * s); ctx.lineTo(cx + 5 * s, cy + 3 * s);
          ctx.stroke();
        }
        const sx = (h.sewer.x - v.left) * s;
        const sy = (h.sewer.y - v.top) * s;
        if (onScreen(sx, sy, 40)) {
          const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, 34 * s);
          g.addColorStop(0, E.hatchLight);
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.fillRect(sx - 34 * s, sy - 34 * s, 68 * s, 68 * s);
          ctx.strokeStyle = E.hatchLadder;
          ctx.lineWidth = Math.max(1, 1.5 * s);
          ctx.beginPath();
          ctx.moveTo(sx - 5 * s, sy - 9 * s); ctx.lineTo(sx - 5 * s, sy + 9 * s);
          ctx.moveTo(sx + 5 * s, sy - 9 * s); ctx.lineTo(sx + 5 * s, sy + 9 * s);
          for (let k = -6; k <= 6; k += 4) {
            ctx.moveTo(sx - 5 * s, sy + k * s);
            ctx.lineTo(sx + 5 * s, sy + k * s);
          }
          ctx.stroke();
        }
      }
    }
    // Тайник сопротивления.
    if (cache) {
      const x = (cache.x - v.left) * s;
      const y = (cache.y - v.top) * s;
      if (onScreen(x, y, 20)) {
        ctx.fillStyle = E.cache;
        ctx.fillRect(x - 7 * s, y - 5 * s, 14 * s, 10 * s);
        ctx.fillStyle = E.loot;
        ctx.fillRect(x - 1 * s, y - 5 * s, 2 * s, 10 * s);
      }
    }
    // Места очереди — пока открыта раздача.
    if (economy.open) {
      ctx.fillStyle = E.queueMark;
      for (let i = 0; i < 9; i++) {
        const q = economy.queueSlot(i);
        ctx.fillRect((q.x - v.left) * s - 5 * s, (q.y - v.top) * s - 1 * s, 10 * s, 2 * s);
      }
    }
    // Щитки: целый — серый, сломанный — мигает. Узлы Протектората — панель с огоньком / искрами.
    for (const r of economy.repairs) {
      const x = (r.x - v.left) * s;
      const y = (r.y - v.top) * s;
      if (x < -20 || y < -20 || x > v.width + 20 || y > v.height + 20) continue;
      if (r.kind === 'node') {
        ctx.fillStyle = E.node;
        ctx.fillRect(x - 6 * s, y - 6 * s, 12 * s, 12 * s);
        ctx.fillStyle = r.broken ? E.nodeDead : E.nodeLight;
        ctx.fillRect(x - 3 * s, y - 3 * s, 6 * s, 6 * s);
        if (r.broken && Math.floor(now * 7 + r.index) % 3 === 0) {
          ctx.fillStyle = E.nodeSpark;
          ctx.fillRect(x + (((now * 37) % 8) - 4) * s, y - 8 * s, 2 * s, 2 * s);
          ctx.fillRect(x - (((now * 23) % 8) - 4) * s, y + 6 * s, 2 * s, 2 * s);
        }
        if (r.worker && r.broken) {
          ctx.fillStyle = E.progress;
          ctx.fillRect(x - 8 * s, y - 10 * s, 16 * s * Math.min(1, r.progress / 5), 2 * s);
        }
        continue;
      }
      ctx.fillStyle = r.broken ? (Math.floor(now * 4) % 2 ? E.brokenA : E.brokenB) : E.fusebox;
      ctx.fillRect(x - 4 * s, y - 4 * s, 8 * s, 8 * s);
      if (r.worker && r.broken) {
        ctx.fillStyle = E.progress;
        ctx.fillRect(x - 8 * s, y - 9 * s, 16 * s * Math.min(1, r.progress / 5), 2 * s);
      }
    }
    // Следы: копоть, выбоины, гильзы (исчезают к концу жизни); кровь — Gore. Прозрачность — globalAlpha,
    // гильза — повёрнутый прямоугольник через setTransform: без save/restore и новых строк цвета.
    for (const d of combat.decals) {
      if (d.kind === 'blood' || d.kind === 'splat') continue;
      const x = (d.x - v.left) * s;
      const y = (d.y - v.top) * s;
      if (!onScreen(x, y, 40)) continue;
      const a = Math.min(1, (d.until - now) / 8);
      if (a <= 0) continue;
      if (d.kind === 'casing') {
        // Гильза ещё летит (частица Particles) — на земле её пока нет.
        if (combat.now < d.until - COMBAT.decals.casingTime + RENDER.particles.casing.flight + (d.gun ? ejectDelay(d.gun) : 0)) continue;
        ctx.globalAlpha = a;
        const c = Math.cos(d.ang);
        const n = Math.sin(d.ang);
        ctx.setTransform(c, n, -n, c, x, y);
        drawShell(ctx, d.gun, s);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      } else if (d.kind === 'scorch') {
        const r = GRENADE.radius * 0.38 * s;
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, `rgba(${E.scorch},${0.75 * a})`);
        g.addColorStop(0.6, `rgba(${E.scorch},${0.35 * a})`);
        g.addColorStop(1, `rgba(${E.scorch},0)`);
        ctx.fillStyle = g;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
      } else {
        ctx.globalAlpha = a;
        ctx.fillStyle = E.chip;
        ctx.fillRect(x - 1 * d.size * s, y - 1 * d.size * s, 2 * d.size * s, 2 * d.size * s);
      }
    }
    ctx.globalAlpha = 1;
    // Тела: каждое лежит так, как упало (entities/dolls.ts); лужи под ними — Gore.
    for (const c of combat.corpses) {
      const x = (c.x - v.left) * s;
      const y = (c.y - v.top) * s;
      if (x < -30 || y < -30 || x > v.width + 30 || y > v.height + 30) continue;
      const fall = corpseFall(c);
      // Накрытое тело — только простыня.
      if (c.covered) {
        const at = dollSpot(fall, c.x, c.y, combat.now, map ?? null);
        this.drawSheet(ctx, x + at.x * s, y + at.y * s, s, lookSeed(c.name));
        continue;
      }
      // Ствол лежит рядом, пока его не забрали.
      const gun = fall.weapon && c.loot.some((q) => q.id === fall.weapon) ? fall.weapon : null;
      ctx.globalAlpha = PAWN.corpseAlpha;
      drawDoll(ctx, fall, corpseLook(c), x, y, s, c.x, c.y, combat.now, map ?? null, false, gun);
      ctx.globalAlpha = 1;
      // Метка вещей — когда тело легло.
      if (c.loot.length && combat.now - fall.at > RAGDOLL.settled) {
        const at = dollSpot(fall, c.x, c.y, combat.now, map ?? null);
        ctx.fillStyle = E.loot;
        ctx.fillRect(x + (at.x + at.side * 8) * s, y + (at.y - 10) * s, 3 * s, 3 * s);
      }
    }
  }

  /**
   * Работы профессий на земле: кучи мусора, конвейер завода с коробками на складе, коробки у
   * будки раздачи (склад будки) с числом рационов.
   */
  /** Пятно света фонаря — спрайт (градиент рисуется один раз, дальше drawImage). */
  private lampGlow: HTMLCanvasElement | null = null;

  /**
   * Скамейки, доски объявлений и пятна света фонарей главного проспекта (под персонажами); сами столбы — после крыш
   * (world/StreetProps). lit — насколько горят фонари (время суток, world/Lighting): днём пятна нет.
   */
  drawAvenue(ctx: CanvasRenderingContext2D, v: View, lamps: readonly Lamp[], benches: readonly Bench[], boards: readonly NoticeBoard[] = [], lit = 1): void {
    const s = v.scale;
    const L = RENDER.effects.lamp;
    const B = RENDER.effects.bench;
    const pad = (L.glowRadius + 8) * s;
    for (let k = 0; k < benches.length; k++) {
      const b = benches[k];
      const x = (b.x - v.left) * s;
      const y = (b.y - v.top) * s;
      if (x < -pad || y < -pad || x > v.width + pad || y > v.height + pad) continue;
      // Вдоль стены — длина, от стены — глубина; спинка у стены.
      const along = b.ny !== 0;
      const w = (along ? B.length : B.depth) * s;
      const h = (along ? B.depth : B.length) * s;
      ctx.fillStyle = B.leg;
      ctx.fillRect(x - w / 2 - s, y - h / 2 - s, w + 2 * s, h + 2 * s);
      ctx.fillStyle = B.wood;
      ctx.fillRect(x - w / 2, y - h / 2, w, h);
      // Щели между досками и спинка.
      ctx.fillStyle = B.dark;
      if (along) {
        ctx.fillRect(x - w / 2, y - 0.5 * s, w, s);
        ctx.fillRect(x - w / 2, b.ny > 0 ? y - h / 2 - 2 * s : y + h / 2, w, 2.5 * s);
      } else {
        ctx.fillRect(x - 0.5 * s, y - h / 2, s, h);
        ctx.fillRect(b.nx > 0 ? x - w / 2 - 2 * s : x + w / 2, y - h / 2, 2.5 * s, h);
      }
    }
    // Доски объявлений: рамка на стене, листки.
    const N = RENDER.effects.board;
    for (let k = 0; k < boards.length; k++) {
      const b = boards[k];
      const x = (b.x - v.left) * s;
      const y = (b.y - v.top) * s;
      if (x < -pad || y < -pad || x > v.width + pad || y > v.height + pad) continue;
      const along = b.ny !== 0;
      const w = (along ? 22 : 5) * s;
      const h = (along ? 5 : 22) * s;
      ctx.fillStyle = N.frame;
      ctx.fillRect(x - w / 2, y - h / 2, w, h);
      ctx.fillStyle = N.paper;
      for (let p = 0; p < 3; p++) {
        const o = (p - 1) * 7 * s;
        if (along) ctx.fillRect(x + o - 2.5 * s, y - 1.5 * s, 5 * s, 3 * s);
        else ctx.fillRect(x - 1.5 * s, y + o - 2.5 * s, 3 * s, 5 * s);
      }
    }
    if (!this.lampGlow) {
      const r = 64;
      const c = document.createElement('canvas');
      c.width = c.height = r * 2;
      const g = c.getContext('2d')!;
      const grad = g.createRadialGradient(r, r, 0, r, r, r);
      grad.addColorStop(0, `rgba(${L.glow},1)`);
      grad.addColorStop(1, `rgba(${L.glow},0)`);
      g.fillStyle = grad;
      g.fillRect(0, 0, r * 2, r * 2);
      this.lampGlow = c;
    }
    const gr = L.glowRadius * s;
    for (let k = 0; k < lamps.length; k++) {
      const l = lamps[k];
      const x = (l.x - v.left) * s;
      const y = (l.y - v.top) * s;
      if (x < -pad || y < -pad || x > v.width + pad || y > v.height + pad) continue;
      // Свет — пятном на мостовой чуть в сторону улицы (как в карте света), под столбом — тень цоколя.
      const hx = x + l.nx * 12 * s;
      const hy = y + l.ny * 12 * s;
      if (lit > 0.02) {
        ctx.globalAlpha = L.glowAlpha * lit;
        ctx.drawImage(this.lampGlow, hx - gr, hy - gr, gr * 2, gr * 2);
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = L.foot;
      ctx.beginPath();
      ctx.ellipse(x + 0.5 * s, y + 0.5 * s, 5 * s, 2 * s, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** Места преступления: лента между конусами (жёлтая с чёрными полосами) и оранжевые конусы. */
  /**
   * Растяжки: свои (той же стороны, что игрок) видны всегда, чужие — только вблизи (MINE.seeRange)
   * и в прямой видимости. Граната, проволока в сторону, у взведённой мигает огонёк.
   */
  drawMines(ctx: CanvasRenderingContext2D, v: View, combat: CombatSystem, player: Character, map: GameMap): void {
    const s = v.scale;
    const M = RENDER.effects.mine;
    const mine = FACTIONS[player.faction].authority;
    const now = combat.now;
    ctx.lineCap = 'round';
    for (const m of combat.mines) {
      const own = m.alliance === mine || m.owner === player;
      if (!own && (Math.hypot(m.x - player.x, m.y - player.y) > MINE.seeRange || !lineOfSight(map, player.x, player.y, m.x, m.y))) continue;
      const x = (m.x - v.left) * s;
      const y = (m.y - v.top) * s;
      if (x < -20 || y < -20 || x > v.width + 20 || y > v.height + 20) continue;
      // Проволока — в сторону, заданную координатами (без случайности на кадр).
      const a = ((m.x * 0.37 + m.y * 0.61) % 6.283);
      ctx.strokeStyle = M.wire;
      ctx.lineWidth = Math.max(1, 0.8 * s);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * M.wireLen * s, y + Math.sin(a) * M.wireLen * s);
      ctx.stroke();
      ctx.fillStyle = m.kind === 'fire_grenade' ? M.fire : M.frag;
      ctx.strokeStyle = M.rim;
      ctx.lineWidth = Math.max(1, 1 * s);
      ctx.beginPath();
      ctx.arc(x, y, M.r * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (now >= m.armedAt && Math.floor(now * 2 + m.x) % 2 === 0) {
        ctx.fillStyle = M.light;
        ctx.beginPath();
        ctx.arc(x, y - M.r * 0.45 * s, 1.3 * s, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  /**
   * Тело в чёрном мешке (вид сверху): капсула с бликом, молния с бегунком по центру, ручки по бокам,
   * бирка, мазки и капли крови на мешке. Сторона головы и пятна — по внешности (seed).
   */
  private drawSheet(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, seed: number): void {
    const C = RENDER.effects.bag;
    const w = C.w * s;
    const h = C.h * s;
    const dir = seed % 2 ? 1 : -1;
    const x0 = x - w / 2;
    const y0 = y - h / 2;
    // Тень и лужа, натёкшая из-под мешка.
    ctx.fillStyle = C.pool;
    ctx.beginPath();
    ctx.ellipse(x + dir * w * 0.12, y + h * 0.45, w * 0.36, h * 0.42, 0.2 * dir, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = C.shadow;
    ctx.beginPath();
    ctx.roundRect(x0 + 1.5 * s, y0 + 2 * s, w, h, h / 2);
    ctx.fill();
    // Мешок: чуть шире у плеч.
    ctx.fillStyle = C.body;
    ctx.beginPath();
    ctx.roundRect(x0, y0, w, h, h / 2);
    ctx.fill();
    ctx.lineWidth = Math.max(1, 0.9 * s);
    ctx.strokeStyle = C.outline;
    ctx.stroke();
    ctx.fillStyle = C.shine;
    ctx.beginPath();
    ctx.roundRect(x0 + h * 0.35, y0 + h * 0.14, w - h * 0.7, h * 0.22, h * 0.11);
    ctx.fill();
    // Бугорки головы и ступней.
    ctx.fillStyle = C.bump;
    ctx.beginPath();
    ctx.ellipse(x + dir * w * 0.36, y, h * 0.3, h * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x - dir * w * 0.38, y - h * 0.18, h * 0.14, h * 0.13, 0, 0, Math.PI * 2);
    ctx.ellipse(x - dir * w * 0.38, y + h * 0.18, h * 0.14, h * 0.13, 0, 0, Math.PI * 2);
    ctx.fill();
    // Ручки по бокам.
    ctx.fillStyle = C.handle;
    for (const k of [-0.28, 0, 0.28]) {
      ctx.fillRect(x + k * w - 1.2 * s, y0 - 0.9 * s, 2.4 * s, 1.4 * s);
      ctx.fillRect(x + k * w - 1.2 * s, y0 + h - 0.5 * s, 2.4 * s, 1.4 * s);
    }
    // Молния: лента, зубцы, бегунок у головы.
    ctx.fillStyle = C.zipTape;
    ctx.fillRect(x0 + h * 0.4, y - 0.7 * s, w - h * 0.8, 1.4 * s);
    ctx.fillStyle = C.zip;
    for (let d = x0 + h * 0.4; d < x0 + w - h * 0.4; d += 1.6 * s) ctx.fillRect(d, y - 0.35 * s, 0.8 * s, 0.7 * s);
    ctx.fillStyle = C.pull;
    ctx.fillRect(x + dir * (w / 2 - h * 0.45) - 1 * s, y - 1.2 * s, 2 * s, 2.4 * s);
    // Бирка на ногах.
    ctx.fillStyle = C.tag;
    ctx.fillRect(x - dir * (w / 2 - 1 * s) - 1.8 * s, y + h * 0.28, 3.6 * s, 2.6 * s);
    ctx.fillStyle = C.tagInk;
    ctx.fillRect(x - dir * (w / 2 - 1 * s) - 1.2 * s, y + h * 0.28 + 0.8 * s, 2.4 * s, 0.4 * s);
    ctx.fillRect(x - dir * (w / 2 - 1 * s) - 1.2 * s, y + h * 0.28 + 1.6 * s, 1.6 * s, 0.4 * s);
    // Кровь на мешке: мазок и капли.
    const r = (seed >> 2) % 7;
    ctx.fillStyle = C.blood;
    ctx.beginPath();
    ctx.ellipse(x + (r - 3) * s, y + h * 0.18, 3.6 * s, 1.8 * s, 0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x + (r - 1) * s + 4 * s, y - h * 0.22, 0.9 * s, 0, Math.PI * 2);
    ctx.arc(x - (r + 2) * s, y + h * 0.36, 0.7 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = C.bloodShine;
    ctx.fillRect(x + (r - 4) * s, y + h * 0.12, 1.4 * s, 0.5 * s);
  }

  /** Планшет с зажимом в руках у медика на месте происшествия (пишет — строки прибавляются). */
  drawNotepads(ctx: CanvasRenderingContext2D, v: View, list: readonly Character[], now: number, lawNow: number): void {
    const s = v.scale;
    const C = RENDER.effects.notepad;
    for (let k = 0; k < list.length; k++) {
      const c = list[k];
      if (c.notepadUntil <= now || !c.alive || !c.visible) continue;
      const x = (c.x + Math.cos(c.facing) * 6 - v.left) * s;
      const y = (c.y + Math.sin(c.facing) * 6 - v.top) * s;
      if (x < -20 || y < -20 || x > v.width + 20 || y > v.height + 20) continue;
      const w = C.w * s;
      const h = C.h * s;
      ctx.fillStyle = C.board;
      ctx.beginPath();
      ctx.roundRect(x - w / 2, y - h / 2, w, h, 0.8 * s);
      ctx.fill();
      ctx.lineWidth = Math.max(1, 0.6 * s);
      ctx.strokeStyle = C.outline;
      ctx.stroke();
      ctx.fillStyle = C.paper;
      ctx.fillRect(x - w / 2 + 0.7 * s, y - h / 2 + 1.5 * s, w - 1.4 * s, h - 2.2 * s);
      ctx.fillStyle = C.clip;
      ctx.fillRect(x - w * 0.25, y - h / 2 - 0.5 * s, w * 0.5, 1.6 * s);
      ctx.strokeRect(x - w * 0.25, y - h / 2 - 0.5 * s, w * 0.5, 1.6 * s);
      ctx.fillStyle = C.ink;
      const rows = 1 + Math.floor(((lawNow * 0.6 + c.id) % 1) * 4);
      for (let r = 0; r < rows; r++) ctx.fillRect(x - w / 2 + 1.2 * s, y - h / 2 + (2.6 + r * 1.4) * s, w - 2.4 * s - (r % 2) * 1.2 * s, 0.45 * s);
    }
  }

  /**
   * Решётки камер тюрьмы: поверх закрытой двери — рама и прутья (видно, кто сидит), выбитая — погнутая
   * решётка настежь. ts — размер тайла в px мира.
   */
  drawPrisonBars(ctx: CanvasRenderingContext2D, v: View, cells: readonly Cell[], ts: number, now: number, openOf: ((d: NonNullable<Cell['door']>) => number) | null = null): void {
    const s = v.scale;
    const C = RENDER.effects.cage;
    for (let k = 0; k < cells.length; k++) {
      const c = cells[k];
      const d = c.door;
      if (!c.prison || !d) continue;
      const x0 = Math.round((d.bounds.x0 * ts - v.left) * s);
      const y0 = Math.round((d.bounds.y0 * ts - v.top) * s);
      const x1 = Math.round(((d.bounds.x1 + 1) * ts - v.left) * s);
      const y1 = Math.round(((d.bounds.y1 + 1) * ts - v.top) * s);
      if (x1 < 0 || y1 < 0 || x0 > v.width || y0 > v.height) continue;
      const broken = c.brokenUntil > now;
      const gone = broken ? 0 : openOf ? openOf(d) : d.closed ? 0 : 1;
      if (gone > 0.97) continue;
      const w = x1 - x0;
      const h = y1 - y0;
      const vertical = h > w;
      // Решётка отъезжает в стену: сдвиг вдоль проёма, лишнее — за косяком.
      const slide = Math.round(gone * (vertical ? h : w));
      ctx.fillStyle = C.floor;
      ctx.fillRect(x0, y0, w, h);
      ctx.fillStyle = C.bar;
      const bw = Math.max(1, s * 1.2);
      const step = C.step * s;
      // Прутья поперёк проёма; выбитая дверь — прутья вполовину (решётка сорвана).
      const part = broken ? 0.4 : 1;
      if (vertical) for (let by = y0 + step / 2 + slide; by < y1; by += step) ctx.fillRect(x0, by - bw / 2, w * part, bw);
      else for (let bx = x0 + step / 2 + slide; bx < x1; bx += step) ctx.fillRect(bx - bw / 2, y0, bw, h * part);
      ctx.fillStyle = C.frame;
      const t = Math.max(1.5, 2 * s);
      if (vertical) {
        ctx.fillRect(x0, y0 + slide, w, t);
        ctx.fillRect(x0, y1 - t, w, t);
      } else {
        ctx.fillRect(x0 + slide, y0, t, h);
        ctx.fillRect(x1 - t, y0, t, h);
      }
    }
  }

  /** Курящие: огонёк у руки и дымок, поднимающийся вверх (над пешкой). */
  drawSmokers(ctx: CanvasRenderingContext2D, v: View, list: readonly Character[], now: number): void {
    const s = v.scale;
    const S = RENDER.effects.smoke;
    for (let k = 0; k < list.length; k++) {
      const c = list[k];
      if (!c.smoking || !c.alive || !c.visible) continue;
      // Дым идёт изо рта: тонкая струйка от сигареты всегда, густой выдох — когда рука опустилась.
      const x = (c.x + Math.cos(c.facing) * 2 - v.left) * s;
      const y = (c.y - 5 - v.top) * s;
      if (x < -40 || y < -40 || x > v.width + 40 || y > v.height + 40) continue;
      smokeCycle(c, now, smokeState);
      ctx.fillStyle = S.puff;
      const wisp = smokeState.raise < 0.5 ? 1 : 0;
      for (let p = 0; p < wisp * 2; p++) {
        const t = (now * 0.5 + p / 2 + c.id * 0.13) % 1;
        const r = (1 + t * 2) * s;
        ctx.globalAlpha = (1 - t) * 0.5;
        ctx.fillRect(x + Math.sin(t * 6 + p) * 2 * s - r / 2, y - 3 * s - t * 14 * s - r / 2, r, r);
      }
      if (smokeState.exhale >= 0) {
        const e = smokeState.exhale;
        for (let p = 0; p < 4; p++) {
          const t = Math.min(1, e + p * 0.08);
          const r = (1.6 + t * 4.5) * s;
          ctx.globalAlpha = (1 - e) * 0.75;
          ctx.fillRect(x + Math.cos(c.facing) * (1 + t * 7) * s + Math.sin(t * 7 + p * 2) * 2 * s - r / 2, y - t * 12 * s - p * 1.2 * s - r / 2, r, r);
        }
      }
      ctx.globalAlpha = 1;
    }
  }

  /** Отсвет бочки на земле — спрайт (градиент один раз). */
  private barrelGlow: HTMLCanvasElement | null = null;

  /** Бочки с огнём: отсвет на земле, ржавая бочка, мерцающие языки пламени и искры. */
  /** Кадр считают лучи: пламя рисует видеокарта (world/rays) — у бочек здесь только корпус и угли. */
  rays = false;

  drawBarrels(ctx: CanvasRenderingContext2D, v: View, barrels: readonly Barrel[], now: number): void {
    const s = v.scale;
    const B = RENDER.effects.barrel;
    if (!this.barrelGlow) {
      const r = 64;
      const c = document.createElement('canvas');
      c.width = c.height = r * 2;
      const g = c.getContext('2d')!;
      const grad = g.createRadialGradient(r, r, 0, r, r, r);
      grad.addColorStop(0, `rgba(${B.glow},0.32)`);
      grad.addColorStop(1, `rgba(${B.glow},0)`);
      g.fillStyle = grad;
      g.fillRect(0, 0, r * 2, r * 2);
      this.barrelGlow = c;
    }
    for (let k = 0; k < barrels.length; k++) {
      const b = barrels[k];
      const x = (b.x - v.left) * s;
      const y = (b.y - v.top) * s;
      const gr = B.glowRadius * s;
      if (x < -gr || y < -gr || x > v.width + gr || y > v.height + gr) continue;
      const flick = 0.8 + 0.2 * Math.sin(now * 11 + k * 1.7) * Math.sin(now * 7.3 + k);
      const fr = gr * flick;
      ctx.drawImage(this.barrelGlow, x - fr, y - fr, fr * 2, fr * 2);
      const r = B.r * s;
      ctx.fillStyle = B.body;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = Math.max(1, 1.6 * s);
      ctx.strokeStyle = B.rim;
      ctx.stroke();
      ctx.fillStyle = B.rust;
      ctx.fillRect(x - r * 0.6, y + r * 0.2, r * 0.5, r * 0.35);
      // Пламя: три языка разного цвета, пляшут.
      for (let f = 0; f < (this.rays ? 1 : 3); f++) {
        const a = now * (5 + f) + k * 2.1 + f * 2;
        ctx.fillStyle = B.fire[2 - f];
        ctx.beginPath();
        ctx.arc(x + Math.sin(a) * r * 0.25, y + Math.cos(a * 1.3) * r * 0.2 - f * r * 0.15, r * (0.75 - f * 0.2) * flick, 0, Math.PI * 2);
        ctx.fill();
      }
      // Искры вверх.
      ctx.fillStyle = B.fire[0];
      for (let f = 0; f < 3; f++) {
        const t = (now * 0.9 + f / 3 + k * 0.37) % 1;
        ctx.fillRect(x + Math.sin(t * 9 + f * 3 + k) * r * 0.8, y - r - t * 22 * s, 1.5 * s, 1.5 * s);
      }
    }
  }

  drawLabor(ctx: CanvasRenderingContext2D, v: View, labor: LaborSystem, stock: number, _now: number): void {
    const s = v.scale;
    const E = RENDER.effects;
    const onScreen = (x: number, y: number, m: number) => x > -m && y > -m && x < v.width + m && y < v.height + m;
    for (const p of labor.trash) {
      const x = (p.x - v.left) * s;
      const y = (p.y - v.top) * s;
      if (!onScreen(x, y, 30)) continue;
      const heap = heapSprite(p.seed, p.searched);
      blit(ctx, heap, x - (heap.width / 2) * s, y - (heap.height / 2) * s, s);
      // Идёт уборка — полоска.
      if (p.worker && p.progress > 0) {
        ctx.fillStyle = E.progress;
        ctx.fillRect(x - 8 * s, y - 12 * s, 16 * s * Math.min(1, p.progress / LABOR.trash.cleanTime), 2 * s);
      }
    }
    const box = (x: number, y: number) => {
      ctx.fillStyle = E.box;
      ctx.strokeStyle = PAWN.outline;
      ctx.lineWidth = Math.max(1, 1.1 * s);
      ctx.fillRect(x - 4 * s, y - 3.4 * s, 8 * s, 6.8 * s);
      ctx.strokeRect(x - 4 * s, y - 3.4 * s, 8 * s, 6.8 * s);
      ctx.fillStyle = E.boxTape;
      ctx.fillRect(x - 0.7 * s, y - 3.4 * s, 1.4 * s, 6.8 * s);
    };
    // Склад будки раздачи.
    const d = labor.boothDrop;
    const bx = (d.x - v.left) * s;
    const by = (d.y - v.top) * s;
    if (onScreen(bx, by, 40)) {
      const n = Math.min(6, Math.ceil(stock / LABOR.booth.boxRations));
      for (let k = 0; k < n; k++) box(bx + ((k % 3) - 1) * 9 * s, by - Math.floor(k / 3) * 7 * s);
      ctx.font = `600 ${Math.round(9 * s)}px "Segoe UI", Roboto, Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = stock > 0 ? E.stockText : E.brokenA;
      ctx.fillText(`рационов: ${stock}`, bx, by + 14 * s);
    }
  }

  /** Пламя пиротехника на земле и горящие персонажи (языки огня мерцают). */
  drawFire(ctx: CanvasRenderingContext2D, v: View, combat: CombatSystem, list: readonly Character[], alpha: number, now: number): void {
    if (this.rays) return;
    const s = v.scale;
    const E = RENDER.effects;
    const flame = (x: number, y: number, h: number, seed: number) => {
      const f = 0.75 + 0.25 * Math.sin(now * 17 + seed * 3.1);
      const w = h * 0.45;
      ctx.fillStyle = E.flameOuter;
      ctx.beginPath();
      ctx.moveTo(x - w, y);
      ctx.quadraticCurveTo(x - w, y - h * 0.6 * f, x + Math.sin(now * 9 + seed) * w * 0.4, y - h * f);
      ctx.quadraticCurveTo(x + w, y - h * 0.6 * f, x + w, y);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = E.flameInner;
      ctx.beginPath();
      ctx.moveTo(x - w * 0.5, y);
      ctx.quadraticCurveTo(x - w * 0.5, y - h * 0.35 * f, x, y - h * 0.6 * f);
      ctx.quadraticCurveTo(x + w * 0.5, y - h * 0.35 * f, x + w * 0.5, y);
      ctx.closePath();
      ctx.fill();
    };
    for (const f of combat.fires) {
      const x = (f.x - v.left) * s;
      const y = (f.y - v.top) * s;
      const r = f.r * s;
      if (x < -r || y < -r || x > v.width + r || y > v.height + r) continue;
      const left = Math.min(1, (f.until - now) / 2);
      ctx.globalAlpha = left;
      ctx.fillStyle = E.flameGlow;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      for (let k = 0; k < 9; k++) {
        const a = k * 2.4 + f.x * 0.01;
        const d = (0.25 + ((k * 37) % 10) / 14) * r * 0.9;
        flame(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.7, (7 + (k % 3) * 3) * s, k + f.x);
      }
      ctx.globalAlpha = 1;
    }
    // Тела, которые сжигает санитар.
    for (const k of combat.corpses) {
      if (!k.burning) continue;
      const x = (k.x - v.left) * s;
      const y = (k.y - v.top) * s;
      for (let j = 0; j < 5; j++) flame(x + (j - 2) * 5 * s, y + ((j % 2) * 4 - 2) * s, (9 + (j % 3) * 3) * s, j + k.x);
    }
    for (const c of list) {
      if (!c.alive || c.burnUntil <= now || !c.visible) continue;
      const x = (c.prevX + (c.x - c.prevX) * alpha - v.left) * s;
      const y = (c.prevY + (c.y - c.prevY) * alpha - v.top) * s;
      for (let k = 0; k < 4; k++) flame(x + (k - 1.5) * 4 * s, y + (4 - (k % 2) * 6) * s, (8 + (k % 2) * 4) * s, k + c.id);
    }
  }

  /** Сканеры Протектората: тень на земле, пятно света, парящий корпус с линзой, вспышка при «фото». */
  /** Разметка точек D на полу камер тамбура: имя точки цветом того, кто её держит. */
  drawPoints(ctx: CanvasRenderingContext2D, v: View, war: WarSystem, now: number): void {
    const s = v.scale;
    const E = RENDER.effects;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `bold ${Math.round(22 * s)}px sans-serif`;
    for (const f of war.fronts) {
      f.points.forEach((pt, k) => {
        const x = (pt.center.x - v.left) * s;
        const y = (pt.center.y - v.top) * s;
        if (x < -80 || y < -80 || x > v.width + 80 || y > v.height + 80) return;
        const capturing = f.capture?.point === k;
        ctx.globalAlpha = capturing ? 0.6 + 0.4 * Math.abs(Math.sin(now * 4)) : 1;
        ctx.fillStyle = capturing ? E.pointCapture : k < f.held ? E.pointRebel : E.pointCombine;
        ctx.fillText(pt.name, x, y);
      });
    }
    ctx.restore();
  }

  drawScanners(ctx: CanvasRenderingContext2D, v: View, list: readonly Scanner[], alpha: number, now: number): void {
    const s = v.scale;
    const E = RENDER.effects;
    for (const sc of list) {
      const wx = sc.prevX + (sc.x - sc.prevX) * alpha;
      const wy = sc.prevY + (sc.y - sc.prevY) * alpha;
      const x = (wx - v.left) * s;
      const y = (wy - v.top) * s;
      if (x < -60 || y < -60 || x > v.width + 60 || y > v.height + 60) continue;
      // Свет на земле и тень (дрон висит выше).
      ctx.fillStyle = E.scannerLight;
      ctx.beginPath();
      ctx.ellipse(x, y + 16 * s, 22 * s, 12 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath();
      ctx.ellipse(x + 3 * s, y + 18 * s, 6 * s, 3 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      const hy = y + Math.sin(now * 3 + sc.x * 0.01) * 1.5 * s;
      ctx.fillStyle = E.scannerBody;
      ctx.strokeStyle = PAWN.outline;
      ctx.lineWidth = Math.max(1, 1.3 * s);
      ctx.beginPath();
      ctx.ellipse(x, hy, 7 * s, 5.6 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Антенны-лопасти.
      ctx.strokeStyle = E.scannerRim;
      ctx.beginPath();
      ctx.moveTo(x - 9 * s, hy - 2 * s);
      ctx.lineTo(x - 5 * s, hy - 1 * s);
      ctx.moveTo(x + 9 * s, hy - 2 * s);
      ctx.lineTo(x + 5 * s, hy - 1 * s);
      ctx.stroke();
      ctx.fillStyle = E.scannerLens;
      ctx.beginPath();
      ctx.arc(x, hy + 1 * s, 2.2 * s, 0, Math.PI * 2);
      ctx.fill();
      if (now < sc.flashUntil) {
        const k = (sc.flashUntil - now) / CP_UNITS.scanner.flash;
        ctx.fillStyle = E.scannerFlash;
        ctx.globalAlpha = k;
        ctx.beginPath();
        ctx.arc(x, hy, 18 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
  }

  /** Следы пуль в воздухе (снайперская, ИВЛ, рикошет): пока пуля летит — тянется за ней, потом тает. */
  private readonly trails: Trail[] = [];
  private readonly trailOf = new WeakMap<Bullet, Trail>();

  /** Следы: новые пули с видом следа — завести, летящие — дотянуть до головы, погасшие — убрать. */
  /** Есть ли что рисовать drawShots: пули, следы, гранаты, вспышки. */
  shooting(combat: CombatSystem): boolean {
    return this.trails.length + combat.bullets.length + combat.grenades.length + combat.blasts.length > 0;
  }

  private updateTrails(combat: CombatSystem, now: number): void {
    const TT = RENDER.tracers.trail;
    for (const b of combat.bullets) {
      if (b.rocket) continue;
      const look = b.bounce > 0 ? TT.ricochet : b.kind === 'sniper' ? TT.sniper : b.kind === 'pulse' ? TT.pulse : null;
      if (!look) continue;
      let tr = this.trailOf.get(b);
      if (!tr) {
        tr = { x0: b.ox, y0: b.oy, x1: b.x, y1: b.y, t: now, live: look.live, width: look.width, alpha: look.alpha, style: `rgb(${look.color})`, glow: b.kind !== 'sniper' || b.bounce > 0 };
        this.trailOf.set(b, tr);
        this.trails.push(tr);
      }
      tr.x1 = b.x;
      tr.y1 = b.y;
      tr.t = now;
    }
    let w = 0;
    for (const tr of this.trails) if (now >= tr.t && now - tr.t < tr.live) this.trails[w++] = tr;
    this.trails.length = w;
  }

  /** Следы пуль: белёсая полоса снайперской — обычным наложением, энергия и рикошет — светятся (сложением). */
  private drawTrails(ctx: CanvasRenderingContext2D, v: View, now: number): void {
    const s = v.scale;
    ctx.lineCap = 'round';
    for (const tr of this.trails) {
      const k = 1 - (now - tr.t) / tr.live;
      ctx.globalCompositeOperation = tr.glow ? 'lighter' : 'source-over';
      ctx.globalAlpha = tr.alpha * k;
      ctx.strokeStyle = tr.style;
      // Тает и расплывается: шире к концу жизни.
      ctx.lineWidth = Math.max(0.8, tr.width * (1 + (1 - k) * 0.8) * s);
      ctx.beginPath();
      ctx.moveTo((tr.x0 - v.left) * s, (tr.y0 - v.top) * s);
      ctx.lineTo((tr.x1 - v.left) * s, (tr.y1 - v.top) * s);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  /**
   * Пули в полёте: хвост-комета, сужающийся к хвосту, и пятно света на голове — сложением (светятся, ночью особенно);
   * поверх — светлое ядро у головы. ИВЛ — голубой сгусток с мерцающей белой капсулой, болт — оранжевый, снайперская —
   * белёсая с длинным хвостом, отскочившая от брони — раскалённая; ракета — корпус с пламенем. Следы в воздухе — до
   * пуль. Гранаты: осколочная — тёмная, дымовая — серая, зажигательная — красная; в полёте — выше и с тенью, на земле
   * мигает огонёк.
   */
  drawShots(ctx: CanvasRenderingContext2D, v: View, combat: CombatSystem): void {
    const s = v.scale;
    const E = RENDER.effects;
    const TR = RENDER.tracers;
    const now = combat.now;
    const onScreen = (x: number, y: number, m: number) => x > -m && y > -m && x < v.width + m && y < v.height + m;
    this.updateTrails(combat, now);
    if (this.trails.length) this.drawTrails(ctx, v, now);
    // Ореол: клин от хвоста к голове и пятно света на голове — сложением.
    ctx.globalCompositeOperation = 'lighter';
    for (const b of combat.bullets) {
      if (b.rocket) continue;
      const w = TR.width[b.kind];
      const len = Math.min(b.dist, Math.max(6, b.speed * TR.tail * TR.tailMul[b.kind]));
      const hx = (b.x - v.left) * s;
      const hy = (b.y - v.top) * s;
      if (!onScreen(hx, hy, len * s + 20)) continue;
      const tx = hx - b.dx * len * s;
      const ty = hy - b.dy * len * s;
      const pulse = b.kind === 'pulse';
      const rgb = tracerRgb(b);
      const fl = pulse ? 1 - TR.pulseBolt.flicker * (0.5 + 0.5 * Math.sin(now * 95 + b.t0 * 1300)) : 1;
      const hw = (w * TR.glowWidth * s * fl) / 2;
      const nx = -b.dy;
      const ny = b.dx;
      ctx.globalAlpha = TR.glowAlpha;
      ctx.fillStyle = TRACER_STYLE.get(rgb)!;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(hx + nx * hw, hy + ny * hw);
      ctx.lineTo(hx + b.dx * hw, hy + b.dy * hw);
      ctx.lineTo(hx - nx * hw, hy - ny * hw);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = TR.headAlpha * fl;
      drawGlow(ctx, glowSprite(rgb), hx, hy, w * (pulse ? TR.pulseBolt.glow : TR.headGlow) * s);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.lineCap = 'round';
    for (const b of combat.bullets) {
      const hx = (b.x - v.left) * s;
      const hy = (b.y - v.top) * s;
      if (b.rocket) {
        // Ракета: корпус и язык пламени сзади.
        ctx.strokeStyle = TR.rocketFlame;
        ctx.lineWidth = Math.max(1, 2.4 * s);
        ctx.beginPath();
        ctx.moveTo(hx - b.dx * 6 * s, hy - b.dy * 6 * s);
        ctx.lineTo(hx - b.dx * 11 * s, hy - b.dy * 11 * s);
        ctx.stroke();
        ctx.strokeStyle = TR.rocket;
        ctx.lineWidth = Math.max(1, 3 * s);
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(hx - b.dx * 6 * s, hy - b.dy * 6 * s);
        ctx.stroke();
        continue;
      }
      // Ядро: светлая нить у головы; у ИВЛ — мерцающая капсула сгустка.
      const w = TR.width[b.kind];
      const tail = Math.max(6, b.speed * TR.tail * TR.tailMul[b.kind]) * s;
      if (!onScreen(hx, hy, tail + 20)) continue;
      if (b.kind === 'pulse') {
        const fl = 1 - TR.pulseBolt.flicker * (0.5 + 0.5 * Math.sin(now * 95 + b.t0 * 1300));
        const cap = w * TR.pulseBolt.capsule * s;
        ctx.strokeStyle = TR.pulseCore;
        ctx.lineWidth = Math.max(1.2, w * 0.95 * s * fl);
        ctx.beginPath();
        ctx.moveTo(hx - b.dx * cap, hy - b.dy * cap);
        ctx.lineTo(hx, hy);
        ctx.stroke();
        continue;
      }
      const core = Math.min(tail, b.dist * s) * TR.coreLen;
      ctx.strokeStyle = TR.core;
      ctx.lineWidth = Math.max(0.8, w * TR.coreWidth * s);
      ctx.beginPath();
      ctx.moveTo(hx - b.dx * core, hy - b.dy * core);
      ctx.lineTo(hx, hy);
      ctx.stroke();
    }
    for (const g of combat.grenades) {
      const x = (g.x - v.left) * s;
      const y = (g.y - v.top) * s;
      const lift = g.flight < 1 ? Math.sin(Math.PI * g.flight) : 0;
      if (lift > 0) {
        ctx.fillStyle = E.grenadeShadow;
        ctx.beginPath();
        ctx.arc(x, y, 3 * s, 0, Math.PI * 2);
        ctx.fill();
      }
      const gy = y - lift * 14 * s;
      ctx.fillStyle = g.kind === 'smoke_grenade' ? E.grenadeSmoke : g.kind === 'fire_grenade' ? E.grenadeFire : g.kind === 'flashbang' ? E.grenadeFlash : E.grenade;
      ctx.beginPath();
      ctx.arc(x, gy, (3.5 + lift * 1.5) * s, 0, Math.PI * 2);
      ctx.fill();
      // Чем ближе взрыв — тем чаще мигает.
      const left = g.at - now;
      if (Math.floor(now * (left < 0.8 ? 12 : 4)) % 2 === 0) {
        ctx.fillStyle = FACTIONS[g.thrower.faction].authority ? E.grenadeLightCombine : E.grenadeLightRebel;
        ctx.beginPath();
        ctx.arc(x, gy, 1.6 * s, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Огненный шар, волна и дым взрыва — частицы (world/Particles.ts); здесь — только белый «удар» светошумовой
    // по всему радиусу в первые мгновения (мягким пятном, сложением).
    for (const b of combat.blasts) {
      if (b.kind !== 'flash') continue;
      const k = 1 - b.t / b.life;
      if (k > 0.4) continue;
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.85 * (1 - k / 0.4);
      drawGlow(ctx, glowSprite(E.blastFlash, false), (b.x - v.left) * s, (b.y - v.top) * s, b.r * (0.6 + 0.8 * Math.sqrt(k / 0.4)) * s);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    }
  }

  /**
   * Указатели на пограничные КПП у края экрана (если КПП не в кадре): стрелка, название,
   * расстояние; идёт бой — оранжевая мигающая надпись «бой».
   */
  drawFrontMarkers(ctx: CanvasRenderingContext2D, v: View, war: WarSystem, player: Character, dpr: number, now: number): void {
    const M = RENDER.frontMarker;
    const s = v.scale;
    const inset = M.inset * dpr;
    const cx = v.width / 2;
    const cy = v.height / 2;
    for (const f of war.fronts) {
      const sx = (f.innerGate.x - v.left) * s;
      const sy = (f.innerGate.y - v.top) * s;
      if (sx > inset && sy > inset && sx < v.width - inset && sy < v.height - inset) continue;
      // Точка на кромке экрана по направлению на КПП.
      const dx = sx - cx;
      const dy = sy - cy;
      const k = Math.min((cx - inset) / Math.max(1e-6, Math.abs(dx)), (cy - inset) / Math.max(1e-6, Math.abs(dy)));
      const x = cx + dx * k;
      const y = cy + dy * k;
      const ang = Math.atan2(dy, dx);
      const fight = war.active(f);
      const color = fight ? `rgb(${M.fight})` : M.calm;
      ctx.globalAlpha = fight ? 0.65 + 0.35 * Math.sin(now * 8) : 1;
      ctx.fillStyle = color;
      ctx.beginPath();
      const a = 9 * dpr;
      ctx.moveTo(x + Math.cos(ang) * a, y + Math.sin(ang) * a);
      ctx.lineTo(x + Math.cos(ang + 2.5) * a, y + Math.sin(ang + 2.5) * a);
      ctx.lineTo(x + Math.cos(ang - 2.5) * a, y + Math.sin(ang - 2.5) * a);
      ctx.closePath();
      ctx.fill();
      const meters = Math.round((Math.hypot(f.innerGate.x - player.x, f.innerGate.y - player.y) / 16) * M.metersPerTile);
      const pts = f.points.map((p) => p.name).join('–');
      const state = f.capture
        ? ` · бой за ${f.points[f.capture.point]?.name ?? 'двор'}`
        : f.owner === 'rebels' ? ' · прорван' : f.held > 0 ? ` · ${f.points[0].name} у повстанцев` : fight ? ' · бой' : '';
      const label = `${pts} ${f.name.replace('Пограничный ', '')} · ${meters} м${state}`;
      const text = this.frontLabel(ctx, label, color, dpr);
      const w = text.width - 6 * dpr;
      // Подпись — внутрь экрана от стрелки.
      const tx = Math.max(6 * dpr + w / 2, Math.min(v.width - 6 * dpr - w / 2, x - Math.cos(ang) * (w / 2 + 16 * dpr)));
      const ty = Math.max(10 * dpr, Math.min(v.height - 10 * dpr, y - Math.sin(ang) * 16 * dpr));
      ctx.drawImage(text, Math.round(tx - text.width / 2), Math.round(ty - text.height / 2));
      ctx.globalAlpha = 1;
    }
  }

  private readonly frontLabels = new StampCache(40);

  /** Подпись метки КПП с тёмной обводкой — картинкой: меняется, только когда меняются метры или вести с КПП. */
  private frontLabel(ctx: CanvasRenderingContext2D, label: string, color: string, dpr: number): HTMLCanvasElement {
    const key = `${dpr}|${color}|${label}`;
    const ready = this.frontLabels.peek(key);
    if (ready) return ready;
    const M = RENDER.frontMarker;
    const font = M.font.replace(/(\d+)px/, (_, n) => `${Number(n) * dpr}px`);
    ctx.font = font;
    const w = ctx.measureText(label).width + 6 * dpr;
    return this.frontLabels.get(key, w, 20 * dpr, (g) => {
      g.font = font;
      g.textBaseline = 'middle';
      g.textAlign = 'center';
      g.lineWidth = 3 * dpr;
      g.strokeStyle = 'rgba(0,0,0,0.8)';
      g.strokeText(label, w / 2, 10 * dpr);
      g.fillStyle = color;
      g.fillText(label, w / 2, 10 * dpr);
    });
  }

  /**
   * Памятные места: снимок в рамке у стены, цветы (букеты по два-три цвета) и свечи в стаканчиках с мерцающим
   * пламенем. Без save/restore и градиентов; размеры — в px мира × масштаб; расположение — по номеру места.
   */
  drawMemorials(ctx: CanvasRenderingContext2D, v: View, list: readonly Memorial[], now: number): void {
    if (!list.length) return;
    const L = MEMORIALS.look;
    const S = L.sign;
    const C = L.candle;
    const F = L.flower;
    const s = v.scale;
    const pad = L.pad * s;
    const TAU = Math.PI * 2;
    const nFlower = L.flowers.length;
    for (let k = 0; k < list.length; k++) {
      const m = list[k];
      const x = (m.x - v.left) * s;
      const y = (m.y - v.top) * s;
      if (x < -pad || y < -pad || x > v.width + pad || y > v.height + pad) continue;
      // u — вдоль стены, w — от стены; в экран: X = x + (tx·u + nx·w)·s.
      const nx = m.nx;
      const ny = m.ny;
      const tx = -ny;
      const ty = nx;
      const side = Math.abs(nx) > 0.5;
      /** Прямоугольник: a — вдоль стены, b — от стены (стена вертикальная — оси меняются местами). */
      const rect = (u: number, w: number, a: number, b: number): void => {
        const cx = x + (tx * u + nx * w) * s;
        const cy = y + (ty * u + ny * w) * s;
        const rw = (side ? b : a) * s;
        const rh = (side ? a : b) * s;
        ctx.fillRect(cx - rw / 2, cy - rh / 2, rw, rh);
      };
      // Снимок у стены.
      const sw = -(L.wallGap - S.d / 2 - 0.3);
      ctx.fillStyle = L.outline;
      rect(0, sw, S.w + 1.6, S.d + 1.6);
      ctx.fillStyle = S.frame;
      rect(0, sw, S.w, S.d);
      ctx.fillStyle = S.frameLight;
      rect(0, sw + S.d / 2 - 0.7, S.w - 1, 0.9);
      ctx.fillStyle = S.paper;
      rect(0, sw, S.w - 3, S.d - 2.2);
      ctx.fillStyle = S.photo;
      rect(-1.6, sw, 4.2, S.d - 3);
      ctx.fillStyle = S.ribbon;
      rect(S.w / 2 - 3.4, sw, 2.6, S.d - 2.2);
      // Цветы: ряд перед снимком от середины в стороны; к концу срока блекнут.
      const nf = Math.min(m.flowers, L.maxFlowers);
      if (nf > 0) {
        ctx.globalAlpha = m.until - now < MEMORIALS.ttl * (1 - L.wilt.from) ? L.wilt.alpha : 1;
        for (let i = 0; i < nf; i++) {
          const h = hash2(m.id, i, 0xf10);
          const slot = i & 1 ? (i + 1) >> 1 : -(i >> 1);
          const u = slot * L.step + ((h & 7) - 3.5) * 0.25;
          const w = F.row + (((h >> 3) & 3) - 1.5) * 0.5;
          const cx = x + (tx * u + nx * w) * s;
          const cy = y + (ty * u + ny * w) * s;
          ctx.fillStyle = L.outline;
          ctx.beginPath();
          ctx.arc(cx, cy, F.outline * s, 0, TAU);
          ctx.fill();
          ctx.fillStyle = L.wrap;
          ctx.beginPath();
          ctx.arc(cx, cy, F.wrap * s, 0, TAU);
          ctx.fill();
          const a0 = ((h >> 5) % 360) * (Math.PI / 180);
          for (let b = 0; b < 3; b++) {
            const a = a0 + b * (TAU / 3);
            ctx.fillStyle = b === 0 && h & 0x4000 ? L.stem : L.flowers[((h >> (8 + b * 3)) & 7) % nFlower];
            ctx.beginPath();
            ctx.arc(cx + Math.cos(a) * F.spread * s, cy + Math.sin(a) * F.spread * s, F.bloom * s, 0, TAU);
            ctx.fill();
          }
        }
        ctx.globalAlpha = 1;
      }
      // Свечи: ряд ближе к людям; пламя мерцает у каждой по-своему.
      const nc = Math.min(m.candles, L.maxCandles);
      for (let i = 0; i < nc; i++) {
        const h = hash2(m.id, i, 0xca7d1e);
        const slot = i & 1 ? (i + 1) >> 1 : -(i >> 1);
        const u = slot * L.step * 1.1 + ((h & 7) - 3.5) * 0.2;
        const w = C.row + (((h >> 3) & 3) - 1.5) * 0.5;
        const cx = x + (tx * u + nx * w) * s;
        const cy = y + (ty * u + ny * w) * s;
        ctx.fillStyle = L.outline;
        ctx.beginPath();
        ctx.arc(cx, cy, (C.radius + 0.9) * s, 0, TAU);
        ctx.fill();
        ctx.fillStyle = C.glass;
        ctx.beginPath();
        ctx.arc(cx, cy, C.radius * s, 0, TAU);
        ctx.fill();
        ctx.fillStyle = C.glassLight;
        ctx.beginPath();
        ctx.arc(cx - 0.7 * s, cy - 0.7 * s, C.radius * 0.45 * s, 0, TAU);
        ctx.fill();
        ctx.fillStyle = C.wax;
        ctx.beginPath();
        ctx.arc(cx, cy, C.radius * 0.55 * s, 0, TAU);
        ctx.fill();
        const fl = 1 + C.flicker * Math.sin(now * 13 + (h & 63)) * Math.sin(now * 7.1 + (h >> 6 & 63));
        ctx.globalAlpha = C.haloAlpha * (0.75 + 0.25 * fl);
        ctx.fillStyle = C.halo;
        ctx.beginPath();
        ctx.arc(cx, cy, C.flameRadius * 3 * s * fl, 0, TAU);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.fillStyle = C.flame;
        ctx.beginPath();
        ctx.arc(cx, cy, C.flameRadius * s * fl, 0, TAU);
        ctx.fill();
        ctx.fillStyle = C.core;
        ctx.beginPath();
        ctx.arc(cx, cy, C.flameRadius * 0.5 * s * fl, 0, TAU);
        ctx.fill();
      }
    }
  }

  /** Полоска прогресса действия над игроком (люк, саботаж, ремонт). */
  drawProgress(ctx: CanvasRenderingContext2D, v: View, p: Character, t: number | null, zone: readonly [number, number] | null = null): void {
    if (t === null) return;
    const s = v.scale;
    const x = (p.x - v.left) * s;
    // Под ногами: над головой — табличка с именем.
    const y = (p.y - v.top + RENDER.effects.progressY) * s;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(x - 15 * s, y - 2 * s, 30 * s, 4 * s);
    if (zone) {
      // Зона точной работы у станка: выше полоски, чтобы её было видно и под заливкой.
      ctx.fillStyle = RENDER.effects.progressZone;
      ctx.fillRect(x + (-14 + 28 * zone[0]) * s, y - 3 * s, 28 * (zone[1] - zone[0]) * s, 6 * s);
    }
    ctx.fillStyle = RENDER.effects.progress;
    ctx.fillRect(x - 14 * s, y - 1 * s, 28 * s * Math.max(0, Math.min(1, t)), 2 * s);
  }

  /** Полоска сил под ногами игрока (DASH.look.bar): пока не полная; выдохся или не хватило на рывок — мигает красным. */
  drawStamina(ctx: CanvasRenderingContext2D, v: View, p: Character, alpha: number, now: number, denied: boolean): void {
    if (!p.fit || p.stamina >= 1) return;
    const B = DASH.look.bar;
    const s = v.scale;
    const x = (p.prevX + (p.x - p.prevX) * alpha - v.left - B.w / 2) * s;
    const y = (p.prevY + (p.y - p.prevY) * alpha - v.top + B.y) * s;
    const bad = p.spent || denied;
    // Почти полная — тает.
    ctx.globalAlpha = Math.min(1, (1 - p.stamina) / 0.08) * (bad && Math.floor(now * 6) % 2 ? 0.45 : 1);
    ctx.fillStyle = B.back;
    ctx.fillRect(x - s * 0.6, y - s * 0.6, (B.w + 1.2) * s, (B.h + 1.2) * s);
    ctx.fillStyle = bad ? B.spent : p.stamina < DASH.stamina.warn ? B.warn : B.color;
    ctx.fillRect(x, y, B.w * s * p.stamina, B.h * s);
    ctx.globalAlpha = 1;
  }

  /** Красный код — пульсирующая кромка; ранен — красная виньетка. */
  drawAlert(ctx: CanvasRenderingContext2D, v: View, code: 'green' | 'yellow' | 'red', now: number, player: Character): void {
    const hurt = player.alive ? 1 - player.health / player.maxHealth : 1;
    const red = code === 'red';
    // Жёлтый код — едва заметная янтарная кромка.
    if (code === 'yellow') {
      const g = ctx.createRadialGradient(v.width / 2, v.height / 2, Math.min(v.width, v.height) * 0.4, v.width / 2, v.height / 2, Math.hypot(v.width, v.height) / 2);
      g.addColorStop(0, 'rgba(230,170,30,0)');
      g.addColorStop(1, `rgba(230,170,30,${(0.1 + 0.04 * Math.sin(now * 3)).toFixed(3)})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, v.width, v.height);
    }
    const pulse = red ? 0.12 + 0.1 * Math.sin(now * 4) : 0;
    const a = Math.max(pulse, hurt > 0.5 ? (hurt - 0.5) * 0.9 : 0);
    if (a <= 0.01) return;
    const g = ctx.createRadialGradient(v.width / 2, v.height / 2, Math.min(v.width, v.height) * 0.3, v.width / 2, v.height / 2, Math.hypot(v.width, v.height) / 2);
    g.addColorStop(0, 'rgba(200,20,20,0)');
    g.addColorStop(1, `rgba(200,20,20,${a.toFixed(3)})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, v.width, v.height);
  }
}
