/** Описание системы — docs/combat.md. */
import type { Character } from '../entities/Character';
import type { AiContext } from './AiContext';
import type { Mover } from './Mover';
import type { Gunner } from './Gunner';
import { clamp, type Vec2 } from '../core/math';
import { AI } from '../config/ai';
import { followPace, keepsGoing, leadPace, type FollowState } from './following';
import { canSeeCircle, castRay, castRayWith, lineOfSight } from '../world/visibility';
import { T } from '../world/tiles';
import { trenchCover } from '../world/trench';
import { circleHitsSolid } from '../world/collision';
import { TACTICS, SUPPRESS, CROUCH, DOWNED } from '../config/tactics';
import { GRENADE } from '../config/combat';
import { CHARACTER } from '../config/entities';
import { RESPONSE } from '../config/response';
import { FACTIONS } from '../config/factions';
import { isMedic } from '../systems/CombatSystem';
import { faceTowards, turnTowards } from './facing';
import { pointSegmentDist2 } from '../core/math';
import { TEAMWORK } from '../config/teamwork';
import { AI_COMBAT } from '../config/aicombat';
import { ally, askCover, call, tacticianOf } from './Teamwork';
import { PLAYERLIKE } from '../config/playerlike';
import { IMPACT } from '../config/impact';
import { CAREFUL } from '../config/careful';
import { sideOf } from '../systems/Odds';
import { Footwork, skillOf, styleOf } from './Footwork';
import { SurrenderBrain } from './brains/SurrenderBrain';

const DEG = Math.PI / 180;

const near: Character[] = [];
const tmp: Vec2 = { x: 0, y: 0 };

/**
 * Укрытие: где сидеть (hide) и откуда выглядывать (peek; у блока и в тени — то же место). duck — укрытия нет, шаг в тень
 * (shadowSpot): посидеть там и искать угол снова — уже из тени.
 */
export interface CoverSpot {
  hide: number;
  peek: number;
  kind: 'corner' | 'block' | 'duck';
}

/**
 * Занятые укрытия (свои не встают в одно место) и кто кого спасает (один спасатель на раненого; at — когда спасатель
 * последний раз шёл к нему: сдался, увели, отвлёкся дольше RESCUE_STALE с — бронь снята).
 */
const claims = new Map<Character, Vec2>();
const rescuers = new Map<Character, { by: Character; at: number }>();
const RESCUE_STALE = 1;
/** Дотащил раненого: ближе стольких px к месту. */
const DRAG_STOP = 14;

/** Кто сейчас идёт к лежащему o спасать (бронь жива). */
function rescuerOf(o: Character, now: number): Character | null {
  const r = rescuers.get(o);
  return r && r.by.alive && !r.by.downed && now - r.at < RESCUE_STALE ? r.by : null;
}
/**
 * Осторожный бой (CAREFUL.rescue): к лежащему до этого времени не идёт никто (только что проверили — под прострелом), и за кем спасатель
 * только что упал или был ранен (ловушка: пока его видит враг, идут только через дым).
 */
const waitFor = new Map<Character, number>();
const traps = new Map<Character, { until: number; n: number }>();

/** Упал боец: шёл к раненому или поднимал его — место стало ловушкой (и раненый, и он сам). Odds.onFall. */
export function rescuerFell(c: Character, now: number): void {
  const R = CAREFUL.rescue;
  let n = 0;
  for (const [p, r] of rescuers) {
    if (r.by !== c || now - r.at > R.hurt) continue;
    n = Math.max(n, (traps.get(p)?.n ?? 0) + 1);
    traps.set(p, { until: now + R.trap * Math.min(n, R.trapMax), n });
  }
  if (n) traps.set(c, { until: now + R.trap * Math.min(n, R.trapMax), n });
}

/** Лежащий p — в ловушке: за ним или за тем, кто лежит рядом, уже лёг спасатель (или его только что отогнали огнём). */
function trapped(p: Character, now: number): boolean {
  const own = traps.get(p);
  if (own && own.until > now) return true;
  const r = CAREFUL.rescue.place;
  for (const [o, t] of traps) {
    if (!o.alive || !o.downed) traps.delete(o);
    else if (t.until > now && Math.abs(o.x - p.x) < r && Math.abs(o.y - p.y) < r && Math.hypot(o.x - p.x, o.y - p.y) < r) return true;
  }
  return false;
}

/** Сколько своих уже кого-то спасает рядом с self (ближе r px). */
function rescuersNear(self: Character, now: number, r: number): number {
  let n = 0;
  for (const v of rescuers.values()) if (v.by !== self && now - v.at < RESCUE_STALE && v.by.fit && sameSide(v.by, self) && Math.hypot(v.by.x - self.x, v.by.y - self.y) < r) n++;
  return n;
}

/** Кого обходят с фланга (враг → кто обходит, до какого времени не начинать второй обход) — TEAMWORK.flank. */
const flankers = new Map<Character, { by: Character; until: number }>();
/** Чью перезарядку уже заметили (враг → его reloadUntil): «перезаряжается!» — один раз на магазин. */
const reloadCalled = new WeakMap<Character, number>();

/**
 * Новый мир (Game.setMap, makeSim): забыть укрытия и спасателей прошлого. Иначе люди старого города, навсегда «живые»
 * в этих таблицах, занимали укрытия в новом (свои не вставали рядом) и держали в памяти весь прежний мир.
 */
export function resetTactics(): void {
  claims.clear();
  rescuers.clear();
  flankers.clear();
  waitFor.clear();
  traps.clear();
}

function sameSide(a: Character, b: Character): boolean {
  return FACTIONS[a.faction].authority === FACTIONS[b.faction].authority;
}

/** Рядом с точкой уже стоит или идёт свой. */
function crowded(self: Character, ctx: AiContext, x: number, y: number): boolean {
  const r = TACTICS.spacing;
  for (const [c, p] of claims) {
    if (!c.alive) {
      claims.delete(c);
      continue;
    }
    if (c !== self && sameSide(c, self) && Math.abs(p.x - x) < r && Math.abs(p.y - y) < r && Math.hypot(p.x - x, p.y - y) < r) return true;
  }
  for (const o of ctx.entities.near(x, y, r, near)) {
    if (o !== self && o.alive && !o.downed && sameSide(o, self) && Math.hypot(o.x - x, o.y - y) < r) return true;
  }
  return false;
}

/**
 * Низкое укрытие между точкой и угрозой: бетонный блок не дальше CROUCH.coverReach от точки или
 * траншея с бруствером в сторону угрозы (`trenchCover`: угроза дальше TRENCH.exposedWithin, не вдоль траншеи).
 */
export function blockToward(ctx: AiContext, x: number, y: number, tx: number, ty: number): boolean {
  const d = Math.hypot(tx - x, ty - y);
  if (d < 1) return false;
  if (trenchCover(ctx.map, x, y, tx, ty)) return true;
  let block = false;
  castRayWith(ctx.map, x, y, (tx - x) / d, (ty - y) / d, Math.min(d, CROUCH.coverReach), (bx, by) => {
    if (ctx.map.tileAt(bx, by) === T.BARRIER) block = true;
    return block || ctx.map.blocksShot(bx, by);
  });
  return block;
}

/** Порядок проб «выглянуть»: вбок от направления на врага, потом наискосок, потом прямо. */
const PEEK_ORDER = [Math.PI / 2, -Math.PI / 2, Math.PI / 4, -Math.PI / 4, 0];

/**
 * Откуда выглянуть из-за угла (x, y): соседний якорь, с которого угроза видна и в дальности. Шаг — по очереди
 * TACTICS.peekDist (сначала короткий; стена длиннее — дальше, у края дома).
 */
function peekFrom(ctx: AiContext, x: number, y: number, threat: Vec2, reach: number): number {
  const nav = ctx.nav;
  const base = Math.atan2(threat.y - y, threat.x - x);
  for (const D of TACTICS.peekDist) {
    for (const off of PEEK_ORDER) {
      const a = base + off;
      const pa = nav.nearestWalkable(x + Math.cos(a) * D, y + Math.sin(a) * D, 1);
      if (pa < 0) continue;
      const wx = nav.worldX(pa);
      const wy = nav.worldY(pa);
      const step = Math.hypot(wx - x, wy - y);
      if (step < 12 || step > D * 1.6) continue;
      if (!lineOfSight(ctx.map, x, y, wx, wy) || !lineOfSight(ctx.map, wx, wy, threat.x, threat.y)) continue;
      // Выглядывающий встаёт с допуском (не доходя до якоря) — угроза должна быть видна и чуть ближе к углу.
      const k = TACTICS.peekSlack / step;
      if (!lineOfSight(ctx.map, wx + (x - wx) * k, wy + (y - wy) * k, threat.x, threat.y)) continue;
      if (Math.hypot(threat.x - wx, threat.y - wy) > reach) continue;
      return pa;
    }
  }
  return -1;
}

/**
 * Место на самой кромке тени: центр угроза не видит, а край тела (радиус + TACTICS.hideMargin — встают с допуском) — видит.
 * Такое место не укрытие: шаг мимо точки — и ты на виду.
 */
function hiddenEdge(ctx: AiContext, threat: Vec2, x: number, y: number, radius: number): boolean {
  return canSeeCircle(ctx.map, threat.x, threat.y, x, y, radius + TACTICS.hideMargin);
}

/** Пробы укрытия (findCover): якорь, оценка без проверки «выглянуть», на виду ли у угрозы. */
interface CoverProbe {
  a: number;
  x: number;
  y: number;
  score: number;
  block: boolean;
}
const probes: CoverProbe[] = [];
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/**
 * Укрытие от угрозы рядом с собой (TACTICS.search px, sample проб): угол — врага не видно, но
 * в шаге можно выглянуть; или бетонный блок на линии огня (присесть). Не дальше leash от home,
 * не у своих, не ближе 60 px к врагу; лучше — ближе к себе и на удобной для ствола дистанции.
 * fallback — надломленный (TEAMWORK.shaken): не ближе к врагу, чем сейчас, и лучше подальше.
 * Живой бой: rush — напористый бьётся ближе (удобная дистанция ÷ rush); avoid — меняет место: новое не у прежнего и лучше по
 * закрытой от врага дороге. Пробы — ровно по кругу (подсолнух: по углу золотым сечением, по радиусу — равномерно по площади), а не наугад: угол
 * в двух шагах раньше часто не попадал ни в одну пробу. Дорогие проверки (откуда выглянуть, кто ещё видит место) — от
 * лучших проб к худшим, пока проба ещё может обойти найденное.
 */
export function findCover(
  self: Character,
  ctx: AiContext,
  threat: Vec2,
  home: Vec2 | null,
  leash: number,
  reach: number,
  zones: ReadonlySet<string> | null = null,
  fallback = false,
  others: readonly Vec2[] = [],
  underFire = false,
  rush = 1,
  avoid: Vec2 | null = null,
): CoverSpot | null {
  const nav = ctx.nav;
  const rng = ctx.rng;
  const ideal = fallback ? Math.min(reach * 0.9, 360) : Math.min(reach * 0.7, 280) / rush;
  const level = ctx.map.levelAt(self.x, self.y);
  const now = Math.hypot(threat.x - self.x, threat.y - self.y);
  const N = TACTICS.sample;
  const turn = rng.range(0, Math.PI * 2);
  probes.length = 0;
  for (let k = 0; k < N; k++) {
    const ang = turn + k * GOLDEN;
    const r = k === 0 ? 0 : 16 + (TACTICS.search - 16) * Math.sqrt((k - 1 + rng.next()) / (N - 1));
    const a = nav.nearestWalkable(self.x + Math.cos(ang) * r, self.y + Math.sin(ang) * r, 2);
    if (a < 0) continue;
    const x = nav.worldX(a);
    const y = nav.worldY(a);
    if (home && Math.hypot(x - home.x, y - home.y) > leash) continue;
    if (ctx.map.levelAt(x, y) !== level) continue;
    if (zones && !zones.has(ctx.map.zoneAtWorld(x, y)?.kind ?? '')) continue;
    // ВС не прячется внутри здания, где засел вооружённый (его держит оцепление, входит только группа реагирования).
    if (self.faction === 'cp' && ctx.response?.forbids(x, y)) continue;
    const dT = Math.hypot(threat.x - x, threat.y - y);
    // Живой бой: смена места — подальше от прежнего.
    if (avoid && Math.hypot(x - avoid.x, y - avoid.y) < PLAYERLIKE.move.away) continue;
    // К врагу вплотную и мимо него не бежим.
    if (dT < 60 || dT < now - (fallback ? 0 : TACTICS.search * 0.6)) continue;
    if (crowded(self, ctx, x, y)) continue;
    // Под огнём (ИИ в бою) дальняя перебежка дороже.
    let score = -Math.hypot(x - self.x, y - self.y) / (underFire ? AI_COMBAT.cover.fireDist : 25) - Math.abs(dT - ideal) / 90 + rng.range(0, 0.6);
    // Надломлен (TEAMWORK.shaken): подальше от врага.
    if (fallback) score += ((dT - now) / 60) * TEAMWORK.shaken.fallBias;
    let block = false;
    if (lineOfSight(ctx.map, x, y, threat.x, threat.y)) {
      if (dT > reach || !blockToward(ctx, x, y, threat.x, threat.y)) continue;
      score += 6;
      block = true;
    } else if (hiddenEdge(ctx, threat, x, y, self.radius)) continue;
    else score += 8;
    probes.push({ a, x, y, score, block });
  }
  probes.sort((p, q) => q.score - p.score);
  let best: CoverSpot | null = null;
  let bestScore = -Infinity;
  for (const p of probes) {
    // Остальные хуже даже без штрафов — искать дальше незачем.
    if (p.score <= bestScore) break;
    let score = p.score;
    let spot: CoverSpot;
    if (p.block) spot = { hide: p.a, peek: p.a, kind: 'block' };
    else {
      const peek = peekFrom(ctx, p.x, p.y, threat, reach);
      if (peek < 0) continue;
      if (self.faction === 'cp' && ctx.response?.forbids(ctx.nav.worldX(peek), ctx.nav.worldY(peek))) continue;
      spot = { hide: p.a, peek, kind: 'corner' };
    }
    // ИИ в бою: место видят другие враги (и блок не между ними) — хуже.
    if (others.length) score -= exposedTo(ctx, p.x, p.y, others) * AI_COMBAT.cover.exposed;
    // Живой бой: перебежка на новое место на виду у врага — хуже.
    if (avoid) for (const k of [0.3, 0.55, 0.8]) if (lineOfSight(ctx.map, threat.x, threat.y, self.x + (p.x - self.x) * k, self.y + (p.y - self.y) * k)) score -= PLAYERLIKE.move.seen;
    if (score > bestScore) {
      bestScore = score;
      best = spot;
    }
  }
  probes.length = 0;
  return best;
}

