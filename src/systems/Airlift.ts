/** Описание системы — docs/war.md «Десант с ГЭС». */
import type { AiContext } from '../ai/AiContext';
import type { Character } from '../entities/Character';
import type { Vec2 } from '../core/math';
import type { Rng } from '../core/rng';
import { AirborneBrain, type AirborneMode } from '../ai/brains/AirborneBrain';
import { AIRLIFT } from '../config/airlift';
import { ZONE_NAMES } from '../config/names';
import { CP_UNIT, cpUnit } from '../config/factions';
import { ECONOMY } from '../config/economy';
import { createCharacter } from '../entities/factory';
import { equipKit, poiWorld } from './Population';
import { roleHp } from './Roster';

export type BirdPhase = 'wait' | 'inbound' | 'landing' | 'landed' | 'lifting' | 'outbound' | 'gone';

/** Вертолёт десанта: площадка в порту, откуда и куда летит, фаза и груз. */
export interface Bird {
  id: number;
  /** Центр площадки (px мира) и куда смотрит нос. */
  pad: Vec2;
  heading: number;
  /** Дверь: где выходят и садятся бойцы (проходимое место сбоку). */
  door: Vec2;
  from: Vec2;
  to: Vec2;
  phase: BirdPhase;
  /** Время в фазе; delay — сколько ждать в фазе wait (борта идут один за другим). */
  t: number;
  delay: number;
  /** Кого ещё высадить (по порядку). */
  cargo: ('legion' | 'swat')[];
  /** Бойцы этого борта (живые, погибшие и улетевшие). */
  troops: Character[];
  /** Высадка или забор. */
  mission: 'drop' | 'pickup';
  /** Сколько вышло (раз в unload с — по бойцу). */
  out: number;
  /** Забор закончен: борт улетел насовсем. */
  done: boolean;
}

/** Что видно на экране: где борт, высота 0…1, куда смотрит нос, на земле ли, обороты винта 0…1. */
export interface BirdView {
  x: number;
  y: number;
  alt: number;
  heading: number;
  landed: boolean;
  spin: number;
}

/**
 * Десант с ГЭС: красный код держится AIRLIFT.after с, Управа не взята, прорвавшиеся в городе — в речной порт садятся
 * вертолёты с временным отрядом (легионеры и спецназ SU.03). Бойцы бегом к Управе, оттуда — на прорвавшихся по наводке
 * «Надзора». Красный код снят — борта снова в порту, отряд садится и улетает. Один десант за красный код.
 */
export class AirliftSystem {
  enabled = true;
  private readonly rng: Rng;
  readonly birds: Bird[] = [];
  /** Временные бойцы этой операции (живые, погибшие и улетевшие; номер — место сбора у Управы). */
  readonly troops: Character[] = [];
  /** Улетели или ушли на ГЭС живыми (не потери). */
  private readonly gone = new Set<Character>();
  /** idle — ждём; flying — летят и высаживают; deployed — отряд в городе; recall — забирают. */
  phase: 'idle' | 'flying' | 'deployed' | 'recall' = 'idle';
  /** Когда (время системы) вызвать десант в этот красный код; -1 — код не красный или уже вызывали. */
  private callAt = -1;
  private wasRed = false;
  private time = 0;
  private retarget = 0;
  private recallAt = 0;
  readonly stats = { calls: 0, landed: 0, lost: 0, boarded: 0, left: 0, aborted: 0 };

  constructor(private readonly ctx: AiContext) {
    this.rng = ctx.rng.fork(0xa1f7);
  }

  /** Когда вызовут десант (время системы), -1 — не ждём. */
  get due(): number {
    return this.callAt;
  }

  get now(): number {
    return this.time;
  }

  update(dt: number): void {
    this.time += dt;
    if (!this.enabled) return;
    const war = this.ctx.war;
    const red = war.code === 'red';
    // Новый красный код — отсчёт до вызова; снят — отряд домой.
    if (red && !this.wasRed) this.callAt = this.phase === 'idle' ? this.time + this.rng.range(AIRLIFT.after[0], AIRLIFT.after[1]) : -1;
    if (!red && this.wasRed) {
      this.callAt = -1;
      if (this.phase === 'flying') this.abort();
      else if (this.phase === 'deployed') this.recall();
    }
    this.wasRed = red;
    if (red && this.phase === 'idle' && this.callAt >= 0 && this.time >= this.callAt) {
      // Прорвавшихся пока нет — проверить позже (пока код красный): ворвутся — десант прилетит.
      if (war.infiltrators.size >= AIRLIFT.minRebels) {
        this.callAt = -1;
        this.launch();
      } else this.callAt = this.time + AIRLIFT.recheck;
    }
    for (const b of this.birds) this.fly(b, dt);
    if (this.phase === 'recall' && this.birds.every((b) => b.phase === 'gone')) this.finish();
    if (this.phase === 'flying' && this.birds.every((b) => b.cargo.length === 0)) {
      this.phase = 'deployed';
      this.ctx.law.log(AIRLIFT.lines.landed.replace('{n}', String(this.troops.length)), 'radio');
    }
    if (this.phase === 'deployed' || this.phase === 'flying') {
      this.retarget -= dt;
      if (this.retarget <= 0) {
        this.retarget = AIRLIFT.troop.retarget;
        this.assign();
      }
    }
  }

