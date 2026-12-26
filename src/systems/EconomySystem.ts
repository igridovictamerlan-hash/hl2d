/** Описание системы — docs/economy.md. */
import { about } from '../core/journal';
import { CWU_HQ } from '../config/cwuHq';
import { cpUnit } from '../config/factions';
import type { Character } from '../entities/Character';
import type { EntityManager } from '../entities/EntityManager';
import type { GameMap } from '../world/GameMap';
import type { EventBus } from '../core/EventBus';
import type { Rng } from '../core/rng';
import { ECONOMY } from '../config/economy';
import { LABOR } from '../config/labor';
import { LOYALTY } from '../config/loyalty';
import { adjustLoyalty, hasLoyalty, loyaltyTier, loyalistPerk } from './Loyalty';
import { ITEMS, WEAPONS, AMMO_ITEM, type ItemId, type WeaponId } from '../config/items';
import { T } from '../world/tiles';
import { jobLine } from './Passports';
import type { Vec2 } from '../core/math';
import type { Ledger, Wallet } from './Ledger';

/**
 * Точка поломки — чинит ТС. fuse — щиток в переулке (ломается сам), node — узел Протектората
 * на проспекте или площади (выходит из строя только от саботажа, ремонт дороже).
 */
export interface RepairSpot {
  index: number;
  kind: 'fuse' | 'node';
  x: number;
  y: number;
  broken: boolean;
  /** Кто сейчас чинит. */
  worker: Character | null;
  progress: number;
}

/**
 * Экономика Верхнеречье:
 *  - раздача рационов по таймеру: окно у будки на площади, живая очередь, выдаёт работник ТС;
 *    рацион = паёк в инвентарь + токены, один раз за раздачу на CID;
 *  - сытость у всех падает, голодающий теряет здоровье; NPC сами едят, если есть еда;
 *  - зарплаты ВС, ТС (если работал), Коменданту;
 *  - поломки по городу, которые чинит ТС (оплата за ремонт);
 *  - магазин ТС: покупка за токены.
 */
export class EconomySystem {
  /** Окно раздачи открыто. */
  open = false;
  /** До следующего открытия / закрытия, с. */
  timer: number = ECONOMY.rations.firstDelay;
  /** Номер раздачи (1, 2, …). */
  cycle = 0;
  readonly queue: Character[] = [];
  /** Кто стоит на выдаче. */
  dispenser: Character | null = null;
  /** Рационов на складе будки (пополняют курьеры с завода, LaborSystem). */
  rationStock: number = LABOR.booth.startStock;
  /** Задаёт LaborSystem: склад будки пуст. */
  onEmpty: () => void = () => {};
  /** Задаёт World: новые «чистые» документы — розыск снят (LawSystem.pardon). */
  onPapers: (c: Character) => void = (c) => {
    c.law.wanted = false;
  };
  /**
   * Паёк по карточке (systems/Rations): можно ли выдать по карточке (по умолчанию — да), отметка о выдаче, окно вот-вот
   * откроется (очередь занимают заранее), карточный режим (отметки «получил в эту раздачу» снимаются при закрытии —
   * к следующей встают заранее) и время выдачи одного пайка, с.
   */
  cardGate: (c: Character) => boolean = () => true;
  onRation: (c: Character) => void = () => {};
  preOpen: () => boolean = () => false;
  cardMode: () => boolean = () => false;
  serveTime: () => number = () => ECONOMY.rations.serveTime;
  /**
   * Казарма (systems/Barracks): довольствие — со склада ТС (false — склад пуст, не выдано; по умолчанию — «из
   * воздуха»), удержание из жалованья, ток., и приписка к сообщению игроку о жалованье.
   */
  allowanceFrom: (c: Character, food: ItemId) => boolean = () => true;
  withhold: (c: Character, pay: number) => number = () => 0;
  payNote: (c: Character) => string = () => '';
  /**
   * Заработок и цены (systems/Earnings): токенов к пайку (паёк по трудовой; по умолчанию — ECONOMY.rations.tokens) и
   * множитель цены товара по прейскуранту ТС (по умолчанию ×1).
   */
  rationTokens: (c: Character) => number = () => ECONOMY.rations.tokens;
  priceIndex: (id: ItemId) => number = () => 1;
  readonly repairs: RepairSpot[] = [];
  private served = new Set<number>();
  private serveProgress = 0;
  private salaryTimer: number = ECONOMY.salary.interval;
  private breakTimer: number;
  /** Кто работал в этот период зарплаты (ТС). */
  private worked = new Set<number>();
  private time = 0;

