/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared FM27 Mentoring Group Optimiser & Bad-Influence Flagger (R108).
 * Inspired by ziwtir/fm-mentor-optimizer, built strictly on visible FM27 data:
 * visible Personality label, Determination, Leadership, Age, Squad Unit,
 * relative star potential headroom (zero hidden attributes, zero raw CA/PA),
 * and existing decoded FM27 mentoring groups.
 */

import type { PlayerRecord } from '../types/fm27';
import { isAgeAtLeast, isAgeAtMost, readValidAge } from './ageValidity';
import { readValidAttribute } from './attributeValidity';
import {
  monthsBetweenDates,
  parseContractDate,
  resolvePlayerContractMonthsLeft,
} from './contractExpiryHelper';
import { parseFmPositions } from './fmPositionParser';
import { formatStarRating, MISSING_VALUE } from './formatting';
import { isIncomingLoanPlayer, resolveIncomingLoanMonthsLeft } from './loanSemantics';

export interface DecodedMentoringGroup {
  groupNumber: number;
  label: string;
  members: string[];
}

export type PersonalityTier = 'elite' | 'solid' | 'neutral' | 'risk';

export interface PersonalityAssessment {
  tier: PersonalityTier;
  score: number;
  label: string;
  reason: string;
}

export interface BadInfluenceAlert {
  playerId: string;
  name: string;
  position: string;
  age: number;
  personality: string;
  determination: number | null;
  leadership: number | null;
  inActiveGroup: string | null;
  reason: string;
}

export interface MentoringMemberSlot {
  playerId: string;
  name: string;
  position: string;
  age: number;
  personality: string;
  determination: number | null;
  leadership?: number | null;
  role: 'mentor' | 'mentee';
  ability: number;
  potential: number;
}

export interface DeterminationSlipRisk {
  playerId: string;
  playerName: string;
  menteeDetermination: number;
  mentorWeightedDetermination: number;
  gap: number;
  message: string;
}

export interface BadInfluenceMemberRisk {
  playerId: string;
  name: string;
  personality: string;
  determination: number | null;
  reason: string;
}

export interface MentoringGroupHealth {
  totalPlayers: number;
  isUndersized: boolean;
  hasMentor: boolean;
  hasMentee: boolean;
  hasDeterminationData: boolean;
  mentorWeightedDetermination: number | null;
  badInfluenceMembers: BadInfluenceMemberRisk[];
  determinationSlipRisks: DeterminationSlipRisk[];
  status: 'healthy' | 'warning' | 'invalid';
  isValid: boolean;
  warnings: string[];
}

export interface RecommendedMentoringGroup {
  groupIndex: number;
  unitLabel: string;
  alreadySetUp: boolean;
  undersized: boolean;
  mentors: MentoringMemberSlot[];
  mentees: MentoringMemberSlot[];
  health: MentoringGroupHealth;
  rationale: string;
}

export type ExistingGroupAuditStatus =
  'healthy' | 'bad_influence' | 'weak_mentor' | 'undersized' | 'det_slip_risk' | 'needs_mentee';

export interface ExistingGroupAudit {
  groupNumber: number;
  label: string;
  members: string[];
  status: ExistingGroupAuditStatus;
  note: string;
}

export interface YouthPromotionCandidate {
  playerId: string;
  name: string;
  position: string;
  squadUnit: string;
  age: number;
  personality: string;
  determination: number | null;
  ability: number;
  potential: number;
  suggestedGroupLabel: string;
  reason: string;
}

export type MentoringLifecycleAlertKind =
  'mentor_succession' | 'low_minutes' | 'dropped_from_group';

export interface MentoringLifecycleAlert {
  id: string;
  kind: MentoringLifecycleAlertKind;
  playerId: string;
  name: string;
  position: string;
  age: number;
  tag: string;
  summary: string;
  detail: string;
  previousGroupLabel?: string;
  contractMonthsLeft?: number | null;
  minutes?: number;
  minutesPct?: number;
}

export interface MentoringPlanOptions {
  saveDate?: string;
  previousActiveGroups?: readonly DecodedMentoringGroup[];
}

export interface MentoringOptimizationPlan {
  badInfluences: BadInfluenceAlert[];
  existingGroupAudits: ExistingGroupAudit[];
  recommendedGroups: RecommendedMentoringGroup[];
  worthPromoting: YouthPromotionCandidate[];
  lifecycleAlerts: MentoringLifecycleAlert[];
  mentorCount: number;
  menteeCount: number;
  headline: string;
  /** Number of local-search iterations executed (bounded by `MAX_LOCAL_SEARCH_ITERATIONS`). */
  localSearchIterations?: number;
}

const ELITE_PERSONALITY_SCORES: Record<string, number> = {
  'model citizen': 100,
  'model professional': 96,
  perfectionist: 94,
  resolute: 92,
  'iron willed': 90,
  resilient: 89,
  driven: 88,
  professional: 88,
  spirited: 86,
  'fairly professional': 84,
};

const SOLID_PERSONALITY_SCORES: Record<string, number> = {
  'born leader': 82,
  'charismatic leader': 81,
  leader: 80,
  determined: 80,
  'fairly determined': 76,
  'very ambitious': 75,
  ambitious: 74,
  'fairly ambitious': 72,
  devoted: 76,
  'very loyal': 74,
  loyal: 73,
  'fairly loyal': 72,
  honest: 74,
  sporting: 73,
  'fairly sporting': 72,
  jovial: 72,
  'light-hearted': 72,
  lighthearted: 72,
};

const RISK_PERSONALITY_SCORES: Record<string, [number, string]> = {
  slack: [20, 'Slack personality drags down mentee professionalism and training effort.'],
  casual: [25, 'Casual personality lowers training standards in mentoring groups.'],
  spineless: [25, 'Spineless personality harms pressure handling and resolve.'],
  'low self-belief': [28, 'Low Self-Belief weakens mentee composure and resilience.'],
  'low selfbelief': [28, 'Low Self-Belief weakens mentee composure and resilience.'],
  'low determination': [30, 'Low Determination pulls down mentee Determination over time.'],
  'easily discouraged': [30, 'Easily Discouraged hurts mentee mental resilience.'],
  unambitious: [34, 'Unambitious slows youth drive and long-term development.'],
  temperamental: [35, 'Temperamental can pass poor temperament onto young players.'],
  volatile: [36, 'Volatile personality creates disciplinary and temperament risk.'],
  confrontational: [36, 'Confrontational personality risks passing poor temperament.'],
  fickle: [38, 'Fickle personality reduces loyalty and stability in youth prospects.'],
  mercenary: [38, 'Mercenary personality lowers loyalty in young mentees.'],
};

export function scoreVisiblePersonality(
  personality: string | null | undefined,
  determination: number | null | undefined,
): PersonalityAssessment {
  const label = (personality || '').trim() || 'Unknown';
  const key = label.toLowerCase();
  const det = readValidAttribute(determination);

  const eliteScore = ELITE_PERSONALITY_SCORES[key];
  if (eliteScore !== undefined) {
    return {
      tier: 'elite',
      score: eliteScore,
      label,
      reason: `${label} is a top-tier FM27 mentoring personality.`,
    };
  }

  const riskEntry = RISK_PERSONALITY_SCORES[key];
  if (riskEntry) {
    return { tier: 'risk', score: riskEntry[0], label, reason: riskEntry[1] };
  }

  if (det !== null && det <= 8) {
    return {
      tier: 'risk',
      score: 35,
      label,
      reason: `Low visible Determination (${det}/20) can pull mentee Determination down.`,
    };
  }

  const solidScore = SOLID_PERSONALITY_SCORES[key];
  if (solidScore !== undefined) {
    return {
      tier: 'solid',
      score: solidScore,
      label,
      reason: `${label} provides a positive senior example.`,
    };
  }

  if (key === 'balanced' && det !== null && det >= 14) {
    return {
      tier: 'solid',
      score: 74,
      label,
      reason: `Balanced personality backed by strong Determination (${det}/20).`,
    };
  }

  return {
    tier: 'neutral',
    score: det !== null && det >= 12 ? 62 : 55,
    label,
    reason: `${label} is neutral for mentoring — look for an Elite or Solid role model.`,
  };
}

