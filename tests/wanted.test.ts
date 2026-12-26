import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { createCharacter } from '../src/entities/factory';
import { CpBrain } from '../src/ai/brains/CpBrain';
import { equipKit } from '../src/systems/Population';
import { LAW } from '../src/config/law';
import { HQ } from '../src/config/headquarters';
import { SUSPECTS } from '../src/config/suspects';
import { HEAT } from '../src/config/heat';
import { HeatMeter } from '../src/systems/HeatMeter';
import { chargeOf, wantedLevel } from '../src/systems/LawSystem';
import { applyToPlayer, capturePlayer, parseSave } from '../src/systems/SaveGame';
import type { Character } from '../src/entities/Character';
import type { FactionId } from '../src/config/factions';

/** Розыск игрока: «снят» значит снят везде, а обещанное игроку (одежда, личина, явка, срок, загрузка) — правда. */

type Sim = ReturnType<typeof makeSim>;
const TERM = LAW.wanted.charges.murder.term;

function wait(sim: Sim, seconds: number): void {
  for (let i = 0; i < seconds; i++) sim.law.update(1, null);
}

/** Игрок убил жителя на глазах у знакомого; рядом ВС (смотрит на него), дело есть, ВС о нём ещё не знают. */
function killer() {
  const sim = makeSim(12345, { features: { sectors: true, hq: true } });
  sim.war.command.paused = true;
  sim.war.reinforcements = false;
  sim.insurgency.paused = true;
  const c = sim.map.poisOf('plaza_center')[0];
  const a = sim.nav.nearestWalkable((c.x + 0.5) * 16, (c.y + 0.5) * 16, 6);
  const [x, y] = [sim.nav.worldX(a), sim.nav.worldY(a)];
  const p = createCharacter(sim.entities, sim.ctx.rng, 'citizen', x, y, true);
  const v = createCharacter(sim.entities, sim.ctx.rng, 'citizen', x + 10, y);
  const cp = createCharacter(sim.entities, sim.ctx.rng, 'cp', x + 40, y);
  cp.facing = Math.PI;
  const cs = sim.ctx.suspects.crime({ kind: 'kill', x, y, src: { x, y }, actor: p, victim: v } as never)!;
  expect(cs).toBeTruthy();
  return { sim, p, cp, cs };
}

function reload(sim: Sim, p: Character, faction: FactionId = 'citizen', old = false): Character {
  const d = capturePlayer(p, 1, { faction, rank: 0, division: null }, 'Иван', { explored: new Uint8Array(8), hatches: [] });
  if (old) delete d.law.wantedFor;
  const n = createCharacter(sim.entities, sim.ctx.rng, faction, p.x, p.y, true);
  applyToPlayer(n, parseSave(JSON.stringify(d))!);
  return n;
}

describe('розыск снят — снят везде', () => {
  test.each(['срок вышел', 'поддельный паспорт'])('%s: дело закрыто, патруль не узнаёт, в нападавших не числится', (how) => {
    const { sim, p, cp, cs } = killer();
    sim.ctx.suspects.identify(cs, cp, 'тест');
    expect(chargeOf(p)).toBe('murder');
    expect(sim.war.operatives.has(p)).toBe(true);
    if (how === 'срок вышел') {
      wait(sim, TERM - 5);
      expect(p.law.wanted).toBe(true);
      wait(sim, 10);
    } else {
      p.inventory.add('fake_cid', 1);
      expect(sim.economy.use(p, 'fake_cid')).toBe(true);
    }
    expect(p.law.wanted).toBe(false);
    expect(p.law.wantedFor).toBeUndefined();
    expect(cs.closed).toBe(true);
    expect(new HeatMeter(sim.ctx).view(p)).toBeNull();
    expect(sim.ctx.suspects.recognize(cp, p)).toBeNull();
    expect(sim.war.operatives.has(p)).toBe(false);
    expect(sim.war.lastKnown.has(p)).toBe(false);
  });

  test('нераскрытое дело снятие мелкого розыска не закрывает', () => {
    const { sim, p, cs } = killer();
    cs.known = true;
    sim.law.declare(p, 'flight');
    sim.law.pardon(p);
    expect(cs.closed).toBe(false);
  });

  test('враг ВС (огонь на поражение) документами из нападавших не выходит', () => {
    const { sim, p, cp, cs } = killer();
    sim.ctx.suspects.identify(cs, cp, 'тест');
    p.hostile = true;
    sim.law.pardon(p);
    expect(sim.war.operatives.has(p)).toBe(true);
  });
});

