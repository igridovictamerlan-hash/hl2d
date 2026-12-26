/** Описание системы — docs/combat.md. */
import type { Character } from '../entities/Character';
import type { AiContext } from './AiContext';
import type { Rng } from '../core/rng';
import { canSeeCircle } from '../world/visibility';
import { faceTowards } from './facing';
import { COMBAT, GRENADE, ROCKET } from '../config/combat';
import { T } from '../world/tiles';
import { castRay, castRayWith } from '../world/visibility';
import { VISION } from '../config/vision';
import { AMMO_ITEM, WEAPONS } from '../config/items';
import { pointSegmentDist2 } from '../core/math';
import { FACTIONS } from '../config/factions';
import { angleDiff, isMedic } from '../systems/CombatSystem';
import { bark } from '../systems/Barks';
import { ally, askCover, sameTeam } from './Teamwork';
import { AI_COMBAT } from '../config/aicombat';
import { aimOffsetY, bodyAcross } from '../systems/hitbox';
import { behind } from '../systems/wounds';
import type { WeaponDef } from '../config/items';
import { TEAMWORK } from '../config/teamwork';
import { CROUCH, SUPPRESS, DOWNED, TACTICS } from '../config/tactics';
import { RESPONSE } from '../config/response';
import { BODY } from '../config/body';
import { TEMPO } from '../config/tempo';
import { IMPACT } from '../config/impact';
import { swingStep, turnRate } from '../entities/body';
import { PLAYERLIKE } from '../config/playerlike';
import { DASH } from '../config/dash';
import { barrelPoint } from '../entities/pixel/gunStance';
import { BALLISTICS } from '../config/ballistics';
import { bySkill, skillOf } from './Footwork';
import { clearRun } from './Dasher';
import { FIELDCRAFT } from '../config/fieldcraft';
import { BLINDFIRE } from '../config/blindfire';
import { CROSSFIRE } from '../config/crossfire';
import { MERCY } from '../config/mercy';
import { blindSpot } from './blindFire';
import type { WeaponId } from '../config/items';
import type { Vec2 } from '../core/math';

const near: Character[] = [];
const onLine: Character[] = [];
const DEG = Math.PI / 180;
/** Кто мешал в последней проверке friendInLineAt, вернувшей true. */
let lineBlocker: Character | null = null;
/** Кто мешал в последней проверке friendInLineAt (замеры). */
export const blockedBy = (): Character | null => lineBlocker;
/** Судьба лежащего раненого: добивает ли его каждая сторона (решается раз за падение). */
const finishFate = new WeakMap<Character, { at: number; sides: Partial<Record<'ota' | 'rebel' | 'cp', boolean>> }>();

/**
 * Есть ли на линии огня от self к точке (x, y) свой — не враг стрелку (кроме skip — цели). Лежащий — нет: пули идут поверх.
 * ИИ в бою (AI_COMBAT.friendly): с запасом на разброс ствола и за точкой — промах летит дальше. Огонь на подавление и
 * беспокоящий огонь по месту (RebelBrain.suppress/harass, Tactician.suppressive) проверяют так каждый выстрел: очередь
 * по посту не идёт сквозь своих, вставших на линию. from — стрелять не с места, а оттуда (смекалка: куда шагнуть); stand —
 * стоя: поверх присевшего рядом своего можно (CombatSystem.overHead). Линия — та, по которой уйдёт пуля: из нарисованного
 * дула (часть мира barrel, CombatSystem.boreOf), от середины тела она в стороне на несколько px — своему в ноги.
 */
export function friendInLineAt(self: Character, x: number, y: number, ctx: AiContext, w: WeaponDef, skip: Character | null = null, from: Vec2 = self, stand = !self.crouch): boolean {
  const smart = ctx.combat.aiCombat;
  // Заслоны (config/crossfire.ts): свой — если пуля и правда идёт в него, посторонний — только перед целью. Огонь по месту (подавление, в
  // дым) — с прежним широким запасом: очередь рассеивается, а кто там, стрелок не видит.
  const cross = ctx.combat.crossfire && skip !== null;
  let fx = from.x;
  let fy = from.y;
  let d = Math.hypot(x - fx, y - fy) || 1;
  if (ctx.combat.barrel && w.mode !== 'melee') {
    const B = BALLISTICS.barrel;
    const m = barrelPoint(self, w.id, Math.atan2(y - fy, x - fx));
    // Цель ближе ствола — линия вдоль взгляда, дальше — из дула точно в точку; начало — у тела стрелка.
    const k = 1 - Math.max(0, Math.min(1, (d - B.near) / (B.far - B.near)));
    x += m.x * k;
    y += m.y * k;
    const mx = fx + m.x;
    const my = fy + m.y;
    const md = Math.hypot(x - mx, y - my) || 1;
    const back = (m.x * (x - mx) + m.y * (y - my)) / md;
    fx = mx - ((x - mx) / md) * back;
    fy = my - ((y - my) / md) * back;
    d = Math.hypot(x - fx, y - fy) || 1;
  }
  const len = smart ? Math.min(w.range, d + (cross ? CROSSFIRE.ally.beyond : AI_COMBAT.friendly.beyond)) : d;
  const ex = fx + ((x - fx) / d) * len;
  const ey = fy + ((y - fy) / d) * len;
  const tan = smart ? Math.tan((ctx.combat.spreadOf(self, w) + self.swayAmp) * DEG) * (cross ? CROSSFIRE.ally.cone : AI_COMBAT.friendly.cone) : 0;
  const mx = (fx + ex) / 2;
  const my = (fy + ey) / 2;
  const half = len / 2;
  // С хитбоксом по рисунку — по телу поперёк линии (пуля вбок задевает голову и ступни, вдоль строя — плечо).
  const hitbox = ctx.combat.hitbox;
  for (const o of ctx.entities.near(mx, my, half + (hitbox ? 20 : 14) + len * tan, onLine)) {
    // Лежащий свой — пули идут поверх.
    if (o === self || o === skip || o.downed || ctx.combat.isHostile(self, o)) continue;
    const along = Math.max(0, Math.min(len, ((o.x - fx) * (ex - fx) + (o.y - fy) * (ey - fy)) / len));
    let margin = hitbox ? bodyAcross(o, (ex - fx) / len, (ey - fy) / len, fx, fy, ctx.combat.now) : o.radius;
    if (!cross) margin += 3 + along * tan;
    else if (sameTeam(self, o, ctx)) {
      if (along <= d) margin += CROSSFIRE.ally.margin + along * tan;
    } else if (along > d) continue;
    if (pointSegmentDist2(o.x, o.y, fx, fy, ex, ey) < margin * margin) {
      if (ctx.combat.overHead(self, o, stand)) continue;
      lineBlocker = o;
      return true;
    }
  }
  return false;
}

/** Свой-чужой по стороне (Протекторат / остальные): выстрел «своего» подсказывает, куда смотреть. */
function differentSides(a: Character, b: Character): boolean {
  return FACTIONS[a.faction].authority !== FACTIONS[b.faction].authority;
}

/**
 * Стрелок для ИИ: выбирает ближайшего врага в угле обзора (глаз на спине нет) в дальности своего
 * огнестрела; раненый или услышавший выстрел сначала поворачивается в примерную сторону. Берёт в руки
 * лучший ствол под дистанцию, реагирует с задержкой, целится (конус сужается, пока стоит) и
 * стреляет, когда конус у цели достаточно узкий; очередями с паузами (отдача успевает спасть),
 * перезаряжается, не стреляет, если на линии огня свой. ВС после боя снова берёт дубинку.
 */
