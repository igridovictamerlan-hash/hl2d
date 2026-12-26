/** Что написать на табличке над человеком: имя, звание или работа, служба, значок. Описание — docs/rendering.md «Таблички над людьми». */
import type { Character } from './Character';
import { AIRLIFT } from '../config/airlift';
import { CP_DIVISIONS, FACTIONS, REBEL_RANKS, cpUnit, rankOf } from '../config/factions';
import { LOYALTY } from '../config/loyalty';
import { PLATES, type PlateIcon } from '../config/plates';
import { PROFESSIONS, type ProfessionId } from '../config/professions';
import { GANG_RANKS } from '../config/gangWar';
import { apparentFaction, displayName } from './cover';
import { FIGHT_RANKS } from '../config/martial';
import { fightText, rankAt } from './martial';

const SECRET = new Set<string>(PLATES.secret);
const BAR = new Set<string>(PLATES.barStaff);

/**
 * Видит ли viewer «тайную» профессию c (PLATES.secret: бандит, вор, беглец): себя — да; бойцов банд — только тот,
 * кто сам в банде. Остальным такой — просто «Гражданин», без цвета и названия банды.
 */
export function seesCrew(viewer: Character | null, c: Character): boolean {
  if (viewer === c || !c.profession || !SECRET.has(c.profession)) return true;
  return !!viewer && viewer.gang >= 0 && c.gang >= 0;
}

/** Гражданин в форме лоялиста (видно по одежде). */
export function isLoyalistUniform(c: Character): boolean {
  return c.faction === 'citizen' && !c.disguised && c.loyalty >= LOYALTY.uniform.min;
}

export interface PlateStatus {
  text: string;
  color: string;
}

export interface PlateInfo {
  name: string;
  /** Звание или работа: «Сержант», «Повар ТС», «Ветеран». */
  role: string;
  /** То же с местом службы — для полной таблички: «Сержант · Патрульная служба». */
  full: string;
  /** Цвет звания, значка и полоски. */
  color: string;
  nameColor: string;
  icon: PlateIcon | null;
}

/** Кем человек выглядит: в маскировке всё — и звание, и цвет — по личине. */
function seenAs(c: Character, viewer: Character | null): { faction: Character['faction']; rank: number; prof: ProfessionId | null } {
  const cv = c.disguised ? c.cover : null;
  const prof = c.disguised ? cv?.profession ?? null : c.profession;
  return { faction: apparentFaction(c), rank: c.disguised ? cv?.rank ?? 0 : c.rank, prof: c.disguised || seesCrew(viewer, c) ? prof : null };
}

const out: { role: string; org: string; icon: PlateIcon | null; color: string } = { role: '', org: '', icon: null, color: '' };

function describe(c: Character, viewer: Character | null): typeof out {
  const { faction, rank, prof } = seenAs(c, viewer);
  const P = prof ? PROFESSIONS[prof] : null;
  const r = rankOf(faction, rank);
  out.color = r ? r.color : FACTIONS[faction].label;
  out.icon = (prof && PLATES.icons[prof]) || null;
  out.org = '';
  switch (faction) {
    case 'cp': {
      const u = cpUnit(rank);
      out.role = u.short;
      out.icon = PLATES.cpIcons[u.unit];
      out.org = u.unit === 'cdt' || u.unit === 'instr' ? PLATES.org.academy : PLATES.org[CP_DIVISIONS[u.group].id];
      break;
    }
    case 'rebel':
      out.role = r?.name ?? FACTIONS.rebel.role;
      out.icon = PLATES.rebelIcons[REBEL_RANKS[Math.max(0, Math.min(REBEL_RANKS.length - 1, rank))].unit];
      out.org = PLATES.org.rebel;
      break;
    case 'ota':
      out.role = prof === 'cremator' ? P!.name : prof === 'ota_king' ? PLATES.roles.praetor : PLATES.roles.ota;
      out.org = prof === 'cremator' ? PLATES.org.cremator : PLATES.org.ota;
      break;
    case 'cwu':
      out.role = P?.faction === 'cwu' ? P.name : PLATES.roles.cwu;
      out.org = PLATES.org.cwu;
      break;
    case 'admin':
      out.role = FACTIONS.admin.role;
      out.icon = 'building';
      out.org = PLATES.org.admin;
      break;
    default:
      out.role = P?.name ?? FACTIONS[faction].role;
      // Боец банды — своим и чужим бандитам виден его ранг (systems/GangRanks).
      if (prof && c.gang >= 0 && c.gangRank >= 0 && !c.disguised) {
        const g = GANG_RANKS.list[c.gangRank];
        out.role = g.name;
        out.icon = g.icon;
      }
      if (prof && BAR.has(prof)) out.org = PLATES.org.bar;
      else if (isLoyalistUniform(c)) {
        out.role = PLATES.roles.loyalist;
        out.icon = 'medal';
      }
      if (isLoyalistUniform(c)) out.color = LOYALTY.uniform.label;
  }
  return out;
}

