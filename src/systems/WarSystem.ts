/** Описание системы — docs/war.md. */
import { REBEL_UNIT } from '../config/factions';
import { COMBAT } from '../config/combat';
import type { Character } from '../entities/Character';
import type { AiContext } from '../ai/AiContext';
import type { Vec2 } from '../core/math';
import { MERCY } from '../config/mercy';
import { WAR } from '../config/war';
import { FIRETEAMS } from '../config/fireteams';
import { ALARM } from '../config/underground';
import { FACTIONS, cpUnit } from '../config/factions';
import { T } from '../world/tiles';
import { ZONE_NAMES } from '../config/names';
import { equipKit, poiWorld } from './Population';
import { RebelBrain } from '../ai/brains/RebelBrain';
import { CpBrain } from '../ai/brains/CpBrain';
import { OtaBrain } from '../ai/brains/OtaBrain';
import { CitizenBrain } from '../ai/brains/CitizenBrain';
import { DefectorBrain } from '../ai/brains/DefectorBrain';
import { RebelCommand } from './RebelCommand';
import { spawnRole } from './Roster';
import { armySpec } from './Population';
import { isMedic, type Corpse } from './CombatSystem';
import { CrimeScenes } from './CrimeScenes';
import { Dugouts } from './Dugouts';
import { StreetDefense } from './StreetDefense';
import { StreetAssault } from './StreetAssault';
import { refreshClothes } from './Gear';
import { lineOfSight } from '../world/visibility';
import { VISION } from '../config/vision';
import type { IncidentKind } from '../config/radio';
import { computeLinePositions, makeCoverCost, type LinePos } from './FrontLine';

/** Соседи поста (postWait) — свой буфер: зовут из чужих обходов. */
const postNear: Character[] = [];
const mercyNear: Character[] = [];
/** Чем занят горожанин, который подчинился ВС (MERCY.order): идёт в укрытие или домой, забился в угол от страха. */
const OBEYING: ReadonlySet<string> = new Set(['shelter', 'home', 'hide', 'panic']);
/** Под какой крышей игрок «ушёл с улицы»: жильё, лавка, цех — не Управа и не режимный объект. */
const ROOFS: ReadonlySet<string> = new Set(['residential', 'shop', 'industrial']);

/** Мозг бойца отряда — если он сейчас «свой» (задержанный ведёт себя как PrisonerBrain). */
function rebelBrain(r: Character): RebelBrain | null {
  return r.brain instanceof RebelBrain ? r.brain : null;
}

/**
 * Код тревоги: зелёный — спокойно; жёлтый — серия убийств или приказ с терминала (убитый патрульный — нет: на него
 * отвечают на месте, красится его участок улицы — systems/Sectors; без секторов — да); красный — КПП прорван,
 * повстанцы в городе штурмуют Управа (возрождения нет ни у кого).
 */
export type AlertCode = 'green' | 'yellow' | 'red';

/** Идущий капт КПП: до какого времени и счёт убийств в зоне. */
/** Подробности тревоги для рации: вид происшествия, кто доложил, подозреваемый, пострадавший; radio: false — не в эфир. */
export interface AlarmInfo {
  kind?: IncidentKind;
  reporter?: Character | null;
  suspect?: Character | null;
  victim?: { name: string } | null;
  radio?: boolean;
  /** Приметы и направление для рации (Radio.ReportOpts). */
  desc?: string;
  dirText?: string;
  /** Где прочёсывать (точка тревоги для патрулей); null/нет — место происшествия. Рация — по месту происшествия. */
  sweep?: { x: number; y: number } | null;
}

/** Бой за двор КПП (WAR.battle): идёт, пока у двора есть штурмующие. */
export interface Capture {
  since: number;
  rebelKills: number;
  cpKills: number;
  /** Сколько секунд подряд во дворе повстанцы, а боеспособных ВС нет (WAR.battle.settle). */
  secured: number;
  /** Повстанцы и защитники во дворе (на последнем тике). */
  inside: number;
  guards: number;
  /** Штурмующие в деле и хватает ли их, чтобы идти вперёд (WAR.battle.press). */
  attackers: number;
  press: boolean;
  /** Гарнизон двора в начале боя. */
  defenders: Character[];
  /** За какой двор бой (индекс в Front.points). */
  point: number;
}

/**
 * Точка тамбура КПП (как D3–D4 / D5–D6 на UnionRP): камера коридора между воротами, её посты
 * и доля коридора (от внешних ворот), которую она занимает.
 */
export interface DPoint {
  name: string;
  /** Зона двора на карте, посты в нём, пол двора (якоря, от входа со стороны пустоши) и центр. */
  zone: number;
  posts: Vec2[];
  floor: number[];
  center: Vec2;
}


/** Фронт — пограничный КПП: пустошь с отрядами повстанцев по ту сторону ворот. */
export interface Front {
  index: number;
  name: string;
  /** Центр пустоши, px. */
  exit: Vec2;
  /** Центры внешних ворот, середина шорта, внутренние ворота, точка за ними (в сторону города). */
  outerGate: Vec2;
  midGate: Vec2;
  innerGate: Vec2;
  /** Проходы между дворами, как в CS: шорт (прямой) и лонг (обход поверху) — якоря и зоны. */
  short: number[];
  long: number[];
  shortZone: number;
  longZone: number;
  apron: Vec2;
  posts: Vec2[];
  /** Проходная со стороны города (зона, -1 — нет) и её посты RCT. */
  gatehouse: number;
  gatePosts: Vec2[];
  /** Где проходная открывается в город: двери на проспект и боковые выходы (POI city_exit). */
  cityExits: Vec2[];
  /** Якоря пустоши у этого КПП и укрытия бункера. */
  outlands: number[];
  bunker: number[];
  /** Все бойцы повстанцев на этом фронте (из всех подошедших отрядов). */
  squad: Character[];
  /** Когда здесь последний раз стреляли (для маркеров на экране). */
  lastShot: number;
  /** О штурме текущего отряда уже сообщили. */
  assaultAnnounced: boolean;
  /** Пол КПП (внешний двор, шорт, внутренний двор), от внешних ворот к внутренним. */
  corridor: number[];
  /** Точки тамбура: [внешняя, внутренняя]; сколько из них (с внешней) держат повстанцы. */
  points: DPoint[];
  held: number;
  /** КПП прорван (все точки у повстанцев) — 'rebels'; идущий капт (счёт убийств). */
  owner: 'combine' | 'rebels';
  capture: Capture | null;
  nextCaptureAt: number;
  heldSince: number;
  /** Сколько секунд в отбиваемой точке нет повстанцев (а ВС уже там). */
  rebelFree: number;
  /** Когда следующий контрудар с ГЭС по захваченной точке. */
  retakeAt: number;
  reinforceAt: number;
  medicAt: number;
}

/**
 * Война на границе. У каждого пограничного КПП по ту сторону ворот — отряды повстанцев,
 * постоянная перестрелка с часовыми GRID. Иногда отряд идёт на прорыв через коридор;
 * прорвавшийся в город объявляет КРАСНЫЙ КОД: комендантский час, из Управы выходит OTA,
 * ВС прочёсывает город. Когда прорвавшихся не осталось — отбой (зелёный код).
 */
export class WarSystem {
  code: AlertCode = 'green';
  /** Код, включённый с терминала Коменданта (держится до отмены), и кто его включил. */
  manualCode: AlertCode | null = null;
  private manualBy: Character | null = null;
  curfew = false;
  readonly fronts: Front[] = [];
  readonly infiltrators = new Set<Character>();
  /** Нападавшие в городе (повстанцы с операций из канализации, напавший на ВС игрок). */
  readonly operatives = new Set<Character>();
  /** Точка тревоги: куда стягиваются патрули, пока нападавших не видно. */
  alarm: { x: number; y: number; until: number } | null = null;
  private yellowSince = 0;
  /** Тела в городе, которые уже заметили (тревога — один раз на тело). */
  private readonly seenCorpses = new Set<Corpse>();
  /** Тела, которые оцепят, когда рядом стихнет бой (CrimeScenes.quiet). */
  private readonly sceneQueue = new Set<Corpse>();
  private corpseScan = 0;
  private otaTimer = 0;
  /** Победа восстания: когда перезапуск карты (событие 'restart'), -1 — не было. */
  restartAt = -1;
  private lastAlarmRaise = -1e9;
  /** Последние известные позиции прорвавшихся (для охоты). */
  readonly lastKnown = new Map<Character, Vec2>();
  /** Укрытия на время комендантского часа: подъезды, дворы, магазин. */
  readonly shelters: number[] = [];
  /** Кто какое укрытие занял (якорь → гражданин). */
  private readonly shelterClaims = new Map<number, Character>();
  readonly ota: Character[] = [];
  private time = 0;
  private redSince = 0;
  private calm = 0;
  private scanTimer = 0;
  curfewSince = 0;
  /** Повстанцы рвутся в город (WAR.cityPushOn: прорван КПП или все точки D). */
  cityPush = false;
  /** Мобилизованные красным кодом ВС (CpBrain.rally) и места обороны Управы. */
  private mobilized = new Set<Character>();
  private rallySpots: Vec2[] | null = null;
  /** Заслон у прорванного КПП (WAR.blockade): кто стоит и у какого КПП; места заслона. */
  readonly blockaders = new Set<Character>();
  /** Повстанцы у выхода из прорванного КПП (holdGate): прикрывают прорыв в город, на штурм не уходят. */
  readonly gateGuards = new Set<Character>();
  private blockadeFront = -1;
  private blockSpots: Vec2[] = [];
  /** Какой выход держит место заслона (нет — внутренние ворота). */
  private readonly blockAt = new Map<Vec2, Vec2>();
  /** Сколько бойцов волны уже послано через выход (КПП:выход). */
  private readonly exitLoad = new Map<Vec2, number>();
  /** Места сбора у взятого КПП (musterSpots), по фронтам. */
  private readonly musterAt = new Map<number, Vec2[]>();
  private blockadeTimer = 0;
  private mobilizeTimer = 0;
  /** Подкрепления ВС с ГЭС на КПП (тесты отключают, чтобы они не шли через город). */
  reinforcements = true;
  /** Граждане, бегущие к прорванному КПП, чтобы примкнуть к повстанцам. */
  readonly defectors = new Set<Character>();
  private defectIn = 0;
  /** Сколько граждан ещё может уйти за текущий прорыв; граждан было в начале. */
  private defectLeft = 0;
  private citizensAtStart = -1;
  /**
   * Вакханалия красного кода (WorldFeatures.chaos, WAR.defect.red): граждане бегут к повстанцам и при комендантском часе —
   * до внешней точки прорванного КПП — и становятся солдатами или новобранцами. Выкл. — как раньше.
   */
  chaos = false;
  /**
   * defected — всего перешли к повстанцам (из них recruits — новобранцами, в лагерь); warned — окриков «в укрытие, или
   * огонь» и marked — отмечено «огонь на поражение» при красном коде (вакханалия); warnShots — предупредительных выстрелов, heeded —
   * послушались, pardoned — отметка снята: ушёл в укрытие (MERCY.order).
   */
  readonly stats = { defected: 0, recruits: 0, warned: 0, marked: 0, warnShots: 0, heeded: 0, pardoned: 0, counterattacks: 0, nexusFalls: 0, victories: 0, otaDeployed: 0, gateHolders: 0, postGroups: 0, yields: 0 };
  /** Вакханалия: по ним ВС стреляет на поражение (не остановились на окрик, бегут, разыскиваются); отбой красного — снимается. */
  readonly marked = new Set<Character>();
  /** Вакханалия: кого окликнули «в укрытие, или огонь» и когда. */
  private readonly warned = new Map<Character, number>();
  /** Пощада (MERCY.order): до какой ступени дошло с нарушителем — 1 окрик, 2 выстрел вверх — и когда. */
  private readonly orders = new Map<Character, { step: 1 | 2; at: number }>();
  /** Мобилизованный с постов спецназ: собирается в ударные звенья (systems/Vanguard). */
  readonly vanguardPool = new Set<Character>();
  /** Вакханалия: уличные звенья ВС при красном коде (WAR.streets). */
  readonly streets: StreetDefense;
  /** Уличный штурм: прорвавшиеся идут к Управе звеньями от угла к углу (WAR.assault). */
  readonly assault: StreetAssault;
  /** Штурм Управы: накопленный захват (с), захвачен ли и когда, объявлен ли штурм. */
  readonly nexus = { progress: 0, fallen: false, fallenAt: 0, rebels: 0, defenders: 0, wave: false, waveSince: 0, stagedSince: -1 };
  /** Командование сопротивления: армия в лагере, цель главы, клич. */
  readonly command: RebelCommand;
  /** Места преступления: оцепление у тел убитых ВС в городе. */
  readonly scenes: CrimeScenes;
  /** Передовые блиндажи повстанцев у КПП (WAR.dugout): запас, подвоз, отдых, вылазки Протектората. */
  readonly dugouts: Dugouts;

  constructor(private readonly ctx: AiContext) {
    this.command = new RebelCommand(ctx);
    this.scenes = new CrimeScenes(ctx);
    this.buildFronts();
    this.dugouts = new Dugouts(ctx, this);
    this.streets = new StreetDefense(
      ctx,
      () => poiWorld(ctx, 'nexus_gate'),
      () => {
        const out: Vec2[] = [];
        for (const [c, p] of this.lastKnown) if (c.alive && this.infiltrators.has(c)) out.push(p);
        return out;
      },
      () => this.fronts.filter((f) => f.owner === 'rebels').map((f) => f.apron),
    );
    this.assault = new StreetAssault(
      ctx,
      () => poiWorld(ctx, 'nexus_gate'),
      () => {
        // Выручают своих из тюрьмы — уличный штурм стоит.
        if (ctx.prison?.rescue) return null;
        const out: Character[] = [];
        for (const c of this.infiltrators) if (c.alive && c.law.phase === 'none' && rebelBrain(c)?.mode === 'storm') out.push(c);
        return out;
      },
    );
    ctx.combat.shootOnSight = (b) => this.shootsAt(b);
    ctx.economy.paused = () => this.curfew;
    ctx.economy.onSabotage = (spot) => this.raiseAlarm(spot.x, spot.y, 'саботаж узла Протектората', false, { kind: 'sabotage' });
    ctx.combat.onDamage = (target, attacker, killed) => this.onDamage(target, attacker, killed);
    ctx.combat.trade = (c, tx, ty) => this.tradeSpread(c, tx, ty);
    ctx.combat.tradeHurt = (a, t) => this.tradeHurt(a, t);
    ctx.combat.lieSpared = (t, a) => !a.isPlayer && !t.isPlayer && ctx.combat.lieFor?.(t) != null;
    ctx.combat.selfAid = (c) => {
      if (c.isPlayer || ctx.combat.lieFor?.(c) == null || !ctx.rng.chance(WAR.battle.selfAid)) return false;
      const side = FACTIONS[c.faction].authority;
      return !ctx.entities.list.some((o) => o.fit && FACTIONS[o.faction].authority !== side && Math.hypot(o.x - c.x, o.y - c.y) < WAR.battle.alone);
    };
    ctx.combat.lieFor = (c) => {
      const kind = ctx.map.zoneAtWorld(c.x, c.y)?.kind;
      return kind === 'checkpoint' || kind === 'outlands' ? WAR.battle.bleed : null;
    };
    const nav = ctx.nav;
    for (const a of nav.walkable) {
      const t = ctx.map.tileAt(nav.ax(a) + 1, nav.ay(a) + 1);
      const kind = ctx.map.zones[nav.zone[a]]?.kind;
      if ((t === T.INTERIOR || t === T.COURTYARD) && (kind === 'residential' || kind === 'industrial' || kind === 'shop')) this.shelters.push(a);
    }
  }

  get now(): number {
    return this.time;
  }

