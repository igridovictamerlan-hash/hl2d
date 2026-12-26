/** Описание — docs/street-scenes.md («Как написать беседу»). */
import { STREET_TALK, type TalkKind } from '../config/streetTalk';

/** Реплика: чья (номер роли), текст; крикнул, шёпотом, все ржут, перед ней глоток. */
export interface ScriptLine {
  who: number;
  text: string;
  shout: boolean;
  soft: boolean;
  laugh: boolean;
  sip: boolean;
}

/** Беседа компании: сколько ролей и когда к месту. */
export interface Script {
  id: string;
  kind: TalkKind;
  roles: number;
  lines: ScriptLine[];
  /** Часы [с, до) (через полночь — можно); null — всегда. */
  hours: [number, number] | null;
  /** Роли-женщины и роли-мужчины. */
  women: number[];
  men: number[];
  /** Нужны: новость такого рода, жёлтый код, дождь, игрок — стража (cp) или нет (civ). */
  news: string[] | null;
  flags: ReadonlySet<string>;
}

const HEAD = /^@(\d)\s*(.*)$/;
const LINE = /^(\d)([!~.*]*)\s+(.+)$/;
const FLAGS = new Set(['yellow', 'rain', 'cp', 'civ', 'who']);
/** Слова мужского рода о себе или собеседнике: «проиграл», «должен», «пьяный» — такую реплику женщине не отдают. */
const MASC = /(?<![а-яё])(?:(?!(?:стол|пол|мол|угол|укол|футбол|вокзал|металл|скандал|квартал|подвал)(?![а-яё]))[а-яё]+[аеиоуыяё]л(?:ся)?|нёс|принёс|должен|пьяный|трезвый|рад|готов|дурак|дурень|мудак|красавец|красавчик)(?![а-яё])/i;
const YOU = /(?<![а-яё])(?:ты|тебя|тебе|слышь)(?![а-яё])/i;

/** Разобрать блок бесед одного рода: «@ролей условия», затем «номер[пометки] текст»; пустые строки и «#…» — мимо. */
export function parseTalk(kind: TalkKind, text: string): Script[] {
  const out: Script[] = [];
  let cur: Script | null = null;
  for (const raw of text.split('\n')) {
    const s = raw.trim();
    if (!s || s.startsWith('#')) continue;
    const h = HEAD.exec(s);
    if (h) {
      cur = { id: `${kind}:${out.length}`, kind, roles: Number(h[1]), lines: [], hours: null, women: [], men: [], news: null, flags: new Set() };
      const flags = new Set<string>();
      for (const w of h[2].split(/\s+/).filter(Boolean)) {
        const [k, v] = w.split('=');
        if (k === 'h' && v) {
          const [a, b] = v.split('-').map(Number);
          cur.hours = [a, b];
        } else if (k === 'f' && v) cur.women = v.split(',').map(Number);
        else if (k === 'm' && v) cur.men = v.split(',').map(Number);
        else if (k === 'news' && v) cur.news = v.split(',');
        else if (FLAGS.has(w)) flags.add(w);
        else throw new Error(`Беседа ${cur.id}: непонятное условие «${w}»`);
      }
      cur.flags = flags;
      out.push(cur);
      continue;
    }
    const l = LINE.exec(s);
    if (!l || !cur) throw new Error(`Беседы «${kind}»: строка не разобрана: «${s}»`);
    const who = Number(l[1]);
    if (who >= cur.roles) throw new Error(`Беседа ${cur.id}: роль ${who}, а ролей ${cur.roles}`);
    const m = l[2];
    cur.lines.push({ who, text: l[3], shout: m.includes('!'), soft: m.includes('.'), laugh: m.includes('~'), sip: m.includes('*') });
  }
  for (const x of out) manly(x);
  return out;
}

/** Роли, чьи слова (или слова к ним) — в мужском роде, играют только мужчины; шаблоны {м|ж} и [м|ж] подходят всем. */
function manly(x: Script): void {
  const men = new Set(x.men);
  x.lines.forEach((l, i) => {
    const t = l.text.replace(/\{[^{}]*\}|\[[^[\]]*\]/g, ' ');
    if (!MASC.test(t)) return;
    men.add(l.who);
    if (YOU.test(t)) {
      const to = x.lines[i + 1]?.who ?? x.lines[i - 1]?.who;
      if (to !== undefined) men.add(to);
    }
  });
  x.men = [...men].filter((r) => !x.women.includes(r)).sort();
}

let library: Script[] | null = null;
/** Все беседы (разбираются при первом обращении). */
export function scripts(): readonly Script[] {
  return (library ??= (Object.keys(STREET_TALK) as TalkKind[]).flatMap((k) => parseTalk(k, STREET_TALK[k])));
}
