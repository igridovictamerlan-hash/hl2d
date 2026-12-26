/** Игрок на въездном КПП (docs/entry.md): бумаги, смена у окна, шлагбаум, грузовик, приезд на автобусе. */
import { describe, expect, test } from 'vitest';
import { spawnPopulation } from '../src/systems/Population';
import { createCharacter } from '../src/entities/factory';
import { issuePassport } from '../src/systems/Passports';
import { ENTRY_PAPERS as P, ENTRY_SHIFT, type FlawId } from '../src/config/entryWork';
import { checksOf, compareFields, dateText, judgeEntry, makePapers, orderOf, type FieldId } from '../src/systems/entryPapers';
import { Rng } from '../src/core/rng';
import type { FactionId } from '../src/config/factions';
import { makeGameSim } from './simHarness';

const FIELDS: FieldId[] = ['pass.name', 'pass.no', 'pass.from', 'pass.job', 'pass.photo', 'face', 'scales', 'date', 'permit.name', 'permit.no', 'permit.to', 'permit.until', 'permit.weight', 'permit.seal', 'permit.none', 'order', 'rule.0', 'rule.1', 'rule.2', 'rule.3', 'wanted'];

const S = makeGameSim(1096);
spawnPopulation(S.ctx, 10);
S.war.command.paused = true;
const E = S.ctx.entry;
const run = (s: number) => { for (let k = 0; k < s * 30; k++) S.step(1 / 30); };
const player = (f: FactionId) => {
  if (S.ctx.player) S.entities.remove(S.ctx.player);
  const p = createCharacter(S.entities, S.ctx.rng, f, 0, 0, true);
  issuePassport(p);
  S.ctx.player = p;
  return p;
};
const put = (p: { x: number; y: number; prevX: number; prevY: number }, x: number, y: number) => {
  const q = E.at(x, y);
  p.x = p.prevX = q.x;
  p.y = p.prevY = q.y;
  S.entities.rebuildHash();
};

/** Стрела опущена, и караул её сам не трогает. */
const shut = () => {
  (E as unknown as { gateCheck: number }).gateCheck = 1e9;
  const g = E.gates.of('exit')!;
  [g.want, g.until] = [0, -1];
  for (let k = 0; k < 120; k++) E.gates.update(1 / 60);
};

describe('бумаги', () => {
  test('каждый огрех видно на столе, у чистых бумаг придраться не к чему', () => {
    const rng = new Rng(7);
    const list = S.entities.list.filter((c) => c.faction === 'citizen').slice(0, 2);
    const got = new Map<string, number>();
    for (let k = 0; k < 3000; k++) {
      const order = orderOf(k % 9, rng.fork(k));
      const d = makePapers(list[0], rng, { flawed: 0.7, order, today: 5, settler: true, other: list[1] });
      const hits = new Set<FlawId>();
      for (const a of FIELDS) for (const b of FIELDS) {
        const f = compareFields(d, order, a, b);
        if (f) hits.add(f);
      }
      expect([...hits]).toEqual(d.flaw ? [d.flaw] : []);
      // То, что написано, и правда расходится.
      const q = d.permit;
      if (d.flaw === 'name') expect(q!.name).not.toBe(d.passport.name);
      else if (d.flaw === 'number') expect(q!.no).not.toBe(d.passport.no);
      else if (d.flaw === 'weight') expect(d.scales).toBeGreaterThan(q!.weight);
      else if (d.flaw === 'expired') expect(q!.until).toBeLessThan(5);
      else if (d.flaw === 'seal') expect(q!.seal).not.toBe(P.seals[0]);
      else if (d.flaw === 'permit') expect(q).toBe(null);
      else if (d.flaw === 'photo') expect(d.photo).toBe(list[1]);
      if (!d.flaw) {
        expect(q!.name).toBe(d.passport.name);
        expect(q!.until).toBeGreaterThan(5);
        expect(d.scales).toBe(q!.weight);
        if (order.id === 'job') expect(d.passport.job).not.toBe(order.x);
        if (order.id === 'from') expect(d.passport.from).not.toBe(order.x);
        if (order.id === 'to') expect(q!.to).not.toBe(order.x);
        if (order.id === 'weight') expect(d.scales).toBeLessThanOrEqual(Number(order.x));
      }
      expect(judgeEntry(d, 'pass').right).toBe(!d.flaw);
      got.set(d.flaw ?? 'нет', (got.get(d.flaw ?? 'нет') ?? 0) + 1);
    }
    expect(got.size).toBe(Object.keys(P.weights).length + 1);
    expect(dateText(0)).toBe('3 ноября');
    expect(dateText(28)).toBe('1 декабря');
    expect(dateText(-3)).toBe('31 октября');
  });
});

