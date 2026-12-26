/**
 * Что сделает E здесь и сейчас — подпись у предмета. Описание — docs/ui.md. Порядок проверок тот же, что в
 * `PlayerController.interact`: новая ветка там — строка здесь (сверяет tests/useHint.test.ts). Ничего не меняет.
 */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from './math';
import { QUEUE_FIRST, USE_REACH as REACH, USE_TEXT as T, RUN_WARN } from '../config/hints';
import { ACADEMY } from '../config/academy';
import { ARSENAL } from '../config/arsenal';
import { CRIME } from '../config/crime';
import { FACTIONS, cpHas } from '../config/factions';
import { LABOR } from '../config/labor';
import { LAW, PASSPORT } from '../config/law';
import { ITEMS } from '../config/items';
import { PRISON } from '../config/prison';
import { RELATIONS } from '../config/relations';
import { SUPPLY } from '../config/port';
import { GANG_ENTRY } from '../config/gangEntry';
import { PARTISANS } from '../config/underground';
import { WAR } from '../config/war';
import { coverAuthority } from '../entities/cover';
import { isQuartermaster } from '../systems/Arsenal';
import { stackName } from '../systems/GroundItems';
import { isUnderground } from '../systems/LawSystem';
import { loyalistPerk } from '../systems/Loyalty';
import { poiWorld } from '../systems/Population';
import { dutyDesk, homeDeed } from './homeUse';
import { PRECINCT } from '../config/precinct';

export interface UseHint {
  text: string;
  /** Клавиша, если не E; also — что сделают другие клавиши здесь же (наручники: X и F). */
  key?: string;
  also?: readonly { key: string; text: string }[];
  x: number;
  y: number;
  /** Сейчас нельзя: текст — почему (без клавиши). */
  no?: boolean;
  /** Разговор с прохожим: на ходу не показывать. */
  talk?: boolean;
}

/** Ближайший человек перед игроком (PlayerController.facingTarget). */
type Front = (range: number, ok: (o: Character) => boolean) => Character | null;

const yes = (text: string, q: Vec2): UseHint => ({ text, x: q.x, y: q.y });
const no = (text: string, q: Vec2): UseHint => ({ text, x: q.x, y: q.y, no: true });
const named = (text: string, n: string): string => text.replace('{n}', n);

