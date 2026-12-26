/** Описание системы — docs/rendering.md («Трассировка лучей»). */
import type { View } from '../../core/Camera';
import { RAYS } from '../../config/rays';
import { LIGHTING, type Rgb } from '../../config/lighting';
import { cloudNoise } from '../noise';
import { Program, Target, texture } from './gl';
import {
  BLUR_FS, BOARD_FS, BOARD_VS, BOUNCE_FS, BRIGHT_FS, DECKS, FLAME_FS, FLAME_VS, FULL_VS, LIGHT_FS, LIGHT_VS, LIT_FS, MIRROR_FS,
  SHADE_FS, SHADE_VS, SMOOTH_FS, SPARK_FS, SPARK_VS, SURFACE_FS,
} from './shaders';
import { BOARD, type SurfaceMap, type TileBox } from './surface';

/** Строка источника в карте источников: 4 точки описания и люди рядом (по 4 числа). */
export const LIGHT_ROW = (4 + RAYS.maxPawns) * 4;
const DECK_AT = Array.from({ length: DECKS }, (_, i) => `uDeck[${i}]`);
const NO_DECK = [0, 0, 0, 0] as const;
/** Тень на землю: x, низ, полуширина, рост, пятно у ног, вид (0 — человек, 1 — столб, 2 — дерево). */
export const SHADE = 6;

/** Кадр для лучей: источники, люди, пламя, частицы (RayScene заполняет, трассировщик читает). */
export interface RayFrame {
  lights: Float32Array;
  lightCount: number;
  /** Люди и столбы (BOARD чисел на каждого), с севера на юг. */
  boards: Float32Array;
  boardCount: number;
  /** Тени (SHADE чисел): x, низ, полуширина, рост (0 — без солнца), пятно у ног, вид — человек, столб, дерево. */
  shades: Float32Array;
  shadeCount: number;
  /** Палубы барж, px мира: x0, y0, x1, y1 — на них воды нет, хоть груз и синий. */
  decks: readonly (readonly [number, number, number, number])[];
  /** Пламя: x, низ, ширина, высота, случайность, сила. */
  flames: Float32Array;
  flameCount: number;
  /** Частицы: x, y, размер, ореол, цвет (3), сила. */
  sparks: Float32Array;
  sparkCount: number;
  ambient: Rgb;
  /** Солнце: сдвиг тени на этаж, px мира; цвет и сила тени. null — ночь, подземелье. */
  sun: { dx: number; dy: number; tint: Rgb; alpha: number } | null;
  /** Откуда светит небо (солнце, луна) — для рельефа: x, y и сила. */
  sky: readonly [number, number, number];
  clouds: number;
  grade: number;
  saturate: number;
  vignette: number;
  haze: number;
  /** Густота тумана 0..1. */
  mist: number;
  /** Насколько темно 0..1. */
  dark: number;
  wet: number;
  rain: number;
  glow: boolean;
  /** Сила зерна плёнки (0 — нет). */
  grain: number;
  /** Игровое время, с. */
  time: number;
}

/**
 * Трассировка лучей на видеокарте (WebGL2). Кадр — в два захода: lit — нарисованная сцена получает свет (лучи от
 * источников, солнце, небо и отражённый свет, рельеф), finish — когда поверх нарисованы окна, огонь и пули: отражения на
 * мокром, свечение, пламя и частицы. Если между заходами на холсте рисовать нечего (keep), кадр остаётся на видеокарте:
 * холст получает его один раз, готовым. Карты света стоят на сетке мира — при ходьбе не мерцают.
 */