type TacticalUnit = 'Goalkeepers' | 'Defenders' | 'Midfielders' | 'Attackers';

export function classifyTacticalUnit(position: string): TacticalUnit {
  const firstCode = parseFmPositions(position)[0];
  if (!firstCode) return 'Midfielders';
  if (firstCode === 'GK') return 'Goalkeepers';
  if (
    firstCode === 'DL' ||
    firstCode === 'DC' ||
    firstCode === 'DR' ||
    firstCode === 'WBL' ||
    firstCode === 'WBR'
  ) {
    return 'Defenders';
  }
  if (firstCode === 'AML' || firstCode === 'AMC' || firstCode === 'AMR' || firstCode === 'ST') {
    return 'Attackers';
  }
  return 'Midfielders';
}

export function hasIncompatibleGoalkeeperMix(units: readonly TacticalUnit[]): boolean {
  let hasGk = false;
  let hasOutfield = false;
  for (const unit of units) {
    if (unit === 'Goalkeepers') hasGk = true;
    else hasOutfield = true;
    if (hasGk && hasOutfield) return true;
  }
  return false;
}

function formatNumberCompact(value: number): string {
  const fixed = Math.round(value * 10) / 10;
  return Number.isInteger(fixed) ? String(fixed) : fixed.toFixed(1);
}

/**
 * Pure health evaluator for a mentoring group using strictly visible FM27 data:
 * group size (minimum 3 players), bad-influence seniors, and visible Determination
 * slip risk (mentee visible Determination >= 2 points above mentor weighted Determination).
 */
export function evaluateGroupHealth(group: {
  mentors: readonly MentoringMemberSlot[];
  mentees: readonly MentoringMemberSlot[];
  otherMembers?: readonly MentoringMemberSlot[];
}): MentoringGroupHealth {
  const mentors = group.mentors;
  const mentees = group.mentees;
  const otherMembers = group.otherMembers ?? [];
  const totalPlayers = mentors.length + mentees.length + otherMembers.length;
  const isUndersized = totalPlayers < 3;
  const hasMentor = mentors.length > 0;
  const hasMentee = mentees.length > 0;

  const badInfluenceMembers: BadInfluenceMemberRisk[] = [];
  for (const member of [...mentors, ...mentees, ...otherMembers]) {
    const isSeniorOrMentor = member.role === 'mentor' || member.age >= 24;
    if (!isSeniorOrMentor) continue;
    const assessment = scoreVisiblePersonality(member.personality, member.determination);
    if (assessment.tier === 'risk') {
      badInfluenceMembers.push({
        playerId: member.playerId,
        name: member.name,
        personality: member.personality || 'Unknown',
        determination: member.determination,
        reason: assessment.reason,
      });
    }
  }

  let weightedDetSum = 0;
  let weightTotal = 0;
  for (const mentor of mentors) {
    if (
      typeof mentor.determination !== 'number' ||
      !Number.isFinite(mentor.determination) ||
      mentor.determination < 1 ||
      mentor.determination > 20
    ) {
      continue;
    }
    const weight =
      typeof mentor.leadership === 'number' &&
      Number.isFinite(mentor.leadership) &&
      mentor.leadership > 0
        ? mentor.leadership
        : 10;
    weightedDetSum += mentor.determination * weight;
    weightTotal += weight;
  }

  const mentorWeightedDetermination =
    weightTotal > 0 ? Math.round((weightedDetSum / weightTotal) * 10) / 10 : null;

  let hasMenteeDetermination = false;
  for (const mentee of mentees) {
    if (
      typeof mentee.determination === 'number' &&
      Number.isFinite(mentee.determination) &&
      mentee.determination >= 1 &&
      mentee.determination <= 20
    ) {
      hasMenteeDetermination = true;
      break;
    }
  }
  const hasDeterminationData = mentorWeightedDetermination !== null && hasMenteeDetermination;

  const determinationSlipRisks: DeterminationSlipRisk[] = [];
  if (mentorWeightedDetermination !== null) {
    for (const mentee of mentees) {
      if (
        typeof mentee.determination !== 'number' ||
        !Number.isFinite(mentee.determination) ||
        mentee.determination < 1 ||
        mentee.determination > 20
      ) {
        continue;
      }
      const gap = Math.round((mentee.determination - mentorWeightedDetermination) * 10) / 10;
      if (gap >= 2) {
        const gapLabel = formatNumberCompact(gap);
        const avgLabel = formatNumberCompact(mentorWeightedDetermination);
        determinationSlipRisks.push({
          playerId: mentee.playerId,
          playerName: mentee.name,
          menteeDetermination: mentee.determination,
          mentorWeightedDetermination,
          gap,
          message: `Det slip risk: ${mentee.name} (Det ${mentee.determination}) is ${gapLabel} points above mentor average (${avgLabel})`,
        });
      }
    }
  }

  const allMembers = [...mentors, ...mentees, ...otherMembers];
  const hasMixedGoalkeeperUnit = hasIncompatibleGoalkeeperMix(
    allMembers.map((m) => classifyTacticalUnit(m.position)),
  );

  const warnings: string[] = [];
  if (isUndersized) {
    const needed = 3 - totalPlayers;
    warnings.push(
      `Undersized group (${totalPlayers}/3 players) — add ${needed} more player${needed === 1 ? '' : 's'} for a valid FM27 mentoring group.`,
    );
  }
  if (!hasMentor) {
    warnings.push('No senior mentor assigned — add an Elite or Solid role model.');
  }
  if (!hasMentee) {
    warnings.push('No youngster assigned — add at least one prospect to mentor.');
  }
  if (hasMixedGoalkeeperUnit) {
    warnings.push(
      'Goalkeepers cannot be grouped with outfield players — separate GK and outfield mentoring groups.',
    );
  }
  for (const bad of badInfluenceMembers) {
    warnings.push(
      `Bad-influence senior: ${bad.name} (${bad.personality}, Det ${bad.determination ?? MISSING_VALUE}) — remove from group.`,
    );
  }
  for (const slip of determinationSlipRisks) {
    warnings.push(slip.message);
  }

  const isValid =
    !isUndersized &&
    hasMentor &&
    hasMentee &&
    badInfluenceMembers.length === 0 &&
    !hasMixedGoalkeeperUnit;
  const status: MentoringGroupHealth['status'] = !isValid
    ? 'invalid'
    : determinationSlipRisks.length > 0
      ? 'warning'
      : 'healthy';

  return {
    totalPlayers,
    isUndersized,
    hasMentor,
    hasMentee,
    hasDeterminationData,
    mentorWeightedDetermination,
    badInfluenceMembers,
    determinationSlipRisks,
    status,
    isValid,
    warnings,
  };
}

/**
 * Shared mentor eligibility check (strictly visible FM27 data).
 * Excludes `tier === 'risk'` and neutral players from senior mentor roles.
 */
