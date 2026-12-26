/** Описание системы — docs/academy.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import { CpBrain } from '../ai/brains/CpBrain';
import { STAFFING } from '../config/staffing';
import { ZONE_NAMES } from '../config/names';
import type { PrecinctPostId } from '../config/precinct';
import type { EntryPostId } from '../config/entry';
import { cpUnit, CP_UNIT, type CpUnitId } from '../config/factions';
import { KITS, ITEMS, type ItemId } from '../config/items';
import { brainFor, spawnRole, type RoleSpec } from './Roster';

/** Должность в штатном расписании силового блока: роль (пост, группа, КПП…) и кто её занимает. */
export interface StaffSlot {
  id: number;
  spec: RoleSpec;
  holder: Character | null;
  /** С какого времени свободна (−1 — занята). */
  vacantSince: number;
}

/** «КПП «Север»» по номеру фронта (имя зоны без «Пограничный»). */
function cpName(front: number | undefined): string {
  return (ZONE_NAMES.checkpoints[front ?? 0] ?? ZONE_NAMES.checkpoints[0]).replace(/^Пограничный\s+/, '');
}

const PRECINCT_POST: Record<PrecinctPostId, string> = { nest: 'часовой у Управы', check: 'досмотр у Управы', door: 'пост у дверей Управы', turnstile: 'вахта Управы', clerk: 'дежурный по Управе', patrol: 'патруль у Управы' };

const ENTRY_POST: Record<EntryPostId, string> = {
  tower: 'стрелок на вышке', nest: 'часовой в гнезде', boom: 'пост у шлагбаума', door: 'пост у двери', queue: 'порядок в очереди', window: 'инспектор у окна', chief: 'начальник КПП', search: 'досмотр', cell: 'изолятор', armory: 'оружейная',
  reserve: 'дежурное звено', medic: 'медик', clerk: 'выдача бумаг', truck: 'досмотр машин', gate: 'ворота в город', check: 'проверка документов', block: 'блок-пост на магистрали', patrolOut: 'патруль у очереди', patrolIn: 'патруль двора', patrolRoad: 'патруль магистрали', rounds: 'офицер смены',
};

/** Описание должности для журнала: «пост у Управы», «ведущий группы 2»… */
export function postName(spec: RoleSpec): string {
  switch (spec.kind) {
    case 'post': return spec.entry ? `въездной КПП: ${ENTRY_POST[spec.entry]}` : spec.precinct ? PRECINCT_POST[spec.precinct] : spec.access === 'nexus' ? 'вахта Управы' : spec.access === 'academy' ? 'вахта академии' : spec.hospital ? 'пост у больницы' : 'наряд в городе';
    case 'hmedic': return 'медик больницы';
    case 'swat': return spec.lead ? `ведущий группы реагирования ${(spec.squad ?? 0) + 1}` : `группа реагирования ${(spec.squad ?? 0) + 1}`;
    case 'gate': return `проходная ${cpName(spec.front)}`;
    case 'guard': return `пост на ${cpName(spec.front)}`;
    case 'medic': return 'медпункт КПП';
    case 'squad': return spec.lead ? `ведущий группы ${(spec.squad ?? 0) + 1}` : `группа ${(spec.squad ?? 0) + 1}`;
    case 'officer': return 'офицер патрульной службы';
    case 'tech': return 'техник со сканером';
    case 'inspector': return 'инспекция';
    case 'bodyguard': return 'охрана';
    case 'epu': return 'глава силового блока';
    case 'qm': return 'кладовщик склада';
    case 'depot': return 'охрана склада';
    case 'convoy': return 'конвой склада';
    case 'jailer': return 'охрана тюрьмы';
    case 'warden': return 'начальник тюрьмы';
    case 'instructor': return 'инструктор академии';
    default: return 'служба';
  }
}

/**
 * Штатное расписание силового блока: ВС не возрождаются. У каждого юнита — должность (StaffSlot); погиб —
 * должность свободна, через STAFFING.wait с её занимает лучший из младших (STAFFING.from) по баллам —
 * заслуги + выслуга. Его прежняя должность освобождается — и так вниз до RCT, которых пополняют выпускники
 * академии (reserve). Никто не набрал minScore за actingAfter с — назначают лучшего «врио». Игрока повышают
 * только по баллам (событие promoted).
 */
