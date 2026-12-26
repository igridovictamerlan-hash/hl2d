/**
 * Настоящая мебель просторных домов (docs/city-life.md «Мебель»): стоит на клетках пола — её обходят, за ней прячутся, ею
 * пользуются. Расставляет world/generator/furnishing.ts (POI furn), пользуются systems/Furnishings.ts, рисует
 * world/interior/furniture34.ts. Размеры — клетки «вдоль стены × от стены» (клетка 16 px, пешка — 2 × 2 клетки).
 */

import { HOME_CARE } from './homeMarket';

/** Что с вещью делают: сон, сидеть, готовить, умыться, искупаться, туалет, вещи внутри, читать, слушать, играть, свет. */
export type FurnUse = 'sleep' | 'sit' | 'cook' | 'wash' | 'bathe' | 'toilet' | 'store' | 'read' | 'listen' | 'music' | 'light' | 'eat';

/** Дела жильца у себя дома (ai/brains/homeLife.ts). */
export type HomeAct = 'cook' | 'eat' | 'sit' | 'wash' | 'bathe' | 'toilet' | 'store' | 'read' | 'listen' | 'music' | 'tidy' | 'laundry' | 'mend';

export interface FurnDef {
  /** Клетки: вдоль стены × от стены. */
  size: readonly [number, number];
  /** Рисунок внутри клеток, px (вдоль × от стены); нет — почти во всю клетку. */
  draw?: readonly [number, number];
  /** Тонкое у стены или стул: клетка остаётся проходимой. */
  soft?: boolean;
  /** Высокая вещь: не у южной стены (там её закрыла бы сама стена). */
  tall?: boolean;
  use?: FurnUse;
  /** Как зовут вещь в подсказках: именительный и винительный. */
  name: readonly [string, string];
  /** Ячеек для вещей (use: 'store' и тумбы, столы, холодильник). */
  slots?: number;
}

/** Вещи без клеток на карте: ночлег бездомного игрока (systems/HomeMarket.camp, рисует world/NookView). */
export const ROUGH = {
  nook: { size: [1, 1], use: 'sleep', name: ['подстилка', 'подстилку'] },
  bundle: { size: [1, 1], use: 'store', slots: 4, name: ['узелок', 'узелок'] },
} as const satisfies Record<string, FurnDef>;

