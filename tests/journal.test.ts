import { describe, expect, test } from 'vitest';
import { about, journalShown } from '../src/core/journal';
import { HUD } from '../src/config/hud';
import { createCharacter } from '../src/entities/factory';
import { makeSim } from './simHarness';

/** Журнал игрока: своё — всегда, чужое — только рядом, эфир — у кого рация (core/journal.ts). */
describe('журнал: что видит игрок', () => {
  const sim = makeSim(12345);
  const make = (f: 'citizen' | 'cp' | 'rebel', x = 1000, player = false) => createCharacter(sim.entities, sim.ctx.rng, f, x, 1000, player);
  const me = make('citizen', 1000, true);
  const near = make('citizen', 1000 + HUD.log.near - 20);
  const far = make('citizen', 1000 + HUD.log.near + 200);

  test('задержание рядом видно, на другом конце города — нет, своё — всегда', () => {
    expect(journalShown({ kind: 'law', ...about(near) }, me)).toBe(true);
    expect(journalShown({ kind: 'law', ...about(far) }, me)).toBe(false);
    expect(journalShown({ kind: 'law', ...about(far, me) }, me)).toBe(true);
  });

  test('эфир: горожанину — нет, стражнику и повстанцу — да; подсказки и объявления — всем', () => {
    expect(journalShown({ kind: 'radio' }, me)).toBe(false);
    expect(journalShown({ kind: 'radio', you: true }, me)).toBe(true);
    expect(journalShown({ kind: 'radio' }, make('cp'))).toBe(true);
    expect(journalShown({ kind: 'radio' }, make('rebel'))).toBe(true);
    expect(journalShown({ kind: 'system' }, me)).toBe(true);
    expect(journalShown({ kind: 'world' }, me)).toBe(true);
  });

  test('без игрока («отряд на отряд») — всё', () => {
    expect(journalShown({ kind: 'law', ...about(far) }, null)).toBe(true);
  });
});
