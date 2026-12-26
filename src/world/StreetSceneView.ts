/** Описание — docs/street-scenes.md («Вещи и звуки»). */
import type { StreetScenes } from '../systems/StreetScenes';
import type { SceneProp, ScenePropKind } from '../systems/scenePlaces';
import type { View } from '../core/Camera';
import type { Shown } from './CordonView';
import { PIXEL } from '../config/pixelPawns';
import { SCENE_LOOK } from '../config/streetScenes';
import { blit } from './streetSprites';
import { sceneSprite } from './sceneSprites';
import { drawSpeech } from '../entities/NamePlates';
import { SCENES } from '../config/streetScenes';
import { STREET_LINES } from '../config/streetTalk';
import { Rng } from '../core/rng';

/** Лежит на мостовой: под ногами у всех; остальное стоит — рисуется между людьми по глубине. */
const FLAT: ReadonlySet<ScenePropKind> = new Set(['butts', 'puddle', 'husk', 'hat', 'manhole', 'snack', 'paper']);

/** Вещи уличных сценок: ящики, стол для домино, бутылки, товар, окурки — и что осталось, когда компания разошлась. */
export class StreetSceneView {
  /** Стоячие вещи: на каждую — одна запись на всю её жизнь, без мусора каждый кадр. */
  private readonly shown = new WeakMap<SceneProp, Shown>();

  /** Кто кричит из окна сейчас; когда следующий; какие строки уже звучали. */
  private voice: { x: number; y: number; text: string; until: number } | null = null;
  private nextVoice = 0;
  private readonly heard: number[] = [];
  private readonly rng: Rng;
  private readonly spots: { x: number; y: number }[] = [];

  /** seed — своя случайность голосов (игра даёт новую при каждом входе: иначе после загрузки кричат одно и то же). */
  constructor(seed = 0x51de) {
    this.rng = new Rng(seed);
  }

  /**
   * Голоса из окон: раз в SCENES.window.every с из горящего окна в кадре кто-то зовёт домой, ругается на шум или друг с другом.
   * Компания под окном может ответить (StreetScenes.shouted). windows — горящие окна кадра.
   */
  drawVoices(ctx: CanvasRenderingContext2D, v: View, S: StreetScenes, windows: (out: { x: number; y: number }[]) => void, now: number, dpr: number): void {
    const W = SCENES.window;
    if (now >= this.nextVoice || this.nextVoice > now + W.every[1]) {
      const first = this.nextVoice === 0;
      this.nextVoice = now + this.rng.range(W.every[0], W.every[1]) * (first ? 0.4 : 1);
      if (!first && S.enabled && S.mood(v.left + v.width / v.scale / 2, v.top + v.height / v.scale / 2) > 0.4) {
        windows(this.spots);
        const { left, top } = v;
        const right = left + v.width / v.scale;
        const low = top + v.height / v.scale;
        const w = right - left;
        const h = low - top;
        const { low: L, high: H } = W.hud;
        const l = this.spots.filter((p) => p.x > left + W.edge && p.x < right - W.edge && p.y > top + W.edge && p.y < low - W.edge * 0.4
          && !(p.x < left + w * L[0] && p.y > low - h * L[1]) && !(p.x > right - w * H[0] && p.y < top + h * H[1]));
        if (l.length) {
          const p = this.rng.pick(l);
          const n = STREET_LINES.window.length;
          let k = this.rng.int(0, n - 1);
          for (let t = 0; t < 12 && this.heard.includes(k); t++) k = (k + 1) % n;
          this.heard.push(k);
          if (this.heard.length > n * 0.7) this.heard.shift();
          const text = STREET_LINES.window[k];
          this.voice = { x: p.x, y: p.y, text, until: now + Math.min(W.time[1], W.time[0] + text.length * 0.045) };
          S.shouted(p);
        }
      }
    }
    const q = this.voice;
    if (!q) return;
    if (now > q.until || q.until - now > 20) this.voice = null;
    else drawSpeech(ctx, q.text, (q.x - v.left) * v.scale, (q.y - 2 - v.top) * v.scale, dpr);
  }

  /** Плоские вещи — по земле, до людей. */
  drawGround(ctx: CanvasRenderingContext2D, v: View, S: StreetScenes, now: number): void {
    for (const s of S.scenes) for (const p of s.props) if (FLAT.has(p.kind)) this.put(ctx, v, p);
    for (const p of S.litter) {
      const left = p.until - now;
      if (!FLAT.has(p.kind) || left <= 0) continue;
      const k = left / SCENE_LOOK.fade;
      if (k < 1) ctx.globalAlpha = k;
      this.put(ctx, v, p);
      ctx.globalAlpha = 1;
    }
  }

  /** Стоячие вещи в кадре — в общий список (его потом сортируют по глубине вместе с оцеплениями). */
  collect(v: View, S: StreetScenes, list: Shown[]): void {
    const n = list.length;
    for (const s of S.scenes) for (const p of s.props) this.add(v, p, list);
    for (const p of S.litter) this.add(v, p, list);
    if (list.length > n) list.sort((a, b) => a.y - b.y);
  }

  private add(v: View, p: SceneProp, list: Shown[]): void {
    if (FLAT.has(p.kind) || !this.inView(v, p)) return;
    let q = this.shown.get(p);
    if (!q) {
      const o: Shown = { x: p.x, y: p.y + PIXEL.footY - (p.kind === 'crate' ? SCENE_LOOK.seatBack : 0), draw: (ctx, w) => this.put(ctx, w, p) };
      this.shown.set(p, (q = o));
    }
    list.push(q);
  }

  private inView(v: View, p: SceneProp): boolean {
    const x = (p.x - v.left) * v.scale;
    const y = (p.y - v.top) * v.scale;
    const M = 40 * v.scale;
    return x > -M && y > -M && x < v.width + M && y < v.height + M;
  }

  private put(ctx: CanvasRenderingContext2D, v: View, p: SceneProp): void {
    if (!this.inView(v, p)) return;
    const S = sceneSprite(p.kind, p.seed);
    const s = v.scale;
    const y = p.y + PIXEL.footY - (p.kind === 'crate' ? SCENE_LOOK.seatBack : 0);
    blit(ctx, S.img, (p.x - S.cx - v.left) * s, (y - S.cy - v.top) * s, s);
  }
}
