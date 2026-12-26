/** Описание — docs/entry.md («Бумаги»). Чистые функции: бумаги приезжего, огрех, приказ дня, оценка решения. */
import type { Character } from '../entities/Character';
import type { Rng } from '../core/rng';
import { ENTRY_PAPERS as P, type EntryVerdict, type FlawId } from '../config/entryWork';

export interface EntryOrder { id: 'from' | 'to' | 'weight' | 'job'; x: string; text: string }

/** Бумаги на столе: паспорт, направление (или null), что на весах; flaw — что в них не так (игроку не показывать). */
export interface EntryPapers {
  passport: { name: string; no: string; from: string; job: string };
  permit: { name: string; no: string; to: string; purpose: string; until: number; weight: number; seal: string } | null;
  /** Чьё лицо на снимке (null — своё). */
  photo: Character | null;
  scales: number;
  flaw: FlawId | null;
  /** Что спрятано в чемодане. */
  stash: string | null;
}

/** Поля, которые можно сравнить: ключ — «бумага.поле». */
export type FieldId =
  | 'pass.name' | 'pass.no' | 'pass.from' | 'pass.job' | 'pass.photo' | 'face' | 'scales' | 'date'
  | 'permit.name' | 'permit.no' | 'permit.to' | 'permit.until' | 'permit.weight' | 'permit.seal' | 'permit.none' | 'order' | 'rule.0' | 'rule.1' | 'rule.2' | 'rule.3' | 'wanted';

const VOWELS = 'аеиоуыэюя';

/** Опечатка в имени: одна буква фамилии другая (гласная — на гласную, согласная — на согласную). */
export function misspell(name: string, rng: Rng): string {
  const cut = name.indexOf(' ') + 1;
  for (let k = 0; k < 30; k++) {
    const i = rng.int(cut + 1, name.length - 2);
    const ch = name[i];
    if (!ch || ch === ' ' || ch === '-') continue;
    const pool = VOWELS.includes(ch) ? VOWELS : 'бвгдзклмнпрст';
    const to = pool[rng.int(0, pool.length - 1)];
    if (to !== ch) return name.slice(0, i) + to + name.slice(i + 1);
  }
  return name + 'а';
}

function swapDigits(no: string, rng: Rng): string {
  for (let k = 0; k < 20; k++) {
    const i = rng.int(0, no.length - 2);
    if (no[i] !== no[i + 1]) return no.slice(0, i) + no[i + 1] + no[i] + no.slice(i + 2);
  }
  return String((Number(no) + 7) % 100000).padStart(no.length, '0');
}

/** Приказ на день day: один и тот же для всех в эти сутки. */
export function orderOf(day: number, rng: Rng): EntryOrder {
  const o = P.orders[(((day + rng.int(0, P.orders.length - 1)) % P.orders.length) + P.orders.length) % P.orders.length];
  const x = o.id === 'from' ? rng.pick(P.from) : o.id === 'to' ? rng.pick(P.to) : o.id === 'job' ? rng.pick(P.jobs) : String(P.orderWeight);
  return { id: o.id, x, text: o.text.replace('{x}', x) };
}

function pickFlaw(rng: Rng): FlawId {
  const ids = Object.keys(P.weights) as FlawId[];
  let left = rng.next() * ids.reduce((a, id) => a + P.weights[id], 0);
  for (const id of ids) if ((left -= P.weights[id]) <= 0) return id;
  return ids[0];
}

/** Бумаги приезжего c: flawed — шанс огреха; other — чьё лицо вклеить в чужой снимок; today — номер дня. */
export function makePapers(c: Character, rng: Rng, o: { flawed: number; order: EntryOrder; today: number; settler: boolean; other: Character | null }): EntryPapers {
  const no = c.passport?.no ?? c.cid;
  const avoid = <T,>(list: readonly T[], bad: string): T => {
    for (let k = 0; k < 12; k++) {
      const x = rng.pick(list as T[]);
      if (String(x) !== bad) return x;
    }
    return list[0];
  };
  const ban = (id: EntryOrder['id']): string => (o.order.id === id ? o.order.x : '');
  let flaw: FlawId | null = rng.chance(o.flawed) ? pickFlaw(rng) : null;
  if (flaw === 'photo' && !o.other) flaw = 'name';
  const from = avoid(P.from, ban('from'));
  const job = avoid(P.jobs, ban('job'));
  const to = avoid(P.to, ban('to'));
  const top = o.order.id === 'weight' ? Number(o.order.x) : P.maxWeight;
  const weight = Math.min(top, rng.int(P.weight[0], P.weight[1]));
  const d: EntryPapers = {
    passport: { name: c.name, no, from, job },
    permit: { name: c.name, no, to, purpose: o.settler ? P.purpose.settler : P.purpose.visitor, until: o.today + rng.int(P.days[0], P.days[1]), weight, seal: P.seals[0] },
    photo: null, scales: weight, flaw, stash: null,
  };
  const q = d.permit!;
  if (flaw === 'name') q.name = misspell(c.name, rng);
  else if (flaw === 'number') q.no = swapDigits(no, rng);
  else if (flaw === 'photo') d.photo = o.other;
  else if (flaw === 'expired') q.until = o.today - rng.int(P.late[0], P.late[1]);
  else if (flaw === 'seal') q.seal = rng.pick(P.seals.filter((s) => s !== P.seals[0]) as string[]);
  else if (flaw === 'permit') d.permit = null;
  else if (flaw === 'weight') {
    d.scales = weight + rng.int(P.extra[0], P.extra[1]);
    d.stash = rng.pick(P.stash as readonly string[] as string[]);
  } else if (flaw === 'order') {
    if (o.order.id === 'from') d.passport.from = o.order.x;
    else if (o.order.id === 'job') d.passport.job = o.order.x;
    else if (o.order.id === 'to') q.to = o.order.x;
    else d.scales = q.weight = Number(o.order.x) + rng.int(2, 8);
  }
  return d;
}

