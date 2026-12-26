/** Описание системы — docs/rendering.md. */
import { ITEMS, WEAPONS } from '../config/items';
import { bedOf, type Character } from './Character';
import type { View } from '../core/Camera';
import { colorsOf } from '../config/factions';
import { LOYALTY } from '../config/loyalty';
import type { FamilySystem } from '../systems/Families';
import type { GangSystem } from '../systems/Gangs';
import type { Relations } from '../systems/Relations';
import type { Senses } from '../systems/Senses';
import { SUPPLY_LOOK } from '../config/port';
import { RENDER } from '../config/render';
import { lerp } from '../core/math';
import { stampEllipse } from '../core/stamps';
import { FEET } from '../world/rays/surface';
import { drawWeapon } from './WeaponRenderer';
import { bootColor, defaultKit, drawPawnShadow, handColor, lookSeed, pawnDir } from './PawnRenderer';
import { VIEW_DIR, VIEW_TURN, isWalking } from './gait';
import { animOf, isTalking, drawActionHands, drawBlanket, drawCustodyHands, drawDust, drawGestureHands, drawHandProps, drawSleepZ, drawWorkHands, hurtFlash } from './poses';
import { CHARACTER } from '../config/entities';
import { drawPawnCached, drawPawnSprite } from './PawnCache';
import { dollSpot, drawDoll, litterOf } from './dolls';
import { boundHands, drawFingers, fitHands, fitting, heldBy, leadHand, lowOf, type Grip } from './custody';
import { drawLitter, drawStraps, haulDepth, haulHands, haulOf, haulOne, tugOf, type Tug } from './haul';
import { bloodOn } from './wounds';
import { newFall } from './fall';
import type { GameMap } from '../world/GameMap';
import { isPixelStyle } from './pixel/pawnStyle';
import { drawSceneAct } from './scenePose';
import { dashLean, drawDive, slideDir, stretched } from './dashPose';
import { CombatPoses, twisted } from './pixel/combatPose';
import { STANCE } from '../config/stance';
import { HandRecorder, bodyOffset, breathing, newFrame, newPosed, pixelFrameEnd, pixelFrameStart, bodyDrop, handShift, poseFrame, posedAlive, putFrame, type PixelFrame, type PosedFrame } from './pixel/pixelPawn';
import { EMPTY } from './pixel/pixelSprites';
import { carryBag, type BagPlace } from './pixel/bag';
import { gunStance, magOut, reloadHand, type StanceStep } from './pixel/gunStance';
import { gunStateOf, magColor, type GunState } from './gunModel';
import { RestPoses, type Rest } from './pixel/restPose';
import type { Flashlights } from './flashlights';
import { WEAPON_SPRITES } from '../config/weaponSprites';
import { FLASHLIGHT } from '../config/flashlight';
import { gunPoint } from './pixel/pixelWeapons';
import { REST } from '../config/rest';
import { pixelSpecOf } from './pixel/pixelSpec';
import { rgb } from './pixel/grid';
import type { PawnGlow } from '../world/Lighting';
import { PIXEL } from '../config/pixelPawns';
import type { PawnAnim } from './poses';
import type { MeleeSwing } from './meleePose';
import type { PawnDir } from './PawnRenderer';
import { PAWN } from '../config/pawns';
import { LIGHTING } from '../config/lighting';
import { apparentFaction, displayName } from './cover';
import { NamePlates } from './NamePlates';
import { isLoyalistUniform } from './plateInfo';
import { isFemaleName } from '../config/names';
import { CROUCH, DOWNED, TRENCH } from '../config/tactics';
import { HOSPITAL_LOOK } from '../config/hospital';
import type { PawnLook } from './PawnRenderer';
import { drawFists, fistsShown, flinchOf, meleeSwing } from './meleePose';
import { MELEE_LOOK } from '../config/melee';
import { AIRLIFT } from '../config/airlift';
import type { StandingProps } from '../world/CordonView';

export { isLoyalistUniform, roleLabel } from './plateInfo';

/** Чемодан у ног — стоит на полу (сидит, руки заняты); в руке его рисует сама пешка (pixel/bag.ts). Цвет — по номеру (Character.luggage). */
function drawLuggage(ctx: CanvasRenderingContext2D, kind: number, x: number, y: number, ps: number): void {
  const L = RENDER.effects.luggage;
  const px = Math.round(x + 7 * ps);
  const base = Math.round(y + (PAWN.walk.foot.y + 1.5) * ps);
  const w = Math.round(9.5 * ps);
  const h = Math.round(6.5 * ps);
  const e = Math.max(1, Math.round(0.8 * ps));
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = PAWN.outline;
  ctx.fillRect(px - e, base - h - e, w + 2 * e, h + 2 * e);
  ctx.fillRect(px + w * 0.3, base - h - 2.6 * e, w * 0.4, 2 * e);
  ctx.fillStyle = L[kind % L.length];
  ctx.fillRect(px, base - h, w, h);
  ctx.fillStyle = 'rgba(255,240,210,0.3)';
  ctx.fillRect(px, base - h, w, e);
  ctx.fillStyle = '#d8b65c';
  for (const k of [0.22, 0.7]) ctx.fillRect(Math.round(px + w * k), Math.round(base - h * 0.62), Math.max(1, 1.2 * ps), Math.max(1, 1.2 * ps));
}

/**
 * Кружки персонажей и подписи над ними (имя, роль, реплика). Кружки рисуются до тумана войны,
 * подписи — после, в экранных пикселях: чёткие и одного размера при любом масштабе.
 * Невидимых игроку (c.visible = false) не рисуем, кроме режима отладки.
 */
export class EntityRenderer {
  /** Семьи горожан (повязка, общая внешность, подпись); задаёт Game. */
  families: FamilySystem | null = null;
  /** Банды: повязка цвета банды и её название в подписи. */
  gangs: GangSystem | null = null;
  /** Живые люди: характер, настроение и отношение к игроку в подписи под курсором. */
  relations: Relations | null = null;
  /** Страх (испуган, в панике — строка под курсором); задаёт Game. */
  senses: Senses | null = null;
  /** Предметы, которые стоят на улице и закрывают людей за собой (козлы оцепления, сверху вниз по экрану); задаёт Game. */
  props: StandingProps | null = null;
  /** Одеяло кровати поверх спящего (world/interior); false — кровать рисует не макет, одеяло — своё, маленькое. */
  bedCover: ((ctx: CanvasRenderingContext2D, v: View, c: Character) => boolean) | null = null;
  /** Шрифт «!» над лежащими — по масштабу (строка собирается раз на смену масштаба). */
  private alertFont = '';
  private alertScale = -1;
  /**
   * Насколько персонажа закрывает крыша (world/RoofLayer.ts): 1 — под крышей (не рисуется, без подписи), 0 — на улице
   * или в доме игрока; между — крыша снимается или возвращается. null — крыш нет.
   */
  roofAlpha: ((x: number, y: number) => number) | null = null;
  /** Карта (задаёт Game): падающие тела не проходят сквозь стены. */
  map: GameMap | null = null;

  /** Сколько крыша закрывает персонажа c (игрок — никогда). */
  covered(c: Character): number {
    return c.isPlayer || !this.roofAlpha ? 0 : this.roofAlpha(c.x, c.y);
  }

  /** Сдвиг рисунка к опоре (стена, прилавок), px мира. */
  shiftOf(c: Character): { dx: number; dy: number } {
    return this.rests.shift(c);
  }

  private readonly plates = new NamePlates(this);

