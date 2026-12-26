import type { GameMap, Level, Rect } from '../world/GameMap';
import type { Character } from '../entities/Character';
import type { EntityManager } from '../entities/EntityManager';
import type { WarSystem } from '../systems/WarSystem';
import type { EconomySystem } from '../systems/EconomySystem';
import type { Housing } from '../systems/Housing';
import type { GangSystem } from '../systems/Gangs';
import type { Fence } from '../systems/Fence';
import type { InsurgencySystem } from '../systems/InsurgencySystem';
import { MINIMAP } from '../config/minimap';
import { CITY_MAP, type PlaceKind } from '../config/cityMap';
import { FIRST_STEPS } from '../config/firstSteps';
import { SECTORS } from '../config/sectors';
import { RENDER } from '../config/render';
import { FACTIONS } from '../config/factions';
import { computeBuildings, type Buildings } from '../world/buildings';
import { paintCityPlan, paintInside } from '../world/cityPlan';
import { cityPlaces, quarterLabels, streetLabels, type MapLabel, type MapPlace } from '../world/mapPlaces';
import { RouteField } from '../world/mapRoute';
import { placeBadge } from './mapIcons';
import { MapSide, type SideMark } from './MapSide';

export interface MapViewHost {
  readonly map: GameMap;
  readonly player: Character;
  readonly entities: EntityManager;
  readonly war: WarSystem;
  readonly economy: EconomySystem;
  readonly insurgency: InsurgencySystem;
  /** Жильё: свой дом игрока (или явка подпольщика) — кружок на карте. */
  readonly housing?: Housing;
  /** Ночлег бездомного игрока; обокрали ли его дома — тогда видно, где скупщик (docs/households.md). */
  readonly camp?: { x: number; y: number } | null;
  readonly robbed?: boolean;
  /** Банды: районы цветом, общаги; барыга — чёрный рынок. */
  readonly gangs?: GangSystem;
  readonly fence?: Fence;
  /** Тюрьма Протектората: маркер у ворот (мигает, пока армия идёт выручать своих). */
  readonly prison?: PrisonSystem | null;
  readonly law?: LawSystem;
  /** Операции ВС: место, оцепление, засевший, группа реагирования (видят силовики). */
  readonly response?: Response | null;
  /** Поиск по карте вероятностей и посты перекрытия (видят силовики). */
  readonly search?: Search | null;
  /** Сектора улиц: накал участков (видят все). */
  readonly sectors?: Sectors | null;
  /** Штаб розыска: закрытые районы (видят все), посты и офицеры (силовикам — все, остальным — что рядом). */
  readonly hq?: Headquarters | null;
  /** Куда идти по делу из бара (systems/TavernJobs). */
  readonly jobMark?: { x: number; y: number; label?: string } | null;
  /** Куда идти по первым шагам новичка (systems/FirstSteps). */
  readonly stepMark?: { x: number; y: number; label?: string } | null;
  /** Доски поручений (видят те, кто их берёт: граждане и ТС). */
  readonly boards?: readonly { stand: { x: number; y: number } }[];
}

import type { PrisonSystem } from '../systems/Prison';
import type { LawSystem } from '../systems/LawSystem';
import type { Response } from '../systems/Response';
import type { Search } from '../systems/Search';
import type { Sectors } from '../systems/Sectors';
import type { Headquarters } from '../systems/Headquarters';
import { HQ } from '../config/headquarters';
import { T } from '../world/tiles';
const C = MINIMAP.colors;
const FONT = '"Segoe UI", Roboto, Arial, sans-serif';

import { GANG_LAND } from '../config/gangWar';

/** Место на карте сейчас: постоянное (world/mapPlaces) или по делам игрока и города, с подписью состояния. */
export interface LivePlace extends MapPlace {
  /** «сейчас выдают», «идёт бой» — в подсказке и списке. */
  state?: string;
  /** Бледный значок (закрыто). */
  dim?: boolean;
  /** Мигающее кольцо. */
  ring?: string;
}

/** Метка игрока; name — если поставлена на место. */
export interface MapMark {
  x: number;
  y: number;
  level: Level;
  name?: string;
}

/** Как лежит вид на холсте: левый верхний угол (тайлы) и px на тайл. */
interface MapFrame {
  x0: number;
  y0: number;
  k: number;
  w: number;
  h: number;
  level: Level;
}

type Rect4 = readonly [number, number, number, number];

/**
 * Мини-карта (правый верхний угол) и большая карта (M). Город — план с крышами, водой и рельефом (world/cityPlan.ts),
 * места — значками (world/mapPlaces.ts, ui/mapIcons.ts), сбоку — список, куда идти (ui/MapSide.ts); от игрока до метки —
 * дорога по улицам (world/mapRoute.ts). Канализация открывается по мере исследования (повстанцам — сразу), люки, лагерь и
 * блиндажи видны тем, кто о них знает. Поверх — события: бои на КПП, накал улиц, закрытые районы, операции ВС, свои.
 */
export class MapView {
  private readonly mini: HTMLCanvasElement;
  private readonly big: HTMLElement;
  private readonly box: HTMLElement;
  private readonly bigCanvas: HTMLCanvasElement;
  private readonly tip: HTMLElement;
  private readonly side: MapSide;
  private map: GameMap | null = null;
  /** Картинка уровня и сколько в ней пикселей на тайл. */
  private readonly base = new Map<Level, HTMLCanvasElement>();
  private sewerFull: Uint8ClampedArray | null = null;
  private sewerImg: ImageData | null = null;
  /** Исследованные тайлы канализации (для сохранения). */
  explored: Uint8Array = new Uint8Array(0);
  /** Найденные люки (id). */
  readonly hatches = new Set<number>();
  /** Районы банд — слой поверх плана (тайл в пиксель), для какой версии земли он закрашен и чей район. */
  private turf: { canvas: HTMLCanvasElement; version: number; of: GangSystem; owners: Map<number, { name: string; color: string }[]> } | null = null;
  /** Слой секторов улиц: жёлтые и оранжевые — ровно, красные и багровые мигают; перерисован для version. */
  private heatLayer: { calm: HTMLCanvasElement; hot: HTMLCanvasElement; anyHot: boolean; version: number; of: Sectors } | null = null;
  /** Чей участок каждый тайл города (считается один раз) и слой районов, закрытых штабом. */
  private tileSectors: { of: Sectors; ids: Int16Array; house: Uint8Array } | null = null;
  private districtLayer: { canvas: HTMLCanvasElement; version: number; of: Headquarters } | null = null;
  /** Дома плана; дом игрока без крыши. */
  private houses: Buildings | null = null;
  /** Ширина города, тайлы: глухая стена за водохранилищем, до канализации, — не город. */
  private cityW = 0;
  /** Схема канализации нарисована открытой целиком (повстанцу). */
  private sewerOpen = false;
  private inside: { id: number; canvas: HTMLCanvasElement } | null = null;
  private fixed: MapPlace[] = [];
  private places: LivePlace[] = [];
  private quarters: MapLabel[] = [];
  private streets: MapLabel[] = [];
  private placesIn = 0;
  private time = 0;
  /** Метка игрока (мир, px) и её уровень; null — нет. */
  marker: MapMark | null = null;
  /** Дошёл до метки (UI пишет в журнал). */
  onArrive: (() => void) | null = null;
  /** Дорога до метки: поле — одно на метку, путь — на тайл игрока. */
  private route: { mark: MapMark; field: RouteField | null; at: number; path: { points: Float32Array; length: number } | null } | null = null;
  /** Большая карта: px на тайл и центр вида (тайлы); NaN — ещё не открывали или по игроку. */
  private k = NaN;
  private kMin = 1;
  private cx = NaN;
  private cy = NaN;
  /** Куда плавно летит вид (выбрали место в списке). */
  private fly: { cx: number; cy: number; k: number } | null = null;
  /** Уровень на большой карте: null — тот, где игрок. */
  private shownLevel: Level | null = null;
  /** Как нарисована большая карта в последний раз (для мыши). */
  private view: MapFrame | null = null;
  private drag: { sx: number; sy: number; cx: number; cy: number; moved: boolean } | null = null;
  /** Курсор над большой картой (CSS px холста) и значки, которые на ней видны. */
  private hover: { x: number; y: number } | null = null;
  private shown: { p: LivePlace; x: number; y: number; r: number }[] = [];
  private picked: string | null = null;
  private tipText = '';
  private readonly widths = new Map<string, number>();

