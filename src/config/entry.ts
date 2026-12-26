import type { CpUnitId } from './factions';
import type { PlanSide } from './precinct';

/**
 * Посты въездного КПП: вышка, гнездо, шлагбаум на границе, дверь будки, очередь, окно инспектора, начальник КПП, досмотр, изолятор,
 * оружейная, караулка (дежурное звено спецназа и медик), выдача бумаг, досмотр машин, ворота в город, блок-пост на магистрали,
 * пешие патрули и офицер, который обходит посты.
 */
export type EntryPostId =
  | 'tower' | 'nest' | 'boom' | 'door' | 'queue' | 'window' | 'chief' | 'search' | 'cell' | 'armory' | 'reserve' | 'medic' | 'clerk' | 'truck' | 'gate' | 'check' | 'block'
  | 'patrolOut' | 'patrolIn' | 'patrolRoad' | 'rounds';

export interface EntryPostDef {
  id: EntryPostId;
  unit: CpUnitId;
  /** Место — клетки чертежа (generator/entry.ts), центр человека. */
  at: readonly [number, number];
  face: PlanSide;
}

type Stops = readonly (readonly [number, number])[];

/**
 * Въездной КПП на северном конце поперечной магистрали (чертёж — world/generator/entry.ts, система — systems/EntryPost.ts, рисунок —
 * world/EntryView.ts, описание — docs/entry.md). Места — в клетках чертежа, время — с.
 */
export const ENTRY = {
  /**
   * Чертёж: ridge — рядов в хребте, block — с какого ряда блок-пост на магистрали, axis — столбец оси магистрали, road — её часть
   * чертежа (от столбца, ширина), wall — первый столбец города, clear — рядов магистрали за блок-постом без ларьков.
   */
  plan: { ridge: 11, block: 32, axis: 48, road: [42, 12] as const, wall: 35, clear: 10 },
  /** Гарнизон: свой, постоянный, сверх городских патрулей. */
  posts: [
    // Вышки: стрелок на каждой.
    { id: 'tower', unit: 'su3', at: [20, 13], face: 'S' }, { id: 'tower', unit: 'su3', at: [59, 5], face: 'S' },
    // Та сторона: гнездо у очереди, шлагбаум, дверь будки, порядок в очереди.
    { id: 'nest', unit: 'su3', at: [26, 14], face: 'S' },
    { id: 'boom', unit: 'su3', at: [33, 3], face: 'W' }, { id: 'boom', unit: 'pcu1', at: [32, 9], face: 'W' },
    { id: 'door', unit: 'rct', at: [29, 16], face: 'W' },
    { id: 'queue', unit: 'pcu1', at: [23, 19], face: 'S' }, { id: 'queue', unit: 'pcu3', at: [11, 26], face: 'E' },
    // Будка.
    { id: 'window', unit: 'insp', at: [34, 15], face: 'S' }, { id: 'chief', unit: 'ofc', at: [36, 14], face: 'W' },
    { id: 'search', unit: 'pcu1', at: [34, 23], face: 'S' }, { id: 'cell', unit: 'guard', at: [36, 23], face: 'E' }, { id: 'armory', unit: 'guard', at: [40, 15], face: 'W' },
    // Дом со стороны города: дежурное звено спецназа, медик, выдача бумаг.
    { id: 'reserve', unit: 'su3', at: [60, 13], face: 'W' }, { id: 'reserve', unit: 'su3', at: [62, 13], face: 'W' }, { id: 'reserve', unit: 'su3', at: [57, 15], face: 'E' }, { id: 'reserve', unit: 'su3', at: [61, 15], face: 'N' },
    { id: 'medic', unit: 'su2', at: [57, 22], face: 'N' },
    { id: 'clerk', unit: 'pcu2', at: [60, 19], face: 'S' }, { id: 'clerk', unit: 'rct', at: [62, 19], face: 'S' },
    // Двор: выход из будки, досмотр машин, гнездо и ворота.
    { id: 'door', unit: 'rct', at: [44, 16], face: 'S' },
    { id: 'truck', unit: 'pcu1', at: [47, 21], face: 'E' }, { id: 'truck', unit: 'pcu3', at: [52, 24], face: 'W' },
    { id: 'nest', unit: 'su3', at: [54, 29], face: 'W' }, { id: 'nest', unit: 'su3', at: [56, 30], face: 'W' },
    { id: 'gate', unit: 'pcu2', at: [43, 30], face: 'E' },
    // Блок-пост на магистрали: досмотр и гнездо.
    { id: 'check', unit: 'pcu1', at: [44, 34], face: 'S' }, { id: 'check', unit: 'rct', at: [46, 37], face: 'S' },
    { id: 'block', unit: 'su3', at: [51, 33], face: 'S' }, { id: 'block', unit: 'su3', at: [53, 33], face: 'S' },
    // Патрули и обход офицера.
    { id: 'patrolOut', unit: 'pcu2', at: [16, 8], face: 'E' }, { id: 'patrolOut', unit: 'pcu3', at: [14, 8], face: 'E' },
    { id: 'patrolIn', unit: 'pcu1', at: [40, 8], face: 'E' }, { id: 'patrolIn', unit: 'pcu3', at: [38, 8], face: 'E' },
    { id: 'patrolRoad', unit: 'pcu2', at: [47, 42], face: 'S' }, { id: 'patrolRoad', unit: 'pcu3', at: [49, 42], face: 'S' }, { id: 'patrolRoad', unit: 'pcu3', at: [48, 44], face: 'S' },
    { id: 'rounds', unit: 'ofc', at: [46, 19], face: 'S' },
  ] as readonly EntryPostDef[],
  /** Эти с места не сходят: ни в погоню, ни проверять прохожих. Остальные проверяют и задерживают у своего поста. */
  fixed: ['tower', 'nest', 'boom', 'window', 'chief', 'search', 'cell', 'armory', 'reserve', 'medic', 'clerk', 'block'] as readonly EntryPostId[],
  /** Обходы: остановки по порядку, стоянка — с, место каждого следующего — в стороне на gap клеток. */
  walks: [
    { id: 'patrolOut', stops: [[16, 8], [29, 6], [27, 17], [11, 18], [10, 24], [22, 30], [32, 29], [11, 15]], stay: [8, 16] },
    { id: 'patrolIn', stops: [[40, 8], [54, 8], [57, 27], [47, 28], [40, 27], [45, 14]], stay: [8, 16] },
    { id: 'patrolRoad', stops: [[48, 40], [48, 54], [48, 68], [48, 54]], stay: [9, 18] },
    { id: 'rounds', stops: [[46, 19], [40, 18], [28, 18], [40, 18], [56, 21], [54, 8], [48, 30], [47, 35], [40, 27]], stay: [12, 22] },
  ] as readonly { id: EntryPostId; stops: Stops; stay: readonly [number, number] }[],
  gap: 2,
  /** Часовой на вышке: deck — не дальше стольких px от своей точки он на площадке; после выстрела ещё hold с вниз не идёт. */
  tower: { deck: 16, hold: 12 },
  /** Офицер на обходе: спрашивает ближайший пост (не дальше reach px), тот отвечает через reply с. */
  report: { reach: 130, reply: 1.6 },
  lines: {
    ask: ['Обстановка?', 'Как на посту?', 'Докладывайте.', 'Не спим?', 'По списку кто сегодня?'],
    tell: ['На посту без происшествий.', 'Тихо. Автобуса не было.', 'Всё чисто, господин офицер.', 'Стоим, смотрим.', 'Двоих вернули, остальных пропустили.'],
  },
} as const;

