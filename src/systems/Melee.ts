/** Описание системы — docs/melee.md. */
import type { Character } from '../entities/Character';
import type { EntityManager } from '../entities/EntityManager';
import type { Flight, MeleeAttack } from '../entities/meleeState';
import type { GameMap } from '../world/GameMap';
import type { Rng } from '../core/rng';
import type { EventBus } from '../core/EventBus';
import type { CombatSystem } from './CombatSystem';
import { lineOfSight } from '../world/visibility';
import { MELEE, MELEE_LOOK, type MeleeStyle, type StrikeDef } from '../config/melee';
import { FISTS } from '../config/brawl';
import { IMPACT } from '../config/impact';
import { COMBAT } from '../config/combat';
import { WEAPONS, type WeaponClass } from '../config/items';
import { FACTIONS } from '../config/factions';
import { armorOf, behind } from './wounds';
import { RAGDOLL } from '../config/ragdoll';
import { FIELDCRAFT } from '../config/fieldcraft';
import { newFall } from '../entities/fall';
import { ARMED, COMMON_MOVES, FIGHT_RANKS, LETHAL, MARTIAL, MARTIAL_LOOK, ROOKIE, SCHOOLS, type Chain, type Technique } from '../config/martial';
import { fightK, fightRank, fightSkill, learn, train, type Lesson } from '../entities/martial';
import { Openings } from './Openings';
import { circleHitsSolid } from '../world/collision';

const DEG = Math.PI / 180;
const near: Character[] = [];
/** Кого задел упавший — ищется посреди чужого перебора: свой буфер. */
const under: Character[] = [];
/** Без боевых искусств — у каждого стиля одна серия. */
const PLAIN: Record<MeleeStyle, readonly Chain[]> = { fists: [MELEE.styles.fists], baton: [MELEE.styles.baton], blade: [MELEE.styles.blade], butt: [MELEE.styles.butt] };
const mix = (r: readonly [number, number], k: number): number => r[0] + (r[1] - r[0]) * k;
/** Удар ногой, коленом, лбом, захват — считается как кулаками, что бы ни было в руках. */
const bodily = (style: MeleeStyle, s: StrikeDef): MeleeStyle => (s.limb && style !== 'butt' ? 'fists' : style);

/** Чему ахнет толпа: приём, бросок, нокаут, уклон. */
export type ShowKind = 'show' | 'throw' | 'ko' | 'dodge' | 'kill';

/** Название приёма над дракой (только отрисовка). */
export interface StrikeLabel {
  x: number;
  y: number;
  text: string;
  counter: boolean;
  /** Новый ранг: крупно, своим цветом, дольше. */
  color?: string;
  t: number;
  life: number;
}

/** След удара (только отрисовка): рисуется у бьющего — серп по дуге или клин по выпаду. */
export interface Swing {
  by: Character;
  /** Направление удара, полуугол дуги (рад), дальность от центра бьющего и где след обрывается (попал — у цели), px. */
  ang: number;
  half: number;
  reach: number;
  stop: number;
  motion: StrikeDef['motion'];
  side: 1 | -1;
  style: MeleeStyle;
  heavy: boolean;
  hit: boolean;
  /** Ногой — след толще и на своей высоте (config/martial.ts trail). */
  strike: StrikeDef;
  /** Осталось и всего, с. */
  t: number;
  life: number;
}

/** Базовые числа стиля: урон, дальность (зазор между кругами), замедление, бронебойность, × в спину. */
interface Base {
  damage: number;
  range: number;
  stun: number;
  pierce: number;
  backstab: number;
}

function diff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d <= -Math.PI) d += Math.PI * 2;
  return d;
}

/** Класс оружия для эффектов (кулаки — null). */
function classOf(style: MeleeStyle): WeaponClass | null {
  return style === 'fists' ? null : style === 'blade' ? 'blade' : 'melee';
}

/**
 * Ближний бой (config/melee.ts): удар — замах → удар → отход, серии по стилю (кулаки, дубинка, нож),
 * тяжёлый удар серии отбрасывает и пробивает блок; блок и парирование; попавший удар сбивает замах
 * цели, отбрасывает её и оглушает; кулаком не убить — нокаут (лежит). Урон по зонам (голова, корпус,
 * руки) с бронёй; нож в спину — в полную силу и мимо брони, режет (кровотечение).
 * Пишет эффекты боя (Fx: swing, stab, block, parry, ko) и следы ударов (swings) — для картинки и звука.
 *
 * Часть мира martial (config/martial.ts): у каждого школа и уровень — свои комбинации, удары ногами и броски, уклон и контрприём,
 * сбивание с ног, удар о стену; силы тратятся (Character.stamina). Приём (perform) — серия, которую боец проводит сам, целиком;
 * за каждый удар, уклон, приём — опыт (teach → entities/martial.ts learn), от него растёт ранг.
 */
export class Melee {
  readonly swings: Swing[] = [];
  /** Удары в замахе (ждут момента удара) и нажатые заранее. */
  private readonly pending: Character[] = [];
  private readonly queue: Character[] = [];
  readonly stats = { attacks: 0, hits: 0, whiffs: 0, blocks: 0, parries: 0, breaks: 0, interrupts: 0, kos: 0, evades: 0, counters: 0, throws: 0, falls: 0, slams: 0, moves: 0, movesDone: 0, slain: 0 };
  /** Боевые искусства (часть мира martial). */
  arts = false;
  /** Дерутся ли двое (Brawls): широкий удар достаёт всех противников, но не зевак. */
  foes: (a: Character, b: Character) => boolean = () => false;
  /** Зрелищное: приём, бросок, нокаут, уклон (Brawls — толпа ахает). */
  onShow: (kind: ShowKind, by: Character, target: Character) => void = () => {};
  readonly labels: StrikeLabel[] = [];
  /** Когда открывается соперник игрока: клавиша приёма над ним. */
  readonly openings: Openings;
  /** Проводят приём сейчас. */
  private readonly movers: Character[] = [];
  /** Летят от броска; лежат сбитые с ног — кому пора встать. */
  private readonly flying: Character[] = [];
  private readonly grounded: Character[] = [];

  constructor(
    private readonly combat: CombatSystem,
    private readonly entities: EntityManager,
    private readonly map: GameMap,
    private readonly rng: Rng,
    private readonly bus: EventBus,
  ) {
    this.openings = new Openings(this, combat, entities, map, rng);
  }

  private get now(): number {
    return this.combat.now;
  }

  /** Чем бьёт и закрывается: пустые руки — кулаки, дубинка, нож; огнестрел — ничем (null). */
  styleOf(c: Character): MeleeStyle | null {
    if (!c.weapon) return 'fists';
    const w = WEAPONS[c.weapon];
    return w.class === 'blade' ? 'blade' : w.mode === 'melee' ? 'baton' : null;
  }

