import { describe, expect, test } from 'vitest';
import { combatLab } from './combatLab';
import { Tactician } from '../src/ai/Tactics';
import { Gunner } from '../src/ai/Gunner';
import { Mover } from '../src/ai/Mover';
import { CHARACTER } from '../src/config/entities';
import { CAREFUL } from '../src/config/careful';
import { lineOfSight } from '../src/world/visibility';
import { T } from '../src/world/tiles';
import type { Contact } from '../src/systems/Odds';
import type { Brain } from '../src/ai/Brain';
import type { AiContext } from '../src/ai/AiContext';
import type { Character } from '../src/entities/Character';

type Lab = ReturnType<typeof combatLab>;

/** Боец: спасает, дерётся (как мозги ВС, Легиона и повстанцев), иначе стоит. */
class FighterBrain implements Brain {
  readonly mover = new Mover(CHARACTER.walkSpeed);
  readonly gunner: Gunner;
  readonly tactics = new Tactician();
  readonly stateName = 'боец';
  /** Сколько тиков шёл к раненому, тащил или поднимал. */
  aided = 0;
  constructor(ctx: AiContext) {
    this.gunner = new Gunner(ctx.rng);
  }
  update(self: Character, ctx: AiContext, dt: number): void {
    const f = this.gunner.update(self, ctx, dt);
    if (this.tactics.rescue(self, ctx, this.gunner, this.mover, dt)) this.aided++;
    else if (!f || !this.tactics.fight(self, ctx, this.gunner, this.mover, dt)) this.mover.stop();
    this.mover.update(self, ctx, dt);
    this.gunner.look(self, ctx, dt);
  }
}

/** Свои (сторона 0 — Протекторат, 1 — повстанцы) только что видели этого врага там, где он стоит. */
function know(w: Lab, side: 0 | 1, foe: Character): void {
  (w.sim.ctx.odds.contacts(side) as Map<Character, Contact>).set(foe, { x: foe.x, y: foe.y, t: w.combat.now });
}

function arm(w: Lab, c: Character): FighterBrain {
  const b = new FighterBrain(w.sim.ctx);
  c.brain = b;
  c.maxHealth = c.health = 100;
  return b;
}

const lab = (careful = true) => combatLab({ careful, playerlike: true });

