/**
 * Живые улицы (systems/StreetScenes.ts, docs/street-scenes.md): компании у стен и подъездов, толпа у бара, домино, гитара,
 * ссоры, торговля с ящика, пьяные и прохожие — вокруг игрока. Город большой, а на экран помещается 33 × 17 клеток: житель,
 * занятый своим делом в другом конце города, эту улицу не оживит. Поэтому свободных горожан, которых игрок не видит, система
 * зовёт на улицы рядом с ним: людей в городе столько же, просто живут они там, где на них смотрят. Время — секунды игры
 * (45 с = 1 ч), расстояния — px мира, часы — 0..24.
 */
import type { TalkKind } from './streetTalk';

/** Где собираются: у стены дома, на скамейке, у бочки с огнём, у дверей лавки, у бара «Перекат», посреди двора. */
export type SpotKind = 'wall' | 'bench' | 'barrel' | 'shop' | 'bar' | 'yard';

export type SceneKind =
  | 'pals' | 'smokers' | 'gossip' | 'quarrel' | 'guitar' | 'domino' | 'works' | 'vendor' | 'couple' | 'queue' | 'beggar' | 'drunk'
  | 'loud' | 'bench' | 'barrel' | 'shady' | 'stroll' | 'reel'
  | 'barpals' | 'barsmoke' | 'barpair' | 'bardrunk';

/** Как встают: кружком, у стены, вдвоём, вокруг стола, на скамейке, у бочки, в очередь, вокруг работы, перед ящиком, один, на ходу. */
export type SceneForm = 'ring' | 'wall' | 'pair' | 'table' | 'bench' | 'barrel' | 'line' | 'work' | 'stall' | 'one' | 'move';

/** Кого зовут: мужики, бабы, кто угодно, мужчина с женщиной. */
export type SceneWho = 'men' | 'women' | 'any' | 'couple';

export interface SceneDef {
  form: SceneForm;
  spots: readonly SpotKind[];
  /** Сколько человек (от, до) и сколько клеток от стены до другой стороны улицы нужно. */
  size: readonly [number, number];
  depth: number;
  who: SceneWho;
  /** Вес выбора по часам: до какого часа — какой. */
  hours: readonly (readonly [number, number])[];
  /** Не больше стольких разом вокруг игрока. */
  max: number;
  /** Сколько живёт, с. */
  time: readonly [number, number];
  /** О чём говорят (config/streetTalk.ts) — веса. */
  talk: Partial<Record<TalkKind, number>>;
  /** Доли: курит, с бутылкой, на корточках, прислонился к стене; хмель от и до. */
  smoke?: number;
  bottle?: number;
  squat?: number;
  lean?: number;
  drunk?: readonly [number, number];
}

/** Вес по часам: первая строка, чей час ещё не настал. */
export function byHour(table: readonly (readonly [number, number])[], h: number): number {
  for (const [to, v] of table) if (h < to) return v;
  return table.length ? table[table.length - 1][1] : 0;
}

