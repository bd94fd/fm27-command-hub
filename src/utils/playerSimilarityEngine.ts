/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure visible-attribute player similarity & replacement ranking engine (R450).
 * Computes Pearson correlation (with level-proximity blending and flat-vector fallback)
 * across strictly visible FM27 attributes validated via `readValidAttribute`:
 * - 36 visible outfield attributes (14 Technical + 14 Mental + 8 Physical)
 * - 35 visible goalkeeper attributes (11 Goalkeeping + 2 Technical + 14 Mental + 8 Physical)
 *
 * Strictly excludes raw CA, raw PA, star ratings, and hidden attributes.
 * Never mixes goalkeeper and outfield profiles.
 */

import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import { readValidAttribute } from './attributeValidity';
import { FM27_ATTRIBUTE_LABELS, type PlayerAttributeKey } from './fm27AttributeRegistry';
import { parseFmPositionSet } from './fmPositionParser';
import { classifyPositionGroup } from './positionGroup';
import type { ShortlistBudgetEvaluation, ShortlistTargetAdvice } from './shortlistAdviceEngine';

/** 36 visible FM27 outfield attributes (14 Technical + 14 Mental + 8 Physical). */
export const OUTFIELD_VISIBLE_ATTRIBUTE_KEYS: readonly PlayerAttributeKey[] = [
  // Technical (14)
  'corners',
  'crossing',
  'dribbling',
  'finishing',
  'firstTouch',
  'freeKicks',
  'heading',
  'longShots',
  'longThrows',
  'marking',
  'passing',
  'penalties',
  'tackling',
  'technique',
  // Mental (14)
  'aggression',
  'anticipation',
  'bravery',
  'composure',
  'concentration',
  'decisions',
  'determination',
  'flair',
  'leadership',
  'offTheBall',
  'positioning',
  'teamwork',
  'vision',
  'workRate',
  // Physical (8)
  'acceleration',
  'agility',
  'balance',
  'jumpingReach',
  'naturalFitness',
  'pace',
  'stamina',
  'strength',
] as const;

/** 35 visible FM27 goalkeeper attributes (11 Goalkeeping + 2 Technical + 14 Mental + 8 Physical). */
export const GK_VISIBLE_ATTRIBUTE_KEYS: readonly PlayerAttributeKey[] = [
  // Goalkeeping (11)
  'aerialReach',
  'commandOfArea',
  'communication',
  'eccentricity',
  'handling',
  'kicking',
  'oneOnOnes',
  'punching',
  'reflexes',
  'rushingOut',
  'throwing',
  // Technical relevant to GK (2)
  'firstTouch',
  'passing',
  // Mental (14)
  'aggression',
  'anticipation',
  'bravery',
  'composure',
  'concentration',
  'decisions',
  'determination',
  'flair',
  'leadership',
  'offTheBall',
  'positioning',
  'teamwork',
  'vision',
  'workRate',
  // Physical (8)
  'acceleration',
  'agility',
  'balance',
  'jumpingReach',
  'naturalFitness',
  'pace',
  'stamina',
  'strength',
] as const;

export const LOW_CONFIDENCE_SHARED_ATTR_THRESHOLD = 12;
const HIGH_CONFIDENCE_SHARED_ATTR_THRESHOLD = 24;

const SCOUT_FALLBACK_KEYS: Readonly<Partial<Record<PlayerAttributeKey, string>>> = {
  pace: 'keyPace',
  stamina: 'keyStamina',
  decisions: 'keyDecision',
  vision: 'keyVision',
};

export type SimilarityConfidence = 'high' | 'medium' | 'low';

export type PositionCoverageTier = 'exact' | 'secondary' | 'group' | 'out_of_position';

export interface AttributeComparisonDetail {
  key: PlayerAttributeKey;
  label: string;
  sourceValue: number;
  candidateValue: number;
  delta: number;
}

export interface ProfileLike {
  position?: string;
  primaryPosition?: string;
  secondaryPositions?: string[];
  attributes?: Record<string, unknown> | null;
}

export interface VisibleAttributeSimilarityResult {
  isCompatible: boolean;
  isGoalkeeper: boolean;
  similarityPct: number;
  pearsonCorrelation: number | null;
  sharedAttributeCount: number;
  totalProfileAttributes: number;
  confidence: SimilarityConfidence;
  isLowConfidence: boolean;
  confidenceLabel: string;
  topMatchingAttributes: AttributeComparisonDetail[];
  keyGaps: AttributeComparisonDetail[];
}

