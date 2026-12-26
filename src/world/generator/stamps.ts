import type { Rect } from '../../core/math';
import type { Rng } from '../../core/rng';
import { GENERATOR } from '../../config/generator';
import { T, SOLID, type TileId } from '../tiles';
import type { Poi, PoiType } from '../GameMap';
import type { GenGrid } from './GenGrid';
import type { GateSpec } from './layout';

/** Выход штампа: проходимые клетки на его краю и направление наружу. */
export interface Exit {
  tiles: { x: number; y: number }[];
  dx: number;
  dy: number;
}

const TEMPLATE_TILES: Record<string, TileId> = {
  M: T.METAL,
  '#': T.WALL,
  ',': T.INTERIOR,
  c: T.INTERIOR,
  C: T.INTERIOR,
  D: T.DOOR,
  d: T.DOOR,
  ':': T.PLAZA,
  g: T.GATE,
  F: T.INTERIOR,
  k: T.BUNKER,
  o: T.WASTE,
  // КПП-«позиционки» (CHECKPOINT_TYPES): открытая земля, траншея (` — с постом), пропасть, скала.
  '.': T.WASTE,
  _: T.TRENCH,
  '`': T.TRENCH,
  // Ход сообщения и передние траншеи повстанцев в полосе пустоши перед КПП (отдельный символ: полоса считается
  // «землёй пустоши» для середины — outlands_exit).
  λ: T.TRENCH,
  '"': T.CHASM,
  Ж: T.ROCK,
  B: T.BARRIER,
  // Передовой блиндаж повстанцев в полосе пустоши КПП: Σ — сруб, Θ — дощатый пол, Δ — порог (пол в проёме),
  // Π — место отдыха и Ξ — ящик (пол + точка интереса).
  Σ: T.DUGOUT_WALL,
  Θ: T.DUGOUT,
  Δ: T.DUGOUT,
  Π: T.DUGOUT,
  Ξ: T.DUGOUT,
  P: T.BUNKER,
  R: T.BUNKER,
  T: T.INTERIOR,
  b: T.INTERIOR,
  w: T.INTERIOR,
  q: T.INTERIOR,
  r: T.INTERIOR,
  m: T.INTERIOR,
  к: T.INTERIOR,
  с: T.INTERIOR,
  x: T.INTERIOR,
  v: T.GARDEN,
  h: T.HEDGE,
  t: T.GARDEN,
  p: T.INTERIOR,
  y: T.INTERIOR,
  u: T.INTERIOR,
  l: T.INTERIOR,
  n: T.INTERIOR,
  e: T.INTERIOR,
  H: T.INTERIOR,
  a: T.INTERIOR,
  J: T.INTERIOR,
  Z: T.INTERIOR,
  // Склад Протектората: стеллажи, стойки, верстак, столы и койки — мебель, за которой можно укрыться
  // (BARRIER: не пройти, видно поверх); полы — INTERIOR, крыльцо — бетон.
  S: T.BARRIER,
  '€': T.BARRIER,
  A: T.BARRIER,
  G: T.BARRIER,
  O: T.BARRIER,
  U: T.BARRIER,
  K: T.BARRIER,
  W: T.BARRIER,
  I: T.BARRIER,
  V: T.BARRIER,
  '2': T.BARRIER,
  '4': T.BARRIER,
  '5': T.BARRIER,
  s: T.INTERIOR,
  j: T.INTERIOR,
  N: T.INTERIOR,
  f: T.INTERIOR,
  z: T.INTERIOR,
  '1': T.INTERIOR,
  '3': T.INTERIOR,
  L: T.DOOR,
  Y: T.BUNKER,
  X: T.BUNKER,
  Q: T.BUNKER,
  E: T.BUNKER,
  // Тюрьма Протектората: камеры, коридор, караулка, допросная, изъятое — пол; двор и его посты — бетон;
  // стол инспектора и стеллажи изъятого — мебель-укрытие.
  '6': T.INTERIOR,
  '7': T.INTERIOR,
  '0': T.INTERIOR,
  '9': T.INTERIOR,
  '&': T.INTERIOR,
  '8': T.BUNKER,
  '+': T.BUNKER,
  '%': T.BARRIER,
  '=': T.BARRIER,
  // Тюрьма 2.0: шлюз, оружейная (стойки, стеллажи боекомплекта, запертая дверь), допросная, караулка
  // (койки, стол, шкафчики), приёмная (стойка, место задержанного, скамья), площадка (маяки, мачты,
  // места сброса).
  '<': T.INTERIOR,
  '(': T.INTERIOR,
  '[': T.BARRIER,
  ']': T.BARRIER,
  '/': T.DOOR,
  '$': T.INTERIOR,
  '~': T.BARRIER,
  '^': T.BARRIER,
  '*': T.BARRIER,
  '|': T.BARRIER,
  '@': T.INTERIOR,
  '{': T.BARRIER,
  '}': T.INTERIOR,
  ';': T.BARRIER,
  '?': T.BUNKER,
  '!': T.BARRIER,
  '>': T.BUNKER,
  // Академия ВС: тир, класс, кубрик, столовая, кабинет, вахта — пол; плац — бетон; рубеж, парты, койки,
  // шкафы, столы, ограждение и стойка вахты, полоса препятствий и флагшток — мебель-укрытие; доска — на стене.
  'и': T.INTERIOR,
  'ш': T.INTERIOR,
  'ч': T.BARRIER,
  'ж': T.INTERIOR,
  'э': T.INTERIOR,
  'Э': T.BARRIER,
  'щ': T.BARRIER,
  'л': T.INTERIOR,
  'Д': T.METAL,
  'Л': T.INTERIOR,
  'з': T.BARRIER,
  'п': T.BUNKER,
  'ф': T.BARRIER,
  'б': T.BARRIER,
  'г': T.INTERIOR,
  'ц': T.BARRIER,
  'Ц': T.BARRIER,
  'ы': T.INTERIOR,
  'Ы': T.BARRIER,
  'В': T.INTERIOR,
  'в': T.INTERIOR,
  'ь': T.BARRIER,
  'т': T.INTERIOR,
  'Я': T.BARRIER,
  'я': T.INTERIOR,
  // Городская больница: палаты, ординаторская, приёмный покой, тамбур и посты у дверей — пол; койки (изголовье и
  // изножье), шкафы с аптечками, стол ординаторской и стойка регистратуры — мебель-укрытие (рисует HospitalRenderer).
  'Б': T.BARRIER,
  'Ю': T.BARRIER,
  'ю': T.INTERIOR,
  'й': T.INTERIOR,
  'Й': T.INTERIOR,
  'Ъ': T.BARRIER,
  'ъ': T.BARRIER,
  'Ф': T.INTERIOR,
  'Щ': T.BARRIER,
  'Ш': T.INTERIOR,
  'ё': T.INTERIOR,
  'Ё': T.INTERIOR,
};

