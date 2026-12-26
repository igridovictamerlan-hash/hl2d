import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { poiWorld } from '../src/systems/Population';
import { createCharacter } from '../src/entities/factory';
import { newFall, pushOf, type Fall, type FallZone } from '../src/entities/fall';
import { DOLL_POINTS, Doll, J } from '../src/entities/ragdoll';
import { bloodOn } from '../src/entities/wounds';
import { animOf } from '../src/entities/poses';
import { Gore } from '../src/world/Gore';
import { RAGDOLL } from '../src/config/ragdoll';
import { GORE } from '../src/config/gore';
import { PAWN } from '../src/config/pawns';
import type { Character } from '../src/entities/Character';

const base: Fall = { at: 0, ang: 0, push: 60, vx: 0, vy: 0, zone: 'torso', faint: false, dir: 'S', low: false, size: 1, seed: 1, weapon: 'ak74', jolts: [] };
const ZONES: FallZone[] = ['head', 'torso', 'arm', 'leg', 'blast'];
/** Проиграть падение: высота таза и точки по кадрам. */
function play(f: Partial<Fall>, secs = 3): { doll: Doll; hip: number[]; at: Float64Array } {
  const doll = new Doll({ ...base, jolts: [], ...f }, 0, 0);
  const hip: number[] = [];
  for (let t = 0; t <= secs; t += 1 / 60) {
    doll.advance(t);
    hip.push(doll.z[J.hip]);
  }
  const at = new Float64Array(DOLL_POINTS * 2);
  doll.project(at);
  return { doll, hip, at };
}

describe('волокут раненого (entities/haul.ts)', () => {
  /** Тащит из (hx, hy) со скоростью v в сторону ang secs секунд; тело — в 20 px позади. */
  function pull(ang: number, secs: number, litter = false, seed = 3) {
    const doll = new Doll({ ...base, jolts: [], seed, ang: seed }, 0, 0);
    doll.advance(3);
    const ux = -Math.cos(ang);
    const uy = -Math.sin(ang);
    let max = 0;
    for (let k = 0; k <= secs * 60; k++) {
      const d = (k / 60) * 46;
      const nx = doll.x[J.neck];
      const ny = doll.y[J.neck];
      doll.haul({ wx: -ux * d, wy: -uy * d, x: -ux * 8, y: -uy * 8, z: 6.5, ux, uy, litter });
      doll.advance(3 + k / 60);
      if (k > 1) max = Math.max(max, Math.hypot(doll.x[J.neck] - nx, doll.y[J.neck] - ny));
    }
    return { doll, ux, uy, max };
  }

  test('в любую сторону: шея в руках, таз и ноги тянутся следом, ничего не рвётся', () => {
    for (let k = 0; k < 8; k++) {
      const { doll, ux, uy, max } = pull((k / 8) * Math.PI * 2, 2.5, false, k + 1);
      expect(Math.hypot(doll.x[J.neck] + ux * 8, doll.y[J.neck] + uy * 8)).toBeLessThan(0.6);
      const along = (i: number) => doll.x[i] * ux + doll.y[i] * uy;
      expect(along(J.hip)).toBeGreaterThan(along(J.neck) + 2);
      expect((along(J.footA) + along(J.footB)) / 2).toBeGreaterThan(along(J.hip) + 2);
      // Взялся — плавно, а не рывком через всё тело.
      expect(max).toBeLessThan(6);
      for (let i = 0; i < DOLL_POINTS; i++) expect(Number.isFinite(doll.x[i]) && doll.z[i] > -0.5).toBe(true);
    }
  });

  test('тащащий встал — тело успокаивается (и крупное, легионера) и больше не пересчитывается', () => {
    for (const size of [1, 1.125]) {
      const doll = new Doll({ ...base, jolts: [], size }, 0, 0);
      doll.advance(3);
      for (let k = 0; k <= 240; k++) {
        const d = Math.min(k, 90) * 0.7;
        doll.haul({ wx: d, wy: 0, x: 8, y: 0, z: 6.5, ux: -1, uy: 0, litter: false });
        doll.advance(3 + k / 60);
      }
      expect(doll.moving).toBe(false);
    }
  });

  test('на волокуше лежит ровно вдоль неё; отпустили — остаётся, где бросили, и успокаивается', () => {
    const { doll, ux, uy } = pull(0.7, 2, true);
    const off = (i: number) => Math.abs(doll.x[i] * -uy + doll.y[i] * ux);
    expect(off(J.hip)).toBeLessThan(0.8);
    expect(off(J.footA)).toBeLessThan(3);
    const x = doll.x[J.hip];
    doll.haul(null);
    doll.advance(5);
    doll.advance(9);
    expect(doll.moving).toBe(false);
    expect(Math.abs(doll.x[J.hip] - x)).toBeLessThan(6);
  });
});

