/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure standings zone classification leaf helper.
 * Kept free of UI, IndexedDB, and division-comparison dependencies so lazy
 * panels like SeasonTurningPointsPanel do not pull LeagueReportPanel.
 */

import type { CompetitionRegistrationRules } from '../types/fmSave';

export type StandingsZone = 'promotion' | 'playoff' | 'relegation' | 'none';

/**
 * Resolves promotion, playoff, or relegation zone for a table position when
 * `competitionRules` supplies those counts.
 */
export function resolveStandingsZone(
  position: number,
  totalTeams: number,
  rules?: CompetitionRegistrationRules | null,
): StandingsZone {
  if (!rules || !Number.isFinite(position) || position <= 0) return 'none';
  const promo =
    typeof rules.promotionPlaces === 'number' && rules.promotionPlaces > 0
      ? rules.promotionPlaces
      : 0;
  const playoff =
    typeof rules.playoffPlaces === 'number' && rules.playoffPlaces > 0 ? rules.playoffPlaces : 0;
  const releg =
    typeof rules.relegationPlaces === 'number' && rules.relegationPlaces > 0
      ? rules.relegationPlaces
      : 0;

  if (promo > 0 && position <= promo) {
    return 'promotion';
  }
  if (playoff > 0 && position > promo && position <= promo + playoff) {
    return 'playoff';
  }
  if (releg > 0 && totalTeams > 0 && position > totalTeams - releg) {
    return 'relegation';
  }
  return 'none';
}