/** Точки интереса академии по символам шаблона (ACADEMY_TEMPLATE). */
const ACADEMY_POIS: Record<string, Poi['type']> = {
  'ш': 'academy_target',
  'ч': 'academy_line',
  'ж': 'academy_lane',
  'Э': 'academy_head_desk',
  'щ': 'academy_locker',
  'Д': 'academy_board',
  'Л': 'academy_lectern',
  'з': 'academy_desk',
  'ф': 'academy_flag',
  'б': 'academy_obstacle',
  'ц': 'academy_bunk',
  'Ц': 'academy_bunk_tile',
  'Ы': 'academy_table',
  'ь': 'academy_rail',
  'т': 'academy_turnstile',
  'Я': 'academy_counter',
  'я': 'academy_post',
};

/** Точки интереса больницы по символам шаблона (HOSPITAL_TEMPLATE). */
const HOSPITAL_POIS: Record<string, Poi['type']> = {
  'Б': 'hospital_bed_head',
  'Ю': 'hospital_bed_tile',
  'Ъ': 'hospital_cabinet',
  'ъ': 'hospital_table',
  'Щ': 'hospital_counter',
  'Ш': 'hospital_intake',
  'Й': 'hospital_hub_spot',
  'Ё': 'hospital_post',
};

/** Точки интереса тюрьмы по символам шаблона (PRISON_TEMPLATE). */
const PRISON_POIS: Record<string, Poi['type']> = {
  '7': 'prison_post',
  '+': 'prison_post',
  '%': 'prison_desk',
  '=': 'prison_shelf',
  '[': 'prison_rack',
  ']': 'prison_ammo',
  '/': 'prison_armory_door',
  '~': 'prison_itable',
  '^': 'prison_cot',
  '*': 'prison_table',
  '|': 'prison_locker',
  '{': 'prison_counter',
  '}': 'prison_intake',
  ';': 'prison_bench',
  '?': 'prison_beacon',
  '!': 'prison_mast',
  '>': 'prison_drop',
};