  /** Ударить прикладом (рукоятью) огнестрела, что в руках: стиль butt. С холодным или пустыми руками — обычный удар. */
  butt(c: Character, tx: number, ty: number): Character | null {
    const own = this.styleOf(c);
    if (own) return this.start(c, tx, ty, own);
    const now = this.now;
    const prev = c.melee.attack;
    // В рывке и нырке — не до того; прошлый удар ещё идёт.
    if ((c.dash && c.dash.kind !== 'slide') || (prev && now < prev.end && !prev.broken)) return null;
    // Между выстрелами (передёргивает затвор) — можно; перезарядка подождёт.
    const shot = c.nextShot;
    c.nextShot = Math.min(shot, now);
    if (!this.ready(c)) {
      c.nextShot = shot;
      return null;
    }
    const t = this.start(c, tx, ty, 'butt');
    const a = c.melee.attack;
    c.nextShot = Math.max(c.nextShot, shot);
    if (a && c.reloadUntil > now) c.reloadUntil += a.end - a.start;
    c.aim = 0;
    return t;
  }

  private base(c: Character, style: MeleeStyle): Base {
    if (style === 'butt' && c.weapon) {
      const B = FIELDCRAFT.butt;
      return { damage: B.damage[WEAPONS[c.weapon].class] ?? B.other, range: B.range, stun: B.stun, pierce: 0, backstab: 1 };
    }
    if (style === 'fists' || !c.weapon) return { damage: FISTS.damage, range: FISTS.range, stun: FISTS.stun, pierce: 0, backstab: 1 };
    const w = WEAPONS[c.weapon];
    return { damage: w.damage, range: w.range, stun: w.stun, pierce: w.pierce, backstab: w.backstab ?? 1 };
  }

  /** Комбинации бойца: своей школы, с дубинкой и ножом — по выучке; без боевых искусств — одна серия стиля. */
  combosOf(c: Character, style: MeleeStyle): readonly Chain[] {
    if (!this.arts) return PLAIN[style];
    const f = fightSkill(c);
    if (style === 'fists') return fightRank(c) ? SCHOOLS[f.school].combos : ROOKIE;
    const armed = ARMED[style];
    return armed ? (f.level >= MARTIAL.armed.from ? armed.trained : armed.plain) : PLAIN[style];
  }

  private chainOf(c: Character, style: MeleeStyle): Chain {
    const list = this.combosOf(c, style);
    return list[c.melee.chain % list.length];
  }

  /** Ушёл от удара или перехватил его — следующий удар кулаками будет контрприёмом: быстрее, сильнее, мимо блока. */
  private countering(c: Character, style: MeleeStyle): boolean {
    return this.arts && style === 'fists' && c.melee.counter > this.now;
  }

  /** Встречает приёмом школы: NPC от «Уверенного»; игроку для этого — клавиша (Openings). */
  private meets(c: Character): boolean {
    return !c.isPlayer && fightRank(c) >= 2;
  }

  /** Следующий удар серии (серия кончилась — первый). */
  nextStrike(c: Character, style: MeleeStyle): StrikeDef {
    if (this.countering(c, style) && this.meets(c)) return SCHOOLS[fightSkill(c).school].counter;
    const chain = this.chainOf(c, style);
    return chain[this.now <= c.melee.comboUntil ? c.melee.combo % chain.length : 0];
  }

  /**
   * Провести приём: серия ударов сама, один за другим, по одному сопернику. sure (игрок нажал клавишу) — соперник уже раскрылся и не
   * вырвется; иначе (NPC) сперва надо попасть первым ударом: от него можно уйти. Свой замах и отход бросает.
   */
  perform(c: Character, foe: Character, tech: Technique, sure = false): boolean {
    const now = this.now;
    const m = c.melee;
    if (!this.arts || m.move || !this.styleOf(c) || !c.alive || !foe.alive || c.downed || foe.downed || this.lying(c) || this.lying(foe) || this.combat.busy(c)) return false;
    if (!sure && !this.ready(c)) return false;
    if (m.attack && !m.attack.done) m.attack.done = m.attack.broken = true;
    m.stagger = 0;
    m.queued = 0;
    m.block = false;
    m.move = { tech, foe, step: 0, sure };
    m.lastMove = tech;
    if (sure) {
      const o = foe.melee;
      if (o.attack && !o.attack.done) o.attack.done = o.attack.broken = true;
      o.move = null;
      o.block = false;
      o.stagger = Math.max(o.stagger, now + tech.chain[0].windup * this.tempoOf(c, false) + MARTIAL.move.hold);
      foe.dash = null;
    }
    if (!this.moveStep(c)) {
      m.move = null;
      return false;
    }
    if (!this.movers.includes(c)) this.movers.push(c);
    this.stats.moves++;
    return true;
  }

  /** Следующий удар приёма. */
  private moveStep(c: Character): boolean {
    const r = c.melee.move!;
    const style = this.styleOf(c);
    if (!style) return false;
    c.nextShot = Math.min(c.nextShot, this.now);
    if (!this.ready(c)) return false;
    this.start(c, r.foe.x, r.foe.y, style, r.tech.chain[r.step]);
    const a = c.melee.attack!;
    a.aim = r.foe;
    a.sure = r.sure;
    a.last = r.step === r.tech.chain.length - 1;
    return true;
  }

  /** Приёмы в работе: скользит к сопернику, удар за ударом; промахнулся первым, соперник упал или ушёл — кончилось. */
  private updateMoves(): void {
    const now = this.now;
    const M = MARTIAL.move;
    for (let i = this.movers.length - 1; i >= 0; i--) {
      const c = this.movers[i];
      const m = c.melee;
      const r = m.move;
      const a = m.attack;
      const { alive } = c;
      const over = !r || !a || !alive || c.downed || this.lying(c) || a.broken || !r.foe.alive || (a.done && !a.hit);
      if (over) {
        m.move = null;
        this.movers.splice(i, 1);
        continue;
      }
      const o = r.foe;
      if (!a.done) {
        const dx = o.x - c.x;
        const dy = o.y - c.y;
        const d = Math.hypot(dx, dy) || 1;
        const gap = d - (c.radius + o.radius + this.base(c, a.style).range * a.strike.reach * 0.7);
        c.facing = Math.atan2(dy, dx);
        if (gap > 0 && gap < M.slack * 2) {
          const v = Math.min(M.glide, gap / Math.max(1 / 60, a.at - now));
          c.vx = (dx / d) * v;
          c.vy = (dy / d) * v;
          m.impulse = now + 0.1;
        }
        continue;
      }
      r.sure = true;
      if (!a.last && !o.downed && !this.lying(o)) {
        if (now < a.at + (a.end - a.at) * M.rest) continue;
        r.step++;
        if (this.moveStep(c)) continue;
        // Сбили посреди приёма — не засчитан.
        m.move = null;
        this.movers.splice(i, 1);
        continue;
      }
      m.move = null;
      this.movers.splice(i, 1);
      this.stats.movesDone++;
      this.teach(c, o, 'move');
    }
  }

