import type { GameMap } from '../GameMap';
import { T } from '../tiles';
import type { Rect } from './model';

/**
 * Помещения казённых зданий: у них нет комнат в карте (POI room), только места службы. Помещение — связный пол между стенами и
 * дверями; назначение — по тому, что в нём стоит. Имена назначений — строки отделки в config/renovationsPublic.ts.
 */
const PURPOSE: Record<string, string> = {
  cell: 'cell', common_cell: 'cell', ota_spot: 'guard', clerk_desk: 'office', partisan_cage: 'holding', bunk: 'barracks',
  prison_cell: 'cell', prison_reception: 'reception', prison_evidence: 'store', prison_office: 'office', prison_sally: 'sally', prison_interrogation: 'interrogation', prison_guardroom: 'guard', prison_armory: 'armory',
  arsenal_hall: 'depot', arsenal_issue_room: 'issue', arsenal_breakroom: 'mess', arsenal_guardroom: 'guard', arsenal_vault_room: 'vault', arsenal_workshop: 'workshop', arsenal_office: 'office',
  academy_class: 'class', academy_range: 'range', academy_office: 'office', academy_barracks: 'barracks', academy_lobby: 'lobby', academy_mess: 'mess',
  nexus_interrogation: 'interrogation', nexus_sally: 'sally', nexus_booking: 'reception', nexus_evidence: 'store', nexus_armory: 'armory', nexus_lockers: 'barracks', nexus_range: 'range', nexus_briefing: 'class',
  nexus_detectives: 'office', nexus_office: 'chief', nexus_guardroom: 'guard', nexus_duty: 'guard', nexus_lobby: 'lobby', nexus_reports: 'office',
  entry_office: 'office', entry_armory: 'armory', entry_hall: 'lobby', entry_search: 'reception', entry_cell: 'cell', entry_guardroom: 'guard', entry_issue: 'office',
  hospital_ward: 'ward', hospital_hub: 'hub', hospital_reception: 'hub',
  cwu_canteen: 'mess', cwu_office: 'office', cwu_lounge: 'lounge', cwu_production: 'production', cwu_lobby: 'lounge',
  canteen: 'mess', port_warehouse: 'depot', ges_hall: 'machines',
};

export interface PublicRoom extends Rect { kind: string }

/** Помещения здания из клеток tiles: прямоугольники с назначением; коридоры и залы сложной формы остаются общими. */
export function publicRooms(map: GameMap, tiles: readonly number[]): PublicRoom[] {
  const w = map.width;
  const floor = (i: number) => map.tiles[i] === T.INTERIOR || map.tiles[i] === T.BARRIER;
  const own = new Set(tiles.filter(floor));
  const marks = new Map<number, { kind: string; at: Rect }[]>();
  for (const [type, kind] of Object.entries(PURPOSE)) {
    for (const p of map.poisOf(type as never)) {
      const i = p.y * w + p.x;
      if (own.has(i)) marks.set(i, [...(marks.get(i) ?? []), { kind, at: { x: p.x, y: p.y, w: p.w ?? 1, h: p.h ?? 1 } }]);
    }
  }
  const out: PublicRoom[] = [];
  const left = new Set(own);
  for (const start of own) {
    if (!left.delete(start)) continue;
    const cells = [start];
    for (const i of cells) for (const j of [i + 1, i - 1, i + w, i - w]) if (left.delete(j)) cells.push(j);
    const xs = cells.map((i) => i % w);
    const ys = cells.map((i) => Math.floor(i / w));
    const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) + 1, h: Math.max(...ys) - Math.min(...ys) + 1 };
    const found = cells.flatMap((i) => marks.get(i) ?? []);
    if (!found.length) continue;
    // Одно помещение на всю комнату — по назначению большего из мест; залы, слитые с коридором, — каждый своим прямоугольником.
    const main = found.reduce((a, b) => (b.at.w * b.at.h > a.at.w * a.at.h ? b : a));
    if (box.w * box.h === cells.length) out.push({ ...box, kind: main.kind });
    else for (const { kind, at } of found) if (at.w * at.h > 8) out.push({ ...at, kind });
  }
  return out;
}