export class Gunner {
  target: Character | null = null;
  /** Не стрелять (скрытная вылазка): цель ведёт и смотрит на неё, но огня не открывает. */
  holdFire = false;
  /** Запрет стрелять поставлен, потому что он медик (config/mercy.ts): ударили — снят. */
  private medicHold = false;
  /** Живой бой: держать ствол наготове, хотя цели не видно (распик: Tactician ставит каждый тик). */
  ready = false;
  private reaction = 0;

  private burst = 0;
  private pause = 0;
  /** Живой бой: сколько уже сводит ствол, не стреляя. */
  private settling = 0;
  /** Живой бой: на сколько секунд эта очередь отстаёт от бегущей цели. */
  private lag = 0;
  private scan = 0;
  private lostFor = 0;

  /** Цель задал мозг (покушение): помнит её заново. Раньше старый счётчик «не вижу» сбрасывал её в тот же тик. */
  engage(t: Character): void {
    this.target = t;
    this.lostFor = 0;
  }
  private calm = 0;
  /** Тревога: куда (примерно) смотреть, с какого момента и до какого. */
  private alert: { x: number; y: number; at: number; until: number } | null = null;
  private seenHurt = -1e9;
  /** Подавление, на которое уже обернулся (ИИ в бою: пули свистят — к стрелку). */
  private seenPress = -1e9;
  private heardUntil = -1e9;
  /** Где последний раз видели цель; когда можно снова думать о гранате. */
  private lastSeen = { x: 0, y: 0, t: -1e9 };
  private nadeCheck = 0;
  private nextNade = 0;
  private nextSmoke = 0;
  /** РПГ: взят для выстрела до этого времени (потом — обратно на автомат). */
  private rocketUntil = 0;
  private nextRocket = 0;
  /** Сколько секунд помнит цель, пропавшую из виду (тактика в укрытии держит дольше). */
  memory = 3;
  /** Цель — лежащий враг, которого решил добить. */
  private finishing = false;
  /**
   * Вес оружия (часть мира weight): куда смотрит ствол (рад), скорость его поворота (рад/с) и когда вели в последний
   * раз (время боя) — свой ствол, а не взгляд: мозг после боя может повернуть голову, ствол от этого не прыгает.
   */
  private barrel = 0;
  private barrelVel = 0;
  private barrelAt = -1e9;
  /**
   * Смекалка (config/fieldcraft.ts): сколько секунд на линии огня стоит свой; куда шагнуть из-за него (Fieldcraft.sidestep) и
   * до какого времени; откуда начал; когда можно снова; второй ствол, взятый вместо перезарядки; когда снова прикладом.
   */
  blocked = 0;
  /** В какую сторону от линии на врага шагнуть, чтобы свой не мешал (±1, как сторона стрейфа; 0 — не мешает). */
  clearSide: -1 | 0 | 1 = 0;
  readonly step = { x: 0, y: 0, until: -1e9 };
  /** Заслоны (config/crossfire.ts): в какой край врага целится (±1) и до какого времени. */
  private clearNext = 0;
  private edge = 1;
  private edgeUntil = -1e9;
  private readonly stepFrom = { x: 0, y: 0, t: -1e9 };
  private nextStep = 0;
  private backup: WeaponId | null = null;
  private nextButt = 0;
  /** Огонь вслепую (config/blindfire.ts): куда, сколько выстрелов осталось, до какого времени держит ствол, когда снова. */
  private readonly blindAt = { x: 0, y: 0 };
  private blindLeft = 0;
  private blindUntil = -1e9;
  private blindNext = 0;
  private blindMask = 0;

  constructor(private readonly rng: Rng) {}

  /** Видит ли self точку: вплотную — во все стороны, дальше — только в угле обзора. */
  static inView(self: Character, x: number, y: number): boolean {
    const d = Math.hypot(x - self.x, y - self.y);
    if (d <= VISION.npcCloseAwareness) return true;
    return Math.abs(angleDiff(Math.atan2(y - self.y, x - self.x), self.facing)) <= (VISION.npcFovDeg * DEG) / 2;
  }

  /** Есть чем воевать: огнестрел с патронами или холодное (нож, дубинка). */
  private armed(self: Character, ctx: AiContext): boolean {
    if (ctx.combat.maxRange(self) > 0) return true;
    for (const id of ctx.combat.weaponsOf(self)) if (WEAPONS[id].mode === 'melee') return true;
    return false;
  }

  acquire(self: Character, ctx: AiContext): Character | null {
    const range = ctx.combat.maxRange(self);
    if (range <= 0) return null;
    let best: Character | null = null;
    // Смекалка: своя цель и тот, кто в меня стреляет, — как будто ближе; за спиной своего — дальше.
    const craft = ctx.combat.fieldcraft && !self.isPlayer;
    let bestD = craft ? range * 2 : range;
    const w = craft && this.blocked > FIELDCRAFT.line.wait ? ctx.combat.weaponOf(self) : null;
    const now = ctx.combat.now;
    let downed: Character | null = null;
    let downedD = range * 0.6;
    // Подпольщик под личиной, которому можно стрелять, сам выбирает цели из Протектората (его пока не узнают).
    const covert = self.faction === 'rebel' && self.disguised && !this.holdFire;
    for (const o of ctx.entities.near(self.x, self.y, range, near)) {
      // Медик — не цель, лежащий тоже (config/mercy.ts).
      if (ctx.combat.mercy && !self.isPlayer && ctx.combat.spared(o)) continue;
      let d = Math.hypot(o.x - self.x, o.y - self.y);
      if (o.downed) {
        // Лежащий враг — не угроза; добить, если больше не в кого (решается раз на каждого).
        if (d < downedD && ctx.combat.isHostile(self, o) && Gunner.inView(self, o.x, o.y) && canSeeCircle(ctx.map, self.x, self.y, o.x, o.y, o.radius)) {
          downedD = d;
          downed = o;
        }
        continue;
      }
      if (!ctx.combat.threat(self, o) && !(covert && o.alive && FACTIONS[o.faction].authority)) continue;
      if (craft) {
        if (d >= range) continue;
        const T = FIELDCRAFT.target;
        if (o === this.target) d *= T.keep;
        if ((o === self.suppressBy && now - self.suppressAt < T.press) || (o === self.lastAttacker && now - self.lastHurt < T.press)) d *= T.threat;
        if (w && d < bestD && friendInLineAt(self, o.x, o.y, ctx, w, o, self, true)) d += range;
      }
      // Присевший за бетонным блоком не виден (пока не выстрелит).
      if (d < bestD && Gunner.inView(self, o.x, o.y) && canSeeCircle(ctx.map, self.x, self.y, o.x, o.y, o.radius) && !ctx.combat.concealed(o, self.x, self.y)) {
        bestD = d;
        best = o;
      }
    }
    this.finishing = false;
    if (!best && downed && !this.holdFire && this.wantsFinish(self, downed, ctx)) {
      this.finishing = true;
      return downed;
    }
    return best;
  }

