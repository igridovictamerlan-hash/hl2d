/** Описание — docs/street-scenes.md («Места»). */
import type { Vec2 } from '../core/math';
import type { Rng } from '../core/rng';
import type { GameMap } from '../world/GameMap';
import type { WallSide } from '../ai/leaning';
import type { SceneDef, SceneKind } from '../config/streetScenes';
import { SCENES } from '../config/streetScenes';
import { lineOfSight } from '../world/visibility';
import { standable, type StreetSpot } from './streetSpots';

/** Поза в сценке: стоит, прислонился, сидит (на ящике, на земле), на скамейке, с костяшками, на корточках, спит сидя, играет, работает. */
export type HangPose = '' | 'lean' | 'sit' | 'bench' | 'cards' | 'squat' | 'nap' | 'guitar' | 'tool';

/** Вещь на земле (рисует world/StreetSceneView): ящик, стол, бутылки, окурки, лужица, шелуха, шапка с мелочью, люк, инструмент, товар. */
export type ScenePropKind = 'crate' | 'table' | 'bottle' | 'bottles' | 'butts' | 'puddle' | 'husk' | 'hat' | 'manhole' | 'tools' | 'goods' | 'snack' | 'paper';
export interface SceneProp extends Vec2 {
  kind: ScenePropKind;
  seed: number;
}

export interface Place extends Vec2 {
  look: Vec2;
  pose: HangPose;
  side: WallSide | null;
}
export interface Layout {
  places: Place[];
  props: SceneProp[];
  /** Середина компании: вокруг неё говорят. */
  x: number;
  y: number;
}

const P = SCENES.place;

