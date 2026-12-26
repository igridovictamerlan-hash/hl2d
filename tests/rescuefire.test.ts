import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { equipKit, poiWorld } from '../src/systems/Population';
import { DOWNED } from '../src/config/tactics';
import { WAR } from '../src/config/war';
import { CHARACTER } from '../src/config/entities';
import { Tactician } from '../src/ai/Tactics';
import { Gunner } from '../src/ai/Gunner';
import { Mover } from '../src/ai/Mover';
import { lineOfSight } from '../src/world/visibility';
import { T } from '../src/world/tiles';
import type { Brain } from '../src/ai/Brain';
import type { AiContext } from '../src/ai/AiContext';
import type { Character } from '../src/entities/Character';

/** Только спасает: под огнём (fire) или как все. */
class AidBrain implements Brain {
  readonly mover = new Mover(CHARACTER.walkSpeed);
  readonly gunner: Gunner;
  readonly tactics = new Tactician();
  readonly stateName = 'спасает';
  /** Бежал к раненому или тащил. */
  busy = false;
  constructor(ctx: AiContext, private readonly fire: boolean) {
    this.gunner = new Gunner(ctx.rng);
  }
  update(self: Character, ctx: AiContext, dt: number): void {
    // Прижат огнём и целится в стрелка (gunner.target задаёт опыт) — всё время опыта.
    self.suppress = 1;
    self.aiming = true;
    if (this.tactics.rescue(self, ctx, this.gunner, this.mover, dt, Infinity, null, this.fire)) this.busy = true;
    this.mover.update(self, ctx, dt);
  }
}

function setup() {
  const sim = makeSim(12346);
  sim.war.command.paused = true;
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  const put = (faction: 'cp' | 'rebel', x: number, y: number, kit: string): Character => {
    const c = createCharacter(sim.entities, sim.ctx.rng, faction, x, y);
    equipKit(c, kit, sim.ctx);
    c.brain = null;
    if (faction === 'rebel') c.hostile = true;
    sim.entities.rebuildHash();
    return c;
  };
  return { sim, put };
}

type Sim = ReturnType<typeof makeSim>;

/** Стена (не дверь и не дым) между точками. */
function walled(sim: Sim, ax: number, ay: number, bx: number, by: number): boolean {
  const { map } = sim;
  const n = Math.ceil(Math.hypot(bx - ax, by - ay) / 4);
  for (let i = 0; i <= n; i++) {
    const t = map.tileAt(Math.floor((ax + ((bx - ax) * i) / n) / map.tileSize), Math.floor((ay + ((by - ay) * i) / n) / map.tileSize));
    if (t === T.WALL) return true;
  }
  return false;
}

/**
 * Угол дома в городе: раненый на виду у стрелка (стоит в 150–240 px), а в DOWNED.fire.drag от раненого есть место,
 * которого стрелок не видит; спасатель стоит там же, за углом.
 */
function corner(sim: Sim): { v: { x: number; y: number }; e: { x: number; y: number }; h: { x: number; y: number } } {
  const { nav, map } = sim;
  const p = poiWorld(sim.ctx, 'plaza_center')!;
  const at = (x: number, y: number) => {
    const i = nav.nearestWalkable(x, y, 1);
    return i < 0 ? null : { x: nav.worldX(i), y: nav.worldY(i) };
  };
  for (let r = 0; r < 1600; r += 48) {
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const v = at(p.x + Math.cos(a) * r, p.y + Math.sin(a) * r);
      if (!v || map.levelAt(v.x, v.y) !== 'city' || map.zoneAtWorld(v.x, v.y)?.kind === 'nexus') continue;
      for (let m = 0; m < 12; m++) {
        const b = (m / 12) * Math.PI * 2;
        const e = at(v.x + Math.cos(b) * 200, v.y + Math.sin(b) * 200);
        if (!e || Math.hypot(e.x - v.x, e.y - v.y) < 150 || !lineOfSight(map, e.x, e.y, v.x, v.y)) continue;
        // За углом — по обе стороны от линии огня, не ближе к стрелку.
        for (const s of [Math.PI / 2, -Math.PI / 2]) {
          const h = at(v.x + Math.cos(b + s) * 90, v.y + Math.sin(b + s) * 90);
          // Тащить недалеко, и раненый в 40 px позади спасателя — тоже за углом.
          if (!h || Math.hypot(h.x - v.x, h.y - v.y) < 60 || !walled(sim, e.x, e.y, h.x - Math.cos(b + s) * 40, h.y - Math.sin(b + s) * 40) || !walled(sim, e.x, e.y, h.x, h.y) || !lineOfSight(map, h.x, h.y, v.x, v.y)) continue;
          return { v, e, h };
        }
      }
    }
  }
  throw new Error('угла не нашлось');
}