  /**
   * Добить ли лежащего врага: решается раз на лежащего и сторону (OTA чаще, повстанцы реже, ВС —
   * только на фронте, в городе задерживает).
   */
  private wantsFinish(self: Character, o: Character, ctx: AiContext): boolean {
    const side = self.faction === 'ota' || self.faction === 'rebel' || self.faction === 'cp' ? self.faction : null;
    if (!side) return false;
    let fate = finishFate.get(o);
    if (!fate || fate.at !== o.downedAt) {
      fate = { at: o.downedAt, sides: {} };
      finishFate.set(o, fate);
    }
    let v = fate.sides[side];
    if (v === undefined) {
      const front = ctx.map.zoneAtWorld(o.x, o.y)?.kind;
      const cpFront = front === 'checkpoint' || front === 'outlands' || front === 'wasteland';
      v = (side !== 'cp' || cpFront) && ctx.combat.lieFor?.(o) == null && this.rng.chance(DOWNED.finish[side]);
      fate.sides[side] = v;
    }
    return v;
  }

  /** Где последний раз видел цель и когда (тактика: куда выглядывать, куда давить огнём). */
  get lastSeenAt(): { x: number; y: number; t: number } {
    return this.lastSeen;
  }

  /** Сейчас не стреляет: пауза между очередями или ещё не отреагировал (живой бой: самое время сдвинуться). */
  get resting(): boolean {
    return this.pause > 0 || this.reaction > 0;
  }

  /**
   * Свой у точки взрыва ракеты (радиус взрыва + GRENADE.ai.allyMargin): решение «по кучке» принято за секунду-две до
   * выстрела (сменить ствол, навестись), за это время свои штурмующие успевают подбежать к цели — проверка в момент выстрела.
   */
  private allyInBlast(self: Character, x: number, y: number, ctx: AiContext): boolean {
    const R = GRENADE.radius * (WEAPONS.rpg.blastMul ?? 1) + GRENADE.ai.allyMargin;
    for (const o of ctx.entities.near(x, y, R, near)) {
      if (o !== self && o.alive && !ctx.combat.isHostile(self, o) && Math.hypot(o.x - x, o.y - y) < R) return true;
    }
    return false;
  }

  /** Есть ли на линии огня свой (не враг цели). */
  private friendInLine(self: Character, t: Character, ctx: AiContext, w: WeaponDef): boolean {
    return friendInLineAt(self, t.x, t.y, ctx, w, t);
  }

  /** «Контакт!» (ИИ в бою, AI_COMBAT.contact): свои без цели рядом смотрят на врага. */
  private shareContact(self: Character, t: Character, ctx: AiContext): void {
    const now = ctx.combat.now;
    for (const o of ctx.entities.near(self.x, self.y, AI_COMBAT.contact.reach, near)) {
      if (o.isPlayer || !ally(self, o, ctx)) continue;
      const g = (o.brain as { gunner?: unknown } | null)?.gunner;
      if (g instanceof Gunner) g.alertTo(o, t.x, t.y, now, AI_COMBAT.contact.reaction);
    }
  }

  /**
   * Затишье (FIELDCRAFT.topUp): дозарядить то, что в руках; позже — набить магазины прочих стволов (без показа). true — меняет
   * магазин: убирать ствол рано.
   */
  private topUp(self: Character, ctx: AiContext): boolean {
    const T = FIELDCRAFT.topUp;
    const { combat } = ctx;
    if (this.calm < T.after || self.brain === null || self.disguised || self.law.phase !== 'none') return false;
    if (combat.reloading(self)) return true;
    const w = combat.weaponOf(self);
    if (w?.ammo && self.mag < w.magazine * T.part && combat.reload(self)) return true;
    if (this.calm < T.after + T.rest || this.calm - T.after - T.rest > 0.2) return false;
    for (const id of combat.weaponsOf(self)) if (id !== self.weapon) combat.topUpStored(self, id, T.part);
    return false;
  }

  /** Красный код: когда снова проверить, что ствол в руках. */
  private drawIn = 0;

  /** Вне боя ВС возвращает в руки дубинку (как на серверах: огнестрел — только по делу). */
  private holster(self: Character, ctx: AiContext, dt: number): void {
    this.calm += dt;
    if (ctx.combat.fieldcraft && !this.alert && this.topUp(self, ctx)) return;
    // Красный код, осторожный бой: на улицах война — ствол в руках, а не дубинка (пока достанет, уже лежит).
    if (self.faction === 'cp' && ctx.combat.careful && ctx.war?.redChaos) {
      if (self.weapon && WEAPONS[self.weapon].mode !== 'melee') return;
      this.drawIn -= dt;
      if (this.drawIn > 0) return;
      this.drawIn = 1 + this.rng.next();
      const gun = ctx.combat.bestWeapon(self, 250);
      if (gun) ctx.combat.equip(self, gun);
      return;
    }
    if (this.calm < COMBAT.ai.holsterAfter || self.faction !== 'cp' || self.weapon === 'stunstick') return;
    if (!self.inventory.has('stunstick') || self.brain === null) return;
    // Часовые и медики на КПП держат огнестрел наготове.
    const b = self.brain as { guardPost?: unknown; medicStation?: unknown };
    if (b.guardPost || b.medicStation) return;
    ctx.combat.equip(self, 'stunstick');
  }

  /**
   * Врага закрыл дым — очередь наугад туда, где он был (blindSpot): стоя или шагом, не сквозь своих, последний запасной магазин
   * бережёт. true — занят: ведёт огонь или ждёт следующей очереди, ствол держит на завесе.
   */
  private blind(self: Character, ctx: AiContext, dt: number): boolean {
    const B = BLINDFIRE;
    const { combat } = ctx;
    if (!combat.blindFire || !combat.smokes.length || this.holdFire || self.isPlayer || self.disguised || self.law.phase !== 'none') return false;
    const now = combat.now;
    if (this.blindLeft <= 0) {
      if (now < this.blindNext) return now < this.blindUntil;
      this.blindNext = now + this.rng.range(B.retry[0], B.retry[1]);
      let w = combat.weaponOf(self);
      if (!w || w.mode === 'melee') {
        const id = combat.bestWeapon(self, 200);
        if (!id) return false;
        w = WEAPONS[id];
      }
      if (w.blastMul || w.class === 'sniper' || w.class === 'crossbow' || !w.ammo || w.mode === 'melee') return false;
      if (self.inventory.count(AMMO_ITEM[w.ammo]) < w.magazine * B.spare || !blindSpot(self, ctx, w, this.lastSeen, this.blindAt)) return false;
      if (self.weapon !== w.id) combat.equip(self, w.id);
      const [a, b] = B.burst[w.mode];
      this.blindLeft = this.rng.int(a, b);
      this.blindUntil = now + B.time;
      this.blindMask = 0;
      combat.blindStats.bursts++;
      if (now - combat.blindStats.said > B.shout.every && this.rng.chance(B.shout.chance)) {
        combat.blindStats.said = now;
        self.say(this.rng.pick(FACTIONS[self.faction].authority ? B.lines.combine : self.faction === 'rebel' ? B.lines.rebel : B.lines.other), now, 1.5);
      }
    }
    const w = combat.weaponOf(self);
    if (now > this.blindUntil || !w || w.mode === 'melee' || (combat.weight && self.lowered > BODY.ready.block && self.moveSpeed > 8)) {
      this.blindLeft = 0;
      return false;
    }
    self.aiming = true;
    self.engagedUntil = Math.max(self.engagedUntil, now + 0.6);
    const { x, y } = this.blindAt;
    const ang = Math.atan2(y - self.y, x - self.x);
    if (combat.weight) this.swing(self, ang, now, dt);
    else faceTowards(self, x, y, dt);
    if (self.mag <= 0) {
      combat.reload(self);
      this.blindUntil = now + B.time;
      return true;
    }
    if (Math.abs(angleDiff(ang, combat.weight ? this.barrel : self.facing)) > B.tol || !combat.canFire(self)) return true;
    if (friendInLineAt(self, x, y, ctx, w)) {
      this.blindMask += dt;
      if (this.blindMask > B.blocked) {
        this.blindLeft = 0;
        this.blindNext = now + this.rng.range(B.retry[0], B.retry[1]);
      }
      return true;
    }
    this.clearLine(self, this.blindAt, ctx, true);
    // По завесе водит стволом: каждая пуля — чуть в сторону.
    const d = Math.hypot(x - self.x, y - self.y);
    const a = this.rng.range(-B.sway, B.sway) + (combat.weight ? this.barrel : ang);
    combat.fire(self, self.x + Math.cos(a) * d, self.y + Math.sin(a) * d);
    combat.blindStats.shots++;
    if (--this.blindLeft <= 0) this.blindNext = now + this.rng.range(B.pause[0], B.pause[1]);
    return true;
  }

