/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IndividualTrainingIntensity } from '../types/fmSave';

const TRAINING_INTENSITY_LABELS: Record<IndividualTrainingIntensity, string> = {
  half: 'Half intensity',
  normal: 'Normal intensity',
  double: 'Double intensity',
  automatic: 'Auto intensity',
};

/**
 * Shared individual training plan badge formatter for Player OverviewTab and Analyst context (R150).
 */
export function formatPlayerTrainingPlanBadge(player: {
  weakerFootTraining?: boolean | null;
  individualTrainingIntensity?: IndividualTrainingIntensity | string | null;
}): string | null {
  const parts: string[] = [];
  const rawIntensity =
    typeof player.individualTrainingIntensity === 'string'
      ? player.individualTrainingIntensity.trim().toLowerCase()
      : '';
  if (
    rawIntensity === 'half' ||
    rawIntensity === 'normal' ||
    rawIntensity === 'double' ||
    rawIntensity === 'automatic'
  ) {
    parts.push(TRAINING_INTENSITY_LABELS[rawIntensity]);
  }
  if (player.weakerFootTraining === true) {
    parts.push('Weaker foot');
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * Shared FM27 pressing stats formatter from fmsave 0.16.0 `pressures_attempted` / `pressures_completed` (R112).
 * Returns null when pressing data is unavailable or zero so neither UI nor Analyst invents defaults.
 */
export function formatPlayerPressingSummary(player: {
  pressuresAttempted?: number | null;
  pressuresPer90?: number | null;
  pressureSuccessPct?: number | null;
}): string | null {
  const attempted = player.pressuresAttempted;
  const per90 = player.pressuresPer90;
  if (
    typeof attempted !== 'number' ||
    !Number.isFinite(attempted) ||
    attempted <= 0 ||
    typeof per90 !== 'number' ||
    !Number.isFinite(per90) ||
    per90 <= 0
  ) {
    return null;
  }
  const pct =
    typeof player.pressureSuccessPct === 'number' && Number.isFinite(player.pressureSuccessPct)
      ? ` (${Math.round(player.pressureSuccessPct)}%)`
      : '';
  return `${per90.toFixed(1)}/90${pct}`;
}
