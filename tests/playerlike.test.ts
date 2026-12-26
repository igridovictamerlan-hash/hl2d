import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { equipKit, poiWorld } from '../src/systems/Population';
import { CHARACTER } from '../src/config/entities';
import { PLAYERLIKE } from '../src/config/playerlike';
import { T } from '../src/world/tiles';
import { Gunner } from '../src/ai/Gunner';
import { Mover } from '../src/ai/Mover';
import { Tactician } from '../src/ai/Tactics';
import { skillOf, styleOf } from '../src/ai/Footwork';
import { lineOfSight } from '../src/world/visibility';
import type { Brain } from '../src/ai/Brain';
import type { AiContext } from '../src/ai/AiContext';
import type { Character } from '../src/entities/Character';

/** Боец: только бой (Tactician.fight), как его зовут мозги ВС, Легиона и повстанцев. */
class FightBrain implements Brain {
  readonly mover = new Mover(CHARACTER.walkSpeed);
  readonly gunner: Gunner;
  readonly tactics = new Tactician();
  readonly stateName = 'бой';
  constructor(ctx: AiContext) {
    this.gunner = new Gunner(ctx.rng);
  }
  update(self: Character, ctx: AiContext, dt: number): void {
    const f = this.gunner.update(self, ctx, dt);
    if (!f || !this.tactics.fight(self, ctx, this.gunner, this.mover, dt)) this.mover.stop();
    this.mover.update(self, ctx, dt);
    this.gunner.look(self, ctx, dt);
  }
}

/**
 * Пустая мощёная площадка 44×30 тайлов посреди города; враг-мишень без мозга — справа. wall — стена с краем: сверху
 * до середины (боец за ней прячется, снизу — выглядывает).
 */
function setup(playerlike: boolean, wall: boolean) {
  const sim = makeSim(12345, { features: { weight: true, tempo: true, impact: true, teamwork: true, aiCombat: true, playerlike } });
  sim.war.command.paused = true;
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  const p = poiWorld(sim.ctx, 'plaza_center')!;
  const { map, nav } = sim;
  const ts = map.tileSize;
  const cx = Math.floor(p.x / ts);
  const cy = Math.floor(p.y / ts);
  for (let dy = -15; dy <= 15; dy++) for (let dx = -22; dx <= 22; dx++) map.tiles[(cy + dy) * map.width + cx + dx] = T.STREET;
  if (wall) for (let dy = -6; dy <= 0; dy++) for (let dx = -3; dx <= -2; dx++) map.tiles[(cy + dy) * map.width + cx + dx] = T.WALL;
  nav.refresh(cx - 23, cy - 16, cx + 23, cy + 16);
  const at = (dx: number, dy: number) => ({ x: (cx + dx + 0.5) * ts, y: (cy + dy + 0.5) * ts });
  const put = (faction: 'cp' | 'rebel', dx: number, dy: number, kit: string, fights: boolean): Character => {
    const a = at(dx, dy);
    const c = createCharacter(sim.entities, sim.ctx.rng, faction, a.x, a.y);
    equipKit(c, kit, sim.ctx);
    c.brain = fights ? new FightBrain(sim.ctx) : null;
    if (faction === 'rebel') c.hostile = true;
    c.maxHealth = c.health = 1e6;
    sim.entities.rebuildHash();
    return c;
  };
  return { sim, put, at, ts };
}

type World = ReturnType<typeof setup>;
const brain = (c: Character) => c.brain as FightBrain;
const sees = (w: World, a: Character, b: Character) => lineOfSight(w.sim.map, a.x, a.y, b.x, b.y);

/** Считать врага только что увиденным там, где он стоит. */
function spot(w: World, c: Character, foe: Character): void {
  const g = brain(c).gunner;
  g.target = foe;
  g.lastSeenAt.x = foe.x;
  g.lastSeenAt.y = foe.y;
  g.lastSeenAt.t = w.sim.combat.now;
}

