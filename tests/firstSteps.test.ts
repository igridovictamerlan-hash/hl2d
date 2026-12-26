/** Первые шаги новичка (systems/FirstSteps.ts): порядок, метки, прогресс. */
import { describe, expect, test } from 'vitest';
import { FirstSteps, parseSteps, type StepsSave } from '../src/systems/FirstSteps';
import { FIRST_STEPS as F } from '../src/config/firstSteps';
import { spawnPopulation } from '../src/systems/Population';
import { createCharacter } from '../src/entities/factory';
import { makeGameSim } from './simHarness';

describe('первые шаги', () => {
  test('ведут от разговора до дома: метки на досках, адресате и доме; первая посылка — обычная', { timeout: 90_000 }, () => {
    const sim = makeGameSim(12345);
    const { ctx } = sim;
    spawnPopulation(ctx, 60);
    for (let i = 0; i < 60; i++) sim.step();
    const at = ctx.street.boards[0].stand;
    const p = createCharacter(sim.entities, ctx.rng, 'citizen', at.x, at.y, true);
    p.loyalty = -50; // неблагонадёжным чаще дают контрабанду
    ctx.housing.house(p, null);
    const saves: StepsSave[] = [];
    const steps = new FirstSteps(ctx);
    steps.onChange = (s) => saves.push(s);
    const tick = () => steps.update(p, F.every + 0.01);
    tick();
    expect(steps.view?.text).toBe(F.steps.talk.text);
    const npc = ctx.entities.list.find((c) => c.faction === 'citizen' && c.alive && !c.isPlayer && c.law.phase === 'none' && !c.asleep)!;
    ctx.relations.stats.talks++;
    expect(npc).toBeTruthy();
    tick();
    expect(saves.at(-1)?.done).toEqual(['talk']);
    // Окно раздачи закрыто — шаг с пайком ждёт, предлагается доска.
    ctx.economy.open = false;
    ctx.rations.enabled = false;
    tick();
    expect(steps.view?.text).toBe(F.steps.board.text);
    expect(steps.view?.at).toEqual(at);
    ctx.errands.take(p, ctx.street.boards[0]);
    expect(ctx.errands.active?.secret).toBe(false);
    tick();
    expect(steps.view?.text).toBe(F.steps.deliver.text);
    expect(steps.view?.how).toContain(ctx.errands.active!.name);
    const to = ctx.errands.active!.to.at;
    expect(steps.view?.at).toEqual(to);
    // Раздача открылась, пока несём, — посылку не бросаем.
    ctx.economy.open = true;
    tick();
    expect(steps.view?.text).toBe(F.steps.deliver.text);
    ctx.economy.open = false;
    Object.assign(p, { x: to.x, y: to.y });
    expect(ctx.errands.deliver(p)).toBeTruthy();
    tick();
    expect(steps.view?.text).toBe(F.steps.home.text);
    const home = ctx.housing.of(p)!;
    Object.assign(p, { x: home.at.x, y: home.at.y });
    tick();
    expect(steps.save.done).toEqual(['talk', 'board', 'deliver', 'home']);
    ctx.economy.hasBeenServed = () => true;
    tick();
    expect(steps.view?.text).toBe(F.done.text);
    expect(saves.at(-1)).toEqual({ done: [...F.order], off: true });
    steps.update(p, F.farewell + 1);
    expect(steps.view).toBeNull();
  });

  test('крестик скрывает, /шаги возвращает; чужие роли не видят; битое хранилище — с начала', { timeout: 60_000 }, () => {
    const sim = makeGameSim(12345);
    const p = createCharacter(sim.entities, sim.ctx.rng, 'citizen', 100, 100, true);
    const steps = new FirstSteps(sim.ctx, { done: ['talk'], off: false });
    steps.update(p, 1);
    expect(steps.view?.n).toBe(2);
    steps.close();
    steps.update(p, 1);
    expect(steps.view).toBeNull();
    expect(steps.save.off).toBe(true);
    steps.reopen();
    steps.update(p, 1);
    expect(steps.view?.n).toBe(2);
    p.faction = 'cp';
    steps.update(p, 1);
    expect(steps.view).toBeNull();
    expect(parseSteps('мусор')).toEqual({ done: [], off: false });
    expect(parseSteps('{"done":["home","чужое"],"off":false}')).toEqual({ done: ['home'], off: false });
  });
});