export function isEligibleMentor(
  player: PlayerRecord,
  assessment: PersonalityAssessment = scoreVisiblePersonality(
    player.personality,
    player.attributes?.determination,
  ),
): boolean {
  const isSeniorEnough =
    isAgeAtLeast(player.age, 24) ||
    (isAgeAtLeast(player.age, 22) && (player.attributes?.leadership ?? 0) >= 13);
  return isSeniorEnough && (assessment.tier === 'elite' || assessment.tier === 'solid');
}

/**
 * Shared mentee eligibility check (strictly visible FM27 data).
 * Allows `tier === 'risk'` youngsters as mentees when age, headroom, and score
 * criteria pass, while excluding players already eligible as senior mentors.
 */
export function isEligibleMentee(
  player: PlayerRecord,
  assessment: PersonalityAssessment = scoreVisiblePersonality(
    player.personality,
    player.attributes?.determination,
  ),
): boolean {
  if (isEligibleMentor(player, assessment)) return false;
  const headroom = player.potential - player.ability;
  const isYouthTarget =
    isAgeAtMost(player.age, 21) || (isAgeAtMost(player.age, 22) && headroom >= 0.5);
  return isYouthTarget && assessment.score < 85;
}

export function toMemberSlot(p: PlayerRecord, role: 'mentor' | 'mentee'): MentoringMemberSlot {
  return {
    playerId: p.id,
    name: p.name,
    position: p.position,
    age: p.age,
    personality: p.personality || 'Unknown',
    determination: readValidAttribute(p.attributes?.determination),
    leadership: readValidAttribute(p.attributes?.leadership),
    role,
    ability: p.ability,
    potential: p.potential,
  };
}

export function isFirstTeamPool(p: PlayerRecord): boolean {
  return !p.onTrial && (!p.squadUnit || p.squadUnit === 'First Team');
}

export function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

export const MAX_LOCAL_SEARCH_ITERATIONS = 40;
const KEEP_EXISTING_TRIO_BONUS = 60;
const LOW_MINUTES_SQUAD_MAX_FLOOR = 450;
const LOW_MINUTES_RATIO_THRESHOLD = 0.15;
const MENTOR_SUCCESSION_MAX_MONTHS = 6;
const MENTOR_SUCCESSION_MIN_AGE = 33;

interface SolverTrio {
  mentors: PlayerRecord[];
  mentees: PlayerRecord[];
}

interface PlayerSolverMeta {
  personalityScore: number;
  det: number | null;
  leadership: number;
  leadershipWeight: number;
  unit: TacticalUnit;
  headroom: number;
  potential: number;
}

function buildPlayerSolverMeta(players: readonly PlayerRecord[]): Map<string, PlayerSolverMeta> {
  const map = new Map<string, PlayerSolverMeta>();
  for (const p of players) {
    const det = readValidAttribute(p.attributes?.determination);
    const lead = readValidAttribute(p.attributes?.leadership);
    map.set(p.id, {
      personalityScore: scoreVisiblePersonality(p.personality, p.attributes?.determination).score,
      det,
      leadership: lead ?? 10,
      leadershipWeight: lead !== null && lead > 0 ? lead : 10,
      unit: classifyTacticalUnit(p.position),
      headroom: Math.max(0, p.potential - p.ability),
      potential: p.potential,
    });
  }
  return map;
}

function computeMentorWeightedDet(
  mentors: readonly PlayerRecord[],
  metaById: ReadonlyMap<string, PlayerSolverMeta>,
): number | null {
  let sum = 0;
  let weightTotal = 0;
  for (const mentor of mentors) {
    const meta = metaById.get(mentor.id);
    if (!meta || meta.det === null) continue;
    sum += meta.det * meta.leadershipWeight;
    weightTotal += meta.leadershipWeight;
  }
  return weightTotal > 0 ? Math.round((sum / weightTotal) * 10) / 10 : null;
}

function isSlipSafeTrio(
  mentors: readonly PlayerRecord[],
  mentees: readonly PlayerRecord[],
  metaById: ReadonlyMap<string, PlayerSolverMeta>,
): boolean {
  const total = mentors.length + mentees.length;
  if (total !== 3 || mentors.length === 0 || mentees.length === 0) return false;
  const u0 = metaById.get(mentors[0]!.id)?.unit ?? classifyTacticalUnit(mentors[0]!.position);
  const p1 = mentors.length > 1 ? mentors[1]! : mentees[0]!;
  const p2 = mentors.length > 1 ? mentees[0]! : mentees[1]!;
  const u1 = metaById.get(p1.id)?.unit ?? classifyTacticalUnit(p1.position);
  const u2 = metaById.get(p2.id)?.unit ?? classifyTacticalUnit(p2.position);
  const hasGk = u0 === 'Goalkeepers' || u1 === 'Goalkeepers' || u2 === 'Goalkeepers';
  if (hasGk && (u0 !== 'Goalkeepers' || u1 !== 'Goalkeepers' || u2 !== 'Goalkeepers')) {
    return false;
  }
  const mentorDet = computeMentorWeightedDet(mentors, metaById);
  if (mentorDet === null) return true;
  for (const mentee of mentees) {
    const meta = metaById.get(mentee.id);
    if (!meta || meta.det === null) continue;
    const gap = Math.round((meta.det - mentorDet) * 10) / 10;
    if (gap >= 2) return false;
  }
  return true;
}

function trioSignature(mentors: readonly PlayerRecord[], mentees: readonly PlayerRecord[]): string {
  const ids =
    mentors.length === 1
      ? [mentors[0]!.id, mentees[0]!.id, mentees[1]!.id]
      : [mentors[0]!.id, mentors[1]!.id, mentees[0]!.id];
  ids.sort();
  return `${ids[0]}|${ids[1]}|${ids[2]}`;
}

export interface MentoringTrioScoringMember {
  personalityScore: number;
  det: number | null;
  leadership: number;
  unit: TacticalUnit;
  headroom: number;
  potential: number;
}

export function scoreMentoringTrioBase(
  mentors: readonly MentoringTrioScoringMember[],
  mentees: readonly MentoringTrioScoringMember[],
  mentorWeightedDet: number | null,
): number {
  if (mentors.length === 0 || mentees.length === 0) return 0;

  let mentorQuality = 0;
  for (let i = 0; i < mentors.length; i += 1) {
    const m = mentors[i]!;
    mentorQuality += m.personalityScore + m.leadership * 1.5;
  }
  mentorQuality /= mentors.length;

  let menteePriority = 0;
  for (let i = 0; i < mentees.length; i += 1) {
    const y = mentees[i]!;
    menteePriority += y.headroom * 12 + y.potential * 4;
  }
  menteePriority /= mentees.length;

  let unitCohesion = 0;
  const totalMembers = mentors.length + mentees.length;
  if (totalMembers === 3) {
    const u0 = mentors[0]!.unit;
    const u1 = mentors.length > 1 ? mentors[1]!.unit : mentees[0]!.unit;
    const u2 = mentors.length > 1 ? mentees[0]!.unit : mentees[1]!.unit;
    unitCohesion = u0 === u1 && u1 === u2 ? 24 : u0 === u1 || u1 === u2 || u0 === u2 ? 8 : 0;
  } else {
    const units = new Set<TacticalUnit>();
    for (let i = 0; i < mentors.length; i += 1) units.add(mentors[i]!.unit);
    for (let i = 0; i < mentees.length; i += 1) units.add(mentees[i]!.unit);
    unitCohesion = units.size === 1 ? 24 : units.size === 2 ? 8 : 0;
  }

  let detBonus = 0;
  if (mentorWeightedDet !== null) {
    for (let i = 0; i < mentees.length; i += 1) {
      const yDet = mentees[i]!.det;
      if (yDet === null) continue;
      if (mentorWeightedDet >= yDet) detBonus += 6;
      else if (yDet - mentorWeightedDet <= 1) detBonus += 2;
    }
  }

  const ratioBonus = mentors.length === 1 && mentees.length === 2 ? 4 : 0;

  return mentorQuality + menteePriority + unitCohesion + detBonus + ratioBonus;
}

