import { describe, expect, it } from 'vitest';
import { FURN } from '../src/config/homeFurniture';
import { INTERIOR } from '../src/config/interiorLook';
import { computeBuildings } from '../src/world/buildings';
import { furnishMap } from '../src/world/furnish';
import { drawItem, isFlat } from '../src/world/interior/furniture';
import { drawDoor, drawGate, drawGrate } from '../src/world/interior/doors';
import { drawHouse, drawSun } from '../src/world/interior/house';
import { House, TS, type Ctx, type Item } from '../src/world/interior/model';
import { drawPlan } from '../src/world/interior/plan';
import { roomLights } from '../src/world/Lighting';
import { SIDE_DX, SIDE_DY, computeWindows } from '../src/world/windows';
import { T } from '../src/world/tiles';
import { generateCity } from '../src/world/generator/CityGenerator';

/** Холст-заглушка: считает вызовы и помнит, до каких точек рисовали (без учёта поворотов — save/translate/rotate считаются). */
function stub(): { g: Ctx; calls: number; box: [number, number, number, number] } {
  const out = { calls: 0, box: [Infinity, Infinity, -Infinity, -Infinity] as [number, number, number, number] } as ReturnType<typeof stub>;
  let turned = 0;
  const saved: number[] = [];
  const at = (x: number, y: number) => {
    if (turned) return;
    out.box = [Math.min(out.box[0], x), Math.min(out.box[1], y), Math.max(out.box[2], x), Math.max(out.box[3], y)];
  };
  const m: Record<string, unknown> = {
    save: () => saved.push(turned), restore: () => { turned = saved.pop() ?? 0; }, translate: () => { turned = 1; }, rotate: () => { turned = 1; }, scale: () => { turned = 1; },
    rect: (x: number, y: number, w: number, h: number) => { at(x, y); at(x + w, y + h); },
    roundRect: (x: number, y: number, w: number, h: number) => { at(x, y); at(x + w, y + h); },
    fillRect: (x: number, y: number, w: number, h: number) => { at(x, y); at(x + w, y + h); },
    strokeRect: (x: number, y: number, w: number, h: number) => { at(x, y); at(x + w, y + h); },
    moveTo: at, lineTo: at,
    arc: (x: number, y: number, r: number) => { at(x - r, y - r); at(x + r, y + r); },
    ellipse: (x: number, y: number, a: number, b: number) => { const r = Math.max(a, b); at(x - r, y - r); at(x + r, y + r); },
    createLinearGradient: () => ({ addColorStop: () => {} }), createRadialGradient: () => ({ addColorStop: () => {} }),
  };
  out.g = new Proxy(m, {
    get: (o, k) => {
      const f = o[k as string];
      return typeof f === 'function' || f === undefined ? (...a: unknown[]) => { out.calls++; return (f as undefined | ((...q: unknown[]) => unknown))?.(...a); } : f;
    },
    set: (o, k, v) => { if (typeof o[k as string] !== 'function') o[k as string] = v; return true; },
  }) as unknown as Ctx;
  return out;
}

