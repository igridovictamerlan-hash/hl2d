/**
 * Европейские фасады и скатные крыши в виде ¾ (world/facadeStyle.ts — что у дома, world/FacadeRenderer.ts — как
 * нарисовать; лист sheets/roofs.html). Слобода — закопчённый кирпич рабочих кварталов, Старый город — узкие
 * кирпичные дома со щипцами (Амстердам) и штукатурка с наличниками и ставнями (Мюнхен), Верхний город — лондонские
 * террасы (руст, кирпич, балконы с решёткой, мансарды) и каменные доходные дома, казённые здания — камень с
 * пилястрами, медь и шифер. Размеры — в пикселях мира (тайл 16), цвета — hsl-тройки (оттенок по дому) и строки.
 */
type Hsl = { h: number; s: number; l: number };

export const FACADES = {
  /**
   * Масштаб — по пешке (рост ≈ 28 px мира): первый этаж 36 (дверь ≈ 31 — пешка проходит в рост), этаж выше 28,
   * бельэтаж Лондона и доходного дома 32; карниз / парапет / свес; щипец — по ширине, от gableMin до gableMax.
   * Над фасадом остаётся крыша не меньше minRoof (иначе этажей меньше — их ограничивает глубина дома).
   */
  size: { ground: 36, upper: 28, piano: 32, cornice: 6, parapet: 10, eave: 4, gableMax: 46, gableMin: 22, minRoof: 10 },
  /** Окно: высота на первом этаже, выше, на бельэтаже (французское), в верхнем этаже Амстердама; отступ от верха этажа. */
  winH: { ground: 19, upper: 17, piano: 22, attic: 12, top: 5 },
  /** Дверь: высота портала, ширина (с портиком шире), фрамуга; у лавки дверь начинается под фризом (shopTop). */
  door: { h: 31, w: 24, portico: 30, fan: 5, shopTop: 10 },
  /**
   * Витрина лавки: доска фриза над стеклом, поля вывески на ней, шаг переплёта, цоколь, маркиза (на сколько закрывает
   * верх стекла), самая узкая витрина, шаг товара на полке и высота полки.
   */
  shopfront: { fascia: 8, boardPad: 5, mullion: 15, riser: 5, awning: 7, stripe: 4, paneMin: 8, goods: 5, shelf: 8 },
  /**
   * Раскладка фасада (world/facadeLayout.ts), px мира: поле у края дома, просвет между окнами с отделкой, у двери и под
   * фонарь; ставня — доля ширины окна; even — насколько неровным может быть ряд осей (доли шага: поле у края, самый
   * широкий шаг), иначе этажи выше первого идут сами по себе. head — сколько верх окна занимает в стороны и вверх.
   * Эркер: поле вокруг крайних окон (single — у эркера в одно окно), от скольких осей — два эркера, щипец над ним (ширина, место на крыше, доля домов,
   * высота). Плакат, полотнище, самый короткий пролёт для белья, самый узкий плющ, окно низкой стены (ставится на
   * стену от from px).
   */
  layout: {
    edge: 4, gap: 3, doorGap: 3, lamp: 8, shutter: 0.45, shutterMin: 3,
    even: { edge: 1.05, max: 1.6 },
    /**
     * Окна против комнат: стекло заходит на перегородку не дальше inset px (на рисунке она тоньше клетки), наличник и ставни — на
     * over; even — допуск ровного ряда (через перегородку шаг больше); deep — за сколькими клетками стены ещё ищут комнату.
     * Что видно в окне: drawn — у какой доли комнат шторы задёрнуты (по назначению), frosted — матовое стекло ванной; things —
     * мебель, которую видно над подоконником (высота от пола, px), не дальше near клеток от окна.
     */
    rooms: {
      inset: 3, over: 6, even: { edge: 1.6, max: 2.3 }, deep: 4,
      drawn: { bath: 1, bedroom: 0.3, other: 0.06 } as Record<string, number>, frosted: '#c3d2d6', near: 6,
      things: { wardrobe: 26, bookshelf: 25, rack: 24, fridge: 21, coats: 24, plant: 18, floorlamp: 23, sideboard: 17 } as Record<string, number>,
    },
    head: {
      lintel: { side: 2, up: 3 }, arch: { side: 2, up: 4 }, keystone: { side: 2, up: 5 }, pediment: { side: 3, up: 6 }, surround: { side: 3, up: 4 }, slit: { side: 2, up: 2 },
    } as Record<string, { side: number; up: number }>,
    oriel: { pad: 4, single: 7, twoFrom: 9, gableFrom: 34, gableRoom: 26, gableShare: 0.6, gableMax: 24 },
    poster: { w: 9, h: 12 }, banner: 9, laundry: 12, ivyMin: 8,
    lowWindow: { w: 10, h: 10, from: 24, top: 6 },
  },
  /** Шаг окон по семейству (желаемый: окон — сколько влезает с таким шагом, поровну по ширине). */
  bay: { slum: 30, amsterdam: 30, munich: 32, london: 27, grand: 32, civic: 32, block: 40 } as Record<string, number>,
  /** Ширина окна по семейству. */
  window: { slum: 11, amsterdam: 12, munich: 12, london: 11, grand: 13, civic: 13, block: 21 } as Record<string, number>,

  brick: {
    slum: [{ h: 12, s: 28, l: 25 }, { h: 20, s: 18, l: 23 }, { h: 6, s: 30, l: 27 }, { h: 28, s: 10, l: 26 }] as readonly Hsl[],
    amsterdam: [{ h: 8, s: 44, l: 29 }, { h: 14, s: 40, l: 26 }, { h: 4, s: 36, l: 24 }, { h: 18, s: 30, l: 31 }] as readonly Hsl[],
    london: [{ h: 38, s: 34, l: 52 }, { h: 32, s: 28, l: 47 }, { h: 10, s: 46, l: 36 }] as readonly Hsl[],
    mortar: 'rgba(214,204,186,0.34)',
    jitter: 4,
  },
  stucco: {
    munich: [
      { h: 42, s: 58, l: 66 }, { h: 16, s: 50, l: 70 }, { h: 96, s: 22, l: 66 }, { h: 46, s: 42, l: 80 },
      { h: 204, s: 22, l: 70 }, { h: 30, s: 48, l: 58 }, { h: 352, s: 30, l: 72 },
    ] as readonly Hsl[],
    london: [{ h: 40, s: 18, l: 86 }, { h: 44, s: 22, l: 82 }] as readonly Hsl[],
    slum: [{ h: 36, s: 12, l: 46 }, { h: 30, s: 10, l: 40 }] as readonly Hsl[],
    rustic: 'rgba(0,0,0,0.20)',
    rusticLight: 'rgba(255,255,255,0.16)',
    noise: 'rgba(0,0,0,0.06)',
  },
  stone: [{ h: 40, s: 12, l: 70 }, { h: 34, s: 10, l: 64 }, { h: 210, s: 6, l: 60 }] as readonly Hsl[],
  joint: 'rgba(0,0,0,0.16)',
  /**
   * Здания Протектората в стальных стенах (Управа, тюрьма, академия, склад, ГЭС): бетонный низ, сталь панелями выше, окна-бойницы
   * (высота и отступ от верха этажа), рёбра между окнами, плоская кровля плитами с парапетом. shell — от скольких тайлов стальной
   * стены дом считается таким.
   */
  block: {
    concrete: [{ h: 208, s: 7, l: 46 }, { h: 200, s: 6, l: 42 }] as readonly Hsl[],
    steel: [{ h: 210, s: 17, l: 31 }, { h: 214, s: 19, l: 28 }] as readonly Hsl[],
    roof: [{ h: 206, s: 8, l: 34 }, { h: 214, s: 9, l: 31 }] as readonly Hsl[],
    trim: '#8a949c', rib: '#5b6875', door: '#5a6670', hazard: ['#d3ad35', '#23221f'] as const,
    slit: { h: 8, ground: 11, top: 10 },
    seam: 'rgba(0,0,0,0.26)', seamHi: 'rgba(210,226,238,0.10)', rivet: 'rgba(210,226,238,0.22)',
    parapet: '#7b868f', parapetHi: '#a3adb4', parapetShade: 'rgba(0,0,0,0.34)',
    shell: 12,
    /** Кровля: шаг сетки оборудования в тайлах, доля занятых мест. */
    gear: { stepX: 4, stepY: 3, share: 0.42 },
    /** Мансардные окна на скатах — у казённых домов от стольких тайлов под крышей. */
    attic: { from: 200, stepX: 5, stepY: 4, share: 0.5 },
  },

  /** Обрамление окон, карнизы, пояса: белая краска, светлый камень, тёмный камень Слободы. */
  trim: { white: '#ece6d8', cream: '#e2d6b8', stone: '#cfc6b2', dark: '#6e655a' },
  /** Тень: откос проёма, под карнизом, под подоконником. */
  shade: 'rgba(0,0,0,0.38)',
  light: 'rgba(255,248,232,0.30)',
  glass: { day: '#2e3d46', dayHi: '#58707c', shine: 'rgba(220,236,244,0.55)', night: '#efc56f', nightHi: '#ffe2a0', dark: '#15191c' },
  /**
   * Комната за стеклом первого этажа (world/facadeWindows.ts): tone — доля цвета стен в стекле, shade — насколько темнее шторы, dim — насколько темнее мебель и люди.
   * Люди: рост и ширина, px, на far px вглубь — вдвое меньше; cloth — одежда, night — тень в горящем окне.
   */
  /** Окно в стене, которую в ¾ не видно (север, восток, запад): полоска у края крыши толщиной h px — рама, стекло, подоконник наружу. */
  edgeWindow: { h: 4, sill: 1.5 },
  view: { tone: 0.28, shade: 0.42, dim: 0.4, sill: 11, tall: 28, body: 8, far: 80, skin: '#b98d70', cloth: ['#5b4a3a', '#46525c', '#6a5a44', '#4c4a56', '#5d3f3a', '#5a6150'] as readonly string[], night: 'rgba(58,34,20,0.86)' },
  curtains: ['#9a3d3d', '#3e6e58', '#c4a55c', '#56598c', '#b06a88', '#dcd0b6', '#7a5235'] as readonly string[],
  shutters: ['#3f5f3a', '#2f4a5e', '#5a3f2a', '#6b2e24', '#58604a'] as readonly string[],
  flowers: ['#d8594a', '#e8c14a', '#d98ab8', '#f2efe6', '#e07a3a'] as readonly string[],
  leaf: '#4c7a36',
  iron: '#1a1c1e',
  doors: {
    london: ['#1c1c1e', '#1f3d2b', '#5a1a1a', '#1e2a44', '#2e2a26'],
    amsterdam: ['#1f3a2e', '#3a2a1c', '#202020', '#2a3a4a'],
    munich: ['#5a3a22', '#4a2e1c', '#3e2a1a'],
    slum: ['#6e5638', '#4f6152', '#6b4335', '#566270'],
    civic: ['#3a2f22', '#2b3a44', '#4a2c22'],
  } as Record<string, readonly string[]>,
  /** Витрина лавки: вывеска (фриз) и надпись, переплёт, цоколь. */
  shop: {
    fascia: ['#1f3a2e', '#4a1c1c', '#1d2a3f', '#181818', '#3a2a18'] as readonly string[],
    letters: '#d8b860',
    frame: '#2a2420',
    riser: '#3a2e24',
    board: '#14110e',
    back: '#1d2428',
    shelf: 'rgba(0,0,0,0.45)',
    /**
     * Товар в витрине по виду лавки (POI sub): форма (world/FacadeRenderer.ts, good) и цвета; trade без записи — коробки.
     * Ночью товар — силуэтом на тёплом свете (litGoods).
     */
    trades: {
      bar: { shape: 'bottle', colors: ['#3f6b3a', '#7a4a1e', '#a8762a', '#2f4f3a', '#8a2f2a'] },
      pharmacy: { shape: 'bottle', colors: ['#e8e4d8', '#7aa8a0', '#c9d8d8', '#b03a2e'] },
      bakery: { shape: 'loaf', colors: ['#c98a3e', '#b06f2c', '#dba85a'] },
      cafe: { shape: 'cake', colors: ['#e8dcc8', '#c98a8a', '#8a5a3a', '#dba85a'] },
      coffee: { shape: 'cake', colors: ['#e8dcc8', '#6a4226', '#c9a27a', '#8a5a3a'] },
      canteen: { shape: 'cake', colors: ['#c9c2b0', '#a8a090', '#8a8474'] },
      tailor: { shape: 'cloth', colors: ['#7a3a3a', '#3a4a6a', '#5a5f3a', '#8a7a5a'] },
      tailor_up: { shape: 'cloth', colors: ['#2a2a32', '#6a2f4a', '#3a5a5a', '#c9b88a'] },
      hardware: { shape: 'tool', colors: ['#8a8f92', '#b0562e', '#5a6a72', '#c9a227'] },
      tobacco: { shape: 'box', colors: ['#b03a2e', '#c9a227', '#e8dcc8', '#3a5a3a'] },
      cwu: { shape: 'box', colors: ['#c9c2b0', '#6b8e23', '#a0522d', '#4f6b8a'] },
    } as Record<string, { shape: string; colors: readonly string[] }>,
    goods: ['#c9a227', '#a0522d', '#6b8e23', '#b03a2e', '#e8dcc8', '#4f6b8a'] as readonly string[],
    litGoods: 'rgba(58,34,14,0.72)',
    litFrame: '#2a1c12',
    /** Фонарики над вывеской. */
    lamp: '#2a2622',
  },
  /** Полосы маркизы (две краски), её тень на стекле и кромка. */
  awning: {
    colors: [['#8a2f2a', '#e8dcc8'], ['#2f5d4a', '#e8dcc8'], ['#2c4a78', '#e8dcc8'], ['#7a5a26', '#efe2c4']] as readonly (readonly [string, string])[],
    shadow: 'rgba(0,0,0,0.42)',
    fold: 'rgba(0,0,0,0.16)',
  },
  /**
   * Ночь: горящее окно поверх темноты — стекло, ореол (доля размера окна) и свет на мостовую перед фасадом (источник
   * в карте света: на spill px от фасада, радиус spillR, сила; окна выше первого этажа светят слабее — upper).
   * Широкая витрина — не одно пятно по своей ширине, а ряд: ореолы через wide px, свет на мостовой через spillR.
   * Фонарь у двери — ореол lampR; буквы вывески под фонариками — sign.
   */
  night: { halo: 'rgba(255,190,105,0.34)', haloR: 1.8, wide: 26, sign: '#ffe2a0', haloPower: 0.6, spill: 16, spillR: 58, spillPower: 1.5, upper: 0.65, lampHalo: 'rgba(255,205,120,0.6)', lampR: 14, lampGlow: 0.85, lampSpill: 30, lampPower: 1.1 },
  /**
   * Слой крыш в игре (world/RoofLayer.ts): каждый дом рисуется один раз в свой холст (кэш до maxPixels пикселей,
   * давно не видные — вон); за кадр строится не дольше budget мс (дом без холста — заглушка цветом крыши), на margin
   * px вокруг экрана — заранее; при входе крыша снимается за fade с; при старте и после прыжка игрока дальше jump px за
   * кадр (люк, тюрьма, больница) — дома в prebuild px от него.
   */
  layer: { budget: 4, maxPixels: 16_000_000, margin: 192, fade: 0.3, prebuild: 640, jump: 160, pad: 14 },
  /** Контур своего дома в разрезе; шов между крышами соседей и карниз над открытым местом. */
  cut: { outline: 'rgba(240,192,64,0.9)', dash: [3, 2] as number[], width: 1.2 },
  seam: 'rgba(0,0,0,0.45)',
  eaveLine: 'rgba(16,12,10,0.7)',
  /**
   * Вход с севера, запада или востока (world/entrances.ts, world/EntranceRenderer.ts): стены с этих сторон в ¾ не видно, поэтому
   * дверь лежит вдоль края дома — светлая рама (заходит на крышу на over px), створки цвета двери глубиной leaf, ступени до step px
   * от стены, фонари по бокам; wing — насколько всё это шире проёма, если рядом свободно. sign — вывеска на краю крыши: отступ от
   * рамы, поля, крупными буквами — если не длиннее big px (сбоку буквы стоят столбиком). Маркиза лавки — по обе стороны двери, глубина awning.
   */
  entry: {
    over: 4, leaf: 6, step: 12, wing: 4, part: 32,
    outline: 'rgba(12,10,8,0.6)', shadow: 'rgba(0,0,0,0.32)', gap: '#0b0b0c', knob: '#e0bd62',
    /** Ступени: ближняя к двери, дальняя, стык. */
    steps: {
      slum: ['#8a7252', '#776143', 'rgba(0,0,0,0.42)'], amsterdam: ['#bdb4a2', '#9b9282', 'rgba(0,0,0,0.36)'], munich: ['#c0b49c', '#a0947d', 'rgba(0,0,0,0.34)'],
      london: ['#c6c0b2', '#a49e90', 'rgba(0,0,0,0.36)'], grand: ['#c2baa6', '#a39b87', 'rgba(0,0,0,0.34)'], civic: ['#bdb8ac', '#9d988c', 'rgba(0,0,0,0.34)'],
      block: ['#8d979e', '#6d777f', 'rgba(0,0,0,0.4)'],
    } as Record<string, readonly [string, string, string]>,
    /** Рама двери Слободы светлее её тёмных перемычек: иначе вход сливается с крышей. */
    frame: { slum: '#b3a586' } as Record<string, string>,
    sign: { inset: 3, pad: 4, tight: 2, big: 176 },
    awning: 9,
    /** Сила фонарей у боковой двери от обычных: их два и они вплотную к светлой раме — иначе она ночью пересвечена. */
    lamp: { glow: 0.5, light: 0.55 },
    bush: ['#2f4a26', '#4c7a36', '#6d9a4c'] as const, pot: '#8a5a3c',
  },
  /** Вывески казённых зданий над входом — по зоне карты; общежитие, склад порта. */
  plates: {
    zone: { nexus: 'УПРАВА', cells: 'УПРАВА', prison: 'ТЮРЬМА', academy: 'АКАДЕМИЯ', arsenal: 'СКЛАД', hospital: 'БОЛЬНИЦА', cwu_hq: 'ТРУДОВОЙ СОЮЗ', ges: 'ГЭС' } as Record<string, string>,
    dorm: 'ОБЩЕЖИТИЕ', port: 'РЕЧНОЙ ПОРТ', canteen: 'СТОЛОВАЯ',
    board: '#1c2a38', edge: '#a9b4ba', text: '#e8ecec', max: 130,
  },
  /** Цоколь: высота, тёмная полоса по камню, светлая кромка, швы; угол дома: светлая грань слева, тень справа, рустовка камнем. */
  plinth: { h: 4, color: 'rgba(30,24,20,0.5)', light: 'rgba(255,255,255,0.14)', joint: 'rgba(0,0,0,0.22)', step: 11 },
  corner: { light: 'rgba(255,248,232,0.16)', dark: 'rgba(0,0,0,0.22)', quoin: [5, 3] as const, quoinH: 4, joint: 'rgba(0,0,0,0.2)' },
  /** Угловой камень (рустовка углов) — доля домов по семейству. */
  /** Дверь шире стольких px — несколько створчатых дверей рядом (вход в 3–4 тайла). */
  wideDoor: 40,
  quoins: { block: 0, slum: 0, amsterdam: 0.3, munich: 0.45, london: 0.6, grand: 0.7, civic: 0.5 } as Record<string, number>,
  /** Мягкая тень свеса и карниза на стене, px и сила. */
  drop: { h: 3, color: 'rgba(0,0,0,0.16)' },
  /** Мелочи: водосток, фонарь у двери, плакаты Протектората, бельё на верёвке. */
  pipe: '#2a2a28',
  lantern: { body: '#22201c', dim: '#b9a577', glass: '#e8c878', glow: 'rgba(255,205,120,0.35)' },
  posters: ['#a83a30', '#c9b27a', '#3a4a5a', '#d8d0bc'] as readonly string[],
  laundry: ['#d8d0bc', '#8a9aa8', '#a85a4a', '#c9b27a', '#6b8a6a'] as readonly string[],
  banner: { cloth: '#5a1a1a', edge: '#2a0c0c', mark: '#d8c8a0' },
  /**
   * Зелень на фасаде (по семейству — доля домов): плющ от земли вверх по краю фасада (ширина у земли width px, высота —
   * доля reach высоты фасада, к верху реже), мох пятнами по цоколю. Цвета листвы — от тёмного к светлому.
   */
  green: {
    ivy: { slum: 0.3, amsterdam: 0.18, munich: 0.22, london: 0.12, grand: 0.35, civic: 0.05, block: 0 } as Record<string, number>,
    moss: { slum: 0.65, amsterdam: 0.3, munich: 0.2, london: 0.1, grand: 0.15, civic: 0.1, block: 0 } as Record<string, number>,
    width: [12, 24] as const,
    reach: [0.5, 0.95] as const,
    leaf: ['#22381e', '#2f4a26', '#3f6230', '#56783a'] as readonly string[],
    stem: '#3a2e1e',
    mossColor: 'rgba(84,112,52,0.55)',
  },
  /** Копоть сверху и потёки под окнами (доля яркости, 0..1 по семейству). */
  grime: { slum: 0.75, amsterdam: 0.25, munich: 0.15, london: 0.25, grand: 0.1, civic: 0.3, block: 0.35 } as Record<string, number>,

  /** Где какой высоты стена: выступ в nook тайлов между крыльями своего дома — один этаж (иначе «башенка»), узкий кусок — до narrow.storeys. */
  massing: { nook: 4, narrow: { w: 3, storeys: 2 }, piece: 2 },

  /** Кровля: черепица (Мюнхен), голландская волнистая (Амстердам), шифер (Лондон), медь (казённые купола и вальмы). */
  roof: {
    tile: [{ h: 10, s: 50, l: 36 }, { h: 14, s: 46, l: 33 }, { h: 6, s: 40, l: 30 }, { h: 18, s: 42, l: 38 }] as readonly Hsl[],
    pantile: [{ h: 18, s: 52, l: 36 }, { h: 14, s: 46, l: 32 }, { h: 24, s: 14, l: 20 }] as readonly Hsl[],
    slate: [{ h: 214, s: 12, l: 30 }, { h: 228, s: 9, l: 27 }, { h: 205, s: 10, l: 33 }] as readonly Hsl[],
    copper: [{ h: 164, s: 20, l: 40 }, { h: 158, s: 17, l: 37 }] as readonly Hsl[],
    /** Ряд черепицы (пиксели) на южном скате и на северном (уже в ¾); ширина плитки. */
    row: { tile: 4, pantile: 4, slate: 3, copper: 5, concrete: 24 } as Record<string, number>,
    tileW: { tile: 6, pantile: 6, slate: 5, copper: 5, concrete: 32 } as Record<string, number>,
    jitter: 5,
    /** Конёк — доля высоты крыши от северного края; северный скат темнее. */
    ridge: 0.36,
    north: -9,
    south: 2,
    /** Вальма — на сколько темнее торцевой скат. */
    hip: -5,
    ridgeCap: 'rgba(0,0,0,0.30)',
    gutter: '#2a2622',
    moss: 'rgba(96,112,64,0.45)',
    tin: ['#5d6266', '#6b4a32', '#4a4f52'] as readonly string[],
    hole: '#1a1612',
    /** Заплаты Слободы: шаг сетки, редкость жести и дыр (1 из N клеток), ржавый потёк, обломки черепицы у дыры. */
    patch: { step: 10, tin: 9, hole: 17, rust: 'rgba(120,64,32,0.55)', broken: 'rgba(90,64,44,0.85)' },
  },
  chimney: { w: 8, h: 12, pot: '#a35a3a', potDark: '#6a3424', top: 'rgba(255,255,255,0.18)', soot: 'rgba(0,0,0,0.5)', shadow: 'rgba(0,0,0,0.28)' },
  dormer: { w: 12, h: 11, cheek: 'rgba(0,0,0,0.28)' },
} as const;
