/** Боевые позы пешки (entities/pixel/combatPose.ts, jointLegs.ts; docs/rendering.md «Боевые позы»). */
import { describe, expect, test } from 'vitest';
import { Character } from '../src/entities/Character';
import { CombatPoses, twisted } from '../src/entities/pixel/combatPose';
import { animOf } from '../src/entities/poses';
import { isWalking } from '../src/entities/gait';
import { legsPose, type JointLegs } from '../src/entities/pixel/jointLegs';
import { bendAt, frameGrid, newFrame, upperShift, type PixelFrame } from '../src/entities/pixel/pixelPawn';
import type { PawnDir } from '../src/entities/PawnRenderer';
import type { Grid } from '../src/entities/pixel/grid';
import { STANCE } from '../src/config/stance';
import { MELEE } from '../src/config/melee';
import { HITBOX } from '../src/config/hitbox';
import { PIXEL } from '../src/config/pixelPawns';
import { DASH } from '../src/config/dash';
import { lookCatalog } from '../src/dev/pixelLooks';

const person = (weapon: string | null = null): Character => {
  const c = new Character({ id: 7, faction: weapon ? 'rebel' : 'citizen', name: '', cid: '', x: 0, y: 0 });
  c.weapon = weapon as Character['weapon'];
  c.view = c.legView = 0;
  c.facing = 0;
  return c;
};
/** Кадры позы от t0 до t1 с шагом 1/60 с. */
function play(P: CombatPoses, c: Character, t0: number, t1: number, act?: (t: number) => void) {
  const out: { t: number; legs: string; frame: number; hunch: number; sink: number; twist: number; legView: number }[] = [];
  for (let t = t0; t < t1; t += 1 / 60) {
    act?.(t);
    const o = P.update(c, animOf(c, t, isWalking(c), c.aiming), isWalking(c), false, t);
    out.push({ t, legs: o.legs, frame: o.frame, hunch: o.hunch, sink: o.sink, twist: o.twist, legView: o.legView });
  }
  return out;
}
const walk = (c: Character): void => {
  c.gaitVx = c.wantX = 70;
};
/** Житель, спецназовец ВС, солдат — разная одежда и щитки. */
const LOOKS = ((all) => [0, Math.floor(all.length / 3), Math.floor((all.length * 2) / 3)].map((i) => all[i].look))(lookCatalog());
const lowest = (g: Grid): number => {
  for (let y = g.h - 1; y >= 0; y--) for (let x = 0; x < g.w; x++) if (g.px(x, y)) return y - g.oy;
  return -1;
};

describe('присед', () => {
  test('садится по ступеням, чуть просев, и встаёт; с оружием — на колено, без — на корточки', () => {
    for (const w of [null, 'ak74']) {
      const c = person(w);
      const P = new CombatPoses();
      play(P, c, 10, 10.2);
      c.crouch = true;
      const down = play(P, c, 10.2, 11);
      const drops = down.map((o) => (o.legs ? legsPose(o.legs as JointLegs, o.frame).drop : 0));
      expect(new Set(drops).size).toBeGreaterThan(3);
      expect(Math.max(...drops)).toBe(5);
      expect(drops[drops.length - 1]).toBe(4);
      expect(down[down.length - 1].legs).toBe(w ? 'crouch' : 'squat');
      // Ни одного прыжка больше чем на две ступени за кадр.
      for (let i = 1; i < drops.length; i++) expect(Math.abs(drops[i] - drops[i - 1])).toBeLessThanOrEqual(2);
      c.crouch = false;
      const up = play(P, c, 11, 11.8);
      expect(up[up.length - 1].legs).toBe('');
    }
  });
  test('вприсядку ноги переступают, пятки у земли; встаёт на ходу без скачка', () => {
    const c = person();
    const P = new CombatPoses();
    c.crouch = true;
    walk(c);
    expect(play(P, c, 10, 10.5).pop()!.legs).toBe('sneak');
    const feet = Array.from({ length: STANCE.sneak.frames }, (_, i) => legsPose('sneak', i));
    expect(new Set(feet.map((p) => Math.round(p.near.f * 10))).size).toBeGreaterThan(5);
    for (const p of feet) expect(Math.min(p.near.lift ?? 0, p.far.lift ?? 0)).toBe(0);
    c.crouch = false;
    const up = play(P, c, 10.5, 11);
    expect(up.some((o) => o.legs === '' && o.sink > 0)).toBe(true);
    expect(up.pop()!.sink).toBe(0);
  });
  test('рисунок присевшего — на высоте его хитбокса', () => {
    const dy = (HITBOX.crouch[0].y0 - HITBOX.stand[0].y0) / PIXEL.unit;
    expect(Math.abs(upperShift('crouch', 0) - dy)).toBeLessThan(0.6);
    expect(upperShift('squat', 0)).toBe(upperShift('crouch', 0));
  });
});

