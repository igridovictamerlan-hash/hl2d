/**
 * Внешность пиксельной пешки (PixelSpec) из той же PawnLook, что у фасолин: одежда из ателье, форма по частям,
 * одежда фракций и профессий, надетые шлем и бронежилет, повязка семьи или банды. Порядок разбора — как у
 * PawnRenderer.drawPawn, только итог — не рисунок, а список деталей и цветов для пиксельного рисовальщика.
 */
import { PAWN } from '../../config/pawns';
import { CLOTHES, type HatId, type NeckId, type OuterId, type PatternId, type ShoeId, type TopId } from '../../config/clothes';
import type { KitLook } from '../../config/uniforms';
import { cpUnit } from '../../config/factions';
import { WEAPON_POSE } from '../../config/weaponSprites';
import { PIXEL } from '../../config/pixelPawns';
import { accessoriesOf } from '../pawnArmor';
import { mix, shade as tone } from './grid';
import { cpClothBand, cpDetailsOf, cpLegKey, type CpDetails } from './cpDetails';
import { agentOf, type AgentWear } from '../agentKit';
import { civilOf, type CivilLook } from './civilLook';
import { civilHatted, civilWears, sleeveKey } from './civilWear';
import { CIVIL } from '../../config/civilWear';
import { tacticalFace } from '../pawnTactical';
import { hidesHair } from '../pawnClothes';
import { bootColor, handColor, hairStyleOf, kitLookOf, outfitOf, pick, type HairStyle, type Outfit, type PawnLook } from '../PawnRenderer';

export type HeadGear =
  | HatId
  | 'cap' | 'chef' | 'bandana'
  | 'flak' | 'recon' | 'peaked' | 'cadet' | 'marine' | 'mich' | 'fieldcap';
export type FaceGear = 'gas' | 's10' | 'balaclava' | 'scarf' | 'goggles';
export type OuterKind = OuterId | 'greatcoat' | 'labcoat' | 'robe' | 'suitcoat';
export type ArmorKind = 'vest' | 'flak' | 'recon' | 'marine' | 'plate' | 'chest';

export interface PixelSpec {
  key: string;
  /** Ключи общих слоёв: ноги (брюки, обувь, камуфляж) и руки (рукав, кисть, повязка, нашивки) — одинаковы у пешек в одной форме. */
  legsKey: string;
  armsKey: string;
  skin: string;
  hair: string;
  hairStyle: HairStyle;
  stubble: boolean;
  /** Морщинки у глаз, веснушки — по зерну лица. */
  wrinkles: boolean;
  freckles: boolean;
  // ——— голова ———
  head: HeadGear | null;
  headColor: string;
  headTrim: string;
  /** Чехол шлема (камуфляж), очки на шлеме, крепление ПНВ. */
  headCamo: string[] | null;
  hgoggles: string | null;
  nvg: boolean;
  face: FaceGear | null;
  faceColor: string;
  /** Платок на лице поверх очков (глаза и рот — разные зоны): цвет; нет — null. */
  mouth: string | null;
  lens: string;
  filter: string;
  filterRing: string;
  /** Силовой шлем и шлем спецотряда: визор, светящиеся глаза (цвет и число). */
  visor: string;
  eye: string;
  eyes: number;
  glasses: boolean;
  // ——— корпус ———
  top: string;
  topKind: TopId | 'jumpsuit' | 'uniform' | 'fatigues';
  pattern: PatternId | null;
  pattern2: string;
  collar: string | null;
  zip: boolean;
  outer: OuterKind | null;
  outerColor: string;
  outerTrim: string | null;
  skirt: string | null;
  frayed: boolean;
  armor: ArmorKind | null;
  armorColor: string;
  /** Мягкий жилет ВС вместо жёстких пластин (патрульный, офицер, инструктор). */
  armorLight: boolean;
  /** Личные детали бойца ВС (cpDetails): антенна, повязка, подсумки…; нет — null. */
  detail: CpDetails | null;
  /** Вещи следователя и его мелочи (agentCoat): только надетое; ничего нет — null. */
  agent: AgentWear | null;
  /** Горожанин (civilWear): личные детали; одежда и убор — подробными картами; вид обуви. У формы и брони — нет. */
  civ: CivilLook | null;
  fine: boolean;
  fineHat: boolean;
  shoe: ShoeId | null;
  belt: string | null;
  rope: boolean;
  pads: string | null;
  bigPads: boolean;
  cape: string | null;
  pack: string | null;
  /** Жёсткий ранец ВС (короб с буквами), а не мягкий рюкзак. */
  packHard: boolean;
  tank: string | null;
  bag: string | null;
  apron: string | null;
  hivis: string | null;
  cross: string | null;
  number: string | null;
  beacon: [string, string] | null;
  neck: NeckId | null;
  neckColor: string;
  tie: string | null;
  band: string | null;
  /** Опознавательная лента по каске (десант — systems/Airlift). */
  mark: string | null;
  /** Нашивка на плече (армия — молния «Грозы»). */
  patch: string | null;
  acc: Set<string>;
  trim: string;
  bandolier: string | null;
  suspenders: string | null;
  watch: boolean;
  pocket: string | null;
  brooch: string | null;
  medals: boolean;
  patches: string[];
  holes: number;
  stains: number;
  camo: string[] | null;
  /** Камуфляж только на штанах (бойцы ВС); нет — как у костюма. */
  legCamo: string[] | null;
  pants: string;
  boots: string;
  hand: string;
  sleeve: string;
  /**
   * Светится в темноте — цветом этого огня (Lighting.pawnGlows): визор и энергия брони Легиона, огни закрытого
   * шлема спецотряда, глаз санитара, маячок поднадзорного. Линзы противогаза не светятся.
   */
  glow: string | null;
  /** Энергия силовой брони Легиона (ядро на груди, каналы, огни модулей) — цвет; нет — простые пластины. */
  energy: string | null;
  /** Гребень на шлеме и наплечниках (претор). */
  crest: boolean;
  /** Наколенники (армия) и поножи с наколенником (силовая броня); наручи на предплечьях. */
  knees: string | null;
  greaves: string | null;
  bracers: string | null;
}