describe('живой бой', () => {
  test('за углом не сидит: выходит ненадолго, стреляет и уходит обратно, и так раз за разом', () => {
    const w = setup(true, true);
    const c = w.put('cp', -5, -3, 'cp_su', true);
    const foe = w.put('rebel', 8, -3, 'rebel_soldier', false);
    spot(w, c, foe);
    let outs = 0;
    let out = false;
    let outFor = 0;
    let longest = 0;
    const from = w.sim.combat.shotsFired;
    for (let i = 0; i < 60 * 25; i++) {
      w.sim.step();
      foe.x = foe.prevX = w.at(8, -3).x;
      foe.y = foe.prevY = w.at(8, -3).y;
      const s = sees(w, c, foe);
      if (s && !out) outs++;
      outFor = s ? outFor + 1 / 60 : 0;
      longest = Math.max(longest, outFor);
      out = s;
    }
    const shots = w.sim.combat.shotsFired - from;
    console.log(`вышел ${outs} раз, дольше всего на виду ${longest.toFixed(1)} с, выстрелов ${shots}`);
    expect(outs).toBeGreaterThanOrEqual(3);
    expect(longest).toBeLessThan(4);
    expect(shots).toBeGreaterThan(5);
  });

  test('без укрытия под прицелом — стрейф, а не столбом; без живого боя — стоит', () => {
    const still: number[] = [];
    for (const on of [false, true]) {
      const w = setup(on, false);
      const c = w.put('cp', -6, 0, 'cp_su', true);
      const foe = w.put('rebel', 4, 0, 'rebel_soldier', false);
      spot(w, c, foe);
      let n = 0;
      let quiet = 0;
      for (let i = 0; i < 60 * 8; i++) {
        const { x, y } = c;
        w.sim.step();
        if (i < 60) continue;
        n++;
        if (Math.hypot(c.x - x, c.y - y) * 60 < 12) quiet++;
      }
      still.push(quiet / n);
    }
    console.log(`стоит на месте: раньше ${(still[0] * 100) | 0} %, живой бой ${(still[1] * 100) | 0} %`);
    expect(still[0]).toBeGreaterThan(0.8);
    expect(still[1]).toBeLessThan(0.35);
  });

  test('сломлен, а враг на виду — отходит, отстреливаясь, а не бежит спиной', () => {
    const fast: number[] = [];
    const shots: number[] = [];
    for (const on of [false, true]) {
      const w = setup(on, true);
      const c = w.put('cp', 2, 6, 'cp', true);
      const foe = w.put('rebel', 12, 6, 'rebel_soldier', false);
      c.facing = 0;
      spot(w, c, foe);
      const from = w.sim.combat.shotsFired;
      let top = 0;
      for (let i = 0; i < 60 * 3; i++) {
        c.morale = 0;
        c.moraleState = 2;
        w.sim.step();
        if (sees(w, c, foe) && i > 20) top = Math.max(top, c.moveSpeed);
      }
      fast.push(top);
      shots.push(w.sim.combat.shotsFired - from);
    }
    console.log(`отход на виду: скорость ${fast.map((v) => v | 0).join(' → ')} px/с, выстрелов ${shots.join(' → ')}`);
    expect(shots[0]).toBe(0);
    expect(shots[1]).toBeGreaterThan(0);
  });

  test('враг ушёл за стену — идёт проверить место, где его видели; на посту — нет', () => {
    // Идёт он или сперва держит угол — решает случай (подходит на 140–250 px из 283): без поста — лучшая из четырёх попыток.
    let free = Infinity;
    for (const [post, k] of [[false, 0], [false, 1], [false, 2], [false, 3], [true, 0]] as const) {
      const w = setup(true, true);
      for (let i = 0; i < k; i++) w.sim.ctx.rng.next();
      const c = w.put('cp', 6, 10, 'cp_su', true);
      const foe = w.put('rebel', -8, -3, 'rebel_soldier', false);
      const g = brain(c).gunner;
      g.target = foe;
      const seen = w.at(-6, -3);
      g.lastSeenAt.x = seen.x;
      g.lastSeenAt.y = seen.y;
      g.lastSeenAt.t = w.sim.combat.now - 2;
      const home = { x: c.x, y: c.y };
      if (post) {
        const f = brain(c).tactics.fight.bind(brain(c).tactics);
        brain(c).tactics.fight = (self, ctx, gun, mover, dt) => f(self, ctx, gun, mover, dt, home, 20);
      }
      const d0 = Math.hypot(seen.x - c.x, seen.y - c.y);
      let best = d0;
      for (let i = 0; i < 60 * 12; i++) {
        w.sim.step();
        best = Math.min(best, Math.hypot(seen.x - c.x, seen.y - c.y));
      }
      console.log(`${post ? 'пост' : 'свободен'}: было ${d0 | 0} px до места контакта, подошёл на ${best | 0}`);
      if (post) expect(best).toBeGreaterThan(d0 - 40);
      else free = Math.min(free, best / d0);
    }
    expect(free).toBeLessThan(0.7);
  });

  test('выучка и стиль: Легион быстрее новобранца, стили у бойцов разные, а у одного — всегда тот же', () => {
    const w = setup(true, false);
    const su = w.put('cp', 0, 0, 'cp_su', false);
    const ota = createCharacter(w.sim.entities, w.sim.ctx.rng, 'ota', su.x + 60, su.y);
    const green = w.put('rebel', 4, 4, 'rebel_soldier', false);
    green.profession = 'rebel_recruit';
    expect(skillOf(ota)).toBe(PLAYERLIKE.skill.ota);
    expect(skillOf(ota)).toBeGreaterThan(skillOf(green) + 0.3);
    const styles = new Set<string>();
    for (let i = 0; i < 24; i++) {
      const c = createCharacter(w.sim.entities, w.sim.ctx.rng, 'cp', su.x, su.y);
      expect(styleOf(c)).toBe(styleOf(c));
      styles.add(styleOf(c).name);
    }
    expect(styles.size).toBe(PLAYERLIKE.styles.length);
  });
});
