// Окно игры для Windows (Electron): открывает собранную игру из папки web рядом. Исходник — desktop/ проекта, в сборке
// лежит в resources/app. Описание — docs/architecture.md («Настольная сборка»).
const { app, BrowserWindow, Menu, screen } = require('electron');
const fs = require('fs');
const path = require('path');

// Ноутбук с двумя видеокартами отдаёт окну встроенную: просим игровую (холст рисует видеокарта — разница в разы).
app.commandLine.appendSwitch('force_high_performance_gpu');
// Память движка: по умолчанию он устраивал полную уборку на каждых 80 МБ — раз в 3–4 с рывок до 14 мс. Живого в игре около
// 70 МБ, до 500 — раз в минуты; место под новое — 32 МБ: мелкие уборки вдесятеро реже.
app.commandLine.appendSwitch('js-flags', '--min-semi-space-size=32 --max-semi-space-size=32 --initial-heap-size=500');

/** Ошибки игры — в errors.log рядом с сохранениями; файл разросся — начать заново. */
const LOG_MAX = 256 * 1024;
const log = (text) => {
  try {
    const file = path.join(app.getPath('userData'), 'errors.log');
    if (fs.existsSync(file) && fs.statSync(file).size > LOG_MAX) fs.renameSync(file, `${file}.old`);
    fs.appendFileSync(file, `${new Date().toISOString()} ${text}\n`);
  } catch {
    // Некуда писать — игра важнее журнала.
  }
};

/**
 * Ритм кадров. Экран ноутбука подключён к встроенной видеокарте, а рисует игровая: частоты экрана браузер тогда не видит
 * и держит свои 126 кадров в секунду вместо 165, неровно. В таком случае ограничитель кадров снимается, а срок каждого
 * кадра держит сама игра — ей сообщается частота экрана (?hz, src/core/GameLoop.ts). Снять ограничитель можно только до
 * запуска окна, поэтому на новом экране один раз (около секунды) кадры меряются, ответ запоминается, и если браузер от
 * экрана отстаёт — игра открывается заново. screens — экран (номер и частота) → отстаёт ли; last — на каком играли.
 */
const RHYTHM = path.join(app.getPath('userData'), 'screens.json');
/** Отстаёт: кадр в среднем длиннее экранного во столько раз. */
const LAGS = 1.06;
/** Перезапуск ради ритма уже был: второй раз подряд не перезапускать. */
const RETRY = '--rhythm-set';
let rhythm = { last: '', screens: {} };
try {
  rhythm = { ...rhythm, ...JSON.parse(fs.readFileSync(RHYTHM, 'utf8')) };
} catch {
  // Первый запуск.
}
const free = rhythm.screens[rhythm.last] === true;
if (free) app.commandLine.appendSwitch('disable-frame-rate-limit');

const display = () => screen.getDisplayMatching(win.getBounds());
const hz = () => Math.round(display().displayFrequency) || 60;

/** Средний кадр пустого окна, мс (без самых долгих — первый запуск дёргается); null — окно закрыли или свернули. */
async function frameTime() {
  const page = '<body style="margin:0;height:100vh;display:grid;place-items:center;background:#0b0806;color:#7d6a45;font:16px sans-serif">Подстраиваю кадры под экран — это один раз';
  const run = `new Promise((done) => {
    const at = [];
    const step = (t) => {
      at.push(t);
      if (at.length < 30 || t - at[20] < 800) return requestAnimationFrame(step);
      const d = at.slice(21).map((x, i) => x - at[i + 20]).sort((a, b) => a - b);
      const n = Math.ceil(d.length * 0.85);
      done(d.slice(0, n).reduce((a, b) => a + b, 0) / n);
    };
    requestAnimationFrame(step);
  })`;
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><title>Project Occupation</title>${page}`)}`);
    return await Promise.race([win.webContents.executeJavaScript(run), new Promise((r) => setTimeout(r, 5000, null))]);
  } catch {
    return null;
  }
}

/** Ограничитель кадров — как нужно этому экрану; true — игра перезапускается. */
async function setRhythm() {
  const key = `${display().id}@${hz()}`;
  const was = JSON.stringify(rhythm);
  // С уже снятым ограничителем экран не измерить: новый экран — пока своим ритмом, мерка — в следующий запуск.
  if (!free && !(key in rhythm.screens)) {
    const ms = await frameTime();
    if (!win) return true;
    if (ms) rhythm.screens[key] = ms > (1000 / hz()) * LAGS;
  }
  rhythm.last = key;
  if (JSON.stringify(rhythm) !== was) {
    try {
      fs.writeFileSync(RHYTHM, JSON.stringify(rhythm));
    } catch {
      return false;
    }
  }
  if ((rhythm.screens[key] ?? free) === free || process.argv.includes(RETRY)) return false;
  app.relaunch({ args: [...process.argv.slice(1), RETRY] });
  app.exit(0);
  return true;
}

let win = null;
/** Когда процесс игры падал (мс): упал третий раз за минуту — не перезапускать по кругу. */
let crashes = [];
let reviving = false;

async function open() {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({ width: 1280, height: 800, backgroundColor: '#0b0806', title: 'Project Occupation' });
  win.on('closed', () => (win = null));
  win.maximize();
  if (await setRhythm()) return;
  if (!win) return;
  win.loadFile(path.join(__dirname, 'web', 'index.html'), free ? { query: { hz: String(hz()) } } : undefined);
  if (free) {
    // Окно перенесли на другой экран, сменили частоту — ритм следом.
    const tell = () => win?.webContents.executeJavaScript(`window.game && (window.game.loop.hz = ${hz()})`).catch(() => undefined);
    win.on('moved', tell);
    screen.on('display-metrics-changed', tell);
  }
  win.webContents.on('console-message', (_e, level, message, line, source) => {
    if (level >= 3) log(`${message} (${path.basename(source || '')}:${line})`);
  });
  // Процесс игры упал (драйвер видеокарты, память): окно осталось бы пустым — открыть заново с последнего сохранения.
  win.webContents.on('render-process-gone', (_e, { reason, exitCode }) => {
    // Об одном падении Electron сообщает дважды подряд.
    if (reason === 'clean-exit' || reviving) return;
    const now = Date.now();
    log(`Процесс игры упал: ${reason} (${exitCode})`);
    crashes = crashes.filter((t) => now - t < 60_000);
    crashes.push(now);
    if (crashes.length >= 3) return app.quit();
    // Не сразу: перезагрузка посреди второго сообщения о падении пропадает, окно остаётся пустым.
    reviving = true;
    setTimeout(() => {
      reviving = false;
      win?.webContents.reload();
    }, 700);
  });
}

// Вторая копия читала бы то же хранилище, занятое первой, — и открылась бы без сохранения. Вместо неё — первое окно.
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(open);
}
app.on('window-all-closed', () => app.quit());
