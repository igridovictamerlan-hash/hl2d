import { INTERIOR } from '../../config/interiorLook';
import { hash2 } from '../../core/rng';
import { drawFloor, drawWall, wearFloor, wearWall } from './finish';
import { drawHung, drawItem, isFlat, shadowOf } from './furniture';
import { TS, joined, type Ctx, type House, type Rect } from './model';
import { P, dip, shade } from './paint';
import type { Look } from './renovation';

const FACE = INTERIOR.face;

/** Клетки одной отделки: куски пола и лицевые стороны стен над ними. */
interface Patch { floor: Rect[]; faces: Rect[] }

/** Дом целиком макетом (двери — doors.ts, они движутся): полы, стены (срез и лицевая сторона), окна, проёмы, свет, мебель — каждая комната в своём ремонте. */
export function drawHouse(g: Ctx, H: House): void {
  for (const _ of houseSteps(g, H));
}

/** Тот же рисунок по кусочку: InteriorLayer растягивает его на несколько кадров. Кисть после каждого yield — макать заново. */
export function* houseSteps(g: Ctx, H: House): Generator<void, void, void> {
  dip(H.look.palette);
  const lw = P.lw;
  const cells = [...H.cells()];
  g.fillStyle = P.cap;
  for (const [x, y] of cells) g.fillRect(x * TS - 0.2, y * TS - 0.2, TS + 0.4, TS + 0.4);
  const open = cells.filter(([, , c]) => c !== 'wall');
  const rects = open.map(([x, y]) => H.floorRect(x, y, false));
  const patches = new Map<Look, Patch>();
  const patch = (x: number, y: number): Patch => {
    const look = H.lookAt(x, y);
    let p = patches.get(look);
    if (!p) patches.set(look, (p = { floor: [], faces: [] }));
    return p;
  };
  /** Лицо стены над клеткой пола (x, y); у торца перегородки — не шире её самой: сбоку под стену заходит пол соседа. */
  const faceOf = (x: number, y: number, r: Rect): Rect => {
    const side = INTERIOR.inset.side;
    const a = H.cell(x - 1, y - 1) === 'floor' ? x * TS + side : r.x;
    const b = H.cell(x + 1, y - 1) === 'floor' ? (x + 1) * TS - side : r.x + r.w;
    return { x: a, y: y * TS - FACE, w: b - a, h: FACE };
  };
  /** Дверь стоит на пороге: полы обеих комнат доходят до него, сам порог — доска. */
  const sill: Rect[] = [];
  open.forEach(([x, y, c], i) => {
    const r = rects[i];
    if (c === 'floor') {
      const p = patch(x, y);
      p.floor.push(r);
      if (H.cell(x, y - 1) !== 'wall') return;
      // Соседние куски одной стены — одним прямоугольником.
      const last = p.faces[p.faces.length - 1];
      const f = faceOf(x, y, r);
      if (last && last.y === f.y && Math.abs(last.x + last.w - f.x) < 0.01) last.w += f.w;
      else p.faces.push(f);
      return;
    }
    const flat = (tx: number, ty: number) => H.cell(tx, ty) === 'floor' || H.cell(tx, ty) === 'out';
    if (flat(x - 1, y) && flat(x + 1, y)) {
      if (H.cell(x - 1, y) === 'floor') patch(x - 1, y).floor.push({ ...r, w: 6 });
      if (H.cell(x + 1, y) === 'floor') patch(x + 1, y).floor.push({ ...r, x: r.x + 10, w: 6 });
      sill.push({ ...r, x: r.x + 5, w: 6 });
    } else {
      if (H.cell(x, y - 1) === 'floor') patch(x, y - 1).floor.push({ ...r, h: 2 });
      sill.push({ ...r, y: r.y + 2, h: 14 });
    }
  });
  // Контур стен: пол и лицевые стороны, чуть больше, — цветом линии, поверх них — сами полы.
  g.fillStyle = P.line;
  const border = (r: Rect) => g.fillRect(r.x - lw * 0.8, r.y - lw * 0.8, r.w + lw * 1.6, r.h + lw * 1.6);
  rects.forEach(border);
  for (const p of patches.values()) p.faces.forEach(border);
  const seed = H.map.seed | 0;
  g.fillStyle = shade(P.woodD, 0.18);
  for (const [i, [, , c]] of open.entries()) if (c === 'door') g.fillRect(rects[i].x, rects[i].y, rects[i].w, rects[i].h);
  for (const [look, p] of patches) {
    yield;
    dip(look.palette);
    drawFloor(g, p.floor, look.finish.floor, seed);
    yield;
    dip(look.palette);
    for (const r of p.faces) drawWall(g, r, look.finish.wall, seed);
  }
  yield;
  dip(H.look.palette);
  for (const r of sill) threshold(g, r);
  /** Рисовать paint по всему полу, но не по стенам: кусок за куском, вещи списка — те, что его задевают (с запасом pad px). */
  const zones = joined(rects);
  const onFloor = <T extends Rect>(list: readonly T[], pad: number, paint: (r: T) => void): void => {
    for (const z of zones) {
      const near = list.filter((r) => r.x < z.x + z.w + pad && r.x + r.w > z.x - pad && r.y < z.y + z.h + pad && r.y + r.h > z.y - pad);
      if (!near.length) continue;
      g.save(); g.beginPath(); g.rect(z.x, z.y, z.w, z.h); g.clip();
      near.forEach(paint);
      g.restore();
    }
  };
  // Износ — по клеткам.
  const worn = open.flatMap(([x, y, c], i) => { const { reno, finish } = H.lookAt(x, y); return c === 'floor' && reno.wear ? [{ ...rects[i], look: finish.floor, wear: reno.wear, v: hash2(x, y, seed ^ 0x51) }] : []; });
  onFloor(worn, 16, (r) => wearFloor(g, r, r.look, r.wear, r.v));
  yield;
  // Кромка обоев и краски — по боковым и южной стенам, их лицо отвёрнуто от нас.
  open.forEach(([x, y, c], i) => {
    if (c !== 'floor') return;
    const r = rects[i];
    const { reno, finish } = H.lookAt(x, y);
    const W = finish.wall;
    if (reno.wear) {
      if (H.cell(x, y - 1) === 'wall') wearWall(g, faceOf(x, y, r), W, reno.wear, hash2(x, y, seed ^ 0x77));
    }
    const e = INTERIOR.edge;
    g.fillStyle = shade(W.low?.color ?? W.base, -0.1);
    if (H.cell(x - 1, y) === 'wall') g.fillRect(r.x, r.y, e, r.h);
    if (H.cell(x + 1, y) === 'wall') g.fillRect(r.x + r.w - e, r.y, e, r.h);
    if (H.cell(x, y + 1) === 'wall') g.fillRect(r.x, r.y + r.h - e, r.w, e);
  });
  yield;
  dip(H.look.palette);
  // Тень у подножия стен: под северной — глубже, у западной — мягкая.
  const top: Rect[] = [];
  const left: Rect[] = [];
  open.forEach(([x, y, c], i) => {
    if (c !== 'floor') return;
    const r = rects[i];
    if (H.cell(x, y - 1) === 'wall') top.push({ ...r, h: 6 });
    if (H.cell(x - 1, y) === 'wall') left.push({ ...r, w: 5 });
  });
  const ao = (r: Rect, x1: number, y1: number) => { const gr = g.createLinearGradient(r.x, r.y, x1, y1); gr.addColorStop(0, P.ao); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(r.x, r.y, r.w, r.h); };
  for (const r of joined(top)) ao(r, r.x, r.y + 6);
  for (const r of joined(left)) ao(r, r.x + 5, r.y);
  yield;
  sills(g, H);
  windows(g, H);
  yield;
  for (const q of H.hung) { dip(q.palette); drawHung(g, q); }
  yield;
  for (const i of H.items) if (isFlat(i.kind)) { dip(H.paletteOf(i)); drawItem(g, i); }
  dip(H.look.palette);
  onFloor(H.items, 4, (i) => shadowOf(g, i));
  const solid = H.items.filter((i) => !isFlat(i.kind)).sort((a, b) => a.y + a.h - (b.y + b.h));
  for (const [n, i] of solid.entries()) {
    if (n % 8 === 0) yield;
    dip(H.paletteOf(i));
    drawItem(g, i);
  }
  // Наружный контур дома.
  dip(H.look.palette);
  g.fillStyle = P.line;
  const ow = 0.9;
  for (const [x, y] of cells) {
    if (H.cell(x, y - 1) === 'out') g.fillRect(x * TS, y * TS, TS, ow);
    if (H.cell(x, y + 1) === 'out') g.fillRect(x * TS, (y + 1) * TS - ow, TS, ow);
    if (H.cell(x - 1, y) === 'out') g.fillRect(x * TS, y * TS, ow, TS);
    if (H.cell(x + 1, y) === 'out') g.fillRect((x + 1) * TS - ow, y * TS, ow, TS);
  }
}