  /** Вызвать десант сейчас (тесты, отладка): true — борта летят. */
  callNow(): boolean {
    if (this.phase !== 'idle') return false;
    this.callAt = -1;
    return this.launch();
  }

  // ————— Вызов и полёт —————

  /** Вызов десанта: площадки в порту, борта по составу (Легион — свой борт, спецназ — по seats). */
  private launch(): boolean {
    const A = AIRLIFT;
    const cargo: ('legion' | 'swat')[][] = [];
    if (A.legion > 0) cargo.push(new Array<'legion'>(A.legion).fill('legion'));
    for (let left = A.swat; left > 0; left -= A.seats) cargo.push(new Array<'swat'>(Math.min(A.seats, left)).fill('swat'));
    const pads = this.pads(cargo.length);
    if (!pads.length) return false;
    this.birds.length = 0;
    this.troops.length = 0;
    this.gone.clear();
    const F = A.flight;
    cargo.forEach((load, k) => {
      const pad = pads[k % pads.length];
      // Заходят с востока (из-за водохранилища) веером, уходят туда же.
      const dir = (k - (cargo.length - 1) / 2) * F.spread;
      const from = { x: pad.p.x + Math.cos(dir) * F.dist, y: pad.p.y + Math.sin(dir) * F.dist };
      const to = { x: pad.p.x + Math.cos(-dir * 0.6) * F.dist, y: pad.p.y + Math.sin(-dir * 0.6) * F.dist };
      this.birds.push({
        id: k,
        pad: pad.p,
        heading: Math.atan2(pad.p.y - from.y, pad.p.x - from.x),
        door: pad.door,
        from,
        to,
        phase: 'wait',
        t: 0,
        delay: k * F.stagger,
        cargo: [...load],
        troops: [],
        mission: 'drop',
        out: 0,
        done: false,
      });
    });
    this.phase = 'flying';
    this.retarget = 0;
    this.stats.calls++;
    const min = Math.round((this.ctx.war.redFor / 60) * 10) / 10;
    this.ctx.law.log(A.lines.call.replace('{min}', String(min)).replace('{n}', String(this.birds.length)), 'radio');
    this.ctx.bus.emit('announce', { text: A.lines.announce });
    return true;
  }

  /** Красный код сняли, пока борта летели: кто не высадился — не высаживается; высаженных забирают. */
  private abort(): void {
    this.stats.aborted++;
    for (const b of this.birds) b.cargo.length = 0;
    this.ctx.law.log(AIRLIFT.lines.abort, 'radio');
    this.recall(false);
  }

  /**
   * Отбой красного: борта снова в порт, отряд — бегом к своим бортам. Борт без живых своих не возвращается; стоит на
   * площадке или садится — ждёт там; улетел после высадки — вылетает снова через recall.delay (по очереди); ещё уходит —
   * разворачивается, как уйдёт (next: 'gone' → 'wait').
   */
  private recall(say = true): void {
    this.phase = 'recall';
    this.recallAt = this.time;
    for (const b of this.birds) {
      b.mission = 'pickup';
      b.cargo.length = 0;
      if (b.phase !== 'wait' && b.phase !== 'gone') continue;
      if (!this.living(b)) {
        b.phase = 'gone';
        continue;
      }
      b.phase = 'wait';
      b.t = 0;
      b.delay = AIRLIFT.recall.delay + b.id * AIRLIFT.flight.stagger;
    }
    for (const c of this.troops) {
      const br = c.brain;
      if (c.alive && br instanceof AirborneBrain) br.setGoal('extract', this.birds[br.bird]?.door ?? br.goal);
    }
    if (say) this.ctx.law.log(AIRLIFT.lines.recall, 'radio');
  }