const G = PAWN.gear;
const GP = PIXEL.gear;

function blank(look: PawnLook): PixelSpec {
  const seed = look.seed;
  const kin = look.kin ?? seed;
  const faceSeed = look.kin !== undefined ? (seed ^ (look.kin * 7)) : seed;
  const style = hairStyleOf(seed);
  const short = style === 'bald' || style === 'short';
  return {
    key: '',
    legsKey: '',
    armsKey: '',
    skin: pick(PAWN.skins, kin, 3),
    hair: pick(PAWN.hairs, kin, 11),
    hairStyle: style,
    stubble: short && ((faceSeed >>> 7) % 1000) / 1000 < PAWN.face.stubble.share,
    wrinkles: ((faceSeed >>> 9) % 1000) / 1000 < PAWN.face.wrinkles,
    freckles: ((faceSeed >>> 5) % 1000) / 1000 < PAWN.face.freckles.share,
    head: null,
    headColor: G.helmet,
    headTrim: G.trim,
    headCamo: null,
    hgoggles: null,
    nvg: false,
    face: null,
    faceColor: G.mask,
    mouth: null,
    lens: G.lens,
    filter: G.filter,
    filterRing: G.filter,
    visor: G.reconVisor,
    eye: G.reconGlow,
    eyes: 1,
    glasses: false,
    top: look.color,
    topKind: 'jumpsuit',
    pattern: null,
    pattern2: look.color,
    collar: null,
    zip: false,
    outer: null,
    outerColor: look.color,
    outerTrim: null,
    skirt: null,
    frayed: false,
    armor: null,
    armorColor: G.flak,
    belt: null,
    rope: false,
    pads: null,
    bigPads: false,
    cape: null,
    pack: null,
    packHard: false,
    armorLight: false,
    detail: null,
    agent: null,
    civ: null,
    fine: false,
    fineHat: false,
    shoe: null,
    tank: null,
    bag: null,
    apron: null,
    hivis: null,
    cross: null,
    number: null,
    beacon: null,
    neck: null,
    neckColor: '#7a4a3a',
    tie: null,
    band: look.band ?? null,
    mark: null,
    patch: null,
    acc: new Set(),
    trim: G.trim,
    bandolier: null,
    suspenders: null,
    watch: false,
    pocket: null,
    brooch: null,
    medals: false,
    patches: [],
    holes: 0,
    stains: 0,
    camo: null,
    legCamo: null,
    pants: CLOTHES.pants.middle,
    boots: bootColor(look),
    hand: handColor(look),
    sleeve: look.color,
    glow: null,
    energy: null,
    crest: false,
    knees: null,
    greaves: null,
    bracers: null,
  };
}

/**
 * Одежда из ателье: низ, верх, юбка, убор, шея, мелочи, поношенность. over — поверх одежды роли, уже разобранной
 * (outfit): своего низа нет — под пальто остаются её комбинезон и брюки, убор — вместо её кепки.
 */
function dress(p: PixelSpec, look: PawnLook, over = false): void {
  const C = look.clothes!;
  const under = over && !!C.noTop;
  if (!C.bare) {
    if (!under) {
      p.top = C.topColor;
      p.topKind = C.top;
      p.pattern = C.pattern && C.pattern !== 'plain' ? C.pattern : null;
      p.pattern2 = C.pattern2 ?? p.top;
    }
    p.outer = C.outer ?? null;
    p.outerColor = C.outerColor ?? p.top;
    p.outerTrim = C.trim ?? null;
    p.skirt = C.top === 'dress' ? C.skirt ?? C.topColor : C.skirt ?? null;
    if (!under) p.pants = C.pants ?? CLOTHES.pants[C.tier];
    p.sleeve = p.outer ? p.outerColor : p.top;
    p.frayed = !!C.frayed;
    p.rope = !!C.rope;
    p.suspenders = C.suspenders ?? null;
    p.apron = C.apron ?? null;
    p.watch = !!C.watch;
    p.pocket = C.pocket ?? null;
    p.brooch = C.brooch ?? null;
    p.medals = !!C.medals;
    p.patches = C.patches ?? [];
    p.holes = C.holes ?? 0;
    p.stains = C.stains ?? 0;
    p.collar = null;
    p.zip = false;
    // Пальто закрывает жилет со светоотражателем и крест на халате.
    p.hivis = null;
    p.cross = null;
  }
  if (C.boots) p.boots = C.boots;
  if (C.neck) {
    p.neck = C.neck;
    p.neckColor = C.neckColor ?? '#7a4a3a';
  }
  if (C.glasses) p.glasses = true;
  if (C.hat && (over || !p.head)) {
    p.head = C.hat;
    p.headColor = C.hatColor ?? '#4a4238';
    p.headTrim = C.hatTrim ?? tone(p.headColor, -0.3);
  }
  if (hidesHair(C)) p.hairStyle = 'bald';
}