/** Точки интереса склада по символам шаблона (ARSENAL_TEMPLATE). */
const ARSENAL_POIS: Record<string, Poi['type']> = {
  S: 'arsenal_rack',
  A: 'arsenal_ammo',
  G: 'arsenal_grenades',
  L: 'arsenal_vault',
  W: 'arsenal_window',
  K: 'arsenal_desk',
  I: 'arsenal_ledger',
  V: 'arsenal_cot',
  O: 'arsenal_bench',
  U: 'arsenal_repair',
  '5': 'arsenal_issue',
  '2': 'arsenal_table',
  '4': 'arsenal_mast',
  X: 'arsenal_drop',
  Q: 'arsenal_beacon',
  E: 'arsenal_post',
  '3': 'arsenal_post',
};

export interface StampResult {
  exits: Exit[];
  cells: Rect[];
  /** Общие камеры (символ C). */
  commonCells: Rect[];
  /** Жилые комнаты (r) и общие комнаты / гостиные (m). */
  rooms: Rect[];
  commons: Rect[];
  /**
   * Помещения по символам: штаб ТС — l отдых, n столовая, e кабинет, a приёмная, p цех; склад —
   * s зал, j гранатный отсек, N мастерская, f выдача, e контора, 1 бытовка, z караулка, Y крыльцо;
   * тюрьма — 6 камеры, 0 караулка, 9 кабинет, & изъятое, 8 двор, < шлюз, ( оружейная, $ допросная, @ приёмная;
   * академия — и тир, э кабинет, л класс, п плац, г кубрик, ы столовая, В вахта, в вестибюль;
   * больница — ю палаты, й ординаторская, Ф приёмный покой, ё тамбур; общежитие — к кухня, с душевая.
   */
  areas: Record<string, Rect[]>;
}

/**
 * Переносит ASCII-шаблон в сетку (с блокировкой), ставит зоны и точки интереса.
 * zoneOf(ch) возвращает id зоны для символа шаблона. own — свои места службы вместо общих по символам (Управа).
 */
export function stampTemplate(
  g: GenGrid,
  rows: readonly string[],
  x0: number,
  y0: number,
  zoneOf: (ch: string, x: number, y: number) => number,
  pois: Poi[],
  own?: Readonly<Record<string, PoiType>>,
): StampResult {
  const h = rows.length;
  const w = rows[0].length;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ch = rows[y][x];
      const t = TEMPLATE_TILES[ch] ?? T.WALL;
      g.set(x0 + x, y0 + y, t, true);
      g.zones[(y0 + y) * g.w + x0 + x] = zoneOf(ch, x, y);
      if (ch === 'F') pois.push({ type: 'nexus_desk', x: x0 + x, y: y0 + y });
      if (ch === 'P' || ch === '`') pois.push({ type: 'checkpoint_post', x: x0 + x, y: y0 + y });
      if (ch === 'R') pois.push({ type: 'gate_post', x: x0 + x, y: y0 + y });
      if (ch === 'Π') pois.push({ type: 'dugout_bunk', x: x0 + x, y: y0 + y });
      if (ch === 'Ξ') pois.push({ type: 'dugout_cache', x: x0 + x, y: y0 + y });
      if (ch === 'T') pois.push({ type: 'code_terminal', x: x0 + x, y: y0 + y });
      if (ch === 'b') pois.push({ type: 'bunk', x: x0 + x, y: y0 + y });
      if (ch === 'w') pois.push({ type: 'clerk_desk', x: x0 + x, y: y0 + y });
      if (ch === 'q') pois.push({ type: 'ota_spot', x: x0 + x, y: y0 + y });
      if (ch === 'x') pois.push({ type: 'dorm_table', x: x0 + x, y: y0 + y });
      if (ch === 't') pois.push({ type: 'tree', x: x0 + x, y: y0 + y });
      if (ch === 'Z') pois.push({ type: 'partisan_cage', x: x0 + x, y: y0 + y });
      if (ch === 'y') pois.push({ type: 'ration_line', x: x0 + x, y: y0 + y });
      if (ch === 'u') pois.push({ type: 'cwu_store', x: x0 + x, y: y0 + y });
      if (ch === 'H') pois.push({ type: 'cwu_head_desk', x: x0 + x, y: y0 + y });
      if (ch === 'J') pois.push({ type: 'cwu_hire', x: x0 + x, y: y0 + y });
      const ap = own ? own[ch] : ARSENAL_POIS[ch] ?? PRISON_POIS[ch] ?? ACADEMY_POIS[ch] ?? HOSPITAL_POIS[ch];
      if (ap) pois.push({ type: ap, x: x0 + x, y: y0 + y });
    }
  }
  g.lockRect({ x: x0, y: y0, w, h });

  // Камеры: связные области 'c' (одиночные) и 'C' (общие).
  const regions = (mark: string): Rect[] => {
    const out: Rect[] = [];
    const seen = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (rows[y][x] !== mark || seen[y * w + x]) continue;
        let minX = x, maxX = x, minY = y, maxY = y;
        const stack = [[x, y]];
        seen[y * w + x] = 1;
        while (stack.length) {
          const [cx, cy] = stack.pop()!;
          minX = Math.min(minX, cx); maxX = Math.max(maxX, cx);
          minY = Math.min(minY, cy); maxY = Math.max(maxY, cy);
          for (const [nx, ny] of [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]]) {
            if (nx < 0 || ny < 0 || nx >= w || ny >= h || seen[ny * w + nx] || rows[ny][nx] !== mark) continue;
            seen[ny * w + nx] = 1;
            stack.push([nx, ny]);
          }
        }
        out.push({ x: x0 + minX, y: y0 + minY, w: maxX - minX + 1, h: maxY - minY + 1 });
      }
    }
    return out;
  };
  const cells = regions('c');
  const commonCells = regions('C');
  const rooms = regions('r');
  const commons = regions('m');
  const areas: Record<string, Rect[]> = {};
  for (const mark of 'lneapsfzNYj1609&8<($@иэлпгыВвюйФёкс') if (rows.some((r) => r.includes(mark))) areas[mark] = regions(mark);

  // Выходы: группы проходимых клеток на краях шаблона.
  const exits: Exit[] = [];
  const passable = (ch: string) => SOLID[TEMPLATE_TILES[ch] ?? T.WALL] === 0;
  const scanSide = (coords: { x: number; y: number }[], dx: number, dy: number) => {
    let cur: Exit | null = null;
    for (const c of coords) {
      if (passable(rows[c.y][c.x])) {
        if (!cur) {
          cur = { tiles: [], dx, dy };
          exits.push(cur);
        }
        cur.tiles.push({ x: x0 + c.x, y: y0 + c.y });
      } else {
        cur = null;
      }
    }
  };
  const top = [], bottom = [], left = [], right = [];
  for (let x = 0; x < w; x++) {
    top.push({ x, y: 0 });
    bottom.push({ x, y: h - 1 });
  }
  for (let y = 1; y < h - 1; y++) {
    left.push({ x: 0, y });
    right.push({ x: w - 1, y });
  }
  scanSide(top, 0, -1);
  scanSide(bottom, 0, 1);
  scanSide(left, -1, 0);
  scanSide(right, 1, 0);
  return { exits, cells, commonCells, rooms, commons, areas };
}

