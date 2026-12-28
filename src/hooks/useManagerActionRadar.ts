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
import { subscribeCrossTabStore } from '../services/crossTabSync';
import type { DeepJourneyReport } from '../services/saveCache';
import type { PlayerRecord, StaffRecord } from '../types/fm27';
import { isMemoryStorage } from '../utils/browserStorage';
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
  type ObservedMentoringGroupLike,
} from '../utils/managerActionRadar';
import { subscribeGovernanceStoreUpdates } from '../utils/governanceStoreSync';
import {
  readShortlistAgentQuotes,
  type ShortlistAgentQuoteMap,
} from '../utils/shortlistAgentQuotesSchema';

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
  const { storage, sessionResetNonce } = useWorkspaceSession();

  const resolvedClubName = clubName || hydrated?.decodedPayload?.meta?.clubName || '';
  const radarClubKey = useMemo(() => normalizeRadarClubKey(resolvedClubName), [resolvedClubName]);

  const [storeSyncRevision, setStoreSyncRevision] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const bumpRevision = () => setStoreSyncRevision((rev) => rev + 1);
    const unsubs = [
      subscribeGovernanceStoreUpdates(
        ['radarDismissals', 'mentoringPlan', 'shortlistAgentQuotes'],
        bumpRevision,
        storage,
      ),
      ...(storage && !isMemoryStorage(storage)
        ? (['radarDismissals', 'mentoringPlan', 'shortlistAgentQuotes'] as const).map((id) =>
            subscribeCrossTabStore(id, bumpRevision),
          )
        : []),
    ];
    if (storage && !isMemoryStorage(storage)) {
      if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        const handleVisibilityChange = () => {
          if (document.visibilityState === 'visible') {
            bumpRevision();
          }
        };
        document.addEventListener('visibilitychange', handleVisibilityChange);
        unsubs.push(() => {
          document.removeEventListener('visibilitychange', handleVisibilityChange);
        });
      }
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('focus', bumpRevision);
        unsubs.push(() => {
          window.removeEventListener('focus', bumpRevision);
        });
      }
    }
    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [enabled, storage]);

  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() =>
    enabled ? readDismissedRadarAlertIds(radarClubKey, saveDate, storage) : new Set(),
  );

  useEffect(() => {
    setDismissedIds(
      enabled ? readDismissedRadarAlertIds(radarClubKey, saveDate, storage) : new Set(),
    );
  }, [enabled, radarClubKey, saveDate, storage, sessionResetNonce, storeSyncRevision]);

  const { previousObservedMentoringGroups, shortlistAgentQuotes } = useMemo(() => {
    void sessionResetNonce;
    void storeSyncRevision;
    return enabled
      ? {
          previousObservedMentoringGroups: readObservedMentoringGroupsForRadar(
            radarClubKey,
            storage,
          ),
          shortlistAgentQuotes: readShortlistAgentQuotes(storage),
        }
      : {
          previousObservedMentoringGroups: [] as ObservedMentoringGroupLike[],
          shortlistAgentQuotes: null as ShortlistAgentQuoteMap | null,
        };
  }, [enabled, radarClubKey, storage, sessionResetNonce, storeSyncRevision]);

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