/**
 * Вещи следователя — каждая сама по себе: плащ, костюм, скрытый бронежилет, убор, шарф, очки или маска, сумка. Чего на
 * человеке нет, того нет и в рисунке; мелочи надетого (оттенок, подкладка, галстук, жетон, рация) — по внешности
 * (agentOf). Борода, усы и сигарета — у самого следователя, без них он и раздетый.
 */
function agentPieces(p: PixelSpec, look: PawnLook, K: KitLook): void {
  const A = GP.agent;
  const coat = K.coat === 'agent';
  const suit = !!K.suit;
  const su1 = look.faction === 'cp' && cpUnit(look.rank).unit === 'su1';
  const hat = K.head === 'cap' || K.head === 'fedora' || K.head === 'beanie' || K.head === 'flatcap' ? K.head : null;
  const eyes = K.face === 'shades' || K.face === 'glasses' ? K.face : null;
  const mask = K.face === 'medmask';
  if (!su1 && !coat && !suit && !hat && !eyes && !mask && !K.scarf && !K.sling) return;
  const s = agentOf(look.seed);
  const shown = !K.covert;
  // Лицо не закрыто ни маской, ни глухим шлемом.
  const open = !p.face && p.head !== 'recon' && p.head !== 'marine';
  const hood = coat && !p.head && s.hat === 'hood';
  const vest = !!K.soft && (s.under === 'armor' || !suit);
  const a: AgentWear = {
    ...s,
    on: coat ? 'coat' : suit && !p.outer ? 'suit' : null,
    own: suit ? null : p.top,
    cut: K.cut ?? s.cut,
    under: vest ? 'armor' : !suit || s.under === 'armor' ? 'shirt' : s.under,
    neck: K.scarf ?? (coat && s.neck === 'collar' ? 'collar' : 'none'),
    letters: shown ? s.letters : 'none',
    badge: !shown || !suit ? 'none' : s.badge === 'chest' && !coat ? 'belt' : s.badge,
    hat: hat ?? (hood ? 'hood' : 'none'),
    // На лбу — только без убора.
    eyes: eyes === 'shades' && s.eyes === 'up' && !p.head ? 'up' : eyes ?? 'none',
    face: mask ? 'mask' : su1 && open && s.face !== 'mask' ? s.face : 'none',
    hands: coat ? s.hands : 'bare',
    arm: coat && shown ? s.arm : 'none',
    pocket: coat && shown ? s.pocket : 'none',
    back: coat && shown ? s.back : 'none',
    sling: K.sling ?? 'none',
    ear: (coat || suit) && shown && open ? s.ear : 'none',
  };
  // Борода — не с длинными волосами и пучком.
  if ((p.hairStyle === 'long' || p.hairStyle === 'bun') && (a.face === 'beard' || a.face === 'moustache')) a.face = 'none';
  p.agent = a;
  if (suit) {
    const turtle = a.under === 'turtle';
    p.top = turtle ? A.turtles[a.turtle] : A.shirts[a.shirt].W;
    p.topKind = turtle ? 'turtleneck' : 'shirt';
    p.pattern = null;
    p.camo = null;
    if (!p.outer) p.sleeve = p.top;
    else if (!turtle) p.tie = A.ties[a.tie].K;
    p.pants = A.pants[a.pants];
    p.boots = look.clothes?.boots ?? A.boots[a.boots];
  }
  if (coat) {
    p.outer = 'trench';
    p.outerColor = A.coats[a.coat];
    p.sleeve = p.outerColor;
  }
  // Навесное юнита (рация, фонарь на броне) — только с бронёй: у плаща своё.
  if (su1 && !p.armor) p.acc = new Set();
  if (suit || su1) p.hand = p.skin;
  if (a.hands !== 'bare') p.hand = A.hands[a.hands];
  if (hood) { p.head = 'hood'; p.headColor = p.outerColor; p.headTrim = tone(p.outerColor, -0.3); }
  if (a.eyes === 'glasses') p.glasses = true;
  if (mask) { p.face = 'scarf'; p.faceColor = A.mask; }
  if (K.scarf) { p.neck = 'scarf'; p.neckColor = A.scarves[K.scarf]; }
  if (K.sling === 'brown' || K.sling === 'dark') p.bag = A.satchels[K.sling];
  if (a.arm === 'patch') p.patch = A.patch;
  else if (a.arm !== 'none') p.band ??= A.arms[a.arm];
}

