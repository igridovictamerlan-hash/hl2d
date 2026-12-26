/** Описание системы — docs/uprising.md. */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import type { Gang, GangOp, GangSystem } from './Gangs';
import { PROWL } from '../config/uprising';
import { GANGS } from '../config/gangs';
import { AMMO_ITEM, WEAPONS, type WeaponId } from '../config/items';
import { GangOpBrain } from '../ai/brains/GangOpBrain';
import { CitizenBrain } from '../ai/brains/CitizenBrain';
import { spawnRole } from './Roster';

/**
 * Вылазки банд при красном коде (PROWL): группа со стволами идёт переулками, выбирает ВС, рядом с которым мало своих (или который
 * занят боем с сопротивлением), садится за углами, бьёт, обирает тела и уходит дворами — и за следующим. Решает за группу ведущий
 * (первый живой). Дело — GangOp `prowl`, идёт рядом с налётами (GangSystem.rescues), мозг — GangOpBrain.
 */
export class GangProwl {
  enabled = true;
  readonly stats = { groups: 0, reinforced: 0 };
  private readonly rng: Rng;
  private readonly ops: GangOp[] = [];
  private readonly next = new Map<Gang, number>();
  private readonly cached = new Map<Gang, number>();
  private red = false;
  private readonly alarmAt = new Map<Gang, number>();

  constructor(private readonly ctx: AiContext, private readonly gangs: GangSystem) {
    this.rng = ctx.rng.fork(0x960a2);
  }

  /** Идёт ли красный код с вылазками (банды между собой не воюют). */
  get active(): boolean {
    return this.enabled && this.red;
  }

  /** Лишний боец, набранный на красный код: в мирное время вместо погибшего нового не ждут. */
  surplus(gang: number): boolean {
    const g = this.gangs.gangs[gang];
    return !!g && !this.active && this.fighters(g).length >= g.size;
  }

  private fighters(g: Gang): Character[] {
    return this.gangs.members(g).filter((c) => c.alive && c.profession === 'bandit');
  }

  update(time: number): void {
    const red = this.enabled && this.ctx.war.redChaos;
    const { gangs } = this.gangs;
    if (red !== this.red) {
      this.red = red;
      if (red) {
        for (const g of gangs) {
          this.next.set(g, time + this.rng.range(PROWL.first[0], PROWL.first[1]));
          this.muster(g, time);
        }
      } else for (const op of this.ops) op.until = -Infinity;
    }
    for (let i = this.ops.length - 1; i >= 0; i--) if (!this.gangs.rescues.includes(this.ops[i])) this.ops.splice(i, 1);
    if (!red || this.gangs.paused) return;
    for (const g of gangs) {
      if (time < (this.next.get(g) ?? 0)) continue;
      this.next.set(g, time + this.rng.range(PROWL.every[0], PROWL.every[1]));
      if (this.ops.filter((o) => o.gang === g).length < PROWL.groups) this.start(g, time);
    }
  }

  /** Братва подтягивается: бойцов до PROWL.fighters, заначка — в общак. */
  private muster(g: Gang, time: number): void {
    const { ctx } = this;
    if (time - (this.cached.get(g) ?? -Infinity) >= PROWL.cacheEvery) {
      this.cached.set(g, time);
      for (const [id, q] of PROWL.cache) g.stash.add(id, q);
    }
    if (!g.rooms.length) return;
    const cycle = GANGS.kits.cycle;
    for (let n = this.fighters(g).length; n < PROWL.fighters; n++) {
      const r = g.rooms[(n + 1) % g.rooms.length];
      const c = spawnRole(ctx, { kind: 'gang', faction: 'citizen', profession: 'bandit', division: null, rank: 0, kit: cycle[n % cycle.length], gang: g.id, home: r.id, loyalty: -20 }, this.rng.pick(r.spots));
      if (!c) break;
      this.gangs.dress(c, g);
      this.stats.reinforced++;
    }
  }

