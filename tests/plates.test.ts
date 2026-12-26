import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { CP_UNIT, REBEL_UNIT } from '../src/config/factions';
import { LOYALTY } from '../src/config/loyalty';
import { PLATE_ICONS, PLATES } from '../src/config/plates';
import type { ProfessionId } from '../src/config/professions';
import type { FactionId } from '../src/config/factions';
import { Rng } from '../src/core/rng';
import type { View } from '../src/core/Camera';
import type { Character } from '../src/entities/Character';
import { createCharacter } from '../src/entities/factory';
import { EntityManager } from '../src/entities/EntityManager';
import { NamePlates, setPlateMode, type PlateHost } from '../src/entities/NamePlates';
import { plateInfo, plateStatus } from '../src/entities/plateInfo';

const entities = new EntityManager();
const rng = new Rng(7);
const man = (faction: FactionId, rank = 0, profession?: ProfessionId, x = 0, y = 0, player = false): Character => {
  const c = createCharacter(entities, rng, faction, x, y, player, rank);
  if (profession) c.profession = profession;
  c.loyalty = 0;
  return c;
};

describe('что написано на табличке', () => {
  test('звание у стражи и армии, работа у ТС; в полной — место службы', () => {
    const sgt = plateInfo(man('cp', CP_UNIT.pcu1), null);
    expect(sgt).toMatchObject({ role: 'Сержант', full: 'Сержант · Патрульная служба', icon: 'chevron3' });
    expect(sgt.name).toMatch(/^ВС-\d+/);
    expect(plateInfo(man('cwu', 0, 'cook'), null)).toMatchObject({ role: 'Повар ТС', full: 'Повар · Трудовой союз', icon: 'cook' });
    expect(plateInfo(man('rebel', REBEL_UNIT.veteran, 'veteran'), null)).toMatchObject({ role: 'Ветеран', full: 'Ветеран · Сопротивление' });
    expect(plateInfo(man('ota', 0, 'ota_king'), null).role).toBe('Претор');
    const loyal = man('citizen');
    loyal.loyalty = LOYALTY.uniform.min;
    expect(plateInfo(loyal, null)).toMatchObject({ role: 'Лоялист', icon: 'medal' });
  });

  test('должность в имени не повторяется', () => {
    const c = man('vort');
    c.name = 'Поднадзорный Л-150';
    expect(plateInfo(c, null)).toMatchObject({ name: 'Л-150', role: 'Поднадзорный' });
  });

  test('личина не выдаёт партизана: имя, работа, цвета и значок — как у настоящего', () => {
    const p = man('rebel', REBEL_UNIT.partisan, 'partisan');
    p.disguised = true;
    p.cover = { faction: 'cwu', rank: 0, profession: 'cook', name: 'Алексей Шимек' };
    const real = man('cwu', 0, 'cook');
    real.name = 'Алексей Шимек';
    expect(plateInfo(p, null)).toEqual(plateInfo(real, null));
    expect(plateStatus(p, null, 0)).toBeNull();
    // Без личины — просто гражданин.
    p.cover = null;
    expect(plateInfo(p, null)).toMatchObject({ role: 'Гражданин', icon: null, color: plateInfo(man('citizen'), null).color });
    // Сам игрок видит, что он под личиной.
    expect(plateStatus(p, p, 0)?.text).toBe(PLATES.status.cover.text);
  });

  test('тайную профессию чужому не показывает', () => {
    const thief = man('citizen', 0, 'thief');
    expect(plateInfo(thief, man('cp', 1))).toMatchObject({ role: 'Гражданин', icon: null });
    expect(plateInfo(thief, thief)).toMatchObject({ role: 'Вор' });
  });

  test('задержанный и раненый не теряют звания: что с ним — отдельной строкой', () => {
    const c = man('rebel', REBEL_UNIT.soldier, 'rebel_soldier');
    c.law.phase = 'cuffed';
    expect(plateInfo(c, null).role).toBe('Солдат');
    expect(plateStatus(c, null, 0)?.text).toBe('задержан');
    c.downedUntil = 12.4;
    expect(plateStatus(c, null, 0)?.text).toBe('ранен · 13 с');
  });

  test('значки — 11×11', () => {
    for (const [id, rows] of Object.entries(PLATE_ICONS)) {
      expect(rows.length, id).toBe(11);
      for (const r of rows) expect(r.length === 0 || r.length === 11, `${id}: «${r}»`).toBe(true);
      expect(rows.join(''), id).toMatch(/^[#.]+$/);
    }
  });
});

describe('раскладка', () => {
  beforeAll(() => vi.stubGlobal('document', { createElement: () => canvas() }));
  afterAll(() => {
    vi.unstubAllGlobals();
    setPlateMode('all');
  });

  /**
   * Холст-заглушка: запоминает подложки (первый fillRect таблички — от полоски до правого края) и надписи — свои и тех
   * картинок, что на него положили: таблички и реплики — готовые картинки (core/stamps.ts).
   */
  interface Paper {
    texts: string[];
    plates: { x: number; y: number; w: number; h: number }[];
    ctx: CanvasRenderingContext2D;
    getContext(): CanvasRenderingContext2D;
  }
  const canvas = (): Paper => {
    const texts: string[] = [];
    const plates: Paper['plates'] = [];
    const none = () => undefined;
    const g = {
      font: '', fillStyle: '', globalAlpha: 1, textAlign: '', textBaseline: '',
      measureText: (t: string) => ({ width: t.length * 6 }),
      fillText: (t: string) => void texts.push(t),
      fillRect(x: number, y: number, w: number, h: number) {
        if ((this.fillStyle === PLATES.back || this.fillStyle === PLATES.backFull) && w > 2) plates.push({ x, y, w, h });
      },
      drawImage(img: Paper, x: number, y: number) {
        texts.push(...img.texts);
        for (const p of img.plates) plates.push({ ...p, x: p.x + x, y: p.y + y });
      },
      strokeRect: none, beginPath: none, moveTo: none, lineTo: none, closePath: none, fill: none, stroke: none,
    };
    const ctx = g as unknown as CanvasRenderingContext2D;
    return { texts, plates, ctx, getContext: () => ctx };
  };
  const host: PlateHost = { families: null, gangs: null, relations: null, senses: null, covered: () => 0, shiftOf: () => ({ dx: 0, dy: 0 }) };
  const view: View = { left: -300, top: -200, scale: 2, width: 1200, height: 800 };
  const frame = (P: NamePlates, list: Character[], player: Character, hover: [number, number] | null = null) => {
    const k = canvas();
    P.draw(k.ctx, view, list, 1, 1, 0, false, player, hover?.[0] ?? null, hover?.[1] ?? null);
    return k;
  };

  test('в толпе таблички не налезают друг на друга; своя видна всегда, над головой', () => {
    const me = man('cp', CP_UNIT.pcu1, undefined, 0, 0, true);
    const list = [me];
    for (let i = 0; i < 80; i++) list.push(man(i % 3 ? 'citizen' : 'cp', 1, undefined, Math.cos(i * 2.4) * (20 + i * 2), Math.sin(i * 2.4) * (20 + i * 2)));
    // Соседи говорят — и всё равно не заслоняют табличку игрока.
    for (const c of list.slice(1, 6)) c.speech = { text: 'Смена когда?', until: 99, kind: 'say' };
    const { plates, texts } = frame(new NamePlates(host), list, me);
    expect(texts).toContain(me.name);
    expect(plates.length).toBeGreaterThan(8);
    for (let i = 0; i < plates.length; i++) {
      for (let j = i + 1; j < plates.length; j++) {
        const [a, b] = [plates[i], plates[j]];
        expect(a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y).toBe(false);
      }
    }
    // Своя рисуется последней (поверх) и стоит выше середины тела.
    const own = plates[plates.length - 1];
    expect(own.y + own.h).toBeLessThan(400);
  });

  test('вдали у стражника — звание без позывного, прохожий не подписан; под курсором — всё', () => {
    setPlateMode('all');
    const me = man('cp', CP_UNIT.pcu1, undefined, 0, 0, true);
    const guard = man('cp', CP_UNIT.ofc, undefined, 240, 0);
    const passer = man('citizen', 0, undefined, -200, 0);
    const far = frame(new NamePlates(host), [me, guard, passer], me).texts;
    expect(far).toContain('Офицер');
    expect(far).not.toContain(guard.name);
    expect(far).not.toContain(passer.name);
    const at = (c: Character): [number, number] => [(c.x + 300) * 2, (c.y + 200) * 2];
    expect(frame(new NamePlates(host), [me, guard, passer], me, at(passer)).texts).toContain(passer.name);
    expect(frame(new NamePlates(host), [me, guard, passer], me, at(guard)).texts).toEqual(expect.arrayContaining([guard.name, 'Офицер · Патрульная служба']));
  });

  test('настройка: «под курсором» оставляет только важных, «кратко» — вдали одни значки', () => {
    const me = man('cp', CP_UNIT.pcu1, undefined, 0, 0, true);
    const guard = man('cp', CP_UNIT.ofc, undefined, 120, 0);
    setPlateMode('hover');
    expect(frame(new NamePlates(host), [me, guard], me).plates).toHaveLength(1);
    setPlateMode('brief');
    const k = frame(new NamePlates(host), [me, guard], me);
    expect(k.plates).toHaveLength(2);
    expect(k.texts).not.toContain('Офицер');
    setPlateMode('all');
    expect(frame(new NamePlates(host), [me, guard], me).texts).toEqual(expect.arrayContaining([guard.name, 'Офицер']));
  });
});