/** Форма по частям (ВС, армия, «Гроза» и всякий, кто надел части формы). */
function kit(p: PixelSpec, look: PawnLook, K: KitLook, base: string): void {
  const C = look.clothes ?? null;
  const civil = !!C && !C.bare;
  const cp = look.faction === 'cp';
  const prof = look.faction === 'rebel' && look.profession ? PAWN.professionOutfits[look.profession] : undefined;
  const army = !!prof && (prof.style === 'tactical' || prof.style === 'marine') ? prof : undefined;
  p.trim = K.trim ?? (cp ? look.color : army ? ((army.armband as string | undefined) ?? PAWN.tactical.lambda) : G.trim);
  p.acc = cp ? accessoriesOf(PAWN.cpUnits[cpUnit(look.rank).unit], look.seed) : army ? accessoriesOf(army, look.seed) : new Set<string>();
  for (const a of ['coat', 'cape', 'pack']) p.acc.delete(a);
  if (civil) {
    dress(p, look);
    // Гражданская куртка поверх рубахи формы — под курткой рубаха формы, а не серая футболка.
    if (C!.noTop && (K.fatigues || K.shirt)) {
      p.top = (K.fatigues ?? K.shirt)!;
      p.topKind = K.fatigues ? 'fatigues' : 'uniform';
      p.camo = K.fatigues && K.camo ? K.camo.split(' ').filter(Boolean) : null;
      p.pants = shade(p.top);
    }
  } else {
    p.top = K.fatigues ?? K.shirt ?? (cp ? (PAWN.outfits.cp.base as string) : base);
    p.topKind = K.fatigues ? 'fatigues' : 'uniform';
    p.camo = K.fatigues && K.camo ? K.camo.split(' ').filter(Boolean) : null;
    p.sleeve = p.top;
    p.pants = shade(p.top);
    if (C?.bare) dress(p, look);
  }
  p.boots = cp || army ? G.boot : p.boots;
  if (K.armor) {
    p.armor = K.armor;
    p.armorLight = K.armor === 'flak' && !!K.light;
    p.armorColor = K.armorColor ?? (K.armor === 'flak' ? G.flak : K.armor === 'recon' ? G.reconArmor : K.armor === 'marine' ? '#2b2e33' : '#4a5234');
  } else if (look.vest) {
    p.armor = 'vest';
    p.armorColor = look.vest;
  } else if (K.soft && !K.suit && K.coat !== 'agent') {
    // Скрытый бронежилет без своих костюма и плаща — поверх того, что надето.
    p.armor = 'vest';
    p.armorColor = GP.agent.armor.K;
  }
  p.belt = K.belt ?? (K.armor ? (PAWN.outfits.cp.belt as string) : p.belt);
  if (K.armor === 'marine') {
    p.pads = p.armorColor;
    p.bigPads = true;
    p.greaves = p.armorColor;
    p.bracers = p.armorColor;
  } else if (p.acc.has('bigPads')) p.pads = p.armorColor;
  // Наколенники — у армии в плитнике или разгрузке и у спецотряда ВС.
  if (army && (K.armor === 'plate' || K.armor === 'chest')) p.knees = GP.knee;
  cpPlates(p);
  if (K.coat === 'greatcoat') {
    p.outer = 'greatcoat';
    p.outerColor = K.coatColor ?? '#1f2328';
    p.sleeve = p.outerColor;
  }
  if (K.coat === 'cape') p.cape = K.coatColor ?? '#6e1414';
  if (K.pack && K.armor !== 'marine') {
    p.pack = K.packColor ?? G.pack;
    p.packHard = !K.packColor;
  }
  if (p.acc.has('tank')) p.tank = G.tank;
  if (K.head) {
    p.head = K.head;
    p.headColor = K.headColor ?? (K.head === 'peaked' || K.head === 'cadet' ? G.cap : G.helmet);
    const plain = K.head in GP.agent.hats;
    p.headTrim = plain ? tone(p.headColor, -0.3) : p.trim;
    p.headCamo = K.headCamo ? K.headCamo.split(' ').filter(Boolean) : null;
    p.hgoggles = K.hgoggles ?? null;
    p.nvg = !!K.nvg;
    if (K.head === 'flak' || K.head === 'mich') p.hairStyle = 'bald';
    else if (!plain && K.head !== 'recon' && K.head !== 'marine') p.hairStyle = 'short';
  } else if (look.helmet) {
    p.head = 'mich';
    p.headColor = look.helmet;
    p.hairStyle = 'bald';
  }
  if (K.head === 'marine') {
    p.visor = K.visor ?? '#15191e';
    p.eye = K.eye ?? G.reconGlow;
    p.eyes = K.eyes ?? 1;
    p.glow = p.eye;
    p.energy = p.eye;
  } else if (K.head === 'recon') {
    p.visor = K.visor ?? G.reconVisor;
    p.eye = K.eye ?? G.reconGlow;
    p.glow = p.eye;
  }
  // Очки и медицинская маска следователя — agentPieces.
  if (K.face && K.face !== 'shades' && K.face !== 'glasses' && K.face !== 'medmask') {
    p.face = K.face;
    p.faceColor = K.maskColor ?? (K.face === 'gas' ? G.mask : K.face === 's10' ? '#17181a' : '#3a3a30');
    p.lens = K.lens ?? (K.face === 'gas' ? G.lens : '#2c3a46');
    p.filter = K.filter ?? (K.face === 'gas' ? G.filter : '#232629');
    p.filterRing = K.filterRing ?? '#4d86b8';
    if (K.face === 'goggles') p.lens = K.goggles ?? '#ff8a3a';
  }
  p.hand = handColor(look);
  if (army) {
    if (army.armband) p.band = army.armband as string;
    if (army.lambda) p.patch = army.lambda as string;
    if (army.bandolier) p.bandolier = army.bandolier as string;
  }
  if (cp) cpDetail(p, look);
  if (look.band && !p.band) p.band = look.band;
}

