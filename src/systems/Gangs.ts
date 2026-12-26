/** Описание системы — docs/city-life.md. */
import { HoldoutBrain } from '../ai/brains/HoldoutBrain';
import { phrase } from './phrases';
import { FACTIONS } from '../config/factions';
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import { about, type LogWhere } from '../core/journal';
import type { Dwelling } from './Housing';
import type { StreetShop } from './StreetShops';
import type { Convoy } from './Arsenal';
import type { UndergroundGroup } from './InsurgencySystem';
import { Inventory } from '../entities/Inventory';
import { ROUTINE } from '../config/routine';
import { GANGS, FENCE, type GangDef } from '../config/gangs';
import { ITEMS, WEAPONS, type ItemId, type WeaponId } from '../config/items';
import { ECONOMY } from '../config/economy';
import { RESPONSE } from '../config/response';
import { COMBAT } from '../config/combat';
import type { Wallet } from './Ledger';
import { lineOfSight } from '../world/visibility';
import { spawnRole } from './Roster';
import { INFORMANTS } from '../config/informants';
import { GangOpBrain } from '../ai/brains/GangOpBrain';
import { CitizenBrain } from '../ai/brains/CitizenBrain';
import { GangPlayer } from './GangPlayer';
import { GangLand, type LandPoint } from './GangLand';
import { GangRanks } from './GangRanks';
import { GangJobs } from './GangJobs';
import { GangStreet } from './GangStreet';
import { GANG_JOBS, GANG_LAND } from '../config/gangWar';
import { GangProwl } from './GangProwl';
import type { Prowl } from './Prowls';

export type GangOpKind = 'racket' | 'raid' | 'hit' | 'convoy' | 'buy' | 'sell' | 'storm' | 'defend' | 'rescue' | 'punish' | 'loot' | 'prowl';

/** Объект налёта при красном коде (GANGS.red): склад Протектората, склад ТС, академия ВС, лавка. */
export type LootKind = 'arsenal' | 'depot' | 'academy' | 'shop';
export interface LootTarget {
  kind: LootKind;
  /** Ключ объекта (счёт налётов за код). */
  key: string;
  /** Где грабят; запасная точка — если к первой не пройти (запертый зал склада — крыльцо). */
  at: Vec2;
  alt: Vec2 | null;
  /**
   * Охраняемый объект (вахта): сперва — сюда, снаружи; отсюда — стволы наружу, и вооружённых вахта уже не держит
   * (Access.allowed: hostile). null — сразу к месту.
   */
  approach: Vec2 | null;
  name: string;
  shop: StreetShop | null;
}

/** Дело банды: кто идёт, куда, до какого времени. */
export interface GangOp {
  kind: GangOpKind;
  gang: Gang;
  team: Character[];
  /** Точка: лавка (дань), центр чужого района (налёт), барыга (покупка). */
  target: Vec2 | null;
  shop: StreetShop | null;
  convoy: Convoy | null;
  /** Налёт: на чей район. */
  rival: Gang | null;
  until: number;
  /** Заказ подполья через барыгу (удар по ВС оплачен). */
  paid: boolean;
  /** Дань уже собрана, ствол куплен. */
  done: boolean;
  /** Штурм вместе с подпольем: его группа (сигнал — group.attack). */
  group?: UndergroundGroup | null;
  /** Налёт мести (война банд, GANGS.war). */
  revenge?: boolean;
  /** Выручка (RESPONSE.gang.rescue): кого выручают — засевший в доме, оцепленный ВС. Разбор (punish) — стукач. */
  mate?: Character | null;
  /** Разбор со стукачом (systems/Informants): убить, а не побить. */
  kill?: boolean;
  /** Налёт при красном коде (loot): объект и сколько порций добычи ещё унести. */
  loot?: LootTarget | null;
  hauls?: number;
  /** Налёт на лавку: дверь уже выбита. */
  broke?: boolean;
  /** Вылазка при красном коде (systems/GangProwl, Prowls): где группа, на кого охотится. */
  prowl?: Prowl;
  /** Война за район (GangLand): какую точку берут, обороняют или с какой лавки дань. */
  point?: LandPoint | null;
  /** Игрок идёт с бригадой (GangJobs): ведущий его ждёт, дань несёт он. */
  guest?: Character | null;
  /** Дело удалось (вес бойцам — GangRanks, делёж — GangJobs). */
  won?: boolean;
}

export interface Gang {
  id: number;
  def: GangDef;
  /** Общежитие банды (номер POI dorm), его комнаты, общая комната (общак). */
  building: number;
  rooms: Dwelling[];
  hq: Vec2;
  /** Район: квартал вокруг общаги и сама общага (id зон); якоря района — для прогулок. */
  turf: Set<number>;
  quarter: string;
  anchors: number[];
  /** Тайлы района с кромкой GANGS.pairs.edge (правило «по одному — только на районе»). */
  mask: Uint8Array;
  /** Зоны не района — в A* одиночке дороже (путь по своему району, а не через чужие кварталы). */
  away: Set<number>;
  center: Vec2;
  bank: number;
  /** Бойцов при заселении (сверх — набраны на красный код). */
  size: number;
  stash: Inventory;
  nextOp: number;
  /** Удар по ВС (hit) — не раньше этого времени (GANGS.ops.hit.cooldown). */
  nextHit: number;
  op: GangOp | null;
  /** Война за районы: налёт на чужую точку — не раньше; до какого времени страже «занесли». */
  nextRaid: number;
  paidOff: number;
  /** Счёт обид: номер чужой банды → сколько наших она убила (GANGS.war). */
  grudge: Map<number, number>;
  stats: { racket: number; raids: number; hits: number; convoys: number; buys: number; sells: number; feuds: number; looted: number; storms: number; hunts: number; revenges: number; defends: number; rescues: number; loots: number; taken: number };
}

const coolNear: Character[] = [];

/**
 * Банды города (config/gangs.ts): две, изредка три. У каждой общага (общежитие целиком: авторитет
 * и бойцы там живут и возрождаются, в общей комнате — общак: деньги и стволы), район (квартал
 * вокруг общаги) и цвет. Бойцы держатся своего района; встретил бойца чужой банды — стычка (оба
 * стреляют). Авторитет раз в ops.every с посылает бойцов на дело: дань с лавки, налёт на чужой
 * район, удар по ВС (сами, по заказу подполья через барыгу или в помощь штурму повстанцев),
 * засада на конвой склада, покупка ствола у барыги.
 */
export class GangSystem {
  readonly gangs: Gang[] = [];
  private time = 0;
  private scan = 0;
  private armTimer = 0;
  /** Стычки между бандами: пара → до какого времени (и когда можно снова). */
  private feuds = new Map<string, { until: number; next: number }>();
  /** Когда пара банд последний раз перебранивалась (без стрельбы). */
  private readonly barked = new Map<string, number>();
  paused = false;
  readonly stats = { feuds: 0, ops: 0, loots: 0, hauls: 0, aborted: 0, waited: 0, dodged: 0, byKind: { arsenal: 0, depot: 0, academy: 0, shop: 0 } as Record<LootKind, number> };
  /** Налёты при красном коде: объект → сколько раз грабили за этот код (GANGS.red.perCode); отбой — счёт сначала. */
  private readonly lootCount = new Map<string, number>();
  /** Красный код при вакханалии шёл на прошлом тике (начало — дела раньше, отбой — счёт налётов сначала). */
  private wasRed = false;
  /**
   * Налёт: где сейчас ВС — грубая сетка по GANGS.red.avoid.cell px, в клетке — сколько боеспособных ВС ближе avoid.r
   * к её центру; снимок не чаще раза в avoid.every с (выбор объекта — по опасности, путь — в обход).
   */
  private heat: Uint8Array | null = null;
  private heatW = 0;
  private heatH = 0;
  private heatTime = -Infinity;
  /** Цена шага пути налётчиков (обход ВС, Mover.extraCost) — одна на систему, читает текущий снимок. */
  private lootCostFn: ((anchor: number) => number) | null = null;
  /** Налёт: с какого времени банда ждёт, пока у объектов станет тише (GANGS.red.watch.patience). */
  private readonly lootWait = new Map<Gang, number>();
  /** Выручка своих (rescue) — отдельно от основного дела банды (g.op). */
  readonly rescues: GangOp[] = [];
  /** Вылазки со стволами при красном коде (часть мира uprising). */
  readonly prowl: GangProwl;
  /** Место игрока-бандита в банде: вход, взнос, вклад (config/gangEntry.ts). */
  readonly player: GangPlayer;
  /** Война за районы, ранги бойцов, дела игрока с бандой, жертвы и стража на улице (WorldFeatures.gangWar, config/gangWar.ts). */
  readonly land: GangLand;
  readonly ranks: GangRanks;
  readonly jobs: GangJobs;
  readonly street: GangStreet;

