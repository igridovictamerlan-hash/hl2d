import { CITY_MAP } from '../config/cityMap';
import { MINIMAP } from '../config/minimap';
import { badgeUrl } from './mapIcons';
import type { LivePlace } from './MapView';

/** Цель не из списка мест: дело из бара, первые шаги. */
export interface SideMark {
  x: number;
  y: number;
  name: string;
  color: string;
}

export interface SideView {
  places: readonly LivePlace[];
  marks: readonly SideMark[];
  /** Где игрок (мир, px); null — под землёй, расстояния не показываем. */
  from: { x: number; y: number } | null;
  /** Сколько px мира в метре. */
  metre: number;
  picked: string | null;
  /** Метка: имя, сколько до неё метров (null — другой уровень) и найдена ли дорога по улицам. */
  target: { name: string; metres: number | null; known: boolean } | null;
  authority: boolean;
  rebel: boolean;
}

interface Actions {
  pick(p: LivePlace): void;
  go(m: SideMark): void;
  clear(): void;
}

const C = MINIMAP.colors;

/**
 * Список сбоку от большой карты: метка с расстоянием, цели, места по группам (клик — метка и дорога туда; заголовок группы
 * прячет её значки) и условные цвета. Строки пересоздаются, только когда поменялся состав; расстояния — на месте.
 */
export class MapSide {
  /** Группы, чьи значки убраны с карты. */
  readonly hidden = new Set<string>();
  private readonly root: HTMLElement;
  private key = '';
  private view: SideView | null = null;
  /** Строка с расстоянием: где место и куда его писать. */
  private rows: { x: number; y: number; out: HTMLElement }[] = [];
  private targetNote: HTMLElement | null = null;

  constructor(parent: HTMLElement, private readonly act: Actions) {
    this.root = document.createElement('div');
    this.root.className = 'bigmap-side';
    parent.appendChild(this.root);
  }

  update(v: SideView): void {
    this.view = v;
    const boards = v.places.filter((p) => p.kind === 'board');
    const near = boards.length ? this.nearest(boards, v) : null;
    const key = [
      v.places.map((p) => `${p.id}|${p.name}|${p.color ?? ''}|${p.state ?? ''}`).join(), v.marks.map((m) => `${m.name}|${m.x}|${m.y}`).join(),
      v.picked, v.target?.name ?? '', [...this.hidden].join(), v.authority, v.rebel, near?.id ?? '',
    ].join('#');
    if (key !== this.key) {
      this.key = key;
      this.build(v, near);
    }
    for (const r of this.rows) r.out.textContent = v.from ? `${Math.round(Math.hypot(r.x - v.from.x, r.y - v.from.y) / v.metre)} м` : '';
    if (this.targetNote && v.target) this.targetNote.textContent = v.target.metres === null ? 'на другом уровне' : `${v.target.metres} м ${v.target.known ? 'по улицам' : 'по прямой'}`;
  }

  private build(v: SideView, board: LivePlace | null): void {
    this.rows = [];
    this.targetNote = null;
    const top = this.root.scrollTop;
    const parts: HTMLElement[] = [];
    if (v.target) {
      const box = el('div', 'bigmap-target');
      const text = el('div');
      this.targetNote = el('small');
      text.append(el('b', '', v.target.name), this.targetNote);
      const off = el('button', '', 'Снять');
      off.addEventListener('click', () => this.act.clear());
      box.append(text, off);
      parts.push(box);
    }
    for (const m of v.marks) {
      const dot = el('i');
      dot.style.background = m.color;
      parts.push(this.row(dot, m.name, '', m.x, m.y, false, () => this.act.go(m)));
    }
    for (const g of CITY_MAP.groups) {
      const own = v.places.filter((p) => CITY_MAP.kinds[p.kind].group === g.id && !CITY_MAP.unlisted.includes(p.kind));
      if (board && g.id === CITY_MAP.kinds.board.group) own.push(board);
      if (!own.length) continue;
      const off = this.hidden.has(g.id);
      const head = el('button', `bigmap-group${off ? ' off' : ''}`, g.name);
      head.append(el('small', '', off ? 'показать' : 'скрыть'));
      head.addEventListener('click', () => {
        if (!this.hidden.delete(g.id)) this.hidden.add(g.id);
        if (this.view) this.update(this.view);
      });
      parts.push(head);
      if (off) continue;
      for (const p of own) {
        const img = el('img');
        img.src = badgeUrl(p.kind, p.color);
        img.alt = '';
        const name = p.kind === 'board' ? 'Ближняя доска поручений' : p.name;
        parts.push(this.row(img, name, p.state ?? '', p.gx, p.gy, p.id === v.picked, () => this.act.pick(p)));
      }
    }
    parts.push(legend(v));
    this.root.replaceChildren(...parts);
    this.root.scrollTop = top;
  }

  private nearest(list: LivePlace[], v: SideView): LivePlace {
    const f = v.from;
    if (!f) return list[0];
    return list.reduce((a, b) => (Math.hypot(b.x - f.x, b.y - f.y) < Math.hypot(a.x - f.x, a.y - f.y) ? b : a));
  }

  private row(icon: HTMLElement, name: string, note: string, x: number, y: number, on: boolean, click: () => void): HTMLElement {
    const b = el('button', `bigmap-place${on ? ' on' : ''}`);
    const text = el('span', '', name);
    if (note) text.append(el('em', '', note));
    const out = el('small');
    out.title = 'По прямой; дорога по улицам — после выбора места';
    b.append(icon, text, out);
    b.addEventListener('click', click);
    this.rows.push({ x, y, out });
    return b;
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

/** Что значат цвета; служебное — только тем, кто его видит. */
function legend(v: SideView): HTMLElement {
  const box = el('div', 'bigmap-legend');
  box.append(el('b', '', 'Цвета на карте'));
  const heat = el('div', 'bigmap-heat');
  for (const c of C.sectors.slice(1)) {
    const i = el('i');
    i.style.background = c;
    heat.append(i);
  }
  box.append('Опасные улицы: от замеченного убийства до резни', heat);
  const line = (color: string, text: string, round = false): void => {
    const p = el('p');
    const i = el('i', round ? 'round' : '');
    i.style.background = color;
    p.append(i, text);
    box.append(p);
  };
  line(C.district, 'район закрыт Внутренней стражей');
  line(C.scene, 'место происшествия');
  line(C.alarm, 'тревога', true);
  line(C.nodeBroken, 'сломанный узел Протектората', true);
  if (v.authority) {
    line(C.ally, 'свои', true);
    line(C.op, 'операция: вооружённый', true);
    line(C.opPost, 'пост оцепления');
    line(C.swat, 'группа реагирования', true);
    line(C.search, 'поиск беглеца', true);
    line(C.officer, 'офицер на участке', true);
  } else if (v.rebel) line(C.rebelAlly, 'свои', true);
  return box;
}
