/** Описание — docs/precinct.md («Плац и площадка»). */
import type { View } from '../core/Camera';
import type { Vec2 } from '../core/math';
import type { Bag, Precinct } from '../systems/Precinct';
import type { GameMap, Poi } from './GameMap';
import type { PropLight, Shown } from './CordonView';
import { PRECINCT, PRECINCT_LOOK as L } from '../config/precinct';
import { propSprite } from './cordonSprites';
import { blit } from './streetSprites';
import { FONT, PropSheet, fill, pen, seg, type Ctx, type Paint, type Thing } from './propSheet';

/** Брус с тенью: снаряд полосы высотой z. */
function beam(g: Ctx, x: number, y: number, w: number, h: number, z: number, top: string, face: string): void {
  fill(g, L.shade, x + 2.4, y + 1.6, w, h + 3);
  fill(g, L.wood.outline, x, y - z, w, h + z);
  fill(g, face, x + 0.8, y + 0.6, w - 1.6, h - 1.2);
  fill(g, top, x + 0.8, y - z + 0.8, w - 1.6, h - 0.8);
}

/** Снаряды полосы: стенка, бум, барьеры, покрышки; (0, 0) — левый верх полосы 4 × 1 клетки. */
const GEAR: readonly Paint[] = [
  (g) => {
    beam(g, 0, 4.8, 64, 8, 14, L.wood.wall[0], L.wood.wall[1]);
    pen(g, L.wood.seam, 0.7);
    for (let k = 1; k < 8; k++) seg(g, k * 8, 4.8, k * 8, 11.8);
  },
  (g) => {
    for (const u of [3.2, 54.4]) beam(g, u, 6.4, 7, 7, 4, L.wood.prop[0], L.wood.prop[1]);
    beam(g, 0, 6.4, 64, 5, 8, L.wood.log[0], L.wood.log[1]);
  },
  (g) => {
    for (const u of [0, 35.2]) beam(g, u, 6.4, 28, 4, 10, L.wood.hurdle[0], L.wood.hurdle[1]);
  },
  (g) => {
    for (let k = 0; k < 6; k++) for (const j of [0, 1]) {
      const x = 6 + k * 10.4;
      const y = 1.6 + j * 10;
      for (const [r, c] of [[5.4, L.tyre[0]], [2.4, L.tyre[1]]] as const) {
        g.fillStyle = c;
        g.beginPath();
        g.arc(x, y, r, 0, 7);
        g.fill();
      }
      pen(g, L.tyre[2], 0.8);
      g.beginPath();
      g.arc(x, y, 4, 0, 7);
      g.stroke();
    }
  },
];

/** Мешки с песком на одной клетке, два-три ряда вперевязку; low — спереди пусто: виден и нижний ряд. */
export const sandbag = (low: boolean, odd: number, tone: number): Paint => (g) => {
  const S = L.sand;
  fill(g, 'rgba(0,0,0,0.26)', 0, 12, 18, 7);
  for (const [k, z] of (low ? [[0, 0], [1, 6], [0, 11]] : [[1, 6], [0, 11]]) as readonly (readonly [number, number])[]) for (let u = -1; u < 2; u++) {
    const x = u * 11 + (k ? 5.5 : 0) + odd * 2;
    if (x < -1 || x > 12) continue;
    g.fillStyle = S.line;
    g.beginPath();
    g.roundRect(x - 0.5, 6 - z, 12, 8, 3);
    g.fill();
    g.fillStyle = S.cols[(tone + u + z + 9) % 3];
    g.beginPath();
    g.roundRect(x + 0.2, 6.6 - z, 10.6, 6.6, 2.6);
    g.fill();
    fill(g, S.light, x + 2, 7.2 - z, 6.4, 1.2);
  }
};

