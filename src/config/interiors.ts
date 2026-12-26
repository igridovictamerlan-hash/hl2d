/**
 * Планировка помещений (world/generator/interiors.ts): квартиры по полосе достатка, лавки и кафе. Размеры — в тайлах
 * (1 тайл ≈ 1 м). Двери между комнатами — по 2 тайла (пешка — якорь 2×2), комната не уже 2 тайлов; любой план
 * проверяется: от входа пешка доходит до каждой клетки пола (иначе генератор засыпал бы клетку как недоступную).
 */
export const INTERIORS = {
  /**
   * Жильё. Меньше studio тайлов пола или уже 2 — одна комната (хибара, студия). Квартира (Старый и Верхний город):
   * передняя полоса глубиной front (большая — frontDeep, если глубина не меньше deep) — прихожая у двери, по бокам
   * кухня и санузел (не уже side); за стеной — комнаты, вторая — если ширина не меньше backSplit (каждая не уже room);
   * узкий дом — анфиладой вглубь. Слобода: коммуналка — коридор от двери вглубь, по бокам комнаты-жильё (не уже room,
   * глубиной не меньше roomDepth), из трёх и больше комнат одна — общая кухня; узкий — кухня и комната.
   */
  home: {
    studio: 12,
    front: 2,
    frontDeep: 3,
    deep: 8,
    side: 2,
    room: 3,
    backSplit: 7,
    roomDepth: 2,
    /** Коммуналка — если коридор и хотя бы одна комната помещаются (ширина не меньше communal). */
    communal: 6,
    /** В Старом городе — две комнаты за прихожей с этой долей (в Верхнем — всегда, если влезают). */
    oldSplit: 0.6,
  },
  /**
   * Лавки. Прилавок (табак, аптека, булочная; маленькая лавка любого вида): прилавок поперёк в трёх рядах от задней
   * стены, за ним продавец и стеллаж с товаром; в глубокой лавке (глубина не меньше backroom) — прилавок ближе к входу
   * и подсобка за стеной. Самообслуживание (магазин ТС, хозтовары) и салон (ателье) — касса сбоку у входа (длиной
   * desk), продавец за ней, в зале — стеллажи у стен, островные стеллажи, холодильник, вешалки, примерочная.
   * Самообслуживание — если зал не уже selfMin. Оборудования одного вида — не больше max.
   */
  shop: {
    backroom: 8,
    desk: 3,
    selfMin: 6,
    wallLen: [2, 4] as const,
    islandLen: [2, 3] as const,
    max: { shelf: 4, gondola: 2, fridge: 1, rail: 3, stand: 1, pegboard: 3, booth: 1, mirror: 1, table: 6, oven: 1, case: 2 } as Record<string, number>,
    /**
     * Что ставить в зал по виду лавки — по порядку, пока помещается: wall — у стены, island — посередине.
     */
    fit: {
      cwu: [['fridge', 'wall'], ['gondola', 'island'], ['shelf', 'wall'], ['gondola', 'island'], ['shelf', 'wall']],
      hardware: [['pegboard', 'wall'], ['gondola', 'island'], ['pegboard', 'wall'], ['shelf', 'wall']],
      tobacco: [['stand', 'island'], ['shelf', 'wall'], ['stand', 'wall']],
      pharmacy: [['shelf', 'wall'], ['shelf', 'wall'], ['case', 'island']],
      bakery: [['shelf', 'wall'], ['shelf', 'wall']],
      tailor: [['rail', 'island'], ['booth', 'wall'], ['mirror', 'wall'], ['rail', 'wall'], ['rail', 'island']],
      tailor_up: [['rail', 'island'], ['booth', 'wall'], ['mirror', 'wall'], ['rail', 'island'], ['rail', 'wall']],
      cafe: [['table', 'island'], ['table', 'island'], ['table', 'wall'], ['table', 'wall'], ['table', 'wall'], ['table', 'wall']],
      coffee: [['table', 'island'], ['table', 'wall'], ['table', 'wall'], ['table', 'wall']],
    } as Record<string, readonly (readonly [string, 'wall' | 'island'])[]>,
    /** Прилавок по виду лавки: витрина со стеклом (аптека, булочная), барная стойка (кафе) или деревянный. */
    counter: { pharmacy: 'case', bakery: 'case', cafe: 'bar', coffee: 'bar' } as Record<string, string>,
    /** Лавки «самообслуживание» и «салон»; остальные — «прилавок». */
    self: ['cwu', 'hardware'] as readonly string[],
    salon: ['tailor', 'tailor_up'] as readonly string[],
    /** Подсобка за прилавком — у этих видов в глубокой лавке (у кафе — кухня). */
    withBackroom: ['pharmacy', 'bakery', 'cafe', 'coffee', 'hardware'] as readonly string[],
  },
} as const;

/** Полоса достатка: множитель площади комнат. */
type ByDistrict = Readonly<Record<'slum' | 'old' | 'upper', number>>;

