import { PlayerRecord } from '../types/fm27';
import { RecruitmentTarget, clampAttributeValue } from '../types/fmSave';
import {
  IN_POSSESSION_ROLES,
  doesPlayerMatchRolePositionGroups,
  getRolePositionGroups,
  scorePlayerForFm27Role,
} from './fm27RoleMatcher';
import { readValidAge } from './ageValidity';
import { resolveTargetContractExpiryMonths } from './contractExpiryHelper';
import { formatNation } from './displayValue';
import { resolvePositionRatingsWithPrimaryFallback } from './fmPositionParser';
import { isActiveClubPlayer, resolveClubWeeklyWageShare } from './loanSemantics';
import { classifyPositionGroup } from './positionGroup';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatClubMoney,
  formatExactMoney,
  formatWeeklyWage,
  type CurrencySymbol,
} from './formatting';
import { resolveTargetExpectedWagePw } from './targetWagePrecedence';
import { readValidMarketValue } from './valuationGuards';

export interface TargetAttributeChip {
  label: string;
  value: number;
}

export interface TargetRoleFit {
  roleName: string;
  fitPct: number | null;
}

export type ExactPositionSlot =
  'GK' | 'DL' | 'DR' | 'DC' | 'DM' | 'MC' | 'AML' | 'AMR' | 'AMC' | 'STC';

export interface TargetDepthEvaluation {
  slot: ExactPositionSlot;
  count: number;
  isGenuineGap: boolean;
  label: string;
}

export type PlaybookArchetypeName =
  | 'Goal Threat'
  | 'Wide Runner'
  | 'Midfield Runner/Organiser'
  | 'Defensive Organiser'
  | 'Flexible Full-Back'
  | 'Goalkeeper Standard';

export interface PlaybookArchetypeMatch {
  name: PlaybookArchetypeName;
  score: number;
  keyAttrs: string[];
  badgeTone: 'rose' | 'sky' | 'emerald' | 'amber' | 'indigo' | 'purple';
}

export interface TargetContractDisplay {
  primaryLabel: string;
  wageLabel: string | null;
  trialBadge: string | null;
}

type PositionSlot = 'GK' | 'DC' | 'FB' | 'DM_MC' | 'AM_W' | 'ST';

const MAX_POSITION_SLOT_CACHE_SIZE = 512;
const EXACT_POSITION_SLOT_CACHE = new Map<string, ExactPositionSlot>();
const POSITION_SLOT_CACHE = new Map<string, PositionSlot>();

function setBoundedSlotCache<V>(cache: Map<string, V>, key: string, value: V): V {
  if (cache.size >= MAX_POSITION_SLOT_CACHE_SIZE) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, value);
  return value;
}

