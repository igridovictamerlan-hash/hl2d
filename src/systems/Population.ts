import { LOYALTY } from '../config/loyalty';
import type { Poi } from '../world/GameMap';
import { ARSENAL } from '../config/arsenal';
import { PRISON } from '../config/prison';
import { HOSPITAL } from '../config/hospital';
import { RESPONSE } from '../config/response';
import { ACADEMY } from '../config/academy';
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { FactionId } from '../config/factions';
import { FACTIONS } from '../config/factions';
import { AI } from '../config/ai';
import { randomAnchorAround, randomAnchorInZone, zoneIds } from '../ai/destinations';
import { dist } from '../core/math';
import { KITS, ITEMS, type WeaponId } from '../config/items';
import { cpUnit, CP_UNIT, rebelUnitOf, type CpUnitId } from '../config/factions';
import { PROFESSIONS, type ProfessionId } from '../config/professions';
import { ROSTER } from '../config/roster';
import { FIRETEAMS } from '../config/fireteams';
import { ECONOMY } from '../config/economy';
import { HOUSING } from '../config/housing';
import { HOODS } from '../config/crowd';
import { LABOR } from '../config/labor';
import { CWU_HQ } from '../config/cwuHq';
import { spawnRole, type RoleKind, type RoleSpec } from './Roster';
import { isUniform, refreshClothes } from './Gear';
import { CLOTH_SLOTS } from '../config/clothes';
import { COMMERCE } from '../config/commerce';

/** Выдать набор предметов роли; первое оружие из набора — в руки, магазин заряжен. */
export function equipKit(c: Character, kit: string, ctx: Pick<AiContext, 'combat'>): void {
  // Снаряжение (броня, рюкзак) снимается, одежда остаётся на человеке (видна, пока он выглядит горожанином).
  const kept: Character['gear'] = {};
  for (const s of CLOTH_SLOTS) if (c.gear[s] && !isUniform(c.gear[s]!)) kept[s] = c.gear[s];
  // Форма прежней роли сдана (новую выдаёт issueUniform).
  c.kitUnit = null;
  c.gear = kept;
  refreshClothes(c);
  c.inventory.capacity = ECONOMY.inventorySlots;
  c.inventory.clear();
  c.weapon = null;
  c.mag = 0;
  c.mags = {};
  c.reloadUntil = 0;
  let weapon: WeaponId | null = null;
  for (const [id, qty] of KITS[kit] ?? []) {
    c.inventory.add(id, qty);
    if (!weapon && ITEMS[id].kind === 'weapon') weapon = id as WeaponId;
  }
  if (weapon) ctx.combat.equip(c, weapon);
}

/** Набор юнита ВС по рангу (config/factions.ts, CP_RANKS). */
export function cpKit(rank: number): string {
  return cpUnit(rank).kit;
}

/** Точка в px мира для POI. */
export function poiWorld(ctx: Pick<AiContext, 'map'>, type: Parameters<AiContext['map']['poisOf']>[0], k = 0): { x: number; y: number } | null {
  const p = ctx.map.poisOf(type)[k];
  if (!p) return null;
  const ts = ctx.map.tileSize;
  return { x: (p.x + 0.5) * ts, y: (p.y + 0.5) * ts };
}

/** Свободный проходимый якорь у точки (не ближе minGap к другим персонажам). */
function freeSpot(ctx: AiContext, around: { x: number; y: number }, rMin: number, rMax: number, avoid: ReadonlySet<number>, minGap = 40): { x: number; y: number } | null {
  for (let tries = 0; tries < 200; tries++) {
    const a = rMax <= 0 ? ctx.nav.nearestWalkable(around.x, around.y, 4) : randomAnchorAround(around, ctx, rMin, rMax, avoid);
    if (a < 0 || avoid.has(ctx.nav.zone[a])) continue;
    const x = ctx.nav.worldX(a);
    const y = ctx.nav.worldY(a);
    // Не в камере КПЗ и не в камере тюрьмы.
    if (ctx.law.inAnyCell(x, y, 12)) continue;
    if (ctx.entities.list.some((c) => dist(c.x, c.y, x, y) < minGap)) continue;
    return { x, y };
  }
  return null;
}

function randomRank(ctx: AiContext, faction: FactionId, maxRank: number): number {
  const n = FACTIONS[faction].ranks?.length ?? 1;
  // Младших рангов больше: берём минимум из двух бросков.
  return Math.min(ctx.rng.int(0, Math.min(maxRank, n - 1)), ctx.rng.int(0, Math.min(maxRank, n - 1)));
}

