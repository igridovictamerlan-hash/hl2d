/**
 * Вид домов изнутри (world/interior): макет — что игрок видит, «живой чертёж» — синька там, где он ещё не был; где был, но
 * сейчас не видит, — тот же макет под синей дымкой. Размеры — px мира. Ремонты (полы, стены, цвета мебели) — finishes.ts,
 * renovations.ts и renovationsPublic.ts.
 */
/** Краски макета: контур и срез стен, свет и тени, мебель, ткани, двери. */
export interface Palette {
  line: string; lw: number; cap: string; shadow: string; ao: string; light: string;
  wood: readonly string[]; woodD: string; metal: string; metalD: string; steel: string; white: string; whiteS: string;
  sheet: string; pillow: string; blanket: readonly string[]; sofa: readonly string[]; rug: readonly string[]; rugLine: string;
  kitchen: string; worktop: string; wardrobe: readonly string[];
  leaf: readonly string[]; pot: string; glass: string; water: string; books: readonly string[]; back: string; paper: string; lamp: string; dark: string;
  brass: string; red: string; sky: string; frame: string; door: string; goods: string; cloth: string; shoes: readonly string[]; coats: readonly string[]; curtain: string; piano: string;
}

export interface Ink { paper: string; line: string; mid: string; thin: string; hatch: string }