export class Staffing {
  readonly slots: StaffSlot[] = [];
  /** Выпускники академии без должности (RCT в резерве — дневальные академии). */
  readonly reserve: Character[] = [];
  readonly stats = { promotions: 0, acting: 0, vacated: 0, graduates: 0, playerPromotions: 0, drafts: 0, drafted: 0 };
  /** Выключено — должности не разбираются (тесты). */
  enabled = true;
  /** Переброска рекрутов из Центра при нехватке штата (STAFFING.reinforce); выключено — только академия. */
  reinforce = true;
  private next = 0;
  private nextDraft: number = STAFFING.reinforce.firstAfter;
  /** Когда прибыл каждый переброшенный (для лимита за сутки). */
  private draftTimes: number[] = [];

  constructor(private readonly ctx: AiContext) {
    ctx.combat.deathListeners.push((c) => this.onDeath(c));
  }

  private get now(): number {
    return this.ctx.law.now;
  }

  /** Новый юнит (по роли) — должность в расписание; заслуги прошлых лет — у начального состава. */
  adopt(c: Character): void {
    const kind = c.role?.kind;
    if (!c.role || c.faction !== 'cp' || kind === 'cadet' || kind === 'reserve' || this.slotOf(c)) return;
    this.slots.push({ id: this.slots.length, spec: { ...c.role }, holder: c, vacantSince: -1 });
    const [lo, hi] = STAFFING.startMerit[cpUnit(c.rank).unit];
    if (c.merit === 0) c.merit = Math.round(this.ctx.rng.range(lo, hi));
    c.serviceSince = this.now;
  }

  slotOf(c: Character): StaffSlot | null {
    for (const s of this.slots) if (s.holder === c) return s;
    return null;
  }

  /** Баллы для повышения: заслуги + выслуга. */
  score(c: Character): number {
    return c.merit + ((this.now - c.serviceSince) / 60) * STAFFING.perMinute;
  }

  /** Заслуги (+) или проступок (−) юнита ВС. */
  merit(c: Character | null | undefined, pts: number): void {
    if (!c || c.faction !== 'cp' || c.cadet) return;
    c.merit = Math.max(0, c.merit + pts);
  }

  /** Сколько должностей занято (доля). */
  get staffed(): number {
    return this.slots.length ? this.slots.filter((s) => s.holder).length / this.slots.length : 1;
  }

  /** Свободные должности (всего или юнита). */
  vacancies(unit?: CpUnitId): StaffSlot[] {
    return this.slots.filter((s) => !s.holder && (!unit || cpUnit(s.spec.rank).unit === unit));
  }

  /** Самая важная свободная должность юнита (или null). */
  bestVacancy(unit: CpUnitId): StaffSlot | null {
    let best: StaffSlot | null = null;
    for (const s of this.vacancies(unit)) if (!best || this.priority(s) > this.priority(best)) best = s;
    return best;
  }

  private onDeath(c: Character): void {
    // Заслуги стрелявшего ВС: враг — плюс, мирный (не в розыске, без оружия) — минус.
    const k = c.lastAttacker;
    if (k && k.faction === 'cp' && k !== c) {
      if (c.hostile || c.faction === 'rebel') this.merit(k, STAFFING.merit.killHostile);
      else if ((c.faction === 'citizen' || c.faction === 'cwu' || c.faction === 'vort') && !c.law.wanted && !c.weapon) this.merit(k, STAFFING.merit.killInnocent);
    }
    if (c.faction !== 'cp') return;
    this.vacate(c);
  }

  /** Освободить должность (погиб, разжалован, игрок сменил роль). */
  vacate(c: Character): void {
    const i = this.reserve.indexOf(c);
    if (i >= 0) this.reserve.splice(i, 1);
    const s = this.slotOf(c);
    if (!s) return;
    s.holder = null;
    s.vacantSince = this.now;
    this.stats.vacated++;
  }

  /** Выпускник академии без должности — в резерв (займёт первую вакансию RCT). */
  toReserve(c: Character): void {
    if (!this.reserve.includes(c)) this.reserve.push(c);
    c.serviceSince = this.now;
  }

