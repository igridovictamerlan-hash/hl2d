/** Описание — docs/entry.md («Смена у окна», «Приезд»). */
import './entry.css';
import type { PawnLook } from '../entities/PawnRenderer';
import type { Character } from '../entities/Character';
import type { EntryPost } from '../systems/EntryPost';
import type { Guest } from '../systems/EntryGuests';
import { ENTRY_ARRIVAL, ENTRY_PAPERS as P, type EntryVerdict } from '../config/entryWork';
import { RULE_FIELDS, dateText, type FieldId } from '../systems/entryPapers';
import { drawPixelText, pixelTextWidth } from '../world/pixelFont';
import { drawPawnFigure } from './pawnFigure';

/** Рисунок экрана — 1920 × 656 единиц (низ окна), дальше растягивается по ширине окна. */
const W = 1920;
const H = 656;
const TITLES: Readonly<Record<EntryVerdict, string>> = { pass: 'ВЪЕЗД РАЗРЕШЁН', refuse: 'ОТКАЗАНО', detain: 'ЗАДЕРЖАН' };

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const titles = new Map<string, string>();
/** Пиксельная надпись картинкой (тот же шрифт, что на вывесках города). */
function px(text: string, unit: number, color: string): string {
  const key = `${text}|${unit}|${color}`;
  let url = titles.get(key);
  if (!url) {
    const c = document.createElement('canvas');
    c.width = (pixelTextWidth(text) + 2) * unit;
    c.height = 11 * unit;
    drawPixelText(c.getContext('2d')!, text, c.width / 2, c.height / 2, unit, color);
    titles.set(key, (url = c.toDataURL()));
  }
  return `<img src="${url}" alt="${esc(text)}" draggable="false">`;
}

/**
 * Экран въездного КПП. Смена (desk): сверху живой двор, снизу человек у окна и стол с бумагами. Щелчок по строке сверяет её со своей
 * парой (под курсором пара подсвечена), сверенное помечено, что нашлось — строкой под бумагами; штампы — в один ряд. Приезд (talk):
 * инспектор спрашивает самого игрока. Клавиши 1–3 — решение, 4 — досмотр, Esc — сдать смену.
 */
export class EntryPanel {
  isOpen = false;
  private readonly el: HTMLElement;
  private readonly face: HTMLCanvasElement;
  private readonly q = new Map<string, HTMLElement>();
  private mode: 'desk' | 'talk' = 'desk';
  private entry: EntryPost | null = null;
  private player: Character | null = null;
  private who: Character | null = null;
  private sig = '';
  private blink = 0;
  /** Штамп уже опущен: решение уйдёт, когда его увидят. */
  private stamp: { v: EntryVerdict; at: number } | null = null;
  private drag: { el: HTMLElement; x: number; y: number; ox: number; oy: number; moved: boolean } | null = null;
  private readonly spots = new Map<string, { x: number; y: number }>();
  private top = 5;

