import type { Character } from '../entities/Character';
import type { PawnDir, PawnLook } from '../entities/PawnRenderer';
import type { CombatSystem } from '../systems/CombatSystem';
import { GRENADE_KINDS } from '../systems/CombatSystem';
import { armorOf, roleArmor } from '../systems/wounds';
import { clashes } from '../systems/Gear';
import { BODY } from '../config/body';
import { CLOTH_SLOTS } from '../config/clothes';
import { ITEMS, WEAPONS, type ItemId, type WeaponId, type WeaponDef, type GrenadeId, type GearId, type GearSlot } from '../config/items';
import { REBEL_RANKS } from '../config/factions';
import { HUD } from '../config/hud';
import { outfitOf } from '../entities/PawnRenderer';
import type { NearbySource } from '../systems/GroundItems';
import { drawGunIcon, drawIcon, drawRoleSuit, iconCanvas, iconOf } from './icons';
import { NearbyColumn, type NearbyHost } from './NearbyColumn';
import { badge, cell, paper, text, wrap, type Drag, type Hit } from './paper';
import { drawPawnFigure } from './pawnFigure';
import { PASSPORT } from '../config/law';
import { MELEE as MELEE_CFG } from '../config/melee';

export interface InventoryHost extends NearbyHost {
  useItem(id: ItemId): void;
  equipItem(id: WeaponId | null): void;
  chooseGrenade(id: GrenadeId): void;
  wearGear(id: GearId): void;
  takeOffGear(slot: GearSlot): void;
  /** Выбросить из рюкзака, рук или снять с себя и выбросить. */
  dropItem(id: ItemId, qty: number): void;
  dropWorn(slot: GearSlot): void;
  /** Тела и вещи на земле, до которых дотянуться. */
  nearby(): NearbySource[];
}

/** Куда отпустили вещь: снаряжение слева, рюкзак, колонка «Рядом», мимо окна. */
type Zone = 'body' | 'bag' | 'near' | 'out';

const DIRS: PawnDir[] = ['S', 'E', 'N', 'W'];
const SIDE_ARMS = new Set(['pistol', 'magnum']);
const MELEE = new Set(['melee', 'blade']);
/** Армия сопротивления (рюкзак, рация). */
const ARMY = new Set<string>(REBEL_RANKS.map((r) => r.profession));

/**
 * Инвентарь (Tab) в духе Innawoods (C1): бумага цвета хаки, толстые рамки. Слева — снаряжение на
 * пешке (по роли: шлем, противогаз, бронежилет, одежда, рюкзак, рация), в центре — своя пешка с оружием
 * в руках, как на карте (‹ › — повернуть), под ней — основной ствол, пистолет, ближний бой и гранаты,
 * дальше — рюкзак ячейками (всего ECONOMY.inventorySlots вместе со стволами и гранатами) и подсказка, справа — «Рядом»:
 * тела и вещи на земле (ui/NearbyColumn.ts, systems/GroundItems.ts).
 * ЛКМ: еда и лекарства — применить, ствол — в руки (в руках — убрать), граната — выбрать для T. ПКМ — выбросить (с Shift —
 * одну штуку). Вещь можно тащить: на пешку — надеть, в рюкзак — взять или снять, вправо и мимо окна — выбросить.
 */
export class InventoryPanel {
  private readonly el: HTMLElement;
  private readonly cv: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private hits: Hit[] = [];
  private hover: Hit | null = null;
  private mx = -1;
  private my = -1;
  private dir = 0;
  private sig = '';
  private scale = 1;
  isOpen = false;
  private readonly near: NearbyColumn;
  /** Нажатие, которое ждёт отпускания: клик или перетаскивание. */
  private press: { hit: Hit; x: number; y: number; moved: boolean; pan?: boolean } | null = null;
  private zone: Zone | null = null;
  /** Иконка вещи под курсором, пока её тащат. */
  private readonly ghost: HTMLElement;
  /** Размер панели, px CSS (до масштаба под окно). */
  private readonly W = 1096;
  private readonly H = 560;
  /** Левый край рюкзака и колонки «Рядом», низ ячеек рюкзака — считаются при отрисовке. */
  private bagX = 0;
  private nearX = 0;