  /** У борта есть свои в городе (живые, ещё не улетевшие). */
  private living(b: Bird): boolean {
    return b.troops.some((c) => c.alive && !this.gone.has(c));
  }

  /** Фазы борта: очередь, заход, посадка, высадка или забор отряда, взлёт, уход. */
  private fly(b: Bird, dt: number): void {
    const F = AIRLIFT.flight;
    b.t += dt;
    switch (b.phase) {
      case 'wait':
        if (b.t >= b.delay) this.next(b, 'inbound');
        break;
      case 'inbound':
        if (b.t >= F.approach) this.next(b, 'landing');
        break;
      case 'landing':
        if (b.t >= F.land) this.next(b, 'landed');
        break;
      case 'landed':
        if (b.mission === 'drop') {
          // Дверь открылась — по бойцу раз в unload с; все вышли — взлёт.
          if (b.t >= F.settle && b.cargo.length) {
            const due = Math.floor((b.t - F.settle) / F.unload) + 1;
            while (b.out < due && b.cargo.length) this.disembark(b, b.cargo.shift()!);
          }
          if (!b.cargo.length && b.t >= F.settle + F.unload) this.next(b, 'lifting');
        } else if (this.boarded(b) || this.time - this.recallAt > AIRLIFT.recall.delay + AIRLIFT.recall.wait) this.depart(b);
        break;
      case 'lifting':
        if (b.t >= F.lift) this.next(b, 'outbound');
        break;
      case 'outbound':
        if (b.t >= F.leave) this.next(b, 'gone');
        break;
      case 'gone':
        break;
    }
  }

  private next(b: Bird, phase: BirdPhase): void {
    // Ушёл после высадки, а красный код сняли — разворот за своими (через recall.delay).
    if (phase === 'gone' && b.mission === 'pickup' && !b.done && this.living(b)) {
      b.phase = 'wait';
      b.t = 0;
      b.delay = AIRLIFT.recall.delay;
      return;
    }
    b.phase = phase;
    b.t = 0;
    if (phase === 'inbound') b.heading = Math.atan2(b.pad.y - b.from.y, b.pad.x - b.from.x);
    if (phase === 'outbound') b.heading = Math.atan2(b.to.y - b.pad.y, b.to.x - b.pad.x);
  }

  /** Высадить бойца у двери борта: временный легионер или спецназовец SU.03 с набором, без роли и должности. */
  private disembark(b: Bird, unit: 'legion' | 'swat'): void {
    const { ctx } = this;
    const K = AIRLIFT.kits;
    b.out++;
    const a = ctx.nav.nearestWalkable(b.door.x + this.rng.range(-8, 8), b.door.y + this.rng.range(-8, 8), 4);
    const x = a >= 0 ? ctx.nav.worldX(a) : b.door.x;
    const y = a >= 0 ? ctx.nav.worldY(a) : b.door.y;
    const legion = unit === 'legion';
    const c = createCharacter(ctx.entities, ctx.rng, legion ? 'ota' : 'cp', x, y, false, legion ? 0 : CP_UNIT.su3);
    c.temp = true;
    if (legion) {
      c.profession = 'ota_alpha';
      c.division = null;
    } else {
      c.profession = null;
      c.division = cpUnit(CP_UNIT.su3).group;
    }
    c.facing = Math.atan2(y - b.pad.y, x - b.pad.x);
    c.hunger = ECONOMY.hunger.max;
    c.law.hasCid = true;
    c.law.wanted = false;
    const kit = legion ? (this.rng.chance(K.shotgunChance) ? K.legionShotgun : K.legion) : this.rng.chance(K.breachChance) ? K.swatBreach : K.swat;
    equipKit(c, kit, ctx);
    const hp = roleHp(c.faction, c.rank, c.profession);
    if (hp) c.maxHealth = c.health = hp;
    c.serviceSince = this.time;
    ctx.relations?.register(c, false);
    c.brain = new AirborneBrain(c, ctx, unit, b.id, this.rally(this.troops.length));
    b.troops.push(c);
    this.troops.push(c);
    this.stats.landed++;
    if (b.out === 1) c.say(this.rng.pick(AIRLIFT.lines.out), ctx.law.now, 2.5);
  }

  // ————— Отряд в городе —————