/** Порог: доска поперёк прохода. */
function threshold(g: Ctx, r: Rect): void {
  g.fillStyle = shade(P.woodD, 0.18); g.fillRect(r.x, r.y, r.w, r.h);
  g.fillStyle = P.shadow;
  if (r.w < r.h) { g.fillRect(r.x, r.y, 0.4, r.h); g.fillRect(r.x + r.w - 0.4, r.y, 0.4, r.h); g.fillRect(r.x + r.w / 2, r.y, 0.3, r.h); }
  else { g.fillRect(r.x, r.y, r.w, 0.4); for (let k = 4; k < r.h; k += 4) g.fillRect(r.x, r.y + k, r.w, 0.3); }
}

/** Стёкла между переплётами: проём шириной w — створками около INTERIOR.pane px; [начало, конец] от края. */
function panes(w: number, gap: number): [number, number][] {
  const n = Math.max(2, Math.round(w / INTERIOR.pane));
  const one = (w - gap * (n - 1)) / n;
  return Array.from({ length: n }, (_, i) => [i * (one + gap), i * (one + gap) + one]);
}

/** Солнце из окон на полу и мебели — отдельным холстом: его сила меняется с часом и погодой (InteriorLayer.sun). */
export function drawSun(g: Ctx, H: House): void {
  g.beginPath(); for (const r of joined([...H.cells()].filter(([, , c]) => c === 'floor').map(([x, y]) => H.floorRect(x, y, false)))) g.rect(r.x, r.y, r.w, r.h); g.clip();
  for (const o of H.windows) {
    if (o.look === 'boarded' || o.look === 'closed' || H.cell(o.inner.x, o.inner.y) !== 'floor') continue;
    g.fillStyle = H.lookAt(o.inner.x, o.inner.y).palette.light;
    const bx = o.inner.x * TS;
    const by = o.inner.y * TS;
    const len = 26;
    const k = 7;
    for (const [p, q] of panes(o.u1 - o.u0, 1.6)) {
      const [a, b] = [o.u0 + p, o.u0 + q];
      g.beginPath();
      if (o.out === 0) { g.moveTo(a, by); g.lineTo(b, by); g.lineTo(b + k, by + len); g.lineTo(a + k, by + len); }
      else if (o.out === 2) { g.moveTo(a, by + TS + 2); g.lineTo(b, by + TS + 2); g.lineTo(b + k, by + TS - len); g.lineTo(a + k, by + TS - len); }
      else if (o.out === 3) { g.moveTo(bx - 5, a); g.lineTo(bx - 5, b); g.lineTo(bx + len, b + k); g.lineTo(bx + len, a + k); }
      else { g.moveTo(bx + TS + 5, a); g.lineTo(bx + TS + 5, b); g.lineTo(bx + TS - len, b + k); g.lineTo(bx + TS - len, a + k); }
      g.fill();
    }
  }
}

