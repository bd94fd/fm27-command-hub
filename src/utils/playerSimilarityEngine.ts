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

const SHARED_MENTAL_PHYSICAL_KEYS: readonly PlayerAttributeKey[] = [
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
];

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
  ...SHARED_MENTAL_PHYSICAL_KEYS,
];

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
  ...SHARED_MENTAL_PHYSICAL_KEYS,
];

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

const MAX_VISIBLE_ATTRS = Math.max(
  OUTFIELD_VISIBLE_ATTRIBUTE_KEYS.length,
  GK_VISIBLE_ATTRIBUTE_KEYS.length,
);
const SCRATCH_SOURCE_A = new Float64Array(MAX_VISIBLE_ATTRS);
const SCRATCH_CANDIDATE_B = new Float64Array(MAX_VISIBLE_ATTRS);

interface ScalarSimilarityMetrics {
  similarityPct: number;
  pearsonCorrelation: number | null;
  sharedAttributeCount: number;
}

function readSourceAttributeValues(
  attrs: Record<string, unknown> | null | undefined,
  attrKeys: readonly PlayerAttributeKey[],
  out: Float64Array,
): void {
  for (let i = 0; i < attrKeys.length; i += 1) {
    out[i] = readVisibleAttribute(attrs, attrKeys[i]) ?? Number.NaN;
  }
}