export const FURN: Readonly<Record<string, FurnDef>> = {
  bed: { size: [2, 2], draw: [27, 32], use: 'sleep', name: ['кровать', 'кровать'] },
  bed2: { size: [3, 2], draw: [42, 32], use: 'sleep', name: ['двуспальная кровать', 'двуспальную кровать'] },
  nightstand: { size: [1, 1], draw: [12, 12], use: 'store', slots: 2, name: ['тумбочка', 'тумбочку'] },
  wardrobe: { size: [2, 1], draw: [30, 14], tall: true, use: 'store', slots: 8, name: ['шкаф', 'шкаф'] },
  dresser: { size: [2, 1], draw: [28, 12], use: 'store', slots: 6, name: ['комод', 'комод'] },
  bookshelf: { size: [2, 1], draw: [30, 11], tall: true, use: 'read', name: ['книжная полка', 'книжную полку'] },
  desk: { size: [2, 1], draw: [30, 14], use: 'store', slots: 3, name: ['письменный стол', 'письменный стол'] },
  chair: { size: [1, 1], draw: [11, 11], soft: true, use: 'sit', name: ['стул', 'стул'] },
  stool: { size: [1, 1], draw: [10, 10], soft: true, use: 'sit', name: ['табурет', 'табурет'] },
  table: { size: [2, 2], draw: [28, 26], use: 'eat', name: ['стол', 'стол'] },
  table_s: { size: [2, 1], draw: [28, 15], use: 'eat', name: ['столик', 'столик'] },
  table_l: { size: [3, 2], draw: [44, 26], use: 'eat', name: ['обеденный стол', 'обеденный стол'] },
  cardtable: { size: [2, 2], draw: [27, 27], use: 'eat', name: ['стол', 'стол'] },
  coffee: { size: [2, 1], draw: [28, 13], name: ['журнальный столик', 'журнальный столик'] },
  sofa: { size: [3, 1], draw: [46, 16], use: 'sit', name: ['диван', 'диван'] },
  armchair: { size: [1, 1], draw: [16, 16], use: 'sit', name: ['кресло', 'кресло'] },
  bench: { size: [3, 1], draw: [44, 10], use: 'sit', name: ['лавка', 'лавку'] },
  tv: { size: [2, 1], draw: [28, 12], use: 'listen', name: ['телевизор', 'телевизор'] },
  radio: { size: [1, 1], draw: [15, 12], use: 'listen', name: ['радиоприёмник', 'радиоприёмник'] },
  piano: { size: [3, 1], draw: [42, 14], use: 'music', name: ['пианино', 'пианино'] },
  lamp: { size: [1, 1], draw: [9, 9], use: 'light', name: ['торшер', 'торшер'] },
  plant: { size: [1, 1], draw: [11, 11], name: ['цветок', 'цветок'] },
  crate: { size: [1, 1], draw: [14, 14], use: 'store', slots: 4, name: ['ящик', 'ящик'] },
  cartons: { size: [1, 1], draw: [14, 12], use: 'store', slots: 3, name: ['коробки', 'коробки'] },
  trunk: { size: [2, 1], draw: [26, 13], use: 'store', slots: 6, name: ['сундук', 'сундук'] },
  rack: { size: [2, 1], draw: [31, 12], tall: true, use: 'store', slots: 8, name: ['стеллаж', 'стеллаж'] },
  bike: { size: [2, 1], draw: [28, 8], name: ['велосипед', 'велосипед'] },
  coats: { size: [2, 1], draw: [28, 6], soft: true, name: ['вешалка', 'вешалку'] },
  shoes: { size: [2, 1], draw: [24, 6], soft: true, name: ['обувь', 'обувь'] },
  mail: { size: [2, 1], draw: [28, 4], soft: true, name: ['почтовые ящики', 'почтовые ящики'] },
  fridge: { size: [1, 1], draw: [15, 14], tall: true, use: 'store', slots: 5, name: ['холодильник', 'холодильник'] },
  stove: { size: [1, 1], draw: [16, 13], use: 'cook', name: ['плита', 'плиту'] },
  ironstove: { size: [1, 1], draw: [13, 13], use: 'cook', name: ['печка', 'печку'] },
  sinkunit: { size: [1, 1], draw: [16, 13], use: 'wash', name: ['мойка', 'мойку'] },
  unit: { size: [1, 1], draw: [16, 13], use: 'store', slots: 4, name: ['кухонный шкафчик', 'кухонный шкафчик'] },
  sideboard: { size: [2, 1], draw: [30, 13], use: 'store', slots: 6, name: ['буфет', 'буфет'] },
  tub: { size: [2, 1], draw: [32, 16], use: 'bathe', name: ['ванна', 'ванну'] },
  shower: { size: [1, 1], draw: [16, 16], use: 'bathe', name: ['душ', 'душ'] },
  toilet: { size: [1, 1], draw: [10, 15], use: 'toilet', name: ['унитаз', 'унитаз'] },
  sink: { size: [1, 1], draw: [13, 9], use: 'wash', name: ['раковина', 'раковину'] },
  washer: { size: [1, 1], draw: [14, 13], use: 'store', slots: 3, name: ['стиральная машина', 'стиральную машину'] },
  basin: { size: [1, 1], draw: [12, 12], use: 'wash', name: ['таз с водой', 'таз с водой'] },
  /** Обстановка бара (generator/tavern.ts): в рецептах комнат их нет. */
  fireplace: { size: [3, 1], draw: [46, 14], tall: true, use: 'light', name: ['камин', 'камин'] },
  kegs: { size: [2, 1], draw: [30, 15], name: ['бочки', 'бочки'] },
  /** Покупают отдельно (systems/HomeMarket): в рецептах комнат его нет. */
  safe: { size: [1, 1], draw: [14, 13], use: 'store', slots: 4, name: ['несгораемый ящик', 'несгораемый ящик'] },
};

/**
 * Шаг расстановки комнаты: run — гарнитур подряд у одной стены (must — без чего кухня не кухня), need — чего ещё нет —
 * по одному у стен («tub|shower» — первое, что встанет; не встало — комната обставляется заново), dining — стол со стульями,
 * bed — кровать с тумбочками, sofa — диван, напротив него телевизор и столик, desk — стол со стулом, wall — вещь у стены,
 * fill — мелочи по углам, rug — ковёр. p — вероятность, n — сколько раз.
 */