describe('опознание названного по имени', () => {
  test('в той же одежде узнают с face px, в другой — вблизи', () => {
    const { sim, p, cp, cs } = killer();
    const S = sim.ctx.suspects;
    // Переоделся до того, как его назвали: в ориентировке — одежда с места преступления.
    p.gear.outer = p.gear.outer === 'cl_quilted_sin' ? 'cl_sweater_pepel' : 'cl_quilted_sin';
    S.identify(cs, cp, 'тест');
    cs.desc = null;
    expect(sim.law.faceMul(p)).toBe(HQ.lose.changed);
    const near = SUSPECTS.recognize.face * HQ.lose.changed;
    cp.x = p.x + near + 10;
    expect(S.recognize(cp, p)).toBeNull();
    cp.x = p.x + near - 10;
    expect(S.recognize(cp, p)).toBe(cs);
  });

  test('не переоделся — узнают на всей дальности', () => {
    const { sim, p, cp, cs } = killer();
    sim.ctx.suspects.identify(cs, cp, 'тест');
    cs.desc = null;
    expect(sim.law.faceMul(p)).toBe(1);
    cp.x = p.x + SUSPECTS.recognize.face - 5;
    expect(sim.ctx.suspects.recognize(cp, p)).toBe(cs);
  });

  test('под личиной не узнают, дело ждёт; снял — узнают', () => {
    const { sim, p, cp, cs } = killer();
    sim.ctx.suspects.identify(cs, cp, 'тест');
    cs.desc = null;
    p.disguised = true;
    sim.law.conceal(p);
    expect(sim.war.operatives.has(p)).toBe(false);
    expect(cs.closed).toBe(false);
    expect(sim.ctx.suspects.recognize(cp, p)).toBeNull();
    p.disguised = false;
    expect(sim.ctx.suspects.recognize(cp, p)).toBe(cs);
  });
});

describe('явка с повинной', () => {
  const come = () => {
    const k = killer();
    k.sim.law.declare(k.p, 'murder');
    k.sim.law.surrender(k.p);
    return k;
  };

  test('дождался и взят — скидка; отвели от стойки — тоже', () => {
    const { sim, p, cp } = come();
    wait(sim, 5);
    expect(p.law.surrendered).toBe(true);
    sim.law.order(cp, p, 'wanted');
    sim.law.arrest(cp, p, 'wanted');
    p.x += LAW.wanted.surrender.leave * 3;
    sim.law.update(1 / 60, null);
    expect(p.law.phase).toBe('cuffed');
    expect(p.law.surrendered).toBe(true);
  });

  test('ушёл, напал или побежал — не засчитана', () => {
    for (const act of ['ушёл', 'напал', 'побежал'] as const) {
      const { sim, p, cp } = come();
      if (act === 'ушёл') p.x += LAW.wanted.surrender.leave + 5;
      else if (act === 'напал') p.hostile = true;
      else {
        sim.law.order(cp, p, 'wanted');
        sim.law.startFlee(p);
      }
      sim.law.update(1 / 60, null);
      expect(p.law.surrendered, act).toBe(false);
      expect(p.law.wanted, act).toBe(true);
    }
  });
});

test('срок стоит, пока игрок враг или в руках ВС, — и HUD об этом знает', () => {
  const { sim, p, cp } = killer();
  sim.law.declare(p, 'murder');
  expect(sim.law.wantedHeld(p)).toBeNull();
  p.hostile = true;
  wait(sim, 60);
  expect(sim.law.wantedHeld(p)).toBe('enemy');
  expect(sim.law.wantedLeft(p)).toBe(TERM);
  p.hostile = false;
  wait(sim, 60);
  expect(sim.law.wantedLeft(p)).toBe(TERM - 60);
  sim.law.order(cp, p, 'wanted');
  expect(sim.law.wantedHeld(p)).toBe('custody');
});

describe('сохранение', () => {
  test('статья розыска переживает загрузку', () => {
    const { sim, p } = killer();
    sim.law.declare(p, 'attackCp');
    const n = reload(sim, p);
    expect(n.law.wanted).toBe(true);
    expect(chargeOf(n)).toBe('attackCp');
    expect(wantedLevel(n)).toBe(3);
  });

  test('взят за убийство без розыска — после загрузки в розыске за убийство', () => {
    const { sim, p, cp } = killer();
    sim.law.arrest(cp, p, 'murder');
    expect(chargeOf(reload(sim, p))).toBe('murder');
  });

  test('не в розыске — статьи нет; старое сохранение: повстанец — «участие в сопротивлении»', () => {
    const { sim, p } = killer();
    const n = reload(sim, p);
    expect(n.law.wanted).toBe(false);
    expect(n.law.wantedFor).toBeUndefined();
    p.law.wanted = true;
    expect(chargeOf(reload(sim, p, 'citizen', true))).toBe('flight');
    expect(chargeOf(reload(sim, p, 'rebel', true))).toBe('rebel');
  });
});

