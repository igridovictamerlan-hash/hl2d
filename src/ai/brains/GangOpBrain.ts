import { INFORMANTS } from '../../config/informants';
import type { Brain } from '../Brain';
import type { AiContext } from '../AiContext';
import type { Character } from '../../entities/Character';
import type { GangOp } from '../../systems/Gangs';
import { RESPONSE } from '../../config/response';
import { Mover } from '../Mover';
import { Gunner } from '../Gunner';
import { faceMovement, faceTowards } from '../facing';
import { CHARACTER } from '../../config/entities';
import { COMBAT } from '../../config/combat';
import { GANGS } from '../../config/gangs';
import { GANG_JOBS, GANG_LAND } from '../../config/gangWar';
import { canSeeCircle } from '../../world/visibility';
import { LAW } from '../../config/law';
import { banditFight, endBanditFight, followColumn, newBanditFight, watchSector } from '../Tactics';
import { PRISON } from '../../config/prison';
import { PARTISANS } from '../../config/underground';
import { randomAnchorAround } from '../destinations';

const near: Character[] = [];

/**
 * Боец банды на деле (GangSystem.startOp) — мозг на время дела, потом прежний (finish):
 *  racket — к прилавку лавки, постоять, первый собирает дань;
 *  raid — в чужой район, бродить там (стычка начнётся сама — GangSystem.scanFeuds);
 *  hit — к патрульному ВС у района, ближе engage — ствол в руки (враг Протектората, розыск), огонь;
 *  convoy — наперерез колонне склада, ближе engage и на виду — огонь; брошенные ящики — в общак;
 *  buy — к барыге, купить ствол в общак;
 *  defend — стычка на своём районе (война банд): бегом к месту, бой берёт на себя Gunner; стычка кончилась — домой;
 *  storm — дело с подпольем (group): штурм тюрьмы — к месту сбора, огня не открывают; сигнал группы
 *    (group.attack) — стволы, огонь по охране, внутрь тюрьмы; охота на патруль ВС — держатся у ведущего
 *    подполья, по сигналу — огонь по патрулю; бой дольше PRISON.assault.fight / PARTISANS.hunt.fight — домой;
 *  loot — налёт при красном коде (вакханалия, GANGS.red): к объекту колонной, путь — в обход ВС (Gangs.lootCost);
 *    охраняемый (loud) — ближе engage стволы, нападение на Протекторат; лавка, склад ТС — тихо (дверь с петель),
 *    стволы — если заметили; окрик ВС — огонь при перевесе, иначе другой дорогой; полегла доля retreat — отход; у
 *    объекта ближе reach — каждые grab с порция добычи в общак (Gangs.grab), всё унесли — домой. К объекту не пройти
 *    (заперто) — к запасной точке (крыльцо).
 *  prowl — вылазка при красном коде (systems/GangProwl): со стволами по переулкам, засада на ВС, бой, отход — и за следующим.
 * Стреляет по врагам (Gunner): бойцам чужой банды в стычке и, раз напал, — по ВС. По городу — вместе
 * (GANGS.pairs): остальные идут колонной за ведущим (первый живой из команды), ведущий ждёт отставших;
 * ведущий остался один — дело бросает.
 */
export class GangOpBrain implements Brain {
  readonly mover = new Mover(CHARACTER.walkSpeed * 1.05);
  readonly gunner: Gunner;
  private readonly bandit = newBanditFight();
  private repath = 0;
  private stay = 0;
  prey: Character | null = null;
  private readonly column = { repath: 0 };
  private waiting = false;
  private waited = 0;
  private guestWait = 0;
  /** Разбор со стукачом: уже сошлись (сказали, начали); он заперся дома — ждут у двери. */
  private struck = false;
  private atDoor = false;
  /** Налёт: сколько раз не прошли к объекту; таймер порции добычи. */
  private blocked = 0;
  private failSeen = false;
  private grabT = 0;
  private lootGoal: { x: number; y: number } | null = null;
  /** Налёт: на окрик ВС уже уходили другой дорогой. */
  private dodged = false;

  constructor(self: Character, ctx: AiContext, readonly op: GangOp, private readonly saved: Brain | null) {
    this.gunner = new Gunner(ctx.rng);
    void self;
  }

  get stateName(): string {
    return `банда · ${this.op.kind}${this.gunner.target ? ' · бой' : ''}`;
  }