  constructor(parent: HTMLElement) {
    this.mini = document.createElement('canvas');
    this.mini.className = 'minimap';
    parent.appendChild(this.mini);
    this.big = document.createElement('div');
    this.big.className = 'bigmap';
    this.big.hidden = true;
    this.big.innerHTML = `<div class="bigmap-box panel">
      <div class="bigmap-head">
        <b data-title>ВЕРХНЕРЕЧЬЕ</b>
        <span class="bigmap-levels" data-levels><button data-level="city">Город</button><button data-level="sewer">Канализация</button></span>
        <span class="bigmap-hint">колесо — масштаб · тянуть — сдвиг · ЛКМ — метка и дорога · ПКМ — снять · M / Esc — закрыть</span>
        <button class="bigmap-me" data-me title="Показать, где я">Где я</button>
        <button class="bigmap-list" data-list>Места</button>
        <button class="bigmap-close" data-close aria-label="Закрыть карту">✕</button>
      </div>
      <div class="bigmap-body"><div class="bigmap-view"><canvas></canvas><div class="bigmap-tip" hidden></div></div></div>
    </div>`;
    this.box = this.big.querySelector('.bigmap-box')!;
    this.bigCanvas = this.big.querySelector('canvas')!;
    this.tip = this.big.querySelector('.bigmap-tip')!;
    this.side = new MapSide(this.big.querySelector('.bigmap-body')!, {
      pick: (p) => this.pickPlace(p),
      go: (m) => this.goTo({ x: m.x, y: m.y, level: 'city', name: m.name }),
      clear: () => (this.marker = null),
    });
    parent.appendChild(this.big);
    this.big.addEventListener('click', (e) => e.target === this.big && this.toggleBig(false));
    this.big.querySelector('[data-close]')!.addEventListener('click', () => this.toggleBig(false));
    this.big.querySelector('[data-list]')!.addEventListener('click', () => this.box.classList.toggle('side-open'));
    this.big.querySelector('[data-me]')!.addEventListener('click', () => {
      const p = this.player;
      if (!p || !this.map) return;
      this.shownLevel = null;
      this.flyTo(p.x, p.y);
    });
    for (const b of this.big.querySelectorAll<HTMLElement>('[data-level]')) {
      b.addEventListener('click', () => {
        this.shownLevel = b.dataset.level as Level;
        this.fly = null;
        this.cx = this.cy = NaN;
      });
    }
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.bigOpen) this.toggleBig(false);
    });
    this.bindMouse();
  }

  get bigOpen(): boolean {
    return !this.big.hidden;
  }

  toggleBig(open = !this.bigOpen): void {
    this.big.hidden = !open;
    // Открыли — вид вокруг себя (при том же масштабе), на своём уровне.
    if (open) {
      this.cx = this.cy = NaN;
      this.shownLevel = null;
      this.picked = null;
      this.placesIn = 0;
      this.box.classList.remove('side-open');
    }
    this.fly = null;
    this.drag = null;
    this.hover = null;
  }

  /** Поставить метку на место; дорога посчитается сама. */
  private goTo(m: MapMark): void {
    this.marker = m;
    this.flyTo(m.x, m.y);
    this.box.classList.remove('side-open');
  }

  private pickPlace(p: LivePlace): void {
    this.picked = p.id;
    this.goTo({ x: p.gx, y: p.gy, level: 'city', name: p.name });
  }

  private flyTo(x: number, y: number): void {
    const ts = this.map!.tileSize;
    // Другой уровень — без перелёта: сразу там.
    const level = this.map!.levelAt(x, y);
    if (this.view && this.view.level !== level) {
      this.shownLevel = level;
      this.cx = x / ts;
      this.cy = y / ts;
    }
    this.fly = { cx: x / ts, cy: y / ts, k: Math.max(Number.isNaN(this.k) ? 0 : this.k, CITY_MAP.view.flyTo) };
  }

  /**
   * Большая карта, мышь и пальцы: колесо или щипок — масштаб к точке, тянуть — сдвиг, клик (касание) —
   * метка; ПКМ или касание по своей метке — снять.
   */
  private bindMouse(): void {
    const B = MINIMAP.big;
    const V = CITY_MAP.view;
    const cv = this.bigCanvas;
    cv.style.touchAction = 'none';
    const local = (x: number, y: number) => {
      const r = cv.getBoundingClientRect();
      return { x: x - r.left, y: y - r.top, w: r.width, h: r.height };
    };
    const tileAt = (x: number, y: number) => {
      const v = this.view!;
      const l = local(x, y);
      return { x: v.x0 + l.x / v.k, y: v.y0 + l.y / v.k };
    };
    /** Новый масштаб k, точка мира под (x, y) экрана остаётся на месте. */
    const zoomAt = (k: number, x: number, y: number, at = tileAt(x, y)) => {
      if (!this.view) return;
      this.fly = null;
      this.k = Math.max(this.kMin, Math.min(V.maxScale, k));
      const l = local(x, y);
      this.cx = at.x + (l.w / 2 - l.x) / this.k;
      this.cy = at.y + (l.h / 2 - l.y) / this.k;
    };
    cv.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (this.view) zoomAt(this.k * (e.deltaY < 0 ? V.step : 1 / V.step), e.clientX, e.clientY);
      },
      { passive: false },
    );
    const pts = new Map<number, { x: number; y: number }>();
    let pinch: { d0: number; k0: number; at: { x: number; y: number } } | null = null;
    const mid = () => {
      const [a, b] = [...pts.values()];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
    };
    cv.addEventListener('pointerdown', (e) => {
      if ((e.pointerType === 'mouse' && e.button !== 0) || !this.view) return;
      cv.setPointerCapture(e.pointerId);
      this.fly = null;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) {
        this.drag = { sx: e.clientX, sy: e.clientY, cx: this.cx, cy: this.cy, moved: false };
      } else if (pts.size === 2) {
        // Второй палец — щипок: масштаб к середине между пальцами, метку не ставим.
        const m = mid();
        pinch = { d0: Math.max(1, m.d), k0: this.k, at: tileAt(m.x, m.y) };
        if (this.drag) this.drag.moved = true;
      }
    });
    cv.addEventListener('pointerleave', () => (this.hover = null));
    cv.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') this.hover = local(e.clientX, e.clientY);
      if (!pts.has(e.pointerId) || !this.view) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pts.size >= 2) {
        const m = mid();
        zoomAt(pinch.k0 * (m.d / pinch.d0), m.x, m.y, pinch.at);
        return;
      }
      const d = this.drag;
      if (!d) return;
      const dx = e.clientX - d.sx;
      const dy = e.clientY - d.sy;
      if (!d.moved && Math.hypot(dx, dy) < (e.pointerType === 'mouse' ? B.drag : B.dragTouch)) return;
      d.moved = true;
      this.cx = d.cx - dx / this.view.k;
      this.cy = d.cy - dy / this.view.k;
    });
    const up = (e: PointerEvent) => {
      if (!pts.delete(e.pointerId)) return;
      if (pinch) {
        if (pts.size < 2) pinch = null;
        if (pts.size === 0) this.drag = null;
        return;
      }
      const d = this.drag;
      this.drag = null;
      if (!d || d.moved || e.type !== 'pointerup' || !this.view || !this.map) return;
      const t = tileAt(e.clientX, e.clientY);
      const ts = this.map.tileSize;
      // Касание по своей метке — снять (на телефоне нет ПКМ).
      const m = this.marker;
      if (e.pointerType !== 'mouse' && m && m.level === this.view.level && Math.hypot(m.x / ts - t.x, m.y / ts - t.y) * this.view.k < B.unpin) {
        this.marker = null;
        return;
      }
      // Попали в значок — метка у входа в это место.
      const l = local(e.clientX, e.clientY);
      const p = this.placeAt(l.x, l.y);
      this.picked = p?.id ?? null;
      this.marker = p ? { x: p.gx, y: p.gy, level: this.view.level, name: p.name } : { x: t.x * ts, y: t.y * ts, level: this.view.level };
    };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.marker = null;
    });
  }

  /** Значок под точкой холста; их два — ближний. */
  private placeAt(x: number, y: number): LivePlace | null {
    let best: LivePlace | null = null;
    let bd = Infinity;
    for (const s of this.shown) {
      const d = Math.hypot(s.x - x, s.y - y);
      if (d < s.r + 3 && d < bd) [best, bd] = [s.p, d];
    }
    return best;
  }

  /** Сбросить знания (новая карта) и при необходимости восстановить из сохранения. */
  reset(map: GameMap, explored?: Uint8Array | null, hatches?: number[]): void {
    this.map = map;
    this.marker = null;
    this.route = null;
    this.fly = null;
    this.k = this.cx = this.cy = NaN;
    this.explored = explored && explored.length === map.width * map.height ? explored : new Uint8Array(map.width * map.height);
    this.hatches.clear();
    for (const h of hatches ?? []) this.hatches.add(h);
    this.buildBase(map);
  }

  private levelRect(level: Level): Rect {
    const map = this.map!;
    const b = map.levelBounds(level);
    const ts = map.tileSize;
    return { x: b.x / ts, y: b.y / ts, w: level === 'city' ? this.cityW : b.w / ts, h: b.h / ts };
  }

  private buildBase(map: GameMap): void {
    this.base.clear();
    this.turf = null;
    this.heatLayer = null;
    this.districtLayer = null;
    this.tileSectors = null;
    this.sewerFull = null;
    this.sewerImg = null;
    this.inside = null;
    const canvasOf = (img: ImageData): HTMLCanvasElement => {
      const cv = document.createElement('canvas');
      cv.width = img.width;
      cv.height = img.height;
      cv.getContext('2d')!.putImageData(img, 0, 0);
      return cv;
    };
    this.cityW = map.levelBounds('city').w / map.tileSize;
    const blank = (x: number) => {
      for (let y = 0; y < map.height; y++) {
        const t = map.tiles[y * map.width + x];
        if (t !== T.WALL && t !== T.SEWER_WALL) return false;
      }
      return true;
    };
    if (map.underground) while (this.cityW > 1 && blank(this.cityW - 1)) this.cityW--;
    const city = this.levelRect('city');
    this.houses = computeBuildings(map);
    const plan = paintCityPlan(map, this.houses, city);
    this.base.set('city', canvasOf(new ImageData(plan.data as Uint8ClampedArray<ArrayBuffer>, plan.w, plan.h)));
    this.fixed = cityPlaces(map);
    this.places = this.fixed;
    this.placesIn = 0;
    this.quarters = quarterLabels(map, city.w);
    this.streets = streetLabels(map, city.w);
    if (!map.underground) return;
    const r = this.levelRect('sewer');
    const full = new Uint8ClampedArray(r.w * r.h * 4);
    for (let y = 0; y < r.h; y++) {
      for (let x = 0; x < r.w; x++) {
        const [cr, cg, cb] = MINIMAP.tiles[map.tiles[(r.y + y) * map.width + r.x + x]] ?? MINIMAP.tiles[T.SEWER_WALL];
        full.set([cr, cg, cb, 255], (y * r.w + x) * 4);
      }
    }
    this.sewerFull = full;
    this.sewerImg = new ImageData(r.w, r.h);
    for (let i = 3; i < full.length; i += 4) this.sewerImg.data[i] = 255;
    this.paintExplored(r, 0, 0, r.w, r.h);
    this.base.set('sewer', canvasOf(this.sewerImg));
  }

  /** Районы банд: кварталы цветом хозяина, по границе — плотнее; у общаги гуще, взятые — бледнее. */
  private paintTurfs(gangs: GangSystem): void {
    const map = this.map!;
    const r = this.levelRect('city');
    const M = MINIMAP.turf;
    const canvas = this.turf?.canvas ?? document.createElement('canvas');
    if (canvas.width !== r.w || canvas.height !== r.h) {
      canvas.width = r.w;
      canvas.height = r.h;
    }
    const owners = new Map<number, { name: string; color: string }[]>();
    const tint: ([number, number, number, number] | undefined)[] = [];
    for (const g of gangs.gangs) {
      const c = g.def.color;
      const held = gangs.land.held(g, 'quarter').map((p) => p.zone);
      for (const id of new Set([...g.turf, ...held])) {
        const list = owners.get(id) ?? [];
        list.push({ name: g.def.name, color: c });
        owners.set(id, list);
        tint[id] = [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16), g.turf.has(id) ? 1 : GANG_LAND.mapAlpha];
      }
    }
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(r.w, r.h);
    /** Зона тайла; глухая стена вне домов — край карты, она ничья (в сетке там номер первого квартала). */
    const zone = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= r.w || y >= r.h) return -1;
      const i = (r.y + y) * map.width + r.x + x;
      return map.tiles[i] === T.WALL && (this.houses?.of[i] ?? 0) < 0 ? -1 : map.zoneGrid[i];
    };
    for (let y = 0; y < r.h; y++) {
      for (let x = 0; x < r.w; x++) {
        const c = tint[zone(x, y)];
        if (!c) continue;
        const same = (nx: number, ny: number) => tint[zone(nx, ny)]?.[0] === c[0] && tint[zone(nx, ny)]?.[1] === c[1];
        const edge = !same(x - 1, y) || !same(x + 1, y) || !same(x, y - 1) || !same(x, y + 1);
        img.data.set([c[0], c[1], c[2], 255 * (edge ? M.edge : M.fill) * c[3]], (y * r.w + x) * 4);
      }
    }
    ctx.putImageData(img, 0, 0);
    this.turf = { canvas, version: gangs.land.version, of: gangs, owners };
  }

  /** Перенести исследованные тайлы канализации из полной схемы в видимую. */
  private paintExplored(r: Rect, x0: number, y0: number, w: number, h: number): void {
    const map = this.map!;
    const img = this.sewerImg!;
    const full = this.sewerFull!;
    const all = (this.sewerOpen = this.knowsSewer());
    for (let y = Math.max(0, y0); y < Math.min(r.h, y0 + h); y++) {
      for (let x = Math.max(0, x0); x < Math.min(r.w, x0 + w); x++) {
        const known = all || this.explored[(r.y + y) * map.width + r.x + x];
        const i = (y * r.w + x) * 4;
        img.data[i] = known ? full[i] : 6;
        img.data[i + 1] = known ? full[i + 1] : 7;
        img.data[i + 2] = known ? full[i + 2] : 8;
      }
    }
  }

  private player: Character | null = null;
  private knowsSewer(): boolean {
    return this.player?.faction === 'rebel';
  }

  update(host: MapViewHost, dt: number): void {
    this.time += dt;
    const { map, player } = host;
    if (map !== this.map) this.reset(map);
    const gangs = host.gangs;
    if (gangs?.gangs.length && (this.turf?.of !== gangs || this.turf.version !== gangs.land.version)) this.paintTurfs(gangs);
    this.player = player;
    // Роль могли сменить у той же пешки — сверяемся с тем, что нарисовано.
    if (this.sewerOpen !== this.knowsSewer() && map.underground) this.redrawSewer();
    const ts = map.tileSize;
    const level = map.levelAt(player.x, player.y);
    // Исследование канализации и поиск люков.
    if (level === 'sewer' && map.underground) this.explore(player.x / ts, player.y / ts);
    for (const h of map.hatches) {
      const p = level === 'sewer' ? h.sewer : h.city;
      if (Math.hypot(p.x - player.x, p.y - player.y) < MINIMAP.discoverHatch) this.hatches.add(h.id);
    }
    const m = this.marker;
    if (m && m.level === level && Math.hypot(m.x - player.x, m.y - player.y) < MINIMAP.waypoint.reach) {
      this.marker = null;
      this.picked = null;
      this.onArrive?.();
    }
    // Состояние мест и список — пару раз в секунду: на каждый кадр незачем.
    // Поставили или сняли метку — сразу.
    this.placesIn = (this.route?.mark ?? null) === this.marker ? this.placesIn - dt : 0;
    const fresh = this.placesIn <= 0;
    if (fresh) {
      this.placesIn = CITY_MAP.view.wait;
      this.places = this.livePlaces(host);
    }
    this.updateRoute(level);
    this.drawMini(host, level);
    if (!this.bigOpen) return;
    if (fresh) this.refreshSide(host, level);
    this.drawBig(host, level, dt);
  }

  /** Дорога до метки: новая метка — новое поле, игрок сменил тайл — новый путь по тому же полю. */
  private updateRoute(level: Level): void {
    const m = this.marker;
    if (!m) {
      this.route = null;
      return;
    }
    const map = this.map!;
    const ts = map.tileSize;
    if (this.route?.mark !== m) {
      this.route = { mark: m, field: m.level === 'city' ? new RouteField(map, this.levelRect('city'), m.x / ts, m.y / ts) : null, at: -1, path: null };
    }
    const R = this.route;
    const p = this.player!;
    const at = level === m.level ? Math.floor(p.y / ts) * map.width + Math.floor(p.x / ts) : -2;
    if (!R.field || at === R.at) return;
    R.at = at;
    R.path = at < 0 ? null : R.field.from(p.x / ts, p.y / ts);
  }

  /** Места сейчас: постоянные с их состоянием и то, что знает этот игрок (дом, люки, лагерь, барыга). */
  private livePlaces(host: MapViewHost): LivePlace[] {
    const { player, war, economy, map } = host;
    const W = MINIMAP.words;
    const out: LivePlace[] = [];
    const add = (id: string, kind: PlaceKind, name: string, at: { x: number; y: number }, more: Partial<LivePlace> = {}): void => {
      out.push({ id, kind, name, x: at.x, y: at.y, gx: at.x, gy: at.y, ...more });
    };
    for (const p of this.fixed) {
      if (p.kind === 'ration') out.push({ ...p, state: economy.open ? W.rationOpen : W.rationClosed, dim: !economy.open });
      else if (p.kind === 'prison') {
        // Идти — к воротам, а не в середину здания; армия выручает своих — мигает.
        const g = host.law?.prisonGate;
        out.push({ ...p, gx: g?.x ?? p.gx, gy: g?.y ?? p.gy, ...(host.prison?.rescue ? { state: W.prisonRaid, ring: C.alarm } : null) });
      } else out.push(p);
    }
    for (const f of war.fronts) {
      const bad = !!f.capture || f.held > 0;
      const fight = war.active(f);
      add(`kpp${f.index}`, 'kpp', f.name.replace(/^Пограничный /, ''), f.innerGate, {
        color: bad ? C.capture : fight ? C.fight : undefined,
        state: f.capture ? W.kppCapture : f.held > 0 ? W.kppHeld : fight ? W.kppFight : W.kppCalm,
        ring: f.capture ? C.capture : fight ? C.fight : undefined,
      });
    }
    const home = host.housing?.of(player);
    if (home) add('home', 'home', home.stash ? W.stash : W.home, home.at, home.stash ? { color: C.base } : {});
    else if (host.camp) add('camp', 'camp', W.camp, host.camp);
    (host.gangs?.gangs ?? []).forEach((g, i) => add(`gang${i}`, 'gang', g.def.name, g.hq, { color: g.def.color }));
    const fence = host.fence?.counter;
    if (fence && (host.robbed || player.faction === 'rebel' || player.gang >= 0 || player.profession === 'thief' || player.profession === 'bandit')) add('market', 'market', W.market, fence);
    (host.boards ?? []).forEach((b, i) => add(`board${i}`, 'board', W.board, b.stand));
    for (const h of map.hatches) if (player.profession === 'partisan' || player.profession === 'spec_agent' || this.hatches.has(h.id)) add(`hatch${h.id}`, 'hatch', W.hatch, h.city);
    if (player.faction === 'rebel') {
      const ts = map.tileSize;
      map.poisOf('rebel_camp').forEach((p, i) => add(`rebels${i}`, 'rebels', W.rebels, { x: (p.x + 0.5) * ts, y: (p.y + 0.5) * ts }));
      war.dugouts.list.forEach((d, i) => add(`dugout${i}`, 'dugout', W.dugout, d, d.broken ? { color: C.dugoutRuined, dim: true, state: W.dugoutRuined } : {}));
    }
    return out;
  }

  /** Список мест, метка и цели — сбоку от карты. */
  private refreshSide(host: MapViewHost, level: Level): void {
    const marks: SideMark[] = [];
    if (host.jobMark) marks.push({ x: host.jobMark.x, y: host.jobMark.y, name: host.jobMark.label ?? MINIMAP.words.job, color: MINIMAP.waypoint.job });
    if (host.stepMark) marks.push({ x: host.stepMark.x, y: host.stepMark.y, name: host.stepMark.label ?? MINIMAP.words.step, color: FIRST_STEPS.color });
    const p = host.player;
    const m = this.marker;
    this.side.update({
      places: this.places,
      marks,
      from: level === 'city' ? { x: p.x, y: p.y } : null,
      metre: host.map.tileSize / RENDER.frontMarker.metersPerTile,
      picked: this.picked,
      target: m ? { name: m.name ?? MINIMAP.words.mark, metres: this.metresTo(m), known: !!this.route?.path } : null,
      authority: FACTIONS[p.faction].authority,
      rebel: p.faction === 'rebel',
    });
    const seen = !!host.map.underground && (this.knowsSewer() || level === 'sewer' || this.hatches.size > 0);
    (this.big.querySelector('[data-levels]') as HTMLElement).hidden = !seen;
  }

  /** Метров до метки: по дороге, если она есть, иначе по прямой; null — на другом уровне. */
  private metresTo(m: MapMark): number | null {
    const p = this.player!;
    const ts = this.map!.tileSize;
    if (this.map!.levelAt(p.x, p.y) !== m.level) return null;
    return Math.round((this.route?.path?.length ?? Math.hypot(m.x - p.x, m.y - p.y) / ts) * RENDER.frontMarker.metersPerTile);
  }

  private redrawSewer(): void {
    const r = this.levelRect('sewer');
    this.paintExplored(r, 0, 0, r.w, r.h);
    this.base.get('sewer')?.getContext('2d')!.putImageData(this.sewerImg!, 0, 0);
  }

  private explore(tx: number, ty: number): void {
    const map = this.map!;
    const r = this.levelRect('sewer');
    const R = MINIMAP.exploreRadius;
    let changed = false;
    for (let y = Math.floor(ty - R); y <= ty + R; y++) {
      for (let x = Math.floor(tx - R); x <= tx + R; x++) {
        if (x < r.x || y < r.y || x >= r.x + r.w || y >= r.y + r.h || (x - tx) ** 2 + (y - ty) ** 2 > R * R) continue;
        const i = y * map.width + x;
        if (!this.explored[i]) {
          this.explored[i] = 1;
          changed = true;
        }
      }
    }
    if (!changed || this.knowsSewer()) return;
    const x0 = Math.floor(tx - R) - r.x;
    const y0 = Math.floor(ty - R) - r.y;
    this.paintExplored(r, x0, y0, 2 * R + 2, 2 * R + 2);
    this.base.get('sewer')!.getContext('2d')!.putImageData(this.sewerImg!, 0, 0, Math.max(0, x0), Math.max(0, y0), 2 * R + 2, 2 * R + 2);
  }

  private fit(canvas: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
    return ctx;
  }

  /** Слой уровня (план, участки, районы) на своё место вида: лишнее обрежет холст. */
  private blit(ctx: CanvasRenderingContext2D, layer: HTMLCanvasElement, f: MapFrame): void {
    const r = this.levelRect(f.level);
    ctx.drawImage(layer, (r.x - f.x0) * f.k, (r.y - f.y0) * f.k, r.w * f.k, r.h * f.k);
  }

  /** Земля: план, районы банд, дом игрока без крыши, накал улиц, закрытые районы. */
  private drawGround(ctx: CanvasRenderingContext2D, host: MapViewHost, f: MapFrame): void {
    ctx.fillStyle = f.level === 'city' ? C.void : '#050607';
    ctx.fillRect(0, 0, f.w, f.h);
    const base = this.base.get(f.level);
    // Мельче плана — сглаживаем, крупнее — чёткие пиксели, как в самой игре.
    const smooth = f.level === 'city' && f.k * (ctx.getTransform().a || 1) < CITY_MAP.scale;
    ctx.imageSmoothingEnabled = smooth;
    if (smooth) ctx.imageSmoothingQuality = 'medium';
    if (base) this.blit(ctx, base, f);
    ctx.imageSmoothingEnabled = false;
    if (f.level !== 'city') return;
    if (this.turf) this.blit(ctx, this.turf.canvas, f);
    this.drawInside(ctx, host, f);
    this.drawSectors(ctx, host.sectors, f);
    this.drawDistricts(ctx, host.hq, host.sectors, f);
  }

  /** Дом, в котором стоит игрок, — без крыши: видно комнаты и двери. */
  private drawInside(ctx: CanvasRenderingContext2D, host: MapViewHost, f: MapFrame): void {
    const B = this.houses;
    const map = this.map!;
    const ts = map.tileSize;
    const { x, y } = host.player;
    const id = B && map.levelAt(x, y) === 'city' ? B.of[Math.floor(y / ts) * map.width + Math.floor(x / ts)] ?? -1 : -1;
    if (id < 0) return;
    const b = B!.list[id];
    if (this.inside?.id !== id) {
      const img = paintInside(map, b);
      const canvas = document.createElement('canvas');
      canvas.width = img.w;
      canvas.height = img.h;
      canvas.getContext('2d')!.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.w, img.h), 0, 0);
      this.inside = { id, canvas };
    }
    ctx.drawImage(this.inside.canvas, (b.x0 - f.x0) * f.k, (b.y0 - f.y0) * f.k, this.inside.canvas.width * f.k, this.inside.canvas.height * f.k);
  }

  /** Дорога до метки — пунктир бежит к ней. */
  private drawRoute(ctx: CanvasRenderingContext2D, f: MapFrame, size: number): void {
    const R = CITY_MAP.route;
    const pts = this.route?.path?.points;
    if (!pts || this.route!.mark.level !== f.level || pts.length < 6) return;
    const ts = this.map!.tileSize;
    const p = this.player!;
    ctx.beginPath();
    ctx.moveTo((p.x / ts - f.x0) * f.k, (p.y / ts - f.y0) * f.k);
    // Лесенку сетки сглаживаем: каждая третья точка, между ними — дуги.
    let lx = pts[4];
    let ly = pts[5];
    for (let i = 10; i < pts.length - 2; i += 6) {
      const mx = (lx + pts[i]) / 2;
      const my = (ly + pts[i + 1]) / 2;
      ctx.quadraticCurveTo((lx - f.x0) * f.k, (ly - f.y0) * f.k, (mx - f.x0) * f.k, (my - f.y0) * f.k);
      lx = pts[i];
      ly = pts[i + 1];
    }
    ctx.lineTo((pts[pts.length - 2] - f.x0) * f.k, (pts[pts.length - 1] - f.y0) * f.k);
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.strokeStyle = R.edge;
    ctx.lineWidth = (R.width + 2.5) * size;
    ctx.stroke();
    ctx.strokeStyle = R.color;
    ctx.lineWidth = R.width * size;
    ctx.setLineDash(R.dash.map((d) => d * size));
    ctx.lineDashOffset = -this.time * R.speed;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineDashOffset = 0;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'miter';
  }

  private drawMini(host: MapViewHost, level: Level): void {
    const S = MINIMAP.size;
    const ctx = this.fit(this.mini, S, S);
    const r = this.levelRect(level);
    const ts = host.map.tileSize;
    const span = Math.min(MINIMAP.span, r.w, r.h);
    const x0 = Math.max(r.x, Math.min(r.x + r.w - span, host.player.x / ts - span / 2));
    const y0 = Math.max(r.y, Math.min(r.y + r.h - span, host.player.y / ts - span / 2));
    const k = S / span;
    const f: MapFrame = { x0, y0, k, w: S, h: S, level };
    const to = (x: number, y: number): [number, number] => [(x / ts - x0) * k, (y / ts - y0) * k];
    this.drawGround(ctx, host, f);
    this.drawRoute(ctx, f, 0.8);
    if (level === 'city') {
      // Значки мест рядом; доски и люки — точками, чтобы не закрыть улицу.
      const R = CITY_MAP.badge;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      for (const p of this.places) {
        const [x, y] = to(p.x, p.y);
        if (x < -8 || y < -8 || x > S + 8 || y > S + 8) continue;
        const kind = CITY_MAP.kinds[p.kind];
        if (p.kind === 'board' || p.kind === 'hatch') {
          ctx.fillStyle = C.sceneEdge;
          ctx.fillRect(x - 2.5, y - 2.5, 5, 5);
          ctx.fillStyle = kind.color;
          ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
          continue;
        }
        this.drawBadge(ctx, p, x, y, R.mini, ratio);
      }
    }
    this.drawMarkers(ctx, host, level, to, 1);
    const pin = (m: { x: number; y: number }, color?: string) => {
      const [x, y] = to(m.x, m.y);
      this.drawPin(ctx, x, y, 1, S, color);
    };
    const m = this.marker;
    if (level === 'city' && host.jobMark) pin(host.jobMark, MINIMAP.waypoint.job);
    if (level === 'city' && host.stepMark) pin(host.stepMark, FIRST_STEPS.color);
    if (m && m.level === level) pin(m);
    // Где я — строкой внизу.
    const zone = host.map.zoneAtWorld(host.player.x, host.player.y)?.name.replace(/^Пограничный | · .*$/g, '');
    if (zone) {
      const H = MINIMAP.caption;
      ctx.fillStyle = C.caption;
      ctx.fillRect(0, S - H, S, H);
      ctx.font = `600 10.5px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = C.zoneLabel;
      ctx.fillText(zone, S / 2, S - H / 2 + 0.5, S - 10);
      ctx.textAlign = 'start';
    }
    ctx.strokeStyle = C.frame;
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, S - 2, S - 2);
  }

  private drawBadge(ctx: CanvasRenderingContext2D, p: LivePlace, x: number, y: number, r: number, ratio: number): void {
    const cv = placeBadge(p.kind, r, ratio, p.color);
    const s = cv.width / ratio;
    if (p.ring) {
      ctx.strokeStyle = p.ring;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, r + 3 + 3 * (0.5 + 0.5 * Math.sin(this.time * 6)), 0, Math.PI * 2);
      ctx.stroke();
    }
    if (p.dim) ctx.globalAlpha = 0.6;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(cv, x - s / 2, y - s / 2, s, s);
    ctx.globalAlpha = 1;
  }

  private drawBig(host: MapViewHost, own: Level, dt: number): void {
    const V = CITY_MAP.view;
    const level = this.shownLevel ?? own;
    const r = this.levelRect(level);
    const ts = host.map.tileSize;
    // На телефоне и в узком окне список — поверх карты по кнопке.
    const touch = document.body.classList.contains('touch');
    const margin = touch ? 6 : V.margin;
    const narrow = touch || window.innerWidth < 900;
    this.box.classList.toggle('narrow', narrow);
    const W = Math.max(200, Math.floor(window.innerWidth - margin * 2 - (narrow ? 0 : V.side) - 2));
    const H = Math.max(160, Math.floor(window.innerHeight - margin * 2 - V.head - 2));
    const ctx = this.fit(this.bigCanvas, W, H);
    this.box.style.setProperty('--map-h', `${H}px`);
    for (const b of this.big.querySelectorAll<HTMLElement>('[data-level]')) b.classList.toggle('on', b.dataset.level === level);

    // Вид: от «уровень целиком» до maxScale; первый раз — уровень во весь холст.
    this.kMin = Math.min(W / r.w, H / r.h);
    if (Number.isNaN(this.k)) this.k = Math.max(W / r.w, H / r.h);
    const F = this.fly;
    if (F) {
      const a = 1 - Math.exp(-V.fly * Math.min(dt, 0.1));
      this.cx += (F.cx - this.cx) * a;
      this.cy += (F.cy - this.cy) * a;
      this.k += (F.k - this.k) * a;
      if (Math.abs(F.k - this.k) < 0.02 && Math.hypot(F.cx - this.cx, F.cy - this.cy) < 0.3) this.fly = null;
    }
    this.k = Math.max(this.kMin, Math.min(V.maxScale, this.k));
    const k = this.k;
    if (Number.isNaN(this.cx)) {
      // Игрок на этом уровне — вокруг него, иначе середина уровня.
      this.cx = level === own ? host.player.x / ts : r.x + r.w / 2;
      this.cy = level === own ? host.player.y / ts : r.y + r.h / 2;
    }
    const clamp = (c: number, a: number, len: number, seen: number) => (seen >= len ? a + len / 2 : Math.max(a + seen / 2, Math.min(a + len - seen / 2, c)));
    const cx = clamp(this.cx, r.x, r.w, W / k);
    const cy = clamp(this.cy, r.y, r.h, H / k);
    if (!this.fly) {
      this.cx = cx;
      this.cy = cy;
    }
    const f: MapFrame = (this.view = { x0: cx - W / 2 / k, y0: cy - H / 2 / k, k, w: W, h: H, level });
    const to = (x: number, y: number): [number, number] => [(x / ts - f.x0) * k, (y / ts - f.y0) * k];

    this.drawGround(ctx, host, f);
    this.drawRoute(ctx, f, 1.15);
    this.shown.length = 0;
    if (level === 'city') this.drawPlaces(ctx, f, to);
    const size = 1.6 * Math.min(1.7, Math.max(1, Math.sqrt(k / 2)));
    this.drawMarkers(ctx, host, level, to, size, own === level);
    const pin = (m: { x: number; y: number }, color?: string) => {
      const [x, y] = to(m.x, m.y);
      this.drawPin(ctx, x, y, 2, null, color);
    };
    if (level === 'city' && host.jobMark) pin(host.jobMark, MINIMAP.waypoint.job);
    if (level === 'city' && host.stepMark) pin(host.stepMark, FIRST_STEPS.color);
    if (this.marker?.level === level) pin(this.marker);
    this.drawScale(ctx, f);
    this.drawTip(host, f);
  }

  /** Линейка: сколько метров в отрезке. */
  private drawScale(ctx: CanvasRenderingContext2D, f: MapFrame): void {
    const perM = f.k / RENDER.frontMarker.metersPerTile;
    const m = [5, 10, 25, 50, 100, 200, 400].find((v) => v * perM >= 60) ?? 400;
    const w = m * perM;
    const x = 16;
    const y = f.h - 16;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.lineWidth = 5;
    for (let pass = 0; pass < 2; pass++) {
      ctx.beginPath();
      ctx.moveTo(x, y - 5);
      ctx.lineTo(x, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w, y - 5);
      ctx.stroke();
      ctx.strokeStyle = C.zoneLabel;
      ctx.lineWidth = 2;
    }
    this.label(ctx, `${m} м`, x + w / 2, y - 10, 11, C.zoneLabel);
  }

  private label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, px: number, color: string, weight = 600): void {
    ctx.font = `${weight} ${px}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(12, 9, 7, 0.85)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    ctx.textAlign = 'start';
    ctx.lineJoin = 'miter';
  }

  private widthOf(ctx: CanvasRenderingContext2D, text: string, px: number, weight = 600): number {
    const key = `${weight}|${px}|${text}`;
    let w = this.widths.get(key);
    if (w === undefined) {
      ctx.font = `${weight} ${px}px ${FONT}`;
      this.widths.set(key, (w = ctx.measureText(text).width));
    }
    return w;
  }

  /**
   * Значки мест и подписи без наездов: сперва занимают место значки (по важности; тесно — точка), потом их названия (снизу,
   * справа, слева, сверху — где свободно), кварталы и улицы. Всё, что не влезло, появится при приближении.
   */
  private drawPlaces(ctx: CanvasRenderingContext2D, f: MapFrame, to: (x: number, y: number) => [number, number]): void {
    const X = CITY_MAP.text;
    const G = CITY_MAP.badge;
    const { k } = f;
    const taken: Rect4[] = [];
    const free = (a: Rect4) => !taken.some((b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]);
    const off = (x: number, y: number, m: number) => x < -m || y < -m || x > f.w + m || y > f.h + m;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const radius = Math.round(Math.min(G.big[1], Math.max(G.big[0], G.big[0] + (k - 1.5) * G.grow)));
    const list = this.places
      .filter((p) => !this.side.hidden.has(CITY_MAP.kinds[p.kind].group) && (k >= CITY_MAP.kinds[p.kind].from || p.id === this.picked))
      .sort((a, b) => (a.id === this.picked ? -1 : b.id === this.picked ? 1 : CITY_MAP.kinds[a.kind].prio - CITY_MAP.kinds[b.kind].prio));
    const dots: { p: LivePlace; x: number; y: number }[] = [];
    const icons: { p: LivePlace; x: number; y: number; r: number }[] = [];
    const over = this.hover && !this.drag?.moved ? this.hover : null;
    for (const p of list) {
      const [x, y] = to(p.x, p.y);
      if (off(x, y, 160)) continue;
      const r = Math.round(p.kind === 'board' || p.kind === 'hatch' ? radius * G.small : radius) + (p.id === this.picked ? 3 : 0);
      const q = r * 0.8;
      if (!free([x - q, y - q, x + q, y + q])) {
        dots.push({ p, x, y });
        continue;
      }
      taken.push([x - r - 1, y - r - 1, x + r + 1, y + r + 1]);
      icons.push({ p, x, y, r });
    }
    // Кварталы — под значками, крупно и бледно; у района банды — её имя второй строкой.
    if (k < X.quarterTo) {
      const alpha = Math.min(1, (X.quarterTo - k) / 1.5);
      for (const z of this.quarters) {
        const x = (z.x - f.x0) * k;
        const y = (z.y - f.y0) * k;
        if (off(x, y, 120)) continue;
        const name = z.name.toUpperCase();
        const w = this.widthOf(ctx, name, X.quarter, 700) / 2 + 4;
        const own = this.turf?.owners.get(z.zone);
        // Место занято значком — чуть выше или ниже.
        const dy = [0, 24, -24, 44, -44].find((d) => free([x - w, y + d - 9, x + w, y + d + (own ? 24 : 9)]));
        if (dy === undefined) continue;
        taken.push([x - w, y + dy - 9, x + w, y + dy + (own ? 24 : 9)]);
        ctx.globalAlpha = 0.86 * alpha;
        this.label(ctx, name, x, y + dy, X.quarter, C.quarter, 700);
        if (own) this.label(ctx, own.map((o) => o.name).join(' · '), x, y + dy + 15, 11, brighten(own[0].color));
        ctx.globalAlpha = 1;
      }
    }
    for (const d of dots) {
      ctx.beginPath();
      ctx.arc(d.x, d.y, G.dot, 0, Math.PI * 2);
      ctx.fillStyle = d.p.color ?? CITY_MAP.kinds[d.p.kind].color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(12, 9, 7, 0.9)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      this.shown.push({ ...d, r: G.dot + 2 });
    }
    for (const i of icons) {
      const hot = over && Math.hypot(i.x - over.x, i.y - over.y) < i.r + 3;
      this.drawBadge(ctx, i.p, i.x, i.y, i.r + (hot ? 2 : 0), ratio);
      if (i.p.id === this.picked) {
        ctx.strokeStyle = '#fff6e0';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(i.x, i.y, i.r + 3, 0, Math.PI * 2);
        ctx.stroke();
      }
      this.shown.push(i);
    }
    for (const { p, x, y, r } of icons) {
      if (k < CITY_MAP.kinds[p.kind].label && p.id !== this.picked) continue;
      const w = this.widthOf(ctx, p.name, X.place);
      const spots: [number, number][] = [[x, y + r + 10], [x + r + 6 + w / 2, y], [x - r - 6 - w / 2, y], [x, y - r - 10]];
      // Подпись, которую обрезал бы край карты, — на другую сторону.
      const fits = (a: number) => off(x, y, 0) || (a - w / 2 > 2 && a + w / 2 < f.w - 2);
      const at = spots.find(([a, b]) => fits(a) && free([a - w / 2 - 2, b - 7, a + w / 2 + 2, b + 7]));
      if (!at) continue;
      taken.push([at[0] - w / 2 - 2, at[1] - 7, at[0] + w / 2 + 2, at[1] + 7]);
      this.label(ctx, p.name, at[0], at[1], X.place, C.place);
    }
    for (const s of this.streets) {
      if (k < (s.wide ? X.avenueFrom : X.streetFrom)) continue;
      const x = (s.x - f.x0) * k;
      const y = (s.y - f.y0) * k;
      if (off(x, y, 100)) continue;
      const px = s.wide ? X.avenue : X.street;
      const w = this.widthOf(ctx, s.name, px) / 2 + 3;
      const a: Rect4 = s.vertical ? [x - 7, y - w, x + 7, y + w] : [x - w, y - 7, x + w, y + 7];
      if (!free(a)) continue;
      taken.push(a);
      ctx.save();
      ctx.translate(x, y);
      if (s.vertical) ctx.rotate(-Math.PI / 2);
      this.label(ctx, s.name, 0, 0, px, C.street);
      ctx.restore();
    }
  }

  /** Подсказка у курсора: место, дом или улица, чей район, накал, далеко ли. */
  private drawTip(host: MapViewHost, f: MapFrame): void {
    const h = this.hover;
    const at = h && !this.drag?.moved ? this.placeAt(h.x, h.y) : null;
    this.bigCanvas.style.cursor = this.drag?.moved ? 'grabbing' : at ? 'pointer' : 'crosshair';
    const lines = h && !this.drag?.moved && f.level === 'city' ? (at ? this.tipOfPlace(host, at) : this.tipOfTile(host, Math.floor(f.x0 + h.x / f.k), Math.floor(f.y0 + h.y / f.k))) : [];
    const text = lines.join('\n');
    if (text !== this.tipText) {
      this.tipText = text;
      this.tip.replaceChildren(...lines.map((l, i) => Object.assign(document.createElement(i ? 'span' : 'b'), { textContent: l })));
    }
    this.tip.hidden = !text;
    if (!text || !h) return;
    const right = h.x > f.w - 230;
    const low = h.y > f.h - 90;
    this.tip.style.transform = `translate(${Math.round(h.x + (right ? -14 : 14))}px, ${Math.round(h.y + (low ? -12 : 16))}px) translate(${right ? '-100%' : '0'}, ${low ? '-100%' : '0'})`;
  }

  private tipOfPlace(host: MapViewHost, p: LivePlace): string[] {
    const far = this.farFrom(host, p.gx, p.gy);
    return [p.name, [CITY_MAP.notes[p.kind], p.state].filter(Boolean).join(' · '), far].filter(Boolean);
  }

  private tipOfTile(host: MapViewHost, tx: number, ty: number): string[] {
    const map = host.map;
    const zone = map.zoneAtTile(tx, ty);
    if (!zone || (map.tileAt(tx, ty) === T.WALL && this.houses!.of[ty * map.width + tx] < 0) || zone.kind === 'outlands' || map.levelAt((tx + 0.5) * map.tileSize, (ty + 0.5) * map.tileSize) !== 'city') return [];
    // Лагерь сопротивления чужим не выдаём.
    if ((zone.kind === 'rebel_camp' || zone.kind === 'wasteland') && host.player.faction !== 'rebel') return [];
    const B = this.houses!;
    const b = B.list[B.of[ty * map.width + tx]];
    const kind = b ? CITY_MAP.buildings[b.kind] : '';
    const heat = host.sectors?.anyLit ? this.heatWord(host.sectors, tx, ty) : '';
    const own = this.turf?.owners.get(zone.id)?.map((o) => o.name).join(', ');
    return [b ? kind : zone.name, b ? zone.name : '', own ? `${MINIMAP.words.turf}: ${own}` : '', heat, this.farFrom(host, (tx + 0.5) * map.tileSize, (ty + 0.5) * map.tileSize)].filter(Boolean);
  }

  private heatWord(S: Sectors, tx: number, ty: number): string {
    const r = this.levelRect('city');
    const s = this.sectorTiles(S, r).ids[(ty - r.y) * r.w + tx - r.x];
    return s >= 0 ? MINIMAP.words.heat[S.levelOf(s)] : '';
  }

  private farFrom(host: MapViewHost, x: number, y: number): string {
    const { player, map } = host;
    if (map.levelAt(player.x, player.y) !== 'city') return '';
    return `${Math.round((Math.hypot(x - player.x, y - player.y) / map.tileSize) * RENDER.frontMarker.metersPerTile)} м по прямой`;
  }

  /** Сектора улиц — поверх плана города, под подписями и метками. */
  private drawSectors(ctx: CanvasRenderingContext2D, S: Sectors | null | undefined, f: MapFrame): void {
    if (!S?.anyLit) return;
    const l = this.heatLayer;
    const layer = l && l.of === S && l.version === S.version ? l : (this.heatLayer = this.paintSectors(S));
    this.blit(ctx, layer.calm, f);
    if (!layer.anyHot) return;
    const [p0, p1] = MINIMAP.sectors.pulse;
    ctx.globalAlpha = p0 + p1 * (0.5 + 0.5 * Math.sin(this.time * 4));
    this.blit(ctx, layer.hot, f);
    ctx.globalAlpha = 1;
  }

  /**
   * Закрасить цветные участки (пиксель — тайл): улица — плотно, дома — бледно, стены — нет; между участками разного
   * цвета — кромка. Только когда какой-то участок сменил цвет (Sectors.version).
   */
  private paintSectors(S: Sectors): NonNullable<MapView['heatLayer']> {
    const M = MINIMAP.sectors;
    const r = this.levelRect('city');
    const prev = this.heatLayer;
    const make = () => {
      const c = document.createElement('canvas');
      c.width = r.w;
      c.height = r.h;
      return c;
    };
    const calm = prev?.calm ?? make();
    const hot = prev?.hot ?? make();
    const cc = calm.getContext('2d')!;
    const hc = hot.getContext('2d')!;
    const ci = cc.createImageData(r.w, r.h);
    const hi = hc.createImageData(r.w, r.h);
    const rgb = C.sectors.map((c) => (c ? [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)] : [0, 0, 0]));
    const tiles = this.sectorTiles(S, r);
    const lv = new Uint8Array(r.w * r.h);
    for (let i = 0; i < lv.length; i++) if (tiles.ids[i] >= 0) lv[i] = S.levelOf(tiles.ids[i]);
    let anyHot = false;
    /** Тайл улицы другого цвета (стены и дома кромку не дают). */
    const other = (j: number, v: number) => tiles.ids[j] >= 0 && !tiles.house[j] && lv[j] !== v;
    for (let y = 0; y < r.h; y++) {
      for (let x = 0; x < r.w; x++) {
        const i = y * r.w + x;
        const v = lv[i];
        if (!v) continue;
        const house = tiles.house[i] === 1;
        const edge = !house && ((x > 0 && other(i - 1, v)) || (x < r.w - 1 && other(i + 1, v)) || (y > 0 && other(i - r.w, v)) || (y < r.h - 1 && other(i + r.w, v)));
        const to = v >= 3 ? hi : ci;
        anyHot ||= v >= 3;
        const k = i * 4;
        to.data[k] = rgb[v][0];
        to.data[k + 1] = rgb[v][1];
        to.data[k + 2] = rgb[v][2];
        to.data[k + 3] = 255 * (edge ? M.edge : house ? M.house : M.street);
      }
    }
    cc.putImageData(ci, 0, 0);
    hc.putImageData(hi, 0, 0);
    return { calm, hot, anyHot, version: S.version, of: S };
  }

  /** Тайлы города: чей участок (−1 — стена или не городская зона) и дом ли это. Считается один раз. */
  private sectorTiles(S: Sectors, r: Rect): { ids: Int16Array; house: Uint8Array } {
    if (this.tileSectors?.of === S) return this.tileSectors;
    const map = this.map!;
    const ts = map.tileSize;
    const kinds = new Set<string>(SECTORS.kinds);
    const ids = new Int16Array(r.w * r.h).fill(-1);
    const house = new Uint8Array(r.w * r.h);
    for (let y = 0; y < r.h; y++) {
      for (let x = 0; x < r.w; x++) {
        const tx = r.x + x;
        const ty = r.y + y;
        if (!kinds.has(map.zoneAtTile(tx, ty)?.kind ?? '')) continue;
        const t = map.tileAt(tx, ty);
        const inside = t === T.INTERIOR || t === T.COURTYARD || t === T.DOOR;
        if (!inside && map.isSolid(tx, ty)) continue;
        const i = y * r.w + x;
        ids[i] = S.sectorAt((tx + 0.5) * ts, (ty + 0.5) * ts);
        house[i] = inside ? 1 : 0;
      }
    }
    this.tileSectors = { of: S, ids, house };
    return this.tileSectors;
  }

  /** Районы, закрытые штабом: поверх цвета участков, под подписями. */
  private drawDistricts(ctx: CanvasRenderingContext2D, Q: Headquarters | null | undefined, S: Sectors | null | undefined, f: MapFrame): void {
    if (!Q || !S || !Q.zoned) return;
    const l = this.districtLayer;
    const layer = l && l.of === Q && l.version === Q.version ? l : (this.districtLayer = this.paintDistricts(Q, S));
    this.blit(ctx, layer.canvas, f);
  }

  /** Подсветка улиц района и штриховая граница (пиксель — тайл). Только когда район закрыли, расширили или открыли (Headquarters.version). */
  private paintDistricts(Q: Headquarters, S: Sectors): NonNullable<MapView['districtLayer']> {
    const D = MINIMAP.districts;
    const r = this.levelRect('city');
    const canvas = this.districtLayer?.canvas ?? document.createElement('canvas');
    if (canvas.width !== r.w || canvas.height !== r.h) {
      canvas.width = r.w;
      canvas.height = r.h;
    }
    const cc = canvas.getContext('2d')!;
    const im = cc.createImageData(r.w, r.h);
    const { ids, house } = this.sectorTiles(S, r);
    const n = [1, 3, 5].map((k) => parseInt(C.district.slice(k, k + 2), 16));
    for (const a of Q.affairs) {
      if (a.stage !== 'lock' && a.stage !== 'watch') continue;
      const fade = a.stage === 'lock' ? 1 : D.fade;
      const out = (j: number): boolean => ids[j] < 0 || !a.district.has(ids[j]);
      for (let y = 1; y < r.h - 1; y++) {
        for (let x = 1; x < r.w - 1; x++) {
          const i = y * r.w + x;
          if (house[i] || out(i)) continue;
          // Граница — там, где улица района встречает чужую улицу; у стен и домов кромки нет.
          const edge = [i - 1, i + 1, i - r.w, i + r.w].some((j) => ids[j] >= 0 && !house[j] && out(j));
          const v = (edge ? (((x + y) / D.dash) & 1 ? 0 : D.edge) : D.fill) * fade * 255;
          const k = i * 4;
          if (v <= im.data[k + 3]) continue;
          im.data[k] = n[0];
          im.data[k + 1] = n[1];
          im.data[k + 2] = n[2];
          im.data[k + 3] = v;
        }
      }
    }
    cc.putImageData(im, 0, 0);
    return { canvas, version: Q.version, of: Q };
  }

  /** Посты закрытых районов, подписи дел и офицеры на красных участках. */
  private drawHq(ctx: CanvasRenderingContext2D, host: MapViewHost, Q: Headquarters, to: (x: number, y: number) => [number, number], size: number, auth: boolean): void {
    const D = MINIMAP.districts;
    const r = MINIMAP.ops.post * size;
    const p = host.player;
    const label = (text: string, x: number, y: number, color: string): void => {
      ctx.font = `600 ${D.font}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.strokeText(text, x, y);
      ctx.fillStyle = color;
      ctx.fillText(text, x, y);
      ctx.textAlign = 'start';
    };
    for (const a of Q.affairs) {
      if (a.stage !== 'lock' && a.stage !== 'watch') continue;
      for (const q of a.posts) {
        if (!auth && Math.hypot(q.gate.x - p.x, q.gate.y - p.y) > D.see) continue;
        const [x, y] = to(q.gate.x, q.gate.y);
        ctx.fillStyle = C.sceneEdge;
        ctx.fillRect(x - r - 1, y - r - 1, r * 2 + 2, r * 2 + 2);
        ctx.fillStyle = q.spots.some((s) => s.holder) ? C.district : 'rgba(0,0,0,0.6)';
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
      }
      if (size > 1) {
        const m = Q.middle(a);
        const [x, y] = to(m.x, m.y);
        label((a.stage === 'lock' ? HQ.map.lock : HQ.map.watch).replace('{no}', String(a.no)), x, y, C.district);
      }
    }
    for (const v of Q.reviews.list) {
      const [x, y] = to(v.at.x, v.at.y);
      const o = v.officer;
      if (auth && o) {
        const [ox, oy] = to(o.x, o.y);
        ctx.strokeStyle = C.officer;
        ctx.lineWidth = D.line;
        if (v.phase === 'go' || v.phase === 'wait') {
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          ctx.moveTo(ox, oy);
          ctx.lineTo(x, y);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        const s = r * 1.5;
        ctx.beginPath();
        ctx.moveTo(ox, oy - s);
        ctx.lineTo(ox + s, oy);
        ctx.lineTo(ox, oy + s);
        ctx.lineTo(ox - s, oy);
        ctx.closePath();
        ctx.fillStyle = C.officer;
        ctx.fill();
        ctx.strokeStyle = C.sceneEdge;
        ctx.stroke();
      }
      if (size > 1) label(HQ.map[v.phase], x, y + 14, C.officer);
    }
  }

  /** Метка: булавка; за краем мини-карты — у края (edge — размер области). */
  private drawPin(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, edge: number | null, color: string = MINIMAP.waypoint.color): void {
    const P = MINIMAP.waypoint;
    let px = x;
    let py = y;
    if (edge !== null) {
      px = Math.max(4, Math.min(edge - 4, x));
      py = Math.max(4, Math.min(edge - 4, y));
    }
    const s = 3.2 * size;
    ctx.fillStyle = color;
    ctx.strokeStyle = P.edge;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px - s * 0.8, py - s * 1.6);
    ctx.arc(px, py - s * 1.9, s, Math.PI * 0.8, Math.PI * 0.2, false);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = P.edge;
    ctx.beginPath();
    ctx.arc(px, py - s * 1.9, s * 0.38, 0, Math.PI * 2);
    ctx.fill();
  }

  /**
   * Операции ВС (силовикам): здание засевшего — красная рамка, место — мигающий красный ромб с подписью на большой
   * карте; посты оцепления — синие квадраты (занят — залит); группа реагирования — зелёный щит у ведущего и пунктир к
   * месту.
   */
  /**
   * Поиск (силовикам): пунктирный круг — докуда мог уйти беглец, точка — самое вероятное место, синие квадраты — посты
   * перекрытия (занят — залит), подпись «поиск» / «кольцо» на большой карте.
   */
  private drawSearch(ctx: CanvasRenderingContext2D, S: Search, to: (x: number, y: number) => [number, number], size: number, pulse: number): void {
    const M = MINIMAP.ops;
    for (const op of S.ops) {
      if (op.closed) continue;
      const [sx, sy] = to(op.x, op.y);
      const [ex] = to(op.x + S.reach(op), op.y);
      ctx.strokeStyle = C.search;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(4, ex - sx), 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      const hot = S.hottest(op);
      if (hot) {
        const [hx, hy] = to(hot.x, hot.y);
        ctx.fillStyle = C.search;
        ctx.beginPath();
        ctx.arc(hx, hy, (1.5 + pulse) * size, 0, Math.PI * 2);
        ctx.fill();
      }
      for (const p of op.posts) {
        const [px, py] = to(p.pos.x, p.pos.y);
        const r = M.post * size;
        ctx.fillStyle = C.sceneEdge;
        ctx.fillRect(px - r - 1, py - r - 1, r * 2 + 2, r * 2 + 2);
        ctx.fillStyle = p.holder ? C.opPost : 'rgba(0,0,0,0.6)';
        ctx.fillRect(px - r, py - r, r * 2, r * 2);
      }
      if (size > 1) {
        const text = op.posts.length ? 'кольцо' : 'поиск';
        ctx.font = `600 ${M.font}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = 'rgba(0,0,0,0.85)';
        ctx.strokeText(text, sx, sy - 6);
        ctx.fillStyle = C.search;
        ctx.fillText(text, sx, sy - 6);
        ctx.textAlign = 'start';
      }
    }
  }

  private drawOps(ctx: CanvasRenderingContext2D, R: Response, to: (x: number, y: number) => [number, number], size: number, pulse: number): void {
    const M = MINIMAP.ops;
    for (const op of R.ops) {
      if (op.closed) continue;
      if (op.building) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const r of op.building.rooms) {
          x0 = Math.min(x0, r.cx); y0 = Math.min(y0, r.cy); x1 = Math.max(x1, r.cx); y1 = Math.max(y1, r.cy);
        }
        for (const e of op.building.exits) {
          x0 = Math.min(x0, e.door.x); y0 = Math.min(y0, e.door.y); x1 = Math.max(x1, e.door.x); y1 = Math.max(y1, e.door.y);
        }
        const [ax, ay] = to(x0 - M.pad, y0 - M.pad);
        const [bx, by] = to(x1 + M.pad, y1 + M.pad);
        ctx.strokeStyle = C.op;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 2]);
        ctx.strokeRect(ax, ay, Math.max(4, bx - ax), Math.max(4, by - ay));
        ctx.setLineDash([]);
      }
      for (const p of op.posts) {
        const [sx, sy] = to(p.spot.x, p.spot.y);
        const r = M.post * size;
        ctx.fillStyle = C.sceneEdge;
        ctx.fillRect(sx - r - 1, sy - r - 1, r * 2 + 2, r * 2 + 2);
        ctx.fillStyle = p.unit ? C.opPost : 'rgba(0,0,0,0.6)';
        ctx.fillRect(sx - r, sy - r, r * 2, r * 2);
      }
      const [sx, sy] = to(op.x, op.y);
      const d = (M.mark + pulse * M.pulse) * size;
      ctx.beginPath();
      ctx.moveTo(sx, sy - d);
      ctx.lineTo(sx + d, sy);
      ctx.lineTo(sx, sy + d);
      ctx.lineTo(sx - d, sy);
      ctx.closePath();
      ctx.fillStyle = C.op;
      ctx.fill();
      ctx.strokeStyle = C.sceneEdge;
      ctx.lineWidth = 1;
      ctx.stroke();
      if (size > 1) {
        // Коротко (место видно по подписям районов): одно слово мелким шрифтом.
        const text = op.team ? 'штурм' : op.building ? 'засел' : 'стрелок';
        ctx.font = `600 ${M.font}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = 'rgba(0,0,0,0.85)';
        ctx.strokeText(text, sx, sy - d - 4);
        ctx.fillStyle = C.op;
        ctx.fillText(text, sx, sy - d - 4);
        ctx.textAlign = 'start';
      }
    }
    for (const t of R.teams) {
      if (t.phase === 'rest') continue;
      const lead = t.members.find((c) => c.alive && !c.downed) ?? null;
      if (!lead) continue;
      const [lx, ly] = to(lead.x, lead.y);
      if (t.op) {
        const [ox, oy] = to(t.op.x, t.op.y);
        ctx.strokeStyle = C.swat;
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(lx, ly);
        ctx.lineTo(ox, oy);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      // Щит: треугольник остриём вниз.
      const r = M.team * size;
      ctx.beginPath();
      ctx.moveTo(lx - r, ly - r);
      ctx.lineTo(lx + r, ly - r);
      ctx.lineTo(lx, ly + r * 1.2);
      ctx.closePath();
      ctx.fillStyle = C.swat;
      ctx.fill();
      ctx.strokeStyle = C.sceneEdge;
      ctx.stroke();
      if (size > 1) {
        ctx.font = `600 ${M.font}px sans-serif`;
        ctx.textBaseline = 'alphabetic';
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = 'rgba(0,0,0,0.85)';
        const text = `гр. ${t.id + 1}`;
        ctx.strokeText(text, lx + r + 3, ly + 3);
        ctx.fillStyle = C.swat;
        ctx.fillText(text, lx + r + 3, ly + 3);
      }
    }
  }

  private drawMarkers(
    ctx: CanvasRenderingContext2D,
    host: MapViewHost,
    level: Level,
    to: (x: number, y: number) => [number, number],
    size: number,
    here = true,
  ): void {
    const { map, player, war, economy, insurgency } = host;
    const dot = (x: number, y: number, r: number, color: string, ring = false) => {
      const [sx, sy] = to(x, y);
      ctx.beginPath();
      ctx.arc(sx, sy, r * size, 0, Math.PI * 2);
      if (ring) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else {
        ctx.fillStyle = color;
        ctx.fill();
      }
    };
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 6);
    const ts = map.tileSize;
    if (level === 'city') {
      // Своим: чьи лавки — точками цвета банды; где берут район или лавку — мигает кольцо цвета налётчиков.
      const land = player.gang >= 0 ? host.gangs?.land : null;
      if (land) {
        if (size > 1) for (const p of land.points) if (p.kind === 'shop' && p.owner >= 0) dot(p.at.x, p.at.y, 1.4, host.gangs!.gangs[p.owner].def.color);
        for (const s of land.sieges) dot(s.point.at.x, s.point.at.y, 5 + pulse * 4, s.by.def.color, true);
      }
      for (const n of economy.nodes) if (n.broken) dot(n.x, n.y, 2.5, C.nodeBroken);
      if (war.alarm && war.code !== 'green') dot(war.alarm.x, war.alarm.y, 4 + pulse * 4, C.alarm, true);
      // Места происшествий: жёлтый квадрат в чёрной рамке, мигающее кольцо.
      for (const sc of war.scenes.list) {
        if (sc.closed) continue;
        const [sx, sy] = to(sc.x, sc.y);
        const r = 2.6 * size;
        ctx.fillStyle = C.sceneEdge;
        ctx.fillRect(sx - r - 1, sy - r - 1, r * 2 + 2, r * 2 + 2);
        ctx.fillStyle = C.scene;
        ctx.fillRect(sx - r, sy - r, r * 2, r * 2);
        dot(sc.x, sc.y, 4 + pulse * 2.5, C.scene, true);
      }
    } else {
      const known = (x: number, y: number) =>
        player.faction === 'rebel' || this.explored[Math.floor(y / ts) * map.width + Math.floor(x / ts)] === 1;
      for (const h of map.hatches) if (known(h.sewer.x, h.sewer.y)) dot(h.sewer.x, h.sewer.y, 2, C.hatch, true);
      if (insurgency.base && known(insurgency.base.x, insurgency.base.y)) dot(insurgency.base.x, insurgency.base.y, 4, C.base);
      if (insurgency.market && known(insurgency.market.x, insurgency.market.y)) dot(insurgency.market.x, insurgency.market.y, 3, C.market);
    }
    // Свои: ВС видит сотрудников Протектората, повстанец — повстанцев (на своём уровне).
    const auth = FACTIONS[player.faction].authority;
    if (auth && level === 'city' && host.response) this.drawOps(ctx, host.response, to, size, pulse);
    if (auth && level === 'city' && host.search) this.drawSearch(ctx, host.search, to, size, pulse);
    if (level === 'city' && host.hq) this.drawHq(ctx, host, host.hq, to, size, auth);
    // Их сотни, а карта рисуется каждый тик: все точки — одной фигурой, за краем карты — мимо.
    if (auth || player.faction === 'rebel') {
      const w = ctx.canvas.width;
      const h = ctx.canvas.height;
      const r = 1.6 * size;
      ctx.beginPath();
      for (const c of host.entities.list) {
        if (c === player || !c.alive || !(auth ? FACTIONS[c.faction].authority : c.faction === 'rebel') || map.levelAt(c.x, c.y) !== level) continue;
        const [sx, sy] = to(c.x, c.y);
        if (sx < -r || sy < -r || sx > w || sy > h) continue;
        ctx.moveTo(sx + r, sy);
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
      }
      ctx.fillStyle = auth ? C.ally : C.rebelAlly;
      ctx.fill();
    }
    if (!here) return;
    // Игрок — стрелка по взгляду; на большой карте — ещё луч взгляда и расходящийся круг.
    const [px, py] = to(player.x, player.y);
    const a = player.facing;
    const s = 5.5 * size;
    if (size > 1) {
      const V = MINIMAP.me;
      const t = (this.time * V.rate) % 1;
      ctx.strokeStyle = C.player;
      ctx.globalAlpha = 1 - t;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, py, s + t * V.ring, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = V.beam;
      ctx.fillStyle = C.player;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.arc(px, py, V.reach, a - V.half, a + V.half);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = C.player;
    ctx.beginPath();
    ctx.moveTo(px + Math.cos(a) * s, py + Math.sin(a) * s);
    ctx.lineTo(px + Math.cos(a + 2.5) * s * 0.8, py + Math.sin(a + 2.5) * s * 0.8);
    ctx.lineTo(px + Math.cos(a - 2.5) * s * 0.8, py + Math.sin(a - 2.5) * s * 0.8);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.8)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

/** Тёмный цвет банды — светлее, чтобы читался подписью. */
function brighten(c: string): string {
  const v = [1, 3, 5].map((i) => Math.round(parseInt(c.slice(i, i + 2), 16) * 0.5 + 255 * 0.5));
  return `rgb(${v.join(',')})`;
}
