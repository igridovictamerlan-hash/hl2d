import { describe, expect, test } from 'vitest';
import { combatLab } from './combatLab';
import { Mover } from '../src/ai/Mover';
import { followAt, type FollowState } from '../src/ai/following';
import { followColumn } from '../src/ai/Tactics';
import { PrisonerBrain } from '../src/ai/brains/PrisonerBrain';
import { faceMovement } from '../src/ai/facing';
import { LAW } from '../src/config/law';
import { HQ } from '../src/config/headquarters';
import type { Character } from '../src/entities/Character';
import type { AiContext } from '../src/ai/AiContext';

/** Идти следом и в погоню — ровным шагом: без остановок на пересчёт пути и без «догнал — встал — догоняет». */
describe('следом без рывков', () => {
  type Step = (self: Character, ctx: AiContext, mover: Mover, dt: number) => void;

  /** Ведущий идёт змейкой по открытому полю со скоростью speed; за ним — тот, кого ведёт step. */
  function run(speed: number, step: (lead: Character) => Step, put = -60) {
    const w = combatLab({});
    const lead = w.put('cp', 0, 0);
    let t = 0;
    lead.brain = {
      mover: new Mover(speed),
      stateName: 'ведёт',
      update(self: Character, _ctx: AiContext, dt: number) {
        t += dt;
        // 9 с вперёд со змейкой, потом стоит.
        const a = t < 9 ? Math.sin(t * 1.3) * 0.7 + Math.floor(t / 3) * (Math.PI / 2) : 0;
        const v = t < 9 ? speed : 0;
        self.wantX = Math.cos(a) * v;
        self.wantY = Math.sin(a) * v;
      },
    } as never;
    const c = w.put('cp', put, 0);
    const go = step(lead);
    const mover = new Mover(speed);
    if (!c.brain || !(c.brain instanceof PrisonerBrain)) {
      c.brain = {
        mover,
        stateName: 'следом',
        update(self: Character, ctx: AiContext, dt: number) {
          go(self, ctx, mover, dt);
          mover.update(self, ctx, dt);
          faceMovement(self, ctx, dt);
        },
      } as never;
    }
    return { w, lead, c };
  }

  /** Провалы скорости: упала на 15 %+ и вернулась за 0,6 с — между from и to секундами. */
  function dips(r: ReturnType<typeof run>, from: number, to: number): { n: number; gap: number; still: number } {
    let peak = 0;
    let low = 0;
    let at = 0;
    let n = 0;
    let gap = 0;
    let still = 0;
    r.w.step(Math.round(to * 60), (i) => {
      const t = i / 60;
      if (t < from) return;
      const v = Math.hypot(r.c.vx, r.c.vy);
      gap = Math.max(gap, Math.hypot(r.c.x - r.lead.x, r.c.y - r.lead.y));
      if (v < 8) still++;
      if (v >= peak) [peak, low, at] = [v, v, t];
      else if (v < low) [low, at] = [v, t];
      else if (low < peak * 0.85 && v > low + (peak - low) * 0.7) {
        if (t - at < 0.6) n++;
        [peak, low, at] = [v, v, t];
      }
    });
    return { n, gap, still };
  }

  test('колонна: темп ведущего, не «шаг — стоп — шаг»', () => {
    const st: FollowState = { repath: 0 };
    const r = run(66, (lead) => (self, ctx, mover, dt) => void followColumn(self, ctx, mover, lead, 1, dt, st));
    const d = dips(r, 3, 8.5);
    expect(d.n).toBeLessThanOrEqual(1);
    expect(d.still).toBe(0);
    expect(d.gap).toBeLessThan(60);
  });

  test('телохранитель: держится рядом, встал подопечный — встал и он', () => {
    const st: FollowState = { repath: 0 };
    const r = run(70, (lead) => (self, ctx, mover, dt) => void followAt(self, ctx, mover, lead, 54, 44, dt, st, 110));
    const d = dips(r, 3, 8.5);
    expect(d.n).toBeLessThanOrEqual(1);
    expect(d.still).toBe(0);
    expect(d.gap).toBeLessThan(90);
    r.w.step(3 * 60);
    expect(Math.hypot(r.c.vx, r.c.vy)).toBeLessThan(2);
    // К стоящему подходит вплотную: доклад офицеру (HQ.review.talk) начинается с этого расстояния.
    expect(Math.hypot(r.c.x - r.lead.x, r.c.y - r.lead.y)).toBeLessThan(HQ.review.talk + 8);
  });

  test('погоня: бежит, не притормаживая на пересчёт пути', () => {
    const r = run(125, (lead) => (self, ctx, mover, dt) => {
      mover.speed = LAW.cpRunSpeed * 0.8;
      mover.track(self, ctx, lead.x, lead.y, dt, 0.35, lead);
    }, -200);
    expect(dips(r, 2, 8.5).n).toBeLessThanOrEqual(1);
  });

  test('погоня по прямой, путь сбросили (уступил дорогу, вахта не пустила) — идёт дальше, а не падает', () => {
    let k = 0;
    const r = run(100, (lead) => (self, ctx, mover, dt) => {
      mover.speed = 120;
      mover.track(self, ctx, lead.x, lead.y, dt, 0.35, lead);
      // Не в тот тик, когда смотрит на прямую заново: сброс раз в 0,55 с.
      if (++k % 33 === 0) mover.replan(self, ctx);
    }, -200);
    r.w.step(6 * 60);
    expect(Math.hypot(r.c.x - r.lead.x, r.c.y - r.lead.y)).toBeLessThan(150);
  });

  test('цель пути меняют на ходу каждые 0,35 с — идёт дальше, а не встаёт ждать новый путь', () => {
    let left = 0;
    const r = run(66, (lead) => (self, ctx, mover, dt) => {
      mover.speed = 66;
      if ((left -= dt) > 0) return;
      left = 0.35;
      mover.goTo(self, ctx, ctx.nav.nearestWalkable(lead.x, lead.y, 4));
    }, -200);
    const d = dips(r, 2, 8.5);
    expect(d.n).toBeLessThanOrEqual(1);
    expect(d.still).toBe(0);
  });

  test('задержанный под конвоем: идёт вровень с конвоиром', () => {
    const r = run(66, () => () => undefined, 15);
    r.c.law.phase = 'cuffed';
    r.c.law.handler = r.lead;
    r.c.brain = new PrisonerBrain(r.c);
    const d = dips(r, 2, 8.5);
    expect(d.n).toBeLessThanOrEqual(2);
    expect(d.still).toBe(0);
    expect(d.gap).toBeLessThan(45);
  });
});