  /** Внешность пешки: партизан в маскировке — по личине; лоялист — в форме; семья и банда — повязка. */
  lookOf(c: Character): PawnLook {
    const faction = apparentFaction(c);
    const rank = c.disguised ? c.cover?.rank ?? 0 : c.rank;
    const loyalist = isLoyalistUniform(c);
    const fam = !c.disguised ? this.families?.of(c) ?? null : null;
    const gang = !c.disguised ? this.gangs?.of(c) ?? null : null;
    // Гражданская одежда — только у того, кто выглядит горожанином; лоялиста в ней узнают по фиолетовой повязке.
    // Форма по частям: в маскировке — форма личины; стражник с выданной формой — что надето; NPC стражи — форма юнита
    // (undefined: по рангу); горожанин — части формы, если надел (каска с тела).
    // Форма по частям: выдана по частям (игрок) — только надетое; иначе форма стороны по умолчанию (ВС — юнита,
    // армия — профессии, в маскировке — личины) и поверх неё надетые части (каска с тела, плитник из тюрьмы).
    const profession = c.disguised ? c.cover?.profession ?? null : c.profession;
    const base = c.kitUnit || (c.disguised && c.cover?.worn) ? null : defaultKit(faction, rank, profession, lookSeed(c.pid));
    const own = c.kitUnit ? c.kit : base || c.kit ? { ...base, ...c.kit } : faction === 'citizen' ? null : undefined;
    // Следователь на наружке прячет буквы, жетон и рацию.
    const covert = !!own && !!c.brain?.covert;
    const kit = covert ? { ...own, covert } : own;
    // Своё из ателье видно на всех, кроме Легиона; под личиной — только если она из своих же вещей
    // (горожанин; форма ВС по частям): рабочего ТС выдаёт за рабочего его одежда, а не чужое пальто поверх.
    const shows = c.disguised ? faction === 'citizen' || !!c.cover?.worn : faction !== 'ota';
    // Форма выдана вещами, а рубаху снял — в исподнем: формы по умолчанию на нём больше нет.
    const undress = shows && c.kitUnit ? c.undress : null;
    const dressed = undress ?? (shows ? c.clothes ?? c.trinkets : null);
    const band = gang?.def.color ?? (dressed && loyalist ? LOYALTY.uniform.color : fam?.color);
    return { faction, rank, color: loyalist ? LOYALTY.uniform.color : colorsOf(faction, rank).color, seed: lookSeed(c.pid), fem: faction === 'cp' || faction === 'ota' ? undefined : isFemaleName(displayName(c)), profession: c.disguised ? c.cover?.profession ?? null : c.profession, kin: fam?.seed, band, armband: c.temp && !c.reserve ? AIRLIFT.band : undefined, helmet: gearColor(c, 'head'), vest: gearColor(c, 'torso'), clothes: dressed, kit, clothesKey: covert ? `x${c.clothesKey}` : undress ? `u${c.clothesKey}` : dressed || c.kit || c.kitUnit ? c.clothesKey : undefined };
  }

