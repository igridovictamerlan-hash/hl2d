import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { spawnPopulation, equipKit, poiWorld } from '../src/systems/Population';
import { createCharacter } from '../src/entities/factory';
import { PostBrain } from '../src/ai/brains/PostBrain';
import { AirborneBrain } from '../src/ai/brains/AirborneBrain';
import { roleLabel } from '../src/entities/EntityRenderer';
import { AIRLIFT } from '../src/config/airlift';
import { ZONE_NAMES } from '../src/config/names';
import { CP_UNIT } from '../src/config/factions';

/**
 * Десант с ГЭС (systems/Airlift.ts, docs/war.md «Десант с ГЭС»): красный код держится 4–5 мин, Управа не взята — в речной
 * порт на вертолётах садятся 6 легионеров и 25 спецназовцев (временные: повязка, «десант» в подписи, не в штате, не
 * возрождаются), бегут к Управе и охотятся на прорвавшихся; отбой красного — садятся в борта и улетают.
 */
describe('десант с ГЭС', () => {
  test('площадки — в речном порту, свободны, разнесены, у каждой дверь на проходе', () => {
    for (const seed of [12345, 7919, 6]) {
      const sim = makeSim(seed);
      const pads = sim.ctx.airlift.pads(4);
      expect(pads.length).toBe(4);
      const ts = sim.map.tileSize;
      for (const p of pads) {
        expect(sim.map.zoneAtWorld(p.p.x, p.p.y)?.name).toBe(ZONE_NAMES.port);
        expect(sim.map.isSolid(Math.floor(p.p.x / ts), Math.floor(p.p.y / ts))).toBe(false);
        expect(sim.nav.nearestWalkable(p.door.x, p.door.y, 0)).toBeGreaterThanOrEqual(0);
        for (const o of pads) if (o !== p) expect(Math.hypot(o.p.x - p.p.x, o.p.y - p.p.y)).toBeGreaterThanOrEqual(AIRLIFT.pad.spacing * ts - 1);
      }
    }
  });

  test('красный код держится — десант: высадка в порту, бег к Управе, бой; отбой — посадка и отлёт', { timeout: 240_000 }, () => {
    const sim = makeSim(12346, { features: { airlift: true } });
    spawnPopulation(sim.ctx, 20);
    sim.war.command.paused = true;
    sim.insurgency.paused = true;
    const A = sim.ctx.airlift;
    const gate = poiWorld(sim.ctx, 'nexus_gate')!;
    // Прорвавшийся с автоматом стоит в паре сотен px от ворот Управы — «Надзор» его знает.
    const at = sim.nav.nearestWalkable(gate.x + 260, gate.y + 120, 8);
    const rebel = createCharacter(sim.entities, sim.ctx.rng, 'rebel', sim.nav.worldX(at), sim.nav.worldY(at));
    equipKit(rebel, 'rebel_soldier', sim.ctx);
    rebel.brain = new PostBrain({ x: rebel.x, y: rebel.y }, 0);
    sim.war.infiltrators.add(rebel);
    sim.war.lastKnown.set(rebel, { x: rebel.x, y: rebel.y });
    const admin = sim.entities.list.find((c) => c.faction === 'admin')!;
    expect(sim.war.setCode('red', admin)).toBeNull();
    sim.step();
    // Вызов — через 4–5 мин красного кода.
    const wait = A.due - A.now;
    expect(wait).toBeGreaterThanOrEqual(AIRLIFT.after[0] - 1);
    expect(wait).toBeLessThanOrEqual(AIRLIFT.after[1]);
    expect(A.callNow()).toBe(true);
    const staff = sim.staffing.slots.length;
    // Где каждый вышел из борта.
    const outAt = new Map<unknown, string | undefined>();
    for (let t = 0; t < 90 * 60 && A.phase !== 'deployed'; t++) {
      sim.step();
      for (const c of A.troops) if (!outAt.has(c)) outAt.set(c, sim.map.zoneAtWorld(c.x, c.y)?.name);
    }
    expect(A.phase).toBe('deployed');
    const troops = [...A.troops];
    expect(troops.length).toBe(AIRLIFT.legion + AIRLIFT.swat);
    expect(troops.filter((c) => c.faction === 'ota').length).toBe(AIRLIFT.legion);
    const swat = troops.filter((c) => c.faction === 'cp');
    expect(swat.length).toBe(AIRLIFT.swat);
    for (const c of troops) {
      expect(c.temp).toBe(true);
      expect(c.role).toBeNull();
      expect(c.weapon).not.toBeNull();
      expect(c.brain).toBeInstanceOf(AirborneBrain);
      expect(roleLabel(c)).toContain(AIRLIFT.label);
      // Высадились в порту.
      expect(outAt.get(c)).toBe(ZONE_NAMES.port);
    }
    for (const c of swat) expect(c.rank).toBe(CP_UNIT.su3);
    // Не в штате, не в резерве Легиона ГЭС.
    expect(sim.staffing.slots.length).toBe(staff);
    expect(sim.staffing.slots.some((s) => s.holder && s.holder.temp)).toBe(false);
    expect(sim.war.ota.some((c) => c.temp)).toBe(false);
    // Бегут к Управе (первого прорвавшегося, скорее всего, уже застрелила стража Управы — тогда держат Управу).
    const far0 = troops.reduce((s, c) => s + Math.hypot(c.x - gate.x, c.y - gate.y), 0) / troops.length;
    for (let t = 0; t < 120 * 60; t++) sim.step();
    const alive = troops.filter((c) => c.alive);
    const far1 = alive.reduce((s, c) => s + Math.hypot(c.x - gate.x, c.y - gate.y), 0) / Math.max(1, alive.length);
    const near = alive.filter((c) => Math.hypot(c.x - gate.x, c.y - gate.y) < 400).length;
    console.log(`десант: до Управы в среднем ${Math.round(far0)} → ${Math.round(far1)} px, у ворот ${near}/${alive.length}, первый прорвавшийся ${rebel.alive ? 'жив' : 'убит'}`);
    expect(far1).toBeLessThan(far0 * 0.25);
    expect(near).toBeGreaterThan(alive.length * 0.6);
    // Новый прорвавшийся по наводке «Надзора» — десант идёт на него (охота) и убивает.
    // Подальше от стражи Управы (в 520 px её пули иногда успевали раньше десанта — охоты не было).
    const at2 = sim.nav.nearestWalkable(gate.x - 950, gate.y + 250, 12);
    const rebel2 = createCharacter(sim.entities, sim.ctx.rng, 'rebel', sim.nav.worldX(at2), sim.nav.worldY(at2));
    equipKit(rebel2, 'rebel_soldier', sim.ctx);
    rebel2.brain = new PostBrain({ x: rebel2.x, y: rebel2.y }, 0);
    sim.war.infiltrators.add(rebel2);
    sim.war.lastKnown.set(rebel2, { x: rebel2.x, y: rebel2.y });
    // Сколько десантников пошли на охоту — наибольшее за первые 20 с, пока он на ногах.
    let hunting = 0;
    for (let k = 0; k < 20 * 60 && rebel2.alive && !rebel2.downed; k++) {
      sim.step();
      if (k % 30 === 0) hunting = Math.max(hunting, troops.filter((c) => c.alive && (c.brain as AirborneBrain).mode === 'hunt').length);
    }
    let t = 0;
    for (; t < 180 * 60 && rebel2.alive && !rebel2.downed; t++) sim.step();
    console.log(`охота: на прорвавшегося пошли ${hunting}, ${rebel2.alive ? 'ранен и лежит' : 'убит'} через ${Math.round(t / 60)} с (${rebel2.lastAttacker?.temp ? 'десантом' : 'не десантом'}); первый — ${rebel.alive ? (rebel.downed ? 'лежит' : 'на ногах') : 'убит'}`);
    expect(hunting).toBeGreaterThan(alive.length * 0.5);
    // Обезврежен: убит или лежит раненым (раненого на земле десант не охотит — Airlift.assign).
    expect(!rebel2.alive || rebel2.downed).toBe(true);
    // Отбой красного — все на посадку и улетают; не возрождаются.
    const pending = sim.roster.pending();
    const staffed = sim.entities.list.filter((c) => c.alive && c.role);
    expect(sim.war.setCode('green', admin)).toBeNull();
    for (t = 0; t < 400 * 60 && A.phase !== 'idle'; t++) sim.step();
    console.log(`отлёт за ${Math.round(t / 60)} с: ${JSON.stringify(A.stats)}`);
    expect(A.phase).toBe('idle');
    expect(sim.entities.list.some((c) => c.temp)).toBe(false);
    expect(A.stats.boarded + A.stats.left + A.stats.lost).toBe(troops.length);
    expect(A.stats.boarded).toBeGreaterThan(troops.length / 2);
    // В очередь возрождения — только погибшие штатные (у десанта роли нет).
    expect(sim.roster.pending()).toBeLessThanOrEqual(pending + staffed.filter((c) => !c.alive).length);
  });

  test('красный код сняли раньше вызова — десанта нет; выключен — тоже нет', { timeout: 60_000 }, () => {
    const sim = makeSim(12346, { features: { airlift: true } });
    spawnPopulation(sim.ctx, 10);
    const admin = sim.entities.list.find((c) => c.faction === 'admin')!;
    sim.war.setCode('red', admin);
    for (let t = 0; t < 30 * 60; t++) sim.step();
    sim.war.setCode('green', admin);
    for (let t = 0; t < 10 * 60; t++) sim.step();
    expect(sim.ctx.airlift.due).toBe(-1);
    expect(sim.ctx.airlift.stats.calls).toBe(0);
    const off = makeSim(12346);
    expect(off.ctx.airlift.enabled).toBe(false);
  });

  test('к сроку прорвавшихся нет — вызов ждёт; ворвались позже — десант летит', { timeout: 60_000 }, () => {
    const sim = makeSim(12346, { features: { airlift: true } });
    spawnPopulation(sim.ctx, 10);
    sim.insurgency.paused = true;
    const A = sim.ctx.airlift;
    const admin = sim.entities.list.find((c) => c.faction === 'admin')!;
    sim.war.setCode('red', admin);
    sim.step();
    sim.war.infiltrators.clear();
    // Срок вызова — сейчас (а не через 4–5 мин красного кода).
    (A as unknown as { callAt: number }).callAt = A.now;
    for (let t = 0; t < 2 * 60; t++) sim.step();
    expect(A.stats.calls).toBe(0);
    expect(A.phase).toBe('idle');
    expect(A.due).toBeGreaterThan(A.now);
    // Ворвался повстанец — на следующей проверке вызов.
    const gate = poiWorld(sim.ctx, 'nexus_gate')!;
    const at = sim.nav.nearestWalkable(gate.x - 950, gate.y + 250, 12);
    const rebel = createCharacter(sim.entities, sim.ctx.rng, 'rebel', sim.nav.worldX(at), sim.nav.worldY(at));
    equipKit(rebel, 'rebel_soldier', sim.ctx);
    rebel.brain = new PostBrain({ x: rebel.x, y: rebel.y }, 0);
    sim.war.infiltrators.add(rebel);
    for (let t = 0; t < (AIRLIFT.recheck + 1) * 60 && A.stats.calls === 0; t++) sim.step();
    expect(A.stats.calls).toBe(1);
    expect(A.phase).toBe('flying');
  });
});
