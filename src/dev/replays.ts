/**
 * Реплеи для главного меню (sheets/replays.html): массовые сцены, снятые в самой игре, — город, свет, пешки, оружие и попадания
 * её же, постановка только в том, кто где стоит и куда идёт. ?scene=plaza|avenue|uptown — поставить, «Записать» — ролик и
 * заставка (первый кадр) для public/menu. Графика города или пешек изменилась — переснять (docs/ui.md, «Главное меню»).
 * Одна страница — одна сцена: следующую открывать заново, чтобы не осталось дыма и гильз от прошлой.
 */
import '../ui/styles.css';
import { Game } from '../core/Game';
import { Rng } from '../core/rng';
import type { Vec2 } from '../core/math';
import type { AiContext } from '../ai/AiContext';
import type { Brain } from '../ai/Brain';
import type { Character } from '../entities/Character';
import { createCharacter } from '../entities/factory';
import type { CpUnitId } from '../config/factions';
import type { ProfessionId } from '../config/professions';
import { Mover } from '../ai/Mover';
import { Gunner } from '../ai/Gunner';
import { faceMovement } from '../ai/facing';
import { ARENA, type ArenaSide, type ArenaUnit } from '../config/arena';
import { CHARACTER } from '../config/entities';
import { HOSPITAL_LOOK } from '../config/hospital';
import { LIGHTING } from '../config/lighting';
import { RENDER } from '../config/render';
import { GORE } from '../config/gore';
import { breathe, filmCanvas } from './webm';

const SEED = 800100918;
const SIZE = { w: 1920, h: 1080, dpr: 1.2 };
const FPS = 30;
const DT = 1 / 60;
const rng = new Rng(17);
const rnd = (a: number, b: number): number => rng.range(a, b);
const T = 16;