/** Звание или работа одной строкой: «Сержант», «Повар ТС», «Гражданин»; десант — «Спецназ · десант». */
export function roleLabel(c: Character, viewer: Character | null = null): string {
  const { role } = describe(c, viewer);
  return c.temp && !c.reserve ? `${role} · ${AIRLIFT.label}` : role;
}

/** Табличка человека c глазами viewer; gang — банда, если viewer её видит. */
export function plateInfo(c: Character, viewer: Character | null, gang: { name: string; color: string } | null = null): PlateInfo {
  const role = roleLabel(c, viewer);
  const d = describe(c, viewer);
  const org = gang ? `«${gang.name}»` : d.org;
  // Имя, которое начинается с должности («Комендант Бондарь», «Поднадзорный Л-150»), — без повтора.
  let name = displayName(c);
  if (name.startsWith(`${d.role} `)) name = name.slice(d.role.length + 1);
  const short = role.endsWith(' ТС') ? role.slice(0, -3) : role;
  // Ники сопротивления: армия — жёлтые, глава и «Гроза» — красные (партизан под личиной — как все).
  const rebel = c.faction === 'rebel' && !c.disguised;
  const color = plateColor(gang ? gang.color : d.color);
  return {
    name, role, full: org ? `${short} · ${org}` : role, color, icon: d.icon,
    nameColor: c.isPlayer ? PLATES.playerNameColor : rebel ? color : PLATES.nameColor,
  };
}

/** Что с человеком сейчас — отдельной строкой, работа и звание остаются на месте; ничего — null. */
export function plateStatus(c: Character, viewer: Character | null, now: number): PlateStatus | null {
  const S = PLATES.status;
  if (c.downed) return c.evacStable ? S.evac : { text: S.downed.text.replace('{n}', String(Math.max(0, Math.ceil(c.downedUntil - now)))), color: S.downed.color };
  const phase = c.law.phase;
  if (phase === 'cuffed' || phase === 'entering') return c.law.captive ? S.captive : c.law.parked ? S.parked : S.cuffed;
  // Бессрочно сидят только в тюрьме Протектората (повстанцы).
  if (phase === 'jailed') return c.law.jailUntil === Infinity ? S.prison : S.cell;
  if (c === viewer && c.disguised) return S.cover;
  // Дерётся — видно, насколько хорошо (часть мира martial: школу и ранг уже посчитали).
  if (c !== viewer && c.fight && c.melee.engaged && c.melee.stance > now && c.alive) return { text: fightText(c), color: FIGHT_RANKS[rankAt(c.fight.level)].color };
  return null;
}

const colors = new Map<string, string>();

/** Цвет стороны, читаемый на тёмной табличке: тусклый смешивается с белым до PLATES.minLuma. */
export function plateColor(hex: string): string {
  let c = colors.get(hex);
  if (c !== undefined) return c;
  c = hex;
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (m) {
    const rgb = [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
    const luma = (q: readonly number[]) => 0.2126 * (q[0] / 255) ** 2.2 + 0.7152 * (q[1] / 255) ** 2.2 + 0.0722 * (q[2] / 255) ** 2.2;
    let q = rgb;
    for (let k = 1; k <= 20 && luma(q) < PLATES.minLuma; k++) q = rgb.map((n) => n + ((255 - n) * k) / 20);
    c = `#${q.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`;
  }
  colors.set(hex, c);
  return c;
}