describe('дом изнутри: макет и синька', () => {
  const map = generateCity(1096);
  const buildings = computeBuildings(map);
  const windows = computeWindows(map);
  const shop = furnishMap(map);
  const houses = buildings.list.filter((b) => ['house', 'shop', 'cafe', 'dorm', 'villa', 'civic', 'canteen'].includes(b.kind)).map((b) => new House(map, b, windows, shop));

  it('у каждого вида мебели свой рисунок, и он не выходит за край своего холста (InteriorLayer.piece)', () => {
    const known = stub();
    drawItem(known.g, { kind: 'нет такого', x: 100, y: 100, w: 14, h: 14, rot: 0, v: 7, poi: -1 });
    for (const [kind, def] of Object.entries(FURN)) {
      const [a, d] = def.draw ?? [30, 14];
      for (const rot of [0, 1, 2, 3] as const) for (const v of [3, 0x5a5a5, 0x7fff1]) {
        const i: Item = { kind, x: 100, y: 100, w: rot & 1 ? d : a, h: rot & 1 ? a : d, rot, v, poi: -1 };
        const s = stub();
        drawItem(s.g, i);
        if (rot === 0 && !isFlat(kind)) expect(s.calls, kind).toBeGreaterThan(known.calls);
        if (isFlat(kind)) continue;
        const [x0, y0, x1, y1] = s.box;
        expect(x0, `${kind} ${rot} слева`).toBeGreaterThanOrEqual(i.x - 3);
        expect(y0, `${kind} ${rot} сверху`).toBeGreaterThanOrEqual(i.y - 16);
        expect(x1, `${kind} ${rot} справа`).toBeLessThanOrEqual(i.x + i.w + 3);
        expect(y1, `${kind} ${rot} снизу`).toBeLessThanOrEqual(i.y + i.h + 4);
      }
    }
  });

  it('вещи стоят в своём доме и не глубже в стене, чем нарисована стена; двери и комнаты на месте', () => {
    expect(houses.length).toBeGreaterThan(250);
    const I = INTERIOR.inset;
    let items = 0;
    for (const H of houses) {
      for (const i of H.items) {
        items++;
        if (i.poi < 0) continue;
        // Угол вещи — на полу или в нарисованной толщине стены.
        for (const [x, y] of [[i.x, i.y], [i.x + i.w, i.y], [i.x, i.y + i.h], [i.x + i.w, i.y + i.h]]) {
          const inner = (dx: number, dy: number) => H.cell(Math.floor((x + dx) / TS), Math.floor((y + dy) / TS)) !== 'wall';
          expect([0, I.side, -I.side].some((dx) => [0, -I.south, I.south].some((dy) => inner(dx, dy))), `${i.kind} ${x},${y}`).toBe(true);
        }
      }
      // Рисунок — на своих клетках: не шире и не длиннее их больше, чем на толщину стены.
      for (const i of H.items) {
        if (i.poi < 0) continue;
        const p = map.poisOf('furn')[i.poi];
        expect(Math.abs(i.x + i.w / 2 - (p.x + p.w! / 2) * TS), `${i.kind} ${p.x},${p.y}`).toBeLessThanOrEqual(I.side + 6);
        expect(Math.abs(i.y + i.h / 2 - (p.y + p.h! / 2) * TS), `${i.kind} ${p.x},${p.y}`).toBeLessThanOrEqual(8);
        expect(i.w, `${i.kind} ${p.x},${p.y}`).toBeLessThanOrEqual(p.w! * TS + 4);
        expect(i.h, `${i.kind} ${p.x},${p.y}`).toBeLessThanOrEqual(p.h! * TS + 4);
      }
      expect(new Set(H.rooms.map((r) => r.n)).size).toBe(H.rooms.length);
      const doors = [...H.cells()].filter(([, , c]) => c === 'door').length;
      expect(H.doors.reduce((n, d) => n + d.w * d.h, 0)).toBe(doors);
    }
    expect(items).toBeGreaterThan(9000);
    // Пол под мебелью — клетки укрытий: дом их видит как пол.
    expect(map.tiles.some((t) => t === T.BARRIER)).toBe(true);
  });

  it('у каждой комнаты жилья своя лампа, и горит она по часам своего окна', () => {
    const lights = roomLights(map, windows);
    const inHome = (x: number, y: number) => map.poisOf('home').some((h) => x >= h.x && y >= h.y && x < h.x + h.w! && y < h.y + h.h!);
    const rooms = map.poisOf('room').filter((r) => inHome(r.x, r.y));
    const parted = map.poisOf('home').filter((h) => rooms.some((r) => r.x >= h.x && r.y >= h.y && r.x < h.x + h.w! && r.y < h.y + h.h!));
    expect(rooms.length).toBeGreaterThan(900);
    expect(lights.length).toBe(rooms.length + map.poisOf('home').length - parted.length);
    // Комната с окном: светятся вместе.
    let paired = 0;
    for (const l of lights) {
      const q = l.room!;
      const [x0, y0, x1, y1] = [q.x0 / TS + 1, q.y0 / TS + 1, q.x1 / TS - 1, q.y1 / TS - 1];
      const own = windows.filter((o) => {
        const [x, y] = [o.x - SIDE_DX[o.out], o.y - SIDE_DY[o.out]];
        return x >= x0 && y >= y0 && x < x1 && y < y1;
      });
      if (!own.length) continue;
      paired++;
      expect(own.some((o) => o.lit), `${x0},${y0}`).toBe(q.lit);
      if (q.lit) expect(own.some((o) => o.lit && o.off === q.off && o.wake === q.wake), `${x0},${y0}`).toBe(true);
    }
    expect(paired).toBeGreaterThan(500);
  });

  it('любой дом рисуется макетом и чертежом', () => {
    for (const H of houses.filter((_, k) => k % 9 === 0)) {
      const a = stub();
      drawHouse(a.g, H);
      const b = stub();
      drawPlan(b.g, H);
      drawSun(b.g, H);
      // Сторожка в несколько клеток — меньше, чем дом.
      const least = Math.min(200, H.b.tiles.length);
      expect(a.calls).toBeGreaterThan(least);
      expect(b.calls).toBeGreaterThan(least);
      for (const d of H.doors) for (const open of [0, 0.5, 1]) { drawDoor(a.g, d, open, 1, false); drawGate(a.g, d, open, false, true); drawGrate(a.g, d, open, false); }
    }
  });
});
