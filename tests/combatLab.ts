import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { equipKit, poiWorld } from '../src/systems/Population';
import { AMMO_ITEM, WEAPONS, type WeaponId } from '../src/config/items';
import { T } from '../src/world/tiles';
import type { WorldFeatures } from '../src/core/World';
import type { Character } from '../src/entities/Character';

/**
 * Полигон для тестов боя: пустая мощёная площадка 60×30 тайлов посреди города, без прохожих и войны; всё, что есть в игре,
 * включено (over — что поменять). Пули летят точно туда, куда целились (exact), — проверяется приём, а не везение.
 */
export function combatLab(over: Partial<WorldFeatures> = {}, exact = true, seed = 12345) {
  const sim = makeSim(seed, {
    features: { weight: true, tempo: true, impact: true, teamwork: true, aiCombat: true, playerlike: true, hitbox: true, dash: true, ballistics: true, barrel: true, fieldcraft: true, ...over },
  });
  sim.war.command.paused = true;
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  const p = poiWorld(sim.ctx, 'plaza_center')!;
  const { map, nav, combat } = sim;
  const ts = map.tileSize;
  const cx = Math.floor(p.x / ts);
  const cy = Math.floor(p.y / ts);
  const tile = (dx0: number, dy0: number, dx1: number, dy1: number, t: number) => {
    for (let dy = dy0; dy <= dy1; dy++) for (let dx = dx0; dx <= dx1; dx++) map.tiles[(cy + dy) * map.width + cx + dx] = t;
    nav.refresh(cx - 31, cy - 16, cx + 31, cy + 16);
  };
  tile(-30, -15, 30, 15, T.STREET);
  for (const c of [...sim.entities.list]) if (!c.isPlayer && Math.abs(c.x - cx * ts) < 32 * ts && Math.abs(c.y - cy * ts) < 17 * ts) sim.entities.remove(c);
  sim.entities.rebuildHash();
  if (exact) (combat as unknown as { spreadOf: () => number }).spreadOf = () => 0;
  /** Боец посреди площадки (px от середины) со стволами guns (первый — в руках, все заряжены, запас 5 магазинов). */
  const put = (faction: 'cp' | 'rebel', dx: number, dy: number, ...guns: WeaponId[]): Character => {
    const c = createCharacter(sim.entities, sim.ctx.rng, faction, cx * ts + dx, cy * ts + dy);
    equipKit(c, faction === 'cp' ? 'cp_patrol' : 'rebel_soldier', sim.ctx);
    c.brain = null;
    c.maxHealth = c.health = 1e6;
    if (guns.length) {
      for (const id of combat.weaponsOf(c)) c.inventory.remove(id, c.inventory.count(id));
      c.mags = {};
      c.weapon = null;
      for (const id of [...guns].reverse()) {
        c.inventory.add(id, 1);
        const ammo = WEAPONS[id].ammo;
        if (ammo) c.inventory.add(AMMO_ITEM[ammo], WEAPONS[id].magazine * 6);
        combat.equip(c, id);
      }
      c.nextShot = 0;
    }
    sim.entities.rebuildHash();
    return c;
  };
  const step = (n: number, each?: (i: number) => boolean | void) => {
    for (let i = 0; i < n; i++) {
      sim.step();
      if (each?.(i)) return i;
    }
    return n;
  };
  return { sim, combat, put, step, tile, ts, x0: cx * ts, y0: cy * ts };
}