  /**
   * Тени людей от солнца (днём, до пешек): вытянутый эллипс от ног по направлению тени, длина — по высоте солнца;
   * тени, что задевают друг друга, — одним путём и одной заливкой (перекрытия не темнее), остальные — каждая своей:
   * путь на весь экран видеокарта не рисует сама, его считает процессор; одиночная — готовой картинкой. sun — смещение тени человека (px мира), цвет,
   * прозрачность. Под крышей, лежащие и спящие — без тени.
   */
  drawSunShadows(ctx: CanvasRenderingContext2D, v: View, list: readonly Character[], alpha: number, showAll: boolean, sun: { dx: number; dy: number; color: string; alpha: number }): void {
    const len = Math.hypot(sun.dx, sun.dy);
    if (len < 1 || sun.alpha <= 0.01) return;
    const s = v.scale;
    const rot = Math.atan2(sun.dy, sun.dx);
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const W = LIGHTING.pawnShadow.width;
    const rx = (len * 0.5 + W * 0.6) * s;
    const ry = W * s;
    const foot = PAWN.shadow.y * PAWN.scale;
    const m = rx + 4;
    const at = shadowAt;
    let n = 0;
    for (const c of list) {
      if (!c.alive || c.downed || c.asleep || c.placed || (!c.visible && !showAll) || this.covered(c) >= 1) continue;
      const cx = (lerp(c.prevX, c.x, alpha) + sun.dx * 0.5 - v.left) * s;
      const cy = (lerp(c.prevY, c.y, alpha) + foot + sun.dy * 0.5 - v.top) * s;
      if (cx < -m || cy < -m || cx > v.width + m || cy > v.height + m) continue;
      at[n * 2] = cx;
      at[n * 2 + 1] = cy;
      shadowDone[n++] = false;
    }
    if (!n) return;
    ctx.globalAlpha = sun.alpha;
    ctx.fillStyle = sun.color;
    // Эллипсы одинаковы, поэтому в осях эллипса «задевают» — это центры ближе двух радиусов.
    const done = shadowDone;
    for (let i = 0; i < n; i++) {
      if (done[i]) continue;
      done[i] = true;
      const group = shadowGroup;
      let size = 0;
      group[size++] = i;
      for (let g = 0; g < size; g++) {
        const x = at[group[g] * 2];
        const y = at[group[g] * 2 + 1];
        for (let j = i + 1; j < n; j++) {
          if (done[j]) continue;
          const dx = at[j * 2] - x;
          const dy = at[j * 2 + 1] - y;
          if (((dx * cos + dy * sin) / rx) ** 2 + ((dy * cos - dx * sin) / ry) ** 2 >= 4) continue;
          done[j] = true;
          group[size++] = j;
        }
      }
      if (size === 1) {
        stampEllipse(ctx, at[i * 2], at[i * 2 + 1], rx, ry, rot, sun.color);
        continue;
      }
      ctx.beginPath();
      for (let g = 0; g < size; g++) {
        const x = at[group[g] * 2];
        const y = at[group[g] * 2 + 1];
        ctx.moveTo(x + rx * cos, y + rx * sin);
        ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  /**
   * Пешки. pass: under — кто в доме, с которого крыша снимается (рисуются до крыш), over — кто на улице и в доме игрока
   * (после крыш), all — все (крыш нет). Под крышей целиком — не рисуются.
   */
  /** Тень у ног стоящей пешки: на холст или — с лучами — видеокарте (там же и от солнца). */
  private shadow(ctx: CanvasRenderingContext2D, c: Character, gx: number, gy: number, v: View, ps: number): void {
    if (!this.raysCast) {
      drawPawnShadow(ctx, gx, gy, ps);
      return;
    }
    if (this.feetCount >= MAX_FEET) return;
    const k = this.feetCount++ * FEET;
    this.feet[k] = v.left + gx / v.scale;
    this.feet[k + 1] = v.top + gy / v.scale + PAWN.shadow.y * PAWN.scale;
    this.feet[k + 2] = c.placed ? 0 : 1;
    this.feet[k + 3] = 1;
  }

  drawBodies(ctx: CanvasRenderingContext2D, v: View, list: readonly Character[], alpha: number, showAll: boolean, now: number, pass: 'under' | 'over' | 'all' = 'all'): void {
    const s = v.scale;
    if (pass !== 'over') {
      this.glows.length = 0;
      this.feetCount = 0;
    }
    // Пешка мельче круга столкновений (PAWN.scale) — как в RimWorld.
    const ps = s * PAWN.scale;
    // Пешки сверху вниз по экрану: нижняя перекрывает верхнюю (как в RimWorld).
    const shown = drawOrder;
    shown.length = 0;
    const pixels = isPixelStyle();
    const clock = performance.now();
    for (const c of list) {
      if (!c.alive || (!c.visible && !showAll)) continue;
      if (pass !== 'all') {
        const r = this.covered(c);
        if (pass === 'under' ? r <= 0 || r >= 1 : r > 0) continue;
      }
      const x = (lerp(c.prevX, c.x, alpha) - v.left) * s;
      const y = (lerp(c.prevY, c.y, alpha) - v.top) * s;
      const m = 30 * s;
      if (x < -m || y < -m || x > v.width + m || y > v.height + m) continue;
      // Стоит без дела — придвинут к опоре (стена, прилавок): с тенью и подписью.
      // За казённой мебелью — на своём табурете или койке.
      // Тот же тик логики — та же поза: только на новом месте.
      let posed = pixels ? this.posed.get(c) ?? null : null;
      if (posed && (posed.now !== now || clock - posed.clock > POSED_MAX || !posedAlive(posed.pawn))) posed = null;
      const r = posed ? posed.rest : c.placed ?? (pixels && !c.dragging ? this.rests.update(c, now) : null);
      if (posed) this.flash?.again(c);
      else this.flash?.update(c);
      const h = c.draggedBy;
      const z = y + (r ? r.dy * s : 0);
      shown.push({ c, x: x + (r ? r.dx * s : 0), y: z, z: h ? haulDepth(z, (lerp(h.prevY, h.y, alpha) - v.top) * s, 7 * s) : z, posed, rest: r });
    }
    shown.sort((a, b) => a.z - b.z);
    const W = PAWN.walk;
    pixelFrameStart();
    // Козлы оцепления — вперемешку с пешками по глубине: кто дальше их опоры, того они закрывают.
    const props = this.props;
    let next = 0;
    const standing = (until: number): void => {
      if (!props) return;
      for (; next < props.list.length; next++) {
        const p = props.list[next];
        if ((p.y - v.top) * s - W.foot.y * ps > until) return;
        if (pass !== 'all') {
          const r = this.roofAlpha?.(p.x, p.y) ?? 0;
          if (pass === 'under' ? r <= 0 || r >= 1 : r > 0) continue;
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        props.draw(ctx, v, next);
        // Предмет оставил свои оси — следующая пешка ушла бы с экрана (тень и подпись остались бы).
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      }
    };
    for (const { c, x: gx, y: gy, posed, rest } of shown) {
      standing(gy);
      ctx.globalAlpha = c.visible ? 1 : 0.4;
      if (posed) {
        if (posed.glow && c.visible) this.glows.push({ x: lerp(c.prevX, c.x, alpha), y: lerp(c.prevY, c.y, alpha), color: posed.glow });
        if (c.isPlayer) this.playerRing(ctx, gx, gy, s, ps);
        if (posed.shadow) this.shadow(ctx, c, gx, gy, v, ps);
        drawDust(ctx, c, gx, gy, ps, Math.hypot(c.gaitVx, c.gaitVy), CHARACTER.runSpeed);
        this.putPosed(ctx, c, posed, gx, gy, s);
        if (c.luggage && posed.bag === 'ground') drawLuggage(ctx, c.luggage, gx, gy, ps);
        if (c.bound > 0) this.fingers(ctx, c, v, s, alpha);
        continue;
      }
      // Сторона — по походке (идёт — по ходу, боком — профилем; целится или стоит — куда смотрит).
      // Спящий лежит лицом к нам.
      const look = this.lookOf(c);
      // Светящееся снаряжение (визор, энергия брони) — в свет ночи (Lighting.pawnGlows).
      const glows = pixelSpecOf(look).glow;
      const glow = glows ? rgb(glows) : null;
      if (glow && c.visible) this.glows.push({ x: lerp(c.prevX, c.x, alpha), y: lerp(c.prevY, c.y, alpha), color: glow });
      // Мимика: лежит без сознания или спит — глаза закрыты, иначе моргает; говорит — рот открывается.
      const F = PAWN.face;
      const period = F.blink.every[0] + ((c.pid * 0.6180339) % 1) * (F.blink.every[1] - F.blink.every[0]);
      const bed = bedOf(c);
      look.blink = c.downed || c.asleep || !!bed || c.nap || c.melee.ko > now || (now + c.pid * 0.37) % period < F.blink.time;
      look.talk = !look.blink && isTalking(c, now) && Math.floor(now / F.talk.period + c.pid) % 2 === 0;
      const reloading = c.reloadUntil > now;
      // Тяжело ранен — лежит; нокаут — лежит на боку, над головой звёздочки.
      if (c.downed) {
        this.downedBody(ctx, c, look, gx, gy, s, now, v, alpha);
        continue;
      }
      if (c.melee.flight && c.melee.flight.until > now) {
        this.flightBody(ctx, c, look, gx, gy, s, ps, now);
        continue;
      }
      if (c.melee.ko > now || c.melee.fell > now) {
        this.koBody(ctx, c, look, gx, gy, s, ps, now);
        continue;
      }
      // Нырок: летит и лежит плашмя (фасолина — только крен и присед, ниже).
      if (stretched(c) && isPixelStyle()) {
        this.diveBody(ctx, c, look, gx, gy, s, ps, now);
        continue;
      }
      if (c.isPlayer && !(c.asleep && c.sleepAt)) this.playerRing(ctx, gx, gy, s, ps);
      // Шаг: фаза по пройденному пути (полупериод синуса — один шаг), корпус подпрыгивает на каждом
      // шаге; наклон в сторону движения по горизонтали, при ходьбе вверх/вниз — покачивание в такт.
      const walking = isWalking(c);
      const an = animOf(c, now, walking, c.aiming || c.recoil > W.aimRecoil);
      // Спит на кровати — лежит на ней по её оси (не на клетке рядом).
      if (an.kind === 'sleep' && bed) {
        this.bedSleeper(ctx, c, look, (bed.x - v.left) * s, (bed.y - v.top) * s, bed.head ?? (bed.w >= bed.h ? (c.id % 2 ? 'E' : 'W') : 'N'), ps, now, v);
        continue;
      }
      // За прилавком ног не видно — и тени под ними.
      const shadow = !!c.placed || this.rests.at(c)?.cut == null;
      if (shadow) this.shadow(ctx, c, gx, gy, v, ps);
      drawDust(ctx, c, gx, gy, ps, Math.hypot(c.gaitVx, c.gaitVy), CHARACTER.runSpeed);
      const lying = an.kind === 'sleep' || an.kind === 'ko';
      const dir = lying ? 'S' : slideDir(c) ?? (c.placed && !walking ? pawnDir(c.placed.angle) : c.bodyDir);
      const speed = Math.hypot(c.gaitVx, c.gaitVy);
      const amt = walking ? Math.min(1, speed / CHARACTER.walkSpeed) : 0;
      const phase = (c.stride / W.stride) * Math.PI;
      const sn = Math.sin(phase);
      // Хромает — шаг неровный: подскок на одной ноге сильнее, корпус кренится; строевой шаг — чётче и выше.
      const limping = walking && c.limpUntil > now;
      const marching = walking && c.marching;
      const bobMul = limping ? (sn > 0 ? PAWN.anim.limp.hard : PAWN.anim.limp.soft) : marching ? PAWN.anim.march.bob : walking && c.task === 'panic' ? PAWN.anim.panic.bob : 1;
      const bob = Math.abs(sn) * W.bob * amt * bobMul + an.lift;
      const horiz = speed > 0 ? Math.abs(c.gaitVx) / speed : 0;
      // Получил удар — дёрнулся от него (наклон и сдвиг), на миг вспыхнул.
      const fl = flinchOf(c, now);
      const lean = (walking ? Math.max(-W.leanMax, Math.min(W.leanMax, (c.gaitVx / CHARACTER.runSpeed) * W.lean)) + sn * W.sway * amt * (1 - horiz) + (limping ? sn * PAWN.anim.limp.lean : 0) + an.lean : an.lean) + fl.lean + c.heftLean + dashLean(c);
      // Поворот вокруг точки у ног: ступни на земле, корпус наклоняется.
      const footY = W.foot.y * ps;
      const cs = Math.cos(lean);
      const si = Math.sin(lean);
      // Присел — ниже ростом (сжат по вертикали к ступням).
      // В траншее — ещё ниже (по пояс за бруствером), ступни скрыты.
      // На колене после пули в ногу (попадания телом) — тоже ниже.
      const k = (c.crouch || c.kneelUntil > now ? CROUCH.squash : 1) * (c.trench ? TRENCH.squash : 1) * an.squash;
      // Ствол: целится или стоит — куда смотрит, идёт без прицела — по ходу; в ударе и блоке — куда смотрит.
      const swing = c.weapon ? meleeSwing(c, now) : null;
      const hold = swing || c.dash?.kind === 'slide' || c.melee.engaged || pawnDir(c.facing) === dir || !walking ? c.facing : Math.atan2(c.gaitVy, c.gaitVx);
      // Смотрит от нас — оружие (и кулаки) за спиной, иначе — в руках перед собой. Лежащему — ничего.
      const fists = fistsShown(c, now);
      const hand = c.weapon || fists ? handColor(look) : null;
      const armed = (!!c.weapon || fists) && !lying;
      // Вспышка от попадания (любой урон — hurtFlash, удар в ближнем бою — flinch): та же пешка ещё раз «на свет».
      const flash = Math.max(fl.flash, hurtFlash(c, now));
      // Дальше — в осях пешки: x = 0 у её центра, y — центр над землёй с подъёмом шага.
      const x = 0;
      let y = -footY - bob * ps;
      if (isPixelStyle()) {
        // Пиксельная пешка: ноги, руки и оружие — в спрайте; крен — поворотом всей пешки у подошв.
        const P = this.pixelStanding(ctx, c, look, gx, gy, s, ps, now, an, fl, walking, lying, dir, hold, swing, fists, hand, armed, reloading, flash, marching ? sn : 0, speed);
        // Спрайт ещё собирается — тень без хозяина не нужна.
        if (P && shadow && this.raysCast && P.pawn.body === EMPTY && this.feetCount > 0) this.feetCount--;
        if (c.luggage && P?.bag === 'ground' && !lying) drawLuggage(ctx, c.luggage, gx, gy, ps);
        if (c.bound > 0) this.fingers(ctx, c, v, s, alpha);
        // Следующие кадры этого тика рисуют ту же позу; с ношей, спящему и оглушённому — всё как есть.
        if (P && !P.pawn.stale && !c.nap && !c.carrying && !c.cart && c.stunUntil <= now) {
          P.now = now;
          P.clock = clock;
          P.glow = glow;
          P.shadow = shadow;
          P.rest = rest;
          continue;
        }
        ctx.setTransform(1, 0, 0, 1, gx, gy + footY);
        y = -footY;
      } else {
        ctx.setTransform(cs, si, -si * k, cs * k, gx + an.dx * ps + fl.dx * s, gy + footY + (an.drop + an.dy) * ps + fl.dy * s);
        const gun = c.weapon ? gunStateOf(c.weapon, now - c.lastFired, c.mag, reloading, GUN) : undefined;
        if (an.feet && !c.trench) drawFeet(ctx, dir, look, ps, walking ? phase : null, amt, marching ? PAWN.anim.march.lift : 1);
        if (armed && dir === 'N') {
          if (fists) drawFists(ctx, c, x, y, s, now, hand!);
          else drawWeapon(ctx, c, x, y, s, reloading, hold, hand, swing, gun);
        }
        drawPawnCached(ctx, look, x, y, ps, dir);
        if (flash > 0) {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = (c.visible ? 1 : 0.4) * flash;
          drawPawnCached(ctx, look, x, y, ps, dir);
          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = c.visible ? 1 : 0.4;
        }
        if (lying) {
          if (c.asleep) {
            drawBlanket(ctx, c, x, y, ps);
            drawSleepZ(ctx, c, x, y, ps, now);
          }
        } else if (!drawSceneAct(ctx, c, look, x, y, ps, dir, now) && !drawHandProps(ctx, c, look, x, y, ps, dir, now) && armed && dir !== 'N') {
          if (fists) drawFists(ctx, c, x, y, s, now, hand!);
          else drawWeapon(ctx, c, x, y, s, reloading, hold, hand, swing, gun);
        }
        if (!lying) drawGestureHands(ctx, c, look, x, y, ps, dir, now);
        if (!lying) drawWorkHands(ctx, c, look, x, y, ps, dir, now);
        if (!lying) drawActionHands(ctx, c, look, x, y, ps, dir, now, marching ? sn : 0);
        if (!lying) drawCustodyHands(ctx, c, look, x, y, ps, dir);
      }
      // Заснул за столом в баре.
      if (c.nap && !lying) drawSleepZ(ctx, c, x, y, ps, now);
      if (c.luggage && !pixels && !lying) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        drawLuggage(ctx, c.luggage, gx, gy, ps);
        ctx.setTransform(1, 0, 0, 1, gx, gy + footY);
      }
      // Курьер несёт коробку перед собой.
      if (c.carrying) {
        const bx = x + Math.cos(hold) * 6 * ps;
        const by = y + 4 * ps + Math.sin(hold) * 3 * ps;
        ctx.fillStyle = RENDER.effects.box;
        ctx.strokeStyle = PAWN.outline;
        ctx.lineWidth = Math.max(1, 1.1 * ps);
        ctx.fillRect(bx - 5 * ps, by - 4 * ps, 10 * ps, 8 * ps);
        ctx.strokeRect(bx - 5 * ps, by - 4 * ps, 10 * ps, 8 * ps);
        ctx.fillStyle = RENDER.effects.boxTape;
        ctx.fillRect(bx - 0.8 * ps, by - 4 * ps, 1.6 * ps, 8 * ps);
      }
      // Докер толкает тележку с ящиками перед собой.
      if (c.cart) {
        const tx = x + Math.cos(hold) * 14 * ps;
        const ty = y + 3 * ps + Math.sin(hold) * 8 * ps;
        const G = SUPPLY_LOOK;
        ctx.strokeStyle = PAWN.outline;
        ctx.lineWidth = Math.max(1, 1.1 * ps);
        ctx.fillStyle = G.wheel;
        ctx.fillRect(tx - 9 * ps, ty + 4 * ps, 4 * ps, 3 * ps);
        ctx.fillRect(tx + 5 * ps, ty + 4 * ps, 4 * ps, 3 * ps);
        ctx.fillStyle = G.cart;
        ctx.fillRect(tx - 10 * ps, ty - 2 * ps, 20 * ps, 7 * ps);
        ctx.strokeRect(tx - 10 * ps, ty - 2 * ps, 20 * ps, 7 * ps);
        for (let k = 0; k < c.load.length; k++) {
          // Ряды по два ящика друг на друге, пятый — сверху по центру тележки (не заслоняет лицо докера).
          const row = Math.floor(k / 2);
          const cx = row < 2 ? tx - 5.5 * ps + (k % 2) * 11 * ps : tx;
          const cy = ty - 4 * ps - row * 5 * ps;
          ctx.fillStyle = G.crate;
          ctx.fillRect(cx - 4 * ps, cy - 3 * ps, 8 * ps, 6 * ps);
          ctx.strokeRect(cx - 4 * ps, cy - 3 * ps, 8 * ps, 6 * ps);
          ctx.fillStyle = G.goods[c.load[k].item]?.[0] ?? G.crateTape;
          ctx.fillRect(cx - 1.5 * ps, cy - 1 * ps, 3 * ps, 2 * ps);
        }
      }
      // Оглушён дубинкой — голубые искры вокруг головы.
      if (c.stunUntil > now) {
        const hy = y + PAWN.head.y * ps;
        ctx.strokeStyle = RENDER.entity.stun;
        ctx.lineWidth = Math.max(1, s * 1.2);
        ctx.beginPath();
        for (let k = 0; k < 3; k++) {
          const a = now * 9 + (k * Math.PI * 2) / 3;
          const r = PAWN.head.r * ps;
          ctx.moveTo(x + Math.cos(a) * r * 1.2, hy + Math.sin(a) * r * 0.6);
          ctx.lineTo(x + Math.cos(a + 0.5) * r * 1.45, hy + Math.sin(a + 0.5) * r * 0.75);
        }
        ctx.stroke();
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    standing(Infinity);
    pixelFrameEnd();
    ctx.globalAlpha = 1;
  }

  /** Светящееся снаряжение видимых пешек этого кадра (точка мира и цвет) — для Lighting.pawnGlows. */
  readonly glows: PawnGlow[] = [];
  /** Тени пешек кладёт видеокарта (лучи, world/rays): здесь — только кто где стоит (feet, FEET чисел на пешку); задаёт Game. */
  raysCast = false;
  readonly feet = new Float32Array(MAX_FEET * FEET);
  feetCount = 0;
  private readonly rec = new HandRecorder();
  private readonly frame = newFrame();
  /** Готовые позы пешек: между тиками логики кадры рисуют их же. */
  private readonly posed = new WeakMap<Character, Posed>();
  /** Кто сейчас бежит (пиксельные пешки: порог бега с запасом). */
  private readonly runners = new WeakMap<Character, boolean>();

  /**
   * Пиксельная пешка стоя (идёт, бежит, присела, сидит, в траншее): кадр — ноги по фазе шага, руки к оружию или к
   * делу (те же анимации poses.ts — записью вместо рисования), ствол по позе оружия. Лежит (спит, нокаут) — спрайт
   * на боку. Подскок в шаг и бег, выпад и отброс — всей пешкой, плавно (pixelPawn.bodyOffset); дыхание — кадром;
   * крен (pixelLean: по ходу на скорости, покачивание в такт пиксельным ногам, хромота, удары) — поворотом всей пешки у
   * подошв.
   */
  private pixelStanding(
    ctx: CanvasRenderingContext2D, c: Character, look: PawnLook, gx: number, gy: number, s: number, ps: number, now: number,
    an: PawnAnim, fl: { dx: number; dy: number; lean: number }, walking: boolean, lying: boolean, dir: PawnDir, hold: number,
    swing: MeleeSwing | null, fists: boolean, hand: string | null, armed: boolean, reloading: boolean, flash: number, sn: number, speed: number,
  ): Posed | null {
    if (lying) {
      const a = (c.id % 2 ? 1 : -1) * (Math.PI / 2);
      ctx.setTransform(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), gx, gy);
      drawPawnSprite(ctx, look, 0, -2 * ps, ps, 'S');
      if (c.asleep) drawBlanket(ctx, c, 0, -2 * ps, ps);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (c.asleep) drawSleepZ(ctx, c, gx, gy - 6 * ps, ps, now);
      return null;
    }
    let P = this.posed.get(c);
    if (!P) {
      P = { now: NaN, clock: 0, frame: newFrame(), pawn: newPosed(), dx: 0, dy: 0, flash: 0, glow: null, shadow: true, rest: null, bag: 'none' };
      this.posed.set(c, P);
    }
    P.now = NaN;
    const f = P.frame;
    f.hands.length = 0;
    f.sticks.length = 0;
    f.boxes.length = 0;
    f.bag = null;
    f.gun = null;
    f.reload = false;
    // Восемь сторон: вполоборота — повёрнутый рисунок спереди или сзади; ноги — по ходу, даже если корпус смотрит на цель.
    const slide = c.dash?.kind === 'slide';
    let turn = slide ? 0 : VIEW_TURN[c.view];
    if (!slide) dir = VIEW_DIR[c.view];
    f.dir = dir;
    f.turn = turn;
    f.legDir = walking && !slide && c.legView !== c.view ? VIEW_DIR[c.legView] : null;
    f.legTurn = f.legDir ? VIEW_TURN[c.legView] : 0;
    // Моргание и речь — пиксели поверх лица (спиной лица не видно — их и нет).
    f.blink = !!look.blink;
    f.talk = !!look.talk;
    // Бег — с запасом в обе стороны (без мигания шаг/бег на пороге скорости).
    const R0 = CHARACTER.runSpeed;
    const was = this.runners.get(c) ?? false;
    const run = walking && (was ? speed > R0 * PIXEL.runTo : speed > R0 * PIXEL.runFrom);
    if (run !== was) this.runners.set(c, run);
    // Присед, стойка, удар, попадание, рывок (entities/pixel/combatPose.ts) — вместо обычных ног.
    const pose = this.combat.update(c, an, walking, run, now);
    f.legs = pose.legs || (an.kind === 'sit' ? 'sit' : walking ? (run ? 'run' : 'walk') : 'stand');
    f.hunch = pose.hunch;
    f.exact = c.isPlayer;
    // Удар — плечи поворачиваются, ноги стоят, куда стояли; рывок вбок — ноги по ходу.
    const twist = slide || pose.view >= 0 ? c.view : twisted(c.view, pose.twist);
    if (twist !== c.view) {
      f.turn = turn = VIEW_TURN[twist];
      f.legDir ??= dir;
      if (f.legDir === dir) f.legTurn = VIEW_TURN[c.view];
    }
    // Вертушка, бросок — повернулся весь.
    if (pose.view >= 0) {
      f.dir = dir = VIEW_DIR[pose.view];
      f.turn = turn = VIEW_TURN[pose.view];
      f.legDir = null;
    }
    if (pose.legView >= 0) {
      f.legDir = VIEW_DIR[pose.legView];
      f.legTurn = VIEW_TURN[pose.legView];
    }
    // Цикл ног — по пройденному пути (два шага на цикл), бег — шире и реже.
    const own = f.legs === 'sneak' ? STANCE.sneak : (f.legs === 'haul' || f.legs === 'led') && walking ? STANCE[f.legs] : null;
    const sneak = own !== null;
    const n = f.legs === 'run' ? PIXEL.runFrames : own ? own.frames : PIXEL.walkFrames;
    const len = f.legs === 'run' ? PIXEL.cycle.run : own ? own.cycle : PIXEL.cycle.walk;
    // Пятится — тот же шаг задом наперёд.
    const fwd = (((c.stride / len) % 1) + 1) % 1;
    const phase = c.backstep ? 1 - fwd : fwd;
    // Стоит — дышит: на выдохе корпус на пиксель ниже (кадр 1).
    f.frame = f.legs === 'walk' || f.legs === 'run' || sneak ? Math.min(n - 1, Math.floor(phase * n)) : pose.legs ? pose.frame : f.legs === 'stand' && breathing(now, c.id) ? 1 : 0;
    const [bx, by] = bodyOffset(f.legs, phase);
    f.bodyX = bx;
    f.bodyY = by;
    f.cut = c.trench ? PIXEL.trenchCut : null;
    f.lean = pixelLean(c, an, fl.lean * STANCE.hit.tilt, walking, speed, phase, now) + pose.lean;
    // Боевая поза гнётся сама: крен — в пределах сдвига строк, чтобы пиксели не мылились в повороте.
    if (pose.legs) f.lean = Math.max(-STANCE.lean, Math.min(STANCE.lean, f.lean));
    // Стоит вольно: прислонился, опёрся, переступил, оглянулся (entities/pixel/restPose.ts).
    const rest = an.kind === 'stand' && f.legs === 'stand' ? this.rests.at(c) : null;
    f.rest = rest?.legs ?? '';
    f.sink = rest?.sink ?? pose.sink;
    f.sway = rest?.sway ?? 0;
    // Капюшон и накидка в профиль — одним рисунком с головой: не оборачивается.
    f.look = rest && !((dir === 'E' || dir === 'W') && pixelSpecOf(look).cape) ? rest.look : 0;
    f.over = false;
    f.desk = !!rest && rest.cut !== null;
    if (rest) {
      f.lean += rest.lean;
      if (rest.cut !== null) f.cut = rest.cut;
    }
    f.blood = bloodOn(c);
    const R = this.rec;
    R.reset();
    const busy = drawSceneAct(R.ctx, c, look, 0, 0, 1, dir, now) || drawHandProps(R.ctx, c, look, 0, 0, 1, dir, now);
    drawGestureHands(R.ctx, c, look, 0, 0, 1, dir, now);
    drawWorkHands(R.ctx, c, look, 0, 0, 1, dir, now);
    drawActionHands(R.ctx, c, look, 0, 0, 1, dir, now, sn);
    if (fists && hand) drawFists(R.ctx, c, 0, 0, 1 / PAWN.scale, now, hand, true);
    R.into(f);
    // Тащит раненого — руки заняты, ствол за спиной; игрок целится — держит тело одной рукой.
    const haul = haulOf(c);
    if (haul) haulHands(f, haul, dir, turn, handColor(look));
    // В наручниках — руки за спиной; застёгивает — обе руки заняты.
    const fit = fitting(c);
    if (c.bound > 0) boundHands(f, c.bound, dir, turn, handColor(look));
    if (c.weapon && armed && !busy && !fists && !haul && !fit) {
      const w = WEAPONS[c.weapon];
      const u = reloading && w.reload ? Math.min(1, Math.max(0, 1 - (c.reloadUntil - now) / w.reload)) : -1;
      STEP.phase = phase;
      STEP.amt = walking ? Math.min(1, speed / CHARACTER.walkSpeed) : 0;
      f.gun = gunStance(c, hold, dir, turn, swing, STEP, u);
      // Затвор ходит, помпа передёргивается, вынутого магазина и выпущенной ракеты в стволе нет.
      if (f.gun) f.gun.state = gunStateOf(c.weapon, now - c.lastFired, c.mag, magOut(u), GUN);
      if (f.gun && u >= 0) {
        // Перезарядка: левая рука — к поясу за магазином и к горловине (по стойке, а не по позе фасолины).
        const h = reloadHand(f.gun, dir, turn, u);
        f.hands.length = 0;
        f.boxes.length = 0;
        f.hands.push({ x: h.x, y: h.y, color: handColor(look) });
        if (h.mag) f.boxes.push({ x: h.x - 1, y: h.y - 3, w: 2, h: 3, color: magColor(c.weapon) ?? PAWN.anim.reload.mag });
        f.reload = true;
      }
    }
    if (c.dragging && !haul) haulOne(f, c.dragging.x - c.x, c.dragging.y - c.y, handColor(look));
    // Держит задержанного выше локтя; ствол — в другой руке.
    const led = fit ? null : heldBy(c);
    if (fit) fitHands(f, c, fit, handColor(look), now, lowOf(fit, now));
    if (led) {
      const g = leadHand(f, c, led, handColor(look), now, this.grips.get(c) ?? { x: 0, y: 0, color: '' });
      if (g) this.grips.set(c, g);
      else this.grips.delete(c);
    }
    const torch = this.flash && !c.dragging && !fit ? this.torchHand(f, c, busy, look, rest) : null;
    // На корточках без дела — ладони на коленях.
    if (pose.legs === 'slide') slideHand(f, handColor(look), c.dash?.t ?? 0);
    if (pose.legs === 'squat' && !busy && !torch && !f.gun && !f.hands.length && dir !== 'N') kneeHands(f, handColor(look));
    // С чемоданом руки от скуки не складывают.
    if (rest && !c.luggage && (!f.gun || f.gun.one)) {
      const side = dir === 'E' || dir === 'W';
      const used = torch ? (f.gun ? null : torch) : f.gun ? (side || (dir === 'S') === (turn >= 0) ? 'A' : 'B') : f.hands.length > 1 ? null : f.hands.length ? (side || f.hands[0].x < PIXEL.cx ? 'A' : 'B') : undefined;
      if (used !== null) f.over = this.rests.pushArms(c, rest, now, f.hands, used ?? null, handColor(look));
      if (this.rests.wiping(c, rest, now) && f.hands.length) {
        const h = f.hands.find((q) => q.arm === (side ? 'A' : 'B'));
        if (h) f.boxes.push({ x: h.x - 2, y: h.y + 1, w: 4, h: 1, color: REST.cloth });
      }
    }
    // Чемодан — в свободной руке; сидит или занят обеими руками — у ног.
    P.bag = c.luggage ? carryBag(f, c.luggage, handColor(look), walking, phase, c.bound > 0, busy) : 'none';
    // Выпад, отброс от попадания, кивок — всей пешкой, плавно.
    P.dx = an.dx * PAWN.scale + fl.dx + pose.dx;
    P.dy = an.dy * PAWN.scale + fl.dy + pose.dy;
    P.flash = flash;
    poseFrame(look, f, P.pawn);
    this.putPosed(ctx, c, P, gx, gy, s);
    return P;
  }

  /** Кисти конвоиров на рукавах задержанных (custody.leadHand). */
  private readonly grips = new WeakMap<Character, Grip>();
  /** Задержанный нарисован поверх своего конвоира — пальцы того на рукаве. */
  private fingers(ctx: CanvasRenderingContext2D, c: Character, v: View, s: number, alpha: number): void {
    const h = c.law.handler;
    if (!h || heldBy(h) !== c || h.y > c.y) return;
    const g = this.grips.get(h);
    if (g) drawFingers(ctx, (lerp(h.prevX, h.x, alpha) - v.left + g.x) * s, (lerp(h.prevY, h.y, alpha) - v.top + g.y) * s, s, g.color);
  }

  /** Готовая поза — на экран; вспышка от попадания — та же пешка ещё раз «на свет». */
  private putPosed(ctx: CanvasRenderingContext2D, c: Character, P: Posed, gx: number, gy: number, s: number): void {
    const sx = gx + P.dx * s;
    const sy = gy + P.dy * s;
    putFrame(ctx, P.pawn, sx, sy, s);
    if (P.flash <= 0) return;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = (c.visible ? 1 : 0.4) * P.flash;
    putFrame(ctx, P.pawn, sx, sy, s);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = c.visible ? 1 : 0.4;
  }

  /**
   * Фонарик на этом кадре: в свободной руке (вторая — с дубинкой или пистолетом), под стволом у двуручного; руки заняты делом —
   * убран. Кому светят в лицо, заслоняется. Вернёт занятую руку.
   */
  private torchHand(f: PixelFrame, c: Character, busy: boolean, look: PawnLook, rest: Rest | null): 'A' | 'B' | null {
    const F = this.flash!;
    const on = F.at(c) > 0;
    const side = f.dir === 'E' || f.dir === 'W';
    const mx = (x: number): number => (f.dir === 'W' ? 2 * PIXEL.cx + 1 - x : x);
    if (!on) {
      if (busy || f.gun || f.hands.length || f.dir === 'N' || !F.dazzled(c)) return null;
      // Свет в лицо: ладонь козырьком у глаз.
      const arm = side || f.turn < 0 ? 'A' : 'B';
      f.hands.push({ x: side ? mx(17.5) : arm === 'A' ? 8.5 : 16.5, y: 8, color: handColor(look), arm });
      return arm;
    }
    const dx = (rest?.dx ?? 0) + handShift(f) * PIXEL.unit;
    // Присел, опёрся — корпус с руками ниже.
    const dy = (rest?.dy ?? 0) + bodyDrop(f) * PIXEL.unit;
    if (f.gun && !f.gun.one) {
      const w = WEAPON_SPRITES[f.gun.id];
      const [x, y] = gunPoint(w.muzzle, f.gun.x, f.gun.y, f.gun.ang, f.gun.flip, f.gun.len);
      F.hold(c, x, y + 1, f.dir !== 'N', dx, dy);
      return null;
    }
    if (busy || f.reload || (!f.gun && f.hands.length)) {
      F.busy(c);
      return null;
    }
    const L = FLASHLIGHT.look;
    // С оружием — вторая рука; без него — ближняя к той стороне, куда светит.
    const gun = f.gun ? (side || (f.dir === 'S') === (f.turn >= 0) ? 'A' : 'B') : null;
    const arm: 'A' | 'B' = gun ? (gun === 'A' ? 'B' : 'A') : side ? 'A' : f.dir === 'S' ? (f.turn < 0 ? 'A' : 'B') : f.turn < 0 ? 'A' : 'B';
    if (f.dir === 'N') {
      // Спиной к нам: рука впереди корпуса — её не видно.
      F.hold(c, arm === 'A' ? 8 : 17, 9, false, dx, dy);
      return null;
    }
    const color = handColor(look);
    if (side) {
      f.hands.push({ x: mx(19.5), y: 17.5, color, arm });
      f.boxes.push({ x: f.dir === 'W' ? mx(22) - 1 : 20, y: 16, w: 3, h: 2, color: L.body }, { x: f.dir === 'W' ? mx(23) - 1 : 23, y: 16, w: 1, h: 2, color: L.lens });
      F.hold(c, mx(23.5), 17, true, dx, dy);
      return arm;
    }
    const x = arm === 'A' ? 7.5 : 17.5;
    f.hands.push({ x, y: 19, color, arm });
    f.boxes.push({ x: x - 1 + f.turn, y: 19.5, w: 2, h: 3, color: L.body }, { x: x - 1 + f.turn, y: 22.5, w: 2, h: 1, color: L.lens });
    F.hold(c, x + f.turn, 23, true, dx, dy);
    return arm;
  }

  /** Фонарики (ставит Game); null — листы и меню. */
  flash: Flashlights | null = null;

  /** Присед, стойки, удары, рывки. */
  private readonly combat = new CombatPoses();

  /** Позы стоящих без дела; опоры карты ставит игра (Game). */
  readonly rests = new RestPoses();

  /** Выделение игрока — эллипс у ног. */
  private playerRing(ctx: CanvasRenderingContext2D, gx: number, gy: number, s: number, ps: number): void {
    ctx.strokeStyle = PAWN.playerRing;
    ctx.lineWidth = Math.max(1, s * 1.3);
    ctx.beginPath();
    ctx.ellipse(gx, gy + PAWN.shadow.y * ps, (PAWN.shadow.rx + 3) * ps, (PAWN.shadow.ry + 1.8) * ps, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  /** Нырок: тень под телом, само тело вытянуто по ходу (entities/dashPose.ts). */
  private diveBody(ctx: CanvasRenderingContext2D, c: Character, look: PawnLook, gx: number, gy: number, s: number, ps: number, now: number): void {
    if (c.isPlayer) this.playerRing(ctx, gx, gy, s, ps);
    drawPawnShadow(ctx, gx, gy, ps);
    const f = this.frame;
    f.blink = !!look.blink;
    f.talk = !!look.talk;
    f.blood = bloodOn(c);
    f.exact = c.isPlayer;
    drawDive(ctx, c, look, f, gx, gy, s);
    const flash = hurtFlash(c, now);
    if (flash <= 0) return;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = (c.visible ? 1 : 0.4) * flash;
    drawDive(ctx, c, look, f, gx, gy, s);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = c.visible ? 1 : 0.4;
  }

  /** Тело c — как упало (entities/dolls.ts); ствол лежит рядом, пока его. */
  private fallen(ctx: CanvasRenderingContext2D, c: Character, look: PawnLook, gx: number, gy: number, s: number, now: number, tug: Tug | null = null): void {
    const fall = c.fall ?? (c.fall = newFall(c, -1e9, c.fallAng, 60, null));
    drawDoll(ctx, fall, look, gx, gy, s, c.x, c.y, now, this.map, true, fall.weapon === c.weapon ? fall.weapon : null, tug);
  }

  /** Летит от броска: через бедро — кувырком, от прохода в ноги — плашмя на спину; тень остаётся на земле. */
  private flightBody(ctx: CanvasRenderingContext2D, c: Character, look: PawnLook, gx: number, gy: number, s: number, ps: number, now: number): void {
    const f = c.melee.flight!;
    const k = Math.max(0, Math.min(1, (now - f.at) / (f.until - f.at)));
    if (c.isPlayer) this.playerRing(ctx, gx, gy, s, ps);
    drawPawnShadow(ctx, gx, gy, ps);
    const over = f.strike.throws === 'hip';
    const a = f.turn * (over ? (1.5 + 2 * (f.strike.toss?.turns ?? 0)) * Math.PI * k : (Math.PI / 2) * Math.min(1, k * 1.5));
    const h = 4 * f.h * k * (1 - k) + (over ? 5 : 3) * (1 - k);
    ctx.setTransform(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), gx, gy - h * s);
    drawPawnSprite(ctx, look, 0, -2 * ps, ps, VIEW_DIR[c.view]);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Нокаут: упал и ворочается, над головой кружат звёздочки. Просто сбит с ног — без них. */
  private koBody(ctx: CanvasRenderingContext2D, c: Character, look: PawnLook, gx: number, gy: number, s: number, ps: number, now: number): void {
    const K = MELEE_LOOK.ko;
    this.fallen(ctx, c, look, gx, gy, s, now);
    if (c.melee.ko <= now) return;
    const at = dollSpot(c.fall!, c.x, c.y, now, this.map);
    const hx = gx + at.headX * s;
    const hy = gy + (at.headY - 3) * s;
    ctx.fillStyle = K.star;
    ctx.strokeStyle = PAWN.outline;
    ctx.lineWidth = Math.max(1, 0.8 * s);
    for (let k = 0; k < K.stars; k++) {
      const t = now * K.spin + (k * Math.PI * 2) / K.stars;
      const sx = hx + Math.cos(t) * 8 * ps;
      const sy = hy + Math.sin(t) * 3 * ps - 3 * ps;
      const r = (1.8 + 0.5 * Math.sin(t * 2)) * ps;
      ctx.beginPath();
      for (let j = 0; j < 8; j++) {
        const rr = j % 2 ? r * 0.42 : r;
        const aa = (j * Math.PI) / 4 + t;
        if (j) ctx.lineTo(sx + Math.cos(aa) * rr, sy + Math.sin(aa) * rr);
        else ctx.moveTo(sx + Math.cos(aa) * rr, sy + Math.sin(aa) * rr);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }

  /**
   * Спящий на кровати: пешка в центре кровати, лёжа вдоль неё (горизонтальная кровать — головой влево или вправо
   * по id, вертикальная — головой вверх), под одеялом, дышит; «z» — у головы.
   */
  private bedSleeper(ctx: CanvasRenderingContext2D, c: Character, look: PawnLook, bx: number, by: number, head: 'N' | 'S' | 'E' | 'W', ps: number, now: number, v: View): void {
    const S = PAWN.anim.sleep;
    const horizontal = head === 'E' || head === 'W';
    const a = head === 'E' ? Math.PI / 2 : head === 'W' ? -Math.PI / 2 : head === 'S' ? Math.PI : 0;
    const br = 1 + S.breathe * 0.6 * Math.sin((now / S.period) * Math.PI * 2 + c.id * 2.399);
    const cs = Math.cos(a) * br;
    const si = Math.sin(a) * br;
    ctx.setTransform(cs, si, -si, cs, bx, by);
    drawPawnSprite(ctx, look, 0, -2 * ps, ps, 'S');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (!this.bedCover?.(ctx, v, c)) {
      ctx.setTransform(cs, si, -si, cs, bx, by);
      drawBlanket(ctx, c, 0, -2 * ps, ps);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    drawSleepZ(ctx, c, bx + (horizontal ? (a > 0 ? 1 : -1) * 9 * ps : 0), by + 2 * ps, ps, now);
  }

  /** Лежащий тяжелораненый: как упал, слабо шевелится (лужа — Gore), кольцо — сколько осталось. */
  private downedBody(ctx: CanvasRenderingContext2D, c: Character, look: PawnLook, gx: number, gy: number, s: number, now: number, v: View, alpha: number): void {
    const D = RENDER.entity.downed;
    const h = c.draggedBy;
    // Волокут (entities/haul.ts): тело — за руками тащащего, по местам этого кадра.
    const tug = h ? tugOf(c, h, gx / s + v.left, gy / s + v.top, lerp(h.prevX, h.x, alpha), lerp(h.prevY, h.y, alpha)) : null;
    const litter = c.evacStable ? tug ?? (c.fall ? litterOf(c.fall) : null) : null;
    if (litter?.litter) drawLitter(ctx, litter, gx, gy, s, !!h);
    this.fallen(ctx, c, look, gx, gy, s, now, tug);
    if (litter?.litter) drawStraps(ctx, litter, gx, gy, s);
    // Кольцо и знаки — над телом, а оно тянется за тащащим.
    if (c.fall && isPixelStyle() && (h || litterOf(c.fall))) {
      const at = dollSpot(c.fall, c.x, c.y, now, this.map);
      gx += at.x * s;
      gy += at.y * s;
    }
    const A = HOSPITAL_LOOK.alert;
    // Стабилизирован медиком (несут в больницу) — зелёный крест вместо таймера и «!».
    if (c.evacStable) {
      const k = A.size * 0.45 * s;
      const cy = gy - A.base * s;
      ctx.lineWidth = Math.max(2, 3.2 * s);
      ctx.strokeStyle = A.edge;
      ctx.beginPath();
      ctx.moveTo(gx - k, cy);
      ctx.lineTo(gx + k, cy);
      ctx.moveTo(gx, cy - k);
      ctx.lineTo(gx, cy + k);
      ctx.stroke();
      ctx.lineWidth = Math.max(1, 1.6 * s);
      ctx.strokeStyle = A.stable;
      ctx.stroke();
      return;
    }
    const left = Math.max(0, Math.min(1, (c.downedUntil - now) / Math.max(DOWNED.time, c.downedSpan)));
    const r = D.ringR * s;
    ctx.lineWidth = Math.max(1.5, 1.8 * s);
    ctx.strokeStyle = D.ringBack;
    ctx.beginPath();
    ctx.arc(gx, gy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = D.ring;
    ctx.beginPath();
    ctx.arc(gx, gy, r, -Math.PI / 2, -Math.PI / 2 + left * Math.PI * 2);
    ctx.stroke();
    // Ждёт помощи — над ним по очереди всплывают и тают «!» (как в RimWorld); времени мало — красные.
    if (this.alertScale !== s) {
      this.alertScale = s;
      this.alertFont = `900 ${Math.max(8, Math.round(A.size * s))}px monospace`;
    }
    ctx.font = this.alertFont;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(2, 2.4 * s);
    ctx.strokeStyle = A.edge;
    ctx.fillStyle = left < A.urgentBelow ? A.urgent : A.warn;
    const base = ctx.globalAlpha;
    for (let i = 0; i < A.count; i++) {
      const ph = (now / A.period + i / A.count + c.id * 0.137) % 1;
      const x = gx + (i - (A.count - 1) / 2) * 5 * s;
      const y = gy - (A.base + ph * A.rise) * s;
      ctx.globalAlpha = base * (ph < 0.15 ? ph / 0.15 : 1 - (ph - 0.15) / 0.85);
      ctx.strokeText('!', x, y);
      ctx.fillText('!', x, y);
    }
    ctx.globalAlpha = base;
  }

  /** Таблички (имя, звание или работа) и реплики — entities/NamePlates.ts. */
  drawLabels(ctx: CanvasRenderingContext2D, v: View, list: readonly Character[], alpha: number, dpr: number, now: number, showAll: boolean, player: Character | null = null, hoverX: number | null = null, hoverY: number | null = null): void {
    this.plates.draw(ctx, v, list, alpha, dpr, now, showAll, player, hoverX, hoverY);
  }
}

/** Поза пешки, собранная на тик логики now: кадры до следующего тика рисуют её же (EntityRenderer.drawBodies). */
interface Posed {
  now: number;
  /** Когда собрана, мс: на паузе время логики стоит, а переодеться можно. */
  clock: number;
  frame: PixelFrame;
  pawn: PosedFrame;
  /** Выпад и отброс, px мира. */
  dx: number;
  dy: number;
  flash: number;
  glow: PawnGlow['color'] | null;
  shadow: boolean;
  /** Сдвиг к опоре, стулу или койке. */
  rest: { dx: number; dy: number } | null;
  /** Где чемодан приезжего. */
  bag: BagPlace;
}
/** Дольше стольких мс готовую позу не держим. */
const POSED_MAX = 100;

const drawOrder: { c: Character; x: number; y: number; /** Глубина: по ней порядок. */ z: number; posed: Posed | null; rest: { dx: number; dy: number } | null }[] = [];
/** Пешек в кадре для теней видеокарты, не больше. */
const MAX_FEET = 400;

/** Тени кадра (drawSunShadows): центры на экране парами, уже нарисованные, нынешняя кучка. */
const shadowAt: number[] = [];
const shadowDone: boolean[] = [];
const shadowGroup: number[] = [];
type PawnLookLite = Parameters<typeof bootColor>[0];

/** Шаг для стойки с оружием (общий объект на все пешки). */
const STEP: StanceStep = { phase: 0, amt: 0 };
const GUN: GunState = { act: 0, out: false, empty: false, hot: false };
/** Подкат: свободная рука — ладонью по земле позади (двумя руками держит ствол — нет), мелко дрожит. */
function slideHand(f: PixelFrame, color: string, t: number): void {
  const G = STANCE.slide.hand;
  if ((f.dir !== 'E' && f.dir !== 'W') || f.hands.length || (f.gun && !f.gun.one)) return;
  const x = G.x + (Math.sin(t * G.rate) > 0 ? 1 : 0);
  f.hands.push({ x: f.dir === 'W' ? 2 * PIXEL.cx + 1 - x : x, y: G.y, color, arm: f.gun ? 'B' : 'A' });
}

/** Ладони на коленях сидящего на корточках (координаты рук — без опускания корпуса). */
function kneeHands(f: PixelFrame, color: string): void {
  const K = STANCE.knees;
  const y = K.y - bodyDrop(f);
  if (f.dir === 'S') {
    f.hands.push({ x: PIXEL.cx - K.x + f.turn, y, color, arm: 'A' }, { x: PIXEL.cx + K.x + f.turn, y, color, arm: 'B' });
    return;
  }
  const x = K.side - Math.abs(handShift(f));
  f.hands.push({ x: f.dir === 'W' ? 2 * PIXEL.cx + 1 - x : x, y, color, arm: 'A' });
}

/**
 * Крен пиксельной пешки, рад (PIXEL.lean): на ходу — вперёд по скорости (как у фасолины), покачивание с ноги на ногу
 * в такт пиксельным ногам (phase — доля цикла из двух шагов): идёт вверх/вниз по экрану — сильнее (sway), боком —
 * слегка (rock); хромает — сильнее на больную ногу. Удары, броски, попадания и наклон в разгон и торможение
 * (Character.heftLean) — тот же наклон, что у фасолины, без покачивания стоя и сидя (пиксельная дышит кадром и стоит
 * ровно — чёткие пиксели; толчки в толпе наклон не дают — HEFT.body.dead).
 */
export function pixelLean(c: Character, an: PawnAnim, flinch: number, walking: boolean, speed: number, phase: number, now: number): number {
  // Наклон в разгон и торможение (визуал веса, entities/gait.ts) — и стоя: остановился — корпус ещё качнётся.
  let lean = an.lean - an.sway + flinch + c.heftLean + dashLean(c);
  // Рывок и подкат — свой крен, без покачивания шага.
  if (!walking || c.dash) return lean;
  const L = PIXEL.lean;
  const horiz = speed > 0 ? Math.abs(c.gaitVx) / speed : 0;
  const amt = Math.min(1, speed / CHARACTER.walkSpeed);
  const wave = Math.sin(phase * Math.PI * 2);
  lean += Math.max(-L.forwardMax, Math.min(L.forwardMax, (c.gaitVx / CHARACTER.runSpeed) * L.forward));
  lean += wave * amt * (L.sway * (1 - horiz) + L.rock * horiz);
  if (c.limpUntil > now) lean += wave * PAWN.anim.limp.lean;
  // Пьяного ведёт из стороны в сторону.
  if (c.drunk > 0.2) lean += Math.sin(now * PAWN.anim.bar.reel + c.id) * c.drunk * PAWN.anim.bar.walk;
  return lean;
}

/**
 * Ступни у земли (до пешки — корпус их перекрывает сверху): спереди и сзади — рядом, шагающая
 * приподнята; в профиль — одна впереди, другая позади, выносится вперёд по фазе шага. phase —
 * фаза шага (null — стоит), amt — доля шага от скорости.
 */
export function drawFeet(ctx: CanvasRenderingContext2D, dir: string, look: PawnLookLite, ps: number, phase: number | null, amt: number, liftMul = 1): void {
  const F = PAWN.walk.foot;
  const sn = phase === null ? 0 : Math.sin(phase);
  const cs = phase === null ? 1 : Math.cos(phase);
  ctx.fillStyle = bootColor(look);
  ctx.strokeStyle = PAWN.outline;
  ctx.lineWidth = Math.max(1, PAWN.outlineWidth * 0.8 * ps);
  const side = dir === 'E' || dir === 'W';
  const fwd = dir === 'W' ? -1 : 1;
  for (let i = 0; i < 2; i++) {
    // Ступня 0 опорная в первом шаге (уходит назад), 1 — переносится вперёд и приподнята.
    const k = i === 0 ? 1 : -1;
    const lift = Math.max(0, -k * sn) * F.lift * amt * liftMul;
    const fx = side ? (phase === null ? (i === 0 ? 1.2 : -1.2) : k * cs * F.swing * amt) * fwd : (i === 0 ? -F.dx : F.dx);
    ctx.beginPath();
    ctx.ellipse(fx * ps, -lift * ps, F.rx * ps, F.ry * ps, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

/** Цвет надетого в слоте (шлем, бронежилет) — для пешки; ничего — undefined. */
function gearColor(c: Character, slot: 'head' | 'torso'): string | undefined {
  const id = c.gear[slot];
  // Часть формы рисуется своим рисунком (look.kit), не общим шлемом или плитником.
  return id && !ITEMS[id].gear?.kit ? ITEMS[id].gear?.color : undefined;
}