  /** Собрать группу и вывести (или принудительно — тесты и отладка). */
  start(g: Gang, time: number): GangOp | null {
    const { ctx } = this;
    const free = this.gangs.free(g).sort((a, b) => Math.hypot(a.x - g.hq.x, a.y - g.hq.y) - Math.hypot(b.x - g.hq.x, b.y - g.hq.y));
    const n = Math.min(free.length, this.rng.int(PROWL.size[0], PROWL.size[1]));
    if (n < PROWL.min) return null;
    const op: GangOp = { kind: 'prowl', gang: g, team: free.slice(0, n), target: null, shop: null, convoy: null, rival: null, until: time + PROWL.life, paid: false, done: false };
    op.prowl = ctx.prowls.form(op.team, {
      home: g.hq,
      gather: PROWL.gather.time,
      strict: false,
      on: (c) => c.brain instanceof GangOpBrain && c.brain.op === op,
      arm: () => this.arm(op),
      fired: (by) => this.fired(op, by),
      lines: PROWL.lines,
    });
    for (const c of op.team) {
      ctx.economy.leaveQueue(c);
      const b = c.brain;
      if (b instanceof CitizenBrain) {
        b.leaveCrew();
        b.dropCrew();
      }
      c.brain = new GangOpBrain(c, ctx, op, c.brain);
    }
    this.gangs.rescues.push(op);
    this.ops.push(op);
    this.gangs.stats.ops++;
    this.stats.groups++;
    op.team[0].say(this.rng.pick(PROWL.lines.go), ctx.law.now, 2.5);
    ctx.bus.emit('log', { text: `${g.def.name} вышли со стволами на улицы: охотятся на ВС (бойцов: ${n}).`, kind: 'world', ...this.gangs.where(g, op.team[0]) });
    return op;
  }

  /** Открыли огонь по ВС: крик, тревога в эфир (не чаще PROWL.alarm с на банду). */
  private fired(op: GangOp, by: Character): void {
    const { ctx } = this;
    const now = ctx.combat.now;
    op.gang.stats.hits++;
    by.say(this.rng.pick(PROWL.lines.attack), ctx.law.now, 2);
    if (now - (this.alarmAt.get(op.gang) ?? -Infinity) < PROWL.alarm) return;
    this.alarmAt.set(op.gang, now);
    ctx.war.raiseAlarm(by.x, by.y, 'банда напала на патруль', false, { kind: 'gang', suspect: by });
  }

  /** Стволы — из общака: хуже PROWL.arm — лучший, что есть; нет — такой же (заначка у каждого своя). В руки, враг Протектората. */
  private arm(op: GangOp): void {
    const { ctx } = this;
    const rank = (id: WeaponId): number => {
      const i = GANGS.arms.indexOf(id);
      return i < 0 ? GANGS.arms.length : i;
    };
    for (const c of ctx.prowls.crew(op.prowl!)) {
      let have = GANGS.arms.length;
      for (const id of ctx.combat.weaponsOf(c)) have = Math.min(have, rank(id));
      if (have > rank(PROWL.arm)) {
        const best = GANGS.arms.find((id) => op.gang.stash.has(id) && rank(id) < have) ?? PROWL.arm;
        op.gang.stash.remove(best, 1);
        c.inventory.add(best, 1);
      }
      for (const id of ctx.combat.weaponsOf(c)) {
        const w = WEAPONS[id];
        if (!w.ammo || rank(id) > rank(PROWL.arm)) continue;
        const need = w.magazine * PROWL.mags - c.inventory.count(AMMO_ITEM[w.ammo]);
        if (need > 0) c.inventory.add(AMMO_ITEM[w.ammo], need);
      }
      c.hostile = true;
      const w = ctx.combat.bestWeapon(c, 170);
      if (w) ctx.combat.equip(c, w);
    }
  }
}
