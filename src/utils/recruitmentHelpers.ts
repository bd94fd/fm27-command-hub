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
import { isActiveClubPlayer, resolveClubWeeklyWageShare } from './loanSemantics';
import { classifyPositionGroup } from './positionGroup';
import { DEFAULT_CURRENCY_SYMBOL, type CurrencySymbol } from './formatting';
import { readValidMarketValue } from './valuationGuards';

export type ScoutPositionGroup = 'ALL' | 'GK' | 'DEF' | 'MID' | 'FWD';

export interface TargetAttributeChip {
  label: string;
  value: number;
}

export interface TargetRoleFit {
  roleName: string;
  fitPct: number;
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

export function classifyExactPositionSlot(position: string): ExactPositionSlot {
  const p = (position || '').toUpperCase().trim();
  if (!p) return 'MC';
  if (p.includes('GK')) return 'GK';
  if (/\bSTC\b|\bST\b|\bCF\b|ST\s*\(/i.test(p)) return 'STC';
  if (p.includes('AML') || p.includes('AM (L') || p.includes('ML') || p.includes('M (L')) {
    return 'AML';
  }
  if (p.includes('AMR') || p.includes('AM (R') || p.includes('MR') || p.includes('M (R')) {
    return 'AMR';
  }
  if (p.includes('AMC') || p.includes('AM (C')) {
    return 'AMC';
  }
  if (p.includes('DL') || p.includes('D (L') || p.includes('WBL') || p.includes('WB (L')) {
    return 'DL';
  }
  if (p.includes('DR') || p.includes('D (R') || p.includes('WBR') || p.includes('WB (R')) {
    return 'DR';
  }
  if (p.includes('DC') || p.includes('CB') || p.includes('D (C')) {
    return 'DC';
  }
  if (p.includes('DM')) {
    return 'DM';
  }
  if (p.includes('MC') || p.includes('M (C')) {
    return 'MC';
  }
  if (p.startsWith('D')) return 'DC';
  if (p.startsWith('A') || p.startsWith('F')) return 'STC';
  return 'MC';
}

export function classifyPositionSlot(position: string): PositionSlot {
  const p = (position || '').toUpperCase().trim();
  if (!p) return 'DM_MC';
  if (p.includes('GK')) return 'GK';
  if (/\bSTC\b|\bST\b|\bCF\b|ST\s*\(/i.test(p)) return 'ST';
  if (
    p.includes('AML') ||
    p.includes('AMR') ||
    p.includes('AMC') ||
    p.includes('AM (') ||
    p.includes('ML') ||
    p.includes('MR') ||
    p.includes('M (L') ||
    p.includes('M (R') ||
    p.includes('M/AM')
  ) {
    return 'AM_W';
  }
  if (
    p.includes('WB') ||
    p.includes('DL') ||
    p.includes('DR') ||
    p.includes('D (L') ||
    p.includes('D (R') ||
    p.includes('D/WB') ||
    p.includes('FB')
  ) {
    return 'FB';
  }
  if (p.includes('DC') || p.includes('CB') || p.includes('D (C')) {
    return 'DC';
  }
  if (p.includes('DM') || p.includes('MC') || p.includes('M (C')) {
    return 'DM_MC';
  }
  if (p.startsWith('D')) return 'DC';
  if (p.startsWith('M')) return 'DM_MC';
  if (p.startsWith('A') || p.startsWith('F')) return 'ST';
  return 'DM_MC';
}

export function getPositionGroup(position: string): Exclude<ScoutPositionGroup, 'ALL'> {
  return classifyPositionGroup(position);
}

function readTargetAttr(
  target: RecruitmentTarget,
  primaryKey: keyof RecruitmentTarget['attributes'],
  fallbackKeys: Array<keyof RecruitmentTarget['attributes']> = [],
): number {
  const attrs = target.attributes || {};
  const direct = attrs[primaryKey];
  if (typeof direct === 'number' && Number.isFinite(direct) && direct > 0) {
    return clampAttributeValue(direct);
  }
  for (const fk of fallbackKeys) {
    const val = attrs[fk];
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return clampAttributeValue(val);
    }
  }
  return 10;
}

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
  const slot = classifyPositionSlot(target.primaryPosition);

  if (slot === 'GK') {
    return [
      { label: 'Ref', value: readTargetAttr(target, 'reflexes', ['agility']) },
      { label: 'Han', value: readTargetAttr(target, 'handling', ['firstTouch']) },
      { label: 'Aer', value: readTargetAttr(target, 'aerialReach', ['jumpingReach']) },
      { label: 'Pos', value: readTargetAttr(target, 'positioning', ['decisions', 'keyDecision']) },
    ];
  }

  if (slot === 'DC') {
    return [
      { label: 'Tck', value: readTargetAttr(target, 'tackling') },
      { label: 'Mar', value: readTargetAttr(target, 'marking', ['tackling']) },
      { label: 'Pos', value: readTargetAttr(target, 'positioning', ['decisions', 'keyDecision']) },
      { label: 'Jum', value: readTargetAttr(target, 'jumpingReach', ['strength']) },
    ];
  }

  if (slot === 'FB') {
    return [
      { label: 'Pac', value: readTargetAttr(target, 'pace', ['keyPace', 'acceleration']) },
      { label: 'Sta', value: readTargetAttr(target, 'stamina', ['keyStamina']) },
      { label: 'Tck', value: readTargetAttr(target, 'tackling') },
      { label: 'Cro', value: readTargetAttr(target, 'crossing', ['passing']) },
    ];
  }

  if (slot === 'DM_MC') {
    return [
      { label: 'Pas', value: readTargetAttr(target, 'passing', ['vision', 'keyVision']) },
      { label: 'Dec', value: readTargetAttr(target, 'decisions', ['keyDecision']) },
      { label: 'Wor', value: readTargetAttr(target, 'workRate', ['determination']) },
      { label: 'Sta', value: readTargetAttr(target, 'stamina', ['keyStamina']) },
    ];
  }

  if (slot === 'AM_W') {
    return [
      { label: 'Pac', value: readTargetAttr(target, 'pace', ['keyPace', 'acceleration']) },
      { label: 'Drb', value: readTargetAttr(target, 'dribbling', ['technique', 'firstTouch']) },
      { label: 'Off', value: readTargetAttr(target, 'offTheBall', ['vision', 'keyVision']) },
      { label: 'Pas', value: readTargetAttr(target, 'passing', ['crossing']) },
    ];
  }

  // ST / CF
  return [
    { label: 'Fin', value: readTargetAttr(target, 'finishing') },
    { label: 'Off', value: readTargetAttr(target, 'offTheBall', ['anticipation']) },
    { label: 'Pac', value: readTargetAttr(target, 'pace', ['keyPace', 'acceleration']) },
    { label: 'Com', value: readTargetAttr(target, 'composure', ['decisions', 'keyDecision']) },
  ];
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

export function buildScoutTargetPlayerRecord(target: RecruitmentTarget): PlayerRecord {
  const a = target.attributes || {};
  const attr = (key: keyof RecruitmentTarget['attributes'], fallback = 10): number => {
    const val = a[key];
    return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : fallback;
  };
  const exactSlot = classifyExactPositionSlot(target.primaryPosition);
  const slotKey = exactSlot === 'STC' ? 'ST' : exactSlot;
  const positionRatings: Record<string, number> = {
    ...(target.positionRatings || {}),
  };
  if (typeof positionRatings[slotKey] !== 'number') {
    positionRatings[slotKey] = 20;
  }
  if (exactSlot === 'STC' && typeof positionRatings.STC !== 'number') {
    positionRatings.STC = 20;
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
    wagePw: target.currentWagePw ?? target.demandedWageEur ?? 0,
    marketValue: target.transferValue ?? null,
    marketValueState: target.transferValueState,
    marketValueCapped: target.transferValueState === 'capped',
    status: 'Rotation',
    positionRatings,
    traits: Array.isArray(target.traits) ? [...target.traits] : [],
    scoutBadges: Array.isArray(target.scoutBadges) ? [...target.scoutBadges] : [],
    attributes: {
      pace: attr('pace', attr('keyPace', 10)),
      acceleration: attr('acceleration', attr('pace', attr('keyPace', 10))),
      stamina: attr('stamina', attr('keyStamina', 10)),
      strength: attr('strength', 10),
      agility: attr('agility', 10),
      balance: attr('balance', 10),
      jumpingReach: attr('jumpingReach', 10),
      naturalFitness: attr('naturalFitness', 11),
      determination: attr('determination', 10),
      passing: attr('passing', 10),
      finishing: attr('finishing', 10),
      tackling: attr('tackling', 10),
      marking: attr('marking', attr('tackling', 10)),
      firstTouch: attr('firstTouch', 10),
      technique: attr('technique', 10),
      dribbling: attr('dribbling', 10),
      crossing: attr('crossing', 10),
      heading: attr('heading', 10),
      longShots: attr('longShots', 10),
      decisions: attr('decisions', attr('keyDecision', 10)),
      vision: attr('vision', attr('keyVision', 10)),
      workRate: attr('workRate', 10),
      offTheBall: attr('offTheBall', 10),
      positioning: attr('positioning', 10),
      anticipation: attr('anticipation', 10),
      composure: attr('composure', 10),
      concentration: attr('concentration', 10),
      teamwork: attr('teamwork', 10),
      flair: attr('flair', 10),
      bravery: attr('bravery', 10),
      aggression: attr('aggression', 10),
      leadership: attr('leadership', 10),
      reflexes: attr('reflexes', 10),
      handling: attr('handling', 10),
      aerialReach: attr('aerialReach', attr('jumpingReach', 10)),
      commandOfArea: attr('commandOfArea', 10),
      communication: attr('communication', 10),
      oneOnOnes: attr('oneOnOnes', 10),
      kicking: attr('kicking', 10),
      throwing: attr('throwing', 10),
      rushingOut: attr('rushingOut', 10),
      punching: attr('punching', 10),
      eccentricity: attr('eccentricity', 10),
      corners: attr('corners', 8),
      freeKicks: attr('freeKicks', 8),
      penalties: attr('penalties', 8),
      longThrows: attr('longThrows', 8),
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
    fitPct: bestScore > 0 ? bestScore : 50,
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

/**
 * Formats a decoded non-release contract clause (wage rise, sell-on %,
 * appearance-based extension, landmark bonus) identically for UI cards
 * and the AI Analyst context.
 */
export function formatContractClauseSummary(
  clause: NonNullable<NonNullable<PlayerRecord['contractDetails']>['otherClauses']>[number],
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): string {
  const details: string[] = [];
  if (typeof clause.percentage === 'number' && clause.percentage > 0) {
    details.push(`${clause.percentage}%`);
  }
  if (typeof clause.amount === 'number' && clause.amount > 0) {
    const suffix = clause.category === 'wage_rise' ? '/wk' : '';
    details.push(`${currencySymbol}${clause.amount.toLocaleString()}${suffix}`);
  }
  if (typeof clause.triggerCount === 'number' && clause.triggerCount > 0) {
    const unit = clause.label.toLowerCase().includes('cap')
      ? 'caps'
      : clause.label.toLowerCase().includes('assist') &&
          !clause.label.toLowerCase().includes('goal')
        ? 'assists'
        : clause.label.toLowerCase().includes('goal')
          ? 'goals'
          : 'apps';
    details.push(`at ${clause.triggerCount} ${unit}`);
  }
  return details.length > 0 ? `${clause.label} (${details.join(' · ')})` : clause.label;
}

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
      `Bloated Unused Sub Fee (${currencySymbol}${bonuses.unusedSubFee.toLocaleString()}/match) — strip or cap unused-sub bonuses in the next renewal to protect matchday cashflow.`,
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
        `Low Release Clause (${rc.type}: ${currencySymbol}${rc.amount.toLocaleString()}) — renegotiate or remove before rival bids trigger it below true value.`,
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

  const slot = classifyExactPositionSlot(position);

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

  const targetGroup = getPositionGroup(targetPosition);
  const pool =
    exactMatches.length > 0
      ? exactMatches
      : seniors.filter((p) => getPositionGroup(p.position) === targetGroup);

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
  wageDelta: number; // target.demandedWageEur - starter.wagePw (negative = cheaper)
}

export interface TargetVsStarterComparisonPrecomputed {
  syntheticTarget?: PlayerRecord;
  targetArchetype?: PlaybookArchetypeMatch;
}

export function buildTargetVsStarterComparison(
  target: RecruitmentTarget,
  starter: PlayerRecord,
  precomputed?: TargetVsStarterComparisonPrecomputed,
): TargetVsStarterComparison {
  const slot = classifyExactPositionSlot(target.primaryPosition);
  const tAttrs = (precomputed?.syntheticTarget ?? buildScoutTargetPlayerRecord(target))
    .attributes as Record<string, number | undefined>;
  const sAttrs = starter.attributes as Record<string, number | undefined>;
  const getVal = (obj: Record<string, number | undefined>, key: string): number => {
    const v = obj[key];
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 10;
  };

  let axisDefs: Array<{ label: string; key: string }>;
  if (slot === 'GK') {
    axisDefs = [
      { label: 'Ref', key: 'reflexes' },
      { label: 'Agi', key: 'agility' },
      { label: 'Han', key: 'handling' },
      { label: 'Aer', key: 'aerialReach' },
      { label: 'Pos', key: 'positioning' },
      { label: '1v1', key: 'oneOnOnes' },
    ];
  } else if (slot === 'DC') {
    axisDefs = [
      { label: 'Pos', key: 'positioning' },
      { label: 'Ant', key: 'anticipation' },
      { label: 'Con', key: 'concentration' },
      { label: 'Jum', key: 'jumpingReach' },
      { label: 'Tck', key: 'tackling' },
      { label: 'Ldr', key: 'leadership' },
    ];
  } else if (slot === 'DL' || slot === 'DR') {
    axisDefs = [
      { label: 'Tck', key: 'tackling' },
      { label: 'Pos', key: 'positioning' },
      { label: 'Sta', key: 'stamina' },
      { label: 'Pac', key: 'pace' },
      { label: 'Acc', key: 'acceleration' },
      { label: 'Pas', key: 'passing' },
    ];
  } else if (slot === 'AML' || slot === 'AMR') {
    axisDefs = [
      { label: 'Pac', key: 'pace' },
      { label: 'Acc', key: 'acceleration' },
      { label: 'Off', key: 'offTheBall' },
      { label: 'Sta', key: 'stamina' },
      { label: 'Cro', key: 'crossing' },
      { label: 'Drb', key: 'dribbling' },
    ];
  } else if (slot === 'STC') {
    axisDefs = [
      { label: 'Fin', key: 'finishing' },
      { label: 'Com', key: 'composure' },
      { label: 'Off', key: 'offTheBall' },
      { label: 'Pac', key: 'pace' },
      { label: 'Jum', key: 'jumpingReach' },
      { label: 'Fir', key: 'firstTouch' },
    ];
  } else {
    axisDefs = [
      { label: 'Sta', key: 'stamina' },
      { label: 'Wor', key: 'workRate' },
      { label: 'Dec', key: 'decisions' },
      { label: 'Pos', key: 'positioning' },
      { label: 'Fir', key: 'firstTouch' },
      { label: 'Pas', key: 'passing' },
    ];
  }

  const radarAxes: CompareAttributeDelta[] = axisDefs.map(({ label, key }) => {
    const targetVal = getVal(tAttrs, key);
    const starterVal = getVal(sAttrs, key);
    return {
      label,
      key,
      targetVal,
      starterVal,
      delta: targetVal - starterVal,
    };
  });

  const validTargetAge = readValidAge(target.age);
  const validStarterAge = readValidAge(starter.age);
  const starterClubWage = resolveClubWeeklyWageShare(starter) ?? 0;

  return {
    target,
    starter,
    archetype:
      precomputed?.targetArchetype ??
      evaluatePlaybookArchetype(target.primaryPosition, target.attributes),
    starterArchetype: evaluatePlaybookArchetype(target.primaryPosition, starter.attributes),
    radarAxes,
    ageDelta:
      validTargetAge !== null && validStarterAge !== null ? validTargetAge - validStarterAge : null,
    wageDelta: (target.demandedWageEur || 0) - starterClubWage,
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
          ? `~${currencySymbol}${estShare.toLocaleString()}/wk share (of ${currencySymbol}${parentWage.toLocaleString()})`
          : `~${currencySymbol}${estShare.toLocaleString()}/wk share`
        : `${currencySymbol}0–30% Wage Share`;
    return {
      primaryLabel: `Loan Candidate · ${target.currentClub || 'Parent Club'}`,
      wageLabel,
      trialBadge: `${currencySymbol}0 Loan Fee Target`,
    };
  }
  const months = resolveTargetContractExpiryMonths(target);
  const wageLabel =
    target.demandedWageEur > 0
      ? `${currencySymbol}${target.demandedWageEur.toLocaleString()}/wk`
      : null;
  return {
    primaryLabel: months !== null ? `Expiring <= ${months}m` : 'Contract Unknown',
    wageLabel,
    trialBadge: null,
  };
}