describe('индикатор в углу', () => {
  const setup = () => {
    const k = killer();
    return { ...k, H: new HeatMeter(k.sim.ctx) };
  };

  test('чист — пусто; кража — жёлтый «?»; убийство — три оранжевых, ярче, когда ВС узнали', () => {
    const { sim, p, cs, H } = setup();
    expect(H.view(p)).toMatchObject({ kind: 'doubt', n: 3, heavy: true, live: false, note: HEAT.lines.unknown });
    cs.known = true;
    expect(H.view(p)).toMatchObject({ kind: 'doubt', n: 3, live: true, note: HEAT.lines.search });
    cs.kind = 'assault';
    expect(H.view(p)).toMatchObject({ n: 2, heavy: false });
    cs.closed = true;
    expect(H.view(p)).toBeNull();
    p.law.crimeUntil = sim.law.now + 5;
    expect(H.view(p)).toMatchObject({ kind: 'doubt', n: 1, heavy: false, title: HEAT.titles.theft });
  });

  test('раскрыли — звёзды; гонятся — горят; потеряли из виду — гаснут; сняли — пусто', () => {
    const { sim, p, cp, cs, H } = setup();
    sim.ctx.suspects.identify(cs, cp, 'тест');
    expect(H.view(p)).toMatchObject({ kind: 'stars', n: 3, live: false });
    expect(H.view(p)!.note).toMatch(/^снимут через 1[45]:\d\d$/);
    p.hostile = true;
    sim.entities.rebuildHash();
    wait(sim, 1);
    expect(H.view(p)).toMatchObject({ kind: 'stars', live: true, note: HEAT.lines.chase });
    cp.alive = false;
    wait(sim, HEAT.hold + 2);
    expect(H.view(p)).toMatchObject({ kind: 'stars', live: false, note: HEAT.lines.lost });
    p.hostile = false;
    sim.law.pardon(p);
    expect(H.view(p)).toBeNull();
  });

  test('бежит от приказа — погоня с одной звездой; в наручниках и у ВС — пусто; личина — снова «?»', () => {
    const { sim, p, cp, cs, H } = setup();
    sim.law.order(cp, p, 'running');
    sim.law.startFlee(p);
    expect(H.view(p)).toMatchObject({ kind: 'stars', n: 1, live: true });
    sim.law.clear(p);
    sim.ctx.suspects.identify(cs, cp, 'тест');
    p.disguised = true;
    sim.law.conceal(p);
    expect(H.view(p)).toMatchObject({ kind: 'doubt', live: false, note: HEAT.lines.hidden });
    sim.law.arrest(cp, p, 'murder');
    expect(H.view(p)).toBeNull();
    expect(H.view(cp)).toBeNull();
  });
});

describe('новый персонаж — чистый лист', () => {
  test('дела, метки, тела и доносы прежнего на нём не остаются', () => {
    const { sim, p, cp, cs } = killer();
    const { ctx } = sim;
    // Убил жителя (тело, свидетель ещё не донёс) и сотрудника ВС; «Код 7» пометил его.
    const v = createCharacter(sim.entities, ctx.rng, 'citizen', p.x + 20, p.y);
    const cop = createCharacter(sim.entities, ctx.rng, 'cp', p.x + 30, p.y);
    ctx.combat.kill(v, p);
    ctx.combat.kill(cop, p);
    p.hostile = true;
    sim.law.declare(p, 'attackCp');
    p.bloodyUntil = sim.law.now + 500;
    p.law.crimeUntil = sim.law.now + 500;
    const w = createCharacter(sim.entities, ctx.rng, 'citizen', p.x + 25, p.y);
    cs.witnesses.set(w.pid, { c: w, seen: ctx.suspects.lookOf(p), named: true, rel: 1, dir: null, told: false, will: 'report' });
    const bodies = ctx.combat.corpses.filter((k) => k.killer === p);
    expect(bodies.length).toBe(2);

    sim.law.newPerson(p);
    expect(p.hostile || p.law.wanted).toBe(false);
    expect(new HeatMeter(ctx).view(p)).toBeNull();
    expect(ctx.codeSeven!.marked(p)).toBe(false);
    expect(sim.war.operatives.has(p)).toBe(false);
    expect(ctx.search.of(p)).toBeNull();
    // Донос опоздавшего свидетеля и осмотр тел прежнего убийцу ему не вешают.
    ctx.suspects.deliver(w, cp, { case: cs, corpse: null, until: 1e9, shout: false, at: 0 } as never, false);
    ctx.suspects.identify(cs, cp, 'тест');
    for (const k of bodies) ctx.crime.investigate(k, cp);
    expect(p.law.wanted).toBe(false);
    expect(new HeatMeter(ctx).view(p)).toBeNull();
  });

  test('снятый розыск не возвращают ни донос, ни осмотр тела', () => {
    const { sim, p, cp } = killer();
    const { ctx } = sim;
    const v = createCharacter(sim.entities, ctx.rng, 'citizen', p.x + 20, p.y);
    ctx.combat.kill(v, p);
    const cs = ctx.suspects.caseOf(p)!;
    cs.dead ??= [];
    if (!cs.dead.some((d) => d.pid === v.pid)) cs.dead.push({ pid: v.pid, x: v.x, y: v.y });
    ctx.suspects.identify(cs, cp, 'тест');
    sim.law.pardon(p);
    ctx.suspects.identify(cs, cp, 'донос');
    ctx.crime.investigate(ctx.combat.corpses.find((k) => k.pid === v.pid)!, cp);
    expect(p.law.wanted).toBe(false);
    expect(ctx.suspects.caseOf(p)).toBeNull();
  });
});

