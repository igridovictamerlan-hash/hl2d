/** Описание — docs/city-life.md «Ранги в банде». */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Gang, GangOp, GangSystem } from './Gangs';
import { fmt } from './GangLand';
import { roleHp } from './Roster';
import { GANG_RANKS as R } from '../config/gangWar';
import { GANGS } from '../config/gangs';

export const RANK = { rookie: 0, fighter: 1, brigadier: 2, boss: 3 } as const;

/** Ранг по весу (авторитета так не выслужить). */
export function rankFor(weight: number): number {
  let r = 0;
  while (r < RANK.brigadier && weight >= R.list[r + 1].need) r++;
  return r;
}

/**
 * Вес и ранги бойцов банд: шестёрка — боец — бригадир — авторитет. NPC растут за дела и убитых врагов, старший ведёт команду, а погиб
 * авторитет — его место занимает бригадир (или игрок, если успеет). Вес игрока хранит GangPlayer.
 */
export class GangRanks {
  /** Место авторитета пустует: банда → до какого времени. */
  readonly vacant = new Map<Gang, number>();
  readonly stats = { ups: 0, crowned: 0 };
  private readonly weight = new WeakMap<Character, number>();

  constructor(private readonly ctx: AiContext, private readonly gangs: GangSystem, readonly enabled: boolean) {
    if (enabled) ctx.combat.deathListeners.push((c, k) => this.onDeath(c, k));
  }

  /** Банду только заселили: первый боец — бригадир, следующие — бойцы, прочие — шестёрки. */
  assign(g: Gang): void {
    if (!this.enabled) return;
    let k = 0;
    for (const c of this.gangs.members(g)) {
      if (c.isPlayer) continue;
      if (c.profession === 'gang_boss') this.set(c, RANK.boss);
      else {
        const [b, f] = R.npc.start;
        this.set(c, k < b ? RANK.brigadier : k < b + f ? RANK.fighter : RANK.rookie);
        k++;
      }
    }
  }

  /** Набранные на ходу (красный код, возрождение) — тоже с рангом. */
  fill(g: Gang): void {
    if (this.enabled) for (const c of this.gangs.members(g)) if (!c.isPlayer && c.gangRank < 0) this.set(c, c.profession === 'gang_boss' ? RANK.boss : RANK.rookie);
  }

  private set(c: Character, r: number): void {
    c.gangRank = r;
    if (c.role) c.role.gangRank = r;
  }

  weightOf(c: Character): number {
    return this.weight.get(c) ?? R.list[Math.max(0, Math.min(RANK.brigadier, c.gangRank))].need;
  }

  /** Вес бойца растёт (или падает): хватило и место есть — новый ранг. */
  give(c: Character, n: number): void {
    if (!this.enabled || !n || c.gang < 0 || !c.alive) return;
    if (c.isPlayer) return this.gangs.player.gain(c, n);
    if (c.gangRank >= RANK.boss || c.gangRank < 0) return;
    const w = Math.max(0, this.weightOf(c) + n);
    this.weight.set(c, w);
    const r = rankFor(w);
    if (r === c.gangRank) return;
    const g = this.gangs.gangs[c.gang];
    // Места заняты — подождёт, пока освободятся.
    if (r > c.gangRank && this.gangs.members(g).filter((o) => o !== c && !o.isPlayer && o.gangRank === r).length >= R.npc.most[r === RANK.brigadier ? 0 : 1]) return;
    const up = r > c.gangRank;
    this.set(c, r);
    if (!up) return;
    this.stats.ups++;
    this.ctx.bus.emit('log', { text: fmt(R.log.npc, { gang: g.def.name, name: c.name, rank: R.list[r].short }), kind: 'world', ...this.gangs.where(g, c) });
  }

  /** Дело кончено: кто дошёл до конца — тем вес. */
  opDone(op: GangOp): void {
    if (!this.enabled || !op.won) return;
    for (const c of op.team) if (c.alive && c.fit && c.gang === op.gang.id && !c.isPlayer) this.give(c, R.gain.op[op.kind] ?? 0);
  }

  /** Точка взята — тем, кто стоял на ней. */
  took(c: Character): void {
    if (!c.isPlayer) this.give(c, R.gain.taken);
  }

  private onDeath(c: Character, killer: Character | null): void {
    if (c.gang < 0) return;
    if (killer && killer !== c && killer.gang >= 0) this.give(killer, killer.gang === c.gang ? R.gain.own : R.gain.kill);
    // Своя кровь на руках — места авторитета убийце не видать.
    if (killer?.isPlayer && killer.gang === c.gang && c.profession === 'gang_boss') this.gangs.player.traitor = true;
  }

  /** Старший из живых бойцов: по рангу, потом по весу. */
  heir(g: Gang): Character | null {
    return this.gangs.members(g).filter((c) => !c.isPlayer && c.profession === 'bandit' && c.law.phase === 'none').sort((a, b) => b.gangRank - a.gangRank || this.weightOf(b) - this.weightOf(a))[0] ?? null;
  }

  /** NPC-авторитет — снова боец (место занял другой): и живой, и тот, кто ждёт возрождения. */
  demote(g: Gang): void {
    const kit = GANGS.kits.cycle[0];
    const down = { profession: 'bandit' as const, kit, gangRank: RANK.brigadier };
    this.ctx.roster?.respec((s) => s.gang === g.id && s.profession === 'gang_boss', down);
    for (const c of this.gangs.members(g)) {
      if (c.isPlayer || c.profession !== 'gang_boss') continue;
      c.profession = 'bandit';
      c.gangRank = RANK.brigadier;
      if (c.role) Object.assign(c.role, down);
    }
  }

  crown(g: Gang, c: Character): void {
    this.demote(g);
    this.vacant.delete(g);
    c.profession = 'gang_boss';
    this.set(c, RANK.boss);
    if (c.role) Object.assign(c.role, { profession: 'gang_boss', kit: GANGS.kits.boss });
    const hp = roleHp(c.faction, c.rank, c.profession);
    if (hp && hp > c.maxHealth) {
      c.health += hp - c.maxHealth;
      c.maxHealth = hp;
    }
    this.stats.crowned++;
    this.ctx.bus.emit('log', { text: fmt(R.log.crowned, { gang: g.def.name, name: c.name }), kind: 'world', ...this.gangs.where(g, c) });
  }

  update(): void {
    if (!this.enabled) return;
    for (const g of this.gangs.gangs) {
      const until = this.vacant.get(g);
      if (this.gangs.boss(g) || this.gangs.player.bossOf(g)) {
        if (until !== undefined) this.vacant.delete(g);
        continue;
      }
      if (until === undefined) {
        this.vacant.set(g, this.gangs.now + R.vacant);
        // Прежний вернётся уже бойцом.
        this.demote(g);
        const p = this.ctx.player;
        if (p?.gang === g.id) {
          this.ctx.bus.emit('log', { text: fmt(R.log.fell, { gang: g.def.name }), kind: 'system' });
          if (this.gangs.player.canClaim) this.ctx.bus.emit('announce', { text: R.log.chance });
        }
      } else if (this.gangs.now > until) {
        const c = this.heir(g);
        if (c) this.crown(g, c);
      }
    }
  }
}