/** Роль бойца армии сопротивления по профессии (глава, HYDRA — свои виды). */
export function armySpec(profession: ProfessionId, kit: string, rank: number): RoleSpec {
  const kind: RoleKind = profession === 'rebel_leader' ? 'leader' : profession.startsWith('hydra') || profession === 'commando' ? 'hydra' : 'army';
  return { kind, faction: 'rebel', profession, division: null, rank, kit };
}

/** Набор бойца армии по профессии. */
export function armyKit(profession: ProfessionId): string {
  return PROFESSIONS[profession].kit ?? 'rebel_soldier';
}

/**
 * Заселение — постоянный состав мира, как игроки на сервере (config/roster.ts, AI.population):
 * граждане (часть у площади; воры, отбросы, бандиты, беглецы), ТС по профессиям, поднадзорные,
 * подпольщики, патрули ВС, часовые на всех постах КПП и медики, резерв OTA на ГЭС,
 * Комендант, армия сопротивления в лагере (глава, ветераны, солдаты, пиро, подрывник, HYDRA),
 * партизаны и торговец в схроне. У каждого — роль (RoleSpec): погибнув, он появляется снова.
 * scale — множитель городских ролей (config/population.ts): рабочие ТС, поднадзорные, посты и патрули ВС,
 * следователи и техники, бойцы банд, санитары и предел найма ТС (граждан задаёт citizens). 1 — прежний состав.
 */