/** Личные детали бойца ВС: у брони и каски свои; оттенок брони, шлема и ранца — «новее» и «выгоревшее». */
function cpDetail(p: PixelSpec, look: PawnLook): void {
  const unit = cpUnit(look.rank).unit;
  const armed = p.armor === 'flak' || p.armor === 'recon';
  if ((!armed && p.head !== 'flak') || GP.cp.plain.includes(unit)) return;
  const d = cpDetailsOf(p.armor === 'recon' ? 'dozor' : p.armor && !p.armorLight ? 'zaslon' : 'light', unit, look.seed);
  p.detail = d;
  if ((p.head === 'flak' || p.head === 'recon') && hairStyleOf(look.seed) === 'long') d.tail = 'long';
  // Чужая повязка (десант, семья) — вместо своей.
  if (look.armband || look.band) delete d.band;
  // Щитки ног и рук — прежнего оттенка: их слои общие, лишние варианты не нужны.
  cpPlates(p);
  const tint = (c: string, name?: string) => { const v = name ? (GP.cp.shades as unknown as Record<string, readonly [string, number]>)[name] : undefined; return v ? mix(c, v[0], v[1]) : c; };
  if (armed) p.armorColor = tint(p.armorColor, d.shade);
  if (p.head === 'flak' || p.head === 'recon') p.headColor = tint(p.headColor, d.shade);
  if (p.pack) p.pack = tint(p.pack, d.pack);
  if (d.hands) p.hand = (GP.cp.gloves as Record<string, string>)[d.hands];
  if (d.pants) {
    const [cloth, ...spots] = (GP.cp.pants as unknown as Record<string, readonly string[]>)[d.pants];
    p.pants = cloth;
    p.legCamo = spots.length ? spots : null;
  }
  // Случайное навесное прежнего вида (рация, фонарь, подсумки) — теперь из набора; положенное должности остаётся.
  const own = String(PAWN.cpUnits[unit].acc ?? '').split(' ');
  for (const a of ['radio', 'lamp', 'pouches', 'antenna', 'grenades']) if (!own.includes(a) || a === 'pouches' || a === 'antenna' || a === 'grenades') p.acc.delete(a);
  if (d.chest === 'radio') p.acc.add('radio');
  // Нет правого наплечника — повязка на рукаве.
  if (p.armor === null || p.armorLight || d.arms === 'left' || d.arms === 'bare') p.band = cpClothBand(d, p.trim) ?? p.band;
}

/** Щитки ВС — вместе с бронёй: колени и голени цветом брони, у патруля ещё предплечья; прежние наплечники не нужны. */
function cpPlates(p: PixelSpec): void {
  if (p.armor !== 'flak' && p.armor !== 'recon') return;
  p.pads = null;
  p.knees = p.armorLight ? null : p.armorColor;
  if (p.armor === 'flak' && !p.armorLight) p.bracers = tone(p.armorColor, GP.cp.bracer);
}

/** Силовая броня без формы по частям (Легион, глава восстания без экипировки) и рекон/фляк по старым юнитам. */
function armored(p: PixelSpec, look: PawnLook, O: Outfit, base: string): void {
  const trim = O.trim === 'rank' ? look.color : (O.trim as string);
  p.trim = trim;
  p.acc = accessoriesOf(O, look.seed);
  p.top = base;
  p.topKind = 'uniform';
  p.sleeve = base;
  p.pants = shade(base);
  p.boots = PAWN.boots[look.faction] ?? G.boot;
  p.armor = O.style === 'marine' ? 'marine' : O.style === 'flak' ? 'flak' : 'recon';
  p.armorColor = (O.armor as string) ?? G.reconArmor;
  p.belt = (O.belt as string) ?? null;
  if (O.style === 'marine') {
    p.pads = p.armorColor;
    p.bigPads = p.acc.has('bigPads') || look.faction === 'ota';
    p.greaves = p.armorColor;
    p.bracers = p.armorColor;
  }
  cpPlates(p);
  if (p.acc.has('pack')) {
    p.pack = (O.pack as string) ?? G.pack;
    p.packHard = !O.pack;
  }
  if (p.acc.has('tank')) p.tank = G.tank;
  if (p.acc.has('cape')) p.cape = (O.cape as string) ?? '#6e1414';
  if (O.head === 'helmet') {
    p.head = 'marine';
    p.headColor = (O.helmet as string) ?? '#d6d3c8';
    p.headTrim = trim;
    p.visor = (O.visor as string) ?? '#15191e';
    p.eye = (O.eye as string) ?? '#ff4a3a';
    p.eyes = (O.eyes as number) ?? 1;
    p.glow = p.eye;
    p.energy = p.eye;
    p.crest = p.acc.has('crest');
  } else if (O.head === 'beret' || O.head === 'cadet') {
    p.head = O.head === 'beret' ? 'beret' : 'cadet';
    p.headColor = (O.head === 'beret' ? O.beret : O.cap) as string;
    p.hairStyle = 'short';
  } else if (O.head === 'recon') {
    p.head = 'recon';
    p.headColor = p.armorColor;
    p.headTrim = trim;
    p.glow = G.reconGlow;
  } else {
    p.face = 'gas';
    p.head = O.head === 'peaked' ? 'peaked' : 'flak';
    p.headColor = O.head === 'peaked' ? G.cap : G.helmet;
    p.headTrim = trim;
  }
  p.hand = WEAPON_POSE.gloves;
}