/** Сколько из others видят точку (x, y), и бетонный блок (бруствер) не между ними. */
export function exposedTo(ctx: AiContext, x: number, y: number, others: readonly Vec2[]): number {
  let n = 0;
  for (const o of others) if (lineOfSight(ctx.map, o.x, o.y, x, y) && !blockToward(ctx, x, y, o.x, o.y)) n++;
  return n;
}

/**
 * Враги на виду у self ближе reach (кроме цели), не больше AI_COMBAT.cover.othersMax — от них тоже прятаться
 * (ИИ в бою). Пишет в out.
 */
export function foesInSight(self: Character, ctx: AiContext, reach: number, except: Character | null, out: Vec2[]): Vec2[] {
  out.length = 0;
  const combat = ctx.combat;
  for (const o of ctx.entities.near(self.x, self.y, reach, near)) {
    if (o === self || o === except || !o.fit || o.surrendering) continue;
    if (!combat.threat(self, o) && !combat.threat(o, self)) continue;
    if (Math.hypot(o.x - self.x, o.y - self.y) > reach || !lineOfSight(ctx.map, self.x, self.y, o.x, o.y)) continue;
    out.push({ x: o.x, y: o.y });
    if (out.length >= AI_COMBAT.cover.othersMax) break;
  }
  return out;
}

/** Точка в 40–80 px от себя, которую не видно с угрозы (оттащить раненого). */
function safeSpot(self: Character, ctx: AiContext, threat: Vec2): Vec2 | null {
  const nav = ctx.nav;
  let best: Vec2 | null = null;
  let bestD = -1;
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    const r = 40 + (k % 3) * 20;
    const i = nav.nearestWalkable(self.x + Math.cos(a) * r, self.y + Math.sin(a) * r, 1);
    if (i < 0) continue;
    const x = nav.worldX(i);
    const y = nav.worldY(i);
    if (lineOfSight(ctx.map, threat.x, threat.y, x, y) || !lineOfSight(ctx.map, self.x, self.y, x, y)) continue;
    const d = Math.hypot(threat.x - x, threat.y - y);
    if (d > bestD) {
      bestD = d;
      best = { x, y };
    }
  }
  return best;
}

/**
 * Куда оттащить раненого под огнём (DOWNED.fire): место, которого не видит стрелок threats[0] (и лучше — остальные), —
 * ближе, не к стрелку; раненый остаётся в DOWNED.dragDist px позади, лучше — тоже скрыт. null — некуда.
 */
function dragSpot(self: Character, ctx: AiContext, threats: readonly Vec2[]): Vec2 | null {
  const { nav, map } = ctx;
  const F = DOWNED.fire;
  const hidden = (x: number, y: number, t: Vec2) => !lineOfSight(map, t.x, t.y, x, y);
  const foe = threats[0];
  const now = Math.hypot(foe.x - self.x, foe.y - self.y);
  let best: Vec2 | null = null;
  let bestCost = Infinity;
  for (const r of F.drag) {
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const i = nav.nearestWalkable(self.x + Math.cos(a) * r, self.y + Math.sin(a) * r, 1);
      if (i < 0) continue;
      const x = nav.worldX(i);
      const y = nav.worldY(i);
      const d = Math.hypot(x - self.x, y - self.y);
      let cost = d + Math.max(0, now - Math.hypot(foe.x - x, foe.y - y));
      // Ближе — раненый на верёвке так и остался бы на углу.
      if (d < DOWNED.dragDist * 2 || cost >= bestCost || !hidden(x, y, foe) || !lineOfSight(map, self.x, self.y, x, y)) continue;
      // Раненый остановится позади (и спасатель — чуть не дойдя).
      const back = (DOWNED.dragDist + DRAG_STOP) / d;
      const bx = x - (x - self.x) * back;
      const by = y - (y - self.y) * back;
      for (const t of threats) if (!hidden(x, y, t) || !hidden(bx, by, t)) cost += F.seen;
      if (cost < bestCost) {
        bestCost = cost;
        best = { x, y };
      }
    }
  }
  return best;
}

/**
 * Куда отойти от угрозы, чтобы она тебя не видела (раненый ВС, бой без укрытия, бегство сломленного): из 16 направлений
 * на 3 радиусах в rMin…rMax px — точка того же уровня (и в zones), не на виду у угрозы, не ближе к ней, чем сейчас;
 * лучше — дальше от угрозы и ближе к себе (toward — и ближе к своим). Без случайности. null — некуда.
 */
export function retreatSpot(self: Character, ctx: AiContext, threat: Vec2, rMin: number, rMax: number, zones: ReadonlySet<string> | null = null, toward: Vec2 | null = null): Vec2 | null {
  const nav = ctx.nav;
  const level = ctx.map.levelAt(self.x, self.y);
  const now = Math.hypot(threat.x - self.x, threat.y - self.y);
  let best: Vec2 | null = null;
  let bestScore = -Infinity;
  for (let k = 0; k < 48; k++) {
    const a = ((k % 16) / 16) * Math.PI * 2;
    const r = rMin + ((rMax - rMin) * Math.floor(k / 16)) / 2;
    const i = nav.nearestWalkable(self.x + Math.cos(a) * r, self.y + Math.sin(a) * r, 1);
    if (i < 0) continue;
    const x = nav.worldX(i);
    const y = nav.worldY(i);
    if (ctx.map.levelAt(x, y) !== level) continue;
    if (zones && !zones.has(ctx.map.zoneAtWorld(x, y)?.kind ?? '')) continue;
    const dT = Math.hypot(threat.x - x, threat.y - y);
    if (dT < now - 20 || lineOfSight(ctx.map, threat.x, threat.y, x, y)) continue;
    let score = dT * 0.5 - Math.hypot(x - self.x, y - self.y);
    // Осторожный бой: лучше — ближе к своим.
    if (toward) score -= Math.hypot(toward.x - x, toward.y - y) * CAREFUL.fight.friendBias;
    if (score > bestScore) {
      bestScore = score;
      best = { x, y };
    }
  }
  return best;
}

/**
 * Укрытия нет (findCover ничего не дал) — шаг в тень: ближайшее место, которого угроза не видит, — на кольцах
 * TACTICS.duck.radii px (сперва ближнее), в шаге по прямой (его видно отсюда: за угол, за край дома, а не через квартал), того
 * же уровня (и в zones), в поводке от home, не ближе к угрозе больше чем на duck.closer px, не у своих; ВС — не в доме, где
 * засел вооружённый. Уже в тени — здесь же. -1 — некуда (открытая площадь).
 */
export function shadowSpot(self: Character, ctx: AiContext, threat: Vec2, home: Vec2 | null, leash: number, zones: ReadonlySet<string> | null = null): number {
  const nav = ctx.nav;
  if (!canSeeCircle(ctx.map, threat.x, threat.y, self.x, self.y, self.radius + TACTICS.hideMargin)) return nav.nearestWalkable(self.x, self.y, 1);
  const level = ctx.map.levelAt(self.x, self.y);
  const now = Math.hypot(threat.x - self.x, threat.y - self.y);
  const base = Math.atan2(self.y - threat.y, self.x - threat.x);
  for (const r of TACTICS.duck.radii) {
    let best = -1;
    let bestD = -Infinity;
    for (let k = 0; k < 16; k++) {
      const a = base + (k / 16) * Math.PI * 2;
      const i = nav.nearestWalkable(self.x + Math.cos(a) * r, self.y + Math.sin(a) * r, 1);
      if (i < 0) continue;
      const x = nav.worldX(i);
      const y = nav.worldY(i);
      if (ctx.map.levelAt(x, y) !== level) continue;
      if (home && Math.hypot(x - home.x, y - home.y) > leash) continue;
      if (zones && !zones.has(ctx.map.zoneAtWorld(x, y)?.kind ?? '')) continue;
      if (self.faction === 'cp' && ctx.response?.forbids(x, y)) continue;
      const dT = Math.hypot(threat.x - x, threat.y - y);
      if (dT < now - TACTICS.duck.closer || dT < 60) continue;
      if (canSeeCircle(ctx.map, threat.x, threat.y, x, y, self.radius + TACTICS.hideMargin) || !lineOfSight(ctx.map, self.x, self.y, x, y)) continue;
      if (crowded(self, ctx, x, y)) continue;
      if (dT > bestD) {
        bestD = dT;
        best = i;
      }
    }
    if (best >= 0) return best;
  }
  return -1;
}

/** Бой в городе (не у КПП, не в пустоши и не за стеной): там боец без укрытия уходит в тень (shadowSpot). */
function cityFight(ctx: AiContext, self: Character): boolean {
  if (ctx.map.levelAt(self.x, self.y) !== 'city') return false;
  const k = ctx.map.zoneAtWorld(self.x, self.y)?.kind;
  return k !== 'checkpoint' && k !== 'outlands' && k !== 'wasteland';
}

/**
 * Спрятаться негде (открытая площадь) — просто прочь от угрозы на r px: прямо от неё или чуть вбок (до ±85°), точка
 * того же уровня (и в zones), заметно дальше от угрозы, чем сейчас. null — некуда (тупик).
 */
export function awaySpot(self: Character, ctx: AiContext, threat: Vec2, r: number, zones: ReadonlySet<string> | null = null): Vec2 | null {
  const nav = ctx.nav;
  const level = ctx.map.levelAt(self.x, self.y);
  const now = Math.hypot(threat.x - self.x, threat.y - self.y);
  const base = Math.atan2(self.y - threat.y, self.x - threat.x);
  for (const off of [0, 0.5, -0.5, 1, -1, 1.5, -1.5]) {
    for (const k of [1, 0.6]) {
      const i = nav.nearestWalkable(self.x + Math.cos(base + off) * r * k, self.y + Math.sin(base + off) * r * k, 2);
      if (i < 0) continue;
      const x = nav.worldX(i);
      const y = nav.worldY(i);
      if (ctx.map.levelAt(x, y) !== level) continue;
      if (zones && !zones.has(ctx.map.zoneAtWorld(x, y)?.kind ?? '')) continue;
      if (Math.hypot(threat.x - x, threat.y - y) < now + r * k * 0.5) continue;
      return { x, y };
    }
  }
  return null;
}

/** Место обхода: якорь, свой блок к врагу, координаты. */
export interface FlankSpot {
  a: number;
  cover: boolean;
  x: number;
  y: number;
}

/**
 * Место, откуда обойти засевшего врага t (TEAMWORK.flank): сбоку от линии «враг — боец» на angle°, на range × ideal
 * от врага (ideal — 0,7 дальности ствола, не больше 260 px), не дальше maxRun от себя, того же уровня (и в zones), не у
 * своих. Оттуда враг виден, и его укрытие (блок, бруствер) не на линии огня. Лучше — ближе к себе и со своим блоком к
 * врагу. null — нет такого.
 */