/**
 * Прокапывает проход от выхода наружу. Готово, когда в проходимое упёрлись минимум
 * minHits соседних клеток полосы (для узкой двери — все). Клетки, упёршиеся раньше, дальше не идут.
 * Возвращает false, если по пути заблокированная стена или слишком далеко (сетка не меняется).
 */
export function carveConnector(g: GenGrid, exit: Exit, maxLen: number, tile: TileId = T.FLOOR): boolean {
  const n = exit.tiles.length;
  const minHits = Math.min(n, 2);
  const stop = new Int32Array(n).fill(-1);
  for (let s = 1; s <= maxLen; s++) {
    for (let k = 0; k < n; k++) {
      if (stop[k] >= 0) continue;
      const x = exit.tiles[k].x + exit.dx * s;
      const y = exit.tiles[k].y + exit.dy * s;
      if (!g.inside(x, y)) return false;
      if (g.passable(x, y)) stop[k] = s;
      else if (g.isLocked(x, y)) return false;
    }
    // Есть ли minHits подряд упёршихся клеток?
    let run = 0;
    let ok = false;
    for (let k = 0; k < n; k++) {
      run = stop[k] >= 0 ? run + 1 : 0;
      if (run >= minHits) ok = true;
    }
    if (!ok) continue;
    for (let k = 0; k < n; k++) {
      const len = stop[k] >= 0 ? stop[k] : s + 1;
      for (let j = 1; j < len; j++) {
        const x = exit.tiles[k].x + exit.dx * j;
        const y = exit.tiles[k].y + exit.dy * j;
        if (!g.passable(x, y)) g.set(x, y, tile);
      }
    }
    return true;
  }
  return false;
}

