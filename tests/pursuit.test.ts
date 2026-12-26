import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { Mover } from '../src/ai/Mover';
import { Memory } from '../src/systems/Memory';
import { PURSUIT } from '../src/config/pursuit';
import { LAW } from '../src/config/law';
import { lineOfSight } from '../src/world/visibility';
import type { Character } from '../src/entities/Character';
import type { Brain } from '../src/ai/Brain';

type Sim = ReturnType<typeof makeSim>;

function run(sim: Sim, seconds: number, until?: () => boolean, each?: () => void): number {
  for (let t = 0; t < seconds * 60; t++) {
    sim.step();
    each?.();
    if (until?.()) return t / 60;
  }
  return seconds;
}

/** Две точки на улице жилого квартала в прямой видимости на расстоянии d. */
function pairInSight(sim: Sim, d: number): [number, number] {
  const { nav, map, ctx } = sim;
  for (let k = 0; k < 5000; k++) {
    const a = ctx.rng.pick(nav.walkable);
    if (map.zoneAtTile(nav.ax(a) + 1, nav.ay(a) + 1)?.kind !== 'residential') continue;
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const n = Math.round(d / nav.ts);
      const bx = nav.ax(a) + dx * n;
      const by = nav.ay(a) + dy * n;
      if (!nav.isWalkable(bx, by)) continue;
      const b = by * nav.w + bx;
      if (lineOfSight(map, nav.worldX(a), nav.worldY(a), nav.worldX(b), nav.worldY(b))) return [a, b];
    }
  }
  throw new Error('нет пары точек');
}

/** Место на том же уровне в [min, max] px от p, откуда не видно ни одной из точек see. */
function hiddenSpot(sim: Sim, p: { x: number; y: number }, min: number, max: number, see: { x: number; y: number }[]): { x: number; y: number } {
  const { nav, map } = sim;
  const lvl = map.levelAt(p.x, p.y);
  for (const a of nav.walkable) {
    const x = nav.worldX(a);
    const y = nav.worldY(a);
    const d = Math.hypot(x - p.x, y - p.y);
    if (d < min || d > max || map.levelAt(x, y) !== lvl) continue;
    if (see.some((q) => lineOfSight(map, q.x, q.y, x, y))) continue;
    return { x, y };
  }
  throw new Error('нет укромного места');
}

/** Неподвижный «беглец»: мозг ничего не делает (проверяем, куда идёт преследователь). */
function frozen(): Brain {
  return { mover: new Mover(0), stateName: 'stub', update() {} };
}

/** ВС с мозгом в точке якоря a. */
function cpAt(sim: Sim, a: number): { c: Character; b: CpBrain } {
  const c = createCharacter(sim.entities, sim.ctx.rng, 'cp', sim.nav.worldX(a), sim.nav.worldY(a));
  const b = new CpBrain(c, sim.ctx);
  c.brain = b;
  return { c, b };
}

/** Начать погоню: юнит b гонится за t. */
function startChase(sim: Sim, b: CpBrain, t: Character): void {
  b.engage(t, 'running');
  if (t.law.phase !== 'fleeing') sim.law.startFlee(t);
  b.fsm.change('chase');
}

describe('память наблюдений', () => {
  test('кого видел, где и куда шёл; упреждение; сведения сети; забыть', () => {
    const sim = makeSim(12345);
    const a = createCharacter(sim.entities, sim.ctx.rng, 'cp', 100, 100);
    const t = createCharacter(sim.entities, sim.ctx.rng, 'citizen', 200, 100);
    t.vx = 100;
    t.vy = 0;
    const m = new Memory();
    const s = m.see(a, t, 10);
    expect(m.lastSeen(a, t)).toBe(s);
    expect(s.x).toBe(200);
    // Через 1 с при 50 px/с — на 50 px дальше по ходу, не больше max.
    expect(Memory.project(s, 11, 50, 200).x).toBeCloseTo(250);
    expect(Memory.project(s, 20, 50, 120).x).toBeCloseTo(320);
    // Слышал — направление прежнее (видел недавно).
    const h = m.see(a, t, 11, true);
    expect(h.heard).toBe(true);
    expect(h.vx).toBe(100);
    m.report(t, s);
    expect(m.intelOf(t)?.x).toBe(200);
    m.forget(t);
    expect(m.lastSeen(a, t)).toBeNull();
    expect(m.intelOf(t)).toBeNull();
  });
});

