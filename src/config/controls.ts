/**
 * Привязка клавиш по KeyboardEvent.code — не зависит от раскладки (работает и на русской).
 */
export const CONTROLS = {
  up: ['KeyW', 'ArrowUp'],
  down: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  run: ['ShiftLeft', 'ShiftRight'],
  interact: ['KeyE'],
  inventory: ['Tab'],
  chat: ['Enter', 'NumpadEnter'],
  /** Открыть чат сразу с «/» для команды. */
  command: ['Slash'],
  roleAction: ['KeyF'],
  bigMap: ['KeyM'],
  /** Масштаб камеры: следующий из CAMERA.zoomLevels. */
  zoom: ['KeyV'],
  /** Подсказка по клавишам. */
  help: ['F1'],
  devPanel: ['F2'],
  debug: ['F3'],
  choice1: ['Digit1', 'Numpad1'],
  choice2: ['Digit2', 'Numpad2'],
  choice3: ['Digit3', 'Numpad3'],
  /** Досмотр вещей — за окном КПП. */
  choice4: ['Digit4', 'Numpad4'],
  reload: ['KeyR'],
  special: ['KeyG'],
  /** Следующее оружие / убрать (Q), убрать оружие (H). */
  nextWeapon: ['KeyQ'],
  holster: ['KeyH'],
  /** Оскорбить / задеть того, кто перед вами (может начаться драка). */
  insult: ['KeyO'],
  /** Бросить гранату к курсору: коротко — сразу, зажать — видно, куда упадёт, дольше — запал уже горит. */
  grenade: ['KeyT'],
  /** Удар прикладом / рукоятью (и средняя кнопка мыши). */
  butt: ['KeyL'],
  /** Сменить гранату (осколочная → дымовая → зажигательная). */
  grenadeKind: ['KeyY'],
  /** Перевязаться (бинт или аптечка): остановить кровотечение. */
  bandage: ['KeyB'],
  /** Поставить растяжку из гранаты под ноги (рядом с телом — заминировать тело). */
  mine: ['KeyZ'],
  /** Присесть / встать (медленнее, точнее, за бетонным блоком почти не попасть); на бегу — подкат. */
  crouch: ['KeyC'],
  /** Рывок в сторону хода (стоит — куда смотрит); на бегу — нырок. */
  dash: ['Space'],
  /** Тащить тяжелораненого / отпустить. */
  drag: ['KeyX'],
  /** Знакомые: кто вас знает и как относится. */
  contacts: ['KeyK'],
  /** Меню организации ВС: преступления, ориентировки, штат, приказы о составе. */
  org: ['KeyJ'],
  /** Приказы наёмникам из бара: за мной, ждать, отпустить. */
  hands: ['KeyU'],
  /** Пауза. */
  pause: ['KeyP'],
  /** Фонарик вкл/выкл. */
  flashlight: ['KeyI'],
  /** Звук выстрелов вкл/выкл. */
  mute: ['KeyN'],
} as const;

export type Action = keyof typeof CONTROLS;