export function findFlank(self: Character, ctx: AiContext, t: Vec2, reach: number, zones: ReadonlySet<string> | null = null): FlankSpot | null {
  const F = TEAMWORK.flank;
  const nav = ctx.nav;
  const rng = ctx.rng;
  const level = ctx.map.levelAt(self.x, self.y);
  const base = Math.atan2(self.y - t.y, self.x - t.x);
  const ideal = Math.min(reach * 0.7, 260);
  let best: FlankSpot | null = null;
  let bestScore = -Infinity;
  for (let k = 0; k < F.samples; k++) {
    const side = k % 2 ? 1 : -1;
    const ang = base + side * rng.range(F.angle[0], F.angle[1]) * DEG;
    const r = ideal * rng.range(F.range[0], F.range[1]);
    const a = nav.nearestWalkable(t.x + Math.cos(ang) * r, t.y + Math.sin(ang) * r, 2);
    if (a < 0) continue;
    const x = nav.worldX(a);
    const y = nav.worldY(a);
    const run = Math.hypot(x - self.x, y - self.y);
    if (run > F.maxRun || run < 40) continue;
    if (ctx.map.levelAt(x, y) !== level) continue;
    if (zones && !zones.has(ctx.map.zoneAtWorld(x, y)?.kind ?? '')) continue;
    if (self.faction === 'cp' && ctx.response?.forbids(x, y)) continue;
    const dT = Math.hypot(t.x - x, t.y - y);
    if (dT < 60 || dT > reach) continue;
    if (!lineOfSight(ctx.map, x, y, t.x, t.y) || blockToward(ctx, t.x, t.y, x, y)) continue;
    if (crowded(self, ctx, x, y)) continue;
    const cover = blockToward(ctx, x, y, t.x, t.y);
    const score = -run / 40 + (cover ? 4 : 0) + rng.range(0, 1);
    if (score > bestScore) {
      bestScore = score;
      best = { a, cover, x, y };
    }
  }
  return best;
}

/** Бой на ходу (skirmish): когда следующий шаг, куда идёт сейчас, в какую сторону вбок шёл прошлый раз. */
export interface Skirmish {
  next: number;
  to: Vec2 | null;
  side: number;
}

export function newSkirmish(): Skirmish {
  return { next: 0, to: null, side: 1 };
}

/**
 * Бой на ходу (бандит без укрытия, RESPONSE.bandit): каждые step с — шаг вбок поперёк линии огня (по очереди в стороны),
 * с коротким стволом дальше rushAt × прицельной дальности — рывок к цели; ранили — сразу вбок. Стреляет Gunner (на ходу
 * хуже, но в такого труднее попасть). true — шаг задан.
 */
export function skirmish(self: Character, ctx: AiContext, gunner: Gunner, mover: Mover, st: Skirmish, dt: number): boolean {
  const B = RESPONSE.bandit;
  const t = gunner.target;
  if (!t || !t.alive || t.downed) return false;
  const now = ctx.combat.now;
  void dt;
  if (st.to && (Math.hypot(st.to.x - self.x, st.to.y - self.y) < 10 || mover.status === 'failed' || mover.status === 'arrived')) st.to = null;
  const hurt = now - self.lastHurt < 0.4;
  if (st.to && !hurt) return true;
  if (now < st.next && !hurt) return false;
  st.next = now + ctx.rng.range(B.step[0], B.step[1]);
  const nav = ctx.nav;
  const w = ctx.combat.weaponOf(self);
  const d = Math.hypot(t.x - self.x, t.y - self.y);
  const ux = (t.x - self.x) / Math.max(1, d);
  const uy = (t.y - self.y) / Math.max(1, d);
  let tx: number;
  let ty: number;
  if (w && w.mode !== 'melee' && w.effectiveRange < 160 && d > w.effectiveRange * B.rushAt && !hurt) {
    // Обрез, револьвер — рывок вперёд наискось.
    const step = Math.min(d - w.effectiveRange * 0.5, 90);
    st.side = -st.side;
    tx = self.x + ux * step - uy * st.side * 26;
    ty = self.y + uy * step + ux * st.side * 26;
  } else {
    st.side = -st.side;
    const side = ctx.rng.range(B.side[0], B.side[1]) * st.side;
    tx = self.x - uy * side;
    ty = self.y + ux * side;
  }
  const a = nav.nearestWalkable(tx, ty, 1);
  if (a < 0 || ctx.map.levelAt(nav.worldX(a), nav.worldY(a)) !== ctx.map.levelAt(self.x, self.y)) return false;
  st.to = { x: nav.worldX(a), y: nav.worldY(a) };
  mover.speed = CHARACTER.runSpeed * B.speed;
  mover.goTo(self, ctx, a);
  return true;
}

/** Бандит в бою (RESPONSE.bandit): тактика укрытий (любой стороны), бой на ходу, место начала боя. */
export interface BanditFight {
  tactics: Tactician;
  skirm: Skirmish;
  home: Vec2 | null;
}

export function newBanditFight(): BanditFight {
  const tactics = new Tactician();
  tactics.anyFaction = true;
  return { tactics, skirm: newSkirmish(), home: null };
}

/** Бандит в бою: из укрытия (не дальше RESPONSE.bandit.leash от места начала боя), укрытия нет — на ходу. true — движение задано. */
export function banditFight(self: Character, ctx: AiContext, gunner: Gunner, mover: Mover, bf: BanditFight, dt: number): boolean {
  if (!bf.home) bf.home = { x: self.x, y: self.y };
  if (bf.tactics.fight(self, ctx, gunner, mover, dt, bf.home, RESPONSE.bandit.leash)) return true;
  return skirmish(self, ctx, gunner, mover, bf.skirm, dt);
}

/** Бой кончился — сбросить. */
export function endBanditFight(self: Character, bf: BanditFight): void {
  bf.home = null;
  bf.skirm.to = null;
  bf.tactics.reset(self);
}

// ————— Колонна штурмовой группы —————

interface Trail {
  xs: Float32Array;
  ys: Float32Array;
  n: number;
  head: number;
}
const trails = new WeakMap<Character, Trail>();

/** След ведущего: крошка, как только он ушёл от последней дальше TACTICS.stack.crumb. */
function trailOf(c: Character): Trail {
  const N = TACTICS.stack.crumbs;
  let t = trails.get(c);
  if (!t) {
    t = { xs: new Float32Array(N), ys: new Float32Array(N), n: 0, head: 0 };
    trails.set(c, t);
  }
  const last = (t.head - 1 + N) % N;
  if (t.n === 0 || Math.hypot(c.x - t.xs[last], c.y - t.ys[last]) >= TACTICS.stack.crumb) {
    t.xs[t.head] = c.x;
    t.ys[t.head] = c.y;
    t.head = (t.head + 1) % N;
    t.n = Math.min(N, t.n + 1);
  }
  return t;
}

/**
 * Место k-го в колонне: на k × gap назад по следу ведущего (след короче — дальше от ведущего
 * в сторону идущего, чтобы не толпиться у спины). ahead — точка на столько px впереди этого места по следу.
 */
export function columnSpot(leader: Character, k: number, self: Character, out: Vec2 = tmp, ahead = 0): Vec2 {
  const N = TACTICS.stack.crumbs;
  const t = trailOf(leader);
  let need = Math.max(0, k * TACTICS.stack.gap - ahead);
  let px = leader.x;
  let py = leader.y;
  for (let i = 0; i < t.n; i++) {
    const idx = (t.head - 1 - i + N * 2) % N;
    const x = t.xs[idx];
    const y = t.ys[idx];
    const seg = Math.hypot(x - px, y - py);
    if (seg >= need && seg > 0) {
      out.x = px + ((x - px) * need) / seg;
      out.y = py + ((y - py) * need) / seg;
      return out;
    }
    need -= seg;
    px = x;
    py = y;
  }
  const d = Math.hypot(self.x - px, self.y - py) || 1;
  const f = Math.min(1, need / d);
  out.x = px + (self.x - px) * f;
  out.y = py + (self.y - py) * f;
  return out;
}

const carrot: Vec2 = { x: 0, y: 0 };

/**
 * Идти k-м в колонне за ведущим: темп — как у него, отстал — догоняет (не быстрее maxSpeed). Идёт на точку впереди своего
 * места по следу, а место держит темпом: не «дошёл — встал — догоняет». true — ещё идёт.
 */
export function followColumn(self: Character, ctx: AiContext, mover: Mover, leader: Character, k: number, dt: number, st: FollowState, maxSpeed: number = CHARACTER.runSpeed * 0.9): boolean {
  const F = AI.follow;
  const lead = leadPace(leader, st, dt);
  const p = columnSpot(leader, k, self);
  const px = p.x;
  const py = p.y;
  const d = Math.hypot(px - self.x, py - self.y);
  // Рядом со своим местом — смотреть вперёд по следу (ведущий идёт); издалека и к стоящему — к самому месту.
  const ahead = lead > F.still ? Math.min(F.look, k * TACTICS.stack.gap - 8) * clamp(1.5 - d / 40, 0, 1) : 0;
  let lag = d;
  if (ahead > 1) {
    const c = columnSpot(leader, k, self, carrot, ahead);
    const ux = c.x - px;
    const uy = c.y - py;
    const l = Math.hypot(ux, uy);
    // Забежал вперёд своего места — отставание отрицательное.
    if (l > 1 && d < 40) lag = ((px - self.x) * ux + (py - self.y) * uy) / l;
  } else {
    carrot.x = px;
    carrot.y = py;
  }
  if (!keepsGoing(st, lag, lead)) {
    if (mover.status !== 'idle') mover.stop();
    return false;
  }
  mover.speed = followPace(lead, lag, maxSpeed);
  mover.track(self, ctx, carrot.x, carrot.y, dt, 0.45, leader);
  return true;
}

/** Колонна стоит: k-й смотрит в свой сектор (нечётные — влево от хода, чётные — вправо, замыкающий — назад). */
export function watchSector(self: Character, leader: Character, k: number, last: boolean, dt: number): void {
  const heading = Math.hypot(leader.gaitVx, leader.gaitVy) > 5 ? Math.atan2(leader.gaitVy, leader.gaitVx) : leader.facing;
  const off = last && k > 1 ? Math.PI : k % 2 ? -0.75 : 0.75;
  turnTowards(self, heading + off, dt, 5);
}

// ————— Бой из укрытия и помощь раненым —————

/**
 * Тактика бойца (один на мозг): бой из-за угла (сидит за стеной — выглядывает на очередь — назад;
 * прижали — сидит дольше, перезаряжается за стеной), из-за бетонного блока (присев; врага не видно
 * — огонь на подавление по месту, где его видели), помощь своим тяжелораненым (оттащить из-под огня,
 * перевязать и поднять), задержание лежащего врага (ВС).
 */
export class Tactician {
  mode: 'none' | 'move' | 'hide' | 'peek' | 'back' | 'hold' | 'strafe' | 'check' | 'flank' | 'flanked' | 'rout' = 'none';
  /** Держит пост (бой на поводке поста TACTICS.postLeash): мораль тает медленнее, сломленный не бежит (Morale, fight). */
  onPost = false;
  /** ИИ в бою: другие враги на виду (кроме цели) и сколько из них видели место при выборе (стало больше — засвечено). */
  private readonly others: Vec2[] = [];
  private spotSeen = 0;
  /** Тактика и не у ВС, Легиона, армии (бойцы банд — RESPONSE.bandit): углы и укрытия для любой стороны. */
  anyFaction = false;
  private spot: CoverSpot | null = null;
  private timer = 0;
  private rethink = 0;
  private recheck = 0;
  private fails = 0;
  private threat: Vec2 = { x: 0, y: 0 };
  private hasThreat = false;
  private suppressIn = 0;
  private suppressLeft = 0;
  private suppressAt: Vec2 | null = null;
  /** Помощь раненому: кого, пора ли искать снова, куда тащить и до какого времени. */
  private patient: Character | null = null;
  private rescueScan = 0;
  private repath = 0;
  private dragTo: Vec2 | null = null;
  private dragUntil = 0;
  private dragged = false;
  /** Своих спасает и под огнём (DOWNED.fire); дым для этого раненого уже решён; когда снова просить прикрыть. */
  private underFire = false;
  private smoked = false;
  private aidCoverAt = 0;
  /** Застрял по дороге к раненому (ближе не становится DOWNED.stuck с) — отпустил его; этого какое-то время не берёт. */
  private nearest = 0;
  private nearestAt = 0;
  private skip: Character | null = null;
  private skipUntil = 0;
  /** ВС: кого задерживает (лежащего врага). */
  private arrestee: Character | null = null;
  private arrestScan = 0;
  /** ИИ отряда (TEAMWORK): прикрыть огнём точку до времени (просьба своего — Teamwork.askCover). */
  private coverAt: Vec2 | null = null;
  private coverUntil = 0;
  /** Враг засел — сколько секунд; о ком уже крикнул «засел». */
  private stall = 0;
  private stallCalled: Character | null = null;
  /** Обход: куда (якорь), за своим ли блоком, кого, до какого времени бежать, когда ранили до обхода. */
  private flankTo = -1;
  private flankCover = false;
  private flankTarget: Character | null = null;
  private flankUntil = 0;
  private flankHurt = 0;
  /** Бегство сломленного: куда, когда пересмотреть. */
  private routTo: Vec2 | null = null;
  private routCheck = 0;
  /** Надломлен — укрытие уже пересмотрено «подальше». */
  private fellBack = false;
  /**
   * Живой бой (PLAYERLIKE): ноги (распик, стрейф); с кем бьётся; сколько ещё распиков с этого места; пора сменить место;
   * только что дразнил; когда пошёл назад за угол; до какого времени сидит за блоком; шаг вдоль блока; какое место
   * контакта уже проверил (Gunner.lastSeenAt.t).
   */
  private readonly feet = new Footwork();
  private foe: Character | null = null;
  private peeks = 0;
  private leave = false;
  private again = false;
  private backAt = 0;
  private stayUntil = 0;
  private shiftAt = 0;
  private shiftTo: Vec2 | null = null;
  private checked = -1e9;
  private cutAt = 0;
  private empty = false;
  /**
   * Осторожный бой (CAREFUL): тыловой (патрульный, рекрут — в открытый бой не лезет, наступать не идёт); в звене (наступать решает
   * звено, а не боец); обстановка на этот тик; отходит к своим (а не сломлен) и где теперь его место; когда снова звать подмогу;
   * когда пошёл к раненому.
   */
  rear = false;
  led = false;
  /** Тыловой на посту оцепления (стоит ближе) и дежурный КПП (с поста уходит, если враг подошёл) — RearLine. */
  cordon = false;
  gate = false;
  private danger: 0 | 1 | 2 = 0;
  private push = true;
  private leaving = false;
  private newHome: Vec2 | null = null;
  private nextCall = 0;
  private aidFrom = 0;
  private aidCheck = 0;
  /** Уходит из виду (укрытия рядом нет): куда, до какого времени, когда снова. */
  private slipTo: Vec2 | null = null;
  private slipUntil = 0;
  private slipCool = 0;

