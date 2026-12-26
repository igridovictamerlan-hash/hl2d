import type { CpUnitId, FactionId } from './factions';
import type { ProfessionId } from './professions';

/**
 * Пешки в стиле RimWorld. Размеры — px мира от центра персонажа (круг столкновений — радиус 12,
 * пешка выше круга). Слои: тень → волосы сзади → туловище → одежда/броня → шея → голова и лицо →
 * причёска/шлем. Четыре стороны: юг — лицо, север — спина, восток/запад — профиль (запад — отражение).
 */
export const PAWN = {
  /**
   * Пешка мельче круга столкновений — как в RimWorld пешка ≈ клетка (иначе «игрушечные»). 0,748 — обычный человек
   * ~32 px экрана ростом при обычном масштабе камеры (было 0,86 — ~37 px); с ним мельче оружие и предметы в руках.
   */
  scale: 0.748,
  /**
   * Рост тела против обычного человека (рисунок от подошв и хитбокс — systems/hitbox.ts): легионер крупнее — 36 px
   * против 32. Кто легионер — bodySizeOf.
   */
  size: { legion: 1.125 },
  outline: '#141414',
  outlineWidth: 1.4,
  /** Внутренние швы и детали брони. */
  seamWidth: 0.8,
  /** Туловище: верх (плечи) и низ, полуширина у плеч и в поясе. */
  body: { top: -4.5, bottom: 14, shoulder: 7.2, waist: 8.6 },
  /** Голова: центр, радиус, подбородок ниже круга на chin; в профиле — сдвиг вперёд. */
  head: { y: -10.5, r: 7.6, chin: 1.2, sideShift: 1.2 },
  /** Тень под ногами (эллипс). */
  shadow: { y: 13, rx: 9.5, ry: 3.5, color: 'rgba(0,0,0,0.32)' },
  /** Затенение правой стороны туловища и головы (объём). */
  shade: 'rgba(0,0,0,0.14)',
  skins: ['#f3cfae', '#e6b992', '#d6a47c', '#c28c63', '#9f6e48', '#7b5036'],
  hairs: ['#2a211d', '#46301f', '#63432a', '#7d5a38', '#a8814f', '#383838', '#8e8e8e', '#6a2d1b', '#c9a86a'],
  /** Доли причёсок: лысый, короткая, лохматая с чёлкой, длинная, с пучком. */
  hairStyles: { bald: 0.08, short: 0.3, messy: 0.25, long: 0.2, bun: 0.17 },
  eye: { dx: 2.8, y: -9.6, rx: 1, ry: 1.25, color: '#161616', lid: 0.55 },
  mouth: { y: -5.3, w: 1.6 },
  /**
   * Лицо подробнее (только рисунок): брови цвета волос (наклон и толщина — по внешности), блик в глазу, румянец и
   * тень скул, тень носа, рот по характеру лица (`moods`: ровно, улыбка, прямо, хмуро), у части — щетина
   * (`stubble` — доля коротко стриженых и лысых), морщинки у глаз (`wrinkles`), веснушки (`freckles`).
   * Мимика (`EntityRenderer`): моргание раз в `blink.every` с на `blink.time` с; говорит — рот открывается с периодом
   * `talk.period` с; спит, нокаут, тяжело ранен — глаза закрыты. Каждое выражение — свой спрайт в кэше (`PawnLook.blink/talk`).
   */
  face: {
    brow: { y: -12.1, len: 2.1, w: 0.6, tilt: 0.45, calm: 0.3, dark: 0.55 },
    shine: { r: 0.36, dx: 0.32, dy: -0.45, color: 'rgba(255,255,255,0.85)' },
    blush: { x: 4.3, y: -6.9, rx: 1.5, ry: 0.85, color: 'rgba(214,96,86,0.22)' },
    cheek: { color: 'rgba(0,0,0,0.13)', w: 0.7 },
    nose: { color: 'rgba(0,0,0,0.16)' },
    lips: '#7a3a34',
    open: '#4a1e1c',
    moods: [0.4, 0.25, 0.2, 0.15],
    stubble: { share: 0.4, color: 'rgba(40,30,24,0.2)', from: -7.4 },
    wrinkles: 0.14,
    freckles: { share: 0.1, color: 'rgba(150,84,52,0.5)' },
    blink: { every: [2.4, 6] as const, time: 0.13 },
    talk: { period: 0.17 },
  },
  corpseAlpha: 0.85,
  /**
   * Кэш спрайтов (PawnCache): поля холста вокруг центра пешки (px мира — с запасом на головные
   * уборы, наплечники и ранец), уровней масштаба на удвоение, сколько спрайтов держать.
   */
  cache: { left: 20, right: 20, top: 32, bottom: 20, perOctave: 4, max: 1200 },
  playerRing: 'rgba(255,211,107,0.9)',
  /**
   * Походка (entities/gait.ts, EntityRenderer): пешка не «летает» — ступни переступают, корпус
   * подпрыгивает на каждом шаге и наклоняется в сторону движения. stride — длина шага (px мира);
   * bob — подъём корпуса; lean — наклон на скорости бега (рад), leanMax — предел; sway — покачивание
   * при ходьбе вверх/вниз по экрану; foot — ступни (разнос, высота, размер, вынос шага в профиль,
   * подъём); moving — с какой скорости (px/с) пешка «идёт»; smooth — сглаживание скорости (1/с);
   * hysteresis — запас угла (рад), чтобы на диагонали сторона не мигала; aimRecoil — отдача (град),
   * при которой стреляющий разворачивается к цели, а не по ходу.
   */
  walk: {
    stride: 19,
    bob: 1.3,
    lean: 0.15,
    leanMax: 0.2,
    sway: 0.05,
    foot: { dx: 3.3, y: 14.2, rx: 2.5, ry: 1.6, swing: 3.4, lift: 1.5 },
    moving: 14,
    smooth: 10,
    hysteresis: 0.3,
    /** Восемь сторон пиксельной пешки: запас угла (рад), чтобы сторона не мигала на границе. */
    viewHysteresis: 0.14,
    /**
     * Пятится: идёт против взгляда — ноги шагают назад. Косинус угла между ходом и взглядом: ниже enter — пятится,
     * выше leave — снова лицом по ходу (боком — ноги в профиль, корпус к цели).
     */
    backstep: { enter: -0.35, leave: -0.1 },
    aimRecoil: 0.5,
  },
  /**
   * Бытовые анимации (entities/poses.ts, EntityRenderer) — только отрисовка. Всё считается по часам
   * (`now`) и id пешки (фаза сдвинута, чтобы толпа не дышала в такт): тело — тот же спрайт, меняются
   * наклон, сжатие, смещение и руки-кружки с предметами поверх.
   * idle — стоит без дела: вес с ноги на ногу (lean, рад) и дыхание (breathe — доля высоты);
   * sleep — лежит под одеялом: сжатие, дыхание, «z» (every — как часто, rise — подъём px мира);
   * sit — сидит: опускается на drop px, ступни спрятаны, лёгкое покачивание;
   * hand — рука-кружок (r px, rest — где висит в покое), eat — ложка ко рту за period с, cards — карта
   * переворачивается, smoke — раз в period с рука с сигаретой идёт ко рту (raise — доля цикла на подъём,
   * hold — затяжка, exhale — выдох: длительность в долях цикла), talk — жесты говорящего (rate — частота).
   */
  anim: {
    idle: { lean: 0.03, period: 3.4, breathe: 0.014, breathePeriod: 3.1, bob: 0.35 },
    sleep: {
      squash: 0.84, drop: 1.5, breathe: 0.03, period: 3.8, blanketTop: -2.2, blanketBottom: 15.2, blanketHalf: 8.9,
      blankets: ['#7a8fa8', '#a86a5a', '#6f8f6a', '#a89460', '#8a6fa0'], blanketShade: 'rgba(0,0,0,0.16)',
      z: { every: 2.4, rise: 15, size: 3, color: 'rgba(235,238,245,0.9)' },
    },
    sit: { drop: 3.4, squash: 0.9, sway: 0.025, period: 4.6 },
    hand: { r: 2.1, restX: 7.4, restY: 5.5, mouthY: -4.6, spoon: '#b9bcc2', card: '#f1eee4', cigarette: '#ece8dc', ember: '#ff8a3a' },
    eat: { period: 1.9, bite: 0.55, hold: 0.14 },
    cards: { period: 2.6, lift: 0.4 },
    smoke: { period: 6.5, raise: 0.1, hold: 0.14, exhale: 0.2, start: 0.55 },
    talk: { rate: 6.5, amp: 2.6, raise: 1.5, bob: 0.5 },
    /**
     * Бар «Перекат» (docs/tavern.md): спит за столом — наклон nap, на руках — arm; пьяного качает (reel, рад/с): сидя sit, стоя
     * stand, на ходу walk (× хмель, рад); пляшет в ритме beat, подпрыгивая на hop px и раскачиваясь на swing рад. Кружка — глоток
     * time с, вид по напитку (w × h px, цвет напитка и пены).
     */
    bar: {
      nap: 0.42, arm: 0.2, pool: 0.26, reel: 1.7, sit: 0.12, stand: 0.14, walk: 0.2, beat: 7.2, hop: 3.2, swing: 0.17,
      mug: {
        time: 1.3,
        looks: { beer: { w: 3.6, h: 4.2, drink: '#e0a02e', top: '#fff3d6' }, shot: { w: 2, h: 2.4, drink: '#dfe9ee', top: '#ffffff' }, glass: { w: 2.6, h: 3, drink: '#a8501c', top: '#d98a4a' }, bottle: { w: 1.9, h: 5.6, drink: '#4d6b34', top: '#c9d3b4' } },
      },
    },
    /** Гитара у уличной компании (docs/street-scenes.md): корпус, розетка, гриф, ударов по струнам в секунду × 2π. */
    guitar: { body: '#a8662c', hole: '#2c1a0e', neck: '#5d3a1c', rate: 10 },
    /**
     * Бой (entities/poses.ts): удар — замах назад (windup — доля времени), бросок вперёд, корпус подаётся
     * на lunge px и наклоняется на lean; кулак выходит на reach px от rest; дубинка размахивается на sweep рад,
     * нож — коротко (sweep). Бросок гранаты: рука назад на back px, отпускает на release доле времени, вперёд на fwd.
     * Попадание: пешку отбрасывает на push px от удара и клонит на lean за time с. Хромота — шаг неровный (hard/soft —
     * подскок на больной и здоровой ноге). Строевой шаг: ступни выше (lift), руки качаются на swing.
     */
    strike: { time: 0.3, windup: 0.3, lunge: 2.4, lean: 0.14, reach: 9, rest: 3.4, side: 4.6, club: 1.5, blade: 0.45 },
    throw: { time: 0.42, release: 0.5, back: 5.5, fwd: 8, lean: 0.17 },
    hurt: { time: 0.4, push: 3.2, lean: 0.17 },
    limp: { lean: 0.075, hard: 1.9, soft: 0.45 },
    march: { lift: 2.1, swing: 3.4, bob: 1.8 },
    /** Нокаут: ниже ростом (squash, drop). Перезарядка: вторая рука к поясу и обратно с магазином (mag). Работа: рука с инструментом бьёт в такт (rate), письмо — мелко. Присев над делом — squash, drop. Вспышка попадания — alpha, гаснет за flashTime с. */
    ko: { squash: 0.8, drop: 2 },
    reload: { belt: [-5.5, 8.5], mag: '#3a3d42', toBelt: 0.3, back: 0.6 },
    work: { rate: 5, amp: 2.6, tool: '#9aa0a8', write: 0.9 },
    busy: { squash: 0.82, drop: 1.6, rate: 4.5 },
    flash: 0.5,
    flashTime: 0.13,
    /** Кивок слушателя: два кивка за time с на dip px. Руки вверх по приказу ВС (hands), документы в руке при проверке. Паника: руки машут (rate, amp), бег быстрее и скорченнее (bob). Честь: рука к виску. Пыль на бегу: с какой скорости (from — долей быстрого шага), сколько клубов, цвет. */
    nod: { time: 0.7, dip: 1.4 },
    order: { x: 7.6, y: -2.5, wobble: 0.5, card: '#f1eee4' },
    panic: { rate: 14, amp: 2.4, y: -6, bob: 1.5 },
    salute: { x: 4.4, y: -13.6 },
    /**
     * Конвой: у задержанного руки за спиной в наручниках (back — кисти у поясницы со спины, side — в профиль за корпусом;
     * браслеты cuff, цепочка chain); конвоир держит его за руку — кисть у плеча задержанного (shoulder — над центром
     * пешки, inset — не доходя до центра, reach — длина руки, px пешки).
     */
    custody: { back: { x: 1.7, y: 6.6 }, side: { x: 4.4, y: 6.2 }, cuff: '#c9ced4', chain: '#9aa1a8', shoulder: 1.5, inset: 4, reach: 15 },
    dust: { from: 0.8, puffs: 3, size: 2.6, back: 11, color: '190,176,150', alpha: 0.34 },
  },
  /**
   * Одежда по фракциям. base — цвет одежды под бронёй (по умолчанию — цвет ранга),
   * armor — цвет пластин (rank — цвет ранга), head — что на голове.
   *  vest — бронежилет: наплечники, нагрудная пластина, пояс, подсумок (как у пешек RimWorld).
   */
  outfits: {
    citizen: { base: 'rank', head: 'hair', vest: false, collar: '#4f5a66', zip: true },
    cwu: { base: 'rank', head: 'cap', vest: false, cap: '#c9a53e', armband: '#8a8f96' },
    // Повстанцы: синяя рубаха (как в HL2), с солдата — бронежилет и бандана; новобранец — без жилета.
    rebel: { base: '#4d6a86', armor: '#5d6b3a', belt: '#3a2f22', head: 'bandana', cloth: '#7a4a2a', vestFromRank: 1 },
    /**
     * ВС — по юнитам (cpUnits ниже: PCU — flak, SU — recon, CMD.EPU — marine). OTA — силовая броня
     * как у пехотинцев RimWorld (style: 'marine'): крупные наплечники, сегментная кираса, горжет, пояс
     * с подсумками, набедренники, ранец, закрытый шлем с Т-образным визором и решёткой. trim — полосы
     * на наплечниках и шлеме (у ВС — цвет ранга).
     */
    cp: { style: 'flak', base: '#262c36', armor: '#66717c', belt: '#1c2128', trim: 'rank', helmet: '#4f5d6f', visor: '#10151b', shine: '#7fa7cc', head: 'flak' },
    ota: { style: 'marine', base: '#3b3e43', armor: '#cfccc1', belt: '#4a4d52', trim: '#7c2a24', helmet: '#d6d3c8', visor: '#15191e', shine: '#9fb3c4', eye: '#ff4a3a', head: 'helmet' },
    admin: { base: '#3b3f46', head: 'hair', vest: false, collar: '#f2f2f2', tie: '#7a1c1c' },
    /** Поднадзорный: серая роба с номером, ошейник-маячок с огоньком. */
    vort: { base: '#7b7f84', head: 'hair', vest: false, convict: true, number: '#ece6d2', band: '#8d949c', light: '#58d0ff' },
  } as Record<FactionId, Record<string, string | boolean | number>>,
  /**
   * Силовой блок по эскизам RimWorld (поверх outfits.cp): style — 'flak' (PCU: каска и стёганый
   * бронежилет, противогаз с линзами), 'recon' (SU: облегчённая сегментная броня, шлем с вырезом для
   * лица и визором поверх балаклавы), 'marine' (CMD.EPU: силовая броня, как у OTA). head: 'flak' —
   * каска, 'peaked' — фуражка, 'recon'/'helmet' — шлемы. vest: false — без жилета (рекрут в форме).
   * acc — аксессуары всегда, accMaybe — у части юнитов (по внешности, доля PAWN.accChance):
   *  radio (рация на груди), lamp (фонарь на плече), chevrons (шевроны цвета ранга), aiguillette
   *  (аксельбант), epaulettes (погоны), grenades (гранаты на поясе), scanner (планшет), medic (повязка
   *  и сумка с крестом), pack (ранец), antenna (антенна на ранце), tank (баллон катафракта), cape
   *  (плащ), coat (длинные полы плаща), band (повязка цвета ранга), pouches (подсумки), bigPads, crest (гребень на
   *  шлеме претора, пиксельные пешки).
   */
  cpUnits: {
    rct: { style: 'flak', head: 'flak', vest: false, acc: 'band', accMaybe: 'radio' },
    pcu3: { style: 'flak', head: 'flak', acc: '', accMaybe: 'radio lamp pouches' },
    pcu2: { style: 'flak', head: 'flak', acc: 'radio', accMaybe: 'lamp pouches' },
    pcu1: { style: 'flak', head: 'flak', acc: 'chevrons radio pouches', accMaybe: 'lamp' },
    ofc: { style: 'flak', head: 'peaked', acc: 'aiguillette epaulettes radio', accMaybe: '', flak: '#3d4654' },
    su3: { style: 'recon', head: 'recon', acc: 'grenades pack pouches', accMaybe: 'lamp antenna' },
    su2: { style: 'recon', head: 'recon', acc: 'medic pack antenna', accMaybe: 'lamp' },
    su1: { style: 'recon', head: 'recon', acc: 'scanner lamp', accMaybe: 'radio' },
    guard: { style: 'recon', head: 'recon', acc: 'bigPads radio pouches', accMaybe: 'lamp', armor: '#4c5560' },
    insp: { style: 'recon', head: 'peaked', acc: 'coat epaulettes scanner', accMaybe: '', armor: '#3b434d', coat: '#1f2328' },
    epu: { style: 'marine', head: 'helmet', acc: 'cape epaulettes bigPads', accMaybe: '', base: '#1b1d21', armor: '#2b2e33', helmet: '#26292e', belt: '#141518', trim: '#d9b24a', visor: '#0d0f12', shine: '#e8c870', eye: '#ffcf4a', eyes: 1, cape: '#6e1414' },
    qm: { style: 'recon', head: 'recon', acc: 'scanner pouches', accMaybe: 'lamp', armor: '#55604f' },
    /** Курсант — форменная рубашка без брони, лицо открыто, пилотка (head 'cadet'). */
    cdt: { style: 'flak', head: 'cadet', vest: false, acc: 'band', accMaybe: '', cap: '#2c3f57' },
    /** Инструктор — фуражка, шевроны и погоны, рация. */
    instr: { style: 'flak', head: 'peaked', acc: 'chevrons epaulettes radio', accMaybe: 'pouches', flak: '#45505e' },
  } as Record<CpUnitId, Record<string, string | boolean | number>>,
  /** Доля юнитов с необязательным аксессуаром (accMaybe). */
  accChance: 0.5,
  /** Цвета аксессуаров и деталей силового блока. */
  gear: {
    flak: '#56606d',
    flakDark: '#3e4651',
    helmet: '#4b5563',
    mask: '#2a2e34',
    lens: '#bfe3ff',
    lensRim: '#12161a',
    shine: '#ffffff',
    filter: '#3b4148',
    reconArmor: '#66717c',
    balaclava: '#1c1f24',
    reconVisor: '#16212c',
    reconGlow: '#7fd4ff',
    radio: '#2b2f33',
    lamp: '#3a3f45',
    lampLens: '#ffe9a8',
    gold: '#d9b24a',
    buckle: '#9aa3ab',
    cap: '#232a35',
    peak: '#0e1013',
    antenna: '#16181b',
    grenade: '#4f5f3a',
    scanner: '#26303a',
    screen: '#8fffc8',
    medic: '#f2f2f2',
    cross: '#c93030',
    pack: '#3a4048',
    tank: '#b9bcb6',
    boot: '#1b1e22',
    /** Полоса на части формы у того, кто не служит в ВС (каска на горожанине): без цвета звания. */
    trim: '#8a8f96',
  },
  /**
   * Военное снаряжение сопротивления (style: 'tactical', entities/pawnTactical.ts): пятна камуфляжа
   * (доли ширины/высоты, радиусы px, поворот), доля бойцов в балаклаве у 'maybeMask', цвета деталей.
   */
  tactical: {
    camoSpots: [
      [0.15, 0.2, 3.2, 1.8, 0.4], [0.55, 0.12, 2.6, 1.5, -0.3], [0.85, 0.35, 3, 1.7, 0.8],
      [0.3, 0.55, 2.8, 1.6, -0.6], [0.7, 0.62, 3.4, 1.8, 0.2], [0.1, 0.85, 2.4, 1.4, 1.1],
      [0.5, 0.9, 3, 1.5, -0.2], [0.9, 0.82, 2.2, 1.3, 0.5],
    ] as readonly (readonly [number, number, number, number, number])[],
    maskChance: 0.45,
    belt: '#2c2a24',
    rail: '#1f2124',
    strap: '#26282a',
    nvg: '#1a1c1e',
    lensShine: 'rgba(255,255,255,0.5)',
    patch: '#2a2c2e',
    lambda: '#e07a2a',
  },
  /** Обувь по фракциям (ступни при ходьбе); нет в списке — gear.boot. */
  boots: { citizen: '#3b3029', cwu: '#35302a', rebel: '#3a2f22', admin: '#16171a', vort: '#2f3134', ota: '#2c2f33' } as Partial<Record<FactionId, string>>,
  /**
   * Одежда по профессиям — поверх фракционной (перекрывает её поля): белый халат медика ТС с
   * красным крестом, поварской колпак и фартук, тёмная куртка с капюшоном вора, рваньё отброса,
   * повязка медика и очки пиротехника у повстанцев, санитар — синтет в плаще с маской.
   */
  professionOutfits: {
    cwu_medic: { base: '#e6e4dc', head: 'hair', cross: '#c93030', collar: '#cfccc4' },
    // Глава ТС — костюм цвета ТС с жёлтым галстуком и повязкой, без кепки.
    cwu_head: { base: '#4a4638', head: 'hair', collar: '#e8e2d0', tie: '#c9a53e', armband: '#c9a53e', zip: false },
    cook: { head: 'chef', chef: '#f4f2ec', apron: '#f1efe8' },
    courier: { cap: '#8b6a3e', bag: '#7a5a38' },
    janitor: { cap: '#7d848c', hivis: '#e8e04a' },
    loader: { cap: '#5e6b47', hivis: '#e8943a' },
    armorer: { head: 'hair', apron: '#5a4632' },
    thief: { base: '#3a3d44', head: 'hood', hood: '#2e3137', zip: false, collar: false },
    outcast: { base: '#6b5d48', patch: '#4d4234', zip: false, collar: false },
    /**
     * Армия сопротивления — военная экипировка (style: 'tactical', поля — entities/pawnTactical.ts).
     * Новобранец — полевая форма и кепи; солдат, пиро, подрывник — шлем и разгрузка; ветераны — камуфляж
     * мультикам, плитник, шлем в чехле с очками, часть в балаклаве; HYDRA — как SAS: тёмный комбинезон,
     * серый жилет, чёрный шлем с креплением ПНВ, противогаз S10 с синим фильтром.
     */
    rebel_recruit: { style: 'tactical', base: '#5d6443', head: 'cap', cap: '#4c5436', face: 'bare', lambda: '#e07a2a', acc: '', accMaybe: '' },
    rebel_soldier: { style: 'tactical', base: '#56603f', camo: '#4a5336 #666f4c', rig: 'chest', rigColor: '#4a5234', head: 'helmet', helmet: '#555e41', face: 'bare', lambda: '#e07a2a', acc: '', accMaybe: 'pouches radio' },
    rebel_medic: { style: 'tactical', base: '#8a7f5e', camo: '#6e6a45 #a8956a #5a4a34 #8f8a62', rig: 'plate', rigColor: '#7d6c4f', head: 'helmet', helmet: '#7d6c4f', helmetCamo: true, hgoggles: '#2e3a44', face: 'maybeMask', mask: '#3a3a30', lambda: '#e07a2a', acc: 'medic', accMaybe: 'radio' },
    veteran: { style: 'tactical', base: '#8a7f5e', camo: '#6e6a45 #a8956a #5a4a34 #8f8a62', rig: 'plate', rigColor: '#7d6c4f', head: 'helmet', helmet: '#7d6c4f', helmetCamo: true, hgoggles: '#2e3a44', face: 'maybeMask', mask: '#3a3a30', lambda: '#e07a2a', acc: 'radio pouches', accMaybe: 'grenades lamp' },
    pyro: { style: 'tactical', base: '#5a5a48', camo: '#4a4a3a #6a6852', rig: 'chest', rigColor: '#4c4a3a', head: 'helmet', helmet: '#555546', face: 'bare', goggles: '#ff8a3a', lambda: '#e07a2a', acc: 'grenades', accMaybe: 'pouches' },
    // Армия сопротивления: глава — красный берет и повязка; подрывник — патронташ с гранатами.
    // Глава восстания Патрик: спецброня как у OTA (оливковая, красные полосы), без шлема — красный берет.
    rebel_leader: { style: 'marine', head: 'beret', beret: '#a31a1a', base: '#2e3228', armor: '#6a6f52', helmet: '#6a6f52', belt: '#2a2a22', trim: '#b3261e', visor: '#15191e', shine: '#9fb3c4', acc: 'bigPads', accMaybe: '' },
    // Коммандос HYDRA — SAS в полном снаряжении: гранаты, ранец, рация, красная нашивка.
    commando: { style: 'tactical', base: '#262e3b', rig: 'plate', rigColor: '#44473f', head: 'helmet', helmet: '#1f2124', nvg: true, face: 'gasmask', mask: '#17181a', lens: '#2c3a46', filter: '#232629', filterRing: '#4d86b8', armband: '#c0271c', acc: 'grenades pack radio pouches', accMaybe: '' },
    // Спецагент (без маскировки): тёмный плащ.
    spec_agent: { base: '#2a2b2f', head: 'hood', hood: '#1f2024', zip: false, collar: false },
    // Снайпер HYDRA — SAS без жилета с подсумками, серебряная нашивка.
    hydra_sniper: { style: 'tactical', base: '#283241', rig: 'chest', rigColor: '#3f423c', head: 'helmet', helmet: '#202225', face: 'gasmask', mask: '#17181a', lens: '#2c3a46', filter: '#232629', filterRing: '#4d86b8', armband: '#8fb0c8', acc: 'radio', accMaybe: '' },
    demolitionist: { style: 'tactical', base: '#56603f', camo: '#4a5336 #666f4c', rig: 'chest', rigColor: '#4a5234', head: 'helmet', helmet: '#555e41', face: 'bare', bandolier: '#8a6a36', nade: '#6f9a4a', lambda: '#e07a2a', acc: 'grenades', accMaybe: 'radio' },
    // HYDRA (как SAS): тёмно-синий комбинезон, серый жилет, чёрный шлем MICH с креплением ПНВ,
    // противогаз S10; у сержанта — серебряная нашивка.
    hydra_sergeant: { style: 'tactical', base: '#283241', rig: 'plate', rigColor: '#484b45', head: 'helmet', helmet: '#202225', nvg: true, face: 'gasmask', mask: '#17181a', lens: '#2c3a46', filter: '#232629', filterRing: '#4d86b8', armband: '#b8bcc2', acc: 'radio pouches', accMaybe: 'grenades' },
    hydra_rct: { style: 'tactical', base: '#283241', rig: 'plate', rigColor: '#484b45', head: 'helmet', helmet: '#202225', nvg: true, face: 'gasmask', mask: '#17181a', lens: '#2c3a46', filter: '#232629', filterRing: '#4d86b8', acc: 'grenades', accMaybe: 'radio pouches' },
    // Бандит — тёмная куртка и платок на лице; беглец — оранжевая роба.
    bandit: { base: '#2c2623', facemask: '#1d1d1f', collar: '#3a322d', zip: false },
    fugitive: { base: '#c8692a', patch: '#8f4a1e', collar: false, zip: false },
    // OTA (силовая броня, шлем по референсу: шапка с язычком, боковые пластины, большой светлый овальный визор в тёмной
    // рамке, щиток-шеврон): ALPHA — серо-синяя броня, визор — голубое стекло со светящейся полосой глаз, ранец;
    // KING (претор) — белая броня, красные полосы, серебристый визор без огня, баллон за спиной, красная кайма (crest).
    ota_alpha: { armor: '#6b7781', helmet: '#5c6873', trim: '#39424a', visor: '#74b2ca', eye: '#58d0ff', eyes: 2, acc: 'pack grenades', accMaybe: 'antenna lamp' },
    ota_king: { armor: '#eceae2', helmet: '#f1efe8', trim: '#9e1d18', visor: '#dfe5e9', eye: '#ff2a1a', eyes: 1, acc: 'tank bigPads grenades crest', accMaybe: '' },
    cremator: { style: 'cremator', coat: '#3a3833', skin: '#d8cfc4', mask: '#57544d', tank: '#6d7176', eye: '#b8e04a' },
  } as Partial<Record<ProfessionId, Record<string, string | boolean | number>>>,
} as const;

/** Рост тела против обычного человека (PAWN.size): легионеры (OTA, кроме санитара) крупнее. */
export function bodySizeOf(faction: FactionId, profession: ProfessionId | null | undefined): number {
  return faction === 'ota' && profession !== 'cremator' ? PAWN.size.legion : 1;
}
