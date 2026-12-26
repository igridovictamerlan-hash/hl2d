/**
 * Таблички над людьми (значок, имя, звание или работа) и облачка реплик — в экранных пикселях, после тумана.
 * Описание — docs/rendering.md «Таблички над людьми»; что написать — entities/plateInfo.ts, числа — config/plates.ts.
 */
import { bedOf, type Character, type SpeechKind } from './Character';
import type { View } from '../core/Camera';
import { FACTIONS } from '../config/factions';
import { PAWN, bodySizeOf } from '../config/pawns';
import { PIXEL } from '../config/pixelPawns';
import { PLATE_ICONS, PLATE_MODES, PLATES, type PlateIcon, type PlateMode } from '../config/plates';
import { RELATIONS } from '../config/relations';
import { RENDER } from '../config/render';
import { lerp } from '../core/math';
import { StampCache } from '../core/stamps';
import { familyTitle, type FamilySystem } from '../systems/Families';
import type { GangSystem } from '../systems/Gangs';
import type { Relations } from '../systems/Relations';
import type { Senses } from '../systems/Senses';
import { apparentFaction } from './cover';
import { plateInfo, plateStatus, seesCrew } from './plateInfo';

/** Что табличкам нужно от отрисовки людей (EntityRenderer). */
export interface PlateHost {
  readonly families: FamilySystem | null;
  readonly gangs: GangSystem | null;
  readonly relations: Relations | null;
  readonly senses: Senses | null;
  /** Насколько человека закрывает крыша, 0–1. */
  covered(c: Character): number;
  /** Сдвиг рисунка к опоре (стена, прилавок), px мира. */
  shiftOf(c: Character): { dx: number; dy: number };
}

let mode: PlateMode = PLATES.defaultMode;

export function plateMode(): PlateMode {
  return mode;
}

/** Выбор из браузера (как в прошлый раз). */
export function loadPlateMode(): PlateMode {
  try {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(PLATES.storageKey) : null;
    if (PLATE_MODES.includes(v as PlateMode)) mode = v as PlateMode;
  } catch {
    /* по умолчанию */
  }
  return mode;
}

export function setPlateMode(m: PlateMode): void {
  mode = m;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(PLATES.storageKey, m);
  } catch {
    /* не запомним — не страшно */
  }
}

/** Подробность таблички: нет, один значок, одна строка (звание; у прохожего — имя), имя и звание, всё под курсором. */
export const enum Plate {
  none,
  icon,
  line,
  both,
  full,
}

interface Line {
  text: string;
  color: string;
  name: boolean;
  w: number;
}

interface Item {
  c: Character;
  x: number;
  cy: number;
  /** Расстояние до игрока, px мира. */
  d: number;
  score: number;
  speaking: boolean;
  quiet: boolean;
  /** Важный: игрок, под курсором, тяжелораненый — рисуется всегда. */
  key: boolean;
  want: Plate;
  got: Plate;
  /** Раскладка таблички (build): строки, размер, левый верхний угол, px экрана. */
  lines: Line[];
  icon: PlateIcon | null;
  color: string;
  w: number;
  h: number;
  x0: number;
  y0: number;
}

/** Что показано над человеком: подробность, проявленность 0–1, сколько с место свободно для большей. */
interface Shown {
  plate: Plate;
  a: number;
  up: number;
  frame: number;
}

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const QUIET = new Set<string>(PLATES.quiet);
const rects: Rect[] = [];
let rectN = 0;

function take(x0: number, y0: number, x1: number, y1: number): void {
  const r = (rects[rectN++] ??= { x0: 0, y0: 0, x1: 0, y1: 0 });
  r.x0 = x0;
  r.y0 = y0;
  r.x1 = x1;
  r.y1 = y1;
}

function free(x0: number, y0: number, x1: number, y1: number, pad: number): boolean {
  for (let i = 0; i < rectN; i++) {
    const r = rects[i];
    if (x0 < r.x1 + pad && x1 > r.x0 - pad && y0 < r.y1 + pad && y1 > r.y0 - pad) return false;
  }
  return true;
}

