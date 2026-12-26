/** Описание системы — docs/combat.md «Оружие с тел». */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Gunner } from '../ai/Gunner';
import type { Mover } from '../ai/Mover';
import type { Rng } from '../core/rng';
import type { Corpse } from './CombatSystem';
import { AMMO_ITEM, WEAPONS, type WeaponId } from '../config/items';
import { CHARACTER } from '../config/entities';
import { FACTIONS } from '../config/factions';
import { SCAVENGE } from '../config/scavenge';
import { faceTowards } from '../ai/facing';
import { sideOf } from './Odds';

/** Тело со стволом: лучший на нём. */
interface Find {
  corpse: Corpse;
  guns: WeaponId[];
}

/** Поход за стволом: к какому телу, за чем (null — только патроны), до какого времени. */
interface Trip {
  corpse: Corpse;
  gun: WeaponId | null;
  ammo: WeaponId;
  until: number;
  work: number;
  fails: number;
  speed: number;
}

const near: Character[] = [];
const rankOf = (id: WeaponId): number => SCAVENGE.rank[id] ?? 0;

/**
 * NPC подбирают лучшее оружие с тел (SCAVENGE): мозг зовёт step после боя и спасения раненых; true — занят телом (мозг в этот
 * тик своё не делает, дальше сам двигает Mover). Одно тело — одному; под оцеплением и накрытое не трогают; спецагенты и те,
 * кто под личиной, к телам не лезут (выдадут себя).
 */