function scoreSolverTrio(
  mentors: readonly PlayerRecord[],
  mentees: readonly PlayerRecord[],
  cleanExistingSignatures: ReadonlySet<string>,
  metaById: ReadonlyMap<string, PlayerSolverMeta>,
): number {
  if (!isSlipSafeTrio(mentors, mentees, metaById)) return Number.NEGATIVE_INFINITY;

  const mentorMetas =
    mentors.length === 1
      ? [metaById.get(mentors[0]!.id)!]
      : [metaById.get(mentors[0]!.id)!, metaById.get(mentors[1]!.id)!];
  const menteeMetas =
    mentees.length === 1
      ? [metaById.get(mentees[0]!.id)!]
      : [metaById.get(mentees[0]!.id)!, metaById.get(mentees[1]!.id)!];

  const u0 = mentorMetas[0]!.unit;
  const u1 = mentorMetas.length > 1 ? mentorMetas[1]!.unit : menteeMetas[0]!.unit;
  const u2 = mentorMetas.length > 1 ? menteeMetas[0]!.unit : menteeMetas[1]!.unit;
  if (hasIncompatibleGoalkeeperMix([u0, u1, u2])) return Number.NEGATIVE_INFINITY;

  const mentorDet = computeMentorWeightedDet(mentors, metaById);
  const baseScore = scoreMentoringTrioBase(mentorMetas, menteeMetas, mentorDet);
  const stabilityBonus =
    cleanExistingSignatures.size > 0 && cleanExistingSignatures.has(trioSignature(mentors, mentees))
      ? KEEP_EXISTING_TRIO_BONUS
      : 0;

  return baseScore + stabilityBonus;
}

function resolveTrioUnitLabel(
  mentors: readonly PlayerRecord[],
  mentees: readonly PlayerRecord[],
): string {
  const units = new Set([...mentors, ...mentees].map((p) => classifyTacticalUnit(p.position)));
  if (units.size === 1) {
    const [onlyUnit] = units;
    return `${onlyUnit} Unit`;
  }
  return 'Mixed Trio';
}

function resolveMentorRemainingMonths(
  mentor: PlayerRecord,
  saveDate?: string,
): { monthsLeft: number | null; isLoan: boolean } {
  if (isIncomingLoanPlayer(mentor)) {
    const loanMonthsLeft = resolveIncomingLoanMonthsLeft(mentor);
    if (loanMonthsLeft !== null) {
      return { monthsLeft: loanMonthsLeft, isLoan: true };
    }
    const loanEndDate = parseContractDate(mentor.loanDetails?.loanEnd);
    if (loanEndDate) {
      const refDate = parseContractDate(saveDate) || new Date(Date.UTC(2027, 8, 15));
      return { monthsLeft: monthsBetweenDates(refDate, loanEndDate), isLoan: true };
    }
    return { monthsLeft: null, isLoan: true };
  }
  return {
    monthsLeft: resolvePlayerContractMonthsLeft(mentor, saveDate),
    isLoan: false,
  };
}

function buildShortlist(
  primary: readonly PlayerRecord[],
  fallback: readonly PlayerRecord[],
): PlayerRecord[] {
  const out: PlayerRecord[] = [];
  const seen = new Set<string>();
  for (const p of [...primary, ...fallback]) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
    if (out.length >= 6) break;
  }
  return out;
}

function pickBestConstructiveTrio(
  remMentors: readonly PlayerRecord[],
  remMentees: readonly PlayerRecord[],
  shape: '1m2y' | '2m1y',
  cleanExistingSignatures: ReadonlySet<string>,
  metaById: ReadonlyMap<string, PlayerSolverMeta>,
): SolverTrio | null {
  let bestTrio: SolverTrio | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  let bestSig = '';

  const consider = (mentors: PlayerRecord[], mentees: PlayerRecord[]) => {
    const score = scoreSolverTrio(mentors, mentees, cleanExistingSignatures, metaById);
    if (!Number.isFinite(score)) return;
    if (score > bestScore + 1e-6) {
      bestScore = score;
      bestSig = '';
      bestTrio = { mentors, mentees };
    } else if (Math.abs(score - bestScore) <= 1e-6) {
      if (!bestSig && bestTrio) bestSig = trioSignature(bestTrio.mentors, bestTrio.mentees);
      const sig = trioSignature(mentors, mentees);
      if (sig < bestSig) {
        bestScore = score;
        bestSig = sig;
        bestTrio = { mentors, mentees };
      }
    }
  };

  const is12 = shape === '1m2y';
  const anchors = is12 ? remMentors : remMentees;
  const partners = is12 ? remMentees : remMentors;
  if (anchors.length < 1 || partners.length < 2) return null;

  let evaluatedAnchors = 0;
  for (const anchor of anchors) {
    if (evaluatedAnchors >= 6) break;
    const aUnit = metaById.get(anchor.id)!.unit;
    if (is12) {
      const eligible = partners.filter((y) => isSlipSafeTrio([anchor], [y, y], metaById));
      if (eligible.length < 2) continue;
      evaluatedAnchors += 1;
      const shortlist = buildShortlist(
        eligible.filter((p) => metaById.get(p.id)!.unit === aUnit),
        eligible,
      );
      for (let i = 0; i < shortlist.length; i += 1) {
        for (let j = i + 1; j < shortlist.length; j += 1) {
          consider([anchor], [shortlist[i]!, shortlist[j]!]);
        }
      }
    } else {
      const soloSafe = partners.filter((m) => isSlipSafeTrio([m], [anchor, anchor], metaById));
      if (soloSafe.length === 0) continue;
      const soloSafeIds = new Set(soloSafe.map((m) => m.id));
      const eligible = partners.filter((m) => {
        const candidates = soloSafeIds.has(m.id) ? partners : soloSafe;
        return candidates.some(
          (other) => other.id !== m.id && isSlipSafeTrio([m, other], [anchor], metaById),
        );
      });
      if (eligible.length < 2) continue;
      evaluatedAnchors += 1;
      const sameUnitSoloSafe = eligible.filter(
        (p) => soloSafeIds.has(p.id) && metaById.get(p.id)!.unit === aUnit,
      );
      const otherUnitSoloSafe = eligible.filter(
        (p) => soloSafeIds.has(p.id) && metaById.get(p.id)!.unit !== aUnit,
      );
      const sameUnitEligible = eligible.filter((p) => metaById.get(p.id)!.unit === aUnit);
      const shortlist = buildShortlist(
        [...sameUnitSoloSafe, ...otherUnitSoloSafe],
        [...sameUnitEligible, ...eligible],
      );
      for (let i = 0; i < shortlist.length; i += 1) {
        for (let j = i + 1; j < shortlist.length; j += 1) {
          consider([shortlist[i]!, shortlist[j]!], [anchor]);
        }
      }
    }
  }

  return bestTrio;
}

/**
 * Fast O(N) check matching `buildMentoringOptimizationPlan().badInfluences.length > 0`
 * without building mentoring group recommendations, youth pairings, or analyst text.
 */
export function hasMentoringBadInfluences(players: readonly PlayerRecord[]): boolean {
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (p.onTrial || !isFirstTeamPool(p) || !isAgeAtLeast(p.age, 24)) continue;
    if (scoreVisiblePersonality(p.personality, p.attributes?.determination).tier === 'risk') {
      return true;
    }
  }
  return false;
}