/** Военная экипировка армии без формы по частям (старые сохранения): форма, разгрузка, шлем, маска. */
function tactical(p: PixelSpec, look: PawnLook, O: Outfit): void {
  p.top = O.base as string;
  p.topKind = 'fatigues';
  p.sleeve = p.top;
  p.camo = O.camo ? String(O.camo).split(' ').filter(Boolean) : null;
  p.pants = shade(p.top);
  p.boots = G.boot;
  p.armor = O.rig === 'plate' ? 'plate' : O.rig === 'chest' ? 'chest' : null;
  if (p.armor) p.knees = GP.knee;
  p.armorColor = (O.rigColor as string) ?? '#4a5234';
  p.belt = PAWN.tactical.belt;
  p.acc = accessoriesOf(O, look.seed);
  if (O.head === 'helmet') {
    p.head = 'mich';
    p.headColor = O.helmet as string;
    p.nvg = !!O.nvg;
    p.hgoggles = (O.hgoggles as string) ?? null;
    p.hairStyle = 'bald';
  } else if (O.head === 'cap') {
    p.head = 'fieldcap';
    p.headColor = O.cap as string;
    p.hairStyle = 'short';
  }
  const f = tacticalFace(O, look.seed);
  if (f === 'gasmask') {
    p.face = 's10';
    p.faceColor = (O.mask as string) ?? '#17181a';
    p.lens = (O.lens as string) ?? '#2c3a46';
    p.filter = (O.filter as string) ?? '#232629';
    p.filterRing = (O.filterRing as string) ?? '#4d86b8';
  } else if (f === 'balaclava') {
    p.face = 'balaclava';
    p.faceColor = (O.mask as string) ?? '#3a3a30';
  } else if (O.goggles) {
    p.face = 'goggles';
    p.lens = O.goggles as string;
  }
  p.band = (O.armband as string) ?? p.band;
  p.patch = (O.lambda as string) || null;
  p.bandolier = (O.bandolier as string) ?? null;
  p.hand = handColor(look);
}

/** Одежда фракции и профессии без ателье и формы: комбинезон, роба, халат, костюм, кепка, колпак, капюшон. */
function outfit(p: PixelSpec, look: PawnLook, O: Outfit, base: string): void {
  p.top = base;
  p.sleeve = base;
  p.topKind = 'jumpsuit';
  p.pants = shade(base);
  p.collar = typeof O.collar === 'string' ? O.collar : null;
  p.zip = !!O.zip;
  const head = O.head as string;
  if (head === 'cap') { p.head = 'cap'; p.headColor = O.cap as string; p.hairStyle = p.hairStyle === 'long' || p.hairStyle === 'bun' ? 'short' : p.hairStyle; }
  if (head === 'chef') { p.head = 'chef'; p.headColor = O.chef as string; }
  if (head === 'hood') { p.head = 'hood'; p.headColor = O.hood as string; p.hairStyle = 'bald'; }
  if (head === 'bandana') { p.head = 'bandana'; p.headColor = O.cloth as string; }
  if (head === 'beret') { p.head = 'beret'; p.headColor = O.beret as string; }
  if (O.armband) p.band = O.armband as string;
  if (O.tie) { p.tie = O.tie as string; p.topKind = 'shirt'; p.outer = 'suitcoat'; p.outerColor = base; p.top = (O.collar as string) || '#e8e2d0'; p.sleeve = base; p.collar = null; }
  if (O.cross) { p.outer = 'labcoat'; p.outerColor = base; p.cross = O.cross as string; p.top = (O.collar as string) || '#cfccc4'; p.pants = '#5a5e66'; p.collar = null; }
  if (O.apron) p.apron = O.apron as string;
  if (O.hivis) p.hivis = O.hivis as string;
  if (O.bag) p.bag = O.bag as string;
  if (O.patch) p.patches = [O.patch as string, O.patch as string];
  if (O.facemask) { p.face = 'scarf'; p.faceColor = O.facemask as string; }
  if (O.convict) {
    p.outer = 'robe';
    p.outerColor = base;
    p.topKind = 'tee';
    p.number = (O.number as string) ?? '#ece6d2';
    p.beacon = [(O.band as string) ?? '#8d949c', (O.light as string) ?? '#58d0ff'];
    p.glow = p.beacon[1];
    p.hairStyle = 'bald';
    p.stubble = true;
  }
  // Повстанец с ранга — бронежилет и бандана; новобранец — без.
  const vestFrom = (O.vestFromRank as number | undefined) ?? 99;
  if (O.armor && O.vest !== false && look.rank >= vestFrom) {
    p.armor = 'vest';
    p.armorColor = O.armor === 'rank' ? look.color : (O.armor as string);
    p.belt = (O.belt as string) ?? null;
  } else if (head === 'bandana' && O.vest !== false && look.rank < vestFrom) p.head = null;
}