describe('бой', () => {
  const swing = (style: keyof typeof MELEE.styles, n: number, weapon: string | null) => {
    const c = person(weapon);
    c.view = c.legView = 2;
    c.facing = Math.PI / 2;
    c.melee.engaged = true;
    const s = MELEE.styles[style][n];
    c.melee.attack = { style, weapon: c.weapon, strike: s, step: n, aim: null, start: 10, at: 10 + s.windup, end: 10 + s.windup + s.recover, done: false, hit: false, broken: false };
    return play(new CombatPoses(), c, 10, 10 + s.windup + s.recover - 0.001);
  };
  test('удар: замах — вес назад, выпад вперёд, возврат; плечи разворачиваются', () => {
    for (const [style, w] of [['fists', null], ['baton', 'stunstick'], ['blade', 'knife']] as const) {
      for (let n = 0; n < MELEE.styles[style].length; n++) {
        const f = swing(style, n, w);
        expect(f.every((o) => o.legs === 'lunge')).toBe(true);
        expect([...new Set(f.map((o) => o.frame))]).toEqual([0, 1, 2]);
        expect(f[0].hunch).toBeLessThan(0);
        expect(Math.max(...f.map((o) => o.hunch))).toBeGreaterThan(1);
        expect(new Set(f.map((o) => twisted(2, o.twist))).size).toBeGreaterThan(1);
      }
    }
  });
  test('стойка пружинит, целится — ноги врозь, под огнём пригнулся', () => {
    const c = person();
    c.melee.engaged = true;
    const g = play(new CombatPoses(), c, 10, 12);
    expect([...new Set(g.map((o) => `${o.legs}${o.frame}`))].sort()).toEqual(['guard0', 'guard1']);
    const s = person('ak74');
    s.aiming = true;
    const P = new CombatPoses();
    expect(play(P, s, 10, 10.1).pop()).toMatchObject({ legs: 'brace', frame: 0 });
    // Выстрел — толчок в плечо, коротко.
    s.recoil += 3;
    const shot = play(P, s, 10.1, 10.4);
    expect(shot[0].frame).toBe(1);
    expect(shot.pop()!.frame).toBe(0);
    s.suppress = 1;
    expect(play(P, s, 10.4, 10.5).pop()!.frame).toBe(2);
  });
  test('попали спереди — откинуло и отступил, сзади — бросило вперёд; на ходу ноги идут дальше', () => {
    const hit = (ang: number, moving = false) => {
      const c = person('ak74');
      c.lastHurt = 10;
      c.hurtAng = ang;
      c.hurtPower = 30;
      if (moving) walk(c);
      return play(new CombatPoses(), c, 10, 10.6);
    };
    const front = hit(Math.PI);
    expect(front[0]).toMatchObject({ legs: 'reel', frame: 0 });
    expect(front[0].hunch).toBeLessThan(0);
    const back = hit(0);
    expect(back[0]).toMatchObject({ legs: 'reel', frame: 2 });
    expect(back[0].hunch).toBeGreaterThan(0);
    expect(front.pop()!.legs).toBe('');
    expect(hit(Math.PI, true)[0].legs).toBe('');
  });
});

