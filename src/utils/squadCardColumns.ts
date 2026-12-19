/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { SquadColumnId, SquadViewPresetId } from './squadViewHelpers';

const COMPLEMENTARY_CARD_KPIS: Record<SquadViewPresetId, SquadColumnId[]> = {
  overview: ['durability', 'dna', 'rating', 'wage', 'value', 'expiry'],
  durability: ['durability', 'staminaFit', 'condSharp', 'availability', 'apps'],
  stats: ['apps', 'rating', 'goalsXg', 'assistsXa'],
  physical: ['engine', 'physCore', 'speedJump', 'durability'],
  attributes: ['mentalKey', 'techKey', 'physCore', 'durability'],
  contracts: ['wage', 'expiry', 'renewalRisk', 'value'],
};

/**
 * Guarantees every mobile Squad card displays a complete 4-KPI block
 * (2×2 on phones, 4-across on sm+) without duplicate metric tiles.
 */
export function resolveCompleteCardColumns(
  cardMetricColumns: SquadColumnId[],
  presetId: SquadViewPresetId = 'overview',
): SquadColumnId[] {
  const unique: SquadColumnId[] = [];
  for (const col of cardMetricColumns) {
    if (!unique.includes(col)) unique.push(col);
  }
  const fallbacks = COMPLEMENTARY_CARD_KPIS[presetId] || COMPLEMENTARY_CARD_KPIS.overview;
  for (const col of fallbacks) {
    if (unique.length >= 4) break;
    if (!unique.includes(col)) unique.push(col);
  }
  return unique.slice(0, 4);
}