  get label(): string {
    if (this.patient) return 'помощь раненому';
    if (this.arrestee) return 'задержание раненого';
    if (this.spot?.kind === 'duck' && (this.mode === 'move' || this.mode === 'hide')) return this.mode === 'move' ? 'уходит с линии огня' : 'в тени';
    if (this.mode === 'back') return 'назад за угол';
    return { none: '', move: 'в укрытие', hide: 'за углом', peek: 'выглядывает', hold: 'за блоком', strafe: 'бьётся на ходу', check: 'проверяет угол', flank: 'обходит с фланга', flanked: 'на фланге', rout: this.leaving ? 'отходит к своим' : 'бежит' }[this.mode];
  }

  /** Сбросить бой из укрытия (цель пропала, мозг сменил занятие). */
  reset(self: Character): void {
    this.releaseFlank(self, true);
    this.mode = 'none';
    this.spot = null;
    this.fails = 0;
    this.hasThreat = false;
    this.onPost = false;
    this.routTo = null;
    this.leaving = false;
    this.newHome = null;
    this.danger = 0;
    this.stall = 0;
    this.coverUntil = 0;
    this.foe = null;
    this.leave = this.again = this.empty = this.feet.prepared = false;
    this.shiftTo = null;
    claims.delete(self);
  }

  /** Живой бой: свой выходит на ту же цель — выйти вместе (PLAYERLIKE.together). */
  joinPeek(foe: Character, delay: number): void {
    if (this.mode === 'hide' && this.spot?.kind === 'corner' && this.foe === foe) this.timer = Math.min(this.timer, delay);
  }

  /**
   * Прикрыть огнём точку at до времени until (свой просит — Teamwork.askCover): сидящий за углом сразу выглядывает и
   * держится на виду, за блоком — очереди туда без паузы.
   */
  coverFire(at: Vec2, until: number): void {
    this.coverAt = { x: at.x, y: at.y };
    this.coverUntil = until;
    this.suppressIn = 0;
    if (this.mode === 'hide') this.timer = 0;
  }

  /** Прикрыть своего («прикройте!»): сидящий за углом сразу выглядывает на очередь. true — прикрывает. */
  coverNow(): boolean {
    if (this.mode !== 'hide') return false;
    this.timer = 0;
    return true;
  }

  /** Смотреть в сторону угрозы, если своей цели на виду нет. false — решает мозг. */
  face(self: Character, dt: number): boolean {
    if (this.mode === 'none' || !this.hasThreat) return false;
    faceTowards(self, this.threat.x, this.threat.y, dt);
    return true;
  }

  /** Угроза: цель (на виду — где стоит, пропала — где видели) или недавнее место контакта. */
  private threatOf(ctx: AiContext, gunner: Gunner): Vec2 | null {
    const t = gunner.target;
    const seen = gunner.lastSeenAt;
    const now = ctx.combat.now;
    if (t && t.alive && !t.downed) return now - seen.t < 0.5 ? t : seen;
    return now - seen.t < TACTICS.memory ? seen : null;
  }

  /** Место засвечено: из-за угла видно врага, у блока — блок больше не между нами. */
  private compromised(ctx: AiContext, threat: Vec2): boolean {
    const sp = this.spot;
    if (!sp) return true;
    const x = ctx.nav.worldX(sp.hide);
    const y = ctx.nav.worldY(sp.hide);
    // ИИ в бою: место видит больше других врагов, чем при выборе (зашли сбоку).
    if (ctx.combat.aiCombat && exposedTo(ctx, x, y, this.others) > this.spotSeen) return true;
    if (sp.kind === 'corner') return lineOfSight(ctx.map, x, y, threat.x, threat.y) || !lineOfSight(ctx.map, ctx.nav.worldX(sp.peek), ctx.nav.worldY(sp.peek), threat.x, threat.y);
    if (sp.kind === 'duck') return lineOfSight(ctx.map, x, y, threat.x, threat.y);
    return lineOfSight(ctx.map, x, y, threat.x, threat.y) && !blockToward(ctx, x, y, threat.x, threat.y);
  }

  /**
   * Бой из укрытия. home/leash — не отходить от своей точки (пост, цель похода); zones — укрытия
   * только в этих зонах (у КПП — не уходить на тропу). Возвращает true, если движение задано здесь
   * (мозгу mover не трогать); false — укрытия нет, пусть стоит и стреляет.
   */
  fight(
    self: Character,
    ctx: AiContext,
    gunner: Gunner,
    mover: Mover,
    dt: number,
    home: Vec2 | null = null,
    leash: number = TACTICS.leash,
    zones: ReadonlySet<string> | null = null,
  ): boolean {
    if (!this.anyFaction && !TACTICS.factions.includes(self.faction)) return false;
    const combat = ctx.combat;
    const threat = this.threatOf(ctx, gunner);
    if (!threat) {
      if (this.mode !== 'none') this.reset(self);
      return false;
    }
    this.threat.x = threat.x;
    this.threat.y = threat.y;
    this.hasThreat = true;
    gunner.memory = TACTICS.memory;
    // ИИ отряда (TEAMWORK): сломлен — бежит (на посту — не бежит, а вжимается в укрытие, как надломленный); реплики по
    // врагу; обход засевшего с фланга.
    const team = ctx.morale.enabled && !self.isPlayer;
    this.onPost = !!home && leash <= TACTICS.postLeash;
    // Осторожный бой (CAREFUL): врагов намного больше — отходит к своим и ждёт там; отошёл — теперь это его место.
    this.assess(self, ctx);
    if (this.newHome && (!this.onPost || this.gate)) home = this.newHome;
    const flees = team && self.moraleState === 2 && !this.onPost;
    if (flees || this.danger === 2) {
      this.leaving = !flees;
      if (!flees && (!this.onPost || this.gate)) {
        this.newHome ??= { x: self.x, y: self.y };
        this.newHome.x = self.x;
        this.newHome.y = self.y;
      }
      return this.rout(self, ctx, mover, dt, threat, zones, combat.now - gunner.lastSeenAt.t < 0.3);
    }
    if (this.mode === 'rout' && !team) {
      this.mode = 'none';
      this.routTo = null;
      this.rethink = 0;
    }
    if (team) {
      if (this.mode === 'rout') {
        this.mode = 'none';
        this.routTo = null;
        this.rethink = 0;
      }
      this.calls(self, ctx, gunner);
      const f = this.flanking(self, ctx, gunner, mover, dt, zones);
      if (f !== null) return f;
    }
    const shaken = (team && self.moraleState >= 1) || this.danger > 0;
    // Живой бой (PLAYERLIKE): распики, стрейф, смена места.
    const live = combat.playerlike && !self.isPlayer;
    const rush = live && !shaken ? styleOf(self).rush : 1;
    const unseen = combat.now - gunner.lastSeenAt.t;
    this.foe = gunner.target;
    if (live) {
      gunner.ready = this.mode === 'peek' || this.mode === 'back' || this.mode === 'strafe' || this.mode === 'check' || this.mode === 'hold' || this.feet.prepared;
      // Враг вплотную и на виду — не бежит к укрытию спиной, бьётся на ходу.
      if (unseen < 0.1 && !self.trench && this.mode !== 'peek' && this.mode !== 'back' && Math.hypot(threat.x - self.x, threat.y - self.y) < PLAYERLIKE.strafe.near) {
        this.spot = null;
        this.rethink = 0.6;
        claims.delete(self);
        return this.open(self, ctx, gunner, mover, dt, threat, home, leash);
      }
      // Идёт проверять углы — пока врага не видно и не прижали, укрытия не ищет.
      if (this.mode === 'check' && unseen > 0.3 && self.suppress < SUPPRESS.pinned && self.lastHurt < combat.now - 0.5 && this.advance(self, ctx, gunner, mover, threat, home, leash)) return true;
    }
    this.rethink -= dt;
    this.recheck -= dt;
    const nav = ctx.nav;
    const reach = combat.reach(self) || 200;
    let need = !this.spot && this.rethink <= 0;
    // Засветил место распиками или засиделся за блоком — другое (нет другого — остаётся).
    let avoid: Vec2 | null = null;
    const old = this.spot;
    if (live && old && this.leave && (this.mode === 'hide' || this.mode === 'hold')) {
      this.leave = false;
      need = true;
      avoid = { x: nav.worldX(old.hide), y: nav.worldY(old.hide) };
    }
    // ИИ в бою (AI_COMBAT.cover): другие враги на виду — при выборе и проверке места; под огнём — укрытие поближе.
    const smart = combat.aiCombat && !self.isPlayer;
    if (smart && (need || (this.spot && this.recheck <= 0) || (shaken && !this.fellBack))) foesInSight(self, ctx, reach + AI_COMBAT.cover.othersExtra, gunner.target, this.others);
    else if (!smart) this.others.length = 0;
    const underFire = smart && (combat.now - gunner.lastSeenAt.t < 0.5 || self.suppress > AI_COMBAT.cover.fireSuppress);
    if (this.spot && this.recheck <= 0) {
      this.recheck = TACTICS.exposedRecheck;
      if (this.rethink <= 0 && this.compromised(ctx, threat)) need = true;
    }
    // Надломился — сразу укрытие подальше (один раз, пока надломлен).
    if (shaken && !this.fellBack) {
      this.fellBack = true;
      need = true;
    } else if (!shaken) this.fellBack = false;
    if (need) {
      this.rethink = TACTICS.rethink;
      const reachLeash = shaken ? leash * 1.5 : leash;
      let spot = findCover(self, ctx, threat, home, reachLeash, reach, zones, shaken, this.others, underFire, rush, avoid);
      if (!spot && avoid) spot = old;
      this.feet.prepared = false;
      this.shiftTo = null;
      if (live) {
        const [a, b] = PLAYERLIKE.hide.same;
        this.peeks = Math.max(1, Math.round(ctx.rng.range(a, b) * styleOf(self).same));
        this.stayUntil = combat.now + ctx.rng.range(PLAYERLIKE.move.stay[0], PLAYERLIKE.move.stay[1]) * styleOf(self).hide;
      }
      // Укрытия нет — не стоять посреди улицы: шаг в тень, оттуда — искать угол снова (на посту — стоит на посту; у КПП и в
      // пустоши — позиционная война со своим балансом, там как прежде).
      if (!spot && !this.onPost && cityFight(ctx, self)) {
        const a = shadowSpot(self, ctx, threat, home, reachLeash, zones);
        if (a >= 0) spot = { hide: a, peek: a, kind: 'duck' };
      }
      if (!spot) {
        this.spot = null;
        claims.delete(self);
        if (live) return this.open(self, ctx, gunner, mover, dt, threat, home, leash);
        this.mode = 'none';
        return false;
      }
      this.spot = spot;
      this.mode = 'move';
      this.fails = 0;
      const sx = nav.worldX(spot.hide);
      const sy = nav.worldY(spot.hide);
      claims.set(self, { x: sx, y: sy });
      mover.goTo(self, ctx, spot.hide);
      this.spotSeen = smart ? exposedTo(ctx, sx, sy, this.others) : 0;
      if (self.suppress >= SUPPRESS.pinned && (!self.speech || self.speech.until < combat.now)) self.say(ctx.rng.pick(SUPPRESS.lines), combat.now, 1.4);
      // Перебежка под огнём (ИИ в бою + ИИ отряда): «Перебегаю!» — свои прикрывают огнём, пока бежит.
      const run = Math.hypot(sx - self.x, sy - self.y);
      if (underFire && ctx.morale.enabled && run > AI_COMBAT.cover.dash) {
        const n = askCover(self, ctx, threat, run / (CHARACTER.runSpeed * 0.85) + AI_COMBAT.cover.dashCover);
        if (n > 0) {
          call(self, 'moving', combat.now, ctx.rng);
          ctx.morale.stats.dashes++;
        }
      }
    }
    const sp = this.spot;
    if (!sp) return live ? this.open(self, ctx, gunner, mover, dt, threat, home, leash) : false;
    const hx = nav.worldX(sp.hide);
    const hy = nav.worldY(sp.hide);
    const w = combat.weaponOf(self);
    const pinned = self.suppress >= SUPPRESS.pinned;
    switch (this.mode) {
      case 'move': {
        // ИИ в бою: под огнём — к укрытию во весь дух; пара шагов, а цель на виду — быстрым шагом, ствол наготове.
        const left = Math.hypot(hx - self.x, hy - self.y);
        if (smart && left < AI_COMBAT.cover.shift && combat.now - gunner.lastSeenAt.t < 0.5) mover.speed = AI_COMBAT.cover.shiftSpeed;
        else if (live && unseen < 0.3 && self.suppress < PLAYERLIKE.move.calm) mover.speed = PLAYERLIKE.move.fire;
        else mover.speed = CHARACTER.runSpeed * (underFire ? AI_COMBAT.cover.sprint : 0.85);
        // Последние метры под огнём — подкатом, нырком или рывком (элита — почти всегда).
        if (underFire || unseen < 1 || self.suppress > 0.15) this.feet.dasher.toCover(self, ctx, { x: hx, y: hy }, sp);
        if (left < 12) {
          mover.stop();
          this.mode = sp.kind === 'block' ? 'hold' : 'hide';
          const H = live ? PLAYERLIKE.hide.time : TACTICS.hide;
          this.timer = sp.kind === 'duck' ? ctx.rng.range(TACTICS.duck.wait[0], TACTICS.duck.wait[1]) : ctx.rng.range(H[0], H[1]) * (shaken ? TEAMWORK.shaken.hideMul : 1) * (live ? styleOf(self).hide : 1);
        } else if (mover.status === 'failed' || mover.status === 'idle' || mover.status === 'arrived') {
          if (++this.fails > 3) {
            this.spot = null;
            this.mode = 'none';
            claims.delete(self);
            return false;
          }
          mover.goTo(self, ctx, sp.hide);
        }
        break;
      }
      case 'hide': {
        // За углом: перезарядиться, отдышаться; прижат — сидит дольше.
        mover.stop();
        if (w?.ammo && self.mag < w.magazine * 0.7 && (!combat.fieldcraft || unseen > 0.3 || self.mag <= 0)) combat.reload(self);
        this.timer -= dt * (pinned ? (live ? PLAYERLIKE.hide.pinned : 0.25) : 1);
        if (live && sp.kind === 'corner') {
          // Враг сам вышел на него — бой на ходу, укрытие — заново.
          if (unseen < 0.1) {
            this.spot = null;
            this.rethink = 0.7;
            claims.delete(self);
            return this.open(self, ctx, gunner, mover, dt, threat, home, leash);
          }
          // Выглядывал — место контакта пусто: идёт дальше.
          if (this.empty) {
            this.empty = false;
            if (!pinned && ctx.rng.chance(PLAYERLIKE.advance.go + styleOf(self).solo) && this.advance(self, ctx, gunner, mover, threat, home, leash)) {
              this.spot = null;
              claims.delete(self);
              return true;
            }
          }
          this.lurk(self, ctx, mover, threat, unseen, hx, hy, sp, pinned);
          break;
        }
        // Свой просит прикрыть — выглянуть сейчас (не прижатому).
        if (this.coverUntil > combat.now && !pinned) this.timer = Math.min(this.timer, 0);
        // В тени отсиделся — искать угол снова, уже отсюда (выглядывать неоткуда).
        if (sp.kind === 'duck') {
          if (this.timer <= 0) {
            this.spot = null;
            this.mode = 'none';
            this.rethink = 0;
            claims.delete(self);
            // Живой бой: не сидит в тени по кругу — к врагу, проверяя углы.
            if (live && !combat.reloading(self) && this.advance(self, ctx, gunner, mover, threat, home, leash)) return true;
          }
          break;
        }
        if (this.timer <= 0 && !combat.reloading(self) && (self.mag > 0 || !w?.ammo)) {
          this.mode = 'peek';
          this.timer = ctx.rng.range(TACTICS.peek[0], TACTICS.peek[1]) * (shaken ? TEAMWORK.shaken.peekMul : 1);
          mover.speed = CHARACTER.walkSpeed * 1.1;
          mover.goTo(self, ctx, sp.peek);
        }
        break;
      }
      case 'back': {
        // Назад за угол: боком, ствол на врага; ранен или прижат — бегом.
        const P = PLAYERLIKE.peek;
        const d = Math.hypot(hx - self.x, hy - self.y);
        self.standUntil = combat.now + 0.2;
        if (d < 8) {
          mover.stop();
          this.mode = 'hide';
          const [a, b] = this.again ? P.again : PLAYERLIKE.hide.time;
          // Раненый приходит в себя за углом дольше.
          this.timer = ctx.rng.range(a, b) * (this.again ? 1 : styleOf(self).hide * (shaken ? TEAMWORK.shaken.hideMul : 1)) * (1 + self.shock * IMPACT.shock.npc.hide);
          this.leave = this.peeks <= 0;
        } else if (combat.now - this.backAt > P.stuck) {
          this.mode = 'move';
          mover.goTo(self, ctx, sp.hide);
        } else {
          const hot = pinned || self.lastHurt > this.feet.since;
          if (hot) this.feet.dasher.back(self, ctx, { x: hx, y: hy });
          this.feet.toward(self, mover, { x: hx, y: hy }, hot ? P.run : P.speed);
        }
        break;
      }
      case 'peek': {
        if (live) {
          if (this.feet.peek(self, ctx, gunner, mover, dt, this.coverUntil > combat.now)) {
            this.mode = 'back';
            this.backAt = combat.now;
            this.again = this.feet.kind === 'jiggle';
            if (!this.again) this.peeks--;
            // Ранили на распике — место пристреляно.
            if (self.lastHurt > this.feet.since) this.peeks = 0;
            this.empty = unseen > PLAYERLIKE.advance.empty && lineOfSight(ctx.map, self.x, self.y, threat.x, threat.y);
          } else if (this.feet.kind === 'hold' && unseen > 0.4) this.suppressive(self, ctx, gunner, dt, threat);
          break;
        }
        const px = nav.worldX(sp.peek);
        const py = nav.worldY(sp.peek);
        const at = Math.hypot(px - self.x, py - self.y) < 10;
        if (at) {
          mover.stop();
          // Прикрывает своего — держится на виду, пока просили.
          if (this.coverUntil <= combat.now) this.timer -= dt;
        } else if (mover.status !== 'moving' && mover.status !== 'pending') mover.goTo(self, ctx, sp.peek);
        // Очередь дана, магазин пуст или прижали — назад за угол.
        if (this.timer <= 0 || (w?.ammo && self.mag <= 0) || self.suppress >= SUPPRESS.pinned + 0.15) {
          this.mode = 'move';
          mover.speed = CHARACTER.runSpeed * 0.85;
          mover.goTo(self, ctx, sp.hide);
        }
        break;
      }
      case 'hold': {
        mover.stop();
        if (live && !self.trench) {
          // За блоком не сидит на одном месте: ходит пригнувшись вдоль него, засиделся — другое место.
          if (combat.now > this.stayUntil) this.leave = true;
          this.shift(self, ctx, gunner, mover, threat, hx, hy);
        }
        if (Math.hypot(hx - self.x, hy - self.y) > (live ? PLAYERLIKE.move.shift.step[1] + 8 : 20)) {
          this.mode = 'move';
          mover.goTo(self, ctx, sp.hide);
          break;
        }
        this.suppressive(self, ctx, gunner, dt, this.coverUntil > combat.now && this.coverAt ? this.coverAt : threat);
        break;
      }
      default:
        break;
    }
    return true;
  }