export class Scavenge {
  enabled = true;
  readonly stats = { trips: 0, guns: 0, ammo: 0, gaveUp: 0 };
  private readonly rng: Rng;
  private finds: Find[] = [];
  private nextRefresh = 0;
  private readonly trips = new Map<Character, Trip>();
  private readonly looks = new WeakMap<Character, number>();

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0x5ca7e);
  }

  /** За каким телом сейчас идёт (для тестов и отладки). */
  tripOf(c: Character): Corpse | null {
    return this.trips.get(c)?.corpse ?? null;
  }

  step(self: Character, gunner: Gunner, mover: Mover, dt: number): boolean {
    if (!this.enabled || self.isPlayer || self.faction === 'ota' || self.disguised) return false;
    const now = this.ctx.combat.now;
    const trip = this.trips.get(self);
    if (trip) return this.go(self, trip, gunner, mover, dt, now);
    const at = this.looks.get(self);
    if (at !== undefined && now < at) return false;
    this.looks.set(self, now + this.rng.range(SCAVENGE.look[0], SCAVENGE.look[1]));
    if (self.law.phase !== 'none' || self.downed || self.dragging || self.reviving || self.carrying) return false;
    if (now >= this.nextRefresh) this.refresh(now);
    if (!this.finds.length) return false;
    const own = this.best(self);
    const dry = own === null;
    if (!dry && !this.calm(self, gunner, now)) return false;
    const t = this.pick(self, own, dry && !this.calm(self, gunner, now));
    if (!t) return false;
    t.speed = mover.speed;
    this.trips.set(self, t);
    this.stats.trips++;
    this.lead(self, t, mover);
    return true;
  }

  private calm(self: Character, gunner: Gunner, now: number): boolean {
    return !gunner.target && self.suppress < 0.1 && now - self.lastHurt > SCAVENGE.quiet && self.engagedUntil < now;
  }

  /** Лучший свой ствол с патронами. */
  private best(c: Character): WeaponId | null {
    let best: WeaponId | null = null;
    for (const id of this.ctx.combat.weaponsOf(c)) if (rankOf(id) > (best ? rankOf(best) : 0) && this.ctx.combat.hasAmmo(c, id)) best = id;
    return best;
  }

  private refresh(now: number): void {
    this.nextRefresh = now + SCAVENGE.refresh;
    this.finds = [];
    for (const corpse of this.ctx.combat.corpses) {
      if (corpse.burning || corpse.covered) continue;
      const guns: WeaponId[] = [];
      for (const s of corpse.loot) if (s.qty > 0 && s.id in WEAPONS && rankOf(s.id as WeaponId) > 0) guns.push(s.id as WeaponId);
      if (guns.length) this.finds.push({ corpse, guns });
    }
    for (const c of this.trips.keys()) if (!c.alive || c.downed || !c.brain) this.trips.delete(c);
  }

  /** Есть ли на теле патроны к стволу (или свои). */
  private feeds(self: Character, corpse: Corpse, gun: WeaponId): boolean {
    const a = WEAPONS[gun].ammo;
    if (!a) return false;
    const id = AMMO_ITEM[a];
    return self.inventory.count(id) > 0 || corpse.loot.some((s) => s.id === id && s.qty > 0);
  }

  private pick(self: Character, own: WeaponId | null, hot: boolean): Trip | null {
    const S = SCAVENGE;
    const { ctx } = this;
    const cp = FACTIONS[self.faction].authority;
    const bandit = self.gang >= 0 || self.profession === 'bandit';
    if (cp && !ctx.war?.redChaos) return null;
    const b = self.brain as { guardPost?: unknown } | null;
    const posted = self.trench || !!b?.guardPost;
    const R = hot ? S.reach.dry : posted ? S.reach.post : bandit ? S.reach.bandit : self.profession === 'partisan' ? S.reach.partisan : S.reach.fighter;
    for (const [o] of this.trips) if (Math.hypot(o.x - self.x, o.y - self.y) < S.share && o.faction === self.faction && o.gang === self.gang) return null;
    const ammo = own ? WEAPONS[own].ammo : null;
    const low = own !== null && !!ammo && self.inventory.count(AMMO_ITEM[ammo]) < WEAPONS[own].magazine * S.low;
    const level = ctx.map.levelAt(self.x, self.y);
    let out: Trip | null = null;
    let bestScore = -Infinity;
    for (const f of this.finds) {
      const k = f.corpse;
      const d = Math.hypot(k.x - self.x, k.y - self.y);
      if (d > R || ctx.map.levelAt(k.x, k.y) !== level) continue;
      let gun: WeaponId | null = null;
      for (const id of f.guns) {
        if ((cp && !S.cp.includes(id)) || rankOf(id) < (own ? rankOf(own) + S.gain : 0) || self.inventory.has(id)) continue;
        if ((!gun || rankOf(id) > rankOf(gun)) && this.feeds(self, k, id)) gun = id;
      }
      const need = !gun && low && ammo && k.loot.some((s) => s.id === AMMO_ITEM[ammo] && s.qty > 0);
      if (!gun && !need) continue;
      const score = (gun ? (rankOf(gun) - (own ? rankOf(own) : 0)) * 60 : 40) - d;
      if (score <= bestScore || this.taken(k) || ctx.war?.scenes.sealed(k, self) || this.risky(self, k, bandit)) continue;
      bestScore = score;
      out = { corpse: k, gun, ammo: gun ?? own!, until: ctx.combat.now + S.giveUp, work: 0, fails: 0, speed: 0 };
    }
    return out;
  }

  private taken(k: Corpse): boolean {
    for (const t of this.trips.values()) if (t.corpse === k) return true;
    return false;
  }

  /** У тела враг: известный своей стороне, а бандиту — любой ВС рядом с телом. */
  private risky(self: Character, k: Corpse, bandit: boolean): boolean {
    const S = SCAVENGE;
    const { ctx } = this;
    const side = sideOf(self);
    if (side !== null) return ctx.odds.enabled && ctx.odds.foesAt(side, k.x, k.y, S.danger).n > 0;
    if (!bandit) return false;
    for (const o of ctx.entities.near(k.x, k.y, S.cops, near)) if (o.fit && FACTIONS[o.faction].authority) return true;
    return false;
  }

  private lead(self: Character, t: Trip, mover: Mover): void {
    const a = this.ctx.nav.nearestWalkable(t.corpse.x, t.corpse.y, 3);
    mover.speed = CHARACTER.runSpeed * SCAVENGE.speed;
    if (a >= 0) mover.goTo(self, this.ctx, a);
    else t.fails = 9;
  }

  private stop(self: Character, t: Trip, mover: Mover, now: number): false {
    this.trips.delete(self);
    this.looks.set(self, now + SCAVENGE.rest);
    mover.stop();
    mover.speed = t.speed;
    return false;
  }

  private go(self: Character, t: Trip, gunner: Gunner, mover: Mover, dt: number, now: number): boolean {
    const S = SCAVENGE;
    const { combat, law } = this.ctx;
    const k = t.corpse;
    const dry = this.best(self) === null;
    const there = combat.corpses.includes(k) && !k.covered && !k.burning && (!t.gun || k.loot.some((s) => s.id === t.gun));
    if (!there || now > t.until || t.fails > 2 || self.law.phase !== 'none' || (!dry && (gunner.target !== null || self.suppress > 0.35))) {
      if (now > t.until || t.fails > 2) this.stats.gaveUp++;
      return this.stop(self, t, mover, now);
    }
    const d = Math.hypot(k.x - self.x, k.y - self.y);
    if (d < S.near || (d < S.near * 2 && mover.status !== 'moving' && mover.status !== 'pending')) {
      mover.stop();
      faceTowards(self, k.x, k.y, dt);
      // Присел над телом.
      self.actLow = true;
      self.actUntil = law.now + 0.25;
      t.work += dt;
      if (t.work < S.take) return true;
      this.grab(self, t);
      return this.stop(self, t, mover, now);
    }
    if (mover.status === 'failed' || mover.status === 'idle' || mover.status === 'arrived') {
      t.fails++;
      this.lead(self, t, mover);
    }
    return true;
  }

  /** Взять ствол (рюкзак полон — свой худший остаётся на теле) и патроны к нему. */
  private grab(self: Character, t: Trip): void {
    const S = SCAVENGE;
    const { combat } = this.ctx;
    const k = t.corpse;
    const inv = self.inventory;
    const gun = t.gun;
    if (gun) {
      if (inv.room(gun) <= 0) {
        let worst: WeaponId | null = null;
        for (const id of combat.weaponsOf(self)) if (rankOf(id) > 0 && rankOf(id) < rankOf(gun) && (!worst || rankOf(id) < rankOf(worst))) worst = id;
        if (!worst) return;
        if (self.weapon === worst) combat.equip(self, null);
        delete self.mags[worst];
        inv.remove(worst, 1);
        k.loot.push({ id: worst, qty: 1 });
      }
      const s = k.loot.find((o) => o.id === gun);
      if (!s || inv.add(gun, 1) < 1) return;
      combat.unload(k, s, 1);
      this.stats.guns++;
    } else this.stats.ammo++;
    const ammo = WEAPONS[t.ammo].ammo;
    if (ammo) {
      const id = AMMO_ITEM[ammo];
      const want = WEAPONS[t.ammo].magazine * S.mags - inv.count(id);
      const s = k.loot.find((o) => o.id === id);
      const n = s ? inv.add(id, Math.min(s.qty, Math.max(0, want))) : 0;
      if (s && n > 0) combat.unload(k, s, n);
    }
    if (gun && combat.hasAmmo(self, gun)) combat.equip(self, gun);
    if (this.rng.chance(S.shout)) {
      const L = S.lines;
      self.say(this.rng.pick(FACTIONS[self.faction].authority ? L.combine : self.faction === 'rebel' ? L.rebel : L.bandit), combat.now, 1.8);
    }
  }
}