export function buildMentoringOptimizationPlan(
  players: PlayerRecord[],
  existingGroups: DecodedMentoringGroup[] = [],
  options?: MentoringPlanOptions,
): MentoringOptimizationPlan {
  if (players.length === 0) {
    return {
      badInfluences: [],
      existingGroupAudits: [],
      recommendedGroups: [],
      worthPromoting: [],
      lifecycleAlerts: [],
      mentorCount: 0,
      menteeCount: 0,
      headline: 'Import a .fm save to audit mentoring groups and flag bad influences.',
      localSearchIterations: 0,
    };
  }

  const byNormName = new Map<string, PlayerRecord>();
  for (const p of players) {
    byNormName.set(normalizeName(p.name), p);
  }

  const activeGroupByMember = new Map<string, string>();
  for (const g of existingGroups) {
    const groupTitle = g.label || `Group ${g.groupNumber}`;
    for (const m of g.members || []) {
      activeGroupByMember.set(normalizeName(m), groupTitle);
    }
  }

  const contractedPlayers = players.filter((p) => !p.onTrial);
  const firstTeam = contractedPlayers.filter(isFirstTeamPool);
  const youthPool = contractedPlayers.filter((p) => !isFirstTeamPool(p));

  // 1. Bad influences among senior First Team players
  const badInfluences: BadInfluenceAlert[] = firstTeam
    .filter((p) => isAgeAtLeast(p.age, 24))
    .map((p) => {
      const assessment = scoreVisiblePersonality(p.personality, p.attributes?.determination);
      return { player: p, assessment };
    })
    .filter(({ assessment }) => assessment.tier === 'risk')
    .sort((a, b) => {
      const aActive = activeGroupByMember.has(normalizeName(a.player.name)) ? 1 : 0;
      const bActive = activeGroupByMember.has(normalizeName(b.player.name)) ? 1 : 0;
      if (bActive !== aActive) return bActive - aActive;
      return (
        (b.player.attributes?.leadership ?? 0) - (a.player.attributes?.leadership ?? 0) ||
        b.player.age - a.player.age ||
        a.player.id.localeCompare(b.player.id)
      );
    })
    .map(({ player, assessment }) => ({
      playerId: player.id,
      name: player.name,
      position: player.position,
      age: player.age,
      personality: player.personality || 'Unknown',
      determination: readValidAttribute(player.attributes?.determination),
      leadership: readValidAttribute(player.attributes?.leadership),
      inActiveGroup: activeGroupByMember.get(normalizeName(player.name)) ?? null,
      reason: assessment.reason,
    }));

  // 2. Audit existing decoded FM27 mentoring groups via shared evaluateGroupHealth
  const existingGroupAudits: ExistingGroupAudit[] = existingGroups.map((g) => {
    const resolved: PlayerRecord[] = [];
    const seenIds = new Set<string>();
    for (const memberName of g.members || []) {
      const player = byNormName.get(normalizeName(memberName));
      if (!player || seenIds.has(player.id)) continue;
      seenIds.add(player.id);
      resolved.push(player);
    }

    const auditMentors: MentoringMemberSlot[] = [];
    const auditMentees: MentoringMemberSlot[] = [];
    const auditOtherMembers: MentoringMemberSlot[] = [];
    for (const p of resolved) {
      const assessment = scoreVisiblePersonality(p.personality, p.attributes?.determination);
      const headroom = p.potential - p.ability;
      const isYouthTarget = isAgeAtMost(p.age, 21) || (isAgeAtMost(p.age, 22) && headroom >= 0.5);
      if (isEligibleMentor(p, assessment)) {
        auditMentors.push(toMemberSlot(p, 'mentor'));
      } else if (isEligibleMentee(p, assessment) || isYouthTarget) {
        auditMentees.push(toMemberSlot(p, 'mentee'));
      } else {
        auditOtherMembers.push(toMemberSlot(p, 'mentee'));
      }
    }

    const health = evaluateGroupHealth({
      mentors: auditMentors,
      mentees: auditMentees,
      otherMembers: auditOtherMembers,
    });
    const label = g.label || `Group ${g.groupNumber}`;

    if (health.badInfluenceMembers.length > 0) {
      const bad = health.badInfluenceMembers[0]!;
      return {
        groupNumber: g.groupNumber,
        label,
        members: g.members,
        status: 'bad_influence',
        note: `Remove ${bad.name} (${bad.personality || 'Low Det'}) — risk of passing weak habits onto younger group members.`,
      };
    }
    if (!health.hasMentor && resolved.length > 0) {
      return {
        groupNumber: g.groupNumber,
        label,
        members: g.members,
        status: 'weak_mentor',
        note: health.warnings.join(' '),
      };
    }
    if (health.isUndersized) {
      return {
        groupNumber: g.groupNumber,
        label,
        members: g.members,
        status: 'undersized',
        note: health.warnings.join(' '),
      };
    }
    if (!health.hasMentee) {
      return {
        groupNumber: g.groupNumber,
        label,
        members: g.members,
        status: 'needs_mentee',
        note: health.warnings.join(' '),
      };
    }
    if (health.determinationSlipRisks.length > 0) {
      return {
        groupNumber: g.groupNumber,
        label,
        members: g.members,
        status: 'det_slip_risk',
        note: health.warnings.join(' '),
      };
    }
    return {
      groupNumber: g.groupNumber,
      label,
      members: g.members,
      status: 'healthy',
      note: 'Already set up cleanly with positive senior influence.',
    };
  });

  // 3. Deterministic, bounded local-search solver for exact 3-player slip-safe trios (uncapped)
  const mentorCandidates = firstTeam
    .filter((p) => isEligibleMentor(p))
    .sort((a, b) => {
      const sa = scoreVisiblePersonality(a.personality, a.attributes?.determination).score;
      const sb = scoreVisiblePersonality(b.personality, b.attributes?.determination).score;
      if (sb !== sa) return sb - sa;
      return (
        (b.attributes?.leadership ?? 0) - (a.attributes?.leadership ?? 0) ||
        b.age - a.age ||
        a.id.localeCompare(b.id)
      );
    });

  const mentorIdSet = new Set(mentorCandidates.map((m) => m.id));
  const menteeCandidates = firstTeam
    .filter((p) => !mentorIdSet.has(p.id) && isEligibleMentee(p))
    .sort((a, b) => {
      const headroomDiff = b.potential - b.ability - (a.potential - a.ability);
      if (headroomDiff !== 0) return headroomDiff;
      return b.potential - a.potential || a.age - b.age || a.id.localeCompare(b.id);
    });

  const menteeIdSet = new Set(menteeCandidates.map((y) => y.id));
  const metaById = buildPlayerSolverMeta([...mentorCandidates, ...menteeCandidates]);
  const usedPlayerIds = new Set<string>();
  const cleanExistingSignatures = new Set<string>();
  const cleanExistingOrder = new Map<string, number>();
  const trios: SolverTrio[] = [];

  // 3a. Seed from clean active 3-player groups in existingGroups
  for (let egIdx = 0; egIdx < existingGroups.length; egIdx += 1) {
    const eg = existingGroups[egIdx]!;
    const resolved: PlayerRecord[] = [];
    const seenInGroup = new Set<string>();
    for (const memberName of eg.members || []) {
      const player = byNormName.get(normalizeName(memberName));
      if (!player || !isFirstTeamPool(player) || seenInGroup.has(player.id)) continue;
      seenInGroup.add(player.id);
      resolved.push(player);
    }
    if (resolved.length !== 3) continue;
    if (resolved.some((p) => usedPlayerIds.has(p.id))) continue;

    const seededMentors = resolved.filter((p) => mentorIdSet.has(p.id));
    const seededMentees = resolved.filter((p) => menteeIdSet.has(p.id));
    if (
      seededMentors.length + seededMentees.length !== 3 ||
      seededMentors.length === 0 ||
      seededMentees.length === 0
    ) {
      continue;
    }
    if (!isSlipSafeTrio(seededMentors, seededMentees, metaById)) continue;

    const healthCheck = evaluateGroupHealth({
      mentors: seededMentors.map((m) => toMemberSlot(m, 'mentor')),
      mentees: seededMentees.map((y) => toMemberSlot(y, 'mentee')),
    });
    if (!healthCheck.isValid || healthCheck.determinationSlipRisks.length > 0) continue;

    const sig = trioSignature(seededMentors, seededMentees);
    cleanExistingSignatures.add(sig);
    cleanExistingOrder.set(sig, egIdx);
    trios.push({ mentors: seededMentors, mentees: seededMentees });
    for (const p of resolved) usedPlayerIds.add(p.id);
  }

  // 3b. Constructive slip-safe trio builder (uncapped)
  while (true) {
    const remMentors = mentorCandidates.filter((m) => !usedPlayerIds.has(m.id));
    const remMentees = menteeCandidates.filter((y) => !usedPlayerIds.has(y.id));
    if (
      remMentors.length === 0 ||
      remMentees.length === 0 ||
      remMentors.length + remMentees.length < 3
    ) {
      break;
    }

    const capAfter = (dM: number, dY: number) =>
      Math.min(
        remMentors.length - dM,
        remMentees.length - dY,
        Math.floor((remMentors.length + remMentees.length - 3) / 3),
      );

    const can12 = remMentors.length >= 1 && remMentees.length >= 2;
    const can21 = remMentors.length >= 2 && remMentees.length >= 1;
    const cap12 = can12 ? capAfter(1, 2) : -1;
    const cap21 = can21 ? capAfter(2, 1) : -1;

    let chosen: SolverTrio | null = null;
    const tryPick = (shape: '1m2y' | '2m1y') =>
      pickBestConstructiveTrio(remMentors, remMentees, shape, cleanExistingSignatures, metaById);
    if (cap12 > cap21) {
      chosen = tryPick('1m2y') ?? (can21 ? tryPick('2m1y') : null);
    } else if (cap21 > cap12) {
      chosen = tryPick('2m1y') ?? (can12 ? tryPick('1m2y') : null);
    } else {
      const c12 = can12 ? tryPick('1m2y') : null;
      const c21 = can21 ? tryPick('2m1y') : null;
      chosen =
        c12 && c21
          ? scoreSolverTrio(c12.mentors, c12.mentees, cleanExistingSignatures, metaById) >=
            scoreSolverTrio(c21.mentors, c21.mentees, cleanExistingSignatures, metaById)
            ? c12
            : c21
          : (c12 ?? c21);
    }

    if (!chosen) break;
    trios.push(chosen);
    for (const m of chosen.mentors) usedPlayerIds.add(m.id);
    for (const y of chosen.mentees) usedPlayerIds.add(y.id);
  }

  // 3c. Bounded deterministic local-search swaps (hard-blocking Det slips, rewarding stability)
  const unassigned = {
    mentors: mentorCandidates.filter((m) => !usedPlayerIds.has(m.id)),
    mentees: menteeCandidates.filter((y) => !usedPlayerIds.has(y.id)),
  };
  const scoreTrio = (t: SolverTrio) =>
    scoreSolverTrio(t.mentors, t.mentees, cleanExistingSignatures, metaById);

  let localSearchIterations = 0;
  for (let iter = 0; iter < MAX_LOCAL_SEARCH_ITERATIONS; iter += 1) {
    localSearchIterations += 1;
    let bestDelta = 1e-6;
    let bestApply: (() => void) | null = null;

    for (let i = 0; i < trios.length; i += 1) {
      const ti = trios[i]!;
      const scoreI = scoreTrio(ti);
      for (const key of ['mentees', 'mentors'] as const) {
        for (let j = i + 1; j < trios.length; j += 1) {
          const tj = trios[j]!;
          const basePair = scoreI + scoreTrio(tj);
          for (let ai = 0; ai < ti[key].length; ai += 1) {
            for (let bj = 0; bj < tj[key].length; bj += 1) {
              const nextI = [...ti[key]];
              const nextJ = [...tj[key]];
              nextI[ai] = tj[key][bj]!;
              nextJ[bj] = ti[key][ai]!;
              const delta =
                scoreTrio({ ...ti, [key]: nextI }) + scoreTrio({ ...tj, [key]: nextJ }) - basePair;
              if (delta > bestDelta) {
                bestDelta = delta;
                bestApply = () => {
                  ti[key] = nextI;
                  tj[key] = nextJ;
                };
              }
            }
          }
        }
        const pool = unassigned[key];
        for (let ai = 0; ai < ti[key].length; ai += 1) {
          for (let u = 0; u < pool.length; u += 1) {
            const nextList = [...ti[key]];
            const replaced = ti[key][ai]!;
            nextList[ai] = pool[u]!;
            const delta = scoreTrio({ ...ti, [key]: nextList }) - scoreI;
            if (delta > bestDelta) {
              bestDelta = delta;
              bestApply = () => {
                ti[key] = nextList;
                pool[u] = replaced;
              };
            }
          }
        }
      }
    }

    if (!bestApply) break;
    bestApply();
  }

  const unitRank = (label: string): number => {
    if (label.startsWith('Defenders')) return 0;
    if (label.startsWith('Midfielders')) return 1;
    if (label.startsWith('Attackers')) return 2;
    if (label.startsWith('Goalkeepers')) return 3;
    return 4;
  };

  trios.sort((a, b) => {
    const sigA = trioSignature(a.mentors, a.mentees);
    const sigB = trioSignature(b.mentors, b.mentees);
    const keptA = cleanExistingOrder.has(sigA) ? 0 : 1;
    const keptB = cleanExistingOrder.has(sigB) ? 0 : 1;
    if (keptA !== keptB) return keptA - keptB;
    if (keptA === 0)
      return (cleanExistingOrder.get(sigA) ?? 0) - (cleanExistingOrder.get(sigB) ?? 0);
    const labelA = resolveTrioUnitLabel(a.mentors, a.mentees);
    const labelB = resolveTrioUnitLabel(b.mentors, b.mentees);
    const rankDiff = unitRank(labelA) - unitRank(labelB);
    if (rankDiff !== 0) return rankDiff;
    const scoreDiff =
      scoreSolverTrio(b.mentors, b.mentees, cleanExistingSignatures, metaById) -
      scoreSolverTrio(a.mentors, a.mentees, cleanExistingSignatures, metaById);
    if (Math.abs(scoreDiff) > 1e-6) return scoreDiff;
    return sigA.localeCompare(sigB);
  });

  const recommendedGroups: RecommendedMentoringGroup[] = trios.map((trio, idx) => {
    const mentorSlots = trio.mentors.map((m) => toMemberSlot(m, 'mentor'));
    const menteeSlots = trio.mentees.map((y) => toMemberSlot(y, 'mentee'));
    const health = evaluateGroupHealth({ mentors: mentorSlots, mentees: menteeSlots });
    const unitLabel = resolveTrioUnitLabel(trio.mentors, trio.mentees);
    const sig = trioSignature(trio.mentors, trio.mentees);
    const alreadySetUp = cleanExistingSignatures.has(sig);
    const leadMentor = trio.mentors[0]!;
    const leadLabel = `${leadMentor.name} (${leadMentor.personality || 'Solid'}, Det ${readValidAttribute(leadMentor.attributes?.determination) ?? MISSING_VALUE})`;
    const rationale = alreadySetUp
      ? `Clean 3-player trio kept intact from save around ${leadLabel}.`
      : unitLabel === 'Mixed Trio'
        ? `Slip-safe 3-player mixed trio led by ${leadLabel}.`
        : `${leadLabel} anchors a slip-safe 3-player ${unitLabel.toLowerCase()} trio.`;

    return {
      groupIndex: idx + 1,
      unitLabel,
      alreadySetUp,
      undersized: health.isUndersized,
      mentors: mentorSlots,
      mentees: menteeSlots,
      health,
      rationale,
    };
  });

  // 4. Visible-data Lifecycle Alerts (Mentor Succession, Low Minutes, Dropped From Group)
  const lifecycleAlerts: MentoringLifecycleAlert[] = [];

  // 4a. Mentor Succession (<6m contract or loan remaining, or age >= 33)
  const activeMentorsById = new Map<string, PlayerRecord>();
  for (const trio of trios) {
    for (const m of trio.mentors) activeMentorsById.set(m.id, m);
  }
  for (const g of existingGroups) {
    for (const memberName of g.members || []) {
      const p = byNormName.get(normalizeName(memberName));
      if (p && mentorIdSet.has(p.id)) {
        activeMentorsById.set(p.id, p);
      }
    }
  }
  const successionMentors = [...activeMentorsById.values()]
    .map((mentor) => ({
      mentor,
      ...resolveMentorRemainingMonths(mentor, options?.saveDate),
    }))
    .sort(
      (a, b) =>
        (a.monthsLeft ?? 999) - (b.monthsLeft ?? 999) ||
        (readValidAge(b.mentor.age) ?? 0) - (readValidAge(a.mentor.age) ?? 0) ||
        a.mentor.name.localeCompare(b.mentor.name),
    );
  for (const { mentor, monthsLeft, isLoan } of successionMentors) {
    const isExpiringSoon = monthsLeft !== null && monthsLeft < MENTOR_SUCCESSION_MAX_MONTHS;
    const isAging = isAgeAtLeast(mentor.age, MENTOR_SUCCESSION_MIN_AGE);

    if (!isExpiringSoon && !isAging) continue;

    const effectiveMonths = monthsLeft !== null ? Math.max(0, Math.round(monthsLeft)) : null;
    const tag =
      isAging && isExpiringSoon
        ? isLoan
          ? 'Age 33+ · <6m loan'
          : 'Age 33+ · <6m'
        : isExpiringSoon
          ? isLoan
            ? '<6m loan'
            : '<6m contract'
          : 'Age 33+';
    const contractSuffix =
      isExpiringSoon && effectiveMonths !== null
        ? isLoan
          ? ` · Loan ${effectiveMonths}m`
          : ` · Contract ${effectiveMonths}m`
        : '';
    lifecycleAlerts.push({
      id: `succession-${mentor.id}`,
      kind: 'mentor_succession',
      playerId: mentor.id,
      name: mentor.name,
      position: mentor.position,
      age: mentor.age,
      tag,
      summary: `${mentor.name} (${mentor.position}, ${mentor.age}y${contractSuffix})`,
      detail: isExpiringSoon
        ? isLoan
          ? 'Line up successor mentor before loan expires'
          : 'Line up successor mentor before contract expires'
        : 'Plan successor mentor for veteran role model',
      contractMonthsLeft: effectiveMonths,
    });
  }

  // 4b. Low Minutes (<15% of squad max once squad max >= 450 mins)
  const squadMaxMinutes = firstTeam.reduce(
    (max, p) => (Number.isFinite(p.minutes) && p.minutes > max ? p.minutes : max),
    0,
  );
  if (squadMaxMinutes >= LOW_MINUTES_SQUAD_MAX_FLOOR) {
    const activeMenteesById = new Map<string, PlayerRecord>();
    for (const trio of trios) {
      for (const y of trio.mentees) activeMenteesById.set(y.id, y);
    }
    for (const g of existingGroups) {
      for (const memberName of g.members || []) {
        const p = byNormName.get(normalizeName(memberName));
        if (
          p &&
          !p.onTrial &&
          !mentorIdSet.has(p.id) &&
          (menteeIdSet.has(p.id) || isAgeAtMost(p.age, 22))
        ) {
          activeMenteesById.set(p.id, p);
        }
      }
    }
    const lowMinuteThreshold = squadMaxMinutes * LOW_MINUTES_RATIO_THRESHOLD;
    const lowMinuteMentees = [...activeMenteesById.values()]
      .filter((p) => {
        const mins = Number.isFinite(p.minutes) ? Math.max(0, p.minutes) : 0;
        return mins < lowMinuteThreshold;
      })
      .sort((a, b) => (a.minutes ?? 0) - (b.minutes ?? 0) || a.name.localeCompare(b.name));

    for (const mentee of lowMinuteMentees) {
      const mins = Number.isFinite(mentee.minutes) ? Math.max(0, Math.round(mentee.minutes)) : 0;
      const pct = Math.round((mins / squadMaxMinutes) * 100);
      lifecycleAlerts.push({
        id: `low-minutes-${mentee.id}`,
        kind: 'low_minutes',
        playerId: mentee.id,
        name: mentee.name,
        position: mentee.position,
        age: mentee.age,
        tag: 'Under 15%',
        summary: `${mentee.name} (${mentee.position}, ${mentee.age}y · ${mins} mins, ${pct}% of max)`,
        detail: 'Needs match minutes or loan review',
        minutes: mins,
        minutesPct: pct,
      });
    }
  }

  // 4c. Dropped From Group (previously grouped prospect now ungrouped on save reload)
  const previousActiveGroups = options?.previousActiveGroups ?? [];
  if (previousActiveGroups.length > 0) {
    const seenDroppedIds = new Set<string>();
    for (const priorGroup of previousActiveGroups) {
      const priorLabel = priorGroup.label || `Group ${priorGroup.groupNumber}`;
      for (const memberName of priorGroup.members || []) {
        const norm = normalizeName(memberName);
        if (activeGroupByMember.has(norm)) continue;
        const player = byNormName.get(norm);
        if (!player || player.onTrial || seenDroppedIds.has(player.id)) continue;
        if (mentorIdSet.has(player.id)) continue;
        if (!menteeIdSet.has(player.id) && !isAgeAtMost(player.age, 22)) continue;
        seenDroppedIds.add(player.id);
        lifecycleAlerts.push({
          id: `dropped-${player.id}`,
          kind: 'dropped_from_group',
          playerId: player.id,
          name: player.name,
          position: player.position,
          age: player.age,
          tag: `Was in ${priorLabel}`,
          summary: `${player.name} (${player.position}, ${player.age}y)`,
          detail: 'Ungrouped since previous save reload',
          previousGroupLabel: priorLabel,
        });
      }
    }
  }

  // 5. U21 / U18 Youth "Worth Promoting" to First Team for mentoring
  const worthPromoting: YouthPromotionCandidate[] =
    mentorCandidates.length === 0
      ? []
      : youthPool
          .filter((p) => {
            const assessment = scoreVisiblePersonality(p.personality, p.attributes?.determination);
            const headroom = p.potential - p.ability;
            return (
              isAgeAtMost(p.age, 20) &&
              p.potential >= 3.0 &&
              headroom >= 1.0 &&
              assessment.score < 75
            );
          })
          .sort(
            (a, b) =>
              b.potential - a.potential ||
              (readValidAge(a.age) ?? 99) - (readValidAge(b.age) ?? 99),
          )
          .slice(0, 5)
          .map((p) => {
            const unit = classifyTacticalUnit(p.position);
            const matchingGroup =
              recommendedGroups.find((g) => g.unitLabel.startsWith(unit)) ??
              recommendedGroups[0] ??
              null;
            return {
              playerId: p.id,
              name: p.name,
              position: p.position,
              squadUnit: p.squadUnit || 'Youth',
              age: p.age,
              personality: p.personality || 'Unknown',
              determination: readValidAttribute(p.attributes?.determination),
              ability: p.ability,
              potential: p.potential,
              suggestedGroupLabel: matchingGroup ? matchingGroup.unitLabel : `${unit} Mentor Group`,
              reason: `${formatStarRating(p.potential)} potential (${p.personality || 'Neutral'}, Det ${readValidAttribute(p.attributes?.determination) ?? MISSING_VALUE}) — move to First Team training to join mentoring while still available for ${p.squadUnit || 'Youth'} matches.`,
            };
          });

  const activeBadCount = badInfluences.filter((b) => b.inActiveGroup !== null).length;
  const alertSuffix =
    lifecycleAlerts.length > 0
      ? ` · ${lifecycleAlerts.length} lifecycle alert${lifecycleAlerts.length === 1 ? '' : 's'}`
      : '';
  const headline =
    activeBadCount > 0
      ? `${activeBadCount} bad influence${activeBadCount === 1 ? '' : 's'} currently inside active mentoring groups — remove first${alertSuffix}.`
      : badInfluences.length > 0
        ? `${badInfluences.length} senior bad influence${badInfluences.length === 1 ? '' : 's'} flagged to keep out · ${recommendedGroups.length} slip-safe 3-player trio${recommendedGroups.length === 1 ? '' : 's'}${alertSuffix}.`
        : recommendedGroups.length > 0
          ? `Zero bad-influence seniors · ${recommendedGroups.length} slip-safe 3-player trio${recommendedGroups.length === 1 ? '' : 's'} ready${alertSuffix}`
          : lifecycleAlerts.length > 0
            ? `No 3-player first-team trios available${alertSuffix}.`
            : 'No eligible senior mentor + U21 mentee trios in the current first-team squad.';

  return {
    badInfluences,
    existingGroupAudits,
    recommendedGroups,
    worthPromoting,
    lifecycleAlerts,
    mentorCount: mentorCandidates.length,
    menteeCount: menteeCandidates.length,
    headline,
    localSearchIterations,
  };
}

