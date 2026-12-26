import { FURN_USE } from '../../config/homeFurniture';
import { INTERIOR } from '../../config/interiorLook';
import { hash01 } from '../../core/rng';
import type { Character } from '../../entities/Character';
import { isWalking } from '../../entities/gait';
import type { House, Item } from './model';

/**
 * Казённая мебель — по назначению: курсанты на уроке и за обедом сидят, ночью лежат на койках, арестанты — на нарах, писари — за
 * столами, рабочие в перерыве — на табуретах. Только рисунок (Character.placed): на симуляции, где они стоят рядом, это не сказывается.
 */
export interface Placed {
  pose: 'sit' | 'eat' | 'lie';
  /** Сдвиг от места, где человек стоит по симуляции, px мира. */
  dx: number;
  dy: number;
  angle: number;
  /** Койка под лежащим (как Character.sleepAt). */
  bed: Character['sleepAt'];
  item: Item;
}

interface Place { item: Item; x: number; y: number; angle: number; bed: Character['sleepAt']; eat: boolean }
interface Held { place: Place; placed: Placed; k: number; still: boolean }

/** Куда смотрит сидящий спиной к стороне rot. */
const FACE = [Math.PI / 2, Math.PI, -Math.PI / 2, 0] as const;
const HEAD = ['N', 'E', 'S', 'W'] as const;

/** Места на мебели дома: стулья, табуреты, лавки, койки. */
export function placesOf(H: House): Place[] {
  const out: Place[] = [];
  const TS = H.map.tileSize;
  for (const i of H.items) {
    const along = i.rot === 0 || i.rot === 2;
    const [cx, cy] = [i.x + i.w / 2, i.y + i.h / 2];
    const sit = (x: number, y: number, angle: number, eat: boolean) => out.push({ item: i, x, y: y - (angle === FACE[0] ? FURN_USE.sitUp : 0), angle, bed: null, eat });
    if (i.kind === 'chair' || i.kind === 'stool' || i.kind === 'armchair') sit(cx, cy, FACE[i.rot], true);
    else if (i.kind === 'bench' || i.kind === 'sofa') {
      const len = along ? i.w : i.h;
      const n = Math.max(1, Math.round(len / INTERIOR.seat.step));
      for (let k = 0; k < n; k++) sit(i.x + (along ? (k + 0.5) / n : 0.5) * i.w, i.y + (along ? 0.5 : (k + 0.5) / n) * i.h, FACE[i.rot], true);
    } else if (i.kind === 'cot') {
      // Сидят на краю койки, лицом от стены.
      const wall = (dx: number, dy: number) => H.cell(Math.floor((cx + dx * TS) / TS), Math.floor((cy + dy * TS) / TS)) === 'wall';
      const angle = along ? (wall(1, 0) ? Math.PI : wall(-1, 0) ? 0 : FACE[0]) : wall(0, 1) ? FACE[2] : FACE[0];
      const e = INTERIOR.seat.edge;
      out.push({ item: i, x: cx + Math.cos(angle) * e, y: cy + Math.sin(angle) * e, angle, bed: { x: cx, y: cy, w: i.w, h: i.h, head: HEAD[i.rot] }, eat: false });
    }
  }
  return out;
}

/** Занятие курсанта (CadetBrain.stateName) → поза. */
const CADET: Record<string, Placed['pose']> = { класс: 'sit', обед: 'eat', сон: 'lie' };
/** Дела горожан и рабочих, за которыми сидят (Job.kind). */
const SEATED_JOBS: ReadonlySet<string> = new Set(['rest', 'paper', 'office']);

