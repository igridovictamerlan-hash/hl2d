/**
 * Рисунок модели оружия (config/gunModels.ts) — один для рук пешек, лежащих стволов, инвентаря и колеса выбора: сначала
 * контур всех деталей, потом заливка — единый силуэт. Подвижные части — по состоянию ствола (GunState): затвор ходит,
 * помпа передёргивается, вынутого магазина и выпущенной ракеты нет. Без DOM, кроме переданного холста.
 */
import { WEAPONS, type WeaponId } from '../config/items';
import { GUN_ACTION, WEAPON_SPRITES, type SpritePart } from '../config/weaponSprites';

/** Состояние ствола: act — затвор (помпа) отведён, 0…steps; out — магазин вынут; empty — пуст; hot — миг выстрела. */
export interface GunState { act: number; out: boolean; empty: boolean; hot: boolean }
export const GUN_REST: Readonly<GunState> = { act: 0, out: false, empty: false, hot: false };

/** Оружие заряжают на виду (ракета, болт): пустой магазин — детали load нет. */
const shows = (id: WeaponId): boolean => WEAPONS[id].magazine === 1;

/** Доля хода затвора через t с после выстрела: сам — рывком назад и обратно, помпа и продольный затвор — рукой. */
export function actionAt(id: WeaponId, t: number): number {
  const w = WEAPONS[id];
  const A = GUN_ACTION;
  if (t < 0 || w.mode === 'melee' || shows(id)) return 0;
  const hand = A.hand[id];
  if (hand) {
    const u = (t - hand[0]) / (hand[1] - hand[0]);
    return u <= 0 || u >= 1 ? 0 : Math.sin(u * Math.PI);
  }
  const shut = Math.min(A.shut, A.cycle / w.fireRate);
  if (t >= shut) return 0;
  return t < A.open ? t / A.open : 1 - (t - A.open) / (shut - A.open);
}

/** Через сколько после выстрела вылетает гильза, с: у помпы и продольного затвора — когда рука его отвела. */
export function ejectDelay(id: WeaponId): number {
  const h = GUN_ACTION.hand[id];
  return h ? (h[0] + h[1]) / 2 : 0;
}

/**
 * Состояние ствола в руках: since — секунд с последнего выстрела, mag — патронов в магазине (−1 — неизвестно), out —
 * магазин вынут (перезарядка). У пустого пистолета затвор остаётся сзади. Пишет в dst.
 */
export function gunStateOf(id: WeaponId, since: number, mag: number, out: boolean, dst: GunState): GunState {
  const c = WEAPONS[id].class;
  const locked = mag === 0 && c === 'pistol';
  dst.act = locked ? GUN_ACTION.steps : Math.round(actionAt(id, since) * GUN_ACTION.steps);
  dst.out = out;
  dst.empty = mag === 0 && shows(id);
  dst.hot = since >= 0 && since < GUN_ACTION.hot && c === 'pulse';
  return dst;
}

/** Ключ состояния для кэша: одинаковый рисунок — один холст. */
export const gunStateKey = (s: GunState): number => s.act | (s.out ? 8 : 0) | (s.empty ? 16 : 0) | (s.hot ? 32 : 0);

/** Сдвиг подвижной части вдоль ствола, единицы модели. */
export const partShift = (id: WeaponId, s: GunState): number => -((WEAPON_SPRITES[id].travel ?? 0) * s.act) / GUN_ACTION.steps;
/** Сдвиг второй руки: держит помпу — ходит с ней. */
const pumps = new Map<WeaponId, boolean>();
export function foreShift(id: WeaponId, s: GunState): number {
  let v = pumps.get(id);
  if (v === undefined) pumps.set(id, (v = WEAPON_SPRITES[id].parts.some((p) => p.m === 'pump')));
  return v ? partShift(id, s) : 0;
}

/** Границы модели с полем m (вынутый магазин и отведённый затвор — внутри них же). */
export function gunBounds(id: WeaponId, m = 0): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number, r = 0) => {
    x0 = Math.min(x0, x - r);
    y0 = Math.min(y0, y - r);
    x1 = Math.max(x1, x + r);
    y1 = Math.max(y1, y + r);
  };
  for (const p of WEAPON_SPRITES[id].parts) {
    if ('r' in p) { add(p.r[0], p.r[1]); add(p.r[2], p.r[3]); }
    else if ('p' in p) for (const [x, y] of p.p) add(x, y);
    else if ('l' in p) for (const [x, y] of p.l) add(x, y, p.w / 2);
    else add(p.o[0], p.o[1], p.o[2]);
    if (p.m === 'bolt' && 'r' in p) add(p.r[0] - (WEAPON_SPRITES[id].travel ?? 0), p.r[1]);
  }
  return [x0 - m, y0 - m, x1 + m, y1 + m];
}

function path(ctx: CanvasRenderingContext2D, p: SpritePart): void {
  ctx.beginPath();
  if ('r' in p) ctx.rect(p.r[0], p.r[1], p.r[2] - p.r[0], p.r[3] - p.r[1]);
  else if ('p' in p) {
    p.p.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
  } else if ('l' in p) p.l.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  else ctx.arc(p.o[0], p.o[1], p.o[2], 0, Math.PI * 2);
}