// ——— Кто воюет ———
const cp = (cpUnit: CpUnitId, kit: string): ArenaUnit => ({ faction: 'cp', cpUnit, profession: null, kit }) as ArenaUnit;
const rebel = (profession: ProfessionId, kit: string): ArenaUnit => ({ faction: 'rebel', profession, kit }) as ArenaUnit;
const GUARD: [number, ArenaUnit][] = [[7, cp('su3', 'cp_su')], [5, cp('pcu1', 'cp_sgt')], [6, cp('pcu3', 'cp_sgt')], [1, cp('su2', 'cp_su_medic')], [1, cp('ofc', 'cp_sgt')]];
const CROWD: [number, ArenaUnit][] = [[10, rebel('partisan', 'rebel_partisan')], [4, rebel('rebel_soldier', 'rebel_soldier')], [2, rebel('veteran', 'rebel_veteran')], [1, rebel('rebel_medic', 'rebel_medic')], [3, rebel('rebel_recruit', 'rebel_recruit')]];
/** n бойцов состава по долям, вперемешку. */
function team(mix: [number, ArenaUnit][], n: number): ArenaUnit[] {
  const sum = mix.reduce((s, [k]) => s + k, 0);
  const all = mix.flatMap(([k, u]) => Array.from({ length: Math.ceil((k / sum) * n) }, () => u));
  return shuffle(all).slice(0, n);
}
function shuffle<X>(a: X[]): X[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ——— Приказы ———
interface Leg extends Vec2 { hold: number; run: boolean; crouch?: boolean }
/** Боец массовки: идёт своей дорожкой (точки с остановками), стреляет на ходу и с места — стрельба и прицел обычные (Gunner). */
class ExtraBrain implements Brain {
  readonly mover = new Mover(CHARACTER.walkSpeed);
  readonly stateName = 'массовка';
  private readonly gunner: Gunner;
  private k = -1;

  constructor(ctx: AiContext, private readonly legs: readonly Leg[], private left: number) {
    this.gunner = new Gunner(ctx.rng);
  }

  update(self: Character, ctx: AiContext, dt: number): void {
    this.gunner.update(self, ctx, dt);
    const m = this.mover;
    if (m.status === 'arrived' || m.status === 'idle' || m.status === 'failed') {
      m.stop();
      self.crouch = !!this.legs[this.k]?.crouch;
      const next = this.legs[this.k + 1];
      if (next && (this.left -= dt) <= 0) {
        this.k++;
        this.left = next.hold;
        self.crouch = false;
        m.speed = next.run ? CHARACTER.runSpeed * rnd(0.86, 1) : CHARACTER.walkSpeed;
        const a = ctx.nav.nearestWalkable(next.x, next.y, 4);
        if (a >= 0) m.goTo(self, ctx, a);
      }
    }
    m.update(self, ctx, dt);
    if (!this.gunner.look(self, ctx, dt)) faceMovement(self, ctx, dt);
  }
}

// ——— Игра без игрока ———
// Внутренности игры открыты только здесь: съёмке нужны камера, туман и цикл, которых снаружи нет.
const game = new Game(document.getElementById('game') as HTMLCanvasElement, document.getElementById('ui')!, { npcs: 0, roofs: true });
const G = game as any;
const cam = { x: 0, y: 0 };

function openCity(): void {
  G.regenerate(SEED);
  G.loop.stop();
  G.ui.menu.close();
  G.ui.roles.close();
  G.setAtmosphere({ ...G.atmosphere, on: true, quality: 'high', auto: false, rays: true, glow: true, clouds: true, shadows: true, life: true, film: false, weather: true });
  // Холст ролика — своего размера, окно ни при чём.
  G.resize = (): void => undefined;
  G.canvas.width = SIZE.w;
  G.canvas.height = SIZE.h;
  G.camera.resize(SIZE.w / SIZE.dpr, SIZE.h / SIZE.dpr, SIZE.dpr);
  G.camera.follow = function follow(): void {
    this.prevX = this.x = cam.x;
    this.prevY = this.y = cam.y;
  };
  // Видно всех, кроме самого игрока; туман, метки, подписи и прицел — не для кино.
  G.updateVisibility = (): void => { for (const c of G.entities.list) c.visible = c !== G.player; };
  const off = (): void => undefined;
  for (const [o, keys] of [
    [G, ['drawCondition', 'drawWaypoints', 'drawCrosshair']],
    [G.fog, ['draw']], [G.useTag, ['draw']], [G.entityRenderer, ['drawLabels']],
    [G.effects, ['drawFrontMarkers', 'drawAlert', 'drawPoints', 'drawLabor']],
    [G.aim, ['drawPlayerCone', 'drawSpreadRing', 'drawNpcCones']],
  ] as [any, string[]][]) for (const k of keys) o[k] = off;
  Object.assign(RENDER.entity.downed, { ring: 'transparent', ringBack: 'transparent' });
  Object.assign(HOSPITAL_LOOK.alert, { count: 0 });
  // Крови — чуть: полторы сотни человек залили бы площадь за секунды, а это заставка.
  Object.assign(GORE, { life: 9 });
  Object.assign(GORE.hit, { base: 1, perDamage: 0.04, max: 4, lethal: 4, head: 2 });
  Object.assign(GORE.decal, { rx: 2.4, ry: 1.5, dots: [0, 2], reach: 6 });
  Object.assign(GORE.splat, { along: 2.4, across: 1.2, dots: [1, 2], reach: 6 });
  // Крыши — вокруг камеры, а не игрока; домов в разрезе нет.
  G.updateRoofs = function roofs(): void {
    if (!this.roofsWarm) this.roofs.prebuild(cam.x, cam.y);
    this.roofsWarm = true;
    this.roofs.setCut(-1);
    this.roofs.update(DT * 2);
  };
}

/** Прямоугольник зоны, тайлы. */
function zoneBox(pick: (z: { kind: string; name: string }) => boolean): { x0: number; y0: number; x1: number; y1: number } {
  const m = game.map;
  const ids = new Set(m.zones.filter(pick).map((z) => z.id));
  const b = { x0: m.width, y0: m.height, x1: 0, y1: 0 };
  for (let y = 0; y < m.height; y++) for (let x = 0; x < m.width; x++) if (ids.has(m.zoneGrid[y * m.width + x])) {
    b.x0 = Math.min(b.x0, x);
    b.y0 = Math.min(b.y0, y);
    b.x1 = Math.max(b.x1, x);
    b.y1 = Math.max(b.y1, y);
  }
  return b;
}

/** n мест под открытым небом в прямоугольнике тайлов — редкой сеткой со сбоем. */
function places(x0: number, y0: number, x1: number, y1: number, n: number): Vec2[] {
  const out: Vec2[] = [];
  const step = Math.sqrt(((x1 - x0) * (y1 - y0)) / (n * 1.5));
  for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) {
    const a = G.nav.nearestWalkable((x + rnd(0, step * 0.7)) * T, (y + rnd(0, step * 0.7)) * T, 3);
    if (a < 0) continue;
    const p = { x: G.nav.worldX(a) + rnd(-4, 4), y: G.nav.worldY(a) + rnd(-4, 4) };
    if (['avenue', 'plaza'].includes(game.map.zoneAtWorld(p.x, p.y)?.kind ?? '')) out.push(p);
  }
  return shuffle(out).slice(0, n);
}