/** Пороги и косяки проёмов по толщине нарисованной стены. */
function sills(g: Ctx, H: House): void {
  const jamb = (x: number, y: number, w: number, h: number) => { g.fillStyle = P.woodD; g.fillRect(x, y, w, h); g.strokeRect(x, y, w, h); };
  for (const d of H.doors) {
    const [x, y, w, h] = [d.x * TS, d.y * TS, d.w * TS, d.h * TS];
    dip(H.doorPalette(d));
    g.strokeStyle = P.line; g.lineWidth = P.lw;
    g.fillStyle = INTERIOR.sill;
    if (d.axis === 'x') { g.fillRect(x + 5, y, 6, h); jamb(x + 4.6, y - 1.6, 6.8, 1.6); jamb(x + 4.6, y + h, 6.8, 1.6); }
    else { g.fillRect(x, y + 2, w, 14); jamb(x - 1.6, y + 2, 1.6, 14); jamb(x + w, y + 2, 1.6, 14); }
  }
}

/** Окна: в северной стене — лицом, в остальных — в срезе. Что видно с улицы — шторы, доски, битое стекло, — то и внутри. */
function windows(g: Ctx, H: House): void {
  const I = INTERIOR.inset;
  for (const o of H.windows) {
    // Комната по ту сторону стены: её рамы и шторы.
    dip(H.lookAt(o.inner.x, o.inner.y).palette);
    g.lineWidth = P.lw; g.strokeStyle = P.line;
    const w = o.u1 - o.u0;
    const bad = o.look === 'broken' || o.look === 'boarded';
    const cloth = o.style === 'shop' || bad || o.curtain === null ? null : o.curtain ?? P.curtain;
    const glass = o.look === 'broken' ? P.dark : null;
    if (o.out === 0) {
      if (H.cell(o.inner.x, o.inner.y) !== 'floor') continue;
      // Лицом: стекло, переплёт, шторы, батарея под подоконником.
      const x = o.u0;
      const t = o.inner.y * TS - FACE;
      g.fillStyle = glass ?? P.sky; g.fillRect(x, t + 0.6, w, 5.6); g.strokeRect(x, t + 0.6, w, 5.6);
      g.fillStyle = P.white;
      for (const [a] of panes(w, 1).slice(1)) g.fillRect(x + a - 1, t + 0.6, 1, 5.6);
      g.fillRect(x, t + 2.4, w, 0.6);
      if (bad) shards(g, x, t + 0.8, w, o.look === 'boarded');
      if (cloth) for (const u of [x - 0.6, x + w - 2.8]) { g.fillStyle = cloth; g.fillRect(u, t + 0.2, 3.4, 7.2); g.strokeRect(u, t + 0.2, 3.4, 7.2); }
      if (o.style === 'shop') continue;
      g.fillStyle = P.white; g.fillRect(x + 2.8, t + 6.6, w - 5.6, 3);
      g.fillStyle = P.whiteS; for (let u = 3.4; u < w - 3; u += 1.5) g.fillRect(x + u, t + 6.8, 0.6, 2.6);
      continue;
    }
    // В срезе: проём во всю толщу стены, двойное стекло, подоконник внутрь, шторы по краям.
    const v = o.out === 1 || o.out === 3;
    g.save();
    if (v) { g.translate((o.x + (o.out === 1 ? 1 : 0)) * TS, 0); g.scale(o.out === 1 ? -1 : 1, 1); } else { g.translate(0, (o.y + (o.out === 2 ? 1 : 0)) * TS); g.scale(1, o.out === 2 ? -1 : 1); }
    const R = (u: number, t: number, du: number, dt: number, c: string, st = true) => { g.fillStyle = c; g.beginPath(); if (v) g.rect(t, u, dt, du); else g.rect(u, t, du, dt); g.fill(); if (st) g.stroke(); };
    const inn = o.deep * TS - (v ? I.side : I.south);
    R(o.u0, 0, w, inn, P.white);
    R(o.u0, 2.2, w, 3, glass ?? P.glass);
    if (!glass) R(o.u0, 3.5, w, 0.4, P.white, false);
    for (const [a] of panes(w, 1).slice(1)) R(o.u0 + a - 1, 2.2, 1, 3, P.white, false);
    if (o.look === 'boarded') for (let u = 0; u < w - 0.5; u += 3) R(o.u0 + u, 0.2, Math.min(2.6, w - u), 2.4, P.woodD);
    if (o.look === 'broken') for (const u of [0.6, w * 0.45, w - 2.2]) R(o.u0 + u, 2.2, 1.6, 1.4, P.glass, false);
    if (o.look === 'closed') R(o.u0, 0.2, w, 1.8, P.woodD);
    R(o.u0, inn - 2.6, w, 2.6, P.white);
    if (cloth) for (const u of [o.u0 - 0.4, o.u1 - 2.8]) R(u, inn - 0.2, 3.2, 1.8, cloth);
    g.restore();
  }
}

/** Битое окно лицом: осколки у рамы; заколоченное — доски поперёк. */
function shards(g: Ctx, x: number, y: number, w: number, planks: boolean): void {
  if (planks) { g.fillStyle = P.woodD; for (const dy of [0.2, 3]) { g.fillRect(x - 0.6, y + dy, w + 1.2, 2); g.strokeRect(x - 0.6, y + dy, w + 1.2, 2); } return; }
  g.fillStyle = P.sky;
  for (const [u, s] of [[0.4, 1], [w * 0.55, -1], [w - 2.6, 1]]) { g.beginPath(); g.moveTo(x + u, y + (s > 0 ? 5.2 : 0)); g.lineTo(x + u + 2.2, y + (s > 0 ? 5.2 : 0)); g.lineTo(x + u + 0.8, y + (s > 0 ? 2.6 : 2.4)); g.fill(); }
}
