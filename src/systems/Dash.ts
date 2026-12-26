/** Описание системы — docs/combat.md «Рывки и выносливость». Числа — config/dash.ts, движение тела — entities/dash.ts. */
import type { Character } from '../entities/Character';
import type { CombatSystem } from './CombatSystem';
import { dashLength } from '../entities/dash';
import { skillOf } from '../ai/Footwork';
import { CHARACTER } from '../config/entities';
import { DASH, type DashKind } from '../config/dash';
import { FIELDCRAFT } from '../config/fieldcraft';

const S = DASH.stamina;

/** Выносливость всех персонажей и их рывки, подкаты, нырки (часть мира dash; выключена — сил не считает и рваться не даёт). */
export class Dashes {
  on = false;
  /** Сколько каких приёмов сделано (тесты, отладка). */
  readonly stats: Record<DashKind, number> & { spent: number } = { dash: 0, slide: 0, dive: 0, spent: 0 };
  /** Когда игроку не хватило сил (шкала мигает). */
  deniedAt = -1e9;

  constructor(private readonly combat: CombatSystem) {}

  /** Во сколько раз бойцу дороже бег и рывки: нагрузка тяжелит, выучка бережёт силы. */
  effort(c: Character): number {
    return (1 + S.load * Math.min(1.5, c.burden)) * (1 + (0.5 - skillOf(c)) * S.fit);
  }

  /** Сколько сил стоит приём длиной k (доля полной). */
  cost(c: Character, kind: DashKind, k = 1): number {
    return DASH.moves[kind].cost * Math.max(DASH.minCost, k) * this.effort(c);
  }

  /** Может ли рвануть сейчас (силы — отдельно: enough). */
  can(c: Character, kind: DashKind): boolean {
    const now = this.combat.now;
    const p = c.law.phase;
    if (!this.on || !c.alive || c.dash || now < c.dashNext || this.combat.busy(c) || c.trench) return false;
    if (c.stunUntil > now || c.kneelUntil > now || c.dragging || c.draggedBy || c.reviving || c.inBed || c.asleep || c.seated || c.surrendering) return false;
    if (p === 'checking' || p === 'cuffed' || p === 'entering') return false;
    return kind !== 'slide' || Math.hypot(c.vx, c.vy) >= DASH.slideFrom;
  }

  enough(c: Character, kind: DashKind, k = 1): boolean {
    return !c.spent && c.stamina >= this.cost(c, kind, k);
  }

  /** Насколько резво (нагрузка, рана ноги). */
  private vigor(c: Character): number {
    return (1 - DASH.heavy * Math.min(1.5, c.burden)) * (c.limpUntil > this.combat.now ? DASH.limp : 1);
  }

  /** Какая доля приёма нужна бойцу c на len px (1 — полный, дальше не достанет). */
  share(c: Character, kind: DashKind, len: number): number {
    return Math.max(0.25, Math.min(1, len / (dashLength(kind) * this.vigor(c))));
  }

  /** Рвануть в сторону ang на len px (не дальше, чем умеет). false — нельзя или нет сил. */
  start(c: Character, kind: DashKind, ang: number, len = Infinity): boolean {
    if (!this.can(c, kind)) return false;
    const k = this.share(c, kind, len);
    if (!this.enough(c, kind, k)) {
      if (c.isPlayer) this.deniedAt = this.combat.now;
      return false;
    }
    const M = DASH.moves[kind];
    const v = this.vigor(c);
    const now = this.combat.now;
    const time = M.time * k;
    const rest = M.rest * (1 - skillOf(c) * DASH.skillRest);
    c.stamina = Math.max(0, c.stamina - this.cost(c, kind, k));
    c.exertAt = now + time;
    c.winded = Math.min(1, c.winded + DASH.winded * this.effort(c));
    c.dash = { kind, dx: Math.cos(ang), dy: Math.sin(ang), ang, v0: M.v0 * v, v1: M.v1 * v, time, rest, t: 0, pvx: c.vx, pvy: c.vy, puff: 0 };
    c.dashNext = now + time + rest + DASH.gap;
    c.aiming = false;
    // Кувырок по земле сбивает пламя (стоит в огне — загорится снова).
    if (kind === 'dive' && this.combat.fieldcraft && c.burnUntil > now) c.burnUntil = Math.min(c.burnUntil, now + FIELDCRAFT.fire.roll);
    // Подкат и нырок кончаются присев; боец не вскакивает сразу.
    if (kind !== 'dash') {
      c.crouch = true;
      c.lowUntil = Math.max(c.lowUntil, now + time + rest + 0.25);
    }
    if (kind === 'dive') {
      c.facing = ang;
      c.lowered = 1;
    }
    this.stats[kind]++;
    this.combat.emit('dash', c.x, c.y, ang, null, c, null, null, k).move = kind;
    return true;
  }

  /**
   * Тик живого и не лежащего: силы тратит бег (и рывок — разом), потом отдых. Возвращает множитель скорости: выдохся —
   * только трусцой. Погоню считает Pursuit (Character.paced) — там силы свои, здесь лишь ждут.
   */
  update(c: Character, dt: number): number {
    const now = this.combat.now;
    const d = c.dash;
    if (d) {
      // Нокаут, колено, перевязка — приём прерван.
      if (this.combat.busy(c) || c.kneelUntil > now || c.stunUntil > now) c.dash = null;
      else {
        // Пыль и след по земле: подкат — весь путь, нырок — после приземления.
        if (d.kind !== 'dash' && d.t < d.time && d.t >= d.puff && (d.kind === 'slide' || d.t > d.time * DASH.moves.dive.hold)) {
          d.puff = d.t + 0.06;
          this.combat.emit('skid', c.x, c.y, d.ang, null, c, null, null, 1 - d.t / d.time).move = d.kind;
        }
        return 1;
      }
    }
    if (c.paced > 0) {
      c.paced -= dt;
      return 1;
    }
    const v = c.moveSpeed;
    if (v > S.from) {
      c.stamina = Math.max(0, c.stamina - S.run * Math.min(1.1, (v - S.from) / (CHARACTER.runSpeed - S.from)) * this.effort(c) * dt);
      c.exertAt = now;
    } else if (c.stamina < 1 && now - c.exertAt > S.delay) {
      c.stamina = Math.min(1, c.stamina + S.regen * (v > 20 ? S.walk : c.crouch ? S.low : 1) * dt);
    }
    if (c.stamina <= 0 && !c.spent) {
      c.spent = true;
      this.stats.spent++;
    } else if (c.spent && c.stamina >= S.back) c.spent = false;
    if (!c.spent) return 1;
    c.winded = Math.max(c.winded, S.winded);
    const want = Math.hypot(c.wantX, c.wantY);
    return want > S.jog ? S.jog / want : 1;
  }
}