  /** life — банды живут на районе, а не толпой в общаге (GANGS.life, WorldFeatures.gangLife); war — воюют за районы. */
  constructor(private readonly ctx: AiContext, readonly life = false, uprising = false, war = false) {
    this.prowl = new GangProwl(ctx, this);
    this.prowl.enabled = uprising;
    this.player = new GangPlayer(ctx, this);
    this.land = new GangLand(ctx, this, war);
    this.ranks = new GangRanks(ctx, this, war);
    this.jobs = new GangJobs(ctx, this);
    this.street = new GangStreet(ctx, this);
    const { map, nav, rng } = ctx;
    const ts = map.tileSize;
    const dorms = map.poisOf('dorm');
    const H = ctx.housing;
    if (!H || dorms.length < 2) return;
    // Квартал вокруг общаги: самая частая жилая зона по кольцу в паре тайлов от стен.
    const quarterOf = (d: (typeof dorms)[number]): number => {
      const count = new Map<number, number>();
      const own = map.zoneGrid[(d.y + (d.h! >> 1)) * map.width + d.x + (d.w! >> 1)];
      for (let y = d.y - 4; y < d.y + d.h! + 4; y++) {
        for (let x = d.x - 4; x < d.x + d.w! + 4; x++) {
          if (x >= d.x - 1 && x <= d.x + d.w! && y >= d.y - 1 && y <= d.y + d.h!) continue;
          const z = map.zoneAtTile(x, y);
          if (!z || z.id === own || z.kind !== 'residential') continue;
          count.set(z.id, (count.get(z.id) ?? 0) + 1);
        }
      }
      let best = -1;
      let bestN = 0;
      for (const [z, n] of count) if (n > bestN) [best, bestN] = [z, n];
      return best;
    };
    const n = dorms.length >= 3 && rng.chance(life ? GANGS.life.thirdChance : GANGS.thirdChance) ? 3 : 2;
    const cands = rng.shuffle(dorms.map((d) => ({ d, q: quarterOf(d), c: { x: (d.x + d.w! / 2) * ts, y: (d.y + d.h! / 2) * ts } })));
    const chosen: typeof cands = [];
    while (chosen.length < n) {
      let best: (typeof cands)[number] | null = null;
      let bestD = -1;
      for (const c of cands) {
        if (chosen.includes(c) || chosen.some((o) => o.q === c.q)) continue;
        const d = chosen.length ? Math.min(...chosen.map((o) => Math.hypot(o.c.x - c.c.x, o.c.y - c.c.y))) : 1;
        if (d > bestD) [best, bestD] = [c, d];
      }
      if (!best) break;
      chosen.push(best);
    }
    chosen.forEach((c, k) => {
      const def = GANGS.defs[k];
      const rooms = H.dwellings.filter((w) => w.building === c.d.id);
      for (const r of rooms) r.reserved = true;
      const common = map.poisOf('dorm_common').find((p) => p.id === c.d.id);
      const hp = common ? { x: (common.x + common.w! / 2) * ts, y: (common.y + common.h! / 2) * ts } : c.c;
      const a = nav.nearestWalkable(hp.x, hp.y, 3);
      const hq = a >= 0 ? { x: nav.worldX(a), y: nav.worldY(a) } : hp;
      const turf = new Set<number>();
      if (c.q >= 0) turf.add(c.q);
      const own = map.zoneGrid[(c.d.y + (c.d.h! >> 1)) * map.width + c.d.x + (c.d.w! >> 1)];
      turf.add(own);
      // Точки района — только связная с общагой часть (зона квартала бывает разорвана чужими).
      const mask = turfMask(map, turf, GANGS.pairs.edge);
      const anchors = turfComponent(nav, mask, hq, turf);
      const away = new Set(map.zones.map((z) => z.id).filter((id) => !turf.has(id)));
      let sx = 0;
      let sy = 0;
      for (const an of anchors) {
        sx += nav.worldX(an);
        sy += nav.worldY(an);
      }
      const stash = new Inventory(GANGS.stashSize);
      for (const [id, q] of GANGS.stash) stash.add(id, q);
      this.gangs.push({
        id: k,
        def,
        building: c.d.id ?? -1,
        rooms,
        hq,
        turf,
        quarter: c.q >= 0 ? map.zones[c.q].name : '',
        anchors,
        mask,
        away,
        center: anchors.length ? { x: sx / anchors.length, y: sy / anchors.length } : c.c,
        bank: GANGS.bank,
        size: 0,
        stash,
        nextOp: rng.range(GANGS.ops.first[0], GANGS.ops.first[1]),
        nextHit: 0,
        op: null,
        nextRaid: 0,
        paidOff: 0,
        grudge: new Map(),
        stats: { racket: 0, raids: 0, hits: 0, convoys: 0, buys: 0, sells: 0, feuds: 0, looted: 0, storms: 0, hunts: 0, revenges: 0, defends: 0, rescues: 0, loots: 0, taken: 0 },
      });
    });
    // Общак каждой банды — счёт города (systems/Ledger): дань, сбыт барыге, покупки, кормёжка — переводы.
    for (const g of this.gangs) ctx.ledger.register(this.purse(g), `общак «${g.def.name}»`, 'shadow');
    // Бойцы разных банд в стычке — враги друг другу (CombatSystem.isHostile).
    // В баре «Перекат» — перемирие: там бьются только кулаками.
    ctx.combat.gangHostile = (a, b) => (this.feuding(a.gang, b.gang) || this.land.clash(a, b)) && !ctx.tavern?.truce(a, b);
    ctx.combat.deathListeners.push((c, k) => this.onDeath(c, k));
  }

  /** Бойца убил боец чужой банды — счёт обид к ней (GANGS.war): дойдёт до revenge — налёт мести. */
  private onDeath(c: Character, killer: Character | null): void {
    if (c.gang < 0 || !killer || killer.gang < 0 || killer.gang === c.gang) return;
    const g = this.gangs[c.gang];
    const enemy = this.gangs[killer.gang];
    if (!g || !enemy) return;
    const n = (g.grudge.get(enemy.id) ?? 0) + 1;
    g.grudge.set(enemy.id, n);
    if (n === GANGS.war.revenge) this.ctx.bus.emit('log', { text: `Война банд: ${g.def.name} поклялись отомстить ${enemy.def.name} за ${c.name}.`, kind: 'world', ...this.where(g, c) });
  }

  /** Банда, которой пора мстить (счёт обид не меньше GANGS.war.revenge и у неё есть район), или null. */
  private revengeTarget(g: Gang): Gang | null {
    let best: Gang | null = null;
    let bestN: number = GANGS.war.revenge - 1;
    for (const [id, n] of g.grudge) {
      const o = this.gangs[id];
      if (o && o !== g && o.anchors.length && n > bestN) [best, bestN] = [o, n];
    }
    return best;
  }

  /** Боец a — на налёте мести против банды b (война банд). */
  private avenging(a: Character, b: Character): boolean {
    const op = this.gangs[a.gang]?.op;
    return !!op?.revenge && op.rival?.id === b.gang && op.team.includes(a);
  }

  /**
   * Стычка у банды на районе — её свободные бойцы ближе GANGS.war.rally сбегаются на подмогу (дело defend). Мирное
   * дело (дань, торговля) ради этого бросают.
   */
  private rallyDefense(g: Gang, at: Vec2, rival: Gang): void {
    const W = GANGS.war;
    if (g.op) {
      if (g.op.kind !== 'racket' && g.op.kind !== 'buy' && g.op.kind !== 'sell') return;
      this.endOp(g);
    }
    const free = this.free(g).filter((c) => Math.hypot(c.x - at.x, c.y - at.y) < W.rally);
    if (!free.length) return;
    free.sort((a, b) => Math.hypot(a.x - at.x, a.y - at.y) - Math.hypot(b.x - at.x, b.y - at.y));
    const op: GangOp = { kind: 'defend', gang: g, team: free.slice(0, W.defend), target: at, shop: null, convoy: null, rival, until: this.time + GANGS.feud.time + 10, paid: false, done: false };
    if (this.launch(g, op, free, 1)) op.team[0].say(this.ctx.rng.pick(W.lines.defend), this.ctx.law.now, 2.5);
  }

  /** Чужие берут нашу точку (GangLand) — свободные бойцы бегут на оборону; мирное дело ради этого бросают. */
  rallyTo(g: Gang, at: Vec2, rival: Gang, point: LandPoint): void {
    const L = GANG_LAND;
    if (g.op) {
      if (!RED_DROP.has(g.op.kind) || g.op.guest) return;
      this.endOp(g);
    }
    const free = this.free(g).filter((c) => Math.hypot(c.x - at.x, c.y - at.y) < L.rally);
    if (!free.length) return;
    free.sort((a, b) => Math.hypot(a.x - at.x, a.y - at.y) - Math.hypot(b.x - at.x, b.y - at.y));
    const op: GangOp = { kind: 'defend', gang: g, team: free.slice(0, L.defend), target: at, shop: null, convoy: null, rival, until: this.time + L.most, paid: false, done: false, point };
    if (this.launch(g, op, free, 1)) op.team[0].say(this.ctx.rng.pick(GANGS.war.lines.defend), this.ctx.law.now, 2.5);
  }

  get now(): number {
    return this.time;
  }

