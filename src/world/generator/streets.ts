import type { Rng } from '../../core/rng';
import { rectsOverlap, type Rect } from '../../core/math';
import { GENERATOR } from '../../config/generator';
import { T } from '../tiles';
import type { GenGrid } from './GenGrid';
import { areaMul } from './features';
import type { Lattice, LEdge } from './lattice';
import { ACADEMY_TEMPLATE, ARSENAL_TEMPLATE, DORM_ROOMY, DORM_TEMPLATE, HOSPITAL_TEMPLATE, PRISON_TEMPLATE, VILLA_ROOMY, VILLA_TEMPLATE } from './templates';

/** Улица-артерия: рёбра и узлы решётки, по которым она идёт. */
export interface Artery {
  edges: number[];
  nodes: number[];
  /** Ширина: артерия — streets.width, улочка от неё — streets.lanes.width. */
  width: number;
  /** Идёт от проспекта (или от площади у него) — по ней до проспекта можно дойти улицей, без переулков. */
  rooted: boolean;
}

/** Здание вдоль улицы: прямоугольник и куда смотрит вход (на улицу). */
export interface Placement {
  rect: Rect;
  face: 'N' | 'S' | 'E' | 'W';
}

export interface StreetPlan {
  arteries: Artery[];
  dorms: Placement[];
  villas: Placement[];
  /** Склад Протектората (на окраине, у улицы от проспекта) или null. */
  arsenal: Placement | null;
  /** Тюрьма Протектората (у улицы от проспекта, вдали от Управы и склада) или null. */
  prison: Placement | null;
  /** Академия ВС (у улицы от проспекта, не у склада и тюрьмы) или null. */
  academy: Placement | null;
  /** Городская больница (у улицы от проспекта в Старом городе) или null. */
  hospital: Placement | null;
}

/**
 * Улицы-артерии от проспекта и места под общежития и особняки. Работает по решётке после
 * разметки регионов, до лабиринта: рёбра артерий сразу вырезаются (carved), места зданий
 * становятся пустотами — лабиринт их обходит, а переулки подходят к ним снаружи.
 */
