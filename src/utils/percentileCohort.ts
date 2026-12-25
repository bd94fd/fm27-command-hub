/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PlayerRecord } from '../types/fm27';
import { isGoalkeeperPlayer } from './goalkeeperHelpers';
import {
  classifyPositionGroup,
  type ClassifyPositionGroupOptions,
  type PositionGroup,
} from './positionGroup';

export type CohortPlayerLike = Pick<PlayerRecord, 'position' | 'positionRatings'>;

export interface SelectPositionPeerCohortOptions extends ClassifyPositionGroupOptions {
  minGroupSize?: number;
}

export interface PositionPeerCohortResult<T extends CohortPlayerLike> {
  isGoalkeeper: boolean;
  positionGroup: PositionGroup;
  broadCohort: T[];
  sameGroupCohort: T[];
  peers: T[];
}

/**
 * Classifies a player into one of four canonical position groups (`GK`, `DEF`,
 * `MID`, `FWD`) while honoring canonical goalkeeper detection (`isGoalkeeperPlayer`)
 * so goalkeeper vs outfield classification never diverges from `positionRatings`.
 */
export function classifyPlayerPositionGroup(
  player: CohortPlayerLike,
  options?: ClassifyPositionGroupOptions,
): PositionGroup {
  if (isGoalkeeperPlayer(player)) return 'GK';
  const group = classifyPositionGroup(player.position, options);
  return group === 'GK' ? 'MID' : group;
}

/**
 * Returns true when `candidate` belongs to the same strict broad cohort
 * (goalkeeper vs outfield) as the target.
 */
export function isSameBroadCohort(
  candidate: CohortPlayerLike,
  targetIsGoalkeeper: boolean,
): boolean {
  return isGoalkeeperPlayer(candidate) === targetIsGoalkeeper;
}

/**
 * Filters `pool` strictly to goalkeepers (`targetIsGoalkeeper === true`) or
 * outfield players (`targetIsGoalkeeper === false`).
 */
export function filterBroadCohort<T extends CohortPlayerLike>(
  pool: readonly T[],
  targetIsGoalkeeper: boolean,
): T[] {
  return pool.filter((candidate) => isSameBroadCohort(candidate, targetIsGoalkeeper));
}

/**
 * Selects the peer cohort for a player while enforcing a strict goalkeeper vs
 * outfield boundary:
 * - Goalkeepers always receive the goalkeeper-only `broadCohort` and never fall
 *   back to outfield players, even when fewer than `minGroupSize` GKs exist.
 * - Outfield players receive their position-group cohort when at least
 *   `minGroupSize` peers exist, otherwise falling back to outfield players only
 *   (excluding goalkeepers).
 */
export function selectPositionPeerCohort<T extends CohortPlayerLike>(
  target: CohortPlayerLike,
  pool: readonly T[],
  options?: SelectPositionPeerCohortOptions,
): PositionPeerCohortResult<T> {
  const minGroupSize = options?.minGroupSize ?? 3;
  const positionGroup = classifyPlayerPositionGroup(target, options);
  const isGoalkeeper = positionGroup === 'GK';
  const broadCohort = filterBroadCohort(pool, isGoalkeeper);

  if (isGoalkeeper) {
    return {
      isGoalkeeper: true,
      positionGroup: 'GK',
      broadCohort,
      sameGroupCohort: broadCohort,
      peers: broadCohort,
    };
  }

  const sameGroupCohort = broadCohort.filter(
    (candidate) => classifyPlayerPositionGroup(candidate, options) === positionGroup,
  );
  const peers = sameGroupCohort.length >= minGroupSize ? sameGroupCohort : broadCohort;

  return {
    isGoalkeeper: false,
    positionGroup,
    broadCohort,
    sameGroupCohort,
    peers,
  };
}

export { computeMedian } from './formatting';