/** Расставить n человек на месте spot (мест вышло меньше, чем нужно сценке, — null). */
export function layout(map: GameMap, spot: StreetSpot, kind: SceneKind, def: SceneDef, many: number, rng: Rng): Layout | null {
  const { nx, ny } = spot;
  // В узком переулке кружок перегородил бы проход: встают вдоль стены, вдвоём-втроём.
  const tight = (nx !== 0 || ny !== 0) && spot.depth < P.ringDepth && spot.kind !== 'bar';
  const form = def.form === 'ring' && tight ? 'wall' : def.form;
  const n = form === 'wall' && spot.kind !== 'bar' ? Math.min(many, spot.depth < 4 ? 2 : 3) : many;
  // Вдоль стены (для двора — как выпадет).
  const flip = rng.chance(0.5) ? 1 : -1;
  const yard = !nx && !ny;
  const ax = yard ? 1 : -ny * flip;
  const ay = yard ? 0 : nx * flip;
  const places: Place[] = [];
  const props: SceneProp[] = [];
  const at = (out: number, along: number): Vec2 => ({ x: spot.x + nx * out + ax * along, y: spot.y + ny * out + ay * along + (yard ? out : 0) });
  let c: Vec2 = at(0, 0);
  const free = (p: Vec2): boolean => standable(map, p.x, p.y) && lineOfSight(map, c.x, c.y, p.x, p.y);
  const put = (p: Vec2, look: Vec2, pose: HangPose = '', side: WallSide | null = null): boolean => {
    if (!free(p) || places.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 13)) return false;
    places.push({ ...p, look, pose, side });
    return true;
  };
  const prop = (k: ScenePropKind, p: Vec2): void => {
    props.push({ kind: k, x: p.x, y: p.y, seed: rng.int(0, 9999) });
  };
  /** Стена под спиной снизу закрыла бы человека крышей — кружок дальше от неё. */
  const south = ny < 0 ? 18 : 0;

  switch (form) {
    case 'ring': {
      const r = P.ring[Math.min(n, P.ring.length - 1)];
      c = yard ? { x: spot.x, y: spot.y } : at(r - 5 + south, 0);
      const from = rng.range(0, Math.PI * 2);
      for (let k = 0; k < n; k++) {
        const a = from + (k / n) * Math.PI * 2 + rng.range(-0.16, 0.16);
        const rr = r * rng.range(0.94, 1.1);
        put({ x: c.x + Math.cos(a) * rr, y: c.y + Math.sin(a) * rr }, c, rng.chance(def.squat ?? 0) ? 'squat' : '');
      }
      if (kind === 'guitar' && places.length) {
        places[0].pose = 'guitar';
        prop('crate', places[0]);
      }
      if (def.bottle && rng.chance(0.6)) prop('bottles', { x: c.x + rng.range(-4, 4), y: c.y + rng.range(-3, 3) });
      else if (def.smoke) prop('butts', c);
      if (kind === 'gossip' && rng.chance(0.7)) prop('husk', c);
      break;
    }
    case 'wall': {
      c = at(10 + south, 0);
      put(at(0, 0), at(60, 0), spot.side ? 'lean' : '', spot.side);
      if (n > 1) {
        const lean = spot.side && rng.chance((def.lean ?? 0) * 0.6);
        put(at(lean ? 0 : 7, 22), lean ? at(60, 0) : at(0, 0), lean ? 'lean' : '', lean ? spot.side : null);
      }
      if (n > 2) put(at(24, 8), at(0, 6));
      if (def.smoke) prop('butts', at(9, 10));
      break;
    }
    case 'pair': {
      if (spot.kind === 'bench' && spot.bench) return bench(map, spot, 2, rng);
      const h = P.pair / 2;
      c = at(5 + south, 0);
      put(at(5 + south, -h), c);
      put(at(5 + south, h), c);
      break;
    }
    case 'table': {
      c = yard ? { x: spot.x, y: spot.y } : at(P.table - 2 + south, 0);
      const T = P.table;
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -0.85], [0, 0.95]] as const) {
        const p = { x: c.x + dx * T, y: c.y + dy * T };
        if (put(p, c, 'cards')) prop('crate', p);
      }
      if (places.length < 3) return null;
      for (let k = 4; k < n; k++) put({ x: c.x + (rng.chance(0.5) ? 1 : -1) * T * 0.95, y: c.y - T * 0.95 }, c);
      prop('table', c);
      break;
    }
    case 'bench':
      return bench(map, spot, n, rng);
    case 'barrel': {
      const B = spot.barrel;
      if (!B) return null;
      c = { x: B.x, y: B.y };
      const slots = rng.shuffle(B.slots.map((_, k) => k)).filter((k) => !B.taken[k]?.alive);
      for (const k of slots) if (places.length < n) places.push({ x: B.slots[k].x, y: B.slots[k].y, look: c, pose: '', side: null });
      if (rng.chance(0.5)) prop('bottle', { x: B.x + rng.range(-20, 20), y: B.y + 20 });
      break;
    }
    case 'line': {
      // Вдоль стены от двери лавки: в ту сторону, где длиннее.
      const run = (s: number): number => {
        let k = 0;
        while (k < n && standable(map, spot.x + -ny * s * (k + 1) * P.line, spot.y + nx * s * (k + 1) * P.line)) k++;
        return k;
      };
      const s = run(1) >= run(-1) ? 1 : -1;
      let last: Vec2 = spot.shop ? spot.shop.look : spot;
      for (let k = 0; k < n; k++) {
        const p = { x: spot.x - ny * s * k * P.line + nx * rng.range(-2, 5), y: spot.y + nx * s * k * P.line + ny * rng.range(-2, 5) };
        if (!standable(map, p.x, p.y)) break;
        places.push({ ...p, look: last, pose: '', side: null });
        last = p;
      }
      c = places[Math.floor(places.length / 2)] ?? spot;
      break;
    }
    case 'work': {
      c = at(22, 0);
      prop(rng.chance(0.6) ? 'manhole' : 'tools', c);
      put(at(8, -10), c, 'tool');
      prop('tools', at(2, 14));
      for (let k = 1; k < n; k++) {
        const a = Math.atan2(ny, nx) + (k - n / 2) * 0.95;
        put({ x: c.x + Math.cos(a) * P.work * 0.8, y: c.y + Math.sin(a) * P.work * 0.8 }, c);
      }
      break;
    }
    case 'stall': {
      c = at(16, 0);
      put(at(0, 0), at(60, 0));
      prop('goods', at(15, 0));
      for (let k = 1; k < n; k++) put(at(15 + P.stall, (k - n / 2) * P.pair), at(0, 0));
      if (rng.chance(0.6)) prop('husk', at(24, 12));
      break;
    }
    case 'one': {
      if (spot.kind === 'bench' && spot.bench) {
        const b = bench(map, spot, 1, rng);
        if (b && kind === 'drunk') b.places[0].pose = 'nap';
        return b;
      }
      c = at(0, 0);
      if (kind === 'beggar') {
        put(at(-4, 0), at(60, 0), 'sit');
        prop('hat', at(13, 6));
      } else {
        put(at(-4, 0), at(60, 0), rng.chance(0.6) ? 'nap' : 'sit');
        prop('bottle', at(2, 15));
        if (rng.chance(0.4)) prop('puddle', at(16, -10));
      }
      break;
    }
    default:
      return null;
  }
  return places.length >= Math.min(n, def.size[0]) ? { places, props, x: c.x, y: c.y } : null;
}

/** Скамейка: двое сидят, остальные — перед ними. */
function bench(map: GameMap, spot: StreetSpot, n: number, rng: Rng): Layout | null {
  const B = spot.bench;
  if (!B || B.taken.some((c) => c?.alive)) return null;
  const { nx, ny } = B;
  const mid = { x: (B.seats[0].x + B.seats[1].x) / 2, y: (B.seats[0].y + B.seats[1].y) / 2 };
  const c = { x: mid.x + nx * 14, y: mid.y + ny * 14 };
  const places: Place[] = [];
  for (let k = 0; k < Math.min(2, n); k++) places.push({ x: B.seats[k].x, y: B.seats[k].y, look: { x: mid.x + nx * 46, y: mid.y + ny * 46 }, pose: 'bench', side: null });
  for (let k = 2; k < n; k++) {
    const s = k === 2 ? 1 : -1;
    const p = { x: mid.x + nx * 27 - ny * s * 12, y: mid.y + ny * 27 + nx * s * 12 };
    if (standable(map, p.x, p.y)) places.push({ ...p, look: mid, pose: '', side: null });
  }
  const props: SceneProp[] = rng.chance(0.4) ? [{ kind: rng.chance(0.5) ? 'butts' : 'husk', x: c.x, y: c.y, seed: rng.int(0, 9999) }] : [];
  return { places, props, x: c.x, y: c.y };
}
