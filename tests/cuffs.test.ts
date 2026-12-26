/** Наручники в руках игрока (systems/Cuffs.ts, docs/law.md «Наручники»): заковать, вести, оставить, расковать и что из этого выходит. */
import { describe, expect, test } from 'vitest';
import { PlayerController } from '../src/core/PlayerController';
import { createCharacter } from '../src/entities/factory';
import { issuePassport } from '../src/systems/Passports';
import { equipKit, poiWorld } from '../src/systems/Population';
import { CP_UNIT } from '../src/config/factions';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { PrisonerBrain } from '../src/ai/brains/PrisonerBrain';
import { DEFAULT_PROFESSION } from '../src/config/professions';
import { CUFFS } from '../src/config/cuffs';
import { LAW } from '../src/config/law';
import type { Action } from '../src/config/controls';
import type { Character } from '../src/entities/Character';
import type { FactionId } from '../src/config/factions';
import type { ProfessionId } from '../src/config/professions';
import { makeSim } from './simHarness';


/** Город без людей, игрок на площади и клавиши к нему. */
function scene(faction: FactionId, profession: ProfessionId | null = null) {
  const sim = makeSim(12345, { features: { escortHold: true } });
  sim.war.command.paused = true;
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  const at = poiWorld(sim.ctx, 'plaza_center')!;
  const spot = (dx: number, dy: number) => {
    const a = sim.nav.nearestWalkable(at.x + dx, at.y + dy, 6);
    return { x: sim.nav.worldX(a), y: sim.nav.worldY(a) };
  };
  const o = spot(0, 0);
  const p = createCharacter(sim.entities, sim.ctx.rng, faction, o.x, o.y, true);
  p.profession = profession ?? DEFAULT_PROFESSION[faction] ?? null;
  issuePassport(p);
  sim.ctx.player = p;
  const down = new Set<Action>();
  const hit = new Set<Action>();
  const input = { wasPressed: (a: Action) => hit.has(a), isDown: (a: Action) => down.has(a), moveX: 0, moveY: 0, mouseInside: false, mousePressed: false, mouseDown: false, aimDown: false, wheel: 0 };
  const none = () => {};
  const ctl = new PlayerController(input as never, { screenToWorld: (x: number, y: number) => ({ x, y }) } as never, sim.ctx.bus, {
    openRoleMenu: none, menuOpen: () => false, openShop: none, tavernPanel: () => null, openTavern: none, openJob: none, openGang: none, openHome: none, openHq: none, toggleInventory: none, checkPanelTarget: () => null,
    closeCheckPanel: none, openCodePanel: none, codePanelOpen: () => false, chooseCode: none, closeCodePanel: none, wheel: { open: false } as never, setSlow: none, setMarker: none,
  } as never);
  const log: string[] = [];
  sim.ctx.bus.on('log', (e) => log.push(e.text));
  const step = (seconds: number, each?: () => boolean | void) => {
    for (let i = 0; i < Math.round(seconds * 60); i++) {
      ctl.update(p, sim.ctx, 1 / 60);
      hit.clear();
      sim.step();
      if (each?.()) return i / 60;
    }
    return seconds;
  };
  const press = (a: Action) => {
    hit.add(a);
    step(1 / 60);
  };
  const person = (f: FactionId, dx: number, dy: number, prof: ProfessionId | null = null): Character => {
    const q = spot(dx, dy);
    const c = createCharacter(sim.entities, sim.ctx.rng, f, q.x, q.y);
    c.profession = prof ?? DEFAULT_PROFESSION[f] ?? null;
    if (f === 'cp') {
      c.rank = CP_UNIT.pcu2;
      equipKit(c, 'cp_grid', sim.ctx);
    }
    issuePassport(c);
    c.brain = f === 'cp' ? new CpBrain(c, sim.ctx) : new CitizenBrain(c, sim.ctx);
    sim.entities.rebuildHash();
    return c;
  };
  /** Поставить перед игроком и вырубить на sec секунд. */
  const stunned = (c: Character, sec = 1) => {
    c.x = c.prevX = p.x + 22;
    c.y = c.prevY = p.y;
    c.melee.ko = sim.combat.now + sec;
    p.facing = 0;
    sim.entities.rebuildHash();
    return c;
  };
  return { sim, p, ctl, down, hit, step, press, person, stunned, log };
}
const gap = (a: Character, b: Character) => Math.hypot(a.x - b.x, a.y - b.y);