describe('падение тела по суставам', () => {
  test('падает с инерцией, а не за миг: ещё на ногах через 0,1 с, лежит к секунде', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const { doll, hip } = play({ seed });
      expect(hip[6]).toBeGreaterThan(hip[0] * 0.6);
      expect(hip[60]).toBeLessThan(hip[0] * 0.45);
      expect(doll.moving).toBe(false);
    }
  });

  test('любой удар в любую сторону: улеглось в пределах видимого места гибели, без провалов под землю и NaN', () => {
    for (const zone of ZONES) {
      for (let k = 0; k < 16; k++) {
        const blast = zone === 'blast';
        const { doll, at } = play({ zone, seed: k * 77 + 5, ang: (k / 16) * Math.PI * 2, push: blast ? RAGDOLL.push.blast : RAGDOLL.push.max, dir: (['S', 'N', 'E', 'W'] as const)[k % 4] });
        for (const v of at) expect(Number.isFinite(v)).toBe(true);
        for (let i = 0; i < DOLL_POINTS; i++) expect(doll.z[i]).toBeGreaterThan(-0.5);
        expect(doll.moving).toBe(false);
        // Таз — у места гибели (там хитбокс и вещи), тело не длиннее роста.
        expect(Math.abs(at[J.hip * 2])).toBeLessThan((blast ? RAGDOLL.blastReach : RAGDOLL.reach) + 8);
        expect(Math.hypot(at[J.head * 2] - at[J.hip * 2], at[J.head * 2 + 1] - at[J.hip * 2 + 1])).toBeLessThan(20);
      }
    }
  });

  test('одно падение всегда одинаково; разные — разные', () => {
    const a = play({ seed: 9 }).at;
    expect([...play({ seed: 9 }).at]).toEqual([...a]);
    expect([...play({ seed: 10 }).at]).not.toEqual([...a]);
  });

  test('увидели поздно — сразу лежит', () => {
    const doll = new Doll({ ...base, jolts: [] }, 0, 0);
    doll.advance(60);
    expect(doll.moving).toBe(false);
    expect(doll.z[J.hip]).toBeLessThan(6);
  });

  test('лежащее тело вздрагивает от взрыва рядом', () => {
    const f: Fall = { ...base, jolts: [] };
    const doll = new Doll(f, 0, 0);
    doll.advance(5);
    const x = doll.x[J.hip] + doll.x[J.head];
    f.jolts.push({ at: 5, ang: 0, push: 120, zone: 'blast' });
    let moved = false;
    for (let t = 5; t < 7; t += 1 / 60) moved = doll.advance(t) || moved;
    expect(moved).toBe(true);
    expect(doll.x[J.hip] + doll.x[J.head]).toBeGreaterThan(x);
    expect(doll.moving).toBe(false);
  });

  test('сильнее урон — сильнее толчок, но не в полёт', () => {
    expect(pushOf(60)).toBeGreaterThan(pushOf(20));
    expect(pushOf(1000)).toBe(RAGDOLL.push.max);
  });
});

/** Два бойца без мозга на площади. */
function duel() {
  const sim = makeSim(12345, { features: { weight: true, tempo: true, impact: true } });
  sim.war.command.paused = true;
  sim.insurgency.paused = true;
  const p = poiWorld(sim.ctx, 'plaza_center')!;
  const man = (faction: 'cp' | 'rebel', dx: number): Character => {
    const a = sim.nav.nearestWalkable(p.x + dx, p.y, 4);
    const c = createCharacter(sim.entities, sim.ctx.rng, faction, sim.nav.worldX(a), sim.nav.worldY(a));
    c.brain = null;
    return c;
  };
  return { sim, a: man('cp', -80), b: man('rebel', 0) };
}