  /** Свой крикнул «Контакт!» (ИИ в бою): посмотреть туда, если своей цели нет. */
  alertTo(self: Character, x: number, y: number, now: number, reaction: readonly [number, number]): void {
    if (this.target || (this.alert && now < this.alert.until)) return;
    this.raise(self, x, y, now, reaction);
  }

  /** Поднять тревогу: смотреть в сторону (x, y) с ошибкой, после задержки реакции. */
  private raise(self: Character, x: number, y: number, now: number, reaction: readonly [number, number]): void {
    const err = Math.hypot(x - self.x, y - self.y) * COMBAT.ai.alertError;
    const at = now + this.rng.range(reaction[0], reaction[1]);
    this.alert = { x: x + this.rng.range(-err, err), y: y + this.rng.range(-err, err), at, until: at + COMBAT.ai.alertTime };
  }

  /** Боль и звуки: ранили — в сторону стрелка; выстрел врага рядом — туда же; выстрел своего — куда он целится. */
  private sense(self: Character, ctx: AiContext): void {
    const combat = ctx.combat;
    const now = combat.now;
    if (self.lastHurt > this.seenHurt) {
      this.seenHurt = self.lastHurt;
      bark(self, 'hurt', now, this.rng);
      const a = self.lastAttacker;
      if (a && a.alive && a !== this.target) this.raise(self, a.x, a.y, now, COMBAT.ai.hurtReaction);
    }
    // ИИ в бою: пули свистят рядом, а цели нет — к стрелку (он может быть и за спиной).
    if (combat.aiCombat && !this.target && self.suppressAt > this.seenPress) {
      this.seenPress = self.suppressAt;
      const s = self.suppressBy;
      if (s && s.alive && s !== self && combat.isHostile(self, s)) {
        this.raise(self, s.x, s.y, now, AI_COMBAT.sense.whiz);
        this.heardUntil = now + COMBAT.ai.alertTime * 0.5;
        return;
      }
    }
    if (this.target || now < this.heardUntil) return;
    const shots = combat.shots;
    for (let i = shots.length - 1; i >= 0 && now - shots[i].t < 0.35; i--) {
      const s = shots[i];
      if (s.shooter === self || !s.shooter.alive) continue;
      if (Math.hypot(s.x - self.x, s.y - self.y) > Math.min(COMBAT.hearing, s.noise)) continue;
      if (combat.isHostile(self, s.shooter)) this.raise(self, s.x, s.y, now, COMBAT.ai.hearReaction);
      else if (!differentSides(self, s.shooter)) {
        const f = s.shooter.facing;
        this.raise(self, s.x + Math.cos(f) * COMBAT.ai.allyAimPoint, s.y + Math.sin(f) * COMBAT.ai.allyAimPoint, now, COMBAT.ai.hearReaction);
      } else continue;
      this.heardUntil = now + COMBAT.ai.alertTime * 0.5;
      return;
    }
  }

  /**
   * Резать ли вплотную: стрелять нечем — да; бандит — всегда, а когда банды живут на районе (GANGS.life) — только с пустым
   * магазином (перезаряжать под носом у врага некогда) или в спину: раньше с полным автоматом в руках доставал нож и
   * резал каждого у двери.
   */
  private blade(self: Character, t: Character, d: number, ctx: AiContext): boolean {
    const { combat } = ctx;
    if (self.profession !== 'bandit') return !combat.bestWeapon(self, d);
    if (!ctx.gangs?.life) return true;
    const best = combat.bestWeapon(self, d);
    if (!best || behind(t, self)) return true;
    return (self.weapon === best ? self.mag : (self.mags[best] ?? 0)) <= 0;
  }

  /**
   * Куда смотреть: на цель, иначе — в сторону тревоги (после реакции). false — решает мозг.
   * Мозги зовут это последним, чтобы бой и тревога перебивали «дежурный» взгляд.
   */
  look(self: Character, ctx: AiContext, dt: number): boolean {
    if (this.blindLeft > 0 && ctx.combat.now < this.blindUntil) {
      if (ctx.combat.weight) this.swing(self, Math.atan2(this.blindAt.y - self.y, this.blindAt.x - self.x), ctx.combat.now, dt);
      else faceTowards(self, this.blindAt.x, this.blindAt.y, dt);
      return true;
    }
    if (this.target?.alive) {
      // Живой бой: врага не видно — смотрит, где видел его последний раз, а не сквозь стену.
      const p = ctx.combat.playerlike && ctx.combat.now - this.lastSeen.t > 0.1 ? this.lastSeen : this.target;
      if (ctx.combat.weight) this.swing(self, Math.atan2(p.y - self.y, p.x - self.x), ctx.combat.now, dt);
      else faceTowards(self, p.x, p.y, dt);
      return true;
    }
    const a = this.alert;
    const now = ctx.combat.now;
    if (a && now >= a.at && now < a.until) {
      faceTowards(self, a.x, a.y, dt);
      return true;
    }
    return false;
  }

  /** Встревожен (ищет стрелка глазами). */
  get alerted(): boolean {
    return this.alert !== null;
  }