  /** Место сбора k-го бойца у ворот Управы (спираль вокруг ворот, в rally px). */
  private rally(k: number): Vec2 {
    const g = poiWorld(this.ctx, 'nexus_gate') ?? { x: this.ctx.map.worldWidth / 2, y: this.ctx.map.worldHeight / 2 };
    const R = AIRLIFT.troop.rally;
    const ang = k * 2.39996;
    const r = R * Math.sqrt(((k % 12) + 1) / 12);
    const a = this.ctx.nav.nearestWalkable(g.x + Math.cos(ang) * r, g.y + Math.sin(ang) * r, 5);
    return a >= 0 ? { x: this.ctx.nav.worldX(a), y: this.ctx.nav.worldY(a) } : { x: g.x, y: g.y };
  }

  /**
   * Цели отряда: ещё не дошёл до Управы — к месту сбора; дошёл — ближайшее известное место прорвавшегося (занятое другими
   * дороже на loadCost px за бойца: отряд расходится), никого не знают — держат Управу.
   */
  private assign(): void {
    const T = AIRLIFT.troop;
    const war = this.ctx.war;
    const known: Vec2[] = [];
    // Раненый на земле — уже не цель охоты (его поднимут свои или заберут под стражу).
    for (const [r, p] of war.lastKnown) if (r.alive && !r.downed && war.infiltrators.has(r)) known.push(p);
    const load = new Array<number>(known.length).fill(0);
    this.troops.forEach((c, k) => {
      const b = c.brain;
      if (!c.alive || c.downed || !(b instanceof AirborneBrain) || b.mode === 'extract') return;
      // В ударном звене — его ведёт звено (systems/Vanguard); без звена при красном коде в одиночку не охотится — ждёт своих у Управы.
      if (this.ctx.vanguard.squadOf(c)) return;
      const home = this.rally(k);
      if (b.mode === 'deploy' && Math.hypot(home.x - c.x, home.y - c.y) > T.reach) {
        b.setGoal('deploy', home, b.goal === home ? undefined : Math.atan2(home.y - c.y, home.x - c.x));
        return;
      }
      let best = -1;
      let bestCost = Infinity;
      for (let i = 0; i < known.length; i++) {
        const cost = Math.hypot(known[i].x - c.x, known[i].y - c.y) + load[i] * T.loadCost;
        if (cost < bestCost) {
          bestCost = cost;
          best = i;
        }
      }
      let mode: AirborneMode = 'hold';
      let goal = home;
      if (best >= 0 && !this.ctx.vanguard.active) {
        load[best]++;
        mode = 'hunt';
        goal = known[best];
      }
      if (b.mode === 'deploy' || (b.mode !== mode && this.rng.chance(0.3))) c.say(this.rng.pick(mode === 'hunt' ? AIRLIFT.lines.hunt : AIRLIFT.lines.rally), this.ctx.law.now, 2.5);
      b.setGoal(mode, goal, Math.atan2(goal.y - c.y, goal.x - c.x));
    });
  }

  // ————— Отлёт —————

  /** Борт забирает своих: добежавший до двери садится (уходит из мира). true — все свои на ногах уже на борту. */
  private boarded(b: Bird): boolean {
    let waiting = false;
    for (const c of b.troops) {
      if (!c.alive || c.downed) continue;
      if (Math.hypot(c.x - b.door.x, c.y - b.door.y) <= AIRLIFT.recall.reach) this.leave(c, true);
      else waiting = true;
    }
    return !waiting;
  }

  /** Борт улетает: лежащих раненых забирает, не добежавшие уходят на ГЭС пешком — тоже из города. */
  private depart(b: Bird): void {
    for (const c of b.troops) if (c.alive) this.leave(c, c.downed);
    b.done = true;
    this.next(b, 'lifting');
  }

  /** Посадка (или уход пешком): из мира, как ушедший живым (Roster.leave), — без возрождения. */
  private leave(c: Character, aboard: boolean): void {
    if (aboard && !c.downed) c.say(this.rng.pick(AIRLIFT.lines.board), this.ctx.law.now, 2);
    if (aboard) this.stats.boarded++;
    else this.stats.left++;
    this.gone.add(c);
    this.ctx.entities.remove(c);
    c.alive = false;
  }

  private finish(): void {
    let lost = 0;
    for (const c of this.troops) if (!c.alive && !this.gone.has(c)) lost++;
    this.stats.lost += lost;
    this.ctx.law.log(AIRLIFT.lines.gone.replace('{lost}', String(lost)), 'radio');
    this.troops.length = 0;
    this.gone.clear();
    this.phase = 'idle';
  }

  // ————— Площадки —————

