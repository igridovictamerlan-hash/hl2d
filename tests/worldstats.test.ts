import { test } from 'vitest';
import { makeSim } from './simHarness';
import type { WorldFeatures } from '../src/core/World';
import { spawnPopulation } from '../src/systems/Population';
import { AI } from '../src/config/ai';
import type { Character } from '../src/entities/Character';
import { cpUnit } from '../src/config/factions';
import { WAR } from '../src/config/war';
import { IMPACT } from '../src/config/impact';
import { SUPPRESS } from '../src/config/tactics';
import { canSeeCircle } from '../src/world/visibility';
import type { RebelBrain } from '../src/ai/brains/RebelBrain';
import { CROWD } from '../src/config/crowd';

/**
 * Аудит живого мира (npm run worldstats; MINUTES — сколько игровых минут, SEED — карта): город целиком,
 * с распорядком дня и уличными драками, как в игре, без игрока. Печатает сводку: кто от чего гибнет,
 * сколько денег и еды у сторон, чем заняты жители, кто стоит на месте и не может дойти, преступность,
 * война. Обычный `npm test` это не запускает.
 */
const RUN = !!process.env.WORLDSTATS;

/** Фронт: счётчики одного КПП отдельно вне наступлений армии и в них (выстрелы, потери, время). */
interface FrontCell { shotsR: number; shotsC: number; deadC: number; deadA: number; downC: number; downA: number; secs: number }
const frontCell = (): FrontCell => ({ shotsR: 0, shotsC: 0, deadC: 0, deadA: 0, downC: 0, downA: 0, secs: 0 });

/** Группа персонажа для сводки. */
function group(c: { faction: string; profession: string | null; gang?: number }): string {
  if (c.gang !== undefined && c.gang >= 0) return 'банда';
  if (c.profession === 'cremator') return 'санитар';
  if (c.faction === 'citizen') return c.profession === 'thief' ? 'вор' : 'горожанин';
  if (c.faction === 'rebel') return c.profession === 'partisan' || c.profession === 'spec_agent' ? 'подполье' : 'армия';
  if (c.faction === 'cp' && (c as { cadet?: unknown }).cadet) return 'курсант';
  return c.faction;
}

