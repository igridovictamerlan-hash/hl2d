import { CAMERA } from '../config/camera';
import { HEFT } from '../config/heft';
import { IMPACT } from '../config/impact';
import { clamp, damp, lerp } from './math';

/** Что видно на экране в данном кадре: левый верхний угол в мире и масштаб в пикселях устройства. */
export interface View {
  left: number;
  top: number;
  /** Пикселей устройства на пиксель мира (zoom × devicePixelRatio). */
  scale: number;
  /** Размер холста в пикселях устройства. */
  width: number;
  height: number;
}

/**
 * Вид — на целый пиксель устройства: сдвинулась камера — весь мир едет разом. Иначе края домов, окон и кусков карты
 * округляются каждый сам по себе и на ходу «дышат» (фасад то шире, то уже на пиксель, окна мерцают). Крошечный сдвиг —
 * чтобы ровная половина пикселя не округлялась то в одну, то в другую сторону.
 */
export function snapView(v: View): View {
  v.left = Math.round(v.left * v.scale) / v.scale - SNAP;
  v.top = Math.round(v.top * v.scale) / v.scale - SNAP;
  return v;
}
const SNAP = 1e-6;

/**
 * Камера следует за игроком с экспоненциальным сглаживанием и небольшим сдвигом к курсору.
 * Масштаб ×1 — видно минимум CAMERA.viewWidth × viewHeight px мира; игрок меняет его колесом и V (zoomLevels).
 */
