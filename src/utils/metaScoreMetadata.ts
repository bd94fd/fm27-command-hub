/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure, zero-runtime-dependency Meta Score weights, provenance metadata, and
 * top-weight selectors. Re-exported from metaScoreEngine.ts and imported
 * directly by metricExplainers.ts so shared-lazy-ui stays decoupled from
 * shared-lazy-core-utils (R228).
 */

import type { PlayerRecord } from '../types/fm27';
import type { VerificationTier } from '../data/fm27KnowledgeBase';
import { VERIFIED_FM27_PATCH } from '../data/fm27PatchVersion';

export interface MetaScoreMetricProvenance {
  readonly verificationTier: VerificationTier;
  readonly tierLabel: string;
  readonly source: string;
  readonly patchStatus: string;
  readonly note: string;
}

export const META_SCORE_PROVENANCE: Readonly<{
  metaWeights: MetaScoreMetricProvenance;
  projectedPotential: MetaScoreMetricProvenance;
}> = {
  metaWeights: {
    verificationTier: 'community-benchmark',
    tierLabel: 'Community Benchmark',
    source: 'mavarobli/FMSuperScout',
    patchStatus: `FM-Arena baseline (unverified on FM27 ${VERIFIED_FM27_PATCH})`,
    note: `Adapted from mavarobli/FMSuperScout FM-Arena weights; reference benchmark not yet re-tested on FM27 ${VERIFIED_FM27_PATCH}.`,
  },
  projectedPotential: {
    verificationTier: 'personal-heuristic',
    tierLabel: 'Personal Heuristic',
    source: 'FM27 Command Hub age-taper uplift model',
    patchStatus: `Custom heuristic (unverified on FM27 ${VERIFIED_FM27_PATCH})`,
    note: `Estimates ceiling from remaining star headroom multiplied by 1.15 and tapered by age (100% to 21, 65% to 24, 25% above 24); unverified on FM27 ${VERIFIED_FM27_PATCH}.`,
  },
};

export interface MetaWeightEntry {
  readonly key: keyof PlayerRecord['attributes'];
  readonly label: string;
  readonly weight: number;
}

export function formatMetaAttributeLabel(key: keyof PlayerRecord['attributes']): string {
  return key.replace(/([A-Z])/g, ' $1').toLowerCase();
}

export const FM_ARENA_OUTFIELD_META_WEIGHTS: Partial<
  Record<keyof PlayerRecord['attributes'], number>
> = {
  pace: 20.5,
  acceleration: 20.4,
  jumpingReach: 11.6,
  dribbling: 9.8,
  balance: 5.3,
  concentration: 4.5,
  anticipation: 4.3,
  determination: 2.7,
  agility: 2.7,
  stamina: 2.5,
  strength: 1.9,
  firstTouch: 1.5,
  composure: 1.2,
  workRate: 1.1,
  finishing: 1.1,
  flair: 1.1,
  longShots: 1.0,
  aggression: 1.0,
  heading: 0.6,
  offTheBall: 0.5,
};

export const FM_ARENA_GK_META_WEIGHTS: Partial<Record<keyof PlayerRecord['attributes'], number>> = {
  reflexes: 12.8,
  agility: 8.0,
  acceleration: 4.7,
  pace: 3.5,
  aerialReach: 3.4,
};

export function getTopMetaWeights(isGoalkeeper = false, limit = 5): readonly MetaWeightEntry[] {
  const weights = isGoalkeeper ? FM_ARENA_GK_META_WEIGHTS : FM_ARENA_OUTFIELD_META_WEIGHTS;
  const clampedLimit = Math.max(0, Math.floor(limit));
  return (Object.entries(weights) as Array<[keyof PlayerRecord['attributes'], number]>)
    .sort((a, b) => b[1] - a[1])
    .slice(0, clampedLimit)
    .map(([key, weight]) => ({
      key,
      label: formatMetaAttributeLabel(key),
      weight,
    }));
}
