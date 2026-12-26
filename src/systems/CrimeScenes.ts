/** Описание системы — docs/underground.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import type { Corpse } from './CombatSystem';
import { CRIME } from '../config/crime';
import { FACTIONS, CP_UNIT } from '../config/factions';
import { WEAPONS } from '../config/items';
import { buildCordon, type CordonCfg, type CordonLine } from './cordon';
import { CORDON } from '../config/cordon';
import { CpBrain } from '../ai/brains/CpBrain';
import { CitizenBrain } from '../ai/brains/CitizenBrain';
import { ExamineBrain } from '../ai/brains/ExamineBrain';

/** Где встать границе: проёмы — как в CRIME.scene, сдвиг сторон — CORDON.layout. */
const CORDON_CFG: CordonCfg = { minGap: CRIME.scene.minGap, tapeMax: CRIME.scene.tapeMax, snap: CORDON.layout.snap, far: CORDON.layout.far };

/** Вид места преступления: убит сотрудник ВС или гражданский. */
export type SceneKind = 'cp' | 'civil';

export type { CordonLine } from './cordon';

/** Место преступления: тело в городе, проходы к нему перекрыты лентой или барьерами. */
export interface CrimeScene {
  kind: SceneKind;
  /** Первое тело; все тела зоны — bodies (близкие происшествия сливаются в одну зону). */
  corpse: Corpse;
  bodies: Corpse[];
  x: number;
  y: number;
  /** Полуширина оцепления вокруг тел, px (граница — прямоугольник по клеткам, systems/cordon.ts). */
  r: number;
  /** Клетки внутри оцепления (индексы тайлов) и места за лентой, куда выталкивает посторонних. */
  cells: Set<number>;
  outside: Vec2[];
  /** Клетки у края оцепления изнутри (здесь встаёт охрана). */
  edge: Vec2[];
  lines: CordonLine[];
  /** Мирных не пускают внутрь (CRIME.scene.blockCivilians и лежит убитый ВС с оружием); иначе проходят. */
  block: boolean;
  since: number;
  /** Тело осмотрено следователем / медиком. Оба — оцепление снимут через holdAfter с. */
  investigatedAt: number;
  examinedAt: number;
  investigator: Character | null;
  officer: Character | null;
  medic: Character | null;
  /** Помощники следователя и патрульные у ленты (systems/SceneWork.ts). */
  team: Character[];
  closed: boolean;
}

/**
 * Места преступления (CRIME.scene): Протекторат нашёл тело в городе — убитого ВС или гражданского.
 * Проходы вокруг перекрывают: узкие — лентой от стены до стены, широкие — переносными барьерами.
 * Идут следователь SU.01 (осмотр тела, убийца — в розыск) и медик SU.02 (с блокнотом осматривает
 * тело и накрывает его белой простынёй); к телу ВС — ещё офицер PCU.OFC или инспектор SU.INSP
 * (охраняет оцепление). За ленту не пускают мирных, тело не обыскать. Снимают через holdAfter с
 * после осмотра (или maxTime с, или тело увезли); накрытое тело потом забирает санитар. При
 * красном коде оцеплений нет.
 */
export class CrimeScenes {
  readonly list: CrimeScene[] = [];
  readonly stats = { opened: 0, investigated: 0, examined: 0, civil: 0, cwuMedics: 0, merged: 0 };
  private time = 0;

  /** Часы мест преступлений (от них since, investigatedAt, examinedAt). */
  get now(): number {
    return this.time;
  }
  /** Где недавно стреляли (combat.shots живут 2 с — здесь дольше, CRIME.scene.calm). */
  private readonly hot: { x: number; y: number; t: number }[] = [];
  private shotT = -1;

  constructor(private readonly ctx: AiContext) {}

  /** Рядом с точкой давно не стреляли — можно оцеплять (посреди перестрелки ленту не тянут). */
  quiet(x: number, y: number): boolean {
    const S = CRIME.scene;
    return !this.hot.some((h) => this.time - h.t < S.calm && Math.hypot(h.x - x, h.y - y) < S.calmRadius);
  }

  /** Запомнить новые выстрелы (с шагом: рядом уже есть пятно — обновить его время). */
  private trackShots(): void {
    const S = CRIME.scene;
    const shots = this.ctx.combat.shots;
    let last = this.shotT;
    for (const sh of shots) {
      if (sh.t <= this.shotT || sh.weapon === 'smoke') continue;
      last = Math.max(last, sh.t);
      const h = this.hot.find((o) => Math.hypot(o.x - sh.x, o.y - sh.y) < S.calmRadius / 4);
      if (h) h.t = this.time;
      else this.hot.push({ x: sh.x, y: sh.y, t: this.time });
    }
    this.shotT = last;
    for (let i = this.hot.length - 1; i >= 0; i--) if (this.time - this.hot[i].t >= S.calm) this.hot.splice(i, 1);
  }

