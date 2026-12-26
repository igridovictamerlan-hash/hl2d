import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { spawnPopulation } from '../src/systems/Population';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { CASEWORK } from '../src/config/casework';
import { serialOf } from '../src/systems/Casework';
import type { Character } from '../src/entities/Character';
import type { Case } from '../src/systems/Suspects';

type Sim = ReturnType<typeof makeSim>;

function run(sim: Sim, seconds: number, until?: () => boolean): void {
  for (let t = 0; t < seconds * 60; t++) {
    sim.step();
    if (until?.()) return;
  }
}

function city(): Sim {
  // Только следствие: другие системы (участки, поиск, «Код 7») забирают юнитов — сюжет теста о следствии.
  const sim = makeSim(12345, { casework: true, pursuit: false, search: false, codeSeven: false, gangAid: false, beats: false, suspicion: false, informants: false, underworld: false, surveillance: false });
  spawnPopulation(sim.ctx, 24);
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  sim.war.command.paused = true;
  run(sim, 1);
  return sim;
}

/** Житель с жильём на улице жилого квартала (будет убийцей): с пистолетом в руках. */
function shooter(sim: Sim): Character {
  const k = sim.entities.list.find((c) => c.alive && c.faction === 'citizen' && c.gang < 0 && c.brain instanceof CitizenBrain && sim.ctx.housing?.of(c) && sim.war.inCity(c.x, c.y))!;
  expect(k).toBeTruthy();
  k.inventory.add('rebel_pistol', 1);
  k.weapon = 'rebel_pistol';
  k.mag = 12;
  return k;
}

/** Убийство на глазах у системы: дело заведено, следователь осмотрел место (улики найдены). */
function murder(sim: Sim, k: Character): { v: Character; cs: Case } {
  const v = createCharacter(sim.entities, sim.ctx.rng, 'citizen', k.x + 40, k.y);
  v.brain = new CitizenBrain(v, sim.ctx);
  sim.ctx.combat.kill(v, k);
  run(sim, 0.5);
  const cs = sim.ctx.suspects.cases.find((c) => c.actor === k)!;
  expect(cs).toBeTruthy();
  const corpse = sim.ctx.combat.corpses.find((c) => c.name === v.name)!;
  const cp = createCharacter(sim.entities, sim.ctx.rng, 'cp', corpse.x + 30, corpse.y);
  cp.brain = new CpBrain(cp, sim.ctx);
  const find = CASEWORK.evidence.find;
  (CASEWORK.evidence as { find: number }).find = 1;
  try {
    sim.ctx.suspects.forensic(corpse, cp);
  } finally {
    (CASEWORK.evidence as { find: number }).find = find;
  }
  expect(cs.known).toBe(true);
  return { v, cs };
}

