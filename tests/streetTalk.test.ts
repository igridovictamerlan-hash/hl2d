import { describe, expect, it } from 'vitest';
import { NICKNAMES, STREET_LINES, STREET_TALK, type TalkKind } from '../src/config/streetTalk';
import { SCENES } from '../src/config/streetScenes';
import { FIRST_NAMES } from '../src/config/names';
import { STREET } from '../src/config/street';
import { BARKS } from '../src/config/barks';
import { BRAWL } from '../src/config/brawl';
import { TAVERN } from '../src/config/tavern';
import { TALK } from '../src/config/talk';
import { RELATIONS } from '../src/config/relations';
import { LINES } from '../src/config/lines';
import { parseTalk, scripts } from '../src/systems/streetScript';
import { gendered } from '../src/systems/phrases';
import type { Character } from '../src/entities/Character';

const man = { name: 'Иван Козлов' } as Character;
const woman = { name: 'Анна Козлова' } as Character;
const VARS = /\{(n\d|gang|where|who)\}/g;
/** Имена, которых игрок видеть не должен (docs/lore.md), и слова, каких у нас нет. */
const FORBIDDEN = /half[- ]?life|альянс|комбайн|сити[- ]?17|city ?17|брин\b|гордон|фримен|вортигонт|хедкраб|чёрная меза|(?<![а-яё])(?:пид[оа]р|хохл|жид(?!к)|чурк|ниг[ге]р|хач)/i;

describe('уличные разговоры: библиотека', () => {
  const all = scripts();

  it('бесед много, и на каждый род сценок есть о чём говорить', () => {
    expect(all.length).toBeGreaterThan(180);
    const by = new Map<TalkKind, number>();
    for (const s of all) by.set(s.kind, (by.get(s.kind) ?? 0) + 1);
    for (const d of Object.values(SCENES.kinds)) for (const k of Object.keys(d.talk) as TalkKind[]) {
      if (k === 'stroll' || k === 'reel') continue;
      expect(by.get(k) ?? 0, k).toBeGreaterThanOrEqual(6);
      // Самая маленькая компания тоже найдёт беседу.
      expect(all.some((s) => s.kind === k && s.roles <= Math.max(d.size[0], 1)), `${k}: ${d.size[0]} чел.`).toBe(true);
    }
    expect(by.get('news')).toBeGreaterThan(15);
  });

  it('роли сходятся: каждый номер есть, говорят все, пол не противоречит', () => {
    for (const s of all) {
      const said = new Set(s.lines.map((l) => l.who));
      expect(Math.max(...said), s.id).toBeLessThan(s.roles);
      // Бывают и молчаливые, но разговор — не меньше чем вдвоём.
      expect(said.size, `${s.id}: ${s.lines[0].text}`).toBeGreaterThanOrEqual(Math.min(2, s.roles));
      for (const r of [...s.women, ...s.men]) expect(r, s.id).toBeLessThan(s.roles);
      expect(s.women.some((r) => s.men.includes(r)), s.id).toBe(false);
      for (const m of s.lines.flatMap((l) => [...l.text.matchAll(/\{n(\d)\}/g)])) expect(Number(m[1]), `${s.id} ${m[0]}`).toBeLessThan(s.roles);
      if (s.hours) for (const h of s.hours) expect(h >= 0 && h <= 24, s.id).toBe(true);
    }
  });

  it('реплика влезает в облачко, шаблоны рода и подстановки раскрываются без остатка', () => {
    const check = (t: string, id: string): void => {
      for (const a of [man, woman]) for (const b of [man, woman]) {
        const x = gendered(t, a, b).replace(VARS, 'Серёга');
        expect(x.length, `${id}: ${x}`).toBeLessThanOrEqual(104);
        expect(x, id).not.toMatch(/[{}[\]|]/);
        expect(x, id).not.toMatch(FORBIDDEN);
      }
    };
    for (const s of all) for (const l of s.lines) check(l.text, s.id);
    for (const [k, l] of Object.entries(STREET_LINES)) {
      expect(new Set(l).size, k).toBe(l.length);
      for (const t of l) check(t.replace(/\{n\}/g, 'Серёга'), k);
    }
  });

  it('старые списки улицы, бара и драк — тоже без битых шаблонов', () => {
    const walk = (v: unknown, id: string): void => {
      if (typeof v === 'string') {
        if (!/[а-яё]/i.test(v)) return;
        for (const c of [man, woman]) {
          const x = gendered(v, c, c).replace(/\{\w+\}/g, 'Серёга');
          expect(x, id).not.toMatch(/[{}[\]|]/);
          expect(x, id).not.toMatch(FORBIDDEN);
        }
      } else if (Array.isArray(v)) v.forEach((o, i) => walk(o, `${id}[${i}]`));
      else if (v && typeof v === 'object') for (const [k, o] of Object.entries(v)) walk(o, `${id}.${k}`);
    };
    for (const [k, v] of Object.entries({ STREET, BARKS: BARKS.lines, BRAWL: BRAWL.lines, TAVERN: TAVERN.lines, TALK: [TALK.topics, TALK.newsTopics], RELATIONS: RELATIONS.lines, LINES })) walk(v, k);
    // Здесь строки берут без подстановки рода — шаблонам тут не место.
    for (const t of [...STREET.loungeLines, ...Object.values(BRAWL.lines).flat(), ...Object.values(BARKS.lines).flatMap((s) => Object.values(s).flat())]) expect(t).not.toMatch(/[{}[\]|]/);
  });

  it('новости — только такие, какие бывают', () => {
    // Роды происшествий (config/radio.ts IncidentKind) и вести войны и города (systems/Talk.ts).
    const kinds = new Set('shots gunfire armed attack officerDown body sabotage escape riot gang convoy prison depot scanner fugitive brawl arrest breach capture yellow red storm enlist graduate rebelDeath election murder stabbing serial screams district wanted'.split(' '));
    for (const s of all) for (const k of s.news ?? []) expect(kinds.has(k), `${s.id}: ${k}`).toBe(true);
  });

  it('говорят живо: мат есть в большинстве бесед мужиков, но не в каждой строчке', () => {
    const swear = /бля|сук|ху[йяеёи]|пизд|[её]б[аеиоуылнт]|ёб|муда|говн|жоп|дерьм/i;
    const l = all.filter((s) => s.kind === 'bar' || s.kind === 'pals' || s.kind === 'work');
    const with_ = l.filter((s) => s.lines.some((x) => swear.test(x.text))).length;
    expect(with_ / l.length).toBeGreaterThan(0.75);
    const lines = l.flatMap((s) => s.lines);
    expect(lines.filter((x) => swear.test(x.text)).length / lines.length).toBeLessThan(0.55);
  });

  it('мужские слова о себе («проиграл», «должен») женщине не достаются', () => {
    const [a, b, c] = parseTalk('pals', '@2\n0 Проиграл. Всё.\n1 Бывает.\n@2\n0 Ты где пропадал?\n1 Дома.\n@2 f=0\n0 {пришёл|пришла} я.\n1 Стол занят.');
    expect(a.men).toEqual([0]);
    expect(b.men).toEqual([0, 1]);
    expect(c.men).toEqual([]);
    expect(() => parseTalk('pals', '@2 чушь\n0 А.\n1 Б.')).toThrow();
  });

  it('прозвище есть у каждого имени горожан', () => {
    for (const n of FIRST_NAMES) expect(NICKNAMES[n]?.length ?? 0, n).toBeGreaterThan(0);
    expect(Object.keys(STREET_TALK).length).toBeGreaterThan(18);
  });
});