  /**
   * Оцепление вокруг тела. Рядом (ближе CRIME.scene.merge px к телу любой зоны) уже есть оцепление —
   * тело добавляется в него (одна общая зона, а не ленты друг на друге); новое тело связало две зоны —
   * они сливаются.
   */
  open(corpse: Corpse, kind: SceneKind = 'cp'): CrimeScene | null {
    if (this.ctx.war.code === 'red') return null;
    const S = CRIME.scene;
    const open = this.list.filter((s) => !s.closed);
    if (open.some((s) => s.bodies.includes(corpse))) return null;
    if (S.skipZones.includes(this.ctx.map.zoneAtWorld(corpse.x, corpse.y)?.kind ?? '')) return null;
    const near = open.filter((s) => this.inScene(s, corpse.x, corpse.y) || s.bodies.some((k) => Math.hypot(k.x - corpse.x, k.y - corpse.y) < S.merge));
    if (near.length) {
      const s = near[0];
      for (const o of near.slice(1)) this.absorb(s, o);
      this.addBody(s, corpse, kind);
      return s;
    }
    // Оцеплений и так много — тело в ближайшую зону (не дальше gather px), иначе без ленты.
    if (open.length >= S.maxOpen) {
      let best: CrimeScene | null = null;
      let bd: number = S.gather;
      for (const s of open) {
        for (const k of s.bodies) {
          const d = Math.hypot(k.x - corpse.x, k.y - corpse.y);
          if (d < bd) {
            bd = d;
            best = s;
          }
        }
      }
      if (best) this.addBody(best, corpse, kind);
      return best;
    }
    const s: CrimeScene = {
      kind, corpse, bodies: [corpse], x: corpse.x, y: corpse.y, r: kind === 'cp' ? S.radius : S.civilRadius,
      cells: new Set(), outside: [], edge: [], lines: [], block: false,
      since: this.time, investigatedAt: -1, examinedAt: -1,
      investigator: null, officer: null, medic: null, team: [], closed: false,
    };
    this.list.push(s);
    this.reshape(s);
    this.ctx.sceneWork?.survey(s);
    this.stats.opened++;
    if (kind === 'civil') this.stats.civil++;
    this.dispatch(s);
    const zone = this.ctx.map.zoneAtWorld(s.x, s.y)?.name ?? 'город';
    const who = kind === 'cp' ? 'следователь, медик и офицер' : 'следователь и медик';
    this.ctx.law.log(`Надзор: ${kind === 'cp' ? 'место преступления' : 'найдено тело гражданина'} — ${zone}. Проход перекрыт; на осмотр — ${who}.`, 'radio');
    return s;
  }

  /** Ещё одно тело в зоне: граница заново, осмотр — и его; убит ВС — зона «ВС» (с офицером). */
  private addBody(s: CrimeScene, corpse: Corpse, kind: SceneKind): void {
    s.bodies.push(corpse);
    this.stats.merged++;
    if (kind === 'cp' && s.kind !== 'cp') {
      s.kind = 'cp';
      s.r = Math.max(s.r, CRIME.scene.radius);
    }
    if (!corpse.scanned) s.investigatedAt = -1;
    if (!corpse.covered) s.examinedAt = -1;
    this.reshape(s);
    this.ctx.sceneWork?.survey(s);
    if (!this.onScene(s.investigator, s)) this.sendInvestigator(s);
    if (!this.onScene(s.medic, s)) this.sendMedic(s);
    if (s.kind === 'cp' && !this.onScene(s.officer, s)) this.sendOfficer(s);
    this.ctx.law.log(`Надзор: рядом ещё одно тело — ${this.ctx.map.zoneAtWorld(corpse.x, corpse.y)?.name ?? 'город'}. Оцепление расширено.`, 'radio');
  }

  /** Слить зону o в s: тела и отметки, люди o свободны. */
  private absorb(s: CrimeScene, o: CrimeScene): void {
    for (const k of o.bodies) if (!s.bodies.includes(k)) s.bodies.push(k);
    if (o.kind === 'cp') s.kind = 'cp';
    s.r = Math.max(s.r, o.r);
    s.since = Math.min(s.since, o.since);
    o.closed = true;
    this.ctx.cordons?.strike(o, o.team);
    this.relink(o);
    this.release(o);
  }