describe('наручники', () => {
  test('бандит: без наручников нельзя; заковал — ведёт под локоть, оставил на коленях, взял снова, расковал — наручники вернулись', { timeout: 60_000 }, () => {
    const s = scene('citizen', 'bandit');
    const { sim, p } = s;
    const v = s.stunned(s.person('citizen', 30, 0), 1);
    const was = v.brain;
    expect(sim.ctx.cuffs.hint(p)).toMatchObject({ no: true });
    s.press('roleAction');
    expect(v.law.phase).toBe('none');
    p.inventory.add('cuffs', 1);
    expect(sim.ctx.cuffs.hint(p)).toMatchObject({ key: 'F', text: CUFFS.hint.on });
    s.press('roleAction');
    expect(v.law).toMatchObject({ phase: 'cuffed', captive: true });
    expect(p.inventory.has('cuffs')).toBe(false);
    // Застёгивает — стоит; руки у человека уходят за спину к концу.
    expect(p.cuffing).toBe(v);
    expect(v.bound).toBeLessThan(1);
    s.step(CUFFS.time.on + 0.1);
    expect(p.cuffing).toBeNull();
    expect(v.bound).toBe(1);
    // Ведёт: идёт шагом, человек впереди него, за руку, бегом нельзя.
    s.down.add('right');
    s.down.add('run');
    const x0 = p.x;
    let held = 0;
    let n = 0;
    s.step(3, () => {
      n++;
      if (p.leading === v) held++;
      expect(Math.hypot(p.wantX, p.wantY)).toBeLessThan(LAW.runSpeed);
    });
    expect(p.x - x0).toBeGreaterThan(120);
    expect(held / n).toBeGreaterThan(0.9);
    expect(gap(p, v)).toBeLessThan(30);
    expect(v.x).toBeGreaterThan(p.x);
    s.down.clear();
    // Оставил на месте: на коленях и никуда не идёт, хозяин — уходит.
    s.press('drag');
    s.step(0.2);
    expect(v.law.parked).toBe(true);
    expect(v.kneeling).toBe(true);
    expect(p.leading).toBeNull();
    const at = { x: v.x, y: v.y };
    s.down.add('left');
    s.step(2);
    s.down.clear();
    expect(Math.hypot(v.x - at.x, v.y - at.y)).toBeLessThan(3);
    expect(gap(p, v)).toBeGreaterThan(100);
    // Вернулся, взял снова, расковал.
    p.x = p.prevX = v.x - 20;
    p.y = p.prevY = v.y;
    p.facing = 0;
    sim.entities.rebuildHash();
    expect(sim.ctx.cuffs.hint(p)).toMatchObject({ key: 'X', text: CUFFS.hint.lead, also: [{ key: 'F', text: CUFFS.hint.off }] });
    s.press('drag');
    s.step(0.6);
    expect(v.law.parked).toBe(false);
    expect(v.kneeling).toBe(false);
    s.press('roleAction');
    s.step(CUFFS.time.off + 0.1);
    expect(v.law.phase).toBe('none');
    expect(v.brain).toBe(was);
    expect(v.bound).toBe(0);
    expect(p.inventory.count('cuffs')).toBe(1);
  });

  test('отошёл, не застегнув, — вырвался, наручники остались', { timeout: 60_000 }, () => {
    const s = scene('citizen', 'bandit');
    s.p.inventory.add('cuffs', 1);
    const v = s.stunned(s.person('citizen', 30, 0), 0.2);
    s.press('roleAction');
    s.step(0.6);
    s.press('left');
    expect(v.law.phase).toBe('none');
    expect(s.p.cuffing).toBeNull();
    expect(s.p.inventory.count('cuffs')).toBe(1);
  });

  test('сопротивляется, свой по службе и легионер — не заковать', { timeout: 60_000 }, () => {
    const s = scene('cp');
    const { cuffs } = s.sim.ctx;
    const v = s.person('citizen', 24, 0);
    expect(cuffs.yielding(s.p, v)).toBe(false);
    v.task = 'hands';
    expect(cuffs.yielding(s.p, v)).toBe(true);
    const mate = s.person('cp', 40, 0);
    mate.task = 'hands';
    expect(cuffs.yielding(s.p, mate)).toBe(false);
    const legion = s.person('ota', 60, 0);
    legion.melee.ko = s.sim.combat.now + 5;
    expect(cuffs.yielding(s.p, legion)).toBe(false);
  });

  test('страж: наручники всегда при нём; привёл к камере — сажают, оставленного забирает патруль', { timeout: 120_000 }, () => {
    const s = scene('cp');
    const { sim, p } = s;
    const v = s.stunned(s.person('citizen', 30, 0), 1);
    s.press('roleAction');
    s.step(CUFFS.time.on + 0.2);
    expect(v.law).toMatchObject({ phase: 'cuffed', captive: false });
    // Оставил и ушёл: свободный патрульный подходит, поднимает с колен и ведёт в камеру.
    s.press('drag');
    s.step(0.2);
    expect(v.kneeling).toBe(true);
    const cop = s.person('cp', 260, 40);
    p.x = p.prevX = p.x - 700;
    sim.entities.rebuildHash();
    const t = s.step(40, () => v.law.handler === cop);
    expect(t).toBeLessThan(40);
    expect(v.law.parked).toBe(true);
    const t2 = s.step(30, () => cop.leading === v);
    expect(t2).toBeLessThan(30);
    expect(v.law.parked).toBe(false);
    s.step(90, () => v.law.phase === 'jailed');
    expect(v.law.phase).toBe('jailed');
  });

  test('игрок-страж привёл к свободной камере — задержанного сажают; оставленного у самой двери — нет', { timeout: 60_000 }, () => {
    const s = scene('cp');
    const { sim, p } = s;
    const v = s.stunned(s.person('citizen', 30, 0), 1);
    s.press('roleAction');
    s.step(CUFFS.time.on + 0.3);
    const cell = sim.law.freeCell(p.x, p.y, v)!;
    s.press('drag');
    for (const [c, d] of [[p, 0], [v, 14]] as const) {
      c.x = c.prevX = cell.frontX + d;
      c.y = c.prevY = cell.frontY;
    }
    sim.entities.rebuildHash();
    s.step(1.5);
    expect(v.law.phase).toBe('cuffed');
    p.facing = 0;
    s.press('drag');
    s.step(8, () => v.law.phase === 'jailed');
    expect(v.law.phase).toBe('jailed');
    expect(p.leading).toBeNull();
  });

  test('развернулся на ходу — задержанный обходит дугой, а не проходит сквозь ведущего', { timeout: 60_000 }, () => {
    const s = scene('cp');
    const v = s.stunned(s.person('citizen', 30, 0), 1);
    s.press('roleAction');
    s.step(CUFFS.time.on + 0.2);
    // От стены подальше: обойти есть где.
    s.down.add('down');
    s.step(0.8);
    s.down.clear();
    s.down.add('right');
    s.step(1.5);
    for (const [k, back] of [['left', -1], ['right', 1]] as const) {
      s.down.clear();
      s.down.add(k);
      let near = Infinity;
      s.step(1.5, () => void (near = Math.min(near, gap(s.p, v))));
      expect(near).toBeGreaterThan(5);
      expect((v.x - s.p.x) * back).toBeGreaterThan(0);
    }
  });

  test('задержанный погиб на ходу — игрок снова ходит свободно; игрока самого взяли — пленник на свободе', { timeout: 60_000 }, () => {
    const s = scene('citizen', 'bandit');
    const { sim, p } = s;
    p.inventory.add('cuffs', 2);
    const v = s.stunned(s.person('citizen', 30, 0), 1);
    s.press('roleAction');
    s.step(CUFFS.time.on + 0.3);
    expect(p.leading).toBe(v);
    sim.combat.kill(v, null);
    s.step(0.1);
    expect(p.leading).toBeNull();
    const w = s.stunned(s.person('citizen', 30, 0), 1);
    s.press('roleAction');
    s.step(CUFFS.time.on + 0.3);
    expect(p.leading).toBe(w);
    sim.law.arrest(s.person('cp', 40, 0), p, 'kidnap');
    s.step(0.5);
    expect(p.law.phase).toBe('cuffed');
    expect(w.law.phase).toBe('none');
    expect(p.leading).toBeNull();
  });

  test('без присмотра зовёт на помощь: патруль приходит, освобождает — игрок в розыске за похищение', { timeout: 120_000 }, () => {
    const s = scene('citizen', 'bandit');
    const { sim, p } = s;
    p.inventory.add('cuffs', 1);
    const v = s.stunned(s.person('citizen', 30, 0), 1);
    s.press('roleAction');
    s.step(CUFFS.time.on + 0.2);
    s.press('drag');
    p.x = p.prevX = p.x - 900;
    const cop = s.person('cp', 300, 60);
    sim.entities.rebuildHash();
    const t = s.step(60, () => v.law.phase === 'none');
    expect(t).toBeLessThan(60);
    expect(sim.ctx.cuffs.stats.rescues).toBe(1);
    expect(gap(cop, v)).toBeLessThan(CUFFS.rescue.reach + 30);
    // Заявит, если решится: шанс CUFFS.kidnap.chance.
    if (sim.ctx.cuffs['tellers'].size) {
      s.step(5);
      expect(p.law).toMatchObject({ wanted: true, wantedFor: 'kidnap' });
    }
  });

  test('стража видит, как бандит ведёт закованного, — розыск и приказ «стоять»', { timeout: 60_000 }, () => {
    const s = scene('citizen', 'bandit');
    const { p } = s;
    p.inventory.add('cuffs', 1);
    const v = s.stunned(s.person('citizen', 30, 0), 1);
    const cop = s.person('cp', 170, 20);
    cop.facing = Math.PI;
    s.press('roleAction');
    const t = s.step(12, () => p.law.phase !== 'none');
    expect(t).toBeLessThan(12);
    expect(p.law.wantedFor).toBe('kidnap');
    expect(p.law.reason).toBe('kidnap');
    expect(v.law.phase === 'cuffed' || v.law.phase === 'none').toBe(true);
  });

  test('ушёл надолго — выпутывается сам', { timeout: 120_000 }, () => {
    const s = scene('citizen', 'bandit');
    const { sim, p } = s;
    p.inventory.add('cuffs', 1);
    const v = s.stunned(s.person('citizen', 30, 0), 1);
    s.press('roleAction');
    s.step(CUFFS.time.on + 0.2);
    s.press('drag');
    p.x = p.prevX = p.x - 900;
    sim.entities.rebuildHash();
    const t = s.step(260, () => v.law.phase === 'none');
    expect(t).toBeGreaterThan(CUFFS.park.slip[0] * 0.6);
    expect(t).toBeLessThan(CUFFS.park.slip[1] * 1.4);
    expect(sim.ctx.cuffs.stats.slips).toBe(1);
  });

  test('NPC-конвоир: сперва подходит и застёгивает, потом ведёт', { timeout: 60_000 }, () => {
    const s = scene('citizen');
    const { sim } = s;
    s.p.x = s.p.prevX = s.p.x - 600;
    const cop = s.person('cp', 0, 0);
    const v = s.person('citizen', 34, 0);
    sim.law.arrest(cop, v, 'theft');
    (cop.brain as CpBrain).target = v;
    (cop.brain as CpBrain).fsm.change('escort');
    let worked = 0;
    const at = { x: v.x, y: v.y };
    s.step(CUFFS.time.on - 0.05, () => void (cop.cuffing === v && worked++));
    expect(worked).toBeGreaterThan(30);
    expect(Math.hypot(v.x - at.x, v.y - at.y)).toBeLessThan(4);
    expect(v.brain).toBeInstanceOf(PrisonerBrain);
    let led = 0;
    s.step(5, () => void (cop.leading === v && led++));
    expect(cop.cuffing).toBeNull();
    expect(led).toBeGreaterThan(200);
    expect(Math.hypot(v.x - at.x, v.y - at.y)).toBeGreaterThan(120);
  });
});