/** Санитар: плащ, маска на всё лицо, баллон за спиной, зелёный глаз. */
function cremator(p: PixelSpec, O: Outfit): void {
  p.outer = 'robe';
  p.outerColor = O.coat as string;
  p.top = O.coat as string;
  p.sleeve = O.coat as string;
  p.skin = (O.skin as string) ?? p.skin;
  p.face = 'gas';
  p.faceColor = O.mask as string;
  p.lens = O.eye as string;
  p.glow = O.eye as string;
  p.head = 'hood';
  p.headColor = O.coat as string;
  p.tank = O.tank as string;
  p.hairStyle = 'bald';
  p.boots = '#26272a';
  p.hand = '#3a3833';
}

/** Брюки под формой и комбинезоном — тоном темнее. */
const shade = (c: string): string => tone(c, -0.22);

const cache = new Map<string, PixelSpec>();

/** Ключ внешности — как у кэша фасолин (PawnCache). */
export function lookKey(look: PawnLook): string {
  return `${look.faction}|${look.rank}|${look.color}|${look.seed}|${look.profession ?? ''}|${look.kin ?? ''}|${look.band ?? ''}|${look.armband ?? ''}|${look.helmet ?? ''}|${look.vest ?? ''}|${look.clothesKey ?? (look.clothes ? 'c' : '')}|${look.fem === undefined ? '' : look.fem ? 'f' : 'm'}`;
}

/** Внешность пиксельной пешки (кэш по ключу внешности). */
export function pixelSpecOf(look: PawnLook): PixelSpec {
  const key = lookKey(look);
  let p = cache.get(key);
  if (p) return p;
  p = resolve(look);
  p.key = key;
  if (cache.size >= PIXEL.cache.specs) cache.delete(cache.keys().next().value!);
  cache.set(key, p);
  return p;
}

/** Женщина ли: по имени (look.fem), без него — по вещам. */
function isFemale(look: PawnLook): boolean {
  const C = look.clothes;
  return look.fem ?? (!!C && (C.top === 'dress' || C.top === 'blouse' || !!C.skirt || C.hat === 'kerchief' || C.hat === 'pillbox' || C.neck === 'pearls' || C.neck === 'shawl'));
}
/** Причёска по полу: женщина не лысая, мужчина — без пучка и чаще без длинных волос. */
function hairByGender(p: PixelSpec, look: PawnLook): void {
  if (look.faction === 'cp' || look.faction === 'ota') return;
  if (isFemale(look)) {
    if (p.hairStyle === 'bald') p.hairStyle = 'short';
    p.stubble = false;
  } else if (look.fem === false && (p.hairStyle === 'bun' || (p.hairStyle === 'long' && (look.seed >>> 6) & 1))) p.hairStyle = p.hairStyle === 'bun' ? 'short' : 'messy';
}
/**
 * Гражданская одежда — подробными картами (civilWear) и с личными деталями по внешности (civilOf). Форма, броня с
 * камуфляжем и плащ следователя рисуются по-своему; styled — внешность стороны целиком (армия, Легион, санитар).
 */
function civil(p: PixelSpec, look: PawnLook, styled: boolean, kitHat: boolean): void {
  const C = look.clothes;
  if (look.faction === 'ota' || styled) return;
  p.fineHat = civilHatted(p) && !kitHat && (look.faction !== 'cp' || C?.hat === p.head);
  if (p.agent?.on || !civilWears(p)) return;
  const rich = look.faction === 'admin' || look.profession === 'cwu_head';
  const poor = look.profession === 'outcast' || look.profession === 'thief' || look.profession === 'fugitive' || !!p.number;
  const tier = C?.tier ?? (rich ? 'rich' : poor ? 'poor' : 'middle');
  const c = civilOf(look.seed, tier, isFemale(look));
  p.civ = c;
  p.fine = true;
  if (!C || p.apron || p.hivis || p.cross) {
    c.bag = 'none';
    c.hands = p.hivis ? 'grey' : 'bare';
  }
  // Сумка и перчатки — мелочи верхней одежды: снял её — их нет.
  if (!p.outer) c.bag = 'none';
  if (p.bag) { c.bag = 'satchel'; c.bagColor = p.bag; p.bag = null; }
  if (p.pack || p.tank || p.cape || look.faction === 'cp') c.bag = 'none';
  // Место на груди занято: платок, брошь, медали.
  if (p.pocket || p.brooch || p.medals || look.faction === 'cp') c.chest = 'none';
  if (p.number) { c.bag = 'none'; c.chest = 'none'; c.hands = 'bare'; c.beard = 'none'; }
  if (c.beard === 'beard' || c.beard === 'goatee') p.stubble = false;
  // Штаны по достатку: цвет — вместе с тканью; под юбкой — чулки.
  if (p.skirt) {
    c.cloth = 'plain';
    if (p.pants === CLOTHES.pants[tier]) p.pants = CIVIL.stockings[tier][c.roll % CIVIL.stockings[tier].length];
  } else if (p.pants === CLOTHES.pants[tier]) {
    p.pants = CIVIL.pants[tier][Object.keys(CIVIL.extras[tier].cloth).indexOf(c.cloth) % CIVIL.pants[tier].length];
  } else if (c.cloth !== 'knees') c.cloth = 'plain';
  if (rich) c.cloth = 'plain';
  p.shoe = C?.shoe ?? (tier === 'rich' ? 'low' : 'laced');
  if (p.outer && c.hands !== 'bare' && p.hand === p.skin) p.hand = CIVIL.gloves[c.hands as keyof typeof CIVIL.gloves];
  if (c.sleeve === 'elbow' && !(p.outer ? CIVIL.elbowed.outer : CIVIL.elbowed.top).includes(p.outer ?? p.topKind)) c.sleeve = 'none';
  // Наручи силовой брони рисуются на предплечье: туда же — закатанный рукав, короткий рукав и меховая манжета.
  if (!p.bracers) {
    if (p.outer === 'camel') p.bracers = p.outerTrim;
    else if (!p.outer && (p.topKind === 'tee' || (c.sleeve === 'rolled' && (p.topKind === 'shirt' || p.topKind === 'jumpsuit')))) p.bracers = p.skin;
  }
}

