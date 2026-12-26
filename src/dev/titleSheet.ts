/**
 * Лист заставки (sheets/title.html): главное меню целиком без города — GameMenu с пустой игрой за ним. ?role=1 — есть что
 * продолжать, ?screen=settings — открыть пункт, ?still=1 — без видео. ?cast=4 — герои обеих сторон поштучно, крупность 2, 3, 4, 6.
 */
import '../ui/fonts.css';
import '../ui/styles.css';
import '../ui/menus.css';
import '../ui/title.css';
import { GameMenu, type GameMenuHost } from '../ui/GameMenu';
import { previewLook } from '../ui/menuArt';
import { CP_UNIT } from '../config/factions';
import { TITLE, type TitleActor } from '../config/title';
import { castMember } from '../ui/title/cast';
import { defaultAtmo } from '../world/atmosphere';

const q = new URLSearchParams(location.search);
if (q.has('cast')) {
  const k = Number(q.get('cast')) as TitleActor['k'];
  const cols = Number(q.get('cols') ?? 5);
  const seeds = q.get('seeds')?.split(',').map(Number);
  const only = q.get('only')?.split(',').map(Number);
  let list = [...TITLE.people.map((a) => [a, 1] as const), ...TITLE.guard.map((a) => [a, -1] as const)];
  if (only) list = only.map((i) => list[i]);
  if (seeds) list = list.flatMap(([a, d]) => seeds.map((seed) => [{ ...a, seed }, d] as const));
  const cv = document.createElement('canvas');
  cv.width = 62 * k * cols;
  cv.height = 58 * k * Math.ceil(list.length / cols);
  cv.style.cssText = `width:${cv.width * Number(q.get('z') ?? 1)}px;image-rendering:pixelated;background:#5a4632`;
  document.body.append(cv);
  const ctx = cv.getContext('2d')!;
  list.forEach(([a, dir], i) => {
    const { sprite: s } = castMember({ ...a, k }, dir);
    ctx.drawImage(q.has('lit') ? s.lit : s.cv, Math.round(((i % cols) + 0.5) * 62 * k - s.ox), Math.round((Math.floor(i / cols) + 0.93) * 58 * k - s.oy));
  });
} else {
  const role = q.has('role');
  const host = {
    canContinue: () => role, continueGame: () => undefined, newGame: () => undefined, save: () => true, changeRole: () => undefined, toggleSound: () => true, soundMuted: false,
    atmosphere: defaultAtmo(), raysPossible: true, maxFps: 0, cycleFps: () => undefined, setAtmosphere: () => undefined, togglePawnStyle: () => undefined, pawnsPixel: true, plateMode: 'all', cyclePlates: () => undefined,
    populationLabel: 'СРЕДНЕЕ', cyclePopulation: () => undefined, startArena: () => undefined, inArena: false, leaveArena: () => undefined,
    idCard: () => (role ? { name: 'Павел Рощин', cid: '40217', role: 'Внутренняя стража', detail: 'Сержант', loyalty: null, money: 214, look: previewLook('cp', CP_UNIT.pcu1, null, 3), weapon: 'mp7', wanted: false, forged: false, seed: 800100918, clock: '18:42 · закат, туман' } : null),
  } as unknown as GameMenuHost;
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;inset:0';
  document.body.append(root);
  const menu = new GameMenu(root, host);
  menu.open(q.has('pause') ? 'pause' : 'main');
  for (const s of q.get('screen')?.split(',') ?? []) document.querySelector<HTMLButtonElement>(`[data-act="${s}"]`)?.click();
  (window as unknown as { menu: GameMenu }).menu = menu;
}
document.body.dataset.ready = '1';