describe('осторожный бой', () => {
  test('обстановка: врагов больше — держится, намного больше — отходит, перевес — можно наступать', () => {
    const w = lab();
    const me = w.put('cp', 0, 0, 'mp7');
    arm(w, me);
    const foes = [0, 1, 2, 3, 4].map((k) => w.put('rebel', 300, -120 + k * 60, 'ak74'));
    const danger: number[] = [];
    for (const n of [1, 2, 5]) {
      for (const o of foes.slice(0, n)) o.maxHealth = o.health = 100;
      me.engagedUntil = w.combat.now + 5;
      (w.sim.ctx.odds.contacts(0) as Map<Character, Contact>).clear();
      for (let i = 0; i < 40; i++) {
        for (const o of foes.slice(0, n)) know(w, 0, o);
        me.engagedUntil = w.combat.now + 5;
        me.health = 100;
        w.sim.ctx.odds.update(1 / 60);
        (w.combat as unknown as { time: number }).time += 1 / 60;
      }
      danger.push(w.sim.ctx.odds.of(me)!.danger);
    }
    console.log(`опасность против 1/2/5: ${danger.join('/')}`);
    expect(danger[1]).toBeGreaterThanOrEqual(1);
    expect(danger[2]).toBe(2);
    // Четверо против одного — перевес.
    for (let k = 0; k < 3; k++) {
      const c = w.put('cp', -30 - k * 30, 30, 'mp7');
      c.maxHealth = c.health = 100;
    }
    (w.sim.ctx.odds.contacts(0) as Map<Character, Contact>).clear();
    for (let i = 0; i < 40; i++) {
      know(w, 0, foes[0]);
      me.engagedUntil = w.combat.now + 5;
      w.sim.ctx.odds.update(1 / 60);
      (w.combat as unknown as { time: number }).time += 1 / 60;
    }
    const s = w.sim.ctx.odds.of(me)!;
    expect(s.danger).toBe(0);
    expect(s.press).toBe(true);
    expect(s.mates).toBe(4);
  });

  test('один враг, даже намного сильнее, — не перевес: бьются в полную силу, вдвоём наступают; двое таких — держатся', () => {
    const w = lab();
    const me = w.put('cp', 0, 0, 'usp');
    arm(w, me);
    const foes = [0, 1].map((k) => w.put('rebel', 300, k * 60, 'ak74'));
    for (const o of foes) o.maxHealth = o.health = 1000;
    const look = (n: number) => {
      const O = w.sim.ctx.odds;
      (O.contacts(0) as Map<Character, Contact>).clear();
      for (let i = 0; i < 60; i++) {
        for (const o of foes.slice(0, n)) know(w, 0, o);
        me.engagedUntil = w.combat.now + 5;
        me.health = 100;
        O.update(1 / 60);
        (w.combat as unknown as { time: number }).time += 1 / 60;
      }
      const s = O.of(me)!;
      return { danger: s.danger, press: s.press, ratio: s.ratio };
    };
    const alone = look(1);
    expect(alone.ratio).toBeLessThan(CAREFUL.odds.lost);
    expect(alone.danger).toBe(0);
    expect(alone.press).toBe(false);
    expect(look(2).danger).toBe(2);
    const mate = w.put('cp', -40, 30, 'usp');
    mate.maxHealth = mate.health = 100;
    const pair = look(1);
    expect(pair.ratio).toBeLessThan(CAREFUL.odds.low);
    expect(pair.danger).toBe(0);
    expect(pair.press).toBe(true);
  });

  test('к лежащему под прострелом не бежит; врага не стало — идёт и поднимает; раньше бежал сразу', () => {
    const aided: number[] = [];
    for (const careful of [false, true]) {
      const w = lab(careful);
      const foe = w.put('rebel', 420, 0, 'ak74');
      foe.maxHealth = foe.health = 1e6;
      const down = w.put('cp', 120, 0, 'mp7');
      const me = w.put('cp', 0, 0, 'mp7');
      const b = arm(w, me);
      // Враг стоит и только виден — чтобы проверять решение, а не везение.
      w.combat.down(down, foe);
      for (let i = 0; i < 60 * 5; i++) {
        know(w, 0, foe);
        b.gunner.target = null;
        me.health = 100;
        w.sim.step();
      }
      aided.push(b.aided);
      if (!careful) continue;
      expect(w.sim.ctx.odds.stats.refused).toBeGreaterThan(0);
      expect(down.downed).toBe(true);
      // Враг лёг — путь свободен.
      w.combat.kill(foe, null, 'тест');
      const t = w.step(60 * 25, () => !down.downed);
      expect(t).toBeLessThan(60 * 25);
      expect(down.alive).toBe(true);
    }
    console.log(`бежал к раненому, тиков: раньше ${aided[0]}, осторожно ${aided[1]}`);
    expect(aided[0]).toBeGreaterThan(30);
    expect(aided[1]).toBe(0);
  });

  test('спасатель лёг — ловушка: следующий не идёт ни к раненому, ни к нему, пока не пройдёт время', () => {
    const w = lab();
    // Стрелок далеко и за стеной: его не видят — раньше к месту шли бы один за другим.
    const down = w.put('cp', 150, 0, 'mp7');
    const first = w.put('cp', 60, 0, 'mp7');
    const next = w.put('cp', 0, 60, 'mp7');
    const a = arm(w, first);
    w.combat.down(down, null);
    w.step(60 * 4, () => a.aided > 20);
    expect(a.aided).toBeGreaterThan(20);
    w.combat.damage(first, 100, null);
    expect(first.downed || !first.alive).toBe(true);
    const b = arm(w, next);
    const from = w.combat.now;
    w.step(60 * (CAREFUL.rescue.trap - 2));
    expect(b.aided).toBe(0);
    w.step(60 * 12, () => b.aided > 0);
    console.log(`второй пошёл через ${(w.combat.now - from).toFixed(1)} с`);
    expect(b.aided).toBeGreaterThan(0);
  });

  test('видел, откуда свалили своего, — туда под огонь не идёт, даже если стрелка не разглядел', () => {
    const w = lab();
    const foe = w.put('rebel', 440, 0, 'ak74');
    const down = w.put('cp', 150, 0, 'mp7');
    const me = w.put('cp', 0, 0, 'mp7');
    const b = arm(w, me);
    down.maxHealth = down.health = 100;
    w.combat.damage(down, 101, foe);
    expect(down.downed).toBe(true);
    expect(w.sim.ctx.odds.shotAt(down)?.by).toBe(foe);
    // Стрелка никто не видит (забыли), а выстрел помнят.
    for (let i = 0; i < 60 * (CAREFUL.rescue.line - 2); i++) {
      (w.sim.ctx.odds.contacts(0) as Map<Character, Contact>).clear();
      b.gunner.target = null;
      foe.x = foe.prevX = w.x0 + 440;
      foe.y = foe.prevY = w.y0;
      w.sim.step();
    }
    expect(b.aided).toBe(0);
  });

  test('поднятый и тут же снова сражённый — погиб; игрока и прежний бой это не касается', () => {
    const fate: boolean[] = [];
    for (const careful of [false, true]) {
      const w = lab(careful);
      const c = w.put('cp', 0, 0, 'mp7');
      const h = w.put('cp', 20, 0, 'mp7');
      c.maxHealth = c.health = 100;
      w.combat.down(c, null);
      expect(w.combat.startRevive(h, c)).toBe(true);
      w.step(60 * 20, () => !c.downed);
      expect(c.downed).toBe(false);
      c.health = 10;
      w.combat.damage(c, 11, null);
      fate.push(c.alive && c.downed);
      if (careful) expect(w.combat.secondFalls).toBe(1);
    }
    expect(fate).toEqual([true, false]);
  });

  test('прострелы: путь по улице, которую видит враг, дороже, за углом — нет; тыловой обходит её и потом', () => {
    const w = lab();
    w.tile(4, -6, 5, 2, T.WALL);
    const foe = w.put('rebel', 380, 0, 'ak74');
    const su = w.put('cp', -200, 0, 'mp7');
    const { nav, map } = w.sim;
    const anchor = (dx: number, dy: number) => nav.nearestWalkable(w.x0 + dx, w.y0 + dy, 1);
    const open = anchor(200, 0);
    const hid = anchor(60, -40);
    expect(lineOfSight(map, foe.x, foe.y, nav.worldX(open), nav.worldY(open))).toBe(true);
    expect(lineOfSight(map, foe.x, foe.y, nav.worldX(hid), nav.worldY(hid))).toBe(false);
    for (let i = 0; i < 30; i++) {
      know(w, 0, foe);
      w.sim.step();
    }
    const near = (a: number) => {
      const cost = w.sim.ctx.odds.pathCost(su)!;
      let top = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) top = Math.max(top, cost(a + dy * nav.w + dx));
      return top;
    };
    expect(near(open)).toBeGreaterThan(0);
    expect(near(hid)).toBe(0);
    // Повстанцам свои не мешают.
    expect(w.sim.ctx.odds.pathCost(foe)?.(open) ?? 0).toBe(0);
  });

  test('выключен — ничего не считает', () => {
    const w = lab(false);
    const c = w.put('cp', 0, 0, 'mp7');
    const foe = w.put('rebel', 200, 0, 'ak74');
    c.brain = new FighterBrain(w.sim.ctx);
    w.step(60);
    expect(w.sim.ctx.odds.of(c)).toBeNull();
    expect(w.sim.ctx.odds.pathCost(c)).toBeUndefined();
    expect(foe.alive).toBe(true);
  });
});
