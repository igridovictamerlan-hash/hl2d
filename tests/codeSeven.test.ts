import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { lineOfSight } from '../src/world/visibility';
import { createCharacter } from '../src/entities/factory';
import { spawnPopulation } from '../src/systems/Population';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { CODE7 } from '../src/config/codeSeven';
import type { Character } from '../src/entities/Character';

type Sim = ReturnType<typeof makeSim>;

function run(sim: Sim, seconds: number, until?: () => boolean): number {
  for (let t = 0; t < seconds * 60; t++) {
    sim.step();
    if (until?.()) return t / 60;
  }
  return seconds;
}

/** Город со стражей и жителями, операции ВС, погоня, поиск и «Код 7» включены. */
function city(code7 = true): Sim {
  const sim = makeSim(12346, { pursuit: true, search: true, codeSeven: code7 });
  sim.ctx.response!.enabled = true;
  spawnPopulation(sim.ctx, 24);
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  sim.war.command.paused = true;
  return sim;
}

/** Патрульный ВС в жилом квартале, рядом с которым есть другие свободные (их соберёт «Код 7»). */
function victimUnit(sim: Sim): Character {
  const free = sim.entities.list.filter((c) => c.alive && c.brain instanceof CpBrain && c.brain.canExitPost());
  const v = free.find((c) => {
    const z = sim.map.zoneAtWorld(c.x, c.y)?.kind;
    return (z === 'residential' || z === 'avenue' || z === 'plaza') && sim.war.inCity(c.x, c.y) && free.filter((o) => o !== c && Math.hypot(o.x - c.x, o.y - c.y) < CODE7.rally).length >= 2;
  });
  expect(v).toBeTruthy();
  return v!;
}

/** Игрок-повстанец с пистолетом в двух шагах от патрульного. */
function killerNear(sim: Sim, v: Character): Character {
  const a = sim.nav.nearestWalkable(v.x + 40, v.y, 3);
  const k = createCharacter(sim.entities, sim.ctx.rng, 'rebel', sim.nav.worldX(a), sim.nav.worldY(a), true);
  k.inventory.add('rebel_pistol', 1);
  k.weapon = 'rebel_pistol';
  k.mag = 12;
  return k;
}

describe('«Код 7»: убит ВС в городе', () => {
  test('сразу: жёлтый код, операция на игрока-убийцу с группой реагирования, квартал в кольцо, поиск, все рядом', { timeout: 120_000 }, () => {
    const sim = city();
    run(sim, 3);
    const v = victimUnit(sim);
    const k = killerNear(sim, v);
    expect(sim.war.code).toBe('green');
    sim.ctx.combat.kill(v, k);
    const C = sim.ctx.codeSeven!;
    expect(C.stats.down).toBe(1);
    expect(sim.war.code).toBe('yellow');
    expect(C.marked(k)).toBe(true);
    expect(k.hostile).toBe(true);
    expect(k.law.wanted).toBe(true);
    // Поиск с перекрытием от места.
    const op = sim.ctx.search!.of(k);
    expect(op).toBeTruthy();
    expect(op!.cordon).toBe(true);
    run(sim, 2);
    // Все свободные рядом — в деле: поиск, посты перекрытия, вызов к месту (раньше — трое по рации).
    const busy = op!.units.size + op!.posts.filter((p) => p.holder).length + C.stats.rallied;
    expect(busy).toBeGreaterThanOrEqual(3);
    // Операция ВС ведёт игрока (раньше — никогда), группа реагирования вызвана сразу.
    const R = sim.ctx.response!;
    const rop = R.opOf(k);
    expect(rop).toBeTruthy();
    expect(rop!.team).toBeTruthy();
    // Квартал: внимание на высшей ступени (проверки всех и посты; в жилом — комендантский час).
    run(sim, 2);
    expect(sim.ctx.escalation!.tierAt(v.x, v.y)).toBeGreaterThanOrEqual(2);
  });

  test('второе убийство рядом — та же тревога: метка и подмога, без нового объявления', { timeout: 120_000 }, () => {
    const sim = city();
    run(sim, 3);
    const v = victimUnit(sim);
    const k = killerNear(sim, v);
    sim.ctx.combat.kill(v, k);
    const v2 = sim.entities.list.find((c) => c !== v && c.alive && c.faction === 'cp' && Math.hypot(c.x - v.x, c.y - v.y) < CODE7.merge && sim.war.inCity(c.x, c.y))!;
    expect(v2).toBeTruthy();
    sim.ctx.combat.kill(v2, k);
    expect(sim.ctx.codeSeven!.stats.down).toBe(2);
    expect(sim.ctx.codeSeven!.stats.merged).toBe(1);
  });

  test('выключен — как раньше: на игрока операций нет', { timeout: 120_000 }, () => {
    const sim = city(false);
    run(sim, 3);
    const v = victimUnit(sim);
    const k = killerNear(sim, v);
    sim.ctx.combat.kill(v, k);
    run(sim, 2);
    // Жёлтый мог включиться и раньше — если ВС рядом увидел тело (WarSystem.scanCorpses); по биосигналу — нет.
    expect(sim.ctx.codeSeven!.stats.down).toBe(0);
    expect(sim.ctx.response!.opOf(k)).toBeNull();
  });

  test('убит ВС на КПП (фронт) — не «Код 7»', { timeout: 120_000 }, () => {
    const sim = city();
    run(sim, 3);
    const v = sim.entities.list.find((c) => c.alive && c.faction === 'cp' && sim.map.zoneAtWorld(c.x, c.y)?.kind === 'checkpoint')!;
    expect(v).toBeTruthy();
    const k = killerNear(sim, v);
    sim.ctx.combat.kill(v, k);
    expect(sim.ctx.codeSeven!.stats.down).toBe(0);
  });
});