  update(): void {
    if (!this.enabled || this.now < this.next) return;
    this.next = this.now + STAFFING.every;
    // Резерв: погибшие выпускники — вон.
    for (let i = this.reserve.length - 1; i >= 0; i--) if (!this.reserve[i].alive || this.reserve[i].faction !== 'cp') this.reserve.splice(i, 1);
    this.draft();
    const ready = this.slots.filter((s) => !s.holder && this.now - s.vacantSince >= STAFFING.wait);
    if (!ready.length) return;
    ready.sort((a, b) => this.priority(b) - this.priority(a));
    // За раз — одно назначение (приказы идут по очереди, не вся вертикаль сразу).
    for (const s of ready) if (this.fill(s)) return;
  }

  /**
   * Переброска из Центра: штат ниже STAFFING.reinforce.below — группа рекрутов RCT появляется в казарме Управы
   * и занимает свободные должности RCT (самые важные — первыми). Лимит — perDay человек за window с.
   */
  private draft(): void {
    const R = STAFFING.reinforce;
    if (!this.reinforce || this.now < this.nextDraft || this.staffed >= R.below) return;
    this.nextDraft = this.now + R.every;
    while (this.draftTimes.length && this.now - this.draftTimes[0] > R.window) this.draftTimes.shift();
    const room = R.perDay - this.draftTimes.length;
    const vacant = this.vacancies('rct').length;
    const n = Math.min(room, vacant, this.ctx.rng.int(R.group[0], R.group[1]));
    if (n <= 0) return;
    let came = 0;
    for (let k = 0; k < n; k++) {
      const slot = this.bestVacancy('rct');
      if (!slot) break;
      const spec: RoleSpec = { kind: 'reserve', faction: 'cp', profession: null, division: 'pcu', rank: CP_UNIT.rct, kit: 'cp', post: slot.spec.post };
      const c = spawnRole(this.ctx, spec);
      if (!c) break;
      c.serviceSince = this.now;
      this.assign(c, slot, false);
      this.draftTimes.push(this.now);
      this.stats.drafted++;
      came++;
    }
    if (!came) return;
    this.stats.drafts++;
    this.ctx.law.log(`Надзор: переброска из Центра — прибыло рекрутов: ${came}, казарма Управы.`, 'radio');
  }

  /** Важность должности: уровень командования, потом вид роли. */
  private priority(s: StaffSlot): number {
    const k = STAFFING.kindOrder.indexOf(s.spec.kind);
    return cpUnit(s.spec.rank).command * 100 + (k >= 0 ? STAFFING.kindOrder.length - k : 0);
  }

  /** Свободен для перевода: живой NPC ВС на дежурстве, не в деле. */
  free(c: Character): boolean {
    const b = c.brain;
    if (!(b instanceof CpBrain)) return false;
    if (b.target || b.scene || b.crew || b.formation || b.raidPost || b.gunner.target) return false;
    // Пост района и охрана офицера (systems/Headquarters) подождут: заставы важнее, на место в городе выйдет резерв.
    if ((b.rally || b.ward) && !this.ctx.hq?.spare(c)) return false;
    if (this.ctx.arsenal?.convoyOf(c)) return false;
    return STAFFING.freeStates.includes(b.fsm.current) || (b.fsm.current === 'bodyguard' && !!b.ward);
  }

  /** Занять должность: выпускник из резерва (RCT) или лучший из младших. */
  fill(s: StaffSlot): boolean {
    const unit = cpUnit(s.spec.rank).unit;
    if (unit === 'rct') {
      const g = this.reserve.find((c) => c.alive && c.fit && (c.isPlayer || this.free(c)));
      if (!g) return false;
      this.assign(g, s, false);
      this.stats.graduates++;
      return true;
    }
    const from = STAFFING.from[unit];
    let best: Character | null = null;
    let bestKey = -Infinity;
    for (const c of this.ctx.entities.list) {
      if (!c.alive || c.downed || c.faction !== 'cp' || c.cadet || c.law.phase !== 'none') continue;
      const pri = from.indexOf(cpUnit(c.rank).unit);
      if (pri < 0) continue;
      if (!c.isPlayer && (!this.free(c) || (!this.slotOf(c) && !this.reserve.includes(c)))) continue;
      // Игрока — только по заслугам (без «врио»).
      if (c.isPlayer && this.score(c) < STAFFING.minScore[unit]) continue;
      // Гарнизон въездного КПП — свой: в город на чужие должности его не забирают.
      if (!c.isPlayer && c.role?.entry && !s.spec.entry) continue;
      const key = this.score(c) - pri * 5;
      if (key > bestKey) {
        bestKey = key;
        best = c;
      }
    }
    if (!best) return false;
    const enough = this.score(best) >= STAFFING.minScore[unit];
    if (!enough && this.now - s.vacantSince < STAFFING.actingAfter) return false;
    this.assign(best, s, !enough);
    return true;
  }

