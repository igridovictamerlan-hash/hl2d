import { INTERIOR } from './interiorLook';
import { FLOOR, live, paint, panel, tiles, type Renovation } from './finishes';
import { PUBLIC_RENO, PUBLIC_RENOVATE } from './renovationsPublic';

/**
 * Ремонты квартир: чем отделаны, какого цвета мебель, ткани и двери, насколько изношены. Белый макет (`white`) — только один
 * из них. Кому какой — RENOVATE внизу, выбор — world/interior/renovation.ts.
 */

/** Белый макет — чертёжная квартира: светлые доски, гладкие стены, синяя кухня. */
const WHITE: Renovation = {
  name: 'Белая квартира', palette: INTERIOR.model, wear: 0,
  finish: {
    dry: { floor: { kind: 'boards', cols: ['#e9e2da', '#e5ddd4', '#ece6df'], line: 'rgba(60,54,48,0.24)' }, wall: { kind: 'plain', base: '#e4e3e0', ink: '#d8d7d3', skirt: '#cfcfcc' } },
    alt: { floor: { kind: 'parquet', cols: ['#ebe3d9', '#e4dbd0', '#e8e0d6'], line: 'rgba(60,54,48,0.24)' }, wall: { kind: 'plain', base: '#e4e3e0', ink: '#d8d7d3', skirt: '#cfcfcc' } },
    kitchen: { floor: { kind: 'checker', cols: ['#f1f1ef', '#d5d8da'], line: 'rgba(60,54,48,0.24)' }, wall: { kind: 'tile', base: '#dfe5e9', ink: 'rgba(60,70,80,0.2)', skirt: '#cfcfcc' } },
    bath: { floor: { kind: 'tile', cols: ['#f3f5f6'], line: 'rgba(60,54,48,0.24)' }, wall: { kind: 'tile', base: '#dfe5e9', ink: 'rgba(60,70,80,0.2)', skirt: '#cfcfcc' } },
    store: { floor: { kind: 'concrete', cols: ['#e6e6e4'], line: 'rgba(60,54,48,0.24)' }, wall: { kind: 'plain', base: '#e4e3e0', ink: '#d8d7d3', skirt: '#cfcfcc' } },
  },
};