describe('рывки', () => {
  const dashing = (kind: 'dash' | 'slide' | 'dive', ang: number) => {
    const c = person('ak74');
    const M = DASH.moves[kind];
    const d = { kind, dx: Math.cos(ang), dy: Math.sin(ang), ang, v0: M.v0, v1: M.v1, time: M.time, rest: M.rest, t: 0, pvx: 0, pvy: 0, puff: 0 };
    c.dash = d;
    if (kind !== 'dash') c.crouch = true;
    const P = new CombatPoses();
    const f = play(P, c, 10, 10 + M.time + M.rest, (t) => (d.t = t - 10));
    c.dash = null;
    return { f, after: play(P, c, 10 + M.time + M.rest, 10.05 + M.time + M.rest) };
  };
  test('рывок: толчок, полёт, приземление, выпрямился; спиной вперёд — свои кадры, вбок — ноги по ходу', () => {
    const fwd = dashing('dash', 0);
    expect([...new Set(fwd.f.map((o) => o.frame))]).toEqual([0, 1, 2]);
    expect(fwd.after[0]).toMatchObject({ legs: 'leap', frame: 3 });
    expect([...new Set(dashing('dash', Math.PI).f.map((o) => o.frame))]).toEqual([4, 5, 6]);
    expect(dashing('dash', Math.PI / 2).f[0].legView).toBe(2);
  });
  test('подкат и нырок кончаются на колене — без повторного приседания', () => {
    for (const kind of ['slide', 'dive'] as const) {
      const { f, after } = dashing(kind, 0);
      expect(f[f.length - 1].legs).toBe('crouch');
      expect(after.every((o) => o.legs === 'crouch' && (o.frame === 0 || o.frame === 5))).toBe(true);
    }
  });
});

describe('рисунок', () => {
  const KINDS: [JointLegs, number][] = [['crouch', 6], ['squat', 6], ['sneak', 8], ['guard', 3], ['lunge', 3], ['brace', 3], ['reel', 3], ['leap', 7]];
  test('все позы со всех сторон: подошвы у земли, ничего ниже неё, корпус связан с ногами', () => {
    for (const look of LOOKS) for (const [legs, n] of KINDS) for (let frame = 0; frame < n; frame++) {
      for (const [dir, turn] of [['E', 0], ['S', 1], ['S', 0], ['S', -1], ['W', 0], ['N', -1], ['N', 0], ['N', 1]] as [PawnDir, number][]) {
        const f: PixelFrame = { ...newFrame(), dir, turn, legs, frame, hunch: legsPose(legs, frame).hunch };
        const g = frameGrid(look, f);
        const name = `${legs}${frame} ${dir}${turn}`;
        const y = lowest(g);
        // Нижняя строка — контур под подошвой; в полёте рывка ступни подняты.
        expect(y, name).toBeLessThanOrEqual(PIXEL.ground + 1);
        expect(y, name).toBeGreaterThanOrEqual(PIXEL.ground - (legs === 'leap' ? 4 : 1));
        // Без пустой строки между корпусом и ногами.
        for (let r = 14; r < PIXEL.ground - 4; r++) {
          let any = false;
          for (let x = 0; x < g.w; x++) any ||= !!g.px(x, r + g.oy);
          expect(any, `${name}, строка ${r}`).toBe(true);
        }
      }
    }
  });
  test('согнут в поясе: пояс на месте, голова дальше плеч, запад — зеркально', () => {
    expect(bendAt(3, 1, 24)).toBe(0);
    expect(bendAt(3, 1, 8)).toBe(3);
    expect(bendAt(3, 1, 18)).toBeLessThan(3);
    expect(bendAt(3, -1, 8)).toBe(-3);
    expect(bendAt(2, 0, 8)).toBe(0);
  });
});
