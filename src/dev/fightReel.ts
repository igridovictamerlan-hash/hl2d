/**
 * Драки крупным планом (sheets/fights.html): школы боя в самой игре — площадь, свет, зеваки кругом, всё по-настоящему, поставлено
 * только кто с кем. ?scene=duel|throws|gang|army|lethal|key — сцена (key — дерётся игрок, приёмы — по клавише над соперником), ?seed= — другой исход. «Записать» — ролик .webm. ?day= — доля суток, ?zoom=, ?crowd= — сколько прохожих.
 * Из консоли: await fights.film() → Blob; await fights.sheet(n, dt) — раскадровка.
 */
import '../ui/styles.css';
import { Game } from '../core/Game';
import type { Character } from '../entities/Character';
import type { School } from '../config/martial';
import { spawnRole } from '../systems/Roster';
import { poiWorld } from '../systems/Population';
import { LIGHTING } from '../config/lighting';
import { breathe, filmCanvas } from './webm';
import { MeleeFighter } from '../ai/MeleeFighter';
import { Mover } from '../ai/Mover';

const q = new URLSearchParams(location.search);
const SIZE = { w: 960, h: 600, dpr: 1 };
const FPS = 30;
const DT = 1 / 60;
const game = new Game(document.getElementById('game') as HTMLCanvasElement, document.getElementById('ui')!, { npcs: 0, roofs: true });
const G = game as any;
const cam = { x: 0, y: 0 };

type Fighter = [School, number];
interface Scene { title: string; a: Fighter; b: Fighter[]; gang?: boolean; length: number; player?: boolean }
const SCENES: Record<string, Scene> = {
  duel: { title: 'карате × бокс', a: ['karate', 78], b: [['boxing', 74]], length: 16 },
  throws: { title: 'самбо × улица', a: ['sambo', 80], b: [['street', 60]], length: 14 },
  army: { title: 'армейский × карате', a: ['army', 78], b: [['karate', 70]], length: 16 },
  gang: { title: 'мастер против четверых', a: ['karate', 97], b: [['street', 40], ['street', 48], ['boxing', 45], ['street', 36]], gang: true, length: 20 },
  lethal: { title: 'Смертоносный × Уверенный++', a: ['karate', 97], b: [['sambo', 84]], length: 16 },
  key: { title: 'игрок: клавиша приёма', a: ['sambo', 84], b: [['boxing', 62], ['street', 45]], length: 20, player: true },
};
const name = q.get('scene') ?? 'duel';
const scene = SCENES[name] ?? SCENES.duel;
const fighters: Character[] = [];

function man(x: number, y: number): Character {
  const c = spawnRole(G.ai, { kind: 'citizen', faction: 'citizen', profession: 'citizen', division: null, rank: 0, kit: 'citizen', loyalty: 10 }, { x, y })!;
  c.law.lastCheck = G.ai.law.now;
  return c;
}
function train(c: Character, [school, level]: Fighter): Character {
  c.fight = { school, level, faction: c.faction, rank: c.rank, profession: c.profession };
  return c;
}

function stage(): void {
  G.regenerate(Number(q.get('seed') ?? 800100918));
  G.loop.stop();
  G.save = (): boolean => false;
  G.ui.menu.close();
  G.ui.roles.close();
  G.resize = (): void => undefined;
  G.canvas.width = SIZE.w;
  G.canvas.height = SIZE.h;
  G.camera.resize(SIZE.w / SIZE.dpr, SIZE.h / SIZE.dpr, SIZE.dpr);
  G.camera.follow = function follow(): void {
    this.prevX = this.x = cam.x;
    this.prevY = this.y = cam.y;
  };
  G.updateVisibility = (): void => { for (const c of G.entities.list) c.visible = !!scene.player || c !== G.player; };
  const off = (): void => undefined;
  for (const [o, keys] of [[G, ['drawCondition', 'drawWaypoints', 'drawCrosshair']], [G.fog, ['draw']], [G.useTag, ['draw']], [G.aim, ['drawPlayerCone', 'drawSpreadRing', 'drawNpcCones']]] as [any, string[]][]) for (const k of keys) o[k] = off;
  const ctx = G.ai;
  // Патруль разнял бы драку на второй секунде — на время съёмки ВС её не видят.
  ctx.law.fightCheck = (): boolean => false;
  const p = poiWorld(ctx, 'plaza_center')!;
  // Зрители — настоящие прохожие: встанут кругом сами.
  const n = Number(q.get('crowd') ?? 12);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + 0.3;
    const r = 110 + (i % 3) * 14;
    man(p.x + Math.cos(a) * r, p.y + Math.sin(a) * r);
  }
  const a = train(scene.player ? G.player : man(p.x - 28, p.y), scene.a);
  if (scene.player) {
    Object.assign(a, { x: p.x - 28, y: p.y, prevX: p.x - 28, prevY: p.y });
    hero = { c: a, mv: new Mover(60), f: new MeleeFighter(a), press: 0 };
  }
  fighters.push(a);
  scene.b.forEach((f, i) => {
    const b = train(man(p.x + 30 + i * 14, p.y + (i - (scene.b.length - 1) / 2) * 30), f);
    fighters.push(b);
    if (i) ctx.brawls.start(b, a, true, true);
    else ctx.brawls.start(a, b, true, true);
  });
  cam.x = p.x;
  cam.y = p.y;
}