export function classifyExactPositionSlot(position: string): ExactPositionSlot {
  const p = (position || '').trim().toUpperCase();
  if (!p) return 'MC';
  const cached = EXACT_POSITION_SLOT_CACHE.get(p);
  if (cached !== undefined) return cached;

  let slot: ExactPositionSlot;
  if (p.includes('GK')) slot = 'GK';
  else if (/\bSTC?\b|\bCF\b|ST\s*\(/.test(p)) slot = 'STC';
  else if (/(AM|M)\s*\(?L|\b(LWF?|LM)\b/.test(p)) slot = 'AML';
  else if (/(AM|M)\s*\(?R|\b(RWF?|RM)\b/.test(p)) slot = 'AMR';
  else if (/AM\s*\(?C/.test(p)) slot = 'AMC';
  else if (/(D|WB)\s*\(?L|\bLW?B\b/.test(p)) slot = 'DL';
  else if (/(D|WB)\s*\(?R|\bRW?B\b/.test(p)) slot = 'DR';
  else if (/D\s*\(?C|CB/.test(p)) slot = 'DC';
  else if (p.includes('DM')) slot = 'DM';
  else if (/M\s*\(?C/.test(p)) slot = 'MC';
  else if (p.startsWith('D')) slot = 'DC';
  else if (p.startsWith('A') || p.startsWith('F')) slot = 'STC';
  else slot = 'MC';

  return setBoundedSlotCache(EXACT_POSITION_SLOT_CACHE, p, slot);
}

export function classifyPositionSlot(position: string): PositionSlot {
  const p = (position || '').trim().toUpperCase();
  if (!p) return 'DM_MC';
  const cached = POSITION_SLOT_CACHE.get(p);
  if (cached !== undefined) return cached;

  let slot: PositionSlot;
  if (p.includes('GK')) slot = 'GK';
  else if (/\bSTC?\b|\bCF\b|ST\s*\(/.test(p)) slot = 'ST';
  else if (/AM\s*\(?[LRC]|AM \(|M\s*\(?[LR]|M\/AM/.test(p)) slot = 'AM_W';
  else if (/WB|D\s*\(?[LR]|FB/.test(p)) slot = 'FB';
  else if (/D\s*\(?C|CB/.test(p)) slot = 'DC';
  else if (/DM|M\s*\(?C/.test(p)) slot = 'DM_MC';
  else if (p.startsWith('D')) slot = 'DC';
  else if (p.startsWith('A') || p.startsWith('F')) slot = 'ST';
  else slot = 'DM_MC';

  return setBoundedSlotCache(POSITION_SLOT_CACHE, p, slot);
}

type AttrKey = keyof RecruitmentTarget['attributes'];

function readTargetAttr(target: RecruitmentTarget, keys: readonly AttrKey[]): number {
  const attrs = target.attributes || {};
  for (const key of keys) {
    const val = attrs[key];
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return clampAttributeValue(val);
    }
  }
  return 10;
}

const POSITION_ATTR_SPECS: Record<PositionSlot, ReadonlyArray<readonly [string, ...AttrKey[]]>> = {
  GK: [
    ['Ref', 'reflexes', 'agility'],
    ['Han', 'handling', 'firstTouch'],
    ['Aer', 'aerialReach', 'jumpingReach'],
    ['Pos', 'positioning', 'decisions', 'keyDecision'],
  ],
  DC: [
    ['Tck', 'tackling'],
    ['Mar', 'marking', 'tackling'],
    ['Pos', 'positioning', 'decisions', 'keyDecision'],
    ['Jum', 'jumpingReach', 'strength'],
  ],
  FB: [
    ['Pac', 'pace', 'keyPace', 'acceleration'],
    ['Sta', 'stamina', 'keyStamina'],
    ['Tck', 'tackling'],
    ['Cro', 'crossing', 'passing'],
  ],
  DM_MC: [
    ['Pas', 'passing', 'vision', 'keyVision'],
    ['Dec', 'decisions', 'keyDecision'],
    ['Wor', 'workRate', 'determination'],
    ['Sta', 'stamina', 'keyStamina'],
  ],
  AM_W: [
    ['Pac', 'pace', 'keyPace', 'acceleration'],
    ['Drb', 'dribbling', 'technique', 'firstTouch'],
    ['Off', 'offTheBall', 'vision', 'keyVision'],
    ['Pas', 'passing', 'crossing'],
  ],
  ST: [
    ['Fin', 'finishing'],
    ['Off', 'offTheBall', 'anticipation'],
    ['Pac', 'pace', 'keyPace', 'acceleration'],
    ['Com', 'composure', 'decisions', 'keyDecision'],
  ],
};

/**
 * Returns 4 position-relevant visible attributes for a scouted target card.
 * - GK: Ref, Han, Aer, Pos
 * - DC: Tck, Mar, Pos, Jum
 * - FB/WB: Pac, Sta, Tck, Cro
 * - DM/MC: Pas, Dec, Wor, Sta
 * - AM/W: Pac, Drb, Off, Pas
 * - ST: Fin, Off, Pac, Com
 */
export function getPositionRelevantAttributes(target: RecruitmentTarget): TargetAttributeChip[] {
  return POSITION_ATTR_SPECS[classifyPositionSlot(target.primaryPosition)].map(
    ([label, ...keys]) => ({
      label,
      value: readTargetAttr(target, keys),
    }),
  );
}

/**
 * Stable identifier for a squad member in the compare tray. Real FM uids are
 * positive, so the fallback is negative to keep the two pools apart.
 */
export function resolveSquadPlayerUid(player: PlayerRecord): number {
  if (typeof player.uid === 'number' && Number.isFinite(player.uid) && player.uid > 0) {
    return player.uid;
  }
  let hash = 0;
  for (let i = 0; i < player.id.length; i += 1) {
    hash = (hash * 31 + player.id.charCodeAt(i)) | 0;
  }
  return -Math.abs(hash || 1);
}

/**
 * Wraps a current squad member as a RecruitmentTarget so the shared compare
 * tray, capacity rules and comparison chart handle it exactly like a scouted
 * target.
 */
export function buildCompareTargetFromSquadPlayer(
  player: PlayerRecord,
  clubName?: string | null,
): RecruitmentTarget {
  const trimmedClub = typeof clubName === 'string' ? clubName.trim() : '';
  return {
    uid: resolveSquadPlayerUid(player),
    name: player.name,
    age: player.age,
    nationality: formatNation(player.nation),
    primaryPosition: player.position,
    secondaryPositions: Array.isArray(player.secondaryPositions)
      ? [...player.secondaryPositions]
      : undefined,
    positionRatings: player.positionRatings ?? null,
    currentClub: trimmedClub || 'Current squad',
    personality: player.personality ?? null,
    preferredFoot: player.preferredFoot ?? null,
    heightCm: typeof player.heightCm === 'number' ? player.heightCm : null,
    currentWagePw: player.wagePw,
    transferValue: typeof player.marketValue === 'number' ? player.marketValue : null,
    transferValueState: player.marketValueState,
    contractDetails: player.contractDetails ?? null,
    isFreeAgent: false,
    contractExpiryMonths:
      typeof player.contractExpiryMonths === 'number' ? player.contractExpiryMonths : 0,
    expires: player.expires,
    demandedWageEur: player.wagePw,
    scoutBadges: Array.isArray(player.scoutBadges) ? [...player.scoutBadges] : undefined,
    traits: Array.isArray(player.traits) ? [...player.traits] : undefined,
    attributes: { ...player.attributes },
  };
}

const EMPTY_TARGET_ATTRIBUTES: RecruitmentTarget['attributes'] = {};

function readPositiveAttr(val: number | undefined, fallback = 0): number {
  return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : fallback;
}

export function buildScoutTargetPlayerRecord(
  target: RecruitmentTarget,
  precomputedExactSlot?: ExactPositionSlot,
  precomputedPositionRatings?: ReadonlyMap<string, number>,
): PlayerRecord {
  const a = target.attributes || EMPTY_TARGET_ATTRIBUTES;
  const exactSlot = precomputedExactSlot ?? classifyExactPositionSlot(target.primaryPosition);
  const resolvedPositionRatings =
    precomputedPositionRatings ??
    resolvePositionRatingsWithPrimaryFallback(target.positionRatings, exactSlot);
  const positionRatings: Record<string, number> = {};
  for (const [code, rating] of resolvedPositionRatings) {
    positionRatings[code] = rating;
  }

  const trimmedExpires = typeof target.expires === 'string' ? target.expires.trim() : '';
  const resolvedExpiryMonths = target.isFreeAgent ? 0 : resolveTargetContractExpiryMonths(target);

  return {
    id: `scout-${target.uid}`,
    uid: target.uid,
    number: 0,
    name: target.name,
    position: target.primaryPosition || 'MC',
    secondaryPositions: Array.isArray(target.secondaryPositions)
      ? [...target.secondaryPositions]
      : undefined,
    apps: '0',
    minutes: 0,
    rating: null,
    goals: 0,
    xG: 0,
    xGPer90: 0,
    assists: 0,
    xA: 0,
    xAPer90: 0,
    drbPer90: 0,
    prPassesPer90: 0,
    hdrPct: 0,
    intPer90: 0,
    tckPct: 0,
    personality: target.personality || 'Balanced',
    age: readValidAge(target.age) ?? NaN,
    ability: 2.5,
    potential: 3.0,
    condition: 100,
    sharpness: 100,
    preferredFoot: target.preferredFoot || 'Right',
    heightCm: target.heightCm ?? undefined,
    expires:
      trimmedExpires ||
      (target.isFreeAgent
        ? 'Unattached (Free Agent)'
        : resolvedExpiryMonths !== null
          ? `<= ${resolvedExpiryMonths}m`
          : '--'),
    contractExpiryMonths: resolvedExpiryMonths ?? 0,
    contractDetails: target.contractDetails ?? undefined,
    nation: formatNation(target.nationality),
    wagePw: resolveTargetExpectedWagePw(target) ?? 0,
    marketValue: target.transferValue ?? null,
    marketValueState: target.transferValueState,
    marketValueCapped: target.transferValueState === 'capped',
    status: 'Rotation',
    positionRatings,
    traits: Array.isArray(target.traits) ? [...target.traits] : [],
    scoutBadges: Array.isArray(target.scoutBadges) ? [...target.scoutBadges] : [],
    attributes: {
      pace: readPositiveAttr(a.pace, readPositiveAttr(a.keyPace)),
      acceleration: readPositiveAttr(a.acceleration),
      stamina: readPositiveAttr(a.stamina, readPositiveAttr(a.keyStamina)),
      strength: readPositiveAttr(a.strength),
      agility: readPositiveAttr(a.agility),
      balance: readPositiveAttr(a.balance),
      jumpingReach: readPositiveAttr(a.jumpingReach),
      naturalFitness: readPositiveAttr(a.naturalFitness),
      determination: readPositiveAttr(a.determination),
      passing: readPositiveAttr(a.passing),
      finishing: readPositiveAttr(a.finishing),
      tackling: readPositiveAttr(a.tackling),
      marking: readPositiveAttr(a.marking),
      firstTouch: readPositiveAttr(a.firstTouch),
      technique: readPositiveAttr(a.technique),
      dribbling: readPositiveAttr(a.dribbling),
      crossing: readPositiveAttr(a.crossing),
      heading: readPositiveAttr(a.heading),
      longShots: readPositiveAttr(a.longShots),
      decisions: readPositiveAttr(a.decisions, readPositiveAttr(a.keyDecision)),
      vision: readPositiveAttr(a.vision, readPositiveAttr(a.keyVision)),
      workRate: readPositiveAttr(a.workRate),
      offTheBall: readPositiveAttr(a.offTheBall),
      positioning: readPositiveAttr(a.positioning),
      anticipation: readPositiveAttr(a.anticipation),
      composure: readPositiveAttr(a.composure),
      concentration: readPositiveAttr(a.concentration),
      teamwork: readPositiveAttr(a.teamwork),
      flair: readPositiveAttr(a.flair),
      bravery: readPositiveAttr(a.bravery),
      aggression: readPositiveAttr(a.aggression),
      leadership: readPositiveAttr(a.leadership),
      reflexes: readPositiveAttr(a.reflexes),
      handling: readPositiveAttr(a.handling),
      aerialReach: readPositiveAttr(a.aerialReach),
      commandOfArea: readPositiveAttr(a.commandOfArea),
      communication: readPositiveAttr(a.communication),
      oneOnOnes: readPositiveAttr(a.oneOnOnes),
      kicking: readPositiveAttr(a.kicking),
      throwing: readPositiveAttr(a.throwing),
      rushingOut: readPositiveAttr(a.rushingOut),
      punching: readPositiveAttr(a.punching),
      eccentricity: readPositiveAttr(a.eccentricity),
      corners: readPositiveAttr(a.corners),
      freeKicks: readPositiveAttr(a.freeKicks),
      penalties: readPositiveAttr(a.penalties),
      longThrows: readPositiveAttr(a.longThrows),
    },
    ipRole: '',
    oopRole: '',
    notes: '',
  };
}

/**
 * Computes the Best FM27 In-Possession Role and Fit % for a scouted target
 * using the canonical fm27RoleMatcher engine.
 */
export function computeTargetBestRoleFit(target: RecruitmentTarget): TargetRoleFit {
  const adapter = buildScoutTargetPlayerRecord(target);
  const matchingRoles = IN_POSSESSION_ROLES.filter((role) =>
    doesPlayerMatchRolePositionGroups(
      adapter.position,
      adapter.secondaryPositions,
      getRolePositionGroups(role),
    ),
  );
  const pool = matchingRoles.length > 0 ? matchingRoles : IN_POSSESSION_ROLES;

  let bestRole = pool[0]?.name || 'Central Midfielder';
  let bestScore = -1;

  for (const role of pool) {
    const score = scorePlayerForFm27Role(adapter, role);
    if (score !== null && score > bestScore) {
      bestScore = score;
      bestRole = role.name;
    }
  }

  return {
    roleName: bestRole,
    fitPct: bestScore >= 0 ? bestScore : null,
  };
}

function getExactSlotFamiliarity(
  positionRatings: Record<string, number>,
  slot: ExactPositionSlot,
): number {
  const upperMap = new Map<string, number>();
  for (const [k, v] of Object.entries(positionRatings)) {
    if (typeof v === 'number' && Number.isFinite(v)) {
      upperMap.set(k.toUpperCase(), v);
    }
  }
  if (slot === 'STC') {
    return Math.max(upperMap.get('STC') ?? 0, upperMap.get('ST') ?? 0, upperMap.get('CF') ?? 0);
  }
  if (slot === 'DC') {
    return Math.max(upperMap.get('DC') ?? 0, upperMap.get('CB') ?? 0);
  }
  return upperMap.get(slot) ?? 0;
}

/**
 * Counts how many senior/first-team club players have natural/accomplished familiarity (>= 15/20)
 * at the target's exact position slot (GK, DL, DR, DC, DM, MC, AML, AMR, AMC, STC).
 * Excludes Youth squad members so depth reflects genuine first-team cover.
 * Only flags `isGenuineGap: true` when exact-slot senior depth is <= 2.
 */
export function evaluateTargetSquadDepth(
  targetPosition: string,
  squadPlayers: PlayerRecord[],
): TargetDepthEvaluation {
  const exactSlot = classifyExactPositionSlot(targetPosition);
  const count = squadPlayers.filter((p) => {
    if (
      !isActiveClubPlayer(p) ||
      p.status === 'Youth' ||
      p.status === 'Surplus' ||
      /surplus/i.test(p.contractDetails?.promisedPlayingTime || '')
    ) {
      return false;
    }

    const hasRatings =
      p.positionRatings &&
      Object.values(p.positionRatings).some((v) => typeof v === 'number' && Number.isFinite(v));
    if (hasRatings && p.positionRatings) {
      return getExactSlotFamiliarity(p.positionRatings, exactSlot) >= 15;
    }

    if (classifyExactPositionSlot(p.position) === exactSlot) return true;
    const secondary = (p.secondaryPositions || [])
      .join(', ')
      .split(/[,/]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return secondary.some((tok) => classifyExactPositionSlot(tok) === exactSlot);
  }).length;

  const isGenuineGap = count <= 2;
  return {
    slot: exactSlot,
    count,
    isGenuineGap,
    label: isGenuineGap ? `Priority GAP · ${count} at club` : `Depth: ${count} at club`,
  };
}

export interface PartitionedContractTerms {
  releaseClauses: Array<{ type: string; amount: number }>;
  otherClauses: NonNullable<NonNullable<PlayerRecord['contractDetails']>['otherClauses']>;
  bonuses: {
    appearanceFee: number | null;
    goalBonus: number | null;
    assistBonus: number | null;
    cleanSheetBonus: number | null;
    unusedSubFee: number | null;
  };
  loanWageContributionPct: number | null;
}

import { formatContractClauseSummary } from './contractClauseFormat';

export { formatContractClauseSummary };

/**
 * Separates genuine Release Clauses from Match Bonuses (Appearance Fee, Goal Bonus,
 * Assist Bonus, Clean Sheet Bonus, Unused Sub Fee) and structured 0.14.10 clauses
 * so match bonuses never appear inside Release Clauses.
 */
export function partitionContractClausesAndBonuses(
  contractDetails?: PlayerRecord['contractDetails'],
): PartitionedContractTerms {
  const bonuses = {
    appearanceFee: contractDetails?.bonuses?.appearanceFee ?? null,
    goalBonus: contractDetails?.bonuses?.goalBonus ?? null,
    assistBonus: contractDetails?.bonuses?.assistBonus ?? null,
    cleanSheetBonus: contractDetails?.bonuses?.cleanSheetBonus ?? null,
    unusedSubFee: contractDetails?.bonuses?.unusedSubFee ?? null,
  };

  const releaseClauses: Array<{ type: string; amount: number }> = [];
  for (const rc of contractDetails?.releaseClauses || []) {
    const t = (rc.type || '').toLowerCase();
    if (/appearance/.test(t)) {
      if (!bonuses.appearanceFee && rc.amount > 0) bonuses.appearanceFee = rc.amount;
    } else if (/assist\s*bonus/.test(t)) {
      if (!bonuses.assistBonus && rc.amount > 0) bonuses.assistBonus = rc.amount;
    } else if (/goal\s*bonus/.test(t)) {
      if (!bonuses.goalBonus && rc.amount > 0) bonuses.goalBonus = rc.amount;
    } else if (/clean\s*sheet/.test(t)) {
      if (!bonuses.cleanSheetBonus && rc.amount > 0) bonuses.cleanSheetBonus = rc.amount;
    } else if (/unused\s*sub/.test(t)) {
      if (!bonuses.unusedSubFee && rc.amount > 0) bonuses.unusedSubFee = rc.amount;
    } else {
      releaseClauses.push(rc);
    }
  }

  const otherClauses = Array.isArray(contractDetails?.otherClauses)
    ? contractDetails.otherClauses
    : [];

  return {
    releaseClauses,
    otherClauses,
    bonuses,
    loanWageContributionPct:
      typeof contractDetails?.loanWageContributionPct === 'number'
        ? contractDetails.loanWageContributionPct
        : null,
  };
}

/**
 * Generates contract notes flagging bloated Unused Sub fees,
 * low Release Clauses, steep yearly wage rises, and appearance-based extensions.
 */
export function getPlaybookContractNotes(
  player: PlayerRecord,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): string[] {
  const notes: string[] = [];
  const { releaseClauses, otherClauses, bonuses } = partitionContractClausesAndBonuses(
    player.contractDetails,
  );

  if (
    typeof bonuses.unusedSubFee === 'number' &&
    bonuses.unusedSubFee > 0 &&
    (bonuses.unusedSubFee >= 50 ||
      (player.wagePw > 0 && bonuses.unusedSubFee >= player.wagePw * 0.1))
  ) {
    notes.push(
      `Bloated Unused Sub Fee (${formatExactMoney(bonuses.unusedSubFee, currencySymbol)}/match) — strip or cap unused-sub bonuses in the next renewal to protect matchday cashflow.`,
    );
  }

  const validMarketValue = readValidMarketValue(player, { requirePositive: true });
  for (const rc of releaseClauses) {
    if (typeof rc.amount !== 'number' || !Number.isFinite(rc.amount) || rc.amount <= 0) continue;
    const belowMarket = validMarketValue !== null && rc.amount < validMarketValue * 0.85;
    const lowForKeyAsset =
      rc.amount <= 250000 && (player.ability >= 3.0 || player.potential >= 3.5);
    if (belowMarket || lowForKeyAsset) {
      notes.push(
        `Low Release Clause (${rc.type}: ${formatExactMoney(rc.amount, currencySymbol)}) — renegotiate or remove before rival bids trigger it below true value.`,
      );
    }
  }

  for (const clause of otherClauses) {
    if (
      clause.category === 'wage_rise' &&
      typeof clause.percentage === 'number' &&
      clause.percentage >= 10
    ) {
      notes.push(
        `Steep ${formatContractClauseSummary(clause)} — compounds payroll every summer; flatten or cap on next renewal.`,
      );
    } else if (clause.category === 'extension') {
      notes.push(
        `Automatic Extension Clause (${formatContractClauseSummary(clause)}) — factor appearance trigger into squad rotation and renewal timing.`,
      );
    }
  }

  return notes;
}

/**
 * Scores a player or scouted target against the 6 FM27 Recruitment Archetypes:
 * - Goal Threat (ST: Fin/Com/Off/Pac or Jum)
 * - Wide Runner (AML/AMR: Pac/Acc/Off/Wor/Sta/Cro/Drb)
 * - Midfield Runner/Organiser (DM/MC: Sta/Wor/Dec/Pos/Fir/Pas)
 * - Defensive Organiser (DC: Pos/Ant/Con/Jum/Ldr)
 * - Flexible Full-Back (DL/DR: Tck/Pos/Sta/Pac/Acc/Pas)
 * - Goalkeeper Standard (GK: Natural GK + Agi/Ref)
 */
export function evaluatePlaybookArchetype(
  position: string,
  attributes: RecruitmentTarget['attributes'] | PlayerRecord['attributes'],
  precomputedExactSlot?: ExactPositionSlot,
): PlaybookArchetypeMatch {
  const raw = (attributes || {}) as Record<string, number | undefined>;
  const val = (key: string, ...fallbacks: string[]): number => {
    const direct = raw[key];
    if (typeof direct === 'number' && Number.isFinite(direct) && direct > 0) {
      return clampAttributeValue(direct);
    }
    for (const fb of fallbacks) {
      const fv = raw[fb];
      if (typeof fv === 'number' && Number.isFinite(fv) && fv > 0) {
        return Math.min(20, Math.max(1, Math.round(fv)));
      }
    }
    return 10;
  };
  const pct = (nums: number[]): number =>
    Math.min(
      100,
      Math.max(0, Math.round((nums.reduce((s, n) => s + n, 0) / (nums.length * 20)) * 100)),
    );

  const slot = precomputedExactSlot ?? classifyExactPositionSlot(position);

  if (slot === 'GK') {
    const agi = val('agility');
    const ref = val('reflexes', 'agility');
    return {
      name: 'Goalkeeper Standard',
      score: pct([agi, ref]),
      keyAttrs: ['Agi', 'Ref'],
      badgeTone: 'purple',
    };
  }

  if (slot === 'STC') {
    const fin = val('finishing');
    const com = val('composure', 'decisions', 'keyDecision');
    const off = val('offTheBall', 'anticipation');
    const pacOrJum = Math.max(val('pace', 'keyPace', 'acceleration'), val('jumpingReach'));
    return {
      name: 'Goal Threat',
      score: pct([fin, com, off, pacOrJum]),
      keyAttrs: ['Fin', 'Com', 'Off', 'Pac/Jum'],
      badgeTone: 'rose',
    };
  }

  if (slot === 'AML' || slot === 'AMR') {
    const pac = val('pace', 'keyPace', 'acceleration');
    const acc = val('acceleration', 'pace', 'keyPace');
    const off = val('offTheBall', 'vision', 'keyVision');
    const wor = val('workRate', 'determination');
    const sta = val('stamina', 'keyStamina');
    const cro = val('crossing', 'passing');
    const drb = val('dribbling', 'technique');
    return {
      name: 'Wide Runner',
      score: pct([pac, acc, off, wor, sta, cro, drb]),
      keyAttrs: ['Pac', 'Acc', 'Off', 'Wor', 'Sta', 'Cro', 'Drb'],
      badgeTone: 'sky',
    };
  }

  if (slot === 'DC') {
    const pos = val('positioning', 'decisions', 'keyDecision');
    const ant = val('anticipation', 'decisions', 'keyDecision');
    const con = val('concentration', 'determination');
    const jum = val('jumpingReach', 'strength');
    const ldr = val('leadership', 'teamwork');
    return {
      name: 'Defensive Organiser',
      score: pct([pos, ant, con, jum, ldr]),
      keyAttrs: ['Pos', 'Ant', 'Con', 'Jum', 'Ldr'],
      badgeTone: 'amber',
    };
  }

  if (slot === 'DL' || slot === 'DR') {
    const tck = val('tackling');
    const pos = val('positioning', 'decisions', 'keyDecision');
    const sta = val('stamina', 'keyStamina');
    const pac = val('pace', 'keyPace', 'acceleration');
    const acc = val('acceleration', 'pace', 'keyPace');
    const pas = val('passing', 'crossing');
    return {
      name: 'Flexible Full-Back',
      score: pct([tck, pos, sta, pac, acc, pas]),
      keyAttrs: ['Tck', 'Pos', 'Sta', 'Pac', 'Acc', 'Pas'],
      badgeTone: 'indigo',
    };
  }

  // DM, MC, AMC -> Midfield Runner/Organiser
  const sta = val('stamina', 'keyStamina');
  const wor = val('workRate', 'determination');
  const dec = val('decisions', 'keyDecision');
  const pos = val('positioning', 'decisions', 'keyDecision');
  const fir = val('firstTouch', 'technique');
  const pas = val('passing', 'vision', 'keyVision');
  return {
    name: 'Midfield Runner/Organiser',
    score: pct([sta, wor, dec, pos, fir, pas]),
    keyAttrs: ['Sta', 'Wor', 'Dec', 'Pos', 'Fir', 'Pas'],
    badgeTone: 'emerald',
  };
}

/**
 * Finds our current top-rated senior player at the exact position slot for 1-tap "Compare vs Starter".
 * Excludes Youth squad members. Prefers natural/accomplished familiarity at the exact slot,
 * falling back to the same position group only if no exact-slot senior exists.
 */
export function findTopSeniorStarterForPosition(
  targetPosition: string,
  squadPlayers: PlayerRecord[],
): PlayerRecord | null {
  const seniors = squadPlayers.filter(
    (p) =>
      isActiveClubPlayer(p) &&
      p.status !== 'Youth' &&
      p.status !== 'Surplus' &&
      !/surplus/i.test(p.contractDetails?.promisedPlayingTime || ''),
  );
  if (seniors.length === 0) return null;

  const exactSlot = classifyExactPositionSlot(targetPosition);

  const exactMatches = seniors.filter((p) => {
    const hasRatings =
      p.positionRatings &&
      Object.values(p.positionRatings).some((v) => typeof v === 'number' && Number.isFinite(v));
    if (hasRatings && p.positionRatings) {
      return getExactSlotFamiliarity(p.positionRatings, exactSlot) >= 15;
    }
    if (classifyExactPositionSlot(p.position) === exactSlot) return true;
    const secondary = (p.secondaryPositions || [])
      .join(', ')
      .split(/[,/]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return secondary.some((tok) => classifyExactPositionSlot(tok) === exactSlot);
  });

  const targetGroup = classifyPositionGroup(targetPosition);
  const pool =
    exactMatches.length > 0
      ? exactMatches
      : seniors.filter((p) => classifyPositionGroup(p.position) === targetGroup);

  if (pool.length === 0) return null;

  return [...pool].sort((a, b) => {
    if (b.ability !== a.ability) return b.ability - a.ability;
    const rA = typeof a.rating === 'number' ? a.rating : 0;
    const rB = typeof b.rating === 'number' ? b.rating : 0;
    if (rB !== rA) return rB - rA;
    return (b.minutes || 0) - (a.minutes || 0);
  })[0];
}

export interface CompareAttributeDelta {
  label: string;
  key: string;
  targetVal: number;
  starterVal: number;
  delta: number;
}

export interface TargetVsStarterComparison {
  target: RecruitmentTarget;
  starter: PlayerRecord;
  archetype: PlaybookArchetypeMatch;
  starterArchetype: PlaybookArchetypeMatch;
  radarAxes: CompareAttributeDelta[];
  ageDelta: number | null; // target.age - starter.age (negative = younger); null when either age is unknown
  wageDelta: number | null; // target expected wage - starter.wagePw (negative = cheaper); null when target wage is unknown
}

export interface TargetVsStarterComparisonPrecomputed {
  syntheticTarget?: PlayerRecord;
  targetArchetype?: PlaybookArchetypeMatch;
  starterArchetype?: PlaybookArchetypeMatch;
  exactSlot?: ExactPositionSlot;
}

const RADAR_AXES_GK: ReadonlyArray<readonly [string, string]> = [
  ['Ref', 'reflexes'],
  ['Agi', 'agility'],
  ['Han', 'handling'],
  ['Aer', 'aerialReach'],
  ['Pos', 'positioning'],
  ['1v1', 'oneOnOnes'],
];
const RADAR_AXES_DC: ReadonlyArray<readonly [string, string]> = [
  ['Pos', 'positioning'],
  ['Ant', 'anticipation'],
  ['Con', 'concentration'],
  ['Jum', 'jumpingReach'],
  ['Tck', 'tackling'],
  ['Ldr', 'leadership'],
];
const RADAR_AXES_FB: ReadonlyArray<readonly [string, string]> = [
  ['Tck', 'tackling'],
  ['Pos', 'positioning'],
  ['Sta', 'stamina'],
  ['Pac', 'pace'],
  ['Acc', 'acceleration'],
  ['Pas', 'passing'],
];
const RADAR_AXES_W: ReadonlyArray<readonly [string, string]> = [
  ['Pac', 'pace'],
  ['Acc', 'acceleration'],
  ['Off', 'offTheBall'],
  ['Sta', 'stamina'],
  ['Cro', 'crossing'],
  ['Drb', 'dribbling'],
];
const RADAR_AXES_ST: ReadonlyArray<readonly [string, string]> = [
  ['Fin', 'finishing'],
  ['Com', 'composure'],
  ['Off', 'offTheBall'],
  ['Pac', 'pace'],
  ['Jum', 'jumpingReach'],
  ['Fir', 'firstTouch'],
];
const RADAR_AXES_MID: ReadonlyArray<readonly [string, string]> = [
  ['Sta', 'stamina'],
  ['Wor', 'workRate'],
  ['Dec', 'decisions'],
  ['Pos', 'positioning'],
  ['Fir', 'firstTouch'],
  ['Pas', 'passing'],
];

export function buildTargetVsStarterComparison(
  target: RecruitmentTarget,
  starter: PlayerRecord,
  precomputed?: TargetVsStarterComparisonPrecomputed,
): TargetVsStarterComparison {
  const slot = precomputed?.exactSlot ?? classifyExactPositionSlot(target.primaryPosition);
  const tAttrs = (precomputed?.syntheticTarget ?? buildScoutTargetPlayerRecord(target))
    .attributes as Record<string, number | undefined>;
  const sAttrs = starter.attributes as Record<string, number | undefined>;
  const getVal = (obj: Record<string, number | undefined>, key: string): number => {
    const v = obj[key];
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 10;
  };

  const axisDefs =
    slot === 'GK'
      ? RADAR_AXES_GK
      : slot === 'DC'
        ? RADAR_AXES_DC
        : slot === 'DL' || slot === 'DR'
          ? RADAR_AXES_FB
          : slot === 'AML' || slot === 'AMR'
            ? RADAR_AXES_W
            : slot === 'STC'
              ? RADAR_AXES_ST
              : RADAR_AXES_MID;

  const radarAxes: CompareAttributeDelta[] = new Array(axisDefs.length);
  for (let i = 0; i < axisDefs.length; i++) {
    const [label, key] = axisDefs[i];
    const targetVal = getVal(tAttrs, key);
    const starterVal = getVal(sAttrs, key);
    radarAxes[i] = {
      label,
      key,
      targetVal,
      starterVal,
      delta: targetVal - starterVal,
    };
  }

  const validTargetAge = readValidAge(target.age);
  const validStarterAge = readValidAge(starter.age);
  const starterClubWage = resolveClubWeeklyWageShare(starter) ?? 0;
  const targetExpectedWage = resolveTargetExpectedWagePw(target);

  return {
    target,
    starter,
    archetype:
      precomputed?.targetArchetype ??
      evaluatePlaybookArchetype(target.primaryPosition, target.attributes),
    starterArchetype:
      precomputed?.starterArchetype ??
      evaluatePlaybookArchetype(target.primaryPosition, starter.attributes),
    radarAxes,
    ageDelta:
      validTargetAge !== null && validStarterAge !== null ? validTargetAge - validStarterAge : null,
    wageDelta: targetExpectedWage !== null ? targetExpectedWage - starterClubWage : null,
  };
}

export function formatTargetContractSummary(
  target: RecruitmentTarget,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): TargetContractDisplay {
  if (target.isFreeAgent) {
    return {
      primaryLabel: 'Unattached · Free Transfer',
      wageLabel: null,
      trialBadge: '2-Week Free Trial',
    };
  }
  if (target.isLoanCandidate) {
    const estShare = target.demandedWageEur || 0;
    const parentWage = target.parentClubWagePw || 0;
    const wageLabel =
      estShare > 0
        ? parentWage > estShare
          ? `~${formatWeeklyWage(estShare, currencySymbol)} share (of ${formatWeeklyWage(parentWage, currencySymbol)})`
          : `~${formatWeeklyWage(estShare, currencySymbol)} share`
        : `${formatClubMoney(0, currencySymbol)}–30% Wage Share`;
    return {
      primaryLabel: `Loan Candidate · ${target.currentClub || 'Parent Club'}`,
      wageLabel,
      trialBadge: `${formatClubMoney(0, currencySymbol)} Loan Fee Target`,
    };
  }
  const months = resolveTargetContractExpiryMonths(target);
  const expectedWage = resolveTargetExpectedWagePw(target);
  const wageLabel = expectedWage !== null ? formatWeeklyWage(expectedWage, currencySymbol) : null;
  return {
    primaryLabel: months !== null ? `Expiring <= ${months}m` : 'Contract Unknown',
    wageLabel,
    trialBadge: null,
  };
}