function computeScalarSimilarity(
  attrKeys: readonly PlayerAttributeKey[],
  sourceValues: Float64Array,
  candidateAttrs: Record<string, unknown> | null,
): ScalarSimilarityMetrics {
  let n = 0;
  let sumAbsDiff = 0;
  let sumA = 0;
  let sumB = 0;

  for (let i = 0; i < attrKeys.length; i += 1) {
    const sVal = sourceValues[i];
    if (sVal !== sVal) continue;
    const cVal = readVisibleAttribute(candidateAttrs, attrKeys[i]);
    if (cVal === null) continue;
    SCRATCH_SOURCE_A[n] = sVal;
    SCRATCH_CANDIDATE_B[n] = cVal;
    sumA += sVal;
    sumB += cVal;
    sumAbsDiff += Math.abs(cVal - sVal);
    n += 1;
  }

  if (n === 0) {
    return {
      similarityPct: 0,
      pearsonCorrelation: null,
      sharedAttributeCount: 0,
    };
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
      const da = SCRATCH_SOURCE_A[i] - meanA;
      const db = SCRATCH_CANDIDATE_B[i] - meanB;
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
  return {
    similarityPct,
    pearsonCorrelation,
    sharedAttributeCount: n,
  };
}

function selectTopAttributesAndGaps(
  attrKeys: readonly PlayerAttributeKey[],
  sourceValues: Float64Array,
  candidateAttrs: Record<string, unknown> | null,
): {
  topMatchingAttributes: AttributeComparisonDetail[];
  keyGaps: AttributeComparisonDetail[];
} {
  type Slot = readonly [idx: number, sVal: number, cVal: number, delta: number];
  const topM: Slot[] = [];
  const topG: Slot[] = [];

  for (let i = 0; i < attrKeys.length; i += 1) {
    const sVal = sourceValues[i];
    if (sVal !== sVal) continue;
    const cVal = readVisibleAttribute(candidateAttrs, attrKeys[i]);
    if (cVal === null) continue;
    const delta = cVal - sVal;

    if (delta >= -2) {
      const minVal = sVal < cVal ? sVal : cVal;
      const absDelta = delta < 0 ? -delta : delta;
      let pos = topM.length;
      for (let j = 0; j < topM.length; j += 1) {
        const [, es, ec, ed] = topM[j];
        const eMin = es < ec ? es : ec;
        const eAbs = ed < 0 ? -ed : ed;
        if (
          minVal > eMin ||
          (minVal === eMin && (absDelta < eAbs || (absDelta === eAbs && cVal > ec)))
        ) {
          pos = j;
          break;
        }
      }
      if (pos < 3) {
        topM.splice(pos, 0, [i, sVal, cVal, delta]);
        if (topM.length > 3) topM.length = 3;
      }
    }

    if (delta <= -2) {
      let pos = topG.length;
      for (let j = 0; j < topG.length; j += 1) {
        const [, es, , ed] = topG[j];
        if (delta < ed || (delta === ed && sVal > es)) {
          pos = j;
          break;
        }
      }
      if (pos < 2) {
        topG.splice(pos, 0, [i, sVal, cVal, delta]);
        if (topG.length > 2) topG.length = 2;
      }
    }
  }

  const toDetail = ([idx, sourceValue, candidateValue, delta]: Slot): AttributeComparisonDetail => {
    const key = attrKeys[idx];
    return { key, label: FM27_ATTRIBUTE_LABELS[key], sourceValue, candidateValue, delta };
  };

  return {
    topMatchingAttributes: topM.map(toDetail),
    keyGaps: topG.map(toDetail),
  };
}

function finalizeSimilarityResult(
  attrKeys: readonly PlayerAttributeKey[],
  sourceValues: Float64Array,
  candidateAttrs: Record<string, unknown> | null,
  isGoalkeeper: boolean,
  scalar: ScalarSimilarityMetrics,
): VisibleAttributeSimilarityResult {
  const details =
    scalar.sharedAttributeCount === 0
      ? { topMatchingAttributes: [], keyGaps: [] }
      : selectTopAttributesAndGaps(attrKeys, sourceValues, candidateAttrs);
  return {
    isCompatible: true,
    isGoalkeeper,
    ...scalar,
    totalProfileAttributes: attrKeys.length,
    ...classifyConfidence(scalar.sharedAttributeCount),
    ...details,
  };
}

interface PrecomputedSourceContext {
  uid: number | null;
  lowerName: string;
  isGk: boolean;
  attrKeys: readonly PlayerAttributeKey[];
  positionSet: ReadonlySet<string>;
  positionGroup: ReturnType<typeof classifyPositionGroup>;
  age: number | null;
  values: Float64Array;
}

function buildSourceContext(departingPlayer: PlayerRecord): PrecomputedSourceContext {
  const position = (departingPlayer.position ?? '').trim();
  const positionGroup = classifyPositionGroup(position);
  const isGk = positionGroup === 'GK';
  const attrKeys = isGk ? GK_VISIBLE_ATTRIBUTE_KEYS : OUTFIELD_VISIBLE_ATTRIBUTE_KEYS;
  const values = new Float64Array(attrKeys.length);
  const sourceAttrs = (departingPlayer.attributes ?? null) as Record<string, unknown> | null;
  readSourceAttributeValues(sourceAttrs, attrKeys, values);

  return {
    uid:
      typeof departingPlayer.uid === 'number' && departingPlayer.uid > 0
        ? departingPlayer.uid
        : null,
    lowerName: departingPlayer.name.trim().toLowerCase(),
    isGk,
    attrKeys,
    positionSet: parseFmPositionSet(departingPlayer.position),
    positionGroup,
    age:
      typeof departingPlayer.age === 'number' && departingPlayer.age > 0
        ? departingPlayer.age
        : null,
    values,
  };
}

function hasPositionOverlap(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  for (const code of a) {
    if (b.has(code)) return true;
  }
  return false;
}

function evaluatePositionCoverageWithContext(
  sourceCtx: PrecomputedSourceContext,
  candidate: RecruitmentTarget,
  candidateGroup: ReturnType<typeof classifyPositionGroup>,
  getPositionSet: (pos: string) => ReadonlySet<string>,
): { tier: PositionCoverageTier; label: string; score: number } {
  const srcPos = sourceCtx.positionSet;
  if (srcPos.size > 0) {
    if (hasPositionOverlap(srcPos, getPositionSet(candidate.primaryPosition))) {
      return { tier: 'exact', label: 'Exact position fit', score: 18 };
    }
    for (const sec of candidate.secondaryPositions ?? []) {
      if (hasPositionOverlap(srcPos, getPositionSet(sec))) {
        return { tier: 'secondary', label: 'Covers role (secondary)', score: 12 };
      }
    }
  }
  return sourceCtx.positionGroup === candidateGroup
    ? { tier: 'group', label: 'Same positional line', score: 8 }
    : { tier: 'out_of_position', label: 'Out of position', score: -10 };
}

function isSamePlayerWithContext(
  sourceCtx: PrecomputedSourceContext,
  candidate: RecruitmentTarget,
  candidateGroup: ReturnType<typeof classifyPositionGroup>,
  getPositionSet: (pos: string) => ReadonlySet<string>,
): boolean {
  if (sourceCtx.uid !== null && candidate.uid > 0 && sourceCtx.uid === candidate.uid) {
    return true;
  }
  if (!sourceCtx.lowerName || sourceCtx.lowerName !== candidate.name.trim().toLowerCase()) {
    return false;
  }
  const candPos = getPositionSet(candidate.primaryPosition);
  return sourceCtx.positionSet.size > 0 && candPos.size > 0
    ? hasPositionOverlap(sourceCtx.positionSet, candPos)
    : sourceCtx.positionGroup === candidateGroup;
}

function createStringMemo<T>(compute: (key: string) => T): (key: string) => T {
  const cache = new Map<string, T>();
  return (key: string) => {
    let val = cache.get(key);
    if (val === undefined) cache.set(key, (val = compute(key)));
    return val;
  };
}

interface PreparedReplacementEntry {
  readonly target: RecruitmentTarget;
  readonly positionCoverage: PositionCoverageTier;
  readonly positionCoverageLabel: string;
  readonly ageDelta: number | null;
  readonly baseRankScore: number;
  readonly scalar: ScalarSimilarityMetrics;
  finalizedSimilarity?: VisibleAttributeSimilarityResult;
}

export interface PreparedSimilarReplacementPool {
  readonly sourceCtx: PrecomputedSourceContext;
  readonly entries: readonly PreparedReplacementEntry[];
}

export interface PrepareSimilarReplacementPoolOptions {
  departingPlayer: PlayerRecord;
  candidates: readonly RecruitmentTarget[];
}

export interface FinalizeSimilarReplacementRankingOptions {
  shortlistAdviceByUid?: ReadonlyMap<number, ShortlistTargetAdvice>;
  limit?: number;
}

interface ScoredReplacementEntry {
  entry: PreparedReplacementEntry;
  advice: ShortlistTargetAdvice | null;
  budget: ShortlistBudgetEvaluation | null;
  passesBudgetGate: boolean | null;
  rankScore: number;
}

/**
 * Stage 1 of similarity ranking: scans visible attributes, position coverage, and age curve
 * once per `(departingPlayer, candidates)` pair so subsequent budget-advice updates can merge
 * `budgetScore` and slice top-K without re-scanning all 36 attributes.
 */
export function prepareSimilarReplacementPool({
  departingPlayer,
  candidates,
}: PrepareSimilarReplacementPoolOptions): PreparedSimilarReplacementPool {
  const sourceCtx = buildSourceContext(departingPlayer);
  const getPositionGroup = createStringMemo(classifyPositionGroup);
  const getPositionSet = createStringMemo(parseFmPositionSet);
  const entries: PreparedReplacementEntry[] = [];

  for (let i = 0; i < candidates.length; i += 1) {
    const target = candidates[i];
    const candidateGroup = getPositionGroup(target.primaryPosition);
    if (isSamePlayerWithContext(sourceCtx, target, candidateGroup, getPositionSet)) continue;
    if ((candidateGroup === 'GK') !== sourceCtx.isGk) continue;

    const candidateAttrs = (target.attributes ?? null) as Record<string, unknown> | null;
    const scalar = computeScalarSimilarity(sourceCtx.attrKeys, sourceCtx.values, candidateAttrs);

    const coverage = evaluatePositionCoverageWithContext(
      sourceCtx,
      target,
      candidateGroup,
      getPositionSet,
    );

    const candidateAge = typeof target.age === 'number' && target.age > 0 ? target.age : null;
    const ageDelta =
      sourceCtx.age !== null && candidateAge !== null ? candidateAge - sourceCtx.age : null;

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

    const isLowConfidence = scalar.sharedAttributeCount < LOW_CONFIDENCE_SHARED_ATTR_THRESHOLD;
    const confidenceAdjustment = isLowConfidence ? -8 : 0;
    const baseRankScore =
      scalar.similarityPct * 0.65 + coverage.score + ageScore + confidenceAdjustment;

    entries.push({
      target,
      positionCoverage: coverage.tier,
      positionCoverageLabel: coverage.label,
      ageDelta,
      baseRankScore,
      scalar,
    });
  }

  return { sourceCtx, entries };
}

function compareScoredEntries(a: ScoredReplacementEntry, b: ScoredReplacementEntry): number {
  if (b.rankScore !== a.rankScore) return b.rankScore - a.rankScore;
  if (b.entry.scalar.similarityPct !== a.entry.scalar.similarityPct) {
    return b.entry.scalar.similarityPct - a.entry.scalar.similarityPct;
  }
  return a.entry.target.name.localeCompare(b.entry.target.name);
}

/**
 * Stage 2 of similarity ranking: merges `shortlistAdviceByUid` budget-gate scores onto a
 * pre-scored pool, sorts, applies optional top-K `limit`, and finalizes top attributes/gaps
 * only for the returned slice.
 */
export function finalizeSimilarReplacementRanking(
  pool: PreparedSimilarReplacementPool,
  options: FinalizeSimilarReplacementRankingOptions = {},
): RankedReplacementCandidate[] {
  const { shortlistAdviceByUid, limit } = options;
  const { sourceCtx, entries } = pool;
  const scored: ScoredReplacementEntry[] = entries.map((entry) => {
    const advice = shortlistAdviceByUid?.get(entry.target.uid) ?? null;
    const budget = advice?.budget ?? null;
    const passesBudgetGate = budget ? budget.passesBudgetGate : null;
    const budgetScore = passesBudgetGate === true ? 12 : passesBudgetGate === false ? -4 : 0;
    return {
      entry,
      advice,
      budget,
      passesBudgetGate,
      rankScore: Math.round((entry.baseRankScore + budgetScore) * 10) / 10,
    };
  });
  scored.sort(compareScoredEntries);
  const selected = typeof limit === 'number' && limit > 0 ? scored.slice(0, limit) : scored;

  return selected.map(({ entry, advice, budget, passesBudgetGate, rankScore }) => {
    let similarity = entry.finalizedSimilarity;
    if (!similarity) {
      similarity = finalizeSimilarityResult(
        sourceCtx.attrKeys,
        sourceCtx.values,
        (entry.target.attributes ?? null) as Record<string, unknown> | null,
        sourceCtx.isGk,
        entry.scalar,
      );
      entry.finalizedSimilarity = similarity;
    }

    return {
      target: entry.target,
      advice,
      similarity,
      positionCoverage: entry.positionCoverage,
      positionCoverageLabel: entry.positionCoverageLabel,
      ageDelta: entry.ageDelta,
      passesBudgetGate,
      budget,
      rankScore,
    };
  });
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
  const pool = prepareSimilarReplacementPool({ departingPlayer, candidates });
  return finalizeSimilarReplacementRanking(pool, { shortlistAdviceByUid, limit });
}