/** Верное ли решение: right — без замечания, best — самое верное (за него и платят больше); why — что пропущено. */
export function judgeEntry(d: EntryPapers, v: EntryVerdict): { right: boolean; best: boolean; why: string } {
  if (!d.flaw) return { right: v === 'pass', best: v === 'pass', why: v === 'pass' ? '' : 'бумаги были в порядке' };
  const ok = P.right[d.flaw];
  return { right: ok.includes(v), best: ok[0] === v, why: P.title[d.flaw] };
}

const PAIRS: Readonly<Record<FlawId, readonly (readonly [FieldId, FieldId])[]>> = {
  name: [['pass.name', 'permit.name'], ['permit.name', 'rule.1'], ['pass.name', 'rule.1']],
  number: [['pass.no', 'permit.no'], ['permit.no', 'rule.1'], ['pass.no', 'rule.1']],
  photo: [['pass.photo', 'face'], ['pass.photo', 'rule.1'], ['face', 'rule.1']],
  expired: [['permit.until', 'date'], ['permit.until', 'rule.2']],
  weight: [['permit.weight', 'scales'], ['permit.weight', 'rule.3'], ['scales', 'rule.3']],
  seal: [['permit.seal', 'rule.2']],
  permit: [['permit.none', 'rule.0'], ['face', 'rule.0']],
  order: [['order', 'pass.from'], ['order', 'pass.job'], ['order', 'permit.to'], ['order', 'permit.weight'], ['order', 'scales']],
  wanted: [['wanted', 'pass.name'], ['wanted', 'permit.name'], ['wanted', 'face'], ['wanted', 'pass.photo']],
};
/** Какое поле нарушает приказ. */
const BY_ORDER: Readonly<Record<EntryOrder['id'], readonly FieldId[]>> = { from: ['pass.from'], job: ['pass.job'], to: ['permit.to'], weight: ['permit.weight', 'scales'] };

/** Два поля рядом: нашли ли огрех (его имя) или всё сходится (null). */
export function compareFields(d: EntryPapers, order: EntryOrder, a: FieldId, b: FieldId): FlawId | null {
  if (!d.flaw || a === b) return null;
  for (const [x, y] of PAIRS[d.flaw]) {
    if (!((x === a && y === b) || (x === b && y === a))) continue;
    if (d.flaw === 'order' && !BY_ORDER[order.id].includes(x === 'order' ? y : x)) return null;
    return d.flaw;
  }
  return null;
}

/**
 * С чем сверять поле f на этом столе: пары по порядку (что щёлкнули — первым). Направления нет — сверять не с чем: это и есть огрех.
 * От самого огреха список не зависит — подсветка пары его не выдаёт.
 */
export function checksOf(d: EntryPapers, order: EntryOrder, f: FieldId): [FieldId, FieldId][] {
  const pair: Partial<Record<FieldId, FieldId>> = {
    'pass.name': 'permit.name', 'permit.name': 'pass.name', 'pass.no': 'permit.no', 'permit.no': 'pass.no', 'pass.photo': 'face', face: 'pass.photo',
    'permit.until': 'date', date: 'permit.until', 'permit.weight': 'scales', scales: 'permit.weight', 'permit.seal': 'rule.2', 'permit.none': 'rule.0', wanted: 'pass.name',
  };
  const out: [FieldId, FieldId][] = [];
  const p = pair[f];
  if (p) out.push(!d.permit && (p.startsWith('permit.') || f.startsWith('permit.')) ? ['permit.none', 'rule.0'] : [f, p]);
  // Что касается приказа дня — и с ним.
  const by = BY_ORDER[order.id].filter((x) => d.permit || !x.startsWith('permit.'));
  if (f === 'order') out.push(by.length ? ['order', by[0]] : ['permit.none', 'rule.0']);
  else if (f === 'pass.from' || f === 'pass.job' || f === 'permit.to' || by.includes(f)) out.push([f, 'order']);
  return out;
}

/** Какие поля проверяет правило приказа (подсветить под курсором). */
export const RULE_FIELDS: Partial<Record<FieldId, readonly FieldId[]>> = {
  'rule.0': ['permit.none'], 'rule.1': ['pass.name', 'permit.name', 'pass.no', 'permit.no', 'pass.photo', 'face'], 'rule.2': ['permit.until', 'date', 'permit.seal'], 'rule.3': ['permit.weight', 'scales'],
};

/** «7 ноября»: day — номер дня игры, начало — P.base. */
export function dateText(day: number): string {
  const LEN = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let m = P.base[1] as number;
  let d = P.base[0] + day;
  while (d < 1) {
    m = (m + 11) % 12;
    d += LEN[m];
  }
  while (d > LEN[m]) {
    d -= LEN[m];
    m = (m + 1) % 12;
  }
  return `${d} ${P.months[m]}`;
}
