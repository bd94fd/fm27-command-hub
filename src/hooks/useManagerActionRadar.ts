/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared synchronous hook connecting `buildManagerActionRadar` to both Desktop Hub
 * (`ManagerActionRadarCard`) and `MobileClubHome`.
 *
 * Reads per-save dismissals, previously observed mentoring groups, and shortlist
 * agent quotes directly from lightweight storage without statically or dynamically
 * pulling heavy recruitment/mentoring/progression chunks into `MobileClubHome`.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';
import type { DeepJourneyReport } from '../services/saveCache';
import type { PlayerRecord, StaffRecord } from '../types/fm27';
import type { HydratedSaveState } from '../utils/fmSaveHydrator';
import type { CurrencySymbol } from '../utils/formatting';
import {
  buildManagerActionRadar,
  dismissRadarAlertForSave,
  normalizeRadarClubKey,
  readDismissedRadarAlertIds,
  readObservedMentoringGroupsForRadar,
  restoreDismissedRadarAlertsForSave,
  type ManagerActionRadarResult,
} from '../utils/managerActionRadar';
import { readShortlistAgentQuotes } from '../utils/shortlistAgentQuotesSchema';

export interface UseManagerActionRadarParams {
  enabled: boolean;
  clubName?: string | null;
  hydrated: HydratedSaveState | null;
  players: PlayerRecord[];
  staff: StaffRecord[];
  saveDate: string;
  latestJourneyReport?: DeepJourneyReport | null;
  currencySymbol?: CurrencySymbol;
}

export interface UseManagerActionRadarReturn {
  radar: ManagerActionRadarResult;
  dismissAlert: (alertId: string) => void;
  restoreDismissed: () => void;
}

export function useManagerActionRadar({
  enabled,
  clubName,
  hydrated,
  players,
  staff,
  saveDate,
  latestJourneyReport = null,
  currencySymbol,
}: UseManagerActionRadarParams): UseManagerActionRadarReturn {
  const { storage } = useWorkspaceSession();

  const resolvedClubName = clubName || hydrated?.decodedPayload?.meta?.clubName || '';
  const radarClubKey = useMemo(() => normalizeRadarClubKey(resolvedClubName), [resolvedClubName]);

  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() =>
    enabled ? readDismissedRadarAlertIds(radarClubKey, saveDate, storage) : new Set(),
  );

  // Sync dismissals whenever club, save date, or storage changes (newer save date automatically resets)
  useEffect(() => {
    if (!enabled) {
      setDismissedIds(new Set());
      return;
    }
    setDismissedIds(readDismissedRadarAlertIds(radarClubKey, saveDate, storage));
  }, [enabled, radarClubKey, saveDate, storage]);

  const previousObservedMentoringGroups = useMemo(
    () => (enabled ? readObservedMentoringGroupsForRadar(radarClubKey, storage) : []),
    [enabled, radarClubKey, storage],
  );

  const shortlistAgentQuotes = useMemo(
    () => (enabled ? readShortlistAgentQuotes(storage) : null),
    [enabled, storage, saveDate],
  );

  const radar = useMemo(
    () =>
      enabled
        ? buildManagerActionRadar({
            hydrated,
            players,
            staff,
            saveDate,
            latestJourneyReport,
            currencySymbol,
            previousObservedMentoringGroups,
            shortlistAgentQuotes,
            dismissedAlertIds: dismissedIds,
          })
        : {
            alerts: [],
            counts: { all: 0, actNow: 0, soon: 0, fyi: 0 },
            urgentCount: 0,
            previousSaveDate: null,
            sinceLabel: null,
            isPartialSync: false,
            dismissedCount: 0,
          },
    [
      enabled,
      hydrated,
      players,
      staff,
      saveDate,
      latestJourneyReport,
      currencySymbol,
      previousObservedMentoringGroups,
      shortlistAgentQuotes,
      dismissedIds,
    ],
  );

  const dismissAlert = useCallback(
    (alertId: string) => {
      const next = dismissRadarAlertForSave(radarClubKey, saveDate, alertId, storage);
      setDismissedIds(next);
    },
    [radarClubKey, saveDate, storage],
  );

  const restoreDismissed = useCallback(() => {
    const next = restoreDismissedRadarAlertsForSave(radarClubKey, saveDate, storage);
    setDismissedIds(next);
  }, [radarClubKey, saveDate, storage]);

  return {
    radar,
    dismissAlert,
    restoreDismissed,
  };
}