  /** Дело кончено: ствол в карман, прежний мозг (розыск остаётся). */
  finish(self: Character, ctx: AiContext): void {
    if (self.brain !== this) return;
    ctx.combat.equip(self, null);
    self.hostile = false;
    self.brain = this.saved;
    self.wantX = self.wantY = 0;
  }

  private goTo(self: Character, ctx: AiContext, p: { x: number; y: number }): void {
    const a = ctx.nav.nearestWalkable(p.x, p.y, 4);
    if (a >= 0) this.mover.goTo(self, ctx, a);
  }

  /** Патрульный ВС в городе у района (не на КПП, не в Управе). */
  private pickPrey(self: Character, ctx: AiContext): Character | null {
    let best: Character | null = null;
    let bestD: number = GANGS.ops.hit.seek;
    for (const o of ctx.entities.list) {
      if (!o.alive || o.faction !== 'cp' || !o.fit || ctx.map.levelAt(o.x, o.y) !== 'city' || ctx.combat.spared(o)) continue;
      // У своей общаги не нападают (GANGS.ops.hit.homeClear): бой пришёл бы домой.
      if (Math.hypot(o.x - this.op.gang.hq.x, o.y - this.op.gang.hq.y) < GANGS.ops.hit.homeClear) continue;
      const k = ctx.map.zoneAtWorld(o.x, o.y)?.kind;
      if (k === 'nexus' || k === 'cells' || k === 'checkpoint' || k === 'outlands' || k === 'wasteland' || k === 'arsenal' || k === 'prison' || k === 'academy' || k === 'entry') continue;
      const d = Math.hypot(o.x - self.x, o.y - self.y);
      if (d < bestD) {
        bestD = d;
        best = o;
      }
    }
    return best;
  }

  /** ВС у места выручки (оцепление): ближайший к бойцу на ногах ближе engage × 2 от места. */
  private cordonPrey(self: Character, ctx: AiContext, at: { x: number; y: number }): Character | null {
    let best: Character | null = null;
    let bestD = Infinity;
    const R = RESPONSE.gang.rescue.engage * 2;
    for (const o of ctx.entities.list) {
      if (!o.alive || !o.fit || o.faction !== 'cp' || Math.hypot(o.x - at.x, o.y - at.y) > R || ctx.combat.spared(o)) continue;
      const d = Math.hypot(o.x - self.x, o.y - self.y);
      if (d < bestD) {
        bestD = d;
        best = o;
      }
    }
    return best;
  }

  /** Дело кончено для всей команды: GangSystem завершит его и уведёт всех на район вместе. */
  private over(): void {
    this.op.until = -Infinity;
    this.mover.stop();
  }

  /** Бойцы команды, ещё идущие на это дело. */
  private crew(): Character[] {
    // Кого проверяет ВС — всё ещё в команде (остальные ждут).
    const ph = (c: Character) => c.law.phase === 'none' || c.law.phase === 'ordered' || c.law.phase === 'checking';
    return this.op.team.filter((c) => c.alive && c.fit && ph(c) && c.brain instanceof GangOpBrain && c.brain.op === this.op);
  }

  /**
   * Вместе по городу: ведомый — колонной за ведущим (true — ход сделан); ведущий — ждёт, если рядом
   * никого (true — стоит). Ведущий один — дело брошено.
   */
  private together(self: Character, ctx: AiContext, dt: number): boolean {
    // На подмогу у себя на районе и на выручку бегут каждый сам.
    if (this.op.kind === 'defend' || this.op.kind === 'rescue' || this.op.kind === 'punish') return false;
    const crew = this.crew();
    const lead = crew[0];
    if (!lead) return false;
    const P = GANGS.pairs;
    if (lead !== self) {
      const k = crew.indexOf(self);
      if (lead.law.phase !== 'none') {
        this.mover.stop();
        faceTowards(self, lead.x, lead.y, dt);
        return true;
      }
      if (followColumn(self, ctx, this.mover, lead, k, dt, this.column, LAW.runSpeed * P.walkMax)) faceMovement(self, ctx, dt);
      else watchSector(self, lead, k, k === crew.length - 1, dt);
      return true;
    }
    if (crew.length < P.min) {
      this.finish(self, ctx);
      return true;
    }
    // С бригадой идёт игрок (GangJobs) — ведущий его ждёт, но не до бесконечности.
    const guest = this.op.guest;
    if (guest?.alive && this.guestWait < GANG_JOBS.hold && Math.hypot(guest.x - self.x, guest.y - self.y) > GANG_JOBS.wait) {
      this.guestWait += dt;
      this.op.until += dt;
      this.mover.stop();
      faceTowards(self, guest.x, guest.y, dt);
      return true;
    }
    let nearest = Infinity;
    let who: Character | null = null;
    for (const o of crew) {
      if (o === self) continue;
      const d = Math.hypot(o.x - self.x, o.y - self.y);
      if (d < nearest) [nearest, who] = [d, o];
    }
    if (this.waiting) {
      this.waited += dt;
      if (nearest <= P.resume || this.waited > P.waitMax) this.waiting = false;
    } else if (nearest > P.wait && this.waited < P.waitMax) this.waiting = true;
    if (!this.waiting) return false;
    this.mover.stop();
    if (who) faceTowards(self, who.x, who.y, dt);
    return true;
  }