export interface RankedReplacementCandidate {
  target: RecruitmentTarget;
  advice: ShortlistTargetAdvice | null;
  similarity: VisibleAttributeSimilarityResult;
  positionCoverage: PositionCoverageTier;
  positionCoverageLabel: string;
  ageDelta: number | null;
  passesBudgetGate: boolean | null;
  budget: ShortlistBudgetEvaluation | null;
  rankScore: number;
}

export interface RankSimilarReplacementsOptions {
  departingPlayer: PlayerRecord;
  candidates: readonly RecruitmentTarget[];
  shortlistAdviceByUid?: ReadonlyMap<number, ShortlistTargetAdvice>;
  limit?: number;
}

function resolvePrimaryPosition(profile: ProfileLike): string {
  return (profile.primaryPosition ?? profile.position ?? '').trim();
}

export function isGoalkeeperPosition(position: string): boolean {
  return classifyPositionGroup(position) === 'GK';
}

function readVisibleAttribute(
  attrs: Record<string, unknown> | null | undefined,
  key: PlayerAttributeKey,
): number | null {
  if (!attrs) return null;
  const direct = readValidAttribute(attrs[key]);
  if (direct !== null) return direct;
  const fallbackKey = SCOUT_FALLBACK_KEYS[key];
  if (fallbackKey) {
    return readValidAttribute(attrs[fallbackKey]);
  }
  return null;
}

function classifyConfidence(sharedCount: number): {
  confidence: SimilarityConfidence;
  isLowConfidence: boolean;
  confidenceLabel: string;
} {
  if (sharedCount < LOW_CONFIDENCE_SHARED_ATTR_THRESHOLD) {
    return {
      confidence: 'low',
      isLowConfidence: true,
      confidenceLabel:
        sharedCount === 0
          ? 'Low confidence (no shared attributes)'
          : `Low confidence (${sharedCount} shared attrs)`,
    };
  }
  if (sharedCount < HIGH_CONFIDENCE_SHARED_ATTR_THRESHOLD) {
    return {
      confidence: 'medium',
      isLowConfidence: false,
      confidenceLabel: `Partial scout report (${sharedCount} shared attrs)`,
    };
  }
  return {
    confidence: 'high',
    isLowConfidence: false,
    confidenceLabel: `Full visible profile (${sharedCount} shared attrs)`,
  };
}

/**
 * Computes visible-attribute similarity between two player profiles using only
 * valid 1..20 FM27 visible attributes (36 outfield or 35 goalkeeper).
 * Strictly excludes CA/PA and hidden attributes, and never mixes GK with outfield.
 */
