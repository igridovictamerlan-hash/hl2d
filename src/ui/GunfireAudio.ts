import { hitKindAt, ironDoor, muffling, softGround, stepKindAt, surveyEcho, surveyPlace, type Place } from '../audio/acoustics';
import { GunEcho } from '../audio/GunEcho';
import { SoundBank } from '../audio/SoundBank';
import { AUDIO } from '../config/audio';
import { CHARACTER } from '../config/entities';
import { GUN_ALIAS, GUN_HANDLING, GUN_SOUND, ODD_GUNS } from '../config/gunsound';
import { IMPACT } from '../config/impact';
import { WEAPONS, type WeaponId } from '../config/items';
import { PIXEL } from '../config/pixelPawns';
import type { Character } from '../entities/Character';
import type { EntityManager } from '../entities/EntityManager';
import { isWalking } from '../entities/gait';
import { isLow } from '../entities/dash';
import type { CombatSystem, Fx, Shot } from '../systems/CombatSystem';
import type { DoorSystem } from '../systems/DoorSystem';
import type { GameMap } from '../world/GameMap';
import type { Tavern } from '../systems/Tavern';
import type { StreetScenes } from '../systems/StreetScenes';

const STORAGE_KEY = 'city17.muted';

/** Мир, каким его слышно: только чтение — звук на логику не влияет. */
export interface SoundWorld {
  readonly map: GameMap;
  readonly combat: CombatSystem;
  readonly entities: EntityManager;
  readonly doors: DoorSystem | null;
  readonly fires: readonly { x: number; y: number }[];
  /** Насколько темно, 0..1. */
  readonly dark: number;
  readonly ship: { x: number; y: number } | null;
  readonly heli: { x: number; y: number } | null;
  readonly weather: { rain: number; wet: number; strike: number; thunderIn: number };
  readonly radio: readonly { seq: number; from: unknown; x: number; y: number }[];
  /** Игрок из силового блока: рация — в наушнике. */
  readonly headset: boolean;
  /** Бар «Перекат» (systems/Tavern): где играют, насколько шумно, что звякнуло; null — бара нет. */
  readonly tavern: Tavern | null;
  /** Живые улицы (systems/StreetScenes): гомон компаний, смех, гитара, домино. */
  readonly street: StreetScenes | null;
  /** Играет и говорит в домах (systems/Furnishings.lit): приёмники, телевизоры, пианино. */
  readonly homes: readonly { kind: string; cx: number; cy: number }[];
}

/** Где звук относительно уха: расстояние, панорама, заглушение стенами, задержка, с. */
interface Spot {
  d: number;
  pan: number;
  wall: number;
  delay: number;
}

interface PlayOpts {
  pan?: number;
  wet?: number;
  /** Срез верхов, Гц (нет — без фильтра). */
  cut?: number;
  delay?: number;
  rate?: number;
  ambient?: boolean;
  /** Отзвук от домов и склонов (audio/GunEcho): доля. */
  echo?: number;
  /** Свой выстрел: звучит всегда, сколько бы голосов ни было занято. */
  own?: boolean;
}

/** Что слышали от человека в прошлый раз: путь с последнего шага, перезарядка и её звуки, оружие, лежал ли. */
interface Heard {
  stride: number;
  path: number;
  reload: number;
  weapon: WeaponId | null;
  downed: boolean;
  parts: AudioBufferSourceNode[];
}

type RoomId = 'street' | 'open' | 'room' | 'tunnel';
const ROOMS: readonly RoomId[] = ['street', 'open', 'room', 'tunnel'];

const HERE: Spot = { d: 0, pan: 0, wall: 0, delay: 0 };
const around: Character[] = [];
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const clampPan = (v: number): number => Math.max(-0.8, Math.min(0.8, v));
/** Звук — не игровая логика: здесь Math.random допустим. */
const rand = (a: number, b: number): number => a + (b - a) * Math.random();

/**
 * Звук игры: воспроизводит готовые звуки (audio/SoundBank) там, где они случились. Выстрел — хлопок вблизи и раскат
 * вдали; расстояние — громкость, срез верхов и задержка; стены между источником и ухом глушат; эхо — свёртка с откликом
 * места, где стоит слушатель (улица, простор, комната, коллектор), и хлопок от ближних стен. Рядом — шаги по
 * поверхности, затворы и магазины, гильзы, двери, попадания, рукопашная; фон — ветер, город, дождь, вода, огонь, птицы.
 * Контекст WebAudio — по первому жесту пользователя. N — вкл/выкл.
 */
export class GunfireAudio {
  private ctx: AudioContext | null = null;
  private readonly bank = new SoundBank();
  private master: GainNode | null = null;
  /** Последний узел перед колонками (для замеров в отладке). */
  output: AudioNode | null = null;
  /** Фон — отдельно: громкий выстрел рядом глушит его (AUDIO.duck). */
  private ambientBus: GainNode | null = null;
  /**
   * Контузия игрока (попадания телом, Character.daze): всё глохнет — срез высоких после master, — и писк в ушах
   * (синус в master), громкость по оглушению.
   */
  private muffle: BiquadFilterNode | null = null;
  private ring: GainNode | null = null;
  private dazeNow = 0;
  /** Вход эха: свёртки по местам и хлопок от стен. */
  private wet: GainNode | null = null;
  private readonly rooms = {} as Record<RoomId, GainNode>;
  private echo: GunEcho | null = null;
  private slaps: { delay: DelayNode; out: GainNode }[] = [];
  private place: Place | null = null;
  private placeT = 0;
  private lastT = -Infinity;
  private fxSeq = 0;
  private corpseT = -Infinity;
  private budget: number = AUDIO.maxPerSecond;
  private pantT = 0;
  private budgetT = 0;
  private active = 0;
  muted = false;
  private radioSeq = 0;
  private heard = new WeakMap<Character, Heard>();
  private steps = 0;
  private doorsOf: DoorSystem | null = null;
  private doorShut = new Uint8Array(0);
  private doorT = 0;
  private doorBudget = 0;
  /** Фон: петли по именам; через сколько поправить громкость, чирикнуть, капнуть. */
  private readonly loops = new Map<string, { gain: GainNode; low: BiquadFilterNode; pan: StereoPannerNode }>();
  private ambientT = 0;
  private birdIn = 4;
  private dripIn = 1;
  private lastStrike = -1;