describe('сверка одним щелчком', () => {
  test('каждый огрех находится щелчком по строке, у чистых бумаг — ни разу; пара видна и не выдаёт огреха', () => {
    const rng = new Rng(11);
    const list = S.entities.list.filter((c) => c.faction === 'citizen').slice(0, 2);
    const got = new Set<string>();
    for (let k = 0; k < 2000; k++) {
      const order = orderOf(k % 9, rng.fork(k));
      const d = makePapers(list[0], rng, { flawed: 0.7, order, today: 5, settler: true, other: list[1] });
      const shown = FIELDS.filter((f) => (d.permit ? f !== 'permit.none' : !f.startsWith('permit.') || f === 'permit.none'));
      const hits = shown.filter((f) => checksOf(d, order, f).some(([a, b]) => compareFields(d, order, a, b)));
      expect(hits.length > 0, String(d.flaw)).toBe(!!d.flaw);
      got.add(String(d.flaw));
      for (const f of shown) for (const pair of checksOf(d, order, f)) for (const x of pair) expect(shown, `${f} → ${x}`).toContain(x);
      // Те же бумаги без огреха — те же пары.
      if (d.permit) expect(checksOf({ ...d, flaw: null }, order, 'pass.name')).toEqual(checksOf(d, order, 'pass.name'));
    }
    expect(got.size).toBe(Object.keys(P.weights).length + 1);
  });
});

describe('смена у окна', () => {
  test('сверенное помечено, найденное держится и подсказывает решение; следующему — чистый стол', () => {
    const p = player('cp');
    put(p, 34, 14);
    run(2);
    // Человек уже у окна — щелчок в тот же миг, как сели, не пропадает.
    for (let k = 0; k < 60 && !E.desk.guest; k++) run(0.5);
    E.player.use(p);
    const D = E.desk;
    if (D.guest) {
      D.pick('pass.no');
      run(0.1);
      expect(D.marks.size).toBe(2);
    }
    for (let k = 0; k < 60 && !D.guest; k++) run(0.5);
    const g = D.guest!;
    g.papers.flaw = 'expired';
    g.papers.permit!.until = E.guests.day - 2;
    g.papers.permit!.name = g.papers.passport.name;
    expect(D.allowed).toBeNull();
    D.pick('pass.name');
    expect(D.fine).toBe(P.ok['pass.name']);
    expect(D.marks.get('permit.name')).toBe(true);
    D.pick('permit.until');
    expect(D.found).toBe('expired');
    expect(D.allowed).toEqual(P.right.expired);
    // Сошлось другое — найденное не пропало.
    D.pick('permit.weight');
    expect(D.found).toBe('expired');
    expect(D.marks.get('permit.until')).toBe(false);
    // С досмотра возвращается с теми же пометками.
    expect(D.search()).toBe(true);
    for (let k = 0; k < 80 && !D.guest; k++) run(0.5);
    expect(D.guest).toBe(g);
    expect(D.found).toBe('expired');
    D.decide('refuse');
    expect(D.noteOk).toBe(true);
    expect(D.marks.size).toBe(0);
    expect(D.allowed).toBeNull();
    D.stop();
  }, 120_000);

  test('патрульный садится, решает верно — платят, ошибается — замечания, пять — сняли', () => {
    const p = player('cp');
    put(p, 34, 14);
    run(2);
    expect(E.player.peek(p)?.text).toBe(ENTRY_SHIFT.text.sit);
    expect(E.player.use(p)?.panel).toBe('desk');
    expect(E.desk.active).toBe(true);
    const next = () => { for (let k = 0; k < 60 && E.desk.active && !E.desk.guest; k++) run(0.5); return E.desk.guest; };
    const m0 = p.money;
    for (let k = 0; k < 2; k++) {
      const g = next()!;
      expect(g).toBeTruthy();
      E.desk.decide(g.papers.flaw ? P.right[g.papers.flaw][0] : 'pass');
    }
    expect(E.desk.n).toBe(2);
    expect(E.desk.bad).toBe(0);
    expect(p.money).toBeGreaterThanOrEqual(m0 + 2 * ENTRY_SHIFT.pay);
    // Дальше — наоборот.
    for (let k = 0; k < ENTRY_SHIFT.dismiss && E.desk.active; k++) {
      let g = next();
      if (!g) {
        E.guests.riders = 4;
        for (let i = 0; i < 4; i++) E.guests.spawn(E.at(27, 18));
        g = next();
      }
      expect(g).toBeTruthy();
      E.desk.decide(g!.papers.flaw ? 'pass' : 'refuse');
    }
    expect(E.desk.active).toBe(false);
    expect(E.desk.refusal()).toBe(ENTRY_SHIFT.text.banned);
    expect(E.guests.playerDesk).toBe(false);
  }, 120_000);
});