/** Якорь не дальше 90 px от (x, y), откуда видно d: место рядом может оказаться за углом дома. */
function inSight(sim: Sim, x: number, y: number, d: Character): number {
  let best = sim.nav.nearestWalkable(x, y, 3);
  let bd = Infinity;
  for (const a of sim.nav.walkable) {
    const ax = sim.nav.worldX(a);
    const ay = sim.nav.worldY(a);
    const q = Math.hypot(ax - x, ay - y);
    if (q < bd && q < 90 && Math.hypot(ax - d.x, ay - d.y) > 30 && lineOfSight(sim.map, ax, ay, d.x, d.y)) {
      best = a;
      bd = q;
    }
  }
  return best;
}

/** ВС рядом с d (лицом к нему, по прямой) — второй, тот, кто будет смотреть. */
function watcherNear(sim: Sim, d: Character, dx = 60): Character {
  const a = inSight(sim, d.x + dx, d.y, d);
  const u = createCharacter(sim.entities, sim.ctx.rng, 'cp', sim.nav.worldX(a), sim.nav.worldY(a));
  u.brain = new CpBrain(u, sim.ctx);
  u.facing = Math.atan2(d.y - u.y, d.x - u.x);
  return u;
}

describe('«Код 7», этап Б: форма с убитого не спасает', () => {
  test('в форме погибшего — номер объявлен, ВС рядом узнаёт номер и раскрывает', { timeout: 120_000 }, () => {
    const sim = city();
    run(sim, 3);
    const v = victimUnit(sim);
    const k = killerNear(sim, v);
    sim.ctx.combat.kill(v, k);
    const corpse = sim.ctx.combat.corpses.find((c) => c.name === v.name)!;
    expect(corpse).toBeTruthy();
    sim.insurgency.dressAs(k, corpse);
    expect(k.disguised).toBe(true);
    expect(k.hostile).toBe(false);
    watcherNear(sim, k);
    run(sim, 10, () => !k.disguised);
    expect(k.disguised).toBe(false);
    expect(k.hostile).toBe(true);
    expect(sim.ctx.codeSeven!.stats.byNumber).toBeGreaterThanOrEqual(1);
    // Опознан — переодеться снова не выйдет.
    const corpse2 = { ...corpse, stripped: false };
    sim.insurgency.dressAs(k, corpse2);
    expect(k.disguised).toBe(false);
  });

  test('«свой» в крови: вопрос «номер?» — ушёл, не дослушав, — раскрыт', { timeout: 120_000 }, () => {
    const sim = city();
    run(sim, 3);
    const v = victimUnit(sim);
    const k = killerNear(sim, v);
    k.disguised = true;
    k.cover = { faction: 'cp', rank: v.rank, profession: null, name: null };
    k.bloodyUntil = sim.ctx.law.now + 100;
    watcherNear(sim, k);
    const I = CODE7.impostor;
    const chance = I.blood.chance;
    (I.blood as { chance: number }).chance = 1;
    try {
      run(sim, 3, () => sim.ctx.codeSeven!.stats.challenged > 0);
    } finally {
      (I.blood as { chance: number }).chance = chance;
    }
    expect(sim.ctx.codeSeven!.stats.challenged).toBe(1);
    // Уходит подальше, не дослушав.
    const far = sim.nav.nearestWalkable(k.x - I.challenge.leave - 60, k.y, 6);
    k.x = sim.nav.worldX(far);
    k.y = sim.nav.worldY(far);
    run(sim, 0.2);
    expect(sim.ctx.codeSeven!.stats.fled).toBe(1);
    expect(k.disguised).toBe(false);
    expect(k.hostile).toBe(true);
  });

  test('настоящий вопрос: дослушал и ответил — «проходи» (с шансом), не раскрыт', { timeout: 120_000 }, () => {
    const sim = city();
    run(sim, 3);
    const v = victimUnit(sim);
    const k = killerNear(sim, v);
    k.disguised = true;
    k.cover = { faction: 'cp', rank: v.rank, profession: null, name: null };
    k.bloodyUntil = sim.ctx.law.now + 100;
    watcherNear(sim, k);
    const I = CODE7.impostor;
    const [chance, reveal] = [I.blood.chance, I.challenge.reveal];
    (I.blood as { chance: number }).chance = 1;
    (I.challenge as { reveal: number }).reveal = 0;
    try {
      run(sim, I.challenge.time + 2, () => sim.ctx.codeSeven!.stats.passed > 0);
    } finally {
      (I.blood as { chance: number }).chance = chance;
      (I.challenge as { reveal: number }).reveal = reveal;
    }
    expect(sim.ctx.codeSeven!.stats.passed).toBe(1);
    expect(k.disguised).toBe(true);
  });
});