  /** Центр, радиус, граница и «пускать ли» — по всем телам зоны. */
  private reshape(s: CrimeScene): void {
    const core = this.core(s);
    const n = core.length;
    s.x = core.reduce((a, k) => a + k.x, 0) / n;
    s.y = core.reduce((a, k) => a + k.y, 0) / n;
    s.cells.clear();
    s.outside.length = 0;
    s.edge.length = 0;
    s.lines.length = 0;
    this.cordon(s);
    this.relink(s);
    this.updateBlock(s);
  }

  /**
   * Тела, по которым тянут оцепление: не дальше CRIME.scene.span px от первого тела зоны. Остальные
   * (бой растянулся по улице) осматривают, но граница не расползается на полквартала.
   */
  private core(s: CrimeScene): Corpse[] {
    const span = CRIME.scene.span;
    return s.bodies.filter((k) => k === s.corpse || Math.hypot(k.x - s.corpse.x, k.y - s.corpse.y) <= span);
  }

  /** Не пускают, только если так задано в конфиге и в зоне лежит убитый ВС с оружием (есть что стащить). */
  private updateBlock(s: CrimeScene): void {
    s.block = CRIME.scene.blockCivilians && s.bodies.some((k) => k.faction === 'cp' && CrimeScenes.armed(k) && this.ctx.combat.corpses.includes(k));
  }

  /** Следующее тело зоны, которое ещё не осмотрел следователь ('scan') / не упаковал медик ('cover'). */
  nextBody(s: CrimeScene, what: 'scan' | 'cover'): Corpse | null {
    for (const k of s.bodies) {
      if (!this.ctx.combat.corpses.includes(k)) continue;
      if (what === 'scan' ? !k.scanned : !k.covered) return k;
    }
    return null;
  }

  /**
   * Граница оцепления вокруг тел зоны (systems/cordon.ts): клетки, куда выталкивать, линии поперёк проходов. Между
   * задевающими друг друга зонами линий нет — ограждение общее.
   */
  private cordon(s: CrimeScene): void {
    const others = this.list.filter((o) => o !== s && !o.closed);
    buildCordon(this.ctx, this.core(s), s.r, CORDON_CFG, s, others.length ? (t) => others.some((o) => o.cells.has(t)) : undefined);
    // Что из этого ставить и кто поставит — наряд (CordonCrew).
    this.ctx.cordons?.scene(s);
  }

  /** Зона s появилась, выросла или снята — линии соседних зон, которые её задевают, заново. */
  private relink(s: CrimeScene): void {
    const W = this.ctx.map.width;
    for (const o of this.list) {
      if (o === s || o.closed) continue;
      for (const t of s.cells) {
        if (!o.cells.has(t) && !o.cells.has(t + 1) && !o.cells.has(t - 1) && !o.cells.has(t + W) && !o.cells.has(t - W)) continue;
        this.cordon(o);
        break;
      }
    }
  }

  /** Точка внутри оцепления s. */
  inScene(s: CrimeScene, x: number, y: number): boolean {
    const ts = this.ctx.map.tileSize;
    return s.cells.has(Math.floor(y / ts) * this.ctx.map.width + Math.floor(x / ts));
  }

