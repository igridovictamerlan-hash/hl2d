import { describe, expect, it } from 'vitest';
import { town } from './streetTown';
import { PLAZA_CROWD } from '../src/config/streetScenes';

describe('живые улицы: бар и площадь', () => {
  it('вечером у бара толпятся, утром — никого', { timeout: 60_000 }, () => {
    const w = town(20.5, (s) => ({ x: s.ctx.tavern.spots.outside!.x, y: s.ctx.tavern.spots.outside!.y }));
    w.S.eye = w.eye;
    expect(w.ctx.scenes.spots.filter((s) => s.kind === 'bar').length).toBeGreaterThan(2);
    w.run(6);
    const n = w.S.scenes.filter((s) => s.spot?.kind === 'bar').reduce((a, s) => a + s.members.length, 0);
    expect(n).toBeGreaterThan(7);
    // Утро: новых не зовёт.
    w.ctx.time += 13.5 * 45;
    for (const s of w.S.scenes) if (s.spot?.kind === 'bar') s.until = 0;
    w.run(14);
    expect(w.S.scenes.filter((s) => s.spot?.kind === 'bar' && !s.over).length).toBe(0);
  });

  it('к окну раздачи и на обращение Коменданта идут понемногу', () => {
    const w = town(12);
    const R = w.ctx.rations;
    const folk = w.entities.list.filter((c) => c.faction === 'citizen');
    expect(R.spread).toBe(true);
    expect(R.room(folk[0])).toBe(true);
    const eco = w.economy;
    const win = eco.window;
    eco.open = true;
    eco.timer = 60;
    // У окна уже стоит очередь: ближнему ждать долго, дальний дойдёт — она рассосётся.
    const [near, far, late] = folk.slice(-3);
    R.seekers.clear();
    for (const c of folk.slice(0, PLAZA_CROWD.queue)) {
      [c.x, c.y] = [win.x, win.y];
      R.seekers.add(c);
    }
    [near.x, near.y] = [win.x + 60, win.y];
    [far.x, far.y] = [win.x + 40 * PLAZA_CROWD.speed, win.y];
    [late.x, late.y] = [win.x + 70 * PLAZA_CROWD.speed, win.y];
    expect(R.room(near)).toBe(false);
    expect(R.room(far)).toBe(true);
    // До закрытия не дойти — незачем и идти.
    expect(R.room(late)).toBe(false);
    // Кто уже идёт, тот идёт; в одно время с дальним идут ещё столько же — ему незачем.
    expect(R.room(folk[0])).toBe(true);
    for (const c of folk.slice(20, 20 + PLAZA_CROWD.queue)) {
      [c.x, c.y] = [win.x + 40 * PLAZA_CROWD.speed, win.y + 30];
      R.seekers.add(c);
    }
    expect(R.room(far)).toBe(false);
    const st = w.ctx.street;
    for (let k = 0; k < PLAZA_CROWD.listeners; k++) {
      expect(st.roomToListen()).toBe(true);
      st.listeners.add(folk[k]);
    }
    expect(st.roomToListen()).toBe(false);
  });
});