export function computeVisibleAttributeSimilarity(
  source: ProfileLike,
  candidate: ProfileLike,
): VisibleAttributeSimilarityResult {
  const sourceIsGk = isGoalkeeperPosition(resolvePrimaryPosition(source));
  const candidateIsGk = isGoalkeeperPosition(resolvePrimaryPosition(candidate));
  const attrKeys = sourceIsGk ? GK_VISIBLE_ATTRIBUTE_KEYS : OUTFIELD_VISIBLE_ATTRIBUTE_KEYS;

  if (sourceIsGk !== candidateIsGk) {
    return {
      isCompatible: false,
      isGoalkeeper: sourceIsGk,
      similarityPct: 0,
      pearsonCorrelation: null,
      sharedAttributeCount: 0,
      totalProfileAttributes: attrKeys.length,
      confidence: 'low',
      isLowConfidence: true,
      confidenceLabel: 'Incompatible position pool',
      topMatchingAttributes: [],
      keyGaps: [],
    };
  }

  const sourceAttrs = (source.attributes ?? null) as Record<string, unknown> | null;
  const candidateAttrs = (candidate.attributes ?? null) as Record<string, unknown> | null;

  const shared: AttributeComparisonDetail[] = [];
  for (const key of attrKeys) {
    const sVal = readVisibleAttribute(sourceAttrs, key);
    const cVal = readVisibleAttribute(candidateAttrs, key);
    if (sVal !== null && cVal !== null) {
      shared.push({
        key,
        label: FM27_ATTRIBUTE_LABELS[key],
        sourceValue: sVal,
        candidateValue: cVal,
        delta: cVal - sVal,
      });
    }
  }

  const n = shared.length;
  const confidenceInfo = classifyConfidence(n);

  if (n === 0) {
    return {
      isCompatible: true,
      isGoalkeeper: sourceIsGk,
      similarityPct: 0,
      pearsonCorrelation: null,
      sharedAttributeCount: 0,
      totalProfileAttributes: attrKeys.length,
      ...confidenceInfo,
      topMatchingAttributes: [],
      keyGaps: [],
    };
  }

  let sumAbsDiff = 0;
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < n; i += 1) {
    const item = shared[i];
    sumA += item.sourceValue;
    sumB += item.candidateValue;
    sumAbsDiff += Math.abs(item.delta);
  }

  const meanAbsDiff = sumAbsDiff / n;
  const levelScore = Math.max(0, 1 - meanAbsDiff / 19);

  let pearsonCorrelation: number | null = null;
  let similarityRatio: number;

  if (n === 1) {
    similarityRatio = levelScore;
  } else {
    const meanA = sumA / n;
    const meanB = sumB / n;
    let num = 0;
    let varA = 0;
    let varB = 0;
    for (let i = 0; i < n; i += 1) {
      const da = shared[i].sourceValue - meanA;
      const db = shared[i].candidateValue - meanB;
      num += da * db;
      varA += da * da;
      varB += db * db;
    }

    if (varA === 0 || varB === 0) {
      // Constant/flat vector fallback: compare attribute levels directly so identical flat profiles score 100%.
      pearsonCorrelation = varA === 0 && varB === 0 && meanAbsDiff === 0 ? 1 : null;
      similarityRatio = levelScore;
    } else {
      const r = Math.max(-1, Math.min(1, num / Math.sqrt(varA * varB)));
      pearsonCorrelation = Math.round(r * 1000) / 1000;
      const shapeScore = (r + 1) / 2;
      similarityRatio = 0.75 * shapeScore + 0.25 * levelScore;
    }
  }

  const similarityPct = Math.max(0, Math.min(100, Math.round(similarityRatio * 100)));

  // Top matching visible attributes: strong shared attributes where candidate closely matches or exceeds source.
  const topMatchingAttributes = [...shared]
    .filter((item) => item.delta >= -2)
    .sort((a, b) => {
      const minA = Math.min(a.sourceValue, a.candidateValue);
      const minB = Math.min(b.sourceValue, b.candidateValue);
      if (minB !== minA) return minB - minA;
      const absA = Math.abs(a.delta);
      const absB = Math.abs(b.delta);
      if (absA !== absB) return absA - absB;
      return b.candidateValue - a.candidateValue;
    })
    .slice(0, 3);

  // Key gaps: attributes where candidate trails the departing player by 2+ points.
  const keyGaps = [...shared]
    .filter((item) => item.delta <= -2)
    .sort((a, b) => {
      if (a.delta !== b.delta) return a.delta - b.delta;
      return b.sourceValue - a.sourceValue;
    })
    .slice(0, 2);

  return {
    isCompatible: true,
    isGoalkeeper: sourceIsGk,
    similarityPct,
    pearsonCorrelation,
    sharedAttributeCount: n,
    totalProfileAttributes: attrKeys.length,
    ...confidenceInfo,
    topMatchingAttributes,
    keyGaps,
  };
}

function hasPositionOverlap(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  for (const code of a) {
    if (b.has(code)) return true;
  }
  return false;
}

function evaluatePositionCoverage(
  departingPlayer: PlayerRecord,
  candidate: RecruitmentTarget,
): { tier: PositionCoverageTier; label: string; score: number } {
  const sourcePositions = parseFmPositionSet(departingPlayer.position);
  const candidatePrimaryPositions = parseFmPositionSet(candidate.primaryPosition);

  if (
    sourcePositions.size > 0 &&
    candidatePrimaryPositions.size > 0 &&
    hasPositionOverlap(sourcePositions, candidatePrimaryPositions)
  ) {
    return { tier: 'exact', label: 'Exact position fit', score: 18 };
  }

  const secondaryPositions = candidate.secondaryPositions ?? [];
  if (sourcePositions.size > 0) {
    for (const secPos of secondaryPositions) {
      if (hasPositionOverlap(sourcePositions, parseFmPositionSet(secPos))) {
        return { tier: 'secondary', label: 'Covers role (secondary)', score: 12 };
      }
    }
  }

  const sourceGroup = classifyPositionGroup(departingPlayer.position);
  const candidateGroup = classifyPositionGroup(candidate.primaryPosition);
  if (sourceGroup === candidateGroup) {
    return { tier: 'group', label: 'Same positional line', score: 8 };
  }

  return { tier: 'out_of_position', label: 'Out of position', score: -10 };
}