describe('кровь', () => {
  test('попадание — капли, капли — пятна; убитый — лужа; бой от этого не меняется', () => {
    const run = (withGore: boolean) => {
      const { sim, a, b } = duel();
      const gore = withGore ? new Gore() : null;
      const look = { drops: 0, pools: 0, stains: 0 };
      const step = (n: number) => {
        for (let i = 0; i < n; i++) {
          sim.step();
          gore?.update(sim.combat, sim.entities.list, sim.map, 1 / 60);
          if (gore) look.drops = Math.max(look.drops, gore.stats.drops);
        }
      };
      step(5);
      sim.combat.applyHit(b, 'm4a4', 'torso', a);
      step(60);
      b.health = 1;
      sim.combat.applyHit(b, 'ak74', 'head', a);
      step(240);
      look.pools = gore?.stats.pools ?? 0;
      look.stains = gore?.stats.stains ?? 0;
      return { look, dead: !b.alive || b.downed, next: sim.ctx.rng.next(), x: b.x, decals: sim.combat.decals.length };
    };
    const on = run(true);
    const off = run(false);
    expect(on.dead).toBe(true);
    expect(on.look.drops).toBeGreaterThan(5);
    expect(on.look.stains).toBeGreaterThan(10);
    expect(on.look.pools).toBeGreaterThan(0);
    expect([on.next, on.x, on.decals]).toEqual([off.next, off.x, off.decals]);
  });

  /** Вести b за собой на dist px вправо от места: сколько пятен прибавилось на отрезках по 100 px. */
  const haul = (how: 'drag' | 'stretcher' | 'walk', dist: number): number[] => {
    const { sim, b } = duel();
    const gore = new Gore();
    if (how === 'walk') b.lastHurt = sim.combat.now;
    else {
      sim.combat.down(b, null);
      b.evacStable = how === 'stretcher';
      b.draggedBy = b;
    }
    const out: number[] = [];
    let was = 0;
    for (let x = 0; x < dist; x += 2) {
      b.x += 2;
      // Капает раз в 6 px — куда чаще, чем в игре.
      if (x % 6 === 0) (sim.combat as unknown as { drip(c: Character, ...a: number[]): void }).drip(b, 6, 4, 0.4, 0.8);
      gore.update(sim.combat, [b], null, 1 / 60);
      if ((x + 2) % 100 === 0) {
        out.push(gore.stats.stains - was);
        was = gore.stats.stains;
      }
    }
    return out;
  };

  test('за раненым — короткий след: полоса и капли сходят на нет, а не тянутся через город', () => {
    const drag = haul('drag', 1000);
    expect(drag[0]).toBeGreaterThan(8);
    expect(drag.slice(2).every((n) => n === 0)).toBe(true);
    const walk = haul('walk', 1000);
    expect(walk[0]).toBeGreaterThan(5);
    expect(walk[1]).toBeLessThan(walk[0]);
    expect(walk.slice(2).every((n) => n === 0)).toBe(true);
  });

  test('перевязанного несут на носилках — следа нет совсем', () => {
    expect(haul('stretcher', 1000).every((n) => n === 0)).toBe(true);
  });

  test('пятен в куске — не больше предела, clear смывает всё', () => {
    const { sim, a, b } = duel();
    const gore = new Gore();
    for (let i = 0; i < 400; i++) {
      b.health = b.maxHealth;
      sim.combat.emit('hit', b.x, b.y, 0, 'rifle', a, b, 'torso', 60, false);
      gore.update(sim.combat, sim.entities.list, sim.map, 1 / 60);
      sim.step();
    }
    expect(gore.stats.drops).toBeLessThanOrEqual(GORE.drop.max);
    expect(gore.stats.stains).toBeLessThanOrEqual(GORE.max * 9);
    gore.clear();
    expect(gore.stats).toEqual({ drops: 0, stains: 0, pools: 0, canvases: 0 });
  });

  test('на раненом — пятна, чем тяжелее, тем больше; вылечился — сошли', () => {
    const { sim, a, b } = duel();
    expect(bloodOn(b)).toBeNull();
    b.health = b.maxHealth;
    sim.combat.damage(b, b.maxHealth * 0.2, a, 'torso');
    const one = bloodOn(b)!.length;
    expect(one).toBeGreaterThan(0);
    for (let i = 0; i < 3; i++) {
      sim.step();
      sim.combat.damage(b, b.maxHealth * 0.2, a, 'leg');
      bloodOn(b);
    }
    expect(bloodOn(b)!.length).toBeGreaterThan(one);
    b.health = b.maxHealth;
    expect(bloodOn(b)).toBeNull();
  });
});

describe('реакция живого на попадание', () => {
  test('в голову запрокидывает сильнее, чем в корпус; в ногу — валит навстречу; быстро проходит', () => {
    const { sim, a, b } = duel();
    const at = (zone: 'head' | 'torso' | 'leg', dt: number): number => {
      b.health = b.maxHealth;
      b.lastHurt = -1e9;
      const still = animOf(b, 100 + dt, false, false).lean;
      b.lastHurt = 100;
      b.hurtPower = 30;
      b.hurtAng = 0;
      b.lastZone = zone;
      return animOf(b, 100 + dt, false, false).lean - still;
    };
    expect(a.alive && sim.combat.now >= 0).toBe(true);
    expect(at('head', 0.03)).toBeGreaterThan(at('torso', 0.03));
    expect(at('torso', 0.03)).toBeGreaterThan(0.05);
    expect(at('leg', 0.03)).toBeLessThan(-0.05);
    expect(Math.abs(at('head', PAWN.anim.hurt.time + 0.01))).toBeLessThan(1e-9);
  });
});

test('newFall берёт скорость, сторону и ствол человека', () => {
  const { b } = duel();
  b.vx = 40;
  const f = newFall(b, 3, 1, 50, 'arm');
  expect([f.at, f.ang, f.push, f.vx, f.zone, f.faint]).toEqual([3, 1, 50, 40, 'arm', false]);
  expect(newFall(b, 3, 1, 0, null).faint).toBe(true);
});