describe('помощь своим под огнём', () => {
  test('пуля, выпущенная в спасателя над раненым, раненого не добивает; прицельно в него — попадает', () => {
    const { sim, put } = setup();
    const p = poiWorld(sim.ctx, 'plaza_center')!;
    const cp = put('cp', p.x - 120, p.y, 'cp_su');
    sim.combat.equip(cp, 'm4a4');
    const v = put('rebel', p.x, p.y, 'rebel_soldier');
    const h = put('rebel', p.x + 14, p.y, 'rebel_soldier');
    sim.combat.damage(v, v.health + 5, null, 'torso');
    expect(v.downed).toBe(true);
    sim.combat.update(1);
    let atHelper = 0;
    for (let k = 0; k < 12; k++) {
      cp.nextShot = 0;
      cp.reloadUntil = 0;
      cp.mag = 20;
      cp.aim = 1;
      const hit = sim.combat.fire(cp, h.x, h.y);
      expect(hit).not.toBe(v);
      if (hit === h) atHelper++;
    }
    expect(atHelper).toBeGreaterThan(6);
    // Спасателя нет — целятся в лежащего (добивают).
    h.x = p.x + 300;
    sim.entities.rebuildHash();
    let atV = 0;
    for (let k = 0; k < 12; k++) {
      cp.nextShot = 0;
      cp.mag = 20;
      cp.aim = 1;
      if (sim.combat.fire(cp, v.x, v.y) === v) atV++;
    }
    expect(atV).toBeGreaterThan(6);
  });

  test('прижатый огнём не медик: обычно к раненому не идёт, штурмующий — бежит, тащит за угол и поднимает', { timeout: 60_000 }, () => {
    for (const fire of [false, true]) {
      const { sim, put } = setup();
      const c = corner(sim);
      const e = put('cp', c.e.x, c.e.y, 'cp_su');
      const v = put('rebel', c.v.x, c.v.y, 'rebel_soldier');
      const h = put('rebel', c.h.x, c.h.y, 'rebel_soldier');
      const b = new AidBrain(sim.ctx, fire);
      h.brain = b;
      // Цель есть (контакт): стрелок — тот, кто ранил.
      b.gunner.target = e;
      sim.combat.damage(v, v.health + 5, e, 'torso');
      expect(v.downed).toBe(true);
      let dragged = false;
      let raisedAt = { x: v.x, y: v.y };
      for (let i = 0; i < 60 * (DOWNED.time - 2) && !v.fit; i++) {
        b.gunner.target = e;
        sim.step();
        if (v.draggedBy === h) dragged = true;
        raisedAt = { x: v.x, y: v.y };
      }
      if (!fire) {
        expect(b.busy).toBe(false);
        expect(v.fit).toBe(false);
        continue;
      }
      expect(v.fit).toBe(true);
      expect(dragged).toBe(true);
      // Поднял там, где стрелок его не видит.
      expect(lineOfSight(sim.map, e.x, e.y, raisedAt.x, raisedAt.y)).toBe(false);
    }
  });

  test('ось уличного штурма ждёт, пока поднимут своего, но не дольше aidWait', () => {
    const { sim, put } = setup();
    const p = poiWorld(sim.ctx, 'plaza_center')!;
    const A = WAR.assault;
    const assault = sim.war.assault;
    const a = put('rebel', p.x, p.y, 'rebel_soldier');
    const b = put('rebel', p.x + 60, p.y, 'rebel_soldier');
    const c = put('rebel', p.x + 90, p.y + 30, 'rebel_soldier');
    const line = (k: number) => ({ x: p.x, y: p.y - k * A.step });
    assault.lanes.push({ lines: [line(0), line(1), line(2), line(3), line(4)], moving: 0, setAt: 0, holdFor: 0, waited: false, done: false });
    assault.teams.push({ members: [a, b, c], lane: 0, echelon: 0, line: 0, since: 0 });
    const inner = assault as unknown as { time: number; step(li: number): void };
    sim.combat.damage(a, a.health + 5, null, 'torso');
    expect(a.downed).toBe(true);
    inner.time = A.aidWait * 0.5;
    inner.step(0);
    expect(assault.teams[0].line).toBe(0);
    expect(assault.stats.waits).toBe(1);
    // Поднят — пошли дальше.
    sim.combat.raise(a, a.maxHealth * 0.3);
    inner.step(0);
    expect(assault.teams[0].line).toBeGreaterThan(0);
    // Лежит, а ждать дольше нельзя — ось идёт.
    const at = assault.teams[0].line;
    sim.combat.damage(a, a.health + 5, null, 'torso');
    const lane = assault.lanes[0];
    lane.setAt = inner.time;
    lane.holdFor = 0;
    assault.teams[0].since = inner.time - A.boundMax - 1;
    inner.time += A.aidWait + 0.5;
    inner.step(0);
    expect(assault.teams[0].line).toBeGreaterThan(at);
  });
});