  /**
   * Своего обложили ВС (Response: засел в доме) — бойцы банды идут выручать (RESPONSE.gang.rescue): свободные со
   * стволами ближе seek; мирное дело ради этого бросают, боевое — нет. Возвращает команду (пусто — некому).
   */
  rescue(mate: Character, at: Vec2): Character[] {
    const { ctx } = this;
    const G = RESPONSE.gang.rescue;
    const g = this.gangs[mate.gang];
    if (!g || !ctx.rng.chance(G.chance)) return [];
    // Уже выручают этого (или банда на штурме тюрьмы с подпольем) — не надо.
    if (this.rescues.some((r) => r.mate === mate) || g.op?.kind === 'storm') return [];
    // Отдельное дело: основное (часто — тот самый налёт, с которого засел) не трогаем, идут свободные.
    const free = this.free(g)
      .filter((c) => c !== mate && Math.hypot(c.x - at.x, c.y - at.y) < G.seek && ctx.combat.maxRange(c) > 0)
      .sort((a, b) => Math.hypot(a.x - at.x, a.y - at.y) - Math.hypot(b.x - at.x, b.y - at.y));
    if (free.length < G.min) return [];
    const n = Math.min(free.length, ctx.rng.int(G.size[0], G.size[1]));
    const op: GangOp = { kind: 'rescue', gang: g, team: free.slice(0, n), target: { x: at.x, y: at.y }, shop: null, convoy: null, rival: null, until: this.time + G.time, paid: false, done: false, mate };
    for (const c of op.team) {
      ctx.economy.leaveQueue(c);
      const b = c.brain;
      if (b instanceof CitizenBrain) {
        b.leaveCrew();
        b.dropCrew();
      }
      c.brain = new GangOpBrain(c, ctx, op, c.brain);
    }
    this.rescues.push(op);
    this.stats.ops++;
    g.stats.rescues++;
    op.team[0].say(ctx.rng.pick(RESPONSE.gang.lines.call), ctx.law.now, 2.5);
    ctx.bus.emit('log', { text: `${g.def.name} идут выручать своего (${fighters(op.team.length)}).`, kind: 'world', ...this.where(g, op.team[0]) });
    return op.team;
  }

  /**
   * Разбор со стукачом (systems/Informants): свободные бойцы ближе punish.seek (убить — только со стволами) идут к
   * нему; бить — кулаками (Brawls), убить — вражда (стреляют). Отдельное дело, как выручка. Возвращает команду.
   */
  punish(g: Gang, snitch: Character, kill: boolean): Character[] {
    const { ctx } = this;
    const P = INFORMANTS.punish;
    if (this.rescues.some((r) => r.mate === snitch) || g.op?.kind === 'storm') return [];
    const free = this.free(g)
      .filter((c) => c !== snitch && Math.hypot(c.x - snitch.x, c.y - snitch.y) < P.seek && (!kill || ctx.combat.maxRange(c) > 0))
      .sort((a, b) => Math.hypot(a.x - snitch.x, a.y - snitch.y) - Math.hypot(b.x - snitch.x, b.y - snitch.y));
    if (free.length < P.size[0]) return [];
    const n = Math.min(free.length, ctx.informants?.rng.int(P.size[0], P.size[1]) ?? P.size[0]);
    const op: GangOp = { kind: 'punish', gang: g, team: free.slice(0, n), target: { x: snitch.x, y: snitch.y }, shop: null, convoy: null, rival: null, until: this.time + P.time, paid: false, done: false, mate: snitch, kill };
    for (const c of op.team) {
      ctx.economy.leaveQueue(c);
      const b = c.brain;
      if (b instanceof CitizenBrain) {
        b.leaveCrew();
        b.dropCrew();
      }
      c.brain = new GangOpBrain(c, ctx, op, c.brain);
    }
    this.rescues.push(op);
    this.stats.ops++;
    return op.team;
  }

  of(c: Character): Gang | null {
    return c.gang >= 0 ? this.gangs[c.gang] ?? null : null;
  }

  /** Строка журнала о делах банды: своему — всегда, прочим — только рядом. */
  where(g: Gang, c: Character): LogWhere {
    return this.ctx.player?.gang === g.id ? { you: true } : about(c);
  }

  members(g: Gang): Character[] {
    return this.ctx.entities.list.filter((c) => c.alive && c.gang === g.id);
  }

  boss(g: Gang): Character | null {
    return this.ctx.entities.list.find((c) => c.alive && c.gang === g.id && c.profession === 'gang_boss') ?? null;
  }

  /** Банда, чей район — эта зона (для баннера и карты), или null. */
  turfOf(zoneId: number): Gang | null {
    return this.gangs.find((g) => g.turf.has(zoneId)) ?? this.land.zoneOwner(zoneId);
  }

  /** Своя ли здесь земля: район общаги или захваченный (GangLand). */
  onLand(g: Gang, x: number, y: number): boolean {
    return this.inTurf(g, x, y) || this.land.owns(g, x, y);
  }

  /** На районе ли точка (зоны района или у самой общаги — её крыльцо выходит на улицу). */
  inTurf(g: Gang, x: number, y: number): boolean {
    if (Math.hypot(x - g.hq.x, y - g.hq.y) < GANGS.pairs.hqRadius) return true;
    const m = this.ctx.map;
    const tx = Math.floor(x / m.tileSize);
    const ty = Math.floor(y / m.tileSize);
    return tx >= 0 && ty >= 0 && tx < m.width && ty < m.height && g.mask[ty * m.width + tx] === 1;
  }

  /** На районе ли якорь сетки. */
  anchorInTurf(g: Gang, a: number): boolean {
    return a >= 0 && (g.turf.has(this.ctx.nav.zone[a]) || this.inTurf(g, this.ctx.nav.worldX(a), this.ctx.nav.worldY(a)));
  }

  /** Ближняя из нескольких случайных точек района — вернуться на район. */
  turfReturn(g: Gang, x: number, y: number): number {
    let best = -1;
    let bestD = Infinity;
    for (let k = 0; k < 6; k++) {
      const a = this.turfAnchor(g);
      if (a < 0) continue;
      const d = Math.hypot(this.ctx.nav.worldX(a) - x, this.ctx.nav.worldY(a) - y);
      if (d < bestD) [best, bestD] = [a, d];
    }
    return best;
  }

  /** Случайная точка своего района (прогулки бойцов). */
  turfAnchor(g: Gang): number {
    return g.anchors.length ? this.ctx.rng.pick(g.anchors) : -1;
  }

  /** Случайная точка района на улице, а не в доме (прогулка при жёлтом коде, вылазка в чужой район). */
  turfStreet(g: Gang, by?: Character): number {
    const { nav } = this.ctx;
    let a = -1;
    for (let k = 0; k < GANGS.life.lie; k++) {
      a = this.turfAnchor(g);
      if (a < 0 || this.ctx.war.outdoors({ x: nav.worldX(a), y: nav.worldY(a) })) break;
    }
    // Попали в чужой запертый дом — ближайшее открытое место перед ним (by — кто идёт).
    const door = by && a >= 0 && this.ctx.locks?.enabled ? this.ctx.locks.doorstep(by, nav.worldX(a), nav.worldY(a)) : -1;
    return door >= 0 ? door : a;
  }