/** Что человеку сейчас делать на мебели; null — стоит по делу. */
export function poseFor(c: Character, night: boolean, now: number): Placed['pose'] | null {
  if (!c.alive || c.downed || c.perch || c.draggedBy) return null;
  // Спит: больной — уже на своей койке (sleepAt), курсант по симуляции — на полу рядом с ней.
  if (c.asleep) return c.sleepAt ? null : 'lie';
  if (c.isPlayer || c.crouch || c.aiming || c.act || c.leading) return null;
  if (c.law.phase === 'jailed') {
    if (night) return 'lie';
    // Днём сидят не все: кто-то стоит, кто-то лежит — и меняются.
    const r = hash01(c.id, Math.floor(now / INTERIOR.seat.change + hash01(c.id, 3)), 17);
    return r < INTERIOR.seat.stand ? null : r < INTERIOR.seat.stand + INTERIOR.seat.lie ? 'lie' : 'sit';
  }
  if (c.law.phase !== 'none') return null;
  if (c.cadet) return CADET[c.brain?.stateName.split(' · ')[1] ?? ''] ?? null;
  if (c.seated) return c.seated === 'eat' ? 'eat' : 'sit';
  const job = (c.brain as { job?: { kind: string } | null } | null)?.job;
  return job && SEATED_JOBS.has(job.kind) ? 'sit' : null;
}

const ease = (t: number): number => t * t * (3 - 2 * t);

export class Seating {
  private readonly held = new Map<Character, Held>();
  private last = 0;

  /** Рассадить людей: placesIn — места дома, где стоит человек, null — дом не этого слоя. Раз в кадр. */
  update(people: readonly Character[], placesIn: (c: Character) => readonly Place[] | null, night: boolean, now: number): void {
    const S = INTERIOR.seat;
    const dt = Math.max(0, Math.min(0.1, now - this.last));
    this.last = now;
    for (const c of people) {
      let h = this.held.get(c);
      const places = c.alive && c.visible ? placesIn(c) : null;
      const pose = places?.length && !isWalking(c) ? poseFor(c, night, now) : null;
      if (h && (!pose || !this.fits(h.place, c, pose))) {
        // Встал и пошёл — рисунок догоняет его за S.time; пропал из дома — сразу.
        h.k = places && dt < 0.1 ? h.k - dt / S.time : 0;
        if (h.k > 0) { this.put(c, h, null); continue; }
        this.held.delete(c);
        c.placed = null;
        h = undefined;
      }
      if (!pose) { c.placed = null; continue; }
      if (!h) {
        const place = this.free(places!, c, pose);
        if (!place) continue;
        // Пришёл на глазах — садится плавно; застали уже на месте — сидит.
        this.held.set(c, (h = { place, placed: { pose, dx: 0, dy: 0, angle: place.angle, bed: null, item: place.item }, k: Math.hypot(c.x - c.prevX, c.y - c.prevY) > 0.02 ? 0 : 1, still: true }));
      }
      h.k = Math.min(1, h.k + dt / S.time);
      this.put(c, h, pose);
    }
    if (this.held.size > people.length) for (const c of this.held.keys()) if (!people.includes(c)) this.held.delete(c);
  }

  private put(c: Character, h: Held, pose: Placed['pose'] | null): void {
    const q = h.placed;
    const k = ease(h.k);
    if (pose) q.pose = pose;
    const at = q.pose === 'lie' && h.place.bed ? h.place.bed : h.place;
    q.bed = q.pose === 'lie' ? h.place.bed : null;
    q.dx = (at.x - c.x) * k;
    q.dy = (at.y - c.y) * k;
    c.placed = q;
  }

  private fits(p: Place, c: Character, pose: Placed['pose']): boolean {
    const r = p.bed ? INTERIOR.seat.bed : INTERIOR.seat.reach;
    return (pose === 'lie' ? !!p.bed : pose === 'eat' ? p.eat : true) && Math.hypot(p.x - c.x, p.y - c.y) <= r;
  }

  /** Ближайшее свободное место; койка сидящему — если стула рядом нет. */
  private free(places: readonly Place[], c: Character, pose: Placed['pose']): Place | null {
    let best: Place | null = null;
    let d = Infinity;
    for (const p of places) {
      const q = Math.hypot(p.x - c.x, p.y - c.y) + (pose !== 'lie' && p.bed ? INTERIOR.seat.bed : 0);
      if (q >= d || !this.fits(p, c, pose) || this.taken(p)) continue;
      best = p;
      d = q;
    }
    return best;
  }

  private taken(p: Place): boolean {
    for (const h of this.held.values()) if (h.place === p || (h.place.bed && h.place.item === p.item)) return true;
    return false;
  }
}