describe('следствие по уликам', () => {
  test('гильзы на месте — почерк ствола; при проверке ствол убийцы совпадает — обвинён (баллистика)', { timeout: 60_000 }, () => {
    const sim = city();
    const k = shooter(sim);
    const { cs } = murder(sim, k);
    const f = sim.ctx.casework!.files.get(cs)!;
    const casing = f.evidence.find((e) => e.kind === 'casing')!;
    expect(casing).toBeTruthy();
    expect(casing.found).toBe(true);
    expect(casing.serial).toBe(serialOf(k, 'rebel_pistol'));
    expect(sim.ctx.casework!.charge(k)).toBe('murder');
    expect(cs.closed).toBe(true);
    expect(sim.ctx.casework!.stats.wrongful).toBe(0);
  });

  test('взяли за другое — убийство не стирается; сел как установленный убийца — дело закрыто', { timeout: 60_000 }, () => {
    const sim = city();
    const k = shooter(sim);
    const { cs } = murder(sim, k);
    cs.named = false;
    k.law.wanted = false;
    k.law.wantedFor = undefined;
    const cp = createCharacter(sim.entities, sim.ctx.rng, 'cp', k.x + 20, k.y);
    // Задержали за неподчинение и отпустили (камер нет) — дело открыто; отсидел за бег — тоже.
    sim.law.arrest(cp, k, 'resisting');
    expect(cs.closed).toBe(false);
    sim.law.releaseNoCell(cp, k);
    expect(k.law.phase).toBe('none');
    k.law.reason = 'resisting';
    sim.ctx.suspects.close(k);
    expect(cs.closed).toBe(false);
    // Личность установлена — камера закрывает дело.
    sim.ctx.suspects.identify(cs, cp, 'тест');
    sim.ctx.suspects.close(k);
    expect(cs.closed).toBe(true);
  });

  test('невиновный с таким же стволом — другой почерк: без других улик свободен', { timeout: 60_000 }, () => {
    const sim = city();
    const k = shooter(sim);
    const { cs } = murder(sim, k);
    const other = createCharacter(sim.entities, sim.ctx.rng, 'citizen', k.x + 600, k.y);
    other.inventory.add('rebel_pistol', 1);
    expect(sim.ctx.casework!.charge(other)).toBeNull();
    expect(cs.closed).toBe(false);
    expect(cs.cleared.has(other.pid)).toBe(true);
  });

  test('оговор: невиновного назвали, и он был рядом без алиби — посадят (ошибка следствия)', { timeout: 60_000 }, () => {
    const sim = city();
    const k = shooter(sim);
    const { cs } = murder(sim, k);
    const f = sim.ctx.casework!.files.get(cs)!;
    const innocent = createCharacter(sim.entities, sim.ctx.rng, 'citizen', k.x + 600, k.y);
    f.board.push({ c: innocent, score: 4.5, named: true, near: true, motive: false, sim: 0, alibi: false });
    expect(sim.ctx.casework!.charge(innocent)).toBe('murder');
    expect(sim.ctx.casework!.stats.wrongful).toBe(1);
    expect(cs.closed).toBe(true);
  });

  test('алиби: во время убийства был далеко, и его там видели', { timeout: 60_000 }, () => {
    const sim = city();
    const k = shooter(sim);
    // Свидетель алиби: стоят вдвоём далеко от места.
    const far = createCharacter(sim.entities, sim.ctx.rng, 'citizen', k.x + 900, k.y);
    createCharacter(sim.entities, sim.ctx.rng, 'citizen', far.x + 30, far.y);
    run(sim, CASEWORK.presence.every + 1);
    const { cs } = murder(sim, k);
    expect(sim.ctx.casework!.alibi(far, cs)).toBe(true);
    expect(sim.ctx.casework!.alibi(k, cs)).toBe(false);
  });

  test('выезд по адресу: главный подозреваемый дома — «пройдёмте», допрос', { timeout: 180_000 }, () => {
    const sim = city();
    const k = shooter(sim);
    const { cs } = murder(sim, k);
    // Свидетель назвал по имени — главный на доске.
    cs.named = true;
    const home = sim.ctx.housing!.of(k)!;
    const a = sim.nav.nearestWalkable(home.at.x, home.at.y, 3);
    k.x = sim.nav.worldX(a);
    k.y = sim.nav.worldY(a);
    k.brain = { mover: (k.brain as CitizenBrain).mover, stateName: 'stub', update() {} };
    // ВС у тела мог остановить его за ствол в руках — сюжет про выезд: ствол спрятан, проверки нет.
    sim.law.clear(k);
    k.weapon = null;
    k.hostile = false;
    const f = sim.ctx.casework!.files.get(cs)!;
    (sim.ctx.casework as unknown as { think(f: unknown): void }).think(f);
    f.board.unshift({ c: k, score: 5, named: true, near: true, motive: false, sim: 0, alibi: false });
    // Запас: посланного может отвлечь погоня по дороге — адрес передают другому, а он идёт через полгорода.
    run(sim, CASEWORK.visit.delay + 200, () => k.law.phase !== 'none');
    expect(sim.ctx.casework!.stats.visits).toBeGreaterThanOrEqual(1);
    expect(['ordered', 'checking', 'cuffed', 'entering', 'fleeing']).toContain(k.law.phase);
  });
});