const RENO = {
  white: WHITE,

  // ───────────────────────── Нижний город ─────────────────────────
  barrack: {
    name: 'Барак: вагонка и горбыль', wear: 3,
    palette: live({ cap: '#a89b84', wood: ['#8c6e4c', '#7f6241', '#98795a'], woodD: '#4f3c28', door: '#735a3e', kitchen: '#8a7a62', curtain: '#b9ac92', blanket: ['#6d6a5e', '#7a5a48', '#5c6a72'], rug: ['#75604a', '#6a6454'], sheet: '#d8d1c0', pillow: '#ddd6c6', worktop: '#9a8468', wardrobe: ['#7a5d40', '#6d5237'], sofa: ['#6e5a48', '#5f6152'] }),
    finish: {
      dry: { floor: FLOOR.rough, wall: { kind: 'boards', base: '#a08c6d', ink: 'rgba(44,30,16,0.5)', skirt: '#5f4b36' } },
      kitchen: { floor: FLOOR.tarred, wall: { kind: 'boards', base: '#93806a', ink: 'rgba(40,28,16,0.5)', skirt: '#55432f' } },
      bath: { floor: FLOOR.concrete, wall: { kind: 'boards', base: '#8d8672', ink: 'rgba(34,30,20,0.5)', skirt: '#4f4636' } },
    },
  },
  news: {
    name: 'Газеты вместо обоев', wear: 3,
    palette: live({ cap: '#b8ac94', wood: ['#96683f', '#8a5d37', '#a3744a'], door: '#7c8b78', kitchen: '#7f9688', curtain: '#cdbf9f', blanket: ['#7a5546', '#656c5a', '#5d6d80'], rug: ['#7d4a3a', '#6d6a4c'], sheet: '#ddd5c3', worktop: '#b39c78' }),
    finish: {
      dry: { floor: FLOOR.minium, wall: { kind: 'news', base: '#d9cca9', ink: 'rgba(58,48,36,0.62)', skirt: '#6d4a30' } },
      kitchen: { floor: FLOOR.minium, wall: { kind: 'plain', base: '#cfc9b6', ink: '#b9b29d', low: paint('#7f9688', '#4a5d52'), skirt: '#5e402b' } },
      bath: { floor: FLOOR.tileOld, wall: { kind: 'plain', base: '#c9c4b3', ink: '#b2ac9a', low: paint('#7f9688', '#4a5d52'), skirt: '#5e5648' } },
    },
  },
  faded: {
    name: 'Выцветшие обои и линолеум', wear: 2, carpet: true,
    palette: live({ cap: '#c3b8a2', wood: ['#a07048', '#93653e', '#ab7c54'], door: '#dcd6c4', kitchen: '#b7bfa0', curtain: '#d9c79c', blanket: ['#8d5a4c', '#6f7f5e', '#5d7490'], sofa: ['#8a5f48', '#6c7658'], rug: ['#8b4438', '#6f6a45'] }),
    finish: {
      dry: { floor: FLOOR.linoBrown, wall: { kind: 'floral', base: '#c9c09c', ink: 'rgba(150,88,70,0.62)', ink2: 'rgba(96,116,76,0.6)', trim: '#a3855c', skirt: '#73513a' } },
      alt: { floor: FLOOR.ochre, wall: { kind: 'stripes', base: '#c6b7a6', ink: '#b5a08f', trim: '#97735c', skirt: '#73513a' } },
      kitchen: { floor: FLOOR.linoBrown, wall: { kind: 'plain', base: '#ddd8c6', ink: '#c6c0ac', low: paint('#9fb08f', '#647556'), skirt: '#5f4a35' } },
      bath: { floor: FLOOR.tileOld, wall: { kind: 'plain', base: '#d8d4c4', ink: '#c0bba9', low: tiles('#cfd8cf', 'rgba(50,64,54,0.35)'), skirt: '#8d8877' } },
    },
  },
  limewash: {
    name: 'Побелка с синькой', wear: 2,
    palette: live({ cap: '#cdcec6', wood: ['#a5774c', '#996b42', '#b08459'], door: '#e4e2d8', kitchen: '#7fa3b8', curtain: '#e9e4d6', blanket: ['#5f7c9a', '#93544a', '#b3995f'], rug: ['#9b4a3e', '#4f6c86'], sofa: ['#5e748a', '#85604a'], cloth: '#58748c' }),
    finish: {
      dry: { floor: FLOOR.minium, wall: { kind: 'plain', base: '#e2e7e6', ink: '#ccd3d2', low: paint('#7ea0b4', '#45647a', 4.6), skirt: '#7f4530' } },
      kitchen: { floor: FLOOR.minium, wall: { kind: 'plain', base: '#e6e9e6', ink: '#d0d5d1', low: paint('#8fb0bd', '#4d6d7b', 4.6), skirt: '#7f4530' } },
      bath: { floor: FLOOR.metlakhCream, wall: { kind: 'plain', base: '#dfe4e2', ink: '#c9cfcc', low: paint('#7ea0b4', '#45647a', 6), skirt: '#6a7378' } },
    },
  },
  bricks: {
    name: 'Содрано до кирпича', wear: 3,
    palette: live({ cap: '#b0a08f', wood: ['#8f6f50', '#836344', '#9b7b5c'], door: '#5f6b70', kitchen: '#7c7467', curtain: '#a99f8c', blanket: ['#5d6068', '#7a5547', '#6b6c52'], rug: ['#6d5648', '#5c5f58'], sofa: ['#5f5a54', '#6e5a48'], worktop: '#8f8a80' }),
    finish: {
      dry: { floor: FLOOR.concrete, wall: { kind: 'brick', base: '#a5654e', ink: '#cbbca6', skirt: '#6d5a4a' } },
      kitchen: { floor: FLOOR.concrete, wall: { kind: 'brick', base: '#98604c', ink: '#c2b49f', low: paint('#8f978f', '#5a615a', 4), skirt: '#625245' } },
      bath: { floor: FLOOR.concreteDark, wall: { kind: 'concrete', base: '#a8a59c', ink: 'rgba(40,38,34,0.35)', skirt: '#77746b' } },
    },
  },
  communal: {
    name: 'Коммуналка: масляная краска', wear: 2,
    palette: live({ cap: '#bfb9a8', wood: ['#9d7148', '#90663f', '#a87d54'], door: '#d9d4c2', kitchen: '#93a88c', curtain: '#d8ceb2' }),
    finish: {
      dry: { floor: FLOOR.minium, wall: { kind: 'plain', base: '#dedac9', ink: '#c5c0ac', low: paint('#7f9a80', '#4b604d', 5.4), skirt: '#5f4632' } },
      hall: { floor: FLOOR.minium, wall: { kind: 'plain', base: '#dedac9', ink: '#c5c0ac', low: paint('#7f9a80', '#4b604d', 5.4), skirt: '#5f4632' } },
      kitchen: { floor: FLOOR.linoBrown, wall: { kind: 'plain', base: '#dcd8c6', ink: '#c3bea9', low: paint('#8aa389', '#526852', 5.4), skirt: '#5f4632' } },
      bath: { floor: FLOOR.tileOld, wall: { kind: 'plain', base: '#d6d2c2', ink: '#bdb8a6', low: tiles('#c9d6cb', 'rgba(46,62,50,0.38)'), skirt: '#837e6e' } },
      store: { floor: FLOOR.concrete, wall: { kind: 'plain', base: '#c9c4b4', ink: '#b0ab9a', skirt: '#7a7566' } },
    },
  },

  // ───────────────────────── Старый город ─────────────────────────
  flowers: {
    name: 'Обои в цветочек и паркет', wear: 1, carpet: true,
    palette: live({ cap: '#dbcfb8', wood: ['#97613a', '#8a5732', '#a36c44'], woodD: '#553621', door: '#e8dfca', kitchen: '#bccaa0', curtain: '#ecd9a6', sofa: ['#96483b', '#74804f', '#a37a45'], blanket: ['#9c4f42', '#748758', '#c09a54'], rug: ['#93372f', '#7d3a2c'], wardrobe: ['#8f5c37', '#81502e'] }),
    finish: {
      dry: { floor: FLOOR.herringHoney, wall: { kind: 'floral', base: '#ead9ad', ink: 'rgba(188,96,66,0.8)', ink2: 'rgba(110,132,78,0.8)', trim: '#b67e4e', skirt: '#74482a' } },
      alt: { floor: FLOOR.herringHoney, wall: { kind: 'floral', base: '#dfdcc0', ink: 'rgba(120,128,176,0.75)', ink2: 'rgba(110,132,78,0.75)', trim: '#8f9a78', skirt: '#74482a' } },
      kitchen: { floor: FLOOR.checkGreen, wall: { kind: 'plain', base: '#eee8d5', ink: '#d8d1bb', low: tiles('#dfe8d0', 'rgba(70,90,54,0.3)'), skirt: '#8a7a5e' } },
      bath: { floor: FLOOR.metlakhCream, wall: { kind: 'tile', base: '#e6ebdf', ink: 'rgba(70,90,64,0.28)', skirt: '#9aa08a' } },
    },
  },
  sage: {
    name: 'Шалфей в полоску', wear: 1,
    palette: live({ cap: '#d3cfb9', wood: ['#8a5e3a', '#7d5432', '#976a45'], door: '#efe9d8', kitchen: '#a9b88e', curtain: '#f1e9cf', sofa: ['#7d8557', '#a88653', '#8f5f49'], blanket: ['#8b9762', '#c1a261', '#a05a48'], rug: ['#6f7f50', '#8e5f3c'] }),
    finish: {
      dry: { floor: FLOOR.walnut, wall: { kind: 'stripes', base: '#c7ceac', ink: '#b3bd95', trim: '#8a9669', skirt: '#f0ead9' } },
      alt: { floor: FLOOR.walnut, wall: { kind: 'floral', base: '#d8d8bd', ink: 'rgba(164,112,92,0.75)', ink2: 'rgba(100,124,76,0.75)', trim: '#8a9669', skirt: '#f0ead9' } },
      kitchen: { floor: FLOOR.checkOlive, wall: { kind: 'plain', base: '#eee9d6', ink: '#d9d3bd', low: tiles('#d3dbbb', 'rgba(78,88,48,0.32)'), skirt: '#f0ead9' } },
      bath: { floor: FLOOR.tileMint, wall: { kind: 'tile', base: '#d9e7dc', ink: 'rgba(54,88,68,0.28)', trim: '#7f9e88', skirt: '#a9bfae' } },
    },
  },
  terracotta: {
    name: 'Терракота', wear: 1, carpet: true,
    palette: live({ cap: '#d9c6ae', wood: ['#9b6237', '#8d572f', '#a86e42'], door: '#f0e5d0', kitchen: '#d8b27c', curtain: '#f1dfb6', sofa: ['#5f7560', '#8b5038', '#a9854c'], blanket: ['#a65a3f', '#6d8463', '#c89c52'], rug: ['#5d7058', '#93402f'] }),
    finish: {
      dry: { floor: FLOOR.honey, wall: { kind: 'plain', base: '#dba37b', ink: '#cc8f66', trim: '#f0e2c8', skirt: '#f0e2c8' } },
      alt: { floor: FLOOR.honey, wall: { kind: 'stripes', base: '#ead0a8', ink: '#dfbf92', trim: '#c48459', skirt: '#f0e2c8' } },
      kitchen: { floor: FLOOR.metlakhRed, wall: { kind: 'plain', base: '#f0e2c6', ink: '#dccba8', low: tiles('#e7c9a0', 'rgba(120,70,34,0.32)'), skirt: '#b77a50' } },
      bath: { floor: FLOOR.metlakhCream, wall: { kind: 'tile', base: '#efe3d0', ink: 'rgba(120,80,50,0.28)', trim: '#c9835c', skirt: '#cdb99c' } },
    },
  },
  bluebell: {
    name: 'Голубая комната', wear: 1,
    palette: live({ cap: '#cfd3d2', wood: ['#b0834f', '#a47746', '#bb905e'], door: '#f1efe6', kitchen: '#89aac0', curtain: '#eef0ea', sofa: ['#4f6d8c', '#a78a55', '#6f7f8c'], blanket: ['#5f82a6', '#c8a65e', '#9a5a4e'], rug: ['#496a8a', '#8d4a3f'], cloth: '#4f6d8c' }),
    finish: {
      dry: { floor: FLOOR.pine, wall: { kind: 'stripes', base: '#c3d3dc', ink: '#aec3cf', trim: '#7f9cb0', skirt: '#f1efe6' } },
      alt: { floor: FLOOR.pine, wall: { kind: 'floral', base: '#dde4e2', ink: 'rgba(84,120,156,0.8)', ink2: 'rgba(104,132,96,0.7)', trim: '#7f9cb0', skirt: '#f1efe6' } },
      kitchen: { floor: { kind: 'checker', cols: ['#ece9dd', '#7f9db2'], line: 'rgba(40,56,70,0.3)' }, wall: { kind: 'plain', base: '#f0eee4', ink: '#dcd9cc', low: tiles('#c9dce6', 'rgba(50,80,100,0.3)'), skirt: '#f1efe6' } },
      bath: { floor: FLOOR.metlakhBlue, wall: { kind: 'tile', base: '#d5e4eb', ink: 'rgba(48,80,102,0.3)', trim: '#5f86a0', skirt: '#a9c0cc' } },
    },
  },
  study: {
    name: 'Профессорский кабинет', wear: 0,
    palette: live({ cap: '#c4bba4', wood: ['#7f4d2c', '#734424', '#8b5835'], woodD: '#44291a', door: '#7a4a2b', kitchen: '#7f8d68', curtain: '#8d3f36', sofa: ['#7d4a30', '#6b3f2a', '#5f6b4a'], blanket: ['#7b3a34', '#4f6a55', '#a98549'], rug: ['#7f2f2b', '#5b3b2a'], wardrobe: ['#754626', '#683d20'], frame: '#c09a4e' }),
    finish: {
      dry: { floor: FLOOR.herringWalnut, wall: { kind: 'damask', base: '#617a60', ink: '#6f8a6c', low: panel('#8a5a36', '#56351e', 4.6), trim: '#c09a4e', skirt: '#4d2f1c' } },
      alt: { floor: FLOOR.herringWalnut, wall: { kind: 'plain', base: '#7e8c6d', ink: '#6f7d5f', low: panel('#8a5a36', '#56351e', 4.6), trim: '#c09a4e', skirt: '#4d2f1c' } },
      hall: { floor: FLOOR.herringWalnut, wall: { kind: 'plain', base: '#d9ceb0', ink: '#c5b996', low: panel('#8a5a36', '#56351e', 4.6), skirt: '#4d2f1c' } },
      kitchen: { floor: FLOOR.checkBlack, wall: { kind: 'plain', base: '#eae2cc', ink: '#d5ccb3', low: tiles('#c5cfae', 'rgba(60,74,42,0.34)'), skirt: '#5f4a30' } },
      bath: { floor: FLOOR.checkBlack, wall: { kind: 'tile', base: '#dfe3d8', ink: 'rgba(56,66,54,0.3)', trim: '#4f6a55', skirt: '#4f6a55' } },
    },
  },

  // ───────────────────────── Верхний город ─────────────────────────
  empire: {
    name: 'Ампир: штоф и лепнина', wear: 0,
    palette: live({ cap: '#efe8d8', wood: ['#743a26', '#69321f', '#80452f'], woodD: '#3f1f14', door: '#f4eee0', kitchen: '#ebe2cd', worktop: '#d9d4c8', curtain: '#97323b', sofa: ['#8b2f38', '#7b2831', '#b08a4a'], blanket: ['#8b2f38', '#c3a25c', '#3f5a78'], rug: ['#8a2c2c', '#7a2a30'], rugLine: 'rgba(240,210,140,0.6)', wardrobe: ['#6f3623', '#63301e'], frame: '#cfa653', brass: '#d9b25c' }),
    finish: {
      dry: { floor: FLOOR.herringRed, wall: { kind: 'damask', base: '#ecdcb6', ink: '#dcc48f', low: panel('#f5efe0', '#cdb98c', 4.4), trim: '#d0a858', skirt: '#f7f2e6' } },
      alt: { floor: FLOOR.herringRed, wall: { kind: 'damask', base: '#c9d3cf', ink: '#b3c1bd', low: panel('#f5efe0', '#cdb98c', 4.4), trim: '#d0a858', skirt: '#f7f2e6' } },
      hall: { floor: FLOOR.checkBlack, wall: { kind: 'plain', base: '#f0e6cf', ink: '#ddd0b2', low: panel('#f5efe0', '#cdb98c', 4.4), trim: '#d0a858', skirt: '#f7f2e6' } },
      kitchen: { floor: FLOOR.marble, wall: { kind: 'tile', base: '#f1ebdc', ink: 'rgba(130,104,62,0.26)', trim: '#d0a858', skirt: '#cfc2a4' } },
      bath: { floor: FLOOR.marble, wall: { kind: 'slabs', base: '#e9e2d4', ink: 'rgba(130,112,84,0.4)', trim: '#d0a858', skirt: '#cbbfa6' } },
    },
  },
  navy: {
    name: 'Синий с латунью', wear: 0,
    palette: live({ cap: '#e4e6e6', wood: ['#a06b3d', '#946034', '#ad7848'], door: '#f3f1ea', kitchen: '#33506e', worktop: '#ece6da', curtain: '#e9e2d0', sofa: ['#2f4d6d', '#a9683c', '#3b5a7a'], blanket: ['#34557a', '#d5c7a4', '#a9683c'], rug: ['#2e4a68', '#a9683c'], rugLine: 'rgba(230,205,150,0.55)', wardrobe: ['#2f4a67', '#94603a'], frame: '#c9a254', brass: '#d9b25c' }),
    finish: {
      dry: { floor: FLOOR.herringHoney, wall: { kind: 'plain', base: '#eceae2', ink: '#dad8ce', low: panel('#3a5876', '#223a52', 5), trim: '#c9a254', skirt: '#26405a' } },
      alt: { floor: FLOOR.herringHoney, wall: { kind: 'stripes', base: '#4a6884', ink: '#40607c', trim: '#c9a254', skirt: '#f3f1ea' } },
      kitchen: { floor: { kind: 'checker', cols: ['#f0ede4', '#4a647e'], line: 'rgba(30,44,60,0.3)' }, wall: { kind: 'tile', base: '#f0efe8', ink: 'rgba(60,76,92,0.24)', trim: '#33506e', skirt: '#33506e' } },
      bath: { floor: FLOOR.checkBlack, wall: { kind: 'tile', base: '#e9edee', ink: 'rgba(50,70,88,0.26)', trim: '#33506e', skirt: '#33506e' } },
    },
  },
  olive: {
    name: 'Олива и светлый дуб', wear: 0,
    palette: live({ cap: '#e2dfcf', wood: ['#caa572', '#c09a67', '#d3b081'], woodD: '#8a6a42', door: '#f2eee0', kitchen: '#7c8862', worktop: '#efe9da', curtain: '#f2ecdc', sofa: ['#d6c9ab', '#8d9770', '#b98d5e'], blanket: ['#8d9770', '#dccfae', '#b5794f'], rug: ['#d8caa6', '#8a946b'], rugLine: 'rgba(96,84,48,0.4)', wardrobe: ['#c5a06c', '#b9935f'] }),
    finish: {
      dry: { floor: FLOOR.herringLight, wall: { kind: 'plain', base: '#a3ab86', ink: '#939b77', trim: '#f2ecdc', skirt: '#f2ecdc' } },
      alt: { floor: FLOOR.herringLight, wall: { kind: 'stripes', base: '#e3dcc4', ink: '#d6cdb0', trim: '#a3ab86', skirt: '#f2ecdc' } },
      kitchen: { floor: FLOOR.checkOlive, wall: { kind: 'tile', base: '#f0ecdf', ink: 'rgba(90,92,60,0.26)', trim: '#7c8862', skirt: '#cbc6ac' } },
      bath: { floor: FLOOR.tileMint, wall: { kind: 'tile', base: '#dfe6d6', ink: 'rgba(70,90,58,0.28)', trim: '#7c8862', skirt: '#a9b492' } },
    },
  },
  powder: {
    name: 'Пудра и мрамор', wear: 0,
    palette: live({ cap: '#efe6df', wood: ['#efe9dd', '#e6dfd1', '#f4efe5'], woodD: '#b9ab96', door: '#f7f2ea', kitchen: '#e6d3c6', worktop: '#f3eee6', curtain: '#f2e2d8', sofa: ['#c48d82', '#a5746c', '#d9c4b2'], blanket: ['#c99a8e', '#efe4d6', '#8fa39a'], rug: ['#c9968a', '#d8c7b2'], rugLine: 'rgba(120,70,60,0.35)', wardrobe: ['#efe7da', '#e5d6c8'], frame: '#cfa95c', brass: '#d9b25c' }),
    finish: {
      dry: { floor: FLOOR.herringLight, wall: { kind: 'plain', base: '#e6c8bb', ink: '#dbb8a9', low: panel('#f7f2ea', '#d8c8b8', 4), trim: '#f7f2ea', skirt: '#f7f2ea' } },
      alt: { floor: FLOOR.herringLight, wall: { kind: 'damask', base: '#ead9d0', ink: '#dfc6ba', trim: '#cfa95c', skirt: '#f7f2ea' } },
      hall: { floor: FLOOR.marble, wall: { kind: 'plain', base: '#ecd9cd', ink: '#dfc7b8', trim: '#f7f2ea', skirt: '#f7f2ea' } },
      kitchen: { floor: FLOOR.marble, wall: { kind: 'tile', base: '#f6efe9', ink: 'rgba(140,96,84,0.24)', trim: '#cfa95c', skirt: '#e0cfc2' } },
      bath: { floor: FLOOR.marble, wall: { kind: 'slabs', base: '#efe4dc', ink: 'rgba(150,110,96,0.36)', trim: '#cfa95c', skirt: '#dccabd' } },
    },
  },

  // ───────────────────────── Подъезды ─────────────────────────
  stairs: {
    name: 'Подъезд: метлах и панель', wear: 1,
    palette: live({ cap: '#d0c7b2', door: '#8a5c3a' }),
    finish: {
      dry: { floor: FLOOR.metlakhRed, wall: { kind: 'plain', base: '#ebe3cc', ink: '#d5cbb0', low: paint('#8fa083', '#586a50', 5.4), skirt: '#6a4a33' } },
      store: { floor: FLOOR.concrete, wall: { kind: 'plain', base: '#cdc6b4', ink: '#b4ad9a', skirt: '#7d7767' } },
    },
  },
  foyer: {
    name: 'Парадная: мрамор', wear: 0,
    palette: live({ cap: '#ebe6da', door: '#6f3a26', brass: '#d9b25c' }),
    finish: {
      dry: { floor: FLOOR.checkBlack, wall: { kind: 'slabs', base: '#e9e0cc', ink: 'rgba(130,108,72,0.4)', trim: '#d0a858', skirt: '#b7a684' } },
      store: { floor: FLOOR.terrazzo, wall: { kind: 'plain', base: '#e2dcca', ink: '#cdc6b1', skirt: '#a79c84' } },
    },
  },
  ...PUBLIC_RENO,
} satisfies Record<string, Renovation>;

