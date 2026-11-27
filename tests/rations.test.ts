import { describe, expect, test } from 'vitest';
import { makeSim } from './simHarness';
import { equipKit, spawnPopulation } from '../src/systems/Population';
import { createCharacter } from '../src/entities/factory';
import { CitizenBrain } from '../src/ai/brains/CitizenBrain';
import { AI } from '../src/config/ai';
import { LABOR } from '../src/config/labor';
import { RATIONS } from '../src/config/rations';
import { ITEMS } from '../src/config/items';
import type { FactionId } from '../src/config/factions';
import type { Character } from '../src/entities/Character';

type Sim = ReturnType<typeof makeSim>;

const sim4 = () => makeSim(12345, { ledger: true, needs: true, commerce: true, rations: true });

function run(sim: Sim, secs: number, until?: () => boolean): number {
  for (let t = 0; t < secs * 60; t++) {
    sim.step();
    if (until?.()) return t / 60;
  }
  return secs;
}

/** Ждать, пока окно раздачи откроется (open = true) или закроется. */
const untilWindow = (sim: Sim, open: boolean) => run(sim, 400, () => sim.economy.open === open);

/** Пустые карманы: без еды. */
function noFood(c: Character): void {
  for (const s of [...c.inventory.slots]) if (ITEMS[s.id].food) c.inventory.remove(s.id, s.qty);
}

/** Житель с мозгом (CitizenBrain) на ближайшей проходимой клетке к (x, y). */
function resident(sim: Sim, x: number, y: number, faction: FactionId = 'citizen'): Character {
  const a = sim.nav.nearestWalkable(x, y, 8);
  const c = createCharacter(sim.entities, sim.ctx.rng, faction, sim.nav.worldX(a), sim.nav.worldY(a));
  equipKit(c, faction, sim.ctx);
  c.brain = new CitizenBrain(c, sim.ctx);
  (c.brain as CitizenBrain).idleLeft = 0;
  return c;
}

/** Голодный без еды (идёт к окну сразу, ветка голода в decide). */
function hungry(sim: Sim, x: number, y: number): Character {
  const c = resident(sim, x, y);
  noFood(c);
  c.hunger = 20;
  return c;
}

const served = (sim: Sim) => sim.ctx.rations!.stats.first + sim.ctx.rations!.stats.second;