/** Размеры комнаты: короткая сторона не меньше min, длинная — long (тайлы); ideal — площадь, к которой тянется план. */
export interface RoomSize { min: number; long: number; ideal: number }

/**
 * Просторные дома (generator/flats.ts, GENERATOR.homes = 'roomy'). Пешка — 2 × 2 тайла, тайл — полметра: комната 7 × 6 —
 * это 3,5 × 3 м. План — лучший из tries случайных раскладок трёх видов (веером от прихожей, с поперечным коридором, с
 * коридором вглубь) по площади и пропорциям комнат; от входа проверяется проход до каждой клетки.
 */
export const FLATS = {
  rooms: {
    hall: { min: 3, long: 4, ideal: 17 },
    corridor: { min: 2, long: 3, ideal: 20 },
    kitchen: { min: 4, long: 5, ideal: 33 },
    bath: { min: 3, long: 4, ideal: 16 },
    living: { min: 6, long: 7, ideal: 66 },
    bedroom: { min: 5, long: 6, ideal: 42 },
    study: { min: 4, long: 5, ideal: 30 },
    storage: { min: 2, long: 3, ideal: 10 },
    room: { min: 5, long: 5, ideal: 38 },
    /** Единственная комната маленькой квартиры: и спальня, и гостиная. */
    main: { min: 5, long: 6, ideal: 54 },
    /** Студия с отдельным санузлом: кухонный угол, кровать и стол в одной комнате. */
    loft: { min: 6, long: 8, ideal: 78 },
  } as Record<string, RoomSize>,
  scale: { slum: 0.85, old: 1, upper: 1.3 } as ByDistrict,
  /** Набор комнат квартиры (кроме прихожей и коридора) — по числу комнат выбирается тот, что лучше ложится на площадь. */
  programs: {
    slum: [['bath', 'loft'], ['kitchen', 'bath', 'main'], ['kitchen', 'bath', 'bedroom', 'bedroom'], ['kitchen', 'bath', 'living', 'bedroom', 'storage'], ['kitchen', 'bath', 'living', 'bedroom', 'bedroom', 'storage']],
    old: [
      ['bath', 'loft'], ['kitchen', 'bath', 'main'], ['kitchen', 'bath', 'living', 'bedroom'], ['kitchen', 'bath', 'living', 'bedroom', 'bedroom'],
      ['kitchen', 'bath', 'living', 'bedroom', 'storage'], ['kitchen', 'bath', 'living', 'bedroom', 'bedroom', 'study'], ['kitchen', 'bath', 'living', 'bedroom', 'bedroom', 'storage'],
    ],
    upper: [
      ['bath', 'loft'], ['kitchen', 'bath', 'main'], ['kitchen', 'bath', 'living', 'bedroom'], ['kitchen', 'bath', 'living', 'bedroom', 'study'],
      ['kitchen', 'bath', 'living', 'bedroom', 'bedroom', 'study'], ['kitchen', 'bath', 'living', 'bedroom', 'bedroom', 'study', 'storage'],
    ],
    /** Особняк — на семью: спален не меньше двух. */
    villa: [['kitchen', 'bath', 'living', 'bedroom', 'bedroom'], ['kitchen', 'bath', 'living', 'bedroom', 'bedroom', 'study'], ['kitchen', 'bath', 'living', 'bedroom', 'bedroom', 'study', 'storage']],
  } as Record<'slum' | 'old' | 'upper' | 'villa', readonly (readonly string[])[]>,
  tries: 220,
  /** Сколько лучших раскладок проверить на проходимость, пока одна не подойдёт. */
  check: 8,
  /**
   * Дом на две квартиры: подъезд шириной lobby у двери (вглубь — кладовая, если глубина не меньше storageFrom), по бокам — по
   * квартире не уже flat. share — доля домов, где это помещается (в Верхнем городе чаще одна большая квартира).
   */
  stairs: { lobby: 4, flat: 7, storageFrom: 13, storage: 4, share: { slum: 0.25, old: 0.85, upper: 0.3 } as ByDistrict },
  /** Коммуналка (Слобода): общий коридор в corridor тайла, комнаты-жильё, общая кухня и санузел; дом не меньше minArea. */
  communal: { minArea: 120, corridor: 3, share: 0.85, rooms: [2, 6] as const },
  /** Меньше area или уже side — одна комната с кухонным углом. */
  studio: { area: 80, side: 7 },
  /** Штрафы плана: студия вместо отдельных кухни и комнаты, комната проходная, санузел через комнату, окно на улицу у санузла (у жилых — наоборот, выигрыш). */
  cost: { loft: 0.9, through: 0.35, bathThrough: 1.4, frontWet: 0.12, frontLiving: -0.1, long: 1.7 },
  /** Доля квартир с лишней дверью между гостиной и кухней (второй путь — кольцом). */
  ring: 0.4,
} as const;