export type RenoId = keyof typeof RENO;
export const RENOVATIONS: Readonly<Record<RenoId, Renovation>> = RENO;

/** Кому какой ремонт. Повтор в списке — чаще; соседям по дому достаются разные. */
export const RENOVATE = {
  /** Квартиры: по кварталу (имя зоны), иначе по полосе достатка. */
  quarter: {
    'Барачный квартал': ['barrack', 'news', 'barrack', 'bricks'],
    'Угольный квартал': ['barrack', 'news', 'bricks', 'limewash', 'faded'],
    'Нижний город': ['news', 'faded', 'limewash', 'barrack', 'bricks'],
    'Профессорский квартал': ['study', 'olive', 'empire', 'study', 'navy', 'white'],
    'Квартал «Восход»': ['white', 'bluebell', 'olive', 'sage'],
    'Особняки лоялистов': ['empire', 'navy', 'powder', 'olive'],
    'Садовый квартал': ['white', 'olive', 'powder', 'navy', 'sage', 'empire'],
  } as Record<string, readonly RenoId[]>,
  house: {
    slum: ['faded', 'limewash', 'news', 'communal', 'barrack', 'bricks', 'faded', 'limewash'],
    old: ['flowers', 'sage', 'terracotta', 'bluebell', 'study', 'flowers', 'terracotta', 'white'],
    upper: ['white', 'empire', 'navy', 'olive', 'powder'],
  } as Record<string, readonly RenoId[]>,
  /** Комната в коммуналке: '' — как во всей квартире, иначе жилец поклеил своё (пол остаётся общий, если не застелил линолеум). */
  tenant: ['', 'faded', 'limewash', '', 'news', 'flowers', 'faded', 'sage'] as readonly (RenoId | '')[],
  /** Общие комнаты дома на несколько семей: коммуналка (комнаты по жильцам) и подъезд (квартиры). */
  communal: { slum: ['communal'], old: ['communal', 'stairs'], upper: ['foyer'] } as Record<string, readonly RenoId[]>,
  stairs: { slum: ['communal'], old: ['stairs'], upper: ['foyer'] } as Record<string, readonly RenoId[]>,
  villa: ['empire', 'navy', 'study', 'powder', 'olive', 'empire'] as readonly RenoId[],
  ...PUBLIC_RENOVATE,
} as const;