/** Верх и низ детали — для перехода тона. */
function span(p: SpritePart): [number, number] {
  if ('r' in p) return [p.r[1], p.r[3]];
  if ('o' in p) return [p.o[1] - p.o[2], p.o[1] + p.o[2]];
  let a = Infinity;
  let b = -Infinity;
  const h = 'l' in p ? p.w / 2 : 0;
  for (const [, y] of 'p' in p ? p.p : p.l) {
    a = Math.min(a, y - h);
    b = Math.max(b, y + h);
  }
  return [a, b];
}

export interface GunPaint {
  /** Контур: цвет (null — нет) и толщина в единицах модели. */
  ink: string | null;
  outline: number;
  /** px экрана на единицу модели: мельче GUN_ACTION.fine — без мелочи. */
  k: number;
  /** Весь силуэт одним цветом. */
  silhouette?: string;
  state?: GunState;
}

/** Нарисовать модель в координатах модели (преобразование холста — вызывающего). */
export function paintGun(ctx: CanvasRenderingContext2D, id: WeaponId, o: GunPaint): void {
  const s = o.state ?? GUN_REST;
  const dx = partShift(id, s);
  const fine = !o.silhouette && o.k >= GUN_ACTION.fine;
  const drawn = (p: SpritePart): boolean =>
    (!p.fine || fine) && (!p.hot || s.hot) && !(p.m === 'mag' && s.out) && !(p.m === 'load' && s.empty) && !(p.m === 'spent' && !s.empty);
  const moved = (p: SpritePart, draw: () => void): void => {
    const x = p.m === 'bolt' || p.m === 'pump' ? dx : 0;
    const y = p.m === 'cyl' ? -dx : 0;
    if (x || y) ctx.translate(x, y);
    draw();
    if (x || y) ctx.translate(-x, -y);
  };
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const { parts } = WEAPON_SPRITES[id];
  if (o.ink) {
    ctx.strokeStyle = o.ink;
    for (const p of parts) {
      if (p.fine || p.flat || !drawn(p)) continue;
      moved(p, () => {
        path(ctx, p);
        ctx.lineWidth = ('l' in p ? p.w : 0) + o.outline * 2;
        ctx.stroke();
      });
    }
  }
  for (const p of parts) {
    if (!drawn(p)) continue;
    moved(p, () => {
      let c: string | CanvasGradient = o.silhouette ?? p.c;
      if (!o.silhouette && p.c2) {
        const [a, b] = span(p);
        c = ctx.createLinearGradient(0, a, 0, b);
        c.addColorStop(0, p.c);
        c.addColorStop(1, p.c2);
      }
      path(ctx, p);
      if ('l' in p) {
        ctx.lineWidth = p.w;
        ctx.strokeStyle = c;
        ctx.stroke();
      } else {
        ctx.fillStyle = c;
        ctx.fill();
      }
      if (p.glow && !o.silhouette) {
        // Свечение — полупрозрачный ореол той же детали.
        const al = ctx.globalAlpha;
        ctx.globalAlpha = al * 0.35;
        ctx.lineWidth = ('l' in p ? p.w : 0) + 1.8;
        ctx.strokeStyle = p.c;
        ctx.stroke();
        ctx.globalAlpha = al;
      }
    });
  }
}

/** Холст модели: ox, oy — где на нём точка (0, 0), k — px на единицу. */
export interface GunSprite { cv: HTMLCanvasElement; ox: number; oy: number; k: number }

/** Кэш холстов по стволу, шагу масштаба и состоянию. */
export class GunSprites {
  private readonly map = new Map<string, GunSprite>();
  constructor(private readonly ink: string, private readonly outline: number, private readonly step: number) {}

  get(id: WeaponId, k: number, state: GunState = GUN_REST): GunSprite {
    const q = Math.max(this.step, Math.ceil(k / this.step) * this.step);
    const key = `${id}:${q}:${gunStateKey(state)}`;
    let g = this.map.get(key);
    if (g) return g;
    const [x0, y0, x1, y1] = gunBounds(id, this.outline * 2 + 1.5);
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.ceil((x1 - x0) * q));
    cv.height = Math.max(1, Math.ceil((y1 - y0) * q));
    const ctx = cv.getContext('2d')!;
    ctx.scale(q, q);
    ctx.translate(-x0, -y0);
    paintGun(ctx, id, { ink: this.ink, outline: this.outline, k: q, state });
    g = { cv, ox: -x0 * q, oy: -y0 * q, k: q };
    this.map.set(key, g);
    return g;
  }
}

const mags = new Map<WeaponId, string | null>();
/** Цвет магазина в руке (рожок, ячейка ИВЛ, ракета) — по модели; null — своего рисунка нет. */
export function magColor(id: WeaponId): string | null {
  let c = mags.get(id);
  if (c === undefined) {
    const p = WEAPON_SPRITES[id].parts.find((q) => (q.m === 'mag' || q.m === 'load') && !q.fine);
    mags.set(id, (c = GUN_ACTION.round[WEAPONS[id].class] ?? p?.c ?? null));
  }
  return c;
}
