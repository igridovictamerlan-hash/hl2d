/** Игрок в банде (systems/GangPlayer.ts): вход, взнос и свёрток, ствол за вклад, гоп-стоп не трогает своих, шаги бандита. */
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { PlayerController } from '../src/core/PlayerController';
import { GANG_ENTRY as E } from '../src/config/gangEntry';
import { FIRST_STEPS as F } from '../src/config/firstSteps';
import { USE_TEXT } from '../src/config/hints';
import { spawnPopulation } from '../src/systems/Population';
import { FirstSteps } from '../src/systems/FirstSteps';
import { issuePassport } from '../src/systems/Passports';
import { createCharacter } from '../src/entities/factory';
import type { Character } from '../src/entities/Character';
import { makeGameSim } from './simHarness';

type Sim = ReturnType<typeof makeGameSim>;
let sim: Sim;
let p: Character;
let boss: Character;
let ctl: PlayerController;
const said: string[] = [];
const opened: boolean[] = [];
const G = () => sim.ctx.gangs.player;

/** Поставить o перед игроком в месте at; остальных из-под рук убрать. */
function face(o: Character, at: { x: number; y: number }): void {
  for (const c of sim.entities.list) if (c !== o && c !== p && Math.hypot(c.x - at.x, c.y - at.y) < 300) c.x += 1500;
  Object.assign(o, { x: at.x, y: at.y });
  Object.assign(o.law, { phase: 'none' });
  o.asleep = false;
  Object.assign(p, { x: at.x - 24, y: at.y, facing: 0 });
  sim.entities.rebuildHash();
}
const hint = () => ctl.hint(p, sim.ctx)?.text;
const use = (): void => {
  said.length = opened.length = 0;
  (ctl as unknown as { interact(p: Character, c: Sim['ctx']): void }).interact(p, sim.ctx);
};
const task = () => (ctl as unknown as { task: { kind: string; victim?: Character } | null }).task;
const street = () => {
  const { nav, gangs } = sim.ctx;
  // Улица района — наугад; не вплотную к общаку, иначе E — это общак.
  const { hq } = G().gang!;
  let a = gangs.turfStreet(G().gang!);
  for (let k = 0; k < 40 && hq && Math.hypot(nav.worldX(a) - hq.x, nav.worldY(a) - hq.y) < 160; k++) a = gangs.turfStreet(G().gang!);
  return { x: nav.worldX(a), y: nav.worldY(a) };
};

beforeAll(() => {
  sim = makeGameSim(12345);
  spawnPopulation(sim.ctx, 60);
  for (let i = 0; i < 20; i++) sim.step();
  p = createCharacter(sim.entities, sim.ctx.rng, 'citizen', 0, 0, true);
  p.profession = 'bandit';
  issuePassport(p);
  sim.ctx.player = p;
  sim.ctx.relations.register(p);
  const none = () => {};
  ctl = new PlayerController({ wasPressed: () => false, isDown: () => false } as never, { screenToWorld: (x: number, y: number) => ({ x, y }) } as never, sim.ctx.bus, {
    openRoleMenu: none, menuOpen: () => false, openShop: none, tavernPanel: () => null, openTavern: none, openJob: none, openGang: (b) => void opened.push(b), openHome: none, openHq: none, openEntry: () => {}, toggleInventory: none, openLoot: none, placeBarrier: () => null,
    checkPanelTarget: () => null, closeCheckPanel: none, openCodePanel: none, codePanelOpen: () => false, chooseCode: none, closeCodePanel: none, wheel: { open: false } as never, setSlow: none, setMarker: none,
  });
  sim.ctx.bus.on('log', (e) => said.push(e.text));
}, 90_000);

beforeEach(() => {
  p.inventory.clear();
  p.weapon = null;
  p.money = 25;
  G().enter(p, true);
  boss = sim.ctx.gangs.boss(G().gang!)!;
  Object.assign(boss, { alive: true, asleep: false });
  ctl.reset();
});