  /** Ведёт бой: true, если есть цель (даже если сейчас пауза/перезарядка). */
  update(self: Character, ctx: AiContext, dt: number): boolean {
    const combat = ctx.combat;
    const live = combat.playerlike && !self.isPlayer;
    const ready = this.ready;
    this.ready = false;
    if (this.alert && combat.now >= this.alert.until) this.alert = null;
    // Медик не стреляет: только отбивается, если ударили (MERCY.medic).
    if (combat.mercy && !self.isPlayer && isMedic(self)) {
      if (combat.now - self.lastHurt > MERCY.medic.defend) this.holdFire = this.medicHold = true;
      else if (this.medicHold) this.holdFire = this.medicHold = false;
    }
    // Ослеплён светошумовой: цели не видит и не стреляет (помнит её, как пропавшую из виду).
    if (self.flashUntil > combat.now) {
      self.aiming = false;
      this.lostFor += dt;
      if (this.lostFor > this.memory) this.target = null;
      return this.target !== null;
    }
    this.scan -= dt;
    if (this.scan <= 0) {
      this.scan = live ? PLAYERLIKE.skill.scan : 0.3;
      this.sense(self, ctx);
      const t = this.acquire(self, ctx);
      if (t && t !== this.target) {
        if (!this.target && !t.downed) {
          bark(self, 'contact', combat.now, this.rng);
          if (combat.aiCombat && !self.isPlayer) this.shareContact(self, t, ctx);
        }
        this.target = t;
        this.blocked = this.clearSide = 0;
        this.alert = null;
        if (live) this.rollLag(self);
        // Под огнём реагирует медленнее.
        const [a, b] = live ? PLAYERLIKE.skill.first : COMBAT.ai.reaction;
        this.reaction = this.rng.range(a, b) * (1 + self.suppress * SUPPRESS.reactionMul) * (live ? bySkill(self, PLAYERLIKE.skill.react) : combat.tempo ? TEMPO.ai.reactionMul : 1) * (1 + self.shock * IMPACT.shock.npc.reaction);
      }
    }
    // ВС и Легион: по цели больше не стреляют (потеряли из виду и не узнали переодетого, задержан, новый персонаж) — огонь прекращён
    // сразу. Раньше взятую цель вели до конца, пока она на виду, кем бы она ни стала. Прочим цель задаёт и мозг (покушение) — не трогать.
    if (this.target && !this.finishing && !self.isPlayer && FACTIONS[self.faction].authority && !combat.threat(self, this.target)) this.target = null;
    const t = this.target;
    // Цель упала (тяжело ранена) — не угроза, если не решил добить; сдаётся (руки вверх) — не стрелять.
    if (!t || !t.alive || (t.downed && !this.finishing) || t.surrendering || (combat.mercy && !self.isPlayer && combat.spared(t))) {
      this.target = null;
      self.aiming = false;
      this.blocked = this.clearSide = 0;
      this.backup = null;
      if (this.blind(self, ctx, dt)) {
        this.calm = 0;
        return false;
      }
      this.holster(self, ctx, dt);
      return false;
    }
    this.calm = 0;
    self.engagedUntil = combat.now + 2.5;
    const d = Math.hypot(t.x - self.x, t.y - self.y);
    const now = combat.now;
    // Вплотную и с ножом — режет (бандит, партизан), если огнестрела нет или враг уже рядом.
    const reach = t.radius + self.radius + WEAPONS.knife.range - 2;
    if (d < reach && self.inventory.has('knife') && !this.holdFire && this.blade(self, t, d, ctx)) {
      if (self.weapon !== 'knife') combat.equip(self, 'knife');
      faceTowards(self, t.x, t.y, dt);
      if (combat.canFire(self)) combat.fire(self, t.x, t.y);
      return true;
    }
    // Вплотную — прикладом: стрелять нечем или враг уже навалился.
    if (combat.fieldcraft && !this.holdFire && this.butt(self, t, d, dt, ctx)) return true;
    // РПГ: по укрытию или кучке врагов издалека.
    this.nadeCheck -= dt;
    if (this.nadeCheck <= 0) {
      this.nadeCheck = GRENADE.ai.check;
      if (now >= this.nextRocket && now >= this.rocketUntil && this.wantsRocket(self, t, d, ctx)) {
        this.rocketUntil = now + 4;
        combat.equip(self, 'rpg');
        if (self.mag <= 0) combat.reload(self);
      } else if (this.trySmoke(self, t, d, ctx) || this.tryGrenade(self, t, ctx)) return true;
    }
    const rocket = now < this.rocketUntil && self.weapon === 'rpg';
    // Ствол под дистанцию (дубинку — на огнестрел, пустой — на заряженный).
    if (this.backup && (self.weapon !== this.backup || self.mag <= 0 || this.lostFor > FIELDCRAFT.backup.hide || d > FIELDCRAFT.backup.far)) this.backup = null;
    if (!rocket && !this.backup && !combat.reloading(self) && !this.holdFire) {
      const best = combat.bestWeapon(self, d);
      if (best && best !== self.weapon) combat.equip(self, best);
    }
    const w = combat.weaponOf(self);
    if (!w || w.mode === 'melee') {
      self.aiming = false;
      // Стрелять нечем: цель держится, только пока рядом и на виду (нож вплотную). Раньше отпущенный из КПЗ бандит
      // без ствола «вёл» ВС через полгорода — стоял присев у ворот Управы и ничего не решал.
      if (!this.holdFire && !this.armed(self, ctx)) {
        this.target = null;
        return false;
      }
      // Не видна — теряется и под запретом огня (под личиной оружие убрано): раньше такая цель держалась вечно — боец
      // банды, идущий на штурм тюрьмы, стоял «в бою» с бандитом соперников за 2000 px, а за ним и вся его колонна.
      if (!canSeeCircle(ctx.map, self.x, self.y, t.x, t.y, t.radius) || (!this.holdFire && d > COMBAT.ai.meleeHold)) {
        this.lostFor += dt;
        if (this.lostFor > this.memory) this.target = null;
        return this.target !== null;
      }
      this.lostFor = 0;
      return true;
    }
    // Цель пропала из виду, ушла из дальности или присела за блоком/бруствером и не стреляет — потеряна (как при поиске цели).
    if (d > w.range * 1.1 || !canSeeCircle(ctx.map, self.x, self.y, t.x, t.y, t.radius) || combat.concealed(t, self.x, self.y)) {
      this.lostFor += dt;
      // Закрыл дым — поливает завесу и помнит врага дольше.
      if (this.blind(self, ctx, dt)) {
        if (this.lostFor > Math.max(this.memory, BLINDFIRE.hold)) this.target = null;
        return this.target !== null;
      }
      self.aiming = live && ready && !combat.reloading(self);
      if (this.lostFor > this.memory) this.target = null;
      // Живой бой: когда перезарядиться, решает Tactician (за углом); посреди распика — только пустой.
      if (self.mag < w.magazine / 2 && !(live && ready && self.mag > 0)) combat.reload(self);
      return this.target !== null;
    }
    this.lostFor = 0;
    this.blindLeft = 0;
    if (combat.fieldcraft && !rocket && !this.holdFire && this.drawBackup(self, d, w, ctx)) return true;
    // Живой бой: враг показался снова — миг на то, чтобы поймать его взглядом.
    if (live && this.reaction <= 0 && now - this.lastSeen.t > PLAYERLIKE.skill.again) {
      const [a, b] = PLAYERLIKE.skill.reseen;
      this.reaction = this.rng.range(a, b) * bySkill(self, PLAYERLIKE.skill.react) * (1 + self.suppress * PLAYERLIKE.skill.press) * (1 + self.shock * IMPACT.shock.npc.reaction);
    }

    this.lastSeen.x = t.x;
    this.lastSeen.y = t.y;
    this.lastSeen.t = combat.now;
    // Упреждение по скорости цели (пуля летит не мгновенно).
    const lead = d / combat.bulletSpeed(w) - (live ? this.lag : 0);
    // Цель только что рванула — ствол ещё ведёт её так, как она шла до того.
    const early = t.dash !== null && t.dash.t < DASH.lag;
    const tvx = early ? t.dash!.pvx : t.vx;
    const tvy = early ? t.dash!.pvy : t.vy;
    const cross = combat.crossfire;
    let aimX = t.x + tvx * lead;
    // Хитбокс по рисунку: в середину корпуса (центр персонажа — у пояса).
    let aimY = t.y + tvy * lead + (combat.hitbox ? aimOffsetY(t) : 0);
    // Середину закрыл свой — в открытый край врага.
    if (now < this.edgeUntil) {
      const off = (this.edge * t.radius * CROSSFIRE.edge.part) / (d || 1);
      aimX += (t.y - self.y) * off;
      aimY -= (t.x - self.x) * off;
    }
    const weight = combat.weight;
    if (weight && self.lowered > BODY.ready.block) {
      // Бежит — ствол опущен: смотрит по ходу, не целится; встанет — повернётся к цели и поднимет ствол.
      self.aiming = false;
      if (self.moveSpeed > 8) this.swing(self, Math.atan2(self.vy, self.vx), now, dt);
      return true;
    }
    self.aiming = true;
    if (weight) this.swing(self, Math.atan2(aimY - self.y, aimX - self.x), now, dt);
    else faceTowards(self, t.x, t.y, dt);
    if (this.reaction > 0) {
      this.reaction -= dt;
      return true;
    }
    if (self.mag <= 0) {
      if (combat.reload(self)) {
        bark(self, 'reload', combat.now, this.rng);
        // ИИ отряда: «Прикройте, меняю магазин!» — свои рядом прикрывают огнём, пока перезаряжается.
        if (ctx.morale.enabled && !self.isPlayer) askCover(self, ctx, t, Math.min(TEAMWORK.flank.cover, Math.max(0.8, self.reloadUntil - combat.now)));
      }
      return true;
    }
    if (this.pause > 0) {
      this.pause -= dt;
      if (this.pause <= 0) this.burst = this.burstFor(self, w.mode, live && d < PLAYERLIKE.fire.near);
      return true;
    }
    // Прижат огнём — стреляет вслепую короткими очередями, не дожидаясь сведения конуса.
    const pinned = self.suppress >= SUPPRESS.pinned;
    if (this.burst <= 0) this.burst = pinned ? this.rng.int(SUPPRESS.blindBurst[0], SUPPRESS.blindBurst[1]) : this.burstFor(self, w.mode, live && d < PLAYERLIKE.fire.near);
    // Стреляет, когда конус у цели достаточно узкий (или уже целится изо всех сил) и не слишком далеко.
    // Темп перестрелки: ждёт, пока ствол успокоится (качание — к конусу), и бьёт прицельнее.
    const tempo = combat.tempo;
    const width = d * Math.tan((combat.spreadOf(self, w) + (tempo ? self.swayAmp : 0)) * DEG);
    if (live) this.settling += dt;
    const spray = live && (this.settling > PLAYERLIKE.fire.wait || now - Math.max(self.lastHurt, self.suppressAt) < PLAYERLIKE.fire.hurt);
    const steady = width <= t.radius * (spray ? PLAYERLIKE.fire.spray : live ? PLAYERLIKE.fire.width : tempo ? TEMPO.ai.fireWidth : COMBAT.ai.fireWidth) || self.aim >= 0.95 || (pinned && self.aim >= 0.3);
    const inReach = d <= Math.min(w.range, w.effectiveRange * COMBAT.ai.maxRangeMul);
    // Вес оружия: стреляет, когда ствол навёлся на цель (прижатый — вслепую, примерно в её сторону), и туда, куда смотрит ствол.
    const onTarget = !weight || Math.abs(angleDiff(Math.atan2(aimY - self.y, aimX - self.x), this.barrel)) <= (pinned ? BODY.turn.blindTol : Math.atan2(t.radius * BODY.turn.onTarget, d));
    const set = !this.holdFire && steady && inReach && onTarget && combat.canFire(self);
    let masked = set && (cross ? friendInLineAt(self, aimX, aimY, ctx, w, t) : this.friendInLine(self, t, ctx, w));
    if (cross && masked && !self.isPlayer) masked = !this.pastBlocker(self, t, ctx, w, d, dt);
    if (combat.fieldcraft && !self.isPlayer) {
      if (masked) this.unmask(self, t, ctx, w, dt);
      else if (set) this.blocked = this.clearSide = 0;
    }
    if (set && !masked && !(w.blastMul && this.allyInBlast(self, aimX, aimY, ctx))) {
      if (cross && !self.isPlayer) this.clearLine(self, t, ctx);
      if (weight) {
        const fd = Math.hypot(aimX - self.x, aimY - self.y);
        combat.fire(self, self.x + Math.cos(this.barrel) * fd, self.y + Math.sin(this.barrel) * fd);
      } else combat.fire(self, aimX, aimY);
      if (rocket) {
        this.rocketUntil = 0;
        this.nextRocket = combat.now + this.rng.range(ROCKET.cooldown[0], ROCKET.cooldown[1]);
        self.say(FACTIONS[self.faction].authority ? 'Ракета!' : 'Выстрел! Ложись!', combat.now, 1.5);
      }
      this.burst--;
      this.settling = 0;
      if (this.burst <= 0) {
        // Живой бой: вблизи почти без пауз, дальше — короче; мастер — ещё быстрее.
        const F = PLAYERLIKE.fire;
        if (live) this.rollLag(self);
        const [a, b] = live && d < F.near ? F.nearPause : COMBAT.ai.burstPause;
        this.pause = this.rng.range(a, b) * (combat.tempo ? TEMPO.ai.burstPauseMul : 1) * (live ? (d < F.near ? 1 : F.pause) * bySkill(self, PLAYERLIKE.skill.pause) * (1 + self.suppress * PLAYERLIKE.skill.press) : 1) * (1 + self.shock * IMPACT.shock.npc.pause);
      }
    }
    return true;
  }