  /**
   * Фронты по карте: у каждого выхода в пустошь — свой КПП из зон: внешний двор (с воротами к
   * пустоши), внутренний (с воротами к городу), шорт (прямой проход, ближе к оси ворот) и лонг.
   */
  private buildFronts(): void {
    const { map, nav, rng } = this.ctx;
    const ts = map.tileSize;
    const exits = map.poisOf('outlands_exit').map((e) => ({ x: (e.x + 0.5) * ts, y: (e.y + 0.5) * ts }));
    const nearestExit = (p: Vec2) => {
      let best = 0;
      exits.forEach((e, k) => {
        if (Math.hypot(p.x - e.x, p.y - e.y) < Math.hypot(p.x - exits[best].x, p.y - exits[best].y)) best = k;
      });
      return best;
    };
    // Якоря зон КПП, по зонам.
    const zoneAnchors = new Map<number, number[]>();
    for (const a of nav.walkable) {
      const z = nav.zone[a];
      if (map.zones[z]?.kind !== 'checkpoint') continue;
      if (!zoneAnchors.has(z)) zoneAnchors.set(z, []);
      zoneAnchors.get(z)!.push(a);
    }
    const centroid = (list: number[]): Vec2 => ({
      x: list.reduce((s, a) => s + nav.worldX(a), 0) / Math.max(1, list.length),
      y: list.reduce((s, a) => s + nav.worldY(a), 0) / Math.max(1, list.length),
    });
    const avg = (list: Vec2[]) => ({ x: list.reduce((s, p) => s + p.x, 0) / list.length, y: list.reduce((s, p) => s + p.y, 0) / list.length });
    const posts = map.poisOf('checkpoint_post').map((p) => ({ x: (p.x + 0.5) * ts, y: (p.y + 0.5) * ts }));
    exits.forEach((exit, index) => {
      const allHere = [...zoneAnchors.keys()].filter((z) => nearestExit(centroid(zoneAnchors.get(z)!)) === index);
      // Проходная — не часть «войны на D»: её ворота-дверь и посты RCT отдельно.
      const gatehouse = allHere.find((z) => map.zones[z]?.name.endsWith(ZONE_NAMES.gatehouse)) ?? -1;
      const zonesHere = allHere.filter((z) => z !== gatehouse);
      const myPosts = posts.filter((p) => nearestExit(p) === index);
      const dExit = (p: Vec2) => Math.hypot(p.x - exit.x, p.y - exit.y);
      // Ворота: группа ближе к пустоши — внешние, дальше — внутренние (к проспекту).
      const gates: Vec2[] = [];
      for (let y = 0; y < map.height; y++) {
        for (let x = 0; x < map.width; x++) {
          if (map.tileAt(x, y) !== T.GATE) continue;
          const z = map.zoneGrid[y * map.width + x];
          if (zonesHere.includes(z)) gates.push({ x: (x + 0.5) * ts, y: (y + 0.5) * ts });
        }
      }
      gates.sort((a, b) => dExit(a) - dExit(b));
      const groups: Vec2[][] = [];
      for (const g of gates) {
        const last = groups[groups.length - 1];
        if (last && Math.hypot(g.x - last[0].x, g.y - last[0].y) < ts * 4) last.push(g);
        else groups.push([g]);
      }
      const outerGate = groups.length ? avg(groups[0]) : exit;
      const innerGate = groups.length > 1 ? avg(groups[groups.length - 1]) : exit;
      const zoneOfPoint = (p: Vec2) => map.zoneGrid[Math.floor(p.y / ts) * map.width + Math.floor(p.x / ts)];
      const outerZone = zoneOfPoint(outerGate);
      const innerZone = zoneOfPoint(innerGate);
      // Остальные две зоны — шорт (ближе к оси ворот) и лонг.
      const dl = Math.hypot(innerGate.x - outerGate.x, innerGate.y - outerGate.y) || 1;
      const offAxis = (p: Vec2) => Math.abs((p.x - outerGate.x) * (innerGate.y - outerGate.y) - (p.y - outerGate.y) * (innerGate.x - outerGate.x)) / dl;
      const links = zonesHere.filter((z) => z !== outerZone && z !== innerZone).sort((a, b) => offAxis(centroid(zoneAnchors.get(a)!)) - offAxis(centroid(zoneAnchors.get(b)!)));
      const shortZone = links[0] ?? -1;
      const longZone = links[1] ?? -1;
      const anchorsOf = (z: number) => zoneAnchors.get(z) ?? [];
      const floor = (z: number) => anchorsOf(z).filter((a) => map.tileAt(nav.ax(a) + 1, nav.ay(a) + 1) !== T.INTERIOR);
      // Точка за КПП со стороны города: за дверью проходной (нет проходной — за внутренними воротами).
      const doors: Vec2[] = [];
      if (gatehouse >= 0) {
        for (let y = 0; y < map.height; y++) {
          for (let x = 0; x < map.width; x++) {
            if (map.zoneGrid[y * map.width + x] === gatehouse && map.tileAt(x, y) === T.DOOR) doors.push({ x: (x + 0.5) * ts, y: (y + 0.5) * ts });
          }
        }
      }
      const cityDoor = doors.length ? avg(doors) : innerGate;
      const apron = { x: cityDoor.x + ((innerGate.x - outerGate.x) / dl) * 56, y: cityDoor.y + ((innerGate.y - outerGate.y) / dl) * 56 };
      const gatePosts = map.poisOf('gate_post').map((p) => ({ x: (p.x + 0.5) * ts, y: (p.y + 0.5) * ts })).filter((p) => nearestExit(p) === index);
      const cityExits = map.poisOf('city_exit').map((p) => ({ x: (p.x + 0.5) * ts, y: (p.y + 0.5) * ts })).filter((p) => nearestExit(p) === index);
      const outlands: number[] = [];
      for (const a of nav.walkable) {
        if (map.zones[nav.zone[a]]?.kind !== 'outlands' || dExit({ x: nav.worldX(a), y: nav.worldY(a) }) >= 14 * ts) continue;
        // Пол и порог передового блиндажа — не «открытая пустошь»: ни собираться, ни занимать позицию внутри незачем
        // (мозги армии научатся пользоваться блиндажом позже).
        const tx = nav.ax(a);
        const ty = nav.ay(a);
        if (map.tileAt(tx, ty) === T.DUGOUT || map.tileAt(tx + 1, ty) === T.DUGOUT || map.tileAt(tx, ty + 1) === T.DUGOUT || map.tileAt(tx + 1, ty + 1) === T.DUGOUT) continue;
        outlands.push(a);
      }
      const bunker = zonesHere.flatMap((z) => anchorsOf(z).filter((a) => map.tileAt(nav.ax(a) + 1, nav.ay(a) + 1) === T.INTERIOR));
      const byDist = (from: Vec2) => (a: number, b: number) =>
        Math.hypot(nav.worldX(a) - from.x, nav.worldY(a) - from.y) - Math.hypot(nav.worldX(b) - from.x, nav.worldY(b) - from.y);
      const corridor = [...floor(outerZone), ...floor(shortZone), ...floor(innerZone)].sort(byDist(outerGate));
      const names = WAR.pointNames[index] ?? [`D${index * 2 + 1}`, `D${index * 2 + 2}`];
      const outerFloor = floor(outerZone).sort(byDist(outerGate));
      const outerCenter = outerFloor.length ? centroid(outerFloor) : outerGate;
      const innerFloor = floor(innerZone).sort(byDist(outerCenter));
      const points: DPoint[] = [
        { name: names[0], zone: outerZone, posts: myPosts.filter((p) => zoneOfPoint(p) === outerZone), floor: outerFloor, center: outerCenter },
        { name: names[1], zone: innerZone, posts: myPosts.filter((p) => zoneOfPoint(p) === innerZone), floor: innerFloor, center: innerFloor.length ? centroid(innerFloor) : innerGate },
      ];
      const shortFloor = floor(shortZone).sort(byDist(outerGate));
      const longFloor = floor(longZone).sort(byDist(outerGate));
      const baseName = (map.zones[outerZone]?.name ?? `КПП ${index + 1}`).replace(/ · .*$/, '');
      this.fronts.push({
        index, name: baseName, exit, outerGate, midGate: shortFloor.length ? centroid(shortFloor) : avg([outerGate, innerGate]), innerGate, apron,
        posts: myPosts, gatehouse, gatePosts, cityExits, outlands, bunker, short: shortFloor, long: longFloor, shortZone, longZone,
        squad: [],
        lastShot: -1e9, reinforceAt: 0, medicAt: 0, assaultAnnounced: false, corridor, points, held: 0,
        owner: 'combine', capture: null, nextCaptureAt: WAR.capture.firstAfter + rng.range(0, 10), heldSince: 0, rebelFree: 0, retakeAt: 0,
      });
    });
  }

  /** Персонаж на улице (не в подъезде/дворе/помещении). */
  outdoors(c: { x: number; y: number }): boolean {
    const map = this.ctx.map;
    const tx = Math.floor(c.x / map.tileSize);
    const ty = Math.floor(c.y / map.tileSize);
    const t = map.tileAt(tx, ty);
    if (t === T.INTERIOR || t === T.COURTYARD || t === T.DOOR) return false;
    const kind = map.zoneAtTile(tx, ty)?.kind;
    return kind !== 'shop' && kind !== 'nexus' && kind !== 'cells';
  }

  /** Нарушает ли персонаж комендантский час (после отсрочки на то, чтобы дойти до дома). */
  curfewViolation(c: Character): boolean {
    return (
      this.curfew && this.time - this.curfewSince > WAR.curfewGrace && c.alive &&
      !FACTIONS[c.faction].authority && c.law.phase === 'none' && this.outdoors(c)
    );
  }

  /**
   * Укрытие для гражданина на время комендантского часа: ближайшее из случайной выборки, но не
   * занятое другими и не вплотную к занятым (иначе толпа набивается в один тупик и застревает).
   */
  nearestShelter(x: number, y: number, who: Character | null = null): number {
    const nav = this.ctx.nav;
    if (who) this.releaseShelter(who);
    const claimed = [...this.shelterClaims.entries()].filter(([, c]) => c.alive).map(([a]) => a);
    // Чужой дом заперт (systems/Locks.ts): укрытие — свой дом, двор, подъезд, куда пустят.
    const locked = who ? this.ctx.locks?.blockerFor(who) : undefined;
    let best = -1;
    let bestD = Infinity;
    for (let k = 0; k < 60 && this.shelters.length; k++) {
      const a = this.ctx.rng.pick(this.shelters);
      if (locked?.(a)) continue;
      const ax = nav.worldX(a);
      const ay = nav.worldY(a);
      let d = Math.hypot(ax - x, ay - y);
      for (const b of claimed) if (Math.hypot(nav.worldX(b) - ax, nav.worldY(b) - ay) < WAR.shelterSpacing) d += WAR.shelterCrowdPenalty;
      if (d < bestD) {
        bestD = d;
        best = a;
      }
    }
    if (who && best >= 0) this.shelterClaims.set(best, who);
    return best;
  }

  releaseShelter(who: Character): void {
    for (const [a, c] of this.shelterClaims) if (c === who) this.shelterClaims.delete(a);
  }

  /** Розыск снят (LawSystem.onCleared): он больше не «нападавший» — тревогу не держит, к последнему месту не идут. */
  forgive(c: Character): void {
    this.operatives.delete(c);
    if (!this.infiltrators.has(c)) this.lastKnown.delete(c);
    this.marked.delete(c);
    this.warned.delete(c);
    this.orders.delete(c);
  }

  /** Сообщить: сотрудник Протектората видит прорвавшегося. */
  sighted(c: Character): void {
    if (this.infiltrators.has(c) || this.operatives.has(c)) this.lastKnown.set(c, { x: c.x, y: c.y });
  }

