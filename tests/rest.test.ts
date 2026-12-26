import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { GameMap } from '../src/world/GameMap';
import { T } from '../src/world/tiles';
import { Supports, type Support } from '../src/world/supports';
import { RestPoses, leanOn, mayRest } from '../src/entities/pixel/restPose';
import { Character } from '../src/entities/Character';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { WallStand, wallBy } from '../src/ai/leaning';
import { frameGrid, newFrame, type Hand } from '../src/entities/pixel/pixelPawn';
import { lookCatalog } from '../src/dev/pixelLooks';
import { REST } from '../src/config/rest';
import { PIXEL } from '../src/config/pixelPawns';
import { STREET } from '../src/config/street';
import type { FactionId } from '../src/config/factions';

const TS = 16;
/** Комната 20×20: пол, по краю — стена; paint — свои клетки. */
function room(paint: Record<string, number> = {}): GameMap {
  const n = 20;
  const tiles = new Uint8Array(n * n).fill(T.FLOOR);
  for (let i = 0; i < n; i++) for (const k of [i, (n - 1) * n + i, i * n, i * n + n - 1]) tiles[k] = T.WALL;
  for (const [k, t] of Object.entries(paint)) {
    const [x, y] = k.split(',').map(Number);
    tiles[y * n + x] = t;
  }
  return new GameMap(n, n, TS, tiles, new Uint8Array(n * n), [], [], 1, 'комната');
}
const man = (x: number, y: number, view: number, faction: FactionId = 'citizen', rank = 0, id = 5): Character => {
  const c = new Character({ id, faction, name: '', cid: '', x, y });
  c.rank = rank;
  c.view = view;
  c.facing = (view * Math.PI) / 4;
  return c;
};
const at = (list: Support[], side: number): Support | undefined => list.find((s) => s.side === side);
/** Ведёт позу по 60 кадров в секунду до момента t. */
function run(p: RestPoses, c: Character, from: number, to: number) {
  for (let t = from; t <= to + 1e-9; t += 1 / 60) p.update(c, t);
  return p.at(c);
}

describe('опоры', () => {
  test('стена — высокая, прилавок — низкий, дверь и вода — не опора, дальняя стена — тоже', () => {
    const s = new Supports(room({ '9,11': T.BARRIER, '10,11': T.BARRIER, '4,9': T.WATER, '4,10': T.WATER }));
    // У северной стены: подошвы в 16 px от её низа.
    const top = s.around(8 * TS, TS + 3.8, []);
    expect(at(top, 6)).toMatchObject({ low: false });
    expect(at(top, 6)!.gap).toBeCloseTo(3.8 + PIXEL.footY, 5);
    // Прилавок снизу.
    const desk = s.around(10 * TS, 11 * TS - PIXEL.footY - 4, []);
    expect(at(desk, 2)).toMatchObject({ low: true });
    expect(at(desk, 2)!.gap).toBeCloseTo(4, 5);
    // Посреди комнаты и у воды — не к чему.
    expect(s.around(8 * TS, 8 * TS, [])).toEqual([]);
    expect(s.around(5 * TS + 8, 9 * TS, [])).toEqual([]);
    const door = new Supports(room({ '7,0': T.DOOR, '8,0': T.DOOR }));
    expect(at(door.around(8 * TS, TS + 3.8, []), 6)).toBeUndefined();
  });

  test('фонарь сбоку ближе стены — опора он', () => {
    const s = new Supports(room(), [], [{ x: 8 * TS + 9, y: TS + 4, r: 1.5 }]);
    const o = at(s.around(8 * TS, TS + 3.8, []), 0)!;
    expect(o.post).toBe(true);
    expect(leanOn(o, 2)).toBe('side');
  });

  test('спиной и плечом — к стене, руками — на прилавок; лицом в стену не стоят', () => {
    const wall: Support = { side: 6, gap: 16, low: false, post: false };
    expect([2, 1, 3].map((v) => leanOn(wall, v))).toEqual(['back', 'back', 'back']);
    expect(leanOn(wall, 0)).toBe('side');
    expect(leanOn(wall, 6)).toBeNull();
    const desk: Support = { side: 2, gap: 4, low: true, post: false };
    expect(leanOn(desk, 2)).toBe('front');
    expect(leanOn(desk, 6)).toBeNull();
    expect(leanOn({ ...wall, side: 2 }, 6)).toBeNull();
  });
});

