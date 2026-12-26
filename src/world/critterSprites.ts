import { CRITTERS, type CritterKind } from '../config/critters';
import type { PropSprite } from './cordonSprites';
import { makeSprite } from './streetSprites';

/**
 * Пиксель-арт живности (docs/street-scenes.md «Живность»), 1 знак = 1 px мира, мордой вправо: b — шерсть, d — тёмное, w — светлое,
 * n — нос и глаз, o — клюв и лапы, . — пусто. Опора — середина нижней строки.
 */
export type Pose = 'stand' | 'a' | 'b' | 'sit' | 'lie' | 'peck' | 'up' | 'down';

const ART: Record<CritterKind, Partial<Record<Pose, readonly string[]>>> = {
  dog: {
    stand: ['...........dd..', 'd.........dbbn.', '.d........bbbbn', '..bbbbbbbbbww..', '..bbbbbbbbbw...', '..bbbbbbbbb....', '..b.b....b.b...', '..b.b....b.b...', '..d.d....d.d...'],
    a: ['...........dd..', '.d........dbbn.', '.d........bbbbn', '..bbbbbbbbbww..', '..bbbbbbbbbw...', '..bbbbbbbbb....', '.b..b...b...b..', 'b....b.b.....b.', 'd....d.d.....d.'],
    b: ['...........dd..', 'd.........dbbn.', '.d........bbbbn', '..bbbbbbbbbww..', '..bbbbbbbbbw...', '..bbbbbbbbb....', '...bb.....bb...', '...bb.....bb...', '...dd.....dd...'],
    sit: ['.......dd......', '......dbbn.....', '......bbbbn....', '......bbww.....', '.....bbbw......', '....bbbbw......', '...bbbbbb......', '...bbbb.b......', '.dbbbb..b......', 'd..ddd..dd.....'],
    lie: ['...............', '...........dd..', '..........dbbn.', '..bbbbbbb.bbbbn', '.bbbbbbbbbbww..', 'dbbbbbbbbbbbdd.'],
  },
  cat: {
    stand: ['d.......d.d', 'd.......bbb', '.d......nbn', '..bbbbbbbw.', '..bbbbbbbb.', '..b.b..b.b.', '..d.d..d.d.'],
    a: ['d.......d.d', '.d......bbb', '.d......nbn', '..bbbbbbbw.', '..bbbbbbbb.', '.b...bb...b', '.d...dd...d'],
    b: ['.d......d.d', 'd.......bbb', '.d......nbn', '..bbbbbbbw.', '..bbbbbbbb.', '...bb..bb..', '...dd..dd..'],
    sit: ['...d.d....', '...bbb....', '...nbn....', '...bwb....', '..bbwb....', '..bbbbb...', '..bbbbb...', '..bbbbb..d', '..dd.dddd.'],
    lie: ['..........', '.......d.d', '.bbbbb.bbb', 'bbbbbbbnbn', 'dbbbbbbbdd'],
  },
  pigeon: {
    stand: ['....dd.', '....dno', '.wbbbb.', 'dbbbb..', '..o.o..'],
    peck: ['.......', '.wbb...', 'dbbbbd.', '..bbbdn', '..o.o.o'],
    up: ['..w..w..', '..ww.w..', '...bbbdd', 'dbbbbb..'],
    down: ['........', 'dbbbbbdd', '..wwwb..', '..w..w..'],
  },
  rat: {
    stand: ['...bbb..', 'ddbbbbbn', '...d..d.'],
    a: ['...bbbb.', 'ddbbbbbn', '..d....d'],
  },
  paper: {
    stand: ['.wwwww.', 'wwdddw.', 'wwwwwww', '.bbbbb.'],
    a: ['..www..', '.wwdww.', '.bwwwb.', '..bbb..'],
    b: ['.ww....', '.wwww..', '..wdww.', '...bbb.'],
  },
};

const cache = new Map<string, PropSprite>();

/** Рисунок: вид, поза, окрас, куда мордой. Позы, которой у вида нет, — стоя. */
export function critterSprite(kind: CritterKind, pose: Pose, look: number, left: boolean): PropSprite {
  const L = CRITTERS.looks[kind];
  const k = look % L.length;
  const key = `${kind}${pose}${k}${left ? 'l' : 'r'}`;
  let S = cache.get(key);
  if (S) return S;
  const art = ART[kind][pose] ?? ART[kind].stand!;
  const [b, d, w] = L[k];
  const color: Record<string, string> = { b, d, w, n: '#17130f', o: '#c98a5a' };
  const W = art[0].length;
  const img = makeSprite(W, art.length, (px) => {
    art.forEach((row, y) => {
      for (let x = 0; x < W; x++) {
        const c = color[row[x]];
        if (c) px(left ? W - 1 - x : x, y, 1, 1, c);
      }
    });
  });
  cache.set(key, (S = { img, cx: W / 2, cy: art.length }));
  return S;
}