export function planStreets(lat: Lattice, rng: Rng, hLines: readonly number[], plaza: { rect: Rect; side: 'N' | 'S' }, blocked: readonly Rect[], mapW: number, mapH: number, nexus: Rect | null = null, upperX: number | null = null, oldX: number | null = null): StreetPlan {
  const S = GENERATOR.streets;
  const arteries: Artery[] = [];
  const inArtery = new Uint8Array(lat.edges.length);
  const usable = (e: LEdge | undefined): e is LEdge => {
    if (!e || !e.valid || e.virtual) return false;
    const A = lat.nodes[e.a];
    const B = lat.nodes[e.b];
    return A.region === 'city' && B.region === 'city' && e.district === 'residential';
  };
  const idOf = (e: LEdge) => lat.edges.indexOf(e);

  // Корни стволов: узлы проспекта (в обе стороны) и узлы у площади (вглубь от проспекта).
  interface Cand { i: number; dir: -1 | 1; spine: LEdge[]; rooted: boolean; }
  const cands: Cand[] = [];
  const walk = (i: number, j0: number, dir: -1 | 1, steps: number): LEdge[] => {
    const out: LEdge[] = [];
    let j = j0;
    for (let k = 0; k < steps; k++) {
      const e = dir < 0 ? lat.vEdge(i, j - 1) : lat.vEdge(i, j);
      if (!usable(e) || inArtery[idOf(e)]) break;
      out.push(e);
      j += dir;
    }
    return out;
  };
  const w3 = GENERATOR.alley.mainWidth;
  // Главный проспект — первый в hLines (у него площадь; «сторона без стволов» — от него).
  const hLine = hLines[0];
  for (let i = 0; i < lat.cols; i++) {
    for (const line of hLines) {
      // Ствол — только от узла на асфальте проспекта (за его концом линия — обычная решётка).
      if (!lat.node(i, line).onAvenue) continue;
      for (const dir of [-1, 1] as const) {
        const spine = walk(i, line, dir, rng.int(S.branchRow[0], S.branchRow[1]));
        if (spine.length >= S.minSpine) cands.push({ i, dir, spine, rooted: true });
      }
    }
    // У площади: от её дальнего края — вглубь квартала.
    const dir: -1 | 1 = plaza.side === 'N' ? -1 : 1;
    for (let j = 0; j < lat.rows; j++) {
      const n = lat.node(i, j);
      if (n.region !== 'city' || !rectsOverlap({ x: n.x, y: n.y, w: w3, h: w3 }, plaza.rect, 1)) continue;
      const spine = walk(i, j, dir, rng.int(S.branchRow[0], S.branchRow[1]) - 1);
      if (spine.length >= S.minSpine - 1) cands.push({ i, dir, spine, rooted: true });
    }
  }
  // Длинные стволы — первыми, при равенстве — в случайном порядке.
  rng.shuffle(cands);
  cands.sort((a, b) => b.spine.length - a.spine.length);
  const count = rng.int(S.spines[0], S.spines[1]);
  const chosen: Cand[] = [];
  for (const c of cands) {
    if (chosen.length >= count) break;
    if (chosen.some((o) => o.dir === c.dir && Math.abs(o.i - c.i) < S.minApart)) continue;
    chosen.push(c);
  }
  // Сторона проспекта, куда не вышло ни одного ствола (там Управа и КПП), — улица начинается
  // через detachedRow линий решётки от проспекта; к ней ведут переулки.
  for (const dir of [-1, 1] as const) {
    if (chosen.some((c) => c.dir === dir)) continue;
    const alt: Cand[] = [];
    for (const row of S.detachedRow) {
      for (let i = 0; i < lat.cols; i++) {
        const j0 = hLine + dir * row;
        if (j0 < 0 || j0 >= lat.rows || lat.node(i, j0).region !== 'city') continue;
        const spine = walk(i, j0, dir, 1);
        if (spine.length >= 1) alt.push({ i, dir, spine, rooted: false });
      }
    }
    rng.shuffle(alt);
    for (const c of alt) {
      if (chosen.filter((o) => o.dir === dir).length >= 2) break;
      if (chosen.some((o) => o.dir === dir && Math.abs(o.i - c.i) < S.minApart + 2)) continue;
      chosen.push(c);
    }
  }
  const newArtery = (rooted: boolean): Artery => ({ edges: [], nodes: [], width: S.width, rooted });
  const add = (art: Artery, e: LEdge) => {
    const id = idOf(e);
    if (inArtery[id]) return;
    inArtery[id] = 1;
    art.edges.push(id);
    for (const n of [e.a, e.b]) if (!art.nodes.includes(n)) art.nodes.push(n);
  };
  const branchNodes: { node: number; dir: -1 | 1; rooted: boolean }[] = [];
  for (const c of chosen) {
    const art = newArtery(c.rooted);
    for (const e of c.spine) add(art, e);
    const last = c.spine[c.spine.length - 1];
    const end = lat.nodes[c.dir < 0 ? Math.min(last.a, last.b) : Math.max(last.a, last.b)];
    const j = end.j;
    // Ветви вдоль горизонтальной линии в обе стороны.
    for (const dx of [-1, 1]) {
      let i = c.i;
      for (let k = 0; k < S.branchMax; k++) {
        const e = dx < 0 ? lat.hEdge(i - 1, j) : lat.hEdge(i, j);
        if (!usable(e) || inArtery[idOf(e)] || lat.nodes[e.a].onAvenue || lat.nodes[e.b].onAvenue) break;
        add(art, e);
        i += dx;
        if (Math.abs(i - c.i) >= 2) branchNodes.push({ node: j * lat.cols + i, dir: c.dir, rooted: c.rooted });
      }
    }
    arteries.push(art);
  }
  // Улочки поменьше: от ветвей дальше вглубь кварталов.
  const U = S.lanes;
  const laneCols: { i: number; dir: number }[] = [];
  rng.shuffle(branchNodes);
  for (const { node, dir, rooted } of branchNodes) {
    const n = lat.nodes[node];
    if (!rng.chance(U.chance) || laneCols.some((o) => o.dir === dir && Math.abs(o.i - n.i) < U.minApart)) continue;
    const edges = walk(n.i, n.j, dir, U.length[1]);
    if (edges.length < U.length[0]) continue;
    const art: Artery = { edges: [], nodes: [], width: U.width, rooted };
    for (const e of edges) add(art, e);
    laneCols.push({ i: n.i, dir });
    arteries.push(art);
  }
  for (const a of arteries) {
    for (const id of a.edges) {
      const e = lat.edges[id];
      e.carved = true;
      e.tree = true;
      e.artery = true;
      e.width = a.width;
    }
  }

  // Места под здания: вдоль горизонтальных рёбер артерий, по одну сторону от улицы.
  const taken: Rect[] = [];
  const arteryRects = arteries.flatMap((a) => a.edges.map((id) => lat.edgeBounds(lat.edges[id], a.width)));
  const margin = GENERATOR.border + 3;
  const fits = (r: Rect) =>
    r.x >= margin && r.y >= margin && r.x + r.w <= mapW - margin && r.y + r.h <= mapH - margin &&
    !blocked.some((b) => rectsOverlap(r, b, 3)) && !taken.some((b) => rectsOverlap(r, b, 3)) && !arteryRects.some((b) => rectsOverlap(r, b, 1));
  const streetEdges = arteries.flatMap((a) => a.edges);
  /** Случайное место вдоль улицы под шаблон (входом на улицу) или null. */
  const candidate = (tpl: readonly string[], gap: number, edges: readonly number[], r: Rng = rng): Placement | null => {
    const tw = tpl[0].length;
    const th = tpl.length;
    {
      const e = lat.edges[r.pick(edges)];
      const A = lat.nodes[e.a];
      const B = lat.nodes[e.b];
      const before = r.chance(0.5);
      let rect: Rect;
      let face: Placement['face'];
      if (e.horizontal) {
        const x = r.int(Math.min(A.x, B.x) - (tw >> 1), Math.max(A.x, B.x));
        rect = before ? { x, y: Math.min(A.y, B.y) - gap - th, w: tw, h: th } : { x, y: Math.max(A.y, B.y) + e.width + gap, w: tw, h: th };
        face = before ? 'S' : 'N';
      } else {
        // Вдоль вертикальной улицы шаблон повёрнут: ширина и высота меняются местами.
        const y = r.int(Math.min(A.y, B.y) - (tw >> 1), Math.max(A.y, B.y));
        rect = before ? { x: Math.min(A.x, B.x) - gap - th, y, w: th, h: tw } : { x: Math.max(A.x, B.x) + e.width + gap, y, w: th, h: tw };
        face = before ? 'E' : 'W';
      }
      return fits(rect) ? { rect, face } : null;
    }
  };
  // Полосы достатка: общежития — западнее стены Верхнего города (Слобода и Старый город), особняки — за ней.
  const DS = GENERATOR.wealth;
  const west = (r: Rect) => upperX === null || r.x + r.w <= upperX - 2;
  const east = (r: Rect) => upperX === null || r.x >= upperX + DS.wall + 2;
  const place = (tpl: readonly string[], n: number, gap: number, tries: number, where: (r: Rect) => boolean): Placement[] => {
    const out: Placement[] = [];
    // Сперва — в своей полосе; не набралось нужного минимума (проверка карты) — где придётся.
    for (const strict of [true, false]) {
      for (let t = 0; t < tries && out.length < n && streetEdges.length; t++) {
        const p = candidate(tpl, gap, streetEdges);
        if (!p || (strict && !where(p.rect))) continue;
        taken.push(p.rect);
        out.push(p);
      }
      if (out.length >= 2) break;
    }
    return out;
  };
  const avenueNodes = lat.nodes.filter((n) => n.onAvenue && hLines.includes(n.j));
  const toAvenue = (r: Rect) => Math.min(...avenueNodes.map((n) => Math.hypot(n.x - (r.x + r.w / 2), n.y - (r.y + r.h / 2))));
  const D = GENERATOR.dorms;
  const V = GENERATOR.villas;
  // Общежитий и особняков — по площади города (числа конфига — на GENERATOR.areaBase).
  const k = areaMul(mapW, mapH);
  const roomy = GENERATOR.homes === 'roomy';
  const dorms = place(roomy ? DORM_ROOMY : DORM_TEMPLATE, Math.round(rng.int(D.count[0], D.count[1]) * k), D.gap, Math.round(D.tries * k), west);
  const villas = place(roomy ? VILLA_ROOMY : VILLA_TEMPLATE, Math.round(rng.int(V.count[0], V.count[1]) * k), V.gap, Math.round(V.tries * k), east);

  // Склад Протектората — последним и на своём генераторе (fork не сдвигает общий — штаб, общежития и
  // особняки остаются где были). Здание с крыльцом велико для места «вдоль улицы», поэтому — любое
  // свободное место на окраине, откуда до улицы, начинающейся у проспекта (не переулок, не отдельная
  // улица, к которой ведут переулки), не дальше road.reach: из таких — самое далёкое от проспекта
  // (с поправкой на длину проезда). Крыльцо — в сторону проспекта.
  const AR = GENERATOR.arsenal;
  const arng = rng.fork(0xa75e);
  const rootedRects = arteries.filter((a) => a.rooted).flatMap((a) => a.edges.map((id) => lat.edgeBounds(lat.edges[id], a.width)));
  const aw = ARSENAL_TEMPLATE[0].length;
  const ah = ARSENAL_TEMPLATE.length;
  // Проспектов два: «к проспекту» — к ближайшему по вертикали узлу проспекта у этого места.
  const avYAt = (x: number, y: number) => {
    let best = mapH / 2;
    let bestD = Infinity;
    for (const n of avenueNodes) {
      const d = Math.abs(n.y - y) + Math.abs(n.x - x) * 0.25;
      if (d < bestD) {
        bestD = d;
        best = n.y;
      }
    }
    return best;
  };
  const avY = avenueNodes.length ? avenueNodes[0].y : mapH / 2;
  const roadTo = (fx: number, fy: number) => {
    let road = Infinity;
    for (const r of rootedRects) road = Math.min(road, Math.hypot(Math.max(r.x - fx, 0, fx - r.x - r.w), Math.max(r.y - fy, 0, fy - r.y - r.h)));
    return road;
  };
  let arsenal: Placement | null = null;
  let arsenalScore = -Infinity;
  for (let t = 0; t < AR.tries && rootedRects.length && avenueNodes.length; t++) {
    // Склад стоит крыльцом к проспекту (вход сверху/снизу) или, где так не помещается, боком (вход сбоку).
    const upright = arng.chance(0.5);
    const w = upright ? aw : ah;
    const h = upright ? ah : aw;
    const rect: Rect = { x: arng.int(margin, mapW - margin - w), y: arng.int(margin, mapH - margin - h), w, h };
    if (!fits(rect)) continue;
    let face: Placement['face'];
    let road: number;
    if (upright) {
      face = rect.y + h / 2 < avYAt(rect.x + w / 2, rect.y + h / 2) ? 'S' : 'N';
      road = roadTo(rect.x + w / 2, face === 'S' ? rect.y + h : rect.y);
    } else {
      const east = roadTo(rect.x + w, rect.y + h / 2);
      const west = roadTo(rect.x, rect.y + h / 2);
      face = east <= west ? 'E' : 'W';
      road = Math.min(east, west);
    }
    if (road > AR.road.reach) continue;
    // Склад — в Верхнем городе (ближе к ГЭС и порту), если там нашлось место.
    const score = toAvenue(rect) - road * AR.road.penalty + (east(rect) ? AR.upperBonus : 0);
    if (score > arsenalScore) {
      arsenal = { rect, face };
      arsenalScore = score;
    }
  }
  if (arsenal) taken.push(arsenal.rect);

  // Тюрьма — так же, на своём генераторе: у улицы от проспекта, не у склада, на расстоянии от Управы
  // около nexusIdeal (отдельная цель штурма, но конвою с задержанным не через весь город).
  const PR = GENERATOR.prison;
  const prng = rng.fork(0x9215);
  const pw = PRISON_TEMPLATE[0].length;
  const ph = PRISON_TEMPLATE.length;
  const centre = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
  const nx = nexus ? centre(nexus) : { x: mapW / 2, y: avY };
  const ac = arsenal ? centre(arsenal.rect) : null;
  let prison: Placement | null = null;
  let prisonScore = -Infinity;
  // Строгий проход, потом (места не нашлось) — с ослабленными условиями (relax).
  for (const relax of [1, PR.relax]) {
    for (let t = 0; t < PR.tries && rootedRects.length && avenueNodes.length; t++) {
      // Здание стоит вдоль (вход сверху/снизу) или поперёк (вход сбоку) — где поместится.
      const upright = prng.chance(0.5);
      const w = upright ? pw : ph;
      const h = upright ? ph : pw;
      const rect: Rect = { x: prng.int(margin, mapW - margin - w), y: prng.int(margin, mapH - margin - h), w, h };
      if (!fits(rect)) continue;
      const c = centre(rect);
      if (ac && Math.hypot(ac.x - c.x, ac.y - c.y) < PR.arsenalMin / relax) continue;
      let face: Placement['face'];
      let road: number;
      if (upright) {
        face = rect.y + h / 2 < avYAt(rect.x + w / 2, rect.y + h / 2) ? 'S' : 'N';
        road = roadTo(rect.x + w / 2, face === 'S' ? rect.y + h : rect.y);
      } else {
        const east = roadTo(rect.x + w, rect.y + h / 2);
        const west = roadTo(rect.x, rect.y + h / 2);
        face = east <= west ? 'E' : 'W';
        road = Math.min(east, west);
      }
      if (road > PR.road.reach * relax) continue;
      // Тюрьма — западнее стены (ближе к фронту, откуда ведут пленных), если там нашлось место.
      const score = -Math.abs(Math.hypot(nx.x - c.x, nx.y - c.y) - PR.nexusIdeal) - road * PR.road.penalty - (west(rect) ? 0 : PR.upperPenalty);
      if (score > prisonScore) {
        prison = { rect, face };
        prisonScore = score;
      }
    }
    if (prison) break;
  }
  if (prison) taken.push(prison.rect);

  // Академия ВС — так же, на своём генераторе (места остальных зданий не сдвигаются): у улицы от проспекта,
  // не у склада и тюрьмы, на расстоянии от Управы около nexusIdeal.
  const AC = GENERATOR.academy;
  const crng = rng.fork(0xacad);
  const cw = ACADEMY_TEMPLATE[0].length;
  const ch = ACADEMY_TEMPLATE.length;
  const others = [arsenal, prison].filter((p): p is Placement => !!p).map((p) => centre(p.rect));
  let academy: Placement | null = null;
  let academyScore = -Infinity;
  for (const relax of AC.relax) {
    for (let t = 0; t < AC.tries && rootedRects.length && avenueNodes.length; t++) {
      const upright = crng.chance(0.5);
      const w = upright ? cw : ch;
      const h = upright ? ch : cw;
      const rect: Rect = { x: crng.int(margin, mapW - margin - w), y: crng.int(margin, mapH - margin - h), w, h };
      if (!fits(rect)) continue;
      const c = centre(rect);
      if (others.some((o) => Math.hypot(o.x - c.x, o.y - c.y) < AC.apart / relax)) continue;
      let face: Placement['face'];
      let road: number;
      if (upright) {
        face = rect.y + h / 2 < avYAt(rect.x + w / 2, rect.y + h / 2) ? 'S' : 'N';
        road = roadTo(rect.x + w / 2, face === 'S' ? rect.y + h : rect.y);
      } else {
        const east = roadTo(rect.x + w, rect.y + h / 2);
        const west = roadTo(rect.x, rect.y + h / 2);
        face = east <= west ? 'E' : 'W';
        road = Math.min(east, west);
      }
      if (road > AC.road.reach * relax) continue;
      const score = -Math.abs(Math.hypot(nx.x - c.x, nx.y - c.y) - AC.nexusIdeal) - road * AC.road.penalty - (west(rect) ? 0 : AC.upperPenalty);
      if (score > academyScore) {
        academy = { rect, face };
        academyScore = score;
      }
    }
    if (academy) break;
  }
  if (academy) taken.push(academy.rect);

  // Городская больница — так же, на своём генераторе (места остальных зданий не сдвигаются): у улицы от проспекта
  // в Старом городе, не у склада, тюрьмы и академии, на расстоянии от Управы около nexusIdeal.
  const HS = GENERATOR.hospital;
  const hrng = rng.fork(0x4057);
  const hw = HOSPITAL_TEMPLATE[0].length;
  const hh = HOSPITAL_TEMPLATE.length;
  const near3 = [arsenal, prison, academy].filter((p): p is Placement => !!p).map((p) => centre(p.rect));
  const inOld = (r: Rect) => west(r) && (oldX === null || r.x >= oldX + 2);
  let hospital: Placement | null = null;
  let hospitalScore = -Infinity;
  for (const relax of HS.build ? HS.relax : []) {
    for (let t = 0; t < HS.tries && rootedRects.length && avenueNodes.length; t++) {
      const upright = hrng.chance(0.5);
      const w = upright ? hw : hh;
      const h = upright ? hh : hw;
      const rect: Rect = { x: hrng.int(margin, mapW - margin - w), y: hrng.int(margin, mapH - margin - h), w, h };
      if (!fits(rect)) continue;
      // Старый город; на последнем проходе — где угодно западнее стены.
      if (!(relax >= HS.anyWest ? west(rect) : inOld(rect))) continue;
      const c = centre(rect);
      if (near3.some((o) => Math.hypot(o.x - c.x, o.y - c.y) < HS.apart / relax)) continue;
      let face: Placement['face'];
      let road: number;
      if (upright) {
        face = rect.y + h / 2 < avYAt(rect.x + w / 2, rect.y + h / 2) ? 'S' : 'N';
        road = roadTo(rect.x + w / 2, face === 'S' ? rect.y + h : rect.y);
      } else {
        const east = roadTo(rect.x + w, rect.y + h / 2);
        const west = roadTo(rect.x, rect.y + h / 2);
        face = east <= west ? 'E' : 'W';
        road = Math.min(east, west);
      }
      if (road > HS.road.reach * relax) continue;
      const score = -Math.abs(Math.hypot(nx.x - c.x, nx.y - c.y) - HS.nexusIdeal) - road * HS.road.penalty;
      if (score > hospitalScore) {
        hospital = { rect, face };
        hospitalScore = score;
      }
    }
    if (hospital) break;
  }
  if (hospital) taken.push(hospital.rect);

  // Здания — пустоты решётки: лабиринт туда не заходит.
  const w = GENERATOR.alley.mainWidth;
  for (const p of [...dorms, ...villas, ...(arsenal ? [arsenal] : []), ...(prison ? [prison] : []), ...(academy ? [academy] : []), ...(hospital ? [hospital] : [])]) {
    for (const nd of lat.nodes) if (rectsOverlap({ x: nd.x, y: nd.y, w, h: w }, p.rect, 2)) nd.region = 'void';
    lat.edges.forEach((e, id) => {
      if (!inArtery[id] && rectsOverlap(lat.edgeBounds(e), p.rect, 1)) e.valid = false;
    });
  }
  return { arteries, dorms, villas, arsenal, prison, academy, hospital };
}