  constructor(parent: HTMLElement, private readonly host: InventoryHost) {
    this.el = document.createElement('div');
    this.el.className = 'inventory';
    this.el.hidden = true;
    this.cv = document.createElement('canvas');
    this.el.appendChild(this.cv);
    // Закрыть — и мышью, и пальцем (на телефоне нет Tab).
    const close = document.createElement('button');
    close.className = 'inv-close';
    close.textContent = '✕';
    close.addEventListener('click', () => this.isOpen && this.toggle());
    this.el.appendChild(close);
    parent.appendChild(this.el);
    this.ghost = document.createElement('div');
    this.ghost.className = 'inv-ghost';
    this.ghost.hidden = true;
    parent.appendChild(this.ghost);
    this.near = new NearbyColumn(host);
    this.ctx = this.cv.getContext('2d')!;
    this.cv.addEventListener('mousemove', (e) => {
      if (this.press?.moved) return;
      this.locate(e);
      const h = this.hitAt(this.mx, this.my);
      if (h !== this.hover) {
        this.hover = h;
        this.sig = '';
      }
      this.cv.style.cursor = h?.click ? 'pointer' : 'default';
    });
    this.cv.addEventListener('mouseleave', () => {
      this.hover = null;
      this.sig = '';
    });
    // Мышь и палец: координаты — из самого нажатия (у касания не было mousemove до него); подсказка — по
    // тому, чего коснулись. Клик — при отпускании: сдвинул вещь дальше near.drag px — тащит.
    this.cv.style.touchAction = 'none';
    this.cv.addEventListener('pointerdown', (e) => {
      this.locate(e);
      const h = this.hitAt(this.mx, this.my);
      e.preventDefault();
      if (e.pointerType === 'mouse' && e.button === 2) {
        h?.alt?.(e.shiftKey);
        this.sig = '';
        return;
      }
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.pointerType !== 'mouse') this.hover = h;
      this.press = h ? { hit: h, x: this.mx, y: this.my, moved: false } : null;
      this.cv.setPointerCapture(e.pointerId);
      this.sig = '';
    });
    this.cv.addEventListener('pointermove', (e) => {
      const p = this.press;
      if (!p) return;
      const was = this.my;
      this.locate(e);
      // Палец вверх-вниз по списку «Рядом» — листает его, вбок — тащит вещь.
      if (!p.moved && !p.pan && e.pointerType !== 'mouse' && p.x >= this.nearX && Math.abs(this.my - p.y) > HUD.inventory.near.drag) p.pan = Math.abs(this.my - p.y) > Math.abs(this.mx - p.x);
      if (p.pan) {
        this.near.pan(this.my - was);
        this.sig = '';
        return;
      }
      if (!p.moved && p.hit.drag && Math.hypot(this.mx - p.x, this.my - p.y) > HUD.inventory.near.drag) this.lift(p.hit.drag);
      if (!p.moved) return;
      this.ghost.style.left = `${e.clientX}px`;
      this.ghost.style.top = `${e.clientY}px`;
      this.zone = this.zoneAt(this.mx, this.my);
    });
    const done = (e: PointerEvent, drop: boolean) => {
      const p = this.press;
      if (!p || e.button === 2) return;
      this.locate(e);
      this.putDown();
      this.hover = this.hitAt(this.mx, this.my);
      if (!drop || p.pan) return;
      if (!p.moved) p.hit.click?.();
      else {
        const z = this.zoneAt(this.mx, this.my);
        const d = p.hit.drag!;
        (z === 'body' ? d.body : z === 'bag' ? d.bag : d.out)?.();
      }
    };
    this.cv.addEventListener('pointerup', (e) => done(e, true));
    this.cv.addEventListener('pointercancel', (e) => done(e, false));
    this.cv.addEventListener('contextmenu', (e) => e.preventDefault());
    this.cv.addEventListener('wheel', (e) => {
      this.locate(e);
      if (this.zoneAt(this.mx, this.my) !== 'near') return;
      this.near.wheel(e.deltaY);
      this.hover = null;
      this.sig = '';
      e.preventDefault();
    }, { passive: false });
  }

  /** Место указателя на холсте, px панели. */
  private locate(e: MouseEvent): void {
    const r = this.cv.getBoundingClientRect();
    this.mx = (e.clientX - r.left) / this.scale;
    this.my = (e.clientY - r.top) / this.scale;
  }

  private zoneAt(x: number, y: number): Zone {
    if (x < 0 || y < 0 || x > this.W || y > this.H) return 'out';
    return x >= this.nearX ? 'near' : x >= this.bagX ? 'bag' : 'body';
  }

  /** Вещь подняли: иконка едет за указателем. */
  private lift(d: Drag): void {
    this.press!.moved = true;
    this.hover = null;
    this.ghost.replaceChildren();
    const px = 48;
    const gun = (WEAPONS as Partial<Record<string, WeaponDef>>)[d.icon];
    if (gun) {
      const cv = document.createElement('canvas');
      cv.width = 96;
      cv.height = px;
      drawGunIcon(cv.getContext('2d')!, d.icon as WeaponId, 48, px / 2, 88, { maxH: px - 8 });
      this.ghost.appendChild(cv);
    } else {
      const src = iconCanvas(iconOf(d.icon as ItemId), px);
      const cv = document.createElement('canvas');
      cv.width = cv.height = px;
      cv.getContext('2d')!.drawImage(src, 0, 0);
      this.ghost.appendChild(cv);
    }
    this.ghost.hidden = false;
  }

  /** Отпустили или прервали. */
  private putDown(): void {
    this.press = null;
    this.zone = null;
    this.ghost.hidden = true;
    this.sig = '';
  }

  /** Сенсорный режим (телефон): подсказки — «касание», а не «ЛКМ». */
  private get touch(): boolean {
    return document.body.classList.contains('touch');
  }

  private get tap(): string {
    return this.touch ? 'Касание' : 'ЛКМ';
  }

  private hitAt(x: number, y: number): Hit | null {
    for (let k = this.hits.length - 1; k >= 0; k--) {
      const h = this.hits[k];
      if (x >= h.x && y >= h.y && x < h.x + h.w && y < h.y + h.h) return h;
    }
    return null;
  }

  toggle(): void {
    this.isOpen = !this.isOpen;
    this.el.hidden = !this.isOpen;
    this.hover = null;
    this.near.reset();
    this.putDown();
  }

  update(p: Character, combat: CombatSystem, look: PawnLook): void {
    if (!this.isOpen) return;
    const hoverKey = this.hover ? `${this.hover.x},${this.hover.y},${this.hover.title}` : '';
    const near = this.host.nearby();
    const gear = Object.values(p.gear).join(',');
    const sig = `${gear}|${this.near.key(near)}|${this.zone}|${p.inventory.capacity}|${p.inventory.slots.map((s) => `${s.id}:${s.qty}`).join(',')}|${p.weapon}|${look.clothesKey}|${p.passport?.no ?? '-'}|${p.mag}|${p.grenadeKind}|${p.money}|${this.dir}|${hoverKey}|${look.seed}|${look.color}|${combat.reloading(p)}|${window.innerWidth}x${window.innerHeight}|${this.touch}`;
    if (sig === this.sig) return;
    this.sig = sig;
    this.draw(p, combat, look, near);
    // Курсор стоит, а под ним уже другое (взял строку — список сдвинулся): подсказка и рамка — по новому.
    if (this.hover && !this.press) this.hover = this.hitAt(this.mx, this.my);
  }

  private draw(p: Character, combat: CombatSystem, look: PawnLook, near: NearbySource[]): void {
    const { W, H } = this;
    const dpr = window.devicePixelRatio || 1;
    this.scale = Math.min(1, (window.innerWidth - 32) / W, (window.innerHeight - 32) / H);
    this.cv.style.width = `${W * this.scale}px`;
    this.cv.style.height = `${H * this.scale}px`;
    const px = Math.round(W * this.scale * dpr);
    if (this.cv.width !== px) {
      this.cv.width = px;
      this.cv.height = Math.round(H * this.scale * dpr);
    }
    const ctx = this.ctx;
    ctx.setTransform(dpr * this.scale, 0, 0, dpr * this.scale, 0, 0);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const K = HUD.inventory;
    const C = K.colors;
    this.hits = [];
    paper(ctx, 0, 0, W, H, C.bg, 2);
    ctx.lineWidth = 4;
    ctx.strokeStyle = C.line;
    ctx.strokeRect(2, 2, W - 4, H - 4);
    const S = K.cell;
    const G = K.gap;
    const L = 16;
    const T = 40;
    text(ctx, 'ИНВЕНТАРЬ', L, 22, 15, C.text, 'left', 800);
    text(ctx, this.touch ? '' : 'Tab — закрыть', W - 48, 22, 11, C.textDim, 'right', 700);

    // --- снаряжение: надетое (шлем, бронежилет, рюкзак — снимается) и форма роли (не снять) ---
    // Форма ВС выдана по частям (Gear.issueUniform) — в слотах настоящие вещи, «формы роли» нет.
    const issued = !!p.kitUnit;
    const role = issued ? { head: 0, torso: 0 } : roleArmor(p);
    const army = p.faction === 'rebel' && !!p.profession && ARMY.has(p.profession);
    const worn = issued ? { head: null, face: null, torso: null, back: null } : {
      head: role.head > 0 ? 'helmet' : null,
      face: (p.faction === 'cp' && p.division === 'pcu') || p.faction === 'ota' ? 'un_gasmask' : null,
      torso: role.torso > 0 ? 'vest' : null,
      back: army || p.faction === 'ota' ? 'backpack' : null,
    };
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    /** Рабочий слот: надетое — снять; нет — форма роли или пусто (надеть из рюкзака). */
    const gearSlot = (x: number, y: number, label: string, slot: GearSlot, uniform: string | null, uniformArmor: number, ghost: string, h: number = S) => {
      const on = p.gear[slot];
      const hot = !!on && this.hover?.x === x && this.hover?.y === y;
      const cloth = (CLOTH_SLOTS as readonly string[]).includes(slot);
      cell(ctx, x, y, S, h, label, on || uniform ? null : ghost, hot || (this.zone === 'body' && !!this.press?.hit.drag?.body && this.fits(this.press.hit.drag, slot)));
      if (on) {
        const g = ITEMS[on].gear!;
        drawIcon(ctx, iconOf(on), x + S / 2, y + h / 2 + 4, 0.86);
        ctx.lineWidth = 3;
        ctx.strokeStyle = C.equipped;
        ctx.strokeRect(x + 4, y + 4, S - 8, h - 8);
        const stat = g.cloth || !(g.capacity || g.head || g.torso) ? '' : g.capacity ? ` +${g.capacity} ячейки.` : ` Броня ${pct(g.head ?? g.torso ?? 0)}.`;
        this.hits.push({ x, y, w: S, h, title: `${ITEMS[on].name} (надето)`, desc: `${ITEMS[on].desc}${stat}`, act: `${this.tap} — снять`, altText: this.touch ? '' : 'ПКМ — снять и выбросить', click: () => this.host.takeOffGear(slot), alt: () => this.host.dropWorn(slot), drag: { icon: on, bag: () => this.host.takeOffGear(slot), out: () => this.host.dropWorn(slot) } });
      } else if (uniform) {
        ctx.globalAlpha = 0.75;
        if (uniform === 'jumpsuit') drawRoleSuit(ctx, x + S / 2, y + h / 2 + 1, 0.8, roleColor(look));
        else drawIcon(ctx, uniform, x + S / 2, y + h / 2 + 2, 0.8);
        ctx.globalAlpha = 1;
        text(ctx, 'форма', x + 6, y + h - 10, 9, C.ink, 'left', 800);
        this.hits.push({ x, y, w: S, h, title: 'Форма роли', desc: uniformArmor > 0 ? `Броня формы ${pct(uniformArmor)}: не снять. Надетое из рюкзака заменит, если крепче.` : 'Часть формы роли. Можно надеть поверх снаряжение из рюкзака.', act: '' });
      } else {
        const desc = cloth ? 'Наденьте вещь из рюкзака: ЛКМ по предмету. Купить — в ателье: в Старом городе у площади и в Верхнем городе.' : 'Наденьте снаряжение из рюкзака: ЛКМ по предмету. Найти — на телах, купить — у барыги. Надевается поверх одежды.';
        this.hits.push({ x, y, w: S, h, title: `${label.toLowerCase()}: пусто`, desc, act: '' });
      }
    };
    // Верхний ряд: паспорт и токены; лицо и рация — над правой колонкой.
    const pp = p.passport;
    cell(ctx, L, T, S, S - 4, 'ПАСПОРТ', pp ? null : 'cid');
    if (pp) drawIcon(ctx, pp.forged ? 'fake_cid' : 'cid', L + S / 2, T + S / 2, 0.85);
    const whose = !pp ? '' : pp.forged ? ' Поддельный: при проверке могут заметить.' : pp.owner !== p.pid ? ' Чужой: на проверке могут сличить фото.' : '';
    this.hits.push({ x: L, y: T, w: S, h: S - 4, title: pp ? `Паспорт № ${pp.no}: ${pp.name}` : 'Паспорта нет', desc: pp ? `Работа: ${pp.job}.${whose}${p.law.wanted ? ' Вы в розыске.' : p.law.hasCid ? '' : ' Просрочен.'}` : PASSPORT.lines.none, act: '' });
    cell(ctx, L + S + G, T, S, S - 4, 'ТОКЕНЫ', null);
    drawIcon(ctx, 'tokens', L + S + G + S / 2, T + S / 2 - 2, 0.8);
    text(ctx, String(p.money), L + 2 * S + G - 8, T + S - 16, 13, C.ink, 'right', 900);
    this.hits.push({ x: L + S + G, y: T, w: S, h: S - 4, title: `Токены: ${p.money}`, desc: 'Деньги Протектората.', act: '' });
    const dollX = L + S + G;
    const dollW = 2 * S + G + 120;
    const rx = dollX + dollW + G;
    // Верхний ряд справа: лицо (форма роли), броня — поверх одежды: шлем и бронежилет.
    gearSlot(L + 2 * (S + G), T, 'ЛИЦО', 'face', worn.face, 0, 'ghost_face', S - 4);
    const y0 = T + S + 2;
    gearSlot(rx - S - G, T, 'ШЛЕМ', 'head', worn.head, role.head, 'ghost_head', S - 4);
    gearSlot(rx, T, 'БРОНЯ', 'torso', worn.torso, role.torso, 'ghost_torso', S - 4);
    // Одежда: слева — убор, верх, низ; справа — шея, обувь, рюкзак. Без низа — одежда роли («форма»).
    gearSlot(L, y0, 'УБОР', 'hat', p.faction === 'cwu' && !p.gear.head ? 'cwu_cap' : null, 0, 'ghost_hat');
    gearSlot(L, y0 + S + 4, 'ВЕРХ', 'outer', null, 0, 'ghost_outer');
    gearSlot(L, y0 + 2 * (S + 4), 'НИЗ', 'top', issued ? null : 'jumpsuit', 0, 'ghost_top');
    gearSlot(rx, y0, 'ШЕЯ', 'neck', null, 0, 'ghost_neck');
    gearSlot(rx, y0 + S + 4, 'ОБУВЬ', 'feet', null, 0, 'ghost_feet');
    gearSlot(rx, y0 + 2 * (S + 4), 'РЮКЗАК', 'back', worn.back, 0, 'ghost_back');

    // --- пешка с оружием в руках ---
    const dollH = 3 * S + 8;
    ctx.save();
    ctx.beginPath();
    ctx.rect(dollX, y0, dollW, dollH);
    ctx.clip();
    paper(ctx, dollX, y0, dollW, dollH, C.doll, 13);
    const gx = dollX + dollW / 2;
    const gy = y0 + dollH - 44;
    ctx.fillStyle = C.shadow;
    ctx.beginPath();
    ctx.ellipse(gx, gy + 4, 46, 12, 0, 0, Math.PI * 2);
    ctx.fill();
    drawPawnFigure(ctx, look, p.weapon, gx, gy, K.pawnScale, DIRS[this.dir], combat.reloading(p), dollH - 48);
    ctx.restore();
    ctx.lineWidth = 4;
    ctx.strokeStyle = C.line;
    ctx.strokeRect(dollX, y0, dollW, dollH);
    text(ctx, p.name, dollX + 10, y0 + 14, 12, C.text, 'left', 800);
    const ar = armorOf(p);
    text(ctx, `броня: голова ${pct(ar.head)} · корпус ${pct(ar.torso)}`, gx, y0 + dollH - 24, 10, C.textDim, 'center', 700);
    // Вес тела (config/body.ts): тяжелее — медленнее разгон, бег и поворот ствола.
    if (combat.weight) {
      const kg = combat.gearKg(p);
      text(ctx, `нагрузка: ${Math.round(kg)} кг${kg >= BODY.fullLoad * 0.6 ? ' — тяжело' : ''}`, gx, y0 + dollH - 10, 10, kg >= BODY.fullLoad * 0.6 ? C.selected : C.textDim, 'center', 700);
    }
    for (const sg of [-1, 1]) {
      const ax = sg < 0 ? dollX + 4 : dollX + dollW - 34;
      const ay = y0 + dollH - 84;
      const hot = this.hover?.x === ax && this.hover?.y === ay;
      text(ctx, sg < 0 ? '‹' : '›', ax + 15, ay + 20, 34, hot ? C.selected : C.ink, 'center', 900);
      this.hits.push({ x: ax, y: ay, w: 30, h: 40, title: 'Повернуть пешку', desc: '', act: '', click: () => (this.dir = (this.dir + (sg > 0 ? 1 : 3)) % 4) });
    }

    // --- стволы: основное, пистолет, ближний бой; гранаты ---
    const guns = combat.weaponsOf(p);
    const pickGun = (f: (w: WeaponDef) => boolean) => (p.weapon && f(WEAPONS[p.weapon]) ? p.weapon : guns.find((g) => f(WEAPONS[g])) ?? null);
    const main = pickGun((w) => !SIDE_ARMS.has(w.class) && !MELEE.has(w.class));
    const side = pickGun((w) => SIDE_ARMS.has(w.class));
    const melee = pickGun((w) => MELEE.has(w.class));
    const shown = new Set<string>([main, side, melee].filter((g): g is WeaponId => !!g));
    const wy = y0 + dollH + 8;
    const ww = rx + S - L;
    const mainW = Math.round(ww * 0.64);
    this.gunSlot(ctx, p, combat, L, wy, mainW, S + 16, 'ОСНОВНОЕ', main, 'ak74', 62);
    this.gunSlot(ctx, p, combat, L + mainW + G, wy, ww - mainW - G, S + 16, 'ПИСТОЛЕТ', side, 'usp', 52);
    const ky = wy + S + 16 + G;
    this.gunSlot(ctx, p, combat, L, ky, S, S - 10, 'БЛИЖНИЙ', melee, 'knife', 34);
    GRENADE_KINDS.forEach((g, i) => {
      const x = L + (S + G) * (i + 1);
      const n = p.inventory.count(g);
      const sel = n > 0 && p.grenadeKind === g;
      cell(ctx, x, ky, S, S - 10, i ? '' : 'ГРАНАТЫ', n ? null : g, sel);
      if (n) {
        drawIcon(ctx, g, x + S / 2, ky + (S - 10) / 2 + 2, 0.7);
        badge(ctx, `×${n}`, x + S - 6, ky + S - 16);
      }
      this.hits.push({ x, y: ky, w: S, h: S - 10, title: ITEMS[g].name, desc: ITEMS[g].desc, act: n ? (sel ? 'Выбрана для T' : `${this.tap} — выбрать для T`) : 'нет', click: n ? () => this.host.chooseGrenade(g) : undefined, ...(n ? this.dropping(g, n) : {}) });
    });

    // --- рюкзак: остальное (всего ячеек — вместе со стволами и гранатами) ---
    const bag = p.inventory.slots.filter((s) => !shown.has(s.id) && !(GRENADE_KINDS as readonly string[]).includes(s.id));
    const used = p.inventory.slots.length;
    const cap = p.inventory.capacity;
    const cells = Math.max(bag.length, cap - (used - bag.length));
    const bx = rx + S + 20;
    const cols = 4;
    // Строк больше обычного — ячейки ниже: место подсказки остаётся.
    const pitch = Math.min(S - 2, Math.floor((H - T - 16 - 8 - 132) / Math.ceil(cells / cols)));
    const ch = pitch - 4;
    this.bagX = bx - 10;
    text(ctx, `РЮКЗАК · занято ${used} из ${cap}`, bx, 22, 13, used >= cap ? C.warn : C.text, 'left', 800);
    for (let k = 0; k < cells; k++) {
      const x = bx + (k % cols) * (S + 4);
      const y = T + Math.floor(k / cols) * pitch;
      const st = bag[k];
      const hot = !!st && this.hover?.x === x && this.hover?.y === y;
      cell(ctx, x, y, S, ch, '', null, hot || (this.zone === 'bag' && !st && !!this.press?.hit.drag?.bag), st ? C.slot : C.slotEmpty);
      if (!st) continue;
      const def = ITEMS[st.id];
      if (def.kind === 'weapon') drawGunIcon(ctx, st.id as WeaponId, x + S / 2, y + ch / 2, S - 16, { maxH: ch - 24 });
      else drawIcon(ctx, iconOf(st.id), x + S / 2, y + ch / 2, (ch - 12) / 64);
      if (st.qty > 1) badge(ctx, String(st.qty), x + S - 6, y + ch - 14);
      let act = '';
      let click: (() => void) | undefined;
      if (def.food || def.heal || st.id === 'fake_cid') {
        act = def.food ? `${this.tap} — съесть` : `${this.tap} — применить`;
        click = () => this.host.useItem(st.id);
      } else if (def.kind === 'weapon') {
        act = `${this.tap} — взять в руки`;
        click = () => this.host.equipItem(st.id as WeaponId);
      } else if (def.gear) {
        // Что придётся снять: занятый слот и вещи на тех же зонах головы (шляпа под шлем не надевается).
        const swap = [def.gear.slot, ...clashes(p.gear, st.id as GearId)].map((s) => p.gear[s]).filter((x): x is GearId => !!x);
        act = `${this.tap} — надеть${swap.length ? ` (снимет: ${swap.map((x) => ITEMS[x].name).join(', ')})` : ''}`;
        click = () => this.host.wearGear(st.id as GearId);
      }
      this.hits.push({ x, y, w: S, h: ch, ...this.dropping(st.id, st.qty, def.gear || def.kind === 'weapon' ? click : undefined), title: `${def.name}${st.qty > 1 ? ` ×${st.qty}` : ''}`, desc: def.kind === 'weapon' ? `${def.desc} ${weaponStats(WEAPONS[st.id as WeaponId])}` : def.desc, act, click });
    }

    // --- подсказка: что под мышью ---
    const rows = Math.ceil(cells / cols);
    const hy = T + rows * pitch + 4;
    const hw = cols * (S + 4) - 4;
    const hh = H - hy - 16;
    cell(ctx, bx, hy, hw, hh, '', null, false, C.slotEmpty);
    const h = this.hover;
    if (h) {
      text(ctx, h.title, bx + 12, hy + 22, 14, C.text, 'left', 800);
      const lines = wrap(ctx, h.desc, hw - 24, '600 11px "Segoe UI", Arial, sans-serif');
      const acts = [h.act, h.altText].filter((a): a is string => !!a).flatMap((a) => wrap(ctx, a, hw - 24, '800 11px "Segoe UI", Arial, sans-serif'));
      lines.slice(0, Math.max(1, Math.floor((hh - 40 - acts.length * 15) / 15))).forEach((l, i) => text(ctx, l, bx + 12, hy + 44 + i * 15, 11, C.text, 'left', 600));
      acts.forEach((a, i) => text(ctx, a, bx + 12, hy + hh - 14 - (acts.length - 1 - i) * 15, 11, C.selected, 'left', 800));
    } else {
      text(ctx, this.touch ? 'Коснитесь предмета' : 'Наведите на предмет', bx + 12, hy + 22, 12, C.textDim, 'left', 700);
      const tips = this.touch ? ['Касание — съесть, надеть, взять в руки', 'Перетащите вправо — выбросить'] : ['ЛКМ — съесть, надеть, взять в руки', 'ПКМ — выбросить, Shift+ПКМ — одну штуку', 'Вещь можно тащить мышью', 'Q зажать — колесо оружия'];
      tips.slice(0, Math.floor((hh - 34) / 16)).forEach((t, i) => text(ctx, t, bx + 12, hy + 44 + i * 16, 11, C.textDim, 'left', 600));
    }

    // --- рядом: тела и земля ---
    const N = HUD.inventory.near;
    const nx = W - 16 - N.width;
    this.nearX = nx - 10;
    text(ctx, 'РЯДОМ', nx, 22, 13, C.text, 'left', 800);
    const target = (this.zone === 'near' || this.zone === 'out') && !!this.press?.hit.drag?.out;
    // Крестик на телефоне крупный и не ужимается вместе с окном — колонка начинается под ним.
    const ny = this.touch ? Math.max(T, Math.ceil(N.close / this.scale)) : T;
    this.hits.push(...this.near.draw(ctx, nx, ny, N.width, H - ny - 16, near, this.hover, this.tap, this.touch, target));
  }

  /** Ячейка ствола: модель в цвете, патроны, в руках — красная рамка; пусто — бледный эскиз. */
  private gunSlot(ctx: CanvasRenderingContext2D, p: Character, combat: CombatSystem, x: number, y: number, w: number, h: number, label: string, id: WeaponId | null, ghost: WeaponId, maxH: number): void {
    const C = HUD.inventory.colors;
    const inHands = !!id && p.weapon === id;
    const hot = !!id && this.hover?.x === x && this.hover?.y === y;
    cell(ctx, x, y, w, h, label, null, hot);
    if (!id) {
      drawGunIcon(ctx, ghost, x + w / 2, y + h / 2, w * 0.7, { silhouette: C.ink, outline: null, maxH, alpha: C.ghost });
      this.hits.push({ x, y, w, h, title: `${label.toLowerCase()}: пусто`, desc: '', act: '' });
      return;
    }
    const wd = WEAPONS[id];
    drawGunIcon(ctx, id, x + w / 2, y + h / 2 - 3, w * 0.78, { maxH });
    if (wd.ammo) {
      const mag = inHands ? p.mag : p.mags[id] ?? 0;
      text(ctx, `${mag} | ${combat.reserveOf(p, id)}`, x + w - 8, y + h - 12, 12, C.ink, 'right', 900);
    }
    if (inHands) {
      ctx.lineWidth = 3;
      ctx.strokeStyle = C.equipped;
      ctx.strokeRect(x + 4, y + 4, w - 8, h - 8);
      text(ctx, 'в руках', x + 10, y + h - 12, 11, C.equipped, 'left', 800);
    }
    this.hits.push({ x, y, w, h, title: wd.name, desc: `${ITEMS[id].desc} ${weaponStats(wd)}`, act: inHands ? `${this.tap} — убрать` : `${this.tap} — взять в руки`, click: () => this.host.equipItem(inHands ? null : id), ...this.dropping(id, p.inventory.count(id)) });
  }

  /** Выбросить вещь из рюкзака: ПКМ — стопку, с Shift — одну; тащить — прочь (use — на пешку: надеть, взять в руки). */
  private dropping(id: ItemId, n: number, use?: () => void): Pick<Hit, 'alt' | 'altText' | 'drag'> {
    return {
      alt: (one) => this.host.dropItem(id, one ? 1 : n),
      altText: this.touch ? '' : n > 1 ? `ПКМ — выбросить ×${n}, Shift+ПКМ — одну` : 'ПКМ — выбросить',
      drag: { icon: id, body: use, out: () => this.host.dropItem(id, n) },
    };
  }

  /** Вещь, которую тащат, надевается в этот слот. */
  private fits(d: Drag, slot: GearSlot): boolean {
    return ITEMS[d.icon as ItemId]?.gear?.slot === slot;
  }


}

/** Цвет одежды роли — как на пешке (комбинезон без своего низа). */
function roleColor(look: PawnLook): string {
  const { base } = outfitOf(look);
  return typeof base === 'string' && base !== 'rank' ? base : look.color;
}

/** Характеристики оружия одной строкой (подсказка). */
function weaponStats(w: WeaponDef): string {
  // Холодное: серия из трёх ударов (config/melee), третий — тяжёлый; ПКМ — блок.
  if (w.mode === 'melee') return `Урон ${w.damage}, серия: ${MELEE_CFG.styles[w.class === 'blade' ? 'blade' : 'baton'].map((s) => s.name).join(' — ')}; ПКМ — блок.`;
  const dmg = w.pellets > 1 ? `${w.damage}×${w.pellets}` : `${w.damage}`;
  const parts = [`урон ${dmg}`, `${w.fireRate} выстр/с`, `дальность ${w.effectiveRange}/${w.range}`, `магазин ${w.magazine}`, `перезарядка ${w.reload} с`];
  if (w.penetration > 0) parts.push(`пробитие ${Math.round(w.penetration * 100)}%`);
  return `${parts.join(', ')}.`;
}