/** Игрок на съёмке: сам ходит и бьёт, а клавишу жмёт, как только прочитал. */
let hero: { c: Character; mv: Mover; f: MeleeFighter; press: number } | null = null;
function play(h: NonNullable<typeof hero>): void {
  const { ai } = G;
  const foe = ai.brawls.opponentOf(h.c) as Character | null;
  const O = ai.combat.melee.openings;
  if (foe && !h.c.melee.move) h.f.tick(foe, ai, h.mv, 60, DT);
  h.mv.update(h.c, ai, DT);
  if (O.now && O.now.taken < 0 && (h.press += DT) > 0.55) O.press(h.c);
  if (!O.now) h.press = 0;
}

const step = (n: number, last = true): void => {
  for (let i = 0; i < n; i++) {
    if (hero) play(hero);
    G.update(DT, last && i === n - 1);
  }
  // Камера — за дракой, плавно.
  const on = fighters.filter((c) => c.alive && G.ai.brawls.fighting(c));
  const list = on.length ? on : fighters;
  const x = list.reduce((s, c) => s + c.x, 0) / list.length;
  const y = list.reduce((s, c) => s + c.y, 0) / list.length;
  cam.x += (x - cam.x) * 0.06 * n;
  cam.y += (y - 6 - cam.y) * 0.06 * n;
};
let started = 0;
function paint(): void {
  const t = G.time;
  G.time = (Number(q.get('day') ?? 0.62) - LIGHTING.start) * LIGHTING.dayLength + (t - started);
  try {
    G.render(1);
  } finally {
    G.time = t;
  }
}

async function ready(): Promise<void> {
  stage();
  G.loop.stop();
  G.camera.setZoom(Number(q.get('zoom') ?? 3));
  G.weather.force = { rain: 0, wet: 0.05, overcast: 0, mist: 0 };
  started = G.time;
  G.update(DT, true);
  for (let i = 0; i < 40; i++) {
    paint();
    await breathe();
  }
}

const bar = document.getElementById('bar')!;
bar.innerHTML = `${Object.entries(SCENES).map(([k, s]) => `<a href="?scene=${k}"${s === scene ? ' class="on"' : ''}>${s.title}</a>`).join('')}<button type="button">Записать</button><output></output>`;
const say = (html: string): void => { bar.querySelector('output')!.innerHTML = html; };
const staged = new Promise((r) => setTimeout(r, 50)).then(ready).then(() => say('готово к съёмке'));

/** Снять ролик (замирания кадра на сильных ударах нет: оно — у игрока). */
async function film(): Promise<Blob> {
  await staged;
  const frames = scene.length * FPS;
  const video = await filmCanvas(G.canvas, { frames, fps: FPS, bitrate: 5e6, progress: (i) => { if (i % 10 === 0) say(`кадр ${i} из ${frames}`); }, draw: () => {
    step(Math.round(1 / FPS / DT));
    paint();
  } });
  say(`<a href="${URL.createObjectURL(video)}" download="${name}.webm">${name}.webm · ${(video.size / 1048576).toFixed(1)} МБ</a>`);
  return video;
}

/** Раскадровка: cols × rows кадров через gap с. */
async function sheet(cols: number, rows: number, gap: number): Promise<Blob> {
  await staged;
  const k = 0.45;
  const cv = document.createElement('canvas');
  cv.width = Math.round(SIZE.w * k * cols);
  cv.height = Math.round(SIZE.h * k * rows);
  const x = cv.getContext('2d')!;
  for (let i = 0; i < cols * rows; i++) {
    for (let j = 0; j < Math.round(gap / DT); j += 2) step(2);
    paint();
    await breathe();
    paint();
    x.drawImage(G.canvas, (i % cols) * SIZE.w * k, Math.floor(i / cols) * SIZE.h * k, SIZE.w * k, SIZE.h * k);
  }
  return new Promise((r) => cv.toBlob((b) => r(b!), 'image/jpeg', 0.85));
}
bar.querySelector('button')!.addEventListener('click', () => void film());
Object.assign(window, { game, fights: { film, sheet, staged, fighters, step, paint, scene: name } });
