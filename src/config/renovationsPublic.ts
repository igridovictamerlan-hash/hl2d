import { INTERIOR } from './interiorLook';
import { FLOOR, live, paint, panel, tiles, type FloorLook, type Renovation, type WallLook } from './finishes';

/** Ремонты лавок, кафе, общежитий и казённых зданий: у каждого дела — своя отделка (кому какой — PUBLIC_RENOVATE внизу). */

/** Общежитие: масляная краска по плечо цвета color — и в комнатах, и в коридоре. */
const dorm = (name: string, color: string, line: string, cap: string, door: string, blanket: readonly string[]): Renovation => {
  const wall: WallLook = { kind: 'plain', base: '#e1ddcb', ink: '#c7c2ae', low: paint(color, line, 5.4), skirt: '#5c4a38' };
  const wet: WallLook = { kind: 'plain', base: '#e6e6da', ink: '#cdcdbf', low: tiles('#d7e2d6', 'rgba(46,62,50,0.36)'), skirt: '#8f917f' };
  return {
    name, wear: 2, palette: live({ cap, door, blanket, kitchen: color, wood: ['#a47a4c', '#977043', '#ae855a'], curtain: '#dcd8bd', wardrobe: ['#93683f', '#865c36'], sofa: ['#6f6650', '#7c5744'] }),
    finish: {
      dry: { floor: FLOOR.minium, wall }, hall: { floor: FLOOR.terrazzo, wall }, common: { floor: FLOOR.linoBrown, wall },
      kitchen: { floor: FLOOR.metlakhCream, wall: wet }, bath: { floor: FLOOR.tileOld, wall: wet },
    },
  };
};

const CONCRETE_WALL: WallLook = { kind: 'concrete', base: '#a7a9a4', ink: 'rgba(30,32,32,0.34)', skirt: '#6f726e' };
/** Служебные комнаты ВС: линолеум и крашеный низ. */
const duty = (color: string, line: string, floor: FloorLook = FLOOR.linoBrown) => ({ floor, wall: { kind: 'plain', base: '#d8d7c6', ink: '#bfbeac', low: paint(color, line, 5), skirt: '#4b4a42' } satisfies WallLook });