describe('«Код 7», этап В: не остановили — хуже', () => {
  test('второй убитый тем же — Легион на зачистку, третий — весь резерв; убийцу взяли — Легион домой', { timeout: 120_000 }, () => {
    const sim = city();
    run(sim, 3);
    const C = sim.ctx.codeSeven!;
    const v = victimUnit(sim);
    const k = killerNear(sim, v);
    // Держится под огнём, пока не возьмут (иначе зачистка кончится его гибелью раньше проверки).
    k.maxHealth = k.health = 1e6;
    const cps = () => sim.entities.list.filter((c) => c.alive && c.faction === 'cp' && c !== v && sim.war.inCity(c.x, c.y));
    sim.ctx.combat.kill(v, k);
    expect(C.hunt).toBeNull();
    sim.ctx.combat.kill(cps()[0], k);
    expect(C.hunt?.level).toBe(2);
    const reserve = sim.entities.list.filter((c) => c.alive && c.faction === 'ota').length;
    expect(C.hunt!.ota.size).toBe(Math.min(reserve, CODE7.ladder.ota[2]));
    sim.ctx.combat.kill(cps()[0], k);
    expect(C.hunt?.level).toBe(3);
    expect(C.stats.ladder).toBe(3);
    const legion = [...C.hunt!.ota];
    expect(legion.length).toBe(Math.min(reserve, CODE7.ladder.ota[3]));
    // Легион идёт к убийце и держит зачистку (смена кода и прочее её не обрывают).
    const d0 = Math.min(...legion.map((o) => Math.hypot(o.x - k.x, o.y - k.y)));
    // Стоящего «убийцу» стража через 5–10 с задерживает сама — смотрим первые секунды.
    run(sim, 4);
    expect(Math.min(...legion.map((o) => Math.hypot(o.x - k.x, o.y - k.y)))).toBeLessThan(d0);
    if (C.hunt) for (const o of legion) if (o.alive) expect((o.brain as unknown as { mode: string }).mode).toBe('hunt');
    // Взяли — отбой зачистки.
    if (k.law.phase !== 'cuffed' && k.law.phase !== 'entering' && k.law.phase !== 'jailed') sim.law.arrest(cps()[0], k, 'wanted');
    run(sim, 1);
    expect(C.hunt).toBeNull();
    for (const o of legion) if (o.alive) expect((o.brain as unknown as { mode: string }).mode).not.toBe('hunt');
  });
});