  /** Окно раздачи, куда смотрит очередь (px), и направление очереди от окна. */
  readonly window: Vec2;
  readonly queueDir: Vec2;
  readonly dispenserSpot: Vec2;
  readonly shopCounter: Vec2 | null;

  constructor(
    private readonly map: GameMap,
    private readonly entities: EntityManager,
    private readonly bus: EventBus,
    private readonly rng: Rng,
    /** Счета: токены к пайку и жалованье — из казны, работа ТС — из фонда ТС, покупки — в кассу. */
    readonly ledger: Ledger,
  ) {
    const ts = map.tileSize;
    const w = map.poisOf('ration_window')[0];
    this.window = w ? { x: (w.x + 0.5) * ts, y: (w.y + 0.5) * ts } : { x: map.worldWidth / 2, y: map.worldHeight / 2 };
    // Будка — непроходимый тайл рядом с окном; очередь уходит в противоположную сторону.
    let dir = { x: 0, y: 1 };
    if (w) {
      for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
        if (map.tileAt(w.x + dx, w.y + dy) === T.METAL) dir = { x: -dx, y: -dy };
      }
    }
    this.queueDir = dir;
    this.dispenserSpot = { x: this.window.x, y: this.window.y };
    const s = map.poisOf('shop_counter')[0];
    this.shopCounter = s ? { x: (s.x + 0.5) * ts, y: (s.y + 0.5) * ts } : null;
    this.breakTimer = rng.range(ECONOMY.repairs.breakEvery[0], ECONOMY.repairs.breakEvery[1]);
    this.buildRepairSpots();
  }

  get now(): number {
    return this.time;
  }

  /** Задаёт Game/WarSystem: при комендантском часе раздача не открывается. */
  paused: () => boolean = () => false;

  /** Места поломок: пол переулка у стены, разнесённые друг от друга. */
  private buildRepairSpots(): void {
    const map = this.map;
    const ts = map.tileSize;
    const kinds = new Set(['residential', 'industrial', 'avenue']);
    for (let tries = 0; tries < 4000 && this.repairs.length < ECONOMY.repairs.spots; tries++) {
      const x = this.rng.int(3, map.width - 4);
      const y = this.rng.int(3, map.height - 4);
      if (map.tileAt(x, y) !== T.FLOOR || !kinds.has(map.zoneAtTile(x, y)?.kind ?? '')) continue;
      const nextToWall = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => map.tileAt(x + dx, y + dy) === T.WALL);
      if (!nextToWall) continue;
      const wx = (x + 0.5) * ts;
      const wy = (y + 0.5) * ts;
      if (this.repairs.some((r) => Math.hypot(r.x - wx, r.y - wy) < 14 * ts)) continue;
      this.repairs.push({ index: this.repairs.length, kind: 'fuse', x: wx, y: wy, broken: false, worker: null, progress: 0 });
    }
    // Узлы Протектората: у стены на проспекте или площади, разнесённые по городу (не в полосах КПП на стене).
    const N = ECONOMY.nodes;
    const gates = map.poisOf('border_gate');
    let nodes = 0;
    for (let tries = 0; tries < 6000 && nodes < N.count; tries++) {
      const x = this.rng.int(3, map.width - 4);
      const y = this.rng.int(3, map.height - 4);
      const t = map.tileAt(x, y);
      if (t !== T.STREET && t !== T.PLAZA) continue;
      const kind = map.zoneAtTile(x, y)?.kind;
      if (kind !== 'avenue' && kind !== 'plaza') continue;
      if (gates.some((g) => x > g.x - N.gateClear && x < g.x + g.w! + N.gateClear && y >= g.y - 1 && y <= g.y + g.h!)) continue;
      const wall = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => map.isOpaque(x + dx, y + dy));
      if (!wall) continue;
      const wx = (x + 0.5) * ts;
      const wy = (y + 0.5) * ts;
      if (this.repairs.some((r) => r.kind === 'node' && Math.hypot(r.x - wx, r.y - wy) < N.spacing * ts)) continue;
      this.repairs.push({ index: this.repairs.length, kind: 'node', x: wx, y: wy, broken: false, worker: null, progress: 0 });
      nodes++;
    }
  }

  get nodes(): RepairSpot[] {
    return this.repairs.filter((r) => r.kind === 'node');
  }

  /** Задаёт WarSystem: саботаж — тревога Коменданта. */
  onSabotage: (spot: RepairSpot, by: Character) => void = () => {};

  /** Саботаж узла Протектората. */
  sabotage(spot: RepairSpot, by: Character): void {
    if (spot.kind !== 'node' || spot.broken) return;
    spot.broken = true;
    spot.progress = 0;
    const zone = this.map.zoneAtWorld(spot.x, spot.y)?.name ?? 'город';
    this.bus.emit('log', { text: `Надзор: узел Протектората выведен из строя — ${zone}. Саботаж!`, kind: 'radio' });
    this.onSabotage(spot, by);
  }

  /** Позиция места в очереди (0 — у окна). */
  queueSlot(i: number): Vec2 {
    const R = ECONOMY.rations;
    const d = 36 + i * R.queueSpacing;
    return { x: this.window.x + this.queueDir.x * d, y: this.window.y + this.queueDir.y * d };
  }

  /** Получил паёк в эту раздачу — или (паёк по карточке) на сегодня по карточке всё выдано. */
  hasBeenServed(c: Character): boolean {
    return this.served.has(c.id) || !this.cardGate(c);
  }

  /** Закрыть раздачу досрочно (тревога): следующая — через обычный перерыв. */
  forceClose(): void {
    if (!this.open) return;
    this.open = false;
    this.queue.length = 0;
    this.timer = ECONOMY.rations.interval - ECONOMY.rations.duration;
    this.bus.emit('log', { text: 'Раздача рационов прервана.', kind: 'world' });
  }

  /** Встать в очередь (паёк по карточке — и заранее, пока окно вот-вот откроется). Возвращает номер (0 — первый) или -1. */
  joinQueue(c: Character): number {
    if ((!this.open && !this.preOpen()) || this.hasBeenServed(c)) return -1;
    const i = this.queue.indexOf(c);
    if (i >= 0) return i;
    if (this.queue.length >= ECONOMY.rations.queueSlots) return -1;
    // Лоялисты встают перед теми, у кого статус ниже (не перед первым — ему уже выдают).
    if (loyalistPerk(c, 'queue')) {
      const mine = c.loyalty;
      for (let k = 1; k < this.queue.length; k++) {
        const o = this.queue[k];
        if (!loyalistPerk(o, 'queue') || o.loyalty < mine - 60) {
          this.queue.splice(k, 0, c);
          return k;
        }
      }
    }
    this.queue.push(c);
    return this.queue.length - 1;
  }

  leaveQueue(c: Character): void {
    const i = this.queue.indexOf(c);
    if (i >= 0) this.queue.splice(i, 1);
  }

  /** Работник ТС встаёт на выдачу (если место свободно). */
  claimDispenser(c: Character): boolean {
    if (this.dispenser && this.dispenser !== c && this.dispenser.alive && this.dispenserBusy(this.dispenser)) return false;
    this.dispenser = c;
    return true;
  }

  releaseDispenser(c: Character): void {
    if (this.dispenser === c) this.dispenser = null;
  }

  /** Работник на месте выдачи. */
  dispenserBusy(c: Character): boolean {
    return Math.hypot(c.x - this.dispenserSpot.x, c.y - this.dispenserSpot.y) < 40;
  }

  markWorked(c: Character): void {
    this.worked.add(c.id);
  }

  /** Выдать рацион первому в очереди (вызывает работник ТС). */
  serveNext(worker: Character): Character | null {
    if (!this.queue.length || !this.open) return null;
    const slot = this.queueSlot(0);
    // Первый ещё идёт через полгорода — выдают тому, кто уже стоит у окна (он становится первым).
    let c = this.queue[0];
    if (Math.hypot(c.x - slot.x, c.y - slot.y) > 30) {
      const near = this.queue.find((o) => Math.hypot(o.x - slot.x, o.y - slot.y) <= 30);
      if (!near) {
        // У окна никого: вперёд — первый, кто уже стоит на своём месте в очереди (подойдёт к окну).
        const waiting = this.queue.find((o, i) => i > 0 && Math.hypot(o.x - this.queueSlot(i).x, o.y - this.queueSlot(i).y) <= 30);
        if (waiting) {
          this.queue.splice(this.queue.indexOf(waiting), 1);
          this.queue.unshift(waiting);
        }
        return null;
      }
      this.queue.splice(this.queue.indexOf(near), 1);
      this.queue.unshift(near);
      c = near;
    }
    if (this.rationStock <= 0) {
      this.onEmpty();
      return null;
    }
    this.rationStock--;
    this.queue.shift();
    this.served.add(c.id);
    this.onRation(c);
    const R = ECONOMY.rations;
    c.inventory.add(R.item, 1);
    // Лоялистам — надбавка к рациону.
    const tokens = this.rationTokens(c) + (hasLoyalty(c) ? loyaltyTier(c).rationBonus : 0);
    // Токены к пайку — из казны, выдавшему — из фонда ТС.
    const got = this.ledger.fromTreasury(c, tokens, 'ration');
    this.ledger.fromCwu(worker, ECONOMY.cwuPay.rationServed, 'piece');
    this.markWorked(worker);
    if (c.isPlayer) this.bus.emit('log', { text: tokens > 0 ? `Вы получили рацион и ${got} токенов${this.ledger.shortNote(got, tokens, 'treasury')}.` : 'Вы получили рацион.', kind: 'world' });
    adjustLoyalty(c, LOYALTY.points.ration, 'рацион получен', this.bus);
    adjustLoyalty(worker, LOYALTY.points.cwuWork, 'работа ТС', this.bus);
    return c;
  }

  /** Съесть/использовать предмет. */
  /** Поесть «на месте» (котёл лагеря, запасы схрона): сытость +perSec в секунду, до максимума. */
  feed(c: Character, perSec: number, dt: number): void {
    c.hunger = Math.min(ECONOMY.hunger.max, c.hunger + perSec * dt);
  }

  /** Есть ли у персонажа еда в инвентаре. */
  hasFood(c: Character): boolean {
    return c.inventory.slots.some((s) => !!ITEMS[s.id].food);
  }

  use(c: Character, id: ItemId): boolean {
    const def = ITEMS[id];
    // Поддельный паспорт: на своё имя, «чистый», розыск снят.
    if (id === 'fake_cid') {
      if (!c.inventory.remove(id, 1)) return false;
      c.law.hasCid = true;
      this.onPapers(c);
      c.passport = { no: c.cid, name: c.name, job: jobLine(c.faction, c.profession), faction: c.faction === 'cwu' ? 'cwu' : 'citizen', profession: c.profession, owner: c.pid, forged: true };
      return true;
    }
    if (!def.food && !def.heal) return false;
    if (!c.inventory.remove(id, 1)) return false;
    if (def.food) c.hunger = Math.min(ECONOMY.hunger.max, c.hunger + def.food);
    if (def.heal) {
      c.health = Math.min(c.maxHealth, c.health + def.heal);
      // Бинт и аптечка останавливают кровотечение.
      c.bleed = 0;
    }
    return true;
  }

  /** Выплачено жалованье (systems/Needs: стражник шлёт часть родне). */
  onPaid: ((c: Character, paid: number) => void) | null = null;

  /** Без оклада ТС (частный лавочник — systems/Commerce: его доход — прибыль лавки). */
  wageless: ((c: Character) => boolean) | null = null;

  /** Касса магазина ТС (StreetShops) — туда выручка прилавка, если лавку не назвали. */
  cwuTill: Wallet | null = null;

  /** Цена в магазине ТС для персонажа (лоялистам — скидка; прейскурант ТС — priceIndex). */
  shopPrice(c: Character, id: ItemId, mul = 1): number | undefined {
    const base = ITEMS[id].price;
    if (base === undefined) return undefined;
    return Math.max(1, Math.round(base * this.priceIndex(id) * (1 - (hasLoyalty(c) ? loyaltyTier(c).discount : 0)) * mul));
  }

  /**
   * mul — цена у этого продавца (своим — скидка, недругам — надбавка: Relations.priceMul). Деньги — в кассу лавки
   * till (без неё — прямо в фонд ТС); counter — доля с продажи работнику ТС у прилавка магазина ТС.
   */
  buy(c: Character, id: ItemId, mul = 1, till: Wallet = this.cwuTill ?? this.ledger.cwu, counter = true): string | null {
    const price = this.shopPrice(c, id, mul);
    if (price === undefined) return 'Этого в магазине нет.';
    if (c.money < price) return `Не хватает токенов: нужно ${price}.`;
    if (c.inventory.add(id, 1) === 0) return 'Инвентарь полон.';
    this.ledger.pay(c, till, price, 'purchase');
    // Продавец ТС у прилавка получает процент — из выручки.
    if (counter && this.shopCounter) {
      for (const o of this.entities.near(this.shopCounter.x, this.shopCounter.y, 48)) {
        if (o.faction === 'cwu' && o !== c) {
          this.ledger.pay(till, o, ECONOMY.cwuPay.sale, 'commission');
          this.markWorked(o);
          break;
        }
      }
    }
    return null;
  }

  /** Чёрный рынок: купить позицию k из ECONOMY.blackMarket.stock. */
  buyBlack(c: Character, k: number): string | null {
    const s = ECONOMY.blackMarket.stock[k];
    if (!s) return 'Нет такого товара.';
    if (c.money < s.price) return `Не хватает токенов: нужно ${s.price}.`;
    const got = c.inventory.add(s.id, s.qty);
    if (got < s.qty) {
      if (got > 0) c.inventory.remove(s.id, got);
      return 'Инвентарь полон.';
    }
    // Барыги на карте нет — торгуют «со стороны»: деньги уходят из города и приходят в него.
    this.ledger.burn(c, s.price, 'black');
    return null;
  }

  /** Чёрный рынок: продать одну штуку. */
  sellBlack(c: Character, id: ItemId): string | null {
    const price = ECONOMY.blackMarket.sell[id];
    if (price === undefined) return 'Это здесь не берут.';
    if (!c.inventory.remove(id, 1)) return 'Нечего продавать.';
    if (c.weapon === id && !c.inventory.has(id)) c.equip(null);
    this.ledger.mint(c, price, 'black');
    return null;
  }

  /**
   * Пополнить боекомплект: для каждого ствола в инвентаре — запас до mags магазинов
   * (тайник повстанцев, стойка дежурного в Управе). Остальные вещи не трогает.
   */
  refillAmmo(c: Character, mags: number): number {
    let added = 0;
    for (const s of [...c.inventory.slots]) {
      const w = WEAPONS[s.id as WeaponId];
      if (!w?.ammo) continue;
      const item = AMMO_ITEM[w.ammo];
      const need = w.magazine * mags - c.inventory.count(item);
      if (need > 0) added += c.inventory.add(item, need);
    }
    return added;
  }

  /** Починено (наряд игрока, systems/Workshop). */
  onRepaired: ((worker: Character) => void) | null = null;

  /** Ремонт: вызывать каждый тик, пока работник у поломки. true — закончил. */
  repairStep(worker: Character, spot: RepairSpot, dt: number): boolean {
    if (!spot.broken) return true;
    spot.worker = worker;
    spot.progress += dt;
    this.markWorked(worker);
    if (spot.progress < ECONOMY.repairs.time) return false;
    spot.broken = false;
    spot.worker = null;
    spot.progress = 0;
    const due = spot.kind === 'node' ? ECONOMY.cwuPay.node : ECONOMY.cwuPay.repair;
    const pay = this.ledger.fromCwu(worker, due, 'piece');
    adjustLoyalty(worker, LOYALTY.points.cwuWork, 'ремонт', this.bus);
    this.onRepaired?.(worker);
    const what = spot.kind === 'node' ? 'узел Протектората' : 'неисправность';
    this.bus.emit('log', { text: `${worker.isPlayer ? 'Вы починили' : `${worker.name} (ТС) починил`} ${what}. +${pay} токенов`, kind: 'world', ...about(worker) });
    return true;
  }

  brokenSpots(): RepairSpot[] {
    return this.repairs.filter((r) => r.broken);
  }

  update(dt: number): void {
    this.time += dt;
    const R = ECONOMY.rations;
    // Раздача по таймеру.
    this.timer -= dt;
    if (this.timer <= 0 && this.paused()) this.timer = 5;
    if (this.timer <= 0) {
      this.open = !this.open;
      if (this.open) {
        this.cycle++;
        this.served.clear();
        this.timer = R.duration;
        this.bus.emit('announce', { text: 'Раздача рационов открыта' });
        this.bus.emit('log', { text: 'Администрация: граждане, пройдите к пункту раздачи рационов на площади.', kind: 'world' });
      } else {
        this.timer = R.interval - R.duration;
        this.queue.length = 0;
        if (this.cardMode()) this.served.clear();
        this.bus.emit('log', { text: 'Раздача рационов окончена.', kind: 'world' });
      }
    }
    // Очередь: выбывшие — вон.
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const c = this.queue[i];
      const gone = !c.alive || c.law.phase !== 'none' || (c.isPlayer && Math.hypot(c.x - this.window.x, c.y - this.window.y) > 320);
      if (gone) this.queue.splice(i, 1);
    }
    // NPC-работник выдаёт сам.
    const d = this.dispenser;
    if (d && (!d.alive || d.law.phase !== 'none')) this.dispenser = null;
    if (this.open && d && !d.isPlayer && this.dispenserBusy(d) && this.queue.length > 0) {
      this.serveProgress += dt;
      if (this.serveProgress >= this.serveTime()) {
        this.serveProgress = 0;
        this.serveNext(d);
      }
    } else this.serveProgress = 0;

    // Сытость и голод.
    const H = ECONOMY.hunger;
    for (const c of this.entities.list) {
      if (!c.alive) continue;
      c.hunger = Math.max(0, c.hunger - H.decayPerSec * (c.asleep && c.law.phase === 'none' ? H.sleepMul : 1) * dt);
      // Баланда: сидящих в КПЗ и тюрьме кормят (раньше пленные подпольщики сидели с нулевой сытостью).
      const J = ECONOMY.meals.jail;
      if (c.law.phase === 'jailed' && c.hunger < J.floor) c.hunger = Math.min(J.floor, c.hunger + J.rate * dt);
      if (c.hunger <= 0) c.health = Math.max(1, c.health - H.starveDamage * dt);
      // NPC сам перевязывается, если есть чем.
      if (!c.isPlayer && c.health < c.maxHealth * 0.45) {
        const med = c.inventory.slots.find((s) => ITEMS[s.id].heal);
        if (med) this.use(c, med.id);
      }
      if (!c.isPlayer && c.hunger < H.npcEatBelow) {
        for (const s of c.inventory.slots) {
          if (ITEMS[s.id].food) {
            this.use(c, s.id);
            break;
          }
        }
      }
    }

    // Зарплаты.
    this.salaryTimer -= dt;
    if (this.salaryTimer <= 0) {
      this.salaryTimer = ECONOMY.salary.interval;
      const S = ECONOMY.salary;
      const L = this.ledger;
      const state: [Character, number][] = [];
      const union: [Character, number][] = [];
      for (const c of this.entities.list) {
        if (!c.alive) continue;
        let pay = 0;
        // Десант (временный, systems/Airlift) — жалованье не из казны города.
        if (c.temp) continue;
        if (c.faction === 'cp') pay = S.cp + S.cpPerRank * cpUnit(c.rank).command;
        else if (c.faction === 'admin') pay = S.admin;
        else if (c.faction === 'cwu' && this.worked.has(c.id) && !this.wageless?.(c)) pay = S.cwu + (c.profession === 'cwu_head' ? CWU_HQ.head.salaryBonus : 0);
        // Довольствие: кому положено и у кого нет еды — паёк (рабочему ТС — если работал).
        const food = ECONOMY.meals.allowance[c.faction];
        if (food && c.hunger < ECONOMY.meals.below && !this.hasFood(c) && (c.faction !== 'cwu' || this.worked.has(c.id))) {
          if (this.allowanceFrom(c, food)) {
            c.inventory.add(food, 1);
            if (c.isPlayer) this.bus.emit('log', { text: `Довольствие: ${ITEMS[food].name.toLowerCase()}.`, kind: 'world' });
          } else if (c.isPlayer) this.bus.emit('log', { text: 'Довольствие не выдано: склад ТС пуст.', kind: 'world' });
        }
        // Казарма: за жильё и паёк по довольствию — удержание из жалованья ВС (остаётся в казне).
        if (pay > 0) pay -= Math.min(pay, this.withhold(c, pay));
        if (pay > 0) (c.faction === 'cwu' ? union : state).push([c, pay]);
      }
      // Перед выплатами: инкассация касс, дотация казне, содержание ТС — с учётом предстоящего жалованья (Ledger.settle).
      const sum = (list: [Character, number][]) => list.reduce((s, [, pay]) => s + pay, 0);
      L.settle({ treasury: sum(state), cwu: sum(union) });
      // ВС и Коменданту платит казна, рабочим ТС — фонд ТС; счёт пуст — всем поровну меньше.
      for (const [who, due, why] of [['treasury', state, 'salary'], ['cwu', union, 'wage']] as const) {
        const paid = L.payroll(who, due, why);
        due.forEach(([c, pay], i) => {
          if (c.isPlayer) this.bus.emit('log', { text: `Зарплата: +${paid[i]} токенов${L.shortNote(paid[i], pay, who)}${this.payNote(c)}.`, kind: 'world' });
          this.onPaid?.(c, paid[i]);
        });
      }
      this.worked.clear();
    }

    // Поломки.
    this.breakTimer -= dt;
    if (this.breakTimer <= 0) {
      this.breakTimer = this.rng.range(ECONOMY.repairs.breakEvery[0], ECONOMY.repairs.breakEvery[1]);
      const intact = this.repairs.filter((r) => !r.broken && r.kind === 'fuse');
      if (intact.length > 0 && this.brokenSpots().filter((r) => r.kind === 'fuse').length < ECONOMY.repairs.maxBroken) {
        const r = this.rng.pick(intact);
        r.broken = true;
        r.progress = 0;
        const zone = this.map.zoneAtWorld(r.x, r.y)?.name ?? 'город';
        this.bus.emit('log', { text: `ТС: неисправность — ${zone}. Требуется ремонт.`, kind: 'world', at: { x: r.x, y: r.y } });
      }
    }
    for (const r of this.repairs) if (r.worker && (!r.worker.alive || Math.hypot(r.worker.x - r.x, r.worker.y - r.y) > 40)) r.worker = null;
  }
}