  /** Где отсидеться после боя с ВС: точка своего района на улице, дальше от общаги и от места боя (null — нет). */
  lieLow(g: Gang, x: number, y: number): Vec2 | null {
    const L = GANGS.life;
    const { nav } = this.ctx;
    let best: Vec2 | null = null;
    let bestD = 0;
    for (let k = 0; k < L.lie; k++) {
      const a = this.turfAnchor(g);
      if (a < 0) return null;
      const p = { x: nav.worldX(a), y: nav.worldY(a) };
      if (Math.hypot(p.x - g.hq.x, p.y - g.hq.y) < L.hide || !this.ctx.war.outdoors(p)) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d > bestD) [best, bestD] = [p, d];
    }
    return best;
  }

  /** Идёт ли стычка между бандами a и b. */
  feuding(a: number, b: number): boolean {
    if (a < 0 || b < 0 || a === b) return false;
    const f = this.feuds.get(a < b ? `${a}:${b}` : `${b}:${a}`);
    return !!f && f.until > this.time;
  }

  /** Заселить банды: авторитет у общака, бойцы — по комнатам общаги (scale — множитель населения, Population). */
  populate(scale = 1): void {
    const { ctx } = this;
    for (const g of this.gangs) {
      if (!g.rooms.length) continue;
      const room = (k: number) => g.rooms[k % g.rooms.length];
      const cycle = GANGS.kits.cycle;
      const spec = (prof: 'gang_boss' | 'bandit', k: number) => ({
        kind: 'gang' as const, faction: 'citizen' as const, profession: prof, division: null, rank: 0,
        kit: prof === 'gang_boss' ? GANGS.kits.boss : cycle[(k - 1) % cycle.length], gang: g.id, home: room(k).id, loyalty: -20,
      });
      const boss = spawnRole(ctx, spec('gang_boss', 0), g.hq);
      if (boss) this.dress(boss, g);
      const size = this.life ? GANGS.life.members : GANGS.members;
      const n0 = ctx.rng.int(size[0], size[1]);
      const n = Math.min(this.life ? GANGS.life.most : Infinity, scale === 1 ? n0 : Math.max(1, Math.round(n0 * scale)));
      g.size = n;
      for (let k = 0; k < n; k++) {
        const r = room(k + 1);
        const c = spawnRole(ctx, spec('bandit', k + 1), ctx.rng.pick(r.spots));
        if (c) this.dress(c, g);
      }
      for (const r of g.rooms) r.households = Math.max(r.households, 1);
      this.ranks.assign(g);
    }
    this.land.build();
  }

  /** Принять в банду (NPC при появлении, игрок-бандит): банда, дом в общаге, без лояльности. */
  dress(c: Character, g: Gang): void {
    c.gang = g.id;
    c.loyalty = Math.min(c.loyalty, -10);
    if (c.role) c.role.gang = g.id;
  }

  /** Игрок-бандит: в банду keep (своя прежняя), а нет её — где людей меньше всего; дом — комната её общаги. */
  join(c: Character, keep = -1): Gang | null {
    if (!this.gangs.length) return null;
    const g = this.gangs[keep] ?? [...this.gangs].sort((a, b) => this.members(a).length - this.members(b).length)[0];
    this.dress(c, g);
    const r = g.rooms[0];
    if (r) c.home = r.id;
    return g;
  }

  leave(c: Character): void {
    c.gang = -1;
  }

  // ——— Стычки ———

  private startFeud(a: Character, b: Character): void {
    const ga = this.gangs[a.gang];
    const gb = this.gangs[b.gang];
    const key = a.gang < b.gang ? `${a.gang}:${b.gang}` : `${b.gang}:${a.gang}`;
    const f = this.feuds.get(key);
    if (f && (f.until > this.time || f.next > this.time)) return;
    const F = GANGS.feud;
    this.feuds.set(key, { until: this.time + F.time, next: this.time + F.time + F.cooldown });
    this.stats.feuds++;
    // Стычка на чьём-то районе — его бойцы сбегаются на подмогу.
    if (this.onLand(ga, a.x, a.y) || this.onLand(ga, b.x, b.y)) this.rallyDefense(ga, { x: b.x, y: b.y }, gb);
    if (this.onLand(gb, a.x, a.y) || this.onLand(gb, b.x, b.y)) this.rallyDefense(gb, { x: a.x, y: a.y }, ga);
    ga.stats.feuds++;
    gb.stats.feuds++;
    const now = this.ctx.law.now;
    a.say(phrase(this.ctx.rng, a, GANGS.lines.turf), now, 2.5);
    b.say(phrase(this.ctx.rng, b, GANGS.lines.turf), now + 0.6, 2.5);
    const z = this.ctx.map.zoneAtWorld(a.x, a.y);
    this.ctx.bus.emit('log', { text: `Стычка банд: ${ga.def.name} против ${gb.def.name}${z ? ` (${z.name})` : ''}.`, kind: 'world', ...this.where(ga, a) });
  }

  private scanFeuds(): void {
    const { ctx } = this;
    const F = GANGS.feud;
    // Красный код, вылазки: у банд общий враг — между собой не воюют.
    if (this.prowl.active) return;
    for (const a of ctx.entities.list) {
      if (a.gang < 0 || !a.fit || a.law.phase !== 'none' || ctx.map.levelAt(a.x, a.y) !== 'city') continue;
      for (const b of ctx.entities.near(a.x, a.y, F.see, near)) {
        if (b.gang < 0 || b.gang === a.gang || !b.fit || b.law.phase !== 'none') continue;
        if (this.feuding(a.gang, b.gang)) break;
        // Вместе штурмуют тюрьму с подпольем — сегодня союзники.
        if (this.allied(a, b) || ctx.tavern?.truce(a, b)) continue;
        if (!lineOfSight(ctx.map, a.x, a.y, b.x, b.y)) continue;
        // Стреляют за свой район (и на налёте мести — где встретят) и не на глазах у ВС; иначе — перебранка.
        const home = this.onLand(this.gangs[a.gang], a.x, a.y) || this.onLand(this.gangs[b.gang], b.x, b.y) || this.avenging(a, b) || this.avenging(b, a);
        if (home && !this.copsWatching(a, b)) this.startFeud(a, b);
        else this.standoff(a, b);
        break;
      }
    }
  }

  /** Оба на одном штурме с подпольем (дело storm с одной группой). */
  private allied(a: Character, b: Character): boolean {
    const ga = this.gangs[a.gang]?.op;
    const gb = this.gangs[b.gang]?.op;
    return !!ga?.group && ga.kind === 'storm' && gb?.kind === 'storm' && ga.group === gb.group;
  }

  /** ВС рядом и видит кого-то из двоих — стрелять при них банды не станут. */
  private copsWatching(a: Character, b: Character): boolean {
    const F = GANGS.feud;
    for (const c of this.ctx.entities.near(a.x, a.y, F.cops, near)) {
      if (!c.fit || c.isPlayer || !FACTIONS[c.faction].authority) continue;
      if (lineOfSight(this.ctx.map, c.x, c.y, a.x, a.y) || lineOfSight(this.ctx.map, c.x, c.y, b.x, b.y)) return true;
    }
    return false;
  }

  /** Перебранка вместо стрельбы (не чаще barkEvery с на пару банд). */
  private standoff(a: Character, b: Character): void {
    const key = a.gang < b.gang ? `${a.gang}:${b.gang}` : `${b.gang}:${a.gang}`;
    const t = this.barked.get(key) ?? -1e9;
    if (this.time - t < GANGS.feud.barkEvery) return;
    this.barked.set(key, this.time);
    const now = this.ctx.law.now;
    a.say(this.ctx.rng.pick(GANGS.lines.standoff), now, 2.5);
    b.say(this.ctx.rng.pick(GANGS.lines.standoff), now + 0.7, 2.5);
  }

  /** Напавшие на ВС остывают (GANGS.hostileCool): не на деле, давно не стреляли, не ранены и не в бою. */
  private coolOff(g: Gang): void {
    const now = this.ctx.combat.now;
    for (const c of this.members(g)) {
      if (!c.hostile || c.isPlayer || c.brain instanceof GangOpBrain || c.engagedUntil > now) continue;
      if (now - Math.max(c.lastFired, c.lastHurt) < GANGS.hostileCool) continue;
      // Засел в доме, по нему операция ВС или ВС его сейчас видит — враг, пока не сдастся (раньше «остывал» со стволом
      // в руках прямо перед ВС: стрелки по нему не стреляли, а часовые и спецназ не задерживали — стояли и смотрели).
      if (c.brain instanceof HoldoutBrain || this.ctx.response?.opOf(c) || this.seenByCp(c)) continue;
      c.hostile = false;
    }
  }

  /** Видит ли его кто-то из ВС (ближе GANGS.coolSeen px, в поле зрения). */
  private seenByCp(c: Character): boolean {
    for (const o of this.ctx.entities.near(c.x, c.y, GANGS.coolSeen, coolNear)) {
      if (o.alive && o.fit && o.faction === 'cp' && this.ctx.law.canSee(o, c)) return true;
    }
    return false;
  }

  // ——— Общак ———

  private readonly purses = new Map<Gang, Wallet>();

  /** Общак банды как кошелёк для счетов (деньги — в Gang.bank). */
  purse(g: Gang): Wallet {
    let w = this.purses.get(g);
    if (!w) {
      w = {
        get money() {
          return g.bank;
        },
        set money(v: number) {
          g.bank = v;
        },
      };
      this.purses.set(g, w);
    }
    return w;
  }

  /** Лучший ствол из общака — бойцу у общаги, если у него хуже. */
  private armAtHq(g: Gang): void {
    for (const c of this.members(g)) {
      if (c.isPlayer || Math.hypot(c.x - g.hq.x, c.y - g.hq.y) > GANGS.armReach) continue;
      // Кормёжка в общаге — за счёт общака.
      const M = GANGS.meal;
      if (c.hunger < M.below && g.bank >= M.cost && !this.ctx.economy.hasFood(c)) {
        this.ctx.ledger.pay(this.purse(g), this.ctx.ledger.cwu, M.cost, 'gangMeal');
        c.hunger = Math.min(ECONOMY.hunger.max, c.hunger + (ITEMS[M.item].food ?? 0));
      }
      const rank = (id: string) => {
        const i = GANGS.arms.indexOf(id as WeaponId);
        return i < 0 ? GANGS.arms.length : i;
      };
      // Лишние стволы (снятые с тел ВС, трофеи) — в общак: при себе один, лучший.
      const guns = c.inventory.slots.filter((s) => WEAPONS[s.id as WeaponId]?.ammo).map((s) => s.id as WeaponId);
      if (guns.length > 1) {
        const keep = [...guns].sort((a, b) => rank(a) - rank(b))[0];
        for (const id of guns) {
          if (id === keep || c.weapon === id) continue;
          const n = c.inventory.count(id);
          if (n > 0 && c.inventory.remove(id, n)) g.stash.add(id, n);
        }
      }
      const have = Math.min(...c.inventory.slots.filter((s) => WEAPONS[s.id as WeaponId]?.ammo).map((s) => rank(s.id)), GANGS.arms.length);
      const best = GANGS.arms.find((id) => g.stash.has(id) && rank(id) < have);
      if (!best) continue;
      g.stash.remove(best, 1);
      c.inventory.add(best, 1);
      const ammo = WEAPONS[best].ammo;
      if (ammo) this.ctx.economy.refillAmmo(c, 3);
      this.ctx.combat.equip(c, null);
    }
  }

  // ——— Дела ———

  /** Дань с лавки: платит продавец (или касса), деньги — в общак. */
  collectRacket(op: GangOp, by: Character): void {
    const { ctx } = this;
    if (op.done || !op.shop) return;
    op.done = true;
    const R = GANGS.ops.racket;
    const point = this.land.of(op.shop);
    const take = point ? this.land.tribute(point, ctx.rng.int(R.take[0], R.take[1])) : ctx.rng.int(R.take[0], R.take[1]);
    const v = op.shop.vendor;
    // Платит продавец, сколько при нём; пустой карман или продавца нет — из кассы лавки.
    const L = ctx.ledger;
    // С бригадой идёт игрок — деньги понесёт он (GangJobs).
    const guest = this.jobs.carries(op);
    const bank = guest ?? this.purse(op.gang);
    let paid = v && v.alive ? L.pay(v, bank, take, 'racket') : 0;
    if (!paid) paid = L.pay(op.shop.till, bank, take, 'racket');
    if (v && v.alive) {
      v.say(ctx.rng.pick(GANGS.lines.pay), ctx.law.now + 0.8, 2.2);
    }
    if (guest) this.jobs.hauled(paid);
    op.won = true;
    op.gang.stats.racket++;
    by.say(ctx.rng.pick(GANGS.lines.racket), ctx.law.now, 2.2);
    ctx.bus.emit('log', { text: `${op.gang.def.name} собрали дань с «${op.shop.name}» (${paid} ток.).`, kind: 'world', ...this.where(op.gang, by) });
  }

  /** Покупка ствола у барыги на деньги общака. */
  buyAtFence(op: GangOp, by: Character): void {
    const { ctx } = this;
    const F = ctx.fence;
    if (op.done || !F?.open) return;
    op.done = true;
    const g = op.gang;
    const deal = F.bestGunFor(g.bank, GANGS.arms);
    if (!deal) return;
    const id = F.sellToGang(deal.k, this.purse(g));
    if (!id) return;
    g.stash.add(id, 1);
    op.won = true;
    g.stats.buys++;
    by.say(ctx.rng.pick(GANGS.lines.buy), ctx.law.now, 2);
    if (F.trader) F.trader.say(ctx.rng.pick(FENCE.lines.deal), ctx.law.now + 1, 2);
  }

  /** Сколько стволов в общаке. */
  stashGuns(g: Gang): number {
    return g.stash.slots.filter((s) => WEAPONS[s.id as WeaponId]?.ammo).reduce((n, s) => n + s.qty, 0);
  }

  /** Что из общака лишнее (стволы сверх ops.sell.keep, гранаты сверх ops.sell.grenades) — на продажу барыге. */
  surplus(g: Gang): { id: ItemId; qty: number }[] {
    const S = GANGS.ops.sell;
    const out: { id: ItemId; qty: number }[] = [];
    let guns = 0;
    // Лучшие стволы остаются в общаке (по порядку GANGS.arms), остальное — на продажу.
    const order = [...g.stash.slots].filter((s) => WEAPONS[s.id as WeaponId]?.ammo).sort((a, b) => {
      const r = (id: string) => (GANGS.arms.indexOf(id as WeaponId) + GANGS.arms.length + 1) % (GANGS.arms.length + 1);
      return r(a.id) - r(b.id);
    });
    for (const s of order) {
      const keep = Math.max(0, Math.min(s.qty, S.keep - guns));
      guns += keep;
      if (s.qty > keep) out.push({ id: s.id, qty: s.qty - keep });
    }
    const gr = g.stash.count('grenade');
    if (gr > S.grenades) out.push({ id: 'grenade', qty: gr - S.grenades });
    return out;
  }

  /** Сбыт лишнего из общака барыге: товар — ему, деньги — в общак. */
  sellAtFence(op: GangOp, by: Character): void {
    const { ctx } = this;
    const F = ctx.fence;
    if (op.done || !F?.open) return;
    op.done = true;
    const g = op.gang;
    const bag = this.surplus(g).filter((q) => g.stash.remove(q.id, q.qty));
    if (!bag.length) return;
    const pay = F.takeIn(bag, this.purse(g));
    op.won = true;
    g.stats.sells++;
    by.say(ctx.rng.pick(GANGS.lines.sell), ctx.law.now, 2);
    if (F.trader) F.trader.say(ctx.rng.pick(FENCE.lines.deal), ctx.law.now + 1, 2);
    ctx.bus.emit('log', { text: `${g.def.name} сбыли барыге ${bag.reduce((n, q) => n + q.qty, 0)} шт. товара (${pay} ток.).`, kind: 'world', ...this.where(g, by) });
  }

  /** Ящик с конвоя — в общак (патроны или гранаты). */
  lootToStash(g: Gang, by: Character, r = 40): boolean {
    const kind = this.ctx.arsenal?.lootConvoy(by, r);
    if (!kind) return false;
    if (kind === 'ammo') g.stash.add('ammo_smg', 90);
    else if (kind === 'grenades') g.stash.add('grenade', 3);
    else g.stash.add('mp7', 1);
    g.stats.looted++;
    if (g.op?.kind === 'convoy' && g.op.team.includes(by)) g.op.won = true;
    by.say(this.ctx.rng.pick(GANGS.lines.convoy), this.ctx.law.now, 2);
    return true;
  }

  /** Кто свободен для дела: бойцы на ногах в городе, не игрок, не на деле, не задержаны. */
  free(g: Gang): Character[] {
    const { ctx } = this;
    // Разыскиваемых на дела не берут (засветятся); при красном коде с вакханалией — берут: на налёте стволы достают
    // все (attackCp — розыск), иначе после первого налёта банде некого послать.
    const wantedOk = ctx.war.redChaos;
    // Раненого не берут: на деле он сразу уходит домой (GangOpBrain), и налёт срывается, не начавшись.
    const hale = (c: Character) => c.health >= c.maxHealth * COMBAT.woundedFraction;
    return this.members(g).filter((c) => !c.isPlayer && c.profession === 'bandit' && c.fit && hale(c) && c.law.phase === 'none' && (wantedOk || !c.law.wanted) && !(c.brain instanceof GangOpBrain) && !c.brain?.contract && ctx.map.levelAt(c.x, c.y) === 'city');
  }

  /** Начать дело (или конкретное — для тестов). */
  startOp(g: Gang, kind?: GangOpKind, paid = false, storm?: { at: Vec2; group: UndergroundGroup }, at?: LandPoint): GangOp | null {
    const { ctx } = this;
    const O = GANGS.ops;
    const free = this.free(g).sort((a, b) => Math.hypot(a.x - g.hq.x, a.y - g.hq.y) - Math.hypot(b.x - g.hq.x, b.y - g.hq.y));
    // Все дела — в городе, а по городу ходят не меньше pairs.min.
    const MIN = GANGS.pairs.min;
    if (free.length < MIN) return null;
    const war = ctx.war.fronts.some((f) => f.capture) || !!ctx.war.nexus?.wave;
    const convoy = ctx.arsenal?.present ? ctx.arsenal.convoys.find((v) => v.phase === 'march' && Math.hypot(v.lead.x - g.hq.x, v.lead.y - g.hq.y) < O.convoy.seek) ?? null : null;
    // Сами выбирают дело — только лавку, которая открыта: в запертую ночью не войти.
    // Война за районы: дань — только со своих лавок и ларьков, кому пора платить; налёт — на чужую точку, не чаще, чем положено.
    const { land } = this;
    const shops = land.enabled ? (at?.shop ? [at.shop] : land.payers(g).slice(0, 8).map((p) => p.shop!)) : ctx.shops?.shops.filter((s) => s.vendorSpot && Math.hypot(s.front.x - g.hq.x, s.front.y - g.hq.y) < O.racket.seek && (!!kind || !ctx.locks?.shut(s))) ?? [];
    const prey = !land.enabled ? null : at ?? (kind === 'raid' || (!kind && this.time >= g.nextRaid) ? land.prey(g, free.length <= MIN) : null);
    const K = GANG_JOBS.course[this.jobs.courseOf(g)];
    const rivals = this.gangs.filter((o) => o !== g && o.anchors.length);
    let type = kind;
    // Удар по ВС — с перерывом (и оплаченный заказ ждёт: барыга вернёт его в очередь).
    const hitReady = !!kind || this.time >= g.nextHit;
    if (paid && !hitReady) return null;
    if (!type && (paid || (war && hitReady && ctx.rng.chance(GANGS.assistChance)))) type = 'hit';
    // Счёт обид — налёт мести на район обидчика (война банд, GANGS.war).
    const enemy = !type && free.length > MIN && K.raid > 0 ? this.revengeTarget(g) : null;
    if (enemy) type = 'raid';
    // Пора воевать за район — это сейчас и главное.
    if (!type && prey && K.raid > 0) type = 'raid';
    if (!type) {
      const W = O.weights;
      const opts: [GangOpKind, number][] = [
        ['racket', shops.length ? W.racket * K.racket : 0],
        ['raid', !land.enabled && rivals.length ? W.raid : 0],
        ['hit', hitReady ? W.hit * K.hit : 0],
        ['convoy', convoy && free.length >= 3 ? W.convoy * 3 * K.convoy : 0],
        // Покупать — пока в общаке стволов меньше, чем держат про запас (лишнее и так несут барыге).
        ['buy', ctx.fence?.present && g.bank >= O.buy.minBank && this.stashGuns(g) < O.sell.keep ? W.buy * K.buy : 0],
        ['sell', ctx.fence?.present && this.surplus(g).length ? W.sell * K.sell : 0],
      ];
      let r = ctx.rng.range(0, opts.reduce((a, [, w]) => a + w, 0));
      for (const [k, w] of opts) {
        if ((r -= w) < 0) {
          type = k;
          break;
        }
      }
    }
    if (!type) return null;
    const pickN = (range: readonly [number, number]) => free.slice(0, Math.min(free.length, Math.max(MIN, ctx.rng.int(range[0], range[1]))));
    const op: GangOp = { kind: type, gang: g, team: [], target: null, shop: null, convoy: null, rival: null, until: this.time + 60, paid, done: false };
    switch (type) {
      case 'racket': {
        if (!shops.length) return null;
        op.shop = ctx.rng.pick(shops);
        op.point = land.of(op.shop);
        op.target = op.shop.front;
        op.team = free.slice(0, MIN);
        op.until = this.time + 90;
        break;
      }
      case 'raid': {
        if (land.enabled && !enemy) {
          if (!prey) return null;
          const R = GANG_LAND.raid;
          op.point = prey;
          op.rival = land.gangOf(prey);
          op.target = land.spot(prey);
          op.team = pickN(R.size);
          op.until = this.time + Math.hypot(op.target.x - g.hq.x, op.target.y - g.hq.y) / R.pace + R.time;
          land.schedule(g);
          break;
        }
        const rival = enemy ?? ctx.rng.pick(rivals);
        op.rival = rival;
        // Война за районы: мстят, отбивая у обидчика лавку или район.
        const spite = land.enabled && enemy ? land.prey(g, false, enemy) : null;
        if (spite) {
          op.point = spite;
          op.target = land.spot(spite);
          op.team = pickN(GANGS.war.size);
          op.until = this.time + Math.hypot(op.target.x - g.hq.x, op.target.y - g.hq.y) / GANG_LAND.raid.pace + GANG_LAND.raid.time;
          op.revenge = true;
          g.grudge.delete(rival.id);
          land.schedule(g);
          break;
        }
        // На улицу района: внутри чужого дома замок, и команда не вышла бы из общаги.
        const a = this.turfStreet(rival, free[0]);
        if (a < 0) return null;
        op.target = { x: ctx.nav.worldX(a), y: ctx.nav.worldY(a) };
        op.team = pickN(enemy ? GANGS.war.size : O.raid.size);
        op.until = this.time + (enemy ? GANGS.war.time : O.raid.time);
        if (enemy) {
          op.revenge = true;
          g.grudge.delete(enemy.id);
        }
        break;
      }
      case 'hit':
        op.team = pickN(O.hit.size);
        op.until = this.time + O.hit.time;
        g.nextHit = this.time + ctx.rng.range(O.hit.cooldown[0], O.hit.cooldown[1]);
        // Заказ оплатило подполье — деньги у барыги, он передаёт их банде.
        if (paid && ctx.fence) ctx.ledger.pay(ctx.fence, this.purse(g), FENCE.deal.order, 'order');
        break;
      case 'convoy':
        if (!convoy) return null;
        op.convoy = convoy;
        op.team = pickN(O.convoy.size);
        op.until = this.time + O.convoy.time;
        break;
      case 'storm': {
        if (!storm) return null;
        const hunt = storm.group.task === 'hunt';
        op.target = storm.at;
        op.group = storm.group;
        op.team = pickN(hunt ? O.hunt.size : O.storm.size);
        op.until = this.time + (hunt ? O.hunt.time : O.storm.time);
        break;
      }
      case 'loot': {
        // Вдвоём не идут: одна потеря — и налёт сорван (GANGS.red.minTeam).
        if (free.length < GANGS.red.minTeam) return null;
        const t = this.lootTarget(g);
        if (!t) return null;
        op.loot = t;
        op.target = t.at;
        op.shop = t.shop;
        op.hauls = ctx.rng.int(GANGS.red.hauls[0], GANGS.red.hauls[1]);
        // Сперва — кто не в розыске: по разыскиваемому ВС при красном коде стреляет без окрика (WAR.redFire.shootFor).
        free.sort((a, b) => Number(a.law.wanted) - Number(b.law.wanted));
        op.team = pickN(t.kind === 'arsenal' ? GANGS.red.sizeArsenal : GANGS.red.size);
        op.until = this.time + GANGS.red.time;
        break;
      }
      case 'buy':
      case 'sell':
        if (!ctx.fence?.counter) return null;
        op.target = ctx.fence.counter;
        op.team = free.slice(0, MIN);
        op.until = this.time + (type === 'buy' ? O.buy.time : O.sell.time);
        break;
    }
    if (!this.launch(g, op, free, MIN)) return null;
    if (op.revenge && op.rival) {
      g.stats.revenges++;
      const boss = this.boss(g);
      if (boss && !boss.isPlayer) boss.say(ctx.rng.pick(GANGS.war.lines.revenge), ctx.law.now, 2.5);
      ctx.bus.emit('log', { text: `Война банд: ${g.def.name} идут мстить на район ${op.rival.def.name} (${fighters(op.team.length)}).`, kind: 'world', ...this.where(g, op.team[0]) });
      return op;
    }
    const boss = this.boss(g);
    if (op.kind === 'loot' && op.loot) {
      this.lootCount.set(op.loot.key, (this.lootCount.get(op.loot.key) ?? 0) + 1);
      this.lootWait.delete(g);
      if (boss && !boss.isPlayer) boss.say(ctx.rng.pick(GANGS.red.lines.go), ctx.law.now, 2.5);
      ctx.bus.emit('log', { text: `${g.def.name} пошли грабить ${op.loot.name} (${fighters(op.team.length)}).`, kind: 'world', ...this.where(g, op.team[0]) });
      return op;
    }
    if (boss && !boss.isPlayer) boss.say(ctx.rng.pick(GANGS.lines.boss), ctx.law.now, 2.5);
    return op;
  }

  /**
   * Объект налёта для банды при красном коде (GANGS.red): не дальше seek px от общаги, не ограбленный уже perCode раз за
   * код, с добычей; вид — по weights (лавка — случайная из ближних с товаром).
   */
  lootTarget(g: Gang): LootTarget | null {
    const { ctx } = this;
    const R = GANGS.red;
    const W = R.watch;
    const dist = (p: Vec2) => Math.hypot(p.x - g.hq.x, p.y - g.hq.y);
    const far = (p: Vec2 | null) => !p || dist(p) > R.seek;
    // Где ВС сейчас много (у объекта и по дороге — danger не меньше watch.hot) — не идут, пока не прождали
    // watch.patience с: ищут, где ВС заняты другим. Остальные — ближе к району и тише — охотнее.
    this.refreshHeat();
    const since = this.lootWait.get(g);
    const bold = since !== undefined && this.time - since >= W.patience;
    const cool = (p: Vec2) => bold || this.danger(g, p) < W.hot;
    const weight = (p: Vec2) => (1 - R.near * Math.min(1, dist(p) / R.seek)) / (1 + this.danger(g, p));
    const spent = (key: string) => (this.lootCount.get(key) ?? 0) >= R.perCode;
    const opts: [LootTarget, number][] = [];
    const A = ctx.arsenal;
    const hall = A?.present ? A.hall ?? A.pad : null;
    // Склад Протектората под охраной всегда «горячий» — не отсеивают, но идут редко (вес ÷ опасность) и большой командой.
    if (A?.present && hall && !far(hall) && !spent('arsenal') && A.slots.some((s) => s.crate && !s.crate.broken)) {
      // Снаружи у проёма ограды крыльца: туда без пропуска можно, дальше — с боем.
      const gate = A.gate;
      const ts = ctx.map.tileSize;
      const out = gate ? ctx.nav.nearestWalkable(gate.x + A.gateDir.x * ts * R.outside, gate.y + A.gateDir.y * ts * R.outside, 4) : -1;
      const approach = out >= 0 ? { x: ctx.nav.worldX(out), y: ctx.nav.worldY(out) } : null;
      opts.push([{ kind: 'arsenal', key: 'arsenal', at: hall, alt: A.pad ?? A.gate, approach, name: R.names.arsenal, shop: null }, R.weights.arsenal * weight(hall)]);
    }
    const S = ctx.supply;
    if (S?.store && !far(S.store) && !spent('depot') && cool(S.store) && R.depotItems.some((id) => S.count(id) > 0)) {
      opts.push([{ kind: 'depot', key: 'depot', at: S.store, alt: S.waitSpot, approach: null, name: R.names.depot, shop: null }, R.weights.depot * weight(S.store)]);
    }
    const Ac = ctx.academy;
    const acAt = Ac?.present ? Ac.counter ?? Ac.turnstile ?? Ac.placCenter : null;
    if (acAt && !far(acAt) && !spent('academy') && cool(acAt)) {
      opts.push([{ kind: 'academy', key: 'academy', at: acAt, alt: Ac.placCenter, approach: null, name: R.names.academy, shop: null }, R.weights.academy * weight(acAt)]);
    }
    const shops = (ctx.shops?.shops ?? []).filter((s) => !far(s.front) && !spent(`shop:${s.name}:${s.id}`) && cool(s.front) && [...s.shelf.values()].some((n) => n > 0));
    if (shops.length) {
      const ws = shops.map((x) => weight(x.front));
      let r = ctx.rng.range(0, ws.reduce((a, b) => a + b, 0));
      const s = shops.find((_, i) => (r -= ws[i]) < 0) ?? shops[shops.length - 1];
      // Снаружи у двери: оттуда — стволы и дверь с петель (заперто на комендантский час).
      const out = ctx.locks?.enabled ? ctx.locks.outsideShop(s, ctx.map.tileSize * R.outside * 0.5) : null;
      const a = out ? ctx.nav.nearestWalkable(out.x, out.y, 3) : -1;
      const approach = a >= 0 ? { x: ctx.nav.worldX(a), y: ctx.nav.worldY(a) } : null;
      opts.push([{ kind: 'shop', key: `shop:${s.name}:${s.id}`, at: s.front, alt: null, approach, name: `лавку «${s.name}»`, shop: s }, R.weights.shop * weight(s.front)]);
    }
    // Везде горячо (склад Протектората — всегда, он не в счёт) — выжидают (не дольше watch.patience с с начала
    // ожидания): иначе последней целью оставалась бы крепость с вахтой.
    if (!bold && !opts.some(([t]) => t.kind !== 'arsenal')) opts.length = 0;
    if (!opts.length) {
      if (since === undefined) {
        this.lootWait.set(g, this.time);
        this.stats.waited++;
      }
      return null;
    }
    let r = ctx.rng.range(0, opts.reduce((a, [, w]) => a + w, 0));
    for (const [t, w] of opts) if ((r -= w) < 0) return t;
    return opts[opts.length - 1][0];
  }

  /** Снимок «где ВС» для налётов (heat): не чаще раза в GANGS.red.avoid.every с. */
  private refreshHeat(): void {
    const A = GANGS.red.avoid;
    if (this.heat && this.time - this.heatTime < A.every) return;
    this.heatTime = this.time;
    const { map, entities } = this.ctx;
    const W = Math.ceil((map.width * map.tileSize) / A.cell);
    const H = Math.ceil((map.height * map.tileSize) / A.cell);
    if (!this.heat || this.heatW !== W || this.heatH !== H) {
      this.heat = new Uint8Array(W * H);
      this.heatW = W;
      this.heatH = H;
    } else this.heat.fill(0);
    const heat = this.heat;
    const rc = Math.ceil(A.r / A.cell);
    const r2 = A.r * A.r;
    for (const o of entities.list) {
      if (!o.alive || !o.fit || o.isPlayer || o.cadet || !FACTIONS[o.faction].authority) continue;
      const cx = Math.floor(o.x / A.cell);
      const cy = Math.floor(o.y / A.cell);
      for (let y = Math.max(0, cy - rc); y <= Math.min(H - 1, cy + rc); y++) {
        for (let x = Math.max(0, cx - rc); x <= Math.min(W - 1, cx + rc); x++) {
          const dx = (x + 0.5) * A.cell - o.x;
          const dy = (y + 0.5) * A.cell - o.y;
          if (dx * dx + dy * dy > r2) continue;
          const i = y * W + x;
          if (heat[i] < 255) heat[i]++;
        }
      }
    }
  }

  /** Сколько боеспособных ВС ближе GANGS.red.avoid.r к точке (по снимку heat). */
  vsNear(x: number, y: number): number {
    const A = GANGS.red.avoid;
    if (!this.heat) return 0;
    const cx = Math.floor(x / A.cell);
    const cy = Math.floor(y / A.cell);
    if (cx < 0 || cy < 0 || cx >= this.heatW || cy >= this.heatH) return 0;
    return this.heat[cy * this.heatW + cx];
  }

  /**
   * Опасность налёта банды g на точку p (GANGS.red.watch): ВС у объекта сверх guardFree (× guardW) и клетки под
   * присмотром ВС на прямой от общаги (× routeW).
   */
  private danger(g: Gang, p: Vec2): number {
    const R = GANGS.red;
    const W = R.watch;
    // Охрану объекта до guardFree человек команда берёт на себя — опасны лишние.
    let d = Math.max(0, this.vsNear(p.x, p.y) - W.guardFree) * W.guardW;
    const n = Math.max(1, Math.floor(Math.hypot(p.x - g.hq.x, p.y - g.hq.y) / R.avoid.cell));
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (this.vsNear(g.hq.x + (p.x - g.hq.x) * t, g.hq.y + (p.y - g.hq.y) * t) > 0) d += W.routeW;
    }
    return d;
  }

  /** Цена шага пути налётчиков (Mover.extraCost): ближе avoid.r к ВС — +avoid.cost (в обход дворами и переулками). */
  lootCost(): (anchor: number) => number {
    this.refreshHeat();
    if (!this.lootCostFn) {
      const { nav } = this.ctx;
      const cost = GANGS.red.avoid.cost;
      this.lootCostFn = (a) => (this.vsNear(nav.worldX(a), nav.worldY(a)) > 0 ? cost : 0);
    }
    return this.lootCostFn;
  }

  /** Налёт сорван (полегла команда): отход домой, журнал. */
  abortLoot(op: GangOp, by: Character): void {
    if (!op.loot) return;
    this.stats.aborted++;
    by.say(this.ctx.rng.pick(GANGS.red.lines.retreat), this.ctx.law.now, 2);
    this.ctx.bus.emit('log', { text: `${op.gang.def.name}: налёт на ${op.loot.name} сорван — уходят.`, kind: 'world', ...this.where(op.gang, by) });
  }

  /**
   * Налёт на лавку: дверь заперта (комендантский час) — выбивают (Locks.breakShop), чтобы пройти к прилавку; на
   * остальные объекты — с боем, как вооружённые (вахта не держит). true — путь теперь открыт.
   */
  breakIn(op: GangOp): boolean {
    const s = op.loot?.shop;
    if (!s || !this.ctx.locks?.enabled) return false;
    return this.ctx.locks.breakShop(s);
  }

  /**
   * Налёт: боец у объекта уносит порцию добычи в общак (GANGS.red). false — брать нечего или порции кончились (дело
   * сделано — домой).
   */
  grab(op: GangOp, by: Character): boolean {
    const { ctx } = this;
    const t = op.loot;
    const R = GANGS.red;
    if (!t || (op.hauls ?? 0) <= 0) return false;
    const g = op.gang;
    let got = false;
    switch (t.kind) {
      case 'arsenal': {
        const k = ctx.arsenal?.plunder() ?? null;
        if (k === 'ammo') g.stash.add('ammo_smg', 90);
        else if (k === 'grenades') g.stash.add('grenade', 3);
        else if (k) g.stash.add('mp7', 1);
        got = !!k;
        break;
      }
      case 'depot': {
        const S = ctx.supply;
        const id = R.depotItems.find((i) => S.count(i) > 0);
        const n = id ? S.withdraw(id, R.depotTake) : 0;
        if (id && n > 0) g.stash.add(id, n);
        got = n > 0;
        break;
      }
      case 'academy': {
        const [id, n] = ctx.rng.pick(R.academyLoot);
        g.stash.add(id, n);
        got = true;
        break;
      }
      case 'shop': {
        const s = t.shop;
        if (!s) break;
        let left: number = R.shopTake;
        for (const [id, n] of s.shelf) {
          if (left <= 0) break;
          const k = Math.min(n, left);
          if (k <= 0) continue;
          s.shelf.set(id, n - k);
          g.stash.add(id, k);
          left -= k;
        }
        const cash = ctx.ledger.pay(s.till, this.purse(g), R.till, 'looting');
        got = left < R.shopTake || cash > 0;
        if (got && s.vendor?.alive) s.vendor.say(ctx.rng.pick(GANGS.lines.pay), ctx.law.now + 0.6, 2);
        break;
      }
    }
    if (!got) return false;
    op.hauls = (op.hauls ?? 0) - 1;
    g.stats.looted++;
    this.stats.hauls++;
    op.won = true;
    by.say(ctx.rng.pick(R.lines.grab), ctx.law.now, 1.8);
    if ((op.hauls ?? 0) <= 0) ctx.bus.emit('log', { text: `${g.def.name} ограбили ${t.name} и уходят на район.`, kind: 'world', ...this.where(g, by) });
    return true;
  }

  /** Отправить команду на дело: напарников — вместе, мозг дела каждому. false — людей меньше min. */
  private launch(g: Gang, op: GangOp, free: Character[], min: number): boolean {
    const { ctx } = this;
    const type = op.kind;
    if (op.team.length < min) return false;
    // Кто идёт в паре — на дело вместе с напарником (никого не бросают одного в городе).
    for (const c of [...op.team]) {
      const b = c.brain;
      if (!(b instanceof CitizenBrain)) continue;
      const lead = b.crewLead ?? c;
      const lb = lead.brain instanceof CitizenBrain ? lead.brain : null;
      for (const o of [lead, ...(lb?.escort ?? [])]) if (!op.team.includes(o) && free.includes(o)) op.team.push(o);
    }
    // Ведёт старший по рангу (GangRanks).
    if (this.ranks.enabled) op.team.sort((a, b) => b.gangRank - a.gangRank);
    for (const c of op.team) {
      // Место в очереди за рационом — не держать, пока на деле.
      ctx.economy.leaveQueue(c);
      const b = c.brain;
      if (!(b instanceof CitizenBrain)) continue;
      b.leaveCrew();
      b.dropCrew();
    }
    g.op = op;
    this.stats.ops++;
    if (type === 'raid') g.stats.raids++;
    if (type === 'hit') g.stats.hits++;
    if (type === 'convoy') g.stats.convoys++;
    if (type === 'storm') g.stats.storms++;
    if (type === 'storm' && op.group?.task === 'hunt') g.stats.hunts++;
    if (type === 'defend') g.stats.defends++;
    if (type === 'loot') {
      g.stats.loots++;
      this.stats.loots++;
      if (op.loot) this.stats.byKind[op.loot.kind]++;
    }
    for (const c of op.team) c.brain = new GangOpBrain(c, ctx, op, c.brain);
    return true;
  }

  /**
   * Подполье зовёт банды на дело (group.task: prison — штурм тюрьмы, hunt — охота на патруль ВС): каждая (на
   * охоту — только с общагой не дальше GANGS.ops.hunt.seek), где хватает свободных бойцов, шлёт своих к месту
   * сбора at (мирное дело — дань, торговля, налёт — бросают; удар по ВС и засаду — нет). Кто пошёл.
   */
  joinStorm(at: Vec2, group: UndergroundGroup): Character[] {
    const out: Character[] = [];
    for (const g of this.gangs) {
      if (group.task === 'hunt' && Math.hypot(g.hq.x - at.x, g.hq.y - at.y) > GANGS.ops.hunt.seek) continue;
      if (g.op) {
        if (g.op.kind === 'hit' || g.op.kind === 'convoy' || g.op.kind === 'storm' || g.op.kind === 'loot') continue;
        // Идут на чужой район или игрок с бригадой — подполье обойдётся без них.
        if (g.op.guest || (g.op.point && (g.op.kind === 'raid' || this.land.siegeOf(g.op.point)))) continue;
        this.endOp(g);
      }
      // Пора на чужой район — своё важнее чужого штурма.
      if (this.land.enabled && !this.paused && this.jobs.paceOf(g) > 0 && this.time > g.nextRaid - GANG_LAND.raid.soon) continue;
      const op = this.startOp(g, 'storm', false, { at, group });
      if (op) out.push(...op.team);
    }
    return out;
  }

  /** Боец ещё на штурме с этой группой подполья. */
  stormingWith(c: Character, group: UndergroundGroup): boolean {
    const b = c.brain;
    return b instanceof GangOpBrain && b.op.kind === 'storm' && b.op.group === group;
  }

  private endOp(g: Gang): void {
    const op = g.op;
    if (!op) return;
    this.ranks.opDone(op);
    for (const c of op.team) if (c.brain instanceof GangOpBrain) c.brain.finish(c, this.ctx);
    g.op = null;
    this.homeTogether(g, op.team);
    // Красный код при вакханалии — налёт за налётом (GANGS.red.every); ночью дела чаще (распорядок).
    if (this.ctx.war.redChaos) g.nextOp = this.time + this.ctx.rng.range(GANGS.red.every[0], GANGS.red.every[1]);
    else g.nextOp = this.time + this.ctx.rng.range(GANGS.ops.every[0], GANGS.ops.every[1]) * (this.ctx.routine.night ? ROUTINE.night.opsMul : 1);
  }

  /**
   * После дела — назад на район вместе: первый вне района ведёт, остальные вне района — колонной за
   * ним (по одному по городу не ходят).
   */
  private homeTogether(g: Gang, team: Character[]): void {
    const out = team.filter((c) => c.alive && c.fit && !c.isPlayer && c.law.phase === 'none' && c.brain instanceof CitizenBrain && !this.inTurf(g, c.x, c.y));
    if (out.length < 2) return;
    const lead = out[0].brain as CitizenBrain;
    for (const c of out.slice(1)) lead.adopt(c);
    lead.headHome();
  }

  update(dt: number): void {
    this.time += dt;
    // Выручка: все выбыли или время вышло — по домам.
    for (let i = this.rescues.length - 1; i >= 0; i--) {
      const op = this.rescues[i];
      const active = op.team.some((c) => c.alive && c.brain instanceof GangOpBrain && c.brain.op === op);
      if (active && this.time <= op.until) continue;
      for (const c of op.team) if (c.brain instanceof GangOpBrain && c.brain.op === op) c.brain.finish(c, this.ctx);
      this.rescues.splice(i, 1);
      // После разбора — кто дерётся, тот дерётся; домой вместе — только после выручки.
      if (op.kind !== 'punish') this.homeTogether(op.gang, op.team);
    }
    this.ctx.fence?.update(dt);
    if (!this.gangs.length) return;
    this.prowl.update(this.time);
    this.player.update(this.ctx.player);
    if (this.land.enabled) {
      this.land.update(dt);
      this.ranks.update();
      this.jobs.update(this.ctx.player, dt);
      this.street.update(this.ctx.player);
    }
    this.scan -= dt;
    if (this.scan <= 0) {
      this.scan = GANGS.feud.scanEvery;
      this.scanFeuds();
    }
    this.armTimer -= dt;
    if (this.armTimer <= 0) {
      this.armTimer = 2;
      for (const g of this.gangs) {
        this.armAtHq(g);
        this.ranks.fill(g);
        this.coolOff(g);
      }
    }
    // Вакханалия: красный код начался — первые налёты скоро (GANGS.red.first); кончился — счёт налётов сначала.
    const red = this.ctx.war.redChaos;
    if (red !== this.wasRed) {
      this.wasRed = red;
      if (red) {
        for (const g of this.gangs) {
          // Мирные дела (дань, налёт на чужой район, покупка, продажа) бросают — город ничей, пора грабить; дела с
          // подпольем (штурм, охота) и удар по ВС — доводят.
          if (g.op && RED_DROP.has(g.op.kind)) this.endOp(g);
          g.nextOp = Math.min(g.nextOp, this.time + this.ctx.rng.range(GANGS.red.first[0], GANGS.red.first[1]));
        }
      }
      else {
        this.lootCount.clear();
        this.lootWait.clear();
      }
    }
    for (const g of this.gangs) {
      const op = g.op;
      if (op) {
        const active = op.team.some((c) => c.alive && c.brain instanceof GangOpBrain);
        if (!active || this.time > op.until) this.endOp(g);
        continue;
      }
      if (this.paused || this.time < g.nextOp) continue;
      // Красный код: при вакханалии — налёты на объекты (ВС на улицах и у Управы), иначе банды пережидают.
      if (this.ctx.war.code === 'red') {
        if (red && !this.startOp(g, 'loot')) g.nextOp = this.time + 5;
        continue;
      }
      // Заказ подполья через барыгу — сперва (оплачен); иначе — своё дело.
      const paid = !!this.ctx.fence?.orders && this.ctx.fence.takeOrder();
      if (!this.startOp(g, undefined, paid)) {
        if (paid) this.ctx.fence.placeOrder();
        g.nextOp = this.time + 10;
      }
    }
  }
}