export function formatMentoringPlanForAnalyst(plan: MentoringOptimizationPlan): string {
  const lines: string[] = [`MENTORING OPTIMISER (${plan.headline}):`];

  if (plan.badInfluences.length > 0) {
    const badList = plan.badInfluences
      .slice(0, 4)
      .map(
        (b) =>
          `${b.name} (${b.position}, ${b.age}y, ${b.personality}, Det ${b.determination ?? MISSING_VALUE}${b.inActiveGroup ? ` · IN ${b.inActiveGroup}` : ''})`,
      )
      .join('; ');
    lines.push(`- Bad Influences to Keep Out: ${badList}`);
  }

  if (plan.lifecycleAlerts.length > 0) {
    const alertList = plan.lifecycleAlerts
      .slice(0, 4)
      .map((a) => `${a.summary} [${a.tag}]`)
      .join('; ');
    lines.push(`- Lifecycle Alerts: ${alertList}`);
  }

  for (const g of plan.recommendedGroups) {
    const mentors = g.mentors.map((m) => `${m.name} (${m.position}, ${m.personality})`).join(', ');
    const mentees = g.mentees.map((m) => `${m.name} (${m.position}, ${m.age}y)`).join(', ');
    lines.push(
      `- ${g.unitLabel}${g.alreadySetUp ? ' [Kept from Save]' : ''}: Mentors=[${mentors}] -> Mentees=[${mentees}]`,
    );
  }

  if (plan.worthPromoting.length > 0) {
    const promo = plan.worthPromoting
      .slice(0, 3)
      .map(
        (y) =>
          `${y.name} (${y.position}, ${y.squadUnit}, ${y.age}y, ${formatStarRating(y.potential)} pot)`,
      )
      .join('; ');
    lines.push(`- Youth Worth Promoting for Mentoring: ${promo}`);
  }

  return lines.join('\n');
}