  /** Опыт: c научился у foe. Дорос до ранга — видно над головой. */
  private teach(c: Character, foe: Character, what: Lesson): void {
    if (this.arts) this.promote(c, learn(c, foe, what, this.now));
  }

  /** Опыт тренировки (systems/Precinct.ts): груша, ковёр, полоса. */
  train(c: Character, xp: number, top: number): void {
    if (this.arts) this.promote(c, train(c, xp, top));
  }

  /** Дорос до ранга r (−1 — нет): табличка над головой, игроку — объявление. */
  private promote(c: Character, r: number): void {
    if (r < 0) return;
    const L = MARTIAL_LOOK.label;
    if (c.visible || c.isPlayer) this.labels.push({ x: c.x, y: c.y, text: `▲ ${FIGHT_RANKS[r].name}`, counter: false, color: FIGHT_RANKS[r].color, t: L.rankTime, life: L.rankTime });
    if (!c.isPlayer) return;
    const { name } = FIGHT_RANKS[r];
    const now = [...SCHOOLS[fightSkill(c).school].moves, ...COMMON_MOVES].filter((m) => m.rank === r).map((m) => m.name);
    this.bus.emit('announce', { text: `Рукопашный бой: ${name}` });
    this.bus.emit('log', { text: `Вы дерётесь лучше — теперь вы ${name}.${now.length ? ` Новые приёмы: ${now.join(', ')}.` : ''}${r === LETHAL ? ' Любой ваш удар может убить — рассчитывайте силу.' : ''}`, kind: 'world' });
  }

  /** Выдохся: бьёт медленнее и слабее. */
  tired(c: Character): boolean {
    return this.arts && this.combat.dashes.on && c.stamina < MARTIAL.stamina.low;
  }

  /** Замах × : выучка, усталость, контрприём. */
  private tempoOf(c: Character, counter: boolean): number {
    if (!this.arts) return 1;
    return mix(MARTIAL.skill.windup, fightK(c)) * (this.tired(c) ? MARTIAL.stamina.tired.windup : 1) * (counter ? MARTIAL.counter.windup : 1);
  }

  /** Урон × : выучка, усталость, контрприём. */
  private powerOf(c: Character, counter: boolean): number {
    if (!this.arts) return 1;
    return mix(MARTIAL.skill.damage, fightK(c)) * (this.tired(c) ? MARTIAL.stamina.tired.damage : 1) * (counter ? MARTIAL.counter.mul : 1);
  }

  /** Дальность следующего удара — от центра бьющего, px (ИИ, подсказка игроку). */
  reachOf(c: Character, style: MeleeStyle | null = this.styleOf(c)): number {
    if (!style) return 0;
    const s = this.nextStrike(c, style);
    return c.radius + this.base(c, bodily(style, s)).range * s.reach;
  }

  /** Замахивается (удар ещё не нанесён). */
  winding(c: Character): boolean {
    const a = c.melee.attack;
    return !!a && !a.done;
  }

  /** Бьёт: замах или отход. */
  attacking(c: Character): boolean {
    const a = c.melee.attack;
    return !!a && this.now < a.end && !a.broken;
  }

  /** Можно начать удар: на ногах, не сбит, не вырубили, руки свободны, прошлый удар отработан. */
  ready(c: Character): boolean {
    const m = c.melee;
    const now = this.now;
    return c.alive && now >= c.nextShot && m.ko <= now && m.stagger <= now && !this.combat.busy(c) && !(m.attack && !m.attack.done);
  }

  /**
   * Начать удар в сторону (tx, ty): замах, урон — в момент удара (update). style — кулаки (punch) или
   * по тому, что в руках. Возвращает, кого удар достанет сейчас (урона ещё нет); null — не вышло или некого.
   * Рано (идёт отход) — удар встаёт в очередь и выходит сам, как только можно (серия без провалов).
   */
  start(c: Character, tx: number, ty: number, style: MeleeStyle | null = this.styleOf(c), move: StrikeDef | null = null): Character | null {
    if (!style) return null;
    const now = this.now;
    const m = c.melee;
    if (!this.ready(c)) {
      if (c.alive && m.attack?.done && c.nextShot - now <= MELEE.buffer && m.stagger <= now && m.ko <= now) {
        if (m.queued <= now) this.queue.push(c);
        m.queued = now + MELEE.buffer;
      }
      return null;
    }
    const chain = this.chainOf(c, style);
    const step = now <= m.comboUntil ? m.combo % chain.length : 0;
    const counter = !move && this.countering(c, style);
    const strike = move ?? (counter && this.meets(c) ? SCHOOLS[fightSkill(c).school].counter : chain[step]);
    const as = bodily(style, strike);
    c.facing = Math.atan2(ty - c.y, tx - c.x);
    m.block = false;
    m.queued = 0;
    const at = now + strike.windup * this.tempoOf(c, counter);
    const end = at + strike.recover;
    // На кого замахнулся: из тех, кого удар достаёт, — ближе всех к точке, куда бьёт.
    const aim = this.target(c, as, strike, tx, ty);
    m.attack = { style: as, weapon: c.weapon, strike, step, aim, start: now, at, end, done: false, hit: false, broken: false };
    c.nextShot = end;
    m.combo = strike.heavy || move || counter ? 0 : step + 1;
    if (this.arts) {
      m.attack.counter = counter || (style !== 'fists' && m.counter > now);
      m.counter = 0;
      const S = MARTIAL.stamina;
      if (this.combat.dashes.on) {
        c.stamina = Math.max(0, c.stamina - (move ? (m.move && m.move.step > 0 ? S.strike : S.special) : strike.heavy ? S.heavy : S.strike) * (1 - S.thrift * fightK(c)));
        c.exertAt = now;
      }
      // Комбинация кончилась — дальше другая: игрок — по кругу, NPC — как выйдет.
      if (strike.heavy && !move && !counter) m.chain = c.isPlayer ? m.chain + 1 : this.rng.int(0, this.combosOf(c, style).length - 1);
    }
    m.comboUntil = end + MELEE.combo.window;
    m.stance = Math.max(m.stance, end + MELEE.stance);
    this.pending.push(c);
    this.stats.attacks++;
    return aim;
  }

  /** Учебная стойка: кулаки подняты, ещё немного. */
  spar(c: Character): void {
    c.melee.stance = Math.max(c.melee.stance, this.now + 0.5);
  }