const near: Character[] = [];

/**
 * Якоря района, связные с общагой по тайлам района (с кромкой); из них — в зонах района (если таких
 * мало — все связные).
 */
function turfComponent(nav: AiContext['nav'], mask: Uint8Array, hq: Vec2, turf: Set<number>): number[] {
  const mw = nav.map.width;
  const inMask = (i: number) => mask[(nav.ay(i) + 1) * mw + nav.ax(i) + 1] === 1;
  const start = nav.nearestWalkable(hq.x, hq.y, 3);
  if (start < 0) return [...turf].flatMap((z) => nav.anchorsByZone.get(z) ?? []);
  const seen = new Uint8Array(nav.w * nav.h);
  const out: number[] = [];
  const q = [start];
  seen[start] = 1;
  while (q.length) {
    const i = q.pop()!;
    out.push(i);
    const ax = nav.ax(i);
    const ay = nav.ay(i);
    for (const [dx, dy] of DIRS) {
      const x = ax + dx;
      const y = ay + dy;
      if (!nav.isWalkable(x, y)) continue;
      const j = y * nav.w + x;
      if (seen[j] || !inMask(j)) continue;
      seen[j] = 1;
      q.push(j);
    }
  }
  out.sort((a, b) => a - b);
  const own = out.filter((i) => turf.has(nav.zone[i]));
  return own.length >= 50 ? own : out;
}

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