export class RayTracer {
  /** Встроенная видеокарта: обмен холста с WebGL ей не по силам — лучи сами не включаются. */
  readonly weak: boolean;
  /** Программы собраны (в фоне при запуске), можно рисовать. */
  ready = false;
  /** Сломалось (контекст потерян, программа не собралась) — дальше прежний свет. */
  failed: string | null = null;
  private readonly canvas: HTMLCanvasElement;
  private readonly status: number | null;
  private programs: Record<string, Program> = {};
  private tiles: WebGLTexture;
  private lightRows: WebGLTexture;
  private scene: WebGLTexture;
  private clouds: WebGLTexture;
  private readonly surf: Target;
  private readonly shade: Target;
  private readonly raw: Target;
  private readonly light: Target;
  private readonly bounce: [Target, Target];
  private readonly glow: [Target, Target][];
  /** Освещённый кадр, который ждёт второго захода, не побывав на холсте. */
  private readonly kept: Target;
  private keeps = false;
  /** Сдвиг зерна: меняется раз в пару кадров. */
  private readonly speck = [0, 0];
  private readonly vao: WebGLVertexArrayObject;
  private readonly boardVao: WebGLVertexArrayObject;
  private readonly boardBuf: WebGLBuffer;
  private readonly shadeVao: WebGLVertexArrayObject;
  private readonly shadeBuf: WebGLBuffer;
  private readonly flameVao: WebGLVertexArrayObject;
  private readonly flameBuf: WebGLBuffer;
  private readonly sparkVao: WebGLVertexArrayObject;
  private readonly sparkBuf: WebGLBuffer;
  private map: { w: number; h: number } | null = null;
  private frame = 0;
  private flip = 0;
  /** Начало карт света (px мира) в этом и прошлом кадре. */
  private ox = 0;
  private oy = 0;
  private wasX = NaN;
  private wasY = NaN;

  /** null — нет WebGL2 или точных холстов. */
  static create(tileSize: number): RayTracer | null {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    if (!gl || !gl.getExtension('EXT_color_buffer_float') || !gl.getExtension('OES_texture_float_linear')) return null;
    return new RayTracer(canvas, gl, tileSize);
  }

  private constructor(canvas: HTMLCanvasElement, private readonly gl: WebGL2RenderingContext, tileSize: number) {
    this.canvas = canvas;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    this.weak = RAYS.weak.test(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
    this.status = gl.getExtension('KHR_parallel_shader_compile')?.COMPLETION_STATUS_KHR ?? null;
    canvas.addEventListener('webglcontextlost', () => (this.failed = 'видеокарта сбросила контекст'));
    const add = (name: string, vs: string, fs: string) => (this.programs[name] = new Program(gl, name, vs, fs));
    add('surface', FULL_VS, SURFACE_FS(tileSize));
    add('board', BOARD_VS, BOARD_FS);
    add('shade', SHADE_VS, SHADE_FS);
    add('light', LIGHT_VS, LIGHT_FS(tileSize));
    add('smooth', FULL_VS, SMOOTH_FS);
    add('bounce', FULL_VS, BOUNCE_FS(tileSize));
    add('lit', FULL_VS, LIT_FS(tileSize));
    add('bright', FULL_VS, BRIGHT_FS);
    add('blur', FULL_VS, BLUR_FS);
    add('mirror', FULL_VS, MIRROR_FS(tileSize));
    add('flame', FLAME_VS, FLAME_FS);
    add('spark', SPARK_VS, SPARK_FS);
    this.tiles = texture(gl, false);
    this.scene = texture(gl, true);
    this.lightRows = texture(gl, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, LIGHT_ROW / 4, RAYS.maxLights, 0, gl.RGBA, gl.FLOAT, null);
    this.clouds = this.cloudTexture();
    this.surf = new Target(gl, 1, false);
    this.shade = new Target(gl, 1, true);
    this.raw = new Target(gl, 2, false);
    this.light = new Target(gl, 2, true);
    this.bounce = [new Target(gl, 1, true), new Target(gl, 1, true)];
    this.glow = RAYS.bloom.levels.map(() => [new Target(gl, 1, true, true), new Target(gl, 1, true, true)]);
    this.kept = new Target(gl, 1, true, true);
    this.vao = gl.createVertexArray()!;
    [this.boardVao, this.boardBuf] = this.instances([3, 3]);
    [this.shadeVao, this.shadeBuf] = this.instances([3, 3]);
    [this.flameVao, this.flameBuf] = this.instances([4, 2]);
    [this.sparkVao, this.sparkBuf] = this.instances([4, 4]);
    if (!this.weak) this.warm();
  }

  /**
   * По-настоящему драйвер собирает программу, когда она впервые рисует на холст такого вида, — до сотни мс на каждую, и
   * всё это ждал бы первый кадр игры. Здесь каждая рисует клочок 8 × 8 сразу при запуске: пока главный поток строит
   * город, видеокарта справляется сама. Спрашивать её при этом ни о чём нельзя — ответа пришлось бы ждать.
   */
  private warm(): void {
    const gl = this.gl;
    const draw = (name: string, to: Target | null, vao = this.vao, buf: WebGLBuffer | null = null): void => {
      if (to) {
        to.size(8, 8);
        to.bind();
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, 8, 8);
      }
      gl.bindTexture(gl.TEXTURE_2D, this.clouds);
      this.programs[name].use();
      if (buf) this.quads(vao, buf, new Float32Array(8), 1, 8);
      else {
        gl.bindVertexArray(vao);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    };
    gl.activeTexture(gl.TEXTURE0);
    draw('surface', this.surf);
    draw('board', this.surf, this.boardVao, this.boardBuf);
    draw('shade', this.shade, this.shadeVao, this.shadeBuf);
    draw('light', this.raw);
    draw('smooth', this.light);
    draw('bounce', this.bounce[0]);
    draw('lit', this.kept);
    draw('lit', null);
    draw('bright', this.glow[0][0]);
    draw('blur', this.glow[0][1]);
    draw('mirror', null);
    draw('flame', null, this.flameVao, this.flameBuf);
    draw('spark', null, this.sparkVao, this.sparkBuf);
    gl.bindVertexArray(null);
    gl.flush();
  }

  /** Описание экземпляров: подряд идущие группы чисел (sizes) — атрибуты 0, 1… */
  private instances(sizes: readonly number[]): [WebGLVertexArrayObject, WebGLBuffer] {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    const buf = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    const stride = sizes.reduce((a, b) => a + b, 0) * 4;
    let off = 0;
    sizes.forEach((n, i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride, off);
      gl.vertexAttribDivisor(i, 1);
      off += n * 4;
    });
    gl.bindVertexArray(null);
    return [vao, buf];
  }