  constructor() {
    try {
      this.muted = localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      /* хранилище недоступно — по умолчанию звук включён */
    }
    this.bank.start();
    const unlock = () => {
      this.ensure();
      void this.ctx?.resume();
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    // Вернулись на вкладку — браузер мог приостановить звук.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void this.ctx?.resume();
    });
  }

  toggle(): boolean {
    this.muted = !this.muted;
    try {
      localStorage.setItem(STORAGE_KEY, this.muted ? '1' : '0');
    } catch {
      /* не запомним — не страшно */
    }
    if (this.master) this.master.gain.value = this.muted ? 0 : AUDIO.volume;
    return this.muted;
  }

  private ensure(): void {
    if (this.ctx) return;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      this.ctx = new Ctor();
    } catch {
      return;
    }
    const ctx = this.ctx;
    const gain = (v: number) => {
      const g = ctx.createGain();
      g.gain.value = v;
      return g;
    };
    const master = (this.master = gain(this.muted ? 0 : AUDIO.volume));
    const L = AUDIO.limiter;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = L.threshold;
    comp.knee.value = L.knee;
    comp.ratio.value = L.ratio;
    comp.attack.value = L.attack;
    comp.release.value = L.release;
    // Пики, что проскочили ограничитель, скругляются, а не режутся.
    const clip = ctx.createWaveShaper();
    const curve = new Float32Array(1025);
    for (let i = 0; i < curve.length; i++) {
      const x = i / 512 - 1;
      const a = Math.abs(x);
      curve[i] = Math.sign(x) * (a < 0.7 ? a : 0.7 + 0.28 * Math.tanh((a - 0.7) / 0.28));
    }
    clip.curve = curve;
    this.muffle = ctx.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.muffle.frequency.value = 20000;
    master.connect(this.muffle).connect(comp).connect(clip).connect(ctx.destination);
    this.output = clip;
    this.ambientBus = gain(1);
    this.ambientBus.connect(master);
    const tone = ctx.createOscillator();
    tone.type = 'sine';
    tone.frequency.value = IMPACT.player.ring.freq;
    this.ring = gain(0);
    tone.connect(this.ring).connect(master);
    tone.start();
    // Эхо: на каждое место — своя свёртка; слышно ту, где стоит слушатель (survey).
    this.wet = gain(1);
    for (const r of ROOMS) {
      const send = (this.rooms[r] = gain(0));
      const conv = ctx.createConvolver();
      this.wet.connect(send).connect(conv).connect(gain(AUDIO.reverb.gain[r])).connect(master);
      this.bank.impulse(`ir_${r}`, ctx.sampleRate, (b) => (conv.buffer = b));
    }
    this.echo = new GunEcho(ctx, master);
    this.bank.impulse('ir_smear', ctx.sampleRate, (b) => (this.echo!.impulse = b));
    // Хлопок от ближних стен: слева и справа, задержка — по расстоянию до них.
    const S = AUDIO.slap;
    for (const side of [-1, 1]) {
      const delay = ctx.createDelay(0.5);
      delay.delayTime.value = S.min * 2;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = S.cutoff;
      const pan = ctx.createStereoPanner();
      pan.pan.value = side * 0.7;
      const out = gain(0);
      this.wet.connect(delay);
      delay.connect(lp).connect(gain(S.feedback)).connect(delay);
      lp.connect(out).connect(pan).connect(master);
      this.slaps.push({ delay, out });
    }
  }

  /** Слышно ли вообще: контекст запущен и звук включён. */
  private get live(): AudioContext | null {
    const ctx = this.ctx;
    return ctx && this.master && !this.muted && ctx.state === 'running' ? ctx : null;
  }

  /** Раз в тик игры: новые выстрелы и попадания, люди и двери рядом, рация, фон. */
  frame(w: SoundWorld, listener: Character, dt: number): void {
    const now = w.combat.now;
    const { shots, fx, corpses } = w.combat;
    // Новый город (новая игра, перезапуск после победы, «отряд на отряд») — часы и счётчики боя с нуля.
    // Без сброса звук молчал, пока новое время не догоняло старое, а бюджет звуков не пополнялся.
    const lastSeq = fx.length ? fx[fx.length - 1].seq : 0;
    if (now < this.budgetT || (shots.length && shots[shots.length - 1].t < this.lastT) || lastSeq < this.fxSeq) {
      this.budgetT = now - 1;
      this.lastT = this.corpseT = -Infinity;
      this.fxSeq = 0;
      this.heard = new WeakMap();
    }
    if (now - this.budgetT >= 1) {
      this.budgetT = now;
      this.budget = AUDIO.maxPerSecond;
    }
    const fresh: Shot[] = [];
    for (let i = shots.length - 1; i >= 0 && shots[i].t > this.lastT; i--) fresh.push(shots[i]);
    if (shots.length) this.lastT = Math.max(this.lastT, shots[shots.length - 1].t);
    const firstFx = this.fxSeq;
    this.fxSeq = Math.max(this.fxSeq, lastSeq);
    const ctx = this.live;
    if (!ctx) {
      if (corpses.length) this.corpseT = corpses[corpses.length - 1].t;
      if (w.radio.length) this.radioSeq = w.radio[w.radio.length - 1].seq;
      this.lastStrike = w.weather.strike;
      return;
    }
    this.survey(ctx, w.map, listener, dt);
    this.daze(ctx, listener.alive ? listener.daze : 0);
    if (fresh.length) this.gunfire(ctx, w, listener, fresh);
    for (const f of fx) if (f.seq > firstFx) this.effect(w, listener, f);
    for (let i = corpses.length - 1; i >= 0 && corpses[i].t > this.corpseT; i--) {
      // Город загружен с давними телами, умер уже лёжа — молча.
      if (now - corpses[i].t < 1 && (corpses[i].fell?.at ?? now) > now - 1) this.small(w, listener, 'bodyfall', corpses[i].x, corpses[i].y, AUDIO.bodyfall.gain, { delay: AUDIO.bodyfall.delay, wet: 0.1 });
    }
    if (corpses.length) this.corpseT = Math.max(this.corpseT, corpses[corpses.length - 1].t);
    this.people(ctx, w, listener, dt);
    // Игрок выдохся — слышно дыхание.
    this.pantT -= dt;
    if (listener.spent && listener.fit && this.pantT <= 0) {
      this.pantT = AUDIO.dash.pantEvery;
      this.play('pant', AUDIO.dash.pant, { own: true });
    }
    this.doors(w, listener, dt);
    this.radio(ctx, w, listener);
    this.ambient(ctx, w, listener, dt);
  }

  // ——— Место, расстояние, стены ———

  /** Осмотреться раз в AUDIO.place.every с: какое эхо слышно и где ближние стены. */
  private survey(ctx: AudioContext, map: GameMap, l: Character, dt: number): void {
    this.placeT -= dt;
    if (this.place && this.placeT > 0) return;
    const P = AUDIO.place;
    this.placeT = P.every;
    const p = (this.place = surveyPlace(map, l.x, l.y));
    const t = ctx.currentTime;
    for (const r of ROOMS) this.rooms[r].gain.setTargetAtTime(p[r], t, P.smooth);
    this.echo!.tune(surveyEcho(map, l.x, l.y), p.indoor && !p.tunnel ? AUDIO.echo.indoor : 1);
    const S = AUDIO.slap;
    const echo = [p.left, p.right];
    for (let k = 0; k < this.slaps.length; k++) {
      const s = this.slaps[k];
      s.delay.delayTime.setTargetAtTime(Math.max(S.min, Math.min(S.max, (echo[k] * 2) / AUDIO.soundSpeed)), t, P.smooth);
      // Стены нет рядом — отвечать нечему; в комнате и трубе стены уже в отклике места.
      s.out.gain.setTargetAtTime(echo[k] < P.reach ? S.gain * (p.street + p.open * 0.6) : 0, t, P.smooth);
    }
  }

  private spot(w: SoundWorld, l: Character, x: number, y: number, max: number): Spot | null {
    const d = Math.hypot(x - l.x, y - l.y);
    // Город и канализация друг друга не слышат (они на одной сетке, но далеко не соседи).
    if (d > max || w.map.levelAt(x, y) !== w.map.levelAt(l.x, l.y)) return null;
    if (d < 1) return HERE;
    const P = AUDIO.pan;
    return { d, pan: Math.max(-P.max, Math.min(P.max, (x - l.x) / (d + P.soft))), wall: muffling(w.map, l.x, l.y, x, y), delay: d / AUDIO.soundSpeed };
  }

  /** Срез верхов по расстоянию и стенам, Гц. */
  private cutoff(s: Spot): number {
    const k = Math.min(1, s.d / AUDIO.maxDistance);
    return AUDIO.cutoffNear * Math.pow(AUDIO.cutoffFar / AUDIO.cutoffNear, Math.sqrt(k)) * Math.pow(AUDIO.walls.cutoff, s.wall);
  }

  /** Проиграть звук name; null — не готов, слишком тихо или голосов уже много. */
  private play(name: string, gain: number, o: PlayOpts = {}): AudioBufferSourceNode | null {
    const ctx = this.ctx!;
    if (gain < 0.002) return null;
    const V = AUDIO.voices;
    if (!o.own && (this.active > V.max || (this.active > V.soft && gain < V.quiet))) return null;
    const b = this.bank.pick(name);
    if (!b) return null;
    const src = ctx.createBufferSource();
    src.buffer = b;
    src.playbackRate.value = (o.rate ?? 1) * rand(1 - AUDIO.jitter, 1 + AUDIO.jitter);
    let node: AudioNode = src;
    if (o.cut !== undefined && o.cut < 15500) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 0.5;
      lp.frequency.value = Math.max(90, o.cut);
      node = node.connect(lp);
    }
    const g = ctx.createGain();
    g.gain.value = gain;
    node = node.connect(g);
    if (o.pan) {
      const p = ctx.createStereoPanner();
      p.pan.value = o.pan;
      node = node.connect(p);
    }
    node.connect(o.ambient ? this.ambientBus! : this.master!);
    if (o.wet) {
      const send = ctx.createGain();
      send.gain.value = o.wet;
      node.connect(send).connect(this.wet!);
    }
    if (o.echo) {
      const send = ctx.createGain();
      send.gain.value = o.echo;
      node.connect(send).connect(this.echo!.input);
    }
    this.active++;
    src.onended = () => {
      this.active--;
    };
    src.start(ctx.currentTime + 0.004 + (o.delay ?? 0));
    return src;
  }

  /** Мелкий звук рядом (AUDIO.small): попадание, шаг, дверь. */
  private small(w: SoundWorld, l: Character, name: string, x: number, y: number, gain: number, o: PlayOpts = {}, hear: number = AUDIO.small.hear): AudioBufferSourceNode | null {
    const s = this.spot(w, l, x, y, hear);
    if (!s) return null;
    const S = AUDIO.small;
    // К краю слышимости — плавно в ноль.
    const k = s.d / hear;
    const loud = gain * (S.ref / (S.ref + s.d)) * (1 - k * k) * (1 - AUDIO.walls.near * s.wall);
    return this.play(name, loud, { ...o, pan: s.pan, cut: this.cutoff(s), delay: (o.delay ?? 0) + s.delay });
  }

  // ——— Выстрелы и взрывы ———

  private gunfire(ctx: AudioContext, w: SoundWorld, l: Character, fresh: Shot[]): void {
    // В плотном бою — сначала ближние.
    fresh.sort((a, b) => Math.hypot(a.x - l.x, a.y - l.y) - Math.hypot(b.x - l.x, b.y - l.y));
    for (const s of fresh) {
      const own = s.shooter === l;
      if (this.budget <= 0 && !own) continue;
      const at = this.spot(w, l, s.x, s.y, AUDIO.maxDistance);
      if (!at) continue;
      if (!own) this.budget--;
      if (s.weapon === 'smoke') this.report(ctx, at, 'smokepop', null, AUDIO.smokepop.gain, 0, AUDIO.smokepop.wet);
      else if (s.weapon === 'blast') this.explosion(ctx, w, at, s);
      else this.gun(ctx, w, l, at, s, s.weapon);
    }
  }

  private gun(ctx: AudioContext, w: SoundWorld, l: Character, at: Spot, s: Shot, id: WeaponId): void {
    const alias = GUN_ALIAS[id];
    const key = alias?.of ?? id;
    const v = GUN_SOUND[key as WeaponId] ?? ODD_GUNS[key as keyof typeof ODD_GUNS];
    if (!v) return;
    this.report(ctx, at, `gun_${key}`, v.farGain > 0 ? `far_${key}` : null, v.gain, v.farGain, v.wet, alias?.rate, s.shooter === l);
    const H = GUN_HANDLING;
    if (at.d > H.hear) return;
    const own = s.shooter === l ? H.own : 1;
    const cycle = H.cycle[id];
    if (cycle) this.small(w, l, cycle[0], s.x, s.y, H.gain * own, { delay: cycle[1], wet: 0.08 }, H.hear);
    // Гильза звенит о камень; в траву и грязь падает молча, у револьвера остаётся в барабане.
    const cls = WEAPONS[id].class;
    if (at.d > H.casing.hear || cls === 'magnum' || cls === 'pulse' || cls === 'crossbow' || cls === 'launcher' || softGround(stepKindAt(w.map, s.x, s.y))) return;
    this.small(w, l, cls === 'shotgun' ? 'hull' : 'casing', s.x, s.y, H.casing.gain, { delay: rand(H.casing.delay[0], H.casing.delay[1]) + (cycle ? cycle[1] : 0), wet: 0.06 }, H.casing.hear);
  }

  /** Хлопок near вблизи и раскат far вдали — с потерями на расстоянии и за стенами. */
  private report(ctx: AudioContext, at: Spot, near: string, far: string | null, gain: number, farGain: number, wet: number, rate = 1, own = false): void {
    const A = AUDIO;
    const k = Math.min(1, at.d / A.maxDistance);
    const law = (A.ref / (A.ref + at.d)) * (1 - k * k);
    const cut = this.cutoff(at);
    const close = gain * law * Math.exp(-at.d / A.near) * (1 - A.walls.near * at.wall);
    const send = Math.min(1, wet * A.reverb.gun * (1 + at.wall) + k * A.reverb.farWet);
    this.play(near, close, { pan: at.pan, cut, wet: send, echo: far ? 1 : 0, delay: at.delay, rate, own });
    if (far) {
      const share = A.far.base + (1 - A.far.base) * Math.min(1, at.d / A.far.reach);
      const loud = farGain * A.far.gain * law * share * (1 - A.walls.far * at.wall);
      // Раскат приходит отовсюду — панорама уже.
      this.play(far, loud, { pan: at.pan * 0.6, cut: Math.max(cut, A.cutoffFar), wet: send * 0.5, echo: A.echo.far, delay: at.delay, rate, own });
    }
    this.duck(ctx, close, at.delay);
  }

  private explosion(ctx: AudioContext, w: SoundWorld, at: Spot, s: Shot): void {
    const blast = w.combat.blasts.find((b) => b.x === s.x && b.y === s.y);
    const A = AUDIO;
    if (blast?.kind === 'fire') this.report(ctx, at, 'fireburst', null, A.fireburst.gain, 0, A.fireburst.wet);
    else if (blast?.kind === 'flash') this.report(ctx, at, 'flash', 'far_revolver', A.flash.gain, 1, A.flash.wet);
    else this.report(ctx, at, 'blast', 'far_blast', A.blast.gain, A.blast.far, A.blast.wet);
  }

  /** Громкий хлопок рядом — фон на миг пропадает. */
  private duck(ctx: AudioContext, loud: number, delay: number): void {
    const D = AUDIO.duck;
    if (loud < D.from || !this.ambientBus) return;
    const g = this.ambientBus.gain;
    const t = ctx.currentTime + delay;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(1 - (1 - D.low) * clamp01((loud - D.from) / (1 - D.from)), t, D.attack);
    g.setTargetAtTime(1, t + D.hold, D.back);
  }

  // ——— Попадания и рукопашная ———

  private effect(w: SoundWorld, l: Character, f: Fx): void {
    const A = AUDIO;
    const M = A.melee;
    const heavy = f.heavy ? M.heavy : 1;
    const at = (name: string, gain: number, o?: PlayOpts) => this.small(w, l, name, f.x, f.y, gain, o);
    switch (f.kind) {
      case 'hit':
        at('hit_flesh', A.hit.flesh * (f.lethal ? A.hit.lethal : 1), { wet: 0.06 });
        // В голову — ещё и глухой треск; тяжёлая пуля бьёт ниже тоном.
        if (f.zone === 'head') at('punch_head', A.hit.head, { wet: 0.06 });
        else if (f.power >= A.hit.heavyFrom) at('punch', A.hit.heavy, { rate: 0.8 });
        break;
      case 'wall': {
        const kind = hitKindAt(w.map, f.x, f.y, f.ang);
        at(`hit_${kind}`, A.hit.wall, { wet: A.hit.wet });
        const R = A.ricochet;
        if (Math.random() < (kind === 'metal' ? R.metal : kind === 'stone' ? R.chance : 0)) at('ricochet', R.gain, { delay: R.delay, wet: 0.35 });
        break;
      }
      case 'ricochet':
        at('hit_armor', A.armor.gain, { wet: 0.25 });
        at('ricochet', A.armor.whine, { delay: A.ricochet.delay, wet: 0.35 });
        break;
      case 'whiz': {
        const W = A.whiz;
        if (f.target !== l || W.silent.includes(f.cls ?? '')) break;
        const fast = W.supersonic.includes(f.cls ?? '');
        this.play(fast ? 'crack' : 'whizz', (fast ? W.crack : W.whizz) * (0.45 + 0.75 * f.power), { pan: Math.max(-0.9, Math.min(0.9, (f.x - l.x) / 60)), wet: fast ? 0.35 : 0.05 });
        break;
      }
      case 'swing':
        // Нога рассекает воздух ниже и шире кулака.
        if (f.limb === 'kick') at('swish_baton', M.swish * heavy, { rate: f.heavy ? 0.74 : 0.86 });
        else at(`swish_${f.style === 'butt' ? 'baton' : (f.style ?? 'baton')}`, M.swish * heavy, { rate: f.heavy ? 0.88 : 1 });
        break;
      case 'stab': {
        const blade = f.style === 'blade' || (!f.style && f.cls === 'blade');
        if (blade) at('slash', M.slash * heavy, { wet: M.wet });
        else if (f.style === 'baton' || (!f.style && f.cls === 'melee')) at('baton', M.baton * heavy, { wet: M.wet });
        else at(f.zone === 'head' ? 'punch_head' : 'punch', M.punch * heavy, { wet: M.wet, rate: f.style === 'butt' || f.limb === 'kick' || f.limb === 'knee' ? 0.78 : f.heavy ? 0.9 : 1 });
        break;
      }
      case 'block':
      case 'parry':
        // Руками закрылся — глухо, оружием — звон.
        if (f.guard === 'fists') at('punch', M.thud, { rate: 1.15 });
        else at('clang', M.clang * (f.kind === 'parry' ? 1.3 : 1), { wet: 0.2 });
        break;
      case 'evade':
        at('swish_fists', M.swish * 0.8, { rate: 1.3 });
        break;
      case 'throw':
        at('lunge', A.dash.lunge, { wet: 0.05, rate: 0.85 });
        break;
      case 'fall':
        at('bodyfall', A.bodyfall.gain * (f.power >= 1 ? 1.35 : 0.8), { wet: 0.12, rate: f.power >= 1 ? 0.92 : 1.1 });
        break;
      case 'slam':
        at('bodyfall', A.bodyfall.gain, { wet: 0.2, rate: 1.2 });
        at('punch', M.thud, { rate: 0.7 });
        break;
      case 'ko':
        at('punch_head', M.punch * heavy);
        at('bodyfall', A.bodyfall.gain, { delay: A.bodyfall.delay, wet: 0.1 });
        break;
      case 'dash': {
        const D = A.dash;
        at('lunge', D.lunge, { wet: 0.05 });
        if (f.move === 'slide') at('slide', D.slide, { wet: 0.06 });
        else if (f.move === 'dive') at('bodyfall', D.dive, { delay: D.land, wet: 0.08, rate: 1.15 });
        break;
      }
      case 'dry':
        at('dry', GUN_HANDLING.dry.gain);
        break;
      case 'photo':
        at('shutter', A.shutter, { wet: 0.08 });
        break;
      default:
        break;
    }
  }

  // ——— Люди рядом: шаги, перезарядка, падение ———

  private people(ctx: AudioContext, w: SoundWorld, l: Character, dt: number): void {
    const S = AUDIO.steps;
    this.steps = Math.min(S.perSecond * 0.5, this.steps + S.perSecond * dt);
    const now = w.combat.now;
    for (const c of w.entities.near(l.x, l.y, GUN_HANDLING.hear, around)) {
      const h = this.heard.get(c);
      if (!h) {
        this.heard.set(c, { stride: c.stride, path: 0, reload: c.reloadUntil, weapon: c.weapon, downed: c.downed, parts: [] });
        continue;
      }
      this.walk(w, l, c, h);
      if (c.reloadUntil !== h.reload) {
        if (c.reloadUntil > now) this.reload(w, l, c, h, now);
        else if (h.reload > now + 0.05) {
          // Прервал (сменил оружие, выстрелил из дробовика) — недоигранное смолкает.
          for (const p of h.parts) p.stop(ctx.currentTime);
          h.parts.length = 0;
        }
        h.reload = c.reloadUntil;
      }
      if (c.weapon !== h.weapon) {
        h.weapon = c.weapon;
        if (c === l && c.weapon) this.play('draw', GUN_HANDLING.draw.gain);
      }
      if (c.downed !== h.downed) {
        h.downed = c.downed;
        if (c.downed) this.small(w, l, 'bodyfall', c.x, c.y, AUDIO.bodyfall.gain, { delay: AUDIO.bodyfall.delay, wet: 0.1 });
      }
    }
  }

  private walk(w: SoundWorld, l: Character, c: Character, h: Heard): void {
    const S = AUDIO.steps;
    const run = c.moveSpeed > CHARACTER.runSpeed * S.runFrom;
    const len = (run ? PIXEL.cycle.run : PIXEL.cycle.walk) / 2;
    const moved = c.stride - h.stride;
    h.stride = c.stride;
    // Стоит — следующий шаг прозвучит почти сразу, как тронется.
    // В подкате и нырке шагов нет.
    if (!isWalking(c) || isLow(c)) {
      h.path = len * 0.7;
      return;
    }
    h.path += Math.max(0, moved);
    if (h.path < len) return;
    h.path %= len;
    const own = c === l;
    const d = own ? 0 : Math.hypot(c.x - l.x, c.y - l.y);
    if (d > S.hear) return;
    // В толпе сначала глохнут дальние.
    if (!own && this.steps < 1 + (d / S.hear) * S.perSecond * 0.3) return;
    this.steps--;
    const k = clamp01(c.moveSpeed / CHARACTER.runSpeed);
    const heavy = c.faction === 'ota';
    const gain = (c.crouch ? S.walk * S.crouch : S.walk + (S.run - S.walk) * clamp01((k - 0.4) / 0.6)) * (own ? S.own : 1) * (1 + S.load * Math.min(1, c.burden) + (heavy ? 0.25 : 0));
    const kind = stepKindAt(w.map, c.x, c.y);
    this.small(w, l, `step_${kind}`, c.x, c.y, gain, { wet: S.reverb, rate: heavy ? 0.86 : 1 }, S.hear);
    if (kind === 'stone' && w.weather.wet > S.wetFrom && !this.place?.indoor) this.small(w, l, 'step_wet', c.x, c.y, S.wet * (gain / S.walk) * w.weather.wet, {}, S.hear);
    if (heavy) this.small(w, l, 'gear_heavy', c.x, c.y, S.heavy * (gain / S.run), { wet: S.reverb }, S.hear);
    else if (run && (c.weapon || c.burden > 0.25)) this.small(w, l, 'gear', c.x, c.y, S.gear, {}, S.hear);
  }

  private reload(w: SoundWorld, l: Character, c: Character, h: Heard, now: number): void {
    h.parts.length = 0;
    if (!c.weapon) return;
    const H = GUN_HANDLING;
    const total = c.reloadUntil - now;
    for (const [name, share] of H.reload[WEAPONS[c.weapon].class]) {
      const src = this.small(w, l, name, c.x, c.y, H.gain * (c === l ? H.own : 1), { delay: share * total, wet: 0.06 }, H.hear);
      if (src) h.parts.push(src);
    }
  }

  // ——— Двери ———

  private doors(w: SoundWorld, l: Character, dt: number): void {
    const D = AUDIO.doors;
    const sys = w.doors;
    if (!sys) return;
    if (sys !== this.doorsOf) {
      this.doorsOf = sys;
      this.doorShut = Uint8Array.from(sys.groups, (g) => (g.closed ? 1 : 0));
    }
    this.doorBudget = Math.min(2, this.doorBudget + D.perSecond * dt);
    this.doorT -= dt;
    if (this.doorT > 0) return;
    this.doorT = D.every;
    for (const g of sys.groups) {
      const shut = g.closed ? 1 : 0;
      if (this.doorShut[g.id] === shut) continue;
      this.doorShut[g.id] = shut;
      if (Math.abs(g.x - l.x) > D.hear || Math.abs(g.y - l.y) > D.hear || this.doorBudget < 1) continue;
      const iron = ironDoor(w.map, g.x, g.y);
      const name = `${iron ? 'gate' : 'door'}_${shut ? 'close' : 'open'}`;
      if (this.small(w, l, name, g.x, g.y, (shut ? D.close : D.open) * (iron ? D.gate : 1), { wet: D.reverb }, D.hear)) this.doorBudget--;
    }
  }

  // ——— Рация ———

  /**
   * Новые передачи — «кшш» в начале, у Надзора ещё двойной писк. Игроку из силового блока — все (в наушнике, без
   * расстояния), остальным — ближе AUDIO.radio.hear px.
   */
  private radio(ctx: AudioContext, w: SoundWorld, l: Character): void {
    const R = AUDIO.radio;
    for (const t of w.radio) {
      if (t.seq <= this.radioSeq) continue;
      this.radioSeq = t.seq;
      const at = w.headset ? HERE : this.spot(w, l, t.x, t.y, R.hear);
      if (!at) continue;
      const k = AUDIO.small.ref / (AUDIO.small.ref + at.d);
      this.play('squelch', R.gain * k, { pan: at.pan, cut: this.cutoff(at) });
      if (t.from !== null) continue;
      for (let n = 0; n < 2; n++) {
        const o = ctx.createOscillator();
        o.frequency.value = R.beep;
        const g = ctx.createGain();
        const t0 = ctx.currentTime + 0.2 + n * R.beepDur * 1.7;
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(R.beepGain * k, t0 + 0.004);
        g.gain.setValueAtTime(R.beepGain * k, t0 + R.beepDur - 0.006);
        g.gain.linearRampToValueAtTime(0, t0 + R.beepDur);
        o.connect(g).connect(this.master!);
        o.start(t0);
        o.stop(t0 + R.beepDur + 0.01);
      }
    }
  }

  // ——— Фон ———

  /** Петля name: громкость level (0 — смолкает), срез и панорама; узлы заводятся, когда впервые понадобилась. sound — запись, если не name. */
  private loop(ctx: AudioContext, name: string, level: number, cut = 20000, pan = 0, sound = name): void {
    let v = this.loops.get(name);
    if (!v) {
      if (level < 0.002) return;
      const b = this.bank.pick(sound);
      if (!b) return;
      const src = ctx.createBufferSource();
      src.buffer = b;
      src.loop = true;
      const low = ctx.createBiquadFilter();
      low.type = 'lowpass';
      low.Q.value = 0.5;
      low.frequency.value = cut;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const p = ctx.createStereoPanner();
      src.connect(low).connect(gain).connect(p).connect(this.ambientBus!);
      src.start(0, Math.random() * b.duration);
      v = { gain, low, pan: p };
      this.loops.set(name, v);
    }
    const t = ctx.currentTime;
    v.gain.gain.setTargetAtTime(level < 0.002 ? 0 : level, t, 0.4);
    v.low.frequency.setTargetAtTime(cut, t, 0.4);
    v.pan.pan.setTargetAtTime(pan, t, 0.3);
  }

  private ambient(ctx: AudioContext, w: SoundWorld, l: Character, dt: number): void {
    const A = AUDIO.ambient;
    const P = this.place!;
    const sewer = P.tunnel > 0;
    this.creatures(w, l, dt, sewer);
    // Гром: новый удар молнии — раскат через thunderIn с (давний удар, найденный при загрузке, — молча).
    const { strike, thunderIn, rain } = w.weather;
    if (strike >= 0 && strike !== this.lastStrike) {
      this.lastStrike = strike;
      if (thunderIn > -0.5) {
        const T = A.thunder;
        const near = thunderIn < T.near;
        this.play(near && !sewer ? 'thunder_near' : 'thunder_far', T.gain * (near ? T.nearGain : 1) * (sewer ? T.sewer : 1), { delay: Math.max(0, thunderIn), cut: P.indoor ? 700 : undefined, ambient: true });
      }
    }
    this.ambientT -= dt;
    if (this.ambientT > 0) return;
    this.ambientT = A.every;
    const out = 1 - P.indoor;
    const mix = (inside: number) => inside + (1 - inside) * out;
    this.loop(ctx, 'wind', sewer ? 0 : A.wind.gain * (1 + (A.wind.night - 1) * w.dark) * (1 + (A.wind.open - 1) * P.open) * mix(A.wind.indoor), P.indoor ? 500 : 20000);
    this.loop(ctx, 'city', sewer ? 0 : A.city.gain * (1 + (A.city.night - 1) * w.dark) * (1 + (A.city.open - 1) * P.open) * mix(A.city.indoor), P.indoor ? 300 : 20000);
    this.loop(ctx, 'rain', sewer ? 0 : A.rain.gain * rain * mix(A.rain.indoor), P.indoor ? 1400 : 20000);
    this.loop(ctx, 'rain_roof', rain * (sewer ? A.rain.sewer : A.rain.roof * P.indoor), sewer ? 500 : 20000);
    this.loop(ctx, 'water', sewer ? A.water.gain * 0.35 * P.water : A.water.gain * P.water * mix(0.25), P.indoor && !sewer ? 500 : 20000);
    this.loop(ctx, 'sewer', sewer ? A.sewer.gain : 0);
    const C = A.crickets;
    this.loop(ctx, 'crickets', sewer || rain > C.rain ? 0 : C.gain * clamp01((w.dark - C.dark) / (1 - C.dark)) * P.green * mix(0.15));
    this.fires(ctx, w, l);
    this.tavern(ctx, w, l);
    this.street(ctx, w, l);
    this.homes(ctx, w, l);
    // Корабль склада и вертолёты: издалека — низкий гул, рядом — всё.
    for (const [name, at, K] of [['ship', w.ship, A.ship], ['heli', w.heli, A.heli]] as const) {
      const d = at && !sewer ? Math.hypot(at.x - l.x, at.y - l.y) : Infinity;
      const k = d < K.range ? 1 - d / K.range : 0;
      this.loop(ctx, name, K.gain * k * k * mix(0.4), (300 + 9000 * k * k) * (P.indoor ? 0.25 : 1), at && k > 0 ? clampPan((at.x - l.x) / (d + 400)) : 0);
    }
  }

  private barSeq = 0;

  /** Бар: музыка и гомон — в зале в полный голос, с улицы — глухо из-за стен; звоны и крики — по месту. */
  private tavern(ctx: AudioContext, w: SoundWorld, l: Character): void {
    const t = w.tavern;
    const T = AUDIO.ambient.tavern;
    if (!t?.present) return;
    const h = t.hall;
    const inside = t.inside(l);
    const dx = Math.max(h.x - l.x, 0, l.x - h.x - h.w);
    const dy = Math.max(h.y - l.y, 0, l.y - h.y - h.h);
    const d = Math.hypot(dx, dy);
    const k = t.enabled && d < T.range && w.map.levelAt(l.x, l.y) === 'city' ? (inside ? 1 : T.out * (1 - d / T.range) ** 2) : 0;
    const cut = inside ? 14000 : T.cut;
    const at = k > 0 ? t.music : null;
    const pan = at ? clampPan((at.x - l.x) / 260) : 0;
    const waltz = Math.floor(w.combat.now / T.turn) % 2 === 0;
    this.loop(ctx, 'bar_waltz', at && waltz ? T.music * k : 0, cut, pan);
    this.loop(ctx, 'bar_polka', at && !waltz ? T.music * k : 0, cut, pan);
    this.loop(ctx, 'bar_chatter', k > 0 ? T.chatter * k * t.hubbub : 0, inside ? 6000 : T.cut);
    const list = t.sounds;
    const last = list.length ? list[list.length - 1].seq : 0;
    if (last < this.barSeq) this.barSeq = 0;
    for (const s of list) if (s.seq > this.barSeq) this.small(w, l, `bar_${s.name}`, s.x, s.y, T.fx * s.gain, { wet: 0.15 }, T.hear);
    this.barSeq = last;
  }

  private streetSeq = 0;

  /** Компании на улице: чем ближе и больше народу, тем слышнее гомон; смех, костяшки, струны — по месту. */
  private street(ctx: AudioContext, w: SoundWorld, l: Character): void {
    const t = w.street;
    if (!t?.enabled) return;
    const S = AUDIO.ambient.street;
    const out = w.map.levelAt(l.x, l.y) === 'city' ? 1 - (this.place?.indoor ?? 0) * 0.75 : 0;
    this.loop(ctx, 'street_chatter', out > 0 ? S.chatter * out * t.hubbub(l, S.range) : 0, S.cut * (0.25 + 0.75 * out), 0, 'bar_chatter');
    const list = t.sounds;
    const last = list.length ? list[list.length - 1].seq : 0;
    if (last < this.streetSeq) this.streetSeq = 0;
    for (const s of list) if (s.seq > this.streetSeq && out > 0) this.small(w, l, `street_${s.name}`, s.x, s.y, S.fx * s.gain, { wet: 0.12 }, S.hear);
    this.streetSeq = last;
  }

  /** Приёмник, телевизор или пианино в доме — слышен ближайший каждого рода; через стены — глухо. */
  private homes(ctx: AudioContext, w: SoundWorld, l: Character): void {
    const H = AUDIO.ambient.home;
    const waltz = Math.floor(w.combat.now / AUDIO.ambient.tavern.turn) % 2 === 0;
    for (const kind of ['radio', 'tv', 'piano'] as const) {
      const K = H[kind];
      let best = 0;
      let bx = l.x;
      for (const o of w.homes) {
        if (o.kind !== kind) continue;
        const d = Math.hypot(o.cx - l.x, o.cy - l.y);
        if (d >= H.range) continue;
        const k = (1 - d / H.range) ** 2 * (1 - H.walls * muffling(w.map, l.x, l.y, o.cx, o.cy));
        if (k > best) [best, bx] = [k, o.cx];
      }
      const pan = clampPan((bx - l.x) / 220);
      const sound = kind === 'tv' ? 'bar_chatter' : kind === 'piano' || waltz ? 'bar_waltz' : 'bar_polka';
      for (const s of kind === 'radio' ? ['bar_waltz', 'bar_polka'] : [sound]) this.loop(ctx, `home_${kind}_${s}`, s === sound ? K.gain * best : 0, K.cut, pan, s);
    }
  }

  /** Костры, бочки и пламя от зажигательных: громкость и сторона — по ближайшему. */
  private fires(ctx: AudioContext, w: SoundWorld, l: Character): void {
    const F = AUDIO.ambient.fire;
    let best = 0;
    let bx = l.x;
    const look = (x: number, y: number, range: number) => {
      const d = Math.hypot(x - l.x, y - l.y);
      if (d >= range) return;
      const k = (1 - d / range) * (60 / (60 + d)) * (1 - AUDIO.walls.near * muffling(w.map, l.x, l.y, x, y));
      if (k > best) {
        best = k;
        bx = x;
      }
    };
    for (const f of w.fires) look(f.x, f.y, F.range);
    for (const f of w.combat.fires) look(f.x, f.y, F.burn);
    this.loop(ctx, 'fire', F.gain * best, 20000, clampPan((bx - l.x) / 220));
  }

  /** Птицы днём, капли в коллекторе: одиночные звуки в случайной стороне, с эхом места. */
  private creatures(w: SoundWorld, l: Character, dt: number, sewer: boolean): void {
    const A = AUDIO.ambient;
    const P = this.place!;
    if (sewer) {
      this.dripIn -= dt;
      if (this.dripIn > 0) return;
      this.dripIn = rand(A.drip.every[0], A.drip.every[1]);
      const d = rand(A.drip.dist[0], A.drip.dist[1]);
      this.play('drip', (A.drip.gain * 90) / (90 + d), { pan: rand(-0.8, 0.8), wet: 0.8, ambient: true });
      return;
    }
    const B = A.birds;
    this.birdIn -= dt;
    if (this.birdIn > 0) return;
    this.birdIn = rand(B.every[0], B.every[1]) / (1 + (B.green - 1) * P.green);
    if (w.dark > B.dark || w.weather.rain > B.rain || !l.alive) return;
    const d = rand(B.dist[0], B.dist[1]);
    const name = Math.random() < B.crow * (1 + P.open) ? 'crow' : Math.random() < 0.22 ? 'titmouse' : 'sparrow';
    this.play(name, B.gain * (260 / (260 + d)) * (P.indoor ? 0.25 : 1), { pan: rand(-0.8, 0.8), cut: P.indoor ? 1800 : 16000 - d * 12, wet: 0.35, ambient: true });
  }

  /** Контузия: срез высоких и писк — по оглушению слушателя (меняется плавно, без щелчков). */
  private daze(ctx: AudioContext, k: number): void {
    if (!this.muffle || !this.ring || Math.abs(k - this.dazeNow) < 0.01) return;
    this.dazeNow = k;
    const P = IMPACT.player;
    const t = ctx.currentTime;
    // Срез по логарифмической шкале: 20 кГц → P.muffle Гц при полном оглушении.
    const f = 20000 * Math.pow(P.muffle / 20000, Math.min(1, k * 1.4));
    this.muffle.frequency.setTargetAtTime(f, t, 0.05);
    this.ring.gain.setTargetAtTime(P.ring.gain * k * k, t, 0.08);
  }
}