describe('стоят — живые', () => {
  const poses = (): RestPoses => {
    const p = new RestPoses();
    p.supports = new Supports(room({ '9,11': T.BARRIER, '10,11': T.BARRIER }));
    return p;
  };

  test('постоял у стены — прислонился: придвинут к ней и не проходит сквозь; пошёл — сразу обычный', () => {
    const p = poses();
    const c = man(8 * TS, TS + 3.8, 2);
    // Шёл и остановился: сперва стоит как шёл.
    c.wantX = 80;
    p.update(c, -0.1);
    c.wantX = 0;
    expect(run(p, c, 0, 0.4)).toBeNull();
    const r = run(p, c, 0.4, 5)!;
    expect(r.kind).toBe('back');
    expect(r.amt).toBe(1);
    // Подошвы — ниже края стены, на REST.stand.back.
    expect(c.y + PIXEL.footY + r.dy - TS).toBeCloseTo(REST.stand.back, 4);
    c.wantX = 80;
    run(p, c, 5, 5 + REST.leave + 0.05);
    expect(p.at(c)).toBeNull();
    expect(Math.abs(p.shift(c).dx) + Math.abs(p.shift(c).dy)).toBe(0);
  });

  test('впервые попал в кадр — уже стоит в позе, а не расслабляется на глазах; игрок — нет', () => {
    const r = poses().update(man(8 * TS, TS + 3.8, 2), 100)!;
    expect(r).toMatchObject({ kind: 'back', amt: 1 });
    const me = new Character({ id: 5, faction: 'citizen', name: '', cid: '', x: 8 * TS, y: TS + 3.8, isPlayer: true });
    me.view = 2;
    expect(poses().update(me, 100)).toBeNull();
  });

  test('за прилавком: ноги скрыты, руки на нём', () => {
    const p = poses();
    const c = man(10 * TS, 11 * TS - PIXEL.footY - 4, 2, 'cwu');
    const r = run(p, c, 0, 5)!;
    expect(r.kind).toBe('front');
    expect(r.cut).not.toBeNull();
    // Срез — по краю прилавка.
    expect(c.y + PIXEL.footY + r.dy - (PIXEL.ground - r.cut!) * PIXEL.unit).toBeCloseTo(11 * TS, 0);
  });

  test('Легион стоит неподвижно; старшие ВС не прислоняются; прицел, тревога, арест — не до поз', () => {
    const p = poses();
    expect(run(p, man(8 * TS, TS + 3.8, 2, 'ota'), 0, 6)).toBeNull();
    expect(run(p, man(8 * TS, TS + 3.8, 2, 'cp', REST.strictRank), 0, 6)!.kind).toBe('free');
    expect(run(p, man(8 * TS, TS + 3.8, 2, 'cp', 0), 0, 6)!.kind).toBe('back');
    const c = man(8 * TS, 8 * TS, 2);
    expect(mayRest(c, 10)).toBe(true);
    c.aiming = true;
    expect(mayRest(c, 10)).toBe(false);
    c.aiming = false;
    c.law.phase = 'ordered';
    expect(mayRest(c, 10)).toBe(false);
  });

  test('руки переходят ступенями, без скачка через всё тело, и дают немного разных картинок; во всех сторонах — в пределах тела', () => {
    const p = new RestPoses();
    for (const view of [0, 1, 2, 4, 6]) for (const id of [3, 8, 21]) {
      const c = man(0, 0, view, 'citizen', 0, id);
      let prev: Hand[] = [];
      const pics = new Set<string>();
      for (let t = 0; t < 70; t += 1 / 60) {
        const r = p.update(c, t);
        const out: Hand[] = [];
        if (r) p.pushArms(c, r, t, out, null, '#fff');
        out.sort((a, b) => a.arm!.localeCompare(b.arm!));
        if (out.length && prev.length) out.forEach((h, i) => expect(Math.hypot(h.x - prev[i].x, h.y - prev[i].y), `${view} ${id} ${t.toFixed(2)}`).toBeLessThan(8));
        for (const h of out) {
          expect(h.x).toBeGreaterThan(-2);
          expect(h.x).toBeLessThan(27);
          expect(h.y).toBeGreaterThan(2);
          expect(h.y).toBeLessThan(28);
        }
        pics.add(out.map((h) => [h.x, h.y, h.ex!, h.ey!].map(Math.round).join()).join('|'));
        prev = out;
      }
      // Стойка держится 7–16 с: за 70 с — до десятка смен по steps.blend картинок и несколько жестов.
      expect(pics.size, `${view} ${id}`).toBeLessThan(60);
    }
  });

  test('за минуту человек меняет стойку: ноги и голова не застыли', () => {
    for (const id of [3, 5, 8, 13, 21, 34]) {
      const p = new RestPoses();
      const c = man(0, 0, 2, 'citizen', 0, id);
      let was = '';
      let changes = 0;
      for (let t = 0; t < 60; t += 1 / 30) {
        const r = p.update(c, t)!;
        const now = `${r.legs}${r.look}`;
        if (was && now !== was) changes++;
        was = now;
      }
      expect(changes, String(id)).toBeGreaterThan(5);
    }
  });

  test('новые ноги, поворот головы и руки за спиной — свои рисунки', () => {
    const look = lookCatalog()[0].look;
    const pic = (e: object): string => frameGrid(look, { ...newFrame(), ...e }).c.join();
    for (const dir of ['S', 'N', 'E'] as const) {
      const legs = (['', 'left', 'right', 'cross', 'prop', 'back'] as const).map((rest) => pic({ dir, rest }));
      expect(new Set(legs).size, dir).toBe(6);
    }
    expect(pic({ dir: 'S', look: 1 })).not.toBe(pic({ dir: 'S' }));
    expect(pic({ dir: 'S', look: 1 })).not.toBe(pic({ dir: 'S', look: -1 }));
    const hands = [{ x: 11, y: 22, ex: 5, ey: 20, arm: 'A', color: '#ffccaa' }, { x: 13, y: 22, ex: 19, ey: 20, arm: 'B', color: '#ffccaa' }];
    expect(pic({ dir: 'N', hands, over: true })).not.toBe(pic({ dir: 'N', hands }));
  });
});