  /** Облака (r — плотность, как в Lighting) и ровный шум для луж (g). */
  private cloudTexture(): WebGLTexture {
    const gl = this.gl;
    const C = LIGHTING.clouds;
    const n = C.texture;
    const noise = cloudNoise(n, C.octaves, C.seed);
    const px = new Uint8Array(n * n * 4);
    for (let i = 0; i < noise.length; i++) {
      const t = Math.max(0, Math.min(1, (noise[i] - 0.42) / 0.3));
      px[i * 4] = Math.round(255 * t * t * (3 - 2 * t));
      px[i * 4 + 1] = Math.round(255 * noise[i]);
      px[i * 4 + 3] = 255;
    }
    const t = texture(gl, true, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return t;
  }

  /** Собрались ли программы: спрашивает без ожидания; ошибка — failed. */
  poll(): boolean {
    if (this.ready) return !this.failed;
    if (this.failed) return false;
    const all = Object.values(this.programs);
    if (!all.every((p) => p.done(this.status))) return false;
    for (const p of all) {
      const e = p.error();
      if (e) {
        this.failed = e;
        console.error(`Трассировка лучей: ${e}`);
        return false;
      }
    }
    this.ready = true;
    return true;
  }

  /** Новый город: карта поверхностей целиком. */
  setMap(s: SurfaceMap, w: number, h: number): void {
    const gl = this.gl;
    this.map = { w, h };
    gl.bindTexture(gl.TEXTURE_2D, this.tiles);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, s.data);
    this.wasX = NaN;
  }