describe('шлагбаум, грузовик, прожектор', () => {
  test('ВС поднимает стрелу и опускает; брошенную закрывает караул', () => {
    const p = player('cp');
    shut();
    put(p, 46, 29.5);
    expect(E.player.peek(p)?.text).toBe('поднять шлагбаум');
    E.player.use(p);
    run(2);
    expect(E.gates.of('exit')!.open).toBe(true);
    E.player.use(p);
    run(2);
    expect(E.gates.of('exit')!.open).toBe(false);
  }, 60_000);

  test('чужой — только силой, и караул это видит', () => {
    const p = player('citizen');
    shut();
    put(p, 47, 32.6);
    const u = E.player.use(p);
    expect(u?.job?.kind).toBe('force');
    E.player.finish(p, 'force');
    expect(E.gates.of('exit')!.want).toBe(1);
    expect(p.law.riotUntil ?? -1).toBeGreaterThan(S.law.now);
  });

  test('досмотр грузовика платит один раз; прожектор слушается', () => {
    const p = player('cp');
    const t = E.traffic.of('truck');
    for (let k = 0; k < 400 && t.state !== 'parked'; k++) run(1);
    E.truckSeen = false;
    p.x = t.x - 44;
    p.y = t.y + 10;
    expect(E.player.use(p)?.job?.kind).toBe('truck');
    const m0 = p.money;
    expect(E.player.finish(p, 'truck')).not.toBe('');
    expect(p.money).toBeGreaterThan(m0);
    expect(E.player.peek(p)?.no).toBe(true);
    p.x = E.towers[0].x;
    p.y = E.towers[0].y;
    E.player.use(p);
    expect(E.player.light).toBe(0);
    p.facing = Math.PI;
    run(0.1);
    expect(E.beam(0)!.x).toBeLessThan(E.towers[0].x);
    p.x += 200;
    run(0.1);
    expect(E.player.light).toBe(-1);
  }, 120_000);
});

describe('приезд на автобусе', () => {
  test('окно, три вопроса, адрес, город; без спроса внутри КПП — уже нельзя', () => {
    const p = player('citizen');
    p.law.riotUntil = -1;
    expect(E.player.arrive(p)).toBe(true);
    expect(S.ctx.access.allowed(p, 'entry')).toBe('yes');
    run(0.2);
    expect(E.player.stepView()?.n).toBe(1);
    put(p, 34, 18);
    run(0.2);
    expect(E.player.arrival!.stage).toBe('hall');
    // У окна ещё прежний человек — ждём своей очереди.
    for (let k = 0; k < 120 && E.guests.at; k++) run(0.5);
    expect(E.player.use(p)?.panel).toBe('talk');
    const l0 = p.loyalty;
    for (let k = 0; k < 3; k++) {
      expect(E.player.question?.a).toHaveLength(3);
      E.player.answer(p, 0);
    }
    expect(p.loyalty).toBeGreaterThan(l0);
    expect(E.player.arrival!.stage).toBe('desk');
    put(p, 60, 21);
    expect(E.player.use(p)?.text).toContain('адрес');
    put(p, 46, 40);
    run(0.2);
    expect(E.player.arrival).toBe(null);
    expect(S.ctx.access.allowed(p, 'entry')).toBe('no');
  }, 60_000);
});