export class Camera {
  x = 0;
  y = 0;
  prevX = 0;
  prevY = 0;
  /** CSS-пикселей на пиксель мира. */
  zoom = 1;
  /** Масштаб без прицеливания. */
  private baseZoom = 1;
  /** Доля «прицельного» режима 0..1 (плавно). */
  private aimK = 0;
  /** Выбранный масштаб (колесо, V): номер в CAMERA.zoomLevels и плавно догоняющий его множитель. */
  zoomLevel = CAMERA.zoomLevels.indexOf(CAMERA.zoomStart);
  private userK: number = CAMERA.zoomStart;
  /** Прокрутка колеса, ещё не набравшая шага (CAMERA.wheelStep), px. */
  private wheelAcc = 0;
  /** Опережение по ходу (визуал веса, HEFT.camera.lead), px мира: плавно догоняет скорость игрока. */
  leadX = 0;
  leadY = 0;
  /** Игрока ранили (IMPACT.shock.screen), 0..1: вид рывком ближе и плывёт; нарастает сразу, отпускает плавно. */
  hurt = 0;
  private hurtT = 0;
  dpr = 1;
  cssWidth = 1;
  cssHeight = 1;

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    this.cssWidth = Math.max(1, cssWidth);
    this.cssHeight = Math.max(1, cssHeight);
    this.dpr = dpr;
    this.baseZoom = Math.min(this.cssWidth / CAMERA.viewWidth, this.cssHeight / CAMERA.viewHeight);
    this.zoom = this.scale();
  }

  /** Масштаб сейчас: выбранный × прицел × рывок от ранения (вблизи — не ближе zoomMax). */
  private scale(): number {
    const S = IMPACT.shock.screen;
    const k = this.userK * lerp(1, CAMERA.aimZoom, this.aimK);
    return this.baseZoom * k * lerp(1, Math.max(1, Math.min(S.zoom, S.zoomMax / k)), this.hurt);
  }

  /** Масштаб сразу, без плавного перехода (запомненный с прошлого раза). Неизвестный — не меняет. */
  setZoom(k: number): void {
    const i = CAMERA.zoomLevels.indexOf(k);
    if (i < 0) return;
    this.zoomLevel = i;
    this.userK = k;
    this.zoom = this.scale();
  }

  /**
   * Колесо мыши: dy — прокрутка за тик, px (+ вниз — дальше, − вверх — ближе). За раз — не больше шага, на краях
   * упирается. true — масштаб сменился.
   */
  wheelZoom(dy: number): boolean {
    if (dy === 0) return false;
    if (dy * this.wheelAcc < 0) this.wheelAcc = 0;
    this.wheelAcc += dy;
    if (Math.abs(this.wheelAcc) < CAMERA.wheelStep) return false;
    const next = clamp(this.zoomLevel - Math.sign(this.wheelAcc), 0, CAMERA.zoomLevels.length - 1);
    this.wheelAcc = 0;
    if (next === this.zoomLevel) return false;
    this.zoomLevel = next;
    return true;
  }

  /** Следующий масштаб по кругу (V): ближе, после самого близкого — самый дальний. Возвращает множитель. */
  cycleZoom(): number {
    this.zoomLevel = (this.zoomLevel + 1) % CAMERA.zoomLevels.length;
    return CAMERA.zoomLevels[this.zoomLevel];
  }

  /** Ширина/высота видимой области мира. */
  get viewWidth(): number {
    return this.cssWidth / this.zoom;
  }

  get viewHeight(): number {
    return this.cssHeight / this.zoom;
  }

  snapTo(x: number, y: number): void {
    this.x = this.prevX = x;
    this.y = this.prevY = y;
    this.leadX = this.leadY = this.hurt = 0;
  }

  /**
   * Шаг слежения. mouseWorld — курсор в мире (для сдвига к прицелу); aiming — зажата ПКМ; vx, vy — скорость игрока
   * (походки): камера опережает по ходу с запаздыванием — разогнался, вид «уехал» вперёд, встал — плавно вернулся;
   * shock — шок игрока от ранения.
   */
  follow(tx: number, ty: number, mouseWX: number, mouseWY: number, dt: number, bounds: { x: number; y: number; w: number; h: number }, aiming = false, vx = 0, vy = 0, shock = 0): void {
    this.prevX = this.x;
    this.prevY = this.y;
    this.aimK = damp(this.aimK, aiming ? 1 : 0, CAMERA.aimRate, dt);
    this.userK = damp(this.userK, CAMERA.zoomLevels[this.zoomLevel], CAMERA.zoomRate, dt);
    const S = IMPACT.shock.screen;
    this.hurt = damp(this.hurt, shock, shock > this.hurt ? S.zoomIn : S.zoomOut, dt);
    if (this.hurt < 0.002 && shock === 0) this.hurt = 0;
    this.zoom = this.scale();
    // Ранили — вид уходит от прицела к себе.
    const off = 1 - S.aimOff * this.hurt * this.aimK;
    const factor = lerp(CAMERA.lookAheadFactor, CAMERA.aimLookAheadFactor, this.aimK) * off;
    const max = lerp(CAMERA.lookAheadMax, CAMERA.aimLookAheadMax, this.aimK) * off;
    let ox = (mouseWX - tx) * factor;
    let oy = (mouseWY - ty) * factor;
    const len = Math.hypot(ox, oy);
    if (len > max) {
      ox *= max / len;
      oy *= max / len;
    }
    const L = HEFT.camera;
    let lx = vx * L.lead * (1 - this.aimK);
    let ly = vy * L.lead * (1 - this.aimK);
    const ll = Math.hypot(lx, ly);
    if (ll > L.leadMax) {
      lx *= L.leadMax / ll;
      ly *= L.leadMax / ll;
    }
    this.leadX = damp(this.leadX, lx, L.leadRate, dt);
    this.leadY = damp(this.leadY, ly, L.leadRate, dt);
    // Раненому плывёт весь вид, а с ним и мир под курсором: прицел приходится ловить заново.
    let sx = 0;
    let sy = 0;
    if (this.hurt > 0) {
      this.hurtT += dt * Math.PI * 2;
      sx = this.hurt * S.sway * (Math.sin(this.hurtT * S.freq[0]) + 0.5 * Math.sin(this.hurtT * S.freq[1] + 1.3));
      sy = this.hurt * S.sway * 0.8 * (Math.cos(this.hurtT * S.freq[0] * 0.83 + 0.6) + 0.5 * Math.sin(this.hurtT * S.freq[1] * 1.21));
    }
    // Персонаж — всегда в кадре: вблизи полный сдвиг прицела больше половины экрана.
    const mx = (this.viewWidth / 2) * CAMERA.keepShare;
    const my = (this.viewHeight / 2) * CAMERA.keepShare;
    this.x = damp(this.x, tx + clamp(ox + this.leadX + sx, -mx, mx), CAMERA.followRate, dt);
    this.y = damp(this.y, ty + clamp(oy + this.leadY + sy, -my, my), CAMERA.followRate, dt);
    // Камера не выходит за границы уровня (город / канализация не видны друг из друга).
    this.x = this.clampAxis(this.x, this.viewWidth, bounds.x, bounds.w);
    this.y = this.clampAxis(this.y, this.viewHeight, bounds.y, bounds.h);
  }

  /** Стоячий вид (смена на КПП): левый верх — в точке мира, по ширине — span px мира. */
  fix(left: number, top: number, span: number): void {
    this.zoom = this.cssWidth / span;
    this.x = this.prevX = left + span / 2;
    this.y = this.prevY = top + this.viewHeight / 2;
  }

  private clampAxis(c: number, view: number, from: number, size: number): number {
    return view >= size ? from + size / 2 : clamp(c, from + view / 2, from + size - view / 2);
  }

  /** Вид для отрисовки с интерполяцией между тиками логики. */
  view(alpha: number): View {
    const cx = lerp(this.prevX, this.x, alpha);
    const cy = lerp(this.prevY, this.y, alpha);
    const scale = this.zoom * this.dpr;
    const width = Math.round(this.cssWidth * this.dpr);
    const height = Math.round(this.cssHeight * this.dpr);
    return snapView({ left: cx - width / scale / 2, top: cy - height / scale / 2, scale, width, height });
  }

  /** Экран (CSS px относительно холста) → мир, по текущему положению камеры. */
  screenToWorld(sx: number, sy: number): { x: number; y: number } {
    return {
      x: this.x + (sx - this.cssWidth / 2) / this.zoom,
      y: this.y + (sy - this.cssHeight / 2) / this.zoom,
    };
  }

  /** Мир → экран (CSS px относительно холста): обратное к screenToWorld (прицел со стика телефона). */
  worldToScreen(wx: number, wy: number): { x: number; y: number } {
    return {
      x: (wx - this.x) * this.zoom + this.cssWidth / 2,
      y: (wy - this.y) * this.zoom + this.cssHeight / 2,
    };
  }
}