export const INTERIOR = {
  /**
   * Стена занимает клетку, но рисуется тоньше: пол заходит под неё сбоку, у южной стены и на чертеже (со всех сторон);
   * северная стена комнаты видна лицом, высотой face.
   */
  inset: { side: 5, south: 2, plan: 5 },
  face: 10,
  /**
   * Люди за казённой мебелью (world/interior/seating.ts): step — место на лавке, px; edge — от середины койки до её края; reach и bed — как
   * далеко от человека его стул и койка; time — садится и встаёт, с. Арестант днём: раз в change с решает — stand стоять, lie лежать (доли).
   */
  seat: { step: 16, edge: 3, reach: 32, bed: 42, time: 0.3, change: 45, stand: 0.25, lie: 0.15 },
  /** Холсты дома: пикселей на px мира — от и до; домов в памяти; масштаб сменился — перерисовать через settle с. */
  canvas: { min: 2, max: 4, keep: 4, settle: 0.35 },
  /**
   * Дом рисуется заранее, по кусочку за кадр, чтобы вход не дёргал игру: ms — сколько времени кадра на дом, к двери которого игрок
   * идёт (дойдёт за time с, пройдя от неё не дальше side px), rush — на дом, где крыша уже сходит, но закрыта ещё больше чем на roof.
   * Это время кода; видеокарта тратит на то же впятеро больше, поэтому числа такие маленькие.
   */
  ahead: { ms: 1, rush: 3, time: 0.8, side: 24, roof: 0.5 },
  /**
   * Товар лавок на макете: glyph — масштаб штуки; front — оборудование, у северной стены видное лицом (rows — середины рядов
   * от верха клетки, perRow штук на клетку); lift — высота верха, low — у южной стены; coat — вещь на вешалке: толщина, плечи,
   * длина; rack — полки за продавцом.
   */
  shop: {
    glyph: 0.8, front: ['shelf', 'fridge', 'pegboard'] as readonly string[], rows: [-1.2, 4.9, 11], perRow: 3,
    lift: { case: 8, stand: 8, gondola: 9, rail: 10, shelf: 9 } as Record<string, number>, low: 3, coat: [3, 6.8, 6.5] as const,
    rack: { top: 9, h: 13, rows: [-1.8, 3.6], d: 9, z: 8 },
  },
  /**
   * Заглянуть в окно с улицы (world/interior/peek.ts): стоит не дальше far px от стены и side px вбок от проёма, смотрит на него
   * (отклонение — до angle, рад). Видно веером из rays лучей на depth px вглубь; глаз — в толще стены, на eye px от комнаты (вплотную
   * — и у края far), вбок сдвигается на долю lean; веер заходит на стены (over). keep — насколько окно держится против соседнего, fade
   * — проявляется, с. Ближе soon px к окну, лицом к дому — дом рисуется заранее; уже смотрит, а дом не готов — по ms за кадр. dim — в комнате темнее, чем на улице (днём, ночью при лампе, ночью без света — умножением).
   */
  peek: {
    far: 44, side: 10, angle: 1.2, rays: 44, depth: 190, eye: [2, 8] as const, lean: 0.6, over: { face: 13, side: 4 }, keep: 8, fade: 0.22, soon: 72, ms: 7,
    dim: { day: [226, 230, 238], lamp: [255, 224, 176], dark: [44, 54, 88] } as Record<'day' | 'lamp' | 'dark', readonly [number, number, number]>,
    edge: 'rgba(235,244,250,0.30)', mask: 0.5,
  },
  /** Комнату знает — видел такую долю её пола; дальше она не синька, а макет под дымкой. */
  known: 0.45,
  /** Был, но сейчас не видно. */
  seen: 'rgba(12,30,58,0.5)',
  /** Кого мебель закрывает: искать вокруг человека на столько px. */
  behind: 26,
  /** Пятно от включённого торшера, экрана или огня на полу днём; их свет вечером (world/Lighting.ts) — по виду вещи, flicker — дрожит. */
  glow: 0.3,
  glows: {
    lamp: { color: [255, 206, 138], radius: 150, power: 1, flicker: 0 },
    tv: { color: [150, 190, 255], radius: 96, power: 0.7, flicker: 0.25 },
    fireplace: { color: [255, 150, 70], radius: 170, power: 1.1, flicker: 0.22 },
  } as Readonly<Record<string, { color: [number, number, number]; radius: number; power: number; flicker: number }>>,
  /** Белый макет — палитра «белой квартиры» и кисть по умолчанию. */
  model: {
    line: '#26272a', lw: 0.42, cap: '#ffffff', shadow: 'rgba(38,40,52,0.20)', ao: 'rgba(38,40,52,0.20)', light: 'rgba(255,255,255,0.40)',
    wood: ['#d9d3cb', '#cec7be', '#e2ddd6'], woodD: '#a49c93', metal: '#a9acaf', metalD: '#6d7073', steel: '#d5d8da', white: '#fbfbfa', whiteS: '#dcdddd',
    sheet: '#ffffff', pillow: '#ffffff', blanket: ['#dfe1e2', '#d2d5d7', '#e8e6e2', '#7f9fc4', '#dfe1e2', '#d9d6d0'], sofa: ['#cfd2d3', '#d8d9d8', '#c5c9cb', '#dcdad5'],
    rug: ['#e6e3dd', '#dcdedf', '#e9e5da', '#d9dcd9', '#e3dfd9'], rugLine: 'rgba(60,60,60,0.28)',
    kitchen: '#8fb0d2', worktop: '#f1efea', wardrobe: ['#cf6e6b', '#c65c5c', '#d17a74'],
    leaf: ['#a9b98f', '#bccaa5', '#93a67b'], pot: '#d6cdc3', glass: 'rgba(212,226,235,0.8)', water: '#dbe6ec',
    books: ['#c9c9c7', '#b2b4b6', '#dedbd5', '#a4a8ab', '#c65c5c', '#8fb0d2', '#ece9e3', '#bdbab4'], back: '#8d8a86', paper: '#ffffff', lamp: '#fff3c4', dark: '#4b4d50',
    brass: '#8a8a86', red: '#c65c5c', sky: '#e7eff4', frame: '#b8b3ab', door: '#f3f1ed', goods: '#e2ddd4', cloth: '#9db59a',
    shoes: ['#8a8c8f', '#c65c5c', '#6d7073'], coats: ['#c9cccd', '#8fb0d2', '#dedbd4', '#b7babb'], curtain: '#eef0f1', piano: '#5c5e62',
  } as Palette,
  /** Тень на пороге двери; кромка отделки вдоль боковых и южной стен — толщиной edge px. */
  sill: 'rgba(0,0,0,0.05)',
  /** Ширина створки окна, px: по ней ставится переплёт. */
  pane: 7,
  edge: 0.9,
  /**
   * Износ (Renovation.wear): доля клеток с пятном, трещиной или облезлым куском на каждую ступень; краски — штукатурка и дранка
   * под отставшими обоями, пятно, трещина.
   */
  wear: { wall: 0.11, floor: 0.07, plaster: '#a99e8a', lath: 'rgba(60,44,28,0.45)', curl: 'rgba(255,250,235,0.55)', stain: 'rgba(48,32,16,0.10)', crack: 'rgba(24,18,12,0.5)' },
  /** Синька. */
  plan: { paper: '#143a69', line: '#f0f6ff', mid: '#d5e4f7', thin: 'rgba(214,230,250,0.62)', hatch: 'rgba(214,230,250,0.45)' } as Ink,
} as const;