  /** Рамка тайлов сменилась. */
  updateMap(s: SurfaceMap, b: TileBox): void {
    if (!this.map || b.x1 < b.x0 || b.y1 < b.y0) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tiles);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, this.map.w);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, b.x0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, b.y0);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, b.x0, b.y0, b.x1 - b.x0 + 1, b.y1 - b.y0 + 1, gl.RGBA, gl.UNSIGNED_BYTE, s.data);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
  }

  private upload(from: HTMLCanvasElement): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.scene);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, from);
  }

  /** Программа name на весь холст to. */
  private full(name: string): Program {
    const p = this.programs[name];
    p.use();
    this.gl.bindVertexArray(this.vao);
    return p;
  }

  private city(p: Program): void {
    p.tex('uTiles', 7, this.tiles);
    p.i('uMap', this.map!.w, this.map!.h);
  }

  /** Холст на экран видеокарты: весь кадр. */
  private screen(v: View): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, v.width, v.height);
  }

  /** Зерно — в последнем заходе кадра. */
  private grain(p: Program, a: number): void {
    if (a > 0 && (this.frame & 1) === 0) {
      this.speck[0] = Math.floor(Math.random() * 997);
      this.speck[1] = Math.floor(Math.random() * 991);
    }
    p.f('uGrain', this.speck[0], this.speck[1], a);
  }

  /**
   * Первый заход: на ctx — сцена без света, станет — со светом. keep — между заходами на холсте ничего не нарисуют:
   * освещённый кадр остаётся на видеокарте до второго; last — второго захода не будет.
   */
  lit(ctx: CanvasRenderingContext2D, v: View, F: RayFrame, keep: boolean, last: boolean): void {
    const gl = this.gl;
    if (this.canvas.width !== v.width || this.canvas.height !== v.height) {
      this.canvas.width = v.width;
      this.canvas.height = v.height;
    }
    this.upload(ctx.canvas);
    // Карты света — на сетке мира (общей для точек обеих карт), с запасом по краям.
    const step = Math.max(RAYS.texel, RAYS.bounceTexel);
    this.ox = (Math.floor(v.left / step) - 2) * step;
    this.oy = (Math.floor(v.top / step) - 2) * step;
    const ww = v.width / v.scale + step * 5;
    const wh = v.height / v.scale + step * 5;
    const w = Math.ceil(ww / RAYS.texel);
    const h = Math.ceil(wh / RAYS.texel);
    this.surf.size(w, h);
    this.shade.size(w, h);
    this.raw.size(w, h);
    this.light.size(w, h);
    this.frame++;
    gl.disable(gl.BLEND);

    // 1. Что где стоит, и солнце.
    this.surf.bind();
    let p = this.full('surface');
    this.city(p);
    p.f('uOrigin', this.ox, this.oy);
    p.f('uSun', F.sun?.dx ?? 0, F.sun?.dy ?? 0, F.sun?.alpha ?? 0);
    p.tex('uScene', 0, this.scene);
    p.f('uView', v.left, v.top, v.scale, v.height);
    p.f('uOut', v.width, v.height);
    for (let i = 0; i < DECKS; i++) p.f(DECK_AT[i], ...(F.decks[i] ?? NO_DECK));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (F.boardCount) {
      p = this.programs.board;
      p.use();
      p.f('uOrigin', this.ox, this.oy);
      p.f('uSize', w, h);
      this.quads(this.boardVao, this.boardBuf, F.boards, F.boardCount, BOARD);
    }

    // Тени людей, столбов и деревьев — на землю; перекрытия — наибольшим.
    const lean = RAYS.shade.reach / RAYS.storey;
    this.shade.bind(true);
    if (F.shadeCount) {
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.MAX);
      p = this.programs.shade;
      p.use();
      p.f('uOrigin', this.ox, this.oy);
      p.f('uSize', w, h);
      p.f('uSun', (F.sun?.dx ?? 0) * lean, (F.sun?.dy ?? 0) * lean);
      this.quads(this.shadeVao, this.shadeBuf, F.shades, F.shadeCount, SHADE);
      gl.blendEquation(gl.FUNC_ADD);
      gl.disable(gl.BLEND);
    }

    // 2. Прямой свет: каждый источник — своим прямоугольником, сложением.
    this.raw.bind(true);
    if (F.lightCount) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.lightRows);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, LIGHT_ROW / 4, F.lightCount, gl.RGBA, gl.FLOAT, F.lights);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      p = this.full('light');
      this.city(p);
      p.tex('uLights', 1, this.lightRows);
      p.tex('uSurf', 2, this.surf.tex[0]);
      p.f('uOrigin', this.ox, this.oy);
      p.f('uSize', w, h);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, F.lightCount);
      gl.disable(gl.BLEND);
    }
    this.light.bind();
    p = this.full('smooth');
    p.tex('uLight', 1, this.raw.tex[0]);
    p.tex('uDir', 2, this.raw.tex[1]);
    p.tex('uSurf', 3, this.surf.tex[0]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 3. Небо и отражённый свет: копится, прошлый кадр сдвигается на целые точки.
    const past = this.bounce[this.flip];
    this.flip ^= 1;
    const now = this.bounce[this.flip];
    const bt = RAYS.bounceTexel;
    const pw = past.w;
    const ph = past.h;
    now.size(Math.ceil(ww / bt), Math.ceil(wh / bt));
    now.bind();
    p = this.full('bounce');
    this.city(p);
    p.tex('uLight', 1, this.light.tex[0]);
    p.tex('uPast', 2, past.tex[0]);
    p.f('uOrigin', this.ox, this.oy);
    p.f('uLightSize', w, h);
    p.i('uShift', Math.round((this.ox - (this.wasX || 0)) / bt), Math.round((this.oy - (this.wasY || 0)) / bt));
    p.i('uPastSize', pw, ph);
    p.f('uFrame', this.frame % 1024);
    p.f('uKeep', Number.isNaN(this.wasX) || !pw ? 0 : RAYS.bounce.keep);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.wasX = this.ox;
    this.wasY = this.oy;

    // 4. Всё вместе — на сцену.
    this.keeps = keep;
    if (keep) {
      this.kept.size(v.width, v.height);
      this.kept.bind();
    } else this.screen(v);
    p = this.full('lit');
    this.city(p);
    p.tex('uScene', 0, this.scene);
    p.tex('uLight', 1, this.light.tex[0]);
    p.tex('uDir', 2, this.light.tex[1]);
    p.tex('uSurf', 3, this.surf.tex[0]);
    p.tex('uBounce', 4, now.tex[0]);
    p.tex('uClouds', 5, this.clouds);
    p.tex('uShade', 6, this.shade.tex[0]);
    p.f('uSun', (F.sun?.dx ?? 0) * lean, (F.sun?.dy ?? 0) * lean);
    p.f('uView', v.left, v.top, v.scale, keep ? 0 : v.height);
    const R = RAYS.rain;
    p.f('uRain', F.rain, (F.time / R.splash.life) % 4096, F.wet, F.time % 1000);
    p.f('uFall', ...(R.layers.map((l) => (F.time * l.speed) % (l.cell[1] * 64)) as [number, number, number]));
    this.grain(p, last ? F.grain : 0);
    p.f('uOut', v.width, v.height);
    p.f('uOrigin', this.ox, this.oy);
    p.f('uAmbient', F.ambient[0] / 255, F.ambient[1] / 255, F.ambient[2] / 255);
    const t = F.sun?.tint ?? [0, 0, 0];
    // Тень — множителем: цвет неба (LIGHTING.sun), не чернее shade.
    const sh = RAYS.sun.shade;
    p.f('uSunColor', sh + (t[0] / 255) * 0.9, sh + (t[1] / 255) * 0.9, sh + (t[2] / 255) * 0.9);
    p.f('uSunPower', F.sun ? F.sun.alpha : 0);
    p.f('uSkyDir', F.sky[0], F.sky[1], F.sky[2]);
    const C = LIGHTING.clouds;
    p.f('uCloud', F.time * C.speed[0], F.time * C.speed[1], C.size, F.clouds);
    p.f('uGrade', 1, 226 / 255, 186 / 255);
    p.f('uMood', F.grade, F.saturate, F.vignette, F.haze);
    p.f('uFog', Math.min(1, F.mist));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!keep) this.paste(ctx, v);
  }

  /** Второй заход: на ctx — кадр с окнами, огнём и пулями; станет — с отражениями, свечением, пламенем и частицами. */
  finish(ctx: CanvasRenderingContext2D, v: View, F: RayFrame): void {
    const gl = this.gl;
    if (!this.keeps) this.upload(ctx.canvas);
    const scene = this.keeps ? this.kept.tex[0] : this.scene;
    gl.disable(gl.BLEND);
    const B = RAYS.bloom;
    if (F.glow) {
      let from = scene;
      let w = Math.ceil(v.width / 4);
      let h = Math.ceil(v.height / 4);
      this.glow.forEach(([a, b], i) => {
        a.size(w, h);
        b.size(w, h);
        a.bind();
        let p: Program;
        if (i === 0) {
          p = this.full('bright');
          p.f('uCut', Math.min(B.day, B.day + (B.night - B.day) * Math.min(1, F.dark / 0.5) + B.mist * Math.min(1, F.mist)));
          p.f('uTexel', 1 / w, 1 / h);
        } else {
          p = this.full('blur');
          p.f('uTexel', 1 / w, 1 / h);
          p.f('uStep', 0.6 / w, 0.6 / h);
        }
        p.tex('uFrom', 0, from);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        for (const [src, dst, sx, sy] of [[a, b, 1 / w, 0], [b, a, 0, 1 / h]] as const) {
          dst.bind();
          p = this.full('blur');
          p.tex('uFrom', 0, src.tex[0]);
          p.f('uTexel', 1 / w, 1 / h);
          p.f('uStep', sx, sy);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        from = a.tex[0];
        w = Math.max(1, Math.ceil(w / 2.5));
        h = Math.max(1, Math.ceil(h / 2.5));
      });
    }
    this.screen(v);
    let p = this.full('mirror');
    this.city(p);
    p.tex('uScene', 0, scene);
    this.grain(p, F.grain);
    p.tex('uSurf', 1, this.surf.tex[0]);
    p.tex('uClouds', 2, this.clouds);
    this.glow.forEach(([a], i) => p.tex(`uGlow${i}`, 3 + i, a.tex[0]));
    p.f('uView', v.left, v.top, v.scale, v.height);
    p.f('uOut', v.width, v.height);
    p.f('uOrigin', this.ox, this.oy);
    const M = RAYS.mirror;
    const day = Math.max(0, 1 - F.dark / 0.55);
    const sky = [0, 1, 2].map((k) => ((M.skyNight[k] + (M.skyDay[k] - M.skyNight[k]) * day) / 255) * (day > 0 ? 1 - M.skyTint * (1 - F.ambient[k] / 255) : 1));
    // В тучи небо в воде серое.
    const gray = (sky[0] + sky[1] + sky[2]) / 3;
    const dull = Math.min(0.6, F.saturate * 3);
    p.f('uSky', sky[0] + (gray - sky[0]) * dull, sky[1] + (gray - sky[1]) * dull, sky[2] + (gray - sky[2]) * dull);
    p.f('uWeather', F.wet, F.rain, F.time % 4096, F.glow ? B.gain : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // Пламя и частицы — поверх, со своим свечением (предумноженная прозрачность: 0 — чистое сложение).
    if (F.flameCount || F.sparkCount) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      for (const [name, vao, buf, data, n, size] of [
        ['flame', this.flameVao, this.flameBuf, F.flames, F.flameCount, 6],
        ['spark', this.sparkVao, this.sparkBuf, F.sparks, F.sparkCount, 8],
      ] as const) {
        if (!n) continue;
        p = this.programs[name];
        p.use();
        p.f('uView', v.left, v.top, v.scale, v.height);
        p.f('uOut', v.width, v.height);
        p.f('uTime', F.time % 512);
        this.quads(vao, buf, data, n, size);
      }
      gl.disable(gl.BLEND);
    }
    this.paste(ctx, v);
  }

  private quads(vao: WebGLVertexArrayObject, buf: WebGLBuffer, data: Float32Array, n: number, size: number): void {
    const gl = this.gl;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW, 0, n * size);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
  }

  private paste(ctx: CanvasRenderingContext2D, v: View): void {
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.canvas, 0, 0, v.width, v.height);
  }

  /** Код ошибки WebGL (отладка, проверки). */
  glError(): number {
    return this.gl.getError();
  }
}