/** Рисунок КПП (world/EntryView.ts), px мира. */
export const ENTRY_LOOK = {
  line: '#17130f',
  shade: 'rgba(0,0,0,0.28)',
  paint: 'rgba(236,226,190,0.6)',
  stop: 'rgba(240,234,214,0.85)',
  hazard: '#c9a23c',
  steel: ['#8d979c', '#b9c2c6', '#5a646b'],
  boom: ['#bf3b30', '#e9e3d3'],
  /** Вышка: площадка, борт, крыша, опоры; прожектор водит пятном света: r — радиус, dist и swing — как далеко и как широко, rate — рад/с. */
  tower: {
    deck: '#76684a', seam: 'rgba(30,22,12,0.5)', rail: ['#6f8290', '#4c5a66', '#39454f'], roof: ['#7f8b90', '#69757a', '#525d62'], leg: ['#5b666e', '#3b444a'],
    lamp: '#ffe9a6', beam: { r: 92, dist: 150, swing: 110, rate: 0.22, color: [255, 240, 205] as const, power: 0.95 },
  },
  bus: { side: '#8a9596', top: '#a2adac', dark: '#6c7778', glass: '#9fc0c8', text: 'ПО НАРЯДУ' },
  truck: { side: '#4d5a45', dark: '#3c4836', tent: ['#6f6a4c', '#565238', '#8a8461'] },
  tunnel: { face: '#6d747a', top: '#8b939a', dark: '#0b0a09' },
  /** Прожекторные мачты: клетки чертежа; свет в темноте. */
  lamps: [[11, 19], [31, 28], [10, 9.9], [38, 10.2], [43.4, 25], [61, 26], [53.4, 36]] as Stops,
  lampLight: { r: 140, color: [235, 240, 255] as const, power: 0.85, ahead: 2.4 },
  trestles: [[37.7, 28.7], [39.3, 28.7], [40.9, 28.7]] as Stops,
  hedgehogs: [[1.5, 26.5], [1.5, 6.5]] as Stops,
  wire: [10.2, 11.8, 7.6] as const,
  signs: [
    { text: 'СТОЙ! ГЛУШИ МОТОР', at: [26, 2.6], legs: 8 }, { text: 'ВЪЕЗД ТОЛЬКО ПО НАПРАВЛЕНИЯМ', at: [19.5, 19.4], legs: 7 }, { text: 'СТОЙ! ПАСПОРТ', at: [51.9, 35.3], legs: 0 },
  ] as readonly { text: string; at: readonly [number, number]; legs: number }[],
} as const;