export function spawnPopulation(ctx: AiContext, citizens: number, scale = 1): void {
  const P = AI.population;
  // Сколько при множителе: при 1 — ровно как в конфиге; было хоть одно — останется хоть одно.
  const sc = (n: number): number => (scale === 1 ? n : n > 0 ? Math.max(1, Math.round(n * scale)) : 0);
  const civAvoid = zoneIds(ctx, ['nexus', 'cells', 'restricted', 'ges', 'checkpoint', 'outlands', 'wasteland', 'rebel_camp', 'arsenal', 'prison', 'academy', 'hospital', 'entry']);
  const plaza = poiWorld(ctx, 'plaza_center') ?? { x: ctx.map.worldWidth / 2, y: ctx.map.worldHeight / 2 };
  const anywhere = { x: ctx.map.worldWidth / 2, y: ctx.map.worldHeight / 2 };
  // Силовой блок — постоянный состав: не нашлось места у точки — появляется там же, где при возрождении.
  const put = (spec: RoleSpec, at: { x: number; y: number } | null): Character | null =>
    at ? spawnRole(ctx, spec, at) : spec.faction === 'cp' ? spawnRole(ctx, spec) : null;

  const nearPlaza = Math.min(6, citizens);
  // Особые жители — в конце списка (не у площади).
  const special: ProfessionId[] = [];
  for (const [prof, share] of [['thief', P.thiefShare], ['outcast', P.outcastShare], ['bandit', P.banditShare], ['fugitive', P.fugitiveShare]] as [ProfessionId, number][]) {
    for (let k = 0; k < Math.round(citizens * share); k++) special.push(prof);
  }
  const residents: Character[] = [];
  for (let k = 0; k < citizens; k++) {
    const spot = k < nearPlaza ? freeSpot(ctx, plaza, 3, 22, civAvoid) : freeSpot(ctx, anywhere, 0, 110, civAvoid);
    const j = k - (citizens - special.length);
    const prof: ProfessionId = j >= 0 ? special[j] : 'citizen';
    const c = put({ kind: 'citizen', faction: 'citizen', profession: prof, division: null, rank: 0, kit: PROFESSIONS[prof].kit ?? 'citizen' }, spot);
    if (!c) continue;
    // Отбросы общества — без лояльности к Протекторату; беглец — без паспорта и в розыске.
    if (prof === 'outcast' || prof === 'bandit') c.loyalty = Math.min(c.loyalty, -10);
    if (prof === 'fugitive') {
      c.loyalty = Math.min(c.loyalty, -20);
      c.law.hasCid = false;
      ctx.law.declare(c, 'fugitive');
    }
    // Часть обычных граждан — лоялисты (ходят в канцелярию Управы на бумажную работу).
    if (prof === 'citizen' && ctx.rng.chance(P.loyalistShare)) {
      c.loyalty = Math.round(ctx.rng.range(P.loyalistLoyalty[0], P.loyalistLoyalty[1]));
      // Лоялист не в розыске (случайный розыск при создании — factory — ему не к лицу).
      if (c.law.wanted && c.loyalty >= LOYALTY.uniform.min) ctx.law.pardon(c);
    }
    if (c.role) c.role.loyalty = c.loyalty;
    if (prof !== 'fugitive') residents.push(c);
  }
  const dock = ctx.supply?.shift;
  const none0 = new Set<number>();
  const cwuList = scaledList(P.cwuProfessions, scale);
  // Торговля (systems/Commerce): курьеров — по числу точек, куда возят товар, докеров — сколько нужно складу ТС
  // (не меньше, чем в списке).
  const com = ctx.commerce?.enabled ? ctx.commerce : null;
  if (com) {
    for (const [prof, need] of [['courier', com.couriers], ['packer', COMMERCE.packers]] as const) {
      const have = cwuList.filter((p) => p === prof).length;
      for (let k = have; k < sc(need); k++) cwuList.push(prof);
    }
  }
  for (const prof of cwuList) {
    const depot = (prof === 'loader' || prof === 'armorer') && ctx.arsenal?.waitSpot;
    const at = prof === 'packer' && dock ? freeSpot(ctx, dock, 0, 8, civAvoid) : depot ? freeSpot(ctx, depot, 0, 4, none0, 20) : freeSpot(ctx, plaza, 3, 30, civAvoid);
    put({ kind: 'cwu', faction: 'cwu', profession: prof, division: null, rank: 0, kit: PROFESSIONS[prof].kit ?? 'cwu' }, at);
  }
  // Глава ТС — за столом в кабинете штаба.
  const hqDesk = ctx.cwuHq?.desk;
  if (hqDesk) put({ kind: 'cwu', faction: 'cwu', profession: 'cwu_head', division: null, rank: 0, kit: 'cwu_head' }, freeSpot(ctx, hqDesk, 0, 2, new Set(), 16) ?? hqDesk);
  // Лавки и кафе проспекта — продавец ТС за каждым прилавком; в общей столовой — повар у котла.
  const shops = ctx.shops;
  if (shops) {
    for (const s of shops.staffed) {
      const c = put({ kind: 'cwu', faction: 'cwu', profession: 'vendor', division: null, rank: 0, kit: PROFESSIONS.vendor.kit ?? 'cwu' }, s.vendorSpot);
      if (c) s.vendor = c;
    }
    if (shops.cookSpot) {
      const c = put({ kind: 'cwu', faction: 'cwu', profession: 'canteen_cook', division: null, rank: 0, kit: PROFESSIONS.canteen_cook.kit ?? 'cwu' }, shops.cookSpot);
      if (c) shops.cook = c;
    }
  }
  // Бар «Перекат»: бармен, официант, вышибала, музыкант.
  const bar = ctx.tavern;
  if (bar?.present && bar.enabled) {
    for (const prof of ['barman', 'bar_waiter', 'bouncer', 'musician'] as const) {
      const at = bar.spots[prof === 'bar_waiter' ? 'waiter' : prof] ?? bar.spots.outside!;
      const c = put({ kind: 'citizen', faction: 'citizen', profession: prof, division: null, rank: 0, kit: 'citizen' }, at);
      if (c?.law.wanted) ctx.law.pardon(c);
    }
  }
  // Жители — семьями: фамилия, цвет повязки, дом (Арбат, общежитие или особняк). Рабочие ТС — на работе.
  ctx.families?.assign(ctx.households?.enabled ? ctx.households.familyPool(residents) : residents);
  for (let k = 0; k < sc(P.vorts); k++) {
    put({ kind: 'vort', faction: 'vort', profession: 'vort_slave', division: null, rank: 0, kit: 'vort' }, freeSpot(ctx, anywhere, 10, 110, civAvoid));
  }
  // Подпольщики в городе — без оружия на виду.
  for (let k = 0; k < P.rebels; k++) {
    put({ kind: 'citizen', faction: 'rebel', profession: 'rebel_soldier', division: null, rank: randomRank(ctx, 'rebel', 4), kit: 'citizen' }, freeSpot(ctx, anywhere, 40, 110, civAvoid));
  }
  const nexus = poiWorld(ctx, 'nexus_gate') ?? plaza;
  const none = new Set<number>();
  const C = ROSTER.cp;
  const cpSpec = (kind: RoleSpec['kind'], unit: CpUnitId, extra: Partial<RoleSpec> = {}): RoleSpec => {
    const rank = CP_UNIT[unit];
    return { kind, faction: 'cp', profession: null, division: cpUnit(rank).group, rank, kit: cpUnit(rank).kit, ...extra };
  };
  const cityAvoid = zoneIds(ctx, ['nexus', 'cells', 'checkpoint', 'outlands', 'wasteland', 'rebel_camp', 'restricted', 'ges', 'arsenal', 'prison', 'academy', 'hospital', 'entry']);
  const patrolAvoid = zoneIds(ctx, ['checkpoint', 'outlands', 'wasteland', 'rebel_camp', 'entry']);
  // RCT.PCU на постах: у ворот Управы (лицом наружу) и в людных местах — площадь и улицы.
  const inside = zoneIds(ctx, ['nexus', 'cells']);
  // Нет места у самой точки — чуть дальше, в крайнем случае у площади: состав постов всегда полный.
  const postSpot = (p: { x: number; y: number }, r0: number, r1: number, avoid: ReadonlySet<number>) =>
    freeSpot(ctx, p, r0, r1, avoid, 28) ?? freeSpot(ctx, p, r0, r1 * 3, avoid, 20) ?? freeSpot(ctx, plaza, 2, 30, cityAvoid, 16);
  // RCT у ворот Управы — вахтёры (пропускной режим: внутрь — по пропуску).
  // Участок просторного города — свои посты (config/precinct.ts): гнёзда, досмотр, двери, турникет, стойка, патруль.
  const post = ctx.precinct?.present ? ctx.precinct.posts : [];
  for (const p of post) {
    const at = { x: p.x, y: p.y };
    put(cpSpec('post', p.unit, { post: at, facing: p.facing, access: 'nexus', precinct: p.id, border: p.id === 'check' || undefined }), freeSpot(ctx, at, 0, 1, none, 12) ?? at);
  }
  for (let k = 0; k < (post.length ? 0 : C.nexusPosts); k++) {
    const at = postSpot(nexus, 2, 4, inside);
    if (at) put(cpSpec('post', 'rct', { post: at, facing: Math.atan2(at.y - nexus.y, at.x - nexus.x), access: 'nexus' }), at);
  }
  // Академия ВС: вахтёры RCT у турникета, инструкторы PCU.INS (начальник курса — за столом).
  const acad = ctx.academy;
  if (acad?.present) {
    for (const p of acad.posts.slice(0, ACADEMY.vakhta)) {
      const post = { x: p.x, y: p.y };
      put(cpSpec('post', 'rct', { post, facing: p.facing, access: 'academy' }), freeSpot(ctx, post, 0, 1, none0, 16) ?? post);
    }
    const desk = acad.desk ?? acad.placCenter;
    for (let k = 0; k < ACADEMY.instructors && desk; k++) put(cpSpec('instructor', 'instr'), freeSpot(ctx, desk, 0, 3, none0, 20) ?? desk);
  }
  // Блок-посты на стене Верхнего города: RCT проверяют документы, дежурные SU.03 — за столом досмотра и в огневой точке;
  // у ворот ГЭС — по RCT на место часового.
  const facingOf = (p: Poi) => (p.face === 'W' ? Math.PI : p.face === 'E' ? 0 : p.face === 'N' ? -Math.PI / 2 : Math.PI / 2);
  for (const p of [...ctx.map.poisOf('border_post'), ...ctx.map.poisOf('border_duty'), ...ctx.map.poisOf('ges_post')]) {
    const post = { x: (p.x + 1) * ctx.map.tileSize, y: (p.y + 1) * ctx.map.tileSize };
    const border = p.type !== 'ges_post';
    put(cpSpec('post', p.type === 'border_duty' ? 'su3' : 'rct', { post, facing: facingOf(p), border }), freeSpot(ctx, post, 0, 2, none0, 16) ?? post);
  }
  for (let k = 0; k < sc(C.publicPosts); k++) {
    const onPlaza = k % 2 === 0;
    let at: { x: number; y: number } | null = null;
    if (onPlaza) at = postSpot(plaza, 4, 8, cityAvoid);
    else {
      const a = randomAnchorInZone(ctx, 'avenue');
      at = a >= 0 ? { x: ctx.nav.worldX(a), y: ctx.nav.worldY(a) } : postSpot(plaza, 6, 12, cityAvoid);
    }
    if (at) put(cpSpec('post', 'rct', { post: at, facing: ctx.rng.range(0, Math.PI * 2) }), at);
  }
  // Патрульные группы: ведущий PCU.02 или сержант PCU.01, за ним PCU.03; следователи SU.01 — в группах.
  const squadAt: ({ x: number; y: number } | null)[] = [];
  const squads = sc(C.squads);
  for (let s = 0; s < squads; s++) {
    const at = freeSpot(ctx, anywhere, 0, 110, patrolAvoid) ?? postSpot(plaza, 3, 12, cityAvoid);
    squadAt.push(at);
    if (!at) continue;
    put(cpSpec('squad', s % 2 === 0 ? 'pcu2' : 'pcu1', { squad: s, lead: true }), at);
    for (let k = 0; k < C.squadFollowers; k++) put(cpSpec('squad', 'pcu3', { squad: s, lead: false }), freeSpot(ctx, at, 0, 3, patrolAvoid, 24));
  }
  for (let k = 0; k < sc(C.investigators); k++) {
    const s = k % Math.max(1, squads);
    // Следователь — сразу при своей группе.
    const at = squadAt[s];
    put(cpSpec('squad', 'su1', { squad: s, lead: false }), at ? freeSpot(ctx, at, 0, 4, patrolAvoid, 24) : freeSpot(ctx, anywhere, 0, 110, patrolAvoid));
  }
  for (let k = 0; k < sc(C.technicians); k++) put(cpSpec('tech', 'su2'), freeSpot(ctx, anywhere, 0, 110, patrolAvoid));
  // Командование в Управе: офицеры на плацу, инспекторы у канцелярии, охрана и глава — у кабинета.
  const yard = poiWorld(ctx, 'nexus_yard') ?? nexus;
  const office = poiWorld(ctx, 'nexus_desk') ?? nexus;
  const desk = poiWorld(ctx, 'clerk_desk') ?? ctx.precinct?.desks[0] ?? office;
  // Комендант — первым, за своим столом (охрана и глава встают рядом).
  if (P.admin > 0) {
    const desk = poiWorld(ctx, 'nexus_desk');
    if (desk) put({ kind: 'admin', faction: 'admin', profession: null, division: null, rank: 0, kit: 'admin' }, freeSpot(ctx, desk, 0, 0, none, 10));
  }
  for (let k = 0; k < C.officers; k++) put(cpSpec('officer', 'ofc'), freeSpot(ctx, yard, 0, 4, none, 30));
  for (let k = 0; k < C.inspectors; k++) put(cpSpec('inspector', 'insp'), freeSpot(ctx, desk, 0, 3, none, 24));
  for (let k = 0; k < C.guards; k++) put(cpSpec('bodyguard', 'guard'), freeSpot(ctx, office, 0, 4, none, 24));
  for (let k = 0; k < C.epu; k++) put(cpSpec('epu', 'epu'), freeSpot(ctx, office, 0, 2, none, 24));
  // Склад Протектората на окраине: кладовщик SU.QM за столом (лицом к окну выдачи), охрана SU.GUARD на постах.
  const ars = ctx.arsenal;
  if (ars?.present && ars.desk) {
    const face = ars.window ? Math.atan2(ars.window.y - ars.desk.y, ars.window.x - ars.desk.x) : 0;
    const seat = ars.deskSpot ?? ars.desk;
    put(cpSpec('qm', 'qm', { post: seat, facing: face }), seat);
    for (const p of ars.posts.slice(0, ARSENAL.guards)) {
      const post = { x: p.x, y: p.y };
      put(cpSpec('depot', 'guard', { post, facing: p.facing, access: 'depot' }), freeSpot(ctx, post, 0, 1, none, 16) ?? post);
    }
    // Экипаж конвоя — в караулке склада, у каждого своё место.
    const C = ARSENAL.convoy;
    for (let k = 0; k < C.crew && ars.crewSpots.length; k++) {
      const post = ars.crewSpots[k % ars.crewSpots.length];
      put(cpSpec('convoy', C.unit, { post, facing: ctx.rng.range(0, Math.PI * 2) }), post);
    }
  }
  // Тюрьма Протектората: охрана SU.GUARD на постах (двор и коридор), начальник — третий инспектор SU.INSP.
  const pr = ctx.prison;
  if (pr?.present) {
    for (const p of pr.posts.slice(0, PRISON.guards)) {
      const post = { x: p.x, y: p.y };
      put(cpSpec('jailer', PRISON.guardUnit, { post, facing: p.facing, access: 'prison' }), freeSpot(ctx, post, 0, 1, none, 16) ?? post);
    }
    const desk = pr.desk ?? pr.center;
    if (desk) put(cpSpec('warden', PRISON.wardenUnit), freeSpot(ctx, desk, 0, 2, none, 16) ?? desk);
  }
  // Гарнизоны КПП: спецназ SU.03 на всех постах обоих дворов лицом к пустоши, RCT.PCU в проходной,
  // медик SU.02 в бункере.
  for (const f of ctx.war.fronts) {
    f.posts.slice(0, P.cpPerCheckpoint).forEach((post) => {
      const facing = Math.atan2(f.exit.y - post.y, f.exit.x - post.x);
      put(cpSpec('guard', 'su3', { front: f.index, post, facing }), freeSpot(ctx, post, 0, 0, none, 20));
    });
    // Гарнизон сверх постов — у блоков и стен обоих дворов (WAR.battle.garrison).
    for (const post of ctx.war.garrisonSpots(f)) {
      const facing = Math.atan2(f.exit.y - post.y, f.exit.x - post.x);
      put(cpSpec('guard', 'su3', { front: f.index, post, facing }), freeSpot(ctx, post, 0, 0, none, 20));
    }
    // Проходная со стороны города: RCT.PCU на постах лицом к КПП — проверяют входящих.
    for (const post of f.gatePosts) {
      const facing = Math.atan2(f.innerGate.y - post.y, f.innerGate.x - post.x);
      put(cpSpec('gate', 'rct', { front: f.index, post, facing }), freeSpot(ctx, post, 0, 0, none, 20));
    }
    if (f.bunker.length) {
      const a = ctx.rng.pick(f.bunker);
      const st = { x: ctx.nav.worldX(a), y: ctx.nav.worldY(a) };
      put(cpSpec('medic', 'su2', { front: f.index, station: st }), freeSpot(ctx, st, 0, 0, none, 20));
    }
  }
  // OTA: командир OTA.KING и бойцы OTA.ALPHA (часть — с дробовиками) — резерна ГЭС.
  for (const [prof, n] of ROSTER.ota) {
    for (let k = 0; k < n; k++) {
      const kit = prof === 'ota_king' ? 'ota_king' : ctx.rng.chance(ROSTER.otaShotgunChance) ? 'ota_shotgun' : 'ota_alpha';
      put({ kind: 'ota', faction: 'ota', profession: prof, division: null, rank: 0, kit }, freeSpot(ctx, nexus, 1, 5, none, 24));
    }
  }
  // Армия сопротивления — в лагере в пустоши.
  const camp = poiWorld(ctx, 'rebel_camp');
  if (camp) {
    const outsideCamp = new Set(ctx.map.zones.filter((z) => z.kind !== 'rebel_camp').map((z) => z.id));
    for (const [prof, n] of [...ROSTER.army, ...ROSTER.hydra]) {
      for (let k = 0; k < n; k++) {
        const spec = armySpec(prof, armyKit(prof), rebelUnitOf(prof)?.rank ?? 0);
        // Глава восстания — Патрик.
        if (prof === 'rebel_leader') spec.name = ROSTER.leaderName;
        put(spec, freeSpot(ctx, camp, 0, 9, outsideCamp, 20));
      }
    }
  }
  // Схрон партизан в канализации: партизаны и торговец чёрного рынка.
  ctx.insurgency?.populate();
  // Банды: авторитет у общака и бойцы по комнатам своей общаги.
  ctx.gangs?.populate(scale);
  // Санитары и предел найма ТС — по населению.
  if (ctx.labor) ctx.labor.crematorCount = sc(LABOR.cremator.count);
  if (ctx.cwuHq) ctx.cwuHq.maxWorkers = sc(CWU_HQ.hire.maxWorkers);
  if (ctx.supply) ctx.supply.scale = scale;
  // Свой дом — каждому жителю (семьи уже заселены), явка — каждому подпольщику.
  settleAll(ctx);
  // Штаб ТС: сколько граждан было (город не пустеет от найма — CWU_HQ.hire.minCitizenShare).
  if (ctx.cwuHq) ctx.cwuHq.citizensAtStart = ctx.entities.list.filter((c) => c.faction === 'citizen').length;
  // Приток жителей: граждан меньше, чем было в начале (ушли в академию, в ТС, к повстанцам) — приезжают новые.
  if (ctx.roster) ctx.roster.baseline = ctx.entities.list.filter((c) => !c.isPlayer && c.faction === 'citizen' && c.role?.kind === 'citizen').length;
  // Одежда по достатку дома (свой поток случайности).
  ctx.wardrobe?.dressAll();
  // Живые люди: знакомства, дружба и вражда с первой минуты (семьи, соседи, банды, сослуживцы, товарищи).
  ctx.relations?.seed();
  // Городская больница (медслужба включена): рекруты RCT на постах у входа, медики SU.02 в ординаторской. Последними —
  // случайность заселения остального города та же, что без больницы.
  const hosp = ctx.hospital;
  if (hosp?.active) {
    const H = HOSPITAL.staff;
    for (const p of hosp.posts.slice(0, H.posts)) {
      const post = { x: p.x, y: p.y };
      put(cpSpec('post', 'rct', { post, facing: p.facing, hospital: true }), freeSpot(ctx, post, 0, 1, none, 16) ?? post);
    }
    for (let k = 0; k < H.cpMedics; k++) {
      const at = hosp.hub[k % Math.max(1, hosp.hub.length)] ?? hosp.door;
      if (at) put(cpSpec('hmedic', 'su2'), freeSpot(ctx, at, 0, 2, none, 16) ?? at);
    }
  }
  // Группы реагирования SU.03 в Управе (операции включены): у входов и в казарме; штурмовой (второй) — с дробовиком.
  const resp = ctx.response;
  if (resp?.active) {
    const S = RESPONSE.swat;
    for (let t = 0; t < S.teams; t++) {
      for (let k = 0; k < S.size; k++) {
        const r = resp.restSpot(t, k);
        const at = r ? { x: r.x, y: r.y } : nexus;
        put(cpSpec('swat', 'su3', { squad: t, lead: k === 0, kit: k === 1 ? 'cp_swat_breach' : 'cp_swat' }), freeSpot(ctx, at, 0, 2, none, 16) ?? at);
      }
    }
  }
  // Въездной КПП: свой гарнизон (config/entry.ts) — после остальных: заселение города от него не меняется.
  for (const p of ctx.entry?.posts ?? []) {
    const at = { x: p.x, y: p.y };
    put(cpSpec('post', p.unit, { post: at, facing: p.facing, access: 'entry', entry: p.id, border: p.id === 'check' || undefined }), at);
  }
  // Пополнение армии — в лагерь, последними (ROSTER.armyExtra): заселение города от него не меняется.
  if (camp) {
    const outsideCamp = new Set(ctx.map.zones.filter((z) => z.kind !== 'rebel_camp').map((z) => z.id));
    for (const [prof, n] of ctx.fireteams?.enabled ? [...ROSTER.armyExtra, ...FIRETEAMS.army.extra] : ROSTER.armyExtra) {
      for (let k = 0; k < n; k++) put(armySpec(prof, armyKit(prof), rebelUnitOf(prof)?.rank ?? 0), freeSpot(ctx, camp, 0, 9, outsideCamp, 20));
    }
  }
}