  /**
   * Осторожный бой (CAREFUL): насколько плохо дело и можно ли наступать. Врагов больше — держится, намного больше (или сам тяжело
   * ранен) — отходит; на посту и Легион не отходят. Тыловой в открытый бой не лезет (одного врага берёт, как все), в звене наступать решает звено.
   */
  private assess(self: Character, ctx: AiContext): void {
    if (!ctx.combat.careful || self.isPlayer) {
      this.danger = 0;
      this.push = true;
      return;
    }
    const s = ctx.odds.of(self);
    const was = this.danger;
    let d: 0 | 1 | 2 = s ? s.danger : 0;
    if (self.health < self.maxHealth * CAREFUL.fight.wounded) d = 2;
    else if (this.rear && d === 0 && s && s.enemies > CAREFUL.odds.few) d = 1;
    // Тыл (RearLine): враг — дело ударных; ближе положенного не стоят, а с КПП уходят и с поста.
    const line = ctx.rearLine;
    const back = this.rear && line.enabled;
    const theirs = back && line.leaves(this.threat, s?.enemies ?? 0);
    const far = theirs && line.crowded(self, this.threat, s?.enemies ?? 0, this.cordon, was === 2);
    if (theirs) d = far ? 2 : d === 0 ? 1 : d;
    if (d === 2 && ((this.onPost && !(far && this.gate)) || self.faction === 'ota')) d = 1;
    this.danger = d;
    this.push = d === 0 && !this.led && (s ? s.press && (!this.rear || s.enemies <= CAREFUL.odds.few) : !this.rear);
    if (d === 0 || !s || s.enemies === 0) return;
    const now = ctx.combat.now;
    if (d === 2 && was < 2) ctx.odds.stats.away++;
    if (s.danger === 0 || now < this.nextCall) return;
    this.nextCall = now + CAREFUL.fight.callEvery * ctx.rng.range(0.7, 1.3);
    const side = self.faction === 'rebel' ? CAREFUL.lines.rebel : FACTIONS[self.faction].authority ? CAREFUL.lines.combine : null;
    if (side && call(self, 'fallback', now, ctx.rng, ctx.rng.pick(d === 2 ? side.away : side.outnumbered))) ctx.odds.stats.held++;
  }

  /** Осторожный бой: укрытия рядом нет, врагов больше — уйти из виду (retreatSpot) и держать угол оттуда. false — некуда. */
  private slip(self: Character, ctx: AiContext, mover: Mover, threat: Vec2): boolean {
    const now = ctx.combat.now;
    if (now < this.slipCool) return false;
    if (!this.slipTo || now > this.slipUntil) {
      const [a, b] = CAREFUL.fight.away;
      const to = retreatSpot(self, ctx, threat, a, b, null, ctx.odds.of(self)?.back ?? null);
      if (!to) {
        this.slipCool = now + 3;
        return false;
      }
      this.slipTo = to;
      this.slipUntil = now + Math.hypot(to.x - self.x, to.y - self.y) / (CHARACTER.runSpeed * 0.5) + 1;
      const i = ctx.nav.nearestWalkable(to.x, to.y, 2);
      if (i >= 0) mover.goTo(self, ctx, i);
    }
    const to = this.slipTo;
    if (Math.hypot(to.x - self.x, to.y - self.y) < 14) {
      // Дошёл: отсюда ищет угол заново — и теперь это его место.
      this.slipTo = null;
      this.slipCool = now + 2;
      this.newHome = { x: self.x, y: self.y };
      this.rethink = 0;
      mover.stop();
      return true;
    }
    this.mode = 'none';
    mover.speed = CHARACTER.runSpeed * 0.9;
    this.feet.dasher.toCover(self, ctx, to, to);
    if (mover.status === 'idle' || mover.status === 'arrived' || mover.status === 'failed') {
      const i = ctx.nav.nearestWalkable(to.x, to.y, 2);
      if (i < 0 || mover.status === 'failed') {
        this.slipTo = null;
        this.slipCool = now + 2;
        return false;
      }
      mover.goTo(self, ctx, i);
    }
    return true;
  }

  /**
   * Живой бой, за углом: перед распиком подходит к самой кромке и наводит ствол; время вышло и магазин полон — вышел, а свои
   * за углами с той же целью — вместе с ним.
   */
  private lurk(self: Character, ctx: AiContext, mover: Mover, threat: Vec2, unseen: number, hx: number, hy: number, sp: CoverSpot, pinned: boolean): void {
    const combat = ctx.combat;
    const nav = ctx.nav;
    const feet = this.feet;
    if (this.coverUntil > combat.now && !pinned) this.timer = Math.min(this.timer, 0);
    const w = combat.weaponOf(self);
    if (combat.reloading(self) || (w?.ammo && self.mag <= 0)) return;
    if (this.timer < PLAYERLIKE.hide.ready && !feet.prepared) {
      feet.prepare(self, ctx, { x: hx, y: hy }, { x: nav.worldX(sp.peek), y: nav.worldY(sp.peek) }, threat, unseen, this.again, this.danger > 0);
      this.again = false;
    }
    if (this.timer > 0) {
      if (feet.prepared && Math.hypot(feet.lip.x - self.x, feet.lip.y - self.y) > 3) feet.toward(self, mover, feet.lip, 60);
      return;
    }
    this.mode = 'peek';
    feet.begin(ctx);
    const T = PLAYERLIKE.together;
    const foe = this.foe;
    if (!foe || feet.kind === 'jiggle') return;
    for (const o of ctx.entities.near(self.x, self.y, T.reach, near)) {
      if (o.isPlayer || !ally(self, o, ctx) || !ctx.rng.chance(T.chance * skillOf(o))) continue;
      tacticianOf(o)?.joinPeek(foe, ctx.rng.range(T.delay[0], T.delay[1]));
    }
  }