/** Площадь раздачи: плитка + будка выдачи рационов у дальнего края. */
export function stampPlaza(g: GenGrid, plaza: Rect, side: 'N' | 'S', zone: number, pois: Poi[]): void {
  g.fillRect(plaza, T.PLAZA);
  g.setZoneRect(plaza, zone);
  const P = GENERATOR.plaza;
  const cx = plaza.x + Math.floor(plaza.w / 2);
  // Дальний от проспекта край площади и направление от него к проспекту.
  const farRow = (h: number) => (side === 'N' ? plaza.y : plaza.y + plaza.h - h);
  const solid = (r: Rect) => {
    g.fillRect(r, T.BARRIER, true);
    g.lockRect(r);
  };
  // Будка раздачи — в левой четверти дальнего края: очередь от окна уходит к проспекту, мимо фонтана.
  const bw = 6;
  const bh = 3;
  const bcx = plaza.x + Math.floor(plaza.w / 4);
  const booth = { x: bcx - bw / 2, y: farRow(bh), w: bw, h: bh };
  g.fillRect(booth, T.METAL, true);
  g.lockRect(booth);
  pois.push({ type: 'ration_window', x: bcx, y: side === 'N' ? booth.y + bh : booth.y - 1 });
  pois.push({ type: 'plaza_center', x: cx, y: plaza.y + Math.floor(plaza.h / 2) });
  // Трибуна Коменданта — посередине дальнего края, лицом к проспекту.
  const tw = P.tribune.w;
  const th = P.tribune.h;
  const tribune = { x: cx - (tw >> 1), y: farRow(th), w: tw, h: th };
  solid(tribune);
  pois.push({ type: 'tribune', ...tribune, face: side === 'N' ? 'S' : 'N' });
  // Фонтан — посередине, ближе к проспекту: перед трибуной остаётся место слушателям.
  const f = P.fountain;
  const depth = Math.round(plaza.h * P.fountainAt);
  const fy = side === 'N' ? plaza.y + depth - (f >> 1) : plaza.y + plaza.h - depth - (f >> 1);
  const fountain = { x: cx - (f >> 1), y: fy, w: f, h: f };
  solid(fountain);
  pois.push({ type: 'fountain', ...fountain });
  // Клумбы у углов со стороны проспекта.
  const pl = P.planter;
  const nearRow = side === 'N' ? plaza.y + plaza.h - P.inset - pl : plaza.y + P.inset;
  for (const x of [plaza.x + P.inset, plaza.x + plaza.w - P.inset - pl]) {
    const r = { x, y: nearRow, w: pl, h: pl };
    solid(r);
    pois.push({ type: 'planter', ...r });
  }
  // Терминал найма — у будки, в углу площади.
  pois.push({ type: 'recruit_terminal', x: plaza.x + 1, y: side === 'N' ? plaza.y + 1 : plaza.y + plaza.h - 2 });
}