/**
 * Список ролей при множителе: при 1 — как есть; иначе каждой профессии round(n × scale), но не меньше одной,
 * по кругу в прежнем порядке (повара, фасовщики, курьеры… — чередуясь).
 */
function scaledList<T>(list: readonly T[], scale: number): T[] {
  if (scale === 1) return [...list];
  const counts = new Map<T, number>();
  for (const p of list) counts.set(p, (counts.get(p) ?? 0) + 1);
  const left = new Map<T, number>();
  for (const [p, n] of counts) left.set(p, Math.max(1, Math.round(n * scale)));
  const out: T[] = [];
  for (let more = true; more; ) {
    more = false;
    for (const p of counts.keys()) {
      const n = left.get(p)!;
      if (n <= 0) continue;
      out.push(p);
      left.set(p, n - 1);
      more = true;
    }
  }
  return out;
}

/** Место работы жителя (дом ищется поближе к нему) или null. */
export function workplaceOf(ctx: AiContext, c: Character): { x: number; y: number } | null {
  switch (c.profession) {
    case 'vendor':
      return ctx.shops?.shops.find((s) => s.vendor === c)?.front ?? null;
    case 'barman':
    case 'bar_waiter':
    case 'bouncer':
    case 'musician':
      return ctx.tavern?.spots.outside ?? null;
    case 'canteen_cook':
      return ctx.shops?.cookSpot ?? null;
    case 'loader':
    case 'armorer':
      return ctx.arsenal?.waitSpot ?? null;
    case 'packer':
      return ctx.supply?.waitSpot ?? ctx.supply?.store ?? ctx.cwuHq?.desk ?? null;
    case 'courier':
    case 'cwu_head':
      return ctx.supply?.store ?? ctx.cwuHq?.desk ?? null;
    case 'cook':
      return ctx.economy.window;
    default:
      return null;
  }
}