  /** Живой бой, за блоком: между очередями — пригнувшись, вдоль блока, пока он ещё прикрывает от врага. */
  private shift(self: Character, ctx: AiContext, gunner: Gunner, mover: Mover, threat: Vec2, hx: number, hy: number): void {
    const M = PLAYERLIKE.move.shift;
    const now = ctx.combat.now;
    const to = this.shiftTo;
    if (to) {
      if (Math.hypot(to.x - self.x, to.y - self.y) < 4 || now > this.shiftAt) this.shiftTo = null;
      else {
        self.lowUntil = now + 0.1;
        this.feet.toward(self, mover, to, M.speed);
        return;
      }
    }
    if (now < this.shiftAt || !gunner.resting) return;
    this.shiftAt = now + ctx.rng.range(M.every[0], M.every[1]);
    const d = Math.hypot(threat.x - self.x, threat.y - self.y) || 1;
    const step = ctx.rng.range(M.step[0], M.step[1]);
    for (const s of ctx.rng.chance(0.5) ? [1, -1] : [-1, 1]) {
      const x = self.x - ((threat.y - self.y) / d) * step * s;
      const y = self.y + ((threat.x - self.x) / d) * step * s;
      if (Math.hypot(x - hx, y - hy) > M.step[1] || circleHitsSolid(ctx.map, x, y + self.wallDy, self.bodyRadius + 2)) continue;
      if (!blockToward(ctx, x, y, threat.x, threat.y) || !lineOfSight(ctx.map, self.x, self.y, x, y) || crowded(self, ctx, x, y)) continue;
      this.shiftTo = { x, y };
      return;
    }
  }

  /**
   * Живой бой без укрытия (или враг вплотную): стрейф; врага не видно дольше PLAYERLIKE.strafe.lost — идёт проверить место, где
   * его видели (advance). В окопе — как прежде. true — движение задано.
   */
  private open(self: Character, ctx: AiContext, gunner: Gunner, mover: Mover, dt: number, threat: Vec2, home: Vec2 | null, leash: number): boolean {
    this.shiftTo = null;
    this.feet.prepared = false;
    // Отстал от своего места (рубеж уличного штурма, пост) — не танцует на полпути: мозг ведёт его туда дальше.
    if (self.trench || (this.onPost && home && Math.hypot(home.x - self.x, home.y - self.y) > PLAYERLIKE.strafe.post && Math.hypot(threat.x - self.x, threat.y - self.y) > PLAYERLIKE.strafe.near)) {
      this.mode = 'none';
      return false;
    }
    // Осторожный бой: врагов больше, а укрытия нет — не танцует посреди улицы, а уходит из виду (негде — стрейф).
    if (this.danger > 0 && !this.onPost && Math.hypot(threat.x - self.x, threat.y - self.y) > PLAYERLIKE.strafe.near && this.slip(self, ctx, mover, threat)) return true;
    if (ctx.combat.now - gunner.lastSeenAt.t < PLAYERLIKE.strafe.lost) {
      this.mode = 'strafe';
      this.feet.strafe(self, ctx, gunner, mover, dt, threat, home, leash);
      return true;
    }
    return this.advance(self, ctx, gunner, mover, threat, home, leash);
  }

  /**
   * Живой бой: к месту, где врага видели, проверяя углы (PLAYERLIKE.advance): впереди по пути место открывается — это угол:
   * встал перед ним, дальше — распик. Дошёл, а там никого — забывает. false — не идёт (пост, поводок, мораль, уже проверил).
   */
  private advance(self: Character, ctx: AiContext, gunner: Gunner, mover: Mover, threat: Vec2, home: Vec2 | null, leash: number): boolean {
    const A = PLAYERLIKE.advance;
    const now = ctx.combat.now;
    const seen = gunner.lastSeenAt;
    const far = Math.hypot(threat.x - self.x, threat.y - self.y);
    if (this.checked === seen.t || this.onPost || self.moraleState > 0 || !this.push || (home && Math.hypot(threat.x - home.x, threat.y - home.y) > leash)) {
      this.mode = 'none';
      // Проверил — никого: помнит недолго.
      if (this.checked === seen.t) gunner.memory = 2;
      return false;
    }
    if (far < 20 || (this.mode === 'check' && mover.status === 'failed')) {
      this.checked = seen.t;
      this.mode = 'none';
      return false;
    }
    mover.speed = A.speed;
    const nav = ctx.nav;
    if (this.mode !== 'check' || mover.status === 'idle' || mover.status === 'arrived') {
      this.mode = 'check';
      const a = nav.nearestWalkable(threat.x, threat.y, 3);
      if (a < 0) this.checked = seen.t;
      else mover.goTo(self, ctx, a);
      return true;
    }
    if (now < this.cutAt || mover.status !== 'moving') return true;
    this.cutAt = now + 0.08;
    // Точка в cut px дальше по пути.
    let left: number = A.cut;
    let x = self.x;
    let y = self.y;
    for (let i = mover.wp; i < mover.path.length && left > 0; i++) {
      const p = mover.path[i];
      const d = Math.hypot(p.x - x, p.y - y) || 1;
      const k = Math.min(1, left / d);
      x += (p.x - x) * k;
      y += (p.y - y) * k;
      left -= d;
    }
    if (!lineOfSight(ctx.map, x, y, threat.x, threat.y) || lineOfSight(ctx.map, self.x, self.y, threat.x, threat.y)) return true;
    const hide = nav.nearestWalkable(self.x, self.y, 1);
    const peek = nav.nearestWalkable(x, y, 1);
    if (hide < 0 || peek < 0 || hide === peek) return true;
    const hx = nav.worldX(hide);
    const hy = nav.worldY(hide);
    if (lineOfSight(ctx.map, hx, hy, threat.x, threat.y) || !lineOfSight(ctx.map, nav.worldX(peek), nav.worldY(peek), threat.x, threat.y)) return true;
    this.spot = { hide, peek, kind: 'corner' };
    this.spotSeen = exposedTo(ctx, hx, hy, this.others);
    claims.set(self, { x: hx, y: hy });
    mover.stop();
    this.mode = 'hide';
    this.feet.prepared = false;
    this.peeks = ctx.rng.int(1, 2);
    this.timer = ctx.rng.range(0.1, 0.5) * styleOf(self).hide;
    this.rethink = TACTICS.rethink;
    this.recheck = TACTICS.exposedRecheck;
    return true;
  }

  /** Перезаряжается видимый враг — «давим!»: свои выглядывают на очередь (один раз на его магазин). */
  private calls(self: Character, ctx: AiContext, gunner: Gunner): void {
    const t = gunner.target;
    const combat = ctx.combat;
    const now = combat.now;
    if (!t || !t.alive || !t.fit || now - gunner.lastSeenAt.t >= TEAMWORK.call.reloadSeen) return;
    if (!combat.reloading(t) || reloadCalled.get(t) === t.reloadUntil) return;
    reloadCalled.set(t, t.reloadUntil);
    call(self, 'enemyReload', now, ctx.rng);
    if (askCover(self, ctx, t, Math.max(0.8, t.reloadUntil - now)) > 0) ctx.morale.stats.covers++;
    if (this.mode === 'hide') this.timer = 0;
  }

  /** Свой рядом в бою (TEAMWORK.flank.allies): NPC с укрытием или игрок, недавно стрелявший. */
  private allyFighting(self: Character, ctx: AiContext): boolean {
    for (const o of ctx.entities.near(self.x, self.y, TEAMWORK.flank.allies, near)) {
      if (!ally(self, o, ctx) || o.moraleState === 2) continue;
      if (o.isPlayer ? o.engagedUntil > ctx.combat.now : (tacticianOf(o)?.mode ?? 'none') !== 'none') return true;
    }
    return false;
  }

  /** Бросить обход (drop — снять и метку на враге: обойти его сможет другой). */
  private releaseFlank(self: Character, drop: boolean): void {
    if (drop) for (const [k, v] of flankers) if (v.by === self) flankers.delete(k);
    if (this.mode === 'flank' || this.mode === 'flanked') {
      this.mode = 'none';
      this.spot = null;
      this.rethink = 0;
      claims.delete(self);
    }
    this.flankTarget = null;
  }

  /**
   * Обход с фланга (TEAMWORK.flank): копит, сколько враг сидит в укрытии (на виду за блоком или бруствером со стороны
   * бойца, либо ушёл за угол недавно); засел дольше after с, свой рядом в бою, на врага ещё никто не идёт — место сбоку
   * (findFlank), «Обхожу слева/справа!», свои прикрывают огнём. Добежал — держит место (за своим блоком — сидит).
   * true — движение задано; null — обычный бой из укрытия.
   */
  private flanking(self: Character, ctx: AiContext, gunner: Gunner, mover: Mover, dt: number, zones: ReadonlySet<string> | null): boolean | null {
    const F = TEAMWORK.flank;
    const now = ctx.combat.now;
    const nav = ctx.nav;
    const live = ctx.combat.playerlike && !self.isPlayer;
    // С поста и рубежа штурма в одиночку не обходит (звено рассыпалось бы): там обход — как прежде.
    const lone = live && !this.onPost;
    const after = lone ? F.after * styleOf(self).flank : F.after;
    if (this.mode === 'flank') {
      const t = this.flankTarget;
      const x = nav.worldX(this.flankTo);
      const y = nav.worldY(this.flankTo);
      // Цель выбыла, не добежал вовремя, прижали или ранили надломленного — бросить.
      if (!t || !t.alive || !t.fit || t.surrendering || now > this.flankUntil || self.suppress >= SUPPRESS.pinned + 0.15 || (self.lastHurt > this.flankHurt && self.moraleState > 0)) {
        this.releaseFlank(self, true);
        return null;
      }
      if (Math.hypot(x - self.x, y - self.y) < 12) {
        mover.stop();
        this.flankTarget = t;
        if (this.flankCover) {
          this.spot = { hide: this.flankTo, peek: this.flankTo, kind: 'block' };
          this.mode = 'hold';
          this.rethink = F.hold;
          this.recheck = F.hold;
        } else {
          this.mode = 'flanked';
          this.timer = F.hold;
        }
        return true;
      }
      mover.speed = CHARACTER.runSpeed * 0.9;
      if (self.suppress > 0.15 || now - gunner.lastSeenAt.t < 1) this.feet.dasher.toCover(self, ctx, { x, y }, this.flankTarget);
      if (mover.status === 'idle' || mover.status === 'failed' || mover.status === 'arrived') {
        if (++this.fails > 3) {
          this.releaseFlank(self, true);
          return null;
        }
        mover.goTo(self, ctx, this.flankTo);
      }
      return true;
    }
    if (this.mode === 'flanked') {
      // Живой бой: на фланге не стоит столбом — стрейф.
      if (live && this.flankTarget && !self.trench) this.feet.strafe(self, ctx, gunner, mover, dt, now - gunner.lastSeenAt.t < 0.5 ? this.flankTarget : gunner.lastSeenAt, null, 0);
      else mover.stop();
      this.timer -= dt;
      const t = this.flankTarget;
      if (this.timer <= 0 || !t || !t.alive || !t.fit) {
        this.releaseFlank(self, false);
        return null;
      }
      return true;
    }
    const t = gunner.target;
    if (!t || !t.alive || !t.fit || self.moraleState !== 0 || this.mode === 'move') {
      this.stall = 0;
      return null;
    }
    // Сам сидит за углом — врага не видно не потому, что тот засел: счёт не меняется.
    if (this.mode !== 'hide' || lone) {
      const seen = now - gunner.lastSeenAt.t;
      const dug = seen < 0.5 ? blockToward(ctx, t.x, t.y, self.x, self.y) : seen < F.lostFor || (lone && seen < TACTICS.memory);
      this.stall = dug ? this.stall + dt : Math.max(0, this.stall - dt * 2);
    }
    if (this.stall >= after * 0.4 && this.stallCalled !== t) {
      this.stallCalled = t;
      call(self, 'enemyCover', now, ctx.rng);
    }
    if (this.stall < after) return null;
    this.stall = after * 0.5;
    // Осторожный бой: в обход — только при перевесе (в звене решает звено).
    if (!this.push) return null;
    const cur = flankers.get(t);
    if (cur && cur.until > now && cur.by !== self && cur.by.alive && cur.by.fit) return null;
    if (!this.allyFighting(self, ctx) && !(lone && ctx.rng.chance(styleOf(self).solo))) return null;
    const at: Vec2 = now - gunner.lastSeenAt.t < 0.5 ? t : gunner.lastSeenAt;
    const spot = findFlank(self, ctx, at, ctx.combat.reach(self) || 200, zones);
    if (!spot) return null;
    flankers.set(t, { by: self, until: now + F.cooldown });
    claims.set(self, { x: spot.x, y: spot.y });
    this.mode = 'flank';
    this.spot = null;
    this.flankTo = spot.a;
    this.flankCover = spot.cover;
    this.flankTarget = t;
    this.flankUntil = now + Math.hypot(spot.x - self.x, spot.y - self.y) / (CHARACTER.runSpeed * 0.5) + 2;
    this.flankHurt = self.lastHurt;
    this.fails = 0;
    this.stall = 0;
    mover.speed = CHARACTER.runSpeed * 0.9;
    mover.goTo(self, ctx, spot.a);
    // Сторона — от взгляда на врага (ось y вниз: место по часовой — справа).
    const right = (at.x - self.x) * (spot.y - self.y) - (at.y - self.y) * (spot.x - self.x) > 0;
    call(self, right ? 'flankR' : 'flankL', now, ctx.rng);
    askCover(self, ctx, at, F.cover);
    ctx.morale.stats.flanks++;
    return true;
  }

