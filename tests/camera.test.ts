import { describe, expect, test } from 'vitest';
import { CAMERA } from '../src/config/camera';
import { Camera } from '../src/core/Camera';
import { IMPACT } from '../src/config/impact';

const bounds = { x: -5000, y: -5000, w: 10000, h: 10000 };
const STEP = CAMERA.wheelStep;

function camera(w = 1920, h = 1080): Camera {
  const cam = new Camera();
  cam.resize(w, h, 1);
  cam.snapTo(0, 0);
  return cam;
}

test('игрока ранили: вид рывком ближе и плывёт, потом отпускает; вблизи — не ближе предела', () => {
  const S = IMPACT.shock.screen;
  const run = (cam: Camera, secs: number, shock: number) => {
    for (let i = 0; i < secs * 60; i++) cam.follow(500, 500, 500, 500, 1 / 60, { x: 0, y: 0, w: 4000, h: 4000 }, false, 0, 0, shock);
  };
  const cam = camera();
  run(cam, 1, 0);
  const calm = cam.zoom;
  const x = cam.x;
  run(cam, 0.25, 1);
  expect(cam.zoom / calm).toBeGreaterThan(1 + (S.zoom - 1) * 0.9);
  run(cam, 0.5, 1);
  expect(Math.abs(cam.x - x)).toBeGreaterThan(0.5);
  run(cam, 5, 0);
  expect(cam.zoom / calm).toBeCloseTo(1, 1);
  const near = camera();
  near.setZoom(3);
  run(near, 1, 0);
  const z = near.zoom;
  run(near, 1, 1);
  expect(near.zoom / z).toBeLessThan(S.zoomMax / 3 + 0.01);
});

describe('масштаб камеры', () => {
  test('масштабы — от дальнего к ближнему, у каждого название, начальный — из их числа', () => {
    expect([...CAMERA.zoomLevels]).toEqual([...CAMERA.zoomLevels].sort((a, b) => a - b));
    expect(CAMERA.zoomNames.length).toBe(CAMERA.zoomLevels.length);
    expect(CAMERA.zoomLevels).toContain(CAMERA.zoomStart);
  });

  test('колесо вверх — ближе, вниз — дальше; на краях упирается, а не идёт по кругу', () => {
    const cam = camera();
    const start = cam.zoomLevel;
    expect(cam.wheelZoom(-100)).toBe(true);
    expect(cam.zoomLevel).toBe(start + 1);
    expect(cam.wheelZoom(100)).toBe(true);
    expect(cam.zoomLevel).toBe(start);
    for (let i = 0; i < 20; i++) cam.wheelZoom(-100);
    expect(cam.zoomLevel).toBe(CAMERA.zoomLevels.length - 1);
    expect(cam.wheelZoom(-100)).toBe(false);
    for (let i = 0; i < 20; i++) cam.wheelZoom(100);
    expect(cam.zoomLevel).toBe(0);
  });

  test('тачпад: мелкая прокрутка копится до шага, обратная — начинает заново', () => {
    const cam = camera();
    const start = cam.zoomLevel;
    expect(cam.wheelZoom(-STEP * 0.6)).toBe(false);
    expect(cam.wheelZoom(STEP * 0.6)).toBe(false);
    expect(cam.zoomLevel).toBe(start);
    expect(cam.wheelZoom(STEP * 0.6)).toBe(true);
    expect(cam.zoomLevel).toBe(start - 1);
  });

  test('V — по кругу через все масштабы', () => {
    const cam = camera();
    const seen = new Set(CAMERA.zoomLevels.map(() => cam.cycleZoom()));
    expect(seen.size).toBe(CAMERA.zoomLevels.length);
    expect(CAMERA.zoomLevels[cam.zoomLevel]).toBe(CAMERA.zoomStart);
  });

  test('запомненный масштаб ставится сразу; неизвестный — не меняет', () => {
    const cam = camera();
    const near = CAMERA.zoomLevels[CAMERA.zoomLevels.length - 1];
    cam.setZoom(near);
    expect(cam.viewHeight).toBeCloseTo(CAMERA.viewHeight / near, 6);
    cam.setZoom(99);
    cam.setZoom(Number.NaN);
    expect(CAMERA.zoomLevels[cam.zoomLevel]).toBe(near);
  });

  test('персонаж в кадре при любом масштабе, куда бы ни целился', () => {
    for (const k of CAMERA.zoomLevels) {
      for (const [sx, sy] of [[960, 0], [960, 1080], [0, 540], [1920, 1080]]) {
        const cam = camera();
        cam.setZoom(k);
        for (let t = 0; t < 240; t++) {
          const m = cam.screenToWorld(sx, sy);
          cam.follow(0, 0, m.x, m.y, 1 / 60, bounds, true);
        }
        const p = cam.worldToScreen(0, 0);
        expect(p.x).toBeGreaterThan(1920 * 0.1);
        expect(p.x).toBeLessThan(1920 * 0.9);
        expect(p.y).toBeGreaterThan(1080 * 0.1);
        expect(p.y).toBeLessThan(1080 * 0.9);
      }
    }
  });
});
