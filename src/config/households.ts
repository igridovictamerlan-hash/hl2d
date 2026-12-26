import type { DwellingKind } from './housing';
import type { ItemId } from './items';

/** Достаток семьи или одиночки: от него — где живут, что лежит в шкафах и какой замок на двери. */
export type Wealth = 'poor' | 'common' | 'rich';

/**
 * Домохозяйства (systems/Households.ts, docs/households.md): кто где живёт (большие семьи — в отдельных домах, одиночки — на
 * койках общежитий, часть — на улице), что у людей дома (сбережения, ценности, запас еды), замки по достатку, кражи из
 * квартир, семейный ужин, выселение за долги. Время — секунды, расстояния — px, деньги — токены, часы — игровые.
 */
export const HOUSEHOLDS = {
  tick: 1,
  /** Бедных — доля среди семей и одиночек (богатые — лоялисты в особняках). */
  poorShare: 0.32,
  /** Рабочие ТС, которые вечером идут домой, тоже живут семьями — с этой вероятностью (кормильцы). */
  cwuFamily: { share: 0.55, professions: ['vendor', 'courier', 'janitor', 'cwu_medic', 'packer', 'canteen_cook'] as readonly string[] },
  /** Общежитие: коек в комнате занимают beds, когда свободных комнат нет — до max. Ближе к работе — с шансом workNear. */
  dorm: { beds: 2, max: 3, workNear: 0.35 },
  /**
   * Выбор квартиры — меньше штраф, лучше: short — за каждого, кому нет кровати, spare — за лишнюю кровать, room — комната
   * коммуналки вместо квартиры (для семьи), shared — квартира в подъезде, а не отдельный дом (семье от big человек),
   * noise — случайная добавка; district и kind — по достатку.
   */
  place: {
    short: 90, spare: 9, room: 70, shared: 30, big: 3, noise: 16,
    district: { poor: { slum: 0, old: 30, upper: 90 }, common: { slum: 14, old: 0, upper: 10 }, rich: { slum: 90, old: 18, upper: 0 } } as Record<Wealth, Record<string, number>>,
    kind: { poor: { villa: 900, arbat: 45, street: 10, house: 0, dorm: 40 }, common: { villa: 900, arbat: 14, street: 0, house: 0, dorm: 60 }, rich: { villa: -60, arbat: 0, street: 10, house: 8, dorm: 300 } } as Record<Wealth, Record<DwellingKind, number>>,
  },
  /** Деньги в кармане при старте и сбережения дома (на семью; одиночке — part доли). */
  purse: { homeless: [0, 4], poor: [3, 11], common: [18, 32], rich: [60, 120] } as Record<Wealth | 'homeless', readonly [number, number]>,
  savings: { poor: [0, 9], common: [14, 48], rich: [90, 190] } as Record<Wealth, readonly [number, number]>,
  part: 0.45,
  /** Ценности дома: сколько (на семью), что и как часто, где лежат (вид мебели — по порядку). */
  valuables: {
    count: { poor: [0, 1], common: [1, 2], rich: [3, 5] } as Record<Wealth, readonly [number, number]>,
    solo: { poor: 0.25, common: 0.5, rich: 1 } as Record<Wealth, number>,
    kinds: {
      poor: [['records', 3], ['watch', 2], ['silver', 0.6]],
      common: [['watch', 3], ['records', 2], ['silver', 2], ['camera', 1.4], ['jewelry', 0.8]],
      rich: [['jewelry', 3], ['silver', 3], ['camera', 2], ['watch', 2]],
    } as Record<Wealth, readonly (readonly [ItemId, number])[]>,
    where: {
      watch: ['nightstand', 'dresser', 'desk'],
      jewelry: ['dresser', 'nightstand', 'wardrobe', 'trunk'],
      silver: ['sideboard', 'dresser', 'unit'],
      camera: ['desk', 'wardrobe', 'dresser', 'trunk'],
      records: ['dresser', 'desk', 'sideboard', 'trunk', 'cartons'],
      cash: ['wardrobe', 'dresser', 'trunk', 'desk', 'nightstand', 'rack', 'crate'],
    } as Record<string, readonly string[]>,
  },
  /** Обычные вещи в шкафах (FURN_USE.loot) — вероятность по достатку. */
  loot: { poor: 0.55, common: 1, rich: 1.35 } as Record<Wealth, number>,
  /**
   * Кошелёк и заначка: дома оставляют при себе keep токенов, остальное — в шкаф (если лишнего больше over); меньше low — берут
   * из заначки. Квартплату платят и из неё.
   */
  purseKeep: 28,
  purseOver: 6,
  purseLow: 9,
  /**
   * Запас еды: с собой носят carry, остальное — на кухню (kinds). Готовят только из того, что есть: из одной вещи — servings
   * тарелок, каждая сытнее сухомятки в hot раз. Едят, если сытость ниже eatBelow. Запас меньше perHead на человека и деньги
   * есть — докупают еду домой, до buy штук за раз (с холодильником запас в chilled раз больше); лежит в заначке квартплата — на еду идёт весь кошелёк.
   */
  pantry: { kinds: ['fridge', 'unit', 'sideboard', 'rack', 'nightstand'] as readonly string[], carry: 1, servings: 2, hot: 1.35, eatBelow: 88, perHead: 0.7, chilled: 1.7, buy: 3, items: ['bread', 'canned'] as ItemId[] },
  /** Семейный ужин: в эти часы домашние идут домой (не дальше seek) и садятся за стол; сидят дольше обычного — sit с. */
  supper: { from: 19.6, to: 21.2, seek: 2600, sit: [18, 34] as const, talkEvery: [4, 9] as const },
  /**
   * Замок по достатку: во сколько раз дольше вскрывать и выбивать; better — после кражи замок меняют. Ночью (bolt — с и до,
   * ч) и пока боятся воров (wary с), если дома кто-то есть, дверь ещё и на засове: отмычка не берёт, только выбить.
   */
  lock: { poor: { pick: 0.7, kick: 0.8 }, common: { pick: 1, kick: 1 }, rich: { pick: 1.7, kick: 1.6 } } as Record<Wealth, { pick: number; kick: number }>,
  better: 1.5,
  bolt: [21.5, 6] as const,
  wary: 1440,
  /** Взлом отмычкой видит прохожий: не спит, ближе r px, с шансом chance. */
  passerby: { r: 170, chance: 0.3 },
  /** Взломщик в квартире: проснувшийся или вошедший хозяин ближе r px поднимает крик, не чаще раза в every с. */
  intruder: { r: 230, every: 9, wake: 0.12 },
  /** Кража: пропажу дешевле notice токенов не заметят. Заявили — патруль чаще заходит на эту улицу (Beats). */
  loss: { notice: 5, loyalty: 2 },
  /**
   * Вор-NPC: на дело в квартиру идёт с шансом chance вместо карманной кражи, во всём городе — не чаще раза в every с, в тот
   * же дом — не раньше again с. Выбирает дом, где никого, не дальше seek px: дороже (weight) и ближе; взлом — у двери снаружи
   * (out px), роется в стольких шкафах (boxes) по search с, всё дело — не дольше giveUp с.
   */
  burglar: { chance: 0.55, every: 170, again: 1440, seek: 2600, out: 24, boxes: 3, search: 3.2, giveUp: 150, weight: { poor: 0.5, common: 1, rich: 1.7 } as Record<Wealth, number> },
  /**
   * Жилконтора (после сбора квартплаты): долг семьи от evictDays суточных плат — сперва несут ценности скупщику (pawn доли
   * цены), не хватило — переезжают туда, где дешевле, одиночке дешевле общежития некуда — на улицу. Бездомный с deposit
   * токенами снова получает койку.
   */
  office: { evictDays: 3, pawn: 0.6, deposit: 18 },
  /**
   * Бездомные: отбросы и беглецы (professions — вероятность) и одиночки победнее — всего доля share горожан, не больше max.
   * Ночуют во дворах: места (nooks) у стен не ближе gap клеток друг к другу. Подаяние: раз в every с прохожий ближе r px, у
   * которого от rich токенов, подаёт alms с шансом chance × доброта.
   */
  homeless: {
    professions: { outcast: 1, fugitive: 0.5 } as Partial<Record<string, number>>,
    share: 0.07, max: 0.13, nooks: 26, gap: 5, nap: 0.25,
    beg: { every: 5, r: 70, rich: 20, alms: [1, 3] as const, chance: 0.3, pause: 60, pausePlayer: 14 },
  },
  /** Рисунок ночлега (world/NookView.ts): матрас, картон, тряпьё. */
  view: {
    line: '#1c1a18', shadow: 'rgba(0,0,0,0.28)',
    looks: [
      { base: '#8b8577', stripe: '#6f7a86', pillow: '#a9a292', bag: '#5d4a38', step: 5 },
      { base: '#a07c50', stripe: '#7d5f3b', pillow: '#6a6f62', bag: '#3f5140', step: 11 },
      { base: '#5b5f58', stripe: '#474a45', pillow: '#7a5b4a', bag: '#7a6a4e', step: 7 },
    ],
  },
  lines: {
    supper: ['Садитесь, пока горячее.', 'Все дома? Тогда ужинаем.', 'Хлеб — детям, суп — всем.', 'Как день прошёл?'],
    noFood: ['Пусто… Опять кипяток вместо ужина.', 'Из ничего суп не сваришь.', 'Завтра паёк. Потерпим.'],
    save: ['На чёрный день.', 'Полежит — целее будет.', 'Лишь бы не нашли.'],
    take: ['Придётся взять из отложенного.', 'Немного, до получки.'],
    robbed: ['Нас обокрали!', 'Где деньги?! Здесь же лежали!', 'Шкаф вывернут… Воры были!', 'Мамины серьги… всё унесли.'],
    intruder: ['Кто здесь?! Воры!', 'Вон из моего дома! Стража!', 'Помогите! Грабят!'],
    burglar: ['Так, что тут у нас…', 'Тихо, тихо…', 'Живут же люди.', 'Это я возьму.'],
    passerby: ['Эй! Ты что с замком делаешь?', 'Стража! Дверь ломают!'],
    beg: ['Подайте на хлеб…', 'Люди добрые, хоть токен.', 'Не ел со вчера.', 'Крыша была. Была…'],
    thanks: ['Спасибо, добрый человек.', 'Дай вам здоровья.', 'Век не забуду.'],
    alms: ['Держи.', 'На хлеб хватит.', 'Возьми, больше нет.'],
    nook: ['Холодно…', 'Хоть картон сухой.', 'Лишь бы патруль не поднял.', 'Завтра будет лучше. Наверное.'],
    evicted: 'Жилконтора: {who} съезжает за долги — {where}.',
    street: 'Жилконтора: {who} — на улицу за долги.',
    housed: 'Жилконтора: {who} снова с крышей над головой — койка в общежитии.',
    theft: 'Кража из квартиры: {who}, {where}. Пропало: {what}.',
    bolted: 'Дверь на засове — хозяева дома. Отмычка не поможет: дождитесь, пока уйдут, или выбивайте (E ещё раз).',
    player: 'Ваша комната в общежитии отмечена на карте (M): тумбочка и шкаф — ваши, кухня общая. Уходя, дверь запирается сама.',
  },
  /** Как называют новое жильё в строке жилконторы. */
  kindName: { dorm: 'комната в общежитии', house: 'жильё в квартале подешевле', street: 'квартира подешевле', arbat: 'квартира на проспекте', villa: 'особняк' } as Record<DwellingKind, string>,
} as const;