export function useHint(p: Character, ctx: AiContext, front: Front, knocked: number): UseHint | null {
  const eco = ctx.economy;
  const d = (q: Vec2 | null | undefined): number => (q ? Math.hypot(q.x - p.x, q.y - p.y) : Infinity);
  // Взятка на проверке, пойманная жертва, дань у прилавка (systems/GangStreet, GangJobs).
  const street0 = ctx.gangs?.street.peekBribe(p) ?? ctx.gangs?.street.peek(p) ?? ctx.gangs?.jobs.peek(p);
  if (street0) return street0;
  const bar = ctx.jobs?.peek(p) ?? ctx.tavern?.player.peek(p);
  if (bar) return bar;
  if (ctx.furnishings?.on(p)) return furnHint(p, ctx);
  const kpp = ctx.entry?.present ? ctx.entry.player.peek(p) : null;
  if (kpp) return kpp;
  const terminal = poiWorld(ctx, 'recruit_terminal');
  if (terminal && d(terminal) < REACH) return yes(T.roles, terminal);
  const shop = ctx.workshop;
  const bench = p.faction === 'citizen' || p.faction === 'cwu' ? shop?.benchAt(p) : null;
  if (bench) {
    const why = shop.refusal(p) ?? (bench.worker && bench.worker !== p ? 'full' : null);
    return why ? no(why === 'closed' ? T.benchClosed : why === 'broke' ? T.benchBroke : why === 'full' ? T.benchFull : why === 'enough' ? T.benchEnough : T.benchDone, bench.look) : yes(T.bench, bench.look);
  }
  const paper = ctx.labor.desks.find((k) => d(k) < LABOR.paperwork.reach);
  if (paper) return p.faction === 'citizen' && p.loyalty >= LABOR.paperwork.minLoyalty ? yes(T.papers, paper) : no(T.papersNo, paper);
  const code = poiWorld(ctx, 'code_terminal');
  if (code && d(code) < WAR.terminal.reach) return ctx.war.canSetCode(p) ? yes(T.code, code) : no(T.codeNo, code);
  const E = ctx.errands;
  if (E) {
    if (E.canDeliver(p)) return yes(T.deliver, p);
    const board = E.canTake(p) ? E.boardAt(p) : null;
    if (board) return E.active ? no(T.boardBusy, board) : E.waiting ? no(T.boardEmpty, board) : yes(T.board, board);
  }
  const dayHand = !!ctx.earnings?.canWork(p);
  if ((p.faction === 'cwu' || dayHand) && p.carrying && ctx.shops?.dropAt(p, REACH + 8)) return yes(T.dropBox, p);
  const deed = homeDeed(p, ctx, front);
  if (deed) return deed.ok ? yes(deed.text, deed.at) : no(deed.text, deed.at);
  const market = ctx.insurgency.market;
  const G = ctx.gangs?.player;
  if (market && d(market) < REACH + 8) return G?.canHandOver(p) ? yes(T.gangParcel, market) : ctx.fence?.present && !ctx.fence.open ? no(T.marketNo, market) : yes(T.market, market);
  if (G?.gang) {
    const boss = front(GANG_ENTRY.reach, (o) => G.talksTo(o));
    const split = ctx.gangs.jobs.due;
    if (boss) return yes(split ? T.gangSplit : G.stage === 'own' ? T.gangBossOwn : T.gangBoss, boss);
    if (d(G.gang.hq) < REACH + 10) return yes(split ? T.gangSplit : T.stashGang, G.gang.hq);
  }
  const street = ctx.shops?.shopAt(p, REACH + 8);
  if (street) {
    const at = street.vendorSpot ?? street.look;
    if (!street.stock.length) return no(named(T.shopShow, street.name), at);
    const why = ctx.shops.refusal(street);
    return why ? no(named(why === 'closed' ? T.shopClosed : T.shopEmpty, street.name), at) : yes(named(T.shop, street.name), at);
  }
  if (d(eco.shopCounter) < REACH + 8) return yes(T.shopCwu, eco.shopCounter!);
  const serve = ctx.shops?.serveSpot;
  if (serve && d(serve) < REACH && !p.soupBowl) return ctx.shops.kitchenOpen && ctx.shops.soup > 0 ? yes(T.soup, serve) : no(T.soupNo, serve);
  const seat = ctx.shops?.seats.find((s) => !s.taken && d(s) < REACH * 0.6);
  if (seat) return p.soupBowl || ctx.shops.foodOf(p) ? yes(T.eat, seat) : no(T.eatNo, seat);
  const home = ctx.housing?.of(p);
  if (home?.stash && ctx.housing.inside(home, p)) return yes(T.stash, p);
  const hatch = ctx.underground.hatchNear(p.x, p.y);
  if (hatch) return !ctx.underground.canUse(p) ? no(T.hatchNo, p) : yes(ctx.map.levelAt(p.x, p.y) === 'city' ? T.hatch : T.hatchUp, p);
  const dug = ctx.war.dugouts.cacheNear(p.x, p.y, WAR.dugout.player.reach);
  if (dug) return p.faction === 'rebel' ? yes(T.dugout, dug.cache) : no(T.notYours, dug.cache);
  const cache = ctx.insurgency.cache;
  if (cache && d(cache) < REACH + 8) return p.faction === 'rebel' ? yes(T.cache, cache) : no(T.notYours, cache);
  const post = ctx.war.frontAt(p.x, p.y);
  if (post && post.owner === 'rebels' && (p.faction === 'citizen' || p.faction === 'cwu') && ctx.war.pointAt(post, p.x, p.y) >= 0) return yes(T.defect, p);
  const corpse = ctx.combat.corpseNear(p.x, p.y, REACH);
  if (p.faction === 'rebel' && p.law.phase === 'none') {
    const jail = ctx.law.cells.find((c) => c.prison && ctx.law.occupants(c).length > 0 && d({ x: c.frontX, y: c.frontY }) < REACH + 8);
    if (jail) return yes(T.breakCell, { x: jail.frontX, y: jail.frontY });
    const P = ctx.prison;
    const A = PRISON.armory;
    if (P?.present) {
      if (P.armoryLocked && P.armoryFront && d(P.armoryFront) < A.reach && !P.inArmory(p.x, p.y)) return yes(T.breakArmory, P.armoryFront);
      if (P.armorySpot && P.inArmory(p.x, p.y) && d(P.armorySpot) < A.useReach + 24) return yes(T.takeArms, P.armorySpot);
      if (P.evidenceSpot && d(P.evidenceSpot) < A.useReach + 24) return yes(T.takeEvidence, P.evidenceSpot);
    }
  }
  if (isUnderground(p)) {
    if (corpse && corpse.passport && !corpse.stripped && corpse.faction !== 'cp' && !ctx.war.scenes.sealed(corpse, p)) return yes(T.identity, corpse);
    const now = ctx.combat.now;
    const v = front(PASSPORT.take.reach, (o) => o !== p && !!o.passport && o.alive && (o.task === 'hands' || o.melee.ko > now || o.downed));
    if (v) return yes(T.passport, v);
  }
  if (p.faction === 'rebel' && p.profession === 'spec_agent') {
    if (corpse && corpse.faction === 'cp' && !corpse.stripped) return yes(T.uniform, corpse);
    const cell = ctx.law.cells.find((c) => !c.prison && ctx.law.occupants(c).length > 0 && (d({ x: c.frontX, y: c.frontY }) < REACH + 8 || d(c) < REACH + 8));
    if (cell) return yes(T.breakCell, { x: cell.frontX, y: cell.frontY });
  }
  if (p.faction === 'rebel' && p.profession === 'partisan') {
    const b = front(PARTISANS.arm.reach + 8, (o) => ctx.insurgency.armable(o));
    if (b) return yes(T.arm, b);
  }
  if (corpse && cpHas(p, 'investigate') && !corpse.scanned) return yes(T.scan, corpse);
  if (corpse) return ctx.war.scenes.sealed(corpse, p) ? no(T.sealed, corpse) : yes(T.loot, corpse);
  const pile = ctx.ground.nearest(p);
  if (pile) return yes(named(T.pick1, stackName(pile.id, pile.qty)), pile);
  if (p.profession === 'bandit' && p.weapon) {
    const v = front(CRIME.rob.reach, (o) => ctx.crime.robTarget(p, o));
    if (v) return ctx.crime.robOk(p, v) ? yes(T.rob, v) : no(T.robNo, v);
  }
  if (p.profession === 'thief' || p.profession === 'outcast') {
    const v = front(CRIME.pickpocket.reach, (o) => ctx.crime.victimOk(p, o));
    if (v) return ctx.crime.behind(p, v) ? yes(T.pick, v) : no(T.pickNo, v);
    if (p.profession === 'thief' && !eco.open && d(eco.window) < REACH + 8) return p.inventory.has('lockpick') ? yes(T.hack, eco.window) : no(T.hackNo, eco.window);
  }
  if (ctx.arsenal?.present) {
    const h = (ctx.map.zoneAtWorld(p.x, p.y)?.kind === 'arsenal' ? depotHint(p, ctx, d) : null) ?? kppHint(p, ctx, d);
    if (h) return h;
    if (p.faction === 'rebel' || p.profession === 'bandit') {
      const loose = ctx.arsenal.looseOutside.find((c) => d(c) < REACH + 6);
      if (loose) return yes(T.convoy, loose);
    }
  }
  const service = serviceHint(p, ctx, d, dayHand);
  if (service) return service;
  if (ctx.furnishings?.first(p, front)) return furnHint(p, ctx);
  return doorHint(p, ctx, knocked) ?? (queueFirst(p, ctx) ? null : talkHint(p, ctx, front)) ?? queueHint(p, ctx, d) ?? fullHint(p, ctx) ?? furnHint(p, ctx);
}