export interface FurnStep {
  do: 'run' | 'need' | 'dining' | 'bed' | 'sofa' | 'desk' | 'wall' | 'fill' | 'rug';
  kinds?: readonly string[];
  must?: readonly string[];
  chairs?: readonly [number, number];
  stands?: number;
  p?: number;
  n?: readonly [number, number];
}

const S = (s: FurnStep): FurnStep => s;
const wall = (kinds: string | readonly string[], p = 1, n: readonly [number, number] = [1, 1]): FurnStep => ({ do: 'wall', kinds: typeof kinds === 'string' ? [kinds] : kinds, p, n });
const fill = (kinds: readonly string[], n: readonly [number, number]): FurnStep => ({ do: 'fill', kinds, n });

/** Рецепты по назначению комнаты; вариант по полосе достатка — «назначение_полоса», иначе общий. */
export const FURNISH_RECIPES: Readonly<Record<string, readonly FurnStep[]>> = {
  hall: [wall('coats'), wall('shoes', 0.7), wall('dresser', 0.6), fill(['plant'], [0, 1])],
  hall_slum: [wall('coats'), wall('shoes', 0.5), wall('crate', 0.7), wall('bench', 0.2)],
  hall_upper: [wall('coats'), wall('dresser', 0.9), wall('shoes', 0.5), fill(['plant', 'lamp'], [1, 1]), S({ do: 'rug', p: 0.7 })],
  corridor: [wall('bookshelf', 0.35), wall('crate', 0.25), S({ do: 'rug', p: 0.4 })],
  corridor_slum: [wall('coats', 0.8), wall('trunk', 0.5), wall('bike', 0.4), wall(['crate', 'cartons'], 0.7, [1, 2])],
  lobby: [wall('mail'), wall('bench', 0.6), wall('bike', 0.5), fill(['plant', 'crate'], [0, 1])],
  kitchen: [
    S({ do: 'run', kinds: ['fridge', 'unit', 'sinkunit', 'stove', 'unit'], must: ['stove', 'sinkunit'] }),
    S({ do: 'dining', kinds: ['table', 'table_s'], chairs: [2, 4] }), wall('sideboard', 0.6), wall('radio', 0.35), fill(['plant'], [0, 1]),
  ],
  kitchen_slum: [
    S({ do: 'run', kinds: ['unit', 'sinkunit', 'stove'], must: ['stove', 'sinkunit'] }),
    S({ do: 'dining', kinds: ['table', 'table_s'], chairs: [2, 3] }), wall('ironstove', 0.4), wall(['crate', 'cartons'], 0.8, [1, 2]),
  ],
  kitchen_upper: [
    S({ do: 'run', kinds: ['fridge', 'unit', 'unit', 'sinkunit', 'unit', 'stove', 'unit'], must: ['stove', 'sinkunit'] }),
    S({ do: 'dining', kinds: ['table_l', 'table', 'table_s'], chairs: [4, 6] }), wall('sideboard', 0.8), wall('radio', 0.5), fill(['plant'], [1, 2]),
  ],
  bath: [S({ do: 'run', kinds: ['tub', 'sink', 'toilet'], p: 0.5 }), S({ do: 'need', kinds: ['toilet', 'sink', 'tub|shower'] }), wall('washer', 0.6), fill(['plant'], [0, 1])],
  bath_slum: [S({ do: 'run', kinds: ['shower', 'sink', 'toilet'], p: 0.5 }), S({ do: 'need', kinds: ['toilet', 'sink', 'shower|tub'] }), wall('basin', 0.5)],
  bath_upper: [S({ do: 'need', kinds: ['toilet', 'sink', 'tub|shower'] }), wall('shower', 0.4), wall('washer', 0.8), fill(['plant'], [0, 1])],
  living: [
    S({ do: 'sofa', p: 1 }), wall('bookshelf', 0.9, [1, 2]), S({ do: 'dining', kinds: ['table'], chairs: [2, 4], p: 0.55 }), wall('armchair', 0.8), wall('dresser', 0.5),
    fill(['plant', 'lamp'], [1, 2]), S({ do: 'rug', p: 0.8 }),
  ],
  living_upper: [
    S({ do: 'sofa', p: 1 }), wall('piano', 0.45), wall('bookshelf', 1, [1, 3]), S({ do: 'dining', kinds: ['table_l', 'table'], chairs: [4, 6], p: 0.6 }),
    wall('armchair', 1, [1, 2]), wall('sideboard', 0.6), fill(['lamp', 'plant'], [2, 3]), S({ do: 'rug', p: 1 }),
  ],
  bedroom: [S({ do: 'bed', kinds: ['bed2', 'bed'], stands: 2 }), wall('wardrobe'), S({ do: 'desk', p: 0.6 }), wall('dresser', 0.6), wall('bookshelf', 0.4), fill(['plant', 'lamp'], [0, 1]), S({ do: 'rug', p: 0.6 })],
  /** Вторая спальня квартиры — детская. */
  bedroom_kids: [S({ do: 'bed', kinds: ['bed'], stands: 1 }), S({ do: 'bed', kinds: ['bed'], stands: 1, p: 0.8 }), wall('wardrobe'), S({ do: 'desk', p: 0.8 }), wall('bookshelf', 0.7), fill(['cartons', 'plant'], [0, 1]), S({ do: 'rug', p: 0.5 })],
  bedroom_slum: [S({ do: 'bed', kinds: ['bed'], stands: 1 }), S({ do: 'bed', kinds: ['bed'], stands: 0, p: 0.7 }), wall(['wardrobe', 'trunk']), wall(['crate', 'cartons'], 0.8, [1, 2]), wall('ironstove', 0.3)],
  bedroom_upper: [S({ do: 'bed', kinds: ['bed2', 'bed'], stands: 2 }), wall('wardrobe', 1, [1, 2]), S({ do: 'desk', p: 0.7 }), wall('dresser', 0.8), wall('armchair', 0.6), fill(['lamp', 'plant'], [1, 2]), S({ do: 'rug', p: 0.9 })],
  study: [S({ do: 'desk' }), wall('bookshelf', 1, [2, 3]), wall('armchair', 0.8), fill(['lamp', 'plant'], [1, 2]), S({ do: 'rug', p: 0.7 })],
  storage: [wall('rack', 1, [1, 2]), wall(['crate', 'cartons'], 1, [1, 3]), wall('trunk', 0.4), wall('bike', 0.3)],
  /** Единственная комната квартиры с отдельной кухней: спальня и гостиная сразу. */
  room: [
    S({ do: 'bed', kinds: ['bed2', 'bed'], stands: 1 }), wall('wardrobe'), S({ do: 'sofa', p: 0.7 }), S({ do: 'desk', p: 0.6 }), wall('bookshelf', 0.7), wall('radio', 0.5),
    fill(['plant', 'lamp'], [0, 2]), S({ do: 'rug', p: 0.7 }),
  ],
  /** Комната коммуналки — всё хозяйство одной семьи. */
  room_slum: [
    S({ do: 'bed', kinds: ['bed'], stands: 1 }), S({ do: 'dining', kinds: ['table_s', 'table'], chairs: [1, 2] }), S({ do: 'bed', kinds: ['bed'], stands: 0, p: 0.35 }), wall(['wardrobe', 'trunk']),
    wall('ironstove', 0.4), wall('radio', 0.3), wall(['crate', 'cartons'], 0.8, [1, 2]),
  ],
  studio: [
    S({ do: 'run', kinds: ['fridge', 'sinkunit', 'stove', 'unit'], must: ['stove', 'sinkunit'] }), S({ do: 'bed', kinds: ['bed'], stands: 1 }), wall('wardrobe'),
    S({ do: 'dining', kinds: ['table', 'table_s'], chairs: [2, 3] }), S({ do: 'sofa', p: 0.6 }), wall('bookshelf', 0.7), wall('radio', 0.5), fill(['plant', 'lamp'], [0, 2]), S({ do: 'rug', p: 0.6 }),
  ],
  studio_slum: [
    S({ do: 'run', kinds: ['sinkunit', 'stove', 'unit'], must: ['stove', 'sinkunit'] }), S({ do: 'bed', kinds: ['bed'], stands: 1 }), S({ do: 'dining', kinds: ['table_s', 'table'], chairs: [2, 2] }),
    S({ do: 'bed', kinds: ['bed'], stands: 0, p: 0.4 }), wall(['wardrobe', 'trunk']), wall('radio', 0.3), wall(['crate', 'cartons'], 1, [1, 3]),
  ],
  dorm: [
    S({ do: 'bed', kinds: ['bed'], stands: 1 }), S({ do: 'bed', kinds: ['bed'], stands: 1 }), S({ do: 'bed', kinds: ['bed'], stands: 0, p: 0.6 }), wall('wardrobe', 0.9), S({ do: 'dining', kinds: ['table_s'], chairs: [1, 2], p: 0.7 }), wall(['crate', 'trunk'], 0.6),
  ],
  dorm_common: [
    S({ do: 'dining', kinds: ['cardtable'], chairs: [4, 4] }), S({ do: 'dining', kinds: ['cardtable'], chairs: [4, 4] }), wall('sofa', 0.9), wall('bookshelf', 0.8), wall('radio'), fill(['plant'], [1, 1]),
  ],
  dorm_kitchen: [
    S({ do: 'run', kinds: ['unit', 'stove', 'stove', 'unit', 'sinkunit', 'sinkunit'], must: ['stove', 'sinkunit'] }), S({ do: 'dining', kinds: ['table_l', 'table'], chairs: [4, 6] }), wall('fridge', 1), wall('sideboard', 0.6),
  ],
  dorm_bath: [wall('shower', 1, [2, 2]), wall('toilet', 1, [1, 2]), wall('sink', 1, [2, 2]), wall('bench', 0.4)],
  backroom: [wall('rack', 1, [1, 3]), wall(['crate', 'cartons'], 1, [1, 3]), S({ do: 'desk', p: 0.4 })],
  cafe_kitchen: [S({ do: 'run', kinds: ['fridge', 'unit', 'sinkunit', 'stove', 'stove', 'unit'], must: ['stove'] }), wall(['crate', 'rack'], 0.8, [1, 2])],
};