  constructor(parent: HTMLElement, private readonly look: (c: Character) => PawnLook, private readonly clock: () => string) {
    this.el = document.createElement('div');
    this.el.className = 'entry-desk';
    this.el.hidden = true;
    this.el.innerHTML = `<div class="ed-in">
      <div class="ed-bar"><b data-q="date"></b><span data-q="n"></span><span data-q="sum"></span><span data-q="bad"></span><button data-act="leave">Сдать смену <i>Esc</i></button></div>
      <div class="ed-booth">
        <div class="ed-ruler"></div><canvas class="ed-face" width="640" height="420" data-f="face"></canvas>
        <div class="ed-say" data-q="say" hidden></div><div class="ed-empty" data-q="empty"></div>
        <div class="ed-counter"><div class="ed-weigh" data-f="scales"><small>На весах</small><div class="ed-scales" data-q="scales"></div></div><div class="ed-finds" data-q="finds" hidden></div></div>
      </div>
      <div class="ed-table" data-q="table"><div class="ed-papers" data-q="papers"></div><svg class="ed-link" data-q="link"></svg><div class="ed-tell" data-q="tell"></div>
        <div class="ed-stamps" data-q="stamps"><button class="ok" data-act="pass"><i>1</i>${px('ПРОПУСТИТЬ', 3, '#f3f7e6')}</button><button class="no" data-act="refuse"><i>2</i>${px('ОТКАЗАТЬ', 3, '#f7ead2')}</button><button class="hold" data-act="detain"><i>3</i>${px('ЗАДЕРЖАТЬ', 3, '#f7ead2')}</button><button class="look" data-act="search"><i>4</i>${px('ДОСМОТР', 3, '#f3e6c4')}</button></div>
      </div></div>`;
    parent.appendChild(this.el);
    for (const e of this.el.querySelectorAll<HTMLElement>('[data-q]')) this.q.set(e.dataset.q!, e);
    this.face = this.el.querySelector('.ed-face')!;
    this.el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (b) {
        b.blur();
        return this.act(b.dataset.act!);
      }
      const f = (e.target as HTMLElement).closest<HTMLElement>('[data-f]');
      // Бумагу двигали — это не щелчок по полю.
      if (f && !this.dragged) this.entry?.desk.pick(f.dataset.f as FieldId);
      this.dragged = false;
    });
    // Под курсором строка — её пара подсвечена: видно, с чем сверится.
    this.el.addEventListener('pointerover', (e) => this.hint((e.target as HTMLElement).closest<HTMLElement>('[data-f]')?.dataset.f as FieldId | undefined));
    this.el.addEventListener('pointerleave', () => this.hint());
    this.el.addEventListener('pointerdown', (e) => {
      const s = (e.target as HTMLElement).closest<HTMLElement>('.ed-sheet');
      if (!s || this.mode !== 'desk') return;
      this.dragged = false;
      this.drag = { el: s, x: e.clientX, y: e.clientY, ox: s.offsetLeft, oy: s.offsetTop, moved: false };
      s.style.zIndex = String(++this.top);
    });
    window.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d) return;
      const k = this.scale;
      const dx = (e.clientX - d.x) / k;
      const dy = (e.clientY - d.y) / k;
      if (!d.moved && Math.hypot(dx, dy) < 6) return;
      d.moved = this.dragged = true;
      const x = Math.max(-60, Math.min(this.wide - 640 - d.el.offsetWidth + 40, d.ox + dx));
      const y = Math.max(-20, Math.min(H - 160, d.oy + dy));
      d.el.style.left = `${x}px`;
      d.el.style.top = `${y}px`;
      this.spots.set(d.el.dataset.sheet!, { x, y });
      this.link();
    });
    window.addEventListener('pointerup', () => (this.drag = null));
    window.addEventListener('resize', () => {
      if (!this.isOpen) return;
      this.fit();
      // Бумаги — на новые места.
      this.spots.clear();
      this.sig = '';
    });
  }

  private dragged = false;
  private scale = 1;
  private wide = W;
  private off = 0;

  private fit(): void {
    // Низ экрана: не больше 62 % высоты, на широком — стол длиннее.
    this.scale = Math.min(window.innerWidth / W, (window.innerHeight * 0.62) / H);
    this.wide = Math.round(window.innerWidth / this.scale);
    const box = this.el.firstElementChild as HTMLElement;
    this.el.style.height = `${Math.round(H * this.scale)}px`;
    box.style.width = `${this.wide}px`;
    box.style.transform = `scale(${this.scale})`;
    // Стол шире бумаг — они посередине.
    this.off = Math.max(0, Math.round((this.wide - W) / 2));
    box.style.setProperty('--off', `${this.off}px`);
  }

  /** Какая доля окна сверху остаётся двору. */
  get yard(): number {
    return 1 - (H * this.scale) / window.innerHeight;
  }

  open(E: EntryPost, p: Character): void {
    this.entry = E;
    this.player = p;
    this.mode = E.desk.active ? 'desk' : 'talk';
    this.isOpen = true;
    this.el.hidden = false;
    this.el.classList.toggle('talk', this.mode === 'talk');
    this.sig = '';
    this.who = null;
    this.stamp = null;
    this.spots.clear();
    this.fit();
    document.body.classList.toggle('at-desk', this.mode === 'desk');
    this.update(p);
  }

  /** Закрыть экран; смену при этом сдают. */
  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.el.hidden = true;
    this.drag = null;
    document.body.classList.remove('at-desk');
    if (this.mode === 'desk') this.entry?.desk.stop();
  }

  key(n: 1 | 2 | 3): void {
    if (this.mode === 'talk') return this.reply(n - 1);
    this.act(n === 1 ? 'pass' : n === 2 ? 'refuse' : 'detain');
  }

  /** Клавиша 4 — досмотр. */
  key4(): void {
    if (this.mode === 'desk') this.act('search');
  }

  private hinted: FieldId | undefined;
  private hint(f?: FieldId): void {
    this.hinted = f;
    const on = new Set<string>(!f || this.mode !== 'desk' ? [] : RULE_FIELDS[f] ?? this.entry?.desk.pairs(f).flat() ?? []);
    for (const e of this.el.querySelectorAll<HTMLElement>('[data-f]')) e.classList.toggle('pair', on.has(e.dataset.f!));
  }

  private reply(k: number): void {
    if (this.player) this.entry?.player.answer(this.player, k);
  }

  private act(a: string): void {
    const D = this.entry?.desk;
    if (a === 'leave') return this.close();
    if (a.startsWith('reply:')) return this.reply(Number(a.slice(6)));
    if (!D || this.stamp || !D.guest) return;
    if (a === 'search') D.search();
    else if (a === 'pass' || a === 'refuse' || a === 'detain') {
      this.stamp = { v: a, at: performance.now() };
      const s = document.createElement('div');
      s.className = `ed-stamp ${a}`;
      s.innerHTML = px(TITLES[a], 3, a === 'pass' ? '#2f7a3c' : '#a3271c');
      (this.q.get('papers')!.querySelector('[data-sheet="permit"]') ?? this.q.get('papers')!.firstElementChild)?.appendChild(s);
    }
  }

  update(p: Character): void {
    const E = this.entry;
    if (!this.isOpen || !E) return;
    if (this.mode === 'talk') {
      if (!E.player.question || !p.alive) return this.close();
      this.talk(E, p);
      return;
    }
    if (!E.desk.active) return this.close();
    if (this.stamp && performance.now() - this.stamp.at > 620) {
      const { v } = this.stamp;
      this.stamp = null;
      E.desk.decide(v);
      if (!E.desk.active) return this.close();
    }
    this.desk(E);
  }

  private text(id: string, s: string): void {
    const e = this.q.get(id)!;
    if (e.textContent !== s) e.textContent = s;
  }

  private show(id: string, on: boolean): void {
    const e = this.q.get(id)!;
    if (e.hidden === on) e.hidden = !on;
  }

  /** Человек у окна: лицом к нам по пояс; моргает. */
  private portrait(c: Character | null): void {
    const now = performance.now();
    const shut = !!c && (now / 1000 + c.pid * 0.37) % 4.3 < 0.16;
    const talk = !!c?.speech && c.speech.until > this.entry!.now && Math.floor(now / 140) % 2 === 0;
    const mark = (shut ? 1 : 0) + (talk ? 2 : 0);
    if (c === this.who && mark === this.blink) return;
    if (c !== this.who) {
      this.face.classList.remove('in');
      void this.face.offsetWidth;
      if (c) this.face.classList.add('in');
    }
    this.who = c;
    this.blink = mark;
    const g = this.face.getContext('2d')!;
    g.clearRect(0, 0, 640, 420);
    if (!c) return;
    g.imageSmoothingEnabled = false;
    drawPawnFigure(g, { ...this.look(c), blink: shut, talk }, null, 300, 690, 22, 'S');
  }

  private bubble(c: Character | null): void {
    const say = c?.speech && c.speech.until > this.entry!.now ? c.speech.text : '';
    this.show('say', !!say);
    if (say) this.text('say', say);
  }

  private desk(E: EntryPost): void {
    const D = E.desk;
    const g = D.guest;
    this.portrait(g?.c ?? null);
    this.bubble(g?.c ?? null);
    const day = E.guests.day;
    this.text('date', `${dateText(day)} · ${this.clock().split(' ')[0]}`);
    this.text('n', `Проверено: ${D.n}`);
    this.text('sum', `Заработок: ${D.earned} ток.`);
    this.text('bad', `Замечаний: ${D.bad}`);
    this.q.get('bad')!.classList.toggle('red', D.bad > 0);
    this.text('scales', g ? `${g.papers.scales} кг` : '—');
    const wait = E.guests.at?.stage === 'search' ? 'Вещи — на досмотре…' : E.guests.at ? 'Подходит…' : E.guests.line.length ? 'Следующий идёт к окну…' : 'Очереди нет. Ждём автобус.';
    this.show('empty', !g);
    this.text('empty', wait);
    this.tell(D, g);
    const sig = `${D.rev}|${g?.c.id ?? 0}|${g?.searched ? 1 : 0}|${day}`;
    if (sig !== this.sig) {
      const fresh = this.sig.split('|')[1] !== String(g?.c.id ?? 0);
      this.sig = sig;
      if (fresh) for (const k of ['pass', 'permit']) this.spots.delete(k);
      this.papers(E, g);
      for (const e of this.el.querySelectorAll<HTMLElement>('[data-f]')) {
        const f = e.dataset.f as FieldId;
        const m = D.link?.includes(f) ? false : D.marks.get(f);
        e.classList.toggle('ok', m === true);
        e.classList.toggle('bad', m === false);
      }
      this.link();
      this.hint(this.hinted);
      this.show('finds', !!g?.searched);
      if (g?.searched) this.text('finds', g.papers.stash ? P.found.replace('{what}', g.papers.stash) : 'Досмотр: бельё, письма, хлеб. Лишнего нет.');
      this.q.get('finds')!.classList.toggle('bad', !!g?.papers.stash);
      // Нашлось — какие решения верны; кнопки без человека у окна не нужны.
      const can = D.allowed;
      for (const b of this.q.get('stamps')!.querySelectorAll<HTMLButtonElement>('button')) {
        const a = b.dataset.act!;
        b.disabled = !g || (a === 'search' && g.searched);
        b.classList.toggle('best', !!can?.includes(a as EntryVerdict));
      }
    }
  }

  /** Строка под бумагами: что нашли и что с этим можно сделать; иначе — что сошлось, замечание начальника или подсказка. */
  private tell(D: EntryPost['desk'], g: Guest | null): void {
    const can = D.allowed;
    const stash = g?.searched ? g.papers.stash : null;
    const what = stash ? P.found.replace('{what}', stash) : D.found ? P.title[D.found] : '';
    const [cls, s] = D.note ? [D.noteOk ? 'ok' : 'bad', D.note]
      : can ? ['bad', `✗ ${what[0].toUpperCase()}${what.slice(1)} — ${P.can.replace('{what}', can.map((v) => P.verdicts[v]).join(' или '))}`]
      : D.fine ? ['ok', `✓ ${D.fine}`] : ['', g ? P.ask : ''];
    this.text('tell', s);
    const e = this.q.get('tell')!;
    if (e.className !== `ed-tell ${cls}`) e.className = `ed-tell ${cls}`;
  }

  private sheet(id: string, cls: string, x: number, y: number, html: string): string {
    const s = this.spots.get(id);
    return `<div class="ed-sheet ${cls}" data-sheet="${id}" style="left:${s?.x ?? x + this.off}px;top:${s?.y ?? y}px">${html}</div>`;
  }

  /** Паспорт: строки «Имя» и «Номер» — на одной высоте с направлением рядом. */
  private pass(name: string, no: string, job: string, from: string): string {
    return this.sheet('pass', 'pass', 16, 14, `<h4>${px('ПАСПОРТ', 4, '#6b2f2a')}</h4><em>Держава · Протекторат</em><div class="ed-round red">ДЕРЖАВА</div>
      <canvas class="ed-photo" width="128" height="150" data-f="pass.photo"></canvas>
      <div class="ed-rows">${this.row('pass.name', 'Имя', name)}${this.row('pass.no', 'Номер', no)}${this.row('pass.job', 'Работа', job)}${this.row('pass.from', 'Откуда', from)}</div>`);
  }

  private photo(c: Character): void {
    const g = this.q.get('papers')!.querySelector<HTMLCanvasElement>('.ed-photo')!.getContext('2d')!;
    g.imageSmoothingEnabled = false;
    drawPawnFigure(g, { ...this.look(c), blink: false, talk: false }, null, 64, 314, 9.6, 'S');
  }

  private row(f: FieldId, k: string, v: string, w = '100%'): string {
    return `<div class="ed-row" data-f="${f}" style="width:${w}"><small>${k}</small><b>${esc(v)}</b></div>`;
  }

  private papers(E: EntryPost, g: Guest | null): void {
    const box = this.q.get('papers')!;
    const out: string[] = [];
    const o = E.guests.order;
    const rules = P.rules.map((r, k) => `<li data-f="rule.${k}">${r}</li>`).join('');
    out.push(this.sheet('order', 'order', 892, 14, `<h4>${px('ПРИКАЗ ДНЯ', 3, '#f7ead2')}</h4><div class="ed-today" data-f="date">Сегодня ${dateText(E.guests.day)}</div><ol>${rules}<li class="red" data-f="order">${esc(o.text)}</li></ol><div class="ed-wanted" data-f="wanted"><small>В розыске</small>${E.guests.wantedList.map((n) => `<b>${esc(n)}</b>`).join('')}</div>`));
    if (g) {
      const d = g.papers;
      const q = d.permit;
      out.push(this.pass(d.passport.name, d.passport.no, d.passport.job, d.passport.from));
      out.push(q
        ? this.sheet('permit', 'permit', 488, 14, `<h4>${px('НАПРАВЛЕНИЕ', 3, '#2f5f86')}</h4><em>${esc(q.purpose)}</em><div class="ed-round blue" data-f="permit.seal">${esc(q.seal)}</div><div class="ed-rows">${this.row('permit.name', 'Имя', q.name)}${this.row('permit.no', 'Паспорт №', q.no)}${this.row('permit.to', 'Куда', q.to)}${this.row('permit.until', 'Годно до', dateText(q.until), '56%')}${this.row('permit.weight', 'Вещи', `${q.weight} кг`, '38%')}</div>`)
        : this.sheet('permit', 'none', 488, 14, `<div data-f="permit.none">Направления нет.<br>Человек молчит.</div>`));
    }
    box.innerHTML = out.join('');
    if (g) this.photo(g.papers.photo ?? g.c);
  }

  /** Линия между полями, где виден огрех. */
  private link(): void {
    const D = this.entry?.desk;
    const svg = this.q.get('link')!;
    if (!D?.link || !D.guest) {
      if (svg.innerHTML) svg.innerHTML = '';
      return;
    }
    const base = this.q.get('table')!.getBoundingClientRect();
    const box = (f: FieldId): DOMRect | undefined => this.el.querySelector(`[data-f="${f}"]`)?.getBoundingClientRect();
    const [a, b] = D.link.map(box);
    if (!a || !b) return;
    // От рамки до рамки: по тексту линия не идёт.
    const mid = (r: DOMRect): [number, number] => [r.left + r.width / 2, r.top + r.height / 2];
    const edge = (r: DOMRect, to: [number, number]): string => {
      const [cx, cy] = mid(r);
      const dx = to[0] - cx;
      const dy = to[1] - cy;
      const k = Math.min(1, r.width / 2 / Math.max(1, Math.abs(dx)), r.height / 2 / Math.max(1, Math.abs(dy)));
      return `${((cx + dx * k - base.left) / this.scale).toFixed(1)},${((cy + dy * k - base.top) / this.scale).toFixed(1)}`;
    };
    svg.innerHTML = `<polyline points="${edge(a, mid(b))} ${edge(b, mid(a))}"/>`;
  }

  /** Сам приехал: вопрос инспектора и три ответа. */
  private talk(E: EntryPost, p: Character): void {
    const by = E.crew.byPost('window')[0] ?? null;
    this.portrait(by);
    const Q = E.player.question!;
    const n = E.player.arrival!.q;
    const sig = `talk|${n}`;
    if (sig === this.sig) return;
    this.sig = sig;
    this.text('date', this.clock());
    for (const k of ['n', 'sum', 'bad']) this.text(k, '');
    this.show('empty', false);
    this.show('finds', false);
    this.text('tell', '');
    const say = this.q.get('say')!;
    say.hidden = false;
    say.textContent = `${E.player.arrival!.reply ? `${E.player.arrival!.reply} ` : ''}${Q.q}`;
    this.text('scales', '—');
    this.q.get('papers')!.innerHTML = this.pass(p.name, p.passport?.no ?? p.cid, 'по наряду', P.from[p.pid % P.from.length])
      + `<div class="ed-ask"><small>Вопрос ${n + 1} из ${ENTRY_ARRIVAL.questions.length}</small><h3>${esc(Q.q)}</h3>${Q.a.map((a, k) => `<button data-act="reply:${k}"><i>${k + 1}</i>${esc(a)}</button>`).join('')}</div>`;
    this.photo(p);
  }
}