  /**
   * Открыл огонь по t (враг или место): безоружные посторонние у линии и за ним пригибаются — промах пройдёт над ними. Огонь по месту
   * и в дым (wide) рассеян: полоса расширяется сильнее (duck.fan против duck.near). Не чаще раза в CROSSFIRE.duck.sweep с.
   */
  clearLine(self: Character, t: Vec2, ctx: AiContext, wide = false): void {
    const D = CROSSFIRE.duck;
    const fan = wide ? D.fan : D.near;
    if (!ctx.combat.crossfire || ctx.combat.now < this.clearNext) return;
    this.clearNext = ctx.combat.now + D.sweep;
    const d = Math.hypot(t.x - self.x, t.y - self.y) || 1;
    const len = d + D.beyond;
    const ux = (t.x - self.x) / d;
    const uy = (t.y - self.y) / d;
    for (const o of ctx.entities.near(self.x + (ux * len) / 2, self.y + (uy * len) / 2, len / 2 + D.side + (len * fan) / 2, onLine)) {
      if (o === t || o.isPlayer || o.weapon || o.downed || o.duckUntil > ctx.combat.now) continue;
      const along = (o.x - self.x) * ux + (o.y - self.y) * uy;
      if (along < 0 || along > len || Math.abs((o.x - self.x) * uy - (o.y - self.y) * ux) > D.side + along * fan) continue;
      if (!sameTeam(self, o, ctx) && !ctx.combat.isHostile(self, o)) ctx.combat.duck(o, self, t);
    }
  }

  /**
   * Линию закрыли (CROSSFIRE): посторонний — «Ложись!», он пригибается, и пуля идёт поверх; свой — ищет открытый край врага.
   * true — стрелять можно сейчас же.
   */
  private pastBlocker(self: Character, t: Character, ctx: AiContext, w: WeaponDef, d: number, dt: number): boolean {
    const by = lineBlocker;
    if (!by) return false;
    const { combat } = ctx;
    if (!by.isPlayer && !by.weapon && !sameTeam(self, by, ctx) && combat.duck(by, self, t)) {
      // Пригнулся — за ним может стоять ещё кто-то: решит следующий тик.
      return false;
    }
    if (this.blocked + dt < CROSSFIRE.edge.after || combat.now < this.edgeUntil) return false;
    const off = (t.radius * CROSSFIRE.edge.part) / (d || 1);
    for (const s of this.clearSide < 0 ? [-1, 1] : [1, -1]) {
      if (friendInLineAt(self, t.x + (t.y - self.y) * off * s, t.y - (t.x - self.x) * off * s, ctx, w, t)) continue;
      this.edge = s;
      this.edgeUntil = combat.now + CROSSFIRE.edge.hold;
      break;
    }
    // Проверки сдвинули «кто мешает» — для шага в сторону нужен прежний.
    lineBlocker = by;
    return false;
  }