describe('паёк по карточке', () => {
  test('по карточке — до двух пайков в сутки, третий — нет; с новых суток карточки — снова', { timeout: 120_000 }, () => {
    const sim = sim4();
    const eco = sim.economy;
    const R = sim.ctx.rations!;
    // Начать сразу после начала суток карточки (card.hour), чтобы три раздачи уложились в одни сутки.
    run(sim, 1200, () => R.stats.days >= 1);
    const slot = eco.queueSlot(0);
    const c = createCharacter(sim.entities, sim.ctx.rng, 'citizen', slot.x, slot.y);
    const cook = createCharacter(sim.entities, sim.ctx.rng, 'cwu', eco.dispenserSpot.x, eco.dispenserSpot.y);
    const serveOnce = () => {
      untilWindow(sim, true);
      c.x = slot.x;
      c.y = slot.y;
      expect(eco.joinQueue(c)).toBe(0);
      expect(eco.serveNext(cook)).toBe(c);
      untilWindow(sim, false);
    };
    serveOnce();
    expect(R.got(c)).toBe(1);
    serveOnce();
    expect(R.got(c)).toBe(2);
    expect(R.stats.days).toBe(1);
    // Третий паёк за сутки — нет: в очередь не встать, окно его «уже накормило».
    untilWindow(sim, true);
    expect(eco.hasBeenServed(c)).toBe(true);
    expect(eco.joinQueue(c)).toBe(-1);
    expect(R.left(c)).toBe(0);
    // Новые сутки карточки — снова можно.
    run(sim, 1200, () => R.stats.days >= 2);
    expect(R.got(c)).toBe(0);
    untilWindow(sim, true);
    expect(eco.hasBeenServed(c)).toBe(false);
    expect(eco.joinQueue(c)).toBeGreaterThanOrEqual(0);
    // Замер по суткам: в первые сутки (после старта счёта) паёк получил наш житель.
    expect(R.days[1].served).toBeGreaterThanOrEqual(1);
  });

  test('к окну идут по нужде: первый паёк — голодный или без еды всегда, сытый — с шансом; второй — только голодный без еды', () => {
    const sim = sim4();
    const R = sim.ctx.rations!;
    const c = createCharacter(sim.entities, sim.ctx.rng, 'citizen', 100, 100);
    const mark = () => (R as unknown as { served(c: Character): void }).served(c);
    const set = (hunger: number, food: boolean) => {
      c.hunger = hunger;
      noFood(c);
      if (food) c.inventory.add('bread', 1);
    };
    set(30, true);
    expect(R.wants(c)).toBe(true);
    set(90, false);
    expect(R.wants(c)).toBe(true);
    // Сытый с едой — с шансом go.first (своя случайность Rations).
    set(90, true);
    let yes = 0;
    for (let i = 0; i < 400; i++) if (R.wants(c)) yes++;
    expect(yes / 400).toBeGreaterThan(RATIONS.go.first - 0.1);
    expect(yes / 400).toBeLessThan(RATIONS.go.first + 0.1);
    mark();
    set(80, false);
    expect(R.wants(c)).toBe(false);
    set(30, true);
    expect(R.wants(c)).toBe(false);
    set(30, false);
    expect(R.wants(c)).toBe(true);
    mark();
    expect(R.wants(c)).toBe(false);
  });

  test('живая очередь: место — только у окна; мест нет — ждут у хвоста; встают заранее; повар приходит к открытию', { timeout: 240_000 }, () => {
    const sim = sim4();
    sim.war.command.paused = true;
    const eco = sim.economy;
    const R = sim.ctx.rations!;
    eco.rationStock = RATIONS.booth.max;
    // Окно вот-вот откроется (go.early с до открытия).
    untilWindow(sim, false);
    run(sim, 200, () => R.soon);
    expect(R.soon).toBe(true);
    // Повар — стоит без дела (надолго) в 350 px сбоку от окна: к окну его приведёт только зов заранее (Rations,
    // CitizenBrain.cookCalled), прежнее правило звало лишь к открытому окну. Голодные — 13 у площади (рядом с
    // очередью) и 4 далеко (2 тыс. px).
    const W = eco.window;
    const dir = eco.queueDir;
    const cook = resident(sim, W.x + dir.x * 120 - dir.y * 350, W.y + dir.y * 120 + dir.x * 350, 'cwu');
    cook.profession = 'cook';
    (cook.brain as CitizenBrain).idleLeft = 1000;
    const near: Character[] = [];
    for (let i = 0; i < 13; i++) {
      const along = 120 + (i % 5) * 40;
      const side = (Math.floor(i / 5) - 1) * 70;
      near.push(hungry(sim, W.x + dir.x * along - dir.y * side, W.y + dir.y * along + dir.x * side));
    }
    const far: Character[] = [];
    for (let i = 0; i < 4; i++) far.push(hungry(sim, W.x + (i < 2 ? -2000 : 2000), W.y + (i % 2 ? 300 : -300)));
    // Пока окно не закрылось: в очереди только те, кто уже у окна (не держат место через полгорода).
    let worst = 0;
    let staffedAtOpen = false;
    let wasOpen = false;
    run(sim, 400, () => {
      for (const c of eco.queue) worst = Math.max(worst, Math.hypot(c.x - W.x, c.y - W.y));
      if (eco.open && !wasOpen) {
        wasOpen = true;
        staffedAtOpen = eco.dispenser === cook && eco.dispenserBusy(cook);
      }
      return wasOpen && !eco.open;
    });
    expect(worst).toBeLessThanOrEqual(RATIONS.queue.join + 40);
    // Повара позвали заранее — у окна к открытию.
    expect(R.stats.cookCalls).toBeGreaterThanOrEqual(1);
    expect(staffedAtOpen).toBe(true);
    // Встали заранее, ждали у хвоста (17 человек на 9 мест), всех у площади накормили за раздачу.
    expect(R.stats.early).toBeGreaterThanOrEqual(5);
    expect(R.stats.waited).toBeGreaterThanOrEqual(1);
    for (const c of near) expect(R.got(c)).toBe(1);
    // Дальние дошли и получили — в эту раздачу или в следующую.
    run(sim, 400, () => far.every((c) => R.got(c) >= 1));
    expect(far.filter((c) => R.got(c) >= 1).length).toBeGreaterThanOrEqual(3);
  });

  test('утром к первой раздаче встают заранее: «вот-вот откроется» — за go.early с до начала раздач, не в комендантский час', () => {
    const sim = sim4();
    sim.ctx.routine.enabled = true;
    const R = sim.ctx.rations!;
    const setHour = (h: number) => {
      for (let k = 0; k < 4 * 1080; k++) {
        sim.ctx.time = k / 4;
        if (Math.abs(sim.ctx.routine.hour() - h) < 0.02) return;
      }
      throw new Error(`нет часа ${h}`);
    };
    expect(sim.economy.open).toBe(false);
    setHour(4);
    expect(R.soon).toBe(false);
    // За полчаса игры (22,5 с) до 6:30 — уже можно вставать в очередь.
    setHour(6);
    expect(R.soon).toBe(true);
    expect(sim.economy.preOpen()).toBe(true);
    // За два часа (90 с) — ещё рано.
    setHour(4.5);
    expect(R.soon).toBe(false);
    // Днём — по таймеру раздачи: до открытия 30 с — «скоро».
    setHour(15);
    sim.economy.timer = 30;
    expect(R.soon).toBe(true);
    // Вечером таймер дойдёт до нуля уже после конца раздач (21 ч) — окно не откроется, звать к нему не надо.
    setHour(20.9);
    expect(R.soon).toBe(false);
    // Комендантский час — раздачи не будет.
    sim.war.curfew = true;
    setHour(6.2);
    expect(R.soon).toBe(false);
  });

  test('привоз по заявке ТС: пайков на складе и у пирсов под завязку — в баржах их в разы меньше', () => {
    const sim = sim4();
    const sup = sim.ctx.supply;
    const docks = (sup as unknown as { docks: { crates: { item: string }[] }[] }).docks;
    const crate = () => (sup as unknown as { crate(): { item: string } }).crate();
    const share = (n: number) => {
      let k = 0;
      for (let i = 0; i < n; i++) if (crate().item === 'ration') k++;
      return k / n;
    };
    // Пайков нет ни на складе, ни у пирсов — обычная доля (вес 34 из 101 с одеждой ≈ 0,34).
    sup.stock.set('ration', 0);
    for (const k of docks) k.crates = k.crates.filter((c) => c.item !== 'ration');
    expect(sup.stocked('ration')).toBe(0);
    const normal = share(3000);
    expect(normal).toBeGreaterThan(0.28);
    // Склад пайков под завязку — заявка: в glut раз реже (≈ 0,11).
    sup.stock.set('ration', sup.cap('ration'));
    const glut = share(3000);
    expect(glut).toBeLessThan(normal * 0.5);
    // Без пайка по карточке — веса прежние, хоть склад и полон.
    sim.ctx.rations!.enabled = false;
    expect(share(3000)).toBeGreaterThan(0.28);
  });

  test('без карточек — раздача как раньше: место держат издалека, будка и коробка прежние', () => {
    const sim = makeSim(12345);
    const eco = sim.economy;
    untilWindow(sim, true);
    const c = createCharacter(sim.entities, sim.ctx.rng, 'citizen', eco.window.x + 2000, eco.window.y);
    expect(eco.joinQueue(c)).toBe(0);
    expect(sim.ctx.labor.boothMax).toBe(LABOR.booth.maxStock);
    expect(sim.ctx.labor.boothBoxSize).toBe(LABOR.booth.boxRations);
    expect(sim.ctx.rations!.enabled).toBe(false);
    expect(sim.ctx.rations!.cardLine(c)).toBe(null);
  });

  test('живой город: по карточкам пайков выдают больше, повар у окна чаще', { timeout: 300_000 }, () => {
    const count = (rations: boolean) => {
      const sim = makeSim(12345, { ledger: true, needs: true, commerce: true, rations });
      sim.war.command.paused = true;
      spawnPopulation(sim.ctx, AI.citizens);
      let n = 0;
      let open = 0;
      let staffed = 0;
      const eco = sim.economy;
      const hook = eco.onRation;
      eco.onRation = (c) => {
        n++;
        hook(c);
      };
      for (let t = 0; t < 6 * 3600; t++) {
        sim.step();
        if (eco.open) {
          open++;
          if (eco.dispenser && eco.dispenserBusy(eco.dispenser)) staffed++;
        }
      }
      return { n, staffed: staffed / Math.max(1, open), drift: Math.abs(sim.ledger.drift), served: rations ? served(sim) : n };
    };
    const off = count(false);
    const on = count(true);
    expect(on.served).toBe(on.n);
    // Пайков за 6 минут: без карточек 20, с карточками 58 (сид 12345).
    expect(on.n).toBeGreaterThanOrEqual(Math.max(25, off.n * 1.5));
    // Повар у окна: без карточек ~66 % времени раздачи, с карточками ~88 % (сид 12345, 6 минут).
    expect(on.staffed).toBeGreaterThan(Math.max(0.75, off.staffed));
    expect(on.drift).toBeLessThan(1e-6);
  });
});