/** Прямоугольник, который займёт проход от выхода длиной len. */
export function connectorArea(exit: Exit, len: number): Rect {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const t of exit.tiles) {
    for (const s of [0, len]) {
      x0 = Math.min(x0, t.x + exit.dx * s); x1 = Math.max(x1, t.x + exit.dx * s);
      y0 = Math.min(y0, t.y + exit.dy * s); y1 = Math.max(y1, t.y + exit.dy * s);
    }
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * Проход от выхода с проверкой прямого обзора: если через него открылась прямая длиннее
 * maxStraight — откат. Возвращает false при неудаче (сетка не изменена).
 */
export function carveConnectorChecked(g: GenGrid, exit: Exit, maxLen: number): boolean {
  const area = connectorArea(exit, maxLen);
  const snap = g.snapshot(area);
  if (carveConnector(g, exit, maxLen) && g.maxRunIn(area) <= GENERATOR.alley.maxStraight) return true;
  g.restore(snap);
  return false;
}

/**
 * Вход в город за проходной КПП (GENERATOR.checkpoints.exit). exits — выходы проходной в сторону города, axisY — ряд её
 * оси. Двери у проспекта выходят на площадку перед фасадом; дальше на проспекте — бетонные блоки. Боковые выходы идут
 * в переулок, а где его рядом нет — коротким коленом на проспект: ни один не остаётся тупиком. zoneAt — зона проспекта
 * в тайле (-1 — не проспект): площадка — часть проспекта. Где каждый выход открывается в город — POI city_exit (по ним
 * расходятся звенья штурма и встаёт заслон, WarSystem).
 */
export function carveCityEntrance(g: GenGrid, exits: readonly Exit[], axisY: number, zoneAt: (x: number, y: number) => number, pois: Poi[]): void {
  const C = GENERATOR.checkpoints.exit;
  if (!exits.length) return;
  const dx = exits[0].dx;
  const wall = exits[0].tiles[0].x;
  // Зона проспекта у проходной — для площадки (проспект может начаться на тайл-другой дальше).
  let avenue = -1;
  for (let s = 1; s <= C.forecourt + 4 && avenue < 0; s++) avenue = zoneAt(wall + dx * s, axisY);
  const open = (x: number, y: number, street: boolean) => {
    if (!g.inside(x, y) || g.isLocked(x, y) || g.passable(x, y)) return;
    g.set(x, y, street ? T.STREET : T.FLOOR);
    if (street && avenue >= 0) g.zones[y * g.w + x] = avenue;
  };
  for (let s = 1; s <= C.forecourt; s++) for (let r = C.rows[0]; r <= C.rows[1]; r++) open(wall + dx * s, axisY + r, true);
  for (const e of exits) {
    const y0 = e.tiles[0].y;
    const y1 = e.tiles[e.tiles.length - 1].y;
    const ym = (y0 + y1) >> 1;
    if (y1 >= axisY + C.rows[0] && y0 <= axisY + C.rows[1]) {
      pois.push({ type: 'city_exit', x: wall + dx * 2, y: ym });
      continue;
    }
    if (carveConnectorChecked(g, e, C.flankMax)) {
      // Устье — где проход расступается: переулок сверху или снизу.
      let s = 1;
      while (s < C.flankMax && !g.passable(wall + dx * s, y0 - 1) && !g.passable(wall + dx * s, y1 + 1)) s++;
      pois.push({ type: 'city_exit', x: wall + dx * s, y: ym });
      continue;
    }
    // Колено: от двери до поворота и вдоль фасада к проспекту.
    const up = y0 < axisY;
    for (let s = 1; s <= C.flankTurn[1]; s++) for (const t of e.tiles) open(wall + dx * s, t.y, false);
    for (let s = C.flankTurn[0]; s <= C.flankTurn[1]; s++) {
      for (let y = up ? y1 : y0; y !== axisY; y += up ? 1 : -1) {
        if (zoneAt(wall + dx * s, y) >= 0) break;
        open(wall + dx * s, y, false);
      }
    }
    let y = ym;
    const xm = wall + dx * ((C.flankTurn[0] + C.flankTurn[1]) >> 1);
    while (y !== axisY && zoneAt(xm, y) < 0) y += up ? 1 : -1;
    pois.push({ type: 'city_exit', x: xm, y });
  }
  // Блоки: только на свободном асфальте, не ближе 2 тайлов к другой преграде сверху и снизу (или вплотную к ней).
  for (const [s, r] of C.blocks) {
    const x = wall + dx * s;
    const y = axisY + r;
    let ok = true;
    for (let ox = -2; ok && ox <= 2; ox++) for (let oy = -2; oy <= 3; oy++) if (!g.passable(x + ox, y + oy) || g.isLocked(x + ox, y + oy)) ok = false;
    if (!ok) continue;
    for (const oy of [0, 1]) {
      g.set(x, y + oy, T.BARRIER);
      g.locked[(y + oy) * g.w + x] = 1;
    }
  }
}

/**
 * Кольцевая стена запретной зоны с воротами-КПП. Позицию ворот на каждой стороне подбирает
 * перебором: оба прохода (внутрь и наружу) должны прокопаться, прямой обзор — в пределах нормы.
 * Подъезды к воротам — бетон КПП (`BUNKER`), а не переулок: снаружи и внутри они ложатся на одну
 * прямую с воротами, и брусчаткой дали бы прямую длиннее нормы почти на любой позиции.
 */
export function stampRestricted(g: GenGrid, rect: Rect, gates: GateSpec[], rng: Rng, pois: Poi[]): number {
  const t = GENERATOR.restricted.wallThickness;
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      const ring = x < rect.x + t || y < rect.y + t || x >= rect.x + rect.w - t || y >= rect.y + rect.h - t;
      if (!ring) continue;
      g.set(x, y, T.METAL, true);
      g.locked[y * g.w + x] = 1;
    }
  }
  const maxLen = GENERATOR.connectorMax;
  const maxRun = GENERATOR.alley.maxStraight;
  let placed = 0;
  for (const gate of gates) {
    const horizontalSide = gate.side === 'N' || gate.side === 'S';
    const sideStart = horizontalSide ? rect.x : rect.y;
    const sideLen = horizontalSide ? rect.w : rect.h;
    const positions = [gate.pos];
    for (let k = 0; k < 24; k++) positions.push(sideStart + rng.int(6, sideLen - 6 - gate.width));

    const build = (pos: number) => {
      const cells: { x: number; y: number }[] = [];
      const inner: { x: number; y: number }[] = [];
      const outer: { x: number; y: number }[] = [];
      let dx = 0;
      let dy = 0;
      for (let k = 0; k < gate.width; k++) {
        for (let d = 0; d < t; d++) {
          let x = 0;
          let y = 0;
          if (gate.side === 'N') { x = pos + k; y = rect.y + d; dy = -1; }
          else if (gate.side === 'S') { x = pos + k; y = rect.y + rect.h - 1 - d; dy = 1; }
          else if (gate.side === 'W') { x = rect.x + d; y = pos + k; dx = -1; }
          else { x = rect.x + rect.w - 1 - d; y = pos + k; dx = 1; }
          cells.push({ x, y });
          if (d === 0) outer.push({ x, y });
          if (d === t - 1) inner.push({ x, y });
        }
      }
      const outExit: Exit = { tiles: outer, dx, dy };
      const inExit: Exit = { tiles: inner, dx: -dx, dy: -dy };
      const a1 = connectorArea(outExit, maxLen);
      const a2 = connectorArea(inExit, maxLen);
      const area: Rect = {
        x: Math.min(a1.x, a2.x), y: Math.min(a1.y, a2.y),
        w: Math.max(a1.x + a1.w, a2.x + a2.w) - Math.min(a1.x, a2.x),
        h: Math.max(a1.y + a1.h, a2.y + a2.h) - Math.min(a1.y, a2.y),
      };
      return { cells, outExit, inExit, area, mid: outer[Math.floor(outer.length / 2)] };
    };

    // Перебор позиций: оба прохода должны прокопаться; берём самую короткую прямую.
    let best = -1;
    let bestRun = Infinity;
    for (const pos of positions) {
      const b = build(pos);
      const snap = g.snapshot(b.area);
      for (const c of b.cells) g.set(c.x, c.y, T.GATE, true);
      const ok = carveConnector(g, b.outExit, maxLen, T.BUNKER) && carveConnector(g, b.inExit, maxLen, T.BUNKER);
      const run = ok ? g.maxRunIn(b.area) : Infinity;
      g.restore(snap);
      if (run < bestRun) {
        bestRun = run;
        best = pos;
      }
      if (run <= maxRun) break;
    }
    if (best >= 0 && bestRun < Infinity) {
      const b = build(best);
      for (const c of b.cells) g.set(c.x, c.y, T.GATE, true);
      carveConnector(g, b.outExit, maxLen, T.BUNKER);
      carveConnector(g, b.inExit, maxLen, T.BUNKER);
      pois.push({ type: 'restricted_gate', x: b.mid.x, y: b.mid.y });
    } else {
      // Прямой проход не получается — ставим ворота с «фартуком» в 1 клетку,
      // дальше их соединит проверка связности тоннелем с изломами.
      const b = build(positions[0]);
      for (const c of b.cells) g.set(c.x, c.y, T.GATE, true);
      for (const ex of [b.outExit, b.inExit]) {
        for (const tl of ex.tiles) g.set(tl.x + ex.dx, tl.y + ex.dy, T.BUNKER);
      }
      pois.push({ type: 'restricted_gate', x: b.mid.x, y: b.mid.y });
    }
    placed++;
  }
  return placed;
}

