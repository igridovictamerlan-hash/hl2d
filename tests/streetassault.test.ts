import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { spawnPopulation, poiWorld } from '../src/systems/Population';
import { RebelBrain } from '../src/ai/brains/RebelBrain';
import { WAR } from '../src/config/war';
import type { Character } from '../src/entities/Character';

/** Где мест не берут (как в systems/StreetAssault). */
const NO_GO = new Set(['checkpoint', 'outlands', 'wasteland', 'rebel_camp', 'nexus', 'cells', 'prison']);

describe('уличный штурм', () => {
  test('прорвавшиеся идут к Управе звеньями от угла к углу: оси, рубежи, перекаты эшелонов, врассыпную у стен', { timeout: 900_000 }, () => {
    const A = WAR.assault;
    const sim = makeSim(12345);
    spawnPopulation(sim.ctx, 20);
    for (let i = 0; i < 30 * 60; i++) sim.step();
    const cmd = sim.war.command;
    const fi = cmd.target;
    const f = sim.war.fronts[fi];
    f.retakeAt = Infinity;
    // Прорвались — гарнизон во дворах уже выбит (двор держит тот, кто в нём стоит).
    for (const c of [...sim.entities.list]) if ((c.faction === 'cp' || c.faction === 'ota') && sim.war.frontAt(c.x, c.y) === f) sim.combat.damage(c, 99999, null, null, true);
    sim.war.breach(f);
    cmd.launchOffensive(fi);
    const sa = sim.war.assault;
    const map = sim.map;
    const ts = map.tileSize;
    const gate = poiWorld(sim.ctx, 'nexus_gate')!;
    const stormers = () => [...sim.war.infiltrators].filter((c) => c.alive && c.fit && c.brain instanceof RebelBrain && c.brain.mode === 'storm');
    // Волна вышла в город — оси построены.
    let t = 0;
    while (!sa.lanes.length && t < 120 * 60) {
      sim.step();
      t++;
    }
    expect(sa.lanes.length).toBeGreaterThanOrEqual(1);
    for (const lane of sa.lanes) {
      expect(lane.lines.length).toBeGreaterThanOrEqual(3);
      // Рубежи — к Управе: последний у ворот, первый дальше от них.
      const last = lane.lines[lane.lines.length - 1];
      expect(Math.hypot(last.x - gate.x, last.y - gate.y)).toBeLessThanOrEqual(A.final + 1);
      expect(Math.hypot(lane.lines[0].x - gate.x, lane.lines[0].y - gate.y)).toBeGreaterThan(A.final + A.step);
    }
    const lead0 = sa.lanes.map(() => 0);
    const bounds0 = sa.stats.bounds;
    let samples = 0;
    let near = 0;
    let close = 0;
    let holders = 0;
    let corners = 0;
    let walled = 0;
    let people = 0;
    let gate0 = -1;
    let gate1 = -1;
    // Угол — как у мест штурма: не меньше A.minWalls сплошных тайлов в окне 4×4.
    const corner = (x: number, y: number) => {
      const tx = Math.floor(x / ts);
      const ty = Math.floor(y / ts);
      let n = 0;
      for (let oy = -2; oy <= 1; oy++) for (let ox = -2; ox <= 1; ox++) if (map.isSolid(tx + ox, ty + oy)) n++;
      return n >= A.minWalls;
    };
    const byWall = (c: Character) => {
      const tx = Math.floor(c.x / ts);
      const ty = Math.floor(c.y / ts);
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (map.isSolid(tx + dx, ty + dy)) n++;
      return n >= 2;
    };
    // Улица: 150 с — пока не дошли до последнего рубежа.
    for (let s = 0; s < 150 && !sa.done; s++) {
      for (let k = 0; k < 60; k++) sim.step();
      if (s % 2) continue;
      const list = stormers();
      if (!list.length) break;
      // Звенья — не больше teamSize; места — не на КПП и не в Управе; эшелоны оси идут по очереди.
      for (const team of sa.teams) {
        expect(team.members.length).toBeLessThanOrEqual(A.teamSize);
        const lane = sa.lanes[team.lane];
        for (const c of team.members) {
          const slot = sa.slotOf(c);
          if (!slot) continue;
          expect(NO_GO.has(map.zoneAtWorld(slot.spot.x, slot.spot.y)?.kind ?? '')).toBe(false);
          expect(slot.bounding).toBe(team.echelon === lane.moving);
          // Держащий рубеж и стоящий на месте — на углу ли.
          if (!slot.bounding && c.fit && Math.hypot(slot.spot.x - c.x, slot.spot.y - c.y) <= A.reach) {
            holders++;
            if (corner(slot.spot.x, slot.spot.y)) corners++;
          }
        }
      }
      let d = 0;
      for (const c of list) {
        near += list.filter((o) => o !== c && Math.hypot(o.x - c.x, o.y - c.y) < 60).length;
        close += list.filter((o) => o !== c && Math.hypot(o.x - c.x, o.y - c.y) < 30).length;
        if (byWall(c)) walled++;
        d += Math.hypot(c.x - gate.x, c.y - gate.y);
      }
      people += list.length;
      samples++;
      if (gate0 < 0) gate0 = d / list.length;
      gate1 = d / list.length;
      sa.lanes.forEach((_, i) => {
        for (const team of sa.teams) if (team.lane === i) lead0[i] = Math.max(lead0[i], team.line);
      });
    }
    const crowd = near / Math.max(1, people);
    const cover = walled / Math.max(1, people);
    const tight = close / Math.max(1, people);
    const cornered = corners / Math.max(1, holders);
    console.log(`уличный штурм: осей ${sa.lanes.length} (рубежей ${sa.lanes.map((l) => l.lines.length).join('/')}), перекатов ${sa.stats.bounds - bounds0} (тихих ${sa.stats.quiet}), передний рубеж ${lead0.join('/')}, своих ближе 60 px ${crowd.toFixed(2)}, ближе 30 px ${tight.toFixed(2)}, у стены ${cover.toFixed(2)}, держащих рубеж на углу ${cornered.toFixed(2)} (из ${holders}), до ворот ${Math.round(gate0)} → ${Math.round(gate1)}`);
    expect(samples).toBeGreaterThan(20);
    // Шли перекатами и продвинулись: не меньше 8 перекатов, передний рубеж хотя бы одной оси — не ближе пятого.
    expect(sa.stats.bounds - bounds0).toBeGreaterThanOrEqual(8);
    expect(Math.max(...lead0)).toBeGreaterThanOrEqual(5);
    expect(gate0 - gate1).toBeGreaterThan(600);
    // Держащие рубеж стоят за углами; не толпой — вплотную (ближе 30 px) к своим почти никто.
    expect(holders).toBeGreaterThan(100);
    expect(cornered).toBeGreaterThan(0.6);
    expect(tight).toBeLessThan(0.6);
  });
});
