/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Plan 3: FM-Arena Meta Score and PA Meta calculations.
 *
 * Outfield & Goalkeeper Meta Score attribute weights adapted from
 * mavarobli/FMSuperScout (MIT License), based on FM-Arena match-engine testing.
 */

import { PlayerRecord } from '../types/fm27';
import { isGoalkeeperPlayer } from './goalkeeperHelpers';
import { readValidAttribute } from './attributeValidity';

export { isGoalkeeperPlayer };

export const MIN_META_WEIGHT_COVERAGE_RATIO = 0.5;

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

export interface PlayerMetaEvaluation {
  metaScore: number | null; // 1.0 - 20.0
  paMetaScore: number | null; // projected meta score at full potential
  isGoalkeeper: boolean;
  tier: 'Elite' | 'Strong' | 'Solid' | 'Below Par' | 'Unrated';
}

/**
 * Computes the FM-Arena Meta Score (1-20) and projected PA Meta Score for a player.
 */
export function evaluatePlayerMetaScore(player: PlayerRecord): PlayerMetaEvaluation {
  const isGk = isGoalkeeperPlayer(player);
  const weights = isGk ? FM_ARENA_GK_META_WEIGHTS : FM_ARENA_OUTFIELD_META_WEIGHTS;
  const attrs = player.attributes;

  let sum = 0;
  let totalWeight = 0;
  let maxPossibleWeight = 0;
  for (const [key, weight] of Object.entries(weights) as Array<
    [keyof PlayerRecord['attributes'], number]
  >) {
    maxPossibleWeight += weight;
    const val = readValidAttribute(attrs?.[key]);
    if (val !== null) {
      sum += val * weight;
      totalWeight += weight;
    }
  }

  if (
    totalWeight === 0 ||
    maxPossibleWeight <= 0 ||
    totalWeight < maxPossibleWeight * MIN_META_WEIGHT_COVERAGE_RATIO
  ) {
    return {
      metaScore: null,
      paMetaScore: null,
      isGoalkeeper: isGk,
      tier: 'Unrated',
    };
  }

  const metaScore = Number((sum / totalWeight).toFixed(2));

  // Estimate PA Meta uplift from remaining star headroom (physicals taper after age 23)
  const hasFiniteAbility = typeof player.ability === 'number' && Number.isFinite(player.ability);
  const rawPotential = player.potential ?? player.ability;
  const hasFinitePotential = typeof rawPotential === 'number' && Number.isFinite(rawPotential);
  const hasFiniteAge = typeof player.age === 'number' && Number.isFinite(player.age);

  let paMetaScore: number | null = null;
  if (hasFiniteAbility && hasFinitePotential && hasFiniteAge) {
    const starHeadroom = Math.max(0, rawPotential - player.ability);
    const ageFactor = player.age <= 21 ? 1.0 : player.age <= 24 ? 0.65 : 0.25;
    const projectedUplift = starHeadroom * 1.15 * ageFactor;
    const computed = Number(
      Math.min(20, Math.max(metaScore, metaScore + projectedUplift)).toFixed(2),
    );
    paMetaScore = Number.isFinite(computed) ? computed : null;
  }

  const tier: PlayerMetaEvaluation['tier'] =
    metaScore >= 14.5
      ? 'Elite'
      : metaScore >= 12.5
        ? 'Strong'
        : metaScore >= 10.5
          ? 'Solid'
          : 'Below Par';

  return {
    metaScore,
    paMetaScore,
    isGoalkeeper: isGk,
    tier,
  };
}
