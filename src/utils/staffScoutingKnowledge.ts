/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { StaffScoutingKnowledgeEntry } from '../types/fmSave';

/**
 * Shared staff nation scouting knowledge formatter for StaffDetailModal and Analyst context (R150).
 */
export function formatStaffScoutingKnowledgeSummary(
  entries: ReadonlyArray<StaffScoutingKnowledgeEntry> | null | undefined,
  maxNations = 3,
): string | null {
  if (!Array.isArray(entries) || entries.length === 0) return null;
  const limit = Math.max(1, Math.min(5, Math.round(maxNations)));
  const items = entries
    .filter(
      (e) =>
        e &&
        typeof e.nation === 'string' &&
        e.nation.trim().length > 0 &&
        typeof e.knowledgePct === 'number' &&
        Number.isFinite(e.knowledgePct) &&
        e.knowledgePct > 0,
    )
    .slice(0, limit)
    .map((e) => `${e.nation.trim()} ${Math.min(100, Math.round(e.knowledgePct))}%`);
  return items.length > 0 ? items.join(', ') : null;
}