/**
 * Магазин ТС: комната 6×4 в застройке недалеко от площади, дверь 2 тайла в переулок.
 * Возвращает false, если места не нашлось.
 */
export function stampShop(g: GenGrid, rng: Rng, cx: number, cy: number, zone: number, pois: Poi[]): boolean {
  const iw = 6;
  const ih = 4;
  const W = iw + 2;
  const H = ih + 2;
  for (let tries = 0; tries < 3000; tries++) {
    const r = rng.int(10, 45);
    const a = rng.range(0, Math.PI * 2);
    const x0 = Math.round(cx + Math.cos(a) * r) - (W >> 1);
    const y0 = Math.round(cy + Math.sin(a) * r) - (H >> 1);
    const rect: Rect = { x: x0, y: y0, w: W, h: H };
    if (!g.isSolidFree(rect)) continue;
    // Стороны: где снаружи двух соседних клеток стены — проходимо.
    const doors: { tiles: { x: number; y: number }[]; far: { x: number; y: number } }[] = [];
    for (let k = 1; k < W - 2; k++) {
      const top = [{ x: x0 + k, y: y0 }, { x: x0 + k + 1, y: y0 }];
      if (top.every((t) => g.passable(t.x, t.y - 1))) doors.push({ tiles: top, far: { x: x0 + (W >> 1), y: y0 + H - 2 } });
      const bot = [{ x: x0 + k, y: y0 + H - 1 }, { x: x0 + k + 1, y: y0 + H - 1 }];
      if (bot.every((t) => g.passable(t.x, t.y + 1))) doors.push({ tiles: bot, far: { x: x0 + (W >> 1), y: y0 + 1 } });
    }
    for (let k = 1; k < H - 2; k++) {
      const left = [{ x: x0, y: y0 + k }, { x: x0, y: y0 + k + 1 }];
      if (left.every((t) => g.passable(t.x - 1, t.y))) doors.push({ tiles: left, far: { x: x0 + W - 2, y: y0 + (H >> 1) } });
      const right = [{ x: x0 + W - 1, y: y0 + k }, { x: x0 + W - 1, y: y0 + k + 1 }];
      if (right.every((t) => g.passable(t.x + 1, t.y))) doors.push({ tiles: right, far: { x: x0 + 1, y: y0 + (H >> 1) } });
    }
    if (doors.length === 0) continue;
    const door = rng.pick(doors);
    g.fillRect({ x: x0 + 1, y: y0 + 1, w: iw, h: ih }, T.INTERIOR);
    for (const t of door.tiles) g.set(t.x, t.y, T.DOOR);
    g.setZoneRect(rect, zone);
    g.lockRect(rect);
    pois.push({ type: 'shop_counter', x: door.far.x, y: door.far.y });
    return true;
  }
  return false;
}

