import { afterEach, describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { equipKit, poiWorld } from '../src/systems/Population';
import { spawnRole } from '../src/systems/Roster';
import { CP_UNIT } from '../src/config/factions';
import { CHARACTER } from '../src/config/entities';
import { TEAMWORK } from '../src/config/teamwork';
import { TACTICS } from '../src/config/tactics';
import { WAR } from '../src/config/war';
import { T } from '../src/world/tiles';
import { lineOfSight } from '../src/world/visibility';
import { Tactician, blockToward } from '../src/ai/Tactics';
import { askCover } from '../src/ai/Teamwork';
import { Gunner } from '../src/ai/Gunner';
import { Mover } from '../src/ai/Mover';
import { SurrenderBrain } from '../src/ai/brains/SurrenderBrain';
import { RebelBrain } from '../src/ai/brains/RebelBrain';
import type { Brain } from '../src/ai/Brain';
import type { AiContext } from '../src/ai/AiContext';
import type { Character } from '../src/entities/Character';
import type { Vec2 } from '../src/core/math';

type Sim = ReturnType<typeof makeSim>;

/** Боец для опытов: Gunner + Tactician, как у бойца арены, без колонны и походов. */
class FightBrain implements Brain {
  readonly mover = new Mover(CHARACTER.walkSpeed);
  readonly gunner: Gunner;
  readonly tactics = new Tactician();
  readonly stateName = 'опыт';
  /** Пост: бой на поводке поста (как гарнизон КПП). */
  post: Vec2 | null = null;
  constructor(ctx: AiContext) {
    this.gunner = new Gunner(ctx.rng);
  }
  update(self: Character, ctx: AiContext, dt: number): void {
    const fighting = this.gunner.update(self, ctx, dt);
    if (fighting && this.gunner.target) {
      if (!this.tactics.fight(self, ctx, this.gunner, this.mover, dt, this.post, this.post ? TACTICS.postLeash : TACTICS.leash)) this.mover.stop();
    } else if (this.tactics.mode !== 'none' && self.moraleState !== 2) this.tactics.reset(self);
    this.mover.update(self, ctx, dt);
    if (!this.gunner.look(self, ctx, dt)) this.tactics.face(self, dt);
  }
}

/** Мир с весом, темпом, попаданиями и ИИ отряда (или без отряда); война и подполье на паузе. */
function setup(teamwork = true) {
  const sim = makeSim(12345, { features: { weight: true, tempo: true, impact: true, teamwork } });
  sim.war.command.paused = true;
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  const p = poiWorld(sim.ctx, 'plaza_center')!;
  const put = (faction: 'cp' | 'rebel' | 'ota' | 'citizen', dx: number, dy: number, kit: string, brain: 'none' | 'fight' = 'none'): Character => {
    const a = sim.nav.nearestWalkable(p.x + dx, p.y + dy, 4);
    const c = createCharacter(sim.entities, sim.ctx.rng, faction, sim.nav.worldX(a), sim.nav.worldY(a));
    equipKit(c, kit, sim.ctx);
    c.brain = brain === 'fight' ? new FightBrain(sim.ctx) : null;
    if (faction === 'rebel' || faction === 'citizen') c.hostile = true;
    sim.entities.rebuildHash();
    return c;
  };
  return { sim, p, put };
}

function run(sim: Sim, seconds: number, until?: () => boolean): number {
  const steps = Math.round(seconds * 60);
  for (let i = 0; i < steps; i++) {
    sim.step();
    if (until && i % 6 === 0 && until()) return i / 60;
  }
  return seconds;
}

/** Временная подмена чисел TEAMWORK (сбрасывается после теста). */
const restore: (() => void)[] = [];
function tweak<T extends object>(o: T, patch: Partial<Record<keyof T, number>>): void {
  const rw = o as Record<string, unknown>;
  const old = Object.fromEntries(Object.keys(patch).map((k) => [k, rw[k]]));
  Object.assign(rw, patch);
  restore.push(() => Object.assign(rw, old));
}
afterEach(() => {
  while (restore.length) restore.pop()!();
});

/** Что сказал (функцией: после speech = null TypeScript считает поле пустым и дальше). */
const said = (c: Character) => c.speech?.text;
const linesOf = (side: 'combine' | 'rebel', kind: keyof (typeof TEAMWORK)['lines']['combine']) => TEAMWORK.lines[side][kind] as readonly string[];

describe('ИИ отряда: мораль', () => {
  test('ранение и гибель своего на глазах — мораль ниже (командир — сильнее), враг упал — выше; Легион не дрогнет', () => {
    const { sim, put } = setup();
    const a = put('rebel', 0, 0, 'rebel');
    const b = put('rebel', 40, 0, 'rebel');
    const e = put('cp', -150, 0, 'cp');
    const o = put('ota', -150, 30, 'ota');
    sim.combat.applyHit(a, 'm4a4', 'torso', e);
    expect(a.fit).toBe(true);
    const grit = sim.ctx.morale.gritOf(a);
    expect(a.morale).toBeCloseTo(1 - TEAMWORK.morale.hurt * (a.hurtPower / a.maxHealth) * grit, 6);
    expect(b.morale).toBe(1);
    sim.combat.applyHit(o, 'ak74', 'torso', a);
    expect(o.morale).toBe(1);
    // Свой упал на глазах: b — ниже; враг e видел, как упал повстанец, — выше.
    e.morale = 0.5;
    a.health = 1;
    sim.combat.applyHit(a, 'm4a4', 'torso', e);
    expect(a.downed).toBe(true);
    const afterDown = 1 - TEAMWORK.morale.allyDown * sim.ctx.morale.gritOf(b);
    expect(b.morale).toBeCloseTo(afterDown, 6);
    expect(e.morale).toBeCloseTo(0.5 + TEAMWORK.morale.enemyDown, 6);
    // Добили лежащего — второй потери нет.
    sim.combat.kill(a, e);
    expect(b.morale).toBeCloseTo(afterDown, 6);
    // Глава восстания упал — по своим бьёт сильнее.
    const lead = put('rebel', 0, 30, 'rebel');
    lead.profession = 'rebel_leader';
    const c = put('rebel', 40, 30, 'rebel');
    lead.health = 1;
    sim.combat.applyHit(lead, 'm4a4', 'torso', e);
    expect(1 - c.morale).toBeCloseTo(TEAMWORK.morale.allyDown * TEAMWORK.morale.leader * sim.ctx.morale.gritOf(c), 6);
  });

  test('в тишине мораль возвращается, со своими рядом — быстрее; надлом и слом — с запасом и с репликами', () => {
    const { sim, put } = setup();
    const a = put('cp', 0, 0, 'cp');
    const b = put('cp', 30, 0, 'cp');
    a.morale = b.morale = 0.7;
    a.lastHurt = b.lastHurt = sim.combat.now;
    run(sim, TEAMWORK.morale.calm + 2);
    expect(a.morale).toBeGreaterThan(0.7);
    expect(a.morale).toBeLessThan(1);
    // Надлом: ниже shaken — «Отхожу!»; выше shaken, но ниже steady — всё ещё надломлен; выше steady — в строю.
    const m = sim.ctx.morale;
    a.lastHurt = sim.combat.now;
    a.speech = null;
    a.morale = TEAMWORK.morale.shaken - 0.05;
    m.update(1 / 60);
    expect(a.moraleState).toBe(1);
    expect(linesOf('combine', 'fallback')).toContain(said(a));
    a.morale = (TEAMWORK.morale.shaken + TEAMWORK.morale.steady) / 2;
    m.update(1 / 60);
    expect(a.moraleState).toBe(1);
    a.morale = TEAMWORK.morale.steady + 0.01;
    m.update(1 / 60);
    expect(a.moraleState).toBe(0);
    // Слом (ВС не сдаётся) — «Отходим!»; собрался — «Собрался».
    a.speech = null;
    a.morale = TEAMWORK.morale.broken - 0.05;
    m.update(1 / 60);
    expect(a.moraleState).toBe(2);
    expect(linesOf('combine', 'flee')).toContain(said(a));
    a.speech = null;
    a.morale = TEAMWORK.morale.rally + 0.01;
    m.update(1 / 60);
    expect(a.moraleState).toBe(1);
    expect(linesOf('combine', 'rally')).toContain(said(a));
    expect(m.stats.broken).toBe(1);
    expect(m.stats.rallied).toBe(1);
  });

  test('сломленный бежит туда, где враг его не видит', { timeout: 60_000 }, () => {
    const { sim, put } = setup();
    const c = put('cp', 0, 0, 'cp', 'fight');
    const e = put('rebel', 160, 0, 'rebel');
    e.maxHealth = e.health = 1e5;
    c.facing = 0;
    run(sim, 2, () => (c.brain as FightBrain).gunner.target === e);
    expect((c.brain as FightBrain).gunner.target).toBe(e);
    const d0 = Math.hypot(e.x - c.x, e.y - c.y);
    c.morale = 0.05;
    c.lastHurt = sim.combat.now;
    run(sim, 6, () => !lineOfSight(sim.map, e.x, e.y, c.x, c.y));
    expect(c.moraleState).toBe(2);
    expect((c.brain as FightBrain).tactics.mode).toBe('rout');
    const hidden = !lineOfSight(sim.map, e.x, e.y, c.x, c.y);
    expect(hidden || Math.hypot(e.x - c.x, e.y - c.y) > d0 + 60).toBe(true);
  });
});

describe('ИИ отряда: пост и штурм КПП', () => {
  test('на посту мораль тает вдвое медленнее, сломленный не бежит, а вжимается в укрытие у поста', { timeout: 60_000 }, () => {
    const { sim, put } = setup();
    const c = put('cp', 0, 0, 'cp', 'fight');
    const post = { x: c.x, y: c.y };
    (c.brain as FightBrain).post = post;
    const e = put('rebel', 160, 0, 'rebel');
    e.maxHealth = e.health = 1e5;
    c.facing = 0;
    const tac = (c.brain as FightBrain).tactics;
    run(sim, 2, () => tac.onPost);
    expect(tac.onPost).toBe(true);
    const m0 = c.morale;
    sim.combat.applyHit(c, 'm4a4', 'torso', e);
    expect(m0 - c.morale).toBeCloseTo(TEAMWORK.morale.hurt * (c.hurtPower / c.maxHealth) * sim.ctx.morale.gritOf(c) * TEAMWORK.morale.post, 6);
    c.health = c.maxHealth;
    c.morale = 0.05;
    c.lastHurt = sim.combat.now;
    for (let i = 0; i < 6 * 60; i++) {
      sim.step();
      expect(tac.mode).not.toBe('rout');
    }
    expect(c.moraleState).toBe(2);
    expect(Math.hypot(c.x - post.x, c.y - post.y)).toBeLessThan(TACTICS.postLeash * 1.5 + 24);
  });

  test('сломленные штурмующие отходят на точку сбора — капт без них отбит; без ИИ отряда штурмуют дальше', () => {
    for (const teamwork of [true, false]) {
      const sim = makeSim(12345, { features: { weight: true, tempo: true, impact: true, teamwork } });
      const f = sim.war.fronts[0];
      f.nextCaptureAt = 0;
      sim.war.command.paused = true;
      const held = f.held;
      const rs: Character[] = [];
      for (let k = 0; k < WAR.capture.minAttackers; k++) {
        const a = f.outlands[k * 3];
        const r = createCharacter(sim.entities, sim.ctx.rng, 'rebel', sim.nav.worldX(a), sim.nav.worldY(a));
        equipKit(r, 'rebel_raider', sim.ctx);
        r.brain = new RebelBrain(r, sim.ctx, 0, Infinity);
        f.squad.push(r);
        rs.push(r);
      }
      sim.step();
      expect(f.capture).not.toBeNull();
      expect(rs.every((r) => (r.brain as RebelBrain).mode === 'capture')).toBe(true);
      for (const r of rs) {
        r.morale = 0.05;
        r.moraleState = 2;
      }
      sim.step();
      const modes = rs.map((r) => (r.brain as RebelBrain).mode);
      if (!teamwork) {
        expect(modes.every((m) => m === 'capture')).toBe(true);
        continue;
      }
      // Отходят за пределы точки — на сбор фронта (docs/war.md «Ритм фронта»), не в лагерь: придя в себя, вернутся.
      expect(modes.every((m) => m === 'gather')).toBe(true);
      for (let t = 0; t < 4 * 60 && f.capture; t++) {
        for (const r of rs) {
          r.morale = 0.05;
          r.moraleState = 2;
        }
        sim.step();
      }
      expect(f.capture).toBeNull();
      expect(f.held).toBe(held);
    }
  });
});

describe('ИИ отряда: сдача', () => {
  test('повстанец в плен не сдаётся: сломлен в двух шагах от ВС — бежит со стволом в руках', () => {
    tweak(TEAMWORK.surrender, { chance: 1 });
    const { sim, put } = setup();
    const r = put('rebel', 0, 0, 'rebel', 'fight');
    put('cp', -90, 0, 'cp');
    sim.entities.rebuildHash();
    r.morale = 0.05;
    r.health = r.maxHealth * 0.3;
    r.lastHurt = sim.combat.now;
    r.engagedUntil = sim.combat.now + 5;
    sim.ctx.morale.update(1 / 60);
    sim.ctx.morale.update(1 / 60);
    expect(r.moraleState).toBe(2);
    expect(r.surrendering).toBe(false);
    expect(r.weapon).not.toBeNull();
    expect(r.brain).toBeInstanceOf(FightBrain);
    expect(sim.ctx.morale.stats).toMatchObject({ surrendered: 0, fled: 1 });
  });

  test('сломленный напавший житель рядом с ВС сдаётся: ствол убран, руки вверх, не цель; патрульный задерживает', { timeout: 60_000 }, () => {
    tweak(TEAMWORK.surrender, { chance: 1 });
    const { sim, p, put } = setup();
    const cp = spawnRole(sim.ctx, { kind: 'patrol', faction: 'cp', profession: null, division: null, rank: CP_UNIT.pcu3, kit: 'cp' }, { x: p.x - 90, y: p.y })!;
    const r = put('citizen', 30, 0, 'rebel', 'fight');
    expect(r.weapon).not.toBeNull();
    sim.entities.rebuildHash();
    r.morale = 0.05;
    r.lastHurt = sim.combat.now;
    r.engagedUntil = sim.combat.now + 5;
    sim.ctx.morale.update(1 / 60);
    sim.ctx.morale.update(1 / 60);
    expect(r.surrendering).toBe(true);
    expect(r.brain).toBeInstanceOf(SurrenderBrain);
    expect(r.weapon).toBeNull();
    expect(r.law.surrendered).toBe(true);
    expect(sim.combat.threat(cp, r)).toBe(false);
    run(sim, 0.5);
    expect(r.task).toBe('hands');
    run(sim, 20, () => r.law.phase === 'cuffed');
    expect(r.law.phase).toBe('cuffed');
    expect(r.law.handler).toBe(cp);
    expect(r.surrendering).toBe(false);
    expect(sim.ctx.morale.stats.taken).toBe(1);
    // Арест сохранил прежний мозг, а не мозг сдавшегося.
    expect(r.law.savedBrain).toBeInstanceOf(FightBrain);
  });

  test('сдавшегося никто не берёт — опускает руки и уходит; ВС и вне города не сдаются', () => {
    tweak(TEAMWORK.surrender, { chance: 1 });
    const { sim, put } = setup();
    const r = put('citizen', 0, 0, 'rebel', 'fight');
    const cp = put('cp', -100, 0, 'cp');
    sim.entities.rebuildHash();
    r.morale = 0.05;
    r.lastHurt = sim.combat.now;
    sim.ctx.morale.update(1 / 60);
    sim.ctx.morale.update(1 / 60);
    expect(r.surrendering).toBe(true);
    const saved = (r.brain as SurrenderBrain).saved;
    // Силовик ушёл далеко.
    cp.x = cp.prevX = r.x + 3000;
    sim.entities.rebuildHash();
    run(sim, TEAMWORK.surrender.slip + 1.5);
    expect(r.surrendering).toBe(false);
    expect(r.brain).toBe(saved);
    expect(r.moraleState).toBeGreaterThan(0);
    expect(sim.ctx.morale.stats.slipped).toBe(1);
    // ВС сломлен рядом с повстанцем — бежит, не сдаётся.
    const c = put('cp', 0, 40, 'cp', 'fight');
    put('rebel', 120, 40, 'rebel');
    sim.entities.rebuildHash();
    c.morale = 0.05;
    c.lastHurt = sim.combat.now;
    sim.ctx.morale.update(1 / 60);
    sim.ctx.morale.update(1 / 60);
    expect(c.moraleState).toBe(2);
    expect(c.surrendering).toBe(false);
  });
});

describe('ИИ отряда: обход и команды', () => {
  test('враг засел за блоком — один обходит с фланга («Обхожу…»), второй прикрывает; с фланга блок не мешает', { timeout: 60_000 }, () => {
    const { sim, p, put } = setup();
    const ts = sim.map.tileSize;
    // Длинная стенка из бетонных блоков у самой цели поперёк линии огня (короткую бойцы обходят обычным поиском укрытия).
    const tx = Math.floor((p.x + 100) / ts);
    const ty = Math.floor(p.y / ts);
    for (let dy = -5; dy <= 5; dy++) sim.map.tiles[(ty + dy) * sim.map.width + tx] = T.BARRIER;
    const t = put('rebel', 0, 0, 'rebel');
    t.maxHealth = t.health = 1e6;
    // Цель держится у блока (пули её толкают — возвращаем) и отстреливается (видна).
    const pin = () => {
      t.x = t.prevX = (tx + 1) * ts + 12;
      t.y = t.prevY = (ty + 0.5) * ts;
      t.vx = t.vy = 0;
      t.lastFired = sim.combat.now;
      t.health = t.maxHealth;
    };
    pin();
    const a = put('cp', -120, -24, 'cp_su', 'fight');
    const b = put('cp', -120, 24, 'cp_su', 'fight');
    a.facing = b.facing = 0;
    expect(blockToward(sim.ctx, t.x, t.y, a.x, a.y)).toBe(true);
    const tac = (c: Character) => (c.brain as FightBrain).tactics;
    let flanker: Character | null = null;
    let line = '';
    for (let i = 0; i < 60 * 20; i++) {
      pin();
      sim.step();
      if (!flanker) {
        flanker = [a, b].find((c) => tac(c).mode === 'flank') ?? null;
        if (flanker) {
          line = flanker.speech?.text ?? '';
          // Обходит один.
          expect([a, b].filter((c) => tac(c).mode === 'flank').length).toBe(1);
        }
      } else if (tac(flanker).mode !== 'flank') break;
    }
    expect(flanker).not.toBeNull();
    expect(sim.ctx.morale.stats.flanks).toBeGreaterThanOrEqual(1);
    expect([...linesOf('combine', 'flankL'), ...linesOf('combine', 'flankR')]).toContain(line);
    // Добежал: оттуда цель видна, и её блок не на линии огня.
    const f = flanker!;
    expect(['flanked', 'hold']).toContain(tac(f).mode);
    expect(lineOfSight(sim.map, f.x, f.y, t.x, t.y)).toBe(true);
    expect(blockToward(sim.ctx, t.x, t.y, f.x, f.y)).toBe(false);
  });

  test('«Прикройте!»: свой в бою прикрывает огнём; перезарядка видимого врага — «давим!»', () => {
    const { sim, put } = setup();
    const a = put('rebel', 0, 0, 'rebel', 'fight');
    const b = put('rebel', 30, 0, 'rebel', 'fight');
    sim.entities.rebuildHash();
    const tb = (b.brain as FightBrain).tactics;
    // Не в бою — не откликается.
    expect(askCover(a, sim.ctx, { x: a.x - 200, y: a.y }, 2)).toBe(0);
    tb.mode = 'hold';
    b.speech = null;
    expect(askCover(a, sim.ctx, { x: a.x - 200, y: a.y }, 2)).toBe(1);
    expect(linesOf('rebel', 'covering')).toContain(said(b));
    tb.mode = 'none';
  });
});

describe('ИИ отряда выключен — как раньше', () => {
  test('без части мира teamwork мораль не меняется, не бегут и не сдаются', () => {
    const { sim, put } = setup(false);
    const a = put('rebel', 0, 0, 'rebel');
    const b = put('rebel', 40, 0, 'rebel');
    const e = put('cp', -150, 0, 'cp');
    sim.combat.applyHit(a, 'm4a4', 'torso', e);
    a.health = 1;
    sim.combat.applyHit(a, 'm4a4', 'torso', e);
    expect(a.downed).toBe(true);
    b.suppress = 1;
    run(sim, 2);
    expect(b.morale).toBe(1);
    expect(b.moraleState).toBe(0);
    expect(sim.ctx.morale.stats).toMatchObject({ shaken: 0, broken: 0, surrendered: 0, flanks: 0 });
  });
});
