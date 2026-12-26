import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TITLE, type TitleActor } from '../src/config/title';
import { ITEMS, WEAPONS, type GearId } from '../src/config/items';
import { composeLayers, newFrame } from '../src/entities/pixel/pixelPawn';
import { gunStance } from '../src/entities/pixel/gunStance';
import { previewLook } from '../src/ui/menuArt';
import { mannequin } from '../src/ui/pawnFigure';
import { ridgeAt } from '../src/ui/title/ground';

describe('заставка главного меню', () => {
  const all: readonly TitleActor[] = [...TITLE.people, ...TITLE.guard];

  it('у каждого реплея есть ролик и кадр-заставка', () => {
    expect(TITLE.clips.length).toBeGreaterThanOrEqual(2);
    for (const c of TITLE.clips) for (const ext of ['webm', 'jpg']) expect(existsSync(`public/menu/${c}.${ext}`), `${c}.${ext}`).toBe(true);
  });

  it('слева — горожане и Сопротивление, справа — только ВС; одежда и стволы — из игры', () => {
    expect(TITLE.people.some((a) => a.rebel)).toBe(true);
    expect(TITLE.people.some((a) => a.wear || a.cwu)).toBe(true);
    expect(TITLE.people.every((a) => !a.cp)).toBe(true);
    expect(TITLE.guard.every((a) => a.cp)).toBe(true);
    for (const a of all) {
      for (const id of a.wear ?? []) expect(ITEMS[id as GearId]?.gear?.slot, id).toBeTruthy();
      if (a.gun) expect(WEAPONS[a.gun], a.gun).toBeTruthy();
    }
  });

  it('стреляют с обеих сторон и только те, кто целится', () => {
    for (const side of [TITLE.people, TITLE.guard]) expect(side.some((a) => a.shoots)).toBe(true);
    for (const a of all) if (a.shoots) expect(a.pose === 'aim' && !!a.gun).toBe(true);
  });

  it('завал сходит к середине кадра', () => {
    for (const side of ['people', 'guard'] as const) {
      let last = Infinity;
      for (let x = 0; x <= 600; x += 5) {
        const y = ridgeAt(side, x);
        expect(y).toBeLessThanOrEqual(last + 1e-9);
        last = y;
      }
      expect(last).toBeGreaterThan(0);
    }
  });

  it('кадр по слоям: руки на стволе, лицо открыто у командира и закрыто щитком у спецназа', () => {
    const f = newFrame();
    f.dir = 'S';
    f.turn = 1;
    f.legs = 'brace';
    f.gun = gunStance(mannequin('ak74', 0), 0, 'S', 1);
    const hero = composeLayers(previewLook('rebel', 0, 'rebel_leader', 9), f);
    expect(hero.gun && hero.grip && hero.fore).toBeTruthy();
    expect(hero.body.empty()).toBe(false);
    expect(hero.face?.eyes).toHaveLength(2);
    expect(hero.face?.mouth).toBeTruthy();
    expect(composeLayers(previewLook('cp', 5, null, 2), f).face).toBeNull();
  });
});
