/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useMemo } from 'react';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import type { HydratedSaveState } from '../utils/fmSaveHydrator';
import { computeCompetitiveSummary } from '../utils/competitiveSummary';

interface CampaignSummaryOptions {
  players: PlayerRecord[];
  matches: MatchLogEntry[];
  saveDate: string;
  hydratedFmSave: HydratedSaveState | null;
  importedClubName?: string;
}

/**
 * The numbers the shell shows that are computed from the campaign rather than
 * read from the save: the league record, whether chat-logged matches exist,
 * and the club/manager names.
 */
export function useCampaignSummaries({
  players,
  matches,
  saveDate,
  hydratedFmSave,
  importedClubName,
}: CampaignSummaryOptions) {
  const summary = useMemo(() => computeCompetitiveSummary(matches, saveDate), [matches, saveDate]);

  // Chat-logged matches are not part of the .fm snapshot, so the live header
  // must prefer the recomputed summary over the stale save labels.
  const hasManualMatches = useMemo(
    () => matches.some((match) => match.source === 'CHAT'),
    [matches],
  );

  const clubName =
    hydratedFmSave?.decodedPayload?.meta?.clubName ||
    importedClubName ||
    (players.length > 0 ? 'Imported Squad' : 'FM27 Command Hub');
  const managerName = hydratedFmSave?.decodedPayload?.meta?.managerName || '--';

  return {
    summary,
    hasManualMatches,
    clubName,
    managerName,
  };
}