  /**
   * Сломлен (TEAMWORK.rout): бежит туда, где враг не видит (retreatSpot в run px, не ближе к врагу, в zones), и сидит
   * там; негде спрятаться — просто прочь (awaySpot); место засветили — дальше. Собрался (Morale) — снова в бой. Всегда true: движение задано.
   */
  private rout(self: Character, ctx: AiContext, mover: Mover, dt: number, threat: Vec2, zones: ReadonlySet<string> | null, seen: boolean): boolean {
    const R = TEAMWORK.rout;
    if (this.mode !== 'rout') {
      this.releaseFlank(self, true);
      this.mode = 'rout';
      this.spot = null;
      this.routTo = null;
      this.routCheck = 0;
      claims.delete(self);
    }
    const nav = ctx.nav;
    this.routCheck -= dt;
    if (this.routCheck <= 0) {
      this.routCheck = R.repath;
      const to = this.routTo;
      if (!to || mover.status === 'failed' || lineOfSight(ctx.map, threat.x, threat.y, to.x, to.y)) {
        const [near0, far0] = this.leaving ? CAREFUL.fight.away : R.run;
        const mates = this.leaving ? (ctx.odds.of(self)?.back ?? null) : null;
        this.routTo = retreatSpot(self, ctx, threat, near0, far0, zones, mates) ?? awaySpot(self, ctx, threat, far0, zones);
        const a = this.routTo ? nav.nearestWalkable(this.routTo.x, this.routTo.y, 2) : -1;
        if (a >= 0) mover.goTo(self, ctx, a);
        else this.routTo = null;
      }
    }
    const to = this.routTo;
    if (!to || Math.hypot(to.x - self.x, to.y - self.y) < 14) {
      mover.stop();
      return true;
    }
    mover.speed = CHARACTER.runSpeed;
    // Живой бой: враг на виду — отходит, отстреливаясь, у самого укрытия — рывком.
    if (ctx.combat.playerlike && seen && Math.hypot(to.x - self.x, to.y - self.y) > PLAYERLIKE.retreat.dash) {
      mover.speed = PLAYERLIKE.retreat.speed;
      self.standUntil = ctx.combat.now + 0.2;
    }
    this.feet.dasher.toCover(self, ctx, to, to);
    if (mover.status === 'idle' || mover.status === 'arrived') {
      const a = nav.nearestWalkable(to.x, to.y, 2);
      if (a >= 0) mover.goTo(self, ctx, a);
    }
    return true;
  }

  /**
   * Огонь на подавление: врага не видно, но недавно видели — короткие очереди по тому месту
   * (пули ложатся рядом и прижимают), если стена не у самого ствола и своих на линии нет.
   */
  suppressive(self: Character, ctx: AiContext, gunner: Gunner, dt: number, at: Vec2 | null = null): void {
    const combat = ctx.combat;
    const seen = gunner.lastSeenAt;
    const w = combat.weaponOf(self);
    if (!w || w.mode === 'melee' || w.blastMul || gunner.holdFire) return;
    if (self.aiming && gunner.target) return;
    this.suppressIn -= dt;
    if (this.suppressLeft > 0 && this.suppressAt) {
      if (combat.canFire(self)) {
        // Свой выбежал на линию огня посреди очереди — очередь прервана (та же проверка, что перед очередью).
        if (this.laneBlocked(self, this.suppressAt, ctx)) {
          this.suppressLeft = 0;
          return;
        }
        gunner.clearLine(self, this.suppressAt, ctx, true);
        combat.fire(self, this.suppressAt.x + ctx.rng.range(-14, 14), this.suppressAt.y + ctx.rng.range(-14, 14));
        this.suppressLeft--;
      }
      return;
    }
    if (this.suppressIn > 0) return;
    this.suppressIn = ctx.rng.range(TACTICS.suppressEvery[0], TACTICS.suppressEvery[1]) * (1 + self.shock * IMPACT.shock.npc.pause);
    const p = at ?? (combat.now - seen.t < 5 ? seen : null);
    if (!p || self.mag < Math.max(2, w.magazine / 3)) return;
    const d = Math.hypot(p.x - self.x, p.y - self.y);
    if (d < 40 || d > Math.min(w.range, w.effectiveRange * 2)) return;
    // Стена у самого ствола — стрелять некуда.
    if (castRay(ctx.map, self.x, self.y, (p.x - self.x) / d, (p.y - self.y) / d, d) < d * 0.6) return;
    if (this.laneBlocked(self, p, ctx)) return;
    this.suppressAt = { x: p.x, y: p.y };
    this.suppressLeft = ctx.rng.int(TACTICS.suppressBurst[0], TACTICS.suppressBurst[1]) * (w.mode === 'auto' ? 1 : 0.5) | 0 || 1;
    self.aiming = true;
    faceTowards(self, p.x, p.y, 1);
  }

  /** На линии огня до точки p стоит свой (не лежит; ближе 18 px к линии) — по месту не стрелять. */
  private laneBlocked(self: Character, p: Vec2, ctx: AiContext): boolean {
    const d = Math.hypot(p.x - self.x, p.y - self.y);
    for (const o of ctx.entities.near((self.x + p.x) / 2, (self.y + p.y) / 2, d / 2 + 16, near)) {
      if (o !== self && o.alive && !o.downed && sameSide(o, self) && pointSegmentDist2(o.x, o.y, self.x, self.y, p.x, p.y) < 18 * 18) return true;
    }
    return false;
  }

  /** Лежащий раненый p — на виду у врага (угроза: цель или недавнее место контакта). */
  private dangerTo(p: Character, ctx: AiContext, gunner: Gunner): Vec2 | null {
    const t = gunner.target;
    if (t && t.alive && !t.downed && lineOfSight(ctx.map, t.x, t.y, p.x, p.y)) return t;
    const seen = gunner.lastSeenAt;
    if (ctx.combat.now - seen.t < 3 && lineOfSight(ctx.map, seen.x, seen.y, p.x, p.y)) return seen;
    // Под огнём — и тот, кто ранил: спасатель его не видит, а раненый у него на виду.
    const by = p.lastAttacker;
    if (this.underFire && by && by !== t && by.alive && by.fit && lineOfSight(ctx.map, by.x, by.y, p.x, p.y)) return by;
    return null;
  }

  /** Все, кто видит раненого p (первый — threat), — от кого прятать (DOWNED.fire). */
  private threatsTo(p: Character, ctx: AiContext, gunner: Gunner, threat: Vec2): Vec2[] {
    const out: Vec2[] = [threat];
    for (const o of [gunner.target, p.lastAttacker]) {
      if (o && o !== threat && o.alive && o.fit && lineOfSight(ctx.map, o.x, o.y, p.x, p.y)) out.push(o);
    }
    return out;
  }

  /** Дымовая — между стрелком и раненым p (DOWNED.fire.smoke): завеса у раненого, пока его тащат и поднимают. */
  private smokeFor(self: Character, p: Character, ctx: AiContext, threat: Vec2): void {
    const S = DOWNED.fire.smoke;
    const combat = ctx.combat;
    const d = Math.hypot(threat.x - p.x, threat.y - p.y);
    if (d < S.minDist || !combat.canThrow(self, 'smoke_grenade')) return;
    const k = S.ahead / d;
    if (combat.throwGrenade(self, p.x + (threat.x - p.x) * k, p.y + (threat.y - p.y) * k, 'smoke_grenade')) self.say(ctx.rng.pick(DOWNED.lines.smoke), combat.now, 1.8);
  }

  private dropPatient(self: Character): void {
    const p = this.patient;
    if (p && rescuers.get(p)?.by === self) rescuers.delete(p);
    this.patient = null;
    this.dragTo = null;
    this.dragged = false;
  }

  /**
   * Найти своего тяжелораненого, которого ещё никто не спасает (бинта нет — поднимет подручными, DOWNED.bare): в покое —
   * на зов дальше (callRange), в перестрелке медик — в helpRange, остальные — не дальше hotRange и если не прижаты
   * огнём; бежит под огнём — свои прикрывают (askCover). Бойцы банд — только своих из банды. range, ok — ограничения
   * мозга (группа на штурме — только рядом, засевший — в своём доме). Под огнём (underFire) идёт и прижатый.
   */
  private pickPatient(self: Character, ctx: AiContext, gunner: Gunner, range: number, ok: ((o: Character) => boolean) | null): void {
    const combat = ctx.combat;
    if (this.patient) return;
    const medic = isMedic(self);
    const hot = !!gunner.target && self.aiming;
    const fire = this.underFire;
    if (hot && !medic && !fire && self.suppress >= DOWNED.pinned) return;
    // Осторожный бой: самому бы не лечь — ранен, прижат, только что задели; и не всей толпой к одному месту.
    const careful = combat.careful && !self.isPlayer && sideOf(self) !== null;
    const now = combat.now;
    const C = CAREFUL.rescue;
    if (careful) {
      if (self.health < self.maxHealth * C.health || now - self.lastHurt < C.hurt || self.suppress >= C.pinned) return;
      const sit = ctx.odds.of(self);
      if (sit && sit.enemies > 0 && rescuersNear(self, now, C.share.r) >= Math.max(1, Math.floor(sit.mates / C.share.per))) return;
    }
    const level = ctx.map.levelAt(self.x, self.y);
    let best: Character | null = null;
    let bestD = Math.min(range, !hot ? DOWNED.callRange : fire ? DOWNED.fire.range : medic ? DOWNED.helpRange : DOWNED.hotRange);
    // С поста или когда врагов рядом больше — только к лежащему в паре шагов: остальное — когда подойдут свои.
    if (careful) {
      const sit = ctx.odds.of(self);
      if (sit && sit.enemies > 0 && (this.onPost || sit.ratio < 1)) bestD = Math.min(bestD, C.post);
    }
    for (const o of ctx.entities.near(self.x, self.y, bestD, near)) {
      if (o === self || !o.alive || !o.downed || combat.isHostile(self, o) || !sameSide(self, o)) continue;
      // Банда своих не бросает, чужих (и мирных) не поднимает; не из банды — бойца банды тоже.
      if (self.gang >= 0 || o.gang >= 0) {
        if (o.gang !== self.gang) continue;
      } else if (o.faction !== self.faction && !medic && !FACTIONS[self.faction].authority) continue;
      if (o === this.skip && combat.now < this.skipUntil) continue;
      if (careful && (waitFor.get(o) ?? -1) > now) continue;
      const d = Math.hypot(o.x - self.x, o.y - self.y);
      if (d >= bestD || ctx.map.levelAt(o.x, o.y) !== level || (ok && !ok(o))) continue;
      // К нему уже бежит свой — разве что тот далеко, а этот рядом (перехватить: дальний отпустит).
      const r = rescuerOf(o, combat.now);
      if (r && r !== self && (d > DOWNED.takeOver || Math.hypot(r.x - o.x, r.y - o.y) < d * 2 || combat.reviverOf(o) || o.draggedBy)) continue;
      bestD = d;
      best = o;
    }
    if (!best) return;
    if (careful) {
      const risk = this.aidRisk(self, best, ctx);
      if (risk > 0) {
        // Под прострелом: дым — и ждать, пока встанет завеса; нечем — никто не лезет, осмотр снова чуть позже.
        waitFor.set(best, now + (risk === 1 ? C.bloom : C.recheck));
        const say = self.faction === 'rebel' ? CAREFUL.lines.rebel : CAREFUL.lines.combine;
        if (risk === 1) {
          ctx.odds.stats.smokes++;
          call(self, 'fallback', now, ctx.rng, ctx.rng.pick(say.smoke));
        } else {
          ctx.odds.stats.refused++;
          if (ctx.rng.chance(0.25)) call(self, 'fallback', now, ctx.rng, ctx.rng.pick(say.trap));
        }
        return;
      }
      this.aidFrom = now;
      this.aidCheck = now + 1;
    }
    this.patient = best;
    this.dragged = this.smoked = false;
    this.nearest = bestD;
    this.nearestAt = combat.now;
    rescuers.set(best, { by: self, at: combat.now });
    if (hot && gunner.target) askCover(self, ctx, gunner.target, DOWNED.cover);
  }