describe('гоп-стоп', () => {
  test('без ствола в руках — разговор, со стволом — грабёж чужого; своего бойца и авторитета не грабят', () => {
    const { ctx } = sim;
    const mate = ctx.gangs.members(G().gang!).find((c) => !c.isPlayer && c.profession === 'bandit')!;
    const man = ctx.entities.list.find((c) => c.faction === 'citizen' && c.gang < 0 && c.alive && !c.isPlayer && !c.asleep)!;
    for (const c of [mate, man, boss]) c.money = 25;
    p.inventory.add('rebel_pistol', 1);
    face(man, street());
    expect(hint()).toBe(USE_TEXT.talk);
    use();
    expect(task()).toBeNull();
    p.weapon = 'rebel_pistol';
    expect(hint()).toBe(USE_TEXT.rob);
    use();
    // Ссылку, а не содержимое: сравнение вглубь обошло бы через человека весь мир.
    expect(task()?.kind).toBe('rob');
    expect(task()?.victim === man).toBe(true);
    ctl.reset();
    face(mate, street());
    expect(hint()).not.toBe(USE_TEXT.rob);
    use();
    expect(task()).toBeNull();
    expect(ctx.crime.robOk(p, mate)).toBe(false);
    face(boss, street());
    expect(hint()).toBe(USE_TEXT.gangBoss);
    use();
    expect(task()).toBeNull();
    expect(opened).toEqual([true]);
    expect([mate.money, boss.money]).toEqual([25, 25]);
  });
});

describe('вход в банду', () => {
  test('взнос частями: деньги — в общак, приняли, первый ствол даром, второй — только за вклад', () => {
    const g = G().gang!;
    g.stash.clear();
    g.stash.add('revolver', 1);
    g.stash.add('rebel_pistol', 1);
    const bank = g.bank;
    expect(G().act(p, 'take:revolver')).toEqual({});
    expect(p.inventory.has('revolver')).toBe(false);
    G().act(p, 'dues');
    G().act(p, 'pay');
    expect([p.money, G().owed, G().stage]).toEqual([0, E.dues - 25, 'dues']);
    expect(G().act(p, 'pay').err).toBeTruthy();
    p.money = 100;
    G().act(p, 'pay');
    expect([p.money, G().stage, G().gift, g.bank]).toEqual([100 - (E.dues - 25), 'own', true, bank + E.dues]);
    expect(G().view(p, false)!.rows.map((r) => r.acts[0].off)).toEqual([false, false]);
    G().act(p, 'take:revolver');
    expect([p.inventory.has('revolver'), g.stash.has('revolver'), G().gift]).toEqual([true, false, false]);
    expect(p.inventory.count('ammo_357')).toBeGreaterThan(0);
    // Второй — не даром.
    expect(G().act(p, 'take:rebel_pistol').err).toBeTruthy();
    expect(p.inventory.has('rebel_pistol')).toBe(false);
    p.money = 100;
    G().act(p, 'give:50');
    expect([p.money, G().credit]).toEqual([50, 50]);
    G().act(p, 'take:rebel_pistol');
    expect(p.inventory.has('rebel_pistol')).toBe(true);
    expect(G().credit).toBe(50 - G().priceOf('rebel_pistol'));
  });

  test('сданный ствол — вклад; купить у банды и продать ей же или барыге — в убыток', () => {
    const g = G().gang!;
    G().load({ gang: g.id, stage: 'own' });
    p.inventory.add('mp7', 1);
    p.weapon = 'mp7';
    expect(G().act(p, 'put:mp7').err).toBeTruthy();
    p.weapon = null;
    const had = g.stash.count('mp7');
    G().act(p, 'put:mp7');
    expect([p.inventory.has('mp7'), g.stash.count('mp7'), G().credit]).toEqual([false, had + 1, G().valueOf('mp7')]);
    for (const id of ['ak74', 'rebel_smg', 'spas12', 'revolver', 'usp', 'mp7', 'm4a4', 'rebel_pistol'] as const) expect(G().priceOf(id)).toBeGreaterThan(G().valueOf(id));
    expect(G().valueOf('bread')).toBe(0);
  });

  test('свёрток: барыге, обратно к авторитету — свой; потерял — долг, делом не закрыть', () => {
    const { ctx } = sim;
    const F0 = ctx.fence;
    expect(F0.present).toBe(true);
    G().act(p, 'parcel');
    expect([G().stage, p.inventory.has('parcel_x')]).toEqual(['parcel', true]);
    const open = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(F0), 'open')!;
    Object.defineProperty(F0, 'open', { configurable: true, get: () => true });
    const m = ctx.insurgency.market!;
    Object.assign(p, { x: m.x, y: m.y });
    sim.entities.rebuildHash();
    expect(hint()).toBe(USE_TEXT.gangParcel);
    use();
    expect([G().stage, p.inventory.has('parcel_x')]).toEqual(['report', false]);
    Object.defineProperty(F0, 'open', { ...open, configurable: true });
    G().act(p, 'join');
    expect([G().stage, G().gift]).toEqual(['own', true]);

    G().enter(p, true);
    G().act(p, 'parcel');
    p.inventory.remove('parcel_x', 1);
    expect(G().lost(p)).toBe(true);
    expect(G().view(p, true)!.acts.map((a) => a.act)).toEqual(['lost']);
    G().act(p, 'lost');
    expect([G().stage, G().owed]).toEqual(['dues', E.lost]);
    expect(G().view(p, true)!.acts.map((a) => a.act)).toEqual(['pay', 'close']);
  });

  test('авторитета нет — новичка принимают у общака', () => {
    boss.asleep = true;
    expect(G().boss).toBeNull();
    const v = G().view(p, false)!;
    expect(v.text).toBe(E.ask.away);
    expect(v.acts.map((a) => a.act)).toEqual(['dues', 'parcel', 'close']);
    expect(G().meet).toEqual(G().gang!.hq);
  });
});

