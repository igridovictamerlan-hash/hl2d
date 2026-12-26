/** Описание — docs/pursuit.md («Преследователь»). */
import type { Character } from '../entities/Character';
import type { AiContext } from './AiContext';
import type { Mover } from './Mover';
import { PURSUIT } from '../config/pursuit';
import { LAW } from '../config/law';
import { Memory, type Sighting } from '../systems/Memory';
import { lineOfSight } from '../world/visibility';
import { randomAnchorAround } from './destinations';
import { turnTowards } from './facing';

/** Шаг погони: видит его; ищет; потерял совсем (искал дольше PURSUIT.searchTime). */
export type PursuitStep = 'see' | 'search' | 'lost';

/**
 * Преследователь (юнит ВС в погоне): бежит за беглецом, пока видит или слышит; потерял — к последней точке с
 * упреждением по ходу, осмотреться, проверить пару мест «за углом» по направлению бегства. Действует только по
 * своей памяти (Memory), а не по настоящим координатам беглеца.
 */
export class Pursuer {
  /** run — видит, бежит следом; trail — к последней точке; look — осматривается; probe — проверяет места рядом. */
  phase: 'run' | 'trail' | 'look' | 'probe' = 'run';
  /** Когда потерял из виду (время закона). */
  private lostAt = 0;
  private repath = 0;
  private lookLeft = 0;
  private lookFace = 0;
  private lookT = 0;
  /** Сведение, по которому идёт сейчас (сменилось — путь заново). */
  private trailOf: Sighting | null = null;
  private probes: number[] = [];

  reset(): void {
    this.phase = 'run';
    this.lostAt = 0;
    this.repath = 0;
    this.trailOf = null;
    this.probes = [];
  }

  /** searchTime — сколько искать после потери (часовой с поста — меньше: PURSUIT.postSearch). */
  update(self: Character, ctx: AiContext, mover: Mover, t: Character, avoid: ReadonlySet<number>, dt: number, searchTime: number = PURSUIT.searchTime): PursuitStep {
    const P = ctx.pursuit!;
    const now = ctx.law.now;
    const sense = P.perceive(self, t);
    P.exert(self, dt, this.phase === 'run' || this.phase === 'trail');
    if (sense === 'see') {
      if (this.phase !== 'run') {
        P.stats.reacquired++;
        if (P.rng.chance(0.6)) self.say(P.rng.pick(PURSUIT.lines.reacquire), now, 1.5);
      }
      this.phase = 'run';
      this.trailOf = null;
      this.probes = [];
      mover.speed = LAW.cpRunSpeed * P.speedMul(self);
      mover.track(self, ctx, t.x, t.y, dt, 0.35, t);
      return 'see';
    }
    const s = ctx.memory!.lastSeen(self, t);
    if (!s) return 'lost';
    this.repath -= dt;
    // Слышал топот — к месту звука заново (поиск начинается с этого момента).
    if (sense === 'hear' || this.phase === 'run') {
      if (this.phase === 'run') this.lostAt = now;
      if (sense === 'hear') this.lostAt = Math.max(this.lostAt, now - 2);
      const moved = !this.trailOf || Math.hypot(s.x - this.trailOf.x, s.y - this.trailOf.y) > 32;
      if (this.phase !== 'trail' || (moved && this.repath <= 0)) {
        this.repath = 0.5;
        this.startTrail(self, ctx, mover, s);
      }
    }
    if (now - this.lostAt > searchTime) return 'lost';
    switch (this.phase) {
      case 'trail': {
        mover.speed = LAW.cpRunSpeed * P.speedMul(self);
        const st = mover.status;
        if (st === 'arrived' || st === 'failed' || st === 'idle') {
          mover.stop();
          this.phase = 'look';
          this.lookLeft = P.rng.range(PURSUIT.look[0], PURSUIT.look[1]);
          this.lookFace = Memory.heading(s) ?? self.facing;
          this.lookT = 0;
          if (P.rng.chance(0.5)) self.say(P.rng.pick(PURSUIT.lines.look), now, 1.5);
        }
        break;
      }
      case 'look': {
        this.lookAround(self, dt);
        if ((this.lookLeft -= dt) <= 0) {
          this.probes = this.pickProbes(self, ctx, s, avoid);
          this.phase = 'probe';
          this.nextProbe(self, ctx, mover);
        }
        break;
      }
      case 'probe': {
        mover.speed = LAW.cpRunSpeed * 0.7 * P.speedMul(self);
        const st = mover.status;
        if (st === 'arrived' || st === 'failed' || st === 'idle') {
          mover.stop();
          if (this.lookLeft > 0) {
            this.lookAround(self, dt);
            this.lookLeft -= dt;
          } else if (!this.nextProbe(self, ctx, mover)) {
            // Места кончились — ещё пара подальше (пока не вышло время).
            this.probes = this.pickProbes(self, ctx, s, avoid, 1.6);
            if (!this.nextProbe(self, ctx, mover)) return 'lost';
          }
        }
        break;
      }
    }
    return 'search';
  }