/** Асфальт артерий поверх вырезанных переулков. Возвращает прямоугольники каждой артерии. */
export function carveArteries(g: GenGrid, lat: Lattice, plan: StreetPlan): Rect[][] {
  return plan.arteries.map((a) => {
    const w = a.width;
    const rects: Rect[] = [];
    for (const id of a.edges) {
      const e = lat.edges[id];
      const A = lat.nodes[e.a];
      const B = lat.nodes[e.b];
      const k = e.kink;
      if (e.horizontal) {
        rects.push({ x: A.x, y: A.y, w: k - A.x + w, h: w }, { x: k, y: Math.min(A.y, B.y), w, h: Math.abs(B.y - A.y) + w }, { x: k, y: B.y, w: B.x - k + w, h: w });
      } else {
        rects.push({ x: A.x, y: A.y, w, h: k - A.y + w }, { x: Math.min(A.x, B.x), y: k, w: Math.abs(B.x - A.x) + w, h: w }, { x: B.x, y: k, w, h: B.y - k + w });
      }
    }
    for (const n of a.nodes) {
      const nd = lat.nodes[n];
      if (!nd.onAvenue) rects.push({ x: nd.x, y: nd.y, w, h: w });
    }
    for (const r of rects) g.fillRect(r, T.STREET);
    return rects;
  });
}
