import { beforeAll, describe, expect, it } from 'vitest';
import { town } from './streetTown';
import { Character } from '../src/entities/Character';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { SCENES } from '../src/config/streetScenes';
import { LAW } from '../src/config/law';
import { FACTIONS } from '../src/config/factions';
import { openAir } from '../src/systems/streetSpots';

const state = (c: Character): string => (c.brain instanceof CitizenBrain ? c.brain.fsm.current : '');

describe('живые улицы', () => {
  let w: ReturnType<typeof town>;
  /** Откуда начали — улица с местами на виду. */
  let home = { x: 0, y: 0 };
  beforeAll(() => {
    // Случайная проверка документов посреди теста уводит людей из компаний.
    (LAW as { randomCheckChance: number }).randomCheckChance = 0;
    w = town(20);
    home = { x: w.p.x, y: w.p.y };
  }, 60_000);

  it('смотреть некому — никого не зовёт и ничего не меняет', () => {
    w.run(3);
    expect(w.S.scenes.length).toBe(0);
    expect(w.S.stats.joined).toBe(0);
  });

  it('вечером вокруг игрока компании и прохожие; все — свои жители в состоянии hang', () => {
    w.S.eye = w.eye;
    w.run(4);
    expect(w.S.scenes.length).toBeGreaterThan(6);
    for (const s of w.S.scenes) for (const m of s.members) {
      expect(['citizen', 'cwu']).toContain(m.c.faction);
      expect(w.S.memberOf(m.c)).toBe(m);
    }
    const all = w.S.scenes.flatMap((s) => s.members);
    expect(all.filter((m) => state(m.c) === 'hang').length / all.length).toBeGreaterThan(0.8);
    expect(new Set(all.map((m) => m.c)).size).toBe(all.length);
    // Не больше положенной доли города.
    const living = w.entities.list.filter((c) => c.alive && (c.faction === 'citizen' || c.faction === 'cwu')).length;
    expect(all.length).toBeLessThanOrEqual(living * SCENES.borrow + 6);
  });

  it('на глазах у игрока никто не появляется из воздуха', () => {
    const was = new Map<Character, { x: number; y: number }>();
    const pops: string[] = [];
    w.run(15, () => {
      for (const c of w.entities.list) {
        const o = was.get(c);
        if (o && Math.hypot(c.x - o.x, c.y - o.y) > 24 && w.S.seen(c.x, c.y) && openAir(w.map, c.x, c.y)) pops.push(`${c.name} ${state(c)}`);
        if (o) [o.x, o.y] = [c.x, c.y];
        else was.set(c, { x: c.x, y: c.y });
      }
    });
    expect(pops).toEqual([]);
  });

  it('рядом с компанией слышен разговор: по очереди, без скобок шаблонов', () => {
    const s = w.S.scenes.find((o) => !o.over && o.spot && o.members.length > 1 && o.kind !== 'loud')!;
    expect(s).toBeTruthy();
    s.until = Infinity;
    for (const m of s.members) m.until = Infinity;
    [w.p.x, w.p.y] = [s.x + 70 * (s.spot!.nx || 1), s.y + 70 * s.spot!.ny];
    const lines: string[] = [];
    const who = new Set<Character>();
    w.run(18, () => {
      for (const m of s.members) if (m.c.speech && !lines.includes(m.c.speech.text)) {
        lines.push(m.c.speech.text);
        who.add(m.c);
      }
    });
    expect(lines.length).toBeGreaterThan(3);
    expect(who.size).toBeGreaterThan(1);
    for (const t of lines) expect(t).not.toMatch(/[{}[\]|]/);
    expect(w.S.talk.stats.chats).toBeGreaterThan(0);
  });

  it('проверили и отпустили — возвращается к своим; увели — сценка живёт без него', () => {
    const s = w.S.scenes.find((o) => !o.over && o.spot && o.members.length > 2)!;
    s.until = Infinity;
    for (const m of s.members) m.until = Infinity;
    const [a, b] = s.members;
    (a.c.brain as CitizenBrain).fsm.change('idle');
    w.S.release(b.c);
    expect(w.S.memberOf(b.c)).toBeNull();
    for (let k = 0; k < 6 && (k === 0 || state(a.c) !== 'hang'); k++) w.run(1.5);
    expect(state(a.c)).toBe('hang');
    expect(s.members).toContain(a);
    expect(s.members).not.toContain(b);
  });

  it('кончилась — люди расходятся по делам, место свободно, мелочь остаётся', () => {
    const s = w.S.scenes.find((o) => !o.over && o.spot && o.members.length > 1 && o.kind !== 'loud')!;
    const folk = s.members.map((m) => m.c);
    s.until = 0;
    w.run(12);
    expect(w.S.scenes).not.toContain(s);
    for (const c of folk) expect(w.S.memberOf(c)?.scene === s).toBe(false);
    expect(s.spot!.freeAt).toBeLessThan(Infinity);
    for (const c of folk) if (!w.S.memberOf(c)) expect(state(c)).not.toBe('hang');
    // Передышка: сразу в другую компанию их не зовут.
    for (const c of folk) expect(w.S.free(c)).toBe(false);
  });

  it('голодного, которому есть где поесть, в компанию не зовут', () => {
    const c = w.entities.list.find((o) => w.S.free(o))!;
    const b = c.brain as CitizenBrain;
    b.starving = () => true;
    b.foodReachable = () => true;
    expect(w.S.free(c)).toBe(false);
    b.foodReachable = () => false;
    expect(w.S.free(c)).toBe(true);
    const own = b as unknown as Record<string, unknown>;
    delete own.starving;
    delete own.foodReachable;
  });

  it('игрок ушёл под землю — компании расходятся; вернулся — снова людно', () => {
    const from = { x: w.p.x, y: w.p.y };
    const { map } = w;
    let under: { x: number; y: number } | null = null;
    for (let y = 8; y < map.height && !under; y += 4) for (let x = 8; x < map.width && !under; x += 4) if (map.levelAt(x * map.tileSize, y * map.tileSize) !== 'city') under = { x: x * map.tileSize, y: y * map.tileSize };
    expect(under).toBeTruthy();
    const folk = w.S.scenes.flatMap((s) => s.members.map((m) => m.c));
    expect(folk.length).toBeGreaterThan(5);
    [w.p.x, w.p.y] = [under!.x, under!.y];
    w.run(0.5);
    expect(w.S.scenes.length).toBe(0);
    for (const c of folk) expect(state(c)).not.toBe('hang');
    [w.p.x, w.p.y] = [from.x, from.y];
    w.run(2);
    expect(w.S.scenes.length).toBeGreaterThan(3);
  });

  it('стража подошла — притихли', () => {
    const s = w.S.scenes.find((o) => !o.over && o.spot && o.members.length > 1 && o.members.filter((m) => m.there && m.pose !== 'nap').length > 1)!;
    s.until = Infinity;
    for (const m of s.members) m.until = Infinity;
    [w.p.x, w.p.y] = [s.x + 60 * (s.spot!.nx || 1), s.y + 60 * s.spot!.ny];
    s.hushAt = -1e9;
    s.hushBy = null;
    const cp = new Character({ id: 999998, faction: 'cp', name: 'ВС-0001', cid: '2', x: s.x + 20, y: s.y + 6 });
    w.entities.add(cp);
    const n = w.S.stats.hushed;
    w.run(1);
    expect(w.S.stats.hushed).toBeGreaterThan(n);
    // Притихли перед стражей: перед этим или перед настоящим патрулём, что оказался рядом.
    expect(FACTIONS[(s.hushBy ?? cp).faction].authority).toBe(true);
    cp.alive = false;
    w.entities.remove?.(cp);
  });

  it('кого позвали издалека, того, когда ушёл с глаз, возвращают туда, откуда взяли', () => {
    const away = (w.S as unknown as { away: Map<Character, { x: number; y: number; gone: number }> }).away;
    const s = w.S.scenes.find((o) => !o.over && o.spot && o.members.length > 1 && o.members.some((m) => away.has(m.c)))!;
    const m = s.members.find((o) => away.has(o.c))!;
    const { c } = m;
    const from = { x: away.get(c)!.x, y: away.get(c)!.y };
    // Сытость в компании не тает.
    c.hunger = m.hunger - 20;
    w.run(0.2);
    expect(c.hunger).toBeGreaterThan(m.hunger - 1);
    w.S.release(c);
    (c.brain as CitizenBrain).fsm.change('idle');
    // Далеко от игрока и не при деле.
    const far = w.S.spots.find((o) => o.kind === 'wall' && Math.hypot(o.x - w.p.x, o.y - w.p.y) > 1500)!;
    let back = false;
    w.run(SCENES.back.after + 2, () => {
      if (!away.has(c)) return;
      [c.x, c.y] = [far.x, far.y];
      (c.brain as CitizenBrain).idleLeft = 9;
      if ((c.brain as CitizenBrain).fsm.current !== 'idle') (c.brain as CitizenBrain).fsm.change('idle');
    });
    back = Math.hypot(c.x - from.x, c.y - from.y) < 220;
    expect(away.has(c)).toBe(false);
    expect(back).toBe(true);
  });

  it('игрок стоит, а на экране пусто — люди подходят из-за угла и встают на виду', () => {
    [w.p.x, w.p.y] = [home.x, home.y];
    w.run(2);
    const inner = w.S as unknown as { dissolve(s: unknown, silent: boolean): void };
    const shown = () => w.S.scenes.filter((s) => !s.over && s.spot && w.S.shows(s.x, s.y));
    for (const s of shown()) inner.dissolve(s, true);
    expect(shown().length).toBe(0);
    const came = new Set<Character>();
    const pops: string[] = [];
    const was = new Map<Character, { x: number; y: number }>();
    w.run(28, () => {
      for (const s of shown()) for (const m of s.members) if (m.there) came.add(m.c);
      for (const c of w.entities.list) {
        const o = was.get(c);
        if (o && Math.hypot(c.x - o.x, c.y - o.y) > 24 && w.S.shows(c.x, c.y) && openAir(w.map, c.x, c.y)) pops.push(c.name);
        if (o) [o.x, o.y] = [c.x, c.y];
        else was.set(c, { x: c.x, y: c.y });
      }
    });
    expect(shown().length).toBeGreaterThanOrEqual(1);
    expect(came.size).toBeGreaterThanOrEqual(2);
    expect(pops).toEqual([]);
  });

  it('стреляли рядом — расходятся и сразу не собираются; давний страх квартала убавляет народ, но не до пустоты', () => {
    [w.p.x, w.p.y] = [home.x, home.y];
    const at = home;
    w.run(6);
    const calm = w.S.mood(at.x, at.y);
    const near = (): number => w.S.scenes.filter((s) => !s.over && s.spot && Math.hypot(s.x - at.x, s.y - at.y) < SCENES.scare.near).length;
    expect(calm).toBeGreaterThan(0);
    expect(near()).toBeGreaterThan(0);
    w.ctx.combat.shots.push({ x: at.x, y: at.y, t: w.ctx.combat.now, shooter: w.p, weapon: 'usp', noise: 1500 });
    w.run(1);
    expect(w.S.mood(at.x, at.y)).toBe(0);
    expect(near()).toBe(0);
    w.run(SCENES.scare.time + 6);
    expect(w.S.mood(at.x, at.y)).toBeGreaterThan(0);
    expect(w.S.scenes.filter((s) => !s.over).length).toBeGreaterThan(3);
    const was = w.S.mood(at.x, at.y);
    const dread = w.ctx.escalation.dread(at.x, at.y);
    for (let k = 0; k < 4; k++) w.ctx.escalation.note({ kind: 'kill', x: at.x, y: at.y, hop: 0 } as never);
    expect(w.ctx.escalation.dread(at.x, at.y)).toBe(2);
    if (!dread) expect(w.S.mood(at.x, at.y)).toBeCloseTo(was * SCENES.mood.danger, 5);
    expect(SCENES.mood.danger).toBeGreaterThan(0.5);
  });

  it('красный код — на улицу никого не зовёт', () => {
    expect(w.S.mood(w.p.x, w.p.y)).toBeGreaterThan(0);
    const code = w.ctx.war.code;
    w.ctx.war.code = 'red';
    expect(w.S.mood(w.p.x, w.p.y)).toBe(0);
    w.ctx.war.code = code;
  });
});