/** Мебель рядом (PlayerController.furniture, systems/Furnishings.ts). */
function furnHint(p: Character, ctx: AiContext): UseHint | null {
  const h = ctx.furnishings?.hint(p);
  return h ? (h.ok ? yes(h.text, h.at) : no(h.text, h.at)) : null;
}

/** Вещь под ногами, а рюкзак полон. */
function fullHint(p: Character, ctx: AiContext): UseHint | null {
  const pile = ctx.ground.nearest(p, true);
  return pile ? no(named(T.pickFull, ITEMS[pile.id].name), pile) : null;
}

type Dist = (q: Vec2 | null | undefined) => number;

/** Склад Протектората (PlayerController.arsenal). */
function depotHint(p: Character, ctx: AiContext, d: Dist): UseHint | null {
  const A = ctx.arsenal;
  const D = T.depot;
  const R = ARSENAL.issue.reach + 8;
  if (p.faction === 'rebel' && p.profession === 'spec_agent' && coverAuthority(p) && d(A.window) < R) return yes(D.requisition, A.window!);
  if (p.faction === 'cp') {
    if (isQuartermaster(p) && d(A.desk) < ARSENAL.issue.deskReach + 12) return yes(D.desk, A.desk!);
    if (d(A.window) < R) return yes(D.issue, A.window!);
  }
  if (p.profession === 'loader' && p.faction === 'cwu') {
    if (A.cargo(p)) return yes(D.put, p);
    if (A.beaconBroken && d(A.beacon) < R) return yes(D.beacon, A.beacon!);
    if (A.canPlayerTake(p, REACH)) return yes(D.take, p);
  }
  if (p.profession === 'armorer' && p.faction === 'cwu') {
    const gun = A.cargo(p);
    if (gun?.kind === 'gun') return !gun.broken ? yes(D.rack, p) : d(A.benchSpot) < R ? yes(D.bench, A.benchSpot!) : no(D.bench, p);
    if (A.slotNear(p.x, p.y, REACH, (q) => q.area === 'repair' && q.crate?.kind === 'weapons' && q.crate.left > 0)) return yes(D.gun, p);
    if (A.slotNear(p.x, p.y, REACH, (q) => q.area === 'hall' && !!q.crate && !q.crate.checked)) return yes(D.check, p);
  }
  if (p.faction === 'rebel') {
    const crate = A.slotNear(p.x, p.y, REACH, (q) => !!q.crate && q.area !== 'rack' && q.crate.kind !== 'gun') ?? null;
    const loose = A.crates.find((c) => d(c) < REACH);
    if (!A.beaconBroken && d(A.beacon) < R) return yes(D.breakBeacon, A.beacon!);
    if (d(A.bombSpot) < R && p.inventory.has('grenade') && !A.bomb) return yes(D.bomb, A.bombSpot!);
    if ((crate?.crate?.kind === 'ammo' && !crate.crate.tainted) || (loose?.kind === 'ammo' && !loose.tainted)) return yes(D.taint, p);
    if (crate || loose) return yes(D.steal, p);
  }
  return null;
}