/** Противотанковый ёж: (0, 0) — середина. */
export const hedgehog: Paint = (g) => {
  g.fillStyle = L.shade;
  g.beginPath();
  g.ellipse(2, 7, 12, 4, 0, 0, 7);
  g.fill();
  g.lineCap = 'round';
  for (const [c, w] of [[L.iron.line, 5.4], [L.iron.body, 3.6], [L.iron.light, 1.2]] as const) {
    pen(g, c, w);
    for (const [x0, y0, x1, y1] of [[-9, 7, 8, -11], [9, 7, -8, -11], [-10, -2, 11, 0]] as const) seg(g, x0, y0, x1, y1);
  }
  g.lineCap = 'butt';
};

/** Спираль колючей проволоки на кольях длиной w px. */
export const wire = (w: number): Paint => (g) => {
  const W = L.wire;
  fill(g, 'rgba(0,0,0,0.22)', 0, -1.6, w, 3);
  for (const [c, lw] of [[W.line, 1.5], [W.steel, 0.6]] as const) {
    pen(g, c, lw);
    g.beginPath();
    for (let u = 0; u < w - 6; u += 4.2) {
      g.moveTo(u + 8, -5);
      g.ellipse(u + 4, -5, 4, 6.5, 0.25, 0, Math.PI * 2);
    }
    g.stroke();
  }
  for (let u = 3; u < w - 4; u += 6.3) fill(g, W.barb, u, -11 + ((u * 7) % 12), 1.2, 1.2);
  const n = Math.max(1, Math.round(w / 48));
  for (let k = 0; k <= n; k++) fill(g, W.post, (w * k) / n, -14.4, 2, 16);
};

/** Щит с картой города у плаца: (0, 0) — левый низ доски. */
const cityMap: Paint = (g) => {
  const B = L.board;
  fill(g, L.shade, 3, 3, 40, 3);
  for (const u of [5, 37]) fill(g, B.leg, u, -4, 2, 9);
  fill(g, B.frame, 0, -27, 44, 27);
  fill(g, B.paper, 1.4, -25.6, 41.2, 24);
  pen(g, B.river, 1);
  for (const [x0, y0, x1, y1] of [[4, 6, 38, 10], [4, 15, 38, 13], [12, 2, 14, 22], [27, 2, 25, 22]] as const) seg(g, x0, y0 - 26, x1, y1 - 26);
  g.fillStyle = B.pin;
  for (const [x, y] of [[9, 9], [20, 17], [33, 7]] as const) {
    g.beginPath();
    g.arc(x, y - 26, 1.9, 0, 7);
    g.fill();
  }
};

/** Флагшток: (0, 0) — основание. Полотнище — отдельно: полощется. */
const pole: Paint = (g) => {
  fill(g, 'rgba(0,0,0,0.25)', -4, 1, 22, 3);
  g.fillStyle = L.flag.base;
  g.beginPath();
  g.ellipse(0, 0, 7, 4, 0, 0, 7);
  g.fill();
  fill(g, L.flag.pole, -1.3, -56, 2.6, 56);
};

/** Рама груши: (0, 0) — середина клетки груши; стойка у стены со стороны side. */
const bagFrame = (side: -1 | 1): Paint => (g) => {
  const B = L.bag;
  fill(g, 'rgba(0,0,0,0.3)', -7, 8, 14, 4);
  const x = side < 0 ? -9.6 : 7;
  fill(g, B.frame, x, -21, 2.6, 31);
  fill(g, B.steel, x + 0.6, -20.4, 1.4, 29.4);
  fill(g, B.frame, Math.min(x, x - side * 14.4), -22, 17, 2.6);
  fill(g, B.steel, Math.min(x, x - side * 14.4) + 0.6, -21.4, 15.8, 1.2);
};