/** На сколько px экрана поднять рисунок (подсказка E, уголок дела), чтобы он не лёг на таблички и облачка кадра. */
export function plateClear(x0: number, y0: number, x1: number, y1: number, gap: number): number {
  let up = 0;
  for (let k = 0; k < 3; k++) {
    let top = Infinity;
    for (let i = 0; i < rectN; i++) {
      const r = rects[i];
      if (x0 < r.x1 && x1 > r.x0 && y0 - up < r.y1 && y1 - up > r.y0) top = Math.min(top, r.y0);
    }
    if (top === Infinity) break;
    up = y1 + gap - top;
  }
  return up;
}

export class NamePlates {
  private readonly pool: Item[] = [];
  private readonly order: Item[] = [];
  private readonly shown = new Map<number, Shown>();
  private frame = 0;
  private last = 0;
  private readonly said: { it: Item; y: number; lay: BubbleLayout }[] = [];

  constructor(private readonly host: PlateHost) {
    // Шрифт интерфейса на холсте — после загрузки: ширины, снятые до неё, не годятся.
    if (typeof document !== 'undefined' && document.fonts) {
      void document.fonts.load(PLATES.nameFont, 'Аa').then(() => widthCache.clear(), () => undefined);
    }
  }

  /**
   * Таблички и реплики кадра. Порядок важности: игрок, под курсором, тяжелораненый, говорящий, дальше — кто ближе
   * к игроку. Табличка, налезающая на уже поставленную, сокращается (имя и звание → строка → значок) или не
   * рисуется; реплик не больше maxBubbles. hoverX/hoverY — курсор в пикселях холста (null — нет).
   */
  draw(ctx: CanvasRenderingContext2D, v: View, list: readonly Character[], alpha: number, dpr: number, now: number, showAll: boolean, player: Character | null, hoverX: number | null, hoverY: number | null): void {
    const s = v.scale;
    const zoom = s / dpr;
    const clock = performance.now() / 1000;
    const dt = Math.max(0, Math.min(0.1, clock - this.last));
    this.last = clock;
    this.frame++;
    rectN = 0;
    const n = this.collect(v, list, alpha, now, showAll, player, hoverX, hoverY, zoom);
    const { order, said } = this;
    const pad = PLATES.pad * dpr;
    // Сперва важные (игрок, под курсором, раненый): их табличку не заслонит никто.
    for (let i = 0; i < n; i++) {
      const it = order[i];
      if (!it.key || it.speaking) continue;
      this.build(ctx, it, it.want, v, dpr, now, player);
      take(it.x0, it.y0, it.x0 + it.w, it.y0 + it.h);
      it.got = it.want;
    }
    // Потом говорящие: облачко встаёт над своей табличкой, вместе они важнее чужих подписей.
    said.length = 0;
    for (let i = 0; i < n && said.length < PLATES.maxBubbles; i++) {
      const it = order[i];
      if (!it.speaking) continue;
      const sp = it.c.speech!;
      if (!it.key && sp.kind === 'say' && zoom < PLATES.nameZoom) continue;
      const lay = bubbleLayout(ctx, sp.text, sp.kind, dpr);
      for (let p = this.steady(ctx, it, dt, v, dpr, now, player); p >= Plate.none; p--) {
        if (p) this.build(ctx, it, p, v, dpr, now, player);
        // Табличка снизу (лежит, спит) или её нет — облачко сразу над головой.
        const bottom = p && !lowOf(it.c) ? it.y0 - PLATES.bubbleGap * dpr : headTop(it, s, dpr);
        const bx = it.x - lay.w / 2;
        if (!it.key && !(free(bx, bottom - lay.h, bx + lay.w, bottom, pad) && (!p || this.fits(it, p, s, pad)))) continue;
        if (p) take(it.x0, it.y0, it.x0 + it.w, it.y0 + it.h);
        take(bx, bottom - lay.h, bx + lay.w, bottom);
        said.push({ it, y: bottom, lay });
        it.got = p;
        break;
      }
    }
    for (let i = 0; i < n; i++) {
      const it = order[i];
      if (it.got) continue;
      for (let p = this.steady(ctx, it, dt, v, dpr, now, player); p > Plate.none; p--) {
        this.build(ctx, it, p, v, dpr, now, player);
        if (!it.key && !this.fits(it, p, s, pad)) continue;
        take(it.x0, it.y0, it.x0 + it.w, it.y0 + it.h);
        it.got = p;
        break;
      }
    }
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    // Рисуются от неважных к важным; пропавшие — под ними, тают.
    for (let i = n - 1; i >= 0; i--) {
      const it = order[i];
      let st = this.shown.get(it.c.id);
      if (!it.got && !st) continue;
      if (!st) this.shown.set(it.c.id, (st = { plate: it.got, a: 0, up: 0, frame: 0 }));
      st.frame = this.frame;
      if (it.got) {
        if (it.got > st.plate) st.up = 0;
        st.plate = it.got;
        st.a = Math.min(1, st.a + dt / PLATES.fade);
      } else {
        st.a -= dt / PLATES.fade;
        if (st.a <= 0) {
          this.shown.delete(it.c.id);
          continue;
        }
        this.build(ctx, it, st.plate, v, dpr, now, player);
      }
      let a = st.a * (it.c.visible ? 1 : 0.5);
      if (it.c === player) {
        if (!it.speaking && this.covers(it, null, PLATES.body.foot, s)) a *= PLATES.overBody;
      } else if (!it.key && player && this.covers(it, player, PLATES.body.foot, s)) a *= PLATES.overPlayer;
      ctx.globalAlpha = a;
      this.paint(ctx, it, it.got || st.plate, dpr);
    }
    for (const b of said) {
      ctx.globalAlpha = b.it.c.visible ? 1 : 0.5;
      drawBubble(ctx, b.lay, b.it.c.speech!.kind, b.it.x, b.y, dpr);
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'center';
    // Кто ушёл из вида — забыть.
    if (this.frame % 120 === 0) for (const [id, st] of this.shown) if (st.frame < this.frame - 1) this.shown.delete(id);
  }

  /** Кто в кадре, где и насколько подробную табличку он хочет; порядок — по важности. */
  private collect(v: View, list: readonly Character[], alpha: number, now: number, showAll: boolean, player: Character | null, hoverX: number | null, hoverY: number | null, zoom: number): number {
    const s = v.scale;
    const { pool, order } = this;
    const px = player ? player.x : v.left + v.width / s / 2;
    const py = player ? player.y : v.top + v.height / s / 2;
    let hovered: Item | null = null;
    let hoverD = PLATES.hoverRadius * s;
    let n = 0;
    for (const c of list) {
      if (!c.alive || (!c.visible && !showAll)) continue;
      if (!showAll && this.host.covered(c) >= 0.5) continue;
      // Спящий лежит на кровати — табличка у кровати, а не у клетки рядом.
      const bed = bedOf(c);
      const at = c.placed ?? this.host.shiftOf(c);
      const x = ((bed ? bed.x : lerp(c.prevX, c.x, alpha) + at.dx) - v.left) * s;
      const cy = ((bed ? bed.y : lerp(c.prevY, c.y, alpha) + at.dy) - v.top) * s;
      if (x < -200 || cy < -80 || x > v.width + 200 || cy > v.height + 160) continue;
      const it = (pool[n] ??= newItem());
      it.c = c;
      it.x = x;
      it.cy = cy;
      it.d = Math.hypot(c.x - px, c.y - py);
      it.speaking = !!c.speech && c.speech.until > now;
      it.quiet = c !== player && QUIET.has(apparentFaction(c)) && !this.gangOf(c, player);
      it.key = c === player || c.downed;
      it.got = Plate.none;
      if (hoverX !== null && hoverY !== null) {
        const d = Math.hypot(hoverX - x, hoverY - cy);
        if (d < hoverD) {
          hoverD = d;
          hovered = it;
        }
      }
      order[n++] = it;
    }
    if (hovered) hovered.key = true;
    order.length = n;
    for (let i = 0; i < n; i++) {
      const it = order[i];
      const st = this.shown.get(it.c.id);
      it.want = it === hovered && it.c !== player ? Plate.full : this.wanted(it, st, zoom);
      it.score = -it.d + (st ? PLATES.keep : 0);
      if (it.c === player) it.score += 1e6;
      if (it === hovered) it.score += 1e5;
      if (it.c.downed) it.score += 5e3;
      if (it.speaking) it.score += 3e3 + (it.c.speech!.kind !== 'say' ? RENDER.entity.bubble.radioScore : 0);
    }
    order.sort(byScore);
    return n;
  }

  /** Насколько подробной быть табличке: по расстоянию, масштабу камеры и настройке; у показанной — запас (grip). */
  private wanted(it: Item, st: Shown | undefined, zoom: number): Plate {
    if (it.key) return Plate.both;
    if (mode === 'hover') return Plate.none;
    const grip = st && (it.quiet || st.plate >= Plate.both) ? PLATES.grip : 1;
    const near = it.d <= (mode === 'brief' ? PLATES.briefNear : !it.quiet ? PLATES.near : apparentFaction(it.c) === 'cwu' ? PLATES.tradeNear : PLATES.quietNear) * grip;
    if (it.quiet) return zoom >= PLATES.nameZoom && (near || it.speaking) ? Plate.both : Plate.none;
    if (zoom < PLATES.nameZoom) return Plate.icon;
    if (near && zoom >= PLATES.roleZoom) return Plate.both;
    return mode === 'brief' ? Plate.icon : Plate.line;
  }

  /** С какой подробности начать: больше показанной — только если место свободно уже settle с (не мигать в толпе). */
  private steady(ctx: CanvasRenderingContext2D, it: Item, dt: number, v: View, dpr: number, now: number, player: Character | null): Plate {
    const st = this.shown.get(it.c.id);
    if (it.key || !st || it.want <= st.plate) return it.want;
    this.build(ctx, it, it.want, v, dpr, now, player);
    if (this.fits(it, it.want, v.scale, PLATES.pad * dpr)) st.up += dt;
    else st.up = 0;
    return st.up >= PLATES.settle ? it.want : st.plate;
  }

  private gangOf(c: Character, viewer: Character | null): { name: string; color: string } | null {
    return (!c.disguised && seesCrew(viewer, c) && this.host.gangs?.of(c)?.def) || null;
  }

  /** Строки, размер и место таблички подробности p. */
  private build(ctx: CanvasRenderingContext2D, it: Item, p: Plate, v: View, dpr: number, now: number, player: Character | null): void {
    const { c } = it;
    const gang = this.gangOf(c, player);
    const info = plateInfo(c, player, gang);
    const status = plateStatus(c, player, now);
    let k = 0;
    const add = (text: string, color: string, name = false) => {
      const l = (it.lines[k++] ??= { text: '', color: '', name: false, w: 0 });
      l.text = text;
      l.color = color;
      l.name = name;
      l.w = textWidth(ctx, text, name ? PLATES.nameFont : PLATES.roleFont, dpr);
    };
    if (p === Plate.line) {
      if (it.quiet) add(info.name, info.nameColor, true);
      else add(status ? status.text : info.role, status ? status.color : info.color);
    } else if (p >= Plate.both) {
      add(info.name, info.nameColor, true);
      add(p === Plate.full ? info.full : info.role, info.color);
      if (status) add(status.text, status.color);
      if (p === Plate.full) for (const d of plateDetails(c, this.host, !!gang, player)) add(d.text, d.color ?? PLATES.detailColor);
    }
    it.lines.length = k;
    it.icon = info.icon;
    it.color = info.color;
    const icon = info.icon ? iconPx(dpr) : 0;
    let w = 0;
    let h = 0;
    for (const l of it.lines) {
      w = Math.max(w, l.w);
      h += (l.name ? PLATES.nameLine : PLATES.roleLine) * dpr;
    }
    // Простой прохожий без значка в толпе — одно имя, без значка и подложки меньше некуда.
    if (!k && !icon) h = 0;
    const gap = k && icon ? PLATES.iconGap * dpr : 0;
    it.w = Math.round(w + icon + gap + (PLATES.padX * 2 + PLATES.strip) * dpr);
    it.h = Math.round(Math.max(h, icon) + PLATES.padY * 2 * dpr);
    const low = lowOf(c);
    it.x0 = Math.round(it.x - it.w / 2);
    it.y0 = Math.round(low ? it.cy + low * v.scale : headTop(it, v.scale, dpr) - it.h);
    // Полная табличка у края экрана — целиком на экране.
    if (p === Plate.full) {
      it.x0 = Math.max(4 * dpr, Math.min(v.width - it.w - 4 * dpr, it.x0));
      it.y0 = Math.max(4 * dpr, Math.min(v.height - it.h - 4 * dpr, it.y0));
    }
  }

  /** Табличка — готовой картинкой (подложка, значок, строки). */
  private paint(ctx: CanvasRenderingContext2D, it: Item, p: Plate, dpr: number): void {
    const { x0, y0, w, h, lines, icon, color } = it;
    if (!lines.length && !icon) return;
    let key = `${p === Plate.full ? 'f' : ''}${dpr}|${w}|${h}|${icon ?? ''}|${color}`;
    for (const l of lines) key += `|${l.name ? 'n' : ''}${l.color}${l.text}`;
    ctx.drawImage(plateStamps.get(key, w, h, (g) => paintPlate(g, it, p, dpr)), x0, y0);
  }

  /** Есть ли место: не на чужой табличке, а у прохожего имя с работой — ещё и не на чьём-то лице (тогда — одно имя). */
  private fits(it: Item, p: Plate, s: number, pad: number): boolean {
    return free(it.x0, it.y0, it.x0 + it.w, it.y0 + it.h, pad) && !(it.quiet && p >= Plate.both && this.covers(it, null, PLATES.body.chin, s));
  }

  /** Закрывает ли табличка человека only (null — любого другого в кадре) от макушки до low px мира ниже середины. */
  private covers(it: Item, only: Character | null, low: number, s: number): boolean {
    const B = PLATES.body;
    for (const o of this.order) {
      if (o === it || (only && o.c !== only)) continue;
      if (o.x + B.half * s > it.x0 && o.x - B.half * s < it.x0 + it.w && o.cy + low * s > it.y0 && o.cy + B.head * s < it.y0 + it.h) return true;
    }
    return false;
  }
}

const plateStamps = new StampCache(400);

function paintPlate(ctx: CanvasRenderingContext2D, it: Item, p: Plate, dpr: number): void {
  const { w, h, lines, icon, color } = it;
  const e = Math.max(1, Math.round(dpr));
  const strip = Math.round(PLATES.strip * dpr);
  // Подложка со срезанными уголками (пиксельный вид), слева — полоска цвета стороны.
  ctx.fillStyle = p === Plate.full ? PLATES.backFull : PLATES.back;
  ctx.fillRect(strip, 0, w - strip - e, h);
  ctx.fillRect(w - e, e, e, h - e * 2);
  ctx.fillStyle = color;
  ctx.fillRect(0, e, strip, h - e * 2);
  let x = strip + PLATES.padX * dpr;
  let y = PLATES.padY * dpr;
  if (icon) {
    const size = iconPx(dpr);
    // Значок — по середине имени и звания; строки подробностей — ниже.
    const head = Math.min(h - PLATES.padY * 2 * dpr, Math.max(size, lines.length > 1 ? (PLATES.nameLine + PLATES.roleLine) * dpr : 0));
    ctx.drawImage(iconSprite(icon, color, size), Math.round(x), Math.round(y + (head - size) / 2));
    x += size + PLATES.iconGap * dpr;
  }
  let sum = 0;
  for (const l of lines) sum += (l.name ? PLATES.nameLine : PLATES.roleLine) * dpr;
  y += Math.max(0, (h - PLATES.padY * 2 * dpr - sum) / 2);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  for (const l of lines) {
    const lh = (l.name ? PLATES.nameLine : PLATES.roleLine) * dpr;
    ctx.font = scaleFont(l.name ? PLATES.nameFont : PLATES.roleFont, dpr);
    ctx.fillStyle = l.color;
    ctx.fillText(l.text, Math.round(x), Math.round(y + lh * 0.8));
    y += lh;
  }
}

function newItem(): Item {
  return { c: null as unknown as Character, x: 0, cy: 0, d: 0, score: 0, speaking: false, quiet: false, key: false, want: Plate.none, got: Plate.none, lines: [], icon: null, color: '', w: 0, h: 0, x0: 0, y0: 0 };
}

const byScore = (a: Item, b: Item): number => b.score - a.score;

/** Табличка снизу: у тяжелораненого и спящего на кровати — на столько px мира ниже середины; 0 — над головой. */
function lowOf(c: Character): number {
  // Тащат к нам или вбок — снизу тащащий: табличка раненого над телом, чтобы его не закрыть.
  if (c.draggedBy && c.draggedBy.y > c.y + PLATES.below.haul) return 0;
  return c.downed ? PLATES.below.downed : bedOf(c) ? PLATES.below.bed : 0;
}

/** Низ того, что стоит над головой, px экрана: крупное тело (легионер) — выше, от подошв. */
function headTop(it: Item, s: number, dpr: number): number {
  const top = (PAWN.head.y - PAWN.head.r) * PAWN.scale;
  return it.cy + (PIXEL.footY + (top - PIXEL.footY) * bodySizeOf(it.c.faction, it.c.profession)) * s - PLATES.headGap * dpr;
}

/** Сторона значка: целое число px экрана на клетку, чтобы не мылило. */
function iconPx(dpr: number): number {
  return 11 * Math.max(1, Math.round(dpr));
}

const iconCache = new Map<string, HTMLCanvasElement>();
function iconSprite(icon: PlateIcon, color: string, size: number): HTMLCanvasElement {
  const key = icon + color + size;
  let cv = iconCache.get(key);
  if (!cv) {
    cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const g = cv.getContext('2d')!;
    const k = size / 11;
    g.fillStyle = color;
    PLATE_ICONS[icon].forEach((row, y) => {
      for (let x = 0; x < row.length; x++) if (row[x] === '#') g.fillRect(x * k, y * k, k, k);
    });
    iconCache.set(key, cv);
  }
  return cv;
}

/** Раскладка облачка: строки (перенос по словам), ширина и высота в px экрана. */
interface BubbleLayout {
  key: string;
  lines: string[];
  w: number;
  h: number;
  /** Отступ текста слева под значок рации. */
  icon: number;
}

const layoutCache = new Map<string, BubbleLayout>();

/** Перенос реплики по словам не шире RENDER.entity.bubble.maxWidth, не больше maxLines строк (кэш по тексту). */
function bubbleLayout(ctx: CanvasRenderingContext2D, text: string, kind: SpeechKind, dpr: number): BubbleLayout {
  const key = kind + dpr + text;
  let lay = layoutCache.get(key);
  if (lay) return lay;
  const B = RENDER.entity.bubble;
  const font = RENDER.entity.speechFont;
  const icon = kind === 'say' ? 0 : 13 * dpr;
  const max = B.maxWidth * dpr - icon;
  const lines: string[] = [];
  let cur = '';
  for (const word of text.split(' ')) {
    const next = cur ? `${cur} ${word}` : word;
    if (cur && textWidth(ctx, next, font, dpr) > max) {
      lines.push(cur);
      cur = word;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  if (lines.length > B.maxLines) {
    lines.length = B.maxLines;
    lines[B.maxLines - 1] += '…';
  }
  let w = 0;
  for (const l of lines) w = Math.max(w, textWidth(ctx, l, font, dpr));
  w += icon + B.pad * 2 * dpr + 4 * dpr;
  const tag = kind === 'dispatch' ? 9 * dpr : 0;
  const h = lines.length * B.lineH * dpr + B.pad * 2 * dpr + tag;
  lay = { key, lines, w, h, icon };
  if (layoutCache.size > 600) layoutCache.clear();
  layoutCache.set(key, lay);
  return lay;
}

/**
 * Облачко над головой: обычное — тёмное; рация — зелёное с рамкой и значком рации; Надзор — синее с биркой
 * «НАДЗОР». bottom — нижний край (хвостик смотрит на голову).
 */
function drawBubble(ctx: CanvasRenderingContext2D, lay: BubbleLayout, kind: SpeechKind, x: number, bottom: number, dpr: number): void {
  const w = Math.round(lay.w);
  const h = Math.round(lay.h);
  const cv = bubbleStamps.get(lay.key, w, h + RENDER.entity.bubble.tail * dpr, (g) => paintBubble(g, lay, kind, w, h, dpr));
  ctx.drawImage(cv, Math.round(x - lay.w / 2), Math.round(bottom - lay.h));
}

const bubbleStamps = new StampCache(200);

/** Реплика ниоткуда — из окна (world/StreetSceneView): облачко хвостиком к точке (x, bottom), px экрана. */
export function drawSpeech(ctx: CanvasRenderingContext2D, text: string, x: number, bottom: number, dpr: number): void {
  drawBubble(ctx, bubbleLayout(ctx, text, 'say', dpr), 'say', x, bottom, dpr);
}

function paintBubble(ctx: CanvasRenderingContext2D, lay: BubbleLayout, kind: SpeechKind, w: number, h: number, dpr: number): void {
  const E = RENDER.entity;
  const B = E.bubble;
  const st = kind === 'radio' ? B.radio : kind === 'dispatch' ? B.dispatch : null;
  const x = w / 2;
  const t = B.tail * dpr;
  ctx.fillStyle = st ? st.bg : E.speechBg;
  ctx.fillRect(0, 0, w, h);
  // Хвостик к голове.
  ctx.beginPath();
  ctx.moveTo(x - t, h);
  ctx.lineTo(x, h + t);
  ctx.lineTo(x + t, h);
  ctx.closePath();
  ctx.fill();
  let ty = 0;
  if (st) {
    ctx.strokeStyle = st.rim;
    ctx.lineWidth = Math.max(1, dpr);
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
    if (kind === 'dispatch') {
      // Бирка «НАДЗОР» в верхнем левом углу.
      const D = B.dispatch;
      ctx.font = scaleFont(D.tagFont, dpr);
      const tw = ctx.measureText(D.tag).width + 6 * dpr;
      ctx.fillStyle = D.tagBg;
      ctx.fillRect(0, 0, tw, 9 * dpr);
      ctx.fillStyle = D.tagText;
      ctx.textAlign = 'left';
      ctx.fillText(D.tag, 3 * dpr, 7.5 * dpr);
      ty += 9 * dpr;
    }
    drawRadioIcon(ctx, B.pad * dpr + 1 * dpr, ty + B.pad * dpr + 1 * dpr, dpr, st.icon);
  }
  ctx.font = scaleFont(E.speechFont, dpr);
  ctx.fillStyle = st ? st.text : E.speechText;
  ctx.textAlign = st ? 'left' : 'center';
  const tx = st ? lay.icon + B.pad * dpr + 2 * dpr : x;
  for (let i = 0; i < lay.lines.length; i++) {
    ctx.fillText(lay.lines[i], tx, ty + B.pad * dpr + (i + 1) * B.lineH * dpr - 3 * dpr);
  }
}

/** Значок рации: корпус, антенна, две дуги сигнала. */
function drawRadioIcon(ctx: CanvasRenderingContext2D, x: number, y: number, dpr: number, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(x, y + 3 * dpr, 5 * dpr, 7 * dpr);
  ctx.fillRect(x + 1 * dpr, y, 1 * dpr, 3 * dpr);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, dpr);
  ctx.beginPath();
  ctx.arc(x + 6 * dpr, y + 3 * dpr, 2.5 * dpr, -0.9, 0.9);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x + 6 * dpr, y + 3 * dpr, 4.5 * dpr, -0.9, 0.9);
  ctx.stroke();
}

/** Строка подробностей под курсором и её цвет (null — обычный). */
interface DetailLine {
  text: string;
  color: string | null;
}
const noDetails: DetailLine[] = [];

/** Подробности под курсором: CID (у жителей), семья (банда — уже в строке звания); характер и настроение; отношение к игроку. */
function plateDetails(c: Character, host: PlateHost, gang: boolean, viewer: Character | null): DetailLine[] {
  const { relations: rel, senses, families } = host;
  if (c.downed) return noDetails;
  // Номер CID видят только власти (проверяют его); горожанину чужой номер ни к чему.
  const cid = viewer && FACTIONS[viewer.faction].authority && (c.faction === 'citizen' || c.faction === 'cwu' || c.disguised) ? (c.passport ? `паспорт № ${c.passport.no}` : 'без паспорта') : '';
  const fam = !c.disguised ? families?.of(c) ?? null : null;
  const extra = !gang && fam ? familyTitle(fam.surname) : '';
  const out: DetailLine[] = [];
  const head = cid && extra ? `${cid} · ${extra}` : cid || extra;
  if (head) out.push({ text: head, color: null });
  // Страх (Senses): испуган или в панике — видно по поведению.
  const fear = senses?.enabled ? senses.tier(c) : 0;
  if (fear >= 2) out.push({ text: fear === 3 ? 'в панике' : 'напуган', color: fear === 3 ? '#ff8a78' : '#f0c070' });
  if (rel?.enabled && !c.isPlayer) {
    const i = rel.info(c, viewer);
    // Характер словами и настроение (причина — самая сильная мысль).
    const feel = i.because ? `${i.moodName} — ${i.because}` : i.moodName;
    out.push({ text: i.tags ? `${i.tags} · ${feel}` : feel, color: i.moodColor });
    // Как относится к вам: знакомый, приятель, недруг… и что помнит.
    if (viewer && !viewer.disguised && (i.tier !== 'stranger' || i.kin)) {
      const tier = i.kin ? RELATIONS.tiers.kin : RELATIONS.tiers[i.tier];
      const color = i.tier === 'friend' || i.tier === 'close' ? '#9ad88c' : i.tier === 'rival' || i.tier === 'enemy' ? '#ff8a78' : null;
      out.push({ text: `к вам: ${tier} ${i.opinion > 0 ? '+' : ''}${i.opinion}${i.memory ? ` · ${i.memory}` : ''}`, color });
    }
  }
  return out;
}

const widthCache = new Map<string, number>();
/** Ширина текста (кэш по шрифту и строке: в толпе одни и те же имена и роли каждый кадр). */
function textWidth(ctx: CanvasRenderingContext2D, text: string, font: string, dpr: number): number {
  const key = font + dpr + text;
  let w = widthCache.get(key);
  if (w === undefined) {
    if (widthCache.size > 4000) widthCache.clear();
    ctx.font = scaleFont(font, dpr);
    w = ctx.measureText(text).width;
    widthCache.set(key, w);
  }
  return w;
}

const fontCache = new Map<string, string>();
/** «600 11px Font» → с учётом devicePixelRatio. */
function scaleFont(font: string, dpr: number): string {
  const key = font + dpr;
  let f = fontCache.get(key);
  if (!f) {
    f = font.replace(/(\d+(?:\.\d+)?)px/, (_, n) => `${(Number(n) * dpr).toFixed(1)}px`);
    fontCache.set(key, f);
  }
  return f;
}
