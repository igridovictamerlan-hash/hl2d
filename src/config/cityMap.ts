import { T } from '../world/tiles';

type RGB = readonly [number, number, number];

/**
 * План города для мини-карты и большой карты: чем закрашены земля и крыши (world/cityPlan.ts), какие места подписаны
 * (world/mapPlaces.ts), как ищется дорога до метки (world/mapRoute.ts). Сами карты — ui/MapView.ts, их размеры и цвета
 * событий — config/minimap.ts.
 */
export const CITY_MAP = {
  /** Пикселей плана на тайл. */
  scale: 4,
  /** Земля под открытым небом. */
  ground: {
    [T.FLOOR]: [84, 80, 74],
    [T.STREET]: [122, 117, 108],
    [T.PLAZA]: [170, 150, 112],
    [T.INTERIOR]: [92, 78, 62],
    [T.ARCH]: [84, 80, 74],
    [T.DOOR]: [150, 108, 64],
    [T.GATE]: [214, 176, 72],
    [T.COURTYARD]: [92, 108, 74],
    [T.BUNKER]: [118, 120, 120],
    [T.WASTE]: [116, 100, 68],
    [T.BARRIER]: [146, 142, 132],
    [T.GARDEN]: [84, 116, 68],
    [T.HEDGE]: [50, 82, 46],
    [T.TRENCH]: [70, 56, 40],
    [T.CHASM]: [18, 16, 16],
    [T.DUGOUT_WALL]: [94, 66, 40],
    [T.DUGOUT]: [130, 100, 64],
    [T.DAM]: [168, 164, 154],
    [T.SHORE]: [166, 150, 116],
    [T.METAL]: [78, 118, 158],
    [T.WALL]: [29, 26, 24],
  } as Record<number, RGB>,
  /** Вода: у берега — светлее, к середине (deep тайлов от берега) — темнее; рябь — доля пикселей. */
  water: { shallow: [64, 112, 134] as RGB, deep: [30, 62, 86] as RGB, reach: 14, ripple: 0.035, light: 20 },
  /** Горы: подножие, прибавка за уступ, снег; свет и тень на кромке уступа. */
  rock: { base: [62, 57, 52] as RGB, step: 9, snow: [186, 192, 202] as RGB, lit: 16, dark: -14 },
  /** Крыши по виду дома; mass — глухая застройка (войти нельзя), она самая тихая. */
  roofs: {
    mass: [64, 58, 56],
    house: [124, 80, 60],
    dorm: [112, 114, 120],
    villa: [150, 104, 66],
    shop: [168, 122, 62],
    cafe: [168, 122, 62],
    canteen: [176, 132, 64],
    civic: [82, 96, 116],
  } as Record<string, RGB>,
  /** Казённые дома — по зоне. */
  civic: {
    nexus: [74, 104, 146],
    cells: [66, 90, 126],
    prison: [104, 90, 124],
    arsenal: [92, 108, 88],
    academy: [78, 116, 138],
    hospital: [178, 168, 164],
    cwu_hq: [160, 136, 72],
    ges: [120, 128, 132],
    checkpoint: [92, 98, 100],
    entry: [82, 104, 132],
  } as Record<string, RGB>,
  /**
   * Скаты: насколько светлее северный и западный, темнее восточный и южный; vary — разброс тона домов, outline — контур,
   * shadow — тень дома на земле (px плана и доля). Плоские крыши — у домов из flat: только светлый бортик rim.
   */
  slope: { n: 1.12, w: 1.05, e: 0.92, s: 0.83, vary: 0.12, outline: 0.5, rim: 1.2 },
  flat: ['civic', 'dorm'] as readonly string[],
  shadow: { px: 3, k: 0.6 },
  /** Бордюр улицы — светлее на curb; пыль на земле — разброс grain. */
  curb: 20,
  grain: 5,
  /** Кроны (радиус, px плана), светлая и тёмная сторона. */
  tree: { r: 4, light: [104, 138, 78] as RGB, dark: [58, 86, 48] as RGB },
  /** Мелочь на улице — прямоугольники POI: ларьки, краны, контейнеры, помост, трансформаторы. */
  props: {
    kiosk: [206, 126, 66],
    port_crane: [222, 178, 60],
    tribune: [150, 62, 54],
    fountain: [92, 150, 178],
    ges_transformer: [96, 100, 104],
  } as Record<string, RGB>,
  containers: [[168, 78, 58], [66, 108, 138], [100, 128, 78], [184, 146, 70]] as readonly RGB[],
  /** Дом, в котором стоит игрок, — без крыши: стена, пол, дверь, мебель. */
  inside: { wall: [30, 26, 24] as RGB, floor: [178, 156, 124] as RGB, door: [226, 160, 72] as RGB, furn: [122, 100, 76] as RGB },

  /**
   * Места на карте: значок, цвет, группа списка, с какого масштаба (px на тайл) виден значок и подпись. Порядок групп — порядок
   * в списке; prio — кто уступает место, когда тесно (меньше — важнее).
   */
  groups: [
    { id: 'life', name: 'Город' },
    { id: 'shops', name: 'Лавки и бар' },
    { id: 'homes', name: 'Жильё' },
    { id: 'power', name: 'Протекторат' },
    { id: 'street', name: 'Улица' },
  ],
  kinds: {
    home: { group: 'homes', color: '#f2e6c9', prio: 0, from: 0, label: 0 },
    camp: { group: 'homes', color: '#f2e6c9', prio: 0, from: 0, label: 0 },
    nexus: { group: 'power', color: '#6aa8ff', prio: 1, from: 0, label: 0 },
    ration: { group: 'life', color: '#ffd36b', prio: 2, from: 0, label: 1.8 },
    kpp: { group: 'power', color: '#c8c4b8', prio: 1, from: 0, label: 0 },
    entry: { group: 'power', color: '#e8a24a', prio: 1, from: 0, label: 0 },
    hospital: { group: 'life', color: '#ff6f7d', prio: 2, from: 0, label: 1.4 },
    cwu: { group: 'life', color: '#e0c060', prio: 2, from: 0, label: 1.4 },
    canteen: { group: 'life', color: '#ffb35a', prio: 3, from: 0, label: 2.4 },
    bar: { group: 'shops', color: '#ff8a4a', prio: 3, from: 0, label: 2.2 },
    prison: { group: 'power', color: '#c8a2e8', prio: 2, from: 0, label: 1.4 },
    academy: { group: 'power', color: '#7fc8f0', prio: 2, from: 0, label: 1.4 },
    arsenal: { group: 'power', color: '#8fb88a', prio: 2, from: 0, label: 1.4 },
    ges: { group: 'power', color: '#8fd0e0', prio: 2, from: 0, label: 0 },
    port: { group: 'power', color: '#8fb4e0', prio: 2, from: 0, label: 0 },
    shop: { group: 'shops', color: '#9fd7a0', prio: 5, from: 1.8, label: 3 },
    cafe: { group: 'shops', color: '#d8b48a', prio: 5, from: 1.8, label: 3 },
    dorm: { group: 'homes', color: '#c9c2b4', prio: 4, from: 1.4, label: 2.2 },
    villa: { group: 'homes', color: '#e6b98a', prio: 6, from: 2.2, label: 3.4 },
    gang: { group: 'street', color: '#d05a4a', prio: 4, from: 0, label: 2 },
    market: { group: 'street', color: '#d9a441', prio: 3, from: 0, label: 2 },
    rebels: { group: 'street', color: '#ff9a4a', prio: 1, from: 0, label: 0 },
    dugout: { group: 'street', color: '#e8a860', prio: 5, from: 0, label: 3 },
    hatch: { group: 'street', color: '#b8b0a0', prio: 8, from: 2.2, label: 6 },
    board: { group: 'street', color: '#f0a8d0', prio: 9, from: 3.4, label: 9 },
  },
  /** Что здесь — строкой в подсказке. */
  notes: {
    home: 'Ваш дом',
    camp: 'Здесь вы ночуете',
    nexus: 'Участок Внутренней стражи',
    ration: 'Окно выдачи рационов на площади',
    kpp: 'Граница города: здесь идут бои',
    entry: 'Отсюда в город пускают приезжих, посторонним нельзя',
    hospital: 'Палаты и приёмный покой',
    cwu: 'Наряды Трудового союза, жилконтора',
    canteen: 'Горячая еда',
    bar: 'Выпивка, дела и наёмники',
    prison: 'Посторонним нельзя',
    academy: 'Курсанты Внутренней стражи, вход через вахту',
    arsenal: 'Оружие и припасы, посторонним нельзя',
    ges: 'Плотина и машинный зал, посторонним нельзя',
    port: 'Причалы барж и склад',
    shop: 'Лавка',
    cafe: 'Поесть и посидеть',
    dorm: 'Комнаты жителей',
    villa: 'Дома лоялистов',
    gang: 'Общага банды',
    market: 'Скупает краденое',
    rebels: 'Свои',
    dugout: 'Блиндаж сопротивления',
    hatch: 'Спуск в канализацию',
    board: 'Доска поручений',
  } as Record<string, string>,
  /** На карте есть, в списке сбоку — нет: их много, и все одинаковые (доска в списке одна, ближняя). */
  unlisted: ['hatch', 'board', 'villa'] as readonly string[],
  /** Что под курсором, если это просто дом. */
  buildings: {
    mass: 'Глухой дом, входа нет', house: 'Жилой дом', dorm: 'Общежитие', villa: 'Особняк', shop: 'Лавка', cafe: 'Кафе', canteen: 'Столовая', civic: 'Казённое здание',
  } as Record<string, string>,

  /** Значок: радиус на мини-карте и на большой (от и до — по масштабу), px; доски и люки — мельче в small раз. */
  badge: { mini: 6.5, big: [8, 12] as const, grow: 1.5, dot: 3, small: 0.7 },
  /** Подписи: места, кварталы (до какого масштаба видны), улицы (широкие и узкие — с какого). */
  text: { place: 11.5, quarter: 13, quarterTo: 7, avenue: 11, avenueFrom: 1.9, street: 10, streetFrom: 2.8, repeat: 150 },

  /**
   * Дорога до метки: цена шага по улице, по диагонали; сквозь дома (inside) и закрытые места (closed) — во столько раз
   * дороже: пойдёт там, только если метка внутри. snap — на сколько тайлов метку сдвигает к проходимому месту.
   */
  route: {
    step: 10, diag: 14, inside: 5, closed: 7, snap: 14,
    closedZones: ['restricted', 'ges', 'prison', 'arsenal', 'cells', 'nexus', 'academy', 'checkpoint', 'wasteland', 'outlands', 'rebel_camp', 'entry'] as readonly string[],
    color: '#4fd0ff', edge: 'rgba(8, 20, 28, 0.75)', width: 3, dash: [7, 6] as readonly number[], speed: 18,
  },
  /** Большая карта: поля вокруг, ширина списка, предел масштаба (px на тайл), шаг колеса, плавность перелёта (1/с) и масштаб, до которого подлетает. */
  view: { margin: 28, side: 268, head: 46, maxScale: 18, step: 1.22, fly: 9, flyTo: 5, wait: 0.5 },
} as const;

export type PlaceKind = keyof typeof CITY_MAP.kinds;