describe('погоня по-настоящему', () => {
  test('потерял из виду — идёт к последней точке, а не к настоящему месту беглеца; искал — «потерял», розыск', { timeout: 60_000 }, () => {
    // Без поиска (systems/Search): проверяем собственное прочёсывание юнита после «потерял».
    const sim = makeSim(12345, { pursuit: true, search: false });
    const [a, b] = pairInSight(sim, 96);
    const { c: cp, b: brain } = cpAt(sim, a);
    const t = createCharacter(sim.entities, sim.ctx.rng, 'citizen', sim.nav.worldX(b), sim.nav.worldY(b));
    t.brain = frozen();
    t.law.wanted = false;
    startChase(sim, brain, t);
    run(sim, 0.5);
    expect(sim.ctx.memory!.lastSeen(cp, t)).toBeTruthy();
    // Беглец «исчез» за стенами далеко: юнит этого не знает.
    const S = { x: t.x, y: t.y };
    const T = hiddenSpot(sim, S, 600, 900, [S, { x: cp.x, y: cp.y }]);
    t.x = T.x;
    t.y = T.y;
    t.vx = t.vy = 0;
    let minS = Infinity;
    let minT = Infinity;
    run(sim, PURSUIT.searchTime + 20, () => t.law.phase !== 'fleeing', () => {
      minS = Math.min(minS, Math.hypot(cp.x - S.x, cp.y - S.y));
      minT = Math.min(minT, Math.hypot(cp.x - T.x, cp.y - T.y));
    });
    expect(minS).toBeLessThan(60);
    expect(minT).toBeGreaterThan(250);
    expect(t.law.phase).toBe('none');
    expect(t.law.wanted).toBe(true);
    expect(sim.ctx.pursuit!.stats.lost).toBe(1);
    expect(sim.ctx.pursuit!.stats.probes).toBeGreaterThan(0);
    // После «потерял» — прочёсывает вокруг последней точки.
    expect(brain.call?.x).toBeCloseTo(sim.ctx.memory!.lastSeen(cp, t)!.x);
  });

  test('рация ведёт перехват по последнему докладу, а не по беглецу', { timeout: 60_000 }, () => {
    const sim = makeSim(12345, { pursuit: true });
    const [a, b] = pairInSight(sim, 96);
    const { c: cp, b: brain } = cpAt(sim, a);
    const t = createCharacter(sim.entities, sim.ctx.rng, 'citizen', sim.nav.worldX(b), sim.nav.worldY(b));
    t.brain = frozen();
    startChase(sim, brain, t);
    run(sim, 0.5);
    const intel = sim.ctx.memory!.intelOf(t)!;
    expect(intel).toBeTruthy();
    const T = hiddenSpot(sim, intel, 600, 900, [intel, { x: cp.x, y: cp.y }]);
    t.x = T.x;
    t.y = T.y;
    const p = sim.ctx.pursuit!.interceptPoint(t)!;
    expect(Math.hypot(p.x - intel.x, p.y - intel.y)).toBeLessThan(PURSUIT.ahead + 1);
    expect(Math.hypot(p.x - T.x, p.y - T.y)).toBeGreaterThan(300);
  });

  test('свободный патрульный, увидевший беглеца, подхватывает погоню', { timeout: 60_000 }, () => {
    const sim = makeSim(12345, { pursuit: true });
    // Улица: первый юнит — с одного конца, второй — с другого, беглец посередине.
    const [a, z] = pairInSight(sim, 224);
    const nav = sim.nav;
    const { b: brain } = cpAt(sim, a);
    const mid = nav.nearestWalkable((nav.worldX(a) + nav.worldX(z)) / 2, (nav.worldY(a) + nav.worldY(z)) / 2, 2);
    const t = createCharacter(sim.entities, sim.ctx.rng, 'citizen', nav.worldX(mid), nav.worldY(mid));
    t.brain = frozen();
    const c2: Character | null = cpAt(sim, z).c;
    expect(lineOfSight(sim.map, c2.x, c2.y, t.x, t.y)).toBe(true);
    c2!.facing = Math.atan2(t.y - c2!.y, t.x - c2!.x);
    startChase(sim, brain, t);
    const b2 = c2!.brain as CpBrain;
    let joined = false;
    // Догнали — задержан (тем, кто добежал первым).
    run(sim, 15, () => t.law.phase !== 'fleeing', () => (joined ||= b2.fsm.current === 'pursue' && b2.target === t));
    expect(sim.ctx.pursuit!.stats.assists).toBeGreaterThanOrEqual(1);
    expect(joined).toBe(true);
    expect(['cuffed', 'entering', 'jailed']).toContain(t.law.phase);
  });

  test('беглец, которого не видят, переходит на шаг и уходит в укрытие', { timeout: 60_000 }, () => {
    const sim = makeSim(12345, { pursuit: true });
    const [, b] = pairInSight(sim, 96);
    const t = createCharacter(sim.entities, sim.ctx.rng, 'citizen', sim.nav.worldX(b), sim.nav.worldY(b));
    t.brain = new CitizenBrain(t, sim.ctx);
    // Юнит далеко за стенами: видел беглеца на старте (донос), дальше — нет.
    const far = hiddenSpot(sim, t, 420, 700, [t]);
    const { b: brain } = cpAt(sim, sim.nav.nearestWalkable(far.x, far.y, 2));
    startChase(sim, brain, t);
    run(sim, PURSUIT.hide.unseen + 3, () => sim.ctx.pursuit!.stats.hid > 0);
    expect(sim.ctx.pursuit!.stats.hid).toBe(1);
    let fastest = 0;
    run(sim, 1, undefined, () => (fastest = Math.max(fastest, t.moveSpeed)));
    expect(fastest).toBeLessThanOrEqual(LAW.runSpeed);
  });

  test('бег утомляет: выносливость падает, бег медленнее; шагом — восстанавливается', () => {
    const sim = makeSim(12345, { pursuit: true });
    const P = sim.ctx.pursuit!;
    const t = createCharacter(sim.entities, sim.ctx.rng, 'citizen', 100, 100);
    t.moveSpeed = 160;
    for (let k = 0; k < 200; k++) P.exert(t, 0.1, true);
    expect(P.stamina(t)).toBeLessThan(PURSUIT.stamina.spent);
    expect(P.speedMul(t)).toBe(PURSUIT.stamina.spentMul);
    t.moveSpeed = 0;
    run(sim, 10);
    expect(P.stamina(t)).toBeGreaterThan(PURSUIT.stamina.tired);
  });

  test('живая погоня (житель убегает сам): задержан или ушёл — в розыске и залёг', { timeout: 60_000 }, () => {
    const sim = makeSim(12345, { pursuit: true });
    const [a, b] = pairInSight(sim, 96);
    const { b: brain } = cpAt(sim, a);
    const t = createCharacter(sim.entities, sim.ctx.rng, 'citizen', sim.nav.worldX(b), sim.nav.worldY(b));
    t.brain = new CitizenBrain(t, sim.ctx);
    t.law.wanted = false;
    startChase(sim, brain, t);
    run(sim, 90, () => t.law.phase !== 'fleeing');
    expect(['cuffed', 'entering', 'jailed', 'none']).toContain(t.law.phase);
    if (t.law.phase === 'none') {
      expect(t.law.wanted).toBe(true);
      expect(sim.ctx.pursuit!.lyingLow(t)).toBe(true);
    }
  });
});