  update(self: Character, ctx: AiContext, dt: number): void {
    const op = this.op;
    const now = ctx.combat.now;
    if (self.law.phase !== 'none') return;
    // Ранен — домой; на штурме тюрьмы после сигнала держатся, как подполье, до тяжёлого (PRISON.assault.woundedLeave).
    const leave = op.kind === 'storm' && op.group?.attack && op.group.task === 'prison' ? PRISON.assault.woundedLeave : COMBAT.woundedFraction;
    if (self.health < self.maxHealth * leave) {
      this.finish(self, ctx);
      return;
    }
    this.repath -= dt;
    if (op.kind === 'prowl') {
      this.prowl(self, ctx, dt);
      return;
    }
    // Налёт: полегла половина команды (убиты, ранены, взяты) — сорван, отход и посреди боя: живыми — на следующий.
    if (op.kind === 'loot' && op.until > -Infinity) {
      const crew = this.crew();
      if (crew[0] === self && crew.length <= op.team.length * GANGS.red.retreat) {
        ctx.gangs.abortLoot(op, self);
        this.over();
        return;
      }
    }
    // На штурм идут под видом прохожих: до сигнала подполья не стреляют (если не ранили).
    if (op.kind === 'storm') this.gunner.holdFire = !op.group?.attack && now - self.lastHurt > 5;
    // Сигнал подполья — стволы сразу у всех (не ждать, пока ведущий, собирающий отставших, дойдёт до дела).
    if (op.kind === 'storm' && op.group?.attack && !self.hostile) this.attack(self, ctx, 'storm');
    const fighting = this.gunner.update(self, ctx, dt);
    if (!(fighting && this.gunner.target) && this.bandit.home) endBanditFight(self, this.bandit);
    if (this.bandit.tactics.rescue(self, ctx, this.gunner, this.mover, dt) || ctx.scavenge.step(self, this.gunner, this.mover, dt)) {
      // Свой из банды тяжело ранен рядом — оттащить из-под огня и поднять (в бою — если лежит близко); у тела рядом ствол лучше — взять.
    } else if (fighting && this.gunner.target) {
      // Операции ВС включены — из укрытий и на ходу (RESPONSE.bandit), иначе — стоя.
      if (!(ctx.response?.enabled && banditFight(self, ctx, this.gunner, this.mover, this.bandit, dt))) this.mover.stop();
    } else if (!(op.kind === 'convoy' && ctx.gangs.lootToStash(op.gang, self)) && this.together(self, ctx, dt)) {
      if (self.brain !== this) return;
      this.mover.update(self, ctx, dt);
      return;
    } else {
      switch (op.kind) {
        case 'racket':
        case 'buy':
        case 'sell': {
          const to = op.target;
          // Лавку закрыли, пока шли, — дело не вышло (в запертую дверь не бьются).
          if (!to || op.done || (this.mover.status === 'failed' && op.shop && ctx.locks?.shut(op.shop))) {
            this.over();
            return;
          }
          if (Math.hypot(to.x - self.x, to.y - self.y) < 20) {
            this.mover.stop();
            if (op.shop) faceTowards(self, op.shop.look.x, op.shop.look.y, dt);
            this.stay += dt;
            const need = op.kind === 'racket' ? GANGS.ops.racket.stay : 1.5;
            if (this.stay >= need && this.crew()[0] === self) {
              if (op.kind === 'racket') ctx.gangs.collectRacket(op, self);
              else if (op.kind === 'buy') ctx.gangs.buyAtFence(op, self);
              else ctx.gangs.sellAtFence(op, self);
            }
          } else if (this.repath <= 0 || this.mover.status === 'idle' || this.mover.status === 'failed') {
            this.repath = 2;
            this.goTo(self, ctx, to);
          }
          break;
        }
        case 'raid': {
          const to = op.target;
          if (!to) {
            this.over();
            return;
          }
          const st = this.mover.status;
          if (op.point) {
            // Война за район: дошли — берём точку и держимся рядом, пока не станет нашей (GangLand).
            const { land } = ctx.gangs;
            if (op.won || op.point.owner === op.gang.id) {
              this.over();
              return;
            }
            const d = Math.hypot(to.x - self.x, to.y - self.y);
            if (d < GANG_LAND.r * 0.6 && !land.begin(op.gang, op.point)) {
              this.over();
              return;
            }
            if (st === 'failed' && ++this.blocked > 5) {
              this.over();
              return;
            }
            if (this.repath <= 0 || st === 'idle' || st === 'failed') {
              this.repath = ctx.rng.range(3, 6);
              const a = d < GANG_LAND.r ? randomAnchorAround(to, ctx, 0, 4, new Set()) : -1;
              if (a >= 0) this.mover.goTo(self, ctx, a);
              else this.goTo(self, ctx, to);
            }
            break;
          }
          if (st === 'idle' || st === 'arrived' || st === 'failed') {
            // В чужом районе — бродить около цели.
            const near = Math.hypot(to.x - self.x, to.y - self.y) < 200;
            const a = near && op.rival ? ctx.gangs.turfStreet(op.rival, self) : -1;
            if (a >= 0 && Math.hypot(ctx.nav.worldX(a) - to.x, ctx.nav.worldY(a) - to.y) < 500) this.mover.goTo(self, ctx, a);
            else this.goTo(self, ctx, to);
          }
          break;
        }
        case 'hit': {
          if (!this.prey?.alive || this.repath <= 0) {
            this.prey = this.pickPrey(self, ctx);
            if (!this.prey) {
              this.over();
              return;
            }
          }
          const p = this.prey;
          const d = Math.hypot(p.x - self.x, p.y - self.y);
          if (!self.hostile && d < GANGS.ops.hit.engage) this.attack(self, ctx, 'hit');
          if (this.repath <= 0 || this.mover.status === 'idle' || this.mover.status === 'failed') {
            this.repath = 1.5;
            this.goTo(self, ctx, p);
          }
          break;
        }
        case 'rescue': {
          // Выручить своего: бегом к месту; ВС у места ближе engage — стволы наружу, бьём по оцеплению.
          const m = op.mate;
          // Своего ведут в наручниках (GangAid) — бежим за конвоем, бьём по конвоиру.
          const convoy = !!m && m.alive && m.law.phase === 'cuffed' && !!m.law.handler;
          if (convoy) op.target = { x: m!.x, y: m!.y };
          const to = op.target;
          if (!to || !m || !m.alive || (!convoy && (m.law.phase !== 'none' || !ctx.response?.opOf(m)))) {
            this.over();
            return;
          }
          this.mover.speed = CHARACTER.runSpeed * 0.9;
          if (convoy) this.prey = m.law.handler;
          else if (!this.prey?.alive || !this.prey.fit || this.repath <= 0) this.prey = this.cordonPrey(self, ctx, to);
          const p = this.prey ?? to;
          const d = Math.hypot(p.x - self.x, p.y - self.y);
          if (!self.hostile && this.prey && d < RESPONSE.gang.rescue.engage) this.attack(self, ctx, 'rescue');
          if (this.repath <= 0 || this.mover.status === 'idle' || this.mover.status === 'failed') {
            this.repath = 1.5;
            this.goTo(self, ctx, p);
          }
          break;
        }
        case 'punish': {
          // Разбор со стукачом: к нему; сошлись — бить (кулаками, своим мозгом) или убить (вражда — стреляют).
          const m = op.mate;
          if (!m || !m.alive || m.downed || m.law.phase !== 'none' || ctx.map.levelAt(m.x, m.y) !== 'city') {
            this.over();
            return;
          }
          const d = Math.hypot(m.x - self.x, m.y - self.y);
          this.mover.speed = d < 260 ? CHARACTER.runSpeed * 0.85 : CHARACTER.walkSpeed * 1.15;
          const P = INFORMANTS.punish;
          if (op.kill) {
            if (d < P.engage * 5 && !this.struck) {
              this.struck = true;
              ctx.brawls.feud(op.gang.id, m, 90);
              self.say(ctx.rng.pick(INFORMANTS.lines.punish), ctx.law.now, 2);
              ctx.informants?.punished(m, true);
            }
          } else if (d < P.engage) {
            self.say(ctx.rng.pick(INFORMANTS.lines.punish), ctx.law.now, 2);
            if (!this.struck) ctx.informants?.punished(m, false);
            this.struck = true;
            this.finish(self, ctx);
            if (ctx.brawls.start(self, m, ctx.brawls.fighting(m))) m.say(ctx.rng.pick(INFORMANTS.lines.victim), ctx.law.now, 2);
            return;
          }
          const st = this.mover.status;
          if (this.repath <= 0 || (!this.atDoor && (st === 'idle' || st === 'failed' || st === 'arrived'))) {
            // Заперся в доме — ждут у его двери: в просторной квартире «рядом с ним» — всё ещё за замком.
            const door = ctx.locks.doorstep(self, m.x, m.y);
            this.atDoor = door >= 0;
            this.repath = this.atDoor ? ctx.rng.range(3, 6) : 1.2;
            if (this.atDoor) this.mover.goTo(self, ctx, door);
            else this.goTo(self, ctx, m);
          }
          break;
        }
        case 'defend': {
          const to = op.target;
          if (!to || !op.rival || !(op.point ? ctx.gangs.land.siegeOf(op.point) : ctx.gangs.feuding(op.gang.id, op.rival.id))) {
            // Захват отбили — дело сделано.
            op.won = !!op.point && op.point.owner === op.gang.id;
            this.over();
            return;
          }
          this.mover.speed = CHARACTER.runSpeed * 0.85;
          const st = this.mover.status;
          if (this.repath <= 0 || st === 'idle' || st === 'failed' || st === 'arrived') {
            this.repath = ctx.rng.range(2, 4);
            const a = randomAnchorAround(to, ctx, 0, 5, new Set());
            if (a >= 0) this.mover.goTo(self, ctx, a);
            else this.goTo(self, ctx, to);
          }
          break;
        }
        case 'storm': {
          const g = op.group;
          const to = op.target;
          if (!g || !to || (g.alarm && !g.attack)) {
            this.over();
            return;
          }
          const hunt = g.task === 'hunt';
          if (!g.attack) {
            // Охота — держатся у ведущего подполья (он выслеживает патруль); штурм — у места сбора.
            const lead = g.lead;
            const at = hunt && lead.alive && ctx.map.levelAt(lead.x, lead.y) === 'city' ? lead : to;
            if (hunt && !lead.alive) {
              this.over();
              return;
            }
            const st = this.mover.status;
            // Ждут сигнала вразброс (как прохожие), а не толпой посреди улицы: толпу бойцов банды ВС заметит и разгонит.
            const crowded = ctx.entities.near(self.x, self.y, 70, near).some((o) => o !== self && o.alive && o.gang === self.gang);
            if ((Math.hypot(at.x - self.x, at.y - self.y) > 200 || (crowded && st !== 'moving' && st !== 'pending')) && (this.repath <= 0 || st === 'idle' || st === 'failed' || st === 'arrived')) {
              this.repath = ctx.rng.range(3, 6);
              const a = randomAnchorAround(at, ctx, 3, 9, new Set());
              if (a >= 0) this.mover.goTo(self, ctx, a);
              else this.goTo(self, ctx, at);
            } else if (st === 'arrived') this.mover.stop();
            break;
          }
          if (now - g.firedAt > (hunt ? PARTISANS.hunt.fight : PRISON.assault.fight)) {
            this.over();
            return;
          }
          if (hunt) {
            // По патрулю: к нему (или к ближайшему ВС у места боя); бой берёт на себя Gunner.
            const prey = ctx.insurgency.huntTarget(g, self);
            const st = this.mover.status;
            if (prey && (this.repath <= 0 || st === 'idle' || st === 'failed' || st === 'arrived')) {
              this.repath = 1.5;
              this.goTo(self, ctx, prey);
            }
            break;
          }
          // Внутрь: точки вокруг центра тюрьмы (бой берёт на себя Gunner — стоят и стреляют).
          const c = ctx.prison.center ?? to;
          const st = this.mover.status;
          if (this.repath <= 0 || st === 'idle' || st === 'failed' || st === 'arrived') {
            this.repath = ctx.rng.range(3, 6);
            const R = GANGS.ops.storm.ring;
            const a = randomAnchorAround(c, ctx, R[0], R[1], new Set());
            if (a >= 0) this.mover.goTo(self, ctx, a);
            else this.goTo(self, ctx, c);
          }
          break;
        }
        case 'loot': {
          const R = GANGS.red;
          if (!op.target || !op.loot) {
            this.over();
            return;
          }
          // Охраняемый объект (склад Протектората, академия — R.loud) — громко: ближе engage или у точки снаружи —
          // стволы наружу (вахта вооружённых не держит). Лавка, склад ТС — тихо: дверь с петель без стрельбы, стволы —
          // только если заметили (окрик, ранили), иначе тревога соберёт ВС со всего квартала.
          const loud = R.loud.includes(op.loot.kind);
          const past = self.hostile || !!op.broke;
          const approach = !past ? op.loot.approach : null;
          const to = approach ?? op.target;
          const d = Math.hypot(to.x - self.x, to.y - self.y);
          const atDoor = !!approach && d < R.reach;
          // Окрик патруля ВС по дороге («в укрытие, или огонь»): уже бьют на поражение или ВС рядом меньше, чем своих
          // (R.outnumber), — не ждут пули, стволы наголо; иначе — из виду, другой дорогой (путь заново в обход ВС).
          const challenged = !self.hostile && ctx.war.challenged(self);
          const strong = this.crew().length >= ctx.gangs.vsNear(self.x, self.y) * R.outnumber;
          const fire = challenged && (ctx.war.marked.has(self) || strong);
          if (challenged && !fire && !this.dodged) {
            this.dodged = true;
            ctx.gangs.stats.dodged++;
            this.repath = 0;
          }
          if (!self.hostile && ((loud && ((!approach && d < R.engage) || atDoor)) || now - self.lastHurt < 2 || fire)) this.attack(self, ctx, 'loot', d > R.engage);
          if ((self.hostile || atDoor) && op.loot.shop && !op.broke) {
            op.broke = true;
            ctx.gangs.breakIn(op);
          }
          // Цель сменилась (у двери — теперь к месту; запасная точка) — путь заново.
          const goal = self.hostile || op.broke ? op.target : to;
          if (goal !== this.lootGoal) {
            this.lootGoal = goal;
            this.repath = 0;
            this.failSeen = false;
          }
          if (!approach && d < R.reach) {
            this.mover.stop();
            this.grabT += dt;
            if (this.grabT >= R.grab) {
              this.grabT = 0;
              if (!ctx.gangs.grab(op, self)) {
                this.over();
                return;
              }
            }
            break;
          }
          // Быстрым шагом, как ведомые в колонне (GANGS.pairs.walkMax): ведущий не отрывается от своих.
          this.mover.speed = LAW.runSpeed * GANGS.pairs.walkMax;
          // Путь — в обход ВС (дворами, переулками; ведомые идут за ведущим тем же путём); у самого объекта с боем — напрямую.
          this.mover.extraCost = self.hostile && d < R.engage * 2 ? undefined : ctx.gangs.lootCost();
          const st = this.mover.status;
          // Путь не нашёлся — одна неудача на попытку, повтор через 1.5 с (длинный путь через город ищется по частям
          // и бывает отказ на один раз); не пройти раз за разом (заперто) — к запасной точке, и к ней — дело брошено.
          if (st === 'failed' && !this.failSeen) {
            this.failSeen = true;
            this.repath = Math.min(this.repath, 1.5);
            if (++this.blocked >= 3 && op.loot.alt && op.target !== op.loot.alt) {
              op.target = op.loot.alt;
              this.blocked = 0;
            } else if (this.blocked >= 6) {
              this.over();
              return;
            }
          }
          if (this.repath <= 0 || st === 'idle' || st === 'arrived') {
            this.repath = 2;
            this.failSeen = false;
            this.goTo(self, ctx, goal);
          }
          break;
        }
        case 'convoy': {
          const v = op.convoy;
          const live = !!v && ctx.arsenal.convoys.includes(v);
          // Ящики на земле рядом — в общак.
          if (ctx.gangs.lootToStash(op.gang, self)) break;
          const loose = ctx.arsenal.looseOutside.filter((cr) => Math.hypot(cr.x - self.x, cr.y - self.y) < 600);
          if (loose.length) {
            if (this.repath <= 0 || this.mover.status !== 'moving') {
              this.repath = 1;
              this.goTo(self, ctx, loose[0]);
            }
            break;
          }
          if (!live) {
            this.over();
            return;
          }
          const lead = v!.lead;
          const d = Math.hypot(lead.x - self.x, lead.y - self.y);
          if (!self.hostile && d < GANGS.ops.convoy.engage && canSeeCircle(ctx.map, self.x, self.y, lead.x, lead.y, lead.radius)) this.attack(self, ctx, 'convoy');
          if (this.repath <= 0 || this.mover.status === 'idle' || this.mover.status === 'failed') {
            this.repath = 1.5;
            this.goTo(self, ctx, lead);
          }
          break;
        }
      }
    }
    void now;
    this.mover.update(self, ctx, dt);
    if (!this.gunner.look(self, ctx, dt)) faceMovement(self, ctx, dt);
  }