  /** Свободный ВС нужного вида, ближайший к месту. */
  private nearest(s: CrimeScene, ok: (c: Character, b: CpBrain) => boolean): Character | null {
    let best: Character | null = null;
    let bestD: number = CRIME.scene.seek;
    for (const c of this.ctx.entities.list) {
      const b = c.brain;
      if (!c.alive || c.isPlayer || !(b instanceof CpBrain) || b.scene || b.guardPost || b.medicStation || b.rally || b.review) continue;
      // Начальник тюрьмы (SU.INSP) тюрьму не бросает.
      if (b.duty === 'warden') continue;
      const st = b.fsm.current;
      if (st === 'fight' || st === 'escort' || st === 'retreat' || st === 'check' || st === 'chase' || st === 'pursue') continue;
      if (this.ctx.map.levelAt(c.x, c.y) !== 'city' || !ok(c, b)) continue;
      const d = Math.hypot(c.x - s.x, c.y - s.y);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  }

  /** Отправить следователя SU.01, медика SU.02 и (к телу ВС) офицера PCU.OFC или SU.INSP. */
  private dispatch(s: CrimeScene): void {
    this.sendInvestigator(s);
    this.sendMedic(s);
    if (s.kind === 'cp') this.sendOfficer(s);
  }

  private sendOfficer(s: CrimeScene): void {
    const ofc = this.nearest(s, (c) => c.rank === CP_UNIT.ofc || c.rank === CP_UNIT.insp);
    if (!ofc) return;
    s.officer = ofc;
    (ofc.brain as CpBrain).assignScene(s, 'guard');
    this.ctx.radio?.scene('guard', ofc, s.x, s.y);
  }

  private sendInvestigator(s: CrimeScene): void {
    // Все следователи при деле — помощника с другого места или того, кто своё уже закончил (SceneWork).
    const inv = this.nearest(s, (c) => c.rank === CP_UNIT.su1) ?? this.ctx.sceneWork?.spare(s) ?? null;
    if (!inv) return;
    s.investigator = inv;
    (inv.brain as CpBrain).assignScene(s, 'investigate');
    this.ctx.radio?.scene('investigate', inv, s.x, s.y);
  }

  /**
   * Медик: SU.02, пока на местах происшествий их меньше CRIME.scene.suMedicMax (и свободный есть), иначе
   * медик ТС (свой мозг — ExamineBrain, потом назад к работе).
   */
  private sendMedic(s: CrimeScene): void {
    const busy = this.list.filter((o) => !o.closed && o.medic?.alive && o.medic.faction === 'cp').length;
    const su = busy < CRIME.scene.suMedicMax ? this.nearest(s, (c) => c.rank === CP_UNIT.su2) : null;
    if (su) {
      s.medic = su;
      (su.brain as CpBrain).assignScene(s, 'examine');
      this.ctx.radio?.scene('examine', su, s.x, s.y);
      return;
    }
    let best: Character | null = null;
    let bestD: number = CRIME.scene.seek;
    for (const c of this.ctx.entities.list) {
      // Стоящего в очереди за пайком не срывают.
      if (!c.alive || c.isPlayer || c.profession !== 'cwu_medic' || !(c.brain instanceof CitizenBrain) || c.law.phase !== 'none' || this.ctx.economy.queue.includes(c)) continue;
      if (this.ctx.map.levelAt(c.x, c.y) !== 'city') continue;
      const d = Math.hypot(c.x - s.x, c.y - s.y);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    if (best) {
      s.medic = best;
      best.brain = new ExamineBrain(s, best.brain);
      this.stats.cwuMedics++;
    } else {
      // Медика ТС нет — всё же SU.02, если есть.
      const any = this.nearest(s, (c) => c.rank === CP_UNIT.su2);
      if (!any) return;
      s.medic = any;
      (any.brain as CpBrain).assignScene(s, 'examine');
    }
  }

  /** Занят ли c этим местом происшествия (по своему мозгу). */
  private onScene(c: Character | null, s: CrimeScene): boolean {
    const b = c?.brain;
    return !!c?.alive && ((b instanceof CpBrain && b.scene === s) || (b instanceof ExamineBrain && b.scene === s));
  }

  /** Повёл задержанного — до камеры полгорода: место за ним не держат, приедет другой. */
  private freeEscorts(s: CrimeScene): void {
    for (const c of [s.investigator, s.officer, ...s.team]) {
      const b = c?.brain;
      if (b instanceof CpBrain && b.scene === s && b.fsm.current === 'escort') b.releaseScene(s);
    }
  }

  /** Следователь осмотрел тело. */
  investigated(s: CrimeScene): void {
    if (s.investigatedAt >= 0) return;
    s.investigatedAt = this.time;
    this.stats.investigated++;
  }

  /** Медик осмотрел тело k и упаковал его в мешок; все тела зоны готовы — осмотр закончен. */
  examined(s: CrimeScene, k: Corpse = s.corpse): void {
    this.cover(k);
    if (s.examinedAt >= 0 || this.nextBody(s, 'cover')) return;
    s.examinedAt = this.time;
    this.stats.examined++;
  }

  /** Накрыть тело белой простынёй: лежит, пока его не заберёт санитар. */
  cover(corpse: Corpse): void {
    if (corpse.covered) return;
    corpse.covered = true;
    corpse.until = Math.max(corpse.until, this.ctx.combat.now + CRIME.scene.coveredKeep);
  }

  /** Тело под оцеплением — обыскать его может только сотрудник Протектората. */
  sealed(corpse: Corpse, who: Character | null = null): boolean {
    if (who && FACTIONS[who.faction].authority) return false;
    return !!corpse.covered || this.list.some((s) => !s.closed && s.bodies.includes(corpse));
  }

  /** Тело под оцеплением (санитару ждать, пока его не снимут). */
  awaiting(corpse: Corpse): boolean {
    return this.list.some((s) => !s.closed && s.bodies.includes(corpse));
  }

  /** Точка внутри какого-нибудь оцепления. */
  inside(x: number, y: number): CrimeScene | null {
    for (const s of this.list) if (!s.closed && this.inScene(s, x, y)) return s;
    return null;
  }

  /** Есть ли у тела оружие (бандитам есть что брать). */
  static armed(corpse: Corpse): boolean {
    return corpse.loot.some((st) => st.id in WEAPONS && st.qty > 0);
  }

  /** Снять все оцепления (красный код: не до следствия). */
  closeAll(): void {
    for (const s of this.list) if (!s.closed) this.close(s, true);
  }

  /** rush — красный код: оцепление бросают как стоит, иначе постовые снимают его и увозят. */
  private close(s: CrimeScene, rush = false): void {
    s.closed = true;
    this.relink(s);
    this.release(s);
    this.ctx.cordons?.strike(s, s.team, rush);
    this.ctx.law.log(`Надзор: оцепление снято — ${this.ctx.map.zoneAtWorld(s.x, s.y)?.name ?? 'город'}.`, 'radio');
  }

  /** Отпустить людей зоны к их службе. */
  private release(s: CrimeScene): void {
    for (const c of [s.investigator, s.officer, s.medic, ...s.team]) {
      const b = c?.brain;
      if (b instanceof CpBrain) b.releaseScene(s);
      else if (b instanceof ExamineBrain && b.scene === s) b.finish(c!);
    }
  }

  /** Сделана ли работа: следователь осмотрел, медик осмотрел (или медика нет и не будет). */
  private done(s: CrimeScene): boolean {
    if (s.investigatedAt < 0) return false;
    if (s.examinedAt < 0 && s.medic) return false;
    return this.time - Math.max(s.investigatedAt, s.examinedAt) >= CRIME.scene.holdAfter;
  }

  update(dt: number): void {
    this.time += dt;
    this.trackShots();
    const S = CRIME.scene;
    const { combat, entities } = this.ctx;
    for (const s of this.list) {
      if (s.closed) continue;
      const left = s.bodies.filter((k) => combat.corpses.includes(k));
      const gone = left.length === 0;
      // Пока стоит оцепление, тела не исчезают сами.
      for (const k of left) k.until = Math.max(k.until, combat.now + 5);
      if (gone || this.done(s) || this.time - s.since >= S.maxTime) {
        // Медик не дошёл — тела всё равно упаковывают перед уходом.
        if (s.investigatedAt >= 0) for (const k of left) this.cover(k);
        this.close(s);
        continue;
      }
      this.updateBlock(s);
      if (this.ctx.sceneWork?.enabled) this.freeEscorts(s);
      // Погиб или занят другим — прислать замену.
      if (s.investigatedAt < 0 && !this.onScene(s.investigator, s)) {
        s.investigator = null;
        this.sendInvestigator(s);
      }
      if (s.examinedAt < 0 && s.medic && !this.onScene(s.medic, s)) {
        s.medic = null;
        this.sendMedic(s);
      }
      // Лежит убитый ВС с оружием — мирных за ограждение не пускают (выталкивает к ближайшему месту
      // снаружи); иначе проходят под лентой и между козлами — меньше толкучки.
      if (!s.block || !s.outside.length) continue;
      const reach = s.outside.reduce((m, p) => Math.max(m, Math.hypot(p.x - s.x, p.y - s.y)), s.r);
      for (const c of entities.near(s.x, s.y, reach + c0, near)) {
        // Лента держит мирных (горожане, ТС, поднадзорные); вооружённых повстанцев она не остановит.
        if (!c.alive || c === s.medic || !CORDONED.has(c.faction) || c.law.phase !== 'none' || !this.inScene(s, c.x, c.y)) continue;
        let best = s.outside[0];
        let bd = Infinity;
        for (const p of s.outside) {
          const d = Math.hypot(p.x - c.x, p.y - c.y);
          if (d < bd) {
            bd = d;
            best = p;
          }
        }
        c.x = best.x;
        c.y = best.y;
      }
    }
    for (let i = this.list.length - 1; i >= 0; i--) if (this.list[i].closed) this.list.splice(i, 1);
  }
}

/** Запас на радиус персонажа при поиске тех, кто зашёл за ленту. */
const c0 = 24;
const near: Character[] = [];
/** Кого оцепление не пускает внутрь. */
const CORDONED: ReadonlySet<string> = new Set(['citizen', 'cwu', 'vort']);