  /** Сменились постами (systems/EntryCrew): должность у каждого теперь по новому месту. */
  swap(a: Character, b: Character): void {
    const p = this.slotOf(a);
    const q = this.slotOf(b);
    if (p && q) [p.holder, q.holder] = [b, a];
  }

  /** Важность должности (для выбора вакансии: уровень командования, потом вид роли). */
  rankOf(s: StaffSlot): number {
    return this.priority(s);
  }

  /**
   * Перевести юнит на должность s (повышение, понижение, перевод): звание, здоровье, снаряжение, служба. by — чей
   * приказ (игрок-командир, меню организации).
   */
  assign(c: Character, s: StaffSlot, acting: boolean, by: Character | null = null): void {
    const old = this.slotOf(c);
    if (old) {
      old.holder = null;
      old.vacantSince = this.now;
    }
    const i = this.reserve.indexOf(c);
    if (i >= 0) this.reserve.splice(i, 1);
    s.holder = c;
    s.vacantSince = -1;
    const before = cpUnit(c.rank);
    applyPost(this.ctx, c, s.spec);
    const after = cpUnit(c.rank);
    this.stats.promotions++;
    if (acting) this.stats.acting++;
    const verb = before.unit === after.unit ? null : after.command > before.command ? 'повышен до' : after.command < before.command ? 'понижен до' : 'переведён в';
    const what = !verb ? `назначен: ${postName(s.spec)}` : `${verb} ${after.short}${acting ? ' (временно исполняющий)' : ''} — ${postName(s.spec)}`;
    const order = by ? ` (приказ ${cpUnit(by.rank).short} ${by.name})` : '';
    this.ctx.law.log(`Приказ по силовому блоку: ${before.short} ${c.name} ${what}${order}.`, 'radio');
    if (c.isPlayer) {
      this.stats.playerPromotions++;
      this.ctx.bus.emit('promoted', { rank: c.rank, post: postName(s.spec) });
    }
  }
}

/**
 * Применить должность к юниту: звание (здоровье — в той же доле), недостающее снаряжение нового набора
 * (стволы — если нет, патроны и расходники — до нормы), роль и мозг по роли.
 */
export function applyPost(ctx: AiContext, c: Character, spec: RoleSpec): void {
  const frac = c.maxHealth > 0 ? c.health / c.maxHealth : 1;
  c.rank = spec.rank;
  const u = cpUnit(c.rank);
  c.division = u.group;
  c.maxHealth = u.hp;
  c.health = Math.max(1, Math.round(u.hp * frac));
  for (const [id, qty] of KITS[u.kit] ?? []) {
    const have = c.inventory.count(id as ItemId);
    const need = ITEMS[id].kind === 'weapon' ? 1 : qty;
    if (have < need) c.inventory.add(id as ItemId, need - have);
  }
  c.role = { ...spec, name: c.name };
  if (c.isPlayer) return;
  c.guarding = null;
  c.squadLead = null;
  c.brain = brainFor(ctx, c, c.role);
}

/** Строка HUD игрока-ВС: баллы службы и до какого юнита хватает. */
export function serviceHint(c: Character, S: Staffing): string {
  const unit = cpUnit(c.rank).unit;
  const next = (Object.keys(STAFFING.from) as CpUnitId[]).filter((u) => STAFFING.from[u].includes(unit));
  const score = Math.floor(S.score(c));
  if (!next.length) return `Служба: баллы ${score} (заслуги ${Math.floor(c.merit)} + выслуга)`;
  const need = Math.min(...next.map((u) => STAFFING.minScore[u]));
  const names = next.map((u) => cpUnit(CP_UNIT[u]).short).join(', ');
  return `Служба: баллы ${score}/${need} — повышение до ${names} на свободную должность`;
}