function isSamePlayer(departingPlayer: PlayerRecord, candidate: RecruitmentTarget): boolean {
  if (
    typeof departingPlayer.uid === 'number' &&
    departingPlayer.uid > 0 &&
    candidate.uid > 0 &&
    departingPlayer.uid === candidate.uid
  ) {
    return true;
  }
  const sourceName = departingPlayer.name.trim().toLowerCase();
  const candidateName = candidate.name.trim().toLowerCase();
  if (sourceName.length === 0 || sourceName !== candidateName) return false;
  const sourcePositions = parseFmPositionSet(departingPlayer.position);
  const candidatePositions = parseFmPositionSet(candidate.primaryPosition);
  if (sourcePositions.size > 0 && candidatePositions.size > 0) {
    return hasPositionOverlap(sourcePositions, candidatePositions);
  }
  return (
    classifyPositionGroup(departingPlayer.position) ===
    classifyPositionGroup(candidate.primaryPosition)
  );
}

/**
 * Ranks candidate replacements for a departing squad player by:
 * 1. Visible-attribute similarity
 * 2. Position coverage (exact / secondary / line / out-of-position)
 * 3. Age delta (younger & U26 succession bonus)
 * 4. Strict club budget gate status from `ShortlistTargetAdvice`
 */
export function rankSimilarReplacements({
  departingPlayer,
  candidates,
  shortlistAdviceByUid,
  limit,
}: RankSimilarReplacementsOptions): RankedReplacementCandidate[] {
  const ranked: RankedReplacementCandidate[] = [];

  for (const target of candidates) {
    if (isSamePlayer(departingPlayer, target)) continue;

    const similarity = computeVisibleAttributeSimilarity(departingPlayer, target);
    if (!similarity.isCompatible) continue;

    const coverage = evaluatePositionCoverage(departingPlayer, target);
    const advice = shortlistAdviceByUid?.get(target.uid) ?? null;
    const budget = advice?.budget ?? null;
    const passesBudgetGate = budget ? budget.passesBudgetGate : null;

    const sourceAge =
      typeof departingPlayer.age === 'number' && departingPlayer.age > 0
        ? departingPlayer.age
        : null;
    const candidateAge = typeof target.age === 'number' && target.age > 0 ? target.age : null;
    const ageDelta = sourceAge !== null && candidateAge !== null ? candidateAge - sourceAge : null;

    let ageScore = 0;
    if (ageDelta !== null) {
      if (ageDelta < 0) {
        ageScore += Math.min(8, Math.abs(ageDelta) * 1.2);
      } else if (ageDelta > 2) {
        ageScore -= Math.min(8, (ageDelta - 2) * 1.5);
      }
    }
    if (candidateAge !== null && candidateAge <= 26) {
      ageScore += 3;
    }

    const budgetScore = passesBudgetGate === true ? 12 : passesBudgetGate === false ? -4 : 0;
    const confidenceAdjustment = similarity.isLowConfidence ? -8 : 0;

    const rankScore =
      Math.round(
        (similarity.similarityPct * 0.65 +
          coverage.score +
          ageScore +
          budgetScore +
          confidenceAdjustment) *
          10,
      ) / 10;

    ranked.push({
      target,
      advice,
      similarity,
      positionCoverage: coverage.tier,
      positionCoverageLabel: coverage.label,
      ageDelta,
      passesBudgetGate,
      budget,
      rankScore,
    });
  }

  ranked.sort((a, b) => {
    if (b.rankScore !== a.rankScore) return b.rankScore - a.rankScore;
    if (b.similarity.similarityPct !== a.similarity.similarityPct) {
      return b.similarity.similarityPct - a.similarity.similarityPct;
    }
    return a.target.name.localeCompare(b.target.name);
  });

  if (typeof limit === 'number' && limit > 0) {
    return ranked.slice(0, limit);
  }
  return ranked;
}