describe('та же банда', () => {
  test('после смерти и загрузки — та же банда, ступень и вклад; роль заново — с начала; битое сохранение — новенький', () => {
    const { gangs } = sim.ctx;
    // Банда, где людей больше: «где меньше» сюда бы не привела.
    const big = [...gangs.gangs].sort((a, b) => gangs.members(b).length - gangs.members(a).length)[0];
    G().load({ gang: big.id, stage: 'own', paid: 60, due: 60, credit: 17, gift: true });
    gangs.leave(p);
    expect(G().enter(p, false) === big).toBe(true);
    expect([p.gang, G().stage, G().credit, G().gift]).toEqual([big.id, 'own', 17, true]);
    const save = JSON.parse(JSON.stringify(G().save));
    G().reset();
    expect(G().save).toBeNull();
    G().load(save);
    expect(G().save).toEqual(save);
    G().enter(p, true);
    expect([G().stage, G().credit]).toEqual(['new', 0]);
    for (const bad of [null, {}, { gang: 9, stage: 'own' }, { gang: 0, stage: 'царь' }] as never[]) {
      G().load(bad);
      expect(G().save).toBeNull();
    }
  });

  test('появляется на улице своего района недалеко от общаги', () => {
    for (let i = 0; i < 10; i++) {
      const s = G().spawn()!;
      const d = Math.hypot(s.x - G().gang!.hq.x, s.y - G().gang!.hq.y);
      expect(d).toBeLessThan(E.spawn.far);
      expect(sim.ctx.war.outdoors(s)).toBe(true);
    }
  });
});

describe('первые шаги бандита', () => {
  test('авторитет → взнос → ствол → прощание; городские шаги не трогает; крестик скрывает только свои', () => {
    const steps = new FirstSteps(sim.ctx);
    const tick = () => steps.update(p, F.every + 0.01);
    tick();
    expect(steps.view).toMatchObject({ n: 1, total: 3, text: F.gang.boss.text });
    expect(steps.view!.at === boss).toBe(true);
    G().act(p, 'dues');
    tick();
    expect(steps.view!.text).toContain(String(E.dues));
    p.money = E.dues;
    G().act(p, 'pay');
    tick();
    expect(steps.view).toMatchObject({ n: 3, text: F.gang.gift.text });
    G().gang!.stash.add('rebel_pistol', 1);
    G().act(p, 'take:rebel_pistol');
    tick();
    expect(steps.view).toMatchObject({ n: 0, text: F.gang.done.text });
    steps.close();
    tick();
    expect(steps.view).toBeNull();
    expect(steps.save).toEqual({ done: [], off: false });
    G().enter(p, true);
    tick();
    steps.close();
    tick();
    expect(steps.view).toBeNull();
    expect(steps.save).toEqual({ done: [], off: false, gangOff: true });
    steps.reopen();
    tick();
    expect(steps.view?.n).toBe(1);
  });
});