export const PUBLIC_RENO = {
  dormGreen: dorm('Общежитие: зелёная панель', '#7f9f83', '#4a644f', '#bcbfae', '#dedac8', ['#667b8e', '#7c6b59', '#67795f']),
  dormBlue: dorm('Общежитие: синяя панель', '#7793ab', '#45607a', '#b9bfc2', '#dcdccf', ['#6b7a66', '#84604c', '#5f7390']),
  dormOchre: dorm('Общежитие: охра', '#c2a05e', '#80663a', '#cabd9f', '#e0d6bd', ['#5f7b93', '#7f8a5e', '#8c5240']),

  // ───────────────────────── Лавки ─────────────────────────
  shopUnion: {
    name: 'Союзный магазин', wear: 1,
    palette: live({ cap: '#cfcdb2', wood: ['#a98a4e', '#9c7e44', '#b5965b'], door: '#6f7a3f', kitchen: '#8b9650', worktop: '#d9dcd2', metal: '#9ba09b', back: '#4c4a34' }),
    finish: {
      dry: { floor: FLOOR.terrazzoGreen, wall: { kind: 'plain', base: '#ece7c8', ink: '#d4ceaa', low: tiles('#dbe0b8', 'rgba(70,76,36,0.34)'), trim: '#8b9650', skirt: '#6a7040' } },
      store: { floor: FLOOR.concrete, wall: { kind: 'plain', base: '#d3d0b9', ink: '#bab79f', low: paint('#8b9650', '#565e2f'), skirt: '#5f5e48' } },
    },
  },
  shopTobacco: {
    name: 'Табачная лавка: тёмный дуб', wear: 0,
    palette: live({ cap: '#a8957a', wood: ['#6e4327', '#633b21', '#7a4d2f'], woodD: '#3b2415', door: '#4a2f1d', kitchen: '#5f3b23', worktop: '#8a5c38', back: '#2c1b10', lamp: '#ffd98a', brass: '#d6ac57', curtain: '#6d7a4c' }),
    finish: {
      dry: { floor: FLOOR.herringWalnut, wall: { kind: 'damask', base: '#4e6148', ink: '#5b7053', low: panel('#6e4327', '#3f2616', 5), trim: '#c69d4e', skirt: '#3a2415' } },
    },
  },
  shopPharmacy: {
    name: 'Аптека: белый кафель и мята', wear: 0,
    palette: { ...INTERIOR.model, cap: '#fbfdfc', kitchen: '#8fc9b2', door: '#f1f6f3', back: '#7f9a90', red: '#3f9a78', wood: ['#d8e2dc', '#cfdad3', '#e2ebe6'], woodD: '#8fa79c', cloth: '#7cc2a6' },
    finish: {
      dry: { floor: FLOOR.tileWhite, wall: { kind: 'tile', base: '#eef5f2', ink: 'rgba(60,110,90,0.2)', trim: '#8fc9b2', skirt: '#8fc9b2' } },
      store: { floor: FLOOR.tileMint, wall: { kind: 'tile', base: '#e6f0eb', ink: 'rgba(60,110,90,0.2)', skirt: '#a9cdbd' } },
    },
  },
  shopBakery: {
    name: 'Булочная: охра и плитка', wear: 0,
    palette: live({ cap: '#ead7b4', wood: ['#c08a4f', '#b57f45', '#cb965c'], door: '#8a4f2c', kitchen: '#c78a4a', worktop: '#f1e3c6', back: '#6d4426', cloth: '#d9a05a', curtain: '#f4e4c0' }),
    finish: {
      dry: { floor: FLOOR.checkRed, wall: { kind: 'plain', base: '#f3dfb6', ink: '#e4cb98', low: tiles('#dc9a62', 'rgba(110,54,22,0.36)'), trim: '#a9582f', skirt: '#8a4f2c' } },
      store: { floor: FLOOR.metlakhRed, wall: { kind: 'tile', base: '#f3ead8', ink: 'rgba(120,80,40,0.24)', skirt: '#b98a5c' } },
    },
  },
  shopHardware: {
    name: 'Скобяная: железо и доски', wear: 2,
    palette: live({ cap: '#a9aba6', wood: ['#a27c50', '#957046', '#ad875c'], door: '#3f5262', kitchen: '#cf7d38', worktop: '#8d8f8c', metal: '#7d8890', metalD: '#465058', back: '#39434b' }),
    finish: {
      dry: { floor: FLOOR.concrete, wall: { kind: 'boards', base: '#b0a083', ink: 'rgba(44,36,24,0.42)', low: paint('#54687a', '#cf7d38', 4.6), skirt: '#33414c' } },
      store: { floor: FLOOR.concreteDark, wall: { kind: 'brick', base: '#9a5f4a', ink: '#b9ab98', skirt: '#5a4a40' } },
    },
  },
  shopTailor: {
    name: 'Ателье: бордо и орех', wear: 0,
    palette: live({ cap: '#cbb29a', wood: ['#7b4a2c', '#704224', '#875536'], woodD: '#46291a', door: '#6b3323', kitchen: '#7b3a35', worktop: '#caa06a', curtain: '#8c2f38', sofa: ['#8c2f38', '#7a5a34'], back: '#3a2015', frame: '#cfa653', brass: '#d9b25c' }),
    finish: {
      dry: { floor: FLOOR.herringHoney, wall: { kind: 'damask', base: '#a85e60', ink: '#b87072', low: panel('#7b4a2c', '#46291a', 4.6), trim: '#d0a858', skirt: '#42261a' } },
    },
  },
  shopSalon: {
    name: 'Салон «Верхний город»', wear: 0,
    palette: live({ cap: '#efeae0', wood: ['#e9e2d3', '#dfd6c4', '#f1ebdf'], woodD: '#a8987e', door: '#2f3f55', kitchen: '#33465f', worktop: '#f3eee4', curtain: '#33465f', sofa: ['#33465f', '#c9b182'], back: '#8d8371', frame: '#cfa653', brass: '#d9b25c' }),
    finish: {
      dry: { floor: FLOOR.herringLight, wall: { kind: 'stripes', base: '#efe7d6', ink: '#e2d6bd', low: panel('#f7f3ea', '#cdb98c', 4.4), trim: '#d0a858', skirt: '#f7f3ea' } },
    },
  },

  // ───────────────────────── Кафе ─────────────────────────
  cafeOak: {
    name: 'Кофейня: дубовые панели', wear: 1,
    palette: live({ cap: '#c9ad86', wood: ['#7a4c2d', '#6f4326', '#865737'], woodD: '#43291a', door: '#6b3a24', kitchen: '#6b4228', worktop: '#d8c49c', curtain: '#e9d3a0', sofa: ['#7d3b30'], cloth: '#96483b' }),
    finish: {
      dry: { floor: FLOOR.checkRed, wall: { kind: 'plain', base: '#e6c38d', ink: '#d8b078', low: panel('#7a4c2d', '#43291a', 5.4), trim: '#7a4c2d', skirt: '#3c2416' } },
      kitchen: { floor: FLOOR.metlakhRed, wall: { kind: 'tile', base: '#efe8d6', ink: 'rgba(100,70,40,0.26)', trim: '#b4603f', skirt: '#a87850' } },
    },
  },
  tavern: {
    name: 'Бар «Перекат»: кирпич, тёмный дуб и латунь', wear: 1,
    palette: live({
      cap: '#5b4535', wood: ['#7d4d29', '#714423', '#8a5830'], woodD: '#3b2413', door: '#4d2e19', kitchen: '#5b341b', worktop: '#9c602f', back: '#1f130b', frame: '#4a2c17',
      sofa: ['#742f29', '#3f5a43', '#6b3a24'], rug: ['#7b2b2a', '#2f5341', '#6e3a24'], curtain: '#7d2c2b', lamp: '#ffd084', brass: '#d3a24c', leaf: ['#4f7a42', '#618e4f', '#3f6636'], piano: '#3b2316', light: 'rgba(255,226,170,0.22)',
    }),
    finish: { dry: { floor: FLOOR.barBoards, wall: { kind: 'brick', base: '#8b4f3c', ink: '#b39a83', low: panel('#53321c', '#2b190c', 5.2), trim: '#3b2413', skirt: '#2b190c' } } },
  },
  cafeGreen: {
    name: 'Кафе Верхнего города: зелень и мрамор', wear: 0,
    palette: live({ cap: '#e5e2d6', wood: ['#ece6da', '#e2dbcc', '#f2ede3'], woodD: '#5a4632', door: '#2f5145', kitchen: '#2f5145', worktop: '#f0ebe1', curtain: '#ede3c8', sofa: ['#2f5145'], frame: '#cfa653', brass: '#d9b25c' }),
    finish: {
      dry: { floor: FLOOR.checkBlack, wall: { kind: 'plain', base: '#ece5d2', ink: '#dad1b8', low: panel('#36594c', '#1f3a30', 5.4), trim: '#cfa653', skirt: '#1f3a30' } },
      kitchen: { floor: FLOOR.tileWhite, wall: { kind: 'tile', base: '#eef0ea', ink: 'rgba(50,80,66,0.24)', trim: '#36594c', skirt: '#9db3a6' } },
    },
  },

  // ───────────────────────── Казённые здания ─────────────────────────
  nexus: {
    name: 'Управа: гранит, орех и латунь', wear: 0,
    palette: live({ cap: '#4d555b', wood: ['#6a452d', '#5f3c26', '#764f35'], woodD: '#38231a', door: '#59646c', metal: '#7f8a91', metalD: '#434c53', curtain: '#5b6d62', sofa: ['#3f4c44'], blanket: ['#5b6a70', '#66705a'], light: 'rgba(214,228,240,0.22)' }),
    finish: {
      dry: { floor: FLOOR.herringWalnut, wall: { kind: 'plain', base: '#a9ac93', ink: '#979a81', low: panel('#6a452d', '#38231a', 5), trim: '#c69d4e', skirt: '#2f1f17' } },
      hall: { floor: FLOOR.granite, wall: { kind: 'slabs', base: '#a3a59f', ink: 'rgba(38,42,46,0.42)', low: paint('#3f5a4e', '#c69d4e', 3.6), skirt: '#2b3432' } },
      guard: duty('#4f6a80', '#2f4252', FLOOR.linoGreen), barracks: duty('#5d7466', '#374a3f', FLOOR.linoGreen),
      holding: { floor: FLOOR.concrete, wall: { ...CONCRETE_WALL, low: paint('#5b6b72', '#c49a36', 4) } },
      class: { floor: FLOOR.herringWalnut, wall: { kind: 'plain', base: '#a9ac93', ink: '#979a81', low: panel('#6a452d', '#38231a', 5), trim: '#c69d4e', skirt: '#2f1f17' } },
      office: { floor: FLOOR.linoBrown, wall: { kind: 'plain', base: '#b9b89f', ink: '#a5a48a', low: panel('#6a452d', '#38231a', 4.6), skirt: '#2f1f17' } },
      chief: { floor: FLOOR.herringWalnut, wall: { kind: 'damask', base: '#6d7a68', ink: '#7d8a77', low: panel('#6a452d', '#38231a', 5), trim: '#c69d4e', skirt: '#2f1f17' } },
      lobby: { floor: FLOOR.granite, wall: { kind: 'slabs', base: '#a3a59f', ink: 'rgba(38,42,46,0.42)', low: paint('#3f5a4e', '#c69d4e', 3.6), skirt: '#2b3432' } },
      reception: { floor: FLOOR.tileOld, wall: { kind: 'plain', base: '#c6c9bd', ink: '#adb0a2', low: tiles('#9fb3a6', 'rgba(36,54,46,0.4)'), skirt: '#434d47' } },
      interrogation: { floor: FLOOR.concrete, wall: { kind: 'tile', base: '#c3cbc2', ink: 'rgba(40,56,46,0.34)', skirt: '#59645c' } },
      sally: { floor: FLOOR.concreteDark, wall: { ...CONCRETE_WALL, low: paint('#c49a36', '#2f2c26', 2.8) } }, store: { floor: FLOOR.concrete, wall: CONCRETE_WALL },
      armory: { floor: FLOOR.concreteDark, wall: { ...CONCRETE_WALL, low: paint('#b8433a', '#6e221c', 2.4) } },
      range: { floor: FLOOR.concrete, wall: { kind: 'brick', base: '#8d5f50', ink: '#b9ab98', low: paint('#4f6a80', '#2f4252', 3.4), skirt: '#40413c' } },
      cell: { floor: FLOOR.concreteDark, wall: { kind: 'plain', base: '#bfc1b4', ink: '#a4a698', low: paint('#66786b', '#3c4b41', 5.4), skirt: '#40453f' } },
    },
  },
  prison: {
    name: 'Тюрьма: бетон и зелёная краска', wear: 3,
    palette: live({ cap: '#6e736d', wood: ['#7d6a50', '#716047', '#89765b'], door: '#5c6863', metal: '#868c8c', metalD: '#4a5151', blanket: ['#6c7274', '#74705f'], light: 'rgba(220,232,238,0.18)' }),
    finish: {
      dry: { floor: FLOOR.concrete, wall: { kind: 'plain', base: '#cacbb9', ink: '#aeb09d', low: paint('#6d8a70', '#40563f', 5.6), skirt: '#424a43' } },
      cell: { floor: FLOOR.concreteDark, wall: { kind: 'plain', base: '#bcbdad', ink: '#9fa190', low: paint('#64806a', '#3a5040', 5.6), skirt: '#3a413b' } },
      office: { floor: FLOOR.linoBrown, wall: { kind: 'plain', base: '#d9d3b8', ink: '#c0b99d', low: panel('#7f5636', '#4a301d', 4.6), skirt: '#3f2b1d' } },
      guard: duty('#6d8a70', '#40563f'), reception: { floor: FLOOR.tileOld, wall: { kind: 'plain', base: '#d2d2c0', ink: '#b8b8a5', low: tiles('#a9bfa9', 'rgba(36,54,40,0.4)'), skirt: '#4b574d' } },
      store: { floor: FLOOR.concrete, wall: CONCRETE_WALL }, armory: { floor: FLOOR.concreteDark, wall: { ...CONCRETE_WALL, low: paint('#b8433a', '#6e221c', 2.4) } },
      sally: { floor: FLOOR.concreteDark, wall: { ...CONCRETE_WALL, low: paint('#c49a36', '#2f2c26', 2.8) } }, interrogation: { floor: FLOOR.concrete, wall: { kind: 'tile', base: '#c3cbc2', ink: 'rgba(40,56,46,0.34)', skirt: '#59655b' } },
    },
  },
  hospital: {
    name: 'Больница: белый кафель и мята', wear: 0,
    palette: { ...INTERIOR.model, cap: '#f4f8f5', door: '#eaf2ee', curtain: '#e3f0ea', blanket: ['#a9cfc0', '#9fc0d3', '#cfe0d8'], wood: ['#d9ded7', '#ced4cc', '#e3e8e1'] },
    finish: {
      dry: { floor: FLOOR.tileWhite, wall: { kind: 'plain', base: '#f4f6f1', ink: '#dfe4dc', low: tiles('#c5e3d5', 'rgba(50,110,86,0.26)', 6), skirt: '#8fbfa9' } },
      ward: { floor: { kind: 'lino', cols: ['#d3dfd2', '#bfd0c1'], line: 'rgba(60,90,72,0.22)' }, wall: { kind: 'plain', base: '#f3f3e8', ink: '#dedfce', low: paint('#bcd9cb', '#84ab98', 5), skirt: '#8fbfa9' } },
      hub: { floor: FLOOR.tileMint, wall: { kind: 'tile', base: '#eef5f1', ink: 'rgba(50,110,86,0.2)', trim: '#8fc9b2', skirt: '#8fbfa9' } },
    },
  },
  academy: {
    name: 'Академия: паркет и бурые панели', wear: 1,
    palette: live({ cap: '#b4a585', wood: ['#96653c', '#895a33', '#a27147'], door: '#5d4a38', curtain: '#d8c596', blanket: ['#5d7088', '#6d7a5a'], metalD: '#4b5358' }),
    finish: {
      dry: { floor: FLOOR.terrazzo, wall: { kind: 'plain', base: '#e6d9b3', ink: '#d2c395', low: panel('#7f5433', '#48301c', 5), trim: '#a07c46', skirt: '#3f2a1a' } },
      class: { floor: FLOOR.herringHoney, wall: { kind: 'plain', base: '#dbd3ac', ink: '#c7be93', low: panel('#7f5433', '#48301c', 5), trim: '#a07c46', skirt: '#3f2a1a' } },
      barracks: { floor: FLOOR.minium, wall: { kind: 'plain', base: '#dfdccb', ink: '#c5c2af', low: paint('#64809a', '#3b5269', 5.4), skirt: '#4a3c30' } },
      office: { floor: FLOOR.herringWalnut, wall: { kind: 'plain', base: '#9aa585', ink: '#89946f', low: panel('#7a4c2d', '#43291a', 5), trim: '#c69d4e', skirt: '#3a2415' } },
      range: { floor: FLOOR.concrete, wall: { kind: 'brick', base: '#a4664f', ink: '#c9baa4', low: paint('#54687a', '#33424f', 3.4), skirt: '#4b4640' } },
      mess: { floor: FLOOR.metlakhRed, wall: { kind: 'plain', base: '#eee6cd', ink: '#d9cfae', low: tiles('#dfe5d2', 'rgba(70,84,56,0.3)'), trim: '#b4603f', skirt: '#8a6a4c' } },
    },
  },
  arsenal: {
    name: 'Склад: бетон и жёлтая черта', wear: 1,
    palette: live({ cap: '#686f73', wood: ['#8a6f4a', '#7e6440', '#967b56'], door: '#58646b', metal: '#7d878c', metalD: '#434c52', light: 'rgba(220,232,240,0.18)' }),
    finish: {
      dry: { floor: FLOOR.concrete, wall: { ...CONCRETE_WALL, low: paint('#c49a36', '#33302a', 2.6) } },
      depot: { floor: FLOOR.concreteDark, wall: { ...CONCRETE_WALL, base: '#999c98', low: paint('#c49a36', '#33302a', 2.6) } },
      vault: { floor: FLOOR.granite, wall: { kind: 'slabs', base: '#767e84', ink: 'rgba(16,20,24,0.5)', low: paint('#b8433a', '#5f1d18', 2.4), skirt: '#2d3338' } },
      issue: duty('#6f7d5c', '#434d36'), office: { floor: FLOOR.linoBrown, wall: { kind: 'plain', base: '#d5d0b6', ink: '#bdb79b', low: panel('#7f5a38', '#48321f', 4.6), skirt: '#3f2d1e' } },
      guard: duty('#5f748a', '#38495a'), mess: { floor: FLOOR.checkOlive, wall: { kind: 'plain', base: '#e4dfc8', ink: '#ccc6ab', low: tiles('#d3d8bd', 'rgba(66,70,40,0.34)'), skirt: '#6d6a50' } },
      workshop: { floor: FLOOR.tarred, wall: { kind: 'brick', base: '#9b6350', ink: '#bfb09c', low: paint('#54687a', '#33424f', 4), skirt: '#453a33' } },
    },
  },
  unionHq: {
    name: 'Штаб ТС: оливка и светлая доска', wear: 1,
    palette: live({ cap: '#cfc7a4', wood: ['#b3854f', '#a77a46', '#be915c'], door: '#7a8244', kitchen: '#8b9650', curtain: '#efe5bd', sofa: ['#7f8a4a', '#a37a45'], rug: ['#7f8a4a', '#a3683c'] }),
    finish: {
      dry: { floor: FLOOR.terrazzoGreen, wall: { kind: 'plain', base: '#efe8c6', ink: '#d9d1a8', low: paint('#98a35c', '#5e6735', 5), trim: '#c2a05e', skirt: '#575a34' } },
      office: { floor: FLOOR.herringHoney, wall: { kind: 'stripes', base: '#e3dcb6', ink: '#d6cda1', low: panel('#a3733f', '#6a4826', 4.6), trim: '#c2a05e', skirt: '#5c3f24' } },
      lounge: { floor: FLOOR.honey, wall: { kind: 'plain', base: '#dfc48c', ink: '#cfb277', low: panel('#a3733f', '#6a4826', 4.6), trim: '#8b9650', skirt: '#5c3f24' } },
      mess: { floor: FLOOR.checkOlive, wall: { kind: 'plain', base: '#f1ebd2', ink: '#dcd4b4', low: tiles('#dbe0b8', 'rgba(70,76,36,0.34)'), trim: '#8b9650', skirt: '#6a7040' } },
      production: { floor: FLOOR.concrete, wall: { kind: 'brick', base: '#b0705a', ink: '#d2c4ae', low: paint('#98a35c', '#5e6735', 4), skirt: '#4f5134' } },
    },
  },
  canteen: {
    name: 'Столовая: метлах и кафель', wear: 1,
    palette: live({ cap: '#d9cfb4', wood: ['#b98a52', '#ad7f49', '#c4965e'], door: '#8a5a38', kitchen: '#a9b98c', curtain: '#f1e6c4' }),
    finish: { dry: { floor: FLOOR.metlakhRed, wall: { kind: 'plain', base: '#f2ead2', ink: '#ddd2b1', low: tiles('#e3ebdb', 'rgba(70,90,66,0.3)', 6), trim: '#b4603f', skirt: '#8a6a4c' } } },
  },
  outpost: {
    name: 'КПП: доски под хаки', wear: 2,
    palette: live({ cap: '#77776a', wood: ['#7c7458', '#70684d', '#888064'], door: '#5a5f52', metal: '#7d8588', metalD: '#444c50' }),
    finish: { dry: { floor: FLOOR.tarred, wall: { kind: 'boards', base: '#8f8f74', ink: 'rgba(34,36,24,0.46)', low: paint('#6f7158', '#3f4132', 4), skirt: '#3f4132' } } },
  },
  turbine: {
    name: 'Машинный зал: метлах и голубой кафель', wear: 1,
    palette: live({ cap: '#a3aaab', door: '#4f6670', metal: '#8f9b9f', metalD: '#4a565b' }),
    finish: { dry: { floor: FLOOR.metlakhRed, wall: { kind: 'plain', base: '#e2e5de', ink: '#c8ccc3', low: tiles('#a5c2c8', 'rgba(36,64,72,0.34)', 6), trim: '#4f6670', skirt: '#4f6670' } } },
  },
  shed: {
    name: 'Пакгауз: кирпич и бетон', wear: 3,
    palette: live({ cap: '#98948a', door: '#5f5748', wood: ['#87704f', '#7b6545', '#937c5b'] }),
    finish: { dry: { floor: FLOOR.concrete, wall: { kind: 'brick', base: '#98604c', ink: '#bdae9a', skirt: '#574b42' } } },
  },
} satisfies Record<string, Renovation>;