/** Жестяной щит на блоке: (0, 0) — середина низа. */
const sign: Paint = (g) => {
  const S = L.sign;
  g.font = `bold 7px ${FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const w = g.measureText(S.text).width + 8;
  fill(g, S.frame, -w / 2 - 1, -13, w + 2, 12);
  fill(g, S.plate, -w / 2, -12, w, 10);
  g.fillStyle = S.ink;
  g.fillText(S.text, 0, -6.6);
};

/** Мишень тира: (0, 0) — середина клетки мишени. */
const target: Paint = (g) => {
  const T = L.target;
  fill(g, T.post, -1.3, 2, 2.6, 13);
  g.fillStyle = T.paper;
  pen(g, T.ink, 1);
  for (const [x, y, r] of [[0, 1, 7], [0, -7, 3.6]] as const) {
    g.beginPath();
    g.arc(x, y, r, 0, 7);
    g.fill();
    g.stroke();
  }
  pen(g, T.bull, 0.9);
  g.beginPath();
  g.arc(0, 1, 3.6, 0, 7);
  g.stroke();
  g.fillStyle = T.bull;
  g.beginPath();
  g.arc(0, 1, 1.5, 0, 7);
  g.fill();
};

/** Доска на стене: brief — план города мелом, wanted — розыск с карточками и нитками. (0, 0) — левый верх, w — ширина. */
const wallBoard = (w: number, brief: boolean): Paint => (g) => {
  const B = L.board;
  fill(g, B.frame, 0, 0, w, 14);
  fill(g, brief ? B.slate : B.cork, 1.4, 1.4, w - 2.8, 11.2);
  if (brief) {
    pen(g, B.chalk, 0.8);
    const n = Math.max(1, Math.floor((w - 44) / 9));
    for (let k = 0; k < n; k++) seg(g, 5 + k * 9, 3, 9 + k * 9, 11);
    seg(g, 4, 8, w - 40, 6);
    for (const u of [34, 17]) fill(g, B.paper, w - u, 2.4, 13, 9);
    return;
  }
  const n = Math.floor((w - 6) / 11);
  for (let k = 0; k < n; k++) {
    fill(g, B.card, 4 + k * 11, 2.4, 8, 9.2);
    fill(g, B.face[k % 3], 6 + k * 11, 3.6, 4, 4);
  }
  pen(g, B.pin, 0.7);
  g.beginPath();
  for (let k = 0; k < n; k++) g.lineTo(8 + k * 11, 9 - (k % 2) * 4);
  g.stroke();
};

/**
 * Управа снаружи и под открытым небом: разметка плаца, ковры, снаряды, груши, флаг, щит с картой, а на площадке — мешки, ежи,
 * проволока, козлы, прожекторы и щит досмотра. Стоячее — вперемешку с людьми по глубине (CordonView.list). Рисунки — один
 * раз на масштаб (sprites), живое (полотнище, груша) — каждый кадр. Мишени и доски — на стенах и полу внутри.
 */
export class PrecinctView {
  private readonly sheet = new PropSheet();
  private map: GameMap | null = null;
  private things: Thing[] = [];
  private walls: Thing[] = [];
  /** Место без мебели рядом с (x, y) в доме-макете — туда ложится надпись (Game — InteriorLayer.gap). */
  gap: (x: number, y: number, w: number, h: number, reach: number) => Vec2 | null = () => null;
  private readonly labelAt = new Map<string, Vec2>();

  /** Левый верх прямоугольника чертежа на карте. */
  private corner(P: Precinct, x: number, y: number, w: number, h: number): Vec2 {
    return P.face === 'S' ? P.at(x, y) : P.at(x + w, y + h);
  }

  private build(P: Precinct, map: GameMap): void {
    if (this.map === map) return;
    this.map = map;
    this.sheet.clear();
    this.labelAt.clear();
    const ts = map.tileSize;
    const out: Thing[] = [];
    const add = (key: string, at: Vec2, down: number, box: Thing['box'], paint: Paint) => out.push({ key, x: at.x, y: at.y, base: at.y + down, box, paint });
    GEAR.forEach((paint, k) => add(`g${k}`, this.corner(P, 28, 27 + k * 3, 4, 1), 13, [-2, -14, 72, 34], paint));
    for (const p of map.poisOf('nexus_sandbag')) {
      const low = !map.poisOf('nexus_sandbag').some((q) => q.x === p.x && q.y === p.y + 1);
      const odd = p.x % 2;
      const tone = (p.x + p.y) % 3;
      add(`s${low ? 1 : 0}${odd}${tone}`, { x: p.x * ts, y: p.y * ts }, ts, [-3, -7, 28, 28], sandbag(low, odd, tone));
    }
    for (const [x, y] of L.hedgehogs) add('h', P.at(x, y), 8, [-15, -16, 32, 32], hedgehog);
    for (const [x, y, w] of L.wires) add(`w${w}`, this.corner(P, x, y, w, 0), 2, [-3, -18, w * ts + 8, 22], wire(w * ts));
    add('m', this.corner(P, L.mapAt[0], L.mapAt[1], 2.75, 0), 4, [-2, -29, 50, 38], cityMap);
    for (const p of map.poisOf('nexus_flag')) add('f', { x: (p.x + 0.5) * ts, y: (p.y + 0.5) * ts }, 3, [-10, -58, 32, 66], pole);
    for (const b of P.bags) add(`b${b.spot.x > b.at.x ? 1 : 0}`, b.at, 10, [-12, -24, 26, 38], bagFrame(b.spot.x > b.at.x ? -1 : 1));
    add('t', P.at(L.signAt[0], L.signAt[1]), 10, [-34, -15, 68, 18], sign);
    this.things = out;
    this.walls = [];
    for (const p of map.poisOf('nexus_target')) this.walls.push({ key: 'T', x: (p.x + 0.5) * ts, y: (p.y + 0.5) * ts, base: 0, box: [-9, -13, 18, 30], paint: target });
    // Доски: ряд клеток вдоль стены — одна доска.
    const seen = new Set<Poi>();
    const cells = map.poisOf('nexus_board');
    const brief = map.poisOf('nexus_briefing')[0];
    for (const p of cells) {
      if (seen.has(p) || cells.some((q) => q.y === p.y && q.x === p.x - 1)) continue;
      let n = 0;
      for (let q: Poi | undefined = p; q; q = cells.find((c) => c.y === p.y && c.x === p.x + n)) {
        seen.add(q);
        n++;
      }
      const inBrief = !!brief && p.x >= brief.x - 1 && p.x <= brief.x + brief.w! && p.y >= brief.y - 1 && p.y <= brief.y + brief.h!;
      this.walls.push({ key: `B${n}${inBrief ? 1 : 0}`, x: p.x * ts, y: p.y * ts + 1, base: 0, box: [-1, -1, n * ts + 2, 17], paint: wallBoard(n * ts, inBrief) });
    }
  }

  private seen(P: Precinct, v: View, pad: number): boolean {
    const r = P.rect;
    return !!r && r.x - pad < v.left + v.width / v.scale && r.x + r.w + pad > v.left && r.y - pad < v.top + v.height / v.scale && r.y + r.h + pad > v.top;
  }

  /** Разметка плаца, ковры, мишени, доски, надписи — под людьми. bare — мебель и надписи рисует макет дома. */
  drawGround(ctx: Ctx, v: View, P: Precinct, map: GameMap): void {
    if (!P.present || !this.seen(P, v, 24)) return;
    this.build(P, map);
    const s = v.scale;
    const ts = map.tileSize;
    ctx.save();
    ctx.setTransform(s, 0, 0, s, -v.left * s, -v.top * s);
    const box = (x: number, y: number, w: number, h: number): [number, number, number, number] => {
      const c = this.corner(P, x, y, w, h);
      return [c.x, c.y, w * ts, h * ts];
    };
    const at = (x: number, y: number): Vec2 => P.at(x, y);
    fill(ctx, L.tint, ...box(13, 16, 21, 23));
    pen(ctx, L.soft, 1.2, [7, 5]);
    ctx.strokeRect(...box(13.7, 16.9, 19.6, 9.9));
    // Места строя, круг офицера и черта перед строем — где встанет развод (PRECINCT.formation).
    const F = PRECINCT.formation;
    pen(ctx, L.mark, 1.1);
    for (let r = 0; r < Math.ceil(F.max / F.cols); r++) for (let c = 0; c < F.cols; c++) {
      const p = at(F.at[0] + (c - (F.cols - 1) / 2) * F.gap, F.at[1] + r * F.gap);
      ctx.strokeRect(p.x - 6, p.y + 4, 12, 8);
    }
    const o = at(F.officer[0], F.officer[1]);
    ctx.beginPath();
    ctx.arc(o.x, o.y + 8, 8, 0, 7);
    ctx.stroke();
    pen(ctx, L.drive, 1.6, [10, 6]);
    for (const x of [19.7, 26.4]) {
      const a = at(x, 28.2);
      const b = at(x, 39);
      seg(ctx, a.x, a.y, b.x, b.y);
    }
    ctx.setLineDash([]);
    // Ковры рукопашной.
    const M = L.mat;
    const side = PRECINCT.drill.mat * ts;
    for (const m of P.mats) {
      const x = m.x - side / 2;
      const y = m.y - side / 2 + 8;
      fill(ctx, M.edge, x - 1.6, y - 1.6, side + 3.2, side + 3.2);
      fill(ctx, M.cloth, x, y, side, side);
      pen(ctx, M.line, 1.4);
      ctx.strokeRect(x + 8, y + 8, side - 16, side - 16);
      pen(ctx, M.seam, 0.6);
      for (let k = 1; k < 4; k++) {
        seg(ctx, x + (k * side) / 4, y, x + (k * side) / 4, y + side);
        seg(ctx, x, y + (k * side) / 4, x + side, y + (k * side) / 4);
      }
    }
    // Полоса: рамка и номера снарядов.
    pen(ctx, L.soft, 1, [4, 4]);
    ctx.strokeRect(...box(26.8, 26.4, 6.4, 12.2));
    ctx.setLineDash([]);
    ctx.fillStyle = L.mark;
    ctx.font = `bold 8px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let k = 0; k < 4; k++) {
      const p = at(27.3, 27.5 + k * 3);
      ctx.fillText(String(k + 1), p.x, p.y);
    }
    // Дорожки тира.
    pen(ctx, 'rgba(236,232,214,0.3)', 1, [6, 4]);
    for (const l of P.lanes) seg(ctx, l.target.x, l.target.y + (l.spot.y - l.target.y) * 0.12, l.target.x, l.spot.y - (l.spot.y - l.target.y) * 0.2);
    ctx.setLineDash([]);
    // Надписи помещений — на свободном месте пола.
    ctx.font = `bold ${L.labelSize}px ${FONT}`;
    ctx.fillStyle = L.mark;
    for (const k in L.labels) {
      const r = map.poisOf(k as Poi['type'])[0];
      if (!r) continue;
      const text = L.labels[k];
      let q = this.labelAt.get(k);
      if (!q) {
        const mid = { x: (r.x + r.w! / 2) * ts, y: (r.y + r.h! / 2) * ts };
        q = this.gap(mid.x, mid.y, text.length * L.labelSize * 0.6, L.labelSize, Math.max(r.w!, r.h!) * ts) ?? mid;
        this.labelAt.set(k, q);
      }
      ctx.fillText(text, q.x, q.y);
    }
    ctx.restore();
    for (const t of this.walls) this.sheet.put(ctx, v, t);
  }

  /** Стоячее и свет прожекторов — в общий список предметов кадра (CordonView). dark — насколько темно, 0..1. */
  collect(v: View, P: Precinct, now: number, dark: number, list: Shown[], lights: PropLight[]): void {
    if (!P.present || !this.map || !this.seen(P, v, 160)) return;
    for (const t of this.things) list.push({ x: t.x, y: t.base, draw: (ctx, w) => this.sheet.put(ctx, w, t) });
    for (const b of P.bags) list.push({ x: b.at.x, y: b.at.y + 10.1, draw: (ctx, w) => this.bag(ctx, w, b, now) });
    for (const p of this.map.poisOf('nexus_flag')) {
      const ts = this.map.tileSize;
      const x = (p.x + 0.5) * ts;
      const y = (p.y + 0.5) * ts;
      list.push({ x, y: y + 3.1, draw: (ctx, w) => drawFlag(ctx, w, x, y - 54, now) });
    }
    const on = dark > 0.15;
    for (const [x, y] of L.trestles) this.prop(list, 'trestle', P.at(x, y), false);
    for (const [x, y] of L.lamps) {
      const p = P.at(x, y);
      this.prop(list, 'lamp', p, on);
      const a = P.at(x, y + L.lampLight.ahead);
      if (on) lights.push({ x: a.x, y: a.y, r: L.lampLight.r, color: L.lampLight.color, power: L.lampLight.power * Math.min(1, dark * 1.6) });
    }
    list.sort((a, b) => a.y - b.y);
  }

  private prop(list: Shown[], kind: string, p: Vec2, on: boolean): void {
    list.push({
      x: p.x, y: p.y,
      draw: (ctx, v) => {
        const S = propSprite(kind, 0, false, on);
        blit(ctx, S.img, (p.x - v.left) * v.scale - S.cx * v.scale, (p.y - v.top) * v.scale - S.cy * v.scale, v.scale);
      },
    });
  }

  /** Груша на цепи: от удара отлетает и качается, затихая. */
  private bag(ctx: Ctx, v: View, b: Bag, now: number): void {
    const s = v.scale;
    const t = now - b.hitAt;
    const k = t >= 0 && t < 2.4 ? Math.exp(-t * 2) * Math.cos(t * 9) : 0;
    const dx = Math.cos(b.ang) * 5 * k;
    const dy = Math.sin(b.ang) * 2.5 * k;
    const B = L.bag;
    ctx.save();
    ctx.setTransform(s, 0, 0, s, (b.at.x - v.left) * s, (b.at.y - v.top) * s);
    pen(ctx, B.steel, 0.9);
    seg(ctx, 0, -20, dx * 0.6, -13 + dy * 0.6);
    ctx.translate(dx, dy);
    ctx.fillStyle = B.frame;
    ctx.beginPath();
    ctx.roundRect(-5, -14, 10, 23, 4);
    ctx.fill();
    ctx.fillStyle = B.leather;
    ctx.beginPath();
    ctx.roundRect(-4.2, -13.2, 8.4, 21.4, 3.4);
    ctx.fill();
    fill(ctx, B.light, -2.8, -11.5, 2, 17);
    fill(ctx, B.band, -4.2, -7, 8.4, 1.5);
    fill(ctx, B.band, -4.2, 2, 8.4, 1.5);
    ctx.restore();
  }
}

/** Полотнище полощется на ветру: (x, y) — левый верх у древка, px мира. */
export function drawFlag(ctx: Ctx, v: View, x: number, y: number, now: number): void {
  const s = v.scale;
  const G = L.flag;
  const W = 32;
  const H = 19;
  const N = 8;
  ctx.save();
  ctx.setTransform(s, 0, 0, s, (x - v.left) * s, (y - v.top) * s);
  const wave = (u: number): number => Math.sin(now * 3.4 - u * 0.24) * G.wave * (u / W);
  const strip = (c: string, u0: number, u1: number, pad: number): void => {
    ctx.fillStyle = c;
    ctx.beginPath();
    for (let k = 0; k <= N; k++) {
      const u = u0 + ((u1 - u0) * k) / N;
      ctx.lineTo(u, wave(u) + pad);
    }
    for (let k = N; k >= 0; k--) {
      const u = u0 + ((u1 - u0) * k) / N;
      ctx.lineTo(u, wave(u) + H - pad);
    }
    ctx.closePath();
    ctx.fill();
  };
  strip('#16222e', 1.2, W + 1.2, -0.8);
  strip(G.cloth, 1.4, W + 0.4, 0);
  strip(G.stripe, 10, 15, 0);
  ctx.restore();
}