/** Две толпы на своих местах, по правилам «отряд на отряд» (город пуст, бой — обычный). Гранат — nades на всех. */
function muster(teams: Record<ArenaSide, ArenaUnit[]>, at: Record<ArenaSide, Vec2[]> | null, nades: number): void {
  Object.assign(ARENA.teams, teams);
  game.startArena('rebel');
  if (at) {
    Object.assign(G.arena.bases, at);
    G.arena.spawnPoint = (side: ArenaSide, k: number): Vec2 => at[side][k % at[side].length];
    G.arena.startRound();
  }
  // Игрок не участвует. Дым закрыл бы кадр, гранаты — забелили бы его.
  Object.assign(G.player, { x: 40, y: 40, prevX: 40, prevY: 40, health: 1e9 });
  for (const c of shuffle(G.entities.list.filter((p: Character) => !p.isPlayer)) as Character[]) {
    for (const id of ['smoke_grenade', 'fire_grenade', 'grenade', 'flashbang'] as const) {
      const n = c.inventory.count(id);
      if (n) c.inventory.remove(id, n);
    }
    if (nades-- > 0) c.inventory.add('grenade', 1);
  }
}

/** Дорожка каждому: legs — точки, delay — через сколько тронется; tough — запас здоровья (сцена не кончается за секунды). */
function orders(side: ArenaSide, tough: number, path: (c: Character) => { delay: number; legs: Leg[] }): void {
  for (const c of G.arena.members[side] as Character[]) {
    if (c.isPlayer) continue;
    const { delay, legs } = path(c);
    c.brain = new ExtraBrain(G.ai, legs, delay);
    c.maxHealth = c.health = c.maxHealth * tough;
  }
}

/** Горожане в своей одежде и без оружия: стоят на местах at и бегут в панике своей дорожкой. */
function bystanders(at: readonly Vec2[], path: (p: Vec2) => { delay: number; legs: Leg[] }): void {
  for (const p of at) {
    const c = createCharacter(G.entities, rng, 'citizen', p.x, p.y);
    G.ai.wardrobe.dress(c);
    c.task = 'panic';
    const { delay, legs } = path(p);
    c.brain = new ExtraBrain(G.ai, legs, delay);
  }
}