  /**
   * Площадки в порту: центр тайла, вокруг которого круг AIRLIFT.pad.clear тайлов свободен (бетон порта, без стен, ящиков и
   * воды), ближе к воротам ГЭС — раньше, не ближе spacing друг к другу; дверь — сбоку, на проходимом якоре. Мало места
   * (старые карты без порта) — остальные садятся у ворот ГЭС или Управы.
   */
  pads(n: number): { p: Vec2; door: Vec2 }[] {
    const { map, nav } = this.ctx;
    const ts = map.tileSize;
    const P = AIRLIFT.pad;
    const port = map.zones.find((z) => z.name === ZONE_NAMES.port) ?? map.zones.find((z) => z.kind === 'ges') ?? null;
    const gate = poiWorld(this.ctx, 'ges_gate') ?? poiWorld(this.ctx, 'nexus_gate');
    const cand: { x: number; y: number; d: number }[] = [];
    if (port) {
      const pid = map.zones.indexOf(port);
      const r = P.clear;
      const inPort = (tx: number, ty: number) => map.zoneGrid[ty * map.width + tx] === pid && !map.isSolid(tx, ty);
      for (let ty = r; ty < map.height - r; ty++) {
        for (let tx = r; tx < map.width - r; tx++) {
          if (map.zoneGrid[ty * map.width + tx] !== pid) continue;
          let ok = true;
          for (let dy = -r; dy <= r && ok; dy++) for (let dx = -r; dx <= r && ok; dx++) if (dx * dx + dy * dy <= r * r && !inPort(tx + dx, ty + dy)) ok = false;
          if (!ok) continue;
          const x = (tx + 0.5) * ts;
          const y = (ty + 0.5) * ts;
          cand.push({ x, y, d: gate ? Math.hypot(x - gate.x, y - gate.y) : 0 });
        }
      }
    }
    cand.sort((a, b) => a.d - b.d);
    const out: { p: Vec2; door: Vec2 }[] = [];
    const gap = P.spacing * ts;
    for (const c of cand) {
      if (out.length >= n) break;
      if (out.some((o) => Math.hypot(o.p.x - c.x, o.p.y - c.y) < gap)) continue;
      const door = this.doorAt(c.x, c.y);
      if (door) out.push({ p: { x: c.x, y: c.y }, door });
    }
    if (out.length < n && gate) {
      for (let k = out.length; k < n; k++) {
        const a = nav.nearestWalkable(gate.x + (k - n / 2) * 40, gate.y, 6);
        if (a < 0) continue;
        const p = { x: nav.worldX(a), y: nav.worldY(a) };
        out.push({ p, door: p });
      }
    }
    return out;
  }

  /** Дверь борта на площадке (x, y): сбоку (борт садится носом на запад — к городу), иначе где есть проход. */
  private doorAt(x: number, y: number): Vec2 | null {
    const { nav } = this.ctx;
    const d = AIRLIFT.pad.door;
    for (const [dx, dy] of [[0, d], [0, -d], [-d, 0], [d, 0], [0, 0]]) {
      const a = nav.nearestWalkable(x + dx, y + dy, 1);
      if (a >= 0) return { x: nav.worldX(a), y: nav.worldY(a) };
    }
    return null;
  }

  // ————— Вид —————

  /** Где борт на экране и на какой высоте (null — не в воздухе и не на площадке). */
  view(b: Bird): BirdView | null {
    const F = AIRLIFT.flight;
    const ease = (t: number) => 1 - (1 - t) * (1 - t);
    const easeIn = (t: number) => t * t;
    switch (b.phase) {
      case 'inbound': {
        const k = ease(Math.min(1, b.t / F.approach));
        return { x: b.from.x + (b.pad.x - b.from.x) * k, y: b.from.y + (b.pad.y - b.from.y) * k, alt: 1, heading: b.heading, landed: false, spin: 1 };
      }
      case 'landing':
        return { x: b.pad.x, y: b.pad.y, alt: 1 - ease(Math.min(1, b.t / F.land)), heading: b.heading, landed: false, spin: 1 };
      case 'landed':
        return { x: b.pad.x, y: b.pad.y, alt: 0, heading: b.heading, landed: true, spin: 0.6 };
      case 'lifting':
        return { x: b.pad.x, y: b.pad.y, alt: easeIn(Math.min(1, b.t / F.lift)), heading: b.heading, landed: false, spin: 1 };
      case 'outbound': {
        const k = easeIn(Math.min(1, b.t / F.leave));
        return { x: b.pad.x + (b.to.x - b.pad.x) * k, y: b.pad.y + (b.to.y - b.pad.y) * k, alt: 1, heading: b.heading, landed: false, spin: 1 };
      }
      default:
        return null;
    }
  }
}
