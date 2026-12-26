import './ui/fonts.css';
import './ui/styles.css';
import './ui/menus.css';
import './ui/title.css';
import './ui/touch.css';
import { Game } from './core/Game';
import { POPULATION } from './config/population';
import { composer } from './entities/pixel/composer';
import { fetchMap } from './world/mapIO';

/**
 * Точка входа. Параметры адреса:
 *   ?seed=123   — сгенерировать карту по seed (записывается автоматически)
 *   ?map=city1  — загрузить public/maps/city1.json
 *   ?npcs=40    — ровно столько NPC-граждан (в обход уровня населения из меню)
 *   ?debug=1    — сразу включить отладку ИИ
 *   ?mode=squad — экспериментальный режим «отряд на отряд» (&side=combine — за Протекторат)
 *   ?touch=1    — сенсорное управление и с мышью (на телефоне включается само при первом касании)
 *   ?roofs=0    — без крыш и фасадов (план этажа виден весь, как раньше)
 *   ?hz=165     — частота экрана: ритм кадров держит сама игра (ставит лаунчер, когда снял ограничитель браузера)
 * Без ?seed и ?map игра продолжается из сохранения в браузере (если есть).
 */
const params = new URLSearchParams(location.search);
/** Частота экрана, если кадры считает сама игра; 0 — браузер. */
const hz = Math.max(0, Math.min(1000, Number(params.get('hz')) || 0));
document.documentElement.classList.toggle('paced', hz > 0);
composer.start();
const canvas = document.getElementById('game') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui')!;
const loading = document.getElementById('loading');
// Ошибка при запуске — текстом на экране загрузки (иначе загрузка висит без объяснений).
// Экрана загрузки уже нет — ошибку показывает сама игра (строкой в журнале).
const showError = (e: unknown): void => {
  const err = document.getElementById('loading-err');
  if (!err) return started?.fault(e);
  err.textContent = `Ошибка запуска: ${e instanceof Error ? e.stack ?? e.message : String(e)}`;
};
let started: Game | null = null;
// Подсказка на экране загрузки — случайная.
const LOADING_TIPS = [
  'После комендантского часа патрули ГО стреляют без предупреждения.',
  'Без удостоверения на КПП не пустят — а то и задержат.',
  'Раненого своего можно поднять — даже без бинта.',
  'Газета «Вестник» — распоряжения Коменданта и сводки с ГЭС.',
  'Подполье помнит тех, кто помогал. Протекторат — тоже.',
  'В толпе легче затеряться, чем в пустом переулке.',
  'Пайки раздают на площади. Опоздавшим не достаётся.',
  'Бандиты держатся своих — один выстрел, и сбегутся все.',
];
const tip = document.getElementById('loading-tip');
if (tip) tip.textContent = LOADING_TIPS[Math.floor(Math.random() * LOADING_TIPS.length)];
window.addEventListener('error', (e) => showError(e.error ?? e.message));
window.addEventListener('unhandledrejection', (e) => showError(e.reason));

// ?npcs= — ровно столько граждан (в обход уровня населения из настроек); без него — по уровню.
const npcs = params.has('npcs') ? Math.max(0, Math.min(POPULATION.maxCitizens, Number(params.get('npcs')) || 0)) : null;
const game = new Game(canvas, uiRoot, { npcs, roofs: params.get('roofs') !== '0' });
// Для отладки из консоли браузера.
(window as unknown as { game: Game }).game = game;
started = game;

async function boot(): Promise<void> {
  const mapName = params.get('map');
  // Дать экрану загрузки отрисоваться до тяжёлой генерации (она синхронная и держит поток).
  await new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 60)));
  try {
    // Без явного seed/карты — продолжаем сохранённую игру, если она есть.
    // (seed в адресе, совпадающий с сохранением, — это та же игра после перезагрузки).
    const saved = mapName ? null : Game.readSave();
    // Сохранение есть, но не читается — отложить копию, пока новая игра его не затёрла.
    if (!mapName && !saved && Game.keepBrokenSave()) console.warn('Сохранение не читается — копия отложена.');
    const save = saved && (!params.has('seed') || Number(params.get('seed')) === saved.seed) ? saved : null;
    if (mapName) game.loadMap(await fetchMap(`${import.meta.env.BASE_URL}maps/${mapName}.json`));
    else if (save) game.resume(save);
    else game.regenerate(params.has('seed') ? Math.abs(Math.floor(Number(params.get('seed')))) || 0 : undefined);
  } catch (e) {
    console.error(e);
    // Мир мог собраться наполовину, уже с ролью из сохранения: копия — до того, как автосохранение его затрёт.
    const kept = !mapName && Game.keepBrokenSave();
    game.regenerate();
    const text = `Не удалось ${kept ? 'открыть сохранение (его копия отложена)' : 'загрузить карту'}: ${(e as Error).message}`;
    game.ui.dev.message(text, true);
    game.bus.emit('log', { text, kind: 'system' });
  }
  if (params.has('debug')) game.debug.enabled = true;
  if (params.get('touch') === '1') {
    game.touch.forced = true;
    game.touch.enable(true);
  }
  // ?mode=squad — сразу «отряд на отряд» (side=combine — за Протекторат); иначе главное меню поверх
  // уже созданного города (он живёт за ним, пока меню открыто — на паузе).
  if (params.get('mode') === 'squad') game.startArena(params.get('side') === 'combine' ? 'combine' : 'rebel');
  else game.ui.menu.open('main');
  // Кадр города — ещё под экраном загрузки, после меню: герои заставки читают свои рисунки с видеокарты, пока та свободна.
  game.prime();
  await new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  // Плавно гасим экран загрузки поверх уже готового меню.
  if (loading) {
    loading.classList.add('ld-out');
    setTimeout(() => loading.remove(), 700);
  }
  canvas.focus();
  game.loop.hz = hz;
  game.loop.start();
}

boot().catch(showError);