const inc = (m: Map<string, number>, k: string, n = 1) => m.set(k, (m.get(k) ?? 0) + n);
const top = (m: Map<string, number>, n = 12) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${v}`).join(', ');

test.skipIf(!RUN)('аудит живого мира', { timeout: 3_600_000 }, () => {
  const minutes = Number(process.env.MINUTES ?? 30);
  // Мир как в игре (core/World.ts, makeSim с game): типы КПП по сиду (CP=classic — прежняя карта аудитов), городская
  // больница, все части мира. Выключатели — переменная =0 (часть мира — WorldFeatures):
  const off = (name: string) => process.env[name] === '0';
  const features: Partial<WorldFeatures> = {
    // LINE — позиционная линия армии; LEDGER — дно у казны и фонда ТС, дотации, оплата привоза.
    line: !off('LINE'),
    ledger: !off('LEDGER'),
    // NEEDS, COMMERCE, RATIONS, BARRACKS, EARNINGS — нужды, торговля, паёк по карточке, казарма, заработок и цены.
    needs: !off('NEEDS'),
    commerce: !off('COMMERCE'),
    rations: !off('RATIONS'),
    barracks: !off('BARRACKS'),
    earnings: !off('EARNINGS'),
    // WORKSHOP=0 — без цеха штаба ТС (смены, план дня, госзаказ).
    workshop: !off('WORKSHOP'),
    // HOUSEHOLDS=0 — прежнее расселение: без достатка, бездомных и добра в шкафах.
    households: !off('HOUSEHOLDS'),
    // REINFORCE=0 — без переброски из Центра (ВС пополняет только академия).
    reinforce: !off('REINFORCE'),
    // RELATIONS=0 — без живых людей (для сравнения: драки, смерти, занятия).
    relations: !off('RELATIONS'),
    // LOCKS=0 — двери без замков (как до замков: любой входит в любой дом).
    locks: !off('LOCKS'),
    // HOODS=0 — прежняя жизнь без районов (прогулки по всему городу, площадь — любимое место, Арбат заселяется первым).
    hoods: !off('HOODS'),
    // HOSPITAL=0 — без медслужбы и больницы (лежащие истекают кровью за 20 с, раненые ВС бегут к Управе; здание остаётся).
    hospital: !off('HOSPITAL'),
    // RESPONSE=0 — без операций ВС (оцепление, группы реагирования, бандиты из укрытий), конвой — следом, как прежде.
    response: !off('RESPONSE'),
    escortHold: !off('RESPONSE'),
    // PURSUIT=0 — прежняя погоня (ВС бежит к настоящему месту беглеца, рация ведёт перехват по нему же, без усталости).
    pursuit: !off('PURSUIT'),
    // SEARCH=0 — без поиска по карте вероятностей и перекрытия (после потерянной погони — прочёсывание вокруг точки).
    search: !off('SEARCH'),
    // CODE7=0 — без «Кода 7» (убитый ВС: только «потеря биосигнала» — 3 юнита по рации, жёлтый — когда найдут тело).
    codeSeven: !off('CODE7'),
    // GANGAID=0 — банда не вступается за своего (выручка — только засевшего в доме).
    gangAid: !off('GANGAID'),
    // BEATS=0 — патрули как раньше (случайная точка рядом, без участков, чужаков и ориентировок на разводе).
    beats: !off('BEATS'),
    // CASEWORK=0 — обвинение как раньше (по тому, кто на самом деле виновен, без улик и алиби).
    casework: !off('CASEWORK'),
    // SUSPICION=0 — ВС не замечает поведения (только нарушения, ориентировки и проверки «для порядка»).
    suspicion: !off('SUSPICION'),
    // INFORMANTS=0 — без сети осведомителей.
    informants: !off('INFORMANTS'),
    // UNDERWORLD=0 — преступники не смотрят, где ходит патруль, и не заметают следы.
    underworld: !off('UNDERWORLD'),
    // SURVEILLANCE=0 — выданного подпольщика сразу в розыск (без наружки и ячеек).
    surveillance: !off('SURVEILLANCE'),
    // COMMAND=0 — без штаба (участки как нарезаны, дела все сразу, рейд — как только цель дома).
    command: !off('COMMAND'),
    // DAYPLAN=0 — без плана дня (любимого места, гостей, поиска работы по утрам).
    dayPlan: !off('DAYPLAN'),
    // PROTESTS=0 — без протестов (недовольство ни во что не выливается).
    protests: !off('PROTESTS'),
    // PATHNODES=0 — поиск пути без бюджета узлов за тик (длинный поиск — целиком в свой тик, как раньше); число — свой бюджет.
    pathBudget: !off('PATHNODES'),
    // WEIGHT=0 — без веса тела и оружия (прежний разгон, взгляд и ствол мгновенно за целью, стрельба на бегу).
    weight: !off('WEIGHT'),
    // TEMPO=0 — прежний темп перестрелки (ствол не качается, без вздрагивания, ИИ стреляет сразу, полный урон пули).
    tempo: !off('TEMPO'),
    // IMPACT=0 — попадания как раньше (пуля не толкает, без колена, перехвата ствола и оглушения).
    impact: !off('IMPACT'),
    // TEAMWORK=0 — ИИ без отряда (без морали, бегства и сдачи, обхода с фланга, реплик-команд).
    teamwork: !off('TEAMWORK'),
    // AICOMBAT=0 — ИИ в бою как раньше (укрытие от одной цели, без перебежек под прикрытием и поворота на свист пуль).
    aiCombat: !off('AICOMBAT'),
    // PLAYERLIKE=0 — без живого боя (распиков, стрейфа, смены места, стиля и выучки), как в тестах.
    playerlike: !off('PLAYERLIKE'),
    // DASH=0 — без рывков, подкатов, нырков и без выносливости (бегут без устали, как раньше).
    dash: !off('DASH'),
    martial: !off('MARTIAL'),
    // GANGLIFE=0 — банды как раньше (бойцов × население, при квартальном часе и после боя — толпой в общагу, нож первым).
    gangLife: !off('GANGLIFE'),
    // SECTORS=0 — без секторов улиц (убитый ВС — код жёлтый на весь город, как раньше).
    sectors: !off('SECTORS'),
    // HQ=0 — без штаба розыска (участки остывают сами, дела не связываются).
    hq: !off('HQ'),
    sceneWork: !off('SCENEWORK'),
    // LOUNGE=0 — у стен не стоят, курят, где остановились (как раньше).
    lounge: !off('LOUNGE'),
    // SCENES=0 — к раздаче и обращению идут все разом (как раньше).
    streetScenes: !off('SCENES'),
    // HITBOX=0 — пуля в круг ходьбы и зона наугад (как до хитбокса по рисунку).
    hitbox: !off('HITBOX'),
    // FOOTPRINT=0 — круг тела 24 px (как до тела по рисунку): в переулке в 2 тайла не разойтись.
    footprint: !off('FOOTPRINT'),
    // CHAOS=0 — без вакханалии красного кода (при комендантском часе к повстанцам никто не бежит, как раньше).
    chaos: !off('CHAOS'),
    // RICOCHET=0 — пули не отскакивают от брони Легиона (броня только снижает урон, как раньше).
    ricochet: !off('RICOCHET'),
    // BALLISTICS=0 — пуля попадает в того, кто стоял на линии в миг выстрела, и не проходит навылет (как раньше).
    ballistics: !off('BALLISTICS'),
    // BARREL=0 — пуля летит из середины тела, а не из нарисованного дула (как раньше).
    barrel: !off('BARREL'),
    // FIELDCRAFT=0 — без смекалки (шаг из-за своего, второй ствол, приклад, дозарядка в затишье, бегство из огня), как раньше.
    fieldcraft: !off('FIELDCRAFT'),
    // AIRLIFT=0 — без десанта с ГЭС (красный код затянулся — временный отряд Легиона и спецназа на вертолётах в порт).
    airlift: !off('AIRLIFT'),
    // CAREFUL=0 — без осторожного боя (соотношение сил, спасение под прострелом).
    careful: !off('CAREFUL'),
    // FIRETEAMS=0 — без колонн, ударных звеньев и второй линии патрульных.
    fireteams: !off('FIRETEAMS'),
    // BLINDFIRE=0 — сквозь дым не видно и в упор, вслепую не стреляют.
    blindFire: !off('BLINDFIRE'),
    // SCAVENGE=0 — стволы с тел в бою не подбирают.
    scavenge: !off('SCAVENGE'),
    // CROSSFIRE=0 — прохожий у линии огня запирает стрельбу, как раньше.
    crossfire: !off('CROSSFIRE'),
    // MERCY=0 — ВС бьют беглецов и разыскиваемых без предупреждения, медик — цель, как все.
    mercy: !off('MERCY'),
    // REARLINE=0 — в тылу держатся только патрульные и только на улице.
    rearLine: !off('REARLINE'),
    // UPRISING=0 — без вылазок банд и войны подполья при красном коде.
    uprising: !off('UPRISING'),
  };
  // HL2D_COMPACT=1 — прежний тесный город (config/cityScale.ts), с ним сравнивать со старыми замерами.
  const sim = makeSim(Number(process.env.SEED ?? 12345), { game: true, checkpoints: process.env.CP === 'classic' ? ['classic'] : null, hospital: true, roomy: process.env.HL2D_COMPACT !== '1', features });
  // WARCFG="dugout.sortie.chance=0,dugout.reserve=0" — подмена чисел WAR на прогон (подбор настроек без правки конфига).
  for (const kv of (process.env.WARCFG ?? '').split(',').filter(Boolean)) {
    const [path, val] = kv.split('=');
    const keys = path.split('.');
    let o = WAR as unknown as Record<string, unknown>;
    for (const k of keys.slice(0, -1)) o = o[k] as Record<string, unknown>;
    o[keys[keys.length - 1]] = Number(val);
  }
  // IMPACTCFG="push.perDamage=0,knee.max=0" — подмена чисел IMPACT (попадания телом) на прогон.
  for (const kv of (process.env.IMPACTCFG ?? '').split(',').filter(Boolean)) {
    const [path, val] = kv.split('=');
    const keys = path.split('.');
    let o = IMPACT as unknown as Record<string, unknown>;
    for (const k of keys.slice(0, -1)) o = o[k] as Record<string, unknown>;
    o[keys[keys.length - 1]] = Number(val);
  }
  // DUGOUTS=0 — без передовых блиндажей (здание на карте остаётся): отделить их логику от шаблонов КПП.
  if (process.env.DUGOUTS === '0') sim.war.dugouts.list.length = 0;
  if (Number(process.env.PATHNODES) > 0) sim.ctx.paths.nodeBudget = Number(process.env.PATHNODES);
  // Исход погонь — одинаково с погоней по-настоящему и без неё (хуки закона, рация остаётся подписана).
  let fleeCaught = 0;
  let fleeLost = 0;
  const onArrest = sim.law.onArrest;
  const onLost = sim.law.onLost;
  sim.law.onArrest = (h, t, fled) => {
    if (fled) fleeCaught++;
    onArrest?.(h, t, fled);
  };
  sim.law.onLost = (h, t) => {
    fleeLost++;
    onLost?.(h, t);
  };
  spawnPopulation(sim.ctx, AI.citizens);
  const out: string[] = [];
  const start = new Map<string, number>();
  for (const c of sim.entities.list) inc(start, group(c));
  out.push(`Население при старте: ${top(start, 20)} (всего ${sim.entities.list.length})`);

  // Смерти: кто кого и как.
  const deaths = new Map<string, number>();
  const killers = new Map<string, number>();
  const pairs = new Map<string, number>();
  const victimsByMinute: number[] = [];
  // Потери ВС по местам: фронт (КПП и пустошь перед ним), рейд на лагерь (тропа и лагерь), тюрьма, улицы города.
  const cpLoss: Record<string, number> = { фронт: 0, рейд: 0, тюрьма: 0, улицы: 0 };
  sim.ctx.combat.deathListeners.push((c) => {
    if (c.faction !== 'cp' || c.cadet) return;
    const k = sim.map.zoneAtWorld(c.x, c.y)?.kind ?? '';
    cpLoss[k === 'checkpoint' || k === 'outlands' ? 'фронт' : k === 'wasteland' || k === 'rebel_camp' ? 'рейд' : k === 'prison' ? 'тюрьма' : 'улицы']++;
  });
  sim.ctx.combat.deathListeners.push((c, killer) => {
    const v = group(c);
    inc(deaths, v);
    const k = killer ? (killer === c ? 'сам' : group(killer)) : 'нет (голод/огонь/кровь)';
    inc(killers, k);
    inc(pairs, `${k}→${v}`);
    const m = Math.floor(sim.ctx.time / 60);
    victimsByMinute[m] = (victimsByMinute[m] ?? 0) + 1;
  });
  // Фронт: выстрелы и потери у КПП (зоны КПП и пустоши) по сторонам, вне наступлений и в наступлениях; бойцы линии; рация.
  const fronts = [[frontCell(), frontCell()], [frontCell(), frontCell()]]; // [запад/восток][вне/в наступлении]
  const cpTypes = [0, 1].map((i) => sim.map.pois.find((p) => p.type === 'checkpoint_type' && (p.face === 'E') === (i === 1))?.kind ?? '?');
  const midX = (sim.map.width * 16) / 2;
  const atFront = (x: number, y: number) => {
    const k = sim.map.zoneAtWorld(x, y)?.kind;
    return k === 'checkpoint' || k === 'outlands';
  };
  // «В наступлении» — само наступление, прорыв/штурм и 90 с после него (отход, добивание).
  let lastOffensive = -1e9;
  const inOffensive = () => {
    const on = !!sim.war.command.offensive || sim.war.cityPush || sim.war.code === 'red';
    if (on) lastOffensive = sim.combat.now;
    return on || sim.combat.now - lastOffensive < 90 ? 1 : 0;
  };
  const frontSide = (c: Character) => (c.faction === 'cp' || c.faction === 'ota' ? 'C' : c.faction === 'rebel' && group(c) === 'армия' ? 'A' : '');
  // Армия, погибшая у КПП вне наступлений, — по режиму RebelBrain и зоне (понять, где теряют людей: линия, блиндаж, подносчики, подход).
  const armyModes = new Map<string, number>();
  const frontLoss = (c: Character, down: boolean) => {
    const side = frontSide(c);
    if (!side || !atFront(c.x, c.y)) return;
    const o = inOffensive();
    const cell = fronts[c.x < midX ? 0 : 1][o];
    if (down) cell[side === 'C' ? 'downC' : 'downA']++;
    else cell[side === 'C' ? 'deadC' : 'deadA']++;
    if (!down && side === 'A' && !o) {
      const mode = (c.brain as { mode?: string } | null)?.mode ?? '?';
      inc(armyModes, `${c.x < midX ? 'з' : 'в'}:${mode}@${sim.map.zoneAtWorld(c.x, c.y)?.name ?? '?'}`);
    }
  };
  sim.combat.deathListeners.push((c) => frontLoss(c, false));
  const downOrig = sim.combat.down.bind(sim.combat);
  sim.combat.down = (c, by) => {
    frontLoss(c, true);
    return downOrig(c, by);
  };
  let radioSeq = 0;
  let radioFront = 0;
  let holders = 0;
  let holderSamples = 0;
  // Чем заняты бойцы линии (замеры раз в секунду): на позиции, прижаты огнём, затаились после очереди, видят пост.
  const lineState = { n: 0, here: 0, pinned: 0, cooling: 0, sees: 0, ready: 0 };
  const causes = new Map<string, number>();
  const law = new Map<string, number>();
  sim.bus.on('log', ({ text }) => {
    if (/ задержал /.test(text)) inc(law, `арест ${/\(([^()]*)\)\s*$/.exec(text)?.[1] ?? ''}`);
    if (/ оштрафовал /.test(text)) inc(law, `штраф ${/\(([^()]*)\)\s*$/.exec(text)?.[1] ?? ''}`);
    if (/отбыл срок/.test(text)) inc(law, 'отбыл срок');
    if (!text.startsWith('Убит:')) return;
    const m = /\(([^()]*)\)\s*$/.exec(text);
    inc(causes, m && !/Гражданин|ТС|ВС|Легион|Бандит|Вор/.test(m[1]) ? m[1] : 'в бою');
  });

  const states = new Map<string, number>();
  const still = new Map<string, number>();
  const stuck = new Map<string, number>();
  const prev = new Map<Character, { x: number; y: number }>();
  let samples = 0;
  const crowd = { n: 0, near: 0, over: 0, peak: 0, peakSum: 0 };
  const codeTime = new Map<string, number>();
  let maxCorpses = 0;
  const step = 1 / 60;
  const total = minutes * 60 * 60;
  for (let t = 1; t <= total; t++) {
    sim.step(step);
    // Выстрелы у КПП: список выстрелов короткий (2 с) — читаем каждый тик, только новые.
    for (let j = sim.combat.shots.length - 1; j >= 0 && sim.combat.shots[j].t >= sim.combat.now - step - 1e-6; j--) {
      const sh = sim.combat.shots[j];
      if (sh.weapon === 'blast' || sh.weapon === 'smoke' || !atFront(sh.x, sh.y)) continue;
      const cell = fronts[sh.x < midX ? 0 : 1][inOffensive()];
      if (sh.shooter?.faction === 'rebel') cell.shotsR++;
      else cell.shotsC++;
    }
    if (t % 60 === 0) {
      const o = inOffensive();
      fronts[0][o].secs++;
      fronts[1][o].secs++;
      for (const m of sim.ctx.radio.feed) {
        if (m.seq <= radioSeq) continue;
        radioSeq = m.seq;
        if (atFront(m.x, m.y)) radioFront++;
      }
      for (const f of sim.war.fronts) {
        const line = sim.war.command.lineOf(f);
        holders += line.length;
        for (const h of line) {
          const b = h.brain as RebelBrain;
          const duel = (b as unknown as { duel: { cooling(now: number): boolean } }).duel;
          const w = sim.combat.weaponOf(h);
          const sees = sim.war.guardPosts(f).some((p) => Math.hypot(p.x - h.x, p.y - h.y) <= sim.combat.reach(h) && canSeeCircle(sim.map, h.x, h.y, p.x, p.y, WAR.line.sightRadius));
          const pinned = h.suppress >= SUPPRESS.pinned;
          const cooling = duel.cooling(sim.combat.now);
          lineState.n++;
          if (b.lineHere) lineState.here++;
          if (b.lineHere && pinned) lineState.pinned++;
          if (b.lineHere && cooling) lineState.cooling++;
          if (b.lineHere && sees) lineState.sees++;
          if (b.lineHere && sees && !pinned && !cooling && (!w?.ammo || h.mag > 0)) lineState.ready++;
        }
      }
      holderSamples++;
    }
    if (t % 60 === 0) inc(codeTime, sim.war.code);
    if (t % 600 === 0) {
      maxCorpses = Math.max(maxCorpses, sim.combat.corpses.length);
      // Чем заняты (раз в 10 с): горожане и ТС по состоянию мозга.
      for (const c of sim.entities.list) {
        if (!c.alive || c.isPlayer) continue;
        const g = group(c);
        const st = (c.brain as unknown as { fsm?: { current: string } })?.fsm?.current ?? c.brain?.constructor.name ?? '—';
        if (g === 'горожанин' || g === 'cwu' || g === 'вор' || g === 'банда') inc(states, `${g}:${st}`);
      }
      samples++;
      // Толпа: жители у площади и в переполненных клетках, самая полная клетка.
      const cs = sim.ctx.crowd.snapshot();
      crowd.n++;
      crowd.near += cs.nearPlaza / Math.max(1, cs.people);
      crowd.over += cs.over / Math.max(1, cs.people);
      crowd.peak = Math.max(crowd.peak, cs.peak);
      crowd.peakSum += cs.peak;
    }
    // Раз в 30 с: кто не сдвинулся дальше 12 px, и кто «идёт», но стоит.
    if (t % 1800 === 0) {
      for (const c of sim.entities.list) {
        if (!c.alive || c.isPlayer) continue;
        const p = prev.get(c);
        prev.set(c, { x: c.x, y: c.y });
        if (!p) continue;
        const d = Math.hypot(c.x - p.x, c.y - p.y);
        if (d > 12) continue;
        const st = (c.brain as unknown as { fsm?: { current: string } })?.fsm?.current ?? c.brain?.constructor.name ?? '—';
        inc(still, `${group(c)}:${st}`);
        if (c.brain?.mover.status === 'moving' || c.brain?.mover.status === 'pending') inc(stuck, `${group(c)}:${st}`);
      }
    }
    if (t % (60 * 60 * 5) === 0) {
      const alive = new Map<string, number>();
      const money = new Map<string, number>();
      const hunger = new Map<string, number[]>();
      for (const c of sim.entities.list) {
        if (!c.alive) continue;
        const g = group(c);
        inc(alive, g);
        inc(money, g, c.money);
        const h = hunger.get(g) ?? [];
        h.push(c.hunger);
        hunger.set(g, h);
      }
      const hung = [...hunger].map(([g, h]) => `${g} ${Math.round(h.reduce((a, b) => a + b, 0) / h.length)}`).join(', ');
      // Голодающие (сытость 0) — и по группам: кто именно не ест (горожане, банды, воры, ВС…).
      const starvingBy = new Map<string, number>();
      for (const c of sim.entities.list) if (c.alive && c.hunger <= 0) inc(starvingBy, group(c));
      const starvingN = [...starvingBy.values()].reduce((a, b) => a + b, 0);
      const starving = starvingN ? `${starvingN} (${top(starvingBy, 6)})` : '0';
      out.push(
        `— ${t / 3600} мин · ${sim.ctx.routine.phase()} ${Math.floor(sim.ctx.routine.hour())}ч · код ${sim.war.code} · живых ${[...alive].reduce((a, [, n]) => a + n, 0)} · тел ${sim.combat.corpses.length} · в КПЗ/тюрьме ${sim.entities.list.filter((c) => c.law.phase === 'jailed').length}`,
        `   деньги: ${top(money, 20)}`,
        `   сытость (ср.): ${hung}; голодают (0): ${starving}; паёк на раздаче ${sim.economy.rationStock}`,
        `   барыга: ${sim.ctx.fence.wares.slots.length} позиций, ${sim.ctx.fence.money} ток.; общак: ${sim.ctx.gangs.gangs.map((g) => g.bank).join('/')}`,
        `   счета: ${sim.ledger.summary()} · кассы лавок ${Math.round(sim.ledger.held('till'))} · подполье ${Math.round(sim.ctx.insurgency.funds)} · всего в городе ${Math.round(sim.ledger.total())} (пришло ${Math.round(sim.ledger.minted)}, ушло ${Math.round(sim.ledger.burned)}, расхождение ${sim.ledger.drift.toFixed(2)})`,
        `   штат ВС: ${Math.round(sim.staffing.staffed * 100)}% (${sim.staffing.slots.filter((x) => x.holder).length}/${sim.staffing.slots.length}), вакансий RCT ${sim.staffing.vacancies('rct').length}, резерв ${sim.staffing.reserve.length}; курсантов ${sim.academy.cadets.length}, заявителей ${sim.academy.applicants.size}; граждан ${sim.entities.list.filter((c) => c.alive && c.faction === 'citizen').length}`,
      );
    }
  }
  out.push('', `ИТОГ за ${minutes} мин игрового времени (сутки = ${Math.round(18)} мин):`);
  out.push(`Погибли (${[...deaths.values()].reduce((a, b) => a + b, 0)}): ${top(deaths, 20)}`);
  out.push(`Убийцы: ${top(killers, 20)}`);
  out.push(`Кто кого: ${top(pairs, 25)}`);
  out.push(`Как: ${top(causes, 10)}`);
  out.push(`Смертей по минутам: ${victimsByMinute.map((n) => n ?? 0).join(' ')}`);
  out.push(`Коды (мин): ${top(codeTime)}; тел на земле максимум ${maxCorpses}; возрождений ${sim.roster.respawned}`);
  out.push(`Занятия (доля замеров): ${[...states].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([k, v]) => `${k} ${((v / samples)).toFixed(1)}`).join(', ')}`);
  out.push(`Стоят на месте 30 с (замеров): ${top(still, 25)}`);
  out.push(`«Идут», но стоят 30 с: ${top(stuck, 20)}`);
  out.push(`Закон: ${top(law, 25)}`);
  out.push(`Преступность: ${JSON.stringify((sim.crime as unknown as { stats?: object }).stats ?? {})}`);
  out.push(`Банды: ${JSON.stringify((sim.ctx.gangs as unknown as { stats?: object }).stats ?? {})}; драки: ${JSON.stringify(sim.ctx.brawls.stats)}`);
  out.push(`Подполье: ${JSON.stringify((sim.insurgency as unknown as { stats?: object }).stats ?? {})}`);
  const LK = sim.ctx.locks;
  if (LK) {
    const kinds = (k: string) => LK.list.filter((l) => l.kind === k).length;
    out.push(`Двери и ключи${LK.enabled ? '' : ' (выключены)'}: замков дом ${kinds('home')}, комната ${kinds('room')}, лавка ${kinds('shop')}; ${JSON.stringify(LK.stats)}`);
  }
  out.push(`Тюрьма: ${JSON.stringify(sim.prison.stats)}; дела банд с подпольем (штурм+охота): ${sim.ctx.gangs.gangs.map((g) => g.stats.storms).join('/')}, из них охоты: ${sim.ctx.gangs.gangs.map((g) => g.stats.hunts).join('/')}`);
  out.push(`Война банд: стычек ${sim.ctx.gangs.stats.feuds}, налётов ${sim.ctx.gangs.gangs.map((g) => g.stats.raids).join('/')}, из них мести ${sim.ctx.gangs.gangs.map((g) => g.stats.revenges).join('/')}, сборов на защиту ${sim.ctx.gangs.gangs.map((g) => g.stats.defends).join('/')}`);
  for (let i = 0; i < 2; i++) {
    const part = [0, 1].map((o) => {
      const c = fronts[i][o];
      const m = Math.max(c.secs / 60, 0.01);
      return `${o ? 'в наступлениях' : 'вне наступлений'} (${m.toFixed(1)} мин): огонь/мин повстанцы ${(c.shotsR / m).toFixed(0)}, Протекторат ${(c.shotsC / m).toFixed(0)}; погибло ВС/Легион ${c.deadC}, армия ${c.deadA}; тяжело ранено ${c.downC}/${c.downA}`;
    });
    out.push(`Фронт ${i ? 'восток' : 'запад'} «${cpTypes[i]}»: ${part.join(' | ')}`);
  }
  out.push(`Фронт: на линии в среднем ${(holders / Math.max(holderSamples, 1)).toFixed(1)} бойцов (оба КПП); передач рации у КПП ${(radioFront / minutes).toFixed(1)}/мин; смен на линии ${sim.war.command.stats.lineShifts}, пауз после потерь ${sim.war.command.stats.linePauses}`);
  out.push(`Линия (замеров ${lineState.n}): на позиции ${((lineState.here / Math.max(lineState.n, 1)) * 100).toFixed(0)}%, из них прижаты ${((lineState.pinned / Math.max(lineState.here, 1)) * 100).toFixed(0)}%, затаились после очереди ${((lineState.cooling / Math.max(lineState.here, 1)) * 100).toFixed(0)}%, видят пост ${((lineState.sees / Math.max(lineState.here, 1)) * 100).toFixed(0)}%, готовы стрелять ${((lineState.ready / Math.max(lineState.here, 1)) * 100).toFixed(0)}%`);
  out.push(`Армия вне наступлений у КПП погибла (сторона:режим@зона): ${top(armyModes, 20)}`);
  const dg = sim.war.dugouts;
  out.push(`Блиндажи: подвезено ящиков ${dg.stats.supplied}, пополнений бойцов ${dg.stats.restocked}, отдыхов ${dg.stats.rests}, вылазок Протектората ${dg.stats.sorties}, разрушено ${dg.stats.ruined}, отстроено ${dg.stats.rebuilt}, подносчиков и строителей потеряно ${dg.stats.crewLost}; запас сейчас ${dg.list.map((d) => `${d.owner === 'ruined' ? 'разрушен' : `${d.kits}к/${d.grenades}г`}`).join(', ')}`);
  out.push(`Война: ${JSON.stringify(sim.war.stats)}; места преступлений: ${JSON.stringify(sim.war.scenes.stats)}`);
  out.push(`Труд: ${JSON.stringify(sim.labor.stats)}; склад: ${JSON.stringify(sim.arsenal.stats)}`);
  out.push(`Экономика: баржи ${JSON.stringify(sim.ctx.supply.stats)}; лавки ${JSON.stringify(sim.ctx.shops.stats)}; ${sim.ctx.supply.summary()}`);
  // Пирсы: что лежит в штабелях и что баржи увезли обратно (штабель полон) — по товару, ящиков.
  out.push(`Пирсы: в штабелях ${top(sim.ctx.supply.pilesBy() as Map<string, number>, 8) || '—'}; увезено обратно ${top(sim.ctx.supply.returnedBy as Map<string, number>, 8) || '—'}`);
  out.push(`Барыга: ${JSON.stringify(sim.ctx.fence.stats)}`);
  const L = sim.ledger;
  out.push(`Счета: ${L.summary()} (норма ${L.treasuryNorm}/${L.cwuNorm}); пустая казна ${L.stats.dryTreasury} раз, пустой фонд ТС ${L.stats.dryCwu}; расхождение ${L.drift.toFixed(2)}`);
  out.push(`Потоки денег: ${L.flowLines().join('; ')}`);
  // Торговля (COMMERCE=0 — лавки как до этапа 3): заказы, доставки, опт, долг, налог, прибыль, цены частников.
  if (sim.ctx.commerce?.enabled) out.push(`Торговля: ${sim.ctx.commerce.summary()}`);
  // Паёк по карточке (RATIONS=0 — раздача как до этапа 4): выдано, кто получил за сутки, очередь, повар у окна.
  if (sim.ctx.rations?.enabled) out.push(`Паёк: ${sim.ctx.rations.summary()}`);
  // Казарма (BARRACKS=0 — как до этапа 5): довольствие со склада, удержано из жалованья, увольнительные и траты стражи.
  if (sim.ctx.barracks?.enabled) out.push(`Казарма: ${sim.ctx.barracks.summary()}`);
  // Заработок и цены (EARNINGS=0 — как до этапа 6): подёнщина, прейскурант ТС.
  if (sim.ctx.earnings?.enabled) out.push(`Заработок: ${sim.ctx.earnings.summary()}`);
  if (sim.ctx.workshop?.enabled) out.push(`Цех ТС: ${sim.ctx.workshop.summary()}`);
  if (sim.ctx.households?.enabled) out.push(`Дома: ${sim.ctx.households.summary()}`);
  if (sim.ctx.homeMarket?.enabled) out.push(`Жилконтора: ${sim.ctx.homeMarket.summary()}`, `Быт: ${sim.ctx.homeCare.summary()}`, `Краденое: ${sim.ctx.hotGoods.summary()}`);
  // Простые горожане (профессия «гражданин»): деньги, кому не хватает на квартплату, долг за жильё — и с этапом 6, и без.
  {
    const Ns = sim.ctx.needs!;
    const cit = sim.entities.list.filter((c) => c.alive && c.faction === 'citizen' && c.profession === 'citizen' && c.gang < 0);
    const m = cit.map((c) => c.money).sort((a, b) => a - b);
    const q = (f: number) => (m.length ? Math.round(m[Math.min(m.length - 1, Math.floor(m.length * f))]) : 0);
    const short = cit.filter((c) => c.money < Ns.rentDue(c)).length;
    const debtors = cit.filter((c) => Ns.debtOf(c) > 0);
    const debt = debtors.reduce((a, c) => a + Ns.debtOf(c), 0);
    out.push(`Горожане: ${cit.length} чел., денег четверть/медиана/три четверти ${q(0.25)}/${q(0.5)}/${q(0.75)}, всего ${Math.round(m.reduce((a, b) => a + b, 0))}; меньше квартплаты ${short}; в долгу за жильё ${debtors.length} (долг ${debt})`);
  }
  const Nd = sim.ctx.needs!;
  out.push(`Нужды: ${JSON.stringify(Nd.stats)}; куплено: ${[...Nd.boughtBy].sort((a, b) => b[1] - a[1]).map(([id, n]) => `${id} ${n}`).join(', ')}`);
  out.push(`Рация: ${JSON.stringify(sim.ctx.radio.stats)}`);
  const T = sim.ctx.talk.stats;
  out.push(`Разговоры: бесед ${T.convos} (договорили ${T.done}, разошлись ${T.cut}, прервали ${T.stopped}), реплик ${T.lines}, слухов ${T.news}, пересказано ${T.told}; темы: ${top(new Map(Object.entries(T.topics)), 25)}`);
  // Живые люди: связи по уровням знакомства, настроение города, события отношений.
  const R = sim.ctx.relations;
  const tiers = new Map<string, number>();
  const moods = new Map<string, number>();
  for (const c of sim.entities.list) {
    if (!c.alive || c.isPlayer) continue;
    for (const [, bd] of (R['bonds'].get(c.pid) ?? new Map())) inc(tiers, R.tierOf(bd));
    const m = R.mood(c);
    inc(moods, m <= -28 ? 'подавлены' : m <= -9 ? 'хмурые' : m <= 34 ? 'спокойные' : 'в духе');
  }
  out.push(
    `Толпа: жителей у площади (ближе ${CROWD.near} тайлов) ${((crowd.near / Math.max(1, crowd.n)) * 100).toFixed(0)}%, в переполненных клетках ${((crowd.over / Math.max(1, crowd.n)) * 100).toFixed(0)}%; самая полная клетка ${CROWD.cell}×${CROWD.cell} — в среднем ${(crowd.peakSum / Math.max(1, crowd.n)).toFixed(1)}, максимум ${crowd.peak}`,
  );
  out.push(`Живые люди: связи ${top(tiers)}; настроение ${top(moods)}; события ${JSON.stringify(R.stats)}`);
  const vac: Record<string, number> = {};
  for (const s of sim.staffing.vacancies()) vac[cpUnit(s.spec.rank).short] = (vac[cpUnit(s.spec.rank).short] ?? 0) + 1;
  out.push(`Вакансии ВС по юнитам: ${JSON.stringify(vac)}`);
  out.push(`ВС погибло по местам: ${Object.entries(cpLoss).map(([k, v]) => `${k} ${v}`).join(', ')}; красный код ${((codeTime.get('red') ?? 0) / 60).toFixed(1)} мин`);
  out.push(`Война: ${JSON.stringify(sim.war.stats)}; бегут к повстанцам сейчас ${sim.war.defectors.size}`);
  if (sim.ctx.airlift?.enabled) out.push(`Десант с ГЭС: ${JSON.stringify(sim.ctx.airlift.stats)}; сейчас ${sim.ctx.airlift.phase}, бойцов ${sim.ctx.airlift.troops.filter((c) => c.alive).length}`);
  out.push(`Больница: ${JSON.stringify(sim.ctx.hospital!.stats)}; сейчас на койках ${sim.ctx.hospital!.patients}`);
  out.push(`Операции ВС: ${JSON.stringify(sim.ctx.response!.stats)}`);
  out.push(`Следствие: ${JSON.stringify(sim.ctx.casework!.stats)}`);
  out.push(`Участки: ${JSON.stringify(sim.ctx.beats!.stats)}`);
  out.push(`Подозрительность: ${JSON.stringify(sim.ctx.suspicion!.stats)}`);
  out.push(`Преступный мир: ${JSON.stringify(sim.ctx.underworld!.stats)}`);
  out.push(`Наружка: ${JSON.stringify(sim.ctx.surveillance!.stats)}`);
  out.push(`Штаб: ${JSON.stringify(sim.ctx.command!.stats)}`);
  out.push(`План дня: ${JSON.stringify(sim.ctx.dayPlan!.stats)}`);
  out.push(`Протесты: ${JSON.stringify(sim.ctx.protests!.stats)}`);
  out.push(`Мораль и отряд: ${JSON.stringify(sim.ctx.morale.stats)}`);
  out.push(`Осведомители: ${JSON.stringify(sim.ctx.informants!.stats)} сеть ${sim.ctx.informants!.sources.filter((s) => !s.burned).length}`);
  out.push(`Банда за своего: ${JSON.stringify(sim.ctx.gangAid!.stats)}`);
  out.push(`Код 7: ${JSON.stringify(sim.ctx.codeSeven!.stats)}; квартал: ${JSON.stringify(sim.ctx.escalation!.stats)}`);
  out.push(`Сектора улиц: ${JSON.stringify(sim.ctx.sectors.stats)}`);
  out.push(`Штаб розыска: ${JSON.stringify(sim.ctx.hq.stats)}; офицеры на участках ${JSON.stringify(sim.ctx.hq.reviews.stats)}`);
  out.push(`Работа на месте преступления: ${JSON.stringify(sim.ctx.sceneWork.stats)}`);
  out.push(`Поиск: ${JSON.stringify(sim.ctx.search!.stats)}`);
  out.push(`Погони: ${JSON.stringify(sim.ctx.pursuit!.stats)}; задержаний беглецов ${fleeCaught}, ушли (розыск) ${fleeLost}`);
  out.push(`Штат ВС: ${JSON.stringify(sim.staffing.stats)}; академия: ${JSON.stringify(sim.academy.stats)}; пропуска: ${JSON.stringify(sim.access.stats)}; приехало жителей ${sim.roster.arrived}`);
  console.log(out.join('\n'));
});