  /**
   * Учебный удар (спарринг, груша — ai/drillStep.ts): рисуется и слышен, как настоящий, но без урона, отброса и тревоги.
   * foe вздрагивает, а закрылся (blocked) — принимает на блок.
   */
  show(c: Character, tx: number, ty: number, strike: StrikeDef, foe: Character | null, blocked: boolean): void {
    if (!c.alive || c.downed || c.weapon) return;
    const now = this.now;
    c.facing = Math.atan2(ty - c.y, tx - c.x);
    const at = now + strike.windup;
    c.melee.attack = { style: 'fists', weapon: null, strike, step: 0, aim: null, start: now, at, end: at + strike.recover, done: true, hit: true, broken: false };
    this.spar(c);
    const dir = c.facing;
    const fx = this.combat.emit('block', tx - Math.cos(dir) * 6, ty - Math.sin(dir) * 6, dir, null, c, foe, null, 0);
    fx.style = 'fists';
    fx.heavy = !!strike.heavy;
    if (!foe) return;
    foe.melee.struckAt = at;
    foe.melee.struckAng = dir;
    foe.melee.struckPow = blocked ? 0.08 : 0.22;
    this.spar(foe);
  }

  /**
   * Поднять или опустить блок (игрок — ПКМ, NPC в драке). Не закрыться: в замахе и отходе, сбитому,
   * вырубленному, с пробитым блоком, с огнестрелом в руках. Возвращает, поднят ли блок.
   */
  guard(c: Character, on: boolean): boolean {
    const m = c.melee;
    const now = this.now;
    const can =
      on && c.alive && this.styleOf(c) !== null && m.ko <= now && m.guardBreak <= now && (m.block || m.stagger <= now) &&
      !(m.attack && now < m.attack.end && !m.attack.broken) && !this.combat.busy(c);
    if (can && !m.block) m.blockSince = now;
    m.block = can;
    if (can) m.stance = Math.max(m.stance, now + MELEE.stance);
    return can;
  }

  /** Вырубили кулаками: лежит до. */
  knockedOut(c: Character): boolean {
    return c.melee.ko > this.now;
  }

  /** Лежит: вырубили, сбили с ног или летит от броска. */
  lying(c: Character): boolean {
    return c.melee.ko > this.now || c.melee.fell > this.now;
  }

  /** Уклониться от удара, что идёт с направления ang (от кого): корпус в сторону. false — не до того. */
  evade(c: Character, ang: number): boolean {
    const m = c.melee;
    const now = this.now;
    const E = MARTIAL.evade;
    if (!this.arts || !c.alive || m.stagger > now || m.evadeNext > now || this.combat.busy(c) || (m.attack && now < m.attack.end && !m.attack.broken)) return false;
    m.block = false;
    m.evade = now + E.time;
    m.evadeAt = now;
    m.evadeNext = m.evade + E.gap;
    m.evadeSide = this.rng.chance(0.5) ? 1 : -1;
    m.stance = Math.max(m.stance, now + MELEE.stance);
    this.push(c, ang + (m.evadeSide * Math.PI) / 2, E.push / Math.sqrt(c.mass));
    return true;
  }

  /** Кто ещё может теснить цель: одного бьют не всей толпой (MARTIAL.ai.crowd). */
  mayPress(c: Character, o: Character): boolean {
    let n = 0;
    for (const x of this.entities.near(o.x, o.y, MARTIAL.ai.crowdSeek, near)) if (x !== c && x.melee.press === o && x.melee.pressUntil > this.now) n++;
    // К тому, кто намного сильнее, подходят по одному.
    return n < (fightSkill(o).level - fightSkill(c).level >= MARTIAL.ai.awe ? 1 : MARTIAL.ai.crowd);
  }