export const SCENES = {
  /** Круг вокруг игрока: сценки и прохожие — не дальше reach; дальше drop сценка расходится; ближе clear новую не ставят. */
  reach: 640,
  /**
   * На экран попадает десятая часть круга, поэтому не меньше доли share сценок — ближе reach px: за ближними углами.
   */
  close: { reach: 400, share: 0.5 },
  /**
   * Места, которых игрок не видит, есть всегда, — и, стоя в переулке, он видел бы пустую улицу, хотя рядом восемь компаний.
   * Поэтому, если на экране меньше scenes компаний (под утро — night) дольше after с, люди подходят из-за угла (from px от места) и
   * встают на виду, а кто-то проходит мимо (через точку в pass px от игрока); раз в every с. kinds — кому не нужны ящики и столы.
   * Сценок становится больше нормы на extra — самая дальняя из невидимых расходится. clear, spacing — как общие, но теснее: рядом
   * за углом почти всегда уже кто-то стоит.
   */
  shown: { scenes: 2, night: 1, after: 3, every: 5, extra: 2, clear: 45, spacing: 85, from: [150, 420] as const, pass: [24, 110] as const, kinds: ['pals', 'smokers', 'gossip', 'couple', 'shady', 'quarrel'] as readonly SceneKind[] },
  drop: 1080,
  clear: 70,
  /** Как часто смотрит, кого ещё позвать, с; за раз — не больше сценок и прохожих. */
  tick: 0.5,
  perTick: { scenes: 2, walkers: 2 },
  /** Сколько жителей за тик проверять, свободны ли. */
  sweep: 14,
  /**
   * Точки игрок не видит: дальше margin px за краем экрана — или за углом (нет прямой видимости) и не ближе corner px. Камера
   * перескочила дальше jump px (загрузка, люк) — круг собирается сразу весь.
   */
  margin: 34,
  corner: 150,
  jump: 420,
  /** Между сценками — не ближе spacing px (у бара — bar); место отдыхает cooldown с. */
  spacing: 150,
  cooldown: 90,
  /** [до часа, сценок, прохожих на ходу] в круге reach. */
  hours: [
    [1, 9, 8], [3, 7, 6], [5, 5, 4], [7, 6, 8], [9, 8, 14], [12, 9, 14], [17, 10, 15], [20, 12, 17], [23, 13, 15], [24, 10, 10],
  ] as readonly (readonly [number, number, number])[],
  /**
   * Тревога и страх в квартале: во сколько раз меньше народу (красный код и комендантский час — никого). Страх квартал помнит
   * полсуток, к вечеру в нём треть города — поэтому убавляет немного: разгоняет свежая стрельба (scare).
   */
  mood: { yellow: 0.55, uneasy: 0.9, danger: 0.7, rain: 0.7 },
  /**
   * Стреляли ближе near px меньше time с назад — там никого не собирают, кто стоял — расходятся. noise — тише такого выстрел не
   * слышен; выстрелы ближе merge px — одно место.
   */
  scare: { near: 300, time: 40, noise: 300, merge: 120 },
  /** Не больше такой доли жителей города разом. */
  borrow: 0.22,
  /** Постоял в компании — столько с его не зовут: пусть займётся своим. */
  rest: 60,
  /**
   * Кого позвали издалека, того вернуть, откуда взяли: ушёл от игрока дальше near px и не виден after с. Иначе полгорода собралось бы
   * вокруг игрока — вдали от своего дома, работы и очереди за пайком.
   */
  back: { near: 420, after: 4 },
  /** Кого звать: чем дальше от места — тем позже; кто и так ходит по улицам круга — на крайний случай (+here px). */
  cost: { here: 2600, noise: 700, far: 6000 },
  /** Пришедший на глазах у игрока идёт из-за угла: откуда, px от места. */
  walkIn: [170, 620] as const,
  /** Участник пропал (проверка документов, испугался) — ждут его lost с. */
  lost: 14,

  /** Расстановка: радиус кружка по числу людей, шаг очереди, круг тела для проверки стен. */
  place: { /** Кружком — где до другой стороны улицы не меньше стольких клеток. */ ringDepth: 5, ring: [0, 0, 11, 14, 16.5, 19, 21.5, 24], out: 30, pair: 21, line: 21, body: 7.5, table: 21, work: 30, stall: 24 },
  /** На месте: ближе near px — стоит точно; оттеснили дальше back px — идёт обратно. Скорость последнего шага, px/с. */
  settle: { near: 1.6, back: 34, speed: 42, direct: 30 },

  /** Разговоры: ближе hear px к игроку слышно (и видно) — тогда и говорят; между беседами pause с; дальние — реже (farMul). */
  hear: 380,
  pause: [2.5, 7] as const,
  farMul: 2.2,
  /** Темп: реплика держит слово base + perChar × буквы, с, в пределах; облачко висит дольше на tail. */
  pace: { base: 1.05, perChar: 0.04, min: 1.5, max: 4.6, tail: 0.7, first: 0.6 },
  /** Свежая новость города (стрельба, убийство, облава) — тема беседы с таким шансом; не старше age с, не дальше reach px. */
  news: { chance: 0.34, age: 260, reach: 4200 },
  /** Смех на удачную шутку: доля слушателей, кто хохочет вслух. */
  laugh: 0.55,
  /**
   * Стража подошла ближе near px — притихли на time с (раз в every с на компанию), ушла дальше gone px — выдохнули. Рекрут ли,
   * офицер — всё равно; кто стоит рядом подолгу, к тому привыкают.
   */
  hush: { near: 50, gone: 96, time: [2.6, 4.6] as const, every: 46, look: 78 },
  /** Ссора кончается дракой с таким шансом. */
  brawl: 0.3,
  /** Отошёл отлить к стене: шанс в минуту на человека с бутылкой; сколько стоит, с. */
  leak: { perMin: 0.35, time: [5, 8] as const, reach: [50, 150] as const },
  /** Мелочь на земле после сценки (окурки, бутылки, лужица, шелуха) лежит столько с. */
  litter: { time: [70, 160] as const, most: 60 },
  /** Глотки, взгляды по сторонам, раз в столько с. */
  sip: [5, 13] as const,
  /** Гитара: удар по струнам раз в столько с; курящий кашляет с таким шансом на затяжку. */
  strum: [2.7, 3.4] as const,
  cough: 0.05,
  glance: [2.5, 7] as const,

  /**
   * У бара «Перекат»: сколько народу снаружи по часам; виден круг — ближе reach px к двери. Места — вдоль фасада, вправо и влево от
   * двери на at px, в два ряда. Кто расходится — с шансом inside заходит в бар.
   */
  bar: {
    hours: [[1, 13], [2, 10], [3, 7], [5, 3], [12, 0], [17, 2], [18, 6], [19, 10], [24, 15]] as readonly (readonly [number, number])[],
    reach: 1000,
    at: [48, 100, 152, 204] as const,
    /** Второй ряд — в row px от стены: там стоят кружком. */
    row: 74,
    spacing: 40,
    inside: 0.35,
  },
  /** Очередь у лавки: не раньше и не позже (час), пока лавка торгует. */
  shop: { from: 8, to: 19.5, seek: 640 },

  /**
   * Голоса из горящих окон: раз в every с (если в кадре есть такое окно), не ближе edge px к краю кадра; держится time с. Компания
   * ближе near px огрызается в ответ с шансом reply.
   */
  window: {
    /** Углы кадра под интерфейсом (доли ширины и высоты): слева внизу — журнал и портрет, справа вверху — мини-карта. */
    hud: { low: [0.32, 0.52] as const, high: [0.18, 0.3] as const },
    every: [16, 42] as const, edge: 26, time: [2.2, 5] as const, near: 230, reply: 0.65,
  },
  /** Прохожий бурчит себе под нос: раз в every с кто-то из идущих ближе reach px; завидев игрока-стражника (ближе cp px) — о нём. */
  mutter: { every: [5, 13] as const, reach: 250, cp: 110 },

  /** Прохожие: парами, пьяные (вечером и ночью) — доли; цель — по другую сторону от игрока, на столько px дальше. */
  walkers: { /** Не больше такой доли жителей. */ share: 0.08, pair: 0.22, beyond: [220, 620] as const, from: [300, 640] as const },

  kinds: {
    pals: {
      form: 'ring', spots: ['wall', 'yard'], size: [2, 5], depth: 3, who: 'men', max: 6, time: [70, 170],
      hours: [[2, 5], [5, 2], [9, 0.6], [14, 2], [17, 3], [24, 7]],
      talk: { pals: 5, work: 2, city: 2 }, smoke: 0.45, bottle: 0.4, squat: 0.22, drunk: [0, 0.35],
    },
    smokers: {
      form: 'wall', spots: ['wall'], size: [2, 3], depth: 3, who: 'men', max: 4, time: [45, 110],
      hours: [[2, 2], [6, 1], [18, 5], [24, 3]], talk: { work: 3, pals: 2, city: 2 }, smoke: 1, lean: 0.7,
    },
    gossip: {
      form: 'ring', spots: ['wall', 'yard'], size: [2, 4], depth: 3, who: 'women', max: 3, time: [70, 160],
      hours: [[7, 0], [12, 4], [21, 5], [23, 2], [24, 0.5]], talk: { gossip: 1 },
    },
    quarrel: {
      form: 'ring', spots: ['wall', 'yard'], size: [2, 4], depth: 5, who: 'men', max: 1, time: [30, 55],
      hours: [[2, 1.6], [7, 0.2], [17, 0.8], [24, 1.8]], talk: { quarrel: 1 }, drunk: [0.1, 0.5],
    },
    guitar: {
      form: 'ring', spots: ['wall', 'yard'], size: [3, 5], depth: 5, who: 'any', max: 1, time: [90, 170],
      hours: [[2, 1.6], [17, 0], [24, 2.2]], talk: { guitar: 1 }, smoke: 0.3, bottle: 0.3, squat: 0.25, drunk: [0, 0.3],
    },
    domino: {
      form: 'table', spots: ['wall', 'yard'], size: [4, 5], depth: 5, who: 'men', max: 1, time: [100, 200],
      hours: [[9, 0], [22, 2.2], [24, 0.8]], talk: { domino: 1 }, smoke: 0.3,
    },
    works: {
      form: 'work', spots: ['wall'], size: [3, 4], depth: 5, who: 'men', max: 1, time: [90, 180],
      hours: [[8, 0], [18, 3], [24, 0]], talk: { works: 1 }, smoke: 0.4,
    },
    vendor: {
      form: 'stall', spots: ['wall'], size: [2, 3], depth: 4, who: 'any', max: 2, time: [80, 180],
      hours: [[8, 0], [19.5, 3], [24, 0]], talk: { vendor: 1 },
    },
    couple: {
      form: 'pair', spots: ['wall', 'bench'], size: [2, 2], depth: 3, who: 'couple', max: 1, time: [50, 120],
      hours: [[1, 1.4], [16, 0.3], [24, 2]], talk: { couple: 1 }, lean: 0.4,
    },
    queue: {
      form: 'line', spots: ['shop'], size: [3, 5], depth: 3, who: 'any', max: 1, time: [70, 150],
      hours: [[8, 0], [19.5, 5], [24, 0]], talk: { queue: 1 },
    },
    beggar: {
      form: 'one', spots: ['wall'], size: [1, 1], depth: 3, who: 'any', max: 1, time: [90, 200],
      hours: [[8, 0], [21, 1.6], [24, 0]], talk: { beggar: 1 },
    },
    drunk: {
      form: 'one', spots: ['wall', 'bench'], size: [1, 1], depth: 3, who: 'men', max: 2, time: [80, 200],
      hours: [[6, 2.4], [17, 0.3], [24, 1.8]], talk: { alone: 1 }, bottle: 1, drunk: [0.75, 1],
    },
    loud: {
      form: 'ring', spots: ['wall'], size: [3, 5], depth: 4, who: 'any', max: 4, time: [24, 40],
      hours: [[24, 0]], talk: { loud: 1 }, smoke: 0.2,
    },
    bench: {
      form: 'bench', spots: ['bench'], size: [2, 4], depth: 4, who: 'any', max: 3, time: [70, 160],
      hours: [[2, 1], [7, 0.3], [24, 3]], talk: { bench: 4, city: 2, pals: 1 }, smoke: 0.2,
    },
    barrel: {
      form: 'barrel', spots: ['barrel'], size: [3, 5], depth: 0, who: 'any', max: 2, time: [90, 200],
      hours: [[5, 9], [8, 3], [17, 1], [20, 5], [24, 9]], talk: { barrel: 3, pals: 1, city: 2 }, smoke: 0.3, bottle: 0.3, drunk: [0, 0.4],
    },
    shady: {
      form: 'pair', spots: ['wall'], size: [2, 2], depth: 2, who: 'men', max: 1, time: [35, 80],
      hours: [[4, 2], [18, 0.2], [24, 1.4]], talk: { shady: 1 }, smoke: 0.5,
    },
    stroll: {
      form: 'move', spots: [], size: [2, 2], depth: 0, who: 'any', max: 4, time: [40, 80],
      hours: [[24, 0]], talk: { stroll: 1 },
    },
    reel: {
      form: 'move', spots: [], size: [1, 2], depth: 0, who: 'men', max: 2, time: [40, 90],
      hours: [[24, 0]], talk: { reel: 1 }, bottle: 0.7, drunk: [0.7, 1],
    },
    barpals: {
      form: 'ring', spots: ['bar'], size: [3, 5], depth: 0, who: 'men', max: 3, time: [70, 160],
      hours: [[24, 4]], talk: { bar: 5, pals: 2, city: 2 }, smoke: 0.55, bottle: 0.65, squat: 0.12, drunk: [0.25, 0.7],
    },
    barsmoke: {
      form: 'wall', spots: ['bar'], size: [2, 3], depth: 0, who: 'any', max: 2, time: [50, 110],
      hours: [[24, 3]], talk: { bar: 4, pals: 1, city: 1 }, smoke: 1, bottle: 0.2, lean: 0.75, drunk: [0.15, 0.55],
    },
    barpair: {
      form: 'pair', spots: ['bar'], size: [2, 2], depth: 0, who: 'men', max: 1, time: [35, 70],
      hours: [[24, 1.6]], talk: { quarrel: 1 }, drunk: [0.4, 0.8],
    },
    bardrunk: {
      form: 'one', spots: ['bar'], size: [1, 1], depth: 0, who: 'men', max: 1, time: [80, 200],
      hours: [[24, 1.5]], talk: { alone: 1 }, bottle: 1, drunk: [0.85, 1],
    },
  } satisfies Record<SceneKind, SceneDef> as Record<SceneKind, SceneDef>,
} as const;