  /** Вылазка при красном коде (systems/GangProwl): бой — из укрытий, в отход — не ввязываясь; прочее решает ведущий группы. */
  private prowl(self: Character, ctx: AiContext, dt: number): void {
    const p = this.op.prowl!;
    const away = p.phase === 'away';
    this.gunner.holdFire = ctx.prowls.holds(p, self, this.gunner);
    const hot = this.gunner.update(self, ctx, dt) && !!this.gunner.target && !this.gunner.holdFire && !away;
    if (!hot && this.bandit.home) endBanditFight(self, this.bandit);
    if (!away && (this.bandit.tactics.rescue(self, ctx, this.gunner, this.mover, dt) || ctx.scavenge.step(self, this.gunner, this.mover, dt))) {
      // Поднять своего; забрать ствол получше.
    } else if (hot) {
      if (!(ctx.response?.enabled && banditFight(self, ctx, this.gunner, this.mover, this.bandit, dt))) this.mover.stop();
    } else if (!ctx.prowls.step(self, p, this.mover, this.column, dt)) {
      this.finish(self, ctx);
      return;
    }
    this.mover.update(self, ctx, dt);
    if (this.gunner.holdFire || !this.gunner.look(self, ctx, dt)) faceMovement(self, ctx, dt);
  }

  /** Напасть на Протекторат: вся команда достаёт стволы — враги Протектората, в розыске. */
  private attack(self: Character, ctx: AiContext, what: 'hit' | 'convoy' | 'storm' | 'rescue' | 'loot', away = false): void {
    for (const c of this.op.team) {
      if (!c.alive || c.hostile) continue;
      c.hostile = true;
      ctx.law.declare(c, 'attackCp');
    }
    if (what === 'loot') {
      self.say(ctx.rng.pick(GANGS.red.lines.attack), ctx.law.now, 2);
      const name = this.op.loot?.name ?? 'объект';
      ctx.war.raiseAlarm(self.x, self.y, away ? `банда идёт грабить ${name}` : `банда грабит ${name}`, false, { kind: 'gang', suspect: self });
      return;
    }
    if (what === 'rescue') {
      self.say(ctx.rng.pick(RESPONSE.gang.lines.attack), ctx.law.now, 2);
      ctx.law.log(`${this.op.gang.def.name}: нападение на оцепление ВС!`, 'radio');
      for (const c of this.op.team) if (c.alive && c.hostile) ctx.response?.spotted(c);
      return;
    }
    self.say(ctx.rng.pick(GANGS.lines[what === 'storm' && this.op.group?.task === 'hunt' ? 'hit' : what]), ctx.law.now, 2);
    // Штурм тюрьмы: тревогу уже подняло подполье (InsurgencySystem.prisonAttack).
    if (what === 'storm') return;
    ctx.law.log(`${this.op.gang.def.name}: нападение на ${what === 'hit' ? 'патруль ВС' : 'конвой склада'}!`, 'radio');
    ctx.war.raiseAlarm(self.x, self.y, what === 'hit' ? 'банда напала на патруль' : 'банда напала на конвой ВС', false, { kind: what === 'hit' ? 'gang' : 'convoy', suspect: self });
  }
}