/** Пункт боепитания КПП (PlayerController.kppPoint). */
function kppHint(p: Character, ctx: AiContext, d: Dist): UseHint | null {
  const q = ctx.arsenal.points.find((o) => d(o) < ARSENAL.kpp.reach + 12);
  if (!q) return null;
  if (p.profession === 'loader' && ctx.arsenal.cargo(p)) return yes(T.kppPut, q);
  return p.faction === 'cp' || p.faction === 'ota' ? yes(T.kpp, q) : no(T.kppNo, q);
}

/** Академия, штаб ТС, порт, будка, мусор, узлы, починка. */
function serviceHint(p: Character, ctx: AiContext, d: Dist, dayHand: boolean): UseHint | null {
  const eco = ctx.economy;
  const acad = ctx.academy;
  const R = ACADEMY.recruit;
  if (acad?.present && acad.counter && p.faction === 'citizen' && (d(acad.counter) < R.reach + 12 || d(acad.applyAt) < R.reach)) {
    if (p.loyalty < R.minLoyalty && !(acad.urgent() && p.loyalty >= R.urgentLoyalty)) return no(T.enrollNo, acad.counter);
    if (p.law.wanted || !p.law.hasCid) return no(T.enrollPapers, acad.counter);
    return acad.cadets.length >= R.capacity ? no(T.enrollFull, acad.counter) : yes(T.enroll, acad.counter);
  }
  const hq = ctx.cwuHq;
  const shop = ctx.workshop;
  if (hq?.present && (p.faction === 'citizen' || (shop?.enabled && p.faction === 'cwu')) && (d(hq.counter) < REACH + 12 || d(hq.applicantSpot) < REACH + 12)) {
    const at = hq.counter ?? hq.applicantSpot!;
    if (shop?.enabled) return yes(T.hqOrders, at);
    return !hq.head ? no(T.hireNo, at) : hq.vacancy() ? yes(T.hire, at) : no(T.hireFull, at);
  }
  const port = ctx.supply;
  const by = (kind: 'dock' | 'supply' | 'clean') => !!shop?.allows(p, kind);
  if (p.profession === 'packer' || dayHand || by('dock') || p.cart) {
    const k = !p.cart ? port.dockAt(p, SUPPLY.cart.reach) : null;
    if (k) return k.docker && k.docker !== p ? no(T.dockNo, p) : yes(T.dock, p);
    if (p.cart && d(port.store) < REACH + 10) return yes(T.unload, port.store!);
  }
  if (p.profession === 'courier' || dayHand || by('supply')) {
    if (!p.carrying && !p.cart && d(port.store) < REACH) return yes(T.box, port.store!);
    if (p.carrying && (d(ctx.labor.boothDrop) < REACH + 10 || d(eco.window) < REACH + 10)) return ctx.labor.boothCargo(p) ? yes(T.boxDrop, eco.window) : no(T.boxWrong, eco.window);
  }
  const pile = ctx.labor.nearestTrash(p.x, p.y, false, REACH);
  if (pile) return p.profession === 'janitor' || p.faction === 'vort' || by('clean') ? yes(T.clean, pile) : pile.searched ? no(T.searched, pile) : yes(T.search, pile);
  if (p.faction === 'rebel') {
    const node = eco.nodes.find((r) => !r.broken && d(r) < REACH);
    if (node) return yes(T.sabotage, node);
  }
  if (p.faction === 'cwu' && eco.open && d(eco.dispenserSpot) < REACH) {
    if (p.profession !== 'cook') return no(T.serveCook, eco.dispenserSpot);
    return yes(eco.dispenser === p ? T.serveNext : T.serve, eco.dispenserSpot);
  }
  if (p.faction === 'cwu' && p.profession === 'janitor') {
    const spot = eco.repairs.find((r) => r.broken && d(r) < REACH);
    if (spot) return p.inventory.has('toolkit') ? yes(T.repair, spot) : no(T.repairNo, spot);
  }
  return null;
}