/** Жители (граждане, ТС, поднадзорные) и подпольщики — кто живёт в городе. */
export function needsHome(c: Character): boolean {
  if (c.isPlayer) return false;
  if (c.faction === 'citizen' || c.faction === 'cwu' || c.faction === 'vort') return true;
  return c.role?.kind === 'partisan' || c.role?.kind === 'agent';
}

/**
 * Заселить всех без дома (Housing.house: у места работы, подполье — явки) и часть горожан сразу
 * поставить у себя дома (HOUSING.startHome) — выходят на улицу из своих дверей.
 */
export function settleAll(ctx: AiContext): void {
  const H = ctx.housing;
  if (!H) return;
  // Домохозяйства (systems/Households): кто-то живёт на улице, у остальных дома — деньги и вещи по достатку.
  const hh = ctx.households?.enabled ? ctx.households : null;
  const street = hh?.pickHomeless();
  for (const c of ctx.entities.list) if (needsHome(c) && c.home < 0 && !street?.has(c)) H.house(c, workplaceOf(ctx, c));
  hh?.stockAll();
  if (hh && street) {
    for (const c of street) {
      const n = hh.nookOf(c);
      if (n) [c.x, c.y] = [c.prevX, c.prevY] = [n.x, n.y];
    }
  }
  // Куда горожанину не встать на старте (как в CitizenBrain): режимные объекты, фронт, пустошь.
  const closed = ctx.hoods?.enabled ? zoneIds(ctx, ['nexus', 'cells', 'restricted', 'ges', 'checkpoint', 'outlands', 'wasteland', 'rebel_camp', 'arsenal', 'prison', 'academy', 'entry']) : null;
  for (const c of ctx.entities.list) {
    if (c.isPlayer || c.faction !== 'citizen' || c.profession !== 'citizen' || c.home < 0) continue;
    const d = H.of(c)!;
    if (!ctx.rng.chance(HOUSING.startHome)) {
      // Люди живут своим районом: не дома — на улице у дома (HOODS.start), а не где попало.
      if (!closed) continue;
      const a = randomAnchorAround(d.at, ctx, HOODS.start[0], HOODS.start[1], closed);
      if (a < 0) continue;
      c.x = c.prevX = ctx.nav.worldX(a);
      c.y = c.prevY = ctx.nav.worldY(a);
      continue;
    }
    const p = ctx.rng.pick(d.spots);
    if (ctx.entities.list.some((o) => o !== c && Math.hypot(o.x - p.x, o.y - p.y) < 20)) continue;
    c.x = c.prevX = p.x;
    c.y = c.prevY = p.y;
  }
}