  /** Ближайшая известная позиция прорвавшегося. */
  nearestKnown(x: number, y: number): Vec2 | null {
    let best: Vec2 | null = null;
    let bestD = Infinity;
    for (const [c, p] of this.lastKnown) {
      if (!c.alive || (!this.infiltrators.has(c) && !this.operatives.has(c))) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    // Никого не видели — точка тревоги (пока не истекла).
    if (!best && this.alarm && this.time < this.alarm.until) best = { x: this.alarm.x, y: this.alarm.y };
    return best;
  }

  /**
   * Принудительный штурм (отладка, тесты): отряд фронта идёт на прорыв в город. Нет отряда — из
   * лагеря выходит боец армии прямо на пустошь этого КПП.
   */
  forceAssault(front = 0): void {
    const f = this.fronts[front];
    if (!f) return;
    if (f.squad.length === 0 && f.outlands.length) {
      const a = this.ctx.rng.pick(f.outlands);
      const c = spawnRole(this.ctx, armySpec('rebel_soldier', 'rebel_soldier', REBEL_UNIT.soldier), { x: this.ctx.nav.worldX(a), y: this.ctx.nav.worldY(a) });
      const b = c ? rebelBrain(c) : null;
      if (c && b) {
        b.setFront(front);
        b.march('gather');
        f.squad.push(c);
      }
    }
    for (const r of f.squad) rebelBrain(r)?.orderAssault();
  }

  /**
   * Посты, где сейчас стоят защитники (для огня на подавление и беспокоящего огня): часовой поста или легионер на нём —
   * боеспособный и не дальше WAR.mannedReach px от поста. Пост, за которым часовой только числится (погиб и бежит с ГЭС,
   * ушёл на отход), — не цель: его, может быть, уже держат повстанцы.
   */
  guardPosts(f: Front): Vec2[] {
    const out: Vec2[] = [];
    const R = WAR.mannedReach;
    const at = (c: Character, p: Vec2) => c.fit && Math.abs(c.x - p.x) < R && Math.abs(c.y - p.y) < R && Math.hypot(c.x - p.x, c.y - p.y) < R;
    for (const g of this.guardsOf(f).guards) {
      const b = g.brain as CpBrain;
      if (b.guardPost && b.fsm.current !== 'retreat' && at(g, b.guardPost)) out.push(b.guardPost);
    }
    for (const o of this.ota) {
      const b = o.brain;
      if (o.alive && b instanceof OtaBrain && b.front === f.index && b.post && at(o, b.post) && !out.includes(b.post)) out.push(b.post);
    }
    return out;
  }

  /** Индекс точки тамбура, к которой относится пост (или -1). */
  pointOfPost(f: Front, post: Vec2): number {
    const k = f.points.findIndex((pt) => pt.posts.some((p) => p.x === post.x && p.y === post.y));
    if (k >= 0) return k;
    // Место часового гарнизона (garrisonSpots) — по двору, в котором оно.
    const at = this.sectionAt(f, post.x, post.y);
    return at === 0 ? 0 : at === 2 ? 1 : -1;
  }

  /**
   * Часть КПП фронта f под точкой: 0 — внешний двор, 1 — шорт или лонг, 2 — внутренний двор,
   * -1 — не КПП этого фронта.
   */
  sectionAt(f: Front, x: number, y: number): number {
    const map = this.ctx.map;
    const ts = map.tileSize;
    const tx = Math.floor(x / ts);
    const ty = Math.floor(y / ts);
    if (tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) return -1;
    const z = map.zoneGrid[ty * map.width + tx];
    if (z === f.points[0]?.zone) return 0;
    if (z === f.points[1]?.zone) return 2;
    if (z === f.shortZone || z === f.longZone) return 1;
    return -1;
  }

  /** Индекс точки D (двора), где стоит персонаж, или -1 (шорт, лонг, вне КПП). */
  pointAt(f: Front, x: number, y: number): number {
    const s = this.sectionAt(f, x, y);
    return s === 0 ? 0 : s === 2 ? 1 : -1;
  }

  /** Часовые (по точкам тамбура) и медики КПП. */
  private guardsOf(f: Front): { guards: Character[]; medics: Character[] } {
    const guards: Character[] = [];
    const medics: Character[] = [];
    for (const c of this.ctx.entities.list) {
      if (!c.alive || !(c.brain instanceof CpBrain) || c.brain.front !== f.index) continue;
      if (c.brain.medicStation) medics.push(c);
      else if (c.brain.guardPost) guards.push(c);
    }
    return { guards, medics };
  }

  /** Сколько защитников (ВС на постах, OTA) живы у точки k фронта f. */
  defendersAt(f: Front, k: number): number {
    let n = 0;
    for (const c of this.ctx.entities.list) {
      if (!c.alive) continue;
      const b = c.brain;
      if (b instanceof CpBrain && b.front === f.index && b.guardPost && this.pointOfPost(f, b.guardPost) === k) n++;
      else if (b instanceof OtaBrain && b.front === f.index && b.post && this.pointOfPost(f, b.post) === k) n++;
    }
    return n;
  }

  /**
   * Контрудар: свободные OTA из резерва на ГЭС бегут на посты точки k (ВС туда же приходят сами —
   * часовые этой точки после гибели возрождаются на ГЭС и бегут на свои посты).
   */
  private counterattack(f: Front, k: number): number {
    // Штурм Управы (красный код) — резерв OTA держит ГЭС, контрударов нет; штурм отбит — КПП отбивают.
    if (!this.reinforcements || this.code === 'red') return 0;
    const pt = f.points[k];
    const posts = pt?.posts.length ? pt.posts : f.posts;
    let sent = 0;
    for (const o of this.ota) {
      if (sent >= WAR.capture.retakeOta || !o.alive) continue;
      const b = o.brain;
      if (!(b instanceof OtaBrain) || !b.available) continue;
      b.assignPost(f.index, posts[sent % posts.length], Math.atan2(f.exit.y - posts[sent % posts.length].y, f.exit.x - posts[sent % posts.length].x));
      sent++;
    }
    return sent;
  }

  /** Сколько с длится красный код (0 — не красный). */
  get redFor(): number {
    return this.code === 'red' ? this.time - this.redSince : 0;
  }

  /** В городе ли точка (не КПП, не пустошь, не канализация) — там нападение поднимает тревогу. */
  inCity(x: number, y: number): boolean {
    if (this.ctx.map.levelAt(x, y) !== 'city') return false;
    const kind = this.ctx.map.zoneAtWorld(x, y)?.kind;
    return kind !== 'checkpoint' && kind !== 'outlands' && kind !== 'wasteland' && kind !== 'rebel_camp';
  }

  /** Ранение сотрудника Протектората в городе — тревога; погибшие за тревогу — эскалация до красного. */
  /** Фронт, в зоне которого точка (КПП или пустошь у него), или null. */
  frontAt(x: number, y: number): Front | null {
    const kind = this.ctx.map.zoneAtWorld(x, y)?.kind;
    if (kind !== 'checkpoint' && kind !== 'outlands') return null;
    let best: Front | null = null;
    let bestD = Infinity;
    for (const f of this.fronts) {
      const d = Math.hypot(f.innerGate.x - x, f.innerGate.y - y);
      if (d < bestD) {
        bestD = d;
        best = f;
      }
    }
    return best;
  }

  /** Убийство в зоне КПП во время капта — в счёт. */
  private countCaptureKill(target: Character, attacker: Character): void {
    const f = this.frontAt(target.x, target.y) ?? this.frontAt(attacker.x, attacker.y);
    const c = f?.capture;
    if (!f || !c) return;
    const rebelKill = attacker.faction === 'rebel' && FACTIONS[target.faction].authority;
    const cpKill = FACTIONS[attacker.faction].authority && target.faction === 'rebel';
    if (!rebelKill && !cpKill) return;
    if (rebelKill) c.rebelKills++;
    else c.cpKills++;
  }

  /** Кто во дворе точки k фронта f (боеспособные): повстанцы и Протекторат. */
  private yardCount(f: Front, k: number): { rebels: number; alliance: number } {
    let rebels = 0;
    let alliance = 0;
    for (const o of this.ctx.entities.list) {
      if (!o.fit || this.sectionAt(f, o.x, o.y) !== k * 2 || this.ctx.combat.spared(o)) continue;
      if (o.faction === 'rebel') rebels++;
      else if (FACTIONS[o.faction].authority) alliance++;
    }
    return { rebels, alliance };
  }

  /** Начать капт очередной точки КПП (или принудительно — для тестов и отладки). */
  startCapture(f: Front): void {
    if (f.capture || f.held >= f.points.length) return;
    const point = f.held;
    const pt = f.points[point];
    const { guards, medics } = this.guardsOf(f);
    // Гарнизон точки: часовые её постов (внутренней — ещё и медики бункера).
    const defenders = guards.filter((g) => this.pointOfPost(f, (g.brain as CpBrain).guardPost!) === point);
    if (point === f.points.length - 1) defenders.push(...medics);
    // И OTA на постах этой точки.
    for (const o of this.ota) {
      const b = o.brain;
      if (o.alive && b instanceof OtaBrain && b.front === f.index && b.post && this.pointOfPost(f, b.post) === point) defenders.push(o);
    }
    f.capture = { since: this.time, rebelKills: 0, cpKills: 0, defenders, point, secured: 0, inside: 0, guards: 0, attackers: 0, press: true };
    f.reinforceAt = f.medicAt = 0;
    if (this.news(f, `fight${point}`)) {
      this.ctx.law.log(`${f.name}: бой за двор ${pt.name}! Повстанцы идут на приступ. Резерв выдвигается — держать двор!`, 'radio');
      this.ctx.radio?.front('capture', f, pt);
      this.ctx.bus.emit('announce', { text: `Бой за ${pt.name} · ${f.name}` });
    }
    // В дело — не толпой: ближние, не больше WAR.battle.front; остальные ждут на сборе и сменяют их. Взятый двор держат оставшиеся.
    let keep = point > 0 ? WAR.battle.hold : 0;
    const go: Character[] = [];
    for (const r of f.squad) {
      const b = rebelBrain(r);
      if (!b) continue;
      if (b.mode === 'hold' && keep > 0) {
        keep--;
        continue;
      }
      if (r.fit && (b.mode === 'raid' || b.mode === 'gather' || b.mode === 'assault' || b.mode === 'hold')) go.push(r);
    }
    go.sort((a, b) => Math.hypot(a.x - pt.center.x, a.y - pt.center.y) - Math.hypot(b.x - pt.center.x, b.y - pt.center.y));
    for (const r of go.slice(0, WAR.battle.front)) rebelBrain(r)!.orderCapture(point > 0);
    f.capture.attackers = Math.min(go.length, WAR.battle.front);
    // Не одной толпой: звенья со своими полосами двора и проходами, перекаты.
    this.command.formTeams(f, true);
  }

  /** Сообщать ли об этом снова (бой за двор вспыхивает и затихает — эфир не твердит одно и то же). */
  private readonly told = new Map<string, number>();
  private news(f: Front, what: string): boolean {
    const key = `${f.index}:${what}`;
    if (this.time - (this.told.get(key) ?? -Infinity) < WAR.battle.news) return false;
    this.told.set(key, this.time);
    return true;
  }

  /** Двор ослаблен огнём — пора на приступ (WAR.battle.weak); нет огневых позиций или армию ведут иначе (игрок, тесты) — сразу. */
  private yardWeak(f: Front, ready: number): boolean {
    if (!this.command.offensive || !this.command.lineWorks(f)) return true;
    const guards = this.yardCount(f, f.held).alliance;
    return guards <= WAR.battle.weak[Math.min(f.held, WAR.battle.weak.length - 1)] || (f.held > 0 && ready >= guards * WAR.battle.odds);
  }

  /** Место в штурме двора: в деле меньше WAR.battle.front бойцов — занять (подошедшие ждут на сборе). */
  takePlace(f: Front): boolean {
    if (!f.capture || f.capture.attackers >= WAR.battle.front) return false;
    f.capture.attackers++;
    return true;
  }

  /** Оба двора у повстанцев, но в город ещё не пробились: бой за проходную. */
  atGate(f: Front): boolean {
    return f.held >= f.points.length && f.owner !== 'rebels';
  }

  /** Штурм двора кончился: двор заняли повстанцы (won) или штурмующих у него не осталось. */
  private endCapture(f: Front, won: boolean): void {
    const c = f.capture;
    if (!c) return;
    f.capture = null;
    const pt = f.points[c.point];
    const attackers = f.squad.filter((r) => rebelBrain(r)?.mode === 'capture');
    this.command.onCaptureEnd(f.index, won);
    if (!won) {
      if (this.news(f, `kept${c.point}`)) {
        this.ctx.law.log(`${f.name}: приступ на ${pt.name} отбит, двор за нами.`, 'radio');
        this.ctx.bus.emit('announce', { text: `${pt.name} удержана` });
      }
      for (const r of attackers) rebelBrain(r)?.orderRegroup();
      return;
    }
    f.held = c.point + 1;
    f.heldSince = this.time;
    f.retakeAt = this.time + WAR.capture.counterDelay;
    f.rebelFree = 0;
    f.reinforceAt = 0;
    const last = f.held >= f.points.length;
    const posts = pt.posts.length ? pt.posts : f.posts;
    if (last) {
      // Двор у проходной наш — но это ещё не прорыв: часть держит двор и двери, остальные пробиваются в город.
      this.exitLoad.clear();
      this.holdGate(f, attackers, posts);
      attackers.filter((r) => rebelBrain(r)?.mode === 'hold' && !this.gateGuards.has(r)).slice(WAR.battle.hold).forEach((r) => rebelBrain(r)!.orderAssault());
    } else
      // Несколько — на посты взятого двора, остальные — дальше (следующий бой — со следующего тика).
      attackers.forEach((r, k) => {
        if (k < Math.min(posts.length, WAR.battle.hold)) rebelBrain(r)?.orderHold(posts[k]);
        else rebelBrain(r)?.orderRegroup();
      });
    this.ctx.radio?.front('lost', f, pt);
    const next = last ? 'Они у проходной — не выпускать в город!' : `Следующий — ${f.points[f.held].name}.`;
    this.ctx.law.log(`${f.name}: двор ${pt.name} у повстанцев. ${next}`, 'radio');
    this.ctx.bus.emit('announce', { text: last ? `${pt.name} пала · бой за проходную` : `${pt.name} у повстанцев` });
    // Двор потерян — патрули стягиваются к проходной (код не меняется: жёлтый — только убитый
    // патрульный в городе, красный — штурм Управы).
    this.raiseAlarm(f.apron.x, f.apron.y, `${f.name}: двор ${pt.name} у повстанцев`, false, { radio: false });
  }

  /** Сколько повстанцев пробилось в город через этот КПП и держится у выходов. */
  through(f: Front): number {
    let n = 0;
    for (const c of this.ctx.entities.list) {
      if (c.faction !== 'rebel' || !c.fit || c.law.phase !== 'none' || !this.inCity(c.x, c.y)) continue;
      if (!c.isPlayer && rebelBrain(c)?.mode !== 'assault' && !this.gateGuards.has(c)) continue;
      if (Math.min(...[f.apron, ...f.cityExits].map((e) => Math.hypot(e.x - c.x, e.y - c.y))) < WAR.battle.reach) n++;
    }
    return n;
  }

  /** Бой за проходную: оба двора у повстанцев — они пробиваются в город; пробились (WAR.battle.through) — КПП прорван. */
  private updateGate(f: Front): void {
    if (!this.atGate(f) || WAR.cityPushOn !== 'breach') return;
    let keep = WAR.battle.hold;
    for (const r of f.squad) {
      const b = rebelBrain(r);
      if (!b || !r.fit) continue;
      if (b.mode === 'hold') {
        if (!this.gateGuards.has(r) && keep-- <= 0) b.orderAssault();
      } else if ((b.mode === 'gather' || b.mode === 'raid') && r.moraleState === 0 && r.health >= r.maxHealth * COMBAT.woundedFraction && this.frontAt(r.x, r.y) === f) b.pushOut();
    }
    if (this.through(f) < WAR.battle.through) return;
    this.breach(f);
    // Пробились — это и есть волна: остальные идут следом, а не копятся во дворе.
    this.nexus.wave = true;
    this.nexus.waveSince = this.time;
    this.nexus.stagedSince = -1;
    this.ctx.radio?.front('breach', f, f.points[f.points.length - 1]);
    this.ctx.law.log(`${f.name}: КПП ПРОРВАН — повстанцы в городе! Граждане бегут к КПП примкнуть к ним.`, 'radio');
    this.ctx.bus.emit('announce', { text: `КПП прорван · ${f.name}` });
  }

  /** Во сколько раз слабее пуля NPC a по NPC t у КПП издали (WAR.battle.trade.hurt); игрок ранит и ранен как везде. */
  private tradeHurt(a: Character, t: Character): number {
    const T = WAR.battle.trade;
    if (a.isPlayer || t.isPlayer) return 1;
    const d = Math.hypot(t.x - a.x, t.y - a.y);
    if (d <= T.near) return 1;
    const kind = this.ctx.map.zoneAtWorld(t.x, t.y)?.kind;
    if (kind !== 'checkpoint' && kind !== 'outlands') return 1;
    return 1 + (T.hurt - 1) * Math.min(1, (d - T.near) / (T.far - T.near));
  }

  /** Во сколько раз шире разброс выстрела NPC у КПП в точку tx, ty (WAR.battle.trade). */
  private tradeSpread(c: Character, tx: number, ty: number): number {
    const T = WAR.battle.trade;
    const d = Math.hypot(tx - c.x, ty - c.y);
    if (d <= T.near) return 1;
    const kind = this.ctx.map.zoneAtWorld(c.x, c.y)?.kind;
    if (kind !== 'checkpoint' && kind !== 'outlands') return 1;
    const p = this.ctx.player;
    if (p && p.alive && Math.hypot(p.x - tx, p.y - ty) < T.player) return 1;
    return 1 + (T.spread - 1) * Math.min(1, (d - T.near) / (T.far - T.near));
  }

  /** Патрульные, снятые с улиц на КПП, где идёт наступление (WAR.battle.help): кто и на каком фронте. */
  private readonly helpers = new Map<Character, number>();

  private updateHelp(f: Front): void {
    const B = WAR.battle;
    const mine = [...this.helpers].filter(([, k]) => k === f.index).map(([c]) => c);
    const on = this.reinforcements && !this.cityPush && this.code !== 'red' && f.held < f.points.length && (this.command.offensive?.front === f.index || !!f.capture);
    // Место подмоги — вторая линия; первый двор отбивают — с гарнизоном туда.
    const line = this.lineOf(f, this.countering[f.index] ? 0 : 1);
    let n = 0;
    for (const c of mine) {
      const b = c.brain;
      const here = c.alive && b instanceof CpBrain && !!b.rally && this.yieldAt.has(b.rally);
      if (here && on) {
        n++;
        // Линия сменилась — на новое место.
        if (!line.includes((b as CpBrain).rally!)) {
          const s = line.find((q) => !this.ctx.entities.list.some((o) => o.alive && o.brain instanceof CpBrain && o.brain.rally === q));
          if (s) {
            (b as CpBrain).rally = s;
            if ((b as CpBrain).fsm.current !== 'retreat') (b as CpBrain).fsm.change('guard');
          }
        }
        continue;
      }
      this.helpers.delete(c);
      if (here) {
        (b as CpBrain).rally = null;
        if ((b as CpBrain).fsm.current === 'guard') (b as CpBrain).fsm.change((b as CpBrain).idleState);
      }
    }
    if (!on || n >= B.help) return;
    const spots = line;
    const taken = new Set<Vec2>();
    for (const c of this.ctx.entities.list) if (c.alive && c.brain instanceof CpBrain && c.brain.rally) taken.add(c.brain.rally);
    const pool = this.streetCps();
    pool.sort((a, b) => Math.hypot(a.x - f.apron.x, a.y - f.apron.y) - Math.hypot(b.x - f.apron.x, b.y - f.apron.y));
    for (const c of pool) {
      if (n >= B.help) break;
      const s = spots.find((q) => !taken.has(q));
      if (!s) break;
      taken.add(s);
      const b = c.brain as CpBrain;
      b.rally = s;
      b.rallyFacing = Math.atan2(f.midGate.y - s.y, f.midGate.x - s.x);
      this.helpers.set(c, f.index);
      n++;
      if (b.fsm.current !== 'fight' && b.fsm.current !== 'retreat') b.fsm.change('guard');
    }
    if (n > mine.length && this.news(f, 'help')) this.ctx.law.log(`Надзор: ${f.name}: повстанцы наступают! Ближним нарядам — на помощь гарнизону.`, 'radio');
  }

  /** Патрульные ВС, которых можно снять с улиц: не посты, не медики, не на деле штаба. */
  private streetCps(): Character[] {
    return this.ctx.entities.list.filter((c) => {
      const b = c.brain;
      if (!c.alive || c.isPlayer || this.blockaders.has(c) || this.helpers.has(c) || c.law.phase !== 'none' || !(b instanceof CpBrain)) return false;
      if (b.guardPost || b.medicStation || (b.rally && !this.ctx.hq?.spare(c)) || (b.duty !== null && b.duty !== 'squad')) return false;
      return this.ctx.map.levelAt(c.x, c.y) === 'city';
    });
  }

  /** Отошедшие на вторую линию часовые (WAR.battle.yield): кто и какой двор оставил. */
  private readonly yielded = new Map<Character, number>();
  /** ВС идёт отбивать потерянный двор вместе (по фронтам). */
  private readonly countering: boolean[] = [];

  /**
   * Вторая линия ВС: у кого пост в потерянном дворе или в дворе, где повстанцев больше в yield раз, — не лежат там до последнего
   * и не бегут туда по одному, а держат следующий двор. Собралось counter на каждого повстанца — идут отбивать вместе.
   */
  private updateYield(f: Front): void {
    const B = WAR.battle;
    const k = f.capture ? f.capture.point : f.held - 1;
    const back = (c: Character) => {
      this.yielded.delete(c);
      const b = c.brain;
      if (b instanceof CpBrain && b.rally && this.yieldAt.has(b.rally)) b.rally = null;
    };
    for (const [c] of this.yielded) if (!c.alive || !(c.brain instanceof CpBrain) || (c.brain.front === f.index && (!c.brain.rally || !this.yieldAt.has(c.brain.rally)))) this.yielded.delete(c);
    const mine = [...this.yielded].filter(([c]) => (c.brain as CpBrain).front === f.index);
    // Внутренний двор потерян — сбор уже в городе (breachWait).
    if (f.held >= f.points.length || k < 0) {
      for (const [c] of mine) back(c);
      this.countering[f.index] = false;
      return;
    }
    const lost = f.held > 0 ? 0 : -1;
    const first = this.yardCount(f, 0);
    const second = this.yardCount(f, 1);
    if (this.countering[f.index]) {
      if (lost < 0 || second.alliance + first.alliance < first.rebels) this.countering[f.index] = false;
    } else if (lost === 0 && !f.capture && first.rebels > 0 && second.alliance >= Math.max(3, first.rebels * B.counter)) {
      this.countering[f.index] = true;
      for (const [c] of mine) back(c);
      if (this.news(f, 'counter')) this.ctx.law.log(`${f.name}: гарнизон собрался на второй линии — отбивает ${f.points[0].name}.`, 'radio');
      return;
    }
    const crushed = lost < 0 && first.rebels >= Math.max(3, first.alliance * B.yield);
    if (lost < 0 && !crushed) {
      if (!f.capture || first.rebels === 0) for (const [c] of mine) back(c);
      return;
    }
    if (this.countering[f.index]) return;
    const spots = this.lineOf(f, 1);
    if (!spots.length) return;
    const taken = new Set<Vec2>();
    for (const c of this.ctx.entities.list) if (c.alive && c.brain instanceof CpBrain && c.brain.rally) taken.add(c.brain.rally);
    for (const g of this.guardsOf(f).guards) {
      const b = g.brain as CpBrain;
      if (b.rally || b.raidPost || !g.fit || this.pointOfPost(f, b.guardPost!) !== 0) continue;
      const s = spots.find((q) => !taken.has(q));
      if (!s) break;
      taken.add(s);
      b.rally = s;
      b.rallyFacing = Math.atan2(f.midGate.y - s.y, f.midGate.x - s.x);
      this.yielded.set(g, 0);
      if (b.fsm.current === 'fight' && crushed) g.say('Отходим на вторую линию!', this.ctx.law.now, 1.6);
      if (b.fsm.current !== 'retreat') b.fsm.change('guard');
      this.stats.yields++;
    }
  }

  private readonly yieldAt = new Set<Vec2>();
  private readonly lineSpots = new Map<number, Vec2[]>();
  private readonly garrison = new Map<number, Vec2[]>();
  /** Места часовых гарнизона сверх постов — в обоих дворах (Population). */
  garrisonSpots(f: Front): Vec2[] {
    return f.points.flatMap((_, k) => {
      this.lineOf(f, k);
      return this.garrison.get(f.index * 2 + k) ?? [];
    });
  }

  /** Места обороны двора k: у блоков и стен, ближе к его городской стороне, не на постах. */
  private lineOf(f: Front, k: number): Vec2[] {
    const key = f.index * 2 + k;
    const have = this.lineSpots.get(key);
    if (have) return have;
    const { map, nav } = this.ctx;
    const pt = f.points[k];
    const back = k === 0 ? f.midGate : f.innerGate;
    const out: Vec2[] = [];
    const cand: { p: Vec2; s: number }[] = [];
    for (const a of pt?.floor ?? []) {
      const ax = nav.ax(a);
      const ay = nav.ay(a);
      let solid = 0;
      for (let dy = -1; dy <= 2; dy++) for (let dx = -1; dx <= 2; dx++) if (map.isSolid(ax + dx, ay + dy)) solid++;
      const p = { x: nav.worldX(a), y: nav.worldY(a) };
      cand.push({ p, s: Math.hypot(p.x - back.x, p.y - back.y) - Math.min(solid, 4) * 40 });
    }
    cand.sort((a, b) => a.s - b.s);
    for (const { p } of cand) {
      if ([...pt.posts, ...out].every((q) => Math.hypot(q.x - p.x, q.y - p.y) >= 36)) out.push(p);
      if (out.length >= 14) break;
    }
    // Первые места — гарнизону двора (WAR.battle.garrison), остальные — отошедшим и подмоге.
    this.garrison.set(key, out.splice(0, WAR.battle.garrison[k]));
    for (const p of out) this.yieldAt.add(p);
    this.lineSpots.set(key, out);
    return out;
  }

  /**
   * Внутренний двор взят: самые сильные (по HP) из штурмовавших и державших точки становятся у
   * выхода в город — за углами проходной и перед ней (WAR.capture.gateHold), лицом к проспекту;
   * остальные держат посты двора.
   */
  private holdGate(f: Front, attackers: Character[], posts: Vec2[]): void {
    const G = WAR.capture.gateHold;
    const pool = [...new Set([...attackers, ...f.squad])].filter((r) => {
      const m = rebelBrain(r)?.mode;
      return r.fit && r.maxHealth >= G.minHp && (m === 'capture' || m === 'hold' || m === 'gather') && this.frontAt(r.x, r.y) === f;
    });
    pool.sort((a, b) => b.maxHealth - a.maxHealth);
    const spots = this.gateSpots(f);
    // Смотрят в город: от внутренних ворот через дверь проходной и дальше.
    const face = { x: f.apron.x + (f.apron.x - f.innerGate.x), y: f.apron.y + (f.apron.y - f.innerGate.y) };
    let k = 0;
    for (const r of pool) {
      const b = rebelBrain(r)!;
      if (k < Math.min(G.count, spots.length)) {
        b.orderHold(spots[k++], face);
        this.gateGuards.add(r);
        this.stats.gateHolders++;
      }
    }
    // Остальные штурмовавшие держат посты двора.
    attackers.forEach((r, i) => {
      if (!spots.some((s) => rebelBrain(r)?.post === s)) rebelBrain(r)?.orderHold(posts[i % posts.length]);
    });
    if (k > 0) this.ctx.law.log(`${f.name}: повстанцы заняли выход в город — стрелки у углов проходной!`, 'radio');
  }

  /** Места у выхода в город: анкеры у стен и углов проходной и перед её дверью, ближе к двери — раньше. */
  gateSpots(f: Front): Vec2[] {
    const G = WAR.capture.gateHold;
    const { map, nav } = this.ctx;
    const cand: { p: Vec2; d: number }[] = [];
    for (const a of nav.walkable) {
      const x = nav.worldX(a);
      const y = nav.worldY(a);
      const d = Math.hypot(x - f.apron.x, y - f.apron.y);
      if (d > G.radius) continue;
      const zid = nav.zone[a];
      const kind = map.zones[zid]?.kind;
      // Проходная этого КПП или город перед ней (не дворы КПП и не пустошь).
      if (zid !== f.gatehouse && (kind === 'checkpoint' || kind === 'outlands' || kind === 'wasteland' || !this.inCity(x, y))) continue;
      const ax = nav.ax(a);
      const ay = nav.ay(a);
      let walls = 0;
      for (let ty = ay - 1; ty <= ay + 2; ty++) {
        for (let tx = ax - 1; tx <= ax + 2; tx++) {
          if (tx >= ax && tx <= ax + 1 && ty >= ay && ty <= ay + 1) continue;
          if (map.isSolid(tx, ty)) walls++;
        }
      }
      if (walls >= G.minWalls) cand.push({ p: { x, y }, d });
    }
    cand.sort((u, v) => u.d - v.d);
    const out: Vec2[] = [];
    for (const c of cand) {
      if (out.every((o) => Math.hypot(o.x - c.p.x, o.y - c.p.y) >= G.spacing)) out.push(c.p);
      if (out.length >= G.count) break;
    }
    return out;
  }

  /** Сколько повстанцев у каждого КПП (во дворах и на пустоши перед ним). */
  rebelsAtFronts(): number[] {
    const n = this.fronts.map(() => 0);
    for (const c of this.ctx.entities.list) {
      if (!c.alive || c.faction !== 'rebel' || rebelBrain(c)?.onService) continue;
      const f = this.frontAt(c.x, c.y);
      if (f) n[f.index]++;
    }
    return n;
  }

  /**
   * OTA — туда, где сопротивление (WAR.ota): резерв и OTA с тихих КПП уходят на КПП, где повстанцев
   * больше всего, — на посты ближайшей к пустоши точки Протектората (КПП прорван — отбиваемой).
   */
  private deployOta(counts: number[]): void {
    const O = WAR.ota;
    if (!this.reinforcements || this.cityPush || this.code === 'red' || !this.fronts.length) return;
    let best = 0;
    for (let i = 1; i < counts.length; i++) if (counts[i] > counts[best]) best = i;
    const f = this.fronts[best];
    if (counts[best] < O.minRebels || (f.capture && !WAR.capture.reinforce)) return;
    // Легион — на вторую линию: она держит КПП, если первый двор потерян, и отбивает его.
    const k = Math.min(f.held + (this.command.offensive ? 1 : 0), f.points.length - 1);
    const posts = f.points[k]?.posts.length ? f.points[k].posts : f.posts;
    if (!posts.length) return;
    const here = this.ota.filter((o) => o.alive && o.brain instanceof OtaBrain && o.brain.mode === 'post' && o.brain.front === best).length;
    let need = O.perFront - here;
    if (need <= 0) return;
    // Сперва резерв, потом OTA с КПП, где тихо.
    const pool = this.ota
      .filter((o) => {
        const b = o.brain;
        if (!o.alive || !(b instanceof OtaBrain)) return false;
        if (b.available) return true;
        return b.mode === 'post' && b.front !== best && b.front >= 0 && counts[b.front] < O.minRebels && !this.fronts[b.front]?.capture && !this.blockaders.has(o);
      })
      .sort((a, b) => Number((b.brain as OtaBrain).available) - Number((a.brain as OtaBrain).available));
    let sent = 0;
    for (const o of pool) {
      if (need <= 0) break;
      const p = posts[(here + sent) % posts.length];
      (o.brain as OtaBrain).assignPost(f.index, p, Math.atan2(f.exit.y - p.y, f.exit.x - p.x));
      sent++;
      need--;
    }
    if (sent > 0) {
      this.stats.otaDeployed += sent;
      this.ctx.law.log(`Надзор: у ${f.name} скопление повстанцев (${counts[best]}) — легионеры (${sent}) выдвигаются на ${f.points[k].name}.`, 'radio');
      this.ctx.radio?.front('ota', f, f.points[k]);
    }
  }

  /** Тело в городе, о котором может знать Протекторат: убитый ВС или гражданский, не сожжённый. */
  private bodyCounts(b: Corpse): boolean {
    return (b.faction === 'cp' || CIVIL.has(b.faction)) && !b.burning && this.inCity(b.x, b.y);
  }

  /**
   * Тело заметили (сотрудник Протектората или ВС, которому рассказали): участок улицы теплеет (Sectors); убитый
   * патрульный — точка тревоги и прочёсывание рядом (без секторов — код жёлтый на весь город);
   * убитый гражданский — точка тревоги рядом. Проходы перекрывают, на осмотр идут следователь и медик —
   * когда рядом стихнет стрельба (при штурме Управы — не до того). Гражданского — только убитого (не от голода).
   */
  private noteBody(b: Corpse, seer: Character): void {
    const cp = b.faction === 'cp';
    const sectors = this.ctx.sectors;
    sectors?.body(b);
    this.ctx.hq?.body(b);
    if (cp) this.raiseAlarm(b.x, b.y, `найден убитый патрульный ${b.name}`, !sectors?.enabled, { kind: 'officerDown', reporter: seer, victim: b, suspect: b.killer });
    // Убитого самим Протекторатом (законное применение силы) не ищут — только осмотр.
    else if (b.killer && !FACTIONS[b.killer.faction].authority) this.raiseAlarm(b.x, b.y, `найдено тело гражданина ${b.name}`, false, { kind: 'body', reporter: seer, victim: b, suspect: b.killer });
    if (cp || b.killer) this.sceneQueue.add(b);
  }

  /**
   * Гражданин рассказал ВС о теле (Senses: житель нашёл и кричит). Тело уже найдено — ничего.
   * Убитый ВС — как при виде; тело гражданского — точка тревоги с докладом, убитого — на осмотр.
   */
  bodyReported(k: Corpse, cp: Character): void {
    if (k.found || !this.bodyCounts(k)) return;
    k.found = true;
    k.foundBy = cp.pid;
    this.seenCorpses.add(k);
    if (k.faction === 'cp') {
      this.noteBody(k, cp);
      return;
    }
    this.ctx.sectors?.body(k);
    this.ctx.hq?.body(k);
    // Умер сам (голод, кровотечение без виновника) или убит самим Протекторатом — без прочёсывания, только осмотр.
    if (k.killer && !FACTIONS[k.killer.faction].authority) this.raiseAlarm(k.x, k.y, 'найдено тело', false, { kind: 'body', reporter: cp, victim: k, suspect: k.killer });
    if (k.killer) this.sceneQueue.add(k);
  }

  /** Тела в городе, которые увидел кто-то из Протектората (noteBody). */
  private scanCorpses(): void {
    const { combat, entities, map } = this.ctx;
    for (const b of combat.corpses) {
      if (!this.bodyCounts(b) || this.seenCorpses.has(b)) continue;
      for (const o of entities.list) {
        if (!o.alive || !FACTIONS[o.faction].authority) continue;
        if (Math.hypot(o.x - b.x, o.y - b.y) > VISION.npcRange || !lineOfSight(map, o.x, o.y, b.x, b.y)) continue;
        this.seenCorpses.add(b);
        b.found = true;
        b.foundBy ??= o.pid;
        this.noteBody(b, o);
        break;
      }
    }
    for (const b of this.seenCorpses) if (!combat.corpses.includes(b)) this.seenCorpses.delete(b);
    for (const b of this.sceneQueue) {
      if (this.code === 'red' || !combat.corpses.includes(b) || b.burning) {
        this.sceneQueue.delete(b);
        continue;
      }
      if (!this.scenes.quiet(b.x, b.y)) continue;
      this.sceneQueue.delete(b);
      this.scenes.open(b, b.faction === 'cp' ? 'cp' : 'civil');
    }
  }

  /** Жив ли Комендант. */
  adminAlive(): boolean {
    return this.ctx.entities.list.some((c) => c.alive && c.faction === 'admin');
  }

  /**
   * КПП прорван: все точки у повстанцев — к нему потянутся граждане (WAR.defect). Повстанцы рвутся
   * через него в город (WAR.cityPushOn 'breach'); по прежнему правилу ('all') армия идёт на следующий КПП.
   */
  breach(f: Front): void {
    f.held = f.points.length;
    f.owner = 'rebels';
    this.defectIn = 0;
    this.defectLeft += WAR.defect.perBreach;
    if (WAR.cityPushOn === 'breach') this.command.target = f.index;
    else if (this.fronts.some((o) => o.owner !== 'rebels')) this.command.pickTarget(`${f.name} прорван`);
  }

  /**
   * Заслон (WAR.blockade): КПП прорван — патрули ВС (не с постов, ближайшие) и свободный резерв Легиона
   * перекрывают выход из проходной в город. КПП отбит — заслон снимается.
   */
  private updateBlockade(): void {
    const B = WAR.blockade;
    const f = this.reinforcements ? (this.fronts.find((o) => o.owner === 'rebels') ?? this.fronts.find((o) => this.atGate(o)) ?? null) : null;
    if (!f) {
      this.releaseBlockade();
      return;
    }
    if (this.blockadeFront !== f.index) {
      this.releaseBlockade();
      this.blockadeFront = f.index;
      this.blockSpots = this.blockadeSpots(f);
      this.ctx.law.log(`Надзор: ${f.name} — заслон у проходной! Патрули и Легион — перекрыть выход в город.`, 'radio');
    }
    for (const c of [...this.blockaders]) if (!c.alive) this.blockaders.delete(c);
    const spots = this.blockSpots;
    if (!spots.length) return;
    const taken = new Set<Vec2>();
    let cps = 0;
    for (const c of this.blockaders) {
      const b = c.brain;
      if (b instanceof CpBrain && b.rally) {
        taken.add(b.rally);
        cps++;
      } else if (b instanceof OtaBrain && b.post) taken.add(b.post);
    }
    const free = (): Vec2 | null => spots.find((s) => !taken.has(s)) ?? null;
    const face = (s: Vec2) => {
      const at = this.blockAt.get(s) ?? f.innerGate;
      return Math.atan2(at.y - s.y, at.x - s.x);
    };
    // Часть резерва Легиона (B.ota): остальные отбивают КПП контрударами.
    let otas = [...this.blockaders].filter((c) => c.brain instanceof OtaBrain).length;
    for (const o of this.ota) {
      if (otas >= B.ota) break;
      const b = o.brain;
      if (!o.alive || this.blockaders.has(o) || !(b instanceof OtaBrain) || (!b.available && b.mode !== 'home')) continue;
      const s = free();
      if (!s) break;
      taken.add(s);
      b.assignPost(-1, s, face(s));
      this.blockaders.add(o);
      otas++;
    }
    // Ближайшие патрули ВС (с постов не снимают: посты держат свои места, при красном коде — Управу); посты района, который закрыл штаб,
    // подождут — этих берут (systems/Headquarters.spare).
    if (cps >= B.cp) return;
    const pool = this.streetCps();
    pool.sort((a, b) => Math.hypot(a.x - f.apron.x, a.y - f.apron.y) - Math.hypot(b.x - f.apron.x, b.y - f.apron.y));
    for (const c of pool) {
      if (cps >= B.cp) break;
      const s = free();
      if (!s) break;
      taken.add(s);
      const b = c.brain as CpBrain;
      b.rally = s;
      b.rallyFacing = face(s);
      this.blockaders.add(c);
      cps++;
      if (b.fsm.current !== 'fight' && b.fsm.current !== 'retreat') b.fsm.change('guard');
    }
  }

  /** Снять заслон: ВС — к своей службе, Легион — на ГЭС. */
  private releaseBlockade(): void {
    if (this.blockadeFront < 0 && !this.blockaders.size) return;
    for (const c of this.blockaders) {
      const b = c.brain;
      if (b instanceof CpBrain && b.rally && !this.mobilized.has(c)) {
        b.rally = null;
        if (c.alive && b.fsm.current === 'guard') b.fsm.change(b.idleState);
      } else if (b instanceof OtaBrain && b.mode === 'post' && b.front < 0) b.goHome();
    }
    this.blockaders.clear();
    this.blockadeFront = -1;
    this.blockSpots = [];
    this.blockAt.clear();
  }

  /**
   * Выход в город для бойца волны (WAR.exits): звеньями по team через все выходы проходной по очереди — не колонной в одну
   * дверь, под весь заслон сразу. null — выходов нет (карта без проходной).
   */
  pickCityExit(f: Front): Vec2 | null {
    if (f.cityExits.length < 2) return null;
    let best = f.cityExits[0];
    let least = Infinity;
    for (const e of f.cityExits) {
      // Начатое звено — дополнить, потом следующий выход; в боковые звеньев больше (flank) — проспект простреливается.
      const flank = !lineOfSight(this.ctx.map, e.x, e.y, f.apron.x, f.apron.y);
      const n = Math.floor((this.exitLoad.get(e) ?? 0) / WAR.exits.team) / (flank ? WAR.exits.flank : 1);
      const open = (this.exitLoad.get(e) ?? 0) % WAR.exits.team > 0 ? -0.5 : 0;
      if (n + open < least) {
        least = n + open;
        best = e;
      }
    }
    this.exitLoad.set(best, (this.exitLoad.get(best) ?? 0) + 1);
    return best;
  }

  /**
   * Места заслона: якоря города в radius[0]…radius[1] px от выхода из проходной, откуда виден выход,
   * за углом (не меньше minWalls сплошных тайлов вокруг), не ближе spacing px друг к другу — ближние раньше. Боковые
   * выходы, которых от дверей не видно, держат отдельно: по flank мест у каждого, через одно с местами на проспекте.
   */
  private blockadeSpots(f: Front): Vec2[] {
    const B = WAR.blockade;
    const { map } = this.ctx;
    this.blockAt.clear();
    const main = this.spotsAt(f, f.apron, []);
    const sides: Vec2[] = [];
    const flanks = f.cityExits.filter((e) => !lineOfSight(map, e.x, e.y, f.apron.x, f.apron.y));
    const lists = flanks.map((e) => {
      const list = this.spotsAt(f, e, [...main, ...sides]).slice(0, B.flank);
      for (const s of list) this.blockAt.set(s, e);
      sides.push(...list);
      return list;
    });
    const turns: Vec2[] = [];
    for (let k = 0; k < B.flank; k++) for (const l of lists) if (l[k]) turns.push(l[k]);
    const out: Vec2[] = [];
    let m = 0;
    for (const s of turns) {
      if (m < main.length) out.push(main[m++]);
      out.push(s);
    }
    return [...out, ...main.slice(m)];
  }

  /** Места, откуда видно точку at, за углами: см. blockadeSpots; taken — уже занятые. */
  private spotsAt(f: Front, at: Vec2, taken: readonly Vec2[]): Vec2[] {
    const B = WAR.blockade;
    const { map, nav } = this.ctx;
    const ts = map.tileSize;
    const cand: { p: Vec2; d: number }[] = [];
    for (const a of nav.walkable) {
      const x = nav.worldX(a);
      const y = nav.worldY(a);
      const d = Math.hypot(x - at.x, y - at.y);
      if (d < B.radius[0] || d > B.radius[1] || !this.inCity(x, y)) continue;
      if (!lineOfSight(map, x, y, at.x, at.y)) continue;
      // Не под самыми дверями: ни у одного выхода ближе radius[0].
      if (f.cityExits.some((e) => Math.hypot(e.x - x, e.y - y) < B.radius[0])) continue;
      const tx = Math.floor(x / ts);
      const ty = Math.floor(y / ts);
      let walls = 0;
      for (let dy = -2; dy <= 1; dy++) for (let dx = -2; dx <= 1; dx++) if (map.isSolid(tx + dx, ty + dy)) walls++;
      if (walls < B.minWalls) continue;
      cand.push({ p: { x, y }, d });
    }
    cand.sort((u, v) => u.d - v.d);
    const out: Vec2[] = [];
    for (const c of cand) {
      const apart = (o: Vec2) => Math.hypot(o.x - c.p.x, o.y - c.p.y) >= B.spacing;
      if (out.every(apart) && taken.every(apart)) out.push(c.p);
      if (out.length >= B.cp + 8) break;
    }
    return out;
  }

  /**
   * Бой за дворы КПП (WAR.battle): двор держит тот, кто в нём стоит. Штурм идёт, пока у КПП есть кому штурмовать;
   * потерянный двор ВС возвращают, войдя в него и выбив повстанцев, — ни счёта убийств, ни отсчёта времени.
   */
  private updateCapture(f: Front, dt: number): void {
    const W = WAR.capture;
    const B = WAR.battle;
    // На штурм — здоровые и пришедшие в себя бойцы отряда у этого КПП; разведка между наступлениями боя за двор не начинает.
    let ready = 0;
    for (const c of f.squad) {
      const b = rebelBrain(c);
      if (c.fit && b && b.mode !== 'retreat' && c.moraleState !== 2 && !this.command.scouting(c) && this.frontAt(c.x, c.y) === f) ready++;
    }
    // Наступление поднимается на приступ каждого двора собранной сменой, а не с разбега.
    const need = this.command.offensive?.front === f.index ? B.shift : W.minAttackers;
    if (f.held < f.points.length && !f.capture && this.command.mayAssault && ready >= need && this.yardWeak(f, ready) && (this.time >= f.nextCaptureAt || this.command.rally?.front === f.index)) this.startCapture(f);
    const c = f.capture;
    if (c) {
      const { rebels: inside, alliance } = this.yardCount(f, c.point);
      c.attackers = f.squad.filter((r) => r.fit && rebelBrain(r)?.mode === 'capture').length;
      c.inside = inside;
      c.guards = alliance;
      c.press = c.attackers >= alliance * B.press;
      c.secured = inside > 0 && alliance === 0 ? c.secured + dt : 0;
      if (c.secured >= B.settle) this.endCapture(f, true);
      else if (c.attackers === 0 && this.time - c.since > 2) this.endCapture(f, false);
    }
    if (f.held === 0) return;
    const k = f.held - 1;
    const pt = f.points[k];
    if (this.time >= f.retakeAt) {
      f.retakeAt = this.time + W.retakeEvery;
      const sent = this.counterattack(f, k);
      if (sent > 0) {
        this.stats.counterattacks++;
        this.ctx.law.log(`${f.name}: контрудар — из Управы на ${pt.name} бегут легионеры (${sent}).`, 'radio');
      }
    }
    let rebelsIn = 0;
    let cpIn = 0;
    for (const o of this.ctx.entities.list) {
      if (!o.fit || this.ctx.combat.spared(o)) continue;
      // Отбиваемый двор и всё, что ближе к городу (для внешнего — ещё шорт и лонг, проходная).
      const at = this.sectionAt(f, o.x, o.y);
      if (o.faction === 'rebel') {
        if (at >= k * 2 || (at < 0 && this.ctx.map.zoneAtWorld(o.x, o.y)?.id === f.gatehouse)) rebelsIn++;
      } else if (at === k * 2 && FACTIONS[o.faction].authority) cpIn++;
    }
    // retakeAt = Infinity — КПП не отбивают (отладка, тесты).
    f.rebelFree = rebelsIn === 0 && cpIn > 0 && f.retakeAt < Infinity ? f.rebelFree + dt : 0;
    if (f.rebelFree >= B.settle) {
      f.held = k;
      f.owner = 'combine';
      f.heldSince = this.time;
      f.rebelFree = 0;
      f.retakeAt = this.time + W.counterDelay;
      if (f.capture) this.endCapture(f, false);
      // Кто держал посты отбитого двора — назад на сбор.
      for (const r of f.squad) {
        const b = rebelBrain(r);
        if (b?.mode === 'hold' && b.post && this.pointOfPost(f, b.post) >= k) b.orderRegroup();
      }
      const all = f.held === 0;
      this.ctx.law.log(`${f.name}: двор ${pt.name} отбит.${all ? ' КПП снова под контролем Протектората.' : ''}`, 'radio');
      this.ctx.radio?.front('retake', f, pt);
      this.ctx.bus.emit('announce', { text: all ? `КПП отбит · ${f.name}` : `${pt.name} отбита` });
    }
  }

  private onDamage(target: Character, attacker: Character | null, killed: boolean): void {
    if (attacker && killed) this.countCaptureKill(target, attacker);
    if (!attacker || !FACTIONS[target.faction].authority || FACTIONS[attacker.faction].authority) return;
    // Нападение в городе — и цель, и стрелок в городе (огонь с постов КПП по проспекту — это фронт).
    if (!this.inCity(target.x, target.y) || !this.inCity(attacker.x, attacker.y)) return;
    this.operatives.add(attacker);
    this.lastKnown.set(attacker, { x: attacker.x, y: attacker.y });
    if (this.time - this.lastAlarmRaise > 10) this.raiseAlarm(target.x, target.y, `нападение на сотрудника ${FACTIONS[target.faction].role}`, false, { kind: 'attack', reporter: target, suspect: attacker });
    else {
      if (this.alarm) this.alarm.until = this.time + ALARM.pointTime;
      this.ctx.radio?.report('attack', target.x, target.y, { reporter: target, suspect: attacker });
    }
  }

  /** Действует ли точка тревоги (патрули рядом прочёсывают и при зелёном коде). */
  get alarmActive(): boolean {
    return !!this.alarm && this.time < this.alarm.until;
  }

  /**
   * Тревога: патрули рядом стягиваются к точке и прочёсывают её (нападение, саботаж, побег…). Код
   * жёлтый (yellow = true) — только за серию убийств в городе (Escalation): проверки документов чаще.
   */
  raiseAlarm(x: number, y: number, what: string, yellow = false, info: AlarmInfo = {}): void {
    this.lastAlarmRaise = this.time;
    const sweep = info.sweep ?? { x, y };
    this.alarm = { x: sweep.x, y: sweep.y, until: this.time + ALARM.pointTime };
    const zone = this.ctx.map.zoneAtWorld(x, y)?.name ?? 'город';
    // В эфир — рацией (доклад, вызов Надзора, кто едет); без рации — строкой журнала, как раньше.
    const radio = info.radio !== false ? this.ctx.radio : null;
    const aired = radio?.report(info.kind ?? 'generic', x, y, {
      what,
      reporter: info.reporter ?? null,
      suspect: info.suspect ?? null,
      victim: info.victim ?? null,
      desc: info.desc,
      dirText: info.dirText,
    });
    if (this.code !== 'green' || !yellow) {
      if (!aired && info.radio !== false) this.ctx.law.log(`Надзор: ${what} — ${zone}. Всем патрулям в квартале — усилить поиск.`, 'radio');
      return;
    }
    this.code = 'yellow';
    this.yellowSince = this.time;
    this.calm = 0;
    this.ctx.law.log(`Администрация: Код ЖЁЛТЫЙ! ${what[0].toUpperCase()}${what.slice(1)} — ${zone}. Граждане, сохраняйте спокойствие и предъявляйте паспорт по первому требованию.`, 'world');
    this.ctx.bus.emit('alert', { code: 'yellow' });
    this.ctx.bus.emit('announce', { text: `Код жёлтый · ${what}` });
    this.ctx.radio?.code('yellow');
    for (const c of this.ctx.entities.list) if (c.faction === 'admin') c.say('Внимание! Код жёлтый!', this.ctx.law.now, 4);
  }

  /** Может ли персонаж пользоваться терминалом кодов тревоги. */
  canSetCode(c: Character): boolean {
    return c.alive && (c.faction === 'admin' || (c.faction === 'cp' && cpUnit(c.rank).command >= WAR.terminal.minCommand));
  }

  /**
   * Терминал Коменданта: включить код жёлтый / красный или отбой (зелёный). null — сделано, иначе
   * причина отказа. Включённый так код держится, пока его не снимут с терминала.
   */
  setCode(code: AlertCode, by: Character): string | null {
    if (!this.canSetCode(by)) return 'Доступ запрещён: только Комендант и старшие офицеры ВС.';
    if (code === this.code) {
      if (code === 'green') return 'Тревоги нет — код уже зелёный.';
      this.manualCode = code;
      this.manualBy = by;
      return null;
    }
    const who = by.name;
    if (code === 'green') {
      this.declareGreen(`по приказу ${who}`);
      return null;
    }
    if (code === 'red') {
      this.declareRed('весь город', `По приказу ${who}`);
    } else {
      this.declareYellow(`по приказу ${who}`, 'Код жёлтый · приказ Администрации');
    }
    this.manualCode = code;
    this.manualBy = by;
    return null;
  }

  /** Жёлтый: с зелёного — усиленные проверки; с красного — комендантский час снимается. */
  private declareYellow(why: string, banner: string): void {
    const wasCurfew = this.curfew;
    this.code = 'yellow';
    this.curfew = false;
    this.shelterClaims.clear();
    this.yellowSince = this.time;
    this.calm = 0;
    for (const o of this.ota) (o.brain as OtaBrain | null)?.goHome();
    this.ctx.law.log(
      `Администрация: Код ЖЁЛТЫЙ ${why}.${wasCurfew ? ' Комендантский час отменён.' : ''} Граждане, предъявляйте паспорт по первому требованию.`,
      'world',
    );
    this.ctx.bus.emit('alert', { code: 'yellow' });
    this.ctx.bus.emit('announce', { text: banner });
    this.ctx.radio?.code('yellow');
  }

  private declareRed(where: string, why = 'Прорыв периметра'): void {
    this.manualCode = null;
    this.code = 'red';
    this.curfew = true;
    this.redSince = this.time;
    this.curfewSince = this.time;
    this.calm = 0;
    // Вакханалия: пока ВС заняты штурмом, решившиеся бегут к повстанцам (WAR.defect.red).
    if (this.chaos) {
      this.defectLeft += WAR.defect.red.perRed;
      this.defectIn = 0;
    }
    this.ctx.law.log(`Администрация: Код КРАСНЫЙ! ${why} — ${where}. Объявлен комендантский час. Граждане, немедленно пройдите в жилые блоки.`, 'world');
    this.ctx.bus.emit('alert', { code: 'red' });
    this.ctx.radio?.code('red');
    this.ctx.economy.forceClose();
    this.scenes.closeAll();
    this.ctx.bus.emit('announce', { text: 'Код красный · комендантский час' });
    for (const c of this.ctx.entities.list) if (c.faction === 'admin') c.say('Внимание! Код красный. Комендантский час!', this.ctx.law.now, 5);
    // OTA по городу не ходит — держит ГЭС и КПП; прочёсывают город PCU и SU.
    if (this.ota.some((o) => o.alive)) this.ctx.law.log('Надзор: Легион держит Управу. Патрули и спецотряд — прочёсывание кварталов.', 'radio');
  }

  /**
   * Штурм Управы: повстанцев в зоне Управы ≥ WAR.nexus.minAttackers и больше, чем защитников, —
   * захват копится; захвачен и удержан holdToWin с — победа восстания (раунд заново).
   */
  private updateNexus(dt: number): void {
    const N = WAR.nexus;
    const n = this.nexus;
    const { map, entities } = this.ctx;
    let rebels = 0;
    let defenders = 0;
    let stormers = 0;
    let staged = 0;
    for (const c of entities.list) {
      // Медик точек не держит и не берёт (config/mercy.ts).
      if (!c.fit || this.ctx.combat.spared(c)) continue;
      const b = rebelBrain(c);
      if (b?.mode === 'storm' || (b?.mode === 'assault' && this.cityPush)) {
        stormers++;
        if (b.staged) staged++;
      }
      if (map.zoneAtWorld(c.x, c.y)?.kind !== 'nexus') continue;
      // Штурмующие — бойцы в режиме штурма и игрок-повстанец (не отпущенные из КПЗ).
      if (c.faction === 'rebel' && c.law.phase === 'none' && (c.isPlayer || b?.mode === 'storm')) rebels++;
      // Защитники — боеспособные: раненый, отошедший перевязываться, Управа не держит.
      else if ((c.faction === 'cp' || c.faction === 'ota') && c.health >= c.maxHealth * COMBAT.woundedFraction) defenders++;
    }
    n.rebels = rebels;
    n.defenders = defenders;
    // Волна: собрались у Управы (или ждали достаточно) — все разом; штурмующих не осталось — конец.
    if (stormers === 0 || (n.wave && !n.fallen && this.time - n.waveSince > N.waveMax)) {
      // Волна выдохлась — ГЭС снова высылает силы; уцелевшие собираются на новую.
      if (n.wave && stormers > 0) for (const c of entities.list) if (c.alive && rebelBrain(c)?.mode === 'assault') rebelBrain(c)!.staged = false;
      n.wave = false;
      n.stagedSince = -1;
      if (this.cityPush) this.exitLoad.clear();
    } else if (!n.wave) {
      if (staged > 0 && n.stagedSince < 0) n.stagedSince = this.time;
      // По таймеру — только если собралась хотя бы треть (иначе двое уходят на верную смерть),
      // но не дольше stageHardMax.
      const waited = this.time - n.stagedSince;
      const part = Math.min(N.waveSize, Math.ceil(stormers / 3));
      if (staged >= N.waveSize || (staged >= part && waited >= N.stageMax) || (staged > 0 && waited >= N.stageHardMax)) {
        n.wave = true;
        n.waveSince = this.time;
        this.ctx.law.log(`Надзор: повстанцы (${stormers}) штурмуют Управу! Всем юнитам — к Управе!`, 'radio');
        this.ctx.radio?.code('nexus');
        this.ctx.bus.emit('announce', { text: 'Штурм Управы' });
      }
    }
    if (!n.fallen) {
      if (rebels >= N.minAttackers && rebels >= defenders) n.progress = Math.min(N.captureTime, n.progress + dt);
      else n.progress = Math.max(0, n.progress - dt * N.decay);
      if (n.progress >= N.captureTime) {
        n.fallen = true;
        n.fallenAt = this.time;
        this.stats.nexusFalls++;
        this.ctx.law.log(`Администрация: УПРАВА ЗАХВАЧЕН повстанцами!${this.adminAlive() ? ' Комендант ещё жив — защищать Коменданта!' : ''} Всем силам Протектората — отбить Управу!`, 'world');
        this.ctx.bus.emit('announce', { text: 'Управа захвачена повстанцами' });
      }
      return;
    }
    if (rebels === 0) {
      n.fallen = false;
      n.progress = 0;
      this.ctx.law.log('Надзор: Управа отбита. Повстанцы выбиты из Управы.', 'radio');
      this.ctx.bus.emit('announce', { text: 'Управа отбита' });
      return;
    }
    // Управа взят и Комендант мёртв — город пал.
    if (!this.adminAlive()) this.rebelVictory();
  }

  /**
   * Управа взят, Комендант мёртв: победа восстания. Бойцы уходят в лагерь, через
   * WAR.nexus.restartDelay с — событие 'restart' (Game перезапускает карту).
   */
  private rebelVictory(): void {
    this.stats.victories++;
    this.restartAt = this.time + WAR.nexus.restartDelay;
    this.ctx.bus.emit('victory', { side: 'rebels' });
    const n = this.nexus;
    n.progress = 0;
    n.fallen = false;
    n.wave = false;
    n.stagedSince = -1;
    this.ctx.law.log(`Сопротивление: УПРАВА ВЗЯТ, КОМЕНДАНТ МЁРТВ — ВОССТАНИЕ ПОБЕДИЛО! Через ${WAR.nexus.restartDelay} с — новый город.`, 'world');
    this.ctx.bus.emit('announce', { text: 'Победа восстания · город пал' });
    for (const c of this.ctx.entities.list) {
      if (!c.alive || c.faction !== 'rebel') continue;
      if (c.isPlayer) this.ctx.ledger.mint(c, WAR.nexus.reward, 'reward');
      rebelBrain(c)?.withdraw();
    }
    for (const f of this.fronts) {
      f.held = 0;
      f.owner = 'combine';
      f.capture = null;
      f.squad = [];
      f.nextCaptureAt = this.time + WAR.capture.firstAfter;
    }
    this.infiltrators.clear();
    this.lastKnown.clear();
    this.cityPush = false;
    this.declareGreen('Протекторат восстановил контроль');
    this.command.pickTarget('новый штурм');
  }

  /** Не нашли за отведённое время: прорвавшиеся прячут оружие и живут как подпольщики. */
  private goUnderground(): void {
    for (const r of this.infiltrators) {
      r.weapon = null;
      r.brain = new CitizenBrain(r, this.ctx);
    }
    this.ctx.law.log(`Надзор: прорвавшиеся (${this.infiltrators.size}) скрылись в подполье. Поиск прекращён.`, 'radio');
    this.infiltrators.clear();
    this.lastKnown.clear();
  }

  private declareGreen(by = ''): void {
    const wasCurfew = this.curfew;
    this.manualCode = null;
    this.manualBy = null;
    this.code = 'green';
    this.curfew = false;
    this.shelterClaims.clear();
    this.alarm = null;
    this.ctx.law.log(
      (wasCurfew ? 'Администрация: Код зелёный. Комендантский час отменён.' : 'Администрация: Код зелёный. Отбой тревоги.') +
        (by ? ` (${by})` : ' Благодарим за сотрудничество.'),
      'world',
    );
    this.ctx.bus.emit('alert', { code: 'green' });
    this.ctx.bus.emit('announce', { text: 'Код зелёный' });
    this.ctx.radio?.code('green');
    for (const o of this.ota) (o.brain as OtaBrain | null)?.goHome();
  }

  /**
   * Мобилизация красного кода: ВС с постов, медики КПП, кладовщик, экипаж конвоя и охрана склада
   * (кроме WAR.mobilize.depotKeep часовых) — на оборону Управы (CpBrain.rally); OTA с постов — в
   * ГЭС. Код снят — все назад на свои посты и службы.
   */
  private updateMobilize(): void {
    const M = WAR.mobilize;
    const red = this.code === 'red';
    if (!red) {
      // Отбой красного: отметки «огонь на поражение» сняты, уличные звенья — к службе.
      if (this.marked.size || this.warned.size || this.orders.size) {
        this.marked.clear();
        this.warned.clear();
        this.orders.clear();
      }
      if (this.streets.teams.length) this.streets.release();
      if (!this.mobilized.size) return;
      for (const c of this.mobilized) {
        const b = c.brain;
        if (!(b instanceof CpBrain) || !b.rally) continue;
        b.rally = null;
        if (c.alive && b.fsm.current === 'guard') b.fsm.change(b.idleState);
      }
      this.mobilized.clear();
      this.vanguardPool.clear();
      this.rallySpots = null;
      return;
    }
    for (const o of this.ota) {
      const b = o.brain;
      if (o.alive && b instanceof OtaBrain && b.mode === 'post' && b.front >= 0) b.goHome();
    }
    // Вакханалия: бегущий от ВС — огонь на поражение (задерживать некогда); с пощадой — сперва предупредят.
    if (this.chaos && this.ctx.combat.mercy) this.updateMercy();
    else if (this.chaos) {
      for (const c of this.ctx.entities.list) {
        if (c.alive && c.law.phase === 'fleeing' && !FACTIONS[c.faction].authority && !this.marked.has(c)) {
          this.marked.add(c);
          this.stats.marked++;
        }
      }
    }
    const spots = (this.rallySpots ??= this.nexusSpots());
    if (!spots.length) return;
    const gate = poiWorld(this.ctx, 'nexus_gate') ?? spots[0];
    const taken = new Set<Vec2>();
    // Вакханалия: в Управе — гарнизон WAR.streets.garrison, остальные — уличными звеньями.
    let garrison = 0;
    for (const c of this.mobilized) {
      const b = c.brain;
      if (c.alive && b instanceof CpBrain && b.rally && !this.streets.has(c) && !this.vanguardPool.has(c)) {
        taken.add(b.rally);
        garrison++;
      }
    }
    // Вахта участка (systems/Precinct.ts) — часть гарнизона, а не сверх него.
    for (const c of this.ctx.entities.list) if (c.alive && c.role?.precinct) garrison++;
    let depot = 0;
    // Звенья (WorldFeatures.fireteams): в гарнизон — ближние к воротам, а не кто раньше в списке: раньше в Управу бежали через весь
    // город, а ближних слали на улицы. Патрульные — тоже в уличную оборону, вторым рубежом за ударными звеньями.
    const front = this.ctx.vanguard.active;
    const pool = front ? [...this.ctx.entities.list].sort((a, c) => Math.hypot(a.x - gate.x, a.y - gate.y) - Math.hypot(c.x - gate.x, c.y - gate.y)) : this.ctx.entities.list;
    for (const c of pool) {
      const b = c.brain;
      if (!c.alive || c.isPlayer || !(b instanceof CpBrain) || b.rally || c.law.phase !== 'none' || this.streets.has(c)) continue;
      const kind = c.role?.kind;
      const patrol = front && !c.cadet && (b.duty === null || b.duty === 'squad') && c.fit && b.opPost < 0 && !b.scene && !b.crew && !b.target;
      const posted = !!b.guardPost || !!b.medicStation || b.duty === 'convoy' || b.duty === 'qm' || patrol;
      // Тюрьму не бросают: охрана остаётся стеречь заключённых.
      if (!posted || kind === 'epu' || kind === 'bodyguard' || kind === 'inspector' || kind === 'officer' || kind === 'jailer' || kind === 'warden') continue;
      // Пара часовых остаётся стеречь склад.
      if (b.duty === 'sentry' && depot < M.depotKeep) {
        depot++;
        continue;
      }
      // Уже в Управе (посты у ворот и на ГЭС) — и так обороняют; часовые за мешками участка — тоже, хоть и стоят на улице.
      // Гарнизон въездного КПП город не оставляет без границы.
      if (c.role?.entry) continue;
      if (c.role?.precinct || this.ctx.map.zoneAtWorld(b.guardPost?.x ?? -1, b.guardPost?.y ?? -1)?.kind === 'nexus') continue;
      // Спецназ — в ударные звенья (systems/Vanguard): собирается у Управы, а трое рядом уходят звеном сразу, прямо с постов.
      if (front && cpUnit(c.rank).id === 'su3') {
        this.mobilized.add(c);
        b.rally = spots[(garrison + this.mobilized.size) % spots.length];
        b.rallyFacing = Math.atan2(gate.y - b.rally.y, gate.x - b.rally.x);
        if (b.fsm.current !== 'fight' && b.fsm.current !== 'retreat') b.fsm.change('guard');
        this.vanguardPool.add(c);
        continue;
      }
      if (this.chaos && garrison >= WAR.streets.garrison) {
        this.streets.enlist(c);
        this.mobilized.add(c);
        continue;
      }
      garrison++;
      // Ближайшее к воротам свободное место.
      let spot: Vec2 | null = null;
      for (const s of spots) if (!taken.has(s)) {
        spot = s;
        break;
      }
      spot ??= spots[this.mobilized.size % spots.length];
      taken.add(spot);
      b.rally = spot;
      b.rallyFacing = Math.atan2(gate.y - spot.y, gate.x - spot.x);
      this.mobilized.add(c);
      if (b.fsm.current !== 'fight' && b.fsm.current !== 'retreat') b.fsm.change('guard');
    }
  }

  /** Красный код при вакханалии (WorldFeatures.chaos): улицы, огонь на поражение, перебежчики. */
  get redChaos(): boolean {
    return this.chaos && this.code === 'red';
  }

  /** Окликнул ли c патруль ВС при красном коде («в укрытие, или огонь») или уже бьют на поражение (redOrder). */
  challenged(c: Character): boolean {
    return this.marked.has(c) || this.warned.has(c) || this.orders.has(c);
  }

  /**
   * Стреляет ли Протекторат по b на поражение (CombatSystem.shootOnSight): красный код при вакханалии — повстанец и без
   * ствола, отмеченные (marked: не ушёл с улицы после окрика, бежит от ВС, разыскивается, грабит).
   */
  shootsAt(b: Character): boolean {
    if (!this.redChaos) return false;
    return this.marked.has(b) || (b.faction === 'rebel' && !b.disguised);
  }

  /** У КПП, за воротами или в пустоши — там, где идёт война, а не порядок в городе. */
  atFront(p: Vec2): boolean {
    const k = this.ctx.map.zoneAtWorld(p.x, p.y)?.kind;
    return k === 'checkpoint' || k === 'outlands' || k === 'wasteland' || k === 'rebel_camp';
  }

  /**
   * Пощада (MERCY.order): окрик → выстрел вверх → огонь на поражение. Послушался на любой ступени — уходит; медика не трогают вовсе.
   * Сразу бьют только повстанца и бандита с оружием в руках.
   */
  private mercyOrder(cp: Character, o: Character, v: string): void {
    const M = MERCY.order;
    const { rng, law, combat, bus } = this.ctx;
    if (o.faction !== 'rebel' && isMedic(o)) return;
    const armed = v === 'weapon';
    if (v === 'rebel' || (armed && o.gang >= 0)) {
      this.markFire(cp, o);
      return;
    }
    if (this.obeys(o)) return;
    const s = this.orders.get(o);
    if (!s || this.time - s.at > M.forget) {
      this.orders.set(o, { step: 1, at: this.time });
      this.stats.warned++;
      cp.say(rng.pick(armed ? M.lines.armed : v === 'curfew' ? WAR.redFire.lines.warn : M.lines.stop), law.now, 2.2);
      if (o.isPlayer) bus.emit('log', { text: armed ? M.player.armed : WAR.redFire.playerWarn, kind: 'law' });
      this.heed(o, M.heed.cry);
      return;
    }
    if (this.time - s.at < (armed ? M.armed : s.step === 1 ? M.grace : M.shot)) return;
    if (armed || s.step === 2) {
      this.markFire(cp, o);
      return;
    }
    s.step = 2;
    s.at = this.time;
    if (combat.warnShot(cp, o)) this.stats.warnShots++;
    cp.say(rng.pick(M.lines.shot), law.now, 2.2);
    if (o.isPlayer) bus.emit('log', { text: M.player.shot, kind: 'law' });
    this.heed(o, M.heed.shot);
  }

  /** Подчинился ли: без ствола и под крышей (игрок) или идёт туда (горожанин). */
  private obeys(c: Character): boolean {
    if (c.weapon) return false;
    if (c.isPlayer) return !this.outdoors(c) && ROOFS.has(this.ctx.map.zoneAtWorld(c.x, c.y)?.kind ?? '');
    return c.brain instanceof CitizenBrain && c.law.phase !== 'fleeing' && OBEYING.has(c.brain.fsm.current);
  }

  /** Предупреждали — огонь на поражение. */
  private markFire(cp: Character, o: Character): void {
    this.marked.add(o);
    this.orders.delete(o);
    this.stats.marked++;
    cp.say(this.ctx.rng.pick(WAR.redFire.lines.fire), this.ctx.law.now, 2);
    if (o.isPlayer) this.ctx.bus.emit('log', { text: WAR.redFire.playerFire, kind: 'law' });
  }

  /** NPC послушался (шанс p): бросил бежать к повстанцам или от ВС, убрал ствол — дальше сам уйдёт в укрытие. */
  private heed(o: Character, p: number): void {
    const { rng, law, combat } = this.ctx;
    const b = o.law.savedBrain ?? o.brain;
    if (o.isPlayer || !o.fit || !(b instanceof CitizenBrain || b instanceof DefectorBrain) || !rng.chance(p)) return;
    this.stats.heeded++;
    if (o.weapon) combat.equip(o, null);
    if (o.law.phase === 'fleeing') law.release(o);
    if (o.brain instanceof DefectorBrain) {
      this.defectors.delete(o);
      o.brain = new CitizenBrain(o, this.ctx);
    }
    o.say(rng.pick(MERCY.order.lines.heed), law.now, 2.2);
  }

  /**
   * Раз в секунду при красном коде: бегущего от ВС (его «нарушением» не видят, LawSystem.observe) предупреждает тот, кто его видит;
   * кто ушёл в укрытие — с того отметка снята; остались в городе одни медики повстанцев — уходят к своим, код из-за них не держится.
   */
  private updateMercy(): void {
    const { entities, law } = this.ctx;
    for (const c of entities.list) {
      if (!c.alive || c.law.phase !== 'fleeing' || FACTIONS[c.faction].authority || this.marked.has(c)) continue;
      const h = c.law.handler;
      let cp = h && h.fit && !h.isPlayer && law.canSee(h, c) ? h : null;
      if (!cp) for (const o of entities.near(c.x, c.y, VISION.npcRange, mercyNear)) if (o.faction === 'cp' && o.fit && !o.isPlayer && law.canSee(o, c)) cp = o;
      if (cp) this.mercyOrder(cp, c, 'resisting');
    }
    for (const c of this.marked) {
      if (!c.alive || c.hostile || c.faction === 'rebel' || !this.obeys(c)) continue;
      this.marked.delete(c);
      this.orders.set(c, { step: 1, at: this.time });
      this.stats.pardoned++;
      if (c.isPlayer) this.ctx.bus.emit('log', { text: MERCY.order.player.pardon, kind: 'law' });
    }
    let medics = 0;
    for (const r of this.infiltrators) {
      if (!r.alive || r.downed) continue;
      if (r.isPlayer || !isMedic(r)) return;
      medics++;
    }
    if (!medics) return;
    for (const r of this.infiltrators) {
      rebelBrain(r)?.withdraw();
      this.infiltrators.delete(r);
      this.lastKnown.delete(r);
    }
  }

  /**
   * ВС заметил нарушение v у o (CpBrain.lookAround). Красный код при вакханалии: не задерживать — окрик «в укрытие, или
   * огонь»; не ушёл с улицы за WAR.redFire.grace с (и снова на глазах, и не идёт в укрытие) — огонь на поражение; бегущий, разыскиваемый,
   * грабитель, бунтовщик, в запретной зоне (shootFor) — огонь сразу. true — разобрался (задерживать не надо); false —
   * не красный код (как раньше).
   */
  redOrder(cp: Character, o: Character, v: string): boolean {
    if (!this.redChaos) return false;
    if (this.ctx.combat.mercy) {
      if (!this.marked.has(o)) this.mercyOrder(cp, o, v);
      return true;
    }
    const F = WAR.redFire;
    const { rng, law } = this.ctx;
    if (this.marked.has(o)) return true;
    const hard = F.shootFor.includes(v) || o.law.phase === 'fleeing';
    const w = this.warned.get(o);
    // Идёт в укрытие или домой (горожанин в «укрыться» / «домой») — подчиняется: окрик, но не огонь.
    const obeys = !hard && complying(o);
    if (!hard && (w === undefined || this.time - w > F.forget)) {
      this.warned.set(o, this.time);
      this.stats.warned++;
      cp.say(rng.pick(F.lines.warn), law.now, 2.2);
      if (o.isPlayer) this.ctx.bus.emit('log', { text: F.playerWarn, kind: 'law' });
      return true;
    }
    if (!hard && (obeys || this.time - w! < F.grace)) return true;
    this.marked.add(o);
    this.warned.delete(o);
    this.stats.marked++;
    cp.say(rng.pick(F.lines.fire), law.now, 2);
    if (o.isPlayer) this.ctx.bus.emit('log', { text: F.playerFire, kind: 'law' });
    return true;
  }

  /** Места обороны Управы: якоря его зоны не дальше reach px от ворот, через spacing px, ближе к воротам — раньше. */
  private nexusSpots(): Vec2[] {
    const M = WAR.mobilize;
    const { map, nav } = this.ctx;
    const gate = poiWorld(this.ctx, 'nexus_gate');
    const cand: { p: Vec2; d: number }[] = [];
    for (const a of nav.walkable) {
      const x = nav.worldX(a);
      const y = nav.worldY(a);
      if (map.zoneAtWorld(x, y)?.kind !== 'nexus') continue;
      const d = gate ? Math.hypot(x - gate.x, y - gate.y) : 0;
      if (d > M.reach) continue;
      cand.push({ p: { x, y }, d });
    }
    cand.sort((u, v) => u.d - v.d);
    const out: Vec2[] = [];
    for (const c of cand) if (out.every((o) => Math.hypot(o.x - c.p.x, o.y - c.p.y) >= M.spacing)) out.push(c.p);
    return out;
  }

  /**
   * Все точки D (оба тамбура) у повстанцев — сопротивление выходит в город: все, кроме
   * WAR.holdKeep бойцов на каждом КПП, идут на прорыв (прорвавшиеся → красный код).
   */
  private updateCityPush(): void {
    const breached = this.fronts.filter((f) => (WAR.cityPushOn === 'all' ? f.held >= f.points.length : f.owner === 'rebels'));
    const on = WAR.cityPushOn === 'all' ? this.fronts.length > 0 && breached.length === this.fronts.length : breached.length > 0;
    if (!on) {
      this.cityPush = false;
      return;
    }
    if (!this.cityPush) {
      this.cityPush = true;
      // Повстанцы рвутся в город — Легион с КПП уходит держать ГЭС (кроме заслона у прорыва).
      for (const o of this.ota) if (!this.blockaders.has(o)) (o.brain as OtaBrain | null)?.goHome();
      if (WAR.cityPushOn === 'all') {
        const names = this.fronts.flatMap((f) => f.points.map((p) => p.name)).join(', ');
        this.ctx.law.log(`Надзор: все точки ${names} в руках повстанцев — сопротивление выходит в город!`, 'radio');
        this.ctx.bus.emit('announce', { text: 'Все точки D у повстанцев · выход в город' });
      } else {
        const names = breached.map((f) => f.name).join(', ');
        this.ctx.law.log(`Надзор: ${names} прорван — повстанцы рвутся в город!`, 'radio');
        this.ctx.bus.emit('announce', { text: `Прорыв · повстанцы рвутся в город` });
      }
    }
    // Красный код — мобилизация: на КПП остаётся rebelKeep, остальные — на Управу. Рвутся в город
    // через прорванные КПП (по прежнему правилу — со всех).
    const holdKeep = this.code === 'red' ? WAR.mobilize.rebelKeep : WAR.holdKeep;
    for (const c of [...this.gateGuards]) if (!c.fit || rebelBrain(c)?.mode !== 'hold') this.gateGuards.delete(c);
    for (const f of WAR.cityPushOn === 'all' ? this.fronts : breached) {
      let keep = holdKeep;
      for (const r of f.squad) {
        const b = rebelBrain(r);
        if (!b || b.mode === 'assault' || b.mode === 'retreat') continue;
        // Стрелки у выхода прикрывают прорыв (при красном коде и они — на штурм).
        if (b.mode === 'hold' && this.code !== 'red' && this.gateGuards.has(r)) continue;
        if (b.mode === 'hold' && keep > 0) {
          keep--;
          continue;
        }
        b.orderAssault();
      }
    }
  }

  /**
   * Прорванный КПП: граждане (не лоялисты) бегут туда и становятся повстанцами. По одному раз в
   * WAR.defect.every с, не больше WAR.defect.max одновременно. КПП отбит — бегущие возвращаются.
   * Вакханалия (chaos, WAR.defect.red): бегут и при красном коде — чаще, больше разом, ближние к прорыву охотнее, — и
   * не во внутренний двор, а до внешней точки (у своих).
   */
  private updateDefection(dt: number): void {
    const D = WAR.defect;
    const R = D.red;
    const red = this.chaos && this.code === 'red';
    const open = this.fronts.filter((f) => f.owner === 'rebels');
    for (const c of this.defectors) {
      const b = c.brain;
      const f = b instanceof DefectorBrain ? this.fronts[b.front] : null;
      if (!c.alive || c.faction !== 'citizen') {
        this.defectors.delete(c);
        continue;
      }
      if (!f || c.law.phase === 'cuffed' || c.law.phase === 'jailed' || c.law.phase === 'entering') {
        if (!(c.brain instanceof DefectorBrain)) this.defectors.delete(c);
        continue;
      }
      if (f.owner !== 'rebels') {
        c.brain = new CitizenBrain(c, this.ctx);
        this.defectors.delete(c);
        continue;
      }
      // Принимают у своих: во внешнем дворе (toOuter), прежде — уже в коридоре КПП.
      const at = this.sectionAt(f, c.x, c.y);
      if ((b as DefectorBrain).toOuter ? at === 0 : at >= 0) this.defect(c, f);
    }
    const citizens = this.ctx.entities.list.filter((c) => c.alive && c.faction === 'citizen').length;
    if (this.citizensAtStart < 0) this.citizensAtStart = citizens;
    if (open.length === 0) this.defectLeft = 0;
    if (open.length === 0 || (this.curfew && !red) || this.defectLeft <= 0 || citizens <= this.citizensAtStart * D.minShare) return;
    // Армия и так велика — город не пустеет в лагерь с каждым кодом (WAR.defect.red.armyMax).
    if (this.chaos && this.command.army.reduce((n, c) => n + (c.alive ? 1 : 0), 0) >= R.armyMax) return;
    this.defectIn -= dt;
    if (this.defectIn > 0 || this.defectors.size >= (red ? R.max : D.max)) return;
    const { rng } = this.ctx;
    const every = red ? R.every : D.every;
    this.defectIn = rng.range(every[0], every[1]);
    const maxLoyalty = red ? R.maxLoyalty : D.maxLoyalty;
    const pool = this.ctx.entities.list.filter(
      (c) => c.alive && !c.isPlayer && c.faction === 'citizen' && c.gang < 0 && c.brain instanceof CitizenBrain && c.law.phase === 'none' &&
        c.loyalty < maxLoyalty && this.ctx.map.levelAt(c.x, c.y) === 'city' && !this.defectors.has(c),
    );
    if (!pool.length) return;
    const gateD = (o: Character, f: Front) => Math.hypot(f.innerGate.x - o.x, f.innerGate.y - o.y);
    const nearestFront = (o: Character) => open.reduce((best, f) => (gateD(o, f) < gateD(o, best) ? f : best));
    // Беглецы бегут первыми — им в городе всё равно не жить. При красном коде решаются те, кому ближе к прорыву.
    let c = pool.find((o) => o.profession === 'fugitive') ?? null;
    if (!c && red) {
      for (let k = 0; k < R.pick; k++) {
        const o = rng.pick(pool);
        if (!c || gateD(o, nearestFront(o)) < gateD(c, nearestFront(c))) c = o;
      }
    }
    c ??= rng.pick(pool);
    const f = nearestFront(c);
    this.economy().leaveQueue(c);
    this.releaseShelter(c);
    c.brain = new DefectorBrain(f.index, this.ctx, this.chaos);
    this.defectors.add(c);
    this.defectLeft--;
    c.say(rng.pick(red ? R.lines : D.lines), this.ctx.law.now, 3);
  }

  private economy() {
    return this.ctx.economy;
  }

  /**
   * Гражданин добрался до прорванного КПП (или игрок нажал E) — теперь он повстанец. Вакханалия (chaos, WAR.defect.red):
   * беглый, вор, отброс и доля soldierChance остальных — солдаты (в отряд КПП), прочие — новобранцы (пистолет, в лагерь).
   */
  defect(c: Character, f: Front): void {
    const { rng } = this.ctx;
    const R = WAR.defect.red;
    const soldier = c.isPlayer || !this.chaos || R.soldierFrom.includes(c.profession ?? '') || rng.chance(R.soldierChance);
    const prof = soldier ? 'rebel_soldier' : 'rebel_recruit';
    const rank = soldier ? REBEL_UNIT.soldier : REBEL_UNIT.recruit;
    this.defectors.delete(c);
    c.faction = 'rebel';
    c.rank = rank;
    c.division = null;
    c.profession = prof;
    c.disguised = false;
    c.carrying = false;
    this.ctx.law.declare(c, 'rebel');
    this.ctx.law.clear(c);
    equipKit(c, prof, this.ctx);
    this.stats.defected++;
    if (!soldier) this.stats.recruits++;
    const where = this.chaos ? `${f.name}, ${f.points[0]?.name ?? 'КПП'}` : f.name;
    const as = this.chaos && !c.isPlayer ? (soldier ? ' — солдатом' : ' — новобранцем') : '';
    this.ctx.law.log(`${where}: ${c.isPlayer ? 'вы примкнули' : `${c.name} примкнул(а)`} к сопротивлению${as}.`, 'radio');
    if (c.isPlayer) {
      this.ctx.bus.emit('defected', { who: c });
      return;
    }
    // Гражданское — долой: боец в форме своей профессии (PawnRenderer.defaultKit), а не горожанин с автоматом (одежда
    // перекрывает форму стороны; equipKit оставляет её подпольщикам под личиной).
    c.gear = {};
    refreshClothes(c);
    // Теперь — боец армии сопротивления (погибнет — вернётся из лагеря).
    c.role = { ...armySpec(prof, prof, rank), name: c.name };
    const b = new RebelBrain(c, this.ctx, f.index, Infinity);
    c.brain = b;
    if (this.chaos) c.say(rng.pick(soldier ? R.joined.soldier : R.joined.recruit), this.ctx.law.now, 2.5);
    if (!soldier) {
      // Новобранец — в лагерь армии: учиться, ждать наступления (из лагеря берут на линию, подносчиком, в резерв).
      b.withdraw();
      this.command.join(c);
      return;
    }
    const posts = f.posts.length ? f.posts : [f.midGate];
    b.orderHold(rng.pick(posts));
    this.command.join(c);
    f.squad.push(c);
  }

  /** Кэш огневых позиций линии фронта: фронт × число удерживаемых точек. */
  private readonly linePos = new Map<number, LinePos[]>();
  private readonly coverCosts = new Map<number, (anchor: number) => number>();

  /**
   * Огневые позиции линии (WAR.line) фронта f при held захваченных точках (по умолчанию — сейчас); считаются
   * один раз на (фронт, held) — карта и посты не меняются. Пусто — на КПП линии нет.
   */
  linePositions(f: Front, held: number = f.held): readonly LinePos[] {
    const key = f.index * 8 + held;
    let list = this.linePos.get(key);
    if (!list) {
      list = computeLinePositions(this.ctx, f, held);
      this.linePos.set(key, list);
    }
    return list;
  }

  /** Цена прохода по якорям фронта для A* бойцов линии и блиндажа (открытое под огнём — дороже); undefined — нет такого фронта. */
  coverCost(front: number): ((anchor: number) => number) | undefined {
    const f = this.fronts[front];
    if (!f) return undefined;
    let fn = this.coverCosts.get(front);
    if (!fn) {
      fn = makeCoverCost(this.ctx, f);
      this.coverCosts.set(front, fn);
    }
    return fn;
  }

  /** Идёт ли сейчас бой у КПП (стреляли недавно). */
  active(f: Front): boolean {
    return this.time - f.lastShot < WAR.activeWindow;
  }

  /** Кто ждёт своих, чтобы вернуться на пост вместе (FIRETEAMS.muster): с какого времени; по фронтам — до какого времени дорога открыта. */
  private readonly waiting = new Map<Character, number>();
  private readonly goUntil: number[] = [];

  /**
   * Часовой КПП возвращается на пост post, а там бой (осторожный бой, FIRETEAMS.muster): где подождать своих — в бункере или у
   * внутренних ворот, что ближе; null — идти: у поста уже есть свои, собралось звено или ждут слишком долго. Раньше шли по одному и
   * по одному же ложились.
   */
  postWait(c: Character, post: Vec2): Vec2 | null {
    const f = c.brain instanceof CpBrain ? this.fronts[c.brain.front] : undefined;
    if (!f || !this.ctx.combat.careful) return null;
    if (f.held >= f.points.length || f.owner === 'rebels') return this.breachWait(c, f);
    const M = FIRETEAMS.muster;
    const calm = this.sinceShot(f) > M.active;
    if (calm || Math.hypot(c.x - post.x, c.y - post.y) < M.near || this.time < (this.goUntil[f.index] ?? -1)) {
      this.waiting.delete(c);
      return null;
    }
    const nav = this.ctx.nav;
    const at: Vec2[] = [f.innerGate];
    if (f.bunker.length) {
      const a = f.bunker[c.id % f.bunker.length];
      at.push({ x: nav.worldX(a), y: nav.worldY(a) });
    }
    const spot = at.reduce((p, q) => (Math.hypot(q.x - c.x, q.y - c.y) < Math.hypot(p.x - c.x, p.y - c.y) ? q : p));
    // Уже миновал место сбора, ближе к посту — назад не идёт.
    if (Math.hypot(post.x - c.x, post.y - c.y) < Math.hypot(post.x - spot.x, post.y - spot.y) - 40) return null;
    let mates = 0;
    for (const o of this.ctx.entities.near(post.x, post.y, M.around, postNear)) if (o !== c && o.fit && FACTIONS[o.faction].authority) mates++;
    if (mates >= M.mates) return null;
    const since = this.waiting.get(c) ?? this.time;
    this.waiting.set(c, since);
    let n = 0;
    for (const o of this.waiting.keys()) if (o.fit && Math.hypot(o.x - c.x, o.y - c.y) < M.spread && Math.hypot(o.x - spot.x, o.y - spot.y) < M.spread) n++;
    if (n >= M.group || this.time - since > M.wait) {
      this.goUntil[f.index] = this.time + M.go;
      for (const o of [...this.waiting.keys()]) if (!o.fit || (o.brain instanceof CpBrain && o.brain.front === f.index)) this.waiting.delete(o);
      this.stats.postGroups++;
      return null;
    }
    return spot;
  }

  /**
   * КПП взят повстанцами: внутренние ворота у врага, и сбор — в городе, за углами позади заслона (WAR.retakeMuster), даже если
   * на КПП тихо. Собралась группа (или ждут долго, но не вдвоём) — отбивать идут вместе; кто уже на КПП — бьётся там.
   */
  private breachWait(c: Character, f: Front): Vec2 | null {
    const M = WAR.retakeMuster;
    if (!this.inCity(c.x, c.y) || this.time < (this.goUntil[f.index] ?? -1)) {
      this.waiting.delete(c);
      return null;
    }
    if (!this.musterAt.has(f.index)) this.musterAt.set(f.index, this.musterSpots(f));
    const spots = this.musterAt.get(f.index)!;
    if (!spots.length) return null;
    const spot = spots[c.id % spots.length];
    const since = this.waiting.get(c) ?? this.time;
    this.waiting.set(c, since);
    let n = 0;
    for (const o of this.waiting.keys()) if (o.fit && o.brain instanceof CpBrain && o.brain.front === f.index && Math.hypot(o.x - f.apron.x, o.y - f.apron.y) < M.reach) n++;
    if (n < M.group && !(this.time - since > M.wait && n >= M.least)) return spot;
    this.goUntil[f.index] = this.time + M.go;
    for (const o of [...this.waiting.keys()]) if (!o.fit || (o.brain instanceof CpBrain && o.brain.front === f.index)) this.waiting.delete(o);
    this.stats.postGroups++;
    return null;
  }

  /** Где ждут своих перед отбитием КПП: улица в WAR.retakeMuster.radius px от выхода, откуда ни одного выхода не видно. */
  private musterSpots(f: Front): Vec2[] {
    const M = WAR.retakeMuster;
    const { map, nav } = this.ctx;
    // Кучно, вокруг одного места на улице за заслоном: по обе стороны проспекта группа не соберётся.
    const l = Math.hypot(f.apron.x - f.outerGate.x, f.apron.y - f.outerGate.y) || 1;
    const mid = (M.radius[0] + M.radius[1]) / 2;
    const rear = { x: f.apron.x + ((f.apron.x - f.outerGate.x) / l) * mid, y: f.apron.y + ((f.apron.y - f.outerGate.y) / l) * mid };
    const cand: { p: Vec2; d: number }[] = [];
    for (const a of nav.walkable) {
      const p = { x: nav.worldX(a), y: nav.worldY(a) };
      const d = Math.hypot(p.x - f.apron.x, p.y - f.apron.y);
      if (d < M.radius[0] || d > M.radius[1] || !this.inCity(p.x, p.y) || !this.outdoors(p)) continue;
      if ([f.apron, ...f.cityExits].some((e) => Math.hypot(e.x - p.x, e.y - p.y) < M.radius[0] || lineOfSight(map, p.x, p.y, e.x, e.y))) continue;
      cand.push({ p, d: Math.hypot(p.x - rear.x, p.y - rear.y) });
    }
    cand.sort((u, v) => u.d - v.d);
    const out: Vec2[] = [];
    for (const c of cand) {
      if (out.every((o) => Math.hypot(o.x - c.p.x, o.y - c.p.y) >= M.spacing)) out.push(c.p);
      if (out.length >= M.group + 2) break;
    }
    return out;
  }

  /** Сколько секунд у КПП не стреляли. */
  sinceShot(f: Front): number {
    return this.time - f.lastShot;
  }

  update(dt: number): void {
    this.time += dt;
    const { map } = this.ctx;
    // Где стреляли: выстрел в зоне КПП или пустоши относится к ближайшему фронту.
    const shots = this.ctx.combat.shots;
    for (let i = shots.length - 1; i >= 0 && this.ctx.combat.now - shots[i].t < dt + 1e-6; i--) {
      const sh = shots[i];
      const kind = map.zoneAtWorld(sh.x, sh.y)?.kind;
      if (kind !== 'checkpoint' && kind !== 'outlands') continue;
      let best: Front | null = null;
      let bestD = Infinity;
      for (const f of this.fronts) {
        const d = Math.hypot(f.innerGate.x - sh.x, f.innerGate.y - sh.y);
        if (d < bestD) {
          bestD = d;
          best = f;
        }
      }
      if (best) best.lastShot = this.time;
    }
    // Командование сопротивления: лагерь, цель главы, отряды фронтов, клич.
    this.command.update(dt);
    this.dugouts.update(dt);
    const counts = this.rebelsAtFronts();
    this.otaTimer -= dt;
    if (this.otaTimer <= 0) {
      this.otaTimer = WAR.ota.every;
      this.deployOta(counts);
    }
    this.mobilizeTimer -= dt;
    if (this.mobilizeTimer <= 0) {
      this.mobilizeTimer = WAR.mobilize.every;
      this.updateMobilize();
    }
    if (this.code === 'red') this.streets.update(dt);
    this.assault.update(dt);
    this.blockadeTimer -= dt;
    if (this.blockadeTimer <= 0) {
      this.blockadeTimer = WAR.blockade.every;
      this.updateBlockade();
      for (const f of this.fronts) {
        this.updateYield(f);
        this.updateHelp(f);
      }
    }
    this.corpseScan -= dt;
    if (this.corpseScan <= 0) {
      this.corpseScan = ALARM.corpseScan;
      this.scanCorpses();
    }
    this.scenes.update(dt);
    if (this.restartAt >= 0 && this.time >= this.restartAt) {
      this.restartAt = -1;
      this.ctx.bus.emit('restart', {});
    }
    // Прорыв в город (WAR.cityPushOn) — до проверки прорвавшихся: они сразу штурмуют Управу.
    this.updateCityPush();
    for (const f of this.fronts) {
      // В город рвутся через прорванный КПП (по прежнему правилу 'all' — через любой).
      const pushHere = this.cityPush && (WAR.cityPushOn === 'all' || f.owner === 'rebels');
      // Прорыв в город: боец в штурме (КПП прорван, forceAssault) вышел за КПП.
      for (const r of [...f.squad]) {
        const b = r.brain;
        const kind = map.zoneAtWorld(r.x, r.y)?.kind;
        const inCity = kind !== 'outlands' && kind !== 'checkpoint' && kind !== 'wasteland' && kind !== 'rebel_camp';
        if (!r.alive || !inCity) continue;
        // Задержанного ведут через город — он уже не боец отряда. Державший пост, которого вытолкнуло
        // за ворота, прорвавшимся не считается — вернётся на пост.
        if (!(b instanceof RebelBrain)) {
          f.squad.splice(f.squad.indexOf(r), 1);
          continue;
        }
        if (b.mode !== 'assault' && !pushHere) continue;
        // Пробился первым — держится у выхода, пока не пробьются остальные (updateGate).
        if (!pushHere && this.atGate(f)) continue;
        f.squad.splice(f.squad.indexOf(r), 1);
        if (b.mode === 'storm' || b.mode === 'infiltrate') continue;
        this.infiltrators.add(r);
        this.lastKnown.set(r, { x: r.x, y: r.y });
        // КПП прорван — не прятаться, а штурмовать Управу.
        if (pushHere) b.storm();
        else b.infiltrate();
        // Красный код — только штурм Управы (КПП прорван, повстанцы в городе).
        if (pushHere && this.code !== 'red') this.declareRed(f.name, 'КПП прорван, повстанцы штурмуют Управу');
      }
      this.updateCapture(f, dt);
      this.updateGate(f);
      if (!f.assaultAnnounced && f.squad.some((r) => rebelBrain(r)?.mode === 'assault')) {
        f.assaultAnnounced = true;
        this.ctx.law.log(`${f.name}: повстанцы идут на прорыв!`, 'radio');
      }
      // Точки снова у Протектората и повстанцев у КПП мало — OTA этого фронта возвращаются в резерв.
      if (f.held === 0 && !f.capture && counts[f.index] < WAR.ota.minRebels) {
        for (const o of this.ota) {
          const b = o.brain;
          if (b instanceof OtaBrain && b.front === f.index && b.mode === 'post') b.goHome();
        }
      }
    }

    this.updateNexus(dt);
    this.updateDefection(dt);

    // Прорвавшиеся: живые и не задержанные.
    for (const r of this.infiltrators) {
      if (!r.alive || r.law.phase === 'cuffed' || r.law.phase === 'entering' || r.law.phase === 'jailed') {
        this.infiltrators.delete(r);
        this.lastKnown.delete(r);
      }
    }
    // Нападавшие: пока живы, на свободе и в городе (ушёл в канализацию — след потерян).
    for (const r of this.operatives) {
      const gone = !r.alive || r.law.phase === 'cuffed' || r.law.phase === 'entering' || r.law.phase === 'jailed';
      if (gone || !this.inCity(r.x, r.y)) {
        this.operatives.delete(r);
        this.lastKnown.delete(r);
      }
    }
    // Включивший код с терминала погиб или больше не при должности — снова по обстановке.
    if (this.manualCode && (!this.manualBy || !this.canSetCode(this.manualBy))) {
      this.manualCode = null;
      this.manualBy = null;
    }
    if (this.code === 'yellow' && this.manualCode !== 'yellow') {
      // Тревога держится, пока есть нападавшие или КПП в руках повстанцев; серия убийств (Escalation) — тоже:
      // покой отсчитывается заново, когда серия кончилась.
      const hold = !!this.ctx.escalation?.holdYellow;
      this.calm = !hold && this.operatives.size === 0 && this.fronts.every((f) => f.held === 0) ? this.calm + dt : 0;
      if (this.calm >= ALARM.calmToGreen && this.time - this.yellowSince >= ALARM.minTime) this.declareGreen();
    }
    // «Надзор» периодически засекает прорвавшихся.
    this.scanTimer -= dt;
    if (this.scanTimer <= 0 && this.code === 'red') {
      this.scanTimer = WAR.overwatchScan;
      for (const r of this.infiltrators) this.lastKnown.set(r, { x: r.x + this.ctx.rng.range(-48, 48), y: r.y + this.ctx.rng.range(-48, 48) });
    }
    if (this.code === 'red' && this.manualCode !== 'red') {
      // Красный код держится, пока в городе есть прорвавшиеся. Штурм отбит, а КПП всё ещё у
      // повстанцев — код жёлтый (возрождение, контрудары); КПП снова наши — зелёный.
      this.calm = this.infiltrators.size === 0 ? this.calm + dt : 0;
      const long = this.time - this.redSince;
      const storming = [...this.infiltrators].some((r) => rebelBrain(r)?.mode === 'storm');
      if (long > WAR.redMaxTime && this.infiltrators.size > 0 && !storming) this.goUnderground();
      if (this.calm >= WAR.calmToGreen && long >= WAR.redMinTime) {
        if (this.fronts.some((f) => f.held > 0)) this.declareYellow('— штурм Управы отбит, КПП ещё у повстанцев', 'Штурм отбит · код жёлтый');
        else this.declareGreen();
      }
    }
    // Погибшие OTA — из списка (возвращаются через постоянный состав).
    for (let i = this.ota.length - 1; i >= 0; i--) if (!this.ota[i].alive) this.ota.splice(i, 1);
  }
}

/** Гражданские: их тела тоже оцепляют (следователь SU.01 и медик). */
const CIVIL: ReadonlySet<string> = new Set(['citizen', 'cwu', 'vort']);

/** Подчиняется ли комендантскому часу: горожанин идёт в укрытие или домой (как Escalation.complying). */
function complying(c: Character): boolean {
  const b = c.brain;
  if (!(b instanceof CitizenBrain)) return false;
  const s = b.fsm.current;
  return s === 'shelter' || s === 'home';
}