  /** Шаг боя: нажатые заранее удары, удары в момент удара, следы. */
  update(dt: number): void {
    const now = this.now;
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const c = this.queue[i];
      const m = c.melee;
      if (m.queued < now || !c.alive) {
        m.queued = 0;
        this.queue.splice(i, 1);
      } else if (this.ready(c)) {
        this.queue.splice(i, 1);
        this.start(c, c.x + Math.cos(c.facing) * 40, c.y + Math.sin(c.facing) * 40);
      }
    }
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const c = this.pending[i];
      const a = c.melee.attack;
      if (!a || a.done) {
        this.pending.splice(i, 1);
        continue;
      }
      // Сбили замах, упал, вырубили, занял руки, сменил оружие — удар сорван.
      if (!c.alive || c.downed || c.melee.ko > now || c.melee.stagger > a.start || c.weapon !== a.weapon || this.combat.busy(c)) {
        this.pending.splice(i, 1);
        a.done = a.broken = true;
        c.melee.combo = 0;
        c.nextShot = Math.min(c.nextShot, now);
        if (c.alive && !c.downed) this.stats.interrupts++;
        continue;
      }
      if (now < a.at) continue;
      this.pending.splice(i, 1);
      this.strike(c, a);
    }
    if (this.arts) {
      if (this.movers.length) this.updateMoves();
      this.updateFallen(dt);
    }
    for (let i = this.swings.length - 1; i >= 0; i--) if ((this.swings[i].t -= dt) <= 0) this.swings.splice(i, 1);
  }

  /** Убрать всё (новый раунд, город). */
  clear(): void {
    this.swings.length = 0;
    this.pending.length = 0;
    this.queue.length = 0;
    this.flying.length = 0;
    this.grounded.length = 0;
    this.labels.length = 0;
    this.movers.length = 0;
    this.openings.clear();
  }

  /** Летящие от броска, лежащие сбитые, названия приёмов. */
  private updateFallen(dt: number): void {
    const now = this.now;
    for (let i = this.flying.length - 1; i >= 0; i--) {
      const c = this.flying[i];
      const f = c.melee.flight;
      if (!f || !c.alive || c.downed) {
        c.melee.flight = null;
        this.flying.splice(i, 1);
        continue;
      }
      const k = Math.min(1, (now - f.at) / (f.until - f.at));
      c.x = f.x0 + (f.x1 - f.x0) * k;
      c.y = f.y0 + (f.y1 - f.y0) * k;
      c.vx = c.vy = 0;
      if (k < 1) continue;
      this.flying.splice(i, 1);
      c.melee.flight = null;
      this.land(c, f);
    }
    for (let i = this.grounded.length - 1; i >= 0; i--) {
      const c = this.grounded[i];
      const m = c.melee;
      if (m.fell > now && c.alive && !c.downed) continue;
      this.grounded.splice(i, 1);
      m.fell = 0;
      if (!c.alive || c.downed || m.ko > now) continue;
      // Встаёт: мастер — разгибом, остальные — с колена.
      const F = MARTIAL.fell;
      m.footing = now + F.guard;
      m.stance = Math.max(m.stance, now + MELEE.stance);
      if (fightSkill(c).level >= F.kip) {
        m.kipAt = now;
        m.stagger = Math.max(m.stagger, now + F.kipTime);
      } else c.kneelUntil = Math.max(c.kneelUntil, now + F.rise);
    }
    for (let i = this.labels.length - 1; i >= 0; i--) if ((this.labels[i].t -= dt) <= 0) this.labels.splice(i, 1);
  }

  /** Подписать приём над тем, по кому пришёлся (виден — значит, рядом с игроком). */
  private label(at: Character, text: string, counter: boolean): void {
    if (!at.visible && !at.isPlayer) return;
    if (this.labels.length >= 10) this.labels.shift();
    this.labels.push({ x: at.x, y: at.y, text, counter, t: MARTIAL_LOOK.label.time, life: MARTIAL_LOOK.label.time });
  }

  /** Момент удара: выпад вперёд, кого достал — урон, след и эффект. */
  private strike(c: Character, a: MeleeAttack): void {
    const s = a.strike;
    a.done = true;
    const ang = c.facing;
    this.push(c, ang, s.lunge / Math.sqrt(c.mass));
    // Бьёт того, на кого замахнулся. Тот ушёл (или замах в пустоту): NPC — мимо, прохожих не задевает;
    // игрок — по тому, кто подвернулся.
    const t = a.aim && (this.reaches(c, a.aim, a.style, s) || (a.sure && this.close(c, a.aim, a.style, s))) ? a.aim : c.isPlayer && !a.sure ? this.target(c, a.style, s) : null;
    const slip = !!t && this.arts && this.slipped(c, t, a);
    const reach = c.radius + this.base(c, a.style).range * s.reach;
    const L = MELEE_LOOK.trail;
    // Выпад попал — след обрывается у тела цели, а не за её спиной.
    const stop = t ? Math.max(c.radius, Math.min(reach, Math.hypot(t.x - c.x, t.y - c.y) - t.radius * 0.4)) : reach;
    this.swings.push({ by: c, ang, half: s.arc * DEG, reach, stop, motion: s.motion, side: s.side, style: a.style, heavy: !!s.heavy, hit: !!t && !slip, strike: s, t: L.sweep + L.fade, life: L.sweep + L.fade });
    const fx = this.combat.emit('swing', c.x + Math.cos(ang) * reach * 0.7, c.y + Math.sin(ang) * reach * 0.7, ang, classOf(a.style), c, t, null, s.heavy ? 1 : 0);
    fx.style = a.style;
    fx.heavy = !!s.heavy;
    fx.limb = s.limb;
    if (!t || slip) {
      this.stats.whiffs++;
      if (t) this.evaded(c, t, a, ang);
      // Пьяный промахнулся со всей дури — сам и лёг.
      const D = MARTIAL.drunk;
      if (this.arts && s.heavy && c.drunk >= D.from && this.rng.chance(D.trip)) this.knockdown(c, null, ang, MARTIAL.fell.push);
      return;
    }
    a.hit = true;
    this.hit(c, t, a);
    if (!this.arts || !s.wide) return;
    for (const o of this.entities.near(c.x, c.y, reach + 16, under)) {
      if (o === c || o === t || !this.foes(c, o) || !this.reaches(c, o, a.style, s)) continue;
      if (this.slipped(c, o, a)) this.stats.evades++;
      else this.hit(c, o, a);
    }
  }

  /** Удар приёма достаёт и чуть дальше обычного: бьющий доскользил. */
  private close(c: Character, o: Character, style: MeleeStyle, s: StrikeDef): boolean {
    if (!o.alive || o.downed || o.melee.flight || this.lying(o)) return false;
    return Math.hypot(o.x - c.x, o.y - c.y) - o.radius - c.radius <= this.base(c, style).range * s.reach + MARTIAL.move.slack && lineOfSight(this.map, c.x, c.y, o.x, o.y);
  }

  /** Ушёл ли t от удара: рывком, уклоном корпуса, присел под удар в голову, пьяного качнуло. */
  private slipped(c: Character, t: Character, a: MeleeAttack): boolean {
    const s = a.strike;
    if (a.sure) return false;
    if (t.dash?.kind === 'dash' && t.dash.t < MARTIAL.dash.early) return true;
    if (s.aim === 'high' && t.crouch) return true;
    if (s.limb === 'grab' || s.aim === 'low') return false;
    return t.melee.evade > this.now || (t.drunk >= MARTIAL.drunk.from && !behind(t, c) && this.rng.chance(MARTIAL.drunk.sway));
  }

  /** Удар ушёл мимо увернувшегося: бьющий провалился, у того — миг на контрприём. */
  private evaded(c: Character, t: Character, a: MeleeAttack, ang: number): void {
    const now = this.now;
    const E = MARTIAL.evade;
    a.end += E.miss;
    c.nextShot = Math.max(c.nextShot, a.end);
    c.melee.combo = 0;
    t.melee.counter = now + E.counter;
    t.melee.stance = Math.max(t.melee.stance, now + MELEE.stance);
    this.stats.evades++;
    this.teach(t, c, 'evade');
    const fx = this.combat.emit('evade', t.x, t.y, ang, null, c, t);
    fx.heavy = !!a.strike.heavy;
    this.onShow('dodge', t, c);
    // Замахнулся на ВС — нападение, даже если тот увернулся.
    if (!c.disguised && !FACTIONS[c.faction].authority && FACTIONS[t.faction].authority) this.combat.damage(t, 0, c, null);
    if (a.style === 'fists') this.combat.onPunch(t, c);
  }

  /**
   * Кого достаёт удар: ближайший в секторе перед собой; с точкой (tx, ty) — ближе всех к ней (в кого
   * целились). null — некого.
   */
  private target(c: Character, style: MeleeStyle, s: StrikeDef, tx?: number, ty?: number): Character | null {
    const reach = this.base(c, style).range * s.reach;
    let best: Character | null = null;
    let bestScore = Infinity;
    for (const o of this.entities.near(c.x, c.y, c.radius + reach + 16, near)) {
      if (o === c || !this.reaches(c, o, style, s)) continue;
      const gap = Math.hypot(o.x - c.x, o.y - c.y) - o.radius - c.radius;
      const da = Math.abs(diff(Math.atan2(o.y - c.y, o.x - c.x), c.facing));
      const score = (tx === undefined || ty === undefined ? gap + da * 8 : Math.hypot(o.x - tx, o.y - ty) + gap * 0.5) + (o.downed ? 30 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = o;
      }
    }
    return best;
  }

  /** Достаёт ли удар o: на дальности, в секторе (вплотную — и сбоку, но не за спиной), без стены между. */
  private reaches(c: Character, o: Character, style: MeleeStyle, s: StrikeDef): boolean {
    // Лежачего (ранен, нокаут) кулаком не бьют; оружием — добивают.
    if (!o.alive || o.melee.flight || (style === 'fists' && (o.downed || this.lying(o)))) return false;
    const reach = this.base(c, style).range * s.reach;
    const gap = Math.hypot(o.x - c.x, o.y - c.y) - o.radius - c.radius;
    if (gap > reach) return false;
    const half = s.arc * DEG;
    const da = Math.abs(diff(Math.atan2(o.y - c.y, o.x - c.x), c.facing));
    if (da > (gap <= 4 ? Math.max(half, 100 * DEG) : half)) return false;
    return lineOfSight(this.map, c.x, c.y, o.x, o.y);
  }

  /** Чем t сейчас закрывается (блок поднят, не пробит, не сбит и не вырубили) или null. */
  private guardOf(t: Character): MeleeStyle | null {
    const m = t.melee;
    const now = this.now;
    if (!m.block || m.guardBreak > now || m.ko > now || this.combat.busy(t)) return null;
    return this.styleOf(t);
  }

  private hit(c: Character, t: Character, a: MeleeAttack): void {
    const now = this.now;
    const s = a.strike;
    const style = a.style;
    const B = MELEE.block;
    const b = this.base(c, style);
    const dir = Math.atan2(t.y - c.y, t.x - c.x);
    const hx = t.x - Math.cos(dir) * t.radius;
    const hy = t.y - Math.sin(dir) * t.radius;
    const tm = t.melee;
    const back = behind(t, c);
    if (s.limb === 'grab') return this.grapple(c, t, a, dir, hx, hy, back);
    const guard = back || a.counter || a.sure ? null : this.guardOf(t);
    // Удар приёма, но не последний: держит соперника на месте до следующего.
    const run = c.melee.move;
    if (tm.move && !tm.move.sure) tm.move = null;
    const mid = !!run && a.last === false;
    const mt = tm.move?.sure ? MARTIAL.move.armor : 1;
    let take = 1;
    let blocked = false;
    if (guard && Math.abs(diff(dir + Math.PI, t.facing)) <= B.arc * DEG) {
      if (!s.heavy && (this.arts && !t.isPlayer ? tm.parryOk : now - tm.blockSince <= B.parry)) return this.parry(c, t, dir, hx, hy, style, guard);
      blocked = true;
      this.stats.blocks++;
      // Закрылся от первого удара — приём не вышел.
      if (!s.heavy) c.melee.move = null;
      if (s.heavy) {
        // Тяжёлый пробивает блок: руки разбиты в стороны, закрыться не выйдет ещё guardBreak с.
        tm.block = false;
        tm.guardBreak = now + B.guardBreak;
        take = B.heavyTake;
        this.stats.breaks++;
      } else take = B.take[guard][style];
    }
    // Зона: в спину — корпус; голыми руками от ножа — порез по рукам.
    let zone: 'head' | 'torso' | 'arm' | 'leg' = s.aim === 'low' ? 'leg' : back ? 'torso' : this.rng.chance(s.head) ? 'head' : 'torso';
    if (blocked && style === 'blade' && guard === 'fists') zone = 'arm';
    const armor = armorOf(t);
    const plate = zone === 'head' ? armor.head : zone === 'torso' ? armor.torso : 0;
    let mul = s.damage * MELEE.zones[zone];
    let reduce: number;
    if (style === 'blade') {
      // Нож в спину — всегда удар в полную силу и мимо брони.
      if (back) mul = Math.max(1, s.damage) * b.backstab;
      reduce = back ? 1 : 1 - plate * (1 - b.pierce);
    } else {
      if (back) mul *= MELEE.backMul;
      reduce = 1 - plate * 0.5;
    }
    let dmg = b.damage * mul * reduce * take * this.powerOf(c, !!a.counter) * (this.arts && style === 'fists' ? MARTIAL.damage * mix(MARTIAL.skill.tough, fightK(t)) : 1) * (run ? MARTIAL.move.damage : 1) * mt;
    // Кулаком не убить: здоровье не ниже порога (дальше — нокаут).
    if (style === 'fists') dmg = Math.min(dmg, Math.max(0, t.health - FISTS.floor));
    // Последний удар добивающего приёма: избитый падает без памяти.
    if (run && a.last && run.tech.finish && style === 'fists' && t.health - dmg < t.maxHealth * run.tech.finish) dmg = Math.max(dmg, t.health - FISTS.floor);
    // Сбит (в блоке — нет, пока блок не пробит), оглушён, отброшен.
    const hard = !blocked || !!s.heavy;
    // Сильный удар в стену за спиной: ещё больнее.
    const slam = this.arts && hard && s.knock >= MARTIAL.slam.from && !lineOfSight(this.map, t.x, t.y, t.x + Math.cos(dir) * MARTIAL.slam.reach, t.y + Math.sin(dir) * MARTIAL.slam.reach);
    if (slam) {
      dmg *= 1 + MARTIAL.slam.mul;
      if (style === 'fists') dmg = Math.min(dmg, Math.max(0, t.health - FISTS.floor));
      tm.stagger = Math.max(tm.stagger, now + s.stagger + MARTIAL.slam.stagger);
      this.stats.slams++;
      this.combat.emit('slam', t.x + Math.cos(dir) * 10, t.y + Math.sin(dir) * 10, dir, null, c, t, null, 1);
    }
    if (mid) {
      const next = run!.tech.chain[run!.step + 1];
      tm.stagger = Math.max(tm.stagger, now + (a.end - a.at) * MARTIAL.move.rest + next.windup * this.tempoOf(c, false) + MARTIAL.move.hold);
      tm.move = null;
    } else if (hard && mt === 1) {
      const P = MARTIAL.poise;
      const poise = this.arts ? (1 - P.hold * fightK(t)) * (now - tm.struckAt < P.gap ? P.repeat : 1) : 1;
      tm.stagger = Math.max(tm.stagger, now + s.stagger * poise * (back ? MELEE.backMul : 1));
    }
    t.stunUntil = Math.max(t.stunUntil, now + b.stun * s.stun * (hard ? 1 : 0.25));
    t.aim = 0;
    this.push(t, dir, (s.knock * (blocked ? B.knockMul : 1) * (mid ? MARTIAL.move.pull : 1)) / Math.sqrt(t.mass));
    tm.struckBy = c;
    this.teach(c, t, s.heavy ? 'heavy' : 'hit');
    this.teach(t, c, blocked ? 'block' : 'taken');
    tm.struckAt = now;
    tm.struckAng = dir;
    tm.struckPow = blocked ? 0.25 : Math.min(1, dmg / 30 + (s.heavy ? 0.35 : 0.1));
    tm.stance = Math.max(tm.stance, now + MELEE.stance);
    this.stats.hits++;
    this.combat.stats.hit++;
    if (style !== 'fists') this.combat.hits++;
    // Брызги — по ходу клинка: у дуги — вдоль взмаха, у выпада — насквозь.
    const fxAng = s.motion === 'slash' ? dir + s.side * Math.PI * 0.35 : dir;
    const fx = this.combat.emit(blocked ? 'block' : 'stab', hx, hy, fxAng, classOf(style), c, t, zone, dmg, back);
    fx.style = style;
    fx.heavy = !!s.heavy;
    fx.limb = s.limb;
    if (blocked) fx.guard = guard ?? undefined;
    if (dmg > 0 && style === 'blade') {
      this.combat.addDecal(hx + Math.cos(dir) * 6, hy + Math.sin(dir) * 6, 'blood', COMBAT.decals.bloodTime, this.rng.range(0, Math.PI), this.rng.range(0.7, 1.1));
      this.combat.wound(t, dmg, zone);
    } else if (dmg > 4 && !blocked && (zone === 'head' || s.heavy) && this.rng.chance(0.3)) {
      // Разбитый нос — пара капель на земле.
      this.combat.addDecal(hx + Math.cos(dir) * 8, hy + Math.sin(dir) * 8, 'blood', COMBAT.decals.bloodTime * 0.5, this.rng.range(0, Math.PI), this.rng.range(0.35, 0.55));
    }
    if (back && style === 'blade' && c.isPlayer) this.bus.emit('log', { text: `Удар в спину: ${t.name}.`, kind: 'world' });
    if (dmg > 0 && hard && style === 'fists' && this.slays(c, t, !!s.heavy || !!(run && a.last))) return this.slay(c, t, dir);
    if (dmg > 0) {
      this.combat.damage(t, dmg, c, zone);
      this.combat.shockBy(t, dmg, IMPACT.shock.melee);
    } else if (!c.disguised && !FACTIONS[c.faction].authority && FACTIONS[t.faction].authority) this.combat.damage(t, 0, c, zone);
    if (this.arts && t.alive && !t.downed) this.aftermath(c, t, a, dir, hard, slam);
    if (style === 'fists' && t.alive && !t.downed && t.health <= FISTS.floor + 0.01 && tm.ko <= now) this.knockout(t, c, dir);
    if (style === 'fists') this.combat.onPunch(t, c);
  }

  /** Смертоносный: станет ли этот удар последним. */
  private slays(c: Character, t: Character, heavy: boolean): boolean {
    if (!this.arts || t.downed || fightRank(c) < LETHAL) return false;
    const K = MARTIAL.lethal;
    return this.rng.chance((heavy ? K.heavy : K.light) * (1 - K.hold * fightK(t)) * (1 - K.helmet * armorOf(t).head));
  }

  /** Убил одним ударом: без тяжёлого ранения, сразу. */
  private slay(c: Character, t: Character, dir: number): void {
    const L = MARTIAL_LOOK.label;
    this.stats.slain++;
    this.teach(c, t, 'ko');
    this.onShow('kill', c, t);
    if (t.visible || t.isPlayer) this.labels.push({ x: t.x, y: t.y, text: L.kill, counter: false, color: FIGHT_RANKS[LETHAL].color, t: L.killTime, life: L.killTime });
    t.melee.flight = null;
    t.melee.struckAng = t.fallAng = dir;
    const fx = this.combat.emit('ko', t.x, t.y, dir, null, c, t, 'head', 0);
    fx.style = 'fists';
    this.combat.damage(t, t.health, c, 'head', true);
  }

  /** После удара: контрприём и приём подписаны, лоу-кик сушит ногу, сильный сбивает с ног. */
  private aftermath(c: Character, t: Character, a: MeleeAttack, dir: number, hard: boolean, slam: boolean): void {
    const s = a.strike;
    if (a.counter) this.stats.counters++;
    const run = c.melee.move;
    if (run ? a.last : hard && (s.show || a.counter)) {
      this.label(t, run ? run.tech.name : s.name, !!a.counter);
      this.onShow('show', c, t);
    }
    if (s.aim === 'low' && hard) t.limpUntil = Math.max(t.limpUntil, this.now + MARTIAL.deadLeg);
    if (!hard || a.last === false || t.melee.move?.sure || (!s.fell && !slam) || t.health <= FISTS.floor + 0.01) return;
    const S = MARTIAL.skill;
    const p = ((s.fell ?? 0) + (slam ? MARTIAL.slam.fell : 0)) * mix(S.fell, fightK(c)) * (1 - S.footing * fightK(t)) * (a.counter || run ? 1.35 : 1);
    if (this.rng.chance(Math.min(0.95, p))) this.knockdown(t, c, dir, MARTIAL.fell.push + s.knock * 0.12);
  }

  /** Сбить с ног: лежит недолго и встаёт сам. by null — упал сам. */
  knockdown(t: Character, by: Character | null, dir: number, push: number, time?: number): boolean {
    const now = this.now;
    const m = t.melee;
    if (!t.alive || t.downed || this.lying(t) || m.footing > now) return false;
    const F = MARTIAL.fell;
    this.topple(t, (time ?? this.rng.range(F.time[0], F.time[1])) * (1 - F.quick * fightK(t)));
    t.fallAng = dir;
    t.fall = newFall(t, now, dir, push, 'torso', t.crouch);
    this.grounded.push(t);
    this.combat.emit('fall', t.x, t.y, dir, null, by, t, null, 0.6);
    return true;
  }

  /** Упал на time с: блок и замах сорваны. */
  private topple(t: Character, time: number): void {
    const m = t.melee;
    m.fell = this.now + time;
    m.downs++;
    m.move = null;
    m.block = false;
    m.combo = 0;
    m.counter = 0;
    if (m.attack && !m.attack.done) m.attack.done = m.attack.broken = true;
    t.stunUntil = Math.max(t.stunUntil, m.fell);
    t.dash = null;
    t.wantX = t.wantY = 0;
    this.stats.falls++;
  }

  /** Захват: не дался — расцепились; вышло — бросок. Блок от захвата не спасает. */
  private grapple(c: Character, t: Character, a: MeleeAttack, dir: number, hx: number, hy: number, back: boolean): void {
    const now = this.now;
    const T = MARTIAL.throw;
    const tm = t.melee;
    const caught = back || a.counter || tm.stagger > now;
    const p = Math.max(T.resist.min, Math.min(T.resist.max, T.resist.base + (fightSkill(t).level - fightSkill(c).level) * T.resist.perLevel + t.burden * 0.12)) * (caught ? 0.3 : 1);
    if (!c.disguised && !FACTIONS[c.faction].authority && FACTIONS[t.faction].authority) this.combat.damage(t, 0, c, null);
    tm.stance = Math.max(tm.stance, now + MELEE.stance);
    if (!a.sure && (this.rng.chance(p) || tm.footing > now)) {
      this.stats.blocks++;
      c.melee.move = null;
      c.melee.stagger = Math.max(c.melee.stagger, now + 0.35);
      this.push(c, dir + Math.PI, 120 / Math.sqrt(c.mass));
      this.push(t, dir, 90 / Math.sqrt(t.mass));
      const fx = this.combat.emit('block', hx, hy, dir, null, c, t);
      fx.style = fx.guard = 'fists';
      this.combat.onPunch(t, c);
      return;
    }
    this.stats.hits++;
    this.stats.throws++;
    if (a.counter) this.stats.counters++;
    a.hit = true;
    tm.struckBy = c;
    this.teach(c, t, 'heavy');
    this.teach(t, c, 'taken');
    this.label(t, c.melee.move?.tech.name ?? a.strike.name, !!a.counter);
    this.launch(c, t, a.strike, dir);
  }

  /** Бросить t: летит туда, где есть место (через бедро — за спину бросающему, проход в ноги — перед ним). */
  private launch(c: Character, t: Character, s: StrikeDef, dir: number): void {
    const now = this.now;
    const T = MARTIAL.throw;
    const side = this.rng.chance(0.5) ? 1 : -1;
    const ways = s.throws === 'hip' ? [2.5 * side, -2.5 * side, 1.6 * side, -1.6 * side, 0] : [0, 0.6 * side, -0.6 * side, 2.5 * side, -2.5 * side];
    let x1 = t.x;
    let y1 = t.y;
    let ang = dir;
    const dist = s.toss?.dist ?? T.dist;
    for (const w of ways) {
      const x = c.x + Math.cos(dir + w) * dist;
      const y = c.y + Math.sin(dir + w) * dist;
      if (circleHitsSolid(this.map, x, y, t.bodyRadius + 1) || !lineOfSight(this.map, c.x, c.y, x, y)) continue;
      x1 = x;
      y1 = y;
      ang = dir + w;
      break;
    }
    const fly = s.toss?.time ?? T.flight;
    const until = now + fly;
    this.topple(t, fly + T.stay * (1 - MARTIAL.fell.quick * fightK(t)));
    t.vx = t.vy = 0;
    t.fallAng = ang;
    t.melee.flight = { x0: t.x, y0: t.y, x1, y1, at: now, until, h: s.toss?.h ?? (s.throws === 'hip' ? T.height : T.height * 0.6), by: c, strike: s, turn: x1 >= t.x ? 1 : -1, mul: c.melee.move ? MARTIAL.move.damage : 1, finish: c.melee.move?.tech.finish ?? 0 };
    this.flying.push(t);
    const fx = this.combat.emit('throw', t.x, t.y, ang, null, c, t);
    fx.style = 'fists';
  }

  /** Приземлился после броска: урон, встряска; на кого упал — того сбивает. */
  private land(t: Character, f: Flight): void {
    const now = this.now;
    const T = MARTIAL.throw;
    const ang = Math.atan2(f.y1 - f.y0, f.x1 - f.x0) || t.fallAng;
    // Уже лежит (кукла падала в воздухе), о землю её встряхнуло.
    t.fall = newFall(t, now - RAGDOLL.lateAfter - 1, ang, MARTIAL.fell.push, 'torso');
    t.fall.jolts.push({ at: now, ang, push: 110, zone: 'torso' });
    this.grounded.push(t);
    const fx = this.combat.emit('fall', t.x, t.y, ang, null, f.by, t, null, 1);
    fx.heavy = true;
    let dmg = Math.min(FISTS.damage * f.strike.damage * (1 - armorOf(t).torso * 0.5) * this.powerOf(f.by, false) * MARTIAL.damage * mix(MARTIAL.skill.tough, fightK(t)) * f.mul, Math.max(0, t.health - FISTS.floor));
    if (t.health - dmg < t.maxHealth * f.finish) dmg = Math.max(0, t.health - FISTS.floor);
    t.melee.struckAt = now;
    t.melee.struckAng = ang;
    t.melee.struckPow = 1;
    for (const o of this.entities.near(t.x, t.y, T.domino.r, under)) {
      if (o === t || o === f.by || !o.alive || o.downed || this.lying(o)) continue;
      const to = Math.atan2(o.y - t.y, o.x - t.x);
      o.melee.stagger = Math.max(o.melee.stagger, now + 0.35);
      this.push(o, to, T.domino.push / Math.sqrt(o.mass));
      if (!o.isPlayer && this.rng.chance(T.domino.knock)) this.knockdown(o, null, to, MARTIAL.fell.push * 0.7, T.domino.time);
    }
    if (dmg > 0 && this.slays(f.by, t, true)) return this.slay(f.by, t, ang);
    if (dmg > 0) {
      this.combat.damage(t, dmg, f.by, 'torso');
      this.combat.shockBy(t, dmg, IMPACT.shock.melee);
    }
    this.onShow('throw', f.by, t);
    if (t.alive && !t.downed && t.health <= FISTS.floor + 0.01) this.knockout(t, f.by, ang, true);
    this.combat.onPunch(t, f.by);
  }

  /** Парирование: урона нет, бьющий сбит и отброшен, его серия сначала. */
  private parry(c: Character, t: Character, dir: number, hx: number, hy: number, style: MeleeStyle, guard: MeleeStyle): void {
    const now = this.now;
    const B = MELEE.block;
    const m = c.melee;
    m.stagger = Math.max(m.stagger, now + B.parryStagger);
    m.combo = 0;
    m.move = null;
    m.struckAt = now;
    m.struckAng = dir + Math.PI;
    m.struckPow = 0.45;
    this.push(c, dir + Math.PI, B.parryKnock / Math.sqrt(c.mass));
    t.melee.stance = Math.max(t.melee.stance, now + MELEE.stance);
    if (this.arts) {
      t.melee.counter = now + MARTIAL.evade.counter;
      t.melee.parryOk = t.melee.block = false;
      this.teach(t, c, 'parry');
    }
    this.stats.parries++;
    this.stats.blocks++;
    const fx = this.combat.emit('parry', hx, hy, dir + Math.PI, classOf(guard), t, c, null, 0);
    fx.style = style;
    fx.guard = guard;
    // Ударить ВС — нападение, даже если он закрылся.
    if (!c.disguised && !FACTIONS[c.faction].authority && FACTIONS[t.faction].authority) this.combat.damage(t, 0, c, null);
    if (style === 'fists') this.combat.onPunch(t, c);
  }

  /** Нокаут кулаком: лежит FISTS.knockout с (оглушён, не бьёт и не закрывается). */
  private knockout(t: Character, by: Character, dir: number, lies = false): void {
    const now = this.now;
    const m = t.melee;
    t.fallAng = dir;
    if (!lies) t.fall = newFall(t, now, dir, RAGDOLL.push.ko, 'head', t.crouch);
    m.fell = 0;
    m.ko = now + FISTS.knockout;
    m.block = false;
    if (m.attack && !m.attack.done) m.attack.done = m.attack.broken = true;
    t.stunUntil = Math.max(t.stunUntil, m.ko);
    t.wantX = t.wantY = 0;
    this.stats.kos++;
    m.move = null;
    this.teach(by, t, 'ko');
    this.teach(t, by, 'beaten');
    const fx = this.combat.emit('ko', t.x, t.y, dir, null, by, t, 'head', 0);
    fx.style = 'fists';
    if (this.arts) this.onShow('ko', by, t);
  }

  /** Толчок: выпад или отброс (px/с, гасит разгон физики); скорость от толчка — не бег. */
  private push(c: Character, ang: number, v: number): void {
    if (v <= 0 || c.downed) return;
    c.vx += Math.cos(ang) * v;
    c.vy += Math.sin(ang) * v;
    c.melee.impulse = this.now + MELEE.impulse;
  }
}

