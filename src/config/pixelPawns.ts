/**
 * Пиксельные пешки (entities/pixel/, docs/rendering.md «Пиксельные пешки»): свой стиль Верхнеречья вместо
 * «фасолин» RimWorld — голова в четверть роста, руки и ноги, оружие в двух руках, цветной контур («selout»), свет
 * слева сверху. Стиль выбирается в меню («Пешки»), помнится в браузере. Только отрисовка — на логику не влияет.
 *
 * Сетка силуэта: рисунок в координатах 24×36 (центр x = 12, подошвы на y = 34), сетка шире на поля (ox, oy) —
 * под высокие уборы и руки в стороны. unit — px мира на пиксель силуэта (0,8 — человек ~32 px экрана ростом, в паре с
 * PAWN.scale: их отношение держит руки и ствол на месте); footY — где подошвы (px мира от центра
 * персонажа, как ступни у фасолин); gunLift — ствол выше позы оружия (пиксели силуэта), чтобы держали у груди.
 */
export const PIXEL = {
  storageKey: 'hl2d.pawnStyle',
  /** Стиль по умолчанию: 'pixel' — пиксельные, 'bean' — прежние фасолины. */
  defaultStyle: 'pixel' as 'pixel' | 'bean',
  unit: 0.8,
  footY: 12.2,
  gunLift: 2,
  grid: { w: 41, h: 44, ox: 8, oy: 8 },
  /** Центр персонажа в координатах силуэта (x) и подошвы (y). */
  cx: 12,
  ground: 34,
  /** В траншее — по пояс: срез ниже строки силуэта. */
  trenchCut: 23,
  /**
   * Шаг и бег: кадров на цикл (два шага), длина цикла по пройденному пути (px мира) — шаг ногами реже и плавнее, чем
   * подскоки фасолины; бег — с какой доли runSpeed (вход) и до какой держится (выход, без мигания шаг/бег).
   */
  walkFrames: 8,
  runFrames: 8,
  cycle: { walk: 56, run: 84 },
  runFrom: 0.78,
  runTo: 0.62,
  /**
   * Нога — бедро, колено, голень, ступня (pixelBody.footAt): вынос ступни вперёд и назад (reach), подъём в переносе
   * (lift), сгиб колена вперёд (knee), доля цикла на земле (stance); к нам и от нас вынос вперёд виден высотой ступни
   * (depth), вполоборота — и вбок (diag — доля выноса), и высотой. arm — мах кисти (шаг), elbow — мах плеча на бегу, рад.
   */
  stride: {
    walk: { reach: 3.6, lift: 1.7, knee: 1.4, stance: 0.6, depth: 0.8, arm: 2.6 },
    run: { reach: 5.6, lift: 4, knee: 2.6, stance: 0.34, depth: 1.1, arm: 4 },
    diag: 0.78,
    elbow: 0.85,
  },
  /**
   * Вполоборота (восемь сторон): рисунок спереди или сзади повёрнут, как на цилиндре: середина смещается на shift
   * пикселей в сторону поворота (со спины — в другую), к краю сдвиг сходит на нет: у головы — плавно (оба глаза
   * видны, дальний ближе к краю), у корпуса — на последних edge пикселях (надписи и карманы не рвутся). radius —
   * полуширина головы и корпуса, neck — строка, выше которой голова.
   */
  turn: { shift: { head: 1.7, front: 2, back: 1 }, radius: { head: 5, body: 7.5 }, edge: 3.5, neck: 13, cx: 11.5 },
  /**
   * Подскок пешки в шаг и в бег (пиксели силуэта, дробно — на экран целыми экранными пикселями, плавно): на проходе
   * ноги; вынос вперёд на бегу. Дыхание стоя — корпус на пиксель ниже на выдохе (доля периода, где sin выше breathe;
   * период — PAWN.anim.idle.breathePeriod).
   */
  bob: { walk: 0.5, run: 1, lean: 0.8 },
  /**
   * Стоит вольно (config/rest.ts, pixelBody.legsRest) — ноги как в шаге (вынос x, подъём lift, колено knee, носок pitch): side — в
   * профиль, дальняя и ближняя, turn — вполоборота, ближняя. look — голова в профиль, повёрнутая к нам: рисунок спереди
   * вполоборота, сдвинут на dx, до строки neck.
   */
  rest: {
    side: {
      '': { far: { x: 0, f: 0, lift: 0, knee: 0, pitch: 0 }, near: { x: 0, f: 0, lift: 0, knee: 0, pitch: 0 } },
      left: { far: { x: 2, f: 0, lift: 0, knee: 0.8, pitch: 0 }, near: { x: 0, f: 0, lift: 0, knee: 0, pitch: 0 } },
      right: { far: { x: -1, f: 0, lift: 0, knee: 0, pitch: 0 }, near: { x: 2, f: 0, lift: 0, knee: 1, pitch: 0 } },
      cross: { far: { x: 0, f: 0, lift: 0, knee: 0, pitch: 0 }, near: { x: 4, f: -1, lift: 0, knee: 1, pitch: -1 } },
      prop: { far: { x: 3, f: 0, lift: 0, knee: 0, pitch: 0 }, near: { x: -3, f: -1, lift: 4, knee: 3.6, pitch: -1 } },
      back: { far: { x: 0, f: 0, lift: 0, knee: 0.6, pitch: 0 }, near: { x: -4, f: -1, lift: 0, knee: 0.4, pitch: -1 } },
    },
    turn: {
      '': { x: 0, f: 0, lift: 0, knee: 0, pitch: 0 },
      left: { x: 1.6, f: 0, lift: 0, knee: 0.6, pitch: 0 },
      right: { x: -1.4, f: 0, lift: 0, knee: 0.4, pitch: 0 },
      cross: { x: 3.4, f: -1, lift: 0, knee: 0.8, pitch: -1 },
      prop: { x: -2, f: -1, lift: 3, knee: 3, pitch: -1 },
      back: { x: -3, f: -1, lift: 0, knee: 0.4, pitch: -1 },
    },
    look: { dx: 0, neck: 12 },
  },
  breathe: 0.35,
  /**
   * Крен на ходу (EntityRenderer.pixelLean) — поворот всей пешки у подошв, рад: вперёд по скорости (forward на скорости
   * бега, не больше forwardMax — как у фасолины), покачивание с ноги на ногу в такт шагу — идёт вверх/вниз по экрану
   * (sway) и боком (rock); удары и попадания — как у фасолины. Меньше min — ровно. До shear рад крен — сдвигом строк
   * (плечи ровные, пиксели чёткие), круче — поворотом; smooth — в повороте со сглаживанием: без него при каждом новом
   * угле пиксели перескакивают («шевелятся»).
   */
  lean: { forward: 0.15, forwardMax: 0.2, sway: 0.07, rock: 0.02, min: 0.004, shear: 0.32, smooth: true },
  /** Объём: светлая левая кромка, тёмные правая и нижняя; контур — тёмный тон соседнего цвета. */
  shade: { light: 0.14, dark: -0.2, bottom: -0.16, outline: -0.62, far: -0.28 },
  /** Цвета мелочей: чёрточки глаз, стекло, гильза, ремни, металл; веки и открытый рот (моргание и речь поверх). */
  color: {
    ink: '#15171b',
    glass: '#101318',
    brass: '#d4b07a',
    strap: '#26282a',
    metal: '#555a60',
    white: '#ece8dc',
    mouth: '#5a2622',
    blush: '#c98a74',
  },
  /**
   * Кэш (entities/pixel/pixelSprites.ts): спрайты тел (внешность × сторона × поза ног × свободные руки) и рук к делу
   * (общие у одинаковых рукавов); нарисованные части (ноги, руки, корпус — сетки, из них собирается кадр);
   * разобранные внешности. composeBudget — мс сборки спрайтов за кадр: сверх него новый кадр ног пешки ждёт
   * следующего кадра (рисуется прежний) — без рывков, когда в кадр входит толпа.
   */
  cache: { bodies: 3600, actions: 1500, parts: 1500, specs: 1500 },
  composeBudget: 3,
  /**
   * Оружие: та же модель, что у фасолин, мельче (scale — доля прежнего размера) и с тонким контуром (outline —
   * единиц модели, ink — цвет); холст модели — шагами масштаба cacheStep (px экрана на единицу модели).
   */
  weapon: { scale: 0.86, outline: 0.6, ink: '#101215', cacheStep: 0.25 },
  /**
   * Стойка с оружием (entities/pixel/gunStance.ts) — пиксели силуэта, углы в градусах. Подняты за raise с, опускают за
   * lower с, после выстрела держат поднятым keep с; игрок без прицела — на ready.
   * К бою: приклад в плече (shoulder: центр и полуоси плечевого пояса, tuck — глубже в плечо), пистолет — на вытянутых
   * руках (pistol: вынос вбок и по вертикали экрана, side — в сторону плеча); вдоль экрана модель короче на squash.
   * Опущено (carry), на бегу (sprint) и перезарядка (reload): [x, y, угол, длина] — у длинных точка приклада, у
   * пистолета и дубинки — рукояти; стороны E, SE, S, NE, N (запад — зеркально).
   * bob — качание в шаг (px и градусы), pump — ход ствола на бегу, swing — ход опущенной руки с пистолетом и дубинкой.
   */
  hold: {
    raise: 0.13,
    lower: 0.4,
    keep: 1.4,
    ready: 0.62,
    shoulder: { x: 12, y: 15.2, rx: 3.6, ry: 0.8, tuck: 1.6 },
    pistol: { x: 9.5, y: 6.5, cy: 15.6, side: 1.4, back: 4.6 },
    tube: { side: 0.9, y: 13.4 },
    squash: 0.26,
    long: {
      carry: { E: [9.5, 15.5, 42, 0.86], SE: [8.4, 15.6, 48, 0.86], S: [7.4, 15.8, 50, 0.84], NE: [13.5, 16, 40, 0.86], N: [16.6, 16, 130, 0.84] },
      sprint: { E: [7.5, 23, -30, 0.86], SE: [6.4, 23.6, -31, 0.84], S: [5.4, 23.8, -31, 0.82], NE: [8, 23, -31, 0.84], N: [18.6, 23.8, 211, 0.82] },
      reload: { E: [9, 18, -12, 0.9], SE: [6.6, 19, -6, 0.86], S: [4.8, 19.8, -6, 0.82], NE: [8, 19, -8, 0.86], N: [19.2, 19.8, 186, 0.82] },
    },
    short: {
      carry: { E: [14.5, 22.4, 60, 1], SE: [8.6, 22.8, 68, 0.95], S: [6.4, 22.8, 84, 0.9], NE: [17, 22.4, 62, 0.95], N: [17.8, 22.8, 96, 0.9] },
      sprint: { E: [15.5, 19, -24, 1], SE: [10, 19.4, 20, 0.95], S: [7.6, 19.6, 60, 0.9], NE: [17.4, 19, -24, 0.95], N: [17.6, 19.4, -70, 0.9] },
      reload: { E: [17, 17.4, -24, 1], SE: [13.4, 18, -16, 1], S: [10, 18.6, -12, 1], NE: [16, 17.4, -20, 1], N: [14, 18.4, 190, 1] },
    },
    bob: { y: 0.5, ang: 2 },
    pump: { x: 1.3, ang: 6 },
    swing: 1.6,
    /** Перезарядка: пояс с магазинами по сторонам и доли времени (горловина — у модели ствола, `well`). */
    mag: { belt: { E: [9.5, 23], SE: [15, 23], S: [15.5, 23], NE: [8, 23], N: [7.5, 23] }, drop: 0.12, pouch: 0.34, seat: 0.62, back: 0.78, ease: 0.12 },
  },
  /** Портрет в HUD: крупнее фасолины (голова меньше) и ниже, чтобы в круге были голова и плечи. */
  portrait: { scale: 1.45, dy: 9 },
  /** Руки к делу и к оружию: толщина рукава, размер кисти, длина плеча и предплечья, сгиб локтя не дальше bend, вбок — доля flat. */
  arm: { w: 2, hand: 2, upper: 5.4, fore: 5.4, bend: 3.6, flat: 0.35 },
  /**
   * Чемодан в руке (entities/pixel/bag.ts), пиксели силуэта: ширина сбоку, вполоборота и торцом, высота; где кисть опущенной руки
   * (сбоку; левая и правая на экране — прямо и вполоборота), насколько качается в шаг.
   */
  bag: { w: { side: 11, turned: 8, front: 5 }, h: 7, hand: { side: 12, front: [6, 18] as const, turned: [7, 17] as const, y: 24 }, sway: 1, clasp: '#d8b65c', handle: '#2a1c12' },
  /** Лента десанта по каске (pixelBody.helmetMark): строки убора и тень на краях. */
  mark: { rows: [3, 4] as readonly number[], edge: -0.25 },
  /**
   * Снаряжение (entities/pixel/pixelGear.ts, docs/rendering.md «Тактическое снаряжение и броня Легиона»): шлемы
   * купольные (блик, тень по краю), броня — подсумки с клапанами, ремни, наколенники. hi/hi2 — блик на куполе,
   * rim — кромка, seam — шов, flap — клапан подсумка светлее, gap — щель между подсумками (доли света и тени).
   */
  gear: {
    hi: 0.34,
    hi2: 0.18,
    rim: -0.3,
    seam: -0.24,
    flap: 0.14,
    gap: -0.32,
    /** Шлем MICH: рельсы, гарнитура (чашка и её блик), крепление ПНВ, сам ПНВ поднятый, его линзы, маячок сзади. */
    rail: '#1f2124',
    headset: '#2a2d31',
    headsetHi: '#4b5057',
    shroud: '#2c2f33',
    nvg: '#1a1c1e',
    nvgLens: '#4f8a6c',
    strobe: '#9fdc8a',
    /** Наколенники армии, антенна рации; наручи на руке к оружию — с доли пути от плеча к кисти. */
    knee: '#2a2c2e',
    bracer: 0.58,
    radio: '#2b2f33',
    antenna: '#16181b',
    /**
     * Легион: энергия (светящиеся линии, ядро на груди — цвета глаз): ядро светлее к центру (core — доля белого),
     * каналы — энергия в тёмном желобе (conduit — доля желоба groove), отсвет у визора (halo), притушенный огонь
     * (dim); гнездо ядра и щели между пластинами (gap — тон брони), лицевая маска темнее
     * купола (mask). Шлем по референсу: тёмная рамка визора (frame — доля желоба к цвету шлема), серый щиток под визором
     * (guard), боковые пластины чуть темнее купола (plate), вставка на боковой пластине (inset), блик и тень овального
     * визора (lensHi, lensLow).
     */
    legion: { core: 0.55, conduit: 0.3, halo: 0.42, dim: 0.18, gap: -0.42, mask: -0.2, white: '#ffffff', groove: '#101214', frame: 0.82, guard: -0.32, plate: -0.04, inset: -0.16, lensHi: 0.35, lensLow: -0.14 },
    /**
     * Снаряжение ВС картами пикселей (entities/pixel/cpGear.ts): тона 0–8 цвета вещи — доля к холодной тени dark (< 0)
     * или к свету light (> 0); trim — светлее и темнее цвета звания; glass — щиток каски: доля стекла над лицом (clear —
     * середина, tint — край, edge — кромка), glare — блик цвета shine, over — за стеклом, где лица нет; halo — отсвет глаз в визоре;
     * stripEdge — тень на краю нашивки; bracer — тон щитков предплечий; ink — материалы по знакам карт (k d D n —
     * резина и нейлон от чёрного, m M — металл, L l — светоотражатель, v w W q Q — визор, b B — пояс, O o — граната,
     * f — линза фонаря, c — экран планшета, s — светонакопитель, R X — крест медика, Y y — золото).
     */
    /**
     * Следователь (entities/pixel/agentCoat.ts): тона плаща, рубашки (W/w), галстуки (K/k — свет, тень), extras — вес
     * каждой детали на своём месте; ink — жёлтые буквы, жетон, ремень, камера, наушник.
     */
    agent: {
      coats: { navy: '#192a49', ink: '#141d31', deep: '#15233e', blue: '#1e3459', slate: '#232f42', sea: '#152a42' },
      linings: { self: '#0d1424', wine: '#6a2430', grey: '#5a616c', gold: '#8a6f3a' },
      shirts: { white: { W: '#e6e3da', w: '#b9bbbd' }, blue: { W: '#a9c0d8', w: '#8098b4' }, grey: { W: '#b6b9ba', w: '#8a8f94' }, black: { W: '#3a3d45', w: '#2a2c33' } },
      ties: { black: { K: '#2b2e36', k: '#17191e' }, wine: { K: '#8a2a34', k: '#5c1a23' }, navy: { K: '#34507e', k: '#1d2f50' }, grey: { K: '#6d747e', k: '#484e57' }, green: { K: '#3d5a45', k: '#26392c' }, gold: { K: '#b08a3c', k: '#76592a' } },
      turtles: { ash: '#565c66', black: '#26282e', wine: '#5a2630' },
      waist: { K: '#3b4049', k: '#292d35' },
      armor: { K: '#20242b', k: '#2f353e' },
      scarves: { ash: '#7d848c', maroon: '#7a2f36', camel: '#a88a5c' },
      hats: { cap: '#15213a', fedora: '#24272e', beanie: '#1a2338', flatcap: '#33363c' },
      satchels: { brown: '#6a452b', dark: '#2a2b30' },
      arms: { white: '#d9dcdc', blue: '#5f8fc4' },
      patch: '#d9b24a',
      mask: '#9dbccb',
      strip: '#aeb9bf',
      hands: { latex: '#5fa0d8', leather: '#26272b', tan: '#7a5233' },
      pants: { coal: '#2b2e37', grey: '#454a54', navy: '#1c273d', brown: '#3d332c' },
      boots: { black: '#1a1a1d', brown: '#3d2a1e' },
      /** Вес каждой детали на своём месте; новое место — в конец: иначе все следователи сменят вид. */
      extras: {
        cut: { open: 5, belted: 3, mac: 3 },
        coat: { navy: 4, ink: 3, deep: 3, blue: 2, slate: 2, sea: 2 },
        lining: { self: 4, wine: 2, grey: 2, gold: 1 },
        shirt: { white: 5, blue: 3, grey: 2, black: 1 },
        tie: { black: 4, wine: 3, navy: 2, grey: 2, green: 1, gold: 1 },
        under: { shirt: 4, waist: 2, turtle: 2, armor: 3, holster: 3 },
        turtle: { ash: 2, black: 2, wine: 1 },
        neck: { none: 6, collar: 4, ash: 1, maroon: 1, camel: 1 },
        letters: { vs: 1 },
        badge: { chain: 4, belt: 3, chest: 3 },
        hat: { none: 7, cap: 2, fedora: 2, beanie: 2, flatcap: 1, hood: 1 },
        eyes: { none: 7, shades: 2, glasses: 2, up: 2 },
        face: { none: 8, beard: 3, moustache: 2, mask: 1, smoke: 1 },
        hands: { bare: 6, latex: 2, leather: 2, tan: 1 },
        arm: { none: 6, patch: 2, white: 1, blue: 1 },
        sling: { none: 6, camera: 2, brown: 2, dark: 1 },
        pocket: { none: 4, radio: 3, notes: 2, torch: 2, bags: 2 },
        ear: { none: 5, on: 3 },
        back: { none: 5, hood: 3, strip: 2 },
        belt: { self: 3, leather: 2 },
        pants: { coal: 4, grey: 2, navy: 2, brown: 1 },
        boots: { black: 3, brown: 1 },
      },
      ink: {
        Y: '#ffd23e', y: '#c79a26', G: '#f0c24a', g: '#a87a24', c: '#8c8f96', B: '#1b1a1c', M: '#a08c56', b: '#142038',
        n: '#15171c', f: '#5d6b80', L: '#7fb2d8', l: '#31404f', s: '#1c2028', e: '#c9d2d8', r: '#c93030', O: '#7a4f30', o: '#4d311d', p: '#e4dcc4', t: '#a99e80', z: '#c2d6de', x: '#8fffc8', q: '#e8792f',
      },
    },
    cp: {
      dark: '#070b13',
      light: '#e9f2f9',
      tones: [-0.76, -0.58, -0.4, -0.2, 0, 0.13, 0.28, 0.46, 0.68] as readonly number[],
      trim: { hi: 0.45, lo: 0.34 },
      glass: { color: '#9fd0e6', clear: 0.16, tint: 0.5, edge: 0.62, glare: 0.8, shine: '#cfe6f0', over: '#33434f' },
      halo: 0.4,
      stripEdge: -0.25,
      bracer: -0.42,
      ink: {
        k: '#0e1115', d: '#1b2026', D: '#2b323a', n: '#434d57', m: '#77828c', M: '#b9c3cb',
        L: '#e6edf0', l: '#a7b3bb',
        v: '#0f1c29', w: '#1b3850', W: '#33688a', q: '#7fb9d6', Q: '#e2f5fd',
        b: '#1d232a', B: '#363f49', O: '#74864f', o: '#48573a', f: '#ffe9a8', c: '#8fffc8', s: '#c4eaa6',
        R: '#c93030', r: '#8e1f22', X: '#f2f2f2', i: '#c3cad0', Y: '#d9b24a', y: '#9c7a2c',
        C: '#99926f', u: '#746e55', U: '#504b39', H: '#a06c3c', a: '#6b4426', G: '#d8692e', F: '#9c4519',
        N: '#2f3843', P: '#1f262e', p: '#4a5764',
      },
      /**
       * Личные детали бойцов (entities/pixel/cpDetails.ts): на место — «деталь: вес», none — без неё; light — каска и
       * мягкий жилет, zaslon, dozor — свои комплекты; always — что положено должности всегда; plain — без деталей.
       * Красная повязка — только патрулю: у спецназа «Грозы» тоже красная, жёлтая — у десанта, фиолетовая — у лоялистов.
       * arms: left — только левый наплечник, bare — без них, big — тяжёлые; plates: knee — наколенники без щитков голени.
       * shades — оттенок брони, каски и ранца (цвет и доля); scarf, gloves — цвет шарфа и перчаток; pants — цвет штанов и
       * пятна камуфляжа; net — доля сетки поверх каски; salt — зерно выбора.
       */
      salt: 4111,
      net: 0.6,
      shades: { dark: ['#0b0f16', 0.24], light: ['#e3ebf0', 0.15], dust: ['#9a8f6e', 0.34], sand: ['#8f8564', 0.62] },
      scarf: { khaki: '#958c6b', grey: '#87919b', green: '#61714a' },
      gloves: { brown: '#74502f', khaki: '#857b5c', grey: '#66707a' },
      pants: { grey: ['#4b545e'], camo: ['#46505b', '#20262d', '#6e7b87'] },
      plain: ['insp', 'epu', 'su1', 'cdt'] as readonly string[],
      extras: {
        light: {
          visor: { down: 5, up: 5 }, dome: { none: 5, lamp: 3, marks: 2 }, aerial: { none: 7, stub: 2 }, sling: { none: 4, strap: 3, bag: 3 },
          belly: { none: 5, pouches: 4 }, chest: { none: 5, badge: 2, radio: 3 }, belt: { none: 5, cuffs: 4 }, band: { none: 6, red: 3, blue: 2, white: 1 },
          leg: { none: 6, holster: 3, tourniquet: 1 }, shade: { none: 4, dark: 3, light: 3, dust: 2 },
          neck: { none: 7, grey: 2, khaki: 1 }, hands: { none: 5, brown: 3, grey: 2 }, pants: { none: 6, grey: 3 },
        },
        zaslon: {
          visor: { down: 5, up: 4 }, dome: { none: 2, lamp: 3, marks: 2, net: 2, cover: 2, khaki: 2 }, aerial: { none: 4, stub: 4 }, sling: { none: 4, strap: 3, bag: 3 },
          belly: { none: 2, pouches: 3, smokes: 3 }, chest: { none: 4, badge: 3 }, belt: { none: 4, cuffs: 4 }, band: { red: 5, blue: 3, white: 2 }, pad: { none: 5, patch: 4 },
          back: { none: 5, shield: 4 }, leg: { none: 3, holster: 3, tourniquet: 2, medkit: 2 }, shade: { none: 3, dark: 3, light: 3, dust: 2 },
          arms: { none: 6, left: 3, bare: 2 }, neck: { none: 7, grey: 2, khaki: 2 }, hands: { none: 5, brown: 3, khaki: 1, grey: 2 }, pants: { none: 5, grey: 3 }, plates: { none: 6, knee: 3 },
        },
        dozor: {
          dome: { none: 2, nvg: 4, lamp: 2, cover: 2, khaki: 3, marks: 1 }, mask: { both: 6, one: 4 }, aerial: { none: 5, stub: 2, whip: 2, twin: 2 }, chest: { mags: 4, shells: 3, frags: 3 },
          belt: { none: 5, flex: 2, cuffs: 2 }, band: { none: 4, blue: 3, white: 3 }, pad: { none: 5, patch: 3, chem: 3 }, back: { none: 4, roll: 4, tool: 2 },
          leg: { holster: 5, medkit: 2, tourniquet: 3 }, shade: { none: 3, dark: 3, light: 3, dust: 2 }, pack: { none: 3, dark: 3, sand: 4 },
          arms: { none: 5, left: 2, bare: 2, big: 3 }, neck: { none: 5, khaki: 3, green: 3 }, hands: { none: 5, brown: 2, khaki: 2, grey: 2 }, pants: { none: 4, camo: 4, grey: 2 },
        },
      },
      always: {
        rct: { sling: 'none', belly: 'none', leg: 'none', aerial: 'none', neck: 'none' },
        pcu1: { aerial: 'whip', back: 'radio', arms: 'none' },
        ofc: { sling: 'strap', leg: 'holster', band: 'none', aerial: 'none', neck: 'none' },
        instr: { belly: 'none', aerial: 'none', neck: 'none' },
        su2: { pad: 'none', band: 'none', leg: 'medkit', aerial: 'whip', back: 'none', arms: 'none' },
        guard: { back: 'none', aerial: 'stub', arms: 'none' },
        qm: { back: 'none', aerial: 'none' },
      },
      /**
       * Антенны: whip — длинная за спиной, stub — короткая на шлеме, twin — две по бокам ранца: столбцы по сторонам, от
       * строки from (у радиостанции за спиной — pack) до to; tip и root — светлый кончик и тёмный корень, строк.
       */
      aerial: {
        whip: { x: { S: [19], E: [6], N: [5] }, from: 13, to: -6, tip: 2, root: 3 },
        stub: { x: { S: [18], E: [9], N: [5] }, from: 5, to: -2, tip: 1, root: 2 },
        twin: { x: { S: [4, 19], E: [6], N: [4, 19] }, from: 13, to: -1, tip: 1, root: 2 },
        pack: { S: 13, E: 18, N: 20 },
      },
    },
  },
} as const;