export interface MentoringChecklistGroupInput {
  label: string;
  mentors: readonly MentoringMemberSlot[];
  mentees: readonly MentoringMemberSlot[];
  applied?: boolean;
}

/**
 * Formats a mentoring plan as a plain-text FM27 setup checklist for clipboard export.
 * Strictly visible FM27 data only — zero hidden attributes, zero raw CA/PA.
 */
export function formatMentoringPlanChecklist(
  groups: readonly MentoringChecklistGroupInput[],
  clubName?: string,
): string {
  const header = clubName?.trim()
    ? `FM27 Mentoring Plan — ${clubName.trim()}`
    : 'FM27 Mentoring Plan';
  const lines: string[] = [header];
  if (groups.length === 0) {
    lines.push('No mentoring groups configured.');
    return lines.join('\n');
  }

  groups.forEach((group, idx) => {
    const health = evaluateGroupHealth(group);
    const check = group.applied ? '[x]' : '[ ]';
    const sizeNote = health.isUndersized
      ? `${health.totalPlayers} players, undersized (<3)`
      : health.totalPlayers === 3
        ? '3 players, Trio valid'
        : `${health.totalPlayers} players, 3+ valid`;
    lines.push('');
    lines.push(`${check} Group ${idx + 1} · ${group.label} (${sizeNote})`);
    const mentorsText =
      group.mentors.length > 0
        ? group.mentors
            .map((m) => `${m.name} (${m.personality}, Det ${m.determination ?? MISSING_VALUE})`)
            .join(', ')
        : 'None';
    const menteesText =
      group.mentees.length > 0
        ? group.mentees
            .map(
              (m) =>
                `${m.name} (${m.age}y, ${formatStarRating(m.potential)} pot, Det ${m.determination ?? MISSING_VALUE})`,
            )
            .join(', ')
        : 'None';
    lines.push(`  Mentors: ${mentorsText}`);
    lines.push(`  Mentees: ${menteesText}`);
    if (health.warnings.length > 0) {
      for (const warning of health.warnings) {
        lines.push(`  Warning: ${warning}`);
      }
    } else if (health.hasDeterminationData) {
      lines.push('  Health: Clean (No Det slip risk)');
    } else {
      lines.push('  Health: Valid (Determination data unavailable)');
    }
  });

  return lines.join('\n');
}

export {
  BEST_VALUE_MIN_GAIN_RATIO,
  buildSquadInfluenceMapData,
  classifyInfluenceTier,
  computeDressingRoomInfluence,
  DEFAULT_MENTOR_MARKET_MAX_AGE,
  findMentorMarketSignings,
  INFLUENCE_MAP_MIDPOINT,
  MAX_MARKET_SIMULATION_CANDIDATES,
  MAX_MENTOR_MARKET_RESULTS,
  type DressingRoomInfluenceTier,
  type InfluenceMapQuadrant,
  type MentorMarketFilterOptions,
  type MentorMarketSearchResult,
  type MentorMarketSigningCandidate,
  type SquadInfluenceMapData,
  type SquadInfluenceMapGroupChip,
  type SquadInfluenceMapGroupInput,
  type SquadInfluenceMapLink,
  type SquadInfluenceMapPoint,
} from './mentoringMapAndMarket';