/** Площадь (docs/city-life.md «Толпа на площади»): сколько человек разом идёт к окну раздачи и слушает обращение Коменданта. */
export const PLAZA_CROWD = {
  /**
   * К окну идут, если успеют до закрытия и в одно время с ними туда придут меньше queue человек — столько, сколько окно за это время
   * обслужит (Rations.room). Дорога по прямой — speed px/с (с обходом домов).
   */
  queue: 12,
  speed: 50,
  /** Слушателей у трибуны; остальные слышат громкоговоритель на своей улице. */
  listeners: 12,
} as const;

/** Вещи уличных компаний (world/sceneSprites.ts, world/StreetSceneView.ts). */
export const SCENE_LOOK = {
  /** Разных рисунков на вид; мелочь тает за fade с; ящик под сидящим — на seatBack px дальше его ног. */
  looks: 8,
  fade: 8,
  seatBack: 2,
  shade: 'rgba(0,0,0,0.28)',
  gloss: 'rgba(255,255,255,0.25)',
  crate: { line: '#241a12', light: '#a3835a', mid: '#7d6040', dark: '#5a432b', gap: '#6d5236', /** Доля пластмассовых (пивных). */ plastic: 0.35 },
  plastic: [['#4a7a94', '#355c72', '#27485a'], ['#8a4438', '#6b332a', '#4e241e'], ['#5f7a48', '#486036', '#354828']] as readonly (readonly [string, string, string])[],
  bottles: [['#40663a', '#6f9a62', '#c9b26a'], ['#6b4522', '#9a6c3c', '#b8b8b0'], ['#8aa0a4', '#c4d4d4', '#9c3a34']] as readonly (readonly [string, string, string])[],
  table: { top: '#957250', gap: '#7b5c3e', edge: '#5a432b', bone: '#ece6d4', pip: '#2a2622' },
  cloth: [['#7a4038', '#5a2e28'], ['#4a5a48', '#354034'], ['#6d6a5c', '#504e43']] as readonly (readonly [string, string])[],
  goods: ['#c9a24a', '#b8b8b0', '#9c3a34', '#4a7a94', '#d8d2c0', '#5f7a48', '#6b4522'],
  tools: { red: '#9c3a34', redDark: '#702822', blue: '#3f6480', blueDark: '#2c485e', steel: '#a8aeb2', wood: '#8d6b45' },
  manhole: { rim: '#6a6e70', dark: '#0c0e10', deep: '#000000', lid: '#55595c', lidLine: '#3e4245' },
  hat: { felt: '#4b4238', inside: '#2c2620', coin: '#e0c060' },
  butts: ['#e6dfcd', '#c98a4a'],
  husk: ['#2a2724', '#d6cfbd', '#4a443c'],
  puddle: 'rgba(24,28,34,0.42)',
  puddleLight: 'rgba(190,205,215,0.28)',
  snack: { paper: '#cfc9b8', paperDark: '#a49e8e', print: '#aaa494', fish: '#8c98a0', bread: '#8a5a34', crust: '#5f3c20', green: '#5f8a48' },
} as const;
