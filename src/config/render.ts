import type { WeaponClass } from './items';
/**
 * Мостовая полосы достатка (RENDER.street.bands): тон тротуара (walk) и шаг его плит (slab px, 0 — грунт без плит),
 * есть ли бордюр, через сколько тайлов решётка ливнёвки (0 — нет), доли тайлов с заплатой, трещиной, лужей, мусором,
 * листвой и сорняками у стен.
 */
export interface StreetBand {
  walk: { h: number; s: number; l: number; noise: number };
  slab: number;
  joint: string;
  curb: boolean;
  drainEvery: number;
  patch: number;
  crack: number;
  puddle: number;
  litter: number;
  leaves: number;
  weed: number;
}

/** Палитра отрисовки мира. Тёмная, холодная гамма Верхнеречье. */
export const RENDER = {
  background: '#0b0806',
  tiles: {
    /**
     * Крыши: hue/sat/light — у каждого дома оттенок в этих пределах. Гамма сдержанная — серый
     * шифер с лёгкой разницей между домами, без пёстрых «ячеек».
     */
    roof: { hues: [208, 214, 220, 30] as readonly number[], sat: [3, 8] as const, light: [21, 26] as const },
    /** Скаты крыши дома: светлый (к свету) и тёмный, конёк — светлее и с линией. */
    roofSlope: { light: 4, dark: -5, ridge: 7 },
    roofRidge: 'rgba(255,240,220,0.18)',
    /** Карниз у края крыши (тень под свесом) и швы между соседними домами. */
    roofEdge: 'rgba(0,0,0,0.35)',
    roofSeam: 'rgba(0,0,0,0.32)',
    /** Черепица/шифер — штрихи вдоль ската. */
    roofTile: 'rgba(0,0,0,0.12)',
    chimney: '#3a3431',
    chimneyTop: '#1d1917',
    /** Стены жилых домов (вокруг комнаты): штукатурка и контур. */
    houseWall: { h: 32, s: 12, l: 46, noise: 2 },
    houseWallLine: 'rgba(0,0,0,0.45)',
    metal: '#1a2735',
    metalLine: 'rgba(90,150,210,0.22)',
    floor: { h: 38, s: 6, l: 28, noise: 2.4 },
    street: { h: 210, s: 5, l: 32, noise: 1.2 },
    streetMark: 'rgba(200,190,140,0.18)',
    plaza: { h: 40, s: 8, l: 38, noise: 1.8 },
    /**
     * Площадь — каменные плиты в перевязку (MapRenderer.paint): плита slab тайлов вдоль, ряды со сдвигом на полплиты; шов
     * plazaLine — тонкий, не сеткой по каждому тайлу; на части плит — потёртость worn (каждая wornEvery-я).
     */
    plazaLine: 'rgba(0,0,0,0.14)',
    plazaSlab: { slab: 2, worn: 'rgba(255,240,220,0.05)', wornEvery: 5 },
    interior: { h: 28, s: 18, l: 25, noise: 1.5 },
    interiorLine: 'rgba(0,0,0,0.25)',
    /** Пол жилых комнат — доска (как в RimWorld), казённых помещений — серая плитка. */
    woodFloor: { h: 30, s: 34, l: 30, noise: 1 },
    woodFloorLine: 'rgba(40,22,8,0.45)',
    woodFloorKnot: 'rgba(40,22,8,0.35)',
    tileFloor: { h: 210, s: 4, l: 38, noise: 1.2 },
    tileFloorLine: 'rgba(0,0,0,0.28)',
    tileFloorCrack: 'rgba(0,0,0,0.22)',
    /**
     * Полы по назначению комнаты (POI room, generator/interiors.ts; MapRenderer.floorOf): шахматка кухни, кафе и
     * булочной, белая плитка санузла и аптеки, паркет «ёлочкой» (Верхний город, салон), бетон подсобки и хозтоваров,
     * щелястые доски Слободы. roomFloor — пол по назначению, district — замена по полосе достатка, shopFloor — зал лавки.
     */
    checkerFloor: [{ h: 36, s: 9, l: 56, noise: 1 }, { h: 30, s: 8, l: 36, noise: 1 }] as const,
    whiteFloor: { h: 200, s: 6, l: 66, noise: 1 },
    whiteFloorLine: 'rgba(60,70,80,0.3)',
    parquet: { h: 30, s: 44, l: 34, noise: 1 },
    parquetLine: 'rgba(50,25,8,0.5)',
    concreteFloor: { h: 40, s: 4, l: 36, noise: 2.5 },
    concreteSeam: 'rgba(0,0,0,0.22)',
    planks: { h: 26, s: 24, l: 23, noise: 2.5 },
    planksGap: 'rgba(12,6,2,0.65)',
    roomFloor: {
      hall: 'wood', corridor: 'planks', kitchen: 'checker', bath: 'white', living: 'wood', bedroom: 'wood', studio: 'wood',
      room: 'planks', lobby: 'tile', study: 'wood', storage: 'planks', backroom: 'concrete', cafe: 'checker', cafe_kitchen: 'white', bar: 'planks',
    } as Record<string, string>,
    districtFloor: { slum: { wood: 'planks', checker: 'planks' }, upper: { wood: 'parquet' } } as Record<string, Record<string, string>>,
    shopFloor: { cwu: 'tile', tobacco: 'wood', pharmacy: 'white', bakery: 'checker', hardware: 'concrete', tailor: 'parquet', tailor_up: 'parquet' } as Record<string, string>,
    courtyard: { h: 75, s: 12, l: 24, noise: 2.5 },
    arch: { h: 35, s: 6, l: 24, noise: 1.5 },
    /** Проезд под аркой: полумрак, тень у стен, плиты, каменный порог у выездов. */
    archRoof: 'rgba(0,0,0,0.16)', archWall: 'rgba(0,0,0,0.34)', archJoint: 'rgba(0,0,0,0.2)', archStone: 'rgba(206,194,170,0.42)',
    door: '#5b3d20',
    doorFrame: '#2a1b0e',
    doorOpen: '#1c1a17',
    doorLocked: 'rgba(210,60,50,0.85)',
    gate: '#2c3a47',
    gateStripe: 'rgba(230,190,60,0.35)',
    bunker: { h: 200, s: 4, l: 30, noise: 1 },
    bunkerLine: 'rgba(0,0,0,0.28)',
    waste: { h: 45, s: 16, l: 22, noise: 3 },
    /** Сад особняка и живая изгородь. */
    garden: { h: 100, s: 22, l: 22, noise: 2.2 },
    gardenBlade: 'rgba(140,190,110,0.35)',
    hedge: { h: 115, s: 30, l: 17, noise: 2 },
    hedgeLeaf: 'rgba(120,170,90,0.4)',
    hedgeShade: 'rgba(0,0,0,0.35)',
    barrier: '#6d6f6c',
    barrierTop: 'rgba(255,255,255,0.18)',
    barrierEdge: 'rgba(0,0,0,0.55)',
    /** Канализация: мокрый бетон, сток, кирпичная кладка. */
    sewer: { h: 90, s: 7, l: 17, noise: 1.6 },
    sewerLine: 'rgba(0,0,0,0.3)',
    sewerWater: { h: 150, s: 28, l: 13, noise: 1.2 },
    sewerFlow: 'rgba(140,200,160,0.12)',
    sewerWall: { h: 20, s: 12, l: 9, noise: 1.5 },
    sewerBrick: 'rgba(0,0,0,0.35)',
    sewerWallEdge: 'rgba(160,150,120,0.16)',
    /** Скалы пустоши вокруг города. */
    rock: { h: 32, s: 14, l: 14, noise: 3 },
    rockCrack: 'rgba(0,0,0,0.35)',
    /**
     * Горы долины (world/relief.ts): уступ — тайлов до подножия, делённое на step (шум ±wobble с ячейкой
     * wobbleCell — террасы не по линейке), в полосах хребтов ещё + ridgeLift на ряд к краю карты, не выше
     * maxLevel (предгорья запада — не выше footMax). Каждый уступ светлее на light и чуть холоднее
     * (hueShift), с snowLevel — снег на гребне (пятнами: где шум с ячейкой snowCell ниже snowGap — камень). Свет с северо-запада: где ниже сосед с юга или востока — тень
     * обрыва (cliff, толщина cliffSize px), с севера или запада — светлая кромка (rim); у подножия — осыпь (scree).
     */
    ridge: {
      step: 2.2, wobble: 3.2, wobbleCell: 9, maxLevel: 8, footMax: 4, ridgeLift: 0.7, light: 2.8, hueShift: -1.5, satShift: -1.1, snowLevel: 7, snowCell: 5, snowGap: 0.38,
      snow: { h: 214, s: 9, l: 66, noise: 3 },
      cliff: 'rgba(0,0,0,0.45)', cliffSize: 4, rim: 'rgba(255,236,210,0.14)', scree: 'rgba(170,150,120,0.22)',
    },
    /**
     * Траншея (позиционные КПП): вырытый канал — тёмная земля с дощатым настилом; кромка с бруствером из
     * мешков там, где рядом не траншея. Пропасть — чёрная трещина с осыпающейся кромкой.
     */
    trench: { h: 30, s: 22, l: 14, noise: 2 },
    trenchPlank: 'rgba(120,90,55,0.35)',
    trenchBag: '#8a7a55',
    trenchBagDark: 'rgba(0,0,0,0.4)',
    trenchBagLight: 'rgba(255,240,200,0.25)',
    chasm: { h: 20, s: 10, l: 4, noise: 1 },
    chasmCrack: 'rgba(60,45,35,0.55)',
    chasmRim: 'rgba(150,130,100,0.45)',
    /** ГЭС: вода (рябь — блики, у берега — светлая кромка), бетон откосов плотины (швы плит, тень к воде). */
    water: { h: 200, s: 32, l: 26, noise: 1.2 },
    /** Мелководье — вода ближе 2 тайлов к берегу, пирсу или набережной. */
    waterShallow: { h: 192, s: 28, l: 34, noise: 1.2 },
    /** Галечный берег: песок с камешками. */
    shore: { h: 42, s: 22, l: 60, noise: 2.2 },
    shorePebble: 'rgba(90,82,70,0.35)',
    waterRipple: 'rgba(170,205,220,0.22)',
    waterShore: 'rgba(200,215,210,0.35)',
    dam: { h: 40, s: 6, l: 56, noise: 1 },
    damSeam: 'rgba(60,58,52,0.35)',
    damShade: 'rgba(30,40,45,0.35)',
    /**
     * Передовой блиндаж повстанцев (полоса пустоши перед КПП): сруб — бревно к бревну со швами, светлым
     * бликом и торцами на краях; пол — доски со стыками вразбежку; в проёме по бокам — мешки с песком.
     */
    dugoutWall: { h: 27, s: 36, l: 19, noise: 2.5 },
    dugoutSeam: 'rgba(0,0,0,0.4)',
    dugoutLight: 'rgba(235,195,135,0.2)',
    dugoutEnd: 'rgba(225,190,135,0.38)',
    dugoutFloor: { h: 30, s: 24, l: 25, noise: 1.6 },
    dugoutPlank: 'rgba(0,0,0,0.3)',
    dugoutBag: '#8a7a55',
    dugoutBagShade: 'rgba(0,0,0,0.4)',
    /** Руины (стены в зонах КПП вне бункеров): выщербленная кирпичная кладка без крыши. */
    ruinWall: { h: 18, s: 14, l: 21, noise: 3 },
    ruinBrick: 'rgba(0,0,0,0.3)',
    ruinEdge: 'rgba(200,170,130,0.22)',
    speckle: 'rgba(0,0,0,0.18)',
    /** Контактная тень на земле и полу у подножия стен (со всех сторон; тени от солнца — LIGHTING.sun). */
    shadow: 'rgba(0,0,0,0.22)',
    shadowSize: 2.5,
  },
  /**
   * Улица старого города (дома вдоль проспектов, лавки, ларьки — POI facade/kiosk/planter). У дома —
   * свой цвет штукатурки из plaster (приглушённые пастели старой Европы), контур и цоколь по фасаду (окна и
   * витрины — RENDER.windows), у лавок — маркиза над входом (полосы awning, глубина awningDepth тайла над
   * улицей) с вывеской; прилавки и столы — дерево. Проспект вымощен брусчаткой (cobble: камни cobbleW × cobbleH
   * px со швами).
   */
  facade: {
    plaster: [
      { h: 38, s: 40, l: 62 }, { h: 14, s: 32, l: 60 }, { h: 95, s: 16, l: 56 }, { h: 205, s: 20, l: 60 },
      { h: 48, s: 30, l: 72 }, { h: 22, s: 42, l: 50 }, { h: 350, s: 22, l: 58 }, { h: 170, s: 14, l: 54 },
    ] as readonly { h: number; s: number; l: number }[],
    noise: 1.5,
    line: 'rgba(40,28,20,0.6)',
    plinth: 'rgba(40,30,24,0.45)',
    awning: [['#8a2f2a', '#e8dcc8'], ['#2f5d4a', '#e8dcc8'], ['#2c4a78', '#e8dcc8'], ['#7a5a26', '#efe2c4']] as readonly (readonly [string, string])[],
    awningDepth: 0.7,
    /** Маркиза лавки с входом сбоку (восток, запад) — не длиннее стольких тайлов, вокруг двери. */
    awningSide: 7,
    awningShade: 'rgba(0,0,0,0.25)',
    sign: '#f3ead6',
    signShadow: 'rgba(0,0,0,0.55)',
    /** Вывески — пиксельным шрифтом (world/pixelFont.ts): пиксель шрифта — кегль / signPixel px экрана. */
    signPixel: 6.5,
    wood: '#7a5634',
    woodTop: '#9a7048',
    woodEdge: 'rgba(30,18,8,0.55)',
    /**
     * Ларёк (world/streetSprites.ts, пиксель-арт в px мира): крыша сверху (скаты-доски, труба), передняя стенка высотой
     * wall px (вид ¾) — с окошком, товаром и прилавком, если окошко на юг; маркиза полосами по стороне окошка и
     * табличка с пиксельной надписью на крыше. Маркиза и товар — по виду ларька.
     */
    kiosk: {
      body: '#3d6b52', roof: '#29493a', window: '#e9d9a8', sign: '#f3ead6',
      wall: 12, roofLight: '#3b604c', roofDark: '#1f382c', outline: '#121c17', plank: 'rgba(0,0,0,0.2)', wallLight: 'rgba(255,255,255,0.1)',
      inside: '#2a221a', counter: '#8a6440', counterLight: '#b08456', plate: '#1a3328', poster: '#d6ccb4', posterInk: '#8e2b2b', pipe: '#3a3f44',
      awning: {
        water: ['#2c5a8a', '#e8e2d2'], flowers: ['#8a2f4a', '#efe4d4'], press: ['#7a6526', '#efe6cc'], smokes: ['#8a3a2a', '#efe2cc'],
      } as Record<string, readonly [string, string]>,
      goods: {
        water: ['#4f86b0', '#9cc4dc', '#e8eef2'], flowers: ['#d8594a', '#e8c14a', '#d98ab8', '#f2efe6', '#4f7a3a'],
        press: ['#e8e2d0', '#9a968c', '#c9c2ae'], smokes: ['#c8382a', '#e8e2d0', '#2c4a78', '#d8b030'],
      } as Record<string, readonly string[]>,
    },
    /** Фонтан и трибуна площади (MapRenderer.overlays; вода, струя и рябь — world/StreetProps, каждый кадр). */
    landmark: {
      stone: '#8f877b', rim: '#b4aa98', water: '#3f6f86', waterLight: '#5f93a8', jet: '#d8eef4',
      stoneDark: '#635c52', stoneLight: '#cfc6b4', joint: 'rgba(40,34,28,0.4)', waterDark: '#2a5164', basinShadow: 'rgba(0,0,0,0.24)',
      ripple: 'rgba(225,242,250,0.55)', sparkle: '#f2fbff', drop: 'rgba(214,236,246,0.9)',
      edge: '#3a2c22', deck: '#7a5a3c', banner: '#8e2b2b', pole: '#2b2b2b', lectern: '#4a3626', text: '#f2e3c4',
      // ГЭС: турбина (кожух, обод, огонёк), трансформатор (корпус, рёбра, изоляторы).
      turbine: '#5d6a70', turbineRim: '#2e3539', signal: '#e05040', transformer: '#6b7560', rib: '#404838', insulator: '#c8c2b0',
      // Порт: контейнеры (по id — цвет), кран (опора, кабина, стрела над водой, трос), кнехты набережной.
      containers: ['#8c3b2e', '#2f5d7c', '#4f6b3a', '#8a6d2a'], containerRib: 'rgba(0,0,0,0.28)', containerEdge: '#1f1a16',
      crane: '#c9a227', craneDark: '#5a4a1a', cable: '#1d1d1d', bollard: '#2a2a2a', quayEdge: '#d8c25a',
      // Блок-пост на стене Верхнего города: стоп-линии и надписи, полосатый нос островка, перила, стол досмотра (чемодан,
      // бумаги), окно поста, пирамида со стволами, стол с рацией, койки, мешки огневой точки.
      stopLine: '#e8e4d8', hazard: '#d8b030', hazardDark: '#222222', concrete: '#8a8a84', rail: '#2e3236', railLight: '#6c737a',
      table: '#5b4a3a', tableTop: '#7a6450', suitcase: '#3d2f24', suitcaseLid: '#6b4c32', papers: '#e8e2d0', stamp: '#a83a30',
      glass: 'rgba(150,200,225,0.6)', glint: 'rgba(235,248,255,0.75)', floor: '#6f6d68', rack: '#3a3328', gun: '#1f2124',
      desk: '#4d4034', radio: '#2b3a2e', radioLed: '#7fe07f', bunk: '#4a5a48', blanket: '#6c7a5c', pillow: '#d8d2c0',
      sand: '#b8a27a', sandDark: '#8d7a56', sandEdge: '#6e5f43',
    },
    planter: { rim: '#8c8378', soil: '#4a3a2a', leaf: '#4f7a3a', leafDark: '#355a28', flowers: ['#d8594a', '#e8c14a', '#d98ab8', '#f2efe6'] as readonly string[] },
    cobble: { h: 30, s: 9, l: 38, noise: 2.5, joint: 'rgba(0,0,0,0.28)', w: 8, h2: 6 },
  },
  /**
   * Мостовая улиц и переулков (world/streetDetail.ts; запекается в куски карты): тротуар вдоль стен домов — полоса depth
   * px мира (на проспекте — avenueDepth) с плитами по slab px, бордюр (светлый камень, тень на дорогу, тёмный
   * водосток вдоль него) и решётки ливнёвки раз в drainEvery тайлов. На дороге — заплаты асфальта, трещины, лужи
   * (вода с отблеском неба), мусор, палая листва; у стен в Слободе и старом городе — сорняки. Доли — шанс на тайл, у
   * каждой полосы достатка (bands) — свои: Верхний город опрятный, Слобода — грунт вместо тротуара, сор и лужи.
   * Переулки (FLOOR в жилых и промышленных зонах) — без тротуара, но с той же россыпью (alley — множитель), проспект
   * чище (avenue — множитель).
   */
  street: {
    depth: 6,
    avenueDepth: 10,
    curb: { stone: 'rgba(232,226,212,0.5)', shade: 'rgba(0,0,0,0.3)', gutter: 'rgba(16,18,22,0.14)', gutterW: 2 },
    drain: { w: 7, h: 3, frame: 'rgba(20,20,22,0.8)', bar: 'rgba(110,110,105,0.55)' },
    patch: { color: 'rgba(0,0,0,0.09)', edge: 'rgba(255,255,255,0.05)' },
    crack: 'rgba(0,0,0,0.32)',
    puddle: { water: 'rgba(52,70,90,0.42)', sky: 'rgba(190,210,228,0.32)', rim: 'rgba(0,0,0,0.14)' },
    litter: ['rgba(214,208,192,0.7)', 'rgba(186,176,150,0.7)', '#3f6b3c', '#6f7276', '#b8a26e'] as readonly string[],
    leaves: ['#a8642a', '#c08a3a', '#7a4a22', '#8a6a2a'] as readonly string[],
    weed: ['#4a6a30', '#5f8238', '#38522a'] as readonly string[],
    /** Плиты тротуара проспекта (поверх брусчатки) — тон. */
    avenueWalk: { h: 34, s: 7, l: 46, noise: 1.6 },
    alley: 0.7,
    /** Проспект метут: россыпь на брусчатке — эта доля от шансов полосы. */
    avenue: 0.3,
    bands: {
      upper: { walk: { h: 36, s: 5, l: 56, noise: 1 }, slab: 8, joint: 'rgba(0,0,0,0.13)', curb: true, drainEvery: 6, patch: 0.02, crack: 0.03, puddle: 0.01, litter: 0.01, leaves: 0.1, weed: 0 },
      old: { walk: { h: 30, s: 9, l: 44, noise: 2 }, slab: 6, joint: 'rgba(0,0,0,0.2)', curb: true, drainEvery: 9, patch: 0.06, crack: 0.09, puddle: 0.03, litter: 0.05, leaves: 0.05, weed: 0.05 },
      slum: { walk: { h: 32, s: 22, l: 27, noise: 3 }, slab: 0, joint: 'rgba(0,0,0,0.2)', curb: false, drainEvery: 0, patch: 0.1, crack: 0.16, puddle: 0.07, litter: 0.15, leaves: 0.02, weed: 0.24 },
    } as Record<'upper' | 'old' | 'slum', StreetBand>,
  },
  /**
   * Окна (world/windows.ts — где, world/WindowRenderer.ts — рисунок): на стене между комнатой и улицей (переулок, двор,
   * сад, площадь), не у угла и не у двери; только у домов, лавок и казённых зданий из zones. Вид — по полосе
   * достатка: Слобода — маленькие в тёмной деревянной раме, ставни, заколоченные и битые; Старый город — светлая рама,
   * каменный подоконник, шторы, ящики с цветами; Верхний город — широкие парные (два тайла) с переплётом. Лавки и кафе
   * на улицу — витрины, столовая и штаб ТС — казённые в металлической раме.
   * Размеры — px мира поперёк тайла (16): span — проём вдоль стены [от, до], glass — стекло поперёк стены [от внешней
   * грани, до]; every — шаг окон по стене (тайлов), pair — окно на два тайла; looks — доли видов окна (по весу);
   * lit — доля комнат, где ночью горит свет; sill — подоконник снаружи (null — нет).
   */
  windows: {
    zones: ['residential', 'shop', 'canteen', 'cwu_hq'] as readonly string[],
    style: {
      slum: {
        span: [3.5, 12.5], glass: [5.5, 10.5], every: 3, pair: false, frame: '#5b4230', pane: '#7f9aa3', sill: null,
        looks: { plain: 0.4, shutters: 0.25, closed: 0.1, boarded: 0.15, broken: 0.1 }, lit: 0.5,
      },
      old: {
        span: [2.5, 13.5], glass: [5, 11], every: 2, pair: false, frame: '#e6dcc6', pane: '#9dbccb', sill: '#a9a294',
        looks: { curtains: 0.55, plain: 0.25, flowers: 0.15, closed: 0.05 }, lit: 0.65,
      },
      upper: {
        span: [2.5, 13.5], glass: [5, 11], every: 3, pair: true, frame: '#f3efe4', pane: '#a6c6d6', sill: '#cfc7b6',
        looks: { curtains: 0.6, flowers: 0.3, plain: 0.1 }, lit: 0.75,
      },
      shop: {
        span: [1, 15], glass: [4, 12], every: 1, pair: false, frame: '#2e2b28', pane: '#4a6676', sill: null,
        looks: { plain: 1 }, lit: 1,
      },
      civic: {
        span: [2, 14], glass: [5, 11], every: 2, pair: false, frame: '#59626b', pane: '#93b0bf', sill: '#7d8389',
        looks: { plain: 1 }, lit: 0.85,
      },
    },
    /** Откосы проёма (тень в толще стены), блик на стекле, переплёт. */
    reveal: 'rgba(0,0,0,0.26)',
    glint: 'rgba(240,248,255,0.6)',
    curtains: ['#9a3d3d', '#3e6e58', '#c4a55c', '#56598c', '#b06a88', '#dcd0b6', '#7a5235'] as readonly string[],
    curtainFold: 'rgba(0,0,0,0.28)',
    shutters: ['#4e6a48', '#55788a', '#6a4a30', '#7b3b2c', '#857e6c', '#3e4f6a'] as readonly string[],
    shutterEdge: 'rgba(0,0,0,0.45)',
    box: '#8b5234',
    boxEdge: 'rgba(0,0,0,0.4)',
    leaf: '#4f7a3a',
    leafDark: '#355a28',
    flowers: ['#d8594a', '#e8c14a', '#d98ab8', '#f2efe6', '#e07a3a'] as readonly string[],
    plank: '#7c5c3c',
    plankSeam: 'rgba(30,18,8,0.55)',
    nail: '#2a2622',
    broken: '#1e2428',
    shard: 'rgba(215,232,242,0.8)',
    /** Витрина: товар за стеклом (цветные пятна у внутренней грани). */
    goods: ['#c9a25a', '#8c3b2e', '#4f6b3a', '#d8d0bc', '#5a6f8c'] as readonly string[],
    /** Меньше этого (px экрана на тайл) — окно одной полосой стекла, без мелочей. */
    detailMin: 9,
  },
  entity: {
    /** Таблички над людьми — config/plates.ts. */
    playerRing: 'rgba(255,211,107,0.85)',
    speechFont: '500 11px "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    speechBg: 'rgba(12,14,16,0.82)',
    speechText: '#f1eee4',
    /**
     * Облачко реплики: длиннее maxWidth px — перенос, не больше maxLines строк (лишнее — «…»), строка lineH px,
     * поля pad px, хвостик tail px. Рация (radio — юнит говорит в рацию): тёмно-зелёное, рамка и значок
     * рации; Надзор из рации (dispatch): тёмно-синее, сверху бирка tag.
     */
    bubble: {
      maxWidth: 240, maxLines: 3, lineH: 13, pad: 4, tail: 4,
      radio: { bg: 'rgba(14,32,26,0.9)', text: '#c9f3d6', rim: '#5fbf8a', icon: '#8fe0b0' },
      dispatch: { bg: 'rgba(14,24,40,0.92)', text: '#c4dcff', rim: '#6aa0e8', icon: '#9cc4ff', tag: 'НАДЗОР', tagFont: '700 8px "Segoe UI", Roboto, Arial, sans-serif', tagBg: '#2c5ea8', tagText: '#e8f0ff' },
      /** Реплики рации важнее обычных: место в раскладке раньше (очки важности). */
      radioScore: 4000,
    },
    terminal: '#ffd36b',
    /** Терминал кодов тревоги в кабинете Коменданта: корпус, рамка, экран по коду. */
    codeTerminal: { case: '#1b2530', rim: '#4f5d6f', screen: { green: '#4fd08a', yellow: '#ffd36b', red: '#ff5b4a' } },
    stun: 'rgba(150,210,255,0.9)',
    /**
     * Тяжелораненый (как лежит — config/ragdoll.ts, лужа — config/gore.ts): кольцо — сколько осталось (радиус ring px мира); присевший ниже ростом (CROUCH.squash).
     */
    downed: { ring: 'rgba(255,90,70,0.9)', ringBack: 'rgba(0,0,0,0.45)', ringR: 15 },
  },
  /**
   * Экран игрока: под огнём — тёмные края (alpha × подавление; inner — доля, где затемнение
   * начинается), тяжело ранен — красные края и надпись по центру.
   */
  suppressVignette: { inner: 0.18, color: '8,8,10', alpha: 0.85 },
  /** Ослеплён светошумовой (Character.flashUntil): белый экран, тает к концу. */
  flashScreen: '#f4f6f2',
  downedScreen: { inner: 0.1, color: '70,0,0', alpha: 0.75, font: '700 22px "Segoe UI", Roboto, Arial, sans-serif', hintFont: '500 13px "Segoe UI", Roboto, Arial, sans-serif', text: '#ffb3a6', hint: 'rgba(255,230,220,0.85)' },
  effects: {
    /** Люк в городе (крышка) и в канализации (лестница, свет сверху). */
    hatchCover: '#2b2e30',
    hatchRim: 'rgba(170,175,180,0.55)',
    hatchLadder: 'rgba(190,170,120,0.8)',
    hatchLight: 'rgba(255,240,190,0.10)',
    /** Узел Протектората (терминал): цел — голубой огонёк, саботирован — искры. */
    node: '#1c2733',
    nodeLight: 'rgba(110,190,255,0.95)',
    nodeDead: 'rgba(60,60,60,0.95)',
    nodeSpark: 'rgba(255,170,60,0.95)',
    cache: '#3d4a2c',
    queueMark: 'rgba(255,211,107,0.35)',
    fusebox: '#4a5058',
    brokenA: '#ff6a3a',
    brokenB: '#ffd36b',
    progress: '#8fd6b0',
    /** Шкала действия — на столько px мира ниже середины игрока (под полоской сил). */
    progressY: 26,
    progressZone: '#ffd36b',
    loot: '#ffd36b',
    tracerCombine: 'rgba(140,200,255,0.95)',
    tracerRebel: 'rgba(255,190,90,0.95)',
    flash: 'rgba(255,240,180,0.9)',
    spark: 'rgba(255,230,160,0.9)',
    /** Мебель: кровать (рама, одеяло, подушка), стол со стульями, стол канцелярии, шкаф OTA. */
    /** Деревья в садах особняков (обстановка комнат — config/furniture.ts). */
    /**
     * Дерево (world/StreetProps, пиксель-арт): тень на земле, ствол trunkH px, крона — комья листвы от тёмных к светлым
     * (tree[0..4]: контур, тень, середина, свет, блик); крона качается на ветру на sway px с периодом swaySpeed (рад/с).
     */
    furniture: {
      tree: ['#1c2e1c', '#2f4a2a', '#3f6236', '#577a42', '#7a9a52'] as readonly string[], treeShade: 'rgba(0,0,0,0.3)',
      trunk: '#5a4330', trunkDark: '#33261b', trunkH: 10, sway: 1.1, swaySpeed: 0.9,
    },
    /**
     * Фонарь на проспекте (вид ¾, world/StreetProps): столб высотой height px над землёй с цоколем, фонарь-коробка со
     * стёклами (днём — glassDay, ночью светятся glassLit с ярким ядром), пятно света на земле — спрайтом. lift — высота
     * середины стекла над землёй (там ореол, world/Lighting).
     */
    lamp: {
      post: '#26292e', arm: '#3a3e45', head: '#f3ecc9', rim: '#15171a', glow: '255,232,170', glowRadius: 72, glowAlpha: 0.3,
      height: 34, lift: 30, postLight: '#4d535c', cap: '#16181b', glassDay: '#8fa3ad', glassLit: '#ffd98e', glassCore: '#fff6dc', foot: 'rgba(0,0,0,0.28)',
    },
    /** Доска объявлений на стене и дымок курящего. */
    board: { frame: '#3b2f25', paper: '#d9d3c2' },
    /** Клетка для партизан в кабинете Коменданта: рама, прутья (шаг px мира), вскрытая — дверца настежь. */
    /** Оцепление места преступления: лента (жёлтая с чёрными полосами, толщина и шаг px мира), конусы. */
    /** Растяжка: граната (осколочная / зажигательная), проволока, мигающий огонёк взведённой. */
    mine: { frag: '#4a5238', fire: '#7a2a1c', rim: '#15171a', wire: 'rgba(210,210,200,0.7)', wireLen: 18, light: '#ff3b2e', r: 4.2 },
    /**
     * Доски козел оцепления (world/cordonSprites.ts; пиксель-арт, px мира): длина, высота, толщина верхней доски (нижняя уже на 2), ширина
     * косой полосы; цвета — лицо, светлая кромка, тень. Лента, конусы и прочее — CORDON_LOOK (config/cordon.ts).
     */
    scene: {
      barrier: {
        len: 26, height: 16, plank: 5, stripe: 5,
        red: '#cf3a2b', redLight: '#ee6a55', redDark: '#8f2419', white: '#ece8dc', whiteLight: '#ffffff', whiteDark: '#b3ad9d',
        leg: '#6f6a62', legLight: '#9a948a', legShade: 'rgba(20,16,12,0.45)', outline: '#1c1712', shadow: 'rgba(0,0,0,0.26)',
      },
    },
    /** Мешок для тела (px мира): капсула, блик, молния, ручки, бирка, кровь, лужа, тень. */
    bag: {
      w: 34, h: 14, body: '#1d1f22', outline: '#0c0d0e', shine: 'rgba(255,255,255,0.09)', bump: 'rgba(255,255,255,0.05)',
      handle: '#3a3d42', zipTape: '#2c2f33', zip: '#8c8f94', pull: '#b8bdc2', tag: '#e8e2c8', tagInk: '#555048',
      blood: 'rgba(120,10,10,0.85)', bloodShine: 'rgba(255,120,120,0.35)', pool: 'rgba(90,6,6,0.75)', shadow: 'rgba(0,0,0,0.35)',
    },
    /** Планшет медика (px мира): доска, бумага, зажим, строки. */
    notepad: { w: 6, h: 8, board: '#8a6238', paper: '#f6f2e6', clip: '#b8bdc2', ink: 'rgba(40,50,90,0.8)', outline: '#1c1712' },
    /** Решётки камер тюрьмы: рама, прутья, тень проёма; шаг прутьев (px мира). */
    cage: { frame: '#2c2f33', bar: '#5b6068', floor: 'rgba(20,22,26,0.35)', step: 5 },
    smoke: { ember: ['#ff9a3a', '#c9542a'] as readonly string[], puff: 'rgba(200,200,200,0.5)' },
    /** Скамейка: доски, спинка у стены, ножки. */
    bench: { wood: '#7a5a3a', dark: '#4e3924', leg: '#2a2b2e', length: 46, depth: 9 },
    /** Бочка с огнём (уличная жизнь): корпус, обод, ржавчина, пламя, отсвет (radius px мира). */
    barrel: { body: '#3b3a36', rim: '#6d6a60', rust: '#6b3f22', fire: ['#ffd36b', '#ff8a2a', '#e04a1a'], glow: '255,140,50', glowRadius: 70, r: 7 },
    /** Следы на земле: лужица крови, копоть взрыва, выбоина у стены (гильзы — particles.casing.shells). */
    scorch: '20,18,16',
    chip: 'rgba(200,200,190,0.55)',
    /** Граната: корпус, мигающий огонёк (цвет стороны), тень в полёте; взрыв: вспышка и дым. */
    grenade: '#39402f',
    grenadeSmoke: '#8d9296',
    grenadeFire: '#8a2a1e',
    /** Светошумовая в полёте и её вспышка (белая, без огня). */
    grenadeFlash: '#c9ced3',
    blastFlash: '255,255,250',
    grenadeLightCombine: '#6fc3ff',
    grenadeLightRebel: '#ff5a3a',
    grenadeShadow: 'rgba(0,0,0,0.35)',
    blastCore: '255,245,200',
    blastFire: '255,140,40',
    blastSmoke: '80,80,80',
    /** Тряска экрана от близкого взрыва: амплитуда, px мира. */
    shake: 7,
    /** Куча мусора (world/streetSprites heapSprite): мешки — контур, тень, цвет, блик; коробка — контур, бок, перед, верх; хлам. */
    trash: {
      bags: [['#121318', '#23262d', '#343942', '#5a636f'], ['#121713', '#22302a', '#33463b', '#566e5f'], ['#17130f', '#332a22', '#4a3e33', '#6f6050']],
      box: ['#33230f', '#7b5930', '#9c7444', '#c09762'],
      paper: ['#8a8473', '#cdc5b0'],
      can: ['#4b5257', '#a3adb2', '#b8452f'],
      glass: ['#1f3b2b', '#4a7d58', '#a9d1b0'],
      shadow: 'rgba(12,9,16,0.34)',
    },
    /** Завод: конвейер и коробки; коробка у курьера; склад будки. */
    conveyor: '#3a3f46',
    conveyorBelt: '#23262b',
    roller: '#6d747c',
    box: '#b08a52',
    /** Чемоданы приезжих. */
    luggage: ['#7a5230', '#54412f', '#6b2f2a', '#4a5a63', '#8b7347'],
    boxTape: '#e0c07a',
    stockText: '#ffd36b',
    /** Сканер Протектората: корпус, линза, пятно света на земле, вспышка «фото». */
    /** Пламя: внешнее, внутреннее, отсвет. */
    flameOuter: '#e8551c',
    flameInner: '#ffd24a',
    flameGlow: 'rgba(255,140,40,0.18)',
    scannerBody: '#5b6572',
    scannerRim: '#2c323a',
    scannerLens: '#9fe0ff',
    scannerLight: 'rgba(170,220,255,0.12)',
    /** Разметка точек D на полу тамбура КПП: у Протектората, у повстанцев, идёт капт. */
    pointCombine: 'rgba(130,180,245,0.75)',
    pointRebel: 'rgba(250,155,60,0.85)',
    pointCapture: 'rgba(255,225,120,0.85)',
    scannerFlash: 'rgba(255,255,255,0.85)',
  },
  /**
   * Конус прицела (как в Foxhole): треугольник разброса с дугой на предельной дальности.
   * Цвета — «r,g,b» (прозрачность задаётся отдельно). Заливка обрезается стенами (лучи DDA).
   */
  aim: {
    player: '255,211,107',
    combine: '120,190,255',
    rebel: '255,150,70',
    neutral: '225,225,225',
    /** Прозрачность заливки: от бедра, прицельно, у NPC. */
    fillHip: 0.05,
    fillAim: 0.15,
    fillNpc: 0.07,
    edgeHip: 0.22,
    edgeAim: 0.55,
    edgeNpc: 0.22,
    arc: 0.9,
    arcNpc: 0.45,
    /** Шаг лучей обрезки по углу, градусы, и предел лучей на конус. */
    rayStepDeg: 1.2,
    maxRays: 48,
    /** Цвет дуги при полном прицеливании и при перезарядке. */
    steady: '255,255,255',
    reload: '160,160,160',
  },
  /** Оружие в руках рисуется по моделям — config/weaponSprites.ts. */
  /**
   * Пули в полёте (EffectsRenderer.drawShots): хвост-комета длиной tail × скорость × tailMul класса (px мира на px/с),
   * сужается к хвосту; ореол — сложением (светится, ночью особенно), ядро — светлая нить у головы и пятно света на
   * ней. Толщина по классу. Цвет (r,g,b): обычная пуля — тёплый (у Протектората — холодный), снайперская — белёсая,
   * отскочившая от брони — раскалённая, болт — оранжевый. ИВЛ — сгусток энергии: голубой ореол, белая капсула,
   * мерцает (pulseBolt). Ракета — корпус и пламя. След в воздухе после пули (trail): снайперская — белёсая полоса,
   * ИВЛ — ионизированный голубой, рикошет — короткий тёплый; live — сколько держится, с.
   */
  tracers: {
    tail: 0.018,
    tailMul: { melee: 1, blade: 1, pistol: 0.8, magnum: 1, smg: 0.85, rifle: 1, pulse: 0.7, shotgun: 0.55, crossbow: 0.9, sniper: 1.7, launcher: 1 },
    width: { melee: 1, blade: 1, pistol: 1.1, magnum: 1.6, smg: 1, rifle: 1.3, pulse: 2, shotgun: 0.8, crossbow: 1.6, sniper: 1.8, launcher: 3 },
    /** Ореол: ширина у головы × width, прозрачность; пятно света на голове — радиус × width, прозрачность. */
    glowWidth: 2.4,
    glowAlpha: 0.55,
    headGlow: 3.4,
    headAlpha: 0.6,
    /** Ядро: толщина × width, длина — доля хвоста от головы. */
    coreWidth: 0.65,
    coreLen: 0.5,
    core: '#fff8e2',
    rebel: '255,184,92',
    combine: '150,206,255',
    sniper: '255,236,205',
    ricochet: '255,226,170',
    bolt: '255,120,60',
    pulse: '105,222,255',
    pulseCore: '#f0fdff',
    /** Сгусток ИВЛ: радиус ореола и длина капсулы (× width), мерцание — доля толщины. */
    pulseBolt: { glow: 4.2, capsule: 3.2, flicker: 0.35 },
    trail: {
      sniper: { live: 0.55, width: 1.1, alpha: 0.3, color: '226,232,238' },
      pulse: { live: 0.18, width: 1.4, alpha: 0.24, color: '110,220,255' },
      ricochet: { live: 0.16, width: 0.9, alpha: 0.45, color: '255,214,150' },
    },
    rocket: '#4f5a44',
    rocketFlame: '#ffb347',
    slash: 'rgba(235,240,245,0.7)',
  },
  /**
   * Частицы (world/Particles.ts; не игровая логика — своя случайность): max на экране; цвета по
   * видам; вспышка у ствола (размер по классу оружия); кровь, искры, пыль от стены; взрыв — вспышка,
   * огненные клубы, дым, осколки, искры и ударная волна (кольцо), отсвет поверх тумана.
   * Тряска экрана: от своего выстрела × shot, от попадания в себя hurt (+ урон × hurtPerDamage);
   * затухает decay в секунду. Маркер попадания у прицела — markerTime с.
   */
  particles: {
    max: 2400,
    /** Облачко крови за раной: клубов n (смертельно или в голову — lethal, урон больше heavy — ещё один). */
    bloodPuff: { n: 2, lethal: 4, heavy: 45, spread: 0.45, speed: [20, 95], life: [0.22, 0.5], size: [2.6, 5], grow: 17 },
    colors: {
      spark: '#ffd27a',
      bloodMist: '#a01818',
      smoke: '#707070',
      darkSmoke: '#3a3a3a',
      fire: '#ff8a2a',
      fireCore: '#ffe08a',
      debris: '#2a2622',
      flash: '#fff3c8',
      dust: '#a0978a',
      ember: '#ffcc55',
      energy: '#8fe8ff',
      muzzle: '#ffd98a',
      muzzleCombine: '#bfefff',
      ring: '#fff0d0',
      /** Линии удара в ближнем бою (веер чёрточек от точки попадания). */
      impact: '#fff6e4',
      /** Раскалённые искры (рикошет от брони, крупный калибр о стену) — белее обычных. */
      hotSpark: '#fffbe8',
      /** Язык пламени ИВЛ и его ядро; ядро обычной вспышки. */
      muzzlePulse: '#6fdcff',
      muzzleCore: '#fffbea',
      muzzlePulseCore: '#f2feff',
      /** Гильза в полёте (на земле — RENDER.effects.casing). */
      casing: '#e2b85a',
    },
    muzzleSize: { melee: 0, blade: 0, pistol: 5, magnum: 8, smg: 5, rifle: 7, pulse: 7, shotgun: 10, crossbow: 0, sniper: 11, launcher: 14 },
    /**
     * Вспышка у ствола по классу: язык пламени длиной size × len и полушириной size × wide (каждый выстрел — свой,
     * ± jitter доли), боковые струи дульного тормоза (jets — длина × size, 0 — нет), сколько искр летит вперёд (sparks),
     * мягкое пятно света вокруг — радиус × size (glow) и сколько держится (time, с); кольцо давления у снайперской и РПГ
     * (ring — радиус px мира). Ядро — та же фигура × core, светлее.
     */
    muzzle: {
      pistol: { len: 1.4, wide: 0.42, jets: 0, sparks: 0, glow: 2.2, time: 0.05, ring: 0 },
      magnum: { len: 1.5, wide: 0.5, jets: 0.45, sparks: 1, glow: 2.6, time: 0.06, ring: 0 },
      smg: { len: 1.5, wide: 0.4, jets: 0.4, sparks: 0, glow: 2.2, time: 0.05, ring: 0 },
      rifle: { len: 1.7, wide: 0.42, jets: 0.55, sparks: 1, glow: 2.4, time: 0.055, ring: 0 },
      pulse: { len: 1.3, wide: 0.55, jets: 0.5, sparks: 3, glow: 2.8, time: 0.07, ring: 9 },
      shotgun: { len: 1.15, wide: 0.75, jets: 0, sparks: 6, glow: 2.4, time: 0.07, ring: 0 },
      sniper: { len: 1.8, wide: 0.4, jets: 0.65, sparks: 2, glow: 2.6, time: 0.08, ring: 24 },
      launcher: { len: 1.1, wide: 0.6, jets: 0, sparks: 4, glow: 2.4, time: 0.12, ring: 30 },
    } as Partial<Record<string, { len: number; wide: number; jets: number; sparks: number; glow: number; time: number; ring: number }>>,
    muzzleJitter: 0.35,
    muzzleCoreMul: 0.5,
    /** Мягкие пятна света (сложением): вспышка выстрела, искра попадания в стену, ИВЛ — голубые (r,g,b). */
    glow: { muzzle: '255,178,80', pulse: '90,210,255', impact: '255,210,150', alpha: 0.75 },
    /**
     * Гильза вылетает из окна ствола дугой и ложится там, где остаётся лежать (декаль гильзы до того не видна): летит
     * flight с, подлетает на lift px мира, крутится spin рад/с. shells — по классу оружия: длина и толщина (px мира), цвет
     * гильзы и донца: пистолетная короткая, у снайперской длинная, у дробовика красная с латунным донцем.
     */
    casing: {
      flight: 0.3,
      lift: 7,
      spin: 26,
      shells: {
        pistol: [2.1, 1.3, '#d6b05a', '#a9822f'],
        smg: [2.2, 1.2, '#d6b05a', '#a9822f'],
        magnum: [2.8, 1.5, '#c9a24a', '#97762c'],
        rifle: [3.1, 1.3, '#d6b05a', '#a9822f'],
        sniper: [4.2, 1.7, '#d2a94e', '#977427'],
        shotgun: [3.4, 1.9, '#c23a2c', '#c9a24a'],
      } as Partial<Record<WeaponClass, readonly [number, number, string, string]>>,
    },
    /**
     * Рикошет от брони Легиона: веер раскалённых искр по ходу отскока (sparks) и россыпь обычных во все стороны
     * (scatter); звезда-блик на броне — лучи star px мира, живёт starTime с; мягкая вспышка glow px; энергощит —
     * дуга к стрелку на расстоянии тела + shield px, её раствор arc рад, живёт shieldTime; цвета (r,g,b).
     * Игроку: маркер «отскочило» (стальной), лёгкая тряска, если отскочило от него самого.
     */
    ricochet: {
      sparks: 10,
      scatter: 5,
      star: 11,
      starTime: 0.13,
      glow: 12,
      shield: 2.5,
      arc: 0.72,
      shieldTime: 0.22,
      starColor: '255,250,232',
      glowColor: '255,220,160',
      shieldColor: '120,220,255',
      shake: 1.2,
    },
    light: '255,200,120',
    shot: 0.35,
    hurt: 3,
    hurtPerDamage: 0.06,
    decay: 7,
    maxShake: 9,
    markerTime: 0.28,
    marker: 'rgba(255,255,255,0.95)',
    markerKill: 'rgba(255,70,60,0.95)',
    /** Пуля игрока отскочила от брони — маркер стальной, с кольцом. */
    markerDeflect: 'rgba(150,214,255,0.95)',
    hurtFlash: '200,20,20',
    /** Дымовая завеса: клубов на облако, их цвет. */
    smokePuffs: 16,
    smokeCloud: '185,188,190',
    /**
     * Мягкие клубы (комковатое пятно, world/glow.ts puffSprite) вместо кругов: цвет (r,g,b) по виду частицы — пыль, дым,
     * кровяная взвесь, пламя (ядро пламени — сложением). Рисуется в size × scale частицы.
     */
    puff: {
      dust: '196,184,160',
      smoke: '150,147,142',
      darkSmoke: '56,53,50',
      bloodMist: '150,22,22',
      fire: '255,132,40',
      fireCore: '255,222,140',
      scale: 1.4,
    },
    /**
     * Взрыв (осколочная, ракета, подрыв; у зажигательной — меньше и без осколков). Огненный шар — lobes клубов-пятен
     * сложением (цвет fire, ядро core): каждый растёт до ball × радиус взрыва и всплывает на rise × радиус за ballTime с;
     * под ними — непрозрачное пламя (flames клубов). Ударная волна — кольцо до wave × радиус за waveTime с: широкая
     * светлая полоса сжатого воздуха, тёмный край за ней (как преломление) и яркая кромка (waveEdge, waveShade);
     * перед ней по земле — пыль кольцом (dust штук, разлёт ~dustReach × радиус). Волна сдувает частицы, через которые
     * проходит (дым, пыль, угли, дым прежних взрывов), — сдвиг до push px мира. Игроку: тряска и толчок камеры от взрыва
     * (kick px), когда волна дошла (shockSpeed px/с, не позже shockDelay с). Обломки — chunks штук дугой (подлёт lift
     * px). Светошумовая — белая вспышка flash × радиус и волна без огня.
     */
    blast: {
      lobes: 7,
      ball: 0.55,
      rise: 0.32,
      ballTime: [0.3, 0.55] as const,
      fire: '255,128,36',
      core: '255,232,170',
      flames: 14,
      wave: 2.2,
      waveTime: 0.28,
      waveEdge: '#fff3dc',
      waveShade: '#18120c',
      dust: 48,
      dustReach: 1.45,
      push: 40,
      shockSpeed: 1400,
      shockDelay: 0.3,
      kick: 5,
      chunks: 14,
      lift: [6, 22] as const,
      flash: 1.1,
      flashColor: '235,244,255',
    },
    /**
     * Дым после взрыва, от пожара и за ракетой — рисуется до света суток (ночью тёмный, огонь его подсвечивает), под
     * туманом войны. Клубы: тёмные (darkPuffs, живут darkLife с) и светлые (puffs, life с), размер size × радиус
     * взрыва, растут на grow × радиус в секунду, но не больше maxSize × радиус (большие клубы — много заливки на
     * кадр), проявляются за fadeIn с (пока горит шар), всплывают на rise px/с и
     * уходят по ветру (COZY.smoke.wind × wind, тянет к нему pull в секунду) — редеют, тают к концу жизни (alpha,
     * darkAlpha). Воронка ещё smolder с курится тонкими струйками (каждые smolderEvery с); пламя зажигательной коптит —
     * клуб раз в fireEvery с на зону (× r / 58). Ракета — × rocketMul.
     */
    plume: {
      puffs: 10,
      darkPuffs: 6,
      life: [6, 11] as const,
      darkLife: [3, 5.5] as const,
      size: [0.14, 0.22] as const,
      grow: 0.08,
      maxSize: 0.42,
      fadeIn: 0.3,
      rise: 11,
      wind: 1.3,
      pull: 0.6,
      alpha: 0.48,
      darkAlpha: 0.62,
      smolder: 6,
      smolderEvery: 0.3,
      fireEvery: 0.22,
      color: '184,180,172',
      dark: '42,38,34',
      rocketMul: 1.35,
    },
  },
  /** Указатели на пограничные КПП у края экрана: в бою — оранжевые, мигают. */
  frontMarker: {
    font: '600 11px "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    calm: 'rgba(200,196,180,0.55)',
    fight: '255,140,60',
    inset: 30,
    /** Метров в тайле (для подписи расстояния). */
    metersPerTile: 1,
  },
  /**
   * Кэш карты (world/MapRenderer): куски по chunk тайлов рисуются в холст на уровне масштаба —
   * ближайшем не меньшем из levels (пикселей холста на пиксель мира); в кэше не больше max кусков
   * (старые уходят), новых — не больше buildPerFrame за кадр; кусок с прежним солнцем (тени сдвинулись)
   * обновляется не больше refreshPerFrame за кадр — до тех пор виден прежний.
   */
  /**
   * Природный грунт (world/softGround.ts): клетка рисунка cell px мира; spread — размах пятен к noise покрытия, grain — крупинка;
   * ragged — на сколько px рвётся граница; depth — тайлов от берега до глубины; пена (rgb, доля); damp — мокрый песок.
   */
  softGround: { cell: 2, spread: 1.9, grain: 0.5, ragged: 17, depth: 3.2, foam: [205, 220, 214, 0.42] as const, damp: 0.82 },
  mapCache: { chunk: 16, levels: [0.35, 0.5, 0.71, 1, 1.41, 2, 2.83, 4] as readonly number[], max: 160, buildPerFrame: 6, refreshPerFrame: 1 },
  crosshair: 'rgba(255,211,107,0.9)',
  /**
   * Кольцо разброса у курсора (AimRenderer.drawSpreadRing): куда сейчас ляжет пуля — радиус не меньше min px экрана
   * (× dpr), толщина width; бледнее (dim), когда стрелять нельзя (перезарядка, ствол опущен на бегу); ближе minDist px
   * мира к краю круга персонажа — не рисуется.
   */
  aimRing: { min: 3, width: 1, alpha: 0.6, dim: 0.22, minDist: 6 },
  /**
   * Запечённые рисунки (world/bake.ts: линии оцепления): поля холста pad px экрана; рисунок больше maxPixels — напрямую;
   * масштаб вида отличается от запечённого меньше чем на долю tolerance — холст как есть, больше — растянуть, пока камера
   * зумит, и запечь заново, когда масштаб settleMs мс не менялся; уборка раз в sweepEvery показов — холсты, не показанные
   * keep показов, отпускаются.
   */
  bake: { pad: 4, maxPixels: 2048 * 2048, tolerance: 0.0015, settleMs: 150, sweepEvery: 256, keep: 1200 },
  /** Предел пикселей холста: на 4K/HiDPI рендерим в меньшем разрешении ради FPS. */
  maxCanvasPixels: 2560 * 1440,
  maxDpr: 2,
  /** Тёплая виньетка ясным днём (без прохода света; ночью — в карте света, LIGHTING.vignette). */
  vignette: 0.32,
} as const;