export const FURNISHING = {
  /** Сколько раз пробовать обставить комнату — берут расстановку, где поместилось больше. */
  tries: 3,
  /** Не встало обязательное (унитаз, плита, кровать) — попыток до стольких. */
  triesMust: 16,
  /** Свободно у двери и проёма: на столько клеток вглубь. */
  lane: 2,
  /** Предпочтение стены: северная (её видно лицом), боковые, южная — меньше лучше; у двери — штраф. */
  side: [0, 0.6, 1.5, 0.6] as const,
  corner: 0.8,
  noise: 1.2,
  /** Обеденный стол вплотную к другой вещи — хуже на столько: встанет так, только если больше негде. */
  touch: 4,
  /** Не больше одного на комнату. */
  once: ['lamp'] as readonly string[],
  /** Мелочь, которой закрывают неудобные щели (туда всё равно не пройти). */
  clutter: { slum: ['crate', 'cartons'], old: ['plant', 'cartons'], upper: ['plant', 'lamp'] } as Readonly<Record<string, readonly string[]>>,
  /** Ковёр: не меньше и не больше, клетки. */
  rug: { min: 3, max: [5, 4] as const },
} as const;

/** Добыча в чужом (и своё в своём) хозяйстве: предмет, вероятность, сколько. */
export type FurnLoot = readonly [id: string, chance: number, qty: readonly [number, number]];

