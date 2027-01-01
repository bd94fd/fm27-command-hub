/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R605: Squad Influence Map & Marginal Mentor Market Finder (strictly visible FM27 fields only).
 * Extracted into its own module (and re-exported from `mentoringOptimizer.ts`) so non-mentoring
 * workspaces that import `mentoringOptimizer` do not pay for map/market bundle weight.
 */

import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import { readValidAttribute } from './attributeValidity';
import { isLoanedOutSquadPlayer } from './loanSemantics';
import {
  buildMentoringOptimizationPlan,
  classifyTacticalUnit,
  hasIncompatibleGoalkeeperMix,
  isEligibleMentee,
  isFirstTeamPool,
  normalizeName,
  prepareMentoringSolverContext,
  scoreMentoringTrioBase,
  scoreVisiblePersonality,
  simulateMentorMarketCandidate,
  type DecodedMentoringGroup,
  type MentoringOptimizationPlan,
  type MentoringPlanOptions,
  type MentoringSolverContext,
  type PersonalityAssessment,
  type PersonalityTier,
  type RecommendedMentoringGroup,
} from './mentoringOptimizer';
import { readValidStarHeadroom } from './playerMetricGuards';
import { readValidTransferValue } from './valuationGuards';

export type DressingRoomInfluenceTier =
  'Team Leader' | 'Highly Influential' | 'Influential' | 'Other';

export type InfluenceMapQuadrant =
  'good_mentor' | 'high_influence_risk' | 'developing_positive' | 'low_influence_risk';

export interface SquadInfluenceMapGroupInput {
  id: string;
  label: string;
  mentorIds: readonly string[];
  menteeIds: readonly string[];
}

export interface SquadInfluenceMapPoint {
  playerId: string;
  name: string;
  position: string;
  age: number;
  isCaptain: boolean;
  isViceCaptain: boolean;
  status: PlayerRecord['status'];
  personality: string;
  personalityTier: PersonalityTier;
  personalityScore: number;
  determination: number | null;
  leadership: number | null;
  ability: number;
  influence: number;
  influenceTier: DressingRoomInfluenceTier;
  quadrant: InfluenceMapQuadrant;
  groupId: string | null;
  groupLabel: string | null;
  groupRole: 'mentor' | 'mentee' | null;
}