type PublicId = keyof typeof PUBLIC_RENO;

export const PUBLIC_RENOVATE = {
  dorm: ['dormGreen', 'dormBlue', 'dormOchre'] as readonly PublicId[],
  /** Комнаты общежития: '' — как во всём доме, иначе жильцы поклеили своё. */
  dormRoom: ['', '', '', 'faded', '', 'limewash', '', 'flowers', '', 'news'] as const,
  /** Лавка — по товару (facade.sub). */
  shop: { cwu: 'shopUnion', tobacco: 'shopTobacco', pharmacy: 'shopPharmacy', bakery: 'shopBakery', hardware: 'shopHardware', tailor: 'shopTailor', tailor_up: 'shopSalon' } as Record<string, PublicId>,
  bar: 'tavern' as PublicId,
  cafe: { slum: 'cafeOak', old: 'cafeOak', upper: 'cafeGreen' } as Record<string, PublicId>,
  /** Казённое здание — по зоне. */
  civic: {
    nexus: 'nexus', cells: 'nexus', prison: 'prison', hospital: 'hospital', academy: 'academy', arsenal: 'arsenal', cwu_hq: 'unionHq', canteen: 'canteen', checkpoint: 'outpost', restricted: 'outpost', entry: 'outpost',
    ges: 'turbine', industrial: 'shed',
  } as Record<string, PublicId>,
} as const;