/** Дверь с замком (PlayerController.door); knocked — id двери, в которую только что стучали. */
function doorHint(p: Character, ctx: AiContext, knocked: number): UseHint | null {
  const L = ctx.locks;
  const g = L?.enabled ? L.doorNear(p.x, p.y) : null;
  if (!g) return null;
  const lock = L.list[g.lock];
  if (p.home >= 0 && lock.homes.includes(p.home)) return yes(lock.open ? T.doorLock : T.doorOpen, g);
  if (!L.engaged(lock.id) || L.canPass(p, g)) return null;
  // Табличка на двери: чья квартира (systems/Households).
  const plate = ctx.households?.plate(lock.id);
  const say = (text: string) => yes(plate ? `${text} · ${plate}` : text, g);
  if (p.inventory.has('lockpick') && !ctx.households?.bolted(lock.id)) return say(T.doorPick);
  if (knocked === g.id) return say(T.doorKick);
  return say(lock.kind === 'shop' ? T.doorShop : T.doorKnock);
}

/** Человек перед игроком (PlayerController.talkToFront). */
function talkHint(p: Character, ctx: AiContext, front: Front): UseHint | null {
  if (!ctx.relations?.enabled) return null;
  const o = front(RELATIONS.player.reach, (x) => x.alive && !x.downed && !x.isPlayer && !(p.disguised && x.faction === 'cp'));
  if (!o) return null;
  const asks = ctx.relations.asksFood(o);
  const h = asks ? (ctx.economy.hasFood(p) ? yes(T.gift, o) : no(T.giftNo, o)) : o.asleep ? no(T.asleep, o) : yes(T.talk, o);
  h.talk = !asks;
  return h;
}