export interface SquadInfluenceMapLink {
  id: string;
  groupId: string;
  groupLabel: string;
  menteeId: string;
  menteeName: string;
  mentorId: string;
  mentorName: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface SquadInfluenceMapGroupChip {
  id: string;
  label: string;
  memberCount: number;
  linkCount: number;
}

export interface SquadInfluenceMapData {
  points: SquadInfluenceMapPoint[];
  links: SquadInfluenceMapLink[];
  groups: SquadInfluenceMapGroupChip[];
  goodMentorCount: number;
  highInfluenceRiskCount: number;
}

export const INFLUENCE_MAP_MIDPOINT = 50;
export const MAX_MARKET_SIMULATION_CANDIDATES = 25;
export const MAX_MENTOR_MARKET_RESULTS = 10;
export const DEFAULT_MENTOR_MARKET_MAX_AGE = 34;
export const BEST_VALUE_MIN_GAIN_RATIO = 0.6;
const REPUTATION_REACH_MARGIN = 1500;

export function classifyInfluenceTier(influence: number): DressingRoomInfluenceTier {
  if (influence >= 75) return 'Team Leader';
  if (influence >= 55) return 'Highly Influential';
  if (influence >= 35) return 'Influential';
  return 'Other';
}

/**
 * Scores a player's dressing-room influence from 0 to 100 using strictly visible FM27 fields:
 * `isCaptain`, `isViceCaptain`, `status`, `attributes.leadership`, `age`, and relative star `ability`.
 */
export function computeDressingRoomInfluence(
  player: PlayerRecord,
  squadMaxAbility: number = 5,
): number {
  let score = 0;

  if (player.isCaptain) {
    score += 22;
  } else if (player.isViceCaptain) {
    score += 14;
  }

  switch (player.status) {
    case 'Starter':
      score += 24;
      break;
    case 'Rotation':
      score += 14;
      break;
    case 'Injured':
      score += 10;
      break;
    case 'Surplus':
      score += 4;
      break;
    case 'Youth':
    default:
      score += 0;
      break;
  }

  const leadership = readValidAttribute(player.attributes?.leadership);
  const effectiveLeadership = leadership ?? 10;
  score += Math.round((effectiveLeadership / 20) * 24);

  if (player.age >= 30) {
    score += 16;
  } else if (player.age >= 27) {
    score += 13;
  } else if (player.age >= 24) {
    score += 10;
  } else if (player.age >= 22) {
    score += 6;
  } else if (player.age >= 20) {
    score += 3;
  }

  const safeMax = Number.isFinite(squadMaxAbility) && squadMaxAbility > 0 ? squadMaxAbility : 5;
  const safeAbility = Number.isFinite(player.ability) && player.ability > 0 ? player.ability : 0;
  const abilityRatio = Math.max(0, Math.min(1, safeAbility / safeMax));
  score += Math.round(abilityRatio * 14);

  return Math.max(0, Math.min(100, Math.round(score)));
}

function classifyInfluenceQuadrant(
  influence: number,
  personalityScore: number,
): InfluenceMapQuadrant {
  if (influence >= INFLUENCE_MAP_MIDPOINT) {
    return personalityScore >= INFLUENCE_MAP_MIDPOINT ? 'good_mentor' : 'high_influence_risk';
  }
  return personalityScore >= INFLUENCE_MAP_MIDPOINT ? 'developing_positive' : 'low_influence_risk';
}

/**
 * Pairs each squad player's dressing-room influence with `scoreVisiblePersonality`,
 * assigns a quadrant zone, and generates mentee-to-mentor link edges for active/edited groups.
 */
export function buildSquadInfluenceMapData(
  players: readonly PlayerRecord[],
  groups: readonly SquadInfluenceMapGroupInput[] = [],
): SquadInfluenceMapData {
  if (players.length === 0) {
    return {
      points: [],
      links: [],
      groups: [],
      goodMentorCount: 0,
      highInfluenceRiskCount: 0,
    };
  }

  const contracted = players.filter((p) => !p.onTrial && !isLoanedOutSquadPlayer(p));
  const firstTeam = contracted.filter(isFirstTeamPool);
  const pool = firstTeam.length > 0 ? firstTeam : contracted;

  const squadMaxAbility = pool.reduce(
    (max, p) => (Number.isFinite(p.ability) && p.ability > max ? p.ability : max),
    0,
  );
  const normalizedMaxAbility = squadMaxAbility > 0 ? squadMaxAbility : 5;

  const membershipByPlayerId = new Map<
    string,
    { groupId: string; groupLabel: string; role: 'mentor' | 'mentee' }
  >();
  for (let i = 0; i < groups.length; i += 1) {
    const group = groups[i]!;
    const groupLabel = group.label.trim() || `Group ${i + 1}`;
    for (const mentorId of group.mentorIds) {
      if (!membershipByPlayerId.has(mentorId)) {
        membershipByPlayerId.set(mentorId, {
          groupId: group.id,
          groupLabel,
          role: 'mentor',
        });
      }
    }
    for (const menteeId of group.menteeIds) {
      if (!membershipByPlayerId.has(menteeId)) {
        membershipByPlayerId.set(menteeId, {
          groupId: group.id,
          groupLabel,
          role: 'mentee',
        });
      }
    }
  }

  const points: SquadInfluenceMapPoint[] = [];
  const pointById = new Map<string, SquadInfluenceMapPoint>();
  let goodMentorCount = 0;
  let highInfluenceRiskCount = 0;

  for (const player of pool) {
    const assessment = scoreVisiblePersonality(
      player.personality,
      player.attributes?.determination,
    );
    const influence = computeDressingRoomInfluence(player, normalizedMaxAbility);
    const quadrant = classifyInfluenceQuadrant(influence, assessment.score);
    if (quadrant === 'good_mentor') goodMentorCount += 1;
    if (quadrant === 'high_influence_risk') highInfluenceRiskCount += 1;

    const membership = membershipByPlayerId.get(player.id) ?? null;
    const point: SquadInfluenceMapPoint = {
      playerId: player.id,
      name: player.name,
      position: player.position,
      age: player.age,
      isCaptain: Boolean(player.isCaptain),
      isViceCaptain: Boolean(player.isViceCaptain),
      status: player.status,
      personality: assessment.label,
      personalityTier: assessment.tier,
      personalityScore: assessment.score,
      determination: readValidAttribute(player.attributes?.determination),
      leadership: readValidAttribute(player.attributes?.leadership),
      ability: player.ability,
      influence,
      influenceTier: classifyInfluenceTier(influence),
      quadrant,
      groupId: membership?.groupId ?? null,
      groupLabel: membership?.groupLabel ?? null,
      groupRole: membership?.role ?? null,
    };
    points.push(point);
    pointById.set(player.id, point);
  }

  points.sort(
    (a, b) =>
      b.influence - a.influence ||
      b.personalityScore - a.personalityScore ||
      a.name.localeCompare(b.name),
  );

  const links: SquadInfluenceMapLink[] = [];
  const groupChips: SquadInfluenceMapGroupChip[] = [];

  for (let i = 0; i < groups.length; i += 1) {
    const group = groups[i]!;
    const groupLabel = group.label.trim() || `Group ${i + 1}`;
    const validMentors = group.mentorIds
      .map((id) => pointById.get(id))
      .filter((pt): pt is SquadInfluenceMapPoint => Boolean(pt));
    const validMentees = group.menteeIds
      .map((id) => pointById.get(id))
      .filter((pt): pt is SquadInfluenceMapPoint => Boolean(pt));

    let groupLinkCount = 0;
    for (const mentee of validMentees) {
      for (const mentor of validMentors) {
        if (mentee.playerId === mentor.playerId) continue;
        links.push({
          id: `${group.id}:${mentee.playerId}->${mentor.playerId}`,
          groupId: group.id,
          groupLabel,
          menteeId: mentee.playerId,
          menteeName: mentee.name,
          mentorId: mentor.playerId,
          mentorName: mentor.name,
          x1: mentee.influence,
          y1: mentee.personalityScore,
          x2: mentor.influence,
          y2: mentor.personalityScore,
        });
        groupLinkCount += 1;
      }
    }

    groupChips.push({
      id: group.id,
      label: groupLabel,
      memberCount: validMentors.length + validMentees.length,
      linkCount: groupLinkCount,
    });
  }

  return {
    points,
    links,
    groups: groupChips,
    goodMentorCount,
    highInfluenceRiskCount,
  };
}

export interface MentorMarketFilterOptions {
  maxFee?: number | null;
  maxWageWeekly?: number | null;
  maxAge?: number | null;
  clubReputation?: number | null;
  saveDate?: string;
}

export interface MentorMarketSigningCandidate {
  target: RecruitmentTarget;
  candidateId: string;
  name: string;
  position: string;
  age: number;
  currentClub: string;
  isFreeAgent: boolean;
  effectiveFee: number | null;
  effectiveWageWeekly: number | null;
  personality: string;
  personalityTier: PersonalityTier;
  personalityScore: number;
  determination: number | null;
  leadership: number | null;
  marginalGain: number;
  isBestValue: boolean;
  groupImpactLabel: string;
  assignedGroupLabel: string;
}

export interface MentorMarketSearchResult {
  candidates: MentorMarketSigningCandidate[];
  baselineScore: number;
  evaluatedCount: number;
  eligiblePoolCount: number;
  missingAttributeCount: number;
  totalTargetsCount: number;
  durationMs: number;
}

function resolveTargetEffectiveFee(target: RecruitmentTarget): number | null {
  if (target.isFreeAgent) return 0;
  if (target.transferValueState === 'zero') return 0;
  return readValidTransferValue(target);
}

function compareEffectiveFees(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

function resolveTargetEffectiveWage(target: RecruitmentTarget): number | null {
  if (
    typeof target.demandedWageEur === 'number' &&
    Number.isFinite(target.demandedWageEur) &&
    target.demandedWageEur > 0
  ) {
    return target.demandedWageEur;
  }
  if (
    typeof target.currentWagePw === 'number' &&
    Number.isFinite(target.currentWagePw) &&
    target.currentWagePw > 0
  ) {
    return target.currentWagePw;
  }
  return null;
}

function compareEffectiveWages(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

function scoreRecommendedGroupForMarket(group: RecommendedMentoringGroup): number {
  if (group.mentors.length === 0 || group.mentees.length === 0) return 0;

  const mentorMembers = group.mentors.map((m) => ({
    personalityScore: scoreVisiblePersonality(m.personality, m.determination).score,
    det: readValidAttribute(m.determination),
    leadership: readValidAttribute(m.leadership) ?? 10,
    unit: classifyTacticalUnit(m.position),
    headroom: readValidStarHeadroom(m.ability, m.potential) ?? 0,
    potential: m.potential,
  }));
  const menteeMembers = group.mentees.map((y) => ({
    personalityScore: 0,
    det: readValidAttribute(y.determination),
    leadership: readValidAttribute(y.leadership) ?? 10,
    unit: classifyTacticalUnit(y.position),
    headroom: readValidStarHeadroom(y.ability, y.potential) ?? 0,
    potential: y.potential,
  }));

  const memberUnits = [...mentorMembers.map((m) => m.unit), ...menteeMembers.map((y) => y.unit)];
  if (hasIncompatibleGoalkeeperMix(memberUnits)) return 0;

  const baseScore = scoreMentoringTrioBase(
    mentorMembers,
    menteeMembers,
    group.health.mentorWeightedDetermination,
  );
  const healthAdjustment =
    group.health.status === 'invalid' ? -40 : group.health.status === 'warning' ? -15 : 0;

  return baseScore + healthAdjustment;
}

function scoreMentoringPlanTotal(plan: MentoringOptimizationPlan): number {
  let total = 0;
  for (const group of plan.recommendedGroups) {
    total += scoreRecommendedGroupForMarket(group);
  }
  return Math.round(total * 10) / 10;
}

function buildSyntheticMentorPlayer(
  target: RecruitmentTarget,
  candidateId: string,
  effectiveWageWeekly: number | null,
  effectiveFee: number | null,
): PlayerRecord {
  const det = readValidAttribute(target.attributes?.determination);
  const ldr = readValidAttribute(target.attributes?.leadership);
  return {
    id: candidateId,
    uid: target.uid,
    number: 0,
    name: target.name,
    position: target.primaryPosition || 'MC',
    rating: 7.0,
    apps: '0',
    minutes: 0,
    goals: 0,
    assists: 0,
    xG: 0,
    xGPer90: 0,
    xA: 0,
    xAPer90: 0,
    drbPer90: 0,
    prPassesPer90: 0,
    hdrPct: 0,
    intPer90: 0,
    tckPct: 0,
    personality: (target.personality || '').trim(),
    age: target.age ?? 28,
    ability: 3.5,
    potential: 3.5,
    expires: target.expires || '',
    contractExpiryMonths: target.contractExpiryMonths,
    nation: target.nationality || '',
    wagePw: effectiveWageWeekly ?? 0,
    marketValue: effectiveFee ?? 0,
    status: 'Rotation',
    squadUnit: 'First Team',
    attributes: {
      determination: det ?? undefined,
      leadership: ldr ?? undefined,
    },
    ipRole: '',
    oopRole: '',
    notes: '',
  };
}

interface PreparedMentorMarketCandidate {
  readonly preparedIndex: number;
  readonly target: RecruitmentTarget;
  readonly age: number;
  readonly effectiveFee: number | null;
  readonly effectiveWageWeekly: number | null;
  readonly targetReputation: number | null;
  readonly assessment: PersonalityAssessment;
  readonly determination: number | null;
  readonly leadership: number | null;
  readonly preScore: number;
}

export interface MentorMarketPreparedIndex {
  readonly empty: boolean;
  readonly totalTargetsCount: number;
  readonly missingAttributeCount: number;
  readonly squadMutable: readonly PlayerRecord[];
  readonly existingMutable: readonly DecodedMentoringGroup[];
  readonly planOptions: MentoringPlanOptions | undefined;
  readonly solverContext: MentoringSolverContext | null;
  readonly baselinePlan: MentoringOptimizationPlan | null;
  readonly baselineScore: number;
  readonly baselineMenteeIds: ReadonlySet<string>;
  readonly preparedCandidates: readonly PreparedMentorMarketCandidate[];
  readonly simulationCache: Map<number, MentorMarketSigningCandidate | null>;
}

/**
 * Prepares the invariant squad/target index, baseline mentoring plan, and
 * per-candidate simulation cache once per `(players, recruitmentTargets, existingGroups, saveDate)`.
 * Subsequent filter edits call `queryMentorMarketIndex` without re-sorting targets
 * or re-simulating unchanged candidates.
 */
export function prepareMentorMarketIndex(
  players: readonly PlayerRecord[],
  recruitmentTargets: readonly RecruitmentTarget[],
  existingGroups: readonly DecodedMentoringGroup[] = [],
  saveDate?: string,
): MentorMarketPreparedIndex {
  if (players.length === 0 || recruitmentTargets.length === 0) {
    return {
      empty: true,
      totalTargetsCount: recruitmentTargets.length,
      missingAttributeCount: 0,
      squadMutable: [],
      existingMutable: [],
      planOptions: saveDate ? { saveDate } : undefined,
      solverContext: null,
      baselinePlan: null,
      baselineScore: 0,
      baselineMenteeIds: new Set<string>(),
      preparedCandidates: [],
      simulationCache: new Map<number, MentorMarketSigningCandidate | null>(),
    };
  }

  const squadUids = new Set<number>();
  const squadNames = new Set<string>();
  for (const p of players) {
    if (typeof p.uid === 'number' && p.uid > 0) squadUids.add(p.uid);
    squadNames.add(normalizeName(p.name));
  }

  const firstTeamForSim = players.filter(isFirstTeamPool);
  const squadMutable =
    firstTeamForSim.length > 0
      ? firstTeamForSim
      : players.filter((p) => !isLoanedOutSquadPlayer(p));
  const hasEligibleGkMentee = squadMutable.some(
    (p) => isEligibleMentee(p) && classifyTacticalUnit(p.position) === 'Goalkeepers',
  );

  let missingAttributeCount = 0;
  const preparedCandidates: PreparedMentorMarketCandidate[] = [];

  for (const target of recruitmentTargets) {
    if (target.uid > 0 && squadUids.has(target.uid)) continue;
    if (squadNames.has(normalizeName(target.name))) continue;

    const hasPersonality = Boolean(target.personality && target.personality.trim().length > 0);
    const det = readValidAttribute(target.attributes?.determination);
    const ldr = readValidAttribute(target.attributes?.leadership);

    if (!hasPersonality && det === null) {
      missingAttributeCount += 1;
      continue;
    }

    if (
      !hasEligibleGkMentee &&
      classifyTacticalUnit(target.primaryPosition || '') === 'Goalkeepers'
    ) {
      continue;
    }

    const age = typeof target.age === 'number' && Number.isFinite(target.age) ? target.age : null;
    if (age === null) continue;
    const isSeniorEnough = age >= 24 || (age >= 22 && (ldr ?? 0) >= 13);
    if (!isSeniorEnough) continue;

    const assessment = scoreVisiblePersonality(target.personality, det);
    const hasPositivePersonalityOrDet = assessment.tier === 'elite' || assessment.tier === 'solid';
    if (!hasPositivePersonalityOrDet) continue;

    const effectiveFee = resolveTargetEffectiveFee(target);
    const effectiveWageWeekly = resolveTargetEffectiveWage(target);
    const targetReputation =
      typeof target.playerReputation === 'number' &&
      Number.isFinite(target.playerReputation) &&
      target.playerReputation > 0
        ? target.playerReputation
        : typeof target.clubReputation === 'number' &&
            Number.isFinite(target.clubReputation) &&
            target.clubReputation > 0
          ? target.clubReputation
          : null;

    const preScore =
      assessment.score * 2 + (ldr ?? 10) * 3 + (det ?? 12) * 2 + (target.isFreeAgent ? 8 : 0);

    preparedCandidates.push({
      preparedIndex: 0,
      target,
      age,
      effectiveFee,
      effectiveWageWeekly,
      targetReputation,
      assessment,
      determination: det,
      leadership: ldr,
      preScore,
    });
  }

  preparedCandidates.sort(
    (a, b) =>
      b.preScore - a.preScore ||
      compareEffectiveFees(a.effectiveFee, b.effectiveFee) ||
      compareEffectiveWages(a.effectiveWageWeekly, b.effectiveWageWeekly) ||
      a.target.name.localeCompare(b.target.name),
  );

  const indexedCandidates: PreparedMentorMarketCandidate[] = preparedCandidates.map(
    (item, idx) => ({
      ...item,
      preparedIndex: idx,
    }),
  );

  const existingMutable = [...existingGroups];
  const planOptions: MentoringPlanOptions | undefined = saveDate ? { saveDate } : undefined;
  const solverContext = prepareMentoringSolverContext(squadMutable, existingMutable);
  const baselinePlan = buildMentoringOptimizationPlan(squadMutable, existingMutable, planOptions);
  const baselineScore = scoreMentoringPlanTotal(baselinePlan);
  const baselineMenteeIds = new Set<string>();
  for (const g of baselinePlan.recommendedGroups) {
    for (const y of g.mentees) baselineMenteeIds.add(y.playerId);
  }

  return {
    empty: false,
    totalTargetsCount: recruitmentTargets.length,
    missingAttributeCount,
    squadMutable,
    existingMutable,
    planOptions,
    solverContext,
    baselinePlan,
    baselineScore,
    baselineMenteeIds,
    preparedCandidates: indexedCandidates,
    simulationCache: new Map<number, MentorMarketSigningCandidate | null>(),
  };
}

/**
 * Queries a prepared mentor market index using dynamic fee, wage, age, and reputation
 * filters without re-sorting candidates or re-simulating previously evaluated targets.
 */
export const MENTOR_MARKET_ASYNC_SLICE_BUDGET_MS = 14;
export const MENTOR_MARKET_SYNC_SIMULATION_THRESHOLD = 4;

export interface QueryMentorMarketAsyncOptions {
  signal?: AbortSignal;
  sliceBudgetMs?: number;
  onProgress?: (progress: { processed: number; total: number }) => void;
}

function yieldMentorMarketMacrotask(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function buildEmptyMarketResult(
  index: MentorMarketPreparedIndex,
  startMs: number,
): MentorMarketSearchResult {
  const endMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    candidates: [],
    baselineScore: 0,
    evaluatedCount: 0,
    eligiblePoolCount: 0,
    missingAttributeCount: index.missingAttributeCount,
    totalTargetsCount: index.totalTargetsCount,
    durationMs: Math.max(0, Math.round((endMs - startMs) * 10) / 10),
  };
}

function collectBoundedMarketPool(
  index: MentorMarketPreparedIndex,
  options: Omit<MentorMarketFilterOptions, 'saveDate'>,
): { boundedPool: PreparedMentorMarketCandidate[]; eligiblePoolCount: number } {
  const maxAge =
    typeof options.maxAge === 'number' && Number.isFinite(options.maxAge) && options.maxAge > 0
      ? options.maxAge
      : DEFAULT_MENTOR_MARKET_MAX_AGE;
  const maxFee =
    typeof options.maxFee === 'number' && Number.isFinite(options.maxFee) && options.maxFee >= 0
      ? options.maxFee
      : null;
  const maxWageWeekly =
    typeof options.maxWageWeekly === 'number' &&
    Number.isFinite(options.maxWageWeekly) &&
    options.maxWageWeekly >= 0
      ? options.maxWageWeekly
      : null;
  const clubReputation =
    typeof options.clubReputation === 'number' &&
    Number.isFinite(options.clubReputation) &&
    options.clubReputation > 0
      ? options.clubReputation
      : null;

  let eligiblePoolCount = 0;
  const boundedPool: PreparedMentorMarketCandidate[] = [];

  for (let i = 0; i < index.preparedCandidates.length; i += 1) {
    const item = index.preparedCandidates[i]!;
    if (item.age > maxAge) continue;
    if (
      maxFee !== null &&
      !item.target.isFreeAgent &&
      (item.effectiveFee === null || item.effectiveFee > maxFee)
    ) {
      continue;
    }
    if (
      maxWageWeekly !== null &&
      item.effectiveWageWeekly !== null &&
      item.effectiveWageWeekly > maxWageWeekly
    ) {
      continue;
    }
    if (
      clubReputation !== null &&
      item.targetReputation !== null &&
      item.targetReputation > clubReputation + REPUTATION_REACH_MARGIN
    ) {
      continue;
    }
    eligiblePoolCount += 1;
    if (boundedPool.length < MAX_MARKET_SIMULATION_CANDIDATES) {
      boundedPool.push(item);
    }
  }

  return { boundedPool, eligiblePoolCount };
}

function simulateOrReadCachedCandidate(
  index: MentorMarketPreparedIndex,
  item: PreparedMentorMarketCandidate,
): { simulated: MentorMarketSigningCandidate | null; wasCached: boolean } {
  const cached = index.simulationCache.get(item.preparedIndex);
  if (cached !== undefined) {
    return { simulated: cached, wasCached: true };
  }

  const { baselinePlan, baselineScore, baselineMenteeIds, solverContext } = index;
  const candidateId = `market-mentor-${item.target.uid || item.preparedIndex}-${item.preparedIndex}`;
  const synthetic = buildSyntheticMentorPlayer(
    item.target,
    candidateId,
    item.effectiveWageWeekly,
    item.effectiveFee,
  );
  const simulation = simulateMentorMarketCandidate(solverContext!, synthetic);
  const marginalGain = Math.round((simulation.totalScore - baselineScore) * 10) / 10;

  let simulated: MentorMarketSigningCandidate | null;
  if (marginalGain <= 0 || !simulation.assignedGroup) {
    simulated = null;
  } else {
    const assignedGroup = simulation.assignedGroup;
    const newlyCoveredMentees = assignedGroup.menteeIds.filter(
      (id) => !baselineMenteeIds.has(id),
    ).length;

    let groupImpactLabel: string;
    if (simulation.groupCount > baselinePlan!.recommendedGroups.length) {
      groupImpactLabel =
        newlyCoveredMentees > 0
          ? `Covers ${newlyCoveredMentees} U21 prospect${newlyCoveredMentees === 1 ? '' : 's'} · ${assignedGroup.unitLabel}`
          : `Forms new Group ${assignedGroup.groupIndex} · ${assignedGroup.unitLabel}`;
    } else if (newlyCoveredMentees > 0) {
      groupImpactLabel = `Covers ${newlyCoveredMentees} U21 prospect${newlyCoveredMentees === 1 ? '' : 's'} in Group ${assignedGroup.groupIndex}`;
    } else {
      groupImpactLabel = `Upgrades Group ${assignedGroup.groupIndex} · ${assignedGroup.unitLabel}`;
    }

    simulated = {
      target: item.target,
      candidateId,
      name: item.target.name,
      position: item.target.primaryPosition || 'MC',
      age: item.age,
      currentClub: item.target.isFreeAgent
        ? 'Free Agent'
        : item.target.currentClub?.trim() || 'External Club',
      isFreeAgent: item.target.isFreeAgent,
      effectiveFee: item.effectiveFee,
      effectiveWageWeekly: item.effectiveWageWeekly,
      personality: item.assessment.label,
      personalityTier: item.assessment.tier,
      personalityScore: item.assessment.score,
      determination: item.determination,
      leadership: item.leadership,
      marginalGain,
      isBestValue: false,
      groupImpactLabel,
      assignedGroupLabel: `Group ${assignedGroup.groupIndex} · ${assignedGroup.unitLabel}`,
    };
  }

  index.simulationCache.set(item.preparedIndex, simulated);
  return { simulated, wasCached: false };
}

function finalizeMarketQueryResult(
  index: MentorMarketPreparedIndex,
  simulatedCandidates: MentorMarketSigningCandidate[],
  evaluatedCount: number,
  eligiblePoolCount: number,
  startMs: number,
): MentorMarketSearchResult {
  simulatedCandidates.sort(
    (a, b) =>
      b.marginalGain - a.marginalGain ||
      compareEffectiveFees(a.effectiveFee, b.effectiveFee) ||
      compareEffectiveWages(a.effectiveWageWeekly, b.effectiveWageWeekly) ||
      b.personalityScore - a.personalityScore ||
      a.name.localeCompare(b.name),
  );

  const topCandidates = simulatedCandidates.slice(0, MAX_MENTOR_MARKET_RESULTS);

  if (topCandidates.length > 0) {
    const topGain = topCandidates[0]!.marginalGain;
    const minGainForBestValue = topGain * BEST_VALUE_MIN_GAIN_RATIO;
    let bestValueIndex = 0;
    let bestValueCandidate = topCandidates[0]!;
    for (let i = 1; i < topCandidates.length; i += 1) {
      const candidate = topCandidates[i]!;
      if (candidate.marginalGain < minGainForBestValue - 1e-6) continue;
      const feeCmp = compareEffectiveFees(candidate.effectiveFee, bestValueCandidate.effectiveFee);
      const wageCmp = compareEffectiveWages(
        candidate.effectiveWageWeekly,
        bestValueCandidate.effectiveWageWeekly,
      );
      const isCheaperFee = feeCmp < 0;
      const isSameFeeCheaperWage = feeCmp === 0 && wageCmp < 0;
      const isSameCostHigherGain =
        feeCmp === 0 && wageCmp === 0 && candidate.marginalGain > bestValueCandidate.marginalGain;
      if (isCheaperFee || isSameFeeCheaperWage || isSameCostHigherGain) {
        bestValueIndex = i;
        bestValueCandidate = candidate;
      }
    }
    topCandidates[bestValueIndex] = { ...bestValueCandidate, isBestValue: true };
  }

  const endMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    candidates: topCandidates,
    baselineScore: index.baselineScore,
    evaluatedCount,
    eligiblePoolCount,
    missingAttributeCount: index.missingAttributeCount,
    totalTargetsCount: index.totalTargetsCount,
    durationMs: Math.max(0, Math.round((endMs - startMs) * 10) / 10),
  };
}

/**
 * Counts how many candidates in the bounded pool for the given filters still need simulation.
 * Returns 0 when the index is empty or every eligible candidate is already warm in cache.
 */
export function countUncachedMentorMarketCandidates(
  index: MentorMarketPreparedIndex,
  options: Omit<MentorMarketFilterOptions, 'saveDate'> = {},
): number {
  if (index.empty || !index.baselinePlan || !index.solverContext) {
    return 0;
  }
  const { boundedPool } = collectBoundedMarketPool(index, options);
  let uncached = 0;
  for (let i = 0; i < boundedPool.length; i += 1) {
    if (!index.simulationCache.has(boundedPool[i]!.preparedIndex)) {
      uncached += 1;
    }
  }
  return uncached;
}

/**
 * Executes a filter query against a prepared `MentorMarketPreparedIndex`.
 */
export function queryMentorMarketIndex(
  index: MentorMarketPreparedIndex,
  options: Omit<MentorMarketFilterOptions, 'saveDate'> = {},
): MentorMarketSearchResult {
  const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

  if (index.empty || !index.baselinePlan || !index.solverContext) {
    return buildEmptyMarketResult(index, startMs);
  }

  const { boundedPool, eligiblePoolCount } = collectBoundedMarketPool(index, options);
  const simulatedCandidates: MentorMarketSigningCandidate[] = [];

  for (let idx = 0; idx < boundedPool.length; idx += 1) {
    const { simulated } = simulateOrReadCachedCandidate(index, boundedPool[idx]!);
    if (simulated !== null) {
      simulatedCandidates.push(simulated);
    }
  }

  return finalizeMarketQueryResult(
    index,
    simulatedCandidates,
    boundedPool.length,
    eligiblePoolCount,
    startMs,
  );
}

/**
 * Cancellable time-sliced async variant of `queryMentorMarketIndex` (R945).
 * Runs uncached candidate simulations in bounded 12–16ms slices and yields to the event loop
 * between slices so large-squad mentor searches never freeze filter input or scrolling.
 */
export async function queryMentorMarketIndexAsync(
  index: MentorMarketPreparedIndex,
  options: Omit<MentorMarketFilterOptions, 'saveDate'> = {},
  asyncOptions: QueryMentorMarketAsyncOptions = {},
): Promise<MentorMarketSearchResult | null> {
  const { signal, sliceBudgetMs = MENTOR_MARKET_ASYNC_SLICE_BUDGET_MS, onProgress } = asyncOptions;
  if (signal?.aborted) return null;

  const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (index.empty || !index.baselinePlan || !index.solverContext) {
    return buildEmptyMarketResult(index, startMs);
  }

  const { boundedPool, eligiblePoolCount } = collectBoundedMarketPool(index, options);
  const simulatedCandidates: MentorMarketSigningCandidate[] = [];
  const budgetMs = Math.max(0, sliceBudgetMs);
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  let sliceStart = now();

  for (let idx = 0; idx < boundedPool.length; idx += 1) {
    if (signal?.aborted) return null;

    const { simulated, wasCached } = simulateOrReadCachedCandidate(index, boundedPool[idx]!);
    if (simulated !== null) {
      simulatedCandidates.push(simulated);
    }

    if (!wasCached && idx + 1 < boundedPool.length && now() - sliceStart >= budgetMs) {
      onProgress?.({ processed: idx + 1, total: boundedPool.length });
      await yieldMentorMarketMacrotask();
      if (signal?.aborted) return null;
      sliceStart = now();
    }
  }

  if (signal?.aborted) return null;
  onProgress?.({ processed: boundedPool.length, total: boundedPool.length });
  return finalizeMarketQueryResult(
    index,
    simulatedCandidates,
    boundedPool.length,
    eligiblePoolCount,
    startMs,
  );
}

/**
 * Filters external `RecruitmentTarget` records by transfer budget, weekly wage, max age
 * (default 34), club reputation reach, and positive visible personality/Determination.
 * Simulates up to 25 pre-scored candidates into `buildMentoringOptimizationPlan` to rank
 * the top 10 mentor signings by marginal plan score gain and tags the cheapest candidate
 * reaching >= 60% of the top gain as Best Value. Strictly visible FM27 fields only.
 */
export function findMentorMarketSignings(
  players: readonly PlayerRecord[],
  recruitmentTargets: readonly RecruitmentTarget[],
  existingGroups: readonly DecodedMentoringGroup[] = [],
  options: MentorMarketFilterOptions = {},
): MentorMarketSearchResult {
  const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const index = prepareMentorMarketIndex(
    players,
    recruitmentTargets,
    existingGroups,
    options.saveDate,
  );
  const result = queryMentorMarketIndex(index, options);
  const endMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    ...result,
    durationMs: Math.max(0, Math.round((endMs - startMs) * 10) / 10),
  };
}