/** Где появляется игрок в выбранной роли. */
export function roleSpawn(ctx: AiContext, faction: FactionId, profession: ProfessionId | null = null): { x: number; y: number } {
  const plaza = poiWorld(ctx, 'plaza_center') ?? { x: ctx.map.worldWidth / 2, y: ctx.map.worldHeight / 2 };
  const none = new Set<number>();
  let spot: { x: number; y: number } | null = null;
  if (faction === 'cp') {
    const desk = poiWorld(ctx, 'nexus_desk');
    if (desk) spot = freeSpot(ctx, desk, 1, 4, none, 30);
  } else if (faction === 'rebel' && (profession === 'partisan' || profession === 'spec_agent') && ctx.insurgency?.base) {
    // Партизан начинает в схроне в канализации.
    spot = freeSpot(ctx, ctx.insurgency.base, 0, 6, none, 30);
  } else if (faction === 'rebel' && poiWorld(ctx, 'rebel_camp')) {
    // Армия сопротивления — в лагере в пустоши.
    spot = freeSpot(ctx, poiWorld(ctx, 'rebel_camp')!, 0, 6, none, 30);
  } else if (faction === 'rebel') {
    // Подальше от Управы, в жилых кварталах.
    const avoid = zoneIds(ctx, ['nexus', 'cells', 'restricted', 'ges', 'checkpoint', 'outlands', 'plaza', 'avenue', 'wasteland', 'rebel_camp', 'arsenal', 'prison', 'academy', 'entry']);
    const nexus = poiWorld(ctx, 'nexus_gate') ?? plaza;
    for (let k = 0; k < 20 && !spot; k++) {
      const s = freeSpot(ctx, { x: ctx.map.worldWidth / 2, y: ctx.map.worldHeight / 2 }, 20, 110, avoid);
      if (s && dist(s.x, s.y, nexus.x, nexus.y) > 700) spot = s;
    }
  }
  if (!spot) spot = freeSpot(ctx, plaza, 0, 8, zoneIds(ctx, ['nexus', 'cells']), 30);
  if (!spot) {
    const a = ctx.nav.nearestWalkable(plaza.x, plaza.y, 10);
    spot = { x: ctx.nav.worldX(a), y: ctx.nav.worldY(a) };
  }
  return spot;
}