  /**
   * Свой на линии огня (FIELDCRAFT.line): дольше wait с — встать в рост (он присел рядом: стрелять поверх), иначе шагнуть вбок
   * туда, откуда врага видно, а своих на линии нет (шаг делает Fieldcraft.sidestep, если мозг велел стоять). Другую цель с
   * чистой линией выбирает acquire.
   */
  private unmask(self: Character, t: Character, ctx: AiContext, w: WeaponDef, dt: number): void {
    const L = FIELDCRAFT.line;
    const now = ctx.combat.now;
    const by = lineBlocker;
    this.blocked += dt;
    if (!by) return;
    const dx = t.x - self.x;
    const dy = t.y - self.y;
    // Вбок — прочь от того, кто мешает.
    const side = dx * (by.y - self.y) - dy * (by.x - self.x) > 0 ? -1 : 1;
    this.clearSide = side;
    if (this.blocked < L.wait) return;
    if (self.crouch && !friendInLineAt(self, t.x, t.y, ctx, w, t, self, true)) {
      self.standUntil = Math.max(self.standUntil, now + 0.6);
      return;
    }
    // Стоит впереди и никуда не идёт — пусть присядет (передняя шеренга): стрелять поверх него. Сам стреляет поверх другого — нет.
    if (lineBlocker && lineBlocker.lowUntil < now && this.kneels(self, lineBlocker, now)) lineBlocker.lowUntil = now + L.kneel;
    if (now < this.nextStep) return;
    this.nextStep = now + L.retry;
    const d = Math.hypot(dx, dy) || 1;
    const S = this.stepFrom;
    if (now - S.t > 4) {
      S.x = self.x;
      S.y = self.y;
    }
    const go = (ux: number, uy: number, len: number, leash: number): boolean => {
      const p = { x: self.x + ux * len, y: self.y + uy * len };
      if (Math.hypot(p.x - S.x, p.y - S.y) > leash || !clearRun(self, ctx, ux, uy, len)) return false;
      if (!canSeeCircle(ctx.map, p.x, p.y, t.x, t.y, t.radius) || friendInLineAt(self, t.x, t.y, ctx, w, t, p)) return false;
      S.t = now;
      ctx.combat.craftStats.step++;
      this.step.x = p.x;
      this.step.y = p.y;
      this.step.until = now + len / L.speed + 0.25;
      this.nextStep = now + L.again;
      return true;
    };
    for (const len of L.dist) for (const s of [side, -side]) if (go((-dy / d) * s, (dx / d) * s, len, L.leash)) return;
    // Рядом чисто не бывает (толпа) — подальше, по дуге вокруг врага: вперёд-вбок, вбок, назад-вбок.
    if (this.blocked < L.wide.after) return;
    for (const len of L.wide.dist) {
      for (const a of L.wide.turn) {
        for (const s of [side, -side]) {
          const c = Math.cos(a * DEG);
          const n = Math.sin(a * DEG) * s;
          if (go((dx * c - dy * n) / d, (dy * c + dx * n) / d, len, L.wide.leash)) return;
        }
      }
    }
  }

  /** Попросить ли своего by присесть: рядом, в бою, стоит без дела ногам — не распик, не шаг, не сам за чьей-то спиной. */
  private kneels(self: Character, by: Character, now: number): boolean {
    if (by.isPlayer || by.crouch || by.standUntil > now || by.engagedUntil < now || by.law.phase !== 'none' || by.dash) return false;
    if (by.wantX * by.wantX + by.wantY * by.wantY >= CROUCH.npcStill * CROUCH.npcStill || Math.hypot(by.x - self.x, by.y - self.y) >= FIELDCRAFT.over) return false;
    const g = (by.brain as { gunner?: unknown } | null)?.gunner;
    return !(g instanceof Gunner) || g.blocked <= 0;
  }

  /**
   * Второй ствол (FIELDCRAFT.backup): в магазине пусто (или менять ещё долго), враг рядом и на виду — другой заряженный ствол
   * из кобуры вместо перезарядки. true — достал.
   */
  private drawBackup(self: Character, d: number, w: WeaponDef, ctx: AiContext): boolean {
    const B = FIELDCRAFT.backup;
    const { combat } = ctx;
    if (self.isPlayer || d > B.near) return false;
    // Дозаряжал неполный магазин, а враг вышел вплотную — бросает и стреляет тем, что есть.
    if (self.mag > 0) {
      if (combat.reloading(self) && self.mag >= w.magazine * B.drop) self.reloadUntil = 0;
      return false;
    }
    const left = combat.reloading(self) ? self.reloadUntil - combat.now : w.reload;
    if (left < B.left) return false;
    let best: WeaponId | null = null;
    let most = 0;
    for (const id of combat.weaponsOf(self)) {
      const o = WEAPONS[id];
      if (id === self.weapon || o.mode === 'melee' || o.blastMul || o.draw + 0.3 > left) continue;
      const mag = self.mags[id] ?? (combat.hasAmmo(self, id) ? o.magazine : 0);
      const worth = Math.min(1, mag / Math.min(6, o.magazine)) * o.damage * o.pellets;
      if (mag > 0 && worth > most) {
        most = worth;
        best = id;
      }
    }
    if (!best) return false;
    combat.equip(self, best);
    this.backup = best;
    this.pause = 0;
    this.burst = 0;
    combat.craftStats.backup++;
    return true;
  }

  /** Вплотную — прикладом (FIELDCRAFT.butt): пусто, меняет магазин или ствол не успел подняться — почти всегда, с патронами — реже. */
  private butt(self: Character, t: Character, d: number, dt: number, ctx: AiContext): boolean {
    const B = FIELDCRAFT.butt;
    const { combat } = ctx;
    const w = combat.weaponOf(self);
    // Удар идёт — ствол не меняет и не стреляет.
    if (self.melee.attack?.style === 'butt' && combat.melee.attacking(self)) {
      faceTowards(self, t.x, t.y, dt);
      return true;
    }
    if (combat.now < this.nextButt || this.reaction > 0 || !w || w.mode === 'melee' || t.downed || self.isPlayer || combat.busy(self) || d > self.radius + t.radius + B.range - 2) return false;
    this.nextButt = combat.now + this.rng.range(B.ai.every[0], B.ai.every[1]);
    const dry = self.mag <= 0 || combat.reloading(self) || self.lowered > BODY.ready.block;
    if (!this.rng.chance(dry ? B.ai.empty : B.ai.loaded * (0.5 + skillOf(self)))) return false;
    combat.melee.butt(self, t.x, t.y);
    if (!combat.melee.winding(self)) return false;
    combat.craftStats.butt++;
    return true;
  }

  /** Живой бой: насколько следующая очередь отстанет от бегущей цели (PLAYERLIKE.fire.lag). */
  private rollLag(self: Character): void {
    const [a, b] = PLAYERLIKE.fire.lag;
    this.lag = this.rng.range(a, b) * bySkill(self, PLAYERLIKE.skill.react);
  }