describe('переоделся, пока для ВС — враг', () => {
  const enemy = () => {
    const k = killer();
    k.sim.law.declare(k.p, 'attackCp');
    k.p.hostile = true;
    k.sim.entities.rebuildHash();
    const HQs = k.sim.ctx.hq as unknown as { observe(now: number): void };
    const tick = (s: number): void => {
      for (let i = 0; i < s; i++) {
        k.sim.law.update(1, null);
        (k.sim.ctx.combat as unknown as { time: number }).time += 1;
        k.sim.entities.rebuildHash();
        HQs.observe(k.sim.law.now);
      }
    };
    const dress = (): void => {
      k.p.gear.outer = k.p.gear.outer === 'cl_quilted_sin' ? 'cl_sweater_pepel' : 'cl_quilted_sin';
    };
    tick(1);
    return { ...k, tick, dress };
  };

  test('скрылся и сменил верх — огня нет через lose.dressed с, узнают только вблизи', () => {
    const { sim, p, cp, tick, dress } = enemy();
    cp.x = p.x + 3000;
    tick(1);
    dress();
    tick(HQ.lose.dressed + 1);
    expect(p.hostile).toBe(false);
    expect(p.law.wanted).toBe(true);
    expect(sim.law.faceMul(p)).toBe(HQ.lose.changed);
    const near = LAW.wanted.face[2] * HQ.lose.changed;
    cp.x = p.x + near + 15;
    expect(sim.law.observe(cp, p)).toBeNull();
    expect(sim.ctx.combat.threat(cp, p)).toBe(false);
    cp.x = p.x + near - 15;
    expect(sim.law.observe(cp, p)).toBe('wanted');
    expect(sim.ctx.combat.threat(cp, p)).toBe(false);
  });

  test('в той же одежде — прежний срок; переоделся на глазах — враг, в новых приметах', () => {
    const a = enemy();
    a.cp.x = a.p.x + 3000;
    a.tick(HQ.lose.dressed + 3);
    expect(a.p.hostile).toBe(true);
    const b = enemy();
    b.dress();
    b.tick(HQ.lose.dressed + 3);
    expect(b.p.hostile).toBe(true);
    expect(b.sim.law.faceMul(b.p)).toBe(1);
  });

  test('целящийся сквозь стену новой одежды не видит', () => {
    const { sim, p, cp, tick, dress } = enemy();
    cp.brain = new CpBrain(cp, sim.ctx);
    (cp.brain as CpBrain).gunner.target = p;
    // Рядом, но спиной и не видит (canSee — нет).
    cp.x = p.x + 200;
    cp.facing = 0;
    tick(1);
    dress();
    tick(HQ.lose.dressed + 1);
    expect(p.hostile).toBe(false);
  });
});

test('стрелок ВС бросает цель сразу, как она перестала быть врагом, хотя и видит её', () => {
  const { sim, p, cp } = killer();
  const b = new CpBrain(cp, sim.ctx);
  cp.brain = b;
  equipKit(cp, 'cp', sim.ctx);
  sim.entities.rebuildHash();
  p.hostile = true;
  b.gunner.engage(p);
  b.gunner.update(cp, sim.ctx, 1 / 60);
  expect(b.gunner.target).toBe(p);
  p.hostile = false;
  b.gunner.update(cp, sim.ctx, 1 / 60);
  expect(b.gunner.target).toBeNull();
});