/** Ключи общих слоёв ног и рук. */
function layerKeys(p: PixelSpec): void {
  const camo = p.camo?.join(',') ?? '';
  const sleeve = p.topKind === 'undershirt' && !p.outer ? p.skin : p.sleeve;
  p.legsKey = `${p.pants}|${p.boots}|${p.legCamo?.join(',') ?? camo}|${p.knees ?? ''}|${p.armor === 'flak' || p.armor === 'recon' ? p.armor + (p.armorLight ? '-' : '') : ''}|${cpLegKey(p)}|${p.greaves ?? ''}|${p.energy ?? ''}|${p.civ ? `${p.civ.cloth}${p.civ.tier === 'poor' ? 0 : 1}${p.shoe}${p.skirt ? 's' : ''}` : ''}`;
  p.armsKey = `${sleeve}|${p.hand}|${p.band ?? ''}|${p.patch ?? ''}|${p.acc.has('chevrons') ? p.trim : ''}|${p.acc.has('medic') ? 1 : ''}|${camo}|${p.bracers ?? ''}|${sleeveKey(p)}`;
}

/** Разбор без кэша (тесты, листы). */
export function resolve(look: PawnLook): PixelSpec {
  const p = blank(look);
  hairByGender(p, look);
  const O = outfitOf(look);
  const base = O.base === 'rank' ? look.color : ((O.base as string | undefined) ?? look.color);
  const K = kitLookOf(look, O);
  if (K) kit(p, look, K, base);
  else if (!look.clothes && (O.style === 'marine' || O.style === 'flak' || O.style === 'recon')) armored(p, look, O, base);
  else if (!look.clothes && O.style === 'tactical') tactical(p, look, O);
  else if (O.style === 'cremator') cremator(p, O);
  else if (look.clothes) {
    // Только убор и обувь или пальто без своего низа — поверх одежды роли.
    const over = !!look.clothes.bare || !!look.clothes.noTop;
    if (over) outfit(p, look, O, base);
    dress(p, look, over);
    if (look.vest) { p.armor = 'vest'; p.armorColor = look.vest; }
    if (look.helmet) { p.head = 'mich'; p.headColor = look.helmet; p.hairStyle = 'bald'; }
    if (O.facemask) { p.face = 'scarf'; p.faceColor = O.facemask as string; }
  } else {
    outfit(p, look, O, base);
    if (look.vest) { p.armor = 'vest'; p.armorColor = look.vest; }
    if (look.helmet) { p.head = 'mich'; p.headColor = look.helmet; p.hairStyle = 'bald'; }
  }
  agentPieces(p, look, K ?? {});
  // Платок, натянутый на лицо: без маски — на лице; под очками — на рту; под противогазом и шлемом не носят (Gear.clashes).
  if (p.neck === 'mask') {
    if (!p.face) { p.face = 'scarf'; p.faceColor = p.neckColor; }
    else if (p.face === 'goggles') p.mouth = p.neckColor;
    p.neck = null;
  }
  if (p.head === 'hood' || p.head === 'kerchief' || p.head === 'ushanka' || p.head === 'beanie') {
    if (p.hairStyle === 'long' || p.hairStyle === 'bun') p.hairStyle = 'short';
  }
  // Пучок на макушке под любым убором примят.
  if (p.head && p.hairStyle === 'bun') p.hairStyle = 'short';
  // Повязка десанта (временный боец, systems/Airlift) — поверх своей и семейной, при любой форме и броне;
  // та же лента — по каске: повязку под наплечниками Легиона и за оружием не видно.
  if (look.armband) { p.band = look.armband; p.mark = look.armband; }
  civil(p, look, !K && (O.style === 'cremator' || (!look.clothes && !!O.style)), !!K?.head);
  layerKeys(p);
  return p;
}