// ——— Сцены ———
interface Scene {
  title: string;
  /** Время суток (доля), погода, масштаб камеры, сколько прожить до съёмки и снимать, с. */
  day: number;
  mist: number;
  zoom: number;
  warm: number;
  length: number;
  stage: () => void;
}
const SCENES: Record<string, Scene> = {
  plaza: {
    title: 'Площадь: толпа идёт на строй ВС', day: 0.7, mist: 0.05, zoom: 0.8, warm: 0.7, length: 11,
    stage: () => {
      const b = zoneBox((z) => z.kind === 'plaza');
      const y1 = b.y1 - 1;
      muster({ combine: team(GUARD, 62), rebel: team(CROWD, 84) }, { combine: places(b.x0 + 24, b.y0 - 5, b.x0 + 35, y1, 62), rebel: places(b.x0 - 10, b.y0 - 6, b.x0 + 6, y1, 84) }, 5);
      const x = (a: number, c: number): number => (b.x0 + rnd(a, c)) * T;
      orders('rebel', 7, ({ y }) => ({ delay: rnd(0, 0.5), legs: [
        { x: x(6, 11), y: y + rnd(-30, 30), hold: rnd(0.1, 0.7), run: true },
        { x: x(12, 17), y: y + rnd(-40, 40), hold: rnd(0.3, 1.4), run: true, crouch: rng.chance(0.35) },
        { x: x(17, 21), y: y + rnd(-40, 40), hold: rnd(0.6, 2), run: true },
        { x: x(20, 26), y: y + rnd(-40, 40), hold: 9, run: true },
      ] }));
      orders('combine', 5, (c) => ({ delay: rnd(0, 1), legs: c.x < (b.x0 + 29) * T
        ? [{ x: x(23, 25), y: c.y + rnd(-20, 20), hold: rnd(3, 5), run: false, crouch: rng.chance(0.5) }, { x: x(25, 28), y: c.y + rnd(-20, 20), hold: 9, run: false }]
        : [{ x: x(25, 28), y: c.y + rnd(-20, 20), hold: rnd(3, 5), run: true }, { x: x(22, 26), y: c.y + rnd(-20, 20), hold: 9, run: false }] }));
      cam.x = ((b.x0 + b.x1 + 1) / 2) * T;
      cam.y = (b.y0 + 13.5) * T;
    },
  },
  avenue: {
    title: 'Проспект у Управы: уличный бой', day: 0.765, mist: 0.12, zoom: 0.8, warm: 1.2, length: 11,
    stage: () => {
      const n = zoneBox((z) => z.kind === 'nexus');
      const a = zoneBox((z) => z.name === 'Главный проспект');
      const x0 = n.x0 - 6;
      muster({ combine: team(GUARD, 56), rebel: team(CROWD, 72) }, { combine: places(x0 + 51, a.y0, x0 + 72, a.y1 + 1, 56), rebel: places(x0, a.y0, x0 + 24, a.y1 + 1, 72) }, 4);
      orders('rebel', 7, (c) => ({ delay: rnd(0, 0.6), legs: [
        { x: c.x + rnd(80, 190), y: c.y + rnd(-20, 20), hold: rnd(0.2, 1), run: true, crouch: rng.chance(0.3) },
        { x: c.x + rnd(210, 330), y: c.y + rnd(-24, 24), hold: rnd(0.4, 1.6), run: true, crouch: rng.chance(0.3) },
        { x: c.x + rnd(330, 480), y: c.y + rnd(-24, 24), hold: 9, run: true },
      ] }));
      orders('combine', 5, (c) => ({ delay: rnd(0, 1.2), legs: [
        { x: c.x - rnd(60, 150), y: c.y + rnd(-16, 16), hold: rnd(1.5, 3), run: rng.chance(0.4), crouch: rng.chance(0.4) },
        { x: c.x - rnd(120, 200), y: c.y + rnd(-16, 16), hold: 9, run: false, crouch: rng.chance(0.3) },
      ] }));
      cam.x = (x0 + 41) * T;
      cam.y = ((a.y0 + a.y1) / 2 + 2.5) * T;
    },
  },
  uptown: {
    title: 'Верхний город: люди бегут, ВС наступает', day: 0.77, mist: 0.12, zoom: 0.8, warm: 0.9, length: 11,
    stage: () => {
      const a = zoneBox((z) => z.name === 'Главный проспект');
      const x0 = a.x1 - 92;
      const box = (l: number, r: number, n: number): Vec2[] => places(x0 + l, a.y0, x0 + r, a.y1 + 1, n);
      muster({ combine: team(GUARD, 56), rebel: team(CROWD, 48) }, { combine: box(19, 40, 56), rebel: box(-42, -19, 48) }, 3);
      orders('rebel', 7, (c) => ({ delay: rnd(0, 0.8), legs: [
        { x: c.x + rnd(110, 220), y: c.y + rnd(-20, 20), hold: rnd(0.2, 1), run: true, crouch: rng.chance(0.35) },
        { x: c.x + rnd(240, 360), y: c.y + rnd(-24, 24), hold: rnd(0.6, 2), run: true, crouch: rng.chance(0.35) },
        { x: c.x + rnd(360, 470), y: c.y + rnd(-24, 24), hold: 9, run: true },
      ] }));
      orders('combine', 5, (c) => ({ delay: rnd(0, 0.8), legs: [
        { x: c.x - rnd(90, 170), y: c.y + rnd(-14, 14), hold: rnd(0.8, 2), run: false, crouch: rng.chance(0.3) },
        { x: c.x - rnd(180, 280), y: c.y + rnd(-14, 14), hold: 9, run: false, crouch: rng.chance(0.3) },
      ] }));
      bystanders(box(-16, 17, 52), (q) => ({ delay: rnd(0, 2.2), legs: [
        { x: q.x - rnd(200, 420), y: q.y + rnd(-50, 50), hold: rnd(0, 0.6), run: true },
        { x: q.x - rnd(760, 1100), y: q.y + rnd(-30, 30), hold: 9, run: true },
      ] }));
      cam.x = x0 * T;
      cam.y = ((a.y0 + a.y1) / 2 - 1.4) * T;
    },
  },
};