  /**
   * Вес оружия: ствол поворачивается к углу ang с конечной скоростью (config/body.ts BODY.turn), взгляд — за ним.
   * Не вели прошлый тик — ствол берёт текущий взгляд; уже вели в этот тик (update, потом look) — только взгляд.
   */
  private swing(self: Character, ang: number, now: number, dt: number): void {
    if (this.barrelAt === now) {
      self.facing = this.barrel;
      return;
    }
    if (now - this.barrelAt > dt * 1.5) {
      this.barrel = self.facing;
      this.barrelVel = 0;
    }
    const r = swingStep(this.barrel, this.barrelVel, ang, turnRate(self, self.aiming), dt);
    this.barrel = self.facing = r.angle;
    this.barrelVel = self.swing = r.vel;
    this.barrelAt = now;
  }

  /**
   * РПГ (Патрик, OTA.KING): цель не ближе ROCKET.minDist, за блоком или врагов кучка (≥ crowd),
   * своих у цели нет; в ракетах есть патрон.
   */
  private wantsRocket(self: Character, t: Character, d: number, ctx: AiContext): boolean {
    const combat = ctx.combat;
    if (this.holdFire || !self.inventory.has('rpg') || !combat.hasAmmo(self, 'rpg')) return false;
    if (d < ROCKET.minDist || d > WEAPONS.rpg.range * 0.8) return false;
    const R = GRENADE.radius * (WEAPONS.rpg.blastMul ?? 1);
    let crowd = 0;
    for (const o of ctx.entities.near(t.x, t.y, R, near)) {
      if (o === self || !o.alive) continue;
      if (combat.isHostile(self, o)) crowd++;
      else return false;
    }
    let behindBlock = false;
    const dx = (t.x - self.x) / d;
    const dy = (t.y - self.y) / d;
    castRayWith(ctx.map, self.x, self.y, dx, dy, d, (x, y, tt) => {
      if (ctx.map.blocksShot(x, y)) return true;
      if (tt > COMBAT.ownCoverDistance && ctx.map.tileAt(x, y) === T.BARRIER) behindBlock = true;
      return behindBlock;
    });
    return behindBlock || crowd >= ROCKET.crowd || t.maxHealth >= 150;
  }

  /**
   * Дым: ранен (ниже GRENADE.smoke.hurtBelow) и враг видит издалека — завеса между собой и ним.
   */
  private trySmoke(self: Character, t: Character, d: number, ctx: AiContext): boolean {
    const S = GRENADE.smoke;
    const combat = ctx.combat;
    const now = combat.now;
    if (now < this.nextSmoke || !combat.canThrow(self, 'smoke_grenade')) return false;
    if (self.health > self.maxHealth * S.hurtBelow || d < S.minDist) return false;
    if (!canSeeCircle(ctx.map, self.x, self.y, t.x, t.y, t.radius)) return false;
    if (!combat.throwGrenade(self, self.x + (t.x - self.x) * S.at, self.y + (t.y - self.y) * S.at, 'smoke_grenade')) return false;
    this.nextSmoke = now + this.rng.range(S.cooldown[0], S.cooldown[1]);
    self.say('Дым! Прикройте!', now, 1.5);
    return true;
  }

  /**
   * Граната: цель за укрытием (не видно после недавнего контакта или бетонный блок на линии) либо
   * врагов кучка; в своей дальности броска, своих у точки взрыва нет, сам вне радиуса.
   */
  private tryGrenade(self: Character, t: Character, ctx: AiContext): boolean {
    const combat = ctx.combat;
    const G = GRENADE;
    const now = combat.now;
    // Осколочная, иначе зажигательная (дымовая — не для этого).
    const kind = self.inventory.has('grenade') ? 'grenade' : self.inventory.has('fire_grenade') ? 'fire_grenade' : null;
    if (this.holdFire || !kind || now < this.nextNade || !combat.canThrow(self, kind)) return false;
    const visible = canSeeCircle(ctx.map, self.x, self.y, t.x, t.y, t.radius);
    if (!visible && now - this.lastSeen.t > 4) return false;
    const px = visible ? t.x : this.lastSeen.x;
    const py = visible ? t.y : this.lastSeen.y;
    const d = Math.hypot(px - self.x, py - self.y);
    if (d < G.ai.minDist || d > G.ai.maxDist) return false;
    const dx = (px - self.x) / d;
    const dy = (py - self.y) / d;
    let behindBlock = false;
    castRayWith(ctx.map, self.x, self.y, dx, dy, d, (x, y, tt) => {
      if (ctx.map.blocksShot(x, y)) return true;
      if (tt > COMBAT.ownCoverDistance && ctx.map.tileAt(x, y) === T.BARRIER) behindBlock = true;
      return behindBlock;
    });
    let crowd = 0;
    // Свои (и мирные) у точки взрыва — не бросаем; с запасом allyMargin: пока граната летит, штурмующие подбегают.
    for (const o of ctx.entities.near(px, py, G.radius + G.ai.allyMargin, near)) {
      if (o === self || !o.alive) continue;
      const dd = Math.hypot(o.x - px, o.y - py);
      if (!combat.isHostile(self, o)) {
        if (dd < G.radius + G.ai.allyMargin) return false;
      } else if (dd < G.radius) crowd++;
    }
    // Подрывник бросает и в одиночную цель на виду (для него это работа).
    const demo = self.profession === 'demolitionist';
    if (visible && !behindBlock && crowd < (demo ? 1 : 2)) return false;
    // Куда граната реально упадёт (стена ближе — упадёт перед ней): не себе под ноги.
    const land = Math.min(d, castRay(ctx.map, self.x, self.y, dx, dy, d) - 8);
    if (land < G.radius + 12) return false;
    // Цель прижата огнём за укрытием — самое время для гранаты.
    const pressed = t.suppress >= SUPPRESS.pinned ? TACTICS.grenadeMul : 1;
    // Бандиты при включённых операциях ВС бросают чаще (RESPONSE.bandit).
    const bandit = self.gang >= 0 && ctx.response?.enabled ? RESPONSE.bandit.grenadeMul : 1;
    if (!this.rng.chance(Math.min(1, G.ai.chance * (demo ? G.ai.demoMul : 1) * pressed * bandit))) return false;
    // Смекалка: выученный выдерживает запал, чтобы не успели разбежаться (долететь граната успеет).
    const K = FIELDCRAFT.cook;
    const cooked = combat.fieldcraft && skillOf(self) >= K.skill ? Math.max(0, Math.min(this.rng.range(0, K.ai), combat.fuseOf(kind) - land / G.speed - K.min)) : 0;
    if (!combat.throwGrenade(self, px, py, kind, cooked)) return false;
    this.nextNade = now + this.rng.range(G.ai.cooldown[0], G.ai.cooldown[1]) / (demo ? G.ai.demoMul : 1);
    self.say(FACTIONS[self.faction].authority ? 'Граната! Ложись!' : 'Лови подарок!', now, 1.5);
    return true;
  }

  private burstFor(self: Character, mode: keyof typeof BURST_BY_MODE, close = false): number {
    const [a, b] = close && mode === 'auto' ? PLAYERLIKE.fire.nearBurst : BURST_BY_MODE[mode];
    // Раненому очередь не удержать.
    return Math.max(1, Math.round(this.rng.int(a, b) * (1 - self.shock * IMPACT.shock.npc.burst)));
  }
}

/** Длина «очереди» по режиму огня: автомат — очередь, полуавтомат — серия, помпа/арбалет — по одному. */
const BURST_BY_MODE = {
  auto: COMBAT.ai.burst,
  semi: [1, 3] as const,
  pump: [1, 1] as const,
  melee: [1, 1] as const,
} satisfies Record<(typeof WEAPONS)[keyof typeof WEAPONS]['mode'], readonly [number, number]>;