  /**
   * Осторожный бой: можно ли сейчас к лежащему p (CAREFUL.rescue). 0 — можно: его не видит ни один известный враг, враг прижат или
   * своих, кто прикроет, хватает; 1 — под прострелом, но есть дымовая (уже бросил); 2 — нельзя.
   */
  private aidRisk(self: Character, p: Character, ctx: AiContext): 0 | 1 | 2 {
    const R = CAREFUL.rescue;
    const { combat } = ctx;
    const now = combat.now;
    const side = sideOf(self);
    if (side === null) return 0;
    let loose = 0;
    let close = Infinity;
    let at: Vec2 | null = null;
    for (const [o, k] of ctx.odds.contacts(side)) {
      if (now - k.t > R.memory || !o.fit) continue;
      const d = Math.hypot(k.x - p.x, k.y - p.y);
      if (d > R.reach || !lineOfSight(ctx.map, k.x, k.y, p.x, p.y)) continue;
      if (o.suppress < R.pinned) loose++;
      if (d < close) {
        close = d;
        at = k;
      }
    }
    // Стрелка не видят, но откуда он свалил этого — видели.
    const shot = ctx.odds.shotAt(p);
    if (shot && shot.by.fit && now - shot.t < R.line && !(now - (ctx.odds.contacts(side).get(shot.by)?.t ?? -1e9) <= R.memory) && lineOfSight(ctx.map, shot.x, shot.y, p.x, p.y)) {
      loose++;
      const d = Math.hypot(shot.x - p.x, shot.y - p.y);
      if (d < close) {
        close = d;
        at = shot;
      }
    }
    const trap = trapped(p, now);
    if (!loose || !at) return trap ? 2 : 0;
    if (!trap) {
      const sit = ctx.odds.of(self);
      if (!sit || sit.ratio >= 1) {
        let cover = 0;
        for (const o of ctx.entities.near(self.x, self.y, R.cover, near)) {
          if (o.isPlayer || !ally(self, o, ctx) || o.suppress >= SUPPRESS.pinned) continue;
          const m = tacticianOf(o)?.mode ?? 'none';
          if (m !== 'none' && m !== 'rout' && m !== 'move') cover++;
        }
        if (cover >= R.minCover * loose) return 0;
      }
    }
    const S = DOWNED.fire.smoke;
    if (close < S.minDist || !combat.canThrow(self, 'smoke_grenade')) return 2;
    const k = S.ahead / close;
    const x = p.x + (at.x - p.x) * k;
    const y = p.y + (at.y - p.y) * k;
    if (Math.hypot(x - self.x, y - self.y) > GRENADE.maxThrow || !combat.throwGrenade(self, x, y, 'smoke_grenade')) return 2;
    return 1;
  }

  /** Осторожный бой: бросить спасение — под огнём не дойти; за этим раненым под прострелом пока не идёт никто. */
  private abortAid(self: Character, ctx: AiContext, p: Character, trap: boolean): void {
    const now = ctx.combat.now;
    waitFor.set(p, now + CAREFUL.rescue.recheck);
    if (trap) {
      const n = traps.get(p)?.n ?? 0;
      traps.set(p, { until: Math.max(traps.get(p)?.until ?? 0, now + CAREFUL.rescue.trap), n });
      ctx.odds.stats.traps++;
    }
    ctx.odds.stats.aborted++;
    if (self.dragging) ctx.combat.stopDrag(self);
    this.dropPatient(self);
  }

  /**
   * Помощь своему тяжелораненому: подбежать; лежит на виду у врага — оттащить за укрытие; потом
   * поднять (DOWNED.reviveTime). true — занят этим (движение задано). fire — своих не бросает и под огнём (DOWNED.fire).
   */
  rescue(self: Character, ctx: AiContext, gunner: Gunner, mover: Mover, dt: number, range = Infinity, ok: ((o: Character) => boolean) | null = null, fire = false): boolean {
    const combat = ctx.combat;
    this.underFire = fire;
    // Пока тащит и поднимает под огнём — свои прикрывают.
    const busyWith = self.dragging ?? self.reviving;
    if (fire && busyWith && combat.now >= this.aidCoverAt) {
      this.aidCoverAt = combat.now + DOWNED.fire.cover;
      const at = this.dangerTo(busyWith, ctx, gunner) ?? (combat.now - gunner.lastSeenAt.t < 6 ? gunner.lastSeenAt : null);
      if (at) askCover(self, ctx, at, DOWNED.fire.cover + 0.5);
    }
    const careful = combat.careful && !self.isPlayer && sideOf(self) !== null;
    if (self.reviveUntil > 0 && self.reviving) {
      // Осторожный бой: ранили, пока поднимал, — в укрытие: иначе ляжет рядом.
      if (careful && this.patient === self.reviving && self.lastHurt > this.aidFrom) {
        const p = self.reviving;
        combat.cancelRevive(self);
        this.abortAid(self, ctx, p, true);
        return false;
      }
      const c = rescuers.get(self.reviving);
      if (c?.by === self) c.at = combat.now;
      mover.stop();
      faceTowards(self, self.reviving.x, self.reviving.y, dt);
      return true;
    }
    this.rescueScan -= dt;
    this.repath -= dt;
    if (this.rescueScan <= 0) {
      this.rescueScan = DOWNED.scanEvery;
      this.pickPatient(self, ctx, gunner, range, ok);
    }
    const p = this.patient;
    if (!p) return false;
    const claim = rescuers.get(p);
    if (!p.alive || !p.downed || claim?.by !== self) {
      if (self.dragging) combat.stopDrag(self);
      this.dropPatient(self);
      return false;
    }
    claim.at = combat.now;
    // Тащит за укрытие.
    if (self.dragging === p) {
      const to = this.dragTo;
      if (!to || Math.hypot(to.x - self.x, to.y - self.y) < DRAG_STOP || combat.now > this.dragUntil) {
        combat.stopDrag(self);
        this.dragTo = null;
      } else {
        if (mover.status !== 'moving' && mover.status !== 'pending') {
          const a = ctx.nav.nearestWalkable(to.x, to.y, 2);
          if (a >= 0) mover.goTo(self, ctx, a);
        }
        return true;
      }
    }
    const d = Math.hypot(p.x - self.x, p.y - self.y);
    if (careful && self.dragging !== p && (self.lastHurt > this.aidFrom || self.suppress >= SUPPRESS.pinned)) {
      // По дороге ранили или прижали — назад.
      this.abortAid(self, ctx, p, true);
      return false;
    }
    if (careful && d > DOWNED.reach * 2 && combat.now >= this.aidCheck) {
      this.aidCheck = combat.now + 0.8;
      if (this.aidRisk(self, p, ctx) > 0) {
        this.abortAid(self, ctx, p, false);
        return false;
      }
    }
    if (d > DOWNED.reach + self.radius - 4) {
      // Ближе не становится (обход стен, затор) — отпустить: пусть возьмёт другой.
      if (d < this.nearest - 16) {
        this.nearest = d;
        this.nearestAt = combat.now;
      } else if (combat.now - this.nearestAt > DOWNED.stuck) {
        this.skip = p;
        this.skipUntil = combat.now + DOWNED.stuck * 2;
        this.dropPatient(self);
        return false;
      }
      mover.speed = CHARACTER.runSpeed * (fire ? 1 : 0.85);
      // Дым — до того, как выбежит на открытое.
      if (fire && !this.smoked && d < DOWNED.fire.range) {
        const threat = this.dangerTo(p, ctx, gunner);
        if (threat) {
          this.smoked = true;
          this.smokeFor(self, p, ctx, threat);
        }
      }
      if (this.repath <= 0 || mover.status === 'idle' || mover.status === 'arrived' || mover.status === 'failed') {
        this.repath = 0.6;
        const a = ctx.nav.nearestWalkable(p.x, p.y, 2);
        if (a >= 0) mover.goTo(self, ctx, a);
      }
      return true;
    }
    mover.stop();
    // Лежит на виду у врага — сперва за укрытие.
    const threat = !this.dragged ? this.dangerTo(p, ctx, gunner) : null;
    if (threat) {
      this.dragged = true;
      const to = fire ? dragSpot(self, ctx, this.threatsTo(p, ctx, gunner, threat)) : safeSpot(self, ctx, threat);
      if (to && combat.startDrag(self, p)) {
        this.dragTo = to;
        this.dragUntil = combat.now + (fire ? DOWNED.fire.dragTime : 5);
        mover.speed = CHARACTER.walkSpeed;
        const a = ctx.nav.nearestWalkable(to.x, to.y, 2);
        if (a >= 0) mover.goTo(self, ctx, a);
        self.say('Тащу в укрытие! Прикройте!', combat.now, 1.8);
        askCover(self, ctx, threat, DOWNED.cover + 2);
        return true;
      }
      // Осторожный бой: на виду у врага и оттащить некуда — не садиться рядом под огонь.
      if (careful && this.aidRisk(self, p, ctx) === 2) {
        this.abortAid(self, ctx, p, false);
        return false;
      }
    }
    if (combat.startRevive(self, p)) return true;
    this.dropPatient(self);
    return false;
  }

  /** Место лежащего o видит известный враг (осторожный бой: к нему пока не подходить). */
  private watched(self: Character, o: Character, ctx: AiContext): boolean {
    const side = sideOf(self);
    if (side === null) return false;
    const R = CAREFUL.rescue;
    const now = ctx.combat.now;
    for (const [f, k] of ctx.odds.contacts(side)) {
      if (f !== o && f.fit && now - k.t < R.memory && Math.hypot(k.x - o.x, k.y - o.y) < R.reach && lineOfSight(ctx.map, k.x, k.y, o.x, o.y)) return true;
    }
    return false;
  }

  /**
   * ВС в городе: лежащего раненого врага (повстанец, напавший) — стабилизировать и задержать; сдавшегося в бою — сразу в
   * наручники.
   * Возвращает задержанного, когда наручники надеты (мозг ведёт его в КПЗ); занят — через busy.
   */
  detain(self: Character, ctx: AiContext, mover: Mover, dt: number): { busy: boolean; cuffed: Character | null } {
    const combat = ctx.combat;
    const out = { busy: false, cuffed: null as Character | null };
    const a = this.arrestee;
    if (a && a.alive && a.law.phase === 'cuffed' && a.law.handler === self) {
      this.arrestee = null;
      out.cuffed = a;
      return out;
    }
    if (self.reviveUntil > 0 && self.reviveArrest) {
      mover.stop();
      out.busy = true;
      return out;
    }
    this.arrestScan -= dt;
    if (!a || !a.alive || !(a.downed || a.surrendering)) {
      this.arrestee = null;
      if (this.arrestScan > 0) return out;
      this.arrestScan = DOWNED.scanEvery;
      let bestD = DOWNED.helpRange * 0.8;
      for (const o of ctx.entities.near(self.x, self.y, bestD, near)) {
        // Лежащий раненый или сдавшийся в бою (SurrenderBrain; засевших в доме забирает операция — Response).
        const gave = o.surrendering && o.fit && o.brain instanceof SurrenderBrain;
        if (!o.alive || !(o.downed || gave) || FACTIONS[o.faction].authority || !(o.faction === 'rebel' || o.hostile)) continue;
        // Засевшего в доме — и лежащего — забирает группа операции (Response.takeIn): постовой оцепления в дом не идёт.
        if (ctx.response?.opOf(o)?.building) continue;
        // Свой уже поднимает или вот-вот (рядом) — не мешать; свой бандит, бегущий издалека, ВС не останавливает.
        const r = rescuerOf(o, combat.now);
        if (combat.reviverOf(o) || (r && Math.hypot(r.x - o.x, r.y - o.y) < DOWNED.reach * 2)) continue;
        const zone = ctx.map.zoneAtWorld(o.x, o.y)?.kind;
        if (zone === 'checkpoint' || zone === 'outlands' || zone === 'wasteland') continue;
        const d = Math.hypot(o.x - self.x, o.y - self.y);
        if (d < bestD && lineOfSight(ctx.map, self.x, self.y, o.x, o.y)) {
          // Осторожный бой: его товарищи держат место под прицелом — подождёт.
          if (combat.careful && this.watched(self, o, ctx)) continue;
          bestD = d;
          this.arrestee = o;
        }
      }
      if (!this.arrestee) return out;
    }
    const t = this.arrestee!;
    out.busy = true;
    const d = Math.hypot(t.x - self.x, t.y - self.y);
    if (d > DOWNED.reach + self.radius - 4) {
      this.repath -= dt;
      mover.speed = CHARACTER.walkSpeed * 1.3;
      if (this.repath <= 0 || mover.status === 'idle' || mover.status === 'arrived' || mover.status === 'failed') {
        this.repath = 0.6;
        const i = ctx.nav.nearestWalkable(t.x, t.y, 2);
        if (i >= 0) mover.goTo(self, ctx, i);
      }
      return out;
    }
    mover.stop();
    if (t.surrendering) {
      // Сдавшийся: наручники сразу (Response.takeIn — прежний мозг, арест, конвой).
      this.arrestee = null;
      if (t.brain instanceof SurrenderBrain && t.law.phase === 'none') {
        ctx.response.takeIn(self, t);
        ctx.morale.stats.taken++;
      }
      return out;
    }
    if (!combat.startRevive(self, t, true)) this.arrestee = null;
    return out;
  }
}