describe('постоять у стены', () => {
  test('места — у стен домов, не у дверей и не ближе every друг к другу; выключено — занятия нет', () => {
    const sim = makeSim(12345, { features: { lounge: true } });
    const st = sim.ctx.street!;
    expect(st.leaning).toBe(true);
    expect(st.leans.length).toBeGreaterThan(100);
    for (const s of st.leans.slice(0, 200)) expect(wallBy(sim.map, sim.nav.worldX(s.anchor), sim.nav.worldY(s.anchor))).toEqual(s.side);
    expect(makeSim(12345).ctx.street!.leaning).toBe(false);
  });

  test('житель подходит вплотную, стоит спиной или боком к стене и освобождает место', () => {
    const sim = makeSim(12345, { features: { lounge: true, footprint: true } });
    const st = sim.ctx.street!;
    const spot = st.leans.find((s) => s.side.ny === 1)!;
    const c = new Character({ id: sim.entities.allocId(), faction: 'citizen', name: 'Стоящий', cid: '00001', x: spot.x, y: spot.y });
    sim.entities.add(c);
    const b = new CitizenBrain(c, sim.ctx);
    c.brain = b;
    for (let i = 0; i < 30; i++) sim.step();
    b.fsm.change('lounge');
    let stood = 0;
    let near = Infinity;
    for (let i = 0; i < 60 * 90 && b.fsm.current === 'lounge'; i++) {
      sim.step();
      if (!b.stayUntil || c.moveSpeed > 4 || !b.leanSpot) continue;
      const s = b.leanSpot.side;
      stood++;
      near = Math.min(near, s.nx ? Math.abs(c.x - s.edge) - c.bodyRadius : c.y + c.wallDy - c.bodyRadius - s.edge);
    }
    expect(stood).toBeGreaterThan(60 * STREET.lounge.time[0] * 0.8);
    expect(near).toBeLessThan(2.5);
    expect(near).toBeGreaterThan(-0.1);
    expect(st.leans.some((s) => s.taken === c)).toBe(b.fsm.current === 'lounge');
  });

  test('оттеснили — возвращается к стене, но не топчется без конца', () => {
    const sim = makeSim(12345, { features: { lounge: true } });
    const c = man(100, 100, 2);
    const w = new WallStand();
    let drives = 0;
    const mover = { yieldFrom: null, drive: () => drives++ } as never;
    w.set({ nx: 0, ny: 1, edge: 0 }, 0);
    for (let t = 0; t < 4; t += 1 / 60) w.update(c, mover, t);
    // Не дошёл за отведённое время — ждёт, потом пробует ещё раз.
    expect(drives).toBeGreaterThan(60);
    expect(drives).toBeLessThan(60 * 4);
    expect(sim.ctx.street!.leans.length).toBeGreaterThan(0);
  });
});