const name = new URLSearchParams(location.search).get('scene') ?? 'plaza';
const scene = SCENES[name] ?? SCENES.plaza;
const step = (n: number, last = true): void => { for (let i = 0; i < n; i++) G.update(DT, last && i === n - 1); };
/** Нарисовать в свете сцены: время мира своё, время суток — заданное. */
function paint(): void {
  const t = G.time;
  G.time = (scene.day - LIGHTING.start) * LIGHTING.dayLength + (t - started);
  try {
    G.render(1);
  } finally {
    G.time = t;
  }
}
let started = 0;

/** Поставить сцену и прожить до начала съёмки. */
async function ready(): Promise<void> {
  openCity();
  scene.stage();
  G.loop.stop();
  G.camera.setZoom(scene.zoom);
  G.weather.force = { rain: 0, wet: 0.05, overcast: 0, mist: scene.mist };
  started = G.time;
  step(Math.round(scene.warm / DT));
  // Крыши, фасады и спрайты пешек готовятся понемногу — рисуем, пока не дорисуются.
  for (let i = 0; i < 40; i++) {
    paint();
    await breathe();
  }
}

/** Снять ролик и заставку. */
async function record(progress: (i: number, n: number) => void = () => undefined): Promise<{ video: Blob; poster: Blob }> {
  const frames = scene.length * FPS;
  paint();
  const poster = await new Promise<Blob>((r) => G.canvas.toBlob(r, 'image/jpeg', 0.82));
  const video = await filmCanvas(G.canvas, { frames, fps: FPS, bitrate: 7e6, progress: (i) => progress(i, frames), draw: () => {
    step(Math.round(1 / FPS / DT));
    paint();
  } });
  return { video, poster };
}

const bar = document.getElementById('bar')!;
bar.innerHTML = `${Object.entries(SCENES).map(([k, s]) => `<a href="?scene=${k}"${s === scene ? ' class="on"' : ''}>${s.title}</a>`).join('')}<button type="button">Записать</button><output></output>`;
const say = (html: string): void => { bar.querySelector('output')!.innerHTML = html; };
say('ставлю сцену…');
const staged = new Promise((r) => setTimeout(r, 50)).then(ready).then(() => say('готово к съёмке'));
bar.querySelector('button')!.addEventListener('click', () => void film());
async function film(): Promise<{ video: Blob; poster: Blob }> {
  await staged;
  const out = await record((i, n) => { if (i % 10 === 0) say(`кадр ${i} из ${n}`); });
  const link = (b: Blob, file: string): string => `<a href="${URL.createObjectURL(b)}" download="${file}">${file} · ${(b.size / 1048576).toFixed(1)} МБ</a>`;
  say(link(out.video, `${name}.webm`) + link(out.poster, `${name}.jpg`));
  return out;
}
// Для съёмки из консоли: await replays.film() → { video, poster }.
Object.assign(window, { game, replays: { film, staged, scene: name } });