/** Как пользуются мебелью (systems/Furnishings.ts). Время — секунды, расстояния — px. */
export const FURN_USE = {
  /** Дотянуться до вещи: от центра тела до её края; swing — штраф за каждый радиан в стороне от взгляда, px. */
  reach: 26,
  swing: 14,
  /** Сидящий лицом к нам — глубже на сиденье, px. */
  sitUp: 2.5,
  /** Садится и встаёт с такой скоростью; дальше lost от места — уже не на мебели (унесли, телепорт). */
  perch: { speed: 190, lost: 70 },
  /** Дела игрока: сколько длятся. */
  time: { rummage: 2.6, safe: 15, cook: 6, wash: 2.5, bathe: 6, toilet: 3, read: 4, eat: 5, play: 14 },
  /**
   * Отдых игрока: сидя и лёжа здоровье растёт (в секунду, до доли cap), хмель выходит быстрее (sober в секунду). Во сне время
   * идёт в fast раз быстрее, пока рядом (danger px) не стреляют и на вас не кричат; горячее с плиты сытнее в hot раз.
   */
  rest: { sit: 0.5, sitCap: 0.75, sleep: 1.6, sleepCap: 1, sober: 0.012, fast: 5, danger: 420 },
  hot: 1.35,
  /** Ванна и душ лечат на столько; чужая кража в доме: свидетель видит за seen px. */
  bathHeal: 6,
  seen: 260,
  /** Приёмник и телевизор: реплика раз в every с, слышно за range px. */
  radio: { every: [7, 12] as const, range: 190 },
  /** Дома у жителей (ai/brains/homeLife.ts): вес дела и сколько длится. */
  life: {
    acts: {
      cook: { w: 3, time: [7, 12] },
      eat: { w: 2, time: [10, 18] },
      sit: { w: 5, time: [14, 32] },
      wash: { w: 1.6, time: [4, 7] },
      bathe: { w: 0.6, time: [10, 18] },
      toilet: { w: 0.8, time: [6, 10] },
      store: { w: 1.4, time: [3, 5] },
      read: { w: 1.2, time: [5, 9] },
      listen: { w: 0.9, time: [2, 3] },
      music: { w: 0.7, time: [12, 24] },
      // Домашние дела — не по весу, а когда есть что делать (systems/HomeCare).
      tidy: { w: 0, time: HOME_CARE.mess.time },
      laundry: { w: 0, time: HOME_CARE.linen.time },
      mend: { w: 0, time: HOME_CARE.breaks.time },
    } as Readonly<Record<HomeAct, { w: number; time: readonly [number, number] }>>,
    /** Торшеры жильцы зажигают в эти часы (дома и не спят). */
    dark: [18, 7] as const,
    /** До вещи идут не дольше, с; не вышло — другое дело через pause с. */
    walk: 25,
    pause: [0.6, 2.2] as const,
    /** Часы еды: завтрак, обед, ужин — готовят и едят охотнее. */
    meals: [[6, 9], [12, 14], [18, 21]] as readonly (readonly [number, number])[],
    mealMul: 3,
    /** Реплики за делом — с такой вероятностью. */
    talk: 0.12,
  },
  text: {
    sat: 'Сели отдохнуть. Пойдёте — встанете.',
    up: 'Встали.',
    slept: 'Легли спать: силы и здоровье возвращаются. E — встать.',
    woke: 'Проснулись.',
    alarm: 'Вас разбудили!',
    danger: 'Не до сна — рядом стреляют.',
    foreignBed: 'Чужая кровать. Хозяева дома — не поймут.',
    busy: 'Занято.',
    cooking: 'Греете ужин…',
    cooked: 'Горячее готово — садитесь за стол (E у стула).',
    noFood: 'Плита есть, а готовить нечего: нужны хлеб, консервы или паёк.',
    haveBowl: 'Тарелка уже в руках — садитесь за стол (E у стула).',
    ate: 'Поели за столом. Сытость: {n}.',
    noMeal: 'За столом хорошо, но есть нечего.',
    washing: 'Умываетесь…',
    washed: 'Умылись.',
    clean: 'Кровь смыта — на одежде больше ничего не видно.',
    bathing: 'Моетесь…',
    bathed: 'Помылись — как новенький.',
    toilet: 'Дверь прикрыли…',
    toiletDone: 'Полегчало.',
    reading: 'Листаете книги…',
    on: 'Включили: {what}.',
    off: 'Выключили: {what}.',
    lampOn: 'Зажгли торшер.',
    lampOff: 'Погасили торшер.',
    fireOn: 'Разожгли камин.',
    fireOff: 'Залили огонь.',
    playing: 'Играете на пианино. Пойдёте — перестанете.',
    played: 'Доиграли вальс до конца.',
    applause: 'Доиграли вальс до конца. Вам хлопают.',
    foreign: 'чужое',
    own: 'ваше',
    common: 'общее',
    empty: 'пусто — вещи из рюкзака можно убрать сюда',
    stored: 'Убрали ({where}): {what}.',
    full: 'Сюда больше не влезет.',
    stolen: 'Вас застали: {who} зовёт стражу!',
    rummage: 'Обыскиваете чужие вещи…',
    searched: 'Обыскали. Берите и уходите, пока хозяева не вернулись.',
    wokeOwner: 'Скрипнула дверца — хозяин проснулся!',
    safeLocked: 'Несгораемый ящик заперт — без отмычки не открыть.',
    safePicking: 'Возитесь с замком несгораемого ящика…',
    nookBed: 'Устроились на подстилке. Холодно, но хоть не на ветру. E — встать.',
  },
  /** Что попалось на глаза в книгах. */
  books: [
    'Старый атлас: Верхнеречье на нём ещё без стены.',
    'Поваренная книга. Половины продуктов вы уже не помните на вкус.',
    'Учебник истории — последние главы вырваны.',
    'Между страниц засушен цветок и чья-то записка: «Жди весной».',
    'Сборник стихов. На полях — карандашом: «выучить детям».',
    'Справочник речника: фарватер, мели, огни. Пригодится, если уходить водой.',
    'Детская сказка про лису. Обложка зачитана до дыр.',
    'Брошюра «Памятка жильца»: шуметь после отбоя — штраф.',
  ],
  broadcast: [
    '«…граждане, соблюдайте спокойствие. Порядок — это тепло в ваших домах…»',
    '«…на пирсах разгружена третья баржа. Нормы пайка сохранены…»',
    '«…концерт по заявкам работников склада. Начинаем…»',
    '«…о подозрительных лицах сообщайте ближайшему патрулю…»',
    '«…в Верхнеречье переменная облачность, к ночи туман с реки…»',
    '«…шшш… не верьте… шшш… мы ещё здесь… шшш…»',
  ],
  /** Кто дослушал игрока у пианино. */
  applause: ['Ещё, пожалуйста!', 'Как до войны…', 'Браво! Только тише — патруль.'],
  lines: {
    cook: ['Опять крупа…', 'Сейчас, сейчас, закипает.', 'Соли бы ещё.'],
    eat: ['Горячее — уже праздник.', 'Ешь, пока не остыло.', 'Добавки нет.'],
    sit: ['Ох, ноги…', 'Посидеть спокойно хоть минуту.', 'Тихо сегодня.'],
    wash: ['Вода опять ржавая.', 'Хоть холодная, да чистая.'],
    listen: ['Что там по радио?', 'Тише, новости.'],
    music: ['Давно не играл.', 'Расстроено совсем.'],
    store: ['Где же оно лежало…', 'Моль опять.'],
    read: ['На чём я остановился?…'],
  } as Readonly<Record<string, readonly string[]>>,
  /** Что лежит в мебели жилых домов; в пустых квартирах — вероятность × vacant. */
  vacant: 0.35,
  loot: {
    fridge: [['canned', 0.3, [1, 2]], ['bread', 0.35, [1, 2]], ['water', 0.45, [1, 3]]],
    unit: [['bread', 0.1, [1, 1]], ['water', 0.12, [1, 2]], ['canned', 0.07, [1, 1]], ['soap', 0.08, [1, 1]]],
    sideboard: [['cigarettes', 0.12, [1, 1]], ['water', 0.15, [1, 2]], ['newspaper', 0.2, [1, 1]]],
    nightstand: [['newspaper', 0.18, [1, 1]], ['cigarettes', 0.1, [1, 1]], ['bandage', 0.06, [1, 1]]],
    wardrobe: [['coat', 0.08, [1, 1]], ['cap', 0.14, [1, 1]], ['soap', 0.12, [1, 1]]],
    dresser: [['soap', 0.16, [1, 1]], ['bandage', 0.1, [1, 2]], ['cap', 0.06, [1, 1]]],
    desk: [['newspaper', 0.25, [1, 1]], ['cigarettes', 0.1, [1, 1]], ['lockpick', 0.02, [1, 1]]],
    crate: [['toolkit', 0.04, [1, 1]], ['canned', 0.05, [1, 1]], ['cigarettes', 0.05, [1, 1]]],
    cartons: [['newspaper', 0.2, [1, 2]], ['soap', 0.06, [1, 1]]],
    trunk: [['coat', 0.08, [1, 1]], ['toolkit', 0.05, [1, 1]], ['bandage', 0.06, [1, 1]], ['knife', 0.015, [1, 1]]],
    rack: [['toolkit', 0.1, [1, 1]], ['canned', 0.1, [1, 2]], ['soap', 0.08, [1, 2]], ['lockpick', 0.02, [1, 1]]],
    washer: [['cap', 0.05, [1, 1]], ['soap', 0.2, [1, 1]]],
  } as Readonly<Record<string, readonly FurnLoot[]>>,
} as const;