/**
 * Подъезд к зданию по улице, а не переулком: перед фасадом (сторона входа face) — асфальтовая
 * площадка глубиной apron на всю ширину здания, от неё проезд шириной width до ближайшей улицы
 * из тех, что годятся (target — проспект и улицы от него; кратчайший путь по сетке, не через
 * заблокированные штампы). Тайлы — улица, зона — zone.
 * false — улицы в пределах maxLen нет (тогда хватит обычных выходов).
 */
export function carveAccessRoad(g: GenGrid, rect: Rect, face: 'N' | 'S' | 'E' | 'W', width: number, apron: number, maxLen: number, zone: number, target: (i: number) => boolean = () => true): boolean {
  const W = g.w;
  const H = g.h;
  const inRect = (x: number, y: number) => x >= rect.x && y >= rect.y && x < rect.x + rect.w && y < rect.y + rect.h;
  const ap: Rect =
    face === 'S' ? { x: rect.x, y: rect.y + rect.h, w: rect.w, h: apron }
    : face === 'N' ? { x: rect.x, y: rect.y - apron, w: rect.w, h: apron }
    : face === 'E' ? { x: rect.x + rect.w, y: rect.y, w: apron, h: rect.h }
    : { x: rect.x - apron, y: rect.y, w: apron, h: rect.h };
  const inApron = (x: number, y: number) => x >= ap.x && y >= ap.y && x < ap.x + ap.w && y < ap.y + ap.h;
  const put = (x: number, y: number) => {
    if (!g.inside(x, y) || g.isLocked(x, y) || inRect(x, y)) return;
    g.set(x, y, T.STREET);
    g.zones[y * W + x] = zone;
  };
  // Кратчайший путь от площадки до улицы (или площади).
  const dist = new Int32Array(W * H).fill(-1);
  const prev = new Int32Array(W * H).fill(-1);
  const queue: number[] = [];
  for (let y = ap.y; y < ap.y + ap.h; y++) {
    for (let x = ap.x; x < ap.x + ap.w; x++) {
      if (!g.inside(x, y) || g.isLocked(x, y)) continue;
      dist[y * W + x] = 0;
      queue.push(y * W + x);
    }
  }
  let found = -1;
  for (let q = 0; q < queue.length && found < 0; q++) {
    const i = queue[q];
    const x = i % W;
    const y = (i - x) / W;
    if (dist[i] >= maxLen) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (!g.inside(nx, ny) || inRect(nx, ny)) continue;
      const j = ny * W + nx;
      if (dist[j] >= 0) continue;
      const t = g.tiles[j];
      if ((t === T.STREET || t === T.PLAZA) && !inApron(nx, ny) && target(j)) {
        prev[j] = i;
        found = j;
        break;
      }
      if (g.isLocked(nx, ny)) continue;
      dist[j] = dist[i] + 1;
      prev[j] = i;
      queue.push(j);
    }
  }
  if (found < 0) return false;
  for (let y = ap.y; y < ap.y + ap.h; y++) for (let x = ap.x; x < ap.x + ap.w; x++) put(x, y);
  const half = Math.floor(width / 2);
  for (let i = prev[found]; i >= 0 && dist[i] > 0; i = prev[i]) {
    const x = i % W;
    const y = (i - x) / W;
    for (let dy = -half; dy < width - half; dy++) for (let dx = -half; dx < width - half; dx++) put(x + dx, y + dy);
  }
  return true;
}