  /** К последней точке и дальше по ходу беглеца (не сквозь стену от точки). */
  private startTrail(self: Character, ctx: AiContext, mover: Mover, s: Sighting): void {
    const now = ctx.law.now;
    this.phase = 'trail';
    this.trailOf = s;
    let p = Memory.project(s, now + 0.6, PURSUIT.lead, PURSUIT.leadMax);
    for (let k = 0; k < 3 && !lineOfSight(ctx.map, s.x, s.y, p.x, p.y); k++) p = { x: (p.x + s.x) / 2, y: (p.y + s.y) / 2 };
    const a = ctx.nav.nearestWalkable(p.x, p.y, 4);
    const b = a >= 0 ? a : ctx.nav.nearestWalkable(s.x, s.y, 4);
    if (b >= 0) mover.goTo(self, ctx, b);
    else mover.stop();
    void self;
  }

  /** Осматривается: в сторону бегства и по сторонам (качание взгляда ±50°). */
  private lookAround(self: Character, dt: number): void {
    this.lookT += dt;
    turnTowards(self, this.lookFace + Math.sin(this.lookT * 2.6) * 0.9, dt, 4);
  }

  /** Места «за углом»: по ходу беглеца (в конусе), которых отсюда не видно. */
  private pickProbes(self: Character, ctx: AiContext, s: Sighting, avoid: ReadonlySet<number>, far = 1): number[] {
    const P = ctx.pursuit!;
    const head = Memory.heading(s);
    const cone = (PURSUIT.probeCone * Math.PI) / 180;
    const out: number[] = [];
    const src = { nav: ctx.nav, rng: P.rng };
    for (let k = 0; k < 16 && out.length < PURSUIT.probes; k++) {
      const a = randomAnchorAround(s, src, PURSUIT.probeRadius[0] * far, PURSUIT.probeRadius[1] * far, avoid);
      if (a < 0) continue;
      const x = ctx.nav.worldX(a);
      const y = ctx.nav.worldY(a);
      if (head !== null && k < 12) {
        let d = Math.atan2(y - s.y, x - s.x) - head;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        if (Math.abs(d) > cone) continue;
      }
      // Видно отсюда — там уже посмотрел.
      if (k < 12 && lineOfSight(ctx.map, self.x, self.y, x, y)) continue;
      if (ctx.response?.forbids(x, y)) continue;
      out.push(a);
    }
    return out;
  }

  private nextProbe(self: Character, ctx: AiContext, mover: Mover): boolean {
    const a = this.probes.shift();
    if (a === undefined) return false;
    ctx.pursuit!.stats.probes++;
    this.lookLeft = ctx.pursuit!.rng.range(PURSUIT.probeLook[0], PURSUIT.probeLook[1]);
    this.lookFace = Math.atan2(ctx.nav.worldY(a) - self.y, ctx.nav.worldX(a) - self.x);
    this.lookT = 0;
    mover.goTo(self, ctx, a);
    return true;
  }
}