/** Стоит у самого окна раздачи и ещё не в очереди: E — в очередь, а не разговор с поваром. */
export function queueFirst(p: Character, ctx: AiContext): boolean {
  const eco = ctx.economy;
  if (p.faction === 'cp' || Math.hypot(eco.window.x - p.x, eco.window.y - p.y) > QUEUE_FIRST) return false;
  return (eco.open || !!(ctx.rations?.enabled && ctx.rations.soon)) && !eco.hasBeenServed(p) && !eco.queue.includes(p);
}

/** Очередь за пайком и стойка дежурного Управы. */
function queueHint(p: Character, ctx: AiContext, d: Dist): UseHint | null {
  const eco = ctx.economy;
  const cards = ctx.rations?.enabled ? ctx.rations : null;
  if ((eco.open || !!cards?.soon) && d(eco.window) < 200 && p.faction !== 'cp') {
    return eco.hasBeenServed(p) ? no(T.served, eco.window) : eco.queue.includes(p) ? no(T.queued, eco.window) : yes(T.queue, eco.window);
  }
  const U = ctx.precinct?.present ? ctx.precinct : null;
  const bag = U && !p.weapon ? U.bagNear(p) : null;
  if (bag) return yes(PRECINCT.lines.bagHint, bag.at);
  const lane = U && p.weapon ? U.laneNear(p) : null;
  if (lane) return yes(PRECINCT.lines.laneHint, lane.target);
  const desk = dutyDesk(p, ctx);
  if (!desk || d(desk) >= REACH * 1.5) return null;
  if (p.faction === 'cp') return yes(T.kit, desk);
  return p.law.wanted && p.law.phase === 'none' ? yes(T.surrender, desk) : U ? yes(T.duty, desk) : null;
}

/** Игрок бежит, а бегать ему нельзя, и рядом стража — она (предупредить до того, как увидит). */
export function runWarning(p: Character, ctx: AiContext): Character | null {
  if (!p.alive || p.moveSpeed <= LAW.runSpeed || p.law.phase !== 'none' || p.law.wanted || p.hostile || p.weapon) return null;
  if (FACTIONS[p.faction].authority || p.faction === 'vort' || (p.faction === 'rebel' && !p.disguised) || coverAuthority(p) || loyalistPerk(p, 'run')) return null;
  if (ctx.law.panicking(p) || ctx.map.levelAt(p.x, p.y) !== 'city') return null;
  let best: Character | null = null;
  let bestD: number = RUN_WARN.radius;
  for (const o of ctx.entities.near(p.x, p.y, RUN_WARN.radius, crowd)) {
    const q = Math.hypot(o.x - p.x, o.y - p.y);
    if (o.faction === 'cp' && !o.cadet && o.alive && !o.downed && !o.asleep && q < bestD) {
      bestD = q;
      best = o;
    }
  }
  return best;
}

const crowd: Character[] = [];