/** Тайлы зон района, расширенные на edge тайлов (квадратное окно, по строкам и столбцам). */
function turfMask(map: AiContext['map'], turf: Set<number>, edge: number): Uint8Array {
  const { width: w, height: h } = map;
  const base = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) if (turf.has(map.zoneGrid[i])) base[i] = 1;
  const row = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let k = Math.max(0, x - edge); k <= Math.min(w - 1, x + edge); k++) {
        if (base[y * w + k]) {
          row[y * w + x] = 1;
          break;
        }
      }
    }
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let k = Math.max(0, y - edge); k <= Math.min(h - 1, y + edge); k++) {
        if (row[k * w + x]) {
          out[y * w + x] = 1;
          break;
        }
      }
    }
  }
  return out;
}

/** Дела, которые банда бросает с началом красного кода при вакханалии (ради налётов, GANGS.red). */
const RED_DROP: ReadonlySet<GangOpKind> = new Set<GangOpKind>(['racket', 'raid', 'buy', 'sell']);

/** «1 боец», «3 бойца», «5 бойцов» — для журнала. */
function fighters(n: number): string {
  const a = n % 10;
  const b = n % 100;
  const w = a === 1 && b !== 11 ? 'боец' : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 'бойца' : 'бойцов';
  return `${n} ${w}`;
}
